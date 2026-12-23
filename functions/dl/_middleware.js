// /dl/* 安装包：只在 tianheluo.com 上直接给文件。
// tianheluo-web.pages.dev（以及预览部署 xxx.tianheluo-web.pages.dev）不经过 Cloudflare 的防火墙和限流，
// 批量下载的机器可以绕过去，所以这些地址一律 301 回 tianheluo.com 的同一路径，由那里的规则把关。
// AutoCAD 宿主暂不开放下载（2026-12-23 起）：文件已撤下，旧地址一律 404，也不让边缘缓存留着旧文件。
export async function onRequest({ request, next }) {
  const url = new URL(request.url);
  if (url.hostname.endsWith(".pages.dev")) {
    return Response.redirect(`https://tianheluo.com${url.pathname}${url.search}`, 301);
  }
  if (/^\/dl\/acad\/THL-/i.test(url.pathname)) {
    return new Response("AutoCAD 宿主暂不开放下载", { status: 404, headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });
  }
  return next();
}
