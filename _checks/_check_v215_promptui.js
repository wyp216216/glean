/* ============================================================================
 * _check_v215_promptui.js —— v2.15 第 5.2 件专项门禁：「我的指令」Prompt 模板（块 B）
 *
 * 覆盖（renderer.js / index.html / styles.css）：
 *   A 数据源三通道（promptsList / promptsSave / promptsDelete）+ 失败分支 + 无空 catch
 *   B 保存入口：就地展开、零弹层；空输入 / 上限 50 时 disabled
 *   C 选择入口 <select>；空输入直接填；非空走内联确认（替换/追加/取消，默认焦点取消，不覆盖）
 *   D 管理：行内改名（Enter 确定 / Esc 取消）+ 删除走内联确认（文本含真实名称）
 *   E 纯逻辑 v215PromptGuard / v215InsertDecision（实跑）
 *   F index.html 结构 + CSS 类（仅变量）
 *   G 有牙自证（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑；收尾显式 process.exit。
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
function emptyCatches(src) {
  const out = [];
  const re = /catch\s*(?:\([^)]*\))?\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 1, body = '';
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) break; }
      body += c; i++;
    }
    if (!body.trim()) out.push('@' + m.index);
  }
  return out;
}
const J = (x) => JSON.stringify(x);

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const CSS = readSrc('styles.css');
const PURE_BEGIN = '/* v2.15_M2_PURE_BEGIN */';
const PURE_END = '/* v2.15_M2_PURE_END */';
function pureOf(src) {
  const a = src.indexOf(PURE_BEGIN), b = src.indexOf(PURE_END);
  if (a < 0 || b <= a) throw new Error('pure region not found');
  return new Function(src.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215PromptGuard, v215InsertDecision };')();
}
const region = sliceBetween(R, 'let aiPrompts = [];', '// v2.10 四块');

console.log('===== v2.15 第 5.2 件门禁：「我的指令」Prompt 模板 =====');

// ---------- A ----------
section('A. 数据源三通道 + 失败分支 + 无空 catch');
ok(region.length > 2000, 'prompt 区已定位', 'len=' + region.length);
ok(region.includes('await window.api.promptsList()'), 'promptsList 调用点', '');
ok(region.includes('await window.api.promptsSave(input)'), 'promptsSave 调用点', '');
ok(region.includes('await window.api.promptsDelete({ id: p.id })'), 'promptsDelete 调用点', '');
ok(region.includes("if (!r || !r.ok) { toast('保存失败：'"), '保存失败分支给可读 toast', '');
ok(region.includes("if (!r || !r.ok) { toast('删除失败：'"), '删除失败分支给可读 toast', '');
ok(/catch \(e\) \{[\s\S]{0,120}toast\('(读取|保存|删除)失败/.test(region), '异常分支给可读 toast', '');
ok(emptyCatches(region).length === 0, 'prompt 区无空 catch', emptyCatches(region).join(','));
ok(!/openModal/.test(region), '全链路零 openModal（弹层纪律）', '');

// ---------- B ----------
section('B. 保存入口（就地展开、零弹层、边界 disabled）');
ok(region.includes('function openPromptSaveForm() {'), '保存入口存在', '');
ok(region.includes("aiPromptSaveForm.classList.remove('hidden')"), '就地展开（非弹层）', '');
ok(region.includes("toast('先在输入框写点内容', true)"), '空输入拦截', '');
ok(region.includes("toast('最多 50 条，请先删除一条', true)"), '上限 50 拦截', '');
ok(region.includes('function syncPromptSaveBtn() {'), '保存钮状态同步存在', '');
ok(region.includes("aiPromptSaveBtn.disabled = full || empty;"), '空输入 / 满额 → 保存钮 disabled', '');
ok(region.includes("bodyCnt.textContent = '正文取自输入框 · ' + text.length + '/' + AI_PROMPT_TEXT_MAX"), '正文实时计数 n/2000', '');

// ---------- C ----------
section('C. 选择入口（select + 不覆盖）');
ok(H.includes('id="ai-my-prompt-sel"'), 'index.html：select 存在', '');
ok(H.includes('<select id="ai-my-prompt-sel"'), '选择入口用 <select>（非 chips）', '');
ok(region.includes('aiPromptSel.addEventListener(\'change\''), 'change 绑定', '');
ok(region.includes('function applyPromptPick(text) {'), 'applyPromptPick 存在', '');
ok(region.includes("if (v215InsertDecision(aiInputEl ? aiInputEl.value : '') === 'fill')"), '按输入框空/非空分流', '');
ok(region.includes("t.textContent = '输入框已有内容'"), '非空 → 内联确认条', '');
ok(region.includes("bRep.textContent = '替换'") && region.includes("bApp.textContent = '追加到末尾'") && region.includes("bCan.textContent = '取消'"), '三键：替换 / 追加 / 取消', '');
ok(/setTimeout\(function \(\) \{ try \{ bCan\.focus\(\)/.test(region), '默认焦点落「取消」', '');
ok(region.includes('function insertPromptText(text) {') && region.includes('aiInputEl.value = text;'), '填入走 insertPromptText', '');

// ---------- D ----------
section('D. 管理（改名 / 删除）');
ok(region.includes('function renderPromptMgr() {'), '管理区渲染存在', '');
ok(region.includes("e.className = 'ai-prompt-empty'") && region.includes('还没有保存的指令'), '空态存在', '');
ok(region.includes("renameBtn.textContent = '改名'") && region.includes("delBtn.textContent = '删除'"), '行内改名 / 删除入口', '');
ok(region.includes('function inlineRename(item, p) {'), '行内改名存在', '');
ok(region.includes("if (e.key === 'Enter')") && region.includes("else if (e.key === 'Escape')"), '改名：Enter 确定 / Esc 取消', '');
ok(region.includes('function inlineDelete(wrap, p) {'), '删除走内联确认', '');
ok(region.includes("t.textContent = '删除指令「' + p.name + '」？不可恢复。'"), '删除确认含真实名称', '');
ok(/setTimeout\(function \(\) \{ try \{ canB\.focus\(\)/.test(region), '删除确认默认焦点「取消」', '');

// ---------- E ----------
section('E. 纯逻辑 v215PromptGuard / v215InsertDecision（实跑）');
let P = null;
try { P = pureOf(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (P) {
  ok(P.v215PromptGuard('名字', '正文', 0).ok === true, '[纯逻辑] 合法输入 ok', '');
  ok(P.v215PromptGuard('', '正文', 0).error === '名称不能为空', '[纯逻辑] 空名 → 拒', '');
  ok(P.v215PromptGuard('a'.repeat(31), '正文', 0).ok === false, '[纯逻辑] 名称 31 字 → 拒', '');
  ok(P.v215PromptGuard('n', 'x'.repeat(2001), 0).ok === false, '[纯逻辑] 正文 2001 字 → 拒', '');
  ok(P.v215PromptGuard('n', '   ', 0).ok === false, '[纯逻辑] 空白正文 → 拒', '');
  ok(P.v215PromptGuard('n', '正文', 50).ok === false, '[纯逻辑] 已有 50 条 → 拒', '');
  ok(P.v215PromptGuard('n', '正文', 49).ok === true, '[纯逻辑] 第 50 条 → 允许', '');
  ok(P.v215PromptGuard(' 名字 ', '正文', 0).name === '名字', '[纯逻辑] 名称去首尾空白', '');
  ok(P.v215InsertDecision('') === 'fill' && P.v215InsertDecision('   ') === 'fill', '[纯逻辑] 空/空白输入 → fill', '');
  ok(P.v215InsertDecision('已有') === 'confirm', '[纯逻辑] 非空 → confirm', '');
}

// ---------- F ----------
section('F. index.html 结构 + CSS 类（仅变量）');
for (const id of ['ai-prompt-row', 'ai-my-prompt-sel', 'ai-prompt-manage', 'ai-prompt-mgr', 'ai-prompt-save', 'ai-prompt-save-form']) {
  ok(H.includes('id="' + id + '"'), 'index.html：# ' + id, '');
}
for (const cls of ['.ai-prompt-row', '.ai-prompt-save', '.ai-prompt-save-form', '.ai-prompt-mgr', '.ai-prompt-item', '.ai-prompt-name', '.ai-prompt-empty', '.ai-prompt-count']) {
  ok(CSS.includes(cls), 'CSS：' + cls, '');
}
{
  const m2 = sliceBetween(CSS, '/* ---------- v2.15 M2：AI 面板', '/* ---------- v2.10 AI 面板扩展');
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(m2), 'M2 新增 CSS 无硬编码色值', '');
  ok(/var\(--(line|bg|text|text-dim|accent|warning|danger|scrollbar-thumb)\)/.test(m2), 'M2 新增 CSS 走变量', '');
  const fsizes = (m2.match(/font-size:\s*([\d.]+px)/g) || []).map((s) => s.replace(/font-size:\s*/, ''));
  ok(fsizes.every((s) => ['15px', '13px', '12px', '11px', '10px'].indexOf(s) >= 0), '不新增字号（只 15/13/12/11/10px）', fsizes.join(','));
}

// ---------- G ----------
section('G. 有牙自证（原样 PASS / 变异 FAIL）');
const regionOf = (s) => sliceBetween(s, 'let aiPrompts = [];', '// v2.10 四块');
hasTeeth('非空输入走内联确认（不覆盖）', (s) => {
  const rg = regionOf(s);
  return rg.includes("if (v215InsertDecision(aiInputEl ? aiInputEl.value : '') === 'fill')");
}, R, R.replace("  if (v215InsertDecision(aiInputEl ? aiInputEl.value : '') === 'fill') { insertPromptText(text); return; }", '  insertPromptText(text); return;'));
hasTeeth('删除走内联确认 + 真实名称', (s) => {
  const rg = regionOf(s);
  return rg.includes("t.textContent = '删除指令「' + p.name + '」？不可恢复。'");
}, R, R.replace("  t.textContent = '删除指令「' + p.name + '」？不可恢复。';", "  t.textContent = '删除？';"));
hasTeeth('prompt 区零 openModal', (s) => !/openModal/.test(regionOf(s)),
  R, R.replace('  const bar = document.createElement(\'div\');\n  bar.className = \'ai-inline-confirm\';\n  bar.id = \'ai-prompt-insert-bar\';', '  openModal({ title: "x" });\n  const bar = document.createElement(\'div\');\n  bar.className = \'ai-inline-confirm\';\n  bar.id = \'ai-prompt-insert-bar\';'));
hasTeeth('前端校验：正文 2001 拒', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215PromptGuard };')();
  return p.v215PromptGuard('n', 'x'.repeat(2001), 0).ok === false;
}, R, R.replace('if (t.length > 2000) return { ok: false, error: \'正文超 2000 字，请精简\' };', 'if (false) return { ok: false };'));
hasTeeth('上限 50 拒', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215PromptGuard };')();
  return p.v215PromptGuard('n', '正文', 50).ok === false;
}, R, R.replace('if (Number(count) >= 50) return { ok: false, error: \'已达上限 50 条，请先删除一条\' };', 'if (false) return { ok: false };'));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
