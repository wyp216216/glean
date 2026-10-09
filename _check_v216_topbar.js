/* ============================================================================
 * _check_v216_topbar.js —— v2.16 M2-b1「#topbar 三区化」专项门禁
 *
 * 覆盖（派单稿 §3.1 十项必覆盖 → 逐项展开为 71 条断言 + 9 处有牙自证）：
 *   §1  index.html 结构：#topbar 区间内 .tb-left/.tb-mid/.tb-right/#cmd-trigger/#topbar-tray 齐备
 *        且三区各一、左/右区**内部元素顺序**正确、#topbar-tray 是 .tb-right 末子、#cmd-trigger 子件齐
 *   §2  ★ #btn-ai-topbar 字符串下标 < #btn-theme（回归防线）
 *   §3/§4/§5  btn-more+more-menu（且 more-menu 未进 #topbar）/ btn-topbar-fold+fold-ico / mode-seg
 *   §6  TOPBAR_SECONDARY 的 7 个 id 在 index.html 全部存在（M2-b1 一个都不许删）
 *   §7  ★ 次级 6 钮真搬进托盘：6 个 id 下标都在 #topbar-tray 之后，且全在 .tb-right 段内；
 *        且 #topbar 开标签与 .tb-left 之间无 id="btn-*；★ 编辑态动作 #btn-preview/#btn-save 留主行
 *        （下标在托盘之前 + 托盘内不含它们 = 不随 topbarCompact 隐藏）
 *   §8  renderer.js：TOPBAR_SECONDARY 逐字未变 + applyTopbarCompact/toggleTopbarCompact 仍在 +
 *        托盘同源同步 + #cmd-trigger→openCmdPalette + persist 单一真源 + 启动路径调用
 *   §9  CSS 段：零字面色值 + 无新增字号档 + 三区弹性 + 托盘**绝对定位下拉**（z-index 走层级表）+ no-drag
 *   §10 ★ 有牙自证 9 处（顺序对调 / 删托盘 / 6 钮移出 / 预览留主行 / 字面色值 / 删同源同步 / 托盘内联 /
 *                          数组变更 / 左区定宽）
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
// 出现顺序全部递增（前一个必须在后一个之前）——用于钉「区内部元素次序」
function inOrder(src, arr) {
  let last = -1;
  for (const m of arr) { const i = src.indexOf(m); if (i < 0 || i < last) return false; last = i; }
  return true;
}
const cnt = (s, m) => s.split(m).length - 1;
// #topbar 区间：开标签 → 下一个兄弟 <div id="syntax-bar">（嵌套 </div> 无法正则配对，用确定的兄弟边界）
function topbarRegion(src) {
  const i = src.indexOf('<div id="topbar">');
  if (i < 0) return '';
  const j = src.indexOf('<div id="syntax-bar"', i);
  return src.slice(i, j < 0 ? src.length : j);
}
const trayCss = (seg) => { const i = seg.indexOf('#topbar .topbar-tray {'); return i < 0 ? '' : seg.slice(i, seg.indexOf('}', i)); };

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const REGION = topbarRegion(H);
const RIGHT_SEG = REGION.slice(REGION.indexOf('<div class="tb-right">'));
// 托盘承载的 6 个「受 topbarCompact 管辖」的次级动作（= TOPBAR_SECONDARY 中除 #btn-theme 外的 6 个）
const TRAY_IDS = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export'];
// 编辑态动作（预览 / 保存）：留 .tb-right 主行、**不进托盘** —— 不随 topbarCompact 隐藏（M2-b1 前语义）
const MAINROW_PS = ['btn-preview', 'btn-save'];
const SEC7 = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'];

// ============================================================================
section('1. index.html：#topbar 三区容器 + 命令入口 + 托盘（均在 #topbar 区间内）');
// ============================================================================
ok(REGION.length > 300, '1a #topbar 区间已定位', 'len=' + REGION.length);
['class="tb-left"', 'class="tb-mid"', 'class="tb-right"', 'id="cmd-trigger"', 'id="topbar-tray"'].forEach((m) => {
  ok(REGION.indexOf(m) >= 0, '1 ' + m + ' 在 #topbar 区间内');
});
ok(/<button id="cmd-trigger" class="tb-cmd" type="button" aria-label="[^"]*">/.test(H),
  '1b #cmd-trigger 是带 .tb-cmd/type=button/aria-label 的 <button>（非真 input）');
ok(REGION.indexOf('<span class="flex-sp">') < 0, '1c #topbar 里原 .flex-sp 已删（占位职责交给 .tb-mid flex:1）');
ok(REGION.indexOf('class="tb-sep"') >= 0, '1d 左区含 .tb-sep 竖分隔');
ok(cnt(REGION, 'class="tb-left"') === 1 && cnt(REGION, 'class="tb-mid"') === 1 && cnt(REGION, 'class="tb-right"') === 1,
  '1e 三区容器各恰 1 个（无重复/无残留）');
ok(inOrder(REGION, ['id="brand"', 'class="tb-sep"', 'id="btn-prev"', 'id="btn-next"', 'id="now-title"']),
  '1f .tb-left 内部次序：brand → tb-sep → btn-prev → btn-next → now-title');
{
  const midSeg = sliceBetween(REGION, '<div class="tb-mid">', '</div>');
  ok(midSeg.indexOf('id="cmd-trigger"') >= 0 && !/id="btn-[a-z]/.test(midSeg),
    '1g .tb-mid 只收纳 #cmd-trigger（无其他具名按钮混入）');
}
ok(inOrder(REGION, ['id="btn-new-file"', 'id="mode-seg"', 'id="btn-preview"', 'id="btn-save"', 'id="btn-ai-topbar"', 'id="btn-theme"', 'id="btn-more"', 'id="btn-topbar-fold"', 'id="topbar-tray"']),
  '1h .tb-right 内部次序：new-file → mode-seg → preview → save → ai-topbar → theme → more → fold → tray');
ok(/id="btn-export"[\s\S]*?<\/button>\s*<\/div>\s*<\/div>\s*<\/div>\s*$/.test(REGION),
  '1i #topbar-tray 是 .tb-right 的末子元素（结构收尾 = 三区闭合）');
ok(REGION.indexOf('class="tb-cmd-ico"') >= 0 && REGION.indexOf('class="tb-cmd-text"') >= 0 && REGION.indexOf('class="tb-cmd-kbd"') >= 0,
  '1j #cmd-trigger 内含 tb-cmd-ico / tb-cmd-text / tb-cmd-kbd 三件');

// ============================================================================
section('2. ★ #btn-ai-topbar 字符串下标 < #btn-theme（回归防线）');
// ============================================================================
{
  const iAi = H.indexOf('id="btn-ai-topbar"');
  const iTh = H.indexOf('id="btn-theme"');
  ok(iAi > 0 && iTh > 0 && iAi < iTh, '2 ★ #btn-ai-topbar 在 #btn-theme 之前', 'ai=' + iAi + ' theme=' + iTh);
  // v2.16 M2-b1：原用整文件裸子串 indexOf('btn-ai-topbar')，会被 renderer.js 注释误命中 → 假绿。
  //   改用唯一形态 /el\('btn-ai-topbar'\)/（真源 renderer.js:4916 const btnAiTopbar = el('btn-ai-topbar');）。
  ok(/el\('btn-ai-topbar'\)/.test(R), '2b renderer.js 仍有 btn-ai-topbar 引用（唯一形态 el(\'btn-ai-topbar\')）');
}

// ============================================================================
section('3/4/5. btn-more+more-menu / btn-topbar-fold+fold-ico / mode-seg 仍在');
// ============================================================================
ok(/id="btn-more"/.test(H) && /id="more-menu"/.test(H), '3 id="btn-more" + id="more-menu" 仍在');
ok(H.indexOf('id="more-menu"') >= 0 && REGION.indexOf('id="more-menu"') < 0, '3b #more-menu 仍在 #topbar 区间**外**（未误搬进顶栏）');
ok(/id="btn-topbar-fold"/.test(H) && /fold-ico/.test(H), '4 id="btn-topbar-fold" + fold-ico 仍在');
ok(/<button id="btn-topbar-fold"[^>]*>\s*<span class="fold-ico"/.test(H), '4b fold-ico 是 #btn-topbar-fold 的子元素');
ok(/mode-seg/.test(H), '5 .mode-seg 仍在 HTML');
ok(/body\.topbar-secondary-folded/.test(S), '5b CSS 仍有 body.topbar-secondary-folded（asar 门禁钉住）');

// ============================================================================
section('6. TOPBAR_SECONDARY 7 个 id 在 index.html 全部存在（一个都不许删）');
// ============================================================================
{
  const miss = SEC7.filter((id) => H.indexOf('id="' + id + '"') < 0);
  ok(miss.length === 0, '★ 7 个次级 id 齐备', miss.length ? 'missing=' + miss.join(',') : 'ok');
  const missR = SEC7.filter((id) => RIGHT_SEG.indexOf('id="' + id + '"') < 0);
  ok(missR.length === 0, '6b 7 个次级 id 全在 .tb-right 段内（承载位置正确）', missR.length ? 'missing=' + missR.join(',') : 'ok');
}

// ============================================================================
section('7. ★ 次级 6 钮真搬进托盘 + 编辑态动作留主行');
// ============================================================================
{
  const iTray = REGION.indexOf('id="topbar-tray"');
  const after = TRAY_IDS.filter((id) => REGION.indexOf('id="' + id + '"') > iTray);
  ok(after.length === TRAY_IDS.length, '★ 6 个次级 id 下标均在 #topbar-tray 之后（真搬进托盘）',
    'in-tray=' + after.length + '/' + TRAY_IDS.length);
  const headSeg = REGION.slice(0, REGION.indexOf('<div class="tb-left">'));
  ok(headSeg.indexOf('id="btn-') < 0, '★ #topbar 开标签与 .tb-left 之间无 id="btn-*（无直接子按钮残留）');
  const miss = TRAY_IDS.filter((id) => RIGHT_SEG.indexOf('id="' + id + '"') < 0);
  ok(miss.length === 0, '7c 6 个次级 id 全在 .tb-right 段内（托盘归位右区）', miss.length ? 'missing=' + miss.join(',') : 'ok');
  ok(MAINROW_PS.every((id) => REGION.indexOf('id="' + id + '"') > 0 && REGION.indexOf('id="' + id + '"') < iTray),
    '★ 7d #btn-preview / #btn-save 在 #topbar-tray **之前**（主行，不随 topbarCompact 隐藏）');
  const trayInner = REGION.slice(iTray);
  ok(MAINROW_PS.every((id) => trayInner.indexOf('id="' + id + '"') < 0),
    '★ 7e 托盘内不含 #btn-preview / #btn-save（编辑态能力不受 fold 连带隐藏）');
}

// ============================================================================
section('8. renderer.js：TOPBAR_SECONDARY 逐字未变 + applyTopbarCompact 仍在 + 托盘同源同步 + 接线');
// ============================================================================
ok(/const TOPBAR_SECONDARY = \['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'\]/.test(R),
  '★ TOPBAR_SECONDARY 数组内容逐字未变');
ok(/function applyTopbarCompact\(\)/.test(R), '★ applyTopbarCompact() 函数仍在');
ok(/function toggleTopbarCompact\(\)/.test(R), '8b toggleTopbarCompact() 仍在（折叠钮唯一入口）');
ok(/classList\.toggle\('topbar-secondary-folded', compact\)/.test(R), '8c body.topbar-secondary-folded 切换逻辑保留');
ok(/const b = el\(id\);[\s\S]{0,40}?b\.classList\.toggle\('compact-hide', compact\)/.test(R), '8d .compact-hide 切换逻辑保留');
ok(/const tray = el\('topbar-tray'\);\s*\n\s*if \(tray\) tray\.classList\.toggle\('hidden', compact\);/.test(R),
  '★ 托盘显隐与 topbarCompact 同源同步（收起态 = 整盘隐藏）');
ok(/if \(cmdTriggerEl\) cmdTriggerEl\.addEventListener\('click', \(\) => openCmdPalette\(\)\);/.test(R),
  '★ #cmd-trigger 点击 → openCmdPalette()（复用，未复制逻辑）');
ok(/const cmdTriggerEl = el\('cmd-trigger'\);/.test(R), '8e cmdTriggerEl 引用存在');
ok(/function openCmdPalette\(\)/.test(R), '8f openCmdPalette() 定义存在（复用的落点）');
ok(/if \(btnTopbarFold\) btnTopbarFold\.addEventListener\('click', \(\) => toggleTopbarCompact\(\)\);/.test(R),
  '8g #btn-topbar-fold 点击 → toggleTopbarCompact()（唯一入口）');
ok(/function toggleTopbarCompact\(\) \{\s*\n\s*persist\(\{ topbarCompact: !settings\.topbarCompact \}\);/.test(R),
  '8h toggleTopbarCompact 经 persist 落盘（settings.topbarCompact 单一真源）');
ok((R.match(/applyTopbarCompact\(\)/g) || []).length >= 3, '8i applyTopbarCompact 在启动路径被调用（≥2 调用点）',
  'hits=' + (R.match(/applyTopbarCompact\(\)/g) || []).length);

// ============================================================================
section('9. 新增 CSS 段：零字面色值 + 无新增字号档 + 三区弹性 + 托盘绝对定位下拉');
// ============================================================================
const START = '/* ===== v2.16 M2-b1：顶栏三区化';
const END = '/* ===== /v2.16 M2-b1';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 400, '9a 找到 v2.16 M2-b1 样式段（起止哨兵齐备）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, '');
const TRAY_CSS = trayCss(SEG_NC);
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), '9b ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
ok(/\.tb-left,?\s*\n?\.tb-mid,?\s*\n?\.tb-right \{ display: flex;/.test(SEG_NC), '9c 三区容器统一 display:flex');
ok(/\.tb-mid \{ flex: 1; justify-content: center; \}/.test(SEG_NC) || /\.tb-mid \{ flex: 1; min-width: 200px; justify-content: center; \}/.test(SEG_NC),
  '9d .tb-mid 弹性居中（接管原 .flex-sp 占位）');
ok(/\.tb-left \{ flex: 0 1 auto; min-width: 0; \}/.test(SEG_NC), '9e ★ 左区可收缩（窄窗先让标题让位，非 flex:none）');
ok(/\.tb-right \{ flex: none; position: relative; \}/.test(SEG_NC), '9f ★ 右区定宽 + position:relative（托盘下拉锚点）');
ok(/\.tb-mid \{ flex: 1; min-width: 200px; justify-content: center; \}/.test(SEG_NC), '9g 中区宽度下限 200px（命令入口不被挤没）');
ok(/max-width: 460px;/.test(SEG_NC), '9h #cmd-trigger max-width 460px');
ok(/#topbar \.tb-left #now-title \{ max-width: min/.test(SEG_NC), '9i #now-title 有 max-width（长标题不挤飞中区）');
ok(/#topbar \.topbar-tray \{/.test(SEG_NC), '9j .topbar-tray 样式在段内');
ok(/position: absolute/.test(TRAY_CSS) && /top: 100%/.test(TRAY_CSS), '9k ★ 托盘绝对定位下拉（脱离文档流，不撑高不挤压中区）',
  TRAY_CSS ? '' : 'TRAY_CSS 未取到');
ok(/right: 0/.test(TRAY_CSS), '9l 托盘贴右（right:0，右对齐下拉）');
ok(/z-index: 31/.test(TRAY_CSS) && !/z-index:\s*9{3,}/.test(SEG_NC), '9m ★ 托盘 z-index=31（顶栏衍生层，无 9999 魔法数）');
ok(/background: var\(--panel\)/.test(TRAY_CSS) && /box-shadow: 0 8px 24px var\(--shadow\)/.test(TRAY_CSS),
  '9n 托盘背景走 --panel / 阴影走 --shadow（零字面色值）');
ok(/-webkit-app-region: no-drag/.test(TRAY_CSS), '9o ★ 托盘 no-drag（下拉浮出顶栏拖拽区后仍可点）');
ok(/flex-direction: column/.test(TRAY_CSS), '9p 托盘纵向排布（下拉菜单形态）');
ok(/\.tb-sep \{ flex: none; width: 1px; align-self: stretch; margin: 2px 4px; background: var\(--line\); \}/.test(SEG_NC),
  '9q 左区 1px 分隔走 var(--line)');
{
  const sizes = (SEG_NC.match(/font-size:\s*([0-9.]+)px/g) || []).map((s) => s.replace(/font-size:\s*/, '').replace('px', ''));
  const bad = sizes.filter((n) => ['10', '11', '12', '13', '15'].indexOf(n) < 0);
  ok(sizes.length > 0 && bad.length === 0, '9r ★ 本段零新增字号档（仅 10/11/12/13/15px）',
    'found=' + sizes.join('/') + (bad.length ? ' bad=' + bad.join(',') : ''));
}
ok(!/animation:[^;]*[0-9]+ms/.test(SEG_NC) && !/transition:[^;]*[0-9]+ms/.test(SEG_NC),
  '9s 动效时长走变量（无写死毫秒）');
ok(!/body\.topbar-collapsed/.test(SEG), '9t 本段未触碰 body.topbar-collapsed*（asar 门禁钉住）');

// ============================================================================
section('10. ★ 有牙自证（原样 PASS / 变异 FAIL）');
// ============================================================================
const swapOrder = (src) => src.replace(
  '        <button id="btn-ai-topbar" title="AI 助手（Ctrl+Shift+A）">✦ AI</button>\n        <button id="btn-theme" title="切换主题（多套配色）">◐ 主题</button>',
  '        <button id="btn-theme" title="切换主题（多套配色）">◐ 主题</button>\n        <button id="btn-ai-topbar" title="AI 助手（Ctrl+Shift+A）">✦ AI</button>');
const delTray = (src) => src.replace(/\s*<div id="topbar-tray"[\s\S]*?<\/div>\n/, '\n');

hasTeeth('2 #btn-ai-topbar 先于 #btn-theme',
  (src) => src.indexOf('id="btn-ai-topbar"') < src.indexOf('id="btn-theme"'),
  H, swapOrder(H));
hasTeeth('1 #topbar-tray 存在',
  (src) => topbarRegion(src).indexOf('id="topbar-tray"') >= 0,
  H, delTray(H));
hasTeeth('7 托盘 6 钮在托盘之后',
  (src) => {
    const reg = topbarRegion(src); const iT = reg.indexOf('id="topbar-tray"');
    return iT >= 0 && TRAY_IDS.every((id) => reg.indexOf('id="' + id + '"') > iT);
  },
  H, delTray(H));
hasTeeth('7d 预览/保存留主行（不进托盘）',
  (src) => { const r = topbarRegion(src); const iT = r.indexOf('id="topbar-tray"'); return iT >= 0 && MAINROW_PS.every((id) => r.indexOf('id="' + id + '"') > 0 && r.indexOf('id="' + id + '"') < iT); },
  H, H.replace('        <button id="btn-preview" class="hidden" title="编辑同步预览（Ctrl+Shift+P）">预览</button>\n', '')
    .replace('<div id="topbar-tray" class="topbar-tray hidden" aria-label="次级工具">',
      '<div id="topbar-tray" class="topbar-tray hidden" aria-label="次级工具">\n          <button id="btn-preview" class="hidden" title="编辑同步预览（Ctrl+Shift+P）">预览</button>'));
hasTeeth('9b 零字面色值',
  (src) => !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, S.replace('#topbar .tb-cmd {', '#topbar .tb-cmd { background: #abcdef;'));
hasTeeth('8 托盘同源同步',
  (src) => /const tray = el\('topbar-tray'\);\s*\n\s*if \(tray\) tray\.classList\.toggle\('hidden', compact\);/.test(src),
  R, R.replace("if (tray) tray.classList.toggle('hidden', compact);", 'void 0;'));
hasTeeth('9k 托盘绝对定位下拉',
  (src) => { const t = trayCss(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')); return /position: absolute/.test(t) && /top: 100%/.test(t); },
  S, S.replace('  position: absolute;\n  top: 100%;', '  position: static;\n  top: auto;'));
hasTeeth('8 TOPBAR_SECONDARY 逐字未变',
  (src) => /const TOPBAR_SECONDARY = \['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'\]/.test(src),
  R, R.replace("['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme']",
    "['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-theme', 'btn-export']"));
hasTeeth('9e 左区可收缩（非 flex:none）',
  (src) => /\.tb-left \{ flex: 0 1 auto; min-width: 0; \}/.test(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, S.replace('.tb-left { flex: 0 1 auto; min-width: 0; }', '.tb-left { flex: none; }'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M2-b1 顶栏三区化门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
