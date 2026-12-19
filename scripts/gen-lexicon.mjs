// T06 · ECDICT 生成器：筛选 / L0–L5 分级 / 中文释义 ≤20 码点 / 词形别名 / 26 分片输出
// 用法：
//   node scripts/gen-lexicon.mjs                          # 从 .tmp/ecdict/ecdict.csv 生成
//   node scripts/gen-lexicon.mjs --check                  # 内存重跑，与磁盘逐字节比对（或无 CSV 时按 SOURCE.lock 轻量核验）
//   node scripts/gen-lexicon.mjs --csv <path> --max-words 30000 --report <path>
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const getArg = (name, def = null) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : def;
};
const hasFlag = (name) => args.includes(name);

const CSV_PATH = getArg('--csv', path.join(root, '.tmp/ecdict/ecdict.csv'));
const OUT_DIR = getArg('--out', path.join(root, 'data-packs/src/lexicon'));
const LEVELS_PATH = getArg('--levels', path.join(root, 'data-packs/src/levels.json'));
const KNOWN_DIR = getArg('--known', path.join(root, 'data-packs/src/vocab'));
const MORPH_PATH = getArg('--morph', path.join(root, 'data-packs/src/vocab/morph-map.json'));
const LOCK_PATH = path.join(root, 'data-packs/src/lexicon/SOURCE.lock.json');
const REPORT_PATH = getArg('--report', path.join(root, '.tmp/ecdict/gen-report.json'));
const MAX_WORDS = parseInt(getArg('--max-words', '30000'), 10);
const MAX_ALIASES = parseInt(getArg('--max-aliases', String(Math.round(MAX_WORDS / 6))), 10);
const CHECK = hasFlag('--check');
const PACK_VERSION = JSON.parse(fs.readFileSync(LEVELS_PATH, 'utf8')).packVersion || '2026.1';

const WORD_RE = /^[a-z][a-z' -]{0,19}$/;
const TAG_RE = /\b(zk|gk|cet4|cet6|ky|toefl|ielts|gre|sat)\b/;
const POS_PREFIX_RE = /^(n|v|vt|vi|adj|adv|prep|conj|pron|art|num|int|phr|aux|abbr)\.\s*/i;
const POS_LIST = 'n.v.vt.vi.adj.adv.prep.conj.pron.art.num.int.phr.aux.abbr.';
const CJK_RE = /[\u4e00-\u9fff]/;

// ── L0–L5 分级规则（docs/04 §6.3，命中即归入，冲突取最低级） ──
function bandFromRules(tag, bnc, frq) {
  if (/(^|\s)(zk|gk)(\s|$)/.test(tag) || (bnc > 0 && bnc <= 3000) || (frq > 0 && frq <= 3000)) return 0;
  if (/(^|\s)cet4(\s|$)/.test(tag) || (bnc > 0 && bnc <= 6000) || (frq > 0 && frq <= 6000)) return 1;
  if (/(^|\s)cet6(\s|$)/.test(tag) || (bnc > 0 && bnc <= 10000) || (frq > 0 && frq <= 10000)) return 2;
  if (/(^|\s)(ky|toefl|ielts)(\s|$)/.test(tag) || (bnc > 0 && bnc <= 17000) || (frq > 0 && frq <= 20000)) return 3;
  if (/(^|\s)(gre|sat)(\s|$)/.test(tag) || (bnc > 0 && bnc <= 25000) || (frq > 0 && frq <= 30000)) return 4;
  return 5;
}

// ── 已知词表：known-L0..L5（累积），已知词等级至少提升到 L{i+1} ──
function loadKnownSets() {
  const sets = [];
  for (let i = 0; i < 6; i++) {
    const p = JSON.parse(fs.readFileSync(path.join(KNOWN_DIR, `known-L${i}.json`), 'utf8'));
    sets.push(new Set(Object.keys(p.entries ?? {})));
  }
  return sets;
}

/** 释义提取：取第 1 条含中文行，剥离词性前缀，按码点截 ≤20 字 */
function extractEntry(row) {
  // ECDICT 的多行字段用字面 `\n` 转义（非真实换行），先归一
  const lines = String(row.translation || '').replace(/\\r\\n|\\n/g, '\n').split(/\r?\n/).map((s) => s.trim()).filter(Boolean);
  const line = lines.find((l) => CJK_RE.test(l));
  if (!line) return null;
  const m = line.match(POS_PREFIX_RE);
  const pos = m ? `${m[1].toLowerCase()}.` : (String(row.pos || '').replace(/\\r\\n|\\n/g, '\n').split(/\r?\n/).map((s) => s.trim()).find(Boolean) || '');
  let meaningZh = line.replace(POS_PREFIX_RE, '').replace(/[，、；;。.]+$/g, '').trim();
  meaningZh = [...meaningZh].slice(0, 20).join('').replace(/[，、；;]+$/g, '').trim();
  if (!meaningZh || !CJK_RE.test(meaningZh)) return null;
  const phonetic = String(row.phonetic || '').replace(/^\/|\/$/g, '').trim();
  const ipa = phonetic ? `/${phonetic}/` : undefined;
  const entry = { meaningZh, source: 'data_pack' };
  if (ipa) entry.ipa = ipa;
  if (pos) entry.pos = pos;
  return entry;
}

/** 解析 exchange：s:xxx|p:yyy|d:zzz|i:www|3:xxx|1:..|2:..|r:..|t:.. → 词形数组 */
function parseExchanges(exchange) {
  if (!exchange) return [];
  const out = [];
  for (const part of String(exchange).split('/')) {
    const kv = part.split(':');
    if (kv.length !== 2) continue;
    const key = kv[0].trim();
    const word = kv[1].trim();
    if (!['s', 'p', 'd', 'i', '1', '2', '3', 'r', 't'].includes(key)) continue;
    if (word && WORD_RE.test(word)) out.push(word);
  }
  return out;
}

// ── 极简 RFC4180 CSV 解析（处理引号内逗号/换行/转义引号） ──
function parseCsv(text) {
  const rows = [];
  let row = [];
  let field = '';
  let inQuotes = false;
  const n = text.length;
  for (let i = 0; i < n; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else { inQuotes = false; }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field); field = '';
    } else if (c === '\r') {
      // skip
    } else if (c === '\n') {
      row.push(field); rows.push(row); row = []; field = '';
    } else {
      field += c;
    }
  }
  if (field.length > 0 || row.length > 0) { row.push(field); rows.push(row); }
  return rows;
}

const HEADER = ['word', 'phonetic', 'definition', 'translation', 'pos', 'collins', 'oxford', 'tag', 'bnc', 'frq', 'exchange', 'detail', 'audio'];

function generate() {
  if (!fs.existsSync(CSV_PATH)) throw new Error(`缺少源 CSV：${CSV_PATH}（先运行 node scripts/fetch-ecdict.mjs）`);
  const raw = fs.readFileSync(CSV_PATH, 'utf8');
  const rows = parseCsv(raw);
  if (rows.length === 0) throw new Error('CSV 为空');
  const header = rows[0].map((s) => s.trim().toLowerCase());
  const col = (name) => {
    const idx = header.indexOf(name);
    return idx >= 0 ? idx : HEADER.indexOf(name);
  };
  const ci = { word: col('word'), phonetic: col('phonetic'), translation: col('translation'), pos: col('pos'), tag: col('tag'), bnc: col('bnc'), frq: col('frq'), exchange: col('exchange') };

  const knownSets = loadKnownSets();
  const morphMap = (() => {
    try {
      const p = JSON.parse(fs.readFileSync(MORPH_PATH, 'utf8'));
      return p.entries ?? {};
    } catch { return {}; }
  })();
  const lock = (() => {
    try { return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')); } catch { return null; }
  })();
  const sourceUrl = lock?.commit
    ? `https://github.com/skywind3000/ECDICT/tree/${lock.commit}`
    : 'https://github.com/skywind3000/ECDICT';

  // 第一遍：筛选正式词
  const headwords = new Map(); // word -> { entry, band, bnc, frq, exchange }
  let scanned = 0;
  for (let r = 1; r < rows.length; r++) {
    const row = rows[r];
    scanned++;
    const word = (row[ci.word] || '').trim();
    if (!WORD_RE.test(word)) continue;
    const bnc = parseInt(row[ci.bnc] || '0', 10) || 0;
    const frq = parseInt(row[ci.frq] || '0', 10) || 0;
    const tag = String(row[ci.tag] || '');
    const inPool = (bnc > 0 && bnc <= 30000) || (frq > 0 && frq <= 30000) || TAG_RE.test(tag);
    if (!inPool) continue;
    const translation = row[ci.translation] || '';
    if (!CJK_RE.test(translation)) continue;
    const entry = extractEntry({ translation, phonetic: row[ci.phonetic], pos: row[ci.pos] });
    if (!entry) continue;
    let band = bandFromRules(tag, bnc, frq);
    // 已知词修正：known-L{i} 中的词等级至少 L{i+1}（仍保留在词典供查询）
    for (let i = 0; i < knownSets.length; i++) {
      if (knownSets[i].has(word)) { band = Math.max(band, Math.min(i + 1, 5)); break; }
    }
    if (!headwords.has(word)) {
      headwords.set(word, { entry, band, bnc, frq, exchange: row[ci.exchange] || '' });
    } else {
      const cur = headwords.get(word);
      if (band < cur.band) { headwords.set(word, { entry, band, bnc, frq, exchange: cur.exchange || row[ci.exchange] || '' }); }
    }
  }

  // 超预算降级：按 (band, min(bnc,frq), word) 升序截断
  const freqKey = (w) => {
    const v = headwords.get(w);
    const a = v.bnc > 0 ? v.bnc : Number.MAX_SAFE_INTEGER;
    const b = v.frq > 0 ? v.frq : Number.MAX_SAFE_INTEGER;
    return Math.min(a, b);
  };
  let words = [...headwords.keys()];
  let truncated = 0;
  if (words.length > MAX_WORDS) {
    truncated = words.length - MAX_WORDS;
    words.sort((x, y) => {
      const hx = headwords.get(x), hy = headwords.get(y);
      if (hx.band !== hy.band) return hx.band - hy.band;
      const fx = freqKey(x), fy = freqKey(y);
      if (fx !== fy) return fx - fy;
      return x < y ? -1 : x > y ? 1 : 0;
    });
    words = words.slice(0, MAX_WORDS);
  }

  // 第二遍：别名（exchange 展开 + morph-map 兜底），仅当 key 未被正式词条占用。
  // 按「正式词截断顺序」（band/频率优先）添加，达到上限即停——保证常用词的词形优先保留。
  const aliases = new Map(); // alias -> { lemma, entry }
  for (const w of words) {
    if (aliases.size >= MAX_ALIASES) break;
    const v = headwords.get(w);
    for (const form of parseExchanges(v.exchange)) {
      if (aliases.size >= MAX_ALIASES) break;
      if (form === w || headwords.has(form) || aliases.has(form)) continue;
      if (!WORD_RE.test(form)) continue;
      aliases.set(form, { lemma: w, entry: { ...v.entry, source: 'data_pack:inflection', aliasOf: w } });
    }
  }
  for (const [surface, lemma] of Object.entries(morphMap)) {
    if (aliases.size >= MAX_ALIASES) break;
    if (!WORD_RE.test(surface) || surface === lemma) continue;
    if (!headwords.has(lemma) || headwords.has(surface) || aliases.has(surface)) continue;
    const v = headwords.get(lemma);
    aliases.set(surface, { lemma, entry: { ...v.entry, source: 'data_pack:inflection', aliasOf: lemma } });
  }

  // 分片：按 key 首字母 a–z
  const shards = new Map();
  const put = (key, value) => {
    const letter = /^[a-z]$/.test(key[0]) ? key[0] : 'a';
    let m = shards.get(letter);
    if (!m) { m = { entries: new Map(), headwords: 0, aliases: 0 }; shards.set(letter, m); }
    m.entries.set(key, value);
    if (value.aliasOf) m.aliases++; else m.headwords++;
  };
  for (const w of words) {
    const v = headwords.get(w);
    put(w, { ...v.entry, band: v.band });
  }
  for (const [k, v] of aliases) put(k, v.entry);

  // ── 降级步骤 4（docs/04 §6.5）：单片 > 400KB 时按 min(bnc,frq) 降序丢弃正式词
  //    （低频先丢，连同其别名），直到达标。确定性：同频按字母序。 ──
  const SHARD_LIMIT = 400 * 1024;
  const freqKeyOf = (w) => {
    const v = headwords.get(w);
    if (!v) return Number.MAX_SAFE_INTEGER;
    const a = v.bnc > 0 ? v.bnc : Number.MAX_SAFE_INTEGER;
    const b = v.frq > 0 ? v.frq : Number.MAX_SAFE_INTEGER;
    return Math.min(a, b);
  };
  let droppedByShardCap = 0;
  for (const [letter, shard] of shards) {
    const serialize = () => {
      const sorted = [...shard.entries.keys()].sort();
      const entries = {};
      for (const k of sorted) {
        const e = shard.entries.get(k);
        const o = {};
        if (e.ipa !== undefined) o.ipa = e.ipa;
        if (e.pos !== undefined) o.pos = e.pos;
        o.meaningZh = e.meaningZh;
        o.source = e.source;
        if (e.aliasOf !== undefined) o.aliasOf = e.aliasOf;
        if (e.band !== undefined) o.band = e.band;
        entries[k] = o;
      }
      return JSON.stringify({ meta: { packVersion: PACK_VERSION, shard: letter, count: sorted.length, todoSource: false, sources: [{ name: 'ECDICT', license: 'MIT', url: sourceUrl }] }, entries });
    };
    let guard = 0;
    while (Buffer.byteLength(serialize(), 'utf8') > SHARD_LIMIT && guard++ < 2000) {
      // 本分片内按频率降序找最该丢的正式词
      const hws = [...shard.entries.entries()]
        .filter(([k, e]) => !e.aliasOf && headwords.has(k))
        .sort((x, y) => {
          const fx = freqKeyOf(x[0]); const fy = freqKeyOf(y[0]);
          if (fx !== fy) return fy - fx;
          return x[0] < y[0] ? 1 : x[0] > y[0] ? -1 : 0;
        });
      if (hws.length === 0) break;
      const victims = hws.slice(0, 16).map(([k]) => k);
      for (const victim of victims) {
        shard.entries.delete(victim);
        shard.headwords--;
        droppedByShardCap++;
        for (const [k, e] of [...shard.entries]) {
          if (e.aliasOf === victim) { shard.entries.delete(k); shard.aliases--; droppedByShardCap++; }
        }
      }
    }
  }

  // 序列化（键排序、固定字段顺序 → 幂等）
  const files = new Map(); // letter -> string
  for (let c = 0; c < 26; c++) {
    const letter = String.fromCharCode(97 + c);
    const shard = shards.get(letter) ?? { entries: new Map(), headwords: 0, aliases: 0 };
    const byBand = { L0: 0, L1: 0, L2: 0, L3: 0, L4: 0, L5: 0 };
    const sortedKeys = [...shard.entries.keys()].sort();
    const entries = {};
    for (const k of sortedKeys) {
      const e = shard.entries.get(k);
      const ordered = {};
      if (e.ipa !== undefined) ordered.ipa = e.ipa;
      if (e.pos !== undefined) ordered.pos = e.pos;
      ordered.meaningZh = e.meaningZh;
      ordered.source = e.source;
      if (e.aliasOf !== undefined) ordered.aliasOf = e.aliasOf;
      if (e.band !== undefined) ordered.band = e.band;
      entries[k] = ordered;
      if (e.band !== undefined) byBand[`L${e.band}`] += 1;
    }
    const meta = {
      packVersion: PACK_VERSION,
      shard: letter,
      count: Object.keys(entries).length,
      todoSource: false,
      sources: [{ name: 'ECDICT', license: 'MIT', url: sourceUrl }],
      stats: { headwords: shard.headwords, aliases: shard.aliases, byBand },
    };
    files.set(letter, JSON.stringify({ meta, entries }));
  }
  return { files, stats: { scanned, pool: headwords.size, kept: words.length, truncated, aliases: aliases.size, droppedByShardCap } };
}

// ── 主流程 ──
if (CHECK) {
  if (fs.existsSync(CSV_PATH)) {
    const t0 = Date.now();
    const { files } = generate();
    let diffs = 0;
    for (let c = 0; c < 26; c++) {
      const letter = String.fromCharCode(97 + c);
      const file = path.join(OUT_DIR, `lex-${letter}.json`);
      const generated = files.get(letter);
      if (!fs.existsSync(file)) { console.error(`[gen-lexicon --check] 缺少分片 lex-${letter}.json`); diffs++; continue; }
      const onDisk = fs.readFileSync(file, 'utf8');
      if (onDisk !== generated) {
        diffs++;
        console.error(`[gen-lexicon --check] lex-${letter}.json 与重新生成结果不一致（磁盘 ${onDisk.length}B / 生成 ${generated.length}B）`);
      }
    }
    if (diffs > 0) { console.error(`[gen-lexicon --check] FAILED: ${diffs} 个分片不一致`); process.exit(1); }
    console.log(`[gen-lexicon --check] OK: 26 分片逐字节一致（重生成耗时 ${((Date.now() - t0) / 1000).toFixed(1)}s）`);
    process.exit(0);
  }
  // 轻量核验：无 CSV 时按 SOURCE.lock.json 的分片统计核对磁盘
  const lock = (() => { try { return JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')); } catch { return null; } })();
  if (!lock?.shards) { console.error('[gen-lexicon --check] 无源 CSV 且无 SOURCE.lock.shards，无法核验'); process.exit(1); }
  let diffs = 0;
  for (const [letter, info] of Object.entries(lock.shards)) {
    const file = path.join(OUT_DIR, `lex-${letter}.json`);
    if (!fs.existsSync(file)) { console.error(`[gen-lexicon --check] 缺少 ${file}`); diffs++; continue; }
    const buf = fs.readFileSync(file);
    if (buf.length !== info.bytes) { console.error(`[gen-lexicon --check] lex-${letter}.json 字节数 ${buf.length} ≠ 锁定值 ${info.bytes}`); diffs++; continue; }
    const crypto = await import('node:crypto');
    const sha = crypto.createHash('sha256').update(buf).digest('hex');
    if (sha !== info.sha256) { console.error(`[gen-lexicon --check] lex-${letter}.json sha256 不匹配`); diffs++; }
  }
  if (diffs > 0) { process.exit(1); }
  console.log('[gen-lexicon --check] OK: 26 分片与 SOURCE.lock.json 统计一致（轻量核验）');
  process.exit(0);
}

const t0 = Date.now();
const { files, stats } = generate();
fs.mkdirSync(OUT_DIR, { recursive: true });
let totalBytes = 0;
const shardLock = {};
for (const [letter, content] of files) {
  const buf = Buffer.from(content, 'utf8');
  fs.writeFileSync(path.join(OUT_DIR, `lex-${letter}.json`), buf);
  totalBytes += buf.length;
  const crypto = await import('node:crypto');
  shardLock[letter] = { bytes: buf.length, sha256: crypto.createHash('sha256').update(buf).digest('hex') };
}
const gzipTotal = (() => {
  let total = 0;
  for (const [letter] of files) {
    total += zlib.gzipSync(fs.readFileSync(path.join(OUT_DIR, `lex-${letter}.json`))).length;
  }
  return total;
})();

// 抽样校验
const samples = {};
for (const w of ['infection', 'intersection', 'infections']) {
  const letter = w[0];
  const data = JSON.parse(files.get(letter));
  const e = data.entries[w];
  samples[w] = e ? e.meaningZh : null;
}

const report = {
  generatedAt: new Date().toISOString(),
  csv: CSV_PATH,
  scannedRows: stats.scanned,
  poolWords: stats.pool,
  keptHeadwords: stats.kept,
  truncatedByMaxWords: stats.truncated,
  droppedByShardCap: stats.droppedByShardCap,
  aliases: stats.aliases,
  shards: files.size,
  totalBytes,
  gzipBytes: gzipTotal,
  samples,
  maxWords: MAX_WORDS,
  durationMs: Date.now() - t0,
};
fs.mkdirSync(path.dirname(REPORT_PATH), { recursive: true });
fs.writeFileSync(REPORT_PATH, JSON.stringify(report, null, 2));

// 更新 SOURCE.lock.json（保留已有 sha256/commit；补 shards 统计）
let lock = {};
try { lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')); } catch { /* 首次生成 */ }
lock.packVersion = PACK_VERSION;
lock.source = 'ECDICT';
lock.license = 'MIT';
lock.url = lock.url || 'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv';
if (lock.commit === undefined) lock.commit = null; // fetch-ecdict 完成后回填
lock.stats = {
  headwords: stats.kept,
  aliases: stats.aliases,
  totalBytes,
  gzipBytes: gzipTotal,
  shardsTotal: files.size,
};
lock.shards = shardLock;
lock.generatedAt = report.generatedAt;
fs.writeFileSync(LOCK_PATH, JSON.stringify(lock, null, 2) + '\n');

console.log(`[gen-lexicon] 扫描 ${stats.scanned} 行 → 入池 ${stats.pool} → 保留 ${stats.kept} 正式词 + ${stats.aliases} 别名`);
console.log(`[gen-lexicon] ${files.size} 分片，原始 ${totalBytes}B (${(totalBytes / 1024 / 1024).toFixed(2)}MB)，gzip ${gzipTotal}B (${(gzipTotal / 1024 / 1024).toFixed(2)}MB)，耗时 ${(report.durationMs / 1000).toFixed(1)}s`);
console.log(`[gen-lexicon] 抽样：infection=${samples.infection} intersection=${samples.intersection} infections(别名)=${samples.infections}`);
if (!samples.infection || !samples.intersection) {
  console.error('[gen-lexicon] 抽样词 infection/intersection 未命中，请检查筛选规则');
  process.exit(1);
}
