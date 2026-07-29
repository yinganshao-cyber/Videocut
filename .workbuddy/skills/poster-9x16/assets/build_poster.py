#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
poster-9x16 海报生成器（技能内置）
--------------------------------
把指定模板复制为一张可发布的海报页，输出到 D:/Videocut/generated-pages/，
并自动把运行时依赖（html-to-image.js + poster-bridge.js + studio-toolbar.js +
vendor/ffmpeg/*）复制到该目录，保证页面无论放在哪台机器、通过本地服务器打开都能合成 MP4（完全离线）。

海报页本身是「纯视觉」：只保留 9:16 画布、render() 与 window.__poster 桥，
不再内联任何工具栏。调整/导出工具栏由海报工具外壳 poster-studio.html 通过
iframe.contentWindow.__poster 统一提供（studio-toolbar.js）。

模板选择规则（见 SKILL.md）：
- 默认 = `template1`（鎏金社论版式）。用户未指定模板时一律用 template1。
- 若指令中明确指定模板（如“用 template2”“参考 template3”“template4 绿黑”），通过
  `--template template1|template2|template3|template4|template5` 指定，脚本会加载对应模板（结构化玻璃卡版式）。
- 本技能不再支持自由风格（原 template-free 已移除），所有海报均基于
  template1/2/3/4/5 的结构化版式。

用法:
  python build_poster.py --name <文件名> --content <POSTER配置.json> [--bg <背景图>] [--template template1|template2|template3|template4|template5] [--out-dir <目录>]

说明:
- content JSON 即页面里的 POSTER 对象。template1/2/3/4/5 下用 `customHtml`（内容层 HTML）+
  `customCss`（页面级样式）承载设计；也可带 bgImage（dataURL）内嵌背景。
- 指定模板（template1/2/3/4/5）下 customHtml/customCss 同样可用，版式与组件由模板决定。
- 若提供 --bg，会把该图以 dataURL 内嵌，离线导出 PNG 不跨域污染。
- 若 JSON 含 bgImage（dataURL）则直接使用；两者都给时 --bg 优先。
- 运行时依赖只复制一次（已存在且大小一致则跳过，避免重复拷贝 32MB wasm）。
"""
import argparse
import base64
import json
import os
import re
import shutil
import sys

SKILL_ASSETS = os.path.dirname(os.path.abspath(__file__))
DEFAULT_TEMPLATE = "template1"
DEFAULT_OUT_DIR = r"D:\Videocut\generated-pages"

# 运行时依赖：与页面用相对路径引用保持一致
# （./html-to-image.js、./poster-bridge.js 由每份海报引用；./studio-toolbar.js 由外壳引用；vendor/ffmpeg 供 MP4）
RUNTIME_FILES = ["html-to-image.js", "poster-bridge.js", "studio-toolbar.js", "poster-studio.html",
                 r"vendor\ffmpeg\worker.js",
                 r"vendor\ffmpeg\ffmpeg-core.js", r"vendor\ffmpeg\ffmpeg-core.wasm"]

_MIME = {"png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg",
         "webp": "image/webp", "gif": "image/gif"}


def list_templates():
    return sorted(f for f in os.listdir(SKILL_ASSETS)
                  if re.match(r"template\d+\.html$", f))


def resolve_template(name):
    """把 --template 参数解析为 assets 下的模板文件名；找不到则报错并列出可用模板。"""
    if name.lower().endswith(".html"):
        cand = name
    else:
        cand = name + ".html"
    path = os.path.join(SKILL_ASSETS, cand)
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


def copy_runtime(out_dir):
    """把运行时依赖复制到 out_dir（已存在且大小一致则跳过）。"""
    for rel in RUNTIME_FILES:
        src = os.path.join(SKILL_ASSETS, rel)
        dst = os.path.join(out_dir, rel)
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if not os.path.exists(src):
            print("  [跳过] 源缺失: %s" % rel, file=sys.stderr)
            continue
        if os.path.exists(dst) and os.path.getsize(dst) == os.path.getsize(src):
            continue
        shutil.copy2(src, dst)
        print("  [复制] %s -> %s" % (rel, dst))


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

    copy_runtime(out_dir)
    return out_path


def main():
    ap = argparse.ArgumentParser(description="poster-9x16 海报生成器")
    ap.add_argument("--name", required=True, help="输出文件名，如 my_poster（自动补 .html）")
    ap.add_argument("--content", required=True, help="POSTER 配置 JSON 文件路径")
    ap.add_argument("--bg", help="背景图路径（可选，内嵌为 dataURL）")
    ap.add_argument("--template", default=DEFAULT_TEMPLATE,
                   help="模板名，默认 %s（可选 template1/template2/template3/template4/template5）" % DEFAULT_TEMPLATE)
    ap.add_argument("--out-dir", default=DEFAULT_OUT_DIR,
                   help="输出目录，默认 D:\\Videocut\\generated-pages")
    args = ap.parse_args()

    template_path = resolve_template(args.template)
    print("使用模板: %s" % os.path.basename(template_path))

    with open(args.content, encoding="utf-8") as fh:
        content = json.load(fh)

    out = build(args.name, content, args.bg, template_path, args.out_dir)
    print("生成成功: %s" % out)
    print("运行时依赖已确保位于: %s" % os.path.join(args.out_dir, "vendor", "ffmpeg"))


if __name__ == "__main__":
    main()
