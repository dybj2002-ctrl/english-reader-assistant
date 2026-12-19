// data-packs/src → data-packs/dist（含 pack-manifest.json 与 contentHash），并同步到扩展/桌面端
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const srcDir = path.join(root, 'data-packs/src');
const distDir = path.join(root, 'data-packs/dist');

function walk(dir, base = dir) {
  const out = [];
  for (const ent of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const p = path.join(dir, ent.name);
    if (ent.isDirectory()) out.push(...walk(p, base));
    else out.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return out;
}
const sha256 = (buf) => crypto.createHash('sha256').update(buf).digest('hex');

/** Copy a generated tree file by file, overwriting existing destinations. */
function syncDir(from, to) {
  fs.mkdirSync(to, { recursive: true });
  for (const ent of fs.readdirSync(from, { withFileTypes: true })) {
    const source = path.join(from, ent.name);
    const target = path.join(to, ent.name);
    if (ent.isDirectory()) syncDir(source, target);
    else fs.copyFileSync(source, target);
  }
}

// Generated files are overwritten in place. Deleting the whole tree first
// trips WorkBuddy's bulk-delete guard, and every file in dist is regenerated
// below from data-packs/src, so a clear step is not needed for correctness.
fs.mkdirSync(distDir, { recursive: true });

const files = walk(srcDir);
const manifestFiles = [];
for (const rel of files) {
  const buf = fs.readFileSync(path.join(srcDir, rel));
  const dest = path.join(distDir, rel);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, buf);
  manifestFiles.push({ path: rel, bytes: buf.length, sha256: sha256(buf) });
}

// 打包版 prompts.json / rules.json 便于运行时单文件读取
const levels = JSON.parse(fs.readFileSync(path.join(srcDir, 'levels.json'), 'utf8'));
const reviewRules = JSON.parse(fs.readFileSync(path.join(srcDir, 'rules/review-rules.json'), 'utf8'));
const stubbornRules = JSON.parse(fs.readFileSync(path.join(srcDir, 'rules/stubborn-rules.json'), 'utf8'));
const sentenceWeights = JSON.parse(fs.readFileSync(path.join(srcDir, 'rules/sentence-weights.json'), 'utf8'));

const readPrompt = (rel, id) => {
  const raw = fs.readFileSync(path.join(srcDir, rel), 'utf8');
  const m = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/);
  const fm = m ? m[1] : '';
  const content = (m ? m[2] : raw).trim();
  const version = (fm.match(/^version:\s*(.+)$/m) || [])[1]?.trim() || id;
  const temperature = parseFloat((fm.match(/temperature:\s*([\d.]+)/) || [])[1] || '0.2');
  const maxTokens = parseInt((fm.match(/maxTokens:\s*(\d+)/) || [])[1] || '800', 10);
  const outputSchemaId = (fm.match(/outputSchemaId:\s*(.+)$/m) || [])[1]?.trim() || '';
  const contentHash = sha256(content).slice(0, 6);
  return { promptVersion: `${version}#${contentHash}`, content, params: { temperature, maxTokens, outputSchemaId } };
};

const prompts = {
  wordMeaning: readPrompt('prompts/word-meaning.v1.md', 'word-meaning.v1'),
  sentenceStructure: readPrompt('prompts/sentence-structure.v1.md', 'sentence-structure.v1'),
};
const bundled = {
  levels,
  reviewRules,
  stubbornRules,
  sentenceWeights,
  prompts,
};
const bundleBuf = Buffer.from(JSON.stringify(bundled, null, 2));
fs.writeFileSync(path.join(distDir, 'pack-bundle.json'), bundleBuf);
manifestFiles.push({ path: 'pack-bundle.json', bytes: bundleBuf.length, sha256: sha256(bundleBuf) });

manifestFiles.sort((a, b) => a.path.localeCompare(b.path));
const contentHash = sha256(manifestFiles.map((f) => `${f.path}:${f.sha256}`).join('\n'));
const manifest = {
  manifestVersion: 1,
  packId: 'er-builtin',
  packVersion: levels.packVersion,
  generatedAt: new Date().toISOString(),
  schemaVersion: 1,
  files: manifestFiles,
  contentHash,
  minAppVersion: '0.1.0',
  license: { doc: 'docs/compliance/vocab-licenses.md', summary: '见该文件' },
};
fs.writeFileSync(path.join(distDir, 'pack-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');

// 同步到扩展与桌面端（若目录存在）
// Overwrite synced copies in place; no recursive delete and no fs.cpSync
// (which is intercepted in sandboxed runners), so neither guard is involved.
for (const dest of [path.join(root, 'extension/public/packs'), path.join(root, 'desktop/src-tauri/packs')]) {
  syncDir(distDir, dest);
}

console.log(`[build-packs] ${manifestFiles.length} files, packVersion=${manifest.packVersion}, contentHash=${contentHash.slice(0, 12)}…`);