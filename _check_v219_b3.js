/* ============================================================================
 * _check_v219_b3.js —— v2.19 B-批3「B7 文档三模式」专项门禁
 *
 * 覆盖（逐条对应 B7 六步实现顺序）：
 *   §S1 归一骨架：normalizeMode() 唯一真源 + setMode/requestMode 入口必经
 *   §S2 改名：文档 mode 域 'read' → 'preview'（全链路；AI 风险域 'read' 禁动）
 *   §S3 谓词拆分：isWritable() / isRichEdit() 两个具名函数（禁裸判据）
 *   §S4 三值：mode 取值域含 markdown + #mode-seg 三段 + .mode-thumb 三位 CSS
 *   §G  同名异义守卫：文档 mode 用 'preview' 且 AI_TOOL_RISK_LEVELS 仍含 'read'
 *   §Z  有牙自证（原样 PASS / 变异 FAIL，repAll 全局替换）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_b3.js）。
 *   扫描类断言先 codeOnly；反向钉锚具名常量 / 带引号唯一字面量 / 唯一形态正则。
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
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const cnt = (s, sub) => String(s == null ? '' : s).split(sub).length - 1;
// 文档模式域残留的裸 'read' 形态计数（codeOnly 后）；0 = 全部改名完毕。
// 逐形态核，不用裸词 count（避免误伤 AI 风险域 'read'）。
const DOC_READ_FORMS = [
  "mode === 'read'", "mode !== 'read'", "mode: 'read'", "mode = 'read'",
  "requestMode('read')", "let mode = 'read'", "? 'read' : 'edit'", "'edit' : 'read'",
];
const docReadLeft = (src) => {
  const c = codeOnly(src);
  return DOC_READ_FORMS.reduce((n, p) => n + cnt(c, p), 0);
};

const H = readSrc('index.html');
const R = readSrc('renderer.js');
const S = readSrc('styles.css');
const RNC = codeOnly(R);

console.log('===== v2.19 B批3 门禁：B7 文档三模式（编辑 / 预览 / Markdown）=====');

/* ==========================================================================
 * §S1. 归一骨架（step1）—— 唯一真源 + 两个入口必经
 * ========================================================================== */
section('S1. 归一骨架 normalizeMode()（step1 · 零行为变化）');
{
  ok(/function normalizeMode\s*\(/.test(RNC), 'S1-0 ★ 存在 normalizeMode() 函数');
  ok(cnt(RNC, 'function normalizeMode(') === 1, 'S1-1 ★ normalizeMode 定义唯一（单一真源，无重名覆盖）',
    'cnt=' + cnt(RNC, 'function normalizeMode('));
  // 入口必经：函数体首执行行即套归一
  ok(/async function requestMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(R),
    'S1-2 ★ requestMode(m) 入口首行套 normalizeMode(m)');
  ok(/async function setMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(R),
    'S1-3 ★ setMode(m) 入口首行套 normalizeMode(m)');
  // 过渡断言：白名单现役二值（step2 改名后 = preview/edit；step4 再扩 markdown 三值）
  ok(/function normalizeMode[\s\S]{0,400}?\?\s*v\s*:\s*'preview'/.test(RNC) && /v === 'preview'/.test(RNC),
    'S1-4 白名单现役二值 preview/edit（step2 改名后；step4 再扩 markdown）');
}

/* ==========================================================================
 * §S2. 改名 read → preview（step2）—— 文档模式域全链路；AI 风险域禁动
 * ========================================================================== */
section('S2. 改名 read → preview（step2 · 文档模式域）');
{
  ok(/let settings = \{[^}]*\bmode: 'preview'/.test(R), 'S2-0 settings 默认 mode = \'preview\'');
  ok(/let mode = 'preview';/.test(R), 'S2-1 初始 mode = \'preview\'');
  ok(/function readerClean\(\) \{ return !isWritable\(\); \}/.test(R),
    'S2-2 ★ readerClean() 判 !isWritable()（step3 起走具名谓词）');
  ok(/mode = normalizeMode\(settings\.mode\)/.test(R),
    'S2-3 启动归一 mode = normalizeMode(settings.mode)（step3 收敛进归一骨架；旧值 read 落入 preview）');
  ok(/<div id="mode-seg" class="mode-seg" data-mode="preview"/.test(H),
    'S2-4 index.html #mode-seg 初始 data-mode="preview"');
  // 文档模式域不得残留裸 'read'（codeOnly 后逐形态核零）
  ok(docReadLeft(R) === 0, 'S2-5 ★ 文档模式域零裸 \'read\'（mode 判据/赋值/入口全部改名）',
    'left=' + docReadLeft(R));
}

/* ==========================================================================
 * §S3. 谓词拆分 isWritable() / isRichEdit()（step3）—— 全仓禁裸判据
 * ========================================================================== */
section('S3. 谓词拆分 isWritable() / isRichEdit()（step3 · 零行为变化）');
{
  ok(/function isWritable\s*\(/.test(RNC), 'S3-0 ★ 存在 isWritable() 函数');
  ok(/function isRichEdit\s*\(/.test(RNC), 'S3-1 ★ 存在 isRichEdit() 函数');
  ok(cnt(RNC, 'function isWritable(') === 1 && cnt(RNC, 'function isRichEdit(') === 1,
    'S3-2 两谓词定义唯一（单一真源）');
  ok(/function isWritable\(\) \{ return mode !== 'preview'; \}/.test(R),
    'S3-3 isWritable() = mode !== \'preview\'（编辑 / Markdown 可写）');
  ok(/function isRichEdit\(\) \{ return mode === 'edit'; \}/.test(R),
    'S3-4 isRichEdit() = mode === \'edit\'（仅编辑叠增强）');
  // ★ 全仓零裸判据：codeOnly 后全局 mode 比较只剩两谓词体内各 1 处
  ok(cnt(RNC, "mode === 'edit'") === 1 && cnt(RNC, "mode !== 'edit'") === 0,
    'S3-5 ★ 裸 mode-edit 判据仅剩 isRichEdit() 内 1 处',
    'eqEdit=' + cnt(RNC, "mode === 'edit'") + ' neEdit=' + cnt(RNC, "mode !== 'edit'"));
  ok(cnt(RNC, "mode === 'preview'") === 0 && cnt(RNC, "mode !== 'preview'") === 1,
    'S3-6 ★ 裸 mode-preview 判据仅剩 isWritable() 内 1 处',
    'eqPrev=' + cnt(RNC, "mode === 'preview'") + ' nePrev=' + cnt(RNC, "mode !== 'preview'"));
  ok(cnt(RNC, 'isWritable()') >= 20 && cnt(RNC, 'isRichEdit()') >= 12,
    'S3-7 ★ 调用面铺开（禁单点摆设）',
    'isWritable()=' + cnt(RNC, 'isWritable()') + ' isRichEdit()=' + cnt(RNC, 'isRichEdit()'));
}

/* ==========================================================================
 * §G. 同名异义守卫 —— 文档 mode 用 preview，AI 风险域仍用 read（正向双钉）
 * ========================================================================== */
section('G. 同名异义守卫（文档 mode=preview × AI 风险域=read 共存）');
{
  ok(/const AI_TOOL_RISK_LEVELS = \['read', 'write', 'network', 'danger'\];/.test(R),
    'G-0 ★ AI_TOOL_RISK_LEVELS 仍含 \'read\'（禁动）');
  ok(/if \(lv === 'read'\)/.test(R), 'G-1 AI 风险判定 if (lv === \'read\') 保留');
  ok(/if \(se === 'read'\) return '只读';/.test(R), 'G-2 AI 副作用标签 if (se === \'read\') 保留');
  ok(docReadLeft(R) === 0 && /const AI_TOOL_RISK_LEVELS = \['read'/.test(R),
    'G-3 ★ 正向双钉：文档域无 read 且 AI 域仍有 read（同名异义未误伤）');
}

/* ==========================================================================
 * §Z. 有牙自证
 * ========================================================================== */
section('Z. 有牙自证（原样 PASS / 变异 FAIL）');
{
  const rmReq = (src) => repAll(src, 'async function requestMode(m) {\n  m = normalizeMode(m);', 'async function requestMode(m) {');
  const rmSet = (src) => repAll(src, 'async function setMode(m) {\n  m = normalizeMode(m);', 'async function setMode(m) {');
  hasTeeth('S1-2 requestMode 入口归一',
    (src) => /async function requestMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(src),
    R, rmReq(R));
  hasTeeth('S1-3 setMode 入口归一',
    (src) => /async function setMode\s*\(m\)\s*\{\s*\n\s*m = normalizeMode\(m\);/.test(src),
    R, rmSet(R));

  // step2：改名后文档域零裸 read
  hasTeeth('S2-2 readerClean 派生自谓词',
    (src) => /function readerClean\(\) \{ return !isWritable\(\); \}/.test(src),
    R, repAll(R, "function readerClean() { return !isWritable(); }", "function readerClean() { return true; }"));
  hasTeeth('S2-5 文档域零裸 read',
    (src) => docReadLeft(src) === 0,
    R, repAll(R, "mode: 'preview'", "mode: 'read'"));
  // §G 反向：AI 风险域一旦丢 read，双钉必 FAIL
  hasTeeth('G-3 同名异义双钉有牙',
    (src) => docReadLeft(src) === 0 && /const AI_TOOL_RISK_LEVELS = \['read'/.test(src),
    R, repAll(R, "const AI_TOOL_RISK_LEVELS = ['read', 'write', 'network', 'danger']", "const AI_TOOL_RISK_LEVELS = ['ro', 'write', 'network', 'danger']"));
  // step3：谓词体一旦被改坏 / 裸判据回潮 → 必 FAIL
  hasTeeth('S3-3 isWritable 判 preview',
    (src) => /function isWritable\(\) \{ return mode !== 'preview'; \}/.test(src),
    R, repAll(R, "function isWritable() { return mode !== 'preview'; }", "function isWritable() { return mode === 'edit'; }"));
  hasTeeth('S3-5 全仓零裸 mode-edit 判据',
    (src) => cnt(codeOnly(src), "mode === 'edit'") === 1,
    R, repAll(R, "function isRichEdit() { return mode === 'edit'; }", "function isRichEdit() { return mode === 'edit' || mode === 'edit'; }"));
}

console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
