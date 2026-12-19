import { describe, expect, it } from 'vitest';
import { selectNewCandidates, type DensityCandidate } from '../extension/src/engine/density';

// Repro for docs/02 §7.3 B: "若因此导致达标数不足下限 L，则放开'隔一个词'做第二轮回填"
describe('QA repro: long-paragraph density fallback', () => {
  it('refills to the lower bound by allowing one-token gaps', () => {
    // Candidates at tokens 0,2,4,6. Strict adjacency (gapTokens <= 1) allows only
    // tokens 0 and 4. The second round should allow gapTokens === 1 ("隔一个词")
    // and reach lower=3, while never allowing gapTokens === 0 ("紧挨着").
    const candidates: DensityCandidate[] = [0, 2, 4, 6].map((token) => ({
      lemma: `w${token}`,
      kind: 'word',
      score: 1,
      start: token * 6,
      tokenStart: token,
      tokenEnd: token,
    }));
    const selected = selectNewCandidates(candidates, 5, 3, 80, new Map(), 2);

    // Design contract: long paragraph must reach the lower bound, and the
    // fallback must still never allow "紧挨着" (gapTokens === 0).
    expect(selected.length).toBeGreaterThanOrEqual(3);
    for (let i = 1; i < selected.length; i += 1) {
      expect(selected[i].tokenStart - selected[i - 1].tokenEnd - 1).toBeGreaterThanOrEqual(1);
    }
  });
});
