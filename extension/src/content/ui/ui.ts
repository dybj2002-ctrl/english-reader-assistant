import { SHADOW_CSS } from './styles';

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, any> = {}, children: Array<Node | string | null | undefined> = []): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null) continue;
    if (k === 'class') el.className = String(v);
    else if (k === 'text') el.textContent = String(v);
    else if (k.startsWith('on') && typeof v === 'function') el.addEventListener(k.slice(2).toLowerCase(), v);
    else if (k === 'style' && typeof v === 'object') Object.assign(el.style, v);
    else el.setAttribute(k, String(v));
  }
  for (const c of children) {
    if (c === null || c === undefined) continue;
    el.appendChild(typeof c === 'string' ? document.createTextNode(c) : c);
  }
  return el;
}

type Anchor = { x: number; y: number } | DOMRect;

function placeNear(node: HTMLElement, anchor: Anchor, width: number, height: number): void {
  const vw = window.innerWidth, vh = window.innerHeight;
  let x: number, y: number;
  if (anchor instanceof DOMRect) {
    x = anchor.left;
    // 4px 间隙：悬浮卡片模式下鼠标从词移到卡片不易触发 mouseleave（150ms 宽限兜底）
    y = anchor.bottom + 4;
    if (y + height > vh - 12) y = Math.max(12, anchor.top - height - 4);
  } else {
    x = anchor.x;
    y = anchor.y;
    if (y + height > vh - 12) y = Math.max(12, y - height - 24);
  }
  x = Math.max(12, Math.min(x, vw - width - 12));
  node.style.left = `${x}px`;
  node.style.top = `${y}px`;
}

export class UiLayer {
  host: HTMLElement;
  shadow: ShadowRoot;
  private cardWrap: HTMLElement;
  private barWrap: HTMLElement;
  private toastEl: HTMLElement | null = null;
  private toastTimer: ReturnType<typeof setTimeout> | null = null;
  private onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { this.hideCard(); this.hideActionBar(); } };

  constructor() {
    this.host = document.createElement('div');
    this.host.setAttribute('data-er-ui', 'host');
    this.host.style.cssText = 'all: initial; position: fixed; inset: 0; z-index: 2147483641; pointer-events: none;';
    this.shadow = this.host.attachShadow({ mode: 'open' });
    const style = document.createElement('style');
    style.textContent = SHADOW_CSS + `\n.er-layer { position: fixed; pointer-events: auto; z-index: 2147483645; }\n.er-layer[hidden]{display:none}`;
    this.shadow.appendChild(style);
    this.cardWrap = document.createElement('div');
    this.cardWrap.className = 'er-layer';
    this.cardWrap.hidden = true;
    this.barWrap = document.createElement('div');
    this.barWrap.className = 'er-layer';
    this.barWrap.hidden = true;
    this.shadow.appendChild(this.cardWrap);
    this.shadow.appendChild(this.barWrap);
    document.documentElement.appendChild(this.host);
    document.addEventListener('keydown', this.onKey, true);
    window.addEventListener('resize', () => { this.hideActionBar(); }, { passive: true });
  }

  toast(message: string, kind: 'info' | 'warn' = 'info', ms = 2400): void {
    if (this.toastEl) this.toastEl.remove();
    if (this.toastTimer) clearTimeout(this.toastTimer);
    const t = h('div', { class: `er-toast${kind === 'warn' ? ' warn' : ''}`, text: message });
    this.shadow.appendChild(t);
    this.toastEl = t;
    this.toastTimer = setTimeout(() => { if (t.isConnected) t.remove(); if (this.toastEl === t) this.toastEl = null; }, ms);
  }

  showCard(content: HTMLElement, anchor: Anchor, width = 340): void {
    this.cardWrap.innerHTML = '';
    this.cardWrap.appendChild(content);
    this.cardWrap.hidden = false;
    placeNear(this.cardWrap, anchor, width, content.offsetHeight || 220);
    if (anchor instanceof DOMRect) this.avoidAnchor(anchor);
  }

  /** 实测卡片位置，保证不遮挡词本身（遮挡会触发合成 mouseout → 卡片闪烁） */
  private avoidAnchor(anchor: DOMRect): void {
    const r = this.cardWrap.getBoundingClientRect();
    const overlap = r.left < anchor.right - 2 && r.right > anchor.left + 2 && r.top < anchor.bottom - 2 && r.bottom > anchor.top + 2;
    if (!overlap) return;
    const vh = window.innerHeight;
    // 首选：放到词上方（顶部留 8px）
    const aboveY = anchor.top - r.height - 6;
    if (aboveY >= 8) { this.cardWrap.style.top = `${aboveY}px`; return; }
    // 放不下：贴视口底部，尽量远离词
    this.cardWrap.style.top = `${Math.max(8, Math.min(anchor.bottom + 8, vh - r.height - 8))}px`;
  }

  hideCard(): void { this.cardWrap.hidden = true; }

  /** 卡片容器节点（CardController 事件委托 / 外部点击判定用） */
  get cardNode(): HTMLElement { return this.cardWrap; }

  /** 动作条容器节点（外部点击判定用） */
  get barNode(): HTMLElement { return this.barWrap; }

  showActionBar(buttons: Array<{ label: string; onClick: () => void }>, anchor: DOMRect): void {
    if (buttons.length === 0) { this.hideActionBar(); return; }
    this.barWrap.innerHTML = '';
    const bar = h('div', { class: 'er-actionbar' }, buttons.map((b) => h('button', { text: b.label, onclick: () => { this.hideActionBar(); b.onClick(); } })));
    this.barWrap.appendChild(bar);
    this.barWrap.hidden = false;
    placeNear(this.barWrap, { x: anchor.left, y: anchor.bottom + 6 } as any, bar.offsetWidth || 240, bar.offsetHeight || 36);
  }

  hideActionBar(): void { this.barWrap.hidden = true; }

  appendFab(buttons: Array<{ label: string; ghost?: boolean; title?: string; onClick: (btn: HTMLButtonElement) => void }>): HTMLElement {
    const wrap = h('div', { class: 'er-fab', 'data-er-ui': 'fab' });
    for (const b of buttons) {
      const btn = h('button', { class: b.ghost ? 'ghost' : '', text: b.label, title: b.title || '' });
      btn.addEventListener('click', () => b.onClick(btn));
      wrap.appendChild(btn);
    }
    this.shadow.appendChild(wrap);
    return wrap;
  }

  destroy(): void {
    document.removeEventListener('keydown', this.onKey, true);
    this.host.remove();
  }
}