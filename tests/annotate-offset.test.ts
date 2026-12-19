import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { annotateArticle, type EngineContext } from '../extension/src/engine/annotate';
import { buildTextPieces, planWraps, type RawPiece } from '../extension/src/content/dom/text-map';
import type { LevelDef, PackBundle } from '../extension/src/pack/packs';

const dirname = path.dirname(fileURLToPath(import.meta.url));
const bundle = JSON.parse(fs.readFileSync(path.resolve(dirname, '../data-packs/dist/pack-bundle.json'), 'utf8')) as PackBundle;
const level = bundle.levels.levels.find((l) => l.id === 'L2') as LevelDef;

function makeContext(density: 'light' | 'standard' | 'strong', known: string[] = []): EngineContext {
  return {
    bundle,
    level,
    density,
    known: new Set(known),
    muted: new Set<string>(),
    phrases: {},
    morph: {},
    inLib: {},
    today: '2026-12-17',
  };
}

/** 模拟真实 DOM 抽取：collectTextFlow（跳过 A/CODE/BUTTON 等内部文本）→ 可标注文本 */
function composePara(rawPieces: RawPiece[]): string {
  return buildTextPieces(rawPieces).text;
}

describe('annotation offsets stay consistent with the annotatable text flow (T02)', () => {
  const raw: RawPiece[] = [
    { text: 'The ' },
    { text: 'on of ai and', skippable: true, tag: 'A' }, // 链接文本被统一文本流跳过
    { text: ' intersection of ideas. ' },
    { text: 'Code', skippable: true, tag: 'CODE' },
    { text: 'Another intersection appears here. ' },
    { text: 'Click me', skippable: true, tag: 'BUTTON' },
    { text: 'A third intersection ends the passage.' },
  ];
  const text = composePara(raw);

  it('engine input text excludes link/code/button text', () => {
    expect(text).not.toContain('on of ai and');
    expect(text).not.toContain('Code');
    expect(text).not.toContain('Click me');
    expect(text).toContain('intersection');
  });

  it('every annotation satisfies surface === text.slice(start, end)', () => {
    const result = annotateArticle([text], makeContext('strong'));
    for (const pa of result.paragraphs) {
      for (const a of pa.annotations) {
        expect(text.slice(a.start, a.end)).toBe(a.surface);
      }
    }
    expect(result.paragraphs[0].annotations.length).toBeGreaterThan(0);
  });

  it('repeated occurrences of the same lemma yield distinct, exact offsets', () => {
    const result = annotateArticle([text], makeContext('strong'));
    const inter = result.paragraphs[0].annotations.filter((a) => a.lemma === 'intersection');
    if (inter.length >= 2) {
      const starts = new Set(inter.map((a) => a.start));
      expect(starts.size).toBe(inter.length);
      for (const a of inter) expect(text.slice(a.start, a.end)).toBe(a.surface);
    }
  });

  it('wrap plan of each annotation range only touches annotatable pieces', () => {
    const { pieces } = buildTextPieces(raw);
    const result = annotateArticle([text], makeContext('strong'));
    for (const a of result.paragraphs[0].annotations) {
      for (const step of planWraps(pieces, a.start, a.end)) {
        expect(pieces[step.pieceIndex].skippable).toBe(false);
        expect(text.slice(a.start, a.end)).toBe(a.surface);
      }
    }
  });

  it('annotation is deterministic across runs (identity fix does not alter golden behavior)', () => {
    const a = annotateArticle([text], makeContext('standard'));
    const b = annotateArticle([text], makeContext('standard'));
    expect(JSON.stringify(a.paragraphs[0].annotations.map((x) => [x.lemma, x.start, x.end, x.surface])))
      .toBe(JSON.stringify(b.paragraphs[0].annotations.map((x) => [x.lemma, x.start, x.end, x.surface])));
  });
});
