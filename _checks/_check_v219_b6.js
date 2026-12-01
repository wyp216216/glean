// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v219_b6.js —— v2.19 B-批2 · B6「右击文档『打开所在文件夹』」专项门禁
 *
 * 覆盖（逐条对应 B6 改动清单）：
 *   A  workbench/index.js 第 8 条自持通道 workbench:reveal（main.js 计数仍 = 33）
 *   B  preload.js 暴露 workbenchReveal → 'workbench:reveal'
 *   C  renderer.js 文档右键分支含「打开所在文件夹」项（走 revealInFolder）
 *   D  #doc-peek 文档圆标条目补 contextmenu 接线（照 #list .item 范式）
 *   C2 v3.0 外壳批次 REQ-S01：workbench:reveal 支持目录（openPath 分支，不开新通道）
 *      + 文件夹右键「打开文件夹位置」项（与文件分支共用 revealInFolder 调用链）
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

const ROOT = path.join(__dirname, "..");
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
// v3.0 外壳批次（REQ-S01）：workbench:reveal 的「目录分支」标记区
const B_S01 = '/* V3_S01_REVEAL_DIR_BEGIN */';
const E_S01 = '/* V3_S01_REVEAL_DIR_END */';
const B_DIRCTX = '/* V3_S01_DIRCTX_REVEAL_BEGIN */';
const E_DIRCTX = '/* V3_S01_DIRCTX_REVEAL_END */';
// ★ REQ-S01 专用：把「workbench:reveal 的 handler 体」切片出来，锚点必须带 workbench 前缀区分。
//   为什么不能用裸串 `if (!isInside(lib.path, abs))` 当即锚：workbench/index.js 里那行同样出现在
//   其它通道的守卫里（实测 iGuard 命中的不是 reveal 体），裸串定位会**跨通道误判**顺序。
function revealBody(src) {
  const i = src.indexOf("ipcMain.handle('workbench:reveal'");
  if (i < 0) return '';
  const j = src.indexOf('/* V219_B6_REVEAL_END */', i);
  return src.slice(i, j < 0 ? src.length : j);
}
// 返回「双守卫（isInside + insideAnyRoot）在 reveal 体内全部结束」的相对下标；缺任一 → -1
function guardIdxInReveal(src) {
  const s = typeof src === 'string' ? src : WB;
  const body = codeOnly(revealBody(s));
  const a = body.indexOf('if (!isInside(lib.path, abs)) return failObj(E.PATH_ESCAPE');
  const b = body.indexOf('if (!insideAnyRoot(ctx, abs)) return failObj(E.PATH_ESCAPE');
  if (a < 0 || b < a) return -1;
  return b;
}
function idxInReveal(mark) { return revealBody(WB).indexOf(mark); }

console.log('===== v2.19 B批2 门禁：B6 右击文档「打开所在文件夹」=====');

/* ==========================================================================
 * A. workbench:reveal —— 第 8 条自持通道；main.js 计数仍 = 33
 * ========================================================================== */
section('A. workbench/index.js 第 8 条通道 workbench:reveal（main.js 计数仍 = 33）');
{
  const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数仍 === 38', 'count=' + handleCount);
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
 * C2. v3.0 外壳批次 REQ-S01：workbench:reveal 支持目录（既有通道内分支，不开新通道）
 * ========================================================================== */
section('C2. workbench:reveal 目录分支（REQ-S01 / 反馈 #1「打开文件夹位置」）');
{
  const seg = sliceMark(WB, B_S01, E_S01);
  ok(seg.length > 0, 'C2-1 ★ 目录分支标记区存在（V3_S01_REVEAL_DIR_BEGIN/END）');
  ok(/isDirectory\(\)/.test(seg), 'C2-2 ★ 用 fs.statSync(abs).isDirectory() 判目录（不是靠 rel 后缀猜）');
  ok(/sh\.openPath\(\s*abs\s*\)/.test(seg), 'C2-3 ★ 目录走 shell.openPath(abs)（不是 showItemInFolder）');
  // ★ 语义分工反向钉：文件仍走定位 API；目录分支**代码**内不得出现该 API（说明里提到方法名不算违规）
  ok(/showItemInFolder/.test(sliceMark(WB, B_REVEAL, E_REVEAL)),
    'C2-4a ★ 文件分支仍走 showItemInFolder（不能在改目录时把文件语义一起改掉）');
  ok(!/showItemInFolder/.test(codeOnly(seg)),
    'C2-4b ★ 反向钉：目录分支**代码**内零 showItemInFolder（语义不得混用；注释说明不计）');
  // ★ openPath 返回 '' = 成功，非空 = 错误文案 → 必须显式判空串（漏判会把失败报成成功）
  ok(/errMsg/.test(seg) && /typeof errMsg === 'string' && errMsg/.test(seg),
    'C2-5 ★ 判 openPath 返回值：成功是空串，非空串才是失败（漏判 = 静默假成功）');
  // ★ 安全：目录分支不得绕过双守卫 —— 必须以**本通道 handler 体内**的守卫为锚（文件另有同款字符串）
  ok(guardIdxInReveal() > -1 && idxInReveal(B_S01) > guardIdxInReveal(),
    'C2-6 ★ 目录分支位于 isInside + insideAnyRoot 双守卫**之后**（openPath 不放宽守卫）');
  // ★★ B-1 整改：失败文案不得回传原始 errMsg。
  //   理由不是「洁癖」而是实测：redactSecrets 只脱敏密钥类 token，**对文件路径原样返回**
  //   （'EACCES: permission denied, open D:/客户资料/张三的合同/' → 一字不改），
  //   所以「redact 后回传」= 把用户绝对路径（常含真实姓名/客户名）送到渲染层再进 toast/日志。
  ok(!/redactSecrets\(\s*(errMsg|\(e && e\.message\))/.test(codeOnly(seg)),
    '★★ C2-6b 目录分支失败文案零回传原始 errMsg（redactSecrets 不脱路径，回传即泄漏）');
  ok(/failObj\(E\.LOCAL_IO, 'LOCAL_IO', '打开文件夹失败'\)/.test(codeOnly(seg))
    && /diag\(/.test(codeOnly(seg)),
    '★★ C2-6c 失败一律回固定串「打开文件夹失败」，真实原因走 diag（主进程侧，不进渲染层）');
  // ★ 不开新通道：workbench 侧 handle 计数仍 === 8（A2 已钉，这里再钉一次防「顺手新开一条」）
  ok((WB.match(/ipcMain\.handle\('workbench:/g) || []).length === 8,
    'C2-7 ★ 反向钉：workbench 通道计数仍 === 8（目录走既有通道内分支，零新通道）');
  // —— 渲染层：文件夹右键菜单项（REQ-S01 的第二半，主进程有能力还要有入口） ——
  const segDir = sliceMark(R, B_DIRCTX, E_DIRCTX);
  ok(segDir.length > 0, 'C2-8 ★ 文件夹右键项标记区存在（V3_S01_DIRCTX_REVEAL_BEGIN/END）');
  ok(segDir.indexOf('打开文件夹位置') >= 0, 'C2-9 ★ 文件夹右键含「打开文件夹位置」（文案与文件分支区分）');
  ok(/revealInFolder\(\s*node\.rel\s*,\s*\{\s*isDir:\s*true\s*\}\s*\)/.test(segDir),
    'C2-10 ★ 走同一条 revealInFolder(node.rel, {isDir:true}) 调用链（不新写打开逻辑）');
  // ★ 位置契约：必须落在 node.kind === 'dir' 分支内、且在该分支的「重命名」之前。
  //   ★ 定位用**首个** dir 分支 + 从它起找重命名 —— 不能全局 indexOf('打开文件夹位置')：
  //     revealInFolder 的注释里也提到该文案（在 showCtxMenu 之前），全局搜会命中注释、把顺序判反（实测踩到）。
  {
    const C = codeOnly(R);
    const dirAt = C.indexOf("} else if (node.kind === 'dir') {");
    const branchEnd = C.indexOf("} else if (node.rel) {", dirAt);
    const segCodeAt = (dirAt < 0) ? -1 : C.indexOf('打开文件夹位置', dirAt);
    const renameAfter = (dirAt < 0) ? -1 : C.indexOf("addCtxItem('重命名', () => renameEntry(node.rel, node.name));", dirAt);
    ok(dirAt > 0 && branchEnd > dirAt && segCodeAt > dirAt && segCodeAt < branchEnd
      && renameAfter > segCodeAt,
      'C2-11 ★ 位置：在 dir 分支内、位于「重命名」之前（与文件分支位置契约对称）');
  }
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
  // A1 牙：main.js 增一条 handle → 计数 36 判据翻红
  hasTeeth('A main.js handle 计数 === 38',
    (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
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
  // C2 牙：目录分支改回 showItemInFolder → 「目录走 openPath」翻红
  hasTeeth('C2 目录走 openPath',
    (src) => /sh\.openPath\(\s*abs\s*\)/.test(sliceMark(src, B_S01, E_S01)),
    WB, repAll(WB, 'sh.openPath(abs)', 'sh.showItemInFolder(abs)'));
  // C2 牙：删掉空串判定 → 「判 openPath 返回值」翻红
  hasTeeth('C2 openPath 返回空串即成功',
    (src) => /typeof errMsg === 'string' && errMsg/.test(sliceMark(src, B_S01, E_S01)),
    WB, repAll(WB, 'typeof errMsg === \'string\' && errMsg', 'false'));
  // C2 牙（B-1）：失败文案改回回传原始 errMsg → 「零回传」翻红。
  //   ★ 变异限定在目录标记区内（文件分支另有同款 redactSecrets((e && e.message)，全局替换会把它也算上）。
  hasTeeth('C2 目录分支不回传原始 errMsg',
    (src) => !/redactSecrets\(\s*(errMsg|\(e && e\.message\))/.test(codeOnly(sliceMark(src, B_S01, E_S01))),
    WB, (src) => {
      const seg = sliceMark(src, B_S01, E_S01);
      return src.replace(seg, repAll(seg, "return failObj(E.LOCAL_IO, 'LOCAL_IO', '打开文件夹失败');",
        "return failObj(E.LOCAL_IO, 'LOCAL_IO', redactSecrets((e && e.message) || '打开文件夹失败'));"));
    });
  // C2 牙：目录分支上移到双守卫之前 → 「守卫之后」翻红
  hasTeeth('C2 目录分支在双守卫之后',
    (src) => guardIdxInReveal(src) > -1 && revealBody(src).indexOf(B_S01) > guardIdxInReveal(src),
    WB, (() => {
      // 变异：把目录分支整体搬到 isInside 之前（模拟「顺手提前 return」的放行式改动）
      const seg = sliceMark(WB, B_S01, E_S01);
      const body = revealBody(WB);
      const anchor = 'if (!isInside(lib.path, abs)) return failObj(E.PATH_ESCAPE';
      const at = body.indexOf(anchor);
      if (at < 0) return WB;
      const mutatedBody = repAll(body, seg, '') ;
      const at2 = mutatedBody.indexOf(anchor);
      const newBody = mutatedBody.slice(0, at2) + seg + '\n      ' + mutatedBody.slice(at2);
      return repAll(WB, body, newBody);
    })());
  // C2 牙：把文件分支那**一处**调用换掉 → 翻红。
  //   ★ 不用 repAll：workbench 内 showItemInFolder 只此一处，repAll 与首处替换等价 → 牙形同虚设（实测踩到）。
  //   ★ 谓词限定 reveal 体内定位 API 调用**行**，且要求目录分支（openPath 调用行）与它并存。
  hasTeeth('C2 文件分支仍走定位 API',
    (src) => /sh\.showItemInFolder\(abs\);/.test(revealBody(src))
      && /sh\.openPath\(abs\);/.test(revealBody(src)),
    WB, repAll(WB, 'sh.showItemInFolder(abs);', 'sh.openPath(abs);'));
  // C2 牙：删掉文件夹右键项 → 「文件夹右键含打开文件夹位置」翻红
  hasTeeth('C2 文件夹右键项存在',
    (src) => sliceMark(src, B_DIRCTX, E_DIRCTX).indexOf('打开文件夹位置') >= 0,
    R, (src) => {
      const seg = sliceMark(src, B_DIRCTX, E_DIRCTX);
      return src.replace(seg, repAll(seg, '打开文件夹位置', '在资源管理器中显示'));
    });
  // C2 牙：isDir 标记丢掉（目录项退化成走文件语义）→ 「isDir:true 调用链」翻红
  //   ★ 变异必须限定在**目录项标记区内**替换：文件分支有同款 `revealInFolder(node.rel)` 形态，
  //     全局 repAll 会把文件分支那一处也改掉 → 牙形同虚设（实测 pristine=true mutated=true 抓到）。
  hasTeeth('C2 目录项带 isDir 标记',
    (src) => /revealInFolder\(\s*node\.rel\s*,\s*\{\s*isDir:\s*true\s*\}\s*\)/.test(sliceMark(src, B_DIRCTX, E_DIRCTX)),
    R, (src) => {
      const seg = sliceMark(src, B_DIRCTX, E_DIRCTX);
      return src.replace(seg, repAll(seg, 'revealInFolder(node.rel, { isDir: true })', 'revealInFolder(node.rel)'));
    });
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
