// ========== 趋势纯函数层：分科正确率趋势 + 最近 N 天日序列 ==========
// 只从现有答题记录派生，不改判分、不新增持久化字段、不碰云同步。
//
// 背景：原 StatisticsPage 用「倒序记录建 Map → slice(-14).reverse()」取日期，
// 实际拿到的是记录里**最早**的 14 天，不是最近 14 天。这里改用固定日期窗口，
// 不依赖记录数组顺序（云同步合并后的顺序也不保证），从根上修掉。
//
// 分科趋势按自然周（周一为起点）聚合；空周 accuracy=null（不是 0%），
// 避免把「没练」误显示成「全错」。

import { addDaysKey, dateKey, isoToDateKey, type AnswerLike } from './checkinRecord';

/** 参与趋势显示的科目标签顺序（与统计页 MODULE_NAMES 对齐） */
export const TREND_MODULES = ['vocabulary', 'grammar', 'reading', 'listening', 'speaking'] as const;
export type TrendModule = (typeof TREND_MODULES)[number];

/** 判定升降的最小单侧题数：少于这个数认为样本不足 */
export const MIN_TREND_ATTEMPTS = 5;
/** 判定升降的最小变化幅度（百分点）：小于这个数视为持平 */
export const TREND_DELTA_THRESHOLD = 5;
/** 汇总比较的半段长度：近 4 周 vs 前 4 周 */
export const TREND_HALF_WEEKS = 4;

export interface TrendPoint {
  key: string;              // 自然周起点 YYYY-MM-DD
  label: string;            // MM/DD
  accuracy: number | null;  // 0-100 整数；null = 本周该科无答题
  correct: number;
  total: number;
}

export type TrendDirection = 'up' | 'down' | 'flat' | 'insufficient';

export interface TrendSummary {
  direction: TrendDirection;
  recentAccuracy: number | null;
  earlierAccuracy: number | null;
  delta: number;            // 近半段 - 前半段（百分点）；样本不足为 0
  recentTotal: number;
  earlierTotal: number;
}

export interface ModuleTrend {
  module: string;
  points: TrendPoint[];     // 与 weeks 一一对应，旧 → 新
  summary: TrendSummary;
}

export interface WeeklyTrendResult {
  weeks: string[];          // 自然周起点，旧 → 新
  labels: string[];         // 图表 X 轴文案，旧 → 新
  modules: ModuleTrend[];
  minAttempts: number;
  deltaThreshold: number;
}

export interface DailyPoint {
  date: string;             // YYYY-MM-DD
  label: string;            // MM/DD
  accuracy: number | null;  // null = 当天无答题
  correct: number;
  total: number;
}

export interface DailyModulePoint {
  date: string;
  label: string;
  [module: string]: string | number;
}

function shortLabel(key: string): string {
  return `${key.slice(5, 7)}/${key.slice(8, 10)}`;
}

/** 某一天所在自然周的周一 */
export function weekStartKey(key: string): string {
  const d = new Date(Number(key.slice(0, 4)), Number(key.slice(5, 7)) - 1, Number(key.slice(8, 10)));
  const offset = (d.getDay() + 6) % 7; // 周一=0
  d.setDate(d.getDate() - offset);
  return dateKey(d);
}

/** 生成截止 today 的最近 days 个自然日（旧 → 新） */
export function recentDayKeys(today: string, days: number): string[] {
  const n = Math.max(1, Math.floor(days));
  const keys: string[] = [];
  for (let i = n - 1; i >= 0; i--) keys.push(addDaysKey(today, -i));
  return keys;
}

function summaryFromPoints(points: TrendPoint[], half: number): TrendSummary {
  const all = points.slice(-half * 2);
  const recent = all.slice(-half);
  const earlier = all.slice(0, half);
  const recentTotal = recent.reduce((s, p) => s + p.total, 0);
  const earlierTotal = earlier.reduce((s, p) => s + p.total, 0);
  const recentCorrect = recent.reduce((s, p) => s + p.correct, 0);
  const earlierCorrect = earlier.reduce((s, p) => s + p.correct, 0);

  const base: TrendSummary = {
    direction: 'insufficient',
    recentAccuracy: recentTotal > 0 ? Math.round((recentCorrect / recentTotal) * 100) : null,
    earlierAccuracy: earlierTotal > 0 ? Math.round((earlierCorrect / earlierTotal) * 100) : null,
    delta: 0,
    recentTotal,
    earlierTotal,
  };
  if (
    recentTotal < MIN_TREND_ATTEMPTS ||
    earlierTotal < MIN_TREND_ATTEMPTS ||
    base.recentAccuracy === null ||
    base.earlierAccuracy === null
  ) {
    return base;
  }

  const delta = Math.round(base.recentAccuracy - base.earlierAccuracy);
  base.delta = delta;
  base.direction =
    delta >= TREND_DELTA_THRESHOLD ? 'up' : delta <= -TREND_DELTA_THRESHOLD ? 'down' : 'flat';
  return base;
}

/** 最近 weeks 个自然周的分科正确率趋势（不受答题记录数组顺序影响） */
export function buildWeeklyModuleTrend(
  records: AnswerLike[],
  options: { today?: string; weeks?: number; modules?: readonly string[] } = {}
): WeeklyTrendResult {
  const today = options.today ?? dateKey(new Date());
  const weeks = Math.max(2, Math.floor(options.weeks ?? 8));
  const modules = options.modules ?? TREND_MODULES;
  const currentWeek = weekStartKey(today);
  const weekKeys: string[] = [];
  for (let i = weeks - 1; i >= 0; i--) weekKeys.push(addDaysKey(currentWeek, -7 * i));
  const allowedWeeks = new Set(weekKeys);
  const allowedModules = new Set<string>(modules);

  // module -> weekKey -> {correct,total}
  const buckets = new Map<string, Map<string, { correct: number; total: number }>>();
  for (const mod of modules) buckets.set(mod, new Map());

  for (const r of records) {
    if (!r.module || !allowedModules.has(r.module)) continue;
    const day = isoToDateKey(r.answeredAt);
    if (!day || day > today) continue; // 未来时间戳不进统计
    const wk = weekStartKey(day);
    if (!allowedWeeks.has(wk)) continue;
    const map = buckets.get(r.module)!;
    let cell = map.get(wk);
    if (!cell) {
      cell = { correct: 0, total: 0 };
      map.set(wk, cell);
    }
    cell.total += 1;
    if (r.isCorrect) cell.correct += 1;
  }

  const moduleTrends: ModuleTrend[] = modules.map((mod) => {
    const map = buckets.get(mod)!;
    const points: TrendPoint[] = weekKeys.map((wk) => {
      const cell = map.get(wk);
      const total = cell?.total ?? 0;
      const correct = cell?.correct ?? 0;
      return {
        key: wk,
        label: shortLabel(wk),
        accuracy: total > 0 ? Math.round((correct / total) * 100) : null,
        correct,
        total,
      };
    });
    return { module: mod, points, summary: summaryFromPoints(points, TREND_HALF_WEEKS) };
  });

  return {
    weeks: weekKeys,
    labels: weekKeys.map(shortLabel),
    modules: moduleTrends,
    minAttempts: MIN_TREND_ATTEMPTS,
    deltaThreshold: TREND_DELTA_THRESHOLD,
  };
}

/** 最近 days 天的整体正确率（旧 → 新，空日为 null） */
export function buildRecentDailySeries(
  records: AnswerLike[],
  days = 14,
  today: string = dateKey(new Date())
): DailyPoint[] {
  const keys = recentDayKeys(today, days);
  const allowed = new Set(keys);
  const cells = new Map<string, { correct: number; total: number }>();
  for (const r of records) {
    const day = isoToDateKey(r.answeredAt);
    if (!day || !allowed.has(day)) continue;
    let cell = cells.get(day);
    if (!cell) {
      cell = { correct: 0, total: 0 };
      cells.set(day, cell);
    }
    cell.total += 1;
    if (r.isCorrect) cell.correct += 1;
  }
  return keys.map((day) => {
    const cell = cells.get(day);
    const total = cell?.total ?? 0;
    const correct = cell?.correct ?? 0;
    return {
      date: day,
      label: shortLabel(day),
      accuracy: total > 0 ? Math.round((correct / total) * 100) : null,
      correct,
      total,
    };
  });
}

/** 最近 days 天各科做题数（旧 → 新，空日为 0） */
export function buildRecentDailyModuleCounts(
  records: AnswerLike[],
  modules: readonly string[] = TREND_MODULES,
  days = 14,
  today: string = dateKey(new Date())
): DailyModulePoint[] {
  const keys = recentDayKeys(today, days);
  const allowedDays = new Set(keys);
  const allowedModules = new Set<string>(modules);
  const cells = new Map<string, Record<string, number>>();
  for (const r of records) {
    if (!r.module || !allowedModules.has(r.module)) continue;
    const day = isoToDateKey(r.answeredAt);
    if (!day || !allowedDays.has(day)) continue;
    let row = cells.get(day);
    if (!row) {
      row = {};
      cells.set(day, row);
    }
    row[r.module] = (row[r.module] ?? 0) + 1;
  }
  return keys.map((day) => {
    const row = cells.get(day) ?? {};
    const point: DailyModulePoint = { date: day, label: shortLabel(day) };
    for (const mod of modules) point[mod] = row[mod] ?? 0;
    return point;
  });
}
