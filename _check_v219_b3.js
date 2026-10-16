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
  // 过渡断言：step1 骨架白名单 = 现役二值（step2 起扩三值，本条届时更新）
  ok(/function normalizeMode[\s\S]{0,400}?\?\s*v\s*:\s*'read'/.test(RNC) && /v === 'read'/.test(RNC),
    'S1-4 白名单现役二值 read/edit（step1 零行为；step2 扩三值）');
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
}

console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
