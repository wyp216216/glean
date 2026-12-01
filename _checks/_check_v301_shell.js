/* ============================================================================
 * _check_v301_shell.js —— v3.0 外壳批次「REQ-S06 三栏卡片化 + REQ-S08 3D 感增强」门禁
 *
 * 为什么要它：这一批改动 90% 是 CSS，而 CSS 的三类失败「功能不坏、界面还开得起来」，
 * 靠肉眼走查极难发现（本仓已有教训：v1.2 两次踩到 transition 被整条覆盖）：
 *   ① #shell-row 原块被逐字正则钉住（_check_v216_topbar 7f6）→ padding/gap 必须另起规则；
 *   ② .rail-tab 的 transition 若新写一条，会整条覆盖原有的三色过渡 → 悬停「变硬」；
 *   ③ 外壳卡片若少 overflow:hidden，圆角会被滚动条/方角子内容顶出；少受光少的不是 1px，
 *      而是「卡片浮起」的唯一载体之一（18 套主题 --bg/--panel 的 ΔE 全 <6）。
 *
 * 覆盖：
 *   §A 令牌：:root 有 --shell-gap: 8px / --shell-radius: 12px
 *   §B 布局：#shell-row 第二条规则带 padding/gap；原块四属性顺序未变（7f6 同口径）
 *   §C 卡片：四块选择器同一条规则，背景 --bg / 加强描边 / 12px 圆角 / 顶边受光 / overflow hidden
 *   §D 左卡合体：rail 右边框退役 + 只外圆；sidebar 左缝 1px + 只外圆
 *   §E 状态：body.sidebar-rail 下 rail 独立成卡；body[data-zen] 下 #shell-row padding/gap 归零
 *   §F S08：button:active 内阴影（同规则体，不新写选择器）/ rail-tab 过渡属性列表五项齐全
 *            + hover 介质守卫 / 场景胶囊受光 / 全仓无「直接过渡 box-shadow」
 *   §G 断点：renderer.js COLS_MIN_WIDTH = 792（卡片化吃掉 32px 中栏宽，须同步下调）
 *   §H 可回退：.ai-dock-divider 的 left 不再为负值（#ai-pane overflow:hidden 会裁掉骑缝 4px）
 *
 * 纪律（沿用 _check_v216_* 系列）：纯 Node 可跑、不启 GUI、不联网；
 *   每条关键断言配 hasTeeth 有牙自证（变异体必须翻红）；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
// 换行归一（_check_eol E2 口径）：本门禁切 renderer.js，文件若变 CRLF 会使 '...\n...' 字面锚失效。
const readSrc = (p) => {
  try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; }
};
const CSS = readSrc('styles.css');
const JS = readSrc('renderer.js');
const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');

let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function skipIt(label, why) { skip++; console.log('  - ' + label + '（SKIP：' + why + '）'); }
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

// 取某选择器所有规则体的拼接（同选择器可有多条规则，CSS 合法）
function bodies(css, selRe) {
  const out = [];
  const re = new RegExp(String(selRe).replace(/^\/|\/[a-z]*$/g, ''), 'g');
  let m;
  while ((m = re.exec(css))) {
    const iOpen = css.indexOf('{', m.index);
    const iClose = css.indexOf('}', iOpen);
    if (iOpen < 0 || iClose < 0) break;
    out.push(css.slice(iOpen + 1, iClose));
  }
  return out.join('\n');
}
// 取一段「选择器列表 + 规则体」的原文
function ruleAt(css, startIdx) {
  const iOpen = css.indexOf('{', startIdx);
  const iClose = css.indexOf('}', iOpen);
  return css.slice(startIdx, iClose + 1);
}
// 单个 @media 块的内容（按选择器条件字面找）
function mediaBlock(css, cond) {
  const i = css.indexOf('@media ' + cond);
  if (i < 0) return '';
  let depth = 0, j = css.indexOf('{', i);
  const start = j;
  for (let k = j; k < css.length; k++) {
    if (css[k] === '{') depth++;
    else if (css[k] === '}') { depth--; if (depth === 0) return css.slice(start + 1, k); }
  }
  return '';
}

const CARD_SEL = ['#shell-row > .activity-rail', '#shell-row > #sidebar', '#shell-row > #reader-wrap', '#shell-row > #ai-pane'];
const cardRule = ((css) => {
  // 找到「四块并列」的那条规则（不是只含 .activity-rail 的合体覆盖）
  const i = css.indexOf(CARD_SEL[0] + ',\n' + CARD_SEL[1] + ',\n' + CARD_SEL[2] + ',\n' + CARD_SEL[3] + ' {');
  return i < 0 ? '' : ruleAt(css, i);
})(stripC(CSS));

// ============================================================================
section('A. 令牌：--shell-gap / --shell-radius（spec C-4）');
const rootShell = /:root \{[^}]*--shell-gap: 8px[^}]*\}/.test(CSS) && /:root \{[^}]*--shell-radius: 12px[^}]*\}/.test(CSS);
ok(rootShell, 'A1 ★ :root 有 --shell-gap: 8px 与 --shell-radius: 12px', '');
hasTeeth('A1 令牌值', (src) => /:root \{[^}]*--shell-gap: 8px/.test(src) && /:root \{[^}]*--shell-radius: 12px/.test(src),
  CSS, CSS.replace('--shell-gap: 8px;', '--shell-gap: 10px;'));

// ============================================================================
section('B. #shell-row：原块一字未改（7f6 同口径）+ 新增规则承担 padding/gap');
ok(/#shell-row \{\s*flex: 1;\s*display: flex;\s*min-width: 0;\s*min-height: 0;\s*\}/.test(CSS),
  'B1 ★ 原 #shell-row 块仍是四属性原样（7f6 逐字正则命中）');
const shellBodies = bodies(stripC(CSS), /#shell-row \{[^}]*\}/);
ok(/padding: var\(--shell-gap\);/.test(shellBodies) && /gap: var\(--shell-gap\);/.test(shellBodies),
  'B2 ★ 另起一条 #shell-row 规则，padding 与 gap 均 = var(--shell-gap)', '');
ok(!/#shell-row \{\s*flex: 1;[\s\S]{0,120}?padding:/.test(CSS.slice(0, CSS.indexOf('#shell-row {\n  padding:'))),
  'B3 ★ 原块内**没有**混入 padding（否则 7f6 翻红）', '');
hasTeeth('B2 padding/gap 落到另一条规则', (src) => {
  const b = bodies(stripC(src), /#shell-row \{[^}]*\}/);
  return /padding: var\(--shell-gap\);/.test(b) && /gap: var\(--shell-gap\);/.test(b);
}, CSS, CSS.replace('#shell-row {\n  padding: var(--shell-gap);\n  gap: var(--shell-gap);\n}', '#shell-row {\n  gap: var(--shell-gap);\n}'));
hasTeeth('B3 原块未被塞 padding', (src) => {
  const head = src.slice(0, src.indexOf('#shell-row {\n  padding:'));
  return head.length > 0 && !/#shell-row \{\s*flex: 1;[\s\S]{0,120}?padding:/.test(head);
}, CSS, CSS.replace('#shell-row {\n  flex: 1;', '#shell-row {\n  flex: 1;\n  padding: 8px;'));

// ============================================================================
section('C. 四块外壳卡片（REQ-S06 ① + REQ-S08-④ 合一，不重复写受光）');
ok(cardRule.length > 0, 'C1 找到四块并列的卡片规则', '');
ok(/background: var\(--bg\);/.test(cardRule), 'C2 卡片底 = var(--bg)（对 body 的 --panel 形成一阶色差）');
ok(/border: 1px solid color-mix\(in srgb, var\(--line\) 62%, var\(--text-dim\)\);/.test(cardRule),
  'C3 ★ 描边升档 = color-mix(--line 62%, --text-dim)（ΔE 不足时的主承载者）');
ok(/border-radius: var\(--shell-radius\);/.test(cardRule), 'C4 ★ 圆角 = var(--shell-radius)');
ok(/overflow: hidden;/.test(cardRule), 'C5 ★ overflow: hidden（圆角生效的必要条件）');
ok(/box-shadow: inset 0 1px 0 var\(--highlight\);/.test(cardRule),
  'C6 ★ 顶边受光 = inset 0 1px 0 var(--highlight)（与 6 处先例同一写法）');
ok(!/(?:0 1px 1px|0 1px 0 1px|\bblur)/.test(cardRule), 'C7 ★ 受光无变体（不许 0 1px 1px / 带 blur）');
ok((stripC(CSS).match(/inset 0 1px 0 var\(--highlight\)/g) || []).length >= 1, 'C8 受光写法已成词组');
// 受光只写一次：四块规则体内只出现一次，且不存在第二条同选择器的 box-shadow 补丁
ok((cardRule.match(/box-shadow:/g) || []).length === 1, 'C9 ★ 卡片规则体内 box-shadow **只出现一次**（防规格两处各写一遍）');
// body 底色改 --panel；卡片底 --bg
ok(/\nbody \{[\s\S]{0,260}?background: var\(--panel\);/.test(CSS), 'C10 ★ body 底色 = var(--panel)（缝隙露出）');
hasTeeth('C6 顶边受光', (src) => /box-shadow: inset 0 1px 0 var\(--highlight\);/.test(cardRuleOf(src)),
  CSS, CSS.replace('box-shadow: inset 0 1px 0 var(--highlight);\n  overflow: hidden;', 'box-shadow: 0 1px 1px var(--highlight);\n  overflow: hidden;'));
hasTeeth('C5 overflow hidden', (src) => /overflow: hidden;/.test(cardRuleOf(src)),
  CSS, CSS.replace('border-radius: var(--shell-radius);\n  box-shadow: inset 0 1px 0 var(--highlight);\n  overflow: hidden;',
    'border-radius: var(--shell-radius);\n  box-shadow: inset 0 1px 0 var(--highlight);'));
hasTeeth('C10 body 底 --panel', (src) => /\nbody \{[\s\S]{0,260}?background: var\(--panel\);/.test(src),
  CSS, CSS.replace('\nbody {\n  display: flex;', '\nbody {\n  background: var(--bg);\n  display: flex;').replace('  background: var(--panel); /* v3.0', '  /* v3.0'));
function cardRuleOf(src) {
  const s = stripC(src);
  const i = s.indexOf(CARD_SEL[0] + ',\n' + CARD_SEL[1] + ',\n' + CARD_SEL[2] + ',\n' + CARD_SEL[3] + ' {');
  return i < 0 ? '' : ruleAt(s, i);
}

// ============================================================================
section('D. 左卡片合体（rail + sidebar 一块，零 DOM 改动）');
const railOverride = /\n#shell-row > \.activity-rail \{[^}]*\}/.test(stripC(CSS)) ? (stripC(CSS).match(/#shell-row > \.activity-rail \{[^}]*\}/) || [''])[0] : '';
const sideOverride = /\n#shell-row > #sidebar \{[^}]*\}/.test(stripC(CSS)) ? (stripC(CSS).match(/#shell-row > #sidebar \{[^}]*\}/) || [''])[0] : '';
ok(/border-right: none;/.test(railOverride) && /border-radius: var\(--shell-radius\) 0 0 var\(--shell-radius\);/.test(railOverride),
  'D1 ★ rail：右边框退役 + 左侧外圆');
ok(/border-right: none;/.test(sideOverride) && /border-left: 1px solid color-mix\(in srgb, var\(--line\) 62%, var\(--text-dim\)\);/.test(sideOverride)
  && /border-radius: 0 var\(--shell-radius\) var\(--shell-radius\) 0;/.test(sideOverride),
  'D2 ★ sidebar：右边框退役 + 左缝 1px（两块之间只有一条线）+ 右侧外圆');
ok(!/border-left: 1px solid var\(--line\)/.test(sideOverride), 'D3 左缝用与卡片同一档的加强色（不是裸 --line）');
hasTeeth('D2 sidebar 左缝', (src) => /border-left: 1px solid color-mix\(in srgb, var\(--line\) 62%, var\(--text-dim\)\);/.test(
  (stripC(src).match(/#shell-row > #sidebar \{[^}]*\}/) || [''])[0]),
  CSS, CSS.replace('#shell-row > #sidebar {\n  border-right: none;\n  border-left: 1px solid color-mix(in srgb, var(--line) 62%, var(--text-dim));',
    '#shell-row > #sidebar {\n  border-right: none;\n  border-left: 1px solid var(--line);'));

// ============================================================================
section('E. 状态全集（态① rail / zen）');
ok(/body\.sidebar-rail #shell-row > \.activity-rail \{[^}]*border-radius: var\(--shell-radius\);[^}]*\}/.test(stripC(CSS)),
  'E1 ★ 态① body.sidebar-rail：rail 独立成卡，右侧圆角收回');
const zenRule = (stripC(CSS).match(/body\[data-zen\] #shell-row \{[^}]*\}/) || [''])[0];
ok(/padding: 0;/.test(zenRule) && /gap: 0;/.test(zenRule),
  'E2 ★ zen：body[data-zen] #shell-row 的 padding/gap 归零（选择器写法与既有清单 body[data-zen] 同族）');
ok(/body\[data-zen\] #sidebar,\nbody\[data-zen\] #topbar,/.test(stripC(CSS)),
  'E3 zen 既有隐藏清单选择器写法未被改动（[data-zen] 无 =on）');
hasTeeth('E2 zen 归零', (src) => {
  const z = (stripC(src).match(/body\[data-zen\] #shell-row \{[^}]*\}/) || [''])[0];
  return /padding: 0;/.test(z) && /gap: 0;/.test(z);
}, CSS, CSS.replace('body[data-zen] #shell-row {\n  padding: 0;\n  gap: 0;\n}', 'body[data-zen] #shell-row {\n  gap: 0;\n}'));

// ============================================================================
section('F. REQ-S08 四条');
const actBtn = (stripC(CSS).match(/button:active:not\(:disabled\) \{[^}]*\}/) || [''])[0];
ok(/transform: scale\(0\.97\);/.test(actBtn) && /box-shadow: inset 0 1px 2px var\(--shadow\);/.test(actBtn),
  'F1 ★ button:active 同规则体内保留 scale(0.97) 并追加内阴影（不新写选择器）');
ok((stripC(CSS).match(/button:active:not\(:disabled\)/g) || []).length === 1, 'F2 该选择器全仓只有 1 处（无重复覆盖）');
const railTabBody = (stripC(CSS).match(/\.rail-tab \{[^}]*transition:[^}]*\}/) || [''])[0];
const transProps = ((railTabBody.match(/transition:([\s\S]*?);/) || ['', ''])[1] || '');
ok(['background-color', 'color', 'border-color', 'transform'].every((p) => new RegExp('(?:^|[,\\s])' + p + '\\s').test(transProps)),
  'F3 ★ .rail-tab 的 transition 词表同时含 background-color / color / border-color / transform（扩列表，未被整条覆盖）');
ok(!/transition\s*:[^;}]*box-shadow/.test(stripC(CSS)),
  'F4 ★ 全仓无「直接过渡 box-shadow」（沿用 E5 / C-12 红线；本批只过渡 transform）');
const railHoverGuard = mediaBlock(stripC(CSS), '(hover: hover) and (pointer: fine)');
ok(/\.rail-tab:hover \{[^}]*translateY\(-1px\)/.test(railHoverGuard),
  'F5 ★ .rail-tab 悬停浮起挂在 @media (hover: hover) and (pointer: fine) 内（触控本不粘住）');
ok(!/\.rail-tab:hover \{[^}]*translateY/.test(stripC(CSS).replace(mediaBlock(stripC(CSS), '(hover: hover) and (pointer: fine)'), '')),
  'F6 未受守卫的 .rail-tab:hover 里没有 translateY');
ok(/\.rail-tab\.on \{[^}]*box-shadow: inset 0 1px 0 var\(--highlight\)/.test(stripC(CSS)),
  'F7 ★ .rail-tab.on 顶边受光');
ok(/#scene-pill \.scene-pill-btn \{[^}]*box-shadow: inset 0 1px 0 var\(--highlight\);[^}]*\}/.test(stripC(CSS)),
  'F8 ★ 场景胶囊常态顶边受光');
// ---- F9/F10（外壳批次补漏）：.scene-pill-btn 与 .scene-pill-restore 是同族按钮 ----
// 恢复钮本就有 focus 环 + 按压反馈，切场景钮两样都缺 → 键盘 Tab 到胶囊上看不出焦点。
// 判据反向：先证明「恢复钮两条都在」（口径基准成立），再要求切场景钮同款。
const CSS_CODE = stripC(CSS);
const ruleOf = (src, sel) => (src.match(new RegExp(sel.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + ' \\{[^}]*\\}')) || [''])[0];
const restoreFocus = ruleOf(CSS_CODE, '.scene-pill-restore:focus-visible');
ok(/outline: 2px solid var\(--accent\)/.test(restoreFocus) && /outline-offset: 1px/.test(restoreFocus),
  'F9-基准 ★ .scene-pill-restore:focus-visible 有 2px accent 环 + offset 1px（同族口径基准）');
const btnFocus = ruleOf(CSS_CODE, '.scene-pill-btn:focus-visible');
ok(/outline: 2px solid var\(--accent\)/.test(btnFocus) && /outline-offset: 1px/.test(btnFocus),
  'F9 ★ .scene-pill-btn:focus-visible 补上同款 2px accent 环 + offset 1px（键盘可见焦点）');
const btnActive = ruleOf(CSS_CODE, '.scene-pill-btn:active');
ok(/transform: scale\(0\.97\)/.test(btnActive),
  'F10 ★ .scene-pill-btn:active 补上 scale(0.97) 按压反馈（与恢复钮同款）');
hasTeeth('F9 胶囊 focus 环', (src) => /outline: 2px solid var\(--accent\)/.test(ruleOf(stripC(src), '.scene-pill-btn:focus-visible')),
  CSS, CSS.replace('.scene-pill-btn:focus-visible { border-color: var(--accent); color: var(--accent); outline: 2px solid var(--accent); outline-offset: 1px; }',
    '.scene-pill-btn:focus-visible { border-color: var(--accent); color: var(--accent); }'));
hasTeeth('F10 胶囊按压反馈', (src) => /transform: scale\(0\.97\)/.test(ruleOf(stripC(src), '.scene-pill-btn:active')),
  CSS, CSS.replace('.scene-pill-btn:active { transform: scale(0.97); }', '.scene-pill-btn:active { opacity: 0.9; }'));
hasTeeth('F1 按压内阴影', (src) => /box-shadow: inset 0 1px 2px var\(--shadow\);/.test(
  (stripC(src).match(/button:active:not\(:disabled\) \{[^}]*\}/) || [''])[0]),
  CSS, CSS.replace('button:active:not(:disabled) { transform: scale(0.97); box-shadow: inset 0 1px 2px var(--shadow); }',
    'button:active:not(:disabled) { transform: scale(0.97); }'));
hasTeeth('F3 transition 扩属性列表（被整条覆盖即红）', (src) => {
  const b = (stripC(src).match(/\.rail-tab \{[^}]*transition:[^}]*\}/) || [''])[0];
  const p = ((b.match(/transition:([\s\S]*?);/) || ['', ''])[1] || '');
  return ['background-color', 'color', 'border-color', 'transform'].every((x) => new RegExp('(?:^|[,\\s])' + x + '\\s').test(p));
}, CSS, (() => {
  // 变异体 = 典型事故形态：新写一条只含 transform 的 transition
  return CSS.replace(/transition: background-color var\(--motion-fast\) var\(--ease-out\),\n              color var\(--motion-fast\) var\(--ease-out\),\n              border-color var\(--motion-fast\) var\(--ease-out\),\n[\s\S]*?transform var\(--motion-fast\) var\(--ease-out\);/,
    'transition: transform var(--motion-fast) var(--ease-out);');
})());
hasTeeth('F5 hover 介质守卫', (src) => /\.rail-tab:hover \{[^}]*translateY\(-1px\)/.test(mediaBlock(stripC(src), '(hover: hover) and (pointer: fine)')),
  CSS, CSS.replace('@media (hover: hover) and (pointer: fine) {\n  .rail-tab:hover { transform: translateY(-1px); }\n}',
    '.rail-tab:hover { transform: translateY(-1px); }'));

// ============================================================================
section('G. 双栏断点：COLS_MIN_WIDTH 824 → 792');
ok(/const COLS_MIN_WIDTH = 792;/.test(JS), 'G1 ★ renderer.js COLS_MIN_WIDTH = 792', '');
ok(!/const COLS_MIN_WIDTH = 824;/.test(JS), 'G2 旧值 824 已消失（无双真源）');
hasTeeth('G1 断点值', (src) => /const COLS_MIN_WIDTH = 792;/.test(src),
  JS, JS.replace('const COLS_MIN_WIDTH = 792;', 'const COLS_MIN_WIDTH = 824;'));

// ============================================================================
section('H. 拖宽热区：.ai-dock-divider 不再骑缝（左右不再出界）');
const divider = (stripC(CSS).match(/\.ai-dock-divider \{[^}]*\}/) || [''])[0];
ok(/left: 1px;/.test(divider) && !/left: -4px;/.test(divider),
  'H1 ★ .ai-dock-divider left: -4px → 1px（8px 命中区全内缩，不被 #ai-pane 的 overflow:hidden 裁掉）');
ok(/width: 8px;/.test(divider), 'H2 命中区宽度仍是 8px（未损失）');
hasTeeth('H1 热区内缩', (src) => /left: 1px;/.test((stripC(src).match(/\.ai-dock-divider \{[^}]*\}/) || [''])[0]),
  CSS, CSS.replace(/\.ai-dock-divider \{\n  display: none;\n  position: absolute;\n  top: 0; bottom: 0; left: 1px;/,
    '.ai-dock-divider {\n  display: none;\n  position: absolute;\n  top: 0; bottom: 0; left: -4px;'));

// ============================================================================
console.log('\n============================================');
console.log('  v3.0 外壳批次（REQ-S06 卡片化 + REQ-S08 3D 感）：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
