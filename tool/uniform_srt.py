#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
uniform_srt.py — 让字幕切分尽量均匀 / 与语音完全对齐

三种用法:
  1) 命令行 (CLI)
  2) 作为库被 serve.py 调用: generate_clips() / clips_to_srt()
  3) 播报模式页面「AI 字幕生成」面板 (走 serve.py 的 /api/broadcast/srt/*)

模式:
  --mode text   : 只有文案 + 音频时长 (时间为按字数比例估算, 会有累积偏差)
  --mode audio  : faster-whisper 词级时间戳 (真实时间轴)
                  · 配 --text  -> 套回模式: 时间用 whisper 真实词级, 文本用原始正确文案
                                  (TTS 音频 + whisper 做 SRT 的推荐方案, 时间准 + 文字对)
                  · 不配 --text -> 纯识别模式: 文本来自 whisper 转录 (可能同音误识)

用法示例:
  python uniform_srt.py --mode audio \
      --audio "D:/Videocut/voices/香港身份优势.mp3" \
      --text  "D:/Videocut/voices/香港身份优势_口播文案.txt" \
      --target 22 --no-hard-split \
      --out   "D:/Videocut/voices/香港身份优势_对齐均匀.srt"
"""
import argparse
import os
import re
import sys

try:
    from mutagen.mp3 import MP3
except Exception:
    MP3 = None


# ============================================================
# 基础工具
# ============================================================
def read_duration(audio):
    """读音频时长(秒)。仅 mp3 且装了 mutagen 时可靠, 否则返回 None。"""
    if audio and audio.lower().endswith(".mp3") and MP3:
        try:
            return round(MP3(audio).info.length, 3)
        except Exception:
            pass
    return None


def split_balanced(text, target, hard_split=True):
    """均衡断句。

    hard_split=True  (均匀优先): 贪心合并相邻短句 + 超长句按 target 硬切, 最均匀但可能断词。
    hard_split=False (语义优先): 仅在句末标点(。！？；)断开, 不合并不硬切, 段=完整句子。
    """
    text = text.replace("\r", "").replace("\n", "").replace(" ", "")
    if not text:
        return []
    if not hard_split:
        parts = re.split(r"(?<=[。！？；])", text)
        return [p for p in parts if p]
    parts = re.split(r"(?<=[。！？；，、])", text)
    parts = [p for p in parts if p]
    segs, cur = [], ""
    for p in parts:
        if not cur:
            cur = p
        elif len(cur) + len(p) <= target * 1.3:
            cur += p
        else:
            segs.append(cur)
            cur = p
    if cur:
        segs.append(cur)
    # 第二遍: 超长段按 target 硬切
    out = []
    for s in segs:
        if len(s) <= int(target * 1.8):
            out.append(s)
        else:
            while s:
                out.append(s[:target])
                s = s[target:]
    return out


def assign_times(segs, total_dur, gap=0.25):
    """时长按字数占比分配, 段间留间隙, 末段结束对齐 total_dur。"""
    total_chars = max(1, sum(len(s) for s in segs))
    raw = [len(s) / total_chars * total_dur for s in segs]
    n = len(segs)
    if n == 0:
        return []
    starts, ends = [0.0], [raw[0]]
    for i in range(1, n):
        starts.append(ends[-1] + gap)
        ends.append(starts[-1] + raw[i])
    last = ends[-1] or 1.0
    scale = total_dur / last
    starts = [s * scale for s in starts]
    ends = [e * scale for e in ends]
    return list(zip(starts, ends, segs))


def fmt(sec):
    sec = max(0.0, sec)
    ms = int(round(sec * 1000))
    h, ms = divmod(ms, 3600_000)
    m, ms = divmod(ms, 60_000)
    s, ms = divmod(ms, 1000)
    return "%02d:%02d:%02d,%03d" % (h, m, s, ms)


def clips_to_srt(clips):
    """clips [(start, end, text)] -> SRT 文本。"""
    lines = []
    for i, (st, en, text) in enumerate(clips, 1):
        lines.append(str(i))
        lines.append("%s --> %s" % (fmt(st), fmt(en)))
        lines.append(text)
        lines.append("")
    return "\n".join(lines)


def write_srt(clips, out_path):
    with open(out_path, "w", encoding="utf-8") as f:
        f.write(clips_to_srt(clips))


# ============================================================
# 词级时间轴 -> 每字时间映射
# ============================================================
def _char_timeline(ref_chars, w_times):
    """把原始文案的每个字符线性映射到 whisper 词级时间轴上的中心时间。"""
    n_ref, n_w = len(ref_chars), len(w_times)
    if n_w == 0:
        return [0.0] * n_ref
    out = []
    for i in range(n_ref):
        pos = (i / n_ref) * n_w
        idx = min(n_w - 1, int(pos))
        frac = pos - int(pos)
        st, en = w_times[idx]
        out.append(st + (en - st) * frac)
    return out


def _boundaries(T):
    """由每字中心时间推出每字的区间边界 edges[i]..edges[i+1]。"""
    n = len(T)
    if n == 0:
        return [0.0]
    edges = [0.0] * (n + 1)
    for i in range(n):
        if i > 0:
            edges[i] = (T[i - 1] + T[i]) / 2
        else:
            edges[i] = max(0.0, T[0] - (T[1] - T[0]) / 2) if n > 1 else 0.0
    edges[n] = T[-1] + (T[-1] - T[-2]) / 2 if n > 1 else T[-1]
    return edges


# ============================================================
# whisper 模型单例（避免每次请求重复加载, 首次约 5~15s）
# ============================================================
_MODEL_CACHE = {}


def load_model(model_size="small", device="cpu", compute_type="int8"):
    key = (model_size, device, compute_type)
    if key in _MODEL_CACHE:
        return _MODEL_CACHE[key]
    from faster_whisper import WhisperModel  # 延迟导入, 未装依赖时才报错
    # 国内网络: 走 HF 镜像并关闭 xet 传输, 避免首次下载卡死
    os.environ.setdefault("HF_ENDPOINT", "https://hf-mirror.com")
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    m = WhisperModel(model_size, device=device, compute_type=compute_type)
    _MODEL_CACHE[key] = m
    return m


def has_whisper():
    try:
        import faster_whisper  # noqa: F401
        return True
    except Exception:
        return False


def transcribe_words(audio, model_size="small", language="zh", progress=None):
    """跑 faster-whisper 取词级时间戳, 返回 [(start, end, word), ...]。

    progress(pct: float 0~1, msg: str) 为可选回调。
    ⚠️ faster-whisper 1.x 的 transcribe() 返回 (segments, info) 元组,
       直接迭代返回值会报 'generator' object has no attribute 'words', 必须解包。
    """
    if progress:
        progress(0.05, "加载 whisper 模型…")
    model = load_model(model_size)
    if progress:
        progress(0.15, "识别语音中…")
    segments, info = model.transcribe(audio, word_timestamps=True, language=language)
    total = getattr(info, "duration", None) or 0
    words = []
    for seg in segments:
        for w in (seg.words or []):
            words.append((w.start, w.end, w.word))
        if progress and total:
            pct = 0.15 + 0.7 * min(1.0, (seg.end or 0) / total)
            progress(pct, "识别语音中… %d%%" % int(min(100, (seg.end or 0) / total * 100)))
    if progress:
        progress(0.88, "对齐并切分字幕…")
    return words


# ============================================================
# 核心：生成 clips
# ============================================================
def align_with_reference(words, ref_text, target=22, hard_split=True):
    """套回模式: 时间取 whisper 真实词级, 文本用原始正确文案, 再按字数均匀切段。"""
    ref = ref_text.replace("\r", "").replace("\n", "").replace(" ", "")
    ref_chars = list(ref)
    if not ref_chars:
        return []
    # whisper 词 -> 按字符数在词内均分, 得到"每个识别字"的时间区间
    w_times = []
    for st, en, w in words:
        cw = [c for c in w if not c.isspace()]
        n = len(cw)
        if n == 0:
            continue
        for i in range(n):
            w_times.append((st + (en - st) * i / n, st + (en - st) * (i + 1) / n))
    T = _char_timeline(ref_chars, w_times)
    edges = _boundaries(T)
    segs = split_balanced(ref, target, hard_split)
    clips, idx = [], 0
    for s in segs:
        L = len(s)
        a, b = idx, idx + L - 1
        clips.append((edges[a], edges[min(b + 1, len(edges) - 1)], s))
        idx += L
    return clips


def clips_from_words(words, target=22):
    """纯识别模式: 直接用 whisper 转录文本按目标字数在词边界贪心切段。"""
    if not words:
        return []
    clips, cur, curlen, cstart = [], [], 0, words[0][0]
    PUNCT = set("。！？，、")
    for st, en, w in words:
        wstrip = w.strip()
        if cstart is None:
            cstart = st
        cur.append((st, en, w))
        curlen += len(wstrip)
        if curlen >= target and any(p in wstrip for p in PUNCT):
            clips.append((cstart, en, "".join(x[2] for x in cur).strip()))
            cur, curlen, cstart = [], 0, None
    if cur:
        clips.append((cstart if cstart is not None else cur[0][0],
                      cur[-1][1], "".join(x[2] for x in cur).strip()))
    return clips


def generate_clips(audio=None, ref_text=None, target=22, hard_split=True,
                   mode="audio", model_size="small", language="zh",
                   gap=0.25, progress=None):
    """统一入口, 返回 clips [(start, end, text)]。

    mode="audio": 用 faster-whisper 词级时间戳(真实时间轴)。
                  给了 ref_text 就套回原文案(推荐: TTS 音频 + 正确文字)。
    mode="text" : 只按文案字数比例估算时间(需 audio 读时长, 否则 4.5字/秒兜底)。
    """
    if mode == "text":
        if not ref_text or not ref_text.strip():
            raise ValueError("text 模式需要文案")
        dur = read_duration(audio) if audio else None
        if dur is None:
            chars = len(re.sub(r"\s", "", ref_text))
            dur = round(chars / 4.5, 2)
        segs = split_balanced(ref_text, target, hard_split)
        if progress:
            progress(0.9, "按字数比例分配时间…")
        return assign_times(segs, dur, gap)

    if not audio or not os.path.isfile(audio):
        raise ValueError("audio 模式需要有效的音频文件")
    words = transcribe_words(audio, model_size=model_size, language=language, progress=progress)
    if not words:
        raise ValueError("未从音频中识别到任何语音内容")
    if ref_text and ref_text.strip():
        return align_with_reference(words, ref_text, target, hard_split)
    return clips_from_words(words, target)


# ============================================================
# CLI
# ============================================================
def _print_clips(clips, head):
    print(head)
    for i, (st, en, s) in enumerate(clips, 1):
        print("  段%2d %3d字  %s→%s  %s" % (i, len(s), fmt(st), fmt(en), s[:24]))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--mode", choices=["text", "audio"], default="text")
    ap.add_argument("--text", help="文案 txt (text 模式必填; audio 模式给了即为套回模式)")
    ap.add_argument("--audio", help="音频文件 (mp3/wav)")
    ap.add_argument("--target", type=int, default=22, help="每段目标字数")
    ap.add_argument("--out", required=True, help="输出 srt")
    ap.add_argument("--gap", type=float, default=0.25, help="段间间隙秒 (仅 text 模式)")
    ap.add_argument("--model", default="small", help="whisper 模型: tiny/base/small/medium")
    ap.add_argument("--no-hard-split", action="store_true",
                    help="语义优先: 仅在句末标点断开, 不切词")
    a = ap.parse_args()

    ref = None
    if a.text:
        ref = open(a.text, encoding="utf-8").read()
    if a.mode == "text" and not ref:
        print("[error] text 模式需要 --text")
        sys.exit(1)
    if a.mode == "audio" and not a.audio:
        print("[error] audio 模式需要 --audio")
        sys.exit(1)

    def prog(p, msg):
        print("[%3d%%] %s" % (int(p * 100), msg))

    clips = generate_clips(audio=a.audio, ref_text=ref, target=a.target,
                           hard_split=not a.no_hard_split, mode=a.mode,
                           model_size=a.model, gap=a.gap, progress=prog)
    write_srt(clips, a.out)
    if a.mode == "audio" and ref:
        head = "[audio+text] 段数=%d 目标/段=%d字 (时间=whisper真实词级, 文本=原始文案)" % (len(clips), a.target)
    elif a.mode == "audio":
        head = "[audio] 段数=%d 目标/段=%d字 (文本=whisper转录, 注意同音误识)" % (len(clips), a.target)
    else:
        head = "[text] 段数=%d 目标/段=%d字 (时间=按字数比例估算)" % (len(clips), a.target)
    _print_clips(clips, head)
    print("保存 ->", os.path.abspath(a.out))


if __name__ == "__main__":
    main()
