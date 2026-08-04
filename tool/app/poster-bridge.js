/* =============================================================
 * poster-9x16 · 海报能力桥（无 UI，纯功能）
 * -------------------------------------------------------------
 * 由每份海报在末尾引入：<script src="/app/poster-bridge.js"></script>
 * 它读取模板已设置的 window.__poster = { el, bgImageEl, bgVideosEl,
 *   getConfig, setConfig, render }，并为其增补「工具栏能力」：
 *   - applyBg()            背景图/视频显示控制
 *   - setFontScale/setBgZoom/setPanel  实时调节 CSS 变量
 *   - setVideoFiles(files) 背景视频上传预览（顺序播放 + 1s 转场）
 *   - capturePNG()         导出 PNG（dataURL）
 *   - renderOverlay(W)     导出透明文字叠加层（MP4 用）
 *   - composeMP4(...)      本地 ffmpeg.wasm 合成 MP4
 *
 * 注意：本文件不注入任何 .controls 面板。工具栏 UI 由海报工具的
 * 外壳 poster-studio.html 加载的 studio-toolbar.js 提供，它通过
 * iframe.contentWindow.__poster 调用这里的能力。
 * 全部运行在海报自身的 document 上下文（字体/样式正确、ffmpeg 离线）。
 * ============================================================= */
(function () {
  'use strict';

  var P = window.__poster;
  if (!P) {
    console.error('[poster-9x16] window.__poster 未初始化，能力桥无法挂载。');
    return;
  }
  var htmlToImage = window.htmlToImage;
  var poster = P.el;
  var bgImageEl = P.bgImageEl;
  var bgVideos = P.bgVideosEl;
  var POSTER = P.getConfig();
  var render = P.render;

  /* ---------- 背景显示控制 ---------- */
  function applyBg() {
    if (POSTER.bgImage) {
      bgImageEl.style.backgroundImage = 'url(' + POSTER.bgImage + ')';
      bgImageEl.style.display = 'block';
      bgVideos.style.display = 'none';
    } else {
      bgImageEl.style.display = 'none';
      bgVideos.style.display = 'none';
    }
  }
  P.applyBg = applyBg;

  /* 上传背景图（dataURL 字符串，由外壳工具栏调用） */
  P.setBgImage = function (url) {
    POSTER.bgImage = url || "";
    applyBg();
  };

  /* ---------- 背景视频状态 ---------- */
  var videoEls = [];
  var videoFiles = [];
  var currentIdx = 0;
  var videoWatchdog = null;

  function stopVideos() {
    if (videoWatchdog) { clearInterval(videoWatchdog); videoWatchdog = null; }
    videoEls.forEach(function (v) { try { v.pause(); } catch (_) {} v.onended = null; });
    videoEls = [];
    bgVideos.innerHTML = '';
  }

  function bgImageElHelper() { bgImageEl.style.display = 'none'; }

  // 尽力播放某个视频：覆盖「自动播放策略拒绝」与「canplay 已提前触发」两类竞态。
  // 多层兜底：1) 直接 play；2) 若已缓冲(readyState>=3) 延迟重试；3) 监听 canplay/canplaythrough；
  //          4) 看门狗定时重试（事件万一不触发也能恢复）。
  function tryPlay(v) {
    if (!v) return;
    var p = v.play();
    if (p && p.catch) p.catch(function () {
      var retry = function () { var p2 = v.play(); if (p2 && p2.catch) p2.catch(function () {}); };
      if (v.readyState >= 3) setTimeout(retry, 30);                  // canplay 可能早已触发过
      v.addEventListener('canplay', retry, { once: true });
      v.addEventListener('canplaythrough', retry, { once: true });
    });
  }

  // 跳转到第 target 个背景视频并播放（循环）。多视频顺序播放 + 1s 淡入转场。
  function goToVideo(target) {
    if (!videoEls.length) return;
    target = ((target % videoEls.length) + videoEls.length) % videoEls.length;
    currentIdx = target;
    videoEls.forEach(function (v, i) { v.style.opacity = (i === target) ? '1' : '0'; });
    var v = videoEls[target];
    if (!v) return;
    try { v.currentTime = 0; } catch (_) {}
    tryPlay(v);
  }

  // 看门狗：后台定时确认「当前视频在播且未卡死」。
  // - 当前视频已 ended 但未切走（ended 事件被吞）→ 强制下一个；
  // - 当前视频被意外暂停（play 被自动播放策略拒绝）→ 重试播放。
  function startWatchdog() {
    if (videoWatchdog) return;
    videoWatchdog = setInterval(function () {
      if (!videoEls.length) { stopWatchdog(); return; }
      var v = videoEls[currentIdx];
      if (!v) return;
      if (v.ended) { goToVideo(currentIdx + 1); return; }
      if (v.paused) { tryPlay(v); }
    }, 500);
  }
  function stopWatchdog() {
    if (videoWatchdog) { clearInterval(videoWatchdog); videoWatchdog = null; }
  }

  function srcUrl(src) {
    // src 可为 File/Blob（内存对象，需 createObjectURL）或字符串 URL（已上传持久化地址）
    return (typeof src === 'string') ? src : URL.createObjectURL(src);
  }
  function setupVideos(sources) {
    stopVideos();
    sources.forEach(function (src, idx) {
      var v = document.createElement('video');
      // 必须在设置 src 之前把 muted 落到「属性」：部分 WebView 的自动播放闸门
      // 在元素建好时即判定 muted 状态，后设的属性会被当作非静音而拦截 play()。
      v.muted = true;
      v.defaultMuted = true;
      v.setAttribute('muted', '');
      v.loop = false; v.playsInline = true; v.setAttribute('playsinline', ''); v.preload = 'auto';
      v.src = srcUrl(src);
      v.style.opacity = idx === 0 ? '1' : '0';
      v.addEventListener('ended', function () { goToVideo(idx + 1); });
      v.addEventListener('error', function () { console.error('[poster-9x16] 背景视频 ' + idx + ' 加载失败', v.error); });
      bgVideos.appendChild(v);
      videoEls.push(v);
    });
    bgVideos.style.display = 'block';
    bgImageElHelper();
    goToVideo(0);       // 立即播放第一个
    startWatchdog();    // 兜底：保证后续视频一定会被播放出来
    armGestureFallback(); // 兜底：若 WebView 需手势才放行，用户下次交互即补播
  }

  /* 手势兜底：某些 WebView 在文件选择(change)的上下文里不把 play() 视为“用户手势”，
     导致静音自动播放也被拦。监听下一次用户交互(pointerdown/click/touch/key)，
     若当前视频仍被暂停则补一次 play()。一旦有视频真正在播即自动卸载监听。 */
  var gestureArmed = false;
  function armGestureFallback() {
    if (gestureArmed) return;
    gestureArmed = true;
    var evs = ['pointerdown', 'touchstart', 'click', 'keydown'];
    var handler = function () {
      var v = videoEls[currentIdx];
      if (v && v.paused) tryPlay(v);
    };
    var disarm = function () {
      if (!videoEls.length) return;
      if (videoEls.some(function (v) { return !v.paused && v.readyState >= 2; })) {
        gestureArmed = false;
        evs.forEach(function (ev) { try { document.removeEventListener(ev, handler); } catch (_) {} });
        videoEls.forEach(function (v) { v.removeEventListener('playing', disarm); });
      }
    };
    evs.forEach(function (ev) { try { document.addEventListener(ev, handler, { capture: true, passive: true }); } catch (_) {} });
    videoEls.forEach(function (v) { v.addEventListener('playing', disarm); });
  }

  function activeVideo() {
    return videoEls.find(function (v) { return parseFloat(getComputedStyle(v).opacity) > 0.5; }) || videoEls[0] || null;
  }
  function freezeFrame() {
    var v = activeVideo(); if (!v || !v.videoWidth) return null;
    var c = document.createElement('canvas');
    c.width = v.videoWidth; c.height = v.videoHeight;
    c.getContext('2d').drawImage(v, 0, 0, c.width, c.height);
    return c.toDataURL('image/jpeg', 0.9);
  }

  P.setVideoFiles = function (files) {
    videoFiles = Array.from(files || []);
    if (videoFiles.length === 0) { stopVideos(); return; }
    POSTER.bgImage = '';           // 切到视频模式（图片不再显示）
    setupVideos(videoFiles);
    if (render) render();
  };

  /* ---------- 背景音乐状态 ---------- */
  var audioEl = null;
  var audioSrc = null;        // 记忆当前背景音乐来源（URL 字符串），供生成技能「烘焙默认值」后被外壳读取
  var audioStartTimer = null;
  var audioRaf = null;
  var audioFout = 1;

  // 音量斜坡：逐帧调 audio.volume，兼容所有 WebView（含不支 Web Audio 的环境）。
  function rampVolume(a, from, to, durSec, done) {
    if (audioRaf) cancelAnimationFrame(audioRaf);
    var start = (typeof performance !== 'undefined' ? performance.now() : Date.now());
    var step = function (now) {
      var t = Math.min(1, (now - start) / (durSec * 1000));
      try { a.volume = Math.max(0, Math.min(1, from + (to - from) * t)); } catch (_) {}
      if (t < 1) audioRaf = requestAnimationFrame(step);
      else if (done) done();
    };
    audioRaf = requestAnimationFrame(step);
  }

  function stopAudio(immediate) {
    if (audioStartTimer) { clearTimeout(audioStartTimer); audioStartTimer = null; }
    if (audioRaf) { cancelAnimationFrame(audioRaf); audioRaf = null; }
    var a = audioEl; audioEl = null;
    if (!a) return;
    try { a.onended = null; } catch (_) {}
    if (immediate) {
      try { a.pause(); } catch (_) {}
      try { if (a.parentNode) a.parentNode.removeChild(a); } catch (_) {}
      return;
    }
    rampVolume(a, a.volume, 0, audioFout, function () {           // 渐弱后停止
      try { a.pause(); } catch (_) {}
      try { if (a.parentNode) a.parentNode.removeChild(a); } catch (_) {}
    });
  }

  // 手势兜底：某些 WebView 不把“选文件”手势算作播放许可，监听下一次交互补播。
  function armAudioGesture() {
    var evs = ['pointerdown', 'click', 'touchstart', 'keydown'];
    var h = function () {
      if (audioEl && audioEl.paused) {
        var p = audioEl.play();
        if (p && p.catch) p.catch(function () {});
      }
    };
    var dis = function () {
      if (audioEl && !audioEl.paused) {
        evs.forEach(function (ev) { try { document.removeEventListener(ev, h); } catch (_) {} });
        if (audioEl) audioEl.removeEventListener('playing', dis);
      }
    };
    evs.forEach(function (ev) { try { document.addEventListener(ev, h, { capture: true, passive: true }); } catch (_) {} });
    if (audioEl) audioEl.addEventListener('playing', dis);
  }

  // 背景音乐：本地选，startTime 为「海报播放后延迟多少秒开始」；首尾各 1s 渐变(渐强/渐弱)。
  // file 为 null → 渐弱停止；否则替换旧曲并立即淡入。
  P.setAudio = function (src, startTime, fadeIn, fadeOut) {
    if (!src) { stopAudio(false); audioSrc = null; return; }
    stopAudio(true);
    var a = document.createElement('audio');
    a.src = (typeof src === 'string') ? src : URL.createObjectURL(src);
    a.loop = true;
    a.preload = 'auto';
    a.volume = 0;
    document.body.appendChild(a);
    audioEl = a;
    audioSrc = (typeof src === 'string') ? src : null;
    audioFout = (fadeOut != null ? fadeOut : 1);
    var fin = (fadeIn != null ? fadeIn : 1);
    var st = Math.max(0, startTime || 0);
    audioStartTimer = setTimeout(function () {
      var p = a.play();
      if (p && p.catch) p.catch(function () { armAudioGesture(); });
      rampVolume(a, 0, 1, fin);     // 渐强
    }, st * 1000);
  };
  P.unloadAudio = function () { stopAudio(false); };   // 渐弱后停止

  /* ---------- 实时调节（CSS 变量作用在 iframe 自身 documentElement） ---------- */
  var _fontScale = 1;   // 字体缩放系数（1 = 原始）
  var _bgZoom = 1.06;   // 背景缩放系数（1 = 原始；1.06 = 默认 +6%）

  function applyFontScale() {
    document.documentElement.style.setProperty('--font-scale', _fontScale);
    var content = poster.querySelector('.pz-content');
    if (!content) return;
    // 结构化模板（含 .pz-h1 / .pz-glass 等组件）已通过 --font-scale 缩放；
    // 自由风格 / customHtml 内容是内联固定 px，必须用 transform 整体缩放才见效。
    var usesComponents = content.querySelector('.pz-h1, .pz-glass, .pz-pt, .pz-seclabel, .pz-kpi, .pz-bars, .pz-cmp');
    if (usesComponents) {
      content.style.transform = '';
    } else {
      content.style.transform = 'scale(' + _fontScale + ')';
      content.style.transformOrigin = 'center center';
    }
  }
  function applyBgZoom() {
    document.documentElement.style.setProperty('--bg-zoom', _bgZoom);
  }

  P.setFontScale = function (pct) {
    _fontScale = 1 + (pct || 0) / 100;
    applyFontScale();
  };
  P.setBgZoom = function (pct) {
    _bgZoom = 1 + (pct || 0) / 100;
    applyBgZoom();
  };
  P.setPanel = function (o) {
    if (o.color != null) document.documentElement.style.setProperty('--panel-color', o.color);
    if (o.alpha != null) document.documentElement.style.setProperty('--panel-alpha', (o.alpha / 100).toFixed(3));
    if (o.blur != null) document.documentElement.style.setProperty('--panel-blur', o.blur + 'px');
  };
  /* 只读 getter：供外壳工具栏「无保存值时沿用 iframe 当前状态」，避免强制默认造成跳变 */
  P.getFontScale = function () { return Math.round((_fontScale - 1) * 100); };
  P.getBgZoom = function () { return Math.round((_bgZoom - 1) * 100); };
  P.getPanel = function () {
    var cs = getComputedStyle(document.documentElement);
    var color = (cs.getPropertyValue('--panel-color') || '').trim() || '0,0,0';
    var alpha = parseFloat(cs.getPropertyValue('--panel-alpha')); if (isNaN(alpha)) alpha = 0.54;
    var blur = parseFloat(cs.getPropertyValue('--panel-blur')); if (isNaN(blur)) blur = 8;
    return { color: color, alpha: Math.round(alpha * 100), blur: Math.round(blur) };
  };
  P.getBgImage = function () { return POSTER.bgImage || ''; };
  /* 暴露当前背景视频/音乐来源，供外壳「无 DB 保存值时」回退读取海报自身烘焙的默认值
     （生成技能会在海报末尾调用 setVideoFiles/setAudio 写入这些默认值）。 */
  P.getVideos = function () { return videoFiles.slice(); };
  P.getAudio = function () { return audioSrc; };

  /* 包装 render：每次重新渲染后把当前字体/背景缩放重新套用
     （render 会重建 .pz-content 元素，其内联 transform 会丢失，故需补回） */
  var _origRender = render;
  P.render = function () {
    _origRender();
    applyFontScale();
  };

  /* ---------- 玻璃框「毛玻璃」烘焙 ---------- */
  /* html-to-image 不支持 backdrop-filter，导出时必须手动把背景模糊后烤进面板，
     否则玻璃框会变成没有模糊的纯色半透明块。 */
  function loadImage(src) {
    return new Promise(function (res, rej) {
      var img = new Image();
      img.onload = function () { res(img); };
      img.onerror = function () { rej(new Error('背景图加载失败')); };
      img.src = src;
    });
  }

  // 构造「背景画布」（设计尺寸 684×1216）：画出当前背景（视频冻结帧 / 背景图 / 纯色）+ 背景滤镜层（暗化/晕影/暖调）。
  // 预览中玻璃框的 backdrop-filter 模糊的是「背景+所有滤镜层」的总和；为让导出玻璃框内与框外亮度一致，
  // 必须把这些滤镜层也先画到背景画布上，再交给玻璃框采样模糊。
  function buildBackdrop(frozen) {
    var W = POSTER.width, H = POSTER.height;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var ctx = c.getContext('2d');
    function paintSource(img) {
      var sw = img.width || img.videoWidth, sh = img.height || img.videoHeight;
      if (!sw || !sh) return;
      var scale = Math.max(W / sw, H / sh);            // object-fit: cover
      var dw = sw * scale, dh = sh * scale;
      ctx.drawImage(img, (W - dw) / 2, (H - dh) / 2, dw, dh);
    }
    function paintFallback() {
      ctx.fillStyle = getComputedStyle(poster).backgroundColor || '#0b0f16';
      ctx.fillRect(0, 0, W, H);
    }
    function withFallback(promise) {
      return promise.catch(function () { paintFallback(); });
    }
    var p = Promise.resolve();
    if (frozen) {
      p = p.then(function () { return withFallback(loadImage(frozen).then(function (img) { paintSource(img); })); });
    } else if (videoEls.length) {
      var v = activeVideo();
      if (v && v.videoWidth) p = p.then(function () { paintSource(v); });
      else p = p.then(paintFallback);
    } else if (POSTER.bgImage) {
      p = p.then(function () { return withFallback(loadImage(POSTER.bgImage).then(function (img) { paintSource(img); })); });
    } else {
      p = p.then(paintFallback);
    }
    // 把背景滤镜层（暗化/晕影/暖调/流光）也画到背景画布上，使玻璃框内烘焙出的模糊包含这些滤镜
    ['pz-ovl', 'pz-vignette', 'pz-warm', 'pz-shine'].forEach(function (cls) {
      var el = poster.querySelector('.' + cls);
      if (!el) return;
      p = p.then(function () {
        return htmlToImage.toPng(el, { width: W, height: H, pixelRatio: 1, backgroundColor: undefined })
          .then(function (dataURL) { return loadImage(dataURL); })
          .then(function (img) { try { ctx.drawImage(img, 0, 0, W, H); } catch (_) {} })
          .catch(function () {});
      });
    });
    return p.then(function () { return c; });
  }

  // 收集所有带 backdrop-filter 的元素（玻璃框），顺序与 DOM 一致。
  function collectGlass(root) {
    var out = [];
    root.querySelectorAll('*').forEach(function (el) {
      var bf = '';
      try { bf = getComputedStyle(el).backdropFilter || getComputedStyle(el).webkitBackdropFilter || ''; } catch (_) {}
      if (bf && bf !== 'none' && bf !== 'initial') out.push(el);
    });
    return out;
  }

  // 把 realPanels 的毛玻璃效果烤进 targetPanels（坐标取真实面板，套用到克隆面板）。返回 { restore }。
  function bakeGlass(realPanels, targetPanels, bgCanvas) {
    var pr = poster.getBoundingClientRect();
    var kx = POSTER.width / (pr.width || POSTER.width);
    var ky = POSTER.height / (pr.height || POSTER.height);
    var blur = parseFloat((getComputedStyle(document.documentElement).getPropertyValue('--panel-blur') || '8px')) || 8;
    var panelColor = (getComputedStyle(document.documentElement).getPropertyValue('--panel-color').trim() || '0,0,0');
    var panelAlpha = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel-alpha'));
    if (isNaN(panelAlpha)) panelAlpha = 0.54;
    var saved = [];
    realPanels.forEach(function (real, i) {
      var tgt = targetPanels[i]; if (!tgt) return;
      saved.push({ el: tgt, bi: tgt.style.backgroundImage, bc: tgt.style.backgroundColor, bf: tgt.style.backdropFilter, wbf: tgt.style.webkitBackdropFilter });
      var r = real.getBoundingClientRect();
      var x = (r.left - pr.left) * kx, y = (r.top - pr.top) * ky;
      var w = r.width * kx, h = r.height * ky;
      var pad = blur * 2 + 4;
      var cx = Math.max(0, Math.round(x - pad)), cy = Math.max(0, Math.round(y - pad));
      var cw = Math.min(bgCanvas.width - cx, Math.round(w + pad * 2));
      var ch = Math.min(bgCanvas.height - cy, Math.round(h + pad * 2));
      if (cw <= 0 || ch <= 0) return;
      var slice = document.createElement('canvas'); slice.width = cw; slice.height = ch;
      var sctx = slice.getContext('2d');
      try { sctx.filter = 'blur(' + blur + 'px)'; } catch (_) {}
      sctx.drawImage(bgCanvas, cx, cy, cw, ch, 0, 0, cw, ch);
      var url = slice.toDataURL();
      // 毛玻璃 = 模糊背景（底） + 面板半透明着色（顶）
      tgt.style.backgroundImage = 'linear-gradient(rgba(' + panelColor + ',' + panelAlpha + '), rgba(' + panelColor + ',' + panelAlpha + ')), url(' + url + ')';
      tgt.style.backgroundColor = 'transparent';
      tgt.style.backdropFilter = 'none';
      tgt.style.webkitBackdropFilter = 'none';
    });
    return { restore: function () {
      saved.forEach(function (s) {
        s.el.style.backgroundImage = s.bi; s.el.style.backgroundColor = s.bc;
        s.el.style.backdropFilter = s.bf; s.el.style.webkitBackdropFilter = s.wbf;
      });
    } };
  }

  /* ---------- 导出 PNG（含毛玻璃烘焙；视频模式先冻结当前帧） ---------- */
  function capture() {
    poster.classList.add('pz-nomotion');
    var prevTransform = poster.style.transform; // 还原缩放，保证 684×1216 原始画布
    poster.style.transform = 'none';
    var wasVideo = videoEls.length > 0;
    var frozen = null;
    if (wasVideo) {
      frozen = freezeFrame();
      if (frozen) { bgImageEl.style.backgroundImage = 'url(' + frozen + ')'; bgImageEl.style.display = 'block'; }
      bgVideos.style.display = 'none';
    }
    return buildBackdrop(frozen).then(function (bgCanvas) {
      var realPanels = collectGlass(poster);
      var bak = bakeGlass(realPanels, realPanels, bgCanvas);
      return htmlToImage.toPng(poster, { width: POSTER.width, height: POSTER.height, pixelRatio: 2, cacheBust: true })
        .then(function (url) { bak.restore(); return url; });
    }).finally(function () {
      if (wasVideo) { bgImageEl.style.display = 'none'; bgVideos.style.display = 'block'; }
      poster.style.transform = prevTransform;
      poster.classList.remove('pz-nomotion');
    });
  }
  P.capturePNG = capture;

  /* ---------- 透明叠加层 PNG（用于 MP4 合成：仅文字 + 玻璃框，必须透明） ---------- */
  // 返回 { overlay, mask }：
  //   overlay —— 透明背景 + 文字 + 玻璃框（玻璃框仅半透明深色着色，[不]烘焙模糊背景，
  //             因为烘焙会把背景视频的一帧冻结进玻璃框，导致导出 MP4 里玻璃框静止；
  //             动态模糊改由 composeMP4 在 ffmpeg 里用 gblur+alphamerge 实时完成）。
  //   mask    —— 玻璃框形状白色遮罩（透明背景），供 ffmpeg alphamerge 定位模糊区域。
  function renderOverlay(targetW) {
    var ratio = targetW / POSTER.width;
    // 冻结入场动画：pz-rise 会把子元素先 translateY(16px) 再归位，若此刻读取真实玻璃框
    // 的 getBoundingClientRect 会得到「位移中」的坐标，而克隆层(html-to-image)已禁用动画取
    // 最终坐标，二者错位 → 导出 MP4 里毛玻璃区域相对玻璃框偏移。先冻结真实海报再量坐标。
    poster.classList.add('pz-nomotion');
    // host 负责把 stage 藏到屏幕外；stage 自身必须 position:relative，否则 html-to-image
    // 会把 fixed 定位的偏移一起烤进画面，导致内容跑到画布外。
    var host = document.createElement('div');
    host.style.cssText = 'position:fixed;left:-99999px;top:0;';
    var stage = document.createElement('div');
    stage.style.cssText = 'position:relative;width:' + POSTER.width + 'px;height:' + POSTER.height + 'px;background:transparent;overflow:hidden;';
    // 注意：电影感「背景滤镜层」（暗化/晕影/暖调/颗粒，pz-ovl 等）【不】放进文字叠加层。
    // 该 html-to-image 版本会把整张渐变/噪声层渲染成不透明，导致叠加层变成实心 sheet，
    // 把背景视频完全盖住（合成的 MP4 里看不到视频）。这些滤镜层由 buildGrade() 在 ffmpeg 里处理。
    // 文字层（含玻璃框）
    var srcContent = poster.querySelector('.pz-content');
    var clone = srcContent.cloneNode(true);
    clone.style.transform = srcContent ? srcContent.style.transform : 'none';
    clone.style.transformOrigin = srcContent ? srcContent.style.transformOrigin : '';
    clone.style.animation = 'none'; clone.style.transition = 'none';
    clone.querySelectorAll('*').forEach(function (n) {
      n.style.animation = 'none'; n.style.transition = 'none'; n.style.opacity = '1';
    });
    // 关键：把容易因字体/宽度轻微差异而换行的 inline-block tag 固定为 nowrap，
    // 防止 html-to-image 在不同环境（web font 是否嵌入成功）下渲染宽度不同导致错位。
    clone.querySelectorAll('.tag, .pz-tag').forEach(function (n) {
      n.style.whiteSpace = 'nowrap';
      n.style.display = 'inline-block';
      n.style.verticalAlign = 'middle';
    });
    // 必须先把克隆挂到离屏 DOM，再收集玻璃框/量坐标。
    // 关键坑：脱离文档的克隆节点 getComputedStyle 取不到 backdrop-filter（返回 none/initial），
    // 会导致 collectGlass 收集为空 → 遮罩一个像素都不画 → 导出视频里玻璃框完全不模糊。
    // 挂上后克隆处于 684×1216 设计尺寸的 stage 中，量到的坐标即设计坐标，与叠加层同源对齐。
    stage.appendChild(clone);
    host.appendChild(stage); document.body.appendChild(host);
    var forceLayout = clone.offsetHeight;   // 强制一次 layout，确保克隆节点尺寸已稳定
    // 玻璃框：去掉 backdrop-filter（html-to-image 无法真正模糊），改为半透明深色着色，
    // 这样叠在视频上框内视频透出且文字可读；真正的模糊由 ffmpeg 视频链实时完成。
    var panelColor = (getComputedStyle(document.documentElement).getPropertyValue('--panel-color').trim() || '0,0,0');
    var panelAlpha = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel-alpha'));
    if (isNaN(panelAlpha)) panelAlpha = 0.54;
    // 收集玻璃框元素（克隆已挂 DOM，getComputedStyle 正常）。兜底：若克隆仍收集不到，退回真实海报。
    var glassPanels = collectGlass(clone);
    if (!glassPanels.length) glassPanels = collectGlass(poster);
    glassPanels.forEach(function (tgt) {
      tgt.style.backdropFilter = 'none';
      tgt.style.webkitBackdropFilter = 'none';
      tgt.style.backgroundImage = 'none';
      tgt.style.backgroundColor = 'rgba(' + panelColor + ',' + panelAlpha + ')';
    });
    // 玻璃框遮罩（白色形状，透明背景）——与叠加层同源(同一克隆，已挂 DOM)，以克隆包围盒归一化
    // 到设计坐标，保证毛玻璃区域与玻璃框像素级对齐（对全局缩放免疫）。
    var mask = buildGlassMask(glassPanels, clone);
    // 等待字体就绪后再渲染，避免 web font 未加载完成导致 html-to-image 使用 fallback 字体、
    // 从而与页面上已加载的字体产生排版差异。
    var fontReady = (typeof document !== 'undefined' && document.fonts && document.fonts.ready)
      ? document.fonts.ready : Promise.resolve();
    return fontReady.then(function () {
      // 文字叠加层必须保持透明（文字/玻璃之外透出背景视频）
      return htmlToImage.toPng(stage, { width: POSTER.width, height: POSTER.height, pixelRatio: ratio, backgroundColor: 'rgba(0,0,0,0)' });
    }).then(function (overlayDataURL) {
      return { overlay: overlayDataURL, mask: mask };
    }).finally(function () { document.body.removeChild(host); poster.classList.remove('pz-nomotion'); });
  }
  P.renderOverlay = renderOverlay;

  /* ---------- 玻璃框白色遮罩（供 ffmpeg alphamerge 定位模糊区域） ---------- */
  // 关键：遮罩必须来自「渲染叠加层所用的同一个克隆」，并以克隆自身包围盒归一化到设计尺寸，
  // 从而与叠加层(overlay)在像素级完全对齐 —— 无论真实海报在预览里被如何缩放/裁剪/动画，
  // 都不会再出现「毛玻璃区域偏移出玻璃框」。
  //   panels : 克隆里带 backdrop-filter 的玻璃框元素（renderOverlay 收集一次后复用）
  //   refEl  : 参考元素（即该克隆），用它的包围盒把屏幕坐标还原成设计坐标(684×1216)。
  function buildGlassMask(panels, refEl) {
    var W = POSTER.width, H = POSTER.height;
    var rr = (refEl || poster).getBoundingClientRect();
    // 克隆的 CSS 设计尺寸本就是 POSTER.width × POSTER.height；若整篇文档被全局 transform 缩放，
    // 这里用 rr.width/height 归一化即可消去缩放因子，得到纯设计坐标。
    var sx = W / (rr.width || W), sy = H / (rr.height || H);
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var ctx = c.getContext('2d');
    ctx.fillStyle = '#ffffff';
    (panels || []).forEach(function (el) {
      var r = el.getBoundingClientRect();
      if (!r.width || !r.height) return;
      var x = (r.left - rr.left) * sx, y = (r.top - rr.top) * sy;
      var w = r.width * sx, h = r.height * sy;
      var br = parseFloat(getComputedStyle(el).borderTopLeftRadius) || 0;
      if (ctx.roundRect) { try { ctx.beginPath(); ctx.roundRect(x, y, w, h, br); ctx.fill(); return; } catch (_) {} }
      ctx.fillRect(x, y, w, h);
    });
    return c.toDataURL('image/png');
  }

  /* ---------- 电影感调色 PNG（半透明，叠到视频层之上、文字层之下） ---------- */
  // html-to-image 会把整张渐变渲染成不透明，所以这里改用 canvas 直接绘制（canvas 正确保留 alpha）。
  // 复刻模板的 pz-ovl 渐变 + pz-grain 颗粒。
  function buildGrade() {
    var W = POSTER.width, H = POSTER.height;
    var c = document.createElement('canvas'); c.width = W; c.height = H;
    var ctx = c.getContext('2d');
    // pz-ovl：默认上深下更深的暗化渐变；浅色套件（如套件05 minimal：template_05_01）可在 .tpl-* 上用
    //   --grade-stop-0/26/72/100 与 --grade-grain 覆盖为轻量色调，让背景视频清晰透出。
    var cs = getComputedStyle(poster);
    function stop(name, fb) { var v = (cs.getPropertyValue(name) || '').trim(); return v || fb; }
    var g = ctx.createLinearGradient(0, 0, 0, H);
    g.addColorStop(0.00, stop('--grade-stop-0', 'rgba(0,0,0,0.52)'));
    g.addColorStop(0.26, stop('--grade-stop-26', 'rgba(0,0,0,0.10)'));
    g.addColorStop(0.72, stop('--grade-stop-72', 'rgba(0,0,0,0.34)'));
    g.addColorStop(1.00, stop('--grade-stop-100', 'rgba(0,0,0,0.70)'));
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, H);
    // pz-grain：低透明度颗粒（叠加合成，不破坏渐变 alpha）
    var grainAlpha = parseFloat((cs.getPropertyValue('--grade-grain') || '').trim());
    if (isNaN(grainAlpha)) grainAlpha = 0.07;
    var nc = document.createElement('canvas'); nc.width = W; nc.height = H;
    var nctx = nc.getContext('2d');
    var img = nctx.createImageData(W, H);
    var d = img.data;
    for (var i = 0; i < d.length; i += 4) {
      var n = (Math.random() * 255) | 0;
      d[i] = d[i + 1] = d[i + 2] = n; d[i + 3] = 255;
    }
    nctx.putImageData(img, 0, 0);
    ctx.globalAlpha = grainAlpha; ctx.drawImage(nc, 0, 0); ctx.globalAlpha = 1;
    return c.toDataURL('image/png');
  }
  P.buildGrade = buildGrade;

  /* ============================================================
   * 本地 ffmpeg.wasm 编排（完全离线，无 CDN 依赖）
   * 必须经本地服务器 http://localhost 打开本页
   * ============================================================ */
  var worker = null;
  var ready = false;
  var msgId = 0;
  var pending = new Map();
  var pendingProgress = null;

  function ensureWorker() {
    if (worker) return worker;
    worker = new Worker('/app/vendor/ffmpeg/worker.js');
    worker.onmessage = function (e) {
      var m = e.data || {};
      if (m.type === 'READY') { ready = true; return; }
      if (m.type === 'ERROR') { console.error('ffmpeg 初始化失败:', m.error); return; }
      if (m.type === 'LOG') { try { console.log('[ffmpeg:' + (m.stream || 'log') + '] ' + m.line); } catch (_) {} if (pendingProgress) pendingProgress(m.ratio); return; }
      var p = pending.get(m.id);
      if (!p) return;
      pending.delete(m.id);
      if (m.ok) p.resolve(m.result); else p.reject(new Error(m.error));
    };
    return worker;
  }

  function callCore(type, data, transfer) {
    var w = ensureWorker();
    return new Promise(function (resolve, reject) {
      var id = ++msgId;
      pending.set(id, { resolve: resolve, reject: reject });
      if (transfer && transfer.length) w.postMessage({ id: id, type: type, data: data }, transfer);
      else w.postMessage({ id: id, type: type, data: data });
    });
  }

  function ensureFFmpeg() {
    var w = ensureWorker();
    if (ready) return Promise.resolve(w);
    return new Promise(function (resolve, reject) {
      var t = setTimeout(function () {
        reject(new Error('ffmpeg 加载超时（请确认通过 http://localhost 打开本页，且 vendor/ffmpeg/ffmpeg-core.wasm 存在）'));
      }, 120000);
      var handler = function (e) {
        var m = e.data || {};
        if (m.type === 'READY') { clearTimeout(t); w.removeEventListener('message', handler); ready = true; resolve(w); }
        else if (m.type === 'ERROR') { clearTimeout(t); w.removeEventListener('message', handler); reject(new Error('ffmpeg 初始化失败：' + String(m.error || '').slice(0, 200))); }
      };
      w.addEventListener('message', handler);
    });
  }

  function dataURLToUint8(durl) {
    var b64 = durl.split(',')[1];
    var bin = atob(b64);
    var arr = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return arr;
  }

  // 把视频/音频来源（File/Blob 或已上传 URL 字符串）统一转成字节数组，供 ffmpeg 写入。
  function toBytes(src) {
    if (src instanceof Blob) return src.arrayBuffer();
    return fetch(src).then(function (r) { return r.arrayBuffer(); });
  }

  // 构造 xfade 串联 + 调色 + 动态模糊玻璃框 + 叠加海报 的 filter_complex
  // useGrade=true  : 视频链结果先与调色层(grade)叠加（电影感，视频透出）。
  // useGlass=true  : 对已调色视频做 gblur，再用玻璃框遮罩(glassmask) 经 alphamerge
  //                  只保留玻璃框区域的模糊，overlay 到清晰底上 —— 玻璃框「毛玻璃」跟随
  //                  背景视频逐帧变化，且与框外共享同一调色层，避免边缘出现色调断层。
  // zoom           : 背景缩放系数（=1+pct/100），先放大到 EW*zoom:EH*zoom 再裁回 EW:EH，
  //                  使“背景缩放”设置对合成的 MP4 生效（否则该设置在视频里完全不生效）。
  function buildFilter(N, durations, W, H, useGrade, useGlass, blurSigma, zoom) {
    // yuv420p 要求偶数尺寸：视频链会被自动吸附到偶数高/宽，而叠加层/遮罩(rgba)不会，
    // 若直接用传入的奇数尺寸会导致 alphamerge / overlay 报 “frame sizes do not match”。
    // 因此这里统一把 W/H 收成偶数，所有 scale/crop 都用偶数尺寸，保证各层完全一致。
    var EW = W - (W & 1), EH = H - (H & 1);
    // 背景缩放系数：0% -> 1.0（与预览 cover 一致），+10% -> 1.1。
    // 合成时预览里的 CSS transform:scale() 不参与，必须在这里显式放大再裁回目标尺寸，
    // 否则“背景缩放”设置对 MP4 完全不生效（之前就是漏了这步）。
    var z = (zoom && zoom > 0) ? zoom : 1;
    if (z < 1) z = 1;            // 仅支持放大（缩小会留出黑边，ffmpeg 裁剪会失败）
    var f = '';
    for (var i = 0; i < N; i++) {
      f += '[' + i + ':v]scale=' + Math.round(EW * z) + ':' + Math.round(EH * z) + ':force_original_aspect_ratio=increase,crop=' + EW + ':' + EH + ',fps=30,setsar=1[vin' + i + '];';
    }
    var prev = 'vin0';
    var LA = durations[0];
    for (var j = 1; j < N; j++) {
      var off = Math.max(0, LA - 1).toFixed(3);
      f += '[' + prev + '][vin' + j + ']xfade=transition=fade:duration=1:offset=' + off + '[vchain];';
      LA = LA + durations[j] - 1;
      prev = 'vchain';
    }
    // 文字叠加层（缩放后作为 [ovl] 输出，必须被最终 overlay 消费，否则报 “unconnected output”）
    f += '[' + N + ':v]scale=' + EW + ':' + EH + '[ovl];';
    // 调色层（电影感）
    if (useGrade) f += '[' + (N + 1) + ':v]scale=' + EW + ':' + EH + '[grade];';
    // 清晰底 = 视频(+调色)
    var base = prev;
    if (useGrade) { f += '[' + prev + '][grade]overlay=0:0[graded];'; base = 'graded'; }
    // 玻璃框模糊：把已调色的清晰底复制两份，一份保持清晰，一份做高斯模糊；
    // 模糊副本再经玻璃框遮罩限定区域后叠回清晰底。这样框内框外共享同一调色层，
    // 不会在玻璃边缘出现“调色层与玻璃层错位”的明暗/色阶断层。
    if (useGlass) {
      f += '[' + base + ']split=2[bclear][blurIn];';
      f += '[blurIn]gblur=sigma=' + (blurSigma || 8) + '[blur];';
      f += '[' + (N + 2) + ':v]scale=' + EW + ':' + EH + ',format=rgba[gmask];';
      f += '[blur]format=rgba[blurA];';
      f += '[blurA][gmask]alphamerge[gblur];';
      f += '[bclear][gblur]overlay=0:0[base2];';
      base = 'base2';
    }
    // 文字层叠在最上（使用前面已缩放好的 [ovl]）
    f += '[' + base + '][ovl]overlay=0:0:format=auto,format=yuv420p[out]';
    return f;
  }

  // 背景音乐滤镜：环绕循环铺满整段视频，开头渐强(st=start,d=fin)、结尾渐弱(st=Vdur-fout,d=fout)，
  // 再 atrim 到视频总时长（避免 aloop 无限导致输出无尽头）。
  function buildAudioFilter(aIdx, Vdur, start, fin, fout) {
    var endOut = Math.max(0, Vdur - fout);
    return '[' + aIdx + ':a]aloop=loop=-1:size=2e9' +
      ',afade=t=in:st=' + start.toFixed(3) + ':d=' + fin.toFixed(3) +
      ',afade=t=out:st=' + endOut.toFixed(3) + ':d=' + fout.toFixed(3) +
      ',atrim=0:' + Vdur.toFixed(3) + ',asetpts=PTS-STARTPTS[aout]';
  }

  function tsName() {
    var d = new Date(), p = function (n) { return (n < 10 ? '0' : '') + n; };
    return '' + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '_' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
  }

  P.composeMP4 = function (files, W, H, onStatus, audioOpts, opts) {
    if (audioEl) { try { audioEl.pause(); } catch (_) {} }   // 导出时暂停预览音乐，避免重叠
    return ensureFFmpeg().then(function () {
      var N = files.length;
      var chain = Promise.resolve();
      for (var i = 0; i < N; i++) {
        (function (idx) {
          chain = chain.then(function () {
            onStatus('写入视频 ' + (idx + 1) + '/' + N + '…');
            return toBytes(files[idx]).then(function (buf) {
              var bytes = new Uint8Array(buf);
              return callCore('WRITE_FILE', { path: 'v' + idx + '.mp4', bytes: bytes }, [bytes.buffer]);
            });
          });
        })(i);
      }
      return chain.then(function () {
        onStatus('渲染叠加层…');
        return renderOverlay(W).then(function (o) {
          var overlay = dataURLToUint8(o.overlay);
          var mask = dataURLToUint8(o.mask);
          return callCore('WRITE_FILE', { path: 'overlay.png', bytes: overlay }, [overlay.buffer])
            .then(function () {
              onStatus('写入玻璃框遮罩…');
              return callCore('WRITE_FILE', { path: 'glassmask.png', bytes: mask }, [mask.buffer]);
            }).then(function () {
              onStatus('写入调色层…');
              var grade = dataURLToUint8(buildGrade());
              return callCore('WRITE_FILE', { path: 'grade.png', bytes: grade }, [grade.buffer]);
            });
        });
      }).then(function () {
        return Promise.all(files.map(function (f) {
          return new Promise(function (res) {
            var v = document.createElement('video');
            v.preload = 'metadata';
            v.onloadedmetadata = function () { res(isFinite(v.duration) && v.duration > 0 ? v.duration : 3); };
            v.onerror = function () { res(3); };
            v.src = (typeof f === 'string') ? f : URL.createObjectURL(f);
          });
        })).then(function (durs) {
          if (audioOpts && audioOpts.file) {
            onStatus('写入背景音乐…');
            return toBytes(audioOpts.file).then(function (buf) {
              var bytes = new Uint8Array(buf);
              return callCore('WRITE_FILE', { path: 'bgm', bytes: bytes }, [bytes.buffer]).then(function () { return durs; });
            });
          }
          return durs;
        });
      }).then(function (durations) {
        var useGrade = true;       // 调色层（电影感）
        var useGlass = true;       // 动态模糊玻璃框（跟随背景视频）
        var panelBlur = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--panel-blur')) || 8;
        // --panel-blur 是「设计像素」(684 宽画布下的模糊半径)。导出按 W(如1080) 渲，需按比例放大，
        // 否则毛玻璃比预览弱。导出/设计 宽比 = W / POSTER.width。
        var blurRatio = (W && POSTER.width) ? (W / POSTER.width) : 1;
        var blurSigma = panelBlur * (isFinite(blurRatio) && blurRatio > 0 ? blurRatio : 1);
        // 背景缩放：读取预览里生效的 --bg-zoom（与 setBgZoom 写入的值一致），让合成 MP4
        // 的背景放大倍数与预览/保存值保持一致（0% -> 1.0，+10% -> 1.1）。
        var bgZoom = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--bg-zoom')) || 1;
        var zoom = Math.max(1, bgZoom);
        var filter = buildFilter(N, durations, W, H, useGrade, useGlass, blurSigma, zoom);
        var args = [];
        for (var i = 0; i < N; i++) args.push('-i', 'v' + i + '.mp4');
        args.push('-i', 'overlay.png');
        if (useGrade) args.push('-i', 'grade.png');
        if (useGlass) args.push('-i', 'glassmask.png');
        // 视频总时长（xfade 每次重叠 1s）
        var Vdur = 0;
        for (var k = 0; k < N; k++) Vdur += durations[k];
        Vdur = Math.max(1, Vdur - (N - 1) * 1);
        if (audioOpts && audioOpts.file) {
          args.push('-i', 'bgm');
          var aIdx = N + (useGrade ? 1 : 0) + (useGlass ? 1 : 0) + 1;
          var start = Math.max(0, audioOpts.startTime || 0);
          var fin = audioOpts.fadeIn != null ? audioOpts.fadeIn : 1;
          var fout = audioOpts.fadeOut != null ? audioOpts.fadeOut : 1;
          filter = filter + ';' + buildAudioFilter(aIdx, Vdur, start, fin, fout);
          args.push('-filter_complex', filter);
          args.push('-map', '[out]', '-map', '[aout]',
            '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart', 'out.mp4');
        } else {
          args.push('-filter_complex', filter);
          args.push('-map', '[out]', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p', '-movflags', '+faststart', 'out.mp4');
        }
        onStatus('合成中（4K 较慢，请耐心）…');
        pendingProgress = function (r) { if (r > 0 && r < 1) onStatus('进度 ' + Math.round(r * 100) + '%'); };
        return callCore('EXEC', { args: args }).then(function (res) {
          pendingProgress = null;
          if (res.ret !== 0) throw new Error('ffmpeg 退出码 ' + res.ret + '（详见控制台 ffmpeg 日志）');
          return callCore('READ_FILE', { path: 'out.mp4' });
        });
      }).then(function (data) {
        // 清理 worker 内的临时文件（批量逐张合成时，returnBytes 分支也必须清理，否则文件累积导致串味/失败）
        function cleanupTemp() {
          for (var i = 0; i < N; i++) { try { callCore('DELETE_FILE', { path: 'v' + i + '.mp4' }); } catch (_) {} }
          try { callCore('DELETE_FILE', { path: 'overlay.png' }); callCore('DELETE_FILE', { path: 'grade.png' }); callCore('DELETE_FILE', { path: 'glassmask.png' }); callCore('DELETE_FILE', { path: 'out.mp4' }); } catch (_) {}
          if (audioOpts && audioOpts.file) { try { callCore('DELETE_FILE', { path: 'bgm' }); } catch (_) {} }
        }
        if (opts && opts.returnBytes) { cleanupTemp(); return data; }   // 批量：仅返回字节，由调用方逐张下载
        var blob = new Blob([data], { type: 'video/mp4' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = 'poster_' + W + 'p_' + tsName() + '.mp4';
        document.body.appendChild(a); a.click(); a.remove();
        cleanupTemp();
        URL.revokeObjectURL(url);
      });
    });
  };

  /* ============================================================
   * 批量合成：把多张海报各自生成的 MP4 片段拼接成一个
   * 纯视频拼接（音频不拼接，避免各段音频流数/参数不一致导致 concat 失败）。
   * segments: Uint8Array[]（每张海报的 MP4 字节，分辨率/编码需一致）
   * ============================================================ */
  P.concatSegments = function (segments, onStatus, filename) {
    if (!segments || !segments.length) return Promise.reject(new Error('没有可拼接的片段'));
    return ensureFFmpeg().then(function () {
      var chain = Promise.resolve();
      segments.forEach(function (seg, i) {
        chain = chain.then(function () {
          onStatus('写入片段 ' + (i + 1) + '/' + segments.length + '…');
          var bytes = new Uint8Array(seg);
          return callCore('WRITE_FILE', { path: 'seg' + i + '.mp4', bytes: bytes }, [bytes.buffer]);
        });
      });
      return chain.then(function () {
        onStatus('拼接 ' + segments.length + ' 个片段…');
        var args = [];
        for (var i = 0; i < segments.length; i++) args.push('-i', 'seg' + i + '.mp4');
        // 各段分辨率/编码一致（均由 composeMP4 以相同 W/H 输出），用 concat 滤镜串联
        var filt = '';
        for (var j = 0; j < segments.length; j++) filt += '[' + j + ':v]';
        filt += 'concat=n=' + segments.length + ':v=1:a=0[outv]';
        args.push('-filter_complex', filt, '-map', '[outv]',
          '-c:v', 'libx264', '-preset', 'veryfast', '-crf', '23', '-pix_fmt', 'yuv420p',
          '-movflags', '+faststart', 'out.mp4');
        pendingProgress = function (r) { if (r > 0 && r < 1) onStatus('进度 ' + Math.round(r * 100) + '%'); };
        return callCore('EXEC', { args: args }).then(function (res) {
          pendingProgress = null;
          if (res.ret !== 0) throw new Error('ffmpeg 退出码 ' + res.ret + '（详见控制台 ffmpeg 日志）');
          return callCore('READ_FILE', { path: 'out.mp4' });
        });
      }).then(function (data) {
        var blob = new Blob([data], { type: 'video/mp4' });
        var url = URL.createObjectURL(blob);
        var a = document.createElement('a');
        a.href = url; a.download = filename || ('batch_' + tsName() + '.mp4');
        document.body.appendChild(a); a.click(); a.remove();
        segments.forEach(function (_, i) { try { callCore('DELETE_FILE', { path: 'seg' + i + '.mp4' }); } catch (_) {} });
        try { callCore('DELETE_FILE', { path: 'out.mp4' }); } catch (_) {}
        URL.revokeObjectURL(url);
      });
    });
  };

  /* ---------- 初始背景（图片内嵌时显示） ---------- */
  applyBg();
})();
