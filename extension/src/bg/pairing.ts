import { API_PATHS, EXTENSION_VERSION, ER } from '@er/shared';
import { apiFetch, discoverAndCheck } from './connection';
import { setToken, clearToken } from '@/src/store/token';
import { pullSnapshot } from './snapshot-service';
import { drainOutbox } from './outbox-sync';

export async function claimPair(code: string): Promise<{ ok: boolean; error?: string; clientId?: string }> {
  const st = await discoverAndCheck(true);
  if (st.state !== 'connected') return { ok: false, error: '桌面端未启动或连接异常' };
  const clean = code.replace(/\D/g, '');
  if (clean.length !== 6) return { ok: false, error: '请输入 6 位数字配对码' };
  const res = await apiFetch(API_PATHS.pairClaim, {
    method: 'POST', skipAuth: true,
    body: { code: clean, clientName: 'Chrome Extension', clientVersion: EXTENSION_VERSION },
    timeoutMs: 8000,
  });
  if (!res.ok) return { ok: false, error: res.error?.code || '配对失败' };
  const { token, clientId } = res.json.data;
  await setToken(token, clientId);
  await discoverAndCheck(true);
  // 串行：先把本地暂存（outbox）写入桌面端，再拉快照。
  // 若并发执行，快照会在 mutations 落库前抓取，outbox 中待同步的词从快照消失，
  // 造成 inLib 丢失、已标注词被“反向取消标注”。
  void (async () => {
    try { await drainOutbox(); } catch { /* 排水失败保留 pending，快照合并逻辑会兜底保留本地词条 */ }
    await pullSnapshot(true).catch(() => undefined);
  })();
  return { ok: true, clientId };
}

export async function revokePair(): Promise<void> {
  try {
    await apiFetch(API_PATHS.pairRevoke, { method: 'POST', body: {} });
  } catch { /* ignore */ }
  await clearToken();
  await discoverAndCheck(true);
  void chrome.runtime.sendMessage({ type: 'outbox.changed' }).catch(() => undefined);
}

export function mapPairError(code: string | undefined): string {
  switch (code) {
    case ER.PAIR_CODE_INVALID: return '配对码不正确，请核对桌面端显示的数字';
    case ER.PAIR_CODE_EXPIRED: return '配对码已过期或已使用，请在桌面端重新生成';
    case ER.RATE_LIMITED: return '尝试次数过多，请稍后再试';
    default: return code ? `配对失败：${code}` : '配对失败';
  }
}