import type { PackChannel } from '@/src/pack/packs';

export type ProviderErrorKind = 'network' | 'timeout' | 'rate_limited' | 'server' | 'parse' | 'aborted' | 'bad_request' | 'disabled';

export class ProviderError extends Error {
  kind: ProviderErrorKind;
  status?: number;
  constructor(kind: ProviderErrorKind, message: string, status?: number) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
  get retryable(): boolean {
    return this.kind === 'network' || this.kind === 'timeout' || this.kind === 'server' || this.kind === 'parse';
  }
}

export interface TranslateOptions { signal?: AbortSignal }

export interface TranslationProvider {
  id: string;
  translate(texts: string[], targetLang: string, opts?: TranslateOptions): Promise<string[]>;
}

function targetFor(type: PackChannel['type'], lang: string): string {
  const l = lang.toLowerCase();
  if (type === 'google-gtx') {
    if (l.startsWith('zh')) return 'zh-CN';
    return lang;
  }
  if (l.startsWith('zh')) return 'zh-Hans';
  return lang;
}

async function fetchWithTimeout(url: string, init: RequestInit, timeoutMs: number, outer?: AbortSignal): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new DOMException('timeout', 'TimeoutError')), timeoutMs);
  const onAbort = () => ctrl.abort(new DOMException('aborted', 'AbortError'));
  if (outer) {
    if (outer.aborted) { clearTimeout(timer); throw new ProviderError('aborted', '已取消'); }
    outer.addEventListener('abort', onAbort, { once: true });
  }
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    return res;
  } catch (e: any) {
    if (outer?.aborted) throw new ProviderError('aborted', '已取消');
    if (e?.name === 'TimeoutError' || ctrl.signal.reason?.name === 'TimeoutError') throw new ProviderError('timeout', '请求超时');
    throw new ProviderError('network', String(e?.message || e));
  } finally {
    clearTimeout(timer);
    outer?.removeEventListener('abort', onAbort);
  }
}

function mapHttp(status: number): ProviderError {
  if (status === 429 || status === 403) return new ProviderError('rate_limited', `HTTP ${status}`, status);
  if (status >= 500) return new ProviderError('server', `HTTP ${status}`, status);
  if (status === 400 || status === 413) return new ProviderError('bad_request', `HTTP ${status}`, status);
  return new ProviderError('server', `HTTP ${status}`, status);
}

export class GoogleGtxProvider implements TranslationProvider {
  id: string;
  constructor(private cfg: PackChannel) { this.id = cfg.id; }
  async translate(texts: string[], targetLang: string, opts?: TranslateOptions): Promise<string[]> {
    const tl = targetFor('google-gtx', targetLang);
    const qs = texts.map((t) => `q=${encodeURIComponent(t)}`).join('&');
    const url = `${this.cfg.endpoint}?client=gtx&sl=en&tl=${encodeURIComponent(tl)}&dt=t&${qs}`;
    const res = await fetchWithTimeout(url, { method: 'GET' }, this.cfg.timeoutMs, opts?.signal);
    if (!res.ok) throw mapHttp(res.status);
    let data: any;
    try { data = await res.json(); } catch { throw new ProviderError('parse', '响应非 JSON'); }
    if (!Array.isArray(data) || !Array.isArray(data[0])) throw new ProviderError('parse', '响应结构异常');
    // data[0] 为句子级片段数组，拼接同一文本的片段；多 q 时通常按顺序返回
    let joined = '';
    for (const seg of data[0]) {
      if (Array.isArray(seg) && typeof seg[0] === 'string') joined += seg[0];
    }
    if (texts.length === 1) return [joined.trim()];
    // 多文本：优先用 data[0] 的完整译文按换行/原文对齐；若无法拆分则返回整体结果给首个文本
    return alignMulti(texts, joined, data);
  }
}

function alignMulti(texts: string[], joined: string, _raw: any): string[] {
  // 对多 q 请求，Google 通常将每条 q 的译文以片段顺序返回并保留原换行；按换行拆分做尽力对齐
  const parts = joined.split(/\n+/).map((s) => s.trim()).filter(Boolean);
  if (parts.length === texts.length) return parts;
  // 无法可靠对齐 → 视为解析失败，让上层退化为逐条请求
  throw new ProviderError('parse', '多段响应无法对齐');
}

export class MsEdgeFreeProvider implements TranslationProvider {
  id: string;
  private tokenCache: { token: string; expiresAt: number } | null = null;
  constructor(private cfg: PackChannel) { this.id = cfg.id; }

  private async getToken(signal?: AbortSignal): Promise<string> {
    if (this.tokenCache && this.tokenCache.expiresAt > Date.now() + 30000) return this.tokenCache.token;
    const authUrl = this.cfg.authEndpoint;
    if (!authUrl) throw new ProviderError('disabled', '缺少 authEndpoint');
    const res = await fetchWithTimeout(authUrl, { method: 'GET' }, this.cfg.timeoutMs, signal);
    if (!res.ok) throw mapHttp(res.status);
    const token = (await res.text()).trim();
    if (!token || token.length < 20) throw new ProviderError('parse', 'token 为空');
    this.tokenCache = { token, expiresAt: Date.now() + (this.cfg.tokenTtlMs ?? 480000) };
    return token;
  }

  async translate(texts: string[], targetLang: string, opts?: TranslateOptions): Promise<string[]> {
    const token = await this.getToken(opts?.signal);
    const to = targetFor('ms-edge-free', targetLang);
    const url = `${this.cfg.endpoint}${this.cfg.endpoint.includes('?') ? '&' : '?'}from=en&to=${encodeURIComponent(to)}`;
    const res = await fetchWithTimeout(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(texts.map((Text) => ({ Text }))),
    }, this.cfg.timeoutMs, opts?.signal);
    if (res.status === 401) { this.tokenCache = null; throw new ProviderError('server', 'HTTP 401', 401); }
    if (!res.ok) throw mapHttp(res.status);
    let data: any;
    try { data = await res.json(); } catch { throw new ProviderError('parse', '响应非 JSON'); }
    if (!Array.isArray(data) || data.length !== texts.length) throw new ProviderError('parse', '响应条数不匹配');
    return data.map((d: any) => {
      const t = d?.translations?.[0]?.text;
      if (typeof t !== 'string') throw new ProviderError('parse', '缺少译文');
      return t.trim();
    });
  }
}

export function createProvider(cfg: PackChannel): TranslationProvider {
  if (cfg.type === 'google-gtx') return new GoogleGtxProvider(cfg);
  if (cfg.type === 'ms-edge-free') return new MsEdgeFreeProvider(cfg);
  throw new ProviderError('disabled', `未知通道类型 ${(cfg as any).type}`);
}