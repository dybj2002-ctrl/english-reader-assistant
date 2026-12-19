import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── mock：IDB outbox → 内存 Map（不引入 fake-indexeddb） ──
const mem = new Map<string, any>();
vi.mock('@/src/store/outbox', async () => {
  const { OUTBOX_SCHEMA_VERSION } = await vi.importActual<typeof import('@er/shared')>('@er/shared');
  const sortPending = () => [...mem.values()].filter((r) => r.status === 'pending').sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  return {
    enqueueOutbox: async (item: any) => {
      const rec = {
        queueId: item.queueId,
        schemaVersion: OUTBOX_SCHEMA_VERSION,
        op: item.op,
        payload: item.payload,
        targetQueueId: item.targetQueueId,
        createdAt: item.createdAt || new Date().toISOString(),
        retryCount: 0,
        status: 'pending',
      };
      mem.set(rec.queueId, rec);
      return rec;
    },
    listPendingForSync: async (limit = 50) => {
      const now = Date.now();
      return sortPending()
        .filter((r) => !r.nextRetryAt || Date.parse(r.nextRetryAt) <= now)
        .slice(0, limit);
    },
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
    retryFailedOutbox: async () => {
      for (const r of mem.values()) if (r.status === 'failed') { r.status = 'pending'; r.retryCount = 0; r.nextRetryAt = undefined; r.lastError = undefined; }
    },
    deleteOutboxFailed: async (id: string) => { mem.delete(id); },
    listOutbox: async () => [...mem.values()],
  };
});

// ── mock：连接层与 token ──
vi.mock('../extension/src/bg/connection', () => ({
  ensureConnected: vi.fn(),
  apiFetch: vi.fn(),
  getConnState: vi.fn(async () => ({ state: 'connected', paired: true })),
}));
vi.mock('../extension/src/store/token', () => ({
  getToken: vi.fn(async () => ({ clientId: 'client-test', token: 't' })),
}));

// chrome 全局（drainOutbox finally 里会 sendMessage）
vi.stubGlobal('chrome', {
  runtime: { sendMessage: vi.fn(async () => undefined) },
});

import { apiFetch, ensureConnected } from '../extension/src/bg/connection';
import { drainOutbox, submitMutationImmediate } from '../extension/src/bg/outbox-sync';

const mockApiFetch = vi.mocked(apiFetch);
const mockEnsureConnected = vi.mocked(ensureConnected);

const wordPayload = {
  lemma: 'intersection',
  surface: 'Intersection',
  kind: 'word',
  level: 'L2',
  concept: { phonetic: '/ˌɪntərˈsekʃn/', pos: 'n.', meaningZh: '交叉；交点', meaningSource: 'data_pack' },
  example: { sentenceText: 'The intersection of these ideas matters.', highlightSurface: 'intersection' },
  source: { url: 'https://example.com/a', title: null, siteDomain: 'example.com', siteKey: 'example.com' },
};

beforeEach(() => {
  mem.clear();
  vi.clearAllMocks();
  // 默认：未连接 + 空结果响应（各用例按需覆盖）
  mockEnsureConnected.mockResolvedValue(false as any);
  mockApiFetch.mockResolvedValue({ ok: true, status: 200, json: { data: { results: [] } } } as any);
});

describe('offline outbox state machine (T10)', () => {
  it('desktop 未连接：入队后 status=queued，记录留在 outbox，不发起网络请求', async () => {
    const r = await submitMutationImmediate('word.add', wordPayload, 'q-off-1');
    expect(r.status).toBe('queued');
    expect(r.queuedId).toBe('q-off-1');
    expect(mem.get('q-off-1')?.status).toBe('pending');
    expect(mockApiFetch).not.toHaveBeenCalled();
  });

  it('连接恢复：drain 排水 → envelope 透传 meaningSource=data_pack → 出队 status=written', async () => {
    await submitMutationImmediate('word.add', wordPayload, 'q-on-1'); // 未连接 → 入队
    expect(mem.get('q-on-1')?.status).toBe('pending');
    mockEnsureConnected.mockResolvedValue(true as any); // 连接恢复
    mockApiFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: { data: { results: [
        { mutationId: 'q-on-1', ok: true, code: 'ER-0000', data: { itemId: 6 } },
        { mutationId: 'q-on-2', ok: true, code: 'ER-0000', data: { itemId: 7 } },
      ] } },
    } as any);
    const r = await submitMutationImmediate('word.add', wordPayload, 'q-on-2');
    expect(r.status).toBe('written');
    expect(r.itemId).toBe(7);
    // 两条暂存（q-on-1 与 q-on-2）都被排水出队
    expect(mem.size).toBe(0);
    // envelope 透传 data_pack 释义（离线收词携带真实中文释义）
    const bodies = mockApiFetch.mock.calls.map((c: any[]) => c[1]?.body);
    const envelopes = bodies.flatMap((b: any) => b.mutations);
    const env = envelopes.find((e: any) => e.mutationId === 'q-on-2');
    expect(env.payload.concept.meaningSource).toBe('data_pack');
    expect(env.payload.concept.meaningZh).toBe('交叉；交点');
    expect(env.op).toBe('word.add');
  });

  it('网络失败：按退避标记 retry，不出队；宽限期内不重发', async () => {
    await submitMutationImmediate('word.add', wordPayload, 'q-r1'); // 未连接 → 入队
    mockEnsureConnected.mockResolvedValue(true as any);
    mockApiFetch.mockResolvedValue({ ok: false, networkError: true, error: { code: 'ER-NETWORK', message: '连接失败' } } as any);
    const d = await drainOutbox();
    expect(d.attempted).toBe(1);
    expect(d.pending).toContain('q-r1');
    const rec = mem.get('q-r1');
    expect(rec.status).toBe('pending');
    expect(rec.retryCount).toBe(1);
    expect(rec.nextRetryAt).toBeTruthy();
    // 宽限期内 listPendingForSync 过滤掉该记录
    const d2 = await drainOutbox();
    expect(d2.attempted).toBe(0);
    expect(mem.get('q-r1')?.status).toBe('pending');
  });

  it('单条 mutation 被桌面端拒绝：该条转 failed，不阻塞后续', async () => {
    await submitMutationImmediate('word.add', { ...wordPayload, lemma: 'bad' }, 'q-bad');
    await submitMutationImmediate('word.add', wordPayload, 'q-good');
    mockEnsureConnected.mockResolvedValue(true as any);
    mockApiFetch.mockResolvedValue({
      ok: true,
      status: 200,
      json: { data: { results: [
        { mutationId: 'q-bad', ok: false, code: 'ER-1013', message: '载荷非法' },
        { mutationId: 'q-good', ok: true, code: 'ER-0000', data: { itemId: 8 } },
      ] } },
    } as any);
    const d = await drainOutbox();
    expect(d.written).toEqual(['q-good']);
    expect(d.failed).toEqual(['q-bad']);
    expect(mem.get('q-bad')?.status).toBe('failed');
    expect(mem.has('q-good')).toBe(false);
  });
});
