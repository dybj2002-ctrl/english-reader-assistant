import React, { useEffect, useState } from 'react';
import { Alert, Box, Card, CardContent, CircularProgress, Tooltip, Typography } from '@mui/material';
import { PageHeader } from '../App';
import { api, StatsOverview } from '../lib/api';

function StatCard({ label, value, sub, color = '#07c05f' }: { label: string; value: string; sub?: string; color?: string }) {
  return (
    <Card sx={{ flex: 1, minWidth: 140 }}>
      <CardContent sx={{ py: 2, '&:last-child': { pb: 2 } }}>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 600 }}>{label}</Typography>
        <Typography sx={{ fontSize: 28, fontWeight: 800, color, mt: 0.25 }}>{value}</Typography>
        {sub && <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 0.25 }}>{sub}</Typography>}
      </CardContent>
    </Card>
  );
}

export default function StatsPage() {
  const [stats, setStats] = useState<StatsOverview | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api.stats().then(setStats).catch((e) => setError(e instanceof Error ? e.message : String(e)));
  }, []);

  if (error) return <Alert severity="error">{error}</Alert>;
  if (!stats) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;

  const maxHeat = Math.max(1, ...stats.heatmap.map((h) => h.count));
  const accuracyPct = Math.round((stats.today.accuracy || 0) * 100);
  const maxTrend = Math.max(1, ...stats.trend.map((t) => t.total));
  const dist = stats.masteryDist || [];
  const distLabels = ['0–20', '21–40', '41–60', '61–80', '81–100'];
  const distColors = ['#e5e7eb', '#c9ecd9', '#8fdfb4', '#4fd68b', '#07c05f'];
  const maxDist = Math.max(1, ...dist);

  return (
    <Box>
      <PageHeader title="学习统计" subtitle={`${stats.dayKey} · 连续学习 ${stats.quota.streakDays} 天`} />

      <Box sx={{ display: 'flex', gap: 1.5, mb: 2.5, flexWrap: 'wrap' }}>
        <StatCard label="词库总量" value={String(stats.totals.words)} sub={`已掌握 ${stats.totals.masteredWords} · 顽固 ${stats.totals.stubbornWords}`} color="#07c05f" />
        <StatCard label="难句总量" value={String(stats.totals.sentences)} sub={`已掌握 ${stats.totals.masteredSentences} · 顽固 ${stats.totals.stubbornSentences}`} color="#0ea5e9" />
        <StatCard label="今日复习" value={String(stats.today.reviewed)} sub={`记得 ${stats.today.good} · 模糊 ${stats.today.hard} · 忘了 ${stats.today.again}`} color="#16a34a" />
        <StatCard label="今日记得率" value={`${accuracyPct}%`} sub="不含跳过与查看看板" color="#f59e0b" />
        <StatCard label="今日 AI 请求" value={String(stats.aiToday)} sub="本地缓存命中不计入" color="#db2777" />
      </Box>

      <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.3fr 1fr' }, gap: 2 }}>
        <Card>
          <CardContent sx={{ p: 3 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 15, mb: 2 }}>近 28 天学习热力图</Typography>
            <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(14, 1fr)', gap: 0.75 }}>
              {stats.heatmap.map((h) => {
                const intensity = h.count === 0 ? 0 : 0.25 + (h.count / maxHeat) * 0.75;
                return (
                  <Tooltip key={h.day} title={`${h.day} · ${h.count} 次`}>
                    <Box sx={{ aspectRatio: '1.35', borderRadius: 1, bgcolor: h.count === 0 ? '#eef0f6' : `rgba(79,70,229,${intensity.toFixed(2)})` }} />
                  </Tooltip>
                );
              })}
            </Box>
            <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mt: 1.5, justifyContent: 'flex-end' }}>
              <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>少</Typography>
              {[0, 0.25, 0.5, 0.75, 1].map((v) => <Box key={v} sx={{ width: 12, height: 12, borderRadius: 0.75, bgcolor: v === 0 ? '#eef0f6' : `rgba(79,70,229,${v})` }} />)}
              <Typography sx={{ fontSize: 11, color: 'text.secondary' }}>多</Typography>
            </Box>
          </CardContent>
        </Card>

        <Card>
          <CardContent sx={{ p: 3 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 15, mb: 2 }}>掌握度分布（单词）</Typography>
            <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 1.5, height: 150 }}>
              {dist.map((c, i) => (
                <Tooltip key={i} title={`${distLabels[i]} 分：${c} 个`}>
                  <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}>
                    <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mb: 0.5 }}>{c}</Typography>
                    <Box sx={{ width: '100%', borderRadius: '6px 6px 0 0', bgcolor: distColors[i], height: `${Math.max(4, (c / maxDist) * 100)}%` }} />
                  </Box>
                </Tooltip>
              ))}
            </Box>
            <Box sx={{ display: 'flex', gap: 1.5, mt: 1 }}>
              {distLabels.map((l) => <Typography key={l} sx={{ flex: 1, textAlign: 'center', fontSize: 10.5, color: 'text.secondary' }}>{l}</Typography>)}
            </Box>
          </CardContent>
        </Card>
      </Box>

      <Card sx={{ mt: 2 }}>
        <CardContent sx={{ p: 3 }}>
          <Typography sx={{ fontWeight: 700, fontSize: 15, mb: 2 }}>近 14 天学习量与记得率</Typography>
          <Box sx={{ display: 'flex', alignItems: 'flex-end', gap: 1, height: 150 }}>
            {stats.trend.map((t) => (
              <Tooltip key={t.day} title={`${t.day} · 复习 ${t.total} 次 · 记得率 ${Math.round((t.accuracy || 0) * 100)}%`}>
                <Box sx={{ flex: 1, display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'flex-end', height: '100%' }}>
                  <Box sx={{ width: '70%', maxWidth: 30, borderRadius: '6px 6px 0 0', bgcolor: t.total === 0 ? '#eef0f6' : '#07c05f', height: `${Math.max(4, (t.total / maxTrend) * 100)}%`, position: 'relative' }}>
                    {t.total > 0 && <Box sx={{ position: 'absolute', left: 0, bottom: 0, width: '100%', borderRadius: '6px 6px 0 0', bgcolor: '#059c4c', height: `${Math.max(0, Math.min(100, t.accuracy * 100))}%` }} />}
                  </Box>
                </Box>
              </Tooltip>
            ))}
          </Box>
          <Box sx={{ display: 'flex', gap: 1, mt: 1 }}>
            {stats.trend.map((t) => <Typography key={t.day} sx={{ flex: 1, textAlign: 'center', fontSize: 10, color: 'text.secondary' }}>{t.day.slice(5)}</Typography>)}
          </Box>
          <Typography sx={{ fontSize: 11.5, color: 'text.secondary', mt: 1 }}>柱高表示当日学习量；颜色叠加深度表示记得率高低（悬停查看明细）。</Typography>
        </CardContent>
      </Card>
    </Box>
  );
}