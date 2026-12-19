import type { BoldMode, Density, LevelId } from './constants';

export type ItemKind = 'word' | 'sentence';
export type WordKind = 'word' | 'phrase';
export type ReviewStatus = 'new' | 'learning' | 'review' | 'mastered' | 'suspended';
export type Rating = 'again' | 'hard' | 'good' | 'skip';
export type QueueKind = 'review' | 'new' | 'loop' | 'probe';
export type MeaningSource = 'none' | 'data_pack' | 'ai' | 'online' | 'manual';
export type StructureStatus = 'none' | 'pending' | 'done' | 'failed' | 'degraded';

export interface ReviewState {
  itemId: number;
  state: ReviewStatus;
  stepIndex: number;
  dueDay: string | null;
  masteredAt: string | null;
  probeIndex: number;
  lastReviewedAt: string | null;
  reviewCount: number;
  goodCount: number;
  hardCount: number;
  forgetCount: number;
  consecutiveGood: number;
  consecutiveForget: number;
  mastery: number;
  stubborn: boolean;
  stubbornSince: string | null;
  stubbornClearedAt: string | null;
  mutedUntilDay: string | null;
  loopDay: string | null;
  loopCount: number;
  loopPendingToday?: boolean;
}

export interface SourceRef {
  id: number;
  url: string;
  title: string | null;
  siteDomain: string;
  siteKey?: string | null;
}

export interface Example {
  id: number;
  wordItemId: number;
  sentenceText: string;
  normHash: string;
  highlightSurface: string | null;
  highlightStart: number | null;
  highlightLen: number | null;
  isTruncated: boolean;
  isHidden: boolean;
  seq: number;
  source: SourceRef | null;
  capturedAt: string;
  createdAt: string;
}

export interface WordEntry {
  itemId: number;
  lemma: string;
  lemmaLower: string;
  kind: WordKind;
  lang: string;
  phonetic: string | null;
  pos: string | null;
  meaningPrimary: string | null;
  meaningAlt: string[];
  meaningSource: MeaningSource;
  meaningEditedByUser: boolean;
  surfaces: string[];
  levelAtCapture: string | null;
  origin: 'web' | 'manual' | 'import';
  note: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  examples: Example[];
  visibleExampleCount?: number;
  review: ReviewState;
}

export interface Clause {
  type: string;
  text: string;
  note: string;
}

export interface Modifier {
  text: string;
  target: string;
  note: string;
}

export interface Structure {
  spine: string;
  clauses: Clause[];
  modifiers: Modifier[];
  notes: string[];
  tags: string[];
}

export interface SentenceEntry {
  itemId: number;
  text: string;
  normHash: string;
  translation: string | null;
  translationLang: string | null;
  translationSource: string | null;
  structure: Structure | null;
  structureStatus: StructureStatus;
  structurePromptVersion: string | null;
  structureModel: string | null;
  grammarTags: string[];
  prevSentence: string | null;
  levelAtCapture: string | null;
  source: SourceRef | null;
  capturedAt: string;
  note: string | null;
  createdAt: string;
  updatedAt: string;
  deletedAt: string | null;
  review: ReviewState;
}

export interface WordIndexEntry {
  lemma: string;
  kind: WordKind;
  stubborn: boolean;
  mastery: number;
  exampleCount: number;
  meaning: string | null;
  meaningSource: MeaningSource;
  phonetic?: string | null;
  pos?: string | null;
  status: 'in_library';
  mutedUntilDay?: string | null;
}

export interface ReadingSnapshot {
  seq: number;
  reading: {
    level: LevelId;
    density: Density;
    boldMode: BoldMode;
    flags: {
      annotate: boolean;
      annotateSentences: boolean;
      markInLibrary: boolean;
      markStubborn: boolean;
      phraseFirst: boolean;
    };
    levelPackVersion: string;
  };
  vocab: { packVersion: string };
  words: WordIndexEntry[];
  deleted: Array<{ lemma: string; kind: WordKind }>;
  truncated: boolean;
}

export interface QuotaSnapshot {
  newWords: { done: number; quota: number };
  reviewWords: { done: number; quota: number };
  newSentences: { done: number; quota: number };
  reviewSentences: { done: number; quota: number };
  probeWords: { done: number; quota: number };
  probeSentences: { done: number; quota: number };
  dueReviewWords: number;
  dueReviewSentences: number;
  backlogWords: number;
  backlogSentences: number;
  streakDays: number;
  level: LevelId;
  pausedOverdue?: boolean;
}

export interface QueueItem {
  itemId: number;
  queue: QueueKind;
  kind: 'word' | 'sentence';
  title: string;
}

export interface SessionInfo {
  id: string;
  kind: 'words' | 'sentences' | 'mixed';
  dayKey: string;
  cursor: number;
  total: number;
  completedAt: string | null;
  items: QueueItem[];
}

export interface TodaySummary {
  dayKey: string;
  level: LevelId;
  quota: QuotaSnapshot;
  /** 复习队列中的卡片（词 + 句按分区顺序；不含 probe） */
  queue: QueueItem[];
  probeQueue: QueueItem[];
  activeSession: SessionInfo | null;
  settings: EffectiveSettings;
}

export interface EffectiveSettings {
  level: LevelId;
  density: Density;
  boldMode: BoldMode;
  newWordsPerDay: number;
  reviewWordsPerDay: number;
  newSentencesPerDay: number;
  reviewSentencesPerDay: number;
  speed: 'faster' | 'normal' | 'slower';
  masteredProbesPerDay: number;
  stubbornRules: StubbornRules;
}

export interface StubbornRules {
  totalForgetGte: number;
  consecutiveForgetGte: number;
  masteryLte: number;
  masteryReviewCountGte: number;
  clearConsecutiveGoodGte: number;
  clearMasteryGte: number;
  muteDays: number;
}

export interface ReviewRules {
  steps: number[];
  speedFactor: { faster: number; normal: number; slower: number };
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

export interface RateResult {
  next: ReviewState;
  loopToday: boolean;
  stubbornChanged: boolean;
  countsForAccuracy: boolean;
}

export interface AiStatusData {
  status: 'done' | 'degraded' | 'failed';
  errorCode?: string;
  retryable?: boolean;
  message?: string;
}