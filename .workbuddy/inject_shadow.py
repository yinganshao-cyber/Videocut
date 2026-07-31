#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
为 generated-pages 下所有"内容模板"（含 .pz-glass 的 html，排除 poster-studio.html）
的 <style> 顶部注入一条通用文字阴影规则：
  - .poster :where(*)  -> 默认给所有文字加阴影（玻璃框外的字在复杂背景上更清晰）
  - .pz-glass :where(*) -> 玻璃框内的字关掉阴影（玻璃面板自带对比度）
用 :where() 让规则优先级为 0，从而：
  1) 不覆盖模板已有的精细阴影（如 .pz-h1 的霓虹光晕，靠源码顺序后定义取胜）
  2) 不在玻璃框内残留阴影
幂等：已注入则跳过。
"""
import os, re

TARGET_DIR = r"D:\Videocut\generated-pages"
EXCLUDE = {"poster-studio.html"}

SNIPPET = (
    "  /* === 文字可读性阴影（工具自动注入）：玻璃框外的文字统一加阴影，确保在复杂背景上清晰 === */\n"
    "  .poster :where(*){ text-shadow:0 1px 4px rgba(0,0,0,.80), 0 0 2px rgba(0,0,0,.55); }\n"
    "  .pz-glass :where(*){ text-shadow:none; }\n"
)
MARKER = "文字可读性阴影（工具自动注入）"

def process(path):
    with open(path, "r", encoding="utf-8") as f:
        src = f.read()
    if MARKER in src:
        return "skip"
    # 找到第一个 <style> 行，在其后插入
    m = re.search(r"<style[^>]*>", src)
    if not m:
        return "no-style"
    # 仅对含 .pz-glass 的模板生效（内容模板）
    if ".pz-glass" not in src:
        return "no-glass"
    insert_at = m.end()
    # 若下一行不是换行，补一个
    new_src = src[:insert_at] + "\n" + SNIPPET + src[insert_at:]
    with open(path, "w", encoding="utf-8") as f:
        f.write(new_src)
    return "injected"

def main():
    files = sorted(f for f in os.listdir(TARGET_DIR) if f.endswith(".html"))
    stats = {"injected": [], "skip": [], "no-glass": [], "no-style": [], "excluded": []}
    for fn in files:
        if fn in EXCLUDE:
            stats["excluded"].append(fn)
            continue
        p = os.path.join(TARGET_DIR, fn)
        r = process(p)
        if r == "injected":
            stats["injected"].append(fn)
        elif r == "skip":
            stats["skip"].append(fn)
        elif r == "no-glass":
            stats["no-glass"].append(fn)
        elif r == "no-style":
            stats["no-style"].append(fn)
    print("注入成功 (%d):" % len(stats["injected"]))
    for x in stats["injected"]:
        print("  +", x)
    print("已含标记跳过 (%d):" % len(stats["skip"]))
    for x in stats["skip"]:
        print("  =", x)
    print("无 .pz-glass (未处理, %d):" % len(stats["no-glass"]))
    for x in stats["no-glass"]:
        print("  -", x)
    print("排除 (%d):" % len(stats["excluded"]))
    for x in stats["excluded"]:
        print("  x", x)

if __name__ == "__main__":
    main()
