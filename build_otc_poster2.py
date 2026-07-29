# -*- coding: utf-8 -*-
"""组装场外期权爆仓风险科普海报的 POSTER.json（自由风格：customCss + customHtml）。"""
import json, os

custom_css = """
.pz-content{
  justify-content:flex-start;
  padding:48px 44px 172px;
  background:
    radial-gradient(120% 70% at 50% -8%, rgba(214,69,60,.08), transparent 52%),
    radial-gradient(90% 55% at 85% 112%, rgba(176,133,43,.10), transparent 60%),
    linear-gradient(160deg,#fbf9f4 0%,#f5f1e8 55%,#fbf9f4 100%);
  color:#22262e;
  font-family:"Noto Serif SC","Songti SC",STSong,serif;
  overflow:hidden;
}
.pz-content::before{
  content:"";position:absolute;inset:0;z-index:0;
  background-image:linear-gradient(rgba(34,38,46,.05) 1px,transparent 1px),
    linear-gradient(90deg,rgba(34,38,46,.05) 1px,transparent 1px);
  background-size:46px 46px;
  -webkit-mask-image:radial-gradient(80% 70% at 50% 26%,#000,transparent 82%);
  mask-image:radial-gradient(80% 70% at 50% 26%,#000,transparent 82%);
  opacity:.5;
}
.pz-content > *{position:relative;z-index:1;}
@keyframes pz-rise{from{opacity:0;transform:translateY(18px);}to{opacity:1;transform:none;}}
.kick,.ttl,.sub,.cmp,.rule,.foot{animation:pz-rise .7s both;}
.kick{animation-delay:.05s}.ttl{animation-delay:.13s}.sub{animation-delay:.21s}
.cmp{animation-delay:.31s}.rule{animation-delay:.42s}.foot{animation-delay:.54s}
.kick{font-family:"PingFang SC","Microsoft YaHei",sans-serif;font-size:21px;letter-spacing:5px;color:#b0852b;opacity:.95;margin-bottom:16px;}
.ttl{font-size:66px;line-height:1.14;font-weight:800;margin:0 0 12px;letter-spacing:1px;}
.ttl .red{color:#d6453c;}
.ttl .q{color:#b0852b;}
.sub{font-family:"PingFang SC",sans-serif;font-size:26px;line-height:1.5;color:#3a4250;margin:0 0 26px;}
.cmp{display:flex;flex-direction:column;gap:14px;margin-bottom:26px;}
.crow{display:flex;gap:14px;align-items:stretch;border-radius:16px;padding:18px 20px;}
.crow .tag{flex:0 0 64px;display:flex;align-items:center;justify-content:center;font-family:"PingFang SC",sans-serif;font-size:24px;font-weight:800;border-radius:12px;}
.buy{background:linear-gradient(160deg,rgba(42,157,106,.12),rgba(42,157,106,.04));border:1px solid rgba(42,157,106,.32);}
.buy .tag{background:rgba(42,157,106,.16);color:#1e8a5f;}
.sell{background:linear-gradient(160deg,rgba(214,69,60,.12),rgba(214,69,60,.04));border:1px solid rgba(214,69,60,.28);}
.sell .tag{background:rgba(214,69,60,.14);color:#d6453c;}
.crow .body{font-family:"PingFang SC",sans-serif;font-size:21px;line-height:1.6;color:#2d3748;}
.crow .body b{color:#1f2329;}
.rule{display:flex;gap:14px;align-items:flex-start;margin-bottom:14px;}
.rule .n{flex:0 0 38px;height:38px;border-radius:50%;background:#b0852b;color:#fff;display:flex;align-items:center;justify-content:center;font-family:"PingFang SC",sans-serif;font-size:20px;font-weight:800;}
.rule .t{font-family:"PingFang SC",sans-serif;font-size:22px;line-height:1.5;color:#2d3748;}
.rule .t b{color:#1f2329;}
.foot{font-family:"PingFang SC",sans-serif;font-size:18px;color:#8a94a6;margin-top:auto;padding-top:20px;letter-spacing:.5px;border-top:1px dashed rgba(176,133,43,.3);}
"""

custom_html = """
<div class="kick">场外期权 · 风险科普</div>
<h1 class="ttl">场外期权<br>会<span class="red">爆仓</span><span class="q">吗？</span></h1>
<p class="sub">关键看你是<span style="color:#1e8a5f;font-weight:700">买方</span>，还是<span style="color:#d6453c;font-weight:700">卖方</span></p>

<div class="cmp">
  <div class="crow buy"><div class="tag">买方</div><div class="body">付<b>权利金</b>买"权利"，行情不利最多亏权利金，<b>不追加、不爆仓</b></div></div>
  <div class="crow sell"><div class="tag">卖方</div><div class="body">收权利金但要<b>保证金</b>，波动大需追保，不足则<b>强平＝爆仓</b></div></div>
</div>

<div class="rule"><div class="n">1</div><div class="t"><b>先搞懂再开仓</b>：合约规则、行权、盈亏结构学透</div></div>
<div class="rule"><div class="n">2</div><div class="t"><b>风控优先于收益</b>：设止损、控仓位、勿集中</div></div>
<div class="rule"><div class="n">3</div><div class="t"><b>盯盘要勤快</b>：看走势与保证金占用，及时调整</div></div>

<div class="foot">卖方＝"保险公司"，收了保费就担赔付风险 · 敬畏保证金、敬畏仓位</div>
"""

poster = {
    "width": 684,
    "height": 1216,
    "bgImage": "",
    "customCss": custom_css,
    "customHtml": custom_html,
}

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "poster-contents", "poster_otc2.json")
with open(out, "w", encoding="utf-8") as f:
    json.dump(poster, f, ensure_ascii=False, indent=2)
print("written:", out)
