# 05 · 增量任务拆解与验收清单

> 配套设计：`docs/04-INCREMENTAL-DESIGN.md`。
> 任务数：**12**（建议区间 8–14）。关键路径：**T05 → T06 → T07 → T08 → T09 → T10 → T12**（ECDICT 数据管道为前期重点）。
> 可并行先做：**T01（Rust SQL）、T02（文本流/定位）、T04（卡片状态机）、T05（词库下载）** 四者互不依赖，可同时开工。
> 硬性约束：本轮不改既有架构决策（桌面端唯一事实源、outbox 幂等、Key 只在桌面端）；不把 66MB 源 CSV 入仓；不写可运行代码以外的设计变更。

---

## 1. 任务总览

| ID | 标题 | 模块 | 依赖 | 优先级 | 主要交付 |
| --- | --- | --- | --- | --- | --- |
| T01 | SQL count 参数系统性修复 + 全组合回归 | Desktop / Rust | — | P0 | `build_list_where` 公共构造器、count/rows 命名参数化、144+ 组合单测 |
| T02 | 统一「可标注文本流」+ 词定位精准化 | Extension / 标注 | — | P0 | `dom/text-map.ts` 纯函数、`dataset.erAnnId` 身份匹配、偏移一致性断言 |
| T03 | 难句下划线高亮与「当前句」定位 | Extension / 标注 | T02 | P1 | `.er-sent-ann` span、sid 映射、双入口打开面板、active 态 |
| T04 | 卡片交互状态机 | Extension / UI | —（与 T02/T03 文件区域不重叠） | P0 | `card-controller.ts`、hover/click/外部点击/Esc/关闭按钮、异步竞态保护 |
| T05 | ECDICT 下载器 + 源锁文件 | 数据管道 / 脚本 | — | P0 | `fetch-ecdict.mjs`、`SOURCE.lock.json`、断点与 SHA-256 校验 |
| T06 | ECDICT 生成器（筛选/分级/释义/词形/分片） | 数据管道 / 脚本 | T05 | P0 | `gen-lexicon.mjs`、26 个真词库分片、`gen-report.json`、`--check` |
| T07 | 词库门禁增强 + 许可登记 | 数据管道 / 合规 | T06 | P0 | `check-packs.mjs` 增补、`vocab-licenses.md` 更新 |
| T08 | 打包接线 + 体积验证 | 数据管道 / 构建 | T06, T07 | P0 | 脚本接入、两端 packs 同步、体积门禁实测数据 |
| T09 | 卡片查询链路与降级文案 + 收词 concept | Extension / 业务 | T04, T08 | P1 | 真词库在预览/固定/收词三处生效、AI 未配置引导文案 |
| T10 | 离线链路与幂等回归测试 | 测试 | T01, T09 | P1 | 离线收词→连接→幂等导入 TS + Rust 回归用例 |
| T11 | 类型/契约/用户文档同步 | 文档 / 契约 | T09 | P2 | `USER-GUIDE.md` 说明、卡片/暂存文案、必要类型补充 |
| T12 | 全量回归与 5 问题真机验收 | QA | T01–T11 | P0 | 测试矩阵全绿、逐条真机步骤通过、验收记录 |

---

## 2. 任务详情

### T01 · SQL count 参数系统性修复 + 全组合回归

- **模块**：Desktop / Rust
- **依赖**：无（可立即并行开工）
- **涉及文件**：`desktop/src-tauri/src/commands.rs`（主改）；可新增 `desktop/src-tauri/src/query.rs` 或在 `commands.rs` 内 helper；`desktop/src-tauri/src/db.rs`（测试用内存池，只读不改）
- **交付**：
  1. `build_list_where(kind, filter, search)` 公共构造器，WHERE 全部命名占位符（`:filter/:today/:like`）；
  2. `list_words_inner` / `list_sentences_inner` 抽出，`#[tauri::command]` 仅转发；
  3. count 用 `named_params!{":filter",":today",":like"}`，rows 追加 `":limit",":offset"`；`ORDER BY` 的 `?1` 改 `:filter`；
  4. `#[cfg(test)]` 144+ 组合回归矩阵（9 filter × 4 search × 2 分页 × 2 实体）。
- **验收方式**：`cargo test --manifest-path desktop/src-tauri/Cargo.toml` 全绿（存量 0 failed + 新增矩阵全过）；手工连扩展收 1 词 1 句后打开「词库」「难句」列表非空且无红色 toast。

### T02 · 统一「可标注文本流」+ 词定位精准化

- **模块**：Extension / 标注与 DOM
- **依赖**：无（可立即并行开工）
- **涉及文件**：新增 `extension/src/content/dom/text-map.ts`；改 `extension/src/content/dom/dom.ts`、`extension/src/content/annotate/annotator.ts`、`tests/annotate-offset.test.ts`（新增）
- **交付**：
  1. `collectTextNodes` / `buildAnnotatableText` / `planWraps` 纯函数，`extractParagraphText` 与 `wrapRange` 共用同一 skip 谓词和 NBSP 归一化；
  2. 每个 `.er-ann` 写 `dataset.erAnnId = <paraIndex>:<idx>`，`ParaState.annById: Map`；
  3. `handleDocumentClick` 按 id O(1) 取 `AnnotationItem`，删除恒真的 `Math.abs(...)>=0`；保留 lemma+surface 作兜底；
  4. 包裹后校验 `span 文本 === a.surface`（归一化后），不一致写入诊断日志；
  5. 纯函数单测覆盖 `<a>`/`<code>`/`<button>`/NBSP/实体、同词多次出现。
- **验收方式**：`pnpm test` 全绿；真机在含链接的外刊页点第二个同词，卡片标题与该高亮 surface 完全一致。

### T03 · 难句下划线高亮与「当前句」定位

- **模块**：Extension / 标注
- **依赖**：T02
- **涉及文件**：`extension/src/content/annotate/annotator.ts`、`extension/src/content/ui/styles.ts`（或 annotator 内 `PAGE_CSS`）、`extension/src/content/bootstrap.ts`（仅 `showSentenceDetail` 区域，与 T04 区域不重叠）
- **交付**：
  1. `SentenceItem.start/end`（已存在，无需改 engine）按 trim 后范围 `wrapRange` 出 `.er-sent-ann` span，带 `data-er-sid`；**不加** `data-er-ui`；
  2. 样式：波浪下划线 + 浅底色 + hover/active 态；句先包、词后包；
  3. 「难」按钮与下划线点击走同一 `openSentence(sid, …)`；
  4. 面板顶部「当前句：…」+ 对应 span 加 `er-sent-active`，关闭时移除；
  5. `clearAll` 清空 `sentMap`，`unwrapAnnotations` 能解包句 span。
- **验收方式**：真机一段多句文章，每个「难」按钮对应句子有下划线；点下划线/按钮定位到同一句；点「还原」→ 面板清除并按当前设置重建标注（`.er-sent-ann`/`.er-sent-btn` 重新出现）；完全恢复原文使用扩展弹窗「关闭标注」。

### T04 · 卡片交互状态机

- **模块**：Extension / UI
- **依赖**：无；与 T02/T03 文件区域不重叠，可并行
- **涉及文件**：新增 `extension/src/content/ui/card-controller.ts`；改 `extension/src/content/ui/ui.ts`、`extension/src/content/bootstrap.ts`（`init`/`buildWordCard`/`openWordCard` 区域）、可能改 `extension/src/content/ui/styles.ts`
- **交付**：
  1. 状态机 `Hidden / HoverPending / HoverPreview / Pinned`（180ms 显示、150ms 隐藏宽限）；
  2. 事件：委托 `mouseover/mouseout`、词与卡片 `mouseenter/leave`、`click` 固定、`mousedown`+`composedPath()` 外部关闭、Esc、关闭按钮、URL 变化；
  3. `reqSeq` 竞态保护；预览骨架；预览无操作按钮、固定态保留 AI/收藏/添加例句/关闭；
  4. 词→卡片的透明桥接 CSS；`UiLayer` 暴露节点/回调，Esc 幂等。
- **验收方式**：真机逐项：悬浮出卡 → 移入保持 → 移开消失 → 点击固定 → 点空白关闭 → Esc 关闭 → 关闭按钮关闭 → 固定态收藏成功；快速连续划过多个词无内容错乱。

### T05 · ECDICT 下载器 + 源锁文件

- **模块**：数据管道 / 脚本
- **依赖**：无（关键路径起点，可立即并行）
- **涉及文件**：新增 `scripts/fetch-ecdict.mjs`、`data-packs/src/lexicon/SOURCE.lock.json`；`.gitignore`（可选，建议 `.tmp/` 已足够，若用 `.scratch/` 则补一行）
- **交付**：流式下载 + 进度 + `Range` 断点 + 3 次退避重试 + SHA-256 校验 + 固定 commit 信息写入 `SOURCE.lock.json`；`--url/--out/--sha256/--resume/--force/--timeout` 参数；命中缓存跳过。
- **验收方式**：实跑下载 HTTP 200、66MB 落 `.tmp/ecdict/ecdict.csv`、SHA 与锁文件一致；二次执行打印 `cache hit` 且文件未变；篡改文件后 `--check` 非零退出。

### T06 · ECDICT 生成器（筛选/分级/释义/词形/分片）

- **模块**：数据管道 / 脚本
- **依赖**：T05（关键路径）
- **涉及文件**：新增 `scripts/gen-lexicon.mjs`；输出覆盖 `data-packs/src/lexicon/lex-{a-z}.json`（26 个）；报告 `.tmp/ecdict/gen-report.json`；`package.json`（新增脚本入口）
- **交付**：按 §6.3 规则完成筛选、L0–L5 分级、中文释义 ≤20 码点、音标/词性提取、`exchange`+`morph-map.json` 别名展开、`meta.todoSource=false`、sources=ECDICT/MIT/commit；`--check` 逐字节幂等；`--max-words` 与降级策略。
- **验收方式**：`pnpm gen:lexicon` 生成 26 分片且 `count` 精确；`pnpm gen:lexicon --check` 二次执行 0 差异；报告显示 `infection`、`intersection` 命中且释义 ≤20 字；总词数达到主理人裁决的目标（默认 3 万）。

### T07 · 词库门禁增强 + 许可登记

- **模块**：数据管道 / 合规
- **依赖**：T06（关键路径）
- **涉及文件**：`scripts/check-packs.mjs`、`docs/compliance/vocab-licenses.md`、`data-packs/schema/lexicon-pack.schema.json`（如需放宽/补 `band/aliasOf`）
- **交付**：新增 `todoSource!==true`、总原始字节 ≤6MB/gzip ≤5MB/单片 ≤400KB、`infection` 抽样、`band` 范围校验；许可表替换为真实 ECDICT 条目（commit/MIT/获取日期/加工方式/分发范围）。
- **验收方式**：`pnpm check:packs` 全绿；人为把一个 `meaningZh` 改到 21 字 → 门禁失败并给出定位信息；许可表 URL 与 `SOURCE.lock.json` 一致。

### T08 · 打包接线 + 体积验证

- **模块**：数据管道 / 构建
- **依赖**：T06, T07（关键路径）
- **涉及文件**：`package.json`（`fetch:ecdict`/`gen:lexicon`/`check:lexicon` 脚本接入 `check:packs`/CI）、`scripts/build-packs.mjs`（确认无需改或最小改）、生成物 `extension/public/packs/lexicon/*`、`desktop/src-tauri/packs/lexicon/*`（均为 gitignore 的生成物）
- **交付**：`pnpm build:packs` 把真词库同步到扩展与桌面端；`pnpm build:extension` 产物含 26 个真分片；实测体积数据写入验收记录。
- **验收方式**：`ls` 两端 `packs/lexicon` 与 `data-packs/dist/lexicon` 的 sha256 清单一致；`extension/.output/chrome-mv3/packs/lexicon` 原始合计 ≤6MB、gzip ≤5MB；`build:extension` 退出码 0。

### T09 · 卡片查询链路与降级文案 + 收词 concept

- **模块**：Extension / 业务
- **依赖**：T04, T08（关键路径末端）
- **涉及文件**：`extension/src/content/bootstrap.ts`、`extension/src/bg/router.ts`（确认 `lexicon.lookup` 与 `handleIngestWord` 的 concept 透传）、`extension/src/pack/loader.ts`（如需分片预取/统计）
- **交付**：预览与固定卡片均优先用快照释义 → 内置词库释义；`er-sub` 明确来源；未命中显示引导文案；AI 按钮在固定态保留且未配置 Key 时给引导；`collectWord` 的 `concept.meaningSource='data_pack'` 随 outbox 落库。
- **验收方式**：断网 + 关桌面端，常见词 hover 即出中文释义；点收藏后侧栏暂存条目 payload 含 `meaningSource:'data_pack'`；未命中词显示引导且 AI 提示不再裸报错。

### T10 · 离线链路与幂等回归测试

- **模块**：测试
- **依赖**：T01, T09
- **涉及文件**：新增 `tests/offline-flow.test.ts`、`tests/fixtures/offline/*`；`desktop/src-tauri/src/commands.rs` 测试模块或 `desktop/src-tauri/tests/*`（复用 T01 内存池）
- **交付**：TS 侧覆盖「未连接→入队 queued→连接→排水→出队」状态机与 `meaningSource` 透传；Rust 侧覆盖重复 `mutationId` 回放不新增行、`words/sentences` 唯一索引兜底。
- **验收方式**：`pnpm test` 与 `cargo test` 全绿；新增用例数记入验收记录；真机：关桌面端收词 → 开桌面端 → 列表出现且无重复。

### T11 · 类型/契约/用户文档同步

- **模块**：文档 / 契约
- **依赖**：T09
- **涉及文件**：`docs/USER-GUIDE.md`、`packages/shared/*`（仅当新增字段需要类型）、`docs/acceptance-report.md`（追加本轮结果，非必须）、卡片/侧栏文案常量
- **交付**：用户指南补充「悬浮/固定卡片操作」「离线收词与释义」「词库来源与许可」；文案注明 ECDICT/MIT；`lexicon` entry 若新增 `band/aliasOf` 同步类型定义。
- **验收方式**：文档与实现逐条对照无矛盾；`pnpm typecheck` 通过。

### T12 · 全量回归与 5 问题真机验收

- **模块**：QA
- **依赖**：T01–T11
- **涉及文件**：`docs/acceptance-report.md`（或新增验收记录段）、无业务代码改动
- **交付**：§4 回归清单逐项打勾；5 个问题的真机证据（截图/日志/命令输出）；已知残留问题清单。
- **验收方式**：见 §4 完整清单；主理人确认 5 条全部关闭。

---

## 3. 依赖图与并行策略

```mermaid
graph TD
    T01["T01 SQL 修复"] --> T12["T12 全量回归"]
    T02["T02 文本流+词定位"] --> T03["T03 难句高亮"]
    T03 --> T12
    T04["T04 卡片状态机"] --> T09["T09 查询链路与降级"]
    T04 --> T12
    T05["T05 ECDICT 下载"] --> T06["T06 ECDICT 生成"]
    T06 --> T07["T07 门禁+许可"]
    T06 --> T08["T08 打包+体积"]
    T07 --> T08
    T08 --> T09
    T09 --> T10["T10 离线幂等回归"]
    T01 --> T10
    T09 --> T11["T11 文档同步"]
    T10 --> T12
    T11 --> T12
```

- **关键路径（最长链）**：`T05 → T06 → T07 → T08 → T09 → T10 → T12`（7 环）。词库管道是工期主导，应最先启动 T05。
- **可并行起点**：T01（纯 Rust，与 TS 完全隔离）、T02（标注层）、T04（UI 层，与 T02/T03 仅同文件不同函数区域，合并时按区域合并）、T05（纯脚本）。
- **依赖关系较浅**：T01/T02/T04/T05 均只依赖自身；除关键路径外无长线性链。
- **文件冲突提示**：`bootstrap.ts` 被 T03（`showSentenceDetail` 段）与 T04/T09（`init`/`buildWordCard`/`openWordCard` 段）修改——必须按函数区域切分， Engineer 合并时逐 hunk 对齐。

---

## 4. 回归验收清单

### 4.1 基线与命令（改动前先记录基线）

| 命令 | 基线期望 | 改动后要求 |
| --- | --- | --- |
| `pnpm test` | 7 个测试文件 / **79 用例全过**（主理人确认） | 79 + 新增用例全过，0 failed |
| `cargo test --manifest-path desktop/src-tauri/Cargo.toml` | 主理人称 **10 例**、`docs/acceptance-report.md` 记录 7 例 —— **以实跑数字为基线** | 0 failed，新增 144+ 组合矩阵全过 |
| `pnpm check:packs`（含 `check:lexicon`） | 现有门禁全绿 | 真词库门禁全绿（含 ≤20 字、体积、todoSource、infection 抽样） |
| `pnpm gen:lexicon --check` | 不存在（新增） | 二次生成 0 差异 |
| `pnpm build:packs` | 退出码 0 | 两端 packs sha256 一致 |
| `pnpm build:extension` | 退出码 0 | 产物 lexicon 原始 ≤6MB / gzip ≤5MB |
| `pnpm typecheck` | 退出码 0 | 退出码 0 |

### 4.2 五个问题逐条真机验收步骤

**问题 1（SQL）**
1. 配对扩展与桌面端，收 2 个词 + 1 个难句；
2. 打开桌面端「词库」「难句」Tab → 列表非空、无红色 toast；
3. 依次切换 filter：`全部/回收站/到期/学习中/复习中/已掌握/新词/已暂停/顽固`，各配「搜索为空 / 有关键词」→ 无错误、条数正确；
4. 「统计」「今日学习」数字与列表一致；
5. 对照 `cargo test` 矩阵全绿。

**问题 2（定位）**
1. 打开含 `<a>` 链接的英文段落（可用 `tests/fixtures/pages/*.html` 本地打开）；
2. 悬浮/点击一个高亮词 → 卡片标题/lemma/surface 与该 span 文本完全一致；
3. 同段两次出现同一词 → 点第二个，卡片仍显示该词（不跳到第一个）；
4. DevTools 控制台断言：`span.dataset.erAnnId` 能在对应 `ParaState.annById` 取回 item，且 `paragraphText.slice(item.start,item.end) === item.surface`；
5. 刷新/重标注后重复 2–4，结果稳定。

**问题 3（难句高亮）**
1. 打开一篇多句英文文章 → 每个「难」按钮附近对应句子有波浪下划线（`.er-sent-ann`）；
2. 点下划线 → 面板顶部出现「当前句：…」，文本与下划线内容一致；
3. 点「难」按钮 → 同样打开且为同一句；点另一句 → 旧面板移除、新面板出现；
4. 点「还原」→ 翻译面板清除、标注按当前密度设置重建（`.er-sent-ann`/`.er-sent-btn` 重新出现）；完全恢复原文请使用扩展弹窗的「关闭标注」。

**问题 4（卡片交互）**
1. 悬浮常见词（如 `infection`）→ **150–300ms 内**出现带中文释义的卡片，含音标/词性；
2. 鼠标从词移到卡片上 → 卡片不消失；移开到页面空白 → 自动消失；
3. 点击单词 → 卡片固定；点页面空白 → 关闭；按 Esc → 关闭；点关闭按钮 → 关闭；
4. 固定态依次点「收藏生词」「AI 释义」「添加例句」→ 操作可用；未配置 AI 时提示为引导文案而非裸错误；
5. 断开网络并关闭桌面端 → 重复 1 与 4，内置释义仍正常；
6. 快速连续划过 10 个词 → 卡片内容与最后悬浮词一致（无竞态错乱）。

**问题 5（离线）**
1. 完全关闭桌面端；浏览器打开英文页，收 3 词 + 1 句；
2. 侧栏「暂存」显示 4 条 `pending`、toast 提示「已保存到暂存」；收词时 hover/点击仍有中文释义；
3. 启动桌面端 → 自动排水 → 侧栏暂存归零；桌面「词库」「难句」出现 4 条，释义来源标记 `data_pack`；
4. 杀桌面端进程后重启再同步一次 → 无重复条目（`mutationId` 幂等）；
5. 从未配对状态重复 1–4 → 行为一致（outbox 长期暂存，上限 2000 提示正常）。

### 4.3 完成定义（DoD）

- [ ] T01–T12 全部状态为 completed；
- [ ] §4.1 所有命令 0 failed，基线数字与新增数字均记录；
- [ ] §4.2 五个问题逐条真机通过，证据（截图/日志）归档；
- [ ] `docs/compliance/vocab-licenses.md` 已登记 ECDICT/MIT/固定 commit，26 分片 `meta.sources` 与之相符；
- [ ] 66MB 源 CSV 未进入 git（`.tmp/ecdict/` 被忽略）；
- [ ] 未新增插件侧 AI Key 配置入口，未破坏桌面端唯一事实源与 outbox 幂等；
- [ ] 主理人对 §8 的 8 个待裁决问题给出结论并记录（若与实现有偏差，仅允许调整阈值/文案，不改变架构约束）。
