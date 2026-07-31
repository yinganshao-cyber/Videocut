import http.server
import os
import re
import shutil
import sys
import json
import urllib.parse

# 用法: python serve.py [serve_dir] [port]
# 默认: serve_dir = 本脚本所在目录, port = 8000
SCRIPT_DIR = os.path.dirname(os.path.abspath(__file__))
SERVE_DIR = sys.argv[1] if len(sys.argv) > 1 else SCRIPT_DIR
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8000

# 历史记录中需要排除的文件（模板/工具自身/服务器脚本）
EXCLUDE_NAMES = {"poster-studio.html", "index.html"}
EXCLUDE_PREFIX = ("template", "serve")


def ensure_studio():
    """若服务目录缺少 poster-studio.html，或从脚本目录的源有更新，则复制一份。
    （按文件大小判定是否更新，保证直接起服务也能拿到最新版工具页布局。）"""
    dst = os.path.join(SERVE_DIR, "poster-studio.html")
    src = os.path.join(SCRIPT_DIR, "poster-studio.html")
    if not os.path.exists(src):
        return
    if not os.path.exists(dst) or os.path.getsize(dst) != os.path.getsize(src):
        shutil.copy2(src, dst)
        print("  [补] poster-studio.html -> %s" % dst)


# 运行时依赖：海报页与外壳共同需要（缺则自动补齐，保证直接起服务也能用）
RUNTIME = [
    "html-to-image.js",
    "poster-bridge.js",
    "studio-toolbar.js",
    os.path.join("vendor", "ffmpeg", "worker.js"),
    os.path.join("vendor", "ffmpeg", "ffmpeg-core.js"),
    os.path.join("vendor", "ffmpeg", "ffmpeg-core.wasm"),
]


def ensure_runtime():
    """把脚本目录中的运行时依赖补齐到服务目录（已存在且大小一致则跳过）。"""
    for rel in RUNTIME:
        src = os.path.join(SCRIPT_DIR, rel)
        dst = os.path.join(SERVE_DIR, rel)
        if not os.path.exists(src):
            continue
        os.makedirs(os.path.dirname(dst), exist_ok=True)
        if os.path.exists(dst) and os.path.getsize(dst) == os.path.getsize(src):
            continue
        shutil.copy2(src, dst)
        print("  [补] %s -> %s" % (rel, dst))


def _is_clean_text(txt):
    """标题候选需是可读文字，排除脚本/模板片段（customHtml 内嵌在 JSON 中的 pz-head 等）。"""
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
    # 优先取 pz-head 文字（海报主标题）：先去标签，再判是否为清洁可读文本
    # （customHtml 内嵌在 JSON 中时，标题以转义形式存在，需还原 \" 等）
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


# 自定义显示名 sidecar：文件名 -> 自定义名 的映射（不改动 .html 文件名/内容，
# 仅作为覆盖层优先于自动提取的标题，刷新与多端共享同一份）。
TITLES_NAME = "poster-titles.json"


def _titles_path():
    return os.path.join(SERVE_DIR, TITLES_NAME)


def load_titles():
    try:
        with open(_titles_path(), encoding="utf-8") as fh:
            data = json.load(fh)
        if isinstance(data, dict):
            return data
    except (OSError, ValueError):
        pass
    return {}


def save_titles(titles):
    p = _titles_path()
    tmp = p + ".tmp"
    try:
        with open(tmp, "w", encoding="utf-8") as fh:
            json.dump(titles, fh, ensure_ascii=False, indent=2)
        os.replace(tmp, p)
    except OSError as e:
        print("保存自定义标题失败:", e)


def list_posters():
    items = []
    try:
        names = os.listdir(SERVE_DIR)
    except OSError:
        return items
    for fn in names:
        if not fn.lower().endswith(".html"):
            continue
        if fn in EXCLUDE_NAMES or fn.startswith(EXCLUDE_PREFIX):
            continue
        path = os.path.join(SERVE_DIR, fn)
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
    overrides = load_titles()
    for it in items:
        custom = overrides.get(it["name"])
        if custom:
            it["title"] = custom
    return items


class Handler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Cross-Origin-Resource-Policy", "cross-origin")
        self.send_header("X-Server", "poster-tool-v2")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        # 强制不缓存，避免浏览器复用旧版 poster-bridge.js / poster-studio.html
        # （否则普通刷新/F5 会沿用旧 JS，导致修复“看起来没生效”）
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()

    def do_OPTIONS(self):
        # 兼容跨域 PUT 的预检请求；CORS 头由 end_headers() 统一下发
        self.send_response(204)
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.rstrip("/") == "/api/posters":
            self.send_response(200)
            self.send_header("Content-Type", "application/json; charset=utf-8")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            self.wfile.write(json.dumps(list_posters(), ensure_ascii=False).encode("utf-8"))
            return
        super().do_GET()

    def do_DELETE(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.rstrip("/") != "/api/posters":
            return super().do_DELETE()
        qs = urllib.parse.parse_qs(parsed.query)
        names = qs.get("name")
        name = (names[0] if names else "") or ""
        res = {}
        if not name:
            self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
            return
        # 安全校验：仅允许删除服务目录下的 .html 海报文件，
        # 杜绝工具/模板自身、非 html、以及路径穿越（/ 或 \）。
        if (name in EXCLUDE_NAMES or name.startswith(EXCLUDE_PREFIX)
                or not name.lower().endswith(".html")
                or "/" in name or "\\" in name):
            self._send_json(403, {"ok": False, "error": "不允许删除该文件"})
            return
        target = os.path.abspath(os.path.join(SERVE_DIR, name))
        base = os.path.abspath(SERVE_DIR)
        if not (target == base or target.startswith(base + os.sep)):
            self._send_json(403, {"ok": False, "error": "不允许删除该文件"})
            return
        if not os.path.isfile(target):
            self._send_json(404, {"ok": False, "error": "文件不存在"})
            return
        try:
            os.remove(target)
            self._send_json(200, {"ok": True})
        except OSError as e:
            self._send_json(500, {"ok": False, "error": str(e)})

    def do_PUT(self):
        parsed = urllib.parse.urlparse(self.path)
        if parsed.path.rstrip("/") != "/api/posters":
            return super().do_PUT()
        qs = urllib.parse.parse_qs(parsed.query)
        name = (qs.get("name") or [""])[0]
        title_param = (qs.get("title") or [""])[0]
        if not name:
            self._send_json(400, {"ok": False, "error": "缺少 name 参数"})
            return
        # 与删除一致的安全校验：仅允许服务目录下的 .html 海报文件
        if (name in EXCLUDE_NAMES or name.startswith(EXCLUDE_PREFIX)
                or not name.lower().endswith(".html")
                or "/" in name or "\\" in name):
            self._send_json(403, {"ok": False, "error": "不允许修改该文件"})
            return
        target = os.path.abspath(os.path.join(SERVE_DIR, name))
        base = os.path.abspath(SERVE_DIR)
        if not (target == base or target.startswith(base + os.sep)):
            self._send_json(403, {"ok": False, "error": "不允许修改该文件"})
            return
        if not os.path.isfile(target):
            self._send_json(404, {"ok": False, "error": "文件不存在"})
            return
        titles = load_titles()
        new_title = (title_param or "").strip()
        if new_title:
            titles[name] = new_title[:80]
        else:
            titles.pop(name, None)   # 清空 → 回退为自动提取的标题
        save_titles(titles)
        self._send_json(200, {"ok": True, "name": name, "title": titles.get(name)})

    def _send_json(self, code, obj):
        self.send_response(code)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(json.dumps(obj, ensure_ascii=False).encode("utf-8"))

    def guess_type(self, path):
        if path.endswith(".wasm"):
            return "application/wasm"
        if path.endswith(".js") or path.endswith(".mjs"):
            return "text/javascript"
        return super().guess_type(path)

    def log_message(self, *a):
        pass  # 静默


class ReuseTCPServer(http.server.ThreadingHTTPServer):
    allow_reuse_address = True


def main():
    os.makedirs(SERVE_DIR, exist_ok=True)
    os.chdir(SERVE_DIR)
    ensure_studio()
    ensure_runtime()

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
    print("服务目录: %s" % os.getcwd())
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止。")


if __name__ == "__main__":
    main()
