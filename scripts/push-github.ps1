<#
.SYNOPSIS
    运行测试并推送当前变更到 GitHub main 分支
.EXAMPLE
    .\scripts\push-github.ps1 "fix: handle reality shortId"
#>
param(
    [string]$Message = ""
)

$ErrorActionPreference = "Stop"
$NodeDir = "C:\Users\张晟歌\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.19.0-win-x64"
if (Test-Path $NodeDir) {
    $env:Path = "$NodeDir;$env:Path"
}

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

$status = git status --porcelain
if (-not $status) {
    Write-Host "[push] 无本地变更，仅同步远端..." -ForegroundColor Yellow
    git push origin main
    exit $LASTEXITCODE
}

npm.cmd run test
if ($LASTEXITCODE -ne 0) {
    Write-Error "测试未通过，已停止推送。"
    exit $LASTEXITCODE
}

if ([string]::IsNullOrWhiteSpace($Message)) {
    $ts = Get-Date -Format "yyyy-MM-dd HH:mm"
    $Message = "chore: sync changes ($ts)"
}

git add -A
git commit -m $Message
git push origin main
Write-Host "[push] 已推送到 origin/main。" -ForegroundColor Green
