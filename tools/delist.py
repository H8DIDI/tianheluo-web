"""下架插件：只从两份商店清单里拿掉，源码和 dl/ 里的安装包都保留。

  python tools/delist.py <编号>... [--core <tianheluo-core 目录>] [--dry-run]

  - plugins.json、plugins2020.json 去掉条目；content/plugins/<id>.json 挪到 content/removed/（要恢复就挪回来）。
  - 重新生成页面（插件详情页和 sitemap 随之去掉）并跑 check_site。
  - 给了 --core，同时从那份副本的 tools/auto_publish.json 去掉，免得下次自动上架又把它加回来（改完要在 core 里提交）。
有一个编号在两份清单里都找不到就什么都不改。"""
import json
import pathlib
import subprocess
import sys

SITE = pathlib.Path(__file__).resolve().parent.parent
CATALOGS = ("plugins.json", "plugins2020.json")


def read(f):
    raw = f.read_bytes().decode("utf-8")
    return raw, json.loads(raw)


def write(f, raw, data):
    out = json.dumps(data, ensure_ascii=False, indent=2) + ("\n" if raw.endswith("\n") else "")
    if "\r\n" in raw:
        out = out.replace("\n", "\r\n")
    f.write_bytes(out.encode("utf-8"))


def main():
    args = sys.argv[1:]
    dry = "--dry-run" in args
    args = [a for a in args if a != "--dry-run"]
    core = None
    if "--core" in args:
        i = args.index("--core")
        core = pathlib.Path(args[i + 1]) / "tools" / "auto_publish.json"
        del args[i:i + 2]
    ids = set(args)
    if not ids:
        raise SystemExit(__doc__)
    cats = {c: read(SITE / c) for c in CATALOGS}
    missing = ids - {p["id"] for _, d in cats.values() for p in d["plugins"]}
    if missing:
        raise SystemExit("商店里没有：" + "、".join(sorted(missing)))
    for c, (raw, data) in cats.items():
        names = [p["id"] for p in data["plugins"] if p["id"] in ids]
        data["plugins"] = [p for p in data["plugins"] if p["id"] not in ids]
        print(f"{c}：去掉 {len(names)} 个，剩 {len(data['plugins'])} 个")
        if not dry:
            write(SITE / c, raw, data)
    if core:
        raw, data = read(core)
        for k, v in data.items():
            if isinstance(v, list):
                data[k] = [i for i in v if i not in ids]
        if not dry:
            write(core, raw, data)
        print(f"{core}：已去掉" if not dry else f"{core}：会去掉")
    if dry:
        return
    removed = SITE / "content" / "removed"
    removed.mkdir(exist_ok=True)
    for pid in ids:
        f = SITE / "content" / "plugins" / f"{pid}.json"
        if f.exists():
            f.replace(removed / f.name)
    for t in ("build_seo.py", "check_site.py"):
        if subprocess.run([sys.executable, str(SITE / "tools" / t)], cwd=SITE).returncode != 0:
            raise SystemExit(f"{t} 未通过，先别提交")


if __name__ == "__main__":
    main()
