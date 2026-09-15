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
    { v: "scale-in", t: "缩放" },
    // 运镜（进入/退出可用，导出与预览一致）
    { v: "zoom-in", t: "推进（放大运镜）" },
    { v: "zoom-out", t: "拉远（缩小运镜）" },
    { v: "pan-up", t: "上摇（上移）" },
    { v: "pan-down", t: "下摇（下移）" },
    { v: "pan-left", t: "左摇（左移）" },
    { v: "pan-right", t: "右摇（右移）" }
  ];

  // 运镜参数：出现/退出运镜下，画面放大到 PAN_SCALE，平移恰好遍历多余部分 -> 某边始终与视频区域对齐，全程覆盖无空洞
  var PAN_SCALE = 1.12;   // 平移运镜：画面放大到 112%
  var ZOOM_MAX = 1.15;    // 缩放运镜：最大放大倍数
  var EFFECT_DEFAULT_DUR = 0.5;  // 出现/退出效果默认时长（秒），可在属性面板按片段覆盖

  // ---- 片段间转场（2026-09-05：取代视频/图片的「出现/退出效果」转场方式）----
  // 写在当前片段上，表示「此片段 → 下一片段」的衔接。导出用 ffmpeg xfade；预览用 CSS 近似。
  var TRANSITIONS = [
    { v: "none", t: "无（硬切）" },
    { v: "fade", t: "淡入淡出" },
    { v: "fadeblack", t: "黑场过渡" },
    { v: "fadewhite", t: "白场过渡" },
    { v: "dissolve", t: "溶解" },
    { v: "wipeleft", t: "向左擦除" },
    { v: "wiperight", t: "向右擦除" },
    { v: "wipeup", t: "向上擦除" },
    { v: "wipedown", t: "向下擦除" },
    { v: "slideleft", t: "左滑入" },
    { v: "slideright", t: "右滑入" },
    { v: "slideup", t: "上滑入" },
    { v: "slidedown", t: "下滑入" },
    { v: "circleopen", t: "圆形展开" },
    { v: "circleclose", t: "圆形收缩" },
    { v: "radial", t: "径向旋转" },
    { v: "smoothleft", t: "平滑左擦" },
    { v: "smoothright", t: "平滑右擦" },
    { v: "smoothup", t: "平滑上擦" },
    { v: "smoothdown", t: "平滑下擦" }
  ];
  var TRANS_DEFAULT_DUR = 0.5;
  // 取片段到下一片段的转场参数；无/类型无效返回 null。dur 夹在 [0.1, 3] 且不超过两侧片段时长的一半
  function transOf(S, clip) {
    if (!clip || !clip.transition || !clip.transition.type || clip.transition.type === "none") return null;
    var list = (S && S.tracks && S.tracks.video) || [];
    var k = list.indexOf(clip);
    if (k < 0 || k >= list.length - 1) return null;
    var d = Math.max(0.1, Math.min(3, parseFloat(clip.transition.dur) || TRANS_DEFAULT_DUR));
    d = Math.min(d, (list[k].end - list[k].start) * 0.5, (list[k + 1].end - list[k + 1].start) * 0.5);
    return { type: clip.transition.type, dur: Math.max(0.1, d), next: list[k + 1] };
  }
  function transOpts(sel) {
    return TRANSITIONS.map(function (e) { return '<option value="' + e.v + '"' + (e.v === sel ? " selected" : "") + ">" + e.t + "</option>"; }).join("");
  }

  // 取运镜「出现」配对 [from, to]（0=顶/左对齐，1=底/右对齐）。无该轴效果返回 null。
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
  // 进入/退出窗口时长（秒）：取片段设置，运镜下各不超过 D/2，避免进/出窗口重叠造成跳变
  function camEWW(clip, D) {
    var din = Math.max(0.05, Math.min(clip.effectInDur || EFFECT_DEFAULT_DUR, D / 2));
    var dout = Math.max(0.05, Math.min(clip.effectOutDur || EFFECT_DEFAULT_DUR, D / 2));
    if (din + dout > D) dout = Math.max(0.05, D - din);
    return [din, dout];
  }
  // 出现/稳定/退出 三段插值：进、出各用独立窗口时长 EWW_in/EWW_out，def 为无效果时的稳态值。
  // 约定：稳定态 = vin[1]；退出从稳定态出发走向另一极端，保证进退连续无跳变。
  function _cam(t, start, end, EWW_in, EWW_out, vin, vout, def) {
    var fin = clamp((t - start) / EWW_in, 0, 1);
    var fout = clamp((end - t) / EWW_out, 0, 1);
    if (vin && vout) {
      if (t < start + EWW_in) return vin[0] + (vin[1] - vin[0]) * fin;
      if (t > end - EWW_out) return vout[0] + (vout[1] - vout[0]) * fout;
      return vin[1];
    }
    if (vin) return t < start + EWW_in ? vin[0] + (vin[1] - vin[0]) * fin : vin[1];
    if (vout) return t > end - EWW_out ? vout[0] + (vout[1] - vout[0]) * fout : vout[0];
    return def;
  }

  var SW = 360, SH = 640; // 画布显示尺寸（9:16）
  var idSeq = 0;

  /* ---------------- 状态 ---------------- */
  function emptyState() {
    return {
      name: "未命名播报",
      width: 1080, height: 1920,
      tracks: { video: [], audio: [], voice: [], subtitle: [] },
      duration: 5, playhead: 0, playing: false,
      selected: null, selExtra: [],
      // 混音音量（百分比，100 = 系统推荐平衡）。voice=播报语音，music=背景音乐。
      voiceVolume: 100, musicVolume: 100
    };
  }
  var S = emptyState();
  var appReady = false; // 初始化完成前不触发自动保存，避免误报失败
  var APP_CONFIG = null; // 工具行为配置（字体/字幕默认样式/SRT 默认/布局），来自 /api/broadcast/config

  // 同步拉取工具配置（localhost 内毫秒级，阻塞可接受），供首屏渲染即用 config 值
  function loadAppConfigSync() {
    try {
      var xhr = new XMLHttpRequest();
      xhr.open("GET", "/api/broadcast/config", false);
      xhr.send();
      if (xhr.status === 200) APP_CONFIG = JSON.parse(xhr.responseText);
    } catch (e) { APP_CONFIG = null; }
    injectLocalFonts();
  }
  // 把 config.fonts 中带 file 的本地可商用字体注入 @font-face，使编辑预览实时可见（与导出共用同一 family 名）。
  // 加粗必须两端一致，故按 family（而非 file）去重并声明完整字重：
  //   ① 有 bold_file 的 family → 注入 400 + 700 两条。勾「加粗」时浏览器用真 Bold 文件，
  //      与导出 fontFileFor(fam, true) 命中的是同一个文件。
  //   ② 无 bold_file 的 family → 声明 font-weight:100 900（此文件覆盖全部字重），
  //      阻止浏览器合成「伪粗」。否则预览显示伪粗、导出却只有常规字重 → 两端对不上。
  function injectLocalFonts() {
    if (!APP_CONFIG || !APP_CONFIG.fonts) return;
    var done = {}, css = "";
    function faceRule(fam, file, weight) {
      return "@font-face{font-family:\"" + fam.replace(/["\\]/g, "\\$&") + "\";" +
        "src:url('/api/broadcast/font?name=" + encodeURIComponent(file) + "') format('truetype');" +
        "font-weight:" + weight + ";font-style:normal;font-display:swap;}";
    }
    APP_CONFIG.fonts.forEach(function (f) {
      if (!f.file) return;
      var fam = f.family || (f.css ? f.css.split(",")[0].trim() : "");
      if (!fam || done[fam]) return;
      done[fam] = true;
      if (f.bold_file) css += faceRule(fam, f.file, "400") + faceRule(fam, f.bold_file, "700");
      else css += faceRule(fam, f.file, "100 900");
    });
    if (!css) return;
    var s = document.createElement("style");
    s.setAttribute("data-local-fonts", "1");
    s.textContent = css;
    document.head.appendChild(s);
  }

  /* ---------------- DOM ---------------- */
  var $ = function (id) { return document.getElementById(id); };
  var stage = $("stage"), baseLayer = $("baseLayer"), baseVideo = $("baseVideo"),
      baseImage = $("baseImage"), overlayLayer = $("overlayLayer"), canvasHint = $("canvasHint"),
      transLayer = $("transLayer"), transMedia = $("transMedia"), transVideo = $("transVideo"),
      transImage = $("transImage"), transFlash = $("transFlash");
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
      var h = clamp(window.innerHeight - e.clientY - 2, 200, Math.max(200, window.innerHeight * 0.5));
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
    for (var i = 0; i < arr.length; i++) { var c = arr[i]; if (t >= c.start && t < c.end) { c.track = track; return c; } }
    return null;
  }
  function getClip(track, id) {
    var arr = S.tracks[track];
    for (var i = 0; i < arr.length; i++) if (arr[i].id === id) { arr[i].track = track; return arr[i]; }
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
  function urlDuration(url, kind) {
    return new Promise(function (res) {
      if (kind === "image") { res(5); return; }
      var el = (kind === "audio" || kind === "voice") ? document.createElement("audio") : document.createElement("video");
      el.preload = "metadata";
      el.onloadedmetadata = function () { var d = el.duration && isFinite(el.duration) ? el.duration : 5; res(d); };
      el.onerror = function () { res(5); };
      el.src = url;
    });
  }
  function addVoiceFromUrl(url, label) {
    showStatus("生成语音…");
    return urlDuration(url, "voice").then(function (dur) {
      var clip = {
        id: uid(), track: "voice", kind: "voice", src: url, label: label || "AI 配音",
        start: 0, end: dur, effectIn: "fade", effectOut: "fade"
      };
      placeAt("voice", clip);
      hideStatus(); toast("已生成播报语音片段");
      renderAll(); scheduleAutoSave();
    }).catch(function (e) { hideStatus(); toast("生成语音失败：" + e.message); });
  }
  function setupTtsPanel() {
    if (!$("genTtsPanel")) return;
    // 折叠
    var head = $("ttsHead"), body = $("ttsBody");
    if (head && body) head.onclick = function () {
      var open = !body.classList.contains("hidden");
      body.classList.toggle("hidden", open);
      head.classList.toggle("folded", open);
    };
    // 拉取可用音色（失败则回退到已知 8 个）
    var sel = $("ttsVoice");
    function fillFallback() {
      var F = [
        ["zh-CN-XiaoxiaoNeural", "女（温柔）"], ["zh-CN-XiaoyiNeural", "女（活泼）"],
        ["zh-CN-YunxiNeural", "男（年轻）"], ["zh-CN-YunjianNeural", "男"],
        ["zh-CN-YunxiaNeural", "男"], ["zh-CN-YunyangNeural", "男（新闻）"],
        ["zh-CN-liaoning-XiaobeiNeural", "女（辽宁）"], ["zh-CN-shaanxi-XiaoniNeural", "女（陕西）"]
      ];
      if (!sel) return;
      sel.innerHTML = "";
      F.forEach(function (p) {
        var o = document.createElement("option"); o.value = p[0];
        o.textContent = p[0] + "（" + p[1] + "）"; sel.appendChild(o);
      });
    }
    if (sel) {
      fetch("/api/broadcast/tts/voices").then(function (r) { return r.json(); }).then(function (j) {
        if (!j.ok || !j.voices || !j.voices.length) { fillFallback(); return; }
        sel.innerHTML = "";
        j.voices.forEach(function (v) {
          var o = document.createElement("option"); o.value = v.name;
          var g = v.gender === "Female" ? "女" : (v.gender === "Male" ? "男" : "");
          o.textContent = v.name + (g ? "（" + g + "）" : "");
          sel.appendChild(o);
        });
      }).catch(function () { fillFallback(); });
    }
    // 生成
    var run = $("ttsRun");
    if (run) run.onclick = function () {
      var voice = sel ? sel.value : "";
      var txt = $("ttsText") ? $("ttsText").value.trim() : "";
      if (!voice) { toast("请先选择播报音色"); return; }
      if (!txt) { toast("请输入要配音的文案"); return; }
      var prog = $("ttsProg"), tip = $("ttsTip");
      if (prog) prog.classList.remove("hidden");
      if (tip) tip.textContent = "";
      fetch("/api/broadcast/tts", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ text: txt, voice: voice })
      }).then(function (r) { return r.json(); }).then(function (j) {
        if (prog) prog.classList.add("hidden");
        if (!j.ok) { if (tip) tip.textContent = "生成失败：" + (j.error || "未知错误"); toast("生成失败"); return; }
        var label = (sel && sel.selectedIndex >= 0) ? sel.options[sel.selectedIndex].textContent : voice;
        addVoiceFromUrl(j.url, label);
        if ($("ttsText")) $("ttsText").value = "";
        if (tip) tip.textContent = "已生成并加入播报语音轨 ✓";
      }).catch(function (e) {
        if (prog) prog.classList.add("hidden");
        if (tip) tip.textContent = "生成失败：" + e.message; toast("生成失败");
      });
    };
  }

  /* 字幕可选字体（常见好看的字体，带跨平台 fallback 链；英文在前、中文随后） */
  function _defaultFontOptions() {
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
  function subFontOptions() {
    if (APP_CONFIG && APP_CONFIG.fonts && APP_CONFIG.fonts.length) return APP_CONFIG.fonts;
    return _defaultFontOptions();
  }
  /* 大字报模式默认配置（每条字幕可单独开启，存于 style.dazibao） */
  function defaultDazibao() {
    return { enabled: false, segments: 3, randomStrength: 0.6, splitMode: "auto", parts: [], keyText: "", keyColor: "#FFD23F", keyFont: "", accent: "", template: "A", seed: 0, flow: { enabled: false, rotDur: 0.45, baseY: 0.72, lineGap: 1.42, fontScale: 1 } };
  }
  /* 字幕默认样式（新增字幕段统一走这里，保证手动导入与 AI 生成外观一致） */
  function defaultSubStyle() {
    var d = (APP_CONFIG && APP_CONFIG.subtitle_default_style) || {};
    return Object.assign(
      { font: 0.045, color: "#ffffff", bg: "rgba(0,0,0,0.45)", align: "center", x: 0.5, y: 0.82, scale: 1, width: 0.88, fontFamily: "",
        bold: false, italic: false, outline: 2, outlineColor: "#000000", shadow: 0, shadowColor: "#000000",
        dazibao: defaultDazibao() },
      d
    );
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
      if (e.metaKey || e.ctrlKey) { toggleSelect(track, clip.id); return; } // Ctrl/Cmd 点选：切换归属多选集合，不拖动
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
  // 播放头本身可拖拽（.hit / .knob 已设 pointer-events:auto，事件冒泡到 playheadEl）
  playheadEl.addEventListener("mousedown", function (e) {
    e.preventDefault(); e.stopPropagation();
    document.body.style.cursor = "col-resize";
    seekFromEvent(e);
    var mv = function (ev) { seekFromEvent(ev); };
    var up = function () { document.removeEventListener("mousemove", mv); document.removeEventListener("mouseup", up); document.body.style.cursor = ""; };
    document.addEventListener("mousemove", mv); document.addEventListener("mouseup", up);
  });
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
    var sb = clip.transform.scale || 1;
    var bx = clip.transform.x || 0, by = clip.transform.y || 0;
    var D = clip.end - clip.start;
    var eww = camEWW(clip, D), EWW_in = eww[0], EWW_out = eww[1];
    var din = (clip.effectIn && clip.effectIn !== "none") ? (clip.effectInDur || EFFECT_DEFAULT_DUR) : 0;
    var dout = (clip.effectOut && clip.effectOut !== "none") ? (clip.effectOutDur || EFFECT_DEFAULT_DUR) : 0;
    var op = 1, type = "none", f = 1;
    if (din > 0 && t < clip.start + din) { type = clip.effectIn; f = (t - clip.start) / din; }
    else if (dout > 0 && t > clip.end - dout) { type = clip.effectOut; f = (clip.end - t) / dout; }
    f = clamp(f, 0, 1);
    if (type === "fade") op = f;  // 仅 fade 影响透明度；运镜不影响

    // 解析出现/退出配对，确定稳定态与退出方向（保证连续无跳变）
    var inZ = _zoomPair(clip.effectIn), outZRaw = _zoomPair(clip.effectOut);
    var steadyZ = inZ ? inZ[1] : (outZRaw ? outZRaw[0] : 1);
    var outZEff = outZRaw ? [steadyZ, steadyZ === 1 ? ZOOM_MAX : 1] : null;

    var inXP = _panPair(clip.effectIn, "x"), inYP = _panPair(clip.effectIn, "y");
    var outXRaw = _panPair(clip.effectOut, "x"), outYRaw = _panPair(clip.effectOut, "y");
    var steadyX = inXP ? inXP[1] : (outXRaw ? outXRaw[0] : 0.5);
    var steadyY = inYP ? inYP[1] : (outYRaw ? outYRaw[0] : 0.5);
    var outXEff = outXRaw ? [steadyX, 1 - steadyX] : null;
    var outYEff = outYRaw ? [steadyY, 1 - steadyY] : null;
    var panActive = !!(inXP || inYP || outXRaw || outYRaw);
    var zoomActive = !!(inZ || outZRaw);

    // 缩放因子 Z(t) = 基础scale × 运镜基准 × 时间缩放
    var Z = 1;
    if (zoomActive) Z = _cam(t, clip.start, clip.end, EWW_in, EWW_out, inZ, outZEff, 1);
    var baseScale = panActive ? PAN_SCALE : 1;
    Z = sb * baseScale * Z;

    // 平移分数 px,py ∈[0,1]（0=顶/左对齐，1=底/右对齐，0.5=居中）
    var px = 0.5, py = 0.5;
    if (panActive) {
      px = _cam(t, clip.start, clip.end, EWW_in, EWW_out, inXP, outXEff, 0.5);
      py = _cam(t, clip.start, clip.end, EWW_in, EWW_out, inYP, outYEff, 0.5);
    }

    // 对齐偏移：画面放大 Z 倍后按 px,py 平移，某边始终顶住视频区域边缘 -> 全程覆盖
    // （与导出 videoClipFilter 的 crop 模型严格等价：px=0->左/顶对齐，px=1->右/底对齐）
    var tx = w * (Z - 1) / 2 * (1 - 2 * px) + bx * w;
    var ty = h * (Z - 1) / 2 * (1 - 2 * py) + by * h;
    // 防止静态偏移(bx,by)叠加导致某边露出空隙：把平移夹在「放大后多余量」范围内（与导出 crop 的 max/min 等价）
    var _hw = w * (Z - 1) / 2, _hh = h * (Z - 1) / 2;
    if (_hw > 0) tx = Math.max(-_hw, Math.min(_hw, tx));
    if (_hh > 0) ty = Math.max(-_hh, Math.min(_hh, ty));

    // 兼容旧的 slide/scale-in（仅预览，不导出）
    if (type === "slide-up") ty += (1 - f) * h * 0.06;
    else if (type === "slide-left") tx += (1 - f) * w * 0.06;
    else if (type === "scale-in") Z *= (0.85 + 0.15 * f);

    el.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + Z + ")";
    el.style.opacity = op;
  }

  var curBaseSrc = "";
  // 计算某视频/图片片段在时间轴 t 的源偏移（xfade 语义：若上一片段→本片段有转场，
  // 本片段内容提前 dur 进场，源偏移整体 +dur；与导出 xfade 消耗本片段头部 dur 秒严格一致）
  function videoSrcOffset(clip, t) {
    var off = t - clip.start; if (!(off >= 0)) off = 0;
    var list = S.tracks.video, k = list.indexOf(clip);
    if (k > 0) {
      var tr = transOf(S, list[k - 1]);
      if (tr) off += tr.dur;
    }
    return off;
  }
  // ---- 片段间转场叠层：转场窗口内把「下一片段」铺在底片之上，按类型做 CSS 近似（与导出 xfade 一一对应）----
  function updateTransitionLayer(trans, p, elapsed) {
    if (!transLayer) return;
    if (!trans || !(p >= 0) || p >= 1) {
      transLayer.style.display = "none";
      if (transVideo && !transVideo.paused) transVideo.pause();
      return;
    }
    transLayer.style.display = "block";
    var nx = trans.next;
    var media = transImage;
    if (nx.kind === "video") {
      if (transVideo.getAttribute("src") !== nx.src) { transVideo.pause(); transVideo.src = nx.src; transVideo.load(); }
      transImage.style.display = "none"; transVideo.style.display = "block"; media = transVideo;
      var off = Math.max(0, elapsed);
      if (S.playing) {
        if (transVideo.paused) {
          if (transVideo.readyState >= 1) { try { transVideo.currentTime = off; } catch (e) {} transVideo.play().catch(function () {}); }
        } else if (Math.abs((transVideo.currentTime || 0) - off) > 0.4) {
          try { transVideo.currentTime = off; } catch (e) {}
        }
      } else {
        if (!transVideo.paused) transVideo.pause();
        try { transVideo.currentTime = off; } catch (e) {}
      }
    } else {
      if (transVideo.getAttribute("src")) { transVideo.pause(); transVideo.removeAttribute("src"); transVideo.load(); }
      transVideo.style.display = "none";
      transImage.style.display = "block"; media = transImage;
      if (transImage.getAttribute("src") !== nx.src) transImage.src = nx.src;
    }
    // 下一片段自身的取景变换（位置/缩放；出现/退出效果已废弃，不会读到）
    applyEffect(media, nx, nx.start + elapsed + trans.dur, SW, SH);
    // 类型近似（导出侧为同名 ffmpeg xfade）
    var p2 = clamp(p, 0, 1), pc = p2 * 100;
    transMedia.style.opacity = 1; transMedia.style.transform = "none"; transMedia.style.clipPath = "none";
    transMedia.style.webkitMaskImage = "none"; transMedia.style.maskImage = "none";
    transFlash.style.opacity = 0; transFlash.style.background = "transparent";
    switch (trans.type) {
      case "fade": case "dissolve":
        transMedia.style.opacity = p2; break;
      case "fadeblack":
        transFlash.style.background = "#000"; transFlash.style.opacity = 1 - Math.abs(1 - 2 * p2); break;
      case "fadewhite":
        transFlash.style.background = "#fff"; transFlash.style.opacity = 1 - Math.abs(1 - 2 * p2); break;
      case "wipeleft":  transMedia.style.clipPath = "inset(0 0 0 " + (100 - pc) + "%)"; break;
      case "wiperight": transMedia.style.clipPath = "inset(0 " + (100 - pc) + "% 0 0)"; break;
      case "wipeup":    transMedia.style.clipPath = "inset(0 0 " + (100 - pc) + "% 0)"; break;
      case "wipedown":  transMedia.style.clipPath = "inset(" + (100 - pc) + "% 0 0 0)"; break;
      case "slideleft":  transMedia.style.transform = "translateX(" + (100 - pc) + "%)"; break;
      case "slideright": transMedia.style.transform = "translateX(-" + (100 - pc) + "%)"; break;
      case "slideup":    transMedia.style.transform = "translateY(" + (100 - pc) + "%)"; break;
      case "slidedown":  transMedia.style.transform = "translateY(-" + (100 - pc) + "%)"; break;
      case "circleopen": case "radial":
        // 圆形展开：后段在**逐渐变大的圆内**显现（与 xfade circleopen 一致）
        transMedia.style.clipPath = "circle(" + (p2 * 75) + "% at 50% 50%)"; break;
      case "circleclose":
        // 圆形收缩：**前段收缩成圆、后段从四周涌入**（xfade 实测：圆内=A、圆外=B）。
        // 因此不能用 clipPath（那是"圆内显示后段"，方向正好相反），要用 mask 把后段的圆内区域挖空、露出底片上的前段。
        var _mr = Math.max(0, (1 - p2) * 100);
        var _mk = "radial-gradient(circle farthest-corner at 50% 50%, transparent " + _mr + "%, black " + _mr + "%)";
        transMedia.style.webkitMaskImage = _mk; transMedia.style.maskImage = _mk; break;
      case "smoothleft":  transMedia.style.clipPath = "inset(0 0 0 " + (100 - pc) + "%)"; break;
      case "smoothright": transMedia.style.clipPath = "inset(0 " + (100 - pc) + "% 0 0)"; break;
      case "smoothup":    transMedia.style.clipPath = "inset(0 0 " + (100 - pc) + "% 0)"; break;
      case "smoothdown":  transMedia.style.clipPath = "inset(" + (100 - pc) + "% 0 0 0)"; break;
      default:
        transMedia.style.opacity = p2;
    }
  }
  // 转场收尾保持：转场窗口已结束、主画面尚未就绪时，叠层继续满屏显示「下一片段」（转场已完成态），防闪帧
  function holdTransitionLayer(trans, srcOff) {
    if (!transLayer) return;
    transLayer.style.display = "block";
    var nx = trans.next;
    var media = transImage;
    if (nx.kind === "video") {
      if (transVideo.getAttribute("src") !== nx.src) { transVideo.pause(); transVideo.src = nx.src; transVideo.load(); }
      transImage.style.display = "none"; transVideo.style.display = "block"; media = transVideo;
      var off = Math.max(0, srcOff);
      if (S.playing) {
        if (transVideo.paused) {
          if (transVideo.readyState >= 1) { try { transVideo.currentTime = off; } catch (e) {} transVideo.play().catch(function () {}); }
        } else if (Math.abs((transVideo.currentTime || 0) - off) > 0.4) {
          try { transVideo.currentTime = off; } catch (e) {}
        }
      } else {
        if (!transVideo.paused) transVideo.pause();
        try { transVideo.currentTime = off; } catch (e) {}
      }
    } else {
      transVideo.style.display = "none";
      transImage.style.display = "block"; media = transImage;
      if (transImage.getAttribute("src") !== nx.src) transImage.src = nx.src;
    }
    applyEffect(media, nx, nx.start + srcOff, SW, SH);
    // 转场已完成：满屏正常显示，不带任何过渡状态
    transMedia.style.opacity = 1; transMedia.style.transform = "none"; transMedia.style.clipPath = "none";
    transMedia.style.webkitMaskImage = "none"; transMedia.style.maskImage = "none";
    transFlash.style.opacity = 0; transFlash.style.background = "transparent";
  }
  // 预载下一片段媒体：片段 A 激活期间就提前加载 B——转场窗口通常只有零点几秒，
  // 现载现放来不及解码，表现为「转场不生效」+ 主线程解码卡顿；提前预载后窗口一开即可显示，
  // 且同一 URL 已进 HTTP 缓存，边界处 baseVideo 切换源也更快。
  // 硬切（type=none）同样预载：边界切换时叠层可直接顶上，消除黑屏。
  function prepareTransitionMedia(nx) {
    if (!nx || !transLayer) return;
    if (nx.kind === "video") {
      if (transVideo.getAttribute("src") !== nx.src) { transVideo.pause(); transVideo.src = nx.src; transVideo.load(); }
    } else {
      if (transImage.getAttribute("src") !== nx.src) transImage.src = nx.src;
    }
  }
  function renderCanvasAt(t) {
    // ---- 视频/图片 主画面 ----
    var vclip = activeClip("video", t);
    var _vl = S.tracks.video, _vk = vclip ? _vl.indexOf(vclip) : -1;
    // ---- 片段间转场窗口：当前片段结尾 dur 秒内，下一片段提前进场（与导出 xfade 重叠一致）----
    var trans = vclip ? transOf(S, vclip) : null;
    var inTrans = false, winStart = 0;
    if (trans && t >= vclip.end - trans.dur && t < vclip.end) { inTrans = true; winStart = vclip.end - trans.dur; }
    // ---- 边界防闪帧（硬切同样适用）：B 已成为当前片段，但主画面（baseVideo/baseImage）尚未加载/seek 完成，
    //      继续用叠层满屏显示 B，主画面就绪后的下一次渲染自动撤掉（避免黑帧/旧帧闪现）----
    var holdTrans = null, holdOff = 0;
    if (!inTrans && vclip && _vk > 0) {
      var _prev = _vl[_vk - 1];
      // 有转场用转场语义；硬切（none/未配置）也做握手，叠层以「转场完成态」满屏显示 B
      var _itr = transOf(S, _prev) || { type: "none", dur: 0, next: vclip };
      var _ready = (vclip.kind === "video")
        ? (curBaseSrc === vclip.src && baseVideo.readyState >= 2 && !baseVideo.seeking)
        : (curBaseSrc === vclip.src && baseImage.complete && baseImage.naturalWidth > 0);
      if (!_ready) { holdTrans = _itr; holdOff = videoSrcOffset(vclip, t); }
    }
    if (inTrans) updateTransitionLayer(trans, (t - winStart) / trans.dur, t - winStart);
    else if (holdTrans) holdTransitionLayer(holdTrans, holdOff);
    else {
      updateTransitionLayer(null, 0, 0);
      // 预载下一片段（无论边界是转场还是硬切），切换零等待
      if (vclip && _vk >= 0 && _vk < _vl.length - 1) prepareTransitionMedia(_vl[_vk + 1]);
    }
    if (vclip) {
      canvasHint.style.display = "none"; stage.classList.remove("empty");
      if (vclip.kind === "video") {
        baseImage.style.display = "none"; baseVideo.style.display = "block";
        var voff = videoSrcOffset(vclip, t); if (!(voff >= 0)) voff = 0;
        var vSrcChanged = (curBaseSrc !== vclip.src);
        if (vSrcChanged) {
          if (baseVideo._onReady) { try { baseVideo.removeEventListener("loadedmetadata", baseVideo._onReady); } catch (e) {} }
          curBaseSrc = vclip.src;
          baseVideo._want = voff;
          baseVideo.src = vclip.src; baseVideo.load();
          baseVideo._onReady = function () {
            try { if (isFinite(baseVideo._want)) baseVideo.currentTime = baseVideo._want; } catch (e) {}
            baseVideo._want = null;
            // seek 完成后重绘一次：撤掉「转场收尾保持」叠层（暂停态没有渲染循环驱动）
            var _onSeeked = function () {
              baseVideo.removeEventListener("seeked", _onSeeked);
              try { renderCanvasAt(S.playhead); } catch (e2) {}
            };
            baseVideo.addEventListener("seeked", _onSeeked);
            if (S.playing) baseVideo.play().catch(function () {});
          };
          baseVideo.addEventListener("loadedmetadata", baseVideo._onReady);
        }
        if (S.playing) {
          if (!vSrcChanged) {
            if (baseVideo.paused) {
              if (baseVideo.readyState >= 1) {
                baseVideo.play().catch(function () {});
                try { if (isFinite(voff)) baseVideo.currentTime = voff; } catch (e) {}
              }
            } else if (Math.abs((baseVideo.currentTime || 0) - voff) > 0.4) {
              try { baseVideo.currentTime = voff; } catch (e) {}
            }
          }
        } else if (!baseVideo.paused) baseVideo.pause();
        applyEffect(baseVideo, vclip, t, SW, SH);
      } else {
        baseVideo.style.display = "none"; baseImage.style.display = "block";
        if (curBaseSrc !== vclip.src) {
          // 加载完成后重绘一次：撤掉「转场收尾保持」叠层（curBaseSrc 已更新，不会循环触发）
          baseImage.onload = function () { try { renderCanvasAt(S.playhead); } catch (e2) {} };
          baseImage.src = vclip.src; curBaseSrc = vclip.src;
        }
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
  /* ---------------- 音量（混音）----------------
   * 预览走 Web Audio GainNode（可 >100% 放大，与导出一致）；不可用时回退 element.volume（上限 100%）。
   * 导出走 ffmpeg volume 滤镜，倍率由同一个 volMult() 计算，保证预览与成片听感一致。
   * 100% = 系统推荐平衡：语音 2.0x、音乐 0.4x（amix 归一化会把语音压低，故语音预提亮、音乐预压低）。
   */
  var VOL_BASE = { voice: 2.0, audio: 0.4 }; // 100% 时的 ffmpeg 倍率
  function volPct(kind) {
    var v = (kind === "voice") ? S.voiceVolume : S.musicVolume;
    if (v == null || isNaN(v)) v = 100;
    return Math.max(0, Math.min(200, Number(v)));
  }
  function volMult(kind) { return VOL_BASE[kind] * (volPct(kind) / 100); }
  function volEl(kind) { return (kind === "voice") ? voiceEl : audioEl; }

  var _actx = null;
  function ensureAudioCtx() {
    if (_actx) return _actx;
    try {
      var AC = window.AudioContext || window.webkitAudioContext;
      if (AC) _actx = new AC();
    } catch (e) { _actx = null; }
    return _actx;
  }
  // 挂载 GainNode。createMediaElementSource 每个元素只能调一次，故成功后记忆在 el._gainNode。
  // 一旦走 Web Audio，element.volume 不再生效，所有音量都必须经由该节点。
  function bindGainNode(el) {
    if (!el) return null;
    if (el._gainNode) return el._gainNode;
    if (el._noGain) return null;
    var ctx = ensureAudioCtx();
    if (!ctx) { el._noGain = true; return null; }
    try {
      var src = ctx.createMediaElementSource(el);
      var g = ctx.createGain();
      src.connect(g); g.connect(ctx.destination);
      el._gainNode = g;
      return g;
    } catch (e) { el._noGain = true; return null; }
  }
  // 应用线性倍率（1 = 原始音量，可 >1）。播放中每帧调用，故也负责在用户手势后恢复 AudioContext。
  function applyGain(el, mult) {
    if (!el) return;
    var g = bindGainNode(el);
    if (g) {
      try {
        if (_actx && _actx.state === "suspended" && _actx.resume) _actx.resume().catch(function () {});
        g.gain.value = mult;
        return;
      } catch (e) {}
    }
    try { el.volume = Math.max(0, Math.min(1, mult)); } catch (e) {} // 回退：最多 100%
  }

  function syncAudioTrack(el, track, t) {
    var c = activeClip(track, t);
    if (!c) { if (!el.paused) el.pause(); return; }
    var off = t - c.start; if (!(off >= 0)) off = 0;
    var srcChanged = (el._src !== c.src);
    if (srcChanged) {
      if (el._onReady) { try { el.removeEventListener("loadedmetadata", el._onReady); } catch (e) {} }
      el._src = c.src;
      el._want = off;
      el.src = c.src; el.load();
      // 等元数据就绪后再统一 seek+play，避免「未可定位就 play→seek 打断 play」导致永不发声
      el._onReady = function () {
        try { if (isFinite(el._want)) el.currentTime = el._want; } catch (e) {}
        el._want = null;
        if (S.playing) { applyGain(el, volMult(track)); el.play().catch(function () {}); }
      };
      el.addEventListener("loadedmetadata", el._onReady);
    }
    if (S.playing) {
      applyGain(el, volMult(track)); // 每帧同步音量：拖动滑块即时生效
      if (srcChanged) return; // 交给 loadedmetadata 处理
      if (el.paused) {
        if (el.readyState >= 1) { // 已可定位才 play+seek，否则交 onReady
          el.play().catch(function () {});
          try { if (isFinite(off)) el.currentTime = off; } catch (e) {}
        }
      } else if (Math.abs((el.currentTime || 0) - off) > 0.4) {
        try { el.currentTime = off; } catch (e) {} // 仅校正大漂移，避免每帧 seek
      }
    } else {
      if (!el.paused) el.pause();
      else if (el._src === c.src && el.readyState >= 1) { try { if (isFinite(off)) el.currentTime = off; } catch (e) {} } // 暂停时同步定位，确保续播位置正确
    }
  }
  function renderSubtitle(t) {
    var c = activeClip("subtitle", t);
    var box = overlayLayer.querySelector(".subtitle-box");
    var dz = null;
    if (c) { dz = c.style && c.style.dazibao; if (!dz) dz = c.style.dazibao = defaultDazibao(); }
    // 动态流：侧边残影可能在「两条字幕之间的空隙」也要显示，故先于活动片段判断处理层
    var flowList = dazibaoFlowClips(S);
    if (flowList.length) {
      var layer = ensureDazibaoLayer();
      renderFlowResidual(layer, t, flowList);
      if (c && dz && dz.enabled) {
        if (isFlowClip(c)) renderFlowBatch(layer, t, c, dz, flowList.indexOf(c));
        else renderDazibaoStatic(layer, t, c, dz);
        layer.classList.toggle("selected", !!isSelected("subtitle", c.id));
        if (box) box.style.display = "none";
        return;
      }
      layer.classList.remove("selected");
      // 活动字幕是普通字幕（或无活动字幕）→ 层里只留残影，继续走下面的常规渲染
    }
    if (!c) { if (box) box.style.display = "none"; if (!flowList.length) clearDazibao(); return; }
    if (!box) { box = document.createElement("div"); box.className = "subtitle-box"; overlayLayer.appendChild(box); attachSubtitleDrag(box); }
    if (dz.enabled) { box.style.display = "none"; renderDazibao(t, c, dz); return; }
    if (!flowList.length) clearDazibao();
    box.style.display = "block";
    box.textContent = c.text;
    box.style.color = (c.style && c.style.color) || "#fff";
    box.style.background = (c.style && c.style.bg) || "rgba(0,0,0,0.45)";
    box.style.textAlign = (c.style && c.style.align) || "center";
    box.style.fontFamily = (c.style && c.style.fontFamily) || "";
    box.style.fontWeight = (c.style && c.style.bold) ? "700" : "400";
    box.style.fontStyle = (c.style && c.style.italic) ? "italic" : "normal";
    var _ow = (c.style && c.style.outline != null) ? c.style.outline : 2;
    box.style.webkitTextStroke = _ow > 0 ? (_ow + "px " + ((c.style && c.style.outlineColor) || "#000000")) : "0";
    var _sw = (c.style && c.style.shadow != null) ? c.style.shadow : 0;
    box.style.textShadow = _sw > 0 ? ("0 0 " + _sw + "px " + ((c.style && c.style.shadowColor) || "#000000")) : "none";
    box.style.fontSize = ((c.style && c.style.font) || 0.045) * SH * ((c.style && c.style.scale) || 1) + "px";
    var x = (c.style && c.style.x != null) ? c.style.x : 0.5;
    var y = (c.style && c.style.y != null) ? c.style.y : 0.82;
    box.style.left = (x * 100) + "%"; box.style.top = (y * 100) + "%";
    var sw = (c.style && c.style.width != null) ? c.style.width : 0.88;
    box.style.width = (sw * 100) + "%";
    box.style.maxWidth = "100%";
    var sc = 1, ty = 0, tx = 0, op = 1, type = "none", f = 1;
    var din = c.effectIn && c.effectIn !== "none" ? (c.effectInDur || 0.5) : 0;
    var dout = c.effectOut && c.effectOut !== "none" ? (c.effectOutDur || 0.5) : 0;
    if (din > 0 && t < c.start + din) { type = c.effectIn; f = (t - c.start) / din; }
    else if (dout > 0 && t > c.end - dout) { type = c.effectOut; f = (c.end - t) / dout; }
    f = clamp(f, 0, 1);
    var ae = (type === "none") ? c.effectIn : type;
    if (type === "fade") op = f;
    else if (type === "slide-up") ty = (1 - f) * 24;
    else if (type === "slide-left") tx = (1 - f) * 40;
    else if (type === "scale-in") sc *= (0.85 + 0.15 * f);
    if (ae === "zoom-in") sc *= (1 + 0.15 * f);
    else if (ae === "zoom-out") sc *= (1 + 0.15 * (1 - f));
    else if (ae === "pan-up") ty = (1 - f) * 24;
    else if (ae === "pan-down") ty = -(1 - f) * 24;
    else if (ae === "pan-left") tx = (1 - f) * 40;
    else if (ae === "pan-right") tx = -(1 - f) * 40;
    box.style.transform = "translate(-50%,-50%) scale(" + sc + ") translate(" + tx + "px," + ty + "px)";
    box.style.opacity = op;
    var sel = isSelected("subtitle", c.id);
    box.classList.toggle("selected", !!sel);
  }

  // ---------- 大字报模式：把一条字幕拆成多段，在画面内随机错落插入 ----------
  function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  function hashStr(s) { var h = 2166136261; for (var i = 0; i < s.length; i++) { h ^= s.charCodeAt(i); h = Math.imul(h, 16777619); } return h >>> 0; }
  function splitText(t, n) { if (n <= 1) return [t]; var chars = Array.from(t); var total = chars.length; if (total <= n) return chars.map(function (c) { return c; }); var out = []; for (var s = 0; s < n; s++) { var start = Math.round(s * total / n); var end = Math.round((s + 1) * total / n); out.push(chars.slice(start, end).join("")); } return out; }
  // 返回该字幕大字报的真实分段：parts=各段文本，starts=每段首字符在原文 c.text 中的索引（用于重点词高亮）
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
  // ---------- 大字报·动态流：逐句跳出 → 上顶 → 整组 90° 甩向侧边，侧边留末句竖排残影 ----------
  // 纯函数区：预览(broadcast.js)与导出(broadcast-export.js)各持一份完全相同的实现，
  // 由 _dzflow_validate.js 抽取两份真实源码交叉比对输出，防止两边算法漂移。
  function defaultDazibaoFlow() {
    return { enabled: false, rotDur: 0.45, baseY: 0.72, lineGap: 1.42, fontScale: 1 };
  }
  // 侧边残影的落点常量（不开放到面板，保证预览/导出与批次间严格一致）
  var DZF_SIDE_INSET = 0.13, DZF_SIDE_Y = 0.6, DZF_SIDE_SCALE = 0.72;
  // 字号参考字数：动态流中某句字数 ≈ REF 时取基准字号；字越少→越大，字越多→越小（开方缓和）
  var DZF_REF_CHARS = 7;
  function flowSegFont(base, L) {
    var raw = base * Math.sqrt(DZF_REF_CHARS / Math.max(1, L));
    return Math.max(Math.round(base * 0.5), Math.min(Math.round(base * 2.0), Math.round(raw)));
  }
  function flowCfg(dz) {
    var f = (dz && dz.flow) || {}, d = defaultDazibaoFlow();
    return {
      enabled: !!f.enabled,
      rotDur: f.rotDur != null ? +f.rotDur : d.rotDur,
      baseY: f.baseY != null ? +f.baseY : d.baseY,
      lineGap: f.lineGap != null ? +f.lineGap : d.lineGap,
      fontScale: f.fontScale != null ? +f.fontScale : d.fontScale
    };
  }
  function isFlowClip(c) {
    var dz = c && c.style && c.style.dazibao;
    return !!(dz && dz.enabled && dz.flow && dz.flow.enabled);
  }
  // 全部启用动态流的字幕，按开始时间排序 —— 下标即「批次序号」，决定左右交替方向
  function dazibaoFlowClips(St) {
    return ((St && St.tracks && St.tracks.subtitle) || []).filter(isFlowClip)
      .slice().sort(function (a, b) { return a.start - b.start; });
  }
  // 单批次的时间轴 + 几何方案
  function dazibaoFlowPlan(c, dz, batchIndex, W, H) {
    var cfg = flowCfg(dz);
    var seg = dazibaoSegments(c.text, dz);
    var n = Math.max(1, seg.parts.length);
    var D = Math.max(0.3, c.end - c.start);
    var rotDur = Math.max(0.15, Math.min(cfg.rotDur, D * 0.4));
    var bodyDur = D - rotDur;
    var slot = bodyDur / n;
    var pushDur = Math.max(0.08, Math.min(0.3, slot * 0.6));
    var fs = Math.max(8, Math.round(H * 0.066 * cfg.fontScale)); // 7 字参考字号
    // 逐句字号：字越少越大（开方缓和），夹在 [0.5fs, 2fs]
    var segFs = seg.parts.map(function (p) { return flowSegFont(fs, Array.from(p).length); });
    var fsMax = segFs.reduce(function (a, b) { return Math.max(a, b); }, fs);
    var lineH = fsMax * cfg.lineGap;
    var dir = (batchIndex % 2 === 0) ? -1 : 1; // -1 逆时针→左侧，+1 顺时针→右侧
    var times = [];
    for (var i = 0; i < n; i++) times.push(c.start + i * slot);
    return {
      n: n, parts: seg.parts, starts: seg.starts,
      fs: fs, segFs: segFs, fsMax: fsMax, lineH: lineH, baseY: H * cfg.baseY, cx: W / 2,
      slot: slot, pushDur: pushDur, rise: lineH * 0.9,
      rotDur: rotDur, rotStart: c.start + bodyDur, rotEnd: c.start + D,
      times: times, dir: dir,
      sideX: dir < 0 ? W * DZF_SIDE_INSET : W * (1 - DZF_SIDE_INSET),
      sideY: H * DZF_SIDE_Y, sideScale: DZF_SIDE_SCALE
    };
  }
  function flowEase(e) { e = clamp(e, 0, 1); return e * e * (3 - 2 * e); }
  // 单句登场的弹跳缩放：0.6 → 过冲 1.08 → 落定 1.0（导出用等价的 ffmpeg 表达式）
  function flowBounce(e) { e = clamp(e, 0, 1); return e < 0.6 ? (0.6 + 0.8 * e) : (1.08 - 0.2 * (e - 0.6)); }
  // 段 j 在 t 时刻已被顶起的行数 —— 写成「若干斜坡之和」而非嵌套 if，导出侧可直译为 ffmpeg 表达式
  function flowLift(P, j, t) {
    var s = 0;
    for (var i = j + 1; i < P.n; i++) s += clamp((t - P.times[i]) / P.pushDur, 0, 1);
    return s;
  }
  function clearDazibao() { var l = overlayLayer.querySelector(".dazibao-layer"); if (l) l.style.display = "none"; }
  function shade(hex, amt) { hex = (hex || "#000").replace("#", ""); if (hex.length === 3) hex = hex.split("").map(function (c) { return c + c; }).join(""); var n = parseInt(hex, 16); var r = (n >> 16) & 255, g = (n >> 8) & 255, b = n & 255; r = Math.max(0, Math.min(255, r + amt)); g = Math.max(0, Math.min(255, g + amt)); b = Math.max(0, Math.min(255, b + amt)); return "#" + ((1 << 24) + (r << 16) + (g << 8) + b).toString(16).slice(1); }
  function applyDazibaoTemplate(seg, dz) {
    var tpl = dz.template || "A", kc = dz.keyColor || "#FFD23F", ac = dz.accent || "";
    if (tpl === "A") { seg.style.color = "#fff"; seg.style.webkitTextStroke = "3px #0c0c14"; seg.style.paintOrder = "stroke"; seg.style.textShadow = "0 6px 18px rgba(0,0,0,.55)"; }
    else if (tpl === "B") { seg.style.color = "#fff"; seg.style.background = "#E60012"; seg.style.borderRadius = "12px"; seg.style.padding = "10px 16px"; seg.style.boxShadow = "0 10px 26px rgba(180,0,12,.5)"; }
    else if (tpl === "C") { seg.style.color = "#fff"; seg.style.background = "linear-gradient(135deg,#6D5BFF,#00C2FF)"; seg.style.borderRadius = "18px"; seg.style.padding = "10px 18px"; seg.style.boxShadow = "0 0 34px rgba(109,91,255,.6),0 10px 26px rgba(0,0,0,.45)"; }
    else if (tpl === "D") { seg.style.color = "#15203a"; seg.style.background = "#fffdf5"; seg.style.border = "3px dashed #15203a"; seg.style.borderRadius = "16px"; seg.style.padding = "9px 16px"; seg.style.boxShadow = "0 12px 24px rgba(0,0,0,.35)"; }
    else if (tpl === "neon") { var nc = ac || "#00F0FF", nc2 = ac ? shade(ac, -40) : "#FF2EC4"; seg.style.color = nc; seg.style.webkitTextStroke = "1.5px #06343a"; seg.style.paintOrder = "stroke"; seg.style.textShadow = "3px 0 " + nc2 + ",-3px 0 " + nc + ",0 0 16px " + nc; }
    else if (tpl === "gold") { seg.style.color = ac || "#FFC23C"; seg.style.webkitTextStroke = "2px #5A3A00"; seg.style.paintOrder = "stroke"; seg.style.textShadow = "2px 2px 0 #6E4A0A,4px 4px 0 #4A3106"; }
    else if (tpl === "block") { var bg = ac || "#FF2D55"; seg.style.color = "#fff"; seg.style.background = bg; seg.style.borderRadius = "12px"; seg.style.padding = "10px 18px"; seg.style.border = "4px solid #111"; seg.style.boxShadow = "6px 6px 0 #111"; }
    else if (tpl === "marker") { var mc = ac || "#39FF14"; seg.style.color = mc; seg.style.webkitTextStroke = "5px #0A3D12"; seg.style.paintOrder = "stroke"; seg.style.textShadow = "0 0 12px " + mc; }
    else if (tpl === "magazine") { seg.style.color = "#111"; seg.style.background = "#fff"; seg.style.border = "4px solid #111"; seg.style.borderRadius = "10px"; seg.style.padding = "10px 16px"; seg.style.boxShadow = "5px 5px 0 #111"; }
    else if (tpl === "rainbow") { var rc = ac || "#FFFFFF"; seg.style.color = rc; seg.style.webkitTextStroke = "1.5px " + rc; seg.style.paintOrder = "stroke"; seg.style.textShadow = "0 -4px 0 #FF2EC4,-4px 3px 0 #FFC23C,4px 3px 0 #2DE2A0,0 0 14px " + rc; }
    else { seg.style.color = "#fff"; seg.style.webkitTextStroke = "3px #0c0c14"; seg.style.paintOrder = "stroke"; seg.style.textShadow = "0 6px 18px rgba(0,0,0,.55)"; }
  }
  function ensureDazibaoLayer() {
    var layer = overlayLayer.querySelector(".dazibao-layer");
    if (!layer) { layer = document.createElement("div"); layer.className = "dazibao-layer"; overlayLayer.appendChild(layer); }
    layer.style.display = "block"; layer.style.position = "absolute"; layer.style.inset = "0"; layer.style.pointerEvents = "none";
    layer.style.transform = "none"; layer.style.opacity = 1;
    layer.innerHTML = "";
    return layer;
  }
  // 造一个大字报文字段（模板样式 + 重点词着色），位置/变换由调用方设置
  function makeDzSeg(c, dz, text, gstart, hl, fs) {
    var seg = document.createElement("div");
    seg.style.position = "absolute"; seg.style.fontWeight = "800"; seg.style.lineHeight = "1.15";
    // 「字体」在大字报模式同样生效（导出 buildDrawText 用 st.fontFamily 选字体文件，预览需保持一致）
    if (c.style && c.style.fontFamily) seg.style.fontFamily = c.style.fontFamily;
    seg.style.textAlign = "center"; seg.style.whiteSpace = "nowrap"; seg.style.transformOrigin = "center center";
    seg.style.fontSize = fs + "px";
    applyDazibaoTemplate(seg, dz);
    var kc = dz.keyColor || "#FFD23F", kf = dz.keyFont ? ("font-family:" + dz.keyFont + ";") : "";
    var html = "";
    Array.from(text).forEach(function (ch, ci) {
      var g = gstart + ci;
      html += hl.has(g) ? ('<span style="color:' + kc + ';' + kf + '">' + ch + '</span>') : ch;
    });
    seg.innerHTML = html;
    return seg;
  }
  // 动态流：绘制一个批次（批内逐句跳出+上顶，尾部整组旋转甩向侧边）
  function renderFlowBatch(layer, t, c, dz, bi) {
    var P = dazibaoFlowPlan(c, dz, bi, SW, SH);
    var hl = highlightSet(c.text, dz.keyText);
    var g = document.createElement("div");
    g.style.position = "absolute"; g.style.inset = "0";
    g.style.transformOrigin = P.cx + "px " + P.baseY + "px";
    var E = (t >= P.rotStart) ? flowEase((t - P.rotStart) / P.rotDur) : 0;
    if (E > 0) {
      // 绕「末句中心」旋转 → 末句原地不动，再整体平移到侧边落点，收敛值与残影完全一致
      g.style.transform = "translate(" + ((P.sideX - P.cx) * E).toFixed(2) + "px," + ((P.sideY - P.baseY) * E).toFixed(2) + "px)"
        + " rotate(" + (P.dir * 90 * E).toFixed(2) + "deg) scale(" + (1 - (1 - P.sideScale) * E).toFixed(4) + ")";
    }
    var cur = Math.min(P.n - 1, Math.max(0, Math.floor((t - c.start) / P.slot)));
    for (var j = 0; j <= cur; j++) {
      if (t < P.times[j]) continue;
      var e = clamp((t - P.times[j]) / P.pushDur, 0, 1);
      var y = P.baseY - P.lineH * flowLift(P, j, t) + (1 - e) * P.rise;
      var seg = makeDzSeg(c, dz, P.parts[j], P.starts[j] || 0, hl, P.segFs[j]);
      seg.style.left = P.cx + "px"; seg.style.top = y.toFixed(2) + "px";
      seg.style.transform = "translate(-50%,-50%) scale(" + flowBounce(e).toFixed(4) + ")";
      // 旋转甩出过程中，除末句外全部淡出，最终只剩末句留在侧边
      seg.style.opacity = (j === P.n - 1) ? 1 : clamp(1 - E * 1.6, 0, 1);
      g.appendChild(seg);
    }
    layer.appendChild(g);
  }
  // 动态流：绘制「上一批末句」的侧边竖排残影（同一时刻最多一条，新残影出现时旧的淡出）
  function renderFlowResidual(layer, t, list) {
    var m = -1;
    for (var k = 0; k < list.length; k++) { if (t >= list[k].end) m = k; else break; }
    if (m < 0) return;
    var c = list[m], dz = c.style.dazibao;
    var P = dazibaoFlowPlan(c, dz, m, SW, SH);
    var alpha = 1, nx = list[m + 1];
    if (nx) {
      var Pn = dazibaoFlowPlan(nx, nx.style.dazibao, m + 1, SW, SH);
      if (t >= Pn.rotStart) alpha = clamp(1 - flowEase((t - Pn.rotStart) / Pn.rotDur) * 1.25, 0, 1);
    }
    if (alpha <= 0) return;
    var hl = highlightSet(c.text, dz.keyText);
    var seg = makeDzSeg(c, dz, P.parts[P.n - 1], P.starts[P.n - 1] || 0, hl, P.segFs[P.n - 1]);
    seg.style.left = P.sideX + "px"; seg.style.top = P.sideY + "px";
    seg.style.transform = "translate(-50%,-50%) rotate(" + (P.dir * 90) + "deg) scale(" + P.sideScale + ")";
    // 最后一句留在屏幕上（侧边残影）时，整体 50% 透明（颜色变半透明），下一批旋转进来时再淡出到 0
    seg.style.opacity = (alpha * 0.5).toFixed(3);
    layer.appendChild(seg);
  }
  function renderDazibao(t, c, dz) {
    var layer = ensureDazibaoLayer();
    renderDazibaoStatic(layer, t, c, dz);
    layer.classList.toggle("selected", !!isSelected("subtitle", c.id));
  }
  function renderDazibaoStatic(layer, t, c, dz) {
    var sc = 1, ty = 0, tx = 0, op = 1, type = "none", f = 1;
    var din = c.effectIn && c.effectIn !== "none" ? (c.effectInDur || 0.5) : 0;
    var dout = c.effectOut && c.effectOut !== "none" ? (c.effectOutDur || 0.5) : 0;
    if (din > 0 && t < c.start + din) { type = c.effectIn; f = (t - c.start) / din; }
    else if (dout > 0 && t > c.end - dout) { type = c.effectOut; f = (c.end - t) / dout; }
    f = clamp(f, 0, 1);
    if (type === "fade") op = f;
    else if (type === "slide-up") ty = (1 - f) * 24;
    else if (type === "slide-left") tx = (1 - f) * 40;
    else if (type === "scale-in") sc *= 0.85 + 0.15 * f;
    // 变换挂在本条字幕自己的组上（层是共享的，动态流残影不能跟着一起动）
    var g = document.createElement("div");
    g.style.position = "absolute"; g.style.inset = "0";
    g.style.transform = "translate(" + tx + "px," + ty + "px) scale(" + sc + ")";
    g.style.opacity = op;
    var seed = (((dz.seed || 0) ^ hashStr(c.id || "")) >>> 0);
    var segs = dazibaoSegments(c.text, dz);
    var lay = dazibaoLayout(segs.parts, dz.randomStrength, SW, SH, seed);
    var hl = highlightSet(c.text, dz.keyText);
    lay.segs.forEach(function (s, i) {
      var seg = makeDzSeg(c, dz, s.text, segs.starts[i] || 0, hl, lay.fs);
      seg.style.left = s.x + "px"; seg.style.top = s.y + "px";
      seg.style.transform = "translate(-50%,-50%) rotate(" + s.rot + "deg) scale(" + s.scale + ")";
      g.appendChild(seg);
    });
    layer.appendChild(g);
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
  function selectedClips() {
    var out = [];
    if (S.selected) { var c0 = getClip(S.selected.track, S.selected.id); if (c0) out.push(c0); }
    S.selExtra.forEach(function (s) { var c = getClip(s.track, s.id); if (c) out.push(c); });
    return out;
  }
  function selectAllInTrack(tk) {
    var list = (S.tracks[tk] || []).map(function (c) { return { track: tk, id: c.id }; });
    selectMany(list);
  }
  function selectAllSameKind(tk, kind) {
    var list = (S.tracks[tk] || []).filter(function (c) { return (c.kind || tk) === kind; }).map(function (c) { return { track: tk, id: c.id }; });
    selectMany(list);
  }
  function toggleSelect(track, id) {
    if (isSelected(track, id)) {
      if (S.selected && S.selected.track === track && S.selected.id === id) {
        if (S.selExtra.length) S.selected = S.selExtra.shift(); else S.selected = null;
      } else {
        S.selExtra = S.selExtra.filter(function (s) { return !(s.track === track && s.id === id); });
      }
    } else {
      if (!S.selected) S.selected = { track: track, id: id };
      else S.selExtra.push({ track: track, id: id });
    }
    renderTimeline(); renderProps();
  }
  function renderProps() {
    var sel = selectedClips();
    if (!sel.length) { propsEl.innerHTML = '<div class="empty-tip">在时间轴中选择一个片段，可编辑其属性、位置与出现/退出效果。框选/按住 Ctrl 点选多个同类片段可批量调整。</div>'; return; }
    if (sel.length > 1) { renderBatchProps(sel); return; }
    var c = sel[0];
    var h = "";
    var colorOf = { video: "var(--video)", audio: "var(--audio)", voice: "var(--voice)", subtitle: "var(--subtitle)" };
    h += '<div class="prop-head"><span class="tag" style="background:' + colorOf[c.track] + '">' + TRACK_LABEL[c.track] + '</span>' + (c.track === "subtitle" ? "字幕" : (c.label || "")) + '</div>';
    h += '<div class="row"><label>片段名称</label><input type="text" id="pLabel" value="' + escAttr(c.track === "subtitle" ? ("字幕 #" + c.id.slice(1)) : (c.label || "")) + '"></div>';
    if (c.track === "subtitle") {
      var dz = c.style.dazibao || (c.style.dazibao = defaultDazibao());
      // 大字报模式下，字号/颜色/描边/阴影/对齐/缩放/宽度/位置 全部由「背景框模板 + 随机布局」接管，
      // 普通字幕样式项对其完全不生效（预览 renderDazibao 与导出 buildDrawText 都不读这些字段），故隐藏避免误导。
      // 仍然生效并保留可见的：字幕文本、字体、出现/退出效果与时长、起止时间。
      var dzOn = !!dz.enabled;
      h += '<div class="row"><label>字幕文本</label><textarea id="pText">' + escHtml(c.text) + '</textarea></div>';
      h += '<div class="row"><label>字体</label><select id="pFontFamily">' + subFontOptions().map(function (f) { return '<option value="' + escAttr(f.css) + '"' + (c.style.fontFamily === f.css ? " selected" : "") + '>' + escHtml(f.name) + '</option>'; }).join("") + '</select></div>';
      if (!dzOn) {
        h += '<div class="row"><label>字号（占画面高度比） <span class="mini" id="pFontV">' + ((c.style.font || 0.045).toFixed(3)) + '</span></label><input type="range" id="pFont" min="0.02" max="0.1" step="0.001" value="' + (c.style.font || 0.045) + '"></div>';
        h += '<div class="row two"><div><label>字体颜色</label><input type="color" id="pColor" value="' + (c.style.color || "#ffffff") + '"></div><div><label>背景(仅预览)</label><input type="text" id="pBg" value="' + (c.style.bg || "rgba(0,0,0,0.45)") + '"></div></div>';
        h += '<div class="row two"><div style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="pBold"' + (c.style.bold ? " checked" : "") + ' style="width:auto"><label style="margin:0">加粗</label></div><div style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="pItalic"' + (c.style.italic ? " checked" : "") + ' style="width:auto"><label style="margin:0">斜体</label></div></div>';
        h += '<div class="row two"><div><label>描边宽度 <span class="mini" id="pOutlineV">' + (c.style.outline != null ? c.style.outline : 2) + '</span></label><input type="range" id="pOutline" min="0" max="8" step="0.5" value="' + (c.style.outline != null ? c.style.outline : 2) + '"></div><div><label>描边颜色</label><input type="color" id="pOutlineColor" value="' + (c.style.outlineColor || "#000000") + '"></div></div>';
        h += '<div class="row two"><div><label>阴影模糊 <span class="mini" id="pShadowV">' + (c.style.shadow != null ? c.style.shadow : 0) + '</span></label><input type="range" id="pShadow" min="0" max="12" step="0.5" value="' + (c.style.shadow != null ? c.style.shadow : 0) + '"></div><div><label>阴影颜色</label><input type="color" id="pShadowColor" value="' + (c.style.shadowColor || "#000000") + '"></div></div>';
        h += '<div class="row"><label>对齐</label><select id="pAlign"><option value="left"' + ((c.style.align === "left") ? " selected" : "") + '>左</option><option value="center"' + ((c.style.align !== "left" && c.style.align !== "right") ? " selected" : "") + '>中</option><option value="right"' + ((c.style.align === "right") ? " selected" : "") + '>右</option></select></div>';
        h += '<div class="row"><label>字体缩放 <span class="mini" id="pScaleV">' + (c.style.scale || 1).toFixed(2) + '</span></label><input type="range" id="pScale" min="0.4" max="3" step="0.05" value="' + (c.style.scale || 1) + '"></div>';
        h += '<div class="row"><label>宽度（占画面宽比） <span class="mini" id="pWidthV">' + ((c.style.width != null ? c.style.width : 0.88) * 100).toFixed(0) + '%</span></label><input type="range" id="pWidth" min="0.2" max="1" step="0.01" value="' + (c.style.width != null ? c.style.width : 0.88) + '"></div>';
        h += '<div class="row"><label>水平位置 <span class="mini" id="pXV">' + (c.style.x != null ? c.style.x : 0.5).toFixed(2) + '</span></label><input type="range" id="pX" min="0.05" max="0.95" step="0.01" value="' + (c.style.x != null ? c.style.x : 0.5) + '"></div>';
        h += '<div class="row"><label>垂直位置 <span class="mini" id="pYV">' + (c.style.y != null ? c.style.y : 0.82).toFixed(2) + '</span></label><input type="range" id="pY" min="0.05" max="0.95" step="0.01" value="' + (c.style.y != null ? c.style.y : 0.82) + '"></div>';
      } else {
        h += '<div style="margin-top:8px;padding:8px 10px;border-radius:8px;background:var(--bg-3);border:1px solid var(--line);font-size:12px;line-height:1.6;color:var(--muted)">大字报模式已接管 <b>字号 / 颜色 / 加粗 / 描边 / 阴影 / 对齐 / 缩放 / 宽度 / 位置</b>，这些普通字幕设置对其不生效，已隐藏。<br>外观请在下方「背景框模板」与「主色」中调整。</div>';
      }
      h += '<div style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px">';
      h += '<div class="row between"><span style="font-size:13px;font-weight:600">大字报模式</span><input type="checkbox" id="pDz"' + (dz.enabled ? " checked" : "") + ' style="width:auto"></div>';
      if (dz.enabled) {
        h += '<div class="row"><label>切分方式</label><select id="pDzSplitMode"><option value="auto"' + (dz.splitMode !== "manual" ? " selected" : "") + '>自动切分</option><option value="manual"' + (dz.splitMode === "manual" ? " selected" : "") + '>手动切分（不拆词）</option></select></div>';
        if (dz.splitMode === "manual") {
          var manualTxt = (dz.parts && dz.parts.length) ? dz.parts.join("\n") : splitText(c.text, dz.segments || 3).join("\n");
          h += '<div class="row"><label>手动分段 · 每行一段</label></div>';
          h += '<textarea id="pDzParts" rows="4" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px;font-size:13px;line-height:1.5;resize:vertical">' + escHtml(manualTxt) + '</textarea>';
          h += '<div class="row"><button class="btn ghost" id="pDzAutoFill" style="width:100%">按自动切分填充到此处</button></div>';
        } else {
          h += '<div class="row"><label>分成几段 <span class="mini" id="pDzSegV">' + dz.segments + '</span></label><input type="range" id="pDzSeg" min="1" max="5" step="1" value="' + dz.segments + '"></div>';
        }
        var fl = dz.flow || (dz.flow = defaultDazibaoFlow());
        if (!fl.enabled) {
          h += '<div class="row"><label>随机强度 <span class="mini" id="pDzRandV">' + dz.randomStrength.toFixed(2) + '</span></label><input type="range" id="pDzRand" min="0" max="1" step="0.05" value="' + dz.randomStrength + '"></div>';
          h += '<div class="row"><button class="btn ghost" id="pDzReroll" style="width:100%">↻ 重新随机排布</button></div>';
        }
        h += '<div class="row"><label>重点词</label><input type="text" id="pDzKey" value="' + escAttr(dz.keyText || "") + '"></div>';
        h += '<div class="row two"><div><label>重点颜色</label><input type="color" id="pDzColor" value="' + (dz.keyColor || "#FFD23F").slice(0, 7) + '"></div><div><label>重点字体</label><select id="pDzFont">' + subFontOptions().map(function (f) { return '<option value="' + escAttr(f.css) + '"' + (dz.keyFont === f.css ? " selected" : "") + '>' + escHtml(f.name) + '</option>'; }).join("") + '</select></div></div>';
        h += '<div class="row"><label>背景框模板</label><select id="pDzTpl">' + [["A", "描边高亮"], ["B", "色块衬底"], ["C", "渐变光晕"], ["D", "贴纸描边"], ["neon", "霓虹故障"], ["gold", "烫金立体"], ["block", "撞色色块"], ["marker", "涂鸦手绘"], ["magazine", "杂志拼贴"], ["rainbow", "彩虹能量"]].map(function (o) { return '<option value="' + o[0] + '"' + (dz.template === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") + '</select></div>';
        h += '<div class="row"><label>主色（霓虹/烫金/撞色/涂鸦/彩虹可用）</label><input type="color" id="pDzAccent" value="' + ((dz.accent && dz.accent.slice(0, 7)) || "#00F0FF") + '"></div>';
        // 动态流：逐句跳出 + 上顶，整批跳完整组转 90° 甩向侧边留残影（左右交替）
        h += '<div class="row between" style="margin-top:10px;border-top:1px dashed var(--line);padding-top:10px"><span style="font-size:13px;font-weight:600">动态流（逐句跳出 · 转场甩边）</span><input type="checkbox" id="pDzFlow"' + (fl.enabled ? " checked" : "") + ' style="width:auto"></div>';
        if (fl.enabled) {
          var _bi = dazibaoFlowClips(S).indexOf(c);
          h += '<div style="padding:8px 10px;border-radius:8px;background:var(--bg-3);border:1px solid var(--line);font-size:12px;line-height:1.6;color:var(--muted)">本条为第 <b>' + (_bi < 0 ? "?" : (_bi + 1)) + '</b> 批，跳完后<b>' + (_bi % 2 === 0 ? "逆时针甩向左侧" : "顺时针甩向右侧") + '</b>，侧边只保留末句竖排。<br>位置由规则堆叠接管，<b>随机强度 / 出现退出效果</b>不再生效，已隐藏。</div>';
          h += '<div class="row two"><div><label>转场时长(秒) <span class="mini" id="pDzFRotV">' + (+fl.rotDur).toFixed(2) + '</span></label><input type="range" id="pDzFRot" min="0.2" max="1.5" step="0.05" value="' + fl.rotDur + '"></div><div><label>字号缩放 <span class="mini" id="pDzFScaleV">' + (+fl.fontScale).toFixed(2) + '</span></label><input type="range" id="pDzFScale" min="0.6" max="1.6" step="0.05" value="' + fl.fontScale + '"></div></div>';
          h += '<div class="row two"><div><label>底部基线 <span class="mini" id="pDzFBaseV">' + (+fl.baseY).toFixed(2) + '</span></label><input type="range" id="pDzFBase" min="0.4" max="0.9" step="0.01" value="' + fl.baseY + '"></div><div><label>行距 <span class="mini" id="pDzFGapV">' + (+fl.lineGap).toFixed(2) + '</span></label><input type="range" id="pDzFGap" min="1.1" max="2" step="0.02" value="' + fl.lineGap + '"></div></div>';
        }
      }
      h += '</div>';
    } else if (c.track === "video") {
      h += '<div class="row"><label>水平位置 <span class="mini" id="pXV">' + (c.transform.x || 0).toFixed(2) + '</span></label><input type="range" id="pX" min="-0.5" max="0.5" step="0.01" value="' + (c.transform.x || 0) + '"></div>';
      h += '<div class="row"><label>垂直位置 <span class="mini" id="pYV">' + (c.transform.y || 0).toFixed(2) + '</span></label><input type="range" id="pY" min="-0.5" max="0.5" step="0.01" value="' + (c.transform.y || 0) + '"></div>';
      h += '<div class="row"><label>缩放 <span class="mini" id="pScaleV">' + (c.transform.scale || 1).toFixed(2) + '</span></label><input type="range" id="pScale" min="1" max="3" step="0.05" value="' + (c.transform.scale || 1) + '"></div>';
      // 片段间转场：直接在此片段上选择「到下一片段」的转场效果与时长（2026-09-05 取代出现/退出效果方式）
      var _vlist = S.tracks.video, _vi = _vlist.indexOf(c);
      if (!c.transition) c.transition = { type: "none", dur: TRANS_DEFAULT_DUR };
      if (_vi >= 0 && _vi < _vlist.length - 1) {
        var _nx = _vlist[_vi + 1];
        h += '<div class="row two"><div><label>转场（到下一片段）</label><select id="pTrans">' + transOpts(c.transition.type) + '</select></div>' +
             '<div><label>转场时长(秒)</label><input type="number" id="pTransDur" step="0.05" min="0.1" max="3" value="' + ((c.transition.dur != null ? c.transition.dur : TRANS_DEFAULT_DUR)).toFixed(2) + '" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"></div></div>';
        h += '<div class="mini" style="margin:-4px 0 8px;color:var(--muted-2)">转场发生在本片段结尾与「' + escHtml((_nx.label || _nx.kind || "下一片段") + "") + '」开头之间（两片段重叠过渡，总时长不变）。最后一个片段不需要设置。</div>';
      } else {
        h += '<div class="mini" style="margin:-4px 0 8px;color:var(--muted-2)">这是最后一个视频/图片片段，没有下一片段，无需转场。</div>';
      }
    }
    // 字幕保留原有出现/退出效果（视频/图片已改用「转场到下一片段」，不再读取这两个效果）
    if (c.track === "subtitle" && !isFlowClip(c)) {
    h += '<div class="row two"><div><label>出现效果</label><select id="pIn">' + effectOpts(c.effectIn) + '</select></div><div><label>退出效果</label><select id="pOut">' + effectOpts(c.effectOut) + '</select></div></div>';
    h += '<div class="row two"><div><label>出现时长(秒) <span class="mini" id="pInDurV">' + ((c.effectInDur != null ? c.effectInDur : 0.5).toFixed(2)) + '</span></label><input type="number" id="pInDur" step="0.05" min="0.05" max="5" value="' + (c.effectInDur != null ? c.effectInDur : 0.5).toFixed(2) + '" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"></div><div><label>退出时长(秒) <span class="mini" id="pOutDurV">' + ((c.effectOutDur != null ? c.effectOutDur : 0.5).toFixed(2)) + '</span></label><input type="number" id="pOutDur" step="0.05" min="0.05" max="5" value="' + (c.effectOutDur != null ? c.effectOutDur : 0.5).toFixed(2) + '" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"></div></div>';
    }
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
    if (c.track === "video") {
      // 片段间转场设置
      if (!c.transition) c.transition = { type: "none", dur: TRANS_DEFAULT_DUR };
      var pTrans = $("pTrans"); if (pTrans) pTrans.onchange = function () { c.transition.type = pTrans.value; renderCanvasAt(S.playhead); scheduleAutoSave(); };
      var pTransDur = $("pTransDur"); if (pTransDur) pTransDur.onchange = function () { var v = parseFloat(pTransDur.value); if (isFinite(v)) { c.transition.dur = Math.max(0.1, Math.min(3, v)); renderCanvasAt(S.playhead); scheduleAutoSave(); } };
    }
    if (c.track === "subtitle") {
      var pText = $("pText"); if (pText) pText.oninput = function () { c.text = pText.value; renderTimeline(); };
      var pFont = $("pFont"); if (pFont) pFont.oninput = function () { c.style.font = parseFloat(pFont.value); $("pFontV").textContent = parseFloat(pFont.value).toFixed(3); renderSubtitle(S.playhead); };
      var pColor = $("pColor"); if (pColor) pColor.oninput = function () { c.style.color = pColor.value; renderSubtitle(S.playhead); };
      var pBg = $("pBg"); if (pBg) pBg.oninput = function () { c.style.bg = pBg.value; renderSubtitle(S.playhead); };
      var pBold = $("pBold"); if (pBold) pBold.onchange = function () { c.style.bold = pBold.checked; renderSubtitle(S.playhead); };
      var pItalic = $("pItalic"); if (pItalic) pItalic.onchange = function () { c.style.italic = pItalic.checked; renderSubtitle(S.playhead); };
      var pOutline = $("pOutline"); if (pOutline) pOutline.oninput = function () { c.style.outline = parseFloat(pOutline.value); $("pOutlineV").textContent = parseFloat(pOutline.value); renderSubtitle(S.playhead); };
      var pOutlineColor = $("pOutlineColor"); if (pOutlineColor) pOutlineColor.oninput = function () { c.style.outlineColor = pOutlineColor.value; renderSubtitle(S.playhead); };
      var pShadow = $("pShadow"); if (pShadow) pShadow.oninput = function () { c.style.shadow = parseFloat(pShadow.value); $("pShadowV").textContent = parseFloat(pShadow.value); renderSubtitle(S.playhead); };
      var pShadowColor = $("pShadowColor"); if (pShadowColor) pShadowColor.oninput = function () { c.style.shadowColor = pShadowColor.value; renderSubtitle(S.playhead); };
      var pAlign = $("pAlign"); if (pAlign) pAlign.onchange = function () { c.style.align = pAlign.value; renderSubtitle(S.playhead); };
      var pFontFamily = $("pFontFamily"); if (pFontFamily) pFontFamily.onchange = function () { c.style.fontFamily = pFontFamily.value; renderSubtitle(S.playhead); scheduleAutoSave(); };
      var pScale = $("pScale"); if (pScale) pScale.oninput = function () { c.style.scale = parseFloat(pScale.value); $("pScaleV").textContent = parseFloat(pScale.value).toFixed(2); renderSubtitle(S.playhead); };
      var pWidth = $("pWidth"); if (pWidth) pWidth.oninput = function () { c.style.width = parseFloat(pWidth.value); $("pWidthV").textContent = (parseFloat(pWidth.value) * 100).toFixed(0) + "%"; renderSubtitle(S.playhead); };
      var pX = $("pX"); if (pX) pX.oninput = function () { c.style.x = parseFloat(pX.value); $("pXV").textContent = parseFloat(pX.value).toFixed(2); renderSubtitle(S.playhead); };
      var pY = $("pY"); if (pY) pY.oninput = function () { c.style.y = parseFloat(pY.value); $("pYV").textContent = parseFloat(pY.value).toFixed(2); renderSubtitle(S.playhead); };
      if (!c.style.dazibao) c.style.dazibao = defaultDazibao();
      var pDz = $("pDz"); if (pDz) pDz.onchange = function () { c.style.dazibao.enabled = pDz.checked; renderSubtitle(S.playhead); renderProps(); };
      var pDzSplitMode = $("pDzSplitMode"); if (pDzSplitMode) pDzSplitMode.onchange = function () { c.style.dazibao.splitMode = pDzSplitMode.value; if (pDzSplitMode.value === "manual" && (!c.style.dazibao.parts || !c.style.dazibao.parts.length)) c.style.dazibao.parts = splitText(c.text, c.style.dazibao.segments || 3); renderSubtitle(S.playhead); renderProps(); };
      var pDzParts = $("pDzParts"); if (pDzParts) pDzParts.oninput = function () { c.style.dazibao.parts = pDzParts.value.split("\n").map(function (l) { return l.replace(/\r/g, ""); }); renderSubtitle(S.playhead); };
      var pDzAutoFill = $("pDzAutoFill"); if (pDzAutoFill) pDzAutoFill.onclick = function () { c.style.dazibao.parts = splitText(c.text, c.style.dazibao.segments || 3); renderProps(); };
      var pDzSeg = $("pDzSeg"); if (pDzSeg) pDzSeg.oninput = function () { c.style.dazibao.segments = parseInt(pDzSeg.value, 10) || 1; $("pDzSegV").textContent = pDzSeg.value; renderSubtitle(S.playhead); };
      var pDzRand = $("pDzRand"); if (pDzRand) pDzRand.oninput = function () { c.style.dazibao.randomStrength = parseFloat(pDzRand.value); $("pDzRandV").textContent = parseFloat(pDzRand.value).toFixed(2); renderSubtitle(S.playhead); };
      var pDzReroll = $("pDzReroll"); if (pDzReroll) pDzReroll.onclick = function () { c.style.dazibao.seed = (Math.random() * 1e9) >>> 0; renderSubtitle(S.playhead); };
      var pDzKey = $("pDzKey"); if (pDzKey) pDzKey.oninput = function () { c.style.dazibao.keyText = pDzKey.value; renderSubtitle(S.playhead); };
      var pDzColor = $("pDzColor"); if (pDzColor) pDzColor.oninput = function () { c.style.dazibao.keyColor = pDzColor.value; renderSubtitle(S.playhead); };
      var pDzFont = $("pDzFont"); if (pDzFont) pDzFont.onchange = function () { c.style.dazibao.keyFont = pDzFont.value; renderSubtitle(S.playhead); };
      var pDzTpl = $("pDzTpl"); if (pDzTpl) pDzTpl.onchange = function () { c.style.dazibao.template = pDzTpl.value; renderSubtitle(S.playhead); };
      var pDzAccent = $("pDzAccent"); if (pDzAccent) pDzAccent.oninput = function () { c.style.dazibao.accent = pDzAccent.value; renderSubtitle(S.playhead); };
      if (!c.style.dazibao.flow) c.style.dazibao.flow = defaultDazibaoFlow();
      var _fl = c.style.dazibao.flow;
      var pDzFlow = $("pDzFlow"); if (pDzFlow) pDzFlow.onchange = function () { _fl.enabled = pDzFlow.checked; renderSubtitle(S.playhead); renderProps(); scheduleAutoSave(); };
      function bindFlowNum(id, key, dg) {
        var el = $(id); if (!el) return;
        el.oninput = function () { _fl[key] = parseFloat(el.value); var v = $(id + "V"); if (v) v.textContent = parseFloat(el.value).toFixed(dg); renderSubtitle(S.playhead); scheduleAutoSave(); };
      }
      bindFlowNum("pDzFRot", "rotDur", 2); bindFlowNum("pDzFScale", "fontScale", 2);
      bindFlowNum("pDzFBase", "baseY", 2); bindFlowNum("pDzFGap", "lineGap", 2);
    } else if (c.track === "video") {
      var pX = $("pX"); if (pX) pX.oninput = function () { c.transform.x = parseFloat(pX.value); $("pXV").textContent = parseFloat(pX.value).toFixed(2); renderCanvasAt(S.playhead); };
      var pY = $("pY"); if (pY) pY.oninput = function () { c.transform.y = parseFloat(pY.value); $("pYV").textContent = parseFloat(pY.value).toFixed(2); renderCanvasAt(S.playhead); };
      var pScale = $("pScale"); if (pScale) pScale.oninput = function () { c.transform.scale = parseFloat(pScale.value); $("pScaleV").textContent = parseFloat(pScale.value).toFixed(2); renderCanvasAt(S.playhead); };
    }
    var pIn = $("pIn"); if (pIn) pIn.onchange = function () { c.effectIn = pIn.value; };
    var pOut = $("pOut"); if (pOut) pOut.onchange = function () { c.effectOut = pOut.value; };
    var pInDur = $("pInDur"); if (pInDur) pInDur.onchange = function () { var v = parseFloat(pInDur.value); if (isFinite(v)) { c.effectInDur = Math.max(0.05, Math.min(5, v)); renderCanvasAt(S.playhead); renderProps(); } };
    var pOutDur = $("pOutDur"); if (pOutDur) pOutDur.onchange = function () { var v = parseFloat(pOutDur.value); if (isFinite(v)) { c.effectOutDur = Math.max(0.05, Math.min(5, v)); renderCanvasAt(S.playhead); renderProps(); } };
    var pStart = $("pStart"); if (pStart) pStart.onchange = function () { var v = parseFloat(pStart.value); if (isFinite(v)) { c.start = clamp(v, 0, c.end - 0.1); recomputeDuration(); renderTimeline(); } };
    var pEnd = $("pEnd"); if (pEnd) pEnd.onchange = function () { var v = parseFloat(pEnd.value); if (isFinite(v)) { c.end = Math.max(c.start + 0.1, v); recomputeDuration(); renderTimeline(); } };
    var pDel = $("pDel"); if (pDel) pDel.onclick = function () { deleteSelectedClips(); };
  }
  function hasMixedKind(list) {
    var k = list[0].kind || list[0].track;
    for (var i = 1; i < list.length; i++) { var kk = list[i].kind || list[i].track; if (kk !== k) return true; }
    return false;
  }
  function renderBatchProps(list) {
    var primary = list[0];
    var tk = primary.track;
    var colorOf = { video: "var(--video)", audio: "var(--audio)", voice: "var(--voice)", subtitle: "var(--subtitle)" };
    var h = "";
    // 选择工具条（一键全选同类）
    h += '<div class="sel-bar">';
    h += '<button class="btn-ghost sm" id="selAllTrack">本轨全选</button>';
    if (tk === "video") {
      h += '<button class="btn-ghost sm" id="selAllVideo">仅视频</button>';
      h += '<button class="btn-ghost sm" id="selAllImage">仅图片</button>';
    }
    h += '<button class="btn-ghost sm" id="selClear">清除选择</button>';
    h += '</div>';
    h += '<div class="prop-head"><span class="tag" style="background:' + colorOf[tk] + '">' + TRACK_LABEL[tk] + '</span> 批量编辑（' + list.length + ' 个片段）</div>';
    if (tk === "video") {
      var x0 = primary.transform.x || 0, y0 = primary.transform.y || 0, s0 = primary.transform.scale || 1;
      h += '<div class="row"><label>水平位置 <span class="mini" id="bXV">' + x0.toFixed(2) + '</span></label><input type="range" id="bX" min="-0.5" max="0.5" step="0.01" value="' + x0 + '"></div>';
      h += '<div class="row"><label>垂直位置 <span class="mini" id="bYV">' + y0.toFixed(2) + '</span></label><input type="range" id="bY" min="-0.5" max="0.5" step="0.01" value="' + y0 + '"></div>';
      h += '<div class="row"><label>缩放 <span class="mini" id="bScaleV">' + s0.toFixed(2) + '</span></label><input type="range" id="bScale" min="1" max="3" step="0.05" value="' + s0 + '"></div>';
      // 批量转场：统一设置本轨所有「有下一片段」片段的转场效果与时长
      (function () {
        var _t0 = (primary.transition && primary.transition.type) || "none";
        var _d0 = (primary.transition && primary.transition.dur != null) ? primary.transition.dur : TRANS_DEFAULT_DUR;
        h += '<div class="row two"><div><label>转场（批量，到下一片段）</label><select id="bTrans">' + transOpts(_t0) + '</select></div>' +
             '<div><label>转场时长(秒)</label><input type="number" id="bTransDur" step="0.05" min="0.1" max="3" value="' + (+_d0).toFixed(2) + '" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"></div></div>';
        h += '<div class="mini" style="margin:-4px 0 8px;color:var(--muted-2)">对本批所有「后面还有片段」的片段生效；最后一个片段自动跳过。</div>';
      })();
      h += '<div class="row"><label>整体平移起止时间（秒）</label><div class="two"><input type="number" id="bShift" step="0.1" value="0.5" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"><button class="btn-ghost sm" id="bShiftPrev">◀ 前移</button><button class="btn-ghost sm" id="bShiftNext">后移 ▶</button></div></div>';
      if (hasMixedKind(list)) h += '<div class="mini" style="margin:-6px 0 8px;color:var(--muted-2)">本批含视频与图片混合类型，以上参数对两者均生效。</div>';
      } else if (tk === "subtitle") {
        var st = primary.style || (primary.style = {});
        var numStyle = "width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px";
        h += '<div class="row"><label>字号（占画面高度比） <span class="mini" id="bFontV">' + ((st.font || 0.045).toFixed(3)) + '</span></label><input type="range" id="bFont" min="0.02" max="0.1" step="0.001" value="' + (st.font || 0.045) + '"></div>';
        h += '<div class="row two"><div><label>字体颜色</label><input type="color" id="bColor" value="' + (st.color || "#ffffff") + '"></div><div><label>背景(仅预览)</label><input type="text" id="bBg" value="' + (st.bg || "rgba(0,0,0,0.45)") + '"></div></div>';
        h += '<div class="row two"><div style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="bBold"' + (st.bold ? " checked" : "") + ' style="width:auto"><label style="margin:0">加粗</label></div><div style="display:flex;align-items:center;gap:8px"><input type="checkbox" id="bItalic"' + (st.italic ? " checked" : "") + ' style="width:auto"><label style="margin:0">斜体</label></div></div>';
        h += '<div class="row two"><div><label>描边宽度 <span class="mini" id="bOutlineV">' + (st.outline != null ? st.outline : 2) + '</span></label><input type="range" id="bOutline" min="0" max="8" step="0.5" value="' + (st.outline != null ? st.outline : 2) + '></div><div><label>描边颜色</label><input type="color" id="bOutlineColor" value="' + (st.outlineColor || "#000000") + '"></div></div>';
        h += '<div class="row two"><div><label>阴影模糊 <span class="mini" id="bShadowV">' + (st.shadow != null ? st.shadow : 0) + '</span></label><input type="range" id="bShadow" min="0" max="12" step="0.5" value="' + (st.shadow != null ? st.shadow : 0) + '></div><div><label>阴影颜色</label><input type="color" id="bShadowColor" value="' + (st.shadowColor || "#000000") + '"></div></div>';
        h += '<div class="row"><label>字体</label><select id="bFontFamily">' + subFontOptions().map(function (f) { return '<option value="' + escAttr(f.css) + '"' + (st.fontFamily === f.css ? " selected" : "") + '>' + escHtml(f.name) + '</option>'; }).join("") + '</select></div>';
        h += '<div class="row"><label>对齐</label><select id="bAlign"><option value="left"' + ((st.align === "left") ? " selected" : "") + '>左</option><option value="center"' + ((st.align !== "left" && st.align !== "right") ? " selected" : "") + '>中</option><option value="right"' + ((st.align === "right") ? " selected" : "") + '>右</option></select></div>';
        h += '<div class="row"><label>字体缩放 <span class="mini" id="bScaleV">' + (st.scale || 1).toFixed(2) + '</span></label><input type="range" id="bScale" min="0.4" max="3" step="0.05" value="' + (st.scale || 1) + '"></div>';
        h += '<div class="row"><label>宽度（占画面宽比） <span class="mini" id="bWidthV">' + ((st.width != null ? st.width : 0.88) * 100).toFixed(0) + '%</span></label><input type="range" id="bWidth" min="0.2" max="1" step="0.01" value="' + (st.width != null ? st.width : 0.88) + '"></div>';
        h += '<div class="row"><label>水平位置 <span class="mini" id="bXV">' + (st.x != null ? st.x : 0.5).toFixed(2) + '</span></label><input type="range" id="bX" min="0.05" max="0.95" step="0.01" value="' + (st.x != null ? st.x : 0.5) + '></div>';
        h += '<div class="row"><label>垂直位置 <span class="mini" id="bYV">' + (st.y != null ? st.y : 0.82).toFixed(2) + '</span></label><input type="range" id="bY" min="0.05" max="0.95" step="0.01" value="' + (st.y != null ? st.y : 0.82) + '></div>';
        // 出现/退出效果 + 时长（动态流字幕被「逐句跳出 + 转场甩边」接管，对其不生效）
        h += '<div class="row two"><div><label>出现效果</label><select id="bIn">' + effectOpts(primary.effectIn) + '</select></div><div><label>退出效果</label><select id="bOut">' + effectOpts(primary.effectOut) + '</select></div></div>';
        h += '<div class="row two"><div><label>出现时长(秒) <span class="mini" id="bInDurV">' + ((primary.effectInDur != null ? primary.effectInDur : 0.5).toFixed(2)) + '</span></label><input type="number" id="bInDur" step="0.05" min="0.05" max="5" value="' + (primary.effectInDur != null ? primary.effectInDur : 0.5).toFixed(2) + '" style="' + numStyle + '"></div><div><label>退出时长(秒) <span class="mini" id="bOutDurV">' + ((primary.effectOutDur != null ? primary.effectOutDur : 0.5).toFixed(2)) + '</span></label><input type="number" id="bOutDur" step="0.05" min="0.05" max="5" value="' + (primary.effectOutDur != null ? primary.effectOutDur : 0.5).toFixed(2) + '" style="' + numStyle + '"></div></div>';
        // 起止时间平移
        h += '<div class="row"><label>整体平移起止时间（秒）</label><div class="two"><input type="number" id="bShift" step="0.1" value="0.5" style="' + numStyle + '"><button class="btn-ghost sm" id="bShiftPrev">◀ 前移</button><button class="btn-ghost sm" id="bShiftNext">后移 ▶</button></div></div>';
        // 大字报 / 动态流 批量
        var anyDz = list.some(function (c) { return c.style && c.style.dazibao && c.style.dazibao.enabled; });
        var anyFlow = list.some(function (c) { return isFlowClip(c); });
        var dz0 = (primary.style && primary.style.dazibao) ? primary.style.dazibao : defaultDazibao();
        var fl0 = dz0.flow || defaultDazibaoFlow();
        var DZ_TPLS = [["A", "描边高亮"], ["B", "色块衬底"], ["C", "渐变光晕"], ["D", "贴纸描边"], ["neon", "霓虹故障"], ["gold", "烫金立体"], ["block", "撞色色块"], ["marker", "涂鸦手绘"], ["magazine", "杂志拼贴"], ["rainbow", "彩虹能量"]];
        h += '<div style="margin-top:12px;border-top:1px dashed var(--line);padding-top:10px">';
        h += '<div class="row between" style="display:flex;align-items:center;justify-content:space-between"><span style="font-size:13px;font-weight:600">大字报模式（批量）</span><input type="checkbox" id="bDz"' + (anyDz ? " checked" : "") + ' style="width:auto"></div>';
        h += '<div class="row"><label>分成几段 <span class="mini" id="bDzSegV">' + dz0.segments + '</span></label><input type="range" id="bDzSeg" min="1" max="5" step="1" value="' + dz0.segments + '"></div>';
        h += '<div class="row"><label>随机强度 <span class="mini" id="bDzRandV">' + (+dz0.randomStrength).toFixed(2) + '</span></label><input type="range" id="bDzRand" min="0" max="1" step="0.05" value="' + dz0.randomStrength + '"></div>';
        h += '<div class="row"><label>重点词</label><input type="text" id="bDzKey" value="' + escAttr(dz0.keyText || "") + '"></div>';
        h += '<div class="row two"><div><label>重点颜色</label><input type="color" id="bDzColor" value="' + (dz0.keyColor || "#FFD23F").slice(0, 7) + '"></div><div><label>重点字体</label><select id="bDzFont">' + subFontOptions().map(function (f) { return '<option value="' + escAttr(f.css) + '"' + (dz0.keyFont === f.css ? " selected" : "") + '>' + escHtml(f.name) + '</option>'; }).join("") + '</select></div></div>';
        h += '<div class="row"><label>背景框模板</label><select id="bDzTpl">' + DZ_TPLS.map(function (o) { return '<option value="' + o[0] + '"' + (dz0.template === o[0] ? " selected" : "") + '>' + o[1] + '</option>'; }).join("") + '</select></div>';
        h += '<div class="row"><label>主色（霓虹/烫金/撞色/涂鸦/彩虹可用）</label><input type="color" id="bDzAccent" value="' + ((dz0.accent && dz0.accent.slice(0, 7)) || "#00F0FF") + '"></div>';
        h += '<div class="row between" style="display:flex;align-items:center;justify-content:space-between;margin-top:10px;border-top:1px dashed var(--line);padding-top:10px"><span style="font-size:13px;font-weight:600">动态流（批量）</span><input type="checkbox" id="bDzFlow"' + (anyFlow ? " checked" : "") + ' style="width:auto"></div>';
        h += '<div class="row two"><div><label>转场时长(秒) <span class="mini" id="bDzFRotV">' + (+fl0.rotDur).toFixed(2) + '</span></label><input type="range" id="bDzFRot" min="0.2" max="1.5" step="0.05" value="' + fl0.rotDur + '"></div><div><label>字号缩放 <span class="mini" id="bDzFScaleV">' + (+fl0.fontScale).toFixed(2) + '</span></label><input type="range" id="bDzFScale" min="0.6" max="1.6" step="0.05" value="' + fl0.fontScale + '"></div></div>';
        h += '<div class="row two"><div><label>底部基线 <span class="mini" id="bDzFBaseV">' + (+fl0.baseY).toFixed(2) + '</span></label><input type="range" id="bDzFBase" min="0.4" max="0.9" step="0.01" value="' + fl0.baseY + '"></div><div><label>行距 <span class="mini" id="bDzFGapV">' + (+fl0.lineGap).toFixed(2) + '</span></label><input type="range" id="bDzFGap" min="1.1" max="2" step="0.02" value="' + fl0.lineGap + '"></div></div>';
        h += '</div>';
        if (anyDz) h += '<div class="mini" style="margin-top:6px;color:var(--muted-2)">已开启大字报的片段：普通样式项（字号/颜色/描边/阴影/对齐/缩放/宽度/位置）由其接管，不生效；请用上方「大字报模式（批量）」调整。</div>';
      } else {
      h += '<div class="empty-tip">音频 / 配音片段无位置与样式参数，仅支持批量删除与整体平移起止时间。</div>';
      h += '<div class="row"><label>整体平移起止时间（秒）</label><div class="two"><input type="number" id="bShift" step="0.1" value="0.5" style="width:100%;background:var(--bg-3);border:1px solid var(--line);color:var(--text);border-radius:8px;padding:6px 8px"><button class="btn-ghost sm" id="bShiftPrev">◀ 前移</button><button class="btn-ghost sm" id="bShiftNext">后移 ▶</button></div></div>';
    }
    h += '<div class="row"><button class="btn-ghost sm" id="bDel" style="width:100%;color:var(--danger)">删除这 ' + list.length + ' 个片段</button></div>';
    propsEl.innerHTML = h;
    bindBatchProps(list);
  }
  function bindBatchProps(list) {
    var tk = list[0].track;
    var selAllTrack = $("selAllTrack"); if (selAllTrack) selAllTrack.onclick = function () { selectAllInTrack(tk); };
    if (tk === "video") {
      var sav = $("selAllVideo"); if (sav) sav.onclick = function () { selectAllSameKind("video", "video"); };
      var sai = $("selAllImage"); if (sai) sai.onclick = function () { selectAllSameKind("video", "image"); };
    }
    var sc = $("selClear"); if (sc) sc.onclick = function () { clearSelection(); };
    var bDel = $("bDel"); if (bDel) bDel.onclick = function () { deleteSelectedClips(); };
    function shiftAll(d) {
      list.forEach(function (c) {
        var dur = c.end - c.start;
        var ns = clamp(c.start + d, 0, Math.max(0, S.duration - dur));
        c.start = ns; c.end = ns + dur;
      });
      recomputeDuration(); renderTimeline(); scheduleAutoSave();
    }
    var bShift = $("bShift");
    var bp = $("bShiftPrev"); if (bp) bp.onclick = function () { shiftAll(-Math.abs(parseFloat(bShift && bShift.value) || 0.5)); };
    var bn = $("bShiftNext"); if (bn) bn.onclick = function () { shiftAll(Math.abs(parseFloat(bShift && bShift.value) || 0.5)); };
    if (tk === "video") {
      var bX = $("bX"); if (bX) bX.oninput = function () { var v = parseFloat(bX.value); if ($("bXV")) $("bXV").textContent = v.toFixed(2); list.forEach(function (c) { if (c.track === "video") c.transform.x = v; }); renderCanvasAt(S.playhead); scheduleAutoSave(); };
      var bY = $("bY"); if (bY) bY.oninput = function () { var v = parseFloat(bY.value); if ($("bYV")) $("bYV").textContent = v.toFixed(2); list.forEach(function (c) { if (c.track === "video") c.transform.y = v; }); renderCanvasAt(S.playhead); scheduleAutoSave(); };
      var bScale = $("bScale"); if (bScale) bScale.oninput = function () { var v = parseFloat(bScale.value); if ($("bScaleV")) $("bScaleV").textContent = v.toFixed(2); list.forEach(function (c) { if (c.track === "video") c.transform.scale = v; }); renderCanvasAt(S.playhead); scheduleAutoSave(); };
      var bTrans = $("bTrans"); if (bTrans) bTrans.onchange = function () { list.forEach(function (c) { if (c.track !== "video") return; if (S.tracks.video.indexOf(c) >= S.tracks.video.length - 1) return; if (!c.transition) c.transition = { type: "none", dur: TRANS_DEFAULT_DUR }; c.transition.type = bTrans.value; }); renderCanvasAt(S.playhead); scheduleAutoSave(); };
      var bTransDur = $("bTransDur"); if (bTransDur) bTransDur.onchange = function () { var v = clamp(parseFloat(bTransDur.value) || 0.5, 0.1, 3); list.forEach(function (c) { if (c.track !== "video") return; if (S.tracks.video.indexOf(c) >= S.tracks.video.length - 1) return; if (!c.transition) c.transition = { type: "none", dur: TRANS_DEFAULT_DUR }; c.transition.dur = v; }); renderCanvasAt(S.playhead); scheduleAutoSave(); };
    } else if (tk === "subtitle") {
      function styleFor(c) { return c.style || (c.style = {}); }
      var bFont = $("bFont"); if (bFont) bFont.oninput = function () { var v = parseFloat(bFont.value); if ($("bFontV")) $("bFontV").textContent = v.toFixed(3); list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).font = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bColor = $("bColor"); if (bColor) bColor.oninput = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).color = bColor.value; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bBg = $("bBg"); if (bBg) bBg.oninput = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).bg = bBg.value; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bBold = $("bBold"); if (bBold) bBold.onchange = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).bold = bBold.checked; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bItalic = $("bItalic"); if (bItalic) bItalic.onchange = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).italic = bItalic.checked; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bOutline = $("bOutline"); if (bOutline) bOutline.oninput = function () { var v = parseFloat(bOutline.value); if ($("bOutlineV")) $("bOutlineV").textContent = v; list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).outline = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bOutlineColor = $("bOutlineColor"); if (bOutlineColor) bOutlineColor.oninput = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).outlineColor = bOutlineColor.value; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bShadow = $("bShadow"); if (bShadow) bShadow.oninput = function () { var v = parseFloat(bShadow.value); if ($("bShadowV")) $("bShadowV").textContent = v; list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).shadow = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bShadowColor = $("bShadowColor"); if (bShadowColor) bShadowColor.oninput = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).shadowColor = bShadowColor.value; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bFontFamily = $("bFontFamily"); if (bFontFamily) bFontFamily.onchange = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).fontFamily = bFontFamily.value; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bAlign = $("bAlign"); if (bAlign) bAlign.onchange = function () { list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).align = bAlign.value; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bScaleS = $("bScale"); if (bScaleS) bScaleS.oninput = function () { var v = parseFloat(bScaleS.value); if ($("bScaleV")) $("bScaleV").textContent = v.toFixed(2); list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).scale = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bWidth = $("bWidth"); if (bWidth) bWidth.oninput = function () { var v = parseFloat(bWidth.value); if ($("bWidthV")) $("bWidthV").textContent = (v * 100).toFixed(0) + "%"; list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).width = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bX = $("bX"); if (bX) bX.oninput = function () { var v = parseFloat(bX.value); if ($("bXV")) $("bXV").textContent = v.toFixed(2); list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).x = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bY = $("bY"); if (bY) bY.oninput = function () { var v = parseFloat(bY.value); if ($("bYV")) $("bYV").textContent = v.toFixed(2); list.forEach(function (c) { if (c.track === "subtitle") styleFor(c).y = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      // 出现/退出效果 + 时长（动态流字幕被「逐句跳出 + 转场甩边」接管，对其不生效）
      var bIn = $("bIn"); if (bIn) bIn.onchange = function () { list.forEach(function (c) { if (c.track === "subtitle") c.effectIn = bIn.value; }); };
      var bOut = $("bOut"); if (bOut) bOut.onchange = function () { list.forEach(function (c) { if (c.track === "subtitle") c.effectOut = bOut.value; }); };
      var bInDur = $("bInDur"); if (bInDur) bInDur.onchange = function () { var v = clamp(parseFloat(bInDur.value) || 0.5, 0.05, 5); list.forEach(function (c) { if (c.track === "subtitle") c.effectInDur = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      var bOutDur = $("bOutDur"); if (bOutDur) bOutDur.onchange = function () { var v = clamp(parseFloat(bOutDur.value) || 0.5, 0.05, 5); list.forEach(function (c) { if (c.track === "subtitle") c.effectOutDur = v; }); renderSubtitle(S.playhead); scheduleAutoSave(); };
      // 大字报 / 动态流 批量
      function dzFor(c) { if (!c.style) c.style = {}; if (!c.style.dazibao) c.style.dazibao = defaultDazibao(); return c.style.dazibao; }
      function flowFor(c) { var dz = dzFor(c); if (!dz.flow) dz.flow = defaultDazibaoFlow(); return dz.flow; }
      function applyDz(fn) { list.forEach(function (c) { if (c.track === "subtitle") fn(dzFor(c)); }); renderSubtitle(S.playhead); scheduleAutoSave(); }
      function applyFlow(fn) { list.forEach(function (c) { if (c.track === "subtitle") fn(flowFor(c)); }); renderSubtitle(S.playhead); scheduleAutoSave(); }
      var bDz = $("bDz"); if (bDz) bDz.onchange = function () { applyDz(function (dz) { dz.enabled = bDz.checked; }); };
      var bDzSeg = $("bDzSeg"); if (bDzSeg) bDzSeg.oninput = function () { var v = parseInt(bDzSeg.value, 10) || 1; if ($("bDzSegV")) $("bDzSegV").textContent = v; applyDz(function (dz) { dz.segments = v; }); };
      var bDzRand = $("bDzRand"); if (bDzRand) bDzRand.oninput = function () { var v = parseFloat(bDzRand.value); if ($("bDzRandV")) $("bDzRandV").textContent = v.toFixed(2); applyDz(function (dz) { dz.randomStrength = v; }); };
      var bDzKey = $("bDzKey"); if (bDzKey) bDzKey.oninput = function () { applyDz(function (dz) { dz.keyText = bDzKey.value; }); };
      var bDzColor = $("bDzColor"); if (bDzColor) bDzColor.oninput = function () { applyDz(function (dz) { dz.keyColor = bDzColor.value; }); };
      var bDzFont = $("bDzFont"); if (bDzFont) bDzFont.onchange = function () { applyDz(function (dz) { dz.keyFont = bDzFont.value; }); };
      var bDzTpl = $("bDzTpl"); if (bDzTpl) bDzTpl.onchange = function () { applyDz(function (dz) { dz.template = bDzTpl.value; }); };
      var bDzAccent = $("bDzAccent"); if (bDzAccent) bDzAccent.oninput = function () { applyDz(function (dz) { dz.accent = bDzAccent.value; }); };
      var bDzFlow = $("bDzFlow"); if (bDzFlow) bDzFlow.onchange = function () { applyFlow(function (fl) { fl.enabled = bDzFlow.checked; }); scheduleAutoSave(); };
      function bindFlowNum(id, key, dg) {
        var el = $(id); if (!el) return;
        el.oninput = function () { var v = parseFloat(el.value); var vEl = $(id + "V"); if (vEl) vEl.textContent = v.toFixed(dg); applyFlow(function (fl) { fl[key] = v; }); };
      }
      bindFlowNum("bDzFRot", "rotDur", 2); bindFlowNum("bDzFScale", "fontScale", 2);
      bindFlowNum("bDzFBase", "baseY", 2); bindFlowNum("bDzFGap", "lineGap", 2);
    }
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
    // 混音音量：旧工程没有这两个字段 → 回落 100%（系统推荐平衡）
    ns.voiceVolume = (typeof j.voiceVolume === "number") ? Math.max(0, Math.min(200, j.voiceVolume)) : 100;
    ns.musicVolume = (typeof j.musicVolume === "number") ? Math.max(0, Math.min(200, j.musicVolume)) : 100;
    TRACK_ORDER.forEach(function (tk) { ns.tracks[tk] = (j.tracks && j.tracks[tk] && Array.isArray(j.tracks[tk])) ? j.tracks[tk] : []; });
    // 归一化：补 track 字段；把早期 AI 工程误写在 style 内的 effectIn/Out/InDur/OutDur 提升到片段级。
    // 缺失 track 会让 renderProps 跳过字幕样式面板（"没法修改字幕样式"）；特效在片段级才能被预览/导出识别。
    TRACK_ORDER.forEach(function (tk) {
      ns.tracks[tk].forEach(function (c) {
        c.track = tk;
        if (!c.kind) c.kind = (tk === "subtitle") ? "subtitle" : (tk === "voice" ? "voice" : (tk === "audio" ? "audio" : "video"));
        if (c.style) {
          ["effectIn", "effectOut", "effectInDur", "effectOutDur"].forEach(function (k) {
            if (c.style[k] != null && c[k] == null) { c[k] = c.style[k]; delete c.style[k]; }
          });
        }
        // 片段间转场（2026-09-05 新）：视频/图片默认无转场；旧工程的 effectIn/effectOut 不再被视频轨读取
        if (tk === "video" && !c.transition) c.transition = { type: "none", dur: TRANS_DEFAULT_DUR };
      });
    });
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
        var defL = (APP_CONFIG && APP_CONFIG.layout_defaults && APP_CONFIG.layout_defaults.left_w) || 248;
        var defR = (APP_CONFIG && APP_CONFIG.layout_defaults && APP_CONFIG.layout_defaults.right_w) || 304;
        var cur = parseFloat(getComputedStyle(root).getPropertyValue(key)) || (side === "L" ? defL : defR);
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

  /* ---------------- 音量调节面板 ---------------- */
  var _preMute = { voice: null, audio: null }; // 静音前的音量，用于一键恢复
  function renderMixPanel() {
    function set(kind, sliderId, valId, muteId) {
      var sl = $(sliderId), val = $(valId), mu = $(muteId), p = volPct(kind);
      if (sl) sl.value = p;
      if (val) val.textContent = p + "%";
      if (mu) { mu.textContent = (p === 0) ? "🔇" : "🔊"; mu.classList.toggle("on", p === 0); }
    }
    set("voice", "voiceVol", "voiceVolVal", "voiceMute");
    set("audio", "musicVol", "musicVolVal", "musicMute");
  }
  function setVol(kind, v) {
    v = Math.max(0, Math.min(200, Math.round(Number(v) || 0)));
    if (kind === "voice") S.voiceVolume = v; else S.musicVolume = v;
    renderMixPanel();
    applyGain(volEl(kind), volMult(kind)); // 播放中即时生效
    scheduleAutoSave();
  }
  function setupMixPanel() {
    if (!$("mixPanel")) return;
    var head = $("mixHead"), body = $("mixBody");
    if (head && body) head.onclick = function () {
      var open = !body.classList.contains("hidden");
      body.classList.toggle("hidden", open);
      head.classList.toggle("folded", open);
    };
    function bind(sliderId, muteId, kind) {
      var sl = $(sliderId);
      if (sl) sl.oninput = function () { setVol(kind, sl.value); };
      var mu = $(muteId);
      if (mu) mu.onclick = function () {
        var p = volPct(kind);
        if (p === 0) setVol(kind, (_preMute[kind] != null ? _preMute[kind] : 100));
        else { _preMute[kind] = p; setVol(kind, 0); }
      };
    }
    bind("voiceVol", "voiceMute", "voice");
    bind("musicVol", "musicMute", "audio");
    renderMixPanel();
  }

  /* ---------------- 渲染聚合 ---------------- */
  function renderAll() { renderTimeline(); renderMediaList(); renderProps(); renderMixPanel(); renderCanvasAt(S.playhead); updatePlayheadUI(); }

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
    loadAppConfigSync();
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
    setupTtsPanel();   // AI 配音生成面板（拉取音色列表 + 生成按钮）
    setupMixPanel();   // 音量调节面板（播报语音 / 背景音乐 混音）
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
