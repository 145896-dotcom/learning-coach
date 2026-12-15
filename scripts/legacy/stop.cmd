@echo off
chcp 65001 >nul
setlocal
for %%I in ("%~dp0..\..") do set "ROOT=%%~fI"
if "%ROOT:~-1%"=="\" set "ROOT=%ROOT:~0,-1%"
echo 正在停止当前目录下的学习陪练后台服务...
powershell -NoProfile -ExecutionPolicy Bypass -Command "$root = $env:ROOT; $procs = Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | Where-Object { $_.CommandLine -and $_.CommandLine -like '*server.mjs*' -and ($_.CommandLine -like ('*' + $root + '*') -or ($_.ExecutablePath -and $_.ExecutablePath -like ($root + '\*'))) }; if (-not $procs) { Write-Host '当前目录下没有运行中的学习陪练后台服务。' -ForegroundColor Yellow } else { foreach ($p in $procs) { Stop-Process -Id $p.ProcessId -Force -ErrorAction SilentlyContinue; Write-Host ('已停止后台服务进程 PID=' + $p.ProcessId) -ForegroundColor Green } }"
pause
