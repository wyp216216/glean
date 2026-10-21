#!/usr/bin/env node
/**
 * v3.3 批次一（V3.3.0 REQ #1）门禁：编辑态编辑区默认占满主界面
 *   ① styles.css 追加段存在，且含 `max-width: none` + `min-height: 100%`（逐字锚）
 *   ② styles.css:2047 的 `#content` 原行**逐字未改**（反向钉：只许另起同选择器追加，不许改写原行）
 *   ③ 依赖锚仍在：renderer 的类添加 / 移除点、applyContentWidth（四档语义不变）、
 *      #reader 的 flex:1、编辑态 dashed 描边、双栏宽度公式
 *   ④ 本门禁自带 hasTeeth 有牙自证（变异锚均为本批新增字符串或本批直接依赖的原行）
 *
 * ★ 为什么 ② 要做「逐字 + 行号」双钉：
 *   原行是阅读版心的唯一真源（四档行宽设置全靠它）。若为了「编辑态全宽」去改写它，
 *   阅读/预览档的行宽设置会一起失效 —— 那正是验收标准 3「预览档不动」。
 *   故本批只允许**另起同选择器**追加（后面声明+特异性都够），原行一个字符都不许碰。
 *   行号同为钉：2047 变了说明有人在这行上方插/删了内容，必须显式确认（重基线）后放行。
 *
 * EOL 约定：readSrc() 归一换行（_check_eol.js 的 E2 按 readSrc('renderer.js') 字面识别被测对象）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const R = readSrc('renderer.js'); // E2 锚：本门禁确实切 renderer.js
const C = readSrc('styles.css');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); return; }
  fail++; fails.push(name);
  console.log('  \u2717 ' + name + (extra ? '  ' + extra : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, fn, src, mutated) {
  let pristine = false;
  try { pristine = fn(src) === true; } catch (_) { pristine = false; }
  if (mutated == null) {
    fail++; fails.push('[变异空转] ' + name);
    console.log('  \u2717 [变异空转] ' + name + '（锚没命中源码）');
    return;
  }
  let mut = false;
  try { mut = fn(mutated) === true; } catch (_) { mut = false; }
  if (pristine === true && mut === false) {
    pass++; console.log('  \u2713 有牙：' + name + '  pristine=true mutated=false');
    return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红：' + name + '  pristine=' + pristine + ' mutated=' + mut);
}
function repAll(s, from, to) { const m = s.split(from).join(to); return m === s ? null : m; }
function sliceFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  const j = src.indexOf('{', i);
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  return '';
}
const stripC = (s) => String(s || '').replace(/\/\*[\s\S]*?\*\//g, '');
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;

// ---------- 本批的两条逐字锚（改动即须显式重基线） ----------
// ① 阅读版心原行（styles.css:2047）：一个字符都不许动
const ORIG_CONTENT_LINE = '#content { max-width: min(var(--content-max, 720px), calc(100% - 64px)); margin: 0 auto; padding: 48px 48px 96px; }';
// ② 本批追加段（styles.css:2058 起）：编辑态放开版心 + 撑满视口高
const V33_ANCHOR = 'v3.3.0（REQ #1）编辑态编辑区默认占满主界面';
const V33_RULE = '#content.wysiwyg-editing { max-width: none; min-height: 100%; }';

// 追加段切片：从本批注释块头到该规则的 `}`（含注释，便于一起做「零字面色值」扫描）
function v33Seg(css) {
  const s = String(css || '');
  const i = s.indexOf(V33_ANCHOR);
  if (i < 0) return '';
  const k = s.indexOf('#content.wysiwyg-editing', i);
  if (k < 0) return '';
  const e = s.indexOf('}', k);
  if (e < 0) return '';
  return s.slice(i, e + 1);
}
// 只取规则体（去注释后判断声明本身）
function v33Rule(css) {
  const seg = v33Seg(css);
  const k = seg.indexOf('#content.wysiwyg-editing');
  return k < 0 ? '' : seg.slice(k);
}

// ==========================================================================
section('A. styles.css 追加段：编辑态放开版心 + 撑满视口高（逐字锚）');
// ==========================================================================
const SEG = v33Seg(C);
ok(SEG.length > 0, 'A0 \u2605 切到 v3.3 追加段（切片非空才谈得上后面断言）', 'len=' + SEG.length);
ok(SEG.indexOf(V33_RULE) >= 0,
  'A1 \u2605 追加段逐字含 `' + V33_RULE + '`（max-width: none + min-height: 100% 一条不落）');
ok(/max-width:\s*none/.test(v33Rule(C)),
  'A2 \u2605 max-width: none —— 编辑面不再受 --content-max 四档约束（验收标准 1）');
ok(/min-height:\s*100%/.test(v33Rule(C)),
  'A3 \u2605 min-height: 100% —— 内容只有一行时编辑面不塌成一条（验收标准 2）');
ok(!/!important/.test(stripC(v33Rule(C))),
  'A4 追加段不用 !important（优先级靠 (1,1,0) > (1,0,0) 解决，不引入 !important 军备竞赛）');
ok(SEG.length > 0 && !LITCOLOR_RE.test(stripC(SEG)),
  'A5 \u2605 追加段零字面色值（只用 none / 100% 关键字，02 §5.2 token 纪律）',
  (stripC(SEG).match(LITCOLOR_RE) || ['-'])[0]);
ok(/\.wysiwyg-editing/.test(V33_RULE) && !/#content(?!\.wysiwyg-editing)/.test(stripC(v33Rule(C)).slice(V33_RULE.indexOf('{'))),
  'A6 选择器只挂编辑档载体类 .wysiwyg-editing（不裸写 #content，预览/源码档零影响）');

// ==========================================================================
section('B. 反向钉：styles.css:2047 阅读版心原行逐字未改（只许追加，不许改写）');
// ==========================================================================
{
  const LINES = C.split('\n');
  const at2047 = String(LINES[2046] || '');
  ok(C.indexOf(ORIG_CONTENT_LINE) >= 0,
    'B1 \u2605 原行逐字存在（一个字符未改：max-width / margin / padding 三段全在）');
  ok(at2047 === ORIG_CONTENT_LINE,
    'B2 \u2605 原行仍在第 2047 行（行号也是钉：变了说明上方插/删，须显式重基线）',
    'line2047=' + JSON.stringify(at2047.slice(0, 42)) + '…');
  // 原行唯一性：出现两次说明有人复制粘贴出第二条阅读版心规则（行为将取决于顺序，不可接受）
  const n = (C.split(ORIG_CONTENT_LINE).length - 1);
  ok(n === 1, 'B3 原行全仓唯一（多条同规则 = 版心行为取决于声明顺序）', 'n=' + n);
  // 四档语义真源未被本批触碰：applyContentWidth 仍写 --content-max，且不知道编辑态的存在
  const acw = sliceFn(R, 'applyContentWidth');
  ok(acw.length > 40
    && /setProperty\('--content-max'/.test(acw)
    && !/wysiwyg|wysEditing|isWys/.test(acw),
    'B4 \u2605 applyContentWidth 未动：仍只写 --content-max 四档，且完全不感知编辑态（验收标准 3）',
    'len=' + acw.length);
}

// ==========================================================================
section('C. 依赖锚：编辑态载体类 / 滚动容器 / 描边 / 双栏公式（本批依赖它们成立）');
// ==========================================================================
ok(/contentEl\.classList\.add\('wysiwyg-editing'\);/.test(R),
  'C1 \u2605 编辑档进档添加 .wysiwyg-editing（本批选择器的作用对象，锚在 renderer 进档分支）');
ok(/contentEl\.classList\.remove\('wysiwyg-editing'\);/.test(R),
  'C2 出编辑档移除 .wysiwyg-editing（否则回预览仍全宽 = 预览档被污染）');
ok(/#reader \{ flex: 1; overflow-y: auto; position: relative; \}/.test(C),
  'C3 \u2605 #reader 仍是 flex:1 的确定高度滚动容器（min-height: 100% 的百分比基准就在这）');
ok(/#content\.wysiwyg-editing \{ outline: 1px dashed var\(--line\); outline-offset: 12px; border-radius: 8px; \}/.test(C),
  'C4 \u2605 编辑态 dashed 描边原样（验收标准 4：新宽度下描边仍环绕整个编辑面；outline 不参与布局）');
ok(/max-width: calc\(min\(var\(--content-max, 720px\), \(100% - 64px - 48px\) \/ 2\) \* 2 \+ 48px\);/.test(C),
  'C5 \u2605 双栏宽度公式原样（验收标准 5：栏宽仍按 --content-max 收窄，不随编辑态全宽溢出）');
ok(/body\[data-columns='2'\] #content \{/.test(C),
  'C6 双栏选择器 (1,1,1) 仍高于本批 (1,1,0) —— 分栏态语义优先，这条是 C5 生效的原因');

// ==========================================================================
section('D. 有牙自证（变异锚：本批新增字符串 + 本批直接依赖的原行）');
// ==========================================================================
hasTeeth('A2 变异：删掉追加段的 max-width: none \u2192 编辑面回落到阅读版心（用户截图那颗问题复现）',
  (s) => /max-width:\s*none/.test(v33Rule(s)),
  C, repAll(C, V33_RULE, '#content.wysiwyg-editing { min-height: 100%; }'));
hasTeeth('A3 变异：删掉 min-height: 100% \u2192 一行内容时编辑面塌成一条',
  (s) => /min-height:\s*100%/.test(v33Rule(s)),
  C, repAll(C, V33_RULE, '#content.wysiwyg-editing { max-width: none; }'));
hasTeeth('B1 变异：改写第 2047 行（48px 96px \u2192 48px 64px）\u2192 阅读版心真源被动过',
  (s) => String(s).indexOf(ORIG_CONTENT_LINE) >= 0,
  C, repAll(C, ORIG_CONTENT_LINE, ORIG_CONTENT_LINE.replace('96px; }', '64px; }')));
hasTeeth('B3 变异：复制出第二条同规则 \u2192 版心行为取决于声明顺序',
  (s) => (String(s).split(ORIG_CONTENT_LINE).length - 1) === 1,
  C, repAll(C, ORIG_CONTENT_LINE, ORIG_CONTENT_LINE + '\n' + ORIG_CONTENT_LINE));
hasTeeth('C1 变异：删掉进档类添加点 \u2192 追加段永不生效（样式写在空气上）',
  (s) => /contentEl\.classList\.add\('wysiwyg-editing'\);/.test(s),
  R, repAll(R, "contentEl.classList.add('wysiwyg-editing');", ''));
hasTeeth('C3 变异：摘掉 #reader 的 flex:1 \u2192 min-height:100% 失去百分比基准',
  (s) => /#reader \{ flex: 1; overflow-y: auto; position: relative; \}/.test(s),
  C, repAll(C, '#reader { flex: 1; overflow-y: auto; position: relative; }',
    '#reader { overflow-y: auto; position: relative; }'));
hasTeeth('C5 变异：双栏公式改成不限宽 \u2192 分栏态跟着全宽，横向滚动回归',
  (s) => /max-width: calc\(min\(var\(--content-max, 720px\), \(100% - 64px - 48px\) \/ 2\) \* 2 \+ 48px\);/.test(s),
  C, repAll(C, 'max-width: calc(min(var(--content-max, 720px), (100% - 64px - 48px) / 2) * 2 + 48px);',
    'max-width: none;'));
hasTeeth('A5 变异：往追加段塞字面色值 \u2192 token 纪律破口',
  (s) => { const seg = v33Seg(s); return seg.length > 0 && !LITCOLOR_RE.test(stripC(seg)); },
  C, repAll(C, V33_RULE, '#content.wysiwyg-editing { max-width: none; min-height: 100%; color: #f56c6c; }'));
hasTeeth('C4 变异：删掉 dashed 描边 \u2192 编辑态「现在可编辑」提示消失（验收标准 4）',
  (s) => /#content\.wysiwyg-editing \{ outline: 1px dashed var\(--line\); outline-offset: 12px; border-radius: 8px; \}/.test(s),
  C, repAll(C, '#content.wysiwyg-editing { outline: 1px dashed var(--line); outline-offset: 12px; border-radius: 8px; }',
    '#content.wysiwyg-editing { border-radius: 8px; }'));

// ==========================================================================
console.log('\n============================================');
console.log('  v3.3 REQ #1 编辑态占满主界面门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
if (fail) {
  console.log('失败明细：');
  fails.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
console.log('结果：ALL PASS');
