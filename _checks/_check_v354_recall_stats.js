/* ============================================================================
 * _check_v354_recall_stats.js —— v3.5.4「忆 · 复习统计」专项门禁
 *
 * 背景：v3.5.1 的「忆」只解决了"练"（遮挡→揭示→自评→间隔重排），没有"看"。
 *   本门禁锁定 v3.5.4 新增的复习统计面板（只读 settings.recallState，不动复习引擎）。
 *
 * 覆盖：
 *   §1  渲染层接线：V354_RECALL_STATS_BEGIN/END 包裹；async openRecallStats + recallStatsAggregate 存在
 *   §2  命令面板入口 id:'recallStats' 存在（与 openRecallSession 同组"视图"）
 *   §3  列表视图「复习统计」钮：btnRecallStats + 文案"复习统计" 接到 openRecallStats
 *   §4  styles.css：.rs-kpis / .rs-grid / .rs-cell 三件套齐备（主题 token，零字面色值）
 *   §5  ★ 真算法自证：从根源码抽出 recallDayAdd + recallStatsAggregate 在 Node 里 eval，
 *        对已知样本断言 enrolled/reviewedToday/streak/masteryRate/dayCount（杜绝"锚字符串≠真生效"）
 *   §6  ★ hasTeeth：变异源（重命名 openRecallStats / 删 recallStats 入口 / 删 .rs-grid）→ 探针须 FAIL
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const src = readSrc('renderer.js').replace(/\r\n/g, '\n');
const css = readSrc('styles.css').replace(/\r\n/g, '\n');

section('§1 渲染层接线');
ok(src.includes('/* V354_RECALL_STATS_BEGIN */') && src.includes('/* V354_RECALL_STATS_END */'),
  'V354_RECALL_STATS 起止标记齐备');
ok(/\basync function openRecallStats\b/.test(src), 'async openRecallStats 已定义');
ok(/\bfunction recallStatsAggregate\b/.test(src), 'recallStatsAggregate 已定义');

section('§2 命令面板入口');
ok(/id:\s*'recallStats'/.test(src), "命令面板 id:'recallStats' 存在");

section('§3 列表视图「复习统计」钮');
// v3.11（202611041033 摘书工作台 #3）：若云老师原话「下面的复习统计没啥用」→ 列表视图这个入口撤掉。
//   本段改判成**反向钉**：按钮不许复活；统计面板本体与命令面板入口保留（撤入口不删实现）。
ok(!/const btnRecallStats/.test(src) && !/btnRecallStats/.test(src),
  'v3.11 ★ 列表视图「复习统计」钮已撤（用户明确说没用）');
ok(/id: 'recallStats'/.test(src),
  '命令面板入口「忆 · 复习统计」保留（撤的是列表视图那颗钮，不是能力）');
ok(/openRecallStats/.test(src) && /recallStatsAggregate/.test(src),
  '统计面板本体保留（只撤入口，不删实现）');

section('§4 styles.css 样式三件套');
ok(/\.rs-kpis\s*\{/.test(css), '.rs-kpis 存在');
ok(/\.rs-grid\s*\{/.test(css), '.rs-grid 存在');
ok(/\.rs-cell(\.l1|\s*\{)/.test(css), '.rs-cell 存在');

section('§5 真算法自证（eval 根源码）');
const mDay = src.match(/function recallDayAdd\(iso, n\) \{[\s\S]*?\n\}/);
const mAgg = src.match(/function recallStatsAggregate\(stateMap, today\) \{[\s\S]*?\n\}/);
ok(!!mDay && !!mAgg, '成功抽出 recallDayAdd + recallStatsAggregate 源码');
if (mDay && mAgg) {
  const todayISOStr = () => '2026-10-30';
  let recallDayAdd, recallStatsAggregate;
  try {
    const factory = new Function('todayISOStr', mDay[0] + '\n' + mAgg[0] + '\nreturn { recallDayAdd, recallStatsAggregate };');
    ({ recallDayAdd, recallStatsAggregate } = factory(todayISOStr));
  } catch (e) { ok(false, 'eval 抽出函数失败：' + e.message); }

  if (recallStatsAggregate) {
    const st = {
      a: { box: 4, due: '2026-11-01', last: '2026-10-30' },
      b: { box: 3, due: '2026-11-02', last: '2026-10-30' },
      c: { box: 1, due: '2026-10-31', last: '2026-10-29' },
      d: { box: 0, due: '2026-10-30', last: '2026-10-28' },
      e: { box: 2, due: '2026-10-31', last: '' },
    };
    const r = recallStatsAggregate(st, '2026-10-30');
    ok(r.enrolled === 5, 'enrolled=5', 'got ' + r.enrolled);
    ok(r.reviewedToday === 2, 'reviewedToday=2（a,b 今天复习）', 'got ' + r.reviewedToday);
    ok(r.mastered === 2, 'mastered=2（box>=3：a,b）', 'got ' + r.mastered);
    ok(r.masteryRate === 40, 'masteryRate=40%（2/5）', 'got ' + r.masteryRate);
    ok(r.dayCount['2026-10-30'] === 2 && r.dayCount['2026-10-29'] === 1 && r.dayCount['2026-10-28'] === 1,
      'dayCount 热力聚合正确');
    ok(r.streak === 3, 'streak=3（10-30/29/28 连续）', 'got ' + r.streak);

    // 今天未复习 → 从昨天往前数
    const st2 = { c: { box: 1, last: '2026-10-29' }, d: { box: 0, last: '2026-10-28' } };
    const r2 = recallStatsAggregate(st2, '2026-10-30');
    ok(r2.streak === 2 && r2.reviewedToday === 0, '今天空 → streak=2（从昨天数）、reviewedToday=0', 'streak=' + r2.streak + ' today=' + r2.reviewedToday);

    // recallDayAdd 负向偏移
    ok(recallDayAdd('2026-10-30', -1) === '2026-10-29' && recallDayAdd('2026-03-01', -1) === '2026-02-28',
      'recallDayAdd 月末/跨月回滚正确');
  }
}

section('§6 hasTeeth 变异自证');
const mutatedFn = src.replace('async function openRecallStats', 'async function openRecallStats_RENAMED');
hasTeeth('重命名 openRecallStats → 探针 FAIL', (s) => /\basync function openRecallStats\b/.test(s), src, mutatedFn);
const mutatedEntry = src.replace("id: 'recallStats'", "id: 'recallStatsX'");
hasTeeth('删除 recallStats 入口 → 探针 FAIL', (s) => /id:\s*'recallStats'/.test(s), src, mutatedEntry);
const mutatedCss = css.replace('.rs-grid {', '.rs-grid-X {');
hasTeeth('删除 .rs-grid → 探针 FAIL', (s) => /\.rs-grid\s*\{/.test(s), css, mutatedCss);

console.log('\n========== 汇总 ==========');
console.log('  pass=' + pass + '  fail=' + fail + '  skip=' + skip + '  teeth=' + teeth);
if (fail) { console.log('  失败项：\n   - ' + fails.join('\n   - ')); process.exit(1); }
console.log('  \u2714 全绿');
process.exit(0);
