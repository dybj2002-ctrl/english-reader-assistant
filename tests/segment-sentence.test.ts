import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotateArticle, type EngineContext } from '../extension/src/engine/annotate';
import { sentenceContaining } from '../extension/src/engine/segment';
import type { LevelDef, PackBundle } from '../extension/src/pack/packs';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const bundle = JSON.parse(fs.readFileSync(path.resolve(dirname, '../data-packs/dist/pack-bundle.json'), 'utf8')) as PackBundle;
const level = bundle.levels.levels.find((l) => l.id === 'L2') as LevelDef;

function makeCtx(opts: { known?: string[]; inLib?: EngineContext['inLib']; muted?: string[] } = {}): EngineContext {
  return {
    bundle,
    level,
    density: 'standard',
    known: new Set(opts.known ?? []),
    muted: new Set((opts.muted ?? []).map((m) => m.toLowerCase())),
    phrases: {},
    morph: {},
    inLib: opts.inLib ?? {},
    today: '2026-12-18',
  };
}

describe('sentenceContaining（例句只展示单词所在句子）', () => {
  const para = 'We are co-leading the Series A in Tacit, a frontier data lab at the intersection of AI and the life sciences. Tacit enlists practicing scientists to build models. That is the whole point.';

  it('返回包含目标词的完整句子，不带前后句', () => {
    const r = sentenceContaining(para, 'intersection');
    expect(r).not.toBeNull();
    expect(r!.text).toContain('intersection of AI and the life sciences');
    expect(r!.text).not.toContain('enlists');
    expect(r!.text.startsWith('We are co-leading')).toBe(true);
    expect(r!.isTruncated).toBe(false);
  });

  it('大小写不敏感匹配', () => {
    const r = sentenceContaining(para, 'tacit');
    expect(r).not.toBeNull();
    expect(r!.text).toContain('Tacit');
  });

  it('找不到时回退为截断段落', () => {
    const r = sentenceContaining('No such word here. Another sentence.', 'zzzzz');
    expect(r).not.toBeNull();
    expect(r!.text).toContain('No such word here.');
  });

  it('null 段落安全', () => {
    expect(sentenceContaining('', 'word')).toBeNull();
  });
});

describe('mutedLemmas（不再标注）', () => {
  const text = 'The intersection of AI and biology matters. Scientists build models every day.';

  it('muted 的已入库词不再出现 lib/stubborn 标注', () => {
    const inLib = { intersection: { stubborn: false, mastery: 1 } };
    const on = annotateArticle([text], makeCtx({ inLib }));
    expect(on.paragraphs[0].annotations.some((a) => a.lemma === 'intersection')).toBe(true);
    const off = annotateArticle([text], makeCtx({ inLib, muted: ['intersection'] }));
    expect(off.paragraphs[0].annotations.some((a) => a.lemma === 'intersection')).toBe(false);
  });

  it('muted 的生词不再出现 new 标注', () => {
    const known = ['the', 'of', 'and', 'matters', 'scientists', 'build', 'models', 'every', 'day', 'ai'];
    const off = annotateArticle([text], makeCtx({ known, muted: ['biology'] }));
    expect(off.paragraphs[0].annotations.some((a) => a.lemma === 'biology')).toBe(false);
  });
});
