# One-click launcher for the English Reader desktop app.
# Loads the MSVC/Windows SDK environment in this PowerShell process, then starts Tauri dev.
# Usage (PowerShell):  .\scripts\start-desktop.ps1

$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root

# Load MSVC + Windows SDK env without vcvars64.bat (reg.exe is blocked in sandboxed sessions).
. (Join-Path $PSScriptRoot 'load-msvc-env.ps1')

Write-Host "[English Reader] Launching desktop app (first run compiles Rust deps, may take a few minutes)..."
pnpm dev:desktop
exit $LASTEXITCODE
