// 校验 broadcast-export.js 中 buildAss 真实逻辑（颜色字节序 / override 标签 / 特效）
const fs = require("fs");
const path = "D:/Videocut/tool/app/broadcast-export.js";
let src = fs.readFileSync(path, "utf8");
// 暴露内部函数用于测试（不改动原文件）
src = src.replace(/\}\)\(\);\s*$/, "; globalThis.__exp = { buildAss, assColor, cssToRGB, fmtAssTime, slideOffset }; })();");
global.Worker = function () {}; // 仅占位，加载时不调用 ensureWorker
global.window = {}; // 末尾 window.BroadcastExport = ... 需要
eval(src);
const { buildAss, assColor, cssToRGB, fmtAssTime, slideOffset } = globalThis.__exp;

let fails = 0;
function ok(name, cond, extra) {
  if (cond) console.log("PASS " + name + (extra ? "  " + extra : ""));
  else { console.log("FAIL " + name + (extra ? "  " + extra : "")); fails++; }
}

// 1) 颜色字节序：CSS #RRGGBB -> ASS &HBBGGRR&
ok("assColor #ffffff -> &HFFFFFF&", assColor("#ffffff") === "&HFFFFFF&", assColor("#ffffff"));
ok("assColor #ff0000 -> &H0000FF& (红)", assColor("#ff0000") === "&H0000FF&", assColor("#ff0000"));
ok("assColor #00ff00 -> &H00FF00& (绿)", assColor("#00ff00") === "&H00FF00&", assColor("#00ff00"));
ok("assColor rgba 半透红 -> &H0000FF&", assColor("rgba(255,0,0,0.5)") === "&H0000FF&", assColor("rgba(255,0,0,0.5)"));
ok("assColor #f00 简写(红) -> &H0000FF&", assColor("#f00") === "&H0000FF&", assColor("#f00"));
ok("cssToRGB 非法 -> null", cssToRGB("notacolor") === null);

// 2) ASS 时间格式 HH:MM:SS.cc
ok("fmtAssTime 0 -> 00:00:00.00", fmtAssTime(0) === "00:00:00.00", fmtAssTime(0));
ok("fmtAssTime 65.5 -> 00:01:05.50", fmtAssTime(65.5) === "00:01:05.50", fmtAssTime(65.5));

// 3) buildAss 结构 + 各样式标签
const S = {
  width: 1080, height: 1920, duration: 10,
  tracks: {
    subtitle: [
      { start: 1, end: 3, text: "你好，世界", effectIn: "fade", effectOut: "fade", effectInDur: 0.5, effectOutDur: 0.5,
        style: { font: 0.05, color: "#ffcc00", align: "center", x: 0.5, y: 0.8, bold: true, italic: false, outline: 3, outlineColor: "#000000", shadow: 4, shadowColor: "#0033ff" } },
      { start: 3, end: 6, text: "滑入测试", effectIn: "slide-up", effectOut: "none", effectInDur: 0.4,
        style: { font: 0.045, color: "#ffffff", align: "left", x: 0.1, y: 0.5, fontFamily: "Microsoft YaHei" } },
      { start: 6, end: 9, text: "右对齐{r}转义", effectIn: "none", effectOut: "fade", effectOutDur: 0.6,
        style: { font: 0.06, color: "#00ff88", align: "right", x: 0.9, y: 0.3, bold: true, italic: true, outline: 0 } }
    ]
  }
};
const ass = buildAss(S, 1080, 1920);
ok("buildAss 头部 PlayResX/Y", /PlayResX: 1080/.test(ass) && /PlayResY: 1920/.test(ass));
ok("buildAss 含 [V4+ Styles] 与 [Events]", /\[V4\+ Styles\]/.test(ass) && /\[Events\]/.test(ass));
const lines = ass.split("\r\n").filter(function (l) { return l.indexOf("Dialogue:") === 0; });
ok("buildAss 生成 3 条 Dialogue", lines.length === 3, "lines=" + lines.length);

// 第1条：红黄字 + 加粗 + 描边3黑 + 阴影4蓝 + 淡入淡出 + 居中
const d1 = lines[0];
ok("d1 颜色 &H00CCFF& (黄)", d1.indexOf("\\c&H00CCFF&") >= 0, d1.match(/\\c[0-9A-Fa-f&]+/));
ok("d1 加粗 \\b1", d1.indexOf("\\b1") >= 0);
ok("d1 字号 \\fs96 (0.05*1920)", d1.indexOf("\\fs96") >= 0, d1.match(/\\fs\d+/));
ok("d1 描边 \\bord3 + \\3c&H000000&", d1.indexOf("\\bord3") >= 0 && d1.indexOf("\\3c&H000000&") >= 0);
ok("d1 阴影 \\shad4 + \\4c&HFF3300& (蓝)", d1.indexOf("\\shad4") >= 0 && d1.indexOf("\\4c&HFF3300&") >= 0, d1.match(/\\4c[0-9A-Fa-f&]+/));
ok("d1 淡入淡出 \\fade(255,0,255,...)", /\\fade\(255,0,255,0,500,1500,2000\)/.test(d1), d1.match(/\\fade\([^)]*\)/));
ok("d1 居中 \\an5\\pos(540,1536)", d1.indexOf("\\an5\\pos(540,1536)") >= 0, d1.match(/\\an\d\\pos\([^)]*\)/));

// 第2条：滑入 + 左对齐 + 字体
const d2 = lines[1];
ok("d2 滑入 \\move(108,984,108,960,0,400)", d2.indexOf("\\move(108,984,108,960,0,400)") >= 0, d2.match(/\\move\([^)]*\)/));
ok("d2 左对齐 \\an4", d2.indexOf("\\an4") >= 0);
ok("d2 字体 \\fnMicrosoft YaHei", d2.indexOf("\\fnMicrosoft YaHei") >= 0);

// 第3条：右对齐 + 加粗斜体 + 描边0 + 转义 { } 与 CJK
const d3 = lines[2];
ok("d3 右对齐 \\an6", d3.indexOf("\\an6") >= 0);
ok("d3 加粗斜体 \\b1\\i1", d3.indexOf("\\b1\\i1") >= 0 || (d3.indexOf("\\b1") >= 0 && d3.indexOf("\\i1") >= 0));
ok("d3 描边0 不应含 \\bord", d3.indexOf("\\bord") < 0);
ok("d3 转义 { } -> \\{r\\}", d3.indexOf("\\{r\\}") >= 0, d3.slice(-20));
ok("d3 含 CJK 你好 世界", /[\u4e00-\u9fa5]/.test(d3));

// 4) 时间合法性：每段 Start<End
const tRe = /Dialogue: 0, (\d+:\d+:\d+\.\d+), (\d+:\d+:\d+\.\d+),/;
lines.forEach(function (l, i) {
  var m = l.match(tRe);
  var s = m[1].split(":").reduce(function (a, x, i2) { return a + (i2 < 3 ? parseFloat(x) * [3600, 60, 1][i2] : 0) + (i2 === 3 ? parseFloat(x) / 100 : 0); }, 0);
  // 简化：直接比较字符串（同格式可字典序比较）
  ok("d" + (i + 1) + " Start<End", m[1] < m[2], m[1] + " < " + m[2]);
});

console.log(fails === 0 ? "\n==== ALL PASS ✅ ====" : "\n==== " + fails + " FAIL ❌ ====");
process.exit(fails === 0 ? 0 : 1);
