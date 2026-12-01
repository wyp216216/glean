'use strict';
/* ============================================================================
 * _check_v3154_md_task_toggle.js —— v3.15.4「阅读态勾选待办」专项门禁
 *
 * 背景（能力有、入口断）：
 *   marked 把 `- [ ]` 渲染成 <input type="checkbox" disabled> → 阅读态**看得见方框、点不动**。
 *   写回能力 v2.9 起就在（todo:toggle 三道闸：行内容重验 / mtime 留痕 / dirty 由渲染层协调），
 *   但入口只开在「待办」工作台。赛道口径：Typora 官方「单击复选框即可切换完成状态」、
 *   Obsidian Tasks 官方表格「Reading mode ✅ / Source mode ❌」——阅读态可点不是附加项，是标配。
 *
 * 覆盖：
 *   A 静态：v3.15.4 区段存在 / 阅读分支挂载 / 点击分流**先于**图片与链接 / 零新增 IPC /
 *           零 innerHTML / 行正则与主进程 TODO_LINE_RE 同一字面 / 样式走 token 且不加删除线
 *   B 纯函数 vm 真跑：键归一化（粗体、链接、图片）、围栏代码块排除、有序/缩进/空文本、
 *           text 与主进程 stripText 一致、重复文本按序对位、对不上返回 null
 *   C 行为 vm 真跑：点击拦截与参数、成功才翻 DOM、失败回滚、dirty 拒绝、编辑态不接管、
 *           定位失败不猜且回滚、写回后同步内存副本、
 *           ★ 原生 pre-click 已翻转时目标态仍按源码判（真机翻车复现位）
 *   D 带牙（6 组）：摘 preventDefault / 摘 dirty 守卫 / 摘围栏排除 / 摘失败 return /
 *           摘内存同步 / 目标态改回读 DOM → 全必翻红
 *
 * 口径：fs 直读（read 助手），**不含** readSrc+renderer.js 字面（E2 touchesRenderer 不计入，基线 109 不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const M = read('main.js');
const C = read('styles.css');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const M_START = '/* V3154_TASK_START */';
const M_END = '/* V3154_TASK_END */';
/** v3.15.4 区段（renderer 真源码切片：既可静态断言，也可直接喂 vm 真跑） */
function region(src) {
  const s = src == null ? R : src;
  const i = s.indexOf(M_START);
  const j = s.indexOf(M_END);
  return (i >= 0 && j > i) ? s.slice(i, j + M_END.length) : '';
}
/** v3.15.4 样式段（styles.css 尾部） */
function cssRegion() {
  const i = C.indexOf('v3.15.4 阅读态勾选待办');
  return i >= 0 ? C.slice(i) : '';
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
function mkBox(text, checked, idx) {
  const li = { nodeType: 1, classList: mkClassList(), firstChild: { nodeType: 3, nodeValue: text, nextSibling: null } };
  const attrs = {};
  const box = {
    dataset: { mdTask: '1', mdTaskI: String(idx) },
    checked: !!checked,
    disabled: false,
    parentNode: li,
    title: '',
    setAttribute: (k, v) => { attrs[k] = String(v); },
    getAttribute: (k) => (k in attrs ? attrs[k] : null),
    removeAttribute: (k) => { delete attrs[k]; },
    _attrs: attrs,
  };
  li.firstElementChild = box;
  return box;
}
function mkEnv(opts) {
  const o = opts || {};
  const calls = { toasts: [], toggles: [], prevents: 0 };
  const env = {
    console,
    currentRel: o.rel === undefined ? '日记/2026-11-12.md' : o.rel,
    currentRaw: o.raw === undefined ? '- [ ] 回邮件\n- [x] 写周报\n' : o.raw,
    dirty: !!o.dirty,
    activeLibId: 'lib-1',
    editorEl: { value: '' },
    contentEl: o.contentEl || null,
    window: {
      api: {
        todoToggle: (a) => { calls.toggles.push(a); return Promise.resolve(o.toggleRes || { ok: true }); },
        readFile: () => Promise.resolve({ ok: true, raw: o.raw === undefined ? '- [ ] 回邮件\n' : o.raw }),
      },
    },
    toast: (m, e) => calls.toasts.push([String(m), !!e]),
  };
  env.__calls = calls;
  const src = region(o.src) + '\n;globalThis.__x = { mdTaskKey: mdTaskKey, mdTaskScan: mdTaskScan,'
    + ' mdTaskResolve: mdTaskResolve, mdTaskEnable: mdTaskEnable, mdTaskToggle: mdTaskToggle, mdTaskClick: mdTaskClick };';
  try {
    vm.runInNewContext(src, env, { timeout: 5000 });
    env.__x = env.__x || null;
    return env;
  } catch (e) {
    if (o.verbose) console.log('sandbox error:', e && e.message);
    return null;
  }
}

// ==================================================================
section('A 静态（fs 直读）');
const REG = region();
ok(!!REG, 'A1 renderer.js 有 v3.15.4 区段（V3154_TASK_START/END 成对）');
ok(/if \(res\.ok\) mdTaskEnable\(contentEl\);/.test(R), 'A2 阅读态分支挂 mdTaskEnable（只在阅读分支，不在 WYSIWYG）');
ok(R.indexOf('if (mdTaskClick(e, editable)) return;') >= 0
  && R.indexOf('if (mdTaskClick(e, editable)) return;') < R.indexOf("const im = e.target.closest('img');"),
  'A3 点击分流先于图片/链接分支（点方框不会被灯箱或链接截走）');
ok(!/ipcRenderer|ipcMain|require\(/.test(REG), 'A4 区段零新增 IPC / 零 require（渲染层纪律）');
ok(/window\.api\.todoToggle\(/.test(REG), 'A5 写回走既有 api.todoToggle（不新造通道）');
ok(!/api\.writeFile|api\.write\(/.test(REG), 'A6 不绕过 todo:toggle 自己写文件（行内容重验/记账都在主进程）');
ok(!/innerHTML/.test(REG), 'A7 区段零 innerHTML（不拼 HTML，防注入）');
ok(!/onclick=|onchange=/.test(REG), 'A8 区段零内联 handler（CSP 无 unsafe-inline）');
// 行正则两处同一字面：改一边就翻红（避免「主进程改了判据、渲染层还是老口径」的静默漂移）
const RE_LIT = '/^\\s*[-*]\\s+\\[( |x|X)\\]\\s+/';
ok(REG.indexOf('const MD_TASK_LINE_RE = ' + RE_LIT + ';') >= 0, 'A9 渲染层行正则字面');
ok(M.indexOf('const TODO_LINE_RE = ' + RE_LIT + ';') >= 0, 'A10 主进程 TODO_LINE_RE 同一字面（两处对齐）');
ok(!/md-task/.test(M), 'A11 main.js 渲染产物零 md-task（导出 HTML/PDF 一个字节不动）');
// 样式：token 优先、零字面色值、完成态不加删除线（规范五 §4）
const CSSR = cssRegion();
ok(!!CSSR && /\.md-task \{/.test(CSSR), 'A12 styles.css 有 .md-task 规则');
ok(/accent-color: var\(--accent\)/.test(CSSR), 'A13 方框主色走 --accent token');
ok(!/#[0-9a-fA-F]{3,8}\b|rgba?\(/.test(CSSR), 'A14 样式段零字面色值（18 主题零维护）');
ok(/li\.md-task-done/.test(CSSR) && !/line-through/.test(CSSR),
  'A15 完成态只降权不加删除线（与 .todo-item.done 同口径）');

// ==================================================================
section('B 纯函数 vm 真跑');
const envB = mkEnv();
ok(!!envB, 'B0 沙箱装载成功（v3.15.4 区段可直接执行）');
const X = envB && envB.__x;
if (X) {
  // ---- 键归一化 ----
  ok(X.mdTaskKey('**粗体**待办') === X.mdTaskKey('粗体待办'), 'B1 粗体标记两侧键相同');
  ok(X.mdTaskKey('[看这里](https://a.b/c)') === X.mdTaskKey('看这里'), 'B2 链接只留锚文本');
  ok(X.mdTaskKey('![配图](https://a.b/c.png)') === '', 'B3 图片不出字 → 键为空（源码侧也不计）');
  ok(X.mdTaskKey('截止 2026-11-20 @张三') === X.mdTaskKey('截止20261120张三'), 'B4 标点/空格/@ 一律不计');
  // ---- 扫描：围栏代码块里的示例不能当成真任务 ----
  const srcFence = '# 标题\n\n```md\n- [ ] 这是示例\n- [x] 这也是示例\n```\n\n- [ ] 真任务\n';
  const rowsF = X.mdTaskScan(srcFence);
  ok(rowsF.length === 1 && rowsF[0].line === 8 && rowsF[0].text === '真任务',
    'B5 围栏内的 - [ ] 不计入（渲染不出方框，计入就整体错位）', JSON.stringify(rowsF));
  // ---- 扫描：有序 / 缩进 / 空文本 ----
  const rowsO = X.mdTaskScan('1. [ ] 有序待办\n  - [ ] 缩进待办\n- [ ]\n');
  ok(rowsO.length === 3, 'B6 有序/缩进/空文本都被收（只用于对位）');
  ok(rowsO[0].toggleable === false, 'B7 有序列表 toggleable=false（主进程认不了，不冒充可写）');
  ok(rowsO[1].toggleable === true, 'B8 缩进无序列表 toggleable=true（主进程 \\s* 认）');
  ok(rowsO[2].toggleable === false, 'B9 空文本 toggleable=false（主进程要 \\s+ 后才有正文）');
  // ---- text 必须与主进程 stripText 逐字一致 ----
  ok(rowsO[1].text === '缩进待办', 'B10 text 与 stripText 同口径（行内正文原样）');
  // ---- 解析：重复文本按序对位 ----
  const rawDup = '- [ ] 回邮件\n- 普通条目\n- [ ] 回邮件\n';
  const resDup = X.mdTaskResolve(rawDup, [X.mdTaskKey('回邮件'), X.mdTaskKey('回邮件')]);
  ok(resDup[0] && resDup[0].line === 1 && resDup[1] && resDup[1].line === 3,
    'B11 两处同文各对其位（靠顺序游标，不靠唯一命中）', JSON.stringify(resDup.map((r) => r && r.line)));
  // ---- 解析：有围栏示例时仍对上真行 ----
  const rawMix = '```\n- [ ] 真任务\n```\n\n- [ ] 真任务\n';
  const resMix = X.mdTaskResolve(rawMix, [X.mdTaskKey('真任务')]);
  ok(resMix[0] && resMix[0].line === 5, 'B12 围栏里的同文示例不抢位（对到第 5 行真任务）', resMix[0] && String(resMix[0].line));
  // ---- 解析：对不上就不猜 ----
  const resMiss = X.mdTaskResolve('- [ ] 甲\n', [X.mdTaskKey('乙')]);
  ok(resMiss[0] === null, 'B13 文本对不上 → null（宁可不写，不乱写）');
  // ---- 解析：三框中第二框对不上，其余不串位 ----
  const raw3 = '- [ ] 甲\n- [ ] 乙\n- [ ] 丙\n';
  const res3 = X.mdTaskResolve(raw3, [X.mdTaskKey('甲'), X.mdTaskKey('错'), X.mdTaskKey('丙')]);
  ok(res3[0] && res3[0].line === 1 && res3[1] === null && res3[2] && res3[2].line === 3,
    'B14 中间一框对不上不连累左右（各判各的）');
  // ---- mdTaskEnable：摘 disabled、标记幂等、完成态挂类 ----
  {
    const liDone = { nodeType: 1, classList: mkClassList(), firstChild: { nodeType: 3, nodeValue: '已做', nextSibling: null } };
    const bDone = {
      dataset: {}, checked: true, className: '',
      parentNode: liDone,
      setAttribute: () => {}, removeAttribute: () => {},
    };
    const liTodo = { nodeType: 1, classList: mkClassList(), firstChild: { nodeType: 3, nodeValue: '未做', nextSibling: null } };
    const bTodo = { dataset: {}, checked: false, className: '', parentNode: liTodo, setAttribute: () => {}, removeAttribute: () => {} };
    liDone.firstElementChild = bDone; liTodo.firstElementChild = bTodo;
    const root = { querySelectorAll: () => [bDone, bTodo] };
    const n1 = X.mdTaskEnable(root);
    ok(n1 === 2 && bDone.dataset.mdTaskI === '0' && bTodo.dataset.mdTaskI === '1', 'B15 方框按全文序号编号');
    ok(liDone.classList.contains('md-task-done') && !liTodo.classList.contains('md-task-done'),
      'B16 源码 [x] 的那条挂完成态');
    ok(/md-task/.test(bTodo.className), 'B17 方框带上 .md-task 类（样式与点击判据都靠它）');
    const n2 = X.mdTaskEnable(root);
    ok(n2 === 0, 'B18 幂等：重复增强不再编号（序号不会被二次改写）');
  }
}

// ==================================================================
(async () => {
  section('C 行为 vm 真跑');
  // ---------- C1 成功路径：拦原生翻转 → 调通道 → 翻 DOM ----------
  {
    const box = mkBox('回邮件', false, 0);
    const env = mkEnv({ contentEl: { querySelectorAll: () => [box] } });
    const ev = { target: { closest: () => box }, preventDefault: () => { env.__calls.prevents++; } };
    const took = env.__x.mdTaskClick(ev, false);
    ok(took === true && env.__calls.prevents === 1, 'C1 点击被接管且拦掉原生翻转（状态只认写回结果）');
    await new Promise((r) => setTimeout(r, 10));
    const t = env.__calls.toggles[0];
    ok(!!t && t.rel === '日记/2026-11-12.md' && t.line === 1 && t.text === '回邮件' && t.done === true,
      'C2 通道参数齐（rel/line/text/done）', JSON.stringify(t || null));
    ok(box.checked === true, 'C3 写回成功后才翻 DOM');
    ok(box.parentNode.classList.contains('md-task-done'), 'C4 完成态类跟上');
    ok(env.__calls.toasts.length === 1 && /已写回：勾选完成/.test(env.__calls.toasts[0][0])
      && env.__calls.toasts[0][1] === false, 'C5 toast 明确「已写回」');
    ok(env.currentRaw.indexOf('- [x] 回邮件') === 0, 'C6 内存副本同步（否则进编辑档保存会盖回旧值）');
    ok(env.editorEl.value.indexOf('- [x] 回邮件') === 0, 'C7 CM 镜像同步');
  }
  // ---------- C8 取消勾选 ----------
  {
    const box = mkBox('写周报', true, 0);
    const env = mkEnv({ raw: '- [x] 写周报\n', contentEl: { querySelectorAll: () => [box] } });
    await env.__x.mdTaskToggle(box);
    ok(box.checked === false && !box.parentNode.classList.contains('md-task-done')
      && env.__calls.toggles[0].done === false, 'C8 已完成 → 取消勾选（往返闭环）');
    ok(/已写回：取消勾选/.test(env.__calls.toasts[0][0]), 'C9 取消文案区别于勾选');
  }
  // ---------- C10 写回失败：DOM 绝不动 ----------
  {
    const box = mkBox('回邮件', false, 0);
    const env = mkEnv({
      contentEl: { querySelectorAll: () => [box] },
      toggleRes: { ok: false, error: 'LINE_MOVED', message: '这一行已经变了' },
    });
    await env.__x.mdTaskToggle(box);
    ok(box.checked === false && !box.parentNode.classList.contains('md-task-done'),
      'C10 写回失败 → DOM 保持文件里的样子（不骗人）');
    ok(/勾选没写进文件：这一行已经变了/.test(env.__calls.toasts[0][0]) && env.__calls.toasts[0][1] === true,
      'C11 失败原因如实说（不吞、不报「未知错误」）');
    ok(box.disabled === false, 'C12 失败后解除防连点（可以再试）');
  }
  // ---------- C13 dirty 拒绝 ----------
  {
    const box = mkBox('回邮件', false, 0);
    const env = mkEnv({ dirty: true, contentEl: { querySelectorAll: () => [box] } });
    await env.__x.mdTaskToggle(box);
    ok(env.__calls.toggles.length === 0 && env.__calls.toasts[0][1] === true
      && /没保存的改动/.test(env.__calls.toasts[0][0]), 'C13 有未保存改动 → 不写盘，先让人保存');
  }
  // ---------- C14 编辑态不接管 ----------
  {
    const box = mkBox('回邮件', false, 0);
    const env = mkEnv({ contentEl: { querySelectorAll: () => [box] } });
    const ev = { target: { closest: () => box }, preventDefault: () => { env.__calls.prevents++; } };
    const took = env.__x.mdTaskClick(ev, true);
    ok(took === false && env.__calls.prevents === 0 && env.__calls.toggles.length === 0,
      'C14 编辑态：点击属于光标/选区，不接管');
  }
  // ---------- C15 定位不到不猜 ----------
  {
    const box = mkBox('查无此条', false, 0);
    const env = mkEnv({ raw: '- [ ] 别的任务\n', contentEl: { querySelectorAll: () => [box] } });
    await env.__x.mdTaskToggle(box);
    ok(env.__calls.toggles.length === 0 && /定位不到源码行/.test(env.__calls.toasts[0][0]),
      'C15 定位不到源码行 → 一个字节都不写，指路去「待办」');
  }
  // ---------- C17 真机语义：原生 pre-click 已把 checked 翻好，目标态必须按**源码行**判 ----------
  // ★ 这条是本跑真机探针逮到的真 bug：首版 `wantDone = box.checked !== true` 在浏览器里恒反着写
  //   （checkbox 的 pre-click 激活步骤在派发 click 之前就翻了 checked，preventDefault 只事后回滚）。
  {
    const box = mkBox('回邮件', true, 0);         // DOM 已被原生翻成 true
    const env = mkEnv({ raw: '- [ ] 回邮件\n', contentEl: { querySelectorAll: () => [box] } });
    await env.__x.mdTaskToggle(box);
    ok(env.__calls.toggles[0] && env.__calls.toggles[0].done === true,
      'C17 源码写 [ ] → 目标必是「勾上」（不看被原生翻过的 DOM）',
      JSON.stringify(env.__calls.toggles[0] || null));
    ok(box.checked === true && box.parentNode.classList.contains('md-task-done'), 'C18 成功后 DOM = 源码态');
  }
  // ---------- C19 失败/定位不到时把原生那一翻退回去 ----------
  {
    const box = mkBox('回邮件', true, 0);
    const env = mkEnv({ raw: '- [ ] 回邮件\n', contentEl: { querySelectorAll: () => [box] }, toggleRes: { ok: false, error: 'IO' } });
    await env.__x.mdTaskToggle(box);
    ok(box.checked === false && !box.parentNode.classList.contains('md-task-done'),
      'C19 写回失败 → 退回点击前的样子（含撤销原生翻转）');
  }
  {
    const box = mkBox('查无此条', true, 0);
    const env = mkEnv({ raw: '- [ ] 别的任务\n', contentEl: { querySelectorAll: () => [box] } });
    await env.__x.mdTaskToggle(box);
    ok(box.checked === false, 'C20 定位不到 → 同样退回（界面绝不显示文件里没有的状态）');
  }
  // ---------- C21 非本区段方框不接管 ----------
  {
    const box = mkBox('别的', false, 0);
    box.dataset.mdTask = '';
    const env = mkEnv({ contentEl: { querySelectorAll: () => [box] } });
    const ev = { target: { closest: () => box }, preventDefault: () => { env.__calls.prevents++; } };
    ok(env.__x.mdTaskClick(ev, false) === false, 'C21 没挂标记的方框（编辑器/预览）不接管');
  }

  // ==================================================================
  section('D 带牙（变异必须翻红）');
  async function teeth(name, mutate, assertFn) {
    const mutated = mutate(REG);
    ok(mutated !== REG, 'D0(' + name + ') 变异确实改了源');
    const env = mkEnv({ src: mutated });
    let red = false;
    try { red = !(await assertFn(env, mutated)); } catch (_) { red = true; }
    ok(red, 'D(' + name + ') 摘掉后判据翻红');
  }
  // T1 摘 preventDefault：原生翻转先动手，写回失败时界面就会撒谎
  await teeth('T1 摘 preventDefault', (s) => s.replace('  e.preventDefault();                          // ★ 拦掉原生翻转 —— 状态只认「写回成功」这一个事实', '  ;'),
    async (env) => {
      if (!env) return false;
      const box = mkBox('回邮件', false, 0);
      const ev = { target: { closest: () => box }, preventDefault: () => { env.__calls.prevents++; } };
      env.__x.mdTaskClick(ev, false);
      return env.__calls.prevents === 1;
    });
  // T2 摘 dirty 守卫：读盘写盘与内存草稿打架
  await teeth('T2 摘 dirty 守卫', (s) => s.replace("if (dirty) { undoNative(); toast('这篇还有没保存的改动，先保存再勾选（否则勾选会被草稿盖回去）', true); return; }", ''),
    async (env) => {
      if (!env) return false;
      const box = mkBox('回邮件', false, 0);
      env.dirty = true;
      env.contentEl = { querySelectorAll: () => [box] };
      await env.__x.mdTaskToggle(box);
      return env.__calls.toggles.length === 0;
    });
  // T3 摘围栏排除：代码块里的示例会被当成真任务，整体错位一行
  await teeth('T3 摘围栏排除', (s) => s.replace('    if (fence) continue;', '    if (false) continue;'),
    async (env) => {
      if (!env) return false;
      const rows = env.__x.mdTaskScan('```\n- [ ] 示例\n```\n- [ ] 真\n');
      return rows.length === 1 && rows[0].text === '真';
    });
  // T4 摘失败 return：写回失败也翻 DOM（界面显示文件里没有的状态）
  await teeth('T4 摘失败 return', (s) => s.replace('    toast(\'勾选没写进文件：\' + why, true);\n    return;', '    toast(\'勾选没写进文件：\' + why, true);'),
    async (env) => {
      if (!env) return false;
      const box = mkBox('回邮件', false, 0);
      env.contentEl = { querySelectorAll: () => [box] };
      env.window.api.todoToggle = () => Promise.resolve({ ok: false, error: 'IO', message: 'x' });
      await env.__x.mdTaskToggle(box);
      return box.checked === false;
    });
  // T5 摘内存同步：勾完再进编辑档保存，会把勾选盖回旧值
  await teeth('T5 摘内存同步', (s) => s.replace('        currentRaw = next;', '        /* 摘掉 */'),
    async (env) => {
      if (!env) return false;
      const box = mkBox('回邮件', false, 0);
      env.contentEl = { querySelectorAll: () => [box] };
      await env.__x.mdTaskToggle(box);
      return env.currentRaw.indexOf('- [x] 回邮件') === 0;
    });

  // T6 目标态改回读 DOM（= 本跑真机翻车的那个写法）→ 必须翻红
  //    ★ 这是最值钱的一颗牙：它在 vm 里也同样「看着合理」，只有把「原生已翻转」这个前提摆进断言才抓得到。
  await teeth('T6 目标态读 DOM', (s) => s.replace("const wantDone = !/\\[[xX]\\]/.test(lineRaw);", "const wantDone = box.checked !== true;"),
    async (env) => {
      if (!env) return false;
      const box = mkBox('回邮件', true, 0);          // 原生已把 checked 翻成 true
      env.contentEl = { querySelectorAll: () => [box] };
      await env.__x.mdTaskToggle(box);
      return env.__calls.toggles[0] && env.__calls.toggles[0].done === true;
    });

  // ==================================================================
  console.log('通过 ' + pass + ' / 失败 ' + fail);
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
})();
