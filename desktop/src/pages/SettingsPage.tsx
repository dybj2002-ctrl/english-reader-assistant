import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Dialog, DialogActions, DialogContent,
  DialogTitle, Divider, FormControlLabel, MenuItem, Select, Stack, Switch, Tab, Tabs, TextField, Typography,
} from '@mui/material';
import KeyRoundedIcon from '@mui/icons-material/KeyRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import FolderOpenRoundedIcon from '@mui/icons-material/FolderOpenRounded';
import BackupRoundedIcon from '@mui/icons-material/BackupRounded';
import DeleteForeverRoundedIcon from '@mui/icons-material/DeleteForeverRounded';
import { PageHeader } from '../App';
import { useToast } from '../components/Toast';
import {
  api, AiConfigResp, DataInfo, EffectiveSettings, PackInfo, PairingStatus, TrashItem,
} from '../lib/api';
import { fmtBytes, fmtDateTime } from '../lib/format';
import { OUTBOUND_LIST } from '@er/shared';

type TabKey = 'learning' | 'pairing' | 'ai' | 'data' | 'about';
const TABS: { key: TabKey; label: string }[] = [
  { key: 'learning', label: '学习设置' },
  { key: 'pairing', label: '扩展配对' },
  { key: 'ai', label: 'AI 模型' },
  { key: 'data', label: '数据管理' },
  { key: 'about', label: '关于与出网清单' },
];

function SectionCard({ title, desc, children }: { title: string; desc?: string; children: React.ReactNode }) {
  return (
    <Card sx={{ mb: 2 }}>
      <CardContent sx={{ p: 3, '&:last-child': { pb: 3 } }}>
        <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{title}</Typography>
        {desc && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5, mb: 2 }}>{desc}</Typography>}
        <Box sx={{ mt: desc ? 0 : 2 }}>{children}</Box>
      </CardContent>
    </Card>
  );
}

export default function SettingsPage() {
  const [tab, setTab] = useState<TabKey>('learning');
  return (
    <Box>
      <PageHeader title="设置" subtitle="所有学习数据保存在本机，扩展与本机通过回环地址通信" />
      <Tabs value={tab} onChange={(_, v) => setTab(v)} sx={{ mb: 2.5, borderBottom: '1px solid #e6e8f0', '& .MuiTab-root': { textTransform: 'none', fontWeight: 600, minWidth: 0, px: 2 } }}>
        {TABS.map((t) => <Tab key={t.key} value={t.key} label={t.label} />)}
      </Tabs>
      {tab === 'learning' && <LearningTab />}
      {tab === 'pairing' && <PairingTab />}
      {tab === 'ai' && <AiTab />}
      {tab === 'data' && <DataTab />}
      {tab === 'about' && <AboutTab />}
    </Box>
  );
}

// ───────────────────────── 学习设置 ─────────────────────────

function LearningTab() {
  const toast = useToast();
  const [eff, setEff] = useState<EffectiveSettings | null>(null);
  const [pack, setPack] = useState<PackInfo | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    try {
      const [s, p] = await Promise.all([api.settings(), api.packInfo()]);
      setEff(s.effective);
      setPack(p);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  if (!eff) return <CircularProgress size={26} />;

  const saveSetting = async (key: string, value: unknown) => {
    setSaving(true);
    try {
      const r = await api.setSetting(key, value);
      setEff(r.effective);
      toast('已保存', 'success');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  const numSetting = (key: keyof EffectiveSettings, label: string, min: number, max: number) => (
    <TextField
      size="small" type="number" label={label} value={eff[key] as number} sx={{ width: 170 }}
      inputProps={{ min, max }}
      onBlur={async (e) => {
        const v = Number(e.target.value);
        if (!Number.isFinite(v)) return;
        const clamped = Math.max(min, Math.min(max, Math.round(v)));
        if (clamped !== eff[key]) await saveSetting(key === 'newWordsPerDay' ? 'review.newWordsPerDay'
          : key === 'reviewWordsPerDay' ? 'review.reviewWordsPerDay'
          : key === 'newSentencesPerDay' ? 'review.newSentencesPerDay'
          : key === 'reviewSentencesPerDay' ? 'review.reviewSentencesPerDay'
          : 'review.masteredProbesPerDay', clamped);
      }}
    />
  );

  return (
    <Box>
      <SectionCard title="当前阅读等级" desc="等级决定网页标注的词/句数量与释义风格（中文释义优先 / 英文释义优先）。">
        <Select size="small" value={eff.level} onChange={(e) => saveSetting('level.current', e.target.value)} sx={{ minWidth: 260 }}>
          {(pack?.levels || []).map((l) => (
            <MenuItem key={l.id} value={l.id}>
              <b style={{ marginRight: 8 }}>{l.id}</b> {l.name} <span style={{ color: '#8b93a7', marginLeft: 6, fontSize: 12 }}>{l.cefr}</span>
            </MenuItem>
          ))}
        </Select>
        <Box sx={{ mt: 1.5, display: 'flex', gap: 1, flexWrap: 'wrap' }}>
          {(pack?.levels || []).map((l) => (
            <Chip key={l.id} size="small" label={`${l.id} · ${l.name}`} color={l.id === eff.level ? 'primary' : 'default'} variant={l.id === eff.level ? 'filled' : 'outlined'} onClick={() => saveSetting('level.current', l.id)} />
          ))}
        </Box>
      </SectionCard>

      <SectionCard title="网页标注" desc="控制扩展在英文网页中的生词标注与难句标记行为。">
        <Stack spacing={1.5}>
          <Box sx={{ display: 'flex', gap: 3, flexWrap: 'wrap' }}>
            <TextField select size="small" label="标注密度" value={eff.density} onChange={(e) => saveSetting('annotation.density', e.target.value)} sx={{ width: 180 }}>
              <MenuItem value="light">轻量（×0.6）</MenuItem>
              <MenuItem value="standard">标准（×1.0）</MenuItem>
              <MenuItem value="strong">强化（×1.4）</MenuItem>
            </TextField>
            <TextField select size="small" label="强调方式" value={eff.boldMode} onChange={(e) => saveSetting('annotation.boldMode', e.target.value)} sx={{ width: 180 }}>
              <MenuItem value="visual">高亮视觉</MenuItem>
              <MenuItem value="weight">仅字重</MenuItem>
            </TextField>
          </Box>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <FormControlLabel control={<Switch checked={eff.annotation.enabled} onChange={(e) => saveSetting('annotation.enabled', e.target.checked)} />} label="启用单词标注" />
            <FormControlLabel control={<Switch checked={eff.annotation.annotateSentences} onChange={(e) => saveSetting('annotation.annotateSentences', e.target.checked)} />} label="启用难句标记" />
            <FormControlLabel control={<Switch checked={eff.annotation.markInLibrary} onChange={(e) => saveSetting('annotation.markInLibrary', e.target.checked)} />} label="标记已入库词" />
            <FormControlLabel control={<Switch checked={eff.annotation.markStubborn} onChange={(e) => saveSetting('annotation.markStubborn', e.target.checked)} />} label="标记顽固词" />
            <FormControlLabel control={<Switch checked={eff.annotation.phraseFirst} onChange={(e) => saveSetting('annotation.phraseFirst', e.target.checked)} />} label="短语优先" />
          </Box>
        </Stack>
      </SectionCard>

      <SectionCard title="复习与配额" desc="每天的新学与复习上限；学习速度影响间隔倍数（较快 ×0.7 / 较慢 ×1.3）。">
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap', mb: 2 }}>
          {numSetting('newWordsPerDay', '每日新词', 0, 200)}
          {numSetting('reviewWordsPerDay', '每日复习词', 0, 500)}
          {numSetting('newSentencesPerDay', '每日新难句', 0, 50)}
          {numSetting('reviewSentencesPerDay', '每日复习句', 0, 100)}
          {numSetting('masteredProbesPerDay', '每日抽查', 0, 50)}
        </Box>
        <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
          <TextField select size="small" label="学习速度" value={eff.speed} onChange={(e) => saveSetting('review.speed', e.target.value)} sx={{ width: 180 }}>
            <MenuItem value="faster">较快（×0.7）</MenuItem>
            <MenuItem value="normal">标准（×1.0）</MenuItem>
            <MenuItem value="slower">较慢（×1.3）</MenuItem>
          </TextField>
          <TextField select size="small" label="队列顺序" value={eff.order} onChange={(e) => saveSetting('review.order', e.target.value)} sx={{ width: 200 }}>
            <MenuItem value="partition">分区（复习→新学→回头）</MenuItem>
            <MenuItem value="mixed">混合交错</MenuItem>
          </TextField>
        </Box>
        {saving && <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.5 }}>保存中…</Typography>}
      </SectionCard>
    </Box>
  );
}

// ───────────────────────── 扩展配对 ─────────────────────────

function PairingTab() {
  const toast = useToast();
  const [status, setStatus] = useState<PairingStatus | null>(null);
  const [code, setCode] = useState<{ code: string; expiresAt: string } | null>(null);
  const [now, setNow] = useState(Date.now());
  const timer = useRef<number | null>(null);

  const load = useCallback(async () => {
    try { setStatus(await api.pairingStatus()); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }, [toast]);

  useEffect(() => {
    load();
    timer.current = window.setInterval(() => { setNow(Date.now()); }, 1000);
    const poll = window.setInterval(() => { load(); }, 4000);
    return () => { if (timer.current) window.clearInterval(timer.current); window.clearInterval(poll); };
  }, [load]);

  const generate = async () => {
    try {
      const r = await api.generatePairCode();
      setCode({ code: r.code, expiresAt: r.expiresAt });
      setNow(Date.now());
      toast('配对码已生成，5 分钟内有效且仅可使用一次', 'success');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const revoke = async (id: string, name: string) => {
    if (!window.confirm(`确定解除「${name}」的配对吗？解除后需重新输入配对码。`)) return;
    try { await api.revokeClient(id); toast('已解除配对', 'success'); load(); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  if (!status) return <CircularProgress size={26} />;
  const remaining = code ? Math.max(0, Math.floor((new Date(code.expiresAt).getTime() - now) / 1000)) : 0;
  const mm = String(Math.floor(remaining / 60)).padStart(2, '0');
  const ss = String(remaining % 60).padStart(2, '0');

  return (
    <Box>
      <SectionCard title="连接浏览器扩展" desc="扩展通过本机回环地址（127.0.0.1）与桌面端通信，不经过任何服务器。">
        <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', mb: 2, flexWrap: 'wrap' }}>
          <Chip icon={<KeyRoundedIcon />} label={`本地端口 ${status.port || '—'}`} variant="outlined" />
          <Chip label={status.paired ? `已配对 ${status.clients.length} 台` : '尚未配对'} color={status.paired ? 'success' : 'default'} />
        </Box>

        {code && remaining > 0 ? (
          <Box sx={{ p: 3, borderRadius: 3, background: 'linear-gradient(135deg,#f7f7f8,#f7f7f8)', textAlign: 'center', mb: 2 }}>
            <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1 }}>在扩展弹窗中输入以下 6 位配对码</Typography>
            <Typography sx={{ fontSize: 46, fontWeight: 800, letterSpacing: 10, color: '#3730a3', fontFamily: 'ui-monospace, Menlo, monospace' }}>{code.code}</Typography>
            <Stack direction="row" spacing={1} justifyContent="center" alignItems="center" sx={{ mt: 1 }}>
              <Typography sx={{ fontSize: 13, color: remaining < 60 ? 'error.main' : 'text.secondary' }}>剩余 {mm}:{ss}，仅可使用一次</Typography>
              <Button size="small" startIcon={<ContentCopyRoundedIcon />} onClick={() => { navigator.clipboard?.writeText(code.code); toast('已复制配对码', 'success'); }}>复制</Button>
            </Stack>
          </Box>
        ) : code && remaining <= 0 ? (
          <Alert severity="warning" sx={{ mb: 2, borderRadius: 2 }}>配对码已过期，请重新生成。</Alert>
        ) : null}

        <Button variant="contained" size="large" onClick={generate}>生成配对码</Button>

        <Box sx={{ mt: 3, p: 2, borderRadius: 2, bgcolor: '#f8f9fc' }}>
          <Typography sx={{ fontWeight: 700, fontSize: 13.5, mb: 1 }}>配对步骤</Typography>
          {[
            '在 Chrome / Edge 中加载已解压的扩展（构建产物 extension/.output/chrome-mv3），或从商店安装。',
            '点击工具栏中的「外刊学习助手」图标，打开扩展弹窗。',
            '若桌面端正在运行，扩展会自动发现本地端口；点击「配对」，输入这里生成的 6 位配对码。',
            '配对成功后即可在英文网页上划词、收藏难句、查看翻译，数据实时同步到本机词库。',
          ].map((t, i) => (
            <Typography key={i} sx={{ fontSize: 13, color: 'text.secondary', lineHeight: 1.85 }}>{i + 1}. {t}</Typography>
          ))}
        </Box>
      </SectionCard>

      <SectionCard title="已配对设备" desc="解除配对后该扩展的令牌立即失效。">
        {status.clients.length === 0 ? (
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>暂无已配对设备。</Typography>
        ) : (
          <Stack spacing={1}>
            {status.clients.map((c) => (
              <Box key={c.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1.5, borderRadius: 2, border: '1px solid #eef0f6' }}>
                <Box sx={{ flex: 1 }}>
                  <Typography sx={{ fontWeight: 600, fontSize: 14 }}>{c.name} {c.extensionVersion && <Chip size="small" label={`v${c.extensionVersion}`} sx={{ ml: 0.5, fontSize: 10.5, height: 20 }} />}</Typography>
                  <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 0.25 }}>配对于 {fmtDateTime(c.createdAt)} · 最近活跃 {fmtDateTime(c.lastSeenAt)}</Typography>
                </Box>
                <Button size="small" color="error" onClick={() => revoke(c.id, c.name)}>解除配对</Button>
              </Box>
            ))}
          </Stack>
        )}
      </SectionCard>
    </Box>
  );
}

// ───────────────────────── AI 模型 ─────────────────────────

function AiTab() {
  const toast = useToast();
  const [cfg, setCfg] = useState<AiConfigResp | null>(null);
  const [usage, setUsage] = useState<Awaited<ReturnType<typeof api.aiUsage>> | null>(null);
  const [form, setForm] = useState({ baseUrl: '', model: '', apiKey: '', useForWords: true, useForStructure: true, useForFallbackTranslate: false, dailyCap: 300, timeoutMs: 20000, concurrency: 2 });
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; latencyMs?: number; message: string; errorCode?: string } | null>(null);

  const load = useCallback(async () => {
    try {
      const [c, u] = await Promise.all([api.aiConfig(), api.aiUsage()]);
      setCfg(c);
      setUsage(u);
      setForm({ baseUrl: c.baseUrl, model: c.model, apiKey: '', useForWords: c.useForWords, useForStructure: c.useForStructure, useForFallbackTranslate: c.useForFallbackTranslate, dailyCap: c.dailyCap, timeoutMs: c.timeoutMs, concurrency: c.concurrency });
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  if (!cfg) return <CircularProgress size={26} />;

  const save = async () => {
    setSaving(true);
    try {
      const payload: Record<string, unknown> = {
        baseUrl: form.baseUrl.trim(), model: form.model.trim(),
        useForWords: form.useForWords, useForStructure: form.useForStructure, useForFallbackTranslate: form.useForFallbackTranslate,
        dailyCap: Number(form.dailyCap), timeoutMs: Number(form.timeoutMs), concurrency: Number(form.concurrency),
      };
      if (form.apiKey.trim()) payload.apiKey = form.apiKey.trim();
      await api.setAiConfig(payload);
      toast('AI 配置已保存（API Key 存入系统凭据库）', 'success');
      await load();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  const test = async () => {
    setTesting(true);
    setTestResult(null);
    try {
      const r = await api.testAi();
      setTestResult(r);
      if (r.ok) toast(`连接成功（${r.latencyMs}ms）`, 'success');
      else toast(r.message, 'error');
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setTesting(false); }
  };

  const clearKey = async () => {
    if (!window.confirm('确定清除已保存的 API Key 吗？')) return;
    try { await api.setAiConfig({ apiKey: '' }); toast('已清除 API Key', 'success'); await load(); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  return (
    <Box>
      <SectionCard title="AI 模型（OpenAI 兼容接口）" desc="用于生词批量释义、难句句法拆解与可选兜底翻译。Key 仅保存在本机系统凭据库，不会同步给扩展或上传。">
        <Stack spacing={2}>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <TextField label="Base URL" placeholder="https://api.deepseek.com/v1" value={form.baseUrl} onChange={(e) => setForm({ ...form, baseUrl: e.target.value })} size="small" sx={{ flex: 1, minWidth: 300 }} />
            <TextField label="模型名称" placeholder="deepseek-chat" value={form.model} onChange={(e) => setForm({ ...form, model: e.target.value })} size="small" sx={{ width: 220 }} />
          </Box>
          <Box sx={{ display: 'flex', gap: 2, alignItems: 'center', flexWrap: 'wrap' }}>
            <TextField
              label="API Key" type="password" size="small" sx={{ flex: 1, minWidth: 300 }}
              placeholder={cfg.hasKey ? `已保存：${cfg.maskedKey || '••••••••'}` : '尚未设置 API Key'}
              value={form.apiKey} onChange={(e) => setForm({ ...form, apiKey: e.target.value })}
            />
            {cfg.hasKey && <Button size="small" color="error" onClick={clearKey}>清除 Key</Button>}
          </Box>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <TextField label="每日请求上限" type="number" size="small" value={form.dailyCap} onChange={(e) => setForm({ ...form, dailyCap: Number(e.target.value) })} sx={{ width: 150 }} />
            <TextField label="超时（毫秒）" type="number" size="small" value={form.timeoutMs} onChange={(e) => setForm({ ...form, timeoutMs: Number(e.target.value) })} sx={{ width: 150 }} />
            <TextField label="并发数" type="number" size="small" value={form.concurrency} onChange={(e) => setForm({ ...form, concurrency: Number(e.target.value) })} sx={{ width: 110 }} />
          </Box>
          <Box sx={{ display: 'flex', gap: 2, flexWrap: 'wrap' }}>
            <FormControlLabel control={<Switch checked={form.useForWords} onChange={(e) => setForm({ ...form, useForWords: e.target.checked })} />} label="AI 生词释义" />
            <FormControlLabel control={<Switch checked={form.useForStructure} onChange={(e) => setForm({ ...form, useForStructure: e.target.checked })} />} label="AI 难句拆解" />
            <FormControlLabel control={<Switch checked={form.useForFallbackTranslate} onChange={(e) => setForm({ ...form, useForFallbackTranslate: e.target.checked })} />} label="免费翻译失败时用 AI 兜底" />
          </Box>
          <Box sx={{ display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
            <Button variant="contained" disabled={saving} onClick={save}>{saving ? '保存中…' : '保存配置'}</Button>
            <Button variant="outlined" disabled={testing || !cfg.hasKey} onClick={test}>{testing ? '测试中…' : '测试连接'}</Button>
            <Chip size="small" label={cfg.status.configured ? '已就绪' : '未配置'} color={cfg.status.configured ? 'success' : 'default'} />
            {testResult && (
              <Typography sx={{ fontSize: 13, color: testResult.ok ? 'success.main' : 'error.main' }}>
                {testResult.ok ? `连接成功 · 延迟 ${testResult.latencyMs}ms` : `${testResult.errorCode || ''} ${testResult.message}`}
              </Typography>
            )}
          </Box>
        </Stack>
      </SectionCard>

      <SectionCard title="今日用量与缓存" desc="相同词条 / 句子的 AI 结果会缓存复用（词义 90 天、句法 180 天），命中缓存不扣配额。">
        <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mb: 2 }}>
          {[
            ['今日已用', `${usage?.today.used ?? 0} 次`],
            ['每日上限', `${usage?.today.cap ?? cfg.dailyCap} 次`],
            ['今日剩余', `${usage?.today.remaining ?? 0} 次`],
            ['有效缓存条目', `${usage?.cacheEntries ?? 0} 条`],
          ].map(([k, v]) => (
            <Box key={k} sx={{ flex: 1, minWidth: 130, p: 1.5, borderRadius: 2, bgcolor: '#f8f9fc' }}>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{k}</Typography>
              <Typography sx={{ fontSize: 18, fontWeight: 800, mt: 0.25 }}>{v}</Typography>
            </Box>
          ))}
        </Box>
        {usage && usage.byDay.length > 0 ? (
          <Box sx={{ maxHeight: 200, overflowY: 'auto' }}>
            {usage.byDay.slice(0, 12).map((r, i) => (
              <Box key={i} sx={{ display: 'flex', justifyContent: 'space-between', py: 0.65, px: 1, borderBottom: '1px solid #f2f3f8', fontSize: 12.5 }}>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{r.dayKey} · {r.kind} {r.model ? `· ${r.model}` : ''}</Typography>
                <Typography sx={{ fontSize: 12.5, fontWeight: 600 }}>{r.requests} 次</Typography>
              </Box>
            ))}
          </Box>
        ) : <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>暂无 AI 调用记录。</Typography>}
      </SectionCard>
    </Box>
  );
}

// ───────────────────────── 数据管理 ─────────────────────────

function DataTab() {
  const toast = useToast();
  const [info, setInfo] = useState<DataInfo | null>(null);
  const [trash, setTrash] = useState<TrashItem[]>([]);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearConfirm, setClearConfirm] = useState('');
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const [d, t] = await Promise.all([api.dataInfo(), api.listTrash()]);
      setInfo(d);
      setTrash(t.items);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  }, [toast]);
  useEffect(() => { load(); }, [load]);

  if (!info) return <CircularProgress size={26} />;

  const run = async (fn: () => Promise<unknown>, okMsg: (r: any) => string) => {
    setBusy(true);
    try { const r = await fn(); toast(okMsg(r), 'success'); await load(); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setBusy(false); }
  };

  return (
    <Box>
      <SectionCard title="本地数据" desc="所有词库、难句、复习记录均保存在本机 SQLite 数据库；不联网同步。">
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 1.25, mb: 2 }}>
          {[
            ['单词', `${info.wordCount} 个`],
            ['难句', `${info.sentenceCount} 句`],
            ['回收站', `${info.trashCount} 条`],
            ['数据库大小', fmtBytes(info.dbSizeBytes)],
          ].map(([k, v]) => (
            <Box key={k} sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f8f9fc' }}>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{k}</Typography>
              <Typography sx={{ fontSize: 18, fontWeight: 800, mt: 0.25 }}>{v}</Typography>
            </Box>
          ))}
        </Box>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', lineHeight: 1.9, wordBreak: 'break-all' }}>
          数据目录：{info.dataDir}<br />数据库：{info.dbPath}<br />备份目录：{info.backupDir}（{fmtBytes(info.backupSizeBytes)}）
        </Typography>
        <Box sx={{ display: 'flex', gap: 1.5, mt: 2, flexWrap: 'wrap' }}>
          <Button variant="outlined" startIcon={<FolderOpenRoundedIcon />} onClick={() => run(() => api.openDataDir(), () => '已打开数据目录')}>打开数据目录</Button>
          <Button variant="contained" startIcon={<BackupRoundedIcon />} disabled={busy} onClick={() => run(() => api.backupNow(), (r) => `备份完成：${r.backupPath}`)}>立即备份</Button>
          <Button variant="outlined" disabled={busy} onClick={() => run(() => api.listCleanup(), (r) => `已清理 ${r.removed} 条过期缓存`)}>清理过期缓存</Button>
          <Button variant="outlined" color="warning" disabled={busy} onClick={() => run(() => api.purgeTrash(), (r) => `已清理 ${r.removed} 条超期回收站条目`)}>清理超期回收站</Button>
        </Box>
      </SectionCard>

      <SectionCard title="回收站" desc="删除的词条/难句在此保留 30 天，可恢复或彻底删除。">
        {trash.length === 0 ? (
          <Typography sx={{ fontSize: 13.5, color: 'text.secondary' }}>回收站是空的。</Typography>
        ) : (
          <Stack spacing={1}>
            {trash.map((t) => (
              <Box key={t.id} sx={{ display: 'flex', alignItems: 'center', gap: 1.5, p: 1.25, borderRadius: 2, border: '1px solid #eef0f6' }}>
                <Chip size="small" label={t.kind === 'word' ? '词' : '句'} variant="outlined" />
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography sx={{ fontSize: 13.5, fontWeight: t.kind === 'word' ? 600 : 400, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{t.title}</Typography>
                  <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>删除于 {fmtDateTime(t.deletedAt)}</Typography>
                </Box>
                <Button size="small" disabled={busy} onClick={() => run(() => api.restoreItem(t.id), () => '已恢复')}>恢复</Button>
                <Button size="small" color="error" disabled={busy} onClick={() => { if (window.confirm('彻底删除后不可恢复，确定吗？')) run(() => api.purgeItem(t.id), () => '已彻底删除'); }}>彻底删除</Button>
              </Box>
            ))}
          </Stack>
        )}
      </SectionCard>

      <SectionCard title="危险操作" desc="清除全部数据会删除本机所有单词、难句、复习记录与设置（不影响已配对设备）。建议先备份。">
        <Button variant="outlined" color="error" startIcon={<DeleteForeverRoundedIcon />} onClick={() => { setClearConfirm(''); setClearOpen(true); }}>清除全部学习数据</Button>
      </SectionCard>

      <Dialog open={clearOpen} onClose={() => setClearOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700, color: 'error.main' }}>清除全部学习数据</DialogTitle>
        <DialogContent>
          <Alert severity="error" sx={{ mb: 2, borderRadius: 2 }}>此操作不可撤销。所有单词、难句、复习记录和设置都会被删除。</Alert>
          <TextField label="请输入「清除全部数据」确认" fullWidth value={clearConfirm} onChange={(e) => setClearConfirm(e.target.value)} autoFocus />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setClearOpen(false)} color="inherit">取消</Button>
          <Button
            variant="contained" color="error" disabled={clearConfirm !== '清除全部数据' || busy}
            onClick={async () => {
              await run(() => api.clearAllData('CLEAR_ALL_DATA'), () => '全部数据已清除');
              setClearOpen(false);
            }}
          >确认清除</Button>
        </DialogActions>
      </Dialog>
    </Box>
  );
}

// ───────────────────────── 关于 ─────────────────────────

function AboutTab() {
  const [pack, setPack] = useState<PackInfo | null>(null);
  const [info, setInfo] = useState<DataInfo | null>(null);
  useEffect(() => {
    Promise.all([api.packInfo(), api.dataInfo()]).then(([p, d]) => { setPack(p); setInfo(d); }).catch(() => {});
  }, []);

  return (
    <Box>
      <SectionCard title="版本信息">
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr 1fr', md: 'repeat(4, 1fr)' }, gap: 1.25 }}>
          {[
            ['桌面端版本', info?.appVersion || '—'],
            ['本地 API 版本', info?.apiVersion || '—'],
            ['本地端口', info ? `127.0.0.1:${info.port}` : '—'],
            ['数据包版本', pack ? `${pack.version}` : '—'],
          ].map(([k, v]) => (
            <Box key={k} sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f8f9fc' }}>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{k}</Typography>
              <Typography sx={{ fontSize: 15, fontWeight: 700, mt: 0.25 }}>{v}</Typography>
            </Box>
          ))}
        </Box>
        {pack && (
          <>
            <Divider sx={{ my: 2 }} />
            <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 1 }}>数据包校验 hash：<code>{pack.contentHash}</code> · 提示词版本：{pack.promptVersions.wordMeaning} / {pack.promptVersions.sentenceStructure}</Typography>
            <Box sx={{ display: 'flex', gap: 1, flexWrap: 'wrap' }}>
              {pack.levels.map((l) => <Chip key={l.id} size="small" label={`${l.id} · ${l.name}`} variant="outlined" />)}
            </Box>
          </>
        )}
      </SectionCard>

      <SectionCard title="出网清单（Privacy by Design）" desc="产品不包含遥测、统计、更新检查、崩溃上报；以下为全部可能的外部网络请求。">
        <Box sx={{ display: 'grid', gap: 1 }}>
          {OUTBOUND_LIST.map((o) => (
            <Box key={o.id} sx={{ p: 1.5, borderRadius: 2, border: '1px solid #eef0f6', display: 'flex', gap: 1.5, alignItems: 'flex-start' }}>
              <Chip size="small" label={o.actor === 'none' ? '无' : o.actor === 'desktop' ? '桌面端' : '扩展'} color={o.actor === 'desktop' ? 'primary' : o.actor === 'extension' ? 'secondary' : 'default'} sx={{ mt: 0.25 }} />
              <Box sx={{ flex: 1 }}>
                <Typography sx={{ fontSize: 13.5, fontWeight: 600 }}>{o.target}</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.7 }}>时机：{o.when}</Typography>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', lineHeight: 1.7 }}>内容：{o.content}</Typography>
              </Box>
              <Chip size="small" label={o.hasIdentityOrStudyData ? '含学习数据' : '不含身份/学习数据'} variant="outlined" color={o.hasIdentityOrStudyData ? 'warning' : 'success'} sx={{ mt: 0.25 }} />
            </Box>
          ))}
        </Box>
      </SectionCard>
    </Box>
  );
}