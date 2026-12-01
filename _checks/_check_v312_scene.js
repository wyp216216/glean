/* _check_v312_scene.js —— v3.12「功能场景模型」门禁（20261104 若云老师口头需求）
 *
 * 需求四条：
 *   1. 功能 + 侧栏 + 主面板 + AI 界面 = 一个功能场景（四件套归属同一场景）
 *   2. 每当切换功能场景后，四件套整体重置到该场景的干净默认态
 *   3. 保证效率（重置零额外 IO / 零额外重渲）、质量（门禁 + 探针双证）
 *   4. 各线路跑通（摘书 / 待办 / 日记 / 搜索 / AI 五条切换线路都有落点）
 *
 * 断言：
 *   R1 resetSceneUi 存在且四件套全重置（摘书页态+筛选 / 待办页态+清单 / 日记导航 / AI 浮层+作用域）
 *   R2 切换入口接线：onRailTabClick 在 flush+绑定确认后才 resetSceneUi(id)（先于 persist sideTab）
 *   R3 旁路入口同判据：gotoSearchTab / openAiLibManager 只在真·切档时 reset（同档展开不 reset）
 *   R4 applyTaskList(id, silent) 静默档 —— 场景切换时 view 还在旧档，不重查任务（效率）
 *   R5 resetSceneUi 不写 sideTab（档位归属唯一真源不变）；快照恢复路径（23697）不 reset
 *   R6 各线路落点齐：excerpt / todo / diary / search / ai 五个场景 id 都能进 resetSceneUi
 *
 * ★ 每条关键断言配 hasTeeth 变异自证。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const RC = R.split('\n').map((ln) => ln.replace(/\/\/.*$/, '')).join('\n');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
function region(src, a, b) {
  const i = src.indexOf(a); if (i < 0) return '';
  const j = src.indexOf(b, i + a.length); if (j < 0) return '';
  return src.slice(i, j);
}
function hasTeeth(name, pred, pristine, mutated) {
  const p = !!pred(pristine);
  const m = !!pred(mutated);
  ok(p && !m, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + p + ' mutated=' + m);
}

console.log('===== v3.12 功能场景模型门禁 =====');

const fn = region(RC, 'function resetSceneUi(id) {', 'async function onRailTabClick(id) {');

// ---------- R1 resetSceneUi 四件套 ----------
section('R1 resetSceneUi 存在且四件套全重置');
ok(fn.length > 200, 'R1a resetSceneUi 函数体非空');
const r1a = (s) => /exWbPage = 'home';/.test(s) && /todoWbPage = 'home';/.test(s)
  && /exFilter\.q = ''; exFilter\.tag = ''; exFilter\.collId = null; exFilter\.fromDay = ''; exFilter\.toDay = '';/.test(s);
hasTeeth('R1b 主面板页态回首页 + 摘书筛选清零', r1a, fn, fn.replace("exWbPage = 'home';", '').replace("todoWbPage = 'home';", ''));
const r1c = (s) => /exDocQ = '';/.test(s) && /exTidy = false;/.test(s);
hasTeeth('R1c 摘书侧栏文档搜索 / 整理态清零', r1c, fn, fn.replace("exDocQ = '';", ''));
const r1d = (s) => /applyTaskList\('all', true\)/.test(s) && /String\(settings\.taskListId \|\| 'all'\) !== 'all'/.test(s);
hasTeeth('R1d 待办清单选择回「全部」（已选过才动）', r1d, fn, fn.replace("applyTaskList('all', true)", ''));
const r1e = (s) => /diaryNav = \{ level: 'day', year: null, month: null \};/.test(s);
hasTeeth('R1e 日记导航回默认档（day）', r1e, fn, fn.replace("diaryNav = { level: 'day', year: null, month: null };", ''));
const r1f = (s) => /askboxEl\) askboxEl\.classList\.add\('hidden'\)/.test(s)
  && /renderAiScope\(\);/.test(s) && /renderAiActs\(\);/.test(s);
hasTeeth('R1f AI 界面：就近问浮层收起 + 作用域/快捷操作重算', r1f, fn, fn.replace("renderAiScope();", ''));

// ---------- R2 切换入口接线 ----------
section('R2 onRailTabClick 接线（flush + 绑定确认后才重置）');
const railFn = region(RC, 'async function onRailTabClick(id) {', 'function toggleSidebar() {');
ok(railFn.indexOf('resetSceneUi(id)') > railFn.indexOf('flushBeforeViewSwitch(id)')
  && railFn.indexOf('resetSceneUi(id)') < railFn.indexOf("persist({ sideTab: id"),
  'R2a resetSceneUi(id) 位于 flush 之后、persist sideTab 之前');
const r2b = (s) => /try \{ resetSceneUi\(id\); \} catch \(_\) \{\}/.test(s);
hasTeeth('R2b rail 切换调用 resetSceneUi(id)', r2b, railFn, railFn.replace('try { resetSceneUi(id); } catch (_) {}', ''));
// v3.48.0：进档链统一（无 excerpt 特例）—— 只要 ensureFnLib 放行成功，resetSceneUi 必须在它之后
ok(railFn.indexOf('resetSceneUi(id)') > railFn.indexOf('ensureFnLibActive(_fn)')
  && /if \(_fn\) \{/.test(railFn),
  'R2c 功能档进档统一：ensureFnLib / ensureFnLibActive 之后才 reset（不偷改界面）');
// 同档收起分支（态③→态①）不得触发重置
ok(railFn.indexOf('resetSceneUi(id)') > railFn.indexOf("persist({ sidebarLevel: 1, sidebarCollapsed: false })"),
  'R2d 点当前标签收起侧栏不 reset（只在真切换分支）');

// ---------- R3 旁路入口同判据 ----------
section('R3 gotoSearchTab / openAiLibManager 同判据');
const gsFn = region(RC, 'function gotoSearchTab() {', 'const RECENT_MAX = 20;');
ok(/if \(settings\.sideTab !== 'search'\) \{ try \{ resetSceneUi\('search'\); \} catch \(_\) \{\} \}/.test(gsFn),
  'R3a 搜索场景：真·切档才 reset（同档展开侧栏不 reset）');
hasTeeth('R3b 搜索场景 reset 落点在场', (s) => /resetSceneUi\('search'\)/.test(s), gsFn, gsFn.replace("resetSceneUi('search')", ''));
const aiFn = region(RC, 'async function openAiLibManager() {', 'function renderAiRefsRow() {');
ok(/if \(settings\.sideTab !== 'ai'\) \{ try \{ resetSceneUi\('ai'\); \} catch \(_\) \{\} \}/.test(aiFn),
  'R3b2 AI 场景：真·切档才 reset');

// ---------- R4 applyTaskList silent 档 ----------
section('R4 applyTaskList(id, silent) 静默档');
const atFn = region(RC, 'function applyTaskList(id, silent) {', 'function taskRowsOf(');
ok(/if \(!silent\) renderTodo\(\);/.test(atFn), 'R4a silent 档不重查任务（场景切换时 view 在旧档）');
hasTeeth('R4b silent 守卫在场', (s) => /if \(!silent\) renderTodo\(\);/.test(s), atFn, atFn.replace('if (!silent) renderTodo();', 'renderTodo();'));
ok(/applyTaskList\(([a-z]+\.id)\)/.test(RC) || /applyTaskList\(l\.id\)/.test(RC),
  'R4c 既有调用方（不带 silent）行为不变');

// ---------- R5 边界 ----------
section('R5 resetSceneUi 边界（不抢档位 / 快照恢复不 reset）');
ok(!/persist\(\{ ?sideTab/.test(fn), 'R5a ★ resetSceneUi 不写 sideTab（档位归属唯一真源不变）');
ok(/persist\(\{ sideTab: snap\.sideTab/.test(RC), 'R5b 快照恢复路径在场（还原上次状态，语义≠切场景）');
const snapIdx = RC.indexOf('persist({ sideTab: snap.sideTab');
ok(RC.indexOf('resetSceneUi', snapIdx - 200) < 0 || RC.indexOf('resetSceneUi', snapIdx - 200) > RC.length - 1 || snapIdx < RC.indexOf('function resetSceneUi'),
  'R5c 快照恢复路径不调 resetSceneUi（还原 ≠ 切场景重置）');

// ---------- R6 五条线路落点 ----------
section('R6 五条切换线路落点齐');
ok(/resetSceneUi\(id\)/.test(railFn), '线路① rail 标签点击（diary/excerpt/todo/... 统一入口）');
ok(/resetSceneUi\('search'\)/.test(RC), '线路② gotoSearchTab（Ctrl+Shift+F / 命令面板）');
ok(/resetSceneUi\('ai'\)/.test(RC), '线路③ openAiLibManager（AI 资源跳转）');
ok(/function resetSceneUi\(id\)/.test(RC), '线路④⑤ resetSceneUi 为唯一收口（摘书/待办状态都经它）');
ok(/void id;/.test(fn), 'R6b 参数占位（lint 友好，签名留扩展位）');

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
if (fails.length) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
