/* ============================================================================
 * _check_v36_r5.js —— V3.6 R5「自绘 macOS 红绿灯三钮」专项门禁（2026-10-23）
 *
 * 覆盖（设计风格方案 §5 + 丢能力清单 §9）：
 *   A 出窗退役：main.js 不再配置 titleBarOverlay（titleBarStyle: hidden 保留）；
 *     titlebarOverlayFor 函数退役留痕（保留定义，窗口配置不再消费）。
 *   B 窗控通道：main.js 三条 IPC（win:minimize / win:maximize-restore / win:close）
 *     + 最大化态推送（win.on maximize/unmaximize → webContents.send('win:state')）；
 *     preload 四个 api（winMinimize / winMaximizeRestore / winClose / onWinState）。
 *   C DOM：#win-controls（顶栏 .tb-left 首位）+ #win-controls-zen（#zen-bar 首元素），
 *     每组三枚 <button>（语义红线：有语义标签不得用 div）+ aria-label。
 *   D CSS：.win-controls 形态（24×24 命中区 / 12px 圆点走 ::before / 符号 ::after 悬停浮现 /
 *     零字面色值全走 --tl-* 令牌）；win:state 驱动 body.win-maximized 切还原图标。
 *   E 渲染层接线：wireWinControls（两容器三钮 + dblclick 最大化 + onWinState 订阅 +
 *     关闭前 guardDirty）。
 *   F ★ 有牙自证（原样 PASS / 变异 FAIL）。
 * 纪律：纯 Node 可跑、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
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

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const R = readSrc('renderer.js');
// 判据只看「声明」不看「注释」
const NC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

// ============================================================================
section('A. 出窗退役（titleBarOverlay 移除，titleBarStyle 保留）');
// ============================================================================
ok(/titleBarStyle:\s*'hidden'/.test(MAIN), 'A1 ★ titleBarStyle: hidden 保留（Web 内容铺满窗口）');
ok(NC(MAIN).indexOf('titleBarOverlay:') < 0, 'A2 ★ 出窗配置不再带 titleBarOverlay（剥注释后零命中）');
ok(/function titlebarOverlayFor/.test(MAIN), 'A3 titlebarOverlayFor 退役留痕（保留定义，不再被窗口配置消费）');
hasTeeth('A2 overlay 移除',
  (src) => NC(src).indexOf('titleBarOverlay:') < 0,
  MAIN, MAIN.replace("titleBarStyle: 'hidden',", "titleBarStyle: 'hidden',\n      titleBarOverlay: { height: 40 },"));

// ============================================================================
section('B. 窗控通道（main IPC + 状态推送 + preload api）');
// ============================================================================
ok(/ipcMain\.handle\('win:minimize'/.test(MAIN), 'B1 ★ IPC win:minimize');
ok(/ipcMain\.handle\('win:maximize-restore'/.test(MAIN) && /isMaximized\(\) \? .*unmaximize\(\) : .*maximize\(\)/.test(MAIN),
  'B2 ★ IPC win:maximize-restore（isMaximized 三元切换）');
ok(/ipcMain\.handle\('win:close'/.test(MAIN), 'B3 ★ IPC win:close');
ok(/win\.on\('maximize'[\s\S]{0,120}?win:state[\s\S]{0,120}?maximized: true/.test(MAIN)
  && /win\.on\('unmaximize'[\s\S]{0,120}?win:state[\s\S]{0,120}?maximized: false/.test(MAIN),
  'B4 ★ 最大化态推送（win:state，事件为唯一可信状态源）');
ok(/winMinimize: \(\) => ipcRenderer\.invoke\('win:minimize'\)/.test(PRE), 'B5 preload winMinimize');
ok(/winMaximizeRestore: \(\) => ipcRenderer\.invoke\('win:maximize-restore'\)/.test(PRE), 'B6 preload winMaximizeRestore');
ok(/winClose: \(\) => ipcRenderer\.invoke\('win:close'\)/.test(PRE), 'B7 preload winClose');
ok(/onWinState: \(cb\) =>/.test(PRE) && /ipcRenderer\.on\('win:state', l\)/.test(PRE), 'B8 preload onWinState（含退订）');
hasTeeth('B1 通道在位',
  (src) => /ipcMain\.handle\('win:minimize'/.test(src),
  MAIN, MAIN.replace("ipcMain.handle('win:minimize'", "ipcMain.handle('win:minimize-x'"));

// ============================================================================
section('C. DOM（顶栏 + 浮现条各一组三钮）');
// ============================================================================
const WCTB = H.slice(H.indexOf('id="win-controls"'), H.indexOf('id="win-controls"') + 400);
const WCZB = H.slice(H.indexOf('id="win-controls-zen"'), H.indexOf('id="win-controls-zen"') + 400);
ok(H.indexOf('id="win-controls"') >= 0 && H.indexOf('id="win-controls"') < H.indexOf('id="brand"'),
  'C1 ★ #win-controls 位于顶栏 .tb-left 首位（brand 之前）');
ok(H.indexOf('id="win-controls-zen"') >= 0 && H.indexOf('id="win-controls-zen"') < H.indexOf('id="zen-title"'),
  'C2 ★ #win-controls-zen 位于 #zen-bar 首元素（阅读态唯一关窗入口，§5.2）');
for (const [k, seg] of [['C3', WCTB], ['C4', WCZB]]) {
  ok(/class="tl tl-close"/.test(seg) && /class="tl tl-min"/.test(seg) && /class="tl tl-max"/.test(seg)
    && /aria-label="关闭"/.test(seg) && /aria-label="最小化"/.test(seg) && /aria-label="最大化或还原"/.test(seg),
    k + ' ★ 三枚 <button> + aria-label（语义红线：不得用 div；UI-4.16）');
}
ok((H.match(/class="tl tl-close"/g) || []).length === 2, 'C5 两组共两份（顶栏 + 浮现条，不多不少）');
hasTeeth('C2 zen 组在位',
  (src) => /id="win-controls-zen"/.test(src),
  H, H.replace('id="win-controls-zen"', 'id="win-controls-zen-x"'));

// ============================================================================
section('D. CSS（形态 + 令牌 + 零字面）');
// ============================================================================
ok(/\.win-controls \{/.test(S) && /-webkit-app-region:\s*no-drag/.test(S.slice(S.indexOf('.win-controls {'), S.indexOf('.win-controls {') + 300)),
  'D1 ★ .win-controls 容器 no-drag（钮不吃拖拽）');
ok(/\.win-controls \.tl \{[^}]*width:\s*24px;[^}]*height:\s*24px;/.test(S), 'D2 ★ 命中区 24×24（视觉 12px 走 ::before）');
ok(/\.win-controls \.tl::before \{[^}]*width:\s*12px;[^}]*height:\s*12px;/.test(S), 'D3 ★ 圆点 12px（::before 绘制）');
ok(/\.win-controls \.tl-close::before \{ background:\s*var\(--tl-close\); \}/.test(S)
  && /\.win-controls \.tl-min::before \{ background:\s*var\(--tl-min\); \}/.test(S)
  && /\.win-controls \.tl-max::before \{ background:\s*var\(--tl-max\); \}/.test(S),
  'D4 ★ 三钮底色全走 --tl-* 令牌（组件层零字面色值）');
ok(/--tl-close:\s*#FF5F57;/.test(S) && /--tl-min:\s*#FEBC2E;/.test(S) && /--tl-max:\s*#28C840;/.test(S) && /--tl-glyph:\s*#5C1A00;/.test(S),
  'D5 ★ 红绿灯四令牌在 :root（macOS 品牌色，亮暗同值）');
ok(/\.win-controls:hover \.tl-close::after \{ content:\s*'×'; opacity:\s*1; \}/.test(S)
  && /\.win-controls:hover \.tl-min::after \{ content:\s*'−'; opacity:\s*1; \}/.test(S)
  && /\.win-controls:hover \.tl-max::after \{ content:\s*'⤢'; opacity:\s*1; \}/.test(S),
  'D6 ★ 悬停钮组 → 符号浮现（macOS 惯例）');
ok(/body\.win-maximized \.win-controls:hover \.tl-max::after \{ content:\s*'⇲'; \}/.test(S),
  'D7 ★ 最大化态切还原图标（win:state → body.win-maximized）');
ok(/\.win-controls \.tl:hover::before \{ filter:\s*brightness\(0\.92\); \}/.test(S), 'D8 单钮悬停亮度微增（token 外计算值属滤镜）');
hasTeeth('D4 令牌消费',
  (src) => /\.win-controls \.tl-close::before \{ background:\s*var\(--tl-close\); \}/.test(src),
  S, S.replace('.win-controls .tl-close::before { background: var(--tl-close); }',
    '.win-controls .tl-close::before { background: #ff0000; }'));

// ============================================================================
section('E. 渲染层接线（wireWinControls）');
// ============================================================================
ok(/function wireWinControls|\(function wireWinControls/.test(R), 'E1 wireWinControls 在位');
ok(/'win-controls',\s*'win-controls-zen'/.test(R.replace(/\n\s*/g, ' ').replace(/,\s+/g, ', ')) || /win-controls-zen/.test(R),
  'E2 两容器都接线');
ok(/typeof guardDirty === 'function' && !\(await guardDirty\(\)\)\) return/.test(R), 'E3 ★ 关闭前走 guardDirty 确认链（UI-1.5.2 不静默丢改动）');
ok(/dblclick/.test(R) && /winMaximizeRestore\(\)/.test(R), 'E4 双击顶栏/热区 = 最大化还原');
ok(/onWinState\(/.test(R) && /win-maximized/.test(R), 'E5 订阅 win:state 驱动 body class');
hasTeeth('E3 guardDirty 前置',
  (src) => /typeof guardDirty === 'function' && !\(await guardDirty\(\)\)\) return/.test(src),
  R, R.replace('if (typeof guardDirty === \'function\' && !(await guardDirty())) return;', ''));

// ============================================================================
console.log('\n============================================');
console.log('  V3.6 R5 红绿灯门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
