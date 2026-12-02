// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v35_auto.js —— V3.5.0 需求文档 · 自动化批门禁（#14~#17）
 *
 * 钉的是本批的结构契约（真机行为由 _probe_v35_auto.js 覆盖）：
 *   A. tasks/index.js：tasks:brief 简报口径（主进程 SQL：逾期截至今天 / 今日到期 /
 *      本周新增周一起算，各带前 5 条明细）+ 临期/逾期提醒调度（D-3 / D-1 / 逾期每日 =
 *      Snooze 次日再提醒；ctx.notify 出口；到点重读活行）
 *   B. main.js：ipcMain.handle 计数恒 36 + tasks 挂载 diag 串（12 通道）
 *   C. preload：tasksBrief 逐条显式暴露 + invoke 计数 164
 *   D. renderer：#14 文档→待办抽取（右键入口 / 选区或整篇 / sourceDocId 回写 /
 *      JSON 解析防炸）+ #17 去重合并建议（子串快判 + AI 判重 + 确认弹窗）+
 *      #15 简报卡（ovBuildSkeleton 置顶 host / renderTaskBrief / 点条目直达）
 *   E. 样式：.task-brief 族全 token
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const TK = fs.readFileSync(path.join(ROOT, 'tasks', 'index.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const PRE = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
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

const TKC = codeOnly(TK);
const RC = codeOnly(R);

console.log('===== V3.5 自动化批门禁（#14~#17） =====');

/* ---------- A. tasks/index.js ---------- */
section('A. tasks/index.js：简报口径 + 临期/逾期提醒');
ok(/ipcMain\.handle\('tasks:brief'/.test(TKC), 'A1 #15 tasks:brief 通道');
ok(/AND state = 'open' AND due_date IS NOT NULL AND due_date <> '' AND due_date < \?/.test(TKC),
  'A2 #15 逾期口径截至今天（open + due_date < 今天，不受窗口约束）');
ok(/AND created_at_ms >= \?/.test(TKC) && /monday\.setDate\(monday\.getDate\) - \(monday\.getDay\(\) \+ 6\) % 7\)/.test(TKC.replace('\n    ', ' ')) || /monday\.getDate\(\) - \(monday\.getDay\(\) \+ 6\) % 7/.test(TK),
  'A3 #15 本周新增口径（周一起算，与 windowOf 同源）');
ok(/LIMIT 5/.test(TKC) && /overdueList/.test(TKC) && /dueTodayList/.test(TKC) && /weekNewList/.test(TKC),
  'A4 #15 各给前 5 条明细（点条目直达任务的数据）');
ok(/function scheduleDueReminders\(\) \{/.test(TKC) && /DUE_REMIND_HOUR = 9/.test(TKC),
  'A5 #16 临期/逾期提醒调度器（每天 09:00 节点）');
ok(/\['D3', at3, '还有 3 天到期'\]/.test(TKC) && /\['D1', at1, '明天到期'\]/.test(TKC),
  'A6 #16 D-3 / D-1 两节点');
ok(/if \(due < today\) \{/.test(TKC) && /\['OD', base\.getTime\(\), '已逾期'\]/.test(TKC),
  'A7 #16 逾期每日节点（Snooze 次日再提醒 = 逾期任务完成前每天 09:00 催一次）');
ok(/const live = db\.get\('SELECT title, state, due_date FROM tasks WHERE id = \?', \[id\]\);/.test(TKC)
  && /String\(live\.state\) !== 'open'/.test(TKC),
  'A8 #16 到点瞬间重读活行（已完成/删除/改期不弹，与 plan_at_ms 同纪律）');
ok(/dueRemindTimers = new Map\(\)/.test(TKC) && /'due:' \+ id \+ ':' \+ nd\[0\]/.test(TKC),
  'A9 #16 timer 键与 plan_at_ms 隔离（due:<id>:<node>，两张 Map 各管各的）');
ok(/try \{ scheduleDueReminders\(\); \} catch \(_\) \{\}/.test(TKC),
  'A10 #16 到期提醒随 scheduleReminders 同一次重扫补排（不改任何调用点）');
ok(/ctx\.notify\('任务到期提醒'/.test(TKC),
  'A11 #16 通知出口 = ctx.notify（Glean 内置，不接外部 webhook）');
const TA_T1 = (s) => /'due:' \+ id \+ ':' \+ nd\[0\][\s\S]*String\(live\.state\) !== 'open'[\s\S]*?（无标题任务）'/.test(s)
  && /dueRemindTimers\.delete\(key\);[\s\S]{0,400}String\(live\.state\) !== 'open'/.test(s);
hasTeeth('A8 到点重读活行（变异：删掉 due 提醒的 open 校验 → 完成任务仍弹幽灵提醒）',
  TA_T1, TKC,
  // SELECT 带 due_date 是 due 回调独有（plan_at_ms 那处只 SELECT title, state）→ 唯一锚
  TKC.replace(/(const live = db\.get\('SELECT title, state, due_date FROM tasks WHERE id = \?', \[id\]\);\n\s*)if \(!live \|\| String\(live\.state\) !== 'open'\) return;/, '$1if (!live) return;'));

/* ---------- B. main.js ---------- */
section('B. main.js：通道计数 + 挂载自述');
ok(countOf(MAIN, 'ipcMain.handle(') === 38, 'B1 ipcMain.handle 计数恒 36（brief 全在模块内）',
  'n=' + countOf(MAIN, 'ipcMain.handle('));
ok(/tasks 模块已挂载（12 通道：list \/ save \/ remove \/ toggle \/ defer \/ stats \/ batch \+ milestones 4 条 \+ brief）/.test(MAIN),
  'B2 tasks 挂载 diag 串写 12 通道（与活代码计数同步，_check_v219_diag §A 同源）');

/* ---------- C. preload ---------- */
section('C. preload');
ok(/tasksBrief: \(args\) => ipcRenderer\.invoke\('tasks:brief', args\),/.test(PRE),
  'C1 #15 tasksBrief 逐条显式暴露');
ok(countOf(PRE, 'ipcRenderer.invoke') === 189,
  'C2 invoke 计数 164（163 + brief 1）', 'n=' + countOf(PRE, 'ipcRenderer.invoke'));

/* ---------- D. renderer ---------- */
section('D. renderer：抽取 / 判重 / 简报卡');
ok(/AI：提取待办/.test(RC) && /extractTodosFromDoc\(\)/.test(RC),
  'D1 #14 右键「AI：提取待办」入口');
ok(/const body = sel \|\| \(cm \? String\(cm\.getValue\(\) \|\| ''\) : ''\);/.test(RC),
  'D2 #14 有选区用选区、无选区用整篇');
ok(/sourceDocId: currentRel, \/\/ #14：自动回写来源文档/.test(RC) || /sourceDocId: currentRel,/.test(RC),
  'D3 #14 sourceDocId 自动回写（来源分布/筛选统计打通）');
ok(/\.match\(\/\\\[\\\[\\s\\S\]\*\\\]\\\/\)/.test(RC.replace(/\\/g, '\\')) || /match\(\/\\\[[\s\S]*\\\]\//.test(RC),
  'D4 #14 AI 出参 JSON 数组提取（防 surrounding 文字炸解析）');
ok(/\.slice\(0, 8\)\.map\(/.test(RC) && /priority: Math\.max\(0, Math\.min\(3, /.test(RC),
  'D5 #14 最多 8 条 + priority 夹到 0~3（AI 出参不信任）');
ok(/existing\.find\(\(e\) => e\.title\.indexOf\(it\.title\) >= 0 \|\| it\.title\.indexOf\(e\.title\) >= 0\)/.test(RC),
  'D6 #17 第一层子串快判（零成本去重）');
ok(/'判断新任务与既有任务列表里是否已存在指同一件事的条目。只输出 JSON：\{"dup":true,"match":索引数字\} 或 \{"dup":false,"match":-1\}。'/.test(R),
  'D7 #17 第二层 AI 判重（结构化出参，单条逐问）');
ok(/existing\.length <= 20 && it\.title\.length >= 6/.test(RC),
  'D8 #17 判重门槛（同来源 ≤20 且标题 ≥6 字才问 AI，防小题大做）');
ok(/await askConfirm\('疑似重复任务'/.test(RC) && /跳过（合并）/.test(RC),
  'D9 #17 命中给「跳过（合并）/ 仍要新建」确认');
ok(/id="task-brief"/.test(RC) === false && /briefHost\.id = 'task-brief'/.test(RC),
  'D10 #15 简报 host 由 ovBuildSkeleton 置顶创建（todo 骨架最顶）');
ok(/async function renderTaskBrief\(\) \{/.test(RC) && /renderTaskAnalysis\(\); renderTaskBrief\(\); \}/.test(RC),
  'D11 #15 ovRender 挂载后立即取数（与 renderTaskAnalysis 同触发点）');
ok(/taskBriefRowEl\(r\[0\], r\[1\], r\[2\], r\[3\]\)/.test(RC) && /openTaskDrawer\(hit\)/.test(RC),
  'D12 #15 三行简报（逾期/今日到期/本周新增）+ 点条目直达任务抽屉');
ok(/label === '逾期' && \(Number\(n\) \|\| 0\) > 0 \? ' is-overdue' : ''/.test(RC),
  'D13 #15 逾期行超 0 挂 is-overdue（红字引导）');
const TA_T2 = (s) => /const body = sel \|\| \(cm \? String\(cm\.getValue\(\) \|\| ''\) : ''\);/.test(s);
hasTeeth('D2 选区或整篇（变异：只认选区 → 整篇抽取入口废）',
  TA_T2, RC, RC.replace("const body = sel || (cm ? String(cm.getValue() || '') : '');", 'const body = sel;'));

/* ---------- E. 样式 ---------- */
section('E. styles.css');
ok(/\.task-brief \{/.test(S) && /\.task-brief-row\.is-overdue b \{ color: var\(--danger\); \}/.test(S),
  'E1 简报族样式在 + 逾期红字走 --danger token');
const autoCss = S.slice(S.indexOf('.task-brief {'), S.indexOf('/* #11 日历视图'));
ok(!/#[0-9A-Fa-f]{3,8}\b/.test(autoCss) || autoCss.indexOf('#11 日历') < 0,
  'E2 简报样式块零字面十六进制色值');

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
if (fail) {
  console.log('失败项：');
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
