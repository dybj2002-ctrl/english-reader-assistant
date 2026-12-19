export interface Token {
  text: string;
  lower: string;
  lemma: string;
  start: number;
  end: number;
  index: number;
  hasDigit: boolean;
  allCaps: boolean;
  capitalized: boolean;
  sentenceStart: boolean;
  sentenceIndex: number;
}

export interface SentenceSpan {
  text: string;
  start: number;
  end: number;
  index: number;
  tokens: Token[];
}

export type Channel = 'new' | 'lib' | 'stubborn';

export interface AnnotationItem {
  paraIndex: number;
  start: number;
  end: number;
  surface: string;
  lemma: string;
  kind: 'word' | 'phrase';
  channel: Channel;
  score: number;
  tokenStart: number;
  tokenEnd: number;
}

export interface SentenceItem {
  paraIndex: number;
  start: number;
  end: number;
  text: string;
  score: number;
  features: string[];
}

export interface ParagraphAnnotations {
  paraIndex: number;
  text: string;
  annotations: AnnotationItem[];
}

export interface ArticleAnnotations {
  paragraphs: ParagraphAnnotations[];
  sentences: SentenceItem[];
  stats: { wordCount: number; paragraphCount: number; newCount: number; inLibCount: number; stubbornCount: number; sentenceCount: number };
}