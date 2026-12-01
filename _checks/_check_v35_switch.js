/* ============================================================================
 * _check_v35_switch.js —— V3.5.0 需求文档 · 切换专项门禁（#40 ~ #45）
 *
 * 钉的是本批的结构契约（真机行为由 _probe_v35_switch.js 覆盖）：
 *   A. #42 统一视图模型：setView 切换时强制卸载不再使用的容器（禁残留）
 *   B. #43 切换前 flush：flushBeforeViewSwitch 统一钩子 + rail/命令面板两入口 + 失败取消切换
 *   C. #44 标题单一状态源：activeViewTitle 派生 + updateZenBar 单一出口 + updateOverview 收口
 *   D. #45 过渡态：清空即卸载 + 异步视图「正在读取…」提示锚仍在
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');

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

console.log('===== V3.5 切换专项门禁（#42 flush 44/45） =====');

/* ---------- A. #42 统一视图模型：强制卸载 ---------- */
section('A. #42 setView 强制卸载（切走即清容器）');
{
  // 卸载块必须整体落在 setView 内、显隐 toggle 之前（渲染分派之前完成拆除）
  const block = between(RC, 'if (prev !== v) {', "treeEl.classList.toggle('hidden', v !== 'tree');");
  ok(block.length > 0, 'A1 卸载块落在 setView 内、显隐切换之前（可定位）');
  ok(/if \(!inListPane && listEl && listEl\.firstChild\) listEl\.innerHTML = '';/.test(block),
    'A2 #list 宿主族（list/diary/note/meeting）切走即清（新视图不落 #list 时）');
  ok(/if \(v !== 'todo' && todoPaneEl && todoPaneEl\.firstChild\) todoPaneEl\.innerHTML = '';/.test(block),
    'A3 #todo-pane 切走即清');
  ok(/if \(v !== 'tree' && treeEl && treeEl\.firstChild\) treeEl\.innerHTML = '';/.test(block),
    'A4 #tree 切走即清');
  ok(/if \(v !== 'outline' && outlinePaneEl && outlinePaneEl\.firstChild\) outlinePaneEl\.innerHTML = '';/.test(block)
    && /if \(v !== 'cardwall' && cardwallPaneEl && cardwallPaneEl\.firstChild\) cardwallPaneEl\.innerHTML = '';/.test(block)
    && /if \(v !== 'rel' && relPaneEl && relPaneEl\.firstChild\) relPaneEl\.innerHTML = '';/.test(block)
    && /if \(v !== 'writing' && writingPaneEl && writingPaneEl\.firstChild\) writingPaneEl\.innerHTML = '';/.test(block),
    'A5 工作台四 pane（outline/cardwall/rel/writing）切走即清');
  ok(countOf(RC, "studioPaneEl && studioPaneEl.firstChild") === 0,
    'A6 ★ #studio-pane 不进卸载块（带静态骨架 #studio-tabs/#studio-toolbar，整体清空会拆骨架）');
  // 整树重挂载语义：新视图进入时各 renderX 自清（进入侧兜底，既有行为钉住防回归）
  ok(/function renderDiary\(\) \{\s*if \(view !== 'diary'\) return;\s*listEl\.innerHTML = '';/.test(RC),
    'A7 renderDiary 进入即自清（整树重挂载的进入侧）');
}
{
  // 变异牙 ①：把 A2 那行删掉 → 门禁必须红（证明谓词有牙）
  const pred = (s) => /if \(!inListPane && listEl && listEl\.firstChild\) listEl\.innerHTML = '';/.test(
    between(codeOnly(s), 'if (prev !== v) {', "treeEl.classList.toggle('hidden', v !== 'tree');"));
  hasTeeth('A2 #list 卸载行', pred, R, R.replace("if (!inListPane && listEl && listEl.firstChild) listEl.innerHTML = '';", ''));
}

/* ---------- B. #43 切换前 flush 统一钩子 ---------- */
section('B. #43 flushBeforeViewSwitch 统一钩子');
ok(/async function flushBeforeViewSwitch\(desc\) \{/.test(RC),
  'B1 flushBeforeViewSwitch 统一钩子存在（三个模块共用的唯一收口）');
ok(/if \(!dirty \|\| !currentRel\) return true;/.test(RC),
  'B2 无未保存改动直接放行（不弹多余保存）');
ok(/const okSave = await save\(\);/.test(RC) && /if \(!okSave\) \{/.test(RC),
  'B3 保存失败 → 返回 false（调用方取消切换，不 persist）');
ok(/async function onRailTabClick\(id\) \{[\s\S]*?if \(!\(await flushBeforeViewSwitch\(id\)\)\) return;/.test(RC),
  'B4 rail 标签点击走 flush（保存失败取消，不落 persist）');
ok(/async function flushThenView\(v\) \{[\s\S]*?if \(!\(await flushBeforeViewSwitch\(v\)\)\) return;\s*setView\(v\);/.test(RC),
  'B5 flushThenView 包装（命令面板结构视图项统一入口）');
ok(/async function flushThenType\(key\) \{[\s\S]*?if \(!\(await flushBeforeViewSwitch\(key\)\)\) return;\s*enterTypeView\(key\);/.test(RC),
  'B6 flushThenType 包装（命令面板类型视图项统一入口）');
ok(countOf(RC, "run: () => flushThenType('diary')") === 1
  && countOf(RC, "run: () => flushThenType('todo')") === 1,
  'B7 命令面板 view-diary / view-todo 走 flush 包装');
ok(countOf(RC, "run: () => setView('tree')") === 0,
  'B8 命令面板视图项不再直连 setView（全部经 flush，防绕过）');
{
  // 变异牙 ②：把 onRailTabClick 里的 flush 调用改回直通 → 门禁必须红
  const pred = (s) => /async function onRailTabClick\(id\) \{[\s\S]*?if \(!\(await flushBeforeViewSwitch\(id\)\)\) return;/.test(s);
  hasTeeth('B4 rail flush 调用', pred, R,
    R.replace('if (!(await flushBeforeViewSwitch(id))) return;', 'if (false) return;'));
}

/* ---------- C. #44 标题单一状态源 ---------- */
section('C. #44 标题从激活模块状态派生');
ok(/function activeViewTitle\(\) \{/.test(RC),
  'C1 activeViewTitle 派生函数存在');
{
  const fn = between(R, 'function activeViewTitle() {', 'function updateZenBar() {');
  ok(/if \(!overviewWant\) return '';/.test(fn),
    'C2 overviewWant=false（主区是文档区）→ 标题回落文档标题');
  ok(/diary: '日记', note: '摘抄笔记', meeting: '会议周报', todo: '待办工作台',/.test(fn),
    'C3 四类内容视图的模块名映射（含工作台族）');
}
ok(/zenTitleEl\.textContent = activeViewTitle\(\) \|\| currentTitle \|\| '拾穗';/.test(RC),
  'C4 updateZenBar 单一出口：模块名 → 文档标题 → 「拾穗」三级派生');
ok(countOf(RC, "currentTitle || '拾穗'") === 1,
  'C5 ★ 标题拼接只剩 updateZenBar 一处（禁第二份独立维护的状态）',
  'n=' + countOf(RC, "currentTitle || '拾穗'"));
ok(/function updateOverview\(\) \{\s*syncDocToolbar\(\);[^]*?updateZenBar\(\);/.test(RC),
  'C6 updateOverview 收口调 updateZenBar（右侧归属变化的唯一刷新点）');
{
  // 变异牙 ③：updateZenBar 退回旧实现（不派生）→ 门禁必须红
  const pred = (s) => /zenTitleEl\.textContent = activeViewTitle\(\) \|\| currentTitle \|\| '拾穗';/.test(codeOnly(s));
  hasTeeth('C4 updateZenBar 派生', pred, R,
    R.replace("zenTitleEl.textContent = activeViewTitle() || currentTitle || '拾穗';",
      "zenTitleEl.textContent = currentTitle || '拾穗';"));
}

/* ---------- D. #45 过渡态 ---------- */
section('D. #45 过渡态：卸载 + 异步视图提示');
ok(/function showTodoScanning\(/.test(RC),
  'D1 todo 异步视图「正在读取…」提示函数仍在（>220ms 才出，同步渲染不出假提示）');
ok(/if \(prev !== v\) \{[\s\S]*?listEl\.innerHTML = '';/,
  'D2 切换瞬间旧内容即被拆除（清空 = 原生 DOM 的骨架等价物，无闪现载体）');

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
if (fail) {
  console.log('失败项：');
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
