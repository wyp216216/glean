/* ============================================================================
 * _probe_v354.js —— v3.5.4「WYSIWYG 假 dirty」真机探针
 *
 * 症状：没编辑过的文档进「编辑」档再切走 → dirty 被误标 → 切文档弹「文档已修改」。
 * 根因：进档渲染 DOM → 出档 flushWys 反序列化，turndown 风格归一 ≠ 原文 → 派发 input。
 * 修法：wysUserEdited（isTrusted input 才置位）；归一化静默回写 currentRaw 但不标脏。
 *
 * ── 运行 ───────────────────────────────────────────────────────────────────
 *   bash _run_probe.sh _probe_v354.js 9342
 * ── 口径纪律 ───────────────────────────────────────────────────────────────
 *   ① 前置硬断言「活动库数为 0」：本探针会 addLibrary，profile 没隔离就红，不许污染。
 *   ② 甲文档刻意用「* 星号列表」——turndown bulletListMarker='-' 会把它归一成 '- '，
 *      即出档 flush 必然产生 currentRaw ≠ 原文：这正是旧代码误标 dirty 的触发面，
 *      也是「本探针能咬死旧 bug」的自证（diag 打印）。
 *   ③ dirty/wysUserEdited/mode/currentRel 是顶层脚本绑定，CDP Runtime.evaluate 可直读。
 *   ④ 真编辑对照段用 CDP Input.insertText（trusted 输入，等价真人打字）。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const AV = process.argv.slice(2);
function argOf(name, dflt) {
  const i = AV.indexOf(name);
  return i >= 0 && AV[i + 1] ? AV[i + 1] : dflt;
}
const PORT = Number(argOf('--port', process.env.PROBE_CDP_PORT || 9342));

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);

const OUT_ROOT = 'D:/tmp/v354probe-out';
const MD_A = OUT_ROOT + '/甲文档.md';
const MD_B = OUT_ROOT + '/乙文档.md';

function rmQuiet(p) {
  try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }); return true; }
  catch (_) { return false; }
}
function httpGetJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:\/\//.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target：' + JSON.stringify((list || []).map((t) => t.url)));
  console.log('page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (evm) => {
    let m; try { m = JSON.parse(evm.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（25s）：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + String(expr).slice(0, 180));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300));
    return r.result.result ? r.result.result.value : undefined;
  }
  async function until(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v) return v;
      await sleep(150);
    }
    return null;
  }
  await send('Runtime.enable', {});

  // ========================================================================
  console.log('\n--- P. 前置 ---');
  const href0 = String(await ev('location.href'));
  ok(/^file:\/\//.test(href0), 'P1 location.href 以 file:// 开头', href0);
  const ready = await until("typeof el === 'function' && !!window.api && typeof openFile === 'function' && typeof dirty !== 'undefined' && typeof wysUserEdited !== 'undefined'", 30000);
  if (!ready) throw new Error('页面未就绪：api/openFile/dirty/wysUserEdited 不可达');
  const libs0 = await ev('window.api.listLibraries()');
  ok(libs0 && libs0.libraries && libs0.libraries.length === 0, 'P2 ★ 活动库数为 0（profile 已隔离，不污染真实配置）',
    'n=' + (libs0 && libs0.libraries ? libs0.libraries.length : '?'));

  fs.rmSync(OUT_ROOT, { recursive: true, force: true });
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  // ★ 甲文档用星号列表：turndown bulletListMarker='-' → 出档归一成 '- '，必然产生往返差异
  fs.writeFileSync(MD_A, '# 甲文档\n\n* 第一项\n* 第二项\n\n正文一句话。\n', 'utf8');
  fs.writeFileSync(MD_B, '# 乙文档\n\nbeta body\n', 'utf8');
  ok(fs.existsSync(MD_A) && fs.existsSync(MD_B), 'P3 宿主已造样本（甲：星号列表=归一化触发面 / 乙：对照）', OUT_ROOT);

  console.log('\n--- L. 建库与打开 ---');
  const addRes = await ev('(async () => { const r = await window.api.addLibrary({ path: ' + J(OUT_ROOT) + ' }); if (!r || !r.ok) return r; activeLibId = r.activeId; await loadLibraries(); currentRel = null; expanded.clear(); await refresh(); autoExpandRootDirs(); renderTree(); return r; })()');
  ok(addRes && addRes.ok, 'L1 探针库已登记', J(addRes && addRes.ok));
  await ev('(async () => { await openFile(' + J('甲文档.md') + '); return 1; })()');
  await sleep(400);
  const s0 = JSON.parse(await ev('JSON.stringify({ rel: currentRel, mode: mode, dirty: dirty, raw: currentRaw })'));
  ok(s0.rel === '甲文档.md', 'L2 甲文档已打开', J(s0.rel));
  ok(s0.dirty === false, 'L3 打开后 dirty = false', 'dirty=' + s0.dirty);

  console.log('\n--- D. 假 dirty 主判：编辑↔预览↔MD 往返（零编辑）---');
  await ev("(async () => { await requestMode('edit'); return 1; })()");
  await until("mode === 'edit' && document.getElementById('content') && document.getElementById('content').getAttribute('contenteditable') === 'true'", 8000);
  await sleep(400); // 等渲染与 enhance 完成
  const s1 = JSON.parse(await ev('JSON.stringify({ mode: mode, dirty: dirty, wysEd: wysUserEdited, wysRel: wysDomRel })'));
  ok(s1.dirty === false && s1.wysEd === false, 'D1 进编辑档不标脏（渲染不算编辑）', J(s1));
  ok(s1.wysRel === '甲文档.md', 'D2 wysDomRel 指向当前篇', J(s1.wysRel));

  await ev("(async () => { await requestMode('preview'); return 1; })()");
  await until("mode === 'preview'", 8000);
  await sleep(400); // setMode 末尾 await renderCurrent 完成
  const s2 = JSON.parse(await ev('JSON.stringify({ mode: mode, dirty: dirty, raw: currentRaw, wysRel: wysDomRel, wysEd: wysUserEdited })'));
  ok(s2.dirty === false, 'D3 ★ 出编辑档（flushWys 后）dirty 仍 = false（修复主断言；旧代码这里 = true）', 'dirty=' + s2.dirty);
  ok(s2.wysRel === null && s2.wysEd === false, 'D4 出档后 wysDomRel / wysUserEdited 已作废', J({ wysRel: s2.wysRel, wysEd: s2.wysEd }));
  const normDiff = s2.raw !== fs.readFileSync(MD_A, 'utf8');
  console.log('  [diag] 往返归一化发生了吗：' + (normDiff ? '是（currentRaw 已被 turndown 归一）— 证明本探针能咬死旧 bug' : '否（星号列表未被归一？触发面失效，判据降级）'));

  await ev("(async () => { await requestMode('markdown'); return 1; })()");
  await until("mode === 'markdown'", 8000);
  await sleep(300);
  const s3 = JSON.parse(await ev('JSON.stringify({ mode: mode, dirty: dirty })'));
  ok(s3.dirty === false, 'D5 切 Markdown 档 dirty 仍 = false', 'dirty=' + s3.dirty);
  await ev("(async () => { await requestMode('preview'); return 1; })()");
  await until("mode === 'preview'", 8000);
  await sleep(300);

  console.log('\n--- S. 切文档不再被「已修改」拦 ---');
  await ev('(async () => { await openFile(' + J('乙文档.md') + '); return 1; })()');
  await sleep(400);
  const s4 = JSON.parse(await ev('JSON.stringify({ rel: currentRel, dirty: dirty, modalOpen: (function(){var m=document.getElementById("modal-mask");return !!m && !m.classList.contains("hidden");})() })'));
  ok(s4.rel === '乙文档.md', 'S1 ★ 零编辑往返后切文档：直接切走（无保存拦截）', J(s4));
  ok(s4.modalOpen === false, 'S2 「文档已修改」弹窗没有出现', 'modalOpen=' + s4.modalOpen);

  console.log('\n--- T. 真编辑对照：CDP trusted 输入必须仍标脏 ---');
  await ev('(async () => { await openFile(' + J('甲文档.md') + '); return 1; })()');
  await sleep(300);
  await ev("(async () => { await requestMode('edit'); return 1; })()");
  await until("mode === 'edit' && document.getElementById('content') && document.getElementById('content').getAttribute('contenteditable') === 'true'", 8000);
  await sleep(300);
  await ev('contentEl.focus(); 1');
  await send('Input.insertText', { text: 'X' });
  await sleep(450); // 跨过 300ms 防抖
  const t1 = JSON.parse(await ev('JSON.stringify({ dirty: dirty, wysEd: wysUserEdited })'));
  ok(t1.wysEd === true, 'T1 trusted 输入置位 wysUserEdited', J(t1));
  ok(t1.dirty === true, 'T2 ★ 真编辑后 dirty = true（保存链不因修复而失效）', 'dirty=' + t1.dirty);
  // 切档本身不拦；拦截在切文档（openFile → guardDirty）。★ fire-and-forget：
  // guardDirty 会等用户点按钮，await 会把探针挂到 25s 超时。
  await ev("(function(){ openFile(" + J('乙文档.md') + "); return 1; })()", false);
  const t2 = await until("(function(){var m=document.getElementById('modal-mask');return !!m && !m.classList.contains('hidden');})()", 6000);
  const t3 = JSON.parse(await ev('JSON.stringify({ rel: currentRel, modalText: (document.getElementById("modal-message")||{}).textContent || "" })'));
  ok(t2 === true, 'T3 ★ 真有编辑时切文档才弹「未保存」拦截（与 S2 形成对照）', (t3.modalText || '').slice(0, 40));
  ok(t3.rel === '甲文档.md', 'T4 弹窗期间仍停在原文档（未丢现场）', J(t3.rel));
  // 取消 → 留在原档、dirty 保持
  await ev('(function(){ var b = document.getElementById("modal-cancel"); if (b) b.click(); return 1; })()');
  await sleep(300);
  const t4 = JSON.parse(await ev('JSON.stringify({ rel: currentRel, dirty: dirty })'));
  ok(t4.rel === '甲文档.md' && t4.dirty === true, 'T5 取消后留在原档、dirty 保持（不静默丢改动）', J(t4));
  await ev('(function(){ dirty = false; return 1; })()'); // 复原，便于清理

  console.log('\n--- F. 清理与复原 ---');
  const libNow = await ev('window.api.listLibraries()');
  const libId = String((libNow && (libNow.activeId || ((libNow.libraries || [])[0] || {}).id)) || '');
  if (libId) await ev('window.api.removeLibrary(' + J(libId) + ')');
  const libEnd = await ev('window.api.listLibraries()');
  ok(libEnd && libEnd.libraries && libEnd.libraries.length === 0, 'F1 探针库已移除', 'n=' + (libEnd && libEnd.libraries ? libEnd.libraries.length : '?'));
  await ev('currentRel = null; currentRaw = ""; dirty = false; wysUserEdited = false; wysDomRel = null; 1');
  const rmOk = rmQuiet(OUT_ROOT);
  ok(rmOk || !fs.existsSync(OUT_ROOT), 'F2 宿主临时目录已删', OUT_ROOT);

  console.log('\n============================================');
  console.log('  v3.5.4 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  if (e && e.stack) console.log(String(e.stack).split('\n').slice(1, 4).join('\n'));
  process.exit(1);
});
