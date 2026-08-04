@echo off
chcp 65001 >nul
set "PYTHON=C:\Users\0926\.workbuddy\binaries\python\envs\default\Scripts\python.exe"
set "SCRIPT=D:\Videocut\tool\crop_batch.py"
set "LAUNCHER=%~dp0crop_batch_launcher.ps1"
set "LOG=%TEMP%\crop_batch.log"

echo ===== %date% %time% ===== > "%LOG%"
echo ARG1=%~1 >> "%LOG%"

if not exist "%PYTHON%" ( echo [ERR] python missing >> "%LOG%" & goto :end )
if not exist "%SCRIPT%" ( echo [ERR] script missing >> "%LOG%" & goto :end )

rem --- drag-and-drop mode: a folder/file was dropped onto the bat ---
if not "%~1"=="" (
  set "INPUT=%~1"
  if exist "%~1\*" ( set "OUT=%~1\cropped" ) else ( set "OUT=%~dp1cropped" )
  echo [drop mode] input=%INPUT% out=%OUT% >> "%LOG%"
  "%PYTHON%" "%SCRIPT%" "%INPUT%" --out "%OUT%" >> "%LOG%" 2>&1
  echo crop exit: %errorlevel% >> "%LOG%"
  goto :end
)

rem --- double-click mode: use GUI folder picker ---
if not exist "%LAUNCHER%" ( echo [ERR] launcher missing >> "%LOG%" & goto :end )
powershell -NoProfile -ExecutionPolicy Bypass -STA -File "%LAUNCHER%" >> "%LOG%" 2>&1
echo powershell exit: %errorlevel% >> "%LOG%"

:end
echo. >> "%LOG%"
echo ===== done (window stays open; log: %LOG%) =====
pause
