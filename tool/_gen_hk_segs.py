# 用 edge-tts 的 SentenceBoundary 时间戳生成字幕时间轴（句长过长时按标点再等分）
import asyncio, json, re
import edge_tts

TEXT = open("D:/Videocut/tool/content/hk_identity_voice.txt", encoding="utf-8").read().strip()
VOICE = "zh-CN-XiaoxiaoNeural"
OUT = "D:/Videocut/tool/generated_videos/hk_identity_segs.json"
MAXLEN = 16  # 大字报动态流建议每句不超过 16 字
PUNCT = "。！？；，、："

async def collect():
    comm = edge_tts.Communicate(TEXT, VOICE)
    sents = []
    async for ch in comm.stream():
        if ch["type"] == "SentenceBoundary":
            s = ch["offset"] / 1e7
            d = (ch["duration"] or 0) / 1e7
            sents.append({"text": ch["text"].strip(), "start": s, "end": s + d})
    return sents

def split_long(s):
    """把过长的句子按标点切成 <=MAXLEN 的子句，按字数比例分配时间"""
    if len(s["text"]) <= MAXLEN:
        return [s]
    parts, buf = [], ""
    for ch in s["text"]:
        buf += ch
        if ch in PUNCT or len(buf) >= MAXLEN:
            parts.append(buf); buf = ""
    if buf:
        if parts: parts[-1] += buf
        else: parts.append(buf)
    total = sum(len(p) for p in parts) or 1
    span = s["end"] - s["start"]
    out, t = [], s["start"]
    for p in parts:
        d = span * len(p) / total
        out.append({"text": p, "start": round(t, 2), "end": round(t + d, 2)})
        t += d
    return out

def merge_segs(segs, TARGET=22, MIN=12, MAXPASS=30):
    """把过短的相邻句合并成较长的段（大字报动态流分段更稳），保留累计时间轴"""
    out = []
    buf = None
    for s in segs:
        if buf is None:
            buf = dict(s)
        elif len(buf["text"]) + len(s["text"]) <= TARGET:
            buf["text"] += s["text"]; buf["end"] = s["end"]
        else:
            out.append(buf); buf = dict(s)
    if buf:
        out.append(buf)
    i = 1
    while i < len(out):
        if len(out[i]["text"]) < MIN and len(out[i - 1]["text"]) + len(out[i]["text"]) <= MAXPASS:
            out[i - 1]["text"] += out[i]["text"]; out[i - 1]["end"] = out[i]["end"]; out.pop(i)
        else:
            i += 1
    return out

async def main():
    sents = await collect()
    segs = []
    for s in sents:
        prev_end = segs[-1]["end"] if segs else 0.0
        if s["start"] < prev_end:
            s["start"] = prev_end  # 防止重叠
        segs.extend(split_long(s))
    segs = merge_segs(segs)  # 合并短句，分段更长更稳
    # 前后各留一点呼吸：首句不早于 0.15s
    if segs and segs[0]["start"] < 0.15:
        segs[0]["start"] = 0.15
    json.dump(segs, open(OUT, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
    print(f"共 {len(segs)} 句, 末句结束 {segs[-1]['end']:.2f}s")
    for s in segs:
        print(f"  [{s['start']:6.2f} -> {s['end']:6.2f}] ({len(s['text'])}字) {s['text']}")

asyncio.run(main())
