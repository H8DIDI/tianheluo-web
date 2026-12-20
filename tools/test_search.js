// 官网模糊搜索（search.js）的回归测试：node tools/test_search.js
// 用真实的 plugins.json 核对各种写法能不能把对的插件排在第一。
// Revit 插件中心用的是同一套规则，tianheluo-core 的 tests/SearchTest 是同样的用例。
const path = require("path");
const S = require(path.join(__dirname, "..", "search.js"));
const data = require(path.join(__dirname, "..", "plugins.json"));
const idx = S.index(data.plugins, S.pluginFields);
let fail = 0;
const top = (q) => (S.rank(idx, q)[0] || { item: { id: "(无)" } }).item.id;
const expect = (q, id) => {
  if (!data.plugins.some((p) => p.id === id)) return console.log(`SKIP 「${q}」：清单里没有 ${id}`);
  const t = top(q), ok = t === id;
  console.log(`${ok ? "PASS" : "FAIL"} 「${q}」→ ${id}${ok ? "" : `（实际 ${t}）`}`);
  if (!ok) fail++;
};
expect("导出图纸", "export-dwg");        // 原文
expect("tzdc", "export-dwg");            // 首字母跳字
expect("输出图纸", "export-dwg");        // 近义词
expect("构建编号", "well-number");       // 同音错字
expect("goujianbianhao", "well-number");  // 全拼
expect("删除重复构件", "dup-instances");  // 说要干什么
expect("改个族名字", "family-rename");
expect("pengzhuang 管线", "mep-clash");   // 多个词
expect("jingshen", "well-depth");
expect("nwc", "export-nwc");
expect("daolu", "road-builder");
expect("dl", "road-builder");           // 名称开头对上的排前
expect("生成道路", "road-builder");     // 词序不同
expect("修路", "road-builder");         // 近义词
const none = S.rank(idx, "钢琴").length === 0;
console.log(`${none ? "PASS" : "FAIL"} 对不上的词没有结果`);
if (!none) fail++;
console.log(fail ? `${fail} 项失败` : "全部通过");
process.exit(fail ? 1 : 0);
