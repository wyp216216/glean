/* _probe_v35_switch2.js —— 复现若云老师「切了没反应/慢」：
 *  日常场景 → 点 todo（进类型视图）→ 点 docs：验侧栏 pane / 主区是否跟切（预期复现「没切」）
 *  再测 docs→todo / todo→docs 往返耗时（预期「慢」量化）
 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9222);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('ws timeout')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP timeout: ' + method)); }, 15000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    const inner = r.result && r.result.result ? r.result.result : r.result;
    if (inner && inner.exceptionDetails) {
      const d = inner.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text));
    }
    return inner ? inner.value : undefined;
  }
  async function click(sel, textMatch) {
    return ev('(function(){' +
      'let els=[].slice.call(document.querySelectorAll(' + JSON.stringify(sel) + '));' +
      'const tm=' + JSON.stringify(textMatch || null) + ';' +
      'if(tm) els=els.filter((e)=>(e.textContent||"").indexOf(tm)>=0);' +
      'if(!els.length) return "MISS";' +
      'els[0].click(); return "OK";})()');
  }
  const STATE = '(() => {' +
    'const pill=document.querySelector(".scene-pill-btn");' +
    'const on=document.querySelector(".rail-tab.on");' +
    'const q=(id)=>{const e=document.getElementById(id);return e?(e.classList.contains("hidden")?"hid":"VIS"):"none";};' +
    'return {' +
    'pill: pill?pill.textContent:"", onTab: on?(on.getAttribute("data-tab")||""):"",' +
    'tree:q("tree"), list:q("list"), todo:q("todo-pane"), diary:q("diary-pane"), note:q("note-pane"),' +
    'meetWb:q("meetings-pane"), overview:q("overview-home") };})()';
  const snap = async (label) => {
    const s = await ev(STATE);
    console.log('  [' + label + '] pill=' + s.pill + ' onTab=' + s.onTab +
      ' tree=' + s.tree + ' list=' + s.list + ' todo=' + s.todo + ' diary=' + s.diary + ' note=' + s.note + ' meetWb=' + s.meetWb);
    return s;
  };
  async function waitPane(id, wantVisible, timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 5000)) {
      const v = await ev('(() => { const e=document.getElementById(' + JSON.stringify(id) + '); return e ? (e.classList.contains("hidden") !== ' + (!wantVisible) + ') : false; })()');
      if (v === true) return Date.now() - t0;
      await sleep(40);
    }
    return -1;
  }

  console.log('===== repro start =====');
  let s = await snap('baseline');

  // 0. 若 pill 不是「日常」：开设置壳 → 场景与模板 → 点日常记录 → 关闭
  if (!/日常/.test(s.pill)) {
    await click('#ai-cfg'); await sleep(350);
    const nav = await click('.settings-nav-item', '场景与模板');
    await sleep(300);
    console.log('  nav 场景与模板 → ' + nav);
    console.log('  click 日常记录 → ' + await click('.scene-item', '日常'));
    await sleep(300);
    s = await snap('scene switched (shell open)');
    console.log('  click #modal-ok(关闭) → ' + await click('#modal-ok'));
    await sleep(500);
    s = await snap('shell closed');
  }

  // 1. rail 里有没有 todo？
  const hasTodo = await ev('!!document.querySelector(\'.rail-tab[data-tab="todo"]\')');
  console.log('  rail has todo tab: ' + hasTodo);
  if (!hasTodo) { console.log('!! 当前场景 rail 无 todo，无法复现'); process.exit(3); }

  // 2. 点 todo（进类型工作台）
  let t0 = Date.now();
  await click('.rail-tab[data-tab="todo"]');
  const ms1 = await waitPane('todo-pane', true, 5000);
  console.log('  docs→todo: todo-pane 可见耗时 ' + ms1 + 'ms');
  await snap('on todo');

  // 3. 点 docs（复现「没切」）
  t0 = Date.now();
  await click('.rail-tab[data-tab="docs"]');
  const ms2 = await waitPane('tree', true, 3000);
  console.log('  todo→docs: tree 可见耗时 ' + (ms2 < 0 ? '超时(3s) —— 复现「没切」' : ms2 + 'ms'));
  await snap('after docs click');

  // 4. 再往返两次量化耗时
  for (let i = 0; i < 2; i++) {
    t0 = Date.now();
    await click('.rail-tab[data-tab="todo"]');
    const a = await waitPane('todo-pane', true, 5000);
    t0 = Date.now();
    await click('.rail-tab[data-tab="docs"]');
    const b = await waitPane('tree', true, 3000);
    console.log('  round' + (i + 1) + ': →todo ' + a + 'ms, →docs ' + (b < 0 ? '超时' : b + 'ms'));
  }

  console.log('===== repro end =====');
  try { ws.close(); } catch (_) {}
  process.exit(0);
})().catch((e) => { console.error('FATAL: ' + (e && e.message || e)); process.exit(2); });
