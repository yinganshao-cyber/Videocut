import os
from fontTools import ttLib
from fontTools.varLib.instancer import instantiateVariableFont

FONTS_DIR = r"D:\Videocut\tool\fonts"
jobs = [
    ("NotoSansSC.ttf", "NotoSansSC-Regular.ttf", {"wght": 400}),
    ("NotoSansSC.ttf", "NotoSansSC-Bold.ttf",    {"wght": 700}),
    ("NotoSerifSC.ttf", "NotoSerifSC-Regular.ttf", {"wght": 400}),
    ("NotoSerifSC.ttf", "NotoSerifSC-Bold.ttf",    {"wght": 700}),
]
for src, dst, axes in jobs:
    sp = os.path.join(FONTS_DIR, src)
    dp = os.path.join(FONTS_DIR, dst)
    f = ttLib.TTFont(sp)
    if "fvar" in f:
        instantiateVariableFont(f, axes, inplace=True)
    # 去掉可变表，确保是真静态字体
    for t in ("fvar", "gvar", "avar", "STAT"):
        if t in f:
            del f[t]
    f.save(dp)
    sz = os.path.getsize(dp)
    print(f"{src} -> {dst} ({axes}) size={sz} OK")
print("DONE")
