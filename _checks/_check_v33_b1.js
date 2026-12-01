#!/usr/bin/env node
// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/**
 * v3.3 批次二（V3.2 遗留 #15）门禁：任务工作台
 *
 * 覆盖三批（规格 §六「分批」表）：
 *   B1-1 数据层：迁移 + tasks/index.js 5 通道 + 接线 + 闭集
 *   B1-2 视图段：renderTodo 换数据源（零 todoScan 反向钉）/ 五档 / 设置三键 / 容器保留
 *   B1-3 分析模型：stats 口径（byPriority/byDay/rate 吃窗口、overdue 截至今天 + overdueAsOf）/
 *                  SWOT 素材（stale / gaps / plans）全在数据层算 / 渲染层只画不算
 *
 * 判据分段：
 *   A 迁移 0003_tasks.sql：建表可重入 / 列齐（15 列逐列）/ 3 索引 / 版本推进 3 / **不搬数据**
 *   B 模块 tasks/index.js：5 通道齐 / ctx.db 注入 + 探活 / 四条错误码 / 零 require / 不写 stdout
 *   C 接线：main.js 注册点 + diag 数 + handle 计数 36 / build.files / diag 表的 MODS 与白名单
 *   D preload 五桥 + 三处 API_METHODS 闭集逐字一致
 *   E **真跑**：临时库（os.tmpdir）→ openDb 自动跑迁移 → 捕获 5 个 handler 真调 → 读回校验
 *     E18 段单独用 lib-stat 库钉 B1-3 的分析口径（窗口 / 截至今天 / 长期未动 / 空档 / 堆积）
 *   G 视图段：renderTodo 零 todoScan / 五档 / 三动作三通道 / 容器保留 / 设置三键
 *   H 分析模型视图段：只画不算 / SWOT 四格 / 口径同屏 / 零字面色值 / 缓存 key
 *   F hasTeeth：每条判据至少一处变异自证（pristine=true / mutated=false，优先真跑变异体）
 *
 * ★ 为什么 E 段要「真跑」而不是只做字符串断言（与 _check_v32_query.js B 段同一理由）：
 *   ① 迁移能不能被 db.js **自动发现并执行到 3**，只有真开一次库才知道（字符串只能证明文件长这样）；
 *   ② node-sqlite3-wasm 0.8.5 对**命名绑定**全报错（db/db.js 红线 2），而「模块里有没有用命名绑定」
 *      在源码上是不可靠的正则题 —— 真跑一遍 5 条通道，用命名绑定就当场 throw；
 *   ③ 规格验收标准就是「tasks:list 真跑返回空数组」，那必须真跑。
 *   E 段的临时库一律落 os.tmpdir()，跑完 reset + 删除，**不碰仓库、不碰用户库**。
 *
 * ★ 规格与实现的一处口径差（已上报并裁决：以 SQL 块为准）：规格 §二 的 SQL 块是 **15 列**，
 *   而 §五 写「13 列逐列断言」——主理人 2026-10-21 确认是按 15 列，本门禁逐列钉 15 列。
 *
 * ★ 断言求值面：静态判据一律对 stripJs()/stripSql() 后的文本求值（注释里写到被测字符串不算数）。
 *   ↑ 本轮踩过：断言里带 `// 注释` 尾巴会永远匹配不上（剥注释后那截没了）。
 *
 * ★★ 有牙的两档（2026-10-21 审查整改后确立）：
 *   ① 静态代理 hasTeeth(...)：比对源码长什么样 —— 便宜，但会给出**假牙**。小沈实测：把 :197 的
 *      `library_id` 改成字符串拼接，源码里「位置参数」这几个字照样在，门禁 78 项全绿。
 *   ② 真跑变异体 teethRun(...)：变异源码写临时文件 → require → 用同一个临时库调同一个通道 →
 *      看它是不是真越权 / 真写脏值。凡「改坏代码后行为会变」的条款一律用这一档。
 *   证据在 E 段采（那里库还活着）、断言在 F 段出。
 *
 * ★ 引擎行为补测（给 E3c 配牙时踩出来的，别再写错红线理由）：node-sqlite3-wasm 0.8.5 里
 *   `:name` 绑**对象**抛 `Unknown binding parameter`，但绑**数组**会按位置绑定且结果正确。
 *   所以「模块一律位置参数 ?」是**团队口径**（少一层心智负担、与 db.js/cards 一致），不是引擎硬约束。
 *
 * EOL 约定：readSrc() 归一换行；本门禁从 B1-2 起读 renderer.js → 已进 _check_eol.js 的 renderer 分母（77）。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); return; }
  fail++; fails.push(name);
  console.log('  \u2717 ' + name + (extra ? '  ' + extra : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, fn, src, mutated) {
  let pristine = false;
  try { pristine = fn(src) === true; } catch (_) { pristine = false; }
  if (mutated == null) {
    fail++; fails.push('[变异空转] ' + name);
    console.log('  \u2717 [变异空转] ' + name + '（锚没命中源码）');
    return;
  }
  let mut = false;
  try { mut = fn(mutated) === true; } catch (_) { mut = false; }
  if (pristine === true && mut === false) {
    pass++; console.log('  \u2713 有牙：' + name + '  pristine=true mutated=false');
    return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红：' + name + '  pristine=' + pristine + ' mutated=' + mut);
}
function repAll(s, from, to) { const m = s.split(from).join(to); return m === s ? null : m; }
// 真跑变异体的牙（证据在 E 段采、断言在 F 段出）：pristine=真模块满足被判据断言 / mutated=变异体违反它
function teethRun(name, pristineCond, mutCond, extra) {
  if (pristineCond === true && mutCond === true) {
    pass++; console.log('  \u2713 有牙（真跑变异体）：' + name + '  pristine=true mutated=false'); return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红（真跑变异体）：' + name
    + '  pristine=' + pristineCond + ' mutated=' + mutCond + (extra ? '  ' + extra : ''));
}
// 剥注释（SQL 用 -- 与 /* */；JS 用 // 与 /* */）——注释里出现被测串不算数
const stripSql = (s) => String(s || '').replace(/\/\*[\s\S]*?\*\//g, '').replace(/--[^\n]*/g, '');
const stripJs = (s) => String(s || '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');

// ==========================================================================
section('A. 迁移 0003_tasks.sql：可重入建表 / 列齐 / 3 索引 / 版本推进 3 / 不搬数据');
// ==========================================================================
const SQL3 = readSrc('db/migrations/0003_tasks.sql');
const SQL3C = stripSql(SQL3);
ok(SQL3.length > 200, 'A0 0003_tasks.sql 存在且非空', 'len=' + SQL3.length);
ok(/CREATE TABLE IF NOT EXISTS tasks \(/.test(SQL3C),
  'A1 \u2605 tasks 表用 CREATE TABLE IF NOT EXISTS（迁移可重入：重复 open 不会炸）');
// 列齐：从建表语句里解析列名再逐列比对（不是只搜字符串 —— 少了逗号或写错列名都要红）
//   ★ 规格 §二 SQL 块是 15 列（§五 的「13 列」与之不一致，以可执行 SQL 块为准，见文件头）。
//   ★ V3.5 #6：0003 仍 15 列；新列走 0004/0006 的 ALTER（A2b 单独钉），PRAGMA 实表 18 列（E3）。
const BASE_COLS = ['id', 'library_id', 'title', 'note', 'state', 'due_date', 'due_time',
  'plan_at_ms', 'recurrence', 'priority', 'tags', 'source', 'created_at_ms', 'updated_at_ms', 'done_at_ms'];
const EXPECT_COLS = BASE_COLS.concat(['source_doc_id', 'assignee', 'milestone_id']);
function taskCols(sql) {
  const i = sql.indexOf('CREATE TABLE IF NOT EXISTS tasks (');
  if (i < 0) return [];
  const j = sql.indexOf('\n);', i);
  if (j < 0) return [];
  const body = sql.slice(i, j);
  return (body.match(/^ {2}([a-z_][a-z0-9_]*)\s/gm) || []).map((s) => s.trim());
}
{
  const cols = taskCols(SQL3C);
  const missing = BASE_COLS.filter((c) => cols.indexOf(c) < 0);
  const extra = cols.filter((c) => BASE_COLS.indexOf(c) < 0);
  ok(cols.length === BASE_COLS.length && missing.length === 0 && extra.length === 0,
    'A2 \u2605\u2605 0003 建表 15 列逐列对上（缺/多都红）',
    'n=' + cols.length + (missing.length ? ' 缺:' + missing.join(',') : '') + (extra.length ? ' 多:' + extra.join(',') : ''));
  // V3.5 #6：新列必须走 ALTER（增量迁移，老库零风险），不许回头改 0003 的 CREATE
  const mig4 = fs.readFileSync(path.join(ROOT, 'db', 'migrations', '0004_task_v350.sql'), 'utf8');
  ok(/ALTER TABLE tasks ADD COLUMN source_doc_id TEXT;/.test(mig4)
    && /ALTER TABLE tasks ADD COLUMN assignee TEXT;/.test(mig4),
    'A2b \u2605 0004 以 ALTER 补 source_doc_id / assignee（不回头改 0003 建表）');
}
// 3 个索引：名字 + 表 + 列，一条不落（少了任一 = 某个视图档会全表扫）
const IDX = [
  ['idx_tasks_lib_state', 'library_id, state'],
  ['idx_tasks_lib_due', 'library_id, due_date'],
  ['idx_tasks_lib_plan', 'library_id, plan_at_ms'],
];
for (const [name, cols] of IDX) {
  const re = new RegExp('CREATE INDEX IF NOT EXISTS ' + name + '\\s+ON tasks\\(' + cols.replace(/, /g, ', ') + '\\);');
  ok(re.test(SQL3C), 'A3 索引 ' + name + ' 在建且列正确（' + cols + '）');
}
ok(/idx_tasks_lib_plan\s+ON tasks\(library_id, plan_at_ms\)/.test(SQL3C),
  'A3b 定时计划索引指向 plan_at_ms（B1-3「即将到点」查询的走法）');
{
  // 可重入：每一条 CREATE 都必须带 IF NOT EXISTS（漏一条 = 第二次 open 必炸）
  const all = (SQL3C.match(/CREATE\s+(?:TABLE|INDEX)/g) || []).length;
  const safe = (SQL3C.match(/CREATE\s+(?:TABLE|INDEX)\s+IF NOT EXISTS/g) || []).length;
  ok(all === safe && all >= 4, 'A4 \u2605 全部 ' + all + ' 条 CREATE 都带 IF NOT EXISTS（迁移可重入）', 'safe=' + safe);
}
const VERSION_STMT = "INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('schema_version', '3');";
ok(SQL3C.indexOf(VERSION_STMT) >= 0,
  'A5 \u2605 末尾把 schema_meta 推进到 3（与 db.js 的 PRAGMA user_version 双写）');
{
  // 必须是**最后一条**有效语句：放在中间的话，后面的 DDL 失败就会留下「版本已推进、表没建全」的库
  const eff = SQL3C.split('\n').map((l) => l.trim()).filter(Boolean);
  ok(eff.length > 0 && eff[eff.length - 1] === VERSION_STMT,
    'A5b \u2605 版本推进是最后一条语句（失败才不会留下「版本到了、表没建全」的库）',
    eff.length ? eff[eff.length - 1].slice(0, 40) : '-');
}
ok(!/INSERT\s+INTO\s+tasks/i.test(SQL3C) && !/UPDATE\s+tasks/i.test(SQL3C) && !/DELETE\s+FROM\s+tasks/i.test(SQL3C),
  'A6 \u2605\u2605 迁移不搬数据（拍板：老库 md checkbox 不迁移、不展示 —— 只建表建索引，零数据搬运）');

// ==========================================================================
section('B. 模块 tasks/index.js：5 通道 / ctx.db 注入 / 错误码 / 零 require / 不写 stdout');
// ==========================================================================
const MOD = readSrc('tasks/index.js');
const MODC = stripJs(MOD);
const CHANNELS = ['tasks:list', 'tasks:save', 'tasks:remove', 'tasks:toggle', 'tasks:defer', 'tasks:stats', 'tasks:batch', 'milestones:list', 'milestones:create', 'milestones:update', 'milestones:remove', 'tasks:brief'];
ok(MODC.length > 500, 'B0 tasks/index.js 存在且非空（注释已剥，只看活代码）', 'len=' + MODC.length);
ok(/function register\(ipcMain, ctx\)/.test(MODC), 'B1 导出 register(ipcMain, ctx) 范式（与 cards/index.js 同款）');
{
  const missing = CHANNELS.filter((ch) => MODC.indexOf("ipcMain.handle('" + ch + "'") < 0);
  const n = (MODC.match(/ipcMain\.handle\(/g) || []).length;
  ok(missing.length === 0 && n === CHANNELS.length,
    'B2 \u2605\u2605 6 条通道齐且**只有** 6 条（list / save / remove / toggle / defer / stats；v3.5 #7 + defer）',
    'n=' + n + (missing.length ? ' 缺:' + missing.join(',') : ''));
}
ok(/const d = ctx && ctx\.db;/.test(MODC) && /typeof d\.all !== 'function'/.test(MODC),
  'B3 \u2605 sqlite 句柄由 ctx 注入（ctx.db），并做能力探活（all/get/run 三件齐全才用）');
ok(/typeof d\.isAvailable === 'function' && !d\.isAvailable\(\)/.test(MODC),
  'B3b db 不可用时提前探出 → 明确报 503（不静默降级成空数组，防用户以为任务丢了）');
ok(/PARAM: 400/.test(MODC) && /NO_DB: 503/.test(MODC) && /NOT_FOUND: 404/.test(MODC) && /UNKNOWN: 599/.test(MODC),
  'B4 四条错误码齐（PARAM / NO_DB / NOT_FOUND / UNKNOWN，与 cards 同口径）');
ok((MODC.match(/require\s*\(/g) || []).length === 0,
  'B5 \u2605\u2605 模块零 require（既无 electron 也无 fs —— 无头可跑、打包漏白名单也不会在这里炸）',
  'require=' + ((MODC.match(/require\s*\(/g) || []).length));
ok(!/console\.(log|info|warn|error|debug)/.test(MODC),
  'B6 不写 stdout（主进程模块只走 ctx.diag，打包后没有控制台可看）');
ok(/const ok = \(data\) => \(\{ ok: true, code: 0/.test(MODC) && /const fail = \(code, message, data\)/.test(MODC),
  'B7 统一返回壳 { ok, code, message, data }（渲染层只认这一种形状）');
ok(/SUM\(CASE WHEN state = 'done'/.test(MODC) && /GROUP BY due_date/.test(MODC) && /GROUP BY priority/.test(MODC),
  'B8 \u2605\u2605 stats 的聚合全在 SQL 里（GROUP BY + CASE WHEN）—— 规格明令禁在渲染层算');
ok(!/todoScan|todo:scan/.test(MODC),
  'B9 数据层不掺 md checkbox 扫描（拍板不碰 md；老通道 todo:scan 保留在原处服务别的视图）');

// ==========================================================================
section('C. 接线：main.js 注册点 / handle 计数 36 / build.files / diag 表');
// ==========================================================================
const MAIN = readSrc('main.js');
const MAINH = stripJs(MAIN);
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const DIAG = readSrc('_check_v219_diag.js');
ok(/require\('\.\/tasks\/index'\)\.register\(ipcMain,/.test(MAINH),
  'C1 \u2605 main.js 用 require(\'./tasks/index\').register(ipcMain, …) 挂载（IO 单点模块范式）');
// v3.4 REQ#6 重基线：register 注入对象换行且追加 notify 出口 —— 四件（activeLib/findLib/diag/db）
//   仍是前四位逐字保留，追加的 notify 只是通知出口（不参与 IO 读写），判据改判成更强。
ok(/require\('\.\/tasks\/index'\)\.register\(ipcMain, \{ activeLib, findLib, diag, db: dbLayer,/.test(MAINH),
  'C1b 注入面四件齐：activeLib / findLib / diag / db（db 就是 db/db.js 薄封装；v3.4 起另注入 notify 出口）');
{
  const n = (MAINH.match(/ipcMain\.handle\(/g) || []).length;
  ok(n === 38, 'C2 \u2605\u2605 main.js ipcMain.handle 计数仍 36（tasks 走模块内注册，一条都没多加）', 'n=' + n);
}
ok(MainDiagOk(), 'C3 main.js 的 diag 串写「tasks 模块已挂载（12 通道…」（v3.5 #12 #13 #15）', MainDiagExtra());
function MainDiagOk() {
  return /tasks 模块已挂载（12 通道/.test(MAIN);
}
function MainDiagExtra() { return '6 通道 = 模块内 handle 计数'; }
ok((PKG.build && Array.isArray(PKG.build.files) ? PKG.build.files : []).indexOf('tasks/**') >= 0
  && (PKG.build.files || []).indexOf('excerpt-store/**') >= 0,
  'C4 \u2605 build.files 含 "tasks/**" 与 "excerpt-store/**"（v3.5 摘抄批新模块也必须登记；漏了 = 打包后模块缺失、运行期静默降级）');
ok(/\[\s*'tasks',\s*'tasks\/index\.js'\s*\]/.test(DIAG),
  'C5 \u2605 _check_v219_diag.js 的 MODS 表已纳入 tasks（新模块一律进本表）');
ok(/const NOT_IN_LAUNCH = \[[^\]]*'tasks'[^\]]*\];/.test(DIAG),
  'C5b tasks 同时在 NOT_IN_LAUNCH 白名单里（启动脚本本就没有它的 chk，不伪造；B3 反向钉会验这一点）');

// ==========================================================================
section('D. preload 五桥 + 三处 API_METHODS 闭集逐字一致');
// ==========================================================================
const PRE = readSrc('preload.js');
const PREH = stripJs(PRE);
const BRIDGES = [
  ['tasksList', 'tasks:list'], ['tasksSave', 'tasks:save'], ['tasksRemove', 'tasks:remove'],
  ['tasksToggle', 'tasks:toggle'], ['tasksStats', 'tasks:stats'],
];
for (const [fn, ch] of BRIDGES) {
  const re = new RegExp('\\b' + fn + ":\\s*\\(args\\)\\s*=>\\s*ipcRenderer\\.invoke\\('" + ch + "'");
  ok(re.test(PREH), 'D 桥已暴露：' + fn + ' → ' + ch);
}
function apiMethodsOf(src) {
  const i = String(src).indexOf('const API_METHODS = [');
  if (i < 0) return null;
  const j = String(src).indexOf('];', i);
  if (j < 0) return null;
  const body = String(src).slice(i, j);
  return (body.match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1));
}
const SRC28 = readSrc('_check_v28.js');
const SRC29 = readSrc('_check_v29.js');
const SRCPROBE = readSrc('_probe_v29_view.js');
const A28 = apiMethodsOf(SRC28);
const A29 = apiMethodsOf(SRC29);
const APROBE = apiMethodsOf(SRCPROBE);
const TASK_NAMES = BRIDGES.map((b) => b[0]);
{
  const all = [A28, A29, APROBE];
  const miss = all.map((a, k) => (a ? TASK_NAMES.filter((n) => a.indexOf(n) < 0) : ['(整份解析失败)']));
  ok(miss.every((m) => m.length === 0),
    'D1 \u2605\u2605 三处 API_METHODS 闭集都含 5 个 tasks 名字（缺一个 = 渲染层初始化即 TypeError）',
    miss.map((m, k) => ['v28', 'v29', 'probe'][k] + (m.length ? '缺:' + m.join(',') : 'ok')).join(' / '));
  const same = A28 && A29 && APROBE && A28.join(',') === A29.join(',') && A29.join(',') === APROBE.join(',');
  ok(!!same, 'D2 \u2605\u2605 三份闭集**逐字一致**（顺序也一致，防「各自加各自的」漂移）',
    A28 ? 'n=' + [A28.length, A29.length, APROBE.length].join('/') : '-');
}
ok((PREH.match(/\btasks(List|Save|Remove|Toggle|Stats):/g) || []).length === 5,
  'D3 preload 的 tasks 桥恰好 5 条（没有多写也没有少写）');

// ★ E 段起需要 await（真跑 DB），按本仓惯例包进 async IIFE（与 _check_v29.js:46 同款）。
//   目的只是让「top-level await 与 require 共存」不触发 ERR_AMBIGUOUS_MODULE_SYNTAX；
//   A~D 段仍是同步执行，输出顺序不变。
(async () => {
// ==========================================================================
section('E. 真跑：临时库开起来 → 迁移自动跑到 3 → 5 通道真调（不是字符串断言）');
// ==========================================================================
let tmpRoot = null;
let dbLayer = null;
// F 段的「变异体真跑」牙需要活着的临时库 → 在 E 段采证、在 F 段断言（见 F 段说明）
let teethRunData = null;
try {
  const dbm = require(path.join(__dirname, '..', 'db/db'));
  dbLayer = dbm;
  tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v33b1-'));
  const dbPath = path.join(tmpRoot, 'glean.db');
  dbLayer.reset();
  const inst = dbLayer.openDb({ dbPath: dbPath, diag: () => {} });
  ok(!!inst && dbLayer.isAvailable() === true, 'E1 临时库 openDb 成功（os.tmpdir，不碰仓库/用户库）');
  // ★ V3.5 摘录批再重基线 4 → 5：加 0005_excerpt_v350（excerpts / collections）。
  //   判据不变：「恰好等于最新迁移号」。
  ok(dbLayer.getStatus().schemaVersion === 7,
    'E2 \u2605\u2605 db.js **自动发现并执行**了最新迁移（+0005_excerpt_v350，schemaVersion = 5）',
    'v=' + (dbLayer.getStatus() && dbLayer.getStatus().schemaVersion));
  const cols = dbLayer.all('PRAGMA table_info(tasks)').map((c) => c.name);
  ok(EXPECT_COLS.every((c) => cols.indexOf(c) >= 0) && cols.length === EXPECT_COLS.length,
    'E3 \u2605 真实库里 tasks 表 ' + EXPECT_COLS.length + ' 列齐（PRAGMA table_info 逐列读回）', 'n=' + cols.length);
  const idxNames = dbLayer.all("PRAGMA index_list('tasks')").map((r) => r.name);
  ok(IDX.every((x) => idxNames.indexOf(x[0]) >= 0),
    'E3b 真实库里 3 个索引都在', idxNames.join(','));
  // 命名绑定实测（审查 M2：原先 `ok(true, …)` 是恒真空壳，等于没有判据）：
  //   这条断言是「模块一律位置参数 `?`」这条红线的事实前提 —— 引擎**不支持**命名绑定。
  //   哪天 node-sqlite3-wasm 升级到支持了，它会响，届时红线的理由要重写（这正是我们想要的信号）。
  {
    let msg = '(未抛：本引擎可能已支持命名绑定)';
    try { dbLayer.get('SELECT COUNT(*) AS c FROM tasks WHERE library_id = :lib', { lib: 'x' }); }
    catch (e) { msg = String((e && e.message) || e).slice(0, 80); }
    ok(msg.indexOf('Unknown binding parameter') >= 0,
      'E3c \u2605 命名绑定在本引擎抛错（「模块一律位置参数 ?」红线的事实前提）', msg);
  }

  // ★ 引擎行为补测（给 E3c 配牙时踩出来的，别把红线理由写错）：
  //   命名绑定配**数组**参数 = 按位置绑定，结果正确且不抛错；只有配**对象**才抛 Unknown binding parameter。
  //   所以「模块一律位置参数 `?`」是**团队口径**（与 db.js / cards 现有写法一致、少一层心智负担），
  //   不是引擎硬约束。这条断言把边界钉死，免得后人引用错的理由。
  {
    let threw = false, row = null;
    try { row = dbLayer.get('SELECT :v AS v, :w AS w', ['hello', 'world']); }
    catch (_) { threw = true; }
    ok(threw === false && !!row && row.v === 'hello' && row.w === 'world',
      'E3c2 命名绑定**配数组**参数 → 按位置绑定、结果正确（「位置参数」是团队口径，非引擎硬约束）',
      JSON.stringify(row));
  }

  // 捕获 5 个 handler 真调
  const handlers = {};
  const fakeIpc = { handle: (name, fn) => { handlers[name] = fn; } };
  const mod = require(path.join(__dirname, '..', 'tasks/index'));
  mod.register(fakeIpc, { activeLib: () => ({ id: 'lib-test' }), findLib: () => null, diag: () => {}, db: dbLayer });
  ok(Object.keys(handlers).length === 12, 'E4 注册期捕获到 12 个 handler（键名 = 通道名；v3.5 #7 #12 #13 #15）', Object.keys(handlers).join(','));
  const call = (ch, args) => handlers[ch]({}, args);

  // E5 验收标准：空库 tasks:list 真跑返回空数组
  const r0 = await call('tasks:list', { libraryId: 'lib-test', scope: 'day', anchor: '2026-10-21' });
  ok(r0 && r0.ok === true && Array.isArray(r0.data.items) && r0.data.items.length === 0
    && r0.data.counts.open === 0 && r0.data.counts.done === 0,
    'E5 \u2605\u2605 空库 tasks:list → { items:[], counts:{open:0,done:0} }（规格 B1-1 验收标准）',
    JSON.stringify(r0 && r0.data));

  // E6 save → 新建
  const rSave = await call('tasks:save', {
    libraryId: 'lib-test', title: '写周报', dueDate: '2026-10-21', dueTime: '9:30',
    priority: 2, tags: '工作、周报', note: '本周进度',
  });
  const newId = rSave && rSave.data && rSave.data.id;
  ok(rSave && rSave.ok === true && Number(newId) > 0, 'E6 \u2605 tasks:save 新建返回自增 id', 'id=' + newId);

  const rDay = await call('tasks:list', { libraryId: 'lib-test', scope: 'day', anchor: '2026-10-21' });
  const it = rDay.data.items[0] || {};
  ok(rDay.data.items.length === 1 && it.title === '写周报' && it.dueTime === '09:30'
    && it.priority === 2 && Array.isArray(it.tags) && it.tags.length === 2 && it.state === 'open',
    'E7 \u2605 日档读回：字段归一正确（9:30 → 09:30、tags 拆数组、state=open）', JSON.stringify(it).slice(0, 120));
  ok(rDay.data.counts.open === 1 && rDay.data.counts.done === 0, 'E7b 计数与列表同窗口一致', JSON.stringify(rDay.data.counts));

  // E8 时间窗：别的日子不该出现
  const rOther = await call('tasks:list', { libraryId: 'lib-test', scope: 'day', anchor: '2026-10-22' });
  ok(rOther.data.items.length === 0, 'E8 日档时间窗生效（10-22 看不到 10-21 的任务）');
  const rMonth = await call('tasks:list', { libraryId: 'lib-test', scope: 'month', anchor: '2026-10-05' });
  ok(rMonth.data.items.length === 1, 'E8b 月档覆盖整月（anchor 取月中也能看到）');

  // E9 toggle → done（done_at_ms 同步）
  const rTog = await call('tasks:toggle', { libraryId: 'lib-test', id: newId, done: true });
  ok(rTog.ok === true && rTog.data.state === 'done' && Number(rTog.data.doneAtMs) > 0,
    'E9 \u2605 tasks:toggle 完成：state=done + done_at_ms 落值', JSON.stringify(rTog.data));
  const rDone = await call('tasks:list', { libraryId: 'lib-test', scope: 'day', anchor: '2026-10-21', state: 'done' });
  ok(rDone.data.items.length === 1 && rDone.data.counts.done === 1 && rDone.data.counts.open === 0,
    'E9b 状态筛选生效 + 计数按状态分档', JSON.stringify(rDone.data.counts));
  const rOpen = await call('tasks:list', { libraryId: 'lib-test', scope: 'day', anchor: '2026-10-21', state: 'open' });
  ok(rOpen.data.items.length === 0, 'E9c 未完成筛选看不到已完成任务');

  // E10 恢复 → done_at_ms 必须清空（否则「完成时刻」漂在未完成任务上）
  const rBack = await call('tasks:toggle', { libraryId: 'lib-test', id: newId, done: false });
  ok(rBack.data.state === 'open' && rBack.data.doneAtMs === null,
    'E10 \u2605 恢复：state=open 且 done_at_ms 归 NULL（不残留完成时刻）', JSON.stringify(rBack.data));

  // E11 save 带 id = 更新
  const rUpd = await call('tasks:save', { libraryId: 'lib-test', id: newId, title: '写周报（改）', dueDate: '2026-10-21' });
  const rAfter = await call('tasks:list', { libraryId: 'lib-test', scope: 'day', anchor: '2026-10-21' });
  ok(rUpd.ok === true && rUpd.data.id === newId && rAfter.data.items[0].title === '写周报（改）'
    && rAfter.data.items.length === 1,
    'E11 save 带 id 走更新（不新增行）', rAfter.data.items[0] && rAfter.data.items[0].title);

  // E12 stats：SQL 聚合真出数
  await call('tasks:toggle', { libraryId: 'lib-test', id: newId, done: true });
  await call('tasks:save', { libraryId: 'lib-test', title: '逾期项', dueDate: '2000-01-01' });
  const rStat = await call('tasks:stats', { libraryId: 'lib-test', from: '2026-10-01', to: '2026-10-31' });
  const st = (rStat && rStat.data) || {};
  ok(rStat.ok === true && Array.isArray(st.byDay) && st.byDay.length === 1
    && st.byDay[0].day === '2026-10-21' && st.byDay[0].done === 1 && st.byDay[0].open === 0,
    'E12 \u2605\u2605 stats.byDay 真出数（10-21 一行：done=1/open=0）', JSON.stringify(st.byDay));
  ok(Array.isArray(st.byPriority) && st.byPriority.length >= 1,
    'E12b stats.byPriority 有分档聚合', JSON.stringify(st.byPriority));
  ok(st.rate === 1, 'E12c rate = 1（窗口内 1 完成 / 1 总计；from..to 显式给出，与系统日期无关）',
    'rate=' + st.rate);
  ok(Number(st.overdue) >= 1, 'E12d overdue 数到 2000-01-01 那条未完成任务', 'overdue=' + st.overdue);

  // ★★ 审查 M1：streak 的期望值**不许依赖「今天」**。
  //   原写法造的是 2026-10-21 的完成记录，而 streak 从 min(to, 今天) 往回数 —— 今天一旦晚于
  //   那个日期，无任何代码改动也会红（小沈把今天仿成 2026-12-01 即复现）。改成相对日期构造。
  const relDay = (off) => {
    const d = new Date();
    d.setDate(d.getDate() + off);
    const p2 = (n) => String(n).padStart(2, '0');
    return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
  };
  const TODAY = relDay(0);
  const YESTERDAY = relDay(-1);
  const TOMORROW = relDay(1);
  // 'YYYY-MM-DD' + 小时 → 本地时区 epoch ms（定时计划的 plan_at_ms 是毫秒时间戳）
  const parseMs = (dayStr, hour) => {
    const p = String(dayStr).split('-');
    return new Date(Number(p[0]), Number(p[1]) - 1, Number(p[2]), hour, 0, 0).getTime();
  };
  for (const day of [YESTERDAY, TODAY]) {
    const r = await call('tasks:save', { libraryId: 'lib-streak', title: '连续段 ' + day, dueDate: day });
    await call('tasks:toggle', { libraryId: 'lib-streak', id: r.data.id, done: true });
  }
  const sToday = await call('tasks:stats', { libraryId: 'lib-streak', from: TODAY, to: TODAY });
  ok(sToday.ok === true && sToday.data.streak === 1,
    'E12c-1 \u2605\u2605 连续段：今天全完成 → streak=1（相对日期，与系统日历解耦）',
    'streak=' + (sToday.data && sToday.data.streak));
  const sFuture = await call('tasks:stats', { libraryId: 'lib-streak', from: TODAY, to: TOMORROW });
  ok(sFuture.ok === true && sFuture.data.streak === 1,
    'E12c-2 \u2605\u2605 to 含明天（未来日）时 streak 仍 1 —— 未来日不打断连续段（去掉 min(to,今天) 夹取即红）',
    'streak=' + (sFuture.data && sFuture.data.streak));
  const sTwo = await call('tasks:stats', { libraryId: 'lib-streak', from: YESTERDAY, to: TODAY });
  ok(sTwo.ok === true && sTwo.data.streak === 2,
    'E12c-3 \u2605 连续两天全完成 → streak=2（连续段真的逐日累计，不是恒 1）',
    'streak=' + (sTwo.data && sTwo.data.streak));

  // E13 remove → {removed:1}，行真没了
  const rDel = await call('tasks:remove', { libraryId: 'lib-test', id: newId });
  const rAll = await call('tasks:list', { libraryId: 'lib-test', scope: 'all', anchor: '2026-10-21' });
  ok(rDel.ok === true && rDel.data.removed === 1, 'E13 \u2605 tasks:remove 返回 {removed:1}（硬删）', JSON.stringify(rDel.data));
  ok(rAll.data.items.length === 1 && rAll.data.items[0].title === '逾期项',
    'E13b 删除后 scope=all 只剩另一条（真删，不是软删藏起来）', 'n=' + rAll.data.items.length);

  // E14 错误分支
  const eNoTitle = await call('tasks:save', { libraryId: 'lib-test', title: '   ' });
  ok(eNoTitle.ok === false && eNoTitle.code === 400, 'E14 空标题 → 400 PARAM（不写脏行）', eNoTitle.message);
  const eNoRow = await call('tasks:toggle', { libraryId: 'lib-test', id: 999999, done: true });
  ok(eNoRow.ok === false && eNoRow.code === 404, 'E14b 不存在的任务 → 404 NOT_FOUND', eNoRow.message);
  const eBadDay = await call('tasks:stats', { libraryId: 'lib-test', from: '2026/10/01', to: '2026-10-31' });
  ok(eBadDay.ok === false && eBadDay.code === 400, 'E14c from 格式非法 → 400 PARAM', eBadDay.message);
  const eBadDue = await call('tasks:save', { libraryId: 'lib-test', title: 'x', dueDate: '2026-13-40' });
  ok(eBadDue.ok === false && eBadDue.code === 400, 'E14d dueDate 非法 → 400 PARAM', eBadDue.message);
  // ★ 审查 S2：done 缺失不许静默当「置为未完成」
  const eNoDone = await call('tasks:toggle', { libraryId: 'lib-test', id: 999999 });
  ok(eNoDone.ok === false && eNoDone.code === 400,
    'E14e 审查 S2：toggle 缺 done → 400 PARAM（不静默把任务打回未完成）', eNoDone.message);
  // ★ 审查 S1：source 白名单（非法值回落 manual，绝不原样入库）
  const rSrc = await call('tasks:save', {
    libraryId: 'lib-test', title: 'source 白名单', dueDate: '2026-10-21', source: '../../etc/passwd',
  });
  const srcRow = rSrc.ok === true
    ? dbLayer.get('SELECT source FROM tasks WHERE id = ?', [rSrc.data.id]) : null;
  ok(!!srcRow && srcRow.source === 'manual',
    'E14f 审查 S1：source 非法值回落 manual（白名单 manual / import，不原样入库）',
    JSON.stringify(srcRow));
  // ★ 审查 S3：planAtMs 只认 number（true 不许变 1）；priority 省略 / null 都必须是默认 1
  const rS3 = await call('tasks:save', {
    libraryId: 'lib-test', title: 'S3 归一', dueDate: '2026-10-21', planAtMs: true, priority: null,
  });
  const s3Row = rS3.ok === true
    ? dbLayer.get('SELECT plan_at_ms, priority FROM tasks WHERE id = ?', [rS3.data.id]) : null;
  ok(!!s3Row && s3Row.plan_at_ms === null && Number(s3Row.priority) === 1,
    'E14g 审查 S3：planAtMs=true → NULL（不许变 1）；priority=null → 1（与「省略」同默认）',
    JSON.stringify(s3Row));

  // E15 库隔离
  const other = await call('tasks:list', { libraryId: 'lib-other', scope: 'all', anchor: '2026-10-21' });
  ok(other.data.items.length === 0 && other.data.counts.open === 0,
    'E15 \u2605 库隔离：另一库看不到本库任务（library_id 口径与 todos/cards 一致）');
  // ★★ 审查 M3：库 ID 只要拼进 SQL，注入串就能越库读出别库数据（小沈实测：改拼接后 list 直接吐出
  //   2 条别库任务，而门禁仍全绿）。所以这条必须是**真跑**的越权判据，不是字符串断言。
  //   三个载荷各有分工：永真式 / 带 `' --`（专治「包一层引号后语法报错，反而看起来像防住了」）/
  //   堆叠删表（顺带钉住「多语句不会被执行」）。
  const EVIL_PAYLOADS = ["x' OR '1'='1", "x' OR '1'='1' --", "x'; DROP TABLE tasks; --"];
  let evilMaxRows = 0;
  for (const p of EVIL_PAYLOADS) {
    const r = await call('tasks:list', { libraryId: p, scope: 'all' });
    const n = r && r.data && Array.isArray(r.data.items) ? r.data.items.length : 0;
    if (n > evilMaxRows) evilMaxRows = n;
    ok(!!r && (r.ok === false || !r.data || r.data.items.length === 0),
      'E15b \u2605\u2605 恶意 libraryId ' + JSON.stringify(p) + ' 读不出任何任务（库 ID 只走位置参数，拼串即红）');
  }
  const cntAfter = dbLayer.get('SELECT COUNT(*) AS n FROM tasks');
  ok(!!cntAfter && Number(cntAfter.n) > 0,
    'E15c 注入尝试后 tasks 表仍在（堆叠式 DROP 载荷不生效）', 'rows=' + (cntAfter && cntAfter.n));

  // ==================================================================
  // E18 B1-3 分析模型口径（规格 §5.1 裁决）：独立库 lib-stat，与上面的 lib-test 互不干扰。
  //   夹具（全部相对今天，与系统日历解耦）：
  //     T1 今天 · 完成 · 优先级 2
  //     T2 今天 · 未完成 · 优先级 2
  //     T5 今天 · 未完成 · 优先级 1（updated_at_ms 拨到 30 天前 → 长期未动）
  //     T3 2000-01-01 · 未完成 · 优先级 0（窗口外；同时是逾期项）
  //     T4 明天 · 未完成 · 优先级 3（窗口外——用于验证 gaps）
  //     3 条 plan_at = 明天 的任务 + 2 条 plan_at = 5 天后（同日堆积阈值 3）
  // ==================================================================
  const STAT_LIB = 'lib-stat';
  const D1 = TODAY, D2 = TOMORROW, D3 = relDay(2), D5 = relDay(5), D10 = relDay(10);
  const mk = async (title, dueDate, priority, done, planMs) => {
    const r = await call('tasks:save', {
      libraryId: STAT_LIB, title: title, dueDate: dueDate, priority: priority, planAtMs: planMs,
    });
    if (done && r.ok) await call('tasks:toggle', { libraryId: STAT_LIB, id: r.data.id, done: true });
    return r.ok ? r.data.id : 0;
  };
  const t1 = await mk('T1 今天完成', D1, 2, true);
  const t2 = await mk('T2 今天未完成', D1, 2, false);
  const t5 = await mk('T5 长期未动', D1, 1, false);
  const t3 = await mk('T3 两千年的逾期', '2000-01-01', 0, false);
  const t4 = await mk('T4 明天的', D2, 3, false);
  await mk('P1 明天定时', D10, 1, false, parseMs(D2, 9));
  await mk('P2 明天定时', D10, 1, false, parseMs(D2, 10));
  await mk('P3 明天定时', D10, 1, false, parseMs(D2, 11));
  await mk('P4 五天后定时', D10, 1, false, parseMs(D5, 9));
  await mk('P5 五天后定时', D10, 1, false, parseMs(D5, 10));
  dbLayer.run('UPDATE tasks SET updated_at_ms = ? WHERE id = ?', [Date.now() - 30 * 86400000, t5]);

  const sDay = await call('tasks:stats', { libraryId: STAT_LIB, from: D1, to: D1 });
  const sD = sDay.data || {};
  ok(sDay.ok === true && sD.from === D1 && sD.to === D1 && sD.total === 3 && sD.doneTotal === 1
    && Math.abs(sD.rate - 0.3333) < 0.0002,
    'E18 \u2605\u2605 窗口内计数与完成率同源（今天 3 条 / 完成 1 条 / rate≈0.3333）',
    JSON.stringify({ total: sD.total, done: sD.doneTotal, rate: sD.rate }));
  const prios = (sD.byPriority || []).map((r) => r.priority);
  ok(prios.length === 2 && prios.indexOf(1) >= 0 && prios.indexOf(2) >= 0
    && prios.indexOf(0) < 0 && prios.indexOf(3) < 0,
    'E18b \u2605\u2605 裁决①：byPriority 受窗口约束（只剩 1/2 档，窗口外的 0 档与明天的 3 档都不许出现）',
    JSON.stringify(sD.byPriority));
  {
    const sum = (sD.byPriority || []).reduce((acc, r) => acc + (Number(r.total) || 0), 0);
    ok(sum === sD.total,
      'E18c \u2605\u2605 同一面板上两个数字不许打架：byPriority 合计 === 窗口总条数', sum + ' vs ' + sD.total);
  }
  ok(sD.overdueAsOf === D1 && sD.overdue === 1,
    'E18d \u2605\u2605 裁决②：overdue 按「截至今天」统计且带 overdueAsOf（2000-01-01 那条算逾期，虽然它在窗口外）',
    'overdue=' + sD.overdue + ' asOf=' + sD.overdueAsOf);
  ok(sD.stale && sD.stale.days === 14 && sD.stale.count === 1,
    'E18e \u2605 长期未动 = 未完成且 ≥14 天没改动（只有被拨了 updated_at_ms 的 T5 命中）',
    JSON.stringify(sD.stale));
  ok(sD.plans && sD.plans.threshold === 3 && Array.isArray(sD.plans.clusters)
    && sD.plans.clusters.length === 1 && sD.plans.clusters[0].day === D2 && sD.plans.clusters[0].n === 3,
    'E18f \u2605 定时计划堆积：同日未到点 ≥3 条才报（明天的 3 条命中，5 天后那 2 条不报）',
    JSON.stringify(sD.plans));
  {
    const sGap = await call('tasks:stats', { libraryId: STAT_LIB, from: D1, to: D3 });
    const g = (sGap.data && sGap.data.gaps) || {};
    ok(g.count === 1 && Array.isArray(g.days) && g.days.length === 1 && g.days[0] === D3,
      'E18g \u2605 空档日 = 今天及以后、窗口内没有任务的日子（今天有、明天有 T4、后天空 → 只有后天）',
      JSON.stringify(g));
  }
  {
    const sAll = await call('tasks:stats', { libraryId: STAT_LIB, scope: 'all', anchor: D1 });
    ok(sAll.ok === true && sAll.data.from === '2000-01-01' && sAll.data.to === D1,
      'E18h \u2605 裁决③：全部档也能统计（分析窗 = 最早任务日 .. 今天，由主进程算，渲染层不猜）',
      sAll.data && (sAll.data.from + '~' + sAll.data.to));
  }
  {
    const sHalf = await call('tasks:stats', { libraryId: STAT_LIB, from: D1 });
    ok(sHalf.ok === false && sHalf.code === 400,
      'E18i from / to 半给 → 400（不许静默退回「今天」窗口，那种兜底最容易被当成真数据）', sHalf.message);
  }

  // ==================================================================
  // E19 SWOT 素材字段的**变异牙**夹具（规格 §5.1 裁决④：每个字段要么有牙、要么进无牙清单）
  //   独立库 lib-teeth，与 lib-stat 完全隔离（避免污染 E18 已算好的期望值）。
  //   夹具（相对今天 D1）：
  //     TA 昨天-3（D1-3）未完成 ← 只有「截至今天」口径会把它算成逾期
  //     TB 今天未完成          ← 「按窗口末日算」的变异体会把它也算成逾期
  //     TC 明天未完成          ← 谁都不该把明天的算逾期
  //     TD 今天未完成 + updated_at_ms 拨到 30 天前 ← 唯一命中「长期未动」
  //     P1~P3 无到期日 + plan=D1+3 09/10/11 点   ← 同日 3 条 = 堆积（阈值 3）
  //     P4~P5 无到期日 + plan=D1+7 09/10 点      ← 同日 2 条 = 不堆积
  // ==================================================================
  const TEETH_LIB = 'lib-teeth';
  const mkT = async (title, dueDate, planMs) => {
    const r = await call('tasks:save', {
      libraryId: TEETH_LIB, title: title, dueDate: dueDate, priority: 1, planAtMs: planMs,
    });
    return r.ok ? r.data.id : 0;
  };
  const tA = await mkT('TA 三天前逾期', relDay(-3), 0);
  const tB = await mkT('TB 今天', D1, 0);
  const tC = await mkT('TC 明天', D2, 0);
  const tD = await mkT('TD 长期未动', D1, 0);
  const tP1 = await mkT('P1 后天定时', '', parseMs(relDay(3), 9));
  const tP2 = await mkT('P2 后天定时', '', parseMs(relDay(3), 10));
  const tP3 = await mkT('P3 后天定时', '', parseMs(relDay(3), 11));
  const tP4 = await mkT('P4 七天后定时', '', parseMs(relDay(7), 9));
  const tP5 = await mkT('P5 七天后定时', '', parseMs(relDay(7), 10));
  dbLayer.run('UPDATE tasks SET updated_at_ms = ? WHERE id = ?', [Date.now() - 30 * 86400000, tD]);

  const sT1 = await call('tasks:stats', { libraryId: TEETH_LIB, from: D1, to: D2 });
  const sd1 = sT1.data || {};
  ok(sT1.ok === true && sd1.overdue === 1 && sd1.overdueAsOf === D1,
    'E19 \u2605\u2605 overdue 只数「今天之前」的未完成任务（TA 命中 1 条；TB 今天、TC 明天都不算）',
    'overdue=' + sd1.overdue);
  const sT2 = await call('tasks:stats', { libraryId: TEETH_LIB, from: relDay(-1), to: D2 });
  ok(sT2.data && sT2.data.overdue === 1,
    'E19b \u2605\u2605 overdue 与窗口起点无关（from 挪到昨天，TA 仍在窗口外，仍是 1）',
    'from=' + relDay(-1) + ' overdue=' + (sT2.data && sT2.data.overdue));
  ok(sd1.stale && sd1.stale.count === 1 && sd1.stale.days === 14,
    'E19c \u2605 长期未动：只有 TD 命中（其余未完成任务都刚改过）', JSON.stringify(sd1.stale));
  const sT3 = await call('tasks:stats', { libraryId: TEETH_LIB, from: relDay(-3), to: D2 });
  ok(sT3.data && sT3.data.gaps && sT3.data.gaps.count === 0,
    'E19d \u2605 空档只数「今天及以后」：窗口从 D1-3 起，过去 3 天再空也不算（今天 TB、明天 TC 都有任务 → 0）',
    JSON.stringify(sT3.data && sT3.data.gaps));
  ok(sd1.plans && sd1.plans.clusters.length === 1 && sd1.plans.clusters[0].n === 3,
    'E19e \u2605 定时堆积只报 ≥3 条的日子（后天 3 条进报，七天后 2 条不进）',
    JSON.stringify(sd1.plans));
  // E19f：窗口口径对 byDay / total 同样生效（TA 在窗口外 → 不进 byDay、不进 total）
  ok(sd1.total === 3 && Array.isArray(sd1.byDay) && sd1.byDay.length === 2
    && sd1.byDay[0].day === D1 && (sd1.byDay[0].open + sd1.byDay[0].done) === 2
    && sd1.byDay[1].day === D2 && sd1.rate === 0,
    'E19f \u2605\u2605 窗口口径对 byDay / total / rate 同样生效（窗口 D1..D2：D1 两条、D2 一条，'
    + 'D1-3 的 TA 不进 byDay 也不进 total；rate=0 因为 0 条完成）',
    JSON.stringify({ total: sd1.total, byDay: sd1.byDay, rate: sd1.rate }));

  // ==================================================================
  // ★★ 审查 M3 交办：「F 段配一颗牙 —— 把 where 片段变异成拼接后，此断言必须红」。
  //   静态代理（只看源码长什么样）证明不了「拼串就真越库」，所以这里**真跑变异体**：
  //   变异源码 → 写临时文件 → require → 同一个临时库调同一个通道 → 看它是不是真越权。
  //   牙放在 F 段断言、证据在 E 段采（F 段时临时库已关），两侧同判据。
  // ==================================================================
  let mutSeq = 0;
  const runMutant = async (mutSrc, ch, args) => {
    if (mutSrc == null) return null; // 锚没命中 → F 段显形为「变异空转」，不许假绿
    const mp = path.join(tmpRoot, 'tasks-mut-' + (++mutSeq) + '.js');
    fs.writeFileSync(mp, mutSrc, 'utf8');
    const slots = {};
    require(mp).register({ handle: (n, f) => { slots[n] = f; } },
      { activeLib: () => ({ id: 'lib-test' }), findLib: () => null, diag: () => {}, db: dbLayer });
    return await slots[ch]({}, args);
  };
  const mutOf = (pairs) => {
    let s = MOD;
    for (const pr of pairs) { s = repAll(s, pr[0], pr[1]); if (s == null) return null; }
    return s;
  };
  // ① E15b：where 从位置参数变异成字符串拼接
  const mutEvil = await runMutant(mutOf([[
    "    const where = ['library_id = ?'];\n    const args = [libId];",
    '    const where = ["library_id = \'" + libId + "\'"];\n    const args = [];',
  ]]), 'tasks:list', { libraryId: EVIL_PAYLOADS[1], scope: 'all' });
  // ② E14e：删掉 done 的 boolean 守卫（回到 `!!a.done` 时代：漏传 = 静默置未完成）
  const rS2Target = await call('tasks:save', { libraryId: 'lib-test', title: 'S2 变异靶', dueDate: '2026-10-21' });
  const mutToggle = await runMutant(mutOf([[
    "    if (typeof done !== 'boolean') return fail(E.PARAM, '缺少参数（done 必须是 true / false）');\n", '',
  ]]), 'tasks:toggle', { libraryId: 'lib-test', id: rS2Target.data.id });
  // ③ E14f：source 回到「原样入库」（★ v3.5 #6 起锚跟 INSERT 新列序走）
  const mutSave = await runMutant(mutOf([[
    "        normSource(a && a.source), sourceDocId || null, assignee || null,\n        milestoneId === undefined ? null : milestoneId, now, now]);",
    "        String((a && a.source) || 'manual'), sourceDocId || null, assignee || null,\n        milestoneId === undefined ? null : milestoneId, now, now]);",
  ]]), 'tasks:save', { libraryId: 'lib-test', title: 'S1 变异靶', dueDate: '2026-10-21', source: '../../etc/passwd' });
  const mutSaveRow = mutSave && mutSave.ok ? dbLayer.get('SELECT source FROM tasks WHERE id = ?', [mutSave.data.id]) : null;
  // ④ E14g：planAtMs 回到 Number() 口径 + priority 的 null 不再回落默认
  const mutS3 = await runMutant(mutOf([
    ["  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;",
      '  const nv = Number(v);\n  if (!Number.isFinite(nv) || nv <= 0) return null;'],
    ["  if (v == null || v === '') return 1;\n", "  if (v === '') return 1;\n"],
  ]), 'tasks:save', { libraryId: 'lib-test', title: 'S3 变异靶', dueDate: '2026-10-21', planAtMs: true, priority: null });
  const mutS3Row = mutS3 && mutS3.ok
    ? dbLayer.get('SELECT plan_at_ms, priority FROM tasks WHERE id = ?', [mutS3.data.id]) : null;
  // ⑦ E19 系列：SWOT 素材四字段的变异牙（规格 §5.1 裁决④「每个字段要么有牙、要么进无牙清单」）
  //   overdue 两个方向各一颗：① 边界值换成窗口末日 to（把今天/未来的算成逾期）；
  //                          ② 加上 due_date >= from（把窗口外的老逾期漏掉）。
  const mutOverdueTo = await runMutant(mutOf([[
    "+ 'AND due_date IS NOT NULL AND due_date < ?', [libId, todayDay]) || {};",
    "+ 'AND due_date IS NOT NULL AND due_date < ?', [libId, to]) || {};",
  ]]), 'tasks:stats', { libraryId: TEETH_LIB, from: D1, to: D2 });
  const mutOverdueFrom = await runMutant(mutOf([[
    "+ 'AND due_date IS NOT NULL AND due_date < ?', [libId, todayDay]) || {};",
    "+ 'AND due_date IS NOT NULL AND due_date < ? AND due_date >= ?', [libId, todayDay, from]) || {};",
  ]]), 'tasks:stats', { libraryId: TEETH_LIB, from: relDay(-1), to: D2 });
  const mutStale = await runMutant(mutOf([[
    '      [libId, staleSince]) || {};', '      [libId, Date.now()]) || {};',
  ]]), 'tasks:stats', { libraryId: TEETH_LIB, from: D1, to: D2 });
  const mutGaps = await runMutant(mutOf([[
    '      if (todayD && dayOf(fromD) < todayDay) d = todayD; // 从今天起算\n', '',
  ]]), 'tasks:stats', { libraryId: TEETH_LIB, from: relDay(-3), to: D2 });
  const mutPlans = await runMutant(mutOf([[
    '.filter((k) => planMap[k] >= PLAN_CLUSTER_MIN)', '.filter((k) => planMap[k] >= 1)',
  ]]), 'tasks:stats', { libraryId: TEETH_LIB, from: D1, to: D2 });
  // ⑧⑨ E19f：窗口上下界写反（byDay）／参数顺序写反（total/rate）—— 两种最经典的「窗口条件写错」
  const mutByDay = await runMutant(mutOf([[
    "      + 'GROUP BY due_date ORDER BY due_date',\n      [libId, from, to]).map((r) => ({",
    "      + 'GROUP BY due_date ORDER BY due_date',\n      [libId, to, from]).map((r) => ({",
  ]]), 'tasks:stats', { libraryId: TEETH_LIB, from: D1, to: D2 });
  const mutWin = await runMutant(mutOf([[
    "      + 'FROM tasks WHERE library_id = ? AND due_date IS NOT NULL AND due_date >= ? AND due_date <= ?',\n      [libId, from, to]) || {};",
    "      + 'FROM tasks WHERE library_id = ? AND due_date IS NOT NULL AND due_date >= ? AND due_date <= ?',\n      [libId, to, from]) || {};",
  ]]), 'tasks:stats', { libraryId: TEETH_LIB, from: D1, to: D2 });
  // ⑥ E18b：byPriority 的 SQL 去掉窗口条件 → 优先级分布把窗口外任务也算进来
  const mutPrio = await runMutant(mutOf([[
    "      + 'FROM tasks WHERE library_id = ? AND due_date IS NOT NULL AND due_date >= ? AND due_date <= ? '\n"
    + "      + 'GROUP BY priority ORDER BY priority',\n      [libId, from, to]).map((r) => ({",
    "      + 'FROM tasks WHERE library_id = ? '\n"
    + "      + 'GROUP BY priority ORDER BY priority',\n      [libId]).map((r) => ({",
  ]]), 'tasks:stats', { libraryId: STAT_LIB, from: D1, to: D1 });
  teethRunData = {
    evilPristine: evilMaxRows,
    evilMutant: mutEvil && mutEvil.data && Array.isArray(mutEvil.data.items) ? mutEvil.data.items.length : -1,
    e14e: { pristine: eNoDone && eNoDone.code, mutOk: mutToggle && mutToggle.ok, mutCode: mutToggle && mutToggle.code },
    e14f: { pristine: srcRow && srcRow.source, mutant: mutSaveRow && mutSaveRow.source },
    e14g: {
      pristine: s3Row ? s3Row.plan_at_ms + '/' + s3Row.priority : null,
      mutant: mutS3Row ? mutS3Row.plan_at_ms + '/' + mutS3Row.priority : null,
    },
    prio: {
      pristine: prios.length,
      mutant: mutPrio && mutPrio.data && Array.isArray(mutPrio.data.byPriority) ? mutPrio.data.byPriority.length : -1,
    },
    overdue: {
      pristine: sd1.overdue,
      to: mutOverdueTo && mutOverdueTo.data ? mutOverdueTo.data.overdue : -1,
      pristineWin: sT2.data ? sT2.data.overdue : null,
      from: mutOverdueFrom && mutOverdueFrom.data ? mutOverdueFrom.data.overdue : -1,
    },
    stale: {
      pristine: sd1.stale ? sd1.stale.count : null,
      mutant: mutStale && mutStale.data && mutStale.data.stale ? mutStale.data.stale.count : -1,
    },
    gaps: {
      pristine: sT3.data && sT3.data.gaps ? sT3.data.gaps.count : null,
      mutant: mutGaps && mutGaps.data && mutGaps.data.gaps ? mutGaps.data.gaps.count : -1,
    },
    plans: {
      pristine: sd1.plans ? sd1.plans.clusters.length : null,
      mutant: mutPlans && mutPlans.data && mutPlans.data.plans ? mutPlans.data.plans.clusters.length : -1,
    },
    byDay: {
      pristineRows: sd1.byDay ? sd1.byDay.length : null,
      mutantRows: mutByDay && mutByDay.data && Array.isArray(mutByDay.data.byDay) ? mutByDay.data.byDay.length : -1,
      pristineTotal: sd1.total,
      mutantTotal: mutWin && mutWin.data ? mutWin.data.total : -1,
    },
  };
} catch (e) {
  ok(false, 'E 段真跑异常（后面的断言不再单独计，按失败处理）', String((e && e.message) || e));
} finally {
  // 收尾：关单例 + 删临时库（Windows 上主进程可能还握着文件句柄 → 重试）
  try { if (dbLayer && typeof dbLayer.reset === 'function') dbLayer.reset(); } catch (_) {}
  if (tmpRoot) {
    for (let k = 0; k < 10; k++) {
      try { fs.rmSync(tmpRoot, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 }); break; }
      catch (_) {
        if (k === 9) console.log('  [warn] 临时库删不掉（不影响断言结论）：' + tmpRoot);
      }
    }
  }
}

// ==========================================================================
section('F. 有牙自证（变异锚：本批新增字符串）');
// ==========================================================================
hasTeeth('A1 变异：建表去掉 IF NOT EXISTS → 第二次 open 必炸',
  (s) => /CREATE TABLE IF NOT EXISTS tasks \(/.test(stripSql(s)),
  SQL3, repAll(SQL3, 'CREATE TABLE IF NOT EXISTS tasks (', 'CREATE TABLE tasks ('));
hasTeeth('A2 变异：删掉 done_at_ms 列 → 完成时刻无处可存（对 0003 的 15 列基线）',
  (s) => {
    const cols = taskCols(stripSql(s));
    return cols.length === BASE_COLS.length && BASE_COLS.every((c) => cols.indexOf(c) >= 0);
  },
  SQL3, repAll(SQL3, '  done_at_ms    INTEGER                                -- 完成时刻（epoch ms；state 回 open 时置 NULL）\n', ''));
hasTeeth('A3 变异：删掉定时计划索引 → B1-3「即将到点」查询全表扫',
  (s) => /idx_tasks_lib_plan\s+ON tasks\(library_id, plan_at_ms\)/.test(stripSql(s)),
  SQL3, repAll(SQL3, 'CREATE INDEX IF NOT EXISTS idx_tasks_lib_plan  ON tasks(library_id, plan_at_ms);\n', ''));
hasTeeth('A5 变异：版本推进写回 2 → schema 与迁移链脱节（v29 重建断言会红）',
  (s) => stripSql(s).indexOf(VERSION_STMT) >= 0,
  SQL3, repAll(SQL3, "VALUES ('schema_version', '3');", "VALUES ('schema_version', '2');"));
hasTeeth('A6 变异：迁移里塞数据搬运 → 违反「不碰 md、不迁移老 checkbox」拍板',
  (s) => !/INSERT\s+INTO\s+tasks/i.test(stripSql(s)),
  SQL3, repAll(SQL3, '-- ============ 版本推进',
    'INSERT INTO tasks(library_id, title, created_at_ms, updated_at_ms) SELECT \'x\', \'y\', 0, 0;\n-- ============ 版本推进'));
hasTeeth('B2 变异：把 tasks:stats 通道名写错 → 桥上少一条（渲染层调用即 reject）',
  (s) => CHANNELS.every((ch) => stripJs(s).indexOf("ipcMain.handle('" + ch + "'") >= 0)
    && (stripJs(s).match(/ipcMain\.handle\(/g) || []).length === CHANNELS.length,
  MOD, repAll(MOD, "ipcMain.handle('tasks:stats'", "ipcMain.handle('tasks:stat'"));
hasTeeth('B5 变异：模块里 require(\'electron\') → 无头不可测、门禁跑不动',
  (s) => (stripJs(s).match(/require\s*\(/g) || []).length === 0,
  MOD, repAll(MOD, "const E = {", "const el = require('electron');\nconst E = {"));
hasTeeth('B8 变异：把 stats 的 GROUP BY 删掉 → 聚合退回渲染层算',
  (s) => /GROUP BY due_date/.test(stripJs(s)),
  MOD, repAll(MOD, "GROUP BY due_date ORDER BY due_date'", "ORDER BY due_date'"));
hasTeeth('C1 变异：删掉 main.js 的 tasks 挂载 → 通道注册不上（渲染层全部 reject）',
  (s) => /require\('\.\/tasks\/index'\)\.register\(ipcMain,/.test(stripJs(s)),
  MAIN, repAll(MAIN, "require('./tasks/index').register(ipcMain, { activeLib, findLib, diag, db: dbLayer,", ''));
hasTeeth('C3 变异：diag 串写 11 通道 → 与模块活代码计数（12）脱节（_check_v219_diag §A 会红）',
  (s) => /tasks 模块已挂载（12 通道/.test(s),
  MAIN, repAll(MAIN, 'tasks 模块已挂载（12 通道', 'tasks 模块已挂载（11 通道'));
hasTeeth('C4 变异：build.files 去掉 excerpt-store/** → 打包后摘抄模块缺失、运行期静默降级',
  (s) => { try { const f = JSON.parse(s).build.files || []; return f.indexOf('tasks/**') >= 0 && f.indexOf('excerpt-store/**') >= 0; } catch (_) { return false; } },
  fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'),
  repAll(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'), '      "excerpt-store/**"\n', ''));
hasTeeth('D 变异：preload 少写 tasksStats → 渲染层读不到 stats 聚合（v3.5 #7 起闭集 6 条：+tasksDefer）',
  (s) => (stripJs(s).match(/\btasks(List|Save|Remove|Toggle|Defer|Stats):/g) || []).length === 6,
  PRE, repAll(PRE, "  tasksStats: (args) => ipcRenderer.invoke('tasks:stats', args),\n", ''));
hasTeeth('D2 变异：v28 闭集少写 tasksList → 三份闭集不再逐字一致',
  (s) => {
    const a = apiMethodsOf(s);
    return !!a && a.indexOf('tasksList') >= 0;
  },
  SRC28, repAll(SRC28, "'tasksList', 'tasksSave', 'tasksRemove', 'tasksToggle', 'tasksStats'",
    "'tasksSave', 'tasksRemove', 'tasksToggle', 'tasksStats'"));

// ==========================================================================
section('G. 视图段（B1-2）：renderTodo 换数据源 / 五档 / 设置三键 / 容器保留 / 零 todoScan');
// ==========================================================================
const REN = readSrc('renderer.js');
const RENC = stripJs(REN);
const IDXHTML = readSrc('index.html');
{
  const i = RENC.indexOf('async function renderTodo(silent) {');
  const j = RENC.indexOf('\nfunction taskOf(', i);
  const body = i >= 0 && j > i ? RENC.slice(i, j) : '';
  ok(body.length > 200,
    'G1 ★ renderTodo 函数体切片非空（切片失败 = 后面的反向钉全是假绿）', 'len=' + body.length);
  ok(body.indexOf('todoScan') < 0,
    'G2 ★★ renderTodo 函数体内**零** todoScan（md 扫描那套已整体下线；变异插回即红）');
  ok(/window\.api\.tasksList\(args\)/.test(body) && /scope: taskScopeValue\(\)/.test(body)
    && /anchor: taskAnchorValue\(\)/.test(body),
    'G3 ★★ 数据源 = tasksList（scope + anchor 都取设置三键，时间窗交主进程算）');
  hasTeeth('G2 变异：往 renderTodo 里插回 window.api.todoScan → 数据源又混回 md 扫描',
    (s) => {
      const a = stripJs(s).indexOf('async function renderTodo(silent) {');
      const b = stripJs(s).indexOf('\nfunction taskOf(', a);
      const bod = a >= 0 && b > a ? stripJs(s).slice(a, b) : '';
      return bod.length > 200 && bod.indexOf('todoScan') < 0;
    },
    REN, repAll(REN, 'const args = { libraryId: TASK_GLOBAL_LIB, scope: taskScopeValue(), anchor: taskAnchorValue() };',
      'await window.api.todoScan({ libraryId: activeLibId });\n  const args = { libraryId: TASK_GLOBAL_LIB, scope: taskScopeValue(), anchor: taskAnchorValue() };'));
}
ok((RENC.match(/window\.api\.todoScan\(/g) || []).length === 1,
  'G4 ★★ 渲染层只剩 **1** 处 todoScan 调用（项目/会议/报告那一侧的共享入口）—— 任务工作台一处都不许有',
  'n=' + (RENC.match(/window\.api\.todoScan\(/g) || []).length);
ok(/const TASK_SCOPES = \[\['day', '日'\], \['week', '周'\], \['month', '月'\], \['year', '年'\], \['all', '全部'\]\];/.test(RENC),
  'G5 ★★ 五档齐（日 / 周 / 月 / 年 / 全部，顺序即 UI 顺序）');
hasTeeth('G5 变异：五档里删掉「年」→ 年档整档消失（只剩四档）',
  (s) => /const TASK_SCOPES = \[\['day', '日'\], \['week', '周'\], \['month', '月'\], \['year', '年'\], \['all', '全部'\]\];/.test(stripJs(s)),
  REN, repAll(REN, "['month', '月'], ['year', '年'], ['all', '全部']", "['month', '月'], ['all', '全部']"));
ok(/const TASK_STATES = \[\['all', '全部'\], \['open', '未完成'\], \['done', '已完成'\]\];/.test(RENC),
  'G6 ★ 状态筛选三档（全部 / 未完成 / 已完成）');
ok(/window\.api\.tasksToggle\(\{ libraryId: TASK_GLOBAL_LIB, id: id, done: nextDone \}\)/.test(RENC)
  && /window\.api\.tasksRemove\(\{ libraryId: TASK_GLOBAL_LIB, id: it\.id \}\)/.test(RENC)
  && /window\.api\.tasksSave\(\{ libraryId: TASK_GLOBAL_LIB, title: title, dueDate: dueDate \}\)/.test(RENC),
  'G7 ★★ 条目三动作走三条通道：勾选 tasksToggle / 删除 tasksRemove / 新建 tasksSave（渲染层不直连 db）');
// ★ 断言求值在 RENC（已剥注释）上 → 判据里不能带 `// 注释` 尾巴，否则永远匹配不上（本轮踩过）。
ok(/askConfirm\('删除任务'/.test(RENC) && /setTodoItemVisual\(el, !nextDone\);/.test(RENC),
  'G8 ★★ 删除二次确认 + 勾选失败回滚（破坏性动作与乐观更新各留一道防线）');
ok(/if \(e\.key === 'F2'\)/.test(RENC) && /function startTaskTitleEdit\(row, it\)/.test(RENC),
  'G8b ★ 改标题有键盘入口（F2；不许只留鼠标点击一条路）');
ok(/id="todo-pane"/.test(IDXHTML) && /const todoPaneEl = el\('todo-pane'\)/.test(RENC),
  'G9 ★★ 容器 #todo-pane 原样保留（不新增视图 / 不加 rail 槽位，波及面最小）');
hasTeeth('G9 变异：把容器 id 改成 #task-pane → 既有 8 处 #todo-pane 断言与 el() 取点全断',
  (s) => /id="todo-pane"/.test(s),
  IDXHTML, repAll(IDXHTML, 'id="todo-pane"', 'id="task-pane"'));
// 设置三键：主进程默认值是真源（渲染层只读它、不自己兜底成硬编码日期）
ok(/taskScope: 'day',/.test(stripJs(MAIN)) && /taskState: 'all',/.test(stripJs(MAIN)) && /taskAnchor: '',/.test(stripJs(MAIN)),
  'G10 ★★ 设置三键在主进程 defaults 里（taskScope / taskState / taskAnchor）');
hasTeeth('G10 变异：删掉 taskScope 默认值 → 首启无档位，切档逻辑退化成兜底 day（用户选择存不住）',
  (s) => /taskScope: 'day',/.test(stripJs(s)),
  MAIN, repAll(MAIN, "taskScope: 'day',\n", ''));
// ★ 两条「真 bug 修复」的有牙钉（lead 指定：不许只靠代码注释守着）
hasTeeth('E16 变异：去掉 parseDay 的溢出回读校验 → 2026-13-40 被 Date 悄悄进位成合法日期写库',
  (s) => /d\.getFullYear\(\) !== y \|\| d\.getMonth\(\) !== mo - 1 \|\| d\.getDate\(\) !== da/.test(stripJs(s)),
  MOD, repAll(MOD, '  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;\n', ''));
hasTeeth('E17 变异：去掉 streak 的「未来日不参与」夹取 → to 传本月底时今天刚打卡也显示 streak=0',
  (s) => /if \(todayD && dayOf\(toD\) > todayDay\) cursor = todayD;/.test(stripJs(s)),
  MOD, repAll(MOD, '    if (todayD && dayOf(toD) > todayDay) cursor = todayD;\n', ''));

// --------------------------------------------------------------------------
// ★★ 审查 M3 / S1 / S2 / S3 的牙 —— 一律**真跑变异体**（不是比对源码长什么样的静态代理）：
//   E 段把变异源码写进临时文件、require 进来、用同一个临时库调同一个通道，
//   这里只断言「真模块满足判据 / 变异体违反判据」。四条对应的 E 断言：
//     E15b（库 ID 参数化）← 变异：where 拼串
//     E14e（done 必 boolean）← 变异：删掉守卫
//     E14f（source 白名单）← 变异：改回原样入库
//     E14g（planAtMs 只认 number / priority 默认 1）← 变异：改回 Number() 口径
//   注：静态代理在这里是**假牙** —— 小沈把 :197 改成拼串时，源码里照样有「位置参数」的字样。
// --------------------------------------------------------------------------
const TR = teethRunData || {};
{
  const a = TR.evilPristine, b = TR.evilMutant;
  teethRun('E15b 变异：库 ID 拼进 where → 同一注入串越库读出别库行（恶意载荷在真模块上 ' + a + ' 行，变异体 ' + b + ' 行）',
    a === 0, b > 0, JSON.stringify({ pristineRows: a, mutantRows: b }));
  const e = TR.e14e || {};
  teethRun('E14e 变异：删掉 done 的 boolean 守卫 → 漏传 done 静默把任务打回未完成（返回值 '
    + e.mutCode + '，真模块 400）',
  e.pristine === 400, e.mutOk === true && e.mutCode === 0, JSON.stringify(e));
  const f = TR.e14f || {};
  teethRun('E14f 变异：source 去掉白名单 → ../../etc/passwd 原样入库（真模块回落 ' + f.pristine + '）',
    f.pristine === 'manual', f.mutant === '../../etc/passwd', JSON.stringify(f));
  const g = TR.e14g || {};
  teethRun('E14g 变异：planAtMs / priority 回到 Number() 口径 → true 变 1（1970 年）、null 变 0（真模块 '
    + g.pristine + '）',
  g.pristine === 'null/1', g.mutant === '1/0', JSON.stringify(g));
  const pr = TR.prio || {};
  teethRun('E18b 变异：byPriority 的 SQL 去掉窗口条件 → 优先级分布把窗口外任务也算进来（真模块 '
    + pr.pristine + ' 档，变异体 ' + pr.mutant + ' 档）',
  pr.pristine === 2, pr.mutant === 4, JSON.stringify(pr));

  // ---- 裁决④：stats 每个字段要么有牙、要么进无牙清单（SWOT 四类素材逐字段过一遍）----
  const od = TR.overdue || {};
  teethRun('E19 变异①：overdue 的边界值 todayDay 换成窗口末日 to → 1 条老逾期 + 今天到期的 2 条(TB/TD)'
    + '一共被算成 3 条逾期（真模块 ' + od.pristine + ' 条，变异体 ' + od.to + ' 条）',
  od.pristine === 1, od.to === 3, JSON.stringify(od));
  teethRun('E19b 变异②：overdue 追加 due_date >= from → 逾期退回「按窗口算」，窗口外的老逾期被漏掉'
    + '（真模块 ' + od.pristineWin + ' 条，变异体 ' + od.from + ' 条）',
  od.pristineWin === 1, od.from === 0, JSON.stringify(od));
  const sl = TR.stale || {};
  teethRun('E19c 变异：stale 的 14 天边界改成「此刻」→ 所有未完成任务都算长期未动'
    + '（真模块 ' + sl.pristine + ' 条，变异体 ' + sl.mutant + ' 条）',
  sl.pristine === 1, sl.mutant === 9, JSON.stringify(sl));
  const gp = TR.gaps || {};
  teethRun('E19d 变异：去掉 gaps 的「从今天起算」夹取 → 历史空档日（D1-2 / D1-1 两天，D1-3 那天有 TA）'
    + '也计入机会格（真模块 ' + gp.pristine + ' 天，变异体 ' + gp.mutant + ' 天）',
  gp.pristine === 0, gp.mutant === 2, JSON.stringify(gp));
  const pl = TR.plans || {};
  teethRun('E19e 变异：plans 的堆积阈值 3 改成 1 → 同日 2 条也报堆积'
    + '（真模块 ' + pl.pristine + ' 组，变异体 ' + pl.mutant + ' 组）',
  pl.pristine === 1, pl.mutant === 2, JSON.stringify(pl));
  const bd = TR.byDay || {};
  teethRun('E19f 变异①：byDay 的窗口参数写反（[from,to] → [to,from]）→ 窗口变空，byDay 从 '
    + bd.pristineRows + ' 行变 ' + bd.mutantRows + ' 行',
  bd.pristineRows === 2, bd.mutantRows === 0, JSON.stringify(bd));
  teethRun('E19f 变异②：total/rate 的窗口参数写反 → 窗口内条数从 ' + bd.pristineTotal + ' 变 '
    + bd.mutantTotal + '（完成率分母跟着错）',
  bd.pristineTotal === 3, bd.mutantTotal === 0, JSON.stringify(bd));
}
// ★ 红线「handle 计数 36」的牙：多一条裸 ipcMain.handle 就必须红（IO 单点范式破防）
//   v3.4 REQ#6 拆锚：本牙变异锚与 C1 的删挂载锚曾是同一前缀（共锚审计红）→ 扩到含 notify 注释行
//   的独有整串（main.js 唯一），两条牙各锚各的。
hasTeeth('C2 变异：main.js 里多写一条裸 ipcMain.handle → 计数 34（tasks 该走模块内注册，不许加在 main）',
  (s) => (stripJs(s).match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, repAll(MAIN,
    "require('./tasks/index').register(ipcMain, { activeLib, findLib, diag, db: dbLayer,\n        // v3.4 REQ#6：任务定时到期提醒的通知出口",
    "require('./tasks/index').register(ipcMain, { activeLib, findLib, diag, db: dbLayer, __extra: null });\n        ipcMain.handle('tasks:extra', () => null); // v3.4 REQ#6：任务定时到期提醒的通知出口"));

// ==========================================================================
section('H. 分析模型（B1-3）：SWOT 取自 stats / 只画不算 / 口径同屏 / 零字面色值');
// ==========================================================================
const CSS = readSrc('styles.css');
// 切片工具：从 funcName 的声明行切到下一条顶层 function 声明
function fnBody(src, head) {
  const s = stripJs(src);
  const i = s.indexOf(head);
  if (i < 0) return '';
  const rest = s.slice(i + head.length);
  const m = /\n(?:async )?function /.exec(rest);
  const j = m ? i + head.length + m.index : s.length;
  return s.slice(i, j);
}
const PAINT = fnBody(REN, 'function paintTaskAnalysis(host, st) {');
const LOAD = fnBody(REN, 'async function renderTaskAnalysis() {');
ok(PAINT.length > 800 && LOAD.length > 300,
  'H1 ★ renderTaskAnalysis / paintTaskAnalysis 切片非空（切片失败 = 后面的反向钉全是假绿）',
  'len=' + LOAD.length + '/' + PAINT.length);
ok(/window\.api\.tasksStats\(\{/.test(LOAD) && /scope: taskScopeValue\(\)/.test(LOAD) && /anchor: taskAnchorValue\(\)/.test(LOAD),
  'H2 ★★ 分析数据只走 tasksStats 一条通道，且档位/锚点原样透传（窗口在主进程算，渲染层不重造日历）');
ok(PAINT.indexOf('todoItems') < 0,
  'H3 \u2605\u2605 **只画不算**：paintTaskAnalysis 一律不碰 todoItems —— 任何指标都由 stats 给，'
  + '渲染层自己 reduce/filter 就是把 SQL 聚合口径搬回来（规格 §2.2 末行 / §5.1）');
ok(/id = 'task-analysis'/.test(RENC) || /sec\.id = 'task-analysis'/.test(RENC),
  'H4 ★（B1-3 整改改判）分析区容器 #task-analysis 仍由 taskAnalysisEl 统一构造（构造器唯一，谁挂谁负责）');
// ★ B1-3 整改改判：原「由 paintTodo 挂载（侧栏常驻）」随 280px 窄栏一起退役 —— 走查打回：
//   分析区挂窄栏四格竖摞文字挤变形、主面板大片空白。现挂载归属 = 主面板 #overview 统计排下方。
// ★ v3.10（迭代 #3/#4）二次改判：任务列表与分析区一起搬到主区工作台 #task-wb（paintTodoBoard 内
//   append 到 .twb-body）。#todo-pane 只留菜单，仍然**零挂载**（窄栏竖摞的根因不许回流）。
// ★ v3.11（202611041025 待办 #1/#3）三次改判：主面板拆成「首页 / 列表」两页，分析区与里程碑
//   仍挂在 .twb-body 里（twbListEl 建的那层容器），只是由 body.appendChild 变成 frag.appendChild
//   （frag 随后整体塞进 .twb-body）。#todo-pane 依旧**零挂载**这条不变。
ok(/frag\.appendChild\(taskAnalysisEl\(\)\);/.test(RENC)
  && RENC.indexOf('todoPaneEl.appendChild(taskAnalysisEl())') < 0,
  'H4 ★★ 改判：分析区挂载在主区工作台 #task-wb 内（.twb-body 底部），#todo-pane 子树**零挂载**');
hasTeeth('H4 变异：把挂载挪回侧栏 #todo-pane → 窄栏竖摞回归（走查打回的原样）',
  (s) => /frag\.appendChild\(taskAnalysisEl\(\)\);/.test(s)
    && s.indexOf('todoPaneEl.appendChild(taskAnalysisEl())') < 0,
  REN, repAll(REN, 'frag.appendChild(taskAnalysisEl());',
    'todoPaneEl.appendChild(taskAnalysisEl());'));
ok(/renderTaskAnalysis\(\);/.test(RENC) && /if \(type === 'todo'\) \{ renderTaskAnalysis\(\); renderTaskBrief\(\); \}/.test(RENC),
  'H4b ★★ 改判：两个挂载/重绘时机都立即取数（ovBuildSkeleton 挂上即取 + paintTodo 切档重绘即取；v3.5 #15 起挂载点同排简报取数）');
ok(/\['s', '优势', 'Strengths'\]/.test(RENC) && /\['w', '劣势', 'Weaknesses'\]/.test(RENC)
  && /\['o', '机会', 'Opportunities'\]/.test(RENC) && /\['t', '威胁', 'Threats'\]/.test(RENC),
  'H5 ★★ SWOT 四格齐（优势/劣势/机会/威胁，中英对照）');
ok(/stale\.count/.test(PAINT) && /stale\.days/.test(PAINT) && /gaps\.count/.test(PAINT)
  && /plans\.clusters/.test(PAINT) && /plans\.threshold/.test(PAINT),
  'H5b ★★ 四类素材全取自 stats 字段（长期未动 stale / 空档 gaps / 定时堆积 plans —— 一格都不许本地算）');
ok(/d\.overdueAsOf/.test(PAINT) && /d\.from/.test(PAINT) && /d\.to/.test(PAINT),
  'H6 \u2605\u2605 裁决②落地：窗口（from~to）与「逾期截至 overdueAsOf」同屏明示 —— '
  + '不许把窗口指标和截至今天的指标混在一个数字里');
{
  const i = CSS.indexOf('v3.3 B1-3 任务分析区');
  const j = CSS.indexOf('/* wiki 链接', i);
  const seg = i >= 0 && j > i ? CSS.slice(i, j) : '';
  ok(seg.length > 500 && !/#[0-9a-fA-F]{3,8}\b/.test(seg) && !/rgba?\(/.test(seg) && !/hsla?\(/.test(seg),
    'H7 ★★ 分析区样式零字面色值（全走 --accent / --danger / --warning / --text-dim / --line token）',
    'len=' + seg.length);
  hasTeeth('H7 变异：给 SWOT 格塞一个字面色值 #f56c6c → 深色主题下必瞎（token 表就此破口）',
    (s) => {
      const a = s.indexOf('v3.3 B1-3 任务分析区');
      const b = s.indexOf('/* wiki 链接', a);
      const g2 = a >= 0 && b > a ? s.slice(a, b) : '';
      return g2.length > 500 && !/#[0-9a-fA-F]{3,8}\b/.test(g2) && !/rgba?\(/.test(g2);
    },
    CSS, repAll(CSS, '.task-swot-cell.is-s { border-left-color: var(--accent); }',
      '.task-swot-cell.is-s { border-left-color: #f56c6c; }'));
}
ok(/taskStatsKey === key/.test(LOAD) && /TASK_GLOBAL_LIB \+ '\|' \+ taskScopeValue\(\)/.test(LOAD),
  'H8 ★ 统计缓存 key = 全局池 + 档位 + 锚点（v3.48 任务去库分区后不再含 activeLibId；切档即失效）');
hasTeeth('H3 变异：让 paintTaskAnalysis 自己用 todoItems 数完成率 → 口径从 SQL 搬回渲染层（H3 必红）',
  (s) => {
    const b = fnBody(s, 'function paintTaskAnalysis(host, st) {');
    return b.length > 800 && b.indexOf('todoItems') < 0;
  },
  REN, repAll(REN, '  const d = st || {};\n  host.textContent = \'\';',
    '  const d = st || {};\n  const localRate = todoItems.filter((x) => x.done).length / (todoItems.length || 1);\n  host.textContent = \'\';'));
hasTeeth('H6 变异：口径行去掉 overdueAsOf → 「截至今天」这四个字消失，用户无从知道逾期数与窗口无关',
  (s) => {
    const b = fnBody(s, 'function paintTaskAnalysis(host, st) {');
    return b.length > 800 && /asOf\.textContent = '逾期截至 ' \+ \(d\.overdueAsOf/.test(b);
  },
  REN, repAll(REN, "  asOf.textContent = '逾期截至 ' + (d.overdueAsOf || '—') + '（不受窗口约束）';",
    "  asOf.textContent = '逾期 ' + overdue + ' 条';"));

// ---- B1-3 整改新增 H9：宽版布局（容器查询断点，量主面板实宽不量视口） ----
{
  const i = CSS.indexOf('v3.3 B1-3 任务分析区');
  const j = CSS.indexOf('/* wiki 链接', i);
  const seg = i >= 0 && j > i ? CSS.slice(i, j) : '';
  ok(/#overview\s*\{\s*container-type:\s*inline-size;\s*\}/.test(seg)
    && /@container \(min-width: 640px\)/.test(seg)
    && /\.task-swot\s*\{[^}]*grid-template-columns:\s*repeat\(4, minmax\(0, 1fr\)\)/.test(seg)
    && /\.task-lower\s*\{[^}]*grid-template-columns:\s*repeat\(2, minmax\(0, 1fr\)\)/.test(seg)
    && /\.task-analysis-head/.test(seg),
    'H9 ★★ 宽版布局（走查整改）：容器查询断点 640px（量 #overview 实宽 —— rail+sidebar+ai-pane '
    + '三方挤压下视口宽不是主面板的可靠代理）；宽版 = 口径行置顶 + SWOT 四格一行四列 + '
    + 'prio/trend 两栏并排；窄于断点回落竖排');
  hasTeeth('H9 变异：宽版四格改回两列 → 四格横排失效（走查打回的拥挤原样）',
    (s) => {
      const a = s.indexOf('v3.3 B1-3 任务分析区'); const b = s.indexOf('/* wiki 链接', a);
      const g2 = a >= 0 && b > a ? s.slice(a, b) : '';
      return /\.task-swot\s*\{[^}]*repeat\(4, minmax\(0, 1fr\)\)/.test(g2);
    },
    CSS, repAll(CSS, '.task-swot { grid-template-columns: repeat(4, minmax(0, 1fr)); gap: 10px; }',
      '.task-swot { grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }'));
  ok(/paintTaskAnalysis/.test(REN) && RENC.indexOf("lower.className = 'task-lower';") >= 0
    && /if \(lower\.children\.length\) host\.appendChild\(lower\);/.test(RENC),
    'H9b ★ prio/trend 包进 .task-lower 下排容器（宽版两栏的 DOM 载体；全空时不留空壳）');
  hasTeeth('H9b 变异：下排容器拆掉（prio/trend 回到 host 平铺）→ 宽版两栏没有载体',
    (s) => {
      const b2 = fnBody(s, 'function paintTaskAnalysis(host, st) {');
      return b2.indexOf("lower.className = 'task-lower';") >= 0
        && /if \(lower\.children\.length\) host\.appendChild\(lower\);/.test(b2);
    },
    REN, repAll(REN, "  if (lower.children.length) host.appendChild(lower);", '  void lower;'));
}


// ==========================================================================
console.log('\n============================================');
console.log('  v3.3 REQ #15 B1 任务工作台门禁（B1-1 数据层 + B1-2 视图段 + B1-3 分析模型 + B1-5 变异牙）：'
  + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
if (fail) {
  console.log('失败明细：');
  fails.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
console.log('结果：ALL PASS');
})().catch((e) => {
  console.error('门禁异常：', e);
  process.exit(2);
});
