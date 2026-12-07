// ========== 词汇公平出词校验（A 公平调度 + B 错词冷却 + C 主题切换提示）==========
// 沿用仓库既有做法：rolldown 打包 .ts 入口后在内存里以 data URL 执行。
import { rolldown } from 'rolldown';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const root = process.cwd();
async function loadTs(entry) {
  const bundle = await rolldown({ input: resolve(root, entry) });
  const { output } = await bundle.generate({ format: 'esm' });
  const code = output.find((o) => o.type === 'chunk').code;
  return import('data:text/javascript;base64,' + Buffer.from(code).toString('base64'));
}

let pass = 0;
let fail = 0;
function ok(cond, name) {
  if (cond) { pass++; console.log('  PASS', name); }
  else { fail++; console.log('  FAIL', name); }
}

const M = await loadTs('scripts/_vocab_diag_entry.ts');
const {
  buildTodayQueue, compareDueForReview, findNextThemeWithFresh,
  applyDictation, emptyProgress, addDays, allThemes,
  BOX_INTERVAL_DAYS, WRONG_COOLDOWN_DAYS,
} = M;

console.log('=== 1. B 错词冷却 ===');
ok(WRONG_COOLDOWN_DAYS === 1, '冷却常量 = 1 天');
ok(JSON.stringify(BOX_INTERVAL_DAYS) === JSON.stringify({ 1: 0, 2: 1, 3: 3, 4: 7, 5: 15 }),
  '间隔常量表未改（语法调度对齐护栏）');
{
  const prev = emptyProgress('w001', 't1', 'A', '2026-01-01');
  const wrong = applyDictation({ ...prev, status: 'learning', box: 3, streak: 2, right: 2 }, false, '2026-01-10');
  ok(wrong.boxAfter === 1, '答错掉回 Box 1');
  ok(wrong.next.streak === 0, '答错清零连续正确');
  ok(wrong.next.dueAt === '2026-01-11', '答错到期日 = 明天（不再当天霸屏）');
  ok(wrong.next.wrong === 1 && wrong.next.right === 2, '对错计数正确');
  const right = applyDictation({ ...prev, status: 'learning', box: 1 }, true, '2026-01-10');
  ok(right.next.dueAt === addDays('2026-01-10', BOX_INTERVAL_DAYS[2]), '答对仍按盒子间隔表');
}

console.log('=== 2. A 复习公平排序 ===');
const P = (wordId, dueAt, lastSeen, box, wrong) => ({ wordId, dueAt, lastSeen, box, wrong });
{
  const a = P('a', '2026-01-01', '2025-12-20', 1, 3);
  const b = P('b', '2026-01-05', '2025-12-01', 5, 0);
  ok(compareDueForReview(a, b) < 0, '逾期久的优先于逾期短的');
  const c = P('c', '2026-01-05', '2025-12-01', 1, 9);
  const d = P('d', '2026-01-05', '2025-11-01', 5, 0);
  ok(compareDueForReview(c, d) > 0, '同到期日：最久没复习的优先（压过 box/wrong）');
  const e = P('e', '2026-01-05', '2026-01-01', 1, 1);
  const f = P('f', '2026-01-05', '2026-01-01', 2, 1);
  ok(compareDueForReview(e, f) < 0, '同到期同 lastSeen：盒子小的优先');
  const g = P('g', '2026-01-05', null, 5, 0);
  const h = P('h', '2026-01-05', '2020-01-01', 1, 9);
  ok(compareDueForReview(g, h) < 0, '从未复习的优先');
}

// ---- 饿死对比：同一批词、同一批顽固错词，跑旧机制 vs 新机制 ----
const OLD_INTERVAL = { 1: 0, 2: 1, 3: 3, 4: 7, 5: 15 };
function applyOld(prev, correct, today) {
  const box = correct ? Math.min(5, prev.box + 1) : 1;
  return {
    ...prev, box,
    dueAt: addDays(today, correct ? OLD_INTERVAL[box] : 0),
    streak: correct ? prev.streak + 1 : 0,
    right: prev.right + (correct ? 1 : 0),
    wrong: prev.wrong + (correct ? 0 : 1),
    lastSeen: today, status: 'learning',
  };
}
const cmpOld = (a, b) => a.dueAt.localeCompare(b.dueAt) || a.box - b.box || b.wrong - a.wrong;
function oldQueue(words, themeId, today) {
  const due = Object.values(words)
    .filter((p) => p.status !== 'new' && p.dueAt <= today)
    .sort(cmpOld);
  return { review: due.slice(0, 8).map((p) => p.wordId) };
}

const themeId = allThemes[0].id;
const STUBBORN = new Set(['w001', 'w002', 'w003', 'w004']);
function simulate(useNew, days = 60) {
  let words = {};
  let day = '2026-01-01';
  const everReviewed = new Set();
  let totalReviews = 0;
  let stubbornReviews = 0;
  for (let d = 0; d < days; d++) {
    const q = useNew
      ? buildTodayQueue({ words, currentThemeId: themeId, today: day, dailyNew: 6, dailyReview: 8 })
      : oldQueue(words, themeId, day);
    const reviewIds = useNew ? q.review.map((it) => it.word.id) : q.review;
    totalReviews += reviewIds.length;
    for (const id of reviewIds) {
      everReviewed.add(id);
      if (STUBBORN.has(id)) stubbornReviews++;
    }
    // 新机制下补上新词首学（旧对比只关心复习轮转，统一用同样的新词推进）
    const fresh = useNew
      ? q.fresh.map((it) => it.word.id)
      : allThemes[0].words.map((w) => w.id).filter((id) => !words[id]).slice(0, 6);
    for (const id of [...reviewIds, ...fresh]) {
      const meta = allThemes[0].words.find((w) => w.id === id);
      if (!meta) continue;
      const prev = words[id] ?? emptyProgress(id, themeId, 'A', day);
      const correct = !STUBBORN.has(id);
      words[id] = useNew ? applyDictation(prev, correct, day).next : applyOld(prev, correct, day);
    }
    day = addDays(day, 1);
  }
  const learned = Object.keys(words).filter((id) => !STUBBORN.has(id));
  const starved = learned.filter((id) => !everReviewed.has(id));
  return {
    learned: learned.length,
    starved: starved.length,
    stubbornRatio: totalReviews ? stubbornReviews / totalReviews : 0,
  };
}

console.log('=== 3. 饿死效应实证对比（60 天，4 个顽固错词）===');
const oldR = simulate(false);
const newR = simulate(true);
console.log(`  旧机制：顽固词占复习人次 ${(100 * oldR.stubbornRatio).toFixed(1)}%（4/114 词），从未复习 ${oldR.starved} 词`);
console.log(`  新机制：顽固词占复习人次 ${(100 * newR.stubbornRatio).toFixed(1)}%（4/114 词），从未复习 ${newR.starved} 词`);
ok(newR.stubbornRatio < oldR.stubbornRatio * 0.85,
  `新机制顽固词占比(${newR.stubbornRatio.toFixed(3)}) 比旧机制(${oldR.stubbornRatio.toFixed(3)}) 至少降 15%`);
// 错词本来就该多复习（间隔重复核心），不能压到零；4/114 词的自然基线约 3.5%，上限 4 倍
const baseline = 4 / 114;
ok(newR.stubbornRatio < baseline * 4,
  `新机制顽固词占比 ${(100 * newR.stubbornRatio).toFixed(1)}% < 基线4倍(${(400 * baseline).toFixed(1)}%)，保留合理错词权重`);

console.log('=== 4. C 下一个主题提示 ===');
{
  const t0 = allThemes[0];
  const t1 = allThemes[1];
  const t2 = allThemes[2];
  // 当前主题全学完 → 指向下一个有未学词的主题
  const words = {};
  for (const w of t0.words) words[w.id] = { ...emptyProgress(w.id, t0.id, 'A', '2026-01-01'), status: 'mastered' };
  const nxt = findNextThemeWithFresh(words, t0.id);
  ok(nxt && nxt.themeId === t1.id, '当前主题学完 → 下一个主题');
  ok(nxt && nxt.freshCount === t1.words.length, '未学词数 = 下一主题词数');
  // 连续两个主题学完 → 跳过
  for (const w of t1.words) words[w.id] = { ...emptyProgress(w.id, t1.id, 'A', '2026-01-01'), status: 'mastered' };
  const nxt2 = findNextThemeWithFresh(words, t0.id);
  ok(nxt2 && nxt2.themeId === t2.id, '跳过已学完的下一主题');
  // 全部学完 → null
  const all = {};
  for (const t of allThemes) for (const w of t.words) {
    all[w.id] = { ...emptyProgress(w.id, t.id, 'A', '2026-01-01'), status: 'mastered' };
  }
  ok(findNextThemeWithFresh(all, t0.id) === null, '全部学完返回 null');
  // 当前主题末尾 → 回绕到第一个有未学词的主题
  const wrapWords = { ...all };
  for (const w of t0.words) delete wrapWords[w.id];
  const wrapped = findNextThemeWithFresh(wrapWords, allThemes[allThemes.length - 1].id);
  ok(wrapped && wrapped.themeId === t0.id, '末尾主题学完 → 回绕到首个有未学词主题');
  // 入场残留视为未学
  const remnantWords = { ...all };
  remnantWords[t0.words[0].id] = { ...emptyProgress(t0.words[0].id, t0.id, 'A', '2026-01-01'), status: 'learning' };
  ok(findNextThemeWithFresh(remnantWords, t0.id)?.themeId === t0.id, '入场残留词视为未学');
}

console.log('=== 5. UI 接线护栏（提示而非自动切换）===');
const page = readFileSync(resolve(root, 'src/pages/VocabToday.tsx'), 'utf8');
const sessionSrc = readFileSync(resolve(root, 'src/utils/vocabSession.ts'), 'utf8');
ok(page.includes('findNextThemeWithFresh'), '概览页导入并调用主题建议函数');
ok(/切换到「\{nextTheme\.themeZh\}」/.test(page), '有一键切换按钮');
ok(page.includes('preview.freshRemaining === 0'), '仅当前主题新词学完才提示');
ok(!/useEffect\([^)]*\)[\s\S]{0,200}setCurrentTheme\(nextTheme/.test(page), '不自动切换主题');
ok(sessionSrc.includes('compareDueForReview'), '公平排序函数已导出');
ok(page.includes('答错隔天再来'), '文案已同步错词冷却');

console.log(`\n=== 结果: ${pass} 通过 / ${fail} 失败 ===`);
if (fail > 0) process.exit(1);
