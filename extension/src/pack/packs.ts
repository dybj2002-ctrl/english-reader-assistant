/* eslint-disable @typescript-eslint/no-explicit-any */
export interface LevelAnnotation {
  wordsPerParagraph: [number, number];
  sentencesPerArticle: [number, number];
  densityScale: { light: number; standard: number; strong: number };
  maxSameWordPerPage: number;
  maxInLibraryPerParagraph: number;
  shortArticleWords: number;
  shortArticleLimit: number;
}

export interface LevelDef {
  id: string;
  name: string;
  cefr: string;
  vocabPackId: string;
  recommendedSources?: string[];
  annotation: LevelAnnotation;
  meaning: { granularity: string; maxZhChars: number };
}

export interface LevelsPack { packVersion: string; schemaVersion: number; levels: LevelDef[] }
export interface ReviewRulesPack {
  steps: number[];
  speedFactor: Record<string, number>;
  hardFactor: number;
  againRevert: 'toFirst' | 'halved';
  maxLoopsPerDay: number;
  mastery: { stepWeight: number; goodWeight: number; forgetWeight: number; masteredAt: number };
  masteredMinConsecutiveGood: number;
  masteredProbeDays: number[];
  masteredProbeMinDays: number;
  masteredProbesPerDay: number;
  quotas: { newWords: number; reviewWords: number; newSentences: number; reviewSentences: number };
  limits: Record<string, number>;
}
export interface StubbornRulesPack {
  totalForgetGte: number; consecutiveForgetGte: number; masteryLte: number; masteryReviewCountGte: number;
  clearConsecutiveGoodGte: number; clearMasteryGte: number; muteDays: number;
}
export interface SentenceWeightsPack {
  long25: { words: number; weight: number };
  long40: { words: number; weight: number };
  clausesGte2: { min: number; weight: number };
  parenthesis: { weight: number };
  participle: { weight: number };
  inversion: { weight: number };
  ellipsis: { weight: number };
  oovGte: { min: number; weight: number };
  threshold: number;
  minWords: number;
  maxPerParagraph?: number;
}
export interface PromptPack { promptVersion: string; content: string; params: { temperature: number; maxTokens: number; outputSchemaId: string } }
export interface PackBundle {
  levels: LevelsPack;
  reviewRules: ReviewRulesPack;
  stubbornRules: StubbornRulesPack;
  sentenceWeights: SentenceWeightsPack;
  prompts: { wordMeaning: PromptPack; sentenceStructure: PromptPack };
}
export interface LexEntry { ipa?: string; pos?: string; meaningZh: string; source?: string }
export interface PhraseEntry { band?: number; meaningZh: string; pos?: string }

export interface PackChannel {
  id: string; displayName: string; type: 'google-gtx' | 'ms-edge-free'; endpoint: string; authEndpoint?: string;
  method: 'GET' | 'POST'; enabled?: boolean; priority?: number; tokenTtlMs?: number;
  maxCharsPerRequest: number; maxItemsPerRequest: number; timeoutMs: number; notes?: string;
}
export interface ChannelsPack {
  channels: PackChannel[];
  defaultOrder: string[];
  retry: { maxRetries: number; backoffMs: number[]; maxBackoffMs: number };
  breaker: { initialCooldownSec: number; maxCooldownSec: number; multiplier: number };
  rate: { maxPerDomain: number; maxGlobal: number; minIntervalMs: number };
  batch: { maxItems: number; maxChars: number; minTextChars?: number };
  cache: { ttlDays: number; maxEntries: number; maxBytes: number; evictToRatio: number };
}