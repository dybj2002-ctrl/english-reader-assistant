import { isEnglishParagraph } from '@/src/engine/annotate';
import { buildTextPieces, planWraps, SKIP_SELECTOR, SKIP_TAGS, normalizeFlowText, type RawPiece, type TextPiece } from './text-map';

export function debounce<T extends (...args: any[]) => void>(fn: T, ms: number): (...args: Parameters<T>) => void {
  let t: ReturnType<typeof setTimeout> | null = null;
  return (...args) => {
    if (t) clearTimeout(t);
    t = setTimeout(() => fn(...args), ms);
  };
}

export function throttle<T extends (...args: any[]) => void>(fn: T, ms: number): (...args: Parameters<T>) => void {
  let last = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  return (...args) => {
    const now = Date.now();
    if (now - last >= ms) { last = now; fn(...args); }
    else if (!timer) {
      timer = setTimeout(() => { timer = null; last = Date.now(); fn(...args); }, ms - (now - last));
    }
  };
}

const BLOCK_TAGS = new Set(['DIV', 'SECTION', 'ARTICLE', 'MAIN', 'LI', 'UL', 'OL', 'TABLE', 'TR', 'TD', 'BLOCKQUOTE', 'P', 'H1', 'H2', 'H3', 'H4', 'H5', 'H6']);
const SKIP_CLOSEST = 'nav, footer, aside, form, [data-er-ui], [contenteditable="true"], [role="navigation"], [role="banner"], [role="contentinfo"], [aria-hidden="true"]';

function isVisible(el: HTMLElement): boolean {
  if (!el.isConnected) return false;
  const style = window.getComputedStyle(el);
  if (style.display === 'none' || style.visibility === 'hidden' || style.opacity === '0') return false;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

function hasBlockChild(el: HTMLElement): boolean {
  for (const child of Array.from(el.children)) {
    if (BLOCK_TAGS.has(child.tagName) && (child.textContent || '').trim().length > 0) return true;
  }
  return false;
}

/** 段落发现（架构 §7.2-1）：主选择器 + div 兜底 + 祖先优先级/去重/跳过 */
export function findParagraphs(root: ParentNode = document.body): HTMLElement[] {
  const out: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  const candidates = Array.from(root.querySelectorAll<HTMLElement>('p, li, blockquote, h1, h2, h3, h4, dd, figcaption'));
  const push = (el: HTMLElement) => {
    if (seen.has(el)) return;
    if (el.closest(SKIP_CLOSEST)) return;
    if (el.closest('pre, code, button, textarea, select')) return;
    const text = (el.textContent || '').trim();
    if (text.length < 25) return;
    if (!isVisible(el)) return;
    seen.add(el);
    out.push(el);
  };
  for (const el of candidates) {
    if (el.querySelector('p, li, blockquote, h1, h2, h3, h4')) continue;
    push(el);
  }
  // div 兜底：没有块级子元素、文本足够长的“伪段落”（常见于 div 排版的站点）
  if (out.length < 3) {
    const divs = Array.from(root.querySelectorAll<HTMLElement>('article div, main div, [role="main"] div, div'));
    for (const el of divs.slice(0, 400)) {
      if (seen.has(el) || out.length > 80) break;
      if (el.closest(SKIP_CLOSEST)) continue;
      if (hasBlockChild(el)) continue;
      const text = (el.textContent || '').trim();
      if (text.length < 80) continue;
      if (!isVisible(el)) continue;
      seen.add(el);
      out.push(el);
    }
  }
  // 文档顺序
  out.sort((a, b) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  return out;
}

/**
 * 共享文本节点收集器（T02）：抽取与包裹共用同一套 skip 谓词与 NBSP 归一化。
 * TreeWalker 不过滤，逐文本节点按 SKIP_TAGS / SKIP_SELECTOR 分类为
 * skippable / annotatable，保证两个调用方拿到完全一致的文本流。
 */
function collectTextFlow(root: HTMLElement): { raw: RawPiece[]; nodes: Text[]; composed: { text: string; pieces: TextPiece[] } } {
  const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
  const raw: RawPiece[] = [];
  const nodes: Text[] = [];
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    const node = n as Text;
    const value = node.nodeValue || '';
    nodes.push(node);
    const parent = node.parentElement;
    const skippable = !parent || SKIP_TAGS.has(parent.tagName) || !!parent.closest(SKIP_SELECTOR);
    raw.push({ text: value, skippable, tag: parent?.tagName });
  }
  return { raw, nodes, composed: buildTextPieces(raw) };
}

/** 仅在「可标注文本流」（不含注入 UI / 链接 / 代码块等 skippable 节点文本）上取文本 */
export function extractParagraphText(el: HTMLElement): string {
  return collectTextFlow(el).composed.text;
}

/** 按可标注文本流偏移包裹区间（跨文本节点安全：splitText 分段包裹） */
export function wrapRange(root: HTMLElement, start: number, end: number, makeWrapper: (span: HTMLElement) => void, wrapperTag = 'span'): HTMLElement[] {
  const { nodes, composed } = collectTextFlow(root);
  const created: HTMLElement[] = [];
  for (const step of planWraps(composed.pieces, start, end)) {
    const node = nodes[step.pieceIndex];
    if (!node) continue;
    const ls = step.localStart;
    const le = step.localEnd;
    let target: Text = node;
    try {
      if (le < (target.nodeValue || '').length) target.splitText(le);
      if (ls > 0) target = target.splitText(ls);
      const w = document.createElement(wrapperTag);
      makeWrapper(w);
      target.parentNode?.insertBefore(w, target);
      w.appendChild(target);
      created.push(w);
    } catch { /* 极少数 DOM 结构异常时跳过该节点 */ }
  }
  return created;
}

/** 归一化拼接（校验用）：多 span 文本 → NBSP 归一 */
export function normalizedConcat(nodes: HTMLElement[]): string {
  return normalizeFlowText(nodes.map((n) => n.textContent || '').join(''));
}

/** 恢复原文：解包标注 span、移除标注事件 */
export function unwrapAnnotations(root: HTMLElement, selector = '.er-ann, .er-sent-ann'): void {
  const nodes = Array.from(root.querySelectorAll<HTMLElement>(selector));
  for (const n of nodes) {
    const parent = n.parentNode;
    if (!parent) continue;
    while (n.firstChild) parent.insertBefore(n.firstChild, n);
    parent.removeChild(n);
  }
  // 合并被 splitText 切碎的相邻文本节点
  try { root.normalize(); } catch { /* ignore */ }
}

export function pxRectOfRange(range: Range): DOMRect {
  const rects = range.getClientRects();
  if (rects.length > 0) return rects[0];
  return range.getBoundingClientRect();
}

/** 把段落内 [start,end) 的可标注文本流偏移定位到具体 rect（鼠标/弹层锚点用） */
export function rectOfTextRange(root: HTMLElement, start: number, end: number): DOMRect | null {
  const { nodes, composed } = collectTextFlow(root);
  for (const step of planWraps(composed.pieces, start, end)) {
    const node = nodes[step.pieceIndex];
    if (!node) continue;
    const len = node.nodeValue?.length || 0;
    const range = document.createRange();
    range.setStart(node, Math.max(0, Math.min(step.localStart, len)));
    range.setEnd(node, Math.max(0, Math.min(step.localEnd, len)));
    const r = pxRectOfRange(range);
    if (r && (r.width > 0 || r.height > 0)) return r;
  }
  return root.getBoundingClientRect();
}