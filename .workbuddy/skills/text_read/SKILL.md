---
name: text_read
description: 文案转语音播报（text-to-speech）。把一段文案（直接文本或 .txt 文件）合成为 mp3 语音，可选同时生成 SRT 字幕；支持音色/语速/音调调节。底层用 edge-tts（隔离 venv 已装）。不负责写文案、不做视频合成，只把"文字"变成"可播报的语音文件"，并落成项目固定媒体库 generated_voices/ 以便海报/播报工具以 /file?p= 引用、零复制。
agent_created: true
---

# text_read · 文案转语音播报（单一职责）

只做一件事：把输入文案变成一段**可播报的语音 mp3**（必要时附带 SRT 字幕）。其它一概不管。

## 职责边界（明确「不做」）
- ❌ 不写营销文案 / 不创作内容。只把**用户给的现成文案**读进来合成语音；若用户只给主题，先请用户确认文案（或由上游 copy-rewriter 产出文案）再合成。
- ❌ 不做视频合成 / MP4 导出（那是海报工具 `serve.py` 的职责）。
- ❌ 不内联到海报 HTML（语音文件以路径引用方式交给上游使用）。
- ✅ 只负责：**取文案 → 选音色/语速 → 合成 mp3（+可选 SRT）→ 落到 generated_voices/ → 返回路径**。

## 调用流程（标准三步）
1. **确认文案**：用户给的 `--text` 原文，或 `--file 文案.txt`。文案不要用引号包整段（避免转义问题），优先用 `--file` 落盘后再传。
2. **合成语音**：
   ```bash
   # 用已装 edge-tts 的隔离 venv 运行（脚本会自动定位该 venv，用任何 python 调都可）
   python .workbuddy/skills/text_read/scripts/speak.py \
       --file 文案.txt \
       --voice zh-CN-XiaoxiaoNeural \
       --out generated_voices/narration_01.mp3
   # 需要字幕（给视频配旁白时很有用）：
   python .workbuddy/skills/text_read/scripts/speak.py \
       --text "欢迎收看本期投资观察。" \
       --voice zh-CN-YunyangNeural --rate 5 --pitch 0 \
       --out generated_voices/news_01.mp3 --srt generated_voices/news_01.srt
   ```
   - 不指定 `--out` 时，默认落到 `generated_voices/<文案前40字>.mp3`（自动建目录）。
3. **返回引用**：把生成的 mp3（及 SRT）绝对路径告诉用户；接到海报/播报流程时用 `/file?p=<绝对路径>` 引用，**不要复制**文件。

### 参数说明
- `--voice`：音色 ShortName（默认 `zh-CN-XiaoxiaoNeural` 中文女声，温柔）。
- `--rate`：语速，百分点 `-50`~`+50`（默认 0）。播报类可 `+3~+8` 更明快。
- `--pitch`：音调，赫兹 `-100`~`+100`（默认 0）。
- `--srt`：额外输出字幕文件（基于 edge-tts 词边界时间戳），用于视频旁白字幕。
- `--list-voices [过滤串]`：列出可用音色，如 `--list-voices zh-CN`、`--list-voices en-US`。

## 音色速查（中文播报常用）
按"播报气质"选：
- **沉稳自信·中年男声（新闻播报感）**：`zh-CN-YunyangNeural` ← 投资/财经播报首选
- **年轻活力男声**：`zh-CN-YunxiNeural`
- **低沉浑厚男声**：`zh-CN-YunjianNeural`
- **温柔知性女声**：`zh-CN-XiaoxiaoNeural`（默认）
- **活泼明快女声**：`zh-CN-XiaoyiNeural`
- **专业女声（偏新闻）**：`zh-CN-XiaohanNeural`
- **粤语女声**：`zh-HK-HiuMaanNeural` / **粤语男声**：`zh-HK-WanLungNeural`
- **英文女声**：`en-US-AriaNeural` / **英文男声**：`en-US-GuyNeural` / **英式男声**：`en-GB-RyanNeural`

> 不确定气质时问用户；用户没指定 → 默认 `zh-CN-XiaoxiaoNeural`，财经类默认 `zh-CN-YunyangNeural`。

## 固定媒体库约定（与海报工具一致 · 零复制）
- 语音文件统一落地到仓库根的 **`generated_voices/`**（背景视频在 `generated_videos/`、背景音乐在 `generated-music/`，三者并列、互不混用）。
- 文件名用可读、具描述性的名字（如 `narration_otc_intro.mp3`、`news_2026_q3.mp3`），不要用乱码。
- 下游（海报/播报工具）以 `/file?p=<绝对路径>` 引用该文件；`serve.py` 启动后按原路径重新加载，**不复制**。
- 固定媒体库位置可覆盖：`python tool/serve.py . 8010 --media-root "D:/其它媒体库"`。

## 与海报/播报工具联动
- **给 9:16 海报加旁白**：先 `text_read` 生成 mp3 → 在海报工具工具栏「背景音乐」选该 mp3（或经媒体库选 `generated_voices/` 下的文件），工具只存 `/file?p=` 引用。
- **播报模式**：播报模式的中视频播放栏可把"语音 + SRT 字幕"作为旁白轨加载（由 studio-toolbar.js / serve.py 扩展，详见 poster-studio.html）。
- 校验：合成后用浏览器/播放器试听 mp3；若加了 `--srt`，用播放器加载同名 srt 确认字幕对齐。

## 运行环境（重要）
- 底层依赖 `edge-tts`，已装在隔离 venv：`C:\Users\0926\.workbuddy\binaries\python\envs\default\Scripts\python.exe`。
- `speak.py` 自带**自动定位**：当前 python 若无 `edge_tts`，脚本会用上面那个 venv 解释器重跑自己，因此你用**任意** python 调它都能跑通。
- 若要在别的机器用：先 `python -m pip install edge-tts`，并把 `speak.py` 顶部的 `VENV_PY` 改成该机 venv 路径即可。
