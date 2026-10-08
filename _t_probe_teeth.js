/* v2.13 M1.4/M1.5 自检通道「有牙」测试
   目的：
   1) 用 mock child 对拍 probe 的核心逻辑（真实 \n 分帧 / 每步超时 / 四路径收尾）
   2) 用真实 spawn 跑一次被测 server，端到端证明 --glean-mcp 无头入口可用
   运行（两种都行）：
     node _t_probe_teeth.js
     env -u ELECTRON_RUN_AS_NODE ELECTRON_RUN_AS_NODE=1 node_modules/electron/dist/electron.exe _t_probe_teeth.js
   注：组 5 为硬断言。M1.5 补丁（两态统一下发 [appPathOf(), '--glean-mcp']）之前此处曾用条件断言 SKIP 放行，
       补丁落地后已改为硬断言——若有人回退该补丁，本组必须 FAIL 而非静默跳过。
*/
'use strict';
const cp = require('child_process');
const { EventEmitter } = require('events');
const path = require('path');
const fs = require('fs');

let pass = 0, fail = 0;
const ok = (c, l) => { if (c) { pass++; console.log('  \u2713 ' + l); } else { fail++; console.log('  \u2717 ' + l); } };

// ---- 打桩：probe 在模块顶层 destructure 了 spawn/execFile，必须在 require 前替换 ----
const origSpawn = cp.spawn, origExecFile = cp.execFile;
let mockSpawn = null;
const kills = [];           // 记录 killChild 发起的 taskkill 参数（证明「收尾」真的发生）
let lastChild = null;
cp.spawn = function (...a) { return mockSpawn ? mockSpawn(...a) : origSpawn.apply(cp, a); };
cp.execFile = function (...a) { if (mockSpawn) { kills.push(a[1]); return { on: () => {}, unref: () => {} }; } return origExecFile.apply(cp, a); };

// ---- 捕获 IPC handler ----
const H = {};
const fakeIpc = { handle: (ch, fn) => { H[ch] = fn; }, on: () => {} };
const ai = require('./ai/index.js');
ai.createAi({
  userDataDir: () => path.join(require('os').tmpdir(), 'probe-teeth-ud'),
  safeStorage: { isEncryptionAvailable: () => false },
  getWindow: () => null,
  diag: () => {},
  activeLib: () => null,
  safeJoin: (a, b) => path.join(a, b),
  dialog: {},
  settings: {},
  saveSettings: () => {},
  ensureMcpShim: () => ({ ok: false, code: 'dev-mode' }),
  mcpShimPath: () => 'X:\\glean-mcp.cmd',
}).register(fakeIpc);

const probe = H['ai:mcp:server:probe'];
if (!probe) { console.log('未注册 ai:mcp:server:probe'); process.exit(1); }

const TOOLS6 = ['list_docs', 'search_notes', 'read_note', 'recent_notes', 'list_diary', 'append_diary'].map((n) => ({ name: n, description: n }));

function mkChild() {
  const c = new EventEmitter();
  c.pid = 90000 + Math.floor(Math.random() * 9999);
  c.stdout = new EventEmitter(); c.stdout.setEncoding = () => {}; c.stdout.pause = () => {};
  c.stderr = new EventEmitter(); c.stderr.setEncoding = () => {}; c.stderr.pause = () => {};
  c.stdin = new EventEmitter(); c.stdin.end = () => {}; c.stdin.write = () => true;
  c.kill = () => { c.killed = true; };
  return c;
}
function serverChild(onReq) {
  const c = mkChild();
  c.stdin.write = (s) => {
    String(s).split('\n').filter(Boolean).forEach((line) => {
      let m; try { m = JSON.parse(line); } catch { return; }
      setTimeout(() => onReq(m, (out) => c.stdout.emit('data', out)), 5);
    });
    return true;
  };
  return c;
}
const rz = (id, result) => JSON.stringify({ jsonrpc: '2.0', id, result });
const stepsOf = (r, name) => (r.steps || []).find((s) => s.name === name) || {};

(async () => {
  console.log('\n=== 1) mock child：正常握手（逐帧对齐）===');
  mockSpawn = () => {
    const c = serverChild((m, emit) => {
      if (m.method === 'initialize') emit(rz(1, { protocolVersion: '2024-11-05', serverInfo: { name: 'glean', version: '9.9.9' } }) + '\n');
      else if (m.method === 'tools/list') emit(rz(2, { tools: TOOLS6 }) + '\n');
    });
    lastChild = c; return c;
  };
  let r = await probe({});
  ok(r.ok === true, 'ok=true（' + JSON.stringify(r.error) + '）');
  ok(r.tools.length === 6, 'tools 数组长度=6（实际 ' + r.tools.length + '）');
  ok(stepsOf(r, 'initialize').ok === true, 'step initialize ok=true');
  ok(stepsOf(r, 'tools/list').ok === true, 'step tools/list ok=true');
  ok(r.protocolVersion === '2024-11-05', 'protocolVersion 回传正确（' + r.protocolVersion + '）');
  ok(kills.some((a) => a && a.includes(String(lastChild.pid))), '成功路径也收尾（taskkill pid=' + lastChild.pid + '，不留孤儿）');

  console.log('\n=== 2) mock child：分帧折磨（半条跨 chunk + 一行两条 + 通知帧）===');
  mockSpawn = () => serverChild((m, emit) => {
    if (m.method === 'initialize') {
      const s = rz(1, { protocolVersion: '2024-11-05', serverInfo: { name: 'glean', version: '9.9.9' } }) + '\n';
      emit(s.slice(0, 20));            // 半个 JSON 先到
      setTimeout(() => emit(s.slice(20)), 10); // 后半条后到
    } else if (m.method === 'tools/list') {
      emit(JSON.stringify({ jsonrpc: '2.0', method: 'notifications/x', params: {} }) + '\n' + rz(2, { tools: TOOLS6 }) + '\n'); // 一行两条
    }
  });
  r = await probe({});
  ok(r.ok === true, '半条/粘连/通知帧仍能正确解析 → ok=true（' + JSON.stringify(r.error) + '）');
  ok(r.tools.length === 6, 'tools 数组长度=6（实际 ' + r.tools.length + '）');

  console.log('\n=== 3) mock child：启动即非零退出 + stderr ===');
  mockSpawn = () => {
    const c = mkChild(); lastChild = c;
    setTimeout(() => { c.stderr.emit('data', 'boom: app is undefined\n'); c.emit('exit', 1); }, 30);
    return c;
  };
  r = await probe({});
  ok(r.ok === false, '提前退出 → ok=false');
  ok(stepsOf(r, 'initialize').ok === false, 'step initialize ok=false');
  ok(/退出码 1/.test(stepsOf(r, 'initialize').detail || ''), 'detail 含退出码（' + stepsOf(r, 'initialize').detail + '）');
  ok(/boom/.test(stepsOf(r, 'initialize').detail || ''), 'detail 含 stderr 尾（' + stepsOf(r, 'initialize').detail + '）');
  ok(kills.some((a) => a && a.includes(String(lastChild.pid))), '失败路径已发起收尾（taskkill pid=' + lastChild.pid + '）');

  console.log('\n=== 4) mock child：静默不响应（每步独立超时 ~4s）===');
  mockSpawn = () => { const c = mkChild(); lastChild = c; return c; }; // 永不输出
  const t4 = Date.now();
  r = await probe({});
  const dt = Date.now() - t4;
  ok(r.ok === false, '静默 → ok=false');
  ok(/未在 4000ms 内/.test(stepsOf(r, 'initialize').detail || ''), 'detail 命中每步超时文案（' + stepsOf(r, 'initialize').detail + '）');
  ok(dt >= 3800 && dt < 8000, '耗时落在单步超时窗口（' + dt + 'ms，未触发总超时）');
  ok(kills.some((a) => a && a.includes(String(lastChild.pid))), '超时路径已发起收尾（taskkill pid=' + lastChild.pid + '）');

  console.log('\n=== 5) 真实 spawn：被测 server（M1.5 修复后：真握手成功）===');
  mockSpawn = null; // 走真实 child_process.spawn
  const t5 = Date.now();
  r = await probe({});
  console.log('  launch = ' + r.launch);
  console.log('  ok=' + r.ok + ' error=' + JSON.stringify(r.error) + ' ms=' + (Date.now() - t5));
  (r.steps || []).forEach((s) => console.log('    - ' + s.name + ' ok=' + s.ok + ' ' + s.ms + 'ms :: ' + s.detail));
  // ★ 硬断言：probe 两态统一下发 [appPathOf(), '--glean-mcp']（M1.5 补丁）。
  //   缺 app 入口时被测进程会把 --glean-mcp 当命令行选项 → bad option，以下必红。
  const initDetail = stepsOf(r, 'initialize').detail || '';
  ok(r.ok === true, '★ 真实 spawn 握手成功：ok=true（' + JSON.stringify(r.error) + '）');
  ok(Array.isArray(r.tools) && r.tools.length === 6, '★ 真实 tools=6（实际 ' + (r.tools || []).length + '）');
  ok(stepsOf(r, 'initialize').ok === true && /2024-11-05/.test(initDetail),
    '★ initialize 真握手（协议 2024-11-05）');
  ok(stepsOf(r, 'tools/list').ok === true, '★ tools/list 真握手');

  console.log('\n==================================================================');
  console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log(fail === 0 ? '结果：ALL PASS' : '结果：FAIL');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error(e); process.exit(1); });
