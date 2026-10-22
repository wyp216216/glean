'use strict';
const http = require('http');
const PORT = process.argv[2] || '9222';
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    const m = JSON.parse(evt.data);
    if (m.method === 'Runtime.exceptionThrown') {
      console.log('[exception]', JSON.stringify(m.params.exceptionDetails).slice(0, 500));
    }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res) => ws.addEventListener('open', res));
  const send = (method, params) => new Promise((res) => {
    const mid = ++id; pending.set(mid, (m) => res(m));
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    const inner = r.result && r.result.result ? r.result.result : r.result;
    if (inner && inner.exceptionDetails) console.log('[eval-exception]', JSON.stringify(inner.exceptionDetails).slice(0, 600));
    return inner ? inner.value : undefined;
  };
  await send('Runtime.enable');
  const snap = '(() => { const h = (id) => { const el = document.getElementById(id); return el ? el.classList.contains("hidden") : null; };' +
    'const mb = document.getElementById("modal-box");' +
    'return JSON.stringify({' +
    'on:(document.querySelector(".rail-tab.on")||{getAttribute:()=>""}).getAttribute("data-tab"),' +
    'pill:(document.querySelector(".scene-pill-btn")||{}).textContent,' +
    'rail: !!document.body.className.match(/sidebar-rail/),' +
    'modalOpen: mb ? !mb.classList.contains("hidden") || mb.offsetParent !== null : false,' +
    'todo:h("todo-pane"),list:h("list"),tree:h("tree") }); })()';
  console.log('S0:', await ev(snap));
  await ev('document.querySelector(\'.rail-tab[data-tab="todo"]\').click();"c"');
  for (const ms of [400, 1000, 2000, 4000, 8000]) {
    await sleep(ms);
    console.log('S+' + ms + ':', await ev(snap));
  }
  console.log('errs:', await ev('JSON.stringify(window.__errs||[])'));
  process.exit(0);
})().catch((e) => { console.error('FATAL', e && e.message); process.exit(2); });
