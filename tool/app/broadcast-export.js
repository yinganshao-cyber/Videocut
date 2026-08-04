/* broadcast-export.js — 播报模式导出（ffmpeg.wasm，best-effort，与海报模块零耦合）
 * 复用通用 vendor/ffmpeg 资源（worker 协议与 poster-bridge 一致，但不引用其代码）。
 * 管线：视频/图片轨 → concat；背景音乐+语音轨 → amix；字幕轨 → subtitles 烧录（需 CJK 字体，best-effort）。
 * 若带字幕导出失败，自动重试不带字幕，保证视频+音频仍可导出。
 */
(function () {
  "use strict";
  var worker = null, ready = false, msgId = 0, pending = new Map(), pendingProgress = null;

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker("/app/vendor/ffmpeg/worker.js");
    worker.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === "READY") { ready = true; return; }
      if (m.type === "ERROR") { console.error("ffmpeg 初始化失败:", m.error); return; }
      if (m.type === "LOG") { try { if (pendingProgress) pendingProgress(m.ratio); } catch (_) {} return; }
      var p = pending.get(m.id); if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error || "ffmpeg 错误"));
    };
    return worker;
  }
  function callCore(type, data, transfer) {
    var w = ensureWorker();
    return new Promise(function (resolve, reject) {
      var id = ++msgId; pending.set(id, { resolve: resolve, reject: reject });
      if (transfer && transfer.length) w.postMessage({ id: id, type: type, data: data }, transfer);
      else w.postMessage({ id: id, type: type, data: data });
    });
  }
  function ensureFFmpeg() {
    var w = ensureWorker();
    if (ready) return Promise.resolve(w);
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () { reject(new Error("ffmpeg 加载超时（请确认通过 http://localhost 打开本页）")); }, 120000);
      var h = function (e) {
        var m = e.data || {};
        if (m.type === "READY") { clearTimeout(t); w.removeEventListener("message", h); ready = true; resolve(w); }
        else if (m.type === "ERROR") { clearTimeout(t); w.removeEventListener("message", h); reject(new Error("ffmpeg 初始化失败：" + String(m.error || "").slice(0, 200))); }
      };
      w.addEventListener("message", h);
    });
  }
  function fetchBytes(url) {
    return fetch(url).then(function (r) { if (!r.ok) throw new Error("媒体加载失败"); return r.arrayBuffer(); })
      .then(function (b) { return new Uint8Array(b); });
  }
  function extOf(url) {
    var dec = decodeURIComponent(url);
    var m = dec.match(/\.([a-z0-9]+)(?:[?#]|$)/i);
    return m ? m[1].toLowerCase() : "mp4";
  }
  function fmtSrtTime(sec) {
    sec = Math.max(0, sec);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60), ms = Math.round((sec - Math.floor(sec)) * 1000);
    if (ms >= 1000) { ms -= 1000; s += 1; }
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    function p3(n) { return (n < 100 ? "0" : "") + (n < 10 ? "0" : "") + n; }
    return p2(h) + ":" + p2(m) + ":" + p2(s) + "," + p3(ms);
  }
  function tsName() { var d = new Date(); function p(n) { return (n < 10 ? "0" : "") + n; } return "" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds()); }

  function buildSrt(S) {
    return S.tracks.subtitle.map(function (c, i) {
      return (i + 1) + "\n" + fmtSrtTime(c.start) + " --> " + fmtSrtTime(c.end) + "\n" + (c.text || "") + "\n";
    }).join("\n");
  }

  // 视频片段滤镜：缩放/裁剪(模拟平移) + 时长裁剪 + fps
  function videoClipFilter(fileIndex, clip, W, H) {
    var tx = clip.transform.x || 0, ty = clip.transform.y || 0, sc = clip.transform.scale || 1;
    var need = 1 + 2 * Math.max(Math.abs(tx), Math.abs(ty));
    sc = Math.max(sc, need, 1);
    var Wc = Math.round(W * sc), Hc = Math.round(H * sc);
    var xoff = Math.round(Math.min(Math.max((Wc - W) / 2 - tx * W, 0), Math.max(0, Wc - W)));
    var yoff = Math.round(Math.min(Math.max((Hc - H) / 2 - ty * H, 0), Math.max(0, Hc - H)));
    var inner;
    if (clip.kind === "image") {
      inner = "scale=" + Wc + ":" + Hc + ":force_original_aspect_ratio=increase,crop=" + W + ":" + H + ":" + xoff + ":" + yoff + ",format=yuv420p,loop=loop=-1:size=100000,trim=end=" + (clip.end - clip.start).toFixed(3) + ",setpts=PTS-STARTPTS,fps=30,setsar=1";
    } else {
      inner = "scale=" + Wc + ":" + Hc + ":force_original_aspect_ratio=increase,crop=" + W + ":" + H + ":" + xoff + ":" + yoff + ",trim=end=" + (clip.end - clip.start).toFixed(3) + ",setpts=PTS-STARTPTS,fps=30,setsar=1";
    }
    return "[" + fileIndex + ":v]" + inner + "[v" + fileIndex + "]";
  }

  function runExport(S, cb) {
    cb = cb || {};
    var onStatus = cb.onStatus || function () {};
    var W = S.width || 1080, H = S.height || 1920;
    var total = S.duration || 5;
    return ensureFFmpeg().then(function () {
      // 1) 收集输入并写入 FS（按 url 去重）
      var inputs = [];
      S.tracks.video.forEach(function (c) { inputs.push({ url: c.src, type: "v", clip: c }); });
      S.tracks.audio.forEach(function (c) { inputs.push({ url: c.src, type: "a", clip: c }); });
      S.tracks.voice.forEach(function (c) { inputs.push({ url: c.src, type: "a", clip: c }); });
      if (!inputs.length) throw new Error("没有可导出的媒体");

      var urlMap = {};       // url -> {name, fileIndex, type}
      var order = [];        // 保持 -i 顺序
      inputs.forEach(function (inp) {
        if (urlMap[inp.url]) return;
        var idx = order.length;
        var ext = inp.clip.kind === "image" ? "png" : extOf(inp.url);
        var name = "m" + idx + "." + ext;
        urlMap[inp.url] = { name: name, fileIndex: idx, type: inp.type };
        order.push(inp.url);
      });

      var chain = Promise.resolve();
      order.forEach(function (url) {
        chain = chain.then(function () {
          onStatus("写入媒体 " + (urlMap[url].fileIndex + 1) + "/" + order.length + "…");
          return fetchBytes(url).then(function (bytes) {
            return callCore("WRITE_FILE", { path: urlMap[url].name, bytes: bytes }, [bytes.buffer]);
          });
        });
      });

      // 2) 字幕（可选，best-effort）
      var hasSub = S.tracks.subtitle && S.tracks.subtitle.length > 0;
      chain = chain.then(function () {
        if (!hasSub) return false;
        onStatus("写入字幕…");
        var srt = buildSrt(S);
        var bytes = new Uint8Array(srt.length);
        for (var i = 0; i < srt.length; i++) bytes[i] = srt.charCodeAt(i) & 0xff;
        return callCore("WRITE_FILE", { path: "subs.srt", bytes: bytes }, [bytes.buffer]).then(function () {
          // 尝试拉取 CJK 字体
          return fetch("/api/broadcast/font").then(function (r) {
            if (!r.ok) return false;
            return r.arrayBuffer().then(function (fb) {
              var fbytes = new Uint8Array(fb);
              var isTtc = (r.headers.get("content-type") || "").indexOf("collection") >= 0;
              return callCore("WRITE_FILE", { path: isTtc ? "cjk.ttc" : "cjk.ttf", bytes: fbytes }, [fbytes.buffer]).then(function () { return true; });
            });
          }).catch(function () { return false; });
        }).catch(function () { return false; });
      });

      // 3) 组装 filter + args，先带字幕导出；失败再不带字幕重试
      chain = chain.then(function (fontOk) {
        function run(withSub) {
          var videoLabels = [], audioLabels = [];
          var filt = "";
          // 视频
          S.tracks.video.forEach(function (c) {
            var fi = urlMap[c.src].fileIndex;
            filt += videoClipFilter(fi, c, W, H) + ";";
            videoLabels.push("[v" + fi + "]");
          });
          // 音频
          var aIdx = 0;
          ["audio", "voice"].forEach(function (tk) {
            S.tracks[tk].forEach(function (c) {
              var fi = urlMap[c.src].fileIndex;
              var dur = (c.end - c.start).toFixed(3);
              var startMs = Math.max(0, Math.round(c.start * 1000));
              filt += "[" + fi + ":a]atrim=0:" + dur + ",asetpts=PTS-STARTPTS,adelay=delays=" + startMs + ":all=1[a" + aIdx + "];";
              audioLabels.push("[a" + aIdx + "]");
              aIdx++;
            });
          });

          var vcat = "[vcat]";
          if (videoLabels.length > 1) {
            filt += videoLabels.join("") + "concat=n=" + videoLabels.length + ":v=1:a=0[vcat];";
          } else if (videoLabels.length === 1) {
            filt += videoLabels[0] + "concat=n=1:v=1:a=0[vcat];";
          }
          var aout = null;
          if (audioLabels.length) {
            filt += audioLabels.join("") + "amix=inputs=" + audioLabels.length + ":duration=longest,apad,atrim=0:" + total.toFixed(3) + "[aout];";
            aout = "[aout]";
          }
          var lastLabel = vcat;
          if (withSub && hasSub && fontOk) {
            var fontSize = Math.round((S.tracks.subtitle[0].style.font || 0.045) * H);
            var subFilter = "subtitles=subs.srt:fontsdir=/:force_style='FontName=Microsoft YaHei,FontSize=" + fontSize + ",PrimaryColour=&Hffffff&,OutlineColour=&H000000&,Outline=2'";
            filt += "[vcat]" + subFilter + "[vout]";
            lastLabel = "[vout]";
          } else {
            filt += "[vcat]null[vout]";
            lastLabel = "[vout]";
          }

          var args = [];
          order.forEach(function (url) { args.push("-i", urlMap[url].name); });
          args.push("-filter_complex", filt.replace(/;$/, ""));
          args.push("-map", lastLabel);
          if (aout) args.push("-map", "[aout]");
          args.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p");
          if (aout) args.push("-c:a", "aac", "-b:a", "192k"); else args.push("-an");
          args.push("-movflags", "+faststart", "out.mp4");

          onStatus((withSub && hasSub && fontOk ? "合成（含字幕）" : "合成视频") + "…");
          pendingProgress = function (r) { if (r > 0 && r < 1) onStatus("进度 " + Math.round(r * 100) + "%"); };
          return callCore("EXEC", { args: args }).then(function (res) {
            pendingProgress = null;
            if (res.ret !== 0) throw new Error("retry");
            return callCore("READ_FILE", { path: "out.mp4" });
          });
        }

        return run(true).catch(function (e) {
          if (hasSub && fontOk) {
            onStatus("含字幕导出失败，重试不含字幕…");
            return run(false);
          }
          throw e;
        });
      });

      // 4) 下载 + 清理
      chain = chain.then(function (data) {
        var blob = new Blob([data], { type: "video/mp4" });
        var url = URL.createObjectURL(blob);
        var name = (S.name || "broadcast") + "_" + tsName() + ".mp4";
        try {
          if (cb.onDone) cb.onDone(url, name);
          else { var a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove(); }
        } finally {
          // 清理 worker 临时文件
          order.forEach(function (u) { try { callCore("DELETE_FILE", { path: urlMap[u].name }); } catch (_) {} });
          try { callCore("DELETE_FILE", { path: "subs.srt" }); } catch (_) {}
          try { callCore("DELETE_FILE", { path: "cjk.ttc" }); } catch (_) {}
          try { callCore("DELETE_FILE", { path: "cjk.ttf" }); } catch (_) {}
          try { callCore("DELETE_FILE", { path: "out.mp4" }); } catch (_) {}
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        }
      });
      return chain;
    }).catch(function (e) {
      if (cb.onError) cb.onError(e); else throw e;
    });
  }

  window.BroadcastExport = { export: runExport };
})();
