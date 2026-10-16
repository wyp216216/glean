/* _probe_v219_b8b.js —— v2.19 B8 探针·第二发：专打候选 (c) 类型视图 + 编辑态 + CM 未装载
 *
 * 承 _probe_v219_b8.js 结论（普通切文档：currentRel/cm/currentRaw 三源一致，作用域 312 字正常）。
 * 本发专钉：view=类型视图（note/meeting/todo/diary）+ mode='edit' 时，
 *   aiScope() 第 4 态（`mode==='edit' ? editorEl.value : currentRaw`）读到什么，
 *   CM 是否装载、#editor 是否可见 —— 即候选 (c)。
 */
'use strict';
const fs = require('fs');
const http = require('http');

const CDP_PORT = 9337;
const OUT = process.env.B8_PROBE_OUT || '/tmp/v219_b8b.out';

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

let pass = 0, fail = 0;
const lines = [];
function log(s) { lines.push(s); console.log(s); }
function ok(c, l, e) { if (c) { pass++; log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  let targets = null;
  for (let i = 0; i < 20; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(3000);
  }
  if (!targets || !targets.length) { log('FAIL: CDP 未就绪'); process.exit(2); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || '')) || targets.find((t) => t.type === 'page');
  if (!page) { log('FAIL: 无 page target'); process.exit(2); }

  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0;
  const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid;
      pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) {
      const p = pending[m.id]; delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    }
  });
  await new Promise((r) => ws.on('open', r));
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.text || '') + ' :: ' + ((r.exceptionDetails.exception || {}).description || ''));
    return r.result.value;
  }

  const PROBE = "JSON.stringify({ view:(typeof view!=='undefined'?view:null), mode:(typeof mode!=='undefined'?mode:null), currentRel:(typeof currentRel!=='undefined'?currentRel:null), cmLoaded:(typeof cm!=='undefined'&&!!cm), editorHidden: editorEl? editorEl.classList.contains('hidden') : null, editorValLen:(editorEl? (editorEl.value||'').length : -1), currentRawLen:((typeof currentRaw!=='undefined'&&currentRaw)?currentRaw.length:-1), scopeLen:((typeof aiScope==='function')?aiScope().text.length:-1), scopeReadonly:((typeof aiScope==='function')?aiScope().readonly:null), ovVisible:((typeof ovVisible==='function')?ovVisible():null) })";

  log('\n===== 候选 (c)：类型视图 × 编辑态 =====');
  // 先打开一篇文档 + 切编辑态
  await ev("(async function(){ var fs=(typeof flatFiles!=='undefined')?flatFiles:[]; var md=fs.filter(function(f){return /\\.md$/i.test(f.rel);}); if(md[0]) await openFile(md[0].rel); return 1; })()");
  await sleep(400);
  await ev("(function(){ if (typeof setMode==='function') setMode('edit'); return 1; })()");
  await sleep(400);
  log('  [基线 编辑态 tree] ' + await ev("(function(){ return " + PROBE + "; })()"));

  for (const v of ['note', 'meeting', 'todo', 'diary']) {
    await ev("(function(){ if (typeof setView==='function') setView(" + JSON.stringify(v) + "); return 1; })()");
    await sleep(350);
    const s = await ev("(function(){ return " + PROBE + "; })()");
    log('  [view=' + v + ' · mode=edit] ' + s);
    const o = JSON.parse(s);
    // 候选 (c) 判定：类型视图 + 编辑态下 aiScope 是否读到 0
    ok(o.scopeLen !== 0 || o.currentRawLen === 0, '(' + v + ') 类型视图+编辑态：作用域非空（或原文确空）', 'scopeLen=' + o.scopeLen + ' rawLen=' + o.currentRawLen + ' cmLoaded=' + o.cmLoaded + ' editorHidden=' + o.editorHidden);
  }

  log('\n===== 附：openFile 同文档 early-return 陈旧源核查 =====');
  // rel === currentRel 时 openFile 早退，不重读 currentRaw —— 人为污染 editorEl.value 看是否影响作用域
  const c1 = await ev("(function(){ setView('tree'); setMode('read'); return 1; })()");
  await sleep(300);
  const c2 = await ev("(function(){ var rel=currentRel; if(!rel) return JSON.stringify({skip:true}); editorEl.value='POLLUTED'; var s=aiScope(); var r={ editorPolluted:true, mode:mode, scopeLen:s.text.length, currentRawLen:currentRaw.length, same:(s.text===currentRaw) }; editorEl.value=currentRaw; return JSON.stringify(r); })()");
  log('  [编辑态污染 editorEl] ' + c2);

  log('\n===== 复原 =====');
  await ev("(function(){ try{ if(typeof reviewExit==='function'&&inReview()) reviewExit(true);}catch(_){} setView('tree'); setMode('read'); return 1; })()");
  await sleep(300);

  log('\n============================================');
  log('  v2.19 B8 探针·第二发：' + pass + ' 通过 / ' + fail + ' 失败');
  log('============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nPROBE ERROR: ' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
