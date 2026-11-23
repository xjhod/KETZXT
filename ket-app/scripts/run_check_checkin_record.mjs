// 打卡记录纯函数校验（离线内存执行，rolldown 打包）
// 覆盖：日期聚合 / 本地时区 / 跨月日历 / 缺卡识别 / 月度汇总 / 边界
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

const C = await load('src/utils/checkinRecord.ts');

// ---- 1. 日期工具 ----
ok(C.dateKey(new Date(2026, 10, 23)) === '2026-11-23', '本地日期 YYYY-MM-DD');
ok(C.isoToDateKey('2026-11-23T00:30:00+08:00') === '2026-11-23', 'ISO 转本地日期(不偏移UTC)');
ok(C.isoToDateKey('2026-11-22T23:30:00+08:00') === '2026-11-22', 'ISO 深夜不跨到次日');
ok(C.isoToDateKey('bad') === '', '非法 ISO 返回空');
ok(C.addDaysKey('2026-11-30', 1) === '2026-12-01', '加一天跨月');
ok(C.addDaysKey('2026-03-01', -1) === '2026-02-28', '减一天跨月(非闰)');

// ---- 2. 按天聚合对错 ----
const rec = (date, correct, module = 'grammar') => ({ answeredAt: `${date}T10:00:00+08:00`, isCorrect: correct, module });
const records = [
  rec('2026-11-20', true), rec('2026-11-20', true), rec('2026-11-20', false, 'vocabulary'),
  rec('2026-11-21', false), rec('2026-11-23', true, 'reading'),
];
const stats = C.aggregateByDay(records);
ok(stats['2026-11-20'].total === 3, '11-20 共3题');
ok(stats['2026-11-20'].correct === 2 && stats['2026-11-20'].wrong === 1, '11-20 对2错1');
ok(stats['2026-11-20'].byModule.grammar.correct === 2, '11-20 语法对2');
ok(stats['2026-11-20'].byModule.vocabulary.wrong === 1, '11-20 词汇错1');
ok(stats['2026-11-23'].total === 1 && stats['2026-11-23'].byModule.reading.correct === 1, '11-23 阅读对1');

// ---- 3. 上下文 / 范围起点 ----
const today = '2026-11-23';
const checkinDates = ['2026-11-20', '2026-11-21']; // 语法打卡：20、21；22 没打卡；23 只有阅读答题
const ctx = C.buildContext(records, checkinDates, today);
ok(ctx.rangeStart === '2026-11-20', '范围起点=最早记录日');
ok(ctx.rangeEnd === today, '范围终点=今天');
ok(C.isDayCheckedIn(ctx, '2026-11-20'), '20 有答题+打卡=已打卡');
ok(C.isDayCheckedIn(ctx, '2026-11-23'), '23 虽无语法打卡但有答题=已学习');
ok(!C.isDayCheckedIn(ctx, '2026-11-22'), '22 无任何记录=未打卡');

// ---- 4. 缺卡识别 ----
const missing = C.missingCheckinDays(ctx);
ok(missing.length === 1 && missing[0] === '2026-11-22', '仅 22 号缺卡(今天23号不算漏)');

// ---- 5. 月度日历网格 ----
const cells = C.buildMonthCells(2026, 11, ctx);
const nonNull = cells.filter(Boolean);
ok(nonNull.length === 30, '11月 30 天格子');
const expectLead = new Date(2026, 10, 1).getDay();
ok(cells.length === expectLead + 30, '网格长度=前置补白+天数');
const c20 = nonNull.find((c) => c.date === '2026-11-20');
ok(c20 && c20.correct === 2 && c20.wrong === 1, '日历格 20 号对错数正确');
ok(c20 && c20.checkedIn && c20.grammarCheckedIn, '日历格 20 已打卡+语法打卡');
const c22 = nonNull.find((c) => c.date === '2026-11-22');
ok(c22 && !c22.checkedIn, '日历格 22 未打卡');
const c23 = nonNull.find((c) => c.date === '2026-11-23');
ok(c23 && c23.isToday && c23.checkedIn && !c23.grammarCheckedIn, '日历格 23 今天/已学/无语法打卡');
const c24 = nonNull.find((c) => c.date === '2026-11-24');
ok(c24 && c24.isFuture && !c24.inRange, '未来日期标记');

// ---- 6. 月度汇总 ----
const sum = C.summarizeMonth(2026, 11, ctx);
ok(sum.studiedDays === 3, '本月已学习 3 天(20/21/23)');
ok(sum.missedDays === 1, '本月缺卡 1 天(22)');
ok(sum.grammarDays === 2, '语法打卡 2 天');
ok(sum.total === 5 && sum.correct === 3 && sum.wrong === 2, '本月共5题 对3错2');
ok(sum.accuracy === 60, '正确率 60%');

// ---- 7. 边界：空数据 ----
const emptyCtx = C.buildContext([], [], today);
ok(emptyCtx.rangeStart === today, '空数据起点=今天');
ok(C.missingCheckinDays(emptyCtx).length === 0, '空数据无缺卡');
const emptySum = C.summarizeMonth(2026, 11, emptyCtx);
ok(emptySum.total === 0 && emptySum.accuracy === 0, '空月汇总为0');

console.log(`\n=== 结果：${pass} 通过 / ${fail} 失败 ===`);
if (fail > 0) process.exit(1);
