<#
.SYNOPSIS
    更新版本号、跑测试、打 tag 并推送，触发 GitHub Actions 自动打包 Windows/macOS/Linux/Android 安装包到 Release
.EXAMPLE
    .\scripts\release.ps1 1.0.1
#>
param(
    [Parameter(Mandatory = $true)]
    [string]$Version
)

$ErrorActionPreference = "Stop"
$NodeDir = "C:\Users\张晟歌\AppData\Local\Microsoft\WinGet\Packages\OpenJS.NodeJS.LTS_Microsoft.Winget.Source_8wekyb3d8bbwe\node-v24.19.0-win-x64"
if (Test-Path $NodeDir) { $env:Path = "$NodeDir;$env:Path" }

$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

$CleanVer = $Version.TrimStart('v')
$Tag = "v$CleanVer"

npm.cmd run build:core
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
npm.cmd run test
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

foreach ($relPkg in @("package.json", "apps\desktop\package.json")) {
    $p = Join-Path $RepoRoot $relPkg
    $obj = Get-Content $p -Raw | ConvertFrom-Json
    $obj.version = $CleanVer
    $obj | ConvertTo-Json -Depth 10 | Set-Content $p -Encoding UTF8
}

git add -A
if (git status --porcelain) {
    git commit -m "chore: release $Tag"
}
git tag -fa $Tag -m "Release $Tag"
git push origin main
git push --force origin $Tag
Write-Host "[release] 已推送标签 $Tag，GitHub Actions 正在自动打包 Windows/macOS/Linux/Android 安装包并发布 Release。" -ForegroundColor Green
