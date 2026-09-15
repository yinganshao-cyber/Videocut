# 构建「土耳其身份优势」播报工程 JSON（全新文案 + 男声配音 + 语义对齐素材）
import json, urllib.parse, random

VID = "D:/Videocut/videos/"
MUS = "D:/Videocut/music/"
VOICE = "D:/Videocut/tool/generated_videos/tr_identity_voice.mp3"
SEGS = "D:/Videocut/tool/generated_videos/tr_identity_segs.json"
OUT = "D:/Videocut/tool/broadcast_projects/ai_tr_identity.json"

def u(p):
    return "/file?p=" + urllib.parse.quote(p.replace("\\", "/"), safe="/")

segs = json.load(open(SEGS, encoding="utf-8"))
DURATION = round(segs[-1]["end"], 2)   # 由配音末句决定总时长（≈84s）

# ---- 视频轨：按 v3 文案语义逐段对齐（时间边界取自 tr_identity_segs.json）----
# 引入→伊斯坦布尔俯瞰｜教育→清真寺/文化｜出行→渡轮国旗/黄金渡轮
# 税→城市全景/博斯普鲁斯山丘｜房产投资→博德鲁姆/游艇/博斯普鲁斯地标
# 医疗营商→夜景塔/天际线｜怎么拿→护照/国旗｜结尾→加拉达塔日落
# 每段源时长均已核对：≥ 片段长 + 转场长，不末帧冻结
SLOTS = [
    (0.0,   5.5,  "tr_伊斯坦布尔俯瞰.mp4",    "fade",        0.8),  # 引入：土耳其身份值不值
    (5.5,   11.0, "tr_蓝色清真寺.mp4",        "slideup",     0.6),  # 教育：国际学校/欧美名校
    (11.0,  16.5, "tr_清真寺内部穹顶.mp4",    "wipeleft",    0.7),  # 教育：升学跑道/避开内卷
    (16.5,  22.0, "tr_渡轮国旗.mp4",          "circleopen",  0.7),  # 出行：护照免签/落地签
    (22.0,  27.5, "tr_黄金时刻渡轮.mp4",      "slideleft",   0.6),  # 出行：说走就走
    (27.5,  33.0, "tr_伊斯坦布尔城市全景.mp4","fadeblack",   0.7),  # 税：企业所得税封顶
    (33.0,  38.5, "tr_博斯普鲁斯山丘俯瞰.mp4","circleclose", 0.7),  # 税：不全球征税/资产
    (38.5,  44.0, "tr_博德鲁姆海岸日落.mp4",  "slideright",  0.6),  # 房产：博德鲁姆的海
    (44.0,  49.5, "tr_绿松石海湾游艇.mp4",    "smoothup",    0.7),  # 房产：度假生活/出租
    (49.5,  55.0, "tr_博斯普鲁斯地标.mp4",    "fade",        0.6),  # 房产：伊斯坦布尔的城
    (55.0,  60.0, "tr_伊斯坦布尔夜景塔.mp4",  "wiperight",   0.6),  # 医疗营商：医疗水平
    (60.0,  65.0, "tr_伊斯坦布尔天际线.mp4",  "slideup",     0.6),  # 营商：营商环境往上走
    (65.0,  70.0, "tr_土耳其护照.mp4",        "fade",        0.6),  # 怎么拿：护照/三条路
    (70.0,  76.0, "tr_土耳其国旗.mp4",        "wiperight",   0.6),  # 怎么拿：不占原有国籍
    (76.0,  DURATION, "tr_加拉达塔日落.mp4",  None,          None),  # 结尾：多一份自由/评估
]

KEYWORDS_BANK = ["土耳其身份","值不值","一分半钟","教育","国际学校","欧美名校","升学跑道",
            "避开内卷","出行","土耳其护照","免签","说走就走","签证","税","百分之二十",
            "全球征税","落袋","资产配置","房产投资","四十万美元","一步到位","里拉贬值",
            "窗口期","博德鲁姆","伊斯坦布尔","出租","医疗","营商","欧洲","怎么拿","买房","存款","投资",
            "几个月","不占国籍","自由","选项","评估"]

def keyTextFor(text):
    for k in KEYWORDS_BANK:
        if k in text:
            return k
    return ""

random.seed(20260907)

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
    tracks["subtitle"].append({
        "id": "s" + str(i + 1),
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
    "name": "ai_tr_identity",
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
