#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
poster-9x16 · 把「工具可调节参数」作为默认值烘焙进生成的海报。

生成技能(poster-9x16)在 build_poster.py 产出 tool/output/<name>.html 之后调用本脚本，
把以下默认值写入海报，使其「在工具中打开即可见、可继续调整、可保存、可合成 MP4」：
  - 字体缩放   (--font-pct, 百分比, 0=原始)
  - 背景缩放   (--bg-zoom, 百分比)
  - 玻璃框     (--panel-color "r,g,b" / --panel-alpha 0-100 / --panel-blur px)
  - 背景视频   (--videos ... 或 --auto-videos DIR 自动挑选；可用 --video-keywords 按文件名关键词筛选，总时长 ≥ 10s)
  - 背景音乐   (--audio ... 或 --auto-audio DIR 自动选一首；可用 --audio-keywords 按文件名关键词筛选)

机制：
  1) 在 </head> 前注入 <style id="baked-defaults">:root{...}</style>，使第一帧即应用默认值（无闪动）。
  2) 在 </body> 前（poster-bridge.js 之后）注入 init 脚本，调用
     window.__poster.setFontScale/setBgZoom/setPanel/setVideoFiles/setAudio，
     同步桥的内部状态，使外壳工具栏读到的「当前值」就是这些默认值。
  3) 视频/音乐**只保存原始路径**（经本地服务 /file?p=<绝对路径> 引用），不再复制到
     tool/media/<name>/，避免每个海报都把视频重复存一遍；预览与合成 MP4 时由 serve.py 按原路径读取。

用法示例：
  python bake_defaults.py --html tool/output/my_poster.html --name my_poster \
      --font-pct 14 --bg-zoom 6 --panel-color "0,0,0" --panel-alpha 54 --panel-blur 10 \
      --auto-videos videos --video-keywords 金 暖 gold --auto-audio music --audio-keywords 金 暖 gold
"""
import argparse
import itertools
import json
import os
import re
import subprocess
import sys
import urllib.parse


def _parse_mp4_duration(path):
    """纯 Python 解析 mp4/m4v/mov 的 mvhd 取得时长（秒），无外部依赖；失败返回 None。"""
    try:
        with open(path, "rb") as fh:
            data = fh.read()
    except OSError:
        return None
    n = len(data)

    def find_box(start, end, name):
        i = start
        while i + 8 <= end:
            size = int.from_bytes(data[i:i + 4], "big")
            btype = data[i + 4:i + 8]
            if size < 8:
                return None
            if btype == name:
                return i, size
            i += size
        return None

    moov = find_box(0, n, b"moov")
    if not moov:
        return None
    mb, msz = moov
    mvhd = find_box(mb + 8, mb + msz, b"mvhd")
    if not mvhd:
        return None
    off = mvhd[0] + 8
    try:
        version = data[off]
        if version == 1:
            ts = int.from_bytes(data[off + 20:off + 24], "big")
            dur = int.from_bytes(data[off + 24:off + 32], "big")
        else:
            ts = int.from_bytes(data[off + 12:off + 16], "big")
            dur = int.from_bytes(data[off + 16:off + 20], "big")
    except IndexError:
        return None
    if ts and dur:
        return dur / ts
    return None


def probe_duration(path, ffprobe_exe=None):
    """探测视频时长（秒）。优先 ffprobe（精确），缺失时回退到纯 Python 解析 mp4/m4v/mov。"""
    exes = []
    if ffprobe_exe:
        exes.append(ffprobe_exe)
    exes += ("ffprobe", r"D:\ffmpeg\bin\ffprobe.exe", "ffprobe.exe")
    for exe in exes:
        try:
            out = subprocess.check_output(
                [exe, "-v", "error", "-show_entries", "format=duration",
                 "-of", "default=nw=1:nk=1", path],
                stderr=subprocess.DEVNULL,
            )
            return float(out.decode().strip())
        except Exception:
            continue
    ext = os.path.splitext(path)[1].lower()
    if ext in (".mp4", ".m4v", ".mov"):
        d = _parse_mp4_duration(path)
        if d:
            return d
    return None


def pick_auto_videos(dirpath, min_total=10.0, max_total=20.0, max_clips=6, ffprobe_exe=None, keywords=None):
    """自动挑选背景视频，使总时长落在 [min_total, max_total]（默认 ≥10s 且 ≤20s）。

    策略：
      - 先用 keywords 按「文件名」过滤（仅保留名含关键词的片段）；无匹配则回退全量并告警；
      - 优先选「单段时长」就落在 [min,max] 的片段（最接近 min_total）；
      - 否则对候选片段做子集搜索，挑出总和落在 [min,max] 且最接近 min 的组合（多选）；
      - 兜底：无法精确落入时，贪心累加短片段至不超过 max_total 的最大组合。
    时长优先用 ffprobe 精确探测，无 ffprobe 时回退纯 Python 解析 mp4。
    """
    floor = min_total - 0.5  # 允许 0.5s 误差，使「刚好 10s」也被接受（总时长 ≥ 10s）
    if not os.path.isdir(dirpath):
        return []
    clips = [os.path.join(dirpath, f) for f in sorted(os.listdir(dirpath))
             if f.lower().endswith((".mp4", ".mov", ".webm", ".m4v"))]
    if keywords:
        kws = [k.lower() for k in keywords if k]
        if kws:
            matched = [c for c in clips if any(kw in os.path.basename(c).lower() for kw in kws)]
            if matched:
                clips = matched
                print("  [视频] 按名称关键词 %s 命中 %d 个: %s"
                      % (kws, len(clips), ", ".join(os.path.basename(c) for c in clips)))
            else:
                print("  [视频] 警告：关键词 %s 无匹配，回退到全量目录" % kws)
    dur_map = []
    for c in clips:
        d = probe_duration(c, ffprobe_exe=ffprobe_exe)
        if d is None:
            d = 5.0  # 无法探测时的兜底估计
        dur_map.append((c, d))
    # 过滤掉「单段就超过上限」的片段（纳入必超上限，无组合意义）
    usable = [(c, d) for c, d in dur_map if 0 < d <= max_total]
    if not usable:
        return []
    # 1) 单段即落在区间 -> 选最接近 min_total 的一段
    in_range = sorted([(c, d) for c, d in usable if floor <= d <= max_total], key=lambda x: x[1])
    if in_range:
        return [in_range[0][0]]
    # 2) 多选组合：子集搜索落在 [min,max] 且总和最小（刚好超过 min_total）
    usable.sort(key=lambda x: x[1])  # 短片段优先，便于控制总量
    paths = [c for c, _ in usable]
    durs = [d for _, d in usable]
    limit = min(len(paths), max_clips)
    candidates = []
    for k in range(1, limit + 1):
        for combo in itertools.combinations(range(len(paths)), k):
            s = sum(durs[i] for i in combo)
            if floor <= s <= max_total:
                candidates.append((s, combo))
    if candidates:
        candidates.sort(key=lambda x: x[0])
        combo = candidates[0][1]
        return [paths[i] for i in combo]
    # 3) 兜底：贪心累加短片段至不超过 max_total 且尽量接近 min_total
    total, chosen = 0.0, []
    for c, d in usable:
        if total + d <= max_total:
            total += d
            chosen.append(c)
        if total >= floor:
            break
    if chosen:
        return chosen
    return [paths[0]]


def pick_auto_audio(dirpath, keywords=None):
    if not os.path.isdir(dirpath):
        return ""
    music = [os.path.join(dirpath, f) for f in sorted(os.listdir(dirpath))
             if f.lower().endswith((".mp3", ".wav", ".ogg", ".m4a"))]
    if keywords:
        kws = [k.lower() for k in keywords if k]
        if kws:
            matched = [m for m in music if any(kw in os.path.basename(m).lower() for kw in kws)]
            if matched:
                print("  [音频] 按名称关键词 %s 命中 %d 个，取首个: %s"
                      % (kws, len(matched), os.path.basename(matched[0])))
                return matched[0]
            print("  [音频] 警告：关键词 %s 无匹配，回退到全量目录" % kws)
    return music[0] if music else ""


def main():
    ap = argparse.ArgumentParser(description="把工具可调参数作为默认值烘焙进海报")
    ap.add_argument("--html", required=True)
    ap.add_argument("--name", required=True, help="海报名（与 --html 文件名一致，不含 .html）")
    ap.add_argument("--font-pct", type=int, default=0, help="字体缩放百分比，0=原始")
    ap.add_argument("--bg-zoom", type=int, default=6, help="背景缩放百分比，0=原始，默认 6(+6%)")
    ap.add_argument("--panel-color", default="0,0,0", help="玻璃框颜色 r,g,b")
    ap.add_argument("--panel-alpha", type=int, default=54, help="玻璃框不透明度 0-100")
    ap.add_argument("--panel-blur", type=int, default=8, help="玻璃框模糊 px")
    ap.add_argument("--videos", nargs="*", default=[], help="显式指定背景视频文件")
    ap.add_argument("--audio", default="", help="显式指定背景音乐文件")
    ap.add_argument("--auto-videos", default="", help="从该目录自动挑选视频，总时长 ≥10s 且 ≤20s")
    ap.add_argument("--video-keywords", nargs="*", default=[], help="按视频文件名关键词筛选（色系/内容），仅选用名含这些词的文件")
    ap.add_argument("--auto-audio", default="", help="从该目录自动挑选一首背景音乐")
    ap.add_argument("--audio-keywords", nargs="*", default=[], help="按音频文件名关键词筛选（色系/内容），仅选用名含这些词的文件")
    ap.add_argument("--ffprobe", default="", help="自定义 ffprobe 可执行文件路径（缺省自动探测 PATH / D:\\ffmpeg\\bin）")
    args = ap.parse_args()

    html = args.html
    with open(html, encoding="utf-8") as fh:
        doc = fh.read()

    # ---- 收集背景视频（仅保存原始路径，不复制）----
    videos = list(args.videos)
    if not videos and args.auto_videos:
        videos = pick_auto_videos(args.auto_videos, ffprobe_exe=args.ffprobe or None,
                                  keywords=args.video_keywords or None)
    video_urls = []
    for i, v in enumerate(videos):
        v = os.path.abspath(v)
        if not os.path.isfile(v):
            print("  [跳过] 视频不存在: %s" % v)
            continue
        # 用本地服务 /file?p=<绝对路径> 引用原文件，避免重复存储
        video_urls.append("/file?p=" + urllib.parse.quote(v))

    # ---- 收集背景音乐（仅保存原始路径，不复制）----
    audio = args.audio
    if not audio and args.auto_audio:
        audio = pick_auto_audio(args.auto_audio, keywords=args.audio_keywords or None)
    audio_url = ""
    if audio:
        audio = os.path.abspath(audio)
        if not os.path.isfile(audio):
            print("  [跳过] 音频不存在: %s" % audio)
        else:
            audio_url = "/file?p=" + urllib.parse.quote(audio)

    # ---- 1) 注入 :root 默认值（在 </head> 前）----
    baked_style = (
        '<style id="baked-defaults">\n'
        '  :root{\n'
        '    --font-scale:%s;\n'
        '    --bg-zoom:%s;\n'
        '    --panel-color:%s; --panel-alpha:%s; --panel-blur:%spx;\n'
        '  }\n'
        '</style>\n'
    ) % (
        "%.3f" % (1 + args.font_pct / 100.0),
        "%.3f" % (1 + args.bg_zoom / 100.0),
        args.panel_color,
        "%.3f" % (args.panel_alpha / 100.0),
        args.panel_blur,
    )
    if '<style id="baked-defaults">' in doc:
        doc = re.sub(r'<style id="baked-defaults">[\s\S]*?</style>', baked_style.strip(), doc)
    else:
        doc = doc.replace("</head>", baked_style + "</head>", 1)

    # ---- 2) 注入 init 脚本（在 </body> 前，poster-bridge.js 之后）----
    vurls_json = json.dumps(video_urls, ensure_ascii=False)
    audio_line = ('try { P.setAudio("%s", 0, 1, 1); } catch(e){}' % audio_url) if audio_url else ""
    init = (
        '<script>\n'
        '(function(){\n'
        '  var P = window.__poster; if(!P) return;\n'
        '  try { P.setFontScale(%d); } catch(e){}\n'
        '  try { P.setBgZoom(%d); } catch(e){}\n'
        '  try { P.setPanel({color:"%s", alpha:%d, blur:%d}); } catch(e){}\n'
        '  var __v = %s;\n'
        '  if (__v && __v.length) { try { P.setVideoFiles(__v); } catch(e){} }\n'
        '  %s\n'
        '})();\n'
        '</script>\n'
    ) % (
        args.font_pct, args.bg_zoom, args.panel_color,
        args.panel_alpha, args.panel_blur, vurls_json, audio_line,
    )
    INIT_MARK = '<!-- baked-defaults-init -->'
    doc = re.sub(r'<!-- baked-defaults-init -->\s*<script>[\s\S]*?</script>\s*', '', doc)
    doc = doc.replace("</body>", INIT_MARK + "\n" + init + "</body>", 1)

    with open(html, "w", encoding="utf-8") as fh:
        fh.write(doc)

    print("bake_defaults 完成: %s" % html)
    print("  字体缩放: %+d%%   背景缩放: %+d%%" % (args.font_pct, args.bg_zoom))
    print("  玻璃框: color=%s alpha=%d blur=%dpx" % (args.panel_color, args.panel_alpha, args.panel_blur))
    print("  背景视频: %d 个 -> %s" % (len(video_urls), ", ".join(video_urls) or "(无)"))
    print("  背景音乐: %s" % (audio_url or "(无)"))
    print("  媒体引用: 按原始路径 /file?p=<绝对路径>（未复制，tool/media 下无副本）")


if __name__ == "__main__":
    main()
