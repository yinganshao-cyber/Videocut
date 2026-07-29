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

  var currentVideoFiles = [];   // 背景视频（供 MP4 合成）
  var lastBgImage = "";         // 最近一次上传的背景图 dataURL（用于状态恢复）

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
        '<div class="tb-sub" id="tb-vid-info">未选择（选后即时预览，可用于 MP4 合成）</div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-h"><span class="dot"></span>背景音乐</div>' +
        '<label class="tb-file"><input type="file" id="tb-audio" accept="audio/*" /><span class="tb-file-btn">选择音频</span><span class="tb-file-name" id="tb-audio-name">未选择</span></label>' +
        '<div class="tb-sub" id="tb-audio-info">未选择（选后即时试听，首尾各 1s 渐强/渐弱，用于 MP4 合成）</div>' +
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

  var currentAudioFile = null;   // 背景音乐（供 MP4 合成）

  function setStatus(msg) { elStatus.textContent = msg || ''; }
  function hexToRgb(hex) {
    var h = (hex || '#000000').replace('#', '');
    while (h.length < 6) h = '0' + h;
    return parseInt(h.substring(0, 2), 16) + ',' + parseInt(h.substring(2, 4), 16) + ',' + parseInt(h.substring(4, 6), 16);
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
    saveState();
  });

  elZoom.addEventListener('input', function () {
    var b = bridge(); if (!b) return;
    var pct = parseInt(elZoom.value, 10) || 0;
    b.setBgZoom(pct);
    elZoomV.textContent = '+' + pct + '%' + (pct === 0 ? '（原始大小）' : '');
    paintSlider(elZoom);
    saveState();
  });

  function applyPanel() {
    var b = bridge(); if (!b) return;
    b.setPanel({ color: hexToRgb(elColor.value), alpha: parseInt(elAlpha.value, 10) || 0, blur: parseInt(elBlur.value, 10) || 0 });
    elAlphaV.textContent = elAlpha.value;
    elBlurV.textContent = elBlur.value;
    paintSlider(elAlpha); paintSlider(elBlur);
    saveState();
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
    r.onload = function () { lastBgImage = r.result; b.setBgImage(r.result); setStatus('背景图已更新'); saveState(); };
    r.onerror = function () { setStatus('背景图读取失败'); };
    r.readAsDataURL(file);
  });

  elVid.addEventListener('change', function (e) {
    var b = bridge(); if (!b) return;
    var files = Array.prototype.slice.call((e.target.files) || []);
    currentVideoFiles = files;
    var nameEl = $('tb-vid-name');
    if (!files.length) { if (nameEl) nameEl.textContent = '未选择'; elVidInfo.textContent = '未选择'; return; }
    if (nameEl) nameEl.textContent = files.length === 1 ? files[0].name : files.length + ' 个视频';
    b.setVideoFiles(files);
    elVidInfo.textContent = '已选择 ' + files.length + ' 个视频（即时预览中）';
  });

  function applyAudio() {
    var b = bridge(); if (!b) return;
    if (!currentAudioFile) return;
    if (b.setAudio) b.setAudio(currentAudioFile, 0, 1, 1);
    elAudioInfo.textContent = '♪ ' + currentAudioFile.name + '（首尾各 1s 渐变）';
  }
  elAudio.addEventListener('change', function (e) {
    var b = bridge(); if (!b) return;
    var file = e.target.files && e.target.files[0];
    currentAudioFile = file || null;
    var nameEl = $('tb-audio-name');
    if (!file) {
      if (b.setAudio) b.setAudio(null);          // 清除 → 渐弱停止
      if (nameEl) nameEl.textContent = '未选择';
      elAudioInfo.textContent = '未选择（选后即时试听，首尾各 1s 渐强/渐弱，用于 MP4 合成）';
      return;
    }
    if (nameEl) nameEl.textContent = file.name;
    applyAudio();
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
      } catch (err) {
        setStatus('JSON 解析失败：' + err.message);
      }
    }, 300);
  });

  elMp4.addEventListener('click', function () {
    var b = bridge(); if (!b) { setStatus('海报未就绪'); return; }
    if (!currentVideoFiles.length) { setStatus('请先选择至少一个背景视频'); return; }
    var W = parseInt(elRes.value, 10) || 1080;
    var cfg = b.getConfig() || {};
    var H = Math.round(W * (cfg.height || 1216) / (cfg.width || 684));
    var audioOpts = currentAudioFile
      ? { file: currentAudioFile, fadeIn: 1, fadeOut: 1 }
      : null;
    setStatus('正在初始化 ffmpeg（本地核心，无需联网）…');
    Promise.resolve(b.composeMP4(currentVideoFiles, W, H, function (msg) { setStatus(msg); }, audioOpts))
      .then(function () { setStatus('MP4 已下载 ✓'); })
      .catch(function (err) { setStatus('合成失败：' + (err && err.message ? err.message : err)); });
  });

  /* ---------- 参数持久化（抗 WorkBuddy 预览反复 reload 导致的“调参被重置”） ---------- */
  // 以当前 iframe 海报名为 key，把字体/缩放/玻璃框/背景图存入 sessionStorage；
  // iframe 每次加载完成后自动恢复，使任何来源的重载都不会让已调参数“丢失”。
  function posterKey() {
    try { return new URL(viewer.src).pathname.replace(/^\//, '').split('?')[0]; } catch (e) { return ''; }
  }
  function saveState() {
    try {
      var k = posterKey();
      if (!k || k.indexOf('blank') === 0) return;   // about:blank / 无海报
      sessionStorage.setItem('p9x16:v2:' + k, JSON.stringify({
        font: elFont.value, zoom: elZoom.value,
        color: elColor.value, alpha: elAlpha.value, blur: elBlur.value,
        bgImage: lastBgImage
      }));
    } catch (e) {}
  }
  function restoreState(b) {
    try {
      var k = posterKey();
      if (!k || k.indexOf('blank') === 0) return;
      var raw = sessionStorage.getItem('p9x16:v2:' + k);
      if (!raw) return;
      var s = JSON.parse(raw);
      var pct = parseInt(s.font, 10) || 0;
      elFont.value = pct; b.setFontScale(pct);
      elFontV.textContent = (pct > 0 ? '+' : '') + pct + '%' + (pct === 0 ? '（原始大小）' : '');
      var z = parseInt(s.zoom, 10) || 0;
      elZoom.value = z; b.setBgZoom(z);
      elZoomV.textContent = '+' + z + '%' + (z === 0 ? '（原始大小）' : '');
      elColor.value = s.color || '#000000';
      elAlpha.value = s.alpha || 50;
      elBlur.value = s.blur || 5;
      b.setPanel({ color: hexToRgb(elColor.value), alpha: parseInt(elAlpha.value, 10) || 0, blur: parseInt(elBlur.value, 10) || 0 });
      elAlphaV.textContent = elAlpha.value; elBlurV.textContent = elBlur.value;
      if (s.bgImage) { lastBgImage = s.bgImage; b.setBgImage(s.bgImage); }
    } catch (e) {}
  }

  /* ---------- 海报切换后：抓取桥 + 同步 JSON 编辑框 ---------- */
  function syncWithPoster() {
    var tries = 0;
    function attempt() {
      var b = bridge();
      if (b && typeof b.getConfig === 'function') {
        try {
          var cfg = b.getConfig();
          elJson.value = JSON.stringify(cfg, null, 2);
          setStatus('已载入当前海报');
        } catch (e) { setStatus(''); }
        return;
      }
      if (tries++ < 40) setTimeout(attempt, 50); // 最多等 ~2s
      else setStatus('当前海报未暴露能力桥');
    }
    attempt();
  }

  viewer.addEventListener('load', function () {
    // 重置跨海报的临时状态（每张海报的桥都从原始比例起步）
    currentVideoFiles = [];
    elVidInfo.textContent = '未选择（选后即时预览，可用于 MP4 合成）';
    var vidName = $('tb-vid-name'); if (vidName) vidName.textContent = '未选择';
    currentAudioFile = null;
    elAudio.value = '';
    elAudioInfo.textContent = '未选择（选后即时试听，首尾各 1s 渐强/渐弱，用于 MP4 合成）';
    var audioName = $('tb-audio-name'); if (audioName) audioName.textContent = '未选择';
    elFont.value = 0; elFontV.textContent = '0%（原始大小）';
    elZoom.value = 6; elZoomV.textContent = '+6%';
    elColor.value = '#000000'; elAlpha.value = 50; elAlphaV.textContent = '50';
    elBlur.value = 5; elBlurV.textContent = '5';
    elJson.value = '';
    setStatus('');
    syncWithPoster();
    var b = bridge();
    if (b) {
      // 先套用工具默认（字体0 / 背景缩放6% / 玻璃框透明度50%·模糊5px），
      // 再让 restoreState 用上次保存值覆盖（若有），保证默认真正生效。
      b.setFontScale(0);
      b.setBgZoom(6);
      b.setPanel({ color: hexToRgb(elColor.value), alpha: 50, blur: 5 });
      restoreState(b);
    }
    paintSlider(elFont); paintSlider(elZoom); paintSlider(elAlpha); paintSlider(elBlur);
  });

  // 若 iframe 已经加载完成（脚本晚于 load 执行）
  if (viewer.contentWindow && viewer.contentDocument && viewer.contentDocument.readyState === 'complete') {
    syncWithPoster();
  }
})();
