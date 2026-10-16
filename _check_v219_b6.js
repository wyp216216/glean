/* ============================================================================
 * _check_v219_b6.js —— v2.19 B-批2 · B6「右击文档『打开所在文件夹』」专项门禁
 *
 * 覆盖（逐条对应 B6 改动清单）：
 *   A  workbench/index.js 第 8 条自持通道 workbench:reveal（main.js 计数仍 = 33）
 *   B  preload.js 暴露 workbenchReveal → 'workbench:reveal'
 *   C  renderer.js 文档右键分支含「打开所在文件夹」项（走 revealInFolder）
 *   D  #doc-peek 文档圆标条目补 contextmenu 接线（照 #list .item 范式）
 *   E  「N 通道」注释计数同步为 8（本仓纪律：注释计数与实际不符 = 谎报）
 *   F  模块内不 require('electron')（依赖一律 ctx 注入；shell 由 workbenchCtx 注入）
 *   Z  有牙自证（原样 PASS / 变异 FAIL，repAll 全局替换）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_b6.js）。
 *   切片一律用 X_BEGIN / X_END 块注释标记区（标记独立整行、说明移下一行）。
 *   反向下钉锚具名常量 / 带引号字面量 / 唯一形态正则，禁裸词。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// ★ 变异全局替换（String.replace 只替首处，新增同款字符串会让旧牙静默失效）
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
// 扫描类断言先剥注释（A9 的注释里会提到 'electron' 字样，切原始源码会误判）
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
// 取 X_BEGIN..X_END 标记区原文（独立整行标记）
function sliceMark(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i);
  if (j < 0) return '';
  return src.slice(i, j + end.length);
}

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const WB = readSrc('workbench/index.js');
const R = readSrc('renderer.js');

const B_REVEAL = '/* V219_B6_REVEAL_BEGIN */';
const E_REVEAL = '/* V219_B6_REVEAL_END */';
const B_DOCCTX = '/* V219_B6_DOCCTX_REVEAL_BEGIN */';
const E_DOCCTX = '/* V219_B6_DOCCTX_REVEAL_END */';
const B_PEEK = '/* V219_B6_DOCPEEK_CTX_BEGIN */';
const E_PEEK = '/* V219_B6_DOCPEEK_CTX_END */';

console.log('===== v2.19 B批2 门禁：B6 右击文档「打开所在文件夹」=====');

/* ==========================================================================
 * A. workbench:reveal —— 第 8 条自持通道；main.js 计数仍 = 33
 * ========================================================================== */
section('A. workbench/index.js 第 8 条通道 workbench:reveal（main.js 计数仍 = 33）');
{
  const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(handleCount === 33, 'A1 ★ main.js `ipcMain.handle(` 计数仍 === 33', 'count=' + handleCount);
  const wbCount = (WB.match(/ipcMain\.handle\('workbench:/g) || []).length;
  ok(wbCount === 8, 'A2 ★ workbench/index.js 内 ipcMain.handle(\'workbench: 计数 === 8', 'count=' + wbCount);
  const reg = sliceMark(WB, B_REVEAL, E_REVEAL);
  ok(reg.length > 0, 'A3 workbench:reveal 标记区存在（V219_B6_REVEAL_BEGIN/END）');
  ok(/ipcMain\.handle\('workbench:reveal'/.test(reg), 'A4 ★ 标记区内注册 workbench:reveal');
  ok(/resolveBind\(\s*key\s*,\s*rel\s*\)/.test(reg), 'A5 ★ 工作台路径复用 resolveBind(key, rel)（不重写守卫）');
  ok(/showItemInFolder\(\s*abs\s*\)/.test(reg), 'A6 ★ 成功走 shell.showItemInFolder(abs)');
  ok(/okObj\(\s*\{\s*\}\s*\)/.test(reg), 'A7 成功返回 okObj({})');
  ok(/failObj\(/.test(reg), 'A8 失败走本模块 failObj(...) 范式');
  ok(!/require\('electron'\)/.test(codeOnly(WB)), 'A9 ★ 反向钉：workbench/index.js 内零 require(\'electron\')（依赖全 ctx 注入）');
  ok(/function workbenchCtx\(\)[\s\S]{0,420}?\bshell,/.test(MAIN), 'A10 ★ main.js workbenchCtx() 注入 shell（模块内不 require electron）');
  ok(MAIN.indexOf('workbench 模块已挂载（8 通道）') >= 0, 'A11 diag 文案同步为「8 通道」（与实际一致，不谎报）');
}

/* ==========================================================================
 * B. preload.js 暴露 workbenchReveal
 * ========================================================================== */
section('B. preload.js 暴露 workbenchReveal → workbench:reveal');
{
  ok(/workbenchReveal:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('workbench:reveal'/.test(PRE),
    'B1 ★ preload.js 含 workbenchReveal: (args) => ipcRenderer.invoke(\'workbench:reveal\', args)');
}

/* ==========================================================================
 * C. renderer.js 文档右键分支「打开所在文件夹」
 * ========================================================================== */
section('C. renderer.js 文档右键分支含「打开所在文件夹」项');
{
  const seg = sliceMark(R, B_DOCCTX, E_DOCCTX);
  ok(seg.length > 0, 'C1 文档右键项标记区存在（V219_B6_DOCCTX_REVEAL_BEGIN/END）');
  ok(seg.indexOf('打开所在文件夹') >= 0, 'C2 ★ 标记区含菜单文案「打开所在文件夹」');
  ok(/revealInFolder\(/.test(seg), 'C3 ★ 标记区走 revealInFolder(rel)');
  ok(/function\s+revealInFolder\s*\(/.test(R), 'C4 revealInFolder() 已定义（调 window.api.workbenchReveal）');
  ok(/workbenchReveal\(\s*\{\s*rel\b/.test(R), 'C5 revealInFolder 通过 { rel } 调 workbenchReveal（库内文档口径）');
  // 「打开所在文件夹」必须紧跟「打开」之后（位置契约）
  const openItem = "addCtxItem('打开', () => openFile(node.rel));";
  const i = R.indexOf(openItem);
  const j = R.indexOf(B_DOCCTX);
  ok(i >= 0 && j > i && j - i < 260, 'C6 ★ 位置：插在「打开」之后（同文档分支内、相邻）');
}

/* ==========================================================================
 * D. #doc-peek 条目 contextmenu 接线
 * ========================================================================== */
section('D. #doc-peek 圆标条目补 contextmenu（需求 §6.3 点名）');
{
  const seg = sliceMark(R, B_PEEK, E_PEEK);
  ok(seg.length > 0, 'D1 doc-peek 接线标记区存在（V219_B6_DOCPEEK_CTX_BEGIN/END）');
  ok(/addEventListener\('contextmenu'/.test(seg), 'D2 ★ 标记区含 dot.addEventListener(\'contextmenu\')');
  ok(/showCtxMenu\(/.test(seg), 'D3 ★ 标记区调 showCtxMenu(x, y, node)');
  ok(/kind:\s*'file'/.test(seg) && /rel:\s*it\.file/.test(seg),
    'D4 ★ 菜单入参照 #list .item 范式 { kind:\'file\', rel: it.file, … }');
}

/* ==========================================================================
 * E. 「N 通道」注释计数同步为 8
 * ========================================================================== */
section('E. 「N 通道」注释计数同步为 8（注释与实际不符 = 谎报）');
{
  ok(WB.indexOf('（8 条通道全在本模块内 register）') >= 0,
    'E1 ★ workbench/index.js:14 注释「（8 条通道全在本模块内 register）」');
  ok(/\/\/\s*8 条通道/.test(WB), 'E2 ★ workbench/index.js 通道表标题改为「8 条通道」');
  ok(PRE.indexOf('workbench/index.js，8 通道') >= 0, 'E3 ★ preload.js:111 注释「8 通道」');
  // 全仓注释位点零「7 通道」残留（preload/workbench/main 三文件）
  const stale = [MAIN, PRE, WB].filter((s) => /7 通道|7 条通道/.test(s));
  ok(stale.length === 0, 'E4 ★ 三文件零「7 通道 / 7 条通道」残留', 'files=' + stale.length);
}

/* ==========================================================================
 * Z. 有牙自证
 * ========================================================================== */
section('Z. 有牙自证（原样 PASS / 变异 FAIL）');
{
  // A1 牙：main.js 增一条 handle → 计数 33 判据翻红
  hasTeeth('A main.js handle 计数 === 33',
    (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 33,
    MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");
  // A2 牙：删掉 workbench:reveal 注册行 → 计数 7 → 翻红
  hasTeeth('A workbench 通道计数 === 8',
    (src) => (src.match(/ipcMain\.handle\('workbench:/g) || []).length === 8,
    WB, repAll(WB, "ipcMain.handle('workbench:reveal'", "ipcMain.handle('workbench2:reveal'"));
  // A6 牙：把 showItemInFolder 换成 openPath → 正向钉翻红
  hasTeeth('A 成功走 showItemInFolder',
    (src) => /showItemInFolder\(\s*abs\s*\)/.test(sliceMark(src, B_REVEAL, E_REVEAL)),
    WB, (src) => {
      const seg = sliceMark(src, B_REVEAL, E_REVEAL);
      return src.replace(seg, repAll(seg, 'showItemInFolder(abs)', 'openPath(abs)'));
    });
  // A9 牙：给模块加 require('electron') → 反向钉翻红（codeOnly 扫描）
  hasTeeth('A 模块内零 require(electron)',
    (src) => !/require\('electron'\)/.test(codeOnly(src)),
    WB, (src) => codeOnly(src) + "\nconst { shell } = require('electron');\n");
  // A10 牙：workbenchCtx 去掉 shell 注入 → 翻红（按函数体定位，跨行安全）
  const dropShellFromCtx = (src) => {
    const i = src.indexOf('function workbenchCtx()');
    if (i < 0) return src;
    const j = src.indexOf('}', i);
    return src.slice(0, i) + repAll(src.slice(i, j), 'shell,', 'shellX,') + src.slice(j);
  };
  hasTeeth('A workbenchCtx 注入 shell',
    (src) => /function workbenchCtx\(\)[\s\S]{0,420}?\bshell,/.test(src),
    MAIN, dropShellFromCtx(MAIN));
  // B1 牙：删掉 preload 暴露 → 翻红
  hasTeeth('B preload 暴露 workbenchReveal',
    (src) => /workbenchReveal:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('workbench:reveal'/.test(src),
    PRE, repAll(PRE, "workbenchReveal: (args) => ipcRenderer.invoke('workbench:reveal', args)", ''));
  // C2 牙：删掉「打开所在文件夹」文案 → 翻红
  hasTeeth('C 文档右键含「打开所在文件夹」',
    (src) => sliceMark(src, B_DOCCTX, E_DOCCTX).indexOf('打开所在文件夹') >= 0,
    R, (src) => {
      const seg = sliceMark(src, B_DOCCTX, E_DOCCTX);
      return src.replace(seg, repAll(seg, '打开所在文件夹', '在文件夹中显示'));
    });
  // D2 牙：删掉 doc-peek contextmenu 接线 → 翻红
  hasTeeth('D doc-peek 条目补 contextmenu',
    (src) => /addEventListener\('contextmenu'/.test(sliceMark(src, B_PEEK, E_PEEK)),
    R, (src) => {
      const seg = sliceMark(src, B_PEEK, E_PEEK);
      return src.replace(seg, repAll(seg, "addEventListener('contextmenu'", "addEventListener('contextmenuX'"));
    });
  // E1 牙：注释 8 改回 7 → 翻红
  hasTeeth('E 通道注释计数 = 8',
    (src) => src.indexOf('（8 条通道全在本模块内 register）') >= 0,
    WB, repAll(WB, '（8 条通道全在本模块内 register）', '（7 条通道全在本模块内 register）'));
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
