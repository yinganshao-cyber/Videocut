#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
poster-9x16 海报生成器（工具单一真源：tool/）
--------------------------------
把指定模板复制为一张可发布的海报页，输出到 tool/output/。

运行时依赖（html-to-image.js / poster-bridge.js / studio-toolbar.js /
vendor/ffmpeg/*）不再随每张海报复制，而是由本地服务从 /app 统一提供
（serve.py 把 tool/app 暴露为 /app），因此海报页改用根路径引用
（/app/html-to-image.js、/app/poster-bridge.js、/app/vendor/ffmpeg/worker.js），
彻底消除“每次生成都复制 32MB wasm”的冗余，也避免工具壳与产物混放。

海报页本身是「纯视觉」：只保留 9:16 画布、render() 与 window.__poster 桥，
不再内联任何工具栏。调整/导出工具栏由海报工具外壳 poster-studio.html 通过
iframe.contentWindow.__poster 统一提供（studio-toolbar.js）。

模板选择规则（套件命名，详见 SKILL.md 与 templates/视频背景配色指南.md）：
- 命名 = `template_{套件}_{件}`：套件 01–05 = 金 / 蓝 / 翡翠 / 绯红 / 极简；件 01–04 = view / data / compare / notice。
- 默认 = `template_01_01`（套件01 鎏金 · 观点叙述 view）。用户未指定时一律用默认。
- 若指令明确指定模板（如"用 template_02_03" = 蓝色套件 · 方案对比），通过
  `--template template_01_01|template_02_03|...` 指定。

用法:
  python build_poster.py --name <文件名> --content <POSTER配置.json> [--bg <背景图>] [--template ...] [--out-dir <目录>]
"""
import argparse
import base64
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
TEMPLATES_DIR = os.path.join(SCRIPT_DIR, "templates")
DEFAULT_TEMPLATE = "template_01_01"
DEFAULT_OUT_DIR = os.path.join(SCRIPT_DIR, "output")

_MIME = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
         "webp": "image/webp", "gif": "image/gif"}


def list_templates():
    return sorted(f for f in os.listdir(TEMPLATES_DIR)
                  if re.match(r"template_\d+_\d+\.html$", f))


def resolve_template(name):
    """把 --template 参数解析为 templates/ 下的模板文件名；找不到则报错并列出可用模板。"""
    if name.lower().endswith(".html"):
        cand = name
    else:
        cand = name + ".html"
    path = os.path.join(TEMPLATES_DIR, cand)
    if os.path.exists(path):
        return path
    avail = ", ".join(list_templates()) or "(无)"
    raise SystemExit(
        "未找到模板 '%s'（解析为 %s）。\n可用模板: %s" % (name, cand, avail))


def embed_bg(path):
    ext = os.path.splitext(path)[1].lower().lstrip(".")
    mime = _MIME.get(ext, "image/png")
    with open(path, "rb") as fh:
        raw = fh.read()
    return "data:%s;base64,%s" % (mime, base64.b64encode(raw).decode("ascii"))


def build(name, content, bg, template_path, out_dir):
    os.makedirs(out_dir, exist_ok=True)
    with open(template_path, encoding="utf-8") as fh:
        html = fh.read()

    if bg:
        content["bgImage"] = embed_bg(bg)

    # POSTER 是整体替换：JSON 未带宽高时必须补默认值，
    # 否则页面 fitPoster() 会算出 scale(NaN)，海报不随窗口缩放。
    content.setdefault("width", 684)
    content.setdefault("height", 1216)

    poster_json = json.dumps(content, ensure_ascii=False, indent=2)
    pat = re.compile(r"const POSTER = \{[\s\S]*?\n  \};")
    m = pat.search(html)
    if not m:
        raise SystemExit("未找到模板 %s 中的 const POSTER = {...} 配置块" %
                         os.path.basename(template_path))
    # 用切片替换，绝不用 re.sub：re.sub 会把 poster_json 里的 "\n"（反斜杠+n）
    # 解释成真实换行，导致 JSON 字符串在 JS 里变成非法换行 → 语法错误 →
    # render() 不执行 → 海报内容层空白。切片注入不处理任何转义，最稳妥。
    new_block = "const POSTER = " + poster_json + ";"
    html2 = html[:m.start()] + new_block + html[m.end():]

    # 用输出文件名作为 <title>，让海报工具历史记录可读（模板默认是占位 "poster"）
    base = name[:-5] if name.lower().endswith(".html") else name
    html2 = re.sub(r"<title>.*?</title>", "<title>%s</title>" % base, html2, count=1)

    out_name = name if name.lower().endswith(".html") else name + ".html"
    out_path = os.path.join(out_dir, out_name)
    with open(out_path, "w", encoding="utf-8") as fh:
        fh.write(html2)

    # 运行时依赖统一由 serve.py 从 /app 提供，此处无需复制。
    return out_path


def main():
    ap = argparse.ArgumentParser(description="poster-9x16 海报生成器")
    ap.add_argument("--name", required=True, help="输出文件名，如 my_poster（自动补 .html）")
    ap.add_argument("--content", required=True, help="POSTER 配置 JSON 文件路径")
    ap.add_argument("--bg", help="背景图路径（可选，内嵌为 dataURL）")
    ap.add_argument("--template", default=DEFAULT_TEMPLATE,
                   help="模板名(套件_件)，默认 %s（如 template_01_01 / template_02_03 / template_05_04）" % DEFAULT_TEMPLATE)
    ap.add_argument("--out-dir", default=DEFAULT_OUT_DIR,
                   help="输出目录，默认 tool/output")
    args = ap.parse_args()

    template_path = resolve_template(args.template)
    print("使用模板: %s" % os.path.basename(template_path))

    with open(args.content, encoding="utf-8") as fh:
        content = json.load(fh)

    out = build(args.name, content, args.bg, template_path, args.out_dir)
    print("生成成功: %s" % out)
    print("运行时依赖由本地服务 /app 统一提供（无需复制）。")


if __name__ == "__main__":
    main()
