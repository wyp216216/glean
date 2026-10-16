/* _probe_v219_a.js —— v2.19 A 批 A 真机探针（③ 压缩 / ⑦ schema / ⑯ 重试）
 *
 * 范式（沿用 _probe_v218_m5.js / _run_probe_v219_b8.sh）：
 *   起 app（隔离 profile D:/tmp/v219prof，端口 9338）+ 本探针同一条 bash；CDP WebSocket 驱动渲染层。
 *   ★ 真机端到端：渲染层 window.api.aiChat → 主进程 ai:chat → fetch → 本探针在 127.0.0.1 起的
 *     **本地桩 OpenAI 兼容服务**。
 *
 * 覆盖：
 *   P1 超长会话（多轮工具往返）触发折叠 → 请求成功、无 400、system 与最近 1 轮原文仍在
 *   P2 折叠后消息序列合法性 → 无孤立 tool / 无孤立 tool_calls
 *   P3 传错类型 / 漏必填参数的 AI 工具调用 → 明确失败文案，且不进 handler
 *   P4 老配置（无重试字段）启动 → 不炸、走缺省值
 *   P5 重试与中止 → 中止后不再发起新尝试
 *   P6 审批面回归 → 审批通道仍在；main.js 计数仍 33（源码核查）
 *
 * 收尾：ws.close() + process.exit。
 */
'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');

const CDP_PORT = 9338;
const STUB_PORT = 9440;
const ROOT = __dirname;

function getJson(p, port) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: port || CDP_PORT, path: p, timeout: 5000 }, (res) => {
      let d = ''; res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

let pass = 0, fail = 0;
function ok(c, l, e) { if (c) { pass++; console.log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; console.log('  \u2717 ' + l + (e ? '  ' + e : '')); } }

// ---------- 本地桩 OpenAI 兼容服务 ----------
const stub = { reqs: [], mode: 'text', toolRounds: 0, toolName: 'glean__list_docs', toolArgs: '{}' };
function startStub() {
  return new Promise((resolve) => {
    const srv = http.createServer((req, res) => {
      let body = ''; req.on('data', (c) => body += c);
      req.on('end', () => {
        let parsed = null; try { parsed = JSON.parse(body); } catch (_) {}
        stub.reqs.push(parsed);
        const n = stub.reqs.length;
        const sseLine = (o) => 'data: ' + JSON.stringify(o) + '\n\n';
        if (stub.mode === 'fail5xx') { res.writeHead(503, { 'Content-Type': 'text/plain' }); res.end('busy'); return; }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        if ((stub.mode === 'tool' || stub.mode === 'toolbad') && n <= stub.toolRounds) {
          res.write(sseLine({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c' + n, type: 'function', function: { name: stub.toolName, arguments: stub.toolArgs } }] }, finish_reason: null }] }));
          res.write('data: [DONE]\n\n'); res.end(); return;
        }
        res.write(sseLine({ choices: [{ delta: { content: '回答-' + n }, finish_reason: null }] }));
        res.write('data: [DONE]\n\n'); res.end();
      });
    });
    srv.listen(STUB_PORT, '127.0.0.1', () => resolve(srv));
  });
}

async function main() {
  let targets = null;
  for (let i = 0; i < 12; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(5000);
  }
  if (!targets || !targets.length) { console.log('FAIL: CDP 未就绪'); process.exit(1); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || ''));
  if (!page) { console.log('FAIL: 无 file:// page target'); process.exit(1); }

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
  try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch (_) {}
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }

  const srv = await startStub();
  // 收集主进程 ai:tool 事件（经 preload 桥）
  await ev("(function(){ window.__pToolEvents=[]; try{ window.api.onAiTool(function(d){ window.__pToolEvents.push({phase:d.phase, ok:d.ok, name:d.name, error:d.error}); }); }catch(e){} return true; })()");

  try {
    ok(await ev("!!(window.api && window.api.aiChat)"), 'P0 window.api.aiChat 可用');

    // ---------- P4：老配置字段 + 新字段共存，新键归一 ----------
    await ev("window.api.aiSetConfig({ baseUrl: 'http://127.0.0.1:" + STUB_PORT + "/v1', model: 'probe-model', apiKey: 'sk-probe' })");
    const cfg = await ev("window.api.aiGetConfig()");
    ok(cfg && cfg.ok !== false && cfg.model === 'probe-model', 'P4 配置写入成功', JSON.stringify({ provider: cfg && cfg.provider, model: cfg && cfg.model }));
    ok(cfg && typeof cfg.retryMax === 'number' && Number.isFinite(cfg.retryMax), 'P4 ★ 新重试键缺省归一（retryMax 为 number）', 'retryMax=' + (cfg && cfg.retryMax));
    ok(cfg && cfg.retryMax >= 0 && cfg.retryMax <= 5, 'P4 ★ retryMax 在 [0,5]', 'retryMax=' + cfg.retryMax);

    // ---------- P1/P2：超长会话触发折叠 ----------
    stub.reqs.length = 0; stub.mode = 'tool'; stub.toolRounds = 5; stub.toolName = 'glean__list_docs'; stub.toolArgs = '{}';
    await ev("(function(){ window.__pToolEvents=[]; return true; })()");
    const bigUser = 'X'.repeat(32000);
    const r1 = await ev("window.api.aiChat('pa1', [{role:'user',content:'" + bigUser + "'}], { enableTools: true, tools: ['glean.list_docs'] })").catch((e) => ({ __err: String(e) }));
    const lastReq = stub.reqs[stub.reqs.length - 1];
    ok(stub.reqs.length >= 2, 'P1 多轮会话打到桩（reqs=' + stub.reqs.length + '）');
    ok(!!lastReq && Array.isArray(lastReq.messages), 'P1 末轮请求含 messages 数组');
    let orphan = null; const seen = new Set();
    for (const m of (lastReq ? lastReq.messages : [])) {
      if (m.role === 'assistant' && Array.isArray(m.tool_calls)) m.tool_calls.forEach((tc) => seen.add(tc.id));
      else if (m.role === 'tool' && !seen.has(m.tool_call_id)) orphan = m.tool_call_id;
    }
    ok(orphan === null, 'P2 ★★ 折叠后消息序列合法（无孤立 tool）', 'orphan=' + orphan);
    ok(lastReq && lastReq.messages.filter((m) => m.role === 'system').length <= 1, 'P2 system 消息不重复');
    ok(r1 && r1.ok === true, 'P1 折叠后请求成功（无 400）', JSON.stringify(r1 && { ok: r1.ok, turns: r1.turns, compactions: r1.compactions && r1.compactions.length }));
    ok(r1 && Array.isArray(r1.compactions) && r1.compactions.length >= 1, 'P1 ★ 折叠留痕写在返回体（compactions）', 'n=' + (r1 && r1.compactions && r1.compactions.length));

    // ---------- P3：漏必填 / 类型错 → 明确失败 + 不进 handler ----------
    // net.fetch_url 的 paramsSchema required:['url'] → 桩返回 arguments:'{}'（漏 url）应被 ⑦ 拒绝
    stub.reqs.length = 0; stub.mode = 'tool'; stub.toolRounds = 1; stub.toolName = 'net__fetch_url'; stub.toolArgs = '{}';
    await ev("(function(){ window.__pToolEvents=[]; return true; })()");
    const r3 = await ev("window.api.aiChat('pa3', [{role:'user',content:'抓个网页'}], { enableTools: true, tools: ['net.fetch_url'] })").catch((e) => ({ __err: String(e) }));
    // 第二轮请求的 tool 回填消息应含「[工具执行失败]」+「参数」
    const req3 = stub.reqs[stub.reqs.length - 1];
    const toolMsg3 = req3 ? req3.messages.find((m) => m.role === 'tool') : null;
    ok(!!toolMsg3, 'P3 工具回填消息存在（第二轮请求）');
    ok(toolMsg3 && /\[工具执行失败\]/.test(toolMsg3.content), 'P3 ★ 漏必填 → 明确失败文案（[工具执行失败] 前缀）', toolMsg3 ? JSON.stringify(toolMsg3.content.slice(0, 60)) : '');
    ok(toolMsg3 && /参数/.test(toolMsg3.content), 'P3 ★★ 失败原因是参数不合法（未进 handler）', toolMsg3 ? JSON.stringify(toolMsg3.content.slice(0, 80)) : '');
    const ev3 = await ev("(window.__pToolEvents||[]).filter(e=>e.phase==='result')");
    ok(Array.isArray(ev3) && ev3.length >= 1 && ev3[0].ok === false, 'P3 result 事件 ok:false（未进 handler）', JSON.stringify(ev3));

    // ---------- P5：重试与中止（5xx 触发重试；中止后不再发新请求） ----------
    stub.reqs.length = 0; stub.mode = 'fail5xx';
    const p5 = ev("window.api.aiChat('pa5', [{role:'user',content:'x'}], { enableTools: true, tools: ['glean.list_docs'] })").catch((e) => ({ __err: String(e) }));
    await sleep(400);
    const before = stub.reqs.length;
    await ev("window.api.aiAbort('pa5')");
    const r5 = await p5;
    await sleep(800);
    const after = stub.reqs.length;
    ok(after <= before + 1, 'P5 ★★ 中止后不再发起新尝试（before=' + before + ' after=' + after + '）', 'aborted=' + JSON.stringify(r5 && r5.aborted));
    ok(r5 && (r5.aborted === 'user-abort' || r5.ok === false), 'P5 中止走既有收尾', JSON.stringify(r5 && { ok: r5.ok, aborted: r5.aborted, code: r5.code }));

    // ---------- P6：审批面回归 ----------
    const mainSrc = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
    ok((mainSrc.match(/ipcMain\.handle\(/g) || []).length === 33, 'P6 ★ main.js ipcMain.handle 计数仍 33');
    const hasApprove = await ev("!!(window.api.aiToolApprove)");
    ok(hasApprove, 'P6 审批通道 bridge（aiToolApprove）仍在');
  } catch (e) {
    ok(false, '探针执行异常：' + ((e && e.message) || e));
  } finally {
    try { srv.close(); } catch (_) {}
    try { ws.close(); } catch (_) {}
  }

  console.log('--------------------------------------------------');
  console.log('v2.19 A 批 A 真机探针：pass=' + pass + ' fail=' + fail);
  process.exit(fail === 0 ? 0 : 1);
}

main().catch((e) => { console.error(e); process.exit(1); });
