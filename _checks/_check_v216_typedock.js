/* ============================================================================
 * _check_v216_typedock.js —— v2.16 M1-b「固定工作台入口区（#type-dock 升级）」专项门禁
 *
 * ★ v2.19 B1（四类内容视图与文档标签解绑）：#type-dock **整族退役**（T3「类型速记」标签一并退役），
 *   本门禁**断言随实现搬家、一条不删**，锚点改到 B1 承接者：
 *     · 1b renderTypeDock → **renderTypeOps**；1d row.className `'type-row' ± active` → **`'type-ops-row'`**；
 *     · 2c 「点 dock 行 = enterTypeView」→ 反向钉（入口升为 rail 直选标签，操作条不再有「点行进视图」）；
 *     · 4 index.html 空容器串 `#type-dock` → **`#type-ops`**（含 hidden 初值）；
 *     · 6 样式段哨兵 `v2.16 M1-b` → **`v2.19 B1：类型操作条`**（6c 锚 `.type-ops-row .ti-ico`）；
 *     · 8c 空守卫 `typeDockEl` → **`typeOpsEl`**；
 *     · 9b/9c/9d 「⚲ 固定工作台 · 绑定路径 + 绑定钮」行 → **#btn-type-bind 常驻 #side-tools**（能力 5 迁移）；
 *     · 9k/10k 选择器 `.type-dock-head` / `.type-row` → **`.type-ops-row` / `.type-bind`**。
 *
 * 覆盖（派单稿 §4.1 八项必覆盖）：
 *   1 renderTypeOps 单条操作条 + TYPE_DEFS 顺序 + row.className 字符串形态（★ 回归防线）
 *   2 editTypePath / enterTypeView 函数名仍在
 *   3 行内 5 个 class 仍在：.ti / .tn / .tc / .tp / .tadd
 *   4 index.html 的 #type-ops 仍是精确空容器串
 *   5 TYPE_DEFS[].icon 四键仍在（防「顺手删掉 emoji 字段」）
 *   6 新增样式段零字面色值（剥注释后扫十六进制 / rgb() / hsl() 字面量）
 *   7 _check_v213_toolui.js 的 A11/A12 口径复检：renderer.js 代码行零 ipcRenderer / 零 require(
 *   8 ★ 有牙：把 renderTypeOps 的 row.className 形态变异 → 第 1 条须翻红
 *
 * 纪律（沿用既有 _check_v214 / _check_v215 / _check_v216_workbench 系列）：纯 Node 可跑、
 *   不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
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
  // ★ v2.19 B1 加固：变异 no-op 显式诊断（照 v216_rail 口径）——共锚 / 锚未命中 / 格式漂移时
  //   不让「pred 结果相同」伪装成「行为错」，直接报「牙失效」。
  if (String(pristine) === String(mutated)) {
    fail++; fails.push('牙失效（变异 no-op·锚未命中/共锚/格式漂移）：' + name);
    console.log('  \u2717 牙失效（变异 no-op：锚未命中 / 共锚 / 格式漂移）：' + name);
    return;
  }
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// 全局替换（String.replace 只替首处 → 新增同款字符串会让旧牙静默失效）；缩进无关（只锚字符串本身）
const repAll = (src, find, repl) => src.split(find).join(repl);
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
section('1. ★ 回归防线：renderTypeOps 单条操作条 + TYPE_DEFS 顺序 + row.className 字符串形态');
// ============================================================================
const DEFS = sliceBetween(R, 'const TYPE_DEFS = [', '];');
ok((DEFS.match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
  '1a TYPE_DEFS 恰四条（diary/note/meeting/todo）',
  'n=' + (DEFS.match(/key: '(diary|note|meeting|todo)'/g) || []).length);
ok(/function renderTypeOps\(\)/.test(R), '1b ★ v2.19 B1：renderTypeOps() 函数名在场（原 renderTypeDock 换名 + 改单条）');
const iD = DEFS.indexOf("key: 'diary'"), iN = DEFS.indexOf("key: 'note'");
const iM = DEFS.indexOf("key: 'meeting'"), iT = DEFS.indexOf("key: 'todo'");
ok(iD >= 0 && iD < iN && iN < iM && iM < iT,
  '1c 四行顺序 = 日记 / 摘抄笔记 / 会议周报 / 待办事项（TYPE_DEFS 真源，B1 未改序）',
  'diary=' + iD + ' note=' + iN + ' meeting=' + iM + ' todo=' + iT);
const CLS_RE = /row\.className = 'type-ops-row'/;
ok(CLS_RE.test(R), "1d ★ row.className 字符串形态 = 'type-ops-row'（B1 单条操作条；动一处就红）");
// 有牙：变异 row.className 形态 → 1d 必须翻红
hasTeeth('1d row.className 形态',
  (src) => CLS_RE.test(src),
  R, repAll(R, "row.className = 'type-ops-row'", "row.className = 'type-ops-rowX'"));
// 有牙：删一行 TYPE_DEFS → 1a 必须翻红
hasTeeth('1a 四条 TYPE_DEFS',
  (src) => (sliceBetween(src, 'const TYPE_DEFS = [', '];').match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
  R, repAll(R, "{ key: 'todo',    label: '待办事项', icon: '☑', tpl: 'todo',    defPath: '待办', match: ['待办事项'] },", ''));

// ============================================================================
section('2. editTypePath / enterTypeView 函数名仍在');
// ============================================================================
ok(/function editTypePath\(key\)/.test(R), '2a editTypePath(key) 函数名仍在（实现由 askText 改为打开「更改路径」面板）');
ok(/function enterTypeView\(key\)/.test(R), '2b enterTypeView(key) 唯一进入入口仍在（由 applySideTab 四类分支收口调用）');
// ★ v2.19 B1：原「点 dock 行 = enterTypeView」→ 反向钉（入口升为 rail 直选标签，操作条不再有「点行进视图」）。
ok(!/addEventListener\('click', \(\) => enterTypeView\(/.test(R),
  '2c ★ v2.19 B1：操作条不再「点行进视图」（入口升为 rail 直选标签；enterTypeView 仍唯一入口，见 2b）');
hasTeeth('2c 操作条无「点行进视图」（注入须翻红）',
  (src) => !/addEventListener\('click', \(\) => enterTypeView\(/.test(src),
  R, repAll(R, "add.className = 'tadd';", "add.addEventListener('click', () => enterTypeView(key));\n  add.className = 'tadd';"));

// ============================================================================
section('3. 行内 5 个 class 仍在：.ti / .tn / .tc / .tp / .tadd');
// ============================================================================
const CLS = [['ti', 'ic'], ['tn', 'nm'], ['tc', 'ct'], ['tp', 'tp'], ['tadd', 'add']];
CLS.forEach(([cls]) => {
  ok(new RegExp("className = '" + cls + "'").test(R), '3 ' + cls + ' 在 renderTypeDock 内齐备（v27:227 钉住）');
});
ok(/document\.createElement\('button'\)[\s\S]{0,80}?add\.className = 'tadd'/.test(R), '3b ＋钮仍是 <button>（语义标签，非 div @click）');

// ============================================================================
section('4. index.html 的 #type-ops 仍是精确空容器串');
// ============================================================================
ok(/<div id="type-ops" class="type-ops hidden"><\/div>/.test(H),
  '4 ★ v2.19 B1：index.html #type-ops 精确空容器串原样（内容只能 JS 生成 renderTypeOps，不得写进 HTML）');
hasTeeth('4 空容器串',
  (src) => /<div id="type-ops" class="type-ops hidden"><\/div>/.test(src),
  H, repAll(H, '<div id="type-ops" class="type-ops hidden"></div>', '<div id="type-ops" class="type-ops hidden"><b>x</b></div>'));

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
const START = '/* ---------- v2.19 B1：类型操作条（#type-ops）----------';
const END = '/* ===== /v2.16 M1-b';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 200, '6a 找到 v2.19 B1 类型操作条样式段（起止哨兵齐备）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, ''); // 剥注释
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), '6b ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
ok(/\.type-ops-row \.ti-ico \{ width: 18px; height: 18px;/.test(SEG_NC),
  '6c ★ 图标尺寸按派单稿 .type-ops-row .ti-ico { width:18px; height:18px }（原 .type-row 换锚）');
// v2.16 M6 R4：侧栏内容折叠钮删除 → 折叠态选择器已随之删除 → 反向钉（防死选择器回流）。
ok(!/body\.side-tools-folded/.test(SEG_NC),
  '6d ★ M6 R4：body.side-tools-folded 折叠态选择器已从本段全删（反向钉）');
hasTeeth('6b 零字面色值',
  (src) => {
    const nc = sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '');
    return !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(nc);
  },
  S, repAll(S, '.type-ops-row {', '.type-ops-row { color: #123456;'));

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
ok(/if \(!typeOpsEl \|\| !workbenchState\) return;/.test(R),
  '8c ★ v2.19 B1：paintWorkbenchInPlace 空守卫改锚 typeOpsEl（未取到数据 / 容器缺失均不抛）');
ok(/try \{ res = await window\.api\.workbenchGet\(\); \} catch \(_\) \{ return; \}/.test(R),
  '8d workbenchGet 失败静默降级（不抛，不 toast）');

// ============================================================================
section('9. M1-b2：绑定面板 + 更改路径选择器（单弹层视图切换）');
// ============================================================================
const PANEL_NAMES = ['openWorkbenchBindPanel', 'renderWorkbenchBindList', 'renderWorkbenchPathPicker', 'applyWorkbenchBind', 'resetAllWorkbench', 'workbenchPathText', 'workbenchErrText'];
PANEL_NAMES.forEach((nm) => {
  ok(new RegExp('function ' + nm + '\\(').test(R), '9 ' + nm + '() 已实现');
});
// ★ v3.7：⚲ 工作台绑定钮已从 #side-tools 移除（主理人拍板去掉）；能力 5 入口改由类型操作条「更改路径」承接（editTypePath→openWorkbenchBindPanel(key)），功能零丢失。
ok(!/btn-type-bind/.test(H) && !/btnTypeBindEl/.test(R) && !/V219_B1B_BIND_BEGIN/.test(R),
  "9b ★ v3.7：⚲ 工作台绑定钮已从 #side-tools 移除（零残留；原 .type-dock-head / #btn-type-bind 全退役）");
ok(!/⚲ 工作台绑定/.test(H), '9c ★ v3.7：绑定钮文案已从 index.html 移除（零残留）');
ok(!/title="固定工作台 · 管理四类绑定路径"/.test(H), '9d ★ v3.7：绑定钮 title 已从 index.html 移除（零残留）');
// 有牙：把绑定钮复植到 index.html 末尾 → 9b 须翻红（防「删了断言却没删 DOM」的空绿；末尾追加避开共享锚）
hasTeeth('9b ⚲绑定钮已移除（复植须翻红）',
  (src) => !/btn-type-bind/.test(src),
  H, H + '\n          <button id="btn-type-bind" class="type-bind" type="button">⚲ 工作台绑定</button>');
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
// 面板 CSS 齐备（.type-ops-row / .wb-row / .wb-tree / .wb-btn 均在 B1 样式段内；v3.7 移除死样式 .type-bind）
['.type-ops-row', '.wb-row', '.wb-tree', '.wb-btn', '.wb-foot'].forEach((sel) => {
  ok(SEG.indexOf(sel) >= 0, '9k 面板样式 ' + sel + ' 在 v2.19 B1 样式段内');
});
// 有牙：把 editTypePath 改回 askText → 9e 翻红
hasTeeth('9e editTypePath 走面板',
  (src) => {
    const b = sliceBetween(src, 'async function editTypePath(key) {', '\n}');
    return b.indexOf('openWorkbenchBindPanel(key)') >= 0 && b.indexOf('askText(') < 0;
  },
  R, repAll(R, 'await openWorkbenchBindPanel(key);', "const x = await askText('t', '', ''); setTypePath(key, x);"));
// 有牙：在面板区再插一次 openModal（嵌套）→ 9g 翻红
hasTeeth('9g 面板区单次 openModal',
  (src) => (sliceBetween(src, 'async function openWorkbenchBindPanel(focusKey) {', 'async function applyWorkbenchBind(').match(/openModal\(/g) || []).length === 1,
  R, repAll(R, 'renderWorkbenchPathPicker(host, key, showList);\n  }', 'renderWorkbenchPathPicker(host, key, showList); openModal({ title: "x" });\n  }'));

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
ok(/\.type-ops-row \.tp \{[\s\S]{0,400}?max-width: 118px;/.test(S) && /font-size: 10px;/.test(sliceBetween(S, '.type-ops-row .tp {', '}')),
  '10k .tp max-width 放宽到 118px，字号仍 10px（未动字号档；选择器随 B1 换锚 .type-ops-row）');
ok(/\.wb-btn\.danger/.test(SEG), '10l 二段式确认态 .wb-btn.danger 样式在 B1 样式段内');
// 有牙：把面板底部文案改回旧串 → 10a 翻红
hasTeeth('10a 面板底部文案作用域',
  (src) => /reset\.textContent = '恢复全部为「跟当前库」'/.test(sliceBetween(src, 'function renderWorkbenchBindList(host, showList, showPicker) {', '/** 「更改路径」视图')),
  R, repAll(R, "reset.textContent = '恢复全部为「跟当前库」';", "reset.textContent = '恢复默认（跟当前库）';"));
// 有牙：把 .tp 改回全路径 → 10h 翻红
hasTeeth('10h .tp 末两段显示',
  (src) => /wbTailPath\(it\.path, 2\)/.test(src),
  R, repAll(R, 'wbTailPath(it.path, 2) || it.path', 'it.path'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M1-b → v2.19 B1 #type-ops 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
