// 加载真实 broadcast-export.js，验证大字报字幕导出为多条 ASS Dialogue
global.window = global;
global.Worker = function () {};
global.navigator = { userAgent: "node" };
const fs = require("fs");
const vm = require("vm");
let code = fs.readFileSync("D:/Videocut/tool/app/broadcast-export.js", "utf8");
code = code.replace(
  "window.BroadcastExport = { export: runExport };",
  "window.BroadcastExport = { export: runExport, buildAss: buildAss, emitDazibao: emitDazibao };"
);
vm.runInThisContext(code, { filename: "broadcast-export.js" });

const BE = window.BroadcastExport;
if (!BE || !BE.buildAss) { console.log("buildAss 未导出"); process.exit(1); }

const S = {
  width: 1080, height: 1920, duration: 5,
  tracks: {
    video: [], audio: [], voice: [],
    subtitle: [
      {
        id: "s1", track: "subtitle", kind: "subtitle",
        text: "香港身份能给你带来什么？", start: 0.5, end: 3.5,
        effectIn: "fade", effectOut: "fade",
        style: {
          font: 0.045, color: "#ffffff", fontFamily: "KaiTi, serif",
          dazibao: { enabled: true, segments: 3, randomStrength: 0.6,
            keyText: "香港身份", keyColor: "#FFD23F", keyFont: "", template: "A", seed: 12345 }
        }
      }
    ]
  }
};

const ass = BE.buildAss(S, 1080, 1920);
const lines = ass.split("\r\n").filter(l => l.startsWith("Dialogue:"));
let pass = 0, fail = 0;
function ok(n, c, e) { if (c) pass++; else { fail++; console.log("FAIL:", n, e || ""); } }

ok("导出 3 段 Dialogue", lines.length === 3, lines.length);
ok("含 \\pos 定位", lines.every(l => l.includes("\\pos(")));
ok("含 \\frz 旋转", lines.every(l => l.includes("\\frz")));
ok("含 \\fscx 缩放", lines.every(l => l.includes("\\fscx")));
ok("含 \\fn 字体", lines.every(l => l.includes("\\fn")));
ok("含 \\fs 字号", lines.every(l => l.includes("\\fs")));
ok("含 \\bord 描边(模板A黑边)", lines.every(l => l.includes("\\bord3") && l.includes("\\3c&H000000&")));
ok("含 \\fade 淡入淡出", lines.every(l => l.includes("\\fade(")));
ok("含重点色内联 \\c(BGR顺序 &H3FD2FF& = #FFD23F)", ass.includes("{\\c&H3FD2FF&}"));
ok("重点色标签未被错误转义(无 \\{\\\\c)", !ass.includes("\\{\\\\c"));
ok("坐标在 1080x1920 内", /\\pos\((\d+),(\d+)\)/.test(ass) && (function(){var m;var re=/\\pos\((\d+),(\d+)\)/g;while(m=re.exec(ass)){if(+m[1]<0||+m[1]>1080||+m[2]<0||+m[2]>1920)return false;}return true;})());

console.log("\n--- 样例一段 Dialogue ---");
console.log(lines[0]);
console.log("\nPASS=" + pass + "  FAIL=" + fail);
process.exit(fail ? 1 : 0);
