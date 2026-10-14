/* ============================================================================
 * _check_v215_keys.js —— v2.15 第 1 件专项门禁：编辑格式化快捷键补齐
 *
 * 覆盖（renderer.js）：
 *   A 分支存在（在全局 keydown 体内按**物理键位**判定，含 preventDefault）
 *     Ctrl+I 斜体 / Ctrl+Shift+K 链接（v2.16 M2-a 由 Ctrl+K 迁来） / Ctrl+Shift+1..6 标题 / 7 有序 / 8 无序 / 9 引用 / C 代码块
 *   B 与 Ctrl+B 同口径：每条分支都带 mode === 'edit' 守卫（阅读态不得触发）
 *   C 落盘函数存在（v215ApplyEdit / v215ToggleWrap / v215InsertLink / v215BlockTransform / v215ToggleCodeFence）
 *   D 纯逻辑真行为（标记区抽取 + new Function）：行级 toggle / 段落解析 / 历史剪枝
 *   E 无键位冲突：既有组合键分支未被改坏
 *   F 有牙自证：每条否定断言给出「改动哪个表达式会让它 FAIL」
 *   G 第 4 件：SHORTCUTS 表补录 7 组键位（逐项字面断言）
 *   H 第 4 件：MD_SYNTAX 对应项补 memo（Ctrl+/ 语法参考面板可见）
 *   I 第 4 件：.ai-model 补 min-width:0（解除 flex 自动最小尺寸）
 *   J 第 4 件新增断言的有牙自证
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v215_keys.js）；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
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
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? src.slice(i) : src.slice(i, j);
}
/** 取 needle 前后窗口，用于「调用点是否落在 mode === 'edit' 守卫内」的静态判定 */
function around(src, needle, b, a) {
  const i = src.indexOf(needle);
  if (i < 0) return '';
  return src.slice(Math.max(0, i - b), i + needle.length + a);
}

const R = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const keyBody = sliceBetween(R, "document.addEventListener('keydown'", 'function wrapSelection(token) {');
// Ctrl+Shift 数字/字母块（整体带 mode === 'edit' 守卫）——用块级范围判定，比「调用点前 N 字符窗口」精确
const shiftBlock = sliceBetween(keyBody, "if (mod && e.shiftKey && !e.altKey && mode === 'edit') {", "  if (e.key === '/' && mod && mode === 'edit') {");
const PURE_BEGIN = '/* v2.15_PURE_BEGIN */';
const PURE_END = '/* v2.15_PURE_END */';
const PURE_NAMES = ['v215HeadingLine', 'v215OrderedLine', 'v215BulletLine', 'v215QuoteLine',
  'v215TransformBlock', 'v215ParagraphRange', 'v215HistoryPrune'];
function pureOf(src) {
  const a = src.indexOf(PURE_BEGIN), b = src.indexOf(PURE_END);
  if (a < 0 || b <= a) throw new Error('pure region not found');
  return new Function(src.slice(a + PURE_BEGIN.length, b) + '\nreturn {' + PURE_NAMES.join(', ') + '};')();
}

console.log('===== v2.15 第 1 件门禁：编辑格式化快捷键补齐 =====');

// ---------- A. 分支存在 ----------
section('A. 快捷键分支存在（全局 keydown 体内）');
ok(keyBody.length > 500, 'keydown 处理体已定位', 'len=' + keyBody.length);
const branches = [
  { name: 'Ctrl+I 斜体', call: "v215ToggleWrap('*')", guardNeedle: "e.key.toLowerCase() === 'i'", scope: 'ik', back: 220 },
  { name: 'Ctrl+Shift+K 链接', call: 'v215InsertLink()', guardNeedle: "e.shiftKey && e.key.toLowerCase() === 'k'", scope: 'ik', back: 220 },
  { name: 'Ctrl+Shift+1..6 标题', call: "v215BlockTransform('heading', dn)", guardNeedle: 'dn >= 1 && dn <= 6', scope: 'shift' },
  { name: 'Ctrl+Shift+7 有序', call: "v215BlockTransform('ordered')", guardNeedle: 'dn === 7', scope: 'shift' },
  { name: 'Ctrl+Shift+8 无序', call: "v215BlockTransform('bullet')", guardNeedle: 'dn === 8', scope: 'shift' },
  { name: 'Ctrl+Shift+9 引用', call: "v215BlockTransform('quote')", guardNeedle: 'dn === 9', scope: 'shift' },
  { name: 'Ctrl+Shift+C 代码块', call: 'v215ToggleCodeFence()', guardNeedle: "e.key.toLowerCase() === 'c'", scope: 'shift' },
];
const branchWin = [];
for (const br of branches) {
  const w = br.scope === 'shift' ? shiftBlock : around(keyBody, br.call, br.back, 30);
  branchWin.push({ br: br, w: w });
  ok(w.includes(br.call), '[分支] ' + br.name + ' 调用存在', br.call);
  ok(w.includes(br.guardNeedle), '[分支] ' + br.name + ' 命中判据正确', br.guardNeedle);
  ok(w.includes('e.preventDefault()'), '[分支] ' + br.name + ' 调用了 preventDefault', '');
}
// 数字键必须按物理键位 e.code 判定（Shift 会改 e.key）
ok(keyBody.includes('/^Digit([1-9])$/'), 'Ctrl+Shift+数字 按物理键位 e.code 判定（Shift 会改 e.key）', '');
ok(keyBody.includes('e.code'), '分支读取了 e.code', '');
ok(/e\.shiftKey && !e\.altKey && mode === 'edit'/.test(keyBody), 'Ctrl+Shift 数字块整体带 mode === \'edit\' 守卫', '');

// ---------- B. 同口径：mode === 'edit' 守卫 ----------
section('B. 与 Ctrl+B 同口径（仅编辑态生效）');
for (const bw of branchWin) {
  ok(bw.w.includes("mode === 'edit'"), '[守卫] ' + bw.br.name + ' 所在分支含 mode === \'edit\'', '');
}
ok(shiftBlock.length > 200, 'Ctrl+Shift 数字/字母块已定位（块内含统一守卫）', 'len=' + shiftBlock.length);
ok(keyBody.includes("e.key.toLowerCase() === 'b' && mode === 'edit'"), 'Ctrl+B 既有口径未变（对照）', '');

// ---------- C. 落盘函数存在 ----------
section('C. 落盘 / 变换函数存在');
for (const sig of [
  'function v215ApplyEdit(repFrom, repTo, repText, selFrom, selTo) {',
  'function v215ToggleWrap(token) {',
  'function v215BlockTransform(kind, level) {',
  'function v215InsertLink() {',
  'function v215ToggleCodeFence() {',
]) ok(R.includes(sig), '存在 ' + sig, '');
ok(R.includes('cmSilent++;') && sliceBetween(R, 'function v215ApplyEdit', 'function v215ToggleWrap').includes('cm.replaceRange('),
  'v215ApplyEdit 走 CM 区间替换（保住撤销粒度）', '');

// ---------- D. 纯逻辑真行为 ----------
section('D. 纯逻辑行为（标记区抽取 + new Function 实跑）');
let P = null;
try { P = pureOf(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (P) {
  const J = JSON.stringify;
  const cases = [
    ['多行选区加无序前缀', J(P.v215TransformBlock('a\nb', 'bullet', 0)), J('- a\n- b')],
    ['多行选区加有序前缀', J(P.v215TransformBlock('a\nb', 'ordered', 0)), J('1. a\n1. b')],
    ['已有 - 再按一次 → toggle 取消', J(P.v215TransformBlock('- a', 'bullet', 0)), J('a')],
    ['已有 > 再按一次 → toggle 取消（不叠加 > >）', J(P.v215TransformBlock('> x', 'quote', 0)), J('x')],
    ['已有 1. 再按一次 → toggle 取消', J(P.v215TransformBlock('1. a', 'ordered', 0)), J('a')],
    ['同层标题再按一次 → 取消（回到纯文本）', J(P.v215TransformBlock('# 标题', 'heading', 1)), J('标题')],
    ['异层标题 → 替换层数', J(P.v215TransformBlock('## x', 'heading', 1)), J('# x')],
    ['无标题 → 加 N 个 # + 空格', J(P.v215TransformBlock('a', 'heading', 3)), J('### a')],
    ['段落 = 连续非空行', J(P.v215ParagraphRange('p1\np2\n\np3', 1)), J({ from: 0, to: 5 })],
    ['空行 → 无段落', J(P.v215ParagraphRange('p1\n\np2', 3)), J({ from: 0, to: 0 })],
    ['末段定位', J(P.v215ParagraphRange('p1\np2\n\np3', 7)), J({ from: 7, to: 9 })],
    ['历史剪枝留最近 4', J(P.v215HistoryPrune([1, 2, 3, 4, 5, 6], 4)), J([3, 4, 5, 6])],
    ['历史未超上限保持', J(P.v215HistoryPrune([1, 2], 4)), J([1, 2])],
  ];
  for (const [label, got, want] of cases) ok(got === want, '[纯逻辑] ' + label, got === want ? '' : 'got=' + got + ' want=' + want);
}

// ---------- E. 无键位冲突 ----------
section('E. 既有组合键未被改坏');
for (const [name, needle] of [
  ['Ctrl+Shift+P 预览', 'togglePreview()'],
  // v2.18 M2（迁移项）：Ctrl+Shift+F 全库搜索**面板化** → 分支落点由 searchEl.focus() 改 gotoSearchTab()
  //   （切到 search 标签 + 聚焦 #search-pane 输入框）；#search 的 DOM/id 一字未动，仅行为指向迁移。
  ['Ctrl+Shift+F 全库搜索（面板化）', 'gotoSearchTab()'],
  ['Ctrl+Shift+Z 无干扰', 'toggleZen()'],
  ['Ctrl+Shift+A AI 面板', 'toggleAiPane()'],
  ['Ctrl+B 加粗', "wrapSelection('**')"],
  ['Ctrl+/ 语法面板', 'showSyntaxHelp()'],
]) ok(keyBody.includes(needle), '既有分支仍在：' + name, needle);

// ---------- F. 有牙自证 ----------
section('F. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('Ctrl+I 调用', (s) => /e\.key\.toLowerCase\(\) === 'i'[\s\S]{0,160}v215ToggleWrap\('\*'\)/.test(s),
  R, R.replace("v215ToggleWrap('*')", 'void 0'));
hasTeeth('Ctrl+Shift 数字物理键位', (s) => s.includes('/^Digit([1-9])$/'),
  R, R.replace('/^Digit([1-9])$/', '/^Digit99$/'));
hasTeeth('v215BlockTransform 多行加前缀', (s) => {
  const p = pureOf(s);
  return p.v215TransformBlock('a\nb', 'bullet', 0) === '- a\n- b';
}, R, R.replace("return /^-\\s+/.test(line) ? line.replace(/^-\\s+/, '') : '- ' + line;",
  "return /^-\\s+/.test(line) ? line.replace(/^-\\s+/, '') : 'X ' + line;"));
hasTeeth('v215ParagraphRange 空行无段落', (s) => {
  const p = pureOf(s);
  const r = p.v215ParagraphRange('p1\n\np2', 3);
  return r.from === 0 && r.to === 0;
}, R, R.replace('if (blank(lines[li])) return { from: 0, to: 0 };', 'if (false) return { from: 0, to: 0 };'));
hasTeeth('v215HeadingLine 同层取消', (s) => {
  const p = pureOf(s);
  return p.v215TransformBlock('# 标题', 'heading', 1) === '标题';
}, R, R.replace('if (m && m[1].length === level) return m[2];', 'if (false) return m[2];'));

// ---------- G. 第 4 件：SHORTCUTS 表补录 ----------
section('G. 第 4 件：SHORTCUTS 表补录 7 组键位（Ctrl+/ 一览数据源）');
const editGroup = sliceBetween(R, "{ group: '编辑', items: [", '  ] },');
ok(editGroup.length > 200, '「编辑」组已定位', 'len=' + editGroup.length);
const wantShort = [
  "{ keys: ['Ctrl', 'I'], label: '斜体（编辑模式）' }",
  "{ keys: ['Ctrl', 'Shift', 'K'], label: '链接（编辑模式）' }",
  "{ keys: ['Ctrl', 'Shift', '1…6'], label: '一到六级标题（编辑模式）' }",
  "{ keys: ['Ctrl', 'Shift', '7'], label: '有序列表（编辑模式）' }",
  "{ keys: ['Ctrl', 'Shift', '8'], label: '无序列表（编辑模式）' }",
  "{ keys: ['Ctrl', 'Shift', '9'], label: '引用（编辑模式）' }",
  "{ keys: ['Ctrl', 'Shift', 'C'], label: '代码块（编辑模式）' }",
];
for (const s of wantShort) ok(editGroup.includes(s), '补录项：' + s, '');
ok((editGroup.match(/\{ keys: \['Ctrl'\]/g) || []).length === 0 && wantShort.every((s) => editGroup.includes(s)),
  '7 组新增项逐项命中（字面，无宽松子串）', '');
ok(editGroup.includes("{ keys: ['Ctrl', 'B'], label: '加粗所选（编辑模式）' }"), '既有 Ctrl+B 项保留（对照）', '');
ok(editGroup.includes("{ keys: ['Ctrl', '/'], label: 'Markdown 语法参考（编辑模式）' }")
  && editGroup.includes("{ keys: ['Tab'], label: '缩进两格（编辑模式）' }"), '既有 Ctrl+/ 与 Tab 项保留', '');

// ---------- H. 第 4 件：MD_SYNTAX memo 补录 ----------
section('H. 第 4 件：MD_SYNTAX 对应项补 memo（Ctrl+/ 面板可见快捷键）');
const mdSyntax = sliceBetween(R, 'const MD_SYNTAX = [', '// 行首特征 → 当前行的语法提示');
const wantMemo = [
  "memo: 'Ctrl+I 快捷键'",
  "memo: '最多 6 级，## 二级、### 三级…；Ctrl+Shift+1…6 快捷键'",
  "memo: '连续多行各加一个 >；Ctrl+Shift+9 快捷键'",
  "memo: '子项缩进两个空格；Ctrl+Shift+8 快捷键'",
  "memo: '数字会自动递增；Ctrl+Shift+7 快捷键'",
  "memo: '选中文字后点，直接套成链接；Ctrl+Shift+K 快捷键'",
  "memo: '开头的 ``` 后面可写语言名；Ctrl+Shift+C 快捷键'",
];
ok(mdSyntax.length > 200, 'MD_SYNTAX 已定位', 'len=' + mdSyntax.length);
for (const s of wantMemo) ok(mdSyntax.includes(s), '补录 memo：' + s, '');
ok(mdSyntax.includes("memo: 'Ctrl+B 快捷键'"), '既有加粗项 memo 未变（写法基准）', '');

// ---------- I. 第 4 件：.ai-model min-width ----------
section('I. 第 4 件：.ai-model 补 min-width:0（解除 flex 自动最小尺寸）');
const aiModelBlock = sliceBetween(CSS, '.ai-model {', '}');
ok(aiModelBlock.length > 20, '.ai-model 规则块已定位', 'len=' + aiModelBlock.length);
ok(aiModelBlock.includes('min-width: 0;'), '.ai-model 含 min-width: 0', '');
ok(aiModelBlock.includes('max-width: 120px;'), '既有 max-width:120px 保留（未被误删）', '');
ok(aiModelBlock.includes('text-overflow: ellipsis;') && aiModelBlock.includes('white-space: nowrap;'), '省略号三件套保留', '');
ok(!/#[0-9a-fA-F]{3,8}\b/.test(aiModelBlock), '.ai-model 无硬编码色值（未引入新色）', '');

// ---------- J. 第 4 件有牙自证 ----------
section('J. 第 4 件新增断言的有牙自证（原样 PASS / 变异 FAIL）');
const editGroupOf = (s) => sliceBetween(s, "{ group: '编辑', items: [", '  ] },');
const aiModelOf = (s) => sliceBetween(s, '.ai-model {', '}');
hasTeeth('SHORTCUTS 含 Ctrl+I 项', (s) => editGroupOf(s).includes("{ keys: ['Ctrl', 'I'], label: '斜体（编辑模式）' }"),
  R, R.replace("    { keys: ['Ctrl', 'I'], label: '斜体（编辑模式）' },\n", ''));
hasTeeth('SHORTCUTS 新增恰 7 组', (s) => wantShort.filter((x) => editGroupOf(s).includes(x)).length === 7,
  R, R.replace("    { keys: ['Ctrl', 'Shift', 'C'], label: '代码块（编辑模式）' },\n", ''));
hasTeeth('MD_SYNTAX 斜体 memo = Ctrl+I', (s) => sliceBetween(s, 'const MD_SYNTAX = [', '// 行首特征 → 当前行的语法提示').includes("memo: 'Ctrl+I 快捷键'"),
  R, R.replace("memo: 'Ctrl+I 快捷键'", "memo: ''"));
hasTeeth('.ai-model 含 min-width:0', (s) => aiModelOf(s).includes('min-width: 0;'),
  CSS, CSS.replace('  /* v2.15：解除 flex 自动最小尺寸（min-width:auto），否则窄态下本项压不到 120px 以下、挤爆 .ai-head */\n  min-width: 0;\n', ''));
hasTeeth('.ai-model 无硬编码色', (s) => !/#[0-9a-fA-F]{3,8}\b/.test(aiModelOf(s)),
  CSS, CSS.replace('  max-width: 120px;\n', '  max-width: 120px;\n  border-color: #f00;\n'));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
