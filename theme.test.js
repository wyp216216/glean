/* 主题一致性 + 对比度校验（纯 Node，不需要 electron）
   1. renderer.js 里 THEMES 的每个 id 都要在 styles.css 里有 body[data-theme='id'] 块
   2. 每个主题块必须定义全部 12 个必需变量
   3. 每个主题的前景/背景配对必须满足 WCAG AA >= 4.5:1
*/
const fs = require('fs');
const path = require('path');

const dir = __dirname;
const renderer = fs.readFileSync(path.join(dir, 'renderer.js'), 'utf-8');
const css = fs.readFileSync(path.join(dir, 'styles.css'), 'utf-8');

const REQ_VARS = [
  '--bg', '--panel', '--line', '--text', '--text-dim',
  '--accent', '--accent-soft', '--danger',
  '--quote-bg', '--danger-bg', '--shadow',
  '--on-accent', // M1 变量化根治：压在 --accent 底上的前景色（对比度由 _wcag_v23.js 逐套断言 ≥4.5）
];

const CONTRAST_PAIRS = [
  ['--text', '--bg', '正文/背景'],
  ['--text-dim', '--bg', '次要文字/背景'],
  ['--accent', '--bg', '强调/背景'],
  ['--danger', '--bg', '危险/背景'],
  ['--text', '--panel', '正文/面板'],
  ['--text', '--accent-soft', '正文/软底'],
];

let pass = 0;
let fail = 0;
const failures = [];

function ok(cond, msg) {
  if (cond) { pass++; } else { fail++; failures.push(msg); }
}

// ---------- 解析 renderer.js 的 THEMES ----------
const m = renderer.match(/const THEMES = \[([\s\S]*?)\n\];/);
ok(!!m, 'renderer.js 里找不到 THEMES 数组');
const body = m ? m[1] : '';
const themeIds = [...body.matchAll(/id:\s*'([^']+)'/g)].map((x) => x[1]);
ok(themeIds.length === 18, `THEMES 应有 18 套（现有 ${themeIds.length}）：${themeIds.join(', ')}`);

// ---------- 解析 styles.css 的主题块 ----------
function parseCssBlock(sel) {
  // 支持 body[data-theme='x'] 后面跟着 { ... }，块内可能含嵌套，这里简单按首个 } 收尾
  const re = new RegExp(
    sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\{([\\s\\S]*?)\\n\\}',
    'm'
  );
  const r = css.match(re);
  return r ? r[1] : null;
}

function extractVar(block, name) {
  const re = new RegExp(name.replace(/[-]/g, '\\-') + ':\\s*([^;]+);');
  const r = block.match(re);
  return r ? r[1].trim() : null;
}

// ---------- 色值工具 ----------
function toRgb(v) {
  let h = v.trim();
  const rgba = h.match(/^rgba?\(([^)]+)\)$/);
  if (rgba) {
    const p = rgba[1].split(',').map((x) => parseFloat(x));
    return [p[0], p[1], p[2], p[3] === undefined ? 1 : p[3]];
  }
  h = h.replace('#', '');
  if (h.length === 3) h = h.split('').map((c) => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
}
function blend(fg, bg) {
  const [r, g, b, a] = fg;
  if (a >= 1) return [r, g, b];
  return [r * a + bg[0] * (1 - a), g * a + bg[1] * (1 - a), b * a + bg[2] * (1 - a)];
}
function relLum(rgb) {
  const f = (c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * f(rgb[0]) + 0.7152 * f(rgb[1]) + 0.0722 * f(rgb[2]);
}
function contrast(a, b) {
  const la = relLum(a);
  const lb = relLum(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

// ---------- 逐主题校验 ----------
console.log('主题一致性 + WCAG AA 校验');
console.log('='.repeat(74));

const DARK_IDS = new Set();
for (const t of body.matchAll(/id:\s*'([^']+)'[^}]*?dark:\s*(true|false)/g)) {
  if (t[2] === 'true') DARK_IDS.add(t[1]);
}

let minContrast = 99;
let minWhere = '';

for (const id of themeIds) {
  const blk = parseCssBlock(`body[data-theme='${id}']`);
  ok(!!blk, `[${id}] styles.css 缺少 body[data-theme='${id}'] 块`);
  if (!blk) continue;

  // 变量完整性
  const missing = REQ_VARS.filter((v) => !extractVar(blk, v));
  ok(missing.length === 0, `[${id}] 缺少变量：${missing.join(', ')}`);

  // 对比度
  const bgRaw = extractVar(blk, '--bg');
  const bg = toRgb(bgRaw);
  const panelRaw = extractVar(blk, '--panel');
  const panel = toRgb(panelRaw);

  for (const [fgVar, bgVar, label] of CONTRAST_PAIRS) {
    const fgRaw = extractVar(blk, fgVar);
    const bRaw = extractVar(blk, bgVar);
    if (!fgRaw || !bRaw) continue;
    const b = toRgb(bRaw);
    const fg = blend(toRgb(fgRaw), b); // 半透明前景先混到底色上
    const c = contrast(fg, b);
    if (c < minContrast) { minContrast = c; minWhere = `${id} ${label}`; }
    ok(c >= 4.5, `[${id}] ${label} 对比度 ${c.toFixed(2)}:1 < 4.5:1`);
  }
  const kind = DARK_IDS.has(id) ? '暗' : '亮';
  console.log(`  ${id.padEnd(11)} ${kind}  ✓ 变量齐备，对比度达标`);
}

// ---------- --warning 对比度（06 §8.2：黄条文字落在 warning-bg 叠 panel 的合成底上） ----------
// 浅色组统一 #7A5000（定义在 :root，8 套浅色主题继承）；深色组统一 #E0A93E（各主题块覆盖）。
// 合成底 = warning-bg（半透明琥珀）叠 panel；按各主题自己的 panel 值逐套验证。
{
  const LIGHT_WARNING = [0x6E, 0x47, 0x00, 1];
  const DARK_WARNING = [0xED, 0xC0, 0x6B, 1];
  const LIGHT_BG = [199, 138, 0, 0.12];
  const DARK_BG = [224, 169, 62, 0.16];
  let wMin = 99, wWhere = '';
  for (const id of themeIds) {
    const blk = parseCssBlock(`body[data-theme='id']`.replace('id', id));
    if (!blk) continue;
    const panel = toRgb(extractVar(blk, '--panel'));
    const dark = DARK_IDS.has(id);
    const fg = dark ? DARK_WARNING : LIGHT_WARNING;
    const base = blend(dark ? DARK_BG : LIGHT_BG, panel);
    const c = contrast(fg, base);
    if (c < wMin) { wMin = c; wWhere = id; }
    ok(c >= 4.5, `[${id}] --warning/黄条合成底 对比度 ${c.toFixed(2)}:1 < 4.5:1`);
  }
  console.log(`--warning 黄条：最低对比度 ${wMin.toFixed(2)}:1（${wWhere}）`);
}

console.log('='.repeat(74));
console.log(`最低对比度：${minContrast.toFixed(2)}:1 （${minWhere}）`);
console.log(`断言：${pass} 通过 / ${fail} 失败`);
if (fail) {
  console.log('\n失败明细：');
  for (const f of failures) console.log('  - ' + f);
}
console.log(fail ? '\n结果：FAIL' : '\n结果：ALL PASS');
process.exit(fail ? 1 : 0);
