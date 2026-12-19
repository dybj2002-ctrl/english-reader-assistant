/**
 * 卡片交互状态机（docs/04 §4，T04）。
 *
 * Hidden → HoverPending（180ms 显示定时器）→ HoverPreview → Pinned → Hidden。
 * 竞态保护：reqSeq 单调递增；异步 lookup 结果仅在 (seq, state) 与当前一致时渲染。
 */
import type { UiLayer } from './ui';

export interface WordTarget {
  /** span 携带的唯一身份（`${paraIndex}:${idx}`）；外部选词时用 lemma 代替 */
  annId: string;
  lemma: string;
  surface: string;
  kind: 'word' | 'phrase';
  para: HTMLElement;
  anchor: DOMRect;
}

export type CardState = 'hidden' | 'hover-pending' | 'hover-preview' | 'pinned';

/** 宿主（ContentApp）负责卡片内容渲染与异步查询 */
export interface CardHost {
  /** 渲染预览卡（先骨架后填充）；异步结果必须用 isCurrent(seq) 校验后才能落地 */
  showPreview(target: WordTarget, seq: number): void;
  /** 渲染固定完整卡（含 AI/收藏/添加例句/关闭） */
  showPinned(target: WordTarget, seq: number): void;
}

/** 主理人裁决：180ms 显示延迟 + 150ms 隐藏宽限 */
export const HOVER_SHOW_MS = 180;
export const HIDE_GRACE_MS = 150;

const PARA_SELECTOR = 'p, li, blockquote, h1, h2, h3, h4, dd, figcaption';

/** 从标注 span 提取 WordTarget（依赖 T02 写入的 dataset） */
export function targetFromElement(el: HTMLElement): WordTarget | null {
  const lemma = el.dataset.erLemma || '';
  if (!lemma) return null;
  const surface = el.dataset.erSurface || el.textContent || lemma;
  const kind = el.dataset.erKind === 'phrase' ? 'phrase' : 'word';
  const para = (el.closest(PARA_SELECTOR) as HTMLElement | null) || document.body;
  return {
    annId: el.dataset.erAnnId || lemma,
    lemma,
    surface,
    kind,
    para,
    anchor: el.getBoundingClientRect(),
  };
}

export class CardController {
  state: CardState = 'hidden';
  private seq = 0;
  private hoverTimer: ReturnType<typeof setTimeout> | null = null;
  private hideTimer: ReturnType<typeof setTimeout> | null = null;
  private target: WordTarget | null = null;
  private attached = false;
  /** 指针是否位于卡片上（shadow DOM 中跨边界事件的 relatedTarget 会被重定向为 null，需用此标志兜底） */
  private pointerInCard = false;

  constructor(
    private ui: UiLayer,
    private host: CardHost,
  ) {}

  // ── 生命周期 ──

  attach(): void {
    if (this.attached) return;
    this.attached = true;
    document.addEventListener('mouseover', this.onMouseOver, true);
    document.addEventListener('mouseout', this.onMouseOut, true);
    document.addEventListener('mousedown', this.onDocumentMousedown, true);
    document.addEventListener('keydown', this.onKeydown, true);
    const card = this.ui.cardNode;
    card.addEventListener('mouseenter', this.onCardEnter);
    card.addEventListener('mouseleave', this.onCardLeave);
  }

  detach(): void {
    if (!this.attached) return;
    this.attached = false;
    document.removeEventListener('mouseover', this.onMouseOver, true);
    document.removeEventListener('mouseout', this.onMouseOut, true);
    document.removeEventListener('mousedown', this.onDocumentMousedown, true);
    document.removeEventListener('keydown', this.onKeydown, true);
    const card = this.ui.cardNode;
    card.removeEventListener('mouseenter', this.onCardEnter);
    card.removeEventListener('mouseleave', this.onCardLeave);
  }

  // ── 事件处理 ──

  private onMouseOver = (e: MouseEvent): void => {
    const el = (e.target as Element | null)?.closest?.('.er-ann') as HTMLElement | null;
    if (!el) return;
    this.onWordEnter(el);
  };

  private onMouseOut = (e: MouseEvent): void => {
    const el = (e.target as Element | null)?.closest?.('.er-ann') as HTMLElement | null;
    if (!el) return;
    this.onWordLeave(e.relatedTarget);
  };

  private onKeydown = (e: KeyboardEvent): void => {
    if (e.key === 'Escape') this.close();
  };

  /** 悬浮词条：记录目标 + 启动 180ms 显示定时器（reqSeq++，旧请求作废） */
  onWordEnter(el: HTMLElement): void {
    // Pinned 态不响应悬浮（仅 click 切换固定目标），与设计状态机一致
    if (this.state === 'pinned') return;
    const t = targetFromElement(el);
    if (!t) return;
    this.clearHideTimer();
    this.clearHoverTimer();
    this.seq += 1;
    const s = this.seq;
    this.target = t;
    this.state = 'hover-pending';
    this.hoverTimer = setTimeout(() => {
      this.hoverTimer = null;
      if (this.state !== 'hover-pending' || s !== this.seq) return;
      this.state = 'hover-preview';
      this.host.showPreview(t, s);
    }, HOVER_SHOW_MS);
  }

  /** 移出词条：宽限期内未进入卡片 → 关闭 */
  onWordLeave(relatedTarget: EventTarget | null): void {
    if (relatedTarget instanceof Element && (this.ui.cardNode.contains(relatedTarget))) return;
    if (this.state === 'hover-pending') {
      // 尚未出卡：180ms 内离开直接取消
      this.clearHoverTimer();
      this.close();
      return;
    }
    if (this.state !== 'hover-preview') return;
    this.scheduleHide();
  }

  private scheduleHide(): void {
    this.clearHideTimer();
    this.hideTimer = setTimeout(() => {
      this.hideTimer = null;
      // 宽限期结束但指针已在卡上（relatedTarget 被 shadow 边界重定向的场景）→ 不关闭
      if (this.pointerInCard) return;
      this.close();
    }, HIDE_GRACE_MS);
  }

  private onCardEnter = (): void => {
    this.pointerInCard = true;
    this.clearHideTimer();
  };

  private onCardLeave = (): void => {
    this.pointerInCard = false;
    if (this.state !== 'hover-preview') return;
    this.scheduleHide();
  };

  /** 点击词条 → 固定（同一词或另一词均切换为完整卡片） */
  pinWord(el: HTMLElement): void {
    const t = targetFromElement(el);
    if (t) this.pinTarget(t);
  }

  /** 外部选词等非标注入口的固定 */
  pinTarget(t: WordTarget): void {
    this.clearTimers();
    this.seq += 1;
    this.target = t;
    this.state = 'pinned';
    this.host.showPinned(t, this.seq);
  }

  /** mousedown 于卡片外空白：关闭（capture 阶段，避免与词条 click 竞态） */
  private onDocumentMousedown = (e: MouseEvent): void => {
    if (this.state === 'hidden') return;
    const path = (typeof e.composedPath === 'function' ? e.composedPath() : [e.target]) as Array<unknown>;
    for (const n of path) {
      if (!(n instanceof Element)) continue;
      if (n === this.ui.cardNode || this.ui.cardNode.contains(n)) return;
      if (n === this.ui.barNode || this.ui.barNode.contains(n)) return;
      // 词条点击由 click 处理（切换固定目标），不在此关闭
      if (n.closest?.('.er-ann') || n.closest?.('.er-sent-ann')) return;
      // 我们自己的 UI（翻译面板/FAB/按钮等）不关闭
      if (n.hasAttribute?.('data-er-ui') || n.closest?.('[data-er-ui], .er-fab')) return;
    }
    this.close();
  };

  // ── 状态与工具 ──

  /** 异步结果竞态校验：seq 与当前请求一致才允许渲染 */
  isCurrent(s: number): boolean {
    return s === this.seq;
  }

  close(): void {
    this.clearTimers();
    this.target = null;
    this.pointerInCard = false;
    this.state = 'hidden';
    this.ui.hideCard();
  }

  private clearHoverTimer(): void {
    if (this.hoverTimer) { clearTimeout(this.hoverTimer); this.hoverTimer = null; }
  }

  private clearHideTimer(): void {
    if (this.hideTimer) { clearTimeout(this.hideTimer); this.hideTimer = null; }
  }

  private clearTimers(): void {
    this.clearHoverTimer();
    this.clearHideTimer();
  }
}
