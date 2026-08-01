#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
tool/build_all.py — 内容驱动的「一键重生全部海报」。
--------------------------------
把 tool/content/*.json（每个是一份 POSTER 配置 + 可选 `template` 元字段）
用 tool/build_poster.py 重新生成到 tool/output/。

设计目标（见项目架构）：
- 内容即数据：所有海报内容集中在 tool/content/，与生成工具同仓、自带、可随 git 走。
- 模板可扩充：新增套件/件只需在 tool/templates/ 放 template_{套件}_{件}.html，并在内容 JSON 里
  写 "template":"template_01_01" 即可；不写则默认 template_01_01（套件01·鎏金·view）。
- 工具可升级：生成逻辑只在 build_poster.py 一处，升级工具不影响内容。
- 可控进化：这条脚本是「内容 -> 产物」的唯一管线，删除任何手写 build_*.py 都安全。

用法：
  python build_all.py            # 重建 tool/content 下全部海报
  python build_all.py --name x   # 只重建某一个（x 不带 .json / .html）
"""
import argparse
import json
import os
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, SCRIPT_DIR)
import build_poster as bp  # noqa: E402

CONTENT_DIR = os.path.join(SCRIPT_DIR, "content")
OUT_DIR = os.path.join(SCRIPT_DIR, "output")
DEFAULT_TEMPLATE = "template_01_01"
EXCLUDE = {"poster-titles.json"}  # 工具侧车文件，不是内容


def build_one(fname):
    """返回一个 (status, msg)。status: ok / skip / err。"""
    path = os.path.join(CONTENT_DIR, fname)
    with open(path, encoding="utf-8") as fh:
        cfg = json.load(fh)
    # 'template' 是管线元字段，不是 POSTER 内容，注入前弹出。
    tpl_name = cfg.pop("template", DEFAULT_TEMPLATE)
    try:
        tpl_path = bp.resolve_template(tpl_name)
    except SystemExit as e:
        return "skip", "模板解析失败: %s" % e
    name = fname[:-5]  # 去 .json
    try:
        bp.build(name, cfg, None, tpl_path, OUT_DIR)
    except SystemExit as e:
        return "err", "生成失败: %s" % e
    return "ok", "模板 %s" % tpl_name


def main():
    ap = argparse.ArgumentParser(description="内容驱动海报批量重生")
    ap.add_argument("--name", help="只重建指定内容（不带 .json/.html）")
    args = ap.parse_args()

    files = sorted(f for f in os.listdir(CONTENT_DIR)
                   if f.endswith(".json") and f not in EXCLUDE)
    if args.name:
        cand = args.name if args.name.endswith(".json") else args.name + ".json"
        if cand not in files:
            print("未找到内容文件: %s（应在 %s）" % (cand, CONTENT_DIR))
            sys.exit(2)
        files = [cand]

    ok = skip = err = 0
    for f in files:
        status, msg = build_one(f)
        if status == "ok":
            print("  [生成] %-34s %s" % (f, msg)); ok += 1
        elif status == "skip":
            print("  [跳过] %-34s %s" % (f, msg)); skip += 1
        else:
            print("  [错误] %-34s %s" % (f, msg)); err += 1
    print("\n完成：成功 %d，跳过 %d，错误 %d。" % (ok, skip, err))
    sys.exit(1 if err else 0)


if __name__ == "__main__":
    main()
