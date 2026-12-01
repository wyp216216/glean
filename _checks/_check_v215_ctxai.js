/* ============================================================================
 * _check_v215_ctxai.js —— v2.15 第 3 件专项门禁：右键菜单「AI 快捷指令」组
 *
 * 覆盖（renderer.js / styles.css）：
 *   A 右键入口：sync-image 仍**优先**（行内含本地图 → return 早退）；无图时编辑态 + 有文档 → editor-ai
 *   B showCtxMenu：editor-ai 分支存在、恰 5 项、标签「AI：续写/改写/总结/翻译」、有分组标题
 *   C runCtxAi：mode/currentRel 守卫 → 算区间 → 无选区摆成段落选区 → openAiPane → runAi(act, '')
 *   D 纯逻辑 v215CtxAiRange：选区原样 / 无选区取光标段落 / 空行空文本 from==to（实跑）
 *   E 复用既有动作表：4 个 act 键 === AI_ACTIONS 的键（不新造指令串）
 *   F 分组标题样式：.ctx-group-label 存在且仅用变量、无硬编码色
 *   G 不干扰阅读态：contentEl 右键仍只认 IMG（未混入 editor-ai）
 *   H 有牙自证
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v215_ctxai.js）；收尾显式 process.exit。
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
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? src.slice(i) : src.slice(i, j);
}
const J = (x) => JSON.stringify(x);

const R = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const PURE_BEGIN = '/* v2.15_PURE_BEGIN */';
const PURE_END = '/* v2.15_PURE_END */';
function pureOf(src) {
  const a = src.indexOf(PURE_BEGIN), b = src.indexOf(PURE_END);
  if (a < 0 || b <= a) throw new Error('pure region not found');
  return new Function(src.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215CtxAiRange, v215ParagraphRange };')();
}

const HANDLER = 'editorEl.addEventListener(\'contextmenu\', (e) => {';
const handlerBody = sliceBetween(R, HANDLER, "contentEl.addEventListener('contextmenu'");
const MENU = 'function showCtxMenu(x, y, node) {';
const menuBody = sliceBetween(R, MENU, '// sync-image 分支提前 return 用这个收尾');
const AI_BRANCH = "if (node.kind === 'editor-ai') {";
const aiBranch = sliceBetween(menuBody, AI_BRANCH, "} else if (node.kind === 'export') {");
const runBody = sliceBetween(R, 'async function runCtxAi(act) {', '\n// ===== 外部变更 =====');

console.log('===== v2.15 第 3 件门禁：右键菜单「AI 快捷指令」组 =====');

// ---------- A ----------
section('A. 右键入口：sync-image 优先 / editor-ai 仅编辑态+有文档');
ok(handlerBody.includes('const img = editorLineImgAtCursor();'), '入口保留图片语法检测', '');
ok(handlerBody.includes("kind: 'sync-image', path: img.path"), '有图时走 sync-image', '');
ok(handlerBody.includes("kind: 'editor-ai', rel: currentRel"), '无图时走 editor-ai', '');
{
  const iSync = handlerBody.indexOf("kind: 'sync-image', path: img.path");
  const iAi = handlerBody.indexOf("kind: 'editor-ai', rel: currentRel");
  const iRet = handlerBody.indexOf('return;');
  ok(iSync > 0 && iAi > iSync, 'sync-image 分支在 editor-ai 之前', 'sync=' + iSync + ' ai=' + iAi);
  ok(iRet > iSync && iRet < iAi, 'sync-image 命中后 early-return（不让 AI 组叠加）', 'ret=' + iRet);
}
ok(handlerBody.includes("if (isWritable() && currentRel) {"), 'editor-ai 分支有 可写档/文档 守卫', '');
ok(handlerBody.indexOf("if (isWritable() && currentRel) {") > handlerBody.indexOf("if (img) {"), '守卫位于图片分支之后', '');

// ---------- B ----------
section('B. showCtxMenu 的 editor-ai 分支（恰 5 项）');
ok(menuBody.includes(AI_BRANCH), 'editor-ai 分支存在', '');
ok(aiBranch.includes("addCtxGroupLabel('AI 快捷指令')"), '有分组标题「AI 快捷指令」', '');
ok(aiBranch.includes("'AI：续写'") && aiBranch.includes("'AI：改写'") && aiBranch.includes("'AI：总结'") && aiBranch.includes("'AI：翻译'"),
  '四项标签齐全（AI：续写/改写/总结/翻译）', '');
ok((aiBranch.match(/addCtxItem\('AI：/g) || []).length === 5, 'AI 分组恰 5 个可点项', 'count=' + (aiBranch.match(/addCtxItem\('AI：/g) || []).length);
ok(aiBranch.indexOf("'AI：续写'") < aiBranch.indexOf("'AI：改写'")
  && aiBranch.indexOf("'AI：改写'") < aiBranch.indexOf("'AI：总结'")
  && aiBranch.indexOf("'AI：总结'") < aiBranch.indexOf("'AI：翻译'"), '顺序：续写 → 改写 → 总结 → 翻译', '');

// ---------- C ----------
section('C. runCtxAi 实现');
ok(runBody.length > 0, 'runCtxAi 存在', 'len=' + runBody.length);
ok(runBody.includes("if (!isWritable() || !currentRel)"), '守卫：非可写档 / 未打开文档 直接拦下', '');
ok(runBody.includes('v215CtxAiRange(editorEl.value || \'\', editorEl.selectionStart, editorEl.selectionEnd)'), '作用域走纯函数（读实时选区）', '');
ok(runBody.includes('if (r.to <= r.from)'), '空段落（无选区且光标在空行）拦下', '');
ok(runBody.includes('if (!r.selected) cm.setSelection(cm.posFromIndex(r.from), cm.posFromIndex(r.to));'), '无选区 → 摆成「光标段落」选区', '');
{
  const iSel = runBody.indexOf('if (!r.selected) cm.setSelection');
  const iCall = runBody.indexOf("await runAi(act, '');");
  ok(iSel > 0 && iCall > iSel, '先摆选区，再调 runAi', 'sel=' + iSel + ' call=' + iCall);
}
ok(runBody.includes('openAiPane();'), '先亮出 AI 面板（结果 diff 长在面板里）', '');
ok(runBody.includes("await runAi(act, '');"), '复用 runAi(act, \'\')（不另开旁路）', '');
ok(!/window\.api\.aiChat\(/.test(runBody), 'runCtxAi 不直连 IPC（经 runAi 管道）', '');

// ---------- D ----------
section('D. 纯逻辑 v215CtxAiRange（实跑）');
let P = null;
try { P = pureOf(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (P) {
  const t = 'aaa\nbbb\n\nccc\n\nddd'; // 段落1=0..7 / 空行=8 / 段落3=9..12（ccc/ddd 之间也以空行分隔）
  // 选区原样
  const s1 = P.v215CtxAiRange(t, 1, 5);
  ok(s1.from === 1 && s1.to === 5 && s1.selected === true, '[纯逻辑] 有选区 → 原样（selected=true）', 'got=' + J(s1));
  // 无选区：光标在多行段落内 → 整段
  const s2 = P.v215CtxAiRange(t, 5, 5);
  ok(s2.from === 0 && s2.to === 7 && s2.selected === false, '[纯逻辑] 光标在段落中 → 整段(0..7)', 'got=' + J(s2));
  // 无选区：光标在第三段 → 只取第三段
  const s3 = P.v215CtxAiRange(t, 10, 10);
  ok(s3.from === 9 && s3.to === 12 && s3.selected === false, '[纯逻辑] 光标在第三段 → 仅该段(9..12)', 'got=' + J(s3));
  // 空行 → from==to
  const s4 = P.v215CtxAiRange(t, 8, 8);
  ok(s4.from === 0 && s4.to === 0, '[纯逻辑] 光标在空行 → from==to（判无段落）', 'got=' + J(s4));
  const s5 = P.v215CtxAiRange('', 0, 0);
  ok(s5.from === 0 && s5.to === 0, '[纯逻辑] 空文本 → from==to', 'got=' + J(s5));
  // 反向选区（selTo<=selFrom）按无选区处理
  const s6 = P.v215CtxAiRange(t, 12, 9);
  ok(s6.to > s6.from, '[纯逻辑] 反向/空选区 → 退化为光标段落（非空）', 'got=' + J(s6));
}

// ---------- E ----------
section('E. 复用既有动作表（4 act 键 === AI_ACTIONS 键）');
let actionKeys = [];
{
  const m = /const AI_ACTIONS = \{([\s\S]*?)\};/.exec(R);
  if (m) actionKeys = (m[1].match(/(\w+):\s*'/g) || []).map((s) => s.replace(/:\s*'$/, '').trim());
}
const branchActs = (aiBranch.match(/runCtxAi\('(\w+)'\)/g) || []).map((s) => s.replace(/runCtxAi\('|'\)/g, ''));
ok(actionKeys.length === 4, 'AI_ACTIONS 有 4 个动作键', 'keys=' + actionKeys.join(','));
ok(J(branchActs.slice().sort()) === J(actionKeys.slice().sort()), '右键 4 项 act 键与 AI_ACTIONS 完全一致',
  'branch=' + branchActs.join(',') + ' table=' + actionKeys.join(','));
ok(!/请接着|请改写|请用简洁|请把下面/.test(aiBranch), '分支内不新造指令串（指令串仍在 AI_ACTIONS）', '');

// ---------- F ----------
section('F. 分组标题样式（仅变量、零硬编码色）');
const cssBlock = sliceBetween(CSS, '.ctx-group-label {', '}');
ok(CSS.includes('.ctx-group-label {'), '.ctx-group-label 规则存在', '');
ok(cssBlock.includes('var(--'), '仅用 CSS 变量', '');
ok(!/#[0-9a-fA-F]{3,8}\b/.test(cssBlock), '无硬编码色值', '');
ok(/cursor:\s*default/.test(cssBlock), '标题不可点（cursor:default）', '');

// ---------- G ----------
section('G. 不干扰阅读态右键');
// v3.17.1 收口：阅读态图片右键单一入口 onReadingImgContext（#content 与 #preview-pane 双根共用）
//   ——「只认 IMG」判断移进单一入口体内，本节改为钉入口体 + 双根注册（断言加强不删）。
const ctxEntry = sliceBetween(R, 'function onReadingImgContext(e) {', '/* V3171_PREVIEW_IMGCTX_END */');
ok(ctxEntry.includes("t.tagName !== 'IMG'"), '阅读态仍只认 IMG（v3.17.1 单一入口体内）', '');
ok(R.includes("contentEl.addEventListener('contextmenu', onReadingImgContext);")
  && R.includes("previewPaneEl.addEventListener('contextmenu', onReadingImgContext);"),
  '阅读根注册单一入口（#content + #preview-pane）', '');
ok(!ctxEntry.includes("kind: 'editor-ai'"), '阅读态未混入 editor-ai', '');

// ---------- H ----------
section('H. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('sync-image 优先（命中即 early-return）', (s) => {
  const hb = sliceBetween(s, HANDLER, "contentEl.addEventListener('contextmenu'");
  const iSync = hb.indexOf("kind: 'sync-image', path: img.path");
  const iAi = hb.indexOf("kind: 'editor-ai', rel: currentRel");
  const iRet = hb.indexOf('return;');
  return iSync > 0 && iAi > iSync && iRet > iSync && iRet < iAi;
}, R, R.replace("    showCtxMenu(e.clientX, e.clientY, { kind: 'sync-image', path: img.path });\n    return;\n  }", "    showCtxMenu(e.clientX, e.clientY, { kind: 'sync-image', path: img.path });\n  }"));

hasTeeth('无选区取光标段落（非整篇）', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215CtxAiRange };')();
  const r = p.v215CtxAiRange('aaa\nbbb\n\nccc\nddd', 5, 5);
  return r.from === 0 && r.to === 7;
}, R, R.replace('return { from: pr.from, to: pr.to, selected: false };', "return { from: 0, to: String(text || '').length, selected: false };"));

hasTeeth('AI 分组恰 5 项', (s) => {
  const mb = sliceBetween(s, MENU, '// sync-image 分支提前 return 用这个收尾');
  const ab = sliceBetween(mb, AI_BRANCH, "} else if (node.kind === 'export') {");
  return (ab.match(/addCtxItem\('AI：/g) || []).length === 5;
}, R, R.replace("    // V3.5 #14：文档 → 待办抽取（有选区用选区，无选区用整篇；sourceDocId 自动回写）\n    addCtxItem('AI：提取待办', () => extractTodosFromDoc());\n", ''));

hasTeeth('act 键复用 AI_ACTIONS', (s) => {
  const mb = sliceBetween(s, MENU, '// sync-image 分支提前 return 用这个收尾');
  const ab = sliceBetween(mb, AI_BRANCH, "} else if (node.kind === 'export') {");
  const acts = (ab.match(/runCtxAi\('(\w+)'\)/g) || []).map((x) => x.replace(/runCtxAi\('|'\)/g, ''));
  const m = /const AI_ACTIONS = \{([\s\S]*?)\};/.exec(s);
  const keys = m ? (m[1].match(/(\w+):\s*'/g) || []).map((x) => x.replace(/:\s*'$/, '').trim()) : [];
  return J(acts.slice().sort()) === J(keys.slice().sort());
}, R, R.replace("runCtxAi('summarize')", "runCtxAi('summerize')"));

hasTeeth('仅编辑态+有文档才出菜单', (s) => {
  const hb = sliceBetween(s, HANDLER, "contentEl.addEventListener('contextmenu'");
  return hb.includes("if (isWritable() && currentRel) {");
}, R, R.replace("if (isWritable() && currentRel) {", 'if (true) {'));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
