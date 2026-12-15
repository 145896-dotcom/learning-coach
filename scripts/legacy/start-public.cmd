@echo off
chcp 65001 >nul
setlocal
for %%I in ("%~dp0..\..") do set "ROOT=%%~fI"
cd /d "%ROOT%"

echo.
echo   Learning Coach - public preview
echo   ==========================================
echo   This opens a temporary public URL for the
echo   local server. Anyone with the link can use it.
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [ERROR] node not found.
  pause
  exit /b 1
)

rem --- 1. make sure the local server is up ---
node -e "fetch('http://127.0.0.1:5178/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
if errorlevel 1 (
  echo   Starting local server in a new window...
  start "learning-coach" cmd /c "chcp 65001 >nul && node src\server.mjs && pause"
  timeout /t 4 /nobreak >nul
)

node -e "fetch('http://127.0.0.1:5178/healthz').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
if errorlevel 1 (
  echo   [ERROR] local server did not start. Run start.cmd first.
  pause
  exit /b 1
)
echo   Local server is up at http://127.0.0.1:5178
echo.

rem --- 2. pick a tunnel ---
echo   Choose a tunnel:
echo     1) Pinggy  - no download, uses built-in ssh  (default)
echo     2) Cloudflare quick tunnel - needs cloudflared.exe next to this file
echo.
set /p CHOICE=  Enter 1 or 2 [1]:
if "%CHOICE%"=="" set CHOICE=1

if "%CHOICE%"=="2" goto cloudflare
goto pinggy

:pinggy
echo.
echo   Connecting to pinggy.io ...
echo   The public URL appears below. Keep this window open.
echo   Close it (or press Ctrl+C) to take the site offline.
echo.
ssh -p 443 -R0:localhost:5178 -o StrictHostKeyChecking=no -o UserKnownHostsFile=NUL -o ServerAliveInterval=20 a.pinggy.io
goto end

:cloudflare
if not exist cloudflared.exe (
  echo.
  echo   [ERROR] cloudflared.exe not found in this folder.
  echo   Download it from:
  echo     https://github.com/cloudflare/cloudflared/releases/latest/download/cloudflared-windows-amd64.exe
  echo   and put it next to start-public.cmd, then run this again.
  pause
  exit /b 1
)
echo.
echo   Starting Cloudflare quick tunnel ...
echo   The https://xxxx.trycloudflare.com URL appears below.
echo.
cloudflared.exe tunnel --url http://127.0.0.1:5178 --no-autoupdate
goto end

:end
echo.
echo   Tunnel closed. The local server is still running.
pause
