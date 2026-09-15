# -*- coding: utf-8 -*-
"""批量下载土耳其身份宣传视频素材到 D:/Videocut/videos/ (tr_ 前缀)。
来源: Pexels (免费可商用, 视频无原声)。需带 UA + Referer 才能下载。
"""
import os, sys, time, urllib.request, urllib.error

OUT = "D:/Videocut/videos"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
REFERER = "https://www.pexels.com/"
BASE = "https://www.pexels.com/download/video/{}/"

# (pexels_id, 中文文件名) —— 按宣传主题分组
ITEMS = [
    # 地标 / 文化遗产
    (18090309, "tr_伊斯坦布尔城市全景"),
    (28077962, "tr_蓝色清真寺"),
    (35759637, "tr_清真寺内部穹顶"),
    (32062145, "tr_加拉达塔与博斯普鲁斯"),
    (34017655, "tr_恰姆利卡清真寺航拍"),
    (18602768, "tr_加拉达塔"),
    # 博斯普鲁斯 / 伊斯坦布尔城市风光
    (39359562, "tr_博斯普鲁斯日落桥"),
    (34948798, "tr_伊斯坦布尔日落"),
    (39339999, "tr_加拉达塔日落"),
    (27915868, "tr_博斯普鲁斯山丘俯瞰"),
    (31992579, "tr_博斯普鲁斯地标"),
    (33005513, "tr_伊斯坦布尔天际线"),
    (26964704, "tr_伊斯坦布尔俯瞰"),
    (36696827, "tr_伊斯坦布尔夜景塔"),
    # 卡帕多奇亚（度假/梦幻生活）
    (32944694, "tr_卡帕热气球日出"),
    (35361237, "tr_卡帕精灵烟囱航拍"),
    (18156638, "tr_卡帕热气球日落"),
    (11104917, "tr_卡帕热气球俯瞰"),
    # 博德鲁姆 / 度假生活 / 地产投资
    (32710710, "tr_博德鲁姆城堡码头"),
    (9689469, "tr_游艇航海"),
    (38641224, "tr_绿松石海湾游艇"),
    (38774319, "tr_博德鲁姆海岸日落"),
    (13600175, "tr_爱琴海海岸小镇"),
    (9844430, "tr_塔吊建设开发"),
    # 国旗 / 身份象征
    (39377178, "tr_渡轮国旗"),
    (18994186, "tr_国旗飘扬"),
    (29246442, "tr_蓝天国旗"),
    (38901026, "tr_大桥国旗"),
    (27759812, "tr_夜景国旗"),
    # 出行 / 渡轮（呼应免签出行）
    (37739169, "tr_多云渡轮"),
    (34221574, "tr_黄金时刻渡轮"),
]

def download(vid, name):
    url = BASE.format(vid)
    dest = os.path.join(OUT, name + ".mp4")
    if os.path.exists(dest) and os.path.getsize(dest) > 10240:
        return (name, "skip", os.path.getsize(dest))
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": REFERER})
    try:
        with urllib.request.urlopen(req, timeout=120) as r, open(dest, "wb") as f:
            data = r.read()
            f.write(data)
        sz = len(data)
        ok = "ok" if sz > 10240 else "TOOSMALL"
        return (name, ok, sz)
    except Exception as e:
        return (name, "ERR:" + str(e)[:80], 0)

def main():
    os.makedirs(OUT, exist_ok=True)
    total = len(ITEMS)
    ok = sm = err = skip = 0
    print(f"开始下载 {total} 个土耳其素材 -> {OUT}")
    for i, (vid, name) in enumerate(ITEMS, 1):
        res = download(vid, name)
        tag, status, sz = res[1], res[1], res[2]
        if status == "ok": ok += 1
        elif status == "skip": skip += 1
        elif status == "TOOSMALL": sm += 1
        else: err += 1
        print(f"[{i:02d}/{total}] {name:28s} {status:10s} {sz/1024/1024:.2f}MB")
        sys.stdout.flush()
        time.sleep(0.3)
    print(f"\n完成: ok={ok} skip={skip} too_small={sm} error={err} (共 {total})")

if __name__ == "__main__":
    main()
