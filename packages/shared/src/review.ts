import type { Rating, ReviewRules, ReviewState, StubbornRules, WordKind } from './types.js';

export const DEFAULT_REVIEW_RULES: ReviewRules = {
  steps: [1, 2, 4, 7, 15, 30, 60, 120],
  speedFactor: { faster: 0.7, normal: 1.0, slower: 1.3 },
  hardFactor: 0.5,
  againRevert: 'toFirst',
  maxLoopsPerDay: 1,
  mastery: { stepWeight: 12, goodWeight: 8, forgetWeight: 10, masteredAt: 80 },
  masteredMinConsecutiveGood: 3,
  masteredProbeDays: [30, 90, 180],
  masteredProbeMinDays: 7,
  masteredProbesPerDay: 5,
  quotas: { newWords: 15, reviewWords: 80, newSentences: 3, reviewSentences: 10 },
  limits: {
    examplesPerWord: 20, outboxCap: 2000, aiWordsPerRequest: 20, aiDailyRequests: 300,
    aiTimeoutMs: 20000, trashRetentionDays: 30, translationCacheTtlDays: 30,
    translationCacheMaxBytes: 52428800,
  },
};

export const DEFAULT_STUBBORN_RULES: StubbornRules = {
  totalForgetGte: 3,
  consecutiveForgetGte: 2,
  masteryLte: 20,
  masteryReviewCountGte: 3,
  clearConsecutiveGoodGte: 2,
  clearMasteryGte: 60,
  muteDays: 7,
};

export function makeEmptyReviewState(itemId = 0): ReviewState {
  return {
    itemId,
    state: 'new',
    stepIndex: 0,
    dueDay: null,
    masteredAt: null,
    probeIndex: 0,
    lastReviewedAt: null,
    reviewCount: 0,
    goodCount: 0,
    hardCount: 0,
    forgetCount: 0,
    consecutiveGood: 0,
    consecutiveForget: 0,
    mastery: 0,
    stubborn: false,
    stubbornSince: null,
    stubbornClearedAt: null,
    mutedUntilDay: null,
    loopDay: null,
    loopCount: 0,
    loopPendingToday: false,
  };
}

export function parseDay(day: string): Date {
  const [y, m, d] = day.split('-').map((n) => parseInt(n, 10));
  return new Date(Date.UTC(y, (m || 1) - 1, d || 1));
}

export function formatDay(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function addDays(day: string, days: number): string {
  const dt = parseDay(day);
  dt.setUTCDate(dt.getUTCDate() + days);
  return formatDay(dt);
}

export function diffDays(a: string, b: string): number {
  return Math.round((parseDay(a).getTime() - parseDay(b).getTime()) / 86400000);
}

export function clamp(v: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, v));
}

export function effectiveSteps(rules: ReviewRules, speed: 'faster' | 'normal' | 'slower' = 'normal'): number[] {
  const f = rules.speedFactor?.[speed] ?? 1.0;
  return rules.steps.map((s) => Math.max(1, Math.round(s * f)));
}

export function computeMastery(r: ReviewState, rules: ReviewRules): number {
  const m = rules.mastery;
  return clamp(
    Math.round(Math.max(r.stepIndex, 0) * m.stepWeight + r.consecutiveGood * m.goodWeight - r.forgetCount * m.forgetWeight),
    0,
    100,
  );
}

export function isStubborn(r: ReviewState, sr: StubbornRules = DEFAULT_STUBBORN_RULES): boolean {
  return (
    r.forgetCount >= sr.totalForgetGte ||
    r.consecutiveForget >= sr.consecutiveForgetGte ||
    (r.mastery <= sr.masteryLte && r.reviewCount >= sr.masteryReviewCountGte)
  );
}

export function isStubbornCleared(r: ReviewState, sr: StubbornRules = DEFAULT_STUBBORN_RULES): boolean {
  return r.consecutiveGood >= sr.clearConsecutiveGoodGte || r.mastery >= sr.clearMasteryGte;
}

export interface RateOutcome {
  next: ReviewState;
  loopToday: boolean;
  stubbornChanged: boolean;
  countsForAccuracy: boolean;
  skipped: boolean;
}

/**
 * 调度核心纯函数（与 Rust services::review::rate 同算法，由 scheduler-cases.json 对拍）。
 * stepIndex 语义：下一次 good 将使用的间隔下标（0 基）。常规路径“先按当前档排 due 再增档”，
 * mastered 抽查路径“先增档再按新档排 due”，两条路径不得统一。
 */
export function rate(
  input: ReviewState,
  rating: Rating,
  queue: 'review' | 'new' | 'loop' | 'probe',
  today: string,
  now: string,
  rules: ReviewRules = DEFAULT_REVIEW_RULES,
  stubbornRules: StubbornRules = DEFAULT_STUBBORN_RULES,
  speed: 'faster' | 'normal' | 'slower' = 'normal',
): RateOutcome {
  const r: ReviewState = { ...input };
  if (rating === 'skip') {
    return { next: r, loopToday: false, stubbornChanged: false, countsForAccuracy: false, skipped: true };
  }
  // 防御系统时间回拨：now = max(now, last_reviewed_at)
  if (r.lastReviewedAt && now < r.lastReviewedAt) now = r.lastReviewedAt;
  const steps = effectiveSteps(rules, speed);
  const probeDays = rules.masteredProbeDays;
  const wasStubborn = r.stubborn;
  let loopToday = false;

  const applyLoop = () => {
    if (r.loopDay !== today) {
      r.loopDay = today;
      r.loopCount = 0;
    }
    if (r.loopCount < rules.maxLoopsPerDay) {
      r.loopPendingToday = true;
      r.loopCount += 1;
      loopToday = true;
    }
  };

  const afterLoop = () => {
    if (queue === 'loop') r.loopPendingToday = false;
  };

  if (r.state === 'mastered' && queue === 'probe') {
    // ── mastered 抽查路径：先增档，再取间隔 ──
    r.reviewCount += 1;
    r.lastReviewedAt = now;
    if (rating === 'good') {
      r.consecutiveGood += 1;
      r.consecutiveForget = 0;
      r.goodCount += 1;
      r.probeIndex = Math.min(r.probeIndex + 1, probeDays.length - 1);
      r.dueDay = addDays(today, probeDays[r.probeIndex]);
      r.state = 'mastered';
    } else if (rating === 'hard') {
      r.consecutiveGood = 0;
      r.hardCount += 1;
      // D2：按“当前档”的抽查间隔折半（如 probe_index=1 → 90×0.5=45 天），再回退一档
      const cur = Math.min(r.probeIndex, probeDays.length - 1);
      const half = Math.round(probeDays[cur] * rules.hardFactor);
      r.probeIndex = Math.max(0, r.probeIndex - 1);
      r.dueDay = addDays(today, Math.max(rules.masteredProbeMinDays, half));
      r.state = 'mastered';
    } else {
      // again：已掌握不成立 → 降回常规复习
      r.consecutiveForget += 1;
      r.consecutiveGood = 0;
      r.forgetCount += 1;
      r.state = 'review';
      r.masteredAt = null;
      r.probeIndex = 0;
      r.stepIndex = rules.againRevert === 'halved' ? Math.max(0, Math.floor(r.stepIndex / 2) - 1) : 0;
      r.dueDay = addDays(today, steps[Math.min(r.stepIndex, steps.length - 1)]);
      applyLoop();
    }
    r.mastery = computeMastery(r, rules);
    updateStubborn(r, stubbornRules, now);
    if (rating === 'good' || rating === 'hard') {
      // mastery 公式变化不改变 mastered 状态（抽查 good/hard 保持 mastered）
      r.state = 'mastered';
    }
    return { next: r, loopToday, stubbornChanged: wasStubborn !== r.stubborn, countsForAccuracy: true, skipped: false };
  }

  // ── 常规路径（review / new / loop）──
  const idx = clamp(r.stepIndex, 0, steps.length - 1);
  if (rating === 'good') {
    r.consecutiveGood += 1;
    r.consecutiveForget = 0;
    r.goodCount += 1;
    r.dueDay = addDays(today, steps[idx]);
    r.stepIndex = Math.min(r.stepIndex + 1, steps.length - 1);
  } else if (rating === 'hard') {
    r.consecutiveGood = 0;
    r.hardCount += 1;
    r.dueDay = addDays(today, Math.max(1, Math.ceil(steps[idx] * rules.hardFactor)));
  } else {
    r.consecutiveForget += 1;
    r.consecutiveGood = 0;
    r.forgetCount += 1;
    r.stepIndex = rules.againRevert === 'halved' ? Math.max(0, Math.floor(r.stepIndex / 2) - 1) : 0;
    r.dueDay = addDays(today, steps[Math.min(r.stepIndex, steps.length - 1)]);
    r.masteredAt = null;
    r.probeIndex = 0;
    applyLoop();
  }
  r.reviewCount += 1;
  r.lastReviewedAt = now;
  r.mastery = computeMastery(r, rules);

  if (r.mastery >= rules.mastery.masteredAt && r.consecutiveGood >= rules.masteredMinConsecutiveGood) {
    if (r.state !== 'mastered') {
      r.state = 'mastered';
      r.masteredAt = now;
      r.probeIndex = 0;
      r.dueDay = addDays(today, probeDays[0]);
    } else {
      r.state = 'mastered';
    }
  } else if (r.stepIndex >= 3) {
    r.state = 'review';
  } else {
    r.state = 'learning';
  }
  afterLoop();
  updateStubborn(r, stubbornRules, now);
  return { next: r, loopToday, stubbornChanged: wasStubborn !== r.stubborn, countsForAccuracy: true, skipped: false };
}

function updateStubborn(r: ReviewState, sr: StubbornRules, now: string): void {
  const stubbornNow = isStubborn(r, sr);
  const clearedNow = isStubbornCleared(r, sr);
  if (!r.stubborn && stubbornNow) {
    r.stubborn = true;
    r.stubbornSince = now;
    r.stubbornClearedAt = null;
  } else if (r.stubborn && clearedNow) {
    r.stubborn = false;
    r.stubbornClearedAt = now;
  }
}

export interface SchedulerCase {
  id: string;
  desc: string;
  type: 'rate' | 'queue';
  state?: Partial<ReviewState>;
  rating?: Rating;
  queue?: 'review' | 'new' | 'loop' | 'probe';
  today?: string;
  now?: string;
  rules?: Partial<ReviewRules>;
  stubbornRules?: Partial<StubbornRules>;
  speed?: 'faster' | 'normal' | 'slower';
  expect?: Partial<ReviewState> & { loopToday?: boolean; stubbornChanged?: boolean; countsForAccuracy?: boolean; skipped?: boolean };
  /** type=queue: 输入条目摘要，期望（由测试断言） */
  queueInput?: {
    today: string;
    counters: Record<string, number>;
    quotas: { newWords: number; reviewWords: number; newSentences: number; reviewSentences: number };
    probeLimit: number;
    items: Array<{ id: number; kind: 'word' | 'sentence'; state: string; dueDay: string | null; stubborn?: boolean; mastery?: number; stepIndex?: number; createdAt?: string; probeIndex?: number; loopPending?: boolean }>;
  };
  queueExpect?: { ids: number[]; order?: string[] };
}

export interface QueueCandidate {
  id: number;
  kind: 'word' | 'sentence';
  state: string;
  dueDay: string | null;
  stubborn: boolean;
  mastery: number;
  stepIndex: number;
  createdAt: string;
  probeIndex: number;
  loopPending: boolean;
}

/** 队列构建纯函数（与 Rust services::queue 对齐，供 scheduler-cases type=queue 对拍） */
export function buildQueuePure(
  today: string,
  counters: Record<string, number>,
  quotas: { newWords: number; reviewWords: number; newSentences: number; reviewSentences: number },
  probeLimit: number,
  items: QueueCandidate[],
): Array<{ id: number; queue: 'review' | 'new' | 'loop' | 'probe'; kind: WordKind | 'sentence' }> {
  const out: Array<{ id: number; queue: 'review' | 'new' | 'loop' | 'probe'; kind: WordKind | 'sentence' }> = [];
  for (const kind of ['word', 'sentence'] as const) {
    const pool = items.filter((i) => i.kind === kind).slice();
    const reviewQuotaKey = kind === 'word' ? 'review_words' : 'review_sentences';
    const newQuotaKey = kind === 'word' ? 'new_words' : 'new_sentences';
    const probeKey = kind === 'word' ? 'probe_words' : 'probe_sentences';
    const quotaReview = kind === 'word' ? quotas.reviewWords : quotas.reviewSentences;
    const quotaNew = kind === 'word' ? quotas.newWords : quotas.newSentences;

    // 到期复习：stubborn DESC, due_day ASC, mastery ASC, id ASC
    const due = pool
      .filter((i) => (i.state === 'learning' || i.state === 'review') && i.dueDay && i.dueDay <= today)
      .sort((a, b) => Number(b.stubborn) - Number(a.stubborn) || compareStr(a.dueDay!, b.dueDay!) || a.mastery - b.mastery || a.id - b.id);
    const always = due.filter((i) => i.stubborn);
    const normal = due.filter((i) => !i.stubborn);
    const reviewQuota = Math.max(0, quotaReview - (counters[reviewQuotaKey] ?? 0));
    const reviewBatch = [...always, ...normal.slice(0, reviewQuota)];
    reviewBatch.forEach((i) => out.push({ id: i.id, queue: 'review', kind }));

    // 新学：created_at ASC, id ASC
    const newCandidates = pool
      .filter((i) => i.state === 'new')
      .sort((a, b) => compareStr(a.createdAt, b.createdAt) || a.id - b.id);
    const newQuota = Math.max(0, quotaNew - (counters[newQuotaKey] ?? 0));
    newCandidates.slice(0, newQuota).forEach((i) => out.push({ id: i.id, queue: 'new', kind }));

    // 当日循环
    pool
      .filter((i) => i.loopPending)
      .sort((a, b) => a.id - b.id)
      .forEach((i) => out.push({ id: i.id, queue: 'loop', kind }));

    // mastered 抽查：due_day ASC, probe_index ASC, id ASC；独立上限
    const probeDue = pool
      .filter((i) => i.state === 'mastered' && i.dueDay && i.dueDay <= today)
      .sort((a, b) => compareStr(a.dueDay!, b.dueDay!) || a.probeIndex - b.probeIndex || a.id - b.id);
    const probeQuota = Math.max(0, probeLimit - (counters[probeKey] ?? 0));
    probeDue.slice(0, probeQuota).forEach((i) => out.push({ id: i.id, queue: 'probe', kind }));
  }
  return out;
}

function compareStr(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/** 连续学习天数：从今天或昨天起向前连续有学习记录的天数 */
export function computeStreak(activeDays: string[], today: string): number {
  const set = new Set(activeDays);
  let cursor = set.has(today) ? today : addDays(today, -1);
  if (!set.has(cursor)) return 0;
  let n = 0;
  while (set.has(cursor)) {
    n += 1;
    cursor = addDays(cursor, -1);
  }
  return n;
}