@echo off
chcp 65001 >nul
setlocal
for %%I in ("%~dp0..\..") do set "ROOT=%%~fI"
cd /d "%ROOT%"

echo.
echo   学习陪练（Learning Coach）· 本机一键启动
echo   ==========================================
echo   纯本地零外网依赖运行，中国大陆网络无需任何代理。
echo.

set "NODE_BIN="
if exist "%ROOT%\runtime\node\node.exe" set "NODE_BIN=%ROOT%\runtime\node\node.exe"
if not defined NODE_BIN (
  where node >nul 2>nul
  if not errorlevel 1 set "NODE_BIN=node"
)
if not defined NODE_BIN goto nonode

for /f "delims=" %%v in ('"%NODE_BIN%" -v') do set "NODEVER=%%v"
echo   检测到 Node %NODEVER%

"%NODE_BIN%" -e "var v=process.versions.node.split(String.fromCharCode(46)).map(Number);if(v[0]>22||(v[0]===22&&v[1]>=5))process.exit(0);process.exit(1)"
if errorlevel 1 goto oldnode

rem 若用户在环境中配置了 HTTP_PROXY / HTTPS_PROXY，让 Node 24 原生 fetch 自动遵循代理
if not defined NODE_USE_ENV_PROXY set "NODE_USE_ENV_PROXY=1"

set "SHOW_PORT=5178"
if defined PORT set "SHOW_PORT=%PORT%"
if exist "%ROOT%\.env" (
  for /f "usebackq tokens=1,2 delims==" %%a in ("%ROOT%\.env") do (
    if /i "%%a"=="PORT" set "SHOW_PORT=%%b"
  )
)

echo   请在浏览器打开：http://127.0.0.1:%SHOW_PORT%
echo   教师端：http://127.0.0.1:%SHOW_PORT%/staff.html  ·  运维台：http://127.0.0.1:%SHOW_PORT%/ops.html
echo   关闭本窗口即可停止服务。
echo.
"%NODE_BIN%" src\server.mjs
goto done

:nonode
echo   [提示] 本机尚未安装 Node.js（需要 22.5+）。
echo   直接双击根目录的 一键部署.cmd 即可自动从国内镜像下载便携版 Node.js 24 并创建桌面快捷方式！
echo   或手动下载：https://npmmirror.com/mirrors/node/latest-v24.x/
echo.
pause
exit /b 1

:oldnode
echo   [错误] 需要 Node.js 22.5 或更高版本，当前版本：%NODEVER%
echo          本项目直接使用内置 node:sqlite，零第三方依赖。
echo   中国大陆高速镜像下载：https://npmmirror.com/mirrors/node/latest-v24.x/
echo.
pause
exit /b 1

:done
echo.
pause
