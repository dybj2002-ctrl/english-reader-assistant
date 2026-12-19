import React, { useEffect, useState } from 'react';
import { Box, Typography, Chip, LinearProgress } from '@mui/material';
import MenuBookRoundedIcon from '@mui/icons-material/MenuBookRounded';
import StyleRoundedIcon from '@mui/icons-material/StyleRounded';
import InsightsRoundedIcon from '@mui/icons-material/InsightsRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import TodayRoundedIcon from '@mui/icons-material/TodayRounded';
import TodayPage from './pages/TodayPage';
import WordsPage from './pages/WordsPage';
import SentencesPage from './pages/SentencesPage';
import StatsPage from './pages/StatsPage';
import SettingsPage from './pages/SettingsPage';
import { api } from './lib/api';
import { ToastProvider } from './components/Toast';

type PageKey = 'today' | 'words' | 'sentences' | 'stats' | 'settings';

const NAV: { key: PageKey; label: string; icon: React.ReactNode }[] = [
  { key: 'today', label: '今日学习', icon: <TodayRoundedIcon /> },
  { key: 'words', label: '词库', icon: <MenuBookRoundedIcon /> },
  { key: 'sentences', label: '难句', icon: <StyleRoundedIcon /> },
  { key: 'stats', label: '统计', icon: <InsightsRoundedIcon /> },
  { key: 'settings', label: '设置', icon: <TuneRoundedIcon /> },
];

export default function App() {
  const [page, setPage] = useState<PageKey>('today');
  const [todayCount, setTodayCount] = useState<{ done: number; quota: number } | null>(null);

  const refreshBadge = () => {
    api.today().then((t) => setTodayCount({
      done: t.quota.newWords.done + t.quota.reviewWords.done + t.quota.newSentences.done + t.quota.reviewSentences.done,
      quota: t.quota.newWords.quota + t.quota.reviewWords.quota + t.quota.newSentences.quota + t.quota.reviewSentences.quota,
    })).catch(() => {});
  };

  useEffect(() => { refreshBadge(); }, [page]);

  const pct = todayCount && todayCount.quota > 0 ? Math.min(100, Math.round((todayCount.done / todayCount.quota) * 100)) : 0;

  return (
    <ToastProvider>
      <Box sx={{ display: 'flex', height: '100vh', overflow: 'hidden' }}>
        {/* 左侧导航（WorkBuddy 风格：浅灰侧栏 + 绿色强调） */}
        <Box sx={{ width: 208, flexShrink: 0, background: '#f5f6f7', color: '#1f1f1f', borderRight: '1px solid #ececec', display: 'flex', flexDirection: 'column', px: 1.5, py: 2.5 }}>
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1, mb: 3 }}>
            <Box sx={{ width: 34, height: 34, borderRadius: 2, background: 'linear-gradient(135deg, #07c05f, #059c4c)', display: 'grid', placeItems: 'center', fontWeight: 800, fontSize: 14, color: '#fff' }}>ER</Box>
            <Box>
              <Typography sx={{ fontWeight: 700, fontSize: 14.5, lineHeight: 1.2, color: '#1f1f1f' }}>外刊学习助手</Typography>
              <Typography sx={{ fontSize: 11, color: '#8f8f8f' }}>English Reader</Typography>
            </Box>
          </Box>

          <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.5, flex: 1 }}>
            {NAV.map((n) => {
              const active = page === n.key;
              return (
                <Box
                  key={n.key}
                  onClick={() => setPage(n.key)}
                  sx={{
                    display: 'flex', alignItems: 'center', gap: 1.25, px: 1.5, py: 1.05, borderRadius: 2, cursor: 'pointer',
                    background: active ? '#e8f7ee' : 'transparent',
                    color: active ? '#059c4c' : '#5d5d5d',
                    transition: 'background .15s', '&:hover': { background: active ? '#e8f7ee' : '#ececec' },
                    '& svg': { fontSize: 19, opacity: active ? 1 : 0.8 },
                  }}
                >
                  {n.icon}
                  <Typography sx={{ fontSize: 13.5, fontWeight: active ? 600 : 500, color: 'inherit' }}>{n.label}</Typography>
                </Box>
              );
            })}
          </Box>

          <Box sx={{ px: 1, pt: 2, borderTop: '1px solid #ececec' }}>
            <Typography sx={{ fontSize: 11.5, color: '#5d5d5d', mb: 0.75 }}>{todayCount ? `今日进度 ${todayCount.done}/${todayCount.quota}` : '今日进度 —'}</Typography>
            <LinearProgress variant="determinate" value={pct} sx={{ height: 6, borderRadius: 3, bgcolor: '#e5e5e5', '& .MuiLinearProgress-bar': { bgcolor: '#07c05f', borderRadius: 3 } }} />
            <Typography sx={{ fontSize: 10.5, color: '#8f8f8f', mt: 1.5 }}>本地优先 · 零上传</Typography>
          </Box>
        </Box>

        {/* 主内容 */}
        <Box sx={{ flex: 1, minWidth: 0, height: '100vh', overflowY: 'auto', px: { xs: 2.5, md: 4 }, py: 3 }}>
          {page === 'today' && <TodayPage />}
          {page === 'words' && <WordsPage />}
          {page === 'sentences' && <SentencesPage />}
          {page === 'stats' && <StatsPage />}
          {page === 'settings' && <SettingsPage />}
        </Box>
      </Box>
    </ToastProvider>
  );
}

export function PageHeader({ title, subtitle, right }: { title: string; subtitle?: string; right?: React.ReactNode }) {
  return (
    <Box sx={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', mb: 3 }}>
      <Box>
        <Typography variant="h5" sx={{ fontSize: 24 }}>{title}</Typography>
        {subtitle && <Typography sx={{ fontSize: 13, color: 'text.secondary', mt: 0.5 }}>{subtitle}</Typography>}
      </Box>
      {right && <Box sx={{ display: 'flex', gap: 1, alignItems: 'center' }}>{right}</Box>}
    </Box>
  );
}

export function StateChip({ state }: { state?: string | null }) {
  const map: Record<string, { label: string; color: 'default' | 'primary' | 'success' | 'warning' | 'error' }> = {
    new: { label: '新词', color: 'default' },
    learning: { label: '学习中', color: 'primary' },
    review: { label: '复习中', color: 'warning' },
    mastered: { label: '已掌握', color: 'success' },
    suspended: { label: '已暂停', color: 'default' },
  };
  const m = map[state || 'new'] || map.new;
  return <Chip size="small" label={m.label} color={m.color} variant={m.color === 'default' ? 'outlined' : 'filled'} sx={{ fontSize: 11, height: 22 }} />;
}