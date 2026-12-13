// POST /api/feedback —— 宿主「反馈」按钮把用户的邮箱 + 意见发到这里。
// 做两件事：① 存进 D1 表 feedback（永不丢）；② 若配了 RESEND_API_KEY，转发邮件到作者邮箱，
//            回复地址设成用户邮箱，作者在 gmail 里直接回复即可。
// 返回 200 表示已收到（已入库）；邮件转发是尽力而为，没配密钥时只入库。
//
// 需要在 Cloudflare Pages 环境变量里配置（Settings → Environment variables）：
//   RESEND_API_KEY   —— Resend 的 API Key（https://resend.com，免费额度足够；需验证 tianheluo.com 域名）
//   FEEDBACK_TO      —— 收件邮箱，默认 jj100kmyeyes@gmail.com
//   FEEDBACK_FROM    —— 发件人，默认 onboarding@resend.dev（免域名验证；此时收件人必须是 Resend 注册邮箱）
// D1 绑定名 DB（与 events 相同）。建表见 migrations/feedback.sql。

const KEEP_SECONDS = 365 * 86400; // 反馈保留 1 年

function cut(s, n) { return String(s == null ? "" : s).slice(0, n); }
function looksLikeEmail(s) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(s || "").trim()); }

async function forwardEmail(env, { email, message, product, version, revit, ip, cf }) {
  if (!env.RESEND_API_KEY) return false;
  const to = env.FEEDBACK_TO || "jj100kmyeyes@gmail.com";
  const from = env.FEEDBACK_FROM || "THL Feedback <onboarding@resend.dev>";
  const lines = [
    message, "",
    "————",
    "产品：" + (product || "?") + "  版本：" + (version || "?") + "  Revit：" + (revit || "?"),
    "用户邮箱：" + (email || "（未填）"),
    "地区：" + [cf.country, cf.region, cf.city].filter(Boolean).join(" / "),
  ];
  const body = {
    from,
    to: [to],
    subject: "[天河落反馈] " + (product || "host") + (version ? " v" + version : ""),
    text: lines.join("\n"),
  };
  if (looksLikeEmail(email)) body.reply_to = String(email).trim(); // 作者可直接回复用户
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
    if (text.length > 8000) return json({ ok: false, error: "内容过长" }, 400);
    const e = JSON.parse(text);
    const message = cut(e.message, 4000).trim();
    if (!message) return json({ ok: false, error: "反馈内容为空" }, 400);
    const email = cut(e.email, 200).trim();
    const product = cut(e.product, 40);
    const version = cut(e.version, 40);
    const revit = cut(e.revit, 20);
    const now = Math.floor(Date.now() / 1000);
    const day = new Date().toISOString().slice(0, 10);
    const cf = request.cf || {};
    const ip = (request.headers.get("CF-Connecting-IP") || "").slice(0, 45) || null;

    let emailed = 0;
    try { emailed = (await forwardEmail(env, { email, message, product, version, revit, ip, cf })) ? 1 : 0; }
    catch (_) { emailed = 0; } // 邮件失败不影响入库

    if (env.DB) {
      try {
        await env.DB.prepare(
          "INSERT INTO feedback (ts, day, email, message, product, version, revit, ip, country, city, emailed) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)"
        ).bind(now, day, email || null, message, product || null, version || null, revit || null, ip, cf.country || null, cf.city || null, emailed).run();
        if (Math.random() < 0.02)
          await env.DB.prepare("DELETE FROM feedback WHERE ts < ?").bind(now - KEEP_SECONDS).run();
      } catch (_) { /* 入库失败也别让用户白写，继续返回 ok，邮件可能已发 */ }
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
