#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""构建「个股场外期权」播报工程：动态流字幕 + 视频背景 + 轻音乐 + 男声配音。"""
import json, os, time, urllib.request, urllib.parse, random
from mutagen.mp3 import MP3

HOST = "http://localhost:8010"
VOICE = "zh-CN-YunyangNeural"          # 男声·沉稳，适合金融科普
MUSIC = "D:/Videocut/music/舒缓轻音乐.MP3"

# 冷色调 / 商务感背景视频（顺序拼接，必要时循环补齐时长）
BG_VIDEOS = [
    "D:/Videocut/videos/蓝色城市掠影.mp4",
    "D:/Videocut/videos/多色城市街景.mp4",
    "D:/Videocut/videos/蓝色港口掠影.mp4",
    "D:/Videocut/videos/深蓝海岸夜色.mp4",
    "D:/Videocut/videos/蓝色浪打悬崖.mp4",
    "D:/Videocut/videos/蓝色冰山冰河.mp4",
    "D:/Videocut/videos/蓝色北冰洋清晨.mp4",
    "D:/Videocut/videos/浅蓝冰原白日.mp4",
    "D:/Videocut/videos/深蓝冰山破晓.mp4",
    "D:/Videocut/videos/碧海蓝天动态.mp4",
    "D:/Videocut/videos/银色高楼远景.mp4",
    "D:/Videocut/videos/灰色城市掠影.mp4",
]

# 文案：每句即一段动态流字幕；keyword 用于在句中高亮（必须真实存在于文本）
NARRATION = [
    ("什么是个股场外期权？", "场外期权"),
    ("它是在交易所之外，买卖双方一对一协商的期权合约。", "交易所之外"),
    ("和场内期权不同，它的条款可以自由定制。", "自由定制"),
    ("行权价、到期日、名义本金，都能量身设计。", "量身设计"),
    ("标的通常是单只股票，也可以是股票组合。", "单只股票"),
    ("最常见的是个股看涨期权，自带杠杆属性。", "看涨期权"),
    ("投资者支付权利金，获得未来买卖的权利。", "权利金"),
    ("最大亏损通常就是付出的权利金，风险可控。", "风险可控"),
    ("它常用于机构对冲、增强收益和精细配置。", "机构对冲"),
    ("因为非标准化，流动性较弱，定价更灵活。", "非标准化"),
    ("交易对手风险不能忽视，务必选择正规机构。", "交易对手风险"),
    ("门槛较高，主要面向合格投资者和专业机构。", "合格投资者"),
    ("想参与？先评估自身的风险承受能力。", "风险承受能力"),
    ("个股场外期权是把双刃剑，用对才是好工具。", "双刃剑"),
]

GAP = 0.15      # 句间停顿（秒）
TAIL = 0.8      # 末尾留白（让最后一张字幕完整甩出）

def probe_mp4(p):
    from mutagen.mp4 import MP4
    try: return float(MP4(p).info.length)
    except Exception: return None

def gen_tts(text, voice):
    data = json.dumps({"text": text, "voice": voice}).encode("utf-8")
    req = urllib.request.Request(HOST + "/api/broadcast/tts", data=data,
                                 headers={"Content-Type": "application/json"})
    for attempt in range(3):
        try:
            with urllib.request.urlopen(req, timeout=60) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:
            if attempt == 2:
                raise
            time.sleep(1.5)

def voice_duration(resp):
    url = resp.get("url")
    q = urllib.parse.urlparse(url).query
    p = urllib.parse.parse_qs(q).get("p", [""])[0]
    path = urllib.parse.unquote(p)
    try:
        return float(MP3(path).info.length), path, url
    except Exception:
        return None, path, url

def clip_id(prefix, i): return f"{prefix}{i}"

def main():
    random.seed(20260823)
    print("== 生成配音 ==")
    voice_clips, sub_clips = [], []
    cursor = 0.0
    for i, (text, kw) in enumerate(NARRATION, 1):
        resp = gen_tts(text, VOICE)
        dur, path, url = voice_duration(resp)
        if dur is None:
            nchr = len(list(text))
            dur = max(1.6, nchr / 4.5 + 0.4)
            print(f"  [{i}] TTS时长缺失, 估计 {dur:.2f}s  ({text[:10]}…)")
        else:
            print(f"  [{i}] {dur:.2f}s  ({text[:12]}…)  <- {os.path.basename(path)}")
        start = cursor
        end = cursor + dur
        vid = clip_id("v", i)
        voice_clips.append({
            "src": url, "kind": "voice", "start": round(start, 3), "end": round(end, 3),
            "id": vid, "track": "voice"
        })
        n = len(list(text))
        segs = 2 if n <= 10 else 3
        sub_clips.append({
            "start": round(start, 3), "end": round(end, 3), "text": text,
            "style": {
                "font": 0.03, "color": "#ffffff", "bg": "rgba(0,0,0,0.35)",
                "align": "center", "x": 0.5, "y": 0.85, "scale": 1, "width": 0.9,
                "fontFamily": "Noto Sans SC, sans-serif", "bold": True, "italic": False,
                "outline": 3, "outlineColor": "#000000", "shadow": 4, "shadowColor": "#000000",
                "dazibao": {
                    "enabled": True, "segments": segs, "randomStrength": 0.4,
                    "splitMode": "auto", "parts": [],
                    "keyText": kw, "keyColor": "#FFD23F", "keyFont": "",
                    "accent": "", "template": "A",
                    "seed": random.randint(1, 10**9),
                    "flow": {"enabled": True, "rotDur": 0.5, "baseY": 0.72,
                             "lineGap": 1.42, "fontScale": 1.0}
                }
            },
            "id": clip_id("s", i), "track": "subtitle", "kind": "subtitle",
            "effectIn": "fade", "effectOut": "fade",
            "effectInDur": 0.4, "effectOutDur": 0.4
        })
        cursor = end + GAP

    total = cursor - GAP + TAIL
    print(f"== 总时长 ≈ {total:.2f}s ==")

    # 背景视频链：顺序拼接，循环补齐到 total
    print("== 拼接背景视频 ==")
    video_clips = []
    vi = 1
    used = 0.0
    pool = list(BG_VIDEOS)
    while used < total - 0.01:
        for vp in pool:
            if used >= total - 0.01:
                break
            d = probe_mp4(vp)
            if d is None:
                d = 5.0
            seg_end = min(used + d, total)
            video_clips.append({
                "src": "/file?p=" + urllib.parse.quote(vp),
                "kind": "video", "start": round(used, 3), "end": round(seg_end, 3),
                "transform": {"x": 0, "y": 0, "scale": 1.0},
                "effectIn": "none", "effectOut": "none",
                "effectInDur": 0, "effectOutDur": 0,
                "id": clip_id("bg", vi), "track": "video"
            })
            used = seg_end
            vi += 1
    print(f"  背景片段数 = {len(video_clips)}, 覆盖 {used:.2f}s")

    # 音乐
    music_url = "/file?p=" + urllib.parse.quote(MUSIC)
    audio_clips = [{
        "src": music_url, "kind": "audio", "start": 0.0, "end": round(total, 3),
        "id": clip_id("a", 1), "track": "audio"
    }]

    project = {
        "name": "ai_otc_options",
        "width": 1080, "height": 1920,
        "duration": round(total, 3),
        "playhead": 0, "playing": False, "selected": None, "selExtra": [],
        "_named": True,
        "tracks": {
            "video": video_clips,
            "audio": audio_clips,
            "voice": voice_clips,
            "subtitle": sub_clips
        }
    }

    out = "D:/Videocut/tool/broadcast_projects/ai_otc_options.json"
    with open(out, "w", encoding="utf-8") as f:
        json.dump(project, f, ensure_ascii=False, indent=2)
    print("本地副本已写:", out)

    # 通过 API 保存（便于 studio 索引）；失败则回退到本地文件
    body = json.dumps(project, ensure_ascii=False).encode("utf-8")
    req = urllib.request.Request(HOST + "/api/broadcast/project?name=ai_otc_options",
                                 data=body, method="PUT",
                                 headers={"Content-Type": "application/json"})
    try:
        with urllib.request.urlopen(req, timeout=30) as r:
            saved = json.loads(r.read().decode("utf-8"))
        print("== API 保存 ==", saved.get("ok"), saved.get("path") or saved.get("name"))
    except urllib.error.HTTPError as e:
        detail = ""
        try:
            detail = e.read().decode("utf-8", "replace")
        except Exception:
            pass
        print("== API 保存失败 ==", e.code, detail)

if __name__ == "__main__":
    main()
