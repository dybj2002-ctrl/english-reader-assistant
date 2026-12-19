# 04 · 增量架构设计（真实使用反馈修复 + 内置离线词库）

> 文档版本：v1.0（增量迭代设计）
> 基线文档：`docs/01-PRD.md` v1.2、`docs/02-ARCHITECTURE.md` v1.1、`docs/03-IMPLEMENTATION-PLAN.md` v1.1
> 适用范围：M0–M5 已完成代码基础上的**增量修改**，不重构既有架构。
> 硬约束（已与用户拍板，不可变更）：
> 1. 释义方案 = **内置离线真词库 ECDICT**；不在插件侧配置 AI Key，不接在线词典 API。
> 2. 卡片交互 = 悬浮出卡 → 移开自动消失；点击单词 → 卡片固定；点击卡片外任意空白 → 关闭（保留关闭按钮）。
> 3. 桌面端仍是唯一事实源；收词仍走 outbox 幂等导入；AI Key 只存在于桌面端。

---

## 0. 五个问题的方案总览

| # | 用户现象 | 根因定位 | 方案一句话 | 主要文件 | 依赖词库？ |
| --- | --- | --- | --- | --- | --- |
| 1 | 收词成功但「词库/难句」空白 + 红色 toast「Wrong number of parameters…」 | `list_words` / `list_sentences` 的 count 查询按条件动态拼 WHERE，却固定传入 rows 查询的参数列表（含 `limit/offset`），参数个数与占位符不符 | 改为**命名参数 + 条件与参数同源生成**，count/rows 各自按实际引用传参；加全组合回归测试 | `desktop/src-tauri/src/commands.rs`（+新增测试模块） | 否 |
| 2 | 高亮位置偏移：标题 "on of ai and"，实际词条是 "intersection" | ① `handleDocumentClick` 用 `lemma+surface+恒真条件` 猜词条，同词多次出现会取错；② engine 的偏移来自 `extractParagraphText`（textContent 含 `<a>/<button>/<code>` 内文本），`wrapRange` 的 TreeWalker 却跳过这些节点，文本流不一致 → 偏移漂移 | ① 每个高亮 span 用 `dataset` 携带 **annotation 唯一 id**，点击时 O(1) 精确取回；② 抽取与包裹共用同一个「可标注文本流」纯函数，彻底消除漂移 | `content/dom/dom.ts`（+新 `text-map.ts`）、`content/annotate/annotator.ts`、`engine/*` | 否 |
| 3 | 「难」按钮点开定位不准，看不出标的是哪句 | 按钮 `appendChild` 到段末，与句子无视觉关联；CSS 里 `.er-sent-ann` 已定义但从未使用 | 用 `SentenceItem` 已有的 `paraIndex/start/end` 直接 `wrapRange` 出 `.er-sent-ann` 波浪下划线；点下划线或「难」均可打开面板，并显示「当前句」 | `content/annotate/annotator.ts`、`content/ui/styles.ts`、`content/bootstrap.ts` | 否 |
| 4 | 悬浮无反应；点击后「暂无释义」；AI 释义报未配置 | 只有 click 无 hover；词库是 19 词占位样例（`todoSource:true`，且不含 infection）；无「点外部关闭」逻辑 | ① 卡片交互状态机（hover 预览 / click 固定 / 外部点击 / Esc / 关闭按钮）；② 替换为 ECDICT 真词库；③ 未命中才显示 AI 释义入口（AI 仍在桌面端） | `content/ui/ui.ts`、新 `content/ui/card-controller.ts`、`content/bootstrap.ts`、`bg/router.ts`、`pack/loader.ts` | **是**（释义） |
| 5 | 不开桌面端也想收词 + 看释义 | outbox 已实现（架构 §10）；缺的是**离线释义数据源** | 明确已支持清单；本次补齐内置 ECDICT 词库作为 hover/点击的本地释义源，收词时 concept 一并落 outbox | `scripts/*`、`data-packs/*`、`docs/compliance/vocab-licenses.md`、`content/bootstrap.ts` | **是**（释义） |

关键路径：**ECDICT 数据管道（T05→T06→T07→T08）工作量最大且是问题 4/5 的前置**；SQL 修复（T01）、标注定位（T02）、卡片状态机（T04）可与管道并行先做。

---

## 1. 问题 1：SQL count 参数错误的系统性修复

### 1.1 根因复核（已逐行确认）

`desktop/src-tauri/src/commands.rs`：

- `list_words`（L104–139）：`where_sql` 由 `filter` 和 `search` 动态拼出，占位符是**条件式**的：
  - `filter='all'` 且 `search=''` → `1=1 AND i.status='active'`，**0 个占位符**；
  - `filter='due'` → 额外 `r.due_day<=?2`；`filter='learning'…` → `r.state=?1`；有 search → `LIKE ?3`。
  - 但 count 查询（L126）固定传 `params![filter, today, like, limit, offset]`（5 个），rows 查询（L135）也传同样 5 个且 rows 里 `LIMIT ?4 OFFSET ?5` 确实用到。
  - ⇒ 当 count SQL 的占位符数 ≠ 5 时，rusqlite 报 `Wrong number of parameters passed to query`。用户实测的 `Got 1, needed 0` 即某一分支的实际计数表现（不同 rusqlite 版本/分支下数字可能不同，但机制一致）。
- `list_sentences`（L266–297）同构缺陷：count 传 3 个参数，rows 传 5 个。

这不是单点 bug，而是**「动态 SQL 片段」与「静态参数列表」耦合**的设计缺陷：任何新增 filter/search 条件都可能再次引入参数错位。

### 1.2 修复方案：命名参数 + 查询构造器（条件与参数同源）

**原则**：WHERE 片段只用**命名占位符**；count 与 rows 共用同一个 `where_sql`，但**各自按实际引用绑定参数**。注意 rusqlite（0.32 实测）的真实行为：对 SQL 中**未引用**的命名参数会抛 `InvalidParameterName`，**不能**传「超集」——因此实现采用 `push_named!` 宏**逐名探测**：先对每条查询的**完整 SQL**（count 含 WHERE，rows 含 WHERE + ORDER BY + LIMIT）`prepare`，再逐一用 `parameter_index(name)` 探测候选名，**只绑定该条 SQL 实际引用的参数**。候选名单固定为五项（`:filter/:today/:like/:limit/:offset`），动态 WHERE 的占位符与绑定天然对齐，从机制上杜绝参数个数错位。

契约伪代码（Rust， Engineer 按此实现）：

```rust
// 新增：desktop/src-tauri/src/query.rs（或 commands.rs 内私有 helper）
pub struct ListWhere { pub sql: String, pub like: String }

pub fn build_list_where(kind: &str, filter: &str, search: &str) -> ApiResult<ListWhere> {
    let mut w = String::from("1=1");
    match filter {
        "trash"  => w.push_str(" AND i.status='trashed'"),
        "all"    => w.push_str(" AND i.status='active'"),
        "due"    => w.push_str(" AND i.status='active' AND r.state IN ('learning','review') AND r.due_day IS NOT NULL AND r.due_day<=:today"),
        "learning"|"review"|"mastered"|"new"|"suspended"
                 => w.push_str(" AND i.status='active' AND r.state=:filter"),
        "stubborn"=> w.push_str(" AND i.status='active' AND r.stubborn=1"),
        _ => return Err(ApiError::validation("filter 非法")),
    }
    let like = format!("%{}%", search.trim().to_lowercase());
    if !search.trim().is_empty() {
        // words 用 w.lemma_lower / w.meaning_primary；sentences 用 LOWER(s.text) / s.translation
        w.push_str(&search_predicate(kind)); // 内含 :like（可引用两次，命名参数天然支持）
    }
    Ok(ListWhere { sql: w, like })
}
```

```rust
// 逐名探测宏：候选名固定五项，仅当完整 SQL 中确实引用该名才绑定
macro_rules! push_named {
    ($params:expr, $stmt:expr, $($name:literal => $val:expr),+ $(,)?) => {{
        $( if $stmt.parameter_index($name)?.is_some() {
               $params.push(($name, $val as &dyn ToSql));
           } )+
    }};
}

// list_words_inner（供 command 与单测共用）
let q = build_list_where("words", &filter, &search)?;
let sql_count = format!("SELECT COUNT(*) FROM words w JOIN items i ON i.id=w.item_id
                         LEFT JOIN reviews r ON r.item_id=i.id WHERE {}", q.sql);
let stmt_count = conn.prepare(&sql_count)?;
let mut cp: Vec<(&str, &dyn ToSql)> = Vec::new();
push_named!(cp, stmt_count, ":filter" => filter, ":today" => today, ":like" => q.like);
let total: i64 = stmt_count.query_row(&cp[..], |r| r.get(0))?;

let sql_rows = format!(
    "SELECT … FROM words w JOIN items i … LEFT JOIN reviews r … WHERE {}
     ORDER BY (SELECT CASE WHEN :filter='trash' THEN i.deleted_at END) DESC,
              i.updated_at DESC, i.id DESC LIMIT :limit OFFSET :offset", q.sql);
let mut stmt = conn.prepare(&sql_rows)?;
let mut rp: Vec<(&str, &dyn ToSql)> = Vec::new();
push_named!(rp, stmt, ":filter" => filter, ":today" => today, ":like" => q.like,
            ":limit" => limit, ":offset" => offset);
let rows = stmt.query_map(&rp[..], |row| word_row_to_json(&conn, row))?;
```

- 所有 `?1/?2/?3/?4/?5` **全部改为命名参数**（含 `ORDER BY` 里的 `:filter`），避免位置索引与命名混用导致计数歧义。
- `list_sentences` 同样改造，抽公共 `build_list_where`，只替换 search 谓词部分。
- 为可测试性，把两个 command 的数据访问逻辑抽成 `list_words_inner(conn: &Connection, …)` / `list_sentences_inner(conn: &Connection, …)`；`#[tauri::command]` 包装函数只负责 `conn_of()` 后转发。这样单测可用 `db::init_memory_pool()` 直接调用，**无需构造 `AppState`**。

### 1.3 回归测试矩阵（必须全绿）

在 `commands.rs` 新增 `#[cfg(test)] mod tests`（或放 `desktop/src-tauri/tests/list_queries.rs`），用 `init_memory_pool()` + 直接 SQL 插入最小数据（1 条 active word、1 条 trashed word、1 条 sentence、对应 reviews），遍历：

| 维度 | 取值 |
| --- | --- |
| 实体 | `word` / `sentence` |
| filter | `all`, `trash`, `due`, `learning`, `review`, `mastered`, `new`, `suspended`, `stubborn`, 非法值 |
| search | `''`（空）, `'   '`（纯空格）, `'inter'`, `'交叉'`（中文） |
| 分页 | `(limit=50, offset=0)`, `(limit=1, offset=2)` |

断言：① 合法组合不返回 `Err`（尤其不再出现 `InvalidParameterCount`）；② `total` 与 `items.len()` 与手工 SQL 计数一致；③ `filter='trash'` 排序用 `deleted_at`；④ 非法 filter 返回 `ER` 校验错误。共约 **9×4×2×2 = 144+ 组合 × 2 实体**，全部通过。

> 存量 Rust 用例（主理人记录 10 例 / 验收报告记录 7 例，以实跑为准）必须 **0 failed**。

---

## 2. 问题 2：词定位精准化（身份 + 偏移双修复）

### 2.1 根因复核

1. **身份匹配失效**：`annotator.ts:209`
   ```ts
   st?.items.find(it => it.lemma === lemma &&
       Math.abs((it.start + it.end) / 2 - 0) >= 0 &&  // ← 恒真，无效条件
       it.surface === surface)
   ```
   - 恒真条件说明代码本意是「按位置找最近项」但从未实现；
   - 用 `lemma+surface` 在**同一段出现多次**（如 `intersection … intersection`）时永远返回第一个，卡片标题与点击的高亮不是同一个 annotation。
2. **偏移漂移**：engine 的 `AnnotationItem.start/end` 由 `annotateArticle(texts)` 计算，`texts` 来自 `extractParagraphText`（`dom.ts:80-84`）：克隆节点后删除 `[data-er-ui]/script/style/noscript`，再取 `textContent`。它**保留**了 `<a>`、`<button>`、`<code>`、`<pre>`、SVG 内的文本。
   而 `wrapRange`（`dom.ts:93-126`）的 TreeWalker 经 `isSkippedTextParent`（L86-90）**跳过** `A/CODE/BUTTON/PRE/SVG/…` 内的文本节点。
   ⇒ 两个文本流不同：只要段落中出现链接（外刊网页极常见），链接之后的字符偏移就整体前移 `len(链接文本)`，出现「高亮 on of ai and，词条却是 intersection」的错位。NBSP 归一化也只在 `extractParagraphText` 做、`wrapRange` 不做（虽然长度 1:1，不走样，但两套逻辑易再次分叉）。

### 2.2 方案 A：dataset 携带 annotation 身份（解决"取错词条"）

`AnnotationItem` 由 engine 生成时带 `paraIndex/start/end/kind/channel/…`，本身已是完整身份。渲染时把**段内序号**写进 span：

```ts
// annotator.ts annotateAll 内
result.paragraphs.forEach((pa) => {
  const st: ParaState = { ..., items: pa.annotations, annById: new Map(), ... };
  pa.annotations.forEach((a, idx) => {
    const annId = `${pa.paraIndex}:${idx}`;              // 稳定、可序列化
    st.annById.set(annId, a);
    const nodes = wrapRange(el, a.start, a.end, (span) => {
      span.className = `er-ann er-${a.channel} er-kind-${a.kind}`;
      span.dataset.erAnnId = annId;                      // ★ 新增：唯一身份
      span.dataset.erLemma = a.lemma;                    // 保留，做展示/兼容
      span.dataset.erSurface = a.surface;
      span.dataset.erKind = a.kind;
      span.dataset.erChannel = a.channel;
    });
    // 包裹后校验：文本必须等于 surface（归一化后），否则记诊断并跳过该 span 的交互
    if (nodes.length && normalizedConcat(nodes) !== normalize(a.surface)) {
      reportMismatch(annId, a, nodes);
    }
  });
});
```

`handleDocumentClick` 改为：

```ts
const annId = ann.dataset.erAnnId;
const item = (annId && st?.annById.get(annId)) ||
             st?.items.find(it => it.lemma === lemma && it.surface === surface); // 仅兜底
```

- 不再依赖 `Math.abs(...)` 恒真条件；
- `ParaState` 增加 `annById: Map<string, AnnotationItem>`；`clearAll/clearPara` 一并清空；
- 同一词第 N 次出现点击第 N 个 span → 精确返回第 N 个 `AnnotationItem`，其 `start/end/surface` 与高亮严格一致。

### 2.3 方案 B：统一「可标注文本流」（解决"偏移漂移"）

新增纯函数模块 `extension/src/content/dom/text-map.ts`（**不依赖 DOM API 的核心逻辑**，便于 `environment:'node'` 的 vitest 直接测试）：

```ts
export interface TextPiece { text: string; skippable: boolean; start: number; end: number }
export function buildTextPieces(rawPieces: Array<{ text: string; skippable: boolean; tag?: string }>): {
  text: string;                       // 归一化后的可标注文本（engine 的唯一输入）
  pieces: TextPiece[];                // 每个 piece 在 text 中的 [start,end)
} {
  // 顺序拼接非 skippable 片段；normalize NBSP→空格（长度 1:1 保持偏移）
}
export function planWraps(pieces: TextPiece[], start: number, end: number):
  Array<{ pieceIndex: number; localStart: number; localEnd: number }> { … }
```

`dom.ts` 三个函数全部改为消费同一份 pieces：

| 函数 | 改造后职责 |
| --- | --- |
| `extractParagraphText(el)` | 用共享 walker 收集文本节点 → `buildTextPieces()` 生成 `text`（**engine 输入**） |
| `wrapRange(root,start,end,…)` | 用**同一个 walker** 收集 → `planWraps(pieces,start,end)` → 按 piece 定位并 `splitText` 包裹 |
| `rectOfTextRange(root,start,end)` | 同样用 `planWraps` 定位 rect |

共享 walker 的 skip 判定统一为：`p.closest('[data-er-ui], script, style, noscript, pre, code, a, button, textarea, select, svg')` 或不可见节点。这样：

- engine 的 `start/end` 与 DOM 包裹的坐标系**逐字符一致**；
- `<a>` 内文本既不会被 engine 计偏移，也不会被 wrap 命中 —— 链接前后不再漂移；
- `unwrapAnnotations` 仍用 `root.normalize()` 合并文本节点，下一次 `annotateAll` 从头构建 pieces，幂等。

**注意**：`wrapRange` 逐条 annotation 顺序调用，包裹产生的新 `<span>` 不带 `data-er-ui`、不在 skip 名单，故文本流不变；但 `.er-sent-ann`（问题 3）也须遵守同样规则。

**副作用说明**：统一后 `extractParagraphText` 不再包含 `<a>`/`<code>` 等节点内的文本，因此「翻译本段」与「例句片段」也会同步少掉这些文本——这是与标注坐标一致的**预期行为**（避免例句里出现与高亮不匹配的杂乱链接文字）。若主理人希望翻译仍保留链接文本，可另加一个 `extractFullTextForTranslation()`，不复用标注文本流。

**测试**（不新增依赖）：`tests/text-map.test.ts` 用普通数组构造 `rawPieces`（含 `skippable:true` 的链接片段）→ 断言 `buildTextPieces().text`、`planWraps()` 结果与预期 `start/end` 对齐；再新增一个基于真实 HTML fixture 的规则测试：断言 `annotateArticle()` 输出中 `surface` 恒等于 `text.slice(start,end)`（现有 `tests/annotate-golden.test.ts` 已用 fixtures 文本，可扩展此断言，覆盖含 `<a>` 的页面 fixture）。

---

## 3. 问题 3：难句文本高亮与定位

### 3.1 现状与结论

- `SentenceItem` **已经包含** `paraIndex/start/end/text/score/features`（`engine/types.ts:38-45`），engine 在 `annotateArticle` L199 正确填入 `s.start/s.end`（来自 `splitSentences`，基于段落文本坐标）。⇒ **无需修改 engine**。
- `annotator.ts:134-146` 只把「难」按钮 `appendChild` 到段末；`PAGE_CSS` 中 `.er-sent-ann` 从未被使用。段内多句时按钮全挤在段尾，用户无法判定对应关系。

### 3.2 方案

```ts
// annotator.ts：句子先包裹（低层级样式），词后包裹（高层级样式）
for (const s of sents) {
  const sid = `s-${++anonymSeq}`;
  this.sentMap.set(sid, s);

  // 去掉 splitSentences 带进来的首尾空白，避免下划线覆盖多余空格
  const lead = s.text.length - s.text.trimStart().length;
  const tail = s.text.length - s.text.trimEnd().length;
  const spanNodes = wrapRange(el, s.start + lead, s.end - tail, (span) => {
    span.className = 'er-sent-ann';
    span.dataset.erSid = sid;
    // 注意：绝不能给该 span 加 data-er-ui，否则会被文本流 walker 跳过（见下方说明）
  });
  st.sentNodes.push(...spanNodes);

  const m = document.createElement('button');
  m.className = 'er-sent-btn'; m.dataset.sid = sid;
  m.addEventListener('click', (e) => { e.stopPropagation(); this.openSentence(sid, el, st); });
  el.appendChild(m); st.injected.push(m);
}
```

> **重要取舍**：不能给 `.er-sent-ann` 加 `data-er-ui`，否则它会被文本流 walker 跳过，反而破坏问题 2 的统一文本流（后续词标注会错位）。正确做法是 walker 的 skip 名单**不包含** `.er-sent-ann`，并在 CSS 中用低优先级样式（仅 `border-bottom`/`background`，不设 `font-weight`），让内部 `.er-ann` 的词样式胜出。

样式（`annotator.ts` 的 `PAGE_CSS`）：

```css
.er-sent-ann { border-bottom: 2px wavy rgba(217,119,6,.75); background: rgba(251,191,36,.12); cursor: pointer; }
.er-sent-ann.er-sent-active { background: rgba(251,191,36,.30); border-bottom-color:#b45309; }
.er-sent-ann:hover { background: rgba(251,191,36,.26); }
```

交互：

1. 新增委托监听（与词 click 同一 `handleDocumentClick` 内先判 `.er-sent-ann`）：点下划线 → 从 `sentMap.get(sid)` 取 `SentenceItem` → `onSentenceClick(item, para, st.panels)`。
2. 「难」按钮复用同一个 `openSentence(sid, …)`，两条入口行为完全一致。
3. `showSentenceDetail` 面板顶部增加显式提示：`当前句：<item.text>`（与下划线文本一致），并给对应 span 加 `er-sent-active`；关闭面板时移除该 class。
4. `clearPara` 时 `unwrapAnnotations` 已包含 `.er-sent-ann` 选择器；`clearAll` 同时清空 `sentMap`，避免 stale sid。
5. 顺序：**先包句子、后包词**，词 span 落在句 span 内，视觉上「句中高亮词」互不遮挡。

---

## 4. 问题 4：卡片交互状态机（悬浮预览 / 点击固定 / 外部关闭）

### 4.1 现状

`content/bootstrap.ts` 只在 `init()` 注册 `document.addEventListener('click', this.annotator.handleDocumentClick, true)`（L60）；`UiLayer.showCard/hideCard`（`ui.ts:78-85`）只提供显示/隐藏，无状态；`UiLayer.onKey`（L46）已处理 Esc。无 hover、无「点外部关闭」、无鼠标移入卡片保持。

### 4.2 状态机

```mermaid
stateDiagram-v2
    [*] --> Hidden
    Hidden --> HoverPending: mouseover .er-ann（记录 annId + rect，取消旧定时器，reqSeq++）
    HoverPending --> Hidden: mouseleave 且在 180ms 内未再次进入 / 请求被新 reqSeq 作废
    HoverPending --> Pinned: click 同词（取消 hover 定时器，reqSeq++）
    HoverPending --> HoverPreview: 180ms 到且 lookup 返回（渲染精简预览卡）
    HoverPreview --> HoverPreview: mouseenter 卡片（取消 hide 定时器，保持）
    HoverPreview --> Hidden: mouseleave 词且 150ms 宽限内未进入卡片
    HoverPreview --> Pinned: click（同一词或另一词，切换为完整卡片）
    HoverPreview --> HoverPending: mouseover 另一词（reqSeq++，旧结果作废）
    Pinned --> Pinned: 点卡片内 AI释义/收藏/添加例句（只更新卡片内容）
    Pinned --> Pinned: click 另一 .er-ann（切换固定目标，reqSeq++）
    Pinned --> Hidden: 点卡片外空白 / Esc / 关闭按钮 / URL 变化 / 页面重标注
    Hidden --> Hidden: 收到旧 reqSeq 的异步结果（丢弃）
```

### 4.3 事件与实现要点

| 事件 | 监听位置 | 行为 |
| --- | --- | --- |
| `mouseover` `.er-ann`（委托） | `document`（capture） | 取 `dataset.erAnnId` + `getBoundingClientRect()`；清旧 hover timer；`reqSeq++`；启动 **180ms** 显示定时器 |
| `mouseout` `.er-ann` | `document`（capture） | `relatedTarget` 若在卡片内 → 不清；否则启动 **150ms** 隐藏定时器（宽限期用于跨越词→卡片间隙） |
| `mouseenter/leave` 卡片 | 每次 `showCard` 后给 content 节点绑定（ShadowRoot 内） | 进入 → 取消隐藏定时器；离开 → 启动隐藏定时器 |
| `click` `.er-ann` | 现有 `handleDocumentClick` | `stopPropagation`；取消所有定时器；`reqSeq++`；渲染**完整卡片**（含操作区）；state = Pinned |
| `mousedown` 文档 | `document`（capture） | 用 `event.composedPath()` 判断：若 `path` 不含卡片节点、不含 `.er-ann`、不含其它 `[data-er-ui]` → 关闭。**用 mousedown 而非 click，避免与词条 click 互相竞态**；用户点另一词时因命中 `.er-ann` 跳过关闭，由 click 切换到新词 |
| `keydown` Esc | `UiLayer` 已有 + 控制器自身 | 统一调用 `close()`（幂等），state = Hidden |
| 关闭按钮 | `buildWordCard` 已有 | 改为调用 `close()` |
| `chrome.runtime.onMessage` / URL 变化 | `bootstrap` 已有 `rebuild` 分支 | 关闭卡片，防止锚点 DOM 失效 |

**竞态控制**：`lexicon.lookup` 是异步的（首次可能 fetch 分片 JSON）。控制器持有 `reqSeq`，只有 `(seq, annId)` 与当前完全一致时才渲染结果；旧请求结果直接丢弃。hover 立即渲染一个「查询中…」骨架，避免空白闪烁。

**性能**：`lookupLexicon`（`pack/loader.ts:145-150`）按首字母取分片，loader 内已有 **LRU ≤6 片**（L119-143）。首次 hover 某字母约 fetch 100–200KB，后续为 Map O(1)。预览卡不发起任何 AI/网络请求。

**视觉**：`UiLayer.showCard` 的 8px 间隙用 CSS 透明桥接（`.er-layer::before` 覆盖词与卡片之间的空隙）或把 `placeNear` 的下移量改为 4px + 卡片 `padding-top:6px`，确保鼠标从词移到卡片不触发 `mouseleave`（宽限期兜底）。

**预览 vs 固定卡片内容**：

| 区域 | 悬浮预览 | 点击固定 |
| --- | --- | --- |
| 词形/音标/词性 | ✅ | ✅ |
| 中文释义（来自快照 → 内置词库） | ✅ | ✅ |
| 例句片段 | ✅（截断 120 字） | ✅（截断 220 字） |
| AI 释义 / 收藏 / 添加例句 / 关闭 | ❌（底部提示「单击固定以操作」） | ✅（全部保留） |

**未命中降级**：内置词库未命中时，预览显示「内置词库未收录 · 单击固定后可用 AI 释义（需桌面端）」；固定态保留 AI 按钮。若桌面端未连接或未配置模型，沿用现有提示并改为引导式文案：「AI 释义需启动桌面端并在 设置 → AI 模型 中配置」，不再直接抛 "未配置AI模型" 的裸错误。

**涉及文件**：新增 `content/ui/card-controller.ts`；修改 `content/ui/ui.ts`（`showCard/hideCard` 暴露回调/节点、Esc 统一）、`content/bootstrap.ts`（`buildWordCard` 拆 `preview/pinned` 两种渲染、`openWordCard` 改异步注入、`init` 注册 hover/outside 监听）、`content/msg.ts`（如需）、`bg/router.ts`（`lexicon.lookup` 保持）。

---

## 5. 问题 5：离线链路梳理（已支持 vs 本次补齐）

### 5.1 已支持（架构 02 §10 已有设计，代码已落地）

| 能力 | 证据 | 结论 |
| --- | --- | --- |
| 桌面端未启动时收词/收句暂存 | `outbox-sync.ts:115-126` `submitMutationImmediate`：**先入队再排水**；`ensureConnected()` false 时 `drainOutbox` 直接返回 → 返回 `{status:'queued'}` | ✅ 已支持 |
| 连接恢复自动批量导入 | `outbox-sync.ts:23-113` 排水（≤50/批、指数退避 1/2/4/8/16s、5 次失败转 failed）；`registerAlarms` 每 5 分钟（L141-157） | ✅ 已支持 |
| 幂等 | `queueId = mutationId` → 桌面端 `processed_mutations` 回放；业务唯一索引 `words(lemma_lower,kind,lang)` / `sentences(norm_hash)` / `examples(word_item_id,norm_hash)`（架构 §10.3） | ✅ 已支持 |
| 已入库样式离线可用 | 快照持久化 IndexedDB，页面先用缓存渲染（架构 §10.4；`store/snapshot.ts`） | ✅ 已支持 |
| 翻译不依赖桌面端 | `trans.translate` 走本地 provider 编排 + 缓存（架构 §1.4 表） | ✅ 已支持（联网 provider 本身另论） |
| 暂存可视化/重试/删除 | `ui/pages/SidePanel.tsx` 有「暂存」Tab、`outbox.summary/list/drain/retry/delete` 按钮 | ✅ 已支持 |
| AI 释义/拆解 | 只在桌面端代理（`ai-client.ts` → router `ai.meanings`/`ai.structure`），离线不可用 | ✅ 符合「Key 只在桌面端」硬约束 |

### 5.2 本次补齐

1. **离线释义源（核心）**：用 ECDICT 真词库替换 19 词占位样例。hover/点击词条走 `lexicon.lookup`，全程本地 fetch 扩展内置 JSON，**无需桌面端、无需联网、无需 Key**。
2. **收词时携带离线释义**：`bg/router.ts:33-36` `handleIngestWord` 在 `concept` 为空时已调用 `lookupLexicon` 并写入 `meaningSource:'data_pack'`；桌面端 `repo::validate_meaning_source` 允许 `data_pack`（`repo.rs:200-202`）。真词库接入后，离线收词的 `word.add` 载荷自带真实中文释义，导入桌面端即写入 `meaning_primary`。**无需改协议**。
3. **交互提示**：卡片与侧栏文案明确「未启动桌面端也能收词与看释义；启动后自动导入」。
4. **回归**：新增「离线收词 → 连接 → 幂等导入」端到端单测（TS 侧 outbox 状态机 + Rust 侧重复 mutationId 回放）。

### 5.3 离线查询链路（时序）

```mermaid
sequenceDiagram
    participant U as 用户
    participant CS as content script (CardController)
    participant LG as pack/loader.ts
    participant PK as 扩展内置 packs/lexicon/lex-*.json
    participant OB as IDB outbox
    participant DT as 桌面端 /v1/mutations

    U->>CS: hover / click 标注词 (lemma)
    CS->>LG: lexicon.lookup(lemma) [lexicon.lookup via sendBg]
    LG->>PK: fetch lex-{首字母}.json (LRU≤6)
    PK-->>LG: entries
    LG-->>CS: {ipa,pos,meaningZh} 或 null
    alt 命中
        CS-->>U: 预览/固定卡片直接显示中文释义（离线）
    else 未命中
        CS-->>U: 「内置词库未收录；固定后可 AI 释义（需桌面端）」
    end
    U->>CS: 点「收藏生词」
    CS->>OB: word.add（concept 含 data_pack 释义；桌面端未启动时 status=queued）
    Note over OB,DT: 桌面端启动 → 连接恢复 → 自动排水（≤50/批）
    OB->>DT: POST /v1/mutations（mutationId=queueId）
    DT-->>OB: 幂等回执（processed_mutations 回放）
    OB-->>CS: outbox.changed → 侧栏「同步完成」
```

---

## 6. ECDICT 内置词库数据管道（本次新增，重点）

### 6.1 全景

```mermaid
flowchart LR
    A[下载脚本 fetch-ecdict.mjs<br/>raw GitHub ecdict.csv] -->|断点/校验/SHA256| B[.tmp/ecdict/ecdict.csv<br/>66MB 不进仓库]
    B --> C[生成脚本 gen-lexicon.mjs<br/>解析/筛选/分级/释义/词形]
    L[levels.json + known-L*.json<br/>morph-map.json] --> C
    C --> D[data-packs/src/lexicon/lex-a..z.json<br/>真实条目 + meta.sources=ECDICT/MIT]
    C --> R[.tmp/ecdict/gen-report.json<br/>计数/体积/等级分布]
    D --> E[check-packs.mjs 门禁<br/>schema/许可/≤20字/体积/--check 幂等]
    E --> F[build-packs.mjs<br/>→ dist → extension/public/packs<br/>→ desktop/src-tauri/packs]
    F --> G[loader.ts lookupLexicon<br/>LRU≤6 分片]
    E --> H[docs/compliance/vocab-licenses.md<br/>登记来源/许可/URL/commit]
```

### 6.2 下载脚本 `scripts/fetch-ecdict.mjs`

| 项 | 设计 |
| --- | --- |
| 源 | `https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv`（已实测 200；约 66MB / 76 万词）。备选：`ecdict-sqlite-28.zip`（release，作为 P2 `--from-sqlite` 扩展点） |
| 参数 | `--url <url>`、`--out <path>`（默认 `.tmp/ecdict/ecdict.csv`）、`--sha256 <hex>`、`--resume`、`--force`、`--timeout <ms>` |
| 落盘 | Node `fetch` 流式写文件；每 5MB 打进度；不进仓库（`.tmp/` 已在 `.gitignore`） |
| 断点 | 存在部分文件时带 `Range: bytes=<size>-` 续传；服务端不支持 Range 时从头覆盖并告警 |
| 校验 | 下载完成计算 SHA-256，与 `data-packs/src/lexicon/SOURCE.lock.json` 中的固定值比对（含 `url`, `commit/tag`, `bytes`, `sha256`, `fetchedAt`, `license:'MIT'`）；不一致 → 非零退出，**禁止进入生成步骤** |
| 重试 | HTTP 非 200 / 网络错误 → 指数退避重试 3 次后失败退出 |
| 幂等 | 文件已存在且 SHA 匹配 → 直接跳过下载（打印 `cache hit`） |

### 6.3 筛选与分级 `scripts/gen-lexicon.mjs`

参数：`--csv <path>`、`--out <dir>`（默认 `data-packs/src/lexicon`）、`--levels <levels.json>`、`--known <dir>`、`--morph <morph-map.json>`、`--max-words N`、`--check`、`--report <path>`。

**入池条件**（首版建议阈值，生成时用 `--report` 的实际分布校准）：

1. `word` 匹配 `/^[a-z][a-z' -]{0,19}$/`（小写字母开头，允许撇号/连字符/空格片语；首字母必须 a–z 才能命中 `lookupLexicon` 的 `lower[0]` 分片逻辑）。
2. `translation` 非空且至少一行含 CJK `/[\u4e00-\u9fff]/`。
3. 频率/考纲命中至少一条：
   - `bnc > 0 && bnc <= 30000`，或
   - `frq > 0 && frq <= 30000`，或
   - `tag` 含 `zk|gk|cet4|cet6|ky|toefl|ielts|gre|sat`。
4. 排除纯缩写/单字母/过短虚词（可保留 `and/of` 等高频虚词供释义查询，但不作为新词标注——由 known 词表控制）。

**L0–L5 分级规则**（复用 `data-packs/src/levels.json` 的六层 id 与 `vocab/known-L*.json` 累积词表）：

| 等级 | 规则（命中即归入，冲突取最低级） | 说明 |
| --- | --- | --- |
| L0 | `tag` 含 `zk|gk` 或 `bnc<=3000` 或 `frq<=3000` | 基础重建 |
| L1 | `tag` 含 `cet4` 或 `bnc<=6000` 或 `frq<=6000` | 四级 |
| L2 | `tag` 含 `cet6` 或 `bnc<=10000` 或 `frq<=10000` | 六级 |
| L3 | `tag` 含 `ky|toefl|ielts` 或 `bnc<=17000` 或 `frq<=20000` | 外刊入门 |
| L4 | `tag` 含 `gre|sat` 或 `bnc<=25000` 或 `frq<=30000` | 外刊进阶 |
| L5 | 其余满足入池条件者（超 `--max-words` 时按 `min(bnc,frq)` 升序截断） | 高阶 |
| 修正 | 若词已在 `known-L{i}` 中，其等级**至少提升到 L{i+1}**（已知词不再作为低级别新词），但**仍保留在词典中**供释义查询 | 复用现有分级词表，避免与 known 词表语义打架 |

生成每条 entry 额外写 `band`（0–5，对应 L0–L5）供可选增强：`EngineContext.bands` 已存在但当前 `scoreNewWord` 未接入，本次**只写入不接线**（P2 可选，见 §9）；体积敏感时 `band` 可省略。

**释义/音标/词性提取**（严守现有门禁 `check-packs.mjs:68-71`：`meaningZh` 为非空字符串且 ≤20 个码点）：

```ts
// translation 换行分隔多条；pos 列几乎全空 → 从中文行首前缀反推
const lines = translation.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
const line = lines.find(l => /[\u4e00-\u9fff]/.test(l));   // 取第 1 条含中文的释义
const pos = (line.match(/^(n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int|phr|aux|abbr)\./i)?.[1] || '')
            ? `${lowercased}.` : (row.pos || '');           // 兜底用 ECDICT pos 列
let meaningZh = line.replace(/^(n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int|phr|aux|abbr)\.\s*/i, '')
                    .replace(/[，、；;。.]+$/g, '').trim();
meaningZh = [...meaningZh].slice(0, 20).join('')            // 按码点截断，避免代理对切断
           .replace(/[，、；;]+$/g, '').trim();
if (!meaningZh) skip;
const ipa = row.phonetic ? `/${row.phonetic.replace(/^\/|\/$/g,'').trim()}/` : undefined;
entry = { ipa?, pos?, meaningZh, source: 'data_pack', band? };
```

已知坑处理：`detail`/`audio` 列全空 → 忽略；`pos` 列几乎全空 → 从中文行首前缀反推；`translation` 里 `n./vt.` 前缀从释义中剥离后再截断。

**词形还原打通**（ECDICT `exchange` + 现有 `morph-map.json`）：

- `exchange` 形如 `s:infections|p:infected|d:infected|i:infecting`；解析 `s|p|d|i|r|t|1|2|3` 后的词形，作为**别名 key** 指向同一 entry。
- 两遍写入：第一遍写所有正式 headword；第二遍加别名，**仅当 key 未被正式词条占用**（避免 `infect` 这类本身是 headword 的词被 `infection` 的变形覆盖）。
- 合并 `data-packs/src/vocab/morph-map.json` 的 `surface→lemma` 映射：别名缺失时补上；别名条目加 `aliasOf: <lemma>` 与 `source:'data_pack:inflection'`（schema 对 entry 无 `additionalProperties:false`，可安全扩展）。
- 与 `lemmatize(surface, morph)` 的关系：现有链路已先把 surface 归一为 lemma，别名是**双保险**（覆盖 morph-map 未收录的词形）。

**分片输出契约**（保持与现有 `lex-{a-z}.json` / schema 完全兼容）：

```json
{
  "meta": {
    "packVersion": "2026.1",
    "shard": "i",
    "count": 1832,
    "todoSource": false,
    "sources": [{ "name": "ECDICT", "license": "MIT",
                  "url": "https://github.com/skywind3000/ECDICT/tree/<commit>" }],
    "stats": { "headwords": 1700, "aliases": 132, "byBand": { "L0": 120, "L1": 300 } }
  },
  "entries": {
    "infection": { "ipa": "/ɪnˈfekʃən/", "pos": "n.", "meaningZh": "感染；传染", "source": "data_pack", "band": 3 },
    "infections": { "ipa": "/ɪnˈfekʃənz/", "pos": "n.", "meaningZh": "感染；传染", "source": "data_pack:inflection", "aliasOf": "infection" }
  }
}
```

- `meta.count` 必须等于 `Object.keys(entries).length`（`check-packs.mjs:44-46` 会校验）。
- `meta.todoSource` 由 `true` 改为 `false`；`sources[]` 替换为真实 ECDICT/MIT/commit URL。
- 键名排序写入、`entries` 按 key 升序序列化 → **同样的 CSV 必然产出字节一致的文件**（幂等，`--check` 可逐字节比对).

**`--check` 语义**：在内存中完整重跑生成流程，与磁盘现有分片逐字节比对；任一不同 → 非零退出并打印差异摘要。CI 无 66MB CSV 时，可用 `SOURCE.lock.json` 的 stats（总词数、各分片 count、总字节、sha256 清单）做轻量核验，不强制下载。

### 6.4 打包与校验接线

- `scripts/build-packs.mjs` **不改**：它已把 `data-packs/src/**` 原样同步到 `dist` → `extension/public/packs` 与 `desktop/src-tauri/packs`（L100-102），真词库自动进入两端。
- `scripts/check-packs.mjs` 增补：
  1. lexicon 分片 `meta.todoSource !== true`（真数据门禁；开发期可 `--allow-todo`）；
  2. 26 分片总原始字节 ≤ 6MB、`zlib.gzipSync` 合计 ≤ **5MB**（体积门禁）；单片 ≤ 400KB；
  3. 抽样断言 `infection` 等关键反馈词存在且 `meaningZh` 正确（回归用户实测问题 4）；
  4. `band` 若存在须为 0–5。
- `package.json` 新增脚本：`fetch:ecdict`、`gen:lexicon`、`check:lexicon`（`--check`），并把 `check:lexicon` 接入 `check:packs` 或 CI 步骤。

### 6.5 体积估算与降级策略

**估算**（按 3 万正式词 + 5 千别名）：

| 字段 | 平均字节/条 |
| --- | --- |
| key + 引号 | ~10 |
| `ipa`（含 `/`） | ~14 |
| `pos` | ~6 |
| `meaningZh`（8 汉字×3B + 引号 + 分隔符） | ~28 |
| `source` + `band` | ~16 |
| JSON 标点/换行 | ~12 |
| **合计** | **~86 B** |

- 3 万正式词 ≈ 2.6MB；5 千别名 ≈ 0.3MB；**合计约 2.9MB 原始**，gzip 后约 **1.2–1.6MB**。
- 即使放宽到 4 万词 ≈ 3.9MB 原始 / ~1.8MB gzip —— 远低于 5MB 压缩门禁。扩展 `chrome.runtime.getURL` 读取本地 JSON，首次 fetch 单分片约 100–200KB，感受不到延迟。
- **超预算降级顺序**（生成器按序自动执行并在 report 记录）：
  1. 收紧频率阈值：`bnc/frq <= 30000 → 20000 → 15000`；
  2. 丢弃别名（依赖 `morph-map.json` 的 lemmatize 兜底）；
  3. 低频档（band≥4）省略 `ipa`；
  4. 按字母分片只保留 `min(bnc,frq)` 最小的前 N 条；
  5. 最后手段：拆成 core/extended 两个包，extended 按需加载（需改 loader，列为 P2，不在本次范围）。

### 6.6 许可登记

- 每个分片 `meta.sources[]` 写 ECDICT / MIT / 固定 commit URL（不再用 `https://example.invalid/self-built`）。
- 更新 `docs/compliance/vocab-licenses.md`：把「sample」行替换为真实条目：来源 ECDICT、URL、固定 commit/tag、MIT、获取日期、加工方式（筛选/等级映射/中文释义截断 ≤20 字/词形别名展开）、分发范围（扩展与桌面端内置）。保留「禁止内置商业词书、禁止来源不明数据」条款。
- `pack-manifest.json.license.doc` 已指向该文件，无需改动。

---

## 7. 兼容性与风险

| 风险 | 影响 | 缓解措施 | 验证 |
| --- | --- | --- | --- |
| ECDICT 体积拖慢扩展加载 / 内存 | 首次解包、SW 冷启动变慢 | 26 分片按需 fetch + LRU≤6；gzip ≤5MB 门禁；不把 66MB CSV 入仓 | `build:extension` 后统计 packs 目录体积；实测首次 hover 延迟 |
| 中文释义 >20 字 | `check-packs` 失败，构建中断 | 生成器按码点截断 + 去尾标点；门禁逐条校验 | `pnpm check:packs` |
| 词库未命中（生僻词/专名/新词） | 仍显示「暂无释义」 | 明确降级文案；固定态保留 AI 释义入口（桌面端 + Key）；别名展开提高覆盖 | 用 `infection`、`intersection` 等实测；统计命中率 |
| 与 AI 释义共存 | 用户混淆两种来源 | 卡片 `er-sub` 明确标注「释义来自内置数据包 / 你的词库 / AI 生成」；未配置 Key 时引导到桌面端设置，不在插件索要 Key | 真机点 AI 按钮验证 |
| 词定位文本流改造波及现有标注 | 引入新错位 | 抽取/包裹共用 `text-map.ts`；新增 golden 断言 `surface === text.slice(start,end)` | TS 79+ 用例 + 含 `<a>` fixture |
| 难句 span 与词 span 嵌套 | CSS 互相覆盖 / `unwrapAnnotations` 漏解包 | 句先词后；句仅下划线底色、词保留原优先级；选择器已含 `.er-sent-ann` | 真机看样式 + 点「还原」重建标注后无残留错误嵌套（完全恢复原文用扩展弹窗「关闭标注」） |
| 卡片状态机与页面自身事件冲突 | 悬浮误触发 / 点外部失效 | capture 阶段委托 + `stopPropagation`；`composedPath()` 穿透 ShadowRoot；mousedown 判外部 | 真机在 5 类站点 fixture 上验证 |
| SQL 命名参数改造遗漏某分支 | 同类 bug 重现 | 144+ 组合回归矩阵；公共 `build_list_where` 单一来源 | cargo test 全绿 |
| 桌面端仍为唯一事实源被破坏 | 数据不一致 | 本次不新增加任何扩展侧权威写入；离线收词仍只入 outbox，释义仅作为 `concept` 附带 | 代码评审 + 幂等回归测试 |
| 源数据许可/版本漂移 | 合规风险 | `SOURCE.lock.json` 固定 commit + SHA-256；许可文档登记 | `fetch-ecdict --check` |

---

## 8. 待澄清与假设（Anything UNCLEAR）

以下为设计假设与**需要主理人裁决**的问题（ Engineer 可按假设先实现，裁决后仅调整阈值/文案）：

1. **目标词数**：建议首版 **3 万正式词 + 5 千别名**（约 2.9MB 原始 / 1.5MB gzip）。是否直接上 4 万？（需要主理人裁决；影响生成耗时与体积门禁阈值）
2. **ECDICT 版本锚点**：下载 `master` 还是固定 tag/commit？建议固定 commit 写入 `SOURCE.lock.json`（可复现）。需确认采用哪个 commit。
3. **`band` 是否接入打分**：目前 `EngineContext.bands` 字段存在但 `scoreNewWord` 未用。本次只写入 `band` 不改打分（避免改变已有 79 用例的 golden 结果）。是否纳入 P2？（建议否，保持本次行为不变）
4. **hover 延迟**：建议 180ms 显示 + 150ms 隐藏宽限。若用户希望「秒出」可降到 80ms（会增加误触发）。需确认体感偏好。
5. **预览卡操作按钮**：设计上预览不展示 AI/收藏按钮（防误触），固定态才展示。是否符合预期「悬浮就出释义卡」？（释义本身在预览中完整展示）
6. **词库未命中时的兜底**：是否要在未命中时自动调用在线翻译通道（会联网）？按硬约束「不接在线词典 API」设计为**否**，仅显示引导。需确认。
7. **测试环境**：TS `environment:'node'`，无 jsdom。`text-map.ts` 用纯函数测试，真实 DOM 行为靠真机验收。是否允许后续引入 `jsdom` 做 DOM 单测？（本次不引入）
8. **Rust 用例基线不一致**：主理人称 10 例、`docs/acceptance-report.md` 记录 7 例。以改动前实跑数字为基线，改动后只要求 0 failed 且新增矩阵用例全过。

---

## 9. 本设计遵循的不变量

- 桌面端唯一事实源；扩展侧只采集 + 只读镜像，不新增权威写入。
- outbox 幂等：`queueId = mutationId`；离线暂存不静默丢弃（上限 2000 显式提示）。
- AI Key / AI 模型配置只在桌面端；插件侧不索要、不存储。
- 数据包 schema 与 `check-packs` 门禁向后兼容（`meaningZh ≤20 字`、`sources[]` 必填、`meta.count` 一致）。
- 所有 UI 文案简体中文；许可与来源可核验。
