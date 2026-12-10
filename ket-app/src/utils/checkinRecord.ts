// ========== 打卡记录（查验哪天没打卡 + 每天对错数量汇总）纯函数层 ==========
//
// 数据源全部来自现有 store，不新增持久化字段、不动判分、不改云同步：
//   - 答题对错：useProgressStore.answerRecords（含 answeredAt ISO 时间戳 / isCorrect / module）
//   - 语法打卡：useDailyCheckinStore.checkinDates（项目里“每日打卡”的权威定义）
//
// “已打卡/已学习”的口径：当天有任意答题记录，或完成了语法每日打卡。
//   只用 checkinDates 会把“只做了词汇没做语法打卡”的日子误报成没打卡，
//   所以两者取并集，日历准确反映“哪天完全没学”。
//   同时保留 grammarCheckedIn 单独标记，方便区分是否完成语法主线。
//
// 统计范围 [rangeStart, today]：起点取首次答题/首次打卡中较早者。
//   不能从有记录之前就算“未打卡”，否则整屏飘红没有意义。

export interface AnswerLike {
  answeredAt: string;   // ISO 时间戳
  isCorrect: boolean;
  module?: string;
}

export interface DailyStats {
  date: string;          // YYYY-MM-DD（本地时区）
  correct: number;
  wrong: number;
  total: number;
  byModule: Record<string, { correct: number; wrong: number }>;
}

export interface DayCell extends DailyStats {
  checkedIn: boolean;        // 有答题 或 语法打卡
  grammarCheckedIn: boolean; // 当天完成语法每日打卡
  isToday: boolean;
  isFuture: boolean;
  inRange: boolean;          // 在统计范围内
}

export interface MonthSummary {
  studiedDays: number;   // 已打卡（学习）天数
  missedDays: number;    // 范围内未打卡天数
  grammarDays: number;   // 语法打卡天数
  total: number;
  correct: number;
  wrong: number;
  accuracy: number;      // 0-100 整数
}

/** 全周期使用汇总（家长视角：一段时间用了多久、做了多少、对错如何） */
export interface PeriodReport {
  rangeStart: string;       // 首次学习日
  rangeEnd: string;         // 今天
  spanDays: number;         // 从首次到今天的自然天数（含首尾）
  studiedDays: number;      // 有学习行为的天数
  missedDays: number;       // 期间完全没学的天数（不含今天）
  total: number;            // 做题总数
  correct: number;          // 答对总数
  wrong: number;            // 答错总数
  accuracy: number;         // 0-100 整数
  avgPerStudiedDay: number; // 每个学习日平均做题数（保留 1 位小数）
  byModule: Record<string, { total: number; correct: number; wrong: number; accuracy: number }>;
}

export interface CheckinContext {
  statsByDay: Record<string, DailyStats>;
  checkinSet: Set<string>;
  today: string;
  rangeStart: string;
  rangeEnd: string;
}

/** Date -> 本地 YYYY-MM-DD（不用 toISOString，避免 UTC 偏差） */
export function dateKey(d: Date): string {
  const y = d.getFullYear();
  const m = `${d.getMonth() + 1}`.padStart(2, '0');
  const day = `${d.getDate()}`.padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** ISO 时间戳 -> 本地 YYYY-MM-DD */
export function isoToDateKey(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return dateKey(d);
}

/** 字符串日期 YYYY-MM-DD -> 本地 Date（零点） */
export function parseDateKey(key: string): Date {
  const [y, m, d] = key.split('-').map(Number);
  return new Date(y, (m ?? 1) - 1, d ?? 1);
}

/** 加天数，返回 YYYY-MM-DD */
export function addDaysKey(key: string, days: number): string {
  const d = parseDateKey(key);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

function emptyStats(date: string): DailyStats {
  return { date, correct: 0, wrong: 0, total: 0, byModule: {} };
}

/** 把答题记录按本地日期聚合出每天的对错数 */
export function aggregateByDay(records: AnswerLike[]): Record<string, DailyStats> {
  const map: Record<string, DailyStats> = {};
  for (const r of records) {
    const key = isoToDateKey(r.answeredAt);
    if (!key) continue;
    const day = map[key] ?? (map[key] = emptyStats(key));
    day.total += 1;
    if (r.isCorrect) day.correct += 1;
    else day.wrong += 1;
    if (r.module) {
      const m = day.byModule[r.module] ?? (day.byModule[r.module] = { correct: 0, wrong: 0 });
      if (r.isCorrect) m.correct += 1;
      else m.wrong += 1;
    }
  }
  return map;
}

/** 计算统计范围起点：首次答题日与首次打卡日中较早者；都没有则是 today */
export function computeRangeStart(
  statsByDay: Record<string, DailyStats>,
  checkinDates: string[],
  today: string
): string {
  const candidates = [...Object.keys(statsByDay), ...checkinDates].filter(Boolean).sort();
  return candidates.length ? candidates[0] : today;
}

/** 构建上下文（一次算好，供日历/汇总/缺卡复用） */
export function buildContext(
  records: AnswerLike[],
  checkinDates: string[],
  today: string = dateKey(new Date())
): CheckinContext {
  const statsByDay = aggregateByDay(records);
  return {
    statsByDay,
    checkinSet: new Set(checkinDates),
    today,
    rangeStart: computeRangeStart(statsByDay, checkinDates, today),
    rangeEnd: today,
  };
}

/** 某天是否已打卡/学习 */
export function isDayCheckedIn(ctx: CheckinContext, key: string): boolean {
  const hasAnswer = (ctx.statsByDay[key]?.total ?? 0) > 0;
  return hasAnswer || ctx.checkinSet.has(key);
}

/** 构建某个月的日历网格（周日开头；前后补白为 null） */
export function buildMonthCells(year: number, month: number, ctx: CheckinContext): (DayCell | null)[] {
  const first = new Date(year, month - 1, 1);
  const daysInMonth = new Date(year, month, 0).getDate();
  const lead = first.getDay(); // 0=周日
  const cells: (DayCell | null)[] = [];

  for (let i = 0; i < lead; i++) cells.push(null);

  for (let d = 1; d <= daysInMonth; d++) {
    const key = dateKey(new Date(year, month - 1, d));
    const stats = ctx.statsByDay[key] ?? emptyStats(key);
    const inRange = key >= ctx.rangeStart && key <= ctx.rangeEnd;
    cells.push({
      ...stats,
      checkedIn: isDayCheckedIn(ctx, key),
      grammarCheckedIn: ctx.checkinSet.has(key),
      isToday: key === ctx.today,
      isFuture: key > ctx.rangeEnd,
      inRange,
    });
  }
  return cells;
}

/**
 * 统计范围内未打卡（既无答题也无语法打卡）的日期列表。
 * 不包含“今天”：今天还没结束，没打卡是正常的，不能算漏卡。
 */
export function missingCheckinDays(ctx: CheckinContext): string[] {
  const missing: string[] = [];
  const lastCheckable = addDaysKey(ctx.rangeEnd, -1); // 截止到昨天
  let cur = ctx.rangeStart;
  // 防御：范围异常大时最多扫 5000 天，避免死循环
  for (let i = 0; i < 5000 && cur <= lastCheckable; i++) {
    if (!isDayCheckedIn(ctx, cur)) missing.push(cur);
    cur = addDaysKey(cur, 1);
  }
  return missing;
}

/** 某月汇总（只统计范围内的日期） */
export function summarizeMonth(year: number, month: number, ctx: CheckinContext): MonthSummary {
  const cells = buildMonthCells(year, month, ctx).filter((c): c is DayCell => c !== null && c.inRange);
  let studiedDays = 0, grammarDays = 0, total = 0, correct = 0, wrong = 0;
  for (const c of cells) {
    if (c.checkedIn) studiedDays += 1;
    if (c.grammarCheckedIn) grammarDays += 1;
    total += c.total;
    correct += c.correct;
    wrong += c.wrong;
  }
  return {
    studiedDays,
    missedDays: cells.filter((c) => !c.checkedIn).length,
    grammarDays,
    total,
    correct,
    wrong,
    accuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
  };
}

/**
 * 全周期使用汇总：从首次学习日到今天。
 * 学习天数按“当天有答题 或 语法打卡”计；缺卡不含今天（当天未结束）。
 * 分科对错从 statsByDay.byModule 汇总，合计恒等于 total/correct/wrong。
 */
export function summarizePeriod(ctx: CheckinContext): PeriodReport {
  let total = 0, correct = 0, wrong = 0;
  const byModule: PeriodReport['byModule'] = {};
  const days = Object.values(ctx.statsByDay);
  for (const day of days) {
    total += day.total;
    correct += day.correct;
    wrong += day.wrong;
    for (const [mod, stat] of Object.entries(day.byModule)) {
      const m = byModule[mod] ?? (byModule[mod] = { total: 0, correct: 0, wrong: 0, accuracy: 0 });
      m.total += stat.correct + stat.wrong;
      m.correct += stat.correct;
      m.wrong += stat.wrong;
    }
  }
  for (const m of Object.values(byModule)) {
    m.accuracy = m.total > 0 ? Math.round((m.correct / m.total) * 100) : 0;
  }

  // 学习天数 = 有答题的日子 ∪ 语法打卡日（都必须在统计范围内）
  const studied = new Set<string>([
    ...Object.entries(ctx.statsByDay).filter(([, s]) => s.total > 0).map(([k]) => k),
    ...ctx.checkinSet,
  ].filter((k) => k >= ctx.rangeStart && k <= ctx.rangeEnd));

  // 缺卡天数 = 区间内未学习的天数，排除今天和今天之后
  const lastCheckable = addDaysKey(ctx.rangeEnd, -1);
  let missed = 0;
  let cur = ctx.rangeStart;
  for (let i = 0; i < 5000 && cur <= lastCheckable; i++) {
    if (!studied.has(cur)) missed += 1;
    cur = addDaysKey(cur, 1);
  }

  const spanDays = Math.max(1, Math.round((parseDateKey(ctx.rangeEnd).getTime() - parseDateKey(ctx.rangeStart).getTime()) / 86400000) + 1);

  return {
    rangeStart: ctx.rangeStart,
    rangeEnd: ctx.rangeEnd,
    spanDays,
    studiedDays: studied.size,
    missedDays: missed,
    total,
    correct,
    wrong,
    accuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
    avgPerStudiedDay: studied.size > 0 ? Math.round((total / studied.size) * 10) / 10 : 0,
    byModule,
  };
}
