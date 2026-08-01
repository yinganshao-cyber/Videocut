---
name: poster-9x16
description: 竖版 9:16 动态海报生成（仅此职责）。按「模板套件」概念——套件=皮肤视觉系统(01金/02蓝/03翡翠/04绯红/05极简/06紫)×件=元素版式(01观点/02数据/03对比/04通知)，命名 template_{套件}_{件}——把文案/主题拆解为符合套件呈现标准的文字、数据、图表板块，组装成可在「海报工具」中完美打开的 9:16 动态海报 HTML，并自主把工具可调节参数（字体缩放、玻璃框、背景视频、背景音乐、历史卡片命名）作为默认值烘焙进该海报。不负责写文案、不生成背景图、不做 PNG/MP4 导出。
agent_created: true
---

# poster-9x16 · 9:16 竖版动态海报（单一职责 · 套件版）

只做一件事：把输入（主题/文案，或已结构化的 `POSTER.json`）变成一张**严格遵循模板套件**的 9:16 动态海报 HTML，并把它在「海报工具」里需要的可调参数**作为默认值烘焙进文件**。其它一概不管。

## 三条硬规则（每次构建都必须遵守）
1. **跨件混排，不套死单元素**：按内容结构在一套件内挑选合适的元素块（文字框 / 柱状图 / 图表 / 四宫格 / 对比表），用 `customHtml` 组装成贴合内容的版式，**不要**机械地套用 view/data/compare/notice 中的某一个。
2. **背景视频按时长多选、总量封顶**：用 `--auto-videos` 自动挑选，使背景视频**总时长严格落在 10s < 总时长 ≤ 20s**（可多选凑时长，但绝不超 20s）。无 ffprobe 时脚本内置纯 Python 解析 mp4 时长，同样生效。
3. **文案生成 / 改写必须调用 `/copy-rewriter` 技能**：本技能不自行杜撰文案；凡涉及写文案、改写、整合，一律委托 copy-rewriter（模式一高保真改写 / 模式二片段整合），并遵循其「准确 > 吸睛」「数字用「」高亮」规范。财经内容须保留适当性与风险提示，不得编造监管门槛数字。

## 模板套件概念（核心）
- **套件(suite) = 一个皮肤（视觉系统）**。本工具共 6 套件：
  - `01` 金 gold（鎏金社论）· `02` 蓝 blue（智蓝科技）· `03` 翡翠 emerald（自然/健康）· `04` 绯红 crimson（势能/盛典）· `05` 极简 minimal（克制编辑）· `06` 紫 purple（霓虹高端）
- **件(element) = 套件内的一种元素版式**。每套件含 4 件：
  - `01` view 观点叙述型 · `02` data 数据分析型 · `03` compare 方案对比型 · `04` notice 信息通知型
- **命名**：`template_{套件}_{件}.html`。例：蓝色套件的 4 件 = `template_02_01`(view) … `template_02_04`(notice)。完整清单与每套件适合的视频背景色见 `tool/templates/视频背景配色指南.md`。
- **参考单位 = 整套件**：生成时以「某套件」为单位取视觉一致性（配色/字体/边框/动效/滤镜），再在其中按文案取 1 件或多件元素自由组合出新页面，而非死板套用某个固定页。

## 职责边界（明确「不做」）
- ❌ 不自行杜撰 / 编造文案。涉及文案改写或生成时，**必须调用 `/copy-rewriter` 技能**（模式一 / 模式二）产出结构化文案，本技能只负责把其产出**拆解、结构化**并烘焙进套件字段；若用户只给主题，交由 copy-rewriter 做最小化结构化拆分，**不替用户虚构叙事、不编造数据**。
- ❌ 不生成背景图（那是 `vertical-bg-9x16` 的职责；如上游已给背景图，可用 `--bg` 内嵌）。
- ❌ 不做 PNG / MP4 导出（工具外壳负责）。
- ❌ 不实现工具栏 / 保存 UI（工具外壳负责）。
- ✅ 只负责：**选套件+选件 → 拆解 → 组装 → 生成 HTML → 烘焙默认参数 → 确保工具可完美打开**。

## 选套件 + 选件（生成前的两步判断）
1. **选套件（视觉系统）**——按主题/品牌调性，或背景视频的色彩风格（强约束，见配色指南）：
   - 金融 / OTC / 暖金夜景 / 礼遇庆典暖调 → `01` 金
   - 科技 / 数据 / 星空极光 / 冷蓝视频 → `02` 蓝
   - 自然 / 健康 / 环保 / 绿调视频 → `03` 翡翠
   - 势能 / 开业 / 优惠 / 红调光效视频 → `04` 绯红
   - 极简编辑 / 高级灰 / 灰阶柔光视频 → `05` 极简
   - 紫调 / 高端 / 神秘 / 夜间霓虹 / 紫调视频 → `06` 紫
   - 用户没指定且无明显倾向：默认 `01` 金。
2. **选件（元素版式）**——按文案结构：
   - 纯观点/科普/一句话主张 → `01` view
   - 数据/指标/排名/透视 → `02` data
   - 对比/差异/多方案选型 → `03` compare
   - 通知/活动/福利/CTA → `04` notice
   - **混合文案**：可在同一套件内取多件（如 view 的 lead + compare 的表），套件保证视觉一致。实现上挑一件作主模板（最贴近主结构的件），把其它件的字段也填进去；若套件 render 不支持混排，优先选主结构那件，其余用 `customHtml` 补足（见下）。
- **默认模板 = `template_01_01`**（套件01·金·view）。用户未指定时一律用它。
- 用户显式指定 `template_XX_YY` 时，**严格遵循该套件该件**的版式/装饰/配色系统；**不要添加模板未约定的任何样式 / 装饰 / 配色**。
- 「高现代美学」来自对套件规范的精准执行（留白、层级、可读性、安全区），而非自行添加装饰。
- 安全区：底部 18–22% 留给平台字幕，关键文字不沉底；画布固定 `684×1216`（9:16）。

## 跨件混排（默认做法）：一套件内组合多个元素

不要把「选件」理解成「只能用一个元素」。同一套件（同一皮肤）内的 4 个元素各有可复用的版式块，**按内容结构挑最合适的块拼成一张海报**：

- 文字框 / 观点叙述 → view 的 `pz-lead`(定义段) / `pz-points`(要点列表) / `pz-quote`(金句)
- 数据透视 → data 的 `pz-kpi`(指标卡) / `pz-bars`(柱状图) / `pz-insight`(洞察)
- 方案 / 人群对比 → compare 的 `pz-cmp3`(多列对比表，可改 2 列做「适合 vs 不适合」)
- 福利 / 行动号召 → notice 的 `pz-notice` / `pz-cta`

**组装方式（关键）**：在 `POSTER.json` 里写 `customHtml`（一段 `.pz-*` 结构）+ `customCss`（仅微调套件已定义的配色/栏宽），渲染时皮肤类 `tpl-<skin>` 自动套用，配色/字体/动效全继承。注意：一旦设置 `customHtml`，模板 `render()` 会**提前 return**，因此**标题(header) 与 风险提示(risk) 也必须写进 `customHtml` 里**（用下方片段），否则标题与免责会丢失。

可复用片段（直接复制填空，套件 CSS 已定义样式）：
```html
<!-- 标题区（务必保留，否则无标题）-->
<header class="pz-head">
  <div class="pz-kicker">KICKER</div>
  <h1 class="pz-h1"><span class="row">标题第一行</span><span class="row">标题第二行</span><span class="sub">副标题</span></h1>
</header>
<!-- 定义段 -->
<section class="pz-glass pz-lead"><div class="pz-seclabel">小标题</div><p class="pz-lead-t">正文…</p></section>
<!-- 要点列表 -->
<section class="pz-glass pz-points"><div class="pz-seclabel">小标题</div>
  <div class="pz-pt"><div class="pz-no">1</div><p>要点一</p></div>
  <div class="pz-pt"><div class="pz-no">2</div><p>要点二</p></div></section>
<!-- 对比表（2 列示例：适合 vs 不适合）-->
<section class="pz-glass pz-cmp3 two">
  <div class="chead"><div class="ch dim">维度</div><div class="ch">适合</div><div class="ch">不适合</div></div>
  <div class="crow"><div class="cdim">资质</div><div class="cell best">合格/专业投资者</div><div class="cell nega">普通散户</div></div>
</section>
<!-- 金句 -->
<section class="pz-glass pz-quote"><p>金句…</p></section>
<!-- 风险提示（务必保留）-->
<footer class="pz-glass pz-risk"><div class="pz-t">风险提示</div><p>免责…</p></footer>
```
配套 `customCss`（2 列对比 + 负向红字）：
```css
.pz-cmp3.two .chead,.pz-cmp3.two .crow{grid-template-columns:84px 1fr 1fr;}
.pz-cmp3.two .cell.nega{color:var(--down);}
.pz-cmp3.two .chead .ch:nth-child(3){color:var(--down);}
```
文案里的关键数字 / 术语用「」包裹 → 自动高亮（`.pz-num`）。

## 各件内容字段（POSTER.json schema）
生成前务必 `Read` 对应模板确认字段名；只填该件支持的字段，不要夹带该件没有的结构。所有件共用：`width/height`(默认 684/1216，build_poster 会自动补)、`accent`(可选强调色)、`kicker/title1/title2/subtitle`、`risk`(免责，建议保留)。
- **view（件01）**：`lead`(核心定义段)、`points[]`(要点，每项字符串)、`quote`(金句)。
- **data（件02）**：`kpis[]`(每项 `{k, v, warn?}`)、`bars[]`(每项 `{lab, val, max, down?}`)、`insight`(洞察段)。
- **compare（件03）**：`cols[]`(每项 `{name, tag?}`，通常 3 列)、`rows[]`(每项 `{dim, a, b, c, better?}`，`better` 标 `'a'/'b'/'c'` 更优列)、`note`(小结)。
- **notice（件04）**：`notice`(开场说明)、`benefits[]`(礼遇，每项字符串)、`cta`(行动号召)。
- **customHtml / customCss**：需要超出套件版式（如多件混排、特殊版式）时，用 `customHtml` 直接写 `.pz-*` 结构（套件皮肤类 `tpl-<skin>` 仍生效，配色自动套用），`customCss` 仅微调套件**已定义**的配色/调性，**不用来新增版式**。文案里用「数字」包裹关键数字 → 自动高亮（`.pz-num`），可用此机制突出数据。

## 生成流程
1. 拆解文案为所选套件/件的 `POSTER.json`（依上）。
2. 生成 HTML：
   ```bash
   python tool/build_poster.py --name <卡片名> --content POSTER.json --template <套件_件> [--bg <背景图>]
   # 例如（金·观点）：python tool/build_poster.py --name poster_otc_intro --content POSTER.json --template template_01_01
   # 例如（蓝·对比）：python tool/build_poster.py --name poster_tools --content POSTER.json --template template_02_03
   # 输出 tool/output/<卡片名>.html
   ```
   - `<卡片名>` 即历史记录里卡片的显示名（见下文「改名」）。命名要可读、具描述性（如 `poster_otc_stock_futures_t5`），不要用乱码。
3. **烘焙默认参数**（关键步骤，见下）。
4. 校验（见下）。

## 烘焙默认参数（本技能的核心交付之一）
调用技能自带的烘焙脚本，把工具可调节参数作为默认值写进刚生成的 HTML：
```bash
python .workbuddy/skills/poster-9x16/scripts/bake_defaults.py \
  --html tool/output/<卡片名>.html --name <卡片名> \
  --font-pct 6 --bg-zoom 6 \
  --panel-color "0,0,0" --panel-alpha 54 --panel-blur 10 \
  --auto-videos generated_videos --auto-audio generated-music
```
各参数含义与取值建议：
- **字体缩放 `--font-pct`**：百分比，0=原始。一般 0~12，依内容密度定（内容多→调小，留白多→可略大）。
- **背景缩放 `--bg-zoom`**：百分比，0=原始（cover），**默认 6（+6%）**，建议 0~15。预览与合成 MP4 的背景放大一致。
- **玻璃框 `--panel-color/--panel-alpha/--panel-blur`**：半透明暗场最通用（`0,0,0 / 54 / 8~12`）。浅色套件可改用对应套件的暗色。
- **背景视频（总时长必须 10s < 总时长 ≤ 20s）**：用 `--videos a.mp4 b.mp4 ...` 显式指定（自行确保总量在区间），或用 `--auto-videos <目录>` **自动多选**片段，使总时长严格落在 **(10s, 20s]**（刚好超过 10s、绝不超 20s；算法优先选单段落就在区间的片段，否则子集搜索最短组合）。时长探测优先 `ffprobe`，**无 ffprobe 时脚本内置纯 Python 解析 mp4/m4v/mov 的 mvhd**（webm 等回退 5s 估计），因此即使本机没装 ffmpeg 也能正确按时长挑选。脚本**只记录视频原始路径**，以 `/file?p=<绝对路径>` 引用（由本地服务 `serve.py` 按原路径读取），**不再复制**到 `tool/media/<卡片名>/`，避免每个海报都重复存一遍视频。
- **背景音乐**：用 `--audio x.mp3` 或 `--auto-audio <目录>` 自动选一首，同样只记录原始路径，以 `/file?p=<绝对路径>` 引用，不复制。

> **媒体库下拉（海报只存引用、不复制 · 文件夹锁定）**：工作室工具栏的「背景图 / 背景视频 / 背景音乐」三处各是一个**锁定文件夹的下拉框**，不提供自由上传 / 任意目录浏览：
> - 背景图 → 仓库根 `images/`
> - 背景视频 → 仓库根 `videos/`
> - 背景音乐 → 仓库根 `music/`
> 下拉框由服务端 `/api/media-folder?folder=images|videos|music` 填充（folder 白名单锁定、仅列媒体扩展名、递归深度 ≤2，例如 `videos/视频素材/...`）。选择后海报只保存 `/file?p=<绝对路径>` 引用、不复制文件；重启 `serve.py` 时 `/file` 路由按绝对路径重新加载，实现「保存引用 → 重启重载」。旧版「媒体库」自由浏览面板与文件上传式选择已移除，统一为锁定文件夹下拉，避免误选或越界。
> 固定视频库（`generated_videos/`、`generated-music/`）仍是生成期 `--auto-videos/--auto-audio` 的默认来源；工作室里对应下拉则读 `videos/`、`music/`（同一批素材常同时放在两处）。

> 背景图用 `--bg <绝对路径或URL>` 在生成期内嵌；在工作室里由 `images/` 下拉框选择。否则海报以暗场 + 背景视频呈现。

## 历史卡片「改名」
历史记录卡片名 = 输出文件名（去 `.html`）。**改名 = 第 2 步 `--name` 取一个可读、具描述性的名字**，不要留 `poster`/`test` 之类无意义名。
（可选）若本地 `serve.py` 正在运行，可再把更友好的展示标题写入 DB：
```bash
curl -X PUT "http://localhost:8010/api/posters?name=<卡片名>&title=<友好标题>"
```

## 确保「在工具中完美打开」的校验
生成并烘焙后，至少静态确认：
- HTML 含 `<script src="/app/html-to-image.js">` 与 `<script src="/app/poster-bridge.js">`（绝对路径，由本地服务器提供）。
- HTML 暴露 `window.__poster = { el, bgImageEl, bgVideosEl, getConfig, setConfig, render }`（`build_poster` 已保证）。
- 烘焙脚本输出显示视频/音乐以 `/file?p=<绝对路径>` 引用（路径方式，未复制；`tool/media/<卡片名>/` 下无视频副本）。
- 启动工具：`python tool/serve.py`（或 `启动海报工具.bat`），浏览器开 `http://localhost:8010/poster-studio.html`，确认该海报出现在历史记录、打开后背景视频在播、工具栏滑块/玻璃框显示的是烘焙的默认值（而非 0/默认），点「合成 MP4」能带上背景视频与音乐。

## 工具契约速查（不要破坏）
- 海报只保留 9:16 画布 + `render()` + `window.__poster` 桥，**不内联工具栏**。
- 背景视频元素 `#bgVideos`、背景图 `#bgImage` 由 poster-bridge 控制。
- MP4 合成仅叠加文字层（透明），背景视频自然透出；合成时读取 `--bg-zoom` 与玻璃框，故烘焙的缩放/玻璃框对视频同样生效。
