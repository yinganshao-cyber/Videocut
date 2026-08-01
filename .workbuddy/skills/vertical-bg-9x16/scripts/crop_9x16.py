#!/usr/bin/env python
"""Auto-crop a 9:16 vertical image to FACTOR of its size, from a chosen origin.

Defaults match the vertical-bg-9x16 skill contract:
  - FACTOR = 0.95
  - ORIGIN = topleft

Because the image generator may emit any 9:16 resolution (e.g. 720x1280 or
1080x1920), this script reads the ACTUAL size rather than assuming one.

Usage:
  python crop_9x16.py <input.png> [--factor 0.95] [--origin topleft]
                      [--out output.png]

Origin choices: topleft | topright | bottomleft | bottomright | center

Pillow bootstrap: if PIL is missing for the current interpreter, the script
re-executes itself with a Python that has Pillow (common project venvs, then a
pip-install fallback), so no manual setup is required.
"""
import subprocess
import sys
import os


def _ensure_pil():
    try:
        import PIL  # noqa: F401
        return
    except ImportError:
        pass
    # 候选 venv（按优先级尝试，存在才用）：历史项目 venv、WorkBuddy 托管 env
    candidates = [
        r"D:\Videocut\.venv",
        r"C:\Users\0926\.workbuddy\binaries\python\envs\default",
    ]
    for venv in candidates:
        if sys.platform.startswith("win"):
            vpy = os.path.join(venv, "Scripts", "python.exe")
        else:
            vpy = os.path.join(venv, "bin", "python")
        if os.path.exists(vpy):
            sys.exit(subprocess.run([vpy, *sys.argv]).returncode)
    # 兜底：当前解释器内安装 Pillow
    subprocess.run([sys.executable, "-m", "pip", "install", "Pillow"], check=True)


_ensure_pil()

import argparse
from pathlib import Path

from PIL import Image

ORIGINS = {"topleft", "topright", "bottomleft", "bottomright", "center"}


def compute_box(w, h, factor, origin):
    cw = int(round(w * factor))
    ch = int(round(h * factor))
    if origin == "topleft":
        left, top = 0, 0
    elif origin == "topright":
        left, top = w - cw, 0
    elif origin == "bottomleft":
        left, top = 0, h - ch
    elif origin == "bottomright":
        left, top = w - cw, h - ch
    elif origin == "center":
        left, top = (w - cw) // 2, (h - ch) // 2
    else:
        raise ValueError(f"unknown origin: {origin}")
    return (left, top, left + cw, top + ch)


def main():
    ap = argparse.ArgumentParser(description="9:16 auto-crop (default 95% top-left).")
    ap.add_argument("input", help="Path to the source image")
    ap.add_argument("--factor", type=float, default=0.95, help="Crop factor (default 0.95)")
    ap.add_argument("--origin", default="topleft", choices=sorted(ORIGINS),
                    help="Crop anchor (default topleft)")
    ap.add_argument("--out", default=None, help="Output path (default: <input>_crop95_topleft.png)")
    args = ap.parse_args()

    img = Image.open(args.input)
    w, h = img.size
    box = compute_box(w, h, args.factor, args.origin)
    cropped = img.crop(box)

    out = args.out or str(Path(args.input).with_name(
        Path(args.input).stem + "_crop95_topleft.png"))
    cropped.save(out)

    print(f"original : {w} x {h}  ratio {w/h:.4f}")
    print(f"crop box : {box}")
    print(f"cropped  : {cropped.size[0]} x {cropped.size[1]}  "
          f"ratio {cropped.size[0]/cropped.size[1]:.4f}")
    print(f"saved    : {out}")


if __name__ == "__main__":
    main()
