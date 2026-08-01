// 本地 ffmpeg-core worker —— 完全离线，无任何 CDN 依赖。
// 直接加载 vendor/ffmpeg/ffmpeg-core.js，自己实现消息协议，驱动 Module.exec / Module.FS。
//
// 主线程 -> 本 worker: postMessage({ id, type, data })  （WRITE_FILE 的 data.bytes 用 transfer 零拷贝传入）
// 本 worker -> 主线程:
//   { type:'READY' }                                   初始化完成
//   { type:'ERROR', error }                            初始化致命错误
//   { type:'LOG', stream:'stdout'|'stderr', line }     执行过程中的输出（用于调试）
//   { type:'PROGRESS', ratio }                         进度 0~1
//   { id, ok:true, result }                            指令成功
//   { id, ok:false, error }                            指令失败

let Module = null;
let ready = false;

function post(msg, transfer) {
  if (transfer && transfer.length) self.postMessage(msg, transfer);
  else self.postMessage(msg);
}

async function init() {
  // ffmpeg-core.js 是 UMD，worker 环境下没有 module/exports，
  // 这里给一个 shim，让它的 UMD 把 factory 挂到 module.exports 上。
  self.module = self.module || { exports: {} };
  self.exports = self.module.exports;

  importScripts('./ffmpeg-core.js');
  const createFFmpegCore = self.module.exports;
  if (typeof createFFmpegCore !== 'function') {
    throw new Error('ffmpeg-core.js 未导出 createFFmpegCore（UMD 加载失败）');
  }

  // wasm 与本 worker 同目录，绝对定位，避免相对路径歧义
  const base = self.location.href.substring(0, self.location.href.lastIndexOf('/') + 1);
  Module = await createFFmpegCore({
    locateFile: (p) => (p === 'ffmpeg-core.wasm' ? base + 'ffmpeg-core.wasm' : p),
  });
  await Module.ready;

  Module.setLogger((info) => {
    // info: { type:'stdout'|'stderr', message }
    if (info && info.message != null) post({ type: 'LOG', stream: info.type, line: String(info.message) });
  });
  Module.setProgress((info) => {
    // info: { progress, time }
    if (info && typeof info.progress === 'number') post({ type: 'PROGRESS', ratio: info.progress });
  });

  ready = true;
  post({ type: 'READY' });
}

self.onmessage = async (e) => {
  const msg = e.data || {};
  const { id, type, data } = msg;

  if (type === 'PING') { post({ id, ok: true, result: { ready } }); return; }

  if (!ready || !Module) {
    post({ id, ok: false, error: 'ffmpeg 尚未加载完成，请稍候' });
    return;
  }

  try {
    if (type === 'WRITE_FILE') {
      Module.FS.writeFile(data.path, data.bytes);
      post({ id, ok: true, result: { path: data.path, size: data.bytes ? data.bytes.length : 0 } });
    } else if (type === 'READ_FILE') {
      const buf = Module.FS.readFile(data.path); // Uint8Array
      post({ id, ok: true, result: buf }, [buf.buffer]);
    } else if (type === 'DELETE_FILE') {
      try { Module.FS.unlink(data.path); } catch (_) {}
      post({ id, ok: true, result: { path: data.path } });
    } else if (type === 'EXEC') {
      const args = Array.isArray(data && data.args) ? data.args : [];
      let ret = -1;
      try {
        ret = Module.exec(...args); // exec 使用 ...args（不可传数组）
      } catch (err) {
        ret = (Module && Module.ret != null) ? Module.ret : -1;
        post({ id, ok: false, error: String((err && err.message) || err), ret });
        return;
      }
      post({ id, ok: true, result: { ret } });
    } else {
      post({ id, ok: false, error: '未知指令: ' + type });
    }
  } catch (err) {
    post({ id, ok: false, error: String((err && err.message) || err) });
  }
};

init().catch((err) => {
  post({ type: 'ERROR', error: String((err && err.stack) || err) });
});
