import { ABBREVIATIONS } from './stopwords';

export interface RawSentence { text: string; start: number; end: number }

const ABBR_RE = new RegExp(`(?:\\b(?:${ABBREVIATIONS.join('|')})\\.)\\s*$`, 'i');

/** Intl.Segmenter 分句 + 缩写白名单合并 */
export function splitSentences(text: string): RawSentence[] {
  const raw: RawSentence[] = [];
  if (typeof Intl !== 'undefined' && (Intl as any).Segmenter) {
    const seg = new Intl.Segmenter('en', { granularity: 'sentence' });
    for (const s of seg.segment(text)) {
      const t = s.segment;
      if (t.trim().length > 0) raw.push({ text: t, start: s.index, end: s.index + t.length });
    }
  } else {
    const re = /[^.!?]+[.!?]*/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      if (m[0].trim()) raw.push({ text: m[0], start: m.index, end: m.index + m[0].length });
    }
  }
  // 合并被缩写误切 / 后句小写开头的片段
  const out: RawSentence[] = [];
  for (const cur of raw) {
    const prev = out[out.length - 1];
    if (prev) {
      const prevTrim = prev.text.trimEnd();
      const curTrim = cur.text.trimStart();
      const firstChar = curTrim[0] || '';
      const endsWithAbbr = ABBR_RE.test(prevTrim) || /\b[A-Z]\.$/.test(prevTrim);
      const lowerNext = /^[a-z]/.test(firstChar) && !/[.!?]"?$/.test(prevTrim.slice(-2));
      if (endsWithAbbr || lowerNext) {
        prev.end = cur.end;
        prev.text = text.slice(prev.start, prev.end);
        continue;
      }
    }
    out.push({ ...cur });
  }
  return out;
}

/** Intl.Segmenter 分词（仅 isWordLike） */
export function tokenize(text: string, offset = 0): Array<{ text: string; lower: string; start: number; end: number; index: number }> {
  const out: Array<{ text: string; lower: string; start: number; end: number; index: number }> = [];
  if (typeof Intl !== 'undefined' && (Intl as any).Segmenter) {
    const seg = new Intl.Segmenter('en', { granularity: 'word' });
    for (const s of seg.segment(text)) {
      if (!(s as any).isWordLike) continue;
      const t = s.segment;
      out.push({ text: t, lower: t.toLowerCase(), start: offset + s.index, end: offset + s.index + t.length, index: out.length });
    }
  } else {
    const re = /[A-Za-z]+(?:['’][A-Za-z]+)?/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(text))) {
      out.push({ text: m[0], lower: m[0].toLowerCase(), start: offset + m.index, end: offset + m.index + m[0].length, index: out.length });
    }
  }
  return out;
}

export function countWords(text: string): number {
  return tokenize(text).length;
}

/**
 * 例句只取「单词所在的那个句子」：按 splitSentences 分句后定位包含 surface
 * 首次出现的句子；找不到时回退为 240 字符截断。悬浮预览与固定卡共用。
 */
export function sentenceContaining(paragraph: string, surface: string): { text: string; isTruncated: boolean } | null {
  if (!paragraph) return null;
  const lower = paragraph.toLowerCase();
  const idx = lower.indexOf(surface.toLowerCase());
  if (idx >= 0) {
    for (const s of splitSentences(paragraph)) {
      if (s.start <= idx && idx < s.end) {
        const t = s.text.trim().replace(/\s+/g, ' ');
        if (t.length > 240) return { text: `${t.slice(0, 240)}…`, isTruncated: true };
        return { text: t, isTruncated: false };
      }
    }
  }
  const flat = paragraph.replace(/\s+/g, ' ').trim();
  return flat.length > 240 ? { text: `${flat.slice(0, 240)}…`, isTruncated: true } : { text: flat, isTruncated: false };
}