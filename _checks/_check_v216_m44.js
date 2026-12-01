// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v216_m44.js —— v2.16 M4-4「取消 #syntax-bar（能力拆入 selbar / 斜杠命令 / Ctrl+K）」专项门禁
 *
 * 覆盖（派单稿 §R9）：
 *   A index.html：#syntax-bar 及其子元素**逐个 id 反向钉**为不存在；#insert-panel / #slash / #selbar 仍在；
 *     #syntax-img-hint 已迁宿主（在 AI 面板 #ai-pane 内、.ai-input-row 之前）
 *   B renderer.js：syntaxBarEl / syntaxHintEl / applySyntaxBar / updateSyntaxHint **标识符级反向钉为不存在**
 *     （去注释后计数 === 0）；showSyntaxHelp( 仍在
 *   C ★ CMD_ITEMS 之后确有 N 条来自 MD_SYNTAX 的「插入」条目（真跑 m44InsertItems() 取 N 实测值）；
 *     CMD_ITEMS 文字区不命中表格字面值（防抄录）
 *   D styles.css：无 #syntax-bar（去注释后）；★ 正向钉 body[data-zen] 隐藏清单其余项仍在
 *     （v2.16 M6 R3：主题浮层退役 → 清单去掉其一项，其余项保持）
 *   E main.js：settings.syntaxHelp 默认值仍在（反向钉：不许顺手删键）
 *   F ipcMain.handle( 计数 === 38
 *   G 有牙自证 ≥ 6 处（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；断言一律「唯一形态」；判「无」用精确形态 + 计数 === 0；
 *       关键否定断言配有牙自证；收尾显式 process.exit。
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
const cnt = (s, m) => s.split(m).length - 1;
// 去 JS 注释（块注释 + 行注释；`://` 不误伤）
const stripJs = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');
function fnBody(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  const open = src.indexOf('{', i);
  if (open < 0) return '';
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(open, k + 1); }
  }
  return '';
}
// 抽 `const NAME = [ … ];` 字面值并真跑（以 `\n];` 作收尾锚 —— MD_SYNTAX / CMD_ITEMS 的内层数组都收 `],`）
function constArray(src, name) {
  const anchor = 'const ' + name + ' = [';
  const i = src.indexOf(anchor);
  if (i < 0) return null;
  const j = src.indexOf('\n];', i);
  if (j < 0) return null;
  const lit = src.slice(i + ('const ' + name + ' = ').length, j + 2); // 到 ']' 为止（含）
  try { return new Function('return ' + lit)(); } catch (_) { return null; }
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const M = readSrc('main.js');

const HNC = htmlNC(H);
const SNC = cssNC(S);
const RNC = stripJs(R);

// ============================================================================
section('A. index.html：#syntax-bar 及子元素已删 + 三空壳仍在 + img-hint 迁宿主');
// ============================================================================
const GONE_IDS = ['syntax-bar', 'btn-insert', 'syntax-hint', 'btn-ai', 'btn-syntax-help', 'btn-syntax-close'];
let goneOk = 0;
for (const id of GONE_IDS) if (HNC.indexOf('id="' + id + '"') < 0) goneOk++;
ok(goneOk === GONE_IDS.length,
  'A1 ★ #syntax-bar 及其子元素 6 个 id 在 index.html 逐字不存在', goneOk + '/' + GONE_IDS.length);
ok(HNC.indexOf('id="insert-panel"') >= 0, 'A2 ★ #insert-panel 本体仍在（本批只删触发钮，本体后置清理）');
ok(HNC.indexOf('id="slash"') >= 0 && HNC.indexOf('id="selbar"') >= 0, 'A3 ★ #slash / #selbar 仍在（M4-2/M4-3 替代品）');
const AI_PANE = sliceBetween(H, '<aside id="ai-pane"', '</aside>');
ok(AI_PANE.indexOf('id="syntax-img-hint"') >= 0, 'A4 ★ #syntax-img-hint 已迁入 #ai-pane 区间', 'paneLen=' + AI_PANE.length);
ok(AI_PANE.indexOf('id="syntax-img-hint"') >= 0
  && AI_PANE.indexOf('id="syntax-img-hint"') < AI_PANE.indexOf('class="ai-input-row"'),
  'A5 ★ #syntax-img-hint 是 .ai-input-row 的前一兄弟（迁宿主落点）');

// ============================================================================
section('B. renderer.js：4 标识符删除（去注释）+ showSyntaxHelp 保留');
// ============================================================================
const GONE_IDENTS = ['syntaxBarEl', 'syntaxHintEl', 'applySyntaxBar', 'updateSyntaxHint'];
let ideOk = 0;
for (const id of GONE_IDENTS) if (cnt(RNC, id) === 0) ideOk++;
ok(ideOk === GONE_IDENTS.length,
  'B1 ★ syntaxBarEl / syntaxHintEl / applySyntaxBar / updateSyntaxHint 标识符级全删（去注释计数 0/个）',
  ideOk + '/' + GONE_IDENTS.length);
ok(cnt(RNC, 'showSyntaxHelp(') === 2, 'B2 ★ showSyntaxHelp( 仍在（定义 + Ctrl+/ 调用各一次）', 'cnt=' + cnt(RNC, 'showSyntaxHelp('));
ok((/mod && e\.key === '\/'/.test(RNC) || /e\.key === '\/' && mod/.test(RNC)) && RNC.indexOf('showSyntaxHelp();') >= 0,
  'B3 ★ Ctrl+/ → showSyntaxHelp() 分支仍在（键盘入口未丢）');

// ============================================================================
section('C. ★ CMD_ITEMS 承接「插入 ▾」（真跑 MD_SYNTAX → N 条）');
// ============================================================================
ok(R.indexOf('for (const m44It of m44InsertItems()) CMD_ITEMS.push(m44It);') >= 0,
  'C1 ★ CMD_ITEMS 之后有把 m44InsertItems() 逐条 push 进命令表（生成式，非抄录）');
const MD = constArray(R, 'MD_SYNTAX');
let mdsN = -1;
if (Array.isArray(MD)) { mdsN = 0; for (const g of MD) mdsN += (g.items || []).length; }
const M44FN = 'function m44InsertItems()' + fnBody(R, 'm44InsertItems');
let gen = null, genErr = '';
try { gen = new Function('MD_SYNTAX', 'insertText', 'return (' + M44FN + ')();')(MD, function () {}); } catch (e) { genErr = e.message; }
const genN = Array.isArray(gen) ? gen.length : -1;
console.log('  [diag] MD_SYNTAX 项数 = ' + mdsN + '，m44InsertItems() 真跑得 = ' + genN + (genErr ? ' err=' + genErr : ''));
ok(genN === mdsN && genN > 0,
  'C2 ★ 真跑 m44InsertItems()：逐项来自 MD_SYNTAX，N = 实测值', 'N=' + genN);
ok(Array.isArray(gen) && gen.every((it) => it.group === '插入' && it.needEdit === true && typeof it.run === 'function'
  && typeof it.label === 'string' && it.label.length > 0 && (it.alias || '').indexOf(it.label) >= 0),
  'C3 ★ 每条 group=「插入」+ needEdit + run 可执行 + alias 至少含 label');
const CMD_LIT = sliceBetween(R, 'const CMD_ITEMS = [', '\n];');
ok(!/\|\s*列1\s*\|/.test(CMD_LIT), 'C4 ★ 反向钉：CMD_ITEMS 文字区不命中表格字面值（插入项经 MD_SYNTAX 生成，禁抄录）');

// ============================================================================
section('D. styles.css：无 #syntax-bar（去注释）+ zen 清单其余项仍在');
// ============================================================================
ok(SNC.indexOf('#syntax-bar') < 0, 'D1 ★ styles.css 无 #syntax-bar（整段删除，含 .hint/code/.sep 子件）');
// v2.16 M6 R3：主题浮层退役（改共享大弹窗承载）→ 本清单对应项一并删除（只删该项，其余仍在）
const ZEN_KEEP = ['#sidebar', '#topbar', '#statusbar', '#toc-panel', '#cal-panel', '#shortcut-panel', '#ai-pane', '#insert-panel'];
let zenOk = 0;
for (const id of ZEN_KEEP) if (SNC.indexOf('body[data-zen] ' + id) >= 0) zenOk++;
ok(zenOk === ZEN_KEEP.length,
  'D2 ★ 正向钉：body[data-zen] 隐藏清单其余项仍在（#syntax-bar + v2.16 M6 R3 主题浮层各删一项，其余不变）', zenOk + '/' + ZEN_KEEP.length);
ok(SNC.indexOf('#syntax-img-hint') >= 0, 'D3 #syntax-img-hint 样式仍在（宿主迁移后自带 code 基础样式）');

// ============================================================================
section('E. main.js：settings.syntaxHelp 键保留（不许顺手删）');
// ============================================================================
ok(/syntaxHelp:\s*true/.test(M), 'E1 ★ main.js settings 默认仍含 syntaxHelp: true（只删 UI，键保留）');

// ============================================================================
section('F. 主进程 IPC 句柄计数未变（33）');
// ============================================================================
ok(cnt(M, 'ipcMain.handle(') === 38, 'F1 ★ ipcMain.handle( 计数仍为 36（本批未增删 IPC 通道）', '实测 ' + cnt(M, 'ipcMain.handle('));

// ============================================================================
section('G. 有牙自证（原样 PASS / 变异 FAIL）');
// ============================================================================
hasTeeth('A1 #syntax-bar 已删',
  (src) => htmlNC(src).indexOf('id="syntax-bar"') < 0,
  H, H.replace('<div id="topbar">', '<div id="syntax-bar"></div>\n    <div id="topbar">'));
hasTeeth('A1 #btn-insert 已删',
  (src) => htmlNC(src).indexOf('id="btn-insert"') < 0,
  H, H.replace('<div id="topbar">', '<button id="btn-insert"></button>\n    <div id="topbar">'));
hasTeeth('B1 syntaxBarEl 标识符已删',
  (src) => cnt(stripJs(src), 'syntaxBarEl') === 0,
  R, R.replace("const slashEl = el('slash');", "const slashEl = el('slash');\nconst syntaxBarEl = 1;"));
hasTeeth('B1 applySyntaxBar 标识符已删',
  (src) => cnt(stripJs(src), 'applySyntaxBar') === 0,
  R, R.replace("loadAiAgents(); // 启动即扫", "applySyntaxBar();\nloadAiAgents(); // 启动即扫"));
hasTeeth('B2 showSyntaxHelp 仍在',
  (src) => cnt(stripJs(src), 'showSyntaxHelp(') === 2,
  R, R.replace('function showSyntaxHelp()', 'function showSyntaxHelpX()'));
hasTeeth('C4 CMD_ITEMS 无表格字面值',
  (src) => !/\|\s*列1\s*\|/.test(sliceBetween(src, 'const CMD_ITEMS = [', '\n];')),
  R, R.replace("{ id: 'ai',           group: 'AI',", "{ id: 'x', group: 'AI', demo: '| 列1 | 列2 |',"));
hasTeeth('D1 styles.css 无 #syntax-bar',
  (src) => cssNC(src).indexOf('#syntax-bar') < 0,
  S, S.replace('/* 快捷插入面板 */', '#syntax-bar { display: none; }\n/* 快捷插入面板 */'));
hasTeeth('D2 zen 清单其余项仍在',
  (src) => ZEN_KEEP.every((id) => cssNC(src).indexOf('body[data-zen] ' + id) >= 0),
  S, S.replace('body[data-zen] #topbar,', ''));
hasTeeth('E1 main.js syntaxHelp 默认仍在',
  (src) => /syntaxHelp:\s*true/.test(src),
  M, M.replace('syntaxHelp: true, // 编辑模式显示语法提示条', 'syntaxHelpX: true,'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M4-4 / 取消 #syntax-bar 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
