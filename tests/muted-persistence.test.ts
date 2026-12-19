import { beforeEach, describe, expect, it, vi } from 'vitest';

// ── chrome.storage.local 内存 mock（settings.ts 只依赖 chrome.storage.local） ──
const store: Record<string, unknown> = {};
vi.stubGlobal('chrome', {
  storage: {
    local: {
      get: vi.fn(async (key: string) => ({ [key]: store[key] })),
      set: vi.fn(async (obj: Record<string, unknown>) => { Object.assign(store, obj); }),
      remove: vi.fn(async (keys: string[]) => { for (const k of keys) delete store[k]; }),
      clear: vi.fn(async () => { for (const k of Object.keys(store)) delete store[k]; }),
    },
  },
});

import { applySnapshotReading, getPrefs, setPrefs } from '../extension/src/store/settings';

beforeEach(() => {
  for (const k of Object.keys(store)) delete store[k];
});

describe('mutedLemmas 持久化（「不再标注」跨客户端生效）', () => {
  it('写入 chrome.storage.local 后可持久读回（模拟重启扩展/重开客户端）', async () => {
    await setPrefs({ mutedLemmas: ['serendipity', 'ephemeral'] });
    // 模拟重启：重新从 storage 读取（无任何内存缓存）
    const prefs = await getPrefs();
    expect(prefs.mutedLemmas).toEqual(['serendipity', 'ephemeral']);
  });

  it('setPrefs 为合并式：局部更新不丢 mutedLemmas 等既有字段', async () => {
    await setPrefs({ mutedLemmas: ['alpha'] });
    await setPrefs({ density: 'light' });
    const prefs = await getPrefs();
    expect(prefs.density).toBe('light');
    expect(prefs.mutedLemmas).toEqual(['alpha']);
    expect(prefs.annotateEnabled).toBe(true); // 默认值保留
  });

  it('applySnapshotReading（桌面端快照偏好）不覆盖 mutedLemmas', async () => {
    await setPrefs({ mutedLemmas: ['alpha', 'beta'], level: 'L2' });
    await applySnapshotReading({ level: 'L3', density: 'strong', boldMode: 'weight' });
    const prefs = await getPrefs();
    expect(prefs.mutedLemmas).toEqual(['alpha', 'beta']);
    // 桌面端偏好正常生效
    expect(prefs.level).toBe('L3');
    expect(prefs.density).toBe('strong');
    expect(prefs.boldMode).toBe('weight');
  });

  it('本地有待同步修改（dirtyKeys 非空）时快照偏好完全不覆盖本地（muted 与 level 均保留）', async () => {
    await setPrefs({ mutedLemmas: ['gamma'], level: 'L2', dirtyKeys: ['level.current'] });
    await applySnapshotReading({ level: 'L4', density: 'light', boldMode: 'visual' });
    const prefs = await getPrefs();
    expect(prefs.mutedLemmas).toEqual(['gamma']);
    expect(prefs.level).toBe('L2'); // 未被快照值覆盖
    expect(prefs.dirtyKeys).toEqual(['level.current']);
  });
});
