---
name: vertical-bg-9x16
description: "Generate a true 9:16 vertical portrait background image from a user-defined description, then automatically crop it to 95% of its original dimensions from the top-left corner. Use when the user asks to create a vertical or portrait background picture, wallpaper, story or short-video backdrop, phone lock screen, or any 9:16 image whose content is described in words and wants the 95% top-left crop applied automatically without manual resizing."
agent_created: true
---

# Vertical Background 9:16

## Overview

Produce a **true 9:16 vertical background image** whose content is fully defined
by the user's description, then **automatically crop** the result to **95% of its
original size, anchored at the top-left corner**. The image generation is driven
by the user's prompt; the 95% crop is a fixed, automated post-step.

## When To Use

- User asks for a 9:16 / 竖版 / portrait / vertical background, wallpaper, or
  backdrop described in words (e.g. "悬崖、白云、惊涛拍岸的竖版背景图").
- User wants a short-video / story / phone-screen sized image.
- User explicitly wants a generated image **plus** an automated 95% top-left crop.

Do **not** use this skill for arbitrary aspect ratios or for crops the user wants
to control manually (center, custom percentage, custom anchor). For those, handle
ad hoc instead.

## Workflow

### Step 1 — Collect the background description

Confirm the user has supplied a clear description of the image content (subject,
mood, style). If missing or vague, ask one concise clarifying question before
generating. The description is the user's own definition of the background.

### Step 2 — Generate the 9:16 image

Invoke the **ImageGen** tool (deferred tool — call via `DeferExecuteTool` with
`toolName: "ImageGen"`). Use these parameters:

- `prompt`: the user's description, prefixed with "A true 9:16 vertical portrait
  composition," and suffixed with quality cues ("highly detailed, photorealistic"
  or a requested style). Keep the user's described subject intact.
- `size`: a 9:16 dimension, e.g. `"1080x1920"`. The generator may emit a
  different resolution (observed: `720x1280`) but **always preserves the 9:16
  ratio** — never assume a fixed pixel size; the crop script reads actual size.
- `quality`: `"high"`.
- `style`: `"realistic"` unless the user requests otherwise.
- `output_dir`: a stable workspace folder (e.g. `generated-images`).

Inform the user that image generation consumes separate credits (~5–10 per image)
before generating.

### Step 3 — Automated 95% top-left crop

Run the bundled script `scripts/crop_9x16.py`. It reads the **actual** generated
image dimensions, computes 95% of width and height (which keeps the 9:16 ratio),
and crops from the top-left origin `(0, 0)`.

```bash
"D:\Videocut\.venv\Scripts\python.exe" <skill_dir>/scripts/crop_9x16.py "<path-to-generated-image.png>"
```

The script writes `<original>_crop95_topleft.png` next to the source and prints
the resulting size and ratio for verification. Cropping factor and anchor are
overridable via `--factor` and `--origin` (topleft|topright|bottomleft|
bottomright|center) if needed, but the skill's default is `0.95` + `topleft`.

> **Pillow 已随项目 venv 安装**：`D:\Videocut\.venv\Scripts\python.exe` 已自带 Pillow 12.x，裁剪脚本**务必用该 venv 的 python 调用**（见上方命令），不要直接 `python`——否则会落在没有 Pillow 的解释器上而报错。脚本本身也带缺失自举：若以任意 python 调用且缺 Pillow，会自动改用项目 venv 的 python 重跑本脚本，无需手动安装。

### Step 4 — Present the result

Present the **cropped** file (and optionally the original) to the user with
`present_files`. Report the final dimensions and confirm the ratio is 9:16.

## Resources

### scripts/crop_9x16.py
Deterministic auto-crop utility. Reads real image size, crops FACTOR (default
0.95) from a chosen ORIGIN (default topleft), verifies the 9:16 ratio, and saves
a sibling `_crop95_topleft.png`. This is the automation that makes the 95% crop
hands-off.

## Notes / Pitfalls

- **Never** use `1024x1536` for "9:16" — that is 2:3, not 9:16. Always request a
  9:16 dimension and let the generator keep the ratio.
- The crop must read the **actual** output size, not a hardcoded assumption,
  because the generator may downscale (e.g. 1080x1920 → 720x1280).
- 95% of both width and height preserves 9:16 exactly (same scale factor).
