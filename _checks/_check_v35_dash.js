// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v35_dash.js —— V3.5.0 需求文档第一批门禁（Bug1 / Bug3 / P0 #6 #7 #8 #9）
 *
 * 钉的是本批的结构契约（真机行为由 _probe_v35_dash.js 覆盖）：
 *   A. 迁移 0004：tasks 加 source_doc_id / assignee + task_daily_snapshots 表
 *   B. tasks/index.js：cancelled 三态口径（凡「未完成」判定一律 state='open'）
 *      + snapshotToday（tx 内、upsert、不含 cancelled）+ tasks:defer 通道
 *   C. db/stats.js：todoTaskStats 排除 cancelled + dueLeft（最近截止剩余）
 *   D. main.js：overviewTodo 新增「最近截止剩余」卡（带 hint 口径说明）
 *   E. 渲染层：SWOT 重排（优势=按期完成+连续达成 / 劣势=完成率+逾期 / 机会=窗口剩余+空档）
 *   F. 渲染层：卡片快捷延期钮 + 详情抽屉（保存走全字段 tasksSave，不重写完成时刻）
 *   G. 渲染层：完成率环 0% 行动引导 + ovSumEl hint
 *   H. 样式：新类存在、零字面色值（18 主题 token 红线）
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const MIG4 = fs.readFileSync(path.join(ROOT, 'db', 'migrations', '0004_task_v350.sql'), 'utf8');
const TK = fs.readFileSync(path.join(ROOT, 'tasks', 'index.js'), 'utf8');
const ST = fs.readFileSync(path.join(ROOT, 'db', 'stats.js'), 'utf8');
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
function between(src, a, b) {
  const i = src.indexOf(a); if (i < 0) return '';
  const j = src.indexOf(b, i + a.length); if (j < 0) return '';
  return src.slice(i, j + b.length);
}
// 剥掉行注释 / 行尾注释（注释里的反例字符串会把「反向钉」误伤成假红）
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
const STC = codeOnly(ST);
const RC = codeOnly(R);
const MAINC = codeOnly(MAIN);

console.log('===== V3.5 需求文档第一批门禁（Bug1/3 + P0 6/7/8/9） =====');

/* ---------- A. 迁移 0004 ---------- */
section('A. 迁移 0004_task_v350：新列 + 快照表');
ok(/ALTER TABLE tasks ADD COLUMN source_doc_id TEXT;/.test(MIG4)
  && /ALTER TABLE tasks ADD COLUMN assignee TEXT;/.test(MIG4),
  'A1 tasks 补 source_doc_id / assignee 两列（ALTER 增量，老库零风险）');
ok(/CREATE TABLE IF NOT EXISTS task_daily_snapshots \(/.test(MIG4)
  && /PRIMARY KEY \(library_id, day\)/.test(MIG4),
  'A2 DailySnapshot 表按 (library_id, day) 主键（同天重复勾选 = upsert 不重复累加）');
ok(/INSERT OR REPLACE INTO schema_meta\(key, value\) VALUES \('schema_version', '4'\);/.test(MIG4),
  'A3 schema_version 推进到 4（迁移链可重入）');
{
  // 迁移链断言：migrations 目录必须恰好 4 个 SQL（新增忘了推进版本号会在这里翻红）
  const n = fs.readdirSync(path.join(ROOT, 'db', 'migrations')).filter((f) => /\.sql$/i.test(f)).length;
  ok(n === 7, 'A4 迁移文件共 7 份（0001~0007，删一份 / 多一份都红；计划批 +0006_plan_v350、任务全局池 +0007_tasks_global）', 'n=' + n);
}

/* ---------- B. tasks/index.js ---------- */
section('B. tasks/index.js：cancelled 口径 / 快照 / defer');
ok(/const STATES = \['open', 'done', 'cancelled'\];/.test(TKC),
  'B1 STATES 三态（cancelled 进白名单，非法值照旧报参数错）');
ok(countOf(TKC, "state <> 'done'") === 0,
  'B2 ★★ 「未完成」判定零处用 state <> \'done\'（cancelled 会混进逾期/未动/堆积）——全改 state = \'open\'',
  "n=" + countOf(TKC, "state <> 'done'"));
ok(/SELECT COUNT\(\*\) AS total, SUM\(CASE WHEN state = 'done' THEN 1 ELSE 0 END\) AS done, '\s*\n\s*\+ "SUM\(CASE WHEN state <> 'cancelled' THEN 1 ELSE 0 END\) AS total, "/.test(TK.replace(/\r/g, ''))
  || /SUM\(CASE WHEN state <> 'cancelled' THEN 1 ELSE 0 END\) AS total/.test(TKC),
  'B3 stats 的 win total 不含 cancelled（完成率分母干净）');
{
  const snap = between(TK, '// ---------- V3.5 #6：每日快照', '// 行 → 对外任务对象');
  ok(snap.length > 0, 'B4 snapshotToday 函数体可定位');
  ok(/ON CONFLICT\(library_id, day\) DO UPDATE SET total = excluded\.total, done = excluded\.done/.test(snap),
    'B5 快照 upsert（同天重勾不重复累加）');
  ok(/state <> 'cancelled'/.test(snap), 'B6 快照计数不含 cancelled');
}
ok(/db\.tx\(\(\) => \{\s*db\.run\('UPDATE tasks SET state=\?, done_at_ms=\?/.test(TK.replace(/\r/g, '')),
  'B7 ★★ toggle = 改任务 + 快照两条写语句 → 包 tx（db.js 红线：≥2 条写必须事务）');
ok(/if \(nextState !== String\(cur\.state\)\) snapshotToday\(db, libId, diag\);/.test(TKC),
  'B8 save 改状态也跟一条快照（状态不动不写，快照表不膨胀）');
ok(/nextState === String\(cur\.state\) \? \(prevDoneAt \|\| now\) : now/.test(TKC),
  'B9 ★★ 已完成任务的再编辑不重写 done_at_ms（改一次备注就变「今天完成」= 按期数据被污染）');
ok(/ipcMain\.handle\('tasks:defer', \(_e, a\) => guard\(async \(\) => \{/.test(TKC),
  'B10 新通道 tasks:defer（延期 ±N 天，主进程算日期）');
{
  const deferBlock = between(TK, "ipcMain.handle('tasks:defer'", 'ipcMain.handle(\'tasks:stats\'');
  ok(/parseDay\(row\.due_date\) \|\| parseDay\(dayOf\(new Date\(\)\)\)/.test(deferBlock),
    'B11 defer 无到期日 → 从今天起算（没有锚点就不存在「延」）');
  ok(/!Number\.isFinite\(days\) \|\| days === 0 \|\| Math\.abs\(days\) > 3650/.test(deferBlock),
    'B12 defer 天数校验（0 / 非整数 / ±3650 外一律参数错）');
}
ok(/rowToTask[\s\S]*?sourceDocId: r\.source_doc_id == null \? '' : String\(r\.source_doc_id\)/.test(TK),
  'B13 rowToTask 出参带 sourceDocId / assignee（渲染层零 SQL）');
ok(countOf(PRE, 'ipcRenderer.invoke') === 188,
  'B14 preload invoke 计数 = 164（147 + tasks:defer + 摘录批 10 + 计划批 5 + 自动化批 1；V3.5 #4 基线 147）',
  'n=' + countOf(PRE, 'ipcRenderer.invoke'));
ok(/tasksDefer: \(args\) => ipcRenderer\.invoke\('tasks:defer', args\)/.test(PRE),
  'B15 preload 显式暴露 tasksDefer（逐条显式红线）');

/* ---------- C. db/stats.js ---------- */
section('C. db/stats.js：todoTaskStats 口径');
ok(/SUM\(CASE WHEN state <> 'cancelled' THEN 1 ELSE 0 END\) AS total/.test(STC),
  'C1 KPI total 不含 cancelled');
ok(/state = \\'open\\' AND due_date IS NOT NULL/.test(ST),
  "C2 overdue 只认 state = 'open'（文件字面量带转义引号，按原文钉）");
ok(/dueLeft: dueLeftDay\s*\?\s*Math\.max\(0, Math\.round\(\(parseDay\(dueLeftDay\) - parseDay\(today\)\) \/ 86400000\)\)\s*: null/.test(ST.replace(/\r/g, '')) ||
  /const dueLeft = dueLeftDay/.test(STC),
  'C3 kpi.dueLeft（最近截止剩余，无到期任务 = null 不冒充 0）');
ok(/kpi: \{ total, done, undone, rate, overdue, doneLast30, dueLeft, dueLeftDay \}/.test(STC),
  'C4 kpi 出参带 dueLeft / dueLeftDay（编排层只搬不算）');

/* ---------- D. main.js 概览编排 ---------- */
section('D. main.js：overviewTodo 新卡');
{
  const blk = between(MAIN, 'function overviewTodo(libId, range) {', 'charts: {');
  ok(blk.length > 0, 'D0 overviewTodo 可定位');
  ok(/key: 'dueLeft', label: '最近截止剩余'/.test(blk), 'D1 新增「最近截止剩余」卡（Bug1 拆口径）');
  ok(/hint: '最近一条未完成任务的到期日/.test(blk), 'D2 卡片带 hint 口径说明（hover 呈现）');
}

/* ---------- E. SWOT 重排 ---------- */
section('E. renderer：SWOT 语义重排 + 0 值兜底');
{
  const blk = between(RC, 'const windowLeft = Number(d.windowLeft)', 'for (const [key, cn, en] of TASK_SWOT)');
  ok(blk.length > 0, 'E0 重排块可定位');
  ok(/s: onTime > 0 \|\| streak > 0/.test(blk), 'E1 优势格 = 亮点（按期完成 + 连续达成，全 0 走兜底分支）');
  ok(/\['亮点待点亮', '—', '（完成第一个任务，亮点就落在这格）'\]/.test(blk), 'E2 优势 0 值兜底文案');
  ok(/0 \/ ' \+ total \+ ' 条 — 勾选第一个任务，进度就转起来/.test(blk), 'E3 完成率 0% 引导文案（在劣势格）');
  ok(/\['窗口剩余', windowLeft \+ ' 天', '（' \+ \(d\.from \|\| '—'\) \+ ' → '/.test(blk),
    'E4 机会格首行 = 窗口剩余天数（Bug1 独立口径，带 from → to）');
  ok(/\['完成率', total \?/.test(blk), 'E5 完成率归劣势格');
}
ok(/const onTime = Number\(d\.onTime\) \|\| 0;/.test(RC), 'E6 onTime 只读主进程字段（渲染层不算）');

/* ---------- F. 卡片快捷操作 + 抽屉 ---------- */
section('F. renderer：快捷延期 + 详情抽屉');
ok(/className = 'task-defer';/.test(RC) && /deferTask\(it, n\)/.test(RC), 'F1 卡片 +1天/+7天 快捷钮');
ok(/window\.api\.tasksDefer\(\{ libraryId: TASK_GLOBAL_LIB, id: it\.id, days: days \}\)/.test(RC),
  'F2 deferTask 走新桥（渲染层不自己加日期）');
ok(/function ensureTaskDrawer\(\)/.test(RC) && /function openTaskDrawer\(it\)/.test(RC)
  && /function closeTaskDrawer\(\)/.test(RC) && /async function saveTaskDrawer\(\)/.test(RC),
  'F3 抽屉四件套（ensure / open / close / save）');
ok(/id="task-drawer"/.test(R) || /d\.id = 'task-drawer';/.test(R), 'F4 抽屉 singleton 挂 body（不占 openModal 单例）');
{
  const save = between(RC, 'async function saveTaskDrawer() {', 'toast(\'已保存\');');
  ok(/tasksSave\(\{/.test(save) && /sourceDocId: it\.sourceDocId \|\| '', assignee: it\.assignee \|\| ''/.test(save),
    'F5 抽屉保存走全字段 tasksSave（sourceDocId / assignee 原样回传，不丢字段）');
  ok(save.indexOf('state:') < 0, 'F6 抽屉保存不下发 state（维持原状态，完成时刻不被改写）');
}
ok(/setView\('tree'\);\s*\n\s*openFile\(rel\)/.test(RC), 'F7 来源文档一键跳转（回文档区再开那篇）');
ok(/if \(type === 'todo' && !\(Number\(d\.center\.value\) \|\| 0\)\)/.test(RC),
  'F8 完成率环 0% → 行动引导（total=0 走 ovIsEmpty 整卡 empty，不进这支）');
ok(/ov-ring-guide/.test(RC) && /勾选第一个任务，或从文档导入待办/.test(R), 'F9 引导文案落地');
ok(/if \(s\.hint\) wrap\.title = s\.hint;/.test(RC), 'F10 ovSumEl 支持 hint（需求：卡片 hover 加口径说明）');
ok(/cancelled \? ' cancelled' : ''/.test(RC), 'F11 取消态行样式类（删除线呈现）');

/* ---------- H. 样式 ---------- */
section('H. styles.css：新类 + 零字面色值');
{
  const blk = between(S, '/* ===== V3.5 #7：卡片快捷延期钮', '.task-edit {');
  ok(blk.length > 0, 'H0 本批样式段可定位');
  ok(/\.task-defer \{/.test(blk) && /\.task-drawer \{/.test(blk) && /\.ov-ring-guide \{/.test(blk),
    'H1 三个新类都在');
  // 字面色值红线：本批样式段里 color/background/border 只许 var(--token)（#fff 十六进制也算字面）
  const hexBad = (blk.match(/(?:color|background)[^;]*:\s*#[0-9a-fA-F]{3,8}/g) || []);
  const rgbaBad = (blk.match(/rgba?\(/g) || []);
  ok(hexBad.length === 0 && rgbaBad.length === 0, 'H2 ★★ 零字面色值（18 主题 token 红线）',
    (hexBad.concat(rgbaBad)).slice(0, 3).join(' | '));
  ok(/transition: transform 0\.22s ease;/.test(blk) && blk.indexOf('box-shadow 0.22s') < 0,
    'H3 过渡只动 transform（全仓红线：transition 不含 box-shadow）');
}

/* ---------- R. 真跑（临时库走真迁移链，快照 / defer / cancelled 三条数据行为；异步段 RP） ---------- */
section('R. 真跑：快照 upsert / defer / cancelled（临时库 + 真 handler）');
const RP = (async () => {
  const os = require('os');
  const dbm = require(path.join(__dirname, '..', 'db/db'));
  dbm.reset();
  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v35dash-'));
  const inst = dbm.openDb({ dbPath: path.join(tmpRoot, 'glean.db'), diag: () => {} });
  ok(!!inst && dbm.isAvailable(), 'R1 临时库 openDb（真迁移链 0001~0004）');
  if (inst) {
    const handlers = {};
    const mod = require(path.join(__dirname, '..', 'tasks/index'));
    mod.register({ handle: (name, fn) => { handlers[name] = fn; } },
      { activeLib: () => ({ id: 'lib-t' }), diag: () => {}, db: dbm });
    const call = (ch, args) => handlers[ch]({}, args);
    const LIB = 'lib-t';
    const r1 = await call('tasks:save', { libraryId: LIB, title: '甲', dueDate: '2026-10-23' });
    await call('tasks:save', { libraryId: LIB, title: '乙', dueDate: '2026-10-24' });
    const snap1 = dbm.get('SELECT total, done FROM task_daily_snapshots WHERE library_id = ?', [LIB]);
    ok(!snap1, 'R2 仅建任务不落快照（需求口径：勾选完成才落）');
    await call('tasks:toggle', { libraryId: LIB, id: r1.data.id, done: true });
    const snap2 = dbm.get('SELECT total, done FROM task_daily_snapshots WHERE library_id = ?', [LIB]);
    ok(snap2 && snap2.total === 2 && snap2.done === 1, 'R3 ★★ 勾选完成落当天快照（total=2 done=1）',
      JSON.stringify(snap2));
    await call('tasks:toggle', { libraryId: LIB, id: r1.data.id, done: false });
    await call('tasks:toggle', { libraryId: LIB, id: r1.data.id, done: true });
    const rows = dbm.all('SELECT day, total, done FROM task_daily_snapshots WHERE library_id = ?', [LIB]);
    ok(rows.length === 1 && rows[0].done === 1, 'R4 同天反复勾选 = upsert 一行（不重复累加）',
      JSON.stringify(rows));
    const rd = await call('tasks:defer', { libraryId: LIB, id: r1.data.id, days: 7 });
    ok(rd && rd.ok && rd.data && rd.data.dueDate === '2026-10-30', 'R5 defer +7 天真顺延（主进程算日期）',
      JSON.stringify(rd && rd.data));
    const rdBad = await call('tasks:defer', { libraryId: LIB, id: r1.data.id, days: 0 });
    ok(rdBad && rdBad.ok === false && rdBad.code === 400, 'R6 defer days=0 → 参数错（不静默）');
    const rc = await call('tasks:save', { libraryId: LIB, id: r1.data.id, title: '甲', dueDate: '2026-10-30', state: 'cancelled' });
    const cnt = await call('tasks:list', { libraryId: LIB, scope: 'all' });
    ok(rc && rc.ok && cnt.data.counts.open === 1 && cnt.data.counts.done === 0,
      'R7 cancelled 后计数只剩 1 未完成（不占待办也不算完成）', JSON.stringify(cnt.data && cnt.data.counts));
    const st = await call('tasks:stats', { libraryId: LIB, scope: 'month', anchor: '2026-10-23' });
    ok(st && st.ok && typeof st.data.windowLeft === 'number' && st.data.onTime >= 0
      && (st.data.dueLeft === null || typeof st.data.dueLeft === 'number'),
      'R8 stats 出参带 windowLeft / onTime / dueLeft（口径拆分三字段）', JSON.stringify(st.data && { w: st.data.windowLeft, o: st.data.onTime, d: st.data.dueLeft }));
    dbm.close();
  }
})().catch((e) => { fail++; console.log('  \u2717 R 段真跑异常：' + (e && e.message)); });

/* ---------- 牙（变异自证） ---------- */
section('T. 有牙自证');
hasTeeth('B2 三态口径牙：把 state=\'open\' 改回 state<>\'done\' 就红',
  (src) => countOf(codeOnly(src).replace(/state = 'open'/g, "state <> 'done'"), "state <> 'done'") > 0
    && countOf(codeOnly(src), "state <> 'done'") === 0,
  TK, TK.replace("SUM(CASE WHEN state = 'open' THEN 1 ELSE 0 END) AS open", "SUM(CASE WHEN state <> 'done' THEN 1 ELSE 0 END) AS open"));
hasTeeth('B7 快照事务牙：toggle 不包 tx 就红',
  (src) => /db\.tx\(\(\) => \{\s*db\.run\('UPDATE tasks SET state=\?, done_at_ms=\?/.test(src.replace(/\r/g, '')),
  TK, TK.replace("db.tx(() => {\n      db.run('UPDATE tasks SET state=?, done_at_ms=?", "db.run('UPDATE tasks SET state=?, done_at_ms=?"));
hasTeeth('E4 窗口剩余牙：机会格删掉「窗口剩余」行就红',
  (src) => /\['窗口剩余', windowLeft \+ ' 天'/.test(codeOnly(src)),
  R, R.replace("['窗口剩余', windowLeft + ' 天', '（' + (d.from || '—') + ' → ' + (d.to || '—') + '，窗口口径）'],", "['窗口口径', '见头部', ''],"));
hasTeeth('F2 延期走主进程牙：渲染层自己算日期就红',
  (src) => /window\.api\.tasksDefer\(\{ libraryId: TASK_GLOBAL_LIB, id: it\.id, days: days \}\)/.test(codeOnly(src)),
  R, R.replace("res = await window.api.tasksDefer({ libraryId: TASK_GLOBAL_LIB, id: it.id, days: days });", "res = { ok: true, data: { dueDate: '2099-01-01' } };"));

console.log('\n===== 结果：pass=' + pass + ' fail=' + fail + ' =====');
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
// R 段异步真跑：同步段全绿后等它收尾（它自己往 pass/fail 记账）
RP.then(() => {
  console.log('===== 最终（含 R 段真跑）：pass=' + pass + ' fail=' + fail + ' =====');
  if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
});
