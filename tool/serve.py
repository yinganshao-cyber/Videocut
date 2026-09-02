import http.server
import os
import re
import sys
import json
import time
import uuid
import sqlite3
import shutil
import threading
import urllib.parse
import asyncio
import tempfile
import subprocess
try:
    import imageio_ffmpeg
except Exception:
    imageio_ffmpeg = None

# 用法: python serve.py [tool_root] [port]
# 默认: tool_root = 本脚本所在目录(tool/), port = 8010
#
# 目录约定（单一真源，工具与产物分离）：
#   tool/                <- ROOT（服务根）
#     app/              <- 运行时（poster-studio 外壳、toolbar、bridge、html-to-image、vendor/ffmpeg）
#     output/           <- 生成的海报产物（POSTER.html），不入库
#     templates/        <- 模板库（template_{套件}_{件}.html，套件01–05 × 件01–04）
#     poster.db         <- 本地轻量数据库（SQLite）：标题覆盖 + 工具栏设置（持久化）
#     serve.py / build_poster.py
#
# URL 路由：
#   /                       -> poster-studio.html（外壳）
#   /app/<file>             -> tool/app/<file>
#   /output/<file>          -> tool/output/<file>
#   /api/posters            -> GET 列表 / PUT 改名 / DELETE 删除（均作用于 output/ + poster.db）
#   /api/posters/settings   -> GET 读取某海报设置 / PUT 保存设置（持久化到 poster.db）
#   /api/media              -> POST 上传背景视频/音频（原始二进制），导入到 <仓库>/generated_videos/ 并回 /file?p=<绝对路径> 引用（海报仅存引用、不复制）
#   /api/media-library      -> GET 浏览媒体库目录（?path=<相对路径>），默认 <仓库>/generated_videos/，供「按路径引用」选择本地媒体
#   /file?p=<绝对路径>        -> 按原始绝对路径读取媒体（海报仅存路径、不复制时预览/合成用）
#   其它根路径               -> tool/<file>（如 /poster-studio.html、/templates/...）
#
# 固定视频库：所有背景视频/音频统一存放在 <仓库>/generated_videos/（单一真源）；
# 海报只保存 /file?p=<绝对路径> 引用，下次启动由 /file 路由重新加载，不按海报复制。
# 启动可加 --media-root DIR 指定其它目录（默认 <仓库>/generated_videos），例如：python serve.py . 8010 --media-root "D:/其它视频库"

SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.abspath(sys.argv[1]) if len(sys.argv) > 1 else SCRIPT_DIR
APP_DIR = os.path.join(ROOT, "app")
OUT_DIR = os.path.join(ROOT, "output")
MEDIA_DIR = os.path.join(ROOT, "media")  # 历史遗留：早期按海报分目录存放（已弃用，仅保留用于清理旧数据）
GEN_VIDEOS_DIR = os.path.join(os.path.dirname(ROOT), "generated_videos")  # 固定视频库：所有背景视频/音频统一存放，海报仅存引用
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8010

# 进程内缓存 edge-tts 音色列表（播报 TTS 下拉用；首次请求时拉取，之后复用）
_TTS_VOICES_CACHE = None

# ===== 播报模式（broadcast）：与海报模式完全隔离 =====
# 上传媒体落入 <仓库>/generated_videos/broadcast/（复用 /file?p= 预览，localhost-only）；
# 工程 JSON 落入 tool/broadcast_projects/，与海报库 output/ + poster.db 互不影响。
BROADCAST_MEDIA_DIR = os.path.join(GEN_VIDEOS_DIR, "broadcast")
BROADCAST_PROJECT_DIR = os.path.join(ROOT, "broadcast_projects")
BROADCAST_CONFIG_PATH = os.path.join(ROOT, "config.json")
# 逻辑删除索引：沙箱禁止物理删除/重命名工程文件，故用索引记录已删除工程名，列表过滤。
BROADCAST_DELETED_INDEX = os.path.join(BROADCAST_PROJECT_DIR, ".deleted.json")
# 海报逻辑删除索引：与播报工程同源——沙箱禁止 os.remove/os.replace，故列表扫 output/ 时
# 过滤掉索引里记录的 .html 名（物理文件保留在磁盘，沙箱限制无法物理删除）。
POSTER_DELETED_INDEX = os.path.join(OUT_DIR, ".deleted_posters.json")
# 播报上传允许的扩展名（与海报 MEDIA_EXTS 一致，但本模块独立维护，避免耦合）
BROADCAST_EXTS = {"mp4", "webm", "mov", "m4v", "mpg", "mpeg", "avi", "mkv", "3gp",
                  "mp3", "wav", "m4a", "aac", "ogg", "oga", "flac",
                  "png", "jpg", "jpeg", "webp", "gif", "bmp"}
BROADCAST_MAX_BYTES = 600 * 1024 * 1024

# ===== 播报模式：AI 字幕生成（faster-whisper 词级对齐 + 文案套回）=====
# 方案说明：TTS 生成的音频 + 用户手上的正确文案，两者各取所长——
#   时间轴取 whisper 的「词级时间戳」（与语音完全对齐，无累积漂移）；
#   文本取用户原始文案（避免 whisper 同音误识，如「名校云集」→「名校云极」）；
#   最后按目标字数做均衡切段，得到「时间准 + 文字对 + 长度匀」的 SRT。
# 转写很吃 CPU，故用后台线程 + 轮询进度；同一时刻只允许跑一个任务。
SRT_JOBS = {}                        # jobId -> {state,pct,msg,srt,segments,error,ts}
SRT_JOBS_LOCK = threading.Lock()
SRT_RUN_LOCK = threading.Lock()      # 串行化转写，防止多任务抢 CPU
SRT_JOB_TTL = 30 * 60                # 任务结果保留 30 分钟
SRT_MAX_TEXT = 200_000               # 文案长度上限（字符）

# 允许上传/持久化的媒体类型（白名单校验，避免任意文件落地）
# 含图片扩展名：背景图经 /file?p=<绝对路径> 按路径引用预览/合成，同样走 localhost-only 媒体校验。
MEDIA_EXTS = {"mp4", "webm", "mov", "m4v", "mpg", "mpeg", "avi", "mkv",
              "mp3", "wav", "m4a", "aac", "ogg", "oga", "flac", "3gp",
              "png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "avif"}
MAX_MEDIA_BYTES = 600 * 1024 * 1024   # 单文件上限 600MB

# 音频扩展名（与视频区分，供媒体库分类）
AUDIO_EXTS = {"mp3", "wav", "m4a", "aac", "ogg", "oga", "flac"}
# 背景图扩展名（供「背景图」媒体库下拉读取，并由 /file 路由按路径提供预览/合成）
IMAGE_EXTS = {"png", "jpg", "jpeg", "webp", "gif", "bmp", "heic", "avif"}
# 背景视频扩展名（同 MEDIA_EXTS 的视频部分）
VIDEO_EXTS = {"mp4", "webm", "mov", "m4v", "mpg", "mpeg", "avi", "mkv", "3gp"}

# 媒体库根目录：用于「按路径引用」浏览本地媒体（保存海报时只存路径、不复制文件）。
# 默认 = 仓库根/generated_videos（即固定视频库本身）；
# 可用命令行 `--media-root DIR` 或环境变量 VIDEOCUT_MEDIA_ROOT 覆盖，
# 例如：python serve.py . 8010 --media-root "D:/其它视频库"
def _resolve_media_root():
    for i, a in enumerate(sys.argv):
        if a == "--media-root" and i + 1 < len(sys.argv):
            return os.path.abspath(sys.argv[i + 1])
    env = os.environ.get("VIDEOCUT_MEDIA_ROOT")
    if env:
        return os.path.abspath(env)
    return os.path.join(os.path.dirname(ROOT), "generated_videos")
MEDIA_LIBRARY_ROOT = _resolve_media_root()

# 媒体库下拉（工具栏「背景图/视频/音乐」三处各自锁定到固定文件夹）：
# 背景图 -> images/，背景视频 -> videos/，背景音乐 -> music/（位于仓库根 REPO_ROOT 下）。
# 文件夹锁定：下拉只读取对应目录内的媒体，无法越界到其它目录。
def _resolve_repo_root():
    # 兼容两种启动方式：
    #   python tool/serve.py          -> ROOT=tool/，仓库根=dirname(ROOT)
    #   python tool/serve.py . 8027   -> ROOT=仓库根，文件夹就在 ROOT 下
    # 优先选「含 images/videos/music 三目录」的那个候选，避免越级到错误的父目录。
    for cand in (os.path.dirname(ROOT), ROOT):
        if (os.path.isdir(os.path.join(cand, "images"))
                and os.path.isdir(os.path.join(cand, "videos"))
                and os.path.isdir(os.path.join(cand, "music"))):
            return os.path.abspath(cand)
    return os.path.abspath(os.path.dirname(ROOT))
REPO_ROOT = _resolve_repo_root()  # D:\Videocut（images/videos/music 所在仓库根）
MEDIA_FOLDERS = {
    "images": {"dir": os.path.join(REPO_ROOT, "images"), "exts": IMAGE_EXTS, "type": "image"},
    "videos": {"dir": os.path.join(REPO_ROOT, "videos"), "exts": VIDEO_EXTS, "type": "video"},
    "music":  {"dir": os.path.join(REPO_ROOT, "music"),  "exts": AUDIO_EXTS, "type": "audio"},
}

# 历史记录中需要排除的文件（工具自身 / 服务器脚本 / 模板源）
EXCLUDE_NAMES = {"poster-studio.html", "index.html", "serve.py",
                 "build_poster.py", "_regen_all.py"}
EXCLUDE_PREFIX = ("template",)

# 禁止通过 HTTP 直接浏览/下载的源文件
_BLOCK_SRCS = {"/serve.py", "/build_poster.py", "/_regen_all.py"}


def _is_clean_text(txt):
    """标题候选需是可读文字，排除脚本/模板片段。"""
    if not txt:
        return False
    if any(ch in txt for ch in "<{();="):
        return False
    if re.search(r"esc\(|POSTER|function|var |return|=>|\bnew\b", txt):
        return False
    return True


def extract_title(path):
    try:
        with open(path, encoding="utf-8", errors="ignore") as fh:
            head = fh.read(60000)
    except OSError:
        return None
    m = re.search(r'class="pz-head"[^>]*>([\s\S]*?)</', head, re.I)
    if m:
        txt = re.sub(r"<[^>]+>", "", m.group(1)).strip()
        txt = txt.replace('\\"', '"').replace("\\n", " ").replace("\\/", "/")
        if _is_clean_text(txt):
            return txt[:60]
    m = re.search(r"<title>(.*?)</title>", head, re.S | re.I)
    if m:
        txt = m.group(1).strip()
        if _is_clean_text(txt):
            return txt
    return None


# ---- 轻量本地数据库（SQLite）：单文件 / 零配置 / 无独立服务进程 ----
# 作为“元数据索引层”：海报本体仍是 output/ 下的 .html（资源），DB 仅存
# 「标题覆盖 + 工具栏设置(字体/缩放/玻璃框/背景图/内容/分辨率)」；
# 背景视频/音频为当前会话临时媒体，体量较大且不入库。
# 从而让“参数与内容修改（左侧设置项、右侧重命名、删除）都能被本地持久化”。
DB_NAME = "poster.db"


def _db_path():
    return os.path.join(ROOT, DB_NAME)


def _db_conn():
    conn = sqlite3.connect(_db_path())
    conn.execute(
        "CREATE TABLE IF NOT EXISTS posters ("
        " name TEXT PRIMARY KEY,"
        " title TEXT,"
        " settings TEXT,"
        " mtime REAL,"
        " size INTEGER,"
        " updated_at REAL"
        ")"
    )
    return conn


def _migrate_legacy_titles(conn):
    """首次建库时，把旧的 poster-titles.json 覆盖标题并入 DB（向后兼容）。"""
    p = os.path.join(OUT_DIR, "poster-titles.json")
    try:
        if not os.path.exists(p):
            return
        with open(p, encoding="utf-8") as fh:
            data = json.load(fh)
        if not isinstance(data, dict):
            return
        now = time.time()
        for name, title in data.items():
            if title:
                conn.execute(
                    "INSERT OR IGNORE INTO posters(name,title,updated_at) VALUES(?,?,?)",
                    (name, title, now),
                )
        conn.commit()
    except (OSError, ValueError):
        pass


def _poster_stats(name):
    path = os.path.join(OUT_DIR, name)
    try:
        return os.path.getmtime(path), os.path.getsize(path)
    except OSError:
        return 0, 0


def upsert_meta(name, title=None, settings=None):
    """写入/更新某海报的标题覆盖或设置；title=None 表示不改动该列，
    传空字符串则显式清空覆盖（回落为自动提取标题）。"""
    conn = _db_conn()
    try:
        mtime, size = _poster_stats(name)
        if settings is not None:
            conn.execute(
                "INSERT INTO posters(name,settings,mtime,size,updated_at) VALUES(?,?,?,?,?) "
                "ON CONFLICT(name) DO UPDATE SET settings=excluded.settings, mtime=excluded.mtime, "
                "size=excluded.size, updated_at=excluded.updated_at",
                (name, settings, mtime, size, time.time()),
            )
        if title is not None:
            conn.execute(
                "INSERT INTO posters(name,title,mtime,size,updated_at) VALUES(?,?,?,?,?) "
                "ON CONFLICT(name) DO UPDATE SET title=excluded.title, mtime=excluded.mtime, "
                "size=excluded.size, updated_at=excluded.updated_at",
                (name, title, mtime, size, time.time()),
            )
        conn.commit()
    finally:
        conn.close()


def get_settings(name):
    conn = _db_conn()
    try:
        row = conn.execute("SELECT settings FROM posters WHERE name=?", (name,)).fetchone()
    finally:
        conn.close()
    if row and row[0]:
        try:
            return json.loads(row[0])
        except ValueError:
            return {}
    return {}


def delete_meta(name):
    conn = _db_conn()
    try:
        conn.execute("DELETE FROM posters WHERE name=?", (name,))
        conn.commit()
    finally:
        conn.close()


def _poster_load_deleted():
    """读海报逻辑删除索引，返回已删除的 .html 文件名集合（沙箱禁止物理删除，故用索引过滤）。"""
    try:
        with open(POSTER_DELETED_INDEX, encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, list):
            return set(data)
    except (OSError, ValueError):
        pass
    return set()


def list_posters():
    items = []
    deleted = _poster_load_deleted()
    try:
        names = os.listdir(OUT_DIR)
    except OSError:
        return items
    for fn in names:
        if not fn.lower().endswith(".html"):
            continue
        if fn in EXCLUDE_NAMES or fn.startswith(EXCLUDE_PREFIX):
            continue
        if fn in deleted:
            continue
        path = os.path.join(OUT_DIR, fn)
        try:
            mtime = os.path.getmtime(path)
            size = os.path.getsize(path)
        except OSError:
            continue
        items.append({
            "name": fn,
            "title": extract_title(path) or fn,
            "mtime": mtime,
            "size": size,
        })
    items.sort(key=lambda x: x["mtime"], reverse=True)
    # 标题覆盖来自 DB（避免每次全量构造大 JSON）
    conn = _db_conn()
    try:
        rows = dict((r[0], r[1]) for r in conn.execute("SELECT name,title FROM posters"))
    finally:
        conn.close()
    for it in items:
        custom = rows.get(it["name"])
        if custom:
            it["title"] = custom
    return items


# 套件(01–05) 与 件(01–04) 的中文映射，用于模板卡片展示
_TPL_SUITE = { "10": "黑金经典", "09": "电影大片", "08": "赛博霓虹", "07": "青","01": "金", "02": "蓝", "03": "翡翠", "04": "绯红", "05": "极简", "06": "紫"}
_TPL_TYPE = { "05": "时间轴","01": "观点", "02": "数据", "03": "对比", "04": "通知"}


def list_templates():
    """列出模板库（tool/templates/template_{套件}_{件}.html），供工作室「查看模板」展示。"""
    items = []
    tdir = os.path.join(ROOT, "templates")
    try:
        names = os.listdir(tdir)
    except OSError:
        return items
    for fn in names:
        m = re.match(r"^template_(\d{2})_(\d{2})\.html$", fn)
        if not m:
            continue
        suite, ttype = m.group(1), m.group(2)
        label = _TPL_SUITE.get(suite, "套件" + suite) + " · " + _TPL_TYPE.get(ttype, "件" + ttype)
        items.append({
            "file": fn,
            "name": fn[:-5],
            "suite": suite,
            "type": ttype,
            "label": label,
        })
    items.sort(key=lambda x: x["file"])
    return items


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        self.send_header("X-Server", "poster-tool-v3")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # 强制不缓存，避免浏览器复用旧版 JS/HTML 导致修复“看起来没生效”
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def translate_path(self, path):
        """把 URL 映射到 ROOT / APP_DIR / OUT_DIR 之一，并做穿越防护。"""
        parsed = urllib.parse.urlparse(path)
        clean = parsed.path.lstrip("/")
        parts = [p for p in clean.split("/") if p not in ("", ".", "..")]
        if parts and parts[0] == "app":
            base, sub = APP_DIR, parts[1:]
        elif parts and parts[0] == "output":
            base, sub = OUT_DIR, parts[1:]
        elif parts and parts[0] == "media":
            base, sub = MEDIA_DIR, parts[1:]
        else:
            base, sub = ROOT, parts
        out = base
        for p in sub:
            out = os.path.join(out, p)
        out = os.path.normpath(os.path.abspath(out))
        for allowed in (ROOT, APP_DIR, OUT_DIR, MEDIA_DIR):
            a = os.path.normpath(os.path.abspath(allowed))
            if out == a or out.startswith(a + os.sep):
                return out
        return os.path.join(ROOT, "404_notfound")

    def _serve_media_library(self, rel):
        """列出媒体库根目录内的视频/音频（相对路径 rel），供工作室按路径引用。"""
        root = MEDIA_LIBRARY_ROOT
        if not os.path.isdir(root):
            self._send_json(200, {"ok": True, "missing": True, "root": root,
                                  "path": "", "parent": "", "entries": []})
            return
        root_abs = os.path.abspath(root)
        cur = os.path.normpath(os.path.abspath(os.path.join(root, rel)))
        if not (cur == root_abs or cur.startswith(root_abs + os.sep)):
            self._send_json(403, {"ok": False, "error": "路径越界"})
            return
        if not os.path.isdir(cur):
            self._send_json(404, {"ok": False, "error": "目录不存在"})
            return
        entries = []
        try:
            names = sorted(os.listdir(cur))
        except OSError:
            names = []
        for nm in names:
            fp = os.path.join(cur, nm)
            if os.path.isdir(fp):
                entries.append({"name": nm, "abs": fp, "type": "dir", "size": 0})
            else:
                ext = os.path.splitext(nm)[1].lower().lstrip(".")
                if ext in MEDIA_EXTS:
                    entries.append({
                        "name": nm, "abs": fp,
                        "type": "audio" if ext in AUDIO_EXTS else "video",
                        "size": os.path.getsize(fp) if os.path.isfile(fp) else 0,
                    })
        entries.sort(key=lambda e: (0 if e["type"] == "dir" else 1, e["name"].lower()))
        parent = ""
        if rel:
            parent = os.path.dirname(rel).replace("\\", "/")
        self._send_json(200, {"ok": True, "path": rel, "parent": parent,
                              "root": root, "entries": entries})

    def _serve_media_folder(self, folder):
        """工具栏媒体库下拉：读取锁定文件夹（images/videos/music，位于仓库根）内的媒体文件，
        返回 {name(相对路径), abs(绝对路径), type} 列表。folder 白名单，无法越界。"""
        cfg = MEDIA_FOLDERS.get(folder)
        if not cfg:
            self._send_json(400, {"ok": False, "error": "未知媒体文件夹: " + str(folder)})
            return
        root = cfg["dir"]
        if not os.path.isdir(root):
            self._send_json(200, {"ok": True, "missing": True, "folder": folder,
                                  "root": root, "entries": []})
            return
        root_abs = os.path.abspath(root)
        entries = []
        # 深度优先（深度上限 2），保留子目录名进相对路径，便于「视频素材/xxx.mp4」这类嵌套显示
        stack = [(root_abs, "", 0)]
        while stack:
            cur, rel, depth = stack.pop()
            try:
                names = sorted(os.listdir(cur))
            except OSError:
                names = []
            for nm in names:
                fp = os.path.join(cur, nm)
                if os.path.isdir(fp):
                    if depth < 2 and nm not in (".git", "__pycache__", "node_modules"):
                        nrel = (rel + "/" + nm) if rel else nm
                        stack.append((fp, nrel, depth + 1))
                else:
                    ext = os.path.splitext(nm)[1].lower().lstrip(".")
                    if ext in cfg["exts"]:
                        relname = ((rel + "/" + nm) if rel else nm)
                        entries.append({
                            "name": relname, "abs": fp, "type": cfg["type"],
                            "size": os.path.getsize(fp) if os.path.isfile(fp) else 0,
                        })
        entries.sort(key=lambda e: e["name"].lower())
        self._send_json(200, {"ok": True, "folder": folder, "root": root, "entries": entries})

    def _serve_file(self, fpath):
        if not os.path.isfile(fpath):
            self.send_error(404)
            return
        ctype = self.guess_type(fpath)
        total = os.path.getsize(fpath)
        # 支持 HTTP Range，否则浏览器无法在音频/视频里「拖动到中间位置再播放 / 快进」。
        rng = self.headers.get("Range")
        start, end = 0, total - 1
        partial = False
        if rng:
            m = re.match(r"\s*bytes=(\d*)-(\d*)\s*", rng)
            if m:
                g1, g2 = m.group(1), m.group(2)
                if g1:
                    start = max(0, int(g1))
                    end = total - 1 if not g2 else min(total - 1, int(g2))
                elif g2:  # 后缀形式 bytes=-N
                    start = max(0, total - int(g2))
                    end = total - 1
                if start <= end < total:
                    partial = True
        if partial:
            if start > end:
                self.send_error(416, "Range Not Satisfiable")
                return
            self.send_response(206)
            self.send_header("Content-Range", "bytes %d-%d/%d" % (start, end, total))
            self.send_header("Content-Length", str(end - start + 1))
        else:
            self.send_response(200)
            self.send_header("Content-Length", str(total))
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        chunk = 1024 * 1024
        try:
            with open(fpath, "rb") as fh:
                if partial:
                    fh.seek(start)
                    remaining = end - start + 1
                    while remaining > 0:
                        data = fh.read(min(chunk, remaining))
                        if not data:
                            break
                        try:
                            self.wfile.write(data)
                        except (BrokenPipeError, ConnectionResetError):
                            break
                        remaining -= len(data)
                else:
                    while True:
                        data = fh.read(chunk)
                        if not data:
                            break
                        try:
                            self.wfile.write(data)
                        except (BrokenPipeError, ConnectionResetError):
                            break
        except (BrokenPipeError, ConnectionResetError):
            pass

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        p = parsed.path.rstrip("/")
        if p in ("", "/index.html"):
            self._serve_file(os.path.join(ROOT, "poster-studio.html"))
            return
        if p in _BLOCK_SRCS:
            self.send_error(403)
            return
        if p == "/api/posters":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.end_headers()
            self.wfile.write(json.dumps(list_posters(), ensure_ascii=False).encode("utf-8"))
            return
        if p == "/api/templates":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(json.dumps(list_templates(), ensure_ascii=False).encode("utf-8"))
            return
        if p == "/api/posters/settings":
            name = (urllib.parse.parse_qs(parsed.query).get("name") or [""])[0]
            if not name:
                self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
                return
            ok, target, code, err = self._check_poster(name)
            if not ok:
                self._send_json(code, {"ok": False, "error": err})
                return
            self._send_json(200, {"ok": True, "settings": get_settings(name)})
            return
        if p == "/file":
            # 按「原始绝对路径」读取媒体文件（海报烘焙时只存路径、不复制视频/音频）。
            # 安全约束：仅允许本机访问 + 仅允许媒体扩展名，避免把本机任意文件暴露给局域网或误读源码/密钥。
            if self.client_address[0] not in ("127.0.0.1", "::1"):
                self.send_error(403, "localhost only")
                return
            qs = urllib.parse.parse_qs(parsed.query)
            fpath = urllib.parse.unquote((qs.get("p") or [""])[0])
            if not fpath:
                self.send_error(400, "missing p")
                return
            ext = os.path.splitext(fpath)[1].lower().lstrip(".")
            if ext not in MEDIA_EXTS:
                self.send_error(403, "media files only")
                return
            fpath = os.path.normpath(os.path.abspath(fpath))
            if not os.path.isfile(fpath):
                self.send_error(404, "file not found")
                return
            self._serve_file(fpath)
            return
        if p == "/api/media-library":
            # 列出媒体库根目录内（相对路径）的视频/音频，供工作室「按路径引用」浏览。
            # 仅返回媒体扩展名文件与子目录，并锁定在 MEDIA_LIBRARY_ROOT 内（防穿越）。
            qs = urllib.parse.parse_qs(parsed.query)
            rel = (qs.get("path") or [""])[0].strip("/")
            self._serve_media_library(rel)
            return
        if p == "/api/media-folder":
            # 工具栏「背景图/视频/音乐」媒体库下拉：读取锁定文件夹（images/videos/music）
            # 内的媒体文件列表，供下拉框按路径引用选择（folder 白名单锁定，防穿越）。
            qs = urllib.parse.parse_qs(parsed.query)
            folder = (qs.get("folder") or [""])[0]
            self._serve_media_folder(folder)
            return
        # ===== 播报模式（与海报模式完全隔离的命名空间） =====
        if p == "/api/broadcast/projects":
            self._broadcast_list_projects()
            return
        if p == "/api/broadcast/project":
            name = (urllib.parse.parse_qs(parsed.query).get("name") or [""])[0]
            if not name:
                self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
                return
            self._broadcast_get_project(name)
            return
        if p == "/api/broadcast/font":
            self._broadcast_serve_font(parsed)
            return
        if p == "/api/broadcast/srt/env":
            self._srt_env()
            return
        if p == "/api/broadcast/srt/job":
            self._srt_job(parsed)
            return
        if p == "/api/broadcast/config":
            self._send_json(200, self._load_broadcast_config())
            return
        if p == "/api/broadcast/tts/voices":
            self._broadcast_tts_voices()
            return
        super().do_GET()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    # ============================================================
    # 播报模式（broadcast）：与海报模式完全隔离的命名空间
    # ============================================================
    def _broadcast_ensure_dirs(self):
        os.makedirs(BROADCAST_MEDIA_DIR, exist_ok=True)
        os.makedirs(BROADCAST_PROJECT_DIR, exist_ok=True)
        try:
            os.makedirs(os.path.dirname(BROADCAST_CONFIG_PATH), exist_ok=True)
        except OSError:
            pass

    # 工具“行为配置”的默认值；config.json 中与这些键同名的项会浅合并覆盖。
    # AI 改默认行为 = 改 config.json（经 MCP set_config），不再动逻辑源码。
    DEFAULT_BC_CONFIG = {
        "subtitle_default_style": {"font": 0.045, "color": "#ffffff", "bg": "rgba(0,0,0,0.45)",
                                   "align": "center", "x": 0.5, "y": 0.82, "scale": 1, "width": 0.88, "fontFamily": ""},
        "srt_defaults": {"target": 22, "hardSplit": False, "model_size": "small"},
        "fonts": [
            {"name": "默认（跟随系统）", "css": ""},
            {"name": "现代黑体 · 苹方/雅黑", "css": "PingFang SC, Microsoft YaHei, Hiragino Sans GB, sans-serif"},
            {"name": "思源黑体 · Noto Sans", "css": "Source Han Sans SC, Noto Sans CJK SC, Microsoft YaHei, sans-serif"},
            {"name": "黑体 · 思源等宽感", "css": "SimHei, Heiti SC, Microsoft YaHei, sans-serif"},
            {"name": "圆润 · 幼圆/圆体", "css": "Yuanti SC, YouYuan, Microsoft YaHei, sans-serif"},
            {"name": "楷体 · 书法", "css": "KaiTi, STKaiti, SimSun, serif"},
            {"name": "宋体 · 报刊", "css": "SimSun, Songti SC, Georgia, serif"},
            {"name": "仿宋 · 公文", "css": "FangSong, STFangsong, SimSun, serif"},
            {"name": "行楷 · 潇洒", "css": "STXingkai, Xingkai SC, KaiTi, cursive"},
            {"name": "隶书 · 古风", "css": "LiSu, STLiti, KaiTi, cursive"},
            {"name": "华文琥珀", "css": "STHupo, STKaiti, cursive"},
            {"name": "Georgia · 英文衬线", "css": "Georgia, Times New Roman, serif"},
            {"name": "Impact · 英文粗标题", "css": "Impact, Arial Black, sans-serif"},
            {"name": "Arial · 英文无衬线", "css": "Arial, Helvetica Neue, sans-serif"},
            {"name": "Verdana · 英文圆润", "css": "Verdana, Geneva, sans-serif"}
        ],
        "layout_defaults": {"left_w": 248, "right_w": 304}
    }

    def _load_broadcast_config(self):
        try:
            with open(BROADCAST_CONFIG_PATH, encoding="utf-8") as fh:
                cur = json.load(fh)
        except (OSError, ValueError):
            cur = {}
        merged = {}
        for k, v in self.DEFAULT_BC_CONFIG.items():
            merged[k] = dict(v) if isinstance(v, dict) else v
        for k, v in (cur or {}).items():
            if isinstance(v, dict) and isinstance(merged.get(k), dict):
                merged[k].update(v)
            else:
                merged[k] = v
        # 本地可商用字体始终并入字体下拉（不被用户自定义 fonts 覆盖丢失），按 file 去重
        existing = {f.get("file") for f in merged.get("fonts", []) if isinstance(f, dict) and f.get("file")}
        for it in self.BROADCAST_LOCAL_FONT_ITEMS:
            if it["file"] not in existing:
                merged.setdefault("fonts", []).append(it)
        return merged

    def _save_broadcast_config(self, cfg):
        raw = json.dumps(cfg, ensure_ascii=False, indent=2).encode("utf-8")
        return self._safe_write(BROADCAST_CONFIG_PATH, raw)

    def _broadcast_put_config(self, parsed):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length else b"{}"
        try:
            patch = json.loads(raw.decode("utf-8") or "{}")
        except ValueError as e:
            self._send_json(400, {"ok": False, "error": "配置 JSON 解析失败: " + str(e)})
            return
        if not isinstance(patch, dict):
            self._send_json(400, {"ok": False, "error": "配置需为对象"})
            return
        cur = self._load_broadcast_config()
        for k, v in patch.items():
            if isinstance(v, dict) and isinstance(cur.get(k), dict):
                cur[k].update(v)
            else:
                cur[k] = v
        err = self._safe_write(BROADCAST_CONFIG_PATH, json.dumps(cur, ensure_ascii=False, indent=2).encode("utf-8"))
        if err:
            self._send_json(500, {"ok": False, "error": str(err)})
            return
        self._send_json(200, {"ok": True, "config": cur})

    def _broadcast_safe_name(self, name):
        """仅允许 broadcast_projects 下的 .json 文件名，防穿越。"""
        name = os.path.basename(name)
        if not name.endswith(".json"):
            name = name + ".json"
        # 防穿越：禁止目录分隔符与父目录引用；扩展名的点(.)是合法的，不可误伤。
        if "/" in name or "\\" in name or ".." in name:
            return None
        return name

    def _broadcast_list_projects(self):
        self._broadcast_ensure_dirs()
        deleted = self._broadcast_load_deleted()
        items = []
        try:
            names = os.listdir(BROADCAST_PROJECT_DIR)
        except OSError:
            names = []
        for fn in names:
            if not fn.endswith(".json"):
                continue
            if fn.startswith("."):
                continue
            if fn in deleted:
                continue
            fp = os.path.join(BROADCAST_PROJECT_DIR, fn)
            try:
                mtime = os.path.getmtime(fp)
                size = os.path.getsize(fp)
            except OSError:
                continue
            title = fn[:-5]
            try:
                with open(fp, encoding="utf-8", errors="ignore") as fh:
                    head = fh.read(4000)
                m = re.search(r'"name"\s*:\s*"([^"]*)"', head)
                if m and m.group(1):
                    title = m.group(1)
            except OSError:
                pass
            items.append({"name": fn, "title": title, "mtime": mtime, "size": size})
        items.sort(key=lambda x: x["mtime"], reverse=True)
        self._send_json(200, {"ok": True, "items": items})

    def _broadcast_get_project(self, name):
        fn = self._broadcast_safe_name(name)
        if not fn:
            self._send_json(400, {"ok": False, "error": "非法工程名"})
            return
        fp = os.path.join(BROADCAST_PROJECT_DIR, fn)
        if not os.path.isfile(fp):
            self._send_json(404, {"ok": False, "error": "工程不存在"})
            return
        try:
            with open(fp, "rb") as fh:
                data = fh.read()
        except OSError as e:
            self._send_json(500, {"ok": False, "error": str(e)})
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(data)

    # 本地可商用字体（OFL，位于 tool/fonts/）：预览 @font-face、字体下拉、导出 ffmpeg 共用。
    # family = 字体内部真实 family 名（ASS \fn 与 @font-face font-family 必须与此一致）。
    # bold_file：该 family 的真加粗字重文件（可选）。不单独作为下拉项——因为它与常规项的 css
    #   完全相同，作为选项对用户毫无区别；加粗一律由「加粗」勾选框驱动：
    #   预览注入 font-weight:700 的 @font-face，导出 fontFileFor() 切到同一文件，两端一致。
    BROADCAST_LOCAL_FONT_ITEMS = [
        {"name": "思源黑体 Noto Sans SC（本地·可商用）", "css": "Noto Sans SC, sans-serif", "file": "NotoSansSC-Regular.ttf", "family": "Noto Sans SC", "bold_file": "NotoSansSC-Bold.ttf"},
        {"name": "思源宋体 Noto Serif SC（本地·可商用）", "css": "Noto Serif SC, serif", "file": "NotoSerifSC-Regular.ttf", "family": "Noto Serif SC", "bold_file": "NotoSerifSC-Bold.ttf"},
        {"name": "站酷快乐体 ZCOOL KuaiLe（本地·可商用）", "css": "ZCOOL KuaiLe, sans-serif", "file": "ZCOOLKuaiLe-Regular.ttf", "family": "ZCOOL KuaiLe"},
        {"name": "站酷小薇 ZCOOL XiaoWei（本地·可商用）", "css": "ZCOOL XiaoWei, serif", "file": "ZCOOLXiaoWei-Regular.ttf", "family": "ZCOOL XiaoWei"},
        {"name": "站酷庆科黄油体（本地·可商用）", "css": "ZCOOL QingKe HuangYou, sans-serif", "file": "ZCOOLQingKeHuangYou-Regular.ttf", "family": "ZCOOL QingKe HuangYou"},
        {"name": "Anton 超粗（本地·可商用）", "css": "Anton, sans-serif", "file": "Anton-Regular.ttf", "family": "Anton"},
        {"name": "Archivo Black 超粗（本地·可商用）", "css": "Archivo Black, sans-serif", "file": "ArchivoBlack-Regular.ttf", "family": "Archivo Black"},
        {"name": "Bebas Neue 窄体（本地·可商用）", "css": "Bebas Neue, sans-serif", "file": "BebasNeue-Regular.ttf", "family": "Bebas Neue"},
        {"name": "Bungee 潮酷（本地·可商用）", "css": "Bungee, sans-serif", "file": "Bungee-Regular.ttf", "family": "Bungee"},
    ]

    def _broadcast_serve_font(self, parsed):
        """导出/预览用字体。
        - ?name=<file>：返回 tool/fonts/ 白名单内的本地可商用字体（OFL）。
        - 无 name：在本机系统字体目录寻找 CJK 兜底字体（保持原行为）。"""
        qs = urllib.parse.parse_qs(parsed.query)
        name = (qs.get("name") or [""])[0].strip()
        if name:
            allowed = {}
            for it in self.BROADCAST_LOCAL_FONT_ITEMS:
                allowed[it["file"]] = it["family"]
                if it.get("bold_file"):
                    allowed[it["bold_file"]] = it["family"]
            if name not in allowed:
                self._send_json(400, {"ok": False, "error": "字体不在允许列表"})
                return
            fpath = os.path.join(ROOT, "fonts", name)
            if not os.path.isfile(fpath):
                self._send_json(404, {"ok": False, "error": "字体文件缺失：" + name})
                return
            try:
                with open(fpath, "rb") as fh:
                    data = fh.read()
            except OSError as e:
                self._send_json(500, {"ok": False, "error": str(e)})
                return
            self.send_response(200)
            self.send_header("Content-Type", "font/collection" if name.lower().endswith(".ttc") else "font/ttf")
            self.send_header("Content-Length", str(len(data)))
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(data)
            return
        # 原系统字体兜底逻辑
        candidates = [
            r"C:\Windows\Fonts\msyh.ttc",
            r"C:\Windows\Fonts\msyhbd.ttc",
            r"C:\Windows\Fonts\simhei.ttf",
            r"C:\Windows\Fonts\simsun.ttc",
            r"C:\Windows\Fonts\STKAITI.TTF",
            r"C:\Windows\Fonts\STSONG.TTF",
            r"C:\Windows\Fonts\NOTO-SANS-SC.TTF",
            r"C:\Windows\Fonts\NotoSansSC-Regular.ttf",
        ]
        for c in candidates:
            if os.path.isfile(c):
                try:
                    with open(c, "rb") as fh:
                        data = fh.read()
                except OSError as e:
                    self._send_json(500, {"ok": False, "error": str(e)})
                    return
                self.send_response(200)
                self.send_header("Content-Type", "font/collection" if c.lower().endswith(".ttc") else "font/ttf")
                self.send_header("Content-Length", str(len(data)))
                self.send_header("Cache-Control", "no-store")
                self.end_headers()
                self.wfile.write(data)
                return
        self._send_json(404, {"ok": False, "error": "未找到系统 CJK 字体"})

    def _broadcast_upload(self, parsed):
        """播报媒体上传：POST /api/broadcast/upload?kind=video|image|audio|voice&ext=<后缀>
        正文为文件二进制；落入 generated_videos/broadcast/，返回 {ok,url,name,size}。
        url 形如 /file?p=<绝对路径>，复用海报已有的 /file 预览路由（localhost-only）。
        """
        qs = urllib.parse.parse_qs(parsed.query)
        kind = (qs.get("kind") or [""])[0]
        ext = (qs.get("ext") or [""])[0].lower().lstrip(".")
        if kind not in ("video", "image", "audio", "voice"):
            self._send_json(400, {"ok": False, "error": "kind 必须为 video/image/audio/voice"})
            return
        if ext not in BROADCAST_EXTS:
            self._send_json(400, {"ok": False, "error": "不支持的媒体类型: ." + ext})
            return
        try:
            clen = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            clen = 0
        if clen <= 0 or clen > BROADCAST_MAX_BYTES:
            self._send_json(400, {"ok": False, "error": "文件大小不合法（0 或超出上限）"})
            return
        try:
            data = self.rfile.read(clen)
        except OSError as e:
            self._send_json(500, {"ok": False, "error": "读取上传数据失败: " + str(e)})
            return
        self._broadcast_ensure_dirs()
        # 唯一文件名：时间戳_随机_类型.ext
        import random
        stamp = time.strftime("%Y%m%d%H%M%S")
        rnd = "".join(random.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(6))
        fname = "%s_%s_%s.%s" % (stamp, rnd, kind, ext)
        outp = os.path.join(BROADCAST_MEDIA_DIR, fname)
        try:
            with open(outp, "wb") as fh:
                fh.write(data)
        except OSError as e:
            self._send_json(500, {"ok": False, "error": str(e)})
            return
        url = "/file?p=" + urllib.parse.quote(os.path.abspath(outp))
        self._send_json(200, {"ok": True, "url": url, "name": fname, "size": len(data), "kind": kind})

    # ---- 播报 TTS：选音色 + 文案 -> 直接生成播报语音片段 ----

    def _broadcast_tts_voices(self):
        """GET /api/broadcast/tts/voices —— 返回可用中文播报音色（zh-*），供前端下拉选择。"""
        global _TTS_VOICES_CACHE
        if _TTS_VOICES_CACHE is not None:
            self._send_json(200, {"ok": True, "voices": _TTS_VOICES_CACHE})
            return
        try:
            import edge_tts
        except Exception as e:
            self._send_json(500, {"ok": False, "error": "edge_tts 不可用: " + str(e)})
            return
        try:
            async def _list():
                return await edge_tts.list_voices()
            vs = asyncio.run(_list())
        except Exception as e:
            self._send_json(500, {"ok": False, "error": "获取音色列表失败: " + str(e)})
            return
        out = []
        for v in vs:
            sn = v.get("ShortName", "")
            if not sn.startswith("zh-"):
                continue  # 播报音色聚焦中文（含方言），其他语种不在下拉内
            out.append({
                "name": sn,
                "gender": v.get("Gender", ""),
                "locale": v.get("Locale", ""),
            })
        out.sort(key=lambda x: (x["locale"], x["name"]))
        _TTS_VOICES_CACHE = out
        self._send_json(200, {"ok": True, "voices": out})

    def _broadcast_tts_gen(self, parsed):
        """POST /api/broadcast/tts —— body={text,voice}，生成 mp3 落入广播媒体库，返回 {ok,url,name,size,kind,voice}。"""
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw.decode("utf-8"))
        except Exception:
            body = {}
        text = (body.get("text") or "").strip()
        voice = (body.get("voice") or "").strip()
        if not text:
            self._send_json(400, {"ok": False, "error": "文案不能为空"})
            return
        if not voice:
            self._send_json(400, {"ok": False, "error": "请选择播报音色"})
            return
        try:
            import edge_tts
        except Exception as e:
            self._send_json(500, {"ok": False, "error": "edge_tts 不可用: " + str(e)})
            return
        self._broadcast_ensure_dirs()
        import random
        stamp = time.strftime("%Y%m%d%H%M%S")
        rnd = "".join(random.choice("abcdefghijklmnopqrstuvwxyz0123456789") for _ in range(6))
        fname = "%s_%s_voice.mp3" % (stamp, rnd)
        outp = os.path.join(BROADCAST_MEDIA_DIR, fname)
        try:
            async def _gen():
                comm = edge_tts.Communicate(text, voice)
                await comm.save(outp)
            asyncio.run(_gen())
        except Exception as e:
            self._send_json(500, {"ok": False, "error": "TTS 生成失败: " + str(e)})
            return
        if not os.path.isfile(outp):
            self._send_json(500, {"ok": False, "error": "TTS 文件未生成"})
            return
        size = os.path.getsize(outp)
        url = "/file?p=" + urllib.parse.quote(os.path.abspath(outp))
        self._send_json(200, {"ok": True, "url": url, "name": fname, "size": size, "kind": "voice", "voice": voice})

    def _broadcast_put_project(self, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        name = (qs.get("name") or [""])[0]
        fn = self._broadcast_safe_name(name)
        if not fn:
            self._send_json(400, {"ok": False, "error": "非法工程名"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length else b"{}"
        # 校验为合法 JSON（不强制 schema，前端全权负责结构）
        try:
            json.loads(raw.decode("utf-8"))
        except ValueError as e:
            self._send_json(400, {"ok": False, "error": "工程 JSON 解析失败: " + str(e)})
            return
        self._broadcast_ensure_dirs()
        fp = os.path.join(BROADCAST_PROJECT_DIR, fn)
        err = self._safe_write(fp, raw)
        if err:
            self._send_json(500, {"ok": False, "error": str(err)})
            return
        # 返回显示名（不含 .json），避免前端把文件名误当显示名写入 S.name 导致 _json.json 累积
        self._send_json(200, {"ok": True, "name": os.path.splitext(fn)[0]})

    def _safe_write(self, path, data):
        """健壮性写文件：先清只读位，再写临时文件并原子替换，遇锁重试多次。
        返回 None 表示成功；否则返回最后的 OSError。
        注意：沙箱安全层会拦截 os.replace / os.remove（报 WinError 5），
        故当 os.replace 被拦截时自动降级为直接覆盖写（非原子但可用）。"""
        try:
            if os.path.exists(path):
                os.chmod(path, 0o666)  # 解除可能的只读位
        except OSError:
            pass
        tmp = path + ".tmp"
        last = None
        # 第一阶段：尝试原子替换（os.replace）
        for _ in range(3):
            try:
                with open(tmp, "wb") as fh:
                    fh.write(data)
                os.replace(tmp, path)
                return None
            except OSError as e:
                last = e
                try:
                    if os.path.exists(tmp):
                        os.remove(tmp)
                except OSError:
                    pass
                time.sleep(0.10)
        # 第二阶段：沙箱可能拦截 os.replace，降级为直接覆盖写
        for _ in range(3):
            try:
                with open(path, "wb") as fh:
                    fh.write(data)
                return None
            except OSError as e:
                last = e
                time.sleep(0.10)
        return last

    def _broadcast_load_deleted(self):
        """读逻辑删除索引，返回已删除工程名集合（沙箱禁止物理删除，故用索引）。"""
        try:
            with open(BROADCAST_DELETED_INDEX, encoding="utf-8") as fh:
                data = json.load(fh)
            if isinstance(data, list):
                return set(str(x) for x in data)
        except (OSError, ValueError):
            pass
        return set()

    def _broadcast_delete_project(self, parsed):
        qs = urllib.parse.parse_qs(parsed.query)
        name = (qs.get("name") or [""])[0]
        fn = self._broadcast_safe_name(name)
        if not fn:
            self._send_json(400, {"ok": False, "error": "非法工程名"})
            return
        # 沙箱禁止物理删除/重命名工程文件（os.remove / os.replace 均报 WinError 5 拒绝访问），
        # 故采用“逻辑删除”：把工程名写入索引文件 .deleted.json，列表读取时过滤掉。
        # 工程文件本身保留在磁盘（沙箱限制无法物理删除），但已从工程列表不可见。
        deleted = self._broadcast_load_deleted()
        deleted.add(fn)
        raw = json.dumps(sorted(deleted), ensure_ascii=False, indent=2).encode("utf-8")
        err = self._safe_write(BROADCAST_DELETED_INDEX, raw)
        if err is not None:
            self._send_json(500, {"ok": False, "error": "删除失败（写入索引）：" + str(err)})
            return
        self._send_json(200, {"ok": True})

    # ============================================================
    # 播报模式：AI 字幕生成（faster-whisper 词级时间戳 + 原文案套回）
    # ============================================================
    def _srt_resolve_audio(self, raw):
        """把前端给的 /file?p=<绝对路径> 或裸绝对路径解析成本机音频路径。
        安全：仅 localhost 可调用（在路由处已校验）+ 仅媒体扩展名白名单。"""
        if not raw:
            return None, "缺少音频"
        s = str(raw).strip()
        if s.startswith("/file?") or s.startswith("file?"):
            q = urllib.parse.urlparse(s).query
            s = (urllib.parse.parse_qs(q).get("p") or [""])[0]
        s = urllib.parse.unquote(s)
        if not s:
            return None, "音频路径为空"
        ext = os.path.splitext(s)[1].lower().lstrip(".")
        if ext not in BROADCAST_EXTS:
            return None, "不支持的音频类型: ." + ext
        p = os.path.normpath(os.path.abspath(s))
        if not os.path.isfile(p):
            return None, "音频文件不存在：" + p
        return p, None

    @staticmethod
    def _srt_update(job_id, **kw):
        with SRT_JOBS_LOCK:
            job = SRT_JOBS.get(job_id)
            if job is None:
                return
            job.update(kw)
            job["ts"] = time.time()

    @staticmethod
    def _srt_gc():
        """清掉过期任务，避免长期运行内存堆积。"""
        now = time.time()
        with SRT_JOBS_LOCK:
            for k in [k for k, v in SRT_JOBS.items()
                      if now - v.get("ts", now) > SRT_JOB_TTL]:
                SRT_JOBS.pop(k, None)

    @classmethod
    def _srt_worker(cls, job_id, audio, text, target, hard_split, mode, model_size):
        """后台线程：跑对齐并把结果写回任务表。"""
        upd = cls._srt_update
        try:
            if SRT_RUN_LOCK.locked():
                upd(job_id, state="running", pct=0.02, msg="排队中：另一个字幕任务正在运行…")
            with SRT_RUN_LOCK:
                if job_id not in SRT_JOBS:      # 已被取消
                    return
                if SCRIPT_DIR not in sys.path:
                    sys.path.insert(0, SCRIPT_DIR)
                import uniform_srt as U
                upd(job_id, state="running", pct=0.03, msg="准备中…")

                def prog(p, msg):
                    upd(job_id, state="running", pct=float(p), msg=msg)

                clips = U.generate_clips(
                    audio=audio, ref_text=text, target=target,
                    hard_split=hard_split, mode=mode, model_size=model_size,
                    progress=prog)
                if not clips:
                    raise ValueError("未生成任何字幕段")
                srt_text = U.clips_to_srt(clips)
                segments = [{"index": i + 1, "start": round(st, 3), "end": round(en, 3),
                             "text": tx, "chars": len(tx)}
                            for i, (st, en, tx) in enumerate(clips)]
                lens = [s["chars"] for s in segments]
                upd(job_id, state="done", pct=1.0,
                    msg="完成：%d 段，%d–%d 字（极差 %d）" % (
                        len(segments), min(lens), max(lens), max(lens) - min(lens)),
                    srt=srt_text, segments=segments)
        except Exception as e:  # noqa: BLE001 — 任何失败都要回传给前端
            msg = str(e) or e.__class__.__name__
            if "faster_whisper" in msg or isinstance(e, ImportError):
                msg = "未安装 faster-whisper，请先执行：pip install faster-whisper"
            cls._srt_update(job_id, state="error", pct=1.0, msg="失败", error=msg)

    def _srt_env(self):
        """前端探测依赖是否就绪。"""
        if SCRIPT_DIR not in sys.path:
            sys.path.insert(0, SCRIPT_DIR)
        whisper_ok = False
        mutagen_ok = False
        try:
            import uniform_srt as U
            whisper_ok = U.has_whisper()
            mutagen_ok = U.MP3 is not None
        except Exception:
            pass
        self._send_json(200, {"ok": True, "whisper": whisper_ok, "mutagen": mutagen_ok,
                              "models": ["tiny", "base", "small", "medium"],
                              "busy": SRT_RUN_LOCK.locked()})

    def _srt_gen(self, parsed):
        """POST /api/broadcast/srt/gen  body: {audio, text, target, hardSplit, mode, model}"""
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            self._send_json(403, {"ok": False, "error": "localhost only"})
            return
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        raw = self.rfile.read(length) if length else b"{}"
        try:
            body = json.loads(raw.decode("utf-8") or "{}")
        except ValueError as e:
            self._send_json(400, {"ok": False, "error": "请求体不是合法 JSON: " + str(e)})
            return

        mode = body.get("mode") or "audio"
        if mode not in ("audio", "text"):
            self._send_json(400, {"ok": False, "error": "mode 必须为 audio 或 text"})
            return
        text = (body.get("text") or "").strip()
        if len(text) > SRT_MAX_TEXT:
            self._send_json(400, {"ok": False, "error": "文案过长（上限 %d 字）" % SRT_MAX_TEXT})
            return
        audio = None
        if body.get("audio"):
            audio, err = self._srt_resolve_audio(body.get("audio"))
            if err:
                self._send_json(400, {"ok": False, "error": err})
                return
        if mode == "audio" and not audio:
            self._send_json(400, {"ok": False, "error": "请先上传播报语音"})
            return
        if mode == "text" and not text:
            self._send_json(400, {"ok": False, "error": "纯文案模式需要填写播报文案"})
            return
        try:
            target = int(body.get("target") or 22)
        except (TypeError, ValueError):
            target = 22
        target = max(6, min(60, target))
        hard_split = bool(body.get("hardSplit"))
        model_size = body.get("model") or "small"
        if model_size not in ("tiny", "base", "small", "medium"):
            model_size = "small"

        self._srt_gc()
        job_id = uuid.uuid4().hex[:12]
        with SRT_JOBS_LOCK:
            SRT_JOBS[job_id] = {"state": "pending", "pct": 0.0, "msg": "已提交…",
                                "srt": "", "segments": [], "error": "", "ts": time.time()}
        t = threading.Thread(target=self._srt_worker,
                             args=(job_id, audio, text, target, hard_split, mode, model_size),
                             daemon=True)
        t.start()
        self._send_json(200, {"ok": True, "job": job_id,
                              "aligned": bool(mode == "audio" and text)})

    def _srt_job(self, parsed):
        """GET /api/broadcast/srt/job?id=<jobId>"""
        job_id = (urllib.parse.parse_qs(parsed.query).get("id") or [""])[0]
        with SRT_JOBS_LOCK:
            job = SRT_JOBS.get(job_id)
            snap = dict(job) if job else None
        if snap is None:
            self._send_json(404, {"ok": False, "error": "任务不存在或已过期"})
            return
        snap.pop("ts", None)
        snap["ok"] = True
        self._send_json(200, snap)

    def _srt_cancel(self, parsed):
        """DELETE /api/broadcast/srt/job?id=<jobId> —— 丢弃结果（转写线程跑完自然退出）。"""
        job_id = (urllib.parse.parse_qs(parsed.query).get("id") or [""])[0]
        with SRT_JOBS_LOCK:
            existed = SRT_JOBS.pop(job_id, None) is not None
        self._send_json(200 if existed else 404, {"ok": existed})

    def do_POST(self):
        """海报媒体上传 + 播报媒体上传（命名空间隔离）。"""
        parsed = urllib.parse.urlparse(self.path)
        p = parsed.path.rstrip("/")
        if p == "/api/broadcast/upload":
            self._broadcast_upload(parsed)
            return
        if p == "/api/broadcast/srt/gen":
            self._srt_gen(parsed)
            return
        if p == "/api/broadcast/tts":
            self._broadcast_tts_gen(parsed)
            return
        if p == "/api/broadcast/export":
            self._broadcast_export(parsed)
            return
        # ---- 以下为海报模式原有上传逻辑（不改动） ----
        if p != "/api/media":
            return super().do_POST()
        # ===== 以下为海报模式 /api/media 上传（原逻辑，保持不动） =====
        qs = urllib.parse.parse_qs(parsed.query)
        name = (qs.get("name") or [""])[0]
        kind = (qs.get("kind") or [""])[0]
        idx = (qs.get("idx") or ["0"])[0]
        ext = (qs.get("ext") or [""])[0].lower().lstrip(".")
        if not name:
            self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
            return
        if kind not in ("video", "audio"):
            self._send_json(400, {"ok": False, "error": "kind 必须为 video 或 audio"})
            return
        if ext not in MEDIA_EXTS:
            self._send_json(400, {"ok": False, "error": "不支持的媒体类型: ." + ext})
            return
        ok, target, code, err = self._check_poster(name)
        if not ok:
            self._send_json(code, {"ok": False, "error": err})
            return
        try:
            clen = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            clen = 0
        if clen <= 0 or clen > MAX_MEDIA_BYTES:
            self._send_json(400, {"ok": False, "error": "文件大小不合法（0 或超出上限）"})
            return
        try:
            data = self.rfile.read(clen)
        except OSError as e:
            self._send_json(500, {"ok": False, "error": "读取上传数据失败: " + str(e)})
            return
        base = name[:-5] if name.lower().endswith(".html") else name
        os.makedirs(GEN_VIDEOS_DIR, exist_ok=True)
        # 用「海报名__序号」命名，落入固定视频库 generated_videos（共享、不按海报分目录复制）
        tag = "audio" if kind == "audio" else ("v" + idx)
        fname = base + "__" + tag + "." + ext
        outp = os.path.join(GEN_VIDEOS_DIR, fname)
        # 防穿越：base 来自已校验的 name，最终路径必须仍落在 GEN_VIDEOS_DIR 内
        if not (os.path.abspath(outp) == os.path.abspath(GEN_VIDEOS_DIR)
                or os.path.abspath(outp).startswith(os.path.abspath(GEN_VIDEOS_DIR) + os.sep)):
            self._send_json(403, {"ok": False, "error": "非法写入路径"})
            return
        try:
            with open(outp, "wb") as fh:
                fh.write(data)
        except OSError as e:
            self._send_json(500, {"ok": False, "error": str(e)})
            return
        url = "/file?p=" + urllib.parse.quote(os.path.abspath(outp))
        self._send_json(200, {"ok": True, "url": url})

    def _broadcast_export(self, parsed):
        """POST /api/broadcast/export
        前端把已构造好的 filter 图 + 输入文件列表 + 编码参数发来，
        服务端用本地多核原生 ffmpeg（imageio-ffmpeg）编码，直接把 MP4 流回浏览器。
        相比浏览器内 ffmpeg.wasm 单线程软编码，速度提升约 6-15 倍。"""
        if self.client_address[0] not in ("127.0.0.1", "::1"):
            self.send_error(403, "localhost only")
            return
        try:
            clen = int(self.headers.get("Content-Length") or 0)
            body = self.rfile.read(clen) if clen > 0 else b"{}"
            req = json.loads(body.decode("utf-8") or "{}")
        except Exception as e:
            self._send_json(400, {"ok": False, "error": "请求解析失败: " + str(e)})
            return

        inputs = req.get("inputs") or []
        filt = req.get("filter_complex") or ""
        maps = req.get("maps") or []
        vcodec = req.get("vcodec") or ["libx264", "-preset", "veryfast", "-crf", "23", "-pix_fmt", "yuv420p"]
        acodec = req.get("acodec") or ["-an"]
        out_flags = req.get("outFlags") or ["-movflags", "+faststart"]
        fonts = req.get("fonts") or []
        subtitles_ass = req.get("subtitles_ass") or ""

        if not inputs or not filt:
            self._send_json(400, {"ok": False, "error": "缺少 inputs 或 filter_complex"})
            return

        local_inputs = []
        for inp in inputs:
            lp = self._resolve_export_media(inp.get("url") or "")
            if lp is None:
                self._send_json(400, {"ok": False, "error": "无法解析输入: " + str(inp.get("url"))})
                return
            local_inputs.append(lp)

        if imageio_ffmpeg is None:
            self._send_json(500, {"ok": False, "error": "服务端 ffmpeg 不可用（imageio-ffmpeg 未安装）"})
            return
        try:
            ffmpeg = imageio_ffmpeg.get_ffmpeg_exe()
        except Exception as e:
            self._send_json(500, {"ok": False, "error": "获取 ffmpeg 失败: " + str(e)})
            return

        font_dir = os.path.join(os.path.dirname(ROOT), "tool", "fonts")
        tmp = tempfile.mkdtemp(prefix="bc_export_")
        try:
            # 字幕：服务端用 libass 烧录 ASS（支持文字旋转 \frz，样式与预览一致）。
            # 注意必须用相对路径（sub.ass / fonts），避免 Windows 盘符冒号 C: 被 ffmpeg filter 解析器误判为选项分隔符。
            if subtitles_ass:
                with open(os.path.join(tmp, "sub.ass"), "w", encoding="utf-8") as f:
                    f.write(subtitles_ass)
                # 必须以 ';' 与上游链（止于 [aout] 或 [vcat]）分隔，否则会被当成同一条链解析失败
                filt = filt.rstrip(";") + ";[vcat]subtitles=sub.ass:fontsdir=fonts[vout];"
            else:
                filt = filt.rstrip(";") + ";[vcat]null[vout];"
            # 字体：复制到 tmp/fonts，供 libass 按 family 名匹配（排除可变字体全量文件，避免重复注册同 family 并拖慢扫描）
            tmp_fonts = os.path.join(tmp, "fonts")
            os.makedirs(tmp_fonts, exist_ok=True)
            FULL_DUPES = {"NotoSansSC.ttf", "NotoSerifSC.ttf"}
            try:
                for fn in os.listdir(font_dir):
                    if fn in FULL_DUPES:
                        continue
                    if not fn.lower().endswith((".ttf", ".otf", ".ttc")):
                        continue
                    src = os.path.join(font_dir, fn)
                    if os.path.isfile(src):
                        try:
                            shutil.copy(src, os.path.join(tmp_fonts, fn))
                        except OSError:
                            pass
            except OSError:
                pass
            cmd = [ffmpeg, "-y"]
            for lp in local_inputs:
                cmd += ["-i", lp]
            cmd += ["-filter_complex", filt]
            for m in maps:
                cmd += ["-map", m]
            cmd += list(vcodec)
            cmd += list(acodec)
            cmd += list(out_flags)
            outp = os.path.join(tmp, "out.mp4")
            cmd += [outp]
            proc = subprocess.run(cmd, cwd=tmp, capture_output=True, timeout=900)
            if proc.returncode != 0:
                err = (proc.stderr or b"").decode("utf-8", "replace")[-3000:]
                print("[export] ffmpeg failed:\n" + err, file=sys.stderr, flush=True)
                self._send_json(500, {"ok": False, "error": "ffmpeg 编码失败", "detail": err})
                return
            self._serve_file(outp)
        except subprocess.TimeoutExpired:
            self._send_json(500, {"ok": False, "error": "编码超时（>900s）"})
            return
        except Exception as e:
            self._send_json(500, {"ok": False, "error": "导出异常: " + str(e)})
            return
        finally:
            try:
                shutil.rmtree(tmp, ignore_errors=True)
            except Exception:
                pass

    @staticmethod
    def _resolve_export_media(raw):
        """把前端给的 /file?p=<绝对路径> 或裸绝对路径解析成本机媒体路径（安全白名单）。"""
        if not raw:
            return None
        s = str(raw).strip()
        if s.startswith("/file?") or s.startswith("file?"):
            q = urllib.parse.urlparse(s).query
            s = (urllib.parse.parse_qs(q).get("p") or [""])[0]
        s = urllib.parse.unquote(s)
        if not s:
            return None
        ext = os.path.splitext(s)[1].lower().lstrip(".")
        if ext not in BROADCAST_EXTS:
            return None
        p = os.path.normpath(os.path.abspath(s))
        if not os.path.isfile(p):
            return None
        return p

    def _send_json(self, code, obj):
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def _check_poster(self, name):
        """校验 name 是否为允许操作的 output 下 .html 海报；返回 (ok, target, code, err)。"""
        if (name in EXCLUDE_NAMES or name.startswith(EXCLUDE_PREFIX)
                or not name.lower().endswith(".html")
                or "/" in name or "\\" in name):
            return (False, None, 403, "不允许修改该文件")
        target = os.path.abspath(os.path.join(OUT_DIR, name))
        base = os.path.abspath(OUT_DIR)
        if not (target == base or target.startswith(base + os.sep)):
            return (False, None, 403, "不允许修改该文件")
        if not os.path.isfile(target):
            return (False, None, 404, "文件不存在")
        return (True, target, 200, None)

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.rstrip("/") == "/api/broadcast/project":
            self._broadcast_delete_project(parsed)
            return
        if parsed.path.rstrip("/") == "/api/broadcast/srt/job":
            self._srt_cancel(parsed)
            return
        if parsed.path.rstrip("/") != "/api/posters":
            return super().do_DELETE()
        name = (urllib.parse.parse_qs(parsed.query).get("name") or [""])[0]
        if not name:
            self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
            return
        ok, target, code, err = self._check_poster(name)
        if not ok:
            self._send_json(code, {"ok": False, "error": err})
            return
        # 沙箱禁止物理删除/重命名（os.remove / os.replace 均报 WinError 5 拒绝访问），
        # 故采用“逻辑删除”：把海报名写入 output/.deleted_posters.json 索引，列表扫目录时过滤掉，
        # 海报文件本身保留在磁盘（沙箱限制无法物理删除），但已从列表不可见。
        deleted = _poster_load_deleted()
        deleted.add(name)
        raw = json.dumps(sorted(deleted), ensure_ascii=False, indent=2).encode("utf-8")
        werr = self._safe_write(POSTER_DELETED_INDEX, raw)
        if werr:
            self._send_json(500, {"ok": False, "error": "删除失败（写入索引）：" + str(werr)})
            return
        # 删除 DB 中的标题覆盖（列表不依赖 DB，但保持元数据干净）
        try:
            delete_meta(name)
        except Exception:
            pass
        # 尝试清理关联媒体目录（沙箱常拦截，失败静默，不影响“已删除”结果）
        mbase = name[:-5] if name.lower().endswith(".html") else name
        mdir = os.path.join(MEDIA_DIR, mbase)
        if os.path.isdir(mdir):
            try:
                shutil.rmtree(mdir)
            except OSError:
                pass
        self._send_json(200, {"ok": True})

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        p = parsed.path.rstrip("/")
        if p == "/api/broadcast/project":
            self._broadcast_put_project(parsed)
            return
        if p == "/api/broadcast/config":
            self._broadcast_put_config(parsed)
            return
        if p == "/api/posters":
            qs = urllib.parse.parse_qs(parsed.query)
            name = (qs.get("name") or [""])[0]
            title_param = (qs.get("title") or [""])[0]
            if not name:
                self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
                return
            ok, target, code, err = self._check_poster(name)
            if not ok:
                self._send_json(code, {"ok": False, "error": err})
                return
            new_title = (title_param or "").strip()[:80]
            upsert_meta(name, title=new_title if new_title else None)
            self._send_json(200, {"ok": True, "name": name, "title": new_title or None})
            return
        if p == "/api/posters/settings":
            qs = urllib.parse.parse_qs(parsed.query)
            name = (qs.get("name") or [""])[0]
            if not name:
                self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
                return
            ok, target, code, err = self._check_poster(name)
            if not ok:
                self._send_json(code, {"ok": False, "error": err})
                return
            try:
                length = int(self.headers.get("Content-Length") or 0)
            except ValueError:
                length = 0
            raw = self.rfile.read(length) if length else b"{}"
            try:
                body = json.loads(raw.decode("utf-8"))
            except ValueError:
                body = {}
            upsert_meta(name, settings=json.dumps(body, ensure_ascii=False))
            self._send_json(200, {"ok": True})
            return
        return super().do_PUT()

    def guess_type(self, path):
        if path.endswith(".wasm"):
            return "application/wasm"
        if path.endswith(".js") or path.endswith(".mjs"):
            return "text/javascript"
        # 媒体类型兜底：Windows 注册表可能缺某些扩展名映射
        media = {
            ".mp4": "video/mp4", ".webm": "video/webm", ".mov": "video/quicktime",
            ".m4v": "video/mp4", ".mpg": "video/mpeg", ".mpeg": "video/mpeg",
            ".avi": "video/x-msvideo", ".mkv": "video/x-matroska", ".3gp": "video/3gpp",
            ".mp3": "audio/mpeg", ".wav": "audio/wav", ".m4a": "audio/mp4",
            ".aac": "audio/aac", ".ogg": "audio/ogg", ".oga": "audio/ogg",
            ".flac": "audio/flac",
        }
        for suf, mt in media.items():
            if path.lower().endswith(suf):
                return mt
        return super().guess_type(path)

    def end_headers(self):
        # 本地工具：禁止浏览器缓存任何响应，避免改了 JS/HTML 后仍加载旧版本
        self.send_header("Cache-Control", "no-store")
        super().end_headers()

    def log_message(self, *a):
        pass  # 静默


class ReuseTCPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    # 初始化本地数据库（单文件 SQLite）并迁移旧标题覆盖
    conn = _db_conn()
    try:
        _migrate_legacy_titles(conn)
    finally:
        conn.close()
    server = None
    for p in range(PORT, PORT + 10):
        try:
            server = ReuseTCPServer(("127.0.0.1", p), Handler)
            PORT_OUT = p
            break
        except OSError:
            continue
    if not server:
        print("无法绑定端口 %d（及后续 9 个），请检查端口占用。" % PORT)
        sys.exit(1)

    print("海报工具服务已启动 -> http://localhost:%d/poster-studio.html" % PORT_OUT)
    print("服务根目录: %s" % os.path.abspath(ROOT))
    print("海报产物目录: %s" % os.path.abspath(OUT_DIR))
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()
