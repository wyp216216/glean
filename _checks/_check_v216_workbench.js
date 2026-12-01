// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v216_workbench.js —— v2.16 M1-a「固定工作台入口区（workbench/ 模块）」专项门禁
 *
 * 覆盖（派单稿 §7 七项必覆盖）：
 *   A main.js `ipcMain.handle(` 计数仍 === 38；7 条 workbench:* 挂 workbench/index.js；反向哨兵（main.js 内无 workbench:）
 *   B package.json build.files 含 "workbench/**"，且 "history/**" 仍**紧随** "db/**"（回归防踩）
 *   C preload.js 暴露 7 个 workbench* 方法
 *   D loadSettings() defaults 含 workbenchPaths 四键
 *   E isInside 越界拒绝：`..` 逃逸 + 不在 allowed roots 的绝对路径
 *   F ★ 大小写用例（本批核心防御）：isInside('D:\\tmp\\WB','d:\\tmp\\wb\\a.md') === true
 *        + 负向对照（朴素 startsWith 守卫会误判）+ 有牙自证（去掉大小写归一 → 翻红）
 *   G 计数口径单元测试（__internals.computeCount）：待办 open/done + 日记 today + 收敛唯一性有牙
 *
 * 纪律（沿用既有 _check_v214 / _check_v215 系列脚本）：纯 Node 可跑、不启 GUI、不联网；
 *   关键否定断言配有牙自证；临时夹具建在系统 temp 下、测完删除并 existsSync 复核；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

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
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const WB = readSrc('workbench/index.js');
const PKG = readSrc('package.json');

const WBI = require(path.join(__dirname, '..', 'workbench/index')).__internals;
const CHANNELS = ['workbench:get', 'workbench:set', 'workbench:pick', 'workbench:browse', 'workbench:read', 'workbench:write', 'workbench:create', 'workbench:reveal'];

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38 + 8 通道挂 workbench 模块');
// ============================================================
const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38', 'count=' + handleCount);
hasTeeth('A handle 计数', (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");
CHANNELS.forEach((ch) => {
  ok(WB.indexOf("ipcMain.handle('" + ch + "'") >= 0, 'A2 workbench/index.js 注册 ' + ch);
});
ok(MAIN.indexOf("ipcMain.handle('workbench:") < 0, 'A3 ★ 反向哨兵：main.js 内无 ipcMain.handle(\'workbench:*\'（通道未污染 main.js）');
ok(/require\('\.\/workbench\/index'\)\.register\(ipcMain, workbenchCtx\(\)\)/.test(MAIN), 'A4 main.js 挂载 require("./workbench/index").register(ipcMain, workbenchCtx())');
ok(MAIN.indexOf('workbench 模块已挂载（8 通道）') >= 0, 'A5 挂载成功 diag 文案存在');
ok(MAIN.indexOf('workbench 模块挂载失败（固定工作台不可用）') >= 0, 'A6 挂载失败 diag 文案（降级，不阻塞）');
ok(/function workbenchCtx\(\)/.test(MAIN) && /saveSettings/.test(MAIN.slice(MAIN.indexOf('function workbenchCtx'), MAIN.indexOf('function workbenchCtx') + 400)),
  'A7 workbenchCtx 注入 settings/saveSettings（set 需落盘）');

// ============================================================
section('B. package.json build.files：含 "workbench/**" 且 history/** 仍紧随 db/**');
// ============================================================
let PKGJ = null;
try { PKGJ = JSON.parse(PKG); } catch (_) { PKGJ = null; }
const filesArr = (PKGJ && PKGJ.build && PKGJ.build.files) || [];
const iDb = filesArr.indexOf('db/**');
const iHis = filesArr.indexOf('history/**');
const iWB = filesArr.indexOf('workbench/**');
const iExt = filesArr.indexOf('ai-ext/**');
const iDbub = filesArr.indexOf('desktop-bubble/**');
ok(iWB >= 0, 'B1 ★ build.files 含 "workbench/**"（白名单无兜底通配，必须显式加）', 'idx=' + iWB);
// v2.18 M9 二期：白名单**尾部**新增 desktop-bubble 五项（desktop-bubble/** + 4 个根文件）→
//   workbench/** 不再紧邻 ai-ext/**。B2 的原意是「workbench 追加在列表收尾、未插中间」，
//   收尾位置随新批次下移 → 改为断言「workbench 仍在 ai-ext 之后（顺序未被插入打乱）」+
//   「desktop-bubble/** 在其后（新收尾）」。★ 语义面（顺序契约）不变，只是落点随批次推移。
ok(iWB > iExt, 'B2 "workbench/**" 仍在 "ai-ext/**" 之后（顺序契约；收尾位置随后续批次推移）', 'ai-ext=' + iExt + ' workbench=' + iWB);
ok(iDbub > iWB, 'B2b "desktop-bubble/**"（v2.18 M9 二期）追加在 "workbench/**" 之后（当前收尾）', 'workbench=' + iWB + ' desktop-bubble=' + iDbub);
ok(iDb >= 0 && iHis === iDb + 1, 'B3 ★ 回归："history/**" 仍紧随 "db/**"（未被 workbench 插入打乱）', 'db=' + iDb + ' history=' + iHis);
hasTeeth('B build.files 含 workbench/**', (src) => {
  let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
  return ((j.build && j.build.files) || []).indexOf('workbench/**') >= 0;
}, PKG, PKG.replace('"workbench/**",\n      ', ''));
hasTeeth('B build.files db/history 相邻', (src) => {
  let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
  const f = (j.build && j.build.files) || [];
  return f.indexOf('history/**') === f.indexOf('db/**') + 1;
}, PKG, PKG.replace('"db/**",\n      "history/**",', '"history/**",\n      "db/**",'));

// ============================================================
section('C. preload.js 暴露 8 个 workbench* 方法');
// ============================================================
const PRE_METHODS = [
  ['workbenchGet', 'workbench:get'],
  ['workbenchSet', 'workbench:set'],
  ['workbenchPick', 'workbench:pick'],
  ['workbenchBrowse', 'workbench:browse'],
  ['workbenchRead', 'workbench:read'],
  ['workbenchWrite', 'workbench:write'],
  ['workbenchCreate', 'workbench:create'],
  ['workbenchReveal', 'workbench:reveal'],
];
PRE_METHODS.forEach(([m, ch]) => {
  ok(new RegExp('\\b' + m + ':\\s*\\(args\\)\\s*=>\\s*ipcRenderer\\.invoke\\(\'' + ch.replace(':', '\\:') + '\'').test(PRE),
    'C ' + m + ' → ' + ch);
});
hasTeeth('C preload workbenchWrite 透传', (src) =>
  /workbenchWrite:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('workbench:write'/.test(src),
  PRE, PRE.replace("workbenchWrite: (args) => ipcRenderer.invoke('workbench:write', args)", ''));

// ============================================================
section('D. loadSettings() defaults 含 workbenchPaths 四键');
// ============================================================
const wbDefaults = /workbenchPaths:\s*\{\s*diary:\s*null,\s*note:\s*null,\s*meeting:\s*null,\s*todo:\s*null\s*\}/;
ok(wbDefaults.test(MAIN), 'D1 ★ main.js defaults 含 workbenchPaths 四键（null 初值）');
ok(MAIN.indexOf('v2.16 新增（M1-a 固定工作台）') >= 0, 'D2 defaults 处带 v2.16 注释（可追溯）');
ok(/ai\/host-boot\.js:120/.test(MAIN), 'D3 注释点名 ai/host-boot.js:120 的 typePaths 分叉（派单稿 §2 要求）');
hasTeeth('D workbenchPaths 四键', (src) => wbDefaults.test(src),
  MAIN, MAIN.replace('workbenchPaths: { diary: null, note: null, meeting: null, todo: null },', 'workbenchPaths: {},'));

// ============================================================
section('E. isInside 越界拒绝（.. 逃逸 + 不在 allowed roots 的绝对路径）');
// ============================================================
const baseRoot = path.resolve(os.tmpdir(), 'wb-guard');
ok(WBI.isInside(baseRoot, path.join(baseRoot, 'sub', 'a.md')) === true, 'E1 正例：子路径在根内 → true');
ok(WBI.isInside(baseRoot, baseRoot) === true, 'E2 根自身 → true（含相等）');
ok(WBI.isInside(baseRoot, path.join(baseRoot, '..', 'evil', 'a.md')) === false, 'E3 ★ `..` 逃逸 → false', JSON.stringify(path.join(baseRoot, '..', 'evil', 'a.md')));
ok(WBI.isInside(baseRoot, path.resolve(os.tmpdir(), 'other-dir', 'b.md')) === false, 'E4 同盘并列目录 → false');
ok(WBI.validateRel('../etc/passwd').ok === false && WBI.validateRel('a/b.md').ok === true
  && WBI.validateRel('/abs.md').ok === false && WBI.validateRel('').ok === false,
  'E5 validateRel：拒 `..`/绝对/空，放行合法相对（a..b.md 不被误伤）');
ok(WBI.validateRel('note..2026.md').ok === true, 'E6 ★ 段判定非子串：note..2026.md 合法');
// allowed roots
const fakeCtx = {
  settings: {
    libraries: [{ id: 'l1', name: 'L1', path: path.resolve(os.tmpdir(), 'wb-libA') }],
    workbenchPaths: { diary: path.resolve(os.tmpdir(), 'wb-bound'), note: null, meeting: null, todo: null },
  },
  activeLib: () => null,
};
ok(WBI.insideAnyRoot(fakeCtx, path.resolve(os.tmpdir(), 'wb-libA', 'x', 'a.md')) === true, 'E7 allowed roots 含库根');
ok(WBI.insideAnyRoot(fakeCtx, path.resolve(os.tmpdir(), 'wb-bound', 'a.md')) === true, 'E8 allowed roots 含已绑定目录');
ok(WBI.insideAnyRoot(fakeCtx, path.resolve(os.tmpdir(), 'wb-outside', 'a.md')) === false, 'E9 ★ 不在任一 allowed root → false（browse/read/write/create 拒）');
ok(/if \(!isInside\(base, abs\)\) return \{ err: failObj\(E\.PATH_ESCAPE/.test(WB), 'E10 resolveBind 用 isInside 守卫 → PATH_ESCAPE');
hasTeeth('E isInside 越界拒绝（去掉 startsWith 判定即翻红）', (src) =>
  /!fa\.startsWith\(fb \+ path\.sep\)/.test(src) && /rel\.startsWith\('\.\.'\)/.test(src),
  WB, WB.replace("if (!fa.startsWith(fb + path.sep)) return false;", ''));

// ============================================================
section('F. ★ 大小写用例（本批核心防御）');
// ============================================================
// 朴素 startsWith 守卫 = 现有 main.js safeJoin 的做法 → 大小写不一致时误判越界
function naiveInside(base, abs) {
  const b = path.resolve(base), a = path.resolve(abs);
  return a === b || a.startsWith(b + path.sep);
}
ok(naiveInside('D:\\tmp\\WB', 'd:\\tmp\\wb\\a.md') === false,
  'F1 负向对照：朴素 startsWith 守卫**误判**大小写（证明守卫必要性）', 'platform=' + process.platform);
ok(WBI.isInside('D:\\tmp\\WB', 'd:\\tmp\\wb\\a.md') === true,
  'F2 ★★ isInside(\'D:\\\\tmp\\\\WB\',\'d:\\\\tmp\\\\wb\\\\a.md\') === true（大小写归一）');
ok(WBI.isInside('D:\\tmp\\WB', 'D:\\tmp\\WB\\sub\\a.md') === true, 'F3 同大小写仍 true（无回归）');
ok(WBI.isInside('D:\\tmp\\WB', 'D:\\tmp\\WB2\\a.md') === false, 'F4 前缀相近但非子目录（WB vs WB2）→ false');
// ★ 有牙：去掉大小写归一 → 必须翻红（Windows 下不折叠就是字符串不等）
const CASE_FOLD_RE = /function caseFold\(p\) \{\s*const s = String\([\s\S]{0,160}?s\.toLowerCase\(\)/;
hasTeeth('F isInside 大小写归一（去掉归一即翻红）',
  (src) => CASE_FOLD_RE.test(src) && /fa\.startsWith\(fb \+ path\.sep\)/.test(src),
  WB, WB.replace("return process.platform === 'win32' ? s.toLowerCase() : s;", 'return s;'));

// ============================================================
section('G. 计数口径单元测试（__internals.computeCount）');
// ============================================================
let tmp = null;
try { tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v216-wb-')); } catch (_) { tmp = null; }
ok(!!tmp, 'G0 临时夹具目录已创建', String(tmp));
if (tmp) {
  try {
    const today = (() => { const d = new Date(); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); })();
    fs.writeFileSync(path.join(tmp, 'a.md'), '- [ ] 未完成一\n- [x] 已完成一\n- [X] 已完成二\n- [ ] 未完成二\n', 'utf-8');
    fs.writeFileSync(path.join(tmp, 'b.txt'), '- [ ] txt 不计入 todo\n', 'utf-8');       // todo 只算 .md
    fs.writeFileSync(path.join(tmp, today + '.md'), '# 今天的日记\n', 'utf-8');           // 命名含今天
    fs.mkdirSync(path.join(tmp, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmp, 'sub', 'c.md'), '- [ ] 子目录未完成\n', 'utf-8');      // 递归可见

    const todo = WBI.computeCount('todo', tmp);
    ok(todo.open === 3 && todo.done === 2, 'G1 ★ todo：open=3 / done=2（含子目录，.txt 不计，[X] 计入 done）', JSON.stringify(todo));
    const diary = WBI.computeCount('diary', tmp);
    ok(diary.today === true && diary.total === 4, 'G2 ★ diary：today=true（文件名含今天）/ total=4', JSON.stringify(diary));
    const note = WBI.computeCount('note', tmp);
    ok(note.total === 4, 'G3 note：total=4（md/txt 文档总数）', JSON.stringify(note));
    const meeting = WBI.computeCount('meeting', tmp);
    ok(typeof meeting.week === 'number' && meeting.week >= 1 && meeting.total === 4, 'G4 meeting：本周命中 ≥1 / total=4', JSON.stringify(meeting));
    // 目录不存在 / null → 空计数（不抛）
    ok(WBI.computeCount('todo', path.join(tmp, 'nonexistent')).open === 0, 'G5 目录不存在 → 空计数（不抛）');
    ok(WBI.computeCount('bogus', tmp).open === undefined, 'G6 未知 key → 空对象（稳健）');
  } catch (e) {
    ok(false, 'G 计数单元测试抛异常：' + ((e && e.message) || e));
  } finally {
    try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
    // ★ 绝不静默：删除后复核
    const stillThere = fs.existsSync(tmp);
    ok(!stillThere, 'G7 ★ 临时夹具已删除（existsSync 复核）', 'existsSync=' + stillThere + ' path=' + tmp);
  }
}
hasTeeth('G computeCount 唯一实现（复制第二份即翻红）',
  (src) => (src.match(/function computeCount\(/g) || []).length === 1 && /__internals/.test(src),
  WB, WB + '\nfunction computeCount() { return {}; }\n');

// ============================================================
console.log('\n============================================');
console.log('  v2.16 M1-a workbench 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
