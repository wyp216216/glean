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
ok(/body\.side-tools-folded #type-dock \{/.test(SEG_NC),
  '6d ★ 折叠态选择器 body.side-tools-folded #type-dock 存在（v28:91 逐字钉住 —— 删掉即红）');
hasTeeth('6b 零字面色值',
  (src) => {
    const nc = sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '');
    return !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(nc);
  },
  S, S.replace('body.side-tools-folded #type-dock {', 'body.side-tools-folded #type-dock { background: #123456;'));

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
console.log('\n============================================');
console.log('  v2.16 M1-b #type-dock 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
