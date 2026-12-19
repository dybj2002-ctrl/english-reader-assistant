import type { ReviewState, Structure, WordKind } from './types.js';
import type { Density, BoldMode } from './constants.js';

export interface ApiOk<T> {
  ok: true;
  data: T;
}

export interface ApiErr {
  ok: false;
  error: { code: string; message: string; details?: Array<Record<string, unknown>> };
}

export type ApiResponse<T> = ApiOk<T> | ApiErr;

export interface HealthData {
  apiVersion: string;
  appVersion: string;
  minExtensionVersion: string;
  paired: boolean;
  serverTime: string;
}

export interface PairClaimRequest {
  code: string;
  clientName: string;
  clientVersion: string;
}

export interface PairClaimData {
  token: string;
  clientId: string;
  apiVersion: string;
  appVersion: string;
}

export interface WordAddPayload {
  lemma: string;
  surface?: string;
  kind?: WordKind;
  level?: string;
  concept?: {
    phonetic?: string | null;
    pos?: string | null;
    meaningZh?: string | null;
    meaningSource?: string;
  } | null;
  example?: {
    sentenceText: string;
    highlightSurface?: string | null;
    highlightStart?: number | null;
    highlightLen?: number | null;
    isTruncated?: boolean;
    prevSentence?: string | null;
  } | null;
  source?: SourcePayload | null;
}

export interface SourcePayload {
  url: string;
  title?: string | null;
  siteDomain?: string | null;
  siteKey?: string | null;
}

export interface ExampleAppendPayload {
  lemma: string;
  kind?: WordKind;
  example: {
    sentenceText: string;
    highlightSurface?: string | null;
    highlightStart?: number | null;
    highlightLen?: number | null;
    isTruncated?: boolean;
  };
  source?: SourcePayload | null;
  concept?: WordAddPayload['concept'];
}

export interface SentenceAddPayload {
  text: string;
  translation?: string | null;
  translationSource?: string | null;
  translationLang?: string | null;
  prevSentence?: string | null;
  level?: string | null;
  structure?: Structure | null;
  structureStatus?: string | null;
  structurePromptVersion?: string | null;
  structureModel?: string | null;
  grammarTags?: string[] | null;
  source?: SourcePayload | null;
}

export interface UndoPayload {
  targetMutationId: string;
}

export interface SettingSetPayload {
  key: string;
  value: unknown;
}

export type MutationOp = 'word.add' | 'example.append' | 'sentence.add' | 'undo' | 'setting.set';

export interface MutationEnvelope {
  mutationId: string;
  op: MutationOp;
  capturedAt: string;
  payload: unknown;
}

export interface MutationsRequest {
  clientId: string;
  mutations: MutationEnvelope[];
}

export interface MutationResultData {
  itemId?: number;
  wasCreated?: boolean;
  exampleAdded?: boolean;
  deduped?: boolean;
  exampleCount?: number;
  visibleExampleCount?: number;
  meaningApplied?: boolean;
  overflow?: boolean;
  structureStatus?: string;
  key?: string;
  [k: string]: unknown;
}

export interface MutationResultItem {
  mutationId: string;
  ok: boolean;
  code: string;
  data?: MutationResultData;
  message?: string;
}

export interface MutationsData {
  results: MutationResultItem[];
}

export interface SnapshotWord {
  lemma: string;
  kind: WordKind;
  stubborn: boolean;
  mastery: number;
  exampleCount: number;
  meaning: string | null;
  meaningSource: string;
  status: 'in_library';
  phonetic?: string | null;
  pos?: string | null;
}

export interface SnapshotData {
  seq: number;
  reading: {
    level: string;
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
  words: SnapshotWord[];
  deleted: Array<{ lemma: string; kind: WordKind }>;
  truncated: boolean;
}

export interface AiWordMeaningItem {
  lemma: string;
  ipa?: string;
  pos?: string;
  meaningZh: string;
  confidence?: number;
}

export interface AiWordMeaningsRequest {
  level: string;
  items: Array<{ lemma: string; kind?: WordKind; pos?: string | null; context?: string | null }>;
}

export interface AiWordMeaningsData {
  status: 'done' | 'degraded' | 'failed';
  errorCode?: string;
  retryable?: boolean;
  message?: string;
  items: AiWordMeaningItem[];
  cached?: number;
  usedRequests?: number;
  dailyRemaining?: number;
}

export interface AiSentenceStructureRequest {
  level: string;
  text: string;
  translation?: string | null;
}

export interface AiSentenceStructureData {
  status: 'done' | 'degraded' | 'failed';
  errorCode?: string;
  retryable?: boolean;
  message?: string;
  structure: Structure | null;
  rawText?: string | null;
  cached?: boolean;
  model?: string;
  promptVersion?: string;
}

export interface AiStatusResponseData {
  available: boolean;
  configured: boolean;
  useForWords: boolean;
  useForStructure: boolean;
  useForFallbackTranslate: boolean;
  model: string | null;
  dailyCap: number;
  dailyUsed: number;
  dailyRemaining: number;
}

export interface AiTranslateRequest {
  targetLang?: string;
  texts: string[];
}

export interface AiTranslateData {
  status: 'done' | 'degraded' | 'failed';
  errorCode?: string;
  retryable?: boolean;
  message?: string;
  translations?: string[];
  dailyRemaining?: number;
}

export interface SchedulerStateInput extends Partial<ReviewState> {
  state: ReviewState['state'];
  stepIndex: number;
  dueDay: string | null;
}