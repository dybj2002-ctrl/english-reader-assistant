import { openDB, type DBSchema, type IDBPDatabase } from 'idb';

export interface OutboxRecord {
  queueId: string;
  schemaVersion: number;
  op: 'word.add' | 'example.append' | 'sentence.add' | 'undo' | 'setting.set';
  payload: unknown;
  targetQueueId?: string;
  createdAt: string;
  retryCount: number;
  status: 'pending' | 'failed';
  lastError?: { code: string; message: string };
  nextRetryAt?: string;
}

export interface SnapshotRecord {
  id: 'current';
  seq: number;
  reading: {
    level: string;
    density: string;
    boldMode: string;
    flags: { annotate: boolean; annotateSentences: boolean; markInLibrary: boolean; markStubborn: boolean; phraseFirst: boolean };
    levelPackVersion: string;
  };
  vocab: { packVersion: string };
  words: Record<string, {
    lemma: string; kind: 'word' | 'phrase'; stubborn: boolean; mastery: number; exampleCount: number;
    meaning: string | null; meaningSource: string; phonetic?: string | null; pos?: string | null; mutedUntilDay?: string | null;
  }>;
  fetchedAt: number;
}

export interface TransCacheRecord {
  key: string;
  provider: string;
  sourceHash: string;
  sourceText: string;
  translatedText: string;
  createdAt: number;
  expiresAt: number;
  lastAccessedAt: number;
  bytes: number;
}

export interface AiCacheRecord {
  key: string;
  value: string;
  createdAt: number;
  expiresAt: number;
}

interface ErDB extends DBSchema {
  outbox: { key: string; value: OutboxRecord; indexes: { status: string; createdAt: string } };
  kv: { key: string; value: SnapshotRecord };
  trans_cache: { key: string; value: TransCacheRecord; indexes: { lastAccessedAt: number } };
  ai_cache_local: { key: string; value: AiCacheRecord };
}

let dbPromise: Promise<IDBPDatabase<ErDB>> | null = null;

export function getDb(): Promise<IDBPDatabase<ErDB>> {
  if (!dbPromise) {
    dbPromise = openDB<ErDB>('english-reader', 1, {
      upgrade(db) {
        if (!db.objectStoreNames.contains('outbox')) {
          const s = db.createObjectStore('outbox', { keyPath: 'queueId' });
          s.createIndex('status', 'status');
          s.createIndex('createdAt', 'createdAt');
        }
        if (!db.objectStoreNames.contains('kv')) db.createObjectStore('kv', { keyPath: 'id' });
        if (!db.objectStoreNames.contains('trans_cache')) {
          const s = db.createObjectStore('trans_cache', { keyPath: 'key' });
          s.createIndex('lastAccessedAt', 'lastAccessedAt');
        }
        if (!db.objectStoreNames.contains('ai_cache_local')) db.createObjectStore('ai_cache_local', { keyPath: 'key' });
      },
    });
  }
  return dbPromise;
}

export async function clearAllExtensionData(keepToken: boolean): Promise<void> {
  const db = await getDb();
  await db.clear('outbox');
  await db.clear('kv');
  await db.clear('trans_cache');
  await db.clear('ai_cache_local');
  const all = await chrome.storage.local.get(null);
  await chrome.storage.local.clear();
  if (keepToken && all['er.auth.token']) {
    await chrome.storage.local.set({
      'er.auth.token': all['er.auth.token'],
      'er.auth.clientId': all['er.auth.clientId'],
      'er.auth.origin': all['er.auth.origin'],
    });
  }
}