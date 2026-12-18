// 图纸验版页：读网址里的 s（图号）r（版本）d（日期）p（项目）src（最新版本清单地址），有清单就让 /api/verify 比对。
(function () {
  var q = new URLSearchParams(location.search);
  function set(id, v) { var el = document.getElementById(id); if (el) el.textContent = v || "—"; }
  var s = q.get("s") || "", r = q.get("r") || "0", d = q.get("d") || "", p = q.get("p") || "", src = q.get("src") || "";
  var st = document.getElementById("vstate"), note = document.getElementById("vnote");
  function state(cls, text) { st.className = "vstate " + cls; st.textContent = text; }
  set("v-s", s); set("v-r", r); set("v-d", d); set("v-p", p);
  if (!s) { state("unk", "没有读到图号"); note.textContent = "请用手机相机或微信扫描图纸上的验版二维码打开本页。"; return; }
  if (!src) { state("unk", "无法自动判断"); note.textContent = "这张图的二维码没有附带最新版本清单地址，请向出图单位核对上面的版本号。"; return; }
  fetch("/api/verify?" + new URLSearchParams({ src: src, s: s, r: r }).toString())
    .then(function (res) { return res.json(); })
    .then(function (j) {
      if (!j.ok) { state("unk", "暂时无法核对"); note.textContent = j.error || "清单读取失败"; return; }
      if (!j.found) { state("unk", "清单里没有这张图"); note.textContent = "最新版本清单里找不到图号 " + s + "，请向出图单位确认。"; return; }
      set("v-cur", j.current + (j.date ? "（" + j.date + "）" : ""));
      if (j.latest) { state("ok", "✅ 是最新版"); note.textContent = "图纸上的版本与清单一致，可以使用。"; }
      else { state("bad", "❌ 已过期"); note.textContent = "这张图已经更新到版本 " + j.current + "，请换用最新图纸。"; }
    })
    .catch(function () { state("unk", "网络异常"); note.textContent = "请稍后重试。"; });
})();
