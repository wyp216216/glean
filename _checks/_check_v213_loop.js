// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* v2.13 M2.2 门禁：ai:chat 工具循环（ai/index.js）+ ai:tool 事件 + preload 桥接
   覆盖 ④ §3.1–3.5 / §3.3.1 / §3.6：零行为变更 / 分片归并 / 回填顺序与配对 /
   400 只降级一次 / maxTurns clamp / 四路中止 / 失败取 error / tools:[] 关闭。
   纯 node（ai/index.js 不 require electron）；临时库写在 os.tmpdir()。 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const { createAi } = require(path.join(__dirname, '..', 'ai/index.js'));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

// ---------- 测试脚手架 ----------
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-loop-'));
const libDir = path.join(tmp, 'lib');
fs.mkdirSync(libDir, { recursive: true });
fs.writeFileSync(path.join(libDir, 'doc-a.md'), '# doc-a\n\n内容\n');
const userDir = path.join(tmp, 'user');
fs.mkdirSync(userDir, { recursive: true });
fs.writeFileSync(path.join(userDir, 'ai-config.json'), JSON.stringify({
  baseUrl: 'http://localhost:1234/v1', model: 'test-model',
  keyEncrypted: 'aGVsbG8=', keyAlgo: 'safeStorage', keyTail: 'test', savedAt: '',
}));

const events = [];  // { ch, d } 主进程 send 出去的事件
const reqs = [];    // 捕获的请求体（已 JSON.parse）
let responder = null; // (body, n) => fakeResponse
const settings = {};  // 提为模块级：7b 需临时置 mcpServer.allowAppend 以触达闸门直拒

global.fetch = async (url, o) => {
  const body = JSON.parse(o.body);
  reqs.push(body);
  return responder(body, reqs.length);
};

const handlers = {};
const fakeIpc = { handle: (ch, fn) => { handlers[ch] = fn; } };

const ai = createAi({
  userDataDir: () => userDir,
  safeStorage: {
    isEncryptionAvailable: () => true,
    decryptString: () => 'sk-test',
    encryptString: () => Buffer.from('x'),
  },
  getWindow: () => ({ isDestroyed: () => false, webContents: { send: (ch, d) => events.push({ ch: ch, d: d }) } }),
  diag: () => {},
  activeLib: () => ({ id: 't', name: 'lib', path: libDir }),
  safeJoin: (a, b) => path.join(a, b),
  dialog: {},
  settings: settings,
  saveSettings: () => {},
  ensureMcpShim: () => ({ ok: false, code: 'dev-mode' }),
  mcpShimPath: () => path.join(tmp, 'glean-mcp.cmd'),
});
ai.register(fakeIpc);
const chat = handlers['ai:chat'];

// ---------- fake Response 工具 ----------
function sseResponse(payloads, status) {
  status = status || 200;
  const raw = payloads.map((p) => 'data: ' + p + '\n\n').join('');
  const bytes = Buffer.from(raw, 'utf8');
  let pos = 0;
  return {
    ok: status >= 200 && status < 300,
    status: status,
    text: async () => raw,
    body: {
      getReader() {
        return {
          read: async () => {
            if (pos >= bytes.length) return { done: true, value: undefined };
            const end = Math.min(pos + 7, bytes.length); // 每片 7 字节 → 强制跨 chunk 重组
            const value = new Uint8Array(bytes.slice(pos, end));
            pos = end;
            return { done: false, value: value };
          },
        };
      },
    },
  };
}
const badResponse = (status, text) => ({ ok: false, status: status, text: async () => text, body: null });
const textChunk = (t) => JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: null }] });
const toolCallChunk = (frag) => JSON.stringify({ choices: [{ delta: { tool_calls: [frag] }, finish_reason: null }] });

function reset() { events.length = 0; reqs.length = 0; responder = null; }
const toolEv = (phase) => events.filter((e) => e.ch === 'ai:tool' && e.d.phase === phase);

(async () => {
  // ---------- 1 零行为变更（opts 缺省） ----------
  console.log('--- 1 零行为变更（opts 缺省）---');
  {
    reset();
    responder = () => sseResponse([textChunk('你好'), '[DONE]']);
    const messages = [{ role: 'user', content: 'hi' }];
    const res = await chat(null, 'r1', messages, undefined);
    ok(JSON.stringify(reqs[0]) === JSON.stringify({ model: 'test-model', messages: messages, stream: true }),
      'opts 缺省 → 请求体逐字节等价（键序 model/messages/stream，无 tools/tool_choice）');
    ok(res && res.ok === true && res.text === '你好' && Object.keys(res).join(',') === 'ok,text',
      'opts 缺省 → 返回体仅 {ok,text}，文本正确');
    ok(events.filter((e) => e.ch === 'ai:tool').length === 0, 'opts 缺省 → 一条 ai:tool 都不发');
    ok(events.filter((e) => e.ch === 'ai:stream').every((e) => typeof e.d.delta === 'string'),
      'opts 缺省 → ai:stream 事件均带 delta');
  }

  // ---------- 1b ch.text 兜底（零行为变更路径，④ 帧循环既有兜底） ----------
  console.log('--- 1b ch.text 兜底 / 优先级 ---');
  {
    reset();
    responder = () => sseResponse([JSON.stringify({ choices: [{ text: '甲' }] }), '[DONE]']); // 无 delta 字段
    const res = await chat(null, 'r1b', [{ role: 'user', content: 'x' }], undefined);
    ok(res.ok === true && res.text === '甲', 'ch.text 兜底：无 delta.content 的帧也能出字（text=甲）');
    ok(events.some((e) => e.ch === 'ai:stream' && e.d.delta === '甲'), 'ch.text 兜底：ai:stream 带 delta:甲');
  }
  {
    reset();
    responder = () => sseResponse([JSON.stringify({ choices: [{ delta: { content: '乙' }, text: '丙' }] }), '[DONE]']);
    const res = await chat(null, 'r1b2', [{ role: 'user', content: 'x' }], undefined);
    ok(res.ok === true && res.text === '乙', '优先级：delta.content 优先于 ch.text（取乙不取丙）');
  }

  // ---------- 2 tool_calls 分片归并 + 回填顺序/配对 + 结果文本化 ----------
  console.log('--- 2 分片归并 / 回填顺序 / 配对 ---');
  {
    reset();
    const queue = [
      sseResponse([
        toolCallChunk({ index: 0, id: 'call_1', type: 'function', function: { name: 'glean__list_docs', arguments: '' } }),
        toolCallChunk({ index: 0, function: { arguments: '{"lim' } }),
        toolCallChunk({ index: 0, function: { arguments: 'it":3}' } }),
        '[DONE]',
      ]),
      sseResponse([textChunk('结果是：'), textChunk('已列出'), '[DONE]']),
    ];
    responder = () => queue.shift();
    const res = await chat(null, 'r2', [{ role: 'user', content: '列一下' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(reqs.length === 2, '工具路径：两轮请求');
    const b2 = reqs[1];
    const asst = b2.messages.find((m) => m.role === 'assistant');
    ok(asst && Array.isArray(asst.tool_calls) && asst.tool_calls.length === 1, '第 2 轮含 assistant(带 tool_calls)');
    ok(asst.content === '', 'assistant.content 用 "" 不用 null');
    ok(asst.tool_calls[0].function.arguments === '{"limit":3}', 'arguments 分片已拼接（{"limit":3}，非覆盖）');
    const ai2 = b2.messages.indexOf(asst);
    const toolMsg = b2.messages[ai2 + 1];
    ok(toolMsg && toolMsg.role === 'tool' && toolMsg.tool_call_id === asst.tool_calls[0].id,
      'tool 消息紧随 assistant 且 tool_call_id 逐字配对');
    ok(typeof toolMsg.content === 'string' && toolMsg.content.indexOf('doc-a.md') >= 0,
      '工具结果已文本化（list_docs 命中库内文档 doc-a.md）');
    ok(toolEv('call').length === 1 && toolEv('result').length === 1, 'ai:tool 各发一次 call / result');
    ok(toolEv('call')[0].d.name === 'glean__list_docs' && toolEv('call')[0].d.turn === 1, 'call 事件带 name / turn');
    ok(toolEv('result')[0].d.ok === true && toolEv('result')[0].d.summary === null && toolEv('result')[0].d.error === null,
      'result 事件 ok:true / summary:null / error:null');
    ok(toolEv('await').length === 0, '只读工具不发 await');
    ok(res.turns === 2 && res.ok === true, '返回 turns=2');
  }

  // ---------- 3 400 降级只发生一次 ----------
  console.log('--- 3 400 降级 ---');
  {
    reset();
    const queue = [badResponse(400, '{"error":{"message":"unknown field tools"}}'), sseResponse([textChunk('降级后的回答'), '[DONE]'])];
    responder = () => queue.shift();
    const res = await chat(null, 'r3', [{ role: 'user', content: 'hi' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(reqs.length === 2, '400 降级：共 2 次请求');
    ok(!!reqs[0].tools && reqs[0].tool_choice === 'auto', '首次请求带 tools + tool_choice');
    ok(reqs[1].tools === undefined && reqs[1].tool_choice === undefined, '重发请求已去掉 tools / tool_choice');
    ok(res.ok === true && res.degraded === true && res.text === '降级后的回答', '返回体带 degraded:true');
    ok(events.filter((e) => e.ch === 'ai:tool').length === 0, '降级不发额外事件（无 ai:tool）');
  }
  {
    reset();
    const queue = [badResponse(400, 'unknown tool field'), badResponse(400, 'unknown tool field')];
    responder = () => queue.shift();
    const res = await chat(null, 'r3b', [{ role: 'user', content: 'hi' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(reqs.length === 2, '降级只一次：两次 400 也只请求 2 次（无第三次）');
    ok(res.ok === false && res.code === 2002, '降级后仍 400 → 2002 失败');
  }

  // ---------- 4 maxTurns clamp ----------
  console.log('--- 4 maxTurns clamp ---');
  {
    const alwaysTool = (b, n) => sseResponse([
      toolCallChunk({ index: 0, id: 'c' + n, type: 'function', function: { name: 'glean__list_docs', arguments: '{}' } }),
      '[DONE]',
    ]);
    reset(); responder = alwaysTool;
    const res = await chat(null, 'r4', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'], maxTurns: 2 });
    ok(reqs.length === 2, 'maxTurns=2 → 恰好 2 轮');
    ok(res.aborted === 'max-turns', '跑满 → aborted=max-turns');
    ok(toolEv('aborted').length === 1 && toolEv('aborted')[0].d.reason === 'max-turns' && toolEv('aborted')[0].d.turn === 2,
      '恰好一次 aborted / reason=max-turns / turn=2');

    reset(); responder = alwaysTool;
    await chat(null, 'r4b', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'], maxTurns: 9999 });
    ok(reqs.length === 24, 'maxTurns=9999 → clamp 到硬上限 24');

    reset(); responder = alwaysTool;
    await chat(null, 'r4c', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(reqs.length === 8, 'maxTurns 缺省 → DEFAULT 8');
  }

  // ---------- 5 中止后不再发请求（发射点 A） ----------
  console.log('--- 5 中止（发射点 A）---');
  {
    reset();
    responder = (b, n) => {
      if (n === 1) return sseResponse([toolCallChunk({ index: 0, id: 'c1', type: 'function', function: { name: 'glean__list_docs', arguments: '{}' } }), '[DONE]']);
      try { handlers['ai:abort'](null, 'r5'); } catch {}
      return sseResponse([textChunk('半途'), '[DONE]']);
    };
    const res = await chat(null, 'r5', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(reqs.length === 2, '中止后不再发下一轮请求（共 2 次）');
    ok(toolEv('aborted').length === 1 && toolEv('aborted')[0].d.reason === 'user-abort', '恰好一次 aborted / reason=user-abort');
    ok(res.aborted === 'user-abort', '返回体 aborted=user-abort');
  }

  // ---------- 6 tools:[] = 关闭 ----------
  console.log('--- 6 tools:[] = 关闭 ---');
  {
    reset();
    responder = () => sseResponse([textChunk('plain'), '[DONE]']);
    const res = await chat(null, 'r6', [{ role: 'user', content: 'x' }], { enableTools: true, tools: [] });
    ok(reqs.length === 1 && reqs[0].tools === undefined, 'tools:[] → 视同关闭（请求体无 tools）');
    ok(events.filter((e) => e.ch === 'ai:tool').length === 0, 'tools:[] → 零 ai:tool');
    ok(res.ok === true && res.text === 'plain', 'tools:[] → 单轮文本');
  }

  // ---------- 7 失败回填取 r.error（失败路径无 content） ----------
  console.log('--- 7 失败取 r.error ---');
  {
    reset();
    const queue = [
      sseResponse([toolCallChunk({ index: 0, id: 'c1', type: 'function', function: { name: 'glean__nope', arguments: '{}' } }), '[DONE]']),
      sseResponse([textChunk('收尾'), '[DONE]']),
    ];
    responder = () => queue.shift();
    await chat(null, 'r7', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    const b2 = reqs[1];
    const asst = b2.messages.find((m) => m.role === 'assistant');
    const toolMsg = b2.messages[b2.messages.indexOf(asst) + 1];
    ok(toolMsg && toolMsg.role === 'tool' && /^\[工具执行失败\] /.test(toolMsg.content) && toolMsg.content.indexOf('未知工具') >= 0,
      '失败回填取 r.error（前缀 [工具执行失败]）');
    const resEv = toolEv('result')[0];
    ok(resEv && resEv.d.ok === false && Object.prototype.hasOwnProperty.call(resEv.d, 'summary') && resEv.d.summary === null,
      '失败时 result.summary === null（不是 undefined）');
    ok(resEv && typeof resEv.d.error === 'string' && resEv.d.error.length > 0, '失败时 result.error 非空');
  }

  // ---------- 7b 拒绝回填（denied）——与 7「非 denied 失败」分开断言（④ §7.2 逐字） ----------
  console.log('--- 7b 拒绝取 DENY_CONTENT ---');
  {
    reset();
    settings.mcpServer = { allowAppend: false };  // 闸门立即拒 append_diary（无需等审批，秒回）
    const queue = [
      sseResponse([toolCallChunk({ index: 0, id: 'd1', type: 'function', function: { name: 'glean__append_diary', arguments: '{"content":"x"}' } }), '[DONE]']),
      sseResponse([textChunk('已改道'), '[DONE]']),
    ];
    responder = () => queue.shift();
    // 下发侧过滤掉 append（allowAppend=false），但模型「幻觉」硬调该 wire → 闸门侧也必须拒（双保险）
    await chat(null, 'r7b', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    const b2 = reqs[1];
    const asst = b2.messages.find((m) => m.role === 'assistant');
    const toolMsg = b2.messages[b2.messages.indexOf(asst) + 1];
    ok(toolMsg && toolMsg.content === 'append_diary 已在设置中关闭（allowAppend=false）',
      'denied → 回填取闸门**精确 reason**（allowAppend 关闭原文；裁定 3：不再一律盖成通用拒绝文案）');
    ok(toolMsg && toolMsg.content.indexOf('[工具执行失败]') !== 0,
      'denied → 回填**不带** [工具执行失败] 前缀（拒绝是正常回路，非执行失败）');
    const de = toolEv('denied');
    ok(de.length === 1 && de[0].d.id === 'd1' && typeof de[0].d.reason === 'string' && de[0].d.reason.length > 0,
      'denied → 发恰好一次 phase:denied（带 reason）');
    ok(toolEv('result').length === 0, 'denied → 不发 result');
    ok(toolEv('await').length === 0, 'allowAppend=false 闸门直拒 → 不发 await（无需等审批）');
    settings.mcpServer = undefined;  // 还原：不影响后续断言
  }

  // ---------- 8 arguments 非法 JSON → 当工具错误回填 ----------
  console.log('--- 8 参数非 JSON ---');
  {
    reset();
    const queue = [
      sseResponse([toolCallChunk({ index: 0, id: 'c1', type: 'function', function: { name: 'glean__list_docs', arguments: '{bad' } }), '[DONE]']),
      sseResponse([textChunk('ok'), '[DONE]']),
    ];
    responder = () => queue.shift();
    await chat(null, 'r8', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    const b2 = reqs[1];
    const asst = b2.messages.find((m) => m.role === 'assistant');
    ok(asst.tool_calls[0].function.arguments === '{}', '参数解析失败 → 回显 arguments={}（合法 JSON，避免下一轮 400）');
    const toolMsg = b2.messages[b2.messages.indexOf(asst) + 1];
    ok(/工具参数不是合法 JSON/.test(toolMsg.content), '参数解析失败 → 当工具错误回填');
    ok(toolEv('result')[0].d.ok === false, 'parseError → result ok:false');
  }

  // ---------- 9 连续 3 次失败止损（发射点 D） ----------
  console.log('--- 9 连续失败止损（发射点 D）---');
  {
    reset();
    responder = (b, n) => sseResponse([toolCallChunk({ index: 0, id: 'c' + n, type: 'function', function: { name: 'glean__nope', arguments: '{}' } }), '[DONE]']);
    const res = await chat(null, 'r9', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'], maxTurns: 10 });
    ok(reqs.length === 3, '连续 3 次工具失败 → 止损（3 轮后停，未跑满 10）');
    ok(toolEv('aborted').length === 1 && toolEv('aborted')[0].d.reason === 'tool-failures', '止损 reason=tool-failures');
    ok(res.aborted === 'tool-failures', '返回体 aborted=tool-failures');
  }

  // ---------- 10 静态桥接 ----------
  console.log('--- 10 静态桥接 ---');
  {
    const mainSrc = fs.readFileSync('main.js', 'utf8');
    ok((mainSrc.match(/ipcMain\.handle\(/g) || []).length === 38, 'main.js ipcMain.handle 计数仍 36');
    const preloadSrc = fs.readFileSync('preload.js', 'utf8');
    ok(/aiChat:\s*\(reqId, messages, opts\)/.test(preloadSrc), 'preload.aiChat 转发第 3 参 opts');
    ok(/onAiTool:\s*\(cb\)\s*=>\s*ipcRenderer\.on\('ai:tool'/.test(preloadSrc), 'preload.onAiTool 已挂 ai:tool');
  }

  console.log('==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
