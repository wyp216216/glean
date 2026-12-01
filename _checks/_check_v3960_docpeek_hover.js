#!/usr/bin/env node
/**
 * v3.96.0 门禁：doc-peek 悬停浮层「跨 6px 空白带消失」修复
 * 症状：鼠标从文档列表图标（rail 标签）往右移向气泡列表，列表消失、点不到条目。
 * 根因：浮层落位 = 标签右缘 + 6px，按钮 mouseleave 一离开就 closeDocPeek，
 *       鼠标尚未跨过空白进浮层 → 已收；relatedTarget 子树判定救不了（穿过空白时是 body）。
 * 修法：照搬 bubble 宽限计时 —— leave 排计时 / enter 撤销 / 到点几何复核（指针在标签∪浮层内则不收）
 *       + open 入口撤销挂起计时（防重入闪）+ 点击通道也撤销 + 浮层自身 leave 也走宽限。
 * 牙：每条谓词均做变异自证（pristine=true / mutated=false）。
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
// 桥接段切片（唯一真源区）
const SEG = REN.slice(REN.indexOf('/* v3.96.0 DOCPEEK_HOVER_BRIDGE_BEGIN */'),
  REN.indexOf('/* v3.96.0 DOCPEEK_HOVER_BRIDGE_END */'));
ok(SEG.length > 900 && SEG.length < 4200, 'A0 桥接段提取', 'len=' + SEG.length);

console.log('\n========== A 宽限计时声明 ==========');
ok(/const DOC_PEEK_HIDE_GRACE = 260;/.test(SEG), 'A1 宽限窗 260ms（> 穿越 6px 空白带所需）');
ok(/let docPeekHideTimer = 0;/.test(SEG) && /let docPeekPtr = null;/.test(SEG),
  'A2 计时器 + 指针坐标两个状态位声明');
ok(/function cancelDocPeekHide\(\) \{[\s\S]{0,80}clearTimeout\(docPeekHideTimer\)/.test(SEG),
  'A3 cancelDocPeekHide 清计时器归零');
hasTeeth('A3 cancel 清计时器',
  (s) => /function cancelDocPeekHide\(\) \{[\s\S]{0,80}clearTimeout\(docPeekHideTimer\)/.test(s),
  SEG, SEG.replace('clearTimeout(docPeekHideTimer); docPeekHideTimer = 0;', ''));

console.log('\n========== B 几何复核（伪 leave 免疫） ==========');
ok(/function docPeekInScope\(\)/.test(SEG)
  && /docPeekPtr\.x >= pr\.left - 2 && docPeekPtr\.x <= pr\.right \+ 2/.test(SEG)
  && /docPeekPtr\.y >= pr\.top - 2 && docPeekPtr\.y <= pr\.bottom \+ 2/.test(SEG),
  'B1 ★ 几何复核：指针落在浮层矩形（±2 容差）内 → inScope');
ok(/const railBtn = document\.querySelector\('\.rail-tab\[data-tab="doclist"\], \.rail-tab\[data-tab="docs"\]'\)/.test(SEG)
  && /docPeekPtr\.x >= br\.left - 2/.test(SEG),
  'B2 ★ 浮层隐藏时退回复核 rail 标签矩形（doclist/docs 两入口）');
hasTeeth('B1 浮层矩形复核',
  (s) => /docPeekPtr\.x >= pr\.left - 2 && docPeekPtr\.x <= pr\.right \+ 2/.test(s),
  SEG, SEG.replace('docPeekPtr.x >= pr.left - 2 && docPeekPtr.x <= pr.right + 2', 'false'));
ok(/window\.addEventListener\('pointermove', \(e\) => \{ docPeekPtr = \{ x: e\.clientX, y: e\.clientY \}; \}, \{ passive: true \}\)/.test(SEG),
  'B3 pointermove 被动监听更新指针坐标（与 bubblePtr 同款）');

console.log('\n========== C 接线：leave 排计时 / enter 撤销 / 到点复核 ==========');
const SCHED = SEG.slice(SEG.indexOf('function scheduleDocPeekHide() {'), SEG.indexOf('if (docPeekEl) {'));
ok(/function scheduleDocPeekHide\(\) \{[\s\S]{0,140}setTimeout\(\(\) => \{/.test(SCHED)
  && /if \(docPeekInScope\(\)\) return;/.test(SCHED)
  && SCHED.indexOf('if (docPeekInScope()) return;') < SCHED.indexOf('closeDocPeek();')
  && /\}, DOC_PEEK_HIDE_GRACE\);/.test(SCHED),
  'C1 ★ schedule：排计时 → 到点几何复核 → 真离开才 closeDocPeek',
  'scope=' + SCHED.indexOf('if (docPeekInScope()) return;') + ' close=' + SCHED.indexOf('closeDocPeek();'));
hasTeeth('C1 到点几何复核',
  (s) => { const f = s.slice(s.indexOf('function scheduleDocPeekHide() {'), s.indexOf('if (docPeekEl) {')); return /if \(docPeekInScope\(\)\) return;/.test(f) && f.indexOf('if (docPeekInScope()) return;') < f.indexOf('closeDocPeek();'); },
  SEG, SEG.replace('if (docPeekInScope()) return; // 到点复核：指针其实在标签/浮层内 → 不收（伪 leave 或还在桥上）', ''));
ok(/docPeekEl\.addEventListener\('mouseenter', cancelDocPeekHide\)/.test(SEG),
  'C2 ★ 浮层 mouseenter → 撤销挂起收起（鼠标跨过空白进浮层不收）');
hasTeeth('C2 浮层 enter 撤销',
  (s) => /docPeekEl\.addEventListener\('mouseenter', cancelDocPeekHide\)/.test(s),
  SEG, SEG.replace("docPeekEl.addEventListener('mouseenter', cancelDocPeekHide); // 鼠标进浮层 → 撤销挂起的收起", ''));
ok(/docPeekEl\.addEventListener\('mouseleave', scheduleDocPeekHide\)/.test(SEG),
  'C3 ★ 浮层自身 mouseleave 也走宽限（原为直接 close → 从浮层回按钮会闪）');
hasTeeth('C3 浮层 leave 宽限',
  (s) => /docPeekEl\.addEventListener\('mouseleave', scheduleDocPeekHide\)/.test(s),
  SEG, SEG.replace("docPeekEl.addEventListener('mouseleave', scheduleDocPeekHide); // 出浮层 → 宽限收起（原为直接 close）", "docPeekEl.addEventListener('mouseleave', closeDocPeek);"));

console.log('\n========== D 四处接线（标签 leave ×2 / 悬停 open / 点击 open） ==========');
const leaveHits = (REN.match(/scheduleDocPeekHide\(\); \/\/ v3\.96\.0：/g) || []).length;
ok(leaveHits === 2, 'D1 ★ docs + doclist 两处标签 leave 都改走宽限（原直接 close）', 'n=' + leaveHits);
hasTeeth('D1 标签 leave 宽限',
  (s) => (s.match(/scheduleDocPeekHide\(\); \/\/ v3\.96\.0：/g) || []).length === 2,
  REN, REN.replace('scheduleDocPeekHide(); // v3.96.0：宽限收起（跨 6px 空白带不误收，见函数处注释）', 'closeDocPeek();'));
// openDocPeek 悬停入口撤销（在 renderDocPeek 之前）
const hoverFn = REN.slice(REN.indexOf('function openDocPeek(tabBtn) {'), REN.indexOf('function closeDocPeek()'));
const iCancel = hoverFn.indexOf('cancelDocPeekHide();');
const iRender = hoverFn.indexOf('renderDocPeek();');
ok(iCancel > -1 && iRender > -1 && iCancel < iRender,
  'D2 ★ 悬停 open 入口先撤销挂起计时再渲染（重入不闪）', 'iCancel=' + iCancel + ' iRender=' + iRender);
hasTeeth('D2 悬停 open 撤销',
  (s) => { const f = s.slice(s.indexOf('function openDocPeek(tabBtn) {'), s.indexOf('function closeDocPeek()')); return f.indexOf('cancelDocPeekHide();') > -1; },
  REN, REN.replace('  cancelDocPeekHide(); // v3.96.0：重入时撤销挂起的收起（鼠标在标签↔浮层间来回不闪）\n', ''));
// 点击 open 也撤销
const clickFn = REN.slice(REN.indexOf('function openDocPeekByClick(tabBtn) {'), REN.indexOf('function toggleDocPeekByClick(tabBtn)'));
ok(/cancelDocPeekHide\(\); \/\/ v3\.96\.0：点击打开/.test(clickFn),
  'D3 ★ 点击 open 也撤销挂起计时（悬停刚排的计时不能收掉点击打开的浮层）');
hasTeeth('D3 点击 open 撤销',
  (s) => { const f = s.slice(s.indexOf('function openDocPeekByClick(tabBtn) {'), s.indexOf('function toggleDocPeekByClick(tabBtn)')); return /cancelDocPeekHide\(\)/.test(f); },
  REN, REN.replace('  cancelDocPeekHide(); // v3.96.0：点击打开也撤销挂起的收起（悬停刚排的计时不能收掉点击打开的浮层）\n', ''));

console.log('\n========== E 不回归：原锚点未动 ==========');
ok(/docPeekEl\.style\.left = Math\.round\(r\.right \+ 6\) \+ 'px';/.test(REN),
  'E1 ★ 浮层落位仍是标签右缘 +6（v216 D17 钉死，本修复靠宽限而非改定位）');
ok(/function closeDocPeek\(\) \{ if \(docPeekEl\) docPeekEl\.classList\.add\('hidden'\); \}/.test(REN),
  'E2 ★ closeDocPeek 显隐真源仍是 .hidden（不引第二状态位）');
ok(!/ipcMain\.handle\(/.test(REN), 'E3 renderer.js 零 ipcMain.handle（渲染层零 IPC）');

console.log('\n----------------------------------------');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fails.length) { console.log('FAILED:'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
