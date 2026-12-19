# Configure the MSVC x64 linker/SDK environment in the current PowerShell process.
# Deliberately does NOT call vcvars64.bat: that invokes reg.exe, which is blocked
# in sandboxed sessions. Paths are set directly instead.
# Use `& .\scripts\load-msvc-env.ps1` (or dot-source it) before running cargo.

# Do not set $ErrorActionPreference = 'Stop' here: when dot-sourced it would
# turn cargo's normal stderr progress lines into terminating errors.

$msvc = 'C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.44.35207'
$sdk = 'F:\Windows Kits\10'
$sdkVersion = '10.0.22621.0'
if ($env:ER_MSVC_DIR) { $msvc = $env:ER_MSVC_DIR }
if ($env:ER_WINDOWS_SDK_DIR) { $sdk = $env:ER_WINDOWS_SDK_DIR }
if ($env:ER_WINDOWS_SDK_VERSION) { $sdkVersion = $env:ER_WINDOWS_SDK_VERSION }

foreach ($required in @(
  "$msvc\bin\HostX64\x64\link.exe",
  "$msvc\lib\x64",
  "$sdk\Lib\$sdkVersion\um\x64\kernel32.lib"
)) {
  if (-not (Test-Path -LiteralPath $required)) {
    throw "MSVC/SDK component not found: $required (override with ER_MSVC_DIR / ER_WINDOWS_SDK_DIR / ER_WINDOWS_SDK_VERSION)"
  }
}

$cargoBin = Join-Path $env:USERPROFILE '.cargo\bin'
$env:PATH = "$msvc\bin\HostX64\x64;$cargoBin;$env:PATH"
$env:LIB = "$msvc\lib\x64;$sdk\Lib\$sdkVersion\ucrt\x64;$sdk\Lib\$sdkVersion\um\x64"
$env:INCLUDE = "$msvc\include;$sdk\Include\$sdkVersion\ucrt;$sdk\Include\$sdkVersion\um;$sdk\Include\$sdkVersion\shared;$sdk\Include\$sdkVersion\winrt;$sdk\Include\$sdkVersion\cppwinrt"
$env:CC = 'cl.exe'

# Keep compiler artifacts on an ASCII-only path as an extra precaution.
if (-not $env:CARGO_TARGET_DIR) {
  $env:CARGO_TARGET_DIR = Join-Path $env:USERPROFILE 'er-cargo-target'
}
