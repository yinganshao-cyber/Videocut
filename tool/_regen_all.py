#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
一次性脚本：把 tool/output 下所有「海报页」用当前模板重新生成，
从而剥离它们内联的旧工具栏 / 内联 ffmpeg worker，统一改为「纯视觉 + 能力桥」。

做法：从每个已生成页面里提取 const POSTER = {...} 的 JSON 字面量，
按页面实际模板（gold/mecha/coast/green/neon）重新注入到当前模板中。
（build_poster.build 用切片注入，绝不碰 re.sub，安全。）

注意：日常重建请优先用 build_all.py（内容驱动，读 tool/content/*.json）。
本脚本只在「已有产物需要按新模板重注」时按需使用。
"""
import json
import os
import re
import sys

ASSETS = os.path.dirname(os.path.abspath(__file__))
GEN = os.path.join(ASSETS, "output")
sys.path.insert(0, ASSETS)
import build_poster as bp


def extract_poster(html):
    i = html.find("const POSTER =")
    if i < 0:
        return None
    j = html.find("{", i)
    depth = 0
    k = j
    while k < len(html):
        c = html[k]
        if c == "{":
            depth += 1
        elif c == "}":
            depth -= 1
            if depth == 0:
                break
        k += 1
    # html[j:k+1] 是 JSON 对象字面量
    return html[j:k + 1]


def detect_template(html):
    # 新套件命名：template_{套件}_{件}；套件=皮肤(01金/02蓝/03翡翠/04绯红/05极简)
    # 旧产物按皮肤类名归到对应套件的 view 件(01)。
    if "tpl-blue" in html:
        return os.path.join(ASSETS, "templates", "template_02_01.html")
    if "tpl-emerald" in html:
        return os.path.join(ASSETS, "templates", "template_03_01.html")
    if "tpl-crimson" in html:
        return os.path.join(ASSETS, "templates", "template_04_01.html")
    if "tpl-minimal" in html:
        return os.path.join(ASSETS, "templates", "template_05_01.html")
    return os.path.join(ASSETS, "templates", "template_01_01.html")


def main():
    files = [f for f in os.listdir(GEN)
             if f.lower().endswith(".html")
             and f not in {"poster-studio.html", "index.html"}
             and not f.startswith(("template", "serve"))]
    files.sort()
    ok, skip = 0, 0
    for f in files:
        path = os.path.join(GEN, f)
        with open(path, encoding="utf-8") as fh:
            html = fh.read()
        raw = extract_poster(html)
        if not raw:
            print("  [跳过] 未找到 POSTER: %s" % f)
            skip += 1
            continue
        try:
            cfg = json.loads(raw)
        except Exception as e:
            print("  [跳过] POSTER 解析失败 %s: %s" % (f, e))
            skip += 1
            continue
        tpl = detect_template(html)
        name = f[:-5] if f.lower().endswith(".html") else f
        out = bp.build(name, cfg, None, tpl, GEN)
        print("  [重生] %s  (模板 %s)" % (f, os.path.basename(tpl)))
        ok += 1
    print("\n完成：成功 %d，跳过 %d。运行时依赖已随 build 补齐。" % (ok, skip))


if __name__ == "__main__":
    main()
