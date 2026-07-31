@echo off
title poster-9x16 tool (local server)
setlocal

rem Locate WorkBuddy user dir (no hardcoded username, portable across machines)
set "WB=%USERPROFILE%\.workbuddy"

rem Python: prefer project venv, fall back to managed version
set "VENV_PY=%WB%\binaries\python\envs\default\Scripts\python.exe"
if exist "%VENV_PY%" ( set "PY=%VENV_PY%" ) else ( set "PY=%WB%\binaries\python\versions\3.13.12\python.exe" )

rem Launcher + served directory (based on this .bat location)
set "LAUNCHER=%~dp0run_poster_tool.py"
set "GEN=%~dp0generated-pages"

if not exist "%PY%" (
  echo [ERROR] Python interpreter not found: %PY%
  echo Please make sure the managed WorkBuddy Python is installed.
  pause
  exit /b 1
)

if not exist "%LAUNCHER%" (
  echo [ERROR] Launcher not found: %LAUNCHER%
  pause
  exit /b 1
)

echo Starting poster tool local server...
"%PY%" "%LAUNCHER%" "%GEN%"
if errorlevel 1 (
  echo.
  echo [ERROR] Poster tool failed to start. See log above.
  pause
)
