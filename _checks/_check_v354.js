#!/usr/bin/env node
/**
 * v3.5.4 门禁：WYSIWYG 假 dirty 修复
 * 症状：没编辑过的文档，进「编辑」档再切走（预览/MD/换文档）→ 永远弹「文档已修改，保存？」
 * 根因：进档渲染 DOM → 出档 flushWys 把 DOM 反序列化回 md，turndown 风格归一
 *       （em/hr/换行等）与原文逐字节不一致 → wysWriteBack 派发 input → markDirty。
 * 修法：wysUserEdited 会话标记 —— 只有 isTrusted input 置位；归一化回写静默同步
 *       currentRaw（结构性操作/保存链依赖）但不派发 input、不标脏。
 * 牙：每条谓词均做 变异自证（pristine=true / mutated=false）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const REN = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label); }
}
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}

// ---- A 声明与置位 ----
ok(/let wysUserEdited = false;/.test(REN), 'A1 wysUserEdited 会话标记声明存在');
ok(/contentEl\.addEventListener\('input', \(e\) => \{[\s\S]{0,120}e\.isTrusted\) wysUserEdited = true/.test(REN),
  'A2 ★ 只有 isTrusted input 才置位（程序化 dispatch 不算编辑）');
hasTeeth('A2 isTrusted 置位',
  (s) => /contentEl\.addEventListener\('input', \(e\) => \{[\s\S]{0,120}e\.isTrusted\) wysUserEdited = true/.test(s),
  REN, REN.replace('if (e && e.isTrusted) wysUserEdited = true;', ''));

// ---- B wysWriteBack 分流：回写同步 → 静默口 → 派发口（函数体作用域，避免全文首次出现干扰）----
const wysFn = REN.slice(REN.indexOf('function wysWriteBack() {'), REN.indexOf('function flushWys() {'));
ok(wysFn.length > 0 && wysFn.length < 4200, 'B0 wysWriteBack 函数体提取（换行前结束）', 'len=' + wysFn.length);
const iRaw = wysFn.indexOf('  currentRaw = md;');
const iSilent = wysFn.indexOf('if (!wysUserEdited) return;');
const iEvt = wysFn.indexOf("editorEl.dispatchEvent(new Event('input', { bubbles: true }));");
ok(iRaw > -1 && iSilent > -1 && iEvt > -1 && iRaw < iSilent && iSilent < iEvt,
  'B1 ★ 次序：currentRaw 同步 → 「没编辑」静默口 → input 派发（归一化不越口）',
  'iRaw=' + iRaw + ' iSilent=' + iSilent + ' iEvt=' + iEvt);
hasTeeth('B1 静默口分流',
  (s) => { const f = s.slice(s.indexOf('function wysWriteBack() {'), s.indexOf('function flushWys() {')); const a = f.indexOf('  currentRaw = md;'), b = f.indexOf('if (!wysUserEdited) return;'), c = f.indexOf("editorEl.dispatchEvent(new Event('input', { bubbles: true }));"); return a > -1 && b > -1 && c > -1 && a < b && b < c; },
  REN, REN.replace('if (!wysUserEdited) return;        // v3.5.4：归一化回写到此为止（不标脏）；结构性操作在调用点 markDirty()', ''));
// 归一化仍回写 currentRaw（插表格 / 保存链依赖 currentRaw 与 DOM 一致 —— 不回写会静默丢新表）
ok(/if \(md === editorEl\.value && md === currentRaw\) return; \/\/ 无变化不折腾[\s\S]{0,260}editorEl\.value = md;[\s\S]{0,400}currentRaw = md;[\s\S]{0,90}if \(!wysUserEdited\) return;/.test(wysFn),
  'B2 ★ 归一化也回写 currentRaw（插表格/保存链依赖；只少派发 input 不少回写）');
ok(/wysUserEdited[\s\S]{0,80}结构性操作[\s\S]{0,80}markDirty/.test(REN) || /结构性操作在调用点 markDirty/.test(REN),
  'B3 注释钉住契约：结构性操作靠调用点显式 markDirty（不依赖本函数）');

// ---- C 生命周期：进档重置 / 出档作废 ----
ok(/WYSIWYG\.enter\(contentEl\);[\s\S]{0,120}enhanceTables\(contentEl\);[\s\S]{0,80}wysUserEdited = false;[\s\S]{0,120}wysDomRel = currentRel;/.test(REN),
  'C1 ★ 进档（渲染完成）重置 wysUserEdited（渲染本身不算编辑）');
hasTeeth('C1 进档重置',
  (s) => /WYSIWYG\.enter\(contentEl\);[\s\S]{0,120}enhanceTables\(contentEl\);[\s\S]{0,80}wysUserEdited = false;[\s\S]{0,120}wysDomRel = currentRel;/.test(s),
  REN, REN.replace('      wysUserEdited = false;   // v3.5.4：进档（或切新文档进档）重置——渲染本身不算用户编辑', ''));
ok(/wysDomRel = null;[^\n]*标记作废[\s\S]{0,90}wysUserEdited = false;[\s\S]{0,90}\/\/ v3\.5\.4：会话结束/.test(REN),
  'C2 ★ setMode 出档：wysDomRel 作废的同时 wysUserEdited 作废（同口径）');
hasTeeth('C2 setMode 出档作废',
  (s) => /wysDomRel = null;[\s\S]{0,80}wysUserEdited = false;[\s\S]{0,80}\/\/ v3.5.4：会话结束/.test(s),
  REN, REN.replace('    wysUserEdited = false;               // v3.5.4：会话结束，编辑标记一并作废', ''));
ok(/function renderBinaryCurrent[\s\S]{0,900}wysDomRel = null;[\s\S]{0,80}wysUserEdited = false;[\s\S]{0,60}\/\/ v3.5.4：同 setMode 出档口径/.test(REN),
  'C3 ★ renderBinaryCurrent 出档同口径作废');
hasTeeth('C3 binary 出档作废',
  (s) => /wysDomRel = null;[\s\S]{0,80}wysUserEdited = false;[\s\S]{0,60}\/\/ v3.5.4：同 setMode 出档口径/.test(s),
  REN, REN.replace('      wysUserEdited = false; // v3.5.4：同 setMode 出档口径', ''));

// ---- D 不回归：真编辑仍完整走 dirty 链 ----
ok(/editorEl\.value = md;[\s\S]{0,400}currentRaw = md;[\s\S]{0,90}if \(!wysUserEdited\) return;[\s\S]{0,160}editorEl\.dispatchEvent\(new Event\('input'/.test(wysFn),
  'D1 ★ 编辑过的会话仍派发 input → markDirty → 保存链（不因修复丢真脏）');
ok(/function markDirty\(\) \{[\s\S]{0,120}dirty = true;/.test(REN), 'D2 markDirty 主链未被触碰');
ok(/contentEl\.addEventListener\('input'[\s\S]{0,260}wysFlushTimer = setTimeout/.test(REN), 'D3 防抖回写接线仍在（300ms）');

// ---- E 骨架恒等 ----
ok(!/ipcMain\.handle\(/.test(REN), 'E1 renderer.js 零 ipcMain.handle 调用（渲染层零 IPC，注释不计）');

console.log('\n============================================');
console.log('  v3.5.4 WYSIWYG 假 dirty 门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
console.log('============================================');
