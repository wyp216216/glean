/* _wcag_cm_v212.js —— v2.12 CodeMirror 代码高亮 Token 对比度门禁
 *
 * 背景：v2.12 把编辑器内核换成 CodeMirror 5，语法着色从「Token 一律塌缩到 --accent」
 *   改为「结构 Token 保留语义色、代码块内部 Token 走 --hl-* 变量表」。这条改动把一批
 *   老 --hl-* 取值重新推到台前——它们在 v2.5 是按 **--panel** 锚定调的，本次着色的实际
 *   底是编辑器正文的 **--bg**（CodeMirror 的 .CodeMirror 背景），底更亮 → 对比度更低。
 *   所以本门禁一律**锚 --bg**（不许锚 --panel），把 18 套主题 × 8 个 Token 逐格实测。
 *
 * 三条硬门槛：
 *   ① 组 1：18 套主题 × 8 个 --hl-*（keyword/string/comment/number/function/tag/attr/type）
 *      对**该主题的 --bg** ≥ 4.5:1。代码是**文本**，按 WCAG 2.1 AA 1.4.3 正文对比度 4.5:1
 *      （不是图形的 3:1）。
 *   ② 组 2：--text-dim 对**该主题的 --bg** ≥ 4.5:1。--text-dim 是编辑器里一大票
 *      正文性前景的承色：占位提示（placeholder）、格式化标记（cm-formatting）、
 *      cm-url / cm-quote / cm-meta / cm-operator / cm-punctuation 等；行号槽（gutter）
 *      若开启亦走它（本轮 **lineNumbers:false**，槽不渲染，但变量口径要保住）。
 *   ③ 组 3：反向控制——把 --hl-string 换回旧值 #50a14f（浅色组），**必须**被判失败。
 *      这是「有牙自证」：证明这台门禁真能把该修的旧值拦下来，不是只会印 ✓。
 *
 * 解析口径：直接复用同目录 `_wcag_chart_v29.js` 150-181 行的 styles.css 解析段
 *   （块正则 / :root,html 累积 base / body[data-theme='x'] 取主题键 / varsOf 合并 base）。
 *   **必须合并 base**：浅色组 8 个 --hl-* 只在 `:root, body[data-theme='light'],
 *   body[data-theme='paper']` 这一联合块里声明，其余 9 套浅色主题靠 CSS 层叠继承；
 *   不合并 base → 那 9 套取到 undefined → NaN → 假通过。已被组 3 用旧值兜住底。
 *
 * 门禁只认「styles.css 实际落盘」：脚本**不内联任何色板**（除组 3 反向控制刻意用的旧值外）。
 * 任何一格不达标 → 就地改 styles.css 里该主题的值再重跑；本脚本是放行门槛之一。
 */
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}

const CONTRAST_MIN = 4.5;   // WCAG 2.1 AA 1.4.3 正文文本
const OLD_STRING = '#50a14f'; // v2.5 旧值，组 3 反向控制专用

// 18 套主题（顺序照 UI 规范表）。light 是 paper 的别名（styles.css 里同块），不计入。
const LIGHT = ['paper', 'sepia', 'green', 'celadon', 'sujuan', 'yuguo', 'songci', 'taoyao', 'zhi', 'yan'];
const DARK = ['dark', 'night', 'ink', 'songyan', 'gongqiang', 'dunhuang', 'xinghan', 'mo'];
const THEMES = LIGHT.concat(DARK);
const TOKENS = ['keyword', 'string', 'comment', 'number', 'function', 'tag', 'attr', 'type'];

// ============================ 颜色数学 ============================
function hexRGB(hex) {
  const h = String(hex).trim().replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 1, 2].map((i) => parseInt(full.slice(i * 2, i * 2 + 2), 16));
}
/** WCAG 相对亮度（sRGB 线性化后加权）。阈值取 0.03928（WCAG 2.1 旧版 sRGB 分段常数）。 */
function hexLum(hex) {
  const lin = hexRGB(hex).map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(fg, bg) {
  const a = hexLum(fg), b = hexLum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const r2 = (x) => Math.round(x * 100) / 100;
const pad = (s, n) => { s = String(s); return s + ' '.repeat(Math.max(0, n - s.length)); };

// ============================ 解析 styles.css（复用 _wcag_chart_v29.js 150-181 行） ============================
// 必须先剥注释：规范说明块里也写着 `--hl-*` 这类字样，不剥会把说明当声明。
const cssRaw = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');

const base = {};            // :root（= 默认米白）声明的变量，作为所有主题的继承基底（CSS 层叠语义）
const declared = new Map(); // themeKey -> 该主题所有块累计声明（含后续分组块的覆盖）
let blk;
const blkRe = /([^{}]+)\{([^{}]*)\}/g;
while ((blk = blkRe.exec(css)) !== null) {
  const sels = blk[1].split(',').map((s) => s.trim()).filter(Boolean);
  const decls = {};
  for (const d of blk[2].matchAll(/--([a-z0-9-]+)\s*:\s*([^;]+);/g)) decls[d[1]] = d[2].trim();
  if (!Object.keys(decls).length) continue;
  let hasRoot = false;
  const keys = [];
  for (const s of sels) {
    if (s === ':root' || s === 'html') hasRoot = true;
    const t = /^body\[data-theme='([a-z]+)'\]$/.exec(s);
    if (t) keys.push(t[1]);
  }
  if (hasRoot) Object.assign(base, decls);
  for (const k of keys) {
    const cur = declared.get(k) || {};
    Object.assign(cur, decls);
    declared.set(k, cur);
  }
}
/** 该主题的有效变量（CSS 层叠：:root 基底 → 本主题块覆盖） */
function varsOf(id) { return Object.assign({}, base, declared.get(id) || {}); }

console.log('===== v2.12 CodeMirror 代码高亮 Token 对比度门禁（18 套主题 × 8 token，锚 --bg） =====');
console.log('阈 = ' + CONTRAST_MIN + ':1（WCAG 2.1 AA 1.4.3 正文文本；代码是文本不是图形）');

// ============================ 前置：解析完整性 ============================
console.log('\n--- 0. 前置：变量落地完整性 ---');
ok(!!base.bg && !!base['text-dim'], ':root 基线可解析（--bg / --text-dim 都在）',
  'bg=' + base.bg + ' text-dim=' + base['text-dim']);
const lightHl = varsOf('paper');
ok(TOKENS.every((k) => !!lightHl['hl-' + k]),
  '浅色组 8 个 --hl-* 均可解析（:root 联合块声明 → varsOf 合并 base 后可见）',
  TOKENS.map((k) => lightHl['hl-' + k]).join(' '));
ok(!!lightHl['hl-keyword'] && !!base['hl-keyword'],
  '基线 base 里也有 --hl-keyword（证明 8 个 hl 变量确实写在 :root 联合块）',
  'base.hl-keyword=' + base['hl-keyword']);

// ============================ 组 1：18 × 8 token vs --bg ============================
console.log('\n--- 组 1：18 套 × 8 token 对**该主题 --bg** ≥ ' + CONTRAST_MIN + ':1 ---');
console.log('  ' + pad('主题', 10) + pad('--bg', 10) + TOKENS.map((t) => pad(t.slice(0, 7), 8)).join('') + '组内最紧');
const rows = [];
let minCell = { v: Infinity, t: '', k: '' };
for (const t of THEMES) {
  const v = varsOf(t);
  const bg = v.bg;
  if (!bg) { ok(false, '[' + t + '] --bg 解析失败', ''); continue; }
  const cells = {};
  const bad = [];
  for (const tok of TOKENS) {
    const hex = v['hl-' + tok];
    if (!hex) { ok(false, '[' + t + '] --hl-' + tok + ' 解析失败', ''); cells[tok] = null; continue; }
    const ratio = r2(contrast(hex, bg));
    cells[tok] = { hex, ratio };
    if (ratio < minCell.v) minCell = { v: ratio, t, k: tok };
    if (ratio < CONTRAST_MIN) bad.push(tok + '(' + hex + ')=' + ratio);
  }
  rows.push({ t, bg, cells });
  const badCell = TOKENS.reduce((m, tok) => (cells[tok] && cells[tok].ratio < m.ratio ? cells[tok] : m), { ratio: Infinity });
  const tightest = TOKENS.reduce((m, tok) => (cells[tok] && cells[tok].ratio < m.ratio ? cells[tok] : m), { hex: '', ratio: Infinity, tok: '' });
  ok(bad.length === 0,
    '[' + t + '] 8 个 --hl-* vs --bg ' + bg + ' 全部 ≥ ' + CONTRAST_MIN + ':1',
    bad.length ? '未过：' + bad.join(' / ') : ('最紧 ' + r2(tightest.ratio) + ':1'));
  // 打印矩阵行
  console.log('  ' + pad(t, 10) + pad(bg, 10)
    + TOKENS.map((tok) => pad(cells[tok] ? cells[tok].ratio.toFixed(2) : '--', 8)).join('')
    + r2(tightest.ratio));
}
console.log('\n  ★ 全局最紧格：' + minCell.t + ' / --hl-' + minCell.k + ' = ' + minCell.v.toFixed(3) + ':1');
ok(minCell.v >= CONTRAST_MIN,
  '全 144 格实测：最紧格 ' + minCell.t + '/--hl-' + minCell.k + ' = ' + minCell.v.toFixed(3) + ':1 ≥ ' + CONTRAST_MIN + ':1',
  '共 ' + (THEMES.length * TOKENS.length) + ' 格');

// ============================ 组 2：--text-dim vs --bg ============================
console.log('\n--- 组 2：--text-dim 对**该主题 --bg** ≥ ' + CONTRAST_MIN + ':1（占位/格式化/次要 Token；行号槽若开亦走它） ---');
let minDim = { v: Infinity, t: '' };
for (const t of THEMES) {
  const v = varsOf(t);
  const bg = v.bg, dim = v['text-dim'];
  if (!bg || !dim) { ok(false, '[' + t + '] --bg 或 --text-dim 解析失败', JSON.stringify({ bg, dim })); continue; }
  const ratio = r2(contrast(dim, bg));
  if (ratio < minDim.v) minDim = { v: ratio, t };
  ok(ratio >= CONTRAST_MIN, '[' + t + '] --text-dim ' + dim + ' vs --bg ' + bg + ' ≥ ' + CONTRAST_MIN + ':1',
    '实测 ' + ratio + ':1');
}
console.log('  ★ --text-dim 最紧格：' + minDim.t + ' = ' + minDim.v.toFixed(3) + ':1');

// ============================ 组 3：反向控制（门有牙自证） ============================
console.log('\n--- 组 3：反向控制——把 --hl-string 换回旧值 ' + OLD_STRING + '（浅色组）必须判失败 ---');
const oldFail = [];
for (const t of LIGHT) {
  const bg = varsOf(t).bg;
  const ratio = r2(contrast(OLD_STRING, bg));
  if (ratio < CONTRAST_MIN) oldFail.push(t + '=' + ratio);
}
console.log('  旧值 ' + OLD_STRING + ' vs 各浅色 --bg 的实测：' + LIGHT.map((t) => t + ' ' + r2(contrast(OLD_STRING, varsOf(t).bg)).toFixed(2)).join(', '));
ok(oldFail.length > 0,
  '反向控制：旧值 ' + OLD_STRING + ' 在浅色组被本门禁判失败（门有牙）',
  oldFail.length + '/' + LIGHT.length + ' 套失败 → ' + oldFail.slice(0, 4).join(' / '));
// 换新值后同一格里必须过——对照出「这条断言真在测对比度」
const newStringOK = LIGHT.every((t) => contrast(varsOf(t)['hl-string'], varsOf(t).bg) >= CONTRAST_MIN);
ok(newStringOK, '对照：换成本次新 --hl-string 后浅色组全过（证明组 3 判的确实是对比度）',
  '新值 ' + varsOf('paper')['hl-string']);

// ============================ 导出侧真源对钉（组 4 / 组 5） ============================
// 背景（B3 复发口）：导出（HTML/PDF）走主进程 main.js 的 EXPORT_CSS 常量，与应用内 styles.css
//   的 --hl-* 是**两个真源**。只改一边 → 两边发散：导出产物 7/8 token 不达 AA、且应用内与导出
//   「同源异色」。组 4 把 main.js 的 EXPORT_CSS 与 styles.css `:root` 的 --hl-* **逐值对钉**；
//   组 5 因为「导出是独立表面、底色不同」，显式对导出底色再判一次 AA。
// 注意：本脚本自己也**一边读 main.js、一边读 styles.css**，各自解析后比，不做任何自比。
const MAIN_PATH = path.join(__dirname, 'main.js');
const mainSrc = fs.readFileSync(MAIN_PATH, 'utf8');

// 固定映射：EXPORT_CSS 选择器组 → :root 变量（组内首个选择器作该组的规范锚）
const HLJS_PAIR = [
  { token: 'keyword', sels: ['.hljs-keyword', '.hljs-literal'] },
  { token: 'string', sels: ['.hljs-string'] },
  { token: 'comment', sels: ['.hljs-comment', '.hljs-quote'] },
  { token: 'number', sels: ['.hljs-number'] },
  { token: 'function', sels: ['.hljs-title', '.hljs-title.function_'] },
  { token: 'tag', sels: ['.hljs-tag', '.hljs-name', '.hljs-section'] },
  { token: 'attr', sels: ['.hljs-attr', '.hljs-attribute', '.hljs-variable'] },
  { token: 'type', sels: ['.hljs-type', '.hljs-built_in', '.hljs-title.class_'] },
];

/** 从 main.js 源码解析 EXPORT_CSS（按关键字定位，不硬编码行号）：返回 { rules:[{sels,color}], preBg } */
function parseExport(src) {
  const start = src.indexOf('const EXPORT_CSS = [');
  const end = start < 0 ? -1 : src.indexOf('].join(', start);
  if (start < 0 || end < 0) return null;
  const strs = (src.slice(start, end).match(/'[^']*'/g) || []).map((s) => s.slice(1, -1));
  const rules = [];
  let preBg = null;
  for (const s of strs) {
    const m = /^([^{]+)\{([^}]*)\}\s*$/.exec(s.trim());
    if (!m) continue;
    const sels = m[1].split(',').map((x) => x.trim()).filter(Boolean);
    if (sels.some((x) => x.startsWith('.hljs-'))) {
      const c = /color:\s*(#[0-9a-fA-F]{3,6})/.exec(m[2]);
      rules.push({ sels, color: c ? c[1] : null });
    }
    if (sels.includes('pre')) {
      const b = /background:\s*(#[0-9a-fA-F]{3,6})/.exec(m[2]);
      if (b) preBg = b[1];
    }
  }
  return { rules, preBg };
}
/** 组 4 对钉报告：逐 token 给 found / missing / exp(:root) / got(EXPORT_CSS) / colorOk（大小写归一） */
function pairingReport(parsed, root) {
  return HLJS_PAIR.map((g) => {
    const rule = parsed.rules.find((r) => r.sels.includes(g.sels[0]));
    const missing = rule ? g.sels.filter((x) => !rule.sels.includes(x)) : g.sels.slice();
    const exp = (root['hl-' + g.token] || '').toLowerCase();
    const got = rule && rule.color ? rule.color.toLowerCase() : null;
    return { token: g.token, sels: g.sels, found: !!rule, missing, exp, got, colorOk: !!got && got === exp };
  });
}
/** 组 5：从 EXPORT_CSS 取每个 token 的导出色值（注意：取的是导出真源，不是 styles.css） */
function exportColorByToken(parsed) {
  const map = {};
  for (const g of HLJS_PAIR) {
    const rule = parsed.rules.find((r) => r.sels.includes(g.sels[0]));
    map[g.token] = rule && rule.color ? rule.color : null;
  }
  return map;
}

console.log('\n--- 组 4：导出对钉（main.js EXPORT_CSS 8 条 hljs 值 ≡ styles.css :root --hl-*，大小写归一） ---');
const parsedExport = parseExport(mainSrc);
if (!parsedExport) {
  ok(false, 'main.js 里未解析到 EXPORT_CSS 数组', MAIN_PATH);
} else {
  ok(parsedExport.rules.length === 8, 'EXPORT_CSS 恰好含 8 条 hljs 规则（无多余 / 无遗漏）',
    '实测 ' + parsedExport.rules.length + ' 条');
  const rep4 = pairingReport(parsedExport, base);
  for (const r of rep4) {
    ok(r.found, '[导出对钉] ' + r.sels[0] + ' 规则存在', r.sels.join(' / '));
    ok(r.missing.length === 0, '[导出对钉] ' + r.sels[0] + ' 规则覆盖该组全部选择器',
      r.missing.length ? '缺 ' + r.missing.join('、') : '全覆盖');
    ok(r.colorOk, '[导出对钉] --hl-' + r.token + '：EXPORT_CSS ' + (r.got || '?') + ' ≡ :root ' + (r.exp || '?'),
      r.colorOk ? '' : '两边发散，必须同步该值');
  }
  console.log('  对钉明细：' + rep4.map((r) => r.token + ' ' + (r.got || '?') + (r.colorOk ? '≡' : '≠') + (r.exp || '?')).join('  '));
  // 有牙自证：把 .hljs-string 在内存里换成旧值 → 组 4 必 FAIL（不碰磁盘 main.js）
  const mutated = mainSrc.replace(/(\.hljs-string\{color:)(#[0-9a-fA-F]{3,6})/, '$1' + OLD_STRING);
  const badAfter = pairingReport(parseExport(mutated), base).filter((r) => !r.colorOk).map((r) => r.token);
  ok(mutated !== mainSrc, '有牙自证（组 4）：内存变异 .hljs-string 命中（磁盘 main.js 未改）', '');
  ok(badAfter.includes('string'), '有牙自证（组 4）：.hljs-string 换旧值 ' + OLD_STRING + ' → 判 FAIL',
    badAfter.length ? '变异后失配：' + badAfter.join('、') : '无失配 ← 断言恒真/失效');
}

console.log('\n--- 组 5：导出可读性（EXPORT_CSS 8 个 hljs 色值 vs 导出 pre 底色 ≥ ' + CONTRAST_MIN + ':1） ---');
if (!parsedExport || !parsedExport.preBg) {
  ok(false, 'EXPORT_CSS 导出 pre 底色未解析到', '');
} else {
  const expBg = parsedExport.preBg;
  const colorByToken = exportColorByToken(parsedExport);
  ok(!!expBg, '[导出可读性] 导出 pre 底色已解析（取值，非硬编码）', 'pre background = ' + expBg);
  const rows5 = TOKENS.map((tok) => ({
    tok, hex: colorByToken[tok],
    ratio: colorByToken[tok] ? r2(contrast(colorByToken[tok], expBg)) : null,
  }));
  for (const x of rows5) {
    ok(x.ratio !== null && x.ratio >= CONTRAST_MIN,
      '[导出可读性] 导出 --hl-' + x.tok + ' (' + (x.hex || '?') + ') vs pre 底 ' + expBg + ' ≥ ' + CONTRAST_MIN + ':1',
      x.ratio === null ? '色值未解析' : '实测 ' + x.ratio + ':1');
  }
  const valid5 = rows5.filter((x) => x.ratio !== null);
  const tight5 = valid5.reduce((m, x) => (x.ratio < m.ratio ? x : m), valid5[0]);
  console.log('  导出侧实测比值：' + rows5.map((x) => x.tok + ' ' + (x.ratio === null ? '?' : x.ratio)).join(', '));
  console.log('  ★ 导出侧最紧格：' + tight5.tok + ' (' + tight5.hex + ') = ' + tight5.ratio.toFixed(3) + ':1');
  ok(tight5.ratio >= CONTRAST_MIN, '[导出可读性] 8 个最紧格 ' + tight5.tok + ' = ' + tight5.ratio.toFixed(3) + ':1 ≥ ' + CONTRAST_MIN + ':1', '');
  // 有牙自证（组 5）：把导出底色换成更暗的色 → 必有 token 判红（证明不是恒真）
  //   ★ 注：浅色组最暗底（songci #D6E4E1）在本组**不会**翻红——8 个导出色即便压在它上仍全 ≥4.5
  //     （组 1 已证 min 4.67）。故取一个**可证更暗**的灰（下方常量）作变异，使命中必然发生。
  const TEETH_BG = '#C0C0C0';
  const badBg = rows5.filter((x) => x.hex && contrast(x.hex, TEETH_BG) < CONTRAST_MIN).map((x) => x.tok);
  ok(badBg.length > 0, '有牙自证（组 5）：导出底色换更暗的 ' + TEETH_BG + ' → 有 token 判红（非恒真）',
    badBg.length ? '变暗后失配：' + badBg.join('、') : '无失配 ← 阈值反了 / 断言恒真，必须修');
}

// ============================ 收口 ============================
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) {
  console.log('失败项：');
  for (const f of fails) console.log('  - ' + f);
}
process.exit(fail ? 1 : 0);
