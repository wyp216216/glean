'use strict';
/* ============================================================================
 * _check_v3155_preview_selbar.js —— v3.15.5「分栏预览窗格选区浮条」专项门禁
 *
 * 背景（能力有、入口断 第 2 例，接 v3.15.4 阅读态勾待办）：
 *   v3.12.4 的 #read-selbar 只认预览档（mode='preview'，阅读根=#content）；
 *   编辑+分栏预览（body[data-preview='on']）时 #preview-pane 也是阅读面，
 *   选中文字却无任何浮条（#selbar 九动作锚在 cm 选区）→ 摘录/复制/问AI 入口断。
 *   竞品口径：Cubox 核心循环 = 「阅读中划下打动你的句子」（划词采集是阅读面的标配，
 *   不是编辑态的专属）；Readwise Reader 全部阅读面（含分栏/原文档）均出高亮浮条。
 *
 * 覆盖：
 *   A 静态：V3155 区段成对 / readSelRootEl 三分支 / readSelInfo 用阅读根 /
 *           mouseup 触发面扩 / 零新增 IPC / 零 innerHTML / v3.12.4 旧门禁已加强
 *   B vm 真跑：readSelRootEl 四态矩阵（预览档 / 分栏开 / 分栏关 / 无 dataset）、
 *           readSelInfo 六态（分栏内选中 / 编辑器选中不误弹 / 分栏关不弹 /
 *           预览档回归 / 空选区 / 无 getSelection 静默）
 *   C 带牙（4 组）：摘分栏分支 / 阅读根比较换回 contentEl / mouseup 摘 previewPaneOn /
 *           摘预览档分支（v3.12.4 回归必翻红）
 *
 * 口径：fs 直读，不含 readSrc+renderer.js 字面（E2 touchesRenderer 基线 109 不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const G124 = read('_check_v3124_bugfix.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const S_START = '/* V3155_READSEL2_BEGIN */';
const S_END = '/* V3155_READSEL2_END */';
function region(src) {
  const s = src == null ? R : src;
  const i = s.indexOf(S_START);
  const j = s.indexOf(S_END);
  return (i >= 0 && j > i) ? s.slice(i, j + S_END.length) : '';
}
/** v3.12.4 区段里的 readSelInfo（vm 真跑对象之一） */
function readSelInfoSrc(src) {
  const s = src == null ? R : src;
  const i = s.indexOf('function readSelInfo() {');
  const j = s.indexOf('function hideReadSelbar() {');
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}

// ---------- vm 沙箱 ----------
function mkSel(opts) {
  const o = opts || {};
  const anchor = o.anchor || null;   // 已是链头（自身或祖先链由测试搭）
  return {
    isCollapsed: !!o.collapsed,
    rangeCount: o.noRange ? 0 : 1,
    toString: () => (o.text === undefined ? '分栏里选中的一段话' : o.text),
    anchorNode: anchor,
    focusNode: anchor,
    getRangeAt: () => ({ getBoundingClientRect: () => ({ left: 10, top: 10, width: 50, height: 20 }) }),
  };
}
/** 搭一条 parentNode 链：leaf → … → root（root.parentNode=null 截断） */
function chainTo(root, depth) {
  let node = { parentNode: null };
  for (let i = 0; i < (depth || 1); i++) node = { parentNode: node };
  node.parentNode = root; // 最深叶子挂在 root 子树里
  return node;
}
function mkEnv(opts) {
  const o = opts || {};
  const bodyDataset = o.noDataset ? undefined : { preview: o.preview || 'off' };
  const env = {
    console,
    isPreview: () => !!o.isPreview,
    currentRel: o.rel === undefined ? '笔记/示例.md' : o.rel,
    contentEl: o.contentEl || { __tag: 'contentEl' },
    previewPaneEl: o.previewPaneEl || { __tag: 'previewPaneEl' },
    document: { body: { dataset: bodyDataset } },
    window: o.noGetSelection ? {} : { getSelection: () => mkSel(o.sel || {}) },
  };
  const rs = readSelInfoSrc(o.src);
  const src = region(o.src) + '\n' + (rs ? rs + '\n' : '')
    + '\n;globalThis.__x = { previewPaneOn: previewPaneOn, readSelRootEl: readSelRootEl' + (rs ? ', readSelInfo: readSelInfo' : '') + ' };';
  try {
    vm.runInNewContext(src, env, { timeout: 5000 });
    env.__x = env.__x || null;
    return env;
  } catch (e) {
    if (o.verbose) console.log('sandbox error:', e && e.message);
    return null;
  }
}

// ---------- 带牙 ----------
function teeth(checkFn, src, from, to, label) {
  const mutated = String(src).split(from).join(to);
  if (mutated === src) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

/** B 组核心断言（供牙复用）：分栏开+窗格内选中 → 必须出信息（src=待测源，含变异版）
 *  readSelInfo 恒以真源前置；src 里若带变异版（T2）则后声明覆盖 → 变异生效。 */
function expectSplitSelWorks(src) {
  const pane = { __tag: 'pane' };
  const code = readSelInfoSrc() + '\n' + String(src || '');
  const env = {
    console,
    isPreview: () => false,
    currentRel: '笔记/示例.md',
    contentEl: { __tag: 'contentEl' },
    previewPaneEl: pane,
    document: { body: { dataset: { preview: 'on' } } },
    window: { getSelection: () => mkSel({ anchor: chainTo(pane, 2) }) },
  };
  let x = null;
  try {
    vm.runInNewContext(code + '\n;globalThis.__x = { readSelInfo: readSelInfo };', env, { timeout: 5000 });
    x = env.__x;
  } catch (e) { console.log('  sandbox error:', e && e.message); }
  const info = x && x.readSelInfo && x.readSelInfo();
  if (!info || info.text !== '分栏里选中的一段话') { fail++; fails.push('B-分栏选区'); }
}

// ==================================================================
section('A 静态（fs 直读）');
const REG = region();
ok(!!REG, 'A1 renderer.js 有 v3.15.5 区段（V3155_READSEL2_START/END 成对）');
ok(/function previewPaneOn\(\) \{[\s\S]*?document\.body\.dataset\.preview === 'on'/.test(REG),
  'A2 previewPaneOn：唯一显隐真源 = body[data-preview=\'on\']（applyPreview 写入）');
ok(/function readSelRootEl\(\) \{[\s\S]*?if \(isPreview\(\)\) return contentEl;[\s\S]*?if \(previewPaneOn\(\)\) return previewPaneEl;[\s\S]*?return null;/.test(REG),
  'A3 readSelRootEl 三分支：预览档=#content / 分栏开=#preview-pane / 其余=null');
ok(/const rootEl = readSelRootEl\(\);/.test(readSelInfoSrc()) && /if \(cur === rootEl\) \{ inside = true; break; \}/.test(R),
  'A4 readSelInfo 消费阅读根（锚点落在阅读根子树内才成立）');
ok(/document\.addEventListener\('mouseup', \(\) => \{ if \(isPreview\(\) \|\| previewPaneOn\(\)\) setTimeout\(syncReadSelbar, 0\); \}\);/.test(R),
  'A5 mouseup 触发面：预览档 || 分栏预览开');
ok(!/window\.api\./.test(REG), 'A6 零新增 IPC（区段内无 window.api 直调）');
ok(!/innerHTML/.test(REG), 'A7 零 innerHTML（纪律）');
ok(/previewPaneOn\(\) \{[\s\S]*?typeof document !== 'undefined'/.test(REG), 'A8 document 守卫（门禁 vm 无 document 不炸）');
ok(/E2b ★ v3\.15\.5 阅读面根唯一真源/.test(G124) && /E7 mouseup 触发（预览档 \|\| 分栏预览开/.test(G124) && /E6 选区锚点必须落在当前阅读根子树内/.test(G124),
  'A9 旧门禁 v3.12.4 已加强（E2b/E6/E7 新口径，未删断言）');

// ==================================================================
section('B vm 真跑');
(function bRootMatrix() {
  const e1 = mkEnv({ isPreview: true });
  ok(e1.__x && e1.__x.readSelRootEl() === e1.contentEl, 'B1 预览档 → 根=#content（v3.12.4 原口径回归）');
  const e2 = mkEnv({ preview: 'on' });
  ok(e2.__x && e2.__x.readSelRootEl() === e2.previewPaneEl, 'B2 分栏开 → 根=#preview-pane');
  const e3 = mkEnv({ preview: 'off' });
  ok(e3.__x && e3.__x.readSelRootEl() === null, 'B3 分栏关 + 非预览档 → null（纯编辑态不接管）');
  const e4 = mkEnv({ noDataset: true });
  ok(e4.__x && e4.__x.readSelRootEl() === null, 'B4 无 dataset → null（不炸）');
  const e5 = mkEnv({ isPreview: true, preview: 'on' });
  ok(e5.__x && e5.__x.readSelRootEl() === e5.contentEl, 'B5 预览档优先（即便 dataset 残留 on，仍归 #content）');
})();
(function bInfoMatrix() {
  const pane = { __tag: 'pane' };
  const e6 = mkEnv({ preview: 'on', previewPaneEl: pane, sel: { anchor: chainTo(pane, 2) } });
  const i6 = e6.__x && e6.__x.readSelInfo();
  ok(!!i6 && i6.text === '分栏里选中的一段话' && !!i6.range, 'B6 分栏窗格内选中 → 出信息（本跑主目标）');
  const editorRoot = { __tag: 'cm' };
  const e7 = mkEnv({ preview: 'on', previewPaneEl: pane, sel: { anchor: chainTo(editorRoot, 2) } });
  ok(e7.__x && e7.__x.readSelInfo() === null, 'B7 编辑器选区不误弹（锚点不在阅读根子树）');
  const e8 = mkEnv({ preview: 'off', sel: { anchor: chainTo(pane, 2) } });
  ok(e8.__x && e8.__x.readSelInfo() === null, 'B8 分栏关 + 非预览档 → null（有选区也不弹）');
  const ce = { __tag: 'content' };
  const e9 = mkEnv({ isPreview: true, contentEl: ce, sel: { anchor: chainTo(ce, 1) } });
  const i9 = e9.__x && e9.__x.readSelInfo();
  ok(!!i9 && i9.text === '分栏里选中的一段话', 'B9 预览档 #content 内选中 → 仍出（v3.12.4 行为等价）');
  const e10 = mkEnv({ preview: 'on', previewPaneEl: pane, sel: { anchor: chainTo(pane, 2), collapsed: true } });
  ok(e10.__x && e10.__x.readSelInfo() === null, 'B10 塌陷选区 → null');
  const e11 = mkEnv({ preview: 'on', previewPaneEl: pane, sel: { anchor: chainTo(pane, 2), text: '   ' } });
  ok(e11.__x && e11.__x.readSelInfo() === null, 'B11 纯空白选区 → null');
  const e12 = mkEnv({ preview: 'on', previewPaneEl: pane, noGetSelection: true, sel: { anchor: chainTo(pane, 2) } });
  ok(e12.__x && e12.__x.readSelInfo() === null, 'B12 无 getSelection（门禁 vm stub）→ 静默不炸');
  const e13 = mkEnv({ preview: 'on', previewPaneEl: pane, rel: '', sel: { anchor: chainTo(pane, 2) } });
  ok(e13.__x && e13.__x.readSelInfo() === null, 'B13 无 currentRel → null（无文档上下文不落摘录）');
})();

// ==================================================================
section('C 带牙（变异后必红）');
teeth(expectSplitSelWorks, region(), 'if (previewPaneOn()) return previewPaneEl;', 'return null;',
  'T1 ★ 摘分栏分支 → 分栏选区必失聪（本跑根因）');
teeth(expectSplitSelWorks, readSelInfoSrc() + region(), 'if (cur === rootEl)', 'if (cur === contentEl)',
  'T2 阅读根比较换回 contentEl → 分栏选区必失聪');
teeth((src) => {
  // 性质：A5 新口径正则必须命中；变异摘掉 previewPaneOn 后失配 → 断言抓住了变异
  if (!/document\.addEventListener\('mouseup', \(\) => \{ if \(isPreview\(\) \|\| previewPaneOn\(\)\) setTimeout\(syncReadSelbar, 0\); \}\);/.test(src)) {
    fail++; fails.push('T3');
  }
}, R, 'if (isPreview() || previewPaneOn()) setTimeout(syncReadSelbar, 0);', 'if (isPreview()) setTimeout(syncReadSelbar, 0);',
  'T3 mouseup 摘 previewPaneOn → 触发面缩回预览档必红');
teeth((src) => {
  const env = mkEnv({ src: src, isPreview: true, sel: { anchor: chainTo({ __tag: 'c' }, 1) } });
  const x = env && env.__x;
  if (!x || x.readSelRootEl() !== env.contentEl) { fail++; fails.push('T4'); }
}, region(), 'if (isPreview()) return contentEl;', 'if (false) return contentEl;',
  'T4 摘预览档分支 → v3.12.4 原口径回归必红');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.15.5 分栏预览选区浮条门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
