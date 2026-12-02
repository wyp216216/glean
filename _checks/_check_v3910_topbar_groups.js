/* ============================================================================
 * _check_v3910_topbar_groups.js —— v3.91.0 专项门禁：界面优化问题清单 #4 顶栏按钮分组
 *
 * 背景重走查（2026-11-30 现场核实，清单原文 09-20 现状已过期）：
 *   清单原建议「竖分隔线分五组——新建｜阅读·编辑｜字号 A-/A+｜行距·大纲｜导出·日夜」，
 *   但其中四组早已各有所归：阅读·编辑分段 v3.2 REQ #9 迁 #doc-toolbar；
 *   A-/A+/行距/大纲/导出 v2.16 M2-b1 起在次级托盘（下拉形态自成一组，无需线）；
 *   云/Git v3.0 迁底栏；「日夜切换」现状是「◐ 主题」。tooltip 清单原文要求
 *   「全部补 tooltip」——现场核实右区主行 7 钮 title 全在（零改动）。
 *   重走查后的簇＝创建（新建/速记）｜编辑态（分栏预览/保存）｜外观与入口（主题/⋯/收起钮），
 *   最小落地＝右区主行两条 .tb-sep 竖分隔线（CSS-only 显隐，零 JS 改动）。
 *
 * 覆盖：
 *   A DOM 结构：两条 sep 的位置/数量/aria-hidden + 既有顺序钉未破
 *   B CSS 抑制：阅读态（#btn-save.hidden）时第二条 sep 由相邻选择器隐藏（防双竖线）
 *   C 兼容复核：左区 sep 恰 1 不被污染；#topbar 区间 sep 总数恰 3
 *   D 零新色值：v3.91.0 CSS 段无十六进制字面色值
 *   E 版本双源 3.91.0
 *
 * 牙（5 颗，变异 → 必须 FAIL）：
 *   T1 摘第一条 sep            T2 摘第二条 sep
 *   T3 第一条 sep 挪到 #btn-save 之后（簇界错位）
 *   T4 摘 CSS 抑制规则          T5 右区多插第三条 sep
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const section = (t) => console.log('\n--- ' + t + ' ---');
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.error('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const cnt = (s, m) => s.split(m).length - 1;

const H = read('index.html');
const S = read('styles.css');

// ---- 切片：#topbar 区间 / 右区 / 左区（与 _check_v216_topbar.js 同锚） ----
function topbarRegion(src) {
  const i = src.indexOf('<div id="topbar">');
  if (i < 0) return '';
  const j = src.indexOf('<div id="shell-row">', i);
  return src.slice(i, j < 0 ? src.length : j);
}
const REGION = topbarRegion(H);
const RIGHT = REGION.slice(REGION.indexOf('<div class="tb-right">'));
const LEFT = REGION.slice(REGION.indexOf('<div class="tb-left">'), REGION.indexOf('<div class="tb-mid">'));

// ---------- A. DOM 结构 ----------
section('A. 右区两条簇分隔线（位置/数量/零交互/既有顺序钉未破）');
const SEP = '<span class="tb-sep" aria-hidden="true"></span>';
const iQuick = H.indexOf('id="btn-quick-note"');
const iPreview = H.indexOf('id="btn-preview"');
const iSave = H.indexOf('id="btn-save"');
const iTheme = H.indexOf('id="btn-theme"');
const iSep1 = H.indexOf(SEP, H.indexOf('<div class="tb-right">'));
const iSep2 = H.indexOf(SEP, iSep1 + 1);
ok(iSep1 > iQuick && iSep1 < iPreview, 'A1 ★ 第一条 sep 在 速记 之后、分栏预览 之前（创建簇｜编辑态 分界）',
  'pos ' + iSep1);
ok(iSep2 > iSave && iSep2 < iTheme, 'A2 ★ 第二条 sep 在 保存 之后、主题 之前（编辑态｜外观簇 分界）',
  'pos ' + iSep2);
ok(cnt(RIGHT, 'class="tb-sep"') === 2, 'A3 ★ 右区 .tb-sep 恰 2 个',
  'n=' + cnt(RIGHT, 'class="tb-sep"'));
ok(cnt(RIGHT, SEP) === 2
  && !/(<span class="tb-sep")(?! aria-hidden)/.test(REGION),
  'A4 右区两条 sep 均 aria-hidden 零交互装饰（区间内无裸 tb-sep span）');
// 既有顺序钉复核（_check_v216_topbar.js 1h 同口径）：插入 sep 不得破坏次序
const inOrder = (src, arr) => { let last = -1; for (const m of arr) { const i = src.indexOf(m); if (i < 0 || i < last) return false; last = i; } return true; };
ok(inOrder(RIGHT, ['id="btn-new-file"', 'id="btn-preview"', 'id="btn-save"', 'id="btn-theme"', 'id="btn-more"', 'id="btn-topbar-fold"', 'id="topbar-tray"']),
  'A5 既有右区次序钉未破：new-file→preview→save→theme→more→fold→tray');
// tooltip 现状复核（清单原文要求「全部补 tooltip」——现场已在，钉住防回退）
['id="btn-new-file"', 'id="btn-quick-note"', 'id="btn-preview"', 'id="btn-save"', 'id="btn-theme"', 'id="btn-more"', 'id="btn-topbar-fold"']
  .forEach((id) => {
    const m = H.indexOf(id);
    ok(m >= 0 && /<button [^>]*title="/.test(H.slice(H.lastIndexOf('<button', m), m + 120)),
      'A6 ' + id.replace('id="', '#').replace('"', '') + ' 带 title');
  });

// ---------- B. CSS 抑制规则 ----------
section('B. 阅读态双竖线抑制（相邻选择器）');
ok(/#topbar #btn-save\.hidden \+ \.tb-sep \{\s*display:\s*none;\s*\}/.test(S),
  'B1 ★ `#topbar #btn-save.hidden + .tb-sep { display:none }` 在位（阅读态第二条 sep 随编辑态簇隐藏）');

// ---------- C. 兼容复核 ----------
section('C. 既有口径不被污染');
ok(cnt(LEFT, 'class="tb-sep"') === 1, 'C1 ★ 左区 .tb-sep 恰 1 个（_check_v216_m4a.js A4 口径独立复核）');
ok(cnt(REGION, 'class="tb-sep"') === 3, 'C2 #topbar 区间 .tb-sep 总数恰 3（左 1 + 右 2）',
  'n=' + cnt(REGION, 'class="tb-sep"'));

// ---------- D. 零新色值 ----------
section('D. v3.91.0 CSS 段零新色值');
{
  const iStart = S.indexOf('===== v3.91.0（界面优化问题清单 #4');
  const iEnd = S.indexOf('===== /v3.91.0 =====');
  ok(iStart >= 0 && iEnd > iStart, 'D1 v3.91.0 段定位');
  const seg = iStart >= 0 ? S.slice(iStart, iEnd) : '';
  ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(seg), 'D2 ★ 段内零十六进制字面色值（复用 var(--line)）');
}

// ---------- E. 版本双源 ----------
section('E. 版本双源 3.98.0');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');
ok(/"version":\s*"3\.98\.0"/.test(PKG), 'E1 package.json 3.98.0');
ok(/"version":\s*"3\.98\.0"/.test(CONF), 'E2 tauri.conf.json 3.98.0（双真源一致）');
// v3.92.0 重基线：E 段版本钉 3.91.0 → 3.92.0（随版本滚动，断言口径不变）
// v3.93.0 重基线：E 段版本钉 3.92.0 → 3.93.0（随版本滚动，断言口径不变）
// v3.97.2 重基线：版本钉 3.93.0 → 3.98.0（随版本滚动，断言口径不变）

// ---------- F. 变异牙 ----------
section('F. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
const checkAll = (src, css) => {
  const reg = topbarRegion(src);
  const right = reg.slice(reg.indexOf('<div class="tb-right">'));
  const s1 = src.indexOf(SEP, src.indexOf('<div class="tb-right">'));
  const s2 = src.indexOf(SEP, s1 + 1);
  const a1 = s1 > src.indexOf('id="btn-quick-note"') && s1 < src.indexOf('id="btn-preview"');
  const a2 = s2 > src.indexOf('id="btn-save"') && s2 < src.indexOf('id="btn-theme"');
  const a3 = cnt(right, 'class="tb-sep"') === 2;
  const b1 = /#topbar #btn-save\.hidden \+ \.tb-sep \{\s*display:\s*none;\s*\}/.test(css);
  return { a1, a2, a3, b1, bad: !(a1 && a2 && a3 && b1) };
};
const pristine = H;
// 右区第 n 个 SEP 的精确摘除（replace 会命中左区首个，必须索引定位）
const removeRightSep = (src, nth) => {
  const anchor = src.indexOf('<div class="tb-right">');
  let i = -1;
  for (let k = 0; k <= nth; k++) i = src.indexOf(SEP, k === 0 ? anchor : i + 1);
  return src.slice(0, i) + src.slice(i + SEP.length);
};
// T1 摘第一条 sep
ok(checkAll(removeRightSep(pristine, 0), S).bad, 'T1 ★ 摘第一条 sep → A1/A3 判红');
// T2 摘第二条 sep
ok(checkAll(removeRightSep(pristine, 1), S).bad, 'T2 ★ 摘第二条 sep → A2/A3 判红');
// T3 第一条 sep 挪到 #btn-save 之后（簇界错位）
{
  let moved = pristine.replace(SEP + '\n', '');
  const saveLine = moved.indexOf('\n', moved.indexOf('id="btn-save"'));
  moved = moved.slice(0, saveLine + 1) + SEP + '\n' + moved.slice(saveLine + 1);
  ok(checkAll(moved, S).bad, 'T3 ★ 第一条 sep 挪到保存之后 → A1 判红（簇界错位的牙）');
}
// T4 摘 CSS 抑制规则
ok(checkAll(pristine, S.replace(/#topbar #btn-save\.hidden \+ \.tb-sep \{\s*display:\s*none;\s*\}/, '')).bad,
  'T4 ★ 摘 CSS 抑制规则 → B1 判红');
// T5 右区多插第三条 sep
{
  const trayAnchor = pristine.indexOf('<div id="topbar-tray"');
  const extra = pristine.slice(0, trayAnchor) + SEP + '\n      ' + pristine.slice(trayAnchor);
  ok(checkAll(extra, S).bad, 'T5 ★ 右区多插第三条 sep → A3 判红');
}

console.log('\n' + '='.repeat(60));
console.log(`断言：${pass} 通过 / ${fail} 失败`);
console.log(fail ? '结果：FAIL' : '结果：ALL GREEN');
process.exit(fail ? 1 : 0);
