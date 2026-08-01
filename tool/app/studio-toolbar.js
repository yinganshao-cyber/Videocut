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

  var currentVideoSources = []; // 背景视频来源 [{file, url}]，url 为 /file?p= 引用
  var currentBgImageSource = null; // 背景图来源（/file?p= 引用）；null = 默认无背景图
  var pendingUploads = [];      // 进行中的媒体上传 Promise（保存前需 flush 再落库）

  /* ---------- 构建工具栏 DOM ---------- */
  panelHost.innerHTML =
    '<div class="tb">' +
      '<div class="tb-sec">' +
        '<div class="tb-head-row">' +
          '<div class="tb-h"><span class="dot"></span>字体缩放</div>' +
          '<input type="range" id="tb-font" min="-20" max="30" value="0" />' +
          '<span class="tb-rowval" id="tb-font-v">0%</span>' +
        '</div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-head-row">' +
          '<div class="tb-h"><span class="dot"></span>背景缩放</div>' +
          '<input type="range" id="tb-zoom" min="0" max="20" value="6" />' +
          '<span class="tb-rowval" id="tb-zoom-v">+6%</span>' +
        '</div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-grp-title"><span class="dot"></span>玻璃框</div>' +
        '<div class="tb-row">' +
          '<span class="tb-rlab">颜色</span>' +
          '<input type="color" id="tb-color" value="#000000" />' +
        '</div>' +
        '<div class="tb-row">' +
          '<span class="tb-rlab">透明度</span>' +
          '<input type="range" id="tb-alpha" min="0" max="100" value="50" />' +
          '<span class="tb-rval"><span id="tb-alpha-v">50</span>%</span>' +
        '</div>' +
        '<div class="tb-row">' +
          '<span class="tb-rlab">模糊</span>' +
          '<input type="range" id="tb-blur" min="0" max="40" value="5" />' +
          '<span class="tb-rval"><span id="tb-blur-v">5</span>px</span>' +
        '</div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-head-row">' +
          '<div class="tb-h"><span class="dot"></span>背景图</div>' +
          '<div class="tb-dd" id="tb-bgimg"></div>' +
        '</div>' +
        '<div class="tb-sub"></div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-head-row">' +
          '<div class="tb-h"><span class="dot"></span>背景视频</div>' +
          '<div class="tb-dd" id="tb-vid" data-multiple="1"></div>' +
        '</div>' +
        '<div class="tb-sub" id="tb-vid-info"></div>' +
      '</div>' +

      '<div class="tb-sec">' +
        '<div class="tb-head-row">' +
          '<div class="tb-h"><span class="dot"></span>背景音乐</div>' +
          '<div class="tb-dd" id="tb-audio"></div>' +
        '</div>' +
        '<div class="tb-sub" id="tb-audio-info"></div>' +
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
  var elBgImg = null, elVid = null, elVidInfo = $('tb-vid-info');
  var elAudio = null, elAudioInfo = $('tb-audio-info');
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
    elFontV.textContent = (pct > 0 ? '+' : '') + pct + '%';
    paintSlider(elFont);
    markDirty();
  });

  elZoom.addEventListener('input', function () {
    var b = bridge(); if (!b) return;
    var pct = parseInt(elZoom.value, 10) || 0;
    b.setBgZoom(pct);
    elZoomV.textContent = '+' + pct + '%';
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

  // 背景图 / 背景视频 / 背景音乐 的选择不再用原生 <select>，
  // 改为与产品暗金风格一致的自定义下拉组件（见下方 MediaDropdown 实现）：
  // 背景图、背景音乐为单选；背景视频为多选（每项带金色勾选框，可叠加多个）。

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
      bgImage: currentBgImageSource || '',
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
          elAudioInfo.textContent = (currentAudioSource && currentAudioSource.file || '').replace(/.*[\\/]/, '');
        } else {
          var s = currentVideoSources[idx];
          if (s) s.url = url;
          var done = currentVideoSources.filter(function (x) { return x.url; }).length;
          elVidInfo.textContent = currentVideoSources.length + ' 个视频';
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

  /* ---------- 媒体库下拉（文件夹锁定：images / videos / music）---------- */
  // 三个下拉框各自固定读取对应文件夹的媒体文件，选择后以 /file?p=<绝对路径> 引用，
  // 保存海报时只存路径、不复制媒体文件（零复制媒体库）。
  function escAttr(s) {
    return String(s).replace(/&/g, "&amp;").replace(/"/g, "&quot;")
                    .replace(/</g, "&lt;").replace(/>/g, "&gt;");
  }
  function pathRef(abs) { return "/file?p=" + encodeURIComponent(abs); }
  function decodeFileUrl(url) {
    if (typeof url !== "string") return "";
    var m = /^\/file\?p=(.+)$/.exec(url);
    if (!m) return "";
    try { return decodeURIComponent(m[1]); } catch (e) { return ""; }
  }
  /* ---------- 媒体库自定义下拉（文件夹锁定：images / videos / music）---------- */
  // 与产品暗金风格统一：暗色玻璃面板 + 金色高亮，点击外部自动关闭。
  // 背景图 / 背景音乐：单选（点选即生效）；背景视频：多选（每项金框勾选，可叠加多个）。
  // 选中后统一以 /file?p=<绝对路径> 引用，保存海报只存路径、不复制媒体（零复制媒体库）。
  var _openDropdown = null; // 当前打开的下拉（用于点击外部关闭）

  function MediaDropdown(container, opts) {
    var self = this;
    this.container = container;
    this.folder = opts.folder;
    this.multiple = !!opts.multiple;
    this.labelOne = opts.labelOne || '';   // 单选触发器的简洁数量文案（如「1个音乐」），为空则回退显示文件名
    this.onChange = opts.onChange || function () {};
    this.entries = [];
    this.selected = [];   // 选中的绝对路径数组
    this.open = false;

    container.classList.add('tb-dd');
    this.trigger = document.createElement('div');
    this.trigger.className = 'tb-dd-trigger';
    this.trigger.innerHTML =
      '<span class="tb-dd-label">（默认）</span>' +
      '<svg class="tb-dd-caret" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.6" stroke-linecap="round" stroke-linejoin="round"><path d="M6 9l6 6 6-6"/></svg>';
    this.labelEl = this.trigger.querySelector('.tb-dd-label');
    this.panel = document.createElement('div');
    this.panel.className = 'tb-dd-panel';
    this.panel.style.display = 'none';
    container.appendChild(this.trigger);
    container.appendChild(this.panel);

    this.trigger.addEventListener('click', function (e) { e.stopPropagation(); self.toggle(); });
    document.addEventListener('click', function (e) {
      if (_openDropdown && !_openDropdown.container.contains(e.target)) _openDropdown.close();
    });

    this.load();
  }
  MediaDropdown.prototype._ico = function (type) {
    if (type === 'audio') return '♪';
    if (type === 'video') return '🎬';
    return '🖼';
  };
  MediaDropdown.prototype.load = function () {
    var self = this;
    fetch('/api/media-folder?folder=' + encodeURIComponent(this.folder))
      .then(function (r) { return r.json(); })
      .then(function (d) {
        self.entries = (d && d.ok && !d.missing && d.entries) ? d.entries : [];
        self.render();
      })
      .catch(function () { self.entries = []; self.render(); });
  };
  MediaDropdown.prototype.render = function () {
    var self = this;
    this.panel.innerHTML = '';

    var head = document.createElement('div');
    head.className = 'tb-dd-head';
    var def = document.createElement('div');
    def.className = 'tb-dd-item' + (this.selected.length ? '' : ' selected');
    def.innerHTML = '<span class="tb-dd-ico">⟲</span><span class="tb-dd-name">（默认）</span>';
    def.addEventListener('click', function (e) { e.stopPropagation(); self.clear(); self.close(); });
    head.appendChild(def);
    if (this.multiple && this.selected.length) {
      var clr = document.createElement('span');
      clr.className = 'tb-dd-clear';
      clr.textContent = '清空';
      clr.addEventListener('click', function (e) { e.stopPropagation(); self.clear(); });
      head.appendChild(clr);
    }
    this.panel.appendChild(head);

    if (!this.entries.length) {
      var empty = document.createElement('div');
      empty.className = 'tb-dd-empty';
      empty.textContent = '媒体库为空（' + this.folder + '）';
      this.panel.appendChild(empty);
      this.updateLabel();
      return;
    }
    this.entries.forEach(function (e) {
      var item = document.createElement('div');
      var isSel = self.selected.indexOf(e.abs) >= 0;
      item.className = 'tb-dd-item' + (isSel ? ' selected' : '');
      var left = self.multiple
        ? '<span class="tb-dd-check"><svg width="10" height="10" viewBox="0 0 24 24" fill="none" stroke="#2a200d" stroke-width="3.6" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg></span>'
        : '<span class="tb-dd-ico">' + self._ico(e.type) + '</span>';
      item.innerHTML = left + '<span class="tb-dd-name">' + escAttr(e.name) + '</span>';
      item.addEventListener('click', function (ev) { ev.stopPropagation(); self.toggleItem(e.abs); });
      self.panel.appendChild(item);
    });
    this.updateLabel();
  };
  MediaDropdown.prototype.toggleItem = function (abs) {
    var i = this.selected.indexOf(abs);
    if (this.multiple) {
      if (i >= 0) this.selected.splice(i, 1); else this.selected.push(abs);
      this.render();
      this.emit();
    } else {
      this.selected = [abs];
      this.render();
      this.emit();
      this.close();
    }
  };
  MediaDropdown.prototype.toggle = function () { this.open ? this.close() : this.openPanel(); };
  MediaDropdown.prototype.openPanel = function () {
    if (_openDropdown && _openDropdown !== this) _openDropdown.close();
    this.open = true; this.container.classList.add('open');
    this.panel.style.display = 'block'; _openDropdown = this;
  };
  MediaDropdown.prototype.close = function () {
    this.open = false; this.container.classList.remove('open');
    this.panel.style.display = 'none'; if (_openDropdown === this) _openDropdown = null;
  };
  MediaDropdown.prototype.emit = function () {
    if (this.folder === 'videos') {
      currentVideoSources = this.selected.map(function (a) { return { file: null, url: pathRef(a) }; });
    } else if (this.folder === 'music') {
      currentAudioSource = this.selected.length ? { file: null, url: pathRef(this.selected[0]) } : null;
    } else if (this.folder === 'images') {
      currentBgImageSource = this.selected.length ? pathRef(this.selected[0]) : null;
    }
    this.updateLabel();
    this.onChange(this.selected.slice());
  };
  MediaDropdown.prototype.setSelected = function (absList) {
    // 仅更新 UI 与内部状态，不触发 onChange（用于恢复持久化设置，避免二次写库/误标脏）
    this.selected = (absList || []).filter(function (a) { return !!a; });
    this.render();
  };
  MediaDropdown.prototype.clear = function () {
    this.selected = [];
    this.render();
    this.emit();
  };
  MediaDropdown.prototype.updateLabel = function () {
    var self = this;
    function base(a) { return a.split(/[\\/]/).pop(); }
    if (!this.selected.length) {
      this.labelEl.textContent = '（默认）';
      this.trigger.title = '';
      return;
    }
    if (this.multiple) {
      if (this.selected.length === 1) {
        this.labelEl.textContent = this.labelOne || base(this.selected[0]);
        this.trigger.title = base(this.selected[0]);
      } else {
        this.labelEl.textContent = '已选 ' + this.selected.length + ' 个';
        this.trigger.title = this.selected.map(base).join('、');
      }
    } else {
      this.labelEl.textContent = this.labelOne || base(this.selected[0]);
      this.trigger.title = base(this.selected[0]);
    }
  };

  // 实例化三个媒体库下拉（文件夹锁定，互不越界）
  elBgImg = new MediaDropdown($('tb-bgimg'), {
    folder: 'images', multiple: false, labelOne: '1张图片',
    onChange: function (absList) {
      var b = bridge(); if (!b) return;
      var abs = absList[0] || '';
      if (!abs) { b.setBgImage(''); setStatus('已恢复默认背景（无背景图）'); }
      else { b.setBgImage(pathRef(abs)); setStatus('背景图：' + abs.split(/[\\/]/).pop()); }
      markDirty();
    }
  });
  elVid = new MediaDropdown($('tb-vid'), {
    folder: 'videos', multiple: true,
    onChange: function (absList) {
      var b = bridge(); if (!b) return;
      var urls = absList.map(pathRef);
      if (b.setVideoFiles) b.setVideoFiles(urls);
      if (!urls.length) elVidInfo.textContent = '';
      else elVidInfo.textContent = urls.length + ' 个视频';
      setStatus(urls.length ? ('已选 ' + urls.length + ' 个视频') : '已清空背景视频');
      markDirty();
    }
  });
  elAudio = new MediaDropdown($('tb-audio'), {
    folder: 'music', multiple: false, labelOne: '',
    onChange: function (absList) {
      var b = bridge(); if (!b) return;
      var abs = absList[0] || '';
      if (!abs) {
        if (b.setAudio) b.setAudio(null);
        elAudioInfo.textContent = '';
        setStatus('已清空背景音乐');
      } else {
        if (b.setAudio) b.setAudio(pathRef(abs), 0, 1, 1);
        elAudioInfo.textContent = abs.replace(/.*[\\/]/, '');
        setStatus('已选音频');
      }
      markDirty();
    }
  });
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
    elFontV.textContent = (fontPct > 0 ? '+' : '') + fontPct + '%';

    var zoomPct = (s.zoom != null && String(s.zoom) !== '')
      ? (parseInt(s.zoom, 10) || 0)
      : (b.getBgZoom ? b.getBgZoom() : 6);
    elZoom.value = zoomPct; b.setBgZoom(zoomPct);
    elZoomV.textContent = '+' + zoomPct + '%';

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
    if (bg) {
      currentBgImageSource = bg;
      b.setBgImage(bg);
      elBgImg.setSelected([decodeFileUrl(bg)]);
    } else {
      currentBgImageSource = null;
      elBgImg.setSelected([]);
    }

    if (typeof s.content === 'string' && s.content) {
      try { var o = JSON.parse(s.content); elJson.value = s.content; b.setConfig(o); b.render(); }
      catch (e) { elJson.value = s.content; }
    } else {
      // 无保存内容：让 JSON 编辑框反映 iframe 当前内容，避免与海报脱节
      try { elJson.value = JSON.stringify(b.getConfig(), null, 2); } catch (e) {}
    }

    if (s.res) elRes.value = String(s.res);

    // 背景视频/音频：优先用持久化的 URL 恢复；无持久化时回退到海报自身烘焙的默认值
    // （生成技能在海报末尾调用 setVideoFiles/setAudio 写入），使「背景视频/音乐作为海报默认值」
    // 在切换/刷新后仍被工具栏识别，可用于 MP4 合成与后续「保存」落库。
    if (Array.isArray(s.videos) && s.videos.length) {
      var vAbs = s.videos.map(decodeFileUrl).filter(Boolean);
      currentVideoSources = vAbs.map(function (a) { return { file: null, url: pathRef(a) }; });
      if (b.setVideoFiles) b.setVideoFiles(vAbs.map(pathRef));
      elVidInfo.textContent = vAbs.length + ' 个视频';
      elVid.setSelected(vAbs);
    } else {
      var bakedV = (b.getVideos && b.getVideos()) || [];
      if (bakedV.length) {
        var bvAbs = bakedV.map(decodeFileUrl).filter(Boolean);
        currentVideoSources = bvAbs.map(function (a) { return { file: null, url: pathRef(a) }; });
        if (b.setVideoFiles) b.setVideoFiles(bakedV);
        elVidInfo.textContent = bvAbs.length + ' 个视频';
        elVid.setSelected(bvAbs);
      } else {
        currentVideoSources = [];
        elVidInfo.textContent = '';
        elVid.setSelected([]);
      }
    }
    if (s.audio) {
      currentAudioSource = { file: null, url: s.audio };
      if (b.setAudio) b.setAudio(s.audio, 0, 1, 1);
      elAudioInfo.textContent = (decodeFileUrl(s.audio) || '').replace(/.*[\\/]/, '');
      elAudio.setSelected([decodeFileUrl(s.audio)]);
    } else {
      var bakedA = (b.getAudio && b.getAudio()) || '';
      if (bakedA) {
        currentAudioSource = { file: null, url: bakedA };
        if (b.setAudio) b.setAudio(bakedA, 0, 1, 1);
        elAudioInfo.textContent = (bakedA || '').replace(/.*[\\/]/, '');
        elAudio.setSelected([decodeFileUrl(bakedA)]);
      } else {
        currentAudioSource = null;
        elAudio.setSelected([]);
      }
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
    // 避免看到 iframe 烘焙默认 → 保存值 的跳变（如背景缩放 6%→保存值）。
    viewer.classList.remove('ready');

    // 重置跨海报的临时状态：媒体来源必须清空，避免上一张海报的视频/音频残留。
    currentVideoSources = [];
    elVidInfo.textContent = '';
    elVid.setSelected([]);
    currentAudioSource = null;
    elAudioInfo.textContent = '';
    elAudio.setSelected([]);
    currentBgImageSource = null;
    elBgImg.setSelected([]);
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
