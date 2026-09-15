# -*- coding: utf-8 -*-
"""扫描 D:/Videocut/videos/tr_*.mp4，探测时长/分辨率，按宣传主题分类生成可预览素材清单 HTML。
依赖: ffmpeg (imageio_ffmpeg 自带) 仅用于探测 Duration/Stream。
"""
import os, re, subprocess, html

VD = "D:/Videocut/videos"
FF = "C:/Users/0926/.workbuddy/binaries/python/envs/default/Lib/site-packages/imageio_ffmpeg/binaries/ffmpeg-win-x86_64-v7.1.exe"
OUT_HTML = "D:/Videocut/output/土耳其身份视频素材清单.html"

def probe(path):
    try:
        out = subprocess.run([FF, "-hide_banner", "-i", path, "-f", "null", "-"],
                             capture_output=True, text=True, timeout=60).stderr
    except Exception as e:
        return (0.0, "")
    dur = 0.0
    m = re.search(r"Duration:\s*(\d+):(\d+):(\d+\.\d+)", out)
    if m:
        h, mi, s = map(float, m.groups()); dur = h*3600 + mi*60 + s
    res = ""
    m2 = re.search(r"Stream.*?Video:\s*\S+\s+\S+\s+(\d+x\d+)", out)
    if m2:
        res = m2.group(1)
    return (dur, res)

def categorize(name):
    n = name
    if "国旗" in n: return "身份象征 · 国旗"
    if "卡帕" in n or "热气球" in n: return "度假梦幻 · 卡帕多奇亚"
    if any(k in n for k in ["博德鲁姆","游艇","海湾","爱琴海","塔吊","海岸"]): return "度假生活 · 地产投资"
    if any(k in n for k in ["清真寺","加拉达","蓝色清真寺","穹顶"]): return "地标文化 · 历史遗产"
    if "渡轮" in n: return "出行便利 · 免签生活"
    if any(k in n for k in ["博斯普鲁斯","伊斯坦布尔","天际线","日落","夜景","俯瞰","山丘","地标"]): return "城市风光 · 欧亚枢纽"
    return "其他"

def main():
    files = sorted([f for f in os.listdir(VD) if f.startswith("tr_") and f.endswith(".mp4")])
    rows = []
    for f in files:
        dur, res = probe(os.path.join(VD, f))
        theme = categorize(f[:-4])
        rows.append((theme, f, dur, res))
    # 按主题分组
    groups = {}
    for theme, f, dur, res in rows:
        groups.setdefault(theme, []).append((f, dur, res))
    # 生成 HTML
    total = len(rows)
    total_dur = sum(r[2] for r in rows)
    cards = ""
    for theme in sorted(groups):
        items = groups[theme]
        trs = ""
        for f, dur, res in items:
            trs += f"""      <tr>
        <td>{html.escape(f)}</td>
        <td class="num">{dur:.1f}s</td>
        <td class="num">{res or '—'}</td>
        <td><video src="file:///{VD.replace('/','/')}/{html.escape(f)}" muted controls preload="none" height="90"></video></td>
      </tr>\n"""
        cards += f"""    <section>
      <h2>{html.escape(theme)} <span class="cnt">({len(items)} 段)</span></h2>
      <table>
        <thead><tr><th>文件名（可直接用于播报工程）</th><th>时长</th><th>分辨率</th><th>预览</th></tr></thead>
        <tbody>
{trs}      </tbody>
      </table>
    </section>\n"""
    doc = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>土耳其身份宣传视频素材清单</title>
<style>
  body{{font-family:-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;margin:0;background:#0f1115;color:#e8e8ea;padding:28px}}
  h1{{font-size:22px;margin:0 0 4px}} .meta{{color:#8a8f98;font-size:13px;margin-bottom:22px}}
  section{{margin:22px 0}} h2{{font-size:17px;border-left:4px solid #e30a17;padding-left:10px;margin:0 0 10px}}
  .cnt{{color:#8a8f98;font-weight:400;font-size:14px}}
  table{{width:100%;border-collapse:collapse;background:#171a20;border-radius:10px;overflow:hidden}}
  th,td{{padding:9px 12px;text-align:left;border-bottom:1px solid #23262e;font-size:13px;vertical-align:middle}}
  th{{background:#1f232b;color:#b9bdc6}} td.num{{color:#7fd1ff;font-variant-numeric:tabular-nums}}
  video{{border-radius:6px;background:#000}}
</style></head>
<body>
  <h1>土耳其身份宣传 · 视频素材清单</h1>
  <div class="meta">共 {total} 段 · 总时长约 {total_dur/60:.1f} 分钟 · 来源 Pexels（免费可商用，无水印，无原声）· 统一前缀 tr_</div>
{cards}
</body></html>"""
    with open(OUT_HTML, "w", encoding="utf-8") as fh:
        fh.write(doc)
    print(f"已生成清单: {OUT_HTML}")
    print(f"素材 {total} 段, 总时长 {total_dur/60:.1f} 分钟, 分组 {len(groups)} 类")

if __name__ == "__main__":
    main()
