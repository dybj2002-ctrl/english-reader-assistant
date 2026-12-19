import { STOPWORDS } from './stopwords';
import type { Token } from './types';

export interface CandidateFilterInput {
  known: Set<string>;
  lemma: string;
  sentenceStart: boolean;
  /** 句中（非句首）出现过大写形式的同一 lemma 集合（专名判定） */
  properLemmas?: Set<string>;
  subtleCaps?: Set<string>;
}

/** 候选过滤：停用词 / 专名 / 缩写 / 数字 / 短词 / known-set（PRD §7.2-4） */
export function isCandidateToken(tok: Token, input: Omit<CandidateFilterInput, 'lemma' | 'sentenceStart'>): boolean {
  const { lemma, lower, text } = tok;
  if (lemma.length <= 2 || lower.length <= 2) return false;
  if (STOPWORDS.has(lower) || STOPWORDS.has(lemma)) return false;
  if (/\d/.test(text)) return false;
  if (tok.allCaps && text.length <= 5) return false; // 全大写缩写：ARR / CAC / CEO
  if (input.known.has(lemma) || input.known.has(lower)) return false;
  // 专名：句中首字母大写且 lemma 不在词表（known 已排除），且不在 subtle-caps 白名单
  if (tok.capitalized && !tok.sentenceStart && !input.subtleCaps?.has(lemma)) {
    return false;
  }
  // 句首大写：若该形式全句多次出现且句中也是大写 → 专名
  if (tok.capitalized && tok.sentenceStart && input.properLemmas?.has(lemma)) return false;
  return true;
}

/** 收集段落中“句中大写”出现的 lemma（用于排除专名，即使句首出现也不标） */
export function collectProperLemmas(tokens: Token[]): Set<string> {
  const set = new Set<string>();
  for (const t of tokens) {
    if (t.capitalized && !t.sentenceStart) set.add(t.lemma);
  }
  return set;
}

/** 词形难度加分：派生/多词性/多词素提示（启发式） */
export function morphologyBonus(lemma: string): number {
  let score = 0;
  if (/(tion|sion|ment|ness|ity|ify|ize|ise|ous|ive|al|ic)$/.test(lemma) && lemma.length >= 7) score += 0.5;
  if (lemma.includes('-')) score += 0.5;
  return Math.min(1, score);
}

export function lenBonus(lemma: string): number {
  if (lemma.length > 12) return 0.8;
  if (lemma.length >= 7) return 0.5;
  return 0;
}