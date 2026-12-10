// 全周期使用汇总校验（家长报告纯函数层，离线内存执行，rolldown 打包）
// 覆盖：空数据 / 单日 / 跨月 / 缺卡排除今天 / 模块合计一致 / 语法打卡并集 / 错词统计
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
const rec = (date, correct, module = 'vocabulary') => ({
  answeredAt: `${date}T10:00:00+08:00`, isCorrect: correct, module,
});
const report = (records, checkins, today) => C.summarizePeriod(C.buildContext(records, checkins, today));

// ---- 1. 空数据 ----
{
  const r = report([], [], '2026-12-10');
  ok(r.total === 0 && r.correct === 0 && r.wrong === 0, '空数据对错全0');
  ok(r.studiedDays === 0 && r.missedDays === 0, '空数据天数全0');
  ok(r.accuracy === 0 && r.avgPerStudiedDay === 0, '空数据正确率/日均0');
  ok(r.spanDays === 1, '空数据跨度至少1天');
  ok(Object.keys(r.byModule).length === 0, '空数据无模块');
}

// ---- 2. 单日多题，对错与模块合计一致 ----
{
  const records = [rec('2026-12-10', true), rec('2026-12-10', true), rec('2026-12-10', false, 'grammar')];
  const r = report(records, [], '2026-12-10');
  ok(r.total === 3 && r.correct === 2 && r.wrong === 1, '单日对错数');
  ok(r.accuracy === 67, '单日正确率四舍五入');
  ok(r.studiedDays === 1 && r.missedDays === 0, '今天不算缺卡');
  ok(r.spanDays === 1, '单日跨度为1');
  ok(r.avgPerStudiedDay === 3, '日均=3');
  const mSum = Object.values(r.byModule).reduce((s, m) => s + m.total, 0);
  ok(mSum === r.total, '模块题数合计=总题数');
  ok(r.byModule.vocabulary.correct === 2 && r.byModule.grammar.wrong === 1, '模块对错拆分');
}

// ---- 3. 跨月 + 缺卡（今天不算缺卡）----
{
  const records = [rec('2026-11-28', true), rec('2026-12-01', false), rec('2026-12-10', true)];
  const r = report(records, [], '2026-12-10');
  ok(r.rangeStart === '2026-11-28' && r.rangeEnd === '2026-12-10', '跨月范围端点');
  ok(r.spanDays === 13, '跨度13天(含首尾)');
  ok(r.studiedDays === 3, '学习天数3');
  // 可检查日 11-28..12-09 共12天，学了 11-28、12-01 两天 → 缺卡10
  ok(r.missedDays === 10, '缺卡10天(排除今天12-10)');
  ok(r.total === 3 && r.accuracy === 67, '跨月对错统计');
}

// ---- 4. 语法打卡并集：只做语法打卡也算学了 ----
{
  const r = report([rec('2026-12-05', true)], ['2026-12-03', '2026-12-04'], '2026-12-05');
  ok(r.studiedDays === 3, '语法打卡日并入学习天数');
  ok(r.missedDays === 0, '范围起点即最早打卡日，之前不算缺卡');
}

// ---- 5. 全部模块拆解合计恒等 ----
{
  const records = [
    rec('2026-12-01', true, 'vocabulary'), rec('2026-12-01', false, 'grammar'),
    rec('2026-12-02', true, 'reading'), rec('2026-12-02', true, 'listening'),
    rec('2026-12-03', false, 'speaking'), rec('2026-12-03', true, 'speaking'),
  ];
  const r = report(records, [], '2026-12-03');
  const mc = Object.values(r.byModule).reduce((s, m) => s + m.correct, 0);
  const mw = Object.values(r.byModule).reduce((s, m) => s + m.wrong, 0);
  ok(mc === r.correct, '模块对数合计=总对数');
  ok(mw === r.wrong, '模块错数合计=总错数');
  ok(Object.keys(r.byModule).length === 5, '五个模块都有拆解');
  ok(r.byModule.speaking.accuracy === 50, '口语正确率50%');
}

// ---- 6. 只有语法打卡、无答题 ----
{
  const r = report([], ['2026-12-01', '2026-12-02'], '2026-12-03');
  ok(r.studiedDays === 2 && r.total === 0, '纯打卡：学习天数2、做题0');
  ok(r.missedDays === 0, '纯打卡：12-03今天不算缺卡');
  ok(r.accuracy === 0, '无答题正确率0');
}

console.log(`\n=== 全周期使用汇总校验: ${pass} PASS / ${fail} FAIL ===`);
if (fail > 0) process.exit(1);
