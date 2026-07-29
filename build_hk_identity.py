# -*- coding: utf-8 -*-
"""用 /poster-9x16 的 free 模板生成「为什么要办理中国香港身份」海报。
文案遵循 /copy-rewriter：数字「」高亮、分点列表、金句 + 风险。"""
import json, os, subprocess, sys

PY = r"C:\Users\yinga\.workbuddy\binaries\python\versions\3.13.12\python.exe"
BUILD = r"D:\Videocut\.workbuddy\skills\poster-9x16\assets\build_poster.py"

customCss = '''
.pz-content{
  padding:54px 46px 60px;
  background:linear-gradient(165deg,#f8f4ec 0%, #efe6d4 100%);
  color:#16243b;
  font-family:-apple-system,BlinkMacSystemFont,"PingFang SC","Microsoft YaHei",sans-serif;
  justify-content:flex-start;
}
.pz-num{ color:#b8893b; font-weight:700; }
.hk-eyebrow{ font-size:18px; letter-spacing:4px; color:#b8893b; font-weight:600; }
.hk-title{ font-size:62px; line-height:1.12; font-weight:800; color:#15233b; margin:14px 0 0; letter-spacing:1px; }
.hk-sub{ font-size:21px; line-height:1.5; color:#5b6478; margin-top:16px; }
.hk-rule{ height:3px; width:64px; background:linear-gradient(90deg,#b8893b,#e6c178); margin:22px 0 24px; border-radius:2px; }
.hk-card{ margin-bottom:16px; padding:15px 18px 15px 20px; background:rgba(255,255,255,.55); border-left:4px solid #b8893b; border-radius:0 12px 12px 0; }
.hk-h{ font-size:23px; font-weight:700; color:#15233b; margin-bottom:8px; }
.hk-li{ font-size:19px; line-height:1.55; color:#3a4458; margin:5px 0; }
.hk-quote{ margin-top:18px; font-size:22px; line-height:1.5; font-weight:700; color:#b8893b; border-top:1px solid rgba(184,137,59,.35); padding-top:16px; }
.hk-risk{ margin-top:14px; font-size:13.5px; line-height:1.55; color:#8a90a0; }
'''

customHtml = '''
<div class="hk-eyebrow">高净值家庭的第二身份</div>
<h1 class="hk-title">为什么要办理<br>中国香港身份</h1>
<div class="hk-sub">不是多一本护照，而是给资产与教育<br>多开一扇低税 · 高自由 · 近名校的窗</div>
<div class="hk-rule"></div>

<div class="hk-card">
  <div class="hk-h">教育 · 多一条升学赛道</div>
  <div class="hk-li">华侨生联考：最低「400」分冲内地「985/211」，录取线低「100–200」分</div>
  <div class="hk-li">香港 DSE：一考通「132」所内地高校 + 海外名校</div>
  <div class="hk-li">持港身份读国际学校，免"外籍"门槛</div>
</div>

<div class="hk-card">
  <div class="hk-h">税务 · 钱更多留在口袋</div>
  <div class="hk-li">薪俸税封顶仅「15%」，无资本增值税、无遗产税</div>
  <div class="hk-li">企业利得税首「200 万」利润仅「8.25%」</div>
  <div class="hk-li">对比内地个税最高「45%」：同「100 万」年薪到手差「20 万+」</div>
</div>

<div class="hk-card">
  <div class="hk-h">身份 · 出行与通行</div>
  <div class="hk-li">特区护照免签「171」个国家/地区</div>
  <div class="hk-li">可保留内地户口："双身份"并行，不二选一</div>
  <div class="hk-li">公立医疗完善，开支远低于私立</div>
</div>

<div class="hk-quote">内地给你根基，香港给你窗口——两张牌一起打，才是标配。</div>

<div class="hk-risk">提示：通常需满足在港通常居住「7 年」等条件，政策以官方最新为准；本文仅作信息整理，不构成任何投资或移民建议。</div>
'''

POSTER = {
    "width": 684,
    "height": 1216,
    "bgImage": "",
    "customCss": customCss,
    "customHtml": customHtml
}

name = "poster_hk_identity"
json_path = os.path.join(r"D:\Videocut", "poster-contents", name + ".json")
with open(json_path, "w", encoding="utf-8") as f:
    json.dump(POSTER, f, ensure_ascii=False, indent=2)

r = subprocess.run([PY, BUILD, "--name", name, "--content", json_path],
                   capture_output=True, text=True, encoding="utf-8")
print(r.stdout)
print(r.stderr)
sys.exit(r.returncode)
