/* broadcast-gen-srt.js — 播报模式「AI 字幕生成」面板
 *
 * 方案：TTS 音频 + 用户原始文案，各取所长
 *   · 时间轴 = faster-whisper 词级时间戳（真实音频时间，与语音完全对齐、无累积漂移）
 *   · 文本   = 用户填写的原始文案（避免 whisper 同音误识）
 *   · 切分   = 按目标字数均衡断句，长度尽量匀
 * 后端：POST /api/broadcast/srt/gen 起后台任务 -> GET /api/broadcast/srt/job?id= 轮询
 * 依赖：window.BroadcastState（broadcast.js 暴露的钩子），与海报模式零耦合。
 */
(function () {
  "use strict";

  var $ = function (id) { return document.getElementById(id); };
  var POLL_MS = 700;
  var state = { job: null, timer: null, srt: null, segments: [], busy: false, voiceSrc: "", voiceName: "" };

  function BS() { return window.BroadcastState || null; }
  function toast(m) { var b = BS(); if (b && b.toast) b.toast(m); else console.log(m); }

  function escHtml(s) {
    return String(s == null ? "" : s).replace(/[&<>"']/g, function (c) {
      return { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c];
    });
  }
  function fmtTime(sec) {
    sec = Math.max(0, sec || 0);
    var m = Math.floor(sec / 60), s = sec - m * 60;
    return (m < 10 ? "0" : "") + m + ":" + (s < 10 ? "0" : "") + s.toFixed(1);
  }

  /* ---------------- 语音来源 ---------------- */
  /* 优先用「播报语音」轨已上传的片段；也可在面板内直接选文件上传。 */
  function refreshVoiceOptions() {
    var sel = $("gsVoice");
    if (!sel) return;
    var b = BS();
    var clips = (b && b.voiceClips) ? b.voiceClips() : [];
    var prev = sel.value;
    var html = "";
    clips.forEach(function (c, i) {
      html += '<option value="' + escHtml(c.src) + '">' +
        escHtml((c.label || ("语音 " + (i + 1)))) + "</option>";
    });
    if (state.voiceSrc && !clips.some(function (c) { return c.src === state.voiceSrc; })) {
      html += '<option value="' + escHtml(state.voiceSrc) + '">' + escHtml(state.voiceName || "已上传语音") + "</option>";
    }
    if (!html) html = '<option value="">（尚未上传播报语音）</option>';
    sel.innerHTML = html;
    if (prev && sel.querySelector('option[value="' + CSS.escape(prev) + '"]')) sel.value = prev;
    else if (state.voiceSrc) sel.value = state.voiceSrc;
    syncReady();
  }

  function currentAudio() {
    var sel = $("gsVoice");
    return sel ? (sel.value || "") : "";
  }

  /* ---------------- 就绪态 / 提示 ---------------- */
  function syncReady() {
    var btn = $("gsRun");
    if (!btn) return;
    var mode = ($("gsAlign") && $("gsAlign").checked) ? "audio" : "text";
    var hasAudio = !!currentAudio();
    var hasText = !!($("gsText") && $("gsText").value.trim());
    var ok = mode === "audio" ? hasAudio : hasText;
    btn.disabled = state.busy || !ok;
    var tip = $("gsTip");
    if (tip) {
      if (state.busy) tip.textContent = "生成中…";
      else if (mode === "audio" && !hasAudio) tip.textContent = "请先上传播报语音（左上「＋播报语音」或下方按钮）";
      else if (mode === "audio" && !hasText) tip.textContent = "未填文案 → 走纯识别（文字来自语音识别，可能有同音错字）";
      else if (mode === "audio") tip.textContent = "时间取自语音真实词级，文字用你的文案 —— 完全对得上";
      else tip.textContent = "纯文案模式：时间按字数比例估算，不读音频（快但会有偏差）";
    }
  }

  /* ---------------- 进度 ---------------- */
  function setProgress(pct, msg, kind) {
    var wrap = $("gsProg"), bar = $("gsProgBar"), txt = $("gsProgText");
    if (!wrap) return;
    wrap.classList.remove("hidden");
    if (bar) bar.style.width = Math.round((pct || 0) * 100) + "%";
    if (txt) txt.textContent = msg || "";
    wrap.dataset.kind = kind || "run";
  }
  function hideProgress() { var w = $("gsProg"); if (w) w.classList.add("hidden"); }

  /* ---------------- 结果预览 ---------------- */
  function renderResult() {
    var box = $("gsResult");
    if (!box) return;
    if (!state.segments.length) { box.innerHTML = ""; box.classList.add("hidden"); return; }
    box.classList.remove("hidden");
    var lens = state.segments.map(function (s) { return s.chars; });
    var mn = Math.min.apply(null, lens), mx = Math.max.apply(null, lens);
    var last = state.segments[state.segments.length - 1];
    var head = '<div class="gs-sum">共 <b>' + state.segments.length + '</b> 段 · ' +
      mn + "–" + mx + ' 字（极差 ' + (mx - mn) + '） · 结束 ' + fmtTime(last.end) + "</div>";
    var rows = state.segments.map(function (s) {
      return '<div class="gs-row"><span class="t">' + fmtTime(s.start) + "→" + fmtTime(s.end) +
        '</span><span class="c">' + s.chars + '字</span><span class="x">' + escHtml(s.text) + "</span></div>";
    }).join("");
    box.innerHTML = head + '<div class="gs-list scrollbar">' + rows + "</div>" +
      '<div class="gs-acts">' +
      '<button class="gs-btn primary" id="gsApply">写入字幕轨（替换）</button>' +
      '<button class="gs-btn" id="gsAppend">追加</button>' +
      '<button class="gs-btn" id="gsDl">下载 .srt</button>' +
      "</div>";
    $("gsApply").onclick = function () { applyToTrack(true); };
    $("gsAppend").onclick = function () { applyToTrack(false); };
    $("gsDl").onclick = downloadSrt;
  }

  function applyToTrack(replace) {
    var b = BS();
    if (!b || !b.applySubtitles) { toast("播报核心未加载"); return; }
    if (!state.segments.length) { toast("暂无可写入的字幕"); return; }
    var n = b.applySubtitles(state.segments.map(function (s) {
      return { start: s.start, end: s.end, text: s.text };
    }), !!replace);
    toast((replace ? "已替换为 " : "已追加 ") + n + " 条字幕");
  }

  function downloadSrt() {
    if (!state.srt) { toast("暂无字幕可下载"); return; }
    var name = (state.voiceName || "字幕").replace(/\.[^.]+$/, "") + ".srt";
    var blob = new Blob(["\ufeff" + state.srt], { type: "text/plain;charset=utf-8" });
    var url = URL.createObjectURL(blob);
    var a = document.createElement("a");
    a.href = url; a.download = name;
    document.body.appendChild(a); a.click(); a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 2000);
    toast("已下载 " + name);
  }

  /* ---------------- 生成任务 ---------------- */
  function stopPoll() { if (state.timer) { clearInterval(state.timer); state.timer = null; } }

  function finishBusy() { state.busy = false; syncReady(); }

  function runGen() {
    if (state.busy) return;
    var mode = ($("gsAlign") && $("gsAlign").checked) ? "audio" : "text";
    var payload = {
      mode: mode,
      audio: currentAudio(),
      text: ($("gsText") ? $("gsText").value : "").trim(),
      target: parseInt(($("gsTarget") && $("gsTarget").value) || "22", 10),
      hardSplit: !!($("gsHard") && $("gsHard").checked),
      model: ($("gsModel") && $("gsModel").value) || "small"
    };
    if (mode === "audio" && !payload.audio) { toast("请先上传播报语音"); return; }
    if (mode === "text" && !payload.text) { toast("纯文案模式需要填写文案"); return; }

    state.busy = true; state.srt = null; state.segments = [];
    renderResult(); syncReady();
    setProgress(0.02, "提交任务…");

    fetch("/api/broadcast/srt/gen", {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload)
    }).then(function (r) { return r.json(); }).then(function (j) {
      if (!j.ok) throw new Error(j.error || "提交失败");
      state.job = j.job;
      stopPoll();
      state.timer = setInterval(pollJob, POLL_MS);
      pollJob();
    }).catch(function (e) {
      setProgress(1, "失败：" + e.message, "err");
      finishBusy();
    });
  }

  function pollJob() {
    if (!state.job) return;
    fetch("/api/broadcast/srt/job?id=" + encodeURIComponent(state.job))
      .then(function (r) { return r.json(); })
      .then(function (j) {
        if (!j.ok) throw new Error(j.error || "任务丢失");
        if (j.state === "done") {
          stopPoll();
          state.srt = j.srt || "";
          state.segments = j.segments || [];
          setProgress(1, j.msg || "完成", "ok");
          finishBusy();
          renderResult();
          if ($("gsAuto") && $("gsAuto").checked) applyToTrack(true);
        } else if (j.state === "error") {
          stopPoll();
          setProgress(1, "失败：" + (j.error || j.msg || "未知错误"), "err");
          finishBusy();
        } else {
          setProgress(j.pct || 0, j.msg || "处理中…");
        }
      })
      .catch(function (e) {
        stopPoll();
        setProgress(1, "失败：" + e.message, "err");
        finishBusy();
      });
  }

  /* ---------------- 面板内的语音 / 文案导入 ---------------- */
  function bindLocalUploads() {
    var fv = $("gsFileVoice"), ft = $("gsFileText");
    var bv = $("gsPickVoice"), bt = $("gsPickText");
    if (bv && fv) bv.onclick = function () { fv.click(); };
    if (bt && ft) bt.onclick = function () { ft.click(); };

    if (fv) fv.onchange = function (e) {
      var f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      var b = BS();
      if (!b || !b.addAudioVoice) { toast("播报核心未加载"); return; }
      // 复用核心上传：同时把语音放进「播报语音」轨，字幕与配音天然同源
      b.addAudioVoice(f, "voice").then(function () {
        var clips = b.voiceClips ? b.voiceClips() : [];
        var lastClip = clips[clips.length - 1];
        if (lastClip) { state.voiceSrc = lastClip.src; state.voiceName = lastClip.label || f.name; }
        refreshVoiceOptions();
        toast("语音已就绪，可开始生成字幕");
      });
    };

    if (ft) ft.onchange = function (e) {
      var f = e.target.files[0]; e.target.value = "";
      if (!f) return;
      f.text().then(function (txt) {
        if ($("gsText")) $("gsText").value = txt.trim();
        syncReady();
        toast("已导入文案 " + txt.trim().length + " 字");
      }).catch(function (err) { toast("读取文案失败：" + err.message); });
    };
  }

  /* ---------------- 环境探测 ---------------- */
  function probeEnv() {
    fetch("/api/broadcast/srt/env").then(function (r) { return r.json(); }).then(function (j) {
      var warn = $("gsEnvWarn");
      if (!warn) return;
      if (j && j.ok && j.whisper) { warn.classList.add("hidden"); return; }
      warn.classList.remove("hidden");
      warn.textContent = "未检测到 faster-whisper：语音对齐不可用，可先用「纯文案模式」。安装：pip install faster-whisper";
      var al = $("gsAlign");
      if (al) { al.checked = false; al.disabled = true; }
      syncReady();
    }).catch(function () { /* 探测失败不阻塞主流程 */ });
  }

  /* ---------------- 折叠 ---------------- */
  function bindFold() {
    var head = $("gsHead"), body = $("gsBody");
    if (!head || !body) return;
    head.onclick = function () {
      var open = !body.classList.contains("hidden");
      body.classList.toggle("hidden", open);
      head.classList.toggle("folded", open);
    };
  }

  function applySrtDefaults() {
    var d = (window.APP_CONFIG && window.APP_CONFIG.srt_defaults) || {};
    var t = (typeof d.target === "number") ? d.target : 22;
    var m = d.model_size || "small";
    var tEl = $("gsTarget"), vEl = $("gsTargetVal"), mEl = $("gsModel");
    if (tEl) { tEl.value = t; if (vEl) vEl.textContent = t + " 字"; }
    if (mEl) mEl.value = m;
  }

  function init() {
    if (!$("genSrtPanel")) return;
    bindFold();
    bindLocalUploads();
    if ($("gsRun")) $("gsRun").onclick = runGen;
    if ($("gsText")) $("gsText").oninput = syncReady;
    if ($("gsVoice")) $("gsVoice").onchange = function () { state.voiceSrc = currentAudio(); syncReady(); };
    if ($("gsAlign")) $("gsAlign").onchange = syncReady;
    if ($("gsTarget")) $("gsTarget").oninput = function () {
      var v = $("gsTargetVal"); if (v) v.textContent = $("gsTarget").value + " 字";
    };
    hideProgress();
    refreshVoiceOptions();
    syncReady();
    probeEnv();
    applySrtDefaults();
    // 语音轨可能在别处（左上「＋播报语音」）变化，轻量轮询保持下拉同步
    setInterval(refreshVoiceOptions, 1500);
  }

  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", init);
  else init();

  window.BroadcastGenSrt = { refresh: refreshVoiceOptions, run: runGen };
})();
