/* ============================================================================
 * _probe_v35_switch.js —— v3.5 设置壳真机走查：场景切换 / rail 切换是否生效 + 耗时
 *
 * 复现若云老师报的两个现象：
 *   ① 「切换功能后，主页面、侧边栏没切？而且切换很慢」
 *      —— 从设置壳「场景与模板」页点场景行，验 pill / rail 选中 / 侧栏 pane / 主区 是否跟切 + 耗时；
 *      —— 关壳后点 rail 标签（docs / todo），验侧栏 pane 是否跟切 + 耗时。
 *   ② 设置弹窗太窄 —— 本探针顺带读 #modal-box 实宽作为证据。
 *
 * 判据全部走真实 UI（renderer 是 IIFE，window 上无内部函数）：
 *   .scene-pill-btn 文本 / .rail-tab.on[data-tab] / #todo-pane.hidden / #tree.hidden / #modal-box 宽
 * ========================================================================== */
'use strict';
const http = require('http');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9222);

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  if (!page) throw new Error('无 index.html page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('ws 连接超时')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 超时：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    // CDP 回包双层：{ id, result: { result: { type, value } } }（resolve 的是整条消息）
    const inner = r.result && r.result.result ? r.result.result : r.result;
    if (inner && inner.exceptionDetails) {
      const d = inner.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text));
    }
    if (!inner || inner.value === undefined) {
      console.log('  [ev-debug] raw=' + JSON.stringify(r).slice(0, 300));
    }
    return inner ? inner.value : undefined;
  }
  // 点击真实元素（固定 querySelector 派发，不用 elementFromPoint）
  async function click(sel, textMatch) {
    return ev('(function(){' +
      'const sel=' + JSON.stringify(sel) + ';' +
      'const tm=' + JSON.stringify(textMatch || null) + ';' +
      'let els=[].slice.call(document.querySelectorAll(sel));' +
      'if(tm) els=els.filter((e)=>(e.textContent||\'\').indexOf(tm)>=0);' +
      'if(!els.length) return \"MISS:\"+sel+\":\"+(tm||\"\");' +
      'els[0].click(); return \"OK\";})()');
  }
  // 轮询直到谓词为真；返回耗时 ms 或 -1（超时）
  async function waitFor(expr, timeout, label) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 5000)) {
      let v = null;
      try { v = await ev(expr); } catch (_) { /* 瞬态 */ }
      if (v === true) { const ms = Date.now() - t0; console.log('  · ' + label + ' 耗时 ' + ms + 'ms'); return ms; }
      await sleep(50);
    }
    return -1;
  }
  const state = '(() => {' +
    'const pillEl = document.querySelector(".scene-pill-btn");' +
    'const onEl = document.querySelector(".rail-tab.on");' +
    'const todo = document.getElementById("todo-pane");' +
    'const tree = document.getElementById("tree");' +
    'const box = document.getElementById("modal-box");' +
    'return {' +
    'pill: pillEl ? pillEl.textContent : "",' +
    'onTab: onEl ? (onEl.getAttribute("data-tab") || "") : "",' +
    'todoHidden: todo ? todo.classList.contains("hidden") : null,' +
    'treeHidden: tree ? tree.classList.contains("hidden") : null,' +
    'modalW: box ? box.offsetWidth : 0 };})()';

  console.log('===== v3.5 设置壳真机走查：切换生效性 + 耗时 =====');

  // ---- 0. 基线 ----
  const s0 = await ev(state);
  console.log('  基线：pill=' + s0.pill + ' onTab=' + JSON.stringify(s0.onTab) + ' todoHidden=' + s0.todoHidden + ' treeHidden=' + s0.treeHidden);

  // ---- 1. 设置弹窗实宽（现象②证据）----
  await click('#ai-cfg');
  await sleep(400);
  const s1 = await ev(state);
  console.log('  设置弹窗 #modal-box 宽 = ' + s1.modalW + 'px');
  ok(s1.modalW >= 760, '设置弹窗宽度 ≥760（wide=560 太窄）', 'w=' + s1.modalW);

  // ---- 2. 设置壳内切场景：生效性 + 耗时（现象①）----
  await click('.settings-nav-item', '场景与模板');
  await sleep(300);
  // 当前若已是「日常记录」则先切到「素材收集」制造差异，再切回
  const cur = await ev(state);
  const targetA = /日常/.test(cur.pill) ? '素材收集' : '日常记录';
  const t0 = Date.now();
  const rc = await click('.scene-item', targetA);
  if (String(rc).indexOf('MISS') === 0) { ok(false, '场景行可点', rc); }
  else {
    const pillMs = await waitFor('(() => { const p=(document.querySelector(".scene-pill-btn")||{}).textContent||""; return p.indexOf(' + JSON.stringify(targetA.slice(0, 2)) + ') >= 0; })()', 5000, 'pill 变 ' + targetA);
    const homeOk = await waitFor('(() => { const b=document.querySelector(".rail-tab.on"); return !!b; })()', 5000, 'rail 有选中项');
    ok(pillMs >= 0, '设置壳内切场景 → 场景胶囊跟随（≤5s）', pillMs + 'ms');
    ok(pillMs >= 0 && pillMs <= 800, '设置壳内切场景 → 胶囊跟随 ≤800ms（不慢）', pillMs + 'ms');
    // 切到目标场景后，sideTab 应 = 该场景 defaultTab（日常→diary：#todo-pane 应隐藏；素材→note）
    const wantTodoHidden = targetA === '日常记录';
    const paneMs = await waitFor('document.getElementById("todo-pane").classList.contains("hidden") === ' + wantTodoHidden, 5000, '侧栏 pane 跟切');
    ok(paneMs >= 0, '设置壳内切场景 → 侧栏 pane 跟切（' + (wantTodoHidden ? 'todo-pane 隐藏' : 'todo-pane 可见') + '）', paneMs + 'ms');
    ok(paneMs >= 0 && paneMs <= 800, '侧栏 pane 跟切 ≤800ms（不慢）', paneMs + 'ms');
  }

  // ---- 3. 关壳后点 rail 标签：生效性 + 耗时（现象①另一半）----
  // ★ 设置壳 openModal 是 okText:'关闭' + cancelText:null → 关闭钮是 #modal-ok（#modal-cancel 是 0×0 隐藏钮，点了也走 closeModal 但语义错）
  await click('#modal-ok');
  await sleep(300);
  // 3a. 点 docs（非 TYPE_TAB，无 save 前置）
  let t1 = Date.now();
  await click('.rail-tab[data-tab="docs"]');
  const docsMs = await waitFor('document.getElementById("tree").classList.contains("hidden") === false', 5000, 'rail 点 docs → 文档树出现');
  ok(docsMs >= 0, 'rail 点 docs → 侧栏切到文档树（≤5s）', docsMs + 'ms');
  ok(docsMs >= 0 && docsMs <= 600, 'rail 点 docs → 跟切 ≤600ms（不慢）', docsMs + 'ms');
  // 3b. 点 todo（TYPE_TAB，脏文档时先 save）
  await click('.rail-tab[data-tab="todo"]');
  const todoMs = await waitFor('document.getElementById("todo-pane").classList.contains("hidden") === false', 5000, 'rail 点 todo → 任务工作台出现');
  ok(todoMs >= 0, 'rail 点 todo → 侧栏切到任务工作台（≤5s）', todoMs + 'ms');
  ok(todoMs >= 0 && todoMs <= 600, 'rail 点 todo → 跟切 ≤600ms（不慢）', todoMs + 'ms');

  // ---- 收尾：恢复日常 ----
  console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); process.exitCode = 1; }
  try { ws.close(); } catch (_) {}
  process.exit(process.exitCode || 0);
})().catch((e) => { console.error('PROBE-FATAL: ' + (e && e.message || e)); process.exit(2); });
