#!/usr/bin/env python
# -*- coding: utf-8 -*-
"""
broadcast-tools MCP Server（手写 stdio / JSON-RPC 实现，零 FastMCP 依赖）
=========================================================================
把口播工具的能力（工程读写 / 媒体上传 / SRT 字幕生成 / 行为配置）以标准 MCP 工具
暴露给 AI。AI 调用这些工具时，**只经过本文件与 serve.py 的 HTTP 接口**，绝不直接
修改 serve.py / broadcast.js / broadcast-studio.html 逻辑源码。

为什么手写而非用 FastMCP：当前 Python 环境里的 `mcp` 包只有低层 API、未提供
FastMCP 高层封装，且 httpx 被重定向为 httpx2（定制环境），改用标准库 urllib 直连
serve.py 最稳。

设计要点：
- 进程模型：stdio（由 WorkBuddy 按需拉起，零常驻负担）。
- 后端：复用已在 8010 常驻的 serve.py（已踩过文件锁/_safe_write/逻辑删除/沙箱删除拦截等坑）。
- 隔离：AI 生成的工程自动加 `ai_` 前缀并强制 `.json`，与用户在浏览器里的人工工程
  物理隔离；delete 也只作用于 ai_ 工程，不会误删人工工程。
- 行为外置：字体列表、字幕默认样式、SRT 默认参数、布局默认宽度等"会变的行为"都在
  config.json，AI 用 set_config 改数据即可，不碰逻辑源码。
"""

import json
import os
import sys
import urllib.request
import urllib.parse
import urllib.error

# ---- 基础配置 ----
BASE = "http://127.0.0.1:8010"
AI_PREFIX = "ai_"

# localhost 直连，禁用系统代理，避免请求被代理拦截
urllib.request.install_opener(urllib.request.build_opener(urllib.request.ProxyHandler({})))


def _http(method, path, body=None, raw=None, params=None):
    url = BASE + path
    if params:
        url += "?" + urllib.parse.urlencode(params)
    data = None
    headers = {}
    if raw is not None:
        data = raw
        headers["Content-Type"] = "application/octet-stream"
    elif body is not None:
        data = json.dumps(body).encode("utf-8")
        headers["Content-Type"] = "application/json"
    if data is not None:
        headers["Content-Length"] = str(len(data))
    req = urllib.request.Request(url, data=data, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=900) as r:
            return r.status, r.read().decode("utf-8", "ignore")
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "ignore")
    except Exception as e:  # 连接失败等
        return 0, json.dumps({"ok": False, "error": "HTTP %s 失败: %s" % (method, e)})


def _ai_name(name):
    """把任意工程名归一为 ai_ 前缀的 .json 文件名（隔离人工工程）。"""
    name = (name or "").strip()
    if not name:
        raise ValueError("工程名不能为空")
    if not name.lower().endswith(".json"):
        name += ".json"
    if name.startswith(AI_PREFIX):
        return name
    return AI_PREFIX + name


# ===================== 工具实现（返回 JSON 字符串） =====================

def list_projects():
    code, resp = _http("GET", "/api/broadcast/projects")
    try:
        data = json.loads(resp) if resp else {}
    except Exception:
        data = {}
    items = data.get("items", []) if isinstance(data, dict) else []
    out = []
    for it in items:
        n = it.get("name", "")
        if not n.startswith(AI_PREFIX) or not n.endswith(".json"):
            continue
        out.append({
            "name": n[len(AI_PREFIX):-5],
            "title": it.get("title", n),
            "mtime": it.get("mtime"),
            "size": it.get("size"),
        })
    return json.dumps({"ok": True, "projects": out}, ensure_ascii=False)


def get_project(name):
    try:
        fn = _ai_name(name)
    except ValueError as e:
        return json.dumps({"ok": False, "error": str(e)})
    code, resp = _http("GET", "/api/broadcast/project", params={"name": fn})
    if code == 404:
        return json.dumps({"ok": False, "error": "工程不存在"})
    if code != 200:
        return json.dumps({"ok": False, "error": "读取失败(HTTP %d): %s" % (code, resp)})
    return resp


def save_project(name, data_json):
    try:
        fn = _ai_name(name)
    except ValueError as e:
        return json.dumps({"ok": False, "error": str(e)})
    try:
        obj = json.loads(data_json)
    except Exception as e:
        return json.dumps({"ok": False, "error": "data_json 不是合法 JSON: " + str(e)})
    code, resp = _http("PUT", "/api/broadcast/project", body=obj, params={"name": fn})
    if not resp:
        return json.dumps({"ok": code == 200, "name": fn[:-5]})
    return resp


def delete_project(name):
    try:
        fn = _ai_name(name)
    except ValueError as e:
        return json.dumps({"ok": False, "error": str(e)})
    code, resp = _http("DELETE", "/api/broadcast/project", params={"name": fn})
    if not resp:
        return json.dumps({"ok": code == 200})
    return resp


def upload_media(kind, file_path):
    if kind not in ("video", "image", "audio", "voice"):
        return json.dumps({"ok": False, "error": "kind 必须为 video/image/audio/voice"})
    if not os.path.isfile(file_path):
        return json.dumps({"ok": False, "error": "文件不存在: " + file_path})
    ext = os.path.splitext(file_path)[1].lstrip(".").lower()
    with open(file_path, "rb") as f:
        data = f.read()
    code, resp = _http("POST", "/api/broadcast/upload", raw=data, params={"kind": kind, "ext": ext})
    if not resp:
        return json.dumps({"ok": code == 200})
    return resp


def srt_env():
    code, resp = _http("GET", "/api/broadcast/srt/env")
    return resp or json.dumps({"ok": False, "error": "HTTP %d" % code})


def srt_gen(audio_url="", text="", target=22, hard_split=False, mode="audio", model="small"):
    if mode not in ("audio", "text"):
        return json.dumps({"ok": False, "error": "mode 必须为 audio 或 text"})
    body = {
        "audio": audio_url or "",
        "text": text or "",
        "target": int(target) if target else 22,
        "hardSplit": bool(hard_split),
        "mode": mode,
        "model": model or "small",
    }
    code, resp = _http("POST", "/api/broadcast/srt/gen", body=body)
    return resp or json.dumps({"ok": False, "error": "HTTP %d" % code})


def srt_job(job_id):
    code, resp = _http("GET", "/api/broadcast/srt/job", params={"id": job_id})
    return resp or json.dumps({"ok": False, "error": "HTTP %d" % code})


def fonts():
    code, resp = _http("GET", "/api/broadcast/config")
    try:
        cfg = json.loads(resp) if resp else {}
    except Exception:
        cfg = {}
    return json.dumps({"ok": True, "fonts": cfg.get("fonts", [])}, ensure_ascii=False)


def get_config():
    code, resp = _http("GET", "/api/broadcast/config")
    return resp or json.dumps({"ok": False, "error": "HTTP %d" % code})


def set_config(section, key, value_json):
    try:
        val = json.loads(value_json)
    except Exception as e:
        return json.dumps({"ok": False, "error": "value_json 不是合法 JSON: " + str(e)})
    patch = {section: {key: val}}
    code, resp = _http("PUT", "/api/broadcast/config", body=patch)
    if not resp:
        return json.dumps({"ok": code == 200})
    return resp


# ===================== 工具清单（MCP tools/list） =====================

TOOLS = [
    {"name": "list_projects", "description": "列出由 AI 生成的播报工程（ai_ 前缀，与人工工程隔离）。返回 {ok, projects:[{name,title,mtime,size}]}。",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "get_project", "description": "读取指定 AI 工程（传名字即可，无需 ai_ 前缀或 .json）。返回工程 JSON 原文。",
     "inputSchema": {"type": "object", "properties": {"name": {"type": "string", "description": "工程名"}}, "required": ["name"]}},
    {"name": "save_project", "description": "保存/覆盖一个 AI 工程。name 为工程名（自动加 ai_ 前缀与 .json）；data_json 为工程 JSON 字符串。",
     "inputSchema": {"type": "object", "properties": {"name": {"type": "string"}, "data_json": {"type": "string", "description": "工程 JSON 字符串"}}, "required": ["name", "data_json"]}},
    {"name": "delete_project", "description": "删除一个 AI 工程（与人工工程物理隔离，不会误删人工工程）。",
     "inputSchema": {"type": "object", "properties": {"name": {"type": "string"}}, "required": ["name"]}},
    {"name": "upload_media", "description": "上传媒体文件（video/image/audio/voice），返回 {ok,url,name,size,kind}。file_path 为本地绝对路径。",
     "inputSchema": {"type": "object", "properties": {"kind": {"type": "string", "enum": ["video", "image", "audio", "voice"]}, "file_path": {"type": "string", "description": "本地绝对路径"}}, "required": ["kind", "file_path"]}},
    {"name": "srt_env", "description": "返回字幕生成环境能力（whisper/mutagen 是否可用等）。",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "srt_gen", "description": "生成字幕 SRT。audio 模式需 audio_url（由 upload_media 返回）；纯文案模式传 text 且 mode='text'。返回 {ok,job,aligned}。",
     "inputSchema": {"type": "object", "properties": {
         "audio_url": {"type": "string"}, "text": {"type": "string"},
         "target": {"type": "integer", "description": "每段目标字数，默认 22"},
         "hard_split": {"type": "boolean"}, "mode": {"type": "string", "enum": ["audio", "text"]},
         "model": {"type": "string", "enum": ["tiny", "base", "small", "medium"]}}}},
    {"name": "srt_job", "description": "轮询字幕生成任务状态。返回 {ok,state,pct,msg,srt,segments,error}；state='done' 时取 srt/segments。",
     "inputSchema": {"type": "object", "properties": {"job_id": {"type": "string"}}, "required": ["job_id"]}},
    {"name": "fonts", "description": "返回可选字幕字体列表（来自 config.json 的 fonts 字段）。",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "get_config", "description": "读取工具行为配置：subtitle_default_style / srt_defaults / fonts / layout_defaults。",
     "inputSchema": {"type": "object", "properties": {}}},
    {"name": "set_config", "description": "修改工具行为配置并持久化（写 config.json）。section 如 'srt_defaults'/'subtitle_default_style'/'layout_defaults'；key 为字段名；value_json 为 JSON 字符串。",
     "inputSchema": {"type": "object", "properties": {
         "section": {"type": "string"}, "key": {"type": "string"},
         "value_json": {"type": "string", "description": "JSON 字符串，如 '26'、'\"medium\"'、'{\"font\":0.05}'"}}, "required": ["section", "key", "value_json"]}},
]

_HANDLERS = {
    "list_projects": lambda a: list_projects(),
    "get_project": lambda a: get_project(a.get("name", "")),
    "save_project": lambda a: save_project(a.get("name", ""), a.get("data_json", "")),
    "delete_project": lambda a: delete_project(a.get("name", "")),
    "upload_media": lambda a: upload_media(a.get("kind", ""), a.get("file_path", "")),
    "srt_env": lambda a: srt_env(),
    "srt_gen": lambda a: srt_gen(a.get("audio_url", ""), a.get("text", ""), a.get("target", 22),
                                  a.get("hard_split", False), a.get("mode", "audio"), a.get("model", "small")),
    "srt_job": lambda a: srt_job(a.get("job_id", "")),
    "fonts": lambda a: fonts(),
    "get_config": lambda a: get_config(),
    "set_config": lambda a: set_config(a.get("section", ""), a.get("key", ""), a.get("value_json", "")),
}


# ===================== 手写 JSON-RPC 2.0 over stdio =====================

def _write(obj):
    sys.stdout.write(json.dumps(obj, ensure_ascii=False) + "\n")
    sys.stdout.flush()


def _write_result(rid, result):
    _write({"jsonrpc": "2.0", "id": rid, "result": result})


def _write_error(rid, code, message):
    _write({"jsonrpc": "2.0", "id": rid, "error": {"code": code, "message": message}})


def main():
    for line in sys.stdin:
        line = line.strip()
        if not line:
            continue
        try:
            req = json.loads(line)
        except Exception:
            continue
        method = req.get("method")
        rid = req.get("id")
        params = req.get("params") or {}
        if method == "initialize":
            _write_result(rid, {
                "protocolVersion": "2024-11-05",
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": {"name": "broadcast-tools", "version": "1.0.0"},
            })
        elif method == "notifications/initialized":
            continue
        elif method == "ping":
            _write_result(rid, {})
        elif method == "tools/list":
            _write_result(rid, {"tools": TOOLS})
        elif method == "tools/call":
            tname = params.get("name")
            targs = params.get("arguments") or {}
            handler = _HANDLERS.get(tname)
            if not handler:
                _write_error(rid, -32601, "unknown tool: %s" % tname)
                continue
            try:
                out = handler(targs)
            except Exception as e:
                _write_result(rid, {"content": [{"type": "text", "text": json.dumps({"ok": False, "error": "工具执行异常: " + str(e)}, ensure_ascii=False)}], "isError": True})
                continue
            _write_result(rid, {"content": [{"type": "text", "text": out}], "isError": False})
        else:
            _write_error(rid, -32601, "method not found: %s" % method)


if __name__ == "__main__":
    main()
