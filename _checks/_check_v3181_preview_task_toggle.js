'use strict';
/* ============================================================================
 * _check_v3181_preview_task_toggle.js —— v3.18.1「分栏预览勾待办」专项门禁
 *
 * 背景（能力有、入口断 第 4 例，接 v3.15.4 勾待办 / v3.15.5 选区浮条 / v3.17.1 图片右键）：
 *   v3.15.4 把「阅读态点方框 → 写回 md」做通了，但 mdTaskEnable 只挂在阅读档 #content；
 *   编辑+分栏预览（Ctrl+Shift+P，body[data-preview='on']）时 #preview-pane 的 html 同样
 *   出自 marked、同样产 <input disabled> → 分栏里看得见方框、点下去没反应（disabled 的
 *   input 连 click 都不派发，委托也接不到）。写回三道闸与 DOM 处理全在，纯入口断。
 *   竞品口径：Typora 官方「单击复选框即可切换完成状态」不区分是否开了分栏预览；
 *   Obsidian Tasks 兼容表 Reading mode ✅ —— 阅读面（含分栏窗格）行为应当一致。
 *
 * 覆盖：
 *   A 静态：分栏渲染链挂 mdTaskEnable(previewPaneEl) / 阅读分支仍挂 contentEl /
 *           ★双根增强清单等价（防「入口断」第 5 例）/ mdTaskToggle 按方框所在根取键序 /
 *           mdTaskRoot 单点真源 + 兜底 / 零新增 IPC / 零 innerHTML / 版本 ≥ 3.18.1
 *   B vm 真跑：分栏根 enable（摘 disabled/打标记/根内序号/完成态类）→ 幂等 0 →
 *           mdTaskRoot 三分支（分栏/无 closest/阅读档）→ 分栏方框 toggle 落到自己的键与行 →
 *           dirty 拒绝（分栏同样先保存再勾）
 *   C 带牙（6 组）：摘分栏 enable / root 硬回 contentEl / 不摘 disabled / 序号写死 /
 *           摘 dirty 守卫 / mdTaskRoot 不认分栏 → 全必翻红
 *
 * 口径：fs 直读（read 助手），不走 readSrc + renderer.js 字面（E2 touchesRenderer 基线 109 不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const T_START = '/* V3154_TASK_START */';
const T_END = '/* V3154_TASK_END */';
/** v3.15.4 区段（mdTaskEnable / mdTaskRoot / mdTaskToggle 全在里面，可直接喂 vm 真跑） */
function region(src) {
  const s = src == null ? R : src;
  const i = s.indexOf(T_START);
  const j = s.indexOf(T_END);
  return (i >= 0 && j > i) ? s.slice(i, j + T_END.length) : '';
}
/** 分栏渲染链（renderPreview 函数体） */
function previewRegion(src) {
  const s = src == null ? R : src;
  const i = s.indexOf('async function renderPreview() {');
  const j = s.indexOf('  buildPreviewMap();', i);
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}
/** 阅读档分支（openFile 里 res.ok 那一串增强） */
function readingRegion(src) {
  const s = src == null ? R : src;
  const i = s.indexOf('const res = await window.api.readFile(currentRel);');
  const j = s.indexOf('const docTitle = contentEl.querySelector', i);
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}
/** 阅读档增强清单：if (res.ok) X(contentEl); */
function readingEnhancers(src) {
  const out = [];
  const re = /if \(res\.ok\) (\w+)\(contentEl\);/g;
  const seg = readingRegion(src);
  let m;
  while ((m = re.exec(seg))) out.push(m[1]);
  return out;
}
/** 分栏增强清单：X(previewPaneEl); 且名字是增强器（enhance* / md*） */
function previewEnhancers(src) {
  const out = [];
  const re = /(\w+)\(previewPaneEl\);/g;
  const seg = previewRegion(src);
  let m;
  while ((m = re.exec(seg))) if (/^(enhance|md)/.test(m[1])) out.push(m[1]);
  return out;
}
/** 两清单互为子集（顺序不判：阅读档多一层 if (res.ok)，分栏恒渲） */
function enhancerParity(src) {
  const a = readingEnhancers(src).slice().sort().join(',');
  const b = previewEnhancers(src).slice().sort().join(',');
  return a !== '' && a === b;
}

// ---------- 存根 ----------
function mkClassList() {
  const set = new Set();
  return {
    add: (c) => set.add(c),
    remove: (c) => set.delete(c),
    contains: (c) => set.has(c),
    toggle: (c, on) => { if (on) set.add(c); else set.delete(c); return !!on; },
    _set: set,
  };
}
/** 一个 li > input[type=checkbox]（与 marked 产物同形：初始带 disabled、无 mdTask 标记 —— 标记由 enable 打） */
function mkBox(text, checked, idx) {
  const li = { nodeType: 1, classList: mkClassList(), firstChild: { nodeType: 3, nodeValue: ' ' + text, nextSibling: null } };
  const attrs = { disabled: '' };
  const box = {
    dataset: {},                                 // ★ 不预置 mdTask/mdTaskI：那是 mdTaskEnable 的产出
    checked: !!checked,
    disabled: true,
    parentNode: li,
    title: '',
    setAttribute: (k, v) => { attrs[k] = String(v); if (k === 'disabled') box.disabled = true; },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    removeAttribute: (k) => { delete attrs[k]; if (k === 'disabled') box.disabled = false; },
    _attrs: attrs,
    _li: li,
    _idxHint: idx,                               // 仅为断言可读，enable 会写真实根内序号
  };
  li.firstElementChild = box;
  return box;
}
/** 只给「根」：querySelectorAll 一律回这批方框 */
function mkRoot(boxes, id) { return { _id: id, querySelectorAll: () => boxes.slice() }; }
function mkPaneOf(boxes) { return mkRoot(boxes, 'preview-pane'); }
/** 方框挂到分栏根上：closest('#preview-pane') 命中 */
function attachPane(box, pane) {
  box.closest = (sel) => (sel === '#preview-pane' ? pane : null);
  return box;
}
function mkEnv(opts) {
  const o = opts || {};
  const calls = { toasts: [], toggles: [] };
  const env = {
    console,
    currentRel: o.rel === undefined ? '探针待办.md' : o.rel,
    currentRaw: o.raw === undefined ? '- [ ] 回邮件\n- [ ] 写周报\n' : o.raw,
    dirty: !!o.dirty,
    activeLibId: 'lib-1',
    editorEl: { value: '' },
    contentEl: o.contentEl === undefined ? null : o.contentEl,
    window: {
      api: {
        todoToggle: (a) => { calls.toggles.push(a); return Promise.resolve(o.toggleRes || { ok: true }); },
        readFile: () => Promise.resolve({ ok: true, raw: o.raw === undefined ? '' : o.raw }),
      },
    },
    toast: (m, e) => calls.toasts.push([String(m), !!e]),
  };
  env.__calls = calls;
  const src = region(o.src) + '\n;globalThis.__x = { mdTaskEnable: mdTaskEnable, mdTaskRoot: mdTaskRoot,'
    + ' mdTaskToggle: mdTaskToggle, mdTaskClick: mdTaskClick, mdTaskKey: mdTaskKey };';
  try { vm.runInNewContext(src, env, { timeout: 5000 }); } catch (e) {
    if (o.verbose) console.log('sandbox error:', e && e.message);
    return null;
  }
  return env && env.__x ? env : null;
}
const tick = () => new Promise((r) => setTimeout(r, 20));

(async function main() {
  // ==================================================================
  section('A 静态（fs 直读）');
  ok(!!region(), 'A1 renderer.js 有 v3.15.4 区段（V3154_TASK_START/END 成对）');
  ok(!!previewRegion(), 'A2 renderPreview 函数体可定位（分栏渲染链唯一入口）');
  ok(/^ {2}mdTaskEnable\(previewPaneEl\);$/m.test(previewRegion()),
    'A3 ★ 分栏渲染链挂 mdTaskEnable(previewPaneEl)（本跑根因位）');
  ok(/if \(res\.ok\) mdTaskEnable\(contentEl\);/.test(readingRegion()),
    'A4 阅读档分支仍挂 mdTaskEnable(contentEl)（补分栏不等于摘正文）');
  ok(enhancerParity(R),
    'A5 ★ 双根增强清单等价（正文/分栏逐项同名，防「入口断」第 5 例）',
    '[' + readingEnhancers(R).join(' ') + ']');
  ok(/const root = mdTaskRoot\(box\);/.test(region()),
    'A6 mdTaskToggle 的键序根来自方框自己（mdTaskRoot(box)），不硬编 contentEl');
  ok(/function mdTaskRoot\(box\) \{/.test(region())
    && /box\.closest\('#preview-pane'\)/.test(region())
    && /return contentEl;/.test(region()),
    'A7 mdTaskRoot 单点真源：先认 #preview-pane、再兜底 contentEl');
  ok(!/window\.api\./.test(region().replace(/window\.api\.(todoToggle|readFile)\(/g, ''))
    && !/require\(|ipcRenderer/.test(region()),
    'A8 零新增 IPC（区段内只用既有 api.todoToggle / api.readFile，零 require）');
  ok(!/innerHTML/.test(region()), 'A9 区段零 innerHTML（纪律）');
  // 版本：两处一致且不低于 3.18.1（v3.18.0 起不再钉死当期号，改「一致 + 不回退」）
  const vPkg = (PKG.match(/"version": "([\d.]+)"/) || [])[1] || '';
  const vConf = (CONF.match(/"version": "([\d.]+)"/) || [])[1] || '';
  const versionNotOlder = (v) => {
    const a = String(v).split('.').map(Number);
    if (a.length !== 3 || a.some((n) => Number.isNaN(n))) return false;
    if (a[0] !== 3) return a[0] > 3;
    if (a[1] !== 18) return a[1] > 18;
    return a[2] >= 1;
  };
  ok(vPkg !== '' && vPkg === vConf && versionNotOlder(vPkg),
    'A10 版本号双处一致且不低于 3.18.1（package=' + vPkg + ' / tauri.conf=' + vConf + '）');

  // ==================================================================
  section('B vm 真跑');
  // B1-B7 分栏根 enable
  const b0 = mkBox('回邮件', false);
  const b1x = mkBox('写周报', true);
  const envB = mkEnv({});
  const n = envB ? envB.__x.mdTaskEnable(mkPaneOf([b0, b1x])) : -1;
  ok(n === 2, 'B1 分栏根 enable 返回 2（两个方框都被接管）', 'n=' + n);
  ok(b0.disabled === false && b1x.disabled === false, 'B2 ★ 分栏方框摘掉 disabled（否则 click 都不派发）');
  ok(b0.dataset.mdTask === '1' && b1x.dataset.mdTask === '1', 'B3 分栏方框打 mdTask 标记（委托认它）');
  ok(b0.dataset.mdTaskI === '0' && b1x.dataset.mdTaskI === '1', 'B4 ★ 序号是**根内**序号（0/1）',
    b0.dataset.mdTaskI + '/' + b1x.dataset.mdTaskI);
  ok(/写回文件/.test(b0.title || ''), 'B5 分栏方框标题写明「点一下 = 写回文件」');
  ok((b0.getAttribute('aria-label') || '').length > 0, 'B6 分栏方框有 aria-label（读屏能念任务名）');
  ok(b1x._li.classList.contains('md-task-done') && !b0._li.classList.contains('md-task-done'),
    'B7 已完成项挂 .md-task-done（只降权不移除）');

  // B8 幂等
  const bz = mkBox('回邮件', false);
  const envZ = mkEnv({});
  envZ.__x.mdTaskEnable(mkPaneOf([bz]));
  ok(envZ.__x.mdTaskEnable(mkPaneOf([bz])) === 0, 'B8 mdTaskEnable 幂等（第二次 0，不重复编号）');

  // B9-B11 mdTaskRoot 三分支
  const r0 = mkBox('回邮件', false);
  const pane = mkPaneOf([r0]);
  attachPane(r0, pane);
  const envR = mkEnv({ contentEl: mkRoot([mkBox('正文', false)], 'content') });
  ok(envR.__x.mdTaskRoot(r0) === pane, 'B9 mdTaskRoot：分栏方框 → #preview-pane（本跑主目标）');
  ok(envR.__x.mdTaskRoot(mkBox('正文', false)) === envR.contentEl,
    'B10 mdTaskRoot：无 closest → 兜底 contentEl（vm 老夹具兼容）');
  const r2 = mkBox('正文', false);
  r2.closest = () => null;
  ok(envR.__x.mdTaskRoot(r2) === envR.contentEl, 'B11 mdTaskRoot：阅读档方框 → contentEl');

  // B12-B16 ★ 分栏方框 toggle 键序取自分栏根
  const p0 = mkBox('回邮件', false, 0);
  const p1 = mkBox('写周报', false, 1);
  const pane2 = mkPaneOf([p0, p1]);
  attachPane(p0, pane2); attachPane(p1, pane2);
  const other = mkBox('第三件事', false, 1);   // 正文根里是另一篇内容 → 走错根就会定位到它
  const envT = mkEnv({ contentEl: mkRoot([other], 'content'), raw: '- [ ] 回邮件\n- [ ] 写周报\n' });
  envT.__x.mdTaskEnable(pane2);                 // 真机链路次序：渲染 → enable（摘 disabled）→ 用户点击
  p1.checked = true;                           // 原生 pre-click 已翻：目标态仍要按源码判
  await envT.__x.mdTaskToggle(p1);
  const t = envT.__calls.toggles[0];
  ok(!!t, 'B12 ★ 分栏方框点下去真的走写回通道（不再点了没反应）');
  ok(t && t.line === 2 && t.text === '写周报', 'B13 ★ 行/内容取自分栏自己的键序（第 2 行 写周报）',
    JSON.stringify(t && { line: t.line, text: t.text }));
  ok(t && t.done === true, 'B14 目标态按源码行判（[ ] → 勾），不读被原生翻过的 DOM');
  ok(p1.checked === true && p1._li.classList.contains('md-task-done'), 'B15 写回成功后界面才翻完成态');
  ok(envT.editorEl.value.indexOf('- [x] 写周报') > 0, 'B16 内存副本同步（分栏勾完再进编辑保存不被盖回）');

  // B17-B19 dirty 拒绝（分栏面同规）
  const d0 = mkBox('回邮件', false, 0);
  const pane3 = mkPaneOf([d0]);
  attachPane(d0, pane3);
  const envD = mkEnv({ contentEl: pane3, dirty: true, raw: '- [ ] 回邮件\n' });
  envD.__x.mdTaskEnable(pane3);
  d0.checked = true;
  await envD.__x.mdTaskToggle(d0);
  ok(envD.__calls.toggles.length === 0, 'B17 ★ dirty 时拒绝写回（不拿读盘结果盖草稿）');
  ok(d0.checked === false, 'B18 拒绝时把原生那一翻退回去（界面不撒谎）');
  ok(envD.__calls.toasts.some((x) => /先保存/.test(x[0])), 'B19 拒绝原因说清（先保存再勾选）');

  // ==================================================================
  section('C 带牙（变异必须翻红）');
  /** 变异后 assertFn 必须不再成立（返回 true = 该性质还在 → 牙失效） */
  function teeth(label, mutate, assertFn) {
    const mutated = String(mutate(R));
    if (mutated === R) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
    const held = fail;
    const heldFails = fails.length;
    let red = false;
    try { red = assertFn(mutated) !== true; } catch (_) { red = true; }
    if (red) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
    else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
  }
  teeth('T1 ★ 摘分栏 enable → 分栏方框回到点不动', (s) => s.replace('  mdTaskEnable(previewPaneEl);\n', ''),
    (s) => enhancerParity(s) && /^ {2}mdTaskEnable\(previewPaneEl\);$/m.test(previewRegion(s)));
  teeth('T2 根硬回 contentEl → 分栏方框按正文键序定位', (s) => s.replace('const root = mdTaskRoot(box);', 'const root = contentEl;'),
    (s) => {
      const a0 = mkBox('回邮件', false, 0); const a1 = mkBox('写周报', false, 1);
      const pn = mkPaneOf([a0, a1]); attachPane(a0, pn); attachPane(a1, pn);
      const env = mkEnv({ src: s, contentEl: mkRoot([mkBox('第三件事', false, 1)], 'content'), raw: '- [ ] 回邮件\n- [ ] 写周报\n' });
      if (!env) return false;
      env.__x.mdTaskEnable(pn);
      env.__x.mdTaskToggle(a1);                 // todoToggle 在首个 await 之前就已同步调用
      const c = env.__calls.toggles[0];
      return !!c && c.line === 2 && c.text === '写周报';
    });
  teeth('T3 不摘 disabled → 方框连 click 都不派发',
    (s) => s.replace("    box.removeAttribute('disabled');           // disabled 的 input 连 click 都不派发 → 必须摘掉", ''),
    (s) => {
      const a0 = mkBox('回邮件', false);
      const env = mkEnv({ src: s, contentEl: mkPaneOf([a0]) });
      if (!env) return false;
      env.__x.mdTaskEnable(mkPaneOf([a0]));
      return a0.disabled === false;
    });
  teeth('T4 序号写死 → 分栏多条必串位',
    (s) => s.replace('    box.dataset.mdTaskI = String(i);           // 全文方框序号 = mdTaskResolve 的 keys 下标', "    box.dataset.mdTaskI = '0';"),
    (s) => {
      const a0 = mkBox('回邮件', false); const a1 = mkBox('写周报', false);
      const env = mkEnv({ src: s, contentEl: mkPaneOf([a0, a1]) });
      if (!env) return false;
      env.__x.mdTaskEnable(mkPaneOf([a0, a1]));
      return a0.dataset.mdTaskI === '0' && a1.dataset.mdTaskI === '1';
    });
  teeth('T5 摘 dirty 守卫 → 用读盘结果盖掉草稿',
    (s) => s.replace("if (dirty) { undoNative(); toast('这篇还有没保存的改动，先保存再勾选（否则勾选会被草稿盖回去）', true); return; }", ''),
    (s) => {
      const a0 = mkBox('回邮件', false, 0); const pn = mkPaneOf([a0]); attachPane(a0, pn);
      const env = mkEnv({ src: s, contentEl: pn, dirty: true, raw: '- [ ] 回邮件\n' });
      if (!env) return false;
      env.__x.mdTaskEnable(pn);
      env.__x.mdTaskToggle(a0);
      return env.__calls.toggles.length === 0;
    });
  teeth('T6 mdTaskRoot 不认分栏 → 根落回正文',
    (s) => s.replace("      const pane = box.closest('#preview-pane');", '      const pane = null;'),
    (s) => {
      const a0 = mkBox('回邮件', false);
      const pn = mkPaneOf([a0]); attachPane(a0, pn);
      const env = mkEnv({ src: s, contentEl: mkRoot([mkBox('正文', false)], 'content') });
      if (!env) return false;
      return env.__x.mdTaskRoot(a0) === pn;
    });

  // ==================================================================
  console.log('\n----------------------------------------');
  console.log('v3.18.1 分栏预览勾待办门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
  process.exit(0);
})();
