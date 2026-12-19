# 打包桌面端 exe（唯一正确入口，请勿直接 cargo build）
# 关键点：必须带 --features custom-protocol，否则 Tauri 不会把 ../dist 前端资源嵌入 exe，
#        运行时会去连 devUrl(http://localhost:5173) → 窗口显示 "localhost 拒绝连接"。
# 用法：powershell -File scripts\build-exe.ps1
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot

# 1) 构建前端（嵌入资源来自 desktop/dist）
Push-Location "$root\desktop"
npm run build
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "frontend build failed" }
Pop-Location

# 2) 加载 MSVC 工具链并编译（custom-protocol = 嵌入资源）
& "$root\scripts\load-msvc-env.ps1"
Push-Location "$root\desktop\src-tauri"
cargo build --release --features custom-protocol
if ($LASTEXITCODE -ne 0) { Pop-Location; throw "cargo build failed" }
Pop-Location

# 3) 复制到 dist-exe 并输出哈希
New-Item -ItemType Directory -Force "$root\dist-exe" | Out-Null
Copy-Item "$env:USERPROFILE\er-cargo-target\release\english-reader.exe" "$root\dist-exe\外刊学习助手.exe" -Force
$h = Get-FileHash "$root\dist-exe\外刊学习助手.exe" -Algorithm SHA256
$i = Get-Item "$root\dist-exe\外刊学习助手.exe"
Write-Output ("OK {0} bytes  SHA256={1}" -f $i.Length, $h.Hash)
