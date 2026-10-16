/* _probe_b8_blockpath.js —— 专项：构造「编辑态 + CM 空 + 有文档」路径，验证旧守卫唯一拦截路 */
'use strict';
const fs = require('fs');
const http = require('http');
const CDP_PORT = Number(process.env.B8_CDP_PORT || 9342);
const OUT = process.env.B8_PROBE_OUT || 'build-tmp/_b8block.out';
function getJson(p) {
  return new Promise((res, rej) => {
    const r = http.get({ host: '127.0.0.1', port: CDP_PORT, path: p, timeout: 5000 }, (x) => {
      let d = ''; x.on('data', (c) => d += c);
      x.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    r.on('error', rej); r.on('timeout', () => { r.destroy(); rej(new Error('t')); });
  });
}
const lines = [];
function log(s) { lines.push(s); console.log(s); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }
const SNAP = "JSON.stringify({ currentRel:(typeof currentRel!=='undefined'?currentRel:null), mode:(typeof mode!=='undefined'?mode:null), cmLen:((typeof cm!=='undefined'&&cm)?cm.getValue().length:null), rawLen:((typeof currentRaw!=='undefined'&&currentRaw)?currentRaw.length:-1), scopeLen:((typeof aiScope==='function')?aiScope().text.length:-1), readonly:((typeof aiScope==='function')?aiScope().readonly:null), guardBlock:((typeof aiScope==='function')?(function(){var s=aiScope();return(!s.text.trim()&&!(s.readonly&&!s.text));})():null) })";
async function main() {
  let ts = null;
  for (let i = 0; i < 20; i++) { try { ts = await getJson('/json/list'); if (ts && ts.length) break; } catch (_) {} await sleep(3000); }
  if (!ts || !ts.length) { log('FAIL CDP'); process.exit(2); }
  const page = ts.find((t) => t.type === 'page' && /^file:/.test(t.url || '')) || ts.find((t) => t.type === 'page');
  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0; const pend = {};
  function send(m, p) { return new Promise((res, rej) => { const id = ++mid; pend[id] = { res, rej }; ws.send(JSON.stringify({ id, method: m, params: p || {} })); }); }
  ws.on('message', (raw) => { const m = JSON.parse(raw); if (m.id && pend[m.id]) { const p = pend[m.id]; delete pend[m.id]; if (m.error) p.rej(new Error(m.error.message)); else p.res(m.result); } });
  await new Promise((r) => ws.on('open', r));
  async function ev(e) { const r = await send('Runtime.evaluate', { expression: e, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error((r.exceptionDetails.exception || {}).description || r.exceptionDetails.text); return r.result.value; }
  const A = JSON.parse(await ev("(function(){var fs=(typeof flatFiles!=='undefined')?flatFiles:[];return JSON.stringify(fs.filter(function(f){return /\\.md$/i.test(f.rel);}).slice(0,1).map(function(f){return f.rel;}));})()"))[0];
  log('样本 A = ' + A);
  log('\n== P1 正常开 A → 编辑态（基线）==');
  await ev("(async function(){await openFile(" + JSON.stringify(A) + ");await setMode('edit');return 1;})()"); await sleep(600);
  log('  ' + await ev("(function(){return " + SNAP + ";})()"));
  log('\n== P2 人为把 currentRaw 置空（模拟「文档作用域空」），CM 不变 ==');
  await ev("(function(){ currentRaw=''; return 1; })()"); await sleep(300);
  log('  [raw置空后] ' + await ev("(function(){return " + SNAP + ";})()"));
  log('\n== P3 人为把 CM 也置空（模拟编辑态空文档）==');
  await ev("(function(){ if(cm) cm.setValue(''); return 1; })()"); await sleep(300);
  log('  [cm置空后] ' + await ev("(function(){return " + SNAP + ";})()"));
  log('\n== P4 复原 ==');
  await ev("(function(){try{setMode('preview');setView('tree');}catch(_){}return 1;})()"); await sleep(300);
  log('\n============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close(); setTimeout(() => process.exit(0), 400);
}
main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nERR:' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
