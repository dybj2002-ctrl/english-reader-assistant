import { API_PATHS, ER } from '@er/shared';
import { apiFetch, ensureConnected, getConnState } from './connection';
import {
  listPendingForSync, toEnvelope, removeOutboxIds, markOutboxFailed, markOutboxRetry, outboxCount, getOutboxItem, retryFailedOutbox,
} from '@/src/store/outbox';
import { getToken } from '@/src/store/token';

const BACKOFF_SEC = [1, 2, 4, 8, 16];
const MAX_RETRY = 5;
const NON_RETRYABLE = new Set<string>([ER.UNAUTHORIZED, ER.VERSION_UNSUPPORTED, ER.VALIDATION_FAILED, ER.ORIGIN_NOT_ALLOWED]);

let draining = false;
const lastData = new Map<string, { itemId?: number; exampleCount?: number; wasCreated?: boolean; deduped?: boolean }>();
export interface DrainResult {
  attempted: number;
  written: string[];
  failed: string[];
  pending: string[];
  deduped: string[];
  errorCode?: string;
}

export async function drainOutbox(): Promise<DrainResult> {
  const result: DrainResult = { attempted: 0, written: [], failed: [], pending: [], deduped: [] };
  if (draining) return result;
  draining = true;
  try {
    if (!(await ensureConnected())) return result;
    const token = await getToken();
    for (let round = 0; round < 20; round++) {
      const batch = await listPendingForSync(50);
      if (batch.length === 0) break;
      result.attempted += batch.length;
      const res = await apiFetch(API_PATHS.mutations, {
        method: 'POST',
        body: { clientId: token?.clientId || 'unknown', mutations: batch.map(toEnvelope) },
        timeoutMs: 20000,
      });
      if (res.ok) {
        const results: Array<{ mutationId: string; ok: boolean; code: string; data?: any; message?: string }> = res.json.data.results || [];
        const successIds: string[] = [];
        for (const r of results) {
          if (r.ok) {
            successIds.push(r.mutationId);
            result.written.push(r.mutationId);
            lastData.set(r.mutationId, r.data || {});
            if (lastData.size > 500) lastData.delete(lastData.keys().next().value as string);
            if (r.data?.deduped) result.deduped.push(r.mutationId);
          } else {
            await markOutboxFailed(r.mutationId, r.code, r.message || 'invalid');
            result.failed.push(r.mutationId);
          }
        }
        await removeOutboxIds(successIds);
        for (const b of batch) if (!results.some((r) => r.mutationId === b.queueId)) result.pending.push(b.queueId);
        // 有失败条目时也继续处理后续批次
        if (batch.length < 50) break;
        continue;
      }
      // 整批失败
      const code = res.error?.code || 'ER-NETWORK';
      result.errorCode = code;
      if (res.networkError || code === 'ER-NETWORK') {
        const now = Date.now();
        for (const b of batch) {
          const retryCount = b.retryCount + 1;
          if (retryCount > MAX_RETRY) {
            await markOutboxFailed(b.queueId, 'ER-NETWORK', res.error?.message || '连接失败', retryCount);
            result.failed.push(b.queueId);
          } else {
            const next = new Date(now + BACKOFF_SEC[Math.min(retryCount - 1, BACKOFF_SEC.length - 1)] * 1000).toISOString();
            await markOutboxRetry(b.queueId, 'ER-NETWORK', res.error?.message || '连接失败', retryCount, next);
            result.pending.push(b.queueId);
          }
        }
        break;
      }
      if (NON_RETRYABLE.has(code)) {
        // 401/426 保留 pending（等待重新配对/升级）；422 条目转 failed
        for (const b of batch) {
          if (code === ER.VALIDATION_FAILED) {
            await markOutboxFailed(b.queueId, code, res.error?.message || '载荷非法', b.retryCount);
            result.failed.push(b.queueId);
          } else {
            result.pending.push(b.queueId);
          }
        }
        break;
      }
      if (code === ER.RATE_LIMITED) {
        for (const b of batch) result.pending.push(b.queueId);
        break;
      }
      // 其他（413/500 等）按可重试处理
      for (const b of batch) {
        const retryCount = b.retryCount + 1;
        if (retryCount > MAX_RETRY) {
          await markOutboxFailed(b.queueId, code, res.error?.message || '失败', retryCount);
          result.failed.push(b.queueId);
        } else {
          const next = new Date(Date.now() + BACKOFF_SEC[Math.min(retryCount - 1, BACKOFF_SEC.length - 1)] * 1000).toISOString();
          await markOutboxRetry(b.queueId, code, res.error?.message || '失败', retryCount, next);
          result.pending.push(b.queueId);
        }
      }
      break;
    }
    if (result.written.length > 0) {
      // 排水成功后重拉快照：刚写入桌面端的词需要尽快进入本地快照并广播 content 刷新，
      // 否则页面 inLib 仍停留在排水前的状态（新收词不上底色）
      try {
        const { pullSnapshot } = await import('./snapshot-service');
        await pullSnapshot(true);
      } catch { /* 快照刷新失败不影响排水结果，下次轮询兜底 */ }
    }
  } finally {
    draining = false;
    chrome.runtime.sendMessage({ type: 'outbox.changed' }).catch(() => undefined);
  }
  return result;
}

export async function submitMutationImmediate(op: 'word.add' | 'example.append' | 'sentence.add' | 'undo' | 'setting.set', payload: unknown, queueId: string, targetQueueId?: string): Promise<{ status: 'written' | 'queued' | 'failed'; queuedId: string; itemId?: number; exampleCount?: number; errorCode?: string }> {
  const { enqueueOutbox } = await import('@/src/store/outbox');
  await enqueueOutbox({ queueId, op, payload, targetQueueId });
  const drain = await drainOutbox();
  const rec = await getOutboxItem(queueId);
  if (!rec) {
    const d = lastData.get(queueId) || {};
    return { status: 'written', queuedId: queueId, ...d };
  }
  if (rec.status === 'failed') return { status: 'failed', queuedId: queueId, errorCode: rec.lastError?.code };
  return { status: 'queued', queuedId: queueId };
}

export async function retryFailed(ids?: string[]): Promise<void> {
  if (ids && ids.length > 0) {
    for (const id of ids) await retryFailedOutbox(id);
  } else {
    await retryFailedOutbox();
  }
  await drainOutbox();
}

export async function outboxSummary(): Promise<{ total: number; pending: number; failed: number }> {
  return outboxCount();
}

export function registerAlarms(): void {
  chrome.runtime.onInstalled.addListener(() => {
    chrome.alarms.create('er.outbox.sync', { periodInMinutes: 5 });
    chrome.alarms.create('er.cache.cleanup', { periodInMinutes: 1440 });
  });
  chrome.alarms.onAlarm.addListener(async (alarm) => {
    if (alarm.name === 'er.outbox.sync') {
      const st = await getConnState();
      if (st.state === 'connected') {
        const c = await outboxCount();
        if (c.pending > 0) await drainOutbox();
      }
    } else if (alarm.name === 'er.cache.cleanup') {
      const { cleanupExpiredTranslations } = await import('@/src/store/trans-cache');
      await cleanupExpiredTranslations();
    }
  });
}