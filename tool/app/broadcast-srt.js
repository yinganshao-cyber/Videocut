/* broadcast-srt.js — 播报模式 SRT 解析器（独立、自包含，零依赖）
 * 暴露全局 BroadcastSRT.parse(text) -> [{ index, start(秒), end(秒), text }]
 * 兼容：标准 SRT（序号 / 时间轴 --> / 文本 / 空行）、无序号、\r\n、多空行、LRC 风格时间戳。
 * 与海报模式完全隔离，不引用任何 poster 模块。
 */
(function (global) {
  "use strict";

  function toSeconds(h, m, s, ms) {
    h = parseInt(h, 10) || 0;
    m = parseInt(m, 10) || 0;
    s = parseInt(s, 10) || 0;
    ms = parseInt(ms, 10) || 0;
    // 部分 SRT 用逗号做毫秒分隔符，部分用点；ms 可能带前导零（如 500）
    return h * 3600 + m * 60 + s + ms / 1000;
  }

  // 匹配 SRT 时间轴：00:00:01,000 --> 00:00:04,500
  var RE_SRT = /(\d{1,2}):(\d{2}):(\d{2})[,\.](\d{1,3})\s*-->\s*(\d{1,2}):(\d{2}):(\d{2})[,\.](\d{1,3})/;
  // 匹配 LRC 风格：[00:01.000] 文本
  var RE_LRC = /\[(\d{1,2}):(\d{2})(?:[.:](\d{1,3}))?\]\s*(.*)/;

  function parse(text) {
    if (!text) return [];
    // 归一化换行
    var raw = String(text).replace(/\r\n?/g, "\n");
    var out = [];

    // 尝试 LRC 风格（每行一个 [时间] 文本）
    var lrcLines = raw.split("\n").map(function (l) { return l.trim(); })
      .filter(function (l) { return l.length; });
    var lrcMatches = lrcLines.filter(function (l) { return RE_LRC.test(l); });
    if (lrcLines.length && lrcMatches.length === lrcLines.length) {
      // 纯 LRC
      var prev = null;
      lrcLines.forEach(function (l, i) {
        var m = l.match(RE_LRC);
        if (!m) return;
        var h = 0, mm = parseInt(m[1], 10) || 0, ss = parseInt(m[2], 10) || 0;
        var msPart = m[3] ? (m[3] + "000").slice(0, 3) : "0";
        var start = mm * 60 + ss + parseInt(msPart, 10) / 1000;
        var txt = (m[4] || "").trim();
        if (prev) prev.end = start;
        var item = { index: i + 1, start: start, end: start + 2, text: txt };
        out.push(item);
        prev = item;
      });
      if (out.length) {
        // 末条给一个合理默认时长
        out[out.length - 1].end = out[out.length - 1].start + 2;
        return out;
      }
    }

    // 标准 SRT：按空行分块
    var blocks = raw.split(/\n\s*\n/);
    var idx = 0;
    blocks.forEach(function (blk) {
      var lines = blk.split("\n").filter(function (l) { return l.trim().length; });
      if (!lines.length) return;
      // 找到时间轴行
      var tline = -1;
      for (var i = 0; i < lines.length; i++) {
        if (RE_SRT.test(lines[i])) { tline = i; break; }
      }
      if (tline < 0) return; // 无时间轴，跳过
      var m = lines[tline].match(RE_SRT);
      var start = toSeconds(m[1], m[2], m[3], m[4]);
      var end = toSeconds(m[5], m[6], m[7], m[8]);
      // 文本为时间轴行之后的所有行
      var txt = lines.slice(tline + 1).join("\n").trim();
      if (!txt) return;
      idx++;
      out.push({ index: idx, start: start, end: end, text: txt });
    });

    // 若仍为空（极不规范），再退化为逐行时间戳扫描
    if (!out.length) {
      var cur = null;
      raw.split("\n").forEach(function (l) {
        var mm = l.match(RE_SRT);
        if (mm) {
          if (cur) cur.end = toSeconds(mm[1], mm[2], mm[3], mm[4]);
          cur = {
            index: out.length + 1,
            start: toSeconds(mm[1], mm[2], mm[3], mm[4]),
            end: toSeconds(mm[5], mm[6], mm[7], mm[8]),
            text: ""
          };
          out.push(cur);
        } else if (cur && l.trim()) {
          cur.text = (cur.text ? cur.text + "\n" : "") + l.trim();
        }
      });
    }

    // 修正异常（end <= start 给 1.5s 默认；按 start 排序）
    out.forEach(function (it) {
      if (!(it.end > it.start)) it.end = it.start + 1.5;
    });
    out.sort(function (a, b) { return a.start - b.start; });
    out.forEach(function (it, i) { it.index = i + 1; });
    return out;
  }

  global.BroadcastSRT = { parse: parse };
})(typeof window !== "undefined" ? window : this);
