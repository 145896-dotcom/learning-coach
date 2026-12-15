@echo off
chcp 65001 >nul
setlocal
for %%I in ("%~dp0..\..") do set "ROOT=%%~fI"
cd /d "%ROOT%"

echo.
echo   学习陪练（Learning Coach）· 新电脑一键自动配置向导
echo   ====================================================
echo   将自动完成：
echo     1. 检测或自动下载便携版 Node.js 24（中国大陆高速镜像，免安装、无需管理员权限）
echo     2. 自动初始化 17 门课程演示题库、知识点与本地数据库
echo     3. 自动在桌面创建「学习陪练」无黑框快捷方式（可选开启开机自启动）
echo     4. 自动启动本地服务并打开浏览器
echo.

powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\scripts\bootstrap.ps1"
if errorlevel 1 (
  echo.
  echo   [提示] 配置过程遇到问题，请查看上方提示信息。
)
echo.
pause
