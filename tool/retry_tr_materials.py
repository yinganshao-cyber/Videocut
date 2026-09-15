# -*- coding: utf-8 -*-
"""重试下载土耳其素材中超时的 5 个（加大超时到 300s）。"""
import os, sys, time, urllib.request

OUT = "D:/Videocut/videos"
UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0 Safari/537.36"
REFERER = "https://www.pexels.com/"
BASE = "https://www.pexels.com/download/video/{}/"

RETRY = [
    (39359562, "tr_博斯普鲁斯日落桥"),
    (9689469,  "tr_游艇航海"),
    (13600175, "tr_爱琴海海岸小镇"),
    (39377178, "tr_渡轮国旗"),
    (38901026, "tr_大桥国旗"),
]

def download(vid, name):
    url = BASE.format(vid)
    dest = os.path.join(OUT, name + ".mp4")
    req = urllib.request.Request(url, headers={"User-Agent": UA, "Referer": REFERER})
    with urllib.request.urlopen(req, timeout=300) as r, open(dest, "wb") as f:
        data = r.read()
        f.write(data)
    return len(data)

for i, (vid, name) in enumerate(RETRY, 1):
    try:
        sz = download(vid, name)
        print(f"[{i}/{len(RETRY)}] {name:22s} ok {sz/1024/1024:.2f}MB", flush=True)
    except Exception as e:
        print(f"[{i}/{len(RETRY)}] {name:22s} ERR {str(e)[:60]}", flush=True)
    time.sleep(0.5)
print("retry done")
