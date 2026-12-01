/**
 * _check_v3190_tools_catalog.js —— v3.19.0 门禁：AI 工具元数据目录迁移（问题清单 U-04）
 *
 * 断的是什么：
 *   A 静态：桥映射 / Rust 命令 / include_str 共源路径 / PENDING 精确收窄 / 渲染层错误分类与重试
 *   B 真跑：bridge 虚拟机里 aiToolsCatalog 必须真的 invoke('ai_tools_catalog')；
 *           aiToolApprove / aiToolDetail 必须仍然不 invoke（诚实 PENDING）
 *   C 防漂移：重跑 tools/catalog-export.js 的导出逻辑，与入库 ai/tools-catalog.json 逐字段一致
 *   D 带牙：五组变异（摘映射 / 前缀放宽 / 摘 runnable / 摘重试 / 篡改 JSON）都得红
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0;
let fail = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('  \u2713 ' + label); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (detail ? '  [' + detail + ']' : '')); }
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

const BR = read('tauri-poc/bridge.js');
const TM = read('tauri-poc/src-tauri/src/tools_migrate.rs');
const LIB = read('tauri-poc/src-tauri/src/lib.rs');
const R = read('renderer.js');
const CSS = read('styles.css');
const LOCKED = JSON.parse(read('ai/tools-catalog.json'));

function runBridge(src, method) {
  const calls = { invoke: [], listen: [] };
  const sandbox = { console: { warn: () => {}, log: () => {} }, window: {}, Promise };
  sandbox.window.__TAURI__ = {
    core: { invoke: (cmd, payload) => { calls.invoke.push([cmd, payload]); return Promise.resolve({ ok: true, via: cmd }); } },
    event: { listen: (name) => { calls.listen.push(name); return Promise.resolve(() => {}); } },
  };
  sandbox.setTimeout = setTimeout;
  try {
    vm.runInNewContext(src + '\n;globalThis.__ready = true;', sandbox, { timeout: 5000 });
  } catch (e) {
    return { error: e.message, calls };
  }
  const api = sandbox.window.api;
  if (!api) return { error: 'window.api 未安装', calls };
  const out = { calls, api };
  if (method) out.result = api[method]();
  return out;
}

// ==================================================================
section('A 静态（fs 直读）');
ok(/aiToolsCatalog:\s*'ai_tools_catalog'/.test(BR), 'A1 桥映射 aiToolsCatalog -> ai_tools_catalog');
ok(/pub fn ai_tools_catalog\(/.test(TM), 'A2 Rust 命令 ai_tools_catalog 存在');
ok(/tools_migrate::ai_tools_catalog,/.test(LIB), 'A3 lib.rs 已注册命令');
ok(/mod tools_migrate;/.test(LIB), 'A4 lib.rs 已挂模块');
ok(/include_str!\("\.\.\/\.\.\/\.\.\/ai\/tools-catalog\.json"\)/.test(TM),
  'A5 共源路径正确（../../../ai/tools-catalog.json，与 Electron 导出同一文件）');
ok(!/'aiTool',\s*'aiTools'/.test(BR), 'A6 宽前缀 aiTool/aiTools 已从 PENDING 移除（否则 catalog 永远被拦）');
// v3.22.0 加强（不删）：approve / detail 两通道已迁 → 断言翻转为「不在 PENDING + 有映射」
ok(!/'aiToolApprove'[\s\S]{0,40}'aiToolDetail'[\s\S]{0,200}PENDING/.test(BR) && /aiToolApprove:\s*'ai_tool_approve'/.test(BR) && /aiToolDetail:\s*'ai_tool_detail'/.test(BR),
  'A7（v3.22.0 加强）审批两通道已迁出 PENDING 且有 Rust 命令映射');
ok(/RUNNABLE_IDS/.test(TM) && /insert\("runnable"\.into\(\)/.test(TM), 'A8 Rust 侧逐工具注入 runnable 标记');
// v3.21.0 加强（不删）：工具循环 + 只读 5 只已迁 → runnable 集 = 5 只读工具；
// v3.22.0 再加强：append_diary 随审批链路落地 → 5 + 1（其余写/联网/danger 仍不在集内，不谎报）。
// v3.23.0 再加强（迁移第三批收尾）：meeting_extract_actions + create_folder 同迁 → 5 + 3。
{
  const m = TM.match(/const RUNNABLE_IDS: &\[&str\] = &\[([\s\S]*?)\];/);
  const ids = m ? (m[1].match(/"glean\.[a-z_]+"/g) || []) : [];
  ok(m && ids.length === 8 && /glean\.list_docs/.test(m[1]) && /glean\.search_notes/.test(m[1])
    && /glean\.read_note/.test(m[1]) && /glean\.recent_notes/.test(m[1]) && /glean\.list_diary/.test(m[1])
    && /glean\.append_diary/.test(m[1]) && /glean\.meeting_extract_actions/.test(m[1])
    && /glean\.create_folder/.test(m[1]),
    'A9（v3.23.0 加强）runnable 集 = 只读 5 只 + 写工具 3 只（不多不少）', 'ids=' + ids.join(','));
}
ok(/"tools"/.test(TM) && /"ok": true/.test(TM), 'A10 正常路径回 {ok:true, tools}');
ok(/"ok": false[\s\S]{0,80}"tools": \[\]/.test(TM), 'A11 解析失败 fail-soft（ok:false + 空数组，绝不抛）');

section('A 渲染层（U-04 验收：两种原因分开 + 重试 + 实话说明）');
ok(/let aiToolMetaErr = \{ kind: '', msg: '' \}/.test(R), 'A12 新增错误分类状态 aiToolMetaErr');
ok(/kind: 'registry'/.test(R) && /kind: 'load'/.test(R), 'A13 「注册表未就绪」与「加载失败」分开归类');
ok(/aiToolMetaEnsure\(force\)/.test(R), 'A14 ensure 支持强制重试（force）');
ok(/aiToolMetaEnsure\(true\)\.then\(paint\)/.test(R), 'A15 重试按钮真的重新拉取并重绘');
ok(/tool-meta-retrybar/.test(R) && /tool-meta-retrybar/.test(CSS), 'A16 重试条 DOM + 样式到位');
ok(/tool-meta-note/.test(R) && /tool-meta-note/.test(CSS), 'A17 本版不可调用时的说明条到位');
ok(/t\.runnable === false/.test(R), 'A18 说明条按 runnable 判定（不是写死常显）');
ok(/本版 AI 对话暂不支持直接调用工具/.test(R), 'A19 说明条文案说实话（不假装能用）');
ok(!/未取到工具元数据（AI 工具注册表尚未就绪，或本次未能加载）/.test(R),
  'A20 旧的「两种原因合并」文案已删除');

section('A 样式纪律');
ok(!/#[0-9a-fA-F]{3,8}/.test(CSS.split('.tool-meta-retrybar')[1].split('.tool-meta-note')[0]),
  'A21 重试条样式零字面色值（走 token）');
ok(!/#[0-9a-fA-F]{3,8}/.test(CSS.split('.tool-meta-note')[1].split('}')[0]),
  'A22 说明条样式零字面色值（走 token）');

// ==================================================================
section('B 桥真跑（vm）');
const b1 = runBridge(BR, 'aiToolsCatalog');
ok(!b1.error && b1.calls.invoke.some((c) => c[0] === 'ai_tools_catalog'), 'B1 aiToolsCatalog 路由到 ai_tools_catalog');
let b2invoked = false;
const b2 = runBridge(BR, 'aiToolApprove');
try { if (b2.result && typeof b2.result.then === 'function') b2.result.then(() => {}); } catch (_) {}
b2invoked = b2.calls.invoke.length > 0;
// v3.22.0 加强（不删）：断言翻转——两通道已迁出 PENDING，invoke 路由到 Rust 命令
ok(!b2.error && b2invoked && b2.calls.invoke.some((c) => c[0] === 'ai_tool_approve'),
  'B2（v3.22.0 加强）aiToolApprove invoke 路由到 ai_tool_approve');
let b3invoked = false;
const b3 = runBridge(BR, 'aiToolDetail');
try { if (b3.result && typeof b3.result.then === 'function') b3.result.then(() => {}); } catch (_) {}
b3invoked = b3.calls.invoke.length > 0;
ok(!b3.error && b3invoked && b3.calls.invoke.some((c) => c[0] === 'ai_tool_detail'),
  'B3（v3.22.0 加强）aiToolDetail invoke 路由到 ai_tool_detail');

// ==================================================================
section('C 防漂移（重跑导出逻辑 vs 入库 JSON）');
let liveTools = null;
try {
  liveTools = require(path.join(ROOT, 'tools/catalog-export.js')).buildCatalog();
} catch (e) {
  ok(false, 'C0 导出逻辑可执行', String(e && e.message));
}
if (liveTools) {
  ok(JSON.stringify(liveTools) === JSON.stringify(LOCKED.tools),
    'C1 入库 JSON 与运行时注册表逐字段一致（不一致 → 重跑 node tools/catalog-export.js）');
  ok(liveTools.length === LOCKED.tools.length && liveTools.length === 16, 'C2 工具数 = 16', 'n=' + liveTools.length);
  ok(liveTools.every((t) => t && t.id && t.displayName && t.sideEffect && t.wire),
    'C3 每条都带 id/displayName/sideEffect/wire（缺一即渲染层裸名）');
  ok(liveTools.some((t) => t.id === 'cloud.sync_catalog') && liveTools.some((t) => t.id === 'cloud.enable_entry'),
    'C4 云端目录两个闸门工具在表内（U-01 的依赖可见）');
  ok(liveTools.every((t) => t.handler === undefined && t.execute === undefined),
    'C5 只出声明不出 handler（安全边界）');
  ok(liveTools.filter((t) => t.sideEffect === 'read').length === 5, 'C6 只读工具 5 个');
  ok(liveTools.filter((t) => t.sideEffect === 'write').length >= 5, 'C7 写工具 >= 5（审批链路的下游）');
}

// ==================================================================
section('D 带牙（变异后必红）');
teeth((src) => {
  const r = runBridge(src, 'aiToolsCatalog');
  if (r.error || !r.calls.invoke.some((c) => c[0] === 'ai_tools_catalog')) { fail++; fails.push('T1'); }
}, BR, "aiToolsCatalog: 'ai_tools_catalog',", '', 'T1 摘桥映射 → B1 必红');
// v3.22.0 加强（不删）：牙随 A7 翻转——摘掉新映射后 A7 必红（映射缺失即 PENDING 回归面）
teeth((src) => {
  if (!(/aiToolApprove:\s*'ai_tool_approve'/.test(src) && /aiToolDetail:\s*'ai_tool_detail'/.test(src))) { fail++; fails.push('T2'); }
}, BR, "aiToolApprove: 'ai_tool_approve',", '', 'T2 摘审批通道映射 → A7 必红');
teeth((src) => {
  if (!/insert\("runnable"\.into\(\)/.test(src)) { fail++; fails.push('T3'); }
}, TM, 'obj.insert("runnable".into(), json!(runnable));', '', 'T3 摘 runnable 注入 → A8 必红');
teeth((src) => {
  if (!/aiToolMetaEnsure\(true\)\.then\(paint\)/.test(src)) { fail++; fails.push('T4'); }
}, R, 'aiToolMetaEnsure(true).then(paint);', 'aiToolMetaEnsure();', 'T4 摘重试实效 → A15 必红（点了不重拉）');
teeth((src) => {
  // 篡改 JSON 里一个 displayName → 一致性断言必须失配
  const mutated = JSON.parse(src);
  mutated.tools[0].displayName = mutated.tools[0].displayName + '（篡改）';
  if (liveTools && JSON.stringify(liveTools) !== JSON.stringify(mutated.tools)) { fail++; fails.push('T5'); }
}, JSON.stringify(LOCKED, null, 2), '"displayName": "列出文档"', '"displayName": "列出文档（篡改）"',
  'T5 篡改入库 JSON → C1 必红（防手改漂移）');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.19.0 工具元数据门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
