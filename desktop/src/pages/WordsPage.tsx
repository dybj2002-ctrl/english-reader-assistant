import React, { useCallback, useEffect, useState } from 'react';
import {
  Alert, Box, Button, Card, Chip, CircularProgress, Dialog, DialogActions, DialogContent, DialogTitle,
  Divider, Drawer, IconButton, InputAdornment, MenuItem, Pagination, Select, Stack, Table, TableBody,
  TableCell, TableContainer, TableHead, TableRow, TextField, Typography,
} from '@mui/material';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import { PageHeader, StateChip } from '../App';
import { useToast } from '../components/Toast';
import { api, WordDetail, WordItem } from '../lib/api';
import { fmtDateTime, relativeDay } from '../lib/format';

const FILTERS = [
  { value: 'all', label: '全部单词' },
  { value: 'due', label: '今日待复习' },
  { value: 'new', label: '新词' },
  { value: 'learning', label: '学习中' },
  { value: 'review', label: '复习中' },
  { value: 'mastered', label: '已掌握' },
  { value: 'stubborn', label: '顽固词' },
  { value: 'trash', label: '回收站' },
];

const PAGE_SIZE = 20;

export default function WordsPage() {
  const toast = useToast();
  const [items, setItems] = useState<WordItem[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('all');
  const [loading, setLoading] = useState(true);
  const [detail, setDetail] = useState<WordDetail | null>(null);
  const [addOpen, setAddOpen] = useState(false);
  const [form, setForm] = useState({ lemma: '', meaningZh: '', pos: '', phonetic: '' });

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listWords({ search: query, filter, limit: PAGE_SIZE, offset: (page - 1) * PAGE_SIZE });
      setItems(res.items);
      setTotal(res.total);
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    } finally {
      setLoading(false);
    }
  }, [query, filter, page, toast]);

  useEffect(() => { load(); }, [load]);

  const openDetail = async (id: number) => {
    try { setDetail(await api.wordDetail(id)); } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const handleAdd = async () => {
    if (!form.lemma.trim()) { toast('请输入单词', 'warning'); return; }
    try {
      await api.addWord({
        lemma: form.lemma.trim(),
        surface: form.lemma.trim(),
        kind: /\s/.test(form.lemma.trim()) ? 'phrase' : 'word',
        concept: {
          phonetic: form.phonetic.trim() || null,
          pos: form.pos.trim() || null,
          meaningZh: form.meaningZh.trim() || null,
          meaningSource: form.meaningZh.trim() ? 'manual' : 'none',
        },
        example: null,
        source: null,
      });
      toast('已加入词库', 'success');
      setAddOpen(false);
      setForm({ lemma: '', meaningZh: '', pos: '', phonetic: '' });
      setPage(1);
      load();
    } catch (e) {
      toast(e instanceof Error ? e.message : String(e), 'error');
    }
  };

  const handleDelete = async (id: number) => {
    if (!window.confirm('删除后可在回收站保留 30 天并恢复，确定删除？')) return;
    try {
      await api.deleteWord(id);
      toast('已移入回收站', 'success');
      setDetail(null);
      load();
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
  };

  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <Box>
      <PageHeader
        title="词库"
        subtitle={`共 ${total} 个单词 / 短语`}
        right={<Button variant="contained" startIcon={<AddRoundedIcon />} onClick={() => setAddOpen(true)}>手动添加</Button>}
      />

      <Card sx={{ mb: 2, p: 1.5, display: 'flex', gap: 1.5, alignItems: 'center', flexWrap: 'wrap' }}>
        <TextField
          size="small" placeholder="搜索单词或释义…" value={search} sx={{ flex: 1, minWidth: 220 }}
          onChange={(e) => setSearch(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') { setPage(1); setQuery(search.trim()); } }}
          InputProps={{ startAdornment: <InputAdornment position="start"><SearchRoundedIcon sx={{ fontSize: 19, color: 'text.secondary' }} /></InputAdornment> }}
        />
        <Button variant="outlined" onClick={() => { setPage(1); setQuery(search.trim()); }}>搜索</Button>
        <Select size="small" value={filter} onChange={(e) => { setPage(1); setFilter(e.target.value); }} sx={{ minWidth: 140 }}>
          {FILTERS.map((f) => <MenuItem key={f.value} value={f.value}>{f.label}</MenuItem>)}
        </Select>
      </Card>

      <Card>
        {loading ? (
          <Box sx={{ display: 'grid', placeItems: 'center', py: 8 }}><CircularProgress /></Box>
        ) : items.length === 0 ? (
          <Box sx={{ textAlign: 'center', py: 8, color: 'text.secondary' }}>
            <Typography>没有找到符合条件的单词</Typography>
            <Typography sx={{ fontSize: 12.5, mt: 0.5 }}>在英文文章中划词，或在右上角手动添加</Typography>
          </Box>
        ) : (
          <TableContainer>
            <Table size="small">
              <TableHead>
                <TableRow sx={{ '& th': { fontSize: 12, color: 'text.secondary', fontWeight: 600, borderBottom: '1px solid #eef0f6' } }}>
                  <TableCell>单词</TableCell>
                  <TableCell>释义</TableCell>
                  <TableCell>状态</TableCell>
                  <TableCell>掌握度</TableCell>
                  <TableCell>下次复习</TableCell>
                  <TableCell align="right">例句</TableCell>
                </TableRow>
              </TableHead>
              <TableBody>
                {items.map((w) => (
                  <TableRow key={w.id} hover onClick={() => openDetail(w.id)} sx={{ cursor: 'pointer', '& td': { borderBottom: '1px solid #f2f3f8', py: 1.25 } }}>
                    <TableCell>
                      <Typography sx={{ fontWeight: 700, fontSize: 15 }}>{w.lemma}</Typography>
                      <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{w.phonetic || ' '}</Typography>
                    </TableCell>
                    <TableCell sx={{ maxWidth: 280 }}>
                      <Typography sx={{ fontSize: 13.5, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{w.meaningZh || '—'}</Typography>
                    </TableCell>
                    <TableCell>
                      <Stack direction="row" spacing={0.5} alignItems="center">
                        <StateChip state={w.review.state} />
                        {w.review.stubborn && <Chip size="small" color="error" label="顽固" sx={{ fontSize: 10.5, height: 22 }} />}
                      </Stack>
                    </TableCell>
                    <TableCell>
                      <Box sx={{ display: 'flex', alignItems: 'center', gap: 1 }}>
                        <Box sx={{ width: 56, height: 5, borderRadius: 3, bgcolor: '#eef0f6', overflow: 'hidden' }}>
                          <Box sx={{ width: `${w.review.mastery ?? 0}%`, height: '100%', bgcolor: (w.review.mastery ?? 0) >= 80 ? '#16a34a' : '#07c05f' }} />
                        </Box>
                        <Typography sx={{ fontSize: 12, color: 'text.secondary' }}>{w.review.mastery ?? 0}</Typography>
                      </Box>
                    </TableCell>
                    <TableCell><Typography sx={{ fontSize: 12.5 }}>{relativeDay(w.review.dueDay)}</Typography></TableCell>
                    <TableCell align="right"><Typography sx={{ fontSize: 12.5, color: 'text.secondary' }}>{w.exampleCount}</Typography></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </TableContainer>
        )}
        {total > PAGE_SIZE && (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 1.5 }}>
            <Pagination count={totalPages} page={page} onChange={(_, p) => setPage(p)} color="primary" size="small" />
          </Box>
        )}
      </Card>

      {/* 手动添加 */}
      <Dialog open={addOpen} onClose={() => setAddOpen(false)} maxWidth="xs" fullWidth>
        <DialogTitle sx={{ fontWeight: 700 }}>手动添加单词</DialogTitle>
        <DialogContent>
          <Stack spacing={2} sx={{ mt: 1 }}>
            <TextField label="单词或短语" value={form.lemma} onChange={(e) => setForm({ ...form, lemma: e.target.value })} autoFocus />
            <TextField label="释义（可选）" value={form.meaningZh} onChange={(e) => setForm({ ...form, meaningZh: e.target.value })} />
            <Stack direction="row" spacing={1.5}>
              <TextField label="音标" value={form.phonetic} onChange={(e) => setForm({ ...form, phonetic: e.target.value })} sx={{ flex: 1 }} />
              <TextField label="词性" value={form.pos} onChange={(e) => setForm({ ...form, pos: e.target.value })} sx={{ width: 110 }} />
            </Stack>
          </Stack>
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2.5 }}>
          <Button onClick={() => setAddOpen(false)} color="inherit">取消</Button>
          <Button variant="contained" onClick={handleAdd}>保存</Button>
        </DialogActions>
      </Dialog>

      {/* 详情抽屉 */}
      <WordDrawer detail={detail} onClose={() => setDetail(null)} onChanged={(d) => { setDetail(d); load(); }} onDelete={handleDelete} />
    </Box>
  );
}

function WordDrawer({ detail, onClose, onChanged, onDelete }: {
  detail: WordDetail | null; onClose: () => void; onChanged: (d: WordDetail) => void; onDelete: (id: number) => void;
}) {
  const toast = useToast();
  const [meaning, setMeaning] = useState('');
  const [note, setNote] = useState('');
  const [phonetic, setPhonetic] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (detail) { setMeaning(detail.meaningZh || ''); setNote(detail.note || ''); setPhonetic(detail.phonetic || ''); }
  }, [detail?.id]);

  if (!detail) return <Drawer open={false} onClose={onClose} />;
  const dirty = meaning !== (detail.meaningZh || '') || note !== (detail.note || '') || phonetic !== (detail.phonetic || '');

  const save = async () => {
    setSaving(true);
    try {
      const patch: Record<string, unknown> = { note };
      if (meaning !== (detail.meaningZh || '')) patch.meaningZh = meaning;
      if (phonetic !== (detail.phonetic || '')) patch.phonetic = phonetic;
      const updated = await api.updateWord(detail.id, patch);
      toast('已保存修改', 'success');
      onChanged(updated);
    } catch (e) { toast(e instanceof Error ? e.message : String(e), 'error'); }
    finally { setSaving(false); }
  };

  return (
    <Drawer anchor="right" open onClose={onClose} PaperProps={{ sx: { width: 480, p: 3 } }}>
      <Box sx={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', mb: 1 }}>
        <Stack direction="row" spacing={1} alignItems="center">
          <Typography variant="h6">{detail.lemma}</Typography>
          {detail.wordKind === 'phrase' && <Chip size="small" label="短语" variant="outlined" />}
          <StateChip state={detail.review.state} />
        </Stack>
        <IconButton onClick={onClose} size="small"><CloseRoundedIcon /></IconButton>
      </Box>
      <Typography sx={{ fontSize: 12.5, color: 'text.secondary', mb: 2 }}>
        来源 {detail.origin === 'web' ? '网页划词' : detail.origin === 'manual' ? '手动添加' : '导入'} · 创建于 {fmtDateTime(detail.createdAt)} · 复习 {detail.review.reviewCount ?? 0} 次 · 忘记 {detail.review.forgetCount ?? 0} 次
      </Typography>

      <Stack spacing={1.5} sx={{ mb: 2 }}>
        <TextField label="释义" value={meaning} onChange={(e) => setMeaning(e.target.value)} multiline minRows={2} size="small" />
        <TextField label="音标" value={phonetic} onChange={(e) => setPhonetic(e.target.value)} size="small" />
        <TextField label="个人备注" value={note} onChange={(e) => setNote(e.target.value)} multiline minRows={2} size="small" />
        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button variant="contained" size="small" disabled={!dirty || saving} onClick={save}>{saving ? '保存中…' : '保存修改'}</Button>
          <Box sx={{ flex: 1 }} />
          {detail.status === 'active' && (
            <Button size="small" color="error" startIcon={<DeleteOutlineRoundedIcon />} onClick={() => onDelete(detail.id)}>删除</Button>
          )}
        </Box>
      </Stack>

      <Divider sx={{ mb: 2 }} />
      <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>复习数据</Typography>
      <Box sx={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 1, mb: 2 }}>
        {[
          ['掌握度', `${detail.review.mastery ?? 0} / 100`],
          ['下次复习', relativeDay(detail.review.dueDay)],
          ['连续记得', `${detail.review.consecutiveGood ?? 0} 次`],
          ['顽固标记', detail.review.stubborn ? '是' : '否'],
        ].map(([k, v]) => (
          <Box key={k} sx={{ p: 1.25, borderRadius: 2, bgcolor: '#f8f9fc' }}>
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary' }}>{k}</Typography>
            <Typography sx={{ fontSize: 14, fontWeight: 700 }}>{v}</Typography>
          </Box>
        ))}
      </Box>

      <Divider sx={{ mb: 2 }} />
      <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>例句（{detail.examples.length}）</Typography>
      <Stack spacing={1.25} sx={{ flex: 1, overflowY: 'auto' }}>
        {detail.examples.length === 0 && <Typography sx={{ fontSize: 13, color: 'text.secondary' }}>暂无例句</Typography>}
        {detail.examples.map((ex) => (
          <Box key={ex.id} sx={{ p: 1.5, borderRadius: 2, border: '1px solid #eef0f6', fontFamily: 'Georgia, serif', fontSize: 14, lineHeight: 1.7, opacity: ex.isHidden ? 0.5 : 1 }}>
            {ex.text}
            <Typography sx={{ fontSize: 11.5, color: 'text.secondary', fontFamily: 'inherit', mt: 0.5 }}>{fmtDateTime(ex.capturedAt)}{ex.isHidden ? ' · 已隐藏' : ''}</Typography>
          </Box>
        ))}
      </Stack>

      {detail.sources.length > 0 && (
        <>
          <Divider sx={{ my: 2 }} />
          <Typography sx={{ fontWeight: 700, fontSize: 14, mb: 1 }}>来源文章</Typography>
          <Stack spacing={0.75}>
            {detail.sources.slice(0, 5).map((s, i) => (
              <Typography key={i} sx={{ fontSize: 12.5, color: 'text.secondary', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                {s.title || s.siteDomain || '来源'} <Typography component="span" sx={{ fontSize: 11.5, opacity: 0.7 }}>{s.siteDomain}</Typography>
              </Typography>
            ))}
          </Stack>
        </>
      )}
    </Drawer>
  );
}