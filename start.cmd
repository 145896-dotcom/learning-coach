@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo   Learning Coach - local start
echo   ==========================================
echo.

where node >nul 2>nul
if errorlevel 1 goto nonode

for /f "delims=" %%v in ('node -v') do set "NODEVER=%%v"
echo   Node %NODEVER%

node -e "var v=process.versions.node.split(String.fromCharCode(46)).map(Number);if(v[0]>22||(v[0]===22&&v[1]>=5))process.exit(0);process.exit(1)"
if errorlevel 1 goto oldnode

if not exist "data\learning-coach.db" (
  echo   First run, creating database and demo data...
  call node src\scripts\seed.mjs
  echo.
)

echo   Open http://127.0.0.1:5178 in your browser.
echo   Close this window to stop the server.
echo.
node src\server.mjs
goto done

:nonode
echo   [ERROR] node not found. Install Node.js 22.5 or newer: https://nodejs.org/
echo.
pause
exit /b 1

:oldnode
echo   [ERROR] Node.js 22.5 or newer is required. Current: %NODEVER%
echo           This project uses the built-in node:sqlite.
echo.
pause
exit /b 1

:done
echo.
pause
