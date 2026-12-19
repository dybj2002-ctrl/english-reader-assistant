# 外刊学习助手 · 任务拆解与实施计划

## 0. 文档信息

| 项目 | 内容 |
| --- | --- |
| 文档名称 | 外刊学习助手（暂名）任务拆解与实施计划 |
| 文档编号 | 03-IMPLEMENTATION-PLAN |
| 版本 | v1.1（对齐 PRD v1.2：密度三档归 P0、调度首学阶梯与 mastered 抽查、AI 业务态语义、扩展 IDB 边界、顽固阈值不做 UI） |
| 编写 | 架构师 高见远（Bob） |
| 日期 | 2026-12-17 |
| 上游输入 | `docs/01-PRD.md` **v1.2**、`docs/02-ARCHITECTURE.md` **v1.1** |
| 任务总数 | **42**（T01–T42），含 3 个 Spike |
| 本轮状态 | **仅产出计划，不执行任何任务**（不初始化工程、不装依赖、不写实现代码） |

---

## 1. 里程碑与 P0 边界

### 1.1 里程碑划分

| 里程碑 | 范围 | 任务 | 交付判据（可验证） |
| --- | --- | --- | --- |
| **M0 骨架与前置验证** | monorepo、契约包、数据包管线 + 3 个技术 Spike | T01–T06 | ① `pnpm -r build` 与 `cargo check` 通过；② 数据包可生成且校验通过；③ 3 个 Spike 结论明确，所有"未通过"项都有替代方案 |
| **M1 垂直切片（桌面端最小闭环）** | SQLite → 单词本 → 今日 → 复习卡 → 评分更新间隔 | T07–T17 | **手动新增 1 条词 → SQLite 落库 → 今日页出现新学 1 → 卡片评分"认识"→ 间隔=1 天（次日）→ 再评"认识"→ 2 天 → 再评 → 4 天 → 关应用重开进度还在**；难句同理走完"新学→评分→间隔"；**`mastered` 词次日不进队列、抽查日（默认 30 天）出现、抽查 again 降回 `review`** |
| **M2 连接与同步** | 本机 API、配对、幂等写入、增量快照、扩展骨架与 outbox | T18–T24 | ① 扩展配对成功并显示绿灯；② 停桌面端入 10 条 → 起桌面端 10s 内全部入账、无重复（AC-23.1）；③ 杀进程重试不重复（AC-23.2） |
| **M3 阅读体验** | 注入框架、翻译通道/缓存/降级、译文渲染、划词划句入库 | T25–T30 | ① 3 类页面"翻译全文"首段 ≤3s、无横向滚动条、可一键还原（AC-03.1/03.2）；② 划词 `+` 后桌面端 1s 内出现词条（AC-01.1）；③ 未连桌面端时入队不丢（AC-01.6） |
| **M4 标注与 AI** | 标注引擎、渲染与交互、难句识别、AI 适配层与代理 | T31–T37 | ① L2 下 1200 词文章单段生词 ≤8（AC-04.1/04.2）；② `<code>`/`input` 内 0 标注（AC-04.4）；③ 无 AI 时有可读降级（AC-04.6、AC-05.3）；④ 难句拆解缓存命中（AC-05.4） |
| **M5 硬化与验收** | 设置体系、维护任务、隐私安全、可观测、测试体系、DoD 验证 | T38–T42 | PRD §9.1 的 **7 条** DoD 全部通过（含 v1.2 新增"密度三档可切换并持久化"）；NFR-01/02 基准达标；`grep` 证据（无 Key）与抓包证据（零上传）齐备 |

### 1.2 P0 边界（明确不做，避免范围膨胀）

**本轮（P0 / MVP v0.1）包含**：FR-01、FR-02、FR-03、FR-04、FR-05、FR-06、FR-07（简化）、FR-08、**FR-09（密度三档 light/standard/strong，默认 standard；可写可持久化；下一篇文章生效 + 当前页"按新设置重新标注"；outbox `setting.set` 回写）**、FR-10、FR-11（增删改查/搜索/基础筛选）、FR-12、FR-15（含 `mastered` 低频抽查）、FR-16、FR-17（**基础卡**）、FR-18（词句分别计）、FR-19（简化，阈值不做 UI）、FR-20（等级切换 + 默认 L2，**不含自测**）、FR-21、FR-23、FR-24、FR-26（撤销；回收站表结构与清理任务先落地）。

**明确排除（留给 P1/P2，只保留扩展点）**：
定级自测与升降级建议提示（FR-20.3/4.4）、**标注独立开关与更细粒度密度**（总开关/标注难句/标注已入库词/标注顽固词/短语优先、按词性/词频段/按站点设密度——P1；MVP 的"临时不看"由 popup「标注本页/关闭标注」单页开关承担）、难句卡进阶交互（逐块显示/挖空/听句）、标签与批量操作（FR-13 完整）、导入导出（FR-14，表结构 `backup_runs` 与目录拷贝已够用）、统计图表（FR-25）、快捷键与外观（FR-22）、TTS、自动备份（P2）、自定义翻译通道（P1）、白名单站点模式（P1）、在线词典释义（P1）、PDF/字幕/multi-language UI。

> 判据：任何"顺手加一下"的需求，先判断是否在 PRD §9.1 表内；不在则登记到 P1/P2 池，不进入本轮任务。

### 1.3 垂直切片路线（先做能跑通的最短闭环）

```
T01 → T07 → T08 → T09 → T10 → T11 → T15 → T16      ← M1 关键路径（桌面端自闭环）
             ↘ T12 → T13 → T14 → T17              ← 并行 UI 线
T18 → T19 → T22 → T23 → T25 → T29 → T30            ← 打通"扩展读取 + 写入 + 翻译"
T26/T27/T28 → T31 → T32 → T33 → T34                ← 标注体验
T35 → T36 → T37                                    ← AI（无 AI 不阻塞前序）
T38–T42                                            ← 硬化与验收
```

**为什么先做 M1 而不是先做扩展**：M1 是整条链路的"数据底座 + 复习语义"。它一旦跑通，M2 之后扩展提交的每条数据立刻可被验证；反之若先做扩展，所有写入只能堆在 outbox 里无法判定正确性。

---

## 2. 共享约定（全任务必须遵守）

### 2.1 命名

| 范围 | 约定 |
| --- | --- |
| DB 表 | `snake_case` 复数（`words`、`review_logs`） |
| DB 索引/触发器 | `ix_*`（普通）、`ux_*`（唯一）、`trg_*` |
| 迁移文件 | `migrations/000N_<snake>.sql`，严格递增、只前向 |
| Rust 模块/文件 | `snake_case`；命令函数 `snake_case` |
| Tauri 命令（对前端暴露） | `snake_case`（`review_rate_item`），前端 `invoke.ts` 包装为 `camelCase`（`rateItem`） |
| TS 文件/变量 | 文件 `kebab-case`；导出类型 `PascalCase`；函数/变量 `camelCase` |
| HTTP 路径 | `/v1/<资源复数>`，资源 `kebab-case`（`/v1/ai/word-meanings`） |
| JSON 字段 | `camelCase`（与 TS 类型一致，Rust 用 `#[serde(rename_all = "camelCase")]`） |
| 消息类型（扩展内） | `domain.action`（`snapshot.get`、`ingest.word`、`outbox.retry`） |
| 错误码 | `ER-xxxx`（见 §2.2） |
| 数据包文件 | `kebab-case.json`（`known-L2.json`、`sentence-weights.json`） |

### 2.2 类型与错误码（唯一来源：`packages/shared/src/errors.ts`）

```ts
export const ER = {
  OK: 'ER-0000',
  UNAUTHORIZED: 'ER-1001',
  PAIR_CODE_INVALID: 'ER-1002',
  PAIR_CODE_EXPIRED: 'ER-1003',
  VERSION_UNSUPPORTED: 'ER-1004',
  ORIGIN_NOT_ALLOWED: 'ER-1005',
  PAYLOAD_TOO_LARGE: 'ER-1006',
  VALIDATION_FAILED: 'ER-1007',
  NOT_FOUND: 'ER-1008',
  CONFLICT: 'ER-1009',
  RATE_LIMITED: 'ER-1010',
  AI_NOT_CONFIGURED: 'ER-1011',
  AI_QUOTA_EXCEEDED: 'ER-1012',
  AI_UPSTREAM_ERROR: 'ER-1013',
  AI_TIMEOUT: 'ER-1014',
  INTERNAL: 'ER-1015',
} as const;
```

规则：
- 错误码**只**在 `shared/errors.ts` 定义；Rust 侧 `error.rs` 用同名常量字符串（`pub const ER_UNAUTHORIZED: &str = "ER-1001";`），由契约测试保证两侧一致。
- 每个错误码在 `errors.ts` 里配一个 `userMessage`（面向用户的中文文案，用于扩展/桌面端提示，**不得**直接展示 `message` 字段里的技术细节）。
- HTTP 层统一：`{ok:true,data}` / `{ok:false,error:{code,message,details?}}`。
- **AI 业务态口径（唯一，禁止两套）**：`/v1/ai/*` 上 `ER-1011/1012/1013/1014` **一律 HTTP 200**，形如 `{ok:true,data:{status:'degraded'|'failed', errorCode, retryable, ...}}`；只有传输/鉴权/请求形态错误（`ER-1001/1004/1005/1006/1007/1010/1015`）用 4xx/5xx。扩展按 `data.status` + `data.errorCode` + `data.retryable` 分支（`retryable=true` 才自动重试 1 次）；`ER-1014` 也用于"扩展自己 fetch 超 `aiTimeoutMs+5s`"的客户端判定。
- 前端一律按 `code`（业务态下按 `errorCode`）分支，不按 `message` 字符串匹配。

### 2.3 协议与版本

| 项 | 值 | 变更规则 |
| --- | --- | --- |
| HTTP `apiVersion` | `"1.0"`（主.次） | 次版本增量必须向后兼容（加字段/加可选端点）；主版本变更需同时更新 `minExtensionVersion` |
| 扩展 ↔ 桌面端握手 | `/v1/health` 返回 `apiVersion` / `minExtensionVersion` / `appVersion` | 扩展版本低于 `minExtensionVersion` 或主版本不符 → 停止提交，提示升级 |
| 扩展内部消息协议 | `{ v: 1, type, reqId, payload }` | `v` 变更需同时升级 `outbox.schemaVersion` |
| `outbox.schemaVersion` | `1` | 只允许"加字段 + 默认值"的兼容迁移；旧条目不得因迁移失败被删除 |
| 数据包 `schemaVersion` | `1` | 数据包版本不与 app 版本绑定；`packVersion` 形如 `2026.1` |
| 导出文件 `exportVersion`（P1） | `1` | 导入时按版本分支处理 |

### 2.4 数据库迁移规则

1. 只前向、不可变：已提交的 `000N_*.sql` **禁止修改**，修正必须新开 `000N+1_*.sql`。
2. 每个迁移必须同时在**空库**与"上一版本库"两条路径通过测试（CI 强制）。
3. 迁移前自动 `VACUUM INTO backups/pre-migration-<ver>.sqlite`。
4. 涉及新列：必须带 `DEFAULT` 或可空，禁止 `NOT NULL` 无默认（旧行会失败）。
5. 涉及唯一约束/索引变更：先加新索引再删旧索引，禁止在同版本内"先删后加"。
6. 每个迁移文件头部注释写明：目的、影响表、是否可在线执行、回退策略（回退只能靠备份，因此必须写明"不可回退"）。
7. 使用 `PRAGMA foreign_keys=ON` 时必须注意：SQLite 不支持在事务内切换该 PRAGMA → 需要重建表时用官方 12 步法在事务外执行。

### 2.5 测试数据与固定样本

| 样本 | 来源 | 用途 |
| --- | --- | --- |
| `tests/fixtures/seed-words.json` | 自建 30 词（覆盖：普通生词/短语/派生词/不规则动词/专名/缩写/数字混合/大小写差异） | 单词本 CRUD、去重、标注引擎 golden |
| `tests/fixtures/seed-sentences.json` | 自建 12 句（覆盖：25–40 词、>40 词、双从句、插入语、倒装、省略、>60 词超长、>1000 字符非法） | 难句打分与拆解 |
| `tests/fixtures/scheduler-cases.json` | **32 组**：含 02 §11.2「标准首学序列」A1–A4（new→good→+1d→+2d→+4d→进 mastered）、B1/B2（hard 不升级）、C1/C2（again 回退与当日循环）、D1–D3（mastered 抽查 good/hard/again）、E1（skip）、F1（mastered 不进次日常规队列）；另含顽固触发/解除、时间回拨、跨天、配额溢出 | TS 与 Rust 两侧对拍 |
| `tests/fixtures/contracts/*.json` | API 请求响应样本、AI 响应样本（含 3 种畸形样本） | 契约测试 |
| `tests/fixtures/pages/*.html` | 6 个目标站的**最小 DOM 结构片段**（人工裁剪，仅结构不含原文） | 离线冒烟，规避版权与网络波动 |
| 真实站点 | 6 站点 × 3 篇 | 发布前手动冒烟（T42） |

**6 站点冒烟清单（每站 3 篇：1 短讯 + 1 常规 + 1 长文）**

| 站点 | 冒烟项（每篇逐项打勾） |
| --- | --- |
| economist.com | 正文识别、段落译文插入、无横向滚动条、还原逐字符一致、标注数在区间、难句 ≤2、不请求未渲染内容 |
| newyorker.com | `span` 密集处标注样式不被污染、长文性能（≤1.5s 标注 / 内存不增长）、译文不撑破容器 |
| bbc.com | 组件化排版下段落识别、`blockquote`/图注处理、标注不打断行内链接点击 |
| vox.com | SPA 站内切换 3 次无残留（AC-03.5）、无限滚动新段落自动补译 |
| sequoiacap.com | `div` 而非 `p` 的正文识别、导航文本不被标注、标题不当正文 |
| a16z.com | 懒加载块处理、引用块翻译、代码/表格跳过 |

---

## 3. 前置验证任务（Spike，时间盒）

> 规则：Spike **只产出结论与证据**（笔记 + 最小验证脚本 + 记录在 `docs/` 或任务评论），**不进入主分支代码**。超时未通过 → 立即启用"替代方案"，不做延长。

### T04 · Spike S1：Tauri 本机 HTTP 与 MV3 跨域/配对可行性

| 项 | 内容 |
| --- | --- |
| 模块 | desktop / extension 交叉 |
| 依赖 | T01 |
| 时间盒 | **1 天**（约 6h） |
| 要验证 | ① axum 在 Tauri 2 侧运行时同进程启动，`127.0.0.1:47100` 可被扩展 SW `fetch`；② 扩展 `Origin: chrome-extension://<id>` 能被读到并精确回显 CORS；③ 自定义头 `X-ER-Client` 触发预检，`OPTIONS` 可通过白名单校验、非法 Origin 被拒；④ 从**普通网页** `fetch` 127.0.0.1 无法读取响应（验证 ADR-08）；⑤ 端口被占用时 `+1` 回退可用；⑥ 生产构建（非 dev）下 Tauri CSP 不拦截本地回环请求（若经 WebView，注意我们回环只由扩展调用，WebView 走 IPC） |
| 通过标准 | 6 项全部有可复现证据（脚本 + 输出截图/日志）；扩展 SW 成功拿到 `/v1/health` 响应；网页侧 `fetch` 失败并给出明确 error |
| 失败替代 | 若 ②③ 因 Chrome 版本差异不可行 → 改为"`POST /v1/pair/claim` 后由桌面端返回一次性 ticket，扩展用 `chrome.runtime` 侧无 Origin 的 `fetch`（`no-cors` 不可读）"不可行时，退到 **Tauri 侧提供 `--enable-extension-bridge` 的 WebSocket 单端口方案**（需重估 3 天）；再退一步：用 `chrome.alarms` + 剪贴板/本地文件桥（不推荐） |
| 风险 | 中（决定 M2 全部形态） |

### T05 · Spike S2：6 站点 DOM 注入与译文布局

| 项 | 内容 |
| --- | --- |
| 模块 | extension / content |
| 依赖 | T01 |
| 时间盒 | **1 天** |
| 要验证 | ① 6 站点各 1 篇：段落识别率（人工判断"是否仅正文被识别"）；② `<er-w>` 包裹后**页面文本内容逐字符不变**（除包裹标签），`font-weight` 不改的情况下**无重排**（对比 `getBoundingClientRect` 与行数）；③ `<er-t>` 插入后无横向滚动条、`grid/flex` 容器内不错位（记录需要"插到父容器之后"的站点）；④ 超长文（The New Yorker 长文）标注耗时基线；⑤ 站点自身 Shadow DOM 情况（是否需要跳过） |
| 通过标准 | 6 站中 ≥5 站正文识别可用且无布局破坏；记录每站的必要适配器规则（选择器/例外）形成 `site/known-sites.ts` 草案；2 个可用性不足的站点有明确绕过说明 |
| 失败替代 | 若某站正文识别失败 → 该站降级为"手动选段翻译/标注"并在 §附录 A 记录；不影响整体交付（PRD 允许"首屏可用为 P0，完美适配不做承诺"） |
| 风险 | 高（决定 M3 注入框架与 golden 用例） |

### T06 · Spike S3：免费翻译通道可用性与批量行为

| 项 | 内容 |
| --- | --- |
| 模块 | extension / bg |
| 依赖 | T01 |
| 时间盒 | **0.5 天**（约 3h） |
| 要验证 | ① `google-gtx` 多段批量（多 `q=` 或多次）的响应结构与条数上限、单请求字符上限、429 触发条件；② `ms-edge-free` 的 token 获取 + `translate` 批量结构与限制；③ 从扩展 SW（带 host_permissions）请求是否被 CORS/隐私策略拦截；④ 中文目标语言参数（`tl=zh-CN` vs `zh-Hans`）；⑤ 空/超短文本的边界行为 |
| 通过标准 | 至少 **1 个**通道在扩展 SW 内稳定返回正确译文（10 次连续请求无失败），并拿到明确的字符/条数上限数值用于填充 `translation-channels.json` |
| 失败替代 | 两个都不可用 → 启用 PRD R-01 预案：P0 交付时以"AI 兜底翻译"为唯一通道（默认关闭→改为需配置 Key），并在 DoD 中标注"翻译依赖用户 Key"；同时把"自定义通道"提前到 P0（需主理人裁决） |
| 风险 | 高（PRD R-01 的头号风险） |

---

## 4. 任务清单（按依赖拓扑排序）

> 说明：**每个任务应可由单个工程师在一次交付内完成**。任务内文件清单来自 02 §3.1 目录树。「验收」一栏即该任务的完成判据（可执行/可检查）。

### M0 · 骨架与前置验证

| ID | 任务 | 模块 | 依赖 | 涉及文件/路径 | 交付与验收 |
| --- | --- | --- | --- | --- | --- |
| **T01** | Monorepo 骨架与工具链 | 全局 | — | `package.json`、`pnpm-workspace.yaml`、`tsconfig.base.json`、`extension/{package.json,wxt.config.ts,entrypoints/*(空壳)}`、`desktop/{package.json,vite.config.ts,index.html,src-tauri/{Cargo.toml,tauri.conf.json,src/main.rs}}`、`packages/shared/package.json`、`scripts/*(占位)`、`.editorconfig`、`.gitignore` | ① `pnpm i` 成功、`pnpm -r build` 通过（扩展产出可加载的 MV3 空壳、桌面端 `cargo check` 通过）；② `pnpm dev` 可分别起扩展 dev 与桌面端 dev；③ 三个 workspace 之间 `workspace:*` 引用生效；④ 目录树与 02 §3.1 一致 |
| **T02** | 共享契约包（类型/错误码/纯逻辑） | packages/shared | T01 | `packages/shared/src/{errors.ts,types.ts,api.ts,contracts/*,fixtures/*,normalize.ts,review.ts,constants.ts}` | ① 错误码表与 02 §5.4 完全一致（含 **AI 四码为 200 业务态** 的注释与 `AiStatus` 类型：`status/errorCode/retryable`）；② `normalize()` 与 `review.ts` 纯函数实现 + Vitest 覆盖 `scheduler-cases.json` 全部 32 组（此时仅 TS 侧）；③ `contracts/` 从 JSON Schema 生成且 CI 校验无漂移；④ `packages/shared` 无 DOM/chrome/React 依赖（构建产物依赖清单检查） |
| **T03** | 数据包 Schema 与构建管线 | data-packs | T01 | `data-packs/schema/*.schema.json`、`data-packs/src/**`、`data-packs/dist/pack-manifest.json`、`scripts/{build-packs.mjs,check-packs.mjs,gen-ts-types.mjs}` | ① `pnpm build:packs` 产出 `dist` 与 `contentHash`；② `check-packs` 对缺 `sources[]`/许可字段的数据包**构建失败**（门禁生效）；③ L0–L5 六级 `levels.json` 数值与 PRD §4.1 一致（逐项核对表）；④ `known-L0..L5`、`phrases`、`morph-map`、`lex-{a..z}` 结构完整（内容可用最小样例占位，标注 `TODO-SOURCE`） |
| **T04** | Spike S1：Tauri HTTP + MV3 跨域/配对 | desktop / extension | T01 | 临时验证脚本 + `docs/spikes/S1.md`（临时目录，Spike 结束可删） | 见 §3 T04 通过标准 |
| **T05** | Spike S2：6 站点注入与译文布局 | extension | T01 | 临时脚本 + `docs/spikes/S2.md` + `site/known-sites.ts` 草案 | 见 §3 T05 通过标准 |
| **T06** | Spike S3：翻译通道可用性与批量 | extension | T01 | 临时脚本 + `docs/spikes/S3.md` | 见 §3 T06 通过标准 |

### M1 · 桌面端垂直切片

| ID | 任务 | 模块 | 依赖 | 涉及文件/路径 | 交付与验收 |
| --- | --- | --- | --- | --- | --- |
| **T07** | SQLite schema、迁移与连接池 | desktop/db | T01 | `desktop/src-tauri/migrations/0001_init.sql`、`src/db/{mod.rs,pragma.rs,migrate.rs,tx.rs}`、`src/state.rs` | ① 启动自动迁移，`schema_migrations` 有记录；② PRAGMA 按 02 §4.1 设置（`journal_mode=wal`、`foreign_keys=1`、`busy_timeout=5000`）；③ 连接池 4 + 写事务走 `BEGIN IMMEDIATE`；④ 迁移测试（空库 + 二次启动幂等）+ `integrity_check` 通过；⑤ 提供 `db::now_local()/today_key()` 时间工具（供 §11 使用） |
| **T08** | Repo 层：words/examples/sentences/sources | desktop/repo | T07 | `src/repo/{items.rs,words.rs,examples.rs,sentences.rs,sources.rs,mod.rs}` | ① 例句归一化 + `norm_hash` 与 TS 侧**同 fixtures 对拍**（`cargo test` 读 `tests/fixtures`）；② 重复例句不落库、词重复不新建；③ 例句超 20 条时旧行 `is_hidden=1`；④ 软删除/恢复 + 触发器同步 `is_deleted`；⑤ 单测覆盖：短语入库、大小写差异、`truncated` 截断（>200 字符）、URL 规范化（去 fragment/utm） |
| **T09** | 调度规则纯函数库（Rust） | desktop/services | T02, T03 | `src/services/review.rs` | ① `rate()`/`compute_mastery()`/`is_stubborn()` 与 02 §11.2 逐条对齐，**`step_index` 语义 = "下一次 good 使用的间隔下标"**（`due` 先取当前档再增档）；② 读 `data-packs/rules/*.json` 取值（含 `masteredProbeDays`/`masteredProbesPerDay`/`masteredProbeMinDays`/`againRevert`，无硬编码）；③ 对拍 `scheduler-cases.json` 全部 32 组通过，**必须含首学序列 new+good→+1d→+2d→+4d→进 mastered 与 D1–D3 抽查用例**；④ `mastered` 抽查三分支（good/hard/again）与"抽查 again 降回 review + 清 `mastered_at` + 进当日循环"用例通过；⑤ 系统时间回拨与 `due_day` 日期语义用例通过（AC-15.4） |
| **T10** | reviews/logs/daily_progress 写入与查询 | desktop/repo | T08, T09 | `src/repo/{reviews.rs,logs.rs,progress.rs}` | ① 评分在一个事务里更新 `reviews`（含 `mastered_at`/`probe_index`）+ 插入 `review_logs`（`queue` 支持 `review/new/loop/probe`）+ 累加 `daily_progress`（`probe_words`/`probe_sentences` 与配额计数分离）；② `counts_for_accuracy` 同日重复置 0；③ 到期查询走 `ix_reviews_due`（`EXPLAIN QUERY PLAN` 证据），**该索引覆盖 `learning/review/mastered`**；④ 配额计数读取正确（四项独立计数）；⑤ "配额已完成/超额未放行"两类查询可返回；⑥ 抽查独立上限查询：`state='mastered' AND due_day<=today` 按 `due_day, probe_index` 排序，取前 `masteredProbesPerDay - counters.probe_*` |
| **T11** | Tauri 命令层与前端桥 | desktop/ipc | T08, T10 | `src-tauri/src/commands/*.rs`、`src/lib/invoke.ts`、`src/lib/queries.ts` | ① 命令只做参数校验 + 转发 service；② 统一错误映射为 `ER-xxxx`；③ 前端 `invoke.ts` 类型与命令签名逐一对齐（编译期检查）；④ TanStack Query hooks 就绪（今日/列表/详情/评分） |
| **T12** | 桌面端 UI 骨架 | desktop/ui | T01 | `desktop/src/{main.tsx,App.tsx,routes.tsx}`、`src/pages/*(空壳)`、`src/theme/{mui.ts,tailwind.css}`、`src/components/*(布局)` | ① 6 个页面路由可切换（今日/单词本/难句本/复习/统计占位/设置占位）；② MUI 主题 + Tailwind（preflight 关闭）共存，无样式冲突；③ 窗口最小尺寸与滚动行为正常；④ 键盘可达基线（focus 可见） |
| **T13** | 单词本（列表/搜索/详情/增删改） | desktop/ui | T11, T12 | `src/pages/Words.tsx`、`src/components/{WordDetailDrawer.tsx,AddWordDialog.tsx}`、`src-tauri/src/repo/words.rs`（补 search） | ① 手动新增/编辑/删除（软删除）；② 搜索：英文词元前缀/子串、中文释义关键词、例句文本（AC-11.4 中文命中）；③ 1 万条规模搜索 ≤300ms（AC-11.1，用种子数据压测）；④ 编辑释义后 `meaning_edited_by_user=1` 且不被任何自动来源覆盖；⑤ 删除词条连带例句；⑥ 空状态与无结果态有引导 |
| **T14** | 今日学习页 | desktop/ui | T10, T11, T12 | `src/pages/Today.tsx`、`src/components/{QuotaHeader.tsx,UpgradeHint.tsx(占位)}` | ① 展示四项计数（新学词/复习词/新学句/复习句）与配额（AC-18.1/18.5）；② 到期数、待复习剩余（AC-18.2）；③ 连续天数正确累加/重置（AC-18.4）；④ 配额为 0 时不报错（AC-18.3）；⑤ "开始复习/只学新词"入口；⑥ **"今日抽查 N 条"独立展示**（来自 `daily_progress.probe_words/probe_sentences` 与 `mastered` 到期数，不混入四项配额） |
| **T15** | 复习会话引擎（队列/会话/断点续） | desktop/services | T09, T10 | `src/services/{queue.rs,review.rs}`、`src/repo/sessions.rs` | ① 队列构建顺序：到期（顽固优先）→ 新学 → 当日循环 → **`mastered` 抽查（`queue='probe'`，排最后、不占 `reviewQuota`、独立上限 5/天）**；② 四类配额分别生效，顽固词与抽查不占配额；③ 会话创建/游标推进与评分同事务；④ 关闭应用后重开提示"上次到第 N 张，继续？"（AC-16.3/17.5）；⑤ 跨天未完成会话自动收口；⑥ **`mastered` 且未到抽查日 → 不出现在次日队列；到抽查日 → 出现在 `probe` 批次；抽查 again → 降回 `review` 并次日进入常规队列** |
| **T16** | 单词卡与评分交互 | desktop/ui | T15, T12 | `src/pages/Review.tsx`、`src/components/{WordCard.tsx,RatingBar.tsx}`、`src/lib/hotkeys.ts` | ① 正面不含释义文本（AC-16.1 可断言）；② `空格` 翻面、`1/2/3` 评分、`跳过` 不计正确率（AC-16.2）；③ 翻面后才可评分；④ 评分后自动下一张，翻卡 ≤100ms（NFR-02）；⑤ 卡片上"编辑此词"可用；⑥ 中断续做；⑦ **`queue='probe'` 的抽查卡复用同一卡片 + 显示"抽查"标记**，三档评分结果按 T09 抽查分支落库（again 后该词转入常规复习队列） |
| **T17** | 难句本 + 难句卡（基础卡） | desktop/ui+services | T13, T15, T16 | `src/pages/Sentences.tsx`、`src/components/SentenceCard.tsx`、`src/repo/sentences.rs`（列表/编辑） | ① 难句本列表/详情/删除/打开原文（AC-12.1~12.3）；② 难句卡正面只给原句、翻面给译文+拆解（AC-17.1）；③ **无拆解时翻面有可读降级文案且可正常评分**（AC-17.3）；④ 难句新学 3 条 → 次日复习队列出现（AC-17.6）；⑤ 掌握度与间隔与单词同一套阶梯（AC-17.2），**同样适用 `mastered` 抽查规则**（`probe_sentences`） |

### M2 · 连接与同步

| ID | 任务 | 模块 | 依赖 | 涉及文件/路径 | 交付与验收 |
| --- | --- | --- | --- | --- | --- |
| **T18** | 本机 HTTP API 服务 | desktop/api | T08, T10 | `src-tauri/src/api/{mod.rs,router.rs,auth.rs,guards.rs,ratelimit.rs,error.rs,handlers/health.rs}`、`src/lib.rs`（启动顺序） | ① 绑定 `127.0.0.1:47100`（占用时 +1 至 47109）并写 `api-port.txt`；② `GET /v1/health` 返回 02 §5.3 结构；③ Host/Origin/`X-ER-Client` 三重校验与 403/400 行为；④ CORS 精确回显 + `Vary: Origin`（无通配）；⑤ 1MiB 体积限制、429 限流、`Cache-Control: no-store`；⑥ Tauri 命令与 HTTP 共用 service（代码审查确认）；⑦ 对抗测试：模拟网页 Origin 请求被拒（对应 T04 结论） |
| **T19** | 配对流程 | desktop/api | T18 | `src-tauri/src/api/handlers/pair.rs`、`src/repo/clients.rs`、`src/security/secrets.rs`、`src/commands/pairing.rs`、UI `src/pages/Settings.tsx`（配对区） | ① 桌面端生成 6 位码（TTL 5min、一次性、常量时间比对、5 次错误冷却）；② `POST /v1/pair/claim` 返回 token 并钉住 Origin；③ 只存 `sha256(token)`，明文仅响应一次；④ `POST /v1/pair/revoke` 与设置页"已配对设备"列表可撤销；⑤ 撤销后旧 token 请求 401（`ER-1001`） |
| **T20** | 写入管线：mutations（幂等 + 5 类 op） | desktop/services | T18, T08 | `src-tauri/src/api/handlers/mutations.rs`、`src/repo/mutations.rs`、`src/services/{words.rs,sentences.rs,settings.rs}` | ① `word.add/example.append/sentence.add/undo/**setting.set**` 全支持，整批原子；② `processed_mutations` 命中即回放（`deduped:true`）；③ 例句去重/词条复用/例句上限/`overflow` 标记按 02 §5.3 语义；④ `undo` 语义（新建则硬删、追加则删例句；`setting.set` 的 undo 返回 `ER-1009`）；⑤ 未知 op → 422 `details[{index,field,reason}]` 且整批不写；⑥ `setting.set` 仅接受白名单键（`level.current`/`annotation.density`/`annotation.boldMode`），写 `settings` + 推进 `change_seq`，非法值 `ER-1007`；⑦ 幂等重放测试：同一批提交 3 次，库内数据不变 |
| **T21** | 增量快照与 `change_seq` | desktop/services | T18, T08 | `src/services/snapshot.rs`、`src/repo/mod.rs`（seq 分配） | ① 所有影响阅读展示的写入推进 `change_seq` 并写 `items.change_seq`；② `GET /v1/snapshot?since=S` 返回增量 + `deleted` + `seq`；③ 单次 5000 条上限 + `truncated` 续拉；④ 响应体积与耗时有记录（1 万词压测 ≤300ms）；⑤ 快照不含日志/URL 明细（最小化检查，代码审查） |
| **T22** | 扩展 MV3 骨架（WXT/SW/消息/连接三态） | extension | T02, T04 | `extension/wxt.config.ts`、`entrypoints/{background.ts,content.ts}`、`src/bg/{router.ts,connection.ts}`、`src/store/{settings.ts,token.ts}`、manifest 权限声明 | ① manifest 与 02 §6.1 完全一致（权限最小集，逐项注释）；② SW 消息路由 + 协议校验 + 10s 超时；③ 连接探测 47100–47109（300ms/个）、三态切换、端口缓存 5 分钟；④ `/v1/health` 版本握手（`ER-1004` 场景）；⑤ 所有 SW 状态落 `chrome.storage`/IndexedDB（重启 SW 后不丢） |
| **T23** | outbox 队列与排水 | extension | T22, T20 | `src/store/{idb.ts,outbox.ts}`、`src/bg/outbox-sync.ts`、`entrypoints/background.ts`（alarms 注册） | ① 入队/出队/失败/重试全状态机，事务原子（同 IDB 事务）；② 上限 2000 拒绝并提示（AC-23.3）；③ 退避 1/2/4/8/16s ≤5 次后 `failed` 保留；④ 不可重试错误立即 `failed`；⑤ 排水触发（连接恢复/手动/alarms/新条目）；⑥ 断网→恢复→无重复无丢失（AC-23.1/23.2 的脚本化验证，用 stub HTTP） |
| **T24** | 扩展 UI 骨架（sidepanel/popup/options） | extension | T22, T19, T23 | `entrypoints/{sidepanel,popup,options}/**`、`src/ui-shared/**` | ① sidepanel：连接态、本页状态（等级/**密度三档**）、翻译全文/隐藏、本页标注列表占位、暂存队列与同步状态、今日抽查提示；② popup：连接态 + 暂存条数 + **等级/密度三档快速切换** + 「标注本页/关闭标注」单页开关 + 翻译全文；③ options：配对入口（输码 → `pair.claim`）、等级选择、**标注设置区：密度三档（读/写 `annotation.density`）+ 重新标注提示**、数据与隐私说明页（`OUTBOUND_LIST` 常量渲染）、清空扩展数据；④ **密度/等级写入路径统一**：已连接走 `setting.set` mutation（经 outbox，幂等），未连接入 outbox 且本地立即生效并标"待同步"；三处读同一缓存，不出现双写；⑤ 改档后提示"下一篇文章生效 / 当前页重新标注"（调用内容脚本重算，不刷新页面）；⑥ 配对成功后可"立即同步"并看到队列出清；⑦ 三处状态一致（`storage.onChanged` 广播）+ **AC-09.4（改档→持久化→重启仍生效）、AC-09.5（默认 standard）** |

### M3 · 阅读体验（注入 + 翻译 + 划词）

| ID | 任务 | 模块 | 依赖 | 涉及文件/路径 | 交付与验收 |
| --- | --- | --- | --- | --- | --- |
| **T25** | content script 注入框架 | extension/content | T22, T24, T05 | `src/content/{bootstrap.ts,dom/{paragraphs.ts,wrap.ts,styles.ts,scheduler.ts},ui/shadow-host.ts}`、`src/site/{adapters.ts,known-sites.ts}` | ① 段落发现（启发式 + 站点适配器）并有 6 站点 golden HTML 用例；② Shadow DOM host + `adoptedStyleSheets` 样式隔离（站点 CSS 不影响浮层）；③ 一键开/关 + `teardown()` 逐字符还原（AC-04.5/03.2 前置能力）；④ MutationObserver（仅 childList）防抖 400ms + IntersectionObserver 懒处理 + 8ms 时间片；⑤ SPA URL 变化清理；⑥ 页面隐藏时暂停；⑦ `WeakMap` 无泄漏（反复开关 10 次内存对比） |
| **T26** | 翻译 Provider 抽象 + 通道① + 批处理 | extension/bg | T22, T06 | `src/bg/translate-service.ts`、`src/bg/translate/providers/*`、`data-packs/src/channels/translation-channels.json` | ① `TranslationProvider` 接口按 02 §8.1；② `google-gtx` 实现（批量打包 ≤8 段/1800 字符、超长切分、8s 超时、AbortSignal）；③ 单段失败不影响其他段；④ 端点与上限**全部读数据包**（改端点免改代码，可测试验证）；⑤ 用 stub 与真实通道各验证一遍 |
| **T27** | 通道② + 降级链 + 熔断 | extension/bg | T26 | `src/bg/translate/service-order.ts`、`providers/ms-edge-free.ts`、`src/bg/translate/breaker.ts` | ① 通道② 实现（token 缓存 8min）；② 降级链 ①→②→（可选 AI）→ 失败态；③ 熔断状态机（5s 起指数到 300s，冷却期零请求，AC-10.4）+ 状态存 `storage.session`；④ 本地限流（同域 ≤2、全局 ≤3、间隔 ≥120ms）；⑤ 通道状态与最近失败原因可读（AC-10.1/FR-10.5）；⑥ `ai-fallback` 开关默认关闭且需已配对 + 已配 Key；⑦ 兜底调用按 02 §5.3 统一契约解析：**HTTP 200 + `data.status`/`errorCode`**，`status!=='done'` 时回落到"所有通道不可用"并可读展示 `errorCode` |
| **T28** | 翻译缓存与缓存清理 | extension/bg | T26, T25 | `src/store/trans-cache.ts`、`src/bg/translate/cache-policy.ts`、options「清空翻译缓存」 | ① 键 = `sha256(provider+lang+text)`；② TTL 30 天 + LRU 淘汰到 90%（AC-10.3）；③ 上限 5 万条/50MB；④ `alarms` 每日清理过期；⑤ 缓存命中**零网络请求**（AC-10.2/03.3 可验证：devtools/日志计数）；⑥ 缓存不含 URL/整篇内容（合规检查） |
| **T29** | 译文渲染与三种显示模式 | extension/content | T25, T28 | `src/content/translate/{render.ts,batch.ts,modes.ts}`、`src/content/dom/styles.ts` | ① `<er-t data-ext-trans="1">` 插在原文块**之后**，原文节点零改动（AC-03.2）；② 三种模式（bilingual/hover/translation-only）切换无重新请求；③ 首屏优先分批（首段 ≤3s，AC-03.1）；④ 无横向滚动条、`grid/flex` 容器正确降级到"父容器之后"；⑤ 单段重译/隐藏/复制；⑥ SPA 切换 3 次无残留（AC-03.5）；⑦ 断网有可见错误文案（AC-03.4）；⑧ 取消/重试链路 |
| **T30** | 划词/划句入库与撤销 | extension/content | T25, T23, T28 | `src/content/select/{selection.ts,action-bar.ts,ingest.ts}`、`src/content/ui/SelectionBar.tsx` | ① 选区归一化：跨节点取连续文本（`<em>red</em> <b>tape</b>` → `red tape`，AC-01.7）、去空白、超 4 词转"划句"、中文/数字混合按边界表处理（FR-01 边界）；② 操作条 ≤200ms 出现（AC-01.1）；③ `+` 后已连接 1s 内落库、未连接入队（AC-01.6）；④ 5 秒撤销完全回滚（AC-01.4）；⑤ 重复点击幂等（AC-01.2）；⑥ 划句一并提交译文（若有缓存/可译）；⑦ 非英文选区只给"翻译" |

### M4 · 标注与 AI

| ID | 任务 | 模块 | 依赖 | 涉及文件/路径 | 交付与验收 |
| --- | --- | --- | --- | --- | --- |
| **T31** | 标注引擎①：切分/词形还原/短语匹配 | extension/engine | T03, T25 | `src/engine/{segment.ts,lemma.ts,phrase.ts,types.ts}`、`src/pack/{loader.ts,lexicon.ts}` | ① `Intl.Segmenter` 分句/分词 + 缩写白名单合并（含 golden 用例）；② 词形还原：morph-map 查表 + 规则回退（含 -s/-es/-ies/-ed/-ing/-ly/-er/-est、双写、y→i 的单测）；③ 短语 n=4→2 最长匹配、不重叠；④ 分片加载 + LRU ≤6 片（内存有界）；⑤ 纯函数、无 DOM 依赖（可在 node 跑单测） |
| **T32** | 标注引擎②：候选过滤/打分/密度裁剪 | extension/engine | T31 | `src/engine/{candidate.ts,score.ts,density.ts,sentence.ts}` | ① 专名/缩写/数字/stopword/known-set 过滤规则逐条可测；② 打分与排序 tie-break 完全确定性（同输入两次运行输出一致，golden 文件回归）；③ 四条通道（生词/已入库 ≤5/顽固词不限/短语优先）按 02 §7.3 生效；④ 相邻不连标 + 同词前 2 次 + 短文章上限 5；⑤ **密度三档（`light`/`standard`/`strong`）× 层级上限与 `hardCap = ceil(levelTarget×1.2)` 全组合单测**（L2：standard→8、light→5、strong→10；AC-09.1/09.3 引擎侧断言，且值来自 `settings.annotation.density` 而非硬编码）；⑥ 难句特征打分与阈值、每段 ≤1、全篇 Top M；⑦ 标准档下 1200 词样本每段输出落在 `[3,8]`（AC-04.1）；⑧ 密度切换后同一段落两档结果不同且均确定性（golden 双档快照） |
| **T33** | 标注渲染、样式层级与释义卡 | extension/content | T32, T25, T21 | `src/content/annotate/{annotator.ts,dictionary-card.ts}`、`src/content/ui/TooltipCard.tsx`、`src/content/dom/styles.ts` | ① `<er-w data-er-k>` 三重样式优先级（顽固 > 已入库 > 生词），顽固词带 `×N` 角标（AC-07.1）；② 默认 `boldMode=visual`（无重排、CLS ≤0.1，AC-04.3）+ 可切 `weight`；③ `<code>/<pre>/input/textarea/[contenteditable]` 内 0 标注（AC-04.4）；④ 悬浮 300ms 出卡 / 移出 200ms 消失 / 单击固定 / `Esc` 关闭 / 快速悬浮不叠层（AC-08.1~08.3）；⑤ 释义卡字段（词元/音标/词性/≤20 字释义/来源角标/例句数/已在单词本）与主操作切换（`+ 加入` ↔ `+ 追加本句例句`，AC-06.1/06.2、AC-04.2）；⑥ 不改行高（`getBoundingClientRect` 行数对比断言） |
| **T34** | 难句识别标记与拆解面板（含降级） | extension/content | T33, T32 | `src/content/annotate/sentence-marker.ts`、`src/content/ui/SentencePanel.tsx` | ① `<er-s>` 句末标记 + 整句左侧竖线，不改句文本；② 面板展示原句 + 译文（复用 T28 缓存，不重复请求）+ 拆解 + `加入难句本`；③ 无 AI/无拆解时显示原句 + 译文 + 明确降级文案 + `去设置`，**不空白不报错**（AC-05.3）；④ 同一难句重复点击 3 次只请求 1 次（AC-05.4）；⑤ >60 词句子不截断原文、面板可滚动；⑥ 中文句不生成拆解 |
| **T35** | 桌面端 AI 适配层 | desktop/services | T18, T03 | `src/services/{ai.rs,prompt.rs}`、`src/repo/cache.rs`、`src/security/secrets.rs`（keyring 读写） | ① OpenAI 兼容 `/chat/completions` 客户端（reqwest、超时 12/20s、并发信号量 2、重试 2 次、4xx 不重试）；② Key 只进 Credential Manager，日志 redaction 验证（`grep` 无 Key 片段，AC-24.4）；③ 结构化输出校验（serde + schema 约束）+ 修复重试 1 次 + 文本降级（3 种畸形样本 fixture 覆盖）；④ `ai_cache` 键含 `promptVersion#contentHash`/model/level，拆解永久、词义 90 天；⑤ 每日上限 300 + `daily_progress.ai_requests` 计数与 `ER-1012`（**以 200 业务态返回**：`ai.rs` 统一产出 `{status,errorCode,retryable}`，不抛 HTTP 4xx/5xx）；⑥ `test_connection` 返回可读错误分类（401/404/额度/网络，AC-21.1）；⑦ 单测覆盖 `ai.rs` 的 `{status,errorCode,retryable}` 组合与 `retryable` 判定规则（4xx 型 `false`、5xx/超时型 `true`） |
| **T36** | AI 代理端点与批量词义补全 | desktop/api + extension | T35, T33 | `src-tauri/src/api/handlers/ai.rs`、`src/services/ai.rs`（wordMeanings）、`src/content/annotate/dictionary-card.ts`（补全触发）、`src/bg/ai-client.ts` | ① `POST /v1/ai/word-meanings`（≤20 词/请求，超出 422）+ `GET /v1/ai/status`；② 本地词典优先、AI 补全二次、未配 AI 回退"点击查询"（AC-04.6）；③ 批量而非逐词（用例断言请求次数）、缓存命中不重复请求；④ 已入库且有释义的词**不触发** AI（AC-06.4）；⑤ `status='degraded'/'failed'`（`ER-1011`）时扩展**不重试**、切本地词典并展示配置引导；`ER-1012` 记 `aiExhaustedDay` 当日不再尝试 AI 路径（按 02 §5.3 分支表实现 `retryable` 规则：仅 `true` 时自动重试 1 次） |
| **T37** | 难句拆解链路与持久化 | desktop/api + extension | T35, T34, T20 | `handlers/ai.rs`（sentenceStructure）、`src/services/sentences.rs`、`src/content/ui/SentencePanel.tsx`、`src/content/annotate/sentence-marker.ts` | ① `POST /v1/ai/sentence-structure` 含超长句分块（≤3 chunk）与合并；② `structure_status` 全状态流转（`none/pending/done/failed/degraded`）；③ 拆解结果持久化：`sentence.add` 带 `structure_json` 或由"重新拆解"写回（AC-02.4）；④ 拆解入库后桌面端难句本可见同一内容（AC-05.5）；⑤ 失败不写脏数据（`status='failed' + errorCode='ER-1014'` 的 200 业务态用例，扩展自动重试 ≤1 次后转手动重试）；⑥ 追加端点 `POST /v1/ai/translate`（默认关闭，供 02 §8.2 兜底链，T27 若已开此开关则复用）；⑦ **统一业务态解析**：`status='degraded'` 且 `rawText` 非空 → 面板展示纯文本拆解而非报错（FR-05 边界）；`status='degraded'` 无 `rawText` → 显示原句+译文+配置引导 |

### M5 · 硬化与验收

| ID | 任务 | 模块 | 依赖 | 涉及文件/路径 | 交付与验收 |
| --- | --- | --- | --- | --- | --- |
| **T38** | 设置体系（等级/密度/配额/AI/数据） | desktop/ui + services | T11, T35, T03 | `src/pages/Settings.tsx`、`src/services/settings.rs`、`src/packs.rs`、`src/commands/settings.rs` | ① 等级切换（L0–L5，默认 L2）立即对**新打开/重新标注**页面生效，且 `level.changedAt` 记录（AC-20.1 验证：L3 下上限 7）；② **标注设置区：密度三档（`light`/`standard`/`strong`，默认 `standard`）可写可持久化 + 「按新设置重新标注」指引 + `boldMode` 高级折叠项**（AC-09.4 重启仍生效、AC-09.5 默认 standard）；③ 四项配额、间隔速度可改并持久化；④ **顽固阈值：只读展示当前阈值，不做可编辑 UI**（PRD §12 Q-4；改阈值走 `rules/stubborn-rules.json` 数据包或高级配置），并把"修改数据包后重启生效"的说明写在只读区；⑤ AI 配置区：预设模板、Key 掩码（后 4 位）、`测试连接`、三个用途开关、每日上限；⑥ 数据区：路径显示 + `打开目录`、数据包版本与校验和、数据来源与许可摘要；⑦ 数据与隐私页渲染 `OUTBOUND_LIST`；⑧ **与扩展同一配置源**：桌面端写 `settings` 表 → `change_seq` 推进 → 扩展快照读取；扩展的 `setting.set` 写回也在本页可见并即时刷新 |
| **T39** | 数据维护任务 | desktop/services | T08, T10 | `src/services/maintenance.rs`、`src/repo/backup.rs`、`src-tauri/src/main.rs`（启动任务） | ① 启动执行：回收站过期清理（30 天）、`processed_mutations` 60 天清理、`ai_cache` 90 天未命中清理、`PRAGMA integrity_check`；② `VACUUM INTO backups/er-backup-<ts>.sqlite` 可按需执行（不停服务）；③ 顽固态重算命令（阈值改后一次性修正存量）；④ 假数据 1 万词条下维护任务耗时记录；⑤ 清理 `ai_cache` 后已入库难句的拆解仍保留（数据在 `sentences`，非缓存） |
| **T40** | 隐私与安全硬化 | 全局 | T35, T23, T11 | `src-tauri/src/security/{redact.rs,packs_check.rs}`、`src-tauri/src/logging.rs`、options「清空扩展数据」、`src-tauri/src/commands/data.rs` | ① 日志 redaction 双层（正则 + 运行时 Key 黑名单），含对抗样本单测；② 日志只记长度/哈希/计数（审查无正文）；③ 桌面端"清空全部数据"（二次确认 + 确认词）→ 0 条词/句、无缓存（AC-24.3）；④ 扩展"清除扩展数据"清理 outbox/快照/缓存/（可选保留 token）；⑤ CSP 与 `web_accessible_resources` 最小化审查；⑥ 代码审查清单（不读表单/Cookie/不绕付费墙/不存正文）签字；⑦ 导出白名单字段（P1 预埋）确认无 Key/token |
| **T41** | 可观测性与性能埋点 | 全局 | T11, T22 | `src-tauri/src/logging.rs`、`src/bg/{diagnostics.ts,router.ts}`、`scripts/perf-check.mjs` | ① 关键路径计时（标注、翻译批次、DB 查询、翻卡、冷启动）写诊断日志（release 默认关）；② 诊断包导出（版本 + 数据包校验和 + 脱敏日志 + 表计数）；③ 扩展侧环形诊断缓冲（200 条）+ 导出；④ 性能基准脚本可跑出 NFR-01/02 的 6 个指标数值；⑤ 日志轮转（5MB×3）与"清空日志" |
| **T42** | 测试体系与 DoD 验收 | 全局 | T01–T41 | `tests/contracts/*`、`tests/engine/golden/*`、`extension/e2e/*`、`tests/e2e-desktop/*`、`scripts/{smoke-sites.mjs,seed-fixtures.mjs}`、`docs/acceptance-report.md` | ① 单元/契约/迁移/e2e 四层测试在 CI 通过；② 6 站点冒烟按 §2.5 清单执行并留记录（每站 3 篇）；③ PRD §9.1 **七条** DoD 逐条验收并签字：①三站译文+标注+划词 ②今天读→今晚复习→明天复习 ③难句闭环（配额 3/10、无 AI 也走通） ④未配 AI 全流程可用 ⑤桌面端关闭不丢数据 ⑥零上传可验证 **⑦密度三档可切换并持久化（v1.2 新增：改档→重启仍生效，扩展与桌面端一致）**；④ AC 清单逐条勾选（`acceptance-report.md`，含 AC-09.1/09.3/09.4/09.5、AC-15.1 首学序列 1d→2d→4d、mastered 抽查回归用例） |

---

## 5. 依赖图与关键路径

```mermaid
flowchart LR
    T01["T01 骨架"] --> T02["T02 契约包"]
    T01 --> T03["T03 数据包管线"]
    T01 --> T04["T04 S1 回环/MV3"]
    T01 --> T05["T05 S2 站点注入"]
    T01 --> T06["T06 S3 翻译通道"]
    T01 --> T07["T07 SQLite/迁移"]
    T01 --> T12["T12 UI 骨架"]

    T07 --> T08["T08 Repo 层"]
    T02 --> T09["T09 调度纯函数"]
    T03 --> T09
    T08 --> T10["T10 复习持久化"]
    T09 --> T10
    T08 --> T11["T11 命令层"]
    T10 --> T11
    T12 --> T13["T13 单词本"]
    T11 --> T13
    T10 --> T14["T14 今日页"]
    T11 --> T14
    T12 --> T14
    T09 --> T15["T15 会话引擎"]
    T10 --> T15
    T15 --> T16["T16 单词卡"]
    T12 --> T16
    T13 --> T17["T17 难句本+难句卡"]
    T15 --> T17
    T16 --> T17

    T08 --> T18["T18 本机 API"]
    T10 --> T18
    T18 --> T19["T19 配对"]
    T08 --> T20["T20 mutations 管线"]
    T18 --> T20
    T08 --> T21["T21 增量快照"]
    T18 --> T21
    T02 --> T22["T22 扩展骨架"]
    T04 --> T22
    T20 --> T23["T23 outbox"]
    T22 --> T23
    T19 --> T24["T24 扩展 UI"]
    T22 --> T24
    T23 --> T24

    T05 --> T25["T25 注入框架"]
    T22 --> T25
    T24 --> T25
    T06 --> T26["T26 通道①"]
    T22 --> T26
    T26 --> T27["T27 通道②+熔断"]
    T26 --> T28["T28 翻译缓存"]
    T25 --> T28
    T25 --> T29["T29 译文渲染"]
    T28 --> T29
    T25 --> T30["T30 划词划句入库"]
    T23 --> T30
    T28 --> T30

    T03 --> T31["T31 标注引擎①"]
    T25 --> T31
    T31 --> T32["T32 标注引擎②"]
    T32 --> T33["T33 标注渲染/释义卡"]
    T25 --> T33
    T21 --> T33
    T33 --> T34["T34 难句标记/面板"]
    T32 --> T34
    T18 --> T35["T35 AI 适配层"]
    T03 --> T35
    T35 --> T36["T36 AI 代理+批量词义"]
    T33 --> T36
    T35 --> T37["T37 拆解链路"]
    T34 --> T37
    T20 --> T37

    T11 --> T38["T38 设置体系"]
    T35 --> T38
    T03 --> T38
    T08 --> T39["T39 维护任务"]
    T10 --> T39
    T35 --> T40["T40 隐私安全硬化"]
    T23 --> T40
    T11 --> T41["T41 可观测"]
    T22 --> T41
    T38 --> T42["T42 测试与 DoD"]
    T39 --> T42
    T40 --> T42
    T41 --> T42
```

**关键路径（最长链，决定最短交付周期）**

```
T01 → T07 → T08 → T09 → T10 → T15 → T16 → T17 → T18 → T20 → T23 → T25 → T31 → T32 → T33 → T34 → T37 → T42
（M1 内的最短可用切片：T01 → T07 → T08 → T09 → T10 → T11 → T15 → T16）
```

- **可并行线**：① T12→T13 的 UI 线；② T22→T24 的扩展线；③ T26→T27→T28 的翻译线；④ T35 的 AI 线（不阻塞任何 P0 功能，只影响"有 AI 时的增强"）。
- **最小可交付时刻**：M1 完成即可演示"读→标→存→复"的后半段（存→复）；M3 完成即可演示"读→标→存"；M4 完成即可全链路。

---

## 6. 主要风险与缓解（任务级）

| 风险 | 相关任务 | 缓解 | 触发后的应急 |
| --- | --- | --- | --- |
| 免费翻译通道失效（R-01） | T06, T26, T27, T28 | 双通道 + 端点数据包化 + 熔断 + 缓存；T27 打通 AI 兜底开关 | 见 T06 失败替代；必要时主理人裁决把"自定义通道"提前到 P0 |
| 站点 DOM 注入破坏布局（R-03） | T05, T25, T29, T33 | `<er-w>` 自定义元素 + 不动原文节点 + `visual` 加粗 + 站点适配器 + 一键还原 | 该站降级"手动选段"，并在验收报告记录（PRD 允许） |
| 长文性能不达标（R-10） | T25, T29, T32, T41 | 首屏优先 + 时间片 + IntersectionObserver + 分片加载 | 默认降低长文（>1500 词）策略为"仅可视区域标注/翻译"，并在设置暴露 |
| 词表许可不清（R-04） | T03, T31, T32 | `check-packs` 门禁强制登记；词典与词表解耦（缺中文释义仍可跑） | 缺中文释义 → 释义降级为"音标+词性"或依赖 AI（需确认 Q-2） |
| AI 成本/畸形输出（R-02） | T35, T36, T37 | 批量 ≤20 词 + 缓存 + 日上限 300 + 校验与修复重试 + 三个用途开关 | 达上限即 `ER-1012` 停止请求并提示；不静默失败 |
| 数据丢失（R-06） | T07, T10, T15, T23, T39 | WAL + 事务 + 会话游标同事务 + outbox 上限显式提示 + 迁移前备份 | 启动 `integrity_check` 失败 → 引导从 `backups/` 恢复，不清库 |
| 版本错配（R-07） | T19, T22, T23 | `/v1/health` 握手 + `minExtensionVersion` + `outbox.schemaVersion` 兼容迁移 | 版本不符即停止提交、保留队列，提示升级 |
| 标注过度打扰（R-08） | T32, T33, T38, T24 | 上限裁剪 + 相邻不连标 + 同词前 2 次 + 一键关闭 + 已入库 ≤5/段 | **P0 已可自救**：设置在「轻」档（上限 ×0.6）或在 popup 关闭本页标注；两者都在 P0 路径上 |
| AI Key 归属决策反复（Q-1） | T35, T36, T38 | 先按"桌面端唯一"实现，接口 `/v1/ai/*` 与 `ai.status` 已抽象 | 若改为扩展也可填 Key：新增 `extension/src/bg/ai-local.ts` + 扩展设置项（+2 天） |

---

## 7. 本轮不执行（明确声明）

- 本轮**只产出** `docs/02-ARCHITECTURE.md` 与 `docs/03-IMPLEMENTATION-PLAN.md` 两份文档。
- **不执行**任何任务：不 `pnpm init`/`pnpm i`、不 `cargo new`/`cargo build`、不建目录、不写实现代码、不创建 spike 脚本、不修改 `docs/01-PRD.md`。
- T01 之后的所有路径、文件清单均为**计划**，实施时如遇约束需向主理人回报后再调整，不得静默偏离本文档的契约（错误码、表结构、端点、调度规则）。
- 待主理人/用户裁决的 5 项（见 02 §15.3 Q-1~Q-5）中，**Q-1（AI Key 归属）与 Q-2（词表许可）影响 T03/T35/T36/T38 的实现形态**，建议在启动 T03 之前给出结论；其余 3 项可在对应任务开始前给出，默认值已写死为"不回复即执行"。
- **PRD v1.2 带来的三条变更已并入本版计划，不再是待确认项**：① FR-09 密度三档归 P0（T24/T32/T38 承接，含 AC-09.4/09.5）；② FR-15 首学阶梯修正为 `new+good → 1d → 2d → 4d` 且 `mastered` 增加低频抽查（T09/T10/T14/T15/T16/T17 承接）；③ 顽固阈值 MVP 不做设置页 UI（T38 改为只读展示）。**任务编号、依赖关系、关键路径均未变动**（仍为 42 个任务、T01–T42）。

---

*本文件为实施计划，不含实现代码。任务粒度按"单工程师单次交付"划分，任务间依赖为硬依赖（未满足不得开始），并行线见 §5。*
