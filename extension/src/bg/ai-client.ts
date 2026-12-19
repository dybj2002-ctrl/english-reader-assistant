import { API_PATHS, ER, shouldAutoRetry } from '@er/shared';
import { apiFetch, ensureConnected } from './connection';

const SESSION_FLAG_KEY = 'er.ai.sessionFlag';

interface SessionFlag { day: string; disabled: boolean; exhausted: boolean }

function localDay(): string {
  const d = new Date();
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

async function getFlag(): Promise<SessionFlag> {
  const area = chrome.storage.session ?? chrome.storage.local;
  const v = await area.get(SESSION_FLAG_KEY);
  const today = localDay();
  const f = v[SESSION_FLAG_KEY] as SessionFlag | undefined;
  if (!f || f.day !== today) return { day: today, disabled: false, exhausted: false };
  return f;
}
async function setFlag(patch: Partial<SessionFlag>): Promise<void> {
  const area = chrome.storage.session ?? chrome.storage.local;
  const cur = await getFlag();
  await area.set({ [SESSION_FLAG_KEY]: { ...cur, ...patch } });
}

export async function getAiSessionFlag(): Promise<SessionFlag> { return getFlag(); }

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function postAi<T extends { status: string }>(path: string, body: unknown, timeoutMs = 26000): Promise<{ status: T['status']; data?: T; error?: string; errorCode?: string }> {
  const flag = await getFlag();
  if (flag.disabled) return { status: 'failed' as any, errorCode: ER.AI_NOT_CONFIGURED, error: '本次会话 AI 不可用（未配置或鉴权失败）' };
  if (flag.exhausted) return { status: 'failed' as any, errorCode: ER.AI_QUOTA_EXCEEDED, error: '今日 AI 额度已用完' };
  if (!(await ensureConnected())) return { status: 'failed' as any, errorCode: 'ER-NETWORK', error: '桌面端未启动' };

  for (let attempt = 0; attempt < 2; attempt++) {
    const res = await apiFetch(path, { method: 'POST', body, timeoutMs });
    if (res.networkError) {
      if (attempt === 0) { await sleep(800); continue; }
      return { status: 'failed' as any, errorCode: 'ER-NETWORK', error: '桌面端未响应' };
    }
    if (!res.ok) {
      if (res.error?.code === ER.AI_NOT_CONFIGURED) { await setFlag({ disabled: true }); return { status: 'failed' as any, errorCode: ER.AI_NOT_CONFIGURED, error: res.error.message }; }
      if (res.error?.code === ER.AI_QUOTA_EXCEEDED) { await setFlag({ exhausted: true }); return { status: 'failed' as any, errorCode: ER.AI_QUOTA_EXCEEDED, error: res.error.message }; }
      return { status: 'failed' as any, errorCode: res.error?.code, error: res.error?.message };
    }
    const data = res.json.data as any;
    if (data.status === 'done' || data.status === 'degraded') return { status: data.status, data: data as T, error: data.message, errorCode: data.errorCode };
    // failed：仅 retryable=true 自动重试一次（per-provider）
    if (attempt === 0 && shouldAutoRetry(data)) {
      await sleep(900);
      continue;
    }
    if (data.errorCode === ER.AI_NOT_CONFIGURED) await setFlag({ disabled: true });
    if (data.errorCode === ER.AI_QUOTA_EXCEEDED) await setFlag({ exhausted: true });
    return { status: 'failed' as any, data: data as T, error: data.message, errorCode: data.errorCode };
  }
  return { status: 'failed' as any, error: 'AI 请求失败' };
}

export async function aiWordMeanings(payload: unknown) {
  return postAi<any>(API_PATHS.aiWordMeanings, payload, 26000);
}

export async function aiSentenceStructure(payload: unknown) {
  return postAi<any>(API_PATHS.aiSentenceStructure, payload, 30000);
}