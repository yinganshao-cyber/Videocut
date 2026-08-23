# Videocut — 口播/海报本地创作工具

一套纯本地运行的短视频创作工具，包含两大模式：

- **播报模式（broadcast）**：上传背景视频/音乐/图片/配音，AI 生成动态字幕，支持运镜、大字报、动态流等特效，浏览器端导出 MP4。
- **海报模式（poster）**：9:16 竖版动态海报，模板库 + 本地素材 + CSS 动画，合成 MP4。

后端为单文件 `tool/serve.py`（Python 标准库 `http.server`，无框架），前端为纯静态页面（无 `npm install`、无打包）。导出依赖 `app/vendor/ffmpeg`（ffmpeg.wasm，已入库）。

---

## 一、功能入口

启动本地服务后（见第三节），浏览器打开：

| 模式 | URL | 说明 |
|---|---|---|
| 海报模式 | `http://localhost:8010/poster-studio.html` | 竖版动态海报编辑 |
| 播报模式 | `http://localhost:8010/broadcast-studio.html` | 口播视频编辑/导出 |

服务同时提供媒体上传、字幕 SRT 生成（whisper）、edge-tts 配音、工程保存等 API。

---

## 二、⚠️ 拉取代码后不能直接用 —— 必须补齐的依赖

代码本身（后端/前端/配置/wasm）已完整入库，**但以下资产因体积或个人素材未入库**，clone 后必须本地准备，否则对应功能失效。

### 1. 本地字体库 `tool/fonts/`（约 106MB，未入库）

播报/海报**中文导出渲染**依赖。缺失时：字体下拉为空、导出中文静默兜底、预览字体丢失。

包含：Noto Sans/Serif SC（含 Bold）、ZCOOL 系列、Anton、Archivo Black、Bebas Neue、Bungee（OFL 可商用）。

> 从上游/授权渠道获取同名字体放入 `tool/fonts/` 即可，需与 `serve.py` 中 `BROADCAST_LOCAL_FONT_ITEMS` 的 `file` 字段及 `manifest.json` 对应。

### 2. 素材库（仓库根，未入库）

| 目录 | 用途 | 缺失时 |
|---|---|---|
| `videos/` | 海报背景视频库 | 海报选不到背景视频 |
| `music/` | 海报背景音乐库 | 海报选不到背景音乐 |
| `images/` | 海报背景图库 | 海报选不到背景图 |
| `generated_videos/` | 播报/海报**固定媒体库**（上传落盘处） | 播报上传背景视频/音乐失败，海报按路径引用失效 |

> 这些是本地持久化素材，按需在仓库根创建并放入自己的媒体文件。空目录也会被 `.gitignore` 忽略，不会污染仓库。

### 3. 用户工程 `tool/broadcast_projects/`（未入库）

已保存的播报工程（含隐私）不入库。缺失仅影响"历史工程"，新建工程不受影响。

### 4. Python 第三方包（任何机器都要装）

```bash
pip install edge-tts fonttools
```

| 包 | 用途 | 备注 |
|---|---|---|
| `edge-tts` | 播报配音 TTS | **需联网**（微软 TTS 服务），离线无法生成配音 |
| `fonttools` | 字体子集化/转换（`convert_fonts.py`） | 仅构建字体时需要 |

### 5. 系统 ffmpeg（可选）

浏览器端导出走 wasm，**不需要系统 ffmpeg**。仅当你要用 `build_poster.py` 或脚本级转码时才需另行安装并加入 PATH。

---

## 三、启动服务

### 方式 A：用启动器（推荐，Windows）

仓库根已提供 `启动海报工具.bat`，自动定位 WorkBuddy 管理的 Python、拉起服务、处理端口顺延（8010 占用时顺延 8011–8019）、并打开浏览器。

```bat
启动海报工具.bat
```

等价手动命令：

```bash
python run_poster_tool.py            # 默认 tool/ + 8010
python run_poster_tool.py tool 8012  # 指定端口
```

### 方式 B：直接跑 serve.py

```bash
cd tool
python serve.py . 8010
```

- 第一个参数 = 服务根（默认脚本所在 `tool/`）
- 第二个参数 = 端口（默认 8010）
- 可选 `--media-root DIR`：指定其它素材根（默认 `../generated_videos`）
  ```bash
  python serve.py . 8010 --media-root "D:/其它视频库"
  ```

启动后访问 `http://localhost:8010/poster-studio.html` 或 `http://localhost:8010/broadcast-studio.html`。

> **本机环境注意**：若要让播报"自动保存工程"和"从非开头位置播放音频"正常，**必须以关闭沙箱的方式启动 serve.py**（沙箱会禁写 `tool/` 且拦截 HTTP Range 请求，表现为"保存 500 / 中间播放无声音"）。

---

## 四、构建/重生成脚本

| 脚本 | 用途 |
|---|---|
| `tool/_build_otc.py` | 构建「个股场外期权」示例播报工程（edge-tts 配音 + 视频拼接 + 动态流字幕） |
| `tool/tts.py` | 命令行 edge-tts 配音：`python tts.py "文案" out.mp3 --voice zh-CN-YunyangNeural` |
| `tool/uniform_srt.py` | 字幕 SRT 对齐工具 |
| `tool/build_poster.py` | 海报命令行合成（需系统 ffmpeg） |
| `tool/convert_fonts.py` | 字体转换/子集化（需 `fonttools`） |

---

## 五、目录结构（已入库部分）

```
Videocut/
├─ tool/
│  ├─ serve.py                 # 本地后端（海报+播报共用）
│  ├─ broadcast-studio.html    # 播报模式前端外壳
│  ├─ poster-studio.html       # 海报模式前端外壳
│  ├─ app/                     # 运行时（JS + vendor/ffmpeg wasm）
│  ├─ config.json              # 播报模式可变配置（字体/音色等）
│  ├─ mcp_broadcast.py         # 播报模式 MCP 服务
│  ├─ tts.py / uniform_srt.py / build_poster.py / convert_fonts.py
│  └─ _build_otc.py            # 示例工程构建脚本
├─ run_poster_tool.py          # 启动器（推荐入口）
├─ 启动海报工具.bat
└─ （未入库本地资产：tool/fonts/、videos/、music/、images/、generated_videos/、tool/broadcast_projects/）
```

---

## 六、常见问题

| 现象 | 原因 / 解决 |
|---|---|
| 播报工程点"保存"报 500 | serve.py 在沙箱内启动，禁写 `tool/`。关沙箱重启服务 |
| 音频/视频不从开头播放就没声音 | serve.py 不支持 HTTP Range。确认 serve.py 已更新且重启（当前版本已支持 206） |
| 导出视频中文显示为方块/无字体 | 缺 `tool/fonts/`，补齐字体库 |
| 海报选不到背景素材 | 缺 `videos/` `music/` `images/` 或 `generated_videos/`，放入素材 |
| 配音生成失败 | 未装 `edge-tts` 或未联网 |
| 换机器 clone 后啥都跑不了 | 按第二节补齐字体/素材/Python 包，再启动 |

---

## 七、许可证

字体为各自作者的 OFL 许可证；源码与工具按仓库许可证执行。
