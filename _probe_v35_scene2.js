/* _probe_v35_scene2.js —— 设置壳内切场景：pane 是否跟切（修复后复验） */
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
      'if(!els.length) return "MISS:"+' + JSON.stringify(sel) + '+' + JSON.stringify(textMatch || '') + ';' +
      'els[0].click(); return "OK";})()');
  }
  const snap = async (label) => {
    const s = await ev('(() => {' +
      'const pill=document.querySelector(".scene-pill-btn");' +
      'const on=document.querySelector(".rail-tab.on");' +
      'const q=(id)=>{const e=document.getElementById(id);return e?(e.classList.contains("hidden")?"hid":"VIS"):"none";};' +
      'const tabs=[].slice.call(document.querySelectorAll(".rail-tab")).map((t)=>t.getAttribute("data-tab")).join(",");' +
      'return { pill: pill?pill.textContent:"", onTab: on?(on.getAttribute("data-tab")||""):"", tabs:tabs, tree:q("tree"), list:q("list"), todo:q("todo-pane") };})()');
    console.log('  [' + label + '] pill=' + s.pill + ' onTab=' + s.onTab + ' rail=[' + s.tabs + '] tree=' + s.tree + ' list=' + s.list + ' todo=' + s.todo);
    return s;
  };
  async function waitTrue(expr, timeout, label) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 5000)) {
      let v = null;
      try { v = await ev(expr); } catch (_) {}
      if (v === true) { console.log('  · ' + label + ' ' + (Date.now() - t0) + 'ms'); return Date.now() - t0; }
      await sleep(50);
    }
    return -1;
  }

  console.log('===== scene-in-shell verify =====');
  let s = await snap('baseline');
  await click('#ai-cfg'); await sleep(400);
  console.log('nav → ' + await click('.settings-nav-item', '场景与模板'));
  await sleep(300);
  const target = /日常/.test(s.pill) ? '素材收集' : '日常记录';
  console.log('click scene ' + target + ' → ' + await click('.scene-item', target.slice(0, 2)));
  const pillMs = await waitTrue('(() => { const p=(document.querySelector(".scene-pill-btn")||{}).textContent||""; return p.indexOf(' + JSON.stringify(target.slice(0, 2)) + ') >= 0; })()', 5000, 'pill 跟切');
  await snap('after scene click (shell open)');
  // 关壳再看
  await click('#modal-ok'); await sleep(400);
  const s2 = await snap('shell closed');
  console.log('pill=' + (pillMs >= 0 ? 'OK' : 'FAIL'));
  console.log('===== end =====');
  try { ws.close(); } catch (_) {}
  process.exit(0);
})().catch((e) => { console.error('FATAL: ' + (e && e.message || e)); process.exit(2); });
