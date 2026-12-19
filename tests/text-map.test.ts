import { describe, expect, it } from 'vitest';
import { buildTextPieces, normalizeFlowText, planWraps, type RawPiece } from '../extension/src/content/dom/text-map';

/** 模拟含 <a> 链接的段落文本流（链接内文本 skippable） */
function linkPara(): RawPiece[] {
  return [
    { text: 'The ' },
    { text: 'on of ai and', skippable: true, tag: 'A' }, // 链接文本：不计偏移、不被包裹
    { text: ' intersection of ideas. ' },
  ];
}

describe('buildTextPieces', () => {
  it('excludes skippable pieces and keeps 1:1 offsets for the flow', () => {
    const { text, pieces } = buildTextPieces(linkPara());
    expect(text).toBe('The  intersection of ideas. ');
    expect(pieces.length).toBe(3);
    expect(pieces[0]).toMatchObject({ skippable: false, start: 0, end: 4 });
    expect(pieces[1]).toMatchObject({ skippable: true, start: 4, end: 4 });
    expect(pieces[2]).toMatchObject({ skippable: false, start: 4, end: 28 });
  });

  it('normalizes NBSP to space without changing length', () => {
    const norm = normalizeFlowText('a\u00a0b');
    expect(norm).toBe('a b');
    expect(norm.length).toBe(3);
    const { text } = buildTextPieces([{ text: 'a\u00a0b' }, { text: 'cd' }]);
    expect(text).toBe('a bcd');
  });

  it('keeps empty text pieces aligned', () => {
    const { text, pieces } = buildTextPieces([{ text: 'ab' }, { text: '', skippable: true }, { text: 'cd' }]);
    expect(text).toBe('abcd');
    expect(pieces[2]).toMatchObject({ start: 2, end: 4 });
  });
});

describe('planWraps', () => {
  it('maps a range inside one annotatable piece to local offsets', () => {
    const { pieces } = buildTextPieces(linkPara());
    // 'intersection' 位于合成文本 [5,17)
    const plan = planWraps(pieces, 5, 17);
    expect(plan.length).toBe(1);
    expect(plan[0]).toEqual({ pieceIndex: 2, localStart: 1, localEnd: 13 });
  });

  it('never returns steps inside skippable pieces (link text)', () => {
    const { pieces } = buildTextPieces(linkPara());
    // 覆盖链接区间的范围：[3,8) 只应命中 piece0 尾部与 piece2 头部
    const plan = planWraps(pieces, 3, 8);
    for (const step of plan) {
      expect(pieces[step.pieceIndex].skippable).toBe(false);
    }
    expect(plan.length).toBe(2);
    expect(plan[0]).toEqual({ pieceIndex: 0, localStart: 3, localEnd: 4 });
    expect(plan[1]).toEqual({ pieceIndex: 2, localStart: 0, localEnd: 4 });
  });

  it('returns empty plan for out-of-range ranges', () => {
    const { pieces } = buildTextPieces(linkPara());
    expect(planWraps(pieces, 100, 200)).toEqual([]);
    expect(planWraps(pieces, -5, 0)).toEqual([]);
  });
});
