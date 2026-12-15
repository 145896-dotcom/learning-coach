@echo off
chcp 65001 >nul
setlocal
for %%I in ("%~dp0..\..") do set "ROOT=%%~fI"
cd /d "%ROOT%"

echo.
echo   学习陪练（Learning Coach）· 局域网 / 校园网共享启动
echo   ====================================================
echo   无需任何海外服务器或内网穿透：同一 Wi-Fi / 校园网下的手机、
echo   平板和同学电脑均可直接通过下方局域网地址高速访问。
echo.

set "NODE_BIN="
if exist "%ROOT%\runtime\node\node.exe" set "NODE_BIN=%ROOT%\runtime\node\node.exe"
if not defined NODE_BIN (
  where node >nul 2>nul
  if not errorlevel 1 set "NODE_BIN=node"
)
if not defined NODE_BIN (
  echo   [提示] 未检测到 Node.js（需要 22.5+）。
  echo   请先双击根目录的 一键部署.cmd 自动配置便携版运行环境！
  pause
  exit /b 1
)

if not defined PORT set "PORT=5178"
set "HOST=0.0.0.0"
if not defined NODE_USE_ENV_PROXY set "NODE_USE_ENV_PROXY=1"

echo   本机访问：http://127.0.0.1:%PORT%/
"%NODE_BIN%" -e "const os=require('node:os');const nets=os.networkInterfaces();const port=process.env.PORT||'5178';const ips=[];for(const list of Object.values(nets)){for(const n of list||[]){if(n.family==='IPv4'&&!n.internal)ips.push(n.address);}}if(ips.length){console.log('  局域网设备（手机/平板/室友电脑）请访问：');for(const ip of ips)console.log('    -> http://'+ip+':'+port+'/');}else{console.log('  未检测到局域网 IPv4 地址，请检查网络连接。');}"
echo.
echo   提示：若手机连不上，请在 Windows 防火墙弹窗中点击「允许访问」。
echo   关闭本窗口即可停止服务。
echo.
"%NODE_BIN%" src\server.mjs
pause
