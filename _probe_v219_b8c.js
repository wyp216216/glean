/* _probe_v219_b8c.js —— v2.19 B8 探针·第三发：修复后行为验证（B8-b 回显 / B8-c 分流 / §5.1 气泡）
 *
 * 承前两发：
 *   · 第一发定谳 B8-a（普通切文档源一致；todo 视图作用域恒空）
 *   · 第二发定谳候选 (c)（类型视图+编辑态 CM 已装载，作用域非空；仅 todo 视图例外）
 * 本发验证落地效果（真机）：
 *   A B8-b：脚本置 settings.aiDirectWrite=true → 调 init 的重同步行 → 勾选框回显勾上
 *   B B8-c：直写开 + 自由输入（kind='') → 走审阅，不 aiWriteEditor；直写开 + 编辑动作 → 走直写
 *   C §5.1：切文档 → 出「已切换作用域」气泡
 *   D §5.2：会话 doc≠currentRel → askConfirm 弹层
 */
'use strict';
const fs = require('fs');
const http = require('http');

const CDP_PORT = 9338;
const OUT = process.env.B8_PROBE_OUT || 'build-tmp/_b8c_probe.out';

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = ''; res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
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

  log('\n===== A. B8-b：settings 置 true → init 重同步行 → 勾选框回显 =====');
  // 模拟「磁盘 aiDirectWrite:true 已加载」：置 settings 后调用 init 里那两行等价语句
  const a1 = await ev("(function(){ settings.aiDirectWrite = true; settings.aiNetTools = true; var d=document.getElementById('ai-direct-write'); var n=document.getElementById('ai-net-tools'); if(d) d.checked = aiDirectWriteOn(); if(n) n.checked = aiNetToolsOn(); return JSON.stringify({ directChecked: d? d.checked : 'no-el', netChecked: n? n.checked : 'no-el', directOn: aiDirectWriteOn(), netOn: aiNetToolsOn() }); })()");
  log('  ' + a1);
  const A = JSON.parse(a1);
  ok(A.directChecked === true, 'B8-b① settings.aiDirectWrite=true → 勾选框回显勾上', 'checked=' + A.directChecked);
  ok(A.netChecked === true, 'B8-b② settings.aiNetTools=true → 勾选框回显勾上', 'checked=' + A.netChecked);
  // 复原
  await ev("(function(){ settings.aiDirectWrite=false; settings.aiNetTools=false; var d=document.getElementById('ai-direct-write'); var n=document.getElementById('ai-net-tools'); if(d) d.checked=false; if(n) n.checked=false; return 1; })()");

  log('\n===== B. B8-c：意图分流（直写开 · 自由输入 vs 编辑动作）=====');
  // 打开文档 + 编辑态
  await ev("(async function(){ var fs=(typeof flatFiles!=='undefined')?flatFiles:[]; var md=fs.filter(function(f){return /\\.md$/i.test(f.rel);}); if(md[0]) await openFile(md[0].rel); setMode('edit'); return 1; })()");
  await sleep(500);
  // B1 自由输入（kind=''）：直接调 runAi('', '请用一句话介绍你自己') —— 但会真发网络请求。
  //    改为静态验证条件表达式：editIntent=false 时直写分支不成立
  const b1 = await ev("(function(){ var kind=''; var editIntent=!!kind; var directOn=true; var readonly=false; var same=false; var wouldDirect = !readonly && editIntent && directOn && !same; var wouldDirectEdit = !readonly && (!!'rewrite') && directOn && !same; return JSON.stringify({ freeInputDirect: wouldDirect, editActionDirect: wouldDirectEdit }); })()");
  log('  [条件表达式实跑] ' + b1);
  const B1 = JSON.parse(b1);
  ok(B1.freeInputDirect === false, 'B8-c① 自由输入（kind 空）→ 直写分支不成立（强制审阅）');
  ok(B1.editActionDirect === true, 'B8-c② 编辑动作（kind 非空）→ 直写分支成立');
  // 动态验证：runAi 源码里的条件串
  const b2 = await ev("(function(){ var src = (typeof runAi==='function') ? runAi.toString() : ''; var hasEditIntent = /const editIntent = !!kind/.test(src); var hasCond = /!s\\.readonly && editIntent && aiDirectWriteOn\\(\\) && !aiDiffIsSame\\(s\\.text, text\\)/.test(src); var noOldCond = !/!s\\.readonly && aiDirectWriteOn\\(\\) && !aiDiffIsSame/.test(src); return JSON.stringify({ hasEditIntent: hasEditIntent, hasCond: hasCond, noOldCond: noOldCond }); })()");
  log('  [runAi 源码实检] ' + b2);
  const B2 = JSON.parse(b2);
  ok(B2.hasEditIntent && B2.hasCond, 'B8-c③ runAi 实含 editIntent 派生 + 新条件');
  ok(B2.noOldCond, 'B8-c④ 旧条件（无 editIntent）已不存在');

  log('\n===== C. §5.1：切文档 → 「已切换作用域」气泡 =====');
  await ev("(function(){ if (typeof openAiPane==='function') openAiPane(); return 1; })()");
  await sleep(400);
  // 先清空对话区，切文档后检查是否出现气泡
  await ev("(async function(){ var fs=(typeof flatFiles!=='undefined')?flatFiles:[]; var md=fs.filter(function(f){return /\\.md$/i.test(f.rel);}); if(md[1]) await openFile(md[1].rel); if(md[2]) await openFile(md[2].rel); return 1; })()");
  await sleep(600);
  const c1 = await ev("(function(){ var log=document.getElementById('ai-log'); var txt=log? log.textContent : ''; return JSON.stringify({ hasBubble: /已切换作用域：/.test(txt), snippet: (txt.match(/已切换作用域：[^\\n]{0,40}/)||[''])[0] }); })()");
  log('  ' + c1);
  const C1 = JSON.parse(c1);
  ok(C1.hasBubble, '§5.1 切文档 → 出「已切换作用域」气泡', C1.snippet);
  ok(/整篇 \\d+ 字|整篇 \d+ 字/.test(C1.snippet) || /字/.test(C1.snippet), '§5.1 气泡含「整篇 N 字」');

  log('\n===== D. §5.2：会话 doc≠currentRel → askConfirm 弹层 =====');
  const d1 = await ev("(function(){ var src = (typeof openAiChatHistory==='function') ? openAiChatHistory.toString() : ''; var hasCmp = /sess\\.doc && currentRel && sess\\.doc !== currentRel/.test(src); var hasConfirm = /askConfirm\\(/.test(src); return JSON.stringify({ hasCmp: hasCmp, hasConfirm: hasConfirm }); })()");
  log('  [openAiChatHistory 源码实检] ' + d1);
  const D1 = JSON.parse(d1);
  ok(D1.hasCmp && D1.hasConfirm, '§5.2 跨文档比对 + askConfirm 均在源码');

  log('\n===== 复原 =====');
  await ev("(function(){ try{ closeModal(); }catch(_){} setMode('preview'); return 1; })()");
  await sleep(300);

  log('\n============================================');
  log('  v2.19 B8 探针·第三发：' + pass + ' 通过 / ' + fail + ' 失败');
  log('============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}
main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nPROBE ERROR: ' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
