// POST /api/submit —— 宿主「申请上架」按钮：用户把自制脚本连同署名、使用说明发来审核。
// 做两件事：① 存一行到 D1 表 submissions（不含文件本体，只存元数据）；
//            ② 若配了 RESEND_API_KEY，把脚本打包文件作为附件、连同署名/说明发到作者邮箱，
//               回复地址=提交者邮箱，作者审核通过后手动上架。
// 返回 200=已收到。附件走 base64；宿主端限制在 8MB 以内。
//
// 环境变量同 feedback.js：RESEND_API_KEY、FEEDBACK_TO（默认 jj100kmyeyes@gmail.com）、FEEDBACK_FROM。
// D1 绑定名 DB。建表见 migrations/submissions.sql。

function cut(s, n) { return String(s == null ? "" : s).slice(0, n); }
function looksLikeEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim()); }

async function forwardSubmission(env, { id, name, author, notes, email, version, type, revit, filename, fileB64 }) {
  if (!env.RESEND_API_KEY) return false;
  const to = env.FEEDBACK_TO || "jj100kmyeyes@gmail.com";
  const from = env.FEEDBACK_FROM || "THL Feedback <onboarding@resend.dev>";
  const lines = [
    "【上架申请】" + name + "（id: " + id + "，v" + (version || "?") + "，" + (type || "?") + "）",
    "署名：" + (author || "（未填）"),
    "提交者邮箱：" + (email || "（未填）"),
    "Revit：" + (revit || "?"),
    "",
    "使用说明：",
    notes || "（未填）",
    "",
    "脚本见附件 " + filename + "，审核通过后用 tools/thl_sign.py 签名再上架。",
  ];
  const body = {
    from,
    to: [to],
    subject: "[天河落上架申请] " + name + " by " + (author || "?"),
    text: lines.join("\n"),
    attachments: [{ filename: filename || (id + ".zip"), content: fileB64 }],
  };
  if (looksLikeEmail(email)) body.reply_to = String(email).trim();
  const r = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return r.ok;
}

export async function onRequestPost({ request, env }) {
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
  try {
    const text = await request.text();
    if (text.length > 12 * 1024 * 1024) return json({ ok: false, error: "文件过大" }, 413);
    const e = JSON.parse(text);
    const name = cut(e.name, 120).trim();
    const author = cut(e.author, 80).trim();
    const notes = cut(e.notes, 4000).trim();
    const fileB64 = typeof e.fileB64 === "string" ? e.fileB64 : "";
    if (!name || !author || !notes || !fileB64) return json({ ok: false, error: "缺少必填项或脚本文件" }, 400);
    const meta = {
      id: cut(e.id, 80), name, author, notes, email: cut(e.email, 200).trim(),
      version: cut(e.version, 40), type: cut(e.type, 20), revit: cut(e.revit, 20),
      filename: cut(e.filename, 120) || (cut(e.id, 80) + ".zip"), fileB64,
    };
    const size = Math.floor(fileB64.length * 3 / 4); // base64 → 原始字节约数
    const now = Math.floor(Date.now() / 1000);
    const day = new Date().toISOString().slice(0, 10);
    const ip = (request.headers.get("CF-Connecting-IP") || "").slice(0, 45) || null;
    const cf = request.cf || {};

    let emailed = 0;
    try { emailed = (await forwardSubmission(env, meta)) ? 1 : 0; } catch (_) { emailed = 0; }

    if (env.DB) {
      try {
        await env.DB.prepare(
          "INSERT INTO submissions (ts, day, pid, name, author, notes, email, version, type, revit, size, ip, country, city, emailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(now, day, meta.id || null, name, author, notes, meta.email || null, meta.version || null, meta.type || null, meta.revit || null, size, ip, cf.country || null, cf.city || null, emailed).run();
      } catch (_) { /* 入库失败不影响：邮件可能已发 */ }
    }
    return json({ ok: true, emailed: !!emailed }, 200);
  } catch (err) {
    return json({ ok: false, error: "服务器错误" }, 500);
  }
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
