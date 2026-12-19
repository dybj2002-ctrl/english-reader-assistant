export const PROTOCOL_VERSION = 1 as const;
export const API_VERSION = '1.0';
export const API_MAJOR = 1;
export const APP_VERSION = '0.1.0';
export const MIN_EXTENSION_VERSION = '0.1.0';
export const EXTENSION_VERSION = '0.1.0';

export const API_HOST = '127.0.0.1';
export const API_PORT_START = 47100;
export const API_PORT_END = 47109;
export const API_PORT_FILE = 'api-port.txt';

export const HEADER_CLIENT = 'x-er-client';
export const HEADER_AUTH = 'authorization';

export const API_PATHS = {
  health: '/v1/health',
  pairClaim: '/v1/pair/claim',
  pairRevoke: '/v1/pair/revoke',
  snapshot: '/v1/snapshot',
  mutations: '/v1/mutations',
  aiWordMeanings: '/v1/ai/word-meanings',
  aiSentenceStructure: '/v1/ai/sentence-structure',
  aiStatus: '/v1/ai/status',
  aiTranslate: '/v1/ai/translate',
} as const;

export const OUTBOX_CAP = 2000;
export const OUTBOX_SCHEMA_VERSION = 1;
export const EXAMPLES_PER_WORD = 20;
export const AI_WORDS_PER_REQUEST = 20;
export const AI_DAILY_REQUESTS_DEFAULT = 300;

export const SETTING_KEYS = {
  levelCurrent: 'level.current',
  levelChangedAt: 'level.changedAt',
  annotationEnabled: 'annotation.enabled',
  annotationSentences: 'annotation.annotateSentences',
  annotationMarkInLibrary: 'annotation.markInLibrary',
  annotationMarkStubborn: 'annotation.markStubborn',
  annotationPhraseFirst: 'annotation.phraseFirst',
  annotationDensity: 'annotation.density',
  annotationBoldMode: 'annotation.boldMode',
  reviewNewWords: 'review.newWordsPerDay',
  reviewWords: 'review.reviewWordsPerDay',
  reviewNewSentences: 'review.newSentencesPerDay',
  reviewSentences: 'review.reviewSentencesPerDay',
  reviewSpeed: 'review.speed',
  reviewOrder: 'review.order',
  translationDisplayMode: 'translation.displayMode',
  translationProviderOrder: 'translation.providerOrder',
  translationCacheTtlDays: 'translation.cacheTtlDays',
  aiBaseUrl: 'ai.baseUrl',
  aiModel: 'ai.model',
  aiHasKey: 'ai.hasKey',
  aiKeyMasked: 'ai.keyMasked',
  aiUseForWords: 'ai.useForWords',
  aiUseForStructure: 'ai.useForStructure',
  aiUseForFallbackTranslate: 'ai.useForFallbackTranslate',
  aiDailyCap: 'ai.dailyCap',
  aiTimeoutMs: 'ai.timeoutMs',
  aiConcurrency: 'ai.concurrency',
  dataDir: 'data.dir',
  dataTrashRetentionDays: 'data.trashRetentionDays',
  connPinnedPort: 'conn.pinnedPort',
} as const;

/** 扩展可经 setting.set 回写的白名单键（架构 §5.3） */
export const MUTATION_SETTING_WHITELIST = [
  'level.current',
  'annotation.density',
  'annotation.boldMode',
] as const;

export type Density = 'light' | 'standard' | 'strong';
export type BoldMode = 'visual' | 'weight';
export type LevelId = 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  'level.current': 'L2',
  'annotation.enabled': true,
  'annotation.annotateSentences': true,
  'annotation.markInLibrary': true,
  'annotation.markStubborn': true,
  'annotation.phraseFirst': true,
  'annotation.density': 'standard',
  'annotation.boldMode': 'visual',
  'review.newWordsPerDay': 15,
  'review.reviewWordsPerDay': 80,
  'review.newSentencesPerDay': 3,
  'review.reviewSentencesPerDay': 10,
  'review.speed': 'normal',
  'review.order': 'partition',
  'translation.displayMode': 'bilingual',
  'translation.providerOrder': ['google-gtx', 'ms-edge-free'],
  'translation.cacheTtlDays': 30,
  'ai.baseUrl': '',
  'ai.model': '',
  'ai.hasKey': false,
  'ai.keyMasked': '',
  'ai.useForWords': true,
  'ai.useForStructure': true,
  'ai.useForFallbackTranslate': false,
  'ai.dailyCap': 300,
  'ai.timeoutMs': 20000,
  'ai.concurrency': 2,
  'data.trashRetentionDays': 30,
};

/** 出网清单（与架构 §13.1 同源，由隐私页渲染） */
export interface OutboundEntry {
  id: number;
  actor: 'extension' | 'desktop' | 'none';
  target: string;
  when: string;
  content: string;
  hasIdentityOrStudyData: boolean;
}

export const OUTBOUND_LIST: OutboundEntry[] = [
  { id: 1, actor: 'extension', target: 'translate.googleapis.com', when: '用户触发段落/全文/选中翻译或点击难句标记取译文', content: '仅待译文本片段（段落级，≤批上限）', hasIdentityOrStudyData: false },
  { id: 2, actor: 'extension', target: 'edge.microsoft.com → api-edge.cognitive.microsofttranslator.com', when: '同上，作为备用翻译通道', content: '待译文本片段 + 短时翻译 token', hasIdentityOrStudyData: false },
  { id: 3, actor: 'desktop', target: '用户配置的 AI Base URL（DeepSeek / 通义 / OpenAI / 自定义）', when: '词义批量补全 / 难句拆解 / 可选兜底翻译', content: '待释义的词 + 截断上下文句 / 待拆解句 + 译文', hasIdentityOrStudyData: false },
  { id: 4, actor: 'desktop', target: '无', when: '—', content: '无遥测、无版本检查、无崩溃上报、无统计上报', hasIdentityOrStudyData: false },
  { id: 5, actor: 'extension', target: '无', when: '—', content: '无更新检查、无分析 SDK', hasIdentityOrStudyData: false },
];