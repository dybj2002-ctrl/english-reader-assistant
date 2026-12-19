import type { Token } from './types';

export interface PhraseMatch {
  phrase: string;
  startToken: number;
  endToken: number;
  length: number;
}

/** 短语 n=4→2 最长匹配、不重叠 */
export function matchPhrases(tokens: Token[], phrases: Record<string, unknown>): PhraseMatch[] {
  const out: PhraseMatch[] = [];
  let i = 0;
  while (i < tokens.length) {
    let matched: PhraseMatch | null = null;
    for (let n = 4; n >= 2; n--) {
      if (i + n > tokens.length) continue;
      const key = tokens.slice(i, i + n).map((t) => t.lower).join(' ');
      if (key in phrases) {
        matched = { phrase: key, startToken: i, endToken: i + n - 1, length: n };
        break;
      }
    }
    if (matched) {
      out.push(matched);
      i = matched.endToken + 1;
    } else {
      i += 1;
    }
  }
  return out;
}