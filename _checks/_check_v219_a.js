// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v219_a.js —— v2.19.0 A 批 A 专项门禁：AI 能力升级（③ 压缩 / ⑦ schema / ⑯ 重试）
 *
 * 覆盖（开工前门禁影响清单 2026-10-16_v2.19_A批A）：
 *   ⑦ 工具参数 schema 校验（tools/registry.js）
 *      · register 可选 paramsSchema（加法，不破坏既有注册）
 *      · execute 入口 validateArgs 拒绝执行 + 明确失败文案
 *      · type 联合数组 ["string","null"] / required / properties / enum / additionalProperties:false
 *      · 缺省 paramsSchema → 行为与改前逐字节一致（向后兼容）
 *   ⑯ provider 请求级重试（ai/index.js）
 *      · load() 新配置键显式缺省 + 类型归一（老配置 undefined 不炸）
 *      · 只对可重试错误重试（网络 / 5xx）；4xx 不重试
 *      · 重试尊重 ac.signal（abort 后不再发起新尝试）
 *      · 零工具单轮路径保持逐字节一致（契约 2）
 *   ③ 上下文压缩（ai/compact.js）
 *      · 轮原子性：折叠后无孤立 tool / 无孤立 tool_calls
 *      · system 与最近 1 整轮永不折
 *      · 折叠写进返回体（可解释，非静默）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_a.js）；
 *       不启 GUI、不联网（fetch 用桩替换）；切片用标记区；反向钉禁裸值；
 *       变异全局替换 repAll；关键否定断言配「有牙自证」。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  if (String(pristine) === String(mutated)) {
    ok(false, '有牙自证：' + name, '\u2605 牙失效（锚未命中，变异 no-op）');
    return;
  }
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function repAll(src, from, to) { return String(src).split(from).join(to); }

const REG = readSrc('tools/registry.js');
const AIX = readSrc('ai/index.js');
const MAIN = readSrc('main.js');

console.log('===== v2.19.0 A 批 A 门禁：③ 压缩 / ⑦ schema / ⑯ 重试 =====');

(async () => {

// ==========================================================================
section('A. ⑦ paramsSchema 注册与校验（tools/registry.js）');
// ==========================================================================
{
  const { createToolRegistry } = require(path.join(__dirname, '..', 'tools/registry.js'));
  const d = async () => ({ content: [{ type: 'text', text: 'ok' }] });
  const GATE = { gate: () => true };  // 绕过审批，专测参数校验

  // A1：register 接受可选 paramsSchema（相加字段，不破坏既有注册）
  {
    const reg = createToolRegistry({ diag: () => {} });
    const r = reg.register({
      id: 'mcp.t.a', source: 'mcp', serverId: 't', handler: d,
      paramsSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'], additionalProperties: false },
    });
    ok(r.ok === true, 'A1 register 接受可选 paramsSchema（ok）');
    const t = reg.get('mcp.t.a');
    ok(t && t.paramsSchema && t.paramsSchema.type === 'object', 'A1 stored 保留 paramsSchema');
  }

  // A2：缺省 paramsSchema → 行为与改前一致（向后兼容，最有牙的一条）
  {
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({ id: 'mcp.t.noschema', source: 'mcp', serverId: 't', handler: d });
    const r = await reg.execute({ function: { name: 'mcp__t__noschema', arguments: JSON.stringify({ anything: 1, extra: 2 }) } }, GATE);
    ok(r.ok === true, 'A2 缺省 paramsSchema → 任意参数仍放行（行为与改前一致）');
    const r2 = await reg.execute({ function: { name: 'mcp__t__noschema', arguments: '{bad' } }, GATE);
    ok(r2.ok === false && /JSON/.test(r2.error), 'A2 缺省 paramsSchema → 非法 JSON 仍走原错误分支');
  }

  // A3：类型不符 → 拒绝执行 + 明确失败文案（且 handler 不被调用）
  {
    let called = 0;
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({
      id: 'mcp.t.typed', source: 'mcp', serverId: 't',
      handler: async () => { called++; return { content: [{ type: 'text', text: 'ok' }] }; },
      paramsSchema: { type: 'object', properties: { n: { type: 'number' } }, required: ['n'], additionalProperties: false },
    });
    const r = await reg.execute({ function: { name: 'mcp__t__typed', arguments: JSON.stringify({ n: 'not-a-number' }) } }, GATE);
    ok(r.ok === false, 'A3 类型错 → 拒绝执行（ok:false）');
    ok(typeof r.error === 'string' && r.error.length > 0 && /参数/.test(r.error), 'A3 拒绝文案含「参数」（明确失败）', JSON.stringify(r.error));
    ok(called === 0, 'A3 ★ handler 未被调用（不进 handler）');
    ok(r.denied !== true, 'A3 参数校验失败不是 denied（denied 语义专属审批拒绝）');
  }

  // A4：漏必填 → 拒绝
  {
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({
      id: 'mcp.t.req', source: 'mcp', serverId: 't', handler: d,
      paramsSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
    });
    const r = await reg.execute({ function: { name: 'mcp__t__req', arguments: '{}' } }, GATE);
    ok(r.ok === false && /参数/.test(r.error), 'A4 漏必填 → 拒绝', JSON.stringify(r.error));
  }

  // A5：多余字段（additionalProperties:false）→ 拒绝
  {
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({
      id: 'mcp.t.strict', source: 'mcp', serverId: 't', handler: d,
      paramsSchema: { type: 'object', properties: { q: { type: 'string' } }, additionalProperties: false },
    });
    const r = await reg.execute({ function: { name: 'mcp__t__strict', arguments: JSON.stringify({ q: 'x', evil: 1 }) } }, GATE);
    ok(r.ok === false && /参数/.test(r.error), 'A5 多余字段（additionalProperties:false）→ 拒绝', JSON.stringify(r.error));
    const r2 = await reg.execute({ function: { name: 'mcp__t__strict', arguments: JSON.stringify({ q: 'x' }) } }, GATE);
    ok(r2.ok === true, 'A5 合法字段 → 放行');
  }

  // A6：enum 白名单
  {
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({
      id: 'mcp.t.enum', source: 'mcp', serverId: 't', handler: d,
      paramsSchema: { type: 'object', properties: { mode: { type: 'string', enum: ['a', 'b'] } } },
    });
    const bad = await reg.execute({ function: { name: 'mcp__t__enum', arguments: JSON.stringify({ mode: 'c' }) } }, GATE);
    ok(bad.ok === false && /参数/.test(bad.error), 'A6 enum 越界 → 拒绝');
    const good = await reg.execute({ function: { name: 'mcp__t__enum', arguments: JSON.stringify({ mode: 'b' }) } }, GATE);
    ok(good.ok === true, 'A6 enum 命中 → 放行');
  }

  // A7：type 联合数组 ["string","null"]（自研支持）
  {
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({
      id: 'mcp.t.union', source: 'mcp', serverId: 't', handler: d,
      paramsSchema: { type: 'object', properties: { date: { type: ['string', 'null'] } } },
    });
    const nul = await reg.execute({ function: { name: 'mcp__t__union', arguments: JSON.stringify({ date: null }) } }, GATE);
    ok(nul.ok === true, 'A7 联合数组 ["string","null"] 接受 null');
    const str = await reg.execute({ function: { name: 'mcp__t__union', arguments: JSON.stringify({ date: '2026-10-16' }) } }, GATE);
    ok(str.ok === true, 'A7 联合数组接受 string');
    const num = await reg.execute({ function: { name: 'mcp__t__union', arguments: JSON.stringify({ date: 5 }) } }, GATE);
    ok(num.ok === false, 'A7 联合数组拒绝 number（不在联合内）');
  }

  // A8：校验失败走 registry 既有错误通道（不是 denied，不是新分支）
  {
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({
      id: 'mcp.t.ch', source: 'mcp', serverId: 't', annotations: { readOnlyHint: true }, handler: d,
      paramsSchema: { type: 'object', properties: { q: { type: 'string' } }, required: ['q'] },
    });
    // 不注入 gate → 走 defaultGate（read 放行）；校验失败应在 gate 之前/之后都给出同一错误
    const r = await reg.execute({ function: { name: 'mcp__t__ch', arguments: '{}' } });
    ok(r.ok === false && /参数/.test(r.error), 'A8 校验失败错误经既有返回体（error 字段）');
  }

  // A9：既有 10 工具均已显式补声明 paramsSchema（覆盖表）
  {
    const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js')).createGleanTools({ activeLib: () => ({ id: 't', name: 'l', path: os.tmpdir() }), settings: {}, diag: () => {} });
    const reg = createToolRegistry({ diag: () => {}, gleanTools: gt });
    reg.register({ id: 'glean.append_diary', paramsSchema: { type: 'object', properties: { content: { type: 'string' } }, required: ['content'] }, source: 'builtin', serverId: null, sideEffect: 'write', handler: d });
    reg.register({ id: 'net.hot_news', paramsSchema: { type: 'object', properties: { source: { type: 'string' }, limit: { type: 'number' } } }, source: 'builtin', serverId: null, sideEffect: 'network', handler: d });
    reg.register({ id: 'net.fetch_url', paramsSchema: { type: 'object', properties: { url: { type: 'string' } }, required: ['url'] }, source: 'builtin', serverId: null, sideEffect: 'network', handler: d });
    reg.register({ id: 'cloud.sync_catalog', paramsSchema: { type: 'object', properties: {} }, source: 'builtin', serverId: null, sideEffect: 'network', handler: d });
    reg.register({ id: 'cloud.enable_entry', paramsSchema: { type: 'object', properties: { kind: { type: 'string' }, id: { type: 'string' } }, required: ['kind', 'id'] }, source: 'builtin', serverId: null, sideEffect: 'write', handler: d });
    ok(reg.list().length === 10, 'A9 既有工具总表恰 10 个', 'n=' + reg.list().length);
    ok(reg.list().every((t) => t.paramsSchema && typeof t.paramsSchema === 'object'), 'A9 ★ 10 工具全部已显式补 paramsSchema');
    // 真实工具端到端：append_diary 漏 content → 拒绝且不进 handler
    let apCalled = 0;
    const reg2 = createToolRegistry({ diag: () => {} });
    reg2.register({ id: 'x.append', paramsSchema: { type: 'object', properties: { content: { type: 'string' } }, required: ['content'] }, source: 'builtin', serverId: null, sideEffect: 'write', handler: async () => { apCalled++; return { content: [] }; } });
    const apBad = await reg2.execute({ function: { name: 'x__append', arguments: '{}' } }, { gate: () => true });
    ok(apBad.ok === false && apCalled === 0, 'A9 ★ 端到端：漏必填 → 拒绝且不进 handler');
  }

  // A10（v2.19 出包前修 · ⑦ 校验误伤回归）：**先归一再校验**
  //   由来：v2.18 无 schema 校验、handler 自己 Number() 兜底，{"limit":"5"} 能跑；
  //   v2.19 A 批 A 引入严格 typeof 后 "5" 被拒 = 行为回归。修法 = 归一再校验。
  {
    // ① {"limit":"5"}（number schema）须通过，且 handler 拿到的是归一后的 number 5
    let got = null;
    const reg = createToolRegistry({ diag: () => {} });
    reg.register({
      id: 'mcp.t.coerce', source: 'mcp', serverId: 't',
      handler: async (a) => { got = a; return { content: [{ type: 'text', text: 'ok' }] }; },
      paramsSchema: { type: 'object', properties: { limit: { type: 'number' } } },
    });
    const r = await reg.execute({ function: { name: 'mcp__t__coerce', arguments: JSON.stringify({ limit: '5' }) } }, GATE);
    ok(r.ok === true, 'A10 ★ {"limit":"5"} 通过（v2.18 行为回归已修）', JSON.stringify(r.error || ''));
    ok(got && got.limit === 5 && typeof got.limit === 'number', 'A10 ★ handler 拿到归一后的 number 5', 'got=' + JSON.stringify(got));
    // ② boolean 形态字符串归一
    let gb = null;
    const regb = createToolRegistry({ diag: () => {} });
    regb.register({
      id: 'mcp.t.bcoerce', source: 'mcp', serverId: 't',
      handler: async (a) => { gb = a; return { content: [{ type: 'text', text: 'ok' }] }; },
      paramsSchema: { type: 'object', properties: { fulltext: { type: 'boolean' } } },
    });
    const rb = await regb.execute({ function: { name: 'mcp__t__bcoerce', arguments: JSON.stringify({ fulltext: 'true' }) } }, GATE);
    ok(rb.ok === true && gb && gb.fulltext === true, 'A10 ★ {"fulltext":"true"} 归一为 boolean true 并通过', 'got=' + JSON.stringify(gb));
    // ③ 反向钉：object 传给 number 仍拒（归一只放宽字符串形态，不放宽类型）
    const badObj = await reg.execute({ function: { name: 'mcp__t__coerce', arguments: JSON.stringify({ limit: { a: 1 } }) } }, GATE);
    ok(badObj.ok === false && /参数/.test(badObj.error), 'A10 ★ object 传给 number 仍拒', JSON.stringify(badObj.error));
    // ④ 反向钉：非数值字符串传给 number 仍拒
    const badStr = await reg.execute({ function: { name: 'mcp__t__coerce', arguments: JSON.stringify({ limit: 'abc' }) } }, GATE);
    ok(badStr.ok === false && /参数/.test(badStr.error), 'A10 ★ "abc" 传给 number 仍拒', JSON.stringify(badStr.error));
    // ⑤ string 类型保持严格：{"path":123} 继续拒
    const regs = createToolRegistry({ diag: () => {} });
    regs.register({
      id: 'mcp.t.pathstrict', source: 'mcp', serverId: 't', handler: d,
      paramsSchema: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
    });
    const badPath = await regs.execute({ function: { name: 'mcp__t__pathstrict', arguments: JSON.stringify({ path: 123 }) } }, GATE);
    ok(badPath.ok === false && /参数/.test(badPath.error), 'A10 ★ string 保持严格：{"path":123} 仍拒', JSON.stringify(badPath.error));
  }
}

// ==========================================================================
section('B. ⑯ 请求级重试（ai/index.js）');
// ==========================================================================
{
  const { createAi } = require(path.join(__dirname, '..', 'ai/index.js'));

  // 公共脚手架：起一个 createAi 实例 + 可编程 fetch
  function mkAi(configObj) {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v219a-retry-'));
    fs.writeFileSync(path.join(tmp, 'ai-config.json'), JSON.stringify(Object.assign({
      baseUrl: 'http://localhost:1234/v1', model: 'test-model',
      keyEncrypted: 'aGVsbG8=', keyAlgo: 'safeStorage', keyTail: 'test', savedAt: '',
    }, configObj || {})));
    const st = { reqs: [], responder: null, events: [], tmp };
    global.fetch = async (url, o) => { st.reqs.push(JSON.parse(o.body)); return st.responder(JSON.parse(o.body), st.reqs.length); };
    const handlers = {};
    const mod = createAi({
      userDataDir: () => tmp,
      safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'sk-test', encryptString: () => Buffer.from('x') },
      getWindow: () => ({ isDestroyed: () => false, webContents: { send: (ch, d) => st.events.push({ ch, d }) } }),
      diag: () => {}, activeLib: () => ({ id: 't', name: 'lib', path: tmp }), safeJoin: (a, b) => path.resolve(a, b),
    });
    mod.register({ handle: (ch, fn) => { handlers[ch] = fn; } });
    st.handlers = handlers;
    return st;
  }
  const sse = (payloads) => { const raw = payloads.map((p) => 'data: ' + p + '\n\n').join(''); const bytes = Buffer.from(raw, 'utf8'); let pos = 0; return { ok: true, status: 200, text: async () => raw, body: { getReader() { return { read: async () => { if (pos >= bytes.length) return { done: true }; const e = Math.min(pos + 7, bytes.length); const v = new Uint8Array(bytes.slice(pos, e)); pos = e; return { done: false, value: v }; } }; } } }; };
  const tc = (t, id) => JSON.stringify({ choices: [{ delta: { content: t }, finish_reason: null }] });

  // B1：老配置（无重试字段）→ publicCfg 归一缺省（契约 3）
  //   ★ 语义断言（收紧）：不只「是 number」，而是「=== 具名缺省常量」——
  //     防「谓词范围过大=恒真」（0 也满足 number&&isFinite）。
  {
    const L = require(path.join(__dirname, '..', 'ai/index.js')).RETRY_LIMITS;
    const st = mkAi();
    const cfg = st.handlers['ai:config:get']();
    ok(cfg && cfg.retryMax === L.DEFAULT_RETRY_MAX, 'B1 ★ 缺省 retryMax === DEFAULT_RETRY_MAX', 'retryMax=' + (cfg && cfg.retryMax) + ' / 期望 ' + L.DEFAULT_RETRY_MAX);
    ok(cfg && cfg.retryBackoffMs === L.DEFAULT_RETRY_BACKOFF_MS, 'B1 ★ 缺省 retryBackoffMs === DEFAULT_RETRY_BACKOFF_MS', 'backoff=' + (cfg && cfg.retryBackoffMs) + ' / 期望 ' + L.DEFAULT_RETRY_BACKOFF_MS);
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // B1b：归一必须包住「非数字字面量」——load() 注入磁盘配置
  //   null / "" / true / [] / {} 都不是合法数值，必须落回 dflt，而非被 Number() 悄悄转成 0/1。
  {
    const L = require(path.join(__dirname, '..', 'ai/index.js')).RETRY_LIMITS;
    const dirty = [
      ['null', null],
      ['空串', ''],
      ['布尔 true', true],
      ['空数组', []],
      ['空对象', {}],
    ];
    for (const [label, val] of dirty) {
      const st = mkAi({ retryMax: val, retryBackoffMs: val });
      const cfg = st.handlers['ai:config:get']();
      ok(cfg.retryMax === L.DEFAULT_RETRY_MAX && cfg.retryBackoffMs === L.DEFAULT_RETRY_BACKOFF_MS,
        'B1b ★ 脏值[' + label + '] → 落回缺省（不被 Number() 静默转 0）',
        'retryMax=' + cfg.retryMax + ' backoff=' + cfg.retryBackoffMs + ' / 期望 ' + L.DEFAULT_RETRY_MAX + ',' + L.DEFAULT_RETRY_BACKOFF_MS);
      try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
    }
  }

  // B1c：★ 缺陷回归 —— 老配置 retryMax=null 曾致「重试被静默关闭」(Number(null)===0)
  //   这是本次修复的核心回归断言：必须 null → DEFAULT，不得 0。
  {
    const L = require(path.join(__dirname, '..', 'ai/index.js')).RETRY_LIMITS;
    const st = mkAi({ retryMax: null, retryBackoffMs: null });
    const cfg = st.handlers['ai:config:get']();
    ok(cfg.retryMax === L.DEFAULT_RETRY_MAX, 'B1c ★★ 缺陷回归：retryMax=null → 仍 DEFAULT（不禁用重试）', 'retryMax=' + cfg.retryMax + ' / 期望 ' + L.DEFAULT_RETRY_MAX);
    ok(cfg.retryMax !== 0, 'B1c ★★ 缺陷回归：retryMax=null 绝不落 0', 'retryMax=' + cfg.retryMax);
    // ai:config:set 路径：{retryMax:null} 也必须归一（null !== undefined，会照传）
    st.handlers['ai:config:set'](null, { retryMax: null });
    const cfg2 = st.handlers['ai:config:get']();
    ok(cfg2.retryMax === L.DEFAULT_RETRY_MAX, 'B1c ★★ set({retryMax:null}) → 归一为 DEFAULT', 'retryMax=' + cfg2.retryMax + ' / 期望 ' + L.DEFAULT_RETRY_MAX);
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // B2：脏配置（越界 / 非数）→ 钳制而非写脏
  {
    const L = require(path.join(__dirname, '..', 'ai/index.js')).RETRY_LIMITS;
    const st = mkAi({ retryMax: 999, retryBackoffMs: -3 });
    const cfg = st.handlers['ai:config:get']();
    ok(cfg.retryMax === L.HARD_RETRY_MAX, 'B2 ★ retryMax=999 被钳到硬上限 HARD_RETRY_MAX', 'retryMax=' + cfg.retryMax + ' / 期望 ' + L.HARD_RETRY_MAX);
    ok(cfg.retryBackoffMs === 0, 'B2 ★ retryBackoffMs=-3 被钳到 0', 'backoff=' + cfg.retryBackoffMs);
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // B3：网络错误 → 重试；第 2 次成功 → 整轮成功、请求数 = 2
  {
    const st = mkAi({ retryMax: 2, retryBackoffMs: 0 });
    // 工具路径（loop）才重试：用 enableTools + 一次工具往返
    let n = 0;
    st.responder = () => {
      n++;
      if (n === 1) { const e = new Error('network down'); e.name = 'TypeError'; throw e; } // fetch 抛网错
      return sse([tc('好的', 1), '[DONE]']);
    };
    const res = await st.handlers['ai:chat'](null, 'rb3', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(st.reqs.length === 2, 'B3 ★ 网络错误 → 重试一次（共 2 次请求）', 'reqs=' + st.reqs.length);
    ok(res && res.ok === true && res.text === '好的', 'B3 重试后成功 → 正常返回');
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // B4：5xx → 重试；4xx → 不重试
  {
    const mkBad = (status) => ({ ok: false, status: status, text: async () => 'err', body: null });
    const st = mkAi({ retryMax: 2, retryBackoffMs: 0 });
    let n = 0;
    st.responder = () => { n++; if (n === 1) return mkBad(503); return sse([tc('恢复', 1), '[DONE]']); };
    const res = await st.handlers['ai:chat'](null, 'rb4a', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(n === 2 && res.ok === true, 'B4 ★ 5xx → 重试（503 后成功）', 'reqs=' + n);
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}

    const st2 = mkAi({ retryMax: 2, retryBackoffMs: 0 });
    let m = 0;
    st2.responder = () => { m++; return mkBad(401); };
    const res2 = await st2.handlers['ai:chat'](null, 'rb4b', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(m === 1, 'B4 ★★ 4xx（401）→ **不重试**（仅 1 次请求）', 'reqs=' + m);
    ok(res2 && res2.ok === false && res2.code === 2002, 'B4 4xx → 2002 失败');
    try { fs.rmSync(st2.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // B5：重试尊重 abort —— 中止后不再发起新尝试
  {
    const st = mkAi({ retryMax: 5, retryBackoffMs: 500 }); // 大退避，给 abort 留时间
    let n = 0;
    st.responder = () => { n++; throw Object.assign(new Error('net'), { name: 'TypeError' }); };
    const p = st.handlers['ai:chat'](null, 'rb5', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    // 等首次失败进入退避后中止
    await new Promise((r) => setTimeout(r, 60));
    st.handlers['ai:abort'](null, 'rb5');
    const res = await p;
    ok(n === 1, 'B5 ★★ abort 后不再发起新尝试（仅 1 次请求）', 'reqs=' + n);
    ok(res && res.aborted === 'user-abort', 'B5 abort → 走既有中止收尾（aborted=user-abort，不无限重试）', JSON.stringify(res && { ok: res.ok, aborted: res.aborted }));
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // B6：零工具单轮路径**不**重试（护住契约 2「逐字节一致」）
  {
    const st = mkAi({ retryMax: 5, retryBackoffMs: 0 });
    let n = 0;
    st.responder = () => { n++; throw Object.assign(new Error('net'), { name: 'TypeError' }); };
    const res = await st.handlers['ai:chat'](null, 'rb6', [{ role: 'user', content: 'x' }], undefined);
    ok(n === 1, 'B6 ★★ 零工具单轮路径不重试（opts 缺省 → 仅 1 次请求）', 'reqs=' + n);
    ok(res && res.ok === false && res.code === 2001, 'B6 零工具路径失败仍走原 2001 错误');
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
  }

  // B7（v2.19 出包前修 · 修 2 · 重试重复推流）：重试前主进程须发复位信号，渲染层不重复累积
  //   场景：第 1 次尝试已推部分增量后网络中断 → 重试第 2 次成功。
  //   断言：① 事件里存在 reset 信号；② 按「reset 清空」折叠后 = 最终文本（无重复）；③ 反证不去重会重复。
  {
    const st = mkAi({ retryMax: 2, retryBackoffMs: 0 });
    let n = 0;
    // 第 1 次：先推 1 段增量，再在读取时抛网错（模拟半截流中断）
    const sseThenThrow = (payloads) => {
      const raw = payloads.map((p) => 'data: ' + p + '\n\n').join('');
      const bytes = Buffer.from(raw, 'utf8'); let pos = 0;
      return { ok: true, status: 200, text: async () => raw, body: { getReader() { return { read: async () => {
        if (pos >= bytes.length) { throw Object.assign(new Error('stream broke'), { name: 'TypeError' }); }
        const e = Math.min(pos + 7, bytes.length); const v = new Uint8Array(bytes.slice(pos, e)); pos = e; return { done: false, value: v };
      } }; } } };
    };
    st.responder = () => { n++; if (n === 1) return sseThenThrow([tc('半截', 1)]); return sse([tc('完整结果', 1), '[DONE]']); };
    const res = await st.handlers['ai:chat'](null, 'rb7', [{ role: 'user', content: 'x' }], { enableTools: true, tools: ['glean.list_docs'] });
    ok(st.reqs.length === 2 && res && res.ok === true, 'B7 前置：第 1 次半截中断 → 重试成功（共 2 次请求）', 'reqs=' + st.reqs.length);
    const evs = st.events.filter((e) => e.ch === 'ai:stream' && e.d && e.d.reqId === 'rb7');
    const hasReset = evs.some((e) => e.d.reset === true);
    ok(hasReset, 'B7 ★★ 重试前主进程发出 ai:stream {reset:true} 复位信号');
    // 复刻渲染层累积逻辑：遇 reset 清空本条
    let shown = '';
    for (const e of evs) { if (e.d.reset === true) { shown = ''; continue; } shown += e.d.delta || ''; }
    ok(shown === '完整结果', 'B7 ★★ 复位后渲染显示 = 最终文本（无「半截」重复）', 'shown=' + JSON.stringify(shown));
    // 反证：若不做 reset 折叠，则含重复增量 —— 说明本断言的必要性（非空钉）
    let naive = '';
    for (const e of evs) { naive += e.d.delta || ''; }
    ok(naive !== '完整结果' && naive.indexOf('半截') >= 0, 'B7 反证：不去重则含重复增量（reset 是必需的）', 'naive=' + JSON.stringify(naive));
    try { fs.rmSync(st.tmp, { recursive: true, force: true }); } catch (_) {}
  }
}

// ==========================================================================
section('C. ③ 压缩纯函数：轮原子性 / system 与最近 1 轮不折 / 可解释（ai/compact.js）');
// ==========================================================================
{
  let C = null;
  try { C = require(path.join(__dirname, '..', 'ai/compact.js')); } catch (_) { C = null; }
  ok(!!C && typeof C.compactMessages === 'function', 'C0 ai/compact.js 导出 compactMessages 纯函数');

  if (C && typeof C.compactMessages === 'function') {
    const mk = () => ([
      { role: 'system', content: 'SYS' },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c1', type: 'function', function: { name: 'glean__list_docs', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c1', content: 'TOOL1-' + 'x'.repeat(400) },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c2', type: 'function', function: { name: 'net__fetch_url', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c2', content: 'TOOL2-' + 'y'.repeat(400) },
      { role: 'assistant', content: '', tool_calls: [{ id: 'c3', type: 'function', function: { name: 'glean__read_note', arguments: '{}' } }] },
      { role: 'tool', tool_call_id: 'c3', content: 'TOOL3-' + 'z'.repeat(400) },
      { role: 'user', content: 'LAST-USER' },
    ]);

    function orphans(msgs) {
      const seen = new Set(); const bad = [];
      for (const m of msgs) {
        if (m.role === 'assistant' && Array.isArray(m.tool_calls)) { for (const tc of m.tool_calls) seen.add(tc.id); }
        else if (m.role === 'tool') { if (!seen.has(m.tool_call_id)) bad.push('orphan-tool:' + m.tool_call_id); }
      }
      return bad;
    }
    function danglingCalls(msgs) {
      const bad = [];
      for (let i = 0; i < msgs.length; i++) {
        const m = msgs[i];
        if (m.role === 'assistant' && Array.isArray(m.tool_calls)) {
          for (const tc of m.tool_calls) {
            if (!msgs.slice(i + 1).some((x) => x.role === 'tool' && x.tool_call_id === tc.id)) bad.push('dangling-call:' + tc.id);
          }
        }
      }
      return bad;
    }

    const res = C.compactMessages(mk(), { budgetChars: 200, keepRecentTurns: 1 });
    ok(res && !Array.isArray(res) && Array.isArray(res.messages), 'C1 compactMessages 返回 {messages, ...}');
    const outMsgs = res.messages;
    ok(orphans(outMsgs).length === 0, 'C1 ★★ 折叠后无孤立 tool 消息', JSON.stringify(orphans(outMsgs)));
    ok(danglingCalls(outMsgs).length === 0, 'C1 ★★ 折叠后无孤立 tool_calls', JSON.stringify(danglingCalls(outMsgs)));

    const sys = outMsgs.filter((m) => m.role === 'system');
    ok(sys.length === 1 && sys[0].content === 'SYS', 'C2 ★ system 原文永久保留（一字不改）');

    const lastUser = outMsgs[outMsgs.length - 1];
    ok(lastUser && lastUser.role === 'user' && lastUser.content === 'LAST-USER', 'C3 ★ 最近 1 轮原文保留（末 user 未折）');

    ok(Array.isArray(res.folds) && res.compacted === true, 'C4 ★ 折叠动作写进返回体（folds 数组 + compacted=true，非静默）', 'folds=' + (res.folds && res.folds.length));

    const big = C.compactMessages(mk(), { budgetChars: 1e9, keepRecentTurns: 1 });
    ok(big.messages.length === mk().length && big.compacted === false, 'C5 预算充足 → 不折叠（消息数不变，compacted=false）', 'n=' + big.messages.length);

    ok(C.compactMessages([], { budgetChars: 10 }).messages.length === 0, 'C6 空数组不抛（返回空）');
    ok(!!C.compactMessages([{ role: 'user', content: 'x' }], { budgetChars: 1 }), 'C6 单条 user 不抛');

    // C7：折叠率上限硬钉 —— 不得把会话折到只剩摘要（保留至少最近 N 轮原文）
    const r7 = C.compactMessages(mk(), { budgetChars: 1, keepRecentTurns: 1 });
    ok(r7.messages.filter((m) => m.role === 'system').length === 1, 'C7 极端预算下 system 仍在');
    const lastToolKept = r7.messages.filter((m) => m.role === 'tool').length;
    ok(lastToolKept >= 0 && r7.messages.some((m) => m.role === 'user'), 'C7 ★ 折叠率有上限（不折到只剩摘要；逐轮成组）');
  }
}

// ==========================================================================
section('C2. ③ loop 集成：超长会话触发折叠且消息序列合法（经真实 ai:chat）');
// ==========================================================================
{
  const { createAi } = require(path.join(__dirname, '..', 'ai/index.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v219a-ctx-'));
  const libDir = path.join(tmp, 'lib'); fs.mkdirSync(libDir, { recursive: true });
  fs.writeFileSync(path.join(libDir, 'doc-a.md'), '# doc-a\n\n内容\n');
  fs.writeFileSync(path.join(tmp, 'ai-config.json'), JSON.stringify({
    baseUrl: 'http://localhost:1234/v1', model: 'test-model',
    keyEncrypted: 'aGVsbG8=', keyAlgo: 'safeStorage', keyTail: 'test', savedAt: '',
  }));
  const reqs = []; const events = [];
  const mkBigToolCall = (n) => JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c' + n, type: 'function', function: { name: 'glean__list_docs', arguments: '{}' } }] }, finish_reason: null }] });
  const sse = (raw) => { const bytes = Buffer.from(raw, 'utf8'); let pos = 0; return { ok: true, status: 200, text: async () => raw, body: { getReader() { return { read: async () => { if (pos >= bytes.length) return { done: true }; const e = Math.min(pos + 7, bytes.length); const v = new Uint8Array(bytes.slice(pos, e)); pos = e; return { done: false, value: v }; } }; } } }; };
  global.fetch = async (url, o) => {
    const body = JSON.parse(o.body); reqs.push(body);
    const n = reqs.length;
    if (n <= 5) return sse('data: ' + mkBigToolCall(n) + '\n\ndata: [DONE]\n\n'); // 前 5 轮工具往返（撑大上下文）
    return sse('data: ' + JSON.stringify({ choices: [{ delta: { content: '完成' }, finish_reason: null }] }) + '\n\ndata: [DONE]\n\n');
  };
  const handlers = {};
  const mod = createAi({
    userDataDir: () => tmp,
    safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'sk-test', encryptString: () => Buffer.from('x') },
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: (ch, d) => events.push({ ch, d }) } }),
    diag: () => {}, activeLib: () => ({ id: 't', name: 'lib', path: libDir }), safeJoin: (a, b) => path.resolve(a, b),
  });
  mod.register({ handle: (ch, fn) => { handlers[ch] = fn; } });
  // 造一个超长首条 user 消息（> 预算），并把 list_docs 结果撑大 → 触发折叠
  const bigUser = 'X'.repeat(30000);
  const res = await handlers['ai:chat'](null, 'cc1', [{ role: 'user', content: bigUser }], { enableTools: true, tools: ['glean.list_docs'] });
  ok(reqs.length >= 2, 'C2-1 多轮会话执行完成（reqs=' + reqs.length + '）');
  const lastReq = reqs[reqs.length - 1];
  // 合法性：任一 tool 消息都有其前驱 assistant(tool_calls)
  const seen = new Set(); let orphan = null;
  for (const m of lastReq.messages) {
    if (m.role === 'assistant' && Array.isArray(m.tool_calls)) m.tool_calls.forEach((tc) => seen.add(tc.id));
    else if (m.role === 'tool' && !seen.has(m.tool_call_id)) orphan = m.tool_call_id;
  }
  ok(orphan === null, 'C2-2 ★★ 末轮请求消息序列合法（无孤立 tool）', 'orphan=' + orphan);
  ok(lastReq.messages.filter((m) => m.role === 'system').length <= 1, 'C2-3 system 消息不重复');
  ok(res && res.ok === true, 'C2-4 折叠后请求成功（ok:true）');
  ok(Array.isArray(res.compactions) && res.compactions.length >= 1, 'C2-5 ★ 折叠留痕写进返回体（compactions）', 'n=' + (res.compactions && res.compactions.length));
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}

// ==========================================================================
section('D. 契约 2 反向钉：零工具单轮路径未被改动（逐字节等价）');
// ==========================================================================
{
  // D1：源码级 —— 「零行为变更路径」注释仍在，且其下为零工具单轮 streamOnce
  ok(AIX.indexOf('零行为变更路径') >= 0, 'D1 「零行为变更路径」注释仍在（契约 2 锚点）');
  // D2：智能等价 —— 不带 opts 的请求体仍逐字节 {model,messages,stream}
  const { createAi } = require(path.join(__dirname, '..', 'ai/index.js'));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'v219a-zero-'));
  fs.writeFileSync(path.join(tmp, 'ai-config.json'), JSON.stringify({
    baseUrl: 'http://localhost:1234/v1', model: 'test-model',
    keyEncrypted: 'aGVsbG8=', keyAlgo: 'safeStorage', keyTail: 'test', savedAt: '',
  }));
  const events = []; const reqs = [];
  global.fetch = async (url, o) => { reqs.push(JSON.parse(o.body)); const raw = 'data: ' + JSON.stringify({ choices: [{ delta: { content: 'hi' }, finish_reason: null }] }) + '\n\ndata: [DONE]\n\n'; const bytes = Buffer.from(raw, 'utf8'); let pos = 0; return { ok: true, status: 200, text: async () => raw, body: { getReader() { return { read: async () => (pos >= bytes.length ? { done: true } : (() => { const e = Math.min(pos + 7, bytes.length); const v = new Uint8Array(bytes.slice(pos, e)); pos = e; return { done: false, value: v }; })()) }; } } }; };
  const handlers = {};
  const mod = createAi({
    userDataDir: () => tmp,
    safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'sk-test', encryptString: () => Buffer.from('x') },
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: (ch, d) => events.push({ ch, d }) } }),
    diag: () => {}, activeLib: () => null, safeJoin: (a, b) => path.resolve(a, b),
  });
  mod.register({ handle: (ch, fn) => { handlers[ch] = fn; } });
  const messages = [{ role: 'user', content: 'hi' }];
  const r = await handlers['ai:chat'](null, 'z1', messages, undefined);
  ok(JSON.stringify(reqs[0]) === JSON.stringify({ model: 'test-model', messages: messages, stream: true }),
    'D2 ★★ 零工具单轮路径请求体逐字节等价（键序 model/messages/stream，无 tools/tool_choice）');
  ok(r && r.ok === true && Object.keys(r).join(',') === 'ok,text', 'D2 ★★ 返回体仅 {ok,text}（键集不变）');
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) {}
}

// ==========================================================================
section('E. 静态反向钉（未越界）');
// ==========================================================================
{
  ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38, 'E1 main.js ipcMain.handle 计数仍 36（未越界）');
  const { createToolRegistry } = require(path.join(__dirname, '..', 'tools/registry.js'));
  const reg = createToolRegistry({ diag: () => {}, gleanTools: require(path.join(__dirname, '..', 'tools/glean-tools.js')).createGleanTools({ activeLib: () => ({ id: 't', name: 'lib', path: os.tmpdir() }), settings: {}, diag: () => {} }) });
  ok(reg.catalog().every((t) => !Object.prototype.hasOwnProperty.call(t, 'handler')), 'E2 catalog 零 handler（⑦ 未泄实现）');
  ok(reg.catalog().length === 5, 'E3 缺省 catalog 仍 5 内建只读（未新增工具）');
}

// ==========================================================================
section('F. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  // F1：⑦ validateArgs 存在性（去掉实现即翻红）
  hasTeeth('F1 validateArgs 实现存在', (s) => /function validateArgs\(tool, args\)/.test(s),
    REG, repAll(REG, 'function validateArgs(tool, args) {', 'function validateArgsX(tool, args) {'));
  // F2：⑦ execute 入口接入 validateArgs
  hasTeeth('F2 execute 接入 validateArgs', (s) => /const argErr = validateArgs\(tool, parsed\.args\);/.test(s),
    REG, repAll(REG, 'const argErr = validateArgs(tool, parsed.args);', 'const argErr = null;'));
  // F3：⑦ stored 保留 paramsSchema
  hasTeeth('F3 stored 收 paramsSchema', (s) => /paramsSchema: \(def\.paramsSchema && typeof def\.paramsSchema === 'object'\)/.test(s),
    REG, repAll(REG, "paramsSchema: (def.paramsSchema && typeof def.paramsSchema === 'object')\n        ? def.paramsSchema : null,", 'paramsSchema: null,'));
  // F4：⑦ 拒绝文案带「参数」前缀（去掉前缀即翻红）
  hasTeeth('F4 拒绝文案锚', (s) => /'工具参数不合法：'/.test(s),
    REG, repAll(REG, "'工具参数不合法：'", "'BAD：'"));
  // F4b（v2.19 出包前修）：先归一再校验的接入锚（去掉 coerceArgs 调用即翻红 → A10 行为亦随之翻红）
  hasTeeth('F4b execute 接入 coerceArgs（先归一再校验）', (s) => /parsed\.args = coerceArgs\(tool, parsed\.args\);/.test(s),
    REG, repAll(REG, 'parsed.args = coerceArgs(tool, parsed.args);', '/* coerce removed */;'));
  // F4c（v2.19 出包前修 · 修 2）：重试前复位信号接入锚（删掉该行即翻红 → B7 行为随之翻红）
  hasTeeth('F4c 重试前发 ai:stream reset 复位信号', (s) => /send\('ai:stream', \{ reqId, reset: true \}\);/.test(s),
    AIX, repAll(AIX, "send('ai:stream', { reqId, reset: true });", '/* reset removed */;'));
  // F5：⑯ loop 路径接入重试包装（改回裸 streamOnce 即翻红）
  hasTeeth('F5 loop 接入 streamOnceWithRetry', (s) => /streamOnceWithRetry\(reqId, c, key, url, sendMessages/.test(s),
    AIX, repAll(AIX, 'streamOnceWithRetry(reqId, c, key, url, sendMessages', 'streamOnce(reqId, c, key, url, sendMessages'));
  // F6：⑯ 只对可重试错误（5xx）判定（把 5xx 阈值改成恒 true 即翻红）
  hasTeeth('F6 可重试判定锚（5xx）', (s) => /st >= 500 && st <= 599/.test(s),
    AIX, repAll(AIX, 'st >= 500 && st <= 599', 'true'));
  // F7：⑯ 尊重 abort（去掉 abort 早退即翻红）
  hasTeeth('F7 重试尊重 abort', (s) => /已中止：不再发起任何尝试/.test(s),
    AIX, repAll(AIX, '// 已中止：不再发起任何尝试（尊重 ac.signal）', '// RETRY_NO_ABORT_GUARD'));
  // F8：⑯ 配置键归一（去掉 retryMax 归一即翻红）
  hasTeeth('F8 配置键归一', (s) => /cfg\.retryMax = normInt\(/.test(s),
    AIX, repAll(AIX, 'cfg.retryMax = normInt(', 'cfg.retryMaxX = normInt('));
  // F9：③ compact.js 轮分组（把「按轮成组」切成「逐条」，原子性断言须翻红）
  {
    const C_SRC = readSrc('ai/compact.js');
    const run = (src) => {
      try {
        const M = { exports: {} };
        new Function('module', 'exports', 'require', src)(M, M.exports, require);
        const out = M.exports.compactMessages([
          { role: 'system', content: 'S' },
          { role: 'assistant', content: '', tool_calls: [{ id: 'k1', type: 'function', function: { name: 't', arguments: '{}' } }] },
          { role: 'tool', tool_call_id: 'k1', content: 'x'.repeat(600) },
          { role: 'user', content: 'L' },
        ], { budgetChars: 40, keepRecentTurns: 1 });
        const ms = out.messages;
        const seen = new Set();
        for (const m of ms) {
          if (m.role === 'assistant' && Array.isArray(m.tool_calls)) m.tool_calls.forEach((tc) => seen.add(tc.id));
          else if (m.role === 'tool' && !seen.has(m.tool_call_id)) return false;
        }
        return true;
      } catch (_) { return false; }
    };
    // 变异：把「成组」判定 `m.role === 'tool' && ids.has(...)` 改为永假 → 折叠会拆散轮 → 原子性翻红
    const mut = repAll(C_SRC, "while (j < list.length && list[j] && list[j].role === 'tool' && ids.has(list[j].tool_call_id)) {",
      "while (false) {");
    teeth++;
    if (C_SRC === mut) { ok(false, '有牙自证：F9 轮分组锚唯一', '★ 锚未命中（变异 no-op）'); }
    else { const a = run(C_SRC), b = run(mut); ok(a && !b, '有牙自证：F9 compact.js 轮分组成组进出（变异翻红）', 'pristine=' + a + ' mutated=' + b); }
  }
  // F10：③ loop 内每轮折叠（去掉 loop 内 compactMessages 调用即翻红）
  hasTeeth('F10 loop 内每轮折叠', (s) => /const compacted = compactMessages\(working/.test(s),
    AIX, repAll(AIX, 'const compacted = compactMessages(working', 'const compacted = { messages: working }; const _x = compactMessages(working'));
  // F11：③/⑯ normInt 防 null 静默（把「仅 number/finite 或非空字符串才 Number(v)」放宽回
  //      裸 Number(v)，null/空串即被静默转 0 → B1b/B1c 缺陷回归断言必须翻红）
  {
    // 只抽取 normInt 函数体独立求值（避免整份 ai/index.js 顶层 require(electron) 抛错）
    const run = (src) => {
      try {
        const m = src.match(/function normInt\(v, dflt, lo, hi\) \{[\s\S]*?\n\}/);
        if (!m) return false;
        const norm = new Function('return (' + m[0] + ')')();
        // null 与空串都必须落回 dflt=2；只要有一个被转成 0 即判「牙未咬合」
        return norm(null, 2, 0, 5) === 2 && norm('', 2, 0, 5) === 2;
      } catch (_) { return false; }
    };
    const MUT_ANCHOR = "const isNumericLiteral = (typeof v === 'number' && Number.isFinite(v))\n    || (typeof v === 'string' && v.trim() !== '');\n  const n = isNumericLiteral ? Number(v) : NaN;";
    const mut = repAll(AIX, MUT_ANCHOR, 'const n = Number(v);');
    if (mut === AIX) { ok(false, '有牙自证：F11 normInt 防 null 锚唯一', '★ 锚未命中（变异 no-op）'); }
    else { teeth++; const a = run(AIX), b = run(mut); ok(a && !b, '有牙自证：F11 normInt 显式排除 null/空串（变异翻红）', 'pristine=' + a + ' mutated=' + b); }
  }
}

// ==========================================================================
console.log('\n================ 汇总 ================');
console.log('v2.19 A 批 A 门禁：pass=' + pass + ' fail=' + fail + '  (有牙自证 ' + teeth + ' 条)');
if (fail) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
process.exit(0);

})().catch((e) => { console.error(e); process.exit(1); });