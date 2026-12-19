/* eslint-disable */
/**
 * 本文件由 scripts/gen-ts-types.mjs 从 data-packs/schema/*.schema.json 生成。
 * 请勿手改；修改契约请改 schema 后执行 pnpm gen:types。
 */

// ── levels.schema.json ──
export interface LevelsPack {
  packVersion: string;
  schemaVersion: 1;
  /**
   * @minItems 6
   * @maxItems 6
   */
  levels: [
    {
      id: 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
      name: string;
      cefr: string;
      vocabPackId: string;
      recommendedSources?: string[];
      annotation: {
        /**
         * @minItems 2
         * @maxItems 2
         */
        wordsPerParagraph: [number, number];
        /**
         * @minItems 2
         * @maxItems 2
         */
        sentencesPerArticle: [number, number];
        densityScale: {
          light: 0.6;
          standard: 1;
          strong: 1.4;
        };
        maxSameWordPerPage?: number;
        maxInLibraryPerParagraph?: number;
        shortArticleWords?: number;
        shortArticleLimit?: number;
      };
      meaning: {
        granularity: 'short_zh' | 'short_zh_ipa' | 'short_zh_ipa_pos' | 'zh_en_pos' | 'en_first';
        maxZhChars: number;
      };
    },
    {
      id: 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
      name: string;
      cefr: string;
      vocabPackId: string;
      recommendedSources?: string[];
      annotation: {
        /**
         * @minItems 2
         * @maxItems 2
         */
        wordsPerParagraph: [number, number];
        /**
         * @minItems 2
         * @maxItems 2
         */
        sentencesPerArticle: [number, number];
        densityScale: {
          light: 0.6;
          standard: 1;
          strong: 1.4;
        };
        maxSameWordPerPage?: number;
        maxInLibraryPerParagraph?: number;
        shortArticleWords?: number;
        shortArticleLimit?: number;
      };
      meaning: {
        granularity: 'short_zh' | 'short_zh_ipa' | 'short_zh_ipa_pos' | 'zh_en_pos' | 'en_first';
        maxZhChars: number;
      };
    },
    {
      id: 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
      name: string;
      cefr: string;
      vocabPackId: string;
      recommendedSources?: string[];
      annotation: {
        /**
         * @minItems 2
         * @maxItems 2
         */
        wordsPerParagraph: [number, number];
        /**
         * @minItems 2
         * @maxItems 2
         */
        sentencesPerArticle: [number, number];
        densityScale: {
          light: 0.6;
          standard: 1;
          strong: 1.4;
        };
        maxSameWordPerPage?: number;
        maxInLibraryPerParagraph?: number;
        shortArticleWords?: number;
        shortArticleLimit?: number;
      };
      meaning: {
        granularity: 'short_zh' | 'short_zh_ipa' | 'short_zh_ipa_pos' | 'zh_en_pos' | 'en_first';
        maxZhChars: number;
      };
    },
    {
      id: 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
      name: string;
      cefr: string;
      vocabPackId: string;
      recommendedSources?: string[];
      annotation: {
        /**
         * @minItems 2
         * @maxItems 2
         */
        wordsPerParagraph: [number, number];
        /**
         * @minItems 2
         * @maxItems 2
         */
        sentencesPerArticle: [number, number];
        densityScale: {
          light: 0.6;
          standard: 1;
          strong: 1.4;
        };
        maxSameWordPerPage?: number;
        maxInLibraryPerParagraph?: number;
        shortArticleWords?: number;
        shortArticleLimit?: number;
      };
      meaning: {
        granularity: 'short_zh' | 'short_zh_ipa' | 'short_zh_ipa_pos' | 'zh_en_pos' | 'en_first';
        maxZhChars: number;
      };
    },
    {
      id: 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
      name: string;
      cefr: string;
      vocabPackId: string;
      recommendedSources?: string[];
      annotation: {
        /**
         * @minItems 2
         * @maxItems 2
         */
        wordsPerParagraph: [number, number];
        /**
         * @minItems 2
         * @maxItems 2
         */
        sentencesPerArticle: [number, number];
        densityScale: {
          light: 0.6;
          standard: 1;
          strong: 1.4;
        };
        maxSameWordPerPage?: number;
        maxInLibraryPerParagraph?: number;
        shortArticleWords?: number;
        shortArticleLimit?: number;
      };
      meaning: {
        granularity: 'short_zh' | 'short_zh_ipa' | 'short_zh_ipa_pos' | 'zh_en_pos' | 'en_first';
        maxZhChars: number;
      };
    },
    {
      id: 'L0' | 'L1' | 'L2' | 'L3' | 'L4' | 'L5';
      name: string;
      cefr: string;
      vocabPackId: string;
      recommendedSources?: string[];
      annotation: {
        /**
         * @minItems 2
         * @maxItems 2
         */
        wordsPerParagraph: [number, number];
        /**
         * @minItems 2
         * @maxItems 2
         */
        sentencesPerArticle: [number, number];
        densityScale: {
          light: 0.6;
          standard: 1;
          strong: 1.4;
        };
        maxSameWordPerPage?: number;
        maxInLibraryPerParagraph?: number;
        shortArticleWords?: number;
        shortArticleLimit?: number;
      };
      meaning: {
        granularity: 'short_zh' | 'short_zh_ipa' | 'short_zh_ipa_pos' | 'zh_en_pos' | 'en_first';
        maxZhChars: number;
      };
    }
  ];
}

// ── lexicon-pack.schema.json ──
export interface LexiconPack {
  meta: {
    packVersion: string;
    shard: string;
    count: number;
    todoSource?: boolean;
    /**
     * @minItems 1
     */
    sources: [
      {
        name: string;
        license: string;
        url: string;
      },
      ...{
        name: string;
        license: string;
        url: string;
      }[]
    ];
  };
  entries: {
    [k: string]: {
      ipa?: string;
      pos?: string;
      meaningZh: string;
      source?: string;
    };
  };
}

// ── prompts.schema.json ──
export interface PromptsPack {
  wordMeaning: {
    promptVersion: string;
    content: string;
    params: {};
    responseSchema?: ErAiWordMeaningResponse;
  };
  sentenceStructure: {
    promptVersion: string;
    content: string;
    params: {};
    responseSchema?: ErAiSentenceStructureResponse;
  };
}
export interface ErAiWordMeaningResponse {
  /**
   * @minItems 0
   * @maxItems 50
   */
  items: {
    lemma: string;
    ipa?: string;
    pos?: string;
    meaningZh: string;
    confidence?: number;
  }[];
}
export interface ErAiSentenceStructureResponse {
  spine: string;
  /**
   * @maxItems 8
   */
  clauses:
    | []
    | [{}]
    | [{}, {}]
    | [{}, {}, {}]
    | [{}, {}, {}, {}]
    | [{}, {}, {}, {}, {}]
    | [{}, {}, {}, {}, {}, {}]
    | [{}, {}, {}, {}, {}, {}, {}]
    | [{}, {}, {}, {}, {}, {}, {}, {}];
  modifiers: {}[];
  /**
   * @maxItems 3
   */
  notes: [] | [string] | [string, string] | [string, string, string];
  tags: string[];
}

// ── rules.schema.json ──
export interface RulesPack {
  /**
   * @minItems 3
   */
  steps: [number, number, number, ...number[]];
  speedFactor?: {};
  hardFactor?: number;
  againRevert?: 'toFirst' | 'halved';
  maxLoopsPerDay?: number;
  mastery: {};
  masteredMinConsecutiveGood?: number;
  masteredProbeDays: number[];
  masteredProbeMinDays?: number;
  masteredProbesPerDay?: number;
  quotas: {};
}

// ── translation-channels.schema.json ──
export interface TranslationChannelsPack {
  /**
   * @minItems 1
   */
  channels: [
    {
      id: string;
      displayName: string;
      type: 'google-gtx' | 'ms-edge-free';
      endpoint: string;
      authEndpoint?: string;
      method: 'GET' | 'POST';
      enabled?: boolean;
      priority?: number;
      tokenTtlMs?: number;
      maxCharsPerRequest: number;
      maxItemsPerRequest: number;
      timeoutMs: number;
      notes?: string;
    },
    ...{
      id: string;
      displayName: string;
      type: 'google-gtx' | 'ms-edge-free';
      endpoint: string;
      authEndpoint?: string;
      method: 'GET' | 'POST';
      enabled?: boolean;
      priority?: number;
      tokenTtlMs?: number;
      maxCharsPerRequest: number;
      maxItemsPerRequest: number;
      timeoutMs: number;
      notes?: string;
    }[]
  ];
  defaultOrder: string[];
  retry: {};
  breaker: {};
  rate?: {};
  batch: {};
  cache: {};
}

// ── vocab-pack.schema.json ──
export interface VocabPack {
  meta: {
    packVersion: string;
    level?: string;
    count: number;
    todoSource?: boolean;
    /**
     * @minItems 1
     */
    sources: [
      {
        name: string;
        license: string;
        url: string;
      },
      ...{
        name: string;
        license: string;
        url: string;
      }[]
    ];
  };
  entries: {};
}
