import { sha256Hex } from './sha256.js';

/**
 * 例句/难句归一化（PRD §6.3，与 Rust repo::normalize 同算法，共享 fixtures 对拍）：
 * 1. 去首尾空白、压缩内部连续空白为单空格
 * 2. 统一引号 “ ” ’ → " '；统一破折号 — – → -
 * 3. 全角标点转半角（全角 ASCII 区 U+FF01–U+FF5E → 减 0xFEE0，全角空格 → 半角空格）
 * 4. 小写
 */
export function normalizeSentence(input: string): string {
  let s = input.normalize('NFKC');
  let out = '';
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp >= 0xff01 && cp <= 0xff5e) {
      out += String.fromCodePoint(cp - 0xfee0);
    } else if (cp === 0x3000) {
      out += ' ';
    } else {
      out += ch;
    }
  }
  s = out
    .replace(/[\u201c\u201d\u201e\u201f\u2033]/g, '"')
    .replace(/[\u2018\u2019\u201a\u201b\u2032]/g, "'")
    .replace(/[\u2014\u2013\u2012\u2015]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .toLowerCase();
  return s;
}

export function normHash(sentence: string): string {
  return sha256Hex(normalizeSentence(sentence));
}

/** 翻译缓存键：sha256(providerId + ':' + targetLang + ':' + normalizeForTranslation(text)) */
export function normalizeForTranslation(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export function translationCacheKey(providerId: string, targetLang: string, text: string): string {
  return sha256Hex(`${providerId}:${targetLang}:${normalizeForTranslation(text)}`);
}

/** 例句 > 200 字符截断：前后各 120 字符 + 省略号（PRD FR-01.2） */
export function truncateExample(sentence: string, maxLen = 200): { text: string; isTruncated: boolean; cutOffset: number } {
  const trimmed = sentence.trim();
  if (trimmed.length <= maxLen) return { text: trimmed, isTruncated: false, cutOffset: 0 };
  const head = 120;
  const tail = 120;
  const omitted = trimmed.length - head - tail;
  return {
    text: `${trimmed.slice(0, head)}…${trimmed.slice(trimmed.length - tail)}`,
    isTruncated: true,
    cutOffset: omitted,
  };
}

/** URL 规范化：去 fragment、去 utm_* 等追踪参数、去尾部斜杠（仅主机根路径除外）、小写主机 */
export function normalizeUrl(raw: string): string {
  try {
    const u = new URL(raw);
    u.hash = '';
    const drop = new Set([
      'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
      'utm_id', 'fbclid', 'gclid', 'mc_cid', 'mc_eid', 'ref', 'cmpid',
    ]);
    const keys = [...u.searchParams.keys()].filter((k) => drop.has(k.toLowerCase()) || k.toLowerCase().startsWith('utm_'));
    keys.forEach((k) => u.searchParams.delete(k));
    u.hostname = u.hostname.toLowerCase();
    let s = u.toString();
    if (u.pathname !== '/' && s.endsWith('/') && !u.search) s = s.slice(0, -1);
    return s;
  } catch {
    return raw.trim();
  }
}

export function urlHash(raw: string): string {
  return sha256Hex(normalizeUrl(raw));
}

/** 选区词数统计（按空白切分，连字符/撇号算一个词） */
export function countWords(text: string): number {
  const parts = text.trim().split(/\s+/).filter(Boolean);
  return parts.length;
}

/** 划词/划句边界判定：纯英文 1–4 词 → word/phrase；含数字符号 → 不入库；其他 → 仅翻译 */
export function classifySelection(text: string): {
  kind: 'word' | 'phrase' | 'sentence' | 'non_english' | 'numeric_mixed' | 'too_long' | 'empty';
  text: string;
  wordCount: number;
} {
  const cleaned = text.replace(/\s+/g, ' ').trim();
  const wordCount = countWords(cleaned);
  if (!cleaned) return { kind: 'empty', text: '', wordCount: 0 };
  if (cleaned.length > 1000) return { kind: 'too_long', text: cleaned, wordCount };
  const latin = (cleaned.match(/[A-Za-z]/g) ?? []).length;
  const letters = (cleaned.match(/[\p{L}]/gu) ?? []).length;
  if (latin === 0 || latin / Math.max(1, letters) < 0.6) return { kind: 'non_english', text: cleaned, wordCount };
  if (/[\d$€£¥%]/.test(cleaned) && wordCount <= 4 && !/[.!?]$/.test(cleaned)) {
    return { kind: 'numeric_mixed', text: cleaned, wordCount };
  }
  if (wordCount > 4 || /[.!?]["')\]]?$/.test(cleaned)) {
    if (wordCount <= 4 && !cleaned.includes(' ') ) return { kind: 'word', text: cleaned, wordCount };
    return { kind: 'sentence', text: cleaned, wordCount };
  }
  if (wordCount === 1) return { kind: 'word', text: cleaned, wordCount };
  return { kind: 'phrase', text: cleaned, wordCount };
}