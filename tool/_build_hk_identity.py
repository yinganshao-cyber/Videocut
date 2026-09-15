# 构建「香港身份优势」播报工程 JSON
import json, urllib.parse, random

VID = "D:/Videocut/videos/"
MUS = "D:/Videocut/music/"
VOICE = "D:/Videocut/tool/generated_videos/hk_identity_voice.mp3"
SEGS = "D:/Videocut/tool/generated_videos/hk_identity_segs.json"
OUT = "D:/Videocut/tool/broadcast_projects/ai_hk_identity.json"

def u(p):
    return "/file?p=" + urllib.parse.quote(p.replace("\\", "/"), safe="/")

DURATION = 94.0

# ---- 视频轨：按文案语义逐段对齐，片段首尾相接覆盖全时长 ----
# （起, 止, 素材, 到下一片段的转场, 转场时长）——素材均已核对：源时长 ≥ 片段+转场，不会末帧冻结
# 语义映射：引入→维港天际线｜教育→图书馆/毕业｜钱税→金融城景/夜景｜出行→机场/起飞
#          医疗营商→夜景商区｜叠加→永居身份证特写｜怎么拿→毕业/家庭｜结尾→维港日落
SLOTS = [
    (0.0,   6.5,  "hk_维港中环天际线.mp4",  "fade",        0.8),  # 引入：香港身份值不值
    (6.5,   11.5, "edu_图书馆学生自习.mp4", "slideup",     0.6),  # 教育：孩子拿身份
    (11.5,  16.5, "edu_香港图书馆场景.mp4", "wipeleft",    0.7),  # 升学赛道/华侨生联考
    (16.5,  22.2, "edu_毕业典礼现场.mp4",   "circleopen",  0.7),  # 985拼搏/上岸
    (22.2,  28.5, "hk_公共交通城景.mp4",    "slideleft",   0.6),  # 钱：薪俸税/换赛道
    (28.5,  34.5, "hk_香港电车与车流.mp4",  "fadeblack",   0.7),  # 增值税/资本利得税
    (34.5,  43.5, "hk_夜景霓虹2.mp4",       "wipeup",      0.6),  # 税率低/漏小数点
    (43.5,  48.5, "hk_机场候机.mp4",        "circleclose", 0.7),  # 出行：护照免签
    (48.5,  53.5, "飞机起飞.mp4",           "slideright",  0.6),  # 说走就走/不用办签证
    (53.5,  61.0, "hk_霓虹夜景天际线.mp4",  "smoothup",    0.7),  # 医疗/营商环境
    (61.0,  68.9, "hk_夜晚街道车流.mp4",    "fade",        0.7),  # 公司开户/跨境含金量
    (68.9,  75.0, "hk_大量香港永居身份证特写.mp4", "wiperight", 0.6),  # 叠加：身份不冲突
    (75.0,  80.0, "edu_毕业生与父母.mp4",   "fade",        0.6),  # 怎么拿：优才高才通
    (80.0,  84.0, "edu_毕业生台阶合影.mp4", "wiperight",   0.6),  # 留学进修四条路
    (84.0,  94.0, "hk_日落维港.mp4",        None,          None),  # 结尾：算明白/评论区扣一
]

KEYWORDS_BANK = ["香港身份","一分钟","教育","赛道","华侨生","985","六百多分","五百多分","换赛道",
            "钱","百分之十七","增值税","资本利得税","税率低","小数点","出行","免签",
            "说走就走","办签证","排队","医疗","便宜","效率高","自由","外汇管制","含金量","叠加",
            "不冲突","同时享受","我全都要","优才","高才通","四条路","适合你","算明白","评论区","免费评估"]

def keyTextFor(text):
    for k in KEYWORDS_BANK:
        if k in text:
            return k
    return ""

segs = json.load(open(SEGS, encoding="utf-8"))
random.seed(20260905)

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

# 音乐：轻快律动（219s，够长）
tracks["audio"].append({
    "id": "a1", "track": "audio", "kind": "audio",
    "src": u(MUS + "轻快律动.MP3"), "label": "轻快律动",
    "start": 0, "end": DURATION,
})
# 配音
tracks["voice"].append({
    "id": "n1", "track": "voice", "kind": "voice",
    "src": u(VOICE), "label": "配音",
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
    "name": "ai_hk_identity",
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
