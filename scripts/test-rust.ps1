# Reproducible Rust test runner for this machine.
# Usage (PowerShell 5.1, from anywhere):
#   & "F:\AI-workspace\英语学习插件\scripts\test-rust.ps1"
# To capture output:
#   & "F:\AI-workspace\英语学习插件\scripts\test-rust.ps1" 2>&1 | Out-File ".tmp\cargo-final.txt" -Encoding utf8
# No vcvars64.bat / reg.exe; uses the manually configured MSVC + Windows SDK paths.
. (Join-Path $PSScriptRoot 'load-msvc-env.ps1')

$root = Split-Path -Parent $PSScriptRoot
Push-Location $root
try {
  & "$env:USERPROFILE\.cargo\bin\cargo.exe" test --manifest-path "desktop\src-tauri\Cargo.toml"
  # Do not call `exit` here: it would terminate the caller's pipeline before
  # redirected output is flushed. $LASTEXITCODE is inherited by the caller.
} finally {
  Pop-Location
}
