/* ============================================================================
 * _check_v31_askbox.js —— v3.1 批次三 REQ #16「问 AI 就近输入框」专项门禁
 *
 * 用户原话（需求文档 #16）：选中文字后问 AI，现在焦点跳到右侧面板输入框，
 *   视线要从正文横跨到面板、再回头看选区，来回两趟。要求**就近**问。
 * 用户拍板（本轮）：位置「两者都要：下方放不下就翻上方」。
 *
 * 覆盖：
 *   A DOM：容器存在、默认 hidden、三个控件由 JS 生成（不在 HTML 里硬写）
 *   B 触发：selbar 首项「✦ 问 AI」改成 showAskbox()，且**不再**是「跳面板 + 面板输入框 focus」
 *   C 定位翻边：优先下方 → 下方放不下翻上方 → 上下都放不下夹视口；data-flip 标记
 *   D 焦点纪律：#selbar 的容器级 preventDefault 不得被本框继承（继承 = 输入框永远打不进字）
 *   E 发送链路：结果仍进面板（openAiPane + 灌 #ai-input + 走 #ai-send.click 不直调 runAi）
 *   F 收尾：Esc / 点外部 / 发送后关；**失焦不关**（真输入框，不是选区附属浮条）
 *   G 样式：零字面色值、z-index 同浮层族、reduced-motion 无需过渡（本身无动画）
 *   H 有牙自证 ≥ 6 处（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI；锚全部从源码原文复制；收尾显式 process.exit。
 * ★★ EOL 归一必做 —— 否则 CRLF 下切片全不命中，断言集体假绿。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j < 0 || j <= i) return '';
  return src.slice(i + a.length, j);
}
function fnBody(src, decl) {
  const i = src.indexOf(decl);
  if (i < 0) return '';
  const j = src.indexOf('\n}\n', i);
  if (j < 0) return '';
  return src.slice(i, j + 3);
}
const mut = (src, a, b) => (src.indexOf(a) < 0 ? src : src.split(a).join(b));
// 去注释再判（本文件注释里会**逐字**提到 charCoords、preventDefault 这类词，
//   直接扫源码会把自我说明当成真实代码 —— 本轮 C7b / H8 / H10 三处假红都是这个原因）。
function codeOnly(s) {
  return String(s)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^\S\n])\/\/[^\n]*/g, '$1');
}

const REN = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const HTML = readSrc('index.html');

console.log('===== v3.1 批次三 REQ #16 就近问答框门禁 =====');

// ============================================================
section('A. DOM：容器 + 默认隐藏 + 控件由 JS 生成');
// ============================================================
ok(/<div id="ai-askbox" class="ai-askbox hidden" role="dialog" aria-label="就近问 AI"><\/div>/.test(HTML),
  'A1 #ai-askbox 容器存在且默认 hidden、内部为空壳（控件由 JS 生成）');
ok(/const askboxEl = el\('ai-askbox'\);/.test(REN), 'A2 渲染层取到 askboxEl');
const buildSeg = fnBody(REN, 'function buildAskbox() {');
ok(buildSeg.length > 200, 'A3 buildAskbox 可切片（' + buildSeg.length + ' 字符）');
for (const id of ['ai-ask-input', 'ai-ask-send', 'ai-ask-close']) {
  ok(buildSeg.indexOf(id) >= 0, 'A4 控件已生成：' + id);
}
ok(/buildAskbox\(\);/.test(REN), 'A5 buildAskbox 在模块加载时即调用（不是等到第一次打开才建）');
ok(/if \(!askboxEl \|\| askboxEl\.childElementCount\) return;/.test(buildSeg),
  'A6 ★ 幂等守卫（重复调用不叠第二套控件）');
ok(/askboxEl\.appendChild\(inp\)/.test(buildSeg) && /askboxEl\.appendChild\(go\)/.test(buildSeg),
  'A7 输入框与发送钮挂进容器');

// ============================================================
section('B. 触发：selbar「✦ 问 AI」改成就地弹框');
// ============================================================
const aiItem = between(REN, "  { act: 'ai', label: '✦ 问 AI'", "run: () => { showAskbox(); } },");
ok(aiItem.length > 20, 'B1 selbar 首项仍是 act:ai「✦ 问 AI」（可切片）');
ok(/run: \(\) => \{ showAskbox\(\); \}/.test(REN),
  'B2 ★ 改为调 showAskbox()（就地弹框）');
// 反向钉：旧的「跳面板 + 面板输入框 focus」必须消失 —— 那条正是用户的痛点
ok(!/run: \(\) => \{ openAiPane\(\); try \{ aiInputEl\.focus\(\); \}/.test(REN),
  'B3 ★★ 旧的「openAiPane + aiInputEl.focus()」已退役（痛点根因，不许残留）');
// 其余 8 个格式化动作行为不变
const selActs = (REN.match(/act: '(bold|italic|strike|code|mark|quote|link|translate)'/g) || []).length;
ok(selActs === 8, 'B4 其余 8 个格式化动作仍在（本次只动 ask:ai 一项）', '实测 ' + selActs);
// 触发必须带选区（showAskbox 内部再取一次，但不能在无选区时瞎弹）
ok(/const sel = at \|\| askboxSelection\(\);\n  if \(!sel\) return;/.test(REN),
  'B5 无选区不弹（showAskbox 自守）');

// ============================================================
section('C. 定位：三方翻边（下 → 上 → 夹视口）');
// ============================================================
const posSeg = fnBody(REN, 'function positionAskbox(at) {');
ok(posSeg.length > 200, 'C1 positionAskbox 可切片（' + posSeg.length + ' 字符）');
ok(/let top = b\.bottom \+ 8;/.test(posSeg), 'C2 ★ 优先贴选区下方（b.bottom + 8）');
ok(/if \(top \+ h > window\.innerHeight - 8\) top = b\.top - h - 8;/.test(posSeg),
  'C3 ★★ 下方放不下 → 翻上方（用户拍板原话的落地）');
ok(/top = Math\.max\(8, Math\.min\(top, window\.innerHeight - h - 8\)\);/.test(posSeg),
  'C4 上下都放不下 → 夹到视口内保底可见（超高选区也不飞出屏幕）');
ok(/const left = Math\.max\(8, Math\.min\(b\.left, window\.innerWidth - w - 8\)\);/.test(posSeg),
  'C5 横向对齐选区左缘并 clamp（右边界也守住）');
ok(/setAttribute\('data-flip', top < b\.top \? 'up' : 'down'\)/.test(posSeg),
  'C6 data-flip 标记翻转方向（阴影朝上/朝下）');
// ★ v3.1 #16 改判：定位入口从「直接 cm.charCoords」改为「接统一 rect」——
//   因为 WYSIWYG 档（默认档）没有 CM 光标，cm.charCoords 会直接抛异常。
//   rect 的两种取法（CM charCoords / DOM Range）在 askboxSelection() 里分派，
//   本条改为钉「两档各自的 rect 取法都在」+ 「positionAskbox 不再自己取坐标」。
ok(/cm\.charCoords\(cm\.getCursor\('from'\), 'window'\)/.test(fnBody(REN, 'function askboxSelection() {')) &&
   /getBoundingClientRect\(\)/.test(fnBody(REN, 'function askboxSelection() {')),
  'C7 两档各自的 rect 取法都在（CM charCoords / DOM Range）');
ok(codeOnly(posSeg).indexOf('charCoords') < 0,
  'C7b ★ positionAskbox 不再自己取坐标（取了就在 WYSIWYG 档报错）');
ok(/const w = askboxEl\.offsetWidth \|\| 420;/.test(posSeg) && /const h = askboxEl\.offsetHeight \|\| 38;/.test(posSeg),
  'C8 量不到尺寸有兜底（否则 0 宽高会让翻边判据恒真）');
ok(/askboxEl\.classList\.remove\('hidden'\); \/\/ 先转可见才量得到/.test(fnBody(REN, 'function showAskbox(at) {')),
  'C9 ★ 先转可见再定位（hidden 时 offsetWidth 为 0）');

// ============================================================
section('D. 焦点纪律（与 #selbar 的关键差别）');
// ============================================================
// #selbar 容器有无条件 preventDefault（保 CM 焦点）；本框必须**不能**有 —— 否则输入框永远打不进字
const askboxMousedown = (REN.match(/askboxEl\.addEventListener\('mousedown', \(e\) => \{ e\.stopPropagation\(\); \}\);/g) || []).length;
ok(askboxMousedown === 1, 'D1 ★★ 本框容器 mousedown 只 stopPropagation，**不** preventDefault', '实测 ' + askboxMousedown);
ok(!/askboxEl\.addEventListener\('mousedown', \(e\) => \{ e\.preventDefault\(\)/.test(REN),
  'D2 ★★ 没有继承 selbar 的 preventDefault（继承 = 输入框永远拿不到焦点，字打不进去）');
ok(/selbarEl\.addEventListener\('mousedown', \(e\) => \{ e\.preventDefault\(\); \}\)/.test(REN),
  'D3 selbar 自己那条 preventDefault 原样保留（格式化动作要靠它保选区）');
ok(/try \{ inp\.focus\(\); \} catch \(_\) \{\}/.test(REN), 'D4 打开即 focus 输入框（就近写，不点第二下）');
ok(/'data-ask'/.test(REN) && /ASKBOX_TAG = '\[data-ask="1"\]'/.test(REN),
  'D5 三个控件都带 data-ask 标记（点外部判定的锚）');

// ============================================================
section('E. 发送链路：结果仍进 AI 面板');
// ============================================================
const subSeg = fnBody(REN, 'function submitAskbox() {');
ok(subSeg.length > 200, 'E1 submitAskbox 可切片（' + subSeg.length + ' 字符）');
ok(/openAiPane\(\);/.test(subSeg), 'E2 ★ 发送前打开 AI 面板（结果是长在面板里的）');
ok(/aiInputEl\.value = content;/.test(subSeg), 'E3 问题灌进面板输入框');
ok(/if \(aiSendBtn\) aiSendBtn\.click\(\);/.test(subSeg),
  'E4 ★★ 走 #ai-send.click()，不直调 runAi —— 与「用户自己敲回车」逐字节同一条路');
ok(!/\brunAi\(/.test(subSeg), 'E5 ★★ 体内零 runAi 直调（直调会漏掉 /img 分流、清空输入框、updateImgSyntaxHint）');
ok(/askboxPrompt\(q, text\)/.test(subSeg), 'E6 问题 + 选中原文一起送（带语境，不是裸问）');
ok(/hideAskbox\(\);\n  openAiPane\(\);/.test(subSeg), 'E7 先关框再开面板（顺序：关 → 开，避免两块浮层同时在场）');
ok(/const q = \(inp && inp\.value \|\| ''\)\.trim\(\);/.test(subSeg) && /toast\('先写一句要问的', true\)/.test(subSeg),
  'E8 空问题不发送，给可读提示');
const promptSeg = fnBody(REN, 'function askboxPrompt(q, text) {');
ok(promptSeg.length > 60 && /return q \+ '\\n\\n> ' \+ sel\.split\('\\n'\)\.join\('\\n> '\);/.test(promptSeg),
  'E9 ★ 选中原文包成 markdown 引用块（多行也要每行加 >，否则引用只覆盖第一行）');

// ============================================================
section('F. 收尾：Esc / 点外部 / 发送后；失焦**不**关');
// ============================================================
ok(/e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); hideAskbox\(\); \}/.test(REN),
  'F1 Esc 关闭（且阻止冒泡，不触发全局 Esc 收口）');
ok(/if \(e\.key === 'Enter'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); submitAskbox\(\); \}/.test(REN),
  'F2 Enter 发送（阻止冒泡，不会触发面板输入框那条 Enter）');
// ★ 切片起点不能带开头那个引号（between 不含起点标记，多一个字符就找不到锚）
const docI = REN.indexOf("document.addEventListener('mousedown', (e) => {\n  if (!askboxOpen) return;");
const docJ = docI < 0 ? -1 : REN.indexOf('}, true);', docI);
const docSeg = (docI < 0 || docJ < 0) ? '' : REN.slice(docI, docJ + 9);
ok(docSeg.length > 60, 'F3 点外部关闭 handler 存在');
ok(/if \(t && t\.closest && t\.closest\(ASKBOX_TAG\)\) return;/.test(docSeg),
  'F4 ★ 框内点击不关（点输入框/按钮不算「外部」）');
ok(/\}, true\);/.test(REN), 'F5 capture 阶段监听（先于业务 handler，点了就关不拖泥带水）');
// ★ 失焦不关：window blur 只 hideSelbar，不许连 askbox 一起关
const blurSeg = between(REN, "window.addEventListener('blur', hideSelbar);", '\n// ====');
ok(blurSeg.indexOf('hideAskbox') < 0,
  'F6 ★★ 失焦不关本框（它是真输入框，不是选区附属浮条 —— 切出去复制点东西回来不该丢输入）');
ok(/askboxOpen = false;\n  askboxEl\.classList\.add\('hidden'\);\n  const inp = askboxEl\.querySelector\('#ai-ask-input'\);\n  if \(inp\) inp\.value = '';/.test(fnBody(REN, 'function hideAskbox() {')),
  'F7 关闭即清空（下次是干净的新问题，不是上次的残留）');
ok(/hideSelbar\(\)/.test(fnBody(REN, 'function showAskbox(at) {')),
  'F8 打开本框时收起 selbar（两块都在选区旁，同屏会叠）');

// ============================================================
section('G. 样式：零字面色值 / 层级 / 窄窗');
// ============================================================
// ★★ 切片必须收在**本段自己的终点**（下一节标记），不能 CSS.slice(cssStart) 一路吃到文末 ——
//   否则后续批次往 styles.css 追加任何带 transition 的段落都会让 G8（无过渡/动画）假红。
//   v3.1 批次四加卡片 3D 段时就是这么红的：askbox 本身一个 transition 都没有。
const cssStart = CSS.indexOf('.ai-askbox {');
const cssEndMark = '/* v3.1 批次三 REQ #16 入口②：WYSIWYG 档（默认档）的选区小钮（#ai-wys-ask）';
const cssEnd = CSS.indexOf(cssEndMark);
const cssSeg = (cssStart < 0) ? ''
  : (cssEnd > cssStart ? CSS.slice(cssStart, cssEnd) : CSS.slice(cssStart));
ok(cssSeg.length > 400, 'G1 样式段可切片（' + cssSeg.length + ' 字符）');
const hexHits = cssSeg.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
ok(hexHits.length === 0, 'G2 ★ 样式段零字面色值', hexHits.length ? '命中：' + hexHits.join(',') : '');
const rgbHits = cssSeg.match(/\brgba?\(/g) || [];
ok(rgbHits.length === 0, 'G3 样式段零 rgb()/rgba()', rgbHits.length ? '命中 ' + rgbHits.length : '');
ok(/position: fixed;/.test(cssSeg), 'G4 fixed 定位（基准 = 视口，随 charCoords window）');
ok(/z-index: 30;/.test(cssSeg), 'G5 z-index:30 = 与 #selbar / #ctx-menu 同浮层族');
ok(/box-shadow: 0 -6px 20px var\(--shadow\);/.test(cssSeg),
  'G6 翻转态阴影朝上（贴选区下沿时不该往下方打光）');
ok(/@media \(max-width: 560px\) \{\n  \.ai-askbox \.ai-ask-input \{ width: 180px; \}/.test(cssSeg),
  'G7 窄窗收窄输入框（320px 在 560 以下会顶出视口）');
ok(!/transition|animation/.test(cssSeg),
  'G8 无过渡/动画（弹出即定位，加动画反而滞后于光标）');

// ============================================================
section('H. 有牙自证');
// ============================================================
hasTeeth('H1 触发已改为就地弹框',
  (s) => /run: \(\) => \{ showAskbox\(\); \}/.test(s),
  REN,
  mut(REN, 'run: () => { showAskbox(); } },',
    'run: () => { openAiPane(); try { aiInputEl.focus(); } catch (_) {} } },'));

hasTeeth('H2 下方放不下翻上方',
  (s) => /if \(top \+ h > window\.innerHeight - 8\) top = b\.top - h - 8;/.test(fnBody(s, 'function positionAskbox(at) {')),
  REN,
  mut(REN, 'if (top + h > window.innerHeight - 8) top = b.top - h - 8;', ''));

hasTeeth('H3 上下都放不下夹视口',
  (s) => /top = Math\.max\(8, Math\.min\(top, window\.innerHeight - h - 8\)\);/.test(fnBody(s, 'function positionAskbox(at) {')),
  REN,
  mut(REN, 'top = Math.max(8, Math.min(top, window.innerHeight - h - 8));', ''));

hasTeeth('H4 本框容器不 preventDefault',
  (s) => /askboxEl\.addEventListener\('mousedown', \(e\) => \{ e\.stopPropagation\(\); \}\);/.test(s),
  REN,
  mut(REN, "askboxEl.addEventListener('mousedown', (e) => { e.stopPropagation(); });",
    "askboxEl.addEventListener('mousedown', (e) => { e.preventDefault(); e.stopPropagation(); });"));

hasTeeth('H5 走 aiSendBtn.click 而非直调 runAi',
  (s) => /if \(aiSendBtn\) aiSendBtn\.click\(\);/.test(fnBody(s, 'function submitAskbox() {')),
  REN,
  mut(REN, 'if (aiSendBtn) aiSendBtn.click();', "runAi('', content);"));

hasTeeth('H6 失焦不关本框',
  // ★ 切片终点用 '遐到下一个空行 + 注释' 不可靠（注释内容一改就碰不上）；
  //   改成㰌只看这一行本身」的紧词预：不允许在同一行里承载两个关闭动作。
  (s) => {
    const m = s.match(/^window\.addEventListener\('blur'[^\n]*$/m);
    return !!m && m[0].indexOf('hideAskbox') < 0;
  },
  REN,
  mut(REN, "window.addEventListener('blur', hideSelbar);",
    "window.addEventListener('blur', () => { hideSelbar(); hideAskbox(); });"));

hasTeeth('H7 框内点击不算外部',
  (s) => /if \(t && t\.closest && t\.closest\(ASKBOX_TAG\)\) return;/.test(s),
  REN,
  mut(REN, 'if (t && t.closest && t.closest(ASKBOX_TAG)) return;', ''));

hasTeeth('H8 关闭即清空',
  (s) => {
    const b = fnBody(s, 'function hideAskbox() {');
    return /if \(inp\) inp\.value = '';/.test(b);
  },
  REN,
  mut(REN, "  if (inp) inp.value = '';\n  askboxText = '';\n}", "  askboxText = '';\n}"));

hasTeeth('H9 多行引用每行加 >',
  (s) => /sel\.split\('\\n'\)\.join\('\\n> '\)/.test(fnBody(s, 'function askboxPrompt(q, text) {')),
  REN,
  mut(REN, "return q + '\\n\\n> ' + sel.split('\\n').join('\\n> ');", "return q + '\\n\\n> ' + sel;"));

hasTeeth('H10 打开前收起 selbar',
  (s) => /hideSelbar\(\)/.test(fnBody(s, 'function showAskbox(at) {')),
  REN,
  mut(REN, '  hideSelbar();   // 与选区浮条互斥：两块都在选区旁边，同屏会叠\n', ''));

// ============================================================
console.log('\n===== 汇总 =====');
console.log('通过 ' + pass + ' / 失败 ' + fail + ' / 有牙自证 ' + teeth + ' 处');
if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ASKBOX ALL PASS');
process.exit(0);
