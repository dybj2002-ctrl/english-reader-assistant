import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { ER, MUTATION_SETTING_WHITELIST, type Density } from '@er/shared';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const fixturesDir = path.resolve(dirname, 'fixtures');
const readJson = (rel: string): Record<string, any> => JSON.parse(fs.readFileSync(path.resolve(fixturesDir, rel), 'utf8'));
const isObject = (v: unknown): v is Record<string, any> => typeof v === 'object' && v !== null && !Array.isArray(v);

const MUTATION_FILES = [
  'contracts/mutation-word-add.json',
  'contracts/mutation-example-append.json',
  'contracts/mutation-sentence-add.json',
  'contracts/mutation-setting-set.json',
  'contracts/mutation-undo.json',
];
const ACTUAL_OPS = ['word.add', 'example.append', 'sentence.add', 'undo', 'setting.set'];

describe('mutation contract fixtures', () => {
  it('covers all five implemented operations and no invented ones', () => {
    const ops = MUTATION_FILES.map((f) => readJson(f)._meta.op);
    expect(ops.sort()).toEqual([...ACTUAL_OPS].sort());
    const reviewRate = readJson('contracts/review-rate.json');
    expect(reviewRate._meta.compatOp).toBe('review.rate');
    expect(reviewRate._meta.supportedMutationOp).toBe(false);
    expect(reviewRate.request.command).toBe('rate_item');
    expect(ACTUAL_OPS).not.toContain('review.rate');
  });

  for (const file of MUTATION_FILES) {
    it(`${path.basename(file)} has a valid request/response envelope`, () => {
      const fx = readJson(file);
      expect(fx._meta.httpStatus).toBe(200);
      expect(isObject(fx.request)).toBe(true);
      expect(typeof fx.request.clientId).toBe('string');
      expect(fx.request.mutations).toHaveLength(1);
      const mutation = fx.request.mutations[0];
      expect(mutation.op).toBe(fx._meta.op);
      expect(typeof mutation.mutationId).toBe('string');
      expect(mutation.mutationId.length).toBeGreaterThan(10);
      expect(typeof mutation.capturedAt).toBe('string');
      expect(Number.isNaN(Date.parse(mutation.capturedAt))).toBe(false);
      expect(isObject(mutation.payload)).toBe(true);
      expect(fx.response.ok).toBe(true);
      expect(fx.response.data.results).toHaveLength(1);
      const result = fx.response.data.results[0];
      expect(result.mutationId).toBe(mutation.mutationId);
      expect(result.ok).toBe(true);
      expect(result.code).toBe(ER.OK);
    });
  }

  it('word.add carries concept/example/source and a replay sample', () => {
    const fx = readJson('contracts/mutation-word-add.json');
    const payload = fx.request.mutations[0].payload;
    expect(payload.lemma).toBeTruthy();
    expect(['word', 'phrase']).toContain(payload.kind);
    expect(typeof payload.concept.meaningZh).toBe('string');
    expect(typeof payload.example.sentenceText).toBe('string');
    expect(payload.source.siteDomain).toBeTruthy();
    expect(fx.response.data.results[0].data.exampleAdded).toBe(true);
    expect(fx.replay.response.data.results[0].data.deduped).toBe(true);
  });

  it('example.append fixture records the real op behind the requested alias', () => {
    const fx = readJson('contracts/mutation-example-append.json');
    expect(fx._meta.aliasRequestedAs).toBe('word.appendExample');
    expect(fx._meta.op).toBe('example.append');
    expect(fx.request.mutations[0].payload.example.sentenceText).toBeTruthy();
    expect(fx.response.data.results[0].data.exampleCount).toBe(2);
  });

  it('sentence.add carries translation, structure and source', () => {
    const fx = readJson('contracts/mutation-sentence-add.json');
    const payload = fx.request.mutations[0].payload;
    expect(payload.text).toBeTruthy();
    expect(payload.translation).toBeTruthy();
    expect(payload.source.siteDomain).toBeTruthy();
    expect(payload.structure.spine).toBeTruthy();
    expect(Array.isArray(payload.structure.clauses)).toBe(true);
    expect(fx.response.data.results[0].data.structureStatus).toBe('done');
  });

  it('setting.set only uses the extension whitelist and rejects unknown keys', () => {
    const fx = readJson('contracts/mutation-setting-set.json');
    expect(MUTATION_SETTING_WHITELIST).toContain(fx.request.mutations[0].payload.key);
    expect(['light', 'standard', 'strong'] as Density[]).toContain(fx.request.mutations[0].payload.value);
    expect(fx.invalid.response.data.results[0].code).toBe(ER.VALIDATION_FAILED);
    expect(MUTATION_SETTING_WHITELIST).not.toContain(fx.invalid.request.mutations[0].payload.key);
  });

  it('undo points at a recorded mutation id', () => {
    const fx = readJson('contracts/mutation-undo.json');
    expect(fx.request.mutations[0].payload.targetMutationId).toBeTruthy();
    expect(['example', 'word', 'sentence', 'noop']).toContain(fx.response.data.results[0].data.undone);
  });
});

describe('AI business-state contract fixtures', () => {
  const files = [
    'contracts/ai-word-meanings-done.json',
    'contracts/ai-word-meanings-degraded.json',
    'contracts/ai-sentence-structure-failed.json',
  ];

  it('uses HTTP 200 for every AI business status', () => {
    for (const file of files) {
      const fx = readJson(file);
      expect(fx._meta.httpStatus).toBe(200);
      expect(fx.response.ok).toBe(true);
      expect(['done', 'degraded', 'failed']).toContain(fx.response.data.status);
      expect(fx.response.data.status).toBe(fx._meta.businessStatus);
    }
  });

  it('covers done + degraded + failed with retryable branches', () => {
    const done = readJson(files[0]);
    const degraded = readJson(files[1]);
    const failed = readJson(files[2]);
    expect(done.response.data.items.length).toBeGreaterThan(0);
    expect(degraded.response.data.errorCode).toBe(ER.AI_NOT_CONFIGURED);
    expect(degraded.response.data.retryable).toBe(false);
    expect(failed.response.data.errorCode).toBe(ER.AI_TIMEOUT);
    expect(failed.response.data.retryable).toBe(true);
    expect(failed.otherBranches.map((b: any) => b.errorCode)).toEqual([ER.AI_QUOTA_EXCEEDED, ER.AI_UPSTREAM_ERROR]);
    for (const fx of [degraded, failed]) {
      expect(typeof fx.response.data.retryable).toBe('boolean');
      expect(fx.response.data.status).not.toBe('done');
    }
  });
});

describe('seed fixtures', () => {
  it('has 30 unique words with level/phonetic/pos/meaning', () => {
    const fx = readJson('seed-words.json');
    expect(fx.words).toHaveLength(30);
    expect(new Set(fx.words.map((w: any) => w.lemma)).size).toBe(30);
    for (const w of fx.words) {
      expect(typeof w.lemma).toBe('string');
      expect(['word', 'phrase']).toContain(w.kind);
      expect(['L0', 'L1', 'L2', 'L3', 'L4', 'L5']).toContain(w.level);
      expect(w.phonetic.startsWith('/')).toBe(true);
      expect(typeof w.pos).toBe('string');
      expect(typeof w.meaning).toBe('string');
      expect(w.meaning.length).toBeGreaterThan(0);
    }
    expect(Object.keys(fx._meta.dbColumns)).toContain('meaning');
  });

  it('has 12 unique sentences with translation, breakdown and source', () => {
    const fx = readJson('seed-sentences.json');
    expect(fx.sentences).toHaveLength(12);
    expect(new Set(fx.sentences.map((s: any) => s.text)).size).toBe(12);
    for (const s of fx.sentences) {
      expect(typeof s.text).toBe('string');
      expect(s.translation.length).toBeGreaterThan(0);
      expect(s.structure.spine).toBeTruthy();
      expect(Array.isArray(s.structure.clauses)).toBe(true);
      expect(Array.isArray(s.structure.notes)).toBe(true);
      expect(['none', 'done']).toContain(s.structureStatus);
      expect(s.source.url).toMatch(/^https:\/\//);
      expect(s.source.siteDomain).toBeTruthy();
    }
  });

  it('keeps the AC-15.1 and mastered-probe cases in the scheduler fixture', () => {
    const fx = readJson('scheduler-cases.json');
    const ids = fx.cases.map((c: any) => c.id);
    for (const id of ['A1', 'A2', 'A3', 'D1', 'D2', 'D3']) expect(ids).toContain(id);
    const rules = JSON.parse(fs.readFileSync(path.resolve(dirname, '../data-packs/dist/pack-bundle.json'), 'utf8')).reviewRules;
    expect(rules.masteredProbeDays).toEqual([30, 90, 180]);
  });
});

describe('six-site DOM fixtures', () => {
  const sites = ['sequoia', 'a16z', 'new-yorker', 'bbc', 'economist', 'vox'];

  it('marks source and expected annotatable nodes in every snapshot', () => {
    for (const site of sites) {
      const html = fs.readFileSync(path.resolve(fixturesDir, `pages/${site}.html`), 'utf8');
      expect(html).toContain(`data-source="${site}"`);
      expect(html).toMatch(/data-site-domain="[^"]+"/);
      expect(Number((html.match(/data-expected-nodes="(\d+)"/) || [])[1])).toBeGreaterThan(0);
      const lemmas = (html.match(/data-expected-annotatable="([^"]+)"/) || [])[1] ?? '';
      expect(lemmas.split(',').filter(Boolean).length).toBeGreaterThan(0);
      expect(html).toContain('data-role="translation"');
      expect(html).not.toMatch(/<script\b/i);
    }
  });
});
