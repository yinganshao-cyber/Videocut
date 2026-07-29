# -*- coding: utf-8 -*-
"""组装「为什么要做场外期权」海报（1号模板 / 鎏金社论）"""
import json, subprocess, os, sys

PY = r"C:\Users\yinga\.workbuddy\binaries\python\versions\3.13.12\python.exe"
BUILD = r"D:\Videocut\.workbuddy\skills\poster-9x16\assets\build_poster.py"

POSTER = {
    "width": 684,
    "height": 1216,
    "accent": "",
    "bgImage": "",
    "title1": "为什么做",
    "title2": "场外期权",
    "subtitle": "全球场外衍生品「超 600 万亿」美元，量身定制正当时",
    "kicker": "OTC OPTIONS · 场外期权科普",
    # 核心例子（保护性看跌期权对冲）
    "upPct": "标的跌 18%",
    "upAmt": "赔付 180 万",
    "upNote": "对冲净赚 148 万",
    "downPct": "标的涨 18%",
    "downAmt": "最多亏 32 万",
    "downNote": "仅为权利金",
    "lock": "花「32 万」权利金，给「1000 万」市值上一份“下跌保险”",
    # 三点逻辑：为什么选场外
    "points": [
        "标的自由：个股 / 指数 / 商品 / 外汇任选，不受交易所「9 个」标准到期月限制",
        "期限自由：持有「3 个月」就做「3 个月」合约，不必硬凑标准档期",
        "结构自由：价差 / 二元 / 雪球随心搭，风险收益曲线自己画"
    ],
    "quote": "场内期权给你菜单，场外期权给你厨房。",
    "risk": "场外期权为非标准化合约，存在对手方信用与流动性风险，且仅向合格投资者开放。本文仅作工具科普，不构成任何投资建议。"
}

content_path = r"D:\Videocut\poster-contents\poster_otc_why.json"
with open(content_path, "w", encoding="utf-8") as f:
    json.dump(POSTER, f, ensure_ascii=False, indent=2)

cmd = [PY, BUILD, "--name", "poster_otc_why", "--content", content_path,
       "--template", "template1", "--out-dir", r"D:\Videocut\generated-pages"]
print(">>>", " ".join(cmd))
r = subprocess.run(cmd)
sys.exit(r.returncode)
