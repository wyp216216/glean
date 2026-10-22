/* _probe_v35_diag.js —— v3.5 切换问题诊断：逐步打印点击返回值 + mask 状态 + pane 时间线 */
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
      'if(!els.length) return "MISS:"+' + JSON.stringify(sel) + ';' +
      'const e=els[0]; const r=e.getBoundingClientRect();' +
      'e.click(); return "OK@"+Math.round(r.x)+","+Math.round(r.y)+" w="+Math.round(r.width)+" h="+Math.round(r.height);})()');
  }
  const STATE = '(() => {' +
    'const pill=document.querySelector(".scene-pill-btn");' +
    'const on=document.querySelector(".rail-tab.on");' +
    'const mask=document.getElementById("modal-mask");' +
    'const box=document.getElementById("modal-box");' +
    'const todo=document.getElementById("todo-pane");' +
    'const tree=document.getElementById("tree");' +
    'const list=document.getElementById("list");' +
    'const lv=(window.innerWidth?null:null);' +
    'return {' +
    'pill: pill?pill.textContent:"", onTab: on?(on.getAttribute("data-tab")||""):"",' +
    'maskHidden: mask?mask.classList.contains("hidden"):null,' +
    'boxW: box?box.offsetWidth:0,' +
    'todoHidden: todo?todo.classList.contains("hidden"):null,' +
    'treeHidden: tree?tree.classList.contains("hidden"):null,' +
    'listHidden: list?list.classList.contains("hidden"):null };})()';
  const snap = async (label) => {
    const s = await ev(STATE);
    console.log('  [' + label + '] pill=' + s.pill + ' onTab=' + s.onTab +
      ' maskHidden=' + s.maskHidden + ' boxW=' + s.boxW +
      ' todo=' + (s.todoHidden ? 'hid' : 'VIS') + ' tree=' + (s.treeHidden ? 'hid' : 'VIS') + ' list=' + (s.listHidden ? 'hid' : 'VIS'));
    return s;
  };

  console.log('===== diag start =====');
  const s0 = await snap('baseline');

  // 1. 开设置壳
  console.log('-- click #ai-cfg → ' + await click('#ai-cfg'));
  await sleep(400);
  await snap('settings open');

  // 2. 设置壳内切场景（若当前 pill 已是目标则先选另一个）
  const target = /日常/.test(s0.pill) ? '素材收集' : '日常记录';
  console.log('-- click scene-item "' + target + '" → ' + await click('.scene-item', target.slice(0, 2)));
  for (const ms of [50, 200, 600]) { await sleep(ms); await snap('scene+t' + ms); }

  // 3. 点 #modal-cancel 关壳（逐步验证）
  console.log('-- click #modal-cancel → ' + await click('#modal-cancel'));
  await sleep(80); await snap('cancel+t80');
  await sleep(300); await snap('cancel+t380');

  // 若 mask 还在，再点一次并读 mask classList 原文
  let s = await ev(STATE);
  if (!s.maskHidden) {
    console.log('!! mask 仍未隐藏，读 mask classList：' + await ev('document.getElementById("modal-mask").className'));
    console.log('!! 再点一次 → ' + await click('#modal-cancel'));
    await sleep(400); await snap('cancel retry');
  }

  // 4. 关壳后点 rail docs / todo，逐步时间线
  console.log('-- click rail docs → ' + await click('.rail-tab[data-tab="docs"]'));
  for (const ms of [50, 200, 600, 1500]) { await sleep(ms); await snap('docs+t' + ms); }
  console.log('-- click rail todo → ' + await click('.rail-tab[data-tab="todo"]'));
  for (const ms of [50, 200, 600, 1500]) { await sleep(ms); await snap('todo+t' + ms); }

  console.log('===== diag end =====');
  try { ws.close(); } catch (_) {}
  process.exit(0);
})().catch((e) => { console.error('FATAL: ' + (e && e.message || e)); process.exit(2); });
