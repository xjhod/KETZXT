// ========== 打卡记录：日历查验哪天没打卡 + 每天对错数量汇总 ==========
// 数据全部来自现有 store，通过 checkinRecord 纯函数层派生，不改任何持久化结构。
import { useMemo, useState } from 'react';
import { useProgressStore } from '../store/useProgressStore';
import { useDailyCheckinStore } from '../store/useDailyCheckinStore';
import {
  buildContext,
  buildMonthCells,
  summarizeMonth,
  missingCheckinDays,
  type DayCell,
} from '../utils/checkinRecord';

const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function shortDate(key: string): string {
  const [, m, d] = key.split('-');
  return `${Number(m)}/${Number(d)}`;
}

function DayBox({ cell }: { cell: DayCell | null }) {
  if (!cell) return <div className="h-11 sm:h-12" />;

  // 有答题：底部显示 对/错（错为0时只显示对数）
  const hasAnswer = cell.total > 0;
  const bg = cell.isFuture || !cell.inRange
    ? 'bg-transparent text-gray-300 dark:text-gray-600'
    : cell.checkedIn
      ? 'bg-green-50 dark:bg-green-900/25 border-green-300 dark:border-green-700'
      : 'bg-red-50/60 dark:bg-red-900/20 border-red-200 dark:border-red-800';

  return (
    <div
      title={
        cell.inRange
          ? `${cell.date} ${cell.checkedIn ? '已打卡' : '未打卡'}${cell.grammarCheckedIn ? ' · 语法打卡' : ''}${
              hasAnswer ? ` · 对${cell.correct} 错${cell.wrong}` : ''
            }`
          : cell.date
      }
      className={`relative h-11 sm:h-12 rounded-md border flex flex-col items-center justify-center leading-none ${bg} ${
        cell.isToday ? 'ring-2 ring-blue-500 ring-offset-1 dark:ring-offset-gray-800' : ''
      }`}
    >
      <span className={`text-[11px] sm:text-xs ${cell.isToday ? 'font-bold text-blue-600 dark:text-blue-400' : ''}`}>
        {Number(cell.date.slice(-2))}
      </span>
      {hasAnswer && (
        <span className="mt-0.5 text-[9px] sm:text-[10px] whitespace-nowrap">
          <span className="text-green-600 dark:text-green-400">{cell.correct}</span>
          <span className="text-gray-400">/</span>
          <span className="text-red-500 dark:text-red-400">{cell.wrong}</span>
        </span>
      )}
      {cell.grammarCheckedIn && !hasAnswer && (
        <span className="mt-0.5 text-[10px] text-green-600">✓</span>
      )}
    </div>
  );
}

export default function CheckinRecord() {
  const answerRecords = useProgressStore((s) => s.answerRecords);
  const checkinDates = useDailyCheckinStore((s) => s.checkinDates);

  const now = new Date();
  const [year, setYear] = useState(now.getFullYear());
  const [month, setMonth] = useState(now.getMonth() + 1);
  const [showMissing, setShowMissing] = useState(false);

  const ctx = useMemo(() => buildContext(answerRecords, checkinDates), [answerRecords, checkinDates]);
  const cells = useMemo(() => buildMonthCells(year, month, ctx), [year, month, ctx]);
  const summary = useMemo(() => summarizeMonth(year, month, ctx), [year, month, ctx]);
  const missing = useMemo(() => missingCheckinDays(ctx), [ctx]);
  const monthMissing = missing.filter((d) => Number(d.slice(0, 4)) === year && Number(d.slice(5, 7)) === month);

  const shiftMonth = (delta: number) => {
    const d = new Date(year, month - 1 + delta, 1);
    setYear(d.getFullYear());
    setMonth(d.getMonth() + 1);
  };

  const isCurrentMonth = year === now.getFullYear() && month === now.getMonth() + 1;

  return (
    <section className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-100 dark:border-gray-700 p-4 sm:p-5 shadow-sm">
      <div className="flex items-center justify-between mb-3 gap-2 flex-wrap">
        <h2 className="text-base font-bold text-gray-800 dark:text-gray-100">📅 打卡记录</h2>
        <div className="flex items-center gap-1">
          <button
            onClick={() => shiftMonth(-1)}
            className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600"
            aria-label="上个月"
          >
            ‹
          </button>
          <span className="min-w-[86px] text-center text-sm font-medium text-gray-700 dark:text-gray-200">
            {year}年{month}月
          </span>
          <button
            onClick={() => shiftMonth(1)}
            disabled={isCurrentMonth}
            className="w-8 h-8 rounded-lg bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600 disabled:opacity-40"
            aria-label="下个月"
          >
            ›
          </button>
        </div>
      </div>

      {/* 月度汇总 */}
      <div className="grid grid-cols-4 gap-2 mb-3">
        <div className="text-center p-2 rounded-lg bg-green-50 dark:bg-green-900/20">
          <div className="text-lg font-bold text-green-600 dark:text-green-400">{summary.studiedDays}</div>
          <div className="text-[10px] text-gray-500 dark:text-gray-400">打卡天</div>
        </div>
        <div className="text-center p-2 rounded-lg bg-red-50 dark:bg-red-900/20">
          <div className="text-lg font-bold text-red-500 dark:text-red-400">{summary.missedDays}</div>
          <div className="text-[10px] text-gray-500 dark:text-gray-400">缺卡天</div>
        </div>
        <div className="text-center p-2 rounded-lg bg-blue-50 dark:bg-blue-900/20">
          <div className="text-lg font-bold text-blue-600 dark:text-blue-400">{summary.total}</div>
          <div className="text-[10px] text-gray-500 dark:text-gray-400">答题数</div>
        </div>
        <div className="text-center p-2 rounded-lg bg-amber-50 dark:bg-amber-900/20">
          <div className="text-lg font-bold text-amber-600 dark:text-amber-400">{summary.accuracy}%</div>
          <div className="text-[10px] text-gray-500 dark:text-gray-400">正确率</div>
        </div>
      </div>

      {/* 星期表头 */}
      <div className="grid grid-cols-7 gap-1 mb-1">
        {WEEKDAYS.map((w) => (
          <div key={w} className="text-center text-[10px] text-gray-400 dark:text-gray-500">{w}</div>
        ))}
      </div>

      {/* 日历网格 */}
      <div className="grid grid-cols-7 gap-1">
        {cells.map((cell, i) => <DayBox key={cell ? cell.date : `blank-${i}`} cell={cell} />)}
      </div>

      {/* 图例 */}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-3 text-[10px] text-gray-400 dark:text-gray-500">
        <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-green-300 inline-block" />已打卡</span>
        <span className="flex items-center gap-1"><i className="w-2.5 h-2.5 rounded-sm bg-red-200 inline-block" />未打卡</span>
        <span>格内 <b className="text-green-600">对</b>/<b className="text-red-500">错</b> 为当天答题数</span>
      </div>

      {/* 缺卡明细（可折叠） */}
      {missing.length > 0 && (
        <div className="mt-3 border-t border-gray-100 dark:border-gray-700 pt-2">
          <button
            onClick={() => setShowMissing((v) => !v)}
            className="text-xs text-gray-500 dark:text-gray-400 hover:text-blue-600 dark:hover:text-blue-400"
          >
            {showMissing ? '▾' : '▸'} 累计缺卡 {missing.length} 天（点开查看日期）
          </button>
          {showMissing && (
            <div className="flex flex-wrap gap-1 mt-2">
              {missing.map((d) => (
                <span key={d} className="px-1.5 py-0.5 rounded bg-red-50 dark:bg-red-900/20 text-red-500 dark:text-red-400 text-[10px]">
                  {shortDate(d)}
                </span>
              ))}
            </div>
          )}
          {monthMissing.length > 0 && (
            <p className="text-[10px] text-gray-400 mt-2">本月缺卡 {monthMissing.length} 天：{monthMissing.map(shortDate).join('、')}</p>
          )}
        </div>
      )}
    </section>
  );
}
