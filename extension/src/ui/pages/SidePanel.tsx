import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Divider, FormControl, FormControlLabel, InputLabel, MenuItem,
  Select, Stack, Switch, Tab, Tabs, Typography,
} from '@mui/material';
import { bgCall } from '../bg-call';
import { OUTBOUND_LIST } from '@er/shared';

interface OutboxItem { queueId: string; op: string; createdAt: string; status: string; retryCount: number; lastError?: { code: string; message: string }; payload?: any }

export default function SidePanel() {
  const [tab, setTab] = useState(0);
  const [outbox, setOutbox] = useState<OutboxItem[]>([]);
  const [summary, setSummary] = useState({ total: 0, pending: 0, failed: 0 });
  const [prefs, setPrefs] = useState<any>({ level: 'L2', density: 'standard', boldMode: 'visual', displayMode: 'bilingual', offlineMode: false, annotateEnabled: true, annotateSentences: true, dirtyKeys: [] });
  const [providers, setProviders] = useState<Array<{ id: string; displayName: string; coolingUntil: number | null; failures: number; lastError?: string }>>([]);
  const [cache, setCache] = useState({ entries: 0, bytes: 0 });
  const [ai, setAi] = useState<any>(null);
  const [conn, setConn] = useState<any>({ state: 'disconnected' });
  const [msg, setMsg] = useState<string | null>(null);
  const [exported, setExported] = useState<string>('');

  const refresh = useCallback(async () => {
    try {
      setConn(await bgCall('conn.state'));
      setSummary(await bgCall('outbox.summary'));
      setOutbox((await bgCall('outbox.list', { limit: 100 })).map((r: any) => ({ ...r })));
      setPrefs(await bgCall('prefs.get'));
      setProviders(await bgCall('trans.status'));
      setCache(await bgCall('trans.cacheStats'));
      try { setAi(await bgCall('ai.status')); } catch { setAi(null); }
    } catch (e: any) { setMsg(e?.message || String(e)); }
  }, []);

  useEffect(() => {
    void refresh();
    const onChange = () => { void refresh(); };
    chrome.storage.onChanged.addListener(onChange);
    const t = setInterval(() => { void refresh(); }, 10000);
    return () => { chrome.storage.onChanged.removeListener(onChange); clearInterval(t); };
  }, [refresh]);

  const setPref = async (key: string, value: any) => {
    try {
      const next = await bgCall('prefs.set', { [key]: value });
      setPrefs(next);
      if (key === 'level' || key === 'density' || key === 'boldMode') {
        const map: Record<string, string> = { level: 'level.current', density: 'annotation.density', boldMode: 'annotation.boldMode' };
        await bgCall('settings.update', { key: map[key], value }).catch((e: any) => setMsg(`已本地生效，同步桌面端失败：${e?.message}`));
      }
      void chrome.tabs.query({}, (tabs) => { for (const t of tabs) if (t.id !== undefined) chrome.tabs.sendMessage(t.id, { type: 'er.prefs.changed' }).catch(() => undefined); });
    } catch (e: any) { setMsg(e?.message || String(e)); }
  };

  return (
    <Box sx={{ p: 2, bgcolor: '#f8fafc', minHeight: '100vh' }}>
      <Stack direction="row" alignItems="center" justifyContent="space-between" sx={{ mb: 1 }}>
        <Typography variant="h6" fontWeight={700}>学习面板</Typography>
        <Chip size="small" label={conn.state === 'connected' ? `已连接 ${conn.appVersion || ''}` : '未连接桌面端'} color={conn.state === 'connected' ? 'success' : 'default'} />
      </Stack>
      {msg && <Alert severity="warning" onClose={() => setMsg(null)} sx={{ mb: 1 }}>{msg}</Alert>}
      <Tabs value={tab} onChange={(_, v) => setTab(v)} variant="scrollable" sx={{ mb: 1.5 }}>
        <Tab label="标注" /><Tab label="翻译" /><Tab label="暂存" /><Tab label="数据" />
      </Tabs>

      {tab === 0 && (
        <Stack spacing={1.5}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>阅读档位（立即生效并同步桌面端）</Typography>
            <Stack spacing={1.2}>
              <FormControl size="small" fullWidth>
                <InputLabel>等级</InputLabel>
                <Select label="等级" value={prefs.level} onChange={(e) => void setPref('level', e.target.value)}>
                  {['L0', 'L1', 'L2', 'L3', 'L4', 'L5'].map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl size="small" fullWidth>
                <InputLabel>标注密度</InputLabel>
                <Select label="标注密度" value={prefs.density} onChange={(e) => void setPref('density', e.target.value)}>
                  <MenuItem value="light">轻度（×0.6）</MenuItem><MenuItem value="standard">标准（×1.0）</MenuItem><MenuItem value="strong">强力（×1.4，封顶 1.2 倍目标）</MenuItem>
                </Select>
              </FormControl>
              <FormControl size="small" fullWidth>
                <InputLabel>加粗方式</InputLabel>
                <Select label="加粗方式" value={prefs.boldMode} onChange={(e) => void setPref('boldMode', e.target.value)}>
                  <MenuItem value="visual">视觉强调（底色+虚线）</MenuItem><MenuItem value="weight">字重加粗</MenuItem>
                </Select>
              </FormControl>
            </Stack>
            {prefs.dirtyKeys?.length > 0 && <Typography variant="caption" color="warning.main" sx={{ display: 'block', mt: 1 }}>待同步偏好：{prefs.dirtyKeys.join('、')}</Typography>}
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>标注与句子</Typography>
            <FormControlLabel control={<Switch checked={!!prefs.annotateEnabled} onChange={(e) => void setPref('annotateEnabled', e.target.checked)} />} label="启用页面标注" />
            <br />
            <FormControlLabel control={<Switch checked={!!prefs.annotateSentences} onChange={(e) => void setPref('annotateSentences', e.target.checked)} />} label="难句标记" />
            <Typography variant="caption" color="text.secondary" display="block">
              顽固词与已入库词按快照标注；点击标注词可查看释义、保存例句；划词可查词/收词/翻译/拆解/收句。
            </Typography>
          </CardContent></Card>
        </Stack>
      )}

      {tab === 1 && (
        <Stack spacing={1.5}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>翻译显示</Typography>
            <FormControl size="small" fullWidth sx={{ mb: 1 }}>
              <InputLabel>显示模式</InputLabel>
              <Select label="显示模式" value={prefs.displayMode} onChange={(e) => void setPref('displayMode', e.target.value)}>
                <MenuItem value="bilingual">双语对照</MenuItem><MenuItem value="hover">悬停显示</MenuItem><MenuItem value="translation_only">仅译文</MenuItem>
              </Select>
            </FormControl>
            <FormControlLabel control={<Switch checked={!!prefs.offlineMode} onChange={(e) => void setPref('offlineMode', e.target.checked)} />} label="离线模式（仅使用本地翻译缓存）" />
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>翻译通道（顺序回退）</Typography>
            {providers.map((p) => (
              <Stack key={p.id} direction="row" justifyContent="space-between" alignItems="center" sx={{ py: 0.5 }}>
                <Box>
                  <Typography variant="body2">{p.displayName}</Typography>
                  <Typography variant="caption" color="text.secondary">{p.id}{p.lastError ? ` · ${p.lastError}` : ''}</Typography>
                </Box>
                <Chip size="small" label={p.coolingUntil ? `冷却 ${Math.ceil((p.coolingUntil - Date.now()) / 1000)}s` : '可用'} color={p.coolingUntil ? 'warning' : 'success'} />
              </Stack>
            ))}
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
              仅当用户主动翻译时发送待译文本片段；不发送 URL、cookie 或学习数据。
            </Typography>
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>AI 拆解与释义（由桌面端代理）</Typography>
            {ai?.configured ? (
              <Typography variant="body2">模型：{ai.model} · 今日剩余 {ai.dailyRemaining}/{ai.dailyCap} 次</Typography>
            ) : (
              <Typography variant="body2" color="text.secondary">{conn.state === 'connected' ? '未配置 AI 模型（请在桌面端设置）' : '桌面端未连接'}</Typography>
            )}
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 0.5 }}>API Key 仅保存在桌面端系统凭据库，扩展不接触明文。</Typography>
          </CardContent></Card>
        </Stack>
      )}

      {tab === 2 && (
        <Stack spacing={1}>
          <Stack direction="row" spacing={1} alignItems="center">
            <Chip size="small" label={`待同步 ${summary.pending}`} color={summary.pending ? 'warning' : 'default'} />
            <Chip size="small" label={`失败 ${summary.failed}`} color={summary.failed ? 'error' : 'default'} />
            <Chip size="small" variant="outlined" label={`${summary.total}/2000`} />
            <Box sx={{ flex: 1 }} />
            <Button size="small" variant="outlined" onClick={() => void bgCall('outbox.drain').then(refresh).catch((e: any) => setMsg(e?.message))}>同步</Button>
            <Button size="small" variant="text" disabled={summary.failed === 0} onClick={() => void bgCall('outbox.retry').then(refresh)}>重试失败</Button>
          </Stack>
          {outbox.length === 0 && <Typography variant="body2" color="text.secondary" sx={{ py: 2, textAlign: 'center' }}>暂无暂存条目</Typography>}
          {outbox.map((it) => (
            <Card key={it.queueId} variant="outlined"><CardContent sx={{ py: 1, '&:last-child': { pb: 1 } }}>
              <Stack direction="row" justifyContent="space-between" alignItems="center">
                <Box sx={{ minWidth: 0 }}>
                  <Typography variant="body2" fontWeight={600} noWrap>{it.op} · {(it.payload as any)?.lemma || (it.payload as any)?.text?.slice?.(0, 30) || (it.payload as any)?.key || ''}</Typography>
                  <Typography variant="caption" color="text.secondary">{new Date(it.createdAt).toLocaleString()} · 重试 {it.retryCount}</Typography>
                  {it.lastError && <Typography variant="caption" color="error" display="block">{it.lastError.code}: {it.lastError.message}</Typography>}
                </Box>
                <Stack direction="row" spacing={0.5}>
                  <Chip size="small" label={it.status === 'failed' ? '失败' : '待同步'} color={it.status === 'failed' ? 'error' : 'warning'} />
                  {it.status === 'failed' && <Button size="small" color="inherit" onClick={() => void bgCall('outbox.delete', { id: it.queueId }).then(refresh)}>删除</Button>}
                </Stack>
              </Stack>
            </CardContent></Card>
          ))}
        </Stack>
      )}

      {tab === 3 && (
        <Stack spacing={1.5}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>翻译缓存</Typography>
            <Typography variant="body2">{cache.entries} 条 · {(cache.bytes / 1024).toFixed(1)} KB（上限 50000 条 / 50MB）</Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1 }}>
              <Button size="small" variant="outlined" onClick={() => void bgCall('trans.cacheCleanup').then(refresh)}>清理过期</Button>
              <Button size="small" variant="outlined" color="warning" onClick={() => { if (confirm('确定清空全部翻译缓存？')) void bgCall('trans.cacheClear').then(refresh); }}>清空缓存</Button>
            </Stack>
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>诊断</Typography>
            <Stack direction="row" spacing={1}>
              <Button size="small" variant="outlined" onClick={async () => { const txt = await bgCall<string>('diagnostics.export'); setExported(txt); await navigator.clipboard.writeText(txt).catch(() => undefined); }}>导出诊断（已脱敏）</Button>
            </Stack>
            {exported && <Box component="pre" sx={{ fontSize: 10, maxHeight: 160, overflow: 'auto', bgcolor: '#f1f5f9', p: 1, borderRadius: 1, mt: 1 }}>{exported.slice(0, 1500)}</Box>}
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle2" fontWeight={700} gutterBottom>出网清单</Typography>
            {OUTBOUND_LIST.filter((o) => o.actor === 'extension').map((o) => (
              <Typography key={o.id} variant="caption" display="block" color="text.secondary">#{o.id} {o.target}：{o.content}（{o.when}）</Typography>
            ))}
            <Divider sx={{ my: 1 }} />
            <Button size="small" color="warning" variant="outlined" onClick={() => { if (confirm('清空扩展本地数据（暂存、快照、翻译缓存）？保留配对状态。')) void bgCall('data.clearLocal', { keepPairing: true }).then(refresh); }}>清空本地数据</Button>
          </CardContent></Card>
        </Stack>
      )}
    </Box>
  );
}