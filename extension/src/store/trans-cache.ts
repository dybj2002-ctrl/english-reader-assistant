import type { TransCacheRecord } from './idb';
import { getDb } from './idb';

const MAX_ENTRIES = 50000;
const MAX_BYTES = 50 * 1024 * 1024;
const TTL_MS = 30 * 24 * 3600 * 1000;

export async function getCachedTranslations(keys: string[]): Promise<Map<string, TransCacheRecord>> {
  const db = await getDb();
  const out = new Map<string, TransCacheRecord>();
  const now = Date.now();
  const tx = db.transaction('trans_cache', 'readwrite');
  for (const k of keys) {
    const rec = await tx.store.get(k);
    if (rec && rec.expiresAt > now) {
      rec.lastAccessedAt = now;
      await tx.store.put(rec);
      out.set(k, rec);
    } else if (rec) {
      await tx.store.delete(k);
    }
  }
  await tx.done;
  return out;
}

export async function putCachedTranslation(rec: Omit<TransCacheRecord, 'createdAt' | 'expiresAt' | 'lastAccessedAt' | 'bytes'> & { ttlMs?: number }): Promise<void> {
  const now = Date.now();
  const full: TransCacheRecord = {
    ...rec,
    sourceText: rec.sourceText.slice(0, 2000),
    createdAt: now,
    expiresAt: now + (rec.ttlMs ?? TTL_MS),
    lastAccessedAt: now,
    bytes: (rec.sourceText.length + rec.translatedText.length) * 2 + 120,
  };
  const db = await getDb();
  await db.put('trans_cache', full);
  await evictIfNeeded();
}

async function evictIfNeeded(): Promise<void> {
  const db = await getDb();
  const all = await db.getAll('trans_cache');
  let bytes = all.reduce((s, r) => s + r.bytes, 0);
  if (all.length <= MAX_ENTRIES && bytes <= MAX_BYTES) return;
  all.sort((a, b) => a.lastAccessedAt - b.lastAccessedAt);
  const targetEntries = Math.floor(MAX_ENTRIES * 0.9);
  const targetBytes = Math.floor(MAX_BYTES * 0.9);
  const tx = db.transaction('trans_cache', 'readwrite');
  for (const r of all) {
    if (all.length <= targetEntries && bytes <= targetBytes) break;
    await tx.store.delete(r.key);
    bytes -= r.bytes;
  }
  await tx.done;
}

export async function cleanupExpiredTranslations(): Promise<number> {
  const db = await getDb();
  const all = await db.getAll('trans_cache');
  const now = Date.now();
  const expired = all.filter((r) => r.expiresAt <= now);
  const tx = db.transaction('trans_cache', 'readwrite');
  for (const r of expired) await tx.store.delete(r.key);
  await tx.done;
  return expired.length;
}

export async function clearTranslations(): Promise<number> {
  const db = await getDb();
  const count = await db.count('trans_cache');
  await db.clear('trans_cache');
  return count;
}

export async function transCacheStats(): Promise<{ entries: number; bytes: number }> {
  const db = await getDb();
  const all = await db.getAll('trans_cache');
  return { entries: all.length, bytes: all.reduce((s, r) => s + r.bytes, 0) };
}