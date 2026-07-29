#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""海报工具启动器：拉起 serve.py 本地服务，并自动打开浏览器到正确的端口。

- 自动处理 serve.py 的端口顺延（8010 被占用时顺延到 8011..8019）。
- 从 %USERPROFILE% 推导 WorkBuddy 路径，不硬编码用户名。
- 用法: python run_poster_tool.py [gen_dir] [port]
"""
import os
import re
import subprocess
import sys
import time
import webbrowser

# 技能位于「项目级」.workbuddy（D:\Videocut\.workbuddy\skills\...），
# 从本脚本自身位置推导，避免硬编码用户名/盘符。
HERE = os.path.dirname(os.path.abspath(__file__))  # D:\Videocut
SERVE = os.path.join(HERE, ".workbuddy", "skills", "poster-9x16", "assets", "serve.py")

# 参数: 可选 [gen_dir] [port]，缺省为项目 generated-pages / 8010
GEN = sys.argv[1] if len(sys.argv) > 1 else os.path.join(HERE, "generated-pages")
PORT = int(sys.argv[2]) if len(sys.argv) > 2 else 8010

if not os.path.exists(SERVE):
    print("[错误] 未找到 serve.py:", SERVE)
    sys.exit(1)

print("海报工具服务目录:", os.path.abspath(GEN))
print("serve.py:", SERVE)
print("起始端口:", PORT)

proc = subprocess.Popen(
    [sys.executable, "-u", SERVE, GEN, str(PORT)],
    stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, bufsize=1,
)

real_port = PORT
url = None
deadline = time.time() + 20
try:
    while time.time() < deadline:
        line = proc.stdout.readline()
        if not line:
            if proc.poll() is not None:
                break
            time.sleep(0.1)
            continue
        sys.stdout.write(line)
        m = re.search(r"localhost:(\d+)", line)
        if m:
            real_port = int(m.group(1))
            url = "http://localhost:%d/poster-studio.html" % real_port
            break
    if not url:
        url = "http://localhost:%d/poster-studio.html" % real_port
    print("\n>>> 海报工具地址:", url)
    try:
        webbrowser.open(url)
    except Exception as e:
        print("    (无法自动打开浏览器，请手动访问上方地址:", e, ")")
    proc.wait()
except KeyboardInterrupt:
    print("\n[停止] 正在关闭海报工具服务...")
    proc.terminate()
    try:
        proc.wait(timeout=5)
    except Exception:
        proc.kill()
