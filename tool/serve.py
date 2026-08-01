import http.server
import os
import re
import sys
import json
import time
import sqlite3
import shutil
import urllib.parse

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


def list_posters():
    items = []
    try:
        names = os.listdir(OUT_DIR)
    except OSError:
        return items
    for fn in names:
        if not fn.lower().endswith(".html"):
            continue
        if fn in EXCLUDE_NAMES or fn.startswith(EXCLUDE_PREFIX):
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
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(fpath))
        self.send_header("Content-Length", str(os.path.getsize(fpath)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        with open(fpath, "rb") as fh:
            self.wfile.write(fh.read())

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
        super().do_GET()

    def do_OPTIONS(self):
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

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
        try:
            os.remove(target)
            delete_meta(name)
            # 同时清理该海报关联的媒体目录（视频/音频已随海报删除，无保留必要）
            mbase = name[:-5] if name.lower().endswith(".html") else name
            mdir = os.path.join(MEDIA_DIR, mbase)
            if os.path.isdir(mdir):
                try:
                    shutil.rmtree(mdir)
                except OSError:
                    pass
            self._send_json(200, {"ok": True})
        except Exception as e:
            self._send_json(500, {"ok": False, "error": str(e)})

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        p = parsed.path.rstrip("/")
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

    def do_POST(self):
        """上传媒体（背景视频/音频）：导入到固定视频库 <仓库>/generated_videos/，并回 /file?p=<绝对路径> 引用。
        请求：POST /api/media?name=<海报.html>&kind=video|audio&idx=<序号>&ext=<后缀>
        正文：文件原始二进制字节（不限 multipart，直接二进制，便于本地工具简单处理）。
        响应：{ ok, url }  url 形如 /file?p=<generated_videos 下绝对路径>，供前端持久化与刷新后重加载
              （海报仅保存此路径引用、不按海报复制文件）。
        """
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.rstrip("/") != "/api/media":
            return super().do_POST()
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
