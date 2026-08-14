/* 干净验证运镜：在“无字幕区域”（顶部 y<0.2H）对比同一片段内两帧差异，
   彻底排除字幕淡入淡出/换词的干扰，专门测背景缩放是否真的在动。 */
const fs = require('fs');
const COREJS = 'D:/Videocut/tool/app/vendor/ffmpeg/ffmpeg-core.js';
const WASM = 'D:/Videocut/tool/app/vendor/ffmpeg/ffmpeg-core.wasm';
const W = 1080, H = 1920;
function loadCore() { return new Promise((res) => { const c = require(COREJS); c({ locateFile: (p) => (p === 'ffmpeg-core.wasm' ? WASM : p) }).then(m => m.ready.then(() => res(m))); }); }
(async () => {
  const core = await loadCore();
  function extract(t, out) {
    core.FS.writeFile('in.mp4', fs.readFileSync('out_test.mp4'));
    core.exec('-ss', '' + t, '-i', 'in.mp4', '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', out);
    const b = core.FS.readFile(out); core.FS.unlink('in.mp4'); core.FS.unlink(out); return b;
  }
  function diffRegion(bufA, bufB, y0f, y1f) {
    const y0 = Math.floor(H * y0f), y1 = Math.floor(H * y1f); let d = 0, n = 0;
    for (let y = y0; y < y1; y++) for (let x = 0; x < W; x++) { const o = (y * W + x) * 3; d += Math.abs(bufA[o] - bufB[o]) + Math.abs(bufA[o + 1] - bufB[o + 1]) + Math.abs(bufA[o + 2] - bufB[o + 2]); n++; }
    return Math.round(d / n); // 平均单像素差
  }
  // clip0 区间 0~4.293s，进入动画在 0~0.57s，退出在 3.72~4.29s。字幕在 y≈0.23H~0.93H，顶部 y<0.2H 无字幕。
  // 在“进入窗口内”取两帧测纯背景缩放；并在“退出窗口内”测。
  const a = extract(0.15, 'a.raw'), b = extract(0.5, 'b.raw');
  console.log('[进入] TOP-band(0-0.2H) diff t=0.15vs0.5:', diffRegion(a, b, 0, 0.2), '(>0 = 进入运镜生效)');
  const c = extract(3.8, 'c.raw'), d = extract(4.2, 'd.raw');
  console.log('[退出] TOP-band(0-0.2H) diff t=3.8vs4.2:', diffRegion(c, d, 0, 0.2), '(>0 = 退出运镜生效)');
  console.log('[进入] FULL-frame diff t=0.15vs0.5:', diffRegion(a, b, 0, 1));
})();
