import { API_PATHS, ER, MUTATION_SETTING_WHITELIST, type WordAddPayload, type SentenceAddPayload, type SourcePayload } from '@er/shared';
import { claimPair, revokePair, mapPairError } from './pairing';
import { apiFetch, discoverAndCheck, getConnState } from './connection';
import { pullSnapshot } from './snapshot-service';
import { translateTexts, getProviderHealth } from './translate/service';
import { submitMutationImmediate, drainOutbox, retryFailed, outboxSummary } from './outbox-sync';
import { aiWordMeanings, aiSentenceStructure } from './ai-client';
import { getPrefs, setPrefs, markDirty } from '@/src/store/settings';
import { lookupLexicon } from '@/src/pack/loader';
import { listOutbox, deleteOutboxFailed } from '@/src/store/outbox';
import { getDiagnostics, exportDiagnostics } from './diagnostics';
import { cleanupExpiredTranslations, clearTranslations, transCacheStats } from '@/src/store/trans-cache';
import { clearAllExtensionData } from '@/src/store/idb';

export interface MsgRequest { v?: number; type: string; reqId?: string; payload?: any }
export interface MsgResponse { reqId?: string; ok: boolean; data?: any; error?: { code: string; message: string } }

const uuid = () => (crypto.randomUUID ? crypto.randomUUID() : `id-${Date.now()}-${Math.random().toString(36).slice(2)}`);

function normalizeSource(payload: any): SourcePayload | null {
  const url = payload?.source?.url || payload?.url;
  if (!url) return null;
  let siteDomain = payload?.source?.siteDomain || payload?.siteDomain;
  if (!siteDomain) { try { siteDomain = new URL(url).hostname; } catch { siteDomain = ''; } }
  return { url, title: payload?.source?.title || payload?.title || null, siteDomain, siteKey: payload?.source?.siteKey || payload?.siteKey || siteDomain || null };
}

async function handleIngestWord(p: any): Promise<any> {
  const surface: string = String(p.surface || p.lemma || '').trim();
  const lemma: string = String(p.lemma || surface).trim().toLowerCase();
  if (!lemma) throw Object.assign(new Error('缺少 lemma'), { code: ER.VALIDATION_FAILED });
  let concept = p.concept || null;
  if (!concept) {
    const lex = await lookupLexicon(lemma);
    if (lex) concept = { phonetic: lex.ipa ?? null, pos: lex.pos ?? null, meaningZh: lex.meaningZh, meaningSource: 'data_pack' };
  }
  const example = p.example
    ? {
        sentenceText: p.example.sentenceText,
        highlightSurface: p.example.highlightSurface ?? surface,
        highlightStart: p.example.highlightStart ?? null,
        highlightLen: p.example.highlightLen ?? null,
        isTruncated: !!p.example.isTruncated,
        prevSentence: p.example.prevSentence ?? null,
      }
    : null;
  const body: WordAddPayload = { lemma, surface, kind: p.kind === 'phrase' ? 'phrase' : 'word', level: p.level || 'L2', concept, example, source: normalizeSource(p) };
  const queueId = p.queueId || uuid();
  return { ...(await submitMutationImmediate('word.add', body, queueId)), queueId };
}

async function handleIngestSentence(p: any): Promise<any> {
  const text = String(p.text || '').trim();
  if (!text) throw Object.assign(new Error('缺少句子文本'), { code: ER.VALIDATION_FAILED });
  const body: SentenceAddPayload = {
    text, translation: p.translation ?? null, translationSource: p.translationSource ?? null, translationLang: p.translationLang ?? 'zh-CN',
    prevSentence: p.prevSentence ?? null, level: p.level || 'L2', structure: null, structureStatus: 'none',
    source: normalizeSource(p),
  };
  const queueId = p.queueId || uuid();
  return { ...(await submitMutationImmediate('sentence.add', body, queueId)), queueId };
}

async function route(req: MsgRequest): Promise<any> {
  const p = req.payload || {};
  switch (req.type) {
    case 'conn.state': return await getConnState();
    case 'conn.refresh': return await discoverAndCheck(true);
    case 'pair.claim': {
      const r = await claimPair(String(p.code || ''));
      if (!r.ok) throw Object.assign(new Error(mapPairError(r.error)), { code: r.error });
      return r;
    }
    case 'pair.revoke': await revokePair(); return { ok: true };
    case 'snapshot.get': return await pullSnapshot(!!p.force);
    case 'trans.translate': {
      const r = await translateTexts({ texts: Array.isArray(p.texts) ? p.texts : [], targetLang: p.targetLang, mode: p.mode, siteKey: p.siteKey });
      return r;
    }
    case 'trans.status': return await getProviderHealth();
    case 'trans.cacheStats': return await transCacheStats();
    case 'trans.cacheClear': return { removed: await clearTranslations() };
    case 'trans.cacheCleanup': return { removed: await cleanupExpiredTranslations() };
    case 'ingest.word': return await handleIngestWord(p);
    case 'ingest.sentence': return await handleIngestSentence(p);
    case 'ingest.undo': {
      const target = p.targetQueueId || p.targetMutationId;
      if (!target) throw Object.assign(new Error('缺少 targetQueueId'), { code: ER.VALIDATION_FAILED });
      const queueId = uuid();
      return await submitMutationImmediate('undo', { targetMutationId: target }, queueId);
    }
    case 'outbox.summary': return await outboxSummary();
    case 'outbox.list': return await listOutbox(Number(p.limit) || 100);
    case 'outbox.drain': return await drainOutbox();
    case 'outbox.retry': await retryFailed(p.ids); return await outboxSummary();
    case 'outbox.delete': if (p.id) await deleteOutboxFailed(String(p.id)); return await outboxSummary();
    case 'ai.meanings': {
      const r = await aiWordMeanings({ level: p.level || 'L2', items: p.items || [] });
      return { ...r };
    }
    case 'ai.structure': {
      const r = await aiSentenceStructure({ level: p.level || 'L2', text: p.text, translation: p.translation ?? null });
      return { ...r };
    }
    case 'ai.status': {
      const res = await apiFetch(API_PATHS.aiStatus);
      return res.ok ? res.json.data : { available: false, error: res.error?.message };
    }
    case 'settings.update': {
      const key = String(p.key || '');
      if (!(MUTATION_SETTING_WHITELIST as readonly string[]).includes(key)) {
        throw Object.assign(new Error('该设置项不允许从扩展修改'), { code: ER.VALIDATION_FAILED });
      }
      if (key === 'level.current') await setPrefs({ level: String(p.value) });
      if (key === 'annotation.density') await setPrefs({ density: p.value });
      if (key === 'annotation.boldMode') await setPrefs({ boldMode: p.value });
      await markDirty(key);
      const queueId = uuid();
      const r = await submitMutationImmediate('setting.set', { key, value: p.value }, queueId);
      return { ...r, local: await getPrefs() };
    }
    case 'prefs.get': return await getPrefs();
    case 'prefs.set': {
      const allowed: Record<string, unknown> = {};
      for (const k of ['displayMode', 'offlineMode', 'annotateEnabled', 'annotateSentences', 'density', 'level', 'boldMode']) {
        if (k in p) allowed[k] = p[k];
      }
      return await setPrefs(allowed as any);
    }
    case 'lexicon.lookup': return await lookupLexicon(String(p.lemma || ''));
    case 'diagnostics.get': return await getDiagnostics();
    case 'diagnostics.export': return await exportDiagnostics();
    case 'data.clearLocal': await clearAllExtensionData(!!p.keepPairing); return { cleared: true };
    case 'ping': return { pong: true, at: Date.now() };
    default:
      throw Object.assign(new Error(`未知消息类型 ${req.type}`), { code: ER.VALIDATION_FAILED });
  }
}

export function registerRouter(): void {
  chrome.runtime.onMessage.addListener((msg: MsgRequest, _sender, sendResponse) => {
    if (!msg || typeof msg !== 'object' || typeof msg.type !== 'string' || !msg.reqId) return false;
    if (msg.v !== undefined && msg.v !== 1) {
      sendResponse({ reqId: msg.reqId, ok: false, error: { code: ER.VALIDATION_FAILED, message: '协议版本不支持' } } as MsgResponse);
      return false;
    }
    route(msg).then((data) => {
      sendResponse({ reqId: msg.reqId, ok: true, data } as MsgResponse);
    }).catch((e: any) => {
      sendResponse({ reqId: msg.reqId, ok: false, error: { code: e?.code || ER.INTERNAL, message: String(e?.message || e) } } as MsgResponse);
    });
    return true; // 异步响应
  });
}