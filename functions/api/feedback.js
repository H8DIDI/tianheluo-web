// POST /api/feedback —— 宿主「反馈」按钮把用户的邮箱 + 意见发到这里。
// 顺序：① 先存进 D1 表 feedback（永不丢）→ ② 再用 Resend 转发到作者邮箱（回复地址=用户邮箱）
//       → ③ 发信成功就把 emailed 标 1，并在后台顺手补发之前没发出去的（额度用完、Resend 故障时积压的）。
// 对用户：只要「入库」或「发信」有一样成功就返回 200（宿主提示发送成功）；两样都失败才返回 503。
//
// Cloudflare Pages 环境变量：
//   RESEND_API_KEY —— Resend 密钥（加密变量）。没配时只入库，不发信，之后配上会自动补发。
//   FEEDBACK_TO    —— 收件邮箱，默认 jj100kmyeyes@gmail.com
//   FEEDBACK_FROM  —— 发件人，默认 onboarding@resend.dev（免域名验证；此时收件人必须是 Resend 注册邮箱）
// D1 绑定名 DB。建表见 migrations/feedback.sql。

const KEEP_SECONDS = 365 * 86400; // 反馈保留 1 年
const CATCHUP = 3;                // 每次发信成功后最多补发几条积压

function cut(s, n) { return String(s == null ? "" : s).slice(0, n); }
function looksLikeEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim()); }

async function sendMail(env, r, late) {
  if (!env.RESEND_API_KEY) return false;
  const lines = [
    r.message, "",
    "————",
    "产品：" + (r.product || "?") + "  版本：" + (r.version || "?") + "  Revit：" + (r.revit || "?"),
    "用户邮箱：" + (r.email || "（未填）"),
    "地区：" + [r.country, r.city].filter(Boolean).join(" / "),
  ];
  if (late) lines.push("（补发：原提交于 " + (r.day || "?") + "，当时邮件额度不足或发送失败）");
  const body = {
    from: env.FEEDBACK_FROM || "THL Feedback <onboarding@resend.dev>",
    to: [env.FEEDBACK_TO || "jj100kmyeyes@gmail.com"],
    subject: "[天河落反馈] " + (r.product || "host") + (r.version ? " v" + r.version : "") + (late ? "（补发）" : ""),
    text: lines.join("\n"),
  };
  if (looksLikeEmail(r.email)) body.reply_to = String(r.email).trim();
  const res = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { "Authorization": "Bearer " + env.RESEND_API_KEY, "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
  return res.ok; // 超额度时 Resend 返回 429 → false，记录保持 emailed=0 等补发
}

async function catchUp(env, skipId) {
  try {
    const { results } = await env.DB.prepare(
      "SELECT * FROM feedback WHERE emailed = 0 AND id != ? ORDER BY ts LIMIT ?").bind(skipId || 0, CATCHUP).all();
    for (const r of results || []) {
      if (!(await sendMail(env, r, true))) break; // 又失败了（额度仍不足）就停，下次再补
      await env.DB.prepare("UPDATE feedback SET emailed = 1 WHERE id = ?").bind(r.id).run();
    }
  } catch (_) { /* 补发失败不影响本次请求 */ }
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const json = (obj, status) => new Response(JSON.stringify(obj), {
    status, headers: { "Content-Type": "application/json", "Access-Control-Allow-Origin": "*" },
  });
  let e;
  try {
    const text = await request.text();
    if (text.length > 8000) return json({ ok: false, error: "内容过长" }, 400);
    e = JSON.parse(text);
  } catch (_) { return json({ ok: false, error: "请求格式不对" }, 400); }

  const message = cut(e.message, 4000).trim();
  if (!message) return json({ ok: false, error: "反馈内容为空" }, 400);
  const cf = request.cf || {};
  const row = {
    email: cut(e.email, 200).trim(), message,
    product: cut(e.product, 40), version: cut(e.version, 40), revit: cut(e.revit, 20),
    country: cf.country || null, city: cf.city || null, day: new Date().toISOString().slice(0, 10),
  };
  const now = Math.floor(Date.now() / 1000);
  const ip = (request.headers.get("CF-Connecting-IP") || "").slice(0, 45) || null;

  // ① 先入库
  let id = null;
  if (env.DB) {
    try {
      const r = await env.DB.prepare(
        "INSERT INTO feedback (ts, day, email, message, product, version, revit, ip, country, city, emailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0) RETURNING id"
      ).bind(now, row.day, row.email || null, message, row.product || null, row.version || null, row.revit || null, ip, row.country, row.city).first();
      id = r ? r.id : null;
    } catch (_) { id = null; }
  }
  // ② 再发信
  let emailed = false;
  try { emailed = await sendMail(env, row, false); } catch (_) { emailed = false; }
  // ③ 标记 + 后台补发积压 + 偶尔清理过期
  if (env.DB) {
    const bg = (async () => {
      try {
        if (id && emailed) await env.DB.prepare("UPDATE feedback SET emailed = 1 WHERE id = ?").bind(id).run();
        if (emailed) await catchUp(env, id);
        if (Math.random() < 0.02) await env.DB.prepare("DELETE FROM feedback WHERE ts < ?").bind(now - KEEP_SECONDS).run();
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
