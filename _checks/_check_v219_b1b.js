/* ============================================================================
 * _check_v219_b1b.js —— v2.19 B-批2 · B1「四类内容视图与文档标签解绑」专项门禁
 *
 * 目标形态（team-lead 裁定 (B)=复用现有 pane + 预置 view；方案③ 四标签 + types 整族退役）：
 *   rail 11 标签，顺序精确 = docs / recent / search / diary / note / meeting / todo /
 *                   project / task / meetings / ai（批 7c：8 → 11，工作族三标签相邻、ai 收尾）
 *     （v2.19.1 #6 起：recent 自第 7 位提到 docs 之后；原 docs/search/…/recent/ai 口径已随实现搬家）
 *   `types` 整族退役：标签 + #type-pane + #type-dock + .type-row 中间层全部取消
 *   每类新标签 = 进 docs 档（T1 内容可见）+ 预置 view = key（不新建 pane）
 *   老配置 settings.sideTab === 'types' → 必回落 'docs'（防开机白屏）
 *
 * 覆盖：
 *   A  RAIL_TABS = 11 项 + 顺序精确 + 'types' 零残留
 *   B  applySideTab() 11 路分发（四类内容标签走 enterTypeView；工作族三档各自一路，不碰 currentType）
 *   C  #type-pane / #type-dock / .type-row / side-tab-types 零残留（反向钉，锚唯一字面量）
 *   D  sideTab 'types' 归一 → 'docs'（白名单演算）
 *   E  ★ 丢能力清单替身正向钉 ×5（四类入口 / ＋新建 / 右键改路径 / 计数徽标 / ⚲绑定入口）
 *   F  #type-ops 操作条落点与显隐
 *   G  .type-row / typeDockEl 退役
 *   Z  有牙自证（原样 PASS / 变异 FAIL，repAll 全局替换）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_b1b.js）。
 *   切片一律用 X_BEGIN / X_END 块注释标记区（标记独立整行、说明移下一行）。
 *   反向钉禁裸词 types —— 锚具名常量 / id 字面量 / 唯一形态正则。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
// HTML 版 codeOnly：再剥 <!-- --> 注释（反向钉只看真实 DOM，注释里的历史说明不算残留）
const htmlCode = (s) => codeOnly(s).replace(/<!--[\s\S]*?-->/g, '');
function sliceMark(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i);
  if (j < 0) return '';
  return src.slice(i, j + end.length);
}

const H = readSrc('index.html');
const R = readSrc('renderer.js');
const S = readSrc('styles.css');

const B_RAIL = '/* V219_B1B_RAILTABS_BEGIN */';
const E_RAIL = '/* V219_B1B_RAILTABS_END */';
const B_STAB = '/* V219_B1B_SIDETAB_BEGIN */';
const E_STAB = '/* V219_B1B_SIDETAB_END */';
const B_OPS = '/* V219_B1B_OPS_BEGIN */';
const E_OPS = '/* V219_B1B_OPS_END */';

// 目标标签顺序（唯一真源）
// ★ 批 7c（REQ-2307）口径迁移：8 → 11。新三项 project/task/meetings 紧跟 todo、ai 收尾
//   （裁决 B：工作族三标签相邻，ai 永远最后 —— 顺序即契约）。既有 8 项相对次序一字未动。
//   ★ 为什么不复用既有 meeting：meeting 是「四类内容视图」之一的文档类型（会议周报），
//     工作族入口必须是独立 id，否则两种语义挤一个标签，门禁与用户都分不清（裁决 A）。
// v2.19.1 #6：recent 自第 7 位提到 docs 之后（「最近」与「文档」同属按时间找文档，相邻才顺手）。
//   原顺序 docs/search/diary/note/meeting/todo/recent/ai 已退役 —— 断言随实现搬家，本数组只收紧、不放松。
// v3.1 批次六（走查 #4）：11 → 12（studio 收尾）
// v3.5 #3：excerpt（摘书工作台）紧跟 note —— 摘书是摘抄的聚合台，两者在池里必须相邻
// v3.10（迭代 #2）：note 标签退役（合并进 excerpt）→ 顺序表删 note，池 14 → 13
const ORDER = ['docs', 'doclist', 'recent', 'search', 'diary', 'excerpt', 'meeting', 'todo',
  'project', 'task', 'meetings', 'ai', 'studio'];
const TABS_IN = (region) => (region.match(/\{\s*id:\s*'([a-z]+)'/g) || [])
  .map((m) => (m.match(/'([a-z]+)'/) || [])[1]);

console.log('===== v2.19 B批2 门禁：B1 四类内容视图与文档标签解绑 =====');

/* ==========================================================================
 * A. RAIL_TABS = 11 项 + 顺序精确
 * ========================================================================== */
section('A. RAIL_TABS 13 项 + 顺序精确 = …note/excerpt/meeting…（批 7c + 批次六 + v3.5 口径）');
{
  const reg = sliceMark(R, B_RAIL, E_RAIL);
  ok(reg.length > 0, 'A0 RAIL_TABS 标记区存在（V219_B1B_RAILTABS_BEGIN/END）');
  const ids = TABS_IN(reg);
  ok(ids.length === 13, 'A1 ★ RAIL_TABS 恰 12 项（批 7c：11；批次六 +studio；v3.5 +excerpt；v3.10 删 note）', 'n=' + ids.length + ' → ' + ids.join(','));
  ok(ids.join(',') === ORDER.join(','), 'A2 ★ 顺序精确匹配（…todo/project/task/meetings/ai/studio；studio 收尾）', ids.join(','));
  ok(!ids.includes('types'), 'A3 ★ 反向：RAIL_TABS 不含 types（退役整族）');
}

/* ==========================================================================
 * B. applySideTab() 11 路分发
 * ========================================================================== */
section('B. applySideTab() 13 路分发（批 7c：8 → 11 → 批次六 12 → v3.5 13）');
{
  const reg = sliceMark(R, B_STAB, E_STAB);
  ok(reg.length > 0, 'B0 applySideTab 分发标记区存在（V219_B1B_SIDETAB_BEGIN/END）');
  const cases = (reg.match(/case\s+'[a-z]+'/g) || []);
  // v3.1 批次六（走查 #4）：11 → 12（+case 'studio'）
  ok(cases.length === 13, 'B1 ★ applySideTab 分支数 = 12（批 7c：11；批次六 +studio；v3.5 +excerpt；v3.10 删 note）', 'n=' + cases.length + ' → ' + cases.join(','));
  const cn = codeOnly(reg);
  // v3.10（迭代 #2）：note 的 case 已退役（合并进 excerpt）→ 四类里只剩 diary/meeting/todo 三路
  ok(/case\s+'diary'/.test(cn) && /case\s+'meeting'/.test(cn) && /case\s+'todo'/.test(cn),
    'B2 ★ 三类各自一路（diary/meeting/todo；note 已并入 excerpt）');
  ok(/enterTypeView\(\s*settings\.sideTab\s*\)/.test(cn), 'B3 ★ 四类分支内部走 enterTypeView(settings.sideTab)（唯一入口）');
  ok(!/'types'/.test(reg), 'B4 ★ 反向：分发区零 \'types\' 分支');
}

/* ==========================================================================
 * C. types 整族零残留（反向钉；锚唯一字面量，禁裸词）
 * ========================================================================== */
section('C. #type-pane / #type-dock / .type-row / side-tab-types 零残留');
{
  const HNC = htmlCode(H), RNC = codeOnly(R), SNC = codeOnly(S);
  ok(!/id="type-pane"/.test(HNC), 'C1 ★ index.html 零 id="type-pane"');
  ok(!/id="type-dock"/.test(HNC), 'C2 ★ index.html 零 id="type-dock"');
  ok(!/el\('type-pane'\)/.test(RNC) && !/el\('type-dock'\)/.test(RNC), 'C3 ★ renderer.js 零 el(\'type-pane\')/el(\'type-dock\')');
  ok(!/typeDockEl/.test(RNC) && !/typePaneEl/.test(RNC), 'C4 ★ renderer.js 零 typeDockEl/typePaneEl 引用');
  ok(!/#type-pane/.test(SNC) && !/#type-dock/.test(SNC), 'C5 ★ styles.css 零 #type-pane / #type-dock 选择器');
  ok(!/\.type-dock\b/.test(SNC) && !/\.type-row\b/.test(SNC) && !/\.type-dock-head\b/.test(SNC),
    'C6 ★ styles.css 零 .type-dock / .type-row / .type-dock-head 规则');
  ok(!/side-tab-types/.test(SNC) && !/side-tab-types/.test(RNC), 'C7 ★ side-tab-types 档位已整族退役（CSS + renderer 零残留）');
  ok(!/'type-row'/.test(RNC), 'C8 ★ renderer.js 零 \'type-row\' 字面量');
}

/* ==========================================================================
 * D. sideTab 'types' 归一 → 'docs'
 * ========================================================================== */
section('D. 旧配置 settings.sideTab === \'types\' 归一化 → docs');
{
  const NORM = "if (!RAIL_TABS.some((t) => t.id === settings.sideTab)) settings.sideTab = 'docs';";
  ok(R.indexOf(NORM) >= 0, 'D1 ★ 白名单归一语句在场（与 rail 门禁同源精确串）');
  // 静态演算：用源码里的真实 RAIL_TABS id 集代入白名单判定
  const ids = TABS_IN(sliceMark(R, B_RAIL, E_RAIL));
  const norm = (v) => (ids.indexOf(v) >= 0 ? v : 'docs');
  ok(norm('types') === 'docs', 'D2 ★ 演算：sideTab=\'types\' 不在白名单 → 落 \'docs\'', 'norm(types)=' + norm('types'));
  ok(norm('diary') === 'diary' && norm('ai') === 'ai', 'D3 演算：合法值原样保留（diary/ai）');
}

/* ==========================================================================
 * E. 丢能力清单替身正向钉 ×5
 * ========================================================================== */
section('E. ★ 能力替身：原 5 项能力各有承接（无替代条数 = 0）');
{
  const ops = sliceMark(R, B_OPS, E_OPS);
  ok(ops.length > 0, 'E0 #type-ops 渲染函数标记区存在（V219_B1B_OPS_BEGIN/END）');
  const opsNc = codeOnly(ops);
  // 能力 1：四类入口 + 进类型视图（新 rail 标签 → enterTypeView）
  ok(new RegExp("id: 'diary'").test(R) && /enterTypeView\(\s*settings\.sideTab\s*\)/.test(codeOnly(R)),
    'E1 ★ 能力1：四类入口由新 rail 标签承接（diary 标签 + applySideTab→enterTypeView）');
  // 能力 2：＋新建（该类模板 + 归档到绑定路径）
  ok(/newFile\(\s*''\s*,\s*\{\s*typeKey:/.test(opsNc), 'E2 ★ 能力2：＋新建承接到 #type-ops（newFile(\'\', { typeKey })）');
  // 能力 3：右键改归档路径
  ok(/editTypePath\(/.test(opsNc), 'E3 ★ 能力3：右键改归档路径承接到 #type-ops（editTypePath）');
  // 能力 4：计数徽标（按各自绑定目录统计）—— 分两处：渲染初值在 renderTypeOps，绑定态回写在 paintWorkbenchInPlace
  ok(/ct\.className\s*=\s*'tc'/.test(opsNc) && /countOf\(/.test(opsNc),
    'E4 ★ 能力4：计数徽标承接到 #type-ops（.tc 初值 = 匹配集计数）');
  ok(/workbenchBadgeOf\(key\)/.test(codeOnly(R)) && /classList\.toggle\('wb-has'/.test(codeOnly(R)),
    'E4c ★ 能力4：徽标就地回写（paintWorkbenchInPlace：workbenchBadgeOf + .wb-has）');
  ok(/\.type-ops-row \.tc\.wb-has/.test(codeOnly(S)), 'E4b ★ 能力4：CSS 保留 .type-ops-row .tc.wb-has（有值强调）');
  // 能力 5：⚲ 工作台绑定面板入口（v3.7 起已从 #side-tools 移除；入口改由类型操作条「更改路径」承接）
  ok(!/id="btn-type-bind"/.test(htmlCode(H)), 'E5 ★ v3.7：⚲ 工作台绑定钮已从 #side-tools 移除（零残留）');
  ok(!/V219_B1B_BIND_BEGIN/.test(R) && /function editTypePath\(key\)/.test(R) && /openWorkbenchBindPanel\(key\)/.test(R),
    'E5b ★ v3.7：绑定钮接线块已移除；能力5 入口改由 editTypePath→openWorkbenchBindPanel(key) 承接（功能零丢失）');
}

/* ==========================================================================
 * F. #type-ops 操作条落点与显隐
 * ========================================================================== */
section('F. #type-ops 操作条：`.sidebar-head` 内、#side-tools 之后、随 view 显隐');
{
  const HNC = htmlCode(H);
  ok(/id="type-ops"/.test(HNC), 'F1 index.html 有 #type-ops 操作条容器');
  ok(/<div id="type-ops" class="type-ops hidden">/.test(H), 'F2 ★ #type-ops 带 hidden 初值（防 FOUC / 防默认可见回归）');
  ok(HNC.indexOf('id="side-tools"') >= 0 && HNC.indexOf('id="type-ops"') > HNC.indexOf('id="side-tools"'),
    'F3 ★ 落点：#type-ops 在 #side-tools 之后（同 .sidebar-head 内）');
  // 显隐随 view（setView 收口）
  ok(/renderTypeOps\(\)/.test(codeOnly(R)), 'F4 ★ renderTypeOps() 已定义并被调用（随 view 收口）');
  ok(/function\s+renderTypeOps\s*\(/.test(codeOnly(R)), 'F5 renderTypeOps() 定义在场');
}

/* ==========================================================================
 * G. typeDockEl / paintWorkbenchInPlace 迁至 #type-ops
 * ========================================================================== */
section('G. 工作台就地回写目标迁至 #type-ops');
{
  const nc = codeOnly(R);
  ok(/function\s+paintWorkbenchInPlace\s*\(/.test(nc), 'G1 paintWorkbenchInPlace() 仍在（就地回写，不重建整列）');
  ok(/typeOpsEl|type-ops-row/.test(nc), 'G2 ★ 回写目标改为 #type-ops（typeOpsEl / .type-ops-row）');
}

/* ==========================================================================
 * Z. 有牙自证
 * ========================================================================== */
section('Z. 有牙自证（原样 PASS / 变异 FAIL）');
{
  hasTeeth('A RAIL_TABS 顺序 13 项',
    (src) => TABS_IN(sliceMark(src, B_RAIL, E_RAIL)).join(',') === ORDER.join(','),
    R, repAll(R, "{ id: 'diary', glyph:", "{ id: 'diaryX', glyph:"));
  hasTeeth('A RAIL_TABS 不含 types',
    (src) => !TABS_IN(sliceMark(src, B_RAIL, E_RAIL)).includes('types'),
    R, repAll(R, "{ id: 'recent', glyph:", "{ id: 'types', glyph:"));
  hasTeeth('B applySideTab 12 分支',
    (src) => (sliceMark(src, B_STAB, E_STAB).match(/case\s+'[a-z]+'/g) || []).length === 13,
    R, repAll(R, "case 'recent':", 'case "recent":'));
  hasTeeth('C index.html 零 id="type-pane"',
    (src) => !/id="type-pane"/.test(htmlCode(src)),
    H, repAll(H, '<div id="tree" class="pane"></div>', '<div id="type-pane" class="pane hidden"></div>\n      <div id="tree" class="pane"></div>'));
  hasTeeth('C styles.css 零 .type-row 规则',
    (src) => !/\.type-row\b/.test(codeOnly(src)),
    S, repAll(S, '.type-ops-row {', '.type-row {'));
  hasTeeth('D sideTab types→docs（白名单演算）',
    (src) => {
      const ids = TABS_IN(sliceMark(src, B_RAIL, E_RAIL));
      return (ids.indexOf('types') >= 0 ? 'types' : 'docs') === 'docs';
    },
    R, repAll(R, "{ id: 'ai', glyph:", "{ id: 'types', glyph:"));
  hasTeeth('E2 能力2 ＋新建（typeKey）',
    (src) => /newFile\(\s*''\s*,\s*\{\s*typeKey:/.test(codeOnly(sliceMark(src, B_OPS, E_OPS))),
    R, repAll(R, "newFile('', { typeKey: key })", "void 0"));
  hasTeeth('E3 能力3 右键改路径',
    (src) => /editTypePath\(/.test(codeOnly(sliceMark(src, B_OPS, E_OPS))),
    R, repAll(R, 'editTypePath(key)', 'void 0'));
  hasTeeth('E5 v3.7 ⚲绑定入口已移除',
    (src) => !/id="btn-type-bind"/.test(htmlCode(src)),
    H, repAll(H, '<div id="type-ops" class="type-ops hidden"></div>',
      '<div id="type-ops" class="type-ops hidden"></div>\n          <button id="btn-type-bind" class="type-bind" type="button">⚲ 工作台绑定</button>'));
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
