// POST /api/submit —— 宿主「申请上架」按钮：用户把自制脚本连同署名、使用说明发来审核。
// 顺序：① 先存进 D1 表 submissions（元数据 + 脚本文件 base64，文件太大才不存）
//       → ② 用 Resend 把脚本作为附件、连同署名/说明发到作者邮箱（回复地址=提交者邮箱）
//       → ③ 发信成功就标 emailed=1 并清掉库里的文件（省空间），后台顺手补发积压的。
// 对用户：入库或发信任一成功就返回 200（宿主提示提交成功）；都失败才 503。
// 环境变量同 feedback.js：RESEND_API_KEY、FEEDBACK_TO、FEEDBACK_FROM。D1 绑定名 DB。
// 建表见 migrations/submissions.sql（file_b64 列见文件末尾的补丁）。

const CATCHUP = 2;                 // 带附件，补发少一点
const MAX_STORE_B64 = 1500000;     // D1 单值上限约 2MB，base64 超过这个长度就不存文件本体

function cut(s, n) { return String(s == null ? "" : s).slice(0, n); }
function looksLikeEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim()); }

async function sendMail(env, r, fileB64, late) {
  if (!env.RESEND_API_KEY) return false;
  const filename = r.filename || ((r.pid || "plugin") + ".zip");
  const lines = [
    "【上架申请】" + r.name + "（id: " + (r.pid || "?") + "，v" + (r.version || "?") + "，" + (r.type || "?") + "）",
    "署名：" + (r.author || "（未填）"),
    "提交者邮箱：" + (r.email || "（未填）"),
    "Revit：" + (r.revit || "?"),
    "",
    "使用说明：",
    r.notes || "（未填）",
    "",
    fileB64 ? ("脚本见附件 " + filename + "，审核通过后用 tools/thl_sign.py 签名再上架。")
            : "（脚本文件过大未能保存，请回信向提交者索取。）",
  ];
  if (late) lines.push("", "（补发：原提交于 " + (r.day || "?") + "，当时邮件额度不足或发送失败）");
  const body = {
    from: env.FEEDBACK_FROM || "THL Feedback <onboarding@resend.dev>",
    to: [env.FEEDBACK_TO || "jj100kmyeyes@gmail.com"],
    subject: "[天河落上架申请] " + r.name + " by " + (r.author || "?") + (late ? "（补发）" : ""),
    text: lines.join("\n"),
  };
  if (fileB64) body.attachments = [{ filename, content: fileB64 }];
  if (looksLikeEmail(r.email)) body.reply_to = String(r.email).trim();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.ok;
}

async function catchUp(env, skipId) {
  try {
    const { results } = await env.DB.prepare(
      "SELECT * FROM submissions WHERE emailed = 0 AND id != ? ORDER BY ts LIMIT ?").bind(skipId || 0, CATCHUP).all();
    for (const r of results || []) {
      if (!(await sendMail(env, r, r.file_b64, true))) break;
      await env.DB.prepare("UPDATE submissions SET emailed = 1, file_b64 = NULL WHERE id = ?").bind(r.id).run();
    }
  } catch (_) {}
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
  let e;
  try {
    const text = await request.text();
    if (text.length > 12 * 1024 * 1024) return json({ ok: false, error: "文件过大" }, 413);
    e = JSON.parse(text);
  } catch (_) { return json({ ok: false, error: "请求格式不对" }, 400); }

  const name = cut(e.name, 120).trim();
  const author = cut(e.author, 80).trim();
  const notes = cut(e.notes, 4000).trim();
  const fileB64 = typeof e.fileB64 === "string" ? e.fileB64 : "";
  if (!name || !author || !notes || !fileB64) return json({ ok: false, error: "缺少必填项或脚本文件" }, 400);
  const cf = request.cf || {};
  const r = {
    pid: cut(e.id, 80), name, author, notes, email: cut(e.email, 200).trim(),
    version: cut(e.version, 40), type: cut(e.type, 20), revit: cut(e.revit, 20),
    filename: cut(e.filename, 120) || (cut(e.id, 80) + ".zip"), day: new Date().toISOString().slice(0, 10),
  };
  const size = Math.floor(fileB64.length * 3 / 4);
  const now = Math.floor(Date.now() / 1000);
  const ip = (request.headers.get("CF-Connecting-IP") || "").slice(0, 45) || null;

  // ① 先入库（连文件一起，发信失败时能补发）
  let id = null;
  if (env.DB) {
    try {
      const row = await env.DB.prepare(
        "INSERT INTO submissions (ts, day, pid, name, author, notes, email, version, type, revit, size, ip, country, city, emailed, filename, file_b64) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?) RETURNING id"
      ).bind(now, r.day, r.pid || null, name, author, notes, r.email || null, r.version || null, r.type || null, r.revit || null,
             size, ip, cf.country || null, cf.city || null, r.filename, fileB64.length <= MAX_STORE_B64 ? fileB64 : null).first();
      id = row ? row.id : null;
    } catch (_) { id = null; }
  }
  // ② 发信
  let emailed = false;
  try { emailed = await sendMail(env, r, fileB64, false); } catch (_) { emailed = false; }
  // ③ 标记、清文件、补发积压
  if (env.DB) {
    const bg = (async () => {
      try {
        if (id && emailed) await env.DB.prepare("UPDATE submissions SET emailed = 1, file_b64 = NULL WHERE id = ?").bind(id).run();
        if (emailed) await catchUp(env, id);
      } catch (_) {}
    })();
    if (context.waitUntil) context.waitUntil(bg); else await bg;
  }
  if (id == null && !emailed) return json({ ok: false, error: "服务器暂时无法接收，请稍后再试" }, 503);
  return json({ ok: true, stored: id != null, emailed }, 200);
}

export function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type",
    },
  });
}
