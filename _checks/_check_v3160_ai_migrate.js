'use strict';
/* ============================================================================
 * _check_v3160_ai_migrate.js —— v3.16.0「AI 核心 + 专家/技能」Tauri 迁移专项门禁
 *
 * 背景（若云老师真机反馈）：Tauri 版 AI「测试连接」报「尚未迁移」——v3.15.0 桥诚实化
 *   后未迁移通道如实上报。本跑把 AI 核心 5 通道 + agents 5 通道真迁到 Rust：
 *   key 走 DPAPI（绝不降级明文）、请求全在 Rust 侧（渲染层零直连）、SSE 经 tauri 事件推流。
 *
 * 覆盖：
 *   A 静态：桥 10 映射 / PENDING 清单收缩 / onAiStream 事件转发 / Rust 10 命令 /
 *           lib.rs 注册 / DPAPI 安全纪律（明文 key 绝不落盘）/ endpointOf 对齐 /
 *           1007 中止 / 工具调用诚实降级 / 内置包双端共源 / agents 行为字面 / Cargo 依赖
 *   B vm 真跑：bridge.js 喂 __TAURI__ 桩 → aiTest/aiChat 路由到真命令、
 *           aiMcpServerGet 仍诚实 PENDING、onAiStream 注册 listen
 *   C 带牙（4 组）：摘 aiChat 映射 / 摘 1007 中止字面 / 摘共源 include_str / 摘 lib.rs 注册
 *
 * 口径：fs 直读，不含 readSrc+renderer.js 字面（E2 基线 109 不动）。
 *       commands.rs 内 #[tauri::command] 仍 99（v3.16.0 的 10 条在 ai_migrate.rs，合计 109，本门禁 C 组钉）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const BR = read('tauri-poc/bridge.js');
const AI = read('tauri-poc/src-tauri/src/ai_migrate.rs');
const LIB = read('tauri-poc/src-tauri/src/lib.rs');
const TOML = read('tauri-poc/src-tauri/Cargo.toml');
const AG = read('ai/agents.js');
let PACK = null;
try { PACK = JSON.parse(read('ai/builtin-pack.json')); } catch (_) {}

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------- C 带牙（变异后必红，内层 fail 回滚） ----------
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

// B 组核心断言（供牙复用）：bridge vm 真跑矩阵
function runBridge(src, method) {
  const calls = { invoke: [], listen: [] };
  const sandbox = {
    console: { warn: () => {}, log: () => {} },
    window: {},
    Promise,
  };
  sandbox.window.__TAURI__ = {
    core: { invoke: (cmd, payload) => { calls.invoke.push([cmd, payload]); return Promise.resolve({ ok: true, via: cmd }); } },
    event: { listen: (name, fn) => { calls.listen.push(name); return Promise.resolve(() => {}); } },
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
  if (method) out.result = api[method](method.indexOf('on') === 0 ? () => {} : undefined);
  return out;
}

// ==================================================================
section('A 静态（fs 直读）');
const MAPPINGS = [
  ['aiGetConfig', 'ai_config_get'], ['aiSetConfig', 'ai_config_set'], ['aiTest', 'ai_test'],
  ['aiChat', 'ai_chat'], ['aiAbort', 'ai_abort'],
  ['aiAgentsList', 'ai_agents_list'], ['aiAgentsGet', 'ai_agents_get'], ['aiAgentsReveal', 'ai_agents_reveal'],
  ['aiAgentsScaffold', 'ai_agents_scaffold'], ['aiAgentsSkillWrite', 'ai_agents_skill_write'],
];
for (const [pre, cmd] of MAPPINGS) {
  ok(new RegExp(pre + ": '" + cmd + "',?").test(BR), 'A1 ' + pre + ' -> ' + cmd + '（桥映射在位）');
}
ok(!/'aiGet'|'aiSet'|'aiTest'|'aiChat'|'aiAbort'|'aiAgents'/.test(BR.split('PENDING_PREFIX = [')[1] || ''),
  'A2 PENDING 清单已收缩（迁移前缀移除）');
// v3.31.0 加强（不删）：aiMcp 5 通道迁出 → PENDING_PREFIX 恰等空表（迁移收官，降级通道清零）
ok(!/'aiMcp'/.test(BR.split('PENDING_PREFIX = [')[1] || '')
  && !/'cloud'/.test(BR.split('PENDING_PREFIX = [')[1] || '')
  && !/'sync'/.test(BR.split('PENDING_PREFIX = [')[1] || ''),
  'A3（v3.31.0 加强）未迁移前缀恰等空（aiMcp 已随迁移收官摘除；cloud/sync 前缀更早已摘）');
// v3.27.0 加强（不删）：sync 配置面 6 通道迁出 → 摘 'sync'/'getSync' 前缀，引擎通道逐名补回
(function a3v327() {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(BR);
  const pList = pm ? pm[1] : '';
  ok(pm && !/'aiMcp'/.test(pList) && !/'syncNow'/.test(pList) && !/'getSyncStatus'/.test(pList)
    && !/'getSyncHistory'/.test(pList) && !/'testSync'/.test(pList)
    && !/'getSync'/.test(pList) && !/'sync'/.test(pList),
    'A3（v3.31.0 加强）PENDING 恰等空：sync 家族 11/11 + aiMcp 5/5 迁完，清单收官清零');
})();
// v3.17.0 加强：git/aiRefs/aiOcr/aiImage/aiSession/aiTrace 已迁，断言随迁（不得仍以 PENDING 拦截）
ok(!/'git'|'aiRefs'|'aiOcr'|'aiImage'|'aiSession'|'aiTrace'/.test(BR.split('PENDING_PREFIX = [')[1] || ''),
  'A3b v3.17.0 收缩：git/refs/ocr/image/session/trace 前缀已移出 PENDING');
ok(/'onAiStream' \|\| name === 'onAiTool'/.test(BR) && /listen\(name === 'onAiStream' \? 'ai:stream' : 'ai:tool'/.test(BR),
  'A4 onAiStream/onAiTool 事件转发（tauri listen）');
const FN_NAMES = ['ai_config_get', 'ai_config_set', 'ai_test', 'ai_chat', 'ai_abort',
  'ai_agents_list', 'ai_agents_get', 'ai_agents_reveal', 'ai_agents_scaffold', 'ai_agents_skill_write'];
for (const fn of FN_NAMES) {
  ok(new RegExp('pub (async )?fn ' + fn + '\\(').test(AI), 'A5 Rust 命令 ' + fn);
}
for (const fn of FN_NAMES) {
  ok(new RegExp('ai_migrate::' + fn + ',').test(LIB), 'A6 lib.rs 注册 ai_migrate::' + fn);
}
ok(/mod ai_migrate;/.test(LIB), 'A7 lib.rs 挂载模块');
// 安全纪律：key 只能经 dpapi_protect 落盘；任何「明文 key 直接赋 keyEncrypted」都算红
// v3.18.0 加强：dpapi_protect 调用点带 app（密钥落盘目录由平台实现决定），
//   语义未放宽（仍是「ApiKey 必须过加密函数才落盘」），另钉平台分流：
//   Windows=DPAPI / 移动端=AES-256-GCM（绝不降级明文，也绝不因缺 DPAPI 就废掉 AI）。
ok(/dpapi_protect\(&app, k\)/.test(AI), 'A8 ApiKey 经 DPAPI 加密（dpapi_protect(&app, k) 调用点）');
ok(/fn key_algo\(\)/.test(AI) && /"aesgcm"/.test(AI) && /"safeStorage"/.test(AI),
  'A8b 算法标识平台化（Windows=safeStorage / 移动端=aesgcm）');
ok(/Aes256Gcm/.test(AI) && /ai-key\.bin/.test(AI) && /OsRng\.fill_bytes/.test(AI),
  'A8c 移动端 AES-256-GCM + 私有目录密钥文件（非明文兜底）');
ok(/Aes256Gcm::new_from_slice/.test(AI) === true && /本平台暂不支持密钥加密存储/.test(AI) === false,
  'A8d 非 Windows 不再「不支持密钥存储」式拒存（AI 在手机上可用）');
ok(!/keyEncrypted"\] = json!\(k\)/.test(AI) && !/keyEncrypted"\s*=\s*json!\(k\b/.test(AI),
  'A9 ★ 绝不明文落盘（无 keyEncrypted = 明文 key 直赋）');
ok(/"keyTail"/.test(AI) && /chars\(\)\.rev\(\)\.take\(4\)/.test(AI), 'A10 keyTail 只回尾 4 位');
ok(/"keyEncrypted"/.test(AI) === true && !/diag|println!/.test(AI.split('fn get_key')[1]?.split('fn ')[0] || ''), 'A11 get_key 不落日志');
// 行为字面对齐
ok(/ends_with\("\/chat\/completions"\)/.test(AI) && /v1\/chat\/completions/.test(AI), 'A12 endpointOf 三段规则对齐');
ok(/1007/.test(AI) && /已中止生成/.test(AI), 'A13 中止码 1007 + 人话');
ok(/TOOLS_PENDING_ERR/.test(AI) && /尚未迁移到 Tauri 版，请关闭「联网查资料」/.test(AI),
  'A14 工具调用诚实降级（绝不静默吞开关）');
ok(/1006/.test(AI) && /已拒绝保存/.test(AI) && /绝不降级明文/.test(AI), 'A15 加密不可用拒存（1006，明文原则在案）');
// 双端共源
ok(PACK && typeof PACK.readme === 'string' && PACK.readme.includes('glean-ai'), 'A16 builtin-pack.json 有 readme');
ok(PACK && PACK.files && Object.keys(PACK.files).length === 7
  && Object.keys(PACK.files).filter((k) => k.startsWith('agents/')).length === 4
  && Object.keys(PACK.files).filter((k) => k.startsWith('skills/')).length === 3,
  'A17 内置包 4 专家 + 3 技能（键数钉死）', PACK ? Object.keys(PACK.files).length + ' keys' : '');
ok(/require\('\.\/builtin-pack\.json'\)\.readme/.test(AG) && /require\('\.\/builtin-pack\.json'\)\.files/.test(AG),
  'A18 agents.js 消费共源 JSON（readme/files）');
ok(/include_str!\("\.\.\/\.\.\/\.\.\/ai\/builtin-pack\.json"\)/.test(AI),
  'A19 Rust include_str 同一文件（双端零漂移）');
ok(/SKILL_EXISTS/.test(AI) && /同名技能已存在/.test(AI) && /技能名不合法/.test(AI),
  'A20 writeSkill 行为字面（同名不覆盖 + 名校验）');
ok(/reqwest/.test(TOML) && /"stream"/.test(TOML) && /windows-sys/.test(TOML), 'A21 Cargo 依赖（reqwest stream + DPAPI）');
// 命令计数：commands.rs 仍 99 + ai_migrate.rs 10 = 109
const rustAll = read('tauri-poc/src-tauri/src/commands.rs') + AI
  + read('tauri-poc/src-tauri/src/ai_migrate2.rs')
  + read('tauri-poc/src-tauri/src/tools_approval.rs')
  // v3.24.0 加强（不删）：assets_migrate.rs 增 assets_save / assets_import → 129 → 131
  // v3.27.0 加强（不删）：sync_migrate.rs 增同步配置面 + 凭据保险箱 6 命令 → 139 → 145
  + read('tauri-poc/src-tauri/src/sync_migrate.rs')
  + read('tauri-poc/src-tauri/src/assets_migrate.rs')
  // v3.25.0 加强（不删）：cloud_migrate.rs 增云端目录本地 6 命令 → 131 → 137
  // v3.26.0 加强：cloud_migrate.rs 增 cloud_sync / cloud_enable 两命令 → 137 → 139
  + read('tauri-poc/src-tauri/src/cloud_migrate.rs')
  // v3.28.0 加强：sync_engine.rs 增 sync 引擎收口 5 命令 → 145 → 150
  // v3.29.0 加强：sync_engine.rs 增图床 3 命令 → 150 → 153
  + read('tauri-poc/src-tauri/src/sync_engine.rs')
  // v3.30.0 加强：scene_migrate.rs 增 scene_export / scene_import 2 命令 → 153 → 155
  // v3.31.0 加强：ai_mcp_migrate.rs 增 aiMcp 5 命令 → 155 → 160（迁移收官）
  + read('tauri-poc/src-tauri/src/scene_migrate.rs')
  + read('tauri-poc/src-tauri/src/ai_mcp_migrate.rs')
  // v3.32.0 加强：sessions_migrate.rs 增阅读会话 2 命令 → 160 → 162
  + read('tauri-poc/src-tauri/src/sessions_migrate.rs')
  // v3.37.0 加强（不删）：reading_migrate.rs 增跨设备续读 2 命令（reading_load / reading_save）→ 164 → 166
  + read('tauri-poc/src-tauri/src/reading_migrate.rs');
const cmdAll = (rustAll.match(/#\[tauri::command\]/g) || []).length;
// v3.22.0 加强（不删）：tools_approval.rs 增 approve / detail 两命令 → 127 → 129
// v3.24.0 加强（不删）：assets_migrate.rs 增 assets_save / assets_import 两命令 → 129 → 131
// v3.25.0 加强（不删）：cloud_migrate.rs 增 cloud_* 本地 6 命令 → 131 → 137
// v3.26.0 加强（不删）：cloud_migrate.rs 增 sync/enable 两命令 → 137 → 139
// v3.27.0 加强：sync_migrate.rs 增 gitsync_* 6 命令 → 139 → 145
// v3.29.0 加强：sync_engine.rs 增图床 imageupload_file / imageupload_data / imagelist 3 命令 → 150 → 153
// v3.30.0 加强：scene_migrate.rs 增 scene_export / scene_import 2 命令 → 153 → 155
// v3.31.0 加强：ai_mcp_migrate.rs 增 aiMcp 5 命令（get/set/ensureShim/copyConfig/probe）→ 155 → 160
// v3.32.0 加强：sessions_migrate.rs 增阅读会话 2 命令（session_track / session_stats）→ 160 → 162
// v3.33.0 加强：sessions_migrate.rs 增年度阅读挑战 2 命令（session_challenge / session_challenge_goal）→ 162 → 164
ok(cmdAll === 166, 'A22（v3.37.0 加强）Rust 命令总数 = 166（…+ sessions_migrate.rs 4 + reading_migrate.rs 2）', 'n=' + cmdAll);

// ==================================================================
section('B vm 真跑（bridge 喂 __TAURI__ 桩）');
(function b() {
  const r1 = runBridge(BR, 'aiTest');
  ok(!r1.error && r1.calls.invoke.some((c) => c[0] === 'ai_test'),
    'B1 aiTest 路由到 ai_test（不再 PENDING）', r1.error || (r1.calls.invoke[0] || [])[0]);
  const r2 = runBridge(BR, 'aiChat');
  ok(!r2.error && r2.calls.invoke.some((c) => c[0] === 'ai_chat'), 'B2 aiChat 路由到 ai_chat');
  const r3 = runBridge(BR, 'aiGetConfig');
  ok(!r3.error && r3.calls.invoke.some((c) => c[0] === 'ai_config_get'), 'B3 aiGetConfig 路由到 ai_config_get');
  const r4 = runBridge(BR, 'aiMcpServerGet');
  ok(!r4.error && r4.calls.invoke.some((c) => c[0] === 'ai_mcp_server_get'),
    'B4（v3.31.0 翻转）aiMcpServerGet 路由到 ai_mcp_server_get（不再 PENDING）');
  const r5 = runBridge(BR, 'onAiStream');
  ok(!r5.error && r5.calls.listen.includes('ai:stream'), 'B5 onAiStream 注册 listen(ai:stream)');
  const r6 = runBridge(BR, 'onAiTool');
  ok(!r6.error && r6.calls.listen.includes('ai:tool'), 'B6 onAiTool 注册 listen(ai:tool)');
  const r7 = runBridge(BR, 'aiAgentsScaffold');
  ok(!r7.error && r7.calls.invoke.some((c) => c[0] === 'ai_agents_scaffold'), 'B7 aiAgentsScaffold 路由到 ai_agents_scaffold');
})();

// ==================================================================
section('C 带牙（变异后必红）');
teeth((src) => {
  const r = runBridge(src, 'aiChat');
  if (r.error || !r.calls.invoke.some((c) => c[0] === 'ai_chat')) { fail++; fails.push('T1'); }
}, BR, "aiChat: 'ai_chat',", "", 'T1 摘 aiChat 桥映射 → 路由断（B2 必红）');
teeth((src) => {
  if (!/"code": 1007/.test(src) || !/已中止生成/.test(src)) { fail++; fails.push('T2'); }
}, AI, '"code": 1007, "error": "已中止生成"', '"code": 9999, "error": "x"', 'T2 摘 1007 中止语义 → 静态断言必红');
teeth((src) => {
  if (!/include_str!\("\.\.\/\.\.\/\.\.\/ai\/builtin-pack\.json"\)/.test(src)) { fail++; fails.push('T3'); }
}, AI, 'include_str!("../../../ai/builtin-pack.json")', 'include_str!("nope.json")', 'T3 摘共源 include_str → A19 必红');
teeth((src) => {
  if (!/ai_migrate::ai_chat,/.test(src)) { fail++; fails.push('T4'); }
}, LIB, 'ai_migrate::ai_chat,', '', 'T4 摘 lib.rs 注册 → A6 必红');
teeth((src) => {
  // 变异后 A8 的正则必须失配（= 静态断言抓得住明文直存）
  if (!/dpapi_protect\(&app, k\)/.test(src)) { fail++; fails.push('T5'); }
}, AI, 'dpapi_protect(&app, k)', 'k.to_string()', 'T5 绕过加密直存明文 → A8 必红');
teeth((src) => {
  // 变异后 A8c 的正则必须失配
  if (!/Aes256Gcm/.test(src)) { fail++; fails.push('T6'); }
}, AI, 'Aes256Gcm', 'Plaintext', 'T6 摘移动端 AES 实现 → A8c 必红');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.16.0 AI 迁移门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
