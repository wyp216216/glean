// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v215_katex.js —— v2.15 批2「KaTeX / LaTeX 数学公式」专项门禁
 *
 * 覆盖：
 *   A main.js `ipcMain.handle(` 计数仍 === 38（硬红线：本批零新增 IPC 通道）
 *   B package.json：dependencies 钉 katex 精确版本；build.files 白名单含 katex 两项
 *   C index.html：katex.min.css <link> 位于 styles.css 之前
 *   D main.js 源码：数学扩展 / 三条守卫 / throwOnError / 性能闸 / 导出 helper 接入
 *   E **真值集成**：从 main.js 源码提取 katexExtensions + 真实 marked + 真实 katex，
 *      真跑「代码块 / 行内代码 / 三条守卫 / \$ 转义」用例（不靠推理 marked token 机制）
 *   F katexCssForExport 真值：不含公式 → ''；含公式 → 内联 CSS + base64 字体、零 fonts/ 残留
 *   G styles.css 追加块：零字面色值（剥注释后正则扫十六进制）
 *
 * 纪律（沿用 _check_v214_*.js / _check_v215_git.js）：纯 Node 可跑、不启 GUI、不联网；
 *   **先剥注释再断言**（避免注释文本污染计数/色值扫描）；关键否定断言均配有牙自证；
 *   收尾打印统一计数并显式 process.exit。
 * 跑法：env -u ELECTRON_RUN_AS_NODE node _check_v215_katex.js
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

// ---- 注释剥离（保留字符串/模板/正则字面量）:避免注释里出现通道名 / 十六进制色值污染断言 ----
function stripJsComments(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let prevSig = '';
  const REGEX_PREV = /[=(,:[!&|?{};+\-*%<>~^]/;
  const KW_PREV = /^(return|typeof|instanceof|in|of|new|delete|void|case|do|else|yield|await)$/;
  while (i < n) {
    const c = src[i];
    const c2 = src[i + 1];
    if (c === '/' && c2 === '/') { i += 2; while (i < n && src[i] !== '\n') i++; continue; } // 行注释
    if (c === '/' && c2 === '*') { i += 2; while (i < n && !(src[i] === '*' && src[i + 1] === '/')) i++; i += 2; continue; } // 块注释
    if (c === '"' || c === "'" || c === '`') {
      const q = c; out += c; i++;
      while (i < n) {
        if (src[i] === '\\') { out += src[i] + (src[i + 1] || ''); i += 2; continue; }
        if (src[i] === q) { out += q; i++; break; }
        out += src[i]; i++;
      }
      prevSig = q; continue;
    }
    if (c === '/' && (prevSig === '' || REGEX_PREV.test(prevSig) || KW_PREV.test(prevSig))) {
      out += c; i++;
      let inClass = false;
      while (i < n) {
        const d = src[i];
        if (d === '\\') { out += d + (src[i + 1] || ''); i += 2; continue; }
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '\n') break;
        else if (d === '/' && !inClass) { out += d; i++; break; }
        out += d; i++;
      }
      while (i < n && /[a-z]/i.test(src[i])) { out += src[i]; i++; }
      prevSig = '/'; continue;
    }
    out += c;
    if (!/\s/.test(c)) prevSig = c;
    i++;
  }
  return out;
}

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

// 从源码提取平衡花括号的函数体/对象文本（跳字符串/模板/正则字面量内的花括号，如 [^;}]）
function extractBalanced(src, anchor) {
  const i = src.indexOf(anchor);
  if (i < 0) return null;
  const s = src.indexOf('{', i);
  if (s < 0) return null;
  const REGEX_PREV = /[=(,:[!&|?{};+\-*%<>~^]/;
  const KW_PREV = /^(return|typeof|instanceof|in|of|new|delete|void|case|do|else|yield|await)$/;
  let depth = 0, j = s, prevSig = '';
  while (j < src.length) {
    const c = src[j];
    if (c === '"' || c === "'" || c === '`') {
      const q = c; j++;
      while (j < src.length) { if (src[j] === '\\') { j += 2; continue; } if (src[j] === q) { j++; break; } j++; }
      prevSig = q; continue;
    }
    if (c === '/' && (prevSig === '' || REGEX_PREV.test(prevSig) || KW_PREV.test(prevSig))) {
      j++; let inClass = false;
      while (j < src.length) {
        const d = src[j];
        if (d === '\\') { j += 2; continue; }
        if (d === '[') inClass = true;
        else if (d === ']') inClass = false;
        else if (d === '/' && !inClass) { j++; break; }
        else if (d === '\n') break;
        j++;
      }
      while (j < src.length && /[a-z]/i.test(src[j])) j++;
      prevSig = '/'; continue;
    }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(s, j + 1); }
    if (!/\s/.test(c)) prevSig = c;
    j++;
  }
  return null;
}

const MAIN = stripJsComments(readSrc('main.js'));
const PKG_RAW = readSrc('package.json');
const INDEX = readSrc('index.html');
const STYLES = readSrc('styles.css');

// 真实 katex + marked（与主进程同源）
const katex = require('katex');
const { Marked } = require('marked');
const escHl = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
// ★ 提取 main.js **真实**的 KATEX_OPTS + renderMath（含性能闸/原样回落），每次调用新建 → 计数器全新，
//   保证测的是主进程源码而非门禁副本（性能闸回落断言因此可判定「恰好 50 条」）。
function realRenderMath(src) {
  const s = src || MAIN;
  const ob = extractBalanced(s, 'const KATEX_OPTS =');
  const rb = extractBalanced(s, 'const renderMath = (tex, displayMode) =>');
  if (!ob || !rb) return null;
  return new Function('katex', 'escHl',
    'const KATEX_OPTS = ' + ob + ';\n' +
    'let mathCount = 0;\n' +
    'const renderMath = function (tex, displayMode) ' + rb + ';\n' +
    'return renderMath;')(katex, escHl);
}

// 从任意源码文本提取 katexExtensions 并实例化（供真值集成 + 有牙变异复用）；rm = 注入的 renderMath
function extsFromSrc(src, rm) {
  const body = extractBalanced(src, 'function katexExtensions(');
  if (!body || !rm) return null;
  return new Function('renderMath', 'function katexExtensions(renderMath)' + body + '\nreturn katexExtensions(renderMath);')(rm);
}
function renderWith(exts, md) {
  const m = new Marked({ gfm: true, breaks: false });
  m.use({ extensions: exts });
  return m.parse(md);
}
const hasKatex = (exts, md) => renderWith(exts, md).indexOf('class="katex') >= 0;

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38');
// ============================================================
const handleCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38（本批零新增通道）', 'count=' + handleCount);
ok(MAIN.indexOf('ipcMain.handle(') >= 0, 'A2 反向哨兵：剥注释后仍能读到 ipcMain.handle（剥离器未误伤代码）');
hasTeeth('A handle 计数', (src) => (src.match(/ipcMain\.handle\(/g) || []).length === 38,
  MAIN, MAIN + "\nipcMain.handle('evil:new', () => {});\n");

// ============================================================
section('B. package.json：katex 精确版本 + build.files 白名单');
// ============================================================
let PKG = null;
try { PKG = JSON.parse(PKG_RAW); } catch (_) { PKG = null; }
ok(!!PKG, 'B0 package.json 可解析');
const kv = (PKG && PKG.dependencies && PKG.dependencies.katex) || '';
ok(/^\d+\.\d+\.\d+$/.test(kv), 'B1 ★ dependencies.katex 钉精确版本（无 ^ / ~）', 'katex=' + JSON.stringify(kv));
const files = (PKG && PKG.build && PKG.build.files) || [];
ok(files.indexOf('node_modules/katex/dist/**') >= 0, 'B2 ★ build.files 含 "node_modules/katex/dist/**"');
ok(files.indexOf('node_modules/katex/package.json') >= 0, 'B3 ★ build.files 含 "node_modules/katex/package.json"');
hasTeeth('B build.files 白名单', (src) => {
  let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
  return ((j.build && j.build.files) || []).indexOf('node_modules/katex/dist/**') >= 0;
}, PKG_RAW, PKG_RAW.replace('"node_modules/katex/dist/**",', ''));

// ============================================================
section('C. index.html：katex.min.css <link> 位于 styles.css 之前');
// ============================================================
const iKatex = INDEX.indexOf('<link rel="stylesheet" href="node_modules/katex/dist/katex.min.css" />');
const iStyles = INDEX.indexOf('<link rel="stylesheet" href="styles.css" />');
ok(iKatex >= 0 && iStyles >= 0 && iKatex < iStyles,
  'C1 ★ katex.min.css 在 styles.css 之前（主题变量覆盖靠后者胜，公式样式先于主题）', 'katex@' + iKatex + ' styles@' + iStyles);

// ============================================================
section('D. main.js 源码：扩展 / 守卫 / throwOnError / 性能闸 / 导出 helper');
// ============================================================
ok(/require\('katex'\)/.test(MAIN), 'D1 ★ main.js require("katex")（主进程允许 npm 依赖）');
ok(MAIN.indexOf("name: 'katexMathBlock'") >= 0 && MAIN.indexOf("name: 'katexMathInline'") >= 0,
  'D2 ★ 两个 marked 扩展 katexMathBlock + katexMathInline 均存在');
ok(MAIN.indexOf('...katexExtensions(renderMath)') >= 0, 'D2b 追加进同一个 marked.use 的 extensions 数组');
ok(MAIN.indexOf('mathCount > 200') >= 0, 'D2c ★ 性能闸：mathCount > 200 回落转义文本（先例 hlBlockCount>80）');
ok(/throwOnError:\s*false/.test(MAIN), 'D3 ★ 渲染选项 throwOnError:false');
hasTeeth('D3 throwOnError:false', (src) => /throwOnError:\s*false/.test(src),
  MAIN, MAIN.replace('throwOnError: false', 'throwOnError: true'));
ok((MAIN.match(/katexCssForExport\(/g) || []).length >= 3,
  'D5 ★ katexCssForExport 1 定义 + 2 调用（export:html / export:pdf 共用）',
  'occurrences=' + (MAIN.match(/katexCssForExport\(/g) || []).length);
hasTeeth('D5 katexCssForExport 接入导出两路', (src) => (src.match(/katexCssForExport\(/g) || []).length >= 3,
  MAIN, MAIN.split('katexCssForExport(').join('noSuchHelper('));
ok(/function katexExtensions\(renderMath\)/.test(MAIN), 'D6 katexExtensions 独立成工厂函数（可被本门禁真跑）');
ok(MAIN.indexOf('[^\\n`$]+?') >= 0, 'D6b ★ 行内内容字符类显式排除反引号（codespan 保护判据）');
ok(MAIN.indexOf('(?!\\$)(?!\\s)') >= 0, 'D7 ★ 行内守卫：开 $ 后不得紧跟空白 (?!\\s)');

// D6/D7 有牙自证 —— 用**真值集成**证明判据翻假（不只是源码串匹配）
hasTeeth('D6 反引号排除（含反引号的 $…$ 不渲染）', (src) => {
  let e = null; try { e = extsFromSrc(src, realRenderMath(src)); } catch (_) { return false; }
  return !!e && hasKatex(e, 'x $a`b$ y') === false;
}, MAIN, MAIN.replace('([^\\n`$]+?)', '([^\\n$]+?)'));
hasTeeth('D7 行内守卫1（开 $ 后紧空白不成公式）', (src) => {
  let e = null; try { e = extsFromSrc(src, realRenderMath(src)); } catch (_) { return false; }
  return !!e && hasKatex(e, 'x $ 5$ y') === false;
}, MAIN, MAIN.replace('(?!\\$)(?!\\s)', '(?!\\$)'));

// ============================================================
section('E. 真值集成：真实 marked + 真实 katex + 源码提取的扩展');
// ============================================================
const E = extsFromSrc(MAIN, realRenderMath(MAIN));
ok(!!E && E.length === 2, 'E0 ★ 从 main.js 源码提取 katexExtensions 并实例化（2 个扩展）');
if (E) {
  ok(hasKatex(E, '行内 $a^2+b^2$ 完') === true, 'E1 正向：行内 $…$ → .katex');
  ok(hasKatex(E, '$$\n\\int_0^1 x^2 dx\n$$') === true, 'E2 正向：块级 $$…$$ → .katex-display');
  ok(hasKatex(E, '```\n$a^2+b^2$\n```') === false, 'E3 ★ 代码块（```）内 $…$ 原样输出（无 .katex）');
  ok(hasKatex(E, '看 `$x$` 这里') === false, 'E4 ★ 行内代码 `$x$` 原样输出（无 .katex）');
  ok(hasKatex(E, 'x $ 5$ y') === false, 'E5 ★ 守卫1：开 $ 后紧空白（$ 5$）不成公式');
  ok(hasKatex(E, 'x $ 5 $ y') === false, 'E5b 守卫1：$ 5 $ 不成公式');
  ok(hasKatex(E, 'x $5 $ y') === false, 'E6 ★ 守卫2：闭 $ 前是空白（$5 $）不成公式');
  ok(hasKatex(E, '价格 $5 到 $6 元') === false, 'E7 ★ 守卫3：货币场景「价格 $5 到 $6」不成公式');
  const escOut = renderWith(E, '\\$5 元');
  ok(hasKatex(E, '\\$5 元') === false && escOut.indexOf('$5') >= 0, 'E8 ★ 转义 \\$5 → 输出字面 $5（不成公式）', JSON.stringify(escOut));
  ok(hasKatex(E, 'a `code` then $x$') === true, 'E9 行内代码旁的真公式仍渲染');
}

// ============================================================
section('F. katexCssForExport 真值：条件注入 + 自包含');
// ============================================================
const cssBody = extractBalanced(MAIN, 'function katexCssForExport(');
ok(!!cssBody, 'F0 从 main.js 源码提取 katexCssForExport');
if (cssBody) {
  let cssFn = null;
  try {
    cssFn = new Function('fs', 'path', '__dirname',
      'function katexCssForExport(html)' + cssBody + '\nreturn katexCssForExport;')(fs, path, ROOT);
  } catch (e) { cssFn = null; }
  ok(typeof cssFn === 'function', 'F0b katexCssForExport 可实例化');
  if (typeof cssFn === 'function') {
    ok(cssFn('这是不含公式的正文，价格 5 元。') === '', 'F1 ★ 不含公式 → 返回空串（导出体积零变化）');
    const css = cssFn('<p><span class="katex">x</span></p>');
    ok(css.length > 0, 'F2 含公式 → 返回非空 CSS');
    ok(css.length > 20000, 'F3 内联完整 KaTeX CSS（>20KB）', 'len=' + css.length);
    ok(/data:font\/woff2;base64,[A-Za-z0-9+/]{100,}/.test(css), 'F4 ★ @font-face 字体重写为 base64 data: URI');
    ok(css.indexOf('url(fonts/') < 0, 'F5 ★ 自包含：无残留 fonts/ 相对引用');
  }
}

// ============================================================
section('G. styles.css 追加块：零字面色值');
// ============================================================
const blockStart = STYLES.indexOf('v2.15 批2 KaTeX 数学公式主题兼容');
ok(blockStart >= 0, 'G1 styles.css 含 "v2.15 批2 KaTeX" 主题块');
if (blockStart >= 0) {
  const block = STYLES.slice(blockStart);
  const noComment = block.replace(/\/\*[\s\S]*?\*\//g, ''); // 先剥注释
  const hexes = noComment.match(/#(?:[0-9a-fA-F]{6}|[0-9a-fA-F]{3})\b/g) || [];
  ok(hexes.length === 0, 'G2 ★ 主题块零字面色值（剥注释后扫十六进制）', hexes.length ? 'found=' + hexes.join(',') : '');
  ok(noComment.indexOf('var(--text') >= 0, 'G3 主题块用既有变量 --text 兜底公式前景');
}

// ============================================================
section('H. 块级 $$ start off-by-one 修复 + 性能闸原样回落');
// ============================================================
// marked 调块扩展 start 时传 src.slice(1)（marked.cjs:1403），再把返回值 +1 当下标裁段落（:1412）。
//   → start 里用 ^ 锚点会把「绝对下标 1 处的 $$」误判为行首，段落被提前切断（假阳性 / 静默软换行）。
//   修法：start 只匹配**前面有换行**的 $$（/\n\$\$/），$$ 在下标 0 的情形由 block tokenizer 首位兜住。
const HE = extsFromSrc(MAIN, realRenderMath(MAIN));
ok(!!HE, 'H0 ★ 提取 main.js 真实 katexExtensions + 真实 renderMath');
if (HE) {
  const o1 = renderWith(HE, 'a$$x$$');
  ok(o1.indexOf('katex-display') < 0 && o1.indexOf('<p>a$$x$$</p>') >= 0,
    'H1 ★ a$$x$$ → 无块级公式（假阳性消除），原样 <p>a$$x$$</p>', JSON.stringify(o1));
  [['a$$x$$b', 'a$$x$$b'], ['x$$y', 'x$$y'], ['设$$x$$为', '设$$x$$为']].forEach(([md], k) => {
    const o = renderWith(HE, md);
    const p = /<p>([\s\S]*)<\/p>/.exec(o);
    ok(!!p && p[1].indexOf('\n') < 0 && p[1].indexOf('$$') >= 0,
      'H2.' + (k + 1) + ' ★ ' + JSON.stringify(md) + ' → <p> 内无软换行、原样输出', JSON.stringify(o));
  });
  ok(renderWith(HE, '$$x$$').indexOf('katex-display') >= 0, 'H3 回归：文首 $$x$$ 仍产出 katex-display');
  ok(renderWith(HE, 'para\n\n$$\nx=1\n$$\n\nend').indexOf('katex-display') >= 0, 'H4 回归：空行分隔块级仍渲染');
  ok(renderWith(HE, 'para1\n$$\nx=1\n$$\npara2').indexOf('katex-display') >= 0,
    'H5 ★ 回归：无空行打断段落仍渲染（派单稿 ⑦b 保留，不改「必须空行」）');
  ok(renderWith(HE, 'a $x$ b').indexOf('class="katex"') >= 0, 'H6 回归：行内 $x$ 仍渲染');
}
// 性能闸回归：fresh 计数器（realRenderMath 每次新建）→ 250 公式恰 50 条回落，且回落含 $ 定界符
const HP = extsFromSrc(MAIN, realRenderMath(MAIN));
if (HP) {
  const long = Array.from({ length: 250 }, (_, i) => '$x_{' + (i + 1) + '}$').join('\n');
  const out = renderWith(HP, long);
  const raws = out.match(/<span class="katex-raw">[^<]*<\/span>/g) || [];
  ok(raws.length === 50, 'H7 ★ 250 公式 → 恰 50 条回落（第 201..250 条）', 'raws=' + raws.length);
  ok(raws.length > 0 && raws.every((s) => /\$x_\{\d+\}\$/.test(s)),
    'H8 ★ 回落文本保留 $ 定界符（原样输出 $x_{n}$，非裸 tex）', JSON.stringify(raws[0] || ''));
  ok(raws.length > 0 && raws[0].indexOf('$x_{201}$') >= 0, 'H9 ★ 首条回落 = $x_{201}$（边界正确）', JSON.stringify(raws[0] || ''));
}
// 有牙自证：把块级 start 变异回 /^\$\$/m → H1 必翻红
hasTeeth('H1 块级 start off-by-one（改回 ^ 锚点即翻红）', (src) => {
  let e = null; try { e = extsFromSrc(src, realRenderMath(src)); } catch (_) { return false; }
  if (!e) return false;
  const o = renderWith(e, 'a$$x$$');
  return o.indexOf('katex-display') < 0 && o.indexOf('<p>a$$x$$</p>') >= 0;
}, MAIN, MAIN.replace(
  'start(src) { const m = /\\n\\$\\$/.exec(src); return m ? m.index + 1 : undefined; },',
  'start(src) { const i = src.search(/^\\$\\$/m); return i < 0 ? undefined : i; },'));

// ============================================================
console.log('\n============================================');
console.log('  v2.15 批2 KaTeX 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
