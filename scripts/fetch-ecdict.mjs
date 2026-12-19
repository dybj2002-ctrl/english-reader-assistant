// T05 · ECDICT 下载器：流式下载 + 断点续传 + SHA-256 校验 + 重试
// 用法：
//   node scripts/fetch-ecdict.mjs                    # 按 SOURCE.lock.json 下载/校验
//   node scripts/fetch-ecdict.mjs --check            # 只校验本地文件（不联网）
//   node scripts/fetch-ecdict.mjs --force            # 忽略缓存强制重新下载
//   node scripts/fetch-ecdict.mjs --url <u> --out <p> --sha256 <hex> --resume --timeout <ms>
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const getArg = (name) => {
  const i = args.indexOf(name);
  return i >= 0 && i + 1 < args.length ? args[i + 1] : null;
};
const hasFlag = (name) => args.includes(name);

// ── 参数 ──
const DEFAULT_URL = 'https://raw.githubusercontent.com/skywind3000/ECDICT/master/ecdict.csv';
const LOCK_PATH = path.join(root, 'data-packs/src/lexicon/SOURCE.lock.json');
const outArg = getArg('--out') || path.join(root, '.tmp/ecdict/ecdict.csv');
const timeoutMs = parseInt(getArg('--timeout') || '120000', 10);
const force = hasFlag('--force');
const resume = hasFlag('--resume');
const onlyCheck = hasFlag('--check');
const cliSha = getArg('--sha256');
const cliUrl = getArg('--url') || DEFAULT_URL;

// ── 锁文件 ──
let lock = null;
try { lock = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')); } catch { /* 首次运行无锁文件 */ }
const expectedSha = cliSha || lock?.sha256 || null;
const url = cliUrl !== DEFAULT_URL ? cliUrl : (lock?.url || DEFAULT_URL);
if (!expectedSha && onlyCheck) {
  console.error('[fetch-ecdict] --check 需要 SOURCE.lock.json 中有 sha256（或用 --sha256 传入）');
  process.exit(1);
}

const sha256File = (p) => new Promise((resolve, reject) => {
  const h = crypto.createHash('sha256');
  fs.createReadStream(p)
    .on('data', (d) => h.update(d))
    .on('end', () => resolve(h.digest('hex')))
    .on('error', reject);
});

async function verifyLocal() {
  const sha = await sha256File(outArg);
  const size = fs.statSync(outArg).size;
  if (expectedSha && sha !== expectedSha) {
    console.error(`[fetch-ecdict] SHA-256 不匹配：实际 ${sha}，期望 ${expectedSha}（文件 ${outArg}，${size} 字节）`);
    process.exit(1);
  }
  // 下载/校验成功：把实际版本信息写入 SOURCE.lock.json（保留 stats/shards 等生成器字段）
  if (sha === expectedSha || !expectedSha) {
    let lockData = {};
    try { lockData = JSON.parse(fs.readFileSync(LOCK_PATH, 'utf8')); } catch { /* 首次 */ }
    lockData.url = url;
    if (lockData.commit === undefined || lockData.commit === null) lockData.commit = null; // 由主流程以 GitHub API 回填
    lockData.bytes = size;
    lockData.sha256 = sha;
    lockData.fetchedAt = new Date().toISOString();
    lockData.license = lockData.license || 'MIT';
    lockData.source = lockData.source || 'ECDICT';
    if (!fs.existsSync(LOCK_PATH)) fs.mkdirSync(path.dirname(LOCK_PATH), { recursive: true });
    fs.writeFileSync(LOCK_PATH, JSON.stringify(lockData, null, 2) + '\n');
    console.log(`[fetch-ecdict] SOURCE.lock.json 已更新（sha256=${sha.slice(0, 16)}…）`);
  }
  console.log(`[fetch-ecdict] OK: ${outArg} ${size} 字节 sha256=${sha.slice(0, 16)}…`);
}

// 缓存命中 / 纯校验模式
if (fs.existsSync(outArg)) {
  const sha = await sha256File(outArg);
  if (sha === expectedSha && !force) {
    console.log('[fetch-ecdict] cache hit：文件已存在且 SHA-256 匹配，跳过下载');
    process.exit(0);
  }
  if (onlyCheck) { await verifyLocal(); process.exit(0); }
  if (!expectedSha) {
    // 文件已存在且锁中无期望 SHA（如本地已有完整文件）：登记 SHA 后跳过下载
    console.log('[fetch-ecdict] 文件已存在且 SOURCE.lock.json 无期望 SHA：直接登记，跳过下载');
    await verifyLocal();
    process.exit(0);
  }
} else if (onlyCheck) {
  console.error(`[fetch-ecdict] --check 失败：文件不存在 ${outArg}`);
  process.exit(1);
}

// ── 下载（含断点续传 + 3 次退避重试） ──
fs.mkdirSync(path.dirname(outArg), { recursive: true });
const partial = `${outArg}.part`;
const startFrom = (resume && fs.existsSync(partial)) ? fs.statSync(partial).size : 0;
if (startFrom === 0 && fs.existsSync(partial)) fs.rmSync(partial, { force: true });

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let attempt = 0;
let lastErr = null;
const maxRetries = 3;

while (attempt < maxRetries) {
  attempt += 1;
  const backoff = 2 ** (attempt - 1) * 2000; // 2s/4s/8s
  if (attempt > 1) {
    console.log(`[fetch-ecdict] 第 ${attempt} 次重试（退避 ${backoff}ms）…`);
    await sleep(backoff);
  }
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    const headers = startFrom > 0 ? { Range: `bytes=${startFrom}-` } : {};
    const res = await fetch(url, { headers, signal: controller.signal, redirect: 'follow' });
    clearTimeout(timer);
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // 服务端不支持 Range 时从头下载
    let mode = 'full';
    if (startFrom > 0 && res.status === 206) {
      mode = 'resume';
    } else {
      if (startFrom > 0) console.warn('[fetch-ecdict] 服务端不支持 Range，从头下载');
      startFrom = 0;
    }
    const total = mode === 'resume'
      ? startFrom + Number(res.headers.get('content-length') || 0)
      : Number(res.headers.get('content-length') || 0);
    const flags = mode === 'resume' ? 'a' : 'w';
    const stream = fs.createWriteStream(partial, { flags });
    let received = startFrom;
    let lastReport = 0;
    const reader = res.body.getReader();
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.length;
      await new Promise((resolve, reject) => {
        stream.write(Buffer.from(value), (err) => (err ? reject(err) : resolve()));
      });
      if (received - lastReport >= 5 * 1024 * 1024) {
        lastReport = received;
        const pct = total ? ` (${((received / total) * 100).toFixed(1)}%)` : '';
        console.log(`[fetch-ecdict] ${received} 字节${pct}`);
      }
    }
    await new Promise((resolve, reject) => stream.end((err) => (err ? reject(err) : resolve())));
    fs.renameSync(partial, outArg);
    console.log(`[fetch-ecdict] 下载完成：${outArg}（${fs.statSync(outArg).size} 字节，模式 ${mode}，尝试 ${attempt} 次）`);
    lastErr = null;
    break;
  } catch (e) {
    lastErr = e;
    // 记录当前 partial 大小，供下次续传
    try { if (fs.existsSync(partial)) startFrom = fs.statSync(partial).size; } catch { /* ignore */ }
    console.error(`[fetch-ecdict] 尝试 ${attempt} 失败：${e?.message || e}`);
  }
}
if (lastErr) {
  console.error('[fetch-ecdict] 下载失败（重试 3 次后放弃）。备选：从 https://github.com/skywind3000/ECDICT/releases 下载 ecdict-sqlite-28.zip');
  process.exit(1);
}

await verifyLocal();
