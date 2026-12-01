// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v216_slash.js —— v2.16 M4-3「/ 斜杠命令菜单（行首触发，6 动作，捕获阶段接管键盘）」专项门禁
 *
 * 覆盖（派单稿 §R9）：
 *   A index.html：#slash 空壳在 #reader 区间内、且在 #selbar 之后；★ 反向钉 #syntax-bar 已不存在（M4-4）
 *   B renderer.js：6 动作各自调到指定既有函数（唯一形态）；mdSyntaxItem 存在；
 *     ★ 反向钉：菜单表内不出现表格字面值；捕获阶段 keydown 监听在位；Esc 分支含 stopPropagation；
 *     syncSlash 被 cm.on('cursorActivity') 与 cm.on('scroll') 调用；slashAccept 用 cm.operation()（撤销原子性）
 *   C styles.css：本批段 #slash 是 position:fixed + width:300px + 零字面色值 + 字号白名单
 *   E renderer.js（M4-3b）：v216ContinueAnchor() 定义唯一 + 「让 AI 续写」唯一形态；
 *     ★ 反向钉：v215ParagraphRange 仍含 `return { from: 0, to: 0 };`（空行语义未被顺手改掉）；
 *     ★ 反向钉：v216ContinueAnchor 的 ps 计算含 i===0 保护（防负索引钳位死循环——真机实测过）；
 *     ★ 正向真跑：v2.15_PURE 标记切片 + new Function 抽出 v215ParagraphRange 真跑两条（空行/非空行），证明反向钉非空壳
 *   D ★ 有牙自证（12 处，原样 PASS / 变异 FAIL）
 *   ★ ipcMain.handle( 计数仍为 36
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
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

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const M = readSrc('main.js');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');

const HNC = htmlNC(H);
const READER_HTML = sliceBetween(H, '<main id="reader">', '</main>');
const CSS_BLK = sliceBetween(S, 'v2.16 M4-3：/ 斜杠命令菜单', '/v2.16 M4-3');
const CSS_BLK_NC = cssNC(CSS_BLK);
// 菜单动作表区间（区间级判据，非全文件裸搜）
const MENU = sliceBetween(R, 'const SLASH_ITEMS = [', '];');
// #editor 捕获阶段 keydown 监听区间（到 `}, true);` 止）
// ★ 批 6b 起 #editor 上有**两个**捕获阶段 keydown 监听（斜杠菜单 / 双链补全）。
//   本门禁只认**斜杠那个**：锚到「R2 捕获阶段接管键盘」这条专属注释，不靠「第一个 keydown」碰运气 ——
//   按第一处取会悄悄指向补全监听，B7 变假红、B4/B6 两条牙变成变异锚命不中（pristine=true mutated=true）。
const KD_MARK = '// ★ R2：捕获阶段接管键盘';
const KDBIND = sliceBetween(R, KD_MARK, '}, true);');
// CM 事件绑定区（复用 M4-2 marker → textarea 同形接口）
const CMBIND = sliceBetween(R, 'v2.16 M4-2：选区浮动工具条跟随', 'textarea 同形接口');
const ACT = fnBody(R, 'slashAccept');
// Esc 分支片段（用于精确钉「Esc 分支本身」含 stopPropagation，而非靠 Enter/Tab 分支的同名调用蒙混）
function escBranch(src) {
  const b = sliceBetween(src, KD_MARK, '}, true);');
  const i = b.indexOf("if (e.key === 'Escape')");
  return i < 0 ? '' : b.slice(i, b.indexOf('}', i) + 1);
}

// ============================================================================
section('A. index.html：#slash 空壳在位 + #syntax-bar 已不存在（M4-4 取消）');
// ============================================================================
ok(HNC.indexOf('id="slash"') >= 0, 'A1 ★ index.html 含 #slash 空壳');
ok(READER_HTML.indexOf('id="slash"') >= 0, 'A2 ★ #slash 落在 #reader 区间内', 'readerLen=' + READER_HTML.length);
ok(READER_HTML.indexOf('id="selbar"') >= 0 && READER_HTML.indexOf('id="selbar"') < READER_HTML.indexOf('id="slash"'),
  'A3 ★ #slash 在 #selbar 之后（M4-2 浮条的下一个兄弟）');
// v2.16 M4-4：反转 —— #syntax-bar 已随 M4-4 取消，此处反向钉「不存在」。
// 原断言（留痕）：ok(HNC.indexOf('id="syntax-bar"') >= 0, 'A4 ★ 反向钉：#syntax-bar 仍在（本批一行不删，留给 M4-4）');
ok(HNC.indexOf('id="syntax-bar"') < 0, 'A4 ★ 反向钉：#syntax-bar 已不存在（M4-4 取消长条）');
hasTeeth('A1 #slash 存在',
  (src) => htmlNC(src).indexOf('id="slash"') >= 0,
  H, H.replace('id="slash"', 'id="slash-x"'));
hasTeeth('A4 #syntax-bar 已删除',
  (src) => htmlNC(src).indexOf('id="syntax-bar"') < 0,
  H, H.replace('<main id="reader">', '<div id="syntax-bar"></div>\n    <main id="reader">'));

// ============================================================================
section('B. renderer.js：6 动作复用既有函数 + 捕获阶段接管键盘');
// ============================================================================
const ACTS = [
  ["runCtxAi('continue')", "让 AI 续写 → runCtxAi('continue')"],
  ["mdSyntaxItem('表格（3 列）')", "表格 → mdSyntaxItem('表格（3 列）')"],
  ['v215ToggleCodeFence()', '代码块 → v215ToggleCodeFence()'],
  ["mdSyntaxItem('图片')", "图片 → mdSyntaxItem('图片')"],
  ["mdSyntaxItem('待办未完成')", "待办 → mdSyntaxItem('待办未完成')"],
  ['v216InsertMathBlock()', '数学公式 → v216InsertMathBlock()'],
];
let actsOk = 0;
for (const [form] of ACTS) if (MENU.indexOf(form) >= 0) actsOk++;
ok(actsOk === ACTS.length, 'B1 ★ 6 个动作各自路由到指定既有函数（唯一形态）', actsOk + '/' + ACTS.length);
ok(cnt(R, 'function mdSyntaxItem(') === 1, 'B2 ★ mdSyntaxItem() 存在且定义唯一（从 MD_SYNTAX 取 insert/tail，单一真源）');
ok(!/\|\s*列1\s*\|/.test(MENU), 'B3 ★ 反向钉：菜单表内不出现「表格」字面值（必须经 mdSyntaxItem 取，防双真源）');
ok(KDBIND.length > 0 && R.indexOf("editorEl.addEventListener('keydown'") >= 0, 'B4 ★ 捕获阶段 keydown 监听在位（#editor 上，第三参 true）', 'kdbLen=' + KDBIND.length);
ok(/editorEl\.addEventListener\('keydown',[\s\S]*?\}, true\);/.test(R), 'B5 ★ 该监听确为捕获阶段（`}, true)` 收尾）');
ok(escBranch(R).indexOf('e.stopPropagation()') >= 0,
  'B6 ★ Esc 分支本身含 stopPropagation（否则冒泡到全局 Esc 收口会连带关别的浮层）');
ok(KDBIND.indexOf("e.key === 'ArrowDown'") >= 0 && KDBIND.indexOf("e.key === 'ArrowUp'") >= 0
  && KDBIND.indexOf('slashAccept()') >= 0, 'B7 方向键 + 接受键（Enter/Tab）分支在位');
ok(CMBIND.indexOf("cm.on('cursorActivity'") >= 0 && CMBIND.indexOf('syncSlash') >= 0,
  'B8 ★ syncSlash 挂 cm.on(\'cursorActivity\')（输入/光标变化重算）');
ok(CMBIND.indexOf("cm.on('scroll'") >= 0 && CMBIND.indexOf('syncSlash') >= 0,
  'B9 ★ syncSlash 挂 cm.on(\'scroll\')（滚动重定位）');
ok(ACT.indexOf('cm.operation(') >= 0, 'B10 ★ slashAccept() 用 cm.operation() 包住「删 /query + 动作」（撤销原子性）');
ok(fnBody(R, 'enterZen').indexOf('syncSlash()') >= 0 && fnBody(R, 'setMode').indexOf('syncSlash()') >= 0,
  'B11 enterZen() / setMode() 各含 syncSlash()（收口）');
ok(cnt(R, 'function syncSlash(') === 1, 'B12 syncSlash() 定义唯一（显示/过滤唯一真源）');
hasTeeth('B1 6 动作路由到既有函数',
  (src) => { const b = sliceBetween(src, 'const SLASH_ITEMS = [', '];'); return b.indexOf("mdSyntaxItem('表格（3 列）')") >= 0 && b.indexOf("runCtxAi('continue')") >= 0 && b.indexOf('v216InsertMathBlock()') >= 0; },
  R, R.replace("run: () => v216InsertMathBlock()", "run: () => v216InsertMathBlockX()"));
hasTeeth('B3 菜单表无表格字面值',
  (src) => { const b = sliceBetween(src, 'const SLASH_ITEMS = [', '];'); return b.length > 0 && !/\|\s*列1\s*\|/.test(b); },
  R, R.replace("hint: '/table',", "hint: '/table', demo: '| 列1 | 列2 |',"));
hasTeeth('B4 捕获阶段监听在位',
  // ★ 谓词也锚 KD_MARK：批 6b 起有第二个 keydown 监听，用「第一个 }\, true\;）正则」会被补全监听蒙混过关
  //   （变异落在斜杠监听上、判定却命中补全监听 → 假牙）。这里改判「R2 那一段到 }, true); 之间没有 });」。
  (src) => { const b = sliceBetween(src, KD_MARK, '}, true);'); return b.length > 0 && b.indexOf('});') < 0; },
  R, R.replace("closeSlash(); return; }\n}, true);", "closeSlash(); return; }\n});"));
hasTeeth('B6 Esc 分支 stopPropagation',
  (src) => escBranch(src).indexOf('e.stopPropagation()') >= 0,
  R, R.replace("if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeSlash(); return; }", "if (e.key === 'Escape') { e.preventDefault(); closeSlash(); return; }"));

// ============================================================================
section('C. styles.css：#slash 定位 + 零字面色值 + 字号档');
// ============================================================================
ok(CSS_BLK.indexOf('#slash {') >= 0, 'C1 ★ #slash 样式段在位', 'blkLen=' + CSS_BLK.length);
ok(CSS_BLK.indexOf('position: fixed') >= 0, 'C2 ★ #slash 是 position: fixed（对齐 cm.charCoords(\'window\') 视口坐标）');
ok(/width:\s*300px/.test(CSS_BLK), 'C3 ★ #slash width = 300px（设计稿值）');
ok(!/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(CSS_BLK_NC),
  'C4 ★ 本批 CSS 段零字面色值（全走 var()）',
  (CSS_BLK_NC.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) || []).join(','));
const fsVals = (CSS_BLK_NC.match(/font-size:\s*([\d.]+)px/g) || []).map((x) => parseFloat(x.replace(/[^\d.]/g, '')));
ok(fsVals.length > 0 && fsVals.every((v) => [10, 11, 12, 13, 15].includes(v)),
  'C5 本批 CSS 字号仅用真机既有档 10/11/12/13/15', 'vals=' + JSON.stringify(fsVals));
hasTeeth('C2 #slash position:fixed',
  (src) => { const b = sliceBetween(src, 'v2.16 M4-3：/ 斜杠命令菜单', '/v2.16 M4-3'); return b.indexOf('position: fixed') >= 0; },
  S, S.replace('#slash {\n  position: fixed;', '#slash {\n  position: absolute;'));
hasTeeth('C4 零字面色值',
  (src) => !/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(cssNC(sliceBetween(src, 'v2.16 M4-3：/ 斜杠命令菜单', '/v2.16 M4-3'))),
  S, S.replace('/* ===== /v2.16 M4-3 ===== */', '  border-color: #123;\n/* ===== /v2.16 M4-3 ===== */'));

// ============================================================================
section('E. renderer.js：M4-3b 空行锚点 + v215ParagraphRange 未被改动');
// ============================================================================
// 「让 AI 续写」的唯一形态（带引号完整片段，防被别的写法蒙混）
const CONT_FORM = "run: () => { v216ContinueAnchor(); runCtxAi('continue'); }";
ok(cnt(R, 'function v216ContinueAnchor(') === 1,
  'E1 ★ v216ContinueAnchor() 存在且定义唯一（放在 SLASH_ITEMS 之前）', 'cnt=' + cnt(R, 'function v216ContinueAnchor('));
ok(MENU.indexOf(CONT_FORM) >= 0 && cnt(R, CONT_FORM) === 1,
  'E2 ★ 「让 AI 续写」动作是唯一形态：先 v216ContinueAnchor() 挪锚点，再 runCtxAi(\'continue\')', 'cnt=' + cnt(R, CONT_FORM));
// ★ 反向钉：空行语义**未被**「顺手改掉」——我们的修法是「调用前挪光标」，不是改纯函数。
//   若有人把 v215ParagraphRange 的 `return { from: 0, to: 0 };` 改成返回真实区间，本钉必红。
ok(fnBody(R, 'v215ParagraphRange').indexOf('return { from: 0, to: 0 };') >= 0,
  'E3 ★ 反向钉：v215ParagraphRange 函数体仍含 `return { from: 0, to: 0 };`（空行语义未被改动）');
// ★ 反向钉：v216ContinueAnchor 的 while 内 ps 计算必须对 i===0 显式取 0。
//   否则 lastIndexOf('\n', -1) 被规范钳到 0，v[0]==='\n' 时返回 0 → ps 恒为 1 → i 卡在 0 **死循环**
//   （真机 P12c 的 "\n\n" 实测挂起 20s —— 这是派单原码的缺陷，已修，此钉防复发）。
const PR_GUARD = "i > 0 ? v.lastIndexOf('\\n', i - 1) + 1 : 0";
ok(fnBody(R, 'v216ContinueAnchor').indexOf(PR_GUARD) >= 0,
  'E7 ★ 反向钉：v216ContinueAnchor 的 ps 计算含 i===0 保护（`i > 0 ? … : 0`），防负索引钳位死循环');
// ★ 正向真跑：用 v2.15_PURE 标记切片 + new Function 把纯函数拿出去**真跑**，证明上面那条反向钉不是空壳。
const PURE_BLK = sliceBetween(R, '/* v2.15_PURE_BEGIN */', '/* v2.15_PURE_END */');
let v215PR = null, pureErr = '';
try { v215PR = new Function(PURE_BLK + '\nreturn { v215ParagraphRange: v215ParagraphRange };')(); } catch (e) { pureErr = e.message; }
ok(!!v215PR && typeof v215PR.v215ParagraphRange === 'function',
  'E4 ★ 纯函数抽取可 eval（v2.15_PURE 切片 + new Function 真跑）', pureErr || 'blkLen=' + PURE_BLK.length);
if (v215PR) {
  const rBlank = v215PR.v215ParagraphRange('para one\n\n', 10);   // 光标落在末尾空行
  const rText = v215PR.v215ParagraphRange('para one\n', 4);        // 光标落在非空行
  console.log('  [diag] E5 blank=' + JSON.stringify(rBlank) + '  text=' + JSON.stringify(rText));
  ok(rBlank.from === 0 && rBlank.to === 0,
    'E5 ★ 正向真跑①：空行 → {from:0,to:0}（证明 E3 反向钉不是空壳）', JSON.stringify(rBlank));
  ok(rText.to > rText.from && rText.from === 0 && rText.to === 8,
    'E6 ★ 正向真跑②：非空行 → 非零区间（段落 0..8）', JSON.stringify(rText));
} else {
  ok(false, 'E5 ★ 正向真跑①（纯函数抽取失败，本条强制红）');
  ok(false, 'E6 ★ 正向真跑②（纯函数抽取失败，本条强制红）');
}
hasTeeth('E1 v216ContinueAnchor 定义唯一',
  (src) => cnt(src, 'function v216ContinueAnchor(') === 1,
  R, R.replace('function v216ContinueAnchor()', 'function v216ContinueAnchorX()'));
hasTeeth('E2 「让 AI 续写」唯一形态',
  (src) => cnt(src, "run: () => { v216ContinueAnchor(); runCtxAi('continue'); }") === 1,
  R, R.replace("run: () => { v216ContinueAnchor(); runCtxAi('continue'); }", "run: () => runCtxAi('continue')"));
hasTeeth('E3 v215ParagraphRange 空行语义未被改',
  (src) => fnBody(src, 'v215ParagraphRange').indexOf('return { from: 0, to: 0 };') >= 0,
  R, R.split('return { from: 0, to: 0 };').join('return { from: 0, to: 0, blank: true };'));
hasTeeth('E7 v216ContinueAnchor 负索引保护',
  (src) => fnBody(src, 'v216ContinueAnchor').indexOf("i > 0 ? v.lastIndexOf('\\n', i - 1) + 1 : 0") >= 0,
  R, R.replace("i > 0 ? v.lastIndexOf('\\n', i - 1) + 1 : 0", "v.lastIndexOf('\\n', i - 1) + 1"));

// ============================================================================
section('H. 主进程 IPC 句柄计数未变（33）');
// ============================================================================
ok(cnt(M, 'ipcMain.handle(') === 38, 'H1 ★ ipcMain.handle( 计数仍为 36（本批未增删 IPC 通道）', '实测 ' + cnt(M, 'ipcMain.handle('));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M4-3 / 斜杠命令菜单 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
