/* ============================================================================
 * _check_v216_topbar.js —— v2.16 M2-b1「#topbar 三区化」专项门禁
 *
 * 覆盖（派单稿 §3.1 十项必覆盖）：
 *   1 index.html 有 .tb-left / .tb-mid / .tb-right / #cmd-trigger / #topbar-tray，且都在 #topbar 区间内
 *   2 ★ #btn-ai-topbar 字符串下标 < #btn-theme（_check_v29.js:538 钉住）
 *   3 id="btn-more" + id="more-menu" 仍在
 *   4 id="btn-topbar-fold" + fold-ico 仍在
 *   5 .mode-seg 仍在 HTML
 *   6 TOPBAR_SECONDARY 的 7 个 id 在 index.html 全部存在（M2-b1 一个都不许删）
 *   7 ★ #topbar 直接子元素里不再有那 8 个次级 id（真搬进托盘）：8 个 id 的下标都在 #topbar-tray 之后；
 *       且 #topbar 开标签与 .tb-left 之间无任何 id="btn-*
 *   8 renderer.js：TOPBAR_SECONDARY 数组内容逐字未变 + applyTopbarCompact 仍在 + 托盘同源同步存在
 *   9 新增 CSS 段零字面色值 + 无新增字号档（10/11/12/13/15px）
 *  10 ★ 有牙自证：① 对调 #btn-ai-topbar / #btn-theme 顺序 → 第 2 条翻红；
 *                  ② 删掉 #topbar-tray → 第 1 条翻红；③ CSS 塞字面色值 → 第 9 条翻红
 *
 * 纪律（沿用 _check_v214 / _check_v215 / _check_v216_* 系列）：纯 Node 可跑、不启 GUI、不联网；
 *   关键否定断言配有牙自证；收尾显式 process.exit。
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
// #topbar 区间：开标签 → 下一个兄弟 <div id="syntax-bar">（嵌套 </div> 无法正则配对，用确定的兄弟边界）
function topbarRegion(src) {
  const i = src.indexOf('<div id="topbar">');
  if (i < 0) return '';
  const j = src.indexOf('<div id="syntax-bar"', i);
  return src.slice(i, j < 0 ? src.length : j);
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const REGION = topbarRegion(H);
const TRAY_IDS = ['btn-preview', 'btn-save', 'btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export'];
const SEC7 = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'];

// ============================================================================
section('1. index.html：#topbar 三区容器 + 命令入口 + 托盘（均在 #topbar 区间内）');
// ============================================================================
ok(REGION.length > 300, '1a #topbar 区间已定位', 'len=' + REGION.length);
['class="tb-left"', 'class="tb-mid"', 'class="tb-right"', 'id="cmd-trigger"', 'id="topbar-tray"'].forEach((m) => {
  ok(REGION.indexOf(m) >= 0, '1 ' + m + ' 在 #topbar 区间内');
});
ok(/<button id="cmd-trigger"[^>]*class="tb-cmd"/.test(H), '1b #cmd-trigger 是带 .tb-cmd 的 <button>（非真 input）');
ok(REGION.indexOf('<span class="flex-sp">') < 0, '1c #topbar 里原 .flex-sp 已删（占位职责交给 .tb-mid flex:1）');
ok(REGION.indexOf('class="tb-sep"') >= 0, '1d 左区含 .tb-sep 竖分隔');

// ============================================================================
section('2. ★ #btn-ai-topbar 字符串下标 < #btn-theme（回归防线）');
// ============================================================================
{
  const iAi = H.indexOf('id="btn-ai-topbar"');
  const iTh = H.indexOf('id="btn-theme"');
  ok(iAi > 0 && iTh > 0 && iAi < iTh, '2 ★ #btn-ai-topbar 在 #btn-theme 之前', 'ai=' + iAi + ' theme=' + iTh);
  const priorAi = R.indexOf('btn-ai-topbar'); // 顺带确认 renderer 里仍有引用
  ok(priorAi > 0, '2b renderer.js 仍有 btn-ai-topbar 引用');
}

// ============================================================================
section('3/4/5. btn-more+more-menu / btn-topbar-fold+fold-ico / mode-seg 仍在');
// ============================================================================
ok(/id="btn-more"/.test(H) && /id="more-menu"/.test(H), '3 id="btn-more" + id="more-menu" 仍在');
ok(/id="btn-topbar-fold"/.test(H) && /fold-ico/.test(H), '4 id="btn-topbar-fold" + fold-ico 仍在');
ok(/mode-seg/.test(H), '5 .mode-seg 仍在 HTML');
ok(/body\.topbar-secondary-folded/.test(S), '5b CSS 仍有 body.topbar-secondary-folded（asar 门禁钉住）');

// ============================================================================
section('6. TOPBAR_SECONDARY 7 个 id 在 index.html 全部存在（一个都不许删）');
// ============================================================================
{
  const miss = SEC7.filter((id) => H.indexOf('id="' + id + '"') < 0);
  ok(miss.length === 0, '★ 7 个次级 id 齐备', miss.length ? 'missing=' + miss.join(',') : 'ok');
}

// ============================================================================
section('7. ★ 次级 8 钮真搬进托盘（#topbar 直接子元素里不再有）');
// ============================================================================
{
  const iTray = REGION.indexOf('id="topbar-tray"');
  const after = TRAY_IDS.filter((id) => REGION.indexOf('id="' + id + '"') > iTray);
  ok(after.length === TRAY_IDS.length, '★ 8 个次级 id 下标均在 #topbar-tray 之后（真搬进托盘）',
    'in-tray=' + after.length + '/' + TRAY_IDS.length);
  // 结构级：开标签 → .tb-left 之间不得出现任何 id="btn-*（证明无按钮仍是 #topbar 直接子元素）
  const headSeg = REGION.slice(0, REGION.indexOf('<div class="tb-left">'));
  ok(headSeg.indexOf('id="btn-') < 0, '★ #topbar 开标签与 .tb-left 之间无 id="btn-*（无直接子按钮残留）');
}

// ============================================================================
section('8. renderer.js：TOPBAR_SECONDARY 逐字未变 + applyTopbarCompact 仍在 + 托盘同源同步');
// ============================================================================
ok(/const TOPBAR_SECONDARY = \['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'\]/.test(R),
  '★ TOPBAR_SECONDARY 数组内容逐字未变');
ok(/function applyTopbarCompact\(\)/.test(R), '★ applyTopbarCompact() 函数仍在');
ok(/function toggleTopbarCompact\(\)/.test(R), '8b toggleTopbarCompact() 仍在（折叠钮唯一入口）');
ok(/classList\.toggle\('topbar-secondary-folded', compact\)/.test(R), '8c body.topbar-secondary-folded 切换逻辑保留');
ok(/const b = el\(id\);[\s\S]{0,40}?b\.classList\.toggle\('compact-hide', compact\)/.test(R), '8d .compact-hide 切换逻辑保留');
// 托盘同源同步（M2-b1 新增）
ok(/const tray = el\('topbar-tray'\);\s*\n\s*if \(tray\) tray\.classList\.toggle\('hidden', compact\);/.test(R),
  '★ 托盘显隐与 topbarCompact 同源同步（收起态 = 整盘隐藏）');
// 命令入口 → 复用 openCmdPalette（不复制逻辑）
ok(/if \(cmdTriggerEl\) cmdTriggerEl\.addEventListener\('click', \(\) => openCmdPalette\(\)\);/.test(R),
  '★ #cmd-trigger 点击 → openCmdPalette()（复用，未复制逻辑）');
ok(/const cmdTriggerEl = el\('cmd-trigger'\);/.test(R), '8e cmdTriggerEl 引用存在');

// ============================================================================
section('9. 新增 CSS 段：零字面色值 + 无新增字号档');
// ============================================================================
const START = '/* ===== v2.16 M2-b1：顶栏三区化';
const END = '/* ===== /v2.16 M2-b1';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 400, '9a 找到 v2.16 M2-b1 样式段（起止哨兵齐备）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, '');
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), '9b ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
ok(/\.tb-left,?\s*\n?\.tb-mid,?\s*\n?\.tb-right \{ display: flex;/.test(SEG_NC), '9c 三区容器统一 display:flex');
ok(/\.tb-mid \{ flex: 1; justify-content: center; \}/.test(SEG_NC), '9d .tb-mid 弹性居中（接管原 .flex-sp 占位）');
ok(/\.tb-left \{ flex: none; \}/.test(SEG_NC) && /\.tb-right \{ flex: none; \}/.test(SEG_NC), '9e 左/右区定宽');
ok(/max-width: 460px;/.test(SEG_NC), '9f #cmd-trigger max-width 460px');
ok(/#topbar \.tb-left #now-title \{ max-width: min/.test(SEG_NC), '9g #now-title 有 max-width（长标题不挤飞中区）');
ok(/#topbar \.topbar-tray \{/.test(SEG_NC), '9h .topbar-tray 样式在段内');
{
  const sizes = (SEG_NC.match(/font-size:\s*([0-9.]+)px/g) || []).map((s) => s.replace(/font-size:\s*/, '').replace('px', ''));
  const bad = sizes.filter((n) => ['10', '11', '12', '13', '15'].indexOf(n) < 0);
  ok(sizes.length > 0 && bad.length === 0, '9i ★ 本段零新增字号档（仅 10/11/12/13/15px）',
    'found=' + sizes.join('/') + (bad.length ? ' bad=' + bad.join(',') : ''));
}
ok(!/animation:[^;]*[0-9]+ms/.test(SEG_NC) && !/transition:[^;]*[0-9]+ms/.test(SEG_NC),
  '9j 动效时长走变量（无写死毫秒）');
// 不许碰 topbar-collapsed 两条（asar 门禁逐字钉住）
ok(!/body\.topbar-collapsed/.test(SEG), '9k 本段未触碰 body.topbar-collapsed*（asar 门禁钉住）');

// ============================================================================
section('10. ★ 有牙自证（原样 PASS / 变异 FAIL）');
// ============================================================================
const swapOrder = (src) => src.replace(
  '        <button id="btn-ai-topbar" title="AI 助手（Ctrl+Shift+A）">✦ AI</button>\n        <button id="btn-theme" title="切换主题（多套配色）">◐ 主题</button>',
  '        <button id="btn-theme" title="切换主题（多套配色）">◐ 主题</button>\n        <button id="btn-ai-topbar" title="AI 助手（Ctrl+Shift+A）">✦ AI</button>');
hasTeeth('2 #btn-ai-topbar 先于 #btn-theme',
  (src) => src.indexOf('id="btn-ai-topbar"') < src.indexOf('id="btn-theme"'),
  H, swapOrder(H));
hasTeeth('1 #topbar-tray 存在',
  (src) => topbarRegion(src).indexOf('id="topbar-tray"') >= 0,
  H, H.replace(/\s*<div id="topbar-tray"[\s\S]*?<\/div>\n/, '\n'));
hasTeeth('7 8 钮在托盘之后',
  (src) => {
    const reg = topbarRegion(src); const iT = reg.indexOf('id="topbar-tray"');
    return iT >= 0 && TRAY_IDS.every((id) => reg.indexOf('id="' + id + '"') > iT);
  },
  H, H.replace(/\s*<div id="topbar-tray"[\s\S]*?<\/div>\n/, '\n'));
hasTeeth('9b 零字面色值',
  (src) => !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, S.replace('#topbar .tb-cmd {', '#topbar .tb-cmd { background: #abcdef;'));
hasTeeth('8 托盘同源同步',
  (src) => /const tray = el\('topbar-tray'\);\s*\n\s*if \(tray\) tray\.classList\.toggle\('hidden', compact\);/.test(src),
  R, R.replace("if (tray) tray.classList.toggle('hidden', compact);", 'void 0;'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M2-b1 顶栏三区化门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
