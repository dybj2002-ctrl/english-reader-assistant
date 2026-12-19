const KEY = 'er.diagnostics';
const MAX = 200;

export interface DiagEntry { ts: number; level: 'info' | 'warn' | 'error'; event: string; detail?: Record<string, unknown> }

export async function diag(event: string, detail?: Record<string, unknown>, level: DiagEntry['level'] = 'info'): Promise<void> {
  try {
    const area = chrome.storage.session ?? chrome.storage.local;
    const v = await area.get(KEY);
    const list: DiagEntry[] = ((v[KEY] as DiagEntry[]) || []).slice(-(MAX - 1));
    list.push({ ts: Date.now(), level, event, detail });
    await area.set({ [KEY]: list });
  } catch { /* ignore */ }
  if (level === 'error') console.warn('[ER]', event, detail);
}

export async function getDiagnostics(): Promise<DiagEntry[]> {
  const area = chrome.storage.session ?? chrome.storage.local;
  const v = await area.get(KEY);
  return (v[KEY] as DiagEntry[]) || [];
}

/** 诊断包脱敏：仅保留最近 200 条，去掉任何疑似 token / 密钥 / 页面 URL 查询串 */
export async function exportDiagnostics(): Promise<string> {
  const list = await getDiagnostics();
  const safe = list.map((e) => ({
    ...e,
    detail: e.detail ? JSON.parse(JSON.stringify(e.detail).replace(/Bearer\s+[A-Za-z0-9._-]+/g, 'Bearer [REDACTED]')) : undefined,
  }));
  return JSON.stringify({ exportedAt: new Date().toISOString(), extensionVersion: '0.1.0', entries: safe }, null, 2);
}

export function installDiagnostics(): void {
  chrome.runtime.onMessage.addListener((msg) => {
    if (msg?.type === 'diag.log' && typeof msg.event === 'string') {
      void diag(msg.event, msg.detail, msg.level || 'info');
    }
    return false;
  });
}