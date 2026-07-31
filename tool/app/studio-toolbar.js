/* =============================================================
 * poster-9x16 · 外壳工具栏（UI 唯一归属）
 * -------------------------------------------------------------
 * 由海报工具外壳 poster-studio.html 加载，运行在 SHELL 文档上下文。
 * 它只负责：构建工具栏面板 + 把用户操作转发给当前 iframe 海报的
 *   window.__poster 能力桥（poster-bridge.js 在 iframe 内提供）。
 * 海报页面本身不再内联任何工具栏（纯视觉），工具栏像底栏历史记录
 * 一样只存在于外壳。
 *
 * 同源（localhost）下 shell 可直接访问 iframe.contentWindow.__poster。
 * ============================================================= */
(function () {
  'use strict';

  var viewer = document.getElementById('viewer');
  var panelHost = document.getElementById('toolbar');
  if (!viewer || !panelHost) return;

  /* 当前 iframe 的能力桥；切换海报后由 onLoad 重新抓取 */
  function bridge() {
    try { return (viewer.contentWindow && viewer.contentWindow.__poster) || null; }
    catch (e) { return null; }
  }

  var currentVideoSources = []; // 背景视频来源 [{file, url}]，url 为已上传可持久化地址
  var lastBgImage = "";         // 最近一次上传的背景图 dataURL（持久化用）
  var pendingUploads = [];      // 进行中的媒体上传 Promise（保存前需 flush 再落库）

  /* ---------- 构建工具栏 DOM ---------- */
  panelHost.innerHTML =
    '<div class="tb">' +
      '<div class="tb-title">调整 / 导出</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-h"><span class="dot"></span>字体缩放</div>' +
        '<input type="range" id="tb-font" min="-20" max="30" value="0" />' +
        '<div class="tb-val" id="tb-font-v">0%（原始大小）</div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-h"><span class="dot"></span>背景缩放</div>' +
        '<input type="range" id="tb-zoom" min="0" max="20" value="6" />' +
        '<div class="tb-val" id="tb-zoom-v">+6%</div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-h"><span class="dot"></span>玻璃框</div>' +
        '<label class="tb-lab">颜色 <input type="color" id="tb-color" value="#000000" /></label>' +
        '<label class="tb-lab">透明度 <span id="tb-alpha-v">50</span>%' +
          '<input type="range" id="tb-alpha" min="0" max="100" value="50" /></label>' +
        '<label class="tb-lab">模糊 <span id="tb-blur-v">5</span>px' +
          '<input type="range" id="tb-blur" min="0" max="40" value="5" /></label>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-h"><span class="dot"></span>背景图</div>' +
        '<label class="tb-file"><input type="file" id="tb-bgimg" accept="image/*" /><span class="tb-file-btn">选择图片</span><span class="tb-file-name" id="tb-bgimg-name">未选择</span></label>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-h"><span class="dot"></span>背景视频</div>' +
        '<label class="tb-file"><input type="file" id="tb-vid" accept="video/*" multiple /><span class="tb-file-btn">选择视频</span><span class="tb-file-name" id="tb-vid-name">未选择</span></label>' +
        '<div class="tb-sub" id="tb-vid-info">未选择（选后即时预览，刷新后保留）</div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-h"><span class="dot"></span>背景音乐</div>' +
        '<label class="tb-file"><input type="file" id="tb-audio" accept="audio/*" /><span class="tb-file-btn">选择音频</span><span class="tb-file-name" id="tb-audio-name">未选择</span></label>' +
        '<div class="tb-sub" id="tb-audio-info">未选择（选后即时试听，首尾各 1s 渐强/渐弱，刷新后保留）</div>' +
      '</div>' +

      '<details class="tb-sec tb-details">' +
        '<summary class="tb-h"><span class="dot"></span>内容编辑' +
          '<span class="chev"><svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M9 6l6 6-6 6"/></svg></span>' +
        '</summary>' +
        '<textarea id="tb-json" spellcheck="false"></textarea>' +
      '</details>' +

      '<div class="tb-sec tb-actions">' +
        '<div class="tb-res">' +
          '<select id="tb-res">' +
            '<option value="1080">1080p</option>' +
            '<option value="2160">4K</option>' +
          '</select>' +
          '<button id="tb-mp4" class="tb-btn tb-png">合成 MP4</button>' +
        '</div>' +
      '</div>' +

      '<div class="tb-status" id="tb-status"></div>' +
    '</div>';

  var $ = function (id) { return document.getElementById(id); };
  var elFont = $('tb-font'), elFontV = $('tb-font-v');
  var elZoom = $('tb-zoom'), elZoomV = $('tb-zoom-v');
  var elColor = $('tb-color'), elAlpha = $('tb-alpha'), elAlphaV = $('tb-alpha-v');
  var elBlur = $('tb-blur'), elBlurV = $('tb-blur-v');
  var elBgImg = $('tb-bgimg'), elVid = $('tb-vid'), elVidInfo = $('tb-vid-info');
  var elAudio = $('tb-audio'), elAudioInfo = $('tb-audio-info');
  var elJson = $('tb-json'), elRes = $('tb-res'), elMp4 = $('tb-mp4');
  var elStatus = $('tb-status');

  var currentAudioSource = null; // 背景音乐来源 {file, url}，url 为已上传可持久化地址

  function setStatus(msg) { elStatus.textContent = msg || ''; }
  function hexToRgb(hex) {
    var h = (hex || '#000000').replace('#', '');
    while (h.length < 6) h = '0' + h;
    return parseInt(h.substring(0, 2), 16) + ',' + parseInt(h.substring(2, 4), 16) + ',' + parseInt(h.substring(4, 6), 16);
  }
  function rgbToHex(rgb) {
    var m = /(\d+)\D+(\d+)\D+(\d+)/.exec(rgb || '');
    if (!m) return '#000000';
    function h(n) { var s = (+n).toString(16); return s.length < 2 ? '0' + s : s; }
    return '#' + h(m[1]) + h(m[2]) + h(m[3]);
  }
  // 滑块轨道填充（左侧金色进度），精致细节
  function paintSlider(el) {
    if (!el || el.type !== 'range') return;
    var min = parseFloat(el.min) || 0, max = parseFloat(el.max) || 100;
    var pct = (parseFloat(el.value) - min) / (max - min) * 100;
    el.style.background = 'linear-gradient(90deg, var(--accent) 0%, var(--accent) ' + pct + '%, var(--surface-3) ' + pct + '%, var(--surface-3) 100%)';
  }

  /* ---------- 事件绑定（每次都读取最新 bridge，切换海报自动生效） ---------- */
  elFont.addEventListener('input', function () {
    var b = bridge(); if (!b) return;
    var pct = parseInt(elFont.value, 10) || 0;
    b.setFontScale(pct);
    elFontV.textContent = (pct > 0 ? '+' : '') + pct + '%' + (pct === 0 ? '（原始大小）' : '');
    paintSlider(elFont);
    markDirty();
  });

  elZoom.addEventListener('input', function () {
    var b = bridge(); if (!b) return;
    var pct = parseInt(elZoom.value, 10) || 0;
    b.setBgZoom(pct);
    elZoomV.textContent = '+' + pct + '%' + (pct === 0 ? '（原始大小）' : '');
    paintSlider(elZoom);
    markDirty();
  });

  function applyPanel() {
    var b = bridge(); if (!b) return;
    b.setPanel({ color: hexToRgb(elColor.value), alpha: parseInt(elAlpha.value, 10) || 0, blur: parseInt(elBlur.value, 10) || 0 });
    elAlphaV.textContent = elAlpha.value;
    elBlurV.textContent = elBlur.value;
    paintSlider(elAlpha); paintSlider(elBlur);
    markDirty();
  }
  elColor.addEventListener('input', applyPanel);
  elAlpha.addEventListener('input', applyPanel);
  elBlur.addEventListener('input', applyPanel);

  elBgImg.addEventListener('change', function (e) {
    var b = bridge(); if (!b) return;
    var file = e.target.files && e.target.files[0];
    var nameEl = $('tb-bgimg-name');
    if (!file) { if (nameEl) nameEl.textContent = '未选择'; return; }
    if (nameEl) nameEl.textContent = file.name;
    var r = new FileReader();
    r.onload = function () { lastBgImage = r.result; b.setBgImage(r.result); setStatus('背景图已更新'); markDirty(); };
    r.onerror = function () { setStatus('背景图读取失败'); };
    r.readAsDataURL(file);
  });

  elVid.addEventListener('change', function (e) {
    var b = bridge(); if (!b) return;
    var files = Array.prototype.slice.call((e.target.files) || []);
    var nameEl = $('tb-vid-name');
    if (!files.length) {
      currentVideoSources = [];
      if (b.setVideoFiles) b.setVideoFiles([]);
      if (nameEl) nameEl.textContent = '未选择';
      elVidInfo.textContent = '未选择（选后即时预览，刷新后保留）';
      markDirty();
      return;
    }
    if (nameEl) nameEl.textContent = files.length === 1 ? files[0].name : files.length + ' 个视频';
    currentVideoSources = files.map(function (f) { return { file: f, url: null }; });
    b.setVideoFiles(files);   // 立即以本地 File 预览
    elVidInfo.textContent = '已选择 ' + files.length + ' 个视频（上传中…）';
    files.forEach(function (f, i) { uploadMedia(f, 'video', i); });  // 异步落地，拿到可持久化 URL
    markDirty();
  });

  function applyAudio() {
    var b = bridge(); if (!b) return;
    if (!currentAudioSource) return;
    var src = currentAudioSource.url || currentAudioSource.file;
    if (!src) return;
    if (b.setAudio) b.setAudio(src, 0, 1, 1);
    elAudioInfo.textContent = '♪ ' + ((currentAudioSource.file && currentAudioSource.file.name) || '音频') + '（首尾各 1s 渐变）';
  }
  elAudio.addEventListener('change', function (e) {
    var b = bridge(); if (!b) return;
    var file = e.target.files && e.target.files[0];
    var nameEl = $('tb-audio-name');
    if (!file) {
      currentAudioSource = null;
      if (b.setAudio) b.setAudio(null);          // 清除 → 渐弱停止
      if (nameEl) nameEl.textContent = '未选择';
      elAudioInfo.textContent = '未选择（选后即时试听，刷新后保留）';
      markDirty();
      return;
    }
    currentAudioSource = { file: file, url: null };
    if (nameEl) nameEl.textContent = file.name;
    applyAudio();
    elAudioInfo.textContent = '♪ ' + file.name + '（上传中…）';
    uploadMedia(file, 'audio', 0);   // 异步落地，拿到可持久化 URL
  });

  var jsonTimer;
  elJson.addEventListener('input', function () {
    clearTimeout(jsonTimer);
    jsonTimer = setTimeout(function () {
      var b = bridge(); if (!b) return;
      try {
        var o = JSON.parse(elJson.value);
        b.setConfig(o);
        b.render();
        setStatus('内容已更新');
        markDirty();   // 内容修改标记为待保存（由外壳「保存」按钮落库）
      } catch (err) {
        setStatus('JSON 解析失败：' + err.message);
      }
    }, 300);
  });

  elMp4.addEventListener('click', function () {
    var b = bridge(); if (!b) { setStatus('海报未就绪'); return; }
    var vSources = currentVideoSources.map(function (s) { return s.url || s.file; }).filter(Boolean);
    if (!vSources.length) { setStatus('请先选择至少一个背景视频'); return; }
    var W = parseInt(elRes.value, 10) || 1080;
    var cfg = b.getConfig() || {};
    var H = Math.round(W * (cfg.height || 1216) / (cfg.width || 684));
    var audioSrc = currentAudioSource ? (currentAudioSource.url || currentAudioSource.file) : null;
    var audioOpts = audioSrc ? { file: audioSrc, fadeIn: 1, fadeOut: 1 } : null;
    setStatus('正在初始化 ffmpeg（本地核心，无需联网）…');
    Promise.resolve(b.composeMP4(vSources, W, H, function (msg) { setStatus(msg); }, audioOpts))
      .then(function () { setStatus('MP4 已下载 ✓'); })
      .catch(function (err) { setStatus('合成失败：' + (err && err.message ? err.message : err)); });
  });

  /* ---------- 参数脏状态 + 显式保存 ---------- */
  // 不再自动保存：任何调参都标记“脏”，由外壳右上角「保存」按钮统一落库
  // （字体/缩放/玻璃框/背景图/内容JSON/分辨率/背景视频/背景音乐）。
  // 视频/音频选择后即时预览，并异步上传到本地服务器持久化，刷新后凭 URL 自动恢复。
  function curName() {
    return (window.__posterName || '').trim();
  }
  // 构建当前状态对象（供外壳保存时读取实时值）
  function buildState() {
    return {
      font: elFont.value, zoom: elZoom.value,
      color: elColor.value, alpha: elAlpha.value, blur: elBlur.value,
      bgImage: lastBgImage || '',
      content: elJson.value || '',
      res: elRes.value || '1080',
      // 视频/音频持久化为已上传的 URL（刷新后可凭 URL 重新加载预览与合成）
      videos: currentVideoSources.map(function (s) { return s.url; }).filter(Boolean),
      audio: currentAudioSource ? (currentAudioSource.url || '') : '',
      savedAt: Date.now()
    };
  }
  window.__getState = buildState;
  // 调参时只标记脏，不写库（写库由外壳 saveNow 触发）
  function markDirty() {
    if (window.__markDirty) window.__markDirty();
  }
  function extOf(name) {
    var m = /\.([a-z0-9]+)$/i.exec(name || '');
    return m ? m[1].toLowerCase() : '';
  }
  // 上传媒体到本地服务器（原始二进制 POST），成功后把返回的 url 写回对应 source。
  // 上传在后台进行，保存前由外壳 await window.__flushUploads() 确保全部完成再落库。
  function uploadMedia(file, kind, idx) {
    var ext = extOf(file.name);
    var name = curName();
    if (!ext) { setStatus('无法识别文件类型，未保存：' + file.name); return Promise.resolve(null); }
    if (!name) { setStatus('未选定海报，媒体无法保存'); return Promise.resolve(null); }
    var p = fetch('/api/media?name=' + encodeURIComponent(name) +
                  '&kind=' + kind + '&idx=' + idx + '&ext=' + encodeURIComponent(ext),
                  { method: 'POST', body: file })
      .then(function (r) { return r.json(); })
      .then(function (d) {
        if (!d || !d.ok) throw new Error(d && d.error ? d.error : '上传失败');
        return d.url;
      })
      .then(function (url) {
        if (kind === 'audio') {
          if (currentAudioSource) currentAudioSource.url = url;
          elAudioInfo.textContent = '♪ ' + ((currentAudioSource && currentAudioSource.file && currentAudioSource.file.name) || '音频') + '（已保存，刷新不丢失）';
        } else {
          var s = currentVideoSources[idx];
          if (s) s.url = url;
          var done = currentVideoSources.filter(function (x) { return x.url; }).length;
          elVidInfo.textContent = '已选择 ' + currentVideoSources.length + ' 个视频（' + done + '/' + currentVideoSources.length + ' 已保存）';
        }
        return url;
      })
      .catch(function (err) {
        setStatus('媒体保存失败（' + (err && err.message ? err.message : err) + '），仅当前会话可用');
        return null;
      });
    pendingUploads.push(p);
    p.finally(function () { pendingUploads = pendingUploads.filter(function (x) { return x !== p; }); });
    return p;
  }
  // 供外壳保存前等待所有上传完成（保证 buildState 已拿到 url）
  window.__flushUploads = function () { return Promise.all(pendingUploads); };
  function restoreState(b, onDone) {
    var name = curName();
    function done() { if (onDone) onDone(); }
    if (!name) { done(); return; }
    fetch('/api/posters/settings?name=' + encodeURIComponent(name), { cache: 'no-store' })
      .then(function (r) { return r.ok ? r.json() : { settings: {} }; })
      .then(function (data) { applySaved(b, data.settings || {}); })
      .catch(function () {})
      .then(done);   // 无论成功/失败都淡入，避免一直黑屏
  }
  function applySaved(b, s) {
    if (!b) return;
    // 字体缩放：有保存用保存，否则读 iframe 当前值（避免强制默认造成跳变）
    var fontPct = (s.font != null && String(s.font) !== '')
      ? (parseInt(s.font, 10) || 0)
      : (b.getFontScale ? b.getFontScale() : 0);
    elFont.value = fontPct; b.setFontScale(fontPct);
    elFontV.textContent = (fontPct > 0 ? '+' : '') + fontPct + '%' + (fontPct === 0 ? '（原始大小）' : '');

    var zoomPct = (s.zoom != null && String(s.zoom) !== '')
      ? (parseInt(s.zoom, 10) || 0)
      : (b.getBgZoom ? b.getBgZoom() : 6);
    elZoom.value = zoomPct; b.setBgZoom(zoomPct);
    elZoomV.textContent = '+' + zoomPct + '%' + (zoomPct === 0 ? '（原始大小）' : '');

    var savedPanel = (s.color != null || s.alpha != null || s.blur != null);
    var panel = savedPanel
      ? { color: s.color || '#000000', alpha: (s.alpha != null ? s.alpha : 50), blur: (s.blur != null ? s.blur : 5) }
      : (b.getPanel ? b.getPanel() : { color: '#000000', alpha: 50, blur: 5 });
    elColor.value = (panel.color && panel.color.indexOf(',') === -1) ? panel.color : rgbToHex(panel.color);
    elAlpha.value = panel.alpha; elBlur.value = panel.blur;
    b.setPanel({ color: hexToRgb(elColor.value), alpha: panel.alpha, blur: panel.blur });
    elAlphaV.textContent = elAlpha.value; elBlurV.textContent = elBlur.value;

    var bg = (typeof s.bgImage === 'string' && s.bgImage)
      ? s.bgImage
      : (b.getBgImage ? b.getBgImage() : '');
    if (bg) { lastBgImage = bg; b.setBgImage(bg); }

    if (typeof s.content === 'string' && s.content) {
      try { var o = JSON.parse(s.content); elJson.value = s.content; b.setConfig(o); b.render(); }
      catch (e) { elJson.value = s.content; }
    } else {
      // 无保存内容：让 JSON 编辑框反映 iframe 当前内容，避免与海报脱节
      try { elJson.value = JSON.stringify(b.getConfig(), null, 2); } catch (e) {}
    }

    if (s.res) elRes.value = String(s.res);

    // 背景视频/音频：用持久化的 URL 重新建立来源并恢复预览
    if (Array.isArray(s.videos) && s.videos.length) {
      currentVideoSources = s.videos.map(function (u) { return { file: null, url: u }; });
      if (b.setVideoFiles) b.setVideoFiles(s.videos);
      elVidInfo.textContent = '已选择 ' + s.videos.length + ' 个视频（已恢复）';
      var vn = $('tb-vid-name'); if (vn) vn.textContent = s.videos.length + ' 个视频';
    } else {
      currentVideoSources = [];
    }
    if (s.audio) {
      currentAudioSource = { file: null, url: s.audio };
      if (b.setAudio) b.setAudio(s.audio, 0, 1, 1);
      elAudioInfo.textContent = '♪ ' + s.audio.split('/').pop() + '（已恢复）';
      var an = $('tb-audio-name'); if (an) an.textContent = s.audio.split('/').pop();
    } else {
      currentAudioSource = null;
    }
    paintSlider(elFont); paintSlider(elZoom); paintSlider(elAlpha); paintSlider(elBlur);
  }

  /* ---------- 海报切换后：抓取桥 + 同步 JSON 编辑框 + 恢复持久化设置 ---------- */
  function syncWithPoster(done) {
    var tries = 0;
    function attempt() {
      var b = bridge();
      if (b && typeof b.getConfig === 'function') {
        try {
          var cfg = b.getConfig();
          elJson.value = JSON.stringify(cfg, null, 2);
          setStatus('已载入当前海报');
        } catch (e) { setStatus(''); }
        if (done) done(b);
        return;
      }
      if (tries++ < 40) setTimeout(attempt, 50); // 最多等 ~2s
      else { setStatus('当前海报未暴露能力桥'); if (done) done(null); }
    }
    attempt();
  }

  viewer.addEventListener('load', function () {
    // 切换/刷新海报时先隐藏预览，等「保存值恢复」完成后再淡入，
    // 避免看到 iframe 烘焙默认 → 保存值 的跳变（如背景缩放 0%→10%）。
    viewer.classList.remove('ready');

    // 重置跨海报的临时状态：媒体来源必须清空，避免上一张海报的视频/音频残留。
    currentVideoSources = [];
    elVidInfo.textContent = '未选择（选后即时预览，刷新后保留）';
    var vidName = $('tb-vid-name'); if (vidName) vidName.textContent = '未选择';
    currentAudioSource = null;
    elAudio.value = '';
    elAudioInfo.textContent = '未选择（选后即时试听，刷新后保留）';
    var audioName = $('tb-audio-name'); if (audioName) audioName.textContent = '未选择';
    elJson.value = '';
    setStatus('');

    // 注意：字体/缩放/玻璃框/颜色等「不再在这里重置为工具默认值」——
    // 否则工具栏滑块会先闪一下默认(如 6%)再跳到保存值。统一由 applySaved 用
    // 保存值（或 iframe 当前值）设置，因此切换海报时滑块直接从「上一张的值」平滑过渡到本张的值。
    var safety = setTimeout(function () { viewer.classList.add('ready'); }, 1500); // 兜底：极端异常也不黑屏
    syncWithPoster(function (b) {
      var reveal = function () { clearTimeout(safety); viewer.classList.add('ready'); };
      if (!b) { reveal(); return; }
      // 恢复完成后再淡入，确保用户看到的第一帧就是保存后的最终状态。
      restoreState(b, reveal);
    });
  });

  // 注：不再保留「脚本晚于 load 执行」的兜底分支——iframe 的 load 事件始终在工具栏监听器
  // 之后触发（src 由外壳异步设置），仅依赖 load 事件即可，避免重复 restore 造成冗余往返。
})();
