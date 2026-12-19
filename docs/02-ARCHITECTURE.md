# 外刊学习助手 · 系统架构设计（SDD）

## 0. 文档信息

| 项目 | 内容 |
| --- | --- |
| 文档名称 | 外刊学习助手（暂名）系统架构设计 |
| 文档编号 | 02-ARCHITECTURE |
| 版本 | v1.1（修订：调度首学阶梯语义、mastered 低频抽查、密度三档归 P0、扩展 IDB 边界、AI 业务态语义、PRD v1.2 对齐） |
| 编写 | 架构师 高见远（Bob） |
| 日期 | 2026-12-17 |
| 上游输入 | `docs/01-PRD.md` **v1.2**（v1.1 + PM 澄清：FR-09 密度三档归 P0、FR-15 首学阶梯与 mastered 抽查、MVP 顽固阈值不暴露 UI） |
| 下游产物 | `docs/03-IMPLEMENTATION-PLAN.md`（任务拆解与实施顺序） |
| 文档语言 | 简体中文 |
| 范围声明 | 本文件只定义**架构、数据契约、接口契约、算法规则与设计决策**，不含可运行业务代码；SQL DDL / JSON Schema / TypeScript 类型片段均作为**契约说明**使用。 |

**架构总原则（贯穿全文）**

1. **单机单用户**：无账号体系、无云服务、无遥测；数据只在用户机器上。
2. **模块化单体**：桌面端一个进程、一个 SQLite 库；扩展一个 MV3 扩展包；不引入微服务、消息队列、缓存服务器、向量库、图数据库。
3. **桌面端为唯一事实源**（Source of Truth）；扩展是采集端 + 只读快照消费者，不持有学习数据的权威副本。
4. **配置即数据**：等级、词表、阈值、权重、提示词、翻译通道、调度阶梯全部来自**版本化数据包**，代码里只有读取逻辑与缺省兜底。
5. **降级优先**：任何外部依赖（桌面端、AI、免费翻译通道、网络）不可用时，必须给出**可读、可操作**的降级路径，且核心闭环（读→标→存→复）不中断。
6. **范围克制**：只实现 PRD P0，P1/P2 仅留**接口与表结构扩展点**，不预先实现。

---

## 1. 架构总览

### 1.1 组件图

```mermaid
flowchart TB
    subgraph Browser["Chrome / Edge 110+ (Manifest V3)"]
        CS["Content Script<br/>（页面注入：标注 / 译文 / 划词条 / 侧栏）"]
        SW["Service Worker<br/>（消息路由 / 连接守护 / 同步 / 翻译编排）"]
        SP["Side Panel (React+MUI)"]
        POP["Popup (React+MUI)"]
        OPT["Options (React+MUI)"]
        IDB[("IndexedDB<br/>outbox / 快照 / 翻译缓存")]
        CSL[("chrome.storage.local<br/>token / 小配置")]
        PACK["内置数据包<br/>levels / vocab / lexicon / channels"]
    end

    subgraph Net["本机回环 127.0.0.1"]
        HTTP["axum HTTP API<br/>Bearer token + Origin pinning"]
    end

    subgraph Desktop["Tauri 2 桌面端（单进程）"]
        CMD["Tauri Commands<br/>（WebView UI 专用）"]
        WEB["WebView UI (React+MUI+Tailwind)"]
        SVC["Service 层<br/>words / sentences / review / sync / ai / export"]
        DB[("SQLite (WAL)<br/>er.sqlite")]
        CRED[("Windows Credential Manager<br/>AI API Key")]
        LOG[("本地日志 logs/")]
        DPACK["内置数据包副本"]
    end

    subgraph Ext3rd["第三方（用户可控，可关闭）"]
        MT["免费机器翻译通道<br/>（可切换 / 可替换）"]
        AI["用户自备 OpenAI 兼容模型服务"]
    end

    CS <-->|"chrome.runtime 消息"| SW
    SP <-->|"消息"| SW
    POP <-->|"消息"| SW
    OPT <-->|"消息"| SW
    SW --> IDB
    SW --> CSL
    CS --> PACK
    SW --> PACK

    SW -->|"HTTP + Bearer"| HTTP
    HTTP --> SVC
    CMD --> SVC
    WEB -->|"invoke()"| CMD
    SVC --> DB
    SVC --> DPACK
    SVC --> LOG
    SVC --> AI
    SVC -.->|"仅存/取 Key"| CRED
    SW -->|"仅正文文本"| MT
    SW -->|"代理请求（不含 Key）"| HTTP
```

> **关键约束（图注）**：content script **不得**直接访问扩展源的 IndexedDB、`chrome.storage` 或任何扩展存储 —— Chrome content script 的 IndexedDB 归属**页面源**（与扩展源隔离），访问不到扩展库。content script 的一切持久化/网络读写**必须**经 `chrome.runtime` 消息委托 service worker（见 §6.2、§6.5、§6.6）。图中 `CS → PACK` 仅指读取扩展包内静态资源（`chrome.runtime.getURL` + `fetch`，只读）。

### 1.2 进程与数据边界

| 边界 | 说明 |
| --- | --- |
| 进程数 | 2 类：Chromium 扩展各上下文（content script / service worker / 页面 UI）+ 桌面端单进程。**无独立守护进程**（HTTP 服务随桌面端主进程起停）。 |
| 桌面端生命周期 | 用户启动应用 → 拉起 axum on `127.0.0.1` → 桌面端关闭即端口关闭。扩展**不依赖**其存活。 |
| 扩展生命周期 | content script 随页面存活；service worker 可被随时回收（MV3）→ **任何状态不得只存在 service worker 内存中**，一律落 IndexedDB / `chrome.storage`。 |
| 数据所有权 | `er.sqlite`（桌面端）：唯一事实源。IndexedDB（扩展）：`outbox` 暂存队列、`snapshot` 快照缓存、`trans_cache` 翻译缓存、`ai_cache_local`；**均为可丢弃/可重建的衍生数据**，唯一例外是尚未提交的 outbox。**访问边界**：IndexedDB 与 `chrome.storage` 只由 service worker / 扩展页面（sidepanel、popup、options）访问；content script 一律经消息委托（Chrome content script 的 IndexedDB 属页面源，物理上无法访问扩展库）。 |
| Key 边界 | AI Key **只存桌面端**（Credential Manager），扩展永不接触明文 Key，也不参与导入导出（详见 §9、§13）。 |
| 出网边界 | 只有两处出网：① 扩展 service worker → 翻译通道；② 桌面端 → 用户配置的 AI 服务。其余一律不出本机。 |

### 1.3 端口与监听策略

| 项 | 决策 |
| --- | --- |
| 监听地址 | 硬绑定 `127.0.0.1`（禁止 `0.0.0.0`、禁止 IPv6 `::`）。 |
| 端口 | 首选 **47100**，被占用时顺序尝试 47100–47109（共 10 个）；最终端口写入 `%APPDATA%\EnglishReader\api-port.txt`（人类可读诊断用）。 |
| 发现策略 | 扩展在"连接检查"时对 47100–47109 依次 `GET /v1/health`（每个 300ms 超时、可并发 3 个进行），命中后缓存端口 5 分钟；失败进入"未连接"态。**不做 mDNS、不做 UDP 广播**（本机回环场景收益低、增加攻击面）。 |
| 桌面端关闭 | 连接检查失败 → 扩展进入「未连接」态（§10）。 |

### 1.4 扩展在桌面端未启动 / 未配对时的行为

| 场景 | 连接态指示 | 划词入库 | 翻译 | 自动标注 | AI 词义/拆解 |
| --- | --- | --- | --- | --- | --- |
| 桌面端未启动（已配对） | 未连接（黄） | 落 outbox（上限 2000），UI 提示"已暂存 N 条" | 正常（不依赖桌面端） | 正常，用**上次快照**（IndexedDB 持久化）+ 内置词表 | 不可用 → 本地词表释义；难句只标记不拆解 |
| 从未配对 / 未安装桌面端 | 未连接（灰），提示"建议安装桌面端" | 同上（outbox 即长期存储，上限警示） | 正常 | 正常（用内置词表 + 空快照） | 不可用 → 同左 |
| 已配对但 token 失效 / 桌面端重装 | 连接异常（红）+ 原因 | 落 outbox | 正常 | 正常 | 不可用 |
| 版本不匹配（扩展 > 桌面端） | 连接异常（红） | 落 outbox（不提交无法识别的条目） | 正常 | 正常 | 不可用 |

**硬约束**：`outbox` 写满 2000 条时**停止接收并显式提示**，不静默丢弃（PRD FR-23.3）。

**快照滞后与本页即时反馈（避免验收误判 AC-06.1）**

| 时刻 | 页面表现 |
| --- | --- |
| 连接恢复 → 排水成功 → 拉取增量快照 | 该词进入扩展 `snapshot`（`Map<lemma, WordIndex>`） |
| 快照更新**之前**（同一页内新划的词尚未回传播照） | 该词**不会**立刻出现"已入库"样式；页面/操作条只显示「✓ 已加入 · 已暂存」+ 该词的 `+` 变为不可用（本地 `pendingLemmas` 集合阻止重复提交），侧栏显示"待同步 N 条" |
| 排水成功并刷新快照后（或下次打开页面） | 已入库样式（与顽固词样式）按快照生效；**当前页不强制重绘**（避免文字跳动），下次标注/刷新页面时体现 |

> 结论：**"已入库即样式"的验收窗口是"同步完成 + 快照刷新之后"，不是"点击 `+` 的同一帧"**。未配对/从未启动桌面端场景下不存在快照 ⇒ 永不显示已入库样式（此时由 `pendingLemmas` 提供"已加入"的即时反馈）。

---

## 2. 技术选型与理由

### 2.1 选型总表

| 层 | 选型 | 理由（对比结论） |
| --- | --- | --- |
| 扩展构建 | **Vite 6 + WXT + TypeScript 5** | WXT 负责 MV3 manifest 生成、多入口（background / content / sidepanel / popup / options）、content script 打成 IIFE、HMR；底层即 Vite + Rollup。**否决**手写 CRXJS 配置（CRXJS v2 长期 beta，manifest 变更需自己兜底）；**否决** webpack（配置量与维护成本更高）。兜底方案：若 WXT 引入阻碍，退回"纯 Vite 多入口 + 手写 manifest.json"。所有业务逻辑写成与 WXT 无关的纯模块，构建工具只是壳。 |
| 扩展 UI（sidepanel/popup/options） | **React 18 + MUI 5 + Tailwind 3** | 与桌面端同栈，组件的交互模式（列表/抽屉/表单）高度复用；MUI 提供无障碍基线（NFR-09，focus 可见/ARIA/键盘可达）。Tailwind 需 **关闭 preflight**（与 MUI 冲突）。 |
| 扩展 Content Script UI | **Preact 10（`preact/compat` 别名）+ Shadow DOM + `adoptedStyleSheets`** | 内容脚本注入每个页面，包体是硬指标（NFR-02：注入不得让页面加载慢 >300ms）。preact/compat 让 UI 仍可用 JSX/React 写法，运行时约 15KB gzip，而 react-dom 约 41KB gzip。内容脚本不需要 MUI 组件（卡片/面板/操作条只有 3 个自绘组件），因此**不引入样式库**，样式通过 Shadow DOM 内 `adoptedStyleSheets` 完全隔离，杜绝与站点 CSS 互相污染。 |
| 桌面端壳 | **Tauri 2 + Rust (stable)** | 体积/内存远小于 Electron（NFR-02 冷启动 ≤3s）；自带 WebView2（Win10 1809+ 已具备）；Rust 侧可直接跑 HTTP 服务与 SQLite，无需 Node 运行时。**否决** Electron（包体 100MB+、内存占用高）。 |
| 桌面端 UI | **React 18 + MUI 5 + Tailwind 3 + TanStack Query + Zustand + React Router** | 卡片/复习会话是强状态交互，TanStack Query 管服务端（本机 IPC）状态，Zustand 管会话级临时状态。 |
| 桌面端 HTTP 服务 | **axum 0.7 + tower-http (CORS / limit / trace) + tokio** | 项目内已有 tokio（Tauri 依赖），额外成本最低；tower 中间件天然适合做 Origin/CORS/限流/体积限制。**否决** actix-web（独立 runtime，两套异步生态）。 |
| 桌面端 IPC（UI↔Rust） | **Tauri Commands（`invoke`）** | UI 不绕 HTTP，省掉 token 与 CORS，类型由 `specta`/手写 TS 类型对齐；延迟更低。HTTP 只服务扩展。 |
| 数据库 | **SQLite 3（WAL）+ FTS5** | 单用户、单进程、数据量级（万级词条 / 十万级日志）完全在 SQLite 舒适区；WAL 提供读写并发与崩溃安全；FTS5 提供搜索。**否决**任何外部数据库服务。 |
| DB 访问 | **rusqlite（`bundled`，自带 FTS5）+ r2d2_sqlite 连接池（4）+ `rusqlite_migration`** | 单用户场景不需要 async SQL；rusqlite 事务语义清晰、`bundled` 保证 FTS5/JSON1 可用；4 连接池足够（1 写 + 多读，配合 `busy_timeout=5s` + `BEGIN IMMEDIATE` 串行化写）。**否决** sqlx（offline 宏校验需额外工作流，收益不匹配本项目规模）。 |
| HTTP 客户端（Rust） | **reqwest（rustls，禁用系统代理自动继承可选）** | 需要超时、并发信号量、流式取消；rustls 避免 OpenSSL 分发问题。 |
| Key 存储 | **`keyring` crate → Windows Credential Manager** | 满足 FR-21.4 / NFR-05：Key 不进 SQLite、不进日志、不进导出。**否决**自研 AES 加密存 SQLite（密钥无处安放，等于混淆）。 |
| 日志 | **tracing + tracing-subscriber + tracing-appender（本地文件轮转）** | 结构化可过滤；脱敏由自定义 Layer 完成（禁止打印 prompt 正文与 Key）。 |
| 扩展存储 | **IndexedDB（`idb` 薄封装）承载队列/缓存；`chrome.storage.local` 承载 token 与小配置** | 详见 §6.6。 |
| 契约与校验 | **JSON Schema（`packages/shared/contracts/*.schema.json`）+ Zod（TS 侧）+ serde 手写校验（Rust 侧）+ 共享 fixtures 契约测试** | 单一契约源，两种语言各写各的解析器，用同一批 fixtures 做双向验证。**否决**从 Rust 代码生成 TS 类型的重工具链（`typify`/`schemars`+codegen）：收益小于维护成本，且容易在 CI 里漂移。 |
| 测试 | **Vitest（TS 单测）+ Playwright（扩展 e2e，加载真实扩展）+ Rust `cargo test` + Tauri WebDriver（桌面 e2e 冒烟）** | 与栈一致，无额外生态。 |
| 包管理 | **pnpm workspaces**（Node 20 LTS）+ Cargo workspace | 单一仓库、多包引用用 `workspace:*`；pnpm 的硬链接节省大量 node_modules 体积。 |

### 2.2 明确排除的组件（避免过度设计）

| 候选 | 排除理由 |
| --- | --- |
| 云服务 / BaaS / 账号体系 | PRD NG-08 非目标；数据零上传是产品卖点 |
| Redis / 消息队列 / 定时任务服务 | 单进程单用户，调度用 SQLite + 应用内定时器（`tokio::time`）即可 |
| 向量数据库 / 嵌入检索 | P0 无相似度检索需求；搜索用 FTS5 + LIKE |
| 微服务拆分 | 一个进程足够；模块化用 Rust module 边界表达 |
| Electron | 体积/内存/floating 依赖与 NFR-02 冲突 |
| 自研翻译引擎 / 云端代理转发 | 成本与合规双重不可行；翻译通道做成可替换 Provider |
| 双向实时同步引擎 | 见 §10.7：P0 单向（扩展→桌面端写入 + 桌面端→扩展只读快照） |

---

## 3. 仓库与模块划分

### 3.1 目录树

```
外刊学习助手/
├─ package.json                    # pnpm workspace 根；脚本编排
├─ pnpm-workspace.yaml
├─ tsconfig.base.json
├─ .editorconfig / .gitignore
├─ docs/
│   ├─ 01-PRD.md                   # 产品需求（已完成）
│   ├─ 02-ARCHITECTURE.md          # 本文件
│   ├─ 03-IMPLEMENTATION-PLAN.md   # 任务拆解
│   └─ compliance/
│       └─ vocab-licenses.md       # 词表/词典数据来源与许可登记（R-04 必留证据）
├─ data-packs/                     # 数据包“源码”（人类可读 + 可审阅）
│   ├─ schema/                     # JSON Schema（唯一契约源）
│   │   ├─ levels.schema.json
│   │   ├─ vocab-pack.schema.json
│   │   ├─ lexicon-pack.schema.json
│   │   ├─ rules.schema.json       # 复习/顽固词/难句权重/配额默认值
│   │   ├─ prompts.schema.json
│   │   └─ translation-channels.schema.json
│   ├─ src/
│   │   ├─ levels.json             # L0–L5 定义 + 标注阈值 + 释义粒度 + 推荐来源
│   │   ├─ rules/review-rules.json # 阶梯 [1,2,4,7,15,30,60,120]、速度档、掌握度公式参数
│   │   ├─ rules/stubborn-rules.json
│   │   ├─ rules/sentence-weights.json  # PRD §6.1 特征权重 + 阈值
│   │   ├─ vocab/known-L0..L5.json # 累积已知词表（每级一份，见 §12.3）
│   │   ├─ vocab/phrases.json      # 短语表（2–4 词 + 频档 + 短释义）
│   │   ├─ vocab/morph-map.json    # surface → lemma 变形映射（不规则 + 高频派生）
│   │   ├─ lexicon/lex-{a..z}.json # 分片短释义词典（英→中 ≤20 字 + 音标 + 词性）
│   │   ├─ channels/translation-channels.json
│   │   └─ prompts/{word-meaning.v1.md, sentence-structure.v1.md}
│   └─ dist/                       # 打包产物（构建生成，提交以便版本可追溯）
│       ├─ pack-manifest.json      # packId / version / contentHash / 文件清单 + 校验和
│       └─ ...
├─ packages/
│   └─ shared/                     # 纯 TS，零 DOM 依赖；被扩展与桌面端 UI 共用
│       ├─ package.json
│       └─ src/
│           ├─ contracts/          # 契约类型（由 JSON Schema 生成 + 手写补充）
│           ├─ fixtures/           # 契约 fixtures（Rust/TS 共用）
│           ├─ types.ts            # 领域类型：Level / WordEntry / SentenceEntry / ReviewState ...
│           ├─ errors.ts           # 错误码枚举 + 映射文案
│           ├─ api.ts              # 本机 HTTP 请求/响应类型
│           ├─ normalize.ts        # 例句归一化 + hash（与 Rust 侧同算法，配共享 fixtures）
│           ├─ review.ts           # 调度规则纯函数（与 Rust 侧同算法，用于扩展侧预览/测试对拍）
│           └─ constants.ts        # 协议版本、端点路径、文案 key
├─ extension/
│   ├─ wxt.config.ts
│   ├─ package.json
│   ├─ public/icon/*
│   ├─ entrypoints/                # WXT 约定入口（薄壳，只做装配）
│   │   ├─ background.ts
│   │   ├─ content.ts
│   │   ├─ sidepanel/index.html + main.tsx
│   │   ├─ popup/index.html + main.tsx
│   │   └─ options/index.html + main.tsx
│   └─ src/
│       ├─ bg/                     # service worker 逻辑（无 UI）
│       │   ├─ router.ts           # 消息路由与协议校验
│       │   ├─ connection.ts       # 健康探测 / 三态 / 端口发现
│       │   ├─ pairing.ts          # 配对（调用 /v1/pair/claim）
│       │   ├─ outbox-sync.ts      # 队列出队、退避、批量提交
│       │   ├─ translate-service.ts# Provider 编排 / 熔断 / 缓存读写
│       │   └─ snapshot-service.ts # 快照拉取与持久化
│       ├─ content/                # 页面注入（性能敏感，禁止 import MUI/React）
│       │   ├─ bootstrap.ts        # 生命周期、开关、SPA 监听、清理
│       │   ├─ dom/{paragraphs.ts, wrap.ts, styles.ts, scheduler.ts}
│       │   ├─ ui/{TooltipCard.tsx, SentencePanel.tsx, SelectionBar.tsx, shadow-host.ts}
│       │   ├─ annotate/{annotator.ts, sentence-marker.ts, dictionary-card.ts}
│       │   ├─ translate/{render.ts, batch.ts, modes.ts}
│       │   └─ select/{selection.ts, action-bar.ts, ingest.ts}
│       ├─ engine/                 # 纯函数，可单测，无 DOM 依赖
│       │   ├─ segment.ts          # Intl.Segmenter 分句/分词
│       │   ├─ lemma.ts            # 变形表 + 规则回退
│       │   ├─ phrase.ts           # n-gram 短语匹配
│       │   ├─ candidate.ts        # 候选过滤（专名/缩写/stopword/代码）
│       │   ├─ score.ts            # 生词打分 + 排序 tie-break
│       │   ├─ density.ts          # 3–8 密度控制 + 相邻不连标 + 同词前 2 次
│       │   ├─ sentence.ts         # 难句特征提取与打分
│       │   └─ types.ts
│       ├─ store/{idb.ts, outbox.ts, snapshot.ts, trans-cache.ts, settings.ts, token.ts}
│       ├─ pack/{loader.ts, lexicon.ts, packs.ts}   # 数据包加载与按需分片
│       ├─ site/{adapters.ts, known-sites.ts}       # 站点级微调（选择器/例外）
│       └─ ui-shared/{components/, theme.ts}        # sidepanel/popup/options 共用
├─ desktop/
│   ├─ package.json
│   ├─ vite.config.ts
│   ├─ index.html
│   ├─ src/                        # WebView UI
│   │   ├─ main.tsx / App.tsx / routes.tsx
│   │   ├─ pages/{Today.tsx, Words.tsx, Sentences.tsx, Review.tsx, Stats.tsx, Settings.tsx}
│   │   ├─ components/{WordCard.tsx, SentenceCard.tsx, RatingBar.tsx, QuotaHeader.tsx,
│   │   │                WordDetailDrawer.tsx, ConnBadge.tsx, PackInfo.tsx}
│   │   ├─ lib/{invoke.ts, queries.ts, sessionStore.ts, hotkeys.ts}
│   │   └─ theme/{mui.ts, tailwind.css}
│   └─ src-tauri/
│       ├─ Cargo.toml
│       ├─ tauri.conf.json         # CSP / 窗口 / 打包
│       ├─ migrations/             # 0001_init.sql … 000N_*.sql
│       ├─ packs/                  # 构建时拷入 data-packs/dist（include_str!/include_bytes!）
│       └─ src/
│           ├─ main.rs / lib.rs    # 启动顺序：日志 → 配置 → DB → 数据包 → 命令注册 → HTTP
│           ├─ state.rs            # AppState { pool, config, secrets, ai_semaphore, ... }
│           ├─ db/{mod.rs, pragma.rs, migrate.rs, tx.rs}
│           ├─ repo/{items.rs, words.rs, examples.rs, sentences.rs, sources.rs,
│           │        reviews.rs, logs.rs, progress.rs, sessions.rs, cache.rs,
│           │        clients.rs, mutations.rs, tags.rs, backup.rs}
│           ├─ services/{words.rs, sentences.rs, review.rs, queue.rs, sync.rs,
│           │         snapshot.rs, ai.rs, prompt.rs, export.rs, stats.rs, maintenance.rs}
│           ├─ api/{mod.rs, router.rs, auth.rs, guards.rs, ratelimit.rs, error.rs,
│           │      handlers/{health.rs, pair.rs, mutations.rs, snapshot.rs, ai.rs}}
│           ├─ commands/           # Tauri command 薄封装（只做参数校验 + 转发 service）
│           ├─ security/{secrets.rs, redact.rs, paths.rs}
│           ├─ packs.rs            # 数据包加载、校验和验证、版本比对
│           └─ logging.rs
├─ scripts/
│   ├─ build-packs.mjs             # data-packs/src → dist（含 contentHash）
│   ├─ gen-ts-types.mjs            # JSON Schema → packages/shared/src/contracts
│   ├─ check-packs.mjs             # schema 校验 + 词表许可字段完整性（CI 门禁）
│   ├─ smoke-sites.mjs             # 6 站点冒烟清单驱动（配合 Playwright）
│   └─ seed-fixtures.mjs           # 生成契约 fixtures
└─ tests/
    ├─ contracts/                  # TS↔Rust 双向契约测试（同一 fixtures）
    ├─ engine/                     # 标注引擎黄金样例（golden files）
    └─ e2e-desktop/                # 桌面端冒烟
```

### 3.2 依赖方向（禁止反向依赖）

```mermaid
flowchart LR
    SH["packages/shared"]
    EXT["extension"]
    DUI["desktop WebView UI"]
    RS["desktop Rust"]
    DP["data-packs/dist"]

    EXT --> SH
    DUI --> SH
    EXT --> DP
    RS --> DP
    RS -.->|"契约 fixtures 校验"| SH
    DUI -.->|"invoke 类型"| RS
```

规则：
- `packages/shared` **不得**依赖 DOM、不得依赖 chrome API、不得依赖 React（纯逻辑 + 类型）。
- `extension/src/engine`、`extension/src/store` 不得 import `content/ui` 或 React（保证可单测、可被 service worker 复用）。
- `desktop/src-tauri` **不 import** 任何 TS 代码；与 `shared` 的关系只有"同一份 JSON Schema + 同一批 fixtures"。
- 数据包只被"读取"，运行时**不得写回**；用户自定义包写入 `数据目录/packs-custom/`，与内置包分层（`builtin < downloaded < custom`）。

### 3.3 共享类型的生成与复用

1. **单一契约源**：`data-packs/schema/*.schema.json` 与 `packages/shared/contracts/*.schema.json`（后者覆盖 API 请求/响应）。
2. **TS 侧**：`scripts/gen-ts-types.mjs`（`json-schema-to-typescript`）生成 `packages/shared/src/contracts/generated.ts`，由 CI 校验"生成结果与提交一致"（禁止漂移）。
3. **Rust 侧**：手写 `serde` 结构体（字段与 schema 同名同义），模块 `contracts.rs`。
4. **双向验证**：`tests/contracts/*.fixtures.json` 用同一批样本，TS 用 Zod 解析、Rust 用 `serde_json::from_str` 反序列化 + 断言字段；任何一侧改契约必须同时改 fixtures（CI 强制）。
5. **语义共享函数**（例句归一化、调度计算）在两侧各写一份，但**必须通过同一批 fixtures 对拍**（Rust 侧 `cargo test` 读 `tests/contracts/*.fixtures.json`），防止"扩展预览与桌面端结果不一致"。

---

## 4. 数据模型

### 4.1 设计要点

| 要点 | 决策 |
| --- | --- |
| 统一学习项父表 | `items(id, kind)` 作为 words / sentences 的公共父表，使 `reviews` / `review_logs` / `item_tags` / 回收站 **只有一份**，避免多态外键或两套调度表。代价：插入需两步（同一事务内），已评估可接受。 |
| 单词与短语 | 同一张 `words` 表，用 `kind IN ('word','phrase')` 区分；`lemma_lower` 对短语即"规范化短语串"（小写、单空格）。理由：复习调度、例句、配额、释义卡逻辑完全一致，分表会复制全部逻辑。 |
| 唯一约束 + 软删除 | SQLite 的**部分唯一索引**（`WHERE is_deleted = 0`）解决"删除后可重新入库"；`words.is_deleted` / `sentences.is_deleted` 由触发器跟随 `items.deleted_at` 同步，杜绝两处不一致。 |
| 幂等键 | ① 写入侧：`mutation_id`（= 扩展 outbox 的 `queueId`）落在 `processed_mutations`，重复提交回放历史结果；② 例句/难句：`norm_hash` 唯一索引；③ AI 结果：`ai_cache.cache_key` 唯一。 |
| 例句去重 | `norm_hash = sha256(normalize(sentence))`，`normalize` 规则见 PRD §6.3（trim / 压缩空白 / 统一引号破折号 / 全角→半角 / 小写）；同一 `word_item_id` + `norm_hash` 唯一。 |
| 例句上限 20 | **不物理删除**：超出时把较早的行 `is_hidden = 1`（保留可恢复、避免用户 polemic 丢失），UI 展示最新 20 条并提示。 |
| 难句/例句长度 | 例句字段写入前按 PRD FR-01.2 截断（>200 字符时前后各 120 字符 + 省略号，`is_truncated=1`）；难句拒绝 >1000 字符（FR-02 边界）。 **不存整篇正文**（合规 R-05）。 |
| 日期 | "天"用**本地日期字符串** `YYYY-MM-DD`（`day_key` / `due_day`），彻底规避时区/夏令时/负间隔问题（PRD FR-15 边界）；时间戳用 ISO 8601 带本地偏移（`2026-12-17T21:04:05+08:00`）。 |
| 搜索 | FTS5 负责英文词元与例句全文；**中文检索释义**走 `instr()`/`LIKE`（FTS5 unicode61 不切中文）——万级词条的 LIKE 扫描实测在毫秒级，满足 AC-11.1（≤300ms）；万条以上若变慢，P1 引入分词影子列（预留 `meaning_tokens` 字段位）。 |
| 并发与崩溃安全 | `journal_mode=WAL`、`synchronous=NORMAL`、`busy_timeout=5000`、`foreign_keys=ON`；写事务统一 `BEGIN IMMEDIATE`（避免升级冲突）；连接池 4（写并发由应用层串行化）。 |
| 迁移 | `rusqlite_migration`，文件 `migrations/0001_init.sql` 递增编号；启动时事务内执行并写 `schema_migrations`；**只允许前向迁移**；任何迁移必须可在空库与旧库两条路径通过 CI 测试。 |
| 回收站 | 软删除 + `purge_after = deleted_at + 30 天`；应用启动时执行清理任务（P1 完整化，P0 的表结构与清理任务先落地）。 |

### 4.2 ER 图

```mermaid
erDiagram
    ITEMS ||--o| WORDS : "kind=word"
    ITEMS ||--o| SENTENCES : "kind=sentence"
    ITEMS ||--o| REVIEWS : "1:1 调度状态"
    ITEMS ||--o{ REVIEW_LOGS : "N 条评分历史"
    ITEMS ||--o{ ITEM_TAGS : "N:N"
    TAGS ||--o{ ITEM_TAGS : ""
    WORDS ||--o{ EXAMPLES : "0..20 可见"
    SOURCES ||--o{ EXAMPLES : ""
    SOURCES ||--o{ SENTENCES : ""
    SYNC_CLIENTS ||--o{ PROCESSED_MUTATIONS : "产生"

    ITEMS {
      integer id PK
      text kind "word|sentence"
      text created_at
      text updated_at
      text deleted_at "软删除"
      text purge_after
      integer change_seq "快照增量游标"
    }
    WORDS {
      integer item_id PK
      text lemma_lower "唯一键组成部分"
      text kind "word|phrase"
      text lang
      text phonetic
      text pos
      text meaning_primary "≤20 字"
      text meaning_source "data_pack|ai|manual|online|none"
      integer meaning_edited_by_user
      integer is_deleted
      text level_at_capture
      text origin "web|manual|import"
    }
    EXAMPLES {
      integer id PK
      integer word_item_id FK
      text sentence_text
      text norm_hash "去重键"
      text highlight_surface
      integer highlight_start
      integer highlight_len
      integer is_truncated
      integer is_hidden
      integer seq
      integer source_id FK
      text captured_at
    }
    SENTENCES {
      integer item_id PK
      text text
      text norm_hash
      integer is_deleted
      text translation
      text structure_json
      text structure_status "none|pending|done|failed|degraded"
      text grammar_tags_json
      text prev_sentence
      integer source_id FK
      text captured_at
    }
    SOURCES {
      integer id PK
      text url
      text url_hash "sha256(规范化URL) 唯一"
      text title
      text site_domain
      text site_key "economist|bbc|vox|...|null"
    }
    REVIEWS {
      integer item_id PK
      text state "new|learning|review|mastered|suspended"
      integer step_index
      text due_day "YYYY-MM-DD 本地"
      text mastered_at
      integer probe_index "mastered 抽查档位"
      integer review_count
      integer good_count
      integer hard_count
      integer forget_count
      integer consecutive_good
      integer consecutive_forget
      integer mastery "0-100"
      integer stubborn
      text muted_until_day
      text loop_day
      integer loop_count
    }
    REVIEW_LOGS {
      integer id PK
      integer item_id FK
      text reviewed_at
      text day_key
      text rating "again|hard|good|skip"
      text queue "review|new|loop|probe"
      integer step_before
      integer step_after
      integer mastery_before
      integer mastery_after
      integer counts_for_accuracy
    }
    SYNC_CLIENTS {
      text client_id PK
      text client_origin "回环请求的精确 Origin"
      text token_hash "sha256(token)"
      text api_version
      integer last_seq
      text revoked_at
    }
    PROCESSED_MUTATIONS {
      text mutation_id PK
      text op
      text result_json "幂等回放"
      text applied_at
    }
```

### 4.3 表结构（DDL 契约，节选但覆盖全部 P0 表）

```sql
-- migrations/0001_init.sql  （注释即契约）
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;

CREATE TABLE schema_migrations (
  version    INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  applied_at TEXT NOT NULL
);

-- 全局元数据：next_change_seq / pack 版本 / db 创建时间
CREATE TABLE meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- 用户设置（键值 + JSON 值；键名见 §12.4）
CREATE TABLE settings (
  key        TEXT PRIMARY KEY,
  value_json TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

-- ─────────── 学习项父表 ───────────
CREATE TABLE items (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  kind        TEXT NOT NULL CHECK (kind IN ('word','sentence')),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL,
  deleted_at  TEXT,                       -- 软删除（回收站）
  purge_after TEXT,                       -- deleted_at + 30d
  change_seq  INTEGER NOT NULL            -- 由 meta.next_change_seq 单调分配
);
CREATE INDEX ix_items_kind_seq ON items(kind, change_seq);
CREATE INDEX ix_items_purge    ON items(purge_after) WHERE deleted_at IS NOT NULL;

CREATE TABLE words (
  item_id               INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  lemma                 TEXT NOT NULL,          -- 展示形态（保留用户大小写偏好）
  lemma_lower           TEXT NOT NULL,          -- 匹配键
  kind                  TEXT NOT NULL CHECK (kind IN ('word','phrase')),
  lang                  TEXT NOT NULL DEFAULT 'en',
  phonetic              TEXT,
  pos                   TEXT,
  meaning_primary       TEXT,                   -- ≤20 字（数据包/AI 结果需截断校验）
  meaning_alt_json      TEXT,                   -- 备选释义 JSON 数组
  meaning_source        TEXT NOT NULL DEFAULT 'none'
                        CHECK (meaning_source IN ('none','data_pack','ai','online','manual')),
  meaning_edited_by_user INTEGER NOT NULL DEFAULT 0,  -- 1 时任何自动来源不得覆盖（FR-11.5）
  surfaces_json         TEXT,                   -- 观察到的表面形式集合
  level_at_capture      TEXT,                   -- 加入时等级（统计元信息）
  origin                TEXT NOT NULL DEFAULT 'web' CHECK (origin IN ('web','manual','import')),
  note                  TEXT,
  is_deleted            INTEGER NOT NULL DEFAULT 0
);
-- 唯一性只对“活着”的行生效 → 删除后可重新入库
CREATE UNIQUE INDEX ux_words_key_live
  ON words(lemma_lower, kind, lang) WHERE is_deleted = 0;
CREATE INDEX ix_words_updated ON words(item_id);

CREATE TABLE examples (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  word_item_id     INTEGER NOT NULL REFERENCES words(item_id) ON DELETE CASCADE,
  source_id        INTEGER REFERENCES sources(id) ON DELETE SET NULL,
  sentence_text    TEXT NOT NULL,          -- ≤200 字符，超出截断 + is_truncated=1
  norm_hash        TEXT NOT NULL,          -- sha256(normalize(sentence_text))
  highlight_surface TEXT,                  -- 例句中被标注的表面形式（running）
  highlight_start  INTEGER,                -- sentence_text 内字符偏移（0 基）
  highlight_len    INTEGER,
  is_truncated     INTEGER NOT NULL DEFAULT 0,
  is_hidden        INTEGER NOT NULL DEFAULT 0,   -- 超出 20 条上限的旧例句
  seq              INTEGER NOT NULL,       -- 词内插入顺序 1..n
  captured_at      TEXT NOT NULL,          -- 浏览器采集时间
  created_at       TEXT NOT NULL
);
CREATE UNIQUE INDEX ux_examples_dedup ON examples(word_item_id, norm_hash);
CREATE INDEX ix_examples_seq ON examples(word_item_id, seq);

CREATE TABLE sentences (
  item_id               INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  text                  TEXT NOT NULL,     -- 单句，≤1000 字符
  norm_hash             TEXT NOT NULL,
  is_deleted            INTEGER NOT NULL DEFAULT 0,
  translation           TEXT,              -- 由扩展侧翻译通道产出并随 payload 提交
  translation_lang      TEXT DEFAULT 'zh-CN',
  translation_source    TEXT,
  structure_json        TEXT,              -- {spine, clauses[], modifiers[], notes[], tags[]}
  structure_status      TEXT NOT NULL DEFAULT 'none'
                        CHECK (structure_status IN ('none','pending','done','failed','degraded')),
  structure_prompt_version TEXT,
  structure_model       TEXT,
  grammar_tags_json     TEXT,
  prev_sentence         TEXT,              -- 段落前一句，帮助理解
  level_at_capture      TEXT,
  source_id             INTEGER REFERENCES sources(id) ON DELETE SET NULL,
  captured_at           TEXT NOT NULL,
  note                  TEXT
);
CREATE UNIQUE INDEX ux_sentences_hash_live ON sentences(norm_hash) WHERE is_deleted = 0;

CREATE TABLE sources (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  url           TEXT NOT NULL,
  url_hash      TEXT NOT NULL UNIQUE,      -- sha256(去 fragment、去 utm_* 等追踪参数后)
  title         TEXT,
  site_domain   TEXT NOT NULL,
  site_key      TEXT,                      -- 'economist'|'bbc'|'vox'|'newyorker'|'sequoia'|'a16z'|NULL
  first_seen_at TEXT NOT NULL,
  last_seen_at  TEXT NOT NULL
);
CREATE INDEX ix_sources_domain ON sources(site_domain);
-- 注意：不存文章正文、不存 HTML（合规 R-05 / NG-02）

-- ─────────── 调度状态与日志 ───────────
CREATE TABLE reviews (
  item_id            INTEGER PRIMARY KEY REFERENCES items(id) ON DELETE CASCADE,
  state              TEXT NOT NULL DEFAULT 'new'
                     CHECK (state IN ('new','learning','review','mastered','suspended')),
  step_index         INTEGER NOT NULL DEFAULT 0,  -- 指向阶梯数组下标（0 基）。语义：**下一次 good 将使用的间隔下标**（见 §11.2）
  due_day            TEXT,                        -- 'YYYY-MM-DD'；state='new' 时 NULL
  mastered_at        TEXT,                        -- 首次进入 mastered 的日期时间
  probe_index        INTEGER NOT NULL DEFAULT 0,  -- mastered 低频抽查档位（0 基，指向 masteredProbeDays）
  last_reviewed_at   TEXT,
  review_count       INTEGER NOT NULL DEFAULT 0,
  good_count         INTEGER NOT NULL DEFAULT 0,
  hard_count         INTEGER NOT NULL DEFAULT 0,
  forget_count       INTEGER NOT NULL DEFAULT 0,
  consecutive_good   INTEGER NOT NULL DEFAULT 0,
  consecutive_forget INTEGER NOT NULL DEFAULT 0,
  mastery            INTEGER NOT NULL DEFAULT 0 CHECK (mastery BETWEEN 0 AND 100),
  stubborn           INTEGER NOT NULL DEFAULT 0,
  stubborn_since     TEXT,
  stubborn_cleared_at TEXT,
  muted_until_day    TEXT,   -- 用户“不再提示 7 天”
  loop_day           TEXT,   -- 当日忘记循环所属日
  loop_count         INTEGER NOT NULL DEFAULT 0,
  updated_at         TEXT NOT NULL
);
-- 到期索引：包含 mastered（低频抽查到期项也走同一索引；mastered 排在常规复习之后，见 §11.3）
CREATE INDEX ix_reviews_due ON reviews(due_day, stubborn DESC, mastery)
  WHERE state IN ('learning','review','mastered');
CREATE INDEX ix_reviews_state ON reviews(state);

CREATE TABLE review_logs (
  id                  INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id             INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  reviewed_at         TEXT NOT NULL,
  day_key             TEXT NOT NULL,
  rating              TEXT NOT NULL CHECK (rating IN ('again','hard','good','skip')),
  queue               TEXT NOT NULL CHECK (queue IN ('review','new','loop','probe')),
  step_before         INTEGER,
  step_after          INTEGER,
  due_before          TEXT,
  due_after           TEXT,
  mastery_before      INTEGER,
  mastery_after       INTEGER,
  elapsed_ms          INTEGER,
  session_id          TEXT,
  counts_for_accuracy INTEGER NOT NULL DEFAULT 1   -- 同日重复出现只记首次（FR-15 边界）
);
CREATE INDEX ix_logs_day  ON review_logs(day_key);
CREATE INDEX ix_logs_item ON review_logs(item_id, reviewed_at);

CREATE TABLE daily_progress (
  day_key         TEXT PRIMARY KEY,            -- 本地日期
  new_words       INTEGER NOT NULL DEFAULT 0,
  review_words    INTEGER NOT NULL DEFAULT 0,
  new_sentences   INTEGER NOT NULL DEFAULT 0,
  review_sentences INTEGER NOT NULL DEFAULT 0,
  probe_words     INTEGER NOT NULL DEFAULT 0,   -- mastered 抽查（不占配额，见 §11.3）
  probe_sentences INTEGER NOT NULL DEFAULT 0,
  good_count      INTEGER NOT NULL DEFAULT 0,
  hard_count      INTEGER NOT NULL DEFAULT 0,
  again_count     INTEGER NOT NULL DEFAULT 0,
  ai_requests     INTEGER NOT NULL DEFAULT 0,  -- 每日 AI 上限计数（FR-21.6）
  ai_tokens_est   INTEGER NOT NULL DEFAULT 0,
  study_ms        INTEGER NOT NULL DEFAULT 0,
  updated_at      TEXT NOT NULL
);

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('words','sentences','mixed')),
  day_key      TEXT NOT NULL,
  queue_json   TEXT NOT NULL,   -- {items:[{id,queue}], quota:{...}}
  cursor       INTEGER NOT NULL DEFAULT 0,
  completed_at TEXT,
  created_at   TEXT NOT NULL
);

-- ─────────── 同步与幂等 ───────────
CREATE TABLE sync_clients (
  client_id        TEXT PRIMARY KEY,
  client_name      TEXT,
  client_origin    TEXT NOT NULL,   -- 配对时记录的精确 Origin（chrome-extension://<id>）
  token_hash       TEXT NOT NULL,   -- sha256(token)，桌面端不存明文
  extension_version TEXT,
  api_version      TEXT NOT NULL,
  paired_at        TEXT NOT NULL,
  last_seen_at     TEXT,
  last_seq         INTEGER NOT NULL DEFAULT 0,
  revoked_at       TEXT
);

CREATE TABLE processed_mutations (
  mutation_id TEXT PRIMARY KEY,     -- = 扩展 outbox.queueId（幂等键）
  op          TEXT NOT NULL,
  applied_at  TEXT NOT NULL,
  result_json TEXT NOT NULL          -- 幂等回放用（含 item_id / deduped / example_count）
);
CREATE INDEX ix_pm_applied ON processed_mutations(applied_at);

-- ─────────── 缓存与凭证 ───────────
CREATE TABLE ai_cache (
  cache_key      TEXT PRIMARY KEY,   -- sha256(kind|textHash|promptVersion|model|level)
  kind           TEXT NOT NULL,      -- 'word_meaning'|'sentence_structure'|'ai_translate'
  text_hash      TEXT NOT NULL,
  prompt_version TEXT NOT NULL,
  model          TEXT NOT NULL,
  level          TEXT,
  response_json  TEXT NOT NULL,
  created_at     TEXT NOT NULL,
  expires_at     TEXT,               -- NULL = 永久（难句拆解，PRD §6.4）
  hit_count      INTEGER NOT NULL DEFAULT 0,
  last_hit_at    TEXT
);

CREATE TABLE app_secrets (          -- 仅存哈希与短时配对码，**不存 AI Key**
  name       TEXT PRIMARY KEY,      -- 'pair_code_hash' / 'pair_code_expires_at'
  value      TEXT NOT NULL,
  updated_at TEXT NOT NULL
);

CREATE TABLE tags (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  name       TEXT NOT NULL UNIQUE,
  created_at TEXT NOT NULL
);
CREATE TABLE item_tags (
  item_id INTEGER NOT NULL REFERENCES items(id) ON DELETE CASCADE,
  tag_id  INTEGER NOT NULL REFERENCES tags(id)  ON DELETE CASCADE,
  PRIMARY KEY (item_id, tag_id)
);

CREATE TABLE backup_runs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  path       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('vacuum','export')),
  bytes      INTEGER,
  created_at TEXT NOT NULL
);

-- ─────────── 触发器：软删除同步 + 全文索引 ───────────
CREATE TRIGGER trg_items_soft_delete_word AFTER UPDATE OF deleted_at ON items
WHEN NEW.kind = 'word' BEGIN
  UPDATE words SET is_deleted = (NEW.deleted_at IS NOT NULL) WHERE item_id = NEW.id;
END;

CREATE TRIGGER trg_items_soft_delete_sentence AFTER UPDATE OF deleted_at ON items
WHEN NEW.kind = 'sentence' BEGIN
  UPDATE sentences SET is_deleted = (NEW.deleted_at IS NOT NULL) WHERE item_id = NEW.id;
END;

-- FTS5（external content + 触发器同步；英文 tokenizer）
CREATE VIRTUAL TABLE words_fts USING fts5(
  lemma, meaning_en, content='', tokenize='unicode61 remove_diacritics 2'
);
CREATE VIRTUAL TABLE examples_fts USING fts5(
  sentence_text, content='examples', content_rowid='id', tokenize='unicode61'
);
-- ↑ 完整触发器（insert/delete/update 三支）在迁移文件中给出，此处为结构契约。
```

### 4.4 类与服务契约（classDiagram）

```mermaid
classDiagram
    class WordEntry {
      +int itemId
      +string lemma
      +string lemmaLower
      +string kind
      +string phonetic
      +string pos
      +string meaningPrimary
      +string meaningSource
      +bool meaningEditedByUser
      +string[] surfaces
      +Example[] examples
      +ReviewState review
      +string levelAtCapture
    }
    class Example {
      +int id
      +int wordItemId
      +string sentenceText
      +string normHash
      +string highlightSurface
      +int highlightStart
      +int highlightLen
      +bool isTruncated
      +int seq
      +SourceRef source
      +string capturedAt
    }
    class SentenceEntry {
      +int itemId
      +string text
      +string normHash
      +string translation
      +Structure structure
      +string structureStatus
      +string[] grammarTags
      +SourceRef source
      +ReviewState review
    }
    class Structure {
      +string spine
      +Clause[] clauses
      +string[] modifiers
      +string[] notes
    }
    class ReviewState {
      +string state
      +int stepIndex
      +string dueDay
      +int reviewCount
      +int consecutiveGood
      +int consecutiveForget
      +int mastery
      +bool stubborn
      +string masteredAt
      +int probeIndex
    }
    class SourceRef {
      +int id
      +string url
      +string title
      +string siteDomain
    }
    class Rating {
      +string value
      +int elapsedMs
      +string queue
    }
    class Mutation {
      +string mutationId
      +string op
      +json payload
      +string capturedAt
      +string clientId
    }
    class ScheduleResult {
      +ReviewState next
      +string dueBefore
      +string dueAfter
      +bool loopToday
      +bool stubbornChanged
    }

    class WordRepo {
      +upsertMinimal(lemma, kind, level) UpsertResult
      +appendExample(itemId, ex) AppendResult
      +search(query, filter) Page~WordEntry~
      +softDelete(itemId)
      +restore(itemId)
    }
    class SentenceRepo {
      +upsert(text, source, translation) UpsertResult
      +updateStructure(itemId, structure, status, promptVersion)
      +search(query, filter) Page~SentenceEntry~
    }
    class ReviewScheduler {
      +rate(state, rating, stepTable, rules) ScheduleResult
      +isStubborn(state, rules) bool
      +computeMastery(state, rules) int
    }
    class QueueBuilder {
      +build(dayKey, quotas, rules) ReviewQueue
      +remainingAfterQuota(dayKey) QuotaSnapshot
    }
    class MutationService {
      +apply(Mutation) MutationResult
      +applyBatch(Mutation[]) MutationResult[]
    }
    class SnapshotService {
      +readingSnapshot(sinceSeq) Snapshot
      +nextChangeSeq() int
    }
    class AiService {
      +wordMeanings(WordQuery[]) MeaningResult[]
      +sentenceStructure(text, level) Structure
      +testConnection() ConnResult
      +dailyQuotaLeft() int
    }
    class TranslationOrchestrator {
      <<extensionSide>>
      +translateBatch(paragraphs, targetLang) Result[]
      +status() ChannelStatus
    }
    class AnnotationEngine {
      <<pureEngine>>
      +buildCandidates(paragraph, levelPack, snapshot) Candidate[]
      +select(candidates, density, limits) Selection
      +scoreSentence(sentence, weights) int
    }

    WordEntry "1" --> "*" Example
    WordEntry "1" --> "1" ReviewState
    SentenceEntry "1" --> "1" ReviewState
    SentenceEntry "1" --> "0..1" Structure
    Example "*" --> "1" SourceRef
    SentenceEntry "*" --> "1" SourceRef
    WordRepo ..> WordEntry : manages
    SentenceRepo ..> SentenceEntry : manages
    MutationService ..> WordRepo
    MutationService ..> SentenceRepo
    ReviewScheduler ..> ScheduleResult : returns
    QueueBuilder ..> ReviewState : reads
    AiService ..> Structure : produces
    AnnotationEngine ..> WordEntry : reads snapshot
    TranslationOrchestrator ..> SourceRef : uses domain only
```

### 4.5 数据目录、备份与迁移

| 项 | 约定 |
| --- | --- |
| 数据目录（默认） | `%LOCALAPPDATA%\EnglishReader\data\`，用户可在设置中改（FR-24.5），变更后旧目录**不自动搬迁**（提示用户自行拷贝，避免半迁移状态）。 |
| 引导配置 | `%APPDATA%\EnglishReader\config.json`（数据目录路径、监听端口、日志级别）—— 放在数据目录之外，才能支持"数据目录可移动"。 |
| 目录内容 | `er.sqlite` + `er.sqlite-wal` + `er.sqlite-shm`、`logs/`、`backups/`、`packs-custom/`、`packs/`（内置包解出副本）。 |
| 崩溃安全 | WAL + `synchronous=NORMAL` + 所有写走事务；启动时若检测到 `-wal` 存在且上次未正常关闭，执行 `PRAGMA integrity_check(1)`，失败则引导从 `backups/` 恢复（不静默清空，PRD 流程 2 异常）。 |
| 手工备份（P0） | 设置页「打开数据目录」+ 文案说明"整体拷贝该目录即备份"；提供按钮执行 `VACUUM INTO backups/er-backup-<ts>.sqlite`（在线一致快照，不停服务）。 |
| 自动备份（P2） | 每日一次 `VACUUM INTO`，保留最近 7 份；表 `backup_runs` 已就位。 |
| 逻辑导出（P1） | `er-export-<ts>.json`（schemaVersion、导出时间、words/sentences/sources/reviews/标签、**不含 Key、不含 token**）。P0 只留 schema 与代码路径。 |
| 迁移策略 | 只前向；每支迁移必须自带"新库直建"与"旧库升级"两条 CI 用例；迁移前自动 `VACUUM INTO backups/pre-migration-<version>.sqlite`。 |
| 清空数据 | FR-24.6：二次确认 + 输入确认词 → 删除全部表行 + 清空 `packs-custom` + 清空 `ai_cache` + 删除 `outbox`（扩展侧需单独操作）；保留 `sync_clients` 与否：**保留**（否则用户要重新配对，体验差），并在文案中说明。 |

---

## 5. 本机接口契约（回环 HTTP API）

### 5.1 传输与安全基线

| 项 | 规定 |
| --- | --- |
| 协议 | 仅 `http://127.0.0.1:<port>`，无 TLS（回环，TLS 反而增加证书信任问题）。 |
| 监听 | `TcpListener::bind("127.0.0.1:47100")`，失败则 `+1` 最多到 47109。 |
| 认证 | `Authorization: Bearer <token>`（token = 32 字节随机数，base64url 43 字符）。除 `/v1/health` 与 `/v1/pair/claim` 外**全部**要求 token。 |
| 强制自定义头 | 所有 `/v1/*`（含 health）要求 `X-ER-Client: ext/<version>`；缺失直接 400。**非简单请求头 ⇒ 必然触发 CORS 预检**，浏览器会先发 `OPTIONS`，服务端按 Origin 白名单决定是否放行 —— 这是阻断网页脚本的核心手段。 |
| Origin 校验 | ① 无 `Origin` 头（本机工具/curl）→ **拒绝**（除 `/v1/health` 也要求头，但允许无 Origin 的 health 仅返回版本号）；② `Origin` 必须**精确等于**配对时记录的 `client_origin`（`chrome-extension://<id>`），或与 `AGR-ALLOWED_EXT_ID` 白名单匹配；③ 显式拒绝 `Origin: null`、`http(s)://*`、`file://`、`moz-extension://`。 |
| CORS | **不使用通配**。`Access-Control-Allow-Origin` 只回显被允许的精确 Origin，`Vary: Origin`，`Access-Control-Allow-Headers: authorization, content-type, x-er-client`，`Access-Control-Allow-Methods: GET, POST`，`Access-Control-Max-Age: 600`，**不允许 credentials**（不使用 Cookie，结构性免疫 CSRF）。 |
| Host 头校验 | 必须等于 `127.0.0.1:<port>` 或 `localhost:<port>`，否则 403（防 DNS rebinding：攻击者域名解析到 127.0.0.1 时 Host 头仍是其域名）。 |
| 防 DNS rebinding | Host 校验 + Origin 白名单 + 自定义头三件套；不响应任何 `Host` 为域名的请求。 |
| 请求体限制 | `DefaultBodyLimit` = 1 MiB；仅接受 `Content-Type: application/json`（或 `application/json; charset=utf-8`）；非 JSON → 415。 |
| 响应 | `Cache-Control: no-store`；`X-Content-Type-Options: nosniff`；错误体不泄露内部堆栈（堆栈只进本地日志）。 |
| 限流 | 令牌桶：每 token 60 rps（突发 120）；全局 200 rps；`/v1/ai/*` 另有并发信号量（见 §9）。超限 → 429 + `Retry-After`。 |
| 版本握手 | `/v1/health` 返回 `apiVersion`、`appVersion`、`minExtensionVersion`；扩展若 `extVersion < minExtensionVersion` 或 `apiVersion` 主版本不匹配 → 连接态转"连接异常（版本不符）"，不再提交数据（PRD FR-23 边界）。 |
| 时间 | 服务端时间由 `/v1/health` 返回 `serverTime`，扩展用于校准"入库时间取桌面端接收时间、`capturedAt` 记采集时间"（PRD FR-23 边界）。 |

### 5.2 端点清单

| 方法 | 路径 | 认证 | 用途 |
| --- | --- | --- | --- |
| GET | `/v1/health` | 无（仅需 `X-ER-Client`） | 存活/版本/配对态探测（连接三态的唯一来源） |
| POST | `/v1/pair/claim` | 无（需 `X-ER-Client`） | 用 6 位配对码换取 token，同时**钉住 Origin** |
| POST | `/v1/pair/revoke` | 是 | 扩展主动解绑（清 token） |
| GET | `/v1/snapshot` | 是 | 阅读快照（等级/密度/开关/已入库 & 顽固词索引/释义），支持 `since=<seq>` 增量 |
| POST | `/v1/mutations` | 是 | **唯一的写入入口**（批量、幂等），承载 `word.add` / `example.append` / `sentence.add` / `undo` / `setting.set`（阅读偏好回写，见 §12.4） |
| POST | `/v1/ai/word-meanings` | 是 | 词义批量补全（≤20 词/请求） |
| POST | `/v1/ai/sentence-structure` | 是 | 难句结构拆解 |
| GET | `/v1/ai/status` | 是 | AI 是否可用 / 模型名 / 今日剩余次数（扩展用于决定走"本地释义"还是"AI 释义"） |
| POST | `/v1/ai/translate` | 是 | **可选**兜底翻译（`settings.ai.useForFallbackTranslate` 默认 `false`，仅作为 §8.2 降级链第 ③ 级；不被用作主翻译通道） |

> **不提供的端点**（有意为之）：桌面端 UI 相关的一切（走 Tauri command）；机器翻译（P0 翻译只在扩展侧，见 §8.1）；任意 SQL/文件读取；远程配置下发。

### 5.3 请求/响应契约

统一响应包：

```json
// 成功
{ "ok": true, "data": { } }
// 失败
{ "ok": false, "error": { "code": "ER-1001", "message": "未授权：token 无效或已撤销", "details": [] } }
```

#### GET /v1/health

```json
// 200
{ "ok": true, "data": {
  "apiVersion": "1.0",
  "appVersion": "0.1.0",
  "minExtensionVersion": "0.1.0",
  "paired": true,
  "serverTime": "2026-12-17T21:04:05+08:00"
} }
```

#### POST /v1/pair/claim

```json
// 请求
{ "code": "482913", "clientName": "Chrome Extension", "clientVersion": "0.1.0" }
// 200
{ "ok": true, "data": {
  "token": "0mFq...43chars",
  "clientId": "c_7f3a1b2e",
  "apiVersion": "1.0",
  "appVersion": "0.1.0"
} }
```
规则：配对码 6 位数字、桌面端生成、TTL 5 分钟、**一次性**（用后即失效）、服务端只存 `sha256(code)`；连续 5 次错误 → 冷却 60 秒；`client_origin` 由服务端从请求头取（**客户端不可伪造**）。token 明文只在响应里出现一次，桌面端只存 `sha256(token)`。

#### GET /v1/snapshot?since=0

```json
// 200（首次全量：since 缺省或 0）
{ "ok": true, "data": {
  "seq": 10482,
  "reading": { "level": "L2", "density": "standard",
               "flags": { "annotate": true, "annotateSentences": true,
                          "markInLibrary": true, "markStubborn": true, "phraseFirst": true },
               "levelPackVersion": "2026.1" },
  "vocab": { "packVersion": "2026.1" },
  "words": [
    { "lemma": "subsidy", "kind": "word", "stubborn": true, "mastery": 42,
      "exampleCount": 3, "meaning": "补贴；补助金", "meaningSource": "ai", "status": "in_library" }
  ],
  "deleted": [ { "lemma": "obsolete", "kind": "word" } ],
  "truncated": false
} }
```
- 增量语义：`since=<上次seq>` 返回 `change_seq > since` 的条目；`deleted` 为软删除的 lemma 列表（用于扩展移除"已入库样式"）。
- 体积保护：单次最多 5000 条，超出时 `truncated: true` + 返回本次 `seq` 游标，扩展继续拉取；响应由 tower-http `CompressionLayer` 压缩。
- **快照只含阅读所需字段**（不含复习日志、日志明细、URL 列表），最小化暴露面。

#### POST /v1/mutations

```json
// 请求（1..200 条；扩展直写时用 1 条，队列排水时批量）
{ "clientId": "c_7f3a1b2e", "mutations": [
  { "mutationId": "9f1c4d2a-6c33-4f0a-9f0e-1a2b3c4d5e6f",
    "op": "word.add",
    "capturedAt": "2026-12-17T21:02:11+08:00",
    "payload": {
      "lemma": "subsidy", "surface": "subsidies", "kind": "word", "level": "L2",
      "concept": { "phonetic": "/ˈsʌbsədi/", "pos": "n", "meaningZh": "补贴；补助金", "meaningSource": "data_pack" },
      "example": {
        "sentenceText": "The government's subsidy scheme has drawn criticism from critics who argue that it distorts markets.",
        "highlightSurface": "subsidy", "highlightStart": 20, "highlightLen": 7,
        "isTruncated": false, "prevSentence": null
      },
      "source": { "url": "https://www.economist.com/…", "title": "…", "siteDomain": "economist.com" }
    } },
  { "mutationId": "b1a0…", "op": "sentence.add", "payload": {
      "text": "Had the bill passed, it would have forced …", "translation": "如果该法案通过……",
      "translationSource": "google-gtx", "prevSentence": "…", "level": "L2",
      "source": { "url": "https://…", "title": "…", "siteDomain": "economist.com" }
  } }
] }

// 200
{ "ok": true, "data": { "results": [
  { "mutationId": "9f1c…", "ok": true, "code": "ER-0000",
    "data": { "itemId": 1284, "wasCreated": true, "exampleAdded": true,
              "deduped": false, "exampleCount": 1, "visibleExampleCount": 1,
              "meaningApplied": true } },
  { "mutationId": "b1a0…", "ok": true, "code": "ER-0000",
    "data": { "itemId": 86, "wasCreated": true, "deduped": false, "structureStatus": "none" } }
] } }
```

**幂等与去重语义（与 PRD 对齐）**

| 情况 | 桌面端行为 |
| --- | --- |
| `mutationId` 已在 `processed_mutations` | 直接回放 `result_json`，`deduped: true`；**不产生任何写入**（AC-01.2 / AC-23.2） |
| 词已存在（`lemma_lower+kind+lang` 命中活行） | 不新建 item，只处理例句；`wasCreated: false` |
| 例句 `norm_hash` 已存在 | `exampleAdded: false`，`exampleCount` 返回现有数量，`deduped: true` |
| 例句数将超 20 | 新增成功，最早的 1 条 `is_hidden=1`，结果里 `overflow: true`（UI 提示清理） |
| `op: "undo"` | 按 `mutationId` 反查：若该 mutation 新建了 item 且无其他例句/日志 → **硬删除**；若只追加例句 → 删除该例句（`seq` 重排）；`setting.set` 的 undo 不支持（返回 `ER-1009`） |
| `op: "setting.set"` | `payload={key, value}`，**仅接受白名单键**（`level.current`、`annotation.density`、`annotation.boldMode`；其余键 → `ER-1007`）。语义：写入 `settings` 表 + 推进 `change_seq`（使下次快照带上新值）；`value` 按 schema 校验，非法值 → `ER-1007`；重复提交回放幂等 |
| 未知 `op` | 整体 422（`ER-1007`）+ `details[{index, field, reason}]`；**批量中其他 op 不执行**（全批原子） |
| 批内 `mutationId` 重复 | 第二条视为幂等回放 |

#### POST /v1/ai/word-meanings

```json
// 请求（≤20 词；超出 → 422 ER-1007，属请求形态错误，不是业务态）
{ "level": "L2", "items": [
  { "lemma": "red tape", "kind": "phrase", "pos": null, "context": "…cut through red tape…" },
  { "lemma": "distort", "kind": "word", "pos": "v", "context": "…it distorts markets." }
] }
// 200（业务成功）
{ "ok": true, "data": { "status": "done", "items": [
  { "lemma": "red tape", "ipa": "/ˌred ˈteɪp/", "pos": "n.", "meaningZh": "繁文缛节", "confidence": 0.92 },
  { "lemma": "distort", "ipa": "/dɪˈstɔːt/", "pos": "v.", "meaningZh": "扭曲；使失真", "confidence": 0.95 }
], "cached": 1, "usedRequests": 1, "dailyRemaining": 298 } }
// 200（业务失败：未配 AI / 额度用尽 / 上游错 / 超时 —— 一律 200 + status）
{ "ok": true, "data": { "status": "degraded", "errorCode": "ER-1011", "retryable": false,
                        "items": [], "dailyRemaining": 0, "message": "未配置 AI 模型" } }
```

#### POST /v1/ai/sentence-structure

```json
// 请求
{ "level": "L2", "text": "Had the bill passed, it would have forced companies to disclose …",
  "translation": "如果该法案通过，它将强制公司披露……" }
// 200（业务成功）
{ "ok": true, "data": { "status": "done", "structure": {
    "spine": "it would have forced companies to disclose",
    "clauses": [
      { "type": "conditional_inversion", "text": "Had the bill passed", "note": "省略 if 的虚拟条件倒装" },
      { "type": "infinitive", "text": "to disclose", "note": "宾语补足语" }
    ],
    "modifiers": [],
    "notes": ["Had the bill passed = If the bill had passed"],
    "tags": ["inversion", "subjunctive"]
  }, "cached": false, "model": "deepseek-chat",
  "promptVersion": "sentence-structure.v1#a1b2c3" } }
// 200（业务失败示例：AI 返回结构不合约定且修复重试后仍失败）
{ "ok": true, "data": { "status": "degraded", "errorCode": "ER-1013", "retryable": true,
                        "structure": null, "rawText": "…（去 markdown 包裹后的纯文本，供降级展示）…" } }
```

**统一 AI 失败契约（口径唯一，全文一致）**

> **`/v1/ai/*` 的业务态一律 HTTP 200**，用 `data.status` + `data.errorCode` 表达；**只有传输/鉴权/请求形态错误**（`ER-1001`、`ER-1004`、`ER-1005`、`ER-1006`、`ER-1007`、`ER-1010`、`ER-1015`）才用 4xx/5xx。因此 §5.4 表中 `ER-1011/1012/1013/1014` 的 HTTP 列为 **200（业务态）**，`ER-1014` 仅在"扩展自己的 fetch 超时"这种纯客户端情形下由客户端本地判定为同一码。

| `data.status` | `data.errorCode` | `retryable` | 扩展行为（分支依据） |
| --- | --- | --- | --- |
| `done` | — | — | 使用结果；写本地缓存 |
| `degraded` | `ER-1011` AI 未配置 | `false` | **不重试**；切本地词表释义 / 展示"去桌面端配置"；本次会话后续词义请求直接跳过 AI 路径（避免重复往返） |
| `failed` | `ER-1012` 日额度用尽 | `false` | **不重试**；提示"今日 AI 额度已用完"；当日后续请求直接走降级（可在 `chrome.storage.session` 记 `aiExhaustedDay`） |
| `failed` | `ER-1013` 上游错误 | `true`（仅 5xx/网络型）/ `false`（4xx/模型名错/Key 无效型） | `retryable=true` → 自动重试 ≤1 次（退避 1s）；`false` → 不重试，展示可操作原因并允许用户手动"重试" |
| `failed` | `ER-1014` AI 超时 | `true` | 自动重试 ≤1 次；仍失败 → 展示"超时，点击重试"（用户手动重试不再自动带退避） |
| `failed` | `ER-1013` 且 `rawText` 非空（拆解格式修复失败） | `false` | **降级展示** `rawText` 纯文本拆解（PRD FR-05 边界），不报错、不空白 |
| 非 200 且 `ok:false` | `ER-1001/1004/1005/1006/1007/1010/1015` | — | 走 §5.4 传输层处置（重新配对 / 提示升级 / 拆小批量 / 退避 / 记 traceId） |

扩展侧超时设置：对 `/v1/ai/*` 的 `fetch` 超时 = 服务端 `aiTimeoutMs + 5000ms`（默认 25s），避免"服务端已超时但客户端先断"的双重判定。

### 5.4 错误码表

| code | HTTP | 语义 | 调用方处置 |
| --- | --- | --- | --- |
| `ER-0000` | 200 | 成功 | — |
| `ER-1001` | 401 | token 缺失/无效/已撤销 | 扩展转"连接异常-需重新配对"，暂停提交 |
| `ER-1002` | 401 | 配对码错误 | UI 提示重试（计数 5 次冷却） |
| `ER-1003` | 401 | 配对码过期/已使用 | 提示重新在桌面端生成 |
| `ER-1004` | 426 | 版本不兼容（apiVersion 主版本不符 / 扩展过旧） | 提示升级，停止提交 |
| `ER-1005` | 403 | Origin 不在白名单 / Host 非法 | 断开连接，记安全日志 |
| `ER-1006` | 413 | 请求体超限 | 扩展拆小批次重试 |
| `ER-1007` | 422 | 载荷校验失败（附 `details`） | 条目转 `failed`，不自动重试 |
| `ER-1008` | 404 | 资源不存在 | 当作已删除处理 |
| `ER-1009` | 409 | 冲突（如 undo 时状态已变） | 提示用户，保留原状 |
| `ER-1010` | 429 | 限流（本机 API 令牌桶） | 按 `Retry-After` 退避 |
| `ER-1011` | **200（业务态）**`data.status=degraded` | AI 未配置 | 扩展降级为本地词表释义，**不重试**，本次会话跳过 AI 路径 |
| `ER-1012` | **200（业务态）**`data.status=failed` | AI 每日请求上限用尽 | 提示"今日 AI 额度已用完"，**不重试**，当日走降级 |
| `ER-1013` | **200（业务态）**`data.status=failed` | AI 上游错误（含结构化修复失败） | 看 `retryable`：5xx/网络型重试 ≤1 次；4xx 型不重试、展示原因；带 `rawText` 时降级展示 |
| `ER-1014` | **200（业务态）**`data.status=failed` | AI 超时（服务端等待上游超 20s） | `retryable=true`，自动重试 ≤1 次后转手动重试；扩展 fetch 自身超时也归一为本码 |
| `ER-1015` | 500 | 内部错误 | 本地日志记 traceId，UI 展示 traceId；可重试 1 次 |

> `ER-1011`~`ER-1014` **在 `/v1/ai/*` 上永远是 HTTP 200 + `data.status`/`data.errorCode`**；它们不会以 412/429/502/504 的形式出现在这些端点上。其它端点（`/v1/mutations`、`/v1/snapshot`、`/v1/health`）仍按下表的 4xx/5xx 语义（其中 `ER-1010` 在非 AI 端点表示本机限流 429）。

### 5.5 配对流程与凭证存储

```mermaid
sequenceDiagram
    autonumber
    actor U as 用户
    participant D as 桌面端(设置页)
    participant S as 桌面端 core (DB+secrets)
    participant E as 扩展(侧边栏 配对输入)
    participant SW as 扩展 service worker

    U->>D: 点击「连接浏览器扩展」
    D->>S: 生成 6 位配对码 + 5min TTL
    S->>S: app_secrets['pair_code_hash'] = sha256(code)
    D-->>U: 展示配对码（大号等宽，5 分钟有效）
    U->>E: 在扩展中输入 6 位码
    E->>SW: {type:'pair:claim', code}
    SW->>S: POST /v1/pair/claim {code, clientName, clientVersion}
    S->>S: 常量时间比对 sha256(code)，校验 TTL 与冷却
    alt 校验通过
      S->>S: 生成 token(32B) → sync_clients{token_hash, client_origin=Origin头}
      S->>S: 删除 pair_code（一次性）
      S-->>SW: 200 {token, clientId, apiVersion}
      SW->>SW: 写 chrome.storage.local['er.auth.token']
      SW-->>E: 配对成功 → 触发首次快照拉取 + outbox 排水
      SW->>S: GET /v1/snapshot?since=0
    else 校验失败
      S-->>SW: 401 ER-1002/ER-1003
      SW-->>E: 显示错误 + 剩余尝试次数提示
    end
```

| 凭证 | 存哪 | 形式 |
| --- | --- | --- |
| AI API Key | Windows Credential Manager（service `com.englishreader.desktop`，account `ai.api_key`） | 明文由系统保护；SQLite 只存 `settings.ai.masked = "••••1234"`、`hasKey = true` |
| 扩展 token | 扩展 `chrome.storage.local['er.auth.token']` | 明文（浏览器扩展沙箱内）；桌面端只存 `sha256` |
| 配对码 | 桌面端 `app_secrets` | 仅哈希 + 过期时间，**不落日志、不回显** |
| 日志 | `logs/app-*.log` | 经 redaction Layer：任何 `Bearer xxx`、`api_key=x`、`sk-…` 形态一律替换为 `***` |

### 5.6 Tauri Commands 与 HTTP 的边界

| 用途 | 走哪 | 理由 |
| --- | --- | --- |
| 桌面端 UI 的一切（列表、卡片、评分、设置、导出） | **Tauri command**（`invoke`） | 同进程内存调用，无 token/CORS 负担；类型由 `invoke.ts` 手写封装 + 契约测试 |
| 扩展的一切（快照、写入、AI 代理） | **HTTP** | 扩展与桌面端不同进程，只能用回环 HTTP |
| 业务逻辑 | **共享同一 `services::*` 层** | 绝不允许"HTTP handler 里写一套、command 里写另一套" |
| 参数校验 | 两侧各自薄校验后调用同一 service | `commands/*.rs` 与 `api/handlers/*.rs` 都只做"取参 → 校验 → 调 service → 包响应" |
| 事件推送 | 桌面端变更后**不主动推**给扩展（无 WebSocket / SSE） | PRD FR-23.6 明确 P0 单向 + 只读快照；扩展在页面加载 / 用户点"刷新状态"时拉取。**预留**：未来可加 `GET /v1/events`（SSE）长轮询端点，路由与鉴权已就位 |

---

## 6. 扩展架构

### 6.1 manifest 权限（最小集）

```jsonc
{
  "manifest_version": 3,
  "name": "外刊学习助手",
  "version": "0.1.0",
  "minimum_chrome_version": "110",
  "permissions": [
    "storage",        // chrome.storage.local：token 与小配置
    "sidePanel",      // 侧边栏常驻学习面板（FR-22 入口）
    "alarms"          // 缓存清理 / 连接状态定期复核（不被 SW 回收影响）
  ],
  "host_permissions": [
    "https://translate.googleapis.com/*",                  // 翻译通道①（可替换，配置在数据包）
    "https://api-edge.cognitive.microsofttranslator.com/*", // 翻译通道②
    "https://edge.microsoft.com/*"                          // 通道② 鉴权 token
  ],
  "content_scripts": [{
    "matches": ["https://*/*"],
    "exclude_matches": ["https://*.google.com/*", "https://*.bing.com/*"],
    "js": ["content-scripts/content.js"],
    "run_at": "document_idle",
    "all_frames": false
  }],
  "optional_host_permissions": ["https://*/*", "http://127.0.0.1/*"],  // P1 自定义通道
  "side_panel": { "default_path": "sidepanel.html" },
  "action": { "default_popup": "popup.html" },
  "options_page": "options.html",
  "background": { "service_worker": "background.js", "type": "module" },
  "content_security_policy": {
    "extension_pages": "script-src 'self'; object-src 'none'; frame-src 'none'"
  }
}
```

**权限理由与拒绝项**

| 权限 | 为什么需要 | 备注 |
| --- | --- | --- |
| `storage` | token、连接态、轻量设置 | 重数据（队列/缓存）走 IndexedDB，不需要 `unlimitedStorage` |
| `sidePanel` | PRD §7.1 侧边栏入口 | MV3 官方能力，替代 Page Action |
| `alarms` | 定时清缓存、定期复核连接（SW 会被回收） | 不常驻轮询 |
| `host_permissions`（3 个） | 免费翻译通道请求（跨域必须） | 端点来自数据包，变更需发版（P1 可改 `optional_host_permissions`） |
| `content_scripts` `https://*/*` | PRD Q-6 默认决策：所有英文页面生效 | 加"本页禁用"开关 + P1 白名单模式 |
| **不需要** `tabs` | 页面 URL/标题由 content script 通过消息上报 | 减少权限也能减少弹窗审查阻力 |
| **不需要** `scripting` | 注入由 manifest 声明式完成；`chrome.scripting` 仅在"用户手动对当前页启用"时需要 → **P1 需要时再申请** | 减少权限面；T25 的注入方案不依赖它 |
| **不需要** `cookies` / `webRequest` / `history` / `bookmarks` / `identity` | 与产品目标无关，**永不申请** | 隐私承诺（FR-24）的可验证点 |
| **不需要** `unlimitedStorage` | IndexedDB 配额足够（50MB 缓存在 Chrome 默认配额内） | 若缓存策略调整再评估 |

> 关于"所有站点注入"的风险控制：content script 只读"疑似正文块"的文本；**绝不读取** `input/textarea/[contenteditable]` 的值，不读表单，不读 Cookie，不读 `localStorage`（PRD FR-24.8）。

### 6.2 各上下文职责

| 上下文 | 职责（做什么） | 不做（避免膨胀） |
| --- | --- | --- |
| **content script** | ① 段落发现与正文识别；② 标注渲染与译文块插入；③ 划词操作条与划句入库；④ 释义卡/难句面板（Shadow DOM）；⑤ 提交 mutations 请求（经 SW）；⑥ 读取快照用于样式判定 | 不直接发跨域网络请求（除白名单外的图/字）；不读写 SQLite；不持有 token（token 只在 SW/`storage`） |
| **service worker** | ① 消息路由与协议校验；② 连接探测与三态维护；③ outbox 排水与退避；④ 翻译 Provider 编排 / 熔断 / 缓存；⑤ 快照拉取与写回 IndexedDB；⑥ 对齐 `alarms` 的定时任务 | 不持有不可重建状态（内存越多，被回收影响越大） |
| **side panel** | 本页状态（等级/连接/**密度三档快速切换**，写同一配置源）、翻译全文/隐藏译文、本页标注词列表（可点 `+`）、暂存队列与同步状态、失败列表重试、今日抽查提示 | 不做设定页的全部内容（放 options） |
| **popup** | 轻量：连接态、等级/**密度三档**快速切换（同上）、翻译全文/标注本页/关闭标注、暂存条数 | 不做长列表 |
| **options** | 等级、**标注密度三档（P0 可写可持久化）**、「按新设置重新标注当前文章」提示、标注本页/关闭标注（单页临时开关，P0）、配对与连接、数据与隐私说明、清空扩展数据；标注独立开关与快捷键（P1） | 不做单词本管理（在桌面端） |

### 6.3 页面注入方式与样式隔离

| 问题 | 方案 |
| --- | --- |
| 浮层（释义卡/难句面板/操作条）如何不被站点 CSS 影响 | 单例 **Shadow DOM host**：`<div id="er-root">` 挂到 `document.documentElement`，`position: fixed; z-index: 2147483000; pointer-events: none`（内部容器 `pointer-events: auto`）。内部用 `shadowRoot.adoptedStyleSheets = [sheet]` 注入样式；不引用任何外部 CSS 文件；不透传 `:host` 样式。 |
| 页面内标注元素如何不被站点 CSS 命中 | **用无样式自定义元素**：`<er-w>`（生词包裹）、`<er-s>`（难句标记）、`<er-t>`（译文块，保留 `data-ext-trans` 属性以满足 PRD FR-03.2）。站点常见的 `span{...}` / `p > *{}` 选择器不会命中它们；再用 critical 内联样式表统一设置 `display: inline/block` 与 `all: unset` 类规则。 |
| 如何不破坏 `<a>` / `<em>` / `<code>` 语义 | 只在**文本节点**层面包裹（TreeWalker），不对元素本身做替换；`<code>/<pre>/<kbd>/<samp>` 子树整体跳过；`<a>` 内的包裹保持点击穿透（`<er-w>` 不拦截事件，除非按住修饰键或处于浮动模式）。 |
| 如何不改变行高 / 不产生重排（AC-04.3） | `<er-w>` 使用 `display:inline; font-size:inherit; line-height:inherit; vertical-align:baseline`；**"加粗"用 `text-shadow: 0 0 .35px currentColor` 视觉模拟**（不改字宽 ⇒ 不触发重排），配 `text-decoration: underline dashed; text-underline-offset: 2px`。设置项 `annotation.boldMode`：`visual`（默认）/ `weight`（真 `font-weight:600`，可能引起轻微重排，需用户显式开启）。见 ADR-05。 |
| 已入库 / 顽固词的样式优先级 | 优先级栈（高→低）：`顽固词` > `已入库` > `普通生词`。实现为 `data-er-k` 取值为 `stubborn` / `lib` / `new`，样式由 `<er-w>[data-er-k="stubborn"]` 等属性选择器决定；顽固词额外带 `data-er-badge="×N"`（用 `::after` 文本，不改 DOM 文本）。色盲模式（P1）：不以颜色为主，用下划线型 + `::after` 角标区分。 |
| 一键关闭 / 完整还原（AC-03.2、AC-04.5） | `teardown()`：移除 host + stylesheet；遍历 `querySelectorAll('er-w,er-s,er-t')` → `el.replaceWith(...el.childNodes)`（unwrap），文本逐字符还原为原文本节点；再校验 `document.body.innerText` 与注入前快照一致（开发期断言）。**不使用 `innerHTML` 存原文**（避免 XSS 与体积膨胀）。 |

### 6.4 动态页面、SPA 与调度

| 机制 | 约定 |
| --- | --- |
| 首次处理时机 | `document_idle` 后 → `requestIdleCallback`（timeout 300ms）中执行段落发现与首屏标注。**不阻塞** `load` 之后的任何首屏渲染。 |
| 段落发现 | 主策略：正文容器启发式（`article`/`main` 优先 + 文本密度 + 段落数阈值），叠加**站点适配器**（6 个目标站的已知选择器，见 `site/known-sites.ts`）。失败时回退到"所有 `p/h1-h3/li/blockquote` 且文本 ≥ 80 字符"，仍失败 → 侧边栏提示"未识别到正文，可手动选段"（PRD 流程 1）。 |
| MutationObserver | 只监听 `childList` + `subtree`（**不监听 `characterData`/`attributes`**，减少噪声）；自身插入的节点以 `node.dataset.erOwned` 标记，回调里直接跳过；**防抖 400ms**（trailing）+ 单次回调最多入队 200 个新块。 |
| 懒加载/无限滚动 | 新块入队后由 `IntersectionObserver`（`rootMargin: 800px`）决定处理时机；视口内块优先；离屏块仅在用户"翻译全文"或滚动进入时才处理。 |
| 分片预算 | 主线程切片：每帧处理 ≤ 8ms 或 ≤ 12 个块，然后让出（`requestIdleCallback` 或 `setTimeout(0)`）。长文 1 万词标注总预算 ≤ 1.5s（NFR-01）。 |
| SPA 路由切换 | 轮询 `location.href`（`setInterval` 800ms，仅在页面可见时）+ `popstate`/`hashchange` 监听（isolated world 无法监听页面自身的 `pushState` 调用 → 轮询兜底）；URL 变化 → 清空译文块与标注（保留 host）→ 重置站点上下文 → 重新处理。 |
| 页面不可见 | `document.hidden` 时暂停所有处理与渲染，`visibilitychange` 恢复。 |
| 内存保护 | 处理完的块只保留 `WeakSet` 引用；译文/标注数据保存在 content script 的 `Map<Element, Record>`（用 `WeakMap` 避免长文泄漏）；重复"翻译/取消"10 次不累积（AC-03.6）。 |

### 6.5 内容脚本 ↔ background 消息协议

所有消息：`{ v: 1, type, reqId, payload }` → 响应 `{ reqId, ok, data?, error? }`（`error` 用 §5.4 同一套错误码）。`reqId` 由发送方生成（uuid），SW 侧 10s 超时。

| 方向 | type | payload | 响应 |
| --- | --- | --- | --- |
| content → SW | `conn.state` | `{}` | `{ state: 'connected' \| 'disconnected' \| 'error', reason?, appVersion?, port? }` |
| content → SW | `snapshot.get` | `{ force?: boolean }` | `{ snapshot, fromCache: boolean, staleSince? }` |
| content → SW | `trans.translate` | `{ items: [{id, text}], targetLang, mode }` | `{ results: [{id, text?, error?, cached, provider}], status }` |
| content → SW | `trans.cacheClear` | `{}` | `{ ok, clearedEntries }` |
| content → SW | `ingest.word` | `{ lemma, surface, kind, concept?, example, source }` | `{ status: 'written' \| 'queued' \| 'duplicate', itemId?, exampleCount?, queuedId? }` |
| content → SW | `ingest.sentence` | `{ text, translation?, prevSentence, source }` | `{ status, itemId?, queuedId? }` |
| content → SW | `ingest.undo` | `{ mutationId }` | `{ status: 'reverted' \| 'queued' \| 'failed' }` |
| content → SW | `ai.meanings` | `{ items: [{lemma, kind, pos, context}], level }` | `{ status: 'done'\|'degraded'\|'failed', items?, errorCode?, retryable? }`（`ER-1011` → 扩展走本地释义，不重试） |
| content → SW | `ai.structure` | `{ text, translation?, level }` | `{ status: 'done'\|'degraded'\|'failed', structure?, errorCode?, retryable?, rawText? }` |
| content → SW | `page.context` | `{ url, title, level?, wordCount }` | `{ ok }`（供侧边栏展示） |
| SW → content | `annot.render` | `{ snapshotSeq }` | — |
| SW → content | `annot.clear` / `trans.clear` / `trans.toggle` | `{}` | — |
| SW → content | `settings.changed` | `{ changedKeys }` | — |
| sidepanel/popup → SW | `outbox.list` | `{ limit? }` | `{ total, failed: [...], nextRetryAt? }` |
| sidepanel/popup → SW | `outbox.retry` | `{ mutationId? }` | `{ ok }` |
| sidepanel → SW | `pair.claim` | `{ code }` | `{ ok }` / error |

约束：content script **不直接 `fetch` 127.0.0.1**（token 只在 SW）；SW 是唯一出网口（翻译 + 回环 API）。这样只需在 SW 一处做鉴权、限流与错误归一化。

### 6.6 存储选型：IndexedDB vs chrome.storage

| 数据 | 存储 | 理由 |
| --- | --- | --- |
| outbox 暂存队列（≤2000 条，含 payload） | **IndexedDB**（store `outbox`，keyPath `queueId`，索引 `status`、`createdAt`） | 体积可达 MB 级；需按 `status`/时间排序遍历；`chrome.storage.local` 整体读写 JSON，2000 条大对象每次全量序列化代价高 |
| 阅读快照（lemma → 状态/释义） | **IndexedDB**（`snapshot`，单条大对象 + `seq`） | 数千到上万条 lemma，需要部分查询（按 lemma 直查） |
| 翻译缓存（≤5 万条 / 50MB） | **IndexedDB**（`trans_cache`，索引 `lastAccessedAt` 做 LRU） | 明确超出 `chrome.storage.local` 的合理范围 |
| 本地 AI 结果缓存（降级时兜底） | IndexedDB（`ai_cache_local`） | 同上 |
| token、连接态、等级/密度缓存、UI 偏好 | **`chrome.storage.local`** | 小、SW 冷启动可同步读（`storage.local.get` 比打开 IDB 快）；且 `storage.onChanged` 可做多上下文广播 |
| 会话级临时态（当前页序号、翻译进行中标记） | `chrome.storage.session`（或内存，可丢） | 可丢数据不入库 |

IndexedDB 访问统一走 `store/idb.ts` 的薄封装（`get/put/delete/iterate/transaction`），支持 **schema 版本 + 升级迁移**；每次写 `outbox` 与"提交成功"必须在**同一 IDB 事务**内完成（出队与状态更新原子化，避免重复提交/丢失）。

---

## 7. 标注引擎

### 7.1 处理管线与库选型

| 步骤 | 方案 | 评估与理由 |
| --- | --- | --- |
| 段落/句/词切分 | **`Intl.Segmenter`**（`granularity: 'sentence'` 与 `'word'`，locale `en`，取 `index` 与 `isWordLike`） | Chrome 87+ 原生支持，**0 字节引入**，Chrome 110+（目标下限）完全可用。**否决** `compromise`（~250KB，标注用不到其句法树）、`wink-nlp`（~1MB+模型）、`sbd`/`sentence-splitter`（额外依赖且收益低于原生）。风险：Segmenter 对缩写（U.S.、Inc.）的切分可能偏保守 → 用"缩写白名单 + 后处理合并"补齐（约 40 行规则，配 golden 用例）。 |
| 词形还原（lemmatization） | **数据包驱动**：`morph-map.json`（surface → lemma，覆盖目标词表内的不规则变形与高频派生）+ **规则回退**（后缀剥离，约 3KB 自研，含 -s/-es/-ies/-ed/-ing/-ly/-er/-est + 辅音双写 + y→i） | 本产品的"要不要标"判定只需覆盖**目标词表范围**内的词；字典式映射在该范围内准确率远高于通用 stemmer，且体积可由分片控制（每级分片 ≤ 120KB）。**否决** Porter/Snowball（产出 stem 非 lemma，会把 `analysis`→`analysi` 导致词表对不上）、`wink-pos-tagger`（体积 + 仅需词性时可从数据包直接取 `pos`）。 |
| 短语识别 | **n-gram 查表**：对每段 token 序列构造 n=4→2 的窗口，用 `phrase-index`（HashMap，key = 小写单空格拼接）定位，采用**最长优先 + 不重叠**策略 | 词表外短语库（如 `red tape`、`at odds with`、`in the wake of`）本身是人工/数据包维护的封闭集合，查表即最优；**否决**统计式短语抽取（需要语料与推理成本）。 |
| 句法特征（难句打分） | **规则 + 正则**：从 token 流与标点提取特征（见 §7.4） | P0 不做真实句法分析（无 treebank 模型）；特征规则与权重全部来自 `rules/sentence-weights.json`，可调可不发版 |
| 词典释义 | 分片 `lexicon/lex-{a..z}.json`（按 lemma 首字符分片） | 见 §12.3；按需 `fetch(chrome.runtime.getURL(...))`，内存缓存已加载分片，最多同时缓存 6 片（LRU） |

**许可证评估结论**：`Intl.Segmenter`（运行时内置）、自研规则（本项目自有）、数据包内容（许可登记见 `docs/compliance/vocab-licenses.md`，见 §12.5）。**零 GPL / 零 copyleft 运行时依赖**（扩展侧第三方运行时依赖仅 WXT/Vite 构建产物 + preact + idb，MIT/ISC 系）。

### 7.2 候选词生成与过滤

输入：段落文本 + 当前等级数据包 + 阅读快照（已入库/顽固词/开关）。

```
1. 段落预处理
   a. 取段落纯文本（排除 <code>/<pre>/<script>/<style>/表单元素子树）
   b. 语言判定：拉丁字母占比 ≥ 0.6 且英文停用词命中 ≥ 2 → 判定为英文段落；否则整段跳过（PRD：按文本语言判定，不按域名）
   c. 段落太短（< 24 词）→ 仍处理但上限压缩为 min(3, 上限)
2. 切分
   sentences = Intl.Segmenter('en', sentence)  → 保留 charIndex/charLen
   tokens    = Intl.Segmenter('en', word)      → 仅取 isWordLike，保留 charIndex
3. 逐 token 归一
   raw → 小写 → morph-map 查表 → 未命中则规则回退 → lemma
   标记 token 属性：isCapitalizedMidSentence（专名）、isAllCaps（缩写）、hasDigit、len
4. 排除（命中任一即出局）
   - 停用词表（数据包 stopwords，约 200 词）
   - 专有名词：句中首字母大写且 lemma 不在词表（且该大写形式不在白名单 subtle-caps 表）
   - 全大写缩写（len ≤ 5，如 ARR、CAC）与含数字/货币/单位（$3.2B、T+1、5%）
   - 词长 ≤ 2 或纯符号
   - 命中 known-set：`known-L{当前等级}.json`（累积已知词表）→ 视为"已掌握，不标"
5. 短语优先
   对未被排除的 token 序列做 n=4→2 最长匹配（phrase-index）
   命中 → 生成 phrase 候选（覆盖区间内 token），并把这些 token 从单词候选中剔除
   未命中 → 生成单词候选（每个 token 一个）
6. 已入库 / 顽固词单独成通道（不占生词配额，见 §7.3）
```

### 7.3 打分、密度控制与确定性算法

**A. 生词通道（占配额）**

```
score = w_rarity * rarityNorm(lemma)          // 频档 0-5 归一化，rarityNorm = (5 - band)/5
      + w_morph  * morphologyBonus(lemma)      // 派生/多义/多词性 +1
      + w_len    * lenBonus(lemma)             // 7-12 字符 +0.5，>12 +0.8
      - w_inlib  * (inLibrary ? 1 : 0)         // 已入库→ 走 B 通道，不在此计分（=0 剔除）
权重默认 w_rarity=1.0, w_morph=0.4, w_len=0.3（来自 rules 数据包）
```

**B. 配额与裁剪（deterministic，无随机）**

```
上限 U = ceil(levelTarget * densityScale)          // L2 标准: ceil(8*1.0)=8
下限 L = levelFloor  (L2: 3)                       // 只在段落词数足够时适用
densityScale: light 0.6 / standard 1.0 / strong 1.4
hardCap   = ceil(levelTarget * 1.2)                // PRD AC-09.3：强档 ≤ 10（8*1.2=9.6→10）
U = min(U, hardCap)

排序键（严格定序，保证重复运行结果一致）：
  sortBy( -score, firstCharIndex, lemma, kind )    // kind: phrase 先于 word（同分短语优先）

选取：
  选中 = []
  for c in 排序后候选:
      if len(选中) >= U: break
      if 与任一已选中的位置区间相邻（词距 ≤ 1 个 token）: continue   // 相邻词不连标（PRD §4.2-3）
      if 该 lemma 在本页已标注次数 >= 2: continue                  // 同词前 2 次（PRD FR-04 边界）
      选中 += c; 记录 pageAnnotationCount[lemma] += 1
```

- **相邻判定**：以 token 序号为准，`|c.firstToken - sel.lastToken| <= 1` → 视为相邻（即"紧挨着"与"隔一个词"都跳过）。若因此导致达标数不足下限 L，则**放开"隔一个词"**做第二轮回填（仅当段落词数 ≥ 60 时），仍不放开"紧挨着"。
- **短文章保护**：整页词数 < 150 → 全页生词上限 = 5（PRD FR-04 边界），按 `-score, 段序号, charIndex` 全局排序取前 5。
- **确定性保证**：全流程无随机数、无时间依赖、`sort` 带完整 tie-break 键；同一（段落文本 + 等级包 + 快照 + 密度）→ 输出恒等。CI 用 golden 文件回归（`tests/engine/golden/*.json`）。

**C. 已入库词通道（不占配额，PRD FR-06.4）**

```
候选 = 段落内 lemma 命中 snapshot.words 的 token（含短语）
配额 = 5 个/段（levelPack.limits.maxInLibraryPerParagraph）
排序：stubborn 优先 > mastery 低优先 > firstCharIndex
截断到 5 个；不计入 A 的 U；不受 B 的"相邻不连标"限制（用户最需要看见它们）
```

**D. 顽固词通道（最高优先级，PRD FR-07.3 / 边界）**

```
段落内命中 snapshot.words[stubborn=true] 的 token → 全部标注（不设段内数量上限，不占配额，不进相邻检查）
若 muted_until_day >= today → 该 lemma 跳过（用户"不再提示 7 天"）
```

**E. 层级/密度放置**

| 参数 | 来源 | 默认（L2） |
| --- | --- | --- |
| `levelTarget` | `levels.json` → `annotation.wordsPerParagraph[1]` | 8 |
| `levelFloor` | `levels.json` → `annotation.wordsPerParagraph[0]` | 3 |
| `maxSameWordPerPage` | `levels.json` | 2 |
| `maxInLibraryPerParagraph` | `levels.json` | 5 |
| `shortArticleWords` / `shortArticleLimit` | `levels.json` | 150 / 5 |
| `densityScale` | `settings.annotation.density`（**P0 可调，三档**）+ `levels.json.annotation.densityScale` | `standard` → 1.0（默认）；`light` → 0.6（L2 上限 5）；`strong` → 1.4（L2 上限 8×1.4≈11 → 被 `hardCap=ceil(8×1.2)=10` 截住） |
| `stubborn` 阈值 | `rules/stubborn-rules.json` | 累计忘 3 / 连忘 2 / 掌握度 ≤20 且复习 ≥3 |

### 7.4 难句识别与拆解流程

```
逐句特征（对每个 sentence）：
  len = 词数
  clauses = 从句引导词计数（that/which/who/whom/whose/where/when/while/although/though/
            because/since/if/unless/whether/as/so that/what/how/why，且需后面跟着
            "主语+谓语"形态，用简单规则近似）
  features:
    long25   = len > 25 ? (+2) : 0            ; long40 = len > 40 ? (再 +2) : 0
    clauses2 = clauses >= 2 ? +3 : 0
    parens   = 逗号插入语 / 破折号 / 括号补充 ? +2 : 0
    partic   = 句首或逗号后 V-ing/V-ed 短语 ? +2 : 0
    inversion= 句首否定/Only/Had/Should 倒装 或 形式主语 It is ... that ? +2 : 0
    ellipsis = 省略结构 / 跨段指代(This is why) ? +1 : 0
    oov3     = 本句超纲词 >= 3 ? +2 : 0
  score = Σ features     （权重全部来自 rules/sentence-weights.json）
  候选条件: score >= threshold(默认 5) AND len > minWords(默认 20)

选取:
  每段最多 1 个（取段内最高分；同分取更长者）
  与"生词过密段落"的偏好：若某段生词标注数 == U，则该段难句候选优先级 ×0.5（仅用于排序，不改变阈值）
  全页取 Top M（M = levels.json.annotation.sentencesPerArticle[1]，L2 = 2）
  排序键: (-score, 段序号, 句内 charIndex)
  输出：句子区间 + score + 命中的特征表（用于"为什么标这句"的可解释性，PRD R-09）
```

**拆解流程（点击难句标记）**

1. content script 收集 `{text, translation, level}`；`translation` 先在本地缓存查（同一段落可能已翻译）→ 命中则复用，不重复请求（PRD FR-05.2 "不重复请求"）。
2. 若 `ai.status.configured == false`（扩展缓存或 `/v1/ai/status` 返回）→ **直接渲染降级面板**：原句 + 译文 +（若 `grammar_tags_json` 有数据包给出的标签则显示）+ 文案"未配置 AI，无法生成结构拆解" + `去设置`（唤起桌面端？→ P0 文案引导用户打开桌面端设置页）。
3. 否则 → `POST /v1/ai/sentence-structure`（经 SW）。返回 `status: 'done'` → 渲染结构拆解 + 缓存到 `ai_cache`（桌面端，永久）；`status: 'degraded'/'failed'` → 降级文案 + `重试`。
4. 用户点 `加入难句本` → `sentence.add`；`structure_json` / `structure_status` 随解析结果落库（PRD FR-05.4）。
5. 超长句（> 60 词）：桌面端先按分号/逗号切成 ≤ 3 个 chunk 分别请求（共享一次预算），再合并 `clauses`；超时按 20s（可配）返回 HTTP 200 + `data.status='failed', errorCode='ER-1014', retryable=true`，不写脏数据。

### 7.5 页面标注完整数据流（序列图）

```mermaid
sequenceDiagram
    autonumber
    participant P as 页面 DOM
    participant CS as content script
    participant SW as service worker
    participant IDB as IndexedDB
    participant API as 桌面端 127.0.0.1
    participant MT as 翻译通道

    CS->>SW: content_scripts 加载完成 → conn.state
    SW->>API: GET /v1/health (探测 47100-47109，每个 300ms)
    API-->>SW: {apiVersion, appVersion, paired}
    SW-->>CS: {state: 'connected'}

    CS->>SW: snapshot.get {force:false}
    SW->>IDB: 读 snapshot（若新鲜则直接用）
    alt 需要刷新且已连接
        SW->>API: GET /v1/snapshot?since=<seq>
        API-->>SW: {seq, reading, words[], deleted[]}
        SW->>IDB: 写 snapshot（原子）
    end
    SW-->>CS: {snapshot, fromCache}

    CS->>CS: document_idle → requestIdleCallback 中启动
    CS->>P: 段落发现（启发式 + 站点适配器）
    CS->>CS: Intl.Segmenter 分句/分词 → 归一 → 过滤 → 打分 → 密度裁剪
    CS->>SW: pack.lexicon 需分片 (lex-s.json)
    SW-->>CS: 分片内容（chrome-extension:// URL fetch）
    CS->>P: 包裹 <er-w data-er-k="new|lib|stubborn"> + 插入 <er-s>
    CS->>P: 插入 Shadow DOM host（卡片容器，仅按需渲染）

    Note over CS: 释义缺失且 AI 可用时（批量）
    CS->>SW: ai.meanings {items: ≤20}
    SW->>API: POST /v1/ai/word-meanings
    API-->>SW: status=done items[] | status=degraded/failed + errorCode(ER-1011/1012/1013/1014)
    SW-->>CS: 结果或降级信号
    CS->>P: 更新 <er-w data-er-src="ai|data_pack">

    Note over CS: 用户点「翻译全文」
    CS->>SW: trans.translate {items: 段落分批}
    SW->>IDB: 查 trans_cache(sha256(provider+lang+text))
    alt 全部命中
        SW-->>CS: results(cached=true)，**无网络请求**
    else 存在未命中
        SW->>MT: 批量请求（≤8 段/≤1800 字符）
        MT-->>SW: 译文 | 429 | 5xx
        SW->>IDB: 写入缓存（TTL 30d，LRU）
        SW-->>CS: results
    end
    CS->>P: 在原文块之后插入 <er-t data-ext-trans="1">（不改原文节点）

    Note over CS: 用户悬浮词并点「+」
    CS->>SW: ingest.word {lemma, surface, example, source}
    SW->>IDB: 追加 outbox 条目（queueId = mutationId）
    SW->>API: POST /v1/mutations [1 条]
    alt 200
        API-->>SW: {itemId, wasCreated, exampleCount}
        SW->>IDB: 出队（与状态更新同事务）
        SW-->>CS: {status:'written', exampleCount}
        CS->>P: 操作条 →「✓ 已加入 · 第 N 条例句」+ 5s 撤销
    else 未连接 / 5xx
        SW-->>CS: {status:'queued', outboxCount}
        CS->>P: 提示「已暂存，连接桌面端后同步」
    end
```

**降级矩阵（标注相关的每一条外部依赖）**

| 依赖缺失 | 生词标注 | 释义来源 | 难句 | 已入库/顽固词样式 |
| --- | --- | --- | --- | --- |
| 未配 AI | 正常（只看本地词表 + 密度） | 数据包 `lexicon`；缺释义 → 显示"点击查询"（P1 在线词典） | 只标记范围 + 原文 + 译文（若翻译可用）；拆解区显示配置引导 | 正常（来自快照） |
| 桌面端未启动 | 正常（用 IndexedDB 上次快照） | 同上 | 同上 | 正常（快照可能过期，标注"状态可能滞后"） |
| 从未配对 | 正常（空快照 ⇒ 所有词都算"未入库"） | 同上 | 同上 | 无（不显示已入库样式） |
| 翻译通道不可用 | 正常 | 正常 | 只标记，不显示译文；面板提示"翻译不可用" | 正常 |
| 页面未识别到正文 | 不标注，侧栏提示"手动选段" | — | — | — |

---

## 8. 翻译引擎

### 8.1 边界与 Provider 抽象

**P0 边界**：机器翻译**只在扩展侧实现**（`extension/src/bg/translate-service.ts`）。桌面端 P0 **不发起机器翻译**——难句译文由扩展在入库时随 `sentence.add` 一并提交；桌面端在无译文时按 FR-17 的降级路径显示"暂无译文"。理由：① 避免同一套通道逻辑在 TS/Rust 双实现（含解析、熔断、缓存、合规面）；② 浏览器是本产品的采集前端，译文天然在那一刻产生；③ 桌面端纯离线可用性更好（不因翻译通道故障影响复习闭环）。

```ts
// 契约（类型说明，不是实现）
interface TranslationProvider {
  id: string;                        // 'google-gtx' | 'ms-edge' | 自定义
  displayName: string;
  maxCharsPerRequest: number;        // 单请求字符上限
  maxItemsPerRequest: number;        // 单请求条数上限
  supportsBatch: boolean;            // 是否支持一次多段
  translate(req: {
    texts: string[];
    targetLang: string;              // 'zh-CN' | 'zh-Hans'
    signal: AbortSignal;             // 取消/超时
  }): Promise<Array<{ index: number; text?: string; error?: ProviderError }>>;
  status(): 'ready' | 'cooling' | 'unavailable';
}
```

`ProviderError` 归类（决定后续策略）：`network`（可重试）/ `timeout`（可重试）/ `rate_limited`（熔断）/ `auth`（不可重试，禁用该通道）/ `server`（重试 1 次）/ `too_large`（切分后重试）。

### 8.2 免费通道建议与降级链

| 顺序 | 通道 | 端点（写在数据包 `translation-channels.json`，不硬编码） | 形态 | 稳定性/合规风险 |
| --- | --- | --- | --- | --- |
| ①（默认） | `google-gtx`：Google 翻译网页版内部接口 | `GET https://translate.googleapis.com/translate_a/single?client=gtx&sl=en&tl=zh-CN&dt=t&q=...`（多次 `q=` 合并多段） | 无需 Key，纯文本 GET | **非官方接口**：可能限流（429/403）、返回结构变更、按 IP 限速；无 SLA。合规：将待译文本提交给第三方服务；隐私页必须列明域名与内容（§13.2）。**不做抓取式爬取、不加代理绕过限流**。 |
| ②（备用） | `ms-edge-free`：Edge 浏览器翻译服务的公开端点 | `https://edge.microsoft.com/translate/auth` 取短时 token → `POST https://api-edge.cognitive.microsofttranslator.com/translate?api-version=3.0&to=zh-Hans`（body 为 JSON 数组，天然支持批量，≤1000 条） | 需要短时 token（缓存 8 分钟） | 同为**非官方/灰区**端点，可能随时收紧；token 端点失效需降级。同样只提交待译文本。 |
| ③（可选，默认关闭） | `ai-fallback`：走桌面端 AI | 扩展 → `POST /v1/ai/translate`（**§5.2 补充端点**，受 `settings.ai.useForFallbackTranslate` 控制，默认 `false`） | 有成本 | 用户自付；默认关闭（PRD FR-10.2）；仅当用户显式勾选才进入链路 |
| ④（P1） | 用户自定义端点 | 用户在设置填 URL/Key/模板 | — | 走 `optional_host_permissions`，P1 |

**降级链与状态机**

```mermaid
stateDiagram-v2
    [*] --> Ready
    Ready --> Trying: 收到批量请求
    Trying --> Ready: 全部成功
    Trying --> RetryWait: 单条/整批 5xx 或 timeout
    RetryWait --> Trying: 退避后重试 1 次（500ms * 2^n, 上限 4s）
    Trying --> Cooling: 429 / 403
    Cooling --> Ready: 冷却结束（5s 起，指数到 60s / 上限 300s）
    Trying --> NextProvider: 重试后仍失败
    Cooling --> NextProvider: 命中冷却直接走下一通道
    NextProvider --> Ready: 备用通道成功（记录降级事件，UI 显示"使用备用通道"）
    NextProvider --> Failed: 所有通道不可用
    Failed --> Ready: 用户手动重试 / 冷却窗口结束
```

| 策略 | 规定 |
| --- | --- |
| 重试 | 单通道最多重试 1 次（PRD AC-10.1），指数退避 500ms→1s→2s，上限 4s；`AbortSignal` 优先级最高（用户取消/切页立即中止，不再重试）。 |
| 熔断/冷却 | 429/403 → per-provider 熔断：`cooldown = min(60 * 2^n, 300)` 秒（首次 5s），冷却状态写 `chrome.storage.session`（SW 重启不丢）；冷却期间**不再发出请求**（AC-10.4）。 |
| 限流（本地） | 并发：同域 ≤ 2、全局 ≤ 3（PRD FR-10.4）；请求间隔 ≥ 120ms（令牌桶）；队列串行化，避免并发打爆免费通道。 |
| 超时 | 单请求 8s（批量）/ 5s（单段）；整体批次 25s；超时按 `timeout` 归类。 |
| 批处理 | 贪心打包：段数 ≤ 8 且字符 ≤ 1800（可按 provider 上限调整）；单段超上限（> 5000 字符）先按句边界切分再合并（PRD FR-10 边界）。极短段（< 20 字符）不单独请求，搭在相邻批次的尾部（PRD FR-03 边界）。 |
| 顺序保证 | 响应按 `index` 回填；乱序返回不影响段落对应关系。 |
| 缓存键 | `sha256(providerId + ':' + targetLang + ':' + normalizeForTranslation(text))`，其中 `normalizeForTranslation` = 压缩空白 + trim（**不**改大小写、不改标点，避免译文语义漂移）。**缓存键含通道**（PRD FR-10.3），切换通道不复用旧译文。 |
| 缓存 TTL / 容量 | 30 天；上限 5 万条 / 50MB；超限按 `lastAccessedAt` LRU 淘汰到阈值 90% 以下（AC-10.3）；`alarms` 每日清理一次过期。 |
| 缓存内容 | 只存 `{key, sourceHash, sourceText（≤2000 字符，用于调试与"复制译文"）, translatedText, createdAt, expiresAt, lastAccessedAt, bytes}`。**不存整篇 HTML、不存 URL 与文章 ID**（缓存不构成"整篇归档"，合规 R-05）。 |
| 清理入口 | options「清空翻译缓存」+ 侧边栏显示缓存条目/体积；`trans.cacheClear` 消息。 |
| 状态可观测 | options/侧边栏显示"本地翻译通道状态：可用 / 限流（剩余 12s）/ 不可用 + 最近一次失败原因"（PRD FR-10.5）。 |
| 取消 | 页面级 `AbortController`；`trans.clear` / 关闭翻译 / SPA 切换 / 标签页隐藏超过 60s → 中止在途请求并丢弃结果（不写缓存）。 |

**合规与风险声明（写入隐私页与 `docs/compliance`）**：①② 均为第三方非官方接口，存在**随时失效**与**限流**风险（PRD R-01）。产品层面应对：至少 2 个可切换实现 + 可配置端点（数据包级替换，不需改代码）+ 30 天本地缓存 + 熔断退避 + 失败可读可重试；**不实现**任何绕过配额、伪造 UA 池、代理转发的机制。

### 8.3 译文渲染：段落对齐与独立节点注入

| 项 | 规定 |
| --- | --- |
| 对齐单位 | **块级元素**（`p / li / h1-h6 / blockquote / figcaption / td` 中的段落级容器）。块文本去空白后为"对齐键"，译文与块一一对应。 |
| 注入位置 | `原文块.after(<er-t data-ext-trans="1" data-er-for="<blockId>">)`，**永不替换/清空原文节点**（AC-03.2）。 |
| 块内文本被拆散的站点 | 若块内混有 `<br>` 分隔的多句，按 `innerText` 分段对齐，译文合并为一个 `<er-t>`（避免碎片节点）；行内标签（`<a>/<em>/<b>`）不参与对齐。 |
| 样式 | `<er-t>{ display:block; font-size:0.94em; color:rgba(0,0,0,.62); border-left:2px solid rgba(0,0,0,.12); padding:2px 0 2px 10px; margin:2px 0 10px; white-space:pre-wrap; word-break:break-word; max-width:100%; }`。宽度继承父容器（`width:auto`），不设固定宽度，**不产生横向滚动条**（PRD FR-03.5）。深色主题用 `@media (prefers-color-scheme: dark)` 覆盖。 |
| 三种显示模式（PRD FR-03.2） | `bilingual`（默认，块+译文）/ `hover`（译文默认 `display:none`，`<er-w>` 或块 hover 时显示——实现为块 hover 时给 `/ancestor` 加 class 或 `details/summary`-free 的 CSS `:hover` 兄弟选择器）/ `translation-only`（原块 `opacity:.35; filter:blur(.2px)`，**不 `display:none`** —— 保留布局与可读性回退，避免页面布局塌陷）。切换模式只改 CSS 类，重新请求为 0。 |
| 段落级入口 | 悬浮段落右侧（`position:absolute; right:-2.2em`，仅在 `overflow:visible` 容器生效；否则降级为 popup/sidepanel 按钮）→ `译` 按钮，只为该段插入译文。 |
| 全文入口 | sidepanel/popup 的「翻译全文」→ 长文虚拟化分批（见 §8.4）。 |
| 选中入口 | 选区跨多块 → 合并为 1 次请求，译文只在**侧边栏浮层**展示，不插入页面（PRD FR-03 边界）。 |
| 单段操作 | 每段 `<er-t>` 右键/悬浮小工具条：`重译`（换通道/换模型）、`隐藏该段`、`复制`。隐藏记为 `data-er-hidden` + 集合存内存（不持久化）。 |
| 布局稳定性 | 插入前记录 `getBoundingClientRect().top`，插入后若发生视口内锚点位移则用 `scrollBy` 补偿（避免"跳到别处"）；译文块不进入 `grid/flex` 的主子节点（`after` 只插入同级兄弟 ⇒ 若父容器是 `display:grid` 且子项参与网格，则改为插入到父容器**之后**作为独立块，并复制父宽度）。此判定由 `isGridOrFlexChild()` 探测一次并缓存。 |
| 页面重渲染覆盖 | `MutationObserver` 检测 `<er-t>` 被移除 → 同一 URL+同一文本再次命中缓存直接重插（不再请求）；超过 3 次仍被移除 → 停止重插并在侧栏提示（PRD FR-03 边界"尽力而为"）。 |

### 8.4 长文分片与虚拟化

```
策略：
1. 全文翻译启动时，先按文档顺序收集所有可译块 → 建立"待译队列"（按文档序）
2. 首批只处理"首屏可见 + 下方 1200px 内"的块（目标 AC-03.1：1000 词文章首段译文 ≤ 3s）
3. 其余块由 IntersectionObserver 进入视口附近时触发（滚动时按需）
4. 每批最多 8 块 / 1800 字符；批与批之间串行（受全局并发 ≤3 与令牌桶约束）
5. 任务队列支持暂停/继续/取消；页面隐藏或用户切走 → 暂停未开始批次
6. 已入队块用 WeakMap 标记，避免重复入队（AC-03.6 反复翻译不膨胀）
7. 全篇上限保护：单页最多 2000 块（超出提示"页面过大，仅翻译可视区域"）
```

### 8.5 翻译流程时序（含降级）

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant CS as content script
    participant SW as service worker
    participant C as trans_cache (IDB)
    participant P1 as 通道① google-gtx
    participant P2 as 通道② ms-edge
    participant AI as 桌面端 /v1/ai/translate (可选)

    U->>CS: 点「翻译全文」
    CS->>CS: 收集可译块 → 首屏优先 → 分批(≤8段/≤1800字符)
    CS->>SW: trans.translate {items}
    SW->>C: 按 key 批量查询
    alt 全部命中
        C-->>SW: 命中结果
        SW-->>CS: {results: all cached}
        CS->>U: 立即渲染（≤1s，0 网络请求；AC-03.3）
    else 存在未命中
        SW->>SW: 令牌桶取令牌（并发≤2/域，≤3 全局）
        SW->>P1: translate(batch)
        alt P1 成功
            P1-->>SW: 译文
            SW->>C: 写入（TTL 30d，LRU 记录）
            SW-->>CS: results
        else P1 429/403
            P1-->>SW: 429
            SW->>SW: 熔断冷却（5s 起指数退避到 300s）；状态=限流
            SW->>P2: 换备用通道 translate(batch)
            alt P2 成功
                P2-->>SW: 译文（标记 provider=ms-edge）
                SW-->>CS: results + status 降级提示
            else P2 亦失败
                SW->>AI: (仅当用户开启兜底) POST /v1/ai/translate
                AI-->>SW: status=done | degraded/failed + errorCode(ER-1011/1012/1013/1014)
                SW-->>CS: {error:'ER-1010/ER-1013', retryable:true}
            end
        else P1 5xx / 超时
            P1-->>SW: 5xx
            SW->>P1: 重试 1 次（退避 ≤4s）
            SW-->>CS: 失败/部分成功（单段失败不影响其他段）
        end
    end
    CS->>U: 逐块插入 <er-t>（原文不动）；失败块显示「重试」占位
    U->>CS: 点单段「重试」→ 仅重发该段
```

---

## 9. AI 适配层

### 9.1 归属与边界

**决策**：AI 客户端**只在桌面端**（Rust）。扩展的一切 AI 需求（词义批量补全、难句拆解、可选兜底翻译）通过回环 API 代理。

| 理由 | 说明 |
| --- | --- |
| Key 安全 | Key 只进 Windows Credential Manager；扩展不持有 Key → 导出包/浏览器存储/DevTools 里都不可能泄露（FR-21.4、NFR-05） |
| 单一实现 | 超时/重试/并发/日上限/缓存/结构化校验只有一份 |
| 成本可计量 | `daily_progress.ai_requests` 唯一计数点（FR-21.6：默认 300/日） |
| 代价 | 未启动桌面端时扩展无 AI（PRD 场景 E-③ 明确允许：本地词表 + 降级文案）。**需产品确认**（见 §15.3 待确认 #1） |

（若产品最终要求扩展侧也能填 Key，则需增加：扩展侧 `chrome.storage.local` 存 Key、TS 侧 OpenAI 客户端、双份成本计数与提示词版本——本架构**不推荐**，理由如上。）

### 9.2 模型与参数

| 参数 | 默认 | 来源 | 说明 |
| --- | --- | --- | --- |
| `baseUrl` | 预设模板填空（DeepSeek/通义/OpenAI/自定义） | `settings.ai` | 必须 OpenAI 兼容 `/chat/completions` |
| `model` | 例如 `deepseek-chat` | `settings.ai` | 参与缓存键 |
| `temperature` | `0.2`（词义）/ `0.3`（拆解） | `rules` 数据包 `ai.params` | 低温度保一致性与缓存命中率 |
| `maxTokens` | 词义 `800` / 拆解 `1200` | 数据包 | 控制成本 |
| `timeout` | 20s（词义 12s / 拆解 20s） | `settings.ai.timeout` | FR-21.1、FR-05 边界 |
| `concurrency` | 2 | `settings.ai.concurrency` | 信号量；与日上限共同限流 |
| `retry` | 网络/5xx/超时重试 2 次（300ms→900ms，抖动 ±20%）；4xx **不重试** | 代码常量 + 数据包 | 401/403/404/429 立即归类失败 |
| `dailyRequestCap` | 300 | `settings.ai.dailyCap` | 超限 → `ER-1012` |
| `wordBatchSize` | 20 | 代码常量（PRD FR-04.3） | 单请求 ≤20 词 |
| `keyRef` | Credential Manager | — | never logged |

**Key 生命周期**：`设置 → 填 Key → 写入 Credential Manager → SQLite 只存 masked + hasKey → 测试连接 → 可清除（删除 cred + 清 ai_cache? 不清缓存，缓存结果仍可用）`。读取时 `keyring::Entry::get_password()` 失败 → 视为 `ER-1011 AI_NOT_CONFIGURED`。

### 9.3 词义批量：请求/响应契约与校验

> **错误语义统一**：本节与 §9.4 提到的 `ER-1011`（未配 AI）、`ER-1012`（日额度用尽）、`ER-1013`（上游错/结构化修复失败）、`ER-1014`（超时）**一律以 HTTP 200 的业务态返回**：`{ok:true, data:{status:'degraded'|'failed', errorCode, retryable, ...}}`。返回给扩展的 `data.status`/`data.errorCode` 由 handler 透传，扩展按 §5.3「统一 AI 失败契约」的分支表处理（`retryable` 决定是否自动重试 1 次）。

提示词（版本化文件 `prompts/word-meaning.v1.md`，构建时嵌入）：

```
你是英语学习词典的释义助手。为给定的英文单词/短语给出简短中文释义。
要求：
1. 严格输出 JSON，不要任何解释性文字或 markdown 代码块。
2. 每个条目必须包含 lemma, ipa, pos, meaningZh, confidence。
3. meaningZh 必须是简体中文，长度 ≤ 20 个汉字，不含句末标点，多义词用「；」分隔最多 2 个义项。
4. 必须原样返回输入的 lemma（不要改写、不要加编号）。
5. 若 context 字段存在，应体现该上下文中的义项。
输出格式：{"items":[{"lemma":"...","ipa":"...","pos":"n.","meaningZh":"...","confidence":0.0}]}
输入：{{INPUT_JSON}}   // {"level":"L2","items":[{"lemma","kind","pos","context"}]}
```

JSON Schema（`prompts.schema.json` 的 `wordMeaning.response`，同时作为 TS/Rust 校验依据）：

```json
{
  "$id": "er.ai.wordMeaningResponse",
  "type": "object",
  "required": ["items"],
  "properties": {
    "items": { "type": "array", "minItems": 0, "maxItems": 50,
      "items": { "type": "object", "required": ["lemma", "meaningZh"],
        "properties": {
          "lemma":      { "type": "string", "minLength": 1, "maxLength": 80 },
          "ipa":        { "type": "string", "maxLength": 60 },
          "pos":        { "type": "string", "maxLength": 12 },
          "meaningZh":  { "type": "string", "minLength": 1, "maxLength": 40 },
          "confidence": { "type": "number", "minimum": 0, "maximum": 1 }
        } } }
  }
}
```

**校验与修复策略（Rust 侧，等价 Zod 契约）**

| 场景 | 处理 |
| --- | --- |
| 响应不是合法 JSON（模型加了前后缀） | 抽取第一个 `{`…最后一个 `}` 再解析；仍失败 → 修复重试（见下） |
| JSON 合法但 schema 不符（缺字段/超长/类型错） | 修复重试 **1 次**：追加系统消息说明错误 + 要求严格重出；再失败 → 该批标记 `ai_invalid`，**不写库**，扩展回退本地释义并上报 `ER-1013` |
| `meaningZh` > 20 汉字 | 截断到 20 字 + 记录 `meaningTruncated=true`（不丢整条） |
| 返回的 lemma 与请求不符 | 按 `lemma.toLowerCase()` 精确匹配回填；未命中项忽略（不猜） |
| `confidence < 0.5` | 仍写入但 `meaning_source='ai'` 且 UI 角标显示低置信（可被用户手动编辑覆盖） |
| 部分条目缺失 | 缺失项回退本地词表 / "点击查询"，其余正常写入 |

**缓存**：`ai_cache.cache_key = sha256('word_meaning|' + textHash(lemma|kind|pos|contextHash) + '|' + promptVersion + '|' + model + '|' + level)`。命中直接返回（FR-06.4：已入库且已有释义的词不再触发 AI）。TTL：词义 90 天（可配），拆解**永久**（PRD §6.4）。命中递增 `hit_count`。

### 9.4 难句拆解：契约与降级

```json
// 请求
{ "level": "L2", "text": "…", "translation": "…" }
// 响应（严格 schema）
{ "structure": {
    "spine": "string",                        // 主干：主谓宾（≤200 字符）
    "clauses": [ { "type": "string", "text": "string", "note": "string" } ],
    "modifiers": [ { "text": "string", "target": "string", "note": "string" } ],
    "notes": [ "string" ],                    // 1–3 条难点提示（FR-05.2）
    "tags": [ "attributive_clause|parenthesis|inversion|ellipsis|subjunctive|..." ]
  } }
```

约束：`clauses[].length ≤ 8`、`notes[0..3]`、`spine` 必填；超出则裁剪并标 `truncatedStructure=true`。**AI 返回格式不合约定** → 二次修复重试 → 仍失败 → `structure_status='degraded'` 且把 AI 原文（去 JSON 包裹后）作为 **纯文本拆解**展示（PRD FR-05 边界），不报错、不空白。

### 9.5 提示词版本化与缓存键

| 项 | 规定 |
| --- | --- |
| 存放 | `data-packs/src/prompts/*.md`，每文件 YAML front-matter：`id / version / params(temperature,maxTokens) / outputSchemaId` |
| 打包 | `scripts/build-packs.mjs` 计算 `contentHash` 写入 `pack-manifest.json`；Rust 侧 `include_str!` 嵌入，启动时校验 |
| 版本标识 | `promptVersion = "word-meaning.v1"`（文件名即版本号）；**内容哈希**一并落 `ai_cache.prompt_version`（形如 `word-meaning.v1#a1b2c3`），避免"改了内容没改版本"导致缓存串用 |
| 升级 | 改提示词 → 版本号自增 → 旧缓存自然失效（键变化），不做批量重算；DB 保留旧缓存行，启动清理超过 90 天未命中的行 |
| 可替换 | 用户可在 `数据目录/packs-custom/prompts/` 放自定义版本覆盖（P2，字段与路径先留好） |

### 9.6 用量与成本计量（本地估算）

- 计数：每次真实出网请求（不含缓存命中）`daily_progress.ai_requests += 1`；`ai_tokens_est += 估算(input_chars/4 + output_chars/3.5)`（纯本地估算，不依赖响应 usage 字段；若响应含 `usage` 则用其 `total_tokens` 优先）。
- 展示：设置页"今日 AI 请求 12 / 300（估算 token ≈ 3.4k）"；`GET /v1/ai/status` 提供 `dailyRemaining` 给扩展，扩展在剩余 0 时直接降级，不发请求。
- 上限熔断：`dailyRemaining <= 0` → `ER-1012`，扩展显示"今日 AI 额度已用完（可在桌面端设置调整）"，不再重试。

---

## 10. 同步与离线队列

### 10.1 单向同步模型（避免双向全量同步）

| 方向 | 内容 | 机制 |
| --- | --- | --- |
| **写入（扩展 → 桌面端）** | `word.add` / `example.append` / `sentence.add` / `undo` / `setting.set`（阅读偏好，见 §12.4） | 本地队列（outbox）→ `POST /v1/mutations` → 幂等回执 |
| **读取（桌面端 → 扩展）** | 等级、密度与开关、已入库索引（lemma + 顽固标记 + mastery + 例句数 + 释义）、删除集 | `GET /v1/snapshot?since=<seq>`，增量游标 `change_seq` |
| **桌面端侧编辑** | 改释义/标签/掌握度/删除 | **不回推**扩展；扩展下次拉快照时自然生效（FR-23.6 明确允许） |
| **复习进度** | 只在桌面端发生 | 扩展不感知（无需同步） |

**为什么不双向全量同步**：① 需要冲突解决矩阵、字段级 LWW/合并、时钟同步，复杂度远超收益；② 桌面端是唯一事实源，扩展只做"采集 + 只读镜像"；③ 单用户单机，不存在并发编辑同一字段的真实冲突。

### 10.2 写入队列（outbox）数据结构

```ts
// IndexedDB store 'outbox'，keyPath: 'queueId'
interface OutboxItem {
  queueId: string;         // uuid v4 = mutationId（幂等键，也是撤销句柄）
  schemaVersion: number;   // 队列条目 schema 版本（向前兼容，见 §10.6）
  op: 'word.add' | 'example.append' | 'sentence.add' | 'undo';
  payload: unknown;        // 按 op 的契约（§5.3）
  targetQueueId?: string;  // op='undo' 时指向被撤销的 queueId
  createdAt: string;       // 采集时间（ISO）
  retryCount: number;
  status: 'pending' | 'failed';
  lastError?: { code: string; message: string };
  nextRetryAt?: string;
}
```

| 规则 | 值 |
| --- | --- |
| 上限 | **2000** 条（PRD FR-23.3）；达到上限时**拒绝新写入** + 显式提示"暂存已满，请启动桌面端同步"，侧边栏显示 `2000 / 2000` |
| 入队与提交原子性 | 入队：单事务写 `outbox`；提交成功：单事务 `delete(outbox) + put(syncState.lastSeq)`；**不允许"先删后写"** |
| 排水顺序 | `createdAt` 升序；每批 ≤ 50 条（服务端上限 200），批量提交减少往返 |
| 重试 | 指数退避 1s→2s→4s→8s→16s（最多 5 次，PRD FR-23.4）；5 次失败 → `status='failed'` 并保留（侧栏"失败列表"，可手动重试/删除/查看原因） |
| 不可重试错误 | `ER-1001`（需重新配对）、`ER-1004`（版本不符）、`ER-1007`（载荷非法）→ 立即 `failed`，不消耗重试次数 |
| 排水触发 | ① 连接态由 `disconnected`→`connected`；② 用户点"立即同步"；③ `alarms` 每 5 分钟（仅当有 pending 且连接的轻量探测）；④ 新条目入队且当前已连接（直接尝试，不入队或入队后立即排水） |
| 已连接时的直写 | 先入队 → 立即排水（**统一路径**，避免"直写成功但队列里还有旧条目"的顺序错乱）；UI 用排水结果即时反馈（≤1s，AC-01.1） |
| 撤销（5 秒） | 扩展记住最近一次成功的 `queueId`；点撤销 → 若已提交则发 `undo`；若仍在队列中则直接从队列删除（本地回滚，零网络） |

### 10.3 幂等与去重（双侧职责）

| 层 | 键 | 作用 |
| --- | --- | --- |
| 传输层 | `mutationId`（= outbox `queueId`） | `processed_mutations` 唯一主键；重复提交回放结果（AC-23.2：杀进程重启后条数不重复） |
| 业务层 | `words(lemma_lower, kind, lang)` 活行唯一 | 同词不产生第二条词条 |
| 业务层 | `examples(word_item_id, norm_hash)` 唯一 | 同句不产生第二条例句（AC-01.2） |
| 业务层 | `sentences(norm_hash)` 活行唯一 | 同难句不重复（AC-02.2） |
| 时间语义 | `created_at = 桌面端接收时间`；`captured_at = 扩展采集时间` | 双记录（PRD FR-23 边界"时间不一致"）；统计用 `created_at`、"最早采集"用 `captured_at` |

`processed_mutations` 保留策略：启动清理 > 60 天的行（远大于最长 5 次重试窗口，足够幂等）。

### 10.4 增量快照与游标

- 每次写 `items` / `words` / `reviews`（影响阅读展示的字段）→ `change_seq = ++meta.next_change_seq`，写入 `items.change_seq`。
- `GET /v1/snapshot?since=S` → 返回 `change_seq > S` 的条目 + `deleted`（`deleted_at IS NOT NULL AND change_seq > S`）+ 当前 `seq`。
- 扩展持久化 `{seq, words: Map<lemma, WordIndex>}` 于 IndexedDB；页面加载时**先用缓存渲染**（快、离线可用），后台异步增量刷新（`force=false` ≤ 5 分钟节流）。
- 删除的传播：软删除行进入 `deleted` 列表 → 扩展从 Map 移除 → 网页上该词不再显示"已入库样式"（AC-11.3）。
- 一致性检查：若扩展缓存的 `levelPackVersion` 与桌面端不一致 → 提示"数据包版本不一致"，以桌面端为准刷新。

### 10.5 冲突、配对失效与桌面端重装

| 情况 | 处理 |
| --- | --- |
| 同一 `mutationId` 重复提交 | 回放 `result_json`，`deduped: true`，无副作用 |
| 队列中 `word.add` 与后续 `example.append` 指向同一词，后者先到 | `example.append` 找不到 item → 服务端**自动建成 `word.add`**（用 payload 内必要字段）后追加；结果一致 |
| 桌面端删除已被扩展引用的词 | 扩展下次 `snapshot` 收到 `deleted` → 移除索引；已在页面上的旧标注在下次重新标注时消失（当前页不强制重绘，避免跳动） |
| 配对失效（token 撤销 / 桌面端数据目录重建） | `ER-1001` → 连接态转"连接异常-需重新配对"；**outbox 保留不动**；重新配对成功后自动排水（`queueId` 不变 → 天然幂等） |
| 桌面端重装（DB 重建） | 同上：token 失效 → 重新配对 → outbox 全量重放 → 数据重建；`processed_mutations` 为空也不会重复（业务层唯一索引兜底） |
| 桌面端版本过旧 | `minExtensionVersion` 校验失败 → 停止提交，队列保留（PRD FR-23 边界） |
| 用户在桌面端手工新增同名词 | 扩展后续提交该词的 `word.add` → `wasCreated: false`，只追加例句；桌面端已有释义/笔记不被覆盖（`meaning_edited_by_user=1` 保护，FR-11.5） |
| 浏览器清除数据 | outbox 丢失 → 扩展 UI 需**明确警示**（首次配对与"数据与隐私"页都写明）；已同步到桌面端的不受影响（PRD FR-23 边界） |

### 10.6 队列 schema 版本与向前兼容

`OutboxItem.schemaVersion`（当前 `1`）。排水时若 `item.schemaVersion > 1` 且当前扩展已降级（罕见）→ 该条目转 `failed` 并保留（不丢、不猜）。升级时 `migrateOutbox(from, to)` 纯函数迁移（新增字段给默认值；删除字段保留在 `_legacy` 里）。**禁止**因迁移失败而删除条目。

### 10.7 同步时序图

```mermaid
sequenceDiagram
    autonumber
    participant U as 用户
    participant CS as content script
    participant SW as service worker
    participant IDB as IndexedDB outbox
    participant API as 桌面端 /v1/mutations
    participant DB as SQLite

    Note over U,DB: 场景 A：桌面端未启动，连续入库 3 条
    U->>CS: 点「+ 加入单词本」(3 次)
    CS->>SW: ingest.word
    SW->>IDB: put {queueId, op, payload, status:pending}
    SW->>API: POST /v1/mutations（连接失败 ECONNREFUSED）
    SW-->>CS: {status:'queued', outboxCount}
    CS->>U: 「已暂存 3 条，启动桌面端后自动同步」

    Note over U,DB: 场景 B：桌面端启动 → 自动排水
    API->>API: 监听 127.0.0.1:47100 (或 47101…)
    SW->>API: GET /v1/health（alarms 或用户打开页面触发）
    API-->>SW: {apiVersion:'1.0', paired:true}
    SW->>SW: 连接态 → connected
    SW->>IDB: 读 pending（createdAt 升序，≤50/批）
    SW->>API: POST /v1/mutations [1..50]
    loop 每条 mutation
        API->>DB: BEGIN IMMEDIATE
        API->>DB: SELECT processed_mutations WHERE mutation_id=?
        alt 已处理
            API->>DB: 读 result_json（幂等回放）
        else 未处理
            API->>DB: upsert words / insert examples / insert sentences
            API->>DB: INSERT processed_mutations(mutation_id, result_json)
            API->>DB: next_change_seq → items.change_seq
            API->>DB: COMMIT
        end
    end
    API-->>SW: {results:[{mutationId, data:{itemId, wasCreated, exampleCount}}]}
    SW->>IDB: 单事务：删除已成功条目 + 更新 lastSyncAt
    SW-->>CS: 广播 outbox 变化 → 侧栏「同步完成 3 / 3」

    Note over U,DB: 场景 C：同步中途桌面端崩溃
    SW->>API: POST /v1/mutations [批 2/2]
    API--xSW: 连接中断（部分已 COMMIT）
    SW->>SW: retryCount++（未收到回执的条目保持 pending）
    SW->>API: 重试同批（mutationId 不变）
    API->>DB: 命中 processed_mutations → 回放（不重复插入）
    API-->>SW: results（deduped=true）
    SW->>IDB: 出队
```

---

## 11. 复习调度

### 11.1 状态机

```mermaid
stateDiagram-v2
    [*] --> New: 入库（items + reviews 同事务, step_index=0, state=new, due_day=NULL）
    New --> Learning: 首次 good（due = today+1d）
    New --> Learning: 首次 hard（due = today+1d）
    New --> Learning: 首次 again（回退到档 0, due = today+1d, 进当日循环）
    Learning --> Learning: good（due 取当前档间隔后增档）
    Learning --> Review: good 后 step_index >= 3
    Review --> Review: good / hard
    Review --> Review: again（回退到档 0, due = today+1d, 当日循环）
    Review --> Mastered: mastery >= 80 且 consecutive_good >= 3（due 覆盖为抽查间隔）
    Mastered --> Mastered: 抽查 good（probe_index+1, 间隔 30→90→180）
    Mastered --> Mastered: 抽查 hard（probe_index-1, 间隔折半且 >= 7 天）
    Mastered --> Review: 抽查 again（回退档位, 清 mastered_at, 当日循环）
    Learning --> Suspended: 用户"暂停此词"(P1)
    Review --> Suspended: 同上
    Suspended --> Review: 恢复
    New --> [*]: 软删除
    Review --> [*]: 软删除
    Mastered --> [*]: 软删除
```

> `state` 的实际作用域：`new`（从未复习，`due_day` 为 NULL）/ `learning`（`step_index` ∈ {0,1,2}）/ `review`（`step_index` ≥ 3 且未掌握）/ `mastered`（`mastery` ≥ 80 且 `consecutive_good` ≥ 3，只做低频抽查）/ `suspended`（P1）。
> **队列构建看 `state` + `due_day`**：`learning`/`review` 走到期队列，`mastered` 走**抽查队列**（`queue='probe'`，不占复习配额，见 §11.3）。

### 11.2 阶梯与评分规则（伪代码级契约）

**下标语义（必须先读，否则必写错）**

| 字段 | 语义 | 初值 |
| --- | --- | --- |
| `step_index` | **下一次 `good` 将使用的间隔下标**（0 基，指向 `steps`） | `0`（= 1 天档） |
| `probe_index` | mastered 抽查的下标（0 基，指向 `masteredProbeDays`），**已完成的抽查次数** | `0` |

> 常规路径是「**先按当前档安排 due，再增档**」（因为刚入库时 `step_index=0` 就代表"首学后 1 天"）；抽查路径是「**先增档，再按新档安排 due**」（因为进入 mastered 时没有评分事件，entry 的 due 直接由 `probeDays[0]` 给出）。两条路径的取档顺序在下方伪代码里逐一写明，**实现不得"统一"它们**。

**标准首学序列（必须逐条进 `scheduler-cases.json`）**

| # | 起始状态 | 评分 | 期望结果 |
| --- | --- | --- | --- |
| A1 | `new`（`step_index=0`, `due_day=NULL`） | good | `state=learning`，`step_index=1`，`due=today+1d`，`cg=1`，`mastery=20`（=1×12+1×8） |
| A2 | 接 A1 | good | `step_index=2`，`due=today+2d`，`cg=2`，`mastery=40`（=2×12+2×8） |
| A3 | 接 A2 | good | `step_index=3`，`state=review`，`due=today+4d`，`cg=3`，`mastery=60`（=3×12+3×8，满足 AC-15.3 的 ≥60） |
| A4 | 接 A3 | good | `step_index=4`，`due=today+7d`（本步按阶梯算），但 `mastery=80`（=4×12+4×8）且 `cg=4≥3` → **进 mastered**，`due` 被覆盖为 `today+30d`（`masteredProbeDays[0]`），`probe_index=0`，`mastered_at=now` |
| B1 | A1 后 `step_index=1`（2 天档） | hard | `step_index` 不变，`due=today+1d`（`ceil(2×0.5)=1`），`cg=0`，`hard_count+1` |
| B2 | `step_index=0`（1 天档） | hard | `due=today+1d`（`max(1, ceil(1×0.5))`），不升级 |
| C1 | `new` | again | `step_index=0`，`due=today+1d`，`state=learning`，`cf=1`，当日循环 +1 次 |
| C2 | `step_index=4`（15 天档） | again | 默认 `againRevert='toFirst'` → `step_index=0`，`due=today+1d`；若数据包配 `'halved'` → `step_index=max(0, floor(4/2)-1)=1`，`due=today+2d` |
| D1 | `mastered`（`probe_index=0`, `due=today+30d`） | good | 保持 mastered，`probe_index=1`，`due=today+90d` |
| D2 | `mastered`（`probe_index=1`） | hard | 保持 mastered，`probe_index=max(0,1-1)=0`，`due=today+max(7, round(90×0.5))=today+45d` |
| D3 | `mastered`（`probe_index=2`, `due=today+180d`） | again | `state=review`，`mastered_at=NULL`，`step_index` 按 `againRevert` 回退（4→0），`due=today+1d`，`cf=1`，当日循环 +1 |
| E1 | 任何状态 | skip | 不改 `step_index`/`due_day`/`mastery`/`state`；`counts_for_accuracy=0` |
| F1 | `mastered`（`due=today-1`） | — | 不出现在 `review`/`new` 队列；只在 `probe` 队列（今日页"抽查 N"） |

**主路径伪代码（`queue ∈ {review, new, loop}`）**

```
输入: reviews 行 r;  评分 rating ∈ {again, hard, good, skip};  rules 数据包
     steps = rules.steps × rules.speedFactor        // 默认 [1,2,4,7,15,30,60,120] × 1.0
     today = localDateKey(now)                      // 'YYYY-MM-DD'
     now   = max(now, r.last_reviewed_at)           // 防御系统时间被回拨（FR-15 边界）
     before = 快照(step_index, due_day, mastery, state)

-- 0) skip 直接返回（不改调度字段）
if rating == skip: 只写 review_logs(rating='skip', counts_for_accuracy=0) 并返回

-- 1) 步进（注意顺序：**先用当前档算 due，再增档**）
if rating == good:
    r.consecutive_good   += 1
    r.consecutive_forget  = 0
    r.good_count         += 1
    r.due_day             = addDays(today, steps[r.step_index])       // ← 用「当前」档：新词首学 = steps[0] = 1d
    r.step_index          = min(r.step_index + 1, len(steps) - 1)    // ← 再增档

elif rating == hard:
    r.consecutive_good    = 0
    r.hard_count         += 1
    r.due_day             = addDays(today, max(1, ceil(steps[r.step_index] * 0.5)))  // 不增档、不降档

elif rating == again:
    r.consecutive_forget += 1
    r.consecutive_good    = 0
    r.forget_count       += 1
    r.step_index          = (rules.againRevert == 'halved')
                              ? max(0, floor(r.step_index / 2) - 1)
                              : 0                                    // 默认 'toFirst'（PRD：回退到第 1 阶梯）
    r.due_day             = addDays(today, steps[r.step_index])        // 默认即 today+1d
    r.mastered_at         = NULL                                     // 忘记即退出 mastered（若曾在）
    -- 当日循环（PRD FR-15 / AC-15.2）
    if r.loop_day != today:
        r.loop_day   = today
        r.loop_count = 0
    if r.loop_count < rules.maxLoopsPerDay:        // 默认 1
        r.loop_pending_today = true                // 当日队列尾部再出 1 次
        r.loop_count        += 1

-- 2) 统计
r.review_count += 1
r.last_reviewed_at = now

-- 3) 掌握度（PRD FR-15.4；参数全部来自 rules.mastery；step_index 天然 >= 0，公式用 max(...,0) 兜底）
r.mastery = clamp(round(max(r.step_index,0)*12 + r.consecutive_good*8 - r.forget_count*10), 0, 100)

-- 4) 状态（先判 mastered，再判 review/learning）
if r.mastery >= rules.mastery.masteredAt (默认 80) && r.consecutive_good >= rules.masteredMinConsecutiveGood (默认 3):
    if r.state != 'mastered':
        r.state       = 'mastered'
        r.mastered_at = now
        r.probe_index = 0
        r.due_day     = addDays(today, rules.masteredProbeDays[0])   // 覆盖上面 good 算出的 due（默认 +30d）
elif r.step_index >= 3:  r.state = 'review'
else:                    r.state = 'learning'

-- 5) 顽固态（PRD FR-19 / §12.2 entrenched rules）
stubborn_now = forget_count >= 3 || consecutive_forget >= 2
            || (mastery <= 20 && review_count >= 3)
cleared_now  = consecutive_good >= 2 || mastery >= 60
if !r.stubborn && stubborn_now:   r.stubborn = 1; r.stubborn_since = now
elif r.stubborn && cleared_now:   r.stubborn = 0; r.stubborn_cleared_at = now

-- 6) 落库（单事务）
INSERT review_logs{item_id, reviewed_at, day_key=today, rating, queue, step_before, step_after,
                   due_before, due_after, mastery_before, mastery_after, elapsed_ms, session_id,
                   counts_for_accuracy}
UPDATE reviews SET ...                                       -- 上述字段 + state/mastered_at/probe_index
UPSERT daily_progress SET (对应计数 +1, good/hard/again, study_ms)
```

**mastered 抽查路径伪代码（`queue = 'probe'`，`state = 'mastered'` 才走到这里）**

```
probeDays = rules.masteredProbeDays        // 默认 [30, 90, 180]（天），可配置；末档即长期抽查周期
r.review_count += 1
r.last_reviewed_at = now

if rating == good:
    r.consecutive_good   += 1; r.consecutive_forget = 0; r.good_count += 1
    r.probe_index         = min(r.probe_index + 1, len(probeDays) - 1)   // 先增档
    r.due_day             = addDays(today, probeDays[r.probe_index])     // 再取间隔
    r.state               = 'mastered'                                   // 保持

elif rating == hard:
    r.consecutive_good    = 0; r.hard_count += 1
    r.probe_index         = max(0, r.probe_index - 1)
    r.due_day             = addDays(today, max(rules.masteredProbeMinDays (默认 7),
                                               round(probeDays[r.probe_index] * 0.5)))
    r.state               = 'mastered'                                   // 保持

elif rating == again:      // 抽查失败 = 已掌握不成立 → 降回常规复习
    r.consecutive_forget += 1; r.consecutive_good = 0; r.forget_count += 1
    r.state               = 'review'
    r.mastered_at         = NULL
    r.probe_index         = 0
    r.step_index          = (rules.againRevert == 'halved') ? max(0, floor(r.step_index/2) - 1) : 0
    r.due_day             = addDays(today, steps[r.step_index])           // 默认 today+1d
    → 进入当日循环（规则同主路径：loop_day/loop_count/maxLoopsPerDay=1）

r.mastery = clamp(round(max(r.step_index,0)*12 + r.consecutive_good*8 - r.forget_count*10), 0, 100)
→ 写 review_logs(queue='probe') + UPDATE reviews + UPSERT daily_progress{probe_words | probe_sentences +1}
   （probe 不计入 new_*/review_* 配额计数，避免挤占常规配额；见 §11.3）
```

**评「跳过」（skip）**：不改 `step_index` / `due_day` / `mastery` / `state`；`review_logs.rating='skip'`、`counts_for_accuracy=0`；当日队列直接后移，可再次出现（不进循环计数）。


### 11.3 每日配额与双队列构建

```
counters = daily_progress[today]              // 不存在则视为全 0

-- 单词队列（sentence 同理，用 *_sentences 与 kind='sentence' 过滤）
reviewDue = SELECT item_id FROM reviews JOIN items
            WHERE kind='word' AND deleted_at IS NULL AND state IN ('learning','review')
              AND due_day <= today
            ORDER BY stubborn DESC, due_day ASC, mastery ASC, item_id ASC

reviewQuota = max(0, settings.reviewWordsPerDay - counters.review_words)
alwaysInclude = 顽固词 due 条目（不计入 reviewQuota，FR-07.3）
reviewBatch  = alwaysInclude ∪ (reviewDue \ alwaysInclude 取前 reviewQuota)

newCandidates = SELECT ... WHERE kind='word' AND state='new' AND deleted_at IS NULL
                ORDER BY freq_band DESC, created_at ASC, item_id ASC
newBatch      = newCandidates 取前 max(0, settings.newWordsPerDay - counters.new_words)

loopBatch     = reviews WHERE loop_pending_today AND loop_day = today   // 今日忘记循环

-- mastered 低频抽查（不占 reviewQuota；独立上限，默认 5 条/天）
probeDue   = SELECT item_id FROM reviews JOIN items
             WHERE kind='word' AND deleted_at IS NULL AND state='mastered'
               AND due_day <= today
             ORDER BY due_day ASC, probe_index ASC, item_id ASC     // 逾期最久 + 抽查档最低者优先
probeBatch = probeDue 取前 max(0, rules.masteredProbesPerDay(默认 5) - counters.probe_words)

queue = reviewBatch → newBatch → loopBatch → probeBatch          // PRD FR-18.3 顺序；抽查永远排最后
```

| 规则 | 规定 |
| --- | --- |
| 词句分别计 | 四个独立配额 + 四个独立计数器（`new_words/review_words/new_sentences/review_sentences`），互不占用（PRD FR-18.1） |
| 队列呈现 | 默认**分区**（先词后句）；`settings.review.order` 取值 `partition`（默认）/ `mixed`（P1） |
| 超额提示 | `reviewDue 长度 > reviewBatch 长度` → 今日页显示"还有 N 个到期未放行"（AC-18.2） |
| 配额为 0 | 该项关闭，不报错（AC-18.3） |
| 配额已完成 | 显示"今日配额已完成" + `继续学习（不计入计划）` 按钮 → 额外卡片的 `daily_progress` 不计数，`review_logs` 照记但 `counts_for_accuracy` 仍按"同日首见"规则（AC/FR-18.5） |
| 打卡/连续天数 | `daily_progress` 有任一计数 > 0 的日子记为学习日；连续天数 = 从今天（或昨天）向前连续有记录的天数（FR-18.4） |
| 到期判定 | `due_day <= today`（**日期比较，不是时间戳**），因此不存在"负间隔/明天算成今天"类问题（AC-15.4 天然满足） |
| 时区/夏令时 | `day_key` 与 `due_day` 全用本地日期；跨时区旅行会导致"天"边界偏移（用户实际当日体验为"今天/明天"，可接受；并在 `review_logs.day_key` 保留真实日期以便事后统计） |
| 系统时间回拨 | 每次评分前 `now = max(now, last_reviewed_at)`；`day_key` 若小于 `max(daily_progress.day_key)` → 使用 `max` 作为写入日（防止回拨刷配额/破坏连续天数），并在日志记一条 `clock_skew` 诊断 |
| 长期未打开（> 30 天） | **不做"逾期洪水"**：到期条目全部保留，但队列只按当日配额放行（配额机制天然节流）；今日页提示"已暂停逾期词，按配额逐步消化"（FR-15 边界） |
| 同日多次出现 | `review_logs.counts_for_accuracy = 0` 当且仅当 `(item_id, day_key)` 已有 `counts_for_accuracy=1` 的记录 → 次日正确率统计只看首次（FR-15 边界） |
| mastered 抽查（FR-15.1 闭环） | `mastered` 到期项进 `probeBatch`：**不占 `reviewQuota`**、有独立日上限 `masteredProbesPerDay`（默认 5，按 `probe_words` / `probe_sentences` 分别计），**排在队列最后**；计入 `review_logs(queue='probe')`、`daily_progress.probe_words/probe_sentences`、`study_ms` 与 `good/hard/again_count`，**不计入** `new_*` / `review_*` 配额计数（避免挤占常规复习名额）；今日页单独显示"抽查 N 条" |
| 抽查评 again 的回归 | 立即降回 `review`，`mastered_at` 清空，`probe_index` 归零，按 `againRevert` 回退 `step_index` 并进当日循环 → 次日重新进入常规复习队列（不会"因为曾被掌握而永久消失"） |

> `mastered` 不复用 `reviewQuota` 的原因：抽查是"低频体检"而不是学习任务，若与 80 条复习共用名额，会使"到期未放行"提示失真；独立上限（5）也防止用户长时间离线后一次涌出上百抽查卡。

### 11.4 会话断点续

```
开始复习:
  queue = buildQueue(today, kind)                    // 上面规则，确定性可重建
  session = INSERT sessions{id, kind='words', day_key=today,
                            queue_json={items:[{id,queue}], quota:snapshot}, cursor=0}
每评分:  sessions.cursor += 1（与 review_logs/reviews 同事务）
       → 崩溃/关闭应用后状态一致（AC-16.3 / AC-17.5）
重新进入: 若存在未完成 session 且 day_key == today
       → 弹"上次复习到第 N 张，继续？"
       → 继续：从 cursor 起；放弃：标记 completed 并新建
跨天未完成 session: 启动时自动 completed，不续（旧队列已失效）
```

`queue_json` 存快照而非即时重算，是为了保证"续做时队列顺序与原计划一致"（重算可能因配额/到期变化而错位）；上限：`queue_json` 最多 500 条（长队列截断 + 记 `truncated`），超出部分在 `cursor` 用尽后重新构建并 extend。

---

## 12. 等级与数据包

### 12.1 数据包清单与职责

| 包 | 文件 | 作用 | 变更频率 |
| --- | --- | --- | --- |
| `levels` | `src/levels.json` | L0–L5 定义、标注阈值（生词/段、难句/篇）、密度缩放、释义粒度、推荐来源 | 低 |
| `vocab` | `vocab/known-L{0..5}.json`、`phrases.json`、`morph-map.json` | 各级**累积已知词表**、短语表、词形→词元映射 | 中 |
| `lexicon` | `lexicon/lex-{a..z}.json` | 英→中短释义（≤20 字）+ 音标 + 词性，分片 | 中 |
| `rules` | `rules/review-rules.json`、`stubborn-rules.json`、`sentence-weights.json` | 阶梯、速度档、掌握度参数、顽固词阈值、难句特征权重 | 低 |
| `prompts` | `prompts/*.md` | 提示词与参数 | 低 |
| `channels` | `channels/translation-channels.json` | 翻译通道端点与限制（**端点不硬编码**） | 高（易变） |

统一清单：`data-packs/dist/pack-manifest.json`

```json
{
  "manifestVersion": 1,
  "packVersion": "2026.1",
  "generatedAt": "2026-12-17T00:00:00+08:00",
  "schemaVersion": 1,
  "files": [
    { "path": "levels.json", "bytes": 5120, "sha256": "…" },
    { "path": "vocab/known-L2.json", "bytes": 92160, "sha256": "…" },
    { "path": "lexicon/lex-s.json", "bytes": 61440, "sha256": "…" }
  ],
  "contentHash": "sha256(按 path 排序拼接所有文件 sha256)",
  "minAppVersion": "0.1.0",
  "license": { "doc": "docs/compliance/vocab-licenses.md", "summary": "见该文件" }
}
```

### 12.2 levels.json 契约（JSON Schema 片段 + 示例）

```json
{
  "$id": "er.pack.levels",
  "type": "object",
  "required": ["packVersion", "schemaVersion", "levels"],
  "properties": {
    "packVersion":  { "type": "string" },
    "schemaVersion": { "type": "integer", "const": 1 },
    "levels": {
      "type": "array", "minItems": 6, "maxItems": 6,
      "items": {
        "type": "object",
        "required": ["id", "name", "cefr", "vocabPackId", "annotation", "meaning"],
        "properties": {
          "id":   { "enum": ["L0", "L1", "L2", "L3", "L4", "L5"] },
          "name": { "type": "string" },
          "cefr": { "type": "string" },
          "vocabPackId": { "type": "string", "examples": ["vocab/known-L2.json"] },
          "recommendedSources": { "type": "array", "items": { "type": "string" } },
          "annotation": {
            "type": "object",
            "required": ["wordsPerParagraph", "sentencesPerArticle", "densityScale"],
            "properties": {
              "wordsPerParagraph": {
                "type": "array", "minItems": 2, "maxItems": 2, "items": { "type": "integer" }
              },
              "sentencesPerArticle": {
                "type": "array", "minItems": 2, "maxItems": 2, "items": { "type": "integer" }
              },
              "densityScale": {
                "type": "object",
                "required": ["light", "standard", "strong"],
                "properties": {
                  "light": { "type": "number", "const": 0.6 },
                  "standard": { "type": "number", "const": 1.0 },
                  "strong": { "type": "number", "const": 1.4 }
                }
              },
              "maxSameWordPerPage": { "type": "integer", "default": 2 },
              "maxInLibraryPerParagraph": { "type": "integer", "default": 5 },
              "shortArticleWords": { "type": "integer", "default": 150 },
              "shortArticleLimit": { "type": "integer", "default": 5 }
            }
          },
          "meaning": {
            "type": "object",
            "required": ["granularity", "maxZhChars"],
            "properties": {
              "granularity": { "enum": ["short_zh", "short_zh_ipa", "short_zh_ipa_pos", "zh_en_pos", "en_first"] },
              "maxZhChars":  { "type": "integer", "default": 20 }
            }
          }
        }
      }
    }
  }
}
```

```jsonc
// 节选：L2 条目实例（数值严格对齐 PRD §4.1 / §6.4）
{
  "id": "L2", "name": "六级", "cefr": "B1+–B2",
  "vocabPackId": "vocab/known-L2.json",
  "recommendedSources": ["bbc.com", "vox.com", "a16z.com", "sequoiacap.com"],
  "annotation": {
    "wordsPerParagraph": [3, 8],          // [下限, 上限]
    "sentencesPerArticle": [1, 2],
    "densityScale": { "light": 0.6, "standard": 1.0, "strong": 1.4 },
    "maxSameWordPerPage": 2,
    "maxInLibraryPerParagraph": 5,
    "shortArticleWords": 150,
    "shortArticleLimit": 5
  },
  "meaning": { "granularity": "short_zh_ipa_pos", "maxZhChars": 20 }
}
```

```jsonc
// rules/review-rules.json（PRD §6.4）
{
  "steps": [1, 2, 4, 7, 15, 30, 60, 120],
  "speedFactor": { "faster": 0.7, "normal": 1.0, "slower": 1.3 },
  "hardFactor": 0.5,
  "againRevert": "toFirst",             // "toFirst"(默认，PRD“回退到第 1 阶梯”) | "halved"
  "maxLoopsPerDay": 1,
  "mastery": { "stepWeight": 12, "goodWeight": 8, "forgetWeight": 10, "masteredAt": 80 },
  "masteredMinConsecutiveGood": 3,
  "masteredProbeDays": [30, 90, 180],   // mastered 低频抽查阶梯（天）；末档为长期抽查周期
  "masteredProbeMinDays": 7,            // 抽查评 hard 时折半间隔的下限
  "masteredProbesPerDay": 5,            // 每日抽查上限（词/句分别计，不占复习配额）
  "quotas": { "newWords": 15, "reviewWords": 80, "newSentences": 3, "reviewSentences": 10 },
  "limits": { "examplesPerWord": 20, "outboxCap": 2000, "aiWordsPerRequest": 20,
              "aiDailyRequests": 300, "aiTimeoutMs": 20000, "trashRetentionDays": 30,
              "translationCacheTtlDays": 30, "translationCacheMaxBytes": 52428800 }
}
```

```jsonc
// rules/stubborn-rules.json（PRD §6.2）
{ "totalForgetGte": 3, "consecutiveForgetGte": 2,
  "masteryLte": 20, "masteryReviewCountGte": 3,
  "clearConsecutiveGoodGte": 2, "clearMasteryGte": 60, "muteDays": 7 }
```

```jsonc
// rules/sentence-weights.json（PRD §6.1）
{ "long25": { "words": 25, "weight": 2 },
  "long40": { "words": 40, "weight": 2 },
  "clausesGte2": { "min": 2, "weight": 3 },
  "parenthesis": { "weight": 2 }, "participle": { "weight": 2 },
  "inversion": { "weight": 2 }, "ellipsis": { "weight": 1 },
  "oovGte": { "min": 3, "weight": 2 },
  "threshold": 5, "minWords": 20 }
```

**加载与校验**：启动时读 `pack-manifest.json` → 逐文件校验 `sha256` → 按 JSON Schema 校验关键包（`levels` / `rules`）→ 校验失败**不使用**该文件，回退到上一个可用版本（`data 目录/packs/` 保留上一版快照目录）。版本可见：设置页"数据包 2026.1 / 词表 L2 6,000 词 / 校验和 前 8 位"。

### 12.3 包体控制与词表分片

| 策略 | 做法 |
| --- | --- |
| 已知词表按级一份（累积） | `known-L0..L5.json` 各为**累积**集合（L2 文件已包含 L0/L1 的词），扩展**只加载当前等级的一个文件**（L2 ≈ 6000 lemma × ~12B ≈ 90KB，未压缩）。避免"逐级合并"的运行时代价，代价是总包体略大（6 个文件合计 ~500KB，仅在数据目录/扩展包里，不全部载入内存）。切换等级 → 换文件（卸载旧的）。 |
| 词典分片 | `lexicon/lex-{a..z}.json` 按 lemma 首字符分 26 片（每片 30–80KB）。content script 按**本页实际需要的词**动态 `import()`/`fetch(chrome.runtime.getURL)` 并按需加载分片；内存中 LRU 缓存 ≤ 6 片。首屏只加载 2–3 片。**未命中且未加载**的分片 → 该词显示"点击查询"（或走 AI 批量补全）。 |
| 词形表分片 | `morph-map.json` 按首字符分片（同 lexicon）；未命中走规则回退（规则是代码内 3KB）。 |
| 短语表 | 单文件（预估 3–8k 条 × ~40B ≈ 300KB）但**按频档排序**：只加载高频前 N（`phrases.core.json` ~2000 条，<100KB），全文版懒加载。 |
| 打包压缩 | 扩展包里以 `.json` 原样放置（浏览器对 `chrome-extension://` 资源无服务端 gzip）；构建时用 `scripts/build-packs.mjs` 生成**压缩版 `.br`/`.gz`** 并优先 `fetch` 压缩版（Chromium 支持对扩展资源解压？—— 不支持自动，故直接使用 `DecompressionStream('gzip')` 自解；若实现成本高，P0 直接用原样 JSON，包体已可接受）。**P0 决策：原样 JSON，不做压缩**，实测不达标（首屏 > 预算）再切入 gzip + DecompressionStream（标记为性能优化项，不阻塞功能）。 |
| 索引结构 | 每个 vocab/lexicon 文件结构为 `{ meta:{version,count}, entries:{ "<lemma>": [...] } }`（对象映射，`JSON.parse` 后即哈希表，零构建成本）。 |

### 12.4 settings 键（`settings` 表，值 JSON）

| key | 默认 | 说明 |
| --- | --- | --- |
| `level.current` | `"L2"` | 当前等级（PRD FR-20；默认 L2） |
| `level.changedAt` | — | 切换时间（统计用） |
| `annotation.enabled` / `.annotateSentences` / `.markInLibrary` / `.markStubborn` / `.phraseFirst` | `true` | **独立开关：P1 才在设置页暴露**（PRD FR-09 v1.2）。P0 行为：五项**默认全开**且不提供设置项；"临时不看"由扩展 popup 的「标注本页 / 关闭标注」**单页一键开关**承担（不留存、不写 settings）。值域与读取路径在 P0 就存在，P1 只需加 UI |
| `annotation.density` | `"standard"` | **P0 可调**（PRD FR-09 v1.2 / AC-09.4、AC-09.5）：取值 `light`(×0.6) / `standard`(×1.0，默认) / `strong`(×1.4)，均再被 `hardCap = ceil(levelTarget×1.2)` 截断（L2：10 / 8 / 4.8→5）；改动**下一篇文章生效** + 当前页提供「按新设置重新标注」按钮（重算，不需刷新页面）；写入口：桌面端「设置 › 标注」与扩展 options/popup/side panel，**同一配置源**（见下方"阅读偏好单一写入方"） |
| `annotation.boldMode` | `"visual"` | `visual`（text-shadow，默认）/ `weight`（font-weight）；P0 即可切换并持久化（与密度三档同一套读写路径，options「标注」区高级折叠项）；见 Q-5 |
| `review.newWordsPerDay` | `15` | |
| `review.reviewWordsPerDay` | `80` | |
| `review.newSentencesPerDay` | `3` | |
| `review.reviewSentencesPerDay` | `10` | |
| `review.speed` | `"normal"` | 取值 `faster` / `normal` / `slower` |
| `review.order` | `"partition"` | `partition`（先词后句）/ `mixed`（P1） |
| `review.strictReviewFirst` | `false` | P1 |
| `stubborn.*` | 取 `stubborn-rules.json` | **MVP 不做设置页 UI**（PRD §12 Q-4：顽固阈值保持内置）；仅允许通过 `rules/stubborn-rules.json` 数据包或高级配置（配置文件手改）调整，设置页只读展示当前阈值。UI 暴露归 P1 |
| `ai.baseUrl` / `ai.model` | 空 / 空 | |
| `ai.hasKey` / `ai.keyMasked` | `false` / `""` | 派生字段，仅用于展示；Key 本体在 Credential Manager |
| `ai.useForWords` / `ai.useForStructure` / `ai.useForFallbackTranslate` | `true` / `true` / `false` | 三个独立开关（FR-21.1） |
| `ai.dailyCap` / `ai.timeoutMs` / `ai.concurrency` | `300` / `20000` / `2` | |
| `translation.displayMode` | `"bilingual"` | 取值 `bilingual` / `hover` / `translation_only` |
| `translation.providerOrder` | `["google-gtx","ms-edge-free"]` | 用户可否决某通道 |
| `translation.cacheTtlDays` | `30` | |
| `data.dir` | 默认用户目录 | 见 §4.5 |
| `data.trashRetentionDays` | `30` | |
| `conn.pinnedPort` | `null` | 上次成功端口（加速探测） |

读取规则：`effective(key) = settings[key] ?? pack.rules 默认值 ?? 代码常量兜底`；任何值读取时按 schema 校验，非法值回落默认并记一次诊断日志（**绝不因配置错误崩溃**）。

**阅读偏好（`level.current` / `annotation.density` / `annotation.boldMode`）的单一写入方（避免双写冲突）**

| 角色 | 谁 | 行为 |
| --- | --- | --- |
| **权威存储** | 桌面端 `settings` 表 | 唯一事实源；设置页（「设置 › 标注」/「等级」）直接写它 |
| **读** | 扩展 | 通过 `GET /v1/snapshot` → `reading.{level, density, flags}` 读取（附 `seq`）并缓存到 IndexedDB，页面加载时先用缓存渲染 |
| **写** | 扩展 options/popup/side panel | 不直接改本地权威值，而是发 `POST /v1/mutations` 的 `op: "setting.set"`（幂等，同 outbox 队列）；桌面端落库后推进 `change_seq`，扩展下次快照收到新值 |
| **未连接时写** | 扩展 | 入 outbox（`setting.set` 条目），UI 标"本地，待同步"；**本地立即可用**（当前页按该值重新标注），连上后排水覆盖桌面端值 |
| **生效时机** | 全部 | 改动**下一篇文章**生效；当前页提供「按新设置重新标注」按钮立即重算（PRD FR-09 v1.2） |
| **冲突** | — | 极端并发（桌面端与扩展都改了同一键）：以**桌面端值为准**（扩展收到快照后覆盖本地缓存），并在日志记一条 `reading_pref_conflict`；不做字段级合并 |

### 12.5 数据来源与许可（必须登记）

- `docs/compliance/vocab-licenses.md` 逐条登记：`数据项 | 来源名称 | 来源 URL | 许可协议 | 获得日期 | 加工方式 | 分发范围`。
- **硬要求（CI 门禁 `scripts/check-packs.mjs`）**：`vocab`/`lexicon` 包的 `meta` 必须含 `sources[]`，每项含 `name/license/url`，缺失即构建失败（PRD R-04）。
- 候选来源（**交付前须核验许可文本并记录**，架构不预设结论）：开源词典数据（如 ECDICT，MIT 类）用于中文短释义；CMUdict（BSD 类）用于音标/发音；词频分级可用公开词频数据（需核验许可与是否允许再分发）或自建分级表；短语表自建。**禁止**内置商业词书（牛津/朗文/柯林斯等）内容；**禁止**来源不明抓取数据。
- 展示：设置页"关于数据"展示当前包含的数据来源与许可摘要；`pack-manifest.json` 携带 `license.doc` 指针。
- 更新机制：数据包随扩展/桌面端发版内置（P0）；P1 支持"检查数据包更新"（用户手动触发下载并校验 checksum，只接受签名/校验和匹配的包）；P2 支持用户自定义包（`packs-custom/`，优先级最高，需显式确认风险）。

---

## 13. 安全、隐私与合规

### 13.1 出网清单（全量，可审查）

| # | 发起方 | 目标 | 何时 | 发送内容 | 是否含标识/学习数据 |
| --- | --- | --- | --- | --- | --- |
| 1 | 扩展 SW | `translate.googleapis.com` | 用户触发段落/全文/选中翻译，或点击难句标记取译文 | **仅待译文本片段**（段落级，≤ 批上限） | 否（不含 URL、不含词表、不含复习数据） |
| 2 | 扩展 SW | `edge.microsoft.com` → `api-edge.cognitive.microsofttranslator.com` | 同上，作为备用通道 | 同上 + 短时翻译 token | 否 |
| 3 | 桌面端 | 用户配置的 AI Base URL（默认预设：DeepSeek / 通义 / OpenAI） | 词义批量补全 / 难句拆解 / 可选兜底翻译 | 待释义的词 + 上下文句 / 待拆解句 + 译文 | 否（不含 Key 之外的凭证、不含学习记录、不含 URL、不含标签） |
| 4 | 桌面端 | 无 | — | — | 无遥测、无版本检查、无崩溃上报、无统计上报 |
| 5 | 扩展 | 无 | — | — | 无更新检查（走浏览器扩展商店渠道）、无分析 SDK |
| — | 本机 | `127.0.0.1:47100-47109` | 扩展 ↔ 桌面端 | 学习数据（本机回环，不出网卡） | 是（但不出本机） |

**绝不发送**：完整文章、学习记录（单词本/复习日志/统计）、浏览历史、表单输入、Cookie、API Key、扩展 token（token 只在回环请求头里用，绝不发往第三方）。

### 13.2 隐私设计落地

| 要求（PRD FR-24 / NFR-06） | 设计手段 |
| --- | --- |
| 默认零上传、无账号 | 无服务器端、无账号、无遥测；发布渠道仅扩展商店 + 桌面端安装包 |
| 隐私说明页必须可读可核对 | options/设置页"数据与隐私"：固定渲染 §13.1 的表格（数据来自代码常量表 `OUTBOUND_LIST`，保证**文档与实现同源**） |
| 逐功能可关 | ① `ai.useFor*` 三个开关；② 关闭翻译 → 无翻译请求；③ "彻底离线"开关（options）→ 禁用全部出网（翻译走缓存 + 提示不可用；AI 全部关闭） |
| 最小化文本 | 翻译只发段落文本，不发标题/URL；AI 只发词 + 单句上下文（上下文截断 ≤ 200 字符）；错句拆解只发该句 + 其译文 |
| 不读表单/输入 | content script 跳过 `input/textarea/select/[contenteditable]`；不做 `document.forms` 遍历；不读取 `value`/`value` 属性 |
| 不绕付费墙/不整篇存档 | 只处理"当前已渲染的可视 DOM 文本"；不请求未渲染内容；不跟随分页；落库内容限于 **例句 ≤ 200 字符** 与 **难句单句 ≤ 1000 字符**；不存文章正文/HTML（PRD R-05、NG-02） |
| 数据目录可见可控 | §4.5；设置页显示实际路径 + `打开目录` |
| 清空数据 | 桌面端：二次确认 + 输入"DELETE"式确认词 → 清表 + 清 packs-custom + 清 ai_cache；扩展："清除扩展数据"（outbox + 快照 + 缓存 + token 可选保留） |
| 日志不含敏感信息 | 见 §13.3 |

### 13.3 日志与脱敏

| 规则 | 实现 |
| --- | --- |
| 不记录正文 | 日志只记录**长度/哈希前缀/条目计数**，不写句子文本、不写 prompt、不写 AI 响应全文（可写截断 hash 与 token 估算） |
| 不记录 Key 与 token | `security/redact.rs` 作为 tracing Layer：对形如 `Bearer\s+\S+`、`sk-[A-Za-z0-9]{16,}`，以及 `api[_-]?key` / `authorization` / `token` 后跟 `:` 或 `=` 的值 替换为 `***`；**并对已知 Key 字面量做额外整串替换**（运行时把 Key 注册进 redactor 的内存黑名单，防止第三方库把 Key 打到日志里） |
| 记录什么 | 时间、level、module、事件名、耗时、字节数、结果码、traceId、扩展版本、数据包版本；错误时记录栈（本地）与归类码 |
| 落盘与轮转 | `logs/app-YYYYMMDD.log`，单文件 5MB × 保留 3 份，滚动清理；用户可一键"清空日志" |
| 诊断包（可选导出） | `diagnostics.zip`：版本信息 + 数据包校验和 + 最近 500 行脱敏日志 + 数据库表计数（**不含任何文本与 Key**）；用户主动导出（便于排障，不自动上传） |

### 13.4 扩展 CSP 与内容安全

- `content_security_policy.extension_pages`：`script-src 'self'; object-src 'none'; frame-src 'none'`（无 `unsafe-inline`、无 `unsafe-eval`）。
- 所有 DOM 写入使用 `textContent` / `createElement` / `createElementNS`；**禁止 `innerHTML`**（译文、AI 响应、词表释义都可能含 `<script>` 或恶意 markdown）。
- 渲染 AI/翻译返回内容时：纯文本 + `white-space: pre-wrap`；不解析 markdown、不解析 HTML。
- Shadow DOM 内样式通过 `adoptedStyleSheets`（字符串数组）注入，不使用 `style.innerHTML`。
- 不用 `eval`/`new Function`；不使用远程脚本；`web_accessible_resources` 最小化（仅 lexicon/词表 JSON 与图标，`matches: ["https://*/*"]`）。

### 13.5 合规红线（与 PRD §11 对齐）

| 红线 | 架构层保障 |
| --- | --- |
| 不绕过付费墙 / 不自动登录 | content script 只读已渲染 DOM；无 `cookies` 权限、无登录自动化、不注入付费钩子 |
| 不批量爬取 | 无后台采集、无页面预取、无列表页遍历；仅用户正在阅读的当前页 |
| 不整篇存档 | 存库仅例句（≤200 字符）+ 难句单句 + 来源 URL/标题；`sources` 表不存正文 |
| 词表许可可证明 | §12.5 |
| 免费接口合规风险知情 | 数据包内 `translation-channels.json` 每通道带 `notes` 字段说明性质与风险；隐私页展示"非官方接口，可能失效" |

---

## 14. 非功能落地

### 14.1 NFR → 设计手段 → 验证映射

| NFR | 指标 | 设计手段 | 验证 |
| --- | --- | --- | --- |
| NFR-01 性能 | 首段译文 ≤3s；全文 ≤30s；操作条 ≤200ms；1 万词标注 ≤1.5s；1 万词条搜索 ≤300ms | 首屏优先分批（§8.4）；批处理 + 并发限制；操作条用 Shadow DOM 单节点复用（预创建、只改内容/定位，不重建组件）；标注分片 + `IntersectionObserver` + 8ms 时间片（§6.4）；搜索走 FTS5 + 限制返回列 | Playwright 计时脚本（固定 6 站样本）；`cargo bench`/`cargo test` 记录列表查询耗时；标注引擎 golden 计时 |
| NFR-02 性能 | 注入使页面加载慢 ≤300ms；内存不随滚动增长；桌面端冷启动 ≤3s；翻卡 ≤100ms | `document_idle` + `requestIdleCallback`；preact（15KB gz）；`WeakMap` 释放；桌面端 UI 首屏只查必要聚合查询（今日/到期计数用索引＋覆盖索引）；翻卡只取下一张（预取 1 张）；SQLite 连接池 4 + 预编译语句缓存 | Lighthouse 对比注入前后；桌面端启动计时代码埋点写日志；翻卡端到端计时 |
| NFR-03 兼容 | 6 站点正文页首屏可用 | 站点适配器 + 通用启发式双通道；失败可读降级 | 6 站点 × 3 篇冒烟清单（§02 附录清单） |
| NFR-04 可靠性 | 失败必可见；崩溃不损数据；复习进度不丢 | 统一错误码 + 降级矩阵；WAL + 参数化事务 + `integrity_check`；会话游标与评分同事务（§11.4） | 强制 kill 进程测试（同步中/评分中）；注入 500 的 mock 通道 |
| NFR-05 数据安全 | Key 不落日志/导出；导出脱敏 | Credential Manager + redaction Layer + 导出白名单字段 | grep 日志与导出文件（AC-21.2/AC-24.4）；代码审查清单 |
| NFR-06 隐私 | 仅正文范围读取；不采集表单与 Cookie | content script 白名单式 DOM 遍历（§13.2） | 代码审查 + 抓包验证（AC-24.1） |
| NFR-07 可维护 | 等级表/阈值/模型参数可配置包 | 全部数据包化（§12）+ `effective()` 回退链 | 改 `levels.json` 数值 + 重打包 → 行为变化，零代码改动 |
| NFR-08 可维护 | 通道可替换；失败可观测 | Provider 抽象 + 端点配置化 + 熔断状态可读；结构化日志 | mock 通道注入 + 日志检索 |
| NFR-09 无障碍 | 键盘可达；不只靠颜色；对比度 AA；Esc 可退 | MUI 基线 + 显式 `:focus-visible` 样式；顽固词 = 颜色 + 下划线样式 + `::after` 角标；`Esc` 统一由 Shadow host 捕获；对比度用设计 token（红 #B3261E on white = 6.2:1） | 键盘走查脚本；对比度检查；`Esc` 用例 |
| NFR-10 可移植 | 数据目录可选、可拷贝迁移；导出可还原 | `config.json` 与数据目录分离；`VACUUM INTO` 备份；导出 schema 版本化（P1） | 换目录 + 拷贝恢复测试 |
| NFR-11 可用性 | 首次安装 → 能翻译 + 能划词 ≤2 分钟、≤3 步 | 不强制配对、不强制填 Key：安装即"默认可翻译 + 默认可划词（本地队列）"；引导只问 3 个可跳过的问题（PRD 场景 E） | 新手走查（人工计时） |
| NFR-12 稳定性 | 反复翻译/取消 10 次不崩不泄漏；挂机 3 天复习正常 | 取消/清理路径显式（§6.3 `teardown`）；队列与缓存有界；`alarms` 清理；SW 无状态 | 压力用例脚本 |

### 14.2 可观测性（本地、零上报）

| 维度 | 手段 |
| --- | --- |
| 结构化日志 | Rust：`tracing` + JSON 行；扩展：`chrome.storage.session` 环形缓冲（最近 200 条）+ 侧栏"诊断"按钮导出（P1） |
| 关键埋点（本地计数） | 标注数/采纳数（`daily_progress` 无字段时先落 `meta` 计数器）、翻译请求数/缓存命中率、AI 请求数/失败分类、同步成功/失败次数、熔断次数 |
| 诊断导出 | 桌面端 `diagnostics.zip`（§13.3）；扩展导出 JSON（不含文本） |
| 性能计时 | 关键路径用 `Instant::now()`/`performance.now()` 记录并写诊断日志（标注耗时、翻译批次耗时、DB 查询耗时）；仅 debug 级别开启，release 默认关闭 |
| 无遥测 | 全部留在本机；用户主动导出才能带出 |

### 14.3 可测试性分层

| 层 | 工具 | 覆盖重点 | 是否进 CI 门禁 |
| --- | --- | --- | --- |
| 纯逻辑单测（TS） | Vitest | `extension/src/engine/*`（切分/词形/短语/打分/密度/难句打分/归一化）——**golden 文件对拍** | 是 |
| 纯逻辑单测（Rust） | `cargo test` | `services/review.rs`（阶梯/掌握度/顽固/配额/回环时钟）、`repo/*` 去重、`ai.rs` 校验与修复 | 是 |
| 契约测试 | Vitest + `cargo test`（同一 fixtures） | `packages/shared/fixtures/`：例句归一化、hash、调度结果、API 请求响应样本、数据包 schema | 是 |
| DB 迁移测试 | `cargo test` | 每个迁移：空库路径 + 上一版本库升级路径 + `integrity_check` | 是 |
| 扩展 e2e | Playwright（`chromium.launchPersistentContext` + `--load-extension`） | 注入/标注/翻译（mock 通道）/划词入库/暂存与同步（启停桌面端也要覆盖 → 用 stub HTTP server 代替桌面端） | 是（冒烟子集） |
| 桌面端 e2e | Tauri WebDriver（`tauri-driver`）或"以 stub 数据跑 UI 的 headless 集成" | 今日页 → 复习 30 张 → 关闭 → 续做；单词本 CRUD；配额与顽固词 | 是（冒烟子集） |
| 6 站点冒烟 | `scripts/smoke-sites.mjs` + Playwright，真实站点（联网） | 正文识别率、标注数量区间、译文插入与还原、无横向滚动条 | 否（按需 + 发布前手动）；离线用本地 HTML 快照 fixture 替代（去版权风险 → 只存 DOM 结构的最小片段） |

---

## 15. 设计决策、追溯与待确认

### 15.1 关键设计决策（ADR）

| ADR | 决策 | 备选与否决理由 | 影响 |
| --- | --- | --- | --- |
| **ADR-01** | 桌面端为唯一事实源；P0 **单向**（扩展写入 + 只读快照） | 双向全量同步需要字段级合并/时钟/冲突矩阵，复杂度和缺陷面远超收益；PRD FR-23.6 已允许单向 | §10；扩展侧不做"本地单词本" |
| **ADR-02** | 用 `items` 父表 + `words(kind=word\|phrase)` + `sentences`，调度/日志/标签挂 `items` | 分表会导致 reviews/logs/配额/回收站各写两套；多态外键无 FK 约束易孤儿 | §4；写入需同事务两步 |
| **ADR-03** | AI 客户端与 Key **只在桌面端**，扩展走 `/v1/ai/*` 代理 | 若扩展也持 Key：Key 进浏览器存储、AI 客户端双实现、成本计数分裂（风险更高）；代价是未启桌面端时无 AI（PRD 场景 E 允许） | §9；**待确认 #1** |
| **ADR-04** | 机器翻译**只在扩展侧**实现；桌面端 P0 不发起 MT | 双语言实现 + 双份通道合规面；桌面端无译文时按 FR-17 降级可行 | §8.1；难句译文随入库提交 |
| **ADR-05** | 标注默认用 `text-shadow` 视觉加粗，**默认不改 `font-weight`** | 真加粗改变字宽 → 可能触发重排与换行（违反 AC-04.3 CLS ≤0.1）；`boldMode=weight` 作为可选开关 | §6.3、§7 |
| **ADR-06** | 用 `Intl.Segmenter` + 数据包词形表 + 3KB 规则回退，**不引入 NLP 库** | compromise(~250KB)/wink-nlp(~1MB) 超出内容脚本体积预算，且本任务只需"词表范围"内的 lemma 与规则化句法特征 | §7.1；需自建 golden 用例 |
| **ADR-07** | 页面注入用自定义元素 `<er-w>/<er-s>/<er-t>`，而非 `<span>` | 站点大量 `span{}`/`p>span` 规则会污染样式并破坏还原；自定义元素天然命名空间隔离，`replaceWith(...childNodes)` 可逐字符还原 | §6.3 |
| **ADR-08** | 回环 HTTP + Bearer + **Origin 精确钉住** + 强制自定义头 + Host 校验；**永不通配 CORS** | 通配 CORS 会让任意网页脚本调用本地 API（且 `fetch` from page 可读取响应）；不用 Cookie（Bearer）从结构上免疫 CSRF；自定义头强制预检 | §5.1；配对时记录 Origin |
| **ADR-09** | 复习到期用**本地日期字符串** `due_day`，不用时间戳 | 消灭时区/夏令时/系统时间回拨导致的负间隔与"明天变今天"类缺陷（AC-15.4 天然成立） | §11；内存中仅"当日循环"用标记位 |
| **ADR-10** | 契约单一源 = JSON Schema；TS 生成、Rust 手写 + 共享 fixtures 双向测试 | 代码生成工具链（typify/schemars）在双语言间易漂移且引入构建依赖；fixtures 对拍能同时锁语义 | §3.3 |
| **ADR-11** | 翻译通道端点与熔断参数**配置化到数据包**，不硬编码 | 免费接口随时变更（R-01），端点变更不应要求发版才能救急（数据包可独立更新） | §8.2 |
| **ADR-12** | 不实现"事件推送"，扩展按需拉快照；预留 `/v1/events`（SSE） | 单用户本机场景，SSE 常驻连接增加 SW 生命周期复杂度；PRD 的"下次页面加载/手动刷新生效"已满足 | §5.6 |

### 15.2 需求追溯矩阵（P0 → 模块 → 任务）

| PRD P0 | 模块/章节 | 任务 |
| --- | --- | --- |
| FR-01 划词入库（去重/追加/撤销/短语跨节点） | §5.3、§7.5、§10 | T20、T30、T08 |
| FR-02 划句入库 | §5.3、§9.4、§8.1 | T20、T30、T17 |
| FR-03 段落/全文/选中双语翻译 | §8.3、§8.4 | T29、T26、T28 |
| FR-04 生词自动标注 | §7.1–7.3、§6.3 | T31、T32、T33 |
| FR-05 难句识别/拆解/降级 | §7.4、§9.4 | T34、T37、T35 |
| FR-06 已入库词特殊显示 | §7.2、§7.3C、§10.4 | T32、T33、T21 |
| FR-07 顽固词红色加粗 | §7.3D、§11.2 | T33、T09、T10 |
| FR-08 标注交互 | §6.3、§7.5 | T33、T34 |
| FR-09 标注密度三档（**P0**）+ 独立开关（P1） | §7.3、§12.4、§6.2 | T32（引擎断言）、T38（桌面端设置+持久化）、T24（扩展 options/popup 三档 + 重新标注入口） |
| FR-10 翻译通道/缓存/降级 | §8.1–8.2、§8.5 | T26、T27、T28 |
| FR-11 单词本 | §4、§5.3 | T08、T13 |
| FR-12 难句本 | §4、§5.3 | T17、T08 |
| FR-15 间隔复习算法（含 mastered 抽查） | §11.1–11.3 | T09、T10、T16 |
| FR-16 单词卡 | §11.4 | T16、T15 |
| FR-17 难句卡（基础卡，P0） | §11、§9.4 | T17、T15、T16 |
| FR-18 每日配额与今日计划（词句分别计） | §11.3 | T14、T09、T10 |
| FR-19 顽固词判定（简化规则） | §11.2、§12.2 | T09、T10（MVP 不做阈值 UI，见 §12.4 `stubborn.*`） |
| FR-20 等级设置与默认 L2 | §12.2、§12.4 | T38、T02、T03 |
| FR-21 BYO 模型配置 + 测试连接 | §9.2、§9.6 | T35、T38 |
| FR-23 连接/暂存队列/幂等同步 | §10、§5 | T18、T19、T21、T22、T23、T24 |
| FR-24 本地数据与隐私 | §13 | T40、T38、T39 |
| FR-26 撤销（P0）/ 回收站（简化） | §10.2、§4.1 | T30、T08、T39 |
| NFR-01/02 性能 | §14.1 | T25、T29、T32、T41 |
| NFR-03 兼容（6 站点） | §6.4、§14.3 | T05、T25、T42 |
| NFR-04 可靠性 | §4.5、§11.4 | T07、T10、T15、T39 |
| NFR-05/06 安全隐私 | §13 | T35、T40 |
| NFR-07/08 可维护性 | §12、§8.1 | T03、T26、T38 |
| NFR-09 无障碍 | §14.1、§6.3 | T33、T16、T17（ESC/键盘/色盲样式） |
| NFR-10 可移植 | §4.5 | T39 |
| NFR-11 可用性（3 步上手） | §1.4、§13.2 | T22、T24 |
| NFR-12 稳定性 | §6.3、§8.5 | T25、T28、T42 |
| PRD §9.1 DoD（**7 条**，含 v1.2 新增"密度三档可切换并持久化"） | — | T42（逐条验收） |

### 15.3 待确认事项（≤5，均含默认建议）

> **与 PRD v1.2 的对齐（不再作为待确认项，已按 v1.2 落实）**：① FR-09 **密度三档归 P0**（可写、可持久化、下一篇文章生效 + 当前页"按新设置重新标注"）；独立开关与更细粒度归 P1，MVP 由 popup「标注本页/关闭标注」承担（见 §12.4 与"阅读偏好单一写入方"）；② FR-15 首学阶梯修正为 `new+good → 1d → 2d → 4d`、`mastered` 增加低频抽查（§11.2/§11.3）；③ 顽固阈值保持内置、**不做设置页 UI**（§12.4 `stubborn.*`）。下列 5 项仍是开放问题。

| # | 问题 | 默认建议（不回复即按此执行） | 影响面 |
| --- | --- | --- | --- |
| **Q-1** | **AI Key 归属**：本架构把 AI 客户端与 Key 完全放在桌面端，扩展通过本机代理调用；这意味着**未启动桌面端时扩展无 AI**（无词义补全、无难句拆解，走本地词表与降级文案）。是否接受？另一种做法是允许在扩展里填 Key（Key 存 `chrome.storage.local`，安全性与一致性更弱，AI 客户端需双实现）。 | **接受桌面端唯一**。理由：Key 不进浏览器、单实现、单成本计数；PRD 场景 E-③ 与 FR-04.3③ 已允许无 AI 降级。若接受，PRD 场景 E 第 ③ 步文案需改为"AI 由桌面端配置"（属产品文案微调，不改功能）。 | §9.1、§15.3、任务 T35/T36/T37 |
| **Q-2** | **词表/词典数据来源与许可**：需要一份可再分发的开源词表（累积已知词表）+ 中文短释义词典 + 音标数据。候选：ECDICT（MIT 类）用于中文短释义、CMUdict 用于音标、自建频档/短语表。请在交付前确认可接受的具体来源与署名方式（关系"能否内置中文释义"）。 | 先按"ECDICT + CMUdict + 自建"落地，`docs/compliance/vocab-licenses.md` 登记，设置页展示来源；若某来源不可用，则词典分片降级为"仅音标+词性"，中文释义依赖 AI（会削弱无 AI 体验）。 | §12.5、任务 T03、T31/T32 |
| **Q-3** | **例句超 20 条的处理**：PRD 说"默认保留最新 20 条并标 overflow"（略含糊）。架构默认"不删，只把较早的行标记 `is_hidden=1`"。是否接受？ | **接受隐藏保留**（可恢复、不丢数据；UI 提示"该词已有 N 条例句，超出 20 条的已折叠"）。备选：物理删除最旧（更省空间，但不可撤销）。 | §4.3、任务 T08 |
| **Q-4** | **免费翻译通道的兜底强度**：P0 默认 2 个非官方通道 + 数据包级端点可替换；"用户自定义翻译端点"原为 P1。若前两个通道同时失效（可能发生），用户将暂时无法翻译。是否要在 P0 就开放"自定义通道 URL"（成本：+1 个设置项 + `optional_host_permissions` 申请）？ | **P0 不做自定义通道**（按 PRD 归 P1），但**数据包可发版级修复端点**（不需要用户操作）；同时把 §8.2 的 `ai-fallback` 开关在 P0 就打通，让配了 Key 的用户有第三条退路。 | §8.2、任务 T27、T28 |
| **Q-5** | **标注"加粗"实现**：为满足 AC-04.3（不重排、CLS ≤ 0.1），默认用 `text-shadow` 视觉加粗（不改字宽）；真加粗（`font-weight:600`）作为可选开关（可能引起轻微换行变化）。视觉观感会略弱于真加粗。 | **默认 `visual`**；`weight` 作为同处「标注」设置区的高级折叠项（P0 即可切换并持久化，与密度三档同一套读写路径），默认值保持在 `visual`。若评审认为"必须是真加粗"，则接受 AC-04.3 的容忍度放宽（CLS 并非 0）。 | §6.3、任务 T33、T38/T24 |

---

## 附录 A：6 站点冒烟观察点（供 T42 使用）

| 站点 | 重点观察 | 已知风险 |
| --- | --- | --- |
| economist.com | 段落容器结构、`paywall` 段落是否会误抓、行内链接密度高 | 付费墙页面只应标注可见部分；不得请求未渲染内容 |
| newyorker.com | 长文 + 大量装饰性排版、字体自托管、`span` 密集 | 大量 `span` 包裹 → `<er-w>` 命名空间必须避让；长文性能 |
| bbc.com | 组件化（Web Components / Shadow DOM 局部） | 站点自身 Shadow DOM 内不注入（未开放）；正文可能分散在不同容器 |
| vox.com | SPA 路由、无限滚动、图表卡片 | SPA 切换清理（AC-03.5）；不翻译图表与代码块 |
| sequoiacap.com | 站点头部/导航文本多、正文可能用 `div` 而非 `p` | 段落识别回退策略命中；标题不当正文 |
| a16z.com | 博客排版、懒加载图片与引用块 | 懒加载块的 `MutationObserver` 处理；引用块 `blockquote` 是否翻译 |

## 附录 B：术语与约定缩写

| 缩写 | 含义 |
| --- | --- |
| outbox | 扩展侧持久化写入队列（暂存队列） |
| snapshot | 桌面端导出给扩展的只读阅读快照 |
| change_seq | 增量快照游标（单调递增） |
| mutationId / queueId | 同一条写入请求的幂等键 |
| day_key / due_day | 本地日期字符串（`YYYY-MM-DD`） |
| er-w / er-s / er-t | 页面注入的三种自定义元素（词标注 / 难句标记 / 译文块） |
| pack | 版本化数据包（levels/vocab/lexicon/rules/prompts/channels） |

---

*本文档为架构设计，不含可运行业务代码。所有代码片段均为接口契约、SQL 结构、Schema 或规则伪代码。实现细节（函数级拆分、具体算法常量）由实施阶段决定并须遵守本文档契约。*

