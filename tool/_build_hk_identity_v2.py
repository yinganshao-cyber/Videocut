# 构建「香港身份优势 v2」播报工程 JSON（全新文案 + 男声配音 + 语义对齐素材）
import json, urllib.parse, random

VID = "D:/Videocut/videos/"
MUS = "D:/Videocut/music/"
VOICE = "D:/Videocut/tool/generated_videos/hk_identity_voice_v2.mp3"
SEGS = "D:/Videocut/tool/generated_videos/hk_identity_segs_v2.json"
OUT = "D:/Videocut/tool/broadcast_projects/ai_hk_identity_v2.json"

def u(p):
    return "/file?p=" + urllib.parse.quote(p.replace("\\", "/"), safe="/")

DURATION = 90.0

# ---- 视频轨：按 v2 文案语义逐段对齐（时间边界取自 hk_identity_segs_v2.json）----
# 引入→维港天际线｜教育→图书馆/毕业｜税→城景/夜景｜出行→机场/起飞
# 医疗营商→夜景商区｜叠加→永居身份证特写+欧盟绿卡｜怎么拿→毕业/家庭｜结尾→维港日落
SLOTS = [
    (0.0,   7.73, "hk_维港中环天际线.mp4",  "fade",        0.8),  # 引入：香港身份带来什么
    (7.73,  13.5, "edu_图书馆学生自习.mp4", "slideup",     0.6),  # 教育：孩子有身份/升学通道
    (13.5,  19.3, "edu_香港图书馆场景.mp4", "wipeleft",    0.7),  # 华侨生联考/DSE申港八大
    (19.3,  25.21,"edu_毕业典礼现场.mp4",   "circleopen",  0.7),  # 跑道不一样/第二块税
    (25.21, 30.9, "hk_公共交通城景.mp4",    "slideleft",   0.6),  # 税：个税封顶15%
    (30.9,  36.8, "hk_香港电车与车流.mp4",  "fadeblack",   0.7),  # 增值税/资本利得税
    (36.8,  42.6, "hk_机场候机.mp4",        "circleclose", 0.7),  # 出行：特区护照
    (42.6,  48.4, "飞机起飞.mp4",           "slideright",  0.6),  # 说走就走/不用等签证
    (48.4,  55.1, "hk_霓虹夜景天际线.mp4",  "smoothup",    0.7),  # 医疗营商：公立医院便宜
    (55.1,  61.89,"hk_夜晚街道车流.mp4",    "fade",        0.7),  # 开公司/资金自由
    (61.89, 66.5, "hk_大量香港永居身份证特写.mp4", "wiperight", 0.6),  # 叠加：身份户口不冲突
    (66.5,  71.16,"id_欧盟绿卡.mp4",        "fade",        0.6),  # 我全都要（身份叠加）
    (71.16, 76.3, "edu_毕业生与父母.mp4",   "slideup",     0.6),  # 怎么拿：优才高才通
    (76.3,  81.44,"edu_毕业生台阶合影.mp4", "wiperight",   0.6),  # 留学进修四条赛道
    (81.44, 90.0, "hk_日落维港.mp4",        None,          None),  # 结尾：评论区打评估
]

KEYWORDS_BANK = ["香港身份","带来什么","教育","升学通道","华侨生联考","DSE","港八大","跑道","税",
            "百分之十五","增值税","资本利得税","赚得多交得多","出行","香港特区护照","免签",
            "说走就走","签证","医疗","营商","公立医院","私立","自由度","外汇管制","叠加",
            "不冲突","我全都要","优才","高才通","专才","留学进修","四条赛道","评估",
            "六块","内地名校","落袋","适不适合"]

def keyTextFor(text):
    for k in KEYWORDS_BANK:
        if k in text:
            return k
    return ""

segs = json.load(open(SEGS, encoding="utf-8"))
random.seed(20260906)

tracks = {"video": [], "audio": [], "voice": [], "subtitle": []}

for i, (s, e, fn, tr, td) in enumerate(SLOTS):
    c = {
        "id": "v" + str(i + 1),
        "track": "video",
        "kind": "video",
        "src": u(VID + fn),
        "label": fn.replace(".mp4", ""),
        "start": round(s, 3),
        "end": round(e, 3),
        "transform": {"x": 0, "y": 0, "scale": 1},
        "transition": {"type": tr or "none", "dur": td or 0.5},
        "effectIn": "none",
        "effectOut": "none",
    }
    tracks["video"].append(c)

# 音乐：轻快律动（219s，足够长）
tracks["audio"].append({
    "id": "a1", "track": "audio", "kind": "audio",
    "src": u(MUS + "轻快律动.MP3"), "label": "轻快律动",
    "start": 0, "end": DURATION,
})
# 配音（男声 zh-CN-YunxiNeural）
tracks["voice"].append({
    "id": "n1", "track": "voice", "kind": "voice",
    "src": u(VOICE), "label": "配音(男声)",
    "start": 0, "end": round(segs[-1]["end"], 3),
})

# 字幕：大字报动态流
for i, s in enumerate(segs):
    seg_id = "s" + str(i + 1)
    tracks["subtitle"].append({
        "id": seg_id,
        "track": "subtitle",
        "kind": "subtitle",
        "text": s["text"],
        "start": s["start"],
        "end": s["end"],
        "effectIn": "fade",
        "effectOut": "fade",
        "effectInDur": 0.3,
        "effectOutDur": 0.3,
        "style": {
            "font": 0.042,
            "color": "#ffffff",
            "fontFamily": "Noto Sans SC, sans-serif",
            "bold": True,
            "dazibao": {
                "enabled": True,
                "segments": 3,
                "splitMode": "auto",
                "randomStrength": 0.35,
                "seed": random.randint(0, 1 << 30),
                "keyText": keyTextFor(s["text"]),
                "keyColor": "#00ffee",
                "template": "A",
                "flow": {"enabled": True, "rotDur": 0.45, "baseY": 0.72, "lineGap": 1.42, "fontScale": 1.0},
            },
        },
    })

proj = {
    "name": "ai_hk_identity_v2",
    "width": 1080,
    "height": 1920,
    "duration": DURATION,
    "playhead": 0,
    "playing": False,
    "selected": None,
    "tracks": tracks,
}
json.dump(proj, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print("工程已写入:", OUT)
print(f"视频片段 {len(tracks['video'])} 个 / 字幕 {len(tracks['subtitle'])} 句 / 总时长 {DURATION}s")
