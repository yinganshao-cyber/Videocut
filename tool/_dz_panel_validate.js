// 校验：大字报模式开启时，普通字幕样式控件是否已从属性面板移除
// 做法：从 app/broadcast.js 中原样抽取 renderProps 的 subtitle 分支代码并执行，避免"测试副本"失真
const fs = require('fs');
const src = fs.readFileSync('app/broadcast.js', 'utf8');

const startMark = '    if (c.track === "subtitle") {\n      var dz = c.style.dazibao';
const i = src.indexOf(startMark);
const endMark = '    } else if (c.track === "video") {';
const j = src.indexOf(endMark, i);
if (i < 0 || j < 0) { console.error('抽取失败：未找到 subtitle 分支'); process.exit(1); }
const block = src.slice(i, j) + '    }\n';

// ---- 依赖桩（与真实实现等价）----
function escHtml(s) { return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
function escAttr(s) { return String(s || "").replace(/"/g, "&quot;"); }
function subFontOptions() { return [{ css: '"Noto Sans SC"', name: '思源黑体' }, { css: '"ZCOOL KuaiLe"', name: '站酷快乐体' }]; }
function defaultDazibao() { return { enabled: false, segments: 3, randomStrength: 0.6, splitMode: "auto", parts: [], keyText: "", keyColor: "#FFD23F", keyFont: "", accent: "", template: "A", seed: 0 }; }
function splitText(t, n) { if (n <= 1) return [t]; const ch = Array.from(t); const out = []; for (let s = 0; s < n; s++) out.push(ch.slice(Math.round(s * ch.length / n), Math.round((s + 1) * ch.length / n)).join("")); return out; }

// 普通模式专属控件（大字报下应全部消失）
const NORMAL_ONLY = ['pFont', 'pColor', 'pBg', 'pBold', 'pItalic', 'pOutline', 'pOutlineColor', 'pShadow', 'pShadowColor', 'pAlign', 'pScale', 'pWidth', 'pX', 'pY'];
// 两种模式都应保留
const ALWAYS = ['pText', 'pFontFamily'];
// 大字报专属
const DZ_ONLY = ['pDzSplitMode', 'pDzRand', 'pDzReroll', 'pDzKey', 'pDzColor', 'pDzFont', 'pDzTpl', 'pDzAccent'];

function build(dzEnabled) {
  let h = '';
  let c = {
    track: 'subtitle', id: 's1', text: '香港身份能带来什么好处',
    style: Object.assign({ font: 0.045, color: '#ffffff', bg: 'rgba(0,0,0,0.45)', align: 'center', x: 0.5, y: 0.82, scale: 1, width: 0.88, fontFamily: '"Noto Sans SC"', bold: true, italic: false, outline: 2, outlineColor: '#000000', shadow: 0, shadowColor: '#000000' },
      { dazibao: Object.assign(defaultDazibao(), { enabled: dzEnabled }) })
  };
  eval(block);
  return h;
}

function idsIn(html) { const s = new Set(); const re = /id="([A-Za-z0-9_]+)"/g; let m; while ((m = re.exec(html))) s.add(m[1]); return s; }

let fail = 0;
const offHtml = build(false), onHtml = build(true);
const off = idsIn(offHtml), on = idsIn(onHtml);

console.log('=== 普通模式（大字报关闭）===');
NORMAL_ONLY.concat(ALWAYS).forEach(k => { const ok = off.has(k); if (!ok) fail++; console.log((ok ? '  OK   ' : '  FAIL ') + k + ' 应存在 -> ' + (ok ? '存在' : '缺失')); });
DZ_ONLY.forEach(k => { const ok = !off.has(k); if (!ok) fail++; console.log((ok ? '  OK   ' : '  FAIL ') + k + ' 不应存在 -> ' + (ok ? '未出现' : '意外出现')); });

console.log('\n=== 大字报模式（开启）===');
NORMAL_ONLY.forEach(k => { const ok = !on.has(k); if (!ok) fail++; console.log((ok ? '  OK   ' : '  FAIL ') + k + ' 应被隐藏 -> ' + (ok ? '已隐藏' : '仍然存在')); });
ALWAYS.concat(DZ_ONLY).forEach(k => { const ok = on.has(k); if (!ok) fail++; console.log((ok ? '  OK   ' : '  FAIL ') + k + ' 应保留 -> ' + (ok ? '保留' : '缺失')); });

const hasHint = /大字报模式已接管/.test(onHtml);
if (!hasHint) fail++;
console.log('\n  ' + (hasHint ? 'OK   ' : 'FAIL ') + '大字报模式提示文案 -> ' + (hasHint ? '已显示' : '缺失'));
console.log('  提示：pDz 开关两模式均在 -> ' + (off.has('pDz') && on.has('pDz') ? 'OK' : 'FAIL'));

console.log('\n' + (fail === 0 ? '全部通过 (0 失败)' : ('存在 ' + fail + ' 项失败')));
process.exit(fail === 0 ? 0 : 1);
