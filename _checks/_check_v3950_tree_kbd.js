/* ============================================================================
 * _check_v3950_tree_kbd.js —— v3.95.0 专项门禁：需求池 #7 目录树键盘导航
 *
 * 需求池 #7（竞品 Typora 1.14.6「Add keyboard navigation on file tree」）方案 1 落地：
 *   树行 roving tabindex（组内一个 Tab 停靠点 = 当前打开的 .node.active，否则第一条）
 *   + 委托 keydown：↑↓ 在可见节点序列里移动 / → 展开·进首子 / ← 收起·回父级 / Enter·Space 激活。
 *   可见序列 = querySelectorAll('.node')——renderNodes 只递归「已展开」子树，折叠子树不进 DOM，
 *   天然排除，不另建状态机（方案原文口径）。父级回退走渲染期写入的 dataset.parent
 *   （树行是平铺兄弟、无 DOM 嵌套，逻辑父级只有渲染期知道）。
 *   处理过的键一律 preventDefault + stopPropagation（不拦会冒泡到全局被判成「上下篇翻文档」，
 *   listEl:16410 同款坑）。焦点环零新造样式：.node:focus-visible 并进 styles.css
 *   键盘焦点环全局段（outline 2px --accent）。tree-ops 的真按钮 closest('.node') 为空直接放行。
 *
 * 覆盖：
 *   A renderer.js 静态：V3950 标记段 / 三函数 / 委托监听接线 / dataset.parent / 重绘复位
 *   B 行为真跑（从 renderer.js 原样抽 V3950 段进 new Function，DOM stub 真跑 12 断言）
 *   C 镜像同步：主工程/镜像 renderer.js + styles.css md5 一致 + bridge 3.98.0
 *   D styles.css：.node:focus-visible 并进全局焦点环段 + v3.95.0 段零新色值
 *   E 版本双源 3.99.2
 *
 * 牙（5 颗，变异 → 对应断言必须 FAIL）：
 *   T1 ↑↓ 步进改 0（移动失效）        T2 → 展开分支拆除（expanded.add/renderTree/refocus 丢失）
 *   T3 ← 回父级 dataset.parent 断源    T4 Enter 激活拆除（row.click 丢失）
 *   T5 roving tabindex 复位拆除（applyTreeFocusables 不再写 tabindex）
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const section = (t) => console.log('\n--- ' + t + ' ---');
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.error('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const cnt = (s, m) => s.split(m).length - 1;
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

const R = read('renderer.js');
const S = read('styles.css');
const MR = read('tauri-poc/frontend/renderer.js');
const MS = read('tauri-poc/frontend/styles.css');
const BRIDGE = read('tauri-poc/frontend/bridge.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

const iBegin = R.indexOf('/* V3950_TREE_KBD_BEGIN */');
const iEnd = R.indexOf('/* V3950_TREE_KBD_END */');
const SEG = iBegin >= 0 && iEnd > iBegin ? R.slice(iBegin, iEnd) : '';

// ---------- A. renderer.js 静态 ----------
section('A. renderer.js 静态结构');
ok(iBegin >= 0 && iEnd > iBegin, 'A1 ★ V3950_TREE_KBD 标记段定位');
ok(/function treeKeyNavigate\(e, root\)/.test(SEG), 'A2 ★ treeKeyNavigate(e, root) 纯入口');
ok(/function applyTreeFocusables\(focusNode\)/.test(SEG), 'A3 applyTreeFocusables（roving tabindex）');
ok(/function refocusTreeRel\(rel\)/.test(SEG), 'A4 refocusTreeRel（重绘后按 rel 找回焦点）');
ok(/closest\('\.node'\)/.test(SEG) && /!root\.contains\(row\)/.test(SEG),
  'A5 ★ closest(.node) 守卫（tree-ops 真按钮 / 树外 target 直接放行）');
ok(/treeEl\.addEventListener\('keydown', \(e\) => \{\s*\n\s*if \(treeKeyNavigate\(e, treeEl\)\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); \}/.test(SEG),
  'A6 ★ 委托监听接线：处理过的键 preventDefault + stopPropagation（防全局翻篇）');
ok(/Enter.*Space/.test(SEG.replace(/\n/g, '')) || (/e\.key === 'Enter' \|\| e\.key === ' '/.test(SEG)), 'A7 Enter/Space 激活分支');
ok(/e\.key === 'ArrowDown' \|\| e\.key === 'ArrowUp'/.test(SEG), 'A8 ↑↓ 移动分支');
ok(/e\.key === 'ArrowRight' && kind === 'dir'/.test(SEG), 'A9 → 仅 dir 行展开/进首子');
ok(/e\.key === 'ArrowLeft'/.test(SEG), 'A10 ← 收起/回父级分支');
ok(/querySelectorAll\('\.node'\)/.test(SEG) && !/offsetParent/.test(SEG),
  'A11 ★ 可见序列 = querySelectorAll(.node)（折叠子树不进 DOM 天然排除，无 offsetParent 过滤）');
ok(/renderNodes\(nodes, container, depth, parentRel\)/.test(R), 'A12 renderNodes 签名带 parentRel');
ok(/row\.dataset\.parent = parentRel \|\| '';/.test(R), 'A13 ★ dataset.parent 渲染期写入（← 回父级数据源）');
ok(/renderNodes\(node\.children, container, depth \+ 1, node\.rel\)/.test(R),
  'A14 ★ 递归传 node.rel 作父级');
ok(/applyTreeFocusables\(\);/.test(R) && R.indexOf('applyTreeFocusables();', R.indexOf('function renderTree()')) > -1,
  'A15 ★ renderTree 末尾复位 roving tabindex（重绘后 Tab 落点不悬空）');
ok(cnt(R, 'function treeKeyNavigate') === 1, 'A16 treeKeyNavigate 定义唯一');

// ---------- B. 行为真跑（原样抽段 + DOM stub） ----------
section('B. 行为真跑（renderer.js V3950 段原样执行，12 断言）');
// DOM stub：平铺树行（与 renderNodes 输出同构，无 DOM 嵌套）
//   DOM 序：dirA(展开) fileA1(dirA 子) dirB(收起) fileRoot —— dirB 的子行不进 DOM
const mkRow = (rel, kind, parent, open) => ({
  dataset: { rel, kind, parent: parent || '', open: open || '' },
  classList: { contains: (c) => c === 'node' },
  clicks: 0, focused: 0, tabIndex: null,
  click() { this.clicks++; },
  focus() { this.focused++; },
  setAttribute(k, v) { if (k === 'tabindex') this.tabIndex = String(v); },
});
const mkWorld = () => {
  // ★ 每个 world 独立建行：focused/tabIndex 计数不跨块污染
  const wrows = [
    mkRow('r:dirA', 'dir', '', '1'),
    mkRow('r:fileA1', 'file', 'r:dirA'),
    mkRow('r:dirB', 'dir', ''),
    mkRow('r:fileRoot', 'file', ''),
  ];
  wrows[0].nextElementSibling = wrows[1]; // 展开的 dirA → 首子渲染在紧邻下一行
  const wroot = {
    contains: () => true,
    addEventListener: () => {}, // 段内 if (treeEl) 委托接线在 stub 上空挂（真跑只调 nav/focus）
    querySelectorAll: (sel) => (sel === '.node' ? wrows : []),
    querySelector: (sel) => {
      const m = sel.match(/data-rel="([^"]*)"/);
      return m ? wrows.find((r) => r.dataset.rel === m[1]) || null : null;
    },
  };
  return { rows: wrows, root: wroot };
};
const mkEv = (key, row) => ({ key, target: { closest: (sel) => (sel === '.node' ? row : null) } });

// 抽段执行：treeEl/expanded/renderTree/window 由参数注入，GUI 与门禁同一份逻辑
const runSeg = (src) => new Function('treeEl', 'expanded', 'renderTree', 'window',
  '"use strict";' + src + '\nreturn { nav: treeKeyNavigate, focus: applyTreeFocusables };');
const buildApi = (segSrc, expandedSet, wroot) => {
  const renderCalls = { n: 0 };
  const api = runSeg(segSrc)(wroot, expandedSet, () => { renderCalls.n++; },
    { CSS: { escape: (s) => s.replace(/["\\]/g, '\\$&') } });
  return { api, renderCalls };
};
const KEY = 'V3950_TREE_KBD_END';
const segOf = (src) => {
  const a = src.indexOf('/* V3950_TREE_KBD_BEGIN */');
  const b = src.indexOf('/* ' + KEY + ' */');
  return a >= 0 && b > a ? src.slice(a, b) : '';
};
const GOOD = segOf(R);

if (GOOD) {
  {
    const { rows, root } = mkWorld();
    const { api } = buildApi(GOOD, new Set(['r:dirA']), root);
    const r = api.nav(mkEv('ArrowUp', rows[1]), root); // ↑ 从 fileA1 → dirA
    ok(r === true, 'B1 ↑ 消费（返回 true，外层才会拦冒泡）');
    ok(rows[0].focused === 1, 'B2 ★ ↑ 移动：焦点 fileA1 → dirA');
    ok(rows[1].tabIndex === '-1' && rows[0].tabIndex === '0', 'B3 ★ roving：新停靠点 tabindex=0 / 其余 -1');
  }
  {
    const { rows, root } = mkWorld();
    const { api } = buildApi(GOOD, new Set(['r:dirA']), root);
    api.nav(mkEv('Enter', rows[1]), root);
    ok(rows[1].clicks === 1, 'B4 ★ Enter 激活复用 row.click（file=openFile / dir=展开收起）');
    const r2 = api.nav(mkEv(' ', rows[1]), root);
    ok(r2 === true && rows[1].clicks === 2, 'B5 Space 同 Enter');
  }
  {
    const { rows, root } = mkWorld();
    const ex = new Set(['r:dirA']);
    const { api, renderCalls } = buildApi(GOOD, ex, root);
    const r = api.nav(mkEv('ArrowRight', rows[2]), root); // → 收起的 dirB
    ok(r === true && ex.has('r:dirB') && renderCalls.n === 1 && rows[2].focused === 1,
      'B6 ★ → 展开收起 dir：expanded.add + renderTree + 焦点回落本行');
  }
  {
    const { rows, root } = mkWorld();
    const { api } = buildApi(GOOD, new Set(['r:dirA']), root);
    api.nav(mkEv('ArrowRight', rows[0]), root); // → 已展开的 dirA
    ok(rows[1].focused === 1, 'B7 ★ → 已展开：进首子（紧邻下一行）');
  }
  {
    const { rows, root } = mkWorld();
    const ex = new Set(['r:dirA']);
    const { api, renderCalls } = buildApi(GOOD, ex, root);
    const r = api.nav(mkEv('ArrowLeft', rows[0]), root); // ← 展开的 dirA
    ok(r === true && !ex.has('r:dirA') && renderCalls.n === 1 && rows[0].focused === 1,
      'B8 ★ ← 收起已展开 dir：expanded.delete + renderTree + 焦点回落本行');
  }
  {
    const { rows, root } = mkWorld();
    const { api } = buildApi(GOOD, new Set(['r:dirA']), root);
    api.nav(mkEv('ArrowLeft', rows[1]), root); // ← 文件行回父级
    ok(rows[0].focused === 1, 'B9 ★ ← file 行：按 dataset.parent 回父级');
  }
  {
    const { rows, root } = mkWorld();
    const { api } = buildApi(GOOD, new Set(['r:dirA']), root);
    const r = api.nav(mkEv('ArrowLeft', rows[3]), root); // ← 根文件行（无父级）
    ok(r === true && rows.every((x) => x.focused === 0), 'B10 ← 无父级：消费但不移动（不冒泡成翻篇）');
  }
  {
    const { rows, root } = mkWorld();
    const { api } = buildApi(GOOD, new Set(['r:dirA']), root);
    const r = api.nav(mkEv('Enter', null), root); // closest('.node') → null（tree-ops 按钮场景）
    ok(r === false, 'B11 ★ tree-ops 按钮/树外 target 放行（返回 false 走原生行为）');
  }
  {
    const { rows, root } = mkWorld();
    const { api } = buildApi(GOOD, new Set(['r:dirA']), root);
    api.focus(null); // 空焦点参数：回落 .node.active → rows[0]，不抛
    ok(rows[0].tabIndex === '0', 'B12 applyTreeFocusables(null) 回落停靠点不抛');
  }
} else {
  ok(false, 'B0 V3950 段抽取失败（静态 A1 应已红）');
}

// ---------- C. 前端镜像同步 ----------
section('C. 前端镜像同步（进 APK 的真源）');
ok(md5(R) === md5(MR), 'C1 ★ 主工程/镜像 renderer.js 逐位一致（md5 对表）');
ok(md5(S) === md5(MS), 'C2 主工程/镜像 styles.css 逐位一致（md5 对表）');
ok(/3\.99\.2/.test(BRIDGE), 'C3 bridge.js 版本 3.99.2（copy-frontend 注入）');
ok(segOf(MR).indexOf('function treeKeyNavigate') > -1, 'C4 ★ 镜像含 V3950 段（同段同逻辑）');

// ---------- D. styles.css 焦点环 ----------
section('D. styles.css 焦点环并入全局段 + 零新色值');
{
  const iRing = S.indexOf('键盘焦点环');
  const iRingEnd = S.indexOf('}', S.indexOf('.node:focus-visible', iRing));
  ok(iRing >= 0, 'D1 键盘焦点环全局段定位');
  const ring = S.slice(iRing, iRingEnd);
  ok(/\.node:focus-visible/.test(ring) && /outline:\s*2px solid var\(--accent\)/.test(ring) && /outline-offset:\s*2px/.test(ring),
    'D2 ★ .node:focus-visible 并进全局段：outline 2px --accent / offset 2px（零新造样式）');
  const iStart = S.indexOf('/* v3.95.0（需求池 #7');
  const iEndC = S.indexOf('*/', iStart);
  ok(iStart >= 0 && iEndC > iStart, 'D3 v3.95.0 注释段定位');
  const seg = iStart >= 0 ? S.slice(iStart, iEndC + 2) : '';
  ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(seg), 'D4 ★ v3.95.0 段内零十六进制字面色值');
  ok(/var\(--accent\)/.test(ring), 'D5 焦点环只消费既有 --accent token');
}

// ---------- E. 版本双源 ----------
section('E. 版本双源 3.99.2');
ok(/"version":\s*"3\.99\.2"/.test(PKG), 'E1 package.json 3.99.2');
ok(/"version":\s*"3\.99\.2"/.test(CONF), 'E2 tauri.conf.json 3.99.2（双真源一致）');

// ---------- F. 变异牙（5 颗，变异 → 对应断言必须 FAIL） ----------
section('F. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
const B = (segSrc) => {
  // 轻量重跑关键行为（每项独立 world，互不污染），返回各项是否仍成立
  const out = {};
  try {
    const { rows, root } = mkWorld();
    const { api } = buildApi(segSrc, new Set(['r:dirA']), root);
    api.nav(mkEv('ArrowUp', rows[1]), root);
    out.up = rows[0].focused === 1 && rows[1].tabIndex === '-1' && rows[0].tabIndex === '0';
  } catch (e) { out.up = false; }
  try {
    const { rows, root } = mkWorld();
    const ex = new Set(['r:dirA']);
    const { api, renderCalls } = buildApi(segSrc, ex, root);
    api.nav(mkEv('ArrowRight', rows[2]), root);
    out.expand = ex.has('r:dirB') && renderCalls.n === 1 && rows[2].focused === 1;
  } catch (e) { out.expand = false; }
  try {
    const { rows, root } = mkWorld();
    const { api } = buildApi(segSrc, new Set(['r:dirA']), root);
    api.nav(mkEv('ArrowLeft', rows[1]), root);
    out.parent = rows[0].focused === 1;
  } catch (e) { out.parent = false; }
  try {
    const { rows, root } = mkWorld();
    const { api } = buildApi(segSrc, new Set(['r:dirA']), root);
    api.nav(mkEv('Enter', rows[1]), root);
    out.enter = rows[1].clicks === 1;
  } catch (e) { out.enter = false; }
  return out;
};
{
  const b = B(GOOD);
  ok(b.up && b.expand && b.parent && b.enter, 'F0 基线四行为全真（牙有意义的前提）');
}
// T1 ↑↓ 步进改 0
{
  const m = GOOD.replace("i + (e.key === 'ArrowDown' ? 1 : -1)", 'i + 0');
  ok(!B(m).up, 'T1 ★ ↑↓ 步进改 0 → B2/B3 判红（移动失效）');
}
// T2 → 展开分支拆除
{
  const m = GOOD.replace("      expanded.add(rel); renderTree(); refocusTreeRel(rel); // 重绘后整树 tabindex 复位 + 焦点回落本行", '      ;');
  ok(!B(m).expand, 'T2 ★ → 展开分支拆除 → B6 判红');
}
// T3 ← 回父级断源
{
  const m = GOOD.replace('      const p = row.dataset.parent;', '      const p = null;');
  ok(!B(m).parent, 'T3 ★ dataset.parent 断源 → B9 判红（回父级失效）');
}
// T4 Enter 激活拆除
{
  const m = GOOD.replace('    row.click(); // 复用既有 click：file=openFile / dir=展开收起，不另写一份打开逻辑', '    ;');
  ok(!B(m).enter, 'T4 ★ Enter 激活拆除 → B4 判红');
}
// T5 roving 复位拆除
{
  const m = GOOD.replace("  nodes.forEach((n) => n.setAttribute('tabindex', n === target ? '0' : '-1'));", '  ;');
  const b = B(m);
  ok(!b.up, 'T5 ★ roving tabindex 拆除 → B3 判红（Tab 落点失效）');
}

console.log('\n' + '='.repeat(60));
console.log(`断言：${pass} 通过 / ${fail} 失败`);
console.log(fail ? '结果：FAIL' : '结果：ALL GREEN');
process.exit(fail ? 1 : 0);
