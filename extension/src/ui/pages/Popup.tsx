import React, { useCallback, useEffect, useState } from 'react';
import { Alert, Box, Button, Chip, Divider, Stack, TextField, Typography } from '@mui/material';
import { bgCall } from '../bg-call';

interface ConnState { state: string; reason?: string; appVersion?: string; paired?: boolean; port?: number }

export default function Popup() {
  const [conn, setConn] = useState<ConnState>({ state: 'disconnected' });
  const [code, setCode] = useState('');
  const [pairMsg, setPairMsg] = useState<{ kind: 'error' | 'success'; text: string } | null>(null);
  const [pairing, setPairing] = useState(false);
  const [outbox, setOutbox] = useState({ total: 0, pending: 0, failed: 0 });
  const [prefs, setPrefs] = useState<any>({ level: 'L2', density: 'standard' });
  const [snapInfo, setSnapInfo] = useState<{ seq: number; words: number }>({ seq: 0, words: 0 });

  const refresh = useCallback(async () => {
    try {
      const c = await bgCall<ConnState>('conn.refresh');
      setConn(c);
      setOutbox(await bgCall('outbox.summary'));
      setPrefs(await bgCall('prefs.get'));
      const s = await bgCall('snapshot.get', { force: false });
      const snap = s?.snapshot;
      setSnapInfo({ seq: snap?.seq ?? 0, words: snap ? Object.keys(snap.words || {}).length : 0 });
    } catch (e: any) {
      setConn({ state: 'error', reason: e?.message });
    }
  }, []);

  useEffect(() => { void refresh(); }, [refresh]);

  const claim = async () => {
    setPairing(true); setPairMsg(null);
    try {
      await bgCall('pair.claim', { code });
      setPairMsg({ kind: 'success', text: '配对成功，已开始同步词库与设置' });
      setCode('');
      await refresh();
    } catch (e: any) {
      setPairMsg({ kind: 'error', text: e?.message || '配对失败' });
    } finally { setPairing(false); }
  };

  const connected = conn.state === 'connected';
  const paired = connected && conn.paired;

  return (
    <Box sx={{ width: 360, p: 2, bgcolor: '#fff' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography variant="subtitle1" fontWeight={700}>外刊学习助手</Typography>
        <Chip size="small" label={connected ? (paired ? '已连接·已配对' : '已连接·未配对') : conn.state === 'error' ? '连接异常' : '桌面端未运行'}
          color={connected ? (paired ? 'success' : 'warning') : 'default'} />
      </Stack>
      <Typography variant="caption" color="text.secondary">
        {connected ? `桌面端 ${conn.appVersion || ''} · 端口 ${conn.port || '-'}` : '请启动桌面端《外刊学习助手》'}
      </Typography>

      {!paired && (
        <Box sx={{ mt: 1.5, p: 1.5, bgcolor: '#f8fafc', borderRadius: 2, border: '1px solid #e2e8f0' }}>
          <Typography variant="body2" fontWeight={600} sx={{ mb: 0.5 }}>输入桌面端显示的 6 位配对码</Typography>
          <Stack direction="row" spacing={1}>
            <TextField size="small" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="000000" inputProps={{ inputMode: 'numeric', style: { letterSpacing: 4, fontWeight: 700, fontSize: 18 } }} sx={{ flex: 1 }} />
            <Button variant="contained" disabled={pairing || code.length !== 6} onClick={() => void claim()}>
              {pairing ? '配对中' : '配对'}
            </Button>
          </Stack>
          {pairMsg && <Alert severity={pairMsg.kind} sx={{ mt: 1, py: 0 }}>{pairMsg.text}</Alert>}
        </Box>
      )}

      <Divider sx={{ my: 1.5 }} />

      <Stack direction="row" spacing={1} flexWrap="wrap" useFlexGap sx={{ mb: 1 }}>
        <Chip size="small" label={`等级 ${prefs.level}`} />
        <Chip size="small" label={`密度 ${prefs.density}`} />
        <Chip size="small" label={`快照 #${snapInfo.seq} · ${snapInfo.words} 词`} />
      </Stack>

      <Stack direction="row" spacing={1} sx={{ mb: 1 }}>
        <Chip size="small" variant="outlined" label={`待同步 ${outbox.pending}`} color={outbox.pending > 0 ? 'warning' : 'default'} />
        <Chip size="small" variant="outlined" label={`失败 ${outbox.failed}`} color={outbox.failed > 0 ? 'error' : 'default'} />
        <Chip size="small" variant="outlined" label={`暂存 ${outbox.total}/2000`} />
      </Stack>

      {outbox.pending > 0 && (
        <Button size="small" variant="outlined" fullWidth sx={{ mb: 1 }}
          onClick={async () => { try { await bgCall('outbox.drain'); await refresh(); } catch (e: any) { setPairMsg({ kind: 'error', text: e?.message }); } }}>
          立即同步暂存
        </Button>
      )}

      <Stack direction="row" spacing={1}>
        <Button size="small" variant="contained" fullWidth
          onClick={async () => { try { const win = await chrome.windows.getCurrent(); if (win.id !== undefined) await chrome.sidePanel.open({ windowId: win.id }); else throw new Error('no window'); } catch { await chrome.tabs.create({ url: chrome.runtime.getURL('sidepanel.html') }); } }}>
          打开侧边栏
        </Button>
        <Button size="small" variant="outlined" fullWidth onClick={() => chrome.runtime.openOptionsPage()}>设置</Button>
      </Stack>
      <Typography variant="caption" color="text.secondary" sx={{ display: 'block', mt: 1.5 }}>
        本地优先：未配对时划词与例句先存入暂存（≤2000 条），配对后自动同步；无遥测、无崩溃上报。
      </Typography>
    </Box>
  );
}