/* _probe_v35_tpl_diag.js —— 诊断：window.api 是否暴露 / 主进程 handler 是否返回 / 页面报错 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9351);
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
  let id = 0; const pending = new Map(); const logs = [];
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.method === 'Runtime.consoleAPICalled') {
      logs.push(m.params.type + ': ' + (m.params.args || []).map((a) => a.value !== undefined ? String(a.value) : (a.description || a.type)).join(' '));
    }
    if (m.method === 'Runtime.exceptionThrown') {
      logs.push('EXCEPTION: ' + ((m.params.exceptionDetails.exception || {}).description || m.params.exceptionDetails.text));
    }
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
      return 'JSERR: ' + ((d.exception && d.exception.description) || d.text);
    }
    return inner ? inner.value : undefined;
  }
  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2800);
  console.log('--- 1. preload 暴露面 ---');
  console.log('templateSave: ' + await ev('typeof window.api.templateSave'));
  console.log('templateDelete: ' + await ev('typeof window.api.templateDelete'));
  console.log('templateOpenDir: ' + await ev('typeof window.api.templateOpenDir'));

  console.log('--- 2. 直接打主进程 ---');
  console.log('save(root doc / 无库) → ' + await ev('(async () => { try { return JSON.stringify(await window.api.templateSave({ name: "诊断模板", body: "hello body" })); } catch (e) { return "ERR:" + (e && e.message); } })()'));

  await ev('(async () => { try { return JSON.stringify(await window.api.addLibrary({ create: { name: "诊断库" } })); } catch (e) { return "ERR"; } })()');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2600);
  console.log('建档 → ' + await ev('(async () => { const c = await window.api.createEntry("", "诊断文档.md", "file"); const w = await window.api.writeFile("诊断文档.md", "# 诊断文档\\n\\n正文。\\n"); return JSON.stringify([c, w]); })()'));
  await send('Page.reload', { ignoreCache: true });
  await sleep(2600);
  console.log('--- 3. save with lib ---');
  console.log('save → ' + await ev('(async () => { try { return JSON.stringify(await window.api.templateSave({ name: "诊断模板2", desc: "d", icon: "📄", type: "", scene: "", body: "# x\\n\\n正文。\\n" })); } catch (e) { return "ERR:" + (e && e.message); } })()'));
  console.log('list user → ' + await ev('(async () => { const l = await window.api.listTemplates(); return JSON.stringify((l||[]).filter(t => t.source === "user")); })()'));

  console.log('--- 4. 打开文档 + 设置壳点按钮 ---');
  await ev('(function(){ const t=[].slice.call(document.querySelectorAll("#list .item, #tree .row, .item")); const e=t.find(x=>(x.textContent||"").indexOf("诊断文档")>=0); if(e) e.click(); return !!e; })()');
  await sleep(700);
  console.log('editor len=' + await ev('(document.getElementById("editor")||{textContent:""}).textContent.length'));
  await ev('(function(){const b=document.getElementById("ai-cfg"); if(b) b.click(); return !!b;})()');
  await sleep(500);
  await ev('(function(){ const t=[].slice.call(document.querySelectorAll(".settings-nav-item")); const e=t.find(x=>(x.textContent||"").indexOf("场景与模板")>=0); if(e) e.click(); return !!e; })()');
  await sleep(400);
  console.log('panel has tpl-save-sec: ' + await ev('!!document.querySelector(".tpl-save-sec")'));
  logs.length = 0;
  console.log('click 存为模板 → ' + await ev('(function(){ const b=document.querySelector(".tpl-save-current"); if(!b) return "MISS"; b.click(); return "OK"; })()'));
  await sleep(1200);
  console.log('hint → ' + await ev('(document.querySelector(".tpl-save-hint")||{}).textContent||""'));
  console.log('editor.value.len → ' + await ev('(function(){const e=document.getElementById("editor"); return e ? String(e.value||"").length : "no-editor";})()'));
  console.log('toast → ' + await ev('JSON.stringify([].slice.call(document.querySelectorAll("#toast .toast-item")).map(x=>x.textContent))'));
  console.log('btn text → ' + await ev('(document.querySelector(".tpl-save-current")||{}).textContent||""'));
  console.log('list user 现在 → ' + await ev('(async () => { const l = await window.api.listTemplates(); return JSON.stringify((l||[]).filter(t => t.source === "user").map(t=>t.id)); })()'));
  console.log('--- 5. 页面日志/异常 ---');
  console.log(logs.length ? logs.join('\n') : '（无）');
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('PROBE ERROR: ' + (e && e.stack || e)); process.exit(2); });
