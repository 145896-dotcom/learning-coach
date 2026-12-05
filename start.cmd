@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo   学习陪练（Learning Coach）· 本机一键启动
echo   ==========================================
echo   纯本地零外网依赖运行，中国大陆网络无需任何代理。
echo.

where node >nul 2>nul
if errorlevel 1 goto nonode

for /f "delims=" %%v in ('node -v') do set "NODEVER=%%v"
echo   检测到 Node %NODEVER%

node -e "var v=process.versions.node.split(String.fromCharCode(46)).map(Number);if(v[0]>22||(v[0]===22&&v[1]>=5))process.exit(0);process.exit(1)"
if errorlevel 1 goto oldnode

rem 若用户在环境中配置了 HTTP_PROXY / HTTPS_PROXY，让 Node 24 原生 fetch 自动遵循代理
if not defined NODE_USE_ENV_PROXY set "NODE_USE_ENV_PROXY=1"

echo   请在浏览器打开：http://127.0.0.1:5178
echo   教师端：http://127.0.0.1:5178/staff.html  ·  运维台：http://127.0.0.1:5178/ops.html
echo   关闭本窗口即可停止服务。
echo.
node src\server.mjs
goto done

:nonode
echo   [错误] 未检测到 Node.js（需要 22.5+，推荐 24 LTS）。
echo   中国大陆高速镜像下载：https://npmmirror.com/mirrors/node/latest-v24.x/
echo   官网下载：https://nodejs.org/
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
