// 分科正确率趋势 + 最近N天日序列校验（rolldown 打包后在内存执行，不依赖 tsx）
// 覆盖：空数据 / 自然周归属 / 升降判定 / 样本不足 / 分科独立 / 旧记录排除 /
//       最近14天取窗口（修原页面取最早14天的 bug）/ 输入顺序无关
import { rolldown } from 'rolldown';

let pass = 0, fail = 0;
function ok(cond, label) {
  if (cond) pass++;
  else { fail++; console.log('  FAIL:', label); }
}
async function load(entry) {
  const b = await rolldown({ input: entry });
  const { output } = await b.generate({ format: 'esm' });
  return import('data:text/javascript;base64,' + Buffer.from(output[0].code).toString('base64'));
}

const T = await load('src/utils/trendUtils.ts');
const TODAY = '2026-12-10'; // 周四；本周一是 12-07
const rec = (date, correct, module = 'vocabulary') => ({
  answeredAt: `${date}T10:00:00+08:00`, isCorrect: correct, module,
});
/** 在某自然周内造 total 条记录，其中 correct 条答对 */
function weekly(list, weekKey, total, correct, module, dayOffset = 0) {
  const day = new Date(`${weekKey}T00:00:00+08:00`);
  day.setDate(day.getDate() + dayOffset);
  const key = `${day.getFullYear()}-${`${day.getMonth() + 1}`.padStart(2, '0')}-${`${day.getDate()}`.padStart(2, '0')}`;
  for (let i = 0; i < total; i++) list.push(rec(key, i < correct, module));
}

// ---- 1. 空数据 ----
{
  const r = T.buildWeeklyModuleTrend([], { today: TODAY });
  ok(r.weeks.length === 8, '默认8周');
  ok(r.weeks[0] === '2026-10-19' && r.weeks[7] === '2026-12-07', '周窗口按周一且截止本周');
  ok(r.modules.length === 5, '五科都有序列');
  ok(r.modules.every((m) => m.points.every((p) => p.accuracy === null && p.total === 0)), '空周 accuracy=null 不是0%');
  ok(r.modules.every((m) => m.summary.direction === 'insufficient'), '空数据判定样本不足');
}

// ---- 2. 自然周归属（周日归到上一周一）----
{
  ok(T.weekStartKey('2026-12-13') === '2026-12-07', '周日归属本周一');
  ok(T.weekStartKey('2026-12-07') === '2026-12-07', '周一不变');
  ok(T.weekStartKey('2026-10-19') === '2026-10-19', '跨月周起点正确');
}

// ---- 3. 上升 / 下降 / 持平 / 样本不足，分科独立 ----
{
  const records = [];
  const configs = [
    { mod: 'vocabulary', earlyTotal: 10, earlyCorrect: 2, recentTotal: 10, recentCorrect: 8 },  // 20% -> 80% 上升
    { mod: 'grammar', earlyTotal: 10, earlyCorrect: 6, recentTotal: 10, recentCorrect: 6 },      // 60% -> 60% 持平
    { mod: 'reading', earlyTotal: 10, earlyCorrect: 8, recentTotal: 10, recentCorrect: 2 },      // 80% -> 20% 下降
    { mod: 'listening', earlyTotal: 10, earlyCorrect: 6, recentTotal: 1, recentCorrect: 1 },    // 近期共4题，样本不足
    { mod: 'speaking', earlyTotal: 50, earlyCorrect: 25, recentTotal: 50, recentCorrect: 27 },  // 50% -> 54%，差4点持平
  ];
  for (const c of configs) {
    for (const wk of ['2026-10-19', '2026-10-26', '2026-11-02', '2026-11-09']) weekly(records, wk, c.earlyTotal, c.earlyCorrect, c.mod);
    for (const wk of ['2026-11-16', '2026-11-23', '2026-11-30', '2026-12-07']) weekly(records, wk, c.recentTotal, c.recentCorrect, c.mod);
  }
  const r = T.buildWeeklyModuleTrend(records, { today: TODAY });
  const get = (mod) => r.modules.find((m) => m.module === mod);
  const v = get('vocabulary');
  ok(v.points[0].total === 10 && v.points[0].accuracy === 20, '第一周词汇20%');
  ok(v.points[7].total === 10 && v.points[7].accuracy === 80, '本周词汇80%');
  ok(v.summary.direction === 'up' && v.summary.delta === 60, '词汇判定上升60个百分点');
  ok(v.summary.recentTotal === 40 && v.summary.earlierTotal === 40, '近4周/前4周各40题');
  ok(get('grammar').summary.direction === 'flat' && get('grammar').summary.delta === 0, '语法持平');
  ok(get('reading').summary.direction === 'down' && get('reading').summary.delta === -60, '阅读下降');
  ok(get('listening').summary.direction === 'insufficient' && get('listening').summary.recentTotal === 4, '听力近期样本不足');
  ok(get('speaking').summary.direction === 'flat' && get('speaking').summary.delta === 4, '口语差4个百分点算持平');
  ok(v.points.length === 8 && v.points.every((p, i) => p.key === r.weeks[i]), '点与横轴一一对应');
}

// ---- 4. 窗口外记录排除 / 输入顺序无关 ----
{
  const inWindow = [rec('2026-12-10', true), rec('2026-12-09', false)];
  const outside = [rec('2026-10-01', true), rec('2026-12-11', true)]; // 更早 + 未来
  const a = T.buildWeeklyModuleTrend([...inWindow, ...outside], { today: TODAY });
  const b = T.buildWeeklyModuleTrend([...outside, ...inWindow].reverse(), { today: TODAY });
  ok(JSON.stringify(a) === JSON.stringify(b), '记录顺序不影响趋势结果');
  ok(a.modules[0].points[7].total === 2, '未来/过早记录不进窗口');
}

// ---- 5. 最近14天日序列：修掉「取最早14天」----
{
  const records = [
    rec('2026-11-25', true),  // 窗口外（15天前）
    rec('2026-11-27', true),  // 窗口内第一天
    rec('2026-12-09', false),
    rec('2026-12-10', true),
    rec('2026-12-10', true),
  ];
  const daily = T.buildRecentDailySeries(records, 14, TODAY);
  ok(daily.length === 14, '最近14天长度14');
  ok(daily[0].date === '2026-11-27' && daily[13].date === '2026-12-10', '取的是最近14天而不是最早14天');
  ok(daily[0].accuracy === 100 && daily[1].accuracy === null, '空日 accuracy=null');
  ok(daily[13].accuracy === 100 && daily[13].total === 2, '今天两条全对');
  ok(!daily.some((d) => d.date === '2026-11-25'), '窗口外旧记录被排除');
  const reversed = T.buildRecentDailySeries([...records].reverse(), 14, TODAY);
  ok(JSON.stringify(daily) === JSON.stringify(reversed), '日序列与输入顺序无关');
}

// ---- 6. 每日分科做题数 ----
{
  const records = [rec('2026-12-10', true, 'vocabulary'), rec('2026-12-10', false, 'vocabulary'), rec('2026-12-10', false, 'grammar')];
  const rows = T.buildRecentDailyModuleCounts(records, ['vocabulary', 'grammar'], 14, TODAY);
  const today = rows[13];
  ok(rows.length === 14 && today.date === '2026-12-10', '分科日序列窗口正确');
  ok(today.vocabulary === 2 && today.grammar === 1, '分科当天题数正确');
  ok(rows[0].vocabulary === 0 && rows[0].grammar === 0, '空日填0');
}

console.log(`\n=== 分科趋势校验: ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);
