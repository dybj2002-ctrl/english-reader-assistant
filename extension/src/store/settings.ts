import type { BoldMode, Density } from '@er/shared';

export interface LocalPrefs {
  level: string;
  density: Density;
  boldMode: BoldMode;
  displayMode: 'bilingual' | 'hover' | 'translation_only';
  offlineMode: boolean;
  annotateSentences: boolean;
  annotateEnabled: boolean;
  /** 用户选择「不再标注」的词元（本地生效，离线可用，随时可恢复） */
  mutedLemmas: string[];
  /** 待同步到桌面端的阅读偏好（本地立即生效，标“待同步”） */
  dirtyKeys: string[];
}

const KEY = 'er.prefs';
const DEFAULTS: LocalPrefs = {
  level: 'L2',
  density: 'standard',
  boldMode: 'visual',
  displayMode: 'bilingual',
  offlineMode: false,
  annotateSentences: true,
  annotateEnabled: true,
  mutedLemmas: [],
  dirtyKeys: [],
};

export async function getPrefs(): Promise<LocalPrefs> {
  const v = await chrome.storage.local.get(KEY);
  return { ...DEFAULTS, ...((v[KEY] as Partial<LocalPrefs>) || {}) };
}

export async function setPrefs(patch: Partial<LocalPrefs>): Promise<LocalPrefs> {
  const cur = await getPrefs();
  const next = { ...cur, ...patch };
  await chrome.storage.local.set({ [KEY]: next });
  return next;
}

export async function markDirty(key: string): Promise<void> {
  const cur = await getPrefs();
  if (!cur.dirtyKeys.includes(key)) await setPrefs({ dirtyKeys: [...cur.dirtyKeys, key] });
}

export async function clearDirty(key: string): Promise<void> {
  const cur = await getPrefs();
  await setPrefs({ dirtyKeys: cur.dirtyKeys.filter((k) => k !== key) });
}

/** 应用桌面端快照中的阅读偏好（以桌面端值为准） */
export async function applySnapshotReading(reading: { level: string; density: string; boldMode?: string }): Promise<void> {
  const cur = await getPrefs();
  if (cur.dirtyKeys.length > 0) return; // 本地有待同步修改时不被覆盖
  await setPrefs({
    level: reading.level,
    density: reading.density as Density,
    boldMode: (reading.boldMode as BoldMode) || cur.boldMode,
  });
}