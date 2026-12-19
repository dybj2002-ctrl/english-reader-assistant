import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, Container, Divider, FormControl, FormControlLabel, InputLabel, MenuItem,
  Select, Stack, Switch, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import { bgCall } from '../bg-call';
import { EXTENSION_VERSION, OUTBOUND_LIST, userMessageOf } from '@er/shared';

export default function Options() {
  const [tab, setTab] = useState(0);
  const [conn, setConn] = useState<any>({ state: 'disconnected' });
  const [code, setCode] = useState('');
  const [msg, setMsg] = useState<{ severity: 'success' | 'error' | 'info' | 'warning'; text: string } | null>(null);
  const [prefs, setPrefs] = useState<any>({ level: 'L2', density: 'standard', boldMode: 'visual', displayMode: 'bilingual', offlineMode: false, annotateEnabled: true, annotateSentences: true, dirtyKeys: [] });
  const [providers, setProviders] = useState<any[]>([]);
  const [cache, setCache] = useState({ entries: 0, bytes: 0 });
  const [ai, setAi] = useState<any>(null);
  const [diag, setDiag] = useState<any[]>([]);

  const refresh = useCallback(async () => {
    try {
      setConn(await bgCall('conn.refresh'));
      setPrefs(await bgCall('prefs.get'));
      setProviders(await bgCall('trans.status'));
      setCache(await bgCall('trans.cacheStats'));
      setDiag(await bgCall('diagnostics.get'));
      try { setAi(await bgCall('ai.status')); } catch { setAi(null); }
    } catch (e: any) {
      setMsg({ severity: 'error', text: userMessageOf(e?.code) + (e?.message ? `（${e.message}）` : '') });
    }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);

  const claim = async () => {
    try { await bgCall('pair.claim', { code }); setCode(''); setMsg({ severity: 'success', text: '配对成功' }); await refresh(); }
    catch (e: any) { setMsg({ severity: 'error', text: e?.message || '配对失败' }); }
  };
  const setPref = async (patch: Record<string, any>) => { setPrefs(await bgCall('prefs.set', patch)); };

  return (
    <Container maxWidth="md" sx={{ py: 3 }}>
      <Stack direction="row" alignItems="center" spacing={1.5} sx={{ mb: 2 }}>
        <Typography variant="h5" fontWeight={700}>外刊学习助手 · 设置</Typography>
        <Chip size="small" label={`v${EXTENSION_VERSION}`} />
        <Chip size="small" color={conn.state === 'connected' ? 'success' : 'default'} label={conn.state === 'connected' ? `桌面端 ${conn.appVersion}（端口 ${conn.port}）` : '桌面端未连接'} />
      </Stack>
      {msg && <Alert severity={msg.severity} onClose={() => setMsg(null)} sx={{ mb: 2 }}>{msg.text}</Alert>}
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2 }}>
        <Tab label="连接与配对" /><Tab label="学习偏好" /><Tab label="数据与隐私" /><Tab label="诊断" />
      </Tabs>

      {tab === 0 && (
        <Stack spacing={2}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>配对桌面端</Typography>
            <Typography variant="body2" color="text.secondary" sx={{ mb: 1.5 }}>
              先启动桌面端，在其「连接」页生成 6 位配对码。配对码 5 分钟有效、仅可使用一次；连续输错会触发冷却。
            </Typography>
            <Stack direction="row" spacing={1} sx={{ maxWidth: 420 }}>
              <TextField size="small" label="6 位配对码" value={code} onChange={(e) => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))} inputProps={{ style: { letterSpacing: 6, fontWeight: 700 } }} sx={{ flex: 1 }} />
              <Button variant="contained" disabled={code.length !== 6 || conn.state !== 'connected'} onClick={() => void claim()}>配对</Button>
              <Button variant="outlined" onClick={() => void refresh()}>重新检测</Button>
            </Stack>
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>当前连接</Typography>
            <Typography variant="body2">状态：{conn.state === 'connected' ? (conn.paired ? '已连接且已配对' : '已连接，未配对') : conn.state === 'error' ? `异常（${conn.reason || ''}）` : '桌面端未运行'}</Typography>
            <Typography variant="body2">扩展会自动探测 127.0.0.1:47100–47109（并行 3、单端口 300ms 超时、端口缓存 5 分钟）。</Typography>
            {conn.state === 'connected' && (
              <Button sx={{ mt: 1 }} variant="outlined" color="warning" onClick={async () => { if (confirm('解除与桌面端的配对？本地词库不受影响，但需要重新配对才能同步。')) { await bgCall('pair.revoke'); await refresh(); } }}>解除配对</Button>
            )}
          </CardContent></Card>
        </Stack>
      )}

      {tab === 1 && (
        <Stack spacing={2}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>阅读与标注（可写回桌面端的三项设置）</Typography>
            <Stack direction={{ xs: 'column', sm: 'row' }} spacing={2}>
              <FormControl size="small" sx={{ minWidth: 160 }}>
                <InputLabel>等级</InputLabel>
                <Select label="等级" value={prefs.level} onChange={(e) => void setPref({ level: e.target.value })}>
                  {['L0', 'L1', 'L2', 'L3', 'L4', 'L5'].map((l) => <MenuItem key={l} value={l}>{l}</MenuItem>)}
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 160 }}>
                <InputLabel>密度</InputLabel>
                <Select label="密度" value={prefs.density} onChange={(e) => void setPref({ density: e.target.value })}>
                  <MenuItem value="light">light ×0.6</MenuItem><MenuItem value="standard">standard ×1.0</MenuItem><MenuItem value="strong">strong ×1.4</MenuItem>
                </Select>
              </FormControl>
              <FormControl size="small" sx={{ minWidth: 160 }}>
                <InputLabel>加粗方式</InputLabel>
                <Select label="加粗方式" value={prefs.boldMode} onChange={(e) => void setPref({ boldMode: e.target.value })}>
                  <MenuItem value="visual">visual 视觉强调</MenuItem><MenuItem value="weight">weight 字重</MenuItem>
                </Select>
              </FormControl>
            </Stack>
            <Typography variant="caption" color="text.secondary" display="block" sx={{ mt: 1 }}>
              这三项在扩展内本地立即生效并标记「待同步」；配对且桌面端可达时同步为桌面端设置值。
            </Typography>
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>标注开关</Typography>
            <FormControlLabel control={<Switch checked={!!prefs.annotateEnabled} onChange={(e) => void setPref({ annotateEnabled: e.target.checked })} />} label="启用页面标注" />
            <FormControlLabel control={<Switch checked={!!prefs.annotateSentences} onChange={(e) => void setPref({ annotateSentences: e.target.checked })} />} label="难句标记" />
            <Divider sx={{ my: 1 }} />
            <FormControlLabel control={<Switch checked={!!prefs.offlineMode} onChange={(e) => void setPref({ offlineMode: e.target.checked })} />} label="离线模式：翻译仅用本地缓存，不发起任何出网翻译请求" />
            <Box sx={{ mt: 1 }}>
              <FormControl size="small" sx={{ minWidth: 200 }}>
                <InputLabel>译文显示模式</InputLabel>
                <Select label="译文显示模式" value={prefs.displayMode} onChange={(e) => void setPref({ displayMode: e.target.value })}>
                  <MenuItem value="bilingual">双语对照</MenuItem><MenuItem value="hover">悬停显示</MenuItem><MenuItem value="translation_only">仅译文</MenuItem>
                </Select>
              </FormControl>
            </Box>
            <Typography variant="body2" color="text.secondary" sx={{ mt: 1.5 }}>
              复习调度、每日配额、AI 模型等由桌面端「设置」管理；扩展仅可回写 等级 / 密度 / 加粗方式 三项。
            </Typography>
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>翻译通道与 AI</Typography>
            {providers.map((p: any) => (
              <Stack key={p.id} direction="row" spacing={1} alignItems="center" sx={{ mb: 0.5 }}>
                <Chip size="small" label={p.id} />
                <Typography variant="body2">{p.displayName}</Typography>
                <Typography variant="caption" color="text.secondary">{p.coolingUntil ? `冷却至 ${new Date(p.coolingUntil).toLocaleTimeString()}` : '可用'}{p.lastError ? ` · ${p.lastError}` : ''}</Typography>
              </Stack>
            ))}
            <Typography variant="body2" sx={{ mt: 1 }}>
              AI：{ai?.available ? `已配置（${ai.model}）· 今日剩余 ${ai.dailyRemaining}/${ai.dailyCap}` : (conn.state === 'connected' ? '未配置，请在桌面端设置 Base URL / Model / API Key' : '桌面端未连接')}
            </Typography>
          </CardContent></Card>
        </Stack>
      )}

      {tab === 2 && (
        <Stack spacing={2}>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>出网清单（全部）</Typography>
            {OUTBOUND_LIST.map((o) => (
              <Box key={o.id} sx={{ py: 0.75, borderBottom: '1px solid #f1f5f9' }}>
                <Typography variant="body2" fontWeight={600}>#{o.id} [{o.actor === 'extension' ? '扩展' : o.actor === 'desktop' ? '桌面端' : '无出网'}] {o.target}</Typography>
                <Typography variant="caption" color="text.secondary">时机：{o.when} · 内容：{o.content} · 含身份/学习数据：{o.hasIdentityOrStudyData ? '是' : '否'}</Typography>
              </Box>
            ))}
          </CardContent></Card>
          <Card variant="outlined"><CardContent>
            <Typography variant="subtitle1" fontWeight={700} gutterBottom>本地数据</Typography>
            <Typography variant="body2">翻译缓存：{cache.entries} 条 / {(cache.bytes / 1024).toFixed(1)} KB</Typography>
            <Stack direction="row" spacing={1} sx={{ mt: 1.5 }} flexWrap="wrap" useFlexGap>
              <Button size="small" variant="outlined" onClick={() => void bgCall('trans.cacheClear').then(refresh)}>清空翻译缓存</Button>
              <Button size="small" variant="outlined" color="warning" onClick={() => { if (confirm('清空扩展本地暂存、快照缓存与翻译缓存？保留配对。')) void bgCall('data.clearLocal', { keepPairing: true }).then(refresh); }}>清空本地缓存（保留配对）</Button>
              <Button size="small" variant="outlined" color="error" onClick={async () => { if (confirm('清空全部本地数据并解除配对？')) { await bgCall('data.clearLocal', { keepPairing: false }); await refresh(); } }}>清空并解除配对</Button>
            </Stack>
          </CardContent></Card>
        </Stack>
      )}

      {tab === 3 && (
        <Stack spacing={2}>
          <Card variant="outlined"><CardContent>
            <Stack direction="row" spacing={1} alignItems="center" sx={{ mb: 1 }}>
              <Typography variant="subtitle1" fontWeight={700}>最近诊断（{diag.length} 条，内存环形缓冲 200 条）</Typography>
              <Box sx={{ flex: 1 }} />
              <Button size="small" variant="outlined" onClick={async () => { const s = await bgCall('diagnostics.get'); setDiag(s); }}>刷新</Button>
              <Button size="small" variant="outlined" onClick={async () => { const txt = await bgCall<string>('diagnostics.export'); await navigator.clipboard.writeText(txt).catch(() => undefined); setMsg({ severity: 'success', text: '已复制脱敏诊断包到剪贴板' }); }}>导出脱敏诊断包</Button>
            </Stack>
            <Box component="pre" sx={{ fontSize: 11, maxHeight: 360, overflow: 'auto', bgcolor: '#f1f5f9', p: 1.5, borderRadius: 1 }}>
              {diag.slice(-60).reverse().map((d) => `${new Date(d.ts).toLocaleTimeString()} [${d.level}] ${d.event} ${d.detail ? JSON.stringify(d.detail).slice(0, 200) : ''}`).join('\n') || '暂无记录'}
            </Box>
          </CardContent></Card>
        </Stack>
      )}
    </Container>
  );
}