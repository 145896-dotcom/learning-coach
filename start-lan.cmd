@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

echo.
echo   学习陪练（Learning Coach）· 局域网 / 校园网共享启动
echo   ====================================================
echo   无需任何海外服务器或内网穿透：同一 Wi-Fi / 校园网下的手机、
echo   平板和同学电脑均可直接通过下方局域网地址高速访问。
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   [错误] 未检测到 Node.js（需要 22.5+，推荐 24 LTS）。
  echo   中国大陆高速镜像下载：https://npmmirror.com/mirrors/node/latest-v24.x/
  pause
  exit /b 1
)

if not defined PORT set "PORT=5178"
set "HOST=0.0.0.0"
if not defined NODE_USE_ENV_PROXY set "NODE_USE_ENV_PROXY=1"

echo   本机访问：http://127.0.0.1:%PORT%/
node -e "const os=require('node:os');const nets=os.networkInterfaces();const port=process.env.PORT||'5178';const ips=[];for(const list of Object.values(nets)){for(const n of list||[]){if(n.family==='IPv4'&&!n.internal)ips.push(n.address);}}if(ips.length){console.log('  局域网设备（手机/平板/室友电脑）请访问：');for(const ip of ips)console.log('    -> http://'+ip+':'+port+'/');}else{console.log('  未检测到局域网 IPv4 地址，请检查网络连接。');}"
echo.
echo   提示：若手机连不上，请在 Windows 防火墙弹窗中点击「允许访问」。
echo   关闭本窗口即可停止服务。
echo.
node src\server.mjs
pause
