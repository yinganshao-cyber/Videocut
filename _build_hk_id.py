# -*- coding: utf-8 -*-
"""编排：上传素材 -> 生成字幕 -> 组装播报工程(图片随机进入/退出运镜) -> 保存。"""
import json, os, random, time, urllib.request, urllib.error

BASE = "http://localhost:8010"
IMG_DIR = r"D:/Videocut/generated-images/hk_id"
VOICE = r"D:/Videocut/tool/output/hk_id_voice.mp3"
BGM = r"D:/Videocut/music/舒缓轻音乐.MP3"
NARRATION = r"D:/Videocut/tool/output/hk_id_narration.txt"
PROJECT_NAME = "ai_hk_id_benefits"

IMG_FILES = [
    "Hong_Kong_Victoria_Harbour_neo_2026-08-08T17-24-02_crop95_topleft.png",  # 标题
    "Global_finance_trading_screens_2026-08-08T17-24-01_crop95_topleft.png",   # 资金自由
    "Joyful_international_school_st_2026-08-08T17-24-01_crop95_topleft.png",    # 教育
    "Relaxed_businessman_at_minimal_2026-08-08T17-24-01_crop95_topleft.png",    # 低税
    "Friendly_doctor_and_patient_in_2026-08-08T17-24-01_crop95_topleft.png",    # 医疗
    "Hong_Kong_passport_boarding_pa_2026-08-08T17-24-01_crop95_topleft.png",    # 出行
    "Warm_happy_family_of_three_at__2026-08-08T17-24-02_crop95_topleft.png",    # 家庭/双重身份
]

def post_binary(url, path, kind, ext):
    with open(path, "rb") as f:
        data = f.read()
    req = urllib.request.Request(url + "?kind=%s&ext=%s" % (kind, ext), data=data,
                                 headers={"Content-Type": "application/octet-stream"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))

def post_json(url, obj):
    data = json.dumps(obj).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"})
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))

def put_json(url, obj):
    data = json.dumps(obj).encode("utf-8")
    req = urllib.request.Request(url, data=data, headers={"Content-Type": "application/json"}, method="PUT")
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))

def get_json(url):
    with urllib.request.urlopen(url, timeout=60) as r:
        return json.loads(r.read().decode("utf-8"))

# 1) 上传 7 张图片
print("== 上传图片 ==")
img_urls = []
for fn in IMG_FILES:
    p = os.path.join(IMG_DIR, fn)
    res = post_binary(BASE + "/api/broadcast/upload", p, "image", "png")
    assert res.get("ok"), res
    img_urls.append(res["url"])
    print("  ", fn, "->", res["url"])

# 2) 上传配音 + BGM
print("== 上传配音/BGM ==")
voice_res = post_binary(BASE + "/api/broadcast/upload", VOICE, "voice", "mp3")
assert voice_res.get("ok"), voice_res
voice_url = voice_res["url"]
print("  voice ->", voice_url)
bgm_res = post_binary(BASE + "/api/broadcast/upload", BGM, "audio", "mp3")
assert bgm_res.get("ok"), bgm_res
bgm_url = bgm_res["url"]
print("  bgm   ->", bgm_url)

# 3) 生成字幕（音频对齐模式）
with open(NARRATION, "r", encoding="utf-8") as f:
    text = f.read().strip()
print("== 生成字幕 ==")
gen = post_json(BASE + "/api/broadcast/srt/gen",
                {"mode": "audio", "audio": voice_url, "text": text, "target": 22, "model": "small"})
assert gen.get("ok"), gen
job = gen["job"]
print("  job =", job)
# 轮询
snap = None
for _ in range(120):
    snap = get_json(BASE + "/api/broadcast/srt/job?id=" + job)
    st = snap.get("state")
    if st in ("done", "error"):
        break
    time.sleep(1.5)
    if _ % 5 == 0:
        print("    ... %s %.0f%% %s" % (st, snap.get("pct", 0), snap.get("msg", "")))
assert snap and snap.get("state") == "done", snap
segs = snap.get("segments") or []
print("  字幕段数 =", len(segs))

# 4) 组装工程：7 张图片，各随机进入/退出运镜
DUR = 30.05
W, H = 1080, 1920
n = len(img_urls)
seg = DUR / n
CAM = ["zoom-in", "zoom-out", "pan-up", "pan-down", "pan-left", "pan-right"]
random.seed()  # 真随机
video = []
for i, u in enumerate(img_urls):
    ein = random.choice(CAM)
    eout = random.choice(CAM)
    din = round(random.uniform(0.5, 1.2), 2)
    dout = round(random.uniform(0.5, 1.2), 2)
    video.append({
        "src": u, "kind": "image",
        "start": round(i * seg, 3), "end": round((i + 1) * seg, 3),
        "transform": {"x": 0, "y": 0, "scale": 1},
        "effectIn": ein, "effectOut": eout,
        "effectInDur": din, "effectOutDur": dout,
    })
    print("  clip%d: in=%s(%.2fs) out=%s(%.2fs)" % (i, ein, din, eout, dout))

sub_style = {
    "font": 0.05, "color": "#ffffff", "bg": "rgba(0,0,0,0.35)",
    "align": "center", "x": 0.5, "y": 0.85, "scale": 1, "width": 0.9,
    "fontFamily": "PingFang SC, Microsoft YaHei, Hiragino Sans GB, sans-serif",
    "bold": True, "italic": False, "outline": 3, "outlineColor": "#000000",
    "shadow": 4, "shadowColor": "#000000",
    "effectIn": "fade", "effectOut": "fade", "effectInDur": 0.4, "effectOutDur": 0.4,
}
subtitle = [{"start": s["start"], "end": s["end"], "text": s["text"], "style": dict(sub_style)}
            for s in segs]

project = {
    "name": PROJECT_NAME, "width": W, "height": H, "duration": DUR,
    "tracks": {
        "video": video,
        "audio": [{"src": bgm_url, "kind": "audio", "start": 0, "end": DUR}],
        "voice": [{"src": voice_url, "kind": "voice", "start": 0, "end": DUR}],
        "subtitle": subtitle,
    },
}

# 5) 保存工程
print("== 保存工程 ==")
res = put_json(BASE + "/api/broadcast/project?name=" + PROJECT_NAME, project)
print("  save ->", res)
print("DONE")
