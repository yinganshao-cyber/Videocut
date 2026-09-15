# 把过短的相邻句子合并成较长的段，保留累计时间轴（与配音对齐）
# 网络无关：直接读取已有的 hk_identity_segs.json 合并，不重新跑 edge-tts
import json

IN = "D:/Videocut/tool/generated_videos/hk_identity_segs.json"
TARGET = 22   # 每段尽量接近此字数
MIN = 12      # 合并后若仍小于此值，并入上一段
MAXPASS = 30  # 二次合并后最大字数上限

segs = json.load(open(IN, encoding="utf-8"))

# pass1: 贪心合并到 TARGET
out = []
buf = None
for s in segs:
    if buf is None:
        buf = {"text": s["text"], "start": s["start"], "end": s["end"]}
    elif len(buf["text"]) + len(s["text"]) <= TARGET:
        buf["text"] += s["text"]
        buf["end"] = s["end"]
    else:
        out.append(buf)
        buf = {"text": s["text"], "start": s["start"], "end": s["end"]}
if buf:
    out.append(buf)

# pass2: 过短段并入上一段（保持时间连续）
i = 1
while i < len(out):
    if len(out[i]["text"]) < MIN and len(out[i - 1]["text"]) + len(out[i]["text"]) <= MAXPASS:
        out[i - 1]["text"] += out[i]["text"]
        out[i - 1]["end"] = out[i]["end"]
        out.pop(i)
    else:
        i += 1

if out and out[0]["start"] < 0.15:
    out[0]["start"] = 0.15

json.dump(out, open(IN, "w", encoding="utf-8"), ensure_ascii=False, indent=1)
print(f"合并后 {len(out)} 段，末段结束 {out[-1]['end']:.2f}s")
for i, s in enumerate(out):
    print(f"  s{i+1:02d} [{s['start']:6.2f}->{s['end']:6.2f}] {len(s['text'])}字 {s['text']}")
