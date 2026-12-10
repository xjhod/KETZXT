import { useMemo, useState } from 'react';
import {
  LineChart,
  Line,
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
} from 'recharts';
import { useProgressStore } from '../store/useProgressStore';
import CheckinRecord from '../components/CheckinRecord';
import UsageReport from '../components/UsageReport';
import {
  buildRecentDailyModuleCounts,
  buildRecentDailySeries,
  buildWeeklyModuleTrend,
} from '../utils/trendUtils';

type TimeRange = 'today' | 'week' | 'month' | 'all';

const MODULE_NAMES: Record<string, string> = {
  vocabulary: '词汇',
  grammar: '语法',
  reading: '阅读',
  listening: '听力',
  speaking: '口语',
};

const MODULE_COLORS: Record<string, string> = {
  vocabulary: '#3b82f6',
  grammar: '#10b981',
  reading: '#f59e0b',
  listening: '#ef4444',
  speaking: '#ec4899',
};

export default function StatisticsPage() {
  const { answerRecords, sessionRecords } = useProgressStore();
  const [timeRange, setTimeRange] = useState<TimeRange>('all');

  // 时间筛选逻辑
  const filteredRecords = useMemo(() => {
    if (timeRange === 'all') return answerRecords;

    const now = new Date();
    const start = new Date(now);

    if (timeRange === 'today') {
      start.setHours(0, 0, 0, 0);
    } else if (timeRange === 'week') {
      start.setDate(start.getDate() - 7);
    } else if (timeRange === 'month') {
      start.setMonth(start.getMonth() - 1);
    }

    return answerRecords.filter((r) => new Date(r.answeredAt) >= start);
  }, [answerRecords, timeRange]);

  // 学习连续天数
  const learningStreak = useMemo(() => {
    if (answerRecords.length === 0) return 0;

    const dates = new Set(
      answerRecords.map((r) => {
        const d = new Date(r.answeredAt);
        return d.toLocaleDateString('zh-CN');
      })
    );

    const today = new Date().toLocaleDateString('zh-CN');
    const yesterday = new Date(Date.now() - 86400000).toLocaleDateString('zh-CN');

    // 从今天或昨天开始计算
    let currentDate: Date;
    if (dates.has(today)) {
      currentDate = new Date();
    } else if (dates.has(yesterday)) {
      currentDate = new Date(Date.now() - 86400000);
    } else {
      return 0; // 今天和昨天都没学习，连续中断
    }

    let streak = 0;
    while (dates.has(currentDate.toLocaleDateString('zh-CN'))) {
      streak++;
      currentDate = new Date(currentDate.getTime() - 86400000);
    }

    return streak;
  }, [answerRecords]);

  // 每日答题数（最近 14 天；固定日期窗口，不受记录顺序影响）
  const dailyData = useMemo(
    () => buildRecentDailyModuleCounts(filteredRecords, Object.keys(MODULE_NAMES), 14),
    [filteredRecords]
  );

  // 正确率趋势（最近 14 天；空日为 null，不把「没练」显示成 0%）
  const accuracyData = useMemo(
    () => buildRecentDailySeries(filteredRecords, 14),
    [filteredRecords]
  );

  // 分科正确率趋势：最近 8 个自然周，独立于上方时间筛选（筛选到「今天」时周趋势不会变空）
  const moduleTrend = useMemo(
    () => buildWeeklyModuleTrend(answerRecords, { weeks: 8, modules: Object.keys(MODULE_NAMES) }),
    [answerRecords]
  );
  const trendRows = useMemo(() => {
    return moduleTrend.labels.map((week, i) => {
      const row: Record<string, string | number | null> = { week };
      for (const m of moduleTrend.modules) row[m.module] = m.points[i].accuracy;
      return row;
    });
  }, [moduleTrend]);
  const activeTrends = moduleTrend.modules.filter((m) => m.points.some((p) => p.total > 0));

  // 模块分布
  const moduleDistribution = useMemo(() => {
    const counts: Record<string, number> = {
      vocabulary: 0,
      grammar: 0,
      reading: 0,
      listening: 0,
      speaking: 0,
    };

    filteredRecords.forEach((r) => {
      const key = r.module as string;
      if (key in counts) {
        counts[key]++;
      }
    });

    return [
      { name: '词汇', value: counts.vocabulary, color: '#3b82f6' },
      { name: '语法', value: counts.grammar, color: '#10b981' },
      { name: '阅读', value: counts.reading, color: '#f59e0b' },
      { name: '听力', value: counts.listening, color: '#ef4444' },
      { name: '口语', value: counts.speaking, color: '#ec4899' },
    ].filter((item) => item.value > 0);
  }, [filteredRecords]);

  // 各模块正确率
  const moduleAccuracy = useMemo(() => {
    return ['vocabulary', 'grammar', 'reading', 'listening', 'speaking'].map((module) => {
      const moduleRecords = filteredRecords.filter((r) => r.module === module);
      const correct = moduleRecords.filter((r) => r.isCorrect).length;
      const total = moduleRecords.length;
      const accuracy = total > 0 ? Math.round((correct / total) * 100) : 0;

      return {
        module,
        name: MODULE_NAMES[module],
        color: MODULE_COLORS[module],
        accuracy,
        total,
      };
    });
  }, [filteredRecords]);

  // 最薄弱主题 Top 5
  const weakestTopics = useMemo(() => {
    const topicStats = new Map<string, { correct: number; total: number; name: string }>();

    filteredRecords.forEach((r) => {
      const key = r.subjectId;
      if (!topicStats.has(key)) {
        topicStats.set(key, { correct: 0, total: 0, name: r.subjectName });
      }
      const stat = topicStats.get(key)!;
      stat.total++;
      if (r.isCorrect) stat.correct++;
    });

    return Array.from(topicStats.entries())
      .map(([id, stat]) => ({
        id,
        name: stat.name,
        accuracy: stat.total > 0 ? Math.round((stat.correct / stat.total) * 100) : 0,
        total: stat.total,
      }))
      .filter((t) => t.total >= 3) // 至少做过3题才算
      .sort((a, b) => a.accuracy - b.accuracy)
      .slice(0, 5);
  }, [filteredRecords]);

  // 总统计（基于筛选后的数据）
  const totalStats = useMemo(() => {
    const total = filteredRecords.length;
    const correct = filteredRecords.filter((r) => r.isCorrect).length;
    const modules = new Set(filteredRecords.map((r) => r.module)).size;
    const sessions = sessionRecords.filter((s) => {
      if (timeRange === 'all') return true;
      const now = new Date();
      const start = new Date(now);
      if (timeRange === 'today') {
        start.setHours(0, 0, 0, 0);
      } else if (timeRange === 'week') {
        start.setDate(start.getDate() - 7);
      } else if (timeRange === 'month') {
        start.setMonth(start.getMonth() - 1);
      }
      return new Date(s.completedAt) >= start;
    }).length;
    const totalTime = sessionRecords
      .filter((s) => {
        if (timeRange === 'all') return true;
        const now = new Date();
        const start = new Date(now);
        if (timeRange === 'today') {
          start.setHours(0, 0, 0, 0);
        } else if (timeRange === 'week') {
          start.setDate(start.getDate() - 7);
        } else if (timeRange === 'month') {
          start.setMonth(start.getMonth() - 1);
        }
        return new Date(s.completedAt) >= start;
      })
      .reduce((sum, s) => sum + s.duration, 0);

    return {
      total,
      correct,
      accuracy: total > 0 ? Math.round((correct / total) * 100) : 0,
      modules,
      sessions,
      totalTime: Math.round(totalTime / 60),
    };
  }, [filteredRecords, sessionRecords, timeRange]);

  if (answerRecords.length === 0) {
    return (
      <div className="space-y-6">
        <UsageReport />
        <CheckinRecord />
        <div className="text-center py-12">
          <div className="text-5xl mb-3">📊</div>
          <h2 className="text-xl font-semibold text-gray-600 dark:text-gray-300 mb-2">暂无学习数据</h2>
          <p className="text-gray-400">完成练习后，这里会显示你的学习统计</p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* 标题 + 时间筛选器 */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
        <h1 className="text-2xl font-bold text-gray-800 dark:text-gray-100">学习统计</h1>
        <div className="flex gap-2">
          {(['today', 'week', 'month', 'all'] as TimeRange[]).map((range) => (
            <button
              key={range}
              onClick={() => setTimeRange(range)}
              className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors ${
                timeRange === range
                  ? 'bg-blue-600 text-white'
                  : 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-600'
              }`}
            >
              {range === 'today' && '今天'}
              {range === 'week' && '本周'}
              {range === 'month' && '本月'}
              {range === 'all' && '全部'}
            </button>
          ))}
        </div>
      </div>

      {/* 使用报告：家长视角的全周期汇总（放在最前，一眼看清） */}
      <UsageReport />

      {/* 学习连续天数徽章 */}
      {learningStreak > 0 && (
        <div className="card p-4 bg-gradient-to-r from-orange-400 to-pink-500 text-white">
          <div className="flex items-center gap-3">
            <span className="text-3xl">🔥</span>
            <div>
              <div className="text-2xl font-bold">{learningStreak} 天</div>
              <div className="text-sm opacity-90">连续学习</div>
            </div>
          </div>
        </div>
      )}

      {/* 打卡记录：查验哪天没打卡 + 每天对错汇总 */}
      <CheckinRecord />

      {/* 总统计卡片 */}
      <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-4">
        <div className="card p-4">
          <div className="text-sm text-gray-400 mb-1">总题数</div>
          <div className="text-2xl font-bold text-blue-600">{totalStats.total}</div>
        </div>
        <div className="card p-4">
          <div className="text-sm text-gray-400 mb-1">正确率</div>
          <div className="text-2xl font-bold text-green-600">{totalStats.accuracy}%</div>
        </div>
        <div className="card p-4">
          <div className="text-sm text-gray-400 mb-1">使用模块</div>
          <div className="text-2xl font-bold text-purple-600">{totalStats.modules}</div>
        </div>
        <div className="card p-4">
          <div className="text-sm text-gray-400 mb-1">练习次数</div>
          <div className="text-2xl font-bold text-orange-600">{totalStats.sessions}</div>
        </div>
        <div className="card p-4">
          <div className="text-sm text-gray-400 mb-1">学习时长</div>
          <div className="text-2xl font-bold text-pink-600">{totalStats.totalTime}分钟</div>
        </div>
        <div className="card p-4">
          <div className="text-sm text-gray-400 mb-1">正确题数</div>
          <div className="text-2xl font-bold text-teal-600">{totalStats.correct}</div>
        </div>
      </div>

      {/* 各模块正确率对比 */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">各模块正确率</h2>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
          {moduleAccuracy.map((item) => (
            <div key={item.module} className="text-center p-4 rounded-lg bg-gray-50 dark:bg-gray-800">
              <div className="text-3xl font-bold mb-2" style={{ color: item.color }}>
                {item.accuracy}%
              </div>
              <div className="text-sm text-gray-600 dark:text-gray-300">{item.name}</div>
              <div className="text-xs text-gray-400 mt-1">{item.total}题</div>
              {/* 正确率进度条 */}
              <div className="mt-3 w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
                <div
                  className="h-2 rounded-full transition-all duration-500"
                  style={{ width: `${item.accuracy}%`, backgroundColor: item.color }}
                ></div>
              </div>
            </div>
          ))}
        </div>
      </div>

      {/* 最薄弱主题 Top 5 */}
      {weakestTopics.length > 0 && (
        <div className="card p-6">
          <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">📉 最薄弱主题 Top 5</h2>
          <div className="space-y-3">
            {weakestTopics.map((topic, index) => (
              <div key={topic.id} className="flex items-center gap-4">
                <div className="w-8 h-8 rounded-full bg-red-100 dark:bg-red-900/30 text-red-600 dark:text-red-400 flex items-center justify-center font-bold text-sm">
                  {index + 1}
                </div>
                <div className="flex-1">
                  <div className="flex items-center justify-between mb-1">
                    <span className="text-sm font-medium text-gray-700 dark:text-gray-200">{topic.name}</span>
                    <span className="text-sm text-red-600 dark:text-red-400">{topic.accuracy}%</span>
                  </div>
                  <div className="w-full bg-gray-200 dark:bg-gray-700 rounded-full h-2">
                    <div
                      className="h-2 rounded-full bg-red-500"
                      style={{ width: `${topic.accuracy}%` }}
                    ></div>
                  </div>
                  <div className="text-xs text-gray-400 mt-1">已做 {topic.total} 题</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 每日答题数趋势 */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">每日答题数（最近 14 天）</h2>
        <ResponsiveContainer width="100%" height={300}>
          <BarChart data={dailyData}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="label" />
            <YAxis />
            <Tooltip />
            <Legend />
            <Bar dataKey="vocabulary" name="词汇" fill="#3b82f6" />
            <Bar dataKey="grammar" name="语法" fill="#10b981" />
            <Bar dataKey="reading" name="阅读" fill="#f59e0b" />
            <Bar dataKey="listening" name="听力" fill="#ef4444" />
            <Bar dataKey="speaking" name="口语" fill="#ec4899" />
          </BarChart>
        </ResponsiveContainer>
      </div>

      {/* 正确率趋势（全部科目混合） */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">正确率趋势（最近 14 天 · 全部科目）</h2>
        <ResponsiveContainer width="100%" height={300}>
          <LineChart data={accuracyData}>
            <CartesianGrid strokeDasharray="3 3" />
            <XAxis dataKey="label" />
            <YAxis domain={[0, 100]} />
            <Tooltip />
            <Legend />
            <Line
              type="monotone"
              dataKey="accuracy"
              name="正确率 (%)"
              stroke="#10b981"
              strokeWidth={2}
              connectNulls
            />
          </LineChart>
        </ResponsiveContainer>
        <p className="mt-2 text-[11px] text-gray-400">这是所有科目混在一起的曲线；科目结构变化会影响它，看单科进步请看下方「分科正确率趋势」。</p>
      </div>

      {/* 分科正确率趋势：每科一条线 + 近4周/前4周升降摘要 */}
      <div className="card p-6">
        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 mb-4">
          <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100">分科正确率趋势</h2>
          <span className="text-xs text-gray-400">最近 8 周（自然周）· 不受上方时间筛选影响</span>
        </div>
        {activeTrends.length === 0 ? (
          <p className="text-sm text-gray-400 py-6 text-center">还没有作答记录，完成练习后这里会显示各科趋势。</p>
        ) : (
          <>
            <ResponsiveContainer width="100%" height={300}>
              <LineChart data={trendRows}>
                <CartesianGrid strokeDasharray="3 3" />
                <XAxis dataKey="week" />
                <YAxis domain={[0, 100]} />
                <Tooltip />
                <Legend />
                {activeTrends.map((m) => (
                  <Line
                    key={m.module}
                    type="monotone"
                    dataKey={m.module}
                    name={MODULE_NAMES[m.module]}
                    stroke={MODULE_COLORS[m.module]}
                    strokeWidth={2}
                    dot={false}
                    connectNulls
                  />
                ))}
              </LineChart>
            </ResponsiveContainer>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 mt-4">
              {activeTrends.map((m) => {
                const s = m.summary;
                const trendText =
                  s.direction === 'up' ? `↑ 上升 ${s.delta} 个百分点` :
                  s.direction === 'down' ? `↓ 下降 ${Math.abs(s.delta)} 个百分点` :
                  s.direction === 'flat' ? '→ 基本持平' : '数据不足';
                const tone =
                  s.direction === 'up' ? 'text-green-600 dark:text-green-400' :
                  s.direction === 'down' ? 'text-red-500 dark:text-red-400' :
                  'text-gray-500 dark:text-gray-400';
                return (
                  <div key={m.module} className="flex items-center justify-between gap-2 rounded-lg bg-gray-50 dark:bg-gray-800 px-3 py-2">
                    <span className="text-sm font-medium shrink-0" style={{ color: MODULE_COLORS[m.module] }}>
                      {MODULE_NAMES[m.module]}
                    </span>
                    <span className={`text-xs ${tone} whitespace-nowrap`}>{trendText}</span>
                    <span className="text-[11px] text-gray-400 whitespace-nowrap">
                      {s.recentAccuracy === null || s.earlierAccuracy === null
                        ? `近4周 ${s.recentTotal}题 / 前4周 ${s.earlierTotal}题`
                        : `前4周 ${s.earlierAccuracy}% → 近4周 ${s.recentAccuracy}%`}
                    </span>
                  </div>
                );
              })}
            </div>
            <p className="mt-3 text-[11px] text-gray-400 leading-relaxed">
              判读：近 4 周对比前 4 周，变化达到 5 个百分点才算上升或下降；单侧不足 5 题显示「数据不足」。空周按「没练」处理，不计入 0%。
            </p>
          </>
        )}
      </div>

      {/* 模块分布 */}
      <div className="card p-6">
        <h2 className="text-lg font-semibold text-gray-800 dark:text-gray-100 mb-4">模块分布</h2>
        <div className="flex items-center gap-8">
          <div className="w-64 h-64">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={moduleDistribution}
                  cx="50%"
                  cy="50%"
                  innerRadius={60}
                  outerRadius={100}
                  paddingAngle={5}
                  dataKey="value"
                >
                  {moduleDistribution.map((entry, index) => (
                    <Cell key={`cell-${index}`} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="flex-1 space-y-2">
            {moduleDistribution.map((item) => (
              <div key={item.name} className="flex items-center gap-2">
                <div className="w-4 h-4 rounded" style={{ backgroundColor: item.color }}></div>
                <span className="text-gray-600 dark:text-gray-300">{item.name}</span>
                <span className="ml-auto font-medium">{item.value}题</span>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
