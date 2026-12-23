"""SEO 构建：把原来靠 JS 才能看到的内容，生成成搜索引擎直接能读的静态 HTML。只用标准库，可重复运行。
  1. plugins/<id>.html   每个插件一个独立网址 /plugins/<id>（独立标题、描述、JSON-LD、同类插件内链）
  2. 各页面的导航栏/页脚   原来由 app.js 注入，百度等爬虫看不到；现在直接写进 HTML
  3. 首页/商店的插件列表   写在 <!--seo:xxx-->…<!--/seo:xxx--> 之间；浏览器里 JS 加载后会用实时数据替换
  4. sitemap.xml          含全部页面和插件详情页，不含 .txt/.json 等非网页文件
  5. content/plugins/<id>.json  手写的插件长文案（解决什么问题/怎么用/注意事项/示意图/SEO 标题）。
     不属于插件包，改它不需要升版本；其中的 summary 会同步写回 plugins.json，让商店卡片也用上好摘要。
用法：python tools/build_seo.py        （tools/publish.py 发布时会自动调用）
"""
import datetime
import hashlib
import html
import json
import pathlib
import re

SITE = pathlib.Path(__file__).resolve().parent.parent
BASE = "https://tianheluo.com"
TODAY = datetime.date.today().isoformat()

CONTENT_DIR = SITE / "content" / "plugins"
CONTENT = {}

STATUS = {"stable": "稳定版", "beta": "测试版", "planned": "计划中"}
CAT_COLOR = {"井大样出图": "#818CF8", "井与排管": "#3FA9FF", "场地与道路": "#F59E0B", "机电管线": "#14B8A6", "结构与钢筋": "#10B981", "砌体与装修": "#D97757", "工程量统计": "#EAB308", "图纸与导出": "#06B6D4", "视图与显示": "#38BDF8", "标注与标记": "#E879F9", "参数与族": "#FB923C", "模型检查与清理": "#A78BFA", "协同与对接": "#84CC16", "工位小工具": "#F472B6"}
GH = ('<svg class="ghi" viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path fill="currentColor" d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.6 7.6 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z"/></svg>')

# 页面文件名 → 导航里高亮哪一项
ACTIVE = {"index": "", "more": "more", "start": "start", "store": "store", "install": "install", "ai-port": "", "developers": "developers", "ai": "developers", "contact": "contact", "privacy": "", "verify": "", "404": ""}
# 页面文件名 → 面包屑里显示的名字（首页和 404 不需要）
CRUMB = {"more": "更多", "start": "快速上手", "store": "插件商店", "install": "安装指南", "ai-port": "AI 端口教程", "developers": "开发者", "contact": "交流群与联系", "privacy": "隐私说明", "verify": "图纸验版"}
ASSETS = ("style.css", "fx.css", "search.js", "app.js", "fx.js", "verify.js")   # 带版本号引用，配合 _headers 里的长缓存
LASTMOD_FILE = SITE / "tools" / "lastmod.json"        # 记录每个页面内容的哈希和最后修改日期，保证构建结果可重复


def esc(s):
    return html.escape(str(s), quote=True)


MATURITY = {"proven": "项目实战", "tested": "已实测", "beta": "试用"}
MATURITY_NOTE = {"proven": "已在市政项目的实际出图中使用（2026 年 10 月）。",
                 "tested": "在测试项目里自动跑通并核对了结果，还没在真实项目里用过，欢迎反馈。",
                 "beta": "做好了、通过基本检查，还没在实际项目里用过；建议先在模型副本上试，有问题请反馈。"}


def mat_tag(p):
    m = p.get("maturity") or "beta"
    return f'<span class="tag m-{m}" title="{esc(MATURITY_NOTE[m])}">{MATURITY[m]}</span>'


def ld(obj):
    """JSON-LD 放进 <script> 里，要避开 </script>。"""
    return json.dumps(obj, ensure_ascii=False).replace("</", "<\\/")


def load_content():
    CONTENT.clear()
    if CONTENT_DIR.is_dir():
        for f in sorted(CONTENT_DIR.glob("*.json")):
            CONTENT[f.stem] = json.loads(f.read_text(encoding="utf-8"))


def rich(s):
    """文案里允许的简单标记：[文字](/路径) 内链、**加粗**、`代码`。其余一律转义。"""
    s = esc(s)
    s = re.sub(r"\[([^\]]+)\]\((/[^)\s]*)\)", r'<a href="\2" style="color:var(--blue)">\1</a>', s)
    s = re.sub(r"\*\*([^*]+)\*\*", r"<b>\1</b>", s)
    return re.sub(r"`([^`]+)`", r"<code>\1</code>", s)


LEXICON = {}
SAFE_CLS = {"只读": "ro", "先预览": "pv", "可撤销": "ud", "可还原": "rs", "可恢复": "rs"}


def load_lexicon():
    f = SITE / "content" / "lexicon.json"
    LEXICON.clear()
    if f.exists():
        LEXICON.update({k: v for k, v in json.loads(f.read_text(encoding="utf-8")).items() if not k.startswith("_")})


def hl_terms(p):
    """要高亮的词：插件自己的动作(v)/对象(o) + 词表里的通用动作(v) 和安全承诺(s)。长词优先。"""
    pt = p.get("pitch") or {}
    terms = {}
    for t in (LEXICON.get("safe") or []):
        terms[t] = "s"
    for t in (LEXICON.get("verb") or []):
        terms[t] = "v"
    for t in re.split(r"[/、]", pt.get("obj", "")):
        if len(t.strip()) >= 1:
            terms[t.strip()] = "o"
    for t in re.split(r"[/、]", pt.get("verb", "")):
        if t.strip():
            terms[t.strip()] = "v"
    return sorted(terms.items(), key=lambda kv: -len(kv[0]))


def hl(text, p):
    """把说明里的动作词、对象词、安全承诺包成 <em class="hv|ho|hs">。同一个词只高亮第一次，避免满屏花。"""
    terms = hl_terms(p)
    if not terms:
        return esc(text)
    kind = dict(terms)
    rx = re.compile("|".join(re.escape(t) for t, _ in terms))
    out, last, seen = [], 0, set()
    for m in rx.finditer(text):
        t = m.group(0)
        out.append(esc(text[last:m.start()]))
        out.append(esc(t) if t in seen else f'<em class="h{kind[t]}">{esc(t)}</em>')
        seen.add(t)
        last = m.end()
    out.append(esc(text[last:]))
    return "".join(out)


def pitch_html(p):
    """一句话看懂：【动作】对象 → 结果。"""
    pt = p.get("pitch")
    if not pt:
        return ""
    return (f'<div class="pitch"><b class="pv">{esc(pt["verb"])}</b><span class="po">{esc(pt["obj"])}</span>'
            f'<i aria-hidden="true">→</i><span class="pr">{esc(pt["result"])}</span></div>')


def use_tags(p):
    """怎么用（一键/框选/点选/先选中/对话框）+ 安全承诺（只读/先预览/可撤销/可还原）。"""
    pt = p.get("pitch")
    if not pt:
        return ""
    how = (LEXICON.get("how") or {}).get(pt.get("how"), "")
    safe = (LEXICON.get("safeNote") or {}).get(pt.get("safe"), "")
    return (f'<span class="tag how" title="{esc(how)}">{esc(pt["how"])}</span>'
            f'<span class="tag safe s-{SAFE_CLS.get(pt.get("safe"), "ud")}" title="{esc(safe)}">{esc(pt["safe"])}</span>')


def apply_content(catalog, with_summary):
    """把 content/ 里手写的名字、一句话、摘要、词表写回商店清单（插件包不动，不用升版本）。
    改了名字的，旧名字留在 aliases 里，搜旧名也能搜到。返回是否有改动。"""
    before = json.dumps(catalog, ensure_ascii=False, sort_keys=True)
    for p in catalog.get("plugins", []):
        c = CONTENT.get(p["id"], {})
        if c.get("name") and c["name"] != p["name"]:
            p["aliases"] = sorted(set((p.get("aliases") or []) + [p["name"]]))
            p["name"] = c["name"]
        if c.get("pitch"):
            p["pitch"] = c["pitch"]
        if with_summary and c.get("summary"):
            p["summary"] = c["summary"]
    if LEXICON:
        catalog["lexicon"] = LEXICON
    return json.dumps(catalog, ensure_ascii=False, sort_keys=True) != before


def brief(s, n):
    """截成不超过 n 字的一句话：优先在句号处断，其次逗号，实在不行加省略号。"""
    s = " ".join(s.split())
    if len(s) <= n:
        return s
    cut = s[:n]
    k = max(cut.rfind(c) for c in "。！？")
    if k >= n * 0.4:
        return cut[: k + 1]
    k = max(cut.rfind(c) for c in "；;，,、")
    if k >= n * 0.4:
        return cut[:k] + "…"
    return cut + "…"


def first_line(p):
    if CONTENT.get(p["id"], {}).get("summary"):
        return CONTENT[p["id"]]["summary"]
    lines = [l.strip() for l in (p.get("description") or p.get("summary") or p["name"]).splitlines() if l.strip()]
    return lines[0] if lines else p["name"]


# ---------- 公共外壳 ----------
def nav_html(active):
    def item(href, label, key):
        return f'<a href="{href}" class="{"on" if key and key == active else ""}">{label}</a>'
    return f"""
<div class="wrap">
  <a class="brand" href="/"><img class="logo" src="/img/logo-nav.svg" width="28" height="28" alt="">天河落</a>
  <nav>
    {item("/store", "插件商店", "store")}
    {item("/developers", "开发者", "developers")}
    {item("/contact", "交流群", "contact")}
    {item("/more", "更多", "more")}
    <a class="ghlink" href="https://github.com/H8DIDI/tianheluo-core" target="_blank" rel="noopener" title="宿主与早期插件源码（GitHub）">{GH}GitHub</a>
  </nav>
  <span class="sp"></span>
  <button class="hud-open" type="button" data-hud aria-label="搜索插件与页面（Ctrl+K）" title="搜索插件与页面（Ctrl K）"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" d="M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM11.2 11.2 14.5 14.5"/></svg><span>搜索</span><kbd>Ctrl K</kbd></button>
  <a class="btn sm pri" href="/api/dl/host-setup" download data-host-dl title="下载 THL-Setup.exe（约 11 MB）：先关闭 Revit，再双击安装">下载宿主</a>
</div>"""


FOOT_HTML = f"""
<div class="wrap">
  <div><b>天河落 Tianheluo</b>面向 Revit 的插件宿主与应用商店。<br>支持 Revit 2018 ~ 2026。</div>
  <div><b>产品</b><a href="/store">插件商店</a><a href="/start">快速上手</a><a href="/install">安装指南</a><a href="/more">更多 · AutoCAD 插件</a><a href="https://github.com/H8DIDI/tianheluo-core" target="_blank" rel="noopener">GitHub · 宿主源码</a><a href="https://github.com/H8DIDI/tianheluo-web" target="_blank" rel="noopener">GitHub · 网站源码</a></div>
  <div><b>联系与投稿</b><a href="mailto:jiajiabimer@gmail.com">jiajiabimer@gmail.com</a><a href="/contact">加微信 · 交流群</a><a href="/developers">开发者 · 提交插件</a><a href="/ai">AI 开发规范</a><a href="/privacy">隐私说明</a><a href="/privacy#code-signing">Code signing policy</a></div>
  <div class="wx"><b>Revit 插件交流群</b><a href="/contact"><img src="/wechat-didi-sm.png" alt="微信二维码 didi" width="104" height="104" loading="lazy"></a><span>加微信 didi，拉你进群：提建议、反馈体验、投稿插件</span></div>
  <div class="copy">© 2026 天河落 · Revit 是 Autodesk, Inc. 的商标，本站与 Autodesk 无关联。为改进网站，会记录访问 IP 与大致城市（保留 180 天，不出售、不分享），详见<a href="/privacy">隐私说明</a>。</div>
</div>"""


# 图标：Google 搜索要求图标为 48 的整数倍，所以提供 48/96/192 的 PNG；换图标时换文件名（搜索引擎和浏览器对旧网址缓存很久）
ICON_LINKS = ('<link rel="icon" href="/favicon.ico" sizes="16x16 32x32 48x48">\n'
              '<link rel="icon" type="image/png" sizes="48x48" href="/icon-48.png">\n'
              '<link rel="icon" type="image/png" sizes="96x96" href="/icon-96.png">\n'
              '<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png">\n'
              '<link rel="apple-touch-icon" href="/apple-touch-icon.png">\n')
ASSET_VERSIONS = {}


def asset_versions():
    """样式/脚本文件的内容哈希（先统一换行，Windows 和 CI 上算出来才一致）。"""
    ASSET_VERSIONS.clear()
    for n in ASSETS:
        data = (SITE / n).read_bytes().replace(b"\r\n", b"\n")
        ASSET_VERSIONS[n] = hashlib.sha256(data).hexdigest()[:8]


def fill_chrome(text, active):
    text = re.sub(r'(<header class="nav" id="nav">).*?(</header>)', lambda m: m.group(1) + nav_html(active) + m.group(2), text, count=1, flags=re.S)
    text = re.sub(r'(<footer id="foot">).*?(</footer>)', lambda m: m.group(1) + FOOT_HTML + m.group(2), text, count=1, flags=re.S)
    # 图标：favicon.ico + PNG + apple-touch-icon（先清掉旧的再统一放回）
    text = re.sub(r'<link rel="(?:icon|apple-touch-icon)"[^>]*>\n?', "", text)
    text = re.sub(r'(<link rel="stylesheet" href="/style\.css)', lambda m: ICON_LINKS + m.group(1), text, count=1)
    # 样式/脚本带内容哈希：内容一变网址就变，所以可以放心长期缓存
    for n, v in ASSET_VERSIONS.items():
        text = re.sub(r'(["\'])/' + re.escape(n) + r'(\?v=[0-9a-f]+)?\1', lambda m, n=n, v=v: f'{m.group(1)}/{n}?v={v}{m.group(1)}', text)
    return text


# ---------- 插件徽标 / 卡片（与 app.js 里的 badge()/card() 保持同样的标记） ----------
def badge(p, size):
    base = p.get("color") or CAT_COLOR.get(p.get("category")) or "#3FA9FF"
    g = p.get("glyph") or re.sub(r"^(一键|清理重复|清理|强电)", "", p.get("name") or "T")[:1]
    fs = 0.3 if len(g) > 1 else 0.5
    return (f'<span class="pic" style="width:{size}px;height:{size}px;font-size:{round(size * fs)}px;'
            f'background:linear-gradient(135deg,{base},{base}99);border-color:{base}88;color:#fff;font-weight:800">{esc(g)}</span>')


def card(p):
    tags = f'{use_tags(p)}{mat_tag(p)}<span class="tag">{esc(p["category"])}</span>'
    if p.get("tier") == "community":
        tags += '<span class="tag community">社区</span>'
    return f"""
  <a class="pc" href="/plugins/{p["id"]}">
    <div class="top">{badge(p, 44)}
      <h3>{esc(p["name"])}<small>{esc(p["en"])}</small></h3></div>
    {pitch_html(p)}
    <p>{hl(p["summary"], p)}</p>
    <div class="meta">{tags}</div>
  </a>"""


def route_html(catalog):
    """「井大样出图」上手路线：第几步用哪个插件、做什么。"""
    by = {p["id"]: p for p in catalog["plugins"]}
    out = ['<ol class="route">']
    for r in catalog.get("route", []):
        p = by.get(r["id"])
        if p is None:
            continue
        out.append(f'<li><a class="rn" href="/plugins/{p["id"]}"><b>{esc(p["name"])}</b></a>{mat_tag(p)}<span>{esc(r["do"])}</span></li>')
    out.append("</ol>")
    return "\n".join(out)


def groups_html(catalog):
    """按分组列出全部插件，每个一行：名称 + 成熟度 + 一句话。"""
    out = []
    for g in catalog.get("groups", []):
        rows = [p for p in catalog["plugins"] if p["category"] == g["name"]]
        if not rows:
            continue
        out.append(f'<h3 class="gh"><span class="gdot" style="background:{g["color"]}"></span>{esc(g["name"])}</h3><p class="gd">{esc(g["desc"])}</p><ul class="gl">')
        for p in rows:
            out.append(f'<li><a href="/plugins/{p["id"]}"><b>{esc(p["name"])}</b></a>{mat_tag(p)}{pitch_html(p)}<span>{hl(p["summary"], p)}</span></li>')
        out.append("</ul>")
    return "\n".join(out)


def maturity_html(catalog):
    out = ['<div class="mats">']
    for k in ("proven", "tested", "beta"):
        n = len([p for p in catalog["plugins"] if (p.get("maturity") or "beta") == k])
        out.append(f'<div class="card"><h3><span class="tag m-{k}">{MATURITY[k]}</span> {n} 个</h3><p>{esc(MATURITY_NOTE[k])}</p></div>')
    out.append("</div>")
    return "\n".join(out)


FEATURED_N = 12   # 首页“从这些开始”只放这么多个（与 app.js 的 FEATURED_N 一致），其余在商店里看


def inject_lists(text, plugins, catalog=None):
    live = [p for p in plugins if p["status"] != "planned"]
    lists = {"featured": live[:FEATURED_N], "plist": sorted(plugins, key=lambda p: p.get("date") or "", reverse=True)}
    blocks = {"route": route_html, "groups": groups_html, "maturity": maturity_html} if catalog else {}
    text = re.sub(r"<!--seo:(route|groups|maturity)-->.*?<!--/seo:\1-->",
                  lambda m: f"<!--seo:{m.group(1)}-->" + (blocks[m.group(1)](catalog) if m.group(1) in blocks else "") + f"<!--/seo:{m.group(1)}-->",
                  text, flags=re.S)

    def sub(m):
        key = m.group(1)
        rows = lists.get(key)
        if rows is None:
            return m.group(0)
        return f"<!--seo:{key}-->" + "".join(card(p) for p in rows) + f"<!--/seo:{key}-->"
    return re.sub(r"<!--seo:(\w+)-->.*?<!--/seo:\1-->", sub, text, flags=re.S)


# ---------- Revit 年份：两份清单合并（与 app.js 的 parseYears()/yearsText()/renderStore() 同一套规则） ----------
YEARS = list(range(2018, 2027))
OLD = {}   # id → plugins2020.json 里的条目（Revit 2018~2024 宿主读的那份）


def parse_years(spec):
    out = set()
    for part in str(spec or "2026").split(","):
        m = re.fullmatch(r"(\d{4})(?:(\+)|-(\d{4}))?", part.strip())
        if not m:
            continue
        a = int(m.group(1))
        b = 2026 if m.group(2) else int(m.group(3) or m.group(1))
        out |= {y for y in range(a, b + 1) if y in YEARS}
    return out


def years_text(ys):
    s, parts, i = sorted(ys), [], 0
    while i < len(s):
        j = i
        while j + 1 < len(s) and s[j + 1] == s[j] + 1:
            j += 1
        parts.append(f"{s[i]}-{s[j]}" if j - i >= 2 else "、".join(map(str, s[i:j + 1])))
        i = j + 1
    return "、".join(parts)


def revit_info(p):
    """商店卡片上的年份 = plugins.json 里 2025 以后的年份 + plugins2020.json 里 2024 以前的年份。
    返回 (适配年份文字, 2018~2024 单独的下载包或 None)。"""
    covered = {y for y in parse_years(p["revit"])}
    old_p = OLD.get(p["id"])
    old = {y for y in parse_years(old_p["revit"]) if y <= 2024} if old_p and old_p.get("status") != "planned" else set()
    ys = {y for y in covered if y >= 2025} | {y for y in covered if y <= 2024} | old
    extra = None
    if old - covered and old_p.get("download") and old_p["download"] != p.get("download"):
        extra = (old_p, years_text(old - covered))
    return (years_text(ys) or p["revit"]), extra


def human_size(s):
    """“21357 KB” → “20.9 MB”；小于 1 MB 的原样显示。"""
    m = re.fullmatch(r"\s*(\d+(?:\.\d+)?)\s*KB\s*", str(s or ""))
    if not m or float(m.group(1)) < 1024:
        return s
    return f"{float(m.group(1)) / 1024:.1f} MB"


# ---------- 插件详情页 ----------
def plugin_page(p, plugins):
    pid = p["id"]
    revit, extra = revit_info(p)
    url = f"{BASE}/plugins/{pid}"
    lead = brief(first_line(p), 110)
    c = CONTENT.get(pid, {})
    title = c.get("seoTitle") or f'{p["name"]} — Revit {revit} {"免费插件" if p.get("closed") else "插件免费下载"} | 天河落 THL'
    head = brief(first_line(p), 70)
    desc = f'{head}{"" if head[-1] in "。！？…）)" else "。"}Revit {revit} {"免费插件" if p.get("closed") else "免费开源插件"}，天河落一键安装。'
    ready = p["status"] != "planned" and p.get("download")
    feats = [f for f in p.get("features", []) if f and f != "详见使用指南"]

    app = {
        "@type": "SoftwareApplication", "name": p["name"], "alternateName": p["en"], "description": desc, "url": url,
        "applicationCategory": "DesignApplication", "applicationSubCategory": p["category"], "operatingSystem": "Windows",
        "softwareRequirements": f'Autodesk Revit {revit}；天河落宿主',
        "softwareVersion": p["version"], "dateModified": p.get("date") or TODAY, "inLanguage": "zh-CN",
        "isAccessibleForFree": True, "offers": {"@type": "Offer", "price": "0", "priceCurrency": "CNY"},
        "publisher": {"@type": "Organization", "name": "天河落 Tianheluo", "url": BASE + "/"},
    }
    if p.get("license"):
        app["license"] = "https://opensource.org/license/mit" if p["license"].lower() == "mit" else p["license"]
    if p.get("source"):
        app["codeRepository"] = p["source"]
    if p.get("author"):
        app["author"] = {"@type": "Person", "name": p["author"]}
    crumbs = {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "天河落", "item": BASE + "/"},
        {"@type": "ListItem", "position": 2, "name": "插件商店", "item": BASE + "/store"},
        {"@type": "ListItem", "position": 3, "name": p["name"], "item": url}]}
    jsonld = ld({"@context": "https://schema.org", "@graph": [app, crumbs]})

    related = [q for q in plugins if q["category"] == p["category"] and q["id"] != pid and q["status"] != "planned"][:5]
    if len(related) < 3:
        related += [q for q in plugins if q["id"] != pid and q not in related and q["status"] != "planned"][: 5 - len(related)]
    related_html = "".join(f'<li><a href="/plugins/{q["id"]}" style="color:var(--blue)">{esc(q["name"])}</a>'
                           f'<span style="color:var(--dim)"> — {esc(brief(first_line(q), 40))}</span></li>' for q in related)

    if ready and p.get("closed"):      # 不公开源码的插件：网站只介绍，只能在宿主里装
        btn = ('<a class="btn pri" href="/install">在天河落里安装</a>'
               '<p style="font-size:12.5px;color:var(--dim);margin:8px 0 0">打开 Revit，在「天河落 → 插件中心 → 商店」里搜这个名字，点「安装」。免费使用。</p>')
    elif ready and extra:
        old_p, old_years = extra
        new_years = years_text(parse_years(p["revit"]))
        btn = (f'<a class="btn pri" href="{esc(p["download"])}" download>下载插件（Revit {new_years}）</a>'
               f'<a class="btn" style="margin-top:10px" href="{esc(old_p["download"])}" download>下载插件（Revit {old_years}）</a>'
               f'<p style="font-size:12.5px;color:var(--dim);margin:8px 0 0">两个年份段是分开编译的包，按你的 Revit 版本选一个；在插件中心里安装会自动选对。</p>')
    else:
        btn = (f'<a class="btn pri" href="{esc(p["download"])}" download>下载插件</a>' if ready
               else f'<a class="btn" aria-disabled="true">{"开发中" if p["status"] == "planned" else "即将上架"}</a>')
    src = (f'<a class="btn" style="margin-top:10px" href="{esc(p["source"])}" target="_blank" rel="noopener">{GH} 查看源码</a>'
           '<p style="font-size:12.5px;color:var(--dim);margin:8px 0 0">源码公开（GitHub），可阅读、学习、改进。</p>') if p.get("source") else ""
    home = (f'<p style="font-size:13px;color:var(--dim);margin:-6px 0 14px">基于开源项目，<a href="{esc(p["homepage"])}" target="_blank" rel="noopener" style="color:var(--blue)">查看原项目</a>。</p>'
            if p.get("homepage") else "")
    features = f'\n      <div class="panel"><h4>功能</h4><ul>{"".join(f"<li>{esc(f)}</li>" for f in feats)}</ul></div>' if feats else ""
    community = '<span class="tag community">社区</span>' if p.get("tier") == "community" else ""

    problem = "".join(f'<p style="color:var(--mute);margin:0 0 10px">{rich(x)}</p>' for x in c.get("problem", []))
    steps = "".join(f"<li>{rich(x)}</li>" for x in c.get("steps", []))
    notes = "".join(f"<li>{rich(x)}</li>" for x in c.get("notes", []))
    img = c.get("image")
    figure = (f'<figure class="panel" style="margin:0;padding:12px"><img src="{esc(img["src"])}" alt="{esc(img["alt"])}" width="960" height="420" loading="lazy" '
              f'style="width:100%;height:auto;border-radius:10px;display:block"><figcaption style="color:var(--dim);font-size:13px;margin-top:8px">{esc(img.get("caption", ""))}</figcaption></figure>') if img else ""
    rich_panels = ""
    if problem:
        rich_panels += f'\n      <div class="panel"><h4>解决什么问题</h4>{problem}</div>'
    if figure:
        rich_panels += "\n      " + figure
    if steps:
        rich_panels += f'\n      <div class="panel"><h4>怎么用</h4><ol>{steps}</ol></div>'
    if notes:
        rich_panels += f'\n      <div class="panel"><h4>注意事项</h4><ul>{notes}</ul></div>'
    intro = "" if problem else f'\n      <div class="panel"><h4>介绍</h4><p style="color:var(--mute);white-space:pre-line">{esc(p.get("description") or p["summary"])}</p></div>'

    return f"""<!doctype html>
<html lang="zh-CN">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>{esc(title)}</title>
<meta name="description" content="{esc(desc)}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="website"><meta property="og:site_name" content="天河落 Tianheluo">
<meta property="og:title" content="{esc(title)}"><meta property="og:description" content="{esc(desc)}">
<meta property="og:url" content="{url}"><meta property="og:image" content="{BASE}/og-image.png">
<meta property="og:image:width" content="1200"><meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image"><meta name="robots" content="index,follow,max-image-preview:large">
<meta name="theme-color" content="#06080E">
<link rel="icon" href="/favicon-production.png">
<link rel="stylesheet" href="/style.css">
<link rel="stylesheet" href="/fx.css">
<script type="application/ld+json">{jsonld}</script>
</head>
<body>
<header class="nav" id="nav"></header>
<main class="wrap" id="detail" style="padding-bottom:40px">
  <div class="crumb"><a href="/store">插件商店</a> / {esc(p["name"])}</div>
  <div class="dh">{badge(p, 72)}
    <div><h1>{esc(p["name"])}</h1><div class="meta" style="margin-top:8px;display:flex;gap:8px;flex-wrap:wrap">
      {use_tags(p)}{mat_tag(p)}<span class="tag">{esc(p["category"])}</span>{community}</div></div></div>
  {pitch_html(p).replace('class="pitch"', 'class="pitch big"', 1)}
  <p class="lead" style="margin:10px 0 0;text-align:left;max-width:680px">{hl(lead, p)}</p>
  <div class="dcols">
    <div class="stack">
{intro}{rich_panels}{features}
      <div class="panel"><h4>怎么安装</h4><p style="color:var(--mute)"><b>推荐：</b>在 Revit 里打开「天河落 → 插件中心 → 商店」，找到它点「安装」，立刻能用，不用重启。<br>
        {"" if p.get("closed") else "也可以先点右边「下载插件」得到 <code>.thlp</code> 文件，再在插件中心点「安装插件包…」选择它。"}还没装宿主？先看 <a href="/install" style="color:var(--blue)">安装指南</a>。<br>
        有新版本时，插件中心会提示「更新」，一键即可。</p></div>
      <div class="panel"><h4>同类插件</h4><ul>{related_html}</ul>
        <p style="margin-top:12px"><a href="/store" style="color:var(--blue)">查看全部 Revit 插件 →</a></p></div>
    </div>
    <div class="panel"><dl class="kv">
      <dt>成熟度</dt><dd title="{esc(MATURITY_NOTE[p.get("maturity") or "beta"])}">{MATURITY[p.get("maturity") or "beta"]}</dd>
      <dt>版本</dt><dd>{esc(p["version"])}</dd><dt>适配</dt><dd>Revit {esc(revit)}</dd>
      <dt>大小</dt><dd>{esc(human_size(p["size"]))}</dd><dt>更新</dt><dd>{esc(p.get("date") or "")}</dd>
      <dt>下载</dt><dd><span data-dl="{pid}">暂无</span></dd>
      {f'<dt>原作者</dt><dd>{esc(p["author"])}</dd>' if p.get("author") else ""}
      {f'<dt>开源许可</dt><dd>{esc(p["license"])}</dd>' if p.get("license") else ""}</dl>
      {home}
      {btn}
      {src}
    </div>
  </div>
</main>
<footer id="foot"></footer>
<script src="/search.js"></script>
<script src="/app.js"></script>
<script src="/fx.js"></script>
</body>
</html>
"""


# ---------- sitemap ----------
# ---------- 结构化数据（JSON-LD） ----------
def crumbs(items):
    return {"@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": i + 1, "name": n, "item": u} for i, (n, u) in enumerate(items)]}


def faq_from_install(text):
    """从 install.html 的“常见问题”卡片里取问答，生成 FAQPage（页面上怎么写，结构化数据就怎么写，不会两处不一致）。"""
    part = text.split("常见问题", 1)[-1]
    qa = []
    for q, a in re.findall(r'<div class="card"><h3>(.*?)</h3><p>(.*?)</p></div>', part, flags=re.S):
        clean = lambda s: html.unescape(re.sub(r"<[^>]+>", "", s)).strip()
        qa.append({"@type": "Question", "name": clean(q), "acceptedAnswer": {"@type": "Answer", "text": clean(a)}})
    return {"@type": "FAQPage", "mainEntity": qa} if qa else None


def page_graph(stem, text, plugins, host):
    if stem == "index":
        org = {"@type": "Organization", "@id": BASE + "/#org", "name": "天河落 Tianheluo", "url": BASE + "/",
               "logo": BASE + "/icon-192.png",
               "sameAs": ["https://github.com/H8DIDI/tianheluo-core", "https://github.com/H8DIDI/tianheluo-web"]}
        site = {"@type": "WebSite", "@id": BASE + "/#website", "name": "天河落 Tianheluo", "url": BASE + "/",
                "inLanguage": "zh-CN", "publisher": {"@id": BASE + "/#org"}}
        desc = re.search(r'<meta name="description" content="([^"]*)"', text)
        app = {"@type": "SoftwareApplication", "name": "天河落 Tianheluo (THL)", "alternateName": ["THL", "Tianheluo"],
               "applicationCategory": "DesignApplication", "operatingSystem": "Windows",
               "softwareRequirements": "Autodesk Revit 2018 ~ 2026", "softwareVersion": host.get("version", ""),
               "dateModified": host.get("released", ""), "inLanguage": "zh-CN",
               "description": html.unescape(desc.group(1)) if desc else "", "url": BASE + "/", "image": BASE + "/og-image.png",
               "downloadUrl": BASE + "/install", "license": "https://opensource.org/license/mit", "isAccessibleForFree": True,
               "offers": {"@type": "Offer", "price": "0", "priceCurrency": "CNY"},
               "codeRepository": "https://github.com/H8DIDI/tianheluo-core", "publisher": {"@id": BASE + "/#org"}}
        app = {k: v for k, v in app.items() if v != ""}
        return [org, site, app]
    if stem == "store":
        live = [p for p in plugins if p["status"] != "planned"]
        return [crumbs([("天河落", BASE + "/"), ("插件商店", BASE + "/store")]),
                {"@type": "CollectionPage", "name": "Revit 插件商店", "url": BASE + "/store", "inLanguage": "zh-CN",
                 "mainEntity": {"@type": "ItemList", "numberOfItems": len(live), "itemListElement": [
                     {"@type": "ListItem", "position": i + 1, "url": f'{BASE}/plugins/{p["id"]}', "name": p["name"]} for i, p in enumerate(live)]}}]
    if stem in CRUMB:
        g = [crumbs([("天河落", BASE + "/"), (CRUMB[stem], f"{BASE}/{stem}")])]
        if stem == "install":
            faq = faq_from_install(text)
            if faq:
                g.append(faq)
        return g
    return None


def set_jsonld(text, graph):
    text = re.sub(r'<script type="application/ld\+json">.*?</script>\n?', "", text, flags=re.S)
    block = f'<script type="application/ld+json">{ld({"@context": "https://schema.org", "@graph": graph})}</script>\n'
    return text.replace("</head>", block + "</head>", 1)


# ---------- 可重复的 lastmod ----------
def lastmod_for(key, final_text, state):
    """页面内容没变，日期就不变；变了才记成今天。不依赖 git 历史，所以本地和 CI 里构建结果一致。"""
    h = hashlib.sha256(final_text.replace("\r\n", "\n").encode("utf-8")).hexdigest()[:16]
    cur = state.get(key)
    if not cur or cur.get("h") != h:
        state[key] = {"h": h, "d": TODAY}
    return state[key]["d"]


def write_if_changed(path, text):
    old = path.read_text(encoding="utf-8") if path.exists() else None
    if old != text:
        path.write_text(text, encoding="utf-8", newline="\n")
        return True
    return False


def main():
    raw = (SITE / "plugins.json").read_bytes().decode("utf-8")
    catalog = json.loads(raw)
    plugins = catalog["plugins"]
    host = json.loads((SITE / "host.json").read_text(encoding="utf-8"))
    load_content()
    load_lexicon()
    asset_versions()
    state = json.loads(LASTMOD_FILE.read_text(encoding="utf-8")) if LASTMOD_FILE.exists() else {}
    for p in plugins:
        assert re.fullmatch(r"[a-z0-9-]+", p["id"]), f'插件 id 只能是小写字母、数字、连字符：{p["id"]}'
    changed = []

    # 0) 手写的名字/一句话/摘要/词表写回商店清单（商店卡片、热门榜、宿主里的商店都会用上；不影响插件包与哈希）
    #    2020 清单的摘要按 2020 版自己的说明（功能可能少一些），只套名字和一句话
    for fname, cat, with_summary in (("plugins.json", catalog, True), ("plugins2020.json", None, False)):
        path = SITE / fname
        if cat is None:
            if not path.exists():
                continue
            raw2 = path.read_bytes().decode("utf-8")
            cat = json.loads(raw2)
        else:
            raw2 = raw
        if apply_content(cat, with_summary):
            out = json.dumps(cat, ensure_ascii=False, indent=2)
            if "\r\n" in raw2:
                out = out.replace("\n", "\r\n")
            path.write_bytes(out.encode("utf-8"))
            changed.append(f"{fname}（名字/一句话/摘要）")

    p2020 = SITE / "plugins2020.json"
    if p2020.exists():
        OLD.update({q["id"]: q for q in json.loads(p2020.read_text(encoding="utf-8")).get("plugins", [])})

    # 1) 插件详情页（并清掉已下架插件遗留的页面）
    pdir = SITE / "plugins"
    pdir.mkdir(exist_ok=True)
    keep = set()
    for p in plugins:
        f = pdir / f'{p["id"]}.html'
        keep.add(f.name)
        if write_if_changed(f, fill_chrome(plugin_page(p, plugins), "store")):
            changed.append(f"plugins/{f.name}")
    for old in pdir.glob("*.html"):
        if old.name not in keep:
            old.unlink()
            changed.append(f"删除 plugins/{old.name}")

    # 2) 顶层页面：导航/页脚 + 列表 + 结构化数据
    pages = []
    final = {}
    for f in sorted(SITE.glob("*.html"), key=lambda f: (f.stem != "index", f.stem)):
        stem = f.stem
        if stem not in ACTIVE:
            continue
        pages.append(f)
        new = inject_lists(fill_chrome(f.read_text(encoding="utf-8"), ACTIVE[stem]), plugins, catalog)
        graph = page_graph(stem, new, plugins, host)
        if graph:
            new = set_jsonld(new, graph)
        final[stem] = new
        if write_if_changed(f, new):
            changed.append(f.name)

    # 3) sitemap（404 页不收录）
    latest = max([p.get("date") or "" for p in plugins] + [""]) or TODAY
    urls = []
    for f in pages:
        if f.stem == "404":
            continue
        path = "/" if f.stem == "index" else f"/{f.stem}"
        last = lastmod_for(path, final[f.stem], state)
        if f.stem in ("index", "store"):
            last = max(last, latest)
        urls.append((BASE + path, last))
    urls += [(f'{BASE}/plugins/{p["id"]}', p.get("date") or TODAY) for p in plugins]
    sm = '<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' + \
         "".join(f"  <url><loc>{u}</loc><lastmod>{d}</lastmod></url>\n" for u, d in urls) + "</urlset>\n"
    if write_if_changed(SITE / "sitemap.xml", sm):
        changed.append("sitemap.xml")
    state = {k: v for k, v in state.items() if k in {u[len(BASE):] or "/" for u, _ in urls}}
    if write_if_changed(LASTMOD_FILE, json.dumps(state, ensure_ascii=False, indent=1, sort_keys=True) + "\n"):
        changed.append("tools/lastmod.json")

    print(f"SEO 构建完成：{len(plugins)} 个插件页，{len(urls)} 个网址写入 sitemap；改动 {len(changed)} 个文件")
    for c in changed:
        print("  ·", c)


if __name__ == "__main__":
    main()
