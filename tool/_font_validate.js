/* 字体链路一致性校验
 * 目的：确保「字体下拉项」→「预览 @font-face」→「导出 ffmpeg fontfile」三方完全对齐。
 * 手法：不写副本，直接从 app/broadcast.js 与 app/broadcast-export.js 抽取真实函数源码执行。
 * 跑法：node _font_validate.js   （需后端 8010 在跑）
 */
const fs = require('fs');
const http = require('http');

let pass = 0, fail = 0;
function ok(cond, msg, extra) {
  if (cond) { pass++; console.log('  ✓ ' + msg); }
  else { fail++; console.log('  ✗ ' + msg + (extra ? '\n      → ' + extra : '')); }
}

/* 从源码中按大括号配对抽取一个具名函数 */
function extractFn(src, name) {
  const start = src.indexOf('function ' + name + '(');
  if (start < 0) throw new Error('找不到函数 ' + name);
  let i = src.indexOf('{', start), depth = 0, end = -1;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) { end = j + 1; break; } }
  }
  if (end < 0) throw new Error('函数 ' + name + ' 括号不配对');
  return src.slice(start, end);
}

function getConfig() {
  return new Promise((resolve, reject) => {
    http.get('http://localhost:8010/api/broadcast/config', res => {
      let s = ''; res.on('data', d => s += d); res.on('end', () => {
        try { resolve(JSON.parse(s)); } catch (e) { reject(e); }
      });
    }).on('error', reject);
  });
}

function headStatus(file) {
  return new Promise(resolve => {
    const url = 'http://localhost:8010/api/broadcast/font?name=' + encodeURIComponent(file);
    http.get(url, res => { res.resume(); resolve(res.statusCode); }).on('error', () => resolve(0));
  });
}

(async function main() {
  const cfg = await getConfig();
  const bcSrc = fs.readFileSync('app/broadcast.js', 'utf8');
  const exSrc = fs.readFileSync('app/broadcast-export.js', 'utf8');

  /* ---------- 1. 执行真实的 injectLocalFonts ---------- */
  const injected = [];
  const sandboxDoc = {
    createElement: () => ({ setAttribute() {}, textContent: '' }),
    head: { appendChild(el) { injected.push(el.textContent); } }
  };
  const runInject = new Function('APP_CONFIG', 'document',
    extractFn(bcSrc, 'injectLocalFonts') + '\ninjectLocalFonts();');
  runInject(cfg, sandboxDoc);
  const cssAll = injected.join('\n');

  /* 解析出所有 @font-face 规则 */
  const faces = [];
  cssAll.replace(/@font-face\{([^}]*)\}/g, (_, body) => {
    const fam = (body.match(/font-family:"([^"]*)"/) || [])[1];
    const url = (body.match(/name=([^']*)'/) || [])[1];
    const wt = (body.match(/font-weight:([^;]*);/) || [])[1];
    faces.push({ fam, file: url ? decodeURIComponent(url) : null, weight: wt });
    return '';
  });

  /* ---------- 2. 取出导出侧真实的 fontFileFor ---------- */
  const localFontsBlock = exSrc.slice(exSrc.indexOf('var LOCAL_FONTS ='), exSrc.indexOf('function hexTo0x'));
  const fontFileFor = new Function(localFontsBlock + '\nreturn fontFileFor;')();
  const LOCAL_FONTS = new Function(localFontsBlock + '\nreturn LOCAL_FONTS;')();

  const localItems = (cfg.fonts || []).filter(f => f.file);

  console.log('【1】预览 @font-face 注入');
  ok(faces.length > 0, '有注入 @font-face 规则（共 ' + faces.length + ' 条）');
  ok(localItems.length > 0, '配置含本地字体项（共 ' + localItems.length + ' 个 family）');

  const expectFaces = localItems.reduce((n, f) => n + (f.bold_file ? 2 : 1), 0);
  ok(faces.length === expectFaces,
    '规则条数符合预期（有粗体的 family 出 2 条，其余 1 条）：期望 ' + expectFaces + '，实际 ' + faces.length);

  console.log('\n【2】逐个 family：字重声明 + 预览/导出文件一致');
  for (const f of localItems) {
    const fam = f.family;
    const mine = faces.filter(x => x.fam === fam);
    const reg = mine.find(x => x.weight === '400' || x.weight === '100 900');
    const bold = mine.find(x => x.weight === '700');

    ok(!!reg, '[' + fam + '] 有常规字重规则');
    if (reg) {
      ok(reg.file === f.file, '[' + fam + '] 常规文件正确：' + reg.file);
      // 与导出交叉验证：非加粗时 ffmpeg 用的必须是同一个文件
      const exReg = fontFileFor(f.css, false);
      ok(exReg === f.file,
        '[' + fam + '] 常规：预览与导出同文件（导出=' + exReg + '）',
        exReg !== f.file ? '导出回退到了 ' + exReg + '，说明 css 首名未命中 LOCAL_FONTS' : '');
    }

    const exBold = fontFileFor(f.css, true);
    if (f.bold_file) {
      ok(!!bold, '[' + fam + '] 有 700 粗体规则');
      if (bold) ok(bold.file === f.bold_file, '[' + fam + '] 粗体文件正确：' + bold.file);
      ok(exBold === f.bold_file,
        '[' + fam + '] 加粗：预览与导出同文件（导出=' + exBold + '）');
    } else {
      // 无真粗体：必须用 100 900 阻止浏览器合成伪粗，否则预览粗、导出不粗
      ok(reg && reg.weight === '100 900',
        '[' + fam + '] 无粗体变体 → 声明 font-weight:100 900 阻止伪粗（实际 ' + (reg && reg.weight) + '）');
      ok(exBold === f.file,
        '[' + fam + '] 加粗时导出回退常规文件，与预览不合成伪粗一致');
    }
  }

  console.log('\n【3】family 名必须命中导出映射表 LOCAL_FONTS');
  for (const f of localItems) {
    const first = (f.css || '').split(',')[0].trim();
    ok(LOCAL_FONTS[first] !== undefined,
      '[' + f.family + '] css 首名 "' + first + '" 命中 LOCAL_FONTS',
      LOCAL_FONTS[first] === undefined ? '导出会静默回退到 NotoSansSC-Regular.ttf' : '');
    ok(first === f.family, '[' + f.family + '] css 首名与 family 字段一致');
  }

  console.log('\n【4】字体文件 HTTP 可达（预览真能加载）');
  const files = [];
  localItems.forEach(f => { files.push(f.file); if (f.bold_file) files.push(f.bold_file); });
  for (const file of files) {
    const st = await headStatus(file);
    ok(st === 200, file + ' → HTTP ' + st);
  }

  console.log('\n【5】无重复 / 无废选项');
  const famSeen = {};
  let dup = 0;
  localItems.forEach(f => { if (famSeen[f.family]) dup++; famSeen[f.family] = true; });
  ok(dup === 0, '下拉无同 family 重复项（重复项 css 相同 → 用户选了无区别）');
  const faceKeys = faces.map(x => x.fam + '|' + x.weight);
  ok(new Set(faceKeys).size === faceKeys.length, '@font-face 无 family+weight 重复');

  console.log('\n================ ' + (fail === 0 ? 'ALL PASS' : 'FAILED') +
    ' ================\n通过 ' + pass + ' 项，失败 ' + fail + ' 项');
  process.exit(fail === 0 ? 0 : 1);
})().catch(e => { console.error('校验异常：', e); process.exit(2); });
