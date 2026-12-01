'use strict';
/* ============================================================================
 * _check_v3310_ai_mcp.js —— v3.31.0「aiMcp 5 通道迁 Tauri」专项门禁（迁移收官）
 *
 * 背景（迁移主线最后一批）：
 *   ai_mcp_migrate.rs 增 5 命令（Rust 155 → 160）：
 *     ai_mcp_server_get           → ai:mcp:server:get           §6.2 视图
 *     ai_mcp_server_set           → ai:mcp:server:set           白名单 4 字段写 settings.mcpServer
 *     ai_mcp_server_ensure_shim   → ai:mcp:server:ensureShim    glean-mcp.cmd（force 才覆盖）
 *     ai_mcp_server_copy_config   → ai:mcp:server:copyConfig    只回文本（裁定 B）
 *     ai_mcp_server_probe         → ai:mcp:server:probe         子进程真实 stdio 握手自检
 *   mcp_server.rs：无头 MCP server（--glean-mcp 分流在 lib.rs）——exposed 真拒服务
 *   （exit 3）/ toolAllow 过滤 / append_diary 受 allowAppend 总闸 / tools/call 双重拒 -32602。
 *
 * ★ 红线（本批钉死）：
 *   · PENDING_PREFIX 清空 = 渲染层可见的全部降级通道清零（迁移主线全量收口）
 *   · 不可执行不谎报可调用：storyboard_generate 不在 Tauri MCP 面（Electron 8 → 7）
 *   · copyConfig 手写序列化对齐 JS JSON.stringify 字节形态（Windows 路径反斜杠转义）
 *   · probe 四条路径都收尾（步超时 4s / 总 15s / stdin EOF 优雅 / taskkill 兜底）
 *
 * 覆盖：
 *   A 静态：桥 REAL 5 映射 / PENDING_PREFIX 恰等空 / lib.rs 模块+5 注册+无头分流 /
 *     exposed 总闸 / tools/call 双重拒 / allowAppend 挂 append_diary /
 *     ★跨源工具集（Electron toolDefs ↔ Rust MCP_TOOLS_JSON 逐字段）/
 *     shim 内容 / ensureShim 不覆盖守卫 / copyConfig 转义 / probe 常量与收尾 /
 *     set 白名单 / 视图 fail-open / cargo 单测在册
 *   B vm 真跑桥：5 通道路由 + 不再 PENDING
 *   C 带牙（8 组）：摘桥映射 / PENDING 塞回 aiMcp / 摘 exposed 拒服务 /
 *     摘未获准拒绝 / 摘 allowAppend / 摘不覆盖守卫 / 摘转义 / 摘 windows.clear
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const AM = read('tauri-poc/src-tauri/src/ai_mcp_migrate.rs');
const MS = read('tauri-poc/src-tauri/src/mcp_server.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(checkFn, src, from, to, label) {
  const mutated = String(src).split(from).join(to);
  if (mutated === src) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail;
  const heldFails = fails.length;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}
function fnBody(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return '';
  const j = src.indexOf('\n}', i);
  return j > i ? src.slice(i, j) : src.slice(i);
}

// Electron 真源：toolDefs()（MCP 对外暴露面的唯一真源，纯函数无 electron 依赖）
let JS_TOOLS = null;
try {
  const { createGleanTools } = require(path.join(ROOT, 'tools', 'glean-tools.js'));
  JS_TOOLS = createGleanTools({ activeLib: () => null, settings: null, diag: () => {} }).toolDefs();
} catch (e) { JS_TOOLS = null; }

// ==================================================================
section('A 静态：桥映射 + 无头分流 + 跨源工具集 + 红线');

// A1：桥 REAL 5 映射
ok(/aiMcpServerGet: 'ai_mcp_server_get'/.test(BR)
  && /aiMcpServerSet: 'ai_mcp_server_set'/.test(BR)
  && /aiMcpServerEnsureShim: 'ai_mcp_server_ensure_shim'/.test(BR)
  && /aiMcpServerCopyConfig: 'ai_mcp_server_copy_config'/.test(BR)
  && /aiMcpServerProbe: 'ai_mcp_server_probe'/.test(BR),
  'A1 桥 REAL 5 映射（get / set / ensureShim / copyConfig / probe）');

// A2：PENDING_PREFIX 恰等 []（迁移主线收官：降级通道清零）
(function a2() {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(BR);
  const names = pm ? (pm[1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1)) : null;
  ok(pm && Array.isArray(names) && names.length === 0,
    'A2 PENDING_PREFIX 恰等 []（渲染层可见的全部降级通道清零）', JSON.stringify(names));
})();

// A3：lib.rs 模块声明 + 5 命令注册
ok(LB.includes('mod ai_mcp_migrate;') && LB.includes('mod mcp_server;')
  && LB.includes('ai_mcp_migrate::ai_mcp_server_get,')
  && LB.includes('ai_mcp_migrate::ai_mcp_server_set,')
  && LB.includes('ai_mcp_migrate::ai_mcp_server_ensure_shim,')
  && LB.includes('ai_mcp_migrate::ai_mcp_server_copy_config,')
  && LB.includes('ai_mcp_migrate::ai_mcp_server_probe,'),
  'A3 lib.rs mod ai_mcp_migrate + mod mcp_server + 5 命令注册');

// A4：无头分流（--glean-mcp；single-instance 跳过；窗口清空；run_headless 接管）
ok(LB.includes('"--glean-mcp"')
  && /let builder = if headless \{[\s\S]*?builder[\s\S]*?\} else \{[\s\S]*?single_instance_init/.test(LB)
  && LB.includes('context.config_mut().app.windows.clear()')
  && LB.includes('mcp_server::run_headless(app.handle())')
  && LB.includes('std::process::exit(code)'),
  'A4 无头分流：--glean-mcp 检测 / 无头不注册 single-instance / 不建窗口 / 主线程 stdio 循环');

// A5：exposed 总闸真拒服务（fail-open：仅显式 false 才拒；exit 3）
const RH = fnBody(MS, 'pub(crate) fn run_headless');
ok(/matches!\(\s*s\.get\("mcpServer"\)[\s\S]*?Some\(false\)/.test(RH)
  && RH.includes('拒绝服务')
  && RH.includes('return 3'),
  'A5 exposed 总闸真拒服务（fail-open、退出码 3——外部客户端报连接失败而非静默挂起）');

// A6：tools/call 双重拒绝（未知 / 已知但未获准都 -32602；先未知后未获准）
const TC = fnBody(MS, '"tools/call"');
ok(/-32602/.test(TC) && TC.includes('未知工具：') && TC.includes('工具未获准：')
  && TC.indexOf('未知工具：') < TC.indexOf('工具未获准：'),
  'A6 tools/call 双重拒绝（藏起来 ≠ 拦住，未知/未获准都 -32602）');

// A7：allowAppend 总闸挂两只写工具（v3.86.0 起append_diary + append_section 同闸；meeting 只受 toolAllow 管，现状平移）
const AT = fnBody(MS, 'pub(crate) fn allowed_tools');
ok(AT.includes('(name == "append_diary" || name == "append_section") && !filter.allow_append')
  && !AT.includes('meeting_extract_actions'),
  'A7 allowAppend 总闸挂 append_diary + append_section（meeting 只受 toolAllow 管，Electron 现状平移）');

// A8：★跨源工具集逐字段（Electron toolDefs ↔ Rust MCP_TOOLS_JSON；恰缺 storyboard_generate）
(function a8() {
  if (!JS_TOOLS) { ok(false, 'A8 Electron toolDefs 装载失败'); return; }
  const m = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(MS);
  if (!m) { ok(false, 'A8 Rust MCP_TOOLS_JSON 提取失败'); return; }
  let rustTools;
  try { rustTools = JSON.parse('[' + m[1] + ']'); } catch (e) { ok(false, 'A8 Rust MCP_TOOLS_JSON 解析失败: ' + e.message); return; }
  const expected = JS_TOOLS.filter((t) => t.name !== 'storyboard_generate');
  const namesOk = expected.length === rustTools.length
    && expected.every((t, i) => rustTools[i] && rustTools[i].name === t.name);
  const descOk = namesOk && expected.every((t, i) => rustTools[i].description === t.description);
  const schemaOk = namesOk && expected.every((t, i) =>
    JSON.stringify(rustTools[i].inputSchema) === JSON.stringify(t.inputSchema));
  ok(namesOk && descOk && schemaOk
    && rustTools.every((t) => t.name !== 'storyboard_generate'),
    'A8 跨源工具集逐字段（name/description/inputSchema 全等；恰缺 storyboard_generate）',
    expected.length + ' 只');
})();

// A9：shim 内容（@echo off + %~dp0 + --glean-mcp %*；无 ELECTRON_RUN_AS_NODE）
const SC = fnBody(AM, 'pub(crate) fn shim_content_for');
ok(SC.includes('@echo off') && SC.includes('~dp0{}') && SC.includes('--glean-mcp %*')
  && !SC.includes('ELECTRON_RUN_AS_NODE'),
  'A9 shim 内容（Tauri exe 即 server，无 ELECTRON_RUN_AS_NODE）');

// A10：ensureShim 不覆盖守卫（存在且 !force → created:false）+ io 失败如实
const ES = fnBody(AM, 'pub fn ai_mcp_server_ensure_shim');
ok(ES.includes('if exists && !force') && ES.includes('"created": false')
  && ES.includes('"code": "io"') && ES.includes('写入失败：'),
  'A10 ensureShim 不覆盖守卫（存在且 !force → created:false）+ io 失败如实 code');

// A11：copyConfig 手写序列化 + 反斜杠转义（Windows 路径进 JSON）
const CC = fnBody(AM, 'pub fn ai_mcp_server_copy_config');
const JEsc = fnBody(AM, 'fn json_escape_str');
ok(CC.includes('json_escape_str') && CC.includes('"generic"')
  && JEsc.includes(String.raw`'\\' =>`) && JEsc.includes(String.raw`push_str("\\\\")`),
  'A11 copyConfig 手写序列化（JS stringify 字节形态）+ 反斜杠转义（单测抓到的第一版缺陷钉死）');

// A12：probe 常量与收尾（步 4s / 总 15s / CREATE_NO_WINDOW / taskkill /F /T / devMode:false）
const PB = fnBody(AM, 'pub fn ai_mcp_server_probe');
ok(AM.includes('PROBE_STEP_TIMEOUT_MS: u64 = 4000') && AM.includes('PROBE_TOTAL_TIMEOUT_MS: u64 = 15000')
  && AM.includes('CREATE_NO_WINDOW: u32 = 0x0800_0000')
  && fnBody(AM, 'fn kill_child').includes('"/F", "/T", "/PID"')
  && fnBody(AM, 'fn kill_child').includes('child.stdin.take()')
  && /"devMode": false/.test(fnBody(AM, 'fn probe_settle')),
  'A12 probe 步超时 4s / 总 15s / CREATE_NO_WINDOW / taskkill 收尾 / devMode 恒 false');

// A13：set 白名单 4 字段 + toolAllow 去重保序过滤 + 布尔缺省 true
const ST = fnBody(AM, 'pub fn ai_mcp_server_set');
ok(['"exposed"', '"autoShim"', '"allowAppend"'].every((k) => ST.includes(`for key in ["exposed", "autoShim", "allowAppend"]`))
  && ST.includes('mcp_known_names()') && ST.includes('!seen.iter().any(|k| k == name)')
  && ST.includes('save_settings(&app, &s)'),
  'A13 set 白名单 4 字段（toolAllow 过已知集去重保序；落盘 settings.mcpServer）');

// A14：视图 fail-open + toolAllow 非数组回填全量 + clientSnippets 双格式 + launch 带 --glean-mcp
const VW = fnBody(AM, 'pub(crate) fn mcp_view');
ok(/"exposed": !matches!/.test(VW) && /"allowAppend": !matches!/.test(VW)
  && VW.includes('未选择文档库，外部客户端将拿不到任何文档')
  && VW.includes('"claudeDesktop"') && VW.includes('"generic"')
  && VW.includes('"args": ["--glean-mcp"]'),
  'A14 §6.2 视图（exposed/allowAppend fail-open / 未绑库 warning / clientSnippets 双格式 / launch 形态）');

// A15：cargo 单测在册（mcp_server 工具集形状 + ai_mcp_migrate 4 区段存在）
// v3.63.0：工具只数从 10 → 11；v3.81.0：去掉版本号后缀（tools_shape_without_storyboard），免得每加一只工具就改名
ok(MS.includes('fn tools_shape_without_storyboard') && MS.includes('fn filter_fail_open')
  && MS.includes('fn allowed_tools_whitelist_and_append_gate') && MS.includes('fn error_shapes')
  && AM.includes('fn shim_content_shape') && AM.includes('fn copy_config_bytes')
  && AM.includes('fn probe_timeouts_constants'),
  'A15 cargo 单测在册（工具集形状 / 过滤 fail-open / shim 内容 / copyConfig 字节）');

// A16：storyboard_generate 诚实缺席（不可执行不谎报可调用，v3.19 runnable 原则）
ok(MS.includes('storyboard_generate 不在 Tauri MCP 面')
  && /不可执行不谎报可调用/.test(MS),
  'A16 storyboard_generate 诚实缺席（v3.19 runnable 原则：v3.81.0 起对外 13 只，Electron 14）');

// A17：tools/call 复用 exec_tool（与 GUI 工具循环同一执行核心）
ok(MS.includes('crate::tools_loop::exec_tool') && MS.includes('glean__{}')
  && /pub\(crate\) fn exec_tool/.test(read('tauri-poc/src-tauri/src/tools_loop.rs')),
  'A17 tools/call 复用 tools_loop::exec_tool（GUI 与外部客户端同一把尺子，不两套实现）');

// ==================================================================
section('B vm 真跑桥：5 通道全路由');

function runBridge(src) {
  const calls = [];
  const win = { __TAURI__: { core: { invoke: (cmd, payload) => { calls.push([cmd, payload]); return Promise.resolve({ ok: true, code: 0, data: {} }); } } } };
  const sandbox = {
    window: win,
    console: { log() {}, warn() {} },
    fetch: () => Promise.resolve({ ok: false }),
    Promise, setTimeout, Date, JSON, Math, String, Object, Array, RegExp,
    encodeURIComponent, decodeURIComponent, document: {},
  };
  sandbox.globalThis = sandbox;
  const errs = [];
  try { vm.runInContext(src, vm.createContext(sandbox), { filename: 'bridge.js' }); }
  catch (e) { errs.push(e && e.message); }
  return { win, calls, errs };
}
const B = runBridge(BR);
ok(B.errs.length === 0, 'B0 桥在 vm 中装载无异常', B.errs.join(';'));

const tick = () => new Promise((r) => setImmediate(r));
const bGroup = (async function () {
  await B.win.api.aiMcpServerGet(); await tick();
  let c = B.calls[B.calls.length - 1] || [];
  ok(c[0] === 'ai_mcp_server_get', 'B1 aiMcpServerGet → ai_mcp_server_get（不再 PENDING）', c[0]);
  await B.win.api.aiMcpServerSet({ exposed: false }); await tick();
  c = B.calls[B.calls.length - 1] || [];
  ok(c[0] === 'ai_mcp_server_set' && c[1].args[0].exposed === false,
    'B2 aiMcpServerSet(patch) 位置透传');
  await B.win.api.aiMcpServerEnsureShim({ force: true }); await tick();
  c = B.calls[B.calls.length - 1] || [];
  ok(c[0] === 'ai_mcp_server_ensure_shim' && c[1].args[0].force === true,
    'B3 aiMcpServerEnsureShim({force}) 透传');
  await B.win.api.aiMcpServerCopyConfig('generic'); await tick();
  c = B.calls[B.calls.length - 1] || [];
  ok(c[0] === 'ai_mcp_server_copy_config' && c[1].args[0] === 'generic',
    'B4 aiMcpServerCopyConfig(fmt) 透传');
  await B.win.api.aiMcpServerProbe(); await tick();
  c = B.calls[B.calls.length - 1] || [];
  ok(c[0] === 'ai_mcp_server_probe', 'B5 aiMcpServerProbe → ai_mcp_server_probe');
  const r = await B.win.api.aiMcpServerGet();
  ok(r && r.ok === true, 'B6 返回值直达 invoke 结果（不再降级信封）');
})();

// ==================================================================
section('C 带牙（8 组，变异自证）');

teeth((src) => ok(/aiMcpServerGet: 'ai_mcp_server_get'/.test(src), '牙内 A1'),
  BR, "aiMcpServerGet: 'ai_mcp_server_get',", "aiMcpServerGet: 'ai_mcp_server_get_old',",
  '牙1 摘桥 aiMcpServerGet 映射 → A1 红');

teeth((src) => {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(src);
  ok(pm && !pm[1].includes("'aiMcp'"), '牙内 A2');
}, BR, 'var PENDING_PREFIX = [];', "var PENDING_PREFIX = [\n    'aiMcp'\n  ];",
  '牙2 PENDING 塞回 aiMcp 前缀（5 通道被截进降级）→ A2 红');

teeth((src) => {
  const b = fnBody(src, 'pub(crate) fn run_headless');
  ok(b.includes('return 3'), '牙内 A5');
}, MS, 'return 3;', 'return 0;',
  '牙3 摘 exposed 拒服务退出码（关了总闸仍照常服务）→ A5 红');

teeth((src) => {
  const b = fnBody(src, '"tools/call"');
  ok(b.includes('if !allowed_tools(filter)'), '牙内 A6');
}, MS, 'if !allowed_tools(filter)', 'if false && !allowed_tools(filter)',
  '牙4 摘 tools/call 未获准拒绝（藏起来 ≠ 拦住被破坏）→ A6 红');

teeth((src) => {
  const b = fnBody(src, 'pub(crate) fn allowed_tools');
  ok(b.includes('(name == "append_diary" || name == "append_section") && !filter.allow_append'), '牙内 A7');
}, MS, 'if (name == "append_diary" || name == "append_section") && !filter.allow_append {',
  'if (name == "append_diary" || name == "append_section") && false {',
  '牙5 摘 allowAppend 总闸（false 也照发 append_diary / append_section）→ A7 红');

teeth((src) => {
  const b = fnBody(src, 'pub fn ai_mcp_server_ensure_shim');
  ok(b.includes('if exists && !force'), '牙内 A10');
}, AM, 'if exists && !force {', 'if !exists || force {',
  '牙6 摘不覆盖守卫（ensureShim 会覆盖既有 shim）→ A10 红');

teeth((src) => {
  const b = fnBody(src, 'pub fn ai_mcp_server_copy_config');
  ok(b.includes('json_escape_str'), '牙内 A11');
}, AM, 'let shim = json_escape_str(&shim_path().to_string_lossy());',
  'let shim = shim_path().to_string_lossy().to_string();',
  '牙7 摘 copyConfig 反斜杠转义（Windows 路径产出非法 JSON）→ A11 红');

teeth((src) => {
  // 锚可执行语句行（行首缩进 + 语句），不吃注释里的同名串（v3.15.4 同族坑）
  ok(/^\s+context\.config_mut\(\)\.app\.windows\.clear\(\);/m.test(src), '牙内 A4');
}, LB, 'context.config_mut().app.windows.clear();', ';',
  '牙8 摘无头窗口清空（--glean-mcp 会闪 GUI 主窗）→ A4 红');

// ==================================================================
(async function () {
  await bGroup;
  console.log('\n========== 结果 ==========');
  console.log(`通过 ${pass} / 失败 ${fail}`);
  if (fails.length) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})();
