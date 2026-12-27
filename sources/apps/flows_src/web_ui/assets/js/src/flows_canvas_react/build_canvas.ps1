<#
  Hecos Flows React Canvas Auto-Builder
  Automatically checks/installs Node.js LTS (via winget), downloads npm dependencies,
  compiles dist/flows_canvas.bundle.js, and optionally syncs dist/ to flows_src.
#>
param(
    [switch]$SyncToPackageSrc
)

$ErrorActionPreference = "Stop"
$ScriptDir = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $ScriptDir

function Refresh-Path {
    $machine = [Environment]::GetEnvironmentVariable("Path", "Machine")
    $user = [Environment]::GetEnvironmentVariable("Path", "User")
    $env:Path = "$machine;$user"
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Refresh-Path
}
if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
        throw "Node.js is missing and winget is unavailable. Install Node.js LTS from https://nodejs.org/"
    }
    Write-Host "[Flows.Build] Installing OpenJS.NodeJS.LTS via winget..." -ForegroundColor Cyan
    winget install --id OpenJS.NodeJS.LTS -e --source winget --accept-package-agreements --accept-source-agreements --disable-interactivity
    if ($LASTEXITCODE -ne 0) {
        throw "winget failed to install Node.js LTS (exit $LASTEXITCODE)."
    }
    Refresh-Path
    if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
        $fallback = Join-Path $env:ProgramFiles "nodejs"
        if (Test-Path $fallback) { $env:Path = "$fallback;$env:Path" }
    }
}

Write-Host "[Flows.Build] Using node $(node -v) / npm $(npm -v)" -ForegroundColor Green

if (-not (Test-Path (Join-Path $ScriptDir "node_modules"))) {
    Write-Host "[Flows.Build] Installing npm dependencies..." -ForegroundColor Cyan
    if (Test-Path (Join-Path $ScriptDir "package-lock.json")) {
        npm ci
    } else {
        npm install
    }
    if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)." }
}

Write-Host "[Flows.Build] Compiling flows_canvas.bundle.js..." -ForegroundColor Cyan
npm run build
if ($LASTEXITCODE -ne 0) { throw "vite build failed (exit $LASTEXITCODE)." }

$DistDir = [System.IO.Path]::GetFullPath((Join-Path $ScriptDir "..\..\dist"))
Write-Host "[Flows.Build] Output ready in $DistDir" -ForegroundColor Green

if ($SyncToPackageSrc) {
    $PkgDist = "C:\Hecos-Packages\sources\apps\flows_src\web_ui\assets\js\dist"
    if (Test-Path $PkgDist) {
        Copy-Item -Path (Join-Path $DistDir "flows_canvas.*") -Destination $PkgDist -Force
        Write-Host "[Flows.Build] Synced flows_canvas.* -> $PkgDist" -ForegroundColor Green
    } else {
        Write-Warning "[Flows.Build] Package dist dir not found: $PkgDist"
    }
}
