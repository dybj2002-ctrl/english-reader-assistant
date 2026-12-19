import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeEmptyReviewState, rate } from '@er/shared';
import { densityLimits, type DensityCandidate } from '../extension/src/engine/density';
import { compareCandidates } from '../extension/src/engine/score';
import type { LevelDef, PackBundle } from '../extension/src/pack/packs';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const bundle = JSON.parse(
  fs.readFileSync(path.resolve(dirname, '../data-packs/dist/pack-bundle.json'), 'utf8'),
) as PackBundle;
const level = bundle.levels.levels.find((l) => l.id === 'L2') as LevelDef;

const at = (day: string) => `${day}T09:00:00+08:00`;

describe('QA boundary: L2 density is derived from the real pack', () => {
  it('derives 5/8/10 and never exceeds hardCap', () => {
    // Arrange: real shipped L2 definition, not a hand-written test double.
    expect(level.annotation.wordsPerParagraph).toEqual([3, 8]);
    expect(level.annotation.densityScale).toEqual({ light: 0.6, standard: 1, strong: 1.4 });

    // Act
    const limits = (['light', 'standard', 'strong'] as const).map((d) => densityLimits(level, d));

    // Assert
    expect(limits.map((l) => l.upper)).toEqual([5, 8, 10]);
    expect(limits.map((l) => l.hardCap)).toEqual([10, 10, 10]);
    for (const l of limits) expect(l.upper).toBeLessThanOrEqual(l.hardCap);
  });

  it('has a stable tie-break under shuffled input', () => {
    const base = { score: 0.5, kind: 'word' as const };
    const items: DensityCandidate[] = [
      { ...base, lemma: 'zeta', start: 4, tokenStart: 2, tokenEnd: 2 },
      { ...base, lemma: 'alpha', start: 9, tokenStart: 5, tokenEnd: 5 },
      { ...base, lemma: 'alpha', start: 2, tokenStart: 1, tokenEnd: 1 },
      { ...base, score: 0.9, lemma: 'low', start: 0, tokenStart: 0, tokenEnd: 0 },
      { ...base, lemma: 'alpha', start: 9, tokenStart: 5, tokenEnd: 5, kind: 'phrase' },
    ];
    const expected = [...items].sort(compareCandidates).map((c) => `${c.lemma}:${c.start}:${c.kind}`);
    for (const order of [[...items].reverse(), [...items].slice(1).concat(items[0])]) {
      expect([...order].sort(compareCandidates).map((c) => `${c.lemma}:${c.start}:${c.kind}`)).toEqual(expected);
    }
    expect(expected).toEqual([
      'low:0:word',       // higher score first
      'alpha:2:word',     // equal score -> smaller start first
      'zeta:4:word',
      'alpha:9:phrase',   // equal score+start -> lemma, then phrase before word
      'alpha:9:word',
    ]);
  });
});

describe('QA boundary: scheduler edge cases independent of the shipped fixture', () => {
  it('chains first-learning intervals as real calendar days 1 -> 2 -> 4', () => {
    let state = makeEmptyReviewState(1);
    state = rate(state, 'good', 'new', '2026-12-17', at('2026-12-17')).next;
    expect(state.state).toBe('learning');
    expect(state.dueDay).toBe('2026-12-18');

    state = rate(state, 'good', 'review', '2026-12-18', at('2026-12-18')).next;
    expect(state.stepIndex).toBe(2);
    expect(state.dueDay).toBe('2026-12-20');

    state = rate(state, 'good', 'review', '2026-12-20', at('2026-12-20')).next;
    expect(state.state).toBe('review');
    expect(state.dueDay).toBe('2026-12-24');
  });

  it('probes mastered items at 30/90/180 days and an "again" reverting to review', () => {
    let state = {
      ...makeEmptyReviewState(2),
      state: 'mastered' as const,
      stepIndex: 4,
      probeIndex: 0,
      dueDay: '2027-01-15',
      consecutiveGood: 3,
      goodCount: 5,
      reviewCount: 5,
      mastery: 80,
      masteredAt: at('2026-12-16'),
    };

    state = rate(state, 'good', 'probe', '2027-01-15', at('2027-01-15')).next;
    expect(state.state).toBe('mastered');
    expect(state.probeIndex).toBe(1);
    expect(state.dueDay).toBe('2027-04-15'); // +30

    state = rate(state, 'good', 'probe', '2027-04-15', at('2027-04-15')).next;
    expect(state.probeIndex).toBe(2);
    expect(state.dueDay).toBe('2027-10-12'); // +90

    const outcome = rate(state, 'again', 'probe', '2027-10-12', at('2027-10-12'));
    expect(outcome.next.state).toBe('review');
    expect(outcome.next.masteredAt).toBeNull();
    expect(outcome.next.probeIndex).toBe(0);
    expect(outcome.next.stepIndex).toBe(0);
    expect(outcome.next.dueDay).toBe('2027-10-13');
    expect(outcome.loopToday).toBe(true);
    expect(outcome.next.dueDay).not.toBe(state.dueDay);
  });
});
