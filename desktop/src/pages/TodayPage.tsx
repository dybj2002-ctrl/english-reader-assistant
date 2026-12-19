import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Alert, Box, Button, Card, CardContent, Chip, CircularProgress, Divider, LinearProgress,
  Stack, Typography,
} from '@mui/material';
import BoltRoundedIcon from '@mui/icons-material/BoltRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import { PageHeader, StateChip } from '../App';
import { useToast } from '../components/Toast';
import { api, Quota, QueueView, RateResult, SentenceItem, SessionView, TodaySummary, WordDetail } from '../lib/api';
import { QUEUE_LABEL, relativeDay } from '../lib/format';

function QuotaCard({ title, done, quota, color }: { title: string; done: number; quota: number; color: string }) {
  const pct = quota > 0 ? Math.min(100, Math.round((done / quota) * 100)) : 100;
  return (
    <Card sx={{ flex: 1, minWidth: 150 }}>
      <CardContent sx={{ py: 1.75, '&:last-child': { pb: 1.75 } }}>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 600 }}>{title}</Typography>
        <Typography sx={{ fontSize: 24, fontWeight: 800, mt: 0.25, color }}>{done}<Typography component="span" sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 500 }}> / {quota}</Typography></Typography>
        <LinearProgress variant="determinate" value={pct} sx={{ mt: 1, height: 5, borderRadius: 3, bgcolor: '#eef0f6', '& .MuiLinearProgress-bar': { bgcolor: color, borderRadius: 3 } }} />
      </CardContent>
    </Card>
  );
}

export default function TodayPage() {
  const toast = useToast();
  const [data, setData] = useState<TodaySummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [session, setSession] = useState<SessionView | null>(null);
  const [detail, setDetail] = useState<WordDetail | SentenceItem | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shownAt = useRef<number>(Date.now());

  const currentItem: QueueView | null = session && session.cursor < session.items.length ? session.items[session.cursor] : null;

  const loadToday = useCallback(async () => {
    try {
      setError(null);
      const t = await api.today();
      setData(t);
      setSession((prev) => prev ?? t.activeSession ?? null);
      if (!t.activeSession) setSession(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { loadToday(); }, [loadToday]);

  // 加载当前卡片详情
  useEffect(() => {
    let cancelled = false;
    if (!currentItem) { setDetail(null); return; }
    setDetailLoading(true);
    setRevealed(false);
    (async () => {
      try {
        const d = currentItem.kind === 'word' ? await api.wordDetail(currentItem.itemId) : await api.sentence(currentItem.itemId);
        if (!cancelled) { setDetail(d); shownAt.current = Date.now(); }
      } catch (e) {
        if (!cancelled) toast(e instanceof Error ? e.message : String(e), 'error');
      } finally {
        if (!cancelled) setDetailLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [currentItem?.itemId, currentItem?.kind, toast]);

  const startSession = async (kind: 'words' | 'sentences' | 'mixed') => {
    setBusy(true);
    try {
      const s = await api.buildSession(kind);
      if (s.total === 0) {
        toast('当前没有可学习的条目，试试换个队列或先去网页里划词入库', 'info');
      } else {
        setSession(s);
      }
      await loadToday();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const rate = async (rating: 'again' | 'hard' | 'good' | 'skip') => {
    if (!session || !currentItem || busy) return;
    setBusy(true);
    try {
      const res: RateResult = await api.rate({
        itemId: currentItem.itemId,
        rating,
        queue: currentItem.queue,
        sessionId: session.id,
        elapsedMs: Date.now() - shownAt.current,
      });
      if (res.loopToday) toast('已加入今日回头队列，稍后会再考一次', 'info');
      if (res.stubbornChanged) toast('已标记为顽固词，后续优先安排复习', 'warning');
      setData((prev) => (prev ? { ...prev, quota: res.quota } : prev));
      if (res.sessionCompleted || (res.nextCursor ?? session.cursor + 1) >= session.items.length) {
        setSession({ ...session, cursor: session.items.length, completedAt: new Date().toISOString() });
        toast('本次学习完成，做得好！', 'success');
      } else {
        setSession({ ...session, cursor: res.nextCursor ?? session.cursor + 1 });
      }
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setBusy(false);
    }
  };

  const abandon = async () => {
    if (!session) return;
    if (session.cursor > 0 && !window.confirm('确定放弃本次学习吗？已完成的进度会保留，未完成的队列今天仍可继续。')) return;
    try {
      await api.abandonSession(session.id);
      setSession(null);
      await loadToday();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  if (loading) return <Box sx={{ display: 'grid', placeItems: 'center', height: '70vh' }}><CircularProgress /></Box>;
  if (error) return <Alert severity="error" sx={{ borderRadius: 2 }}>{error}</Alert>;
  if (!data) return null;

  const q: Quota = data.quota;
  const sessionDone = session && session.cursor >= session.items.length;

  return (
    <Box>
      <PageHeader
        title="今日学习"
        subtitle={`${data.dayKey} · 当前等级 ${data.level}`}
        right={
          <>
            <Chip icon={<BoltRoundedIcon />} label={`连续 ${q.streakDays} 天`} color="primary" variant={q.streakDays > 0 ? 'filled' : 'outlined'} size="small" />
            {q.backlogWords + q.backlogSentences > 0 && <Chip label={`积压 ${q.backlogWords + q.backlogSentences}`} color="warning" variant="outlined" size="small" />}
          </>
        }
      />

      {q.pausedOverdue && (
        <Alert severity="warning" sx={{ mb: 2, borderRadius: 2 }}>
          逾期复习超过阈值，已暂停新词推送。建议先清理复习队列，或在设置中调整每日复习配额。
        </Alert>
      )}

      <Box sx={{ display: 'flex', gap: 1.5, mb: 2.5, flexWrap: 'wrap' }}>
        <QuotaCard title="新学单词" done={q.newWords.done} quota={q.newWords.quota} color="#07c05f" />
        <QuotaCard title="复习单词" done={q.reviewWords.done} quota={q.reviewWords.quota} color="#0ea5e9" />
        <QuotaCard title="新学难句" done={q.newSentences.done} quota={q.newSentences.quota} color="#16a34a" />
        <QuotaCard title="复习难句" done={q.reviewSentences.done} quota={q.reviewSentences.quota} color="#f59e0b" />
        <Card sx={{ flex: 1, minWidth: 150 }}>
          <CardContent sx={{ py: 1.75, '&:last-child': { pb: 1.75 } }}>
            <Typography sx={{ fontSize: 12, color: 'text.secondary', fontWeight: 600 }}>已掌握抽查</Typography>
            <Typography sx={{ fontSize: 24, fontWeight: 800, mt: 0.25, color: '#db2777' }}>{q.probeWords.done + q.probeSentences.done}<Typography component="span" sx={{ fontSize: 13, color: 'text.secondary', fontWeight: 500 }}> / {q.probeWords.quota}</Typography></Typography>
            <Typography sx={{ fontSize: 11, color: 'text.secondary', mt: 1.1 }}>今日待抽查 {data.probeQueue.length} 条</Typography>
          </CardContent>
        </Card>
      </Box>

      {/* 学习面板 / 开始面板 */}
      {session ? (
        <Card sx={{ border: '1px solid #e6e8f0' }}>
          <Box sx={{ px: 3, py: 2, display: 'flex', alignItems: 'center', justifyContent: 'space-between', borderBottom: '1px solid #eef0f6' }}>
            <Stack direction="row" spacing={1.5} alignItems="center">
              <Typography sx={{ fontWeight: 700 }}>
                {session.kind === 'words' ? '单词学习' : session.kind === 'sentences' ? '难句学习' : '混合学习'}
              </Typography>
              <Chip size="small" label={`进度 ${Math.min(session.cursor + (sessionDone ? 0 : 1), session.total)} / ${session.total}`} variant="outlined" />
              {currentItem && <Chip size="small" color={currentItem.queue === 'new' ? 'primary' : currentItem.queue === 'loop' ? 'warning' : 'secondary'} label={QUEUE_LABEL[currentItem.queue] || currentItem.queue} />}
            </Stack>
            <Button size="small" onClick={abandon} startIcon={<ReplayRoundedIcon />} color="inherit">放弃本次</Button>
          </Box>
          <LinearProgress variant="determinate" value={session.total ? (Math.min(session.cursor, session.total) / session.total) * 100 : 0} sx={{ height: 4 }} />

          <Box sx={{ p: 3, minHeight: 340 }}>
            {sessionDone ? (
              <Box sx={{ textAlign: 'center', py: 6 }}>
                <CheckCircleRoundedIcon sx={{ fontSize: 64, color: 'success.main' }} />
                <Typography variant="h5" sx={{ mt: 1.5 }}>本次学习已完成</Typography>
                <Typography sx={{ color: 'text.secondary', fontSize: 14, mt: 1 }}>共完成 {session.total} 个条目，坚持就是胜利。</Typography>
                <Button variant="contained" sx={{ mt: 3 }} onClick={() => { setSession(null); loadToday(); }}>返回今日概览</Button>
              </Box>
            ) : detailLoading || !detail ? (
              <Box sx={{ display: 'grid', placeItems: 'center', py: 10 }}><CircularProgress /></Box>
            ) : currentItem?.kind === 'word' ? (
              <WordStudyCard word={detail as WordDetail} revealed={revealed} onReveal={() => setRevealed(true)} />
            ) : (
              <SentenceStudyCard sentence={detail as SentenceItem} revealed={revealed} onReveal={() => setRevealed(true)} />
            )}
          </Box>

          {!sessionDone && currentItem && (
            <Box sx={{ px: 3, pb: 3, display: 'flex', gap: 1.5, justifyContent: 'center', flexWrap: 'wrap' }}>
              <Button variant="outlined" color="error" size="large" disabled={busy} onClick={() => rate('again')} sx={{ minWidth: 110 }}>忘了</Button>
              <Button variant="outlined" color="warning" size="large" disabled={busy} onClick={() => rate('hard')} sx={{ minWidth: 110 }}>模糊</Button>
              <Button variant="contained" color="success" size="large" disabled={busy} onClick={() => rate('good')} sx={{ minWidth: 130 }}>记得</Button>
              <Button variant="text" size="large" disabled={busy} onClick={() => rate('skip')} sx={{ minWidth: 90, color: 'text.secondary' }}>跳过</Button>
            </Box>
          )}
        </Card>
      ) : (
        <Box sx={{ display: 'grid', gridTemplateColumns: { xs: '1fr', lg: '1.2fr 1fr' }, gap: 2 }}>
          <Card>
            <CardContent sx={{ p: 3 }}>
              <Typography sx={{ fontWeight: 700, fontSize: 17, mb: 0.5 }}>开始今天的学习</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 2.5 }}>
                今日队列已按「复习 → 新学 → 当日回头」排好，开始时固化，中途退出可继续。
              </Typography>
              <Box sx={{ display: 'flex', gap: 1.5, flexWrap: 'wrap', mb: 2.5 }}>
                <Button variant="contained" size="large" disabled={busy} onClick={() => startSession('words')}>学单词</Button>
                <Button variant="contained" color="secondary" size="large" disabled={busy} onClick={() => startSession('sentences')}>学难句</Button>
                <Button variant="outlined" size="large" disabled={busy} onClick={() => startSession('mixed')}>混合学习</Button>
              </Box>
              <Divider sx={{ my: 2 }} />
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 600, mb: 1 }}>今日队列预览</Typography>
              {data.queue.length === 0 ? (
                <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 2 }}>
                  今天暂时没有待学条目。安装扩展后，在英文网页上划词或收藏难句，它们会出现在这里。
                </Typography>
              ) : (
                <Stack spacing={0.75} sx={{ maxHeight: 260, overflowY: 'auto', pr: 0.5 }}>
                  {data.queue.map((it, idx) => (
                    <Box key={`${it.itemId}-${idx}`} sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.25, py: 0.85, borderRadius: 2, bgcolor: '#f8f9fc' }}>
                      <Chip size="small" label={QUEUE_LABEL[it.queue] || it.queue} variant="outlined" sx={{ fontSize: 10.5, height: 20 }} />
                      <Chip size="small" label={it.kind === 'word' ? '词' : '句'} color={it.kind === 'word' ? 'primary' : 'secondary'} variant="outlined" sx={{ fontSize: 10.5, height: 20 }} />
                      <Typography sx={{ fontSize: 13.5, flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: it.kind === 'word' ? 600 : 400 }}>{it.title}</Typography>
                    </Box>
                  ))}
                </Stack>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardContent sx={{ p: 3 }}>
              <Typography sx={{ fontWeight: 700, fontSize: 17, mb: 0.5 }}>已掌握抽查</Typography>
              <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 2 }}>
                对已掌握的条目按间隔抽查，答对延长间隔，答错回退复习。
              </Typography>
              {data.probeQueue.length === 0 ? (
                <Typography sx={{ fontSize: 13, color: 'text.secondary', py: 2 }}>暂无待抽查条目。</Typography>
              ) : (
                <Stack spacing={1}>
                  {data.probeQueue.map((it) => (
                    <Box key={it.itemId} sx={{ display: 'flex', alignItems: 'center', gap: 1.25, px: 1.5, py: 1, borderRadius: 2, bgcolor: '#fdf2f8' }}>
                      <Chip size="small" label={it.kind === 'word' ? '词' : '句'} color="secondary" sx={{ fontSize: 10.5, height: 20 }} />
                      <Typography sx={{ fontSize: 13.5, flex: 1, fontWeight: it.kind === 'word' ? 600 : 400 }}>{it.title}</Typography>
                    </Box>
                  ))}
                </Stack>
              )}
              <Divider sx={{ my: 2 }} />
              <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>
                复习节奏：{data.settings.speed === 'faster' ? '较快' : data.settings.speed === 'slower' ? '较慢' : '标准'} · 单词 {data.settings.newWordsPerDay}/天 · 复习 {data.settings.reviewWordsPerDay}/天
              </Typography>
            </CardContent>
          </Card>
        </Box>
      )}
    </Box>
  );
}

function WordStudyCard({ word, revealed, onReveal }: { word: WordDetail; revealed: boolean; onReveal: () => void }) {
  return (
    <Box sx={{ maxWidth: 760, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'baseline', gap: 1.5, flexWrap: 'wrap' }}>
        <Typography sx={{ fontSize: 34, fontWeight: 800, letterSpacing: '-0.5px' }}>{word.lemma}</Typography>
        {word.phonetic && <Typography sx={{ fontSize: 15, color: 'text.secondary', fontFamily: 'Georgia, serif' }}>{word.phonetic}</Typography>}
        {word.pos && <Chip size="small" label={word.pos} variant="outlined" />}
        <StateChip state={word.review.state} />
        {word.review.stubborn && <Chip size="small" color="error" label="顽固" />}
        <Box sx={{ flex: 1 }} />
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
          {word.review.state === 'new' ? '首次学习' : `间隔 ${relativeDay(word.review.dueDay)} · 掌握度 ${word.review.mastery ?? 0}`}
        </Typography>
      </Box>

      <Box sx={{ mt: 2.5, p: 2.5, borderRadius: 3, bgcolor: '#f8f9fc', minHeight: 76 }}>
        {revealed || word.review.state === 'new' ? (
          <Typography sx={{ fontSize: 20, fontWeight: 600, color: '#1f1f1f' }}>
            {word.meaningZh || <Typography component="span" sx={{ color: 'text.secondary', fontSize: 14 }}>暂无释义，可在词库中补充</Typography>}
          </Typography>
        ) : (
          <Button variant="outlined" startIcon={<VisibilityRoundedIcon />} onClick={onReveal}>显示释义</Button>
        )}
      </Box>

      {word.examples.length > 0 && (
        <Box sx={{ mt: 2 }}>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 600, mb: 1 }}>例句（{word.examples.length}）</Typography>
          <Stack spacing={1}>
            {word.examples.filter((e) => !e.isHidden).slice(0, 4).map((ex) => (
              <Box key={ex.id} sx={{ p: 1.5, borderRadius: 2, border: '1px solid #eef0f6', fontSize: 14.5, lineHeight: 1.7, fontFamily: 'Georgia, "Times New Roman", serif' }}>
                {ex.text}
              </Box>
            ))}
          </Stack>
        </Box>
      )}
    </Box>
  );
}

function SentenceStudyCard({ sentence, revealed, onReveal }: { sentence: SentenceItem; revealed: boolean; onReveal: () => void }) {
  const st = sentence.structure;
  return (
    <Box sx={{ maxWidth: 780, mx: 'auto' }}>
      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 2 }}>
        <StateChip state={sentence.review.state} />
        {sentence.review.stubborn && <Chip size="small" color="error" label="顽固" />}
        <Box sx={{ flex: 1 }} />
        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>
          {sentence.review.state === 'new' ? '首次学习' : `间隔 ${relativeDay(sentence.review.dueDay)} · 掌握度 ${sentence.review.mastery ?? 0}`}
        </Typography>
      </Box>
      <Box sx={{ p: 2.5, borderRadius: 3, bgcolor: '#f8f9fc' }}>
        {sentence.prevSentence && <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 1, fontFamily: 'Georgia, serif' }}>{sentence.prevSentence}</Typography>}
        <Typography sx={{ fontSize: 19, lineHeight: 1.75, fontFamily: 'Georgia, "Times New Roman", serif', fontWeight: 500 }}>{sentence.text}</Typography>
      </Box>

      <Box sx={{ mt: 2, p: 2.5, borderRadius: 3, border: '1px dashed #d9dceb', minHeight: 70 }}>
        {sentence.translation && (revealed || sentence.review.state === 'new') ? (
          <Typography sx={{ fontSize: 15.5, lineHeight: 1.8 }}>{sentence.translation}</Typography>
        ) : (
          <Box sx={{ display: 'flex', alignItems: 'center', gap: 1.5 }}>
            <Button variant="outlined" size="small" startIcon={<VisibilityRoundedIcon />} onClick={onReveal}>显示译文</Button>
            {!sentence.translation && <Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>暂无译文</Typography>}
          </Box>
        )}
      </Box>

      {st && (
        <Box sx={{ mt: 2 }}>
          <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 600, mb: 1 }}>句子主干</Typography>
          <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f7f7f8', fontSize: 15, fontWeight: 600, color: '#1f1f1f' }}>{st.spine}</Box>
          {st.clauses?.length > 0 && (
            <Stack spacing={1} sx={{ mt: 1.5 }}>
              {st.clauses.map((c, i) => (
                <Box key={i} sx={{ p: 1.25, borderRadius: 2, border: '1px solid #eef0f6' }}>
                  <Chip size="small" label={c.type || '成分'} sx={{ fontSize: 10.5, height: 20, mr: 1 }} />
                  <Typography component="span" sx={{ fontSize: 14.5, fontFamily: 'Georgia, serif' }}>{c.text}</Typography>
                  {c.note && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>{c.note}</Typography>}
                </Box>
              ))}
            </Stack>
          )}
          {st.notes?.length > 0 && (
            <Box sx={{ mt: 1.5 }}>
              {st.notes.map((n, i) => <Typography key={i} sx={{ fontSize: 13, color: 'text.secondary', lineHeight: 1.7 }}>· {n}</Typography>)}
            </Box>
          )}
        </Box>
      )}
    </Box>
  );
}