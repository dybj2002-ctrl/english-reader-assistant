import type { Density } from '@er/shared';
import type { LevelDef } from '../pack/packs';
import { compareCandidates } from './score';

export interface DensityLimits { upper: number; lower: number; hardCap: number; scale: number }

export function densityLimits(level: LevelDef, density: Density): DensityLimits {
  const [floor, target] = level.annotation.wordsPerParagraph;
  const scale = level.annotation.densityScale[density] ?? 1.0;
  const hardCap = Math.ceil(target * 1.2);
  const upper = Math.min(Math.ceil(target * scale), hardCap);
  return { upper, lower: floor, hardCap, scale };
}

export interface DensityCandidate {
  lemma: string;
  kind: 'word' | 'phrase';
  score: number;
  start: number;
  tokenStart: number;
  tokenEnd: number;
}

/**
 * 确定性选取（架构 §7.3 B）：
 * - gapTokens = 后一个 tokenStart - 前一个 tokenEnd - 1；重叠时记 -1
 * - 第一轮（strict）：gapTokens <= 1（紧挨着 + 隔一个词）跳过，选到 upper
 * - 第二轮（回填）：仅当不足下限 lower 且段落词数 >= 60 时启用，
 *   只跳过 gapTokens <= 0（紧挨着/重叠），放开 gapTokens === 1，
 *   目标为 min(lower, upper)，而不是补到 upper
 * - 两轮都保留 maxSameWordPerPage 约束，并按完整 tie-break 稳定定序
 */
export function selectNewCandidates(
  sorted: DensityCandidate[],
  upper: number,
  lower: number,
  paragraphWordCount: number,
  pageCounts: Map<string, number>,
  maxSameWordPerPage: number,
): DensityCandidate[] {
  const selected: DensityCandidate[] = [];
  const counts = new Map(pageCounts);

  /** Token gap between two candidates; -1 means overlapping intervals. */
  const gapTokens = (c: DensityCandidate, s: DensityCandidate): number => {
    if (c.tokenEnd < s.tokenStart) return s.tokenStart - c.tokenEnd - 1;
    if (s.tokenEnd < c.tokenStart) return c.tokenStart - s.tokenEnd - 1;
    return -1;
  };
  const alreadySelected = (c: DensityCandidate): boolean =>
    selected.some((s) => s.lemma === c.lemma && s.start === c.start);

  for (const strict of [true, false]) {
    // The second pass only runs for long paragraphs that fell short of lower.
    if (!strict && !(selected.length < lower && paragraphWordCount >= 60)) break;
    const target = strict ? upper : Math.min(lower, upper);
    for (const c of sorted) {
      if (selected.length >= target) break;
      if (alreadySelected(c)) continue;
      if ((counts.get(c.lemma) ?? 0) >= maxSameWordPerPage) continue;
      let blocked = false;
      for (const s of selected) {
        const gap = gapTokens(c, s);
        // Strict: reject "紧挨着" (gap <= 0) and "隔一个词" (gap === 1).
        // Refill: only reject "紧挨着"/overlap; gap === 1 is allowed.
        if (strict ? gap <= 1 : gap <= 0) { blocked = true; break; }
      }
      if (blocked) continue;
      selected.push(c);
      counts.set(c.lemma, (counts.get(c.lemma) ?? 0) + 1);
    }
  }

  // Refill may append candidates found earlier in `sorted`; restore the stable
  // (-score, start, lemma, kind) order so output stays deterministic and
  // consecutive selections keep increasing token positions.
  selected.sort(compareCandidates);
  for (const c of selected) pageCounts.set(c.lemma, (pageCounts.get(c.lemma) ?? 0) + 1);
  return selected;
}