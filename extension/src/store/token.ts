export interface TokenBundle {
  token: string;
  clientId: string;
}

export async function getToken(): Promise<TokenBundle | null> {
  const v = await chrome.storage.local.get(['er.auth.token', 'er.auth.clientId']);
  if (!v['er.auth.token']) return null;
  return { token: v['er.auth.token'] as string, clientId: (v['er.auth.clientId'] as string) || '' };
}

export async function setToken(token: string, clientId: string): Promise<void> {
  await chrome.storage.local.set({ 'er.auth.token': token, 'er.auth.clientId': clientId });
}

export async function clearToken(): Promise<void> {
  await chrome.storage.local.remove(['er.auth.token', 'er.auth.clientId']);
}