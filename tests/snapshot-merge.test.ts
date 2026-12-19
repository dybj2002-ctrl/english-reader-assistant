import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── 回归：离线收词后打开桌面端，pullSnapshot 不得把 outbox 中待同步的词从快照中冲掉 ──
const memSnap: { current: any } = { current: null };
const memOutbox: Array<{ queueId: string; op: string; payload: any }> = [];
const sentMessages: any[] = [];

vi.mock('@/src/store/snapshot', () => ({
  getSnapshot: vi.fn(async () => memSnap.current),
  saveSnapshot: vi.fn(async (rec: any) => { memSnap.current = rec; }),
  emptySnapshot: () => ({
    id: 'current', seq: 0,
    reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: { annotate: true, annotateSentences: true, markInLibrary: true, markStubborn: true, phraseFirst: true }, levelPackVersion: '2026.1' },
    vocab: { packVersion: '2026.1' }, words: {}, fetchedAt: 0,
  }),
}));

vi.mock('@/src/store/settings', () => ({
  applySnapshotReading: vi.fn(async () => undefined),
  getPrefs: vi.fn(async () => ({ annotateSentences: true })),
  setPrefs: vi.fn(async () => ({})),
}));

vi.mock('@/src/store/outbox', () => ({
  listPendingForSync: vi.fn(async () => memOutbox),
}));

vi.mock('../extension/src/bg/connection', () => ({
  ensureConnected: vi.fn(async () => true),
  apiFetch: vi.fn(),
}));

vi.stubGlobal('chrome', {
  runtime: { sendMessage: vi.fn(async (msg: any) => { sentMessages.push(msg); }) },
});

import { apiFetch } from '../extension/src/bg/connection';
import { pullSnapshot } from '../extension/src/bg/snapshot-service';

const mockApiFetch = vi.mocked(apiFetch);

function serverWord(lemma: string, kind: 'word' | 'phrase' = 'word') {
  return { lemma, kind, stubborn: false, mastery: 0, exampleCount: 1, meaning: null, meaningSource: 'none' };
}

beforeEach(() => {
  memSnap.current = null;
  memOutbox.length = 0;
  sentMessages.length = 0;
  vi.clearAllMocks();
});

describe('pullSnapshot 快照合并（离线同步不反向取消标注）', () => {
  it('outbox 有 pending word.add 且服务端快照缺失该词：合并保留本地词条，seq 取服务端', async () => {
    memSnap.current = {
      id: 'current', seq: 5,
      reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {}, levelPackVersion: '2026.1' },
      vocab: { packVersion: '2026.1' },
      words: { 'word:intersection': { lemma: 'intersection', kind: 'word', stubborn: false, mastery: 0, exampleCount: 1, meaning: null, meaningSource: 'data_pack' } },
      fetchedAt: 1,
    };
    memOutbox.push({ queueId: 'q-1', op: 'word.add', payload: { lemma: 'intersection', kind: 'word' } });
    mockApiFetch.mockResolvedValue({
      ok: true, status: 200,
      json: { data: { seq: 6, words: [serverWord('beta')], reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {} }, vocab: { packVersion: '2026.1' } } },
    } as any);

    const r = await pullSnapshot(true);
    expect(r.fromServer).toBe(true);
    expect(r.snapshot.seq).toBe(6); // seq 一律以服务端为准
    expect(r.snapshot.words['word:beta']).toBeDefined();
    // 关键断言：pending 词条不被整体替换冲掉（inLib 保留、标注不回退）
    expect(r.snapshot.words['word:intersection']).toBeDefined();
    expect(r.snapshot.words['word:intersection'].meaningSource).toBe('data_pack');
    // 快照更新广播 content 刷新
    expect(sentMessages).toContainEqual({ type: 'er.snapshot.changed' });
  });

  it('服务端已有该词（或 outbox 已清空）：以服务端为准，不重复保留', async () => {
    memSnap.current = {
      id: 'current', seq: 5,
      reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {}, levelPackVersion: '2026.1' },
      vocab: { packVersion: '2026.1' },
      words: { 'word:intersection': { lemma: 'intersection', kind: 'word', stubborn: false, mastery: 0, exampleCount: 1, meaning: '本地旧释义', meaningSource: 'data_pack' } },
      fetchedAt: 1,
    };
    // outbox 已排水（无 pending），服务端快照含该词
    mockApiFetch.mockResolvedValue({
      ok: true, status: 200,
      json: { data: { seq: 7, words: [serverWord('intersection')], reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {} }, vocab: { packVersion: '2026.1' } } },
    } as any);

    const r = await pullSnapshot(true);
    expect(r.snapshot.words['word:intersection']).toBeDefined();
    expect(r.snapshot.words['word:intersection'].meaning).toBeNull(); // 服务端版本（本地旧值不覆盖）
  });

  it('outbox 排水失败（pending 残留）且桌面端返回不含该词：仍保留本地词条兜底', async () => {
    memSnap.current = {
      id: 'current', seq: 3,
      reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {}, levelPackVersion: '2026.1' },
      vocab: { packVersion: '2026.1' },
      words: { 'phrase:take off': { lemma: 'take off', kind: 'phrase', stubborn: false, mastery: 0, exampleCount: 0, meaning: null, meaningSource: 'none' } },
      fetchedAt: 1,
    };
    memOutbox.push({ queueId: 'q-2', op: 'word.add', payload: { lemma: 'take off', kind: 'phrase' } });
    mockApiFetch.mockResolvedValue({
      ok: true, status: 200,
      json: { data: { seq: 4, words: [], reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {} }, vocab: { packVersion: '2026.1' } } },
    } as any);

    const r = await pullSnapshot(true);
    expect(r.snapshot.words['phrase:take off']).toBeDefined();
  });

  it('非 word.add 的 pending（sentence.add / setting.set）不影响快照合并', async () => {
    memSnap.current = {
      id: 'current', seq: 3,
      reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {}, levelPackVersion: '2026.1' },
      vocab: { packVersion: '2026.1' },
      words: { 'word:alpha': { lemma: 'alpha', kind: 'word', stubborn: false, mastery: 0, exampleCount: 0, meaning: null, meaningSource: 'none' } },
      fetchedAt: 1,
    };
    memOutbox.push({ queueId: 'q-3', op: 'sentence.add', payload: { text: 'hello' } });
    mockApiFetch.mockResolvedValue({
      ok: true, status: 200,
      json: { data: { seq: 4, words: [], reading: { level: 'L2', density: 'standard', boldMode: 'visual', flags: {} }, vocab: { packVersion: '2026.1' } } },
    } as any);

    const r = await pullSnapshot(true);
    // sentence.add 不是词条，本地 alpha 无 pending 对应 → 正常随服务端快照走
    expect(r.snapshot.words['word:alpha']).toBeUndefined();
    expect(Object.keys(r.snapshot.words)).toHaveLength(0);
  });
});
