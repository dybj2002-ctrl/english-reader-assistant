// Fixture-derived performance proxy metrics (T41).
// This does NOT measure runtime latency; it derives deterministic sizes from
// committed fixtures so the numbers are reproducible offline. Real timings
// require the desktop app / browser and are listed as pending in the report.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const readJson = (rel) => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));
const sha256 = (rel) => crypto.createHash('sha256').update(fs.readFileSync(path.join(root, rel))).digest('hex').slice(0, 12);

const relPaths = [
  'tests/fixtures/seed-words.json',
  'tests/fixtures/seed-sentences.json',
  'tests/fixtures/scheduler-cases.json',
  'tests/fixtures/normalize-cases.json',
  'data-packs/dist/pack-bundle.json',
];
for (const rel of relPaths) {
  if (!fs.existsSync(path.join(root, rel))) {
    console.error(`[perf-check] missing fixture: ${rel}`);
    process.exit(1);
  }
}

const words = readJson(relPaths[0]).words;
const sentences = readJson(relPaths[1]).sentences;
const scheduler = readJson(relPaths[2]);
const normalize = readJson(relPaths[3]);
const bundle = readJson(relPaths[4]);
const l2 = bundle.levels.levels.find((l) => l.id === 'L2');
const [floor, target] = l2.annotation.wordsPerParagraph;
const hardCap = Math.ceil(target * 1.2);
const limits = Object.fromEntries(['light', 'standard', 'strong'].map((density) => {
  const scale = l2.annotation.densityScale[density];
  return [density, { scale, upper: Math.min(Math.ceil(target * scale), hardCap), lower: floor, hardCap }];
}));

const report = {
  kind: 'fixture-derived static proxy (not runtime latency)',
  generatedBy: 'scripts/perf-check.mjs',
  counts: {
    seedWords: words.length,
    seedSentences: sentences.length,
    schedulerCases: scheduler.cases.length,
    schedulerQueueCases: (scheduler.queueCases ?? []).length,
    normalizeCases: normalize.cases.length,
  },
  l2DensityLimits: limits,
  fixtureSha256Prefix: Object.fromEntries(relPaths.map((rel) => [path.basename(rel), sha256(rel)])),
  pendingRuntimeMetrics: [
    'NFR-01 annotation p95 (long article)',
    'NFR-02 translation batch latency',
    'cold start / DB query / flip-card timing',
  ],
};
console.log(JSON.stringify(report, null, 2));
console.log('[perf-check] OK: static proxy computed; runtime benchmarks still require a real desktop/browser session');
