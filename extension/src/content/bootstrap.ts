import {
  type AiSentenceStructureData, type AiWordMeaningsData, type Structure, type WordAddPayload,
} from '@er/shared';
import { getSnapshot } from '@/src/store/snapshot';
import { getPrefs, setPrefs, type LocalPrefs } from '@/src/store/settings';
import { getLevelDef, loadBundle, loadKnown, loadMorphMap, loadPhrases } from '@/src/pack/loader';
import type { PackBundle } from '@/src/pack/packs';
import { lemmatize } from '@/src/engine/lemma';
import { sentenceContaining } from '@/src/engine/segment';
import { findParagraphs, extractParagraphText } from './dom/dom';
import { Annotator, type RuntimeCtx } from './annotate/annotator';
import { h, UiLayer } from './ui/ui';
import { CardController, type WordTarget } from './ui/card-controller';
import { BgError, sendBg } from './msg';
import { installSelection, type SelectionHost } from './selection/selection';
import type { SentenceItem } from '@/src/engine/types';

function todayLocal(): string {
  const d = new Date(); const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

interface SnapshotWord { lemma: string; kind: 'word' | 'phrase'; stubborn: boolean; mastery: number; exampleCount: number; meaning: string | null; meaningSource: string; phonetic?: string | null; pos?: string | null; mutedUntilDay?: string | null }

class ContentApp implements SelectionHost {
  ui = new UiLayer();
  annotator: Annotator;
  cardCtl: CardController;
  bundle!: PackBundle;
  prefs!: LocalPrefs;
  snapshot: any = null;
  known: Set<string> = new Set();
  phrases: Record<string, any> = {};
  morph: Record<string, string> = {};
  private ctx: RuntimeCtx | null = null;
  private observer: MutationObserver | null = null;
  private lastUrl = location.href;
  private reannotateTimer: ReturnType<typeof setTimeout> | null = null;
  private destructors: Array<() => void> = [];
  private started = false;

  constructor() {
    this.cardCtl = new CardController(this.ui, {
      showPreview: (t, seq) => this.showPreviewCard(t, seq),
      showPinned: (t, _seq) => void this.openWordCard(t.lemma, t.surface, t.kind, t.para, t.anchor),
    });
    this.annotator = new Annotator(
      () => this.ctx, this.ui,
      (el) => this.cardCtl.pinWord(el),
      (item, para, panels, sid) => { void this.showSentenceDetail(item, para, panels, sid); },
    );
  }

  async init(): Promise<void> {
    if (this.started) return;
    if (!document.body || !/^https?:$/.test(location.protocol)) return;
    this.started = true;
    try {
      this.bundle = await loadBundle();
      this.prefs = await getPrefs();
      this.snapshot = await getSnapshot();
      await this.refreshContext();
      // 文档未就绪时等待
      if (document.readyState === 'loading') await new Promise((r) => document.addEventListener('DOMContentLoaded', r, { once: true }));
      this.runAnnotate();
      this.installFab();
      document.addEventListener('click', this.annotator.handleDocumentClick, true);
      this.cardCtl.attach();
      this.destructors.push(() => this.cardCtl.detach());
      this.installObserver();
      this.destructors.push(installSelection(this));
      const timer = setInterval(() => {
        if (location.href !== this.lastUrl) {
          this.lastUrl = location.href;
          this.cardCtl.close();
          this.ui.hideActionBar();
          setTimeout(() => void this.rebuild(true), 600);
        }
      }, 1200);
      this.destructors.push(() => clearInterval(timer));
      const onMsg = (msg: any) => {
        if (msg?.type === 'er.prefs.changed' || msg?.type === 'er.snapshot.changed') {
          // 页面重标注前关闭卡片，防止锚点 DOM 失效
          this.cardCtl.close();
          void this.rebuild(false);
        }
      };
      chrome.runtime.onMessage.addListener(onMsg);
      this.destructors.push(() => chrome.runtime.onMessage.removeListener(onMsg));
      // 后台异步刷新快照（可能刚刚配对）
      void this.refreshSnapshotFromBg();
    } catch (e) {
      console.warn('[ER] bootstrap failed', e);
    }
  }

  private async refreshSnapshotFromBg(): Promise<void> {
    try {
      const r = await sendBg('snapshot.get', {}, 8000);
      if (r?.snapshot) { this.snapshot = r.snapshot; await this.refreshContext(); this.runAnnotate(); }
    } catch { /* 未配对/未连接时静默 */ }
  }

  async refreshContext(): Promise<void> {
    if (!this.bundle) this.bundle = await loadBundle();
    const prefs = await getPrefs();
    const snap = this.snapshot ?? (await getSnapshot());
    this.prefs = prefs; this.snapshot = snap;
    const level = getLevelDef(this.bundle, prefs.level);
    // known 词表按 level 缓存
    if (!(this as any)._knownLevel || (this as any)._knownLevel !== level.id) {
      this.known = await loadKnown(level.id);
      (this as any)._knownLevel = level.id;
    }
    this.phrases = await loadPhrases();
    this.morph = await loadMorphMap();
    const inLib: RuntimeCtx['inLib'] = {};
    for (const w of Object.values(snap?.words || {}) as SnapshotWord[]) {
      inLib[w.lemma] = { stubborn: !!w.stubborn, mastery: w.mastery ?? 0, mutedUntilDay: w.mutedUntilDay ?? null };
    }
    this.ctx = {
      bundle: this.bundle, level, density: prefs.density, known: this.known,
      muted: new Set((prefs.mutedLemmas || []).map((l) => l.toLowerCase())),
      phrases: this.phrases, morph: this.morph,
      inLib, today: todayLocal(), prefs,
    };
  }

  runAnnotate(): void {
    try { this.annotator.annotateAll(); } catch (e) { console.warn('[ER] annotate failed', e); }
  }

  async rebuild(reloadSnapshot: boolean): Promise<void> {
    if (reloadSnapshot) {
      try { const r = await sendBg('snapshot.get', { force: true }, 8000); if (r?.snapshot) this.snapshot = r.snapshot; } catch { this.snapshot = await getSnapshot(); }
    }
    await this.refreshContext();
    this.runAnnotate();
  }

  private installObserver(): void {
    this.observer = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        if (m.type !== 'childList' || m.addedNodes.length === 0) continue;
        // 扩展自身 UI（译文面板/卡片注入内容）内部的变更不触发重标注，
        // 否则翻译面板的长文本会让自己在 1.2s 后被重标注清除（“面板闪没”）
        const t = m.target as Element | null;
        if (t && t.nodeType === 1 && ((t as HTMLElement).hasAttribute?.('data-er-ui') || t.parentElement?.closest?.('[data-er-ui]'))) continue;
        for (const n of Array.from(m.addedNodes)) {
          if (n.nodeType !== 1) continue;
          const el = n as HTMLElement;
          if (el.hasAttribute?.('data-er-ui') || el.closest?.('[data-er-ui]')) continue;
          if ((el.textContent || '').trim().length > 80) { relevant = true; break; }
        }
        if (relevant) break;
      }
      if (!relevant) return;
      if (this.reannotateTimer) clearTimeout(this.reannotateTimer);
      this.reannotateTimer = setTimeout(() => { this.runAnnotate(); }, 1200);
    });
    this.observer.observe(document.body, { childList: true, subtree: true });
  }

  private installFab(): void {
    // 「还原」为两态切换：还原 → 清空本页标注与面板；重新标注 → 恢复标注
    let cleared = false;
    this.ui.appendFab([
      { label: '译全文', title: '翻译本页全部英文段落', onClick: (btn) => void this.translateWholePage(btn) },
      {
        label: '还原', ghost: true, title: '清除本页翻译与标注（再点一次恢复标注）',
        onClick: (btn) => {
          this.cardCtl.close();
          this.ui.hideActionBar();
          if (!cleared) {
            this.annotator.resetAll();
            cleared = true;
            btn.textContent = '重新标注';
          } else {
            cleared = false;
            btn.textContent = '还原';
            this.runAnnotate();
          }
        },
      },
    ]);
  }

  private sourcePayload(): { source: { url: string; title: string | null; siteDomain: string; siteKey: string } } {
    return { source: { url: location.href, title: document.title || null, siteDomain: location.hostname, siteKey: location.hostname } };
  }

  private async ingestWord(params: { lemma: string; surface: string; kind: 'word' | 'phrase'; concept?: any; paragraph?: string; highlightSurface?: string }): Promise<{ status: string; errorCode?: string; exampleCount?: number; queuedId?: string }> {
    const ctx = this.ctx!;
    let example = null;
    if (params.paragraph) {
      const t = sentenceContaining(params.paragraph, params.highlightSurface || params.surface);
      example = t ? { sentenceText: t.text, highlightSurface: params.highlightSurface || params.surface, highlightStart: null, highlightLen: null, isTruncated: t.isTruncated } : null;
    }
    const payload: WordAddPayload & Record<string, any> = {
      lemma: params.lemma, surface: params.surface, kind: params.kind, level: ctx.level.id,
      concept: params.concept ?? null, example, ...this.sourcePayload(),
    };
    try {
      const res = await sendBg('ingest.word', payload, 20000);
      if (res.status === 'written') {
        this.ui.toast(res.exampleCount !== undefined ? `已加入生词库（例句 ${res.exampleCount} 条）` : '已加入生词库');
        void this.refreshSnapshotFromBg();
      } else if (res.status === 'queued') {
        this.ui.toast('已保存到暂存，桌面端连接后自动同步');
      } else {
        this.ui.toast(`保存失败：${res.errorCode || '未知错误'}`, 'warn');
      }
      return res;
    } catch (e: any) {
      this.ui.toast(`保存失败：${e?.message || e}`, 'warn');
      return { status: 'failed', errorCode: e?.code };
    }
  }

  private async ingestSentence(text: string, translation?: { text: string; source: string } | null): Promise<void> {
    const ctx = this.ctx!;
    try {
      await sendBg('ingest.sentence', {
        text, translation: translation?.text ?? null, translationSource: translation?.source ?? null, level: ctx.level.id,
        ...this.sourcePayload(),
      }, 20000).then((res: any) => {
        if (res.status === 'written') { this.ui.toast('已收录难句'); void this.refreshSnapshotFromBg(); }
        else if (res.status === 'queued') this.ui.toast('已保存到暂存，桌面端连接后自动同步');
        else this.ui.toast(`收录失败：${res.errorCode || '未知错误'}`, 'warn');
      });
    } catch (e: any) { this.ui.toast(`收录失败：${e?.message || e}`, 'warn'); }
  }

  private buildWordCard(opts: {
    lemma: string; surface: string; kind: 'word' | 'phrase'; rect: DOMRect;
    paragraph?: string; entry?: SnapshotWord | null; lex?: any; mode?: 'preview' | 'pinned';
  }): HTMLElement {
    const { lemma, surface, kind, rect, paragraph } = opts;
    const entry = opts.entry ?? null;
    const lex = opts.lex ?? null;
    const card = h('div', { class: 'er-card' });
    const head = h('div', { class: 'er-card-head' }, [
      h('div', {}, [
        h('span', { class: 'er-lemma', text: kind === 'phrase' ? lemma : surface || lemma }),
        (entry?.phonetic || lex?.ipa) ? h('span', { class: 'er-phonetic', text: entry?.phonetic || lex?.ipa }) : null,
      ]),
      h('div', { class: 'er-badges' }, [
        h('span', { class: 'er-badge', text: kind === 'phrase' ? '短语' : (entry?.pos || lex?.pos || '单词') }),
        entry ? h('span', { class: `er-badge ${entry.stubborn ? 'warn' : 'lib'}`, text: entry.stubborn ? '顽固词' : `已入库 · 掌握度 ${entry.mastery}` }) : null,
        entry ? h('span', { class: 'er-badge', text: `例句 ${entry.exampleCount}` }) : h('span', { class: 'er-badge', text: '未入库' }),
      ]),
    ]);
    const body = h('div', { class: 'er-body' });
    const meaningEl = h('div', { class: 'er-meaning', text: entry?.meaning || lex?.meaningZh || '内置词库未收录' });
    const subEl = h('div', { class: 'er-sub', text: entry?.meaning ? '释义来自你的词库' : (lex ? '释义来自内置数据包（离线可用）' : '内置词库未收录 · 单击固定后可用 AI 释义（需桌面端）') });
    body.appendChild(meaningEl); body.appendChild(subEl);
    if (paragraph) {
      // 例句只展示单词所在的那个句子（预览与固定卡一致）
      const s = sentenceContaining(paragraph, surface);
      if (s) body.appendChild(h('div', { class: 'er-example', text: s.text }));
    }
    card.appendChild(head); card.appendChild(body);
    // 预览态：无操作按钮（保持精简，固定后才有完整操作）
    if (opts.mode === 'preview') return card;
    const actions = h('div', { class: 'er-actions' });
    const close = () => this.cardCtl.close();
    // 「不再标注」：已会的词直接从页面标注中移除，动态收窄生词范围（本地生效、随时可恢复）
    const mutedSet = this.ctx?.muted ?? new Set<string>();
    const isMuted = mutedSet.has(lemma.toLowerCase());
    const muteBtn = h('button', { class: 'er-btn', text: isMuted ? '恢复标注' : '不再标注' });
    muteBtn.addEventListener('click', async () => {
      const cur = await getPrefs();
      const next = new Set((cur.mutedLemmas || []).map((l) => l.toLowerCase()));
      if (next.has(lemma.toLowerCase())) {
        next.delete(lemma.toLowerCase());
        this.ui.toast(`已恢复标注「${lemma}」`);
      } else {
        next.add(lemma.toLowerCase());
        this.ui.toast(`「${lemma}」已不再标注（其他页面同样生效，可在此恢复）`);
      }
      await setPrefs({ mutedLemmas: [...next] });
      if (this.ctx) this.ctx.muted = next;
      close();
      this.runAnnotate();
    });
    actions.appendChild(muteBtn);
    // AI 释义
    const aiBtn = h('button', { class: 'er-btn', text: 'AI 释义' });
    aiBtn.addEventListener('click', async () => {
      aiBtn.disabled = true; aiBtn.textContent = '生成中…';
      try {
        const res = await sendBg<{ status: string; data?: AiWordMeaningsData; error?: string; errorCode?: string }>('ai.meanings', {
          level: this.ctx?.level.id || 'L2', items: [{ lemma, kind, context: paragraph ? paragraph.slice(0, 200) : null }],
        }, 28000);
        const item = res.data?.items?.[0];
        if (item?.meaningZh) {
          meaningEl.textContent = item.meaningZh;
          if (item.ipa) { const ph = head.querySelector('.er-phonetic'); if (ph) ph.textContent = item.ipa; else head.querySelector('div')?.appendChild(h('span', { class: 'er-phonetic', text: item.ipa })); }
          if (item.pos) { const b = head.querySelector('.er-badge'); if (b) b.textContent = item.pos; }
          subEl.textContent = `AI 生成（${String(res.data?.status || 'done')}）`;
          (aiBtn as any).dataset.concept = JSON.stringify({ phonetic: item.ipa || null, pos: item.pos || null, meaningZh: item.meaningZh, meaningSource: 'ai' });
          this.ui.toast('AI 释义已生成，可点击收藏保存');
        } else {
          this.ui.toast(res.errorCode === 'ER-1011' ? 'AI 释义需启动桌面端并在 设置 → AI 模型 中配置' : `AI 释义失败：${res.error || res.errorCode || '未知'}`, 'warn');
        }
      } catch (e: any) {
        this.ui.toast(e?.code === 'ER-1011' ? 'AI 释义需启动桌面端并在 设置 → AI 模型 中配置' : `AI 释义失败：${e?.message || e}`, 'warn');
      }
      aiBtn.disabled = false; aiBtn.textContent = 'AI 释义';
    });
    actions.appendChild(aiBtn);
    if (!entry) {
      const saveBtn = h('button', { class: 'er-btn primary', text: '收藏生词' });
      saveBtn.addEventListener('click', async () => {
        saveBtn.disabled = true;
        const conceptStr = (aiBtn as any).dataset.concept;
        const concept = conceptStr ? JSON.parse(conceptStr) : (lex ? { phonetic: lex.ipa ?? null, pos: lex.pos ?? null, meaningZh: lex.meaningZh, meaningSource: 'data_pack' } : null);
        const r = await this.ingestWord({ lemma, surface, kind, concept, paragraph, highlightSurface: surface });
        saveBtn.disabled = false;
        if (r.status !== 'failed') close();
      });
      actions.appendChild(saveBtn);
    } else {
      const addExBtn = h('button', { class: 'er-btn primary', text: '添加例句' });
      addExBtn.addEventListener('click', async () => {
        if (!paragraph) { this.ui.toast('未找到可保存的例句', 'warn'); return; }
        addExBtn.disabled = true;
        const r = await this.ingestWord({ lemma, surface, kind, concept: null, paragraph, highlightSurface: surface });
        addExBtn.disabled = false;
        if (r.status !== 'failed') close();
      });
      actions.appendChild(addExBtn);
    }
    const closeBtn = h('button', { class: 'er-btn', text: '关闭' });
    closeBtn.addEventListener('click', close);
    actions.appendChild(closeBtn);
    card.appendChild(actions);
    return card;
  }

  private findSnapshotWord(lemma: string): SnapshotWord | null {
    for (const w of Object.values(this.snapshot?.words || {}) as SnapshotWord[]) {
      if (w.lemma === lemma) return w;
    }
    return null;
  }

  /** 悬浮预览卡：立即渲染骨架，lexicon.lookup 返回后（seq 仍有效时）填充 */
  private showPreviewCard(target: WordTarget, seq: number): void {
    if (!this.cardCtl.isCurrent(seq)) return;
    const paragraph = target.para === document.body ? undefined : extractParagraphText(target.para).replace(/\s+/g, ' ').trim();
    const card = this.buildWordCard({
      lemma: target.lemma, surface: target.surface, kind: target.kind, rect: target.anchor,
      paragraph, entry: this.findSnapshotWord(target.lemma), lex: null, mode: 'preview',
    });
    if (!this.cardCtl.isCurrent(seq)) return;
    this.ui.showCard(card, target.anchor);
    // 查询骨架：词条未入库时先显示「查询中…」，lookup 返回后填充（isCurrent 校验防串卡）
    const skMeaning = card.querySelector('.er-meaning') as HTMLElement | null;
    if (skMeaning && !this.findSnapshotWord(target.lemma)?.meaning) skMeaning.textContent = '查询中…';
    void (async () => {
      let lex: any = null;
      try { lex = await sendBg('lexicon.lookup', { lemma: target.lemma }, 5000); } catch { lex = null; }
      if (!this.cardCtl.isCurrent(seq)) return;
      const meaningEl = card.querySelector('.er-meaning') as HTMLElement | null;
      const subEl = card.querySelector('.er-sub') as HTMLElement | null;
      const entry = this.findSnapshotWord(target.lemma);
      if (meaningEl && !entry?.meaning) {
        meaningEl.textContent = lex?.meaningZh || '内置词库未收录';
        if (subEl) subEl.textContent = lex ? '释义来自内置数据包（离线可用）' : '内置词库未收录 · 单击固定后可用 AI 释义（需桌面端）';
      }
      const ph = card.querySelector('.er-phonetic');
      if (lex?.ipa && !ph) {
        const headEl = card.querySelector('.er-card-head')?.querySelector('div');
        headEl?.appendChild(h('span', { class: 'er-phonetic', text: lex.ipa }));
      }
    })();
  }

  private async openWordCard(lemma: string, surface: string, kind: 'word' | 'phrase', para: HTMLElement, rect: DOMRect): Promise<void> {
    if (!lemma) return;
    const paragraph = para === document.body ? undefined : extractParagraphText(para).replace(/\s+/g, ' ').trim();
    const entry = this.findSnapshotWord(lemma);
    let lex: any = null;
    if (!entry?.meaning) {
      try { lex = await sendBg('lexicon.lookup', { lemma }, 5000); } catch { lex = null; }
    }
    const card = this.buildWordCard({ lemma, surface, kind, rect, paragraph, entry, lex, mode: 'pinned' });
    this.ui.showCard(card, rect);
  }

  async queryWord(surface: string, sentence: string, rect: DOMRect): Promise<void> {
    const ctx = this.ctx!;
    const isPhrase = /\s/.test(surface.trim());
    const lemma = isPhrase ? surface.toLowerCase().replace(/\s+/g, ' ') : lemmatize(surface, ctx.morph);
    this.cardCtl.pinTarget({ annId: lemma, lemma, surface, kind: isPhrase ? 'phrase' : 'word', para: document.body, anchor: rect });
    void sentence;
  }

  async collectWord(surface: string, sentence: string): Promise<void> {
    const ctx = this.ctx!;
    const isPhrase = /\s/.test(surface.trim());
    const lemma = isPhrase ? surface.toLowerCase().replace(/\s+/g, ' ') : lemmatize(surface, ctx.morph);
    let lex: any = null;
    try { lex = await sendBg('lexicon.lookup', { lemma }, 5000); } catch { lex = null; }
    const concept = lex ? { phonetic: lex.ipa ?? null, pos: lex.pos ?? null, meaningZh: lex.meaningZh, meaningSource: 'data_pack' } : null;
    await this.ingestWord({ lemma, surface, kind: isPhrase ? 'phrase' : 'word', concept, paragraph: sentence, highlightSurface: surface });
  }

  async translateSelection(text: string, rect: DOMRect): Promise<void> {
    const card = h('div', { class: 'er-card', style: { width: '360px' } });
    const body = h('div', { class: 'er-body' }, [
      h('div', { class: 'er-en', text: text.length > 160 ? `${text.slice(0, 160)}…` : text }),
      h('div', { class: 'er-meaning' }, [h('span', { class: 'er-spinner' }), '正在翻译…']),
    ]);
    card.appendChild(body);
    this.ui.showCard(card, rect, 360);
    try {
      const res = await sendBg('trans.translate', { texts: [text], mode: 'manual', siteKey: location.hostname }, 20000);
      const tr = res.translations?.[0];
      body.innerHTML = '';
      body.appendChild(h('div', { class: 'er-en', text: text.length > 200 ? `${text.slice(0, 200)}…` : text }));
      if (tr?.translated) {
        body.appendChild(h('div', { class: 'er-meaning', text: tr.translated }));
        body.appendChild(h('div', { class: 'er-sub', text: `来源：${res.providerUsed || '缓存'}` }));
      } else {
        body.appendChild(h('div', { class: 'er-meaning', style: { color: '#b91c1c', fontSize: '13px' }, text: `翻译失败：${tr?.error || res.message || '通道不可用'}` }));
      }
    } catch (e: any) {
      body.innerHTML = '';
      body.appendChild(h('div', { class: 'er-meaning', style: { color: '#b91c1c', fontSize: '13px' }, text: `翻译失败：${e?.message || e}` }));
    }
    const actions = h('div', { class: 'er-actions' });
    const close = h('button', { class: 'er-btn', text: '关闭' });
    close.addEventListener('click', () => this.cardCtl.close());
    actions.appendChild(close);
    card.appendChild(actions);
  }

  collectSentence(text: string, _rect: DOMRect): void {
    void this.ingestSentence(text);
  }

  private renderStructure(container: HTMLElement, s: Structure): void {
    container.innerHTML = '';
    const wrap = h('div', { class: 'er-struct' });
    wrap.appendChild(h('div', {}, [h('span', { class: 'label', text: '主干：' }), s.spine || '—']));
    if (s.clauses?.length) {
      wrap.appendChild(h('div', { class: 'label', text: '从句' }));
      const ul = h('ul');
      for (const c of s.clauses) ul.appendChild(h('li', { text: `[${c.type}] ${c.text}${c.note ? ` —— ${c.note}` : ''}` }));
      wrap.appendChild(ul);
    }
    if (s.modifiers?.length) {
      wrap.appendChild(h('div', { class: 'label', text: '修饰关系' }));
      const ul = h('ul');
      for (const m of s.modifiers) ul.appendChild(h('li', { text: `${m.text} → ${m.target}${m.note ? `（${m.note}）` : ''}` }));
      wrap.appendChild(ul);
    }
    if (s.notes?.length) {
      wrap.appendChild(h('div', { class: 'label', text: '难点提示' }));
      const ul = h('ul');
      for (const n of s.notes) ul.appendChild(h('li', { text: n }));
      wrap.appendChild(ul);
    }
    if (s.tags?.length) {
      const tags = h('div');
      for (const t of s.tags) tags.appendChild(h('span', { class: 'tag', text: t }));
      wrap.appendChild(tags);
    }
    container.appendChild(wrap);
  }

  private async requestStructure(text: string, translation: string | null, target: HTMLElement): Promise<void> {
    target.innerHTML = '';
    target.appendChild(h('div', { class: 'er-meta' }, [h('span', { class: 'er-spinner' }), '正在拆解句子结构…']));
    try {
      const res = await sendBg<{ status: string; data?: AiSentenceStructureData; error?: string; errorCode?: string }>('ai.structure', {
        level: this.ctx?.level.id || 'L2', text, translation,
      }, 30000);
      const data = res.data;
      if (data?.structure) this.renderStructure(target, data.structure);
      else {
        target.innerHTML = '';
        const code = res.errorCode || data?.errorCode;
        const msg = code === 'ER-1011' ? '桌面端未配置 AI 模型（设置 → AI 模型）' : (res.error || data?.message || '拆解失败');
        target.appendChild(h('div', { class: 'er-sub', style: { color: '#b91c1c' }, text: msg }));
      }
    } catch (e: any) {
      target.innerHTML = '';
      target.appendChild(h('div', { class: 'er-sub', style: { color: '#b91c1c' }, text: `拆解失败：${e?.message || e}` }));
    }
  }

  private structureCard(text: string, rect: DOMRect, translation: string | null = null): void {
    const card = h('div', { class: 'er-card', style: { width: '400px' } });
    const body = h('div', { class: 'er-body' });
    body.appendChild(h('div', { class: 'er-example', text: text.length > 240 ? `${text.slice(0, 240)}…` : text }));
    const target = h('div');
    body.appendChild(target);
    const actions = h('div', { class: 'er-actions' });
    const close = h('button', { class: 'er-btn', text: '关闭' });
    close.addEventListener('click', () => this.cardCtl.close());
    actions.appendChild(close);
    card.appendChild(body); card.appendChild(actions);
    this.ui.showCard(card, rect, 400);
    void this.requestStructure(text, translation, target);
  }

  structureSelection(text: string, rect: DOMRect): void {
    this.structureCard(text, rect, null);
  }

  private async showSentenceDetail(item: SentenceItem, para: HTMLElement, panels: HTMLElement[], sid?: string): Promise<void> {
    // 同段已有难句面板时移除旧的
    for (const p of panels) p.remove();
    panels.length = 0;
    // active 下划线：先清掉旧的，再高亮当前句（关闭面板时移除）
    para.querySelectorAll('.er-sent-ann.er-sent-active').forEach((s) => s.classList.remove('er-sent-active'));
    const activeSpans: HTMLElement[] = sid
      ? Array.from(para.querySelectorAll<HTMLElement>(`.er-sent-ann[data-er-sid="${sid}"]`))
      : [];
    activeSpans.forEach((s) => s.classList.add('er-sent-active'));
    const clearActive = () => activeSpans.forEach((s) => s.classList.remove('er-sent-active'));
    const panel = document.createElement('div');
    panel.className = 'er-panel'; panel.setAttribute('data-er-ui', 'panel');
    const loading = document.createElement('div');
    const sp = document.createElement('span'); sp.className = 'er-spinner'; loading.appendChild(sp);
    loading.appendChild(document.createTextNode('正在获取译文…'));
    panel.appendChild(loading);
    para.insertAdjacentElement('afterend', panel);
    panels.push(panel);

    let translation: string | null = null;
    let provider: string | null = null;
    let remaining = 3;
    const structTarget = document.createElement('div');
    const renderBase = () => {
      panel.innerHTML = '';
      // 面板顶部显式提示：当前句（与下划线文本一致）
      const cur = document.createElement('div'); cur.className = 'er-sub'; cur.textContent = '当前句';
      panel.appendChild(cur);
      const en = document.createElement('div'); en.className = 'er-en'; en.textContent = item.text;
      panel.appendChild(en);
      const zh = document.createElement('div'); zh.className = 'er-zh';
      if (translation) zh.textContent = translation;
      else { const e = document.createElement('span'); e.className = 'er-err'; e.textContent = '译文暂不可用'; zh.appendChild(e); }
      panel.appendChild(zh);
      const meta = document.createElement('div'); meta.className = 'er-meta';
      const info = document.createElement('span');
      info.textContent = `难句分 ${item.score}${item.features.length ? ` · ${item.features.join('/')}` : ''}${provider ? ` · 译文来源 ${provider}` : ''}`;
      meta.appendChild(info);
      const aiBtn = document.createElement('button'); aiBtn.type = 'button'; aiBtn.className = 'er-btn primary'; aiBtn.textContent = 'AI 拆解';
      aiBtn.addEventListener('click', () => void this.requestStructure(item.text, translation, structTarget));
      meta.appendChild(aiBtn);
      const collect = document.createElement('button'); collect.type = 'button'; collect.className = 'er-btn'; collect.textContent = '收句';
      collect.addEventListener('click', () => void this.ingestSentence(item.text, translation ? { text: translation, source: provider || 'translate' } : null));
      meta.appendChild(collect);
      const close = document.createElement('button'); close.type = 'button'; close.className = 'er-btn'; close.textContent = '关闭';
      close.addEventListener('click', () => { clearActive(); panel.remove(); const idx = panels.indexOf(panel); if (idx >= 0) panels.splice(idx, 1); });
      meta.appendChild(close);
      panel.appendChild(meta);
      panel.appendChild(structTarget);
    };
    renderBase();
    try {
      const res = await sendBg('trans.translate', { texts: [item.text], mode: 'manual', siteKey: location.hostname }, 20000);
      const tr = res.translations?.[0];
      if (tr?.translated) { translation = tr.translated; provider = res.providerUsed || 'cache'; }
      remaining = 0;
    } catch { remaining = 0; }
    if (remaining === 0 && panel.isConnected) renderBase();
  }

  private async translateWholePage(btn: HTMLButtonElement): Promise<void> {
    btn.disabled = true; btn.textContent = '翻译中…';
    try {
      const paras = findParagraphs(document.body);
      const texts = paras.map((p) => extractParagraphText(p).replace(/\s+/g, ' ').trim()).filter((t) => t.length >= 20 && /[A-Za-z]{3,}/.test(t));
      if (texts.length === 0) { this.ui.toast('本页未找到英文段落'); return; }
      const unique = Array.from(new Set(texts));
      const res = await sendBg('trans.translate', { texts: unique, mode: 'batch', siteKey: location.hostname }, 60000);
      let shown = 0;
      const map = new Map<string, string>();
      for (const t of res.translations || []) if (t.translated) map.set(t.text, t.translated);
      for (const p of paras) {
        const raw = extractParagraphText(p).replace(/\s+/g, ' ').trim();
        const zh = map.get(raw);
        if (!zh) continue;
        let panel = p.nextElementSibling as HTMLElement | null;
        if (!panel || !panel.classList?.contains('er-panel')) {
          panel = document.createElement('div'); panel.className = 'er-panel'; panel.setAttribute('data-er-ui', 'panel');
          const zhEl = document.createElement('div'); zhEl.className = 'er-zh'; zhEl.textContent = zh; panel.appendChild(zhEl);
          const meta = document.createElement('div'); meta.className = 'er-meta';
          const src = document.createElement('span'); src.textContent = `来源：${res.providerUsed || '缓存'}`; meta.appendChild(src);
          const close = document.createElement('button'); close.type = 'button'; close.className = 'er-btn'; close.textContent = '收起';
          close.addEventListener('click', () => panel!.remove()); meta.appendChild(close);
          panel.appendChild(meta);
          p.insertAdjacentElement('afterend', panel);
        }
        shown += 1;
      }
      this.ui.toast(shown > 0 ? `已翻译 ${shown} 段${res.status !== 'ok' ? '（部分段落失败）' : ''}` : `翻译失败：${res.message || '通道不可用'}`, shown > 0 ? 'info' : 'warn');
    } catch (e: any) {
      this.ui.toast(`翻译失败：${e?.message || e}`, 'warn');
    } finally {
      btn.disabled = false; btn.textContent = '译全文';
    }
  }
}

export async function bootstrap(): Promise<void> {
  const w = window as any;
  if (w.__ER_BOOTSTRAPPED__) return;
  w.__ER_BOOTSTRAPPED__ = true;
  if (window.top !== window) return;
  const app = new ContentApp();
  await app.init();
}