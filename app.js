// 插件数据渲染 + 下载数 / 热门榜（页面主体已有静态版；这里用实时数据替换）
const MATURITY = { proven: "项目实战", tested: "已实测", beta: "试用" };
const MATURITY_NOTE = {
  proven: "已在市政项目的实际出图中使用（2026 年 10 月）。",
  tested: "在测试项目里自动跑通并核对了结果，还没在真实项目里用过，欢迎反馈。",
  beta: "做好了、通过基本检查，还没在实际项目里用过；建议先在模型副本上试，有问题请反馈。",
};
const matTag = (p) => { const m = MATURITY[p.maturity] ? p.maturity : "beta"; return `<span class="tag m-${m}" title="${esc(MATURITY_NOTE[m])}">${MATURITY[m]}</span>`; };
const CAT_COLOR = {"井大样出图": "#818CF8", "井与排管": "#3FA9FF", "场地与道路": "#F59E0B", "机电管线": "#14B8A6", "结构与钢筋": "#10B981", "砌体与装修": "#D97757", "工程量统计": "#EAB308", "图纸与导出": "#06B6D4", "视图与显示": "#38BDF8", "标注与标记": "#E879F9", "参数与族": "#FB923C", "模型检查与清理": "#A78BFA", "协同与对接": "#84CC16", "工位小工具": "#F472B6"};
// 全站插件累计下载低于这个数时，热榜还没有参考价值：标题改为“精选上架”，不再展示“还没有数据”的提示语
const COLD_THRESHOLD = 50;
// 插件详情页网址。用函数拼接，避免搜索引擎把 JS 里的字面量当成真实链接去抓取（会得到一个 404）
const pageUrl = (id) => "/plugins/".concat(encodeURIComponent(id));

// 导航栏/页脚由 tools/build_seo.py 直接写进每个页面的 HTML（爬虫不执行 JS，所以不能靠这里注入）。

// plugins.json 全站只拉一次：fx.js（命令舱搜索）与这里共用同一个请求
async function loadData() {
  window.__thlPlugins = window.__thlPlugins || fetch("/plugins.json", { cache: "no-cache" }).then((r) => r.json());
  const d = await window.__thlPlugins;
  if (d.lexicon) LEX = d.lexicon;
  return d;
}

// Revit 2020 的商店清单（宿主 2020 版读的同一份）；只在需要时拉一次
async function loadData2020() {
  window.__thlPlugins2020 = window.__thlPlugins2020 || fetch("/plugins2020.json", { cache: "no-cache" }).then((r) => (r.ok ? r.json() : { plugins: [] })).catch(() => ({ plugins: [] }));
  return window.__thlPlugins2020;
}

// 下载统计（/api/stats）：失败时返回空，页面照常显示，只是不显示数字
let _stats;
async function loadStats() {
  if (_stats) return _stats;
  try {
    const r = await fetch("/api/stats");
    _stats = r.ok ? await r.json() : { plugins: {} };
  } catch { _stats = { plugins: {} }; }
  return _stats;
}
const total = (st, id) => (st.plugins && st.plugins[id] ? st.plugins[id].total : 0);
const week = (st, id) => (st.plugins && st.plugins[id] ? st.plugins[id].week : 0);
const fmt = (n) => (n >= 10000 ? (n / 10000).toFixed(1).replace(/\.0$/, "") + " 万" : n.toLocaleString("en-US"));

const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));

// 图标徽标：按分类配色 + 一个字（与宿主里的图标风格一致）
function badge(p, size) {
  const base = p.color || CAT_COLOR[p.category] || "#3FA9FF";
  const g = p.glyph || (p.name || "T").replace(/^(一键|清理重复|清理|强电)/, "").slice(0, 1);
  const fs = g.length > 1 ? 0.3 : 0.5;
  return `<span class="pic" style="width:${size}px;height:${size}px;font-size:${Math.round(size * fs)}px;background:linear-gradient(135deg,${base},${base}99);border-color:${base}88;color:#fff;font-weight:800">${esc(g)}</span>`;
}

// ---------- 一句话看懂 + 高亮（与 tools/build_seo.py 的 hl()/pitch_html()/use_tags() 输出一样的标记） ----------
// 词表来自清单里的 lexicon 字段（源头：content/lexicon.json）；动作=蓝、对象=金、安全承诺=绿
let LEX = {};
const SAFE_CLS = { "只读": "ro", "先预览": "pv", "可撤销": "ud", "可还原": "rs", "可恢复": "rs" };
const reEsc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
function hl(text, p) {
  const pt = p.pitch || {}, kind = {};
  (LEX.safe || []).forEach((t) => (kind[t] = "s"));
  (LEX.verb || []).forEach((t) => (kind[t] = "v"));
  (pt.obj || "").split(/[/、]/).map((t) => t.trim()).filter(Boolean).forEach((t) => (kind[t] = "o"));
  (pt.verb || "").split(/[/、]/).map((t) => t.trim()).filter(Boolean).forEach((t) => (kind[t] = "v"));
  const terms = Object.keys(kind).sort((a, b) => b.length - a.length);
  text = String(text || "");
  if (!terms.length) return esc(text);
  const rx = new RegExp(terms.map(reEsc).join("|"), "g"), seen = new Set();
  let out = "", last = 0, m;
  while ((m = rx.exec(text))) {
    const t = m[0];
    out += esc(text.slice(last, m.index)) + (seen.has(t) ? esc(t) : `<em class="h${kind[t]}">${esc(t)}</em>`);
    seen.add(t); last = m.index + t.length;
  }
  return out + esc(text.slice(last));
}
const pitchHtml = (p, big) => p.pitch ? `<div class="pitch${big ? " big" : ""}"><b class="pv">${esc(p.pitch.verb)}</b><span class="po">${esc(p.pitch.obj)}</span><i aria-hidden="true">→</i><span class="pr">${esc(p.pitch.result)}</span></div>` : "";
const useTags = (p) => p.pitch ? `<span class="tag how" title="${esc((LEX.how || {})[p.pitch.how] || "")}">${esc(p.pitch.how)}</span><span class="tag safe s-${SAFE_CLS[p.pitch.safe] || "ud"}" title="${esc((LEX.safeNote || {})[p.pitch.safe] || "")}">${esc(p.pitch.safe)}</span>` : "";

// opts.years：这个插件能在哪些 Revit 年份用（两份清单合并后的结果）；opts.dl2020：只有 Revit 2018~2024 清单里有，没有详情页
function card(p, st, opts = {}) {
  const n = total(st, p.id);
  const href = opts.dl2020 ? `/api/dl/r2020-${encodeURIComponent(p.id)}` : pageUrl(p.id);
  const ver = opts.years && opts.years.size ? `<span class="tag ver" title="能在这些 Revit 版本里用">Revit ${esc(yearsText(opts.years))}</span>` : "";
  const catTag = opts.years && !opts.showCat ? "" : `<span class="tag">${esc(p.category)}</span>`;   // 商店里已按分类分组，卡片上不再重复（搜索结果不分组，要显示）
  return `
  <a class="pc" href="${href}"${href.startsWith("/api/") ? ' title="下载插件包（也可以在 Revit 的「天河落 → 插件中心」里一键安装）"' : ""}>
    <div class="top">${badge(p, 44)}
      <h3>${esc(p.name)}<small>${esc(p.en)}</small></h3></div>
    ${pitchHtml(p)}
    <p>${hl(p.summary, p)}</p>
    <div class="meta">${useTags(p)}${matTag(p)}
      ${catTag}${ver}${p.tier === "community" ? '<span class="tag community">社区</span>' : ""}${n > 0 ? `<span class="tag dl">⬇ ${fmt(n)}</span>` : ""}</div>
  </a>`;
}

// 首页热榜区的标题：冷启动时改为“精选上架”，数据够了再换回“热门插件榜”
function popularTitles(cold) {
  const eyebrow = document.querySelector("[data-pop-eyebrow]");
  const title = document.querySelector("[data-pop-title]");
  if (eyebrow) eyebrow.textContent = cold ? "精选上架" : "热门插件榜";
  if (title) title.textContent = cold ? "精选上架插件 / 核心工程工作流" : "大家都在用";
}

// 热门榜：本周 / 总榜两个标签。数据不足时退化成“最新上架”。
async function renderPopular() {
  const box = document.getElementById("popular");
  if (!box) return;
  const limit = parseInt(box.dataset.limit || "5", 10);
  const [{ plugins }, st] = await Promise.all([loadData(), loadStats()]);
  const live = plugins.filter((p) => p.status !== "planned");
  const cold = live.reduce((s, p) => s + total(st, p.id), 0) < COLD_THRESHOLD;
  popularTitles(cold);
  const newest = () => [...live].sort((a, b) => (b.date || "").localeCompare(a.date || "")).slice(0, limit).map((p) => ({ p, n: null }));
  if (cold) {
    box.innerHTML = `<div class="rank-body"></div>`;
    box.querySelector(".rank-body").innerHTML = newest().map((r) => rankRow(r, 0)).join("");
    return;
  }
  let mode = "week";
  const draw = () => {
    const key = mode === "week" ? week : total;
    let rows = live.map((p) => ({ p, n: key(st, p.id) })).filter((r) => r.n > 0).sort((a, b) => b.n - a.n || a.p.name.localeCompare(b.p.name)).slice(0, limit);
    let note = "";
    if (rows.length === 0) {
      rows = newest();
      note = `<p class="rank-note">${mode === "week" ? "本周还没有新的下载，" : "还没有下载记录，"}先展示最新上架的插件。</p>`;
    }
    box.querySelector(".rank-body").innerHTML = note + rows.map((r, i) => rankRow(r, i)).join("");
    box.querySelectorAll(".rank-tabs button").forEach((b) => b.classList.toggle("on", b.dataset.m === mode));
  };
  box.innerHTML = `<div class="rank-tabs"><button data-m="week">本周热门</button><button data-m="all">总榜</button></div><div class="rank-body"></div>`;
  box.querySelector(".rank-tabs").addEventListener("click", (e) => { const m = e.target.dataset.m; if (m) { mode = m; draw(); } });
  draw();
}

function rankRow(r, i) {
  return `
      <a class="rk" href="${pageUrl(r.p.id)}">
        <span class="no ${i < 3 && r.n ? "top" : ""}">${i + 1}</span>
        ${badge(r.p, 40)}
        <span class="nm"><b>${esc(r.p.name)}</b><small>${esc(r.p.category)}${r.p.tier === "community" ? " · 社区" : ""}</small></span>
        <span class="cnt">${r.n === null ? esc(r.p.date || "") : `⬇ ${fmt(r.n)}`}</span>
      </a>`;
}

// 首页：精选（与 tools/build_seo.py 的 FEATURED_N 保持一致）
const FEATURED_N = 12;
async function renderFeatured() {
  const box = document.getElementById("featured");
  if (!box) return;
  const [{ plugins }, st] = await Promise.all([loadData(), loadStats()]);
  // 只放 FEATURED_N 个（按累计下载排序，没有数据时按清单顺序），其余在商店里看；全部塞进来会让首页变成几万像素高的长列表
  const live = plugins.filter((p) => p.status !== "planned");
  const rows = live.map((p, i) => ({ p, i, n: total(st, p.id) })).sort((a, b) => b.n - a.n || a.i - b.i).slice(0, FEATURED_N);
  box.innerHTML = rows.map((r) => card(r.p, st)).join("");
  const more = document.querySelector("[data-store-all]");
  if (more) more.textContent = `查看全部 ${live.length} 个插件 →`;
}

// ---- Revit 年份：插件清单里 revit 字段的写法同 plugin.json（"2026"、"2020,2026"、"2018-2026"、"2024+"） ----
const YEARS = [2018, 2019, 2020, 2021, 2022, 2023, 2024, 2025, 2026];
function parseYears(spec) {
  const out = new Set();
  for (const part of String(spec || "2026").split(",")) {
    const m = part.trim().match(/^(\d{4})(?:(\+)|-(\d{4}))?$/);
    if (!m) continue;
    const a = +m[1], b = m[2] ? 2026 : +(m[3] || m[1]);
    for (let y = a; y <= b; y++) if (YEARS.includes(y)) out.add(y);
  }
  return out;
}
// [2018..2026] → "2018–2026"；[2020, 2026] → "2020 · 2026"
function yearsText(ys) {
  const s = [...ys].sort((a, b) => a - b), parts = [];
  for (let i = 0; i < s.length;) {
    let j = i;
    while (j + 1 < s.length && s[j + 1] === s[j] + 1) j++;
    parts.push(j - i >= 2 ? `${s[i]}–${s[j]}` : s.slice(i, j + 1).join(" · "));
    i = j + 1;
  }
  return parts.join(" · ");
}

// 商店搜索：search.js 打分排序；万一 search.js 没加载到，退回原来的「包含这几个字」
let _sIdx, _sFor;
function searchRank(pool, q) {
  const S = window.THLSearch;
  if (!S) {
    const k = q.toLowerCase();
    return pool.filter(({ p }) => [p.name, p.en, p.summary, p.category, ...(p.aliases || []), ...(p.pitch ? [p.pitch.verb, p.pitch.obj, p.pitch.result] : [])].join(" ").toLowerCase().includes(k));
  }
  if (_sFor !== pool) { _sIdx = S.index(pool, (x) => S.pluginFields(x.p)); _sFor = pool; }
  return S.rank(_sIdx, q).map((r) => r.item);
}

// 商店：版本筛选 + 按功能分组 + 搜索 + 排序。状态写进网址（?v=2020&cat=…&q=…&sort=…），复制链接发给别人就是同一个结果。
// 两份清单合并成一份：plugins.json（Revit 2025/2026 宿主读）+ plugins2020.json（Revit 2018~2024 宿主读），按插件 id 合并年份。
async function renderStore() {
  const box = document.getElementById("plist");
  if (!box) return;
  const [data26, data20, st] = await Promise.all([loadData(), loadData2020(), loadStats()]);
  box.className = "slist";   // 静态版是一张卡片网格；这里改成按分组的区块
  const merged = new Map();
  // 宿主只读自己那份清单：2025/2026 读 plugins.json，2018~2024 读 plugins2020.json，再按 revit 字段过滤
  for (const [src, list] of [["26", data26.plugins], ["20", data20.plugins]]) {
    for (const p of list || []) {
      const ys = new Set([...parseYears(p.revit)].filter((y) => (src === "26" ? y >= 2025 : y <= 2024)));
      if (!ys.size) continue;
      const m = merged.get(p.id);
      if (m) { ys.forEach((y) => m.years.add(y)); continue; }
      merged.set(p.id, { p, years: ys, page: src === "26" });
    }
  }
  const all = [...merged.values()];
  // 2026-12 分类重排：旧分类名并到新分类（别处还按旧名上架时不会多出一个分类）
  const CAT_ALIAS = { "图纸视图": "视图与显示", "导出": "图纸与导出", "模型维护": "模型检查与清理" };
  for (const x of all) if (CAT_ALIAS[x.p.category]) x.p = { ...x.p, category: CAT_ALIAS[x.p.category] };
  const groups = [...(data26.groups || [])];
  for (const g of data20.groups || []) if (!groups.some((x) => x.name === g.name)) groups.push(g);
  const present = new Set(all.map((x) => x.p.category));
  const cats = [...groups.map((g) => g.name).filter((n) => present.has(n)), ...[...present].filter((n) => !groups.some((g) => g.name === n))];
  const gInfo = (name) => groups.find((g) => g.name === name) || { name, desc: "", color: CAT_COLOR[name] || "#3FA9FF" };

  const params = new URLSearchParams(location.search);
  const v0 = +(params.get("v") || params.get("revit"));   // 兼容旧网址 ?revit=2020
  let year = YEARS.includes(v0) ? v0 : 0;                    // 0 = 全部版本
  let cat = cats.includes(params.get("cat")) ? params.get("cat") : "";
  const defaultSort = Object.keys(st.plugins || {}).length ? "hot" : "new";
  let sort = ["hot", "new", "name"].includes(params.get("sort")) ? params.get("sort") : defaultSort;
  let qRaw = params.get("q") || "";
  const qInput = document.getElementById("q");
  qInput.value = qRaw;
  const chips = document.getElementById("chips");
  const sorts = document.getElementById("sorts") || chips;
  const syncUrl = () => {
    const u = new URLSearchParams();
    if (year) u.set("v", year);
    if (cat) u.set("cat", cat);
    if (qRaw.trim()) u.set("q", qRaw.trim());
    if (sort !== defaultSort) u.set("sort", sort);
    const qs = u.toString();
    history.replaceState(null, "", location.pathname + (qs ? "?" + qs : "") + location.hash);
  };
  const countFor = (y) => all.filter((x) => !y || x.years.has(y)).length;
  const sorter = (a, b) => sort === "hot" ? total(st, b.p.id) - total(st, a.p.id) || a.p.name.localeCompare(b.p.name)
    : sort === "new" ? (b.p.date || "").localeCompare(a.p.date || "") || a.p.name.localeCompare(b.p.name)
    : a.p.name.localeCompare(b.p.name);
  let lastCount = 0, searchTimer = 0;   // 当前结果数（埋点用）
  const draw = () => {
    const sEl = document.querySelector("[data-store-sub]");
    if (sEl) sEl.textContent = year
      ? `只显示能在 Revit ${year} 里用的插件，共 ${countFor(year)} 个。装好宿主后在 Revit 的「天河落 → 插件中心」里一键安装。`
      : "按 Revit 版本筛选，只看你的 Revit 能用的插件。装好宿主后在 Revit 的「天河落 → 插件中心」里一键安装。";
    chips.innerHTML =
      `<div class="frow"><span class="flabel">Revit 版本</span>` +
      [0, ...YEARS].map((y) => { const n = countFor(y); return `<button class="chip ${y === year ? "on" : ""}${n ? "" : " dim"}" data-y="${y}">${y || "全部"}<small>${n}</small></button>`; }).join("") +
      `</div><div class="frow"><span class="flabel">功能分类</span>` +
      ["", ...cats].map((c) => `<button class="chip ${c === cat ? "on" : ""}" data-c="${esc(c)}">${c ? esc(c) : "全部"}</button>`).join("") + `</div>`;
    const sortHtml = [["hot", "最热"], ["new", "最新"], ["name", "名称"]].map(([k, t]) => `<button class="chip ${k === sort ? "on" : ""}" data-s="${k}">${t}</button>`).join("");
    if (sorts !== chips) sorts.innerHTML = sortHtml;
    else chips.insertAdjacentHTML("beforeend", `<div class="frow"><span class="flabel">排序</span>${sortHtml}</div>`);   // 旧版页面没有排序行
    const q = qRaw.trim();
    const pool = all.filter(({ p, years }) => (!year || years.has(year)) && (!cat || p.category === cat));
    // 有搜索词时按相关程度排成一列（search.js：拼音、首字母、同音错字、近义词都能搜到），不再按分类分组
    const ranked = q ? searchRank(pool, q) : null;
    const list = ranked || pool;
    lastCount = list.length;
    if (!list.length) {
      box.innerHTML = `<div class="empty">${year ? `Revit ${year} 暂时没有匹配的插件` : "没有匹配的插件"}<br><small>可以试试拼音（daochu）、首字母（dc）或换个说法</small></div>`;
    } else if (ranked) {
      box.innerHTML = `<section class="sgroup"><h2 class="sgh">搜索结果<small>${ranked.length}</small></h2>` +
        `<p class="sgd">按相关程度排序，越靠前越贴近「${esc(q)}」。</p>` +
        `<div class="sgrid">${ranked.map((x) => card(x.p, st, { years: x.years, dl2020: !x.page, showCat: true })).join("")}</div></section>`;
    } else {
      // 按功能分组：分组顺序跟清单里的 groups 一致，组内按所选方式排序
      box.innerHTML = (cat ? [cat] : cats).map((c) => {
        const rows = list.filter((x) => x.p.category === c).sort(sorter);
        if (!rows.length) return "";
        const g = gInfo(c);
        return `<section class="sgroup"><h2 class="sgh"><span class="gdot" style="background:${esc(g.color || "#3FA9FF")}"></span>${esc(c)}<small>${rows.length}</small></h2>` +
          (g.desc ? `<p class="sgd">${esc(g.desc)}</p>` : "") +
          `<div class="sgrid">${rows.map((x) => card(x.p, st, { years: x.years, dl2020: !x.page })).join("")}</div></section>`;
      }).join("");
    }
    syncUrl();
  };
  const onChip = (e) => {
    const b = e.target.closest("button");
    if (!b) return;
    const { c, s, y } = b.dataset;
    if (c !== undefined) cat = c;
    if (s) sort = s;
    if (y !== undefined) year = +y;
    draw();
    if (window.thlTrack) window.thlTrack("store_filter", lastCount, y !== undefined ? "v" + (y || "all") : (c || s || "all"));
  };
  chips.addEventListener("click", onChip);
  if (sorts !== chips) sorts.addEventListener("click", onChip);
  qInput.addEventListener("input", (e) => {
    qRaw = e.target.value; draw();
    clearTimeout(searchTimer);
    searchTimer = setTimeout(() => { const v = qRaw.trim(); if (v.length >= 2 && window.thlTrack) window.thlTrack("store_search", lastCount, v); }, 1200);
  });
  draw();
}

// 插件详情页是静态生成的（plugins/<id>.html）；这里只把下载次数补上
async function hydrateStats() {
  const els = document.querySelectorAll("[data-dl]");
  if (!els.length) return;
  const st = await loadStats();
  els.forEach((el) => {
    const n = total(st, el.dataset.dl), w = week(st, el.dataset.dl);
    if (n > 0) el.textContent = `${fmt(n)} 次${w > 0 ? `（本周 ${fmt(w)}）` : ""}`;
  });
}

renderFeatured(); renderPopular(); renderStore(); hydrateStats();
