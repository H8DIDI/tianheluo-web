// 图纸验版：现场扫图纸上的二维码（天河落插件「图纸验版二维码」盖的章）后，验版页调这里比对版本。
// GET /api/verify?src=<最新版本清单 CSV 地址>&s=<图号>&r=<章上的版本>
// 由服务器去取 CSV（浏览器直接跨站取会被 CSP / CORS 拦），只返回比对结果，不转发清单原文。
// 清单格式（插件导出的就是这个）：第一列图号、第二列当前版本、第三列日期，第一行表头可有可无。
const MAX_BYTES = 512 * 1024;

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { "content-type": "application/json; charset=utf-8", "cache-control": "no-store" },
  });
}

// 简单 CSV 解析：支持双引号包裹、引号转义、逗号或制表符分隔
export function parseCsv(text) {
  const rows = [];
  let row = [], cur = "", q = false;
  const sep = text.split("\n", 1)[0].includes("\t") && !text.split("\n", 1)[0].includes(",") ? "\t" : ",";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cur += '"'; i++; } else q = false;
      } else cur += ch;
    } else if (ch === '"') q = true;
    else if (ch === sep) { row.push(cur); cur = ""; }
    else if (ch === "\n") { row.push(cur); rows.push(row); row = []; cur = ""; }
    else if (ch !== "\r") cur += ch;
  }
  if (cur !== "" || row.length) { row.push(cur); rows.push(row); }
  return rows.map(r => r.map(c => c.replace(/^\uFEFF/, "").trim()));
}

export function lookup(rows, sheet) {
  const key = String(sheet).trim().toLowerCase();
  for (const r of rows) {
    if (r.length >= 2 && r[0].toLowerCase() === key) return { current: r[1] || "0", date: r[2] || "", name: r[3] || "" };
  }
  return null;
}

export async function onRequestGet({ request }) {
  const u = new URL(request.url);
  const src = u.searchParams.get("src") || "";
  const s = (u.searchParams.get("s") || "").slice(0, 80);
  const r = (u.searchParams.get("r") || "0").slice(0, 40);
  if (!s) return json({ ok: false, error: "缺少图号" }, 400);
  let target;
  try { target = new URL(src); } catch (e) { return json({ ok: false, error: "清单地址无效" }, 400); }
  if (target.protocol !== "https:") return json({ ok: false, error: "清单地址必须是 https" }, 400);
  let resp;
  try {
    resp = await fetch(target.toString(), { redirect: "follow", headers: { "user-agent": "tianheluo-verify/1.0" }, cf: { cacheTtl: 60 } });
  } catch (e) {
    return json({ ok: false, error: "取不到清单" }, 502);
  }
  if (!resp.ok) return json({ ok: false, error: `清单地址返回 ${resp.status}` }, 502);
  const buf = await resp.arrayBuffer();
  if (buf.byteLength > MAX_BYTES) return json({ ok: false, error: "清单太大（超过 512KB）" }, 413);
  const rows = parseCsv(new TextDecoder("utf-8").decode(buf));
  const hit = lookup(rows, s);
  if (!hit) return json({ ok: true, found: false });
  return json({ ok: true, found: true, current: hit.current, date: hit.date, name: hit.name, latest: hit.current === r });
}
