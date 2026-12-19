import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, IconButton, InputAdornment, MenuItem, Pagination, Select, Stack, TextField, Typography,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { PageHeader, StateChip } from '../App';
import { useToast } from '../components/Toast';
import { api, SentenceItem } from '../lib/api';
import { fmtDateTime, relativeDay } from '../lib/format';

const FILTERS = [
  { value: 'all', label: '全部难句' },
  { value: 'due', label: '今日待复习' },
  { value: 'new', label: '新句' },
  { value: 'learning', label: '学习中' },
  { value: 'review', label: '复习中' },
  { value: 'mastered', label: '已掌握' },
  { value: 'stubborn', label: '顽固句' },
  { value: 'trash', label: '回收站' },
];
const PAGE_SIZE = 15;

export default function SentencesPage() {
  const toast = useToast();
  const [items, setItems] = useState<SentenceItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [active, setActive] = useState<SentenceItem | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ text: '', translation: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listSentences({ search: query, filter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
      setItems(res.items);
      setTotal(res.total);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setLoading(false); }
  }, [query, filter, page, toast]);
  useEffect(() => { load(); }, [load]);

  const openDetail = async (id: number) => {
    try { setActive(await api.sentence(id)); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const handleAdd = async () => {
    const text = form.text.trim();
    if (!text) { toast('请输入英文句子', 'warning'); return; }
    try {
      const dup = await api.checkSentenceDuplicate(text);
      if (dup.duplicated) { toast(`已存在相同句子（ID ${dup.duplicateItemId}），未重复添加`, 'warning'); return; }
      await api.addSentence({
        text, translation: form.translation.trim() || null,
        translationSource: form.translation.trim() ? 'manual' : null, translationLang: form.translation.trim() ? 'zh-CN' : null,
        source: null, structure: null, structureStatus: null,
      });
      toast('已加入难句本', 'success');
      setAddOpen(false);
      setForm({ text: '', translation: '' });
      setPage(1);
      load();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('删除后可在回收站保留 30 天并恢复，确定删除？')) return;
    try { await api.deleteSentence(id); toast('已移入回收站', 'success'); setActive(null); load(); }
    catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Box>
      <PageHeader
        title="难句本"
        subtitle={`共 ${total} 个句子`}
        right={<Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAddOpen(true)}>手动添加</Button>}
      />

      <Card sx={{ mb: 2, p: 1.5, display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField
          size="small" placeholder="搜索英文原句或译文…" value={search} sx={{ flex: 1, minWidth: 220 }}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); setQuery(search.trim()); } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 19, color: 'text.secondary' }} /></InputAdornment> }}
        />
        <Button variant="outlined" onClick={() => { setPage(1); setQuery(search.trim()); }}>搜索</Button>
        <Select size="small" value={filter} onChange={(e) => { setPage(1); setFilter(e.target.value); }} sx={{ minWidth: 140 }}>
          {FILTERS.map((f) => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
        </Select>
      </Card>

      {loading ? (
        <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }}><CircularProgress /></Box>
      ) : items.length === 0 ? (
        <Card sx={{ py: 8, textAlign: 'center', color: 'text.secondary' }}>
          <Typography>还没有符合条件的难句</Typography>
          <Typography sx={{ fontSize: 12.5, mt: 0.5 }}>在英文网页中选中句子点击「收藏难句」，或点击右上角手动添加</Typography>
        </Card>
      ) : (
        <Stack spacing={1.5}>
          {items.map((s) => (
            <Card key={s.id} onClick={() => openDetail(s.id)} sx={{ p: 2, cursor: 'pointer', border: '1px solid #eef0f6', boxShadow: 'none', transition: 'box-shadow .15s', '&:hover': { boxShadow: '0 4px 18px rgba(30,27,75,0.08)' } }}>
              <Box sx={{ display: 'flex', alignItems: 'center', gap: 1, mb: 0.75 }}>
                <StateChip state={s.review.state} />
                {s.review.stubborn && <Chip size="small" color="error" label="顽固" sx={{ fontSize: 10.5, height: 22 }} />}
                {s.structureStatus === 'done' && <Chip size="small" color="secondary" variant="outlined" label="已拆解" sx={{ fontSize: 10.5, height: 22 }} />}
                <Box sx={{ flex: 1 }} />
                <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>掌握度 {s.review.mastery ?? 0} · {relativeDay(s.review.dueDay)}</Typography>
              </Box>
              <Typography sx={{ fontFamily: 'Georgia, "Times New Roman", serif', fontSize: 16, lineHeight: 1.65, fontWeight: 500 }}>{s.text}</Typography>
              {s.translation && <Typography sx={{ fontSize: 13.5, color: 'text.secondary', mt: 0.75, lineHeight: 1.65 }}>{s.translation}</Typography>}
            </Card>
          ))}
        </Stack>
      )}
      {total > PAGE_SIZE && (
        <Box sx={{ display: 'flex', justifyContent: 'center', py: 2 }}>
          <Pagination count={totalPages} page={page} onChange={(_, p) => setPage(p)} color="primary" size="small" />
        </Box>
      )}

      <Dialog open={addOpen} onClose={() => setAddOpen(false)} maxWidth="sm" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>手动添加难句</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="英文原句" value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} multiline minRows={3} autoFocus />
            <TextField label="中文译文（可选）" value={form.translation} onChange={(e) => setForm({ ...form, translation: e.target.value })} multiline minRows={2} />
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setAddOpen(false)} color="inherit">取消</Button>
          <Button variant="contained" onClick={handleAdd}>保存</Button>
        </DialogActions>
      </Dialog>

      {active && <SentenceDialog sentence={active} onClose={() => setActive(null)} onChanged={(s) => { setActive(s); load(); }} onDelete={handleDelete} />}
    </Box>
  );
}

function SentenceDialog({ sentence, onClose, onChanged, onDelete }: {
  sentence: SentenceItem & { sources?: { url: string; title?: string | null; siteDomain?: string }[] };
  onClose: () => void; onChanged: (s: SentenceItem) => void; onDelete: (id: number) => void;
}) {
  const toast = useToast();
  const [translation, setTranslation] = useState(sentence.translation || '');
  const [note, setNote] = useState(sentence.note || '');
  const [saving, setSaving] = useState(false);
  useEffect(() => { setTranslation(sentence.translation || ''); setNote(sentence.note || ''); }, [sentence.id]);
  const dirty = translation !== (sentence.translation || '') || note !== (sentence.note || '');
  const st = sentence.structure;

  const save = async () => {
    setSaving(true);
    try {
      const patch: Record<string, unknown> = { note };
      if (translation !== (sentence.translation || '')) patch.translation = translation;
      const updated = await api.updateSentence(sentence.id, patch);
      toast('已保存修改', 'success');
      onChanged({ ...sentence, ...updated });
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  return (
    <Dialog open onClose={onClose} maxWidth="md" fullWidth>
      <DialogTitle sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
        <Typography variant="h6" sx={{ flex: 1 }}>难句详情</Typography>
        <StateChip state={sentence.review.state} />
        <IconButton onClick={onClose} size="small"><CloseRoundedIcon /></IconButton>
      </DialogTitle>
      <DialogContent dividers>
        <Box sx={{ p: 2, borderRadius: 2, bgcolor: '#f8f9fc', mb: 2 }}>
          {sentence.prevSentence && <Typography sx={{ fontSize: 13, color: 'text.secondary', mb: 0.75, fontFamily: 'Georgia, serif' }}>{sentence.prevSentence}</Typography>}
          <Typography sx={{ fontFamily: 'Georgia, serif', fontSize: 18, lineHeight: 1.75, fontWeight: 500 }}>{sentence.text}</Typography>
        </Box>

        {st && (
          <Box sx={{ mb: 2 }}>
            <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>AI 句法拆解</Typography>
            <Box sx={{ p: 1.5, borderRadius: 2, bgcolor: '#f7f7f8', fontWeight: 600, color: '#1f1f1f', mb: 1.25 }}>主干：{st.spine}</Box>
            <Stack spacing={1} sx={{ mb: 1.25 }}>
              {st.clauses?.map((c, i) => (
                <Box key={i} sx={{ p: 1.25, borderRadius: 2, border: '1px solid #eef0f6' }}>
                  <Chip size="small" label={c.type} sx={{ mr: 1, fontSize: 10.5, height: 20 }} />
                  <Typography component="span" sx={{ fontFamily: 'Georgia, serif', fontSize: 14 }}>{c.text}</Typography>
                  {c.note && <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mt: 0.5 }}>{c.note}</Typography>}
                </Box>
              ))}
            </Stack>
            {st.modifiers?.length > 0 && (
              <Box sx={{ mb: 1 }}>
                <Typography sx={{ fontSize: 12.5, color: 'text.secondary', fontWeight: 600, mb: 0.75 }}>修饰成分</Typography>
                {st.modifiers.map((m, i) => (
                  <Typography key={i} sx={{ fontSize: 13, lineHeight: 1.7 }}>· <b>{m.target}</b>：{m.text}{m.note ? `（${m.note}）` : ''}</Typography>
                ))}
              </Box>
            )}
            {st.notes?.length > 0 && <Alert severity="info" sx={{ borderRadius: 2, py: 0.5 }}>{st.notes.map((n, i) => <Typography key={i} sx={{ fontSize: 13 }}>· {n}</Typography>)}</Alert>}
          </Box>
        )}

        <Stack spacing={1.5}>
          <TextField label="中文译文" value={translation} onChange={(e) => setTranslation(e.target.value)} multiline minRows={2} size="small" />
          <TextField label="个人笔记" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} size="small" />
        </Stack>

        <Divider sx={{ my: 2 }} />
        <Box sx={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 1 }}>
          {[
            ['掌握度', `${sentence.review.mastery ?? 0} / 100`],
            ['下次复习', relativeDay(sentence.review.dueDay)],
            ['复习次数', String(sentence.review.reviewCount ?? 0)],
            ['忘记次数', String(sentence.review.forgetCount ?? 0)],
          ].map(([k, v]) => (
            <Box key={k} sx={{ p: 1.25, borderRadius: 2, bgcolor: '#f8f9fc' }}>
              <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{k}</Typography>
              <Typography sx={{ fontSize: 14, fontWeight: 700 }}>{v}</Typography>
            </Box>
          ))}
        </Box>
        <Typography sx={{ fontSize: 12, color: 'text.secondary', mt: 1.5 }}>
          采集于 {fmtDateTime(sentence.createdAt)}{sentence.levelAtCapture ? ` · 当时等级 ${sentence.levelAtCapture}` : ''}
          {sentence.sources && sentence.sources.length > 0 ? ` · 来源 ${sentence.sources[0].siteDomain || sentence.sources[0].title}` : ''}
        </Typography>
      </DialogContent>
      <DialogActions sx={{ px: 3, py: 2 }}>
        {sentence.status === 'active' && (
          <Button color="error" startIcon={<DeleteOutlineRoundedIcon />} onClick={() => onDelete(sentence.id)}>删除</Button>
        )}
        <Box sx={{ flex: 1 }} />
        <Button color="inherit" onClick={onClose}>关闭</Button>
        <Button variant="contained" disabled={!dirty || saving} onClick={save}>{saving ? '保存中…' : '保存修改'}</Button>
      </DialogActions>
    </Dialog>
  );
}