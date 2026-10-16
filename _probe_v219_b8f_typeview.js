/* _probe_b8_typeview.js —— 专项：类型视图 × 编辑态 × openFile 组合，找编辑态 CM 空的真实路径 */
'use strict';
const fs = require('fs');
const http = require('http');
const CDP_PORT = Number(process.env.B8_CDP_PORT || 9343);
const OUT = process.env.B8_PROBE_OUT || 'build-tmp/_b8tv.out';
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
const SNAP = "JSON.stringify({ view:(typeof view!=='undefined'?view:null), mode:(typeof mode!=='undefined'?mode:null), currentRel:(typeof currentRel!=='undefined'?currentRel:null), cmLen:((typeof cm!=='undefined'&&cm)?cm.getValue().length:null), rawLen:((typeof currentRaw!=='undefined'&&currentRaw)?currentRaw.length:-1), scopeLen:((typeof aiScope==='function')?aiScope().text.length:-1), readonly:((typeof aiScope==='function')?aiScope().readonly:null), guardBlock:((typeof aiScope==='function')?(function(){var s=aiScope();return(!s.text.trim()&&!(s.readonly&&!s.text));})():null) })";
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
  const rels = JSON.parse(await ev("(function(){var fs=(typeof flatFiles!=='undefined')?flatFiles:[];return JSON.stringify(fs.filter(function(f){return /\\.md$/i.test(f.rel);}).slice(0,2).map(function(f){return f.rel;}));})()"));
  const A = rels[0], B = rels[1];
  log('样本 = ' + JSON.stringify(rels));

  async function snap(tag) {
    const s = JSON.parse(await ev("(function(){return " + SNAP + ";})()"));
    log('  [' + tag + '] view=' + s.view + ' mode=' + s.mode + ' rel=' + s.currentRel + ' cmLen=' + s.cmLen + ' rawLen=' + s.rawLen + ' scopeLen=' + s.scopeLen + ' readonly=' + s.readonly + ' ▶guardBlock=' + s.guardBlock);
    return s;
  }

  log('\n===== T1 进 note 类型视图（read）→ 开 A =====');
  await ev("(function(){ if(typeof setView==='function') setView('note'); return 1; })()"); await sleep(400);
  await snap('T1a note-read');
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()"); await sleep(500);
  await snap('T1b openA');
  log('\n===== T2 类型视图里进编辑态 =====');
  await ev("(async function(){ await setMode('edit'); return 1; })()"); await sleep(500);
  const T2 = await snap('T2 note-edit');

  log('\n===== T3 编辑态切类型视图 note→meeting =====');
  await ev("(function(){ if(typeof setView==='function') setView('meeting'); return 1; })()"); await sleep(500);
  await snap('T3 meeting-edit');

  log('\n===== T4 编辑态经 todo 再回 =====');
  await ev("(function(){ if(typeof setView==='function') setView('todo'); return 1; })()"); await sleep(400);
  await snap('T4a todo-edit');
  await ev("(function(){ if(typeof setView==='function') setView('tree'); return 1; })()"); await sleep(400);
  await snap('T4b tree-edit');

  log('\n===== T5 编辑态下 openFile(B) 后 openFile(A) =====');
  await ev("(async function(){ await openFile(" + JSON.stringify(B) + "); return 1; })()"); await sleep(500);
  await snap('T5a openB-edit');
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()"); await sleep(500);
  const T5 = await snap('T5b openA-edit');

  log('\n===== 汇总 =====');
  const blocks = [T2, T5].filter((s) => s && s.guardBlock === true);
  log('  编辑态下 guardBlock=true 的段数: ' + blocks.length);
  log('  （若 0 → 类型视图/切文档都不产生用户症状）');

  log('\n===== 复原 =====');
  await ev("(function(){try{setView('tree');setMode('preview');}catch(_){}return 1;})()"); await sleep(300);
  log('\n============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close(); setTimeout(() => process.exit(0), 400);
}
main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nERR:' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
