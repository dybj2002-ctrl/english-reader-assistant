import type { Density } from '@er/shared';
import type { LevelDef, PackBundle, PhraseEntry } from '../pack/packs';
import { collectProperLemmas, isCandidateToken } from './candidate';
import { densityLimits, selectNewCandidates, type DensityCandidate } from './density';
import { lemmatize } from './lemma';
import { matchPhrases } from './phrase';
import { scoreNewWord, compareCandidates } from './score';
import { countWords, splitSentences, tokenize } from './segment';
import { scoreSentence } from './sentence';
import type { AnnotationItem, ArticleAnnotations, ParagraphAnnotations, SentenceItem, Token } from './types';

export interface InLibEntry { stubborn: boolean; mastery: number; mutedUntilDay?: string | null }

export interface EngineContext {
  bundle: PackBundle;
  level: LevelDef;
  density: Density;
  known: Set<string>;
  /** 用户选择「不再标注」的词元（小写），任何通道都不再命中 */
  muted: Set<string>;
  phrases: Record<string, PhraseEntry>;
  morph: Record<string, string>;
  inLib: Record<string, InLibEntry>;
  today: string;
  /** 词典词频档/释义（可选，仅用于 band） */
  bands?: Record<string, number>;
}

interface ParagraphWork {
  paraIndex: number;
  text: string;
  tokens: Token[];
  sentences: Array<{ text: string; start: number; end: number; tokens: Token[] }>;
}

/** 句子级英文判定：拉丁字母占比 ≥0.6 且停用词命中 ≥2（架构 §7.2-1b） */
export function isEnglishParagraph(text: string): boolean {
  const letters = text.match(/\p{L}/gu) ?? [];
  if (letters.length === 0) return false;
  const latin = text.match(/[A-Za-z]/g) ?? [];
  if (latin.length / letters.length < 0.6) return false;
  const words = text.toLowerCase().match(/[a-z']+/g) ?? [];
  if (words.length === 0) return false;
  const stopHit = words.filter((w) => ['the', 'of', 'and', 'to', 'in', 'a', 'is', 'that', 'for', 'with', 'on', 'as', 'it', 'be', 'are', 'was', 'were', 'by', 'this', 'from', 'at', 'or', 'an'].includes(w)).length;
  return stopHit >= 2 || words.length < 6;
}

export function annotateArticle(paragraphTexts: string[], ctx: EngineContext): ArticleAnnotations {
  const limits = densityLimits(ctx.level, ctx.density);
  const level = ctx.level;

  // 1) 逐段：语言判定、分句、分词、词元归一
  const works: ParagraphWork[] = paragraphTexts.map((text, paraIndex) => {
    const tokens: Token[] = [];
    const sentences: ParagraphWork['sentences'] = [];
    if (!isEnglishParagraph(text)) return { paraIndex, text, tokens, sentences };
    const sents = splitSentences(text);
    sents.forEach((s, si) => {
      const toks = tokenize(s.text, s.start).map((t): Token => ({
        text: t.text,
        lower: t.lower,
        lemma: lemmatize(t.text, ctx.morph),
        start: t.start,
        end: t.end,
        index: toksIndex(tokens.length, t.index),
        hasDigit: /\d/.test(t.text),
        allCaps: t.text.length > 1 && t.text === t.text.toUpperCase(),
        capitalized: /^[A-Z]/.test(t.text),
        sentenceStart: false,
        sentenceIndex: si,
      }));
      for (const tk of toks) tokens.push(tk);
      sentences.push({ text: s.text, start: s.start, end: s.end, tokens: toks });
    });
    // 重排 token index 为段内连续序号，并标记句首
    tokens.forEach((t, i) => { t.index = i; });
    for (const s of sentences) {
      const first = s.tokens[0];
      if (first) {
        const t = tokens[first.index];
        if (t) t.sentenceStart = true;
      }
    }
    return { paraIndex, text, tokens, sentences };
  });

  const totalWords = works.reduce((s, w) => s + w.tokens.length, 0);
  const shortArticle = totalWords < level.annotation.shortArticleWords;

  const pageCounts = new Map<string, number>();
  const paragraphs: ParagraphAnnotations[] = [];
  const sentenceItems: SentenceItem[] = [];
  let newCount = 0;
  let inLibCount = 0;
  let stubbornCount = 0;

  // 短文章保护：全局仅取 top N 个生词（按 -score, 段序号, charIndex）
  const shortArticleCandidates: Array<DensityCandidate & { paraIndex: number; surface: string }> = [];

  for (const w of works) {
    const annotations: AnnotationItem[] = [];
    if (w.tokens.length === 0) {
      paragraphs.push({ paraIndex: w.paraIndex, text: w.text, annotations });
      continue;
    }
    const proper = collectProperLemmas(w.tokens);
    const inLibEntries = new Set<string>();
    // ── 通道 D+C：顽固词 / 已入库词 ──
    const libCands: Array<{ lemma: string; tok: Token; kind: 'word' | 'phrase'; stubborn: boolean; mastery: number }> = [];
    for (const tok of w.tokens) {
      const hit = ctx.inLib[tok.lemma] ?? ctx.inLib[tok.lower];
      if (hit) {
        if (hit.mutedUntilDay && hit.mutedUntilDay >= ctx.today) continue;
        if (ctx.muted.has(tok.lemma) || ctx.muted.has(tok.lower)) continue;
        libCands.push({ lemma: tok.lemma, tok, kind: 'word', stubborn: !!hit.stubborn, mastery: hit.mastery ?? 0 });
      }
    }
    for (const c of libCands) {
      const hit = ctx.inLib[c.lemma]!;
      const channel: AnnotationItem['channel'] = c.stubborn ? 'stubborn' : 'lib';
      annotations.push({
        paraIndex: w.paraIndex, start: c.tok.start, end: c.tok.end, surface: c.tok.text, lemma: c.lemma,
        kind: 'word', channel, score: 0, tokenStart: c.tok.index, tokenEnd: c.tok.index,
      });
      if (c.stubborn) stubbornCount += 1; else inLibCount += 1;
      inLibEntries.add(c.tok.index.toString());
    }
    // 已入库非顽固每段最多 5 个（stubborn 优先 > mastery 低 > firstCharIndex）
    const libByPar = annotations.filter((a) => a.channel === 'lib');
    if (libByPar.length > level.annotation.maxInLibraryPerParagraph) {
      const sortedLib = libByPar.slice().sort((a, b) => {
        const ha = ctx.inLib[a.lemma]!, hb = ctx.inLib[b.lemma]!;
        return Number(hb.stubborn) - Number(ha.stubborn) || (ha.mastery ?? 0) - (hb.mastery ?? 0) || a.start - b.start;
      });
      const keep = new Set(sortedLib.slice(0, level.annotation.maxInLibraryPerParagraph).map((a) => a.start));
      for (let i = annotations.length - 1; i >= 0; i--) {
        if (annotations[i].channel === 'lib' && !keep.has(annotations[i].start)) annotations.splice(i, 1);
      }
    }

    // ── 短语匹配 ──
    const phraseMatches = matchPhrases(w.tokens, ctx.phrases);
    const coveredByPhrase = new Set<number>();
    const phraseCandidates: Array<{ cand: DensityCandidate; surface: string }> = [];
    for (const pm of phraseMatches) {
      const first = w.tokens[pm.startToken];
      const last = w.tokens[pm.endToken];
      for (let k = pm.startToken; k <= pm.endToken; k++) coveredByPhrase.add(k);
      // 短语若整体已在词库 → 由已入库通道处理（单词级未命中则忽略）
      if (ctx.inLib[pm.phrase]) continue;
      if (ctx.muted.has(pm.phrase)) continue;
      // 若短语中所有词都在 known 且短语本身不在 phrases 外 → 仍允许作为生词短语（短语优先）
      phraseCandidates.push({
        cand: {
          lemma: pm.phrase, kind: 'phrase',
          score: scoreNewWord(pm.phrase, (ctx.phrases[pm.phrase] as PhraseEntry)?.band, undefined),
          start: first.start, tokenStart: first.index, tokenEnd: last.index,
        },
        surface: w.text.slice(first.start, last.end),
      });
    }

    // ── 单词候选 ──
    const wordCandidates: Array<{ cand: DensityCandidate; surface: string }> = [];
    for (const tok of w.tokens) {
      if (coveredByPhrase.has(tok.index)) continue;
      if (ctx.muted.has(tok.lemma) || ctx.muted.has(tok.lower)) continue;
      if (!isCandidateToken(tok, { known: ctx.known, properLemmas: proper })) continue;
      if (ctx.inLib[tok.lemma]) continue;
      wordCandidates.push({
        cand: {
          lemma: tok.lemma, kind: 'word',
          score: scoreNewWord(tok.lemma, ctx.bands?.[tok.lemma]),
          start: tok.start, tokenStart: tok.index, tokenEnd: tok.index,
        },
        surface: tok.text,
      });
    }
    const allNew = [...phraseCandidates, ...wordCandidates].sort((a, b) => compareCandidates(a.cand, b.cand));

    if (shortArticle) {
      for (const item of allNew) shortArticleCandidates.push({ ...item.cand, paraIndex: w.paraIndex, surface: item.surface });
    } else {
      const selected = selectNewCandidates(allNew.map((x) => x.cand), limits.upper, limits.lower, w.tokens.length, pageCounts, level.annotation.maxSameWordPerPage);
      const byKey = new Map(allNew.map((x) => [`${x.cand.tokenStart}:${x.cand.tokenEnd}:${x.cand.lemma}`, x]));
      for (const sel of selected) {
        const src = byKey.get(`${sel.tokenStart}:${sel.tokenEnd}:${sel.lemma}`);
        annotations.push({
          paraIndex: w.paraIndex, start: sel.start, end: src ? sel.start + src.surface.length : sel.start + sel.lemma.length,
          surface: src?.surface ?? sel.lemma, lemma: sel.lemma, kind: sel.kind, channel: 'new',
          score: sel.score, tokenStart: sel.tokenStart, tokenEnd: sel.tokenEnd,
        });
        newCount += 1;
      }
    }

    // ── 难句候选（段内最高分） ──
    if (level.annotation.sentencesPerArticle[1] > 0) {
      let best: SentenceItem | null = null;
      for (const s of w.sentences) {
        const oov = countOovInSentence(s.tokens, ctx.known, ctx.morph);
        const res = scoreSentence(s.text, s.tokens.map((t, i) => ({ ...t, index: i })), ctx.bundle.sentenceWeights, oov);
        if (res.score >= ctx.bundle.sentenceWeights.threshold && res.wordCount > ctx.bundle.sentenceWeights.minWords) {
          const item: SentenceItem = { paraIndex: w.paraIndex, start: s.start, end: s.end, text: s.text.trim(), score: res.score, features: res.features };
          if (!best || item.score > best.score || (item.score === best.score && (item.end - item.start) > (best.end - best.start))) best = item;
        }
      }
      if (best) sentenceItems.push(best);
    }

    paragraphs.push({ paraIndex: w.paraIndex, text: w.text, annotations: annotations.sort((a, b) => a.start - b.start) });
  }

  // 短文章：全局 top N
  if (shortArticle && shortArticleCandidates.length > 0) {
    const sortedShort = shortArticleCandidates.slice().sort((a, b) =>
      (b.score - a.score) || (a.paraIndex - b.paraIndex) || (a.start - b.start) || (a.lemma < b.lemma ? -1 : a.lemma > b.lemma ? 1 : 0));
    const picked = sortedShort.slice(0, level.annotation.shortArticleLimit);
    for (const c of picked) {
      const para = paragraphs.find((p) => p.paraIndex === c.paraIndex)!;
      para.annotations.push({
        paraIndex: c.paraIndex, start: c.start, end: c.start + c.surface.length, surface: c.surface, lemma: c.lemma,
        kind: c.kind, channel: 'new', score: c.score, tokenStart: c.tokenStart, tokenEnd: c.tokenEnd,
      });
      newCount += 1;
    }
    for (const p of paragraphs) p.annotations.sort((a, b) => a.start - b.start);
  }

  // 难句：全篇 Top M
  const M = level.annotation.sentencesPerArticle[1];
  const topSentences = sentenceItems
    .sort((a, b) => (b.score - a.score) || (a.paraIndex - b.paraIndex) || (a.start - b.start))
    .slice(0, Math.max(0, M))
    .sort((a, b) => a.paraIndex - b.paraIndex || a.start - b.start);

  return {
    paragraphs,
    sentences: topSentences,
    stats: { wordCount: totalWords, paragraphCount: works.length, newCount, inLibCount, stubbornCount, sentenceCount: topSentences.length },
  };
}

function toksIndex(base: number, i: number): number { return base + i; }

function countOovInSentence(tokens: Token[], known: Set<string>, morph: Record<string, string>): number {
  let n = 0;
  const seen = new Set<string>();
  for (const t of tokens) {
    const lemma = lemmatize(t.text, morph);
    if (lemma.length <= 2 || known.has(lemma)) continue;
    if (t.allCaps && t.text.length <= 5) continue;
    if (t.capitalized && !t.sentenceStart) continue;
    if (seen.has(lemma)) continue;
    seen.add(lemma);
    n += 1;
  }
  return n;
}

export { countWords };