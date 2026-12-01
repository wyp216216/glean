/* ============================================================================
 * _check_v31_aiside.js —— v3.1 批次三 REQ #14②「AI 面板左中右换位」专项门禁
 *
 * 用户原话：「AI 助手的对话框不能全屏化也不好，最好是可以灵活拖拽换位置，
 *           按照左中右进行位置切换」。已拍板语义：
 *   · 「左」= 左侧栏（活动栏 + 文档树）右边 —— 左侧栏是一体的、恒在最左，换位时它不动
 *   · 触发方式 = 拖拽面板边缘（不要按钮、不要命令面板）
 *
 * 覆盖：
 *   A 位置真源：主进程默认值 / 渲染层默认值 / 白名单集合 三处一致，缺省回落 'right'
 *   B 换位逻辑：唯一写入口 setAiPaneSide（落真源→落 DOM→落盘→重排图表）、启动恢复 applyAiPaneSide 已接线
 *   C CSS order 换位：右侧位全 0（DOM 序零改动）、左侧位 AI<正文、侧栏两件保持 0
 *   D 拖拽换边：阈值公式（面板半宽夹 [40,200]）、反方向判据、换边后重锚、换边后不再改宽
 *   E 分隔条换边：左侧位贴右缘（left:auto;right:*），右侧位贴左缘（原规则一字未动）
 *   F 圆角链：左侧位 文档树收右侧圆角 / AI border-left 收回 / 正文右侧圆角显式
 *   G 零字面色值 + reduced-motion 兜底 + 双向可逆（right 段显式写回 0）
 *   H 有牙自证 ≥ 8 处（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI；锚全部从源码原文复制；收尾显式 process.exit。
 * ★★ EOL 归一必做 —— 否则 CRLF 下切片全不命中，断言集体假绿。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// 取两标记之间的源码（切片起点/终点都是**独立整行**标记，不落注释中间）
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j < 0 || j <= i) return '';
  return src.slice(i + a.length, j);
}
// 取某函数体：从 `function NAME(` 起到其后第一个「行首 }」
function fnBody(src, decl) {
  const i = src.indexOf(decl);
  if (i < 0) return '';
  const j = src.indexOf('\n}\n', i);
  if (j < 0) return '';
  return src.slice(i, j + 3);
}
const mut = (src, a, b) => (src.indexOf(a) < 0 ? src : src.split(a).join(b));

const REN = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const MAIN = readSrc('main.js');
const HTML = readSrc('index.html');

console.log('===== v3.1 批次三 REQ #14② AI 面板换位门禁 =====');

// ============================================================
section('A. 位置真源三处一致');
// ============================================================
ok(/aiPaneSide:\s*'right'/.test(MAIN), "A1 主进程默认 aiPaneSide: 'right'");
ok(/aiPaneSide:\s*'right'/.test(REN), "A2 渲染层默认 aiPaneSide: 'right'");
ok(/const AI_SIDE_SET = \['right', 'left'\];/.test(REN), "A3 白名单集合 ['right','left'] 就一处定义");
// 白名单集合与两处默认值必须同域：默认值必须 ∈ 集合（防「默认值写成集合外的值 → 一启动就回落」）
const setLine = (REN.match(/const AI_SIDE_SET = \[[^\]]*\];/) || [''])[0];
const setItems = (setLine.match(/'([a-z]+)'/g) || []).map((x) => x.replace(/'/g, ''));
ok(setItems.length === 2 && setItems.indexOf('right') >= 0 && setItems.indexOf('left') >= 0,
  'A4 集合恰两项 right/left', '实测 ' + JSON.stringify(setItems));
ok(setItems.indexOf('right') >= 0, 'A5 默认值 right 在集合内（否则启动即回落≠默认）');
// 唯一的 'right'|'left' 字面量集合点：三态集合 AI_STATE_SET 别混进来
ok(!/aiPaneSide[^\n]*'center'/.test(REN) && !/'center'[^\n]*aiPaneSide/.test(REN),
  'A6 没有 center 档（本轮只做左右两档，中档 = 不与正文重叠 = 无意义）');

// ============================================================
section('B. 换位逻辑与启动接线');
// ============================================================
const sideOfBody = fnBody(REN, 'function aiPaneSideOf() {');
ok(sideOfBody.length > 60, 'B1 aiPaneSideOf 可切片（' + sideOfBody.length + ' 字符）');
ok(/AI_SIDE_SET\.indexOf\(s\) >= 0 \? s : 'right'/.test(sideOfBody),
  'B2 ★ 非法值回落 right（不是 left —— 回落必须是现状，零回归）');
ok(!/\?\s*s\s*:\s*'left'/.test(sideOfBody), 'B3 回落分支没有写成 left');

const paintBody = fnBody(REN, 'function paintAiPaneSide() {');
ok(paintBody.length > 60, 'B4 paintAiPaneSide 可切片');
ok(/setAttribute\('data-ai-side', side\)/.test(paintBody),
  'B5 DOM 载体 = body[data-ai-side]（与 CSS 选择器同名同值）');
ok(/aiPaneEl\.setAttribute\('data-side', side\)/.test(paintBody),
  'B6 #ai-pane 同步 data-side（面板自身也要能选到）');

const setBody = fnBody(REN, 'function setAiPaneSide(side) {');
ok(setBody.length > 80, 'B7 setAiPaneSide 可切片');
ok(/AI_SIDE_SET\.indexOf\(side\) >= 0 \? side : 'right'/.test(setBody), 'B8 写入口同样夹取值域');
ok(/settings\.aiPaneSide = s/.test(setBody), 'B9 落真源 settings.aiPaneSide');
ok(/paintAiPaneSide\(\)/.test(setBody), 'B10 落 DOM');
ok(/persist\(\{ aiPaneSide: s \}\)/.test(setBody), 'B11 落盘（持久化，重开还记得）');
ok(/ovResizeCharts\(\)/.test(setBody), 'B12 ★ 换位后重排图表（正文容器宽变了，window resize 挂不住）');
// 顺序：真源 → DOM → 落盘（先落盘会让 persist 的 debounce 读到一个还没画的态）
ok(setBody.indexOf('settings.aiPaneSide = s') < setBody.indexOf('paintAiPaneSide()') &&
   setBody.indexOf('paintAiPaneSide()') < setBody.indexOf('persist({ aiPaneSide: s })'),
  'B13 顺序 = 真源→DOM→落盘');

const applyBody = fnBody(REN, 'function applyAiPaneSide() {');
ok(applyBody.length > 20, 'B14 applyAiPaneSide 启动恢复函数存在');
ok(/paintAiPaneSide\(\)/.test(applyBody), 'B15 启动恢复 = paintAiPaneSide（单一开真源）');
ok(/^\s*applyAiPaneSide\(\);/m.test(REN), 'B16 ★ 启动链已调用（不是只定义了没人调）');
// 启动调用必须与 applyAiPaneState / applyAiPaneW 同址（同一初始化块），否则两处初始化会互相覆盖
// ★ 切片终点必须落在 applyAiNarrow 那行**之前**：between 不含终点标记本身，用 '  applyAiNarrow();'
//   会把终点连同它一起吃进切片 —— 本次 applyAiPaneSide 就在它之后，那样切出来必然不含它（假红）。
const bootSeg = between(REN, '  applyAiPaneState();', '\n  try {\n    templates =');
ok(bootSeg.indexOf('applyAiPaneW();') >= 0 && bootSeg.indexOf('applyAiPaneSide();') >= 0,
  'B17 与 aiPaneState / aiPaneW 同址恢复（三条并列，不是散在两处）');

// ============================================================
section('C. CSS order 换位（DOM 零搬迁）');
// ============================================================
const cssOrderRight = between(CSS, "body[data-ai-side='right'] #shell-row > #ai-pane { order: 0; }",
  "body[data-ai-side='left'] #shell-row > #reader-wrap { order: 2; }");
ok(cssOrderRight.length > 80, 'C1 换位 order 段可切片（' + cssOrderRight.length + ' 字符）');
ok(/body\[data-ai-side='right'\] #shell-row > #reader-wrap \{ order: 0; \}/.test(CSS),
  'C2 ★ 右侧位显式写回 order:0（不依赖属性移除的时序 → 双向可逆）');
ok(/body\[data-ai-side='left'\] #shell-row > #ai-pane \{ order: 1; \}/.test(CSS),
  'C3 左侧位 AI order=1');
ok(/body\[data-ai-side='left'\] #shell-row > #reader-wrap \{ order: 2; \}/.test(CSS),
  'C4 左侧位正文 order=2（AI 1 < 正文 2 → AI 插到正文之前）');
// ★ 侧栏两件绝不能给 order —— 一旦给了，AI(order 1) 就会越过它们跑到最前面，
//   而用户拍板「活动栏 + 文档树是一体的、恒在最左」
//   ★★ 这条判据写错过两次，两次都是正则形状错而不是实现错：
//     ① `\[data-ai-side\]` 匹不上 `[data-ai-side='left']` —— 真实写法属性后面跟 `='left'`，属性选择器少了值就永远失配；
//     ② 用 `[^};]*` 隔渲射与声明 —— 声明块里本就含 `;`（`{ border-radius: 0; order: 1; }`），排除分号 = 永远跨不过去。
//     正确形状：先匹【整条规则】（`[^{}]*\{[^{}]*\}`），再在命中的规则里看选择器是不是侧栏两件。
const SIDE_RAIL_ORDER_RE = /(?:body)?\[data-ai-side(?:='[a-z]+')?\][^{}]*\{[^{}]*\border\s*:/g;
const sideRailOrderHits = (CSS.match(SIDE_RAIL_ORDER_RE) || []).filter((r) => /(\.activity-rail|#sidebar)/.test(r)).length;
ok(sideRailOrderHits === 0,
  'C5 ★★ 侧栏两件零 order（活动栏+文档树恒在最左 = 用户拍板语义）', '命中 ' + sideRailOrderHits);
// order 只在同一 flex 容器生效 → 四件必须都是 #shell-row 直接子项
ok(/#shell-row > \.activity-rail,\n#shell-row > #sidebar,\n#shell-row > #reader-wrap,\n#shell-row > #ai-pane \{/.test(CSS),
  'C6 四块共用同一父容器规则仍在（order 的前提）');
// zen 下 order 归零（zen 卡片化整体不生效，保持确定性）
ok(/body\[data-zen\]\[data-ai-side='left'\] #shell-row > #ai-pane \{ order: 0; \}/.test(CSS),
  'C7 zen 无干扰下 order 归零（卡片化在 zen 下不生效）');
ok(/body\[data-zen\]\[data-ai-side='left'\] #shell-row > #reader-wrap \{ order: 0; \}/.test(CSS),
  'C8 zen 下正文 order 也归零');

// ============================================================
section('D. 拖拽换边：阈值与反方向判据');
// ============================================================
const thrBody = fnBody(REN, 'function aiFlipThreshold() {');
ok(thrBody.length > 60, 'D1 aiFlipThreshold 可切片');
ok(/AI_FLIP_MIN = 40;/.test(REN) && /AI_FLIP_MAX = 200;/.test(REN),
  'D2 阈值区间常量 [40,200] 就一处定义');
ok(/Math\.max\(AI_FLIP_MIN, Math\.min\(AI_FLIP_MAX, Math\.round\(half\)\)\)/.test(thrBody),
  'D3 ★ 先夹上界再夹下界（Math.max(MIN, Math.min(MAX, ...)) —— 顺序反了区间就失效）');
ok(/w \/ 2/.test(thrBody), 'D4 阈值基准 = 面板半宽（窄面板不要求拖很远）');
ok(/const half = w \? w \/ 2 : 190;/.test(thrBody),
  'D5 ★ 取不到宽度时用 190 兜底（= 380 默认宽的一半，不是 0 → 0 会让阈值退化成 40 一碰就翻）');

const mvBody = fnBody(REN, 'function onAiDividerMove(e) {');
ok(mvBody.length > 300, 'D6 onAiDividerMove 可切片（' + mvBody.length + ' 字符）');
ok(/const grow = \(side === 'left'\)\s*\?\s*dx : -dx;/.test(mvBody),
  'D7 变宽方向随手贴边侧（右侧位贴左缘 → 向左拖变宽；左侧位贴右缘 → 向右拖变宽）');
ok(/const flipDir = \(side === 'left'\)\s*\?\s*-dx : dx;/.test(mvBody),
  'D8 ★ 换边判据 = 朝「反方向」拖过阈值（grow 与 flipDir 必须符号相反，否则拖宽时顺手就翻）');
ok(/flipDir >= aiFlipThreshold\(\)/.test(mvBody), 'D9 用 aiFlipThreshold() 判，不写死数字');
ok(/if \(!aiDividerDrag\.flipped && /.test(mvBody),
  'D10 ★ 单次手势只翻一次（flipped 短路 —— 否则左右晃动会连翻）');
ok(/aiDividerDrag\.flipped = true;/.test(mvBody), 'D11 翻后置位');
// 换边后重锚：起点/起点宽/最后宽三个都要重置，否则松手会把「换边前的宽」写回去
const flipSeg = between(mvBody, "setAiPaneSide(side === 'left' ? 'right' : 'left');", 'toast(');
ok(flipSeg.indexOf('aiDividerDrag.startX') >= 0, 'D12 ★ 换边后重锚 startX（不重锚 → 下面每一像素都算成换边位移）');
ok(flipSeg.indexOf('aiDividerDrag.startW') >= 0, 'D13 换边后重锚 startW');
ok(flipSeg.indexOf('aiDividerDrag.last') >= 0, 'D14 换边后重锚 last（松手写盘用这个）');
ok(flipSeg.indexOf('aiDividerDrag.side = aiPaneSideOf()') >= 0,
  'D15 ★ side 从真源重读（不写死 target —— 夹取后可能不同）');
ok(/if \(aiDividerDrag\.flipped\) \{ if \(e\.preventDefault\) e\.preventDefault\(\); return; \}/.test(mvBody),
  'D16 换边那一下不再改宽（防换边瞬间把宽度拖成怪值）');
// 有反馈：换边必须 toast，否则用户不知道「刚才那一下发生了换位」
ok(/toast\('AI 面板已移到'/.test(mvBody), 'D17 换边有 toast 反馈（不是静默搬走）');

// 分隔条指针事件绑定仍走 window（换边后不必重绑）
ok(/divider\.addEventListener\('pointerdown', onAiDividerDown\)/.test(REN) &&
   /window\.addEventListener\('pointermove', onAiDividerMove\)/.test(REN),
  'D18 手势挂 window（指针移出分隔条不丢；换边后无需重绑）');
ok(/window\.addEventListener\('pointercancel', onAiDividerUp\)/.test(REN),
  'D19 pointercancel 也收尾（手势被打断不留 dragging 态）');

// ============================================================
section('E. 分隔条换边');
// ============================================================
ok(/body\[data-ai-side='left'\] #ai-pane \.ai-dock-divider \{ left: auto; right: 1px; \}/.test(CSS),
  'E1 左侧位分隔条贴右缘（left:auto 必须显式写回，否则原 left:1px 仍在）');
ok(/body\[data-ai-side='left'\] #ai-pane \.ai-dock-divider::after \{ left: auto; right: 3px; \}/.test(CSS),
  'E2 竖线伪元素也换边（只改容器不改 ::after → 竖线留在左边）');
// 原规则一字未动（逐字正则门禁钉住的块，只能另起同选择器规则改）
ok(/\.ai-dock-divider \{\n  display: none;\n  position: absolute;\n  top: 0; bottom: 0; left: 1px;/.test(CSS),
  'E3 ★ 原 .ai-dock-divider 块一字未动（另起规则覆盖，不撞逐字正则门禁）');
ok(/width: 8px;\n  cursor: ew-resize;/.test(CSS), 'E4 命中区仍 8px + ew-resize（换边不改手感）');
ok(/title="拖动调整宽度（300–560）；朝反方向拖过一半宽 = 换到另一边"/.test(HTML),
  'E5 ★ 分隔条 title 写清「朝反方向拖 = 换边」（不然用户永远发现不了这个手势）');

// ============================================================
section('F. 圆角链（REQ-S06 卡片统一）');
// ============================================================
ok(/body\[data-ai-side='left'\] #shell-row > #sidebar \{ border-radius: 0; \}/.test(CSS),
  'F1 左侧位下文档树收右侧圆角（右边不再是窗口边缘）');
ok(/body\[data-ai-side='left'\] #shell-row > #ai-pane \{\s*border-left: none;[\s\S]{0,160}?\}/.test(CSS),
  'F2 左侧位下 AI 面板 border-left 收回（它不再贴窗口右缘，那条线是多余的；'
  + 'v3.15.1 起该块为多行——同块补了 border-right 与正文分界，判据改块内匹配）');
ok(/body\[data-ai-side='left'\] #shell-row > #reader-wrap \{ border-radius: var\(--shell-radius\); \}/.test(CSS),
  'F3 左侧位下正文卡显式四角圆（它吃下了窗口右缘）');
// ★ 别把 .activity-rail 的圆角再写一遍 —— L546 合体规则本就是「左两侧圆、右侧方」，重写是噪音
const railRadInSide = /\[data-ai-side='left'\][^}]*\.activity-rail[^}]*border-radius/.test(CSS);
ok(!railRadInSide, 'F4 ★ 不再重复给 .activity-rail 写圆角（合体规则已定，重写 = 日后两处打架）');
// 左侧位下 AI 面板四角全圆由统一规则提供，本段不得把它改成方角
const aiRadInSide = CSS.match(/\[data-ai-side='left'\][^}]*#ai-pane[^}]*border-radius\s*:\s*0/g) || [];
ok(aiRadInSide.length === 0, 'F5 AI 面板左侧位不被改成方角（统一规则给的四角圆保留）');

// ============================================================
section('G. 零字面色值 / reduced-motion / 唯一真源');
// ============================================================
// 取换位段（从段头注释到文件尾，本段是文件末段）
const segStart = CSS.indexOf("body[data-ai-side='right'] #shell-row > #ai-pane { order: 0; }");
const seg = CSS.slice(segStart);
ok(seg.length > 500, 'G1 换位段完整（' + seg.length + ' 字符）');
const hexHits = seg.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
ok(hexHits.length === 0, 'G2 ★ 换位段零字面色值', hexHits.length ? '命中：' + hexHits.join(',') : '');
const rgbHits = seg.match(/\brgba?\(/g) || [];
ok(rgbHits.length === 0, 'G3 换位段零 rgb()/rgba()', rgbHits.length ? '命中 ' + rgbHits.length : '');
ok(/border-radius: var\(--shell-radius\)/.test(seg), 'G4 圆角走 --shell-radius 令牌');
ok(!/--shell-gap\s*:/.test(seg), 'G5 换位段不重定义令牌（只消费，不生产）');
ok(/@media \(prefers-reduced-motion: reduce\) \{\n  body\[data-ai-side\] #shell-row > #ai-pane \{ transition: none; \}\n\}/.test(CSS),
  'G6 reduced-motion 兜底（减弱动效闸下无过渡）');
ok(/body\[data-ai-side\] #shell-row > #ai-pane \{ transition: width var\(--motion-fold\) var\(--ease-inout\); \}/.test(CSS),
  'G7 过渡只限 width（不加 transform/left 之类的位移过渡 → 换位是瞬切不晃）');
// 位置真源只能有一处：settings.aiPaneSide
ok((REN.match(/settings\.aiPaneSide\s*=/g) || []).length === 1,
  'G8 ★ settings.aiPaneSide 只有一处赋值（单一写入口 setAiPaneSide）',
  '实测 ' + (REN.match(/settings\.aiPaneSide\s*=/g) || []).length);

// ============================================================
section('H. 有牙自证');
// ============================================================
hasTeeth('H1 非法值回落 right',
  (s) => /AI_SIDE_SET\.indexOf\(s\) >= 0 \? s : 'right'/.test(fnBody(s, 'function aiPaneSideOf() {')),
  REN,
  mut(REN, "AI_SIDE_SET.indexOf(s) >= 0 ? s : 'right'", "AI_SIDE_SET.indexOf(s) >= 0 ? s : 'left'"));

hasTeeth('H2 右侧位显式写回 order:0',
  (s) => /body\[data-ai-side='right'\] #shell-row > #reader-wrap \{ order: 0; \}/.test(s),
  CSS,
  mut(CSS, "body[data-ai-side='right'] #shell-row > #reader-wrap { order: 0; }", ''));

hasTeeth('H3 左侧位 AI 在正文之前',
  (s) => {
    const a = (s.match(/body\[data-ai-side='left'\] #shell-row > #ai-pane \{ order: (\d+); \}/) || [])[1];
    const r = (s.match(/body\[data-ai-side='left'\] #shell-row > #reader-wrap \{ order: (\d+); \}/) || [])[1];
    return a != null && r != null && Number(a) < Number(r);
  },
  CSS,
  mut(CSS, "body[data-ai-side='left'] #shell-row > #ai-pane { order: 1; }",
    "body[data-ai-side='left'] #shell-row > #ai-pane { order: 3; }"));

hasTeeth('H4 侧栏两件零 order',
  (s) => (s.match(SIDE_RAIL_ORDER_RE) || []).filter((r) => /(\.activity-rail|#sidebar)/.test(r)).length === 0,
  CSS,
  mut(CSS, "body[data-ai-side='left'] #shell-row > #sidebar { border-radius: 0; }",
    "body[data-ai-side='left'] #shell-row > #sidebar { border-radius: 0; order: 1; }"));

hasTeeth('H5 阈值先夹上界再夹下界',
  (s) => /Math\.max\(AI_FLIP_MIN, Math\.min\(AI_FLIP_MAX, Math\.round\(half\)\)\)/.test(s),
  REN,
  mut(REN, 'Math.max(AI_FLIP_MIN, Math.min(AI_FLIP_MAX, Math.round(half)))',
    'Math.min(AI_FLIP_MAX, Math.max(AI_FLIP_MIN, Math.round(half)))'));

hasTeeth('H6 变宽与换边判据符号相反',
  (s) => {
    const b = fnBody(s, 'function onAiDividerMove(e) {');
    const g = (b.match(/const grow = \(side === 'left'\)\s*\?\s*([-\w]+) : ([-\w]+);/) || []);
    const f = (b.match(/const flipDir = \(side === 'left'\)\s*\?\s*([-\w]+) : ([-\w]+);/) || []);
    if (g.length < 3 || f.length < 3) return false;
    return g[1] !== f[1] && g[2] !== f[2];
  },
  REN,
  mut(REN, "const flipDir = (side === 'left') ? -dx : dx;", "const flipDir = (side === 'left') ? dx : -dx;"));

hasTeeth('H7 换边后重锚 startX',
  (s) => {
    const b = fnBody(s, 'function onAiDividerMove(e) {');
    const seg2 = between(b, "setAiPaneSide(side === 'left' ? 'right' : 'left');", 'toast(');
    return seg2.indexOf('aiDividerDrag.startX') >= 0;
  },
  REN,
  mut(REN, "    aiDividerDrag.startX = e.clientX || 0;\n    aiDividerDrag.startW = aiPaneWOf(aiDividerDrag.side); // v3.15.0：换边后重锚到新侧自己的宽度记忆\n    aiDividerDrag.last = aiDividerDrag.startW;", ''));

hasTeeth('H8 分隔条 ::after 也换边',
  (s) => /body\[data-ai-side='left'\] #ai-pane \.ai-dock-divider::after \{ left: auto; right: 3px; \}/.test(s),
  CSS,
  mut(CSS, "body[data-ai-side='left'] #ai-pane .ai-dock-divider::after { left: auto; right: 3px; }", ''));

hasTeeth('H9 启动链调用 applyAiPaneSide',
  (s) => /^\s*applyAiPaneSide\(\);/m.test(s),
  REN,
  mut(REN, '  applyAiPaneSide();', ''));

hasTeeth('H10 换位后重排图表',
  (s) => /ovResizeCharts\(\)/.test(fnBody(s, 'function setAiPaneSide(side) {')),
  REN,
  mut(REN, '  ovResizeCharts(); // 栏位换了 → 正文容器宽变了，图表要重排（与拖宽同口径）\n  return s;\n}', '  return s;\n}'));

hasTeeth('H11 单次手势只翻一次',
  (s) => /if \(!aiDividerDrag\.flipped && /.test(fnBody(s, 'function onAiDividerMove(e) {')),
  REN,
  mut(REN, 'if (!aiDividerDrag.flipped && flipDir >= aiFlipThreshold())', 'if (flipDir >= aiFlipThreshold())'));

hasTeeth('H12 阈值兜底非零',
  (s) => /const half = w \? w \/ 2 : 190;/.test(s),
  REN,
  mut(REN, 'const half = w ? w / 2 : 190;', 'const half = w ? w / 2 : 0;'));

// ============================================================
console.log('\n===== 汇总 =====');
console.log('通过 ' + pass + ' / 失败 ' + fail + ' / 有牙自证 ' + teeth + ' 处');
if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('AISIDE ALL PASS');
process.exit(0);
