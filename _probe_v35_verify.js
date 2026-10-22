/* _probe_v35_verify.js —— 修复后验证：
 *  ① 日常场景 todo↔docs 往返：两侧 pane 都要跟切（修复前 todo→docs 不切）
 *  ② 设置壳宽度 = 800（modal--l）
 *  谓词修正：visible = !classList.contains('hidden')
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
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP timeout: ' + method)); }, 20000);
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
  // visible = !hidden
  async function waitVisible(elId, timeout) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 5000)) {
      const v = await ev('(() => { const e=document.getElementById(' + JSON.stringify(elId) + '); return !!e && !e.classList.contains("hidden"); })()');
      if (v === true) return Date.now() - t0;
      await sleep(40);
    }
    return -1;
  }
  const snap = async (label) => {
    const s = await ev('(() => {' +
      'const pill=document.querySelector(".scene-pill-btn");' +
      'const on=document.querySelector(".rail-tab.on");' +
      'const q=(id)=>{const e=document.getElementById(id);return e?(e.classList.contains("hidden")?"hid":"VIS"):"none";};' +
      'return { pill: pill?pill.textContent:"", onTab: on?(on.getAttribute("data-tab")||""):"", tree:q("tree"), list:q("list"), todo:q("todo-pane") };})()');
    console.log('  [' + label + '] pill=' + s.pill + ' onTab=' + s.onTab + ' tree=' + s.tree + ' list=' + s.list + ' todo=' + s.todo);
    return s;
  };

  let pass = 0, fail = 0;
  const ok = (c, label, extra) => {
    if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
    else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
  };

  console.log('===== verify start =====');
  // 0. reload 加载修复后的 renderer
  await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2500);
  let s = await snap('after reload');

  // 1. 场景归位到「日常记录」（若不是）
  if (!/日常/.test(s.pill)) {
    await click('#ai-cfg'); await sleep(350);
    await click('.settings-nav-item', '场景与模板'); await sleep(300);
    await click('.scene-item', '日常'); await sleep(300);
    await click('#modal-ok'); await sleep(500);
    s = await snap('scene=日常');
  }

  // 2. 设置壳宽度
  await click('#ai-cfg'); await sleep(400);
  const w = await ev('document.getElementById("modal-box").offsetWidth');
  ok(w >= 780, '设置壳宽度 ≥780（L 档 800）', 'w=' + w);
  await click('#modal-ok'); await sleep(400);

  // 3. todo↔docs 往返（修复核心）
  await click('.rail-tab[data-tab="todo"]');
  const t1 = await waitVisible('todo-pane', 5000);
  ok(t1 >= 0, 'docs→todo：todo-pane 可见', t1 + 'ms');
  ok(t1 >= 0 && t1 <= 600, 'docs→todo ≤600ms', t1 + 'ms');
  s = await snap('on todo');

  await click('.rail-tab[data-tab="docs"]');
  const t2 = await waitVisible('tree', 5000);
  ok(t2 >= 0, 'todo→docs：tree 可见（修复点）', t2 + 'ms');
  ok(t2 >= 0 && t2 <= 600, 'todo→docs ≤600ms', t2 + 'ms');
  s = await snap('after docs');

  // 4. 再往返两轮测稳定性 + 主区回文档（overview 退出）
  for (let i = 0; i < 2; i++) {
    await click('.rail-tab[data-tab="todo"]');
    const a = await waitVisible('todo-pane', 5000);
    await click('.rail-tab[data-tab="docs"]');
    const b = await waitVisible('tree', 5000);
    ok(a >= 0 && b >= 0, 'round' + (i + 1) + ' 往返均跟切', '→todo ' + a + 'ms, →docs ' + b + 'ms');
  }

  // 5. 从 todo 直接切 search 再回 docs（跨档回归）
  await click('.rail-tab[data-tab="todo"]'); await sleep(200);
  const hasSearch = await ev('!!document.querySelector(\'.rail-tab[data-tab="search"]\')');
  if (hasSearch) {
    await click('.rail-tab[data-tab="search"]'); await sleep(200);
    await click('.rail-tab[data-tab="docs"]');
    const t3 = await waitVisible('tree', 5000);
    ok(t3 >= 0, 'todo→search→docs：回 docs 跟切', t3 + 'ms');
  }

  console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  try { ws.close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL: ' + (e && e.message || e)); process.exit(2); });
