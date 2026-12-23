// GET /api/dl/<id>  —— 下载插件（或宿主更新包），同时给这个 id 计一次数，然后把文件直接返回。
// 设计原则：计数绝不能影响下载——数据库出任何问题都照常下载。
//   - id 必须是商店清单(plugins.json)里的插件，或宿主(host.json)里的资源；其它一律 404（防止乱写数据库）。
//   - 同一个访问者（按 IP 网段）对同一个 id，1 小时内只算 1 次（用加盐哈希做去重键，哈希约 2 天后清理）。
//   - 每次计数同时写一条明细 download_geo（访问者 IP + Cloudflare 按 IP 估算的国家/省/城市/大致经纬度）。
//     仅供站长分析，不对外展示、不出售、不分享；保留 180 天。见 migrations/download_geo.sql、ip_columns.sql。
//   - 只统计 GET；HEAD/探测不计数；脚本、爬虫、监控（按 User-Agent 判断，见 shouldCount）也不计数。

const DEDUPE_SECONDS = 3600;
const GEO_KEEP_SECONDS = 180 * 86400;

async function sha256Hex(text) {
  const buf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text));
  return [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, "0")).join("");
}

/** 地区：Cloudflare 按 IP 估算的城市级位置（request.cf）。经纬度保留两位小数（约 1 公里），不是住址。 */
function geoOf(request) {
  const cf = request.cf || {};
  const coord = (v) => { const n = parseFloat(v); return Number.isFinite(n) ? Math.round(n * 100) / 100 : null; };
  return { country: cf.country || null, region: cf.region || null, city: cf.city || null, lat: coord(cf.latitude), lon: coord(cf.longitude) };
}

/** 访问者标识：IPv4 取前 3 段（/24），IPv6 取前 3 个十六进制段（/48）。
 *  很多运营商/代理会在一个地址池里轮换出口 IP，用完整 IP 去重会把同一个人算成多次。 */
function ipPrefix(ip) {
  if (ip.includes(":")) return ip.split(":").slice(0, 3).join(":");
  const parts = ip.split(".");
  return parts.length === 4 ? parts.slice(0, 3).join(".") : ip;
}

/** 只给真人/宿主的下载计数：浏览器（Mozilla/…，且不带 bot/crawl/headless 等字样）或宿主（THL-Host/…）。
 *  命令行工具、脚本、爬虫、监控（curl、python、HealthCheck…）照常能下载，但不计数、不写地区明细；
 *  自己的检查脚本也可以加请求头 X-THL-Check: 1 明确跳过。 */
function shouldCount(request) {
  if (request.headers.get("X-THL-Check")) return false;
  const ua = request.headers.get("User-Agent") || "";
  if (/^THL-Host\//.test(ua)) return true;
  if (!/^Mozilla\//.test(ua)) return false;
  return !/bot|crawl|spider|slurp|headless|monitor|health|check|scan|preview|fetch|python|curl|wget|httpx|java|go-http|node/i.test(ua);
}

async function loadJson(env, request, path) {
  const res = await env.ASSETS.fetch(new URL(path, request.url));
  if (!res.ok) return null;
  try { return await res.json(); } catch { return null; }
}

/** 把 id 解析成 { file, countId }。plugin id → /plugins.json；host-net8 / host-net10 / host-installer → /host.json */
async function resolve(env, request, id) {
  // Revit 2020：宿主更新包 host2020-net472 → /host2020.json；插件 r2020-<id> → /plugins2020.json（计数并入同一个插件 id）
  if (id.startsWith("host2020-")) {
    const host = await loadJson(env, request, "/host2020.json");
    const a = host && host.assets && host.assets[id.slice(9)];
    return a ? { file: a.file, countId: "host" } : null;
  }
  if (id.startsWith("r2020-")) {
    const cat = await loadJson(env, request, "/plugins2020.json");
    const p = cat && (cat.plugins || []).find((x) => x.id === id.slice(6));
    return p && p.file ? { file: p.file, countId: p.id } : null;
  }
  if (id.startsWith("host-")) {
    const host = await loadJson(env, request, "/host.json");
    if (!host) return null;
    const key = id.slice(5);
    if (key === "installer") return host.installer ? { file: host.installer.file, countId: "host" } : null;
    if (key === "setup") return { file: (host.setup && host.setup.file) || "/dl/THL-Setup.exe", countId: "host" };   // exe 安装程序（Revit 2018 ~ 2026）
    const a = host.assets && host.assets[key];
    return a ? { file: a.file, countId: "host" } : null;
  }
  const cat = await loadJson(env, request, "/plugins.json");
  const p = cat && (cat.plugins || []).find((x) => x.id === id);
  return p && p.file ? { file: p.file, countId: p.id } : null;
}

async function count(env, request, countId) {
  try {
    if (!env.DB) return;
    const ip = ipPrefix(request.headers.get("CF-Connecting-IP") || "unknown");
    const now = Math.floor(Date.now() / 1000);
    const bucket = Math.floor(now / DEDUPE_SECONDS);
    const key = await sha256Hex(`${env.HASH_SALT || "salt"}|${ip}|${countId}|${bucket}`);
    const ins = await env.DB.prepare("INSERT OR IGNORE INTO dedupe (k, ts) VALUES (?, ?)").bind(key, now).run();
    if (ins.meta && ins.meta.changes === 0) return; // 1 小时内同一访问者已计过
    const day = new Date().toISOString().slice(0, 10);
    await env.DB.prepare(
      "INSERT INTO downloads (plugin_id, day, count) VALUES (?, ?, 1) ON CONFLICT(plugin_id, day) DO UPDATE SET count = count + 1"
    ).bind(countId, day).run();
    // 地区明细：和计数同一次下载才写一条，所以明细条数 = 计入总数的下载次数。写失败只丢这一条明细，不影响计数。
    try {
      const g = geoOf(request);
      await env.DB.prepare(
        "INSERT INTO download_geo (ts, plugin_id, country, region, city, lat, lon, ip) VALUES (?, ?, ?, ?, ?, ?, ?, ?)"
      ).bind(now, countId, g.country, g.region, g.city, g.lat, g.lon, (request.headers.get("CF-Connecting-IP") || "").slice(0, 45) || null).run();
    } catch (e) { /* 表还没建好等情况：忽略 */ }
    if (Math.random() < 0.02) { // 顺手清理：2 天前的去重记录、180 天前的下载明细
      await env.DB.prepare("DELETE FROM dedupe WHERE ts < ?").bind(now - 2 * 86400).run();
      try { await env.DB.prepare("DELETE FROM download_geo WHERE ts < ?").bind(now - GEO_KEEP_SECONDS).run(); } catch (e) { /* 忽略 */ }
    }
  } catch (e) { /* 计数失败不影响下载 */ }
}

export async function onRequest({ request, env, params, waitUntil }) {
  const id = String(params.id || "");
  // pages.dev 地址不经过 Cloudflare 防火墙和限流，跳回 tianheluo.com 由那里把关（见 functions/dl/_middleware.js）
  const u = new URL(request.url);
  if (u.hostname.endsWith(".pages.dev")) return Response.redirect(`https://tianheluo.com${u.pathname}${u.search}`, 301);
  if (!/^[a-z0-9][a-z0-9-]{1,60}$/.test(id) || !["GET", "HEAD"].includes(request.method))
    return new Response(JSON.stringify({ error: "not found" }), { status: 404, headers: { "Content-Type": "application/json" } });

  const hit = await resolve(env, request, id);
  if (!hit) return new Response(JSON.stringify({ error: "unknown id" }), { status: 404, headers: { "Content-Type": "application/json" } });

  const file = await env.ASSETS.fetch(new URL(hit.file, request.url));
  if (!file.ok) return new Response(JSON.stringify({ error: "file missing" }), { status: 404, headers: { "Content-Type": "application/json" } });

  if (request.method === "GET" && shouldCount(request)) waitUntil(count(env, request, hit.countId));

  const name = id === "host-setup" ? "THL-Setup.exe" : hit.file.split("/").pop();   // 安装程序文件带版本号存放，下载时仍叫 THL-Setup.exe
  const headers = new Headers(file.headers);
  headers.set("Content-Disposition", `attachment; filename="${name}"`);
  headers.set("Cache-Control", "no-store");
  headers.set("X-Content-Type-Options", "nosniff");
  return new Response(file.body, { status: 200, headers });
}
