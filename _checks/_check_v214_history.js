// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v214_history.js —— v2.14 M3「文档版本快照（本地历史 + 一键回滚）」专项静态门禁
 *
 * 覆盖：
 *   A main.js `ipcMain.handle(` 计数仍 === 38（4 条 history:* 通道必须挂 history/index.js）
 *   B main.js 接入：let historyMod = null；whenReady 内 register；file:write 内
 *     autoSnapshot 调用**字面位置早于 fs.writeFileSync(abs, text**（indexOf 比大小，防假绿）
 *   C package.json build.files 白名单含 "history/**"（紧随 "db/**"）
 *   D preload.js 4 方法齐全且入参透传
 *   E history/index.js 静态断言：safeJoin / SNAP_MAX_BYTES / SNAP_KEEP_MAX / encodeURIComponent /
 *     去重分支 / restore「先快照当前」顺序 / autoSnapshot best-effort + 存旧内容
 *   F 纯函数越界拒绝**真值单测**（new Function 抽取 validateRel / snapDirName / snapId 真跑）
 *   G「有牙」自证 ≥ 6 处（原样 PASS / 变异 FAIL）
 *   H index.html 的 CSP 声明行与 HEAD 一致（v2.17 起只比对 CSP 行，其余部分允许改动）
 *
 * 纪律（沿用 _check_v214_*.js）：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；
 *   收尾显式 process.exit。禁用子串匹配冒充位置断言（本项目踩过 indexOf 假绿的坑）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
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

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const HIS = readSrc('history/index.js');
const PKG = readSrc('package.json');
const IDX = readSrc('index.html');
const CSP_BASE = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.githubusercontent.com https://gitee.com";

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38');
// ============================================================
const HANDLE_RE = /ipcMain\.handle\(/g;
const handleCount = (MAIN.match(HANDLE_RE) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38', 'count=' + handleCount);
hasTeeth('A handle 计数', (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");
const histHandles = (HIS.match(/ipcMain\.handle\('history:/g) || []).length;
ok(histHandles === 4, 'A2 ★ history/index.js 注册恰好 4 条 history:* 通道', 'count=' + histHandles);
ok(MAIN.indexOf("ipcMain.handle('history:") < 0, "A3 反向：main.js 内无 ipcMain.handle('history:…')（通道未污染 main.js）");

// ============================================================
section('B. main.js 接入：模块级引用 + whenReady 挂载 + 写前自动快照');
// ============================================================
ok(/let historyMod = null;/.test(MAIN), 'B1 ★ main.js 有模块级 `let historyMod = null;`');
ok(/historyMod = require\('\.\/history\/index'\)\.register\(ipcMain, historyCtx\(\)\)/.test(MAIN),
  'B2 ★ whenReady 内 historyMod = require("./history/index").register(ipcMain, historyCtx())');
ok(MAIN.indexOf('history 模块已挂载（4 通道）') >= 0, 'B3 挂载成功 diag 文案 = 「history 模块已挂载（4 通道）」');
ok(MAIN.indexOf('history 模块挂载失败（历史版本不可用）') >= 0, 'B4 挂载失败 diag 文案（降级，不阻塞）');
ok(/historyMod && typeof historyMod\.autoSnapshot === 'function'/.test(MAIN), 'B5 ★ file:write 内判空后再调（未挂载时保存照常工作）');
ok(MAIN.indexOf('historyMod.autoSnapshot(historyCtx(), lib, rel, text, abs)') >= 0,
  'B6 ★ file:write 调 autoSnapshot(ctx, lib, rel, text, absPath)');
const iFW = MAIN.indexOf("ipcMain.handle('file:write'");
const iAuto = MAIN.indexOf('historyMod.autoSnapshot(');
const iWrite = MAIN.indexOf('fs.writeFileSync(abs, text');
ok(iAuto >= 0 && iWrite >= 0 && iAuto < iWrite,
  'B7 ★★ autoSnapshot 字面位置早于 fs.writeFileSync(abs, text（indexOf 比大小，非子串匹配）',
  'auto=' + iAuto + ' write=' + iWrite);
ok(iFW >= 0 && iAuto > iFW && iWrite > iFW,
  'B8 autoSnapshot 与 writeFileSync 均落在 file:write handler 之内', 'fw=' + iFW + ' auto=' + iAuto + ' write=' + iWrite);
{
  const ORDER_BLOCK = [
    "      if (historyMod && typeof historyMod.autoSnapshot === 'function') {",
    "        historyMod.autoSnapshot(historyCtx(), lib, rel, text, abs);",
    "      }",
    "      fs.writeFileSync(abs, text, 'utf-8');",
  ].join('\n');
  const ORDER_MUT = [
    "      fs.writeFileSync(abs, text, 'utf-8');",
    "      if (historyMod && typeof historyMod.autoSnapshot === 'function') {",
    "        historyMod.autoSnapshot(historyCtx(), lib, rel, text, abs);",
    "      }",
  ].join('\n');
  ok(MAIN.indexOf(ORDER_BLOCK) >= 0, 'B9 file:write 自动快照块原样存在（顺序基线）');
  hasTeeth('B 自动快照写前位置（顺序反转 → 必 FAIL）', (src) => {
    const a = src.indexOf('historyMod.autoSnapshot(');
    const b = src.indexOf('fs.writeFileSync(abs, text');
    return a >= 0 && b >= 0 && a < b;
  }, MAIN, MAIN.replace(ORDER_BLOCK, ORDER_MUT));
}

// ============================================================
section('C. package.json build.files 白名单含 "history/**"');
// ============================================================
let PKGJ = null;
try { PKGJ = JSON.parse(PKG); } catch (_) { PKGJ = null; }
const filesArr = (PKGJ && PKGJ.build && PKGJ.build.files) || [];
const iDb = filesArr.indexOf('db/**');
const iHis = filesArr.indexOf('history/**');
ok(iHis >= 0, 'C1 ★ build.files 含 "history/**"（白名单无兜底通配，必须显式加）');
ok(iDb >= 0 && iHis === iDb + 1, 'C2 "history/**" 紧随 "db/**" 之后', 'db=' + iDb + ' history=' + iHis);
hasTeeth('C build.files 白名单', (src) => {
  let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
  return ((j.build && j.build.files) || []).indexOf('history/**') >= 0;
}, PKG, PKG.replace('"history/**",\n      ', ''));

// ============================================================
section('D. preload.js 4 方法齐全且入参透传');
// ============================================================
const PRE_METHODS = [
  ['historyList', 'history:list'],
  ['historyRead', 'history:read'],
  ['historyRestore', 'history:restore'],
  ['historySnapshot', 'history:snapshot'],
];
for (const [m, ch] of PRE_METHODS) {
  ok(new RegExp(m + ":\\s*\\(args\\)\\s*=>\\s*ipcRenderer\\.invoke\\('" + ch + "',\\s*args\\)").test(PRE),
    'D1 preload.' + m + ' → ' + ch + '（args 透传）');
}
hasTeeth('D preload historyList 透传', (src) =>
  /historyList:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('history:list',\s*args\)/.test(src),
  PRE, PRE.replace("historyList: (args) => ipcRenderer.invoke('history:list', args)",
    "historyList: () => ipcRenderer.invoke('history:list')"));

// ============================================================
section('E. history/index.js 静态断言');
// ============================================================
ok(/ctx\.safeJoin\(lib\.path, v\.rel\)/.test(HIS), 'E1 ★ 模块用 ctx.safeJoin 归一库内路径（越界即拒）');
ok(/SNAP_MAX_BYTES = 2 \* 1024 \* 1024/.test(HIS), 'E2 ★ SNAP_MAX_BYTES = 2*1024*1024（2MB）');
ok(/SNAP_KEEP_MAX = 50/.test(HIS), 'E3 ★ SNAP_KEEP_MAX = 50');
ok(/encodeURIComponent\(String\(rel\)\)/.test(HIS), 'E4 ★ 目录名走 encodeURIComponent(String(rel))');
ok(HIS.indexOf("s.split(/[\\\\/]+/).indexOf('..')") >= 0,
  'E5 ★ rel 越界判定 = 分段后任一段 === ".."（段判定，非子串匹配）');
ok(!/enc\.indexOf\('\.\.'\)/.test(HIS) && !/enc\.indexOf\('\/'\)/.test(HIS),
  'E5b ★ snapDirName 只做编码，不再对编码串做 / \\ .. 拦截（避免 a..b.md 这类合法名静默打回）');
ok(/if \(bytes > SNAP_MAX_BYTES\) return \{ skipped: 'too-large'/.test(HIS), 'E6 ★ >2MB 静默跳过（返回 skipped，不落盘）');
ok(/readFileSync\(path\.join\(dir, latest\.id/.test(HIS) && /dedup: true/.test(HIS),
  'E7 ★ 去重分支存在（最新快照逐字节相同 → 复用既有 id）');
ok(/trimSnapItems\(dir\)/.test(HIS) && /for \(let i = SNAP_KEEP_MAX; i < items\.length; i\+\+\)/.test(HIS),
  'E8 ★ 裁剪：超出 SNAP_KEEP_MAX 从最旧删（trimSnapItems）');
// 去掉注释后，代码里不得出现 index.json（元数据全部从 statSync 派生；只允许注释里提到）
const HIS_CODE = HIS.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
ok(!/index\.json/.test(HIS_CODE), 'E9 ★ 代码内不出现 index.json（元数据全部从 statSync 派生，不建索引文件）');
ok(/st\.mtimeMs/.test(HIS) && /bytes: st\.size/.test(HIS), 'E10 items 元数据来自 fs.statSync（mtimeMs / size）');
ok(/if \(!isValidSnapId\(id\)\) return fail\(E\.PARAM/.test(HIS), 'E11 ★ 快照 id 先校验再参与路径拼接（防穿越）');
ok(/function autoSnapshot\(ctx, lib, rel, newText, absPath\)/.test(HIS), 'E12 ★ autoSnapshot(ctx, lib, rel, newText, absPath) 签名');
ok(/writeSnapshot\(ctx\.userDataDir\(\), lib\.id, rel, oldText\)/.test(HIS), 'E13 ★ 自动快照存的是「旧内容」oldText（不是新内容）');
ok(/if \(oldText === newStr\) return null;/.test(HIS), 'E14 ★ 内容不变 → 不打快照（oldText === newStr）');
ok(/module\.exports = \{ register, autoSnapshot \}/.test(HIS), 'E15 导出 { register, autoSnapshot }');
ok(/return \{ ok, fail, takeSnapshot, autoSnapshot \}/.test(HIS), 'E16 register 返回值带 takeSnapshot + autoSnapshot');
// restore 顺序（数值断言）
const iRestore = HIS.indexOf("ipcMain.handle('history:restore'");
const iSnapCh = HIS.indexOf("ipcMain.handle('history:snapshot'");
const restoreBody = (iRestore >= 0 && iSnapCh > iRestore) ? HIS.slice(iRestore, iSnapCh) : '';
const rSnap = restoreBody.indexOf('writeSnapshot(');
const rWrite = restoreBody.indexOf('fs.writeFileSync(r.abs');
ok(rSnap >= 0 && rWrite >= 0 && rSnap < rWrite,
  'E17 ★★ restore 内「先快照当前」早于「写回该版本」（indexOf 比大小）', 'snap=' + rSnap + ' write=' + rWrite);
// autoSnapshot 顶层 catch 吞异常（best-effort）
const iAS = HIS.indexOf('function autoSnapshot(');
const asBody = iAS >= 0 ? HIS.slice(iAS, HIS.indexOf('\nfunction register(', iAS)) : '';
ok(/catch \{\s*return null;/.test(asBody) && !/\bthrow\b/.test(asBody),
  'E18 ★ autoSnapshot 顶层 catch 返回 null 且全程不抛（best-effort）');
{
  hasTeeth('E restore 先快照后写回', (src) => {
    const i = src.indexOf("ipcMain.handle('history:restore'");
    const j = src.indexOf("ipcMain.handle('history:snapshot'", i);
    const b = (i >= 0 && j > i) ? src.slice(i, j) : '';
    const a1 = b.indexOf('writeSnapshot(');
    const a2 = b.indexOf('fs.writeFileSync(r.abs');
    return a1 >= 0 && a2 >= 0 && a1 < a2;
  }, HIS, HIS.replace("writeSnapshot(userDataDir(), r.lib.id, r.rel, fs.readFileSync(r.abs, 'utf-8'));", '/* removed */'));
  hasTeeth('E18 autoSnapshot 吞异常', (src) => {
    const i = src.indexOf('function autoSnapshot(');
    const b = i >= 0 ? src.slice(i, src.indexOf('\nfunction register(', i)) : '';
    return /catch \{\s*return null;/.test(b) && !/\bthrow\b/.test(b);
  }, HIS, HIS.replace('return null; // 兜底', "throw new Error('boom'); // 兜底"));
}
// E19/E20：两处「静默失败」隐患（复验抓出）—— 裁剪失败必须留痕 + 去重路径也必须裁剪
const iTrim = HIS.indexOf('function trimSnapItems(');
const trimBody = iTrim >= 0 ? HIS.slice(iTrim, HIS.indexOf('\nfunction ', iTrim + 10)) : '';
ok(/catch \(e\) \{[\s\S]*?emitDiag\(/.test(trimBody),
  'E19 ★ trimSnapItems 删除失败留痕（catch (e) 内 emitDiag，可诊断）');
ok(!/catch \{\s*\}/.test(trimBody), 'E19b trimSnapItems 无空 catch {}（不许静默吞掉）');
const iTrimCall = HIS.indexOf('trimSnapItems(dir);');
const iDedupRet = HIS.indexOf('return { id: latest.id');
ok(iTrimCall >= 0 && iDedupRet >= 0 && iTrimCall < iDedupRet,
  'E20 ★★ trimSnapItems(dir) 调用早于去重 return { id: latest.id（上限自愈：去重命中路径同样裁剪）',
  'trim=' + iTrimCall + ' dedupRet=' + iDedupRet);
hasTeeth('E19 trimSnapItems 留痕（清空 catch 即翻红）', (src) => {
  const i = src.indexOf('function trimSnapItems(');
  const b = i >= 0 ? src.slice(i, src.indexOf('\nfunction ', i + 10)) : '';
  return /catch \(e\) \{[\s\S]*?emitDiag\(/.test(b) && !/catch \{\s*\}/.test(b);
}, HIS, HIS.replace("      emitDiag('[history] 快照裁剪失败 ' + items[i].id + ' : ' + (e && e.message));\n", ''));
hasTeeth('E20 trim 早于去重 return（挪回之后即翻红）', (src) => {
  const a = src.indexOf('trimSnapItems(dir);');
  const b = src.indexOf('return { id: latest.id');
  return a >= 0 && b >= 0 && a < b;
}, HIS, HIS.replace('  trimSnapItems(dir);\n  const latest = listSnapItems(dir)[0];', '  const latest = listSnapItems(dir)[0];'));

// ============================================================
section('F. 纯函数越界拒绝真值单测（new Function 真跑）');
// ============================================================
const PB = '/* v2.14_M3_HISTORY_PURE_BEGIN */';
const PE = '/* v2.14_M3_HISTORY_PURE_END */';
let PURE = null;
{
  const a = HIS.indexOf(PB), b = HIS.indexOf(PE);
  const pureSrc = (a >= 0 && b > a) ? HIS.slice(a + PB.length, b) : '';
  try {
    PURE = new Function(pureSrc + '\nreturn { validateRel, snapDirName, snapId, isValidSnapId, compareSnapId, SNAP_MAX_BYTES, SNAP_KEEP_MAX };')();
  } catch (_) { PURE = null; }
}
ok(!!PURE, 'F0 成功从纯逻辑区抽取 validateRel / snapDirName / snapId 等（new Function 真跑）');
if (PURE) {
  const { validateRel, snapDirName, snapId, isValidSnapId, compareSnapId, SNAP_MAX_BYTES, SNAP_KEEP_MAX } = PURE;
  ok(SNAP_MAX_BYTES === 2097152, 'F1 纯区常量 SNAP_MAX_BYTES === 2097152', String(SNAP_MAX_BYTES));
  ok(SNAP_KEEP_MAX === 50, 'F2 纯区常量 SNAP_KEEP_MAX === 50', String(SNAP_KEEP_MAX));
  for (const t of ['../x', 'a/../b', 'C:\\x', '..\\x', 'a/../../b']) {
    const r = validateRel(t);
    ok(r.ok === false, 'F3 ★ 越界拒绝：validateRel(' + JSON.stringify(t) + ') → 拒（' + (r.reason || '') + '）');
  }
  ok(validateRel('/abs').ok === false, 'F4 ★ 越界拒绝：validateRel("/abs")（以 / 开头）→ 拒');
  ok(validateRel('\\x').ok === false, 'F5 ★ 越界拒绝：validateRel("\\\\x")（以 \\ 开头）→ 拒');
  ok(validateRel('').ok === false && validateRel(null).ok === false && validateRel('   ').ok === false,
    'F6 ★ 空串 / 非串 / 纯空白 → 拒（reason=empty）');
  for (const t of ['a.md', 'notes/a.md', '日记/2026/a.md', 'assets/img-1.png', 'a..b.md', 'note..2026.md']) {
    ok(validateRel(t).ok === true, 'F7 正常通过：validateRel(' + JSON.stringify(t) + ') → 过');
  }
  ok(validateRel('a..b.md').ok === true && validateRel('note..2026.md').ok === true,
    'F7b ★ 段内 `..` 的合法文件名（a..b.md / note..2026.md）必须通过（段判定，非子串）');
  ok(snapDirName('notes/a.md') === 'notes%2Fa.md', 'F8 ★ snapDirName 把 / 编成 %2F（整体一个目录名）', snapDirName('notes/a.md'));
  ok(snapDirName('a..b.md') === 'a..b.md', 'F9 ★ snapDirName("a..b.md") === "a..b.md"（编码不拦 `..`；`.` 是非保留字符不编码）', snapDirName('a..b.md'));
  ok(snapDirName('../x') === '..%2Fx' && snapDirName('../x').indexOf('/') < 0 && snapDirName('../x').indexOf('\\') < 0,
    'F9b ★ snapDirName 是纯编码：`../x` → `..%2Fx`（无字面分隔符；越界拦截在 validateRel 段判定做掉）', snapDirName('../x'));
  ok(/^\d{8}-\d{6}-\d{3}$/.test(snapId(new Date(2026, 0, 2, 3, 4, 5, 7))),
    'F10 ★ snapId → YYYYMMDD-HHmmss-SSS（毫秒 3 位）', snapId(new Date(2026, 0, 2, 3, 4, 5, 7)));
  ok(snapId(new Date(2026, 0, 2, 3, 4, 5, 7), 2) === '20260102-030405-007-2', 'F11 ★ snapId 退避后缀 -2');
  ok(isValidSnapId('20260102-030405-007') && !isValidSnapId('../../x') && !isValidSnapId('a/b'),
    'F12 ★ isValidSnapId 拒非 id 形态（含 / 与 ..）');
  ok(compareSnapId('20260102-030405-007', '20260103-030405-007') < 0, 'F13 ★ 时间序比较：旧 < 新');
  ok(compareSnapId('20260102-030405-007-2', '20260102-030405-007-10') < 0, 'F14 ★ 同毫秒 -n 后缀按数值序');
}
hasTeeth('F validateRel 越界真值', (src) => {
  const a = src.indexOf(PB), b = src.indexOf(PE);
  if (a < 0 || b <= a) return false;
  let M; try { M = new Function(src.slice(a + PB.length, b) + '\nreturn { validateRel };')(); } catch (_) { return false; }
  const f = M.validateRel;
  return f('../x').ok === false && f('/abs').ok === false && f('a/../b').ok === false && f('\\x').ok === false && f('a.md').ok === true;
}, HIS, HIS.replace("indexOf('..') >= 0) return { ok: false, reason: 'escape' };", "indexOf('@@@') >= 0) return { ok: false, reason: 'escape' };"));
hasTeeth('F 段判定非子串（改回子串判定即翻红）', (src) => {
  const a = src.indexOf(PB), b = src.indexOf(PE);
  if (a < 0 || b <= a) return false;
  let M; try { M = new Function(src.slice(a + PB.length, b) + '\nreturn { validateRel };')(); } catch (_) { return false; }
  const f = M.validateRel;
  return f('a..b.md').ok === true && f('note..2026.md').ok === true
    && f('../x').ok === false && f('a/../b').ok === false && f('..\\x').ok === false;
}, HIS, HIS.replace("  if (s.split(/[\\\\/]+/).indexOf('..') >= 0) return { ok: false, reason: 'escape' };",
  "  if (s.indexOf('..') >= 0) return { ok: false, reason: 'escape' };"));

// ============================================================
section('H. index.html 与 HEAD 一致（CSP 未被触碰）');
// ============================================================
ok(IDX.indexOf(CSP_BASE) >= 0, 'H1 ★ index.html CSP 仍为 v2.14 基线（未被改动）');
let headIdx = null;
try {
  headIdx = cp.execSync('git show HEAD:index.html', { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
} catch (_) { headIdx = null; }
// v2.17 修：H2 原为「整文件与 HEAD 逐字一致」——任何 index.html 的正常改动（如新增按钮）都会误红，
//   且与 H1 的 CSP 基线断言重复。收紧为**只比对 CSP 声明行**：真正要守的是「本次改动没碰 CSP」。
const cspLine = (s) => String(s == null ? '' : s).split('\n')
  .map((l) => l.replace(/\r$/, ''))
  .filter((l) => l.indexOf('Content-Security-Policy') >= 0)
  .join('\n');
if (headIdx === null) {
  ok(IDX.indexOf(CSP_BASE) >= 0, 'H2 git 不可用 → 降级为 CSP 单点核对（通过）');
} else {
  ok(cspLine(headIdx) === cspLine(IDX) && cspLine(IDX).indexOf('Content-Security-Policy') >= 0,
    'H2 ★ CSP 声明行与 HEAD 逐字一致（index.html 其余部分允许改动）');
}
hasTeeth('H CSP 基线未改', (src) => src.indexOf(CSP_BASE) >= 0, IDX,
  IDX.replace("img-src 'self' data:", "img-src 'self' data: https:"));
hasTeeth('H2 CSP 行与 HEAD 一致', (src) => cspLine(src) === cspLine(IDX) && cspLine(src).indexOf('Content-Security-Policy') >= 0,
  headIdx === null ? IDX : headIdx,
  IDX.replace("img-src 'self' data:", "img-src 'self' data: https:"));

// ============================================================
console.log('\n============================================');
console.log('  v2.14 M3 历史版本门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
