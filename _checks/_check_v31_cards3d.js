/* ============================================================================
 * _check_v31_cards3d.js —— v3.1 批次四 REQ #17「卡片 3D 立体效果」专项门禁
 *
 * 用户原话：「卡片都加入 3D 效果吧，感觉 3D 效果很不错」。
 * 用户拍板（三项）：
 *   ① 范围 = 全部卡片都加（卡片墙 / 外壳四块 / 设定卡创作模式 / 其余成片卡片）
 *   ② 程度 = 两者叠加（静态立体基线 + 悬停跟指针倾斜）
 *   ③ 动效边界 = 跟随「减弱动效」开关
 *
 * 覆盖：
 *   A 令牌：单处定义、零字面色值、幅度有上限（防「3D 做过头」）
 *   B 覆盖面：用户圈定的卡片类**一个不许漏**（漏一个 = 「全部卡片」没做到）
 *   C 外壳四块：吃静态厚度但**不吃**指针倾斜（CM 命中区理由）
 *   D 闸门：reduced-motion 显式归零位移（全局闸只压时长）+ 系统侧孪生媒体查询
 *   E JS：委托监听（不逐卡绑）、只写 CSS 变量不写 style.transform、rAF 合帧、2px 短路
 *   F 不破坏既有：zen 归零、active 态内描边与 3D 阴影并存（不被覆盖）
 *   G 有牙自证 ≥ 8 处（原样 PASS / 变异 FAIL）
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
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j < 0 || j <= i) return '';
  return src.slice(i + a.length, j);
}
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

// 本批新增的 CSS 段（用 begin/end 语义标记切，不用相邻函数名）
const C3D_MARK_A = '/* ① 令牌：单处定义，组件段只引用（改幅度只改这里） */';
const C3D_MARK_B = '/* 同一条闸的系统侧孪生：用户没开开关、但系统开了 prefers-reduced-motion 时（renderer 启动会';
const SEG_SEG = between(CSS, C3D_MARK_A, C3D_MARK_B);
const SEG_TOKENS = between(CSS, C3D_MARK_A, '/* ② 公共 3D 纸面：所有卡片共用一套立体基线。');

// 本批新增的 JS 段（锚到「const C3D_SEL」到「document.addEventListener('scroll', () => {」之后）
const JS_SEG = between(REN,
  'const C3D_SEL = [',
  "}, { passive: true, capture: true });");

console.log('===== v3.1 批次四 REQ #17 卡片 3D 门禁 =====');

// ============================================================
section('A. 令牌：单处定义 + 零字面色值 + 幅度上限');
// ============================================================
ok(SEG_SEG.length > 1500, 'A0 本批 CSS 段可切片（' + SEG_SEG.length + ' 字符）');
ok(SEG_TOKENS.length > 100, 'A0b 令牌段可切片（' + SEG_TOKENS.length + ' 字符）');

// 五个令牌逐条在位
['--c3d-lift:', '--c3d-lift-hover:', '--c3d-tilt:', '--c3d-persp:', '--c3d-shade'].forEach((k) => {
  ok(SEG_TOKENS.indexOf(k) >= 0, 'A1 令牌 ' + k + ' 在 :root 段内声明');
});

// ★ 幅度上限：倾斜角 > 8deg 就晃眼（拍板「两者叠加」不等于「夸张」）
const tiltM = SEG_TOKENS.match(/--c3d-tilt:\s*([\d.]+)deg/);
ok(!!tiltM && parseFloat(tiltM[1]) > 0 && parseFloat(tiltM[1]) <= 8,
  'A2 ★ 倾斜角在 (0, 8]deg 区间（过大就晃眼，用户要的是「立体」不是「眩晕」）',
  'tilt=' + (tiltM ? tiltM[1] : 'missing'));
// 视距下限：< 300px 透视严重失真
const perspM = SEG_TOKENS.match(/--c3d-persp:\s*([\d.]+)px/);
ok(!!perspM && parseFloat(perspM[1]) >= 300,
  'A3 ★ 视距 >= 300px（低于此值透视畸变严重）', 'persp=' + (perspM ? perspM[1] : 'missing'));
// 静态上浮 <= 悬停上浮（否则悬停「沉下去」）
const l0 = SEG_TOKENS.match(/--c3d-lift:\s*([\d.]+)px/);
const l1 = SEG_TOKENS.match(/--c3d-lift-hover:\s*([\d.]+)px/);
ok(!!l0 && !!l1 && parseFloat(l0[1]) < parseFloat(l1[1]),
  'A4 ★ 静态上浮 < 悬停上浮（悬停必须是「抬起来」不是「沉下去」）',
  JSON.stringify({ lift: l0 && l0[1], hover: l1 && l1[1] }));

// ★ 零字面色值：整段不许出现 #hex / rgb() / hsl()（全走 var(--shadow) / var(--highlight) / var(--accent)）
const HEX = /#[0-9a-fA-F]{3,8}\b/g;
const RGB = /\brgba?\(/g;
const HSL = /\bhsla?\(/g;
// color-mix(...) 里用的是 var(--accent) 与 transparent，合法
ok((SEG_SEG.match(HEX) || []).length === 0,
  'A5 ★★ 本段零 #hex 字面色值（18 套主题自动跟随）', 'hits=' + (SEG_SEG.match(HEX) || []).length);
ok((SEG_SEG.match(RGB) || []).length === 0 && (SEG_SEG.match(HSL) || []).length === 0,
  'A6 ★★ 本段零 rgb()/hsl() 字面色值',
  'rgb=' + (SEG_SEG.match(RGB) || []).length + ' hsl=' + (SEG_SEG.match(HSL) || []).length);
// 阴影必须走 --shadow，受光必须走 --highlight（这是既有立体感口径）
ok(SEG_SEG.indexOf('var(--shadow)') >= 0 && SEG_SEG.indexOf('var(--highlight)') >= 0,
  'A7 阴影走 var(--shadow) / 受光走 var(--highlight)（与 #bubble 系同一语义 token）');

// ============================================================
section('B. 覆盖面：用户圈定的卡片类一个不许漏');
// ============================================================
// 用户多选「全部卡片都加」，逐类点名 —— 漏一个就是没做到「全部」
const MUST = [
  ['.studio-card', '侧栏卡片墙'],
  ['.theme-card', '主题卡'],
  ['.tpl-card', '模板卡'],
  ['.ov-card', '概览卡'],
  ['.tool-meta-card', '工具元信息卡'],
  ['.cloud-card', '云端条目卡'],
  ['.conflict-card', '冲突卡'],
  ['.sync-strategy .s-card', '同步策略卡'],
  ['.rp-card', '阅读进度卡'],
  ['.writing-item', '写作项'],
  ['.card-peek', '卡片速查浮层'],
  ['.studio-empty', '设定空态卡'],
];
// 公共纸面段 = ② 段（到 ③ 段之前）
const BASE = between(CSS, '/* ② 公共 3D 纸面：所有卡片共用一套立体基线。', '/* ★ v3.1 批次六（走查 #1 + #13 探针实锤）');
MUST.forEach(([sel, name]) => {
  ok(BASE.indexOf(sel + ',') >= 0 || BASE.indexOf(sel) >= 0,
    'B1 ' + name + '（' + sel + '）进 3D 公共纸面', BASE.indexOf(sel) >= 0 ? '' : 'MISSING');
});

// ★ 反面：不许用通配符一把梭（`* { transform: perspective... }` 会把正文、按钮全倾了）
ok(!/(^|\n)\s*\*\s*\{[^}]*perspective/.test(BASE),
  'B2 ★★ 禁止用通配符 `*` 一把梭（会把正文/按钮一起倾，正文倾了 CM 光标就偏）');

// ============================================================
section('C. 外壳四块：吃静态厚度，不吃指针倾斜');
// ============================================================
const SHELL4 = ['#shell-row > .activity-rail', '#shell-row > #sidebar', '#shell-row > #reader-wrap', '#shell-row > #ai-pane'];
// v3.1 批次六改判（走查 #1 + #13 探针实锤）：外壳四块**整体退出 3D** ——
//   ① 用户走查「活动栏和侧栏是一体的，中间不该有缝」（上浮 1px 拆出分离感）；
//   ② position:fixed 的包含块 = 带 transform 的最近祖先，#ai-pane 一旦 translate3d，
//      面板内 fixed 浮层（#ai-plus-menu）定位整体漂移（探针实测 4358 vs 2185）。
//   改判口径：C1 从「进 3D 基线」反钉成「**不进** 3D 基线」；C4 从「有 translate3d」改「transform:none」。
SHELL4.forEach((s) => {
  ok(BASE.indexOf(s) < 0, 'C1 ★★ 反钉：外壳四块**不在** 3D 公共纸面（批次六整体退出）：' + s,
    BASE.indexOf(s) >= 0 ? '仍在纸面组' : '');
});
// ⑤ 段：外壳恒 transform:none（不浮、不倾、不产生 fixed 包含块）
const SHELL_SEG = between(CSS,
  '/* ⑤ 外壳四块（合体卡片）：**整块退出 3D**',
  '/* ⑥ 减弱动效闸：');
ok(SHELL_SEG.length > 200, 'C2 ⑤ 外壳段可切片（' + SHELL_SEG.length + ' 字符）');
// 把 ⑥ 之前的注释剥掉再判（注释里逐字提到了 CodeMirror，会假红）
const shellCode = SHELL_SEG.replace(/\/\*[\s\S]*?\*\//g, '');
ok(shellCode.indexOf('rotateX(') < 0 && shellCode.indexOf('rotateY(') < 0,
  'C3 ★★★ 外壳四块的 transform **零** rotate（正文倾了 CM 光标命中区会偏离）');
ok(/transform:\s*none;/.test(shellCode) && shellCode.indexOf('translate3d') < 0,
  'C4 ★★ 外壳 transform 恒 none（含 fixed 包含块归位：面板内浮层坐标=视口坐标）');
// JS 侧也必须把它们排除在倾斜列表外
ok(JS_SEG.indexOf('#shell-row') < 0 && JS_SEG.indexOf('reader-wrap') < 0,
  'C5 ★★★ JS 倾斜选择器列表里没有外壳/正文（双保险：CSS 与 JS 都不倾正文）');
// zen 归零
ok(/body\[data-zen\] #shell-row > #reader-wrap,[\s\S]{0,120}transform:\s*none;/.test(CSS),
  'C6 ★ zen 无干扰下外壳不浮（与 REQ-S06「zen 下卡片化整体不生效」同口径）');

// ============================================================
section('D. 减弱动效闸：显式归零位移（全局闸只压时长）');
// ============================================================
const RM_SEG = between(CSS,
  '/* ⑥ 减弱动效闸：去掉「动」，保住「变」（与 §C5 既有口径一致）。',
  '/* 同一条闸的系统侧孪生：');
ok(RM_SEG.length > 400, 'D1 ⑥ 闸段可切片（' + RM_SEG.length + ' 字符）');
ok(/body\[data-reduced-motion\][^{]*\{[^}]*transform:\s*none;/.test(RM_SEG),
  'D2 ★★★ body[data-reduced-motion] 下显式 transform:none（全局闸只压 duration，不压位移）');
// D3 改判（随实现走）：本批最终不挂合成层提升提示（全仓红线 §C3 / E4），闸内自然也没有它。
//   改成反向钉：闸段内不许出现该属性 —— 谁日后给闸段加回来，这条会红。
ok(!/will-change/.test(RM_SEG),
  'D3 ★★ 闸段内不出现合成层提升提示（与 §C3/E4 红线一致：本批压根不挂）');
ok(/opacity:\s*0;/.test(RM_SEG), 'D4 ★ 闸内把高光伪元素 opacity 归 0（不扫光）');
// 系统侧孪生：@media (prefers-reduced-motion: reduce) 兜底。
// ★ 本段在文件**最末尾**（没有后置标记）→ 终点取到文末，不能编一个不存在的标记（D5/D6 第一次就是这么假红的）。
const MEDIA = between(CSS, '/* 同一条闸的系统侧孪生：', 'ZZZ_NO_SUCH_MARKER_ZZZ');
const MEDIA_SEG = MEDIA || CSS.slice(CSS.indexOf('/* 同一条闸的系统侧孪生：'));
ok(MEDIA_SEG.indexOf('@media (prefers-reduced-motion: reduce)') >= 0,
  'D5 ★★ 系统侧孪生媒体查询在位（JS 未跑到时也不先晃一下）');
// 媒体查询体内：卡片选择器组 + transform:none 必须同块出现（块级判定，不用跨行贪婪）
ok((() => {
  const i = MEDIA_SEG.indexOf('@media (prefers-reduced-motion: reduce)');
  if (i < 0) return false;
  const j = MEDIA_SEG.indexOf('\n}', i);
  const body = j > i ? MEDIA_SEG.slice(i, j) : MEDIA_SEG.slice(i);
  return body.indexOf('.studio-card') >= 0 && /transform:\s*none;/.test(body);
})(), 'D6 媒体查询块内卡片选择器 + transform:none 同块出现');
// JS 侧也短路（省掉计算）
ok(/if \(motionReduce\(\)\) return;/.test(JS_SEG),
  'D7 ★ JS 侧在 motionReduce() 时直接 return（CSS 闸 + JS 短路双保险）');

// ============================================================
section('E. JS：委托监听 / 只写变量 / rAF 合帧 / 2px 短路');
// ============================================================
ok(JS_SEG.length > 800, 'E0 JS 段可切片（' + JS_SEG.length + ' 字符）');
// 单一委托：必须在 document 上挂 pointermove
ok(/document\.addEventListener\('pointermove', c3dOnMove/.test(JS_SEG),
  'E1 ★★ 监听挂在 document 上（单一委托，不是逐卡绑定）');
ok(JS_SEG.indexOf('passive: true') >= 0, 'E2 pointermove 用 passive（滚动不卡主线程）');
// ★ 反面：不许 querySelectorAll 后逐卡 addEventListener
ok(!/querySelectorAll\(C3D_SEL\)[\s\S]{0,200}addEventListener/.test(JS_SEG),
  'E3 ★★★ 没有「遍历所有卡片逐个 addEventListener」（卡片墙每次重渲，逐卡绑必漏绑/泄漏）');
// closest 自底向上找最近一张卡
ok(/\.closest\(C3D_SEL\)/.test(JS_SEG), 'E4 用 closest(C3D_SEL) 自底向上找最近卡片');
// ★ 只写 CSS 变量，不写 style.transform / style.rotate
ok(JS_SEG.indexOf("style.setProperty('--c3d-rx'") >= 0 && JS_SEG.indexOf("style.setProperty('--c3d-ry'") >= 0,
  'E5 ★★ JS 写 --c3d-rx / --c3d-ry（CSS 是 transform 的唯一真源）');
ok(!/\.style\.transform\s*=/.test(JS_SEG) && !/\.style\.rotate\s*=/.test(JS_SEG),
  'E6 ★★★ JS 零 style.transform / style.rotate 直写（避免与 CSS 的 hover 抬起量打架）');
// rAF 合帧
ok(/requestAnimationFrame\(c3dApply\)/.test(JS_SEG), 'E7 ★ rAF 合帧（pointermove 高频不逐次重算样式）');
ok(/if \(!c3dRaf\)/.test(JS_SEG), 'E8 ★ 合帧去重（已有 rAF 在排队就不再排，否则一帧排 N 个）');
// 2px 短路
ok(Math.abs !== undefined && /Math\.abs\(e\.clientX - c3dLast\.x\) < 2/.test(JS_SEG),
  'E9 ★ 2px 短路（指针精度内的抖动不重算）');
// 离开旧卡要清变量（否则旧卡永远倾着）
ok(/if \(c3dCard\) c3dClear\(c3dCard\)/.test(JS_SEG),
  'E10 ★★★ 进入新卡前先清旧卡的变量（不清 = 旧卡永远停在最后一个角度）');
ok(/function c3dClear\(card\)[\s\S]*?removeProperty\('--c3d-rx'\)/.test(JS_SEG),
  'E11 c3dClear 逐个 removeProperty 四个变量');
// isConnected 守卫（卡片被重渲移除后 stop）
ok(/!c3dCard\.isConnected/.test(JS_SEG),
  'E12 ★ 卡片被重渲移除后 isConnected 守卫（否则对已脱离节点写样式）');
// 滚动重算
ok(/addEventListener\('scroll'[\s\S]{0,200}requestAnimationFrame\(c3dApply\)/.test(JS_SEG),
  'E13 ★ 滚动时重算（卡片位置变了，倾斜不能「粘」在旧角度）');

// ============================================================
section('F. 不破坏既有：active 内描边与 3D 阴影并存');
// ============================================================
// 原 .active 只写 inset 内线，会把 3D 外阴影整条覆盖 → 本段必须改写成「外阴影 + 内描边」并存
const ACTIVE = between(CSS, '/* ④ 选中/激活态：在 3D 基线上叠「内描边」', '/* ⑤ 外壳四块');
ok(ACTIVE.length > 100, 'F0 ④ 激活态段可切片（' + ACTIVE.length + ' 字符）');
ok(/\.theme-card\.active,[\s\S]{0,120}\.tpl-card\.active,[\s\S]{0,120}\.sync-strategy \.s-card\.active\s*\{[\s\S]*?var\(--c3d-shade\)[\s\S]*?inset 0 0 0 1px var\(--accent\)/.test(ACTIVE),
  'F1 ★★ .active 态 = 外阴影(--c3d-shade) + 内描边(accent) 并存（不覆盖 3D 阴影）');
ok(/\.theme-card\.active:hover,[\s\S]{0,200}var\(--c3d-shade-hover\)/.test(ACTIVE),
  'F2 ★ 悬停时用 hover 档阴影，同样并存内描边');
// 逐字正则门禁钉住的原块必须一字未动
ok(/\.theme-card\.active \{ border-color: var\(--accent\); box-shadow: inset 0 0 0 1px var\(--accent\); \}/.test(CSS),
  'F3 ★★ 原 .theme-card.active 声明一字未动（逐字正则门禁口径：另起同选择器规则，不改原块）');
ok(/\.tpl-card\.active \{ border-color: var\(--accent\); box-shadow: inset 0 0 0 1px var\(--accent\); \}/.test(CSS),
  'F4 ★★ 原 .tpl-card.active 声明一字未动');
ok(/\.studio-card:hover \{ border-color: var\(--accent\); background: var\(--quote-bg\); \}/.test(CSS),
  'F5 ★★ 原 .studio-card:hover 声明一字未动');
// 外壳原块（#shell-row > 四块）一字未动
ok(/box-shadow: inset 0 1px 0 var\(--highlight\);\n  overflow: hidden;\n\}/.test(CSS),
  'F6 ★★ 外壳四块原声明（inset 受光 + overflow:hidden）一字未动');
// position:relative 只补给没有 position 的那批 —— .card-peek 是 fixed，绝不能被改成 relative。
// ★★ 切片起点原本落在注释**内部**（'/* 上面这些伪元素要求宿主…'），而该注释正文里逐字写着
//   「.card-peek」—— 直接 indexOf 会命中注释文字 → 恒假红（F8 第一次就是这么红的）。
//   纪律：切片锚不从注释中间起；谓词一律先剥注释（codeOnly）。
const POS_BLOCK = between(CSS,
  '\n.studio-card,\n.theme-card,\n.tpl-card,\n.tool-meta-card,\n.cloud-card,\n.conflict-card,\n.sync-strategy .s-card,\n.rp-card,\n.writing-item { position: relative; }\n',
  '\n.studio-card:hover::after,');
// 名单本体（选择器组 + 声明），供 F8/F9 与 G9 有牙自证共用同一份切片
const POS_RULE = '\n.studio-card,\n.theme-card,\n.tpl-card,\n.tool-meta-card,\n.cloud-card,\n.conflict-card,\n.sync-strategy .s-card,\n.rp-card,\n.writing-item { position: relative; }\n';
const POS_CODE = (s) => {
  const i = s.indexOf(POS_RULE);
  if (i < 0) return '';
  return s.slice(i, i + POS_RULE.length).replace(/\/\*[\s\S]*?\*\//g, '');
};
const POSCODE = POS_CODE(CSS);
ok(POSCODE.length > 100, 'F7 定位上下文段可切片（' + POSCODE.length + ' 字符）');
ok(POSCODE.indexOf('.card-peek') < 0,
  'F8 ★★★ .card-peek 不在 position:relative 名单里（它本身是 position:fixed 浮层，改成 relative 会掉进文档流）');
ok(/\.writing-item \{ position: relative; \}/.test(POSCODE),
  'F9 .writing-item 补了 position:relative（供高光伪元素定位）');

// ============================================================
section('G. 有牙自证');
// ============================================================
hasTeeth('G1 倾斜角上限',
  (s) => {
    const seg = between(s, C3D_MARK_A, '/* ② 公共 3D 纸面：所有卡片共用一套立体基线。');
    const m = seg.match(/--c3d-tilt:\s*([\d.]+)deg/);
    return !!m && parseFloat(m[1]) <= 8;
  },
  CSS,
  mut(CSS, '--c3d-tilt: 5deg;', '--c3d-tilt: 24deg;'));

hasTeeth('G2 零字面色值',
  (s) => {
    const seg = between(s, C3D_MARK_A, C3D_MARK_B);
    return (seg.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length === 0;
  },
  CSS,
  mut(CSS, '--c3d-shade: 0 1px 2px var(--shadow)', '--c3d-shade: 0 1px 2px #000000'));

hasTeeth('G3 卡片墙覆盖',
  (s) => {
    const base = between(s, '/* ② 公共 3D 纸面：所有卡片共用一套立体基线。', '/* ★ v3.1 批次六（走查 #1 + #13 探针实锤）');
    return base.indexOf('.studio-card') >= 0;
  },
  CSS,
  mut(CSS, '.studio-card,\n.theme-card,\n.tpl-card,\n.ov-card,\n.tool-meta-card,\n.cloud-card,\n.conflict-card,\n.sync-strategy .s-card,\n.rp-card,\n.writing-item,\n.card-peek,\n.studio-empty {', '.theme-card,\n.tpl-card,\n.ov-card,\n.tool-meta-card,\n.cloud-card,\n.conflict-card,\n.sync-strategy .s-card,\n.rp-card,\n.writing-item,\n.card-peek,\n.studio-empty,'));

hasTeeth('G4 外壳恒 none（退出 3D，批次六）',
  (s) => {
    const seg = between(s, '/* ⑤ 外壳四块（合体卡片）：**整块退出 3D**', '/* ⑥ 减弱动效闸：');
    const code = seg.replace(/\/\*[\s\S]*?\*\//g, '');
    return code.indexOf('rotateX(') < 0 && code.indexOf('rotateY(') < 0 && /transform:\s*none;/.test(code);
  },
  CSS,
  // ★ 变异把段内**所有** transform:none 改回 translate3d（含 fixed 包含块 bug 的老写法）→ 必须翻红。
  //   只换单块不够：其余三块的 none 仍会让谓词为真、牙变死（本次实测）。
  mut(CSS, "transform: none;", "transform: perspective(var(--c3d-persp)) translate3d(0, calc(-1 * var(--c3d-lift)), 0)"));

hasTeeth('G5 减弱动效显式归零',
  (s) => {
    const seg = between(s, '/* ⑥ 减弱动效闸：去掉「动」，保住「变」（与 §C5 既有口径一致）。', '/* 同一条闸的系统侧孪生：');
    return /body\[data-reduced-motion\][^{]*\{[^}]*transform:\s*none;/.test(seg);
  },
  CSS,
  // ★ 变异选「把归零改成有位移」而不是「删几条选择器」—— 后者会让 .studio-card 仍在 :hover 子组里存活，牙变死。
  // ★ 锚必须与源码逐字一致：去掉 will-change 后旧锚已失效，mut 空转 → 牙再次变死（G5 第二次就是这么红的）。
  mut(CSS, '  transform: none;\n}\nbody[data-reduced-motion] .studio-card:hover::after,', '  transform: translateY(-1px);\n}\nbody[data-reduced-motion] .studio-card:hover::after,'));

hasTeeth('G6 委托监听在 document 上',
  (s) => /document\.addEventListener\('pointermove', c3dOnMove/.test(s),
  REN,
  mut(REN, "document.addEventListener('pointermove', c3dOnMove, { passive: true });", "element.addEventListener('pointermove', c3dOnMove, { passive: true });"));

hasTeeth('G7 JS 零 style.transform 直写',
  (s) => {
    const seg = between(s, 'const C3D_SEL = [', "}, { passive: true, capture: true });");
    return !/\.style\.transform\s*=/.test(seg) && !/\.style\.rotate\s*=/.test(seg);
  },
  REN,
  mut(REN, "  c3dCard.style.setProperty('--c3d-rx', rx.toFixed(2) + 'deg');", "  c3dCard.style.transform = 'none';"));

hasTeeth('G8 进新卡前清旧卡',
  (s) => {
    const seg = between(s, 'const C3D_SEL = [', "}, { passive: true, capture: true });");
    return /if \(c3dCard\) c3dClear\(c3dCard\)/.test(seg);
  },
  REN,
  mut(REN, '    if (c3dCard) c3dClear(c3dCard); // 离开旧卡：清掉变量 → 回静态基线', ''));

hasTeeth('G9 .card-peek 不得进 relative 名单',
  (s) => {
    const i = s.indexOf(POS_RULE);
    if (i < 0) return false;
    return s.slice(i, i + POS_RULE.length).replace(/\/\*[\s\S]*?\*\//g, '').indexOf('.card-peek') < 0;
  },
  CSS,
  mut(CSS, '.rp-card,\n.writing-item { position: relative; }', '.rp-card,\n.writing-item,\n.card-peek { position: relative; }'));

hasTeeth('G10 禁止通配符一把梭',
  (s) => {
    const base = between(s, '/* ② 公共 3D 纸面：所有卡片共用一套立体基线。', '/* ★ v3.1 批次六（走查 #1 + #13 探针实锤）');
    return !/(^|\n)\s*\*\s*\{[^}]*perspective/.test(base);
  },
  CSS,
  // ★ 变异必须落在**切片区间内**：原先把 * 规则插在标记注释之前，切片从注释之后起 → 变异看不见 → 牙死。
  //   改成挂在 ② 段内部的第一条规则之前（切片起点之后）。
  mut(CSS, '.studio-card,\n.theme-card,\n.tpl-card,\n.ov-card,\n.tool-meta-card,\n.cloud-card,\n.conflict-card,\n.sync-strategy .s-card,\n.rp-card,\n.writing-item,\n.card-peek,\n.studio-empty {', '* { transform: perspective(600px) rotateX(2deg); }\n.studio-card,\n.theme-card,\n.tpl-card,\n.ov-card,\n.tool-meta-card,\n.cloud-card,\n.conflict-card,\n.sync-strategy .s-card,\n.rp-card,\n.writing-item,\n.card-peek,\n.studio-empty {'));

// ============================================================
console.log('\n===== 汇总 =====');
console.log('通过 ' + pass + ' / 失败 ' + fail + ' / 有牙自证 ' + teeth + ' 处');
if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('CARDS3D ALL PASS');
process.exit(0);
