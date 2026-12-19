import { API_PATHS } from '@er/shared';
import { apiFetch, ensureConnected } from './connection';
import { getSnapshot, saveSnapshot, emptySnapshot } from '@/src/store/snapshot';
import { applySnapshotReading, getPrefs, setPrefs } from '@/src/store/settings';
import { listPendingForSync } from '@/src/store/outbox';
import type { SnapshotRecord } from '@/src/store/idb';

const POLL_MS = 5 * 60 * 1000;
let lastAttempt = 0;

async function fetchSnapshot(): Promise<SnapshotRecord | null> {
  const res = await apiFetch(API_PATHS.snapshot, { timeoutMs: 8000 });
  if (!res.ok || !res.json?.data) return null;
  const d = res.json.data as any;
  const rec: SnapshotRecord = {
    id: 'current',
    seq: d.seq ?? 0,
    reading: d.reading,
    vocab: d.vocab,
    words: {},
    fetchedAt: Date.now(),
  };
  for (const w of d.words ?? []) {
    const key = `${w.kind}:${w.lemma}`;
    rec.words[key] = {
      lemma: w.lemma, kind: w.kind, stubborn: !!w.stubborn, mastery: w.mastery ?? 0, exampleCount: w.exampleCount ?? 0,
      meaning: w.meaning ?? null, meaningSource: w.meaningSource || 'none', phonetic: w.phonetic ?? null, pos: w.pos ?? null,
      mutedUntilDay: w.mutedUntilDay ?? null,
    };
  }
  return rec;
}

/** outbox 中仍待同步的 word.add 词条 key（`${kind}:${lemma}`），用于快照合并兜底 */
async function pendingOutboxWordKeys(): Promise<Set<string>> {
  let pending: Array<{ op: string; payload: unknown }> = [];
  try { pending = await listPendingForSync(2000); } catch { pending = []; }
  const keys = new Set<string>();
  for (const r of pending) {
    if (r.op !== 'word.add') continue;
    const p = r.payload as { lemma?: string; kind?: string } | null;
    const lemma = String(p?.lemma || '').trim().toLowerCase();
    if (!lemma) continue;
    keys.add(`${p?.kind === 'phrase' ? 'phrase' : 'word'}:${lemma}`);
  }
  return keys;
}

/** 快照落库后通知 content 脚本重建标注（与 er.prefs.changed 共用同一监听通道） */
function broadcastSnapshotChanged(): void {
  try {
    void chrome.runtime.sendMessage({ type: 'er.snapshot.changed' }).catch(() => undefined);
  } catch { /* 扩展上下文失效时静默 */ }
}

export async function pullSnapshot(force = false): Promise<{ snapshot: SnapshotRecord; fromServer: boolean }> {
  let local = await getSnapshot();
  if (!local) local = emptySnapshot();
  const now = Date.now();
  if (!force && local.seq > 0 && now - local.fetchedAt < POLL_MS) return { snapshot: local, fromServer: false };
  if (!force && now - lastAttempt < 30_000 && local.seq > 0) return { snapshot: local, fromServer: false };
  lastAttempt = now;
  if (await ensureConnected()) {
    const fetched = await fetchSnapshot();
    if (fetched) {
      // 合并（而非整体替换）：本地快照中存在、fetched 缺失、且对应 outbox 仍 pending 的词条保留本地。
      // 快照可能早于 mutations 落库抓取（如刚开桌面端时），整体替换会让待同步词从 inLib 消失、
      // 页面上已标注的词被“反向取消标注”。seq 一律以服务端为准。
      const pendingKeys = await pendingOutboxWordKeys();
      const merged: SnapshotRecord = { ...fetched, words: { ...fetched.words } };
      if (pendingKeys.size > 0) {
        for (const [key, w] of Object.entries(local.words)) {
          if (!(key in merged.words) && pendingKeys.has(key)) merged.words[key] = w;
        }
      }
      await saveSnapshot(merged);
      await applySnapshotReading(merged.reading);
      const prefs = await getPrefs();
      const wantSentences = (merged.reading.flags as any)?.annotateSentences;
      if (typeof wantSentences === 'boolean' && prefs.annotateSentences !== wantSentences) {
        await setPrefs({ annotateSentences: wantSentences });
      }
      broadcastSnapshotChanged();
      return { snapshot: merged, fromServer: true };
    }
  }
  return { snapshot: local, fromServer: false };
}

export async function snapshotSeq(): Promise<number> {
  const s = await getSnapshot();
  return s?.seq ?? 0;
}
