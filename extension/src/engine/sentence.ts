import type { SentenceWeightsPack } from '../pack/packs';
import type { Token } from './types';

const CLAUSE_MARKERS = /\b(that|which|who|whom|whose|where|when|while|although|though|because|since|if|unless|whether|as|what|how|why)\b/gi;

export interface SentenceScoreResult {
  score: number;
  features: string[];
  wordCount: number;
  clauseCount: number;
}

/** 难句特征提取与打分（PRD §6.1，权重全部来自数据包） */
export function scoreSentence(text: string, tokens: Token[], weights: SentenceWeightsPack, oovCount = 0): SentenceScoreResult {
  const len = tokens.length;
  const features: string[] = [];
  let score = 0;

  if (len > weights.long25.words) { score += weights.long25.weight; features.push('long25'); }
  if (len > weights.long40.words) { score += weights.long40.weight; features.push('long40'); }

  // 从句数：引导词后需跟若干词（简单近似：命中次数）
  const markers = text.match(CLAUSE_MARKERS) ?? [];
  // 去掉句首 that/which 等误报较少，直接计数
  const clauseCount = markers.length;
  if (clauseCount >= weights.clausesGte2.min) { score += weights.clausesGte2.weight; features.push('clausesGte2'); }

  const hasParens = /\([^)]+\)/.test(text);
  const hasDash = /\s[—–-]\s/.test(text);
  const commaPairs = (text.match(/,/g) ?? []).length >= 2 && /,\s*[^,]+,\s/.test(text);
  if (hasParens || hasDash || commaPairs) { score += weights.parenthesis.weight; features.push('parenthesis'); }

  if (/(^|[,;:]?\s+)(?:[A-Za-z]+ing|[A-Za-z]+ed)\b[^.!?]*[,.]/.test(text) && /^[A-Z]/.test(text.trim())) {
    // 句首或逗号后的 V-ing / V-ed 短语
    if (/^(?:[A-Z][a-z]+ing|[A-Z][a-z]+ed)\b/.test(text.trim()) || /,\s*(?:[a-z]+ing|[a-z]+ed)\b/.test(text)) {
      score += weights.participle.weight; features.push('participle');
    }
  } else if (/,\s*(?:[a-z]+ing|[a-z]+ed)\b/.test(text) || /^(?:[A-Z][a-z]+ing|[A-Z][a-z]+ed)\b/.test(text.trim())) {
    score += weights.participle.weight; features.push('participle');
  }

  const trimmed = text.trim();
  if (/^(Only|Never|Had|Should|Were|Not|No sooner|Hardly|Scarcely|Little|Seldom)\b/.test(trimmed) ||
      /\bIt\s+(is|was)\b[^.!?]*\bthat\b/.test(text) || /\bIt\s+is\s+\w+\s+who\b/.test(text)) {
    score += weights.inversion.weight; features.push('inversion');
  }

  if (/\b(This is why|That is why|This is how|That is how|if so|if not|if any|if ever|when necessary|though[^.]*$)/.test(text)) {
    score += weights.ellipsis.weight; features.push('ellipsis');
  }

  if (oovCount >= weights.oovGte.min) { score += weights.oovGte.weight; features.push('oovGte'); }

  return { score, features, wordCount: len, clauseCount };
}