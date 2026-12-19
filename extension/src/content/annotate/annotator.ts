import type { Density } from '@er/shared';
import { annotateArticle, type EngineContext } from '@/src/engine/annotate';
import type { AnnotationItem, ArticleAnnotations, SentenceItem } from '@/src/engine/types';
import type { LevelDef, PackBundle, PhraseEntry } from '@/src/pack/packs';
import type { LocalPrefs } from '@/src/store/settings';
import { extractParagraphText, findParagraphs, normalizedConcat, unwrapAnnotations, wrapRange } from '../dom/dom';
import { normalizeFlowText } from '../dom/text-map';
import type { UiLayer } from '../ui/ui';

export interface RuntimeCtx {
  bundle: PackBundle;
  level: LevelDef;
  density: Density;
  known: Set<string>;
  /** 用户选择「不再标注」的词元集合 */
  muted: Set<string>;
  phrases: Record<string, PhraseEntry>;
  morph: Record<string, string>;
  inLib: EngineContext['inLib'];
  today: string;
  prefs: LocalPrefs;
}

const PAGE_CSS = `
.er-ann { cursor: pointer; transition: background .15s ease; padding: 0 1px; border-radius: 2px; }
html[data-er-bold="visual"] .er-ann.er-new { background: linear-gradient(transparent 60%, rgba(245,158,11,.36) 0); border-bottom: 1.5px dashed #d97706; font-weight: 600; }
html[data-er-bold="weight"] .er-ann.er-new { font-weight: 700; border-bottom: 2px solid rgba(217,119,6,.6); background: rgba(245,158,11,.10); }
.er-ann.er-lib { border-bottom: 1.5px solid rgba(16,185,129,.7); background: rgba(16,185,129,.08); font-weight: 400; }
.er-ann.er-stubborn { border-bottom: 2px solid #ef4444; background: rgba(239,68,68,.12); font-weight: 700; }
.er-ann.er-kind-phrase { background: rgba(139,92,246,.12); border-bottom: 2px solid #8b5cf6; }
.er-ann:hover { background: rgba(0,0,0,.07) !important; }
/* 难句：只用波浪线，不再给文字涂底色 */
.er-sent-ann { text-decoration: underline wavy rgba(163,87,9,.7); text-decoration-thickness: 1.5px; text-underline-offset: 3px; cursor: pointer; }
.er-sent-ann.er-sent-active { text-decoration: underline wavy #9a3412; text-decoration-thickness: 2.5px; }
.er-sent-ann:hover { text-decoration-color: #9a3412; text-decoration-thickness: 2px; }
.er-para-btn { all: unset; cursor: pointer; font-size: 11px; line-height: 16px; padding: 0 8px; margin-left: 5px; border-radius: 999px; background: #fff; color: #5d5d5d; border: 1px solid #e5e5e5; vertical-align: middle; font-family: -apple-system, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; }
.er-para-btn:hover { background: #f4f4f4; color: #0d0d0d; }
.er-para-btn.er-busy { opacity: .5; pointer-events: none; }
/* 译文面板：贴近正文的素净样式（无卡片边框/阴影/圆角），仅用左侧细竖线区分正文 */
.er-panel { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif; font-size: 14px; line-height: 1.65; color: #0d0d0d; background: transparent; border-left: 3px solid #e5e5e5; padding: 2px 0 2px 14px; margin: 6px 0 12px 2px; }
.er-panel .er-zh { color: #0d0d0d; font-weight: 500; }
.er-panel .er-en { color: #8f8f8f; font-size: 13px; margin-bottom: 4px; }
.er-panel .er-err { color: #b91c1c; }
.er-panel .er-meta { display: flex; gap: 8px; align-items: center; margin-top: 8px; flex-wrap: wrap; font-size: 12px; color: #8f8f8f; }
.er-panel .er-btn { cursor: pointer; border: 1px solid #e5e5e5; background: #fff; color: #0d0d0d; padding: 3px 12px; border-radius: 999px; font-size: 12px; }
.er-panel .er-btn:hover { background: #f4f4f4; }
.er-panel .er-btn.primary { background: #0d0d0d; border-color: #0d0d0d; color: #fff; }
.er-panel .er-btn.primary:hover { background: #333; }
.er-struct { margin-top: 8px; padding-top: 8px; border-top: 1px dashed #e5e5e5; font-size: 13px; }
.er-struct .label { font-weight: 700; color: #0d0d0d; }
.er-struct ul { margin: 3px 0 6px; padding-left: 18px; }
.er-struct li { margin: 2px 0; color: #3d3d3d; }
.er-struct .tag { display: inline-block; font-size: 11px; background: #f4f4f4; color: #5d5d5d; padding: 1px 8px; border-radius: 999px; margin-right: 4px; }
.er-spinner { display: inline-block; width: 11px; height: 11px; border: 2px solid #e5e5e5; border-top-color: #0d0d0d; border-radius: 50%; animation: er-spin .7s linear infinite; vertical-align: -1px; margin-right: 5px; }
@keyframes er-spin { to { transform: rotate(360deg); } }
`;

interface ParaState {
  nodes: HTMLElement[];
  injected: HTMLElement[];
  items: AnnotationItem[];
  /** annId（`${paraIndex}:${idx}`）→ 精确 AnnotationItem（T02 身份修复） */
  annById: Map<string, AnnotationItem>;
  sentences: SentenceItem[];
  sentNodes: HTMLElement[];
  panels: HTMLElement[];
  /** 本段注册的难句 sid，清理时按段回收 */
  sids: string[];
}

export class Annotator {
  private paraState = new Map<HTMLElement, ParaState>();
  /** 段落指纹（文本 + 全局签名）：未变化的段落跳过 DOM 重包，避免整页闪烁与交互被打断 */
  private paraSigs = new Map<HTMLElement, { text: string; sig: string }>();
  private sentMap = new Map<string, SentenceItem>();
  private styleEl: HTMLStyleElement | null = null;
  private enabled = false;

  constructor(
    private getCtx: () => RuntimeCtx | null,
    private ui: UiLayer,
    private onWordClick: (el: HTMLElement, info: { item?: AnnotationItem; lemma: string; surface: string; kind: 'word' | 'phrase'; para: HTMLElement; anchor: DOMRect }) => void,
    private onSentenceClick: (item: SentenceItem, para: HTMLElement, panelHolder: HTMLElement[], sid?: string) => void,
  ) {}

  private ensureStyle(): void {
    if (this.styleEl && this.styleEl.isConnected) return;
    const s = document.createElement('style');
    s.id = 'er-page-style';
    s.setAttribute('data-er-ui', 'style');
    s.textContent = PAGE_CSS;
    document.head.appendChild(s);
    this.styleEl = s;
  }

  setBoldAttr(mode: string): void {
    document.documentElement.setAttribute('data-er-bold', mode === 'weight' ? 'weight' : 'visual');
  }

  clearAll(): void {
    for (const [el, st] of this.paraState) this.clearPara(el, st, false);
    this.paraState.clear();
    this.paraSigs.clear();
    this.sentMap.clear();
  }

  /** 彻底还原：清除标注、按钮与全部面板（FAB「还原」用） */
  resetAll(): void {
    this.clearAll();
    for (const panel of Array.from(document.querySelectorAll<HTMLElement>('.er-panel[data-er-ui="panel"]'))) panel.remove();
  }

  /** keepPanels=true 时保留段落译文面板（面板内容与标注无关，重标注不应打断用户阅读） */
  private clearPara(el: HTMLElement, st: ParaState, keepPanels: boolean): void {
    for (const n of [...st.injected, ...(keepPanels ? [] : st.panels)]) if (n.isConnected) n.remove();
    for (const sid of st.sids) this.sentMap.delete(sid);
    unwrapAnnotations(el);
  }

  annotateAll(): ArticleAnnotations | null {
    const ctx = this.getCtx();
    if (!ctx) return null;
    if (!ctx.prefs.annotateEnabled) { this.clearAll(); this.enabled = false; return null; }
    this.enabled = true;
    this.ensureStyle();
    this.setBoldAttr(ctx.prefs.boldMode);
    const paragraphs = findParagraphs(document.body);
    if (paragraphs.length === 0) return null;
    const texts = paragraphs.map(extractParagraphText);
    const result = annotateArticle(texts, {
      bundle: ctx.bundle, level: ctx.level, density: ctx.density, known: ctx.known,
      phrases: ctx.phrases, morph: ctx.morph, inLib: ctx.inLib, muted: ctx.muted, today: ctx.today,
    });
    // 全局签名：影响标注结果的所有上下文。文本与签名均未变的段落跳过 DOM 重包，
    // 避免动态站点/面板注入触发的重标注造成整页闪烁、悬浮卡与译文面板被打断。
    const mutedSig = [...ctx.muted].sort().join(',');
    const libSig = Object.entries(ctx.inLib)
      .map(([k, v]) => `${k}:${v.stubborn ? 1 : 0}:${v.mastery ?? 0}${v.mutedUntilDay ? ':m' : ''}`)
      .sort().join(',');
    const sig = `${ctx.level.id}|${ctx.density}|${ctx.prefs.boldMode}|${ctx.today}|${libSig}|${mutedSig}`;
    const allowSentences = ctx.prefs.annotateSentences;
    const present = new Set(paragraphs);
    for (const el of [...this.paraSigs.keys()]) {
      if (!present.has(el)) {
        const st = this.paraState.get(el);
        if (st) this.clearPara(el, st, true);
        this.paraState.delete(el);
        this.paraSigs.delete(el);
      }
    }
    result.paragraphs.forEach((pa, i) => {
      const el = paragraphs[i];
      if (!el) return;
      const sents = allowSentences ? result.sentences.filter((s) => s.paraIndex === pa.paraIndex) : [];
      const text = texts[i];
      const prev = this.paraSigs.get(el);
      // 指纹未变（文本 + 级别/密度/加粗/词库/静音词）：保留现有标注，跳过重包
      if (prev && prev.text === text && prev.sig === sig && this.paraState.has(el)) return;
      const oldSt = this.paraState.get(el);
      const carriedPanels = oldSt ? oldSt.panels.filter((p) => p.isConnected) : [];
      if (oldSt) this.clearPara(el, oldSt, true);
      if (pa.annotations.length === 0 && sents.length === 0) {
        this.paraState.delete(el);
        this.paraSigs.delete(el);
        return;
      }
      const st: ParaState = {
        nodes: [], injected: [], items: pa.annotations, annById: new Map(), sentences: sents, sentNodes: [], panels: carriedPanels, sids: [],
      };
      this.paraState.set(el, st);
      this.paraSigs.set(el, { text, sig });
      // 先包难句（低层级样式），词后包（高层级样式，落在句 span 内）
      for (const s of sents) {
        const sid = `s-${++anonymSeq}`;
        this.sentMap.set(sid, s);
        st.sids.push(sid);
        // 去掉 splitSentences 带进来的首尾空白，避免下划线覆盖多余空格
        const lead = s.text.length - s.text.trimStart().length;
        const tail = s.text.length - s.text.trimEnd().length;
        const spanNodes = wrapRange(el, s.start + lead, s.end - tail, (span) => {
          // 注意：绝不加 data-er-ui，否则会被文本流 walker 跳过、破坏统一文本流
          span.className = 'er-sent-ann';
          span.dataset.erSid = sid;
        });
        st.sentNodes.push(...spanNodes);
        const m = document.createElement('button');
        m.type = 'button'; m.className = 'er-sent-btn'; m.textContent = '难'; m.title = '难句：查看译文与拆解';
        m.setAttribute('data-er-ui', 'sent-btn'); m.dataset.sid = sid;
        m.style.cssText = 'all:unset;cursor:pointer;font-size:10px;line-height:14px;padding:0 7px;margin-left:3px;border-radius:999px;background:#fff;color:#8f8f8f;border:1px solid #e5e5e5;font-weight:700;vertical-align:super;';
        m.addEventListener('click', (e) => { e.stopPropagation(); this.openSentence(sid, el, st); });
        el.appendChild(m); st.injected.push(m);
      }
      // 再包词：dataset.erAnnId 携带唯一身份，点击时 O(1) 精确取回
      pa.annotations.forEach((a, idx) => {
        const annId = `${pa.paraIndex}:${idx}`;
        st.annById.set(annId, a);
        const nodes = wrapRange(el, a.start, a.end, (span) => {
          span.className = `er-ann er-${a.channel} er-kind-${a.kind}`;
          span.dataset.erAnnId = annId;
          span.dataset.erLemma = a.lemma;
          span.dataset.erSurface = a.surface;
          span.dataset.erKind = a.kind;
          span.dataset.erChannel = a.channel;
        });
        st.nodes.push(...nodes);
        // 包裹后校验：文本必须等于 surface（归一化后），否则记诊断
        if (nodes.length > 0 && normalizedConcat(nodes) !== normalizeFlowText(a.surface)) {
          console.warn('[ER] annotation wrap mismatch', { annId, lemma: a.lemma, surface: a.surface, wrapped: normalizedConcat(nodes) });
        }
      });
      const btn = document.createElement('button');
      btn.type = 'button'; btn.className = 'er-para-btn'; btn.textContent = '译'; btn.title = '翻译本段';
      btn.setAttribute('data-er-ui', 'para-btn');
      btn.addEventListener('click', (e) => { e.stopPropagation(); void this.translateParagraph(el); });
      el.appendChild(btn); st.injected.push(btn);
    });
    return result;
  }

  /** 「难」按钮与下划线点击的统一入口：同一 sid → 同一 SentenceItem */
  private openSentence(sid: string, el: HTMLElement, st: ParaState): void {
    const item = this.sentMap.get(sid);
    if (!item) return;
    this.onSentenceClick(item, el, st.panels, sid);
  }

  /** 为段落注入译文面板（toggle：该段已有面板时再次点击直接收起） */
  async translateParagraph(el: HTMLElement): Promise<void> {
    const st = this.paraState.get(el);
    // toggle：已有译文面板（含加载中）→ 再点即移除并返回，避免连点堆叠多个面板
    if (st) {
      const existing = st.panels.find((p) => p.isConnected);
      if (existing) {
        existing.remove();
        st.panels = st.panels.filter((p) => p !== existing);
        return;
      }
    }
    const text = extractParagraphText(el).replace(/\s+/g, ' ').trim();
    if (!text) return;
    const panel = document.createElement('div');
    panel.className = 'er-panel'; panel.setAttribute('data-er-ui', 'panel');
    panel.innerHTML = '<div><span class="er-spinner"></span>正在翻译…</div>';
    el.insertAdjacentElement('afterend', panel);
    if (st) st.panels.push(panel); else this.paraState.set(el, { nodes: [], injected: [], items: [], annById: new Map(), sentences: [], sentNodes: [], panels: [panel], sids: [] });
    try {
      const res = await import('../msg').then((m) => m.sendBg('trans.translate', { texts: [text], mode: 'paragraph', siteKey: location.hostname }, 20000));
      const tr = res.translations?.[0];
      if (!panel.isConnected) return; // 等待期间用户已再次点击收起，丢弃过期结果
      panel.innerHTML = '';
      if (tr?.translated) {
        const zh = document.createElement('div'); zh.className = 'er-zh'; zh.textContent = tr.translated;
        panel.appendChild(zh);
      } else {
        const err = document.createElement('div'); err.className = 'er-err'; err.textContent = `翻译失败：${tr?.error || res.message || '通道不可用'}`;
        panel.appendChild(err);
      }
    } catch (e: any) {
      if (!panel.isConnected) return;
      panel.innerHTML = '';
      const err = document.createElement('div'); err.className = 'er-err'; err.textContent = `翻译失败：${e?.message || e}`;
      panel.appendChild(err);
    }
  }

  handleDocumentClick = (e: MouseEvent): void => {
    const target = e.target as HTMLElement | null;
    if (!target || typeof target.closest !== 'function') return;
    // 词点击优先（词 span 嵌套在句 span 内，必须先判 .er-ann）
    const ann = target.closest('.er-ann') as HTMLElement | null;
    if (!ann) {
      // 难句下划线点击：与「难」按钮同一 openSentence 入口
      const sentSpan = target.closest('.er-sent-ann') as HTMLElement | null;
      if (!sentSpan) return;
      const sid = sentSpan.dataset.erSid || '';
      const para = sentSpan.closest('p, li, blockquote, h1, h2, h3, h4, dd, figcaption') as HTMLElement | null;
      const parentPara = para ?? this.findTrackedAncestor(sentSpan);
      const st = parentPara ? this.paraState.get(parentPara) : undefined;
      const item = sid ? this.sentMap.get(sid) : undefined;
      if (item && parentPara) {
        e.stopPropagation();
        this.openSentence(sid, parentPara, st ?? { nodes: [], injected: [], items: [], annById: new Map(), sentences: [], sentNodes: [], panels: [], sids: [] });
      }
      return;
    }
    const para = ann.closest('p, li, blockquote, h1, h2, h3, h4, dd, figcaption') as HTMLElement | null;
    const parentPara = para ?? this.findTrackedAncestor(ann);
    if (!parentPara) return;
    const st = this.paraState.get(parentPara);
    const lemma = ann.dataset.erLemma || '';
    const surface = ann.dataset.erSurface || ann.textContent || '';
    // T02：优先按 dataset.erAnnId O(1) 取回精确 AnnotationItem；lemma+surface 仅兜底
    const annId = ann.dataset.erAnnId || '';
    const item = (annId && st?.annById.get(annId))
      || st?.items.find((it) => it.lemma === lemma && it.surface === surface);
    const rect = ann.getBoundingClientRect();
    this.onWordClick(ann, { item, lemma, surface, kind: ann.dataset.erKind === 'phrase' ? 'phrase' : 'word', para: parentPara, anchor: rect });
  };

  private findTrackedAncestor(el: HTMLElement): HTMLElement | null {
    let cur: HTMLElement | null = el.parentElement;
    while (cur) { if (this.paraState.has(cur)) return cur; cur = cur.parentElement; }
    return null;
  }

  getParaText(el: HTMLElement): string {
    return extractParagraphText(el);
  }

  isEnabled(): boolean { return this.enabled; }
}

let anonymSeq = 0;