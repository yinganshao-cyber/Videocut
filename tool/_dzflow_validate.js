/* _dzflow_validate.js — 校验「大字报动态流」预览端(broadcast.js)与导出端(broadcast-export.js)
 * 的流计划数学严格一致，防止两端漂移。
 * 做法：从两个真实源文件抽取同名纯函数（brace 匹配），在 vm 沙箱中执行，喂相同输入，
 * 逐项比对 dazibaoFlowPlan 输出；并校验侧边常量、淡出系数两端数值相同。
 * 用法：node _dzflow_validate.js
 */
const fs = require('fs');
const vm = require('vm');
const path = require('path');

const PRE = fs.readFileSync(path.join(__dirname, 'app/broadcast.js'), 'utf8');
const EXP = fs.readFileSync(path.join(__dirname, 'app/broadcast-export.js'), 'utf8');

// 抽取函数源码（按 function NAME( 后 brace 匹配）
function extract(src, name) {
  const sig = 'function ' + name + '(';
  const start = src.indexOf(sig);
  if (start < 0) return null;
  let i = src.indexOf('{', start), depth = 0, k = i;
  for (; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (depth === 0) { k++; break; } }
  }
  return src.slice(start, k);
}

// 从文件中抽取常量数值：匹配 "var X = <num>," 或 "var X = <num>;"
function constNum(src, name) {
  const re = new RegExp('var\\s+' + name + '\\s*=\\s*([0-9.]+)\\s*[;,)]');
  const m = src.match(re);
  return m ? parseFloat(m[1]) : null;
}
// 子串存在性（允许空白）
function hasCoef(src, re) { return re.test(src); }

let pass = 0, fail = 0;
function check(name, cond, extra) {
  if (cond) { pass++; console.log('PASS', name); }
  else { fail++; console.log('FAIL', name, extra != null ? JSON.stringify(extra) : ''); }
}

// 各函数只从所属文件抽取
const previewFns = ['defaultDazibaoFlow', 'flowCfg', 'dazibaoFlowPlan', 'flowSegFont'];
const exportFns = ['defaultDazibaoFlow', 'flowCfgExport', 'dazibaoFlowPlanExport'];
const sharedFns = ['dazibaoSegments', 'splitText', 'hashStr', 'mulberry32', 'highlightSet'];
const preExtracted = {}, expExtracted = {};
previewFns.forEach(n => { preExtracted[n] = extract(PRE, n); check('extract:' + n + '(preview)', preExtracted[n] != null); });
exportFns.forEach(n => { expExtracted[n] = extract(EXP, n); check('extract:' + n + '(export)', expExtracted[n] != null); });
sharedFns.forEach(n => { expExtracted[n] = extract(EXP, n); check('extract:' + n + '(shared)', expExtracted[n] != null); });

// 沙箱：注入侧边常量 + clamp + 两个文件的函数（export 的 defaultDazibaoFlow 供两端 flowCfg 共用）
const sandbox = {
  DZF_SIDE_INSET: 0.13, DZF_SIDE_Y: 0.6, DZF_SIDE_SCALE: 0.72,
  FLOW_SIDE_INSET: 0.13, FLOW_SIDE_Y: 0.6, FLOW_SIDE_SCALE: 0.72,
  DZF_REF_CHARS: 7, FLOW_REF_CHARS: 7,
  clamp: function (x, a, b) { return x < a ? a : (x > b ? b : x); },
  console: console
};
const code = [];
sharedFns.forEach(n => { code.push(expExtracted[n]); });
code.push(expExtracted['defaultDazibaoFlow']); // 两端 defaultDazibaoFlow 内容一致
code.push(preExtracted['flowSegFont']); // 预览端逐句字号辅助函数
code.push(preExtracted['flowCfg']);
code.push(expExtracted['flowCfgExport']);
code.push(preExtracted['dazibaoFlowPlan']);
code.push(expExtracted['dazibaoFlowPlanExport']);
code.push('globalThis.__P = dazibaoFlowPlan; globalThis.__E = dazibaoFlowPlanExport;');
vm.createContext(sandbox);
try { vm.runInContext(code.join('\n'), sandbox, { filename: 'dzflow' }); }
catch (e) { check('sandbox-eval', false, String(e && e.stack || e)); }

const W = 1080, H = 1920;
// 构造多组样本（不同分段数 / flow 配置 / 时长）
const samples = [];
[3, 2, 5].forEach((seg, si) => {
  [0, 1, 2, 3, 4].forEach(bi => {
    const c = { id: 'c' + bi, text: '测试文本'.repeat(seg), start: bi * 4, end: bi * 4 + (seg === 2 ? 4.2 : 4.0) };
    const dz = {
      enabled: true, segments: seg, splitMode: 'auto', parts: [], keyText: '', randomStrength: 0.6, template: 'A', seed: 7 + bi,
      flow: { enabled: true, rotDur: 0.45, baseY: 0.72, lineGap: 1.42, fontScale: (si === 2 ? 1.2 : 1) }
    };
    samples.push({ c: c, dz: dz, bi: bi });
  });
});

function planEq(P, E) {
  if (!P || !E) return { ok: false, why: 'null' };
  const keys = ['n', 'fs', 'lineH', 'baseY', 'cx', 'slot', 'pushDur', 'rise', 'rotDur', 'rotStart', 'rotEnd', 'dir', 'sideX', 'sideY', 'sideScale'];
  for (const k of keys) {
    if (Math.abs((P[k] || 0) - (E[k] || 0)) > 1e-6) return { ok: false, why: k + ' P=' + P[k] + ' E=' + E[k] };
  }
  if (JSON.stringify(P.parts) !== JSON.stringify(E.parts)) return { ok: false, why: 'parts' };
  if (JSON.stringify(P.starts) !== JSON.stringify(E.starts)) return { ok: false, why: 'starts' };
  if (JSON.stringify(P.times.map(function (x) { return +x.toFixed(6); })) !== JSON.stringify(E.times.map(function (x) { return +x.toFixed(6); }))) return { ok: false, why: 'times' };
  return { ok: true };
}
samples.forEach(function (s, idx) {
  const P = sandbox.__P(s.c, s.dz, s.bi, W, H);
  const E = sandbox.__E(s.c, s.dz, s.bi, W, H);
  const r = planEq(P, E);
  check('plan#' + idx + '(bi=' + s.bi + ',seg=' + s.dz.segments + ')', r.ok, r.why);
  const segOk = JSON.stringify(P.segFs) === JSON.stringify(E.segFs);
  check('segFs#' + idx, segOk, { P: P.segFs, E: E.segFs });
});

// ---- 2) 侧边常量两端数值一致 ----
check('sideInset match', constNum(PRE, 'DZF_SIDE_INSET') === constNum(EXP, 'FLOW_SIDE_INSET'), [constNum(PRE, 'DZF_SIDE_INSET'), constNum(EXP, 'FLOW_SIDE_INSET')]);
check('sideY match', constNum(PRE, 'DZF_SIDE_Y') === constNum(EXP, 'FLOW_SIDE_Y'), [constNum(PRE, 'DZF_SIDE_Y'), constNum(EXP, 'FLOW_SIDE_Y')]);
check('sideScale match', constNum(PRE, 'DZF_SIDE_SCALE') === constNum(EXP, 'FLOW_SIDE_SCALE'), [constNum(PRE, 'DZF_SIDE_SCALE'), constNum(EXP, 'FLOW_SIDE_SCALE')]);

// ---- 3) 淡出/缩放系数两端一致（核心一致性，防漂移） ----
// 导出端：1-1.6*（非末句淡出）、1-1.25*（残影淡出）、1-0.28*（组缩放 1→0.72）
// 预览端：1 - E * 1.6（renderFlowBatch opacity）、* 1.25（renderFlowResidual alpha）、1-(1-sideScale)*E
check('coef 1.6 预览端', /1\s*-\s*E\s*\*\s*1\.6/.test(PRE));
check('coef 1.6 导出端', /1-1\.6\*/.test(EXP));
check('coef 1.25 预览端', /1\.25/.test(PRE));
check('coef 1.25 导出端', /1-1\.25\*/.test(EXP));
check('coef 0.72 sideScale 两端', hasCoef(PRE, /DZF_SIDE_SCALE/) && hasCoef(EXP, /FLOW_SIDE_SCALE/));
check('coef 0.28 组缩放 导出端', /1-0\.28\*/.test(EXP));

// ---- 4) 残影落点 == 旋转终点（收敛校验：dir 符号对应左右） ----
samples.forEach(function (s, idx) {
  const P = sandbox.__P(s.c, s.dz, s.bi, W, H);
  const expectLeft = (s.bi % 2 === 0);
  const ok = expectLeft ? (P.dir === -1 && P.sideX < W / 2) : (P.dir === 1 && P.sideX > W / 2);
  check('dir/side#' + idx, ok, { bi: s.bi, dir: P.dir, sideX: P.sideX });
});

console.log('\n==== 校验结果 PASS=' + pass + ' FAIL=' + fail + ' ====');
process.exit(fail ? 1 : 0);
