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
      if (m.type === "LOG" || m.type === "PROGRESS") { try { if (pendingProgress) pendingProgress(m.ratio); } catch (_) {} return; }
      var p = pending.get(m.id); if (!p) return;
      pending.delete(m.id);
      if (p.mon) clearInterval(p.mon);
      if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error || "ffmpeg 错误"));
    };
    // worker 异常/被终止（如 OOM 崩溃）→ 重置单例，下次调用自动重建，避免永久卡死
    worker.onerror = function (e) { console.error("ffmpeg worker 异常，将重建:", (e && e.message) || e); worker = null; ready = false; };
    return worker;
  }
  function callCore(type, data, transfer) {
    var w = ensureWorker();
    return new Promise(function (resolve, reject) {
      var id = ++msgId; pending.set(id, { resolve: resolve, reject: reject });
      try {
        if (transfer && transfer.length) w.postMessage({ id: id, type: type, data: data }, transfer);
        else w.postMessage({ id: id, type: type, data: data });
      } catch (err) {
        pending.delete(id);
        worker = null; ready = false; // 发送失败说明 worker 已死，重建
        reject(err);
      }
    });
  }
  // 带「卡死检测」的 EXEC：若超过阈值无任何日志/进度回调，判定 ffmpeg 编码卡死并主动终止，
  // 避免 UI 永久卡在「合成（含字幕）」。
  function callExec(args, onStatus) {
    var w = ensureWorker();
    return new Promise(function (resolve, reject) {
      var id = ++msgId;
      var last = Date.now();
      var graceDone = false;
      var mon = setInterval(function () {
        var p = pending.get(id); if (!p) { clearInterval(mon); return; }
        var idle = Date.now() - last;
        if (!graceDone && idle > 30000) graceDone = true;            // 输入/初始化宽限 30s
        if (graceDone && idle > 180000) {                            // 之后 180s 无任何活动 → 卡死
          pending.delete(id);
          worker = null; ready = false;                             // 重建 worker
          clearInterval(mon);
          reject(new Error("导出超时：ffmpeg 编码无响应（可能分辨率/时长过大或内存不足）。已自动终止，请缩短时长或降低分辨率后重试；或直接导出不含字幕的纯净版。"));
        }
      }, 5000);
      pending.set(id, { resolve: resolve, reject: reject, mon: mon });
      pendingProgress = function (r) { last = Date.now(); if (onStatus && r > 0 && r < 1) onStatus("进度 " + Math.round(r * 100) + "%"); };
      try { w.postMessage({ id: id, type: "EXEC", data: { args: args } }); }
      catch (err) { pending.delete(id); clearInterval(mon); worker = null; ready = false; reject(err); }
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
  // 本地可商用字体（OFL）family→文件名映射。
  // 注意：本构建 ffmpeg-core 的 libfreetype 对「可变字体」（NotoSansSC/NotoSerifSC.ttf）字形渲染为空，
  // 故思源黑/宋一律映射到「静态实例」文件（convert_fonts.py 生成），其余本就是静态字体。
  // 预览侧 @font-face 仍可用原始可变文件（浏览器能渲染），导出侧只认这里的静态文件。
  var LOCAL_FONTS = {
    "Noto Sans SC": "NotoSansSC-Regular.ttf",
    "Noto Serif SC": "NotoSerifSC-Regular.ttf",
    "ZCOOL KuaiLe": "ZCOOLKuaiLe-Regular.ttf",
    "ZCOOL XiaoWei": "ZCOOLXiaoWei-Regular.ttf",
    "ZCOOL QingKe HuangYou": "ZCOOLQingKeHuangYou-Regular.ttf",
    "Anton": "Anton-Regular.ttf",
    "Archivo Black": "ArchivoBlack-Regular.ttf",
    "Bebas Neue": "BebasNeue-Regular.ttf",
    "Bungee": "Bungee-Regular.ttf"
  };
  var LOCAL_FONTS_BOLD = { "Noto Sans SC": "NotoSansSC-Bold.ttf", "Noto Serif SC": "NotoSerifSC-Bold.ttf" };
  var FALLBACK_FONT = "NotoSansSC-Regular.ttf"; // 总是加载，作为无自定义字体时的 CJK 兜底
  // 取 css 字体链首名（真实 family）
  function firstFamily(css) { return css ? css.split(",")[0].trim() : ""; }
  // 根据 css 字体链 + 是否加粗，返回导出要写入 ffmpeg FS 的静态字体文件名
  function fontFileFor(familyCss, bold) {
    var fam = firstFamily(familyCss);
    var reg = LOCAL_FONTS[fam] || FALLBACK_FONT;
    if (bold && LOCAL_FONTS_BOLD[fam]) reg = LOCAL_FONTS_BOLD[fam];
    return reg;
  }
  // CSS 颜色 -> drawtext 用的 0xRRGGBB（注意是标准 RGB 字节序，与 ASS 的 BGR 不同）
  function hexTo0x(css) {
    var c = cssToRGB(css); if (!c) return null;
    function h2(n) { var s = Math.max(0, Math.min(255, Math.round(n))).toString(16).toUpperCase(); return (s.length < 2 ? "0" : "") + s; }
    return "0x" + h2(c.r) + h2(c.g) + h2(c.b);
  }
  // drawtext 文本转义：\ -> \\ , : -> \: , 换行 -> 空格（drawtext 不支持未转义冒号与换行）
  function escDrawText(t) { return String(t == null ? "" : t).replace(/\\/g, "\\\\").replace(/:/g, "\\:").replace(/\r?\n/g, " "); }
  // 收集本工程字幕实际用到的本地字体文件（含兜底与加粗变体）
  function collectFontFiles(S) {
    var set = {}; set[FALLBACK_FONT] = true;
    (S.tracks.subtitle || []).forEach(function (c) {
      var st = c.style || {}, dz = st.dazibao;
      var dzOn = !!(dz && dz.enabled);
      // 大字报恒粗体，必须登记加粗字体文件，否则 drawtext 的 fontfile 在虚拟 FS 中缺失
      var reg = fontFileFor(st.fontFamily, dzOn ? true : st.bold); set[reg] = true;
      if (dzOn && dz.keyFont) { var r2 = fontFileFor(dz.keyFont, true); set[r2] = true; }
    });
    return Object.keys(set);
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
  // 把 CSS 颜色（#rgb / #rrggbb / rgb() / rgba()）转成 {r,g,b}
  function cssToRGB(css) {
    if (!css) return null;
    css = String(css).trim();
    if (css[0] === "#") {
      var h = css.slice(1);
      if (h.length === 3) h = h[0] + h[0] + h[1] + h[1] + h[2] + h[2];
      if (h.length === 6 && /^[0-9a-fA-F]{6}$/.test(h)) return { r: parseInt(h.slice(0, 2), 16), g: parseInt(h.slice(2, 4), 16), b: parseInt(h.slice(4, 6), 16) };
      return null;
    }
    var m = css.match(/rgba?\(([^)]+)\)/i);
    if (m) {
      var p = m[1].split(",").map(function (s) { return parseFloat(s); });
      if (p.length >= 3) return { r: p[0], g: p[1], b: p[2] };
    }
    return null;
  }
  // CSS 颜色 -> ASS 颜色串 &HBBGGRR&（注意 ASS 字节序为 Blue Green Red）
  function assColor(css) {
    var c = cssToRGB(css); if (!c) return null;
    function h2(n) { var s = Math.max(0, Math.min(255, Math.round(n))).toString(16).toUpperCase(); return (s.length < 2 ? "0" : "") + s; }
    return "&H" + h2(c.b) + h2(c.g) + h2(c.r) + "&";
  }
  function fmtAssTime(sec) {
    sec = Math.max(0, sec);
    var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60), s = Math.floor(sec % 60), cs = Math.round((sec - Math.floor(sec)) * 100);
    if (cs >= 100) { cs -= 100; s += 1; }
    function p2(n) { return (n < 10 ? "0" : "") + n; }
    return p2(h) + ":" + p2(m) + ":" + p2(s) + "." + p2(cs);
  }
  // 字幕滑入/滑出偏移（像素）。与预览 renderSubtitle 的滑动方向一致。
  function slideOffset(eff, cx, cy) {
    if (!eff || eff === "none") return null;
    if (eff === "slide-up") return { dx: 0, dy: 24 };
    if (eff === "slide-left") return { dx: 40, dy: 0 };
    return null;
  }
  // ---------- 大字报模式：与预览 broadcast.js 完全一致的布局算法 ----------
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function splitText(t, n) { if (n <= 1) return [t]; var chars = Array.from(t); var total = chars.length; if (total <= n) return chars.map(function (c) { return c; }); var out = []; for (var s = 0; s < n; s++) { var start = Math.round(s * total / n); var end = Math.round((s + 1) * total / n); out.push(chars.slice(start, end).join("")); } return out; }
  function dazibaoSegments(text, dz) {
    text = text || "";
    if (dz.splitMode === "manual" && dz.parts && dz.parts.length) {
      var mp = dz.parts.filter(function (p) { return p && p.length; });
      if (mp.length) {
        var starts = [], cursor = 0;
        mp.forEach(function (p) {
          var idx = text.indexOf(p, cursor);
          if (idx < 0) idx = text.indexOf(p);
          if (idx < 0) idx = 0;
          starts.push(idx);
          cursor = idx + p.length;
        });
        return { parts: mp, starts: starts };
      }
    }
    var auto = splitText(text, Math.max(1, dz.segments || 1));
    var starts = [], gi = 0;
    auto.forEach(function (p) { starts.push(gi); gi += Math.max(1, Array.from(p).length); });
    return { parts: auto, starts: starts };
  }
  function highlightSet(t, key) { var s = new Set(); if (!key) return s; var i = t.indexOf(key); if (i >= 0) { for (var k = 0; k < key.length; k++) s.add(i + k); } return s; }
  function dazibaoLayout(parts, strength, W, H, seed) {
    var rng = mulberry32(seed >>> 0);
    var fs = Math.round(H * 0.059);
    var edge = Math.round(Math.min(W, H) * 0.05); // 安全边距，保证文字不溢出视频区
    function aabb(w, h, rotDeg) { var a = Math.abs(rotDeg) * Math.PI / 180; return { rw: Math.abs(w * Math.cos(a)) + Math.abs(h * Math.sin(a)), rh: Math.abs(w * Math.sin(a)) + Math.abs(h * Math.cos(a)) }; }
    var placed = [];
    for (var i = 0; i < parts.length; i++) {
      var p = parts[i], pw = Math.max(2, Array.from(p).length) * fs * 0.62, ph = fs * 1.3, pick = null, best = null;
      for (var it = 0; it < 400; it++) {
        var rot = (rng() * 2 - 1) * 12 * strength, scale = 0.9 + rng() * 0.25;
        var w = pw * scale + 44, h = ph * scale + 36;
        var ab = aabb(w, h, rot);
        var xmin = edge + ab.rw / 2, xmax = W - edge - ab.rw / 2;
        var ymin = edge + ab.rh / 2, ymax = H - edge - ab.rh / 2;
        if (xmax < xmin) { xmin = xmax = W / 2; }
        if (ymax < ymin) { ymin = ymax = H / 2; }
        var x = xmin + rng() * (xmax - xmin), y = ymin + rng() * (ymax - ymin);
        var ok = true;
        for (var j = 0; j < placed.length; j++) { var q = placed[j]; if (Math.abs(x - q.x) < (ab.rw + q.rw) / 2 + 12 && Math.abs(y - q.y) < (ab.rh + q.rh) / 2 + 12) { ok = false; break; } }
        pick = { x: x, y: y, rot: rot, scale: scale, w: w, h: h, rw: ab.rw, rh: ab.rh, text: p };
        if (ok) break;
        if (!best) best = pick;
      }
      placed.push(pick || best || { x: W / 2, y: H / 2, rot: 0, scale: 1, w: pw + 30, h: ph + 24, rw: pw + 30, rh: ph + 24, text: p });
    }
    var overlap = false;
    for (var i2 = 0; i2 < placed.length; i2++) for (var j2 = i2 + 1; j2 < placed.length; j2++) { var a = placed[i2], b = placed[j2]; if (Math.abs(a.x - b.x) < (a.rw + b.rw) / 2 + 12 && Math.abs(a.y - b.y) < (a.rh + b.rh) / 2 + 12) overlap = true; }
    if (overlap) {
      var maxRh = Math.max.apply(null, placed.map(function (q) { return q.rh / 2; }));
      var top = edge + maxRh, bot = H - edge - maxRh;
      var step = placed.length > 1 ? (bot - top) / (placed.length - 1) : 0;
      placed.forEach(function (p, i) {
        p.x = W / 2;
        p.y = placed.length > 1 ? top + step * i : H / 2;
        p.rot = (i % 2 ? 1 : -1) * 4 * strength;
        var ab = aabb(p.w, p.h, p.rot); p.rw = ab.rw; p.rh = ab.rh;
      });
    }
    return { fs: fs, segs: placed };
  }
  /* 生成 ASS 字幕文件：每条字幕用内联 override 标签编码 字体颜色/字族/字号/加粗/斜体/描边/阴影/对齐/位置/淡入淡出/滑动，
   * 使预览里的字幕样式与特效在导出 MP4 中一一对应（替换原先硬编码白字+微软雅黑的 subs.srt）。 */
  function buildAss(S, W, H) {
    var L = [];
    L.push("[Script Info]");
    L.push("ScriptType: v4.00+");
    L.push("PlayResX: " + W);
    L.push("PlayResY: " + H);
    L.push("WrapStyle: 2");
    L.push("ScaledBorderAndShadow: yes");
    L.push("");
    L.push("[V4+ Styles]");
    L.push("Format: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding");
    L.push("Style: Default,Noto Sans SC,40,&H00FFFFFF,&H000000FF,&H00000000,&H00000000,0,0,0,0,100,100,0,0,1,2,2,2,10,10,10,1");
    L.push("");
    L.push("[Events]");
    L.push("Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text");
    S.tracks.subtitle.forEach(function (c) {
      var st = c.style || {};
      var dz = st.dazibao;
      if (dz && dz.enabled) { emitDazibao(c, st, dz, W, H, L); return; }
      var D = (c.end - c.start);
      var din = (c.effectIn && c.effectIn !== "none") ? (c.effectInDur || 0.5) : 0;
      var dout = (c.effectOut && c.effectOut !== "none") ? (c.effectOutDur || 0.5) : 0;
      var ov = "";
      var fc = assColor(st.color); if (fc) ov += "\\c" + fc;
      if (st.bold) ov += "\\b1";
      if (st.italic) ov += "\\i1";
      if (st.fontFamily) ov += "\\fn" + firstFamily(st.fontFamily);
      ov += "\\fs" + Math.round((st.font || 0.045) * H);
      var ow = (st.outline != null) ? st.outline : 2;
      if (ow > 0) { ov += "\\bord" + ow; var oc = assColor(st.outlineColor || "#000000"); if (oc) ov += "\\3c" + oc; }
      var sw = (st.shadow != null) ? st.shadow : 0;
      if (sw > 0) { ov += "\\shad" + sw; var sc = assColor(st.shadowColor || "#000000"); if (sc) ov += "\\4c" + sc; }
      var an = { left: 4, center: 5, right: 6 }[st.align || "center"] || 5;
      var cx = Math.round((st.x != null ? st.x : 0.5) * W);
      var cy = Math.round((st.y != null ? st.y : 0.82) * H);
      var inSlide = slideOffset(c.effectIn, cx, cy);
      var outSlide = slideOffset(c.effectOut, cx, cy);
      var move = null;
      if (inSlide && outSlide) move = [cx + inSlide.dx, cy + inSlide.dy, cx + outSlide.dx, cy + outSlide.dy, 0, Math.round(D * 1000)];
      else if (inSlide) move = [cx + inSlide.dx, cy + inSlide.dy, cx, cy, 0, Math.round(din * 1000)];
      else if (outSlide) move = [cx, cy, cx + outSlide.dx, cy + outSlide.dy, Math.round((D - dout) * 1000), Math.round(D * 1000)];
      var fade = null;
      if (c.effectIn === "fade" || c.effectOut === "fade") {
        var a1 = (c.effectIn === "fade") ? 255 : 0;
        var a3 = (c.effectOut === "fade") ? 255 : 0;
        fade = [a1, 0, a3, 0, Math.round(din * 1000), Math.round((D - dout) * 1000), Math.round(D * 1000)];
      }
      if (move) ov += "\\an" + an + "\\move(" + move[0] + "," + move[1] + "," + move[2] + "," + move[3] + "," + move[4] + "," + move[5] + ")";
      else ov += "\\an" + an + "\\pos(" + cx + "," + cy + ")";
      if (fade) ov += "\\fade(" + fade[0] + "," + fade[1] + "," + fade[2] + "," + fade[3] + "," + fade[4] + "," + fade[5] + "," + fade[6] + ")";
      var txt = (c.text || "").replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\N");
      L.push("Dialogue: 0, " + fmtAssTime(c.start) + ", " + fmtAssTime(c.end) + ", Default,,0,0,0,,{" + ov + "}" + txt);
    });
    return L.join("\r\n");
  }
  // 大字报模式：一条字幕 → 多段 Dialogue，每段独立 \pos/\frz/\fscx 与模板描边，重点词内联 \c 强调
  function emitDazibao(c, st, dz, W, H, L) {
    var D = (c.end - c.start);
    var din = (c.effectIn && c.effectIn !== "none") ? (c.effectInDur || 0.5) : 0;
    var dout = (c.effectOut && c.effectOut !== "none") ? (c.effectOutDur || 0.5) : 0;
    var fade = null;
    if (c.effectIn === "fade" || c.effectOut === "fade") {
      var a1 = (c.effectIn === "fade") ? 255 : 0;
      var a3 = (c.effectOut === "fade") ? 255 : 0;
      fade = [a1, 0, a3, 0, Math.round(din * 1000), Math.round((D - dout) * 1000), Math.round(D * 1000)];
    }
    var seed = (((dz.seed || 0) ^ hashStr(c.id || "")) >>> 0);
    var segs = dazibaoSegments(c.text, dz);
    var lay = dazibaoLayout(segs.parts, dz.randomStrength, W, H, seed);
    var hl = highlightSet(c.text, dz.keyText);
    var ac = dz.accent || "";
    var tpl = dz.template || "A";
    var baseCol = (tpl === "D") ? (assColor("#15203a") || "&H3A2015&")
      : (tpl === "neon") ? (assColor(ac || "#00F0FF") || "&HFFF000&")
      : (tpl === "gold") ? (assColor(ac || "#FFC23C") || "&H3CC2FF&")
      : (tpl === "block") ? (assColor("#ffffff") || "&HFFFFFF&")
      : (tpl === "marker") ? (assColor(ac || "#39FF14") || "&H14FF39&")
      : (tpl === "magazine") ? (assColor("#111111") || "&H111111&")
      : (tpl === "rainbow") ? (assColor(ac || "#FFFFFF") || "&HFFFFFF&")
      : (assColor("#ffffff") || "&HFFFFFF&");
    var keyCol = assColor(dz.keyColor || "#FFD23F") || "&HFFD23F&";
    lay.segs.forEach(function (s, i) {
      var ov = "";
      if (tpl === "A") ov += "\\bord3\\3c" + (assColor("#000000") || "&H000000&");
      else if (tpl === "B") ov += "\\bord12\\3c" + (assColor("#E60012") || "&HE60012&");
      else if (tpl === "C") ov += "\\bord4\\3c" + (assColor("#00C2FF") || "&HFFC200&") + "\\shad16\\4c" + (assColor("#00C2FF") || "&HFFC200&");
      else if (tpl === "D") ov += "\\bord3\\3c" + (assColor("#ffffff") || "&HFFFFFF&");
      else if (tpl === "neon") ov += "\\bord1\\3c" + (assColor("#06343a") || "&H3A3406&");
      else if (tpl === "gold") ov += "\\bord2\\3c" + (assColor("#5A3A00") || "&H003A5A&");
      else if (tpl === "block") ov += "\\bord4\\3c" + (assColor("#111111") || "&H111111&");
      else if (tpl === "marker") ov += "\\bord5\\3c" + (assColor("#0A3D12") || "&H123D0A&");
      else if (tpl === "magazine") ov += "\\bord3\\3c" + (assColor("#111111") || "&H111111&");
      else if (tpl === "rainbow") ov += "\\bord2\\3c" + (assColor(ac || "#FFFFFF") || "&HFFFFFF&");
      else ov += "\\bord3\\3c" + (assColor("#ffffff") || "&HFFFFFF&");
      ov += "\\c" + baseCol;
      ov += "\\fn" + firstFamily(st.fontFamily || "Noto Sans SC");
      ov += "\\fs" + Math.round(lay.fs);
      ov += "\\frz" + s.rot.toFixed(2) + "\\fscx" + Math.round(s.scale * 100) + "\\fscy" + Math.round(s.scale * 100);
      ov += "\\an5\\pos(" + Math.round(s.x) + "," + Math.round(s.y) + ")";
      if (fade) ov += "\\fade(" + fade[0] + "," + fade[1] + "," + fade[2] + "," + fade[3] + "," + fade[4] + "," + fade[5] + "," + fade[6] + ")";
      var txt = "", gi = segs.starts[i] || 0;
      function escChar(ch) { return ch.replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\N"); }
      Array.from(s.text).forEach(function (ch, ci) {
        var g = gi + ci, e = escChar(ch);
        if (hl.has(g)) {
          var run = "{\\c" + keyCol + "}";
          if (dz.keyFont) run += "{\\fn" + dz.keyFont + "}";
          run += e + "{\\c" + baseCol + "}";
          txt += run;
        } else txt += e;
      });
      L.push("Dialogue: 0, " + fmtAssTime(c.start) + ", " + fmtAssTime(c.end) + ", Default,,0,0,0,,{" + ov + "}" + txt);
    });
  }

  // ---------- 字幕/大字报导出：drawtext 实现 ----------
  // 重要：本构建 ffmpeg-core 的 libass（subtitles 滤镜）无任何字体提供器，完全无法渲染文字；
  // 而 drawtext 经 libfreetype 用 fontfile= 直接加载静态 TTF 可正常渲染（已用 ffmpeg-core 验证）。
  // 故字幕导出改为 drawtext 链，保留：字体/颜色/字号/加粗(静态粗体文件)/描边/阴影/背景框/对齐/位置/淡入淡出/滑动/缩放入场/大字报分段+重点色。
  // 限制（已知）：不支持文本旋转（大字报旋转在导出中丢失）；fontfile 模式下斜体不生效。
  function dazibaoVisual(dz) {
    var tpl = dz.template || "A", ac = dz.accent || "";
    var v = { outline: 3, outlineColor: "0x000000", box: false, boxColor: "0x000000", boxBorder: 0, shadow: 0, shadowColor: "0x000000" };
    if (tpl === "A") { v.outline = 3; v.outlineColor = "0x000000"; }
    else if (tpl === "B") { v.box = true; v.boxColor = hexTo0x("#E60012") || "0xE60012"; v.boxBorder = 12; v.outline = 0; }
    else if (tpl === "C") { v.outline = 4; v.outlineColor = hexTo0x("#00C2FF") || "0x00C2FF"; v.shadow = 16; v.shadowColor = hexTo0x("#00C2FF") || "0x00C2FF"; }
    else if (tpl === "D") { v.outline = 3; v.outlineColor = "0xFFFFFF"; }
    else if (tpl === "neon") { v.outline = 1; v.outlineColor = hexTo0x("#06343a") || "0x06343a"; }
    else if (tpl === "gold") { v.outline = 2; v.outlineColor = hexTo0x("#5A3A00") || "0x5A3A00"; }
    else if (tpl === "block") { v.outline = 4; v.outlineColor = "0x111111"; }
    else if (tpl === "marker") { v.outline = 5; v.outlineColor = hexTo0x("#0A3D12") || "0x0A3D12"; }
    else if (tpl === "magazine") { v.outline = 3; v.outlineColor = "0x111111"; }
    else if (tpl === "rainbow") { v.outline = 2; v.outlineColor = hexTo0x(ac || "#FFFFFF") || "0xFFFFFF"; }
    else { v.outline = 3; v.outlineColor = "0xFFFFFF"; }
    return v;
  }
  function dazibaoBaseColor(dz) {
    var tpl = dz.template || "A", ac = dz.accent || "";
    if (tpl === "D") return "#15203a";
    if (tpl === "neon") return ac || "#00F0FF";
    if (tpl === "gold") return ac || "#FFC23C";
    if (tpl === "block") return "#ffffff";
    if (tpl === "marker") return ac || "#39FF14";
    if (tpl === "magazine") return "#111111";
    if (tpl === "rainbow") return ac || "#FFFFFF";
    return "#ffffff";
  }
  // 单条 drawtext 滤镜串
  function drawtextOne(o) {
    var f = [];
    f.push("text='" + String(o.text == null ? "" : o.text).replace(/'/g, "'\\''").replace(/\r?\n/g, " ") + "'");
    f.push("fontfile=" + o.fontfile);
    f.push("fontcolor=" + o.fontcolor);
    var fsExpr = "" + o.fontsize;
    if (o.scaleIn && o.din > 0) fsExpr = "'if(lt(t," + o.START + "+" + o.din + "), " + o.fontsize + "*(0.35+0.65*(t-" + o.START + ")/" + o.din + "), " + o.fontsize + ")'";
    f.push("fontsize=" + fsExpr);
    var xBase, yBase;
    if (o.anchor === "left") { xBase = "" + o.x; yBase = "(" + o.y + ")-text_h/2"; }
    else if (o.anchor === "right") { xBase = "(" + o.x + ")-text_w"; yBase = "(" + o.y + ")-text_h/2"; }
    else { xBase = "(" + o.x + ")-text_w/2"; yBase = "(" + o.y + ")-text_h/2"; }
    if (o.slideDir === "up") {
      if (o.slideIn && o.slideOut) yBase = "'if(lt(t," + o.START + "+" + o.din + "), (" + yBase + ")+24*(1-(t-" + o.START + ")/" + o.din + "), if(lt(t," + (o.END - o.dout) + "), " + yBase + ", (" + yBase + ")+24*((t-(" + (o.END - o.dout) + "))/" + o.dout + ")))'";
      else if (o.slideIn) yBase = "'if(lt(t," + o.START + "+" + o.din + "), (" + yBase + ")+24*(1-(t-" + o.START + ")/" + o.din + "), " + yBase + ")'";
      else if (o.slideOut) yBase = "'if(lt(t," + (o.END - o.dout) + "), " + yBase + ", (" + yBase + ")+24*((t-(" + (o.END - o.dout) + "))/" + o.dout + "))'";
    } else if (o.slideDir === "left") {
      if (o.slideIn && o.slideOut) xBase = "'if(lt(t," + o.START + "+" + o.din + "), (" + xBase + ")+40*(1-(t-" + o.START + ")/" + o.din + "), if(lt(t," + (o.END - o.dout) + "), " + xBase + ", (" + xBase + ")+40*((t-(" + (o.END - o.dout) + "))/" + o.dout + ")))'";
      else if (o.slideIn) xBase = "'if(lt(t," + o.START + "+" + o.din + "), (" + xBase + ")+40*(1-(t-" + o.START + ")/" + o.din + "), " + xBase + ")'";
      else if (o.slideOut) xBase = "'if(lt(t," + (o.END - o.dout) + "), " + xBase + ", (" + xBase + ")+40*((t-(" + (o.END - o.dout) + "))/" + o.dout + "))'";
    }
    f.push("x=" + xBase);
    f.push("y=" + yBase);
    if (o.outline > 0) { f.push("borderw=" + (o.outline * 0.5)); f.push("bordercolor=" + o.outlineColor); }
    if (o.shadow > 0) { f.push("shadowx=" + (o.shadow * 0.5)); f.push("shadowy=" + (o.shadow * 0.5)); f.push("shadowcolor=" + o.shadowColor); }
    if (o.box) { f.push("box=1"); f.push("boxcolor=" + o.boxColor); f.push("boxborderw=" + o.boxBorder); }
    f.push("enable='between(t," + o.START + "," + o.END + ")'");
    if (o.useFade) {
      var up = o.din > 0 ? "min(1,max(0,(t-" + o.START + ")/" + o.din + "))" : "1";
      var down = o.dout > 0 ? "min(1,max(0,((" + o.END + ")-t)/" + o.dout + "))" : "1";
      f.push("alpha='min(" + up + "," + down + ")'");
    }
    return "drawtext=" + f.join(":");
  }
  // 生成整段字幕的 drawtext 滤镜链（逗号分隔，接在 [vcat] 之后）
  function buildDrawText(S, W, H) {
    var parts = [];
    (S.tracks.subtitle || []).forEach(function (c) {
      var st = c.style || {}, dz = st.dazibao;
      // 动态流（逐句跳出+上顶+收敛到侧边残影）由 buildFlowDazibao 单独产出纯 drawtext 链，
      // 不计入普通静态 drawtext 链，避免双重渲染。
      if (dz && dz.enabled && dz.flow && dz.flow.enabled) return;
      var START = c.start, END = c.end;
      if (dz && dz.enabled) {
        var seed = (((dz.seed || 0) ^ hashStr(c.id || "")) >>> 0);
        var segs = dazibaoSegments(c.text, dz);
        var lay = dazibaoLayout(segs.parts, dz.randomStrength, W, H, seed);
        var hl = highlightSet(c.text, dz.keyText);
        var base0x = hexTo0x(dazibaoBaseColor(dz)) || "0xFFFFFF";
        var key0x = hexTo0x(dz.keyColor || "#FFD23F") || "0xFFFF00";
        var vis = dazibaoVisual(dz);
        // 大字报恒为粗体（预览 renderDazibao 硬编码 font-weight:800），故导出固定取加粗字体文件，
        // 不再跟随普通样式的 st.bold —— 该复选框在大字报模式下已从面板隐藏。
        var fb = "font_" + fontFileFor(st.fontFamily, true);
        var fs = Math.round(lay.fs);
        var din = (c.effectIn && c.effectIn !== "none") ? (c.effectInDur || 0.5) : 0;
        var dout = (c.effectOut && c.effectOut !== "none") ? (c.effectOutDur || 0.5) : 0;
        var useFade = (c.effectIn === "fade" || c.effectOut === "fade");
        lay.segs.forEach(function (s, i) {
          var gi = segs.starts[i] || 0;
          var hasKey = hl.size > 0 && Array.from(s.text).some(function (ch, ci) { return hl.has(gi + ci); });
          parts.push(drawtextOne({
            text: s.text, fontfile: fb, fontcolor: hasKey ? key0x : base0x, fontsize: fs,
            x: Math.round(s.x), y: Math.round(s.y), anchor: "center",
            outline: vis.outline, outlineColor: vis.outlineColor, shadow: vis.shadow || 0, shadowColor: vis.shadowColor || "0x000000",
            box: vis.box, boxColor: vis.boxColor, boxBorder: vis.boxBorder,
            START: START, END: END, din: din, dout: dout, useFade: useFade
          }));
        });
        return;
      }
      var fb2 = "font_" + fontFileFor(st.fontFamily, st.bold);
      var fc = st.color ? (hexTo0x(st.color) || "0xFFFFFF") : "0xFFFFFF";
      var fs2 = Math.max(8, Math.round((st.font || 0.045) * H));
      var cx = Math.round((st.x != null ? st.x : 0.5) * W);
      var cy = Math.round((st.y != null ? st.y : 0.82) * H);
      var align = st.align || "center";
      var ow = (st.outline != null) ? st.outline : 2;
      var oc = hexTo0x(st.outlineColor || "#000000") || "0x000000";
      var sw = (st.shadow != null) ? st.shadow : 0;
      var sc = hexTo0x(st.shadowColor || "#000000") || "0x000000";
      var boxOn = !!(st.background && st.background.color);
      var boxCol = boxOn ? (hexTo0x(st.background.color) || "0x000000") : "0x000000";
      var boxB = boxOn ? (st.background.padding || 8) : 0;
      var din2 = (c.effectIn && c.effectIn !== "none") ? (c.effectInDur || 0.5) : 0;
      var dout2 = (c.effectOut && c.effectOut !== "none") ? (c.effectOutDur || 0.5) : 0;
      var useFade2 = (c.effectIn === "fade" || c.effectOut === "fade");
      var slideDir = null, slideIn = false, slideOut = false, scaleIn = false;
      if (c.effectIn === "slide-up") { slideDir = "up"; slideIn = true; }
      else if (c.effectIn === "slide-left") { slideDir = "left"; slideIn = true; }
      if (c.effectOut === "slide-up") { slideDir = "up"; slideOut = true; }
      else if (c.effectOut === "slide-left") { slideDir = "left"; slideOut = true; }
      if (c.effectIn === "scale-in") scaleIn = true;
      parts.push(drawtextOne({
        text: c.text, fontfile: fb2, fontcolor: fc, fontsize: fs2,
        x: cx, y: cy, anchor: align,
        outline: ow, outlineColor: oc, shadow: sw, shadowColor: sc,
        box: boxOn, boxColor: boxCol, boxBorder: boxB,
        START: START, END: END, din: din2, dout: dout2, useFade: useFade2,
        slideDir: slideDir, slideIn: slideIn, slideOut: slideOut, scaleIn: scaleIn
      }));
    });
    return parts.join(",");
  }

  // ---------- 大字报动态流（导出端，与预览 broadcast.js 严格一致）----------
  // 侧边残影落点常量（与预览 DZF_SIDE_INSET/DZF_SIDE_Y/DZF_SIDE_SCALE 完全一致）
  var FLOW_SIDE_INSET = 0.13, FLOW_SIDE_Y = 0.6, FLOW_SIDE_SCALE = 0.72;
  // 字号参考字数：动态流中某句字数 ≈ REF 时取基准字号；字越少→越大，字越多→越小（开方缓和）
  var FLOW_REF_CHARS = 7;
  // 导出相对预览窗的缩放系数：预览按「显示窗尺寸(SW/SH)」算字号，导出按「工程尺寸(1080×1920)」算，
  // 二者占画面比例一致，但成片在播放器里通常被放大显示，故导出侧统一乘以该系数把字号/行距调小，
  // 使成片观感≈预览窗里看到的大小。=1 表示与预览同比例；<1 表示更小（贴近小预览窗）。可按实际观看比例微调。
  // 用户要求：导出视频里字体/行距/边距相对画面的比例必须与预览窗完全一致。
  // 预览和导出本来使用同一套比例公式（fs ∝ 画面高），故比例一致系数应为 1.0。
  var FLOW_EXPORT_FONT_SCALE = 1.0;
  // libass 字体度量补偿（2026-09-04 实测）：同一个 \fs 数值，libass（serve.py 同款 ffmpeg）渲染出的
  // CJK 墨迹只有浏览器 CSS 的约 0.65 倍——对照实验 ink/fs：libass≈0.650，浏览器/FreeType≈0.94，
  // 且与字号大小、粗细无关（fs=100/137/194 结果相同），是整体均匀缩小（高度 0.65、字宽/字距 0.68）。
  // 因此 ASS 导出路径的字号必须乘 0.94/0.65≈1.45，成片占画面比例才能与预览完全一致。
  // ⚠️ 只用于 ASS 路径（assFlowClip/assDazibaoStatic）；wasm drawtext 回退路径是真实 FreeType 字号，不能乘。
  var LIBASS_METRIC_COMP = 1.45;
  // 大字报描边比例基准：预览模板 A 的 webkitTextStroke 是固定 3px（不随窗口缩放），
  // 按典型预览窗高度 540 折算 = 画面高的 0.556%；导出 ASS 居中描边折半后即 bord ≈ H/540*3*0.5。
  var DZ_REF_PREVIEW_H = 540;
  function defaultDazibaoFlow() { return { enabled: false, rotDur: 0.45, baseY: 0.72, lineGap: 1.42, fontScale: 1 }; }
  function flowCfgExport(dz) {
    var f = (dz && dz.flow) || {}, d = defaultDazibaoFlow();
    return {
      enabled: !!f.enabled,
      rotDur: f.rotDur != null ? +f.rotDur : d.rotDur,
      baseY: f.baseY != null ? +f.baseY : d.baseY,
      lineGap: f.lineGap != null ? +f.lineGap : d.lineGap,
      fontScale: f.fontScale != null ? +f.fontScale : d.fontScale
    };
  }
  function isFlowClipExport(c) {
    var dz = c && c.style && c.style.dazibao;
    return !!(dz && dz.enabled && dz.flow && dz.flow.enabled);
  }
  function dazibaoFlowClipsExport(St) {
    return ((St && St.tracks && St.tracks.subtitle) || []).filter(isFlowClipExport)
      .slice().sort(function (a, b) { return a.start - b.start; });
  }
  // 单批次时间轴+几何方案（与预览 dazibaoFlowPlan 逐项一致）
  function dazibaoFlowPlanExport(c, dz, bi, W, H) {
    var cfg = flowCfgExport(dz);
    var seg = dazibaoSegments(c.text, dz);
    var n = Math.max(1, seg.parts.length);
    var D = Math.max(0.3, c.end - c.start);
    var rotDur = Math.max(0.15, Math.min(cfg.rotDur, D * 0.4));
    var bodyDur = D - rotDur;
    var slot = bodyDur / n;
    var pushDur = Math.max(0.08, Math.min(0.3, slot * 0.6));
    var fs = Math.max(8, Math.round(H * 0.066 * cfg.fontScale * FLOW_EXPORT_FONT_SCALE)); // 7 字参考字号（×导出缩放系数，使成片观感≈预览窗）
    // 逐句字号：字越少越大（开方缓和），夹在 [0.5fs, 2fs]
    var segFs = seg.parts.map(function (p) {
      var L = Array.from(p).length;
      var raw = fs * Math.sqrt(FLOW_REF_CHARS / Math.max(1, L));
      return Math.max(Math.round(fs * 0.5), Math.min(Math.round(fs * 2.0), Math.round(raw)));
    });
    var fsMax = segFs.reduce(function (a, b) { return Math.max(a, b); }, fs);
    var lineH = fsMax * cfg.lineGap;
    var dir = (bi % 2 === 0) ? -1 : 1;
    var times = [];
    for (var i = 0; i < n; i++) times.push(c.start + i * slot);
    return {
      n: n, parts: seg.parts, starts: seg.starts,
      fs: fs, segFs: segFs, fsMax: fsMax, lineH: lineH, baseY: H * cfg.baseY, cx: W / 2,
      slot: slot, pushDur: pushDur, rise: lineH * 0.9,
      rotDur: rotDur, rotStart: c.start + bodyDur, rotEnd: c.start + D,
      times: times, dir: dir,
      sideX: dir < 0 ? W * FLOW_SIDE_INSET : W * (1 - FLOW_SIDE_INSET),
      sideY: H * FLOW_SIDE_Y, sideScale: FLOW_SIDE_SCALE
    };
  }
  // ---- 动态流逐帧采样（与预览 renderFlowBatch 严格同公式，消除线性近似带来的飘忽/不均匀）----
  function clampJS(v, a, b) { return v < a ? a : (v > b ? b : v); }
  function flowEaseJS(e) { e = clampJS(e, 0, 1); return e * e * (3 - 2 * e); }
  function flowBounceJS(e) { e = clampJS(e, 0, 1); return e < 0.6 ? (0.6 + 0.8 * e) : (1.08 - 0.2 * (e - 0.6)); }
  function assAlphaHex(op) { var v = Math.max(0, Math.min(255, Math.round(op))); var h = v.toString(16).toUpperCase(); return h.length < 2 ? ("0" + h) : h; }
  // 预览 renderFlowBatch 的精确逐帧采样：返回某句 i 在时刻 t 的屏幕中心/缩放/旋转/透明度。
  // 约定：x/y 屏幕中心(px)；scale 字形缩放(1=原大)；rot 为 CSS 顺时针角度(度)；
  //       alpha 透明度 0..255（ASS 约定：0=不透明，255=透明）。
  function flowSample(P, i, t) {
    var n = P.n, cx = P.cx, baseY = P.baseY, lineH = P.lineH, sideX = P.sideX, sideY = P.sideY,
        sideScale = P.sideScale, dir = P.dir, rotStart = P.rotStart, rotDur = P.rotDur, pushDur = P.pushDur, rise = P.rise;
    var d_j = (n - 1 - i) * lineH;
    var e = clampJS((t - P.times[i]) / pushDur, 0, 1);
    var x = cx, y = baseY + (1 - e) * rise, scale = flowBounceJS(e), rot = 0, alpha = 0;
    // 逐句上顶（staircase：仅当后续句登场时抬升，预览 flowLift）
    var lift = 0;
    for (var k = i + 1; k < n; k++) lift += clampJS((t - P.times[k]) / pushDur, 0, 1);
    y = baseY - lineH * lift + (1 - e) * rise;
    if (t >= rotStart) {
      var E = flowEaseJS(clampJS((t - rotStart) / rotDur, 0, 1));   // 缓动（smoothstep），与预览一致
      var th = dir * 90 * E;                                        // CSS 顺时针角度
      var thRad = th * Math.PI / 180;
      var s = 1 - (1 - sideScale) * E;
      // 整组绕枢轴(cx,baseY)刚性变换：rot(pivot→anchor) + 平移到侧边 + 缩放
      x = cx + s * d_j * Math.sin(thRad) + (sideX - cx) * E;
      y = baseY - s * d_j * Math.cos(thRad) + (sideY - baseY) * E;
      rot = th; scale = s;
      if (i === n - 1) alpha = 0;                                  // 末句收敛后保持不透明（残影逻辑接管 50%）
      else alpha = clampJS(E * 1.6, 0, 1) * 255;                    // 非末句随收敛淡出
    }
    return { x: x, y: y, scale: scale, rot: rot, alpha: alpha };
  }
  function flowEaseExpr(Eexpr) { return "(" + Eexpr + "*" + Eexpr + "*(3-2*(" + Eexpr + ")))"; }
  // 单条动态流 drawtext（x/y/fontsize/alpha 均为时间表达式，与预览逐帧对应）
  function drawtextFlow(o) {
    var f = [];
    var t = String(o.text == null ? "" : o.text).replace(/'/g, "'\\''").replace(/:/g, "\\:").replace(/\r?\n/g, " ");
    f.push("text='" + t + "'");
    f.push("fontfile=" + o.fontfile);
    f.push("fontcolor=" + o.fontcolor);
    // 关键：x/y/fontsize 的表达式里含逗号(min/max/if 等)，必须单引号包裹，
    // 否则 drawtext 选项解析器会按逗号把表达式切坏 → "Invalid argument"。
    f.push("fontsize='" + o.fsExpr + "'");
    f.push("x='" + o.xExpr + "'");
    f.push("y='" + o.yExpr + "'");
    if (o.outline > 0) { f.push("borderw=" + (o.outline * 0.5)); f.push("bordercolor=" + o.outlineColor); }
    if (o.shadow > 0) { f.push("shadowx=" + (o.shadow * 0.5)); f.push("shadowy=" + (o.shadow * 0.5)); f.push("shadowcolor=" + o.shadowColor); }
    if (o.box) { f.push("box=1"); f.push("boxcolor=" + o.boxColor); f.push("boxborderw=" + o.boxBorder); }
    if (o.alphaExpr) f.push("alpha='" + o.alphaExpr + "'");
    f.push("enable='" + o.enableExpr + "'");
    return "drawtext=" + f.join(":");
  }
  // 产出全部动态流字幕的 drawtext 滤镜链（直接叠加在主视频上，与普通字幕同一管线）。
  // 设计约束：ffmpeg-core 为 x86_32 wasm，堆上限约 2GB；旧实现为每个字幕片段各建一条
  //   color(全屏 RGBA)→drawtext→rotate→overlay 分支，7 片段=14 条全屏分支，叠加 filter 帧池直接撑爆 wasm 堆
  //   （K=1 可导出，K>=2 即 OOM 崩溃）。故改为纯 drawtext：把「逐句弹出+上顶(lift)+收敛到侧边残影」
  //   全部用 x/y/字号/alpha 的时间表达式实现，零额外全屏缓冲，内存与普通字幕一致（ai_otc_options 已验证可导出）。
  // 与预览 renderFlowBatch/renderFlowResidual 的对应关系：
  //  - 弹出弹跳(0.6→1.08→1.0)、逐句上顶(lift)、进入时从下方坠入(rise) —— 完全一致；
  //  - 尾部整组「旋转 dir*90° 收敛到侧边」改为「平移到侧边落点 + 组缩放→sideScale + 非末句淡出」近似
  //    （drawtext 不支持文字旋转，故用平移+缩放+淡出还原「甩到侧边成残影」的观感，不旋转）；
  //  - 残留链：末句停留在侧边、50% 透明，下一批开始收敛时再淡出 —— 完全一致。
  function buildFlowDazibao(S, W, H) {
    var list = dazibaoFlowClipsExport(S);
    if (!list.length) return "";
    var parts = [];
    list.forEach(function (c, bi) {
      var dz = c.style.dazibao;
      var P = dazibaoFlowPlanExport(c, dz, bi, W, H);
      var fb = "font_" + fontFileFor(c.style.fontFamily, true);
      var base0x = hexTo0x(dazibaoBaseColor(dz)) || "0xFFFFFF";
      var key0x = hexTo0x(dz.keyColor || "#FFD23F") || "0xFFFF00";
      var vis = dazibaoVisual(dz);
      var hl = highlightSet(c.text, dz.keyText);
      var sideScale = P.sideScale;
      var rotStart = P.rotStart, rotDur = P.rotDur, rotEnd = P.rotEnd;
      var nx = list[bi + 1];
      var EnEaseStr = "0";
      var nextEnableEnd = (S.duration || 5);
      if (nx) {
        var Pn = dazibaoFlowPlanExport(nx, nx.style.dazibao, bi + 1, W, H);
        EnEaseStr = flowEaseExpr("min(1,max(0,(t-" + Pn.rotStart.toFixed(4) + ")/" + Pn.rotDur.toFixed(4) + "))");
        nextEnableEnd = Pn.rotStart + Pn.rotDur;
      }
      // 收敛进度（与预览 flowEase 一致）：E = smoothstep(clamp((t-rotStart)/rotDur,0,1))
      var EconvStr = flowEaseExpr("min(1,max(0,(t-" + rotStart.toFixed(4) + ")/" + rotDur.toFixed(4) + "))");
      var sideXO = (P.sideX - W / 2).toFixed(3);
      var sideYO = (P.sideY - P.baseY).toFixed(3);
      for (var j = 0; j < P.n; j++) {
        var gi = P.starts[j] || 0, txt = P.parts[j];
        var hasKey = hl.size > 0 && Array.from(txt).some(function (ch, ci) { return hl.has(gi + ci); });
        var col = hasKey ? key0x : base0x;
        var Tj = P.times[j];
        var eStr = "min(1,max(0,(t-" + Tj.toFixed(4) + ")/" + P.pushDur.toFixed(4) + "))";
        // 弹跳缩放（与预览 flowBounce 一致）：0.6→1.08→1.0
        var bounce = "if(lt(" + eStr + ",0.6),0.6+0.8*(" + eStr + "),1.08-0.2*((" + eStr + ")-0.6))";
        // 后续已出现句数（上顶量）
        var liftStr = "0";
        for (var i = j + 1; i < P.n; i++) liftStr += "+min(1,max(0,(t-" + P.times[i].toFixed(4) + ")/" + P.pushDur.toFixed(4) + "))";
        var isLast = (j === P.n - 1);
        // Ec：末句在收敛后恒停留在侧边(Ec=1)；非末句用平滑收敛(收敛结束后回到 0，但其 enable 已截止)
        var EcStr = isLast ? ("if(lt(t," + rotStart.toFixed(4) + "),0,1)") : EconvStr;
        // 组缩放 1→sideScale（与预览收敛一致）
        var Sstr = "(1-" + (1 - sideScale).toFixed(4) + "*(" + EcStr + "))";
        var fsExpr = "(" + P.segFs[j] + ")*(" + bounce + ")*" + Sstr;
        // x：居中 + 收敛时平移到侧边落点；y：baseY - 上顶量*S - 坠入量 + 收敛时平移到侧边
        var xExpr = "(" + (W / 2) + ")-text_w/2+(" + sideXO + ")*(" + EcStr + ")";
        var yExpr = "(" + P.baseY + ")-(" + P.lineH + ")*(" + liftStr + ")*" + Sstr + "-text_h/2+(1-(" + eStr + "))*(" + P.rise + ")*" + Sstr + "+(" + sideYO + ")*(" + EcStr + ")";
        if (isLast) {
          // 末句：自身生命周期内 alpha=1；收敛后停留在侧边、50% 透明，下一批收敛时再淡出
          var alphaExpr = "if(lt(t," + rotStart.toFixed(4) + "),1,0.5*min(1,max(0,1-1.25*(" + EnEaseStr + "))))";
          var enableExpr = "between(t," + Tj.toFixed(4) + "," + nextEnableEnd.toFixed(4) + ")";
          parts.push(drawtextFlow({ text: txt, fontfile: fb, fontcolor: col, xExpr: xExpr, yExpr: yExpr, fsExpr: fsExpr, alphaExpr: alphaExpr, enableExpr: enableExpr, outline: vis.outline, outlineColor: vis.outlineColor, box: vis.box, boxColor: vis.boxColor, boxBorder: vis.boxBorder, shadow: vis.shadow || 0, shadowColor: vis.shadowColor || "0x000000" }));
        } else {
          // 非末句：自身出现→收敛结束可见；收敛过程中整组平移到侧边并淡出(1-1.6E)
          var alphaExpr2 = "min(1,max(0,1-1.6*(" + EconvStr + ")))";
          var enableExpr2 = "between(t," + Tj.toFixed(4) + "," + rotEnd.toFixed(4) + ")";
          parts.push(drawtextFlow({ text: txt, fontfile: fb, fontcolor: col, xExpr: xExpr, yExpr: yExpr, fsExpr: fsExpr, alphaExpr: alphaExpr2, enableExpr: enableExpr2, outline: vis.outline, outlineColor: vis.outlineColor, box: vis.box, boxColor: vis.boxColor, boxBorder: vis.boxBorder, shadow: vis.shadow || 0, shadowColor: vis.shadowColor || "0x000000" }));
        }
      }
    });
    return parts.join(",");
  }

  // 运镜参数（与预览 broadcast.js 严格一致，保证所见即所得）
  var PAN_SCALE = 1.12, ZOOM_MAX = 1.15;
  function _zoomPair(eff) {
    if (eff === "zoom-in") return [1, ZOOM_MAX];
    if (eff === "zoom-out") return [ZOOM_MAX, 1];
    return null;
  }
  function _panPair(eff, axis) {
    if (!eff || eff === "none") return null;
    if (axis === "y") { if (eff === "pan-up") return [0, 1]; if (eff === "pan-down") return [1, 0]; }
    else { if (eff === "pan-left") return [0, 1]; if (eff === "pan-right") return [1, 0]; }
    return null;
  }
  // 进入/退出窗口时长（秒）：与预览 camEWW 一致，运镜下各不超过 D/2，避免重叠跳变
  function camEWW(clip, D) {
    var din = Math.max(0.05, Math.min(clip.effectInDur || 0.5, D / 2));
    var dout = Math.max(0.05, Math.min(clip.effectOutDur || 0.5, D / 2));
    if (din + dout > D) dout = Math.max(0.05, D - din);
    return [din, dout];
  }
  function _camF(t, start, end, EWW_in, EWW_out, vin, vout, def) {
    function cl(x) { return x < 0 ? 0 : (x > 1 ? 1 : x); }
    var fin = cl((t - start) / EWW_in), fout = cl((end - t) / EWW_out);
    if (vin && vout) {
      if (t < start + EWW_in) return vin[0] + (vin[1] - vin[0]) * fin;
      if (t > end - EWW_out) return vout[0] + (vout[1] - vout[0]) * fout;
      return vin[1];
    }
    if (vin) return t < start + EWW_in ? vin[0] + (vin[1] - vin[0]) * fin : vin[1];
    if (vout) return t > end - EWW_out ? vout[0] + (vout[1] - vout[0]) * fout : vout[0];
    return def;
  }

  // 视频片段滤镜：静态裁剪 / 或 运镜（缩放+四向平移，保证全程覆盖视频区域）
  // withEffects=true 时，把「出现/退出」里的运镜（推进/拉远/上/下/左/右摇）烘焙进 MP4。
  function videoClipFilter(fileIndex, clip, W, H, withEffects, extraTail) {
    var ext = Math.max(0, +extraTail || 0); // 尾部延长：本段与下段之间有转场时，xfade 会提前消耗本段尾部时段的对齐量（见 buildVideoChain）
    var tx0 = clip.transform.x || 0, ty0 = clip.transform.y || 0, sc0 = clip.transform.scale || 1;
    var ein = clip.effectIn, eout = clip.effectOut;
    var hasZoom = (ein === "zoom-in" || ein === "zoom-out" || eout === "zoom-in" || eout === "zoom-out");
    var hasPan = /pan-/.test(ein || "") || /pan-/.test(eout || "");
    var cam = !!(withEffects && (hasZoom || hasPan));

    // 静态路径（无运镜）：与预览一致，裁剪窗口朝 + 方向偏移
    if (!cam) {
      var need = 1 + 2 * Math.max(Math.abs(tx0), Math.abs(ty0));
      sc0 = Math.max(sc0, need, 1);
      var Wc = Math.round(W * sc0), Hc = Math.round(H * sc0);
      // 与预览一致：bx>0 表示预览里画面右移 -> 导出裁切起始点左移（减号）
      var xoff = Math.round(Math.min(Math.max((Wc - W) / 2 - tx0 * W, 0), Math.max(0, Wc - W)));
      var yoff = Math.round(Math.min(Math.max((Hc - H) / 2 - ty0 * H, 0), Math.max(0, Hc - H)));
      var L2 = (clip.end - clip.start) + ext;
      var innerS;
      if (clip.kind === "image") {
        innerS = "scale=" + Wc + ":" + Hc + ":force_original_aspect_ratio=increase,crop=" + W + ":" + H + ":" + xoff + ":" + yoff + ",format=yuv420p,loop=loop=-1:size=32767,trim=end=" + L2.toFixed(3) + ",setpts=PTS-STARTPTS,fps=30,setsar=1,settb=AVTB";
      } else {
        // ⚠️ 本构建 ffmpeg 实测（2026-09-05）：tpad 紧跟 setpts=PTS-STARTPTS 之后会静默失效（不补帧、时长变短），
        // 故 tpad 必须放在 setpts 之前；克隆后统一 setpts 归一，并二次 trim 到精确长度 L2。
        innerS = "scale=" + Wc + ":" + Hc + ":force_original_aspect_ratio=increase,crop=" + W + ":" + H + ":" + xoff + ":" + yoff + ",trim=end=" + L2.toFixed(3) +
          (ext > 0 ? ",tpad=stop_mode=clone:stop_duration=" + ext.toFixed(3) + ",setpts=PTS-STARTPTS,trim=end=" + L2.toFixed(3) : ",setpts=PTS-STARTPTS") +
          ",fps=30,setsar=1,settb=AVTB";
      }
      return "[" + fileIndex + ":v]" + innerS + "[v" + fileIndex + "]";
    }

    // ---- 运镜路径：保证全程覆盖（与预览 applyEffect 的 center-origin 模型严格一致）----
    // 模型：画面放大 SCALE_MAX 倍 -> 随 Z(t)=基础scale×运镜基准×时间缩放 裁出 W×H 窗口并平移。
    //   crop 窗口尺寸 cw=Wsrc/Z(t)（≤Wsrc）；位置 x=Wsrc/Z(t)*((Z(t)-1)*px - bx)，px∈[0,1]（0=左/顶对齐,1=右/底对齐）。
    //   窗口恒被夹在 [0,Wsrc-cw] -> 视频区域全程被覆盖，无空洞；且 px 变化即产生真实位移（运镜可见）。
    var D = clip.end - clip.start;
    var eww = camEWW(clip, D), EWW_in = eww[0], EWW_out = eww[1], DM_out = D - EWW_out;
    var onTime = "on/30";   // zoompan 用 on(输出帧序) 替代 t，规避 crop 配置期 t 未定义而失败
    var sb = sc0, bx = tx0, by = ty0;
    var panBase = hasPan ? PAN_SCALE : 1;
    var zoomTop = hasZoom ? ZOOM_MAX : 1;
    var staticNeed = 1 + 2 * Math.max(Math.abs(bx), Math.abs(by));
    var SCALE_MAX = Math.max(sb * panBase * zoomTop, staticNeed, 1);
    var Wsrc = Math.round(W * SCALE_MAX), Hsrc = Math.round(H * SCALE_MAX);

    var enterP = "(" + onTime + ")/" + EWW_in;            // 进入进度 0->1（on=输出帧序）
    var exitP = "(" + D + "-(" + onTime + "))/" + EWW_out; // 退出进度 1->0

    // 缩放因子 Z(t)
    var inZ = _zoomPair(ein), outZRaw = _zoomPair(eout);
    var steadyZ = inZ ? inZ[1] : (outZRaw ? outZRaw[0] : 1);
    // 退出配对恒为二元组：无退出运镜时取 [稳态,稳态]，使导出表达式与预览 _cam（vout=null→保持稳态）严格一致，避免结尾回弹
    var outZEff = outZRaw ? [steadyZ, steadyZ === 1 ? ZOOM_MAX : 1] : [steadyZ, steadyZ];
    function zv(p) { return p ? (p[0] + "+(" + p[1] + "-" + p[0] + ")*(" + enterP + ")") : "1"; }
    function zvOut(p) { return p ? (p[0] === p[1] ? ("" + p[0]) : (p[0] + "+(" + p[1] + "-" + p[0] + ")*(1-(" + exitP + "))")) : "1"; }
    // 稳定态缩放 = 出现落定值（如有）否则退出起始值；进入段仅在「出现」为缩放效果时才动画，否则保持稳态（与预览 _cam 一致）
    var midZ = inZ ? inZ[1] : (outZRaw ? outZRaw[0] : 1);
    var enterZ = inZ ? zv(inZ) : ("" + midZ);
    // 简化嵌套 if：本构建 ffmpeg-core 的 zoompan 对“过多/过长嵌套 if”会静默退化为常量（不报错但无运镜）。
    //   故无缩放运镜时 zCam 直接取常量 1；无退出运镜时省掉外层 if，仅保留进入段。
    var zCam = (!inZ && !outZRaw) ? "1" :
      (outZRaw ?
        "if(lt(" + onTime + "," + EWW_in + ")," + enterZ + ",if(lt(" + onTime + "," + DM_out + ")," + midZ + "," + zvOut(outZEff) + "))" :
        (inZ ? "if(lt(" + onTime + "," + EWW_in + ")," + enterZ + "," + midZ + ")" : ("" + midZ)));
    var zFactor = sb * panBase;                       // 常数（基础scale × 运镜基准 PAN_SCALE）
    var Zexpr = zFactor + "*(" + zCam + ")";          // 完整 Z(t)=基础scale×运镜基准×时间缩放，含 panBase，与预览 Z 一致

    // 平移分数 px,py(t)
    var inXP = _panPair(ein, "x"), inYP = _panPair(ein, "y");
    var outXRaw = _panPair(eout, "x"), outYRaw = _panPair(eout, "y");
    var steadyX = inXP ? inXP[1] : (outXRaw ? outXRaw[0] : 0.5);
    var steadyY = inYP ? inYP[1] : (outYRaw ? outYRaw[0] : 0.5);
    var outXEff = outXRaw ? [steadyX, 1 - steadyX] : [steadyX, steadyX];
    var outYEff = outYRaw ? [steadyY, 1 - steadyY] : [steadyY, steadyY];
    function fracExpr(inP, outP, def) {
      var a = inP ? inP[0] : def, b = inP ? inP[1] : def;
      var oa = outP ? outP[0] : def, ob = outP ? outP[1] : def;
      // 无运镜该轴：直接常量（避免无意义的 if 包裹挤占 zoompan 表达式复杂度预算）
      if (!inP && !outP) return "" + def;
      if (inP && !outP) return "if(lt(" + onTime + "," + EWW_in + ")," + a + "+(" + b + "-" + a + ")*(" + enterP + ")," + b + ")";
      if (!inP && outP) {
        if (oa === ob) return "" + oa; // 退出段恒定 -> 常量
        return "if(lt(" + onTime + "," + DM_out + ")," + oa + "," + oa + "+(" + ob + "-" + oa + ")*(1-(" + exitP + ")))";
      }
      if (oa === ob) return "if(lt(" + onTime + "," + EWW_in + ")," + a + "+(" + b + "-" + a + ")*(" + enterP + ")," + b + ")";
      return "if(lt(" + onTime + "," + EWW_in + ")," + a + "+(" + b + "-" + a + ")*(" + enterP + "),if(lt(" + onTime + "," + DM_out + ")," + b + "," + oa + "+(" + ob + "-" + oa + ")*(1-(" + exitP + "))))";
    }
    var pxExpr = fracExpr(inXP, outXEff, 0.5);
    var pyExpr = fracExpr(inYP, outYEff, 0.5);

    // 运镜窗口左上角（Wsrc 坐标系），随 Z 与 px/py 变化。
    // 关键坑（本构建 ffmpeg-core）：
    //   ① crop 的宽/高表达式在“配置期”求值（t 未定义）→ Failed to configure input pad；
    //   ② zoompan 的 x/y 表达式里若含 min/max 包裹 → 同样 Failed to configure output pad；
    //   ③【已踩坑·致命】zoompan 的 z 若写成 Z/SCALE_MAX、x/y 写成 (zoom*SCALE_MAX)，
    //      除法+乘法会让表达式“复杂度超限”，zoompan 会【静默退化为常量】——运镜完全不动且不报错。
    // 故：z 直接用原始 Z(t)（=Zexpr，范围 [1, SCALE_MAX]，恒 ≥1 → 运镜全程无黑边）；
    //      x/y 用 zoompan 自带的 zoom 变量（=Z）直接表达，不再 /SCALE_MAX 与 *SCALE_MAX。
    // 数学上与原写法严格等价（zoom==Z 时 (Wsrc/zoom)*((zoom-1)*px-bx) == (Wsrc/(zoom*SM))*((zoom*SM-1)*px-bx)），
    // 但去掉了触发静默退化的多余算术。zoompan 内部本就把 x/y 夹在 [0, iw-cw]，窗口 cw=Wsrc/zoom≤Wsrc。
    // d：图片用 D*30（单图由 zoompan 展开为多帧，无需 loop）；视频用 1（逐帧 1:1）。
    var xCrop = "(" + Wsrc + "/(zoom))*((zoom-1)*(" + pxExpr + ")-(" + bx + "))";
    var yCrop = "(" + Hsrc + "/(zoom))*((zoom-1)*(" + pyExpr + ")-(" + by + "))";
    var zZoom = Zexpr;
    var dVal = (clip.kind === "image") ? Math.round(D * 30) : 1;
    var zoomPart = "zoompan=z='" + zZoom + "':x='" + xCrop + "':y='" + yCrop + "':s=" + W + "x" + H + ":fps=30:d=" + dVal;
    var inner;
    if (clip.kind === "image") {
      // 单图：放大后交给 zoompan 用 d=D*30 直接展开成完整片段（无需 loop，规避 loop+d=1 配置失败）
      inner = "scale=" + Wsrc + ":" + Hsrc + ":force_original_aspect_ratio=increase,trim=end=" + D.toFixed(3) + ",setpts=PTS-STARTPTS," + zoomPart + ",setsar=1,format=yuv420p,settb=AVTB";
    } else {
      inner = "scale=" + Wsrc + ":" + Hsrc + ":force_original_aspect_ratio=increase,trim=end=" + D.toFixed(3) + ",setpts=PTS-STARTPTS," + zoomPart + ",setsar=1,format=yuv420p,settb=AVTB";
    }
    return "[" + fileIndex + ":v]" + inner + "[v" + fileIndex + "]";
  }

  // ---- 视频/图片轨 → 转场链（xfade）或硬切链（concat）（2026-09-05 取代「出现/退出效果」转场方式）----
  // 转场写在当前片段（→ 下一片段）。xfade 在重叠除了 dur 秒，会消耗下一片段「头部」dur 秒
  // （其内容相对旧渲染整体提前 dur 进场），故除首段外每段素材多供给 dPrev 秒：
  //   图片 loop 天然支持；视频不足处 tpad 克隆末帧兜底。总输出时长 = Σ(end-start) = 工程时长，严格不变。
  function buildVideoChain(S, W, H, withEff, withTrans, urlMap) {
    var V = S.tracks.video || [];
    var n = V.length;
    if (!n) return { filt: "", label: "" };
    var durs = V.map(function (c) { return Math.max(0.1, c.end - c.start); });
    var ds = [];
    for (var k = 0; k < n - 1; k++) {
      var d = 0;
      if (withTrans && V[k].transition && V[k].transition.type && V[k].transition.type !== "none") {
        d = Math.max(0.1, Math.min(3, parseFloat(V[k].transition.dur) || 0.5));
        d = Math.min(d, durs[k] * 0.5, durs[k + 1] * 0.5); // 转场不超过任一侧片段时长的一半
      }
      ds.push(d);
    }
    var filt = "", labels = [];
    V.forEach(function (c, k) {
      var dPrev = k > 0 ? ds[k - 1] : 0;
      var fi = urlMap[c.src].fileIndex;
      filt += videoClipFilter(fi, c, W, H, withEff, dPrev) + ";";
      labels.push("[v" + fi + "]");
    });
    if (n === 1) { filt += labels[0] + "null[vcat];"; return { filt: filt, label: "[vcat]" }; }
    var cur = labels[0];
    var outDur = durs[0]; // 链上当前累计输出时长（= 前 k+1 段时长之和，xfade 消耗量已由尾部延长补回）
    for (var j = 0; j < n - 1; j++) {
      // 服务端导出端点把字幕烧录接在 [vcat] 上，故链尾节点必须叫 [vcat]
      var lab = (j === n - 2) ? "[vcat]" : "[x" + j + "]";
      if (ds[j] > 0) {
        var off = Math.max(0, outDur - ds[j]);
        filt += cur + labels[j + 1] + "xfade=transition=" + V[j].transition.type + ":duration=" + ds[j].toFixed(3) + ":offset=" + off.toFixed(3) + lab + ";";
      } else {
        filt += cur + labels[j + 1] + "concat=n=2:v=1:a=0" + lab + ";";
      }
      outDur += durs[j + 1];
      cur = lab;
    }
    return { filt: filt, label: cur };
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

      // 2) 字幕：转换为 drawtext 滤镜链（本构建 libass 无法渲染 ASS，改用 drawtext+静态字体）
      var hasSub = S.tracks.subtitle && S.tracks.subtitle.length > 0;
      var staticSub = "";        // 普通字幕 + 非 flow 大字报（静态 drawtext 链）
      var flowSub = "";          // 动态流字幕（纯 drawtext 链，直接叠加在主视频上，零额外全屏缓冲）
      var fontFiles = [];
      if (hasSub) {
        onStatus("准备字幕(drawtext)…");
        staticSub = buildDrawText(S, W, H);
        flowSub = buildFlowDazibao(S, W, H);
        fontFiles = collectFontFiles(S);
      }
      chain = chain.then(function () {
        if (!hasSub || (!staticSub && !flowSub)) return false;
        onStatus("写入字体(静态 TTF)…");
        // 把本工程用到的本地可商用静态字体写入 ffmpeg 虚拟文件系统，drawtext 用 fontfile= 直接加载
        return Promise.all(fontFiles.map(function (fname) {
          return fetch("/api/broadcast/font?name=" + encodeURIComponent(fname))
            .then(function (r) { if (!r.ok) throw new Error("字体缺失 " + fname); return r.arrayBuffer(); })
            .then(function (fb) { var fb2 = new Uint8Array(fb); return callCore("WRITE_FILE", { path: "font_" + fname, bytes: fb2 }, [fb2.buffer]); });
        })).then(function () { return true; }).catch(function () { return false; });
      });

      // 3) 组装 filter + args，先带字幕导出；失败再不带字幕重试
      chain = chain.then(function (fontOk) {
        function run(withSub, withTrans) {
          var audioLabels = [];
          // 视频/图片：转场链（xfade）或硬切链（concat）
          var vc = buildVideoChain(S, W, H, false, withTrans, urlMap);
          var filt = vc.filt;
          var vcat = vc.label; // 无视频片段时为 ""
          // 音频
          var aIdx = 0;
          ["audio", "voice"].forEach(function (tk) {
            S.tracks[tk].forEach(function (c) {
              var fi = urlMap[c.src].fileIndex;
              var dur = (c.end - c.start).toFixed(3);
              var startMs = Math.max(0, Math.round(c.start * 1000));
              // 基准：语音提亮、背景音乐压低，避免 amix normalize 把语音压到听不清。
              // 再叠加工程里「音量调节」面板设置的百分比（100% = 保持上述推荐平衡）。
              var vPct = (tk === "voice") ? S.voiceVolume : S.musicVolume;
              if (vPct == null || isNaN(vPct)) vPct = 100;
              vPct = Math.max(0, Math.min(200, Number(vPct)));
              var vMult = ((tk === "voice") ? 2.0 : 0.4) * (vPct / 100);
              var gain = "volume=" + vMult.toFixed(3) + ",";
              filt += "[" + fi + ":a]atrim=0:" + dur + ",asetpts=PTS-STARTPTS," + gain + "adelay=delays=" + startMs + ":all=1[a" + aIdx + "];";
              audioLabels.push("[a" + aIdx + "]");
              aIdx++;
            });
          });

          var aout = null;
          if (audioLabels.length) {
            filt += audioLabels.join("") + "amix=inputs=" + audioLabels.length + ":duration=longest:normalize=0,apad,atrim=0:" + total.toFixed(3) + ",loudnorm=I=-14:TP=-1.5:LRA=7[aout];";
            aout = "[aout]";
          }
          // ---- 基础滤镜（视频+音频）止于 [vcat]/[aout]；字幕按路径叠加 ----
          var baseFilt = filt.replace(/;$/, "");
          // wasm 回退用 drawtext 链
          var subDrawtext = "";
          if (withSub && hasSub && fontOk) {
            if (staticSub) subDrawtext += staticSub;
            if (flowSub) subDrawtext += (subDrawtext ? "," : "") + flowSub;
          }
          // 服务端用 ASS（支持文字旋转，完美还原预览动态流）
          var assContent = (withSub && hasSub) ? buildASS(S, W, H) : "";

          var wasmFilt = baseFilt + (subDrawtext ? (vcat + subDrawtext + "[vout]") : (vcat + "null[vout]"));
          var wasmArgs = [];
          order.forEach(function (url) { wasmArgs.push("-i", urlMap[url].name); });
          wasmArgs.push("-filter_complex", wasmFilt);
          wasmArgs.push("-map", "[vout]");
          if (aout) wasmArgs.push("-map", "[aout]");
          wasmArgs.push("-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p");
          if (aout) wasmArgs.push("-c:a", "aac", "-b:a", "192k"); else wasmArgs.push("-an");
          wasmArgs.push("-movflags", "+faststart", "out.mp4");

          onStatus((withSub && hasSub ? "合成（含字幕）" : "合成视频") + "…");
          // 优先服务端原生编码（多核 + libass ASS 烧录，快且样式与预览一致）；失败自动回退浏览器 wasm(drawtext)
          var descriptor = {
            inputs: order.map(function (u) { return { name: urlMap[u].name, url: u }; }),
            filter_complex: baseFilt,
            subtitles_ass: assContent || "",
            maps: aout ? ["[vout]", "[aout]"] : ["[vout]"],
            vcodec: ["-c:v", "libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"],
            acodec: aout ? ["-c:a", "aac", "-b:a", "192k"] : ["-an"],
            outFlags: ["-movflags", "+faststart"],
            fonts: fontFiles
          };
          return exportViaServer(descriptor).catch(function (serverErr) {
            console.warn("[export] 服务端编码不可用，回退 wasm:", serverErr);
            onStatus("服务端编码不可用，回退浏览器编码…");
            return callExec(wasmArgs, onStatus).then(function (res) {
              pendingProgress = null;
              if (res.ret !== 0) throw new Error("retry");
              return callCore("READ_FILE", { path: "out.mp4" });
            });
          });
        }

        // 三级回退：字幕+转场 -> 仅字幕（硬切） -> 纯净（保证导出永不整体失败）
        function tryExport(tier) {
          if (tier > 2) return Promise.reject(new Error("导出失败"));
          var ws = (tier === 0 || tier === 1) ? (hasSub && fontOk) : false;
          var wt = (tier === 0); // 转场（xfade）只在第一级尝试；滤镜不可用时回退硬切
          return run(ws, wt).catch(function (e) {
            if (tier === 0) { onStatus("转场/字幕滤镜失败，回退硬切画面…"); return tryExport(1); }
            if (tier === 1) { onStatus("含字幕导出失败，重试不含字幕…"); return tryExport(2); }
            return Promise.reject(e);
          });
        }
        return tryExport(0);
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
          fontFiles.forEach(function (fn) { try { callCore("DELETE_FILE", { path: "font_" + fn }); } catch (_) {} });
          try { callCore("DELETE_FILE", { path: "out.mp4" }); } catch (_) {}
          setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
        }
      });
      return chain;
    }).catch(function (e) {
      if (cb.onError) cb.onError(e); else throw e;
    });
  }

  // 服务端原生编码（多核 ffmpeg，速度快）：把已构造好的 filter 图 + 输入列表发给 serve.py，
  // 由它调本地 ffmpeg 编码并把 MP4 流回。失败由调用方回退到浏览器 wasm。
  function exportViaServer(desc) {
    return fetch("/api/broadcast/export", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(desc)
    }).then(function (r) {
      if (!r.ok) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          var msg = j.error || ("服务端导出失败(" + r.status + ")");
          if (j.detail) msg += " | " + j.detail;
          throw new Error(msg);
        });
      }
      return r.arrayBuffer();
    }).then(function (buf) { return new Uint8Array(buf); });
  }

  // ---------- 字幕导出：ASS（仅服务端 libass 路径使用，支持文字旋转 \frz，完美还原预览动态流）----------
  // 服务端原生 ffmpeg 带 libass + fontconfig，可用 subtitles 滤镜烧录 ASS，文字可旋转、字体按 family 匹配（含 faux-bold），
  // 因此动态流「整组旋转 90° 甩到侧边」等招牌动效能 1:1 还原。浏览器 wasm 路径无 libass，仍走 drawtext（见 buildDrawText）。
  function toAssColor(s) {
    if (!s) return "&HFFFFFF&";
    var m;
    if (typeof s === "string" && s[0] === "#") { m = s.match(/#([0-9a-f]{6})/i); if (m) { var r = m[1].slice(0, 2), g = m[1].slice(2, 4), b = m[1].slice(4, 6); return "&H" + b + g + r + "&"; } }
    m = ("" + s).match(/0x([0-9a-f]{6})/i); if (m) { var r2 = m[1].slice(0, 2), g2 = m[1].slice(2, 4), b2 = m[1].slice(4, 6); return "&H" + b2 + g2 + r2 + "&"; }
    return "&HFFFFFF&";
  }
  function assTime(sec) {
    // 入参是「秒」，ASS 时间格式为 H:MM:SS.CC（CC=百分秒）。
    // 正确做法：先乘 100 得到总百分秒，再拆出 百分秒/秒/分/时。
    var cs = Math.max(0, Math.round(sec * 100));      // 总百分秒
    var cc = cs % 100;
    var rest = (cs - cc) / 100;                        // 总秒数
    var s = rest % 60;
    var m = Math.floor(rest / 60) % 60;
    var h = Math.floor(rest / 3600);
    function p(n, w) { var x = "" + n; while (x.length < w) x = "0" + x; return x; }
    return p(h, 1) + ":" + p(m, 2) + ":" + p(s, 2) + "." + p(cc, 2);
  }
  function escAss(t) {
    return String(t == null ? "" : t).replace(/\\/g, "\\\\").replace(/\{/g, "\\{").replace(/\}/g, "\\}").replace(/\r?\n/g, "\\N");
  }
  // 把文本按重点词高亮着色：重点字符包 {\c&Hkey&}…{\c&Hbase&}
  function colorize(text, baseAss, keyAss, hl, gi) {
    var chars = Array.from(text || ""), out = "";
    for (var i = 0; i < chars.length; i++) {
      var g = gi + i;
      if (hl.has(g)) out += "{\\c" + keyAss + "}" + escAss(chars[i]) + "{\\c" + baseAss + "}";
      else out += escAss(chars[i]);
    }
    return out;
  }
  // 模板 -> ASS 描边/阴影（近似预览 CSS 模板；B 用粗红描边近似红底框）
  function templateAssTags(dz) {
    var tpl = dz.template || "A", ac = dz.accent || "";
    var v = { bord: 3, bordColor: "&H000000&", shad: 0, shadColor: "&H000000&" };
    if (tpl === "A") { v.bord = 3; v.bordColor = "&H0C0C14&"; v.shad = 6; v.shadColor = "&H000000&"; }
    else if (tpl === "B") { v.bord = 12; v.bordColor = toAssColor("#E60012"); }
    else if (tpl === "C") { v.bord = 4; v.bordColor = toAssColor("#00C2FF"); v.shad = 16; v.shadColor = toAssColor("#00C2FF"); }
    else if (tpl === "D") { v.bord = 3; v.bordColor = toAssColor("#15203a"); }
    else if (tpl === "neon") { v.bord = 1; v.bordColor = toAssColor("#06343a"); v.shad = 3; v.shadColor = toAssColor(ac || "#00F0FF"); }
    else if (tpl === "gold") { v.bord = 2; v.bordColor = toAssColor("#5A3A00"); v.shad = 2; v.shadColor = toAssColor("#5A3A00"); }
    else if (tpl === "block") { v.bord = 4; v.bordColor = toAssColor("#111111"); }
    else if (tpl === "marker") { v.bord = 5; v.bordColor = toAssColor("#0A3D12"); }
    else if (tpl === "magazine") { v.bord = 3; v.bordColor = toAssColor("#111111"); }
    else if (tpl === "rainbow") { v.bord = 2; v.bordColor = toAssColor(ac || "#FFFFFF"); }
    return v;
  }
  function baseSubTags(fam, fs, col, bordW, bordC, shadW, shadC, bold) {
    // CSS webkitTextStroke 是居中描边；ASS \bord 是向外描边。同样数值 ASS 视觉上粗一倍，
    // 因此把 CSS 描边宽度折半，让导出观感与预览一致。
    // CSS text-shadow 多为高斯模糊且无/小偏移；ASS \shad 是硬边偏移阴影，无模糊，
    // 同样的偏移值会显得很粗，因此用更小的系数（最大 0.8）近似软阴影观感。
    var bordOut = bordW > 0 ? (Math.round(bordW * 0.5 * 10) / 10) : 0;
    var shadOut = shadW > 0 ? Math.min(0.8, Math.round(shadW * 0.15 * 10) / 10) : 0;
    var t = "\\fn" + fam + "\\fs" + fs + "\\c" + col + "\\b" + (bold ? 1 : 0) + "\\bord" + bordOut + "\\3c" + bordC;
    if (shadOut > 0) t += "\\shad" + shadOut + "\\4c" + shadC;
    return t;
  }
  function assNormal(c, st, W, H) {
    var fam = firstFamily(st.fontFamily) || "Noto Sans SC";
    var baseCol = toAssColor(st.color || "#ffffff");
    var fs = Math.max(8, Math.round((st.font || 0.045) * H));
    var cx = Math.round((st.x != null ? st.x : 0.5) * W);
    var cy = Math.round((st.y != null ? st.y : 0.82) * H);
    var ow = (st.outline != null) ? st.outline : 2;
    var oc = toAssColor(st.outlineColor || "#000000");
    var sw = (st.shadow != null) ? st.shadow : 0;
    var sc = toAssColor(st.shadowColor || "#000000");
    // CSS webkitTextStroke 居中，ASS \bord 向外；同样数值 ASS 视觉上粗一倍，故折半。
    // CSS text-shadow 多为模糊光晕，ASS \shad 是硬偏移，用更小系数（最大 0.8）避免看起来像粗黑边。
    var owAss = ow > 0 ? (Math.round(ow * 0.5 * 10) / 10) : 0;
    var swAss = sw > 0 ? Math.min(0.8, Math.round(sw * 0.15 * 10) / 10) : 0;
    var scalePct = Math.round((st.scale || 1) * 100);
    var din = (c.effectIn && c.effectIn !== "none") ? (c.effectInDur || 0.5) : 0;
    var dout = (c.effectOut && c.effectOut !== "none") ? (c.effectOutDur || 0.5) : 0;
    var tags = "\\an5\\pos(" + cx + "," + cy + ")\\fn" + fam + "\\fs" + fs + "\\c" + baseCol + "\\b" + (st.bold ? 1 : 0) + "\\bord" + owAss + "\\3c" + oc;
    if (swAss > 0) tags += "\\shad" + swAss + "\\4c" + sc;
    var scaleBase = scalePct, scaleAnim = "";
    if (c.effectIn === "scale-in") { scaleBase = Math.round(scalePct * 0.85); scaleAnim = "\\t(0," + Math.round(din * 1000) + ",\\fscx" + scalePct + "\\fscy" + scalePct + ")"; }
    tags += "\\fscx" + scaleBase + "\\fscy" + scaleBase;
    if (c.effectIn === "fade") tags += "\\fad(" + Math.round(din * 1000) + ",0)";
    else if (c.effectIn === "slide-up") tags += "\\move(" + cx + "," + (cy + 24) + "," + cx + "," + cy + ",0," + Math.round(din * 1000) + ")";
    else if (c.effectIn === "slide-left") tags += "\\move(" + (cx + 40) + "," + cy + "," + cx + "," + cy + ",0," + Math.round(din * 1000) + ")";
    if (c.effectOut === "fade") tags += "\\fad(0," + Math.round(dout * 1000) + ")";
    else if (c.effectOut === "slide-up") tags += "\\move(" + cx + "," + cy + "," + cx + "," + (cy + 24) + "," + Math.round((c.end - dout) * 1000) + "," + Math.round(c.end * 1000) + ")";
    else if (c.effectOut === "slide-left") tags += "\\move(" + cx + "," + cy + "," + (cx + 40) + "," + cy + "," + Math.round((c.end - dout) * 1000) + "," + Math.round(c.end * 1000) + ")";
    tags += scaleAnim;
    return [{ start: c.start, end: c.end, tags: tags, text: escAss(c.text || "") }];
  }
  function assDazibaoStatic(c, dz, W, H) {
    var seg = dazibaoSegments(c.text, dz);
    var seed = ((dz.seed || 0) ^ hashStr(c.id || "")) >>> 0;
    var lay = dazibaoLayout(seg.parts, dz.randomStrength, W, H, seed);
    var hl = highlightSet(c.text, dz.keyText);
    var fam = firstFamily(c.style && c.style.fontFamily) || "Noto Sans SC";
    var tv = templateAssTags(dz);
    var baseCol = toAssColor(dazibaoBaseColor(dz));
    var keyCol = toAssColor(dz.keyColor || "#FFD23F");
    var din = (c.effectIn && c.effectIn !== "none") ? (c.effectInDur || 0.5) : 0;
    var dout = (c.effectOut && c.effectOut !== "none") ? (c.effectOutDur || 0.5) : 0;
    var events = [];
    lay.segs.forEach(function (s, i) {
      var gi = seg.starts[i] || 0;
      var fs = Math.round(s.fs * LIBASS_METRIC_COMP); // ×libass 度量补偿（与动态流同一依据）
      var x = Math.round(s.x), y = Math.round(s.y);
      var tags = "\\an5\\pos(" + x + "," + y + ")" + baseSubTags(fam, fs, baseCol, tv.bord * H / DZ_REF_PREVIEW_H, tv.bordColor, tv.shad, tv.shadColor, true);
      if (din > 0) tags += "\\fad(" + Math.round(din * 1000) + ",0)";
      if (dout > 0) tags += "\\fad(0," + Math.round(dout * 1000) + ")";
      events.push({ start: c.start, end: c.end, tags: tags, text: colorize(s.text, baseCol, keyCol, hl, gi) });
    });
    return events;
  }
  function assFlowClip(c, dz, bi, W, H, S) {
    var flowList = dazibaoFlowClipsExport(S);
    var P = dazibaoFlowPlanExport(c, dz, bi, W, H);
    var seg = dazibaoSegments(c.text, dz);
    var n = P.n;
    var hl = highlightSet(c.text, dz.keyText);
    var fam = firstFamily(c.style && c.style.fontFamily) || "Noto Sans SC";
    var tv = templateAssTags(dz);
    var baseCol = toAssColor(dazibaoBaseColor(dz));
    var keyCol = toAssColor(dz.keyColor || "#FFD23F");
    var totalDur = (S && S.duration) ? S.duration : c.end;
    var events = [];
    var hasConv = (P.rotEnd > P.rotStart);
    // 逐句：用预览 renderFlowBatch 的精确逐帧公式在「运动拐点」采样，段内静态定位
    // —— 不再用线性 \move+\frz+\org（那会画出螺旋而非刚性弧，导致飘忽）。
    for (var i = 0; i < n; i++) {
      var part = seg.parts[i]; if (!part) continue;
      var gi = seg.starts[i] || 0;
      var fsBase = Math.round(P.segFs[i] * LIBASS_METRIC_COMP); // ×libass 度量补偿，见常量注释
      var isLast = (i === n - 1);
      var lifeEnd = isLast ? c.end : P.rotEnd;
      // 均匀细采样：把预览逐帧曲线烤成密集关键帧（25fps），段内用 \move(A→B) 在两真曲线点间
      // 线性插值 —— 整条运动即「真曲线上的密折线」，足够密即丝滑，告别旧版「静态中点 hold-and-snap」卡顿。
      var t0 = P.times[i], t1 = lifeEnd, step = 0.04;
      var raw = [];
      for (var tt = t0; tt < t1 - 1e-9; tt += step) raw.push(tt);
      raw.push(t1);
      var seen = {}, tlist = [];
      raw.forEach(function (t) { var key = Math.round(t * 1000); if (!seen[key]) { seen[key] = 1; tlist.push(t); } });
      function posOf(tr) { return { x: Math.round(tr.x), y: Math.round(tr.y), sc: Math.round(tr.scale * 100), rot: -tr.rot, al: tr.alpha }; }
      function mkEvent(ta, tb, a, b) {
        var durMs = Math.max(1, Math.round((tb - ta) * 1000));
        var tags = "\\an5" + baseSubTags(fam, fsBase, baseCol, tv.bord * H / DZ_REF_PREVIEW_H, tv.bordColor, tv.shad, tv.shadColor, true);
        tags += "\\move(" + a.x + "," + a.y + "," + b.x + "," + b.y + ",0," + durMs + ")";
        tags += "\\frz" + a.rot.toFixed(2) + "\\fscx" + a.sc + "\\fscy" + a.sc;
        tags += "\\t(0," + durMs + ",\\frz" + b.rot.toFixed(2) + "\\fscx" + b.sc + "\\fscy" + b.sc + ")";
        tags += "\\alpha&H" + assAlphaHex(a.al) + "&";
        if (Math.abs(b.al - a.al) > 0.5) tags += "\\t(0," + durMs + ",\\alpha&H" + assAlphaHex(b.al) + "&)";
        return { start: ta, end: tb, tags: tags, text: colorize(part, baseCol, keyCol, hl, gi), _p: b };
      }
      var cur = null;
      for (var s = 0; s < tlist.length - 1; s++) {
        var ta = tlist[s], tb = tlist[s + 1];
        if (!(tb > ta)) continue;
        var a = posOf(flowSample(P, i, ta)), b = posOf(flowSample(P, i, tb));
        var staticSeg = (Math.abs(a.x - b.x) < 1 && Math.abs(a.y - b.y) < 1 && Math.abs(a.rot - b.rot) < 0.3 && Math.abs(a.sc - b.sc) < 1 && Math.abs(a.al - b.al) < 1);
        // 静止段并入上一事件延长 hold（削减事件数）；运动段各自保留以保证曲线平滑
        if (cur && staticSeg && Math.abs(cur._p.x - b.x) < 1 && Math.abs(cur._p.y - b.y) < 1 && Math.abs(cur._p.rot - b.rot) < 0.3 && Math.abs(cur._p.sc - b.sc) < 1 && Math.abs(cur._p.al - b.al) < 1) {
          cur.end = tb; cur._p = b; continue;
        }
        if (cur) events.push(cur);
        cur = mkEvent(ta, tb, a, b);
      }
      if (cur) events.push(cur);
    }
    // 残影：每批次末句收敛后停在侧边(50%透明)，下一批开始收敛时淡出（与预览 renderFlowResidual 一致）。
    // ⚠️ 2026-09-05 修复：只发射本批次(bi)自己的残影！原来 for 循环把 flowList 里所有批次的残影都发一遍，
    // 而 buildASS 对每条字幕都会调用一次 assFlowClip → 同一残影事件被堆叠 N 层，
    // 50% 透明度复合成 ≈100%（1-0.5^N），导出残影比预览亮一倍（用户报"层级和透明度不一样"的根因）。
    (function () {
      var m = bi;
      if (m < 0 || m >= flowList.length) return;
      var cm = flowList[m], Pm = dazibaoFlowPlanExport(cm, cm.style.dazibao, m, W, H);
      if (!Pm.n) return;
      var nx = flowList[m + 1];
      var Pn = nx ? dazibaoFlowPlanExport(nx, nx.style.dazibao, m + 1, W, H) : null;
      var resStart = cm.end, resEnd = Pn ? Pn.rotEnd : totalDur;
      if (resEnd <= resStart) return;
      var li = Pm.n - 1;
      var lseg = dazibaoSegments(cm.text, cm.style.dazibao);
      var lp = lseg.parts[li]; if (!lp) return;
      var lgi = lseg.starts[li] || 0;
      var lfs = Math.round(Pm.segFs[li] * LIBASS_METRIC_COMP); // ×libass 度量补偿
      var dm = cm.style.dazibao;
      var lhl = highlightSet(cm.text, dm.keyText);
      var lfam = firstFamily(cm.style && cm.style.fontFamily) || "Noto Sans SC";
      var ltv = templateAssTags(dm);
      var lbase = toAssColor(dazibaoBaseColor(dm)), lkey = toAssColor(dm.keyColor || "#FFD23F");
      var sideXr = Math.round(Pm.sideX), sideYr = Math.round(Pm.sideY);
      var rotR = -Pm.dir * 90, scR = Math.round(Pm.sideScale * 100);
      var tagsR = "\\an5\\pos(" + sideXr + "," + sideYr + ")" + baseSubTags(lfam, lfs, lbase, ltv.bord * H / DZ_REF_PREVIEW_H, ltv.bordColor, ltv.shad, ltv.shadColor, true);
      tagsR += "\\frz" + rotR.toFixed(2) + "\\fscx" + scR + "\\fscy" + scR;
      if (Pn) {
        // 淡出曲线对齐预览 renderFlowResidual：hold 到下一批 rotStart，之后在 0.8*rotDur 内线性淡到 0
        // （预览 alpha=1-1.25*ease(u)，u=0.8 时归零；原 fadeMs==endMs 是零宽窗口=瞬间消失，已修）。
        var holdMs = Math.max(0, Math.round((Pn.rotStart - resStart) * 1000));
        var fadeEndMs = Math.max(holdMs, Math.round((Pn.rotStart + 0.8 * Pn.rotDur - resStart) * 1000));
        tagsR += "\\fade(127,127,255,0," + holdMs + "," + holdMs + "," + fadeEndMs + ")";
      } else {
        tagsR += "\\alpha&H7F&";
      }
      events.push({ start: resStart, end: resEnd, tags: tagsR, text: colorize(lp, lbase, lkey, lhl, lgi) });
    })();
    return events;
  }
  function composeASS(events, W, H) {
    var s = "[Script Info]\nScriptType: v4.00+\nPlayResX: " + W + "\nPlayResY: " + H + "\nWrapStyle: 2\nScaledBorderAndShadow: no\n\n";
    s += "[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\n";
    s += "Style: Default,Arial,40,&H00FFFFFF&,&H000000FF&,&H00000000&,&H00000000&,0,0,0,0,100,100,0,0,1,1,0,2,0,0,0,1\n\n";
    s += "[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n";
    events.forEach(function (ev) {
      s += "Dialogue: 0," + assTime(ev.start) + "," + assTime(ev.end) + ",Default,,0,0,0,," + "{" + ev.tags + "}" + ev.text + "\n";
    });
    return s;
  }
  function buildASS(S, W, H) {
    var events = [];
    (S.tracks.subtitle || []).forEach(function (c) {
      var st = c.style || {}, dz = st.dazibao;
      if (dz && dz.enabled && dz.flow && dz.flow.enabled) {
        var bi = dazibaoFlowClipsExport(S).indexOf(c);
        events = events.concat(assFlowClip(c, dz, bi, W, H, S));
      } else if (dz && dz.enabled) {
        events = events.concat(assDazibaoStatic(c, dz, W, H));
      } else {
        events = events.concat(assNormal(c, st, W, H));
      }
    });
    if (!events.length) return "";
    return composeASS(events, W, H);
  }

  window.BroadcastExport = { export: runExport };
})();
