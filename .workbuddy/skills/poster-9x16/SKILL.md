---
name: poster-9x16
description: 竖版 9:16 动态海报生成。用 /frontend-design（或用户指定的设计技能）设计手机端海报：未指定模板时默认采用 template1（结构化版式），指定 template1/2/3/4/5 时严格遵循用户。支持背景图/视频、一键导出 PNG 与合成 MP4，生成后自动进入海报工具。
---

# poster-9x16 · 9:16 竖版动态海报

把一段文案 / 主题，做成一张 **9:16 竖版、面向手机端** 的动态海报 HTML，放进「海报工具」里预览、调整、导出 PNG / 合成 MP4。

## 模板规则（核心）

- **默认 = `template1`**（鎏金社论版式）。用户未指定模板时一律用 template1。
- **用户指定模板**：`template1 / template2 / template3 / template4 / template5` 是结构化玻璃卡版式，指定时严格用该模板。
  - `template1` 鎏金社论（金 + 墨蓝，最通用，组件库最全）
  - `template2` 机械/科技风（mecha）
  - `template3` 海岸/清新风（coast）
  - `template4` 翡翠绿黑风（green-black），含条形图、权益对比表、底部申明栏
  - `template5` 紫粉霓虹风（neon），参考加密资产/金融科技暗色紫粉光晕 UI，含三列概念卡、条形图、对比表、华丽流光
- **用户指定风格/调性**（如"国潮风""极简""科技蓝"）：在所选模板（默认 template1）基础上，用 `customCss` 锁定该调性落地，**不另行自由发挥版式**。
- **不再支持自由风格**：原 `template-free` 已移除，所有海报均基于 template1/2/3/4/5 的结构化版式。

## 手机端强制要求（生成时必须做到）

海报在手机上以全屏 9:16 呈现，务必充分考虑整张海报：

1. **比例 9:16**：内部画布固定 `684×1216`，预览等比缩放适配窗口。
2. **整张布局美观**：有呼吸感，留白与信息密度平衡；视觉重心清楚，不挤不散。
3. **字体大小配比合理**：建立清晰层级（主标题 / 副标题 / 正文 / 注解），字号梯度自然；中文用系统字体或稳妥 Web 字体。
4. **配色协调**：主色 + 强调色 + 中性背景三者和谐、对比足够可读；避免高饱和撞色与千篇一律的 AI 渐变。
5. **安全区**：内容整体靠上，底部约 **18–22% 留白**给平台字幕（抖音 / 快手 / 视频号）；关键文字绝不沉底。
6. **可读性优先**：无论什么底色，文字需有保证可读的处理（描边、暗化叠层、玻璃底或足够对比）。

## 生成方式

内容统一写成 `POSTER.json`，再交给生成器：

```bash
python tool/build_poster.py --name <文件名> --content <POSTER.json> [--bg <背景图>] [--template template1|template2|template3|template4|template5]
```

- **不加 `--template` 时默认 `template1`**。
- `--template free` 已不再支持（会报错并列出可用模板）。
- 输出到 `D:\Videocut\tool\output\<文件名>.html`。

  运行时依赖（`html-to-image.js` / `poster-bridge.js` / `studio-toolbar.js` / `vendor/ffmpeg/*`）**不再随每张海报复制**，而是由本地服务器从 `/app` 统一提供（`tool/serve.py` 把 `tool/app` 暴露为 `/app`），海报页改用根路径引用（`/app/html-to-image.js`、`/app/poster-bridge.js`、`/app/vendor/ffmpeg/worker.js`），彻底消除重复拷贝，离线合成 MP4 仍可用。
- `POSTER` 结构：
  - **template1**：`title1` `title2` `subtitle` `kicker`、`upPct/downPct/lock`（示例/对比块）、`points[]`、`quote`、`risk`、`accent`、`watermark`。
  - **template4**：`title1` `title2` `subtitle` `kicker`、`chartLabel` + `bars[]`（条形图）、`tableLabel` + `tableHead[]` + `tableRows[][]`（对比表）、`notesLabel` + `notes` + `tags[]`（底部申明栏）。
  - **template5**：`title1` `title2` `subtitle` `kicker`、`concepts[]`（三列概念卡：icon/lab/hint）、`chartLabel` + `bars[]`（条形图）、`tableLabel` + `tableHead[]` + `tableRows[][]`（三列对比表）、`notesLabel` + `notes` + `tags[]`（底部申明栏）。
  - 或 `customHtml` 整体替换内容层（仍套用模板版式与玻璃卡样式）。
  - `customCss` 页面级样式，用于微调配色/调性。
  - `bgImage` 可放 dataURL 内嵌，或留空由页面内上传。
  - 文案里用 `「数字」` 包住关键数字会**自动金色高亮**（`.pz-num`）。

## 使用流程

1. 准备内容（可选）：`/copy-rewriter` 产出结构化文案 → 规划内容结构（标题 / 副标 / 要点 / 金句 / 风险）。
2. 写 `POSTER.json`（见上）。
3. 生成：上述 `build_poster.py` 命令（默认 template1）。
4. 预览与导出：双击仓库根的 **`启动海报工具.bat`**（或 `python run_poster_tool.py`）→ 打开 `http://localhost:8010/poster-studio.html`：
   - 上方 iframe 预览当前海报，**右侧是工具栏**（左侧/外壳唯一归属，不随海报生成而生成）；
   - 下方「历史生成记录」横向一行、可鼠标滚轮滑动；
   - 工具栏可上传背景图 / 视频、调字体 / 背景 / 玻璃框、实时编辑 JSON、导出 PNG、合成 1080p / 4K MP4。
   - **MP4 必须经本地服务器（`http://localhost`）打开**，因 Web Worker 受同源限制，`file://` 双击时 PNG 可用、MP4 不可用。

## 工具栏契约（海报页自身不内联工具栏）

- 每张海报页只保留 9:16 画布 + `render()` + `window.__poster` 桥，**不内联任何控件**。
- 页尾加载 `/app/html-to-image.js` 与 `/app/poster-bridge.js`（无 UI 能力桥：背景/字体调节、PNG/MP4 导出）。
- 真正的工具栏 UI 在**外壳** `poster-studio.html` 的 `studio-toolbar.js`，通过 `iframe.contentWindow.__poster` 操作当前海报。
- `window.__poster` 桥约定：
  ```js
  window.__poster = {
    el: document.querySelector('.poster'),
    bgImageEl: document.getElementById('bgImage'),
    bgVideosEl: document.getElementById('bgVideos'),
    getConfig: () => POSTER,
    setConfig: (o) => Object.assign(POSTER, o),
    render
  };
  ```
- MP4 合成只叠加 `.pz-content`（透明），背景图 / 视频自然透出。

## 注意

- **MP4 合成本地化（无需联网）**：ffmpeg.wasm 已 vendor 到 `tool/app/vendor/ffmpeg/`，模板通过 `new Worker('/app/vendor/ffmpeg/worker.js')` 调用，不依赖任何外网 CDN。
- `backdrop-filter` 模糊在个别浏览器导出时可能不渲染，但玻璃卡仍有半透明底，文字清晰。
- 背景图建议用上传方式得到 dataURL，避免跨域污染导致导出失败；上传视频最好 9:16，非 9:16 会被裁切到中心。
- `customHtml` 内不要写 `</script>`（会破坏页面脚本块）；交互逻辑请放进骨架脚本，而非 customHtml。
- 历史记录由 `tool/serve.py` 的 `GET /api/posters` 实时扫描 `tool/output/`（自动排除 `template*` 与工具自身）；端口 8010 被占用会自动顺延。
- 字体/背景缩放、玻璃框调节对 template1/2/3/4/5 的结构化组件生效；若用 `customHtml` 完全自定义了内容层，缩放会整体 `transform: scale`、玻璃框可能无对应对象（属预期）。
