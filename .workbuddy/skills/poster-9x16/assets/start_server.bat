@echo off
title poster-9x16 本地服务 (ffmpeg 核心已本地化)
cd /d "D:\Videocut\.workbuddy\skills\poster-9x16\assets"
start "" "http://localhost:8000/template.html"
"C:\Users\yinga\.workbuddy\binaries\python\versions\3.13.12\python.exe" "D:\Videocut\.workbuddy\skills\poster-9x16\assets\serve.py"
