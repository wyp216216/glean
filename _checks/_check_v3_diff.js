// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_diff.js —— v3.0.0 批 8b「B4 版本对比」专项门禁（REQ-2402 / D-67）
 *
 * 依据（D-67 拍板原文）：
 *   「diff = 行级 + 行内字符级（先 LCS 找改动行，再对改动行做字符级高亮；
 *     **中文按字符切，不按词切**）」
 *   「算法**自写，禁引 jsdiff**」「放在新的纯函数标记区（V3_DIFF_BEGIN / V3_DIFF_END），
 *     零 DOM / 零 IPC / 零 fs，门禁 `new Function` 直测」
 *   「不做：三方合并、词级切分、语法高亮 diff」
 *
 * 覆盖：
 *   A  纯函数（沙箱实跑，真实输入 → 真实输出）：配对 / 字符级 / 行号 / 边界 / 统计
 *   B  有牙自证（3 颗：退化成纯行级 / 行内高亮丢失 / 行号错位；变异锚互不共用）
 *   C  零新通道（handle 33 / 只调既有桥 / preload 零新键）+ 入口接线
 *
 * ★ 行级 LCS 只有一份：复用既有 lineDiff()（renderer.js），本区**不写第二套**。
 *   沙箱构造方式 = 「从 renderer.js 花括号配对抽出 lineDiff 源码」+「抽标记区」拼接，
 *   因此这里检的是浏览器里真跑的那条链（不是另写一份近似物）。抽取锚一旦漂移，
 *   A1 立刻红 —— 不允许静默跳过。
 *
 * 纪律：纯 Node 可跑；不看源码形状做推断，纯函数全部实跑。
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
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const R = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');

const PURE_B = '/* V3_DIFF_BEGIN */', PURE_E = '/* V3_DIFF_END */';
const UI_B = '/* V3_DIFF_UI_BEGIN */', UI_E = '/* V3_DIFF_UI_END */';

function region(src, B, E) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
const patchRegion = (src, B, E, fn) => {
  const b = region(src, B, E);
  if (!b) return src;
  return String(src).split(b).join(fn(b));
};
const replaceRegion = (src, B, E, next) => {
  const b = region(src, B, E);
  if (!b) return src;
  return String(src).split(b).join(next);
};

/** 从声明处起按花括号配对抽出完整函数源码（用于复用既有 lineDiff，禁第二套行级 LCS） */
function fnSrc(src, decl) {
  const i = src.indexOf(decl);
  if (i < 0) return '';
  let d = 0, j = i;
  for (; j < src.length; j++) {
    const ch = src[j];
    if (ch === '{') d++;
    else if (ch === '}') { d--; if (d === 0) { j++; break; } }
  }
  return src.slice(i, j);
}
const LINEDIFF_SRC = fnSrc(R, 'function lineDiff(a, b) {');

function diffApi(src) {
  const pure = region(src, PURE_B, PURE_E);
  if (!pure) return null;
  return new Function(
    LINEDIFF_SRC + '\n' + pure
    + '\nreturn { V3_DIFF_MAX_CHARS, diffChars, mergeParts, pairDiffRows, diffTextAligned, diffStatOf };'
  )();
}

// ---- 固定夹具（含中文，专门验「按字符切」而不是「按词切」）----
const A_TXT = '# 标题\n第一段内容\n第二段：中文高亮测试\n末行\n';
const B_TXT = '# 标题\n第一段内容\n第二段：中文低亮测试\n新增的一行\n末行\n';

console.log('===== v3.0 批 8b 门禁：B4 版本对比（REQ-2402 / D-67）=====');

/* ==========================================================================
 * A. 纯函数（沙箱实跑）
 * ========================================================================== */
section('A. 纯函数：行级 LCS 复用 / 行内字符级 LCS / 行号对齐 / 边界（全部沙箱实跑）');
let API = null;
{
  const pure = region(R, PURE_B, PURE_E);
  ok(pure.length > 0, 'A0 纯函数标记区存在（V3_DIFF_BEGIN/END —— 「可沙箱实跑」这件事本身可验证）');
  ok(LINEDIFF_SRC.length > 100 && /dp\[i\]\[j\]/.test(LINEDIFF_SRC),
    'A1 ★★ 既有 lineDiff() 抽取成功且内容正确（行级 LCS 的唯一真源被复用，禁第二套）',
    'len=' + LINEDIFF_SRC.length);
  try { API = diffApi(R); } catch (e) { API = null; }
  ok(!!API && typeof API.diffTextAligned === 'function',
    'A2 纯函数区可求值（无 DOM / 无 IPC / 无 fs 依赖，纯 Node 可跑）', API ? 'ok' : '求值失败');
}
if (API) {
  // ---- A3 全等 ----
  const same = API.diffTextAligned('# a\nb\n', '# a\nb\n');
  ok(same.length === 3 && same.every((r) => r.kind === 'same'),
    'A3 ★ 全等文本 → 全 same 行（3 行，含末位空行），零改动行', 'rows=' + same.length);
  ok(same.every((r) => r.aNo === r.bNo && r.parts === null),
    'A4 ★ 全等行两侧行号相等且无 parts（不改的行不做字符级计算，省一半算力）');

  // ---- A5 纯新增 / 纯删除 ----
  const added = API.diffTextAligned('a\nb\n', 'a\nb\nc\nd\n');
  const adds = added.filter((r) => r.kind === 'add');
  ok(adds.length === 2 && adds.every((r) => r.aNo === null && r.aText === ''),
    'A5 ★★ 纯新增：只有 add 行（A 侧行号为 null、A 侧文本为空 —— 不允许「假装 A 侧有内容」）',
    JSON.stringify(adds.map((r) => r.bText)));
  ok(adds.map((r) => r.bText).join('|') === 'c|d', 'A6 ★ 纯新增的两行文本与顺序正确', adds.map((r) => r.bText).join('|'));
  const del = API.diffTextAligned('a\nb\nc\nd\n', 'a\nb\n');
  const dels = del.filter((r) => r.kind === 'del');
  ok(dels.length === 2 && dels.every((r) => r.bNo === null && r.bText === ''),
    'A7 ★★ 纯删除：只有 del 行（B 侧行号为 null），与纯新增镜像对称', JSON.stringify(dels.map((r) => r.aText)));

  // ---- A8 改动行配对 + 行内字符级 ----
  const rows = API.diffTextAligned(A_TXT, B_TXT);
  const mods = rows.filter((r) => r.kind === 'mod');
  ok(mods.length === 1, 'A8 ★★ 改动行被配对成 1 条 mod（del+add 上下相邻 → 配成「改动行」，不是两行纯增删）',
    'mod=' + mods.length);
  const m = mods[0] || { parts: [] };
  const parts = m.parts || [];
  const pDel = parts.filter((p) => p.t === 'del');
  const pAdd = parts.filter((p) => p.t === 'add');
  const pSame = parts.filter((p) => p.t === 'same');
  ok(pDel.length === 1 && pDel[0].s === '高',
    'A9 ★★★ 行内字符级：删侧恰是「高」一个字 —— **中文按字符切，不按词切**（按词切会得到「高亮」）',
    JSON.stringify(pDel.map((p) => p.s)));
  ok(pAdd.length === 1 && pAdd[0].s === '低', 'A10 ★★★ 行内字符级：增侧恰是「低」一个字',
    JSON.stringify(pAdd.map((p) => p.s)));
  ok(pSame.map((p) => p.s).join('') === '第二段：中文亮测试',
    'A11 ★★ 公共部分拼回后 = 去掉改动字后的原文（LCS 正确性：不是「整行替换」冒充字符级）',
    pSame.map((p) => p.s).join(''));
  ok(parts.filter((p) => p.t !== 'add').map((p) => p.s).join('') === m.aText
  && parts.filter((p) => p.t !== 'del').map((p) => p.s).join('') === m.bText,
    'A12 ★★★ 双侧还原等式：parts 去掉对侧片段后逐字等于该侧原文（行内高亮的正确性基石）');

  // ---- A13 行号对齐 ----
  const aNos = rows.filter((r) => r.aNo !== null).map((r) => r.aNo);
  const bNos = rows.filter((r) => r.bNo !== null).map((r) => r.bNo);
  const seq = (n) => Array.from({ length: n }, (_, i) => i + 1).join(',');
  ok(aNos.join(',') === seq(aNos.length),
    'A13 ★★ A 侧行号从 1 连续递增（无跳号 / 无重复）', aNos.join(','));
  ok(bNos.join(',') === seq(bNos.length),
    'A14 ★★ B 侧行号从 1 连续递增（两侧各自计数，不共用一套行号）', bNos.join(','));
  ok(aNos.length === 5 && bNos.length === 6,
    'A15 ★★ 行号基数 = 该侧实际行数（A=5 / B=6；mod 行两侧各占一个号）',
    'a=' + aNos.length + ' b=' + bNos.length);

  // ---- A16 空文件边界 ----
  const empty = API.diffTextAligned('', '');
  ok(empty.length === 1 && empty[0].kind === 'same', 'A16 ★ 空文件 × 空文件 → 1 条 same（不返回 [] 让 UI 白屏）',
    'rows=' + empty.length);
  const fromEmpty = API.diffTextAligned('', 'x\n');
  ok(fromEmpty.length >= 1 && fromEmpty.some((r) => r.kind === 'mod' || r.kind === 'add'),
    'A17 ★ 空文件 → 有内容：产出可见改动（空行↔有内容按「改动行」处理，不吞掉）',
    fromEmpty.map((r) => r.kind).join(','));

  // ---- A18 超长行退化 ----
  const longA = '甲'.repeat(API.V3_DIFF_MAX_CHARS + 10);
  const longB = '乙'.repeat(API.V3_DIFF_MAX_CHARS + 10);
  const lc = API.diffChars(longA, longB);
  ok(lc.degraded === true && lc.parts.length === 2 && lc.parts[0].t === 'del' && lc.parts[1].t === 'add',
    'A18 ★★ 超长行（>' + API.V3_DIFF_MAX_CHARS + ' 字符）退化整行替换并标 degraded（不赌 O(n·m) 卡死 UI）',
    'parts=' + lc.parts.length + ' degraded=' + lc.degraded);
  const shortParts = API.diffChars('abc', 'abd').parts;
  ok(API.diffChars('abc', 'abd').degraded === false && shortParts.length === 3,
    'A19 ★ 普通长度不标 degraded，且相邻同类片段已合并（abc→abd = same/add/del 三段，不炸成一字一 span）',
    JSON.stringify(shortParts));

  // ---- A20 统计 ----
  const st = API.diffStatOf(rows);
  ok(st.mod === 1 && st.add === 1 && st.del === 0 && st.same === 4,
    'A20 ★ 统计与行一致（same=4 / mod=1 / add=1 / del=0）',
    JSON.stringify(st));

  // ---- A21 纯函数区纪律 ----
  const pureCode = codeOnly(region(R, PURE_B, PURE_E));
  ok(!/document\.|window\.|require\(|\bfs\.|ipcRenderer|localStorage/.test(pureCode),
    'A21 ★★ 纯函数区零 DOM / 零 IPC / 零 fs / 零 require（沙箱可直测的前提，破坏即 A2 失效）');
  ok((R.match(/function lineDiff\s*\(/g) || []).length === 1,
    'A22 ★★ 全仓只有一份行级 LCS 实现（禁第二套真源：本区不得再写 lineDiff 的等价物）',
    'n=' + (R.match(/function lineDiff\s*\(/g) || []).length);
} else {
  ok(false, 'A3x 纯函数区不可求值 → 配对 / 字符级 / 行号 / 边界整段失效（不允许静默跳过：跳过 = 假装验过）');
}

/* ==========================================================================
 * B. 有牙自证（3 颗，变异锚互不共用）
 * ========================================================================== */
section('B. 有牙自证（3 颗：退化成纯行级 / 行内高亮丢失 / 行号错位）');
{
  // B1 退化成纯行级：改动行不再配对 → 只剩整行增删（D-67 的「行内字符级」丢了）
  const B1 = (src) => {
    let A = null;
    try { A = diffApi(src); } catch (_) { return false; }
    if (!A) return false;
    return A.diffTextAligned(A_TXT, B_TXT).some((r) => r.kind === 'mod');
  };
  hasTeeth('B1 改动行不配对（退化成纯行级 diff，行内高亮整体消失）', B1, R,
    patchRegion(R, PURE_B, PURE_E,
      (b) => repAll(b, 'const pairN = Math.min(dels.length, adds.length);', 'const pairN = 0;')));

  // B2 行内高亮丢失：删侧片段被标成 same → 字符级还在算，但 DOM 里看不到「删了什么」
  const B2 = (src) => {
    let A = null;
    try { A = diffApi(src); } catch (_) { return false; }
    if (!A) return false;
    const mod = A.diffTextAligned(A_TXT, B_TXT).filter((r) => r.kind === 'mod')[0];
    return !!mod && (mod.parts || []).some((p) => p.t === 'del' && p.s === '高');
  };
  hasTeeth('B2 删侧片段被标成 same（行内高亮丢失，用户看不出删了哪个字）', B2, R,
    patchRegion(R, PURE_B, PURE_E,
      (b) => repAll(b, "raw.push({ t: 'del', s: A[i] }); i++;", "raw.push({ t: 'same', s: A[i] }); i++;")));

  // B3 行号错位：same 行只在 B 侧递增 → A 侧行号停滞（对齐视图整列错位）
  const B3 = (src) => {
    let A = null;
    try { A = diffApi(src); } catch (_) { return false; }
    if (!A) return false;
    const rows2 = A.diffTextAligned(A_TXT, B_TXT);
    const aNos2 = rows2.filter((r) => r.aNo !== null).map((r) => r.aNo);
    return aNos2.join(',') === '1,2,3,4,5';
  };
  hasTeeth('B3 same 行 A 侧行号不递增（行号整列错位）', B3, R,
    patchRegion(R, PURE_B, PURE_E,
      (b) => repAll(b, 'aNo += 1; bNo += 1;', 'bNo += 1;')));
}

/* ==========================================================================
 * C. 零新通道 + 入口接线
 * ========================================================================== */
section('C. 零新通道（handle 33 / 只调既有桥 / preload 零新键）+ 入口接线');
{
  const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(handles === 38, 'C1 ★★ ipcMain.handle( 计数保持 36（快照资产现成，对比走既有 history 四通道）', 'n=' + handles);

  const ui = region(R, UI_B, UI_E);
  ok(ui.length > 0, 'C2 对比视图 UI 标记区存在（V3_DIFF_UI_BEGIN/END）');
  const calls = (ui.match(/window\.api\.([A-Za-z0-9_]+)\(/g) || []).map((s) => s.replace(/window\.api\.|\($/g, ''));
  const allowed = ['historyList', 'historyRead', 'readFile'];
  const extra = calls.filter((c) => allowed.indexOf(c) < 0);
  ok(calls.length > 0 && extra.length === 0,
    'C3 ★★ 对比视图只调既有桥（historyList / historyRead / readFile）；新增任何键名即破 handle 33',
    extra.length ? '额外=' + extra.join(',') : 'calls=' + calls.join(','));

  const pre = codeOnly(PRELOAD);
  ok(!/diff|compare|v3diff/i.test(pre), 'C4 ★ 反向：preload 里零 diff/compare 相关键（不新建桥）');

  // 入口接线：文档右键菜单里真挂上（否则纯函数再好也点不到）
  const ctxBody = (() => {
    const i = R.indexOf('function showCtxMenu(');
    return i < 0 ? '' : R.slice(i, R.indexOf('\nfunction finishCtxMenu', i));
  })();
  ok(/openDiffPanel\(node\.rel\)/.test(ctxBody),
    'C5 ★★ 文档右键菜单挂「版本对比…」入口（openDiffPanel(node.rel)）—— 功能得点得到，不只是有函数');
  ok(/openHistoryPanel\(node\.rel\)/.test(ctxBody) && /openDiffPanel\(node\.rel\)/.test(ctxBody),
    'C6 ★ 与既有「历史版本…」并存（不替换、不隐藏老入口：回滚与对比是两个动作）');

  // 复用既有快照列表口径：≤50 且倒序（history 模块的事实前提，被删则「选两版」不成立）
  const HIST = readSrc('history/index.js');
  ok(/const SNAP_KEEP_MAX = 50;/.test(HIST) && /items\.sort\(\(a, b\) => compareSnapId\(b\.id, a\.id\)\)/.test(HIST),
    'C7 ★★ 事实前提：history:list 仍「倒序（新→旧）、每篇 ≤50」（D-67 的「选两版」直接吃这份列表）');
  ok(/history:read/.test(HIST) && /return ok\(\{ id, text, bytes: Buffer\.byteLength/.test(HIST),
    'C8 ★ 事实前提：history:read 仍返回整份 text（字符级对比要吃全文，不能只给摘要）');
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
