#Requires -Version 5.1
<#
.SYNOPSIS
  OmniVPN HarmonyOS NEXT 一键拉核、同步 UI、编译签名与 hdc 真机装机脚本（Windows PowerShell）

.EXAMPLE
  # 仅拉取 sing-box arm64 内核 + 4 份离线智能分流规则 + 同步最新 UI
  powershell -ExecutionPolicy Bypass -File apps\harmonyos\scripts\build-and-install.ps1 -FetchCoreOnly

.EXAMPLE
  # 一键准备内核并自动编译/安装到已连接 USB 的鸿蒙真机
  powershell -ExecutionPolicy Bypass -File apps\harmonyos\scripts\build-and-install.ps1

.EXAMPLE
  # 仅将已签名 HAP 通过 hdc 安装到鸿蒙真机并启动
  powershell -ExecutionPolicy Bypass -File apps\harmonyos\scripts\build-and-install.ps1 -InstallOnly
#>
[CmdletBinding()]
param(
  [string]$SingBoxVersion = "1.14.9",
  [switch]$FetchCoreOnly,
  [switch]$SkipUiSync,
  [switch]$InstallOnly,
  [string]$HapPath = "",
  [string]$DeviceId = ""
)

$ErrorActionPreference = "Stop"

# 定位仓库与鸿蒙工程目录（所有临时目录严格保留在仓库内，不写 C 盘）
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$HmDir = Split-Path -Parent $ScriptDir
$RepoRoot = Split-Path -Parent (Split-Path -Parent $HmDir)
$TmpDir = Join-Path $RepoRoot ".tmp-harmony"
$LibsDir = Join-Path $HmDir "entry\libs\arm64-v8a"
$RulesDir = Join-Path $HmDir "entry\src\main\resources\rawfile\rules"
$BundleName = "com.omnivpn.harmonyos"

function Write-Step([string]$Msg) {
  Write-Host "`n==> $Msg" -ForegroundColor Cyan
}

function Find-Tool([string]$ExeName, [string[]]$ExtraPaths) {
  $cmd = Get-Command $ExeName -ErrorAction SilentlyContinue
  if ($cmd -and $cmd.Source) {
    return $cmd.Source
  }
  foreach ($p in $ExtraPaths) {
    if ($p -and (Test-Path $p)) {
      return (Resolve-Path $p).Path
    }
  }
  return $null
}

function Find-Hdc {
  $candidates = @(
    "E:\ohos-sdk\12\toolchains\hdc.exe",
    "E:\ohos-sdk\13\toolchains\hdc.exe",
    "E:\ohos-sdk\14\toolchains\hdc.exe",
    "E:\ohos-sdk\15\toolchains\hdc.exe"
  )
  # 扫描 E:\ohos-sdk 与常见 DevEco Studio 目录
  foreach ($root in @("E:\ohos-sdk", "E:\Huawei", "E:\Program Files\Huawei", "D:\Huawei", "C:\Program Files\Huawei")) {
    if (Test-Path $root) {
      $found = Get-ChildItem -Path $root -Filter "hdc.exe" -Recurse -ErrorAction SilentlyContinue | Select-Object -First 1
      if ($found) {
        $candidates += $found.FullName
      }
    }
  }
  return Find-Tool "hdc.exe" $candidates
}

function Download-FileWithFallback([string]$Url, [string]$OutFile) {
  Write-Host "  下载: $Url"
  $curl = Get-Command "curl.exe" -ErrorAction SilentlyContinue
  if ($curl) {
    & $curl.Source -fSL --retry 3 --connect-timeout 20 "$Url" -o "$OutFile"
    if ($LASTEXITCODE -ne 0) {
      throw "下载失败 (curl exit=$LASTEXITCODE): $Url"
    }
  } else {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest -Uri $Url -OutFile $OutFile -UseBasicParsing
  }
  if (-not (Test-Path $OutFile) -or (Get-Item $OutFile).Length -eq 0) {
    throw "下载产物为空: $OutFile"
  }
}

function Invoke-FetchCoreAndRules {
  Write-Step "1. 拉取 sing-box v$SingBoxVersion (linux-arm64) 原生内核与 4 份离线智能分流规则"
  New-Item -ItemType Directory -Force -Path $LibsDir | Out-Null
  New-Item -ItemType Directory -Force -Path $RulesDir | Out-Null

  if (Test-Path $TmpDir) {
    Remove-Item -Recurse -Force $TmpDir
  }
  New-Item -ItemType Directory -Force -Path $TmpDir | Out-Null

  try {
    $tarPath = Join-Path $TmpDir "sing-box.tar.gz"
    $sbUrl = "https://github.com/SagerNet/sing-box/releases/download/v$SingBoxVersion/sing-box-$SingBoxVersion-linux-arm64.tar.gz"
    Download-FileWithFallback $sbUrl $tarPath

    & tar.exe -xzf "$tarPath" -C "$TmpDir"
    if ($LASTEXITCODE -ne 0) {
      throw "解压 sing-box 失败 (tar exit=$LASTEXITCODE)"
    }
    $sbBin = Get-ChildItem -Path $TmpDir -Filter "sing-box" -Recurse -File | Select-Object -First 1
    if (-not $sbBin) {
      throw "解压包中未找到 sing-box 二进制文件"
    }
    $targetSo = Join-Path $LibsDir "libsingbox.so"
    Copy-Item -Path $sbBin.FullName -Destination $targetSo -Force
    $sizeMb = [Math]::Round((Get-Item $targetSo).Length / 1MB, 2)
    Write-Host "  已就绪: $targetSo ($sizeMb MB)" -ForegroundColor Green

    $ruleFiles = @(
      @{ Name = "geosite-cn.srs"; Url = "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-cn.srs" },
      @{ Name = "geoip-cn.srs"; Url = "https://raw.githubusercontent.com/SagerNet/sing-geoip/rule-set/geoip-cn.srs" },
      @{ Name = "geosite-geolocation-!cn.srs"; Url = "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-geolocation-!cn.srs" },
      @{ Name = "geosite-category-ads-all.srs"; Url = "https://raw.githubusercontent.com/SagerNet/sing-geosite/rule-set/geosite-category-ads-all.srs" }
    )
    foreach ($rf in $ruleFiles) {
      $dest = Join-Path $RulesDir $rf.Name
      Download-FileWithFallback $rf.Url $dest
    }
    Write-Host "  4 份离线规则已就绪: $RulesDir" -ForegroundColor Green
  } finally {
    if (Test-Path $TmpDir) {
      Remove-Item -Recurse -Force $TmpDir -ErrorAction SilentlyContinue
    }
  }
}

function Invoke-SyncUi {
  Write-Step "2. 编译并同步最新 OmniVPN UI 与图标至 HarmonyOS 工程"
  Push-Location $RepoRoot
  try {
    & npm.cmd run build:ui
    if ($LASTEXITCODE -ne 0) { throw "npm run build:ui 失败" }
    & npm.cmd run sync:platforms
    if ($LASTEXITCODE -ne 0) { throw "npm run sync:platforms 失败" }
    & node.exe scripts\gen-icon.mjs
    if ($LASTEXITCODE -ne 0) { throw "node scripts/gen-icon.mjs 失败" }
  } finally {
    Pop-Location
  }
}

function Has-SigningConfig {
  $bpPath = Join-Path $HmDir "build-profile.json5"
  if (-not (Test-Path $bpPath)) { return $false }
  $raw = Get-Content -Path $bpPath -Raw -Encoding UTF8
  return ($raw -match '"storeFile"\s*:' -or $raw -match '"profile"\s*:')
}

function Find-SignedHap {
  if ($HapPath -and (Test-Path $HapPath)) {
    return (Resolve-Path $HapPath).Path
  }
  $defaultHap = Join-Path $HmDir "entry\build\default\outputs\default\entry-default-signed.hap"
  if (Test-Path $defaultHap) {
    return $defaultHap
  }
  $outDir = Join-Path $HmDir "entry\build"
  if (Test-Path $outDir) {
    $found = Get-ChildItem -Path $outDir -Filter "*-signed.hap" -Recurse -File -ErrorAction SilentlyContinue |
      Sort-Object LastWriteTime -Descending | Select-Object -First 1
    if ($found) {
      return $found.FullName
    }
  }
  return $null
}

function Invoke-BuildHap {
  Write-Step "3. 编译签名 HarmonyOS HAP"
  $hvigorw = Find-Tool "hvigorw.bat" @(
    (Join-Path $HmDir "hvigorw.bat")
  )
  if (-not (Has-SigningConfig)) {
    Write-Host "未在 apps\harmonyos\build-profile.json5 中检测到华为调试签名配置（signingConfigs）。" -ForegroundColor Yellow
    Write-Host "请按以下 3 步完成一次免费调试签名（约 1 分钟）：" -ForegroundColor Yellow
    Write-Host "  1) 使用 DevEco Studio 5.0+ 打开目录：$HmDir"
    Write-Host "  2) 连接鸿蒙真机（开启开发者选项 + USB 调试），点击 File -> Project Structure -> Signing Configs -> 勾选 Automatically generate signature 登录华为账号自动生成调试证书。"
    Write-Host "  3) 在 DevEco Studio 直接点 Run 装机，或构建后执行：powershell -ExecutionPolicy Bypass -File apps\harmonyos\scripts\build-and-install.ps1 -InstallOnly"
    return $null
  }
  if (-not $hvigorw) {
    Write-Host "未在当前目录或 PATH 中找到 hvigorw.bat，请使用 DevEco Studio 打开 $HmDir 进行首次同步并构建。" -ForegroundColor Yellow
    return Find-SignedHap
  }
  Push-Location $HmDir
  try {
    & $hvigorw assembleHap --mode module -p product=default -p buildMode=debug --no-daemon
    if ($LASTEXITCODE -ne 0) {
      throw "hvigorw assembleHap 构建失败 (exit=$LASTEXITCODE)"
    }
  } finally {
    Pop-Location
  }
  return Find-SignedHap
}

function Invoke-HdcInstall([string]$ResolvedHap) {
  Write-Step "4. 使用 hdc 安装已签名 HAP 至鸿蒙真机"
  if (-not $ResolvedHap -or -not (Test-Path $ResolvedHap)) {
    Write-Host "未找到已签名的 .hap 文件。请先用 DevEco Studio 构建签名包，或通过 -HapPath 指定路径。" -ForegroundColor Yellow
    return
  }
  $hdc = Find-Hdc
  if (-not $hdc) {
    Write-Host "未找到 hdc.exe（已检查 PATH 与 E:\ohos-sdk）。请安装 HarmonyOS SDK 或将其 toolchains 加入 PATH。" -ForegroundColor Yellow
    Write-Host "已就绪 HAP：$ResolvedHap"
    return
  }
  Write-Host "  使用 hdc: $hdc"
  $targetsRaw = & $hdc list targets 2>&1
  $targets = @($targetsRaw | ForEach-Object { "$_".Trim() } | Where-Object { $_ -and $_ -ne "[Empty]" })
  if ($targets.Count -eq 0) {
    Write-Host "  未检测到在线鸿蒙设备（hdc list targets 为空）。请用数据线连接手机并授权 USB 调试后重跑 -InstallOnly。" -ForegroundColor Yellow
    Write-Host "  已就绪 HAP：$ResolvedHap"
    return
  }
  $targetId = if ($DeviceId) { $DeviceId } else { $targets[0] }
  Write-Host "  目标设备: $targetId"
  Write-Host "  正在安装: $ResolvedHap"
  & $hdc -t $targetId install -r "$ResolvedHap"
  if ($LASTEXITCODE -ne 0) {
    throw "hdc install 失败 (exit=$LASTEXITCODE)，请确认调试签名 Profile 已绑定该设备 UDID 且已开通 MANAGE_VPN ACL 权限。"
  }
  Write-Host "  安装成功！正在拉起 OmniVPN..." -ForegroundColor Green
  & $hdc -t $targetId shell aa start -a EntryAbility -b $BundleName
}

# ======================== 主流程 ========================
if (-not $InstallOnly) {
  Invoke-FetchCoreAndRules
  if (-not $SkipUiSync) {
    Invoke-SyncUi
  }
  if ($FetchCoreOnly) {
    Write-Step "完成！内核、离线分流规则与 UI 已全部就绪。"
    Write-Host "下一步：用 DevEco Studio 打开 $HmDir，配置自动签名后直接点击 Run，或运行本脚本 -InstallOnly 安装到真机。" -ForegroundColor Green
    exit 0
  }
  $hap = Invoke-BuildHap
} else {
  $hap = Find-SignedHap
}

Invoke-HdcInstall $hap
