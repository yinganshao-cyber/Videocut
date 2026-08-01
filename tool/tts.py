#!/usr/bin/env python3
"""根据文案生成语音（edge-tts）。

用法示例：
  # 直接给文案
  python tts.py --text "欢迎收看本期投资观察" --out generated_videos/narration_01.mp3

  # 从文件读取文案（UTF-8，支持多行）
  python tts.py --file tool/content/voice_01.txt --voice zh-CN-YunxiNeural --out generated_videos/narration_02.mp3

  # 列出可用中文/英文音色（含性别、示例）
  python tts.py --list-voices zh-CN
  python tts.py --list-voices en-US

依赖：隔离环境已安装 edge-tts ——
  <venv>/Scripts/python.exe -m pip install edge-tts
"""
import argparse
import asyncio
import sys
import edge_tts


DEFAULT_VOICE = "zh-CN-XiaoxiaoNeural"  # 中文女声，自然度好
# 推荐音色（文案配音常用）：
#   中文女声 zh-CN-XiaoxiaoNeural（温柔） / zh-CN-XiaoyiNeural（活泼）
#   中文男声 zh-CN-YunxiNeural（年轻） / zh-CN-YunyangNeural（新闻播报）
#   英文女声 en-US-AriaNeural / 英文男声 en-US-GuyNeural


async def _save(text: str, voice: str, out_path: str):
    comm = edge_tts.Communicate(text, voice)
    await comm.save(out_path)


async def _list_voices(locale_filter: str | None):
    voices = await edge_tts.list_voices()
    for v in voices:
        if locale_filter and not v["ShortName"].startswith(locale_filter):
            continue
        print(f"{v['ShortName']:28s} {v['Gender']:9s} {v['Locale']}")


def main():
    ap = argparse.ArgumentParser(description="根据文案生成语音（edge-tts）")
    src = ap.add_mutually_exclusive_group()
    src.add_argument("--text", help="直接传入文案文本")
    src.add_argument("--file", help="从文本文件读入文案（UTF-8）")
    ap.add_argument("--voice", default=DEFAULT_VOICE, help=f"音色，默认 {DEFAULT_VOICE}")
    ap.add_argument("--out", default="tool/output/tts.mp3", help="输出 mp3 路径")
    ap.add_argument("--list-voices", metavar="LOCALE",
                    help="列出音色（可选按 locale 前缀过滤，如 zh-CN / en-US）")
    args = ap.parse_args()

    if args.list_voices is not None:
        asyncio.run(_list_voices(args.list_voices or None))
        return

    if args.file:
        with open(args.file, encoding="utf-8") as f:
            text = f.read().strip()
    elif args.text:
        text = args.text.strip()
    else:
        print("错误：请提供 --text 或 --file（或使用 --list-voices 查看音色）", file=sys.stderr)
        sys.exit(1)

    if not text:
        print("错误：文案为空", file=sys.stderr)
        sys.exit(1)

    asyncio.run(_save(text, args.voice, args.out))
    print(f"已生成语音 -> {args.out}  (voice={args.voice}, {len(text)} 字)")


if __name__ == "__main__":
    main()
