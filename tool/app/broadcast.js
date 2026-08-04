/* broadcast.js — 播报模式核心控制器（与海报模式零耦合）
 * 功能：上传/时间轴剪辑/画布预览/拖动缩放/出现退出效果/SRT识别/保存加载。
 * 依赖：broadcast-srt.js（全局 BroadcastSRT）、broadcast-export.js（全局 BroadcastExport，可选）。
 */
(function () {
  "use strict";
  var TRACK_ORDER = ["video", "audio", "voice", "subtitle"];
  var TRACK_LABEL = { video: "视频/图片", audio: "背景音乐", voice: "播报语音", subtitle: "字幕" };
  var EFFECTS = [
    { v: "none", t: "无" },
    { v: "fade", t: "淡入淡出" },
    { v: "slide-up", t: "上滑" },
    { v: "slide-left", t: "左滑" },
    { v: "scale-in", t: "缩放" }
  ];
  var SW = 360, SH = 640; // 画布显示尺寸（9:16）
  var idSeq = 0;

  /* ---------------- 状态 ---------------- */
  function emptyState() {
    return {
      name: "未命名播报",
      width: 1080, height: 1920,
      tracks: { video: [], audio: [], voice: [], subtitle: [] },
      duration: 5, playhead: 0, playing: false,
      selected: null, selExtra: []
    };
  }
  var S = emptyState();
  var appReady = false; // 初始化完成前不触发自动保存，避免误报失败

  /* ---------------- DOM ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var stage = $("stage"), baseLayer = $("baseLayer"), baseVideo = $("baseVideo"),
      baseImage = $("baseImage"), overlayLayer = $("overlayLayer"), canvasHint = $("canvasHint");
  var audioEl = document.createElement("audio"), voiceEl = document.createElement("audio");
  audioEl.style.display = "none"; voiceEl.style.display = "none"; document.body.appendChild(audioEl); document.body.appendChild(voiceEl);
  var tracksEl = $("tracks"), rulerEl = $("ruler"), scrollArea = $("scrollArea"),
      playheadEl = $("playhead"), propsEl = $("props"), mediaListEl = $("mediaList"), projListEl = $("projList");
  var PPS = 36; // px per second
  var LANE_H = 74; // 每条轨道高度（须与 CSS .track height 一致）

  /* ---------------- 画布自适应尺寸（9:16 贴合可用区域） ----------------
   * 画布编辑区高度随时可拖动分隔条变化，stage 需重新计算为可用空间内最大的 9:16 矩形，
   * 并同步更新 SW/SH，使 applyEffect 的位移、字幕 fontSize 等按真实像素计算。 */
  function fitStage() {
    var wrap = $("stageWrap");
    if (!wrap) return;
    var pad = 18; // 与 CSS #stageWrap padding 一致
    var availW = Math.max(80, wrap.clientWidth - pad * 2);
    var availH = Math.max(80, wrap.clientHeight - pad * 2);
    var ratio = 9 / 16;
    var w = availH * ratio, h = availH;
    if (w > availW) { w = availW; h = availW / ratio; }
    SW = Math.max(120, Math.floor(w));
    SH = Math.max(213, Math.floor(h));
    stage.style.width = SW + "px";
    stage.style.height = SH + "px";
    renderCanvasAt(S.playhead); // 刷新变换/字幕字号（依赖 SW/SH）
  }

  /* 布局未就绪（clientWidth/Height 暂为 0，如首帧/无头环境）时，按帧重试直到有真实尺寸 */
  function scheduleFit(tries) {
    tries = tries || 0;
    fitStage();
    var wrap = $("stageWrap");
    if (wrap && (wrap.clientWidth < 40 || wrap.clientHeight < 40) && tries < 24) {
      requestAnimationFrame(function () { scheduleFit(tries + 1); });
    }
  }

  /* ---------------- 画布 ↔ 时间轴 分隔条拖动 ---------------- */
  function bindDivider() {
    var div = $("divider"), tl = $("timeline");
    if (!div || !tl) return;
    var drag = false;
    function move(e) {
      if (!drag) return;
      var h = clamp(window.innerHeight - e.clientY - 2, 200, window.innerHeight - 240);
      tl.style.height = h + "px";
      div.classList.add("active");
      fitStage(); // 画布区高度随之变化，重新自适应
    }
    function up() {
      if (!drag) return;
      drag = false; div.classList.remove("active"); document.body.style.cursor = "";
    }
    div.addEventListener("mousedown", function (e) { drag = true; document.body.style.cursor = "row-resize"; e.preventDefault(); });
    window.addEventListener("mousemove", move);
    window.addEventListener("mouseup", up);
  }

  /* ---------------- 模式切换（与海报模式统一跳转） ----------------
   * 本页即「播报模式」：点 broadcast 仅关闭菜单，点 poster 直接跳转海报页。
   * 跳转判断基于「本页身份」(CURRENT)，不依赖 localStorage，避免卡死；
   * 切换时写回 localStorage，保证跨页记忆一致。 */
  function bindModeSwitch() {
    var ms = $("modeSelect"), mb = $("modeBtn"), mm = $("modeMenu");
    if (!ms) return;
    var CURRENT = "broadcast";
    function setOpen(v) { ms.classList.toggle("open", v); mb.setAttribute("aria-expanded", v ? "true" : "false"); }
    mb.addEventListener("click", function (e) { e.stopPropagation(); setOpen(!ms.classList.contains("open")); });
    mm.querySelectorAll(".mode-item").forEach(function (it) {
      it.addEventListener("click", function (e) {
        e.stopPropagation();
        var m = it.dataset.mode;
        try { localStorage.setItem("shanjian.mode", m); } catch (e2) {}
        if (m === CURRENT) { setOpen(false); return; }   // 已在本页
        if (m === "poster") { location.href = "/poster-studio.html"; return; }
        setOpen(false);
      });
    });
    document.addEventListener("click", function (e) { if (ms.classList.contains("open") && !ms.contains(e.target)) setOpen(false); });
  }

  /* ---------------- 工具 ---------------- */
  function uid() { return "c" + (++idSeq); }
  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
  function fmt(sec) {
    sec = Math.max(0, sec);
    var m = Math.floor(sec / 60), s = sec - m * 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s.toFixed(1);
  }
  function toast(msg) {
    var t = $("toast"); t.textContent = msg; t.classList.add("show");
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove("show"); }, 1800);
  }
  function recomputeDuration() {
    var max = 5;
    TRACK_ORDER.forEach(function (tk) {
      S.tracks[tk].forEach(function (c) { if (c.end > max) max = c.end; });
    });
    S.duration = max;
    if (S.playhead > max) S.playhead = max;
  }
  function activeClip(track, t) {
    var arr = S.tracks[track];
    for (var i = 0; i < arr.length; i++) { var c = arr[i]; if (t >= c.start && t < c.end) return c; }
    return null;
  }
  function getClip(track, id) {
    var arr = S.tracks[track];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) return arr[i];
    return null;
  }
  function selectedClip() {
    if (!S.selected) return null;
    return getClip(S.selected.track, S.selected.id);
  }

  /* ---------------- 状态提示 ---------------- */
  function showStatus(text, pct) {
    var el = $("status");
    el.classList.remove("hidden");
    $("statusText").textContent = text || "";
    $("statusBar").style.width = (pct == null ? 0 : Math.round(pct * 100)) + "%";
  }
  function hideStatus() { $("status").classList.add("hidden"); }

  /* ---------------- 上传 ---------------- */
  function fileDuration(file, kind) {
    return new Promise(function (res) {
      if (kind === "image") { res(5); return; }
      var el = (kind === "audio" || kind === "voice") ? document.createElement("audio") : document.createElement("video");
      el.preload = "metadata";
      el.onloadedmetadata = function () { var d = el.duration && isFinite(el.duration) ? el.duration : 5; URL.revokeObjectURL(el.src); res(d); };
      el.onerror = function () { res(5); };
      el.src = URL.createObjectURL(file);
    });
  }
  function uploadFile(file, kind) {
    var ext = (file.name.split(".").pop() || "bin").toLowerCase();
    return fetch("/api/broadcast/upload?kind=" + kind + "&ext=" + ext, { method: "POST", body: file })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (!j.ok) throw new Error(j.error || "上传失败"); return j; });
  }
  function appendClip(track, clip) {
    var arr = S.tracks[track];
    if (arr.length) {
      var last = arr[arr.length - 1];
      clip.start = last.end;
      clip.end = clip.start + (clip.end - clip.start);
    } else {
      clip.start = 0; clip.end = clip.end - clip.start; // already absolute
    }
    arr.push(clip);
    recomputeDuration();
  }
  function placeAt(track, clip) {
    // 放入轨道（首次从 0 开始；追加则接在末尾）
    var arr = S.tracks[track];
    var dur = clip.end - clip.start;
    if (arr.length) { clip.start = arr[arr.length - 1].end; clip.end = clip.start + dur; }
    else { clip.start = 0; clip.end = dur; }
    arr.push(clip);
    recomputeDuration();
  }

  function addVideoImage(file) {
    var kind = file.type.indexOf("image") === 0 ? "image" : "video";
    showStatus("上传" + (kind === "image" ? "图片" : "视频") + "…");
    return fileDuration(file, kind).then(function (dur) {
      return uploadFile(file, kind).then(function (j) {
        var clip = {
          id: uid(), track: "video", kind: kind, src: j.url, label: file.name,
          start: 0, end: dur, effectIn: "none", effectOut: "none",
          transform: { x: 0, y: 0, scale: 1, rot: 0 }
        };
        placeAt("video", clip);
        hideStatus(); toast("已添加" + (kind === "image" ? "图片" : "视频") + "片段");
        renderAll(); scheduleAutoSave();
      });
    }).catch(function (e) { hideStatus(); toast("视频/图片上传失败：" + e.message); });
  }
  function addAudioVoice(file, track) {
    showStatus("上传" + (track === "voice" ? "语音" : "音乐") + "…");
    return fileDuration(file, track).then(function (dur) {
      return uploadFile(file, track).then(function (j) {
        var clip = {
          id: uid(), track: track, kind: track, src: j.url, label: file.name,
          start: 0, end: dur, effectIn: "fade", effectOut: "fade"
        };
        placeAt(track, clip);
        hideStatus(); toast("已添加" + (track === "voice" ? "语音" : "音乐") + "片段");
        renderAll(); scheduleAutoSave();
      });
    }).catch(function (e) { hideStatus(); toast((track === "voice" ? "语音" : "音乐") + "上传失败：" + e.message); });
  }
  /* 字幕可选字体（常见好看的字体，带跨平台 fallback 链；英文在前、中文随后） */
  function subFontOptions() {
    return [
      { name: "默认（跟随系统）", css: "" },
      { name: "现代黑体 · 苹方/雅黑", css: "PingFang SC, Microsoft YaHei, Hiragino Sans GB, sans-serif" },
      { name: "思源黑体 · Noto Sans", css: "Source Han Sans SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif" },
      { name: "黑体 · 思源等宽感", css: "SimHei, Heiti SC, Microsoft YaHei, sans-serif" },
      { name: "圆润 · 幼圆/圆体", css: "Yuanti SC, YouYuan, Microsoft YaHei, sans-serif" },
      { name: "楷体 · 书法", css: "KaiTi, STKaiti, SimSun, serif" },
      { name: "宋体 · 报刊", css: "SimSun, Songti SC, Georgia, serif" },
      { name: "仿宋 · 公文", css: "FangSong, STFangsong, SimSun, serif" },
      { name: "行楷 · 潇洒", css: "STXingkai, Xingkai SC, KaiTi, cursive" },
      { name: "隶书 · 古风", css: "LiSu, STLiti, KaiTi, cursive" },
      { name: "华文琥珀", css: "STHupo, STKaiti, cursive" },
      { name: "Georgia · 英文衬线", css: "Georgia, Times New Roman, serif" },
      { name: "Impact · 英文粗标题", css: "Impact, Arial Black, sans-serif" },
      { name: "Arial · 英文无衬线", css: "Arial, Helvetica Neue, sans-serif" },
      { name: "Verdana · 英文圆润", css: "Verdana, Geneva, sans-serif" }
    ];
  }
  /* 字幕默认样式（新增字幕段统一走这里，保证手动导入与 AI 生成外观一致） */
  function defaultSubStyle() {
    return { font: 0.045, color: "#ffffff", bg: "rgba(0,0,0,0.45)", align: "center", x: 0.5, y: 0.82, scale: 1, width: 0.88, fontFamily: "" };
  }
  /* 把 [{start,end,text}] 写入字幕轨。replace=true 先清空旧字幕。
   * 供手动导入 SRT 与「AI 字幕生成」面板共用。 */
  function applySubtitles(segs, replace) {
    if (!segs || !segs.length) return 0;
    if (replace) S.tracks.subtitle = [];
    segs.forEach(function (s) {
      S.tracks.subtitle.push({
        id: uid(), track: "subtitle", kind: "subtitle",
        text: s.text, start: s.start, end: s.end, effectIn: "fade", effectOut: "fade",
        style: defaultSubStyle()
      });
    });
    S.tracks.subtitle.sort(function (a, b) { return a.start - b.start; });
    recomputeDuration();
    renderAll(); scheduleAutoSave();
    return segs.length;
  }

  function addSrt(file) {
    showStatus("解析字幕…");
    return file.text().then(function (txt) {
      var segs = (window.BroadcastSRT ? BroadcastSRT.parse(txt) : []);
      if (!segs.length) { hideStatus(); toast("未从文件中识别到字幕"); return; }
      var n = applySubtitles(segs, false);
      hideStatus();
      toast("已识别 " + n + " 条字幕");
    }).catch(function (e) { hideStatus(); toast("字幕解析失败：" + e.message); });
  }

  /* ---------------- 时间轴渲染 ---------------- */
  function renderTimeline() {
    // 宽度
    var totalW = Math.max(S.duration + 2, 10) * PPS;
    tracksEl.style.width = totalW + "px";
    rulerEl.style.width = totalW + "px";
    playheadEl.style.height = (TRACK_ORDER.length * 74) + "px";
    // ruler ticks
    rulerEl.innerHTML = "";
    var interval = Math.max(1, Math.round(70 / PPS));
    for (var s = 0; s <= S.duration + 1; s += interval) {
      var tk = document.createElement("div");
      tk.className = "tick"; tk.style.left = (s * PPS) + "px";
      tk.textContent = fmt(s);
      rulerEl.appendChild(tk);
    }
    // tracks
    TRACK_ORDER.forEach(function (tk) {
      var row = tracksEl.querySelector('.track[data-track="' + tk + '"]');
      row.innerHTML = "";
      S.tracks[tk].forEach(function (c) {
        var el = document.createElement("div");
        var cls = c.kind || tk;
        el.className = "clip " + cls + (isSelected(tk, c.id) ? " selected" : "");
        el.style.left = (c.start * PPS) + "px";
        el.style.width = Math.max(8, (c.end - c.start) * PPS) + "px";
        el.dataset.track = tk; el.dataset.id = c.id;
        var label = document.createElement("div");
        label.className = "clip-label";
        label.textContent = (tk === "subtitle" ? c.text : (c.label || TRACK_LABEL[tk]));
        el.appendChild(label);
        var hl = document.createElement("div"); hl.className = "handle l"; el.appendChild(hl);
        var hr = document.createElement("div"); hr.className = "handle r"; el.appendChild(hr);
        row.appendChild(el);
        attachClipDrag(el, c, tk, hl, hr);
      });
    });
    updatePlayheadUI();
  }

  function attachClipDrag(el, clip, track, hl, hr) {
    el.addEventListener("mousedown", function (e) {
      if (e.target === hl || e.target === hr) return; // 手柄单独处理
      if (e.button !== 0) return;
      e.preventDefault();
      if (!isSelected(track, clip.id)) selectClip(track, clip.id);
      var startX = e.clientX;
      var group = S.tracks[track].filter(function (c) { return isSelected(track, c.id); });
      var orig = group.map(function (c) { return { c: c, s: c.start, dur: c.end - c.start }; });
      function mv(ev) {
        var d = (ev.clientX - startX) / PPS;
        orig.forEach(function (o) {
          var ns = clamp(o.s + d, 0, Math.max(0, S.duration - o.dur));
          o.c.start = ns; o.c.end = ns + o.dur;
        });
        renderTimeline(); renderProps();
      }
      function up() { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); recomputeDuration(); renderTimeline(); scheduleAutoSave(); }
      document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
    });
    hl.addEventListener("mousedown", function (e) {
      e.preventDefault(); e.stopPropagation(); selectClip(track, clip.id);
      var startX = e.clientX, oStart = clip.start;
      function mv(ev) {
        var d = (ev.clientX - startX) / PPS;
        clip.start = clamp(oStart + d, 0, clip.end - 0.2);
        renderTimeline(); renderProps();
      }
      function up() { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); recomputeDuration(); renderTimeline(); scheduleAutoSave(); }
      document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
    });
    hr.addEventListener("mousedown", function (e) {
      e.preventDefault(); e.stopPropagation(); selectClip(track, clip.id);
      var startX = e.clientX, oEnd = clip.end;
      function mv(ev) {
        var d = (ev.clientX - startX) / PPS;
        clip.end = clamp(oEnd + d, clip.start + 0.2, S.duration + 30);
        renderTimeline(); renderProps();
      }
      function up() { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); recomputeDuration(); renderTimeline(); scheduleAutoSave(); }
      document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
    });
  }

  function updatePlayheadUI() {
    playheadEl.style.left = (S.playhead * PPS) + "px";
    $("timeLabel").textContent = fmt(S.playhead) + " / " + fmt(S.duration);
  }

  // 点击 ruler / 轨道空白处 → 拖动播放头
  function seekFromEvent(e) {
    var rect = tracksEl.getBoundingClientRect();
    var x = e.clientX - rect.left + scrollArea.scrollLeft;
    S.playhead = clamp(x / PPS, 0, S.duration);
    updatePlayheadUI(); renderCanvasAt(S.playhead);
  }
  rulerEl.addEventListener("mousedown", function (e) { seekFromEvent(e); var mv = function (ev) { seekFromEvent(ev); }; var up = function () { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); }; document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up); });
  tracksEl.addEventListener("mousedown", function (e) {
    if (!(e.target.classList.contains("track") || e.target === tracksEl)) return;
    if (e.button !== 0) return;
    e.preventDefault();
    var rect = tracksEl.getBoundingClientRect();
    var sx = e.clientX - rect.left, sy = e.clientY - rect.top;
    var moved = false;
    var box = document.createElement("div"); box.className = "rb-sel"; tracksEl.appendChild(box);
    function mv(ev) {
      var cx = ev.clientX - rect.left, cy = ev.clientY - rect.top;
      if (!moved && Math.abs(cx - sx) < 4 && Math.abs(cy - sy) < 4) return;
      moved = true;
      var x1 = Math.min(sx, cx), x2 = Math.max(sx, cx), y1 = Math.min(sy, cy), y2 = Math.max(sy, cy);
      box.style.display = "block";
      box.style.left = x1 + "px"; box.style.top = y1 + "px";
      box.style.width = (x2 - x1) + "px"; box.style.height = (y2 - y1) + "px";
    }
    function up(ev) {
      document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up);
      if (!moved) { box.remove(); seekFromEvent(e); return; } // 单击空白处 = 拖动播放头
      box.remove();
      var cx = ev.clientX - rect.left, cy = ev.clientY - rect.top;
      // 以框选结束点（释放处）所在轨道确定素材类型
      var idx = Math.floor(cy / LANE_H);
      if (idx < 0) idx = 0;
      if (idx > TRACK_ORDER.length - 1) idx = TRACK_ORDER.length - 1;
      var tk = TRACK_ORDER[idx];
      var x1 = Math.min(sx, cx), x2 = Math.max(sx, cx);
      var y1 = Math.min(sy, cy), y2 = Math.max(sy, cy);
      var laneTop = idx * LANE_H, laneBottom = (idx + 1) * LANE_H;
      if (y2 < laneTop || y1 > laneBottom) { clearSelection(); return; } // 框完全没盖到该类型轨道
      var picked = [];
      S.tracks[tk].forEach(function (c) {
        var cl = c.start * PPS, cw = Math.max(8, (c.end - c.start) * PPS);
        if (cl < x2 && cl + cw > x1) picked.push({ track: tk, id: c.id });
      });
      if (picked.length) selectMany(picked); else clearSelection();
    }
    document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
  });

  /* ---------------- 画布渲染 / 播放 ---------------- */
  function applyEffect(el, clip, t, w, h) {
    var tx = (clip.transform.x || 0) * w, ty = (clip.transform.y || 0) * h, sc = clip.transform.scale || 1, op = 1;
    var din = clip.effectIn && clip.effectIn !== "none" ? 0.5 : 0;
    var dout = clip.effectOut && clip.effectOut !== "none" ? 0.5 : 0;
    var type = "none", f = 1;
    if (din > 0 && t < clip.start + din) { type = clip.effectIn; f = (t - clip.start) / din; }
    else if (dout > 0 && t > clip.end - dout) { type = clip.effectOut; f = (clip.end - t) / dout; }
    f = clamp(f, 0, 1);
    if (type === "fade") op = f;
    else if (type === "slide-up") ty += (1 - f) * h * 0.06;
    else if (type === "slide-left") tx += (1 - f) * w * 0.06;
    else if (type === "scale-in") sc *= (0.85 + 0.15 * f);
    el.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + sc + ")";
    el.style.opacity = op;
  }

  var curBaseSrc = "";
  function renderCanvasAt(t) {
    // ---- 视频/图片 主画面 ----
    var vclip = activeClip("video", t);
    if (vclip) {
      canvasHint.style.display = "none"; stage.classList.remove("empty");
      if (vclip.kind === "video") {
        baseImage.style.display = "none"; baseVideo.style.display = "block";
        if (curBaseSrc !== vclip.src) { baseVideo.src = vclip.src; baseVideo.load(); curBaseSrc = vclip.src; }
        if (S.playing) {
          if (baseVideo.paused) baseVideo.play().catch(function () {});
          var off = t - vclip.start;
          if (Math.abs((baseVideo.currentTime || 0) - off) > 0.3) { try { baseVideo.currentTime = off; } catch (_) {} }
        } else if (!baseVideo.paused) baseVideo.pause();
        applyEffect(baseVideo, vclip, t, SW, SH);
      } else {
        baseVideo.style.display = "none"; baseImage.style.display = "block";
        if (curBaseSrc !== vclip.src) { baseImage.src = vclip.src; curBaseSrc = vclip.src; }
        applyEffect(baseImage, vclip, t, SW, SH);
      }
    } else {
      baseVideo.style.display = "none"; baseImage.style.display = "none";
      if (S.playing) { baseVideo.pause(); }
      if (S.tracks.video.length === 0) { canvasHint.style.display = "flex"; stage.classList.add("empty"); }
      else canvasHint.style.display = "none";
    }

    // ---- 背景音乐 ----
    syncAudioTrack(audioEl, "audio", t);
    // ---- 播报语音 ----
    syncAudioTrack(voiceEl, "voice", t);

    // ---- 字幕 ----
    renderSubtitle(t);
  }
  function syncAudioTrack(el, track, t) {
    var c = activeClip(track, t);
    if (c) {
      if (el._src !== c.src) { el.src = c.src; el.load(); el._src = c.src; }
      if (S.playing) {
        if (el.paused) el.play().catch(function () {});
        var off = t - c.start;
        if (Math.abs((el.currentTime || 0) - off) > 0.3) { try { el.currentTime = off; } catch (_) {} }
      } else if (!el.paused) el.pause();
    } else {
      if (!el.paused) el.pause();
    }
  }
  function renderSubtitle(t) {
    var c = activeClip("subtitle", t);
    var box = overlayLayer.querySelector(".subtitle-box");
    if (!c) { if (box) box.style.display = "none"; return; }
    if (!box) { box = document.createElement("div"); box.className = "subtitle-box"; overlayLayer.appendChild(box); attachSubtitleDrag(box); }
    box.style.display = "block";
    box.textContent = c.text;
    box.style.color = (c.style && c.style.color) || "#fff";
    box.style.background = (c.style && c.style.bg) || "rgba(0,0,0,0.45)";
    box.style.textAlign = (c.style && c.style.align) || "center";
    box.style.fontFamily = (c.style && c.style.fontFamily) || "";
    box.style.fontSize = ((c.style && c.style.font) || 0.045) * SH * ((c.style && c.style.scale) || 1) + "px";
    var x = (c.style && c.style.x != null) ? c.style.x : 0.5;
    var y = (c.style && c.style.y != null) ? c.style.y : 0.82;
    box.style.left = (x * 100) + "%"; box.style.top = (y * 100) + "%";
    var sw = (c.style && c.style.width != null) ? c.style.width : 0.88;
    box.style.width = (sw * 100) + "%";
    box.style.maxWidth = "100%";
    var sc = 1, ty = 0, tx = 0, op = 1, type = "none", f = 1;
    var din = c.effectIn && c.effectIn !== "none" ? 0.5 : 0;
    var dout = c.effectOut && c.effectOut !== "none" ? 0.5 : 0;
    if (din > 0 && t < c.start + din) { type = c.effectIn; f = (t - c.start) / din; }
    else if (dout > 0 && t > c.end - dout) { type = c.effectOut; f = (c.end - t) / dout; }
    f = clamp(f, 0, 1);
    if (type === "fade") op = f;
    else if (type === "slide-up") ty = (1 - f) * 24;
    else if (type === "slide-left") tx = (1 - f) * 40;
    else if (type === "scale-in") sc *= (0.85 + 0.15 * f);
    box.style.transform = "translate(-50%,-50%) scale(" + sc + ") translate(" + tx + "px," + ty + "px)";
    box.style.opacity = op;
    var sel = isSelected("subtitle", c.id);
    box.classList.toggle("selected", !!sel);
  }

  // 画布拖动：背景片段 transform；字幕框位置
  function attachSubtitleDrag(box) {
    box.addEventListener("mousedown", function (e) {
      var c = activeClip("subtitle", S.playhead); if (!c) return;
      selectClip("subtitle", c.id);
      e.preventDefault(); e.stopPropagation();
      var rect = stage.getBoundingClientRect();
      function mv(ev) {
        var x = (ev.clientX - rect.left) / rect.width;
        var y = (ev.clientY - rect.top) / rect.height;
        c.style.x = clamp(x, 0.05, 0.95); c.style.y = clamp(y, 0.05, 0.95);
        renderSubtitle(S.playhead); renderProps();
      }
      function up() { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); }
      document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
    });
    box.addEventListener("wheel", function (e) {
      var c = activeClip("subtitle", S.playhead); if (!c) return;
      e.preventDefault();
      var d = e.deltaY < 0 ? 0.06 : -0.06;
      c.style.scale = clamp((c.style.scale || 1) + d, 0.4, 3);
      renderSubtitle(S.playhead); renderProps();
    }, { passive: false });
  }
  // 背景片段拖动 / 缩放
  stage.addEventListener("mousedown", function (e) {
    if (e.target.closest(".subtitle-box")) return;
    var c = activeClip("video", S.playhead); if (!c) return;
    selectClip("video", c.id);
    e.preventDefault();
    var rect = stage.getBoundingClientRect();
    var sx = e.clientX, sy = e.clientY, ox = c.transform.x || 0, oy = c.transform.y || 0;
    function mv(ev) {
      c.transform.x = clamp(ox + (ev.clientX - sx) / rect.width, -0.5, 0.5);
      c.transform.y = clamp(oy + (ev.clientY - sy) / rect.height, -0.5, 0.5);
      renderCanvasAt(S.playhead); renderProps();
    }
    function up() { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); }
    document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
  });
  stage.addEventListener("wheel", function (e) {
    var c = activeClip("video", S.playhead); if (!c) return;
    e.preventDefault();
    var d = e.deltaY < 0 ? 0.05 : -0.05;
    c.transform.scale = clamp((c.transform.scale || 1) + d, 1, 3);
    renderCanvasAt(S.playhead); renderProps();
  }, { passive: false });

  /* ---------------- 播放循环 ---------------- */
  var lastTs = 0;
  function tick(ts) {
    if (S.playing) {
      if (!lastTs) lastTs = ts;
      var dt = (ts - lastTs) / 1000; lastTs = ts;
      S.playhead += dt;
      if (S.playhead >= S.duration) { S.playhead = S.duration; pause(); }
      renderCanvasAt(S.playhead); updatePlayheadUI();
    } else lastTs = 0;
    requestAnimationFrame(tick);
  }
  function play() {
    if (!S.duration) return;
    if (S.playhead >= S.duration) S.playhead = 0;
    S.playing = true; $("btnPlay").textContent = "❚❚";
    renderCanvasAt(S.playhead);
  }
  function pause() { S.playing = false; $("btnPlay").textContent = "▶"; baseVideo.pause(); audioEl.pause(); voiceEl.pause(); }

  /* ---------------- 选择 / 属性面板 ---------------- */
  function isSelected(track, id) {
    if (S.selected && S.selected.track === track && S.selected.id === id) return true;
    for (var i = 0; i < S.selExtra.length; i++) if (S.selExtra[i].track === track && S.selExtra[i].id === id) return true;
    return false;
  }
  function selectClip(track, id) { S.selected = { track: track, id: id }; S.selExtra = []; renderTimeline(); renderProps(); }
  function selectMany(list) {
    if (!list || !list.length) { S.selected = null; S.selExtra = []; renderTimeline(); renderProps(); return; }
    S.selected = list[0]; S.selExtra = list.slice(1); renderTimeline(); renderProps();
  }
  function clearSelection() { S.selected = null; S.selExtra = []; renderTimeline(); renderProps(); }
  function deleteSelectedClips() {
    if (!S.selected && !S.selExtra.length) return;
    var all = (S.selected ? [S.selected] : []).concat(S.selExtra);
    all.forEach(function (s) {
      var arr = S.tracks[s.track]; if (!arr) return;
      var idx = -1;
      for (var k = 0; k < arr.length; k++) if (arr[k].id === s.id) { idx = k; break; }
      if (idx >= 0) arr.splice(idx, 1);
    });
    S.selected = null; S.selExtra = []; recomputeDuration(); renderAll(); scheduleAutoSave();
  }
  function renderProps() {
    var c = selectedClip();
    if (!c) { propsEl.innerHTML = '<div class="empty-tip">在时间轴中选择一个片段，可编辑其属性、位置与出现/退出效果。</div>'; return; }
    var h = "";
    var colorOf = { video: "var(--video)", audio: "var(--audio)", voice: "var(--voice)", subtitle: "var(--subtitle)" };
    h += '<div class="prop-head"><span class="tag" style="background:' + colorOf[c.track] + '">' + TRACK_LABEL[c.track] + '</span>' + (c.track === "subtitle" ? "字幕" : (c.label || "")) + '</div>';
    h += '<div class="row"><label>片段名称</label><input type="text" id="pLabel" value="' + escAttr(c.track === "subtitle" ? ("字幕 #" + c.id.slice(1)) : (c.label || "")) + '"></div>';
    if (c.track === "subtitle") {
      h += '<div class="row"><label>字幕文本</label><textarea id="pText">' + escHtml(c.text) + '</textarea></div>';
      h += '<div class="row"><label>字号（占画面高度比） <span class="mini" id="pFontV">' + ((c.style.font || 0.045).toFixed(3)) + '</span></label><input type="range" id="pFont" min="0.02" max="0.1" step="0.001" value="' + (c.style.font || 0.045) + '"></div>';
      h += '<div class="row two"><div><label>文字颜色</label><input type="text" id="pColor" value="' + (c.style.color || "#ffffff") + '"></div><div><label>背景</label><input type="text" id="pBg" value="' + (c.style.bg || "rgba(0,0,0,0.45)") + '"></div></div>';
      h += '<div class="row"><label>对齐</label><select id="pAlign"><option value="left"' + ((c.style.align === "left") ? " selected" : "") + '>左</option><option value="center"' + ((c.style.align !== "left" && c.style.align !== "right") ? " selected" : "") + '>中</option><option value="right"' + ((c.style.align === "right") ? " selected" : "") + '>右</option></select></div>';
      h += '<div class="row"><label>字体</label><select id="pFontFamily">' + subFontOptions().map(function (f) { return '<option value="' + escAttr(f.css) + '"' + (c.style.fontFamily === f.css ? " selected" : "") + '>' + escHtml(f.name) + '</option>'; }).join("") + '</select></div>';
      h += '<div class="row"><label>字体缩放 <span class="mini" id="pScaleV">' + (c.style.scale || 1).toFixed(2) + '</span></label><input type="range" id="pScale" min="0.4" max="3" step="0.05" value="' + (c.style.scale || 1) + '"></div>';
      h += '<div class="row"><label>宽度（占画面宽比） <span class="mini" id="pWidthV">' + ((c.style.width != null ? c.style.width : 0.88) * 100).toFixed(0) + '%</span></label><input type="range" id="pWidth" min="0.2" max="1" step="0.01" value="' + (c.style.width != null ? c.style.width : 0.88) + '"></div>';
      h += '<div class="row"><label>水平位置 <span class="mini" id="pXV">' + (c.style.x != null ? c.style.x : 0.5).toFixed(2) + '</span></label><input type="range" id="pX" min="0.05" max="0.95" step="0.01" value="' + (c.style.x != null ? c.style.x : 0.5) + '"></div>';
      h += '<div class="row"><label>垂直位置 <span class="mini" id="pYV">' + (c.style.y != null ? c.style.y : 0.82).toFixed(2) + '</span></label><input type="range" id="pY" min="0.05" max="0.95" step="0.01" value="' + (c.style.y != null ? c.style.y : 0.82) + '"></div>';
    } else if (c.track === "video") {
      h += '<div class="row"><label>水平位置 <span class="mini" id="pXV">' + (c.transform.x || 0).toFixed(2) + '</span></label><input type="range" id="pX" min="-0.5" max="0.5" step="0.01" value="' + (c.transform.x || 0) + '"></div>';
      h += '<div class="row"><label>垂直位置 <span class="mini" id="pYV">' + (c.transform.y || 0).toFixed(2) + '</span></label><input type="range" id="pY" min="-0.5" max="0.5" step="0.01" value="' + (c.transform.y || 0) + '"></div>';
      h += '<div class="row"><label>缩放 <span class="mini" id="pScaleV">' + (c.transform.scale || 1).toFixed(2) + '</span></label><input type="range" id="pScale" min="1" max="3" step="0.05" value="' + (c.transform.scale || 1) + '"></div>';
    }
    h += '<div class="row two"><div><label>出现效果</label><select id="pIn">' + effectOpts(c.effectIn) + '</select></div><div><label>退出效果</label><select id="pOut">' + effectOpts(c.effectOut) + '</select></div></div>';
    h += '<div class="row"><label>起止时间（秒）</label><div class="two"><input type="number" id="pStart" step="0.1" min="0" value="' + c.start.toFixed(2) + '" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"><input type="number" id="pEnd" step="0.1" min="0.1" value="' + c.end.toFixed(2) + '" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"></div></div>';
    h += '<div class="row"><button class="btn" id="pDel" style="width:100%;color:var(--danger)">删除此片段</button></div>';
    propsEl.innerHTML = h;
    bindProps(c);
  }
  function effectOpts(sel) {
    return EFFECTS.map(function (e) { return '<option value="' + e.v + '"' + (e.v === sel ? " selected" : "") + ">" + e.t + "</option>"; }).join("");
  }
  function escHtml(s) { return String(s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); }
  function escAttr(s) { return String(s || "").replace(/"/g, "&quot;"); }
  function bindProps(c) {
    var pLabel = $("pLabel"); if (pLabel) pLabel.oninput = function () { c.label = pLabel.value; renderTimeline(); };
    if (c.track === "subtitle") {
      var pText = $("pText"); if (pText) pText.oninput = function () { c.text = pText.value; renderTimeline(); };
      var pFont = $("pFont"); if (pFont) pFont.oninput = function () { c.style.font = parseFloat(pFont.value); $("pFontV").textContent = parseFloat(pFont.value).toFixed(3); renderSubtitle(S.playhead); };
      var pColor = $("pColor"); if (pColor) pColor.oninput = function () { c.style.color = pColor.value; renderSubtitle(S.playhead); };
      var pBg = $("pBg"); if (pBg) pBg.oninput = function () { c.style.bg = pBg.value; renderSubtitle(S.playhead); };
      var pAlign = $("pAlign"); if (pAlign) pAlign.onchange = function () { c.style.align = pAlign.value; renderSubtitle(S.playhead); };
      var pFontFamily = $("pFontFamily"); if (pFontFamily) pFontFamily.onchange = function () { c.style.fontFamily = pFontFamily.value; renderSubtitle(S.playhead); scheduleAutoSave(); };
      var pScale = $("pScale"); if (pScale) pScale.oninput = function () { c.style.scale = parseFloat(pScale.value); $("pScaleV").textContent = parseFloat(pScale.value).toFixed(2); renderSubtitle(S.playhead); };
      var pWidth = $("pWidth"); if (pWidth) pWidth.oninput = function () { c.style.width = parseFloat(pWidth.value); $("pWidthV").textContent = (parseFloat(pWidth.value) * 100).toFixed(0) + "%"; renderSubtitle(S.playhead); };
      var pX = $("pX"); if (pX) pX.oninput = function () { c.style.x = parseFloat(pX.value); $("pXV").textContent = parseFloat(pX.value).toFixed(2); renderSubtitle(S.playhead); };
      var pY = $("pY"); if (pY) pY.oninput = function () { c.style.y = parseFloat(pY.value); $("pYV").textContent = parseFloat(pY.value).toFixed(2); renderSubtitle(S.playhead); };
    } else if (c.track === "video") {
      var pX = $("pX"); if (pX) pX.oninput = function () { c.transform.x = parseFloat(pX.value); $("pXV").textContent = parseFloat(pX.value).toFixed(2); renderCanvasAt(S.playhead); };
      var pY = $("pY"); if (pY) pY.oninput = function () { c.transform.y = parseFloat(pY.value); $("pYV").textContent = parseFloat(pY.value).toFixed(2); renderCanvasAt(S.playhead); };
      var pScale = $("pScale"); if (pScale) pScale.oninput = function () { c.transform.scale = parseFloat(pScale.value); $("pScaleV").textContent = parseFloat(pScale.value).toFixed(2); renderCanvasAt(S.playhead); };
    }
    var pIn = $("pIn"); if (pIn) pIn.onchange = function () { c.effectIn = pIn.value; };
    var pOut = $("pOut"); if (pOut) pOut.onchange = function () { c.effectOut = pOut.value; };
    var pStart = $("pStart"); if (pStart) pStart.onchange = function () { var v = parseFloat(pStart.value); if (isFinite(v)) { c.start = clamp(v, 0, c.end - 0.1); recomputeDuration(); renderTimeline(); } };
    var pEnd = $("pEnd"); if (pEnd) pEnd.onchange = function () { var v = parseFloat(pEnd.value); if (isFinite(v)) { c.end = Math.max(c.start + 0.1, v); recomputeDuration(); renderTimeline(); } };
    var pDel = $("pDel"); if (pDel) pDel.onclick = function () { deleteSelectedClips(); };
  }

  /* ---------------- 左侧素材 / 工程 ---------------- */
  function renderMediaList() {
    var html = "";
    TRACK_ORDER.forEach(function (tk) {
      S.tracks[tk].forEach(function (c) {
        var ic = { video: "🎬", image: "🖼", audio: "🎵", voice: "🎙", subtitle: "💬" }[c.kind] || "•";
        var nm = tk === "subtitle" ? (c.text || "").slice(0, 16) : (c.label || TRACK_LABEL[tk]);
        html += '<div class="media-item"><span class="ic" style="background:' + trackColor(tk) + '">' + ic + '</span><span class="nm" title="' + escAttr(nm) + '">' + escHtml(nm) + '</span><span class="del" data-del-track="' + tk + '" data-del-id="' + c.id + '">✕</span></div>';
      });
    });
    mediaListEl.innerHTML = html || '<div class="empty-tip">尚未上传任何素材。</div>';
    mediaListEl.querySelectorAll(".del").forEach(function (d) {
      d.onclick = function () {
        var arr = S.tracks[d.dataset.delTrack]; var i = arr.findIndex(function (x) { return x.id === d.dataset.delId; });
        if (i >= 0) arr.splice(i, 1);
        if (S.selected && S.selected.id === d.dataset.delId) S.selected = null;
        recomputeDuration(); renderAll(); scheduleAutoSave();
      };
    });
  }
  function trackColor(tk) { return { video: "var(--video)", audio: "var(--audio)", voice: "var(--voice)", subtitle: "var(--subtitle)" }[tk]; }

  function showConfirm(opts) {
    var mask = $("confirmModal");
    if (!mask) return;
    $("confirmTitle").textContent = opts.title || "确认删除";
    $("confirmMsg").textContent = opts.msg || "";
    var okBtn = $("confirmOk");
    var cancelBtn = $("confirmCancel");
    okBtn.textContent = opts.okText || "删除";
    okBtn.disabled = false;
    function cleanup() {
      mask.classList.add("hidden");
      okBtn.onclick = null;
      cancelBtn.onclick = null;
      mask.onclick = null;
    }
    function done() { cleanup(); }
    okBtn.onclick = function () {
      okBtn.disabled = true;
      if (opts.onConfirm) opts.onConfirm(done);
    };
    cancelBtn.onclick = function () { cleanup(); if (opts.onCancel) opts.onCancel(); };
    mask.onclick = function (e) { if (e.target === mask) { cleanup(); if (opts.onCancel) opts.onCancel(); } };
    mask.classList.remove("hidden");
  }

  function loadProjects() {
    fetch("/api/broadcast/projects").then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) { toast("读取工程列表失败"); return; }
      if (!j.items.length) { projListEl.innerHTML = '<div class="empty-tip">暂无已保存工程。</div>'; return; }
      projListEl.innerHTML = j.items.map(function (p) {
        return '<div class="proj-item" data-name="' + escAttr(p.name) + '"><span class="nm">' + escHtml(p.title) + '</span><span class="del" data-proj="' + escAttr(p.name) + '">✕</span></div>';
      }).join("");
      projListEl.querySelectorAll(".proj-item").forEach(function (it) {
        it.onclick = function (e) { if (e.target.dataset.proj) return; openProject(it.dataset.name); };
      });
      projListEl.querySelectorAll(".del").forEach(function (d) {
        d.onclick = function (e) {
          e.stopPropagation();
          var projName = d.dataset.proj;
          showConfirm({
            title: "删除工程",
            msg: "确定删除工程「" + projName + "」？删除后将从工程列表移除。",
            okText: "删除",
            onConfirm: function (done) {
              fetch("/api/broadcast/project?name=" + encodeURIComponent(projName), { method: "DELETE" })
                .then(function (r) { return r.json().then(function (j) { return { ok: r.ok && j.ok, j: j }; }); })
                .then(function (res) {
                  if (!res.ok) { toast("删除失败：" + ((res.j && res.j.error) || "未知错误")); done(); return; }
                  toast("已删除工程"); loadProjects(); done();
                })
                .catch(function () { toast("删除失败，请重试"); done(); });
            }
          });
        };
      });
    }).catch(function () { toast("读取工程列表失败"); });
  }
  function openProject(name) {
    fetch("/api/broadcast/project?name=" + encodeURIComponent(name)).then(function (r) { return r.json(); }).then(function (j) {
      if (!j || j.error) { toast("打开失败：" + (j && j.error)); return; }
      S = normalizeState(j); idSeq = 0; reindexIds(); S._named = true;
      if (_autoTimer) { clearTimeout(_autoTimer); _autoTimer = null; }
      toast("已打开工程：" + S.name); renderAll(); setAutoSaveInd("已打开工程", "ok");
    }).catch(function (e) { toast("打开失败：" + e.message); });
  }
  function normalizeState(j) {
    var ns = emptyState();
    ns.name = j.name || "未命名播报";
    ns.width = j.width || 1080; ns.height = j.height || 1920;
    TRACK_ORDER.forEach(function (tk) { ns.tracks[tk] = (j.tracks && j.tracks[tk] && Array.isArray(j.tracks[tk])) ? j.tracks[tk] : []; });
    ns.duration = j.duration || 5; ns.playhead = 0; ns.playing = false; ns.selected = null;
    return ns;
  }
  function reindexIds() { TRACK_ORDER.forEach(function (tk) { S.tracks[tk].forEach(function (c) { if (!c.id) c.id = uid(); }); }); }
  function cleanProjectBase(name) {
    var n = String(name || "未命名播报").replace(/\.json$/i, "");
    while (/_json$/.test(n)) n = n.slice(0, -5);
    n = n.replace(/[^\w一-龥-]/g, "_").slice(0, 40) || "未命名播报";
    return n;
  }

  function saveProject() {
    ensureProjectName();
    var base = cleanProjectBase(S.name);
    var name = base + ".json";
    S.name = base; // 始终保持显示名干净（不含 .json）
    var body;
    try { body = JSON.stringify(S); }
    catch (err) { hideStatus(); toast("保存失败（序列化错误）：" + err.message); setAutoSaveInd("保存失败", "err"); return; }
    showStatus("保存工程…");
    fetch("/api/broadcast/project?name=" + encodeURIComponent(name), {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: body
    }).then(function (r) { return r.json(); }).then(function (j) {
      hideStatus();
      if (!j.ok) { toast("保存失败：" + (j.error || "")); setAutoSaveInd("保存失败", "err"); return; }
      S._named = true;
      toast("已保存：" + S.name);
      setAutoSaveInd("已保存", "ok");
      loadProjects();
    }).catch(function (e) { hideStatus(); toast("保存失败：" + (e && e.message ? e.message : "网络错误")); setAutoSaveInd("保存失败", "err"); });
  }

  /* ---------------- 侧栏宽度分隔条（拖拽 + 自动保存位置） ---------------- */
  function initSplitters() {
    var root = document.documentElement;
    var lw = parseFloat(localStorage.getItem("broadcast.split.leftW"));
    var rw = parseFloat(localStorage.getItem("broadcast.split.rightW"));
    if (lw > 0) root.style.setProperty("--left-w", lw + "px");
    if (rw > 0) root.style.setProperty("--right-w", rw + "px");
    function bind(el, side) {
      if (!el) return;
      el.addEventListener("mousedown", function (e) {
        e.preventDefault();
        el.classList.add("active");
        var startX = e.clientX;
        var key = side === "L" ? "--left-w" : "--right-w";
        var cur = parseFloat(getComputedStyle(root).getPropertyValue(key)) || (side === "L" ? 248 : 304);
        var min = side === "L" ? 170 : 210, max = side === "L" ? 460 : 560;
        function mv(ev) {
          var dx = ev.clientX - startX;
          var v = side === "L" ? cur + dx : cur - dx;
          v = Math.max(min, Math.min(max, v));
          root.style.setProperty(key, v + "px");
        }
        function up() {
          document.removeEventListener("mousemove", mv);
          document.removeEventListener("mouseup", up);
          el.classList.remove("active");
          var val = parseFloat(getComputedStyle(root).getPropertyValue(key));
          try { localStorage.setItem("broadcast.split." + (side === "L" ? "leftW" : "rightW"), val); } catch (e2) {}
        }
        document.addEventListener("mousemove", mv);
        document.addEventListener("mouseup", up);
      });
    }
    bind($("vdivL"), "L");
    bind($("vdivR"), "R");
  }

  /* ---------------- 实时自动保存剪辑工程 ---------------- */
  var _autoTimer = null, _autoPending = false;
  function setAutoSaveInd(text, cls) {
    var el = $("autoSaveInd"); if (!el) return;
    el.textContent = text; el.className = "autosave-ind" + (cls ? " " + cls : "");
  }
  function ensureProjectName() {
    if (!S._named && (!S.name || S.name === "未命名播报")) {
      var d = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
      S.name = "播报工程_" + d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + "_" + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
      S._named = true;
    }
  }
  function scheduleAutoSave() {
    if (!appReady) return; // 初始化未完成不触发，避免误报
    _autoPending = true;
    setAutoSaveInd("编辑中…", "pending");
    if (_autoTimer) clearTimeout(_autoTimer);
    _autoTimer = setTimeout(_autoSaveNow, 800);
  }
  function _autoSaveNow() {
    _autoTimer = null;
    ensureProjectName();
    var base = cleanProjectBase(S.name);
    var name = base + ".json";
    S.name = base;
    var body;
    try { body = JSON.stringify(S); }
    catch (err) { setAutoSaveInd("自动保存失败：" + err.message, "err"); return; }
    fetch("/api/broadcast/project?name=" + encodeURIComponent(name), {
      method: "PUT", headers: { "Content-Type": "application/json" }, body: body
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (j.ok) {
        _autoPending = false;
        var t = new Date(), p = function (n) { return (n < 10 ? "0" : "") + n; };
        setAutoSaveInd("已自动保存 " + p(t.getHours()) + ":" + p(t.getMinutes()) + ":" + p(t.getSeconds()), "ok");
      } else setAutoSaveInd("自动保存失败：" + (j.error || "未知错误"), "err");
    }).catch(function (e) { setAutoSaveInd("自动保存失败：" + (e && e.message ? e.message : "网络错误"), "err"); });
  }

  /* ---------------- 渲染聚合 ---------------- */
  function renderAll() { renderTimeline(); renderMediaList(); renderProps(); renderCanvasAt(S.playhead); updatePlayheadUI(); }

  /* ---------------- 事件绑定 ---------------- */
  function bindUI() {
    $("btnUpVideo").onclick = function () { $("fileVideo").click(); };
    $("btnUpVoice").onclick = function () { $("fileVoice").click(); };
    $("btnUpAudio").onclick = function () { $("fileAudio").click(); };
    $("btnUpSrt").onclick = function () { $("fileSrt").click(); };
    $("fileVideo").onchange = function (e) { if (e.target.files[0]) addVideoImage(e.target.files[0]); e.target.value = ""; };
    $("fileVoice").onchange = function (e) { if (e.target.files[0]) addAudioVoice(e.target.files[0], "voice"); e.target.value = ""; };
    $("fileAudio").onchange = function (e) { if (e.target.files[0]) addAudioVoice(e.target.files[0], "audio"); e.target.value = ""; };
    $("fileSrt").onchange = function (e) { if (e.target.files[0]) addSrt(e.target.files[0]); e.target.value = ""; };
    $("btnPlay").onclick = function () { S.playing ? pause() : play(); };
    $("btnSave").onclick = saveProject;
    $("btnLoad").onclick = loadProjects;
    $("btnNew").onclick = function () {
      showConfirm({
        title: "新建工程",
        msg: "新建将清空当前时间轴，确定？",
        okText: "新建",
        onConfirm: function (done) {
          if (_autoTimer) { clearTimeout(_autoTimer); _autoTimer = null; }
          S = emptyState(); S._named = false; curBaseSrc = curAudioSrc = curVoiceSrc = ""; audioEl.removeAttribute("src"); voiceEl.removeAttribute("src"); baseVideo.removeAttribute("src"); baseImage.removeAttribute("src"); renderAll(); setAutoSaveInd("未保存"); toast("已新建空白工程");
          done();
        }
      });
    };
    $("btnExport").onclick = doExport;
    $("zoom").oninput = function () { PPS = parseInt($("zoom").value, 10); renderTimeline(); };
    $("btnFit").onclick = function () { PPS = clamp(Math.floor((scrollArea.clientWidth - 20) / Math.max(S.duration, 5)), 6, 120); $("zoom").value = PPS; renderTimeline(); };
    scrollArea.addEventListener("scroll", function () { $("trackLabels").scrollTop = scrollArea.scrollTop; });
    document.addEventListener("keydown", function (e) {
      if (e.target.tagName === "INPUT" || e.target.tagName === "TEXTAREA") return;
      if (e.code === "Space") { e.preventDefault(); S.playing ? pause() : play(); }
      else if ((e.key === "Delete" || e.key === "Backspace") && (S.selected || S.selExtra.length)) {
        deleteSelectedClips();
      }
    });
    // 属性面板内任意输入/变更 → 触发实时自动保存（容器委托，renderProps 重建内部不影响）
    if (propsEl) {
      propsEl.addEventListener("input", function (e) { if (e.target && e.target.matches && e.target.matches("input,textarea,select")) scheduleAutoSave(); });
      propsEl.addEventListener("change", function (e) { if (e.target && e.target.matches && e.target.matches("input,textarea,select")) scheduleAutoSave(); });
    }
  }

  /* ---------------- 导出 ---------------- */
  function doExport() {
    if (!window.BroadcastExport) { toast("导出模块未加载"); return; }
    if (!S.tracks.video.length) { toast("请先上传背景视频/图片"); return; }
    BroadcastExport.export(S, {
      onStatus: function (m, p) { showStatus(m, p); },
      onDone: function (url, name) {
        hideStatus();
        var a = document.createElement("a"); a.href = url; a.download = name; document.body.appendChild(a); a.click(); a.remove();
        toast("导出完成，已开始下载");
      },
      onError: function (e) { hideStatus(); toast("导出失败：" + e.message); }
    });
  }

  /* ---------------- 启动 ---------------- */
  function init() {
    bindUI();
    bindDivider();
    initSplitters();
    bindModeSwitch();
    scheduleFit();       // 先按可用空间自适应画布尺寸（布局就绪前按帧重试）
    renderAll();
    loadProjects();
    window.addEventListener("resize", fitStage);
    requestAnimationFrame(tick);
    appReady = true; // 初始化完成，允许自动保存
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  // 暴露给导出模块（SW/SH 为实时值）与「AI 字幕生成」面板
  window.BroadcastState = {
    get: function () { return S; },
    SW: function () { return SW; },
    SH: function () { return SH; },
    TRACK_ORDER: TRACK_ORDER,
    // --- 供 broadcast-gen-srt.js 使用的钩子 ---
    toast: toast,
    showStatus: showStatus,
    hideStatus: hideStatus,
    renderAll: renderAll,
    applySubtitles: applySubtitles,          // (segs, replace) -> 写入字幕轨
    uploadFile: uploadFile,                  // (file, kind) -> Promise<{url,...}>
    addAudioVoice: addAudioVoice,            // (file, "voice"|"audio")
    voiceClips: function () { return S.tracks.voice.slice(); },
    subtitleCount: function () { return S.tracks.subtitle.length; }
  };
})();
