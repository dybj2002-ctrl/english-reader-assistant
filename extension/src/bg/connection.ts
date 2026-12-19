import { API_PORT_END, API_PORT_START, EXTENSION_VERSION, HEADER_CLIENT, PROTOCOL_VERSION, type HealthData } from '@er/shared';
import { getToken } from '@/src/store/token';

export type ConnStateName = 'connected' | 'disconnected' | 'error';
export interface ConnState {
  state: ConnStateName;
  reason?: string;
  appVersion?: string;
  apiVersion?: string;
  port?: number;
  paired?: boolean;
  checkedAt?: number;
}

const PORT_KEY = 'er.conn.port';
const PORT_TS_KEY = 'er.conn.portTs';
const STATE_KEY = 'er.conn.state';
const PORT_CACHE_MS = 5 * 60 * 1000;
/** 连接状态有效期：超过后 ensureConnected 需重新探测（桌面端可能已重启换端口） */
const STATE_FRESH_MS = 30_000;

async function getSession<T>(key: string): Promise<T | null> {
  const area = chrome.storage.session ?? chrome.storage.local;
  const v = await area.get(key);
  return (v[key] as T) ?? null;
}
async function setSession(key: string, value: unknown): Promise<void> {
  const area = chrome.storage.session ?? chrome.storage.local;
  await area.set({ [key]: value });
}

export function clientHeader(): string {
  return `ext/${EXTENSION_VERSION}`;
}

function withTimeout(ms: number): { signal: AbortSignal; cancel: () => void } {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  return { signal: ctrl.signal, cancel: () => clearTimeout(t) };
}

export function compareSemver(a: string, b: string): number {
  const pa = a.split('.').map((n) => parseInt(n, 10) || 0);
  const pb = b.split('.').map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < 3; i++) {
    if ((pa[i] || 0) !== (pb[i] || 0)) return (pa[i] || 0) - (pb[i] || 0);
  }
  return 0;
}

export async function getConnState(): Promise<ConnState> {
  return (await getSession<ConnState>(STATE_KEY)) ?? { state: 'disconnected' };
}

async function setConnState(s: ConnState): Promise<ConnState> {
  const next = { ...s, checkedAt: Date.now() };
  await setSession(STATE_KEY, next);
  return next;
}

async function probePort(port: number): Promise<{ ok: boolean; health?: HealthData }> {
  const { signal, cancel } = withTimeout(300);
  try {
    const res = await fetch(`http://127.0.0.1:${port}/v1/health`, {
      method: 'GET',
      headers: { [HEADER_CLIENT]: clientHeader() },
      signal,
    });
    cancel();
    if (!res.ok) return { ok: false };
    const json = await res.json();
    if (json?.ok && json.data) return { ok: true, health: json.data as HealthData };
    return { ok: false };
  } catch {
    cancel();
    return { ok: false };
  }
}

export async function discoverAndCheck(force = false): Promise<ConnState> {
  const storage = await chrome.storage.local.get([PORT_KEY, PORT_TS_KEY]);
  const cachedPort = storage[PORT_KEY] as number | undefined;
  const cachedTs = (storage[PORT_TS_KEY] as number) || 0;
  const token = await getToken();

  if (!force && cachedPort && Date.now() - cachedTs < PORT_CACHE_MS) {
    const r = await probePort(cachedPort);
    if (r.ok && r.health) return finalize(r.health, cachedPort, token !== null);
    await chrome.storage.local.remove([PORT_KEY, PORT_TS_KEY]);
  }

  // 47100–47109 依次探测（并发 3，每个 300ms）
  const ports: number[] = [];
  for (let p = API_PORT_START; p <= API_PORT_END; p++) ports.push(p);
  let found: { port: number; health: HealthData } | null = null;
  const queue = ports.slice();
  const workers = Array.from({ length: 3 }, async () => {
    while (queue.length && !found) {
      const port = queue.shift()!;
      const r = await probePort(port);
      if (r.ok && r.health) { found = { port, health: r.health }; break; }
    }
  });
  await Promise.all(workers);
  const hit = found as { port: number; health: HealthData } | null;
  if (hit) {
    await chrome.storage.local.set({ [PORT_KEY]: hit.port, [PORT_TS_KEY]: Date.now() });
    return finalize(hit.health, hit.port, token !== null);
  }
  return setConnState({ state: 'disconnected', reason: 'desktop_not_running' });
}

function finalize(h: HealthData, port: number, hasToken: boolean): Promise<ConnState> {
  const majorOk = String(h.apiVersion).split('.')[0] === String(PROTOCOL_VERSION);
  if (!majorOk || compareSemver(EXTENSION_VERSION, h.minExtensionVersion) < 0) {
    return setConnState({ state: 'error', reason: 'ER-1004', appVersion: h.appVersion, apiVersion: h.apiVersion, port, paired: h.paired });
  }
  return setConnState({
    state: 'connected', appVersion: h.appVersion, apiVersion: h.apiVersion, port, paired: hasToken && h.paired,
  });
}

export async function getPort(): Promise<number | null> {
  const storage = await chrome.storage.local.get(PORT_KEY);
  return (storage[PORT_KEY] as number) ?? null;
}

export interface ApiResult {
  ok: boolean;
  status: number;
  json?: any;
  error?: { code: string; message: string; details?: unknown };
  networkError?: boolean;
}

/** Service Worker 唯一出网口：带鉴权与错误归一化的回环 API 请求 */
export async function apiFetch(path: string, init: { method?: string; body?: unknown; timeoutMs?: number; skipAuth?: boolean } = {}, allowRebind = true): Promise<ApiResult> {
  let port = await getPort();
  if (!port) {
    const st = await discoverAndCheck(true);
    port = st.port ?? null;
  }
  if (!port) return { ok: false, status: 0, networkError: true, error: { code: 'ER-NETWORK', message: '桌面端未启动' } };
  const token = init.skipAuth ? null : await getToken();
  const headers: Record<string, string> = { [HEADER_CLIENT]: clientHeader() };
  if (init.body !== undefined) headers['Content-Type'] = 'application/json';
  if (token) headers['Authorization'] = `Bearer ${token.token}`;
  const { signal, cancel } = withTimeout(init.timeoutMs ?? 15000);
  try {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method: init.method ?? 'GET',
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
      signal,
    });
    cancel();
    let json: any = null;
    try { json = await res.json(); } catch { json = null; }
    if (res.status === 401) {
      await setConnState({ state: 'error', reason: json?.error?.code || 'ER-1001', port });
    } else if (res.status === 426) {
      await setConnState({ state: 'error', reason: 'ER-1004', port });
    }
    if (json && json.ok === true) return { ok: true, status: res.status, json };
    return {
      ok: false, status: res.status, json,
      error: { code: json?.error?.code || `HTTP-${res.status}`, message: json?.error?.message || `HTTP ${res.status}`, details: json?.error?.details },
    };
  } catch (e: any) {
    cancel();
    const isAbort = e?.name === 'AbortError';
    // 连接失败且请求未被主动超时中止：大概率是缓存的旧端口失效（桌面端重启换端口），
    // 清掉端口缓存强制重新发现并重试一次，避免 outbox 排水、快照拉取静默失败
    if (allowRebind && !isAbort) {
      await chrome.storage.local.remove([PORT_KEY, PORT_TS_KEY]).catch(() => undefined);
      const st = await discoverAndCheck(true);
      if (st.port) return apiFetch(path, init, false);
    }
    return { ok: false, status: 0, networkError: true, error: { code: 'ER-NETWORK', message: isAbort ? '请求超时' : String(e?.message || e) } };
  }
}

export async function ensureConnected(): Promise<boolean> {
  const st = await getConnState();
  // 缓存的 connected 状态有时效：桌面端关闭再打开可能换了端口，旧状态会让后续请求
  // 打到失效端口上（outbox 排水静默失败的根因之一），过期后强制重新探测
  const fresh = st.state === 'connected'
    && typeof st.checkedAt === 'number'
    && Date.now() - st.checkedAt < STATE_FRESH_MS;
  if (fresh) return true;
  const next = await discoverAndCheck(false);
  return next.state === 'connected';
}