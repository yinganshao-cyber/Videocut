# -*- coding: utf-8 -*-
"""组装场外期权普及海报的 POSTER.json（自由风格：customCss + customHtml）。"""
import json, os

custom_css = """
.pz-content{
  justify-content:flex-start;
  padding:54px 48px 196px;
  background:
    radial-gradient(120% 80% at 50% -10%, rgba(176,133,43,.10), transparent 55%),
    radial-gradient(90% 60% at 82% 112%, rgba(60,90,160,.10), transparent 60%),
    linear-gradient(160deg,#faf8f3 0%,#f5f2ea 55%,#faf8f3 100%);
  color:#1a2332;
  font-family:"Noto Serif SC","Songti SC",STSong,serif;
  overflow:hidden;
}
.pz-content::before{
  content:"";position:absolute;inset:0;z-index:0;
  background-image:linear-gradient(rgba(26,35,50,.05) 1px,transparent 1px),
    linear-gradient(90deg,rgba(26,35,50,.05) 1px,transparent 1px);
  background-size:46px 46px;
  -webkit-mask-image:radial-gradient(80% 70% at 50% 28%,#000,transparent 82%);
  mask-image:radial-gradient(80% 70% at 50% 28%,#000,transparent 82%);
  opacity:.55;
}
.pz-content > *{position:relative;z-index:1;}
@keyframes pz-rise{from{opacity:0;transform:translateY(18px);}to{opacity:1;transform:none;}}
.kick,.ttl,.lead,.case,.stats,.vs,.foot{animation:pz-rise .7s both;}
.kick{animation-delay:.05s}.ttl{animation-delay:.13s}.lead{animation-delay:.21s}
.case{animation-delay:.31s}.stats{animation-delay:.41s}.vs{animation-delay:.51s}.foot{animation-delay:.61s}
.kick{font-family:"PingFang SC","Microsoft YaHei",sans-serif;font-size:22px;letter-spacing:6px;color:#b0852b;opacity:.92;margin-bottom:20px;}
.ttl{font-size:74px;line-height:1.12;font-weight:800;margin:0 0 22px;letter-spacing:1px;}
.ttl .lock{color:#b0852b;}
.lead{font-family:"PingFang SC","Microsoft YaHei",sans-serif;font-size:25px;line-height:1.7;color:#4a5568;margin:0 0 30px;max-width:580px;}
.case{background:rgba(255,255,255,.86);border:1px solid rgba(176,133,43,.22);border-radius:20px;padding:26px 28px;backdrop-filter:blur(8px);box-shadow:0 20px 50px rgba(26,35,50,.08);}
.case-h{font-family:"PingFang SC",sans-serif;font-size:20px;color:#b0852b;letter-spacing:2px;margin-bottom:10px;}
.case-sub{font-family:"PingFang SC",sans-serif;font-size:23px;line-height:1.65;color:#2d3748;margin-bottom:20px;}
.two{display:flex;gap:16px;}
.two>div{flex:1;border-radius:14px;padding:18px;}
.up{background:linear-gradient(160deg,rgba(42,157,106,.12),rgba(42,157,106,.04));border:1px solid rgba(42,157,106,.32);}
.dn{background:linear-gradient(160deg,rgba(214,69,69,.11),rgba(214,69,69,.04));border:1px solid rgba(214,69,69,.28);}
.lbl{font-family:"PingFang SC",sans-serif;font-size:22px;font-weight:700;margin-bottom:8px;}
.up .lbl{color:#1e8a5f;}
.dn .lbl{color:#c0392b;}
.two .desc{font-family:"PingFang SC",sans-serif;font-size:21px;line-height:1.55;color:#2d3748;}
.stats{display:flex;gap:12px;margin:26px 0 22px;}
.st{flex:1;background:rgba(176,133,43,.08);border:1px solid rgba(176,133,43,.20);border-radius:14px;padding:14px 6px;text-align:center;}
.st b{display:block;font-family:"PingFang SC",sans-serif;font-size:18px;color:#5a6478;font-weight:500;margin-bottom:6px;letter-spacing:1px;}
.st span{font-family:"Noto Serif SC",serif;font-size:30px;font-weight:800;color:#b0852b;}
.vs{font-family:"PingFang SC",sans-serif;font-size:22px;line-height:1.6;color:#3d4852;background:rgba(255,255,255,.5);border-left:3px solid #b0852b;border-radius:0 10px 10px 0;padding:14px 18px;}
.foot{font-family:"PingFang SC",sans-serif;font-size:18px;color:#8a94a6;margin-top:auto;padding-top:22px;letter-spacing:.5px;}
"""

custom_html = """
<div class="kick">个股场外期权 · 小白科普</div>
<h1 class="ttl">花小钱<br>给股票上把<span class="lock">保险锁</span></h1>
<p class="lead">向券商买一份「未来按约定价买卖股票」的权利，付一笔权利金即可，不强制买入。</p>

<div class="case">
  <div class="case-h">真实示例 · 假设案例</div>
  <div class="case-sub">老王看好友 A 公司（股价「20元」），花「3万」权利金买入 3 个月看涨期权，撬动「100万」名义本金（约「5万股」）</div>
  <div class="two">
    <div class="up">
      <div class="lbl">涨了</div>
      <div class="desc">股价冲到「30元」，行权赚「50万」，净赚约「47万」，收益「超 15 倍」</div>
    </div>
    <div class="dn">
      <div class="lbl">跌了</div>
      <div class="desc">跌破「20元」放弃行权，最坏只亏「3万」权利金，不爆仓、不追保</div>
    </div>
  </div>
</div>

<div class="stats">
  <div class="st"><b>投入</b><span>「3万」</span></div>
  <div class="st"><b>撬动</b><span>「100万」</span></div>
  <div class="st"><b>封顶亏损</b><span>「3万」</span></div>
  <div class="st"><b>收益</b><span>上不封顶</span></div>
</div>

<div class="vs">跟股票比：满仓「100万」跌「20%」直接亏「20万」还深套；期权最坏只亏「3万」。</div>

<div class="foot">工具无好坏，用在地对地方 · 案例数据为假设示意，投资有风险</div>
"""

poster = {
    "width": 684,
    "height": 1216,
    "bgImage": "",
    "customCss": custom_css,
    "customHtml": custom_html,
}

out = os.path.join(os.path.dirname(os.path.abspath(__file__)), "poster-contents", "poster_otc.json")
with open(out, "w", encoding="utf-8") as f:
    json.dump(poster, f, ensure_ascii=False, indent=2)
print("written:", out)
