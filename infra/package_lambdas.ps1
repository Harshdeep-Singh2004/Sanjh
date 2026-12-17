# Packages the backend/ folder into infra/sanjh-backend.zip for AWS Lambda upload.
$ErrorActionPreference = "Stop"
$ProgressPreference = "SilentlyContinue"
$RepoRoot = Split-Path -Parent $PSScriptRoot
$ZipPath = Join-Path $PSScriptRoot "sanjh-backend.zip"

if (Test-Path $ZipPath) {
    Remove-Item $ZipPath -Force
}

$TempDir = Join-Path $env:TEMP "sanjh-lambda-build"
if (Test-Path $TempDir) {
    Remove-Item $TempDir -Recurse -Force
}
New-Item -ItemType Directory -Path (Join-Path $TempDir "backend") | Out-Null

Copy-Item -Path (Join-Path $RepoRoot "backend\*") -Destination (Join-Path $TempDir "backend") -Recurse -Force
Get-ChildItem -Path $TempDir -Recurse -Directory -Filter "__pycache__" | Remove-Item -Recurse -Force

Compress-Archive -Path (Join-Path $TempDir "backend") -DestinationPath $ZipPath
Remove-Item $TempDir -Recurse -Force

Write-Host "Created Lambda package: $ZipPath"
