import { invoke } from '@tauri-apps/api/core';

export class ApiCallError extends Error {
  code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}

export async function call<T = unknown>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (e: unknown) {
    if (e && typeof e === 'object' && 'code' in e && 'message' in e) {
      const err = e as { code: string; message: string };
      throw new ApiCallError(err.code, err.message);
    }
    throw new Error(typeof e === 'string' ? e : JSON.stringify(e));
  }
}

// ───────────── 类型 ─────────────

export interface ReviewBrief {
  state?: string | null;
  mastery?: number | null;
  dueDay?: string | null;
  stepIndex?: number | null;
  stubborn?: boolean;
  reviewCount?: number | null;
  forgetCount?: number | null;
  consecutiveGood?: number | null;
  lastReviewedAt?: string | null;
  masteredAt?: string | null;
  loopPendingToday?: boolean;
  mutedUntilDay?: string | null;
}

export interface WordItem {
  id: number;
  lemma: string;
  phonetic?: string | null;
  pos?: string | null;
  meaningZh?: string | null;
  meaningSource: string;
  meaningEditedByUser: boolean;
  wordKind?: string | null;
  origin: string;
  note?: string | null;
  levelAtCapture?: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  exampleCount: number;
  review: ReviewBrief;
}

export interface WordExample {
  id: number;
  text: string;
  highlightSurface?: string | null;
  isHidden: boolean;
  isTruncated: boolean;
  seq: number;
  capturedAt: string;
  sourceId?: number | null;
}

export interface SourceBrief {
  id?: number;
  url: string;
  title?: string | null;
  siteDomain?: string;
  firstCapturedAt?: string;
}

export interface WordDetail extends WordItem {
  examples: WordExample[];
  sources: SourceBrief[];
  surfaces: string[];
  meaningAlt?: unknown[];
}

export interface SentenceItem {
  id: number;
  text: string;
  translation?: string | null;
  translationLang?: string | null;
  translationSource?: string | null;
  structure?: {
    spine: string;
    clauses: { type: string; text: string; note: string }[];
    modifiers: { text: string; target: string; note: string }[];
    notes: string[];
    tags: string[];
  } | null;
  structureStatus: string;
  structureModel?: string | null;
  grammarTags: string[];
  prevSentence?: string | null;
  levelAtCapture?: string | null;
  note?: string | null;
  status: string;
  createdAt: string;
  updatedAt: string;
  deletedAt?: string | null;
  review: ReviewBrief;
}

export interface QueueView {
  itemId: number;
  queue: 'review' | 'new' | 'loop' | 'probe' | string;
  kind: 'word' | 'sentence' | string;
  title: string;
}

export interface SessionView {
  id: string;
  kind: string;
  dayKey: string;
  cursor: number;
  total: number;
  completedAt?: string | null;
  items: QueueView[];
  startedAt: string;
}

export interface QuotaPart { done: number; quota: number }
export interface Quota {
  newWords: QuotaPart;
  reviewWords: QuotaPart;
  newSentences: QuotaPart;
  reviewSentences: QuotaPart;
  probeWords: QuotaPart;
  probeSentences: QuotaPart;
  dueReviewWords: number;
  dueReviewSentences: number;
  backlogWords: number;
  backlogSentences: number;
  streakDays: number;
  level: string;
  pausedOverdue: boolean;
}

export interface EffectiveSettings {
  level: string;
  density: string;
  boldMode: string;
  newWordsPerDay: number;
  reviewWordsPerDay: number;
  newSentencesPerDay: number;
  reviewSentencesPerDay: number;
  speed: string;
  masteredProbesPerDay: number;
  order: string;
  annotation: {
    enabled: boolean;
    annotateSentences: boolean;
    markInLibrary: boolean;
    markStubborn: boolean;
    phraseFirst: boolean;
  };
  ai: {
    baseUrl: string;
    model: string;
    useForWords: boolean;
    useForStructure: boolean;
    useForFallbackTranslate: boolean;
    dailyCap: number;
    timeoutMs: number;
    concurrency: number;
    hasKey: boolean;
  };
}

export interface TodaySummary {
  dayKey: string;
  level: string;
  quota: Quota;
  queue: QueueView[];
  probeQueue: QueueView[];
  activeSession: SessionView | null;
  settings: EffectiveSettings;
  snapshotSeq: number;
}

export interface RateResult {
  itemId: number;
  next: Record<string, unknown>;
  loopToday: boolean;
  stubbornChanged: boolean;
  countsForAccuracy: boolean;
  skipped: boolean;
  nextCursor?: number | null;
  sessionCompleted: boolean;
  quota: Quota;
  snapshotSeq: number;
}

export interface StatsOverview {
  dayKey: string;
  quota: Quota;
  totals: { words: number; sentences: number; masteredWords: number; masteredSentences: number; stubbornWords: number; stubbornSentences: number; trashed: number };
  today: { reviewed: number; good: number; hard: number; again: number; accuracy: number };
  heatmap: { day: string; count: number }[];
  trend: { day: string; total: number; good: number; accuracy: number }[];
  masteryDist: number[];
  aiToday: number;
}

export interface AiConfigResp {
  baseUrl: string;
  model: string;
  hasKey: boolean;
  maskedKey?: string | null;
  useForWords: boolean;
  useForStructure: boolean;
  useForFallbackTranslate: boolean;
  dailyCap: number;
  timeoutMs: number;
  concurrency: number;
  status: {
    available: boolean;
    configured: boolean;
    useForWords: boolean;
    useForStructure: boolean;
    useForFallbackTranslate: boolean;
    model?: string | null;
    dailyCap: number;
    dailyUsed: number;
    dailyRemaining: number;
  };
}

export interface DataInfo {
  dataDir: string;
  logDir: string;
  dbPath: string;
  dbSizeBytes: number;
  backupDir: string;
  backupSizeBytes: number;
  dataDirSizeBytes: number;
  wordCount: number;
  sentenceCount: number;
  trashCount: number;
  port: number;
  appVersion: string;
  apiVersion: string;
  packs: { version: string; contentHash: string; source: string };
  limits: Record<string, number>;
}

export interface ClientInfo {
  id: string;
  name: string;
  origin?: string | null;
  extensionVersion?: string | null;
  createdAt: string;
  lastSeenAt?: string | null;
}

export interface PairingStatus {
  clients: ClientInfo[];
  paired: boolean;
  hasPendingCode: boolean;
  pendingCodeExpiresAt?: string | null;
  port: number;
}

export interface PackInfo {
  version: string;
  schemaVersion: number;
  contentHash: string;
  levels: { id: string; name: string; cefr: string; vocabPackId: string; description?: string }[];
  promptVersions: { wordMeaning: string; sentenceStructure: string };
  source: string;
}

export interface TrashItem {
  id: number;
  kind: string;
  title: string;
  deletedAt?: string | null;
  createdAt?: string;
  updatedAt?: string;
}

// ───────────── 命令封装 ─────────────

export const api = {
  today: () => call<TodaySummary>('get_today_summary'),
  buildSession: (kind: 'words' | 'sentences' | 'mixed') => call<SessionView>('build_session', { kind }),
  activeSession: () => call<SessionView | null>('get_active_session'),
  rate: (p: { itemId: number; rating: 'again' | 'hard' | 'good' | 'skip'; queue: string; sessionId?: string | null; elapsedMs?: number | null }) =>
    call<RateResult>('rate_item', p),
  abandonSession: (sessionId: string) => call<{ abandoned: boolean }>('abandon_session', { sessionId }),

  listWords: (p: { search?: string; filter?: string; limit?: number; offset?: number }) =>
    call<{ items: WordItem[]; total: number }>('list_words', p),
  wordDetail: (itemId: number) => call<WordDetail>('get_word_detail', { itemId }),
  addWord: (payload: Record<string, unknown>) => call<Record<string, unknown>>('add_word', { payload }),
  updateWord: (itemId: number, patch: Record<string, unknown>) => call<WordDetail>('update_word', { itemId, patch }),
  deleteWord: (itemId: number) => call<{ deleted: boolean }>('delete_word', { itemId }),

  listSentences: (p: { search?: string; filter?: string; limit?: number; offset?: number }) =>
    call<{ items: SentenceItem[]; total: number }>('list_sentences', p),
  sentence: (itemId: number) => call<SentenceItem & { sources?: SourceBrief[] }>('get_sentence', { itemId }),
  addSentence: (payload: Record<string, unknown>) => call<Record<string, unknown>>('add_sentence', { payload }),
  updateSentence: (itemId: number, patch: Record<string, unknown>) => call<SentenceItem>('update_sentence', { itemId, patch }),
  deleteSentence: (itemId: number) => call<{ deleted: boolean }>('delete_sentence', { itemId }),
  checkSentenceDuplicate: (text: string) => call<{ duplicateItemId: number | null; duplicated: boolean }>('check_sentence_duplicate', { text }),

  settings: () => call<{ effective: EffectiveSettings; raw: Record<string, unknown>; meta: { dataDir: string; logDir: string; port: number; appVersion: string; apiVersion: string } }>('get_settings'),
  setSetting: (key: string, value: unknown) => call<{ effective: EffectiveSettings }>('set_setting', { key, value }),

  aiConfig: () => call<AiConfigResp>('get_ai_config'),
  setAiConfig: (config: Record<string, unknown>) => call<{ saved: boolean }>('set_ai_config', { config }),
  testAi: () => call<{ ok: boolean; latencyMs?: number; model?: string; message: string; errorCode?: string }>('test_ai_connection'),
  aiUsage: () => call<{
    today: { dayKey: string; used: number; cap: number; remaining: number };
    byDay: { dayKey: string; kind: string; model?: string | null; requests: number; tokensEstimate: number }[];
    cacheEntries: number;
  }>('get_ai_usage'),

  dataInfo: () => call<DataInfo>('get_data_info'),
  openDataDir: () => call<{ opened: boolean; path: string }>('open_data_dir'),
  backupNow: () => call<{ backupPath: string }>('backup_now'),
  clearAllData: (confirm: string) => call<{ cleared: boolean }>('clear_all_data', { confirm }),

  listClients: () => call<PairingStatus>('list_clients'),
  revokeClient: (clientId: string) => call<{ revoked: boolean }>('revoke_client', { clientId }),
  generatePairCode: () => call<{ code: string; expiresAt: string; ttlSec: number }>('generate_pair_code'),
  pairingStatus: () => call<PairingStatus>('get_pairing_status'),

  stats: () => call<StatsOverview>('get_stats'),
  packInfo: () => call<PackInfo>('get_pack_info'),
  listTrash: () => call<{ items: TrashItem[] }>('list_trash'),
  restoreItem: (itemId: number) => call<{ restored: boolean }>('restore_item', { itemId }),
  purgeItem: (itemId: number) => call<{ purged: boolean }>('purge_item', { itemId }),
  purgeTrash: () => call<{ removed: number }>('maintenance_purge_trash'),
  listCleanup: () => call<{ removed: number }>('list_cleanup'),
};