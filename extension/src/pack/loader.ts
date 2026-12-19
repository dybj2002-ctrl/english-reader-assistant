import type { ChannelsPack, LexEntry, LevelsPack, PackBundle, PhraseEntry } from './packs';

const packUrl = (rel: string) => chrome.runtime.getURL(`packs/${rel}`);

let bundlePromise: Promise<PackBundle> | null = null;

/** 兜底 bundle：数据包不可读时仍保证核心功能可用 */
export const FALLBACK_BUNDLE: PackBundle = {
  levels: {
    packVersion: '2026.1', schemaVersion: 1,
    levels: (['L0', 'L1', 'L2', 'L3', 'L4', 'L5'] as const).map((id, i) => {
      const table: Record<string, [number, number]> = { L0: [5, 10], L1: [4, 9], L2: [3, 8], L3: [3, 7], L4: [3, 6], L5: [2, 5] };
      const sTable: Record<string, [number, number]> = { L0: [2, 3], L1: [2, 2], L2: [1, 2], L3: [1, 2], L4: [1, 1], L5: [1, 1] };
      return {
        id, name: id, cefr: '', vocabPackId: `vocab/known-${id}.json`,
        annotation: {
          wordsPerParagraph: table[id], sentencesPerArticle: sTable[id],
          densityScale: { light: 0.6, standard: 1.0, strong: 1.4 },
          maxSameWordPerPage: 2, maxInLibraryPerParagraph: 5, shortArticleWords: 150, shortArticleLimit: 5,
        },
        meaning: { granularity: 'short_zh_ipa_pos', maxZhChars: 20 },
      };
    }),
  },
  reviewRules: {
    steps: [1, 2, 4, 7, 15, 30, 60, 120], speedFactor: { faster: 0.7, normal: 1, slower: 1.3 }, hardFactor: 0.5,
    againRevert: 'toFirst', maxLoopsPerDay: 1,
    mastery: { stepWeight: 12, goodWeight: 8, forgetWeight: 10, masteredAt: 80 }, masteredMinConsecutiveGood: 3,
    masteredProbeDays: [30, 90, 180], masteredProbeMinDays: 7, masteredProbesPerDay: 5,
    quotas: { newWords: 15, reviewWords: 80, newSentences: 3, reviewSentences: 10 },
    limits: { examplesPerWord: 20, outboxCap: 2000, aiWordsPerRequest: 20, aiDailyRequests: 300, aiTimeoutMs: 20000, trashRetentionDays: 30, translationCacheTtlDays: 30, translationCacheMaxBytes: 52428800 },
  },
  stubbornRules: { totalForgetGte: 3, consecutiveForgetGte: 2, masteryLte: 20, masteryReviewCountGte: 3, clearConsecutiveGoodGte: 2, clearMasteryGte: 60, muteDays: 7 },
  sentenceWeights: {
    long25: { words: 25, weight: 2 }, long40: { words: 40, weight: 2 }, clausesGte2: { min: 2, weight: 3 },
    parenthesis: { weight: 2 }, participle: { weight: 2 }, inversion: { weight: 2 }, ellipsis: { weight: 1 },
    oovGte: { min: 3, weight: 2 }, threshold: 5, minWords: 20, maxPerParagraph: 1,
  },
  prompts: {
    wordMeaning: { promptVersion: 'word-meaning.v1', content: '', params: { temperature: 0.2, maxTokens: 800, outputSchemaId: 'er.ai.wordMeaningResponse' } },
    sentenceStructure: { promptVersion: 'sentence-structure.v1', content: '', params: { temperature: 0.3, maxTokens: 1200, outputSchemaId: 'er.ai.sentenceStructureResponse' } },
  },
};

export async function loadBundle(force = false): Promise<PackBundle> {
  if (!bundlePromise || force) {
    bundlePromise = (async () => {
      try {
        const res = await fetch(packUrl('pack-bundle.json'));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as PackBundle;
        if (!data.levels?.levels?.length) throw new Error('bad bundle');
        return data;
      } catch (e) {
        console.warn('[ER] pack bundle fallback:', e);
        return FALLBACK_BUNDLE;
      }
    })();
  }
  return bundlePromise;
}

export async function loadLevels(): Promise<LevelsPack> {
  return (await loadBundle()).levels;
}

export function getLevelDef(bundle: PackBundle, level: string) {
  return bundle.levels.levels.find((l) => l.id === level) ?? bundle.levels.levels[2] ?? bundle.levels.levels[0];
}

export async function loadKnown(level: string): Promise<Set<string>> {
  try {
    const res = await fetch(packUrl(`vocab/known-${level}.json`));
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    return new Set(Object.keys(data.entries ?? {}));
  } catch {
    return new Set();
  }
}

let phrasesCache: Record<string, PhraseEntry> | null = null;
export async function loadPhrases(): Promise<Record<string, PhraseEntry>> {
  if (!phrasesCache) {
    try {
      const res = await fetch(packUrl('vocab/phrases.json'));
      const data = await res.json();
      phrasesCache = data.entries ?? {};
    } catch {
      phrasesCache = {};
    }
  }
  return phrasesCache!;
}

let morphCache: Record<string, string> | null = null;
export async function loadMorphMap(): Promise<Record<string, string>> {
  if (!morphCache) {
    try {
      const res = await fetch(packUrl('vocab/morph-map.json'));
      const data = await res.json();
      morphCache = data.entries ?? {};
    } catch {
      morphCache = {};
    }
  }
  return morphCache!;
}

let channelsCache: ChannelsPack | null = null;
export async function loadChannels(): Promise<ChannelsPack> {
  if (!channelsCache) {
    const res = await fetch(packUrl('channels/translation-channels.json'));
    channelsCache = (await res.json()) as ChannelsPack;
  }
  return channelsCache!;
}

// ── 词典分片 LRU（≤6 片） ──
const LEX_MAX = 6;
const lexCache = new Map<string, Record<string, LexEntry>>();

export async function loadLexShard(letter: string): Promise<Record<string, LexEntry>> {
  const ch = /^[a-z]$/.test(letter) ? letter : 'a';
  const hit = lexCache.get(ch);
  if (hit) {
    lexCache.delete(ch); lexCache.set(ch, hit);
    return hit;
  }
  try {
    const res = await fetch(packUrl(`lexicon/lex-${ch}.json`));
    const data = await res.json();
    const entries: Record<string, LexEntry> = data.entries ?? {};
    lexCache.set(ch, entries);
    if (lexCache.size > LEX_MAX) {
      const oldest = lexCache.keys().next().value as string;
      lexCache.delete(oldest);
    }
    return entries;
  } catch {
    return {};
  }
}

export async function lookupLexicon(lemma: string): Promise<LexEntry | null> {
  const lower = lemma.toLowerCase();
  if (!/^[a-z]/.test(lower)) return null;
  const shard = await loadLexShard(lower[0]);
  return shard[lower] ?? null;
}

export function clearCachesForTest(): void {
  bundlePromise = null; phrasesCache = null; morphCache = null; channelsCache = null; lexCache.clear();
}