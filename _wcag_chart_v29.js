/* _wcag_chart_v29.js —— v2.9 P3 图表配色门禁（UI 规范块 E §E7「取值规则」逐套实测）
 *
 * 三条硬门槛（与 §E7 规则 1 / 4 / 6 一一对应）：
 *   ① 每个 --chart-* 对**该主题的 --panel** ≥ 3:1
 *      非文本图形对比度，WCAG 2.1 AA 1.4.11 —— 饼 / 条 / 线是图形元素，按 3:1 而非文本 4.5:1。
 *   ② --chart-1 ≡ 该主题 --accent
 *      §E7 规则 1：图表主色必须与全应用强调色同一锚点，否则「主系列」与全局语义色分叉。
 *   ③ 扇区两两可辨（§E7 规则 6「定案」，替换前稿的「相邻扇区明度差 ≥ 10%」）
 *      判据 = **ΔE2000**（CIEDE2000，含 Rt 旋转项）；阈值 **≥ 10**（定死，不许再降）。
 *      覆盖 = **全 6 对** 1-2/1-3/1-4/2-3/2-4/3-4 —— 不是只看邻边：邻边保「挨着的能分」，
 *        全 6 对把「斜对的也能分」一起保 ★ 含 (4-1) 首尾闭合边（饼 / 环上 chart-4 与 chart-1 贴着）。
 *      ★ **不设色相角门**：ΔE2000 的 ΔH′ 项已编码色相分离，再叠一道裸色相门属重复计分；
 *        且低彩度色（zhi #44403A、yan #57534E）色相角本身不稳，会造假失败。
 *      ★ 为什么不是「明度差 ≥ 10%」：分类色板（categorical）的准则是「等明度、分色相」，
 *        执行正确的结果恰恰是相邻明度接近（实测 18 套相邻 ΔL* 落在 0–8）；
 *        拿明度阶梯去判它，等于判「你按对的方式做了」——判据选错了度量。
 *      标准依据：WCAG 1.4.1 禁止「颜色是唯一信息通道」；本项目图表一律带 legend + 数值标签，
 *        颜色只承担**加速识别**，因此不强求明度阶梯是站得住的。
 *
 * 参考口径（不判失败，只打印，供后人肉眼复核）：
 *   ④ 全 6 对的最小 ΔE*ab / ΔL* / Lab 色相角差 —— 均非判据；色相角在本案只作对照量。
 *
 * 两个真源对钉：主色值以 `styles.css` **实际落盘**为准（脚本**不内联任何色板**）；同时第 3 组
 *   把 §E7 的 18 行取值表（文档）与 styles.css **逐值对钉**——任一真源单独改都会被抓出，
 *   避免「规范表 / 实现 / 断言」三方各自漂移（本轮就出过两处：songci / gongqiang 的 `--chart-3`）。
 * 允许就地微调：§E7 的 18 行是「按口径取值」而非逐值实算结果，任何一行不达标应
 * **就地改该主题块内的那个值**再重跑本脚本；这条断言是本次放行的门槛之一，别只信那张表。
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

const CONTRAST_MIN = 3;    // WCAG 2.1 AA 1.4.11 非文本图形
const DE2000_MIN = 10;     // 全 6 对 ΔE2000（§E7 规则 6 定案；阈值定死，不许再降）
const DL_INFO = 10;        // 参考口径：CIELAB ΔL*（前稿判据，现仅打印，不再判失败）
const DE_INFO = 20;        // 参考口径：全 6 对最小 ΔE*ab（仅打印）

// §E7 的 18 套主题（顺序照规范表）。light 是 paper 的别名（styles.css 里同块），不计入。
const THEMES = ['paper', 'sepia', 'green', 'celadon', 'sujuan', 'yuguo', 'songci', 'taoyao',
  'zhi', 'yan', 'dark', 'night', 'ink', 'songyan', 'gongqiang', 'dunhuang', 'xinghan', 'mo'];

// ============================ 颜色数学 ============================
function hexRGB(hex) {
  const h = String(hex).trim().replace('#', '');
  const full = h.length === 3 ? h.split('').map((c) => c + c).join('') : h;
  return [0, 1, 2].map((i) => parseInt(full.slice(i * 2, i * 2 + 2), 16));
}
/** WCAG 相对亮度（sRGB 线性化后加权） */
function hexLum(hex) {
  const lin = hexRGB(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(fg, bg) {
  const a = hexLum(fg), b = hexLum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
/** sRGB → CIELAB（D65）。用于 ΔL* 明度差与 ΔE*ab 可辨度。 */
function hexLab(hex) {
  const lin = hexRGB(hex).map((v) => {
    const c = v / 255;
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  const [r, g, b] = lin;
  const X = (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047;
  const Y = 0.2126 * r + 0.7152 * g + 0.0722 * b;
  const Z = (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883;
  const f = (t) => (t > 216 / 24389 ? Math.cbrt(t) : (841 / 108) * t + 4 / 29);
  const fx = f(X), fy = f(Y), fz = f(Z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}
function deltaE(a, b) {
  const A = hexLab(a), B = hexLab(b);
  return Math.sqrt((A[0] - B[0]) ** 2 + (A[1] - B[1]) ** 2 + (A[2] - B[2]) ** 2);
}
function deltaL(a, b) { return Math.abs(hexLab(a)[0] - hexLab(b)[0]); }
/** Lab 色相角 h_ab（度，[0,360)） */
function hueAngle(hex) {
  const L = hexLab(hex);
  let h = Math.atan2(L[2], L[1]) * 180 / Math.PI;
  return h < 0 ? h + 360 : h;
}
/** 两根色相角之差（环上最短弧，[0,180]） */
function hueDiff(a, b) {
  let d = Math.abs(hueAngle(a) - hueAngle(b)) % 360;
  return d > 180 ? 360 - d : d;
}
/** 有符号最短弧（-180,180]，CIEDE2000 内部用 */
function hueDeltaDeg(h1, h2) {
  let d = h2 - h1;
  if (d > 180) d -= 360; else if (d < -180) d += 360;
  return d;
}
/**
 * CIEDE2000 色差（kL=kC=kH=1）。
 * 按 Sharma/Wu/Dalal 的公式逐步写，便于后人核对；比 ΔE*ab 更贴合人眼。
 */
function deltaE2000(a, b) {
  const P = hexLab(a), Q = hexLab(b);
  const D = Math.PI / 180;
  const C1 = Math.hypot(P[1], P[2]), C2 = Math.hypot(Q[1], Q[2]);
  const Cbar = (C1 + C2) / 2;
  const Cbar7 = Math.pow(Cbar, 7);
  const G = 0.5 * (1 - Math.sqrt(Cbar7 / (Cbar7 + Math.pow(25, 7))));
  const a1p = (1 + G) * P[1], a2p = (1 + G) * Q[1];
  const C1p = Math.hypot(a1p, P[2]), C2p = Math.hypot(a2p, Q[2]);
  const h1p = (C1p === 0) ? 0 : (Math.atan2(P[2], a1p) / D + 360) % 360;
  const h2p = (C2p === 0) ? 0 : (Math.atan2(Q[2], a2p) / D + 360) % 360;
  const dLp = Q[0] - P[0];
  const dCp = C2p - C1p;
  const dhp = (C1p * C2p !== 0) ? hueDeltaDeg(h1p, h2p) : 0;
  const dHp = 2 * Math.sqrt(C1p * C2p) * Math.sin((dhp / 2) * D);
  const Lbarp = (P[0] + Q[0]) / 2;
  const Cbarp = (C1p + C2p) / 2;
  let hbarp;
  if (C1p * C2p === 0) hbarp = h1p + h2p;
  else if (Math.abs(h1p - h2p) <= 180) hbarp = (h1p + h2p) / 2;
  else if ((h1p + h2p) < 360) hbarp = (h1p + h2p + 360) / 2;
  else hbarp = (h1p + h2p - 360) / 2;
  const T = 1
    - 0.17 * Math.cos((hbarp - 30) * D)
    + 0.24 * Math.cos((2 * hbarp) * D)
    + 0.32 * Math.cos((3 * hbarp + 6) * D)
    - 0.20 * Math.cos((4 * hbarp - 63) * D);
  const dTheta = 30 * Math.exp(-Math.pow((hbarp - 275) / 25, 2));
  const Cbarp7 = Math.pow(Cbarp, 7);
  const Rc = 2 * Math.sqrt(Cbarp7 / (Cbarp7 + Math.pow(25, 7)));
  const Sl = 1 + (0.015 * Math.pow(Lbarp - 50, 2)) / Math.sqrt(20 + Math.pow(Lbarp - 50, 2));
  const Sc = 1 + 0.045 * Cbarp;
  const Sh = 1 + 0.015 * Cbarp * T;
  const Rt = -Math.sin(2 * dTheta * D) * Rc;
  return Math.sqrt(
    Math.pow(dLp / Sl, 2) + Math.pow(dCp / Sc, 2) + Math.pow(dHp / Sh, 2)
    + Rt * (dCp / Sc) * (dHp / Sh)
  );
}
const r2 = (x) => Math.round(x * 100) / 100;

// ============================ 解析 styles.css ============================
// 必须先剥注释：规范说明块里也写着 `--chart-*` / `--panel #C8DAD6` 这类字样，不剥会把说明当声明。
const cssRaw = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
const css = cssRaw.replace(/\/\*[\s\S]*?\*\//g, '');

const base = {};          // :root（= 默认米白）声明的变量，作为所有主题的继承基底（CSS 层叠语义）
const declared = new Map(); // themeKey -> 该主题所有块累计声明（含后续分组块的覆盖）
const ownChart = new Map(); // themeKey -> 该主题**自己**声明的 --chart-*（判「一套主题一变色全变」）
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
    const oc = ownChart.get(k) || {};
    for (const n of ['1', '2', '3', '4']) if (decls['chart-' + n]) oc['chart-' + n] = decls['chart-' + n];
    ownChart.set(k, oc);
  }
}
/** 该主题的有效变量（CSS 层叠：:root 基底 → 本主题块覆盖） */
function varsOf(id) { return Object.assign({}, base, declared.get(id) || {}); }

// ============================ 前置完整性 ============================
console.log('===== v2.9 P3 图表配色门禁（--chart-1..4 × 18 套主题） =====');
console.log('\n--- 0. 前置：变量落地完整性 ---');
const ownKeys = [...ownChart.keys()].filter((k) => Object.keys(ownChart.get(k)).length);
const missingThemes = THEMES.filter((t) => Object.keys(ownChart.get(t) || {}).length < 4);
ok(ownKeys.length >= THEMES.length,
  'styles.css 为 ≥18 套主题各写了独立的 --chart-* 块（不是只在 :root 写一套）',
  '已声明 ' + ownKeys.length + ' 个 theme 键：' + ownKeys.join('/'));
ok(missingThemes.length === 0,
  '§E7 的 18 套主题逐套都有 --chart-1..4',
  missingThemes.length ? '缺失：' + missingThemes.join('、') : '18/18');
const unexpected = ownKeys.filter((k) => k !== 'light' && THEMES.indexOf(k) < 0);
ok(unexpected.length === 0, '没有规范表之外的多余主题块', unexpected.length ? unexpected.join('、') : '');
ok(!!base.panel && !!base.accent, ':root 基线可解析（--panel / --accent 都在）', 'panel=' + base.panel + ' accent=' + base.accent);

// ============================ 逐套实测 ============================
console.log('\n--- 1. 逐套：--chart-* vs --panel 对比度 / chart-1 ≡ accent / 扇区可辨 ---');
const rows = [];
let minAll = { v: Infinity, t: '', k: '' };
let worstDE = { v: Infinity, t: '', k: '' };
let minHue = { v: Infinity, t: '', k: '' };   // 四条邻边的全局最小色相角差（规则 6）
let minDE2000 = { v: Infinity, t: '', k: '' }; // 四条邻边的全局最小 ΔE2000（规则 6）
for (const t of THEMES) {
  const v = varsOf(t);
  const panel = v.panel;
  const accent = v.accent;
  const charts = ['1', '2', '3', '4'].map((n) => v['chart-' + n]);
  if (!panel || charts.some((c) => !c)) {
    ok(false, '[' + t + '] --panel 或 --chart-1..4 解析失败', JSON.stringify({ panel, charts }));
    continue;
  }
  // ① 对比度（硬）
  const ratios = charts.map((c) => r2(contrast(c, panel)));
  ratios.forEach((ratio, i) => {
    if (ratio < CONTRAST_MIN) {
      ok(false, '[' + t + '] --chart-' + (i + 1) + ' ' + charts[i] + ' vs --panel ' + panel + ' ≥ ' + CONTRAST_MIN + ':1',
        '实测 ' + ratio + ':1 ← 就地改该主题块内的值后重跑');
    }
  });
  const badRatios = ratios.filter((x) => x < CONTRAST_MIN).length;
  if (badRatios === 0) {
    ok(true, '[' + t + '] 4 个 --chart-* vs --panel ' + panel + ' 全部 ≥ ' + CONTRAST_MIN + ':1',
      ratios.join(' / '));
  }
  ratios.forEach((ratio, i) => {
    if (ratio < minAll.v) minAll = { v: ratio, t, k: 'chart-' + (i + 1) };
  });
  // ② chart-1 ≡ accent（硬）
  ok(charts[0].toUpperCase() === accent.toUpperCase(),
    '[' + t + '] --chart-1 ≡ --accent（§E7 规则 1）',
    'chart-1=' + charts[0] + ' accent=' + accent);
  // ③ 扇区两两可辨（硬，§E7 规则 6「定案」）
  //    判据 = ΔE2000 ≥ DE2000_MIN；覆盖 = **全 6 对**（不是只看邻边）；★ 不设色相角门
  //    色相角 / ΔL* 仅作打印对照量，不判（低彩度色 zhi / yan 的 Lab 色相角本身不稳）
  const NEIGH = [[0, 1], [1, 2], [2, 3], [3, 0]];               // 四条邻边（★ 含 4-1 首尾闭合边）
  const ALL6 = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]]; // 全 6 对
  const all6 = ALL6.map(([i, j]) => ({
    pair: (i + 1) + '↔' + (j + 1),
    hue: r2(hueDiff(charts[i], charts[j])),
    de2k: r2(deltaE2000(charts[i], charts[j])),
    dl: r2(deltaL(charts[i], charts[j])),
    // ★ (4-1) 是**回绕边**，ALL6 里以 [0,3] 出现、NEIGH 里以 [3,0] 写 —— 必须**双向**匹配，
    //   只写 `a===i && b===j` 会静默漏掉这条边（就是规范点名「前稿漏了 (4-1)」的同一个坑）。
    neigh: NEIGH.some(([a, b]) => (a === i && b === j) || (a === j && b === i)),
  }));
  const bad6 = all6.filter((x) => x.de2k < DE2000_MIN);
  const tMinDE = all6.reduce((m, x) => (x.de2k < m.de2k ? x : m), all6[0]);
  const tMinHue = all6.reduce((m, x) => (x.hue < m.hue ? x : m), all6[0]);  // 对照量
  const tMinDL = all6.reduce((m, x) => (x.dl < m.dl ? x : m), all6[0]);     // 对照量
  if (tMinDE.de2k < minDE2000.v) minDE2000 = { v: tMinDE.de2k, t, k: tMinDE.pair };
  if (tMinHue.hue < minHue.v) minHue = { v: tMinHue.hue, t, k: tMinHue.pair };
  ok(bad6.length === 0,
    '[' + t + '] 全 6 对 ΔE2000 ≥ ' + DE2000_MIN + '（§E7 规则 6 定案；色相角仅对照）',
    '全 6 对 min ΔE2000 ' + tMinDE.de2k + '（' + tMinDE.pair + '）；对照 min 色相 ' + tMinHue.hue + '°（' + tMinHue.pair + '）'
    + '、min ΔL* ' + tMinDL.dl + '（' + tMinDL.pair + '）'
    + (bad6.length ? '  ← 不达标: ' + bad6.map((x) => x.pair + '(ΔE2000 ' + x.de2k + ')').join(',') : ''));
  // 全量体检：6 对全打印（★ = 四条邻边；判据看 ΔE2000 列）
  console.log('      ' + t.padEnd(10) + all6.map((x) => (x.neigh ? '★' : ' ')
    + x.pair + ' ' + String(x.hue).padStart(6) + '°/' + String(x.de2k).padStart(5)).join('  '));
  // ④ 参考：六对全组合最小 ΔE*ab
  let minDE = Infinity, minPair = '';
  for (let i = 0; i < 4; i++) for (let j = i + 1; j < 4; j++) {
    const de = r2(deltaE(charts[i], charts[j]));
    if (de < minDE) { minDE = de; minPair = (i + 1) + '↔' + (j + 1); }
  }
  if (minDE < worstDE.v) worstDE = { v: minDE, t, k: minPair };
  rows.push({ t, panel, charts, ratios, minDE, minPair });
}

console.log('\n--- 2. 全表（18 套 × 4 色） ---');
console.log('  主题        --panel    chart-1   chart-2   chart-3   chart-4   对比度(1/2/3/4)      minΔE*ab');
for (const r of rows) {
  console.log('  ' + r.t.padEnd(11) + ' ' + r.panel + '   ' + r.charts.map((c) => c.padEnd(9)).join('')
    + ' ' + r.ratios.map((x) => String(x).padStart(5)).join('') + '   ' + String(r.minDE).padStart(5) + ' (' + r.minPair + ')');
}
console.log('\n  最不利对比度：' + minAll.v + ':1（' + minAll.t + ' 的 --' + minAll.k + '）');
console.log('  规则 6 全 6 对 全局 min ΔE2000：' + minDE2000.v + '（' + minDE2000.t + ' ' + minDE2000.k + '）');
console.log('  对照量（不判失败）：全 6 对 min 色相角差 ' + minHue.v + '°（' + minHue.t + ' ' + minHue.k + '）；'
  + '前稿判据 ΔL* 见上表 6 对明细 —— 分类色板按「等明度分色相」设计，ΔL* 小属正常，不再据此判失败');
console.log('  参考（不判失败）最不利 ΔE*ab ' + worstDE.v + '（' + worstDE.t + ' ' + worstDE.k + '）');
ok(minAll.v >= CONTRAST_MIN, '全表最不利对比度 ≥ ' + CONTRAST_MIN + ':1', minAll.v + ':1 @ ' + minAll.t + '/' + minAll.k);
ok(minDE2000.v >= DE2000_MIN, '全表全 6 对 min ΔE2000 ≥ ' + DE2000_MIN, minDE2000.v + ' @ ' + minDE2000.t + '/' + minDE2000.k);

// ============================ 规范表 ↔ 实现一致性 ============================
// 双真源对钉：§E7 的 18 行取值表（文档）↔ styles.css 实际落盘值。
// 不做这步，文档与实现可以各自漂移而脚本仍全绿——本轮就出过两处（songci / gongqiang 的 --chart-3）。
console.log('\n--- 3. 规范表 ↔ 实现一致性（§E7 18 行取值表 vs styles.css 落盘值） ---');
const docPath = path.join(__dirname, 'docs', 'v2.9 UI 规范要点.md');
const docRows = [];
try {
  const doc = fs.readFileSync(docPath, 'utf8');
  for (const line of doc.split('\n')) {
    // | # | 主题 中文名 | 明暗 | `#hex` | `#hex` | `#hex` | `#hex` |
    const m = /^\s*\|\s*\d+\s*\|\s*([a-z]+)[^|]*\|[^|]*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*$/.exec(line);
    if (!m) continue;
    const hexes = [m[2], m[3], m[4], m[5]].map((s) => s.replace(/[^#0-9a-fA-F]/g, '').toLowerCase());
    if (hexes.every((h) => /^#[0-9a-f]{6}$/.test(h))) docRows.push({ theme: m[1], hexes });
  }
} catch (e) {
  ok(false, '读取 §E7 18 行取值表失败', String(e && e.message));
}
ok(docRows.length === THEMES.length, '§E7 取值表解析出 18 行', docRows.length + ' 行');
const docDrift = [];
for (const r of docRows) {
  const v = varsOf(r.theme);
  for (let i = 0; i < 4; i++) {
    const impl = String(v['chart-' + (i + 1)] || '').toLowerCase();
    if (impl !== r.hexes[i]) docDrift.push(r.theme + ' --chart-' + (i + 1) + '：表 ' + r.hexes[i] + ' ≠ 实现 ' + impl);
  }
}
ok(docDrift.length === 0, '§E7 18 行 × 4 列与 styles.css 逐值一致（两个真源钉死）',
  docDrift.length ? docDrift.length + ' 处漂移：\n      - ' + docDrift.join('\n      - ') : '72/72 一致');

// ============================ 汇总 ============================
console.log('\n' + '='.repeat(62));
console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('\n失败明细：'); for (const f of fails) console.log('  - ' + f); }
console.log(fail ? '\n结果：FAIL（§E7 规则 3/5：任何一行不达标就地下调该主题块内的值后重跑）' : '\n结果：ALL PASS');
process.exit(fail ? 1 : 0);
