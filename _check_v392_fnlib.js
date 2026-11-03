'use strict';
/* ============================================================================
 * _check_v392_fnlib.js —— v3.9.2 真机反馈批四项之 #2：功能存储目录（首次进入弹「输入路径」）
 *
 * 验证（默认值 + 引擎 + 接线顺序 + 取消中断 + 接管语义 + 通道约束 + 变异有牙）：
 *   A 默认值：renderer SETTINGS_DEFAULTS 与 main loadSettings 双落点都有 fnLib（四功能键齐全）
 *   B 引擎：fnLibKeyOf（excerpt→note 跟随）/ fnLibBoundId（删库视同未配置）/ persistFnLib /
 *           ensureFnLib / fnLibSyncTab 全在；FN_LIB_LABELS 恰好四键（todo/search 等不在 → 不弹）
 *   C 接线顺序：onRailTabClick 里 ensureFnLib 在 persist({sideTab}) 之前（取消 → 状态零污染）；
 *               fnLibSyncTab 在 applyCollapse 之后（显隐先收口、切库异步补数据）
 *   D 对话语义（v3.9.4 重基线）：先弹 openModal 提示弹窗（标题=功能名·文档存储目录），弹窗内
 *               「选择目录…」按钮触发系统选择器 workbenchPick；未选目录点绑定 → toast 拦截；
 *               取消弹窗 → 不进入（v3.9.2 输入框 / v3.9.3 裸选择器两版均已退役）
 *   E 登记复用：走 window.api.addLibrary({ path })（既有通道），不新增任何 invoke
 *   F 接管语义：switchLibrary 手动路径清 fnSwapPrevLibId（fnLibAutoSwitch 标记区分）
 *   G 通道约束：ipcMain.handle 计数保持 36（零新增通道）
 *   H 变异有牙：砍掉「取消 → return false」后 B/C 组关键断言必须变红（pristine PASS / mutated FAIL）
 *
 * 纪律：读 renderer.js / main.js 用 fs.readFileSync 直读，不触发 _check_eol 计数基线。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const norm = (s) => String(s == null ? s : s).replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let depth = 0, j = src.indexOf('{', i);
  const start = j;
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1); }
  }
  return '';
}

let rSrc = norm(readSrc('renderer.js'));
let mSrc = norm(readSrc('main.js'));

function runChecks(src) {
  const res = [];
  const engine = ['function fnLibKeyOf(', 'function fnLibBoundId(', 'function persistFnLib(', 'async function ensureFnLib(', 'async function ensureFnLibActive(', 'async function fnLibSyncTab('];
  res.push(['B 引擎六函数齐备', engine.every((s) => src.indexOf(s) >= 0)]);
  res.push(['B FN_LIB_LABELS 恰好四键（todo/查询等不弹）',
    /const FN_LIB_LABELS = \{ diary: '日记', note: '摘抄笔记', meeting: '会议周报', writing: '创作工作台' \};/.test(src)]);
  res.push(['B excerpt 跟随 note', src.indexOf("if (tabId === 'excerpt') return 'note';") >= 0]);
  res.push(['B 绑定库被删 → 视同未配置', /some\(\(l\) => l && l\.id === v\) \? v : ''/.test(src)]);
  const click = extractFn(src, 'onRailTabClick');
  const iEnsure = click.indexOf('await ensureFnLib(_fn)');
  const iPersist = click.indexOf("persist({ sideTab: id, sidebarLevel: 0, sidebarCollapsed: false })");
  const iApply = click.indexOf('applyCollapse();');
  const iSync = click.indexOf('await fnLibSyncTab(fnLibKeyOf(id))');
  res.push(['C ensureFnLib 在 persist(sideTab) 之前（取消 → 状态零污染）',
    iEnsure >= 0 && iPersist >= 0 && iEnsure < iPersist && /if \(!\(await ensureFnLib\(_fn\)\)\) return;/.test(click)]);
  res.push(['C ensureFnLibActive 每次进入都在档位落盘前执行（重入切库）',
    /await ensureFnLibActive\(_fn\);/.test(click) && click.indexOf('await ensureFnLibActive(_fn);') < iPersist]);
  res.push(['C fnLibSyncTab 在 applyCollapse 之后', iApply >= 0 && iSync >= 0 && iApply < iSync]);
  // v3.9.4 重基线：若云老师裁决「要先弹出提示弹窗，在弹窗里面再进行路径选择」——v3.9.3 的
  //   「裸弹系统选择器」退役，改为 openModal 提示弹窗 + 弹窗内「选择目录…」按钮触发 workbenchPick
  //   （v3.9.3 D 组 3 条退役，新 4 条接位，只换不删口径）。
  const fnBody = extractFn(src, 'ensureFnLib');
  res.push(['D 先弹提示弹窗（openModal，标题=功能名·文档存储目录）',
    /title: FN_LIB_LABELS\[fn\] \+ ' · 文档存储目录'/.test(fnBody) && fnBody.indexOf('openModal') >= 0]);
  res.push(['D 弹窗内「选择目录…」按钮触发系统选择器（workbenchPick 双端同通道）',
    /pickBtn\.textContent = '选择目录…'/.test(fnBody) && /await window\.api\.workbenchPick\(\{\}\)/.test(fnBody)]);
  res.push(['D 未选目录点「绑定」→ toast 拦截、弹层不关（onOk 返回 undefined）',
    /if \(!abs\) \{ toast\('请先点「选择目录…」选一个目录', true\); return undefined; \}/.test(fnBody)]);
  res.push(['D 取消弹窗 → 不进入（状态零污染）', /if \(!r\) return false;/.test(fnBody)]);
  res.push(['E 复用 addLibrary({ path }) 登记目录', /await window\.api\.addLibrary\(\{ path: abs \}\)/.test(src)]);
  res.push(['E 登记后 loadLibraries 收口（lib-select options 同步，探针 B5 教训）',
    /libId = add\.activeId;[\s\S]{0,200}await loadLibraries\(\);/.test(src)]);
  const sw = extractFn(src, 'switchLibrary');
  res.push(['F 手动切库清除回切记忆（fnLibAutoSwitch 区分）',
    /if \(!fnLibAutoSwitch\) fnSwapPrevLibId = null;/.test(sw) && (src.match(/fnLibAutoSwitch = true/g) || []).length >= 2]);
  return res;
}

// ---------- A 默认值双落点 ----------
section('A 默认值双落点（renderer + main）');
ok(/fnLib: \{ diary: '', note: '', meeting: '', writing: '' \}/.test(rSrc), 'renderer SETTINGS_DEFAULTS 含 fnLib 四键');
ok(/fnLib: \{ diary: '', note: '', meeting: '', writing: '' \}/.test(mSrc), 'main loadSettings defaults 含 fnLib 四键（同一默认两个落点）');

// ---------- B~F pristine ----------
section('B~F 引擎 / 接线 / 对话 / 接管（pristine）');
for (const [label, cond] of runChecks(rSrc)) ok(cond, label);

// ---------- G 通道约束 ----------
section('G 通道约束（零新增通道）');
const hCount = (mSrc.match(/ipcMain\.handle\(/g) || []).length;
ok(hCount === 36, '主进程 ipcMain.handle 计数仍为 36', 'n=' + hCount);
ok(!/fnstore/.test(rSrc), '未引入 fnstore 之类新通道（绑定复用 library/add + 既有管线）');

// ---------- H 变异有牙 ----------
section('H 变异自证（砍掉取消中断必须变红）');
const mutated = rSrc.replace('if (!(await ensureFnLib(_fn))) return;', 'if (!(await ensureFnLib(_fn))) { /* mutated */ }');
let pristineAll = runChecks(rSrc).every(([, c]) => c);
let mutatedFail = runChecks(mutated).some(([label, c]) => !c && label.indexOf('C ensureFnLib') === 0);
ok(pristineAll, '原样全绿（pristine=true）');
ok(mutatedFail, '牙：取消中断被砍 → C 组变红（mutated=false）', pristineAll && mutatedFail ? '' : '需人工复核');

console.log('\n----------------------------------------');
console.log('功能存储目录门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
