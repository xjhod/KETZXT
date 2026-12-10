// ========== 使用报告：家长视角看孩子这段时间的整体使用情况 ==========
// 数据全部来自现有 store，经 checkinRecord 纯函数层派生，不改持久化、不碰判分/云同步。
import { useMemo } from 'react';
import { useProgressStore } from '../store/useProgressStore';
import { useDailyCheckinStore } from '../store/useDailyCheckinStore';
import { buildContext, summarizePeriod } from '../utils/checkinRecord';

const MODULE_LABEL: Record<string, string> = {
  vocabulary: '词汇',
  grammar: '语法',
  reading: '阅读',
  listening: '听力',
  speaking: '口语',
};
const MODULE_COLOR: Record<string, string> = {
  vocabulary: 'bg-blue-500',
  grammar: 'bg-emerald-500',
  reading: 'bg-amber-500',
  listening: 'bg-rose-500',
  speaking: 'bg-fuchsia-500',
};
const MODULE_ORDER = ['vocabulary', 'grammar', 'reading', 'listening', 'speaking'];

/** 家长可读的一句话结论：最强/最弱科目 + 正确率 */
function conclusionText(report: ReturnType<typeof summarizePeriod>): string {
  if (report.total === 0) return '还没有做题记录，完成练习后这里会显示孩子的学习情况。';
  const mods = MODULE_ORDER
    .filter((m) => report.byModule[m] && report.byModule[m].total >= 3)
    .map((m) => ({ name: MODULE_LABEL[m], ...report.byModule[m] }))
    .sort((a, b) => b.accuracy - a.accuracy);
  if (mods.length === 0) return `累计做了 ${report.total} 道题，正确率 ${report.accuracy}%，继续保持。`;
  const best = mods[0];
  const worst = mods[mods.length - 1];
  if (best.name === worst.name) return `${best.name}累计 ${best.total} 题，正确率 ${best.accuracy}%。`;
  return `做的最多的是${best.name}（${best.total}题），${best.name}正确率最高 ${best.accuracy}%；${worst.name}相对薄弱（${worst.accuracy}%），可以多练练。`;
}

function StatCard({ value, label, tone }: { value: string | number; label: string; tone: string }) {
  return (
    <div className={`text-center p-3 rounded-xl ${tone}`}>
      <div className="text-2xl sm:text-3xl font-bold leading-tight">{value}</div>
      <div className="text-[11px] sm:text-xs text-gray-500 dark:text-gray-400 mt-1">{label}</div>
    </div>
  );
}

export default function UsageReport() {
  const answerRecords = useProgressStore((s) => s.answerRecords);
  const checkinDates = useDailyCheckinStore((s) => s.checkinDates);

  const report = useMemo(
    () => summarizePeriod(buildContext(answerRecords, checkinDates)),
    [answerRecords, checkinDates]
  );

  const modules = MODULE_ORDER
    .filter((m) => report.byModule[m] && report.byModule[m].total > 0)
    .map((m) => ({ key: m, name: MODULE_LABEL[m], color: MODULE_COLOR[m], ...report.byModule[m] }));

  const startDate = report.rangeStart.replace(/-/g, '/');

  return (
    <section className="bg-gradient-to-br from-indigo-50 to-white dark:from-indigo-950/40 dark:to-gray-800 rounded-2xl border border-indigo-100 dark:border-indigo-900/50 p-4 sm:p-5 shadow-sm">
      <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
        <h2 className="text-base sm:text-lg font-bold text-gray-800 dark:text-gray-100">👨‍👩‍👧 使用报告</h2>
        <span className="text-[11px] text-gray-400 dark:text-gray-500">
          {report.total > 0 ? `${startDate} 起 · 共 ${report.spanDays} 天` : '暂无数据'}
        </span>
      </div>

      {/* 核心四数：做题 / 学习天数 / 答对 / 答错 */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-3 mb-3">
        <StatCard value={report.total} label="累计做题" tone="bg-white dark:bg-gray-700/60" />
        <StatCard value={report.studiedDays} label="学习天数" tone="bg-white dark:bg-gray-700/60" />
        <StatCard value={report.correct} label="答对" tone="bg-green-50 dark:bg-green-900/20" />
        <StatCard value={report.wrong} label="答错" tone="bg-red-50 dark:bg-red-900/20" />
      </div>

      {/* 正确率 + 日均 + 缺卡 补充行 */}
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400 mb-3">
        <span>总正确率 <b className="text-green-600 dark:text-green-400">{report.accuracy}%</b></span>
        <span>每个学习日平均 <b className="text-gray-700 dark:text-gray-200">{report.avgPerStudiedDay}</b> 题</span>
        <span>期间缺卡 <b className="text-red-500 dark:text-red-400">{report.missedDays}</b> 天</span>
        <span>语法打卡 <b className="text-gray-700 dark:text-gray-200">{checkinDates.length}</b> 天</span>
      </div>

      {/* 分科对错分析 */}
      {modules.length > 0 && (
        <div className="border-t border-indigo-100 dark:border-indigo-900/50 pt-3">
          <div className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">各科做题与对错</div>
          <div className="space-y-2">
            {modules.map((m) => (
              <div key={m.key} className="flex items-center gap-2">
                <span className="w-9 text-xs text-gray-600 dark:text-gray-300 shrink-0">{m.name}</span>
                <div className="flex-1 flex h-4 rounded-full overflow-hidden bg-gray-100 dark:bg-gray-700">
                  <div className={`${m.color}`} style={{ width: `${(m.correct / report.total) * 100}%` }} title={`${m.name} 对 ${m.correct}`} />
                  <div className="bg-gray-300 dark:bg-gray-600" style={{ width: `${(m.wrong / report.total) * 100}%` }} title={`${m.name} 错 ${m.wrong}`} />
                </div>
                <span className="text-[11px] text-gray-500 dark:text-gray-400 whitespace-nowrap w-[74px] text-right">
                  <b className="text-green-600 dark:text-green-400">{m.correct}</b>/<b className="text-red-500 dark:text-red-400">{m.wrong}</b>
                  <span className="text-gray-400 ml-1">{m.accuracy}%</span>
                </span>
              </div>
            ))}
          </div>
          <div className="flex gap-3 mt-2 text-[10px] text-gray-400">
            <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-green-500 mr-1" />对</span>
            <span><i className="inline-block w-2.5 h-2.5 rounded-sm bg-gray-300 mr-1" />错</span>
          </div>
        </div>
      )}

      {/* 家长可读结论 */}
      <p className="mt-3 text-xs leading-relaxed text-gray-600 dark:text-gray-300 bg-indigo-50/70 dark:bg-indigo-900/20 rounded-lg px-3 py-2">
        {conclusionText(report)}
      </p>

      {report.total >= 1000 && (
        <p className="mt-2 text-[10px] text-gray-400">注：设备保留了最近 1000 条做题记录，更早的记录不在统计内。</p>
      )}
    </section>
  );
}
