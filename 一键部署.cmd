@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\bootstrap.ps1" -OneClickDeploy
if errorlevel 1 (
  echo.
  echo   [ERROR] One-click deploy failed. Please check the message above.
  echo.
  pause
  exit /b 1
)
exit /b 0
