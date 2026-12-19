# 验收报告（M5 / T42）

> 生成时间：2026-12-17。证据口径：**只记录本机真实执行过的命令**；未能执行的项明确标注「待环境验证 / 阻塞」，不把静态分析包装成实测通过。
> 工作目录：`F:/AI-workspace/英语学习插件`。Windows / Git Bash / PowerShell 5.1，Node v22.23.4，pnpm 11.1.2，rustc 1.92.0。

## 1. 命令真实结果

| 命令 | 退出码 | 真实结果 |
| --- | --- | --- |
| `pnpm test` | 0 | 7 个测试文件 / **79 用例全部通过**（review 40、errors 7、normalize 4、contract 17、annotate-golden 6、qa-boundary 4、qa-density-repro 1）；无 unhandled error |
| `pnpm check:packs` | 0 | `levels/vocab/lexicon/rules/channels/prompts 全部通过门禁` |
| `pnpm build:packs` | 0 | `42 files, packVersion=2026.1, contentHash=f947a9265130…`；dist/extension/desktop 三处各 43 文件 |
| `pnpm build:extension` | 0 | WXT 构建成功，`extension/.output/chrome-mv3` 产出 manifest.json 等 59 文件；连续两次成功 |
| `pnpm build:desktop` | 0 | Vite 973 modules，`desktop/dist/index.html` + assets；仅原有 chunk >500kB 警告 |
| `pnpm typecheck` | 0 | shared / extension / desktop 全部通过 |
| `node scripts/seed-fixtures.mjs` 与 `--check` | 0 | 生成并校验 30 词 / 12 句种子夹具 |
| `node scripts/smoke-sites.mjs` | 0 | **6/6 站点最小 DOM 片段 PASS**（离线，无 Playwright、无网络） |
| `node scripts/perf-check.mjs` | 0 | 输出静态代理指标（fixture 计数 + L2 密度上限），明确标注非运行时时延 |
| `node scripts/gen-icon.mjs` | 0 | 生成 `icon.ico`（ICO 内嵌 256×256 PNG，16909 bytes）+ 512 PNG + 扩展 16/32/48/128 PNG |
| `cargo test --manifest-path desktop/src-tauri/Cargo.toml`（手动 MSVC/SDK 环境变量） | **0** | 编译 300+ crate 成功；**lib 5/5 + smoke 2/2 + main 0/0 + doc 0/0 = 7 个测试全部通过**，0 failed，退出码 0。日志 `.tmp/cargo-final.txt` |
| `& scripts\test-rust.ps1` | 0 | 固化脚本复跑同一套测试通过：7/7、退出码 0（日志 `.tmp/cargo-script-run3.txt`） |
| `pnpm build`（根聚合脚本） | 未执行 | 会走原始 `wxt build` 路径，在当前沙箱仍会触发批量删除守卫；任务清单未要求 |

最终回归（同一次会话顺序执行）：`pnpm test` / `pnpm typecheck` / `pnpm check:packs` / `pnpm build:packs` / `pnpm build:extension` / `pnpm build:desktop` / `node scripts/smoke-sites.mjs` / `node scripts/perf-check.mjs` / `node scripts/seed-fixtures.mjs --check` —— **9/9 退出码 0**。

## 2. 七条 DoD 逐条验收（PRD §9.1）

| # | DoD | 结论 | 证据 / 缺口 |
| --- | --- | --- | --- |
| 1 | 三站译文 + 标注 + 划词可用 | **部分通过（待真机）** | 标注引擎与 DOM/译文/划词代码齐备；`tests/fixtures/pages/*.html` 六站点离线注入冒烟 6/6 PASS；**未启动 Chrome 做真实三站验证** |
| 2 | 今天读 → 今晚复习 → 明天复习 | **通过（双侧单测）** | `scheduler-cases.json` A1/A2/A3 断言 +1d/+2d/+4d：TS `pnpm test` 40 用例通过，Rust `review::tests::scheduler_cases_match_fixture` 通过（`cargo test` 7/7，退出码 0） |
| 3 | 难句闭环（配额 3/10，无 AI 也走通） | **部分通过（静态 + 夹具）** | `SentencesPage.tsx` 展示拆解/状态，`envelope` 夹具含 `sentence.add`；无 e2e 跑通「新学 3 条→次日复习」 |
| 4 | 未配 AI 全流程可用 | **部分通过（契约层通过）** | `ai-word-meanings-degraded.json`（ER-1011 / HTTP 200 / retryable=false）经契约测试；无真实 UI 降级录像 |
| 5 | 桌面端关闭不丢数据 | **部分通过（静态）** | SQLite WAL + outbox/幂等 `mutation_log` 代码走查通过；未做「杀进程重启」真实验证（AC-23.1/23.2 待补 e2e） |
| 6 | 零上传可验证 | **待环境验证** | `OUTBOUND_LIST` 在扩展 Options/SidePanel 与桌面设置页渲染；翻译通道仅发送待译文本片段（非学习数据）。**未做抓包证据**，不能宣称已验证 |
| 7 | 密度三档可切换并持久化（v1.2） | **部分通过（引擎真实通过；弹窗快切缺失）** | golden 测试实测 L2 light=5 / standard=8 / strong=10、hardCap=10；桌面 `SettingsPage` 与扩展 `SidePanel.tsx`/`Options.tsx` 是密度写入口；**弹窗 `Popup.tsx` 仅展示等级/密度 Chip，没有写入口，也未按 PRD §7.8 提供等级/密度快切**；未做「改档→重启扩展→仍生效」端到端 |

## 3. AC 勾选清单（关键项）

| AC | 要求 | 本次证据 | 状态 |
| --- | --- | --- | --- |
| AC-09.1 | 密度三档 × 层级上限 | `tests/fixtures/engine/density-golden.json` + `tests/annotate-golden.test.ts`：L2 5/8/10，均 ≤ hardCap | ✅ 真实通过（引擎侧） |
| AC-09.3 | 强档硬上限 `ceil(8×1.2)=10` | golden 断言 `hardCap=10`、`strong.upper=10`；文章样例 strong 输出 10 条 | ✅ 真实通过 |
| AC-09.4 | 改档→重启仍生效 | 写入 `settings` + `change_seq` 代码路径存在；无重启集成测试 | ⏳ 待真机 |
| AC-09.5 | 默认 `standard` | `packages/shared/src/constants.ts` `DEFAULT_SETTINGS['annotation.density']='standard'` | ✅ 静态核对通过 |
| AC-15.1 | 首学序列 1d→2d→4d | `scheduler-cases.json` A1/A2/A3；`review-rate.json.firstLearningSequence` = +1/+2/+4 天；Rust `scheduler_cases_match_fixture` 通过 | ✅ TS + Rust 双侧真实通过 |
| Mastered 抽查 | 30/90/180 与三分支 | `reviewRules.masteredProbeDays=[30,90,180]` 经 contract 测试；D1/D2/D3 在 scheduler fixtures，Rust 对拍通过 | ✅ TS + Rust 双侧真实通过 |
| 难句卡闭环 | 无拆解也显示降级文案并可评分 | `SentencesPage.tsx` structureStatus 分支；`ai-sentence-structure-failed.json` retryable 分支 | ⏳ 静态通过，待 e2e |
| AC-23.1/23.2 | 暂存不丢 + 幂等不重复 | `outbox.ts`/`outbox-sync.ts` 状态机 + `mutation_log` 回放夹具；无 kill/restart e2e | ⏳ 静态通过，待 e2e |
| 零上传 | 不上传正文/学习数据 | `OUTBOUND_LIST` 三处渲染、翻译仅发文本片段；无抓包 | ⏳ 待抓包 |
| 暂存队列 | 2000 上限、退避 1/2/4/8/16s | `OUTBOX_CAP=2000`、`outbox-sync.ts` 退避常量代码走查 | ✅ 静态核对通过 |

## 4. 42 任务状态（基于实际看到的代码）

状态定义：**完成** = 有对应实现且本地命令/单测可验证；**部分** = 代码存在但验证不足或与设计有偏差；**未完成** = 未见对应实现。

| ID | 任务 | 状态 | 证据 / 备注 |
| --- | --- | --- | --- |
| T01 | Monorepo 骨架 | 完成 | pnpm workspace、Vite/WXT/Tauri 脚手架齐全；`pnpm typecheck`/三个 build 通过 |
| T02 | 共享契约包 | 完成 | `packages/shared/src/*`；errors/normalize/review 共 51 用例通过 |
| T03 | 数据包 Schema/管线 | 完成 | `pnpm build:packs`/`check:packs` 均 0；schema→generated.ts 存在 |
| T04 | Spike S1 | 部分 | `docs/spikes/S1.md` 静态结论；manifest 已补 `http://127.0.0.1/*`，真机配对握手待验证 |
| T05 | Spike S2 | 部分 | `docs/spikes/S2.md` + 6 站点最小 DOM，离线 smoke 6/6；真实站点未测 |
| T06 | Spike S3 | 部分 | `docs/spikes/S3.md` 静态结论；未发起外部请求 |
| T07 | SQLite schema/迁移 | 完成 | `001_init.sql` 完整；`cargo test::db::tests::schema_migrates_all_tables` 通过 |
| T08 | Repo 层 | 部分 | `desktop/src-tauri/src/repo.rs` 实现；Rust 7 用例已跑通，专项去重/索引用例待补 |
| T09 | 调度规则 Rust | 完成 | `review.rs` 与 `scheduler-cases.json` / `queueCases` 双 fixtures 对拍通过（cargo test） |
| T10 | reviews/logs/计数 | 部分 | `services.rs` 事务写入 + `http_api_flow`/`services_core_flow` 通过；查询计划与计数专项未测 |
| T11 | Tauri 命令层 | 完成 | `commands.rs` + `desktop/src/lib/api.ts`，`pnpm typecheck` 通过 |
| T12 | 桌面端 UI 骨架 | 完成 | `App.tsx` + 5 页 + theme；`build:desktop` 通过 |
| T13 | 单词本 | 完成 | `WordsPage.tsx` + list/detail/add/update/delete 命令封装 |
| T14 | 今日学习页 | 完成 | `TodayPage.tsx` 配额/到期/连续天数/评分入口 |
| T15 | 复习会话引擎 | 部分 | `build_session`/`rate_item`/`sessions` 表存在；无断点续做 e2e |
| T16 | 单词卡评分交互 | 部分 | `TodayPage.tsx` 含四档评分按钮；未见独立 Review 页/快捷键模块 |
| T17 | 难句本与难句卡 | 部分 | `SentencesPage.tsx` 含拆解展示与评分；无独立卡面 e2e |
| T18 | 本机 HTTP API | 部分 | `api.rs` 实现 Origin/Host/版本/鉴权；未见全局 429 限流与 1MiB 上限测试 |
| T19 | 配对流程 | 部分 | `api.rs` + `pairing.ts` + 设置页；真机握手未测 |
| T20 | mutations 五类 op | 部分 | `services.rs::apply_mutation` 支持 5 类；`setting.set` undo 返回 noop（设计期望 ER-1009） |
| T21 | 增量快照 | 完成 | `snapshot-service.ts` + `api.rs`；契约夹具覆盖 |
| T22 | MV3 骨架 | 完成 | SW/消息/三态齐全；`wxt.config.ts` 已补 `http://127.0.0.1/*`，重新构建后 manifest 含该权限 |
| T23 | outbox 队列 | 完成 | `idb.ts`/`outbox.ts`/`outbox-sync.ts`，2000 上限与退避常量齐备 |
| T24 | 扩展 UI | 部分 | 密度写入口在侧边栏 `SidePanel.tsx` 与 `Options.tsx`，OUTBOUND_LIST 在 Options/SidePanel 渲染；**弹窗为轻量态，只显示等级/密度 Chip，未按 PRD §7.8 提供等级/密度快切（入口在侧边栏与页面操作栏）** |
| T25 | 注入框架 | 部分 | `bootstrap.ts`/`dom.ts`；未见站点适配器与 Playwright 冒烟 |
| T26 | 翻译通道① | 部分 | `providers.ts` google-gtx；真实端点未测 |
| T27 | 通道②/熔断 | 部分 | ms-edge-free + breaker 实现；真实端点未测 |
| T28 | 翻译缓存 | 完成 | `trans-cache.ts`，TTL/LRU/上限齐备 |
| T29 | 译文渲染 | 部分 | `ui.ts`/`styles.ts` 插入与还原；三显示模式未逐项验证 |
| T30 | 划词/划句入库 | 部分 | `selection.ts` + outbox 提交；未见独立 action-bar/ingest 模块 |
| T31 | 引擎①切分/词形/短语 | 完成 | `segment/lemma/phrase/score` 纯函数，可 node 单测 |
| T32 | 引擎②密度/候选 | 完成 | golden 实测 light5/standard8/strong10、确定性 tie-break、相邻与同词 2 次 |
| T33 | 标注渲染与释义卡 | 部分 | `annotator.ts` + `ui.ts`；行高/CLS 未量化 |
| T34 | 难句标记与面板 | 部分 | 句子打分/标记逻辑存在；面板降级文案靠代码走查 |
| T35 | 桌面端 AI 适配 | 部分 | `ai.rs` 存在且 Rust 测试已跑通；Key 仅存凭据库待真机确认 |
| T36 | AI 代理端点 | 部分 | `/v1/ai/word-meanings` + ai-client；契约夹具与 cargo test 通过，端到端未测 |
| T37 | 难句拆解链路 | 部分 | `ai.rs`/`services.rs` 持久化 structure；200 业务态夹具与 cargo test 通过 |
| T38 | 设置体系 | 完成 | `SettingsPage.tsx` 等级/密度/配额/AI/数据/出网清单；密度写回与 whitelist 常量齐备 |
| T39 | 数据维护任务 | 部分 | 仅见 `maintenance_purge_trash`；未见启动级 integrity_check / VACUUM INTO / ai_cache 90 天清理 |
| T40 | 隐私安全硬化 | 部分 | `ai.rs` 有脱敏注释与设置页清空数据；未见独立 `redact.rs` 与对抗样本单测 |
| T41 | 可观测性 | 部分 | `diagnostics.ts` + 新增 `scripts/perf-check.mjs`；输出为静态代理指标，非真实埋点 |
| T42 | 测试体系与 DoD | 部分 | 契约/golden/种子/页面/Spike/脚本/本报告齐备；JS 79 用例 + Rust 7 用例通过；密度长段落回填 bug 已修复并有 QA 复现用例；Playwright 与桌面端 e2e 尚无 |

统计：**完成 16 项、部分 26 项、未完成 0 项**。「部分」不等于失败，主要缺口是没有浏览器/外部网络/e2e，以及弹窗快切未按 PRD §7.8 实现。

## 5. Windows SDK / Rust 链接环境（已解决）

- 先前两个障碍均已解除：①Git Bash 的 GNU `/usr/bin/link` 抢占 MSVC linker → 改在 PowerShell 中显式设置 `PATH`；②Windows SDK 实际装在 **F 盘**（上轮只查 C/D 导致误判）→ 显式给出 `LIB`/`INCLUDE`。
- 本机路径：MSVC `C:\Program Files\Microsoft Visual Studio\2022\Community\VC\Tools\MSVC\14.44.35207`；SDK `F:\Windows Kits\10`，版本 `10.0.22621.0`（`um/x64/kernel32.lib` 已确认存在）。
- **不加载 `vcvars64.bat`**：该 bat 会调用 `reg.exe`，在受限会话中被安全黑名单拦截。`scripts/load-msvc-env.ps1` 直接设置 `PATH`/`LIB`/`INCLUDE`/`CC`，并保留 `CARGO_TARGET_DIR=%USERPROFILE%\er-cargo-target`（纯 ASCII 路径）。
- 可复现命令（PowerShell 5.1，任意目录）：
  ```powershell
  & "F:\AI-workspace\英语学习插件\scripts\test-rust.ps1"
  # 落盘输出
  & "F:\AI-workspace\英语学习插件\scripts\test-rust.ps1" 2>&1 | Out-File ".tmp\cargo-final.txt" -Encoding utf8
  ```
- 其他机器可用 `ER_MSVC_DIR` / `ER_WINDOWS_SDK_DIR` / `ER_WINDOWS_SDK_VERSION` 覆盖路径。
- 另修复 `tauri-build` 图标前置条件：`node scripts/gen-icon.mjs` 生成 `desktop/src-tauri/icons/icon.ico`（ICO 内嵌 256×256 PNG），`tauri.conf.json` 的 `bundle.icon` 已改为 `["icons/icon.png","icons/icon.ico"]`。

## 6. 已知问题与下一步

1. **`review.rate` 命名偏差（保留说明）**：任务书列为 mutation 第五类，实际代码走 Tauri `rate_item` 命令；夹具已按真实契约记录并断言 `review.rate` 不是 `MutationOp`。若要统一命名需改业务代码，本轮未动。
2. **`setting.set` 的 undo 偏差（保留说明）**：设计文档要求返回 `ER-1009`，实际 `undo_mutation()` 返回 `undone=noop`；已在夹具 `_meta.note` 记录。
3. **MV3 localhost 权限已修复**：`extension/wxt.config.ts` 已补 `http://127.0.0.1/*`，重新构建后的 `manifest.json` 确认含该权限；真机握手仍待验证（S1）。
4. **真实站点 / 网络 / 抓包**：三站译文+标注+划词、免费翻译通道可用性、零上传抓包证据均未实测，见 S1/S2/S3 与 §2。
5. **e2e**：按架构 §14.3 补 Playwright 冒烟子集（注入/翻译/划词/暂存启停）与桌面端 e2e，重点覆盖 AC-23.1/23.2 与 AC-09.4。
6. **性能**：`scripts/perf-check.mjs` 目前只输出静态代理指标；真实 NFR-01/02 时延需在浏览器/桌面端会话中采集后回填。
7. **Rust 编译告警**：`services.rs` 有 3 处 unused import/variable、`api.rs` 有 1 处未读字段告警；不影响测试通过，未在本次配置/脚本修复中改动业务代码。
