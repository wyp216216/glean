/* _probe_workpane.js —— 现场核：进 project 档时 T1 内容(#tree/#list) 是否仍可见（工作族显隐真源） */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9222);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res) => ws.addEventListener('open', () => res()));
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('timeout')); }, 15000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, userGesture: true, awaitPromise: true });
    const inner = r.result && r.result.result ? r.result.result : r.result;
    if (inner && inner.exceptionDetails) throw new Error('JS: ' + inner.exceptionDetails.text);
    return inner ? inner.value : undefined;
  };
  const click = (sel, tm) => ev('(function(){let e=[].slice.call(document.querySelectorAll(' + JSON.stringify(sel) + '));const t=' + JSON.stringify(tm || null) + ';if(t)e=e.filter(x=>(x.textContent||"").indexOf(t)>=0);if(!e.length)return "MISS";e[0].click();return "OK";})()');
  const vis = async (label) => {
    const s = await ev('(() => {' +
      'const q=(sel)=>{const e=document.querySelector(sel);return e?((getComputedStyle(e).display==="none")?"none":"shown"):"absent";};' +
      'const on=document.querySelector(".rail-tab.on");' +
      'return { onTab:on?on.getAttribute("data-tab"):"", body:document.body.className,' +
      'head:q(".sidebar-head"), tree:q("#tree"), list:q("#list"), todo:q("#todo-pane"),' +
      'proj:q("#project-pane"), task:q("#task-pane"), meets:q("#meetings-pane"), studio:q("#studio-pane"), ai:q("#ai-res-pane") };})()');
    console.log('  [' + label + '] onTab=' + s.onTab + '\n     body=' + s.body + '\n     head=' + s.head + ' tree=' + s.tree + ' list=' + s.list + ' todo=' + s.todo + ' proj=' + s.proj + ' task=' + s.task + ' meets=' + s.meets + ' studio=' + s.studio + ' ai=' + s.ai);
    return s;
  };
  console.log('===== workpane 显隐核查 =====');
  await vis('baseline');
  // 切到通用办公场景（含 project/task/meetings）
  console.log('  shell → ' + await click('#ai-cfg'));
  await sleep(350);
  console.log('  nav → ' + await click('.settings-nav-item', '场景与模板'));
  await sleep(300);
  console.log('  scene 办公 → ' + await click('.scene-item', '通用办公'));
  await sleep(400);
  await click('#modal-ok'); await sleep(400);
  await vis('scene=办公');
  for (const t of ['project', 'task', 'meetings', 'todo', 'docs']) {
    const rc = await click('.rail-tab[data-tab="' + t + '"]');
    await sleep(350);
    await vis('click ' + t + ' (' + rc + ')');
  }
  // 还原
  await click('#ai-cfg'); await sleep(300);
  await click('.settings-nav-item', '场景与模板'); await sleep(300);
  await click('.scene-item', '日常'); await sleep(300);
  await click('#modal-ok'); await sleep(300);
  console.log('===== end =====');
  try { ws.close(); } catch (_) {}
  process.exit(0);
})().catch((e) => { console.error('FATAL: ' + e.message); process.exit(2); });
