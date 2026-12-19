# 词表 / 词典数据来源与许可登记

> 对应 PRD R-04、架构 §12.5。`scripts/check-packs.mjs` 强制 `vocab` / `lexicon` 包的 `meta.sources[]` 完整。

| 数据项 | 来源名称 | 来源 URL | 许可协议 | 获得日期 | 加工方式 | 分发范围 |
| --- | --- | --- | --- | --- | --- | --- |
| 中文短释义 / 音标 / 词性 / 频率分级 | ECDICT（固定 commit，见 `data-packs/src/lexicon/SOURCE.lock.json`） | https://github.com/skywind3000/ECDICT | MIT | 2026-12-18 | 按 bnc/frq/考纲 tag 筛选 ≤3 万正式词 + ≤5 千词形别名；释义取首条中文行、剥离词性前缀、按码点截断 ≤20 字；exchange 词形展开为别名 | 扩展 / 桌面端内置（`lexicon/lex-a..z.json` 共 26 分片） |
| 分级已知词表（样例占位 TODO-SOURCE） | 自建 | — | 项目自有 | 2026-12-17 | 按层级累积合并 | 内置 |
| 短语表（样例） | 自建 | — | 项目自有 | 2026-12-17 | 人工整理 | 内置 |
| 词形映射表（样例） | 自建 | — | 项目自有 | 2026-12-17 | 规则整理 | 内置 |

## ECDICT 版本锚点与可复现性

- 源文件：`ecdict.csv`（master 分支），固定到 `SOURCE.lock.json` 中记录的 `commit` 与 `sha256`；`node scripts/fetch-ecdict.mjs` 负责下载与校验，`node scripts/gen-lexicon.mjs --check` 保证生成幂等。
- 66MB 源 CSV 仅存于本地 `.tmp/ecdict/`（已在 `.gitignore`），不入仓库；入库的是加工后的 26 个分片 JSON。

## 说明

- `lexicon/lex-*.json` 已替换为 ECDICT 真数据（`meta.todoSource = false`，`sources[]` 指向固定 commit URL）；`vocab/*.json` 分级词表仍为最小样例占位（`meta.todoSource = true`，`TODO-SOURCE`），待后续迭代用完整数据替换同结构文件。
- 禁止内置商业词书（牛津/朗文/柯林斯等）内容；禁止来源不明抓取数据。
