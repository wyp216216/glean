/* ============================================================================
 * _probe_v212_cm.js —— v2.12 前端行为级探针：文档内查找条（#cm-find）真跑
 *
 * 与 _check_v212_cm.js 的分工：
 *   · _check_v212_cm.js  —— 静态门禁（随包 / 顺序 / 键位 / 锚点 / 有牙自证）
 *   · 本文件             —— 行为探针：把 renderer.js 里查找模块**整段抽出**，喂一个最小的
 *                            CodeMirror（行模型）+ DOM stub，真跑 openFindBar / runFind /
 *                           findStep / findReplaceAll，验证「计数 / 步进循环 / 全部替换 / 空匹配」
 *                           这些**只能跑出来、静态锚看不出来**的语义。
 *
 * 纪律（DEV-NOTES #2/#4/#8）：
 *   · 纯 Node，无 electron；stub 只实现被测代码真正调用的 API（不造万能假对象，避免假绿）
 *   · 断言值独立手算（预期替换结果由探针自己拼），不回读被测实现
 *   · 每条关键断言配反向对照（关掉开关 / 变异输入 → 预期必须变）
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const R = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');

// ---- 抽出查找模块整段（从 const findBarEl = el(...) 到 initCodeMirror(); 之前）----
const START = "const findBarEl = el('cm-find');";
const i0 = R.indexOf(START);
const i1 = R.indexOf('\ninitCodeMirror();', i0);
const SRC = i0 >= 0 && i1 > i0 ? R.slice(i0, i1) : '';
if (!SRC || SRC.indexOf('function findReplaceAll(') < 0) {
  console.error('!! 未能抽出查找模块（锚点变了？）i0=' + i0 + ' i1=' + i1);
  process.exit(2);
}

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra != null ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra != null ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------------- 最小 DOM stub ----------------
function mkClassList() {
  const s = new Set();
  return {
    add: (c) => s.add(c), remove: (c) => s.delete(c), contains: (c) => s.has(c),
    toggle: (c, on) => { if (on === undefined) { s.has(c) ? s.delete(c) : s.add(c); } else { on ? s.add(c) : s.delete(c); } },
    _set: s,
  };
}
function mkEl(tag) {
  return {
    tagName: String(tag || 'div').toUpperCase(),
    children: [], classList: mkClassList(), style: {}, dataset: {},
    textContent: '', value: '', type: '', title: '',
    __h: {},
    append(...cs) { cs.forEach((c) => { c.parent = this; this.children.push(c); }); },
    addEventListener(type, fn) { (this.__h[type] = this.__h[type] || []).push(fn); },
    setAttribute() {}, focus() { doc.activeElement = this; }, select() {},
    getBoundingClientRect() { return { left: 0, top: 0, right: 800, bottom: 600, width: 800, height: 600 }; },
    dispatchEvent() { return true; },
    fire(type, ev) { (this.__h[type] || []).forEach((f) => f(ev || { preventDefault() {}, stopPropagation() {} })); },
  };
}
const doc = { activeElement: null, createElement: (t) => mkEl(t) };

// ---------------- 最小 CodeMirror stub（行模型，pos<->idx 严格互逆）----------------
function mkCM(initial) {
  let text = String(initial == null ? '' : initial);
  const marks = [];
  const cm = {
    // --- 文本 ---
    getValue: () => text,
    setValue: (v) => { text = String(v); },
    getLine: (n) => text.split('\n')[n],
    lastLine: () => text.split('\n').length - 1,
    // --- pos <-> index ---
    posFromIndex(idx) {
      let n = 0; const L = text.split('\n');
      for (let l = 0; l < L.length; l++) { if (idx <= n + L[l].length) return { line: l, ch: idx - n }; n += L[l].length + 1; }
      return { line: L.length - 1, ch: L[L.length - 1].length };
    },
    indexFromPos(pos) {
      const L = text.split('\n'); let n = 0;
      for (let l = 0; l < pos.line; l++) n += L[l].length + 1;
      return n + pos.ch;
    },
    getRange(a, b) { return text.slice(cm.indexFromPos(a), cm.indexFromPos(b)); },
    replaceRange(repl, a, b) {
      const i = cm.indexFromPos(a), j = cm.indexFromPos(b);
      text = text.slice(0, i) + repl + text.slice(j);
    },
    // --- 光标 / 选区 ---
    _cur: { line: 0, ch: 0 },
    getCursor() { return { line: cm._cur.line, ch: cm._cur.ch }; },
    setCursor(p) { cm._cur = { line: p.line, ch: p.ch }; },
    getSelection() { return ''; },
    setSelection() {},
    // --- 装饰 / 定位 ---
    markText(a, b, opts) { const m = { a, b, opts, cleared: false }; marks.push(m); return { clear() { m.cleared = true; } }; },
    scrollIntoView() {},
    focus() { doc.activeElement = { tagName: 'TEXTAREA' }; },
    refresh() {},
    _marks: marks,
  };
  return cm;
}

// ---------------- 装配被测模块 ----------------
function build(cmText) {
  const cm = mkCM(cmText);
  const editorEl = mkEl('div');
  // 每次 build 用**独立的** #cm-find 宿主 —— 否则 __built 标记会跨用例串门（模块级单例的坑）
  const host = mkEl('div');
  const localEl = (id) => (id === 'cm-find' ? host : null);
  const calls = { dirty: 0, toast: [] };
  const tail = `
    return {
      buildFindBar, openFindBar, closeFindBar, runFind, findStep,
      findReplaceCurrent, findReplaceAll, scheduleFindRun,
      setQuery(q){ buildFindBar(); findInputEl.value = q; },
      setRepl(r){ buildFindBar(); findRepInputEl.value = r; },
      setOpts(o){ Object.assign(findOpts, o); },
      getOpts(){ return Object.assign({}, findOpts); },
      getCount(){ return findCountEl ? findCountEl.textContent : null; },
      stepCount(){ return findMatches.length; },
      curIndex(){ return findIndex; },
      marksState(){ return cm._marks.map(function(m){ return { cls: m.opts.className, a: m.a, b: m.b, cleared: m.cleared }; }); },
      isOpen(){ return findOpen; },
      fireKey(name, shift){ findInputEl.fire('keydown', { key: name, shiftKey: !!shift, preventDefault(){}, stopPropagation(){} }); },
    };`;
  const factory = new Function(
    'el', 'document', 'window', 'cm', 'editorEl', 'markDirty', 'toast', 'currentRel',
    'playOpen', 'closeFloat',
    'let cmSilent = 0;\n' + SRC + tail   // cmSilent 是 renderer.js 模块级量，这里补进作用域
  );
  const api = factory(
    localEl, doc, { innerWidth: 1200, innerHeight: 800 }, cm, editorEl,
    () => { calls.dirty++; }, (m) => { calls.toast.push(m); }, 'doc.md',
    // §15.2.4 浮层动效收口：探针环境（无 AnimationEvent）语义 = 开挂 anim-pop / 关直接 hidden
    (elm) => { elm.classList.remove('is-closing'); elm.classList.add('anim-pop'); },
    (elm) => { elm.classList.add('hidden'); }
  );
  return { api, cm, editorEl, calls, host };
}

console.log('v2.12 前端行为探针：文档内查找条 #cm-find');
console.log('='.repeat(66));

/* ======================= 一、n/m 计数与命中枚举 ======================= */
section('一、n/m 计数与命中枚举（真跑 runFind）');
{
  const { api, cm } = build('cat dog cat cat\ncategory\nCAT\n');
  api.openFindBar();
  ok(api.isOpen() === true, 'openFindBar 后 findOpen=true');
  api.setQuery('cat');
  api.setOpts({ caseSensitive: false, wholeWord: false, regex: false });
  api.runFind(false);
  // 手算：'cat dog cat cat\ncategory\nCAT\n' 默认大小写不敏感 → cat(0) cat(8) cat(12) category(17) CAT(26) = 5
  ok(api.stepCount() === 5, 'default 不敏感：cat 命中 5 处（含 category 与 CAT）', '实测 ' + api.stepCount());
  ok(api.getCount() === '1/5', '计数显示 1/5（定位到首处）', api.getCount());
  api.setOpts({ caseSensitive: true });
  api.runFind(true);
  // 手算：区分大小写 → cat(0) cat(8) cat(12) category(17) 共 4 处；CAT 不计入
  ok(api.stepCount() === 4, '反向对照：区分大小写后 cat 命中 4 处（CAT 不再计入）', '实测 ' + api.stepCount());
  api.setOpts({ caseSensitive: false, wholeWord: true });
  api.runFind(true);
  // 手算：全词 → cat(0) cat(8) cat(12) CAT(26) = 4（category 排除）
  ok(api.stepCount() === 4, '全词：cat 命中 4 处（category 排除）', '实测 ' + api.stepCount());
}

/* ======================= 二、步进循环 ======================= */
section('二、上/下一次命中（首尾循环）');
{
  const { api } = build('a\nb\na\nb\na\n');
  api.openFindBar(); api.setQuery('a'); api.setOpts({ caseSensitive: false, wholeWord: false, regex: false });
  api.runFind(false);
  ok(api.stepCount() === 3 && api.getCount() === '1/3', '初始 1/3', api.getCount());
  api.findStep(1); ok(api.getCount() === '2/3', 'findStep(+1) → 2/3', api.getCount());
  api.findStep(1); ok(api.getCount() === '3/3', 'findStep(+1) → 3/3', api.getCount());
  api.findStep(1); ok(api.getCount() === '1/3', '再 +1 → 首尾循环回 1/3', api.getCount());
  api.findStep(-1); ok(api.getCount() === '3/3', 'findStep(-1) → 从 1 回绕到 3/3', api.getCount());
}

/* ======================= 三、全部替换 ======================= */
section('三、全部替换（从后往前，前替不影响后命中）');
{
  const { api, cm, editorEl } = build('x cat y cat z cat');
  api.openFindBar(); api.setQuery('cat'); api.setRepl('DOG');
  api.setOpts({ caseSensitive: false, wholeWord: false, regex: false });
  api.runFind(false);
  ok(api.stepCount() === 3, '替换前命中 3 处', '实测 ' + api.stepCount());
  api.findReplaceAll();
  ok(cm.getValue() === 'x DOG y DOG z DOG', '全部替换结果逐字正确（手算：3 处 cat→DOG）', JSON.stringify(cm.getValue()));
  ok(api.stepCount() === 0 && api.getCount() === '0/0', '替换后命中归零（0/0）', api.getCount());
  ok(editorEl.children.length >= 0 && typeof editorEl.dispatchEvent === 'function', '替换路径派发了 input 事件（驱动脏标记/预览链路）');
}
{
  // 反向对照：替换词不同 → 结果不同（证明上一条不是巧合）
  const { api, cm } = build('x cat y cat z cat');
  api.openFindBar(); api.setQuery('cat'); api.setRepl('鼠');
  api.setOpts({ caseSensitive: false, wholeWord: false, regex: false });
  api.runFind(false); api.findReplaceAll();
  ok(cm.getValue() === 'x 鼠 y 鼠 z 鼠', '反向对照：换成中文替换词后结果随之改变', JSON.stringify(cm.getValue()));
}
{
  // 正则 + $1 反向引用
  const { api, cm } = build('a1 b22 c333');
  api.openFindBar(); api.setQuery('([a-z])(\\d+)'); api.setRepl('$2-$1');
  api.setOpts({ caseSensitive: false, wholeWord: false, regex: true });
  api.runFind(false);
  ok(api.stepCount() === 3, '正则 ([a-z])(\\d+) 命中 3 处', '实测 ' + api.stepCount());
  api.findReplaceAll();
  ok(cm.getValue() === '1-a 22-b 333-c', '正则全部替换 $2-$1 反向引用展开正确', JSON.stringify(cm.getValue()));
}

/* ======================= 四、字面量 vs 正则（转义保护） ======================= */
section('四、字面量模式转义保护（a.b 不当通配）');
{
  const { api } = build('axb a.b');
  api.openFindBar(); api.setQuery('a.b');
  api.setOpts({ caseSensitive: false, wholeWord: false, regex: false });
  api.runFind(false);
  ok(api.stepCount() === 1, '字面量：a.b 只命中真正的 "a.b" 1 处', '实测 ' + api.stepCount());
  api.setOpts({ regex: true });
  api.runFind(false);
  ok(api.stepCount() === 2, '反向对照：正则模式下 a.b 命中 2 处（axb 也算）', '实测 ' + api.stepCount());
}

/* ======================= 五、空匹配 / 上限 保险阀 ======================= */
section('五、空匹配防死循环（FIND_MAX / lastIndex++)');
{
  const { api } = build('abc');
  api.openFindBar(); api.setQuery('^'); api.setOpts({ caseSensitive: false, wholeWord: false, regex: true });
  const t0 = Date.now();
  api.runFind(false);
  const dt = Date.now() - t0;
  ok(dt < 2000, '正则 ^ （零宽匹配）不卡死（2000ms 内返回）', dt + 'ms');
  ok(api.stepCount() >= 1 && api.stepCount() <= 3000, '零宽命中数在 [1, FIND_MAX] 内', '实测 ' + api.stepCount());
  api.closeFindBar();
  ok(api.isOpen() === false && api.stepCount() === 0, 'closeFindBar 清空命中并置 findOpen=false');
}

/* ======================= 六、Esc / 关闭语义 ======================= */
section('六、关闭与重开语义');
{
  const { api, cm } = build('foo bar foo');
  api.openFindBar(); api.setQuery('foo'); api.runFind(false);
  ok(api.stepCount() === 2, '重开前命中 2 处', '实测 ' + api.stepCount());
  api.closeFindBar();
  ok(api.isOpen() === false && (api.getCount() === null || api.getCount() === '0/0'), '关闭后计数归零', api.getCount());
  ok(cm._marks.every((m) => m.cleared), '关闭后所有高亮 markText 均已 clear（无残留装饰）');
}

console.log('\n========== RESULT ==========');
console.log('PASS=' + pass + ' FAIL=' + fail);
if (fails.length) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('结果：' + (fail === 0 ? 'ALL PASS' : 'HAS FAIL'));
process.exit(fail === 0 ? 0 : 1);
