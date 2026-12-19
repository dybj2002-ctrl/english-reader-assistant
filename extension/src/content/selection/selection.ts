import { classifySelection } from '@er/shared';
import type { UiLayer } from '../ui/ui';

export interface SelectionHost {
  ui: UiLayer;
  queryWord(surface: string, sentence: string, rect: DOMRect): void;
  collectWord(surface: string, sentence: string): void;
  translateSelection(text: string, rect: DOMRect): void;
  collectSentence(text: string, rect: DOMRect): void;
  structureSelection(text: string, rect: DOMRect): void;
}

function currentSelection(): { text: string; rect: DOMRect } | null {
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return null;
  const text = sel.toString().replace(/\s+/g, ' ').trim();
  if (!text) return null;
  const range = sel.getRangeAt(0);
  // 选区位于扩展 UI 内时忽略
  const startEl = range.startContainer.nodeType === 1 ? (range.startContainer as HTMLElement) : range.startContainer.parentElement;
  if (startEl?.closest('[data-er-ui]')) return null;
  const rect = range.getBoundingClientRect();
  if (rect.width === 0 && rect.height === 0) return null;
  return { text, rect };
}

function sentenceAround(): string {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return '';
  const node = sel.getRangeAt(0).startContainer;
  const el = node.nodeType === 1 ? (node as HTMLElement) : node.parentElement;
  const para = el?.closest('p, li, blockquote, h1, h2, h3, h4, dd, figcaption') as HTMLElement | null;
  const t = (para?.textContent || '').replace(/\s+/g, ' ').trim();
  return t.slice(0, 500);
}

export function installSelection(host: SelectionHost): () => void {
  let timer: ReturnType<typeof setTimeout> | null = null;
  const onUp = (e: MouseEvent) => {
    if (e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    if (target && typeof target.closest === 'function' && target.closest('[data-er-ui]')) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      const s = currentSelection();
      if (!s) { host.ui.hideActionBar(); return; }
      const cls = classifySelection(s.text);
      const sentence = sentenceAround();
      if (cls.kind === 'word' || cls.kind === 'phrase') {
        host.ui.showActionBar([
          { label: '查词', onClick: () => host.queryWord(cls.text, sentence, s.rect) },
          { label: '收词', onClick: () => host.collectWord(cls.text, sentence) },
          { label: '翻译', onClick: () => host.translateSelection(cls.text, s.rect) },
        ], s.rect);
      } else if (cls.kind === 'sentence') {
        host.ui.showActionBar([
          { label: '翻译', onClick: () => host.translateSelection(cls.text, s.rect) },
          { label: '收句', onClick: () => host.collectSentence(cls.text, s.rect) },
          { label: '拆解', onClick: () => host.structureSelection(cls.text, s.rect) },
        ], s.rect);
      } else {
        host.ui.hideActionBar();
      }
    }, 120);
  };
  const onDown = (e: MouseEvent) => {
    const target = e.target as HTMLElement | null;
    if (target && typeof target.closest === 'function' && target.closest('[data-er-ui]')) return;
    // 点击页面空白处时收起浮层（下一次 mouseup 若仍有选区会重新弹出）
    host.ui.hideActionBar();
  };
  document.addEventListener('mouseup', onUp, true);
  document.addEventListener('mousedown', onDown, true);
  return () => {
    document.removeEventListener('mouseup', onUp, true);
    document.removeEventListener('mousedown', onDown, true);
  };
}