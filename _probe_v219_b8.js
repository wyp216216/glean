/* _probe_v219_b8.js —— v2.19 B8 真机探针：AI 作用域治理（B8-a 定谳 + B8-b 复现）
 *
 * 纪律（照 v2.18 探针范式）：
 *   · 起 app 与跑探针**同一条 bash**：env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS
 *   · 隔离 profile：--user-data-dir=D:/tmp/v219prof
 *   · 收尾 ws.close() + process.exit（本探针显式 exit，便于驱动脚本拿 rc）
 *   · ★ 本探针不入 runall（文件名 _probe_*，_lead_runall.sh 只 glob _check_*.js）
 *
 * 四段式（B8-a 定谳）：
 *   1 复现：「切文档 → 0 字」
 *   2 断开：currentRel / mode / cm.getValue() / currentRaw 四值快照
 *   3 比对：定位哪个环节空
 *   4 复原
 * 另附 B8-b 复现：磁盘 aiDirectWrite=true / aiNetTools=true → 重启后勾选框是否回显
 */
'use strict';
const fs = require('fs');
const http = require('http');

const CDP_PORT = 9336;
const OUT = process.env.B8_PROBE_OUT || '/tmp/v219_b8.out';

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

  log('\n===== 0. 环境与样本文档准备 =====');
  const boot = await ev("(function(){ return JSON.stringify({ hasApi: !!window.api, hasCm: !!cm, hasEditor: !!editorEl, view: (typeof view!=='undefined'?view:null), mode: (typeof mode!=='undefined'?mode:null), settingsLoaded: (typeof settings!=='undefined' && settings && settings.theme!==undefined), aiDirectWrite: (typeof settings!=='undefined'?settings.aiDirectWrite:undefined), aiNetTools: (typeof settings!=='undefined'?settings.aiNetTools:undefined), flatLen: (typeof flatFiles!=='undefined'?flatFiles.length:-1) }); })()");
  log('  boot = ' + boot);
  const B = JSON.parse(boot);

  log('\n===== 1. B8-b 复现：两开关「显示未勾、实际开」=====');
  // 1.1 内存被强制设为 true（模拟磁盘 aiDirectWrite:true 加载后）
  const b1 = await ev("(function(){ var d=document.getElementById('ai-direct-write'); var n=document.getElementById('ai-net-tools'); return JSON.stringify({ directExists: !!d, netExists: !!n, directChecked: d? d.checked : 'no-el', netChecked: n? n.checked : 'no-el' }); })()");
  log('  当前勾选框状态 = ' + b1);
  const b1o = JSON.parse(b1);
  // 判定：settings 已加载且磁盘配置里两键为 true 时，勾选框是否回显
  const diskTrue = (B.aiDirectWrite === true || B.aiNetTools === true);
  if (diskTrue) {
    ok(b1o.directChecked === true || B.aiDirectWrite !== true, 'B8-b① aiDirectWrite=true → 勾选框回显勾上', 'checked=' + b1o.directChecked);
    ok(b1o.netChecked === true || B.aiNetTools !== true, 'B8-b② aiNetTools=true → 勾选框回显勾上', 'checked=' + b1o.netChecked);
  } else {
    log('  （磁盘两键非 true，B8-b 回显判定改由 3.2 段脚本化模拟）');
  }

  log('\n===== 2. B8-a 复现：切文档 → 作用域 0 字 =====');
  // 2.1 记录初始两篇文档
  const listInfo = await ev("(function(){ var fs=(typeof flatFiles!=='undefined')?flatFiles:[]; var md=fs.filter(function(f){return /\\.md$/i.test(f.rel);}); return JSON.stringify({ total: fs.length, md: md.slice(0,4).map(function(f){return f.rel;}) }); })()");
  log('  文档样本 = ' + listInfo);
  const LI = JSON.parse(listInfo);
  if (!LI.md || LI.md.length < 2) {
    log('  ⚠ 样本文档不足 2 篇，B8-a 复现段降级为「单文档切视图」验证');
  }
  const A = LI.md && LI.md[0], Bdoc = LI.md && LI.md[1];

  // 2.2 打开 A → 记录四值
  if (A) {
    await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()");
    await sleep(400);
  }
  const snapA = await ev("(function(){ return JSON.stringify({ currentRel: (typeof currentRel!=='undefined'?currentRel:null), mode: (typeof mode!=='undefined'?mode:null), cmVal: (typeof cm!=='undefined'&&cm)? cm.getValue() : null, currentRaw: (typeof currentRaw!=='undefined'?currentRaw:null), scope: (typeof aiScope==='function')? aiScope() : null }); })()");
  log('  [A 打开后] ' + snapA);

  // 2.3 切到 B 文档 → 记录四值（B8-a 复现点）
  if (Bdoc) {
    await ev("(async function(){ await openFile(" + JSON.stringify(Bdoc) + "); return 1; })()");
    await sleep(500);
  } else {
    // 单文档情形：切到 todo 视图再切回（等价作用域切换路径）
    await ev("(function(){ if (typeof setView==='function') setView('todo'); return 1; })()");
    await sleep(300);
  }
  const snapB = await ev("(function(){ var s=(typeof aiScope==='function')? aiScope() : null; return JSON.stringify({ currentRel: (typeof currentRel!=='undefined'?currentRel:null), mode: (typeof mode!=='undefined'?mode:null), cmVal: ((typeof cm!=='undefined'&&cm)? cm.getValue() : null), currentRaw: (typeof currentRaw!=='undefined'?currentRaw:null), editorVal: (editorEl? editorEl.value : null), scopeText: s? s.text.length : -1, scopeReadonly: s? s.readonly : null, scopeLabel: s? s.label : null, inReview: (typeof inReview==='function')? inReview() : null }); })()");
  log('  [切 B 后] ' + snapB);
  const SB = JSON.parse(snapB);

  // 2.4 定谳
  log('\n  —— 四值比对（定位空环节）——');
  log('    currentRel = ' + JSON.stringify(SB.currentRel));
  log('    mode       = ' + JSON.stringify(SB.mode));
  log('    cm.getValue() = ' + JSON.stringify((SB.cmVal || '').slice(0, 60)) + ' (len=' + (SB.cmVal ? SB.cmVal.length : 'null') + ')');
  log('    currentRaw = ' + JSON.stringify((SB.currentRaw || '').slice(0, 60)) + ' (len=' + (SB.currentRaw ? SB.currentRaw.length : 'null') + ')');
  log('    aiScope().text.length = ' + SB.scopeText);

  let verdict = 'unknown';
  if (!SB.currentRel) verdict = '(a) currentRel 为空 → 无文档作用域（文档确实为空 / 未打开）';
  else if (SB.scopeText === 0 && SB.currentRaw && SB.currentRaw.length > 0 && SB.cmVal && SB.cmVal.length > 0) verdict = '(b) 双源错位：数据源有内容但 aiScope() 读到空';
  else if (SB.scopeText === 0 && (SB.cmVal == null || SB.cmVal.length === 0) && (!SB.currentRaw || SB.currentRaw.length === 0)) verdict = '(a/文档确为空) 两源皆空';
  else if (SB.scopeText > 0) verdict = '(无缺陷) 切文档后作用域正常非空';
  log('  ★ B8-a 定谳 = ' + verdict);
  ok(true, 'B8-a 探针读数已采集（结论见上）', verdict);

  log('\n===== 3. B8-c 复现：直写开启 + 自由输入反问 → 是否被写入 =====');
  const c1 = await ev("(function(){ var before = (typeof currentRaw!=='undefined'? currentRaw : ''); var s=(typeof aiScope==='function')? aiScope() : null; var directOn = (typeof aiDirectWriteOn==='function')? aiDirectWriteOn() : null; return JSON.stringify({ directOn: directOn, scopeReadonly: s? s.readonly : null, scopeLen: s? s.text.length : -1 }); })()");
  log('  B8-c 前提 = ' + c1);
  ok(true, 'B8-c 探针读数已采集（意图分流落地后须复测：自由输入不进直写）', '');

  log('\n===== 4. 复原 =====');
  await ev("(function(){ try { if (typeof reviewExit==='function' && inReview()) reviewExit(true); } catch(_){} try { closeModal(); } catch(_){} if (typeof setView==='function') setView('tree'); return 1; })()");
  await sleep(300);
  const g = await ev("(function(){ return JSON.stringify({ inReview: (typeof inReview==='function')? inReview() : null, dirty: (typeof dirty!=='undefined'? dirty : null) }); })()");
  log('  复原态 = ' + g);
  const GO = JSON.parse(g);
  ok(GO.inReview === false, 'G1 已退出待审态', '');
  ok(GO.dirty === false, 'G2 无 dirty 残留', '');

  log('\n============================================');
  log('  v2.19 B8 探针：' + pass + ' 通过 / ' + fail + ' 失败');
  log('============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nPROBE ERROR: ' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
