#!/usr/bin/env node
/**
 * v3.98.0 门禁：侧栏收起后「文档悬停气泡列表」区分文件 / 文件夹
 * 若云老师 2026-12-03 反馈：v3.85 把 file/folder 图标做在了 #list 卡片里，
 *   但真正要区分的是侧栏收起后 hover「文档」标签弹出的 #doc-peek 气泡列表——
 *   展开一堆条目时分不清哪个是文件、在哪个文件夹。
 * 修法：renderDocPeek() 每条 .doc-dot 从单行 textContent 改两行——
 *   首行 .peek-dot-top = file 图标 + 标题；次行 .peek-dot-sub = folder 图标 + it.dirRel（有才显示）。
 *   图标 stroke=currentColor 吃主题，零字面色值；on 态继承 --on-accent。
 * 反向保护：#list v3.85 的 item-icon / item-icon-folder 链路不许回退。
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
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label); }
}
function section(t) { console.log('\n== ' + t); }
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}

/* 提取 renderDocPeek 函数体（到下一个顶层函数为止） */
const START = R.indexOf('function renderDocPeek()');
const END = R.indexOf('\nfunction ', START + 10);
const PEEK = R.slice(START, END);
ok(START > 0 && END > START, 'A0 renderDocPeek 函数体提取', 'len=' + PEEK.length);

section('A 渲染层：气泡条目两行 + file/folder 图标');
const A_TOP = /const top = document\.createElement\('span'\);\s*\n\s*top\.className = 'peek-dot-top';/;
const A_FICON = /fIcon\.className = 'item-icon peek-file-icon';/;
const A_FSVG = /fIcon\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\('file', 13\) : '';/;
const A_TEXT = /top\.appendChild\(document\.createTextNode\(t \|\| '（无标题）'\)\);/;
const A_SUB = /const sub = document\.createElement\('span'\);\s*\n\s*sub\.className = 'peek-dot-sub';/;
const A_DIR = /const dirRelText = it\.dirRel \? String\(it\.dirRel\) : '';\s*\n\s*if \(dirRelText\) \{/;
const A_DICON = /dIcon\.className = 'item-icon item-icon-folder peek-folder-icon';/;
const A_DSVG = /dIcon\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\('folder', 12\) : '';/;
const A_APPEND = /dot\.appendChild\(top\);/;
const A_N_TEXT = /dot\.textContent = t \|\| '（无标题）';/;
ok(A_TOP.test(PEEK), 'A1 首行容器 .peek-dot-top 构建在场');
ok(A_FICON.test(PEEK) && A_FSVG.test(PEEK), 'A2 首行 file 图标（iconSvg file,13）在场');
ok(A_TEXT.test(PEEK) && A_APPEND.test(PEEK), 'A3 标题走 createTextNode + appendChild（不用 textContent 吞图标）');
ok(A_DIR.test(PEEK) && A_SUB.test(PEEK), 'A4 次行仅 dirRel 存在才构建 .peek-dot-sub');
ok(A_DICON.test(PEEK) && A_DSVG.test(PEEK), 'A5 次行 folder 图标（iconSvg folder,12）在场');
ok(!A_N_TEXT.test(PEEK), 'A6 旧单行 dot.textContent 赋值已退役（负向断言）');

section('B 样式：两行 ellipsis 下移 + 零字面色值');
const B_TOP = /\.peek-dot-top,\s*\n\.peek-dot-sub \{\s*\n\s*display: block;\s*\n\s*white-space: nowrap;\s*\n\s*overflow: hidden;\s*\n\s*text-overflow: ellipsis;/;
const B_SUB = /\.peek-dot-sub \{\s*\n\s*margin-top: 1px;\s*\n\s*font-size: 11px;\s*\n\s*color: var\(--text-dim\);/;
const B_ICON = /\.peek-dot-top \.peek-file-icon,\s*\n\.peek-dot-sub \.peek-folder-icon \{\s*\n\s*width: 13px;\s*\n\s*height: 13px;\s*\n\s*margin-right: 5px;/;
const B_ON = /\.doc-dot\.on \.peek-dot-sub \{ color: var\(--on-accent\); \}/;
ok(B_TOP.test(C), 'B1 ellipsis 从按钮下移到两个子 span（防两行压成一行）');
ok(B_SUB.test(C), 'B2 次行路径走 --text-dim token（次级色）');
ok(B_ICON.test(C), 'B3 两图标定尺 13px + margin-right 5px');
ok(B_ON.test(C), 'B4 on 态次行继承 --on-accent（高亮一致）');
ok(!/\.peek-dot-(top|sub)[^{]*\{[^}]*#[0-9a-fA-F]{3,6}\b/.test(C), 'B5 新增样式零字面色值（全 var 令牌）');

section('C 图标名取值域 + 反向保护（#list v3.85 链路未回退）');
ok(/'file':/.test(I) && /'folder':/.test(I), 'C1 icons.js 图标名 file / folder 真实存在');
ok(/tIcon\.className = 'item-icon';/.test(R) && /fIcon\.className = 'item-icon item-icon-folder';/.test(R),
  'C2 #list v3.85 的 item-icon / item-icon-folder 链路未回退');

section('D 牙自证（变异 → 谓词必须 false → 还原）');
hasTeeth('D1 file 图标名', (s) => /iconSvg\('file', 13\)/.test(s),
  PEEK, PEEK.replace("iconSvg('file', 13)", "iconSvg('fileX', 13)"));
hasTeeth('D2 folder 图标名', (s) => /iconSvg\('folder', 12\)/.test(s),
  PEEK, PEEK.replace("iconSvg('folder', 12)", "iconSvg('folderX', 12)"));
hasTeeth('D3 dirRel 条件守卫', (s) => /const dirRelText = it\.dirRel \? String\(it\.dirRel\) : '';\s*\n\s*if \(dirRelText\) \{/.test(s),
  PEEK, PEEK.replace('if (dirRelText) {', 'if (false) {'));
hasTeeth('D4 单行 textContent 负向', (s) => !/dot\.textContent = t \|\| '（无标题）';/.test(s),
  PEEK, PEEK.replace('dot.addEventListener', "dot.textContent = t || '（无标题）';\n      dot.addEventListener"));
hasTeeth('D5 次行 ellipsis', (s) => /\.peek-dot-top,\s*\n\.peek-dot-sub \{\s*\n\s*display: block;\s*\n\s*white-space: nowrap;/.test(s),
  C, C.replace('white-space: nowrap;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n.peek-dot-sub {', 'white-space: normal;\n  overflow: hidden;\n  text-overflow: ellipsis;\n}\n.peek-dot-sub {'));
hasTeeth('D6 次行 token 色', (s) => /\.peek-dot-sub \{\s*\n\s*margin-top: 1px;\s*\n\s*font-size: 11px;\s*\n\s*color: var\(--text-dim\);/.test(s),
  C, C.replace('color: var(--text-dim);\n}\n.peek-dot-top .peek-file-icon', 'color: #888;\n}\n.peek-dot-top .peek-file-icon'));
hasTeeth('D7 on 态次行继承', (s) => /\.doc-dot\.on \.peek-dot-sub \{ color: var\(--on-accent\); \}/.test(s),
  C, C.replace('.doc-dot.on .peek-dot-sub { color: var(--on-accent); }', '.doc-dot.on .peek-dot-sub { color: var(--text); }'));

console.log('\n============================================');
console.log('v3.98.0 气泡文件/文件夹图标门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：\n' + fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
