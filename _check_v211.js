/* ============================================================================
 * v2.11 专项核验 —— R-B4a：AI 悬浮窗可拖动 / 可缩放 / 尺寸持久化（+ R-B5 作用域刷新）
 *
 * 权威规格：docs/v2.11 需求台账与澄清.md §五「R-B4a（提前实施）规格与验收」
 *   默认 800×600 · 范围 360–1400 × 420–1200 · 四周留 24px 不超视口
 *   拖 .ai-head 移位置 / 右下角手把改尺寸 · 窗口 resize 或拖出屏夹回可视区
 *   松手 persist({ aiPaneRect }) 重启保留 · R-B5 切文档/视图/模式同步刷新作用域
 *
 * 手法（沿用项目既有探针纪律）：
 *   · A/B/D/E 段＝静态锚（否定断言先过 stripC/stripJs 剥注释，防注释毒化假失败）
 *   · C 段＝**行为级真执行**：从 renderer.js 抽出几何块与 aiScope/renderAiScope 源码，
 *     用 new Function 注入忠实桩跑真函数（不是复刻实现），再做「夹回/跟手/持久化/文本更新」
 *   · 「有牙自证」内联 3 条：把实现就地改坏，确认定向断言翻假（防恒真假绿）
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const stripJs = (s) => stripC(s).replace(/\/\/[^\n]*/g, '');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? '' : src.slice(i, j);
}
// 按大括号配平抽函数体（用于 aiScope / renderAiScope；两函数体内无字符串括号）
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let d = 0, started = false;
  for (let j = i; j < src.length; j++) {
    const ch = src[j];
    if (ch === '{') { d++; started = true; }
    else if (ch === '}') { d--; if (started && d === 0) return src.slice(i, j + 1); }
  }
  return '';
}
// DOM/环境忠实桩（本段只用到极小子集）
function mkClassList() {
  const s = new Set();
  return {
    _s: s,
    add(...c) { c.forEach((x) => s.add(x)); },
    remove(c) { s.delete(c); },
    toggle(c, f) { if (f === undefined) { s.has(c) ? s.delete(c) : s.add(c); } else if (f) s.add(c); else s.delete(c); },
    contains(c) { return s.has(c); },
    toString() { return [...s].join(' '); },
  };
}
function mkEl(id) {
  const e = {
    id, style: {}, classList: mkClassList(), _h: {}, __q: null,
    addEventListener(ev, fn) { (e._h[ev] = e._h[ev] || []).push(fn); },
    querySelector(sel) { return (e.__q && e.__q[sel]) || null; },
    getBoundingClientRect() { return { left: 0, top: 0, width: 0, height: 0, right: 0, bottom: 0 }; },
    closest() { return null; },
  };
  return e;
}

(async () => {
  const R = readSrc('renderer.js');
  const CSS = readSrc('styles.css');
  const HTML = readSrc('index.html');
  const M = readSrc('main.js');
  const PKG = JSON.parse(readSrc('package.json'));
  const Rs = stripJs(R);
  const Ms = stripJs(M);
  const Cs = stripC(CSS);

  // ==========================================================================
  section('A. 常量：默认 800×600 / 边界 360–1400 × 420–1200 / 边距 24');
  ok(/const AI_PANE_DEFAULT_W = 800;/.test(Rs) && /const AI_PANE_DEFAULT_H = 600;/.test(Rs),
    'R-B4a/默认尺寸：常量 800×600 在场（用户给定值）');
  ok(/const AI_PANE_MIN_W = 360;/.test(Rs) && /const AI_PANE_MIN_H = 420;/.test(Rs),
    'R-B4a/边界：下限 360×420（缩到更小被挡）');
  ok(/const AI_PANE_MAX_W = 1400;/.test(Rs) && /const AI_PANE_MAX_H = 1200;/.test(Rs),
    'R-B4a/边界：上限 1400×1200');
  ok(/const AI_PANE_MARGIN = 24;/.test(Rs), 'R-B4a/边距：AI_PANE_MARGIN = 24（不超视口留白）');
  ok(/function clampAiPaneRect\(/.test(Rs) && /function aiPaneDefaultRect\(/.test(Rs)
    && /function applyAiPaneRect\(/.test(Rs) && /function paintAiPaneRect\(/.test(Rs),
    'R-B4a/clamp：clamp / 默认落位 / 应用 / 写入四函数齐备');
  // 与 styles.css 的默认几何同源（改一处必须同步另一处）
  ok(/\.ai-pane \{[\s\S]{0,1400}?width: 800px;[\s\S]{0,80}?height: 600px;/.test(CSS),
    'R-B4a/默认尺寸：styles.css .ai-pane 默认 800×600 与 JS 常量同源');

  // ==========================================================================
  section('B. 拖动 / 缩放：监听、手把元素、状态类、持久化、窗口 resize');
  ok(/<div class="ai-resize-handle"/.test(HTML), 'R-B4a/手把：index.html 有独立缩放把手元素 .ai-resize-handle');
  {
    const paneTag = sliceBetween(HTML, 'id="ai-pane"', '</aside>');
    ok(paneTag.indexOf('ai-resize-handle') >= 0 && paneTag.length > 500,
      'R-B4a/手把：手把长在 #ai-pane 内（不新开浮层，不动侧栏/顶栏/悬浮球）', 'len=' + paneTag.length);
  }
  ok(/headEl\.addEventListener\('pointerdown'/.test(Rs), 'R-B4a/拖动：.ai-head 绑 pointerdown');
  ok(/e\.target\.closest\('button'\)\) return;/.test(Rs), 'R-B4a/拖动：头部按钮（⚙/×）豁免，不误触拖动');
  ok(/handleEl\.addEventListener\('pointerdown'/.test(Rs) && /onAiGestureStart\('resize', e\)/.test(Rs),
    'R-B4a/缩放：手把 pointerdown → resize 手势');
  ok(/window\.addEventListener\('pointermove', onAiGestureMove\)/.test(Rs)
    && /window\.addEventListener\('pointerup', onAiGestureEnd\)/.test(Rs)
    && /window\.addEventListener\('pointercancel', onAiGestureEnd\)/.test(Rs),
    'R-B4a/拖动：pointermove/up/cancel 挂 window（指针移出面板不丢）');
  ok(/setPointerCapture/.test(Rs), 'R-B4a/拖动：setPointerCapture 夺焦（快速拖动不掉手势）');
  ok(/classList\.toggle\('ai-dragging', kind === 'move'\)/.test(Rs)
    && /classList\.toggle\('ai-resizing', kind === 'resize'\)/.test(Rs),
    'R-B4a/拖动：进行中挂 .ai-dragging / .ai-resizing 态类');
  ok(/persist\(\{ aiPaneRect: \{ x: aiPaneRect\.x, y: aiPaneRect\.y, w: aiPaneRect\.w, h: aiPaneRect\.h \} \}\)/.test(Rs),
    'R-B4a/持久化：松手才 persist({ aiPaneRect })（不逐帧写盘）');
  ok(/window\.addEventListener\('resize', onWindowResizeClampAiPane\)/.test(Rs)
    && /function onWindowResizeClampAiPane\(/.test(Rs),
    'R-B4a/clamp：窗口 resize 触发夹回可视区（拖到屏边再缩小也不丢）');
  ok(/applyAiPaneRect\(\);/.test(Rs), 'R-B4a/持久化：启动调 applyAiPaneRect 恢复几何');
  ok(/settings\.aiPaneRect/.test(Rs), 'R-B4a/持久化：读 settings.aiPaneRect');
  ok(/aiPaneRect: null,/.test(Ms), 'R-B4a/持久化：main.js 默认值表加 aiPaneRect（Object.assign 兜底兼容旧配置）');
  ok(/aiPaneRect: null,\s*\n\s*aiPaneDock: null \};/.test(Rs), 'R-B4a/持久化：renderer.js init 前默认值兜底（aiPaneRect + R-B8 aiPaneDock）');

  // ==========================================================================
  section('C. 样式：拖动期禁过渡（带长度下限）· 手把/光标 · 零硬编码 · 不新增字号');
  const dragRule = /\.ai-pane\.ai-dragging\s*,\s*\n\s*\.ai-pane\.ai-resizing\s*\{\s*transition:\s*none;\s*\}/;
  const dragNoTrans = dragRule.test(Cs);
  ok(dragNoTrans, 'R-B4a/过渡：拖动 / 缩放态显式 transition:none（跟手不迟滞）');
  // 开合动画切片必须有实文、且时长短走 Token（防「切片写错→负向恒真」）
  const openSlice = stripC(sliceBetween(CSS, '.ai-pane {', '.ai-pane.open {'));
  ok(openSlice.length > 200, 'R-B4a/过渡：开合切片切到实文（长度下限 >200，防空壳恒真）', 'len=' + openSlice.length);
  ok(openSlice.length > 200 && /transition:\s*transform var\(--motion-normal\) var\(--ease-out\)/.test(openSlice),
    'R-B4a/过渡：开合动画仍在，且时长/缓动全走 Token');
  ok(openSlice.length > 200 && !/\b\d+(\.\d+)?m?s\b/.test(openSlice),
    'R-B4a/过渡：开合切片零字面量时长（禁 200ms 之类魔法值）');
  const rb4aSlice = stripC(sliceBetween(CSS, '.ai-pane.open { transform', '.ai-title {'));
  ok(rb4aSlice.length > 250, 'R-B4a/样式：R-B4a 新增样式段切到实文（长度下限 >250）', 'len=' + rb4aSlice.length);
  ok(/\.ai-resize-handle \{/.test(rb4aSlice) && /cursor:\s*nwse-resize;/.test(rb4aSlice),
    'R-B4a/样式：手把 cursor:nwse-resize');
  ok(/\.ai-head \{[\s\S]{0,400}?cursor:\s*grab;/.test(rb4aSlice) && /\.ai-pane\.ai-dragging \.ai-head \{ cursor: grabbing; \}/.test(CSS),
    'R-B4a/样式：头部 grab / 拖动中 grabbing');
  ok(rb4aSlice.length > 250 && !/#[0-9A-Fa-f]{3,8}\b/.test(rb4aSlice) && !/\brgba?\(|\bhsla?\(/.test(rb4aSlice),
    'R-B4a/样式：新增样式零硬编码色值（全走 var(--line) 等主题变量）');
  ok(rb4aSlice.length > 250 && !/font-size/.test(rb4aSlice), 'R-B4a/样式：新增样式零新字号（不动 10/11/12/13 阶梯）');
  ok(!/#fab|#topbar|#side-tools|\.fab-/.test(rb4aSlice),
    'R-B4a/样式：新样式只碰 .ai-*（不动侧栏 / 顶栏 / 悬浮球）');

  // —— 有牙自证（内联）：把拖动期规则改回带过渡 / 把常量改错 → 定向断言必须翻假 ——
  const GUARD_RE = /if \(aiPaneEl && aiPaneEl\.classList\.contains\('open'\)\) renderAiScope\(\);/;
  {
    const poisoned = CSS.replace('.ai-pane.ai-resizing { transition: none; }', '.ai-pane.ai-resizing { transition: transform 200ms; }');
    ok(!dragRule.test(stripC(poisoned)) && poisoned !== CSS,
      '有牙自证①：拖动期规则塞回过渡 → 定向断言翻假（非恒真）');
    const poisoned2 = R.replace('const AI_PANE_DEFAULT_W = 800;', 'const AI_PANE_DEFAULT_W = 720;');
    ok(poisoned2 !== R && !/const AI_PANE_DEFAULT_W = 800;/.test(stripJs(poisoned2)),
      '有牙自证②：默认宽改错 → 默认尺寸断言翻假');
    const poisoned3 = R.replace(
      "  if (aiPaneEl && aiPaneEl.classList.contains('open')) renderAiScope();\n}\n/**\n * v2.9 P2：进入内容类型视图",
      "}\n/**\n * v2.9 P2：进入内容类型视图");
    ok(poisoned3 !== R
      && !GUARD_RE.test(stripJs(sliceBetween(poisoned3, 'function setView(v) {', 'function enterTypeView(key) {'))),
      '有牙自证③：摘掉 setView 的刷新调用 → R-B5 断言翻假');
  }

  // ==========================================================================
  section('D. 行为级：真跑几何块（clamp / 跟手 / 夹回 / 持久化 / 尺寸不越限）');
  const gStart = R.indexOf('const AI_PANE_DEFAULT_W = 800;');
  const gEndMark = '\n})();';
  const gEnd = gStart >= 0 ? R.indexOf(gEndMark, gStart) : -1;
  const geoBlock = (gStart >= 0 && gEnd > gStart) ? R.slice(gStart, gEnd + gEndMark.length) : '';
  ok(geoBlock.length > 3000, 'R-B4a/行为：几何块切片非空壳（长度下限 >3000）', 'len=' + geoBlock.length);

  const persists = [];
  const settings = {};
  const aiPaneEl = mkEl('ai-pane');
  const headEl = mkEl('ai-head');
  aiPaneEl.__q = { '.ai-head': headEl };
  const handleEl = mkEl('ai-resize-handle');
  // v2.11 R-B8：内缘分隔条桩（initAiPaneGeometry IIFE 会经 querySelector 绑定 pointerdown）
  const dividerEl = mkEl('ai-dock-divider');
  aiPaneEl.__q['.ai-dock-divider'] = dividerEl;
  const elStub = (id) => (id === 'ai-resize-handle' ? handleEl : (id === 'ai-pane' ? aiPaneEl : null));
  // v2.11 R-B8：新 move 逻辑会写 document.body（--ai-dock-w 变量 + 停靠类）→ 桩补 document.body
  const bodyStyle = { setProperty(k, v) { bodyStyle[k] = v; }, getPropertyValue(k) { return bodyStyle[k] || ''; } };
  const docStub = { body: { classList: mkClassList(), style: bodyStyle } };
  const win = {
    innerWidth: 1400, innerHeight: 900, _h: {},
    addEventListener(ev, fn) { (win._h[ev] = win._h[ev] || []).push(fn); },
  };
  const fireWin = (ev, e) => { (win._h[ev] || []).forEach((fn) => fn(e || {})); };
  const persistStub = (patch) => { persists.push(patch); };

  let A = null;
  try {
    // ovResizeCharts 定义在几何块切片之外（2579 行区）→ 桩注入空实现；「dock 后必须调它」
    // 由 I 段静态断言 + teeth R9 有牙自证把关，这里只保证调用链不炸。
    A = new Function('window', 'settings', 'aiPaneEl', 'persist', 'el', 'document', 'ovResizeCharts',
      geoBlock + '\n;return { clamp: clampAiPaneRect, def: aiPaneDefaultRect, apply: applyAiPaneRect,'
      + ' start: onAiGestureStart, move: onAiGestureMove, end: onAiGestureEnd,'
      + ' onResize: onWindowResizeClampAiPane, rect: function () { return aiPaneRect; },'
      + ' dock: dockAiPane, undock: undockAiPane, dockW: function () { return aiDock.w; },'
      + ' dockSide: function () { return aiDock.side; } };'
    )(win, settings, aiPaneEl, persistStub, elStub, docStub, function () {});
    ok(!!A, 'R-B4a/行为：几何块在忠实桩中加载成功');
  } catch (e) {
    ok(false, 'R-B4a/行为：几何块加载失败: ' + e.message);
  }

  if (A) {
    // ① 首次默认落位：800×600 靠右 24px
    settings.aiPaneRect = null;
    A.apply();
    let r = A.rect();
    ok(r.w === 800 && r.h === 600 && r.x === 1400 - 800 - 24 && r.y === 24,
      'R-B4a/行为：首次默认落位 800×600 靠右（x=576,y=24）', JSON.stringify(r));

    // ② 拖头部 → 跟手（内联 left/top 同步）。R-B8 后指针 x 全程保持在中间区（48 < px < vw-48），
    //    否则会触发吸附预览（预览不写真源，属预期语义，见 I 段吸附断言）
    headEl._h.pointerdown[0]({ clientX: 700, clientY: 300, preventDefault() {} });
    ok(aiPaneEl.classList.contains('ai-dragging') === true, 'R-B4a/行为：拖动开始挂 .ai-dragging');
    fireWin('pointermove', { clientX: 600, clientY: 350, preventDefault() {} });
    r = A.rect();
    ok(r.x === 476 && r.y === 74, 'R-B4a/行为：拖 -100/+50 → 位置跟手', JSON.stringify(r));
    ok(aiPaneEl.style.left === '476px' && aiPaneEl.style.top === '74px' && aiPaneEl.style.width === '800px',
      'R-B4a/行为：几何写内联样式（left/top/width）', JSON.stringify(aiPaneEl.style));
    A.end();
    ok(aiPaneEl.classList.contains('ai-dragging') === false, 'R-B4a/行为：松手摘 .ai-dragging');
    ok(persists.length === 1 && persists[0].aiPaneRect && persists[0].aiPaneRect.x === 476
      && persists[0].aiPaneRect.h === 600, 'R-B4a/行为：松手持久化当前几何', JSON.stringify(persists[0]));

    // ③ 拖出上边 → 垂直夹回可视区（水平方向：拖近左/右边缘已由 R-B8 吸附预览接管，
    //    水平夹回改由 ⑤ clamp 单元（x 贴 margin）与 ⑥ 窗口 resize 断言覆盖）
    A.start('move', { clientX: 600, clientY: 300, preventDefault() {} });
    fireWin('pointermove', { clientX: 600, clientY: -9000, preventDefault() {} });
    r = A.rect();
    ok(r.x === 476 && r.y === 24, 'R-B4a/行为：拖出上边 → y 夹回 24（x 不动）', JSON.stringify(r));
    A.end();

    // ④ 缩放在「动位置」之后测：先挪到中间留余量 → 尺寸到顶、x/y 一律不动（team-lead 裁决 2）
    A.start('move', { clientX: 700, clientY: 300, preventDefault() {} });
    fireWin('pointermove', { clientX: 624, clientY: 476, preventDefault() {} });
    A.end();
    const mid = A.rect();
    ok(mid.x === 400 && mid.y === 200, 'R-B4a/行为：先挪到中间 (400,200) 留出四边余量', JSON.stringify(mid));
    handleEl._h.pointerdown[0]({ clientX: 0, clientY: 0, preventDefault() {} });
    ok(aiPaneEl.classList.contains('ai-resizing') === true, 'R-B4a/行为：缩放开始挂 .ai-resizing');
    fireWin('pointermove', { clientX: 400, clientY: 300, preventDefault() {} });
    r = A.rect();
    ok(r.w === Math.min(1400, 1400 - mid.x - 24) && r.h === 900 - mid.y - 24 && r.x === mid.x && r.y === mid.y,
      'R-B4a/行为：拉大 → 只尺寸变（受 vw-x-M / vh-y-M 封顶），x/y 不动', JSON.stringify(r));
    fireWin('pointermove', { clientX: -99999, clientY: -99999, preventDefault() {} });
    r = A.rect();
    ok(r.w === 360 && r.h === 420 && r.x === mid.x && r.y === mid.y,
      'R-B4a/行为：缩到下限被挡（360×420），位置依旧不动', JSON.stringify(r));
    A.end();
    ok(persists.length === 4, 'R-B4a/行为：每次松手各持久化一次', 'n=' + persists.length);

    // ⑤ 纯函数 clamp 边界（独立于 DOM）
    const big = A.clamp({ x: -9999, y: -9999, w: 99999, h: 99999 }, 2000, 1500);
    ok(big.w === 1400 && big.h === 1200 && big.x === 24 && big.y === 24,
      'R-B4a/行为：clamp 超上限夹到 1400×1200 并贴 margin', JSON.stringify(big));
    const small = A.clamp({ x: 0, y: 0, w: 1, h: 1 }, 2000, 1500);
    ok(small.w === 360 && small.h === 420, 'R-B4a/行为：clamp 低于下限抬到 360×420', JSON.stringify(small));

    // ⑥ 窗口缩小 → 夹回
    win.innerWidth = 900; win.innerHeight = 700;
    fireWin('resize');
    r = A.rect();
    ok(r.x + r.w <= 900 && r.y + r.h <= 700, 'R-B4a/行为：窗口缩小 → 面板夹回可视区', JSON.stringify(r));

    // ⑦ R-B8 吸附 → 停靠（右）：拖近右缘（px ≥ vw-48）→ 预览摆出停靠形状（正文类不挂）→ 松手停靠
    win.innerWidth = 1400; win.innerHeight = 900;
    A.start('move', { clientX: 700, clientY: 300, preventDefault() {} });
    fireWin('pointermove', { clientX: 1360, clientY: 300, preventDefault() {} });
    ok(aiPaneEl.classList.contains('ai-dock-preview') === true, 'R-B8/行为：拖近右缘 → 挂吸附预览类');
    ok(aiPaneEl.style.width === '460px' && aiPaneEl.style.left === '940px'
      && aiPaneEl.style.top === '24px' && aiPaneEl.style.height === '876px',
      'R-B8/行为：预览即时摆出停靠形状（460 宽贴右、top/height 内联全套）', JSON.stringify(aiPaneEl.style));
    ok(docStub.body.classList.contains('ai-dock-right') === false,
      'R-B8/行为：松手前正文布局不变（body 无停靠类）');
    fireWin('pointermove', { clientX: 700, clientY: 320, preventDefault() {} });
    ok(aiPaneEl.classList.contains('ai-dock-preview') === false, 'R-B8/行为：拖离边缘 → 预览摘除');
    fireWin('pointermove', { clientX: 1360, clientY: 300, preventDefault() {} });
    A.end();
    ok(docStub.body.classList.contains('ai-dock-right') === true,
      'R-B8/行为：右缘松手 → body 挂 ai-dock-right（正文让位）');
    ok(aiPaneEl.classList.contains('ai-docked') === true, 'R-B8/行为：面板挂 .ai-docked（布局接管）');
    ok(aiPaneEl.style.left === '940px' && aiPaneEl.style.width === '460px',
      'R-B8/行为：停靠几何 left=940 width=460（JS 内联）', aiPaneEl.style.left + ',' + aiPaneEl.style.width);
    ok(aiPaneEl.style.top === '' && aiPaneEl.style.height === '',
      'R-B8/行为：top/height 内联清空 → 交 CSS 类接管（ai-docked 规则）');
    {
      const p = persists[persists.length - 1] || {};
      ok(!!p.aiPaneDock && p.aiPaneDock.side === 'right' && p.aiPaneDock.w === 460,
        'R-B8/行为：松手 persist({ aiPaneDock: {side:right, w:460} })', JSON.stringify(p.aiPaneDock));
      ok(!!p.aiPaneRect && p.aiPaneRect.w === 360 && p.aiPaneRect.w !== 460,
        'R-B8/行为：浮层记忆照旧落盘（最后自由位，与停靠宽度分开记忆）', JSON.stringify(p.aiPaneRect));
    }

    // ⑧ R-B8 停靠态拖出：|dx| > 60 → 摘停靠 + 尺寸恢复浮层记忆（不是停靠宽度）
    A.start('move', { clientX: 1000, clientY: 300, preventDefault() {} });
    fireWin('pointermove', { clientX: 900, clientY: 310, preventDefault() {} });
    ok(docStub.body.classList.contains('ai-dock-right') === false
      && aiPaneEl.classList.contains('ai-docked') === false,
      'R-B8/行为：拖出 >60px → 摘停靠（body / 面板类都摘）');
    r = A.rect();
    ok(r.w === 360 && r.h === 420, 'R-B8/行为：拖出 → 尺寸恢复浮层记忆（360×420，非停靠 460）', JSON.stringify(r));
    fireWin('pointermove', { clientX: 900, clientY: 320, preventDefault() {} });
    A.end();
    ok((persists[persists.length - 1].aiPaneRect || {}).w === 360,
      'R-B8/行为：拖出松手按浮层几何落盘');

    // ⑨ R-B8 分隔条调宽：右停靠（分隔条在左缘）向右拖（dx>0）变窄；320 下限 / 800 上限被挡；松手落盘
    A.dock('right');
    ok(A.dockSide() === 'right' && A.dockW() === 460, 'R-B8/行为：重进停靠（w 回默认 460——上轮拖出未改 w）');
    dividerEl._h.pointerdown[0]({ clientX: 0, clientY: 0, preventDefault() {} });
    fireWin('pointermove', { clientX: 100, clientY: 0, preventDefault() {} });
    ok(aiPaneEl.style.width === '360px' && A.dockW() === 360,
      'R-B8/行为：分隔条拖宽 → 只 width 变（右停靠向右拖 = 变窄 → 360）', aiPaneEl.style.width);
    fireWin('pointermove', { clientX: 940, clientY: 0, preventDefault() {} });
    ok(A.dockW() === 320 && aiPaneEl.style.width === '320px', 'R-B8/行为：拖破下限被挡在 320');
    fireWin('pointermove', { clientX: -500, clientY: 0, preventDefault() {} });
    ok(A.dockW() === 800 && aiPaneEl.style.width === '800px', 'R-B8/行为：拖超上限被挡在 800');
    A.end();
    ok((persists[persists.length - 1].aiPaneDock || {}).w === 800,
      'R-B8/行为：分隔条松手 persist({ aiPaneDock: {side, w:800} })');

    // ⑩ R-B8 停靠态窗口 resize：不走浮层 clamp，按新视口重算 left/width（左停靠 inset=侧栏宽）
    A.dock('left');
    fireWin('resize');
    ok(A.dockSide() === 'left' && aiPaneEl.style.left === '0px' && aiPaneEl.style.width === '800px',
      'R-B8/行为：左停靠窗口 resize → left=0（桩无侧栏宽回落 0）/ width 沿用当前停靠宽 800');
    A.undock();
    ok(docStub.body.classList.contains('ai-dock-left') === false && aiPaneEl.classList.contains('ai-docked') === false,
      'R-B8/行为：undock → body / 面板停靠类全摘');
  }

  // ==========================================================================
  section('E. 行为级：真跑 renderAiScope / aiScope（文本随状态即时更新 = R-B5 的地基）');
  {
    const fnSrc = extractFn(R, 'aiScope');
    const rsSrc = extractFn(R, 'renderAiScope');
    ok(fnSrc.length > 200 && rsSrc.length > 100, 'R-B5/行为：aiScope / renderAiScope 源码切片非空壳',
      'aiScope=' + fnSrc.length + ' renderAiScope=' + rsSrc.length);
    const mkScope = new Function('view', 'mode', 'currentRel', 'currentRaw', 'editorEl', 'todoItems', 'aiScopeEl',
      fnSrc + '\n' + rsSrc + '\nreturn { a: aiScope, r: renderAiScope };');
    const scopeEl = mkEl('ai-scope');
    const editorEl = { value: '', selectionStart: 0, selectionEnd: 0 };
    const st = { view: 'tree', mode: 'read', currentRel: 'a.md', currentRaw: 'AAAA', editorEl, todoItems: [], aiScopeEl: scopeEl };
    const draw = () => { const box = mkScope(st.view, st.mode, st.currentRel, st.currentRaw, st.editorEl, st.todoItems, st.aiScopeEl); box.r(); };

    draw();
    ok(scopeEl.textContent === '作用域：整篇 · 4 字', 'R-B5/行为：阅读态整篇 → 字数随当前文档（4 字）', scopeEl.textContent);
    st.currentRel = 'b.md'; st.currentRaw = 'BBBBBBBB';
    draw();
    ok(scopeEl.textContent === '作用域：整篇 · 8 字', 'R-B5/行为：切文档后文本立即更新（4→8 字）', scopeEl.textContent);
    st.mode = 'edit'; st.editorEl.value = 'XYZ'; st.editorEl.selectionStart = 0; st.editorEl.selectionEnd = 2;
    draw();
    ok(scopeEl.textContent === '作用域：选中文本 · 2 字', 'R-B5/行为：切编辑模式有选区 → 选中文本', scopeEl.textContent);
    st.view = 'todo'; st.todoItems = [{ done: false, text: '甲' }, { done: true, text: '乙' }];
    const todoText = ['- [ ] 甲', '- [x] 乙'].join('\n');
    draw();
    ok(scopeEl.textContent === '作用域：待办清单（只读） · ' + todoText.length + ' 字',
      'R-B5/行为：切待办视图 → 清单文本（只读）', scopeEl.textContent);
    st.view = 'tree'; st.currentRel = '';
    draw();
    ok(scopeEl.textContent === '作用域：通用问答（无文档上下文） · 0 字', 'R-B5/行为：无文档 → 通用问答', scopeEl.textContent);
  }

  // ==========================================================================
  section('F. R-B5 静态：三处切换链尾（切视图 / 切模式 / 切文档）都刷新作用域');
  {
    const cases = [
      ['setView（切视图）', 'function setView(v) {', 'function enterTypeView(key) {', 800],
      ['setMode（切编辑/阅读）', 'async function setMode(m) {', 'btnModeRead.addEventListener', 800],
      ['openFile（切文档）', 'async function openFile(rel, keepOverview) {', 'let lastDocEnterAt', 800],
    ];
    for (const [who, a, b, floor] of cases) {
      const raw = sliceBetween(R, a, b);
      const code = stripJs(raw); // 剥注释 → 命中必须来自真代码（防注释里 renderAiScope 字样毒化成假绿）
      ok(raw.length > floor, 'R-B5/' + who + '：函数体切片非空壳（长度下限 ' + floor + '）', 'len=' + raw.length);
      ok(raw.length > floor && GUARD_RE.test(code),
        'R-B5/' + who + '：链尾在面板打开时刷新 renderAiScope（code-only 匹配，防注释毒化）');
    }
    const rsBody = extractFn(R, 'renderAiScope');
    ok(rsBody.length > 100 && /aiScopeEl\.textContent/.test(rsBody)
      && !rsBody.replace(/^function renderAiScope\(\)\s*\{/, '').includes('renderAiScope('),
      'R-B5/反向对照：renderAiScope 自身不递归调用（防自刷死循环）');
  }

  // ==========================================================================
  section('G. 横切红线：渲染层零 fs / CSP 不放宽 / 零新依赖');
  ok(!/require\('fs'\)/.test(Rs) && !/require\("fs"\)/.test(Rs), '渲染层零 require fs');
  ok(!/\bfs\.(readFileSync|writeFileSync|readdirSync|statSync|existsSync|mkdirSync|unlinkSync)/.test(Rs),
    '渲染层零 fs.* 直调（几何全在内存 + IPC 持久化）');
  ok(/default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(HTML),
    'CSP 未放宽（与 v2.9 / v2.10 基线逐字一致）');
  {
    // v2.15 批2 留痕（老陈）：dependencies 基线由 5 项 → 6 项 —— 经《v2.15 批2 KaTeX 派单稿》§1.2 授权
    //   新增 `katex`（本批**唯一**新增依赖，用于数学公式渲染）。本断言原意「不引手势/拖拽库」不变，仅同步钉值。
    const deps = Object.keys(PKG.dependencies || {}).sort().join(',');
    ok(deps === 'echarts,highlight.js,isomorphic-git,katex,marked,node-sqlite3-wasm',
      'R-B4a/零新依赖：dependencies 仍为基线 6 项（纯原生 pointer 事件，不引手势库）', deps);
  }
  ok(!/hammer|use-gesture|interact\.?js|interactjs|sortablejs|dragabilly/i.test(readSrc('package.json')),
    'R-B4a/零新依赖：package.json 未出现手势/拖拽库（反向对照——本功能纯原生 pointer 事件）');

  // ==========================================================================
  section('H. 裁决落地：顶部下界 max(24, 标题栏高) · 缩放只夹尺寸不改位置');
  // ---- 改动 1（team-lead 裁决）：top 下限不再固定 24 ----
  ok(/--ai-pane-titlebar:\s*env\(titlebar-area-height,\s*0px\);/.test(CSS),
    '改动1/CSS：--ai-pane-titlebar 单一真源在场（env() 于计算值期被替换为具体 px）');
  ok(/--ai-pane-top-min:\s*max\(24px,\s*var\(--ai-pane-titlebar\)\);/.test(CSS),
    '改动1/CSS：--ai-pane-top-min = max(24px, 标题栏高) 自描述表达式在场');
  ok(/function aiPaneTopMin\(\) \{/.test(Rs) && /getPropertyValue\('--ai-pane-titlebar'\)/.test(Rs),
    '改动1/JS：读 CSS 真源（getComputedStyle → --ai-pane-titlebar）');
  ok(/if \(isFinite\(n\) && n > 0\) h = n;/.test(Rs) && /return Math\.max\(AI_PANE_MARGIN, h\);/.test(Rs),
    '改动1/JS：解析失败 / ≤0 → 回落 AI_PANE_MARGIN，否则 max(24, 标题栏高)');
  ok(/function clampAiPaneRect\(rect, vw, vh, topMin\) \{/.test(Rs)
    && /const T = \(typeof topMin === 'number' && topMin > 0\) \? topMin : M;/.test(Rs),
    '改动1/clamp：topMin 由调用方注入（clamp 保持零 DOM / CSS 依赖）');
  ok(/Math\.min\(Math\.max\(T, vhS - h - M\), Math\.max\(T, rect\.y \|\| 0\)\)/.test(Rs),
    '改动1/clamp：y 下界走 T（= topMin），不再是固定 M');
  {
    const n = (Rs.match(/aiPaneTopMin\(\)/g) || []).length;
    ok(n >= 6, '改动1/接线：read / 默认落位 / 应用 / 起手势 / 拖动 / 窗口 resize 六处全传 topMin', 'n=' + n);
  }
  // ---- 改动 2（team-lead 裁决）：缩放只夹尺寸、一律不动位置 ----
  const sizeFn = extractFn(R, 'clampAiPaneSize');
  ok(sizeFn.length > 250, '改动2：clampAiPaneSize 切到实文（长度下限 >250，防空壳恒真）', 'len=' + sizeFn.length);
  ok(sizeFn.length > 250 && /const roomW = Math\.max\(1, vwS - x - M\);/.test(sizeFn)
    && /const maxW = Math\.min\(AI_PANE_MAX_W, roomW\);/.test(sizeFn),
    '改动2：宽上限受 vw - x - M 约束（再与 AI_PANE_MAX_W=1400 取 min）');
  ok(sizeFn.length > 250 && /const roomH = Math\.max\(1, vhS - y - M\);/.test(sizeFn)
    && /const maxH = Math\.min\(AI_PANE_MAX_H, roomH\);/.test(sizeFn),
    '改动2：高上限受 vh - y - M 约束（再与 AI_PANE_MAX_H=1200 取 min）');
  ok(sizeFn.length > 250 && /const x = Math\.round\(rect\.x \|\| 0\);/.test(sizeFn)
    && /return \{ x, y, w: Math\.round\(w\), h: Math\.round\(h\) \};/.test(sizeFn),
    '改动2：x / y 原样透传（缩放不改位置）');
  ok(sizeFn.length > 250 && !/vwS - w - M/.test(sizeFn) && !/vhS - h - M/.test(sizeFn),
    '改动2 负向：函数体内不含位置夹取式（vwS - w - M / vhS - h - M）→ 确实只夹尺寸');
  ok(/: clampAiPaneSize\(\{ x: s\.x, y: s\.y, w: s\.w \+ dx, h: s\.h \+ dy \}, vw, vh\);/.test(Rs),
    '改动2/接线：resize 分支走 clampAiPaneSize（旧实现此处是 clampAiPaneRect）');
  ok(/aiGesture\.kind === 'move'\s*\n\s*\? clampAiPaneRect\([\s\S]{0,160}?:\s*clampAiPaneSize\(/.test(Rs),
    '改动2/接线：三元分支 move→夹位置 / resize→夹尺寸（顺序正确，狗牙锚点）');
  // ---- 有牙自证（内联，改动 1 / 2）----
  {
    const p1 = R.replace(
      ': clampAiPaneSize({ x: s.x, y: s.y, w: s.w + dx, h: s.h + dy }, vw, vh);',
      ': clampAiPaneRect({ x: s.x, y: s.y, w: s.w + dx, h: s.h + dy }, vw, vh, aiPaneTopMin());');
    ok(p1 !== R && !/: clampAiPaneSize\(\{ x: s\.x, y: s\.y, w: s\.w \+ dx, h: s\.h \+ dy \}, vw, vh\);/.test(stripJs(p1)),
      '有牙自证④（改动2）：缩放改回夹位置 → 定向断言翻假');
    const p2 = R.replace('return Math.max(AI_PANE_MARGIN, h);', 'return AI_PANE_MARGIN;');
    ok(p2 !== R && !/return Math\.max\(AI_PANE_MARGIN, h\);/.test(stripJs(p2)),
      '有牙自证⑤（改动1）：顶部下界改回固定 24 → 定向断言翻假');
  }

  // ==========================================================================
  section('I. R-B8 贴边停靠：阈值 / 持久化 / 布局接管 / 分隔条 / resize 触发链 / 红线');
  // ---- 常量与状态真源 ----
  ok(/const AI_DOCK_EDGE = 48;/.test(Rs), 'R-B8/阈值：贴边判定 48px（边缘 24+24）');
  ok(/const AI_DOCK_UNDOCK_DX = 60;/.test(Rs), 'R-B8/阈值：停靠拖出阈值 60px');
  ok(/const AI_DOCK_W_DEFAULT = 460;/.test(Rs) && /const AI_DOCK_W_MIN = 320;/.test(Rs)
    && /const AI_DOCK_W_MAX = 800;/.test(Rs),
    'R-B8/宽度：默认 460 · 下限 320 · 上限 800（与浮层尺寸分开记忆）');
  ok(/let aiDock = \{ side: null, w: AI_DOCK_W_DEFAULT \};/.test(Rs),
    'R-B8/真源：aiDock 模块内单一真源（aiPaneRect 始终是浮层记忆，互不覆盖）');
  // ---- 持久化 ----
  ok(/aiPaneDock: null \};/.test(R), 'R-B8/持久化：renderer settings 默认 aiPaneDock=null');
  ok(/aiPaneDock: null,/.test(M), 'R-B8/持久化：main.js 默认值表 aiPaneDock=null（Object.assign 兜底兼容旧配置）');
  ok(/persist\(\{\s*\n\s*aiPaneRect: \{ x: aiPaneRect\.x, y: aiPaneRect\.y, w: aiPaneRect\.w, h: aiPaneRect\.h \},\s*\n\s*aiPaneDock: \{ side: g\.near, w: aiDock\.w \},\s*\n\s*\}\);/.test(Rs),
    'R-B8/持久化：吸附松手两键一次落盘（aiPaneRect + aiPaneDock）');
  ok(/persist\(\{ aiPaneDock: \{ side: aiDock\.side, w: aiDock\.w \} \}\);/.test(Rs),
    'R-B8/持久化：分隔条松手落 aiPaneDock.w');
  ok(/applyAiPaneRect\(\);\s*\n[\s\S]{0,400}?applyAiPaneDock\(\);/.test(Rs),
    'R-B8/持久化：启动恢复接线（applyAiPaneRect 之后 applyAiPaneDock；先浮层落位再停靠覆盖）');
  // ---- 元素与绑定 ----
  ok(/<div class="ai-dock-divider" title="拖动调整停靠宽度" aria-hidden="true"><\/div>/.test(HTML),
    'R-B8/元素：index.html 有内缘分隔条 .ai-dock-divider');
  {
    const paneTag = sliceBetween(HTML, 'id="ai-pane"', '</aside>');
    ok(paneTag.indexOf('ai-dock-divider') >= 0, 'R-B8/元素：分隔条长在 #ai-pane 内');
  }
  ok(/dividerEl\.addEventListener\('pointerdown', \(e\) => onAiGestureStart\('dock-w', e\)\)/.test(Rs),
    'R-B8/绑定：分隔条 pointerdown → dock-w 手势');
  // ---- v2.11 R-B8 真机修（2026-09-22）----
  ok(/<div class="ai-resize-handle" id="ai-resize-handle"/.test(HTML)
    && /const handleEl = el\('ai-resize-handle'\);/.test(Rs),
    'R-B8/修4 跨文件：index.html 手把真实带 id="ai-resize-handle" 且 renderer 用 el()=getElementById 绑定（此前只有 class → 绑定拿 null，浮层缩放真机从未生效——漏网根因就是没查 id 存在）');
  ok(/if \(document\.body\.classList && document\.body\.classList\.contains\('sidebar-collapsed'\)\) return 0;/.test(Rs),
    'R-B8/修2：aiDockLeftInset 侧栏整收（sidebar-collapsed）→ inset 回落 0（防左停靠留 320px 空白；listbar/peek 形态不受影响）');
  ok(!/body\.sidebar-collapsed\.ai-dock-left #reader-wrap/.test(CSS),
    'R-B8/修2/CSS 修根（2026-09-28）：折叠专用让位规则已删净（与基础规则同值 → 一账两写；折叠账目由 aiDockLeftInset 回落 0 自洽）');
  ok(/if \(aiDock && aiDock\.side === 'left'\) \{ paintAiDockRect\(\); ovResizeCharts\(\); \}/.test(Rs),
    'R-B8/修2/联动：applyCollapse 末尾——整收/展开时左停靠重摆 + 正文宽度变了补 ECharts 重排');
  // ---- CSS：布局接管 / 正文让位 / 预览 / 分隔条 / 主题变量 ----
  ok(/\.ai-pane\.ai-docked \{[\s\S]{0,300}?top: var\(--ai-pane-titlebar\);[\s\S]{0,200}?height: calc\(100% - var\(--ai-pane-titlebar\)\);/.test(CSS),
    'R-B8/CSS：停靠态 top/height 由类接管（复用 --ai-pane-titlebar 真源，面板不出标题栏区）');
  ok(/body\.ai-dock-left #reader-wrap \{ padding-left: var\(--ai-dock-w, 460px\); \}/.test(CSS)
    && /body\.ai-dock-right #reader-wrap \{ padding-right: var\(--ai-dock-w, 460px\); \}/.test(CSS),
    'R-B8/CSS：正文让位走 padding 挤压（左 = 右 = 面板宽 var(--ai-dock-w)——#reader-wrap 与 #sidebar 是 flex 兄弟，内容起点已在侧栏右侧），非覆盖');
  ok(!/calc\(var\(--sidebar-w\) \+ var\(--ai-dock-w/.test(CSS),
    'R-B8/CSS 修根（2026-09-28）：左停靠让位不得再叠加 --sidebar-w（flex 兄弟已承担侧栏让位，叠加 = 侧栏宽算两次 → 320px 死白 + 正文裁边）');
  ok(/\.ai-pane\.ai-dock-preview \{[\s\S]{0,300}--accent-soft/.test(CSS),
    'R-B8/CSS：吸附预览轮廓用 --accent-soft（主题变量，零硬编码）');
  ok(/\.ai-pane\.ai-docked \.ai-resize-handle \{ display: none; \}/.test(CSS),
    'R-B8/CSS：停靠态右下角手把退役（宽度由分隔条管）');
  ok(/\.ai-dock-divider \{[\s\S]{0,300}?width: 8px;/.test(CSS)
    && /\.ai-pane\.ai-dock-left \.ai-dock-divider \{ right: -4px; \}/.test(CSS)
    && /\.ai-pane\.ai-dock-right \.ai-dock-divider \{ left: -4px; \}/.test(CSS),
    'R-B8/CSS：分隔条 8px 宽 + 外扩 4px 骑缝（6px/-3px 抓不到，真机实锤；面板无 overflow:hidden，面板外 4px 可点）');
  ok(/\.ai-pane\.ai-docked \.ai-dock-divider \{ display: block; background: var\(--line\); \}/.test(CSS),
    'R-B8/CSS：分隔条停靠态常显 --line 提示线（可发现性；hover 仍切 --accent-soft）');
  // v2.16 M3-b 留痕：设计稿把卡片列由 320px 收窄为 264px（--sidebar-w: 264px）。本断言的语义是
  //   「侧栏宽走变量、不双写」（JS aiDockLeftInset 读同一真源），字面值只是钉现值 → 改值不属弱化。
  ok(/:root \{ --sidebar-w: 264px; \}/.test(CSS) && /#sidebar \{[\s\S]{0,200}?width: var\(--sidebar-w\);/.test(CSS),
    'R-B8/CSS：侧栏宽提升为布局变量 --sidebar-w（v2.16 M3-b：264px；JS aiDockLeftInset 读同一真源，不双写）');
  {
    const b8 = sliceBetween(CSS, 'v2.11 R-B8：贴边停靠', 'body.ai-dock-right #reader-wrap');
    ok(b8.length > 800 && !/#[0-9a-fA-F]{3,8}\b/.test(b8),
      'R-B8/CSS：R-B8 新增样式段零硬编码色值（全走主题变量）', 'len=' + b8.length);
    ok(b8.length > 800 && !/font-size/.test(b8), 'R-B8/CSS：R-B8 新增样式段零新字号');
    ok(b8.length > 800 && !/transition:[^;]*\d/.test(stripC(b8).replace(/--motion-[a-z]+/g, '')),
      'R-B8/CSS：过渡时长全走 Token（无魔法数字时长）');
    ok(!/translateX\(100%\)\s*;[\s\S]{0,200}visibility/.test(b8),
      'R-B8/CSS：不碰关闭态位移语义（.ai-pane 头部 translateX/visibility 原样，本段只追加）');
  }
  // ---- JS：停靠函数组与分支 ----
  ok(/function clampDockW\(w\) \{/.test(Rs) && /function aiDockGeom\(side, w, vw, vh\) \{/.test(Rs)
    && /function paintAiDockRect\(\) \{/.test(Rs) && /function dockAiPane\(side\) \{/.test(Rs)
    && /function undockAiPane\(\) \{/.test(Rs) && /function applyAiPaneDock\(\) \{/.test(Rs)
    && /function aiDockLeftInset\(\) \{/.test(Rs),
    'R-B8/JS：停靠函数组齐备（夹宽 / 几何 / 落位 / 进停靠 / 出停靠 / 启动恢复 / inset 读取）');
  ok(/getPropertyValue\('--sidebar-w'\)/.test(Rs), 'R-B8/JS：左停靠 inset 读 CSS 变量 --sidebar-w（桩回落 0）');
  ok(/function paintAiPaneInline\(rect\) \{/.test(Rs) && /function paintAiPaneRect\(rect\) \{\s*\n\s*aiPaneRect = rect;\s*\n\s*paintAiPaneInline\(rect\);\s*\n\}/.test(Rs),
    'R-B8/JS：paint 拆两层——内联写入与真源同步分离（预览/停靠不污染浮层记忆）');
  ok(/const near = \(!aiGesture\.undocked && next\.x <= AI_DOCK_EDGE\) \? 'left'\s*\n\s*: \(!aiGesture\.undocked && next\.x \+ next\.w >= vw - AI_DOCK_EDGE\) \? 'right' : null;/.test(Rs)
    && !/const px = e\.clientX \|\| 0;/.test(Rs),
    'R-B8/JS：吸附判定用面板边缘（clamp 结果 next 的 x / x+w 对 48px 阈值，左右对称可达；指针 px 判定已删——抓点在头部左侧，拖右缘时指针永不可达，2026-09-22 实锤）');
  ok(/if \(Math\.abs\(dx\) > AI_DOCK_UNDOCK_DX\) \{/.test(Rs) && /aiGesture\.undocked = true;/.test(Rs),
    'R-B8/JS：停靠态拖出判定 |dx|>60，同手势内不重复吸附（防手滑来回跳）');
  ok(/if \(aiGesture\.kind === 'dock-w'\) \{/.test(Rs) && /const raw = aiGesture\.aiW0 \+ \(aiDock\.side === 'left' \? dx : -dx\);/.test(Rs),
    'R-B8/JS：dock-w 手势按侧别定拖宽方向（左停靠分隔条在右缘 → 右拖变宽；右停靠反之）');
  ok(/if \(aiDock\.side\) \{ paintAiDockRect\(\); return; \}/.test(Rs),
    'R-B8/JS：窗口 resize 停靠分支——不走浮层 clamp，按新视口重算 left/width');
  // ---- resize 触发链（本轮最大风险：容器宽度变化 window resize 挂不住）----
  ok(/function ovResizeCharts\(\) \{/.test(Rs) && /window\.addEventListener\('resize', ovResizeCharts\);/.test(Rs),
    'R-B8/resize链：图表重排抽为 ovResizeCharts()，window resize 监听复用（行为不变）');
  {
    const n = (Rs.match(/ovResizeCharts/g) || []).length;
    ok(n >= 5, 'R-B8/resize链：ovResizeCharts 被显式调用（dock / undock / 松手 dockChanged + 定义 + 监听）', 'n=' + n);
  }
  ok(/paintAiDockRect\(\);\s*\n\s*ovResizeCharts\(\); \/\/ R-B8/.test(R),
    'R-B8/resize链：dockAiPane 落位后显式补触发 ECharts 重排');
  // ---- 内联有牙自证（内联，R-B8）----
  {
    const p3 = R.replace(
      "const near = (!aiGesture.undocked && next.x <= AI_DOCK_EDGE) ? 'left'\n    : (!aiGesture.undocked && next.x + next.w >= vw - AI_DOCK_EDGE) ? 'right' : null;",
      "const near = (false && !aiGesture.undocked && next.x <= AI_DOCK_EDGE) ? 'left'\n    : (false && !aiGesture.undocked && next.x + next.w >= vw - AI_DOCK_EDGE) ? 'right' : null;");
    ok(p3 !== R && !/const near = \(!aiGesture\.undocked && next\.x <= AI_DOCK_EDGE\) \? 'left'/.test(stripJs(p3)),
      '有牙自证⑥（R-B8）：摘掉吸附判定 → 定向断言翻假');
    const p4 = R.replace('paintAiDockRect();\n  ovResizeCharts(); // R-B8', 'paintAiDockRect();');
    // 锚点带行尾注释 → 必须在 R 原文上比对（stripJs 会剥注释造成恒真假绿）
    ok(p4 !== R && !/paintAiDockRect\(\);\s*\n\s*ovResizeCharts\(\); \/\/ R-B8/.test(p4),
      '有牙自证⑦（R-B8）：摘掉停靠后的 ECharts 重排触发 → 定向断言翻假');
  }
  // ---- 红线：渲染层零 fs / 零新依赖（沿用 G 段基线，此处只对 R-B8 新增面复查）----
  ok(!/aiDock|aiPaneDock|ovResizeCharts/.test(readSrc('package.json')),
    'R-B8/零新依赖：package.json 未因 R-B8 变动');
  ok(!/require\(/.test(extractFn(R, 'dockAiPane')) && !/require\(/.test(extractFn(R, 'aiDockGeom')),
    'R-B8/红线：停靠函数组零 require（纯几何 + DOM，不引依赖）');

  console.log('\n========== RESULT ==========');
  console.log('PASS=' + pass + ' FAIL=' + fail);
  if (fails.length) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); }
  else console.log('ALL PASS');
  process.exit(fail ? 1 : 0);
})().catch((err) => {
  console.error('RUNNER ERROR: ' + (err && err.stack || err));
  process.exit(2);
});
