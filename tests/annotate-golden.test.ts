import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotateArticle, type EngineContext } from '../extension/src/engine/annotate';
import { densityLimits, selectNewCandidates, type DensityCandidate } from '../extension/src/engine/density';
import { compareCandidates } from '../extension/src/engine/score';
import type { LevelDef, PackBundle } from '../extension/src/pack/packs';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const goldenPath = path.resolve(dirname, 'fixtures/engine/density-golden.json');
const bundle = JSON.parse(fs.readFileSync(path.resolve(dirname, '../data-packs/dist/pack-bundle.json'), 'utf8')) as PackBundle;
const level = bundle.levels.levels.find((l) => l.id === 'L2') as LevelDef;
const golden = JSON.parse(fs.readFileSync(goldenPath, 'utf8')) as GoldenFile;

interface GoldenFile {
  _meta: Record<string, string>;
  l2Limits: Record<string, { upper: number; lower: number; hardCap: number; scale: number }>;
  candidateSelection: {
    candidates: DensityCandidate[];
    upper: number;
    lower: number;
    paragraphWordCount: number;
    pageCounts: Record<string, number>;
    maxSameWordPerPage: number;
    expectedLemmas: string[];
    expectedPageCounts: Record<string, number>;
  };
  article: {
    text: string;
    known: string[];
    perDensity: Record<string, { newCount: number; lemmas: string[]; surfaces: string[] }>;
  };
}

function makeContext(density: 'light' | 'standard' | 'strong', known: string[] = []): EngineContext {
  return {
    bundle,
    level,
    density,
    known: new Set(known),
    muted: new Set<string>(),
    phrases: {},
    morph: {},
    inLib: {},
    today: '2026-12-17',
  };
}

function articleSummary(density: 'light' | 'standard' | 'strong') {
  const out = annotateArticle([golden.article.text], makeContext(density, golden.article.known));
  const annotations = out.paragraphs[0].annotations.filter((a) => a.channel === 'new');
  return {
    newCount: annotations.length,
    lemmas: annotations.map((a) => a.lemma),
    surfaces: annotations.map((a) => a.surface),
  };
}

describe('L2 density limits golden (AC-09.1 / AC-09.3)', () => {
  it('matches the three density tiers including hardCap', () => {
    for (const density of ['light', 'standard', 'strong'] as const) {
      expect(densityLimits(level, density)).toEqual(golden.l2Limits[density]);
    }
    expect(golden.l2Limits.light.upper).toBe(5);
    expect(golden.l2Limits.standard.upper).toBe(8);
    expect(golden.l2Limits.strong.upper).toBe(10);
    expect(golden.l2Limits.strong.hardCap).toBe(10);
  });
});

describe('candidate selection invariants', () => {
  const c = golden.candidateSelection;

  it('applies adjacency rule and same-word cap of two', () => {
    const pageCounts = new Map(Object.entries(c.pageCounts));
    const selected = selectNewCandidates(
      c.candidates, c.upper, c.lower, c.paragraphWordCount, pageCounts, c.maxSameWordPerPage,
    );
    expect(selected.map((s) => s.lemma)).toEqual(c.expectedLemmas);
    expect(Object.fromEntries(pageCounts)).toEqual(c.expectedPageCounts);
    for (const [lemma, count] of pageCounts) expect(count).toBeLessThanOrEqual(c.maxSameWordPerPage);
  });

  it('uses deterministic tie-break: -score, start, lemma, phrase-first', () => {
    const base = { score: 0.5, start: 10, lemma: 'word', kind: 'word' as const };
    expect(compareCandidates({ ...base, start: 8 }, { ...base, start: 10 })).toBeLessThan(0);
    expect(compareCandidates({ ...base, lemma: 'alpha' }, { ...base, lemma: 'zeta' })).toBeLessThan(0);
    expect(compareCandidates({ ...base, kind: 'phrase' }, { ...base, kind: 'word' })).toBeLessThan(0);
    expect(compareCandidates(base, base)).toBe(0);
  });
});

describe('article golden', () => {
  const densities = ['light', 'standard', 'strong'] as const;

  it('is deterministic and stays within per-tier upper bound', () => {
    if (process.env.ER_UPDATE_GOLDEN === '1') return; // generation pass writes the fixture below
    for (const density of densities) {
      const first = articleSummary(density);
      const second = articleSummary(density);
      expect(first).toEqual(second);
      expect(first).toEqual(golden.article.perDensity[density]);
      expect(first.newCount).toBeLessThanOrEqual(densityLimits(level, density).upper);
      const counts = new Map<string, number>();
      for (const lemma of first.lemmas) counts.set(lemma, (counts.get(lemma) ?? 0) + 1);
      for (const count of counts.values()) expect(count).toBeLessThanOrEqual(level.annotation.maxSameWordPerPage);
    }
  });

  it('keeps higher density tiers at least as dense as lower tiers', () => {
    const counts = densities.map((d) => articleSummary(d).newCount);
    expect(counts[0]).toBeLessThanOrEqual(counts[1]);
    expect(counts[1]).toBeLessThanOrEqual(counts[2]);
  });

  it('supports golden regeneration via ER_UPDATE_GOLDEN=1', () => {
    if (process.env.ER_UPDATE_GOLDEN !== '1') return;
    const updated: GoldenFile = {
      ...golden,
      article: { ...golden.article, perDensity: Object.fromEntries(densities.map((d) => [d, articleSummary(d)])) },
    };
    fs.writeFileSync(goldenPath, `${JSON.stringify(updated, null, 2)}\n`);
  });
});
