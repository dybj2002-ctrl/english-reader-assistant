import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── 回归：drainOutbox 成功写入后必须重拉快照（让新入库词尽快进入 inLib 并广播刷新） ──
const mem = new Map<string, any>();

vi.mock('@/src/store/outbox', () => {
  const sortPending = () => [...mem.values()].filter((r) => r.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    enqueueOutbox: async (item: any) => {
      const rec = {
        queueId: item.queueId, schemaVersion: 1, op: item.op, payload: item.payload, targetQueueId: item.targetQueueId,
        createdAt: item.createdAt || new Date().toISOString(), retryCount: 0, status: 'pending',
      };
      mem.set(rec.queueId, rec);
      return rec;
    },
    listPendingForSync: async (limit = 50) => sortPending().filter((r) => !r.nextRetryAt || Date.parse(r.nextRetryAt) <= Date.now()).slice(0, limit),
    removeOutboxIds: async (ids: string[]) => { for (const id of ids) mem.delete(id); },
    markOutboxFailed: async (id: string, code: string, message: string) => {
      const r = mem.get(id);
      if (r) { r.status = 'failed'; r.lastError = { code, message }; }
    },
    markOutboxRetry: async (id: string, code: string, message: string, retryCount: number, nextRetryAt: string) => {
      const r = mem.get(id);
      if (r) { r.retryCount = retryCount; r.nextRetryAt = nextRetryAt; r.lastError = { code, message }; }
    },
    outboxCount: async () => ({
      total: mem.size,
      pending: [...mem.values()].filter((r) => r.status === 'pending').length,
      failed: [...mem.values()].filter((r) => r.status === 'failed').length,
    }),
    getOutboxItem: async (id: string) => mem.get(id),
    toEnvelope: (r: any) => ({ mutationId: r.queueId, op: r.op, capturedAt: r.createdAt, payload: r.payload }),
    retryFailedOutbox: async () => {},
    deleteOutboxFailed: async () => {},
    listOutbox: async () => [...mem.values()],
  };
});

vi.mock('../extension/src/bg/connection', () => ({
  ensureConnected: vi.fn(),
  apiFetch: vi.fn(),
  getConnState: vi.fn(async () => ({ state: 'connected', paired: true })),
}));

vi.mock('../extension/src/store/token', () => ({
  getToken: vi.fn(async () => ({ clientId: 'client-test', token: 't' })),
}));

const pullSnapshotMock = vi.fn(async () => ({ snapshot: { seq: 99, words: {} } as any, fromServer: true }));
vi.mock('../extension/src/bg/snapshot-service', () => ({
  pullSnapshot: (...args: unknown[]) => pullSnapshotMock(...(args as [boolean])),
}));

vi.stubGlobal('chrome', {
  runtime: { sendMessage: vi.fn(async () => undefined) },
});

import { apiFetch, ensureConnected } from '../extension/src/bg/connection';
import { drainOutbox } from '../extension/src/bg/outbox-sync';

const mockApiFetch = vi.mocked(apiFetch);
const mockEnsureConnected = vi.mocked(ensureConnected);

const wordPayload = {
  lemma: 'epsilon', surface: 'Epsilon', kind: 'word', level: 'L2', concept: null, example: null,
  source: { url: 'https://example.com/a', title: null, siteDomain: 'example.com', siteKey: 'example.com' },
};

beforeEach(() => {
  mem.clear();
  vi.clearAllMocks();
  pullSnapshotMock.mockClear();
  mockEnsureConnected.mockResolvedValue(true as any);
  mockApiFetch.mockResolvedValue({
    ok: true, status: 200,
    json: { data: { results: [{ mutationId: 'q-drain', ok: true, code: 'ER-0000', data: { itemId: 11 } }] } },
  } as any);
});

describe('drainOutbox 成功后刷新快照', () => {
  it('有成功写入（written>0）时重拉 pullSnapshot(true)', async () => {
    const { enqueueOutbox } = await import('@/src/store/outbox');
    await enqueueOutbox({ queueId: 'q-drain', op: 'word.add', payload: wordPayload });
    const d = await drainOutbox();
    expect(d.written).toEqual(['q-drain']);
    expect(pullSnapshotMock).toHaveBeenCalledTimes(1);
    expect(pullSnapshotMock).toHaveBeenCalledWith(true);
    expect(mem.size).toBe(0); // 出队
  });

  it('无待同步条目（attempted=0）时不触发快照重拉', async () => {
    const d = await drainOutbox();
    expect(d.attempted).toBe(0);
    expect(pullSnapshotMock).not.toHaveBeenCalled();
  });

  it('整批网络失败（written=0）时不触发快照重拉，条目保留 pending', async () => {
    const { enqueueOutbox } = await import('@/src/store/outbox');
    await enqueueOutbox({ queueId: 'q-net', op: 'word.add', payload: wordPayload });
    mockApiFetch.mockResolvedValue({ ok: false, networkError: true, error: { code: 'ER-NETWORK', message: '连接失败' } } as any);
    const d = await drainOutbox();
    expect(d.written).toHaveLength(0);
    expect(d.pending).toContain('q-net');
    expect(pullSnapshotMock).not.toHaveBeenCalled();
    expect(mem.get('q-net')?.status).toBe('pending'); // 不丢数据
  });
});
