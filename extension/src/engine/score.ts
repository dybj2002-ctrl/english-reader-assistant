import { lenBonus, morphologyBonus } from './candidate';

export interface ScoreWeights { wRarity: number; wMorph: number; wLen: number }
export const DEFAULT_SCORE_WEIGHTS: ScoreWeights = { wRarity: 1.0, wMorph: 0.4, wLen: 0.3 };

/**
 * 生词打分（架构 §7.3 A）：
 * score = w_rarity * (5 - band)/5 + w_morph * morphologyBonus + w_len * lenBonus
 * band 来自词典/短语词频档（0–5），缺省 3。
 */
export function scoreNewWord(lemma: string, band: number | undefined, weights: ScoreWeights = DEFAULT_SCORE_WEIGHTS): number {
  const b = band === undefined ? 3 : Math.max(0, Math.min(5, band));
  const rarity = (5 - b) / 5;
  return weights.wRarity * rarity + weights.wMorph * morphologyBonus(lemma) + weights.wLen * lenBonus(lemma);
}

/** 严格定序：-score, firstCharIndex, lemma, kind（phrase 先于 word） */
export function compareCandidates(
  a: { score: number; start: number; lemma: string; kind: 'word' | 'phrase' },
  b: { score: number; start: number; lemma: string; kind: 'word' | 'phrase' },
): number {
  if (a.score !== b.score) return b.score - a.score;
  if (a.start !== b.start) return a.start - b.start;
  if (a.lemma !== b.lemma) return a.lemma < b.lemma ? -1 : 1;
  if (a.kind !== b.kind) return a.kind === 'phrase' ? -1 : 1;
  return 0;
}