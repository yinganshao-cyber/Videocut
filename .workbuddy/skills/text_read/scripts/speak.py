#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
text_read · 文案转语音播报 (edge-tts)

把一段文案（直接文本或文本文件）合成为 mp3 语音，可选同时生成 SRT 字幕。
设计目标：被 text_read 技能调用，遵循项目「固定媒体库 / 零复制」约定——
语音文件落地到项目根的 generated_voices/，由本地服务 serve.py 以 /file?p= 引用。

用法：
  python speak.py --text "文案" --out generated_voices/narration.mp3
  python speak.py --file copy.txt --voice zh-CN-YunyangNeural --out generated_voices/news.mp3
  python speak.py --text "..." --srt generated_voices/narration.srt
  python speak.py --list-voices zh-CN
"""
import argparse
import asyncio
import os
import re
import subprocess
import sys

# 已安装 edge-tts 的隔离 venv（本机路径）。当前 python 若没有 edge_tts，自动用此解释器重跑。
VENV_PY = r"C:\Users\0926\.workbuddy\binaries\python\envs\default\Scripts\python.exe"

DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"


def _ensure_edge_tts():
    """若当前解释器没有 edge_tts，尝试用隔离 venv 重跑本脚本。"""
    try:
        import edge_tts  # noqa: F401
        return True
    except ImportError:
        if os.path.exists(VENV_PY):
            sys.stderr.write("[text_read] 当前解释器无 edge-tts，改用隔离 venv 重跑…\n")
            # 用 subprocess 重跑（会正确给含空格的参数加引号，避免 os.execv 在 Windows 上把文案按空格拆开）
            code = subprocess.run(
                [VENV_PY, os.path.abspath(__file__)] + sys.argv[1:]
            ).returncode
            sys.exit(code)
        sys.stderr.write(
            "[text_read] 未找到 edge-tts。请先安装：\n"
            "  %s -m pip install edge-tts\n" % VENV_PY
        )
        return False


def _rate_str(rate):
    # edge-tts rate 形如 "+0%" / "-10%" / "+20%"
    if rate == 0:
        return "+0%"
    return "%+d%%" % rate


def _pitch_str(pitch):
    # edge-tts pitch 形如 "+0Hz" / "-10Hz"；范围约 -100..+100
    if pitch == 0:
        return "+0Hz"
    return "%+dHz" % pitch


def _sanitize(name):
    name = re.sub(r'[\\/:*?"<>|\r\n\t]+', " ", name)
    name = re.sub(r"\s+", "_", name.strip())
    return name[:40] or "narration"


async def _list_voices(filter_lang):
    import edge_tts
    voices = await edge_tts.list_voices()
    pat = re.compile(filter_lang, re.I) if filter_lang else None
    rows = []
    for v in voices:
        short = v.get("ShortName", "")
        if pat and not pat.search(short):
            continue
        rows.append(v)
    if not rows:
        print("无匹配音色。" if (filter_lang and "CN" in filter_lang or (filter_lang or "")) else "no voices matched.")
        return
    print("共 %d 个音色：" % len(rows))
    for v in rows:
        print("  %-28s %-8s %s" % (v.get("ShortName", ""), v.get("Gender", ""), v.get("Locale", "")))


async def _speak(text, voice, out, rate, pitch, srt):
    import edge_tts
    opts = dict(rate=_rate_str(rate), pitch=_pitch_str(pitch))
    if not srt:
        comm = edge_tts.Communicate(text, voice, **opts)
        await comm.save(out)
        print("已生成语音：%s" % out)
        return

    # 需要字幕：走流式以捕获 WordBoundary 时间戳
    try:
        from edge_tts import SubMaker
    except Exception:
        SubMaker = None
    if SubMaker is None:
        # 退化为无字幕
        comm = edge_tts.Communicate(text, voice, **opts)
        await comm.save(out)
        print("已生成语音：%s（当前 edge-tts 不支持字幕，已跳过 SRT）" % out)
        return

    submaker = SubMaker()
    comm = edge_tts.Communicate(text, voice, **opts)
    with open(out, "wb") as f:
        async for chunk in comm.stream():
            if chunk["type"] == "audio":
                f.write(chunk["data"])
            elif chunk["type"] in ("WordBoundary", "SentenceBoundary"):
                # 词边界优先；本版本多只给句边界(SentenceBoundary)，按句生成字幕同样可用
                submaker.feed(chunk)
    with open(srt, "w", encoding="utf-8") as f:
        f.write(submaker.get_srt())
    print("已生成语音：%s\n已生成字幕：%s" % (out, srt))


def _resolve_out(args):
    if args.out:
        out = args.out
    else:
        base = _sanitize(args.text or "") if args.text else "narration"
        out = os.path.join("generated_voices", base + ".mp3")
    out_dir = os.path.dirname(os.path.abspath(out))
    os.makedirs(out_dir, exist_ok=True)
    return out


def main():
    ap = argparse.ArgumentParser(description="text_read · 文案转语音播报 (edge-tts)")
    src = ap.add_mutually_exclusive_group()
    src.add_argument("--text", help="直接传入文案文本")
    src.add_argument("--file", help="从文本文件读入文案（UTF-8）")
    ap.add_argument("--voice", default=DEFAULT_VOICE, help="音色 ShortName（默认 %s）" % DEFAULT_VOICE)
    ap.add_argument("--out", help="输出 mp3 路径（默认 generated_voices/<文案前40字>.mp3）")
    ap.add_argument("--rate", type=int, default=0, help="语速，百分点：-50~+50（默认 0）")
    ap.add_argument("--pitch", type=int, default=0, help="音调，赫兹：-100~+100（默认 0）")
    ap.add_argument("--srt", help="同时输出 SRT 字幕到该路径")
    ap.add_argument("--list-voices", nargs="?", const="", default=None,
                    help="列出可用音色（可跟过滤串，如 zh-CN / en-US）")
    args = ap.parse_args()

    if args.list_voices is not None:
        if not _ensure_edge_tts():
            sys.exit(2)
        asyncio.run(_list_voices(args.list_voices or None))
        return

    # 取文案
    if args.file:
        if not os.path.isfile(args.file):
            print("错误：文件不存在 -> %s" % args.file, file=sys.stderr)
            sys.exit(1)
        with open(args.file, encoding="utf-8") as f:
            text = f.read().strip()
    elif args.text:
        text = args.text.strip()
    else:
        ap.error("必须提供 --text 或 --file（或 --list-voices）")
        return

    if not text:
        print("错误：文案为空", file=sys.stderr)
        sys.exit(1)

    if not _ensure_edge_tts():
        sys.exit(2)

    out = _resolve_out(args)
    srt = args.srt
    if srt:
        srt_dir = os.path.dirname(os.path.abspath(srt))
        os.makedirs(srt_dir, exist_ok=True)

    asyncio.run(_speak(text, args.voice, out, args.rate, args.pitch, srt))


if __name__ == "__main__":
    main()
