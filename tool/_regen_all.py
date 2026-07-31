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
    if "tpl-mecha" in html:
        return os.path.join(ASSETS, "templates", "template2.html")
    if "tpl-coast" in html:
        return os.path.join(ASSETS, "templates", "template3.html")
    if "tpl-green" in html:
        return os.path.join(ASSETS, "templates", "template4.html")
    if "tpl-neon" in html:
        return os.path.join(ASSETS, "templates", "template5.html")
    return os.path.join(ASSETS, "templates", "template1.html")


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
