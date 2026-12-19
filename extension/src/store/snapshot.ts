import type { SnapshotRecord } from './idb';
import { getDb } from './idb';

export async function getSnapshot(): Promise<SnapshotRecord | null> {
  const db = await getDb();
  const rec = await db.get('kv', 'current');
  return rec ?? null;
}

export async function saveSnapshot(rec: SnapshotRecord): Promise<void> {
  const db = await getDb();
  await db.put('kv', rec);
}

export function emptySnapshot(): SnapshotRecord {
  return {
    id: 'current',
    seq: 0,
    reading: {
      level: 'L2', density: 'standard', boldMode: 'visual',
      flags: { annotate: true, annotateSentences: true, markInLibrary: true, markStubborn: true, phraseFirst: true },
      levelPackVersion: '2026.1',
    },
    vocab: { packVersion: '2026.1' },
    words: {},
    fetchedAt: 0,
  };
}