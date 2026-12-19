/**
 * 统一「可标注文本流」纯函数模块（docs/04 §2.3，T02）。
 *
 * 抽取（extractParagraphText）与包裹（wrapRange / rectOfTextRange）必须共用
 * 同一套 skip 谓词与 NBSP 归一化，保证 engine 的字符偏移与 DOM 包裹坐标系
 * 逐字符一致。本模块不依赖 DOM API，可在 node 环境直接单测。
 */

export interface RawPiece {
  text: string;
  /** true = 不可标注（链接/代码/按钮等），其文本不计入偏移 */
  skippable: boolean;
  tag?: string;
}

export interface TextPiece {
  text: string;
  skippable: boolean;
  /** 在合成文本中的 [start, end)；skippable 片段 start === end */
  start: number;
  end: number;
}

export interface WrapStep {
  pieceIndex: number;
  localStart: number;
  localEnd: number;
}

export interface ComposedText {
  /** 归一化后的可标注文本（engine 的唯一输入） */
  text: string;
  /** 每个片段在 text 中的坐标 */
  pieces: TextPiece[];
}

/** 被文本流跳过的标签：其内部文本既不计偏移、也不被包裹命中 */
export const SKIP_TAGS: ReadonlySet<string> = new Set([
  'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEXTAREA', 'INPUT', 'SELECT', 'BUTTON', 'PRE', 'CODE', 'A', 'SVG',
]);

/** 与 SKIP_TAGS 配套的 closest 选择器（DOM 侧使用） */
export const SKIP_SELECTOR = '[data-er-ui], script, style, noscript, pre, code, a, button, textarea, select, svg';

/** NBSP → 空格（长度 1:1，不破坏偏移）；其余字符原样保留 */
export function normalizeFlowText(text: string): string {
  return text.replace(/\u00a0/g, ' ');
}

/** 顺序拼接非 skippable 片段，生成可标注文本与片段坐标 */
export function buildTextPieces(rawPieces: RawPiece[]): ComposedText {
  const out: string[] = [];
  const pieces: TextPiece[] = [];
  let pos = 0;
  for (const rp of rawPieces) {
    const t = normalizeFlowText(rp.text);
    if (rp.skippable) {
      // 不可标注片段：不占用偏移（start === end），保留在 pieces 中便于 walker 对齐
      pieces.push({ text: t, skippable: true, start: pos, end: pos });
    } else {
      pieces.push({ text: t, skippable: false, start: pos, end: pos + t.length });
      out.push(t);
      pos += t.length;
    }
  }
  return { text: out.join(''), pieces };
}

/** 把全局 [start,end) 区间映射到各非 skippable 片段的局部偏移 */
export function planWraps(pieces: TextPiece[], start: number, end: number): WrapStep[] {
  const plan: WrapStep[] = [];
  for (let i = 0; i < pieces.length; i++) {
    const p = pieces[i];
    if (p.skippable) continue;
    if (p.end <= start || p.start >= end) continue;
    const localStart = Math.max(0, start - p.start);
    const localEnd = Math.min(p.text.length, end - p.start);
    if (localEnd <= localStart) continue;
    plan.push({ pieceIndex: i, localStart, localEnd });
  }
  return plan;
}
