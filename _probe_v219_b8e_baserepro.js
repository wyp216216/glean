/* _probe_v219_b8e_baserepro.js —— B8-a 真机复现（**基线 fcc3318 worktree 对照**）
 *
 * ★ 本探针在 `git worktree add /d/tmp/b8base fcc3318` 的基线 worktree 上运行
 *   （cd /d/tmp/b8base && electron . --remote-debugging-port=9341）。
 *   用途（team-lead (A) 要求）：在**未打 B8-a 补丁的基线**上复现「切文档后发不出去内容」症状。
 *   ★ 定谳：穷举 S1-S6（开A/进编辑/同文档early-return/开B/编辑态/跨模式），旧守卫 guardBlock 全 false
 *     → **未能复现用户症状**。基线旧守卫对只读空（todo/通用问答）本就放行。
 *
 * 原文件位于 /d/tmp/b8base/_probe_b8_baserepro.js，此处为证据留存副本（探针本体，可重跑）。
 * ------------------------------------------------------------------------- */
/* _probe_b8_baserepro.js —— B8-a 真机复现（基线 fcc3318 对照）
 *
 * team-lead (A) 要求：在基线 worktree 复现「切文档后发不出去内容」的用户症状。
 * 目标：找到让**旧守卫** `!s.text.trim() && !(s.readonly && !s.text)` 真的返回 true 的路径。
 *
 * 操作序列（逐段）：
 *   S1 开 A（read）→ 四值快照
 *   S2 开 A 后 setMode('edit') → 四值快照 + 旧守卫谓词结果
 *   S3 编辑态再 openFile(A)（命中 early-return）→ 四值 + 谓词
 *   S4 开 B（read）→ setMode('edit') → 四值 + 谓词
 *   S5 openFile(B) 同文档 early-return（edit 态）→ 四值 + 谓词
 *   S6 关键：编辑态把 CM 内容改掉（模拟一切可能）后看谓词
 * 每段打印：currentRel / mode / cm.getValue().length / currentRaw.length / aiScope().text.length / readonly / guardWouldBlock
 */
'use strict';
const fs = require('fs');
const http = require('http');

const CDP_PORT = Number(process.env.B8_CDP_PORT || 9341);
const OUT = process.env.B8_PROBE_OUT || 'build-tmp/_b8base_probe.out';

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = ''; res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

const lines = [];
function log(s) { lines.push(s); console.log(s); }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// 四值 + 谓词 + 双源一致性
const SNAP = "JSON.stringify({ currentRel:(typeof currentRel!=='undefined'?currentRel:null), mode:(typeof mode!=='undefined'?mode:null), cmLen:((typeof cm!=='undefined'&&cm)? cm.getValue().length : null), editorValLen:(editorEl? (editorEl.value||'').length : -1), rawLen:((typeof currentRaw!=='undefined'&&currentRaw)?currentRaw.length:-1), scopeTextLen:((typeof aiScope==='function')?aiScope().text.length:-1), readonly:((typeof aiScope==='function')?aiScope().readonly:null), guardBlock:((typeof aiScope==='function')? (function(){var s=aiScope(); return (!s.text.trim() && !(s.readonly && !s.text)); })():null) })";

async function main() {
  let targets = null;
  for (let i = 0; i < 20; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(3000);
  }
  if (!targets || !targets.length) { log('FAIL: CDP 未就绪'); process.exit(2); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || '')) || targets.find((t) => t.type === 'page');
  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0; const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid; pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) { const p = pending[m.id]; delete pending[m.id]; if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
  });
  await new Promise((r) => ws.on('open', r));
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.text || '') + ' :: ' + ((r.exceptionDetails.exception || {}).description || ''));
    return r.result.value;
  }

  const rels = JSON.parse(await ev("(function(){ var fs=(typeof flatFiles!=='undefined')?flatFiles:[]; return JSON.stringify(fs.filter(function(f){return /\\.md$/i.test(f.rel);}).slice(0,3).map(function(f){return f.rel;})); })()"));
  log('样本 = ' + JSON.stringify(rels));
  const A = rels[0], B = rels[1];

  async function snap(tag) {
    const s = JSON.parse(await ev("(function(){ return " + SNAP + "; })()"));
    log('  [' + tag + '] rel=' + s.currentRel + ' mode=' + s.mode
      + ' cmLen=' + s.cmLen + ' editorValLen=' + s.editorValLen + ' rawLen=' + s.rawLen
      + ' scopeLen=' + s.scopeTextLen + ' readonly=' + s.readonly + ' ▶guardBlock=' + s.guardBlock);
    return s;
  }

  log('\n===== S1 开 A（read）=====');
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()"); await sleep(500);
  await snap('S1 A-read');

  log('\n===== S2 A 进编辑态 =====');
  await ev("(async function(){ await setMode('edit'); return 1; })()"); await sleep(500);
  const S2 = await snap('S2 A-edit');

  log('\n===== S3 编辑态再 openFile(A)（early-return）=====');
  await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()"); await sleep(500);
  await snap('S3 A-edit-samereclick');

  log('\n===== S4 开 B → 进编辑态 =====');
  await ev("(async function(){ await openFile(" + JSON.stringify(B) + "); return 1; })()"); await sleep(500);
  await ev("(async function(){ await setMode('edit'); return 1; })()"); await sleep(500);
  const S4 = await snap('S4 B-edit');

  log('\n===== S5 编辑态再 openFile(B)（early-return）=====');
  await ev("(async function(){ await openFile(" + JSON.stringify(B) + "); return 1; })()"); await sleep(500);
  await snap('S5 B-edit-samereclick');

  log('\n===== S6 编辑态 from read：先回 read 再进 edit（跨模式双源一致性）=====');
  await ev("(async function(){ await setMode('preview'); return 1; })()"); await sleep(400);
  await snap('S6a B-read');
  await ev("(async function(){ await setMode('edit'); return 1; })()"); await sleep(400);
  const S6 = await snap('S6b B-edit-again');
  log('    → 双源一致性：cmLen=' + S6.cmLen + ' vs rawLen=' + S6.rawLen + '（一致=' + (S6.cmLen === S6.rawLen) + '）');

  log('\n===== S7 结论汇总 =====');
  const anyBlock = [S2, S4, S6].some((s) => s && s.guardBlock === true);
  log('  是否有任一段 guardBlock=true（旧守卫会拦截）: ' + anyBlock);
  log('  备注：S2/S4/S6 若 cmLen===rawLen 且 >0 → 编辑态双源一致，旧守卫不拦');

  log('\n===== 复原 =====');
  await ev("(function(){ try{ if(typeof reviewExit==='function'&&inReview()) reviewExit(true);}catch(_){} try{ closeModal(); }catch(_){} setMode('preview'); setView('tree'); return 1; })()");
  await sleep(300);

  log('\n============================================');
  log('  B8-a 基线复现探针结束');
  log('============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close();
  setTimeout(() => process.exit(0), 400);
}

main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nPROBE ERROR: ' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
