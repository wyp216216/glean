/* ============================================================================
 * _check_v216_doccard.js —— v2.16 M3-b「264px 轻卡片列 + 组头分层 + 悬停「✦ 问 AI」」专项门禁
 *
 * 覆盖（派单稿 §3/§4/§5）：
 *   A 侧栏宽 320 → 264：:root --sidebar-w: 264px + body.sidebar-collapsed #sidebar { margin-left:-264px }
 *     （两处硬编码同步；_check_v211:519 / _check_v216_rail:248 已逐字对应更新并留痕）
 *   B 组头分层：header.className = 'type-header card-group'（.type-header 保留，叠加 .card-group）；
 *     caret（▾/▸ 折叠）/ cnt（计数）/ add（＋ 复用 #btn-new-file）为追加子节点；
 *     ★ 首段 textContent 仍写 g.label（不夺首段 —— _check_v29:1070 的组头文本断言依赖 label 打头）
 *   C 卡片本体未改名：**无 .doc-card**；首个 .item { 仍是 v2.8 骨架（padding 12px 14px / 圆角 10px）；
 *     .item::before 仍不存在（派单稿 §1 三条硬裁定的机器锚）
 *   D 悬停「✦ 问 AI」：renderer 建 <button class="askai">，点击 = askAiAboutDoc（复用 aiRefs + openAiPane，
 *     不新造通道 / 不加 IPC）；CSS 默认 opacity:0（+ pointer-events:none），hover / .active / :focus-within 浮现
 *   E CSS 段（M3-b 块）：零字面色值 / 只用 10/11/12/13/15px 字号档 / 不引入 will-change /
 *     不直接过渡 box-shadow（全局红线）
 *   G ★ 有牙自证（多处，原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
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
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return src.slice(i, j < 0 ? src.length : j);
}

const R = readSrc('renderer.js');
const S = readSrc('styles.css');
// 判据只看「声明」不看「注释」——留痕注释里出现的 .doc-card / 10.5px 等属正当记录
const jsNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');

// M3-b 样式段（起止哨兵之间）
const SEG = sliceBetween(S, 'v2.16 M3-b：264px 轻卡片列', '/v2.16 M3-b =====');
const SEGNC = cssNC(SEG);

// ============================================================================
section('A. 侧栏宽（V3.6 R1 对账：264 → 320 标准档 + 变量化整收）');
// ============================================================================
// V3.6 R1（2026-10-23 苹果系视觉改版，设计风格方案 §1.1 + 差异表 D-4 裁决）：
//   标准档 320px（384 宽档走 body[data-sidebar-w='384']）；margin-left 硬编码
//   变量化为 calc(-1 * var(--sidebar-w))，清「双改坑」——原 A2 的 -264px 逐字锚退役。
ok(/:root \{ --sidebar-w: 320px; \}/.test(S), 'A1 ★ :root --sidebar-w = 320px（V3.6 R1 苹果系大气化标准档）');
ok(/body\.sidebar-collapsed #sidebar \{ margin-left: calc\(-1 \* var\(--sidebar-w\)\); \}/.test(S),
  'A2 ★ 整收 margin-left 已变量化 calc(-1 * var(--sidebar-w))（D-4：双改坑清除）');
ok(!/margin-left:\s*-(?:264|320|384)px/.test(cssNC(S)), 'A3 ★ 全仓无残留字面负宽（剥注释后；注释留痕不算）');
ok(!/:root \{ --sidebar-w: 264px; \}/.test(S), 'A4 旧值 264px 已不存');
ok(/body\[data-sidebar-w='384'\] \{ --sidebar-w: 384px; \}/.test(S), 'A5 ★ 384 宽档选择器在位（V3.6 R1）');
hasTeeth('A1 320px',
  (src) => /:root \{ --sidebar-w: 320px; \}/.test(src),
  S, S.replace(':root { --sidebar-w: 320px; }', ':root { --sidebar-w: 264px; }'));
hasTeeth('A2 calc 变量化',
  (src) => /body\.sidebar-collapsed #sidebar \{ margin-left: calc\(-1 \* var\(--sidebar-w\)\); \}/.test(src),
  S, S.replace('body.sidebar-collapsed #sidebar { margin-left: calc(-1 * var(--sidebar-w)); }',
    'body.sidebar-collapsed #sidebar { margin-left: -264px; }'));

// ============================================================================
section('B. 组头分层：type-header + card-group（caret/cnt/add 追加，不夺首段）');
// ============================================================================
const HEAD = sliceBetween(R, "const header = document.createElement('div');", 'listEl.appendChild(header);');
ok(/header\.className = 'type-header card-group';/.test(HEAD),
  'B1 ★ 组头 className = 「type-header card-group」（.type-header 保留 → _check_v29:1070 组头文本断言仍成立）');
ok(/header\.textContent = g\.label;/.test(HEAD),
  'B2 ★ 首段 textContent = g.label（不夺首段；label 打头 → 门禁 indexOf 断言不破）');
ok(/caret\.className = 'caret';/.test(HEAD) && /caret\.textContent = collapsed \? '▸' : '▾';/.test(HEAD),
  'B3 caret（▾/▸）——折叠态显 ▸');
ok(/cnt\.className = 'cnt';/.test(HEAD) && /cnt\.textContent = String\(g\.items\.length\);/.test(HEAD),
  'B4 cnt = 该组条数');
ok(/add\.className = 'add';/.test(HEAD) && /add\.textContent = '＋';/.test(HEAD),
  'B5 add（＋）——组内新建入口');
ok(/caret\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); toggleGroup\(gk\); \}\);/.test(HEAD),
  'B6 caret 点击 → toggleGroup(gk)（折叠/展开该组）');
ok(/add\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); newFileInGroup\(\); \}\);/.test(HEAD),
  'B7 add 点击 → newFileInGroup()（复用既有新建入口）');
ok((jsNC(R).match(/listGroupHeader/g) || []).length === 1,
  'B8 ★ listGroupHeader() 零调用点（计数移入独立 .cnt —— 剥注释后全仓仅剩 1 处定义、无调用）',
  'n=' + (jsNC(R).match(/listGroupHeader/g) || []).length);
hasTeeth('B8 零调用点',
  (src) => (jsNC(src).match(/listGroupHeader/g) || []).length === 1,
  R, R.replace('header.textContent = g.label;', 'header.textContent = listGroupHeader(g.label, g.items.length);'));
hasTeeth('B1 card-group 叠加',
  (src) => /header\.className = 'type-header card-group';/.test(src),
  R, R.replace("header.className = 'type-header card-group';", "header.className = 'type-header';"));
hasTeeth('B2 首段 label',
  (src) => /header\.textContent = g\.label;/.test(src),
  R, R.replace('header.textContent = g.label;', 'header.textContent = listGroupHeader(g.label, g.items.length);'));
hasTeeth('B7 add 复用新建',
  (src) => /add\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); newFileInGroup\(\); \}\);/.test(src),
  R, R.replace("add.addEventListener('click', (e) => { e.stopPropagation(); newFileInGroup(); });",
    "add.addEventListener('click', (e) => { e.stopPropagation(); });"));

// ============================================================================
section('C. 卡片本体未改名（.doc-card 不存在）+ .item 骨架/圆角原样 + ::before 不存在');
// ============================================================================
ok(!/\.doc-card\b/.test(cssNC(S)) && !/\.doc-card\b/.test(jsNC(R)),
  'C1 ★ 无 .doc-card（派单稿 §1①：卡片类名仍用 .item，不照抄设计稿改名；剥注释后零命中）');
ok(!/\bdoc-card\b/.test(cssNC(S)) && !/\bdoc-card\b/.test(jsNC(R)), 'C2 连裸 doc-card 字面也不存在');
ok(/\.item \{[^}]*padding:\s*12px 16px;[^}]*border-radius:\s*10px;[^}]*background:\s*var\(--bg\);[^}]*border:\s*1px solid var\(--line\);/.test(S),
  'C3 ★ 首个 .item { 卡片骨架（V3.6 R1 对账：padding 12px 16px / 圆角 10px 保持）');
ok(!/(?:^|\n)[ \t]*\.item::before\s*\{/.test(cssNC(S))
  && !/(?:^|\n)[ \t]*\.item:hover::before\s*\{/.test(cssNC(S)),
  'C4 ★ .item::before 仍不存在（派单稿 §1 铁律：竖条走 inset box-shadow，禁 ::before）');
ok(SEGNC.indexOf('.item::before') < 0, 'C5 M3-b 段自身不引入 .item::before');
hasTeeth('C1 无 .doc-card',
  (src) => !/\.doc-card\b/.test(cssNC(src)),
  S, S + '\n.doc-card { border-radius: 8px; }\n');
hasTeeth('C3 .item 圆角 10px',
  (src) => /\.item \{[^}]*border-radius:\s*10px;/.test(src),
  S, S.replace(/(\.item \{[^}]*?)border-radius:\s*10px;/, '$1border-radius: 8px;'));
hasTeeth('C4 .item::before 不存在',
  (src) => !/(?:^|\n)[ \t]*\.item::before\s*\{/.test(cssNC(src)),
  S, S + '\n.item::before { content: ""; }\n');

// ============================================================================
section('D. 悬停「✦ 问 AI」：<button class="askai"> + 复用 AI 打开路径 + 浮现规则');
// ============================================================================
const ASK = sliceBetween(R, "const ask = document.createElement('button');", 'div.appendChild(ask);');
const ASKCSS = sliceBetween(S, '.item .askai {', '.item:hover .askai');
ok(/const ask = document\.createElement\('button'\);/.test(ASK), 'D1 ★ 用 <button>（与 .doc-dot 同纪律，非 div@click）');
ok(/ask\.className = 'askai';/.test(ASK) && /ask\.textContent = '✦ 问 AI';/.test(ASK),
  'D2 askai 类名 + 文案「✦ 问 AI」');
ok(/ask\.addEventListener\('click', \(e\) => \{ e\.preventDefault\(\); e\.stopPropagation\(\); askAiAboutDoc\(it\); \}\);/.test(ASK),
  'D3 ★ askai 点击 → askAiAboutDoc(it)（stopPropagation：不误触卡片打开文档）');
const ASKF = sliceBetween(R, 'function askAiAboutDoc(it) {', '\n}');
ok(ASKF.length > 50 && /if \(!aiReady\(\)\)/.test(ASKF), 'D4 askAiAboutDoc 前置 aiReady 判定（未配置 → 引导设置）');
ok(/aiRefs\.push\(\{ kind: 'library', rel: it\.file,/.test(ASKF),
  'D5 ★ 以该文档为上下文 = 复用 v2.10 C 的引用 chips（aiRefs.push library rel）—— 不新造通道');
ok(/renderAiRefsRow\(\);/.test(ASKF) && /openAiPane\(\);/.test(ASKF),
  'D6 ★ 收口 = renderAiRefsRow() + openAiPane()（既有函数；不新增 IPC）');
ok(/\.item \.askai \{[\s\S]{0,600}?opacity:\s*0;/.test(cssNC(S)),
  'D7 ★ 默认隐藏（.item .askai opacity:0）');
ok(/\.item \.askai \{[\s\S]{0,600}?pointer-events:\s*none;/.test(cssNC(S)),
  'D8 ★ 默认不可点（pointer-events:none —— 防隐形按钮误触打开 AI，本稿补强）');
ok(/\.item:hover \.askai,[\s\S]{0,120}?\{[^}]*opacity:\s*1/.test(cssNC(S)),
  'D9 ★ hover 浮现（.item:hover .askai → opacity:1）');
ok(/\.item\.active \.askai[\s\S]{0,120}?\{[^}]*opacity:\s*1/.test(cssNC(S)),
  'D10 ★ 当前卡浮现（.item.active .askai → opacity:1）');
ok(/\.item:focus-within \.askai[\s\S]{0,160}?\{[^}]*pointer-events:\s*auto/.test(cssNC(S)),
  'D11 键盘聚焦浮现（.item:focus-within .askai；a11y 补强）');
hasTeeth('D5 复用 aiRefs',
  (src) => /aiRefs\.push\(\{ kind: 'library', rel: it\.file,/.test(src),
  R, R.replace(/aiRefs\.push\(\{ kind: 'library', rel: it\.file,[^\n]*\n/, ''));
hasTeeth('D6 openAiPane 收口',
  (src) => /function askAiAboutDoc\(it\) \{[\s\S]{0,400}?openAiPane\(\);/.test(src),
  R, R.replace('  renderAiRefsRow();\n  openAiPane();', '  renderAiRefsRow();'));
hasTeeth('D7 askai 默认隐藏',
  (src) => /\.item \.askai \{[\s\S]{0,600}?opacity:\s*0;/.test(cssNC(src)),
  // ★ v2.18 T4 共锚修（T4 批实测）：原锚 `'  opacity: 0;\n  pointer-events: none;'` 是**多行裸值串**，
  //   在 T4 新增 `.item .pinbtn`（同款范式、位置更靠前）后 `String.replace` 只替首处 → 替到了 pinbtn →
  //   本牙变异变 no-op（pristine===mutated）→ 假红。改锚为**askai 独有**的跨行片段
  //   （`opacity: 0;` + 紧邻 `pointer-events: none;` + `transform: translateY(3px);`，pinbtn 无 transform 段）。
  S, S.replace('  opacity: 0;\n  pointer-events: none;\n  transform: translateY(3px);',
    '  opacity: 1;\n  pointer-events: none;\n  transform: translateY(3px);'));
hasTeeth('D9 hover 浮现',
  (src) => /\.item:hover \.askai,[\s\S]{0,120}?\{[^}]*opacity:\s*1/.test(cssNC(src)),
  S, S.replace('.item:hover .askai,\n.item.active .askai,\n.item:focus-within .askai { opacity: 1;', '.item:hover .askai,\n.item.active .askai,\n.item:focus-within .askai { opacity: 0;'));

// ============================================================================
section('E. M3-b CSS 段：零字面色值 / 只用字号档 / 无 will-change / 不直接过渡 box-shadow');
// ============================================================================
ok(SEG.length > 400, 'E1 找到 M3-b 样式段（起止哨兵齐备）', 'len=' + SEG.length);
ok(!/#[0-9a-fA-F]{3,8}\b/.test(SEGNC) && !/\brgba?\(/.test(SEGNC),
  'E2 ★ M3-b 段零字面色值（全走变量表）', 'clean');
{
  const sizes = (SEGNC.match(/font-size:\s*([\d.]+)px/g) || [])
    .map((s) => parseFloat(s.replace(/[^\d.]/g, '')));
  const bad = sizes.filter((n) => [10, 11, 12, 13, 15].indexOf(n) < 0);
  ok(bad.length === 0, 'E3 ★ M3-b 段只用品目字号档 10/11/12/13/15px（设计稿 9/10.5px 已收口）',
    'sizes=' + JSON.stringify(sizes) + (bad.length ? ' bad=' + JSON.stringify(bad) : ''));
}
ok(!/will-change/.test(cssNC(S)), 'E4 ★ 全仓无 will-change（列表条数多，挂它会为每条升层）');
ok(!/transition\s*:[^;}]*box-shadow/.test(cssNC(S)),
  'E5 ★ 不直接过渡 box-shadow（阴影走 ::after / 静态 shadow；全仓红线）');
ok(!/(?:transition|animation)\s*:[^;}]*\b(?:width|height|padding|margin|border-width|filter)\b/.test(SEGNC),
  'E6 M3-b 段不动画 width/height/padding/margin/border-width/filter（只动 opacity/transform）');
hasTeeth('E2 M3-b 段零字面色值',
  (src) => {
    const z = sliceBetween(src, 'v2.16 M3-b：264px 轻卡片列', '/v2.16 M3-b =====');
    return z.length > 0 && !/#[0-9a-fA-F]{3,8}\b/.test(cssNC(z)) && !/\brgba?\(/.test(cssNC(z));
  },
  S, S.replace('.card-group {\n  display: flex;', '.card-group {\n  color: #333;\n  display: flex;'));
hasTeeth('E3 字号档',
  (src) => {
    const z = sliceBetween(src, 'v2.16 M3-b：264px 轻卡片列', '/v2.16 M3-b =====');
    const sz = (cssNC(z).match(/font-size:\s*([\d.]+)px/g) || []).map((s) => parseFloat(s.replace(/[^\d.]/g, '')));
    return sz.length > 0 && sz.every((n) => [10, 11, 12, 13, 15].indexOf(n) >= 0);
  },
  S, S.replace('.card-group .caret {\n  font-size: 10px;', '.card-group .caret {\n  font-size: 9px;'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M3-b 轻卡片列门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
