param(
  [switch]$NoLaunch,
  [switch]$AutoStart,
  [switch]$SkipAutoStartPrompt,
  [switch]$OneClickDeploy
)

if ($OneClickDeploy) {
  $SkipAutoStartPrompt = $true
}

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$RootDir = Split-Path -Parent $PSScriptRoot
$RuntimeDir = Join-Path $RootDir 'runtime'
$NodeDir = Join-Path $RuntimeDir 'node'
$PortableNode = Join-Path $NodeDir 'node.exe'

# 解除从微信/QQ/浏览器下载压缩包带来的 Mark-of-the-Web 拦截标记，避免其他电脑静默拦截脚本或便携版 Node
try {
  Get-ChildItem -Path $RootDir -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
  Get-ChildItem -Path (Join-Path $RootDir 'scripts') -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
  if (Test-Path $RuntimeDir) {
    try {
    Get-ChildItem -Path $RuntimeDir -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
  } catch { }
  }
} catch { }

function Test-NodeVersion([string]$NodeExe) {
  if (-not $NodeExe) { return $false }
  try {
    $ver = (& $NodeExe -v 2>$null).Trim()
    if ($ver -match '^v(\d+)\.(\d+)\.') {
      $major = [int]$Matches[1]
      $minor = [int]$Matches[2]
      return ($major -gt 22) -or ($major -eq 22 -and $minor -ge 5)
    }
  } catch { }
  return $false
}

function Install-PortableNode {
  $arch = if ($env:PROCESSOR_ARCHITECTURE -match 'ARM64') { 'win-arm64' } else { 'win-x64' }
  $mirrors = @(
    'https://npmmirror.com/mirrors/node/latest-v24.x',
    'https://nodejs.org/dist/latest-v24.x'
  )

  $zipName = $null
  $expectedSha = $null
  $downloadUrl = $null
  foreach ($base in $mirrors) {
    try {
      Write-Host "  正在从镜像查询 Node.js 24 便携版：$base ..." -ForegroundColor Cyan
      $resp = Invoke-WebRequest -Uri "$base/SHASUMS256.txt" -UseBasicParsing -TimeoutSec 15
      $m = [regex]::Match($resp.Content, "([0-9a-fA-F]{64})\s+(node-v24\.\d+\.\d+-$arch\.zip)")
      if ($m.Success) {
        $expectedSha = $m.Groups[1].Value.ToLower()
        $zipName = $m.Groups[2].Value
        $downloadUrl = "$base/$zipName"
        break
      }
    } catch {
      Write-Host "  镜像暂不可达，切换下一个源..." -ForegroundColor Yellow
    }
  }

  if (-not $downloadUrl) {
    throw "无法获取 Node.js 24 便携版下载地址，请检查网络连接或手动访问 https://npmmirror.com/mirrors/node/latest-v24.x/"
  }

  $tmpDir = Join-Path $env:TEMP ("lc-node-" + [guid]::NewGuid().ToString('N'))
  New-Item -ItemType Directory -Force -Path $tmpDir | Out-Null
  $zipPath = Join-Path $tmpDir $zipName
  try {
    Write-Host "  正在下载 $zipName（免安装便携版，约 30MB）..." -ForegroundColor Cyan
    Invoke-WebRequest -Uri $downloadUrl -OutFile $zipPath -UseBasicParsing -TimeoutSec 180
    $actualSha = (Get-FileHash -Path $zipPath -Algorithm SHA256).Hash.ToLower()
    if ($expectedSha -and $actualSha -ne $expectedSha) {
      throw "便携版 Node.js SHA-256 完整性校验失败（预期 $expectedSha，实际 $actualSha），已中止解压以防文件损坏或被篡改"
    }
    Write-Host "  ✓ 官方 SHA-256 完整性校验通过" -ForegroundColor Green
    Write-Host "  正在解压到项目运行目录 runtime\node ..." -ForegroundColor Cyan
    $extractDir = Join-Path $tmpDir 'extracted'
    Expand-Archive -Path $zipPath -DestinationPath $extractDir -Force
    $inner = Get-ChildItem -Path $extractDir -Directory | Select-Object -First 1
    if (-not $inner) { throw "解压后的 Node.js 目录结构异常" }
    if (Test-Path $NodeDir) { Remove-Item -Recurse -Force $NodeDir }
    New-Item -ItemType Directory -Force -Path $RuntimeDir | Out-Null
    Move-Item -Path $inner.FullName -Destination $NodeDir
  } finally {
    Remove-Item -Recurse -Force $tmpDir -ErrorAction SilentlyContinue
  }

  if (-not (Test-Path $PortableNode)) {
    throw "便携版 Node.js 安装未完成，未找到 $PortableNode"
  }
  try {
    Get-ChildItem -Path $RuntimeDir -Recurse -File -ErrorAction SilentlyContinue | Unblock-File -ErrorAction SilentlyContinue
  } catch { }
  Write-Host "  便携版 Node.js 安装完成：$(& $PortableNode -v)" -ForegroundColor Green
  return $PortableNode
}

Write-Host ""
Write-Host "[1/4] 检测 Node.js 运行环境..." -ForegroundColor Cyan
$NodeExe = $null
if ((Test-Path $PortableNode) -and (Test-NodeVersion $PortableNode)) {
  $NodeExe = $PortableNode
  Write-Host "  已找到项目便携版 Node.js：$(& $NodeExe -v)" -ForegroundColor Green
} else {
  $sysCmd = Get-Command node -ErrorAction SilentlyContinue
  if ($sysCmd -and (Test-NodeVersion $sysCmd.Source)) {
    $NodeExe = $sysCmd.Source
    Write-Host "  已找到本机 Node.js：$(& $NodeExe -v)（$NodeExe）" -ForegroundColor Green
  } else {
    Write-Host "  未检测到 Node.js 22.5+，正在自动配置便携版 Node.js 24（无需管理员权限）..." -ForegroundColor Yellow
    $NodeExe = Install-PortableNode
  }
}

Write-Host ""
Write-Host "[2/4] 初始化本地数据库与 17 门课程完整题库..." -ForegroundColor Cyan
$DbPath = Join-Path $RootDir 'data\learning-coach.db'
$PrebuiltDb = Join-Path $RootDir 'data\prebuilt-full-bank.db'
$CredFile = Join-Path $RootDir 'data\demo-credentials.txt'
Push-Location $RootDir
try {
  if (-not (Test-Path $DbPath)) {
    if (Test-Path $PrebuiltDb) {
      Copy-Item -Path $PrebuiltDb -Destination $DbPath -Force
      if (-not (Test-Path $CredFile)) {
        @(
          '# 学习陪练 · 演示后台账号口令（纯净满题库版，不含个人记录）',
          'admin                 Admin@2026',
          'teacher.english       Teacher@2026',
          'teacher.programming   Teacher@2026',
          'assistant             Assistant@2026'
        ) | Set-Content -Path $CredFile -Encoding UTF8
      }
      Write-Host "  已从内置纯净满题库母版完成初始化（17 门课完整题库 + 36 本教材，零个人记录）。" -ForegroundColor Green
    } else {
      & $NodeExe "src\scripts\seed.mjs"
      if ($LASTEXITCODE -ne 0) { throw "初始化题库失败" }
      & $NodeExe "src\scripts\seed-kcs.mjs"
      if ($LASTEXITCODE -ne 0) { throw "初始化知识点失败" }
      Write-Host "  数据库与知识点初始化完成。" -ForegroundColor Green
    }
  } else {
    Write-Host "  检测到已有数据库 data\learning-coach.db，保留现有学习记录。" -ForegroundColor Green
  }
} finally {
  Pop-Location
}

Write-Host ""
Write-Host "[3/4] 在桌面创建「学习陪练」无黑框快捷方式..." -ForegroundColor Cyan
$Wsh = New-Object -ComObject WScript.Shell
$DesktopDir = [Environment]::GetFolderPath('Desktop')
$LaunchVbs = Join-Path $RootDir 'scripts\launch-app.vbs'
$DesktopLnk = Join-Path $DesktopDir '学习陪练.lnk'
$CustomIco = Join-Path $RootDir 'public\app-icon.ico'
$IconLoc = if (Test-Path $CustomIco) { "$CustomIco,0" } else { "$env:SystemRoot\System32\shell32.dll,220" }

$Shortcut = $Wsh.CreateShortcut($DesktopLnk)
$Shortcut.TargetPath = 'wscript.exe'
$Shortcut.Arguments = "`"$LaunchVbs`""
$Shortcut.WorkingDirectory = $RootDir
$Shortcut.Description = '学习陪练 · 多学科 AI 导师工作台（免黑框一键启动）'
$Shortcut.IconLocation = $IconLoc
$Shortcut.Save()
Write-Host "  已创建桌面快捷方式（含专属高清图标）：$DesktopLnk" -ForegroundColor Green

try {
  Add-Type -Namespace Win32 -Name ShellNotify -MemberDefinition '[System.Runtime.InteropServices.DllImport("shell32.dll")] public static extern void SHChangeNotify(int wEventId, int uFlags, System.IntPtr dwItem1, System.IntPtr dwItem2);' -ErrorAction SilentlyContinue
  [Win32.ShellNotify]::SHChangeNotify(0x08000000, 0x0000, [IntPtr]::Zero, [IntPtr]::Zero)
} catch { }

$wantAutoStart = $AutoStart.IsPresent
if (-not $wantAutoStart -and -not $SkipAutoStartPrompt) {
  $ans = Read-Host "  是否同时设置「开机自动在后台启动服务」？输入 Y 开启，直接回车跳过"
  if ($ans -match '^[Yy]$') { $wantAutoStart = $true }
}

if ($wantAutoStart) {
  $StartupDir = [Environment]::GetFolderPath('Startup')
  $HiddenVbs = Join-Path $RootDir 'scripts\start-hidden.vbs'
  $StartupLnk = Join-Path $StartupDir 'LearningCoach-Server.lnk'
  $AutoShortcut = $Wsh.CreateShortcut($StartupLnk)
  $AutoShortcut.TargetPath = 'wscript.exe'
  $AutoShortcut.Arguments = "`"$HiddenVbs`""
  $AutoShortcut.WorkingDirectory = $RootDir
  $AutoShortcut.Description = '学习陪练后台服务开机自启动'
  $AutoShortcut.IconLocation = $IconLoc
  $AutoShortcut.Save()
  Write-Host "  已开启开机后台自启动：$StartupLnk" -ForegroundColor Green
}

$DisplayPort = '5178'
$EnvFile = Join-Path $RootDir '.env'
if (Test-Path $EnvFile) {
  foreach ($ln in (Get-Content -Path $EnvFile -ErrorAction SilentlyContinue)) {
    if ($ln -match '^\s*PORT\s*=\s*(\d+)\s*$') { $DisplayPort = $Matches[1]; break }
  }
}

$FinalPort = $DisplayPort
if (-not $NoLaunch) {
  Write-Host ""
  Write-Host "  正在启动本地服务并检测连通性..." -ForegroundColor Cyan
  $DataDir = Join-Path $RootDir 'data'
  if (-not (Test-Path $DataDir)) { New-Item -ItemType Directory -Force -Path $DataDir | Out-Null }
  $OutLog = Join-Path $DataDir 'server.log'
  $ErrLog = Join-Path $DataDir 'server.err.log'
  $RuntimePortFile = Join-Path $DataDir 'runtime-port.txt'

  function Test-Healthz([string]$CheckPort) {
    try {
      $req = [System.Net.HttpWebRequest]::Create("http://127.0.0.1:$CheckPort/healthz")
      $req.Method = 'GET'
      $req.Timeout = 1500
      $req.Proxy = New-Object System.Net.WebProxy
      $resp = $req.GetResponse()
      try {
        $reader = [System.IO.StreamReader]::new($resp.GetResponseStream(), [System.Text.Encoding]::UTF8)
        try {
          $body = $reader.ReadToEnd()
          return ([int]$resp.StatusCode -eq 200 -and $body.Contains('"publicDemo"'))
        } finally {
          $reader.Dispose()
        }
      } finally {
        $resp.Close()
      }
    } catch {
      return $false
    }
  }

  $LivePort = $DisplayPort
  if (Test-Path $RuntimePortFile) {
    $savedP = (Get-Content -Path $RuntimePortFile -ErrorAction SilentlyContinue | Select-Object -First 1)
    if ($savedP -and ($savedP.Trim() -match '^\d+$') -and (Test-Healthz $savedP.Trim())) {
      $LivePort = $savedP.Trim()
    }
  }

  $ready = Test-Healthz $LivePort
  if (-not $ready) {
    Remove-Item -Path $RuntimePortFile -Force -ErrorAction SilentlyContinue
    $prevHost = $env:HOST
    $prevProxy = $env:NODE_USE_ENV_PROXY
    try {
      $env:NODE_USE_ENV_PROXY = '1'
      if ($OneClickDeploy) { $env:HOST = '0.0.0.0' } else { $env:HOST = '127.0.0.1' }
      $proc = Start-Process -FilePath $NodeExe -ArgumentList @('src\server.mjs') -WorkingDirectory $RootDir -WindowStyle Hidden -RedirectStandardOutput $OutLog -RedirectStandardError $ErrLog -PassThru
    } finally {
      $env:HOST = $prevHost
      $env:NODE_USE_ENV_PROXY = $prevProxy
    }

    for ($i = 0; $i -lt 50; $i++) {
      Start-Sleep -Milliseconds 300
      if (Test-Path $RuntimePortFile) {
        $rp = (Get-Content -Path $RuntimePortFile -ErrorAction SilentlyContinue | Select-Object -First 1)
        if ($rp -and ($rp.Trim() -match '^\d+$')) { $LivePort = $rp.Trim() }
      }
      if (Test-Healthz $LivePort) {
        $ready = $true
        break
      }
      if ($proc.HasExited) { break }
    }
  }

  if (-not $ready) {
    Write-Host ""
    Write-Host "  [错误] 本地服务未能成功启动，请查看下方错误日志（data\server.err.log）：" -ForegroundColor Red
    if (Test-Path $ErrLog) {
      Get-Content -Path $ErrLog -Tail 25 -ErrorAction SilentlyContinue | ForEach-Object { Write-Host "    $_" -ForegroundColor Yellow }
    }
    throw "本地服务未能在端口 $LivePort 响应 /healthz，已中止打开浏览器。"
  }

  $FinalPort = $LivePort
}

# 若当前以管理员权限运行，顺手为专用网络放行本机端口，减少手机局域网扫码被拦截的概率
try {
  $isAdmin = ([Security.Principal.WindowsPrincipal][Security.Principal.WindowsIdentity]::GetCurrent()).IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)
  if ($isAdmin) {
    $ruleName = "LearningCoach-$FinalPort"
    $exists = netsh advfirewall firewall show rule name="$ruleName" 2>$null
    if ($LASTEXITCODE -ne 0) {
      netsh advfirewall firewall add rule name="$ruleName" dir=in action=allow protocol=TCP localport=$FinalPort profile=private >$null 2>&1
      Write-Host "  已自动为专用网络添加防火墙入站放行规则（端口 $FinalPort）。" -ForegroundColor Green
    }
  }
} catch { }

Write-Host ""
Write-Host "[4/4] 一键部署全部完成！" -ForegroundColor Green
Write-Host "  本机学生端：http://127.0.0.1:$FinalPort/"
Write-Host "  本机教师端：http://127.0.0.1:$FinalPort/staff.html（演示口令见 data\demo-credentials.txt）"
Write-Host "  本机运维台：http://127.0.0.1:$FinalPort/ops.html"
try {
  $lanIps = & $NodeExe -e "const os=require('node:os');const out=[];for(const l of Object.values(os.networkInterfaces())){for(const n of l||[]){if(n.family==='IPv4'&&!n.internal)out.push(n.address);}}console.log([...new Set(out)].join('\n'));" 2>$null
  foreach ($ip in ($lanIps -split "`r?`n")) {
    if ($ip.Trim()) {
      Write-Host "  校园网/Wi-Fi 扫码共享：http://$($ip.Trim()):$FinalPort/" -ForegroundColor Cyan
    }
  }
} catch { }
Write-Host "  以后直接双击桌面「学习陪练」图标即可打开！"

if (-not $NoLaunch) {
  $TargetUrl = if ($OneClickDeploy) { "http://127.0.0.1:$FinalPort/?deploy=1" } else { "http://127.0.0.1:$FinalPort/" }
  Write-Host "  ✓ 服务已就绪（http://127.0.0.1:$FinalPort/），正在打开浏览器..." -ForegroundColor Green
  Start-Process $TargetUrl
  if ($OneClickDeploy) {
    Start-Sleep -Seconds 2
  }
}
