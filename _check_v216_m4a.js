/* ============================================================================
 * _check_v216_m4a.js —— v2.16 M4-1a「顶栏 prev/next/now-title 迁出 → 中区命令框恢复宽度」专项门禁
 *
 * 覆盖（派单稿 §3.3）：
 *   A index.html：★ 不再出现 id="btn-prev" / id="btn-next" / id="now-title"（配正向：承接方仍存在）
 *     + .tb-left 区间内 class="tb-sep" 恰 1 个（cnt() 精确计数；第二个 sep 随三元素迁出）
 *   B #zen-bar 区间：★ id="zen-title" / id="zen-prev" / id="zen-next" 三件都在（承接方不丢）
 *   C renderer.js：★ 不再有 el('btn-prev') / el('btn-next') / el('now-title')（唯一形态，非裸子串）
 *     + 不再有 btnPrev / btnNext / topbarTitle 标识符（常量已删）
 *     + updateNav() 函数体直写 el('zen-prev') / el('zen-next')
 *   D 标题真源：模块级 currentTitle 声明 + renderCurrent 写 + updateZenBar 读（不再镜像读 topbarTitle）
 *   E styles.css：★ 不再有 #now-title（配正向：#zen-title 样式段仍在）
 *   G ★ 有牙自证（≥4 处，原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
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

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const jsNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');

const HNC = htmlNC(H);
const RNC = jsNC(R);
const SNC = cssNC(S);
const TB_LEFT = sliceBetween(H, '<div class="tb-left">', '<div class="tb-mid">');
const ZEN = sliceBetween(H, '<div id="zen-bar"', '</div>');

// ============================================================================
section('A. index.html：三元素迁出（负题）+ .tb-left 内 .tb-sep 恰 1 个');
// ============================================================================
ok(HNC.indexOf('id="btn-prev"') < 0, 'A1 ★ index.html 不再有 id="btn-prev"（元素已迁出；剥 HTML 注释后）');
ok(HNC.indexOf('id="btn-next"') < 0, 'A2 ★ index.html 不再有 id="btn-next"');
ok(HNC.indexOf('id="now-title"') < 0, 'A3 ★ index.html 不再有 id="now-title"');
ok(cnt(TB_LEFT, 'class="tb-sep"') === 1, 'A4 ★ .tb-left 内 .tb-sep 恰 1 个（第二个随三元素迁出）',
  'n=' + cnt(TB_LEFT, 'class="tb-sep"'));
// 正向：左区仍含第一组的 6 件（迁出未误伤）
// v3.2 REQ #9：`id="mode-seg"` 已整块迁出顶栏（→ #reader-wrap 的 #doc-toolbar），从本组摘除；
//   其「仍在 HTML 里、且在 #doc-toolbar 内」由 _check_v216_topbar.js §5 与 _check_v32_b3.js C 段承接。
// ★ v3.2 REQ #10：#tb-sidebar-toggle（☰）已退役 → 从本组摘除；反向钉见 _check_v216_topbar.js 1f4。
['id="brand"', 'id="npin"', 'id="lib-select"', 'id="btn-add-lib"', 'id="btn-remove-lib"'].forEach((m) => {
  ok(TB_LEFT.indexOf(m) >= 0, 'A5 正向：.tb-left 仍含 ' + m);
});
hasTeeth('A1 无 btn-prev',
  (src) => htmlNC(src).indexOf('id="btn-prev"') < 0,
  H, H.replace('<div class="tb-left">', '<div class="tb-left"><button id="btn-prev">‹</button>'));
hasTeeth('A4 .tb-sep 恰 1 个',
  (src) => cnt(sliceBetween(src, '<div class="tb-left">', '<div class="tb-mid">'), 'class="tb-sep"') === 1,
  H, H.replace('<div class="tb-mid">', '<span class="tb-sep" aria-hidden="true"></span>\n      <div class="tb-mid">'));

// ============================================================================
section('B. #zen-bar：承接方三件（zen-title / zen-prev / zen-next）都在');
// ============================================================================
ok(ZEN.length > 100, 'B1 #zen-bar 区间已定位', 'len=' + ZEN.length);
['id="zen-title"', 'id="zen-prev"', 'id="zen-next"'].forEach((m) => {
  ok(ZEN.indexOf(m) >= 0, 'B2 正向：#zen-bar 内含 ' + m + '（承接方不丢）');
});
hasTeeth('B2 zen-title 在 #zen-bar',
  (src) => sliceBetween(src, '<div id="zen-bar"', '</div>').indexOf('id="zen-title"') >= 0,
  H, H.replace('<span id="zen-title"></span>', ''));

// ============================================================================
section('C. renderer.js：常量/接线删净 + updateNav 直写 #zen-*');
// ============================================================================
["el('btn-prev')", "el('btn-next')", "el('now-title')"].forEach((m) => {
  ok(RNC.indexOf(m) < 0, 'C1 ★ renderer.js 不再有 ' + m + '（唯一形态，非裸子串）');
});
ok(!/\bbtnPrev\b/.test(RNC), 'C2 ★ renderer.js 无 btnPrev 标识符（常量已删；不误伤 btnPrevPage）');
ok(!/\bbtnNext\b/.test(RNC), 'C3 ★ renderer.js 无 btnNext 标识符');
ok(!/\btopbarTitle\b/.test(RNC), 'C4 ★ renderer.js 无 topbarTitle 标识符');
ok(/el\('zen-prev'\)\.addEventListener\('click', \(\) => step\(-1\)\)/.test(R), 'C5 正向：#zen-prev click → step(-1) 接线仍在');
ok(/el\('zen-next'\)\.addEventListener\('click', \(\) => step\(1\)\)/.test(R), 'C6 正向：#zen-next click → step(1) 接线仍在');
const NAV = sliceBetween(R, 'function updateNav() {', '\n}');
ok(NAV.indexOf("el('zen-prev')") >= 0 && NAV.indexOf("el('zen-next')") >= 0,
  'C7 ★ updateNav() 函数体直写 #zen-prev/#zen-next（不再写已删的 btnPrev/btnNext）', 'len=' + NAV.length);
ok(NAV.indexOf('updateZenBar();') >= 0, 'C8 updateNav() 末行仍调 updateZenBar()（未丢收口）');
hasTeeth('C1 无 el(btn-prev)',
  (src) => jsNC(src).indexOf("el('btn-prev')") < 0,
  R, R.replace('const btnNewFile = el(\'btn-new-file\');', "const btnNewFile = el('btn-new-file');\nconst btnPrev = el('btn-prev');"));
hasTeeth('C7 updateNav 直写 zen-prev',
  (src) => sliceBetween(src, 'function updateNav() {', '\n}').indexOf("el('zen-prev')") >= 0,
  R, R.replace("  const zp = el('zen-prev'), zn = el('zen-next');\n  if (zp) zp.disabled = idx <= 0;\n  if (zn) zn.disabled = idx === -1 || idx >= seq.length - 1;",
    '  btnPrev.disabled = idx <= 0;\n  btnNext.disabled = idx === -1 || idx >= seq.length - 1;'));

// ============================================================================
section('D. 标题单一真源：currentTitle 声明 + renderCurrent 写 + updateZenBar 读');
// ============================================================================
ok(/let currentTitle = '';/.test(R), 'D1 ★ 模块级 let currentTitle = \'\' 声明');
ok(/currentTitle = meta \? meta\.title : \(currentRel \|\| ''\);/.test(R), 'D2 ★ renderCurrent() 写 currentTitle（不再写 DOM）');
const ZBAR = sliceBetween(R, 'function updateZenBar() {', '\n}');
ok(ZBAR.indexOf('activeViewTitle() || currentTitle') >= 0 && ZBAR.indexOf('zenTitleEl.textContent') >= 0,
  'D3 ★ updateZenBar() 读 currentTitle 落 #zen-title（v3.5 #44 起标题经 activeViewTitle 派生，currentTitle 仍在派生链中）');
ok(!/\btopbarTitle\b/.test(jsNC(ZBAR)) && !/\bbtnPrev\b/.test(jsNC(ZBAR)) && !/\bbtnNext\b/.test(jsNC(ZBAR)),
  'D4 ★ updateZenBar() 不再镜像读 topbarTitle/btnPrev/btnNext（防静默失效）');
ok(/currentTitle = '';\n\s*updateNav\(\);/.test(R),
  'D5 删除当前文档分支：currentTitle 清空 + 补 updateNav()（否则该分支从不到达 updateNav，nav 态陈旧）');
hasTeeth('D4 updateZenBar 不再镜像读',
  (src) => { const z = sliceBetween(src, 'function updateZenBar() {', '\n}'); return !/\btopbarTitle\b/.test(jsNC(z)) && !/\bbtnPrev\b/.test(jsNC(z)); },
  R, R.replace("  zenTitleEl.textContent = activeViewTitle() || currentTitle || '拾穗';", "  zenTitleEl.textContent = topbarTitle.textContent || '拾穗';\n  el('zen-prev').disabled = btnPrev.disabled;"));

// ============================================================================
section('E. styles.css：#now-title 段删净（正题：#zen-title 段仍在）');
// ============================================================================
ok(SNC.indexOf('#now-title') < 0, 'E1 ★ styles.css 不再有 #now-title（剥 CSS 注释后；留痕注释不算）');
ok(/#zen-title \{/.test(SNC), 'E2 正向：#zen-title 样式段仍在（省略号三件套承载方）');
hasTeeth('E1 无 #now-title',
  (src) => cssNC(src).indexOf('#now-title') < 0,
  S, S + '\n#now-title { overflow: hidden; }\n');
// v2.16 M6 R1：#zen-bar 系统窗口控制钮让位（与 #topbar 同范式；防右端 #zen-next/#zen-edit 被 − □ × 盖）
ok(/#zen-bar \{[\s\S]{0,700}?padding-right:\s*max\(14px, calc\(100vw - env\(titlebar-area-width, 100vw\) - env\(titlebar-area-x, 0px\)\)\)/.test(SNC),
  'E3 ★ M6 R1：#zen-bar 具系统窗口钮让位 padding-right（与 #topbar :893 同范式）');
hasTeeth('E3 #zen-bar 窗口钮让位',
  (s) => /#zen-bar \{[\s\S]{0,700}?padding-right:\s*max\(14px, calc\(100vw - env\(titlebar-area-width, 100vw\) - env\(titlebar-area-x, 0px\)\)\)/.test(cssNC(s)),
  S, S.replace(/(#zen-bar \{[\s\S]{0,700}?)padding-right: max\(14px, calc\(100vw - env\(titlebar-area-width, 100vw\) - env\(titlebar-area-x, 0px\)\)\);/, '$1'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M4-1a 顶栏三元素迁出门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
