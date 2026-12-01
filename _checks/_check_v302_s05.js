/* ============================================================================
 * _check_v302_s05.js —— v3.0 外壳批次「REQ-S05 云/Git 三件搬底栏 + 命令面板兜底」门禁
 *
 * 为什么要它：这是一次「搬 DOM」——能力没丢、页面也开得起来，但四类静默失败只有门禁能拦：
 *   ① 簇搬走后顶栏残留空壳 / 又被改回去（回流顶栏 → 顶栏是 drag 区，<div> 形态的 #sync-info 点击被吃掉）；
 *   ② 作用域没跟着搬（样式仍写 #topbar .sync-bar → 底栏里簇变成裸 flex，边框/背景/字号全不对）；
 *   ③ 底栏是 11px、.sync-bar 侧栏基线是 12px，漏写 font-size 就是混排（肉眼要逐像素比才看得出）；
 *   ④ 浮层锚点从顶栏换到底栏后「向下弹」会被窗口底边 clamp 到屏幕中部（离按钮一整屏）；
 *   ⑤ 底栏在禅模式下整条隐藏 → 没有 CMD_ITEMS 兜底 = 能力真的丢了。
 *
 * 覆盖：
 *   §A DOM：6 个 id 全在 #statusbar 区间内（status-file 之后、flex-sp 之前）
 *   §B 反向：#topbar / #sidebar 区间内零 sync 元素（不许回流）
 *   §C CSS：作用域搬到 #statusbar、font-size 11px 在作用域内、max-width 220px、无 #topbar .sync-bar 残留
 *   §D renderer：toggleGitPanel 有向上弹分支 + display:none 全 0 矩形判别
 *   §E CMD_ITEMS：sync-now / sync-settings / git 三条，run 非空、不设 needEdit/visible、hint 留空
 *   §F 有牙自证（每条关键断言一个变异体）
 *
 * 纪律（沿用 _check_v216_* 系列）：纯 Node 可跑、不启 GUI、不联网；收尾显式 process.exit。
 *   ★ 切 renderer.js 必须自带换行归一（_check_eol.js E2 口径），并已进其 THIS_ROUND 表。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => {
  try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; }
};
const H = readSrc('index.html');
const S = readSrc('styles.css');
const R = readSrc('renderer.js');
const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');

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
function inOrder(src, arr) {
  let last = -1;
  for (const m of arr) { const i = src.indexOf(m); if (i < 0 || i < last) return false; last = i; }
  return true;
}
// 底栏整块：#statusbar 开标签 → 紧随的兄弟 #toc-panel（★ 不能按首个 </div> 切，那只是 #sync-bar 自己的闭合）
const statbarOf = (src) => sliceBetween(src, '<div id="statusbar">', '<div id="toc-panel"');
// 顶栏区间：与 _check_v216_topbar 同口径（#topbar 开标签 → 兄弟 #shell-row）
const topbarOf = (src) => sliceBetween(src, '<div id="topbar">', '<div id="shell-row">');
const sidebarOf = (src) => sliceBetween(src, '<aside id="sidebar"', '</aside>');
const SYNC_IDS = ['sync-bar', 'sync-info', 'sync-icon', 'sync-text', 'btn-sync-now', 'btn-git'];
const cmdBlockOf = (src) => (src.match(/const CMD_ITEMS = \[[\s\S]*?\n\];/) || [''])[0];
// CMD_ITEMS 内单条（对象字面量 → 行）
const cmdItemOf = (src, id) => {
  const b = cmdBlockOf(src);
  const m = b.split('\n').find((l) => l.indexOf("{ id: '" + id + "'") >= 0);
  return m || '';
};

// ============================================================================
section('A. DOM：云/Git 簇 6 个 id 全在 #statusbar 内（REQ-S05 §C-3.1）');
const SB = statbarOf(H);
const inSb = SYNC_IDS.filter((id) => SB.indexOf('id="' + id + '"') >= 0);
ok(SB.length > 0, 'A0 取到 #statusbar 区间', 'len=' + SB.length);
ok(inSb.length === SYNC_IDS.length,
  'A1 ★ 6 个 id（sync-bar/sync-info/sync-icon/sync-text/btn-sync-now/btn-git）全在 #statusbar 内',
  'in=' + inSb.length + '/' + SYNC_IDS.length);
ok(inOrder(SB, ['id="status-file"', 'id="sync-bar"', 'class="flex-sp"']),
  'A2 ★ 位置：status-file 之后、flex-sp 之前（归「状态信息组」，不挤右侧图标组）');
ok((H.match(/id="sync-bar"/g) || []).length === 1, 'A3 全仓 #sync-bar 唯一（搬家不留双份）',
  'n=' + (H.match(/id="sync-bar"/g) || []).length);
hasTeeth('A1 6 个 id 在底栏', (src) => SYNC_IDS.every((id) => statbarOf(src).indexOf('id="' + id + '"') >= 0),
  H, (() => {   // 变异：从底栏把簇整块删掉
    const sb = statbarOf(H);
    const a = H.indexOf('<div id="sync-bar"', H.indexOf('<div id="statusbar">'));
    const b = H.indexOf('</div>', H.indexOf('<button id="btn-git"', a)) + '</div>'.length;
    return H.slice(0, a) + H.slice(b);
  })());

// ============================================================================
section('B. 反向钉：不许回流 #topbar / #sidebar');
ok(topbarOf(H).indexOf('id="sync-bar"') < 0 && topbarOf(H).indexOf('id="sync-info"') < 0
  && topbarOf(H).indexOf('id="btn-git"') < 0,
  'B1 ★ #topbar 区间内零 sync 元素（顶栏是 drag 区，<div> 形态会被吃掉点击）');
ok(sidebarOf(H).indexOf('id="sync-bar"') < 0 && sidebarOf(H).indexOf('id="btn-git"') < 0,
  'B2 ★ #sidebar 区间内零 sync 元素（v2.19.1 #5 原反向钉，仍然成立）');
hasTeeth('B1 不许回流 #topbar', (src) => topbarOf(src).indexOf('id="sync-bar"') < 0,
  H, H.replace('<button id="btn-theme"', '<div id="sync-bar" class="sync-bar"></div>\n      <button id="btn-theme"'));
hasTeeth('B2 不许回流 #sidebar', (src) => sidebarOf(src).indexOf('id="sync-bar"') < 0,
  H, H.replace('<div class="dir-hint">', '<div id="sync-bar" class="sync-bar"></div>\n      <div class="dir-hint">'));

// ============================================================================
section('C. CSS：作用域 #topbar → #statusbar（REQ-S05 §C-3.2）');
const SC = stripC(S);
const sbBar = (SC.match(/#statusbar \.sync-bar \{[^}]*\}/) || [''])[0];
ok(sbBar.length > 0, 'C1 存在 #statusbar .sync-bar 作用域规则');
ok(/padding: 0;/.test(sbBar) && /border: none;/.test(sbBar) && /background: transparent;/.test(sbBar),
  'C2 ★ 底栏语境覆写侧栏基线（padding/border/background 归零）');
ok(/font-size: 11px;/.test(sbBar),
  'C3 ★ font-size: 11px 写在 #statusbar 作用域内（.sync-bar 侧栏基线是 12px，漏了就是混排）');
ok(/#statusbar \.sync-bar #sync-info \{[^}]*max-width: 220px;/.test(SC), 'C4 ★ #sync-info 放宽到 220px');
ok(/#statusbar \.sync-bar #sync-icon \{ flex: none; \}/.test(SC), 'C5 #sync-icon 作用域已改底栏');
ok(SC.indexOf('#topbar .sync-bar') < 0, 'C6 ★ styles.css 已无 #topbar .sync-bar 残留（不留假真源）');
ok(SC.indexOf('-webkit-app-region: no-drag') < 0 || !/#topbar \.sync-bar #sync-info \{ -webkit-app-region/.test(SC),
  'C7 no-drag 放行规则已随搬迁退役（底栏不是拖拽区）');
ok(/@media \(max-width: 900px\) \{\s*#statusbar \.sync-bar #sync-text \{ display: none; \}/.test(SC),
  'C8 ★ 窄态降级改到 900px 底栏语境（原 1100px 顶栏那条已删）');
ok(!/max-width: 1100px\) \{[\s\S]{0,400}?#topbar \.sync-bar #sync-text/.test(SC),
  'C9 原 1100px 块内不再有失效的顶栏 sync-text 规则');
hasTeeth('C3 font-size 11px', (src) => {
  const b = (stripC(src).match(/#statusbar \.sync-bar \{[^}]*\}/) || [''])[0];
  return /font-size: 11px;/.test(b);
}, S, S.replace('#statusbar .sync-bar { display: flex; align-items: center; gap: 6px; padding: 0; border: none; background: transparent; font-size: 11px; }',
  '#statusbar .sync-bar { display: flex; align-items: center; gap: 6px; padding: 0; border: none; background: transparent; }'));
hasTeeth('C6 无 #topbar .sync-bar 残留', (src) => stripC(src).indexOf('#topbar .sync-bar') < 0,
  S, S.replace('#statusbar .sync-bar { display: flex;', '#topbar .sync-bar { display: flex;'));

// ============================================================================
section('D. renderer：toggleGitPanel 底栏锚点 → 向上弹（REQ-S05 §C-3.3）');
const tgp = (() => {
  const i = R.indexOf('function toggleGitPanel(anchor) {');
  if (i < 0) return '';
  const j = R.indexOf('\nasync function refreshGit()', i);
  return R.slice(i, j < 0 ? i + 2000 : j);
})();
ok(tgp.length > 0, 'D0 取到 toggleGitPanel 函数体', 'len=' + tgp.length);
ok(/const above = r\.top - p\.offsetHeight - 6;/.test(tgp),
  'D1 ★ 有「向上弹」分支（above = r.top − 面板高 − 6）');
ok(/below \+ p\.offsetHeight <= window\.innerHeight - 8/.test(tgp),
  'D2 ★ 先判「下方放得下」再决定向上/向下（不做无脑 clamp）');
ok(/r && \(r\.width \|\| r\.height\)/.test(tgp),
  'D3 ★ 判 r.width || r.height（display:none 元素 getBoundingClientRect 全 0，只判 r 真值会定位到 (8,8)）');
ok(/toggleGitPanel\(null\)/.test(R), 'D4 命令面板走 toggleGitPanel(null)（无锚点分支存在）');
hasTeeth('D1 向上弹分支', (src) => {
  const i = src.indexOf('function toggleGitPanel(anchor) {');
  const j = src.indexOf('\nasync function refreshGit()', i);
  const b = src.slice(i, j);
  return /const above = r\.top - p\.offsetHeight - 6;/.test(b);
}, R, R.replace('const above = r.top - p.offsetHeight - 6;', 'const above = 0;'));
hasTeeth('D3 全 0 矩形判别', (src) => {
  const i = src.indexOf('function toggleGitPanel(anchor) {');
  const j = src.indexOf('\nasync function refreshGit()', i);
  return /r && \(r\.width \|\| r\.height\)/.test(src.slice(i, j));
}, R, R.replace('if (r && (r.width || r.height)) {', 'if (r) {'));

// ============================================================================
section('E. CMD_ITEMS：云/Git 三条兜底（REQ-S05 §E-1.2 / U-14）');
const CB = cmdBlockOf(R);
ok(CB.length > 0, 'E0 取到 CMD_ITEMS 数组字面值', 'len=' + CB.length);
['sync-now', 'sync-settings', 'git'].forEach((id) => {
  const item = cmdItemOf(R, id);
  ok(item.length > 0, 'E1 CMD_ITEMS 含 { id: \'' + id + '\' }', item ? '' : '缺');
  ok(/run: \(\) => \{ [^}]+ \}/.test(item), 'E2 ' + id + ' 的 run 非空且转调既有函数（不是空壳）');
  ok(!/needEdit\s*:/.test(item), 'E3 ' + id + ' 不设 needEdit（设了等于换一种方式丢能力）');
  ok(!/visible\s*:/.test(item), 'E4 ' + id + ' 不设 visible（同上）');
  ok(/hint: ''/.test(item), 'E5 ' + id + ' 的 hint 留空（本无快捷键，不许编造）');
});
ok(/id: 'sync-now'[\s\S]*?onSyncNow\(\)/.test(cmdItemOf(R, 'sync-now')), 'E6 sync-now → onSyncNow()');
ok(/id: 'sync-settings'[\s\S]*?openSyncSettings\(\)/.test(cmdItemOf(R, 'sync-settings')), 'E7 sync-settings → openSyncSettings()（U-15：只开设置页，不复制冲突分支）');
ok(/id: 'git'[\s\S]*?toggleGitPanel\(null\)/.test(cmdItemOf(R, 'git')), 'E8 git → toggleGitPanel(null)（无锚点，走右下角分支）');
ok(cmdBlockOf(R).indexOf("el('btn-sync-now')") < 0 && cmdBlockOf(R).indexOf("el('btn-git')") < 0,
  'E9 ★ 不用 el(...).click() 绕道（按钮在禅模式下是隐藏的）');
hasTeeth('E1 三条 id 齐全', (src) => ['sync-now', 'sync-settings', 'git'].every((id) => cmdItemOf(src, id).length > 0),
  R, R.replace("{ id: 'sync-now',", "{ id: 'sync-now-x',"));
hasTeeth('E4 git 项不设 visible', (src) => !/visible\s*:/.test(cmdItemOf(src, 'git')),
  R, R.replace("run: () => { toggleGitPanel(null); } },", "visible: () => false, run: () => { toggleGitPanel(null); } },"));

// ============================================================================
section('F. 顶栏其余瘦身本批未做（asar270 依赖 #btn-more / #more-menu 存在）');
// ★ 2026-10-20 更新：asar250/260 已按「退役 → 反向钉」处置，不再断 #btn-more / #more-menu；
//   「顶栏其余瘦身能不能做」的依赖方因此从 3 处降到 1 处（只剩 _check_asar270.js）。
//   下批真要删 #btn-more 时，需同批改掉 asar270 那条（改成反向钉 + 能力替身：命令面板/折叠钮）。
ok((H.match(/id="btn-more"/g) || []).length === 1, 'F1 #btn-more 仍在 index.html（1 处）',
  'n=' + (H.match(/id="btn-more"/g) || []).length);
ok((H.match(/id="more-menu"/g) || []).length === 1, 'F2 #more-menu 仍在 index.html（1 处）',
  'n=' + (H.match(/id="more-menu"/g) || []).length);

// ============================================================================
console.log('\n============================================');
console.log('  v3.0 REQ-S05 云/Git 搬底栏 + 命令面板兜底：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
