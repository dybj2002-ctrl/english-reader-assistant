export class UiErr extends Error { code: string; constructor(code: string, msg: string) { super(msg); this.code = code; } }
let seq = 0;
export function bgCall<T = any>(type: string, payload?: any, timeoutMs = 20000): Promise<T> {
  const reqId = `u-${Date.now()}-${++seq}`;
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new UiErr('ER-TIMEOUT', '后台响应超时')), timeoutMs);
    chrome.runtime.sendMessage({ v: 1, type, reqId, payload }, (resp: any) => {
      clearTimeout(timer);
      const err = chrome.runtime.lastError;
      if (err) { reject(new UiErr('ER-DISCONNECTED', err.message || '扩展后台已重启')); return; }
      if (!resp) { reject(new UiErr('ER-EMPTY', '无响应')); return; }
      if (resp.ok) resolve(resp.data as T);
      else reject(new UiErr(resp.error?.code || 'ER-INTERNAL', resp.error?.message || '请求失败'));
    });
  });
}