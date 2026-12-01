/* ============================================================================
 * _check_v382_singlefile.js —— v3.8.2 单文件作用域门禁
 *
 * 需求（若云老师原话）：VS Code 能打开单独文件，Glean 此前强制「加文件夹」不行；
 *   「如果是单独文件，那作用域就是它自己」。
 *
 * 实现口径（见 renderer.js openExternalPath / commands.rs library_add·tree_list）：
 *   库外单文件 → addLibrary({ singleFile }) 只登记这一篇为「单文件库」（path=父目录、single+singleFile 标记），
 *   tree_list 只枚举它自己（文档库/文档列表只显示这一篇），作用域 = 该文件自身；不弹确认、不登记整文件夹、不动用户目录。
 *
 * 覆盖：
 *   A 前端：openExternalPath 库外分支走 singleFile；libOfAbs 单文件精确匹配
 *   B Rust：library_add 单文件分支 + tree_list 单文件模式 + library_list 透传标记
 *   C Electron 同口径兜底（library:add / tree:list / library:list）
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
function hasTeeth(label, pred, src, mutated) {
  const a = pred(src), b = pred(mutated);
  ok(a && !b, '有牙自证：' + label + '（pristine ' + (a ? 'PASS' : 'FAIL') + ' / mutated ' + (b ? 'PASS' : 'FAIL') + '）');
}

const R = readSrc('renderer.js');
const R_C = codeOnly(R);
const RUST = readSrc('tauri-poc/src-tauri/src/commands.rs');
const RUST_C = codeOnly(RUST);
const MAIN = readSrc('main.js');
const MAIN_C = codeOnly(MAIN);

/* ======================= A. 前端 ======================= */
section('A. 前端：库外单文件 → 单文件作用域');
{
  const fn = (R.match(/async function openExternalPath\(abs\)[\s\S]*?\n\}/) || [''])[0];
  const fnC = codeOnly(fn);
  ok(/await window\.api\.addLibrary\(\{ singleFile: p \}\)/.test(fnC),
    'A1 ★ 库外分支走 addLibrary({ singleFile })（不再 addLibrary({ path: dirAbs }) 强制加文件夹）');
  hasTeeth('库外分支单文件调用（改成加文件夹即红）',
    (s) => /addLibrary\(\{ singleFile: p \}\)/.test(s), fnC, repAll(fnC, 'addLibrary({ singleFile: p })', 'addLibrary({ path: dirAbs })'));

  // A2 不再弹「把文件夹添加为文档库」确认框（该确认框是旧强制加文件夹的根）
  ok(!/把「'.*'」添加为文档库/.test(fnC) && !/添加并打开/.test(fnC),
    'A2 ★ 库外分支不再弹「添加为文档库」确认框（无强制加文件夹）');

  // A3 libOfAbs 单文件精确匹配
  const lo = (R.match(/function libOfAbs\(abs\)[\s\S]*?\n\}/) || [''])[0];
  ok(/l\.single === true && l\.singleFile/.test(lo) && /return \{ lib: l, rel: l\.singleFile \};/.test(lo),
    'A3 ★ libOfAbs 单文件库按精确文件匹配（不走前缀匹配，避免同目录其它文件错挂）');
  hasTeeth('libOfAbs 单文件精确匹配（删掉即红）',
    (s) => /l\.single === true && l\.singleFile/.test(s) && /return \{ lib: l, rel: l\.singleFile \};/.test(s), lo,
    repAll(repAll(lo, 'l.single === true && l.singleFile', 'false'), 'return { lib: l, rel: l.singleFile };', 'return null;'));
}

/* ======================= B. Rust（Tauri 真机后端） ======================= */
section('B. Rust：library_add 单文件分支 + tree_list 单文件模式');
{
  ok(/o\.get\("singleFile"\)/.test(RUST_C) && /"single": true,/.test(RUST_C) && /"singleFile": base,/.test(RUST_C),
    'B1 ★ library_add 有 singleFile 分支（登记单文件库：path=父目录 + single/singleFile 标记）');
  hasTeeth('library_add 单文件分支（删 single 标记即红）',
    (s) => /"single": true,/.test(s) && /"singleFile": base,/.test(s), RUST_C,
    repAll(repAll(RUST_C, '"single": true,', '"single": false,'), '"singleFile": base,', '"singleFile": "",'));

  // B2 tree_list 单文件模式：作用域 = 自身（核心契约）
  const tl = (RUST.match(/pub fn tree_list[\s\S]*?\n\}/) || [''])[0];
  ok(/单文件库：tree_list 只枚举该文件自身/.test(tl) && /get\("single"\)\.and_then\(\|v\| v\.as_bool\(\)\)/.test(tl) && /"tree": \[node\.clone\(\)\]/.test(tl),
    'B2 ★★ tree_list 单文件库只返回这一篇（文档库/文档列表只显示它自己 = 作用域=自身）');
  hasTeeth('tree_list 单文件模式（删单文件分支即红）',
    (s) => /单文件库：tree_list 只枚举该文件自身/.test(s), tl, repAll(tl, '单文件库：tree_list 只枚举该文件自身', '单文件库：tree_list 枚举整个目录'));

  // B3 library_list 透传 single / singleFile（前端 libOfAbs 与场景投影依赖）
  const ll = (RUST.match(/pub fn library_list[\s\S]*?\n\}/) || [''])[0];
  ok(/"single": l\.get\("single"\),/.test(ll) && /"singleFile": l\.get\("singleFile"\),/.test(ll),
    'B3 library_list 透传 single / singleFile 标记');
  hasTeeth('library_list 透传标记（删即红）',
    (s) => /"single": l\.get\("single"\),/.test(s) && /"singleFile": l\.get\("singleFile"\),/.test(s), ll,
    repAll(repAll(ll, '"single": l.get("single"),', ''), '"singleFile": l.get("singleFile"),', ''));
}

/* ======================= C. Electron 同口径兜底 ======================= */
section('C. Electron：library:add / tree:list / library:list 同口径');
{
  ok(/typeof opts\.singleFile === 'string'/.test(MAIN_C) && /single: true/.test(MAIN_C),
    'C1 Electron library:add 有 singleFile 分支（与 Tauri 同口径，不强制加文件夹）');
  const ti = MAIN_C.indexOf("ipcMain.handle('tree:list'");
  const nx = MAIN_C.indexOf("ipcMain.handle('", ti + 20);
  const tl = MAIN_C.slice(ti, nx > ti ? nx : MAIN_C.length);
  ok(/lib\.single === true && lib\.singleFile/.test(tl) && /kind: 'file', name: lib\.singleFile/.test(tl),
    'C2 Electron tree:list 单文件模式（只返回这一篇）');
  hasTeeth('Electron tree:list 单文件模式（删即红）',
    (s) => /lib\.single === true && lib\.singleFile/.test(s) && /kind: 'file', name: lib\.singleFile/.test(s), tl,
    repAll(repAll(tl, 'if (lib.single === true && lib.singleFile) {', 'if (false) {'), 'kind: \'file\', name: lib.singleFile', 'kind: \'dir\', name: lib.singleFile'));
  const ll = (MAIN.match(/ipcMain\.handle\('library:list'[\s\S]*?\}\)\),/) || [''])[0];
  ok(/single: l\.single === true,/.test(ll) && /singleFile: l\.singleFile \|\| ''/.test(ll),
    'C3 Electron library:list 透传 single / singleFile');
}

console.log('\n============================================');
console.log('v3.8.2 单文件作用域门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：\n - ' + fails.join('\n - ')); process.exit(1); }
console.log('ALL GREEN');
