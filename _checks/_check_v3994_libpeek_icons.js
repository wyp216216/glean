#!/usr/bin/env node
/**
 * v3.99.4 门禁：库切换气泡（#rail-lib-peek）区分「文件夹库 / 单文件库」
 * 若云老师 2026-12-05 反馈：侧栏收起后 hover「文档/库」弹出的气泡里，
 *   库列表全是纯文字（b.textContent = lib.name），分不清哪个是文件夹、哪个是文件。
 *   ★ 上一轮 v3.98.0 改的是 #doc-peek（文档气泡），本轮补的是 #rail-lib-peek（库气泡），
 *     两个浮层不同族——别再改错。
 * 修法：renderLibPeek() 每条库条目按 lib.single 分支前置图标——
 *   single===true → file 图标（单文件库，口径同 main.js:1840 / library:list 的 single 字段）；
 *   否则        → folder 图标（文件夹库）。
 *   exists=false 仍保留「（路径不存在）」文字（路径状态与类型状态是两个独立维度）。
 *   图标 stroke=currentColor 吃 18 套主题，零字面色值。
 * 反向保护：#rail-lib-peek 的「＋ 添加库」尾部链路（v3.12.14 B 组）不许回退。
 * 牙：每条谓词做变异自证（pristine=true / mutated=false）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const R = read('renderer.js');
const C = read('styles.css');
const I = read('icons.js');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n== ' + t); }
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}

/* 提取 renderLibPeek 函数体（到下一个顶层函数为止） */
const START = R.indexOf('function renderLibPeek()');
const END = R.indexOf('\nfunction ', START + 10);
const PEEK = R.slice(START, END);
ok(START > 0 && END > START, 'A0 renderLibPeek 函数体提取', 'len=' + PEEK.length);

section('A 渲染层：库条目按 single 分支前置 file/folder 图标');
const A_ICON = /const libIcon = document\.createElement\('span'\);/;
const A_CLASS = /libIcon\.className = 'item-icon' \+ \(lib\.single === true \? '' : ' item-icon-folder'\);/;
const A_ARIA = /libIcon\.setAttribute\('aria-hidden', 'true'\);/;
const A_SVG = /libIcon\.innerHTML = \(typeof iconSvg === 'function'\)\s*\n\s*\? iconSvg\(lib\.single === true \? 'file' : 'folder', 13\) : '';/;
const A_APPEND_ICON = /b\.appendChild\(libIcon\);/;
const A_APPEND_TEXT = /b\.appendChild\(document\.createTextNode\(lib\.exists \? lib\.name : lib\.name \+ '（路径不存在）'\)\);/;
const A_NOTEXTCONTENT = !/\bb\.textContent\s*=/.test(PEEK);

ok(A_ICON.test(PEEK), 'A1 条目创建 libIcon 图标 span');
ok(A_CLASS.test(PEEK), 'A2 图标类名按 lib.single 分支：单文件库 .item-icon / 文件夹库 + .item-icon-folder');
ok(A_ARIA.test(PEEK), 'A3 图标 aria-hidden（纯视觉装饰，不进无障碍树）');
ok(A_SVG.test(PEEK), 'A4 图标名按 single 分支：file / folder，size 13');
ok(A_APPEND_ICON.test(PEEK), 'A5 图标挂到库条目按钮');
ok(A_APPEND_TEXT.test(PEEK), 'A6 标题走 createTextNode，保留「(路径不存在)」文字');
ok(A_NOTEXTCONTENT, 'A7 旧 b.textContent 单行写法已退役（不再纯文字）');

section('B 反向保护：库族既有链路不许回退');
const B_ADDBTN = /libAddBtn\.textContent = '＋ 添加库';/;
const B_ADDBTNCLICK = /btnAddLib\.click\(\); \/\/ 单一真源：完整复用顶栏添加库链路/;
const B_LIBPEEKITEM = /b\.className = 'lib-peek-item' \+ \(lib\.id === activeLibId \? ' on' : ''\);/;
const B_SWITCHLIB = /await switchLibrary\(lib\.id, \{ jumpDoc: true \}\);/;
ok(B_ADDBTN.test(PEEK), 'B1 「＋ 添加库」尾部按钮仍在');
ok(B_ADDBTNCLICK.test(PEEK), 'B2 添加库转发 #btn-add-lib 单一真源未回退');
ok(B_LIBPEEKITEM.test(PEEK), 'B3 lib-peek-item 类名 + on 高亮态未回退');
ok(B_SWITCHLIB.test(PEEK), 'B4 点击切库 switchLibrary 链路未回退');

section('C 零字面色值 + 图标真源');
const C_NEWSEG = PEEK.slice(PEEK.indexOf('const libIcon'), PEEK.indexOf('b.title'));
ok(!/#[0-9a-fA-F]{3,8}\b/.test(C_NEWSEG), 'C1 新增段零十六进制字面色值');
ok(!/\brgba?\(|\bhsla?\(/.test(C_NEWSEG), 'C2 新增段零内联颜色函数');
ok(/stroke="currentColor"/.test(I), 'C3 iconSvg 用 currentColor 吃主题');
const ICONS = require(path.join(ROOT, 'icons.js'));
ok(!!ICONS.ICON_PATHS.file && !!ICONS.ICON_PATHS.folder, 'C4 file/folder 图标名在 ICON_PATHS 真源中存在');

section('D 牙：变异自证（每条谓词咬的是真代码）');
hasTeeth('D1 分支判定被抹平（single 恒 false → 全 folder）',
  (s) => A_CLASS.test(s), PEEK,
  PEEK.replace("libIcon.className = 'item-icon' + (lib.single === true ? '' : ' item-icon-folder');",
               "libIcon.className = 'item-icon item-icon-folder';"));
hasTeeth('D2 图标名被固定成 folder（单文件库不再显示 file）',
  (s) => A_SVG.test(s), PEEK,
  PEEK.replace("iconSvg(lib.single === true ? 'file' : 'folder', 13)",
               "iconSvg('folder', 13)"));
hasTeeth('D3 图标不再挂到条目（图标消失）',
  (s) => /^\s*b\.appendChild\(libIcon\);/m.test(s), PEEK,
  PEEK.replace(/^\s*b\.appendChild\(libIcon\);\s*$/m, ''));
hasTeeth('D4 路径不存在文字被抹掉（状态维度丢失）',
  (s) => A_APPEND_TEXT.test(s), PEEK,
  PEEK.replace("lib.exists ? lib.name : lib.name + '（路径不存在）'", 'lib.name'));
hasTeeth('D5 回潮成旧纯文字写法（图标全废）',
  (s) => !/\bb\.textContent\s*=/.test(s) && A_ICON.test(s), PEEK,
  PEEK.replace("    b.appendChild(document.createTextNode(lib.exists ? lib.name : lib.name + '（路径不存在）'));",
               "    b.textContent = lib.exists ? lib.name : lib.name + '（路径不存在）';"));
hasTeeth('D6 添加库链路被删（反向保护真咬）',
  (s) => B_ADDBTNCLICK.test(s), PEEK,
  PEEK.replace('btnAddLib.click(); // 单一真源：完整复用顶栏添加库链路',
               '/* btnAddLib.click(); */'));

section('E 门禁自身纪律');
ok(fs.readFileSync(__filename, 'utf8').indexOf('hasTeeth(') >= 0, 'E1 门禁自带变异自证');

console.log('\n通过 ' + pass + ' / 失败 ' + fail);
if (fails.length) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
