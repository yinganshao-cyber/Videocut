import os
import sys
import traceback
from fontTools import ttLib
from fontTools.varLib.instancer import instantiateVariableFont

FONTS_DIR = r"D:\Videocut\tool\fonts"

# 实例化后 TTF 内部 family 名仍保留"Thin"/"ExtraLight"等可变实例名，
# 与 config/css family（Noto Sans SC / Noto Serif SC）不一致，会导致 libass 匹配不到字体。
# 重新设置 name 表，让内部 family 与配置一致。

def set_name(f, name_id, text):
    # Windows (3,1,0x409) + Mac (1,0,0)
    f["name"].setName(text, name_id, 3, 1, 0x409)
    f["name"].setName(text, name_id, 1, 0, 0)

jobs = [
    ("NotoSansSC.ttf", "NotoSansSC-Regular.ttf", {"wght": 400}, "Noto Sans SC", "Regular", "NotoSansSC-Regular"),
    ("NotoSansSC.ttf", "NotoSansSC-Bold.ttf",    {"wght": 700}, "Noto Sans SC", "Bold",    "NotoSansSC-Bold"),
    ("NotoSerifSC.ttf", "NotoSerifSC-Regular.ttf", {"wght": 400}, "Noto Serif SC", "Regular", "NotoSerifSC-Regular"),
    ("NotoSerifSC.ttf", "NotoSerifSC-Bold.ttf",    {"wght": 700}, "Noto Serif SC", "Bold",    "NotoSerifSC-Bold"),
]

ok = True
for src, dst, axes, family, subfamily, ps_name in jobs:
    try:
        sp = os.path.join(FONTS_DIR, src)
        dp = os.path.join(FONTS_DIR, dst)
        f = ttLib.TTFont(sp)
        if "fvar" in f:
            instantiateVariableFont(f, axes, inplace=True)
        # 去掉可变表，确保是真静态字体
        for t in ("fvar", "gvar", "avar", "STAT"):
            if t in f:
                del f[t]
        # 修正 name 表，与 config family 一致
        full_name = f"{family} {subfamily}"
        set_name(f, 1, family)          # Font Family
        set_name(f, 16, family)         # Preferred Family
        set_name(f, 2, subfamily)       # Font Subfamily
        set_name(f, 17, subfamily)      # Preferred Subfamily
        set_name(f, 4, full_name)       # Full Name
        set_name(f, 18, full_name)      # Compatible Full
        set_name(f, 6, ps_name)         # PostScript Name
        set_name(f, 3, f"{ps_name}: {full_name}")  # Unique ID
        # 同步 OS/2 权重类
        if "OS/2" in f:
            f["OS/2"].usWeightClass = axes["wght"]
        f.save(dp)
        sz = os.path.getsize(dp)
        print(f"{src} -> {dst} ({axes}) family={family!r} weight={axes['wght']} size={sz} OK", flush=True)
    except Exception as e:
        ok = False
        print(f"ERROR {src} -> {dst}: {e}", file=sys.stderr, flush=True)
        traceback.print_exc(file=sys.stderr)

print("DONE" if ok else "DONE WITH ERRORS")
sys.exit(0 if ok else 1)
