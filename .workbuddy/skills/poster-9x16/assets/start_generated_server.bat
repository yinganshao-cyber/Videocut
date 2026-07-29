@echo off
title poster-9x16 生成页本地服务 (generated-pages, 端口 8010)
setlocal
set "WB=%USERPROFILE%\.workbuddy"
set "PY=%WB%\binaries\python\envs\default\Scripts\python.exe"
if not exist "%PY%" set "PY=%WB%\binaries\python\versions\3.13.12\python.exe"
cd /d "D:\Videocut\generated-pages"
start "" "http://localhost:8010/poster-studio.html"
"%PY%" "D:\Videocut\.workbuddy\skills\poster-9x16\assets\serve.py" "D:\Videocut\generated-pages" 8010
