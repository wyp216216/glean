/* ============================================================================
 * _check_v35_diary.js —— V3.5.0 需求文档 · 日记批门禁（#30~#39）
 *
 * 钉的是本批的结构契约（真机行为由 _probe_v35_diary.js 覆盖）：
 *   A. #32/#33 新建入口独立：「今天」纯导航 + 空态主按钮「写今天的日记」
 *   B. #31/#34 统计卡同源 + 激励文案：statsOverview(type=diary) 单一数据源 + streak best
 *   C. #35 模板落地：三预设 + 空态模板选择 + 自定义
 *   D. #36 断签提醒
 *   E. #37 回顾：那年今天 / 上月今天 / 随机回顾
 *   F. #38 AI 月报
 *   G. #39 划词摘抄共用链路（与 #19 同一函数）
 *   H. #30 反向钉：旧错位文案不存在
 *   I. 样式族
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const S = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
function codeOnly(src) {
  return src.split('\n').map((ln) => ln.replace(/\/\/.*$/, '')).join('\n');
}
function countOf(src, needle) { return (src.split(needle).length - 1); }
function hasTeeth(name, pred, pristine, mutated) {
  const p = !!pred(pristine);
  const m = !!pred(mutated);
  const dead = p && !m;
  ok(dead, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）',
    'pristine=' + p + ' mutated=' + m);
}

const RC = codeOnly(R);
const MAINC = codeOnly(MAIN);

console.log('===== V3.5 日记批门禁（#30~#39） =====');

/* ---------- A. #32/#33 新建入口独立 ---------- */
section('A. 新建入口独立（#32 今天纯导航 / #33 空态主按钮）');
ok(/btnToday\.title = '定位到今天的日记（' \+ todayISO \+ '）';/.test(RC)
  && /btnToday\.addEventListener\('click', \(\) => diaryLocateToday\(\)\);/.test(RC),
  'A1 ★ #32 「今天」按钮 = diaryLocateToday 纯导航（不再 diaryEnsure 新建）');
ok(/function diaryLocateToday\(\) \{[\s\S]*?diaryNav\.level = 'day';[\s\S]*?renderDiary\(\);/.test(RC),
  'A2 diaryLocateToday 落到日档（年/月锚同步对齐今天）');
ok(/emptyWrite\.textContent = '✍ 写今天的日记';/.test(RC),
  'A3 ★ #33 空态主按钮「写今天的日记」（新建动作独立于筛选器）');
ok(/emptyWrite\.addEventListener\('click', \(\) => diaryEnsure\(todayISO\)\);/.test(RC),
  'A4 空态主按钮走 diaryEnsure（新建语义唯一归口）');
ok(/writeToday\.textContent = '＋ 写今天的日记';/.test(RC),
  'A5 统计卡区常驻「＋ 写今天的日记」（有日记也要能一键写今天）');
{
  // 变异牙 ①：把「今天」按钮改回 diaryEnsure（新建语义混回筛选器）→ 门禁必须红
  const pred = (s) => /btnToday\.addEventListener\('click', \(\) => diaryLocateToday\(\)\);/.test(codeOnly(s));
  hasTeeth('A1 今天按钮纯导航', pred, R,
    R.replace("btnToday.addEventListener('click', () => diaryLocateToday());",
      "btnToday.addEventListener('click', () => diaryEnsure(todayISO));"));
}

/* ---------- B. #31/#34 统计卡同源 + 激励 ---------- */
section('B. 统计卡单一数据源 + 破纪录激励（#31/#34）');
ok(/window\.api\.statsOverview\(\{ type: 'diary', range: \{ from: curYM \+ '-01', to: todayISO \} \}\)/.test(RC),
  'B1 ★ 统计卡取数 = statsOverview(type=diary)（与右侧总览页同一数据源，#31 口径统一）');
ok(/const statSeq = \+\+diaryStatSeq;/.test(RC) && /statSeq !== diaryStatSeq \|\| view !== 'diary'/,
  'B2 统计取数带代序号（切档/切库竞态防护）');
ok(/function diaryStreakHint\(current, best\) \{/.test(RC)
  && /'已连续 ' \+ c \+ ' 天，再写 ' \+ \(b - c \+ 1\) \+ ' 天破纪录'/.test(RC)
  && /'正在刷新纪录，今天也别断'/.test(RC) && /'从今天开始连续'/.test(RC),
  'B3 ★ #34 激励文案四分支（刷新纪录 / 差 M 天破纪录 / 已中断 / 从今天开始）');
ok(/diaryStreakHint\(streak\.value, streak\.best\)/.test(RC),
  'B4 激励文案消费 current+best（不猜数据）');
ok(/\{ key: 'monthWords', label: '本月字数', value: totals\.monthWords, unit: '字' \}/.test(MAINC),
  'B5 主进程 summaries +「本月字数」卡（documentTotals 既有出参，零新查询）');
ok(/value: sh\.streak\.current, unit: '天', best: sh\.streak\.longest \}/.test(MAINC),
  'B6 主进程 streak 卡带 best（历史最长段，渲染层不重算）');
ok(/if \(breakMsg\) \{/.test(RC) && /bar\.className = 'diary-break';/.test(RC),
  'B7 #36 断签提示条（昨天没写才渲染）');
{
  // 变异牙 ②：激励文案函数删掉 → 门禁必须红
  const pred = (s) => /function diaryStreakHint\(current, best\) \{/.test(codeOnly(s));
  hasTeeth('B3 diaryStreakHint', pred, R,
    R.split('function diaryStreakHint(current, best) {').join('function diaryStreakHintGONE() {'));
}

/* ---------- C. #35 模板 ---------- */
section('C. 模板落地（#35）');
ok(/const DIARY_TPL_PRESETS = \[/.test(RC)
  && /label: '每日三问'/.test(RC) && /label: '自由写'/.test(RC) && /label: '复盘'/.test(RC),
  'C1 ★ 三预设（每日三问 / 自由写 / 复盘）');
ok(/btnTpl\.addEventListener\('click', editDiaryTemplateV350\);/.test(RC),
  'C2 「模板」按钮走三预设弹窗（自定义 textarea 能力保留：onOk persist）');
ok(/tplRow\.className = 'diary-tpl-presets diary-tpl-empty';/.test(RC)
  && /persist\(\{ diaryTemplate: p\.text \}\); diaryEnsure\(todayISO\);/.test(RC),
  'C3 ★ 空态展示模板选择（点了就存为当前模板并开写）');
ok(/function editDiaryTemplate\(\) \{/.test(RC) === false,
  'C4 旧 editDiaryTemplate 退役（能力由 V350 版全覆盖，无死代码）');

/* ---------- D/E/F. 回顾 / 月报 / 划词 ---------- */
section('D. 回顾与 AI 月报（#37/#38/#39）');
ok(/mkSec\('那年今天', thatYear\);/.test(RC) && /mkSec\('上月今天', lastMonthSameDay\);/.test(RC),
  'D1 ★ #37 那年今天 / 上月今天两段');
ok(/const picks = pickDailyReview\(all\.map\(\(e\) => \(\{ id: e\.rel, content: e\.date, sourceDocId: e\.rel \}\)\), 1\);/.test(RC),
  'D2 #37 随机回顾同日种子取一篇（与摘录每日回顾共用 pickDailyReview）');
ok(/async function diaryMonthlyReport\(\) \{/.test(RC)
  && /window\.api\.aiChat\('diary-report-' \+ Date\.now\(\)/.test(RC),
  'D3 ★ #38 AI 月报走既有 aiChat（不新造 LLM 调用面）');
ok(/'笔记\/日记月报 ' \+ ym \+ '\.md'/.test(R),
  'D4 月报落「笔记/日记月报 YYYY-MM.md」（不混进 日记/ 目录，不进 DIARY_RE 口径）');
ok(/window\.api\.readFile\(it\.rel\)/.test(RC),
  'D5 月报读日记正文走 readFile 通道（三级正文来源纪律的整篇形态）');
ok(/function addSelectionToExcerpt\(\)/.test(RC),
  'D6 ★ #39 划词摘抄 = #19 的 addSelectionToExcerpt（全编辑器共用，日记编辑器天然覆盖）');

/* ---------- H. #30 反向钉 ---------- */
section('H. 旧错位文案零残留（#30）');
ok(R.indexOf('总连续第 1 开') < 0 && R.indexOf('连续第 1 天') < 0,
  'H1 「总连续第 1 开」/「连续第 1 天」旧文案不存在（激励文案由 diaryStreakHint 统一出）');
ok(/btnToday\.title = '定位到今天的日记/.test(RC),
  'H2 「今天」按钮 title 是定位语义（不再写「打开或新建」）');

/* ---------- I. 样式 ---------- */
section('I. .diary-* 样式族');
{
  const cls = ['.diary-stats', '.diary-stat', '.diary-stat-label', '.diary-stat-value',
    '.diary-stat-hint', '.diary-break', '.diary-write-today', '.diary-tpl-preset', '.diary-review-row'];
  const miss = cls.filter((c) => S.indexOf(c) < 0);
  ok(miss.length === 0, 'I1 .diary-* 类族样式齐备', miss.length ? 'missing=' + miss.join(',') : '');
}

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
if (fail) {
  console.log('失败项：');
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
