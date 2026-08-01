---
name: create_template
description: 海报工具的「模板创建」技能——把当前工具对模板的硬契约定清楚，并结合用户需求（主题/品牌调性/元素版式）生成一套（或单个）能在工具中完美解析、且完全可调参（字体缩放/背景缩放/玻璃框/背景视频/背景音乐）的 9:16 动态海报模板。只负责视觉系统与元素版式，不写文案、不填内容（内容由 poster-9x16 + build_poster + bake_defaults 负责）。
agent_created: true
---

# create_template · 海报模板创建（规范 + 生成）

把「Videocut 海报工具」对模板的**硬契约**固化成本技能，并结合用户需求生成可直接在工具中打开、调参、合成 MP4 的模板文件（`tool/templates/template_{套件}_{件}.html`）。

> 职责边界：本技能**只做视觉系统（皮肤）+ 元素版式（布局）**。文案/数据/选题由 `poster-9x16` 技能负责，内容注入由 `build_poster.py` 完成，默认调参由 `bake_defaults.py` 烘焙。本技能产出的模板内含**占位演示内容**，真实内容由上游技能覆盖。

---

## 一、模板硬契约（生成前必读，破坏任一条都会「打不开 / 不能调参 / 不能合成」）

### 1. 文件命名与发现
- 命名：`template_{套件}_{件}.html`，套件与件均为**两位数字**（如 `template_01_01`、`template_07_03`）。
- `serve.py` 的 `list_templates()` 用正则 `^template_(\d{2})_(\d{2})\.html$` 发现模板；`build_poster.py` 用 `--template 套件_件` 解析。
- 套件(suite) = 皮肤视觉系统；件(type) = 元素版式。当前内置件号：`01` 观点 / `02` 数据 / `03` 对比 / `04` 通知。超出 04 的件号（如 `05` 时间轴）为自定义元素，需自带 render。

### 2. 画布与背景层 DOM（必须原样保留）
- 画布固定 `684 × 1216`（9:16）。`render()` 内据此设置 `poster.style.width/height`。
- 必须存在以下 DOM（id/class 固定，桥与合成脚本依赖它们）：
  - `#bgImage`（背景图层，z0，`transform:scale(var(--bg-zoom))`）
  - `#bgVideos`（背景视频层，z0，内部 `video` 同样 `transform:scale(var(--bg-zoom))`）
  - `.pz-ovl`（电影感暗化渐变，z1）、`.pz-grain`（颗粒，z1）
  - `.pz-frame`（边框+四角装饰，z1）、`.pz-shine`（扫光，z1）、`.pz-deco.pz-deco-dot`（脉冲点，z1）
  - `.pz-content`（内容层，z2）——`render()` 创建并 `mountContent` 挂到 `#poster`。

### 3. 组件 CSS（`.pz-*`）——每个模板都要**完整包含全部 4 型**的样式
为了让「跨件混排」（`customHtml` 里混用各元素块）在任何皮肤都生效，**每个模板文件都必须内置全部** `.pz-*` 规则：`pz-head/kicker/h1/glass/seclabel/lead/points/pt/no/quote/risk/kpi/bars/bar/insight/cmp3/notice/cta/num` 以及入场/周期动画。**不要只写本件用到的那几个**。
- 字体必须用 `calc(<px>/1.2*var(--font-scale))` 形式，否则「字体缩放」滑块失效。
- `.pz-glass` 必须用 `background:var(--panel)`（`=rgba(var(--panel-color),var(--panel-alpha))`）+ `backdrop-filter:blur(var(--panel-blur))`，否则「玻璃框」调参失效。
- 关键数字高亮：文案里用「」包裹的数字，由 `highlightNumbers()` 包成 `<span class="pz-num">`（`color:var(--accent)`）。

### 4. 皮肤块 `.tpl-<skin>`（换肤的唯一入口）
- 所有配色/滤镜走 CSS 变量，集中在 `.tpl-<skin>{ ... }` 块（放在 `<style>` 末尾）。`render()` 设 `poster.className = 'poster tpl-' + tpl`，内容层 `.pz-content.tpl-<skin>` 同样套用。
- 必须定义的变量（缺一个就会掉回默认暗色）：`--accent / --accent-ink / --up / --down / --risk / --title / --title-stroke / --title-shadow / --panel-border / --panel-radius / --ink / --muted / --muted-2 / --font-display / --font-body / --grade-stop-0/26/72/100 / --grade-grain / --frame-line / --frame-glow / --shine`。
- 这些变量驱动：标题/导语/小标题/柱状图填充/KPI 强调色/最佳单元格/CTA 边框/装饰点（`--accent*`）、玻璃框着色（由 `--panel-*` 经 `--panel` 派生）、电影感调色层与颗粒（`--grade-*`）、边框/扫光/脉冲点（`--frame-*`/`--shine`）。
- 可追加 `.tpl-<skin> .pz-head::after` 之类装饰（参考 gold/purple 的标题下划线）。

### 5. JS 桥契约（`window.__poster`）
- 必须暴露：`el / bgImageEl / bgVideosEl / getConfig / setConfig / render`。
- 共享函数原样保留：`esc / highlightNumbers / applyCustomCss / headerHTML / riskHTML / mountContent`。
- `var tpl = '<skin>';` 必须与皮肤块选择器一致（如 `teal` ↔ `.tpl-teal`）。
- `const POSTER = { ... };` 块**必须以两空格缩进的 `  };` 收尾**（`build_poster.py` 用正则 `const POSTER = \{[\s\S]*?\n  \};` 整体替换）。
- `render()` 开头统一：设画布尺寸 → `poster.className='poster tpl-'+tpl` → `applyCustomCss(f)` → 建 `.pz-content.tpl-<skin>` → 若 `f.accent` 则覆盖 `--accent/--accent-ink` → **若 `f.customHtml` 则 `content.innerHTML=f.customHtml; highlightNumbers(content); mountContent(content); return;`（此时标题与风险必须写在 customHtml 内）** → 否则按本件字段拼 HTML → `highlightNumbers` → `mountContent`。
- 末尾 `fitPoster(); render();` + `window.addEventListener('resize', fitPoster);`。

### 6. 页脚脚本（绝对路径，由本地服务 `/app` 提供）
- 必须含：`<script src="/app/html-to-image.js?v=2"></script>` 与 `<script src="/app/poster-bridge.js?v=2"></script>`（顺序：内联脚本前可放一份 html-to-image，桥在后）。

### 7. 调参契约（「完全可调参」的保证）
只要遵守上面 3/4/5 条，以下能力自动生效（工具栏滑块 + `bake_defaults.py` 都改这些 CSS 变量）：
- 字体缩放 → `--font-scale`（组件 CSS 已用）
- 背景缩放 → `--bg-zoom`（`#bgImage`/`#bgVideos video` 已用 `transform:scale(var(--bg-zoom))`）
- 玻璃框 → `--panel-color / --panel-alpha / --panel-blur`（`.pz-glass` 已用）
- 背景视频/音乐 → 桥的 `setVideoFiles/setAudio`（poster-bridge 提供，模板无需改）
- 电影感调色 → `--grade-*`（合成 MP4 时 buildGrade 读取）

### 8. POSTER 字段 schema（按件）
所有件共用：`width/height`(默认684/1216)、`accent`(可选强调色)、`bgImage`、`kicker/title1/title2/subtitle`、`risk`、`customHtml`、`customCss`。
- **view(01)**：`lead`(定义段)、`points[]`(要点串)、`quote`(金句)
- **data(02)**：`kpis[]{k,v,warn?}`、`bars[]{lab,val,max,down?,suffix?}`、`insight`
- **compare(03)**：`cols[]{name,tag?}`、`rows[]{dim,a,b,c,better?}`、`note`
- **notice(04)**：`notice`、`benefits[]`、`cta`
- **customHtml/customCss**：超出版式时用 `customHtml` 直接写 `.pz-*` 结构（`tpl-<skin>` 自动套用）；`customCss` 仅微调已定义的配色/栏宽，**不新增版式**。

---

## 二、生成器 `scripts/gen_template.py`

直接调用，避免手写导致契约出错。它从参考套件抽取「共享组件 CSS + 共享 JS」（与工具当前实现同步），只换皮肤块与版式，保证输出 100% 可解析。

### 模式 A：整套件（suite）——由调色板换肤，自动生成 4 元素
```bash
# 1) 仅换肤（默认，沿用参考套件 gold 的版式，只改配色）
python .workbuddy/skills/create_template/scripts/gen_template.py suite \
  --skin teal --label 青 \
  --palette .workbuddy/skills/create_template/scripts/example_palette.teal.json \
  --out-dir tool/templates

# 2) 游戏大作设计（design=game：全面重写版式 + 硬核 HUD 视觉，与「只换肤」完全不同）
python .workbuddy/skills/create_template/scripts/gen_template.py suite \
  --skin cyber --label 赛博霓虹 \
  --palette .workbuddy/skills/create_template/scripts/example_palette.cyber.json \
  --design game --out-dir tool/templates

# 3) 电影大片片头/片尾字幕风（design=cinema：特色字体 Cinzel/Playfair/Bebas + 金箔标题卡）
python .workbuddy/skills/create_template/scripts/gen_template.py suite \
  --skin celluloid --label 电影大片 \
  --palette .workbuddy/skills/create_template/scripts/example_palette.celluloid.json \
  --design cinema --out-dir tool/templates
```
- `--design`：`skin`（默认，复用参考套件 gold 的 `.pz-*` 组件 CSS/版式，只换 `.tpl-*` 皮肤块）、`game`（游戏大作设计，启用内置 `GAME_CSS` + `GAME_ELEMENTS`：HUD 角标框、扫描线/网格、斜切硬边玻璃卡 `.g-card`、故障辉光标题 `pz-glitch`、菱形数据卡 `.g-stat`、VS 对阵、顶部状态条 `.g-topbar/.g-badge`，完全重排版式）、`cinema`（电影大片片头/片尾字幕风，启用内置 `CINEMA_CSS` + `CINEMA_ELEMENTS`：暖黑底 + 金箔描边、罗马体大写标题 **Cinzel**、高对比衬托体 **Playfair Display**、衬线斜体正文 **Cormorant/EB Garamond**、片尾演职员表风 **Bebas Neue** 小标、居中标题卡 + 星徽装饰、细金线分割、缓慢胶片式入场，完全重排版式 + **极具特色的字体**）与 `duotone`（**黑金双色经典 + 流光特效**，启用内置 `DUOTONE_CSS` + `DUOTONE_ELEMENTS`：纯黑底 + 金色双色对撞、双线金框流光角标、顶部与底部金色流光带、主扫光掠屏、玻璃卡内部流光扫过、标题流光下划线、数据条金色流光填充、菱形旋转流光装饰，罗马体 **Cinzel** 标题 + 高对比 **Playfair Display** 引文 + **Bebas Neue** 小标，完全重排版式 + **经典双色 + 全屏流光动效**）。`game`/`cinema`/`duotone` 模式都会忽略 `--extra-css`。
- 游戏设计仍**复用 `.pz-*` 组件类名**（保证 `customHtml` 跨件混排与 `build_poster` 注入依然生效），并额外提供 `.g-*` 装饰类（`.g-topbar/.g-badge/.g-card/.g-stat/.g-vs/.g-reward`）供 `customHtml` 使用。调参变量（`--font-scale/--bg-zoom/--panel-*`）与桥契约完全保留。
- 电影大片设计同样**复用 `.pz-*` 组件类名**，并额外提供 `.c-*` 装饰类（`.c-seal` 星徽）供 `customHtml` 使用；其字体通过 `CINEMA_FONT_LINK` 注入 Google Fonts（Cinzel / Playfair Display / Cormorant Garamond / EB Garamond / Bebas Neue），中文回退 `Noto Serif SC`。调参变量与桥契约完全保留。若模板离线渲染，字体回退到系统衬线/无衬线，版式不破。
- 黑金双色（duotone）设计同样**复用 `.pz-*` 组件类名**，并额外提供双线金框 `.pz-frame` 双描边 + `.pz-ovl::before/::after` 顶部/底部流光带 + `.pz-shine` 主扫光 + `.pz-glass::before` 玻璃卡流光 + `.pz-head::after` 标题流光下划线 + `.pz-bar .fill` 数据条流光 + `.pz-deco-dot` 菱形旋转等装饰（均由 CSS `@keyframes` 驱动，无需 render 改动）；其字体复用 `CINEMA_FONT_LINK`（Cinzel / Playfair Display / Bebas Neue）。调参变量与桥契约完全保留。
- `--palette`：`.json`（结构化调色板，见下方字段）或 `.css`（原始 `.tpl-<skin>{...}` 规则）。
- `--ref`：参考套件号（默认 `01`），复用其组件 CSS/JS。
- `--suite`：指定套件号（默认自动取下一个空闲号，当前为 `10`）。
- `--label`：工作室「查看模板」显示的中文套件名（会写入 `serve.py` 的 `_TPL_SUITE`）。
- `--no-register`：不改动 `serve.py`。

### 模式 B：单元素（element）——新增自定义件，或给已有套件补元素
```bash
# 内置 4 型之一：直接在已有套件 01 下生成（type 01-04 用内置版式）
python .../gen_template.py element --suite 01 --type 02 --out-dir tool/templates

# 自定义件（type 05+）：提供 render 片段文件（须含 const POSTER + function render）
python .../gen_template.py element --suite 01 --type 05 --type-label 时间轴 \
  --render my_timeline_render.js --out-dir tool/templates
```
- `--palette` 与 `--suite` 二选一决定皮肤（给 `--suite` 则复用该套件皮肤块）。
- `--type-label`：type>04 时建议提供中文元素名（写入 `serve.py` 的 `_TPL_TYPE`）。

### 调色板 `.json` 字段（生成 `.tpl-<skin>` 块用）
`skin, accent, accent_ink, up, down, risk, title, title_stroke, title_shadow, panel_border, panel_radius, ink, muted, muted_2, font_display, font_body, grade_stop_0, grade_stop_26, grade_stop_72, grade_stop_100, grade_grain, frame_line, frame_glow, shine`；可选 `extra_skin_css`（追加的 `.tpl-<skin> ...` 规则）。示例见 `example_palette.teal.json`。

### 自带校验
每条命令生成后会对每个文件复刻 `serve.py`/`build_poster.py` 的正则自检（文件名、`const POSTER` 块、`window.__poster`、`/app/poster-bridge.js`、调参 CSS 变量），打印 `OK/FAIL`。

---

## 三、结合用户需求的工作流

1. **澄清需求**（不要瞎猜）：
   - 主题/品牌调性 → 决定皮肤（配色、明暗、冷暖）。可参照现有套件：金(金融/暖金)/蓝(科技/冷蓝)/翡翠(自然/绿)/绯红(势能/红)/极简(高级灰)/紫(霓虹高端)/赛博霓虹(游戏大作)；用户给新调性则新建皮肤。
   - **视觉程度** → `skin`（只换肤，结构仍是通用版式，最快）、`game`（游戏大作设计，全面重排版式+硬核 HUD 视觉）、`cinema`（电影大片片头/片尾字幕风，重点是**极具特色的字体** + 金箔标题卡）或 `duotone`（**黑金双色经典 + 全屏流光特效**，双线金框 + 流光带 + 扫光 + 数据条流光，适合金融/高端/权威主题）。用户说「双色经典/黑金/流光/全面调整」时优先 `duotone`。
   - 需要哪些元素版式：观点/数据/对比/通知（内置 4 型），还是要全新元素（如时间轴/流程/问答）→ 走自定义 type 05+。
   - 是否要整套件（4 元素）还是只补 1 个元素。
2. **产出调色板**：把用户给的色值/参考图主色整理成 `palette.json`（或直接写 `palette.css` 的 `.tpl-<skin>` 块）。不确定时取暗色背景 + 高饱和强调色最稳妥（保证玻璃框文字可读、背景视频透出）。
3. **运行生成器**：`suite` 或 `element` 模式，输出到 `tool/templates`。
4. **注册标签**：默认会写入 `serve.py` 的 `_TPL_SUITE`/`_TPL_TYPE`（让工作室显示中文名）；若不想改源码加 `--no-register`。
5. **校验**：看命令自检 `OK`；启动 `python tool/serve.py`，浏览器开 `http://localhost:8010/poster-studio.html`，在「查看模板」确认新套件出现、打开后背景视频在播、工具栏滑块/玻璃框显示默认值。
6. **交棒内容**：告诉用户/上游 `poster-9x16` 技能——用 `build_poster.py --template 套件_件` 注入真实文案，再 `bake_defaults.py` 烘焙调参默认值（视频总时长 10s<总≤20s 等规则由 poster-9x16 负责）。

---

## 四、注意事项
- **改代码后重启 `serve.py`**：http.server 不热加载，新增/修改模板必须重启本地服务才能被「查看模板」与历史记录识别。
- 模板只含**占位演示内容**（默认 OTC/香港身份等样例），不替代真实文案；真实内容由 `poster-9x16` 覆盖。
- 不要破坏契约：不要内联工具栏、不要把背景图/视频硬编码、不要让 `.pz-*` 规则缺件、`const POSTER` 必须以 `  };` 收尾。
- 新套件号由生成器自动分配（当前 `01`–`10` 已用，下一个空闲号为 `11`）；`08`=「赛博霓虹」(game)、`09`=「电影大片」(cinema)、`10`=「黑金经典」(duotone) 已占用。若手动指定 `--suite` 请避免与已有套件冲突。
- 媒体库（背景图/视频/音乐）走锁定文件夹下拉，与模板皮肤无关，无需在模板里处理。
