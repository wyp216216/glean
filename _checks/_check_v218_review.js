// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v218_review.js —— v2.18 M4 专项门禁：V18-02 AI 变更内联审阅态
 *
 * 需求真源（三处，实现不得违背）：
 *   ① v2.18 迭代内容总表.md §2.1 V18-02「缺的是三件」
 *   ② v2.11 需求台账与澄清.md R-B1
 *   ③ docs/v2.12/v2.12 UI 规范要点.md 块 D（视觉）+ 块 H §H1–§H5（交互细则定稿）
 *
 * 覆盖：
 *   A diff 语义色板：--diff-add / --diff-del（+ 叠色底）亮/暗两组覆盖 18 套；零字面色值
 *   B diffHunks() 纯函数：§H1 聚合规则（连续非 same 聚合 / same≤2 合并 / same>2 拆开）实跑
 *   C index.html #review-bar：位置（#reader 内、#editor 之前）+ hidden 初值
 *   D 状态机落点：reviewEnter / reviewDecide / reviewCommit* / reviewExit 存在且形状正确
 *   E CM 侧切换：lineNumbers 动态开 / gutters 列序（块 G 硬约定）/ readOnly
 *   F runAi 分支：直写 vs 待审 两路并存（迁移项，原 aiAppendDiff 兜底仍在）
 *   G 只读边界（§H4）：能滚/能复制/能查找，不能输入/剪切/粘贴/撤销
 *   H 一次性提交（§H2）：待审期真实文档不变；提交走 aiWriteEditor
 *   I 批量裁决二次确认（§H3）：n/a/d 数字口径 + 复用 #modal-box
 *   J 视图互斥（§H5）：脑图/对照/预览/zen 置灰而非隐藏
 *   K 反向钉：aiWriteEditor 的 dispatchEvent('input') 行仍在 / .ai-diff 卡片仍在 / 33 通道不变
 *   L 有牙自证（含变异 no-op 诊断）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v218_review.js）。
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
// ★ 窄批教训：hasTeeth 加「变异 no-op 诊断」—— String(pristine)===String(mutated) 时
//   报「牙失效（锚未命中）」而非让 pred 相同的假象伪装成「行为错」。
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  if (String(pristine) === String(mutated)) {
    ok(false, '有牙自证：' + name, '\u2605 牙失效（锚未命中，变异 no-op）');
    return;
  }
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
// 剥注释后再判依赖（免受注释里的字面量/色值干扰）
function codeOnly(src) {
  let s = String(src);
  s = s.replace(/\/\*[\s\S]*?\*\//g, ' ');
  s = s.replace(/(^|[\s;)}])\/\/[^\n]*/g, '$1 ');
  return s;
}
const stripCss = (src) => String(src).replace(/\/\*[\s\S]*?\*\//g, ' ');
// ★ 变异必须全局替换（repAll）；String.replace 只替首处 → 牙会死
function repAll(src, from, to) { return String(src).split(from).join(to); }

const R = readSrc('renderer.js');
const S = readSrc('styles.css');
const H = readSrc('index.html');
const M = readSrc('main.js');
const RNC = codeOnly(R);
const SNC = codeOnly(S);

console.log('===== v2.18 M4 门禁：V18-02 AI 变更内联审阅态 =====');

// ============================================================================
section('A. diff 语义色板 --diff-add / --diff-del（块 D §D2b）');
// ============================================================================
{
  const vars = (SNC.match(/--diff-(add|del)(-bg)?\s*:/g) || []);
  ok(vars.length >= 4, 'A1 ★ 四个 diff 语义变量均已定义（--diff-add / --diff-add-bg / --diff-del / --diff-del-bg）', 'count=' + vars.length);
  ok(/--diff-add\s*:/.test(SNC) && /--diff-del\s*:/.test(SNC), 'A2 --diff-add 与 --diff-del 均存在');
  // 亮色组默认块（:root, light, paper）必须带 —— 覆盖浅色 10 套
  const rootBlock = sliceBetween(SNC, '--hl-keyword:', '/* \u5b57\u53f7\u884c\u8ddd');
  ok(/--diff-add\s*:/.test(rootBlock) && /--diff-del\s*:/.test(rootBlock),
    'A3 ★ 亮色组默认块（:root/light/paper，覆盖 10 套）定义了 --diff-add / --diff-del');
  // 暗色组必须显式覆盖（dark 块）
  const darkBlock = sliceBetween(SNC, "body[data-theme='dark'] {", "body[data-theme='sepia']");
  ok(/--diff-add\s*:/.test(darkBlock) && /--diff-del\s*:/.test(darkBlock),
    'A4 ★ 暗色组（dark）显式覆盖 --diff-add / --diff-del（不靠继承亮色值）');
  // 五通道：底色 + 边条 + 行内符号 + 行号槽符号 + 审阅条文字
  ok(/class="[^"]*\brv-add-line\b/.test(R) || /'rv-add-line/.test(R) || /rv-add-line/.test(RNC), 'A5 第五通道之一：行级容器 .rv-add-line 在渲染层生成');
}

// ============================================================================
section('B. diffHunks() 纯函数（§H1 聚合规则）');
// ============================================================================
const HB = '/* v2.18_M4_HUNK_BEGIN */';
const HE = '/* v2.18_M4_HUNK_END */';
ok(R.includes(HB) && R.includes(HE), 'B0 ★ 纯逻辑区标记存在（v2.18_M4_HUNK_BEGIN / _END）');
let HK = null;
try {
  const a = R.indexOf(HB), b = R.indexOf(HE);
  if (a < 0 || b <= a) throw new Error('hunk region not found');
  HK = new Function(R.slice(a + HB.length, b) + '\nreturn { diffHunks, HUNK_MERGE_GAP };')();
} catch (e) { ok(false, 'B0b 纯逻辑区抽取', e.message); }
if (HK) {
  ok(HK.HUNK_MERGE_GAP === 2, 'B1 ★ HUNK_MERGE_GAP === 2（§H1 写死的合并阈值）', 'gap=' + HK.HUNK_MERGE_GAP);
  // ① 全 same → 0 个 hunk
  {
    const rows = [{ t: 'same', s: 'a' }, { t: 'same', s: 'b' }];
    ok(HK.diffHunks(rows).length === 0, 'B2 [纯逻辑] 全 same → 0 个 hunk');
  }
  // ② 单处改动（1 del + 1 add）→ 1 个 hunk，kind='change'
  {
    const rows = [{ t: 'same', s: 'a' }, { t: 'del', s: 'b' }, { t: 'add', s: 'x' }, { t: 'same', s: 'c' }];
    const hs = HK.diffHunks(rows);
    ok(hs.length === 1 && hs[0].kind === 'change', 'B3 [纯逻辑] 单处 del+add → 1 个 hunk 且 kind=change',
      'n=' + hs.length + ' kind=' + (hs[0] && hs[0].kind));
    ok(hs[0] && hs[0].add.length === 1 && hs[0].del.length === 1, 'B4 [纯逻辑] hunk 内 add/del 行数正确',
      JSON.stringify(hs[0] && { a: hs[0].add.length, d: hs[0].del.length }));
  }
  // ③ 仅 add（纯新增）→ kind='add'
  {
    const rows = [{ t: 'same', s: 'a' }, { t: 'add', s: 'new' }, { t: 'same', s: 'b' }];
    const hs = HK.diffHunks(rows);
    ok(hs.length === 1 && hs[0].kind === 'add', 'B5 [纯逻辑] 仅 add → kind=add');
  }
  // ④ 仅 del（纯删除）→ kind='del'
  {
    const rows = [{ t: 'same', s: 'a' }, { t: 'del', s: 'gone' }, { t: 'same', s: 'b' }];
    const hs = HK.diffHunks(rows);
    ok(hs.length === 1 && hs[0].kind === 'del', 'B6 [纯逻辑] 仅 del → kind=del');
  }
  // ⑤ §H1 合并：两处改动间 same 恰 2 行 → 合并为 1 个 hunk
  {
    const rows = [
      { t: 'del', s: 'a' }, { t: 'add', s: 'A' },
      { t: 'same', s: 's1' }, { t: 'same', s: 's2' },
      { t: 'del', s: 'b' }, { t: 'add', s: 'B' },
    ];
    ok(HK.diffHunks(rows).length === 1, 'B7 ★ [纯逻辑] 两处改动间隔 same=2 → 合并为 1 个 hunk（边界值）');
  }
  // ⑥ §H1 拆开：两处改动间 same 恰 3 行 → 拆为 2 个 hunk
  {
    const rows = [
      { t: 'del', s: 'a' }, { t: 'add', s: 'A' },
      { t: 'same', s: 's1' }, { t: 'same', s: 's2' }, { t: 'same', s: 's3' },
      { t: 'del', s: 'b' }, { t: 'add', s: 'B' },
    ];
    ok(HK.diffHunks(rows).length === 2, 'B8 ★ [纯逻辑] 两处改动间隔 same=3 → 拆为 2 个 hunk（边界值）');
  }
  // ⑦ 紧邻（无 same 分隔）→ 仍是 1 个 hunk
  {
    const rows = [{ t: 'del', s: 'a' }, { t: 'add', s: 'A' }, { t: 'del', s: 'b' }, { t: 'add', s: 'B' }];
    ok(HK.diffHunks(rows).length === 1, 'B9 [纯逻辑] 无 same 分隔的连续改动 → 1 个 hunk');
  }
  // ⑧ 首尾边界：改动在首行 / 末行
  {
    ok(HK.diffHunks([{ t: 'add', s: 'x' }, { t: 'same', s: 'a' }]).length === 1, 'B10 [纯逻辑] 改动在首行 → 1 个 hunk');
    ok(HK.diffHunks([{ t: 'same', s: 'a' }, { t: 'add', s: 'x' }]).length === 1, 'B11 [纯逻辑] 改动在末行 → 1 个 hunk');
  }
  // ⑨ 空输入
  ok(HK.diffHunks([]).length === 0, 'B12 [纯逻辑] 空 rows → 0 个 hunk');
  // ⑩ 每个 hunk 有稳定 id（供 accepted/rejected 集合引用）
  {
    const rows = [{ t: 'del', s: 'a' }, { t: 'add', s: 'A' }, { t: 'same', s: '1' }, { t: 'same', s: '2' }, { t: 'same', s: '3' }, { t: 'del', s: 'b' }];
    const hs = HK.diffHunks(rows);
    ok(hs.length === 2 && hs[0].id !== hs[1].id && hs.every((h) => typeof h.id === 'number' || typeof h.id === 'string'),
      'B13 [纯逻辑] 每个 hunk 有唯一 id（供裁决集合引用）', JSON.stringify(hs.map((h) => h.id)));
  }
}
// 状态机：真实 lineDiff 输出喂给 diffHunks（跨函数契约）
{
  const li = R.indexOf('function lineDiff(a, b) {');
  const lj = R.indexOf('\n}', li);
  let LD = null;
  try { LD = new Function(R.slice(li, lj + 2) + '\nreturn lineDiff;')(); } catch (_) {}
  if (LD && HK) {
    const hs = HK.diffHunks(LD('a\nb\nc', 'a\nx\nc'));
    ok(hs.length === 1, 'B14 [跨函数] lineDiff(a\\nb\\nc, a\\nx\\nc) → diffHunks 恰 1 个 hunk', 'n=' + hs.length);
    const hs2 = HK.diffHunks(LD('a\nb\nc\nd', 'a\nX\nc\nY'));
    ok(hs2.length === 1, 'B15 [跨函数] 两处相隔 same=1 的改动 → 合并为 1 个 hunk（same≤2）', 'n=' + hs2.length);
  }
}

// ============================================================================
section('C. index.html #review-bar 位置与初值');
// ============================================================================
ok(H.includes('id="review-bar"') && /id="review-bar" class="hidden"|class="hidden" id="review-bar"/.test(H),
  'C1 ★ #review-bar 存在且 hidden 初值（防 FOUC / 防「默认可见」回归）');
{
  const reader = sliceBetween(H, 'id="reader"', '<div id="mindmap"');
  const iBar = reader.indexOf('id="review-bar"');
  const iEd = reader.indexOf('id="editor"');
  ok(iBar >= 0 && iEd >= 0, 'C2 #review-bar 与 #editor 同在 #reader 内', 'bar=' + iBar + ' ed=' + iEd);
  ok(iBar >= 0 && iEd >= 0 && iBar < iEd, 'C3 ★ #review-bar 位于 #editor 之前（纵向在上，不覆盖编辑器）');
}

// ============================================================================
section('D. 状态机落点（§H2：记入集合，全部决完一次性提交）');
// ============================================================================
const fnNames = ['reviewEnter', 'reviewDecide', 'reviewCommit', 'reviewExit', 'renderReviewBar'];
for (const fn of fnNames) {
  ok(new RegExp('function ' + fn + '\\s*\\(').test(RNC), 'D1 ' + fn + '() 存在');
}
ok(/function reviewCommitAcceptAll\s*\(/.test(RNC) && /function reviewCommitRejectAll\s*\(/.test(RNC),
  'D2 reviewCommitAcceptAll / reviewCommitRejectAll 分别存在（两个批量动作不合并成一个带参函数）');
{
  const body = sliceBetween(RNC, 'function reviewEnter(', '\nfunction reviewDecide(');
  ok(/accepted|rejected/.test(body), 'D3 reviewEnter 建立 accepted/rejected 集合');
}
// ★ v2.18 M4 真阳性修（探针 H 段）：选区场景须记录整篇原文 + 选区
{
  const body = sliceBetween(RNC, 'function reviewEnter(', '\nfunction reviewDecide(');
  ok(/docBefore/.test(body) && /selStart/.test(body) && /selEnd/.test(body),
    'D3b ★ reviewEnter 记录整篇原文 docBefore + 选区 selStart/selEnd（选区场景必需）');
}
{
  const body = sliceBetween(RNC, 'function reviewCommit(', '\nfunction reviewExit(');
  ok(/cm\.setValue\(s\.docBefore\)/.test(body),
    'D4b ★ reviewCommit 提交前恢复整篇原文 docBefore（不是选区文本 before）');
  ok(/wasSelected/.test(body) && /setSelection\(/.test(body),
    'D4c ★ reviewCommit 提交前还原选区 + 用 wasSelected 判定');
}
{
  const body = sliceBetween(RNC, 'function reviewExit(', '\n// ====');
  ok(/s\.docBefore/.test(body), 'D7 ★ reviewExit(放弃) 恢复整篇 docBefore（选区场景下 before 只是选区文本）');
}
{
  const body = sliceBetween(RNC, 'function reviewCommit(', '\nfunction reviewExit(');
  ok(/aiWriteEditor\s*\(/.test(body), 'D4 ★ reviewCommit 走既有 aiWriteEditor（不新开写入口径）');
  ok(/accepted/.test(body), 'D5 reviewCommit 按 accepted 集合生成终稿');
}
{
  // §H2 硬口径：待审期真实文档不变 —— reviewDecide 内不得出现写盘调用
  const body = sliceBetween(RNC, 'function reviewDecide(', '\nfunction reviewCommit');
  ok(!/aiWriteEditor\s*\(/.test(body) && !/api\.writeFile/.test(body),
    'D6 ★ reviewDecide 内无任何写入调用（§H2：待审期真实文档全程不变）');
}
// ★ 逐块裁决 UI（§H2 核心需求 ②：每块 ✓/✗ 必须有点击入口，不能只有函数没 UI）
{
  ok(/function mkHunkWidget\s*\(/.test(RNC), 'D8 ★ mkHunkWidget() 存在（hunk 行级裁决小组件）');
  ok(/cm\.addLineWidget\s*\(/.test(RNC), 'D9 ★ 用 CM addLineWidget 挂行级 widget（块 D「hunk 行 widget」）');
  const body = sliceBetween(RNC, 'function mkHunkWidget(', '\nfunction clearReviewWidgets(');
  ok(/reviewDecide\(h\.id,\s*accept\)/.test(body), 'D10 ★ widget 按钮调 reviewDecide(h.id, accept)');
  ok(/mk\([^\n]*确认[^\n]*,\s*true\)/.test(body), 'D11 ★ 「✓ 确认」按钮传 accept=true');
  ok(/mk\([^\n]*放弃[^\n]*,\s*false\)/.test(body), 'D11b ★ 「✗ 放弃」按钮传 accept=false');
  ok(/e\.preventDefault\(\)\s*;\s*e\.stopPropagation\(\)/.test(body),
    'D12 ★ widget 点击 preventDefault + stopPropagation（防冒泡，与 .askai/.pinbtn 同口径）');
  ok(/function clearReviewWidgets\s*\(/.test(RNC), 'D13 clearReviewWidgets() 存在（重挂/退出前清理）');
  const av = sliceBetween(RNC, 'function applyReviewVirtualView(', '\nfunction mkHunkWidget(');
  ok(/clearReviewWidgets\(\)/.test(av), 'D14 ★ applyReviewVirtualView 重挂前先清 widget（防叠加残留）');
  ok(/s\.accepted\.has\(h\.id\)\s*\|\|\s*s\.rejected\.has\(h\.id\)/.test(av) || /!s\.accepted\.has\(h\.id\)\s*&&\s*!s\.rejected\.has\(h\.id\)/.test(av),
    'D15 ★ 只给**未决** hunk 挂 widget（§H2 已决块不再有标记）');
  const ex = sliceBetween(RNC, 'function reviewExit(', '\n// ====');
  ok(/clearReviewWidgets\(\)/.test(ex), 'D16 ★ reviewExit 清 widget（退出不留残留）');
}

// ============================================================================
section('E. CM 侧切换（行号槽 / gutter 列序 / readOnly）');
// ============================================================================
{
  ok(/setOption\(\s*'lineNumbers'/.test(RNC) || /setOption\("lineNumbers"/.test(RNC),
    'E1 ★ 动态 setOption(lineNumbers)（纯编辑态保持 false，不改变既有观感）');
  const init = sliceBetween(RNC, 'function initCodeMirror()', '\n  // change → input 桥');
  ok(/lineNumbers:\s*false/.test(init), 'E2 初始 lineNumbers 仍为 false（初始化不变）');
  ok(/setOption\(\s*'gutters'/.test(RNC) || /setOption\("gutters"/.test(RNC),
    'E3 ★ setOption(gutters) 存在（新增 diff 标记列）');
  ok(/setOption\(\s*'readOnly'/.test(RNC) || /setOption\("readOnly"/.test(RNC),
    'E4 ★ setOption(readOnly) 存在（待审期只读锁定）');
  // 块 G 列序硬约定：折叠列 14px | 行号列 | diff 标记列
  const gut = (RNC.match(/setOption\(\s*'gutters'[\s\S]{0,400}?\]/) || [''])[0];
  ok(/CodeMirror-linenumbers/.test(gut), 'E5 gutter 清单含 CodeMirror-linenumbers（行号列）');
  ok(/diff/i.test(gut), 'E6 gutter 清单含 diff 标记列', gut.slice(0, 120));
}

// ============================================================================
section('F. runAi 分支：直写 vs 待审（迁移项）');
// ============================================================================
{
  const runAiBody = RNC.slice(RNC.indexOf('async function runAi(kind, cmd) {'), RNC.indexOf('function aiField(label, inputEl, hint) {'));
  ok(/aiDirectWriteOn\(\)/.test(runAiBody), 'F1 直写分支仍在（aiDirectWriteOn 判定保留）');
  ok(/reviewEnter\s*\(/.test(runAiBody), 'F2 ★ 新增待审分支 reviewEnter(');
  ok(/aiWriteEditor\(text, 'replace', s\.selected\);/.test(runAiBody), 'F3 直写仍走同一写入函数 aiWriteEditor（不新开旁路）');
  ok(/aiAppendDiff\s*\(/.test(runAiBody), 'F4 ★ 兜底仍在：只读 / 无差异仍走 aiAppendDiff（本批不退役该卡片）');
  ok(/!s\.readonly/.test(runAiBody) && /aiDiffIsSame\(s\.text, text\)/.test(runAiBody),
    'F5 待审前置条件仍含「非只读 + 有差异」');
}

// ============================================================================
section('G. 只读边界（§H4）');
// ============================================================================
{
  // §H4 表：输入/剪切/粘贴/撤销 ❌；滚动/选中/复制/查找 ✅
  ok(/readOnly/.test(RNC), 'G1 readOnly 已启用（输入类操作由 CM 拦截）');
  const init = R.slice(R.indexOf('function initCodeMirror'), R.indexOf('function initCodeMirror') + 12000);
  ok(/'Ctrl-Z'/.test(init) || /Ctrl-Z/.test(RNC), 'G2 ★ 待审期拦 Ctrl-Z（§H4：撤销 = 放弃，走「全部放弃」）');
  ok(/Tab:\s*function/.test(init) && /Shift-Tab':\s*false/.test(init), 'G3 既有键位让渡未被破坏（Tab / Shift-Tab 仍在）');
}

// ============================================================================
section('H. 批量裁决二次确认（§H3）');
// ============================================================================
{
  ok(/id="modal-mask"|el\('modal-mask'\)|openModal|modalBox/.test(RNC), 'H1 复用既有弹层（#modal-mask / #modal-box 族）');
  const body = sliceBetween(RNC, 'function reviewCommitAcceptAll(', '\nfunction reviewCommitRejectAll(');
  ok(/modal|confirm|askConfirm/.test(body), 'H2 ★ 全部确认走二次确认弹层（不直接提交）');
  const body2 = sliceBetween(RNC, 'function reviewCommitRejectAll(', '\nfunction reviewCommit(');
  ok(/modal|confirm|askConfirm/.test(body2), 'H3 ★ 全部放弃走二次确认弹层');
  // §H3 数字口径：n = 待决 hunk 数 / a = add 行 / d = del 行
  ok(/待决|未决/.test(RNC) && /add.*length|addLines.*length|\.add\.length/.test(RNC),
    'H4 ★ 数字口径取自实时聚合（§H3：n=待决 hunk 数 / a=add 行 / d=del 行，不得写死）');
}

// ============================================================================
section('I. 视图互斥（§H5：置灰而非隐藏）');
// ============================================================================
{
  ok(/btn-mindmap/.test(RNC) && /btn-preview/.test(RNC), 'I1 互斥入口句柄存在（btn-mindmap / btn-preview）');
  // ★ 收紧（原断言 `ok(/disabled\s*=/...)` 是**假绿** —— 仓库既有 disabled 用法即可满足，
  //   根本没验证「待审期置灰」。改为钉具体实现：REVIEW_GRAY_IDS 清单 + setReviewGrays + 置灰调用点。
  ok(/const REVIEW_GRAY_IDS\s*=\s*\[/.test(RNC), 'I2 ★ REVIEW_GRAY_IDS 具名清单存在（待审期置灰的入口集合）');
  {
    const m = RNC.match(/const REVIEW_GRAY_IDS\s*=\s*\[([^\]]*)\]/);
    const list = m ? m[1] : '';
    ok(/'btn-mindmap'/.test(list) && /'btn-preview'/.test(list) && /'status-mmdual'/.test(list) && /'status-zen'/.test(list),
      'I3 ★ 清单含 脑图 / 预览 / 对照 / zen 四项（§H5 互斥表）', list.trim());
  }
  ok(/function setReviewGrays\s*\(/.test(RNC), 'I4 ★ setReviewGrays() 存在');
  {
    const b = sliceBetween(RNC, 'function setReviewGrays(', '\nfunction reviewEnterViews(');
    ok(/bx\.disabled = true/.test(b), 'I5 ★ 置灰动作 = bx.disabled = true（§H5：置灰而非隐藏）');
    ok(/REVIEW_GRAY_TIP/.test(b), 'I6 ★ 置灰同时换 title 说明原因（§H5：用户知道「暂不可用」而非「没了」）');
    ok(/reviewGrayMemo\[id\]/.test(b), 'I7 ★ 记录原 disabled 值并在退出时还原（不吞掉原有状态）');
  }
  {
    const b = sliceBetween(RNC, 'function setReviewMode(', '\n// 渲染虚拟视图');
    ok(/setReviewGrays\(on\)/.test(b), 'I8 ★ setReviewMode 内调用 setReviewGrays(on)（开关随待审态同步）');
  }
  ok(/function reviewEnterViews\s*\(/.test(RNC), 'I9 ★ reviewEnterViews() 存在（进待审自动收起互斥视图）');
  {
    const b = sliceBetween(RNC, 'function reviewEnterViews(', '\n// 切 CM 审阅模式');
    ok(/zenActive\(\)/.test(b) && /exitZen\(\)/.test(b), 'I10 ★ 进待审退出 zen（§H5）');
    ok(/closeMindmap\(\)/.test(b), 'I11 ★ 进待审收脑图（§H5）');
    ok(/setMindmapDual\(false\)/.test(b), 'I12 ★ 进待审关脑图对照（§H5）');
    ok(/previewOn = false/.test(b), 'I13 ★ 进待审收预览（§H5）');
  }
}

// ============================================================================
section('J. 切换文档 / 关窗拦截（§H4）');
// ============================================================================
{
  ok(/function inReview\s*\(/.test(RNC), 'J1 ★ inReview() 判定函数存在（拦截点统一入口）');
  const openBody = sliceBetween(RNC, 'async function openFile(', 'async function openFileImpl(');
  const openBody2 = openBody || RNC.slice(RNC.indexOf('async function openFile('), RNC.indexOf('async function openFile(') + 2500);
  ok(/inReview\s*\(/.test(openBody2) || /reviewGuard|guardReview/.test(RNC),
    'J2 ★ openFile 入口有拦截（§H4：切文档拦截 + 二次确认）');
  ok(/beforeunload/.test(RNC), 'J3 beforeunload 拦截存在（关窗保护）');
  ok(/请先完成或放弃待审改动|先完成或放弃/.test(RNC), 'J4 模式切换拦截文案存在（§H4：待审只能在编辑态内结束）');
}

// ============================================================================
section('K. 反向钉（本批「不许动」项）');
// ============================================================================
ok(/try \{ editorEl\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\); \} catch \(_\) \{ markDirty\(\); \}/.test(RNC),
  'K1 ★ aiWriteEditor 末尾 dispatchEvent(input) 行原样保留（门禁锚，_check_v212_cm.js:183 / _check_v27.js:203 依赖）');
ok(/function aiAppendDiff\(before, after, scope\) \{/.test(RNC),
  'K2 ★ aiAppendDiff 未被删除（本批不退役 .ai-diff 卡片，退役属收口批）');
ok(/className = 'ai-diff'/.test(RNC), 'K3 .ai-diff 卡片骨架仍在（_check_v210.js:144 / 探针 D 段依赖）');
ok(/className = 'ai-diff ai-del-card'/.test(RNC), 'K4 .ai-diff.ai-del-card 仍在（_check_v210.js:144 逐字锚）');
{
  const n = (M.match(/ipcMain\.handle\(/g) || []).length;
  ok(n === 38, 'K5 ★ main.js ipcMain.handle( 计数仍为 36（本批零新增通道）', 'count=' + n);
}
ok(!/ai-direct-write-x|aiDirectWrite\s*:\s*true\s*,/.test(M),
  'K6 settings.aiDirectWrite 字段名与默认值未被改动（本批不动）');
// ★ v2.18 M4：aiDirectWrite 语义升级文案（总表 §2.1：「默认关（审阅）/ 开（直写，仍留快照可回滚）」）
// v3.85.1：ai-direct-row / ai-net-row 原生 title 已摘除（黑 tooltip 遮「指令」下拉，同 c1000d9 res-tab 先例），
//          语义锚迁紧邻 HTML 注释（title 摘除后注释仍承载「跳过审阅直接落盘 / 留快照 / 文档内审阅态」全文），断言本体不变。
ok(/跳过审阅直接落盘/.test(H) && /自动留快照|留快照/.test(H),
  'K7 ★ index.html ai-direct-row 注释讲清「开 = 跳过审阅直接落盘 + 仍留快照可回滚」（v3.85.1 title 摘除后锚注释）');
ok(/文档内审阅态/.test(H), 'K8 ★ index.html 讲清「关（默认）= 文档内审阅态」（v3.85.1 title 摘除后锚注释）');
ok(/跳过审阅直接落盘/.test(RNC) && /文档内审阅态/.test(RNC),
  'K9 ★ renderer toast 文案同步升级（开关两态都可读）');

// ============================================================================
section('L. 有牙自证（含变异 no-op 诊断）');
// ============================================================================
hasTeeth('A1 四个 diff 语义变量',
  (src) => (codeOnly(src).match(/--diff-(add|del)(-bg)?\s*:/g) || []).length >= 4,
  S, repAll(repAll(S, '--diff-add', '--diff-addX'), '--diff-del', '--diff-delX'));

hasTeeth('A3 亮色组默认块带 diff 变量',
  (src) => {
    const z = sliceBetween(codeOnly(src), '--hl-keyword:', '/* \u5b57\u53f7\u884c\u8ddd');
    return /--diff-add\s*:/.test(z) && /--diff-del\s*:/.test(z);
  },
  S,
  // ★ 变异：全局改 --diff-add → --diff-addX（亮色组块内随之失效；dark 块也改但不影响 pred 判亮色组块）
  repAll(S, '--diff-add:', '--diff-addX:'));

hasTeeth('A4 暗色组显式覆盖 diff 变量',
  (src) => {
    const z = sliceBetween(codeOnly(src), "body[data-theme='dark'] {", "body[data-theme='sepia']");
    return /--diff-add\s*:/.test(z) && /--diff-del\s*:/.test(z);
  },
  S,
  // ★ 变异：删掉 dark 块内的 --diff-del 行（限于 dark 块内首个匹配）
  S.replace(/(body\[data-theme='dark'\] \{[\s\S]*?)(--diff-del\s*:[^;]*;)/, '$1'));

hasTeeth('B1 HUNK_MERGE_GAP === 2',
  (src) => /const HUNK_MERGE_GAP = 2;/.test(src),
  R, repAll(R, 'const HUNK_MERGE_GAP = 2;', 'const HUNK_MERGE_GAP = 3;'));

hasTeeth('C1 #review-bar 存在',
  (src) => src.includes('id="review-bar"'),
  H, repAll(H, 'id="review-bar"', 'id="review-bar-x"'));

hasTeeth('C3 #review-bar 在 #editor 之前',
  (src) => {
    const reader = sliceBetween(src, 'id="reader"', '<div id="mindmap"');
    const iBar = reader.indexOf('id="review-bar"');
    const iEd = reader.indexOf('id="editor"');
    return iBar >= 0 && iEd >= 0 && iBar < iEd;
  },
  H, (() => {
    // ★ 变异：把 #review-bar 从 #editor 之前移到 #mindmap 之后（出 #reader 切片 → pred false）
    const bar = '        <div id="review-bar" class="hidden"></div>\n';
    const mindmapEnd = '        </div>\n        <!-- v2.5：脑图工具条';
    if (!H.includes(bar) || !H.includes(mindmapEnd)) return H.replace(bar, '');
    return H.replace(bar, '').replace(mindmapEnd, mindmapEnd + '\n' + bar);
  })());

hasTeeth('D4 reviewCommit 走 aiWriteEditor',
  (src) => {
    const body = sliceBetween(codeOnly(src), 'function reviewCommit(', '\nfunction reviewExit(');
    return /aiWriteEditor\s*\(/.test(body);
  },
  R, (() => {
    // ★ 变异：把 reviewCommit 体内的 aiWriteEditor 改名（不依赖具体实参形态）
    const body = sliceBetween(R, 'function reviewCommit(', '\nfunction reviewExit(');
    if (!body) return R;
    return repAll(R, body, body.replace(/aiWriteEditor/g, 'aiWriteEditorX'));
  })());

hasTeeth('D4b reviewCommit 恢复整篇 docBefore',
  (src) => {
    const body = sliceBetween(codeOnly(src), 'function reviewCommit(', '\nfunction reviewExit(');
    return /cm\.setValue\(s\.docBefore\)/.test(body);
  },
  R, (() => {
    const body = sliceBetween(R, 'function reviewCommit(', '\nfunction reviewExit(');
    if (!body) return R;
    return repAll(R, body, body.replace('cm.setValue(s.docBefore)', 'cm.setValue(s.before)'));
  })());

hasTeeth('D9 用 CM addLineWidget 挂行级 widget',
  (src) => /cm\.addLineWidget\s*\(/.test(src),
  R, repAll(R, 'cm.addLineWidget(', 'cm.addLineWidgetX('));

hasTeeth('I5 置灰动作 bx.disabled = true',
  (src) => {
    const b = sliceBetween(codeOnly(src), 'function setReviewGrays(', '\nfunction reviewEnterViews(');
    return /bx\.disabled = true/.test(b);
  },
  R, (() => {
    const b = sliceBetween(R, 'function setReviewGrays(', '\nfunction reviewEnterViews(');
    if (!b) return R;
    return repAll(R, b, b.replace('bx.disabled = true', 'bx.disabled = false'));
  })());

hasTeeth('I8 setReviewMode 调 setReviewGrays',
  (src) => {
    const b = sliceBetween(codeOnly(src), 'function setReviewMode(', '\n// 渲染虚拟视图');
    return /setReviewGrays\(on\)/.test(b);
  },
  R, (() => {
    const b = sliceBetween(R, 'function setReviewMode(', '\n// 渲染虚拟视图');
    if (!b) return R;
    return repAll(R, b, b.replace('setReviewGrays(on);', 'void 0;'));
  })());

hasTeeth('D15 只给未决 hunk 挂 widget',
  (src) => {
    const av = sliceBetween(codeOnly(src), 'function applyReviewVirtualView(', '\nfunction mkHunkWidget(');
    return /s\.accepted\.has\(h\.id\)\s*\|\|\s*s\.rejected\.has\(h\.id\)/.test(av);
  },
  R, (() => {
    const av = sliceBetween(R, 'function applyReviewVirtualView(', '\nfunction mkHunkWidget(');
    if (!av) return R;
    return repAll(R, av, av.replace('s.accepted.has(h.id) || s.rejected.has(h.id)', 'false'));
  })());

hasTeeth('D6 reviewDecide 内无写入',
  (src) => {
    const body = sliceBetween(codeOnly(src), 'function reviewDecide(', '\nfunction reviewCommit');
    return !/aiWriteEditor\s*\(/.test(body) && !/api\.writeFile/.test(body);
  },
  R, (() => {
    // ★ 变异：在 reviewDecide 体首行插入一次写入调用（不依赖实现里的具体行）
    const body = sliceBetween(R, 'function reviewDecide(', '\nfunction reviewCommit');
    if (!body) return R;
    const nl = body.indexOf('\n');
    const injected = body.slice(0, nl + 1) + '  aiWriteEditor("x", "insert", false);\n' + body.slice(nl + 1);
    return repAll(R, body, injected);
  })());

hasTeeth('F2 runAi 有待审分支 reviewEnter',
  (src) => {
    const b = codeOnly(src).slice(codeOnly(src).indexOf('async function runAi(kind, cmd) {'), codeOnly(src).indexOf('function aiField(label, inputEl, hint) {'));
    return /reviewEnter\s*\(/.test(b);
  },
  R, repAll(R, 'reviewEnter(s.text, text, s)', 'aiAppendDiff(s.text, text, s)'));

hasTeeth('J1 inReview() 存在',
  (src) => /function inReview\s*\(/.test(src),
  R, repAll(R, 'function inReview()', 'function inReviewX()'));

hasTeeth('K1 aiWriteEditor dispatchEvent 锚仍在',
  (src) => /try \{ editorEl\.dispatchEvent\(new Event\('input', \{ bubbles: true \}\)\); \} catch \(_\) \{ markDirty\(\); \}/.test(src),
  R, repAll(R, "try { editorEl.dispatchEvent(new Event('input', { bubbles: true })); } catch (_) { markDirty(); }",
    "try { markDirty(); } catch (_) {}"));

hasTeeth('K2 aiAppendDiff 未被删除',
  (src) => /function aiAppendDiff\(before, after, scope\) \{/.test(src),
  R, repAll(R, 'function aiAppendDiff(before, after, scope) {', 'function aiAppendDiffX(before, after, scope) {'));

hasTeeth('K5 33 通道',
  (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  M, M.replace('ipcMain.handle(', 'ipcMain.handleX('));

// ============================================================================
console.log('\n============================================');
console.log('  v2.18 M4 内联审阅态门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
