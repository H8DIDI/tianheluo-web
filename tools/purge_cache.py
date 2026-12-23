"""部署后清 Cloudflare 缓存：等 Cloudflare Pages 把这次提交部署好，再把 tianheluo.com 的边缘缓存整个清掉。只用标准库。
为什么要清：Cloudflare 的缓存规则把网页在边缘缓存 4 小时（省回源、页面打开快），但 Pages 部署完不会自动清，
不清的话访客最多要等 4 小时才看到新页面。样式/脚本带版本号，不受影响；需要清的只是 HTML。

需要三个仓库密钥（Settings → Secrets and variables → Actions）：
  CF_API_TOKEN   Cloudflare API 令牌，只要两项权限：账户 → Cloudflare Pages：读取；区域 tianheluo.com → 缓存清除：清除
  CF_ACCOUNT_ID  Cloudflare 账户 ID（dash.cloudflare.com 右侧栏“账户 ID”）
  CF_ZONE_ID     tianheluo.com 的区域 ID（同一页“区域 ID”）
没配密钥时只打印提示、正常退出，不会让工作流变红。

用法：python tools/purge_cache.py <提交哈希>      （.github/workflows/purge-cache.yml 和 auto-publish.yml 会调用）
"""
import json
import os
import sys
import time
import urllib.error
import urllib.request

API = "https://api.cloudflare.com/client/v4"
PROJECT = os.environ.get("CF_PAGES_PROJECT", "tianheluo-web")
WAIT_SECONDS = 20 * 60


def call(method, path, token, body=None):
    req = urllib.request.Request(API + path, method=method, headers={
        "Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        data=json.dumps(body).encode() if body is not None else None)
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        return {"success": False, "errors": [{"code": e.code, "message": e.read().decode(errors="replace")[:300]}]}


def deployment_state(token, account, commit):
    """这次提交的生产部署状态：'success' / 'failure' / 'pending' / None（还没开始部署）"""
    d = call("GET", f"/accounts/{account}/pages/projects/{PROJECT}/deployments?env=production&per_page=10", token)
    if not d.get("success"):
        raise SystemExit(f"::error::读取 Pages 部署列表失败：{d.get('errors')}")
    for dep in d.get("result") or []:
        meta = (dep.get("deployment_trigger") or {}).get("metadata") or {}
        if (meta.get("commit_hash") or "").startswith(commit) or commit.startswith(meta.get("commit_hash") or "-"):
            st = (dep.get("latest_stage") or {})
            if st.get("name") == "deploy" and st.get("status") == "success":
                return "success"
            if st.get("status") in ("failure", "canceled"):
                return "failure"
            return "pending"
    return None


def main():
    commit = (sys.argv[1] if len(sys.argv) > 1 else os.environ.get("GITHUB_SHA", "")).strip()
    token, account, zone = (os.environ.get(k, "").strip() for k in ("CF_API_TOKEN", "CF_ACCOUNT_ID", "CF_ZONE_ID"))
    if not (token and account and zone):
        print("::notice::没有配置 CF_API_TOKEN / CF_ACCOUNT_ID / CF_ZONE_ID，跳过清缓存（网页最多 4 小时后自然更新）")
        return
    if not commit:
        raise SystemExit("::error::不知道要等哪个提交（参数或 GITHUB_SHA）")

    deadline = time.time() + WAIT_SECONDS
    while True:
        st = deployment_state(token, account, commit)
        if st == "success":
            print(f"Pages 已部署 {commit[:7]}")
            break
        if st == "failure":
            raise SystemExit(f"::error::Pages 部署 {commit[:7]} 失败，没有清缓存")
        if time.time() > deadline:
            raise SystemExit(f"::error::等了 {WAIT_SECONDS // 60} 分钟，Pages 还没部署好 {commit[:7]}，没有清缓存")
        print(f"等待 Pages 部署 {commit[:7]}（{st or '还没开始'}）…")
        time.sleep(20)

    r = call("POST", f"/zones/{zone}/purge_cache", token, {"purge_everything": True})
    if not r.get("success"):
        raise SystemExit(f"::error::清缓存失败：{r.get('errors')}")
    print("已清除 tianheluo.com 的 Cloudflare 缓存")


if __name__ == "__main__":
    main()
