export class BgError extends Error {
  code: string;
  constructor(code: string, message: string) { super(message); this.code = code; }
}

let seq = 0;

export function sendBg<T = any>(type: string, payload?: any, timeoutMs = 15000): Promise<T> {
  const reqId = `c-${Date.now()}-${++seq}`;
  return new Promise<T>((resolve, reject) => {
    let done = false;
    const timer = setTimeout(() => {
      if (done) return;
      done = true;
      reject(new BgError('ER-TIMEOUT', '后台响应超时'));
    }, timeoutMs);
    try {
      chrome.runtime.sendMessage({ v: 1, type, reqId, payload }, (resp: any) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        const err = chrome.runtime.lastError;
        if (err) { reject(new BgError('ER-DISCONNECTED', err.message || '扩展后台已重启，请刷新页面')); return; }
        if (!resp) { reject(new BgError('ER-EMPTY', '无响应')); return; }
        if (resp.ok) resolve(resp.data as T);
        else reject(new BgError(resp.error?.code || 'ER-INTERNAL', resp.error?.message || '请求失败'));
      });
    } catch (e: any) {
      done = true; clearTimeout(timer);
      reject(new BgError('ER-DISCONNECTED', String(e?.message || e)));
    }
  });
}