#!/usr/bin/env python
"""Batch 9:16 auto-crop tool (standalone, local).

Extracted from the vertical-bg-9x16 skill's cropping logic so it can be used
on its own, on whole folders, without image generation.

For every input image it crops FACTOR (default 0.95) of the width and height
from a chosen ORIGIN (default topleft). Because sources may be any resolution,
the ACTUAL size of each file is read (no hardcoded assumptions). The crop keeps
the original aspect ratio when factor is applied to both axes.

Examples
--------
Batch a folder (writes <stem>_crop95_topleft.<ext> into out_dir):
    python crop_batch.py "D:/Videocut/images" --out "D:/Videocut/images/cropped"

Single file, skill-compatible (sibling with suffix):
    python crop_batch.py photo.png

Custom factor / anchor / suffix:
    python crop_batch.py "D:/in" --out "D:/out" --factor 0.9 --origin center

Pillow bootstrap: if PIL is missing for the current interpreter, the script
re-execs itself with a Python that has Pillow (known project venvs, then a
pip-install fallback), so no manual setup is required.
"""
import subprocess
import sys
import os

# --- Pillow bootstrap (same idea as the skill's crop_9x16.py) ---------------
def _ensure_pil():
    try:
        import PIL  # noqa: F401
        return
    except ImportError:
        pass
    candidates = [
        r"D:\Videocut\.venv",
        r"C:\Users\0926\.workbuddy\binaries\python\envs\default",
    ]
    for venv in candidates:
        vpy = (os.path.join(venv, "Scripts", "python.exe")
               if sys.platform.startswith("win")
               else os.path.join(venv, "bin", "python"))
        if os.path.exists(vpy):
            sys.exit(subprocess.run([vpy, *sys.argv]).returncode)
    subprocess.run([sys.executable, "-m", "pip", "install", "Pillow"], check=True)

_ensure_pil()

import argparse
from pathlib import Path
from PIL import Image, ImageDraw, ImageFont

ORIGINS = {"topleft", "topright", "bottomleft", "bottomright", "center"}
DEFAULT_EXTS = ["png", "jpg", "jpeg", "webp", "bmp", "tiff", "tif"]


def compute_box(w, h, factor, origin):
    """Return (left, top, right, bottom) crop box."""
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


def crop_one(src, out_path, factor, origin):
    with Image.open(src) as img:
        w, h = img.size
        box = compute_box(w, h, factor, origin)
        cropped = img.crop(box)
        cropped.save(out_path)
    return w, h, cropped.size, box


def make_preview(src, out_path, factor, origin):
    """Draw the crop box on the original (dim outside, bright border inside)
    so the user can visually verify factor/origin before committing."""
    with Image.open(src) as img:
        w, h = img.size
        box = compute_box(w, h, factor, origin)
        base = img.convert("RGBA")
        dim = Image.new("RGBA", (w, h), (0, 0, 0, 130))
        dimmed = Image.alpha_composite(base, dim)
        orig = img.convert("RGBA")
        dimmed.paste(orig.crop(box), box)  # keep crop area bright
        draw = ImageDraw.Draw(dimmed)
        bw = max(2, int(round(w * 0.004)))
        draw.rectangle(box, outline=(232, 192, 125, 255), width=bw)
        try:
            font = ImageFont.truetype("arial.ttf",
                                      max(16, int(round(h * 0.022))))
        except Exception:
            font = ImageFont.load_default()
        label = (f"{int(box[2] - box[0])}x{int(box[3] - box[1])}  "
                 f"factor {factor:.2f}  {origin}")
        draw.text((box[0] + 8, box[1] + 8), label,
                  fill=(232, 192, 125, 255), font=font)
        dimmed.convert("RGB").save(out_path)
    return w, h, box


def collect_inputs(input_path, recursive, exts):
    p = Path(input_path)
    files = []
    if p.is_dir():
        pattern = "**/*" if recursive else "*"
        for f in p.glob(pattern):
            if f.is_file() and f.suffix.lower().lstrip(".") in exts:
                files.append(f)
    else:
        files.append(p)
    return sorted(files, key=lambda x: str(x))


def main():
    ap = argparse.ArgumentParser(
        description="Batch 9:16 auto-crop (default 95%% top-left).")
    ap.add_argument("input", help="Input image file or directory of images")
    ap.add_argument("--out", default=None,
                    help="Output file (single input) or output directory (batch). "
                         "Default: sibling file with --suffix.")
    ap.add_argument("--factor", type=float, default=0.95,
                    help="Crop factor applied to both axes (default 0.95)")
    ap.add_argument("--origin", default="topleft", choices=sorted(ORIGINS),
                    help="Crop anchor (default topleft)")
    ap.add_argument("--suffix", default="_crop95_topleft",
                    help="Suffix for auto-named outputs (default _crop95_topleft)")
    ap.add_argument("--ext", default=",".join(DEFAULT_EXTS),
                    help="Comma-separated extensions processed in batch mode")
    ap.add_argument("--recursive", action="store_true",
                    help="Recurse into subdirectories (batch mode)")
    ap.add_argument("--preview", action="store_true",
                    help="Write a preview PNG with the crop box drawn "
                         "(dim outside, bright border inside) instead of cropping")
    ap.add_argument("--dry-run", action="store_true",
                    help="List what would be done without writing files")
    args = ap.parse_args()

    if not (0 < args.factor <= 1):
        ap.error("--factor must be in (0, 1]")

    exts = [e.strip().lower().lstrip(".") for e in args.ext.split(",") if e.strip()]
    inputs = collect_inputs(args.input, args.recursive, exts)
    # avoid re-processing our own output artifacts in the same folder
    skip = ["_preview"]
    if not args.preview:
        skip.append(args.suffix)
    inputs = [p for p in inputs if not any(p.stem.endswith(s) for s in skip)]
    if not inputs:
        print("No matching image files found.")
        sys.exit(0)

    # Resolve output target
    out_dir = None
    single_out_file = None
    if args.out:
        op = Path(args.out)
        is_dir_target = (len(inputs) > 1) or Path(args.input).is_dir() \
            or op.is_dir() or op.suffix == ""
        if is_dir_target:
            out_dir = op
        else:
            single_out_file = op

    if out_dir is not None:
        out_dir.mkdir(parents=True, exist_ok=True)

    ok = 0
    for i, src in enumerate(inputs, 1):
        suffix = "_preview" if args.preview else args.suffix
        if out_dir is not None:
            out_path = out_dir / (src.stem + suffix + src.suffix)
        elif single_out_file is not None:
            out_path = single_out_file
        else:
            out_path = src.with_name(src.stem + suffix + src.suffix)

        if args.dry_run:
            print(f"[{i}/{len(inputs)}][dry-run] {src} -> {out_path}")
            ok += 1
            continue

        if args.preview:
            try:
                w, h, box = make_preview(src, out_path, args.factor, args.origin)
                print(f"[{i}/{len(inputs)}] PREVIEW {src.name}: {w}x{h} "
                      f"box={box} -> {out_path}")
                ok += 1
            except Exception as e:
                print(f"[{i}/{len(inputs)}] ERR {src.name}: {e}")
            continue

        try:
            w, h, csize, box = crop_one(src, out_path, args.factor, args.origin)
            print(f"[{i}/{len(inputs)}] OK  {src.name}: {w}x{h} -> "
                  f"{csize[0]}x{csize[1]}  box={box}")
            ok += 1
        except Exception as e:  # keep batch going on a bad file
            print(f"[{i}/{len(inputs)}] ERR {src.name}: {e}")

    print(f"\nDone: {ok}/{len(inputs)} cropped"
          + (" (dry-run)" if args.dry_run else "")
          + (f" -> {out_dir}" if out_dir else ""))


if __name__ == "__main__":
    main()
