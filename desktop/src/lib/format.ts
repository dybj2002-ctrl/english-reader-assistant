export function fmtBytes(n: number): string {
  if (!Number.isFinite(n) || n <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let i = 0;
  let v = n;
  while (v >= 1024 && i < units.length - 1) { v /= 1024; i++; }
  return `${v.toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function fmtDateTime(iso?: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const p = (x: number) => String(x).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}`;
}

export function relativeDay(day?: string | null): string {
  if (!day) return '—';
  const today = new Date();
  const p = (x: number) => String(x).padStart(2, '0');
  const t = `${today.getFullYear()}-${p(today.getMonth() + 1)}-${p(today.getDate())}`;
  if (day === t) return '今天';
  const d = new Date(`${day}T00:00:00`);
  if (Number.isNaN(d.getTime())) return day;
  const start = new Date(`${t}T00:00:00`);
  const diff = Math.round((d.getTime() - start.getTime()) / 86400000);
  if (diff === -1) return '昨天';
  if (diff === 1) return '明天';
  if (diff > 1) return `${diff} 天后`;
  if (diff < -1) return `逾期 ${-diff} 天`;
  return day;
}

export const STATE_LABEL: Record<string, string> = {
  new: '新词',
  learning: '学习中',
  review: '复习中',
  mastered: '已掌握',
  suspended: '已暂停',
};

export const QUEUE_LABEL: Record<string, string> = {
  review: '复习',
  new: '新学',
  loop: '当日回头',
  probe: '抽查',
};

export const RATING_LABEL: Record<string, string> = {
  again: '忘了',
  hard: '模糊',
  good: '记得',
  skip: '跳过',
};