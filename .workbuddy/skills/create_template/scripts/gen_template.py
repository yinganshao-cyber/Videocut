#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
create_template · 海报模板生成器
================================
生成严格符合「Videocut 海报工具」契约的模板文件：

  - 命名 template_{suite}_{type}.html（suite / type 均为两位数字）
  - 头部 :root 变量 + 全套 .pz-* 组件 CSS + 入场/周期动效（与现有套件逐字一致）
  - 背景层 DOM（#bgImage / #bgVideos / .pz-ovl / .pz-grain / .pz-frame / .pz-shine / .pz-deco）
  - window.__poster 桥（el / bgImageEl / bgVideosEl / getConfig / setConfig / render）
  - 字体缩放(--font-scale) / 背景缩放(--bg-zoom) / 玻璃框(--panel-*) 全部由 CSS 变量驱动
    => 工具「调参」（工具栏滑块 + bake_defaults.py 烘焙）对生成的模板同样生效
  - 末尾以绝对路径引用 /app/html-to-image.js 与 /app/poster-bridge.js
  - const POSTER = {...} 以 "  };" 收尾 => build_poster.py 可精确整体替换

两种模式：
  suite   生成整套件 4 元素（view / data / compare / notice），由调色板换肤
  element 在指定套件（或新套件）生成单元素；type 01–04 用内置版式，05+ 需 --render 自定义片段

用法示例：
  # 1) 由调色板 JSON 生成一整套件（自动编号 07，中文标签「青」）
  python gen_template.py suite --skin teal --label 青 \
      --palette example_palette.teal.json --out-dir ../../tool/templates

  # 2) 由已有套件换肤生成新套件（复用其组件 CSS / JS，仅换 .tpl-* 皮肤块）
  python gen_template.py suite --skin ocean --label 深海 \
      --palette palette.ocean.css --ref 01 --out-dir ../../tool/templates

  # 3) 在 01 套件新增一个「时间轴」元素（type 05），render 由片段文件提供
  python gen_template.py element --suite 01 --type 05 --type-label 时间轴 \
      --render my_timeline_render.js --out-dir ../../tool/templates
"""
import argparse
import json
import os
import re
import sys

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))


# ============================================================
# 稳定片段（与现有模板逐字一致，不随套件变化）
# ============================================================
HEAD = """<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="UTF-8" />
<meta name="viewport" content="width=device-width, initial-scale=1.0" />
<title>9:16 动态海报</title>
<link rel="preconnect" href="https://fonts.googleapis.com" />
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin />
<link href="https://fonts.googleapis.com/css2?family=Noto+Serif+SC:wght@500;700;900&family=Noto+Sans+SC:wght@300;400;500;700;900&family=ZCOOL+XiaoWei&family=Chakra+Petch:wght@400;600;700&display=swap" rel="stylesheet" />
"""

# 电影大片片头/片尾专用字体（Latin 显示字体 + 中文回退 Noto Serif SC）
CINEMA_FONT_LINK = """<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Cinzel:wght@400;500;600;700;800;900&family=Cormorant+Garamond:ital,wght@0,400;0,500;0,600;1,400;1,500&family=EB+Garamond:ital,wght@0,400;0,500;1,400&family=Playfair+Display:ital,wght@0,400;0,700;0,900;1,400;1,700&display=swap" rel="stylesheet" />
"""

POSTER_DOM = """<div class="poster" id="poster">
  <div id="bgImage"></div>
  <div id="bgVideos"></div>
  <div class="pz-ovl"></div>
  <div class="pz-grain"></div>
  <div class="pz-frame"></div>
  <div class="pz-shine"></div>
  <div class="pz-deco pz-deco-dot"></div>
</div>"""

FIT_BRIDGE = """function fitPoster() {
  var s = Math.min(window.innerWidth / (POSTER.width || 684), window.innerHeight / (POSTER.height || 1216));
  poster.style.transformOrigin = 'center center';
  poster.style.transform = 'scale(' + s + ')';
}
window.addEventListener('resize', fitPoster);
window.__poster = {
  el: poster, bgImageEl: bgImageEl, bgVideosEl: bgVideosEl,
  getConfig: function () { return POSTER; },
  setConfig: function (p) { Object.assign(POSTER, p); },
  render: render
};
fitPoster();
render();"""

FOOTER = """<script src="/app/html-to-image.js?v=2"></script>
<script src="/app/poster-bridge.js?v=2"></script>
</body>
</html>"""


# ============================================================
# 内置 4 元素版式（取自套件 01 gold，逐字复用其 render + POSTER；
# 仅套件由 var tpl 控制，配色由 .tpl-* 皮肤块控制，故跨套件通用）
# ============================================================
VIEW = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "OPTIONS · 个股场外期权科普",
  "title1": "什么是个股",
  "title2": "场外期权？",
  "subtitle": "买方视角 · 一张图看懂",
  "lead": "场外期权（OTC Option）是券商与合格投资者一对一达成的定制化合约——你不买股票，而是买一份「未来以约定价格买卖某只股票」的权利。",
  "points": [
    "权利而非义务：付权利金，获得买入 / 卖出选择权",
    "损失封顶：最大亏损 = 已付权利金，不会穿仓",
    "杠杆灵活：用少量权利金撬动大额市值上涨",
    "标的定制：可针对单只个股设计专属合约条款"
  ],
  "quote": "花小钱买一个「选择权」，最坏也只是损失权利金。",
  "risk": "场外期权仅面向合格投资者，合约由券商定制。本文为工具逻辑科普，不构成投资建议。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var pts = (f.points || []).map(function (t, i) {
    return '<div class="pz-pt"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(t) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-lead"><div class="pz-seclabel">核心定义</div><p class="pz-lead-t">' + esc(f.lead || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">要点速览</div>' + pts + '</section>' +
    '<section class="pz-glass pz-quote"><p>' + esc(f.quote || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

DATA = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "HONG KONG · 身份规划数据",
  "title1": "香港身份",
  "title2": "到底有哪些优势",
  "subtitle": "7 项核心权益 · 数据透视",
  "kpis": [
    { "k": "利得税率", "v": "15%", "warn": false },
    { "k": "进口关税", "v": "0", "warn": false },
    { "k": "免签国家", "v": "171", "warn": false },
    { "k": "QS 前 100", "v": "5 所", "warn": false }
  ],
  "bars": [
    { "lab": "税务自由度", "val": 92, "max": 100, "down": false },
    { "lab": "资产流动性", "val": 88, "max": 100, "down": false },
    { "lab": "教育通道", "val": 80, "max": 100, "down": false },
    { "lab": "医疗可及", "val": 76, "max": 100, "down": false }
  ],
  "insight": "低税率 + 自由港 + 国际护照，使香港身份成为全球资产配置与子女教育的高杠杆跳板。",
  "risk": "身份规划涉及法律与税务合规，本文数据仅作科普参考，请以官方政策为准。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var kpis = (f.kpis || []).map(function (k) {
    return '<div class="pz-kpi card' + (k.warn ? ' warn' : '') + '"><div class="k">' + esc(k.k) + '</div><div class="v">' + esc(k.v) + '</div></div>';
  }).join('');
  var bars = (f.bars || []).map(function (b) {
    var pct = Math.max(4, Math.min(100, Math.round((b.val / b.max) * 100)));
    return '<div class="pz-bar' + (b.down ? ' down' : '') + '"><div class="lab">' + esc(b.lab) + '</div><div class="track"><div class="fill" style="width:' + pct + '%">' + esc(String(b.val)) + (b.suffix || '') + '</div></div></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-kpi">' + kpis + '</section>' +
    '<section class="pz-glass pz-bars"><div class="pz-seclabel">数据透视</div>' + bars + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">洞察</div><p>' + esc(f.insight || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

COMPARE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "COMPARE · 三种工具差异",
  "title1": "个股场外期权",
  "title2": "股票 / 期货 差异",
  "subtitle": "杠杆 · 风险 · 策略 三维度",
  "cols": [
    { "name": "个股场外期权", "tag": "灵活 · 封顶" },
    { "name": "股票", "tag": "持有 · 分红" },
    { "name": "期货", "tag": "高杠杆 · 双向" }
  ],
  "rows": [
    { "dim": "最大亏损", "a": "权利金", "b": "本金", "c": "可穿仓", "better": "a" },
    { "dim": "资金占用", "a": "低", "b": "高", "c": "中", "better": "a" },
    { "dim": "杠杆倍数", "a": "高", "b": "无", "c": "极高", "better": "a" },
    { "dim": "到期约束", "a": "有", "b": "无", "c": "有", "better": "b" },
    { "dim": "策略空间", "a": "丰富", "b": "单一", "c": "中等", "better": "a" }
  ],
  "note": "三者非替代关系：期权适合「小本金博大波动」，股票适合长期持有，期货适合方向 + 杠杆交易。",
  "risk": "不同工具风险收益结构差异显著，请按自身风险承受能力选择，本文不构成投资建议。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var cols = f.cols || [];
  var chead = '<div class="chead"><div class="ch dim">维度</div>' +
    cols.map(function (c) { return '<div class="ch">' + esc(c.name) + '</div>'; }).join('') + '</div>';
  function cell(val, key, best) { return '<div class="cell' + (best === key ? ' best' : '') + '">' + esc(val) + '</div>'; }
  var rows = (f.rows || []).map(function (r) {
    return '<div class="crow"><div class="cdim">' + esc(r.dim) + '</div>' +
      cell(r.a, 'a', r.better) + cell(r.b, 'b', r.better) + cell(r.c, 'c', r.better) + '</div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-cmp3">' + chead + rows + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">小结</div><p>' + esc(f.note || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

NOTICE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "ZHENGXING · 开业礼遇",
  "title1": "正兴投资",
  "title2": "7/31 香港启航",
  "subtitle": "个股场外期权业务 · 限时福利",
  "notice": "经香港证监会核准，正兴投资（香港）将于 2026/7/31 正式开启个股场外期权经纪业务。开业首月推出以下专属礼遇——",
  "benefits": [
    "新开户即赠 5 万港元期权权利金体验额度",
    "首笔交易佣金全免，并享 0 保证金试用通道",
    "老客户推荐好友开户，双方各得 1 万港元券",
    "开业周每日前 20 名预约，专享 1v1 策略顾问"
  ],
  "cta": "活动时间：2026/7/31 – 2026/8/31 · 名额有限，先到先得",
  "risk": "活动最终解释权归正兴投资（香港）所有。期权交易有风险，入市需谨慎，本文为案例模板。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var benefits = (f.benefits || []).map(function (b, i) {
    return '<div class="pz-pt"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(b) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-notice"><p>' + esc(f.notice || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">开业礼遇</div>' + benefits + '</section>' +
    '<section class="pz-glass pz-cta"><div class="pz-cta-t">' + esc(f.cta || '') + '</div></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

ELEMENTS = {"view": VIEW, "data": DATA, "compare": COMPARE, "notice": NOTICE}
TYPE_TO_ELEM = {"01": "view", "02": "data", "03": "compare", "04": "notice"}
ELEM_TO_TYPE = {"view": "01", "data": "02", "compare": "03", "notice": "04"}


# ============================================================
# 游戏大作设计（design=game）—— 全面重排版式 + 硬核 HUD 视觉
# 复用 .pz-* 组件类名（保证 customHtml 跨件混排仍生效），但整体视觉/构图重写：
#   HUD 角标框、扫描线/网格、斜切硬边玻璃卡、故障辉光标题、菱形数据卡、VS 对阵、任务奖励 chip
# ============================================================
GAME_CSS = r'''  :root{
    --font-scale:1;
    --panel-color:6,12,22; --panel-alpha:.5; --panel-blur:14px;
    --panel:rgba(var(--panel-color), var(--panel-alpha));
    --bg-zoom:1.06;
    --grade-stop-0:rgba(6,10,20,.30); --grade-stop-26:rgba(4,8,16,.10);
    --grade-stop-72:rgba(2,4,10,.52); --grade-stop-100:rgba(0,1,4,.94);
    --grade-grain:.06;
    --frame-line:rgba(0,229,255,.5); --frame-glow:rgba(0,229,255,.4); --shine:rgba(0,229,255,.5);
    --serif:"Noto Serif SC",serif; --sans:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;
    --accent:#00E5FF; --accent-ink:#7DF9FF; --up:#00E5FF; --down:#FF2D78; --risk:#FF2D78;
    --title:#ffffff; --title-stroke:2px rgba(2,6,14,.85); --title-shadow:0 0 26px rgba(0,229,255,.42);
    --panel-border:rgba(0,229,255,.4); --panel-radius:4px;
    --ink:#e9f7ff; --muted:rgba(190,225,240,.82); --muted-2:rgba(150,185,205,.6);
    --font-display:'Noto Sans SC','Chakra Petch',sans-serif; --font-body:var(--sans);
  }
  *{box-sizing:border-box;margin:0;padding:0;}
  html,body{height:100%;overflow:hidden;background:#05070b;font-family:var(--sans);
    display:flex;align-items:center;justify-content:center;-webkit-font-smoothing:antialiased;}
  .poster{position:relative;width:684px;height:1216px;overflow:hidden;
    background:#0b0f16 center/cover no-repeat;box-shadow:0 24px 70px rgba(0,0,0,.6);}
  #bgImage{position:absolute;inset:0;z-index:0;background-size:cover;background-position:center;display:none;
    transform:scale(var(--bg-zoom));transform-origin:center;}
  #bgVideos{position:absolute;inset:0;z-index:0;display:none;}
  #bgVideos video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;
    transition:opacity 1s ease;background:#000;transform:scale(var(--bg-zoom));transform-origin:center;}

  /* 电影感暗角 + 网格 + 扫描线 */
  .pz-ovl{position:absolute;inset:0;z-index:1;pointer-events:none;
    background:
      radial-gradient(130% 90% at 50% 28%, transparent 38%, rgba(0,0,0,.55) 100%),
      linear-gradient(180deg,var(--grade-stop-0) 0%,var(--grade-stop-26) 26%,var(--grade-stop-72) 72%,var(--grade-stop-100) 100%);}
  .pz-ovl::before{content:"";position:absolute;inset:0;opacity:.16;
    background-image:linear-gradient(rgba(0,229,255,.12) 1px,transparent 1px),linear-gradient(90deg,rgba(0,229,255,.12) 1px,transparent 1px);
    background-size:46px 46px;-webkit-mask-image:linear-gradient(180deg,transparent,#000 30%,#000 70%,transparent);
    mask-image:linear-gradient(180deg,transparent,#000 30%,#000 70%,transparent);}
  .pz-ovl::after{content:"";position:absolute;inset:0;opacity:.5;
    background:repeating-linear-gradient(0deg,rgba(0,0,0,0) 0px,rgba(0,0,0,0) 2px,rgba(0,0,0,.20) 3px,rgba(0,0,0,0) 4px);
    animation:pz-scan 7s linear infinite;}
  .pz-grain{position:absolute;inset:0;z-index:1;pointer-events:none;opacity:var(--grade-grain);
    background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    animation:pz-drift 7s linear infinite;}

  /* HUD 角标框（仅四角，不要整圈描边） */
  .pz-frame{position:absolute;inset:18px;z-index:1;pointer-events:none;border:none;border-radius:0;animation:pz-glow 4s ease-in-out infinite;}
  .pz-frame::before,.pz-frame::after{content:"";position:absolute;width:26px;height:26px;border:2px solid var(--accent);box-shadow:0 0 10px var(--accent);}
  .pz-frame::before{top:-1px;left:-1px;border-right:none;border-bottom:none;}
  .pz-frame::after{bottom:-1px;right:-1px;border-left:none;border-top:none;}
  .pz-shine{position:absolute;top:0;left:0;width:42%;height:100%;z-index:1;pointer-events:none;
    background:linear-gradient(105deg,transparent 0%,var(--shine) 50%,transparent 100%);
    opacity:0;mix-blend-mode:screen;animation:pz-sweep 5.6s ease-in-out infinite;}
  .pz-deco{position:absolute;z-index:1;pointer-events:none;}
  .pz-deco-dot{top:34px;right:38px;width:9px;height:9px;border-radius:50%;background:var(--accent);
    box-shadow:0 0 14px var(--accent);animation:pz-pulse 3.4s ease-in-out infinite;}

  .pz-content{position:relative;z-index:2;height:100%;padding:52px 38px 40px;
    display:flex;flex-direction:column;gap:16px;overflow:hidden;}

  /* 顶部 HUD 状态条 */
  .g-topbar{display:flex;align-items:center;gap:12px;margin-bottom:2px;}
  .g-badge{font-family:'Chakra Petch',sans-serif;font-weight:700;font-size:calc(15px/1.2*var(--font-scale));
    letter-spacing:2px;color:#05070b;background:linear-gradient(135deg,var(--accent),var(--accent-ink));
    padding:4px 12px;clip-path:polygon(8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%,0 8px);
    box-shadow:0 0 16px rgba(0,229,255,.5);}
  .g-tag{font-family:'Chakra Petch','Noto Sans SC',sans-serif;font-size:calc(13px/1.2*var(--font-scale));
    letter-spacing:4px;color:var(--accent-ink);text-transform:uppercase;opacity:.85;}

  .pz-head{padding:2px 2px 10px;position:relative;}
  .pz-head::after{content:"";position:absolute;left:2px;bottom:-4px;width:84px;height:3px;
    background:linear-gradient(90deg,var(--accent),transparent);box-shadow:0 0 10px var(--accent);}
  .pz-kicker{font-family:'Chakra Petch','Noto Sans SC',sans-serif;font-size:calc(15px/1.2*var(--font-scale));
    letter-spacing:5px;font-weight:600;color:var(--accent);text-transform:uppercase;margin-bottom:12px;
    display:flex;align-items:center;gap:10px;text-shadow:0 0 10px rgba(0,229,255,.5);}
  .pz-kicker::before{content:"";width:30px;height:2px;background:var(--accent);display:inline-block;box-shadow:0 0 8px var(--accent);}
  .pz-h1{font-family:var(--font-display);font-weight:900;font-size:calc(74px/1.2*var(--font-scale));line-height:1.0;
    letter-spacing:1px;text-transform:uppercase;color:var(--title);-webkit-text-stroke:var(--title-stroke);paint-order:stroke fill;
    text-shadow:4px 4px 0 rgba(0,0,0,.55),0 0 28px rgba(0,229,255,.5),-3px -2px 0 rgba(255,45,120,.45);
    margin:0;animation:pz-glitch 5.5s steps(1) infinite;}
  .pz-h1 .row{display:block;}
  .pz-h1 .sub{display:block;margin-top:12px;font-family:var(--font-body);font-weight:300;
    font-size:calc(22px/1.2*var(--font-scale));letter-spacing:5px;color:var(--accent-ink);
    -webkit-text-stroke:0;paint-order:fill;text-shadow:0 0 14px rgba(0,229,255,.4);text-transform:none;}

  /* 玻璃卡（斜切硬边 HUD 面板） */
  .pz-glass{background:var(--panel);border:1px solid var(--panel-border);border-radius:var(--panel-radius);
    backdrop-filter:blur(var(--panel-blur));-webkit-backdrop-filter:blur(var(--panel-blur));
    box-shadow:0 0 0 1px rgba(0,229,255,.06) inset,0 16px 38px rgba(0,0,0,.5),0 0 18px rgba(0,229,255,.10);}
  .g-card{clip-path:polygon(0 10px,10px 0,calc(100% - 10px) 0,100% 10px,100% calc(100% - 10px),calc(100% - 10px) 100%,10px 100%,0 calc(100% - 10px));position:relative;}
  .g-card::before{content:"";position:absolute;top:0;left:0;width:34px;height:3px;background:var(--accent);box-shadow:0 0 10px var(--accent);}
  .pz-seclabel{font-family:'Chakra Petch','Noto Sans SC',sans-serif;font-size:calc(15px/1.2*var(--font-scale));
    letter-spacing:3px;text-transform:uppercase;color:var(--accent);font-weight:600;margin-bottom:12px;
    display:flex;align-items:center;gap:10px;text-shadow:0 0 8px rgba(0,229,255,.4);}
  .pz-seclabel::before{content:"";width:4px;height:16px;background:var(--accent);box-shadow:0 0 8px var(--accent);display:inline-block;}

  /* 观点 */
  .pz-lead{padding:18px 22px;}
  .pz-lead-t{font-size:calc(19px/1.2*var(--font-scale));line-height:1.7;color:var(--ink);font-weight:300;margin:0;letter-spacing:.4px;}
  .pz-points{padding:16px 22px;display:flex;flex-direction:column;}
  .pz-pt{display:flex;gap:14px;align-items:center;padding:10px 0;}
  .pz-pt+.pz-pt{border-top:1px solid rgba(0,229,255,.16);}
  .pz-no{flex:none;width:34px;height:34px;clip-path:polygon(50% 0,100% 25%,100% 75%,50% 100%,0 75%,0 25%);
    background:linear-gradient(135deg,var(--accent),var(--accent-ink));color:#05070b;display:grid;place-items:center;
    font-family:'Chakra Petch',sans-serif;font-weight:700;font-size:calc(17px/1.2*var(--font-scale));}
  .pz-pt p{font-size:calc(20px/1.2*var(--font-scale));color:var(--ink);font-weight:400;letter-spacing:.4px;margin:0;}
  .pz-quote{padding:18px 20px;border-left:3px solid var(--accent);}
  .pz-quote p{font-family:var(--font-display);font-weight:700;font-size:calc(26px/1.2*var(--font-scale));line-height:1.5;
    color:var(--title);letter-spacing:.4px;margin:0;text-shadow:0 0 16px rgba(0,229,255,.3);}
  .pz-risk{padding:12px 16px;}
  .pz-t{font-family:'Chakra Petch',sans-serif;font-size:calc(14px/1.2*var(--font-scale));letter-spacing:2px;
    color:var(--risk);font-weight:700;margin-bottom:5px;text-transform:uppercase;}
  .pz-risk p{font-size:calc(15px/1.2*var(--font-scale));line-height:1.6;color:var(--muted);font-weight:300;margin:0;}
  .pz-risk strong{color:var(--ink);font-weight:700;}

  /* 数据 */
  .pz-kpi{padding:14px 16px;display:grid;grid-template-columns:1fr 1fr;gap:12px;}
  .pz-kpi .card{background:rgba(0,229,255,.06);border:1px solid rgba(0,229,255,.28);border-radius:0;padding:14px;
    text-align:center;position:relative;clip-path:polygon(0 8px,8px 0,100% 0,100% calc(100% - 8px),calc(100% - 8px) 100%,0 100%);}
  .pz-kpi .card .k{font-size:calc(12px/1.2*var(--font-scale));color:var(--muted-2);letter-spacing:1px;text-transform:uppercase;}
  .pz-kpi .card .v{font-family:var(--font-display);font-weight:900;font-size:calc(32px/1.2*var(--font-scale));
    color:var(--accent);margin-top:6px;text-shadow:0 0 18px rgba(0,229,255,.55);}
  .pz-kpi .card.warn{background:rgba(255,45,120,.08);border-color:rgba(255,45,120,.4);}
  .pz-kpi .card.warn .v{color:var(--down);text-shadow:0 0 18px rgba(255,45,120,.5);}
  .pz-bars{padding:14px 18px;display:flex;flex-direction:column;gap:12px;}
  .pz-bar{display:grid;grid-template-columns:96px 1fr;align-items:center;gap:12px;}
  .pz-bar .lab{font-size:calc(15px/1.2*var(--font-scale));color:var(--muted);white-space:nowrap;}
  .pz-bar .track{position:relative;height:26px;background:rgba(0,0,0,.45);border:1px solid rgba(0,229,255,.2);overflow:hidden;}
  .pz-bar .fill{height:100%;background:linear-gradient(90deg,var(--accent),var(--accent-ink));box-shadow:0 0 14px rgba(0,229,255,.55);
    display:flex;align-items:center;justify-content:flex-end;padding-right:10px;color:#05070b;font-weight:700;
    font-size:calc(14px/1.2*var(--font-scale));position:relative;overflow:hidden;}
  .pz-bar .fill::after{content:"";position:absolute;inset:0;background:linear-gradient(90deg,transparent,rgba(255,255,255,.55),transparent);
    transform:translateX(-100%);animation:pz-barshine 2.6s linear infinite;}
  .pz-bar.down .fill{background:linear-gradient(90deg,var(--down),#ff7ab0);box-shadow:0 0 14px rgba(255,45,120,.5);}
  .pz-insight{padding:16px 20px;}
  .pz-insight p{font-size:calc(17px/1.2*var(--font-scale));line-height:1.65;color:var(--muted);font-weight:400;margin:0;}
  .pz-insight p::before{content:"▍";color:var(--accent);margin-right:6px;}

  /* 对比 */
  .pz-cmp3{padding:12px 16px;}
  .pz-cmp3 .chead{display:grid;grid-template-columns:80px 1fr 1fr 1fr;gap:8px;align-items:center;
    padding:0 0 10px;border-bottom:1px solid rgba(0,229,255,.25);margin-bottom:4px;}
  .pz-cmp3 .chead .ch{text-align:center;font-family:'Chakra Petch','Noto Sans SC',sans-serif;
    font-size:calc(15px/1.2*var(--font-scale));font-weight:700;color:var(--accent);letter-spacing:.5px;text-transform:uppercase;}
  .pz-cmp3 .chead .ch.dim{color:var(--muted-2);font-weight:500;letter-spacing:1px;}
  .pz-cmp3 .crow{display:grid;grid-template-columns:80px 1fr 1fr 1fr;gap:8px;align-items:center;padding:9px 0;}
  .pz-cmp3 .crow+.crow{border-top:1px solid rgba(0,229,255,.14);}
  .pz-cmp3 .cdim{font-size:calc(13px/1.2*var(--font-scale));color:var(--muted-2);letter-spacing:1px;}
  .pz-cmp3 .cell{text-align:center;font-size:calc(16px/1.2*var(--font-scale));color:var(--ink);
    padding:6px 4px;line-height:1.3;background:rgba(0,229,255,.04);}
  .pz-cmp3 .cell.best{background:linear-gradient(135deg,var(--accent),var(--accent-ink));color:#05070b;font-weight:700;
    box-shadow:0 0 14px rgba(0,229,255,.4);}

  /* 通知 */
  .pz-notice{padding:16px 20px;}
  .pz-notice p{font-size:calc(18px/1.2*var(--font-scale));line-height:1.7;color:var(--ink);font-weight:300;margin:0;letter-spacing:.4px;}
  .pz-cta{padding:14px 16px;text-align:center;border:1px solid var(--accent);
    box-shadow:0 0 22px rgba(0,229,255,.3),0 0 0 1px var(--accent) inset;animation:pz-ctaglow 4.2s ease-in-out infinite;}
  .pz-cta-t{font-size:calc(17px/1.2*var(--font-scale));line-height:1.6;color:var(--accent-ink);font-weight:700;
    letter-spacing:.5px;text-transform:uppercase;font-family:'Chakra Petch','Noto Sans SC',sans-serif;}

  .pz-num{color:var(--accent);font-weight:700;font-family:var(--font-display);text-shadow:0 0 12px rgba(0,229,255,.5);}

  /* 入场 + 周期动效 */
  @keyframes pz-rise{from{opacity:0;transform:translateY(18px);}to{opacity:1;transform:none;}}
  .pz-content > *{animation:pz-rise .55s cubic-bezier(.2,.7,.2,1) both;}
  .pz-content > *:nth-child(1){animation-delay:.04s;}
  .pz-content > *:nth-child(2){animation-delay:.12s;}
  .pz-content > *:nth-child(3){animation-delay:.20s;}
  .pz-content > *:nth-child(4){animation-delay:.28s;}
  .pz-content > *:nth-child(5){animation-delay:.36s;}
  .pz-content > *:nth-child(n+6){animation-delay:.44s;}
  @keyframes pz-glow{0%,100%{box-shadow:0 0 0 rgba(0,0,0,0);}50%{box-shadow:0 0 26px var(--frame-glow);}}
  @keyframes pz-sweep{0%{transform:translateX(-160%) skewX(-12deg);opacity:0;}10%{opacity:.55;}45%{opacity:.55;}60%{opacity:0;}100%{transform:translateX(260%) skewX(-12deg);opacity:0;}}
  @keyframes pz-pulse{0%,100%{opacity:.45;transform:scale(1);}50%{opacity:1;transform:scale(1.18);}}
  @keyframes pz-breath{0%,100%{opacity:.85;}50%{opacity:1;}}
  @keyframes pz-drift{0%{background-position:0 0;}100%{background-position:0 200px;}}
  @keyframes pz-scan{0%{background-position:0 0;}100%{background-position:0 6px;}}
  @keyframes pz-glitch{0%,92%,100%{transform:translate(0,0);}93%{transform:translate(-2px,1px);}95%{transform:translate(2px,-1px);}97%{transform:translate(-1px,0);}}
  @keyframes pz-barshine{0%{transform:translateX(-100%);}100%{transform:translateX(100%);}}
  @keyframes pz-ctaglow{0%,100%{box-shadow:0 0 0 rgba(0,0,0,0) inset, 0 0 0 rgba(0,0,0,0);}50%{box-shadow:0 0 18px var(--frame-glow), 0 0 0 1px var(--accent) inset;}}
  .pz-nomotion .pz-content > *{animation:none !important;}
  .pz-nomotion *{animation-play-state:paused !important;}'''


GAME_VIEW = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "MISSION · 赛季启幕",
  "title1": "夜幕",
  "title2": "降临",
  "subtitle": "霓虹觉醒 · 全新版本",
  "lead": "当城市陷入数据风暴，幸存者们在霓虹废墟中重建秩序。你，将决定这场战争的走向。",
  "points": [
    "潜入敌阵：利用光学迷彩穿越封锁线",
    "火力压制：脉冲步枪瘫痪敌方护盾",
    "资源回收：拆解废墟换取强化模块",
    "同盟集结：与据点势力缔结临时契约"
  ],
  "quote": "在霓虹熄灭之前，每一次出击都是最后的机会。",
  "risk": "本模板为游戏大作风视觉演示，文案均为虚构设定，与任何真实产品无关。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var pts = (f.points || []).map(function (t, i) {
    return '<div class="pz-pt"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(t) + '</p></div>';
  }).join('');
  content.innerHTML =
    '<div class="g-topbar"><span class="g-badge">NEW</span></div>' +
    headerHTML(f) +
    '<section class="pz-glass g-card pz-lead"><div class="pz-seclabel">情报简报</div><p class="pz-lead-t">' + esc(f.lead || '') + '</p></section>' +
    '<section class="pz-glass g-card pz-points"><div class="pz-seclabel">行动要点</div>' + pts + '</section>' +
    '<section class="pz-glass g-card pz-quote"><p>' + esc(f.quote || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

GAME_DATA = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "STATUS · 战力诊断",
  "title1": "核心",
  "title2": "数值面板",
  "subtitle": "赛季结算 · 数据透视",
  "kpis": [
    { "k": "通关率", "v": "92%", "warn": false },
    { "k": "平均战力", "v": "8471", "warn": false },
    { "k": "阵亡数", "v": "3", "warn": true },
    { "k": "MVP 次数", "v": "17", "warn": false }
  ],
  "bars": [
    { "lab": "输出占比", "val": 88, "max": 100, "down": false },
    { "lab": "生存能力", "val": 74, "max": 100, "down": false },
    { "lab": "团队协作", "val": 91, "max": 100, "down": false },
    { "lab": "资源效率", "val": 62, "max": 100, "down": false }
  ],
  "insight": "高输出与强协作构成你的核心优势，生存能力是下一阶段最值得强化的短板。",
  "risk": "本模板为游戏大作风视觉演示，数值均为虚构设定。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var kpis = (f.kpis || []).map(function (k) {
    return '<div class="pz-kpi card g-stat' + (k.warn ? ' warn' : '') + '"><div class="k">' + esc(k.k) + '</div><div class="v">' + esc(k.v) + '</div></div>';
  }).join('');
  var bars = (f.bars || []).map(function (b) {
    var pct = Math.max(4, Math.min(100, Math.round((b.val / b.max) * 100)));
    return '<div class="pz-bar g-bar' + (b.down ? ' down' : '') + '"><div class="lab">' + esc(b.lab) + '</div><div class="track"><div class="fill" style="width:' + pct + '%">' + esc(String(b.val)) + (b.suffix || '') + '</div></div></div>';
  }).join('');
  content.innerHTML =
    '<div class="g-topbar"><span class="g-badge">DATA</span></div>' +
    headerHTML(f) +
    '<section class="pz-glass g-card pz-kpi">' + kpis + '</section>' +
    '<section class="pz-glass g-card pz-bars"><div class="pz-seclabel">数据透视</div>' + bars + '</section>' +
    '<section class="pz-glass g-card pz-insight"><div class="pz-seclabel">洞察</div><p>' + esc(f.insight || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

GAME_COMPARE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "VERSUS · 阵营对决",
  "title1": "突击型",
  "title2": "防御型",
  "subtitle": "两套 Build 横向评测",
  "cols": [
    { "name": "突击型", "tag": "高爆发 · 脆皮" },
    { "name": "均衡型", "tag": "稳输出 · 容错" },
    { "name": "防御型", "tag": "高坦度 · 慢热" }
  ],
  "rows": [
    { "dim": "单体秒伤", "a": "S", "b": "A", "c": "C", "better": "a" },
    { "dim": "生存能力", "a": "C", "b": "A", "c": "S", "better": "c" },
    { "dim": "清线效率", "a": "A", "b": "A", "c": "B", "better": "a" },
    { "dim": "上手难度", "a": "高", "b": "中", "c": "低", "better": "c" },
    { "dim": "团战价值", "a": "A", "b": "S", "c": "A", "better": "b" }
  ],
  "note": "没有绝对强弱：突击型适合速攻秒杀，防御型适合据点消耗，均衡型是大多数战局的安全解。",
  "risk": "本模板为游戏大作风视觉演示，评级均为虚构设定。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var cols = f.cols || [];
  var chead = '<div class="chead"><div class="ch dim">维度</div>' +
    cols.map(function (c) { return '<div class="ch">' + esc(c.name) + '</div>'; }).join('') + '</div>';
  function cell(val, key, best) { return '<div class="cell' + (best === key ? ' best' : '') + '">' + esc(val) + '</div>'; }
  var rows = (f.rows || []).map(function (r) {
    return '<div class="crow"><div class="cdim">' + esc(r.dim) + '</div>' +
      cell(r.a, 'a', r.better) + cell(r.b, 'b', r.better) + cell(r.c, 'c', r.better) + '</div>';
  }).join('');
  content.innerHTML =
    '<div class="g-topbar"><span class="g-badge">VS</span></div>' +
    headerHTML(f) +
    '<section class="pz-glass g-card pz-cmp3 g-vs">' + chead + rows + '</section>' +
    '<section class="pz-glass g-card pz-insight"><div class="pz-seclabel">小结</div><p>' + esc(f.note || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

GAME_NOTICE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "EVENT · 限定活动",
  "title1": "霓虹",
  "title2": "突围战",
  "subtitle": "赛季庆典 · 限时开启",
  "notice": "赛季庆典「霓虹突围战」现已开启。集结你的小队，在 7 天内攻破三大据点，赢取限定外观与强化核心。",
  "benefits": [
    "通关首据点：限定武器皮肤「棱镜」",
    "全据点征服：传说级强化核心 ×3",
    "排行榜前 100：专属称号「霓虹之主」",
    "组队参与：额外掉落加成 20%"
  ],
  "cta": "活动期限：2026/8/1 – 2026/8/7 · 仅此一轮",
  "risk": "本模板为游戏大作风视觉演示，活动与奖励均为虚构设定。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var benefits = (f.benefits || []).map(function (b, i) {
    return '<div class="pz-pt g-reward"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(b) + '</p></div>';
  }).join('');
  content.innerHTML =
    '<div class="g-topbar"><span class="g-badge">EVENT</span></div>' +
    headerHTML(f) +
    '<section class="pz-glass g-card pz-notice"><p>' + esc(f.notice || '') + '</p></section>' +
    '<section class="pz-glass g-card pz-points"><div class="pz-seclabel">限定奖励</div>' + benefits + '</section>' +
    '<section class="pz-glass g-card pz-cta"><div class="pz-cta-t">' + esc(f.cta || '') + '</div></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

GAME_ELEMENTS = {"view": GAME_VIEW, "data": GAME_DATA, "compare": GAME_COMPARE, "notice": GAME_NOTICE}


# ============================================================
# 电影大片设计（design=cinema）—— 片头/片尾字幕风 + 极具特色的字体
# 复用 .pz-* 组件类名（保证 customHtml 跨件混排仍生效），但整体视觉/构图重写：
#   暖黑底 + 金箔描边、罗马体大写标题(Cinzel)、高对比衬托体(Playfair Display)、
#   衬线斜体正文(Cormorant/EB Garamond)、片尾演职员表风(Bebas Neue 小标 + Cinzel 大名)、
#   居中标题卡 + 菱形/星徽装饰、细金线分割、缓慢胶片式入场
# ============================================================
CINEMA_CSS = r'''  :root{
    --font-scale:1;
    --panel-color:16,13,9; --panel-alpha:.34; --panel-blur:7px;
    --panel:rgba(var(--panel-color), var(--panel-alpha));
    --bg-zoom:1.05;
    --grade-stop-0:rgba(14,11,8,.34); --grade-stop-26:rgba(10,8,6,.12);
    --grade-stop-72:rgba(7,5,4,.50); --grade-stop-100:rgba(2,2,1,.95);
    --grade-grain:.05;
    --frame-line:rgba(216,178,90,.55); --frame-glow:rgba(216,178,90,.30); --shine:rgba(216,178,90,.20);
    --serif:"Noto Serif SC",serif; --sans:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;
    --accent:#D8B25A; --accent-ink:#F1DEAA; --up:#D8B25A; --down:#C97B6A; --risk:#C97B6A;
    --title:#F4ECD8; --title-stroke:0; --title-shadow:0 2px 26px rgba(0,0,0,.62);
    --panel-border:rgba(216,178,90,.45); --panel-radius:2px;
    --ink:#EDE4D2; --muted:rgba(222,210,188,.80); --muted-2:rgba(190,178,156,.62);
    --font-display:'Cinzel','Noto Serif SC',serif;
    --font-body:'EB Garamond','Noto Serif SC',serif;
    --font-elegant:'Playfair Display','Noto Serif SC',serif;
    --font-credit:'Bebas Neue','Noto Sans SC',sans-serif;
  }
  *{box-sizing:border-box;margin:0;padding:0;}
  html,body{height:100%;overflow:hidden;background:#050403;font-family:var(--font-body);
    display:flex;align-items:center;justify-content:center;-webkit-font-smoothing:antialiased;}
  .poster{position:relative;width:684px;height:1216px;overflow:hidden;
    background:#0b0a08 center/cover no-repeat;box-shadow:0 24px 70px rgba(0,0,0,.66);}
  #bgImage{position:absolute;inset:0;z-index:0;background-size:cover;background-position:center;display:none;
    transform:scale(var(--bg-zoom));transform-origin:center;}
  #bgVideos{position:absolute;inset:0;z-index:0;display:none;}
  #bgVideos video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;
    transition:opacity 1s ease;background:#000;transform:scale(var(--bg-zoom));transform-origin:center;}

  /* 电影感暖色暗角 + 竖向渐变（非赛博网格/扫描线） */
  .pz-ovl{position:absolute;inset:0;z-index:1;pointer-events:none;
    background:
      radial-gradient(125% 88% at 50% 30%, transparent 36%, rgba(0,0,0,.58) 100%),
      linear-gradient(180deg,var(--grade-stop-0) 0%,var(--grade-stop-26) 26%,var(--grade-stop-72) 72%,var(--grade-stop-100) 100%);}
  .pz-grain{position:absolute;inset:0;z-index:1;pointer-events:none;opacity:var(--grade-grain);
    background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    animation:c-drift 6s linear infinite;}

  /* 片头字幕卡：细金线边框 + 对角角标 */
  .pz-frame{position:absolute;inset:24px;z-index:1;pointer-events:none;border:1px solid var(--frame-line);
    animation:c-glow 6s ease-in-out infinite;}
  .pz-frame::before,.pz-frame::after{content:"";position:absolute;width:18px;height:18px;border:2px solid var(--accent);
    box-shadow:0 0 9px rgba(216,178,90,.5);}
  .pz-frame::before{top:-2px;left:-2px;border-right:none;border-bottom:none;}
  .pz-frame::after{bottom:-2px;right:-2px;border-left:none;border-top:none;}
  .pz-shine{position:absolute;top:0;left:0;width:40%;height:100%;z-index:1;pointer-events:none;
    background:linear-gradient(105deg,transparent 0%,var(--shine) 50%,transparent 100%);
    opacity:0;mix-blend-mode:screen;animation:c-sheen 9s ease-in-out infinite;}
  .pz-deco{position:absolute;z-index:1;pointer-events:none;}
  .pz-deco-dot{top:40px;left:50%;width:9px;height:9px;margin-left:-4.5px;background:var(--accent);
    transform:rotate(45deg);box-shadow:0 0 14px var(--accent);animation:c-pulse 4.2s ease-in-out infinite;}

  .pz-content{position:relative;z-index:2;height:100%;padding:70px 44px 52px;
    display:flex;flex-direction:column;gap:18px;overflow:hidden;}

  /* 片头主标题区（居中 + 罗马体大写 + 细金线） */
  .pz-head{text-align:center;padding:6px 0 18px;position:relative;}
  .pz-kicker{font-family:var(--font-credit);font-size:calc(17px/1.2*var(--font-scale));letter-spacing:.42em;
    text-transform:uppercase;color:var(--accent);font-weight:400;margin:0 0 20px;
    display:flex;align-items:center;justify-content:center;gap:14px;}
  .pz-kicker::before,.pz-kicker::after{content:"";width:36px;height:1px;background:linear-gradient(90deg,transparent,var(--accent));}
  .pz-kicker::after{background:linear-gradient(90deg,var(--accent),transparent);}
  .pz-h1{font-family:var(--font-display);font-weight:700;font-size:calc(64px/1.2*var(--font-scale));line-height:1.08;
    letter-spacing:.06em;color:var(--title);text-shadow:var(--title-shadow);margin:0;text-transform:uppercase;}
  .pz-h1 .row{display:block;}
  .pz-h1 .sub{display:block;margin-top:18px;font-family:var(--font-elegant);font-style:italic;font-weight:500;
    font-size:calc(23px/1.2*var(--font-scale));letter-spacing:.14em;text-transform:none;color:var(--accent-ink);
    -webkit-text-stroke:0;}

  /* 玻璃卡（暖黑 + 细金描边） */
  .pz-glass{background:var(--panel);border:1px solid var(--panel-border);border-radius:var(--panel-radius);
    backdrop-filter:blur(var(--panel-blur));-webkit-backdrop-filter:blur(var(--panel-blur));
    box-shadow:0 12px 34px rgba(0,0,0,.5),0 0 0 1px rgba(216,178,90,.05) inset;}
  .pz-seclabel{font-family:var(--font-credit);font-size:calc(15px/1.2*var(--font-scale));letter-spacing:.32em;
    text-transform:uppercase;color:var(--accent);font-weight:400;margin-bottom:14px;
    display:flex;align-items:center;gap:12px;}
  .pz-seclabel::before{content:"";width:24px;height:1px;background:var(--accent);display:inline-block;box-shadow:0 0 6px rgba(216,178,90,.4);}

  /* 观点 */
  .pz-lead{padding:18px 24px;}
  .pz-lead-t{font-family:var(--font-body);font-size:calc(20px/1.2*var(--font-scale));line-height:1.75;color:var(--ink);font-weight:400;margin:0;letter-spacing:.02em;}
  .pz-points{padding:16px 24px;display:flex;flex-direction:column;}
  .pz-pt{display:flex;gap:16px;align-items:flex-start;padding:12px 0;}
  .pz-pt+.pz-pt{border-top:1px solid rgba(216,178,90,.16);}
  .pz-no{flex:none;width:32px;height:32px;border:1px solid var(--accent);border-radius:50%;
    display:grid;place-items:center;font-family:var(--font-elegant);font-style:italic;font-weight:500;
    font-size:calc(16px/1.2*var(--font-scale));color:var(--accent-ink);}
  .pz-pt p{font-family:var(--font-body);font-size:calc(20px/1.2*var(--font-scale));line-height:1.6;color:var(--ink);margin:0;letter-spacing:.02em;}
  .pz-quote{padding:22px 28px;text-align:center;border-top:1px solid rgba(216,178,90,.3);border-bottom:1px solid rgba(216,178,90,.3);}
  .pz-quote p{font-family:var(--font-elegant);font-style:italic;font-weight:500;font-size:calc(27px/1.2*var(--font-scale));
    line-height:1.5;color:var(--title);letter-spacing:.02em;margin:0;}
  .pz-quote p::before{content:"\201C";color:var(--accent);font-size:1.3em;margin-right:.06em;}
  .pz-quote p::after{content:"\201D";color:var(--accent);font-size:1.3em;margin-left:.06em;}
  .pz-risk{padding:14px 18px;text-align:center;}
  .pz-t{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));letter-spacing:.3em;text-transform:uppercase;color:var(--accent);font-weight:400;margin-bottom:6px;}
  .pz-risk p{font-family:var(--font-body);font-style:italic;font-size:calc(15px/1.2*var(--font-scale));line-height:1.6;color:var(--muted);margin:0;}

  /* 数据（片尾演职员表式 stat 行） */
  .pz-kpi{padding:16px;display:grid;grid-template-columns:1fr 1fr;gap:14px;}
  .pz-kpi .card{background:rgba(216,178,90,.05);border:1px solid rgba(216,178,90,.28);border-radius:0;padding:16px 10px;text-align:center;}
  .pz-kpi .card .k{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));letter-spacing:.22em;text-transform:uppercase;color:var(--muted-2);}
  .pz-kpi .card .v{font-family:var(--font-display);font-weight:700;font-size:calc(36px/1.2*var(--font-scale));color:var(--title);margin-top:8px;letter-spacing:.02em;}
  .pz-kpi .card.warn{background:rgba(201,123,106,.08);border-color:rgba(201,123,106,.4);}
  .pz-kpi .card.warn .v{color:var(--down);}
  .pz-bars{padding:14px 22px;display:flex;flex-direction:column;gap:14px;}
  .pz-bar{display:grid;grid-template-columns:120px 1fr auto;align-items:center;gap:14px;}
  .pz-bar .lab{font-family:var(--font-body);font-style:italic;font-size:calc(16px/1.2*var(--font-scale));color:var(--muted);white-space:nowrap;}
  .pz-bar .track{position:relative;height:6px;background:rgba(216,178,90,.14);overflow:hidden;}
  .pz-bar .fill{height:100%;background:linear-gradient(90deg,var(--accent),var(--accent-ink));box-shadow:0 0 10px rgba(216,178,90,.5);}
  .pz-bar .val{font-family:var(--font-display);font-weight:600;font-size:calc(19px/1.2*var(--font-scale));color:var(--title);min-width:42px;text-align:right;}
  .pz-bar.down .fill{background:linear-gradient(90deg,var(--down),#e0a08f);}
  .pz-insight{padding:16px 22px;}
  .pz-insight p{font-family:var(--font-body);font-size:calc(18px/1.2*var(--font-scale));line-height:1.7;color:var(--muted);font-style:italic;margin:0;}
  .pz-insight p::before{content:"\2014";color:var(--accent);margin-right:8px;font-style:normal;}

  /* 对比（角色卡式三联） */
  .pz-cmp3 .chead{display:grid;grid-template-columns:92px 1fr 1fr 1fr;gap:10px;align-items:center;
    padding:0 0 12px;border-bottom:1px solid rgba(216,178,90,.3);margin-bottom:6px;}
  .pz-cmp3 .chead .ch{text-align:center;font-family:var(--font-display);font-weight:600;
    font-size:calc(16px/1.2*var(--font-scale));color:var(--title);letter-spacing:.04em;}
  .pz-cmp3 .chead .ch.dim{color:var(--muted-2);font-family:var(--font-credit);letter-spacing:.2em;font-size:calc(13px/1.2*var(--font-scale));text-transform:uppercase;}
  .pz-cmp3 .crow{display:grid;grid-template-columns:92px 1fr 1fr 1fr;gap:10px;align-items:center;padding:10px 0;}
  .pz-cmp3 .crow+.crow{border-top:1px solid rgba(216,178,90,.12);}
  .pz-cmp3 .cdim{font-family:var(--font-body);font-style:italic;font-size:calc(14px/1.2*var(--font-scale));color:var(--muted-2);}
  .pz-cmp3 .cell{text-align:center;font-family:var(--font-body);font-size:calc(17px/1.2*var(--font-scale));color:var(--ink);
    padding:8px 6px;background:rgba(216,178,90,.04);}
  .pz-cmp3 .cell.best{background:linear-gradient(135deg,var(--accent),var(--accent-ink));color:#1a140a;font-weight:700;
    box-shadow:0 0 14px rgba(216,178,90,.4);}

  /* 通知（终场字幕卡 + 星徽） */
  .pz-notice{padding:18px 24px;text-align:center;}
  .pz-notice p{font-family:var(--font-body);font-size:calc(19px/1.2*var(--font-scale));line-height:1.75;color:var(--ink);font-weight:400;margin:0;letter-spacing:.02em;}
  .pz-cta{padding:16px;text-align:center;border:1px solid var(--accent);
    box-shadow:0 0 18px rgba(216,178,90,.25),0 0 0 1px var(--accent) inset;}
  .pz-cta-t{font-family:var(--font-credit);font-size:calc(17px/1.2*var(--font-scale));letter-spacing:.26em;text-transform:uppercase;color:var(--accent-ink);}
  .c-seal{width:56px;height:56px;margin:0 auto 14px;border:1.5px solid var(--accent);border-radius:50%;
    display:grid;place-items:center;color:var(--accent);font-size:24px;
    box-shadow:0 0 16px rgba(216,178,90,.4),0 0 0 5px rgba(216,178,90,.07);}

  .pz-num{color:var(--accent);font-weight:600;font-family:var(--font-display);font-style:normal;}

  /* 缓慢胶片式入场 + 周期动效 */
  @keyframes c-fade{from{opacity:0;transform:translateY(22px);}to{opacity:1;transform:none;}}
  .pz-content > *{animation:c-fade .9s cubic-bezier(.2,.7,.2,1) both;}
  .pz-content > *:nth-child(1){animation-delay:.06s;}
  .pz-content > *:nth-child(2){animation-delay:.18s;}
  .pz-content > *:nth-child(3){animation-delay:.30s;}
  .pz-content > *:nth-child(4){animation-delay:.42s;}
  .pz-content > *:nth-child(5){animation-delay:.54s;}
  .pz-content > *:nth-child(n+6){animation-delay:.66s;}
  @keyframes c-glow{0%,100%{box-shadow:0 0 0 rgba(0,0,0,0);}50%{box-shadow:0 0 22px var(--frame-glow);}}
  @keyframes c-sheen{0%{transform:translateX(-120%) skewX(-14deg);opacity:0;}20%{opacity:.4;}60%{opacity:.4;}100%{transform:translateX(220%) skewX(-14deg);opacity:0;}}
  @keyframes c-pulse{0%,100%{opacity:.5;transform:rotate(45deg) scale(1);}50%{opacity:1;transform:rotate(45deg) scale(1.18);}}
  @keyframes c-drift{0%{background-position:0 0;}100%{background-position:0 160px;}}
  .pz-nomotion .pz-content > *{animation:none !important;}
  .pz-nomotion *{animation-play-state:paused !important;}'''


CINEMA_VIEW = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "A FILM BY · 本片聚焦",
  "title1": "沉默的",
  "title2": "群山",
  "subtitle": "一部关于抉择的影像",
  "lead": "当风暴压境，一群普通人必须在沉默与呐喊之间做出选择。镜头之下，没有英雄，只有不肯低头的尊严。",
  "points": [
    "群像叙事：三条线索在雪线之上交汇",
    "长镜头美学：一镜到底还原真实时间",
    "声音设计：风雪即配乐，留白即台词",
    "主题内核：个体如何在时代夹缝中自处"
  ],
  "quote": "山不会记得谁曾来过，但风会。",
  "risk": "本模板为电影大片视觉演示，剧情与人物均为虚构。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var pts = (f.points || []).map(function (t, i) {
    return '<div class="pz-pt"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(t) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-lead"><div class="pz-seclabel">影片简介</div><p class="pz-lead-t">' + esc(f.lead || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">幕后看点</div>' + pts + '</section>' +
    '<section class="pz-glass pz-quote"><p>' + esc(f.quote || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

CINEMA_DATA = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "BOX OFFICE · 票房档案",
  "title1": "一部电影",
  "title2": "的数据切面",
  "subtitle": "上映 30 天 · 关键指标",
  "kpis": [
    { "k": "全球票房", "v": "12.7亿", "warn": false },
    { "k": "豆瓣评分", "v": "8.9", "warn": false },
    { "k": "上映银幕", "v": "9.2万", "warn": false },
    { "k": "投资回报", "v": "3.4x", "warn": false }
  ],
  "bars": [
    { "lab": "叙事完成度", "val": 90, "max": 100, "down": false },
    { "lab": "视听冲击力", "val": 95, "max": 100, "down": false },
    { "lab": "情感共鸣", "val": 82, "max": 100, "down": false },
    { "lab": "市场声量", "val": 76, "max": 100, "down": false }
  ],
  "insight": "高口碑驱动长尾票房，上映第三周逆跌，印证「内容为王」的档期规律。",
  "risk": "本模板为电影大片视觉演示，数据均为虚构。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var kpis = (f.kpis || []).map(function (k) {
    return '<div class="pz-kpi card' + (k.warn ? ' warn' : '') + '"><div class="k">' + esc(k.k) + '</div><div class="v">' + esc(k.v) + '</div></div>';
  }).join('');
  var bars = (f.bars || []).map(function (b) {
    var pct = Math.max(4, Math.min(100, Math.round((b.val / b.max) * 100)));
    return '<div class="pz-bar' + (b.down ? ' down' : '') + '"><div class="lab">' + esc(b.lab) + '</div><div class="track"><div class="fill" style="width:' + pct + '%"></div></div><div class="val">' + esc(String(b.val)) + (b.suffix || '') + '</div></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-kpi">' + kpis + '</section>' +
    '<section class="pz-glass pz-bars"><div class="pz-seclabel">评分维度</div>' + bars + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">解读</div><p>' + esc(f.insight || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

CINEMA_COMPARE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "VERSUS · 双雄对决",
  "title1": "写实派",
  "title2": "作者派",
  "subtitle": "两种电影语法对照",
  "cols": [
    { "name": "写实派", "tag": "沉浸 · 克制" },
    { "name": "作者派", "tag": "风格 · 表达" },
    { "name": "融合派", "tag": "叙事 · 美学" }
  ],
  "rows": [
    { "dim": "镜头语言", "a": "长镜实录", "b": "隐喻构图", "c": "混合", "better": "c" },
    { "dim": "表演基调", "a": "生活化", "b": "外化", "c": "自然", "better": "c" },
    { "dim": "节奏控制", "a": "舒缓", "b": "跳跃", "c": "张弛", "better": "c" },
    { "dim": "主题指向", "a": "社会", "b": "自我", "c": "共生", "better": "c" },
    { "dim": "观众门槛", "a": "低", "b": "高", "c": "中", "better": "a" }
  ],
  "note": "没有高下，只有取舍：写实派让人身临其境，作者派让人反复回味，融合派试图兼得。",
  "risk": "本模板为电影大片视觉演示，流派特征均为简化归纳。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var cols = f.cols || [];
  var chead = '<div class="chead"><div class="ch dim">维度</div>' +
    cols.map(function (c) { return '<div class="ch">' + esc(c.name) + '</div>'; }).join('') + '</div>';
  function cell(val, key, best) { return '<div class="cell' + (best === key ? ' best' : '') + '">' + esc(val) + '</div>'; }
  var rows = (f.rows || []).map(function (r) {
    return '<div class="crow"><div class="cdim">' + esc(r.dim) + '</div>' +
      cell(r.a, 'a', r.better) + cell(r.b, 'b', r.better) + cell(r.c, 'c', r.better) + '</div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-cmp3">' + chead + rows + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">小结</div><p>' + esc(f.note || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

CINEMA_NOTICE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "COMING SOON · 即将上映",
  "title1": "星海",
  "title2": "回响",
  "subtitle": "年度科幻巨制 · 全国献映",
  "notice": "历经四年筹备，跨越七国取景，《星海回响》将于暑期档以 IMAX / CINITY 全景声格式登陆全国银幕。",
  "benefits": [
    "点映场：6 月 28 日 18:00 超前点映",
    "IMAX 特制：全片 1.43:1 满画幅呈现",
    "主创见面：北京 / 上海 / 成都三城路演",
    "限量收藏：票根可兑换导演评论音轨"
  ],
  "cta": "全国上映 2026 / 7 / 1 · 以光影之名，赴一场星际之约",
  "risk": "本模板为电影大片视觉演示，上映信息均为虚构。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var benefits = (f.benefits || []).map(function (b, i) {
    return '<div class="pz-pt"><div class="pz-no">' + (i + 1) + '</div><p>' + esc(b) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-notice"><div class="c-seal">&#9733;</div><p>' + esc(f.notice || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">观影礼遇</div>' + benefits + '</section>' +
    '<section class="pz-glass pz-cta"><div class="pz-cta-t">' + esc(f.cta || '') + '</div></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

CINEMA_ELEMENTS = {"view": CINEMA_VIEW, "data": CINEMA_DATA, "compare": CINEMA_COMPARE, "notice": CINEMA_NOTICE}


# ============================================================
# DUOTONE 设计：黑金双色经典（Black + Gold）+ 流光特效
# 全新样式与装饰：双线金框流光、顶部/底部金色流光带、菱形旋转流光、
# 玻璃卡内部流光扫过、数据条金色流光填充、标题流光下划线。
# 复用 .pz-* 组件类名（保证 customHtml 跨件混排与 build_poster 注入生效），
# 并额外提供 .d-* 流光装饰（由 CSS 直接驱动，无需 render 改动）。
# ============================================================
DUOTONE_CSS = r'''  :root{
    --font-scale:1;
    --panel-color:8,8,8; --panel-alpha:.46; --panel-blur:9px;
    --panel:rgba(var(--panel-color), var(--panel-alpha));
    --bg-zoom:1.06;
    --grade-stop-0:rgba(10,8,4,.28); --grade-stop-26:rgba(6,5,3,.10);
    --grade-stop-72:rgba(3,2,1,.52); --grade-stop-100:rgba(0,0,0,.97);
    --grade-grain:.045;
    --frame-line:rgba(212,175,55,.62); --frame-glow:rgba(212,175,55,.4); --shine:rgba(212,175,55,.30);
    --serif:"Noto Serif SC",serif; --sans:"Noto Sans SC","PingFang SC","Microsoft YaHei",sans-serif;
    --accent:#D4AF37; --accent-ink:#F6E6A8; --up:#D4AF37; --down:#C98A6A; --risk:#C98A6A;
    --title:#F6F0E2; --title-stroke:0; --title-shadow:0 2px 32px rgba(0,0,0,.72);
    --panel-border:rgba(212,175,55,.52); --panel-radius:0px;
    --ink:#EFE8D8; --muted:rgba(224,212,184,.84); --muted-2:rgba(184,172,144,.66);
    --font-display:'Cinzel','Noto Serif SC',serif;
    --font-body:'EB Garamond','Noto Serif SC',serif;
    --font-elegant:'Playfair Display','Noto Serif SC',serif;
    --font-credit:'Bebas Neue','Noto Sans SC',sans-serif;
  }
  *{box-sizing:border-box;margin:0;padding:0;}
  html,body{height:100%;overflow:hidden;background:#040404;font-family:var(--font-body);
    display:flex;align-items:center;justify-content:center;-webkit-font-smoothing:antialiased;}
  .poster{position:relative;width:684px;height:1216px;overflow:hidden;
    background:#0a0a0a center/cover no-repeat;box-shadow:0 26px 80px rgba(0,0,0,.7);}
  #bgImage{position:absolute;inset:0;z-index:0;background-size:cover;background-position:center;display:none;
    transform:scale(var(--bg-zoom));transform-origin:center;}
  #bgVideos{position:absolute;inset:0;z-index:0;display:none;}
  #bgVideos video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;
    transition:opacity 1s ease;background:#000;transform:scale(var(--bg-zoom));transform-origin:center;}

  /* 黑金双色：纯黑底 + 顶部与底部金色流光带 + 暗角 */
  .pz-ovl{position:absolute;inset:0;z-index:1;pointer-events:none;
    background:
      radial-gradient(120% 80% at 50% 50%, transparent 40%, rgba(0,0,0,.6) 100%),
      linear-gradient(180deg,var(--grade-stop-0) 0%,var(--grade-stop-26) 26%,var(--grade-stop-72) 72%,var(--grade-stop-100) 100%);}
  .pz-ovl::before{content:"";position:absolute;left:0;right:0;top:0;height:3px;
    background:linear-gradient(90deg,transparent,var(--accent),transparent);
    background-size:50% 100%;background-repeat:no-repeat;
    animation:d-beltop 5.5s ease-in-out infinite;box-shadow:0 0 14px var(--frame-glow);}
  .pz-ovl::after{content:"";position:absolute;left:0;right:0;bottom:0;height:3px;
    background:linear-gradient(90deg,transparent,var(--accent),transparent);
    background-size:50% 100%;background-repeat:no-repeat;
    animation:d-beltop 5.5s ease-in-out infinite reverse;box-shadow:0 0 14px var(--frame-glow);}
  .pz-grain{position:absolute;inset:0;z-index:1;pointer-events:none;opacity:var(--grade-grain);
    background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    animation:d-drift 7s linear infinite;}

  /* 双线金框 + 流光角标（黑金经典对撞） */
  .pz-frame{position:absolute;inset:22px;z-index:1;pointer-events:none;
    border:1px solid var(--frame-line);
    box-shadow:inset 0 0 0 4px rgba(0,0,0,0),inset 0 0 0 5px rgba(212,175,55,.22),0 0 24px var(--frame-glow);
    animation:d-glow 5s ease-in-out infinite;}
  .pz-frame::before,.pz-frame::after{content:"";position:absolute;width:22px;height:22px;border:2px solid var(--accent);
    box-shadow:0 0 12px rgba(212,175,55,.7);}
  .pz-frame::before{top:-2px;left:-2px;border-right:none;border-bottom:none;}
  .pz-frame::after{bottom:-2px;right:-2px;border-left:none;border-top:none;}

  /* 金色斜向流光（主扫光掠过整屏） */
  .pz-shine{position:absolute;top:0;left:0;width:45%;height:100%;z-index:1;pointer-events:none;
    background:linear-gradient(105deg,transparent 0%,var(--shine) 50%,transparent 100%);
    opacity:0;mix-blend-mode:screen;animation:d-sheen 8s ease-in-out infinite;}

  /* 菱形旋转流光装饰 */
  .pz-deco{position:absolute;z-index:1;pointer-events:none;}
  .pz-deco-dot{top:38px;left:50%;width:11px;height:11px;margin-left:-5.5px;background:var(--accent);
    transform:rotate(45deg);box-shadow:0 0 16px var(--accent);animation:d-spin 6s linear infinite;}

  .pz-content{position:relative;z-index:2;height:100%;padding:72px 46px 54px;
    display:flex;flex-direction:column;gap:18px;overflow:hidden;}

  /* 标题：Cinzel 大写居中 + 双线 + 流光下划线 */
  .pz-head{text-align:center;padding:8px 0 20px;position:relative;}
  .pz-kicker{font-family:var(--font-credit);font-size:calc(17px/1.2*var(--font-scale));letter-spacing:.46em;
    text-transform:uppercase;color:var(--accent);font-weight:400;margin:0 0 22px;
    display:flex;align-items:center;justify-content:center;gap:14px;}
  .pz-kicker::before,.pz-kicker::after{content:"";width:40px;height:1px;background:linear-gradient(90deg,transparent,var(--accent));}
  .pz-kicker::after{background:linear-gradient(90deg,var(--accent),transparent);}
  .pz-h1{font-family:var(--font-display);font-weight:700;font-size:calc(62px/1.2*var(--font-scale));line-height:1.1;
    letter-spacing:.05em;color:var(--title);text-shadow:var(--title-shadow);margin:0;text-transform:uppercase;}
  .pz-h1 .row{display:block;}
  .pz-h1 .sub{display:block;margin-top:18px;font-family:var(--font-elegant);font-style:italic;font-weight:500;
    font-size:calc(23px/1.2*var(--font-scale));letter-spacing:.12em;text-transform:none;color:var(--accent-ink);}
  .pz-head::after{content:"";position:absolute;left:50%;bottom:-4px;width:120px;height:2px;margin-left:-60px;
    background:linear-gradient(90deg,transparent,var(--accent),transparent);background-size:200% 100%;
    animation:d-lineflow 4s linear infinite;}

  /* 玻璃卡：黑半透 + 金描边 + 内部流光扫过 */
  .pz-glass{position:relative;overflow:hidden;background:var(--panel);border:1px solid var(--panel-border);
    border-radius:var(--panel-radius);
    backdrop-filter:blur(var(--panel-blur));-webkit-backdrop-filter:blur(var(--panel-blur));
    box-shadow:0 14px 40px rgba(0,0,0,.55),0 0 0 1px rgba(212,175,55,.06) inset;}
  .pz-glass::before{content:"";position:absolute;top:0;left:-60%;width:50%;height:100%;
    background:linear-gradient(105deg,transparent,rgba(212,175,55,.16),transparent);
    transform:skewX(-18deg);animation:d-cardshine 7s ease-in-out infinite;pointer-events:none;}
  .pz-seclabel{font-family:var(--font-credit);font-size:calc(15px/1.2*var(--font-scale));letter-spacing:.34em;
    text-transform:uppercase;color:var(--accent);font-weight:400;margin-bottom:14px;
    display:flex;align-items:center;gap:12px;}
  .pz-seclabel::before{content:"";width:26px;height:1px;background:var(--accent);display:inline-block;box-shadow:0 0 6px rgba(212,175,55,.5);}

  /* 观点 */
  .pz-lead{padding:18px 24px;}
  .pz-lead-t{font-family:var(--font-body);font-size:calc(20px/1.2*var(--font-scale));line-height:1.78;color:var(--ink);font-weight:400;margin:0;letter-spacing:.02em;}
  .pz-points{padding:16px 24px;display:flex;flex-direction:column;}
  .pz-pt{display:flex;gap:16px;align-items:flex-start;padding:12px 0;}
  .pz-pt+.pz-pt{border-top:1px solid rgba(212,175,55,.18);}
  .pz-no{flex:none;width:34px;height:34px;border:1px solid var(--accent);transform:rotate(45deg);
    display:grid;place-items:center;font-family:var(--font-elegant);font-style:italic;font-weight:500;
    font-size:calc(16px/1.2*var(--font-scale));color:var(--accent-ink);background:rgba(212,175,55,.06);}
  .pz-no>span{transform:rotate(-45deg);display:block;}
  .pz-pt p{font-family:var(--font-body);font-size:calc(20px/1.2*var(--font-scale));line-height:1.62;color:var(--ink);margin:0;letter-spacing:.02em;}
  .pz-quote{padding:22px 28px;text-align:center;border-top:1px solid rgba(212,175,55,.34);border-bottom:1px solid rgba(212,175,55,.34);position:relative;}
  .pz-quote p{font-family:var(--font-elegant);font-style:italic;font-weight:500;font-size:calc(27px/1.2*var(--font-scale));
    line-height:1.5;color:var(--title);letter-spacing:.02em;margin:0;}
  .pz-quote p::before{content:"\201C";color:var(--accent);font-size:1.3em;margin-right:.06em;}
  .pz-quote p::after{content:"\201D";color:var(--accent);font-size:1.3em;margin-left:.06em;}
  .pz-risk{padding:14px 18px;text-align:center;}
  .pz-t{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));letter-spacing:.3em;text-transform:uppercase;color:var(--accent);font-weight:400;margin-bottom:6px;}
  .pz-risk p{font-family:var(--font-body);font-style:italic;font-size:calc(15px/1.2*var(--font-scale));line-height:1.6;color:var(--muted);margin:0;}

  /* 数据 */
  .pz-kpi{padding:16px;display:grid;grid-template-columns:1fr 1fr;gap:14px;}
  .pz-kpi .card{position:relative;overflow:hidden;background:rgba(212,175,55,.06);border:1px solid rgba(212,175,55,.32);
    border-radius:0;padding:16px 10px;text-align:center;}
  .pz-kpi .card .k{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));letter-spacing:.22em;text-transform:uppercase;color:var(--muted-2);}
  .pz-kpi .card .v{font-family:var(--font-display);font-weight:700;font-size:calc(36px/1.2*var(--font-scale));color:var(--title);margin-top:8px;letter-spacing:.02em;}
  .pz-kpi .card.warn{background:rgba(201,138,106,.1);border-color:rgba(201,138,106,.42);}
  .pz-kpi .card.warn .v{color:var(--down);}
  .pz-bars{padding:14px 22px;display:flex;flex-direction:column;gap:14px;}
  .pz-bar{display:grid;grid-template-columns:120px 1fr auto;align-items:center;gap:14px;}
  .pz-bar .lab{font-family:var(--font-body);font-style:italic;font-size:calc(16px/1.2*var(--font-scale));color:var(--muted);white-space:nowrap;}
  .pz-bar .track{position:relative;height:7px;background:rgba(212,175,55,.14);overflow:hidden;}
  .pz-bar .fill{height:100%;background:linear-gradient(90deg,var(--accent),var(--accent-ink));background-size:200% 100%;
    box-shadow:0 0 10px rgba(212,175,55,.5);animation:d-fillflow 3.2s linear infinite;}
  .pz-bar .val{font-family:var(--font-display);font-weight:600;font-size:calc(19px/1.2*var(--font-scale));color:var(--title);min-width:42px;text-align:right;}
  .pz-bar.down .fill{background:linear-gradient(90deg,var(--down),#e0b89f);}
  .pz-insight{padding:16px 22px;}
  .pz-insight p{font-family:var(--font-body);font-size:calc(18px/1.2*var(--font-scale));line-height:1.7;color:var(--muted);font-style:italic;margin:0;}
  .pz-insight p::before{content:"\2014";color:var(--accent);margin-right:8px;font-style:normal;}

  /* 对比 */
  .pz-cmp3 .chead{display:grid;grid-template-columns:92px 1fr 1fr 1fr;gap:10px;align-items:center;
    padding:0 0 12px;border-bottom:1px solid rgba(212,175,55,.34);margin-bottom:6px;}
  .pz-cmp3 .chead .ch{text-align:center;font-family:var(--font-display);font-weight:600;
    font-size:calc(16px/1.2*var(--font-scale));color:var(--title);letter-spacing:.04em;}
  .pz-cmp3 .chead .ch.dim{color:var(--muted-2);font-family:var(--font-credit);letter-spacing:.2em;font-size:calc(13px/1.2*var(--font-scale));text-transform:uppercase;}
  .pz-cmp3 .crow{display:grid;grid-template-columns:92px 1fr 1fr 1fr;gap:10px;align-items:center;padding:10px 0;}
  .pz-cmp3 .crow+.crow{border-top:1px solid rgba(212,175,55,.14);}
  .pz-cmp3 .cdim{font-family:var(--font-body);font-style:italic;font-size:calc(14px/1.2*var(--font-scale));color:var(--muted-2);}
  .pz-cmp3 .cell{text-align:center;font-family:var(--font-body);font-size:calc(17px/1.2*var(--font-scale));color:var(--ink);
    padding:8px 6px;background:rgba(212,175,55,.05);}
  .pz-cmp3 .cell.best{background:linear-gradient(135deg,var(--accent),var(--accent-ink));color:#1a140a;font-weight:700;
    box-shadow:0 0 16px rgba(212,175,55,.45);}

  /* 通知 */
  .pz-notice{padding:18px 24px;text-align:center;}
  .pz-notice p{font-family:var(--font-body);font-size:calc(19px/1.2*var(--font-scale));line-height:1.78;color:var(--ink);font-weight:400;margin:0;letter-spacing:.02em;}
  .pz-cta{padding:16px;text-align:center;border:1px solid var(--accent);
    box-shadow:0 0 20px rgba(212,175,55,.3),0 0 0 1px var(--accent) inset;}
  .pz-cta-t{font-family:var(--font-credit);font-size:calc(17px/1.2*var(--font-scale));letter-spacing:.26em;text-transform:uppercase;color:var(--accent-ink);}
  .c-seal{width:56px;height:56px;margin:0 auto 14px;border:1.5px solid var(--accent);transform:rotate(45deg);
    display:grid;place-items:center;color:var(--accent);font-size:24px;
    box-shadow:0 0 16px rgba(212,175,55,.45),0 0 0 5px rgba(212,175,55,.07);}
  .c-seal>span{transform:rotate(-45deg);display:block;}

  .pz-num{color:var(--accent);font-weight:600;font-family:var(--font-display);font-style:normal;}

  /* 入场 + 流光周期动效 */
  @keyframes d-fade{from{opacity:0;transform:translateY(24px);}to{opacity:1;transform:none;}}
  .pz-content > *{animation:d-fade .9s cubic-bezier(.2,.7,.2,1) both;}
  .pz-content > *:nth-child(1){animation-delay:.06s;}
  .pz-content > *:nth-child(2){animation-delay:.18s;}
  .pz-content > *:nth-child(3){animation-delay:.30s;}
  .pz-content > *:nth-child(4){animation-delay:.42s;}
  .pz-content > *:nth-child(5){animation-delay:.54s;}
  .pz-content > *:nth-child(n+6){animation-delay:.66s;}
  @keyframes d-glow{0%,100%{box-shadow:inset 0 0 0 4px rgba(0,0,0,0),inset 0 0 0 5px rgba(212,175,55,.18),0 0 18px var(--frame-glow);}50%{box-shadow:inset 0 0 0 4px rgba(0,0,0,0),inset 0 0 0 5px rgba(212,175,55,.34),0 0 30px var(--frame-glow);}}
  @keyframes d-sheen{0%{transform:translateX(-120%) skewX(-14deg);opacity:0;}20%{opacity:.45;}60%{opacity:.45;}100%{transform:translateX(220%) skewX(-14deg);opacity:0;}}
  @keyframes d-cardshine{0%{left:-60%;}55%{left:120%;}100%{left:120%;}}
  @keyframes d-lineflow{0%{background-position:200% 0;}100%{background-position:-200% 0;}}
  @keyframes d-fillflow{0%{background-position:0 0;}100%{background-position:200% 0;}}
  @keyframes d-beltop{0%{background-position:-60% 0;}50%{background-position:160% 0;}100%{background-position:-60% 0;}}
  @keyframes d-spin{0%{transform:rotate(45deg);box-shadow:0 0 12px var(--accent);}50%{transform:rotate(225deg);box-shadow:0 0 22px var(--accent);}100%{transform:rotate(405deg);box-shadow:0 0 12px var(--accent);}}
  @keyframes d-drift{0%{background-position:0 0;}100%{background-position:0 160px;}}
  .pz-nomotion .pz-content > *{animation:none !important;}
  .pz-nomotion *{animation-play-state:paused !important;}'''


MULTICOLOR_FONT_LINK = """<link href="https://fonts.googleapis.com/css2?family=Bebas+Neue&family=Cinzel:wght@400;500;600;700;800;900&family=Montserrat:ital,wght@0,300;0,400;0,500;0,600;0,700;0,800;1,400;1,500&family=Noto+Sans+SC:wght@300;400;500;700;900&family=Noto+Serif+SC:wght@500;700;900&display=swap" rel="stylesheet" />"""

MULTICOLOR_CSS = r'''  :root{
    --font-scale:1;
    --panel-color:255,255,255; --panel-alpha:.07; --panel-blur:11px;
    --panel:rgba(var(--panel-color), var(--panel-alpha));
    --bg-zoom:1.06;
    --grade-stop-0:rgba(10,12,18,.14); --grade-stop-26:rgba(8,10,16,.02);
    --grade-stop-72:rgba(5,6,12,.20); --grade-stop-100:rgba(2,3,8,.46);
    --grade-grain:.035;
    /* 经典多色光谱：蓝→青→绿→琥珀→珊瑚 */
    --c1:#4F7CFF; --c2:#22D3C5; --c3:#41DC7D; --c4:#FFC542; --c5:#FF6B8B;
    --spectrum:linear-gradient(90deg,var(--c1),var(--c2),var(--c3),var(--c4),var(--c5));
    --accent:#6FE3FF; --accent-ink:#BFF4FF; --up:#41DC7D; --down:#FF6B8B; --risk:#FFB056;
    --title:#F4F8FF; --title-stroke:0; --title-shadow:0 2px 36px rgba(0,0,0,.6);
    --panel-border:rgba(255,255,255,.16); --panel-radius:14px;
    --ink:#EEF3FF; --muted:rgba(220,230,248,.86); --muted-2:rgba(168,182,210,.62);
    --font-display:'Cinzel','Noto Serif SC',serif;
    --font-body:'Montserrat','Noto Sans SC',sans-serif;
    --font-elegant:'Montserrat','Noto Sans SC',sans-serif;
    --font-credit:'Bebas Neue','Noto Sans SC',sans-serif;
  }
  *{box-sizing:border-box;margin:0;padding:0;}
  html,body{height:100%;overflow:hidden;background:#06070c;font-family:var(--font-body);
    display:flex;align-items:center;justify-content:center;-webkit-font-smoothing:antialiased;}
  .poster{position:relative;width:684px;height:1216px;overflow:hidden;
    background:#0a0c14 center/cover no-repeat;box-shadow:0 26px 90px rgba(0,0,0,.72);}
  #bgImage{position:absolute;inset:0;z-index:0;background-size:cover;background-position:center;display:none;
    transform:scale(var(--bg-zoom));transform-origin:center;}
  #bgVideos{position:absolute;inset:0;z-index:0;display:none;}
  #bgVideos video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;
    transition:opacity 1s ease;background:#000;transform:scale(var(--bg-zoom));transform-origin:center;}

  /* 经典多色：暗底 + 光谱流光带 + 暗角 */
  .pz-ovl{position:absolute;inset:0;z-index:1;pointer-events:none;
    background:
      radial-gradient(120% 80% at 50% 50%, transparent 56%, rgba(0,0,0,.30) 100%),
      linear-gradient(180deg,var(--grade-stop-0) 0%,var(--grade-stop-26) 26%,var(--grade-stop-72) 72%,var(--grade-stop-100) 100%);}
  .pz-ovl::before{content:"";position:absolute;left:0;right:0;top:0;height:4px;
    background:var(--spectrum);background-size:220% 100%;
    animation:m-belt 6s linear infinite;box-shadow:0 0 18px rgba(120,200,255,.5);}
  .pz-ovl::after{content:"";position:absolute;left:0;right:0;bottom:0;height:4px;
    background:var(--spectrum);background-size:220% 100%;
    animation:m-belt 6s linear infinite reverse;box-shadow:0 0 18px rgba(255,160,200,.45);}
  .pz-grain{position:absolute;inset:0;z-index:1;pointer-events:none;opacity:var(--grade-grain);
    background-image:url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='160' height='160'%3E%3Cfilter id='n'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.85' numOctaves='2' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23n)'/%3E%3C/svg%3E");
    animation:d-drift 7s linear infinite;}

  /* 光谱渐变描边框（多色，流动） */
  .pz-frame{position:absolute;inset:20px;z-index:1;pointer-events:none;
    border:2px solid transparent;border-radius:18px;
    background:linear-gradient(#07080e,#07080e) padding-box, var(--spectrum) border-box;
    background-size:100% 100%, 240% 100%;
    animation:m-frame 7s linear infinite;
    box-shadow:0 0 26px rgba(80,150,255,.25);}
  .pz-frame::before,.pz-frame::after{content:"";position:absolute;width:20px;height:20px;}
  .pz-frame::before{top:-2px;left:-2px;border-top:2px solid #fff;border-left:2px solid #fff;border-top-left-radius:18px;}
  .pz-frame::after{bottom:-2px;right:-2px;border-bottom:2px solid #fff;border-right:2px solid #fff;border-bottom-right-radius:18px;}

  /* 多色主扫光（横向掠过整屏） */
  .pz-shine{position:absolute;top:0;left:0;width:50%;height:100%;z-index:1;pointer-events:none;
    background:linear-gradient(105deg,transparent 0%,rgba(120,200,255,.22) 40%,rgba(255,180,150,.22) 60%,transparent 100%);
    opacity:0;mix-blend-mode:screen;animation:m-sweep 8.5s ease-in-out infinite;}

  /* 棱镜三角 + 多色浮动光点装饰 */
  .pz-deco{position:absolute;z-index:1;pointer-events:none;}
  .pz-deco-prism{top:40px;left:50%;width:0;height:0;margin-left:-13px;
    border-left:13px solid transparent;border-right:13px solid transparent;border-bottom:22px solid transparent;
    border-bottom-color:var(--c2);filter:drop-shadow(0 0 12px rgba(34,211,197,.7));
    animation:m-rot 9s linear infinite, m-float 5s ease-in-out infinite;}
  .pz-deco-prism::after{content:"";position:absolute;left:-13px;top:2px;width:0;height:0;
    border-left:13px solid transparent;border-right:13px solid transparent;border-bottom:22px solid transparent;
    border-bottom-color:var(--c5);opacity:.55;}
  .pz-deco-dot{width:9px;height:9px;border-radius:50%;}
  .pz-deco-dot.d1{top:34px;left:18%;background:var(--c1);box-shadow:0 0 14px var(--c1);animation:m-float 4.5s ease-in-out infinite;}
  .pz-deco-dot.d2{top:60px;right:16%;background:var(--c4);box-shadow:0 0 14px var(--c4);animation:m-float 5.5s ease-in-out infinite .6s;}
  .pz-deco-dot.d3{bottom:40px;left:20%;background:var(--c3);box-shadow:0 0 14px var(--c3);animation:m-float 6s ease-in-out infinite .3s;}
  .pz-deco-dot.d4{bottom:54px;right:18%;background:var(--c5);box-shadow:0 0 14px var(--c5);animation:m-float 4.8s ease-in-out infinite .9s;}

  .pz-content{position:relative;z-index:2;height:100%;padding:74px 46px 54px;
    display:flex;flex-direction:column;gap:18px;overflow:hidden;}

  /* 标题：光谱渐变大字 + 多色 kicker */
  .pz-head{text-align:center;padding:8px 0 22px;position:relative;}
  .pz-kicker{font-family:var(--font-credit);font-size:calc(16px/1.2*var(--font-scale));letter-spacing:.42em;
    text-transform:uppercase;font-weight:400;margin:0 0 22px;
    display:flex;align-items:center;justify-content:center;gap:14px;
    background:var(--spectrum);-webkit-background-clip:text;background-clip:text;color:transparent;
    background-size:200% 100%;animation:m-belt 6s linear infinite;}
  .pz-kicker::before,.pz-kicker::after{content:"";width:38px;height:2px;background:var(--spectrum);background-size:200% 100%;animation:m-belt 6s linear infinite;}
  .pz-h1{font-family:var(--font-display);font-weight:800;font-size:calc(60px/1.2*var(--font-scale));line-height:1.08;
    letter-spacing:.04em;margin:0;text-transform:uppercase;
    background:linear-gradient(92deg,var(--c1),var(--c2),var(--c4),var(--c5));
    -webkit-background-clip:text;background-clip:text;color:transparent;
    background-size:220% 100%;animation:m-spectrum 8s linear infinite;
    filter:drop-shadow(0 4px 22px rgba(80,160,255,.28));}
  .pz-h1 .row{display:block;}
  .pz-h1 .sub{display:block;margin-top:16px;font-family:var(--font-body);font-weight:500;
    font-size:calc(22px/1.2*var(--font-scale));letter-spacing:.1em;text-transform:none;color:var(--accent-ink);
    background:linear-gradient(92deg,var(--c2),var(--c3),var(--c4));
    -webkit-background-clip:text;background-clip:text;color:transparent;background-size:200% 100%;animation:m-spectrum 7s linear infinite;}
  .pz-head::after{content:"";position:absolute;left:50%;bottom:-2px;width:130px;height:3px;margin-left:-65px;
    background:var(--spectrum);background-size:220% 100%;animation:m-belt 6s linear infinite;}

  /* 玻璃卡：多色描边 + 内部光谱流光 */
  .pz-glass{position:relative;overflow:hidden;background:var(--panel);border:1px solid var(--panel-border);
    border-radius:var(--panel-radius);
    backdrop-filter:blur(var(--panel-blur));-webkit-backdrop-filter:blur(var(--panel-blur));
    box-shadow:0 14px 44px rgba(0,0,0,.5),0 0 0 1px rgba(160,200,255,.05) inset;}
  .pz-glass::before{content:"";position:absolute;top:0;left:-60%;width:50%;height:100%;
    background:linear-gradient(105deg,transparent,rgba(150,210,255,.18),transparent);
    transform:skewX(-18deg);animation:m-cardshine 7s ease-in-out infinite;pointer-events:none;}
  .pz-seclabel{font-family:var(--font-credit);font-size:calc(15px/1.2*var(--font-scale));letter-spacing:.32em;
    text-transform:uppercase;font-weight:400;margin-bottom:14px;display:flex;align-items:center;gap:12px;
    background:var(--spectrum);-webkit-background-clip:text;background-clip:text;color:transparent;background-size:200% 100%;animation:m-belt 6s linear infinite;}
  .pz-seclabel::before{content:"";width:26px;height:2px;background:var(--spectrum);background-size:200% 100%;animation:m-belt 6s linear infinite;display:inline-block;}

  /* 观点 */
  .pz-lead{padding:18px 24px;}
  .pz-lead-t{font-family:var(--font-body);font-size:calc(19px/1.2*var(--font-scale));line-height:1.8;color:var(--ink);font-weight:400;margin:0;letter-spacing:.01em;}
  .pz-points{padding:16px 24px;display:flex;flex-direction:column;}
  .pz-pt{display:flex;gap:16px;align-items:flex-start;padding:12px 0;}
  .pz-pt+.pz-pt{border-top:1px solid rgba(255,255,255,.1);}
  .pz-no{flex:none;width:34px;height:34px;border-radius:50%;display:grid;place-items:center;
    font-family:var(--font-display);font-weight:700;font-size:calc(16px/1.2*var(--font-scale));color:#0a0c14;
    background:var(--spectrum);background-size:220% 100%;animation:m-belt 6s linear infinite;
    box-shadow:0 0 12px rgba(120,200,255,.4);}
  .pz-no>span{display:block;}
  .pz-pt p{font-family:var(--font-body);font-size:calc(19px/1.2*var(--font-scale));line-height:1.64;color:var(--ink);margin:0;font-weight:400;letter-spacing:.01em;}
  .pz-quote{padding:22px 28px;text-align:center;border-top:1px solid rgba(255,255,255,.14);border-bottom:1px solid rgba(255,255,255,.14);position:relative;}
  .pz-quote p{font-family:var(--font-display);font-weight:500;font-size:calc(26px/1.2*var(--font-scale));
    line-height:1.5;color:var(--title);letter-spacing:.02em;margin:0;
    background:linear-gradient(92deg,var(--c1),var(--c3),var(--c4));
    -webkit-background-clip:text;background-clip:text;color:transparent;background-size:200% 100%;animation:m-spectrum 8s linear infinite;}
  .pz-quote p::before{content:"\201C";color:var(--c4);font-size:1.3em;margin-right:.06em;-webkit-text-fill-color:var(--c4);}
  .pz-quote p::after{content:"\201D";color:var(--c5);font-size:1.3em;margin-left:.06em;-webkit-text-fill-color:var(--c5);}
  .pz-risk{padding:14px 18px;text-align:center;}
  .pz-t{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));letter-spacing:.3em;text-transform:uppercase;font-weight:400;margin-bottom:6px;
    background:linear-gradient(90deg,var(--c4),var(--c5));-webkit-background-clip:text;background-clip:text;color:transparent;}
  .pz-risk p{font-family:var(--font-body);font-style:italic;font-size:calc(15px/1.2*var(--font-scale));line-height:1.6;color:var(--muted);margin:0;}

  /* 数据 */
  .pz-kpi{padding:16px;display:grid;grid-template-columns:1fr 1fr;gap:14px;}
  .pz-kpi .card{position:relative;overflow:hidden;background:rgba(255,255,255,.05);border:1px solid rgba(255,255,255,.14);
    border-radius:12px;padding:16px 10px;text-align:center;}
  .pz-kpi .card .k{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));letter-spacing:.18em;text-transform:uppercase;color:var(--muted-2);}
  .pz-kpi .card .v{font-family:var(--font-display);font-weight:800;font-size:calc(34px/1.2*var(--font-scale));color:var(--title);margin-top:8px;letter-spacing:.02em;}
  .pz-kpi .card::after{content:"";position:absolute;left:0;top:0;width:100%;height:4px;}
  .pz-kpi .card:nth-child(1)::after{background:var(--c1);box-shadow:0 0 12px var(--c1);}
  .pz-kpi .card:nth-child(2)::after{background:var(--c2);box-shadow:0 0 12px var(--c2);}
  .pz-kpi .card:nth-child(3)::after{background:var(--c3);box-shadow:0 0 12px var(--c3);}
  .pz-kpi .card:nth-child(4)::after{background:var(--c5);box-shadow:0 0 12px var(--c5);}
  .pz-kpi .card.warn{background:rgba(255,107,139,.1);}
  .pz-kpi .card.warn .v{color:var(--down);}
  .pz-bars{padding:14px 22px;display:flex;flex-direction:column;gap:14px;}
  .pz-bar{display:grid;grid-template-columns:120px 1fr auto;align-items:center;gap:14px;}
  .pz-bar .lab{font-family:var(--font-body);font-weight:500;font-size:calc(15px/1.2*var(--font-scale));color:var(--muted);white-space:nowrap;}
  .pz-bar .track{position:relative;height:8px;background:rgba(255,255,255,.12);border-radius:6px;overflow:hidden;}
  .pz-bar .fill{height:100%;border-radius:6px;background-size:200% 100%;animation:m-spectrum 4s linear infinite;box-shadow:0 0 10px rgba(120,200,255,.4);}
  .pz-bar:nth-child(1) .fill{background:linear-gradient(90deg,var(--c1),var(--c2));}
  .pz-bar:nth-child(2) .fill{background:linear-gradient(90deg,var(--c2),var(--c3));}
  .pz-bar:nth-child(3) .fill{background:linear-gradient(90deg,var(--c3),var(--c4));}
  .pz-bar:nth-child(4) .fill{background:linear-gradient(90deg,var(--c4),var(--c5));}
  .pz-bar .val{font-family:var(--font-display);font-weight:700;font-size:calc(19px/1.2*var(--font-scale));color:var(--title);min-width:42px;text-align:right;}
  .pz-bar.down .fill{background:linear-gradient(90deg,var(--c5),#ff9bb0);}
  .pz-insight{padding:16px 22px;}
  .pz-insight p{font-family:var(--font-body);font-size:calc(17px/1.2*var(--font-scale));line-height:1.72;color:var(--muted);font-style:italic;margin:0;}
  .pz-insight p::before{content:"\2014";color:var(--c2);margin-right:8px;font-style:normal;}

  /* 对比 */
  .pz-cmp3 .chead{display:grid;grid-template-columns:92px 1fr 1fr 1fr;gap:10px;align-items:center;
    padding:0 0 12px;border-bottom:1px solid rgba(255,255,255,.18);margin-bottom:6px;}
  .pz-cmp3 .chead .ch{text-align:center;font-family:var(--font-display);font-weight:700;
    font-size:calc(16px/1.2*var(--font-scale));color:var(--title);letter-spacing:.04em;}
  .pz-cmp3 .chead .ch.dim{color:var(--muted-2);font-family:var(--font-credit);letter-spacing:.2em;font-size:calc(13px/1.2*var(--font-scale));text-transform:uppercase;}
  .pz-cmp3 .crow{display:grid;grid-template-columns:92px 1fr 1fr 1fr;gap:10px;align-items:center;padding:10px 0;}
  .pz-cmp3 .crow+.crow{border-top:1px solid rgba(255,255,255,.1);}
  .pz-cmp3 .cdim{font-family:var(--font-body);font-weight:500;font-size:calc(14px/1.2*var(--font-scale));color:var(--muted-2);}
  .pz-cmp3 .cell{text-align:center;font-family:var(--font-body);font-weight:500;font-size:calc(16px/1.2*var(--font-scale));color:var(--ink);
    padding:8px 6px;background:rgba(255,255,255,.05);border-radius:8px;}
  .pz-cmp3 .cell.best{color:#0a0c14;font-weight:800;border:none;
    background:var(--spectrum);background-size:220% 100%;animation:m-belt 6s linear infinite;box-shadow:0 0 16px rgba(120,200,255,.45);}

  /* 通知 */
  .pz-notice{padding:18px 24px;text-align:center;}
  .pz-notice p{font-family:var(--font-body);font-size:calc(18px/1.2*var(--font-scale));line-height:1.8;color:var(--ink);font-weight:400;margin:0;letter-spacing:.01em;}
  .pz-cta{padding:16px;text-align:center;border:1px solid transparent;border-radius:12px;
    background:linear-gradient(90deg,rgba(79,124,255,.16),rgba(34,211,197,.16),rgba(255,107,139,.16));
    border-color:rgba(255,255,255,.2);}
  .pz-cta-t{font-family:var(--font-credit);font-size:calc(17px/1.2*var(--font-scale));letter-spacing:.22em;text-transform:uppercase;
    background:var(--spectrum);-webkit-background-clip:text;background-clip:text;color:transparent;background-size:200% 100%;animation:m-belt 6s linear infinite;}
  .c-seal{width:54px;height:54px;margin:0 auto 14px;border-radius:50%;display:grid;place-items:center;color:#0a0c14;font-size:24px;
    background:var(--spectrum);background-size:220% 100%;animation:m-belt 6s linear infinite;
    box-shadow:0 0 18px rgba(120,200,255,.5);}
  .c-seal>span{display:block;}

  .pz-num{color:var(--c4);font-weight:700;font-family:var(--font-display);font-style:normal;}

  /* 入场 + 多色流光周期动效 */
  @keyframes m-fade{from{opacity:0;transform:translateY(24px);}to{opacity:1;transform:none;}}
  .pz-content > *{animation:m-fade .9s cubic-bezier(.2,.7,.2,1) both;}
  .pz-content > *:nth-child(1){animation-delay:.06s;}
  .pz-content > *:nth-child(2){animation-delay:.18s;}
  .pz-content > *:nth-child(3){animation-delay:.30s;}
  .pz-content > *:nth-child(4){animation-delay:.42s;}
  .pz-content > *:nth-child(5){animation-delay:.54s;}
  .pz-content > *:nth-child(n+6){animation-delay:.66s;}
  @keyframes m-belt{0%{background-position:0 0;}100%{background-position:200% 0;}}
  @keyframes m-spectrum{0%{background-position:0 0;}100%{background-position:200% 0;}}
  @keyframes m-frame{0%{background-position:0 0,0 0;}100%{background-position:0 0,240% 0;}}
  @keyframes m-sweep{0%{transform:translateX(-120%) skewX(-14deg);opacity:0;}20%{opacity:.5;}60%{opacity:.5;}100%{transform:translateX(220%) skewX(-14deg);opacity:0;}}
  @keyframes m-cardshine{0%{left:-60%;}55%{left:120%;}100%{left:120%;}}
  @keyframes m-rot{0%{transform:rotate(0deg);}100%{transform:rotate(360deg);}}
  @keyframes m-float{0%,100%{transform:translateY(0);}50%{transform:translateY(-9px);}}
  @keyframes d-drift{0%{background-position:0 0;}100%{background-position:0 160px;}}
  .pz-nomotion .pz-content > *{animation:none !important;}
  .pz-nomotion *{animation-play-state:paused !important;}'''


# ============================================================
# 酸性荧光绿设计（acid）：暗炭底 + 荧光青柠 #D4FF00
# 灵感：暗色极简 + 卡片化 + 细线分割 + 现代无衬线
# 视频可透出（遮罩极淡）
# ============================================================
ACID_LIME_FONT_LINK = """<link href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@400;500;600;700&family=Inter:wght@300;400;500;600;700;800;900&family=Noto+Sans+SC:wght@300;400;500;700;900&display=swap" rel="stylesheet" />"""

ACID_LIME_CSS = r'''  :root{
    --font-scale:1;
    --panel-color:255,255,255; --panel-alpha:.055; --panel-blur:14px;
    --panel:rgba(var(--panel-color), var(--panel-alpha));
    --bg-zoom:1.04;
    /* 酸性荧光绿：暗炭底 + 青柠 accent */
    --lime:#D4FF00; --lime-dim:#a8cc00; --lime-glow:rgba(212,255,0,.35);
    --charcoal:#0d0d0f; --charcoal-soft:#141418; --charcoal-card:#1a1a1e;
    --accent:var(--lime); --accent-ink:var(--lime);
    --up:var(--lime); --down:#FF5566; --risk:#FFAA22;
    --title:#F0F0F2; --title-stroke:0; --title-shadow:0 2px 28px rgba(0,0,0,.5);
    --panel-border:rgba(255,255,255,.09); --panel-radius:10px;
    --ink:#C8CAD0; --muted:rgba(160,165,175,.82); --muted-2:rgba(110,115,125,.55);
    --font-display:'Space Grotesk','Noto Sans SC',sans-serif;
    --font-body:'Inter','Noto Sans SC',sans-serif;
    --font-elegant:'Inter','Noto Sans SC',sans-serif;
    --font-credit:'Space Grotesk','Noto Sans SC',sans-serif;
  }
  *{box-sizing:border-box;margin:0;padding:0;}
  html,body{height:100%;overflow:hidden;background:var(--charcoal);font-family:var(--font-body);
    display:flex;align-items:center;justify-content:center;-webkit-font-smoothing:antialiased;}
  .poster{position:relative;width:684px;height:1216px;overflow:hidden;
    background:var(--charcoal) center/cover no-repeat;box-shadow:0 26px 90px rgba(0,0,0,.7);}
  #bgImage{position:absolute;inset:0;z-index:0;background-size:cover;background-position:center;display:none;
    transform:scale(var(--bg-zoom));transform-origin:center;}
  #bgVideos{position:absolute;inset:0;z-index:0;display:none;}
  #bgVideos video{position:absolute;inset:0;width:100%;height:100%;object-fit:cover;opacity:0;
    transition:opacity 1s ease;background:#000;transform:scale(var(--bg-zoom));transform-origin:center;}

  /* 极淡遮罩（视频必须透出） */
  .pz-ovl{position:absolute;inset:0;z-index:1;pointer-events:none;
    background:
      radial-gradient(110% 75% at 50% 45%, transparent 58%, rgba(13,13,15,.22) 100%),
      linear-gradient(180deg,rgba(13,13,15,.08) 0%,rgba(13,13,15,.06) 30%,rgba(13,13,15,.18) 78%,rgba(13,13,15,.40) 100%);}

  /* 顶部荧光绿细线（截图风格：section divider） */
  .pz-ovl::before{content:"";position:absolute;left:24px;right:24px;top:0;height:2px;
    background:var(--lime);box-shadow:0 0 12px var(--lime-glow);}
  /* 底部荧光绿细线 */
  .pz-ovl::after{content:"";position:absolute;left:24px;right:24px;bottom:0;height:2px;
    background:var(--lime);opacity:.65;box-shadow:0 0 8px var(--lime-glow);}

  /* 细线边框（四角微亮，非整圈） */
  .pz-frame{position:absolute;inset:16px;z-index:1;pointer-events:none;
    border:1px solid rgba(212,255,0,.12);border-radius:6px;}
  .pz-frame::before,.pz-frame::after{content:"";position:absolute;width:18px;height:18px;}
  .pz-frame::before{top:-1px;left:-1px;border-top:2px solid var(--lime);border-left:2px solid var(--lime);
    border-top-left-radius:6px;}
  .pz-frame::after{bottom:-1px;right:-1px;border-bottom:2px solid var(--lime);border-right:2px solid var(--lime);
    border-bottom-right-radius:6px;}

  /* 右上角序号徽章（截图"01"风格） */
  .pz-badge{position:absolute;top:22px;right:22px;z-index:3;pointer-events:none;
    font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));font-weight:700;
    color:var(--lime);letter-spacing:.15em;border:1.5px solid var(--lime);border-radius:4px;
    padding:4px 10px;opacity:.80;}

  /* 主扫光（极淡，不抢戏） */
  .pz-shine{position:absolute;top:0;left:0;width:45%;height:100%;z-index:1;pointer-events:none;
    background:linear-gradient(105deg,transparent 0%,rgba(212,255,0,.07) 42%,transparent 62%);
    opacity:0;animation:a-sweep 10s ease-in-out infinite;}

  /* 浮动装饰点（荧光绿小圆） */
  .pz-deco{position:absolute;z-index:1;pointer-events:none;}
  .pz-deco-dot{width:6px;height:6px;border-radius:50%;background:var(--lime);
    box-shadow:0 0 10px var(--lime-glow);}
  .pz-deco-dot.d1{top:28px;left:14%;animation:a-float 5s ease-in-out infinite;}
  .pz-deco-dot.d2{top:52px;right:12%;background:var(--lime-dim);animation:a-float 6s ease-in-out infinite .8s;}
  .pz-deco-dot.d3{bottom:36px;left:16%;background:var(--lime-dim);animation:a-float 5.5s ease-in-out infinite .4s;}
  .pz-deco-dot.d4{bottom:48px;right:14%;animation:a-float 4.8s ease-in-out infinite 1.2s;}

  .pz-content{position:relative;z-index:2;height:100%;padding:72px 44px 52px;
    display:flex;flex-direction:column;gap:16px;overflow:hidden;}

  /* 标题区：大写粗体 + 荧光绿 kicker + 细线分割 */
  .pz-head{text-align:left;padding:6px 0 20px;position:relative;}
  .pz-kicker{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));
    letter-spacing:.28em;text-transform:uppercase;font-weight:600;margin:0 0 18px;
    color:var(--lime);display:block;}
  .pz-h1{font-family:var(--font-display);font-weight:700;font-size:calc(52px/1.2*var(--font-scale));
    line-height:1.10;letter-spacing:-.01em;margin:0;color:var(--title);
    text-transform:uppercase;}
  .pz-h1 .row{display:block;}
  .pz-h1 .sub{display:block;margin-top:12px;font-family:var(--font-body);font-weight:400;
    font-size:calc(18px/1.2*var(--font-scale));letter-spacing:.02em;text-transform:none;
    color:var(--muted);line-height:1.5;}
  /* 标题下方荧光绿分割线 */
  .pz-head::after{content:"";position:absolute;left:0;bottom:0;width:64px;height:2.5px;
    background:var(--lime);border-radius:2px;box-shadow:0 0 10px var(--lime-glow);}

  /* 玻璃卡：暗炭底 + 极淡边框（截图 card 风格） */
  .pz-glass{position:relative;overflow:hidden;background:var(--panel);border:1px solid var(--panel-border);
    border-radius:var(--panel-radius);
    backdrop-filter:blur(var(--panel-blur));-webkit-backdrop-filter:blur(var(--panel-blur));
    box-shadow:0 10px 36px rgba(0,0,0,.35);}
  /* 卡内顶部荧光绿高光条（截图 card 顶条风格） */
  .pz-glass::before{content:"";position:absolute;top:0;left:0;right:0;height:2px;
    background:linear-gradient(90deg,var(--lime),var(--lime-dim), transparent);
    opacity:.55;}

  /* 引导文字 */
  .pz-lead{font-family:var(--font-elegant);font-size:calc(15px/1.2*var(--font-scale));
    line-height:1.68;color:var(--ink);padding:0 4px;}

  /* 要点列表（左侧荧光绿竖条标记） */
  .pz-points{display:flex;flex-direction:column;gap:10px;}
  .pz-pt{display:flex;align-items:flex-start;gap:12px;padding:10px 14px;
    background:rgba(255,255,255,.025);border-radius:8px;
    border-left:3px solid var(--lime);transition:background .25s;}
  .pz-pt:hover{background:rgba(212,255,0,.04);}
  .pz-no{font-family:var(--font-credit);font-size:calc(13px/1.2*var(--font-scale));
    font-weight:700;color:var(--lime);min-width:22px;flex-shrink:0;}
  .pz-pt p{font-size:calc(14px/1.2*var(--font-scale));line-height:1.56;color:var(--muted);margin:0;}

  /* 数据 KPI 卡片（网格，每卡带荧光绿顶标） */
  .pz-kpi{display:grid;grid-template-columns:1fr 1fr;gap:12px;}
  .pz-kpi .card{background:var(--charcoal-card);border:1px solid var(--panel-border);
    border-radius:var(--panel-radius);padding:16px 14px;position:relative;overflow:hidden;}
  .pz-kpi .card::after{content:"";position:absolute;top:0;left:0;right:0;height:2px;
    background:var(--lime);opacity:.45;}
  .pz-kpi .lbl{font-size:calc(11px/1.2*var(--font-scale));text-transform:uppercase;
    letter-spacing:.12em;color:var(--muted-2);margin-bottom:6px;}
  .pz-kpi .val{font-family:var(--font-display);font-size:calc(28px/1.2*var(--font-scale));
    font-weight:700;color:var(--title);}
  .pz-kpi .unit{font-size:calc(12px/1.2*var(--font-scale));color:var(--muted-2);margin-left:4px;}

  /* 数据进度条（荧光绿填充） */
  .pz-bar{margin:6px 0 0;}
  .pz-bar .track{height:4px;background:rgba(255,255,255,.08);border-radius:2px;overflow:hidden;}
  .pz-bar .fill{height:100%;background:var(--lime);border-radius:2px;
    box-shadow:0 0 8px var(--lime-glow);width:0;
    animation:a-fillgrow 1.4s ease-out .3s forwards;}

  /* 对比表格（VS 布局，最佳格荧光绿高亮） */
  .pz-cmp3{display:grid;grid-template-columns:1fr 1fr;gap:10px;}
  .pz-cmp3 .col{background:var(--charcoal-card);border:1px solid var(--panel-border);
    border-radius:var(--panel-radius);padding:14px 12px;position:relative;overflow:hidden;}
  .pz-cmp3 .col.best{border-color:rgba(212,255,0,.25);}
  .pz-cmp3 .col.best::before{content:"";position:absolute;top:0;left:0;right:0;height:2.5px;background:var(--lime);}
  .pz-cmp3 .chead{font-family:var(--font-credit);font-size:calc(14px/1.2*var(--font-scale));
    font-weight:700;color:var(--lime);margin-bottom:10px;text-transform:uppercase;letter-spacing:.08em;}
  .pz-cmp3 ul{list-style:none;padding:0;margin:0;}
  .pz-cmp3 li{font-size:calc(12.5px/1.2*var(--font-scale));line-height:1.62;
    color:var(--muted);padding:3px 0;display:flex;align-items:center;gap:8px;}
  .pz-cmp3 li::before{content:"";width:5px;height:5px;border-radius:50%;
    background:var(--lime-dim);flex-shrink:0;opacity:.6;}

  /* 引文块（左侧荧光绿引号装饰） */
  .pz-quote{padding:18px 20px;border-left:3px solid var(--lime);
    background:rgba(212,255,0,.03);border-radius:0 var(--panel-radius) var(--panel-radius) 0;
    position:relative;}
  .pz-quote q{font-family:var(--font-elegant);font-size:calc(15px/1.2*var(--font-scale));
    font-style:italic;line-height:1.64;color:var(--ink);}
  .pz-quote q::before{content:"\"";font-size:1.6em;color:var(--lime);line-height:0;
    vertical-align:-.2em;margin-right:4px;}

  /* 通知/CTA 卡（荧光绿按钮风格） */
  .pz-risk{padding:18px 20px;background:var(--charcoal-card);
    border:1px solid var(--panel-border);border-radius:var(--panel-radius);
    position:relative;overflow:hidden;}
  .pz-risk::before{content:"";position:absolute;top:0;left:0;right:0;height:2px;
    background:linear-gradient(90deg,var(--risk),var(--lime-dim));opacity:.5;}
  .pz-risk .cta{display:inline-block;margin-top:10px;padding:8px 20px;
    background:var(--lime);color:var(--charcoal);font-family:var(--font-credit);
    font-size:calc(12px/1.2*var(--font-scale));font-weight:700;
    letter-spacing:.1em;text-transform:uppercase;border-radius:5px;
    text-decoration:none;transition:all .2s;}
  .pz-risk .cta:hover{box-shadow:0 0 18px var(--lime-glow);transform:translateY(-1px);}

  /* 动画 */
  @keyframes a-sweep{0%,20%{opacity:0;left:-10%;}50%{opacity:1;}80%,100%{opacity:0;left:110%;}}
  @keyframes a-fillgrow{from{width:0;}to{width:var(--pct,70%);}}
  @keyframes a-float{0%,100%{transform:translateY(0);}50%{transform:translateY(-8px);}}
  .pz-nomotion .pz-content > *{animation:none !important;}
  .pz-nomotion *{animation-play-state:paused !important;}'''


ACID_LIME_VIEW = r'''const POSTER = {
  "width": 684, "height": 1216, "accent": "", "bgImage": "",
  "kicker": "DERIVATIVES · 场外期权",
  "title1": "个股场外",
  "title2": "期权怎么做",
  "subtitle": "一张图读懂参与路径与实操要点",
  "lead": "个股场外期权不是「买股票」的替代品，而是一套用有限权利金换取方向判断收益的工具。做对它，先厘清四个关键动作。",
  "points": [
    "开户准入：仅合格投资者或机构可通过券商柜台签约",
    "选标的：优先高流动性个股，避开冷门合约难平仓",
    "定策略：看涨买 Call，看跌买 Put，方向错了只亏权利金",
    "控风险：单笔权利金不超过本金「5%」，到期归零也不追保"
  ],
  "quote": "做对的前提，是先把最多亏多少钉死。",
  "risk": "个股场外期权仅面向合格投资者，杠杆放大盈亏。请充分认知风险，于正规券商办理。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var pts = (f.points || []).map(function(p,i){
    return '<div class="pz-pt"><div class="pz-no">'+esc(i+1)+'</div><p>'+esc(p)+'</p></div>';
  }).join('');
  content.innerHTML =
    '<div class="pz-badge">'+esc(tpl.toUpperCase())+'</div>'+
    headerHTML(f)+
    '<section class="pz-glass pz-points"><div class="pz-seclabel">核心步骤</div>'+pts+'</section>'+
    '<section class="pz-glass pz-quote"><q>'+esc(f.quote||'')+'</q></section>'+
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

ACID_LIME_DATA = r'''const POSTER = {
  "width": 684, "height": 1216, "accent": "", "bgImage": "",
  "kicker": "DATA · 成本结构",
  "title1": "场外期权",
  "title2": "资金账本",
  "subtitle": "每一分钱的去向",
  "lead": "以名义本金「100万」为例，看清楚成本结构中每一项的真实占比。",
  "points": [
    "权利金：「5万」= 入场门票，最大亏损上限",
    "名义本金：「100万」= 合约挂钩标的市值",
    "杠杆倍数：「20x」= 以小博大的放大器",
    "最大亏损：「5万」= 权利金全额，无需追加保证金"
  ],
  "quote": "杠杆是把双刃剑，收益放大的同时亏损也被等比放大。",
  "risk": "数据为示意，实际费率因标的不同而异。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var kpis = (f.points || []).slice(0,4).map(function(p,i){
    var m = p.match(/「(.+?)」/g)||[];
    var val = m[0]?m[0].replace(/[「」]/g,''): '--';
    var lbl = p.replace(/「.+?」/g,'').trim().replace(/[:：]\s*/,'：').split('：')[0] || ('指标'+(i+1));
    var pct = [72,58,85,45][i]||60;
    return '<div class="card"><div class="lbl">'+esc(lbl)+'</div><div class="val">'+esc(val)+'</div>'+
      '<div class="pz-bar"><div class="track"><div class="fill" style="--pct:'+pct+'%"></div></div></div></div>';
  }).join('');
  content.innerHTML =
    '<div class="pz-badge">'+esc(tpl.toUpperCase())+'</div>'+
    headerHTML(f)+
    '<section class="pz-glass"><div class="pz-seclabel">KPI 仪表盘</div>'+
      '<div class="pz-kpi">'+kpis+'</div>'+
      (f.lead?'<div class="pz-lead" style="margin-top:12px">'+esc(f.lead)+'</div>':'')+
    '</section>'+
    '<section class="pz-glass pz-quote"><q>'+esc(f.quote||'')+'</q></section>'+
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

ACID_LIME_COMPARE = r'''const POSTER = {
  "width": 684, "height": 1216, "accent": "", "bgImage": "",
  "kicker": "COMPARE · 同一敞口",
  "title1": "股票 vs 期货",
  "title2": "vs 期权",
  "subtitle": "同样「100万」敞口的四种路径",
  "lead": "同样的目标仓位，不同工具的资金效率与风险特征截然不同。",
  "points": [
    "股票：占资「100万」，亏损可能超过本金，无到期日",
    "期货：占资「12万」（10倍杠杆），需追保，强平风险高",
    "期权：占资「5万」（20倍杠杆），最大亏损=权利金，不追保"
  ],
  "quote": "工具没有好坏之分，只有适不适合当下的判断。",
  "risk": "对比为简化模型，实际情况更复杂。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var cols = (f.points||[]).map(function(p,i){
    var best = i===(f.points||[]).length-1;
    var items = p.split(/[,，]/).map(function(s){return '<li>'+esc(s.trim())+'</li>';}).join('');
    var title = p.split(/[:：]/)[0]||('方案'+(i+1));
    return '<div class="col'+(best?' best':'')+'"><div class="chead">'+
      esc(title)+(best?' <span style="font-size:10px;opacity:.6">BEST</span>':'')+
      '</div><ul>'+items+'</ul></div>';
  }).join('');
  content.innerHTML =
    '<div class="pz-badge">'+esc(tpl.toUpperCase())+'</div>'+
    headerHTML(f)+
    '<section class="pz-glass"><div class="pz-seclabel">横向对比</div>'+
      '<div class="pz-cmp3">'+cols+'</div>'+
    '</section>'+
    '<section class="pz-glass pz-quote"><q>'+esc(f.quote||'')+'</q></section>'+
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

ACID_LIME_NOTICE = r'''const POSTER = {
  "width": 684, "height": 1216, "accent": "", "bgImage": "",
  "kicker": "ACTION · 行动清单",
  "title1": "现在就",
  "title2": "开始行动",
  "subtitle": "从开户到下单的四步路径",
  "lead": "不要等到机会来了才准备工具。按以下清单逐一确认，确保你在正确的轨道上。",
  "points": [
    "第一步：确认自己属于合格投资者或机构身份",
    "第二步：联系正规券商柜台开通场外期权账户",
    "第三步：完成适当性评估与风险揭示书签署",
    "第四步：根据市场研判选择 Call/Put 策略入场"
  ],
  "quote": "先钉死最多亏多少，再谈能赚多少。",
  "risk": "场外期权属高风险衍生品，不适合所有投资者。请务必在充分认知风险后参与。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var pts = (f.points||[]).map(function(p,i){
    return '<div class="pz-pt"><div class="pz-no">'+esc((i<9?'0':''))+(i+1)+'</div><p>'+esc(p)+'</p></div>';
  }).join('');
  content.innerHTML =
    '<div class="pz-badge">'+esc(tpl.toUpperCase())+'</div>'+
    headerHTML(f)+
    '<section class="pz-glass pz-points"><div class="pz-seclabel">CHECKLIST</div>'+pts+'</section>'+
    '<section class="pz-risk">'+
      '<div style="font-family:var(--font-credit);font-size:calc(12px/1.2*var(--font-scale));'+
        'color:var(--lime);letter-spacing:.1em;text-transform:uppercase;margin-bottom:8px;">WARNING</div>'+
      '<p style="font-size:calc(13px/1.2*var(--font-scale));color:var(--muted);line-height:1.6;">'+esc(f.risk||'')+'</p>'+
      (f.quote?'<div class="cta">'+esc(f.quote)+'</div>':'')+
    '</section>';
  highlightNumbers(content);
  mountContent(content);
}'''

ACID_LIME_ELEMENTS = {"view": ACID_LIME_VIEW, "data": ACID_LIME_DATA, "compare": ACID_LIME_COMPARE, "notice": ACID_LIME_NOTICE}


DUOTONE_VIEW = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "场外衍生品 · 实操指南",
  "title1": "个股场外",
  "title2": "期权怎么做",
  "subtitle": "一张图读懂参与路径",
  "lead": "个股场外期权不是「买股票」的替代品，而是一套「用有限权利金，换取方向判断收益」的工具。做对它，先厘清四个动作：开户、选标的、定策略、控风险。",
  "points": [
    "开户准入：机构或合格投资者，通过券商柜台签约",
    "选标的：盯住高流动性个股，避免冷门合约难平仓",
    "定策略：看涨买 Call，看跌买 Put，方向错了只亏权利金",
    "控风险：单笔权利金不超过本金「5%」，绝不追保"
  ],
  "quote": "做对的前提，是先把「最多亏多少」钉死。",
  "risk": "个股场外期权仅面向合格投资者，杠杆放大盈亏，请充分认知风险。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var pts = (f.points || []).map(function (t, i) {
    return '<div class="pz-pt"><div class="pz-no"><span>' + (i + 1) + '</span></div><p>' + esc(t) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-lead"><div class="pz-seclabel">核心逻辑</div><p class="pz-lead-t">' + esc(f.lead || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">四步落地</div>' + pts + '</section>' +
    '<section class="pz-glass pz-quote"><p>' + esc(f.quote || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

DUOTONE_DATA = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "ACCENTS · 关键参数",
  "title1": "一笔期权",
  "title2": "的成本结构",
  "subtitle": "以「权利金 / 名义本金」透视杠杆",
  "kpis": [
    { "k": "权利金", "v": "5万", "warn": false },
    { "k": "名义本金", "v": "100万", "warn": false },
    { "k": "杠杆倍数", "v": "20x", "warn": false },
    { "k": "最大亏损", "v": "5万", "warn": true }
  ],
  "bars": [
    { "lab": "资金效率", "val": 95, "max": 100, "down": false },
    { "lab": "下行保护", "val": 90, "max": 100, "down": false },
    { "lab": "潜在收益", "val": 80, "max": 100, "down": false },
    { "lab": "复杂度", "val": 60, "max": 100, "down": true }
  ],
  "insight": "同样「100万」敞口，股票需满仓，期权只付「5万」权利金——亏有底、赚无边，但复杂度与流动性要求更高。",
  "risk": "示意数据，实际权利金随标的波动率与到期日浮动。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var kpis = (f.kpis || []).map(function (k) {
    return '<div class="pz-kpi card' + (k.warn ? ' warn' : '') + '"><div class="k">' + esc(k.k) + '</div><div class="v">' + esc(k.v) + '</div></div>';
  }).join('');
  var bars = (f.bars || []).map(function (b) {
    var pct = Math.max(4, Math.min(100, Math.round((b.val / b.max) * 100)));
    return '<div class="pz-bar' + (b.down ? ' down' : '') + '"><div class="lab">' + esc(b.lab) + '</div><div class="track"><div class="fill" style="width:' + pct + '%"></div></div><div class="val">' + esc(String(b.val)) + (b.suffix || '') + '</div></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-kpi">' + kpis + '</section>' +
    '<section class="pz-glass pz-bars"><div class="pz-seclabel">维度评分</div>' + bars + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">解读</div><p>' + esc(f.insight || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

DUOTONE_COMPARE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "VERSUS · 三种姿势",
  "title1": "股票",
  "title2": "期货 · 期权",
  "subtitle": "同一笔「100万」敞口怎么玩",
  "cols": [
    { "name": "股票", "tag": "满仓 · 现货" },
    { "name": "期货", "tag": "杠杆 · 追保" },
    { "name": "期权", "tag": "权利 · 封顶" }
  ],
  "rows": [
    { "dim": "占资", "a": "100万", "b": "10万", "c": "5万", "better": "c" },
    { "dim": "亏损上限", "a": "无上限", "b": "无上限", "c": "权利金", "better": "c" },
    { "dim": "是否追保", "a": "否", "b": "是", "c": "否", "better": "c" },
    { "dim": "收益弹性", "a": "1x", "b": "高", "c": "高", "better": "c" },
    { "dim": "入门门槛", "a": "低", "b": "中", "c": "高", "better": "a" }
  ],
  "note": "股票最稳但占资大；期货弹性高却会爆仓追保；期权用「5万」权利金锁死下行，适合想控风险又要弹性的玩家。",
  "risk": "仅为结构对比示意，不构成任何投资建议。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var cols = f.cols || [];
  var chead = '<div class="chead"><div class="ch dim">维度</div>' +
    cols.map(function (c) { return '<div class="ch">' + esc(c.name) + '</div>'; }).join('') + '</div>';
  function cell(val, key, best) { return '<div class="cell' + (best === key ? ' best' : '') + '">' + esc(val) + '</div>'; }
  var rows = (f.rows || []).map(function (r) {
    return '<div class="crow"><div class="cdim">' + esc(r.dim) + '</div>' +
      cell(r.a, 'a', r.better) + cell(r.b, 'b', r.better) + cell(r.c, 'c', r.better) + '</div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-cmp3">' + chead + rows + '</section>' +
    '<section class="pz-glass pz-insight"><div class="pz-seclabel">小结</div><p>' + esc(f.note || '') + '</p></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

DUOTONE_NOTICE = r'''const POSTER = {
  "width": 684,
  "height": 1216,
  "accent": "",
  "bgImage": "",
  "kicker": "ACTION · 行动指引",
  "title1": "现在",
  "title2": "该怎么做",
  "subtitle": "把「怎么做」落成一张清单",
  "notice": "想真正上手个股场外期权，别急着下单——先把资格、标的、策略、风控四件事一次理清，再让每一笔权利金都花得有边界。",
  "benefits": [
    "验资格：确认是合格投资者并完成券商签约",
    "筛标的：只选高流动性、低跳空个股合约",
    "定策略：方向明确才买，模糊就观望",
    "设止损：权利金即最大亏损，提前写进纪律"
  ],
  "cta": "先钉死「最多亏多少」· 再谈「能赚多少」",
  "risk": "个股场外期权杠杆高、流动性差异大，请于正规券商办理并自担风险。"
  };
function render() {
  var f = POSTER;
  poster.style.width = (f.width || 684) + 'px';
  poster.style.height = (f.height || 1216) + 'px';
  poster.className = 'poster tpl-' + tpl;
  applyCustomCss(f);
  var content = document.createElement('div');
  content.className = 'pz-content tpl-' + tpl;
  if (f.accent) { content.style.setProperty('--accent', f.accent); content.style.setProperty('--accent-ink', f.accent); }
  if (f.customHtml) { content.innerHTML = f.customHtml; highlightNumbers(content); mountContent(content); return; }
  var benefits = (f.benefits || []).map(function (b, i) {
    return '<div class="pz-pt"><div class="pz-no"><span>' + (i + 1) + '</span></div><p>' + esc(b) + '</p></div>';
  }).join('');
  content.innerHTML =
    headerHTML(f) +
    '<section class="pz-glass pz-notice"><div class="c-seal"><span>&#9733;</span></div><p>' + esc(f.notice || '') + '</p></section>' +
    '<section class="pz-glass pz-points"><div class="pz-seclabel">四件事清单</div>' + benefits + '</section>' +
    '<section class="pz-glass pz-cta"><div class="pz-cta-t">' + esc(f.cta || '') + '</div></section>' +
    riskHTML(f);
  highlightNumbers(content);
  mountContent(content);
}'''

DUOTONE_ELEMENTS = {"view": DUOTONE_VIEW, "data": DUOTONE_DATA, "compare": DUOTONE_COMPARE, "notice": DUOTONE_NOTICE}

# 多色光谱设计：复用 duotone 的 DOM 版式（.pz-* 类名一致），仅由 MULTICOLOR_CSS 重新着色/加流光
MULTICOLOR_ELEMENTS = {"view": DUOTONE_VIEW, "data": DUOTONE_DATA, "compare": DUOTONE_COMPARE, "notice": DUOTONE_NOTICE}


# ============================================================
# 从参考模板抽取「共享组件 CSS / 共享 JS」（与工具当前实现保持同步）
# ============================================================
def read_text(path):
    with open(path, encoding="utf-8") as fh:
        return fh.read()


def extract_style_inner(html):
    m = re.search(r"<style>([\s\S]*?)</style>", html)
    return m.group(1) if m else ""


def shared_css(style_inner):
    """去掉 .tpl-* 皮肤块（其在 style 末尾），保留全部 .pz-* 组件规则 + 动画。"""
    idx = style_inner.find("\n.tpl-")
    if idx == -1:
        idx = style_inner.find(".tpl-")
    if idx != -1:
        return style_inner[:idx].rstrip() + "\n"
    return style_inner.rstrip() + "\n"


def get_inline_script(html):
    for m in re.finditer(r"<script>([\s\S]*?)</script>", html):
        body = m.group(1)
        if "var tpl" in body or "function render" in body:
            return body
    return ""


def shared_js(inline):
    """取 var tpl 之前的共享 JS（含 poster/bgImageEl/bgVideosEl 变量与 6 个工具函数）。"""
    idx = inline.find("var tpl")
    if idx == -1:
        idx = inline.find("const POSTER")
    if idx == -1:
        return inline
    return inline[:idx].rstrip() + "\n"


def extract_skin_block(html):
    """抽取 .tpl-* 皮肤块（含其下所有规则，直至 </style>）。"""
    si = html.find("<style>")
    ei = html.find("</style>", si)
    if si == -1 or ei == -1:
        return ""
    style = html[si:ei]
    idx = style.find("\n.tpl-")
    if idx == -1:
        idx = style.find(".tpl-")
    if idx == -1:
        return ""
    return style[idx:].strip()


# ============================================================
# 调色板 -> 皮肤块
# ============================================================
def format_skin(skin, p):
    L = []
    L.append(".tpl-%s{" % skin)
    L.append("  --accent:%s; --accent-ink:%s; --up:%s; --down:%s; --risk:%s;" % (
        p["accent"], p.get("accent_ink", p["accent"]), p.get("up", p["accent"]),
        p.get("down", "#ff8a8a"), p.get("risk", p.get("down", "#ff8a8a"))))
    L.append("  --title:%s; --title-stroke:%s; --title-shadow:%s;" % (
        p["title"], p.get("title_stroke", "2px rgba(8,11,18,.62)"),
        p.get("title_shadow", "0 3px 16px rgba(0,0,0,.5)")))
    L.append("  --panel-border:%s; --panel-radius:%s;" % (
        p["panel_border"], p.get("panel_radius", "16px")))
    L.append("  --ink:%s; --muted:%s; --muted-2:%s;" % (p["ink"], p["muted"], p["muted_2"]))
    L.append("  --font-display:%s; --font-body:%s;" % (
        p.get("font_display", "var(--serif)"), p.get("font_body", "var(--sans)")))
    L.append("  --grade-stop-0:%s; --grade-stop-26:%s; --grade-stop-72:%s; --grade-stop-100:%s; --grade-grain:%s;" % (
        p["grade_stop_0"], p["grade_stop_26"], p["grade_stop_72"], p["grade_stop_100"],
        p.get("grade_grain", ".07")))
    L.append("  --frame-line:%s; --frame-glow:%s; --shine:%s;" % (
        p["frame_line"], p["frame_glow"], p["shine"]))
    L.append("}")
    # 与 gold/purple 一致的标题下划线装饰
    L.append(".tpl-%s .pz-head{position:relative;}" % skin)
    L.append(".tpl-%s .pz-head::after{content:\"\";position:absolute;left:4px;bottom:-6px;width:64px;height:2px;"
             "background:linear-gradient(90deg,var(--accent),transparent);}" % skin)
    extra = p.get("extra_skin_css")
    if extra:
        L.append(extra.strip())
    return "\n".join(L)


def read_palette(path, skin_default):
    """返回 (skin, skin_block)。支持 .json（结构化调色板）与 .css（原始 .tpl-* 规则）。"""
    if path.lower().endswith(".css"):
        text = read_text(path).strip()
        m = re.search(r"\.tpl-([A-Za-z0-9_-]+)\s*\{", text)
        skin = m.group(1) if m else skin_default
        return skin, text
    p = json.loads(read_text(path))
    skin = p.get("skin", skin_default)
    return skin, format_skin(skin, p)


# ============================================================
# 组装单个模板
# ============================================================
def build_template(tpl_name, skin_block, extra_css, poster_render, shared_css_text, shared_js_text, font_links=""):
    skin_block = skin_block.strip()
    extra = (extra_css or "").strip()
    css_tail = (skin_block + "\n" + extra + "\n") if extra else (skin_block + "\n")
    head = HEAD + (font_links or "")
    html = (head + "\n<style>\n" + shared_css_text + css_tail + "</style>\n</head>\n<body>\n"
            + POSTER_DOM + '\n<script src="/app/html-to-image.js?v=2"></script>\n<script>\n'
            + shared_js_text + "var tpl = '%s';\n" % tpl_name + poster_render.rstrip() + "\n"
            + FIT_BRIDGE + "</script>\n" + FOOTER)
    return html


# ============================================================
# serve.py 标签注册（让工作室「查看模板」显示中文标签）
# ============================================================
def serve_py_path():
    d = SCRIPT_DIR
    for _ in range(8):
        cand = os.path.join(d, "tool", "serve.py")
        if os.path.isfile(cand):
            return cand
        d = os.path.dirname(d)
    return None


def register_label(varname, key, label):
    path = serve_py_path()
    if not path or not os.path.isfile(path):
        print("  [提示] 未定位 serve.py，跳过 %s 标签注册（不影响模板使用）。" % varname)
        return False
    s = read_text(path)
    m = re.search(r"(%s = \{)([\s\S]*?)(\})" % re.escape(varname), s)
    if not m:
        return False
    body = m.group(2)
    if ('"%s"' % key) in body:
        return False  # 已存在
    newbody = ' "%s": "%s",%s' % (key, label, body)
    s2 = s[:m.start()] + m.group(1) + newbody + m.group(3) + s[m.end():]
    with open(path, "w", encoding="utf-8") as fh:
        fh.write(s2)
    return True


# ============================================================
# 目录 / 编号
# ============================================================
def resolve_templates_dir(out_dir):
    if out_dir:
        d = os.path.abspath(out_dir)
        if not os.path.isdir(d):
            sys.exit("模板目录不存在: %s" % d)
        return d
    d = SCRIPT_DIR
    for _ in range(8):
        cand = os.path.join(d, "tool", "templates")
        if os.path.isdir(cand):
            return cand
        d = os.path.dirname(d)
    sys.exit("找不到 tool/templates 目录，请用 --out-dir 指定。")


def next_suite(templates_dir):
    used = set()
    for fn in os.listdir(templates_dir):
        m = re.match(r"template_(\d{2})_\d{2}\.html$", fn)
        if m:
            used.add(int(m.group(1)))
    nxt = max(used) + 1 if used else 1
    return "%02d" % nxt


# ============================================================
# 校验（复刻 serve.py / build_poster.py 的关键正则，确保「可解析」）
# ============================================================
TPL_NAME_RE = re.compile(r"^template_(\d{2})_(\d{2})\.html$")
POSTER_BLOCK_RE = re.compile(r"const POSTER = \{[\s\S]*?\n  \};")


def verify_file(path):
    html = read_text(path)
    fn = os.path.basename(path)
    ok = True
    msgs = []
    if not TPL_NAME_RE.match(fn):
        ok = False; msgs.append("文件名不符合 template_XX_YY.html")
    if "const POSTER = {" not in html or not POSTER_BLOCK_RE.search(html):
        ok = False; msgs.append("缺少可被 build_poster 替换的 const POSTER = {...};（需以 '  };' 收尾）")
    if "window.__poster = {" not in html:
        ok = False; msgs.append("缺少 window.__poster 桥")
    if "/app/poster-bridge.js" not in html:
        ok = False; msgs.append("缺少 /app/poster-bridge.js 引用")
    if "--font-scale" not in html or "--bg-zoom" not in html or "--panel-color" not in html:
        ok = False; msgs.append("缺少调参 CSS 变量（--font-scale/--bg-zoom/--panel-*）")
    return ok, msgs


# ============================================================
# 命令
# ============================================================
def cmd_suite(args):
    tdir = resolve_templates_dir(args.out_dir)
    ref = args.ref or "01"
    ref_path = os.path.join(tdir, "template_%s_01.html" % ref)
    if not os.path.isfile(ref_path):
        sys.exit("参考套件文件不存在: %s（用 --ref 指定已存在的套件号）" % ref_path)
    ref_html = read_text(ref_path)
    js_text = shared_js(get_inline_script(ref_html))  # 共享 JS（esc/highlightNumbers/applyCustomCss/headerHTML/riskHTML/mountContent）始终取自参考套件
    if args.design == "game":
        # 游戏大作设计：完整重写组件 CSS + 版式，忽略外部 extra_css
        css_text = GAME_CSS
        extra = ""
    elif args.design == "cinema":
        # 电影大片设计：片头/片尾字幕风 + 特色字体，完整重写组件 CSS + 版式
        css_text = CINEMA_CSS
        extra = ""
    elif args.design == "duotone":
        # 黑金双色经典 + 流光特效设计：完整重写组件 CSS + 版式
        css_text = DUOTONE_CSS
        extra = ""
    elif args.design == "multicolor":
        # 经典多色光谱设计：完整重写组件 CSS + 版式（复用 duotone 的 .pz-* 版式）
        css_text = MULTICOLOR_CSS
        extra = ""
    elif args.design == "acid":
        # 酸性荧光绿设计：暗炭底+青柠#D4FF00，极简卡片化+细线分割
        css_text = ACID_LIME_CSS
        extra = ""
    else:
        css_text = shared_css(extract_style_inner(ref_html))
        extra = read_text(args.extra_css) if args.extra_css else ""

    skin, skin_block = read_palette(args.palette, args.skin)
    suite = args.suite or next_suite(tdir)
    head_extra = MULTICOLOR_FONT_LINK if args.design in ("cinema", "duotone", "multicolor") else (ACID_LIME_FONT_LINK if args.design == "acid" else "")

    created = []
    for elem in ("view", "data", "compare", "notice"):
        if args.design == "game":
            pr = GAME_ELEMENTS[elem]
        elif args.design == "cinema":
            pr = CINEMA_ELEMENTS[elem]
        elif args.design == "duotone":
            pr = DUOTONE_ELEMENTS[elem]
        elif args.design == "multicolor":
            pr = MULTICOLOR_ELEMENTS[elem]
        elif args.design == "acid":
            pr = ACID_LIME_ELEMENTS[elem]
        else:
            pr = ELEMENTS[elem]
        html = build_template(skin, skin_block, extra, pr, css_text, js_text, head_extra)
        fname = "template_%s_%s.html" % (suite, ELEM_TO_TYPE[elem])
        fpath = os.path.join(tdir, fname)
        with open(fpath, "w", encoding="utf-8") as fh:
            fh.write(html)
        created.append(fpath)

    if args.register:
        done = register_label("_TPL_SUITE", suite, args.label or skin)
        if done:
            print("  已注册套件标签: %s -> %s" % (suite, args.label or skin))

    print("生成套件 %s（皮肤 %s）共 %d 个模板：" % (suite, skin, len(created)))
    for f in created:
        ok, msgs = verify_file(f)
        flag = "OK" if ok else "FAIL(" + "; ".join(msgs) + ")"
        print("  [%s] %s" % (flag, os.path.basename(f)))
    print("提示：重启 serve.py 后，工作室「查看模板」即可见此套件；套件号 %s。" % suite)


def cmd_element(args):
    tdir = resolve_templates_dir(args.out_dir)

    # 皮肤来源：优先 --palette；否则复用 --suite 的皮肤块
    if args.palette:
        skin, skin_block = read_palette(args.palette, args.skin)
    elif args.suite:
        ref_path = os.path.join(tdir, "template_%s_01.html" % args.suite)
        if not os.path.isfile(ref_path):
            sys.exit("参考套件文件不存在: %s" % ref_path)
        skin_block = extract_skin_block(read_text(ref_path))
        m = re.search(r"\.tpl-([A-Za-z0-9_-]+)\s*\{", skin_block)
        skin = m.group(1) if m else (args.skin or "custom")
    else:
        sys.exit("必须提供 --palette <调色板> 或 --suite <套件号> 以决定皮肤。")

    # 版式来源
    if args.type in ("01", "02", "03", "04") and not args.render:
        if args.design == "game":
            pr = GAME_ELEMENTS[TYPE_TO_ELEM[args.type]]
        elif args.design == "cinema":
            pr = CINEMA_ELEMENTS[TYPE_TO_ELEM[args.type]]
        elif args.design == "duotone":
            pr = DUOTONE_ELEMENTS[TYPE_TO_ELEM[args.type]]
        elif args.design == "multicolor":
            pr = MULTICOLOR_ELEMENTS[TYPE_TO_ELEM[args.type]]
        elif args.design == "acid":
            pr = ACID_LIME_ELEMENTS[TYPE_TO_ELEM[args.type]]
        else:
            pr = ELEMENTS[TYPE_TO_ELEM[args.type]]
    elif args.render:
        pr = read_text(args.render)
        if "const POSTER" not in pr or "function render" not in pr:
            sys.exit("--render 片段必须包含 const POSTER = {...}; 与 function render(){...}。")
    else:
        sys.exit("type %s 超出内置 4 型，必须提供 --render <片段文件>。" % args.type)

    suite = args.suite or next_suite(tdir)
    ttype = args.type
    fname = "template_%s_%s.html" % (suite, ttype)
    fpath = os.path.join(tdir, fname)

    # 组件 CSS / JS 来源：game 设计用 GAME_CSS；否则复用参考套件组件 CSS
    ref_suite = args.suite or (args.ref or "01")
    ref_path = os.path.join(tdir, "template_%s_01.html" % ref_suite)
    if not os.path.isfile(ref_path):
        ref_path = os.path.join(tdir, "template_01_01.html")
    ref_html = read_text(ref_path)
    js_text = shared_js(get_inline_script(ref_html))
    if args.design == "game":
        css_text = GAME_CSS
        extra = ""
    elif args.design == "cinema":
        css_text = CINEMA_CSS
        extra = ""
    elif args.design == "duotone":
        css_text = DUOTONE_CSS
        extra = ""
    elif args.design == "multicolor":
        css_text = MULTICOLOR_CSS
        extra = ""
    elif args.design == "acid":
        css_text = ACID_LIME_CSS
        extra = ""
    else:
        css_text = shared_css(extract_style_inner(ref_html))
        extra = read_text(args.extra_css) if args.extra_css else ""
    head_extra = MULTICOLOR_FONT_LINK if args.design in ("cinema", "duotone", "multicolor") else (ACID_LIME_FONT_LINK if args.design == "acid" else "")

    html = build_template(skin, skin_block, extra, pr, css_text, js_text, head_extra)
    with open(fpath, "w", encoding="utf-8") as fh:
        fh.write(html)

    if args.type_label and int(ttype) > 4:
        done = register_label("_TPL_TYPE", ttype, args.type_label)
        if done:
            print("  已注册元素标签: %s -> %s" % (ttype, args.type_label))

    ok, msgs = verify_file(fpath)
    flag = "OK" if ok else "FAIL(" + "; ".join(msgs) + ")"
    print("生成单元素模板 [%s] %s（套件 %s / 皮肤 %s / type %s）" % (flag, fname, suite, skin, ttype))


def main():
    ap = argparse.ArgumentParser(description="海报模板生成器（create_template）")
    sub = ap.add_subparsers(dest="cmd")

    s = sub.add_parser("suite", help="生成整套件 4 元素（view/data/compare/notice）")
    s.add_argument("--skin", default="custom", help="皮肤标识（即 .tpl-<skin>，如 teal）")
    s.add_argument("--label", default="", help="工作室显示的中文套件名（如 青）")
    s.add_argument("--palette", required=True, help="调色板 .json 或 .css（定义 .tpl-* 配色）")
    s.add_argument("--ref", default="01", help="参考套件号，复用其组件 CSS/JS（默认 01）")
    s.add_argument("--design", default="skin", choices=["skin", "game", "cinema", "duotone", "multicolor", "acid"],
                   help="skin=仅换肤；game=游戏大作设计；cinema=电影大片片头/片尾字幕风（特色字体）；duotone=黑金双色经典+流光特效；multicolor=经典多色光谱+流光特效；acid=酸性荧光绿（暗炭底+青柠#D4FF00，极简卡片化）")
    s.add_argument("--suite", default="", help="指定套件号（默认自动取下一个空闲号）")
    s.add_argument("--extra-css", default="", help="追加到该套件每个模板 <style> 的额外 CSS（game 设计忽略）")
    s.add_argument("--out-dir", default="", help="tool/templates 目录（默认自动定位）")
    s.add_argument("--no-register", dest="register", action="store_false",
                   help="不修改 serve.py 的 _TPL_SUITE 标签")
    s.set_defaults(register=True, func=cmd_suite)

    e = sub.add_parser("element", help="生成单元素模板（内置 4 型或自定义 render）")
    e.add_argument("--suite", default="", help="目标套件号（默认自动取下一个空闲号）")
    e.add_argument("--type", required=True, help="元素号：01 观点/02 数据/03 对比/04 通知/05+ 自定义")
    e.add_argument("--type-label", default="", help="工作室显示的中文元素名（type>04 时建议提供）")
    e.add_argument("--palette", default="", help="调色板 .json/.css（与 --suite 二选一决定皮肤）")
    e.add_argument("--skin", default="custom", help="皮肤标识（palette.css 可省略）")
    e.add_argument("--render", default="", help="自定义版式片段文件（含 const POSTER + function render）")
    e.add_argument("--ref", default="01", help="复用组件 CSS/JS 的参考套件（默认 01）")
    e.add_argument("--design", default="skin", choices=["skin", "game", "cinema", "duotone", "multicolor", "acid"],
                   help="skin=仅换肤；game=游戏大作设计；cinema=电影大片片头/片尾字幕风（特色字体）；duotone=黑金双色经典+流光特效；multicolor=经典多色光谱+流光特效；acid=酸性荧光绿（暗炭底+青柠#D4FF00）")
    e.add_argument("--extra-css", default="", help="追加到该模板 <style> 的额外 CSS（game 设计忽略）")
    e.add_argument("--out-dir", default="", help="tool/templates 目录（默认自动定位）")
    e.add_argument("--no-register", dest="register", action="store_false",
                   help="不修改 serve.py 的 _TPL_TYPE 标签")
    e.set_defaults(register=True, func=cmd_element)

    args = ap.parse_args()
    if not args.cmd:
        ap.print_help()
        sys.exit(1)
    args.func(args)


if __name__ == "__main__":
    main()
