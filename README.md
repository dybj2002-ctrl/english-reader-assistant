# 外刊学习助手（English Reader）

在英语外刊网页上做「生词/难句」收藏、标注与间隔复习的本地工具：**Chrome MV3 扩展**负责网页阅读与采集，**Tauri 2 桌面端**负责本机数据、复习调度、统计与 AI 代理。全部数据保存在本机，只有用户在设置页显式配置的功能才会访问外部网络（见设置页「出网清单」）。

设计与需求文档见 `docs/`：`01-PRD.md`、`02-ARCHITECTURE.md`、`03-IMPLEMENTATION-PLAN.md`、`04-INCREMENTAL-DESIGN.md`、`05-INCREMENTAL-TASKS.md`、`06-ROUND3-FIXES.md`、`USER-GUIDE.md`（使用手册）、`acceptance-report.md`、`compliance/vocab-licenses.md`。

> **直接用现成版本**：本项目也已打包 Windows 桌面端 exe 与扩展产物，见仓库 Releases；_release 目录不入库_。源码构建按下方说明。

## 目录结构

| 路径 | 说明 |
| --- | --- |
| `packages/shared` | 共享 TS 包 `@er/shared`：错误码、协议常量、类型、归一化、复习调度纯函数（与 Rust 端共用同一份 fixtures） |
| `data-packs` | 数据包源码 `src/` 与构建产物 `dist/`（等级/词表/词形/短语/规则/提示词/渠道） |
| `scripts` | 数据包构建与校验、类型生成、fixture 生成、图标生成、MSVC 环境加载脚本 |
| `extension` | Chrome MV3 扩展（WXT + React + MUI 5），构建产物在 `extension/.output/chrome-mv3` |
| `desktop` | 桌面端：React + MUI 5 + Tailwind 前端（`src/`）与 Tauri 2 / Rust 后端（`src-tauri/`） |
| `tests` | Vitest 单测与 fixtures（`scheduler-cases.json`、`normalize-cases.json`） |

## 环境要求

- Node.js 20+（当前验证于 v22）、pnpm 11
- Rust stable（当前验证于 1.100；`Cargo.lock` 已兼容 1.92+）
- **Windows 构建桌面端**还需：Visual Studio Build Tools（C++ 工作负载）与 Windows 10/11 SDK（提供 `kernel32.lib` 等链接库）、WebView2 Runtime（Win11 自带）
- Linux 构建桌面端需：`libwebkit2gtk-4.1-dev libgtk-3-dev libsoup-3.0-dev libjavascriptcoregtk-4.1-dev libssl-dev libxdo-dev libayatana-appindicator3-dev librsvg2-dev`
- macOS 需 Xcode Command Line Tools（WebKit 系统自带）

## 安装依赖

```powershell
# 仓库根（pnpm workspace：packages/*、extension、data-packs）
pnpm install
# 桌面端独立用 npm 管理（不加入 pnpm workspace，避免 pnpm 安装卡住）
npm --prefix desktop install
```

## 常用命令

```powershell
# JS/TS 单测（vitest：归一化/review 调度/错误码/词典标注入库/离线同步/偏好持久化等，111 用例）
# 临时目录与 Vite 缓存固定到 .tmp/，且关闭文件并行，避免沙箱/Windows 下的 SSR 缓存写入竞争
pnpm test

# 构建共享包 / 数据包（数据包会同步到 extension/public/packs 与 desktop/src-tauri/packs）
pnpm build
pnpm build:packs       # 逐文件覆盖 dist 与同步目录，不做递归删除（兼容受限沙箱）

# 扩展：开发（热重载）与构建
pnpm dev:extension
pnpm build:extension   # 产物：extension/.output/chrome-mv3
# 构建脚本先让 WXT 输出到 .tmp/wxt-build/<id>（全新目录，无需递归清理），
# 再逐文件复制到上面的产物目录，兼容禁止批量删除的沙箱环境

# 桌面端前端：类型检查与构建
pnpm typecheck
pnpm build:desktop     # 产物：desktop/dist

# 桌面端完整运行（需要本机可用的 Rust 链接环境）
pnpm dev:desktop       # 等价于在 desktop/ 下执行 npx tauri dev
# 或
cd desktop
npx tauri dev
npx tauri build
```

> **Windows 打 exe 请用 `scripts/build-exe.ps1`（不要用裸 `cargo build`）**：该脚本依次构建前端、`cargo build --release --features custom-protocol`、复制产物到 `dist-exe/`。`custom-protocol` 是 Tauri 约定的 feature，**缺了它 exe 不会内嵌前端资源，启动后窗口去连 devUrl 显示"localhost 拒绝连接"**。
>
> ```powershell
> powershell -ExecutionPolicy Bypass -File scripts\build-exe.ps1
> ```

## 加载扩展并配对

1. 启动桌面端（`pnpm dev:desktop`）。桌面端会在 `127.0.0.1:47100–47109` 中挑选一个空闲端口启动本机 HTTP API，并写入 `<数据目录>/api-port.txt`。
2. Chrome 打开 `chrome://extensions` → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择 `extension/.output/chrome-mv3`。
3. 桌面端「设置 → 扩展配对」点击生成 6 位配对码（5 分钟有效、一次性、连续输错 5 次冷却 10 分钟）。
4. 扩展弹窗/侧边栏输入配对码完成配对；令牌只保存在扩展本地，桌面端只存 `sha256(token)`。可随时在桌面端「已配对设备」中撤销。
5. 打开外刊文章即可按当前等级/密度标注；划词或选句可收藏到生词本/难句本，离线时进入扩展 outbox 队列，恢复后自动同步。

## 数据与端口

- 数据目录：默认 `%APPDATA%\EnglishReader`（macOS `~/Library/Application Support/EnglishReader`，Linux `~/.local/share/EnglishReader`），可用环境变量 `ER_DATA_DIR` 覆盖；包含 `english-reader.sqlite`、`logs/desktop.log`、`backups/`、`api-port.txt`。
- 本机 API：仅监听 `127.0.0.1`，校验 `Origin`（仅允许 `chrome-extension://` / `moz-extension://`）、`Host` 回环、`x-er-client: ext/<版本>`，业务接口需 `Authorization: Bearer <token>`。
- AI 能力（仅 OpenAI 兼容 `/chat/completions`）：在设置页配置 Base URL、模型与 API Key（Key 只存系统凭据库，不写数据库）；提供 AI 词义补全、难句结构拆解与兜底翻译，受每日请求上限约束，缓存命中不计数。

## 测试

```powershell
pnpm test                                              # JS/TS：111 用例
```

Rust 测试在 **PowerShell** 中运行（不要直接在 Git Bash 里跑 cargo：`/usr/bin/link` 是 GNU coreutils 的硬链接命令，会抢占 MSVC `link.exe`，导致 `link: extra operand`）。推荐一键脚本：

```powershell
# 从任意目录执行；脚本自行切换到仓库根目录并返回 cargo 的退出码
& ".\scripts\test-rust.ps1"                       # 在仓库根目录执行
# 需要落盘输出时：
& ".\scripts\test-rust.ps1" 2>&1 | Out-File ".tmp\cargo-final.txt" -Encoding utf8
```

`scripts/load-msvc-env.ps1` 直接设置 MSVC 与 Windows SDK 的 `PATH`/`LIB`/`INCLUDE`/`CC`，**不调用 `vcvars64.bat`**（该 bat 会启动 `reg.exe`，在受限会话中被安全策略拦截），并把 `CARGO_TARGET_DIR` 设为 `%USERPROFILE%\er-cargo-target`（纯 ASCII 路径）。本机前提：

- MSVC：`C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.44.35207`
- Windows SDK：`F:\Windows Kits\10`，版本 `10.0.22621.0`（`um/x64/kernel32.lib` 必须存在）
- 其他机器可用 `ER_MSVC_DIR` / `ER_WINDOWS_SDK_DIR` / `ER_WINDOWS_SDK_VERSION` 覆盖这三个路径。
- Windows 打包用的 `desktop/src-tauri/icons/icon.ico` 由 `node scripts/gen-icon.mjs` 生成；缺失会导致 `tauri-build` 报 `icons/icon.ico not found`。

Rust 测试直接读取 `tests/fixtures/scheduler-cases.json`、`tests/fixtures/normalize-cases.json` 与 `data-packs/src/rules/*.json`，确保 TS 与 Rust 两端调度、归一化行为逐条一致；`tests/smoke.rs` 覆盖服务层核心流程（收藏、去重、组卷、评分、快照、统计、备份、mutation 幂等/撤销、设置白名单）与 HTTP API（健康检查、鉴权、版本门禁、Origin 校验、配对/撤销、快照、批量 mutation、AI 状态与未配置降级）。

## 已知事项

- 样例词表/词根等数据中标注 `TODO-SOURCE` 的条目为占位数据，正式发布前需按 `docs/compliance/vocab-licenses.md` 补全许可来源。
- 扩展目前使用 MUI 5 样式体系，未启用 Tailwind。
- `desktop/src-tauri/packs/`、`extension/public/packs/` 为生成产物（已写入 `.gitignore`），克隆后需先执行 `pnpm build:packs` 再构建扩展或 Rust 后端。