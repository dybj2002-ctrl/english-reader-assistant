import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  buildQueuePure, computeStreak, DEFAULT_REVIEW_RULES, DEFAULT_STUBBORN_RULES,
  makeEmptyReviewState, rate, type QueueCandidate, type Rating, type ReviewRules, type ReviewState,
} from '@er/shared';

const fx = JSON.parse(readFileSync(resolve(__dirname, 'fixtures/scheduler-cases.json'), 'utf8'));

function pickState(raw: Record<string, unknown> | undefined): ReviewState {
  return { ...makeEmptyReviewState(0), ...(raw as Partial<ReviewState> | undefined) };
}

describe('scheduler rate fixtures', () => {
  const rateCases = fx.cases.filter((c: any) => c.type !== 'queue');
  it('has fixtures', () => expect(rateCases.length).toBeGreaterThanOrEqual(30));

  for (const c of rateCases) {
    it(`${c.id}: ${c.desc}`, () => {
      const rules: ReviewRules = { ...DEFAULT_REVIEW_RULES, ...(c.rules || {}) };
      const stubbornRules = { ...DEFAULT_STUBBORN_RULES, ...(c.stubbornRules || {}) };
      const input = pickState(c.state);
      const outcome = rate(input, c.rating as Rating, c.queue, c.today ?? fx.today, c.now ?? fx.now, rules, stubbornRules, c.speed ?? 'normal');
      const exp = c.expect ?? {};
      const next = outcome.next as unknown as Record<string, unknown>;
      for (const [k, v] of Object.entries(exp)) {
        if (k === 'loopToday') expect(outcome.loopToday, `${c.id}.loopToday`).toBe(v);
        else if (k === 'stubbornChanged') expect(outcome.stubbornChanged, `${c.id}.stubbornChanged`).toBe(v);
        else if (k === 'countsForAccuracy') expect(outcome.countsForAccuracy, `${c.id}.countsForAccuracy`).toBe(v);
        else if (k === 'skipped') expect(outcome.skipped, `${c.id}.skipped`).toBe(v);
        else expect(next[k], `${c.id}.${k}`).toEqual(v);
      }
    });
  }
});

describe('queue fixtures', () => {
  const queueCases = fx.queueCases ?? [];
  it('has fixtures', () => expect(queueCases.length).toBeGreaterThanOrEqual(2));
  for (const c of queueCases) {
    it(c.id, () => {
      const items: QueueCandidate[] = c.items.map((i: any) => ({
        id: i.id, kind: i.kind, state: i.state, dueDay: i.dueDay ?? null,
        stubborn: !!i.stubborn, mastery: i.mastery ?? 0, stepIndex: i.stepIndex ?? 0,
        createdAt: i.createdAt ?? '2026-01-01T00:00:00+08:00', probeIndex: i.probeIndex ?? 0, loopPending: !!i.loopPending,
      }));
      const out = buildQueuePure(c.today, c.counters ?? {}, c.quotas, c.probeLimit, items);
      const order = out.map((e) => `${e.queue}:${e.id}`);
      const expected = c.queueExpect;
      if (expected.order) expect(order).toEqual(expected.order);
      if (expected.ids) expect(out.map((e) => e.id)).toEqual(expected.ids);
    });
  }
});

describe('streak', () => {
  it('counts consecutive days ending today or yesterday', () => {
    expect(computeStreak(['2026-12-17', '2026-12-16', '2026-12-15'], '2026-12-17')).toBe(3);
    expect(computeStreak(['2026-12-16', '2026-12-15'], '2026-12-17')).toBe(2);
    expect(computeStreak(['2026-12-14', '2026-12-13'], '2026-12-17')).toBe(0);
    expect(computeStreak([], '2026-12-17')).toBe(0);
  });
});

describe('rate defensive checks', () => {
  it('skip never mutates state or counts for accuracy', () => {
    const s = { ...makeEmptyReviewState(1), state: 'review' as const, mastery: 60, dueDay: '2026-12-17' };
    const out = rate(s, 'skip', 'review', '2026-12-17', '2026-12-17T10:00:00+08:00');
    expect(out.skipped).toBe(true);
    expect(out.countsForAccuracy).toBe(false);
    expect(out.next).toEqual(s);
  });
  it('clock rollback clamps now to lastReviewedAt', () => {
    const s = { ...makeEmptyReviewState(1), state: 'review' as const, dueDay: '2026-12-10', stepIndex: 3, lastReviewedAt: '2026-12-20T10:00:00+08:00' };
    const out = rate(s, 'good', 'review', '2026-12-17', '2026-12-01T10:00:00+08:00');
    expect(out.next.lastReviewedAt! >= '2026-12-20T10:00:00+08:00').toBe(true);
  });
});