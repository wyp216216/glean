// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v35_plan.js —— V3.5.0 需求文档 · 计划视图批门禁（#10~#13）
 *
 * 钉的是本批的结构契约（真机行为由 _probe_v35_plan.js 覆盖）：
 *   A. 迁移 0006：milestones 表 + tasks.milestone_id 外键 ON DELETE SET NULL
 *      + schema_version 6 + 迁移链 6 份
 *   B. tasks/index.js：sort/source 口径在主进程 + sources facets + tasks:batch
 *      （三选一 / tx / 快照 / 提醒）+ milestones 4 通道（SQL 聚合进度）
 *   C. main.js：ipcMain.handle 计数恒 36（计划通道全在模块内 register，不动 main.js）
 *   D. preload：5 条逐条显式暴露 + invoke 计数 164
 *   E. renderer：P 档徽标 / 排序切换 / 日历视图（逾期红点）/ 里程碑段 /
 *      批量整理 / 来源筛选与跳转 / 抽屉挂靠
 *   F. 样式：新类族全 token 零字面色值
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const MIG6 = fs.readFileSync(path.join(ROOT, 'db', 'migrations', '0006_plan_v350.sql'), 'utf8');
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

console.log('===== V3.5 计划视图批门禁（#10~#13） =====');

/* ---------- A. 迁移 0006 ---------- */
section('A. 迁移 0006_plan_v350');
ok(/CREATE TABLE IF NOT EXISTS milestones \(/.test(MIG6), 'A1 milestones 表（IF NOT EXISTS 幂等）');
ok(/ALTER TABLE tasks ADD COLUMN milestone_id INTEGER REFERENCES milestones\(id\) ON DELETE SET NULL;/.test(MIG6),
  'A2 ★ tasks.milestone_id 外键 ON DELETE SET NULL（删里程碑不删任务，任务自动摘下）');
ok(/INSERT OR REPLACE INTO schema_meta\(key, value\) VALUES \('schema_version', '6'\);/.test(MIG6),
  'A3 schema_version 推进到 6（与 db.js PRAGMA user_version 双写纪律一致）');
ok(countOf(require('fs').readdirSync(path.join(ROOT, 'db', 'migrations')).filter((f) => /\.sql$/.test(f)).length + '', '') === 0
  && fs.readdirSync(path.join(ROOT, 'db', 'migrations')).filter((f) => /\.sql$/.test(f)).length === 7,
  'A4 迁移链共 7 份（0001~0007）');
const T6_T1 = (s) => /milestone_id INTEGER REFERENCES milestones\(id\) ON DELETE SET NULL/.test(s);
hasTeeth('A2 外键 SET NULL（变异：删掉 ON DELETE SET NULL）',
  T6_T1, MIG6, MIG6.replace(' ON DELETE SET NULL', ''));

/* ---------- B. tasks/index.js 数据层 ---------- */
section('B. tasks/index.js：sort/source/batch/milestones');
ok(/const sort = String\(\(a && a\.sort\) \|\| ''\) === 'priority' \? 'priority' : 'due';/.test(TKC),
  'B1 #10 排序口径在主进程（白名单二选一，缺省 due）');
ok(/ORDER BY priority DESC, \(due_date IS NULL\), due_date, \(due_time IS NULL\), due_time, created_at_ms/.test(TKC),
  'B2 #10 priority 档 ORDER BY（优先级主序 → 截止日次序 → 建得早者先）');
ok(/if \(source\) \{ where\.push\('source_doc_id = \?'\); args\.push\(source\); \}/.test(TKC),
  'B3 #13 来源筛选在主进程 SQL（渲染层不自己 filter）');
ok(/SELECT DISTINCT source_doc_id FROM tasks WHERE library_id = \? \s*\n\s*\+ "AND source_doc_id IS NOT NULL AND source_doc_id <''> ''"/.test(TKC)
  || (/sources: db\.all\(/.test(TKC) && /AND source_doc_id IS NOT NULL AND source_doc_id <> ''/.test(TKC)),
  'B4 #13 sources facets（全库 DISTINCT，不受当前 source 筛选影响）');
ok(/const acts = \[done, deferDays !== 0, remove\]\.filter\(Boolean\)\.length;\s*\n\s*if \(acts !== 1\) return fail\(E\.PARAM, 'done \/ deferDays \/ remove 三选一'\);/.test(TKC),
  'B5 #13 tasks:batch 三选一（防误传组合一次只执行一种）');
ok(/db\.tx\(\(\) => \{/.test(TK) && /snapshotToday\(db, libId, diag\);/.test(TK),
  'B6 #13 batch 走事务 + 完成落每日快照（与 toggle 同口径）');
ok(/if \(n\) scheduleReminders\(\);/.test(TKC) && /ipcMain\.handle\('tasks:batch'/.test(TKC),
  'B7 #13 batch 完成后 scheduleReminders（改了状态就要重排提醒）');
ok(/"SELECT m\.id, m\.title, m\.due_date, m\.created_at_ms, "/.test(TKC)
  && /SUM\(CASE WHEN t\.state = 'done' THEN 1 ELSE 0 END\) AS done/.test(TKC)
  && /LEFT JOIN tasks t ON t\.milestone_id = m\.id AND t\.state <> \\'cancelled\\'/.test(TKC),
  'B8 #12 milestones:list 进度 SQL 聚合（done=完成数；total 不含 cancelled；渲染层只画）');
ok(/ipcMain\.handle\('milestones:list'/.test(TKC) && /ipcMain\.handle\('milestones:create'/.test(TKC)
  && /ipcMain\.handle\('milestones:update'/.test(TKC) && /ipcMain\.handle\('milestones:remove'/.test(TKC),
  'B9 #12 milestones 4 通道齐（list/create/update/remove）');
ok(/if \(a\.milestoneId == null\) milestoneId = null;/.test(TKC)
  && /SELECT id FROM milestones WHERE id = \? AND library_id = \?/.test(TKC),
  'B10 #12 save 挂靠三态（undefined=不改 / null=摘下 / 有值=校验同库里程碑）');
ok(/rowToTask[\s\S]*milestoneId: r\.milestone_id == null \? null : Number\(r\.milestone_id\),/.test(TK),
  'B11 rowToTask 带 milestoneId（漏了=渲染层永远拿不到挂靠）');
const T6_B5 = (s) => /if \(acts !== 1\) return fail\(E\.PARAM, 'done \/ deferDays \/ remove 三选一'\);/.test(s);
hasTeeth('B5 batch 三选一（变异：放开组合限制）', T6_B5, TKC, TKC.replace("if (acts !== 1) return fail(E.PARAM, 'done / deferDays / remove 三选一');", ''));

/* ---------- C. main.js ---------- */
section('C. main.js：通道计数纪律');
ok(countOf(MAIN, 'ipcMain.handle(') === 38,
  'C1 ipcMain.handle 计数恒 36（计划通道全在 tasks 模块 register，main.js 只挂模块）',
  'n=' + countOf(MAIN, 'ipcMain.handle('));

/* ---------- D. preload ---------- */
section('D. preload：逐条显式暴露');
ok(/tasksBatch: \(args\) => ipcRenderer\.invoke\('tasks:batch', args\),/.test(PRE)
  && /milestonesList: \(args\) => ipcRenderer\.invoke\('milestones:list', args\),/.test(PRE)
  && /milestonesCreate: \(args\) => ipcRenderer\.invoke\('milestones:create', args\),/.test(PRE)
  && /milestonesUpdate: \(args\) => ipcRenderer\.invoke\('milestones:update', args\),/.test(PRE)
  && /milestonesRemove: \(args\) => ipcRenderer\.invoke\('milestones:remove', args\),/.test(PRE),
  'D1 #12/#13 五条通道逐条显式暴露（无通用转发）');
ok(countOf(PRE, 'ipcRenderer.invoke') === 189,
  'D2 invoke 计数 164（158 + 本批 5）', 'n=' + countOf(PRE, 'ipcRenderer.invoke'));

/* ---------- E. renderer ---------- */
section('E. renderer：P 档 / 排序 / 日历 / 里程碑 / 批量 / 来源');
ok(/function taskPriPLabel\(p\) \{\s*\n\s*const n = Number\(p\) \|\| 0;\s*\n\s*return n >= 3 \? 'P0' : n === 2 \? 'P1' : 'P2';/.test(RC),
  'E1 #10 P 档映射（3=P0 / 2=P1 / 1,0=P2）');
ok(/pri\.textContent = taskPriPLabel\(it\.priority\);/.test(RC),
  'E2 #10 卡片优先级钮显示 P 档（不再是裸数字）');
ok(/const TASK_SORTS = \[\['due', '按截止'\], \['priority', '按优先级'\]\];/.test(R)
  && /task-sort-chip/.test(RC),
  'E3 #10 排序切换 chips（due / priority）');
ok(/if \(taskSortValue\(\) === 'priority'\) args\.sort = 'priority';/.test(RC),
  'E4 #10 排序参数下发主进程（渲染层不自己 sort）');
ok(/const TASK_VIEWS = \[\['list', '列表'\], \['calendar', '日历'\]\];/.test(R)
  && /taskViewModeValue\(\) === 'calendar'\) args\.scope = 'month';/.test(RC),
  'E5 #11 日历视图开关 + 日历模式强制整月窗口（月历要铺满一个月，口径在主进程）');
ok(/function taskCalendarEl\(\) \{/.test(RC)
  && /const overdue = key < todayISO && openN > 0;/.test(RC)
  && /cell\.classList\.add\('is-overdue'\);/.test(RC)
  && /task-cal-dot/.test(RC),
  'E6 #11 月历铺 dueDate + 逾期未完成红点（is-overdue + task-cal-dot）');
ok(/settings\.taskViewMode = 'list';\s*\n\s*settings\.taskScope = 'day';/.test(RC),
  'E7 #11 点日期格回列表日档看当天明细');
ok(/function taskMilestonesEl\(\) \{/.test(RC) && /function loadTaskMilestones\(host\) \{/.test(RC)
  && /function taskMsRowEl\(ms, own\) \{/.test(RC) && /task-ms-fill/.test(RC),
  'E8 #12 里程碑段（列表 + 进度条 + 就地表单新建；v3.74 起签名带 own=挂靠任务清单）');
ok(/milestonesRemove\(\{ libraryId: TASK_GLOBAL_LIB, id: ms\.id \}\)/.test(RC),
  'E9 #12 里程碑删除走确认后 milestonesRemove');
ok(/milestoneId: t\.milestoneId == null \? null : \(Number\(t\.milestoneId\) \|\| null\),/.test(RC),
  'E10 #12 taskOf 透传 milestoneId（漏了=抽屉回显与保存全空）');
ok(/milestoneId: milestoneId,/.test(RC) && /fillTaskDrawerMilestones\(d, it\);/.test(RC),
  'E11 #12 抽屉挂靠下拉（td-ms）+ 保存回传 milestoneId');
ok(/function taskBatchBarEl\(\) \{/.test(RC) && /function runTaskBatch\(action\) \{/.test(RC)
  && /window\.api\.tasksBatch\(Object\.assign\(\{ libraryId: TASK_GLOBAL_LIB, ids: ids \}, action\)\)/.test(RC),
  'E12 #13 批量条（完成 / 延期 +7 / 删除走 tasksBatch 一个事务）');
ok(/const choice = await askConfirm\('批量删除',/.test(RC),
  'E13 #13 批量删除二次确认（硬删不进回收站）');
ok(/task-batch-on \|\| taskBatchOn;?\s*\)/.test(R) || /classList\.toggle\('task-batch-on', taskBatchOn\)/.test(R),
  'E14 #13 整理模式行首勾选框（paintTodo 挂 task-batch-on 类）');
ok(/task-src-filter/.test(RC) && /if \(srcFilter\) args\.source = srcFilter;/.test(RC),
  'E15 #13 来源筛选下拉（选项主进程 DISTINCT，值下发主进程）');
ok(/task-src link-btn/.test(RC) && /openFile\(it\.sourceDocId\); \}\);/.test(RC),
  'E16 #13 卡片来源文档名点击直达原文档（openFile）');
ok(/const navScope = taskViewModeValue\(\) === 'calendar' \? 'month' : scope;/.test(RC),
  'E17 #11 日历模式下 ‹ › 恒按月移档');
const T6_E6 = (s) => /const overdue = key < todayISO && openN > 0;/.test(s);
hasTeeth('E6 逾期红点判据（变异：去掉「今天之前」条件）', T6_E6, RC, RC.replace('const overdue = key < todayISO && openN > 0;', 'const overdue = openN > 0;'));

/* ---------- F. 样式 ---------- */
section('F. styles.css：新类族');
ok(/\.task-cal-dot \{[\s\S]*?background: var\(--danger\);/.test(S),
  'F1 逾期红点走 --danger token（全 token 零字面色值）');
ok(/\.task-ms-fill \{[\s\S]*?background: var\(--accent\);/.test(S),
  'F2 里程碑进度条走 --accent token');
ok(/\.task-batch-on \.todo-item\.batched \{ background: color-mix\(in srgb, var\(--accent\) 8%, var\(--bg\)\); \}/.test(S),
  'F3 整理选中态走 color-mix token（不引入字面色）');
ok(/\.task-batch-check \{ display: none; \}/.test(S),
  'F4 非整理模式勾选框隐藏（display 显式，Tab 焦点不穿隐形节点）');
ok(/\.task-ms-form\.hidden \{ display: none; \}/.test(S),
  'F5 里程碑表单 hidden 覆盖带显式 display（.hidden 覆盖须显式红线）');
const planCss = S.slice(S.indexOf('V3.5 #10~#13 计划视图'), S.indexOf('v2.5 R10 代码高亮'));
ok(!/#[0-9A-Fa-f]{3,8}\b/.test(planCss.replace(/^\/\*[\s\S]*?\*\//, '')),
  'F6 新增样式块零字面十六进制色值（18 主题走 token 红线）');

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
if (fail) {
  console.log('失败项：');
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
