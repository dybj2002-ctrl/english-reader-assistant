// CI 门禁：schema 校验 + 词表许可字段完整性 + PRD §4.1 层级数值逐项核对
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'data-packs/src');
const errors = [];
const read = (rel) => JSON.parse(fs.readFileSync(path.join(src, rel), 'utf8'));
const check = (cond, msg) => { if (!cond) errors.push(msg); };
const allowTodo = process.argv.includes('--allow-todo');

// levels（PRD §4.1）
const levels = read('levels.json');
check(levels.schemaVersion === 1 && typeof levels.packVersion === 'string', 'levels: schemaVersion/packVersion 缺失');
const expected = {
  L0: { words: [5, 10], sentences: [2, 3], granularity: 'short_zh_ipa' },
  L1: { words: [4, 9], sentences: [2, 2], granularity: 'short_zh_ipa' },
  L2: { words: [3, 8], sentences: [1, 2], granularity: 'short_zh_ipa_pos' },
  L3: { words: [3, 7], sentences: [1, 2], granularity: 'short_zh_ipa_pos' },
  L4: { words: [3, 6], sentences: [1, 1], granularity: 'en_first' },
  L5: { words: [2, 5], sentences: [1, 1], granularity: 'en_first' },
};
check(Array.isArray(levels.levels) && levels.levels.length === 6, 'levels: 必须包含 L0–L5 六个层级');
for (const lv of levels.levels ?? []) {
  const ex = expected[lv.id];
  if (!ex) { errors.push(`levels: 非法层级 ${lv.id}`); continue; }
  check(JSON.stringify(lv.annotation.wordsPerParagraph) === JSON.stringify(ex.words), `levels ${lv.id}: 生词/段区间应为 ${ex.words}，实际 ${JSON.stringify(lv.annotation.wordsPerParagraph)}`);
  check(JSON.stringify(lv.annotation.sentencesPerArticle) === JSON.stringify(ex.sentences), `levels ${lv.id}: 难句/篇区间应为 ${ex.sentences}，实际 ${JSON.stringify(lv.annotation.sentencesPerArticle)}`);
  check(lv.meaning.granularity === ex.granularity, `levels ${lv.id}: 释义粒度应为 ${ex.granularity}，实际 ${lv.meaning.granularity}`);
  const ds = lv.annotation.densityScale;
  check(ds && ds.light === 0.6 && ds.standard === 1.0 && ds.strong === 1.4, `levels ${lv.id}: densityScale 必须为 0.6/1.0/1.4`);
  check(lv.annotation.maxSameWordPerPage === 2 && lv.annotation.maxInLibraryPerParagraph === 5 && lv.annotation.shortArticleWords === 150 && lv.annotation.shortArticleLimit === 5, `levels ${lv.id}: 标注保护参数偏离契约`);
}
check(levels.levels?.[0]?.annotation?.wordsPerParagraph && JSON.stringify(levels.levels.find((l) => l.id === 'L2')?.annotation?.wordsPerParagraph) === '[3,8]', 'levels L2 数值异常');

// vocab / lexicon 许可门禁
const requireSources = (obj, name) => {
  check(obj && obj.meta && Array.isArray(obj.meta.sources) && obj.meta.sources.length > 0, `${name}: meta.sources[] 缺失（许可门禁）`);
  for (const s of obj?.meta?.sources ?? []) {
    check(typeof s.name === 'string' && s.name.length > 0, `${name}: sources[].name 缺失`);
    check(typeof s.license === 'string' && s.license.length > 0, `${name}: sources[].license 缺失`);
    check(typeof s.url === 'string' && s.url.length > 0, `${name}: sources[].url 缺失`);
  }
  if (obj?.meta?.count !== undefined) {
    check(obj.meta.count === Object.keys(obj.entries ?? {}).length, `${name}: meta.count=${obj.meta.count} 与 entries 实际数量 ${Object.keys(obj.entries ?? {}).length} 不一致`);
  }
};
for (const lv of ['L0', 'L1', 'L2', 'L3', 'L4', 'L5']) {
  const p = read(`vocab/known-${lv}.json`);
  requireSources(p, `vocab/known-${lv}.json`);
  check(Object.keys(p.entries).length >= 100, `vocab/known-${lv}.json: 样例词表过小`);
}
// 累积性
for (let i = 1; i < 6; i++) {
  const prev = read(`vocab/known-L${i - 1}.json`).entries;
  const cur = read(`vocab/known-L${i}.json`).entries;
  const missing = Object.keys(prev).filter((w) => !(w in cur));
  check(missing.length === 0, `vocab/known-L${i}.json: 非累积（缺少 ${missing.slice(0, 3).join(',')} 等 ${missing.length} 词）`);
}
for (const f of ['vocab/phrases.json', 'vocab/morph-map.json']) {
  const p = read(f);
  check(p.meta && Array.isArray(p.meta.sources) && p.meta.sources.length > 0, `${f}: meta.sources[] 缺失`);
}
// ── lexicon 体积门禁（docs/04 §6.4）：总原始 ≤6MB、gzip ≤5MB、单片 ≤400KB ──
let lexRawTotal = 0;
let lexGzipTotal = 0;
for (let c = 0; c < 26; c++) {
  const ch = String.fromCharCode(97 + c);
  const file = path.join(src, `lexicon/lex-${ch}.json`);
  if (!fs.existsSync(file)) { errors.push(`lexicon: 缺少 lex-${ch}.json`); continue; }
  const buf = fs.readFileSync(file);
  lexRawTotal += buf.length;
  lexGzipTotal += zlib.gzipSync(buf).length;
  check(buf.length <= 400 * 1024, `lexicon lex-${ch}: 单片 ${buf.length}B 超过 400KB 门禁`);
}
check(lexRawTotal <= 6 * 1024 * 1024, `lexicon: 26 分片原始合计 ${lexRawTotal}B 超过 6MB 门禁`);
check(lexGzipTotal <= 5 * 1024 * 1024, `lexicon: 26 分片 gzip 合计 ${lexGzipTotal}B 超过 5MB 门禁`);

for (let c = 0; c < 26; c++) {
  const ch = String.fromCharCode(97 + c);
  const p = read(`lexicon/lex-${ch}.json`);
  requireSources(p, `lexicon/lex-${ch}.json`);
  // 真数据门禁：todoSource 必须非 true（开发期可 --allow-todo 放行）
  if (!allowTodo) {
    check(p.meta?.todoSource !== true, `lexicon/lex-${ch}.json: meta.todoSource 仍为 true（样例占位未替换为真词库）`);
  }
  const sourcesUrl = p.meta?.sources?.[0]?.url || '';
  check(!sourcesUrl.includes('example.invalid'), `lexicon/lex-${ch}.json: sources 仍是占位 URL`);
  for (const [k, v] of Object.entries(p.entries ?? {})) {
    check(typeof v.meaningZh === 'string' && v.meaningZh.length > 0, `lexicon lex-${ch}: ${k} 缺 meaningZh`);
    check([...v.meaningZh].length <= 20, `lexicon lex-${ch}: ${k} 释义超过 20 字`);
    check(v.band === undefined || (Number.isInteger(v.band) && v.band >= 0 && v.band <= 5), `lexicon lex-${ch}: ${k} band 越界（须 0–5）`);
    check(v.aliasOf === undefined || (typeof v.aliasOf === 'string' && v.aliasOf.length > 0), `lexicon lex-${ch}: ${k} aliasOf 非法`);
    check(v.aliasOf === undefined || v.source === 'data_pack:inflection', `lexicon lex-${ch}: ${k} 别名条目 source 应为 data_pack:inflection`);
  }
}
// 抽样回归：用户实测反馈词必须存在且释义非空（docs/04 §6.4）
const sampleWords = ['infection', 'intersection'];
{
  const li = read('lexicon/lex-i.json');
  for (const w of sampleWords) {
    const e = li.entries?.[w];
    check(e && typeof e.meaningZh === 'string' && e.meaningZh.length > 0, `lexicon: 抽样词 ${w} 未收录或缺释义（回归用户实测问题 4）`);
  }
}

// rules
const rr = read('rules/review-rules.json');
check(JSON.stringify(rr.steps) === '[1,2,4,7,15,30,60,120]', 'review-rules: steps 必须为 [1,2,4,7,15,30,60,120]');
check(rr.againRevert === 'toFirst' && rr.maxLoopsPerDay === 1 && rr.masteredMinConsecutiveGood === 3, 'review-rules: 关键参数偏离契约');
check(JSON.stringify(rr.masteredProbeDays) === '[30,90,180]' && rr.masteredProbeMinDays === 7 && rr.masteredProbesPerDay === 5, 'review-rules: mastered 抽查参数偏离契约');
check(rr.quotas.newWords === 15 && rr.quotas.reviewWords === 80 && rr.quotas.newSentences === 3 && rr.quotas.reviewSentences === 10, 'review-rules: 配额偏离契约');
const sr = read('rules/stubborn-rules.json');
check(sr.totalForgetGte === 3 && sr.consecutiveForgetGte === 2 && sr.masteryLte === 20 && sr.clearMasteryGte === 60, 'stubborn-rules: 默认值偏离 PRD §6.2');
const sw = read('rules/sentence-weights.json');
check(sw.threshold === 5 && sw.minWords === 20 && sw.clausesGte2.weight === 3, 'sentence-weights: 偏离 PRD §6.1');

// channels
const ch = read('channels/translation-channels.json');
check(Array.isArray(ch.channels) && ch.channels.length >= 2, 'translation-channels: 至少 2 个通道');
for (const c of ch.channels ?? []) {
  for (const k of ['id', 'displayName', 'type', 'endpoint', 'method', 'maxCharsPerRequest', 'maxItemsPerRequest', 'timeoutMs']) {
    check(c[k] !== undefined && c[k] !== '', `channel ${c.id ?? '?'}: 缺字段 ${k}`);
  }
  check(typeof c.notes === 'string' && c.notes.length > 0, `channel ${c.id}: 缺 notes 合规说明`);
}

// prompts
for (const f of ['prompts/word-meaning.v1.md', 'prompts/sentence-structure.v1.md']) {
  const raw = fs.readFileSync(path.join(src, f), 'utf8');
  check(/^---\n[\s\S]*?\n---\n/.test(raw), `${f}: 缺 YAML front-matter`);
  check(/version:\s*\S+/.test(raw) && /outputSchemaId:\s*\S+/.test(raw), `${f}: front-matter 缺 version/outputSchemaId`);
}

if (errors.length) {
  console.error(`[check-packs] FAILED (${errors.length}):`);
  for (const e of errors) console.error('  - ' + e);
  process.exit(1);
}
console.log('[check-packs] OK: levels/vocab/lexicon/rules/channels/prompts 全部通过门禁');