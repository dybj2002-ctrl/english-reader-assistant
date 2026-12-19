// 熔断器 + 通道顺序回退 + 缓存 + 分批 + 重试（架构 §8.2）
import { sha256Hex, translationCacheKey, type Density } from '@er/shared';
import type { PackChannel } from '@/src/pack/packs';
import { loadChannels } from '@/src/pack/loader';
import { getCachedTranslations, putCachedTranslation } from '@/src/store/trans-cache';
import { ensureConnected, apiFetch, getConnState } from '../connection';
import { getPrefs } from '@/src/store/settings';
import { createProvider, ProviderError, type TranslationProvider } from './providers';
import { API_PATHS } from '@er/shared';

interface BreakerState { failures: number; until: number; lastError?: string; lastSuccess?: number }
const BREAKER_KEY = 'er.breakers';

async function getBreakers(): Promise<Record<string, BreakerState>> {
  const area = chrome.storage.session ?? chrome.storage.local;
  const v = await area.get(BREAKER_KEY);
  return (v[BREAKER_KEY] as Record<string, BreakerState>) || {};
}
async function saveBreakers(b: Record<string, BreakerState>): Promise<void> {
  const area = chrome.storage.session ?? chrome.storage.local;
  await area.set({ [BREAKER_KEY]: b });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function chunkTexts(texts: string[], maxItems: number, maxChars: number): Array<{ indices: number[]; texts: string[] }> {
  const out: Array<{ indices: number[]; texts: string[] }> = [];
  let curIdx: number[] = [], curTxt: string[] = [], curChars = 0;
  texts.forEach((t, i) => {
    if (curIdx.length > 0 && (curIdx.length >= maxItems || curChars + t.length > maxChars)) {
      out.push({ indices: curIdx, texts: curTxt });
      curIdx = []; curTxt = []; curChars = 0;
    }
    curIdx.push(i); curTxt.push(t); curChars += t.length;
  });
  if (curIdx.length > 0) out.push({ indices: curIdx, texts: curTxt });
  return out;
}

const providerCache = new Map<string, TranslationProvider>();
function providerFor(cfg: PackChannel): TranslationProvider {
  let p = providerCache.get(cfg.id);
  // 配置可能热更新，简单起见按 endpoint 判定缓存
  if (!p) { p = createProvider(cfg); providerCache.set(cfg.id, p); }
  return p;
}

export interface TranslateResponseData {
  status: 'ok' | 'degraded' | 'failed' | 'aborted';
  translations: Array<{ index: number; text: string; translated: string | null; error?: string; errorCode?: 'ER-2001' | 'ER-2002' | 'ER-2003' | 'ER-2004' }>;
  providerUsed: string | null;
  cachedCount: number;
  networkCount: number;
  message?: string;
}

export interface TranslateRequest {
  texts: string[];
  targetLang?: string;
  mode?: 'paragraph' | 'batch' | 'manual';
  siteKey?: string;
}

export async function translateTexts(req: TranslateRequest, signal?: AbortSignal): Promise<TranslateResponseData> {
  const texts = req.texts.map((t) => t.trim()).filter((t) => t.length > 0);
  const targetLang = req.targetLang || 'zh-CN';
  const result: TranslateResponseData = { status: 'ok', translations: [], providerUsed: null, cachedCount: 0, networkCount: 0 };
  if (texts.length === 0) return result;

  const channels = await loadChannels();
  const enabled = channels.channels.filter((c) => c.enabled !== false).sort((a, b) => (a.priority ?? 9) - (b.priority ?? 9));
  const prefs = await getPrefs();

  if (prefs.offlineMode) {
    // 离线模式：仅缓存命中
    const keys = texts.map((t, i) => translationCacheKey(enabled[0]?.id || 'google-gtx', targetLang, t));
    const cache = await getCachedTranslations(keys);
    result.translations = texts.map((t, i) => {
      const hit = cache.get(keys[i]);
      if (hit) { result.cachedCount += 1; return { index: i, text: t, translated: hit.translatedText }; }
      return { index: i, text: t, translated: null, error: '离线模式：缓存未命中', errorCode: 'ER-2004' as const };
    });
    result.status = result.translations.some((x) => x.translated) ? (result.translations.every((x) => x.translated) ? 'ok' : 'degraded') : 'failed';
    return result;
  }

  let remaining = texts.map((_, i) => i);
  const translated: Array<string | null> = texts.map(() => null);
  const errors: Array<{ code: string; message: string } | null> = texts.map(() => null);
  let lastProvider: string | null = null;
  let anyCache = false;

  for (const ch of enabled) {
    if (remaining.length === 0 || signal?.aborted) break;
    // 1) 该通道缓存命中检查
    const keys = remaining.map((i) => translationCacheKey(ch.id, targetLang, texts[i]));
    const cache = await getCachedTranslations(keys);
    const misses: number[] = [];
    remaining.forEach((i, k) => {
      const hit = cache.get(keys[k]);
      if (hit) { translated[i] = hit.translatedText; result.cachedCount += 1; anyCache = true; }
      else misses.push(i);
    });
    if (misses.length === 0) { lastProvider = lastProvider || ch.id; remaining = []; break; }

    // 2) 熔断检查
    const breakers = await getBreakers();
    const br = breakers[ch.id];
    if (br && Date.now() < br.until && !(br.failures === 1 && ch.priority === 1 && Date.now() - br.until > -1000 && br.until > Date.now())) {
      misses.forEach((i) => { /* 冷却中：留给下一通道 */ });
      continue;
    }
    // 3) 分批请求（每批先尝试合并，解析失败退化为逐条）
    const batches = chunkTexts(misses.map((i) => texts[i]), channels.batch.maxItems, channels.batch.maxChars);
    const provider = providerFor(ch);
    let chFailed = false;
    for (const batch of batches) {
      if (signal?.aborted) break;
      const batchGlobalIdx = batch.indices.map((local) => misses[local]);
      let got: string[] | null = null;
      let lastErr: ProviderError | null = null;
      const attempts = channels.retry.maxRetries + 1;
      for (let attempt = 0; attempt < attempts && !got; attempt++) {
        try {
          got = batch.texts.length === 1
            ? await provider.translate(batch.texts, targetLang, { signal })
            : await tryTranslateBatch(provider, batch.texts, targetLang, signal);
          if (!got || got.length !== batch.texts.length) throw new ProviderError('parse', '译文数量不匹配');
        } catch (e: any) {
          const pe = e instanceof ProviderError ? e : new ProviderError('network', String(e?.message || e));
          lastErr = pe;
          if (pe.kind === 'aborted' || !pe.retryable) break;
          if (attempt < attempts - 1) await sleep(Math.min(channels.retry.backoffMs[attempt] ?? 500, channels.retry.maxBackoffMs));
        }
      }
      if (got) {
        got.forEach((txt, k) => {
          const gi = batchGlobalIdx[k];
          translated[gi] = txt;
          result.networkCount += 1;
          void putCachedTranslation({
            key: translationCacheKey(ch.id, targetLang, texts[gi]), provider: ch.id, sourceHash: sha256Hex(texts[gi]),
            sourceText: texts[gi], translatedText: txt, ttlMs: channels.cache.ttlDays * 86400000,
          }).catch(() => undefined);
        });
        lastProvider = ch.id;
        const b = (await getBreakers())[ch.id] || { failures: 0, until: 0 };
        b.failures = 0; b.until = 0; b.lastSuccess = Date.now();
        const all = await getBreakers(); all[ch.id] = b; await saveBreakers(all);
        // 成功即从 remaining 移除已解决项
        remaining = remaining.filter((i) => translated[i] === null);
      } else {
        chFailed = true;
        batchGlobalIdx.forEach((gi) => {
          const pe = lastErr!;
          errors[gi] = {
            code: pe.kind === 'rate_limited' ? 'ER-2001' : pe.kind === 'timeout' ? 'ER-2003' : 'ER-2002',
            message: pe.message,
          };
        });
        // 429/403：熔断指数退避
        const breakers2 = await getBreakers();
        const prev = breakers2[ch.id] || { failures: 0, until: 0 };
        const failures = prev.failures + 1;
        const cooldownSec = Math.min(channels.breaker.maxCooldownSec, channels.breaker.initialCooldownSec * Math.pow(channels.breaker.multiplier, failures - 1));
        breakers2[ch.id] = { failures, until: Date.now() + cooldownSec * 1000, lastError: lastErr?.message };
        await saveBreakers(breakers2);
        break; // 该通道剩余批次交给下一通道
      }
    }
    if (chFailed && signal?.aborted) break;
  }

  // 可选 AI 兜底翻译（默认关闭）
  const aiStillMiss = texts.map((_, i) => i).filter((i) => translated[i] === null);
  if (aiStillMiss.length > 0 && !signal?.aborted) {
    const ai = await tryAiFallback(aiStillMiss.map((i) => texts[i]), targetLang);
    if (ai) {
      aiStillMiss.forEach((gi, k) => {
        if (typeof ai[k] === 'string' && ai[k].length > 0) { translated[gi] = ai[k]; lastProvider = lastProvider || 'ai-fallback'; }
      });
    }
  }

  result.translations = texts.map((t, i) => {
    if (translated[i] !== null) return { index: i, text: t, translated: translated[i] };
    if (signal?.aborted) return { index: i, text: t, translated: null, error: '已取消', errorCode: 'ER-2004' as const };
    const e = errors[i];
    return { index: i, text: t, translated: null, error: e?.message || '翻译失败', errorCode: (e?.code || 'ER-2002') as any };
  });
  result.providerUsed = lastProvider;
  if (signal?.aborted) { result.status = 'aborted'; return result; }
  const okCount = result.translations.filter((x) => x.translated !== null).length;
  result.status = okCount === texts.length ? 'ok' : okCount > 0 ? 'degraded' : 'failed';
  if (result.status !== 'ok') {
    const firstErr = result.translations.find((x) => x.error)?.error;
    result.message = allChannelsCooling(enabled, await getBreakers()) ? '翻译通道暂时冷却（可能限流），请稍后重试' : (firstErr || '翻译失败');
  }
  return result;
}

function allChannelsCooling(channels: PackChannel[], breakers: Record<string, BreakerState>): boolean {
  const now = Date.now();
  return channels.every((c) => { const b = breakers[c.id]; return b && b.until > now; });
}

/** 批量优先：先并发按批发（provider 一次多段）；若多段对齐失败则退化为逐条串行（并发≤2） */
async function tryTranslateBatch(provider: TranslationProvider, texts: string[], targetLang: string, signal?: AbortSignal): Promise<string[]> {
  try {
    return await provider.translate(texts, targetLang, { signal });
  } catch (e) {
    if (e instanceof ProviderError && e.kind === 'parse') {
      const out: string[] = [];
      for (const t of texts) {
        if (signal?.aborted) throw new ProviderError('aborted', '已取消');
        const r = await provider.translate([t], targetLang, { signal });
        out.push(r[0]);
      }
      return out;
    }
    throw e;
  }
}

async function tryAiFallback(texts: string[], targetLang: string): Promise<string[] | null> {
  try {
    const st = await getConnState();
    if (st.state !== 'connected') return null;
    const aiStatus = await apiFetch(API_PATHS.aiStatus);
    if (!aiStatus.ok || !aiStatus.json?.data?.useForFallbackTranslate) return null;
    const res = await apiFetch(API_PATHS.aiTranslate, { method: 'POST', body: { texts, targetLang }, timeoutMs: 25000 });
    if (!res.ok || res.json?.data?.status !== 'done' || !Array.isArray(res.json.data.translations)) return null;
    return res.json.data.translations;
  } catch { return null; }
}

/** 翻译通道健康状态（供设置/侧边栏展示） */
export async function getProviderHealth(): Promise<Array<{ id: string; displayName: string; coolingUntil: number | null; failures: number; lastError?: string }>> {
  const channels = await loadChannels();
  const breakers = await getBreakers();
  const now = Date.now();
  return channels.channels.map((c) => {
    const b = breakers[c.id];
    return { id: c.id, displayName: c.displayName, coolingUntil: b && b.until > now ? b.until : null, failures: b?.failures ?? 0, lastError: b?.lastError };
  });
}

/** 供扩展 UI 使用：段落级文本归一化（不改变译文对齐） */
export function cleanParagraphForTranslation(text: string): string {
  return text.replace(/\s+/g, ' ').trim();
}

export type { Density };