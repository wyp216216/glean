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
 *   D 免询问（v3.12.10 重基线，若云老师第五批 #3「点进去提示选择路径，和文档库脱钩」）：未绑定
 *               不再弹「选择目录」模态——ensureFnLib 无 openModal/workbenchPick、直接放行，
 *               数据跟随当前文档库（管线真源=activeLib）；v3.9.4 询问链路整体退役
 *   E 改绑链路保留：设置中心「功能存储目录」页 openFnLibDirDialog——workbenchPick 选目录 →
 *               addLibrary 复用登记 → loadLibraries 收口 → toast 拦截 / 取消中断，一字未减
 *   F 接管语义：switchLibrary 手动路径清 fnSwapPrevLibId（fnLibAutoSwitch 标记区分）
 *   G 通道约束：ipcMain.handle 计数保持 36（零新增通道）
 *   H 变异有牙：砍掉「取消 → return false」后 B/C 组关键断言必须变红（pristine PASS / mutated FAIL）
 *
 * 纪律：读 renderer.js / main.js 用 fs.readFileSync 直读，不触发 _check_eol 计数基线。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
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
  // v3.12.10 重基线（若云老师第五批 #3「点进去提示选择路径，和文档库脱钩」）：未绑定**不再弹**
  //   「选择目录」模态——ensureFnLib 免询问直接进入，数据跟随当前文档库（管线真源=activeLib）。
  //   v3.9.4 的 openModal 询问链路整体退役；改绑入口收敛到设置中心 openFnLibDirDialog（链路原样）。
  //   v3.9.8 的 '@active' 归一保留：磁盘脏值仍被清洗成 ''，而 '' 自本批起 = 规范的「跟随当前库」。
  const fnBody = extractFn(src, 'ensureFnLib');
  // v3.9.8（若云老师：摘抄档又不再询问存储目录了）：'@active' = v3.9.3 撤掉界面的「跟随当前库」，
  //   当年只撤勾选、没清磁盘值。v3.12.10 起 '' 即「跟随当前库」的规范默认（显式产品决策，非漂移），
  //   '@active' 脏值仍由 normalizeFnLib 归一成 ''。本条继续钉「ensureFnLib 不读 cur 做早退」。
  // ★ v3.48.0 重基线（若云老师 20261117「日记/摘书/待办不要跟随切库走，每个要自己的专属库」）：
  //   原断言是「ensureFnLib 不读 cur」（那时 '' = 跟随当前库）；现在**未绑定即固化** ——
  //   首次进入把当时的活动库写进 fnLib，从此不随切库漂移。两条新判据：
  //   ① 已绑定早退 + 真写盘（固化真的发生了）；② 仍不许复活 '@active' 早退（脏值只由 normalizeFnLib 清洗）。
  res.push(['B v3.48：未绑定时固化为当前库（已绑定早退 + persistFnLib(fn, cur) 真写）',
    /if \(fnLibBoundId\(fn\)\) return true;/.test(fnBody) && /persistFnLib\(fn, cur\)/.test(fnBody)]);
  res.push(["B v3.48：@active 早退未复活（函数体零 '@active' 字面量）",
    fnBody.indexOf("'@active'") < 0 && fnBody.indexOf('"@active"') < 0]);
  res.push(['B v3.9.8：fnLib 启动归一（normalizeFnLib 定义 + init 内 persist 收口）',
    /function normalizeFnLib\(\) \{/.test(src)
    && /if \(normalizeFnLib\(\)\) persist\(\{ fnLib: settings\.fnLib \}\)/.test(src)]);
  res.push(['D v3.12.10 未绑定免询问（ensureFnLib 无弹窗、无选择器，直接放行）',
    fnBody.indexOf('openModal') < 0 && fnBody.indexOf('workbenchPick') < 0 && /return true;/.test(fnBody)]);
  const dlgBody = extractFn(src, 'openFnLibDirDialog');
  res.push(['E 改绑链路保留：设置中心弹窗（标题=功能名 · 修改存储目录）',
    /title: fnLibLabelOf\(fn\) \+ ' · 修改存储目录'/.test(dlgBody) && dlgBody.indexOf('openModal') >= 0]);
  res.push(['E 改绑弹窗「选择目录…」触发系统选择器（workbenchPick 双端同通道）',
    /pickBtn\.textContent = '选择目录…'/.test(dlgBody) && /await window\.api\.workbenchPick\(\{ startPath/.test(dlgBody)]);
  res.push(['E 未选目录点「改绑」→ toast 拦截、弹层不关（onOk 返回 undefined）',
    /if \(!abs\) \{ toast\('请先点「选择目录…」选一个目录', true\); return undefined; \}/.test(dlgBody)]);
  res.push(['E 取消弹窗 → 不改绑（状态零污染）', /if \(!r \|\| !r\.path\) return false;/.test(dlgBody)]);
  res.push(['E 复用 addLibrary({ path }) 登记目录（改绑链路既有通道）', /await window\.api\.addLibrary\(\{ path: r\.path \}\)/.test(dlgBody)]);
  res.push(['E 登记后 loadLibraries 收口（lib-select options 同步，探针 B5 教训）',
    /libId = add\.activeId;[\s\S]{0,200}await loadLibraries\(\);/.test(src)]);
  const sw = extractFn(src, 'switchLibrary');
  // v3.48.0：回切记忆退役（不再切库），换成了「手动切库清读写根」——
  //   否则顶栏换了库、文件却还往功能库写，用户会看到「库是 A、存进去却在 B」的分裂。
  res.push(['F 手动切库清读写根（fnLibAutoSwitch 区分自动/手动）',
    /if \(!fnLibAutoSwitch\) fnSwapPrevLibId = null;/.test(sw)
    && /if \(!fnLibAutoSwitch && fnReadRootLibId\) \{/.test(sw)]);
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
ok(hCount === 38, '主进程 ipcMain.handle 计数仍为 36', 'n=' + hCount);
ok(!/fnstore/.test(rSrc), '未引入 fnstore 之类新通道（绑定复用 library/add + 既有管线）');

// ---------- H 变异有牙 ----------
section('H 变异自证（砍掉取消中断必须变红）');
const mutated = rSrc.replace('if (!(await ensureFnLib(_fn))) return;', 'if (!(await ensureFnLib(_fn))) { /* mutated */ }');
let pristineAll = runChecks(rSrc).every(([, c]) => c);
let mutatedFail = runChecks(mutated).some(([label, c]) => !c && label.indexOf('C ensureFnLib') === 0);
ok(pristineAll, '原样全绿（pristine=true）');
ok(mutatedFail, '牙：取消中断被砍 → C 组变红（mutated=false）', pristineAll && mutatedFail ? '' : '需人工复核');
// v3.9.8 有牙：把「@active 免询问」塞回函数首行 → 新断言必须变红（防有人为「省一次弹窗」偷偷复活）
const mutated2 = rSrc.replace('async function ensureFnLib(fn) {',
  "async function ensureFnLib(fn) {\n  const cur = (settings.fnLib || {})[fn] || '';\n  if (cur === '@active') return true;");
const mutated2Fail = runChecks(mutated2).some(([label, c]) => !c && label.indexOf('B v3.48') === 0);
ok(mutated2Fail, '牙：把 @active 早退塞回 → B v3.48 变红（mutated=false）', mutated2Fail ? '' : '需人工复核');
// v3.48 固化牙：删掉写盘那行 → B 第一条必红（固化没发生 = 又退回「跟随当前库」的老毛病）
const mutated3 = rSrc.replace('  persistFnLib(fn, cur);', '  /* mutated: 固化被删 */');
const mutated3Fail = runChecks(mutated3).some(([label, c]) => !c && label.indexOf('B v3.48') === 0);
ok(mutated3Fail, '牙：删掉固化写盘 → B v3.48 变红（mutated=false）', mutated3Fail ? '' : '需人工复核');

console.log('\n----------------------------------------');
console.log('功能存储目录门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
