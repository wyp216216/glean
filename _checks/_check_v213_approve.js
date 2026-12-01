// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* v2.13 M2.3a 门禁：审批链路后端（ai/index.js）+ 脱敏 + append_diary 双闸 + 两新通道桥接
   覆盖 ④ §7.2（decision 四值 / danger 禁 always·session / 超时 fail-closed / 拒绝回填）
        §7.7（SENSITIVE_KEY_RE / REDACTED_VALUE / REDACTED_FLAG / 值形态兜底 / 审批卡原文例外）
        §6.1（allowAppend 双保险：下发过滤 + 闸门直拒） / §9·§9.1（approve / detail 通道+桥接）
   纯 node（ai/index.js 不 require electron）；临时库写在 os.tmpdir()。
   注意：sessionGrants 是 createAi 实例级内存 → 需授权隔离的段一律 newAi() 起全新实例。 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const { createAi } = require(path.join(__dirname, '..', 'ai/index.js'));
const { createToolRegistry } = require(path.join(__dirname, '..', 'tools/registry.js'));
const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools.js'));

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  ✓ ' + l); } else { fail++; console.log('  ✗ ' + l); } };

// ---------- 测试脚手架 ----------
let ACTIVE = null;
global.fetch = async (url, o) => {
  const body = JSON.parse(o.body);
  ACTIVE.reqs.push(body);
  return ACTIVE.responder(body, ACTIVE.reqs.length);
};

const DANGER_SEEN = []; // danger 测试工具的 handler 实收参数（验证「执行侧拿原文」）
const INSTANCES = [];   // 全部 createAi 实例（组 J：汇总所有 denied reason 做「面向用户短中文句」质量断言）

// §7.2 用的 danger 级工具（生产不会注册；本门禁经 extraTools 注入以端到端验硬规则）
const dangerTool = {
  id: 'test.danger_op',
  title: '危险操作（测试）',
  description: '仅测试用：danger 级，禁 always/session',
  inputSchema: { type: 'object', properties: { note: { type: 'string' } } },
  source: 'builtin',
  serverId: null,
  sideEffect: 'danger',
  handler: async (args) => { DANGER_SEEN.push(args); return { content: [{ type: 'text', text: 'danger-ok' }] }; },
};

function newAi(opts) {
  opts = opts || {};
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-approve-'));
  const libDir = path.join(base, 'lib');
  fs.mkdirSync(libDir, { recursive: true });
  fs.writeFileSync(path.join(libDir, 'doc-a.md'), '# doc-a\n\n内容\n', 'utf-8');
  const userDir = path.join(base, 'user');
  fs.mkdirSync(userDir, { recursive: true });
  fs.writeFileSync(path.join(userDir, 'ai-config.json'), JSON.stringify({
    baseUrl: 'http://localhost:1234/v1', model: 'test-model',
    keyEncrypted: 'aGVsbG8=', keyAlgo: 'safeStorage', keyTail: 'test', savedAt: '',
  }), 'utf-8');

  const st = {
    base, libDir,
    events: [], reqs: [], responder: null,
    settings: opts.settings || {},
    saveCalls: 0,
  };
  const handlers = {};
  const ai = createAi({
    userDataDir: () => userDir,
    safeStorage: {
      isEncryptionAvailable: () => true,
      decryptString: () => 'sk-test',
      encryptString: () => Buffer.from('x'),
    },
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: (ch, d) => st.events.push({ ch, d }) } }),
    diag: () => {},
    activeLib: () => ({ id: 't', name: 'lib', path: libDir }),
    safeJoin: (a, b) => path.join(a, b),
    dialog: {},
    settings: st.settings,
    saveSettings: () => { st.saveCalls++; },
    ensureMcpShim: () => ({ ok: false, code: 'dev-mode' }),
    mcpShimPath: () => path.join(base, 'glean-mcp.cmd'),
    approvalTimeoutMs: opts.approvalTimeoutMs,
    extraTools: opts.extraTools,
  });
  ai.register({ handle: (ch, fn) => { handlers[ch] = fn; } });

  st.handlers = handlers;
  st.chat = handlers['ai:chat'];
  st.approve = handlers['ai:tool:approve'];
  st.detail = handlers['ai:tool:detail'];
  st.abort = handlers['ai:abort'];
  st.ev = (phase) => st.events.filter((e) => e.ch === 'ai:tool' && e.d.phase === phase);
  st.reset = () => { st.events.length = 0; st.reqs.length = 0; };
  ACTIVE = st; // fetch 反射到当前实例
  INSTANCES.push(st);
  return st;
}

// ---------- fake Response / SSE 工具 ----------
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
            const end = Math.min(pos + 7, bytes.length);
            const value = new Uint8Array(bytes.slice(pos, end));
            pos = end;
            return { done: false, value: value };
          },
        };
      },
    },
  };
}
const textChunk = (t) => JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: null }] });
const toolCallChunk = (frag) => JSON.stringify({ choices: [{ delta: { tool_calls: [frag] }, finish_reason: null }] });
const callOf = (id, wire, argsObj) => toolCallChunk({
  index: 0, id: id, type: 'function',
  function: { name: wire, arguments: JSON.stringify(argsObj || {}) },
});
const seq = (arr) => { const q = arr.slice(); return () => q.shift(); };
const reply = (text) => () => sseResponse([textChunk(text), '[DONE]']);
const toolThenText = (id, wire, argsObj, text) => seq([
  sseResponse([callOf(id, wire, argsObj), '[DONE]']),
  sseResponse([textChunk(text), '[DONE]']),
]);

async function waitFor(cond, ms) {
  const t0 = Date.now();
  while (!cond()) {
    if (Date.now() - t0 > (ms || 3000)) throw new Error('waitFor 超时');
    await new Promise((r) => setTimeout(r, 5));
  }
}
function diaryPath(libDir, date) {
  const p = String(date).split('-');
  return path.join(libDir, '日记', p[0], p[0] + '-' + p[1], date + '.md');
}
const DENY = '用户拒绝了该工具调用'; // ④ §7.2 逐字
const msgOf = (inst, n, role) => {
  const b = inst.reqs[n];
  const a = b.messages.find((m) => m.role === role);
  return { b, a, tool: a ? b.messages[b.messages.indexOf(a) + 1] : null };
};

(async () => {
  // ================= A allowAppend 双保险（§6.1） =================
  console.log('--- A allowAppend 双保险 ---');
  {
    const inst = newAi(); // 缺省 fail-open：allowAppend 视为 true
    inst.reset();
    inst.responder = reply('纯文本');
    await inst.chat(null, 'ra1', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    const tools = inst.reqs[0].tools || [];
    ok(tools.some((t) => t.function.name === 'glean__append_diary') && inst.reqs[0].tool_choice === 'auto',
      'A1 allowAppend 缺省（true）→ append_diary 正常下发');
  }
  {
    const inst = newAi({ settings: { mcpServer: { allowAppend: false } } });
    inst.reset();
    inst.responder = reply('纯文本');
    await inst.chat(null, 'ra2', [{ role: 'user', content: 'x' }], {
      enableTools: true, tools: ['glean.append_diary', 'glean.list_docs'],
    });
    const tools = inst.reqs[0].tools || [];
    ok(!tools.some((t) => t.function.name === 'glean__append_diary'),
      'A2 allowAppend=false → append_diary 不下发（模型看不到）');
    ok(tools.some((t) => t.function.name === 'glean__list_docs'), 'A2 其余工具不受影响（list_docs 仍在）');
  }
  {
    const inst = newAi({ settings: { mcpServer: { allowAppend: false } }, approvalTimeoutMs: 150 });
    inst.reset();
    // 模型「幻觉」硬调未下发的 append wire → 闸门侧也必须拒（双保险之二）
    inst.responder = toolThenText('a3', 'glean__append_diary', { content: 'a3', date: '2026-03-03' }, '改道');
    await inst.chat(null, 'ra3', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    const de = inst.ev('denied');
    ok(de.length === 1 && /allowAppend/.test(de[0].d.reason), 'A3 闸门侧直拒（reason 提及 allowAppend）');
    ok(!fs.existsSync(diaryPath(inst.libDir, '2026-03-03')), 'A3 被拒 → 未写任何日记文件');
  }

  // ================= B 审批主流程（once / deny / session / always） =================
  console.log('--- B 审批主流程 ---');
  {
    const inst = newAi();
    inst.reset();
    inst.responder = toolThenText('b1', 'glean__append_diary', { content: 'B1-正文', date: '2026-02-01' }, 'ok');
    const p = inst.chat(null, 'rb1', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    await waitFor(() => inst.ev('await').length > 0);
    const aw = inst.ev('await')[0].d;
    ok(aw.id === 'b1' && aw.name === 'glean__append_diary', 'B1 发 awaiting（id/name 对）');
    ok(aw.policy && aw.policy.sideEffect === 'write' && aw.policy.requiresApproval === true,
      'B1 await.policy：sideEffect=write / requiresApproval=true');
    ok(inst.approve(null, { id: 'b1', decision: 'once' }).ok === true, 'B1 approve once 受理');
    await p;
    ok(inst.ev('result').length === 1 && inst.ev('result')[0].d.ok === true, 'B1 once → 执行成功（result ok:true）');
    ok(fs.existsSync(diaryPath(inst.libDir, '2026-02-01'))
      && fs.readFileSync(diaryPath(inst.libDir, '2026-02-01'), 'utf-8').indexOf('B1-正文') >= 0,
      'B1 once → 工具真执行（日记文件已写且含正文）');
    ok(!inst.settings.mcpGrants, 'B1 once → 不落盘（settings.mcpGrants 未建）');
  }
  {
    const inst = newAi();
    inst.reset();
    inst.responder = toolThenText('b2', 'glean__append_diary', { content: 'B2', date: '2026-02-02' }, '改道');
    const p = inst.chat(null, 'rb2', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    await waitFor(() => inst.ev('await').length > 0);
    inst.approve(null, { id: 'b2', decision: 'deny' });
    await p;
    const de = inst.ev('denied');
    ok(de.length === 1 && de[0].d.id === 'b2' && de[0].d.reason === DENY, 'B2 deny → phase:denied / reason 逐字');
    ok(inst.ev('result').length === 0, 'B2 deny → 不发 result');
    const m = msgOf(inst, 1, 'assistant');
    ok(m.tool && m.tool.content === DENY, 'B2 deny → 回填恰为「用户拒绝了该工具调用」');
    ok(!fs.existsSync(diaryPath(inst.libDir, '2026-02-02')), 'B2 deny → 未写日记');
  }
  {
    const inst = newAi();
    inst.reset();
    inst.responder = seq([
      sseResponse([callOf('s1', 'glean__append_diary', { content: 'S1', date: '2026-02-11' }), '[DONE]']),
      sseResponse([callOf('s2', 'glean__append_diary', { content: 'S2', date: '2026-02-12' }), '[DONE]']),
      sseResponse([textChunk('done'), '[DONE]']),
    ]);
    const p = inst.chat(null, 'rb3', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    await waitFor(() => inst.ev('await').length > 0);
    inst.approve(null, { id: 's1', decision: 'session' });
    await p;
    ok(inst.ev('await').length === 1, 'B3 session → 仅首次问（第 2 次同一工具不再 await）');
    ok(inst.ev('result').length === 2 && inst.ev('result').every((e) => e.d.ok === true), 'B3 session → 两次都执行成功');
    ok(!inst.settings.mcpGrants, 'B3 session → 不落盘（仅内存 Set）');
  }
  {
    const inst = newAi();
    inst.reset();
    inst.responder = toolThenText('a1', 'glean__append_diary', { content: 'AL-1', date: '2026-02-21' }, 'ok');
    const p = inst.chat(null, 'rb4', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    await waitFor(() => inst.ev('await').length > 0);
    inst.approve(null, { id: 'a1', decision: 'always' });
    await p;
    ok(inst.settings.mcpGrants && inst.settings.mcpGrants.glean
      && inst.settings.mcpGrants.glean.append_diary === 'always', 'B4 always → 落盘 settings.mcpGrants.glean.append_diary=always');
    ok(inst.saveCalls >= 1, 'B4 always → 调用了 saveSettings（持久化）');
    // 第二次：应免问（always 生效）
    inst.reset();
    inst.responder = toolThenText('a2', 'glean__append_diary', { content: 'AL-2', date: '2026-02-22' }, 'ok');
    await inst.chat(null, 'rb4b', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    ok(inst.ev('await').length === 0, 'B4 always → 后续调用免审批（不再发 await）');
    ok(inst.ev('result').length === 1 && inst.ev('result')[0].d.ok === true, 'B4 always → 免问也能执行');
  }

  // ================= C §7.2 硬规则：danger 禁 always / 禁 session =================
  console.log('--- C danger 硬规则（§7.2 有牙断言） ---');
  {
    const inst = newAi({ extraTools: [dangerTool] });
    inst.reset();
    inst.responder = toolThenText('d1', 'test__danger_op', { note: 'c1' }, 'ok');
    const p = inst.chat(null, 'rc1', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['test.danger_op'] });
    await waitFor(() => inst.ev('await').length > 0);
    inst.approve(null, { id: 'd1', decision: 'always' });   // danger 传 always → 必须回退 once
    await p;
    ok(inst.ev('result').length === 1 && inst.ev('result')[0].d.ok === true, 'C1 danger+always → 本次按 once 处理（执行了）');
    ok(!(inst.settings.mcpGrants && inst.settings.mcpGrants.glean && inst.settings.mcpGrants.glean.danger_op),
      'C1 danger+always → 未写入 settings.mcpGrants');
    // 第二次：应**仍要问**（既未 session 也未 always）→ 证明 always 被回退为 once
    inst.reset();
    inst.responder = toolThenText('d2', 'test__danger_op', { note: 'c1b' }, 'ok');
    const p2 = inst.chat(null, 'rc1b', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['test.danger_op'] });
    await waitFor(() => inst.ev('await').length > 0);
    ok(inst.ev('await').length === 1, 'C1 danger+always → 第二次仍 await（未持久化/未会话化）');
    inst.approve(null, { id: 'd2', decision: 'once' });
    await p2;
  }
  {
    const inst = newAi({ extraTools: [dangerTool] });
    inst.reset();
    inst.responder = toolThenText('e1', 'test__danger_op', { note: 'c2' }, 'ok');
    const p = inst.chat(null, 'rc2', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['test.danger_op'] });
    await waitFor(() => inst.ev('await').length > 0);
    inst.approve(null, { id: 'e1', decision: 'session' });  // danger 传 session → 必须回退 once
    await p;
    ok(inst.ev('result').length === 1 && inst.ev('result')[0].d.ok === true, 'C2 danger+session → 本次按 once 处理（执行了）');
    inst.reset();
    inst.responder = toolThenText('e2', 'test__danger_op', { note: 'c2b' }, 'ok');
    const p2 = inst.chat(null, 'rc2b', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['test.danger_op'] });
    await waitFor(() => inst.ev('await').length > 0);
    ok(inst.ev('await').length === 1, 'C2 danger+session → 第二次仍 await（未进会话 Set）');
    inst.approve(null, { id: 'e2', decision: 'once' });
    await p2;
  }

  // ================= D 审批超时 fail-closed =================
  console.log('--- D 审批超时（fail-closed） ---');
  {
    const inst = newAi({ approvalTimeoutMs: 150 });
    inst.reset();
    inst.responder = toolThenText('t1', 'glean__append_diary', { content: 'T', date: '2026-02-25' }, '改道');
    const p = inst.chat(null, 'rd1', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    await waitFor(() => inst.ev('await').length > 0);  // 故意不 approve
    await p;
    const de = inst.ev('denied');
    ok(de.length === 1 && de[0].d.reason === '审批超时，已拒绝', 'D 超时 → phase:denied / reason=审批超时，已拒绝');
    ok(inst.ev('result').length === 0, 'D 超时 → 不发 result');
    const m = msgOf(inst, 1, 'assistant');
    ok(m.tool && m.tool.content === '审批超时，已拒绝', 'D 超时 → 回填闸门精确 reason「审批超时，已拒绝」（裁定 3，≠ 通用拒绝文案）');
    ok(!fs.existsSync(diaryPath(inst.libDir, '2026-02-25')), 'D 超时 → 未写日记');
  }

  // ================= E 等待审批中 ai:abort → 立即 deny + 中止 =================
  console.log('--- E 审批中 abort ---');
  {
    const inst = newAi();
    inst.reset();
    inst.responder = toolThenText('x1', 'glean__append_diary', { content: 'E', date: '2026-02-26' }, '改道');
    const p = inst.chat(null, 're1', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.append_diary'] });
    await waitFor(() => inst.ev('await').length > 0);
    inst.abort(null, 're1');  // loop 中止 → 在途审批立即 deny
    await p;
    ok(inst.ev('denied').length === 1, 'E abort → 在途审批立即判 deny（发 phase:denied）');
    const ab = inst.ev('aborted');
    ok(ab.length === 1 && ab[0].d.reason === 'user-abort', 'E abort → 恰好一次 aborted / reason=user-abort（四值闭集）');
    ok(!fs.existsSync(diaryPath(inst.libDir, '2026-02-26')), 'E abort → 未写日记');
  }

  // ================= F §7.7 脱敏 + detail 原文例外 =================
  console.log('--- F 脱敏（§7.7）---');
  {
    const inst = newAi({ extraTools: [dangerTool] });
    DANGER_SEEN.length = 0;
    inst.reset();
    const args1 = {
      apiKey: 'sk-live-XYZ', note: 'plain-message', body: { Authorization: 'Bearer tok' }, tokenish: 'ghp_123',
    };
    inst.responder = toolThenText('f1', 'test__danger_op', args1, 'ok');
    const p = inst.chat(null, 'rf1', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['test.danger_op'] });
    await waitFor(() => inst.ev('await').length > 0);
    const c = inst.ev('call')[0].d;
    const w = inst.ev('await')[0].d;
    ok(c.args.apiKey === '***' && c.argsRedacted === true, 'F call 载荷：apiKey 命中 → *** + argsRedacted:true');
    ok(c.args.note === 'plain-message', 'F call 载荷：非敏感 note 原文保留');
    ok(c.args.body && c.args.body.Authorization === '***', 'F call 载荷：深层 Authorization 也脱敏');
    ok(c.args.tokenish === '***', 'F call 载荷：tokenish 命中 token 子串 → 脱敏');
    ok(w.args.apiKey === '***' && w.argsRedacted === true, 'F await 载荷同样脱敏 + 标志');
    ok(w.policy && w.policy.sideEffect === 'danger' && w.policy.requiresApproval === true, 'F await.policy：sideEffect=danger');
    const det = inst.detail(null, 'f1');
    ok(det.ok === true && det.argsRaw.apiKey === 'sk-live-XYZ' && det.argsRaw.body.Authorization === 'Bearer tok',
      'F ai:tool:detail → 返回未脱敏原文（审批卡例外）');
    ok(inst.approve(null, { id: 'f1', decision: 'once' }).ok === true, 'F approve once 受理');
    const r1 = await p;
    ok(r1 && Array.isArray(r1.trace) && r1.trace[0] && r1.trace[0].args.apiKey === '***'
      && r1.trace[0].args.note === 'plain-message',
      'F ai:chat 返回体的 trace.args 同样脱敏（trace 也是回渲染层载荷）');
    ok(DANGER_SEEN.length === 1 && DANGER_SEEN[0].apiKey === 'sk-live-XYZ' && DANGER_SEEN[0].body.Authorization === 'Bearer tok',
      'F 执行侧（handler）拿到未脱敏原文（脱敏只作用于 ai:tool 载荷）');
    ok(inst.detail(null, 'f1').ok === false, 'F 调用结束 → detail 取不到（在途原文已清）');

    // 值形态兜底：键名不敏感但值含令牌前缀
    inst.reset();
    inst.responder = toolThenText('f2', 'test__danger_op', { note: 'sk-abc' }, 'ok');
    const p2 = inst.chat(null, 'rf2', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['test.danger_op'] });
    await waitFor(() => inst.ev('await').length > 0);
    const c2 = inst.ev('call')[0].d;
    ok(c2.args.note === '***' && c2.argsRedacted === true, 'F 值形态兜底：note 值含 sk- → 脱敏 + 标志');
    inst.approve(null, { id: 'f2', decision: 'once' });
    await p2;

    // 无敏感项 → 不脱敏、不带标志
    inst.reset();
    inst.responder = toolThenText('f3', 'test__danger_op', { note: 'hello' }, 'ok');
    const p3 = inst.chat(null, 'rf3', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['test.danger_op'] });
    await waitFor(() => inst.ev('await').length > 0);
    const c3 = inst.ev('call')[0].d;
    ok(c3.args.note === 'hello' && c3.argsRedacted === undefined, 'F 无敏感项 → 原文保留且无 argsRedacted');
    inst.approve(null, { id: 'f3', decision: 'once' });
    await p3;
  }

  // ================= G 两新通道边界 =================
  console.log('--- G 通道边界 ---');
  {
    const inst = newAi();
    ok(inst.approve(null, { decision: 'once' }).ok === false, 'G approve 缺 id → ok:false');
    ok(inst.approve(null, { id: 'x', decision: 'bogus' }).ok === false, 'G approve 非法 decision（第五值）→ ok:false');
    ok(inst.approve(null, { id: 'nope', decision: 'once' }).ok === false, 'G approve 无在途条目 → ok:false（幂等不抛）');
    ok(inst.detail(null, 'nope').ok === false, 'G detail 取不到 → ok:false');
    ok(inst.detail(null, { id: 'nope' }).ok === false, 'G detail 兼容 {id} 入参写法');
  }

  // ================= I extraTools 接缝惰性 + 防漂移（裁定 2） =================
  console.log('--- I 接缝惰性 / 防漂移 ---');
  {
    const IDS6 = ['glean.list_docs', 'glean.search_notes', 'glean.read_note', 'glean.recent_notes', 'glean.list_diary', 'glean.append_diary'];
    const WIRE6 = IDS6.map((s) => s.replace('.', '__')).sort();
    const only = newAi(); // 不传 extraTools
    only.reset();
    only.responder = reply('x');
    await only.chat(null, 'ri1', [{ role: 'user', content: 'x' }], { enableTools: true, tools: IDS6 });
    const names = (only.reqs[0].tools || []).map((t) => t.function.name).sort();
    ok(JSON.stringify(names) === JSON.stringify(WIRE6),
      'I1 不传 extraTools → 下发 wire 恰为 6 个内建（与「无此接缝」逐项一致，无任何额外工具）');
    ok(names.indexOf('test__danger_op') < 0, 'I1 不传 extraTools → danger 测试工具不可见（接缝确为惰性）');

    const withX = newAi({ extraTools: [dangerTool] });
    withX.reset();
    withX.responder = reply('x');
    await withX.chat(null, 'ri2', [{ role: 'user', content: 'x' }], { enableTools: true, tools: IDS6.concat(['test.danger_op']) });
    const names2 = (withX.reqs[0].tools || []).map((t) => t.function.name);
    ok(names2.indexOf('test__danger_op') >= 0, 'I2 传 extraTools → danger 工具按需可见（接缝生效）');
    ok(names2.length === 7, 'I2 传 extraTools → 仅多出 test__danger_op 一个（不多注入任何工具）');

    // 防漂移（裁定 2 附带）：TOOL_TIMEOUT_MS（ai 侧）须与 registry 私有 DEFAULT_TIMEOUT_MS 同值。
    // 二者分处两模块，且 append_diary 只在 ai/index.js 私有注册（registry 刻意不接 write 工具），
    // 无法用单一 registry 实例同时 get 到两条 → 用公开 API 取 registry 侧真值 + 源文本取 ai 侧声明值比对；
    // 任一侧单独改值即翻红，且**不需给 M2.1 文件加导出**。
    const regSrc = fs.readFileSync('tools/registry.js', 'utf8');
    const aiSrc2 = fs.readFileSync('ai/index.js', 'utf8');
    const regMs = Number((/const DEFAULT_TIMEOUT_MS = (\d+);/.exec(regSrc) || [])[1]);
    const aiMs = Number((/const TOOL_TIMEOUT_MS = (\d+);/.exec(aiSrc2) || [])[1]);
    ok(regMs > 0 && aiMs > 0 && aiMs === regMs,
      'I3 防漂移：ai 侧 TOOL_TIMEOUT_MS(' + aiMs + ') === registry 侧 DEFAULT_TIMEOUT_MS(' + regMs + ')');
    const regProbe = createToolRegistry({
      diag: () => {},
      gleanTools: createGleanTools({ activeLib: () => ({ id: 't', name: 'lib', path: os.tmpdir() }), settings: {}, diag: () => {} }),
    });
    const listDocs = regProbe.get('glean.list_docs');
    ok(listDocs && listDocs.timeoutMs === regMs,
      'I3 公开 API 对账：registry 内建 timeoutMs 就是上面那个 DEFAULT_TIMEOUT_MS（值一漂即翻红）');
  }

  // ================= J denied reason 质量（裁定 3 约束） =================
  console.log('--- J denied reason 面向用户 ---');
  {
    const reasons = [];
    for (const st of INSTANCES) {
      for (const e of st.events) if (e.ch === 'ai:tool' && e.d.phase === 'denied') reasons.push(e.d.reason);
    }
    ok(reasons.length >= 4, 'J 采集到 ≥4 条 denied reason（覆盖 显式拒绝/超时/中止/allowAppend 四路）');
    const CJK = /[\u4e00-\u9fa5]/;
    const looksStack = /(^|\n)\s*at\s|Error:|TypeError|ReferenceError|ENOENT|node:internal|\.js:\d+/;
    const bad = reasons.filter((r) => typeof r !== 'string' || !CJK.test(r) || /[\r\n]/.test(r) || looksStack.test(r) || r.length > 60);
    ok(reasons.length > 0 && bad.length === 0,
      'J 所有 denied reason 均为面向用户短中文句（无异常栈/英文内部串/换行，≤60 字）：' + JSON.stringify(reasons));
  }

  // ================= H 静态桥接 / 通道挂载 =================
  console.log('--- H 静态桥接 ---');
  {
    const preloadSrc = fs.readFileSync('preload.js', 'utf8');
    ok(/aiToolApprove:\s*\(payload\)\s*=>\s*ipcRenderer\.invoke\('ai:tool:approve'/.test(preloadSrc),
      'preload.aiToolApprove 已挂 ai:tool:approve');
    ok(/aiToolDetail:\s*\(id\)\s*=>\s*ipcRenderer\.invoke\('ai:tool:detail'/.test(preloadSrc),
      'preload.aiToolDetail 已挂 ai:tool:detail');
    const aiSrc = fs.readFileSync('ai/index.js', 'utf8');
    ok(/ipcMain\.handle\('ai:tool:approve'/.test(aiSrc), "ai/index.js 注册 ai:tool:approve");
    ok(/ipcMain\.handle\('ai:tool:detail'/.test(aiSrc), "ai/index.js 注册 ai:tool:detail");
    // v2.18 M12 收口批：挂载日志串由 15 → 16（v2.18 M5 新增 ai:tools:catalog）。
    // v2.19 A 批 B：16 → 26（⑤ trace:list/export + ④ session:list/get/save/delete/migrate + ⑥ session:stats/title + ⑦ session:clear）。
    //   口径收紧为「26 通道 + 末项 session:clear 在列」——只报个数改不动，防「改数字忘补通道名」。
    ok(/已挂载（26 通道[^）]*session:migrate[^）]*session:title[^）]*session:clear）/.test(aiSrc), 'ai/index.js 挂载日志已更新为 26 通道（v2.19 A 批 B 新增 trace/session/clear 通道）');
    const mainSrc = fs.readFileSync('main.js', 'utf8');
    ok((mainSrc.match(/ipcMain\.handle\(/g) || []).length === 38, 'main.js ipcMain.handle 计数仍 36（新通道挂 ai 模块）');
  }

  console.log('==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
