/* ============================================================================
 * _check_v216_typedock.js —— v2.16 M1-b「固定工作台入口区（#type-dock 升级）」专项门禁
 *
 * 覆盖（派单稿 §4.1 八项必覆盖）：
 *   1 renderTypeDock 4 行 + 顺序 + row.className 字符串形态（★ 回归防线，v27/v28/v29 逐字钉住的形态）
 *   2 editTypePath / enterTypeView 函数名仍在（v27:228 / v29:207 钉住）
 *   3 行内 5 个 class 仍在：.ti / .tn / .tc / .tp / .tadd（v27:227 钉住）
 *   4 index.html 的 #type-dock 仍是精确空容器串（v27:225 钉住）
 *   5 TYPE_DEFS[].icon 四键仍在（防「顺手删掉 emoji 字段」）
 *   6 新增样式段零字面色值（剥注释后扫十六进制 / rgb() / hsl() 字面量）
 *   7 _check_v213_toolui.js 的 A11/A12 口径复检：renderer.js 代码行零 ipcRenderer / 零 require(
 *   8 ★ 有牙：把 renderTypeDock 的 row.className 形态变异 → 第 1 条须翻红
 *
 * 纪律（沿用既有 _check_v214 / _check_v215 / _check_v216_workbench 系列）：纯 Node 可跑、
 *   不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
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
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return src.slice(i, j < 0 ? src.length : j);
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');

// ============================================================================
section('1. ★ 回归防线：renderTypeDock 4 行 + 顺序 + row.className 字符串形态');
// ============================================================================
const DEFS = sliceBetween(R, 'const TYPE_DEFS = [', '];');
ok((DEFS.match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
  '1a TYPE_DEFS 恰四条（diary/note/meeting/todo）',
  'n=' + (DEFS.match(/key: '(diary|note|meeting|todo)'/g) || []).length);
ok(/function renderTypeDock\(\)/.test(R), '1b renderTypeDock() 函数名仍在（v27:228 / v29:203 逐字钉住）');
const iD = DEFS.indexOf("key: 'diary'"), iN = DEFS.indexOf("key: 'note'");
const iM = DEFS.indexOf("key: 'meeting'"), iT = DEFS.indexOf("key: 'todo'");
ok(iD >= 0 && iD < iN && iN < iM && iM < iT,
  '1c 四行顺序 = 日记 / 摘抄笔记 / 会议周报 / 待办事项（v29:1035 逐字钉住）',
  'diary=' + iD + ' note=' + iN + ' meeting=' + iM + ' todo=' + iT);
const CLS_RE = /row\.className = 'type-row' \+ \(view === d\.key \? ' active' : ''\)/;
ok(CLS_RE.test(R), "1d ★ row.className 字符串形态原样（v29:205 逐字钉住，动一处就红）");
// 有牙：变异 row.className 形态 → 1d 必须翻红
hasTeeth('1d row.className 形态',
  (src) => CLS_RE.test(src),
  R, R.replace("row.className = 'type-row' + (view === d.key ? ' active' : '')",
    "row.className = 'type-row' + (view === d.key ? ' on' : '')"));
// 有牙：删一行 TYPE_DEFS → 1a 必须翻红
hasTeeth('1a 四条 TYPE_DEFS',
  (src) => (sliceBetween(src, 'const TYPE_DEFS = [', '];').match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
  R, R.replace("{ key: 'todo',    label: '待办事项', icon: '☑', tpl: 'todo',    defPath: '待办', match: ['待办事项'] },", ''));

// ============================================================================
section('2. editTypePath / enterTypeView 函数名仍在');
// ============================================================================
ok(/function editTypePath\(key\)/.test(R), '2a editTypePath(key) 函数名仍在（v27:228 钉住；实现由 askText 改为打开「更改路径」面板）');
ok(/function enterTypeView\(key\)/.test(R), '2b enterTypeView(key) 唯一进入入口仍在（v29:207 / v28:181 钉住）');
ok(/row\.addEventListener\('click', \(\) => enterTypeView\(d\.key\)\)/.test(R),
  '2c 点 dock 行 = enterTypeView（v29:207 逐字钉住）');

// ============================================================================
section('3. 行内 5 个 class 仍在：.ti / .tn / .tc / .tp / .tadd');
// ============================================================================
const CLS = [['ti', 'ic'], ['tn', 'nm'], ['tc', 'ct'], ['tp', 'tp'], ['tadd', 'add']];
CLS.forEach(([cls]) => {
  ok(new RegExp("className = '" + cls + "'").test(R), '3 ' + cls + ' 在 renderTypeDock 内齐备（v27:227 钉住）');
});
ok(/document\.createElement\('button'\)[\s\S]{0,80}?add\.className = 'tadd'/.test(R), '3b ＋钮仍是 <button>（语义标签，非 div @click）');

// ============================================================================
section('4. index.html 的 #type-dock 仍是精确空容器串');
// ============================================================================
ok(/<div id="type-dock" class="type-dock"><\/div>/.test(H),
  '4 ★ index.html:60 精确空容器串原样（v27:225 逐字钉住 —— 新增标题行只能 JS 生成，不得写进 HTML）');
hasTeeth('4 空容器串',
  (src) => /<div id="type-dock" class="type-dock"><\/div>/.test(src),
  H, H.replace('<div id="type-dock" class="type-dock"></div>', '<div id="type-dock" class="type-dock"><b>x</b></div>'));

// ============================================================================
section('5. TYPE_DEFS[].icon 四键仍在（防顺手删 emoji 字段）');
// ============================================================================
['diary', 'note', 'meeting', 'todo'].forEach((k) => {
  const seg = sliceBetween(DEFS, "key: '" + k + "'", '},');
  ok(/icon: '.+?'/.test(seg), '5 TYPE_DEFS[' + k + '].icon 字段仍在（TYPE_ICONS 是并列新增，不替换 icon）');
});

// ============================================================================
section('6. 新增样式段零字面色值（剥注释后扫十六进制 / rgb() / hsl()）');
// ============================================================================
const START = '/* ===== v2.16 M1-b：固定工作台入口区';
const END = '/* ===== /v2.16 M1-b';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 200, '6a 找到 v2.16 M1-b 样式段（起止哨兵齐备）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, ''); // 剥注释
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), '6b ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
ok(/\.type-row \.ti-ico \{ width: 18px; height: 18px;/.test(SEG_NC),
  '6c 图标尺寸按派单稿 .type-row .ti-ico { width:18px; height:18px }');
// v2.16 M6 R4：侧栏内容折叠钮删除 → 折叠态选择器已随之删除 → 反向钉（防死选择器回流）。
ok(!/body\.side-tools-folded/.test(SEG_NC),
  '6d ★ M6 R4：body.side-tools-folded 折叠态选择器已从本段全删（反向钉）');
hasTeeth('6b 零字面色值',
  (src) => {
    const nc = sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '');
    return !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(nc);
  },
  S, S.replace('.type-dock-head { display: flex;', '.type-dock-head { display: flex; color: #123456;'));

// ============================================================================
section('7. A11/A12 口径复检：renderer.js 代码行零 ipcRenderer / 零 require(');
// ============================================================================
const R_CODE_LINES = R.split('\n').filter((ln) => {
  const t = ln.trim();
  return !(t.indexOf('//') === 0 || t.indexOf('*') === 0 || t.indexOf('/*') === 0);
});
ok(!R_CODE_LINES.some((ln) => ln.indexOf('ipcRenderer') >= 0),
  '7a renderer.js 代码行零 ipcRenderer（仅注释里可出现字样）');
ok(!R_CODE_LINES.some((ln) => ln.indexOf('require(') >= 0),
  '7b renderer.js 代码行零 require（渲染层无 Node 能力）');

// ============================================================================
section('8. 防御性写法：refreshWorkbench 对缺失 workbenchGet 的 vm stub 静默降级');
// ============================================================================
ok(/if \(!window\.api \|\| typeof window\.api\.workbenchGet !== 'function'\) return;/.test(R),
  '8a ★ refreshWorkbench 先判 typeof window.api.workbenchGet === \'function\'（vm stub 无此 API → 直接返回，门禁不红）');
ok(/function buildTypeIcon\(key\) \{[\s\S]{0,220}?typeof document\.createElementNS !== 'function'\) return null;/.test(R),
  '8b ★ buildTypeIcon 先判 document.createElementNS 存在（vm stub 只有 createElement → 退回 emoji 文本）');
ok(/if \(!typeDockEl \|\| !workbenchState\) return;/.test(R),
  '8c paintWorkbenchInPlace 空守卫（未取到数据 / 容器缺失均不抛）');
ok(/try \{ res = await window\.api\.workbenchGet\(\); \} catch \(_\) \{ return; \}/.test(R),
  '8d workbenchGet 失败静默降级（不抛，不 toast）');

// ============================================================================
section('9. M1-b2：绑定面板 + 更改路径选择器（单弹层视图切换）');
// ============================================================================
const PANEL_NAMES = ['openWorkbenchBindPanel', 'renderWorkbenchBindList', 'renderWorkbenchPathPicker', 'applyWorkbenchBind', 'resetAllWorkbench', 'workbenchPathText', 'workbenchErrText'];
PANEL_NAMES.forEach((nm) => {
  ok(new RegExp('function ' + nm + '\\(').test(R), '9 ' + nm + '() 已实现');
});
// 顶部小标题行：JS 生成、class = type-dock-head（不污染「恰 4 个 .type-row」）
ok(/dockHead\.className = 'type-dock-head'/.test(R), "9b 顶部小标题行 class = 'type-dock-head'（非 .type-row）");
ok(/⚲ 固定工作台 · 绑定路径/.test(R), '9c 标题文案「⚲ 固定工作台 · 绑定路径」');
ok(/dockBind\.textContent = '绑定'/.test(R), '9d 标题行右侧「绑定」钮');
// editTypePath 改为打开面板（不再是 askText）
const EDIT_BODY = sliceBetween(R, 'async function editTypePath(key) {', '\n}');
ok(EDIT_BODY.indexOf('openWorkbenchBindPanel(key)') >= 0 && EDIT_BODY.indexOf('askText(') < 0,
  '9e ★ editTypePath 由 askText 改为 openWorkbenchBindPanel(key)（原输入框调用已消失）');
// setTypePath 保留不动（settings.typePaths 的写入口）
const SETBODY = sliceBetween(R, 'function setTypePath(key, p) {', '\n}');
ok(/persist\(\{ typePaths: m \}\)/.test(SETBODY), '9f ★ setTypePath() 原样保留（settings.typePaths 仍是「跟库回落」配置源）');
// 单弹层：面板区只有一次 openModal（视图切换不新开 modal）
const PANEL_REGION = sliceBetween(R, 'async function openWorkbenchBindPanel(focusKey) {', 'async function applyWorkbenchBind(');
const modalCalls = (PANEL_REGION.match(/openModal\(/g) || []).length;
ok(modalCalls === 1, '9g ★ 面板区只调一次 openModal（「绑定面板 ⇄ 更改路径」为面板内视图切换，不嵌套）', 'calls=' + modalCalls);
ok(/hideOk: true, cancelText: '关闭'/.test(PANEL_REGION), '9h 面板走 hideOk + 关闭（复用共享 #modal-box 的既有形态）');
// workbenchPick 取消（path=null）不报错
ok(/if \(!res\.path\) return; \/\/ 用户取消/.test(R), '9i ★ workbenchPick 返回 path=null（用户取消）→ 直接 return，不 toast 报错');
// 失败短码 → 明确文案
ok(/BAD_PATH: '路径不存在或不是文件夹'/.test(R) && /PATH_ESCAPE: '该路径不在允许范围内'/.test(R),
  '9j 失败短码给明确文案（BAD_PATH / PATH_ESCAPE）');
// 面板 CSS 齐备（.type-dock-head / .wb-row / .wb-tree / .wb-btn 均在 v2.16 段内）
['.type-dock-head', '.wb-row', '.wb-tree', '.wb-btn', '.wb-foot'].forEach((sel) => {
  ok(SEG.indexOf(sel) >= 0, '9k 面板样式 ' + sel + ' 在 v2.16 M1-b 段内');
});
// 有牙：把 editTypePath 改回 askText → 9e 翻红
hasTeeth('9e editTypePath 走面板',
  (src) => {
    const b = sliceBetween(src, 'async function editTypePath(key) {', '\n}');
    return b.indexOf('openWorkbenchBindPanel(key)') >= 0 && b.indexOf('askText(') < 0;
  },
  R, R.replace('await openWorkbenchBindPanel(key);', "const x = await askText('t', '', ''); setTypePath(key, x);"));
// 有牙：在面板区再插一次 openModal（嵌套）→ 9g 翻红
hasTeeth('9g 面板区单次 openModal',
  (src) => (sliceBetween(src, 'async function openWorkbenchBindPanel(focusKey) {', 'async function applyWorkbenchBind(').match(/openModal\(/g) || []).length === 1,
  R, R.replace('renderWorkbenchPathPicker(host, key, showList);\n  }', 'renderWorkbenchPathPicker(host, key, showList); openModal({ title: "x" });\n  }'));

// ============================================================================
section('10. 修复轮：① 恢复默认文案作用域可辨 + 二段式确认；② .tp 末两段显示');
// ============================================================================
const LIST_REGION = sliceBetween(R, 'function renderWorkbenchBindList(host, showList, showPicker) {', '/** 「更改路径」视图');
const PICK_REGION = sliceBetween(R, 'function renderWorkbenchPathPicker(host, key, showList) {', '/** 落绑定：');
// ①-a 面板底部：文案写明「全部」
ok(/reset\.textContent = '恢复全部为「跟当前库」'/.test(LIST_REGION),
  '10a ★ 面板底部文案 = 「恢复全部为「跟当前库」」（区别于 per-key 版本）');
ok(/reset\.title = '四类（日记 \/ 摘抄笔记 \/ 会议周报 \/ 待办事项）全部解除固定绑定'/.test(LIST_REGION),
  '10b 面板底部 title 写明四类明细');
// ①-a 二段式确认（因 openModal 不可嵌套，不能走 askConfirm）
ok(/reset\.dataset\.armed !== '1'/.test(LIST_REGION) && /影响 4 项/.test(LIST_REGION),
  '10c ★ 面板底部为**同钮二段式确认**（首击文案含「影响 4 项」，再击才执行）');
ok(LIST_REGION.indexOf('askConfirm(') < 0 && LIST_REGION.indexOf('openModal(') < 0,
  '10d ★ 面板底部**不调** askConfirm / openModal（共享弹层不可嵌套，此处必须就地确认）');
// ①-b 更改路径视图底部：文案带类型名
ok(/resetOne\.textContent = '恢复「' \+ \(d\.label \|\| ''\) \+ '」为「跟当前库」'/.test(PICK_REGION),
  '10e ★ 更改路径视图底部文案 = 「恢复「<类型名>」为「跟当前库」」');
// 两处文案互不相同（scope 可辨）
ok(/恢复全部为「跟当前库」/.test(R) && /恢复「' \+ \(d\.label/.test(R),
  '10f 两处「恢复默认」文案互不相同（用户可预知影响几条）');
// ② .tp 末两段
ok(/function wbTailPath\(p, n\)/.test(R), '10g 新增 wbTailPath(p, n)（取路径末 n 段）');
ok(/it\.fallback \? \('跟当前库 · ' \+ typePathOf\(key\)\) : \(wbTailPath\(it\.path, 2\) \|\| it\.path \|\| ''\)/.test(R),
  '10h ★ 已绑定 → .tp 显示 wbTailPath(path, 2)（末两段）；未绑定保持「跟当前库 · …」');
ok(/tp\.title = \(it\.path \|\| ''\) \+ \(outRow \? '\\n⚠ 库外目录：不参与索引 \/ 搜索 \/ 同步' : ''\)/.test(R),
  '10i ★ 完整绝对路径进 tp.title，且库外风险提示同时保留在 title');
ok(!/direction:\s*rtl/.test(SEG), '10j 未用 RTL/direction hack（派单稿明确禁止）');
ok(/\.type-row \.tp \{[\s\S]{0,400}?max-width: 118px;/.test(S) && /font-size: 10px;/.test(sliceBetween(S, '.type-row .tp {', '}')),
  '10k .tp max-width 放宽到 118px，字号仍 10px（未动字号档）');
ok(/\.wb-btn\.danger/.test(SEG), '10l 二段式确认态 .wb-btn.danger 样式在 v2.16 段内');
// 有牙：把面板底部文案改回旧串 → 10a 翻红
hasTeeth('10a 面板底部文案作用域',
  (src) => /reset\.textContent = '恢复全部为「跟当前库」'/.test(sliceBetween(src, 'function renderWorkbenchBindList(host, showList, showPicker) {', '/** 「更改路径」视图')),
  R, R.replace("reset.textContent = '恢复全部为「跟当前库」';", "reset.textContent = '恢复默认（跟当前库）';"));
// 有牙：把 .tp 改回全路径 → 10h 翻红
hasTeeth('10h .tp 末两段显示',
  (src) => /wbTailPath\(it\.path, 2\)/.test(src),
  R, R.replace('wbTailPath(it.path, 2) || it.path', 'it.path'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M1-b #type-dock 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
