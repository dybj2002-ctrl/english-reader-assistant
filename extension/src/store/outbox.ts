import { OUTBOX_CAP, OUTBOX_SCHEMA_VERSION, type MutationEnvelope, type MutationOp } from '@er/shared';
import { getDb, type OutboxRecord } from './idb';

export class OutboxFullError extends Error {
  code = 'ER-OUTBOX-FULL';
  constructor() { super('暂存已满（2000 条），请启动桌面端同步'); }
}

export async function enqueueOutbox(item: {
  queueId: string;
  op: MutationOp;
  payload: unknown;
  targetQueueId?: string;
  createdAt?: string;
}): Promise<OutboxRecord> {
  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  const count = await tx.store.count();
  if (count >= OUTBOX_CAP) {
    await tx.done;
    throw new OutboxFullError();
  }
  const rec: OutboxRecord = {
    queueId: item.queueId,
    schemaVersion: OUTBOX_SCHEMA_VERSION,
    op: item.op,
    payload: item.payload,
    targetQueueId: item.targetQueueId,
    createdAt: item.createdAt || new Date().toISOString(),
    retryCount: 0,
    status: 'pending',
  };
  await tx.store.put(rec);
  await tx.done;
  return rec;
}

export async function outboxCount(): Promise<{ total: number; pending: number; failed: number }> {
  const db = await getDb();
  const all = await db.getAll('outbox');
  return {
    total: all.length,
    pending: all.filter((r) => r.status === 'pending').length,
    failed: all.filter((r) => r.status === 'failed').length,
  };
}

export async function listOutbox(limit = 100): Promise<OutboxRecord[]> {
  const db = await getDb();
  const all = await db.getAll('outbox');
  return all.sort((a, b) => a.createdAt.localeCompare(b.createdAt)).slice(0, limit);
}

export async function listPendingForSync(limit = 50): Promise<OutboxRecord[]> {
  const db = await getDb();
  const all = await db.getAll('outbox');
  const now = Date.now();
  return all
    .filter((r) => r.status === 'pending' && (!r.nextRetryAt || Date.parse(r.nextRetryAt) <= now) && r.schemaVersion <= OUTBOX_SCHEMA_VERSION)
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    .slice(0, limit);
}

export function toEnvelope(r: OutboxRecord): MutationEnvelope {
  return { mutationId: r.queueId, op: r.op, capturedAt: r.createdAt, payload: r.payload };
}

/** 成功出队 + 状态更新在同一 IDB 事务内原子完成 */
export async function removeOutboxIds(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  for (const id of ids) await tx.store.delete(id);
  await tx.done;
}

export async function markOutboxFailed(id: string, code: string, message: string, retryCount?: number, keep?: boolean): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  const rec = await tx.store.get(id);
  if (rec) {
    rec.retryCount = retryCount ?? rec.retryCount;
    rec.lastError = { code, message };
    if (!keep) rec.status = 'failed';
    await tx.store.put(rec);
  }
  await tx.done;
}

export async function markOutboxRetry(id: string, code: string, message: string, retryCount: number, nextRetryAt: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  const rec = await tx.store.get(id);
  if (rec) {
    rec.retryCount = retryCount;
    rec.lastError = { code, message };
    rec.nextRetryAt = nextRetryAt;
    await tx.store.put(rec);
  }
  await tx.done;
}

export async function retryFailedOutbox(id?: string): Promise<void> {
  const db = await getDb();
  const tx = db.transaction('outbox', 'readwrite');
  const all = await tx.store.getAll();
  for (const rec of all) {
    if (rec.status === 'failed' && (!id || rec.queueId === id)) {
      rec.status = 'pending';
      rec.retryCount = 0;
      rec.nextRetryAt = undefined;
      rec.lastError = undefined;
      await tx.store.put(rec);
    }
  }
  await tx.done;
}

export async function deleteOutboxFailed(id: string): Promise<void> {
  const db = await getDb();
  await db.delete('outbox', id);
}

export async function getOutboxItem(id: string): Promise<OutboxRecord | undefined> {
  const db = await getDb();
  return db.get('outbox', id);
}

/** 测试用：直接访问 DB */
export { getDb };