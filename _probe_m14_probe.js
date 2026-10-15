/* v2.13 M1.4 真机 UI 断言：#mcp-probe [自检] 接线（CDP 驱动）
   运行：env -u ELECTRON_RUN_AS_NODE node _probe_m14_probe.js
   前置：app 已用 --remote-debugging-port=9333 启动（不注入 ELECTRON_RUN_AS_NODE） */
'use strict';
const http = require('http');
const PORT = 9333;
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const httpGetJson = (url) => new Promise((res, rej) => {
  http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json')); } }); }).on('error', rej);
});

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { let m; try { m = JSON.parse(ev.data); } catch { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); } });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('ws error'))); });
  const send = (method, params) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) { const d = r.result.exceptionDetails; throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 100)); }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 5000)) { let v; try { v = await ev(expr); } catch { v = undefined; } if (v === want) return true; await sleep(120); } return false; }
  await send('Runtime.enable', {});

  const ready = await poll("typeof el === 'function' && !!el('res-panel') && !!el('ai-act-lib')", true, 25000);
  if (!ready) throw new Error('页面未就绪');
  console.log('renderer 就绪');

  // 打开 AI 资源面板 → MCP 页签
  // ★ v2.18 M11（V18-09 二期 · T6）：容器落点由 #modal-body 迁到 rail 侧栏 #ai-res-pane。
  await ev("el('ai-act-lib').click(); 1");
  await poll("el('res-panel').parentElement && el('res-panel').parentElement.id === 'ai-res-pane'", true, 5000);
  await ev("el('res-tab-mcp').click(); 1");
  await poll("!el('res-pane-mcp').classList.contains('hidden')", true, 5000);
  await sleep(250);
  console.log('\n===== A. 接线态：按钮可点 + 陈旧 tooltip 已摘 =====');
  ok((await ev("el('mcp-probe').disabled")) === false, '#mcp-probe 已去 disabled（可点）');
  ok((await ev("!!el('mcp-probe').closest('.tip-hold')")) === true, '#mcp-probe 仍在 .tip-hold 内（未动 index.html）');
  ok((await ev("el('mcp-probe').closest('.tip-hold').getAttribute('title')")) === null, '★ .tip-hold 外层陈旧 title 已摘除（「本轮未开放」不再出现）');
  ok(/自检/.test(await ev("el('mcp-probe').title") || ''), '按钮已换接线后的真实 title（' + (await ev("el('mcp-probe').title")) + '）');
  ok((await ev("el('mcp-probe').textContent")) === '自检', '按钮文案仍为「自检」');

  console.log('\n===== B. 点击 [自检] → 进行中态 + 结果渲染 =====');
  await ev("el('mcp-probe').click(); 1");
  await sleep(80);
  const midText = await ev("el('mcp-probe').textContent");
  const midDisabled = await ev("el('mcp-probe').disabled");
  ok(midText.indexOf('自检中') >= 0, '进行中：按钮文案切换为「自检中…」', midText);
  ok(midDisabled === true, '进行中：按钮禁用（防重复点击）');
  // 等结果稳定（不再显示占位）
  await poll("!!el('mcp-probe-out') && el('mcp-probe-out').textContent.indexOf('自检中') < 0", true, 12000);
  await sleep(200);
  const outText = await ev("el('mcp-probe-out') ? el('mcp-probe-out').innerText : '(null)'");
  console.log('\n  ── #mcp-probe-out 实际渲染内容 ──');
  String(outText).split('\n').forEach((l) => console.log('    | ' + l));
  console.log('  ─────────────────────────────────');

  ok(outText && outText.indexOf('自检') >= 0, '结果可见（非静默）');
  ok(outText.indexOf('自检失败') >= 0 || outText.indexOf('自检通过') >= 0, '有明确成功/失败汇总行');
  ok(outText.indexOf('initialize') >= 0, 'steps 渲染出 initialize 步骤名');
  ok(/\d+ms/.test(outText), 'steps 渲染出耗时 ms');
  ok((await ev("el('mcp-probe').disabled")) === false && (await ev("el('mcp-probe').textContent")) === '自检', '结束后按钮已复位（可再点）');
  ok((await ev("el('mcp-probe-out').parentElement.id")) === 'res-pane-mcp', '结果容器挂在 MCP pane 内（就地插入，未污染其它区）');
  // 再点一次：容器不累积
  await ev("el('mcp-probe').click(); 1");
  await poll("el('mcp-probe-out') && el('mcp-probe').disabled === false", true, 12000);
  await sleep(150);
  ok((await ev("document.querySelectorAll('#mcp-probe-out').length")) === 1, '二次点击：结果容器不累积（仍只有 1 个 #mcp-probe-out）');
  // 面板未卡死
  ok((await ev("1 + 1")) === 2, '探针后页面仍可执行 JS（未卡死）');

  console.log('\n==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fails.length) fails.forEach((f) => console.log('  FAIL: ' + f));
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
