'use strict';
/* ============================================================================
 * _check_v3260_cloud_sync.js —— v3.26.0「cloud 8·下」专项门禁
 *
 * 背景（迁移第四批·下）：
 *   cloud.sync_catalog（联网拉取 + ed25519 验签 + 审批闸）与 cloud.enable_entry
 *   （提权写信任 + 审批闸）迁 Tauri（cloud_migrate.rs）—— cloud 8 通道至此全量迁完。
 *   事件形状与 Electron runToolViaGate 同构（call → await → denied/result，turn 恒 0）。
 *
 * 覆盖：
 *   A 静态：★跨源逐字相等（CATALOG_BASE / CATALOG_HOSTS / CATALOG_FILE /
 *     PUBLIC_KEY / SIG_ALG / SIG_PAYLOAD_V / KIND_LABEL / 授权键 / wire 名，
 *     require cloud/index.js + cloud/verify.js + cloud/manifest.js 真源）/
 *     runToolViaGate 事件三相同构（call 先于闸、denied/result 互斥终态）/
 *     do_sync fail-closed 顺序（fetch → 验签 → 校验 → 整批落盘）/
 *     拉取三前置（host 白名单 / 512KB 截断拒 / JSON）/
 *     ed25519 单测向量（Node crypto 真签真算硬编码）/
 *     诚实化差异（失败如实 ok:false 人话）/ enable 双形态入参 / lib.rs 注册 / 桥 REAL
 *   B vm 真跑桥：cloudSync → cloud_sync / cloudEnable 位置透传（Rust 双形态兼容）
 *   C 带牙（7 组）：摘 call 事件 / do_sync 摘验签 / 512KB 上限失守 /
 *     公钥常量漂移 / 摘超时 deny 臂 / 摘桥 REAL cloudSync / CATALOG_BASE 漂移
 *
 * 口径：fs 直读 bridge.js 与 Rust 源；不读 renderer.js（E2 基线不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const CLM = read('tauri-poc/src-tauri/src/cloud_migrate.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');
const CLOUD = require(path.join(__dirname, '..', 'cloud/index.js'));   // Electron 真源（纯模块，可 require）
const VERIFY = require(path.join(__dirname, '..', 'cloud/verify.js'));
const MANIFEST = require(path.join(__dirname, '..', 'cloud/manifest.js'));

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
// 从 Rust 源里切出 fn cloud_sync / fn cloud_enable / async fn ui_gate / async fn do_sync 的函数体
function fnBody(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return '';
  const j = src.indexOf('\n}', i);
  return j > i ? src.slice(i, j) : src.slice(i);
}
const SYNC_FN = fnBody(CLM, 'pub async fn cloud_sync');
const ENABLE_FN = fnBody(CLM, 'pub async fn cloud_enable');
const GATE_FN = fnBody(CLM, 'async fn ui_gate');
const DOSYNC_FN = fnBody(CLM, 'async fn do_sync');

// ==================================================================
section('A 静态：跨源真源 + 事件同构 + fail-closed');

// A1：CATALOG_BASE / CATALOG_HOSTS 与 cloud/index.js 跨源逐字相等
ok(CLM.includes('"' + CLOUD.CATALOG_BASE + '"'), 'A1 CATALOG_BASE 与 cloud/index.js 逐字相等', CLOUD.CATALOG_BASE.slice(-30));
// A1b：CATALOG_HOSTS 双保险白名单跨源相等（JSON 紧凑形 ↔ Rust 字面）
ok(JSON.stringify(CLOUD.CATALOG_HOSTS) === '["gitee.com","raw.githubusercontent.com"]'
  && /CATALOG_HOSTS: \[&str; 2\] = \["gitee\.com", "raw\.githubusercontent\.com"\]/.test(CLM),
  'A1b CATALOG_HOSTS 双保险白名单跨源相等');

// A2：PUBLIC_KEY PEM 与 cloud/verify.js 逐字相等（L2 代码常量；Rust 源里 \n 是字面转义）
ok(CLM.includes('"' + VERIFY.PUBLIC_KEY.replace(/\n/g, '\\n') + '"'), 'A2 生产公钥 PEM 与 verify.js 逐字相等');

// A3：SIG_ALG / SIG_PAYLOAD_V 跨源相等
ok(CLM.includes('const SIG_ALG: &str = "' + VERIFY.SIG_ALG + '"') && /const SIG_PAYLOAD_V: i64 = 1;/.test(CLM)
  && VERIFY.SIG_PAYLOAD_V === 1,
  'A3 SIG_ALG=ed25519 / SIG_PAYLOAD_V=1 跨源相等');

// A4：CATALOG_FILE 三映射与 cloud/index.js 相等（Rust literals ↔ JS 真源）
ok(Object.keys(CLOUD.CATALOG_FILE).length === 3
  && CLM.includes('"expert" => "experts.json"') && CLM.includes('"skill" => "skills.json"')
  && CLM.includes('"connector" => "connectors.json"')
  && CLOUD.CATALOG_FILE.expert === 'experts.json' && CLOUD.CATALOG_FILE.skill === 'skills.json'
  && CLOUD.CATALOG_FILE.connector === 'connectors.json',
  'A4 CATALOG_FILE 三映射跨源相等');

// A5：KIND_LABEL 与 manifest.js 相等（错误文案前缀「专家：/技能：/连接器：」）
ok(MANIFEST.KIND_LABEL.expert === '专家' && MANIFEST.KIND_LABEL.skill === '技能' && MANIFEST.KIND_LABEL.connector === '连接器'
  && /"expert" => "专家"/.test(CLM) && /"skill" => "技能"/.test(CLM) && /"connector" => "连接器"/.test(CLM),
  'A5 KIND_LABEL 跨源相等（错误文案前缀）');

// A6：授权键与 ai/index.js 同口径：sid 恒 'glean'；grantShort 末段（sync_catalog / enable_entry）
const AI = read('ai/index.js');
ok(/grantSid\(tool\).*serverId \|\| 'glean'/.test(AI) && /split\('\.'\)\.pop\(\)/.test(AI)
  && /tool_id\.rsplit\('\.'\)\.next\(\)/.test(CLM) && /fn get_always_grant/.test(CLM)
  && /if !s\["mcpGrants"\]\.get\("glean"\)/.test(CLM)
  && /set_always_grant\(app, tool_id\)/.test(GATE_FN),
  'A6 授权键口径跨源一致（sid=glean + grantShort 末段 + always 落盘）');

// A7：wire 名（sanitize('cloud.sync_catalog') = 'cloud__sync_catalog'）双侧一致
ok(SYNC_FN.includes('"name": "cloud__sync_catalog"') && ENABLE_FN.includes('"name": "cloud__enable_entry"')
  && AI.includes("name: tool.wire"),
  'A7 call/await 事件 wire 名双侧一致（cloud__sync_catalog / cloud__enable_entry）');

// A8：runToolViaGate 事件三相同构（turn 恒 0；call 先于闸；denied/result 互斥终态）
ok(/"phase": "call"/.test(SYNC_FN) && /"phase": "call"/.test(ENABLE_FN)
  && SYNC_FN.indexOf('"phase": "call"') < SYNC_FN.indexOf('ui_gate(')
  && /"turn": 0/.test(SYNC_FN) && /"turn": 0/.test(ENABLE_FN)
  && /if !denied \{/.test(SYNC_FN) && /"phase": "result"/.test(SYNC_FN)
  && /"phase": "denied"/.test(SYNC_FN) && /"phase": "denied"/.test(ENABLE_FN)
  && GATE_FN.includes('"phase": "await"') && GATE_FN.includes('"requiresApproval": true'),
  'A8 事件三相同构（call 先于闸 / turn=0 / denied 与 result 互斥终态）');

// A9：do_sync fail-closed 顺序：fetch → 验签 → 形态校验 → 全过后整批落盘（不半写）
ok(DOSYNC_FN.indexOf('fetch_kind') < DOSYNC_FN.indexOf('verify_catalog_doc')
  && DOSYNC_FN.indexOf('verify_catalog_doc') < DOSYNC_FN.indexOf('validate_catalog')
  && DOSYNC_FN.indexOf('for (k, entries, rejected, dropped, url) in staged') > DOSYNC_FN.indexOf('validate_catalog')
  && DOSYNC_FN.includes('return res'), // 任一步失败即返回（旧缓存原样保留）
  'A9 do_sync 顺序 fail-closed（fetch → 验签 → 校验 → 全过后才落盘）');

// A10：拉取三前置：host 白名单 / 512KB 截断拒 / JSON 解析；单拉超时 20s（缓冲区在 fetch_kind 内）
ok(fnBody(CLM, 'async fn fetch_kind').includes('let mut buf: Vec<u8> = Vec::new();')
  && CLM.includes('MAX_NET_BYTES: usize = 512 * 1024;')
  && CLM.includes('SYNC_TIMEOUT_MS: u64 = 20_000;')
  && CLM.includes('"响应体被截断，拒绝解析半份 JSON"')
  && CLM.includes('"返回内容不是合法 JSON"')
  && CLM.includes('目录域名不在白名单：'),
  'A10 拉取三前置（host 白名单 / 512KB 截断拒 / JSON）+ 20s 单拉超时');

// A11：L5 整批拒文案与 verify.js 逐字对齐
ok(CLM.includes('"目录缺少签名（云来源目录必须签名）"')
  && CLM.includes('"签名与目录内容不匹配"')
  && CLM.includes('"entries 不是数组"')
  && CLM.includes('签名校验失败：')
  && CLM.includes('内容与声明不符（checksum 不匹配）：')
  && CLM.includes('算法不受支持（必须为'),
  'A11 验签失败文案与 verify.js 逐字对齐（missing / bad / 降级 / 整批拒）');

// A12：lib.rs 注册两命令（Rust 137 → 139）
ok(LB.includes('cloud_migrate::cloud_sync,') && LB.includes('cloud_migrate::cloud_enable,'),
  'A12 lib.rs 注册 cloud_sync / cloud_enable');

// A13：桥 REAL 两映射 + PENDING_PREFIX 不含 'cloud'
ok(/cloudSync: 'cloud_sync'/.test(BR) && /cloudEnable: 'cloud_enable'/.test(BR)
  && !/var PENDING_PREFIX = \[[\s\S]*?'cloud'/.test(BR),
  'A13 桥 REAL 双映射 + PENDING_PREFIX 去 cloud');

// A14：ed25519 单测向量（Node crypto 真签真算硬编码）—— Node 现场复算 canonical 载荷比对
(function a14() {
  const entries = [{ id: 'probe-a', version: '1.0.0', displayName: '探针A', n: 3.0 },
    { id: 'b', version: '0.1', tags: ['x', 'y'] }];
  // Node 真源 canonicalJson（verify.js）算载荷，比对 Rust 测试里的硬编码字面
  const payload = VERIFY.canonicalJson({ v: 1, entries: entries });
  ok(/mod v3260_tests/.test(CLM) && CLM.includes(payload),
    'A14 单测载荷向量与 Node canonicalJson 现场复算一致', payload.slice(0, 24) + '…');
  // 生产公钥原始 32 字节（Node SPKI DER 末 32 字节）——Rust 测试硬编码同一十六进制
  const crypto = require('crypto');
  const raw = crypto.createPublicKey(VERIFY.PUBLIC_KEY).export({ type: 'spki', format: 'der' }).subarray(-32).toString('hex');
  ok(CLM.includes(raw), 'A14b 生产公钥原始字节向量与 Node 现场复算一致', raw.slice(0, 16) + '…');
  ok(/7b5264797672db3bf9a1eb74f25be2307705cd2631cd52a5fe56e615d790ff3b/.test(CLM)
    && /UaNS91nf3YvTsBxuc5QP4kkoXBTmSujPI6PpzsRogogoQTh/.test(CLM),
    'A14c 测试密钥对真签向量在册（ed25519-dalek 验证路径真跑）');
})();

// A15：诚实化差异：失败如实 ok:false + 人话（Electron 该路径 ok:true 只进工具卡）
ok(SYNC_FN.includes('同步失败：') && SYNC_FN.includes('已保留本地缓存'),
  'A15 sync 失败如实回 ok:false + 人话 error（诚实化差异，Electron 缺口不照抄）');

// A16：enable 双形态入参（对象 {kind,id} 或桥位置透传 ['kind','id']）
ok(ENABLE_FN.includes('if v.is_object()') && ENABLE_FN.includes('args.get(1)'),
  'A16 cloud_enable 双形态入参（对象 / 位置透传都收）');

// A17：提权写入内容不来自云端条目（只有 kind / id / version 三标量）
ok(ENABLE_FN.includes('trust_set(&snap, kind.as_str().unwrap_or(""), &id, true')
  && /json!\(\{ "version": version \}\)/.test(ENABLE_FN),
  'A17 enable 提权只写 (kind,id,version) 三标量（写入内容不来自云端条目）');

// A18：write_kind 落盘记录验签结论（sigStatus ok + sigAlg ed25519）+ 原子写 + prune
ok(fnBody(CLM, 'fn write_kind').includes('"sigStatus": "ok"')
  && fnBody(CLM, 'fn write_kind').includes('"sigAlg": SIG_ALG')
  && /fn write_json_atomic/.test(CLM) && /fn prune_cache_dir/.test(CLM)
  && CLM.includes('fs::rename(&tmp, abs)'),
  'A18 write_kind 落盘验签结论 + tmp/rename 原子写 + prune 淘汰');

// A19：签名验「只验不签」：包内无签名能力（无密钥对生成 / 验签函数体内无 sign 调用；
//   签名能力只在仓库外离线脚本 —— 单测注释里的 crypto.sign 文案不在此限）
ok(!/SigningKey|Keypair|KeyPair/.test(CLM)
  && !fnBody(CLM, 'fn verify_catalog_signature').includes('.sign(')
  && !fnBody(CLM, 'fn verify_catalog_doc').includes('.sign('),
  'A19 包内只「验」不「签」（无私钥、无签名能力）');

// ==================================================================
section('B vm 真跑（bridge 喂 __TAURI__ 桩）');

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
// ★ v3.25.0 教训：B 组异步断言必须挂进收尾（否则统计/退出码漏报，PASS 先行假绿）
const bGroup = (async function () {
  const before = B.calls.length;
  await B.win.api.cloudSync();
  await tick();
  const c1 = B.calls[B.calls.length - 1] || [];
  ok(B.calls.length === before + 1 && c1[0] === 'cloud_sync', 'B1 cloudSync → cloud_sync（REAL 直达）');
  B.win.api.cloudEnable('skill', 'hot-news'); await tick();
  const c2 = B.calls[B.calls.length - 1] || [];
  ok(c2[0] === 'cloud_enable' && Array.isArray(c2[1].args) && c2[1].args[0] === 'skill' && c2[1].args[1] === 'hot-news',
    'B2 cloudEnable(kind,id) → cloud_enable 位置透传');
  // v3.31.0 翻转（不删）：aiMcp 5 通道已迁 REAL（ai_mcp_migrate.rs）→ 打 Rust，不再降级
  const before2 = B.calls.length;
  const r3 = await B.win.api.aiMcpServerGet();
  await tick();
  const c3 = B.calls[B.calls.length - 1] || [];
  ok(B.calls.length === before2 + 1 && c3[0] === 'ai_mcp_server_get' && r3 && r3.ok === true,
    'B3（v3.31.0 翻转）aiMcpServerGet → ai_mcp_server_get（REAL 直达，不再降级 []）');
  const before3 = B.calls.length;
  const r4 = await B.win.api.getSyncConfig();
  await tick();
  const c4 = B.calls[B.calls.length - 1] || [];
  // v3.27.0 加强（不删）：getSyncConfig 已迁 REAL（gitsync_config_get）——必须打到 Rust，
  //   不许再走 PENDING 降级（旧断言「sync 前缀仍 PENDING」被本条翻转）
  ok(B.calls.length === before3 + 1 && c4[0] === 'gitsync_config_get'
    && (r4 === null || r4.ok === true || r4.pending !== true),
    'B4（v3.27.0 加强）getSyncConfig → gitsync_config_get（REAL 直达，不再 PENDING）');
  // v3.28.0 加强（翻转）：引擎 5 通道已迁 REAL（sync_engine.rs）→ 打 Rust；降级契约只留给 image/aiMcp
  const before4 = B.calls.length;
  const r5 = await B.win.api.syncNow();
  const r6 = await B.win.api.getSyncStatus();
  const r7 = await B.win.api.testSyncConnection('both');
  await tick();
  ok(B.calls.length === before4 + 3 && r5 && r5.ok === true && r6 && r6.ok === true && r7 && r7.ok === true,
    'B4b（v3.28.0 加强）syncNow/getSyncStatus/testSync 已 REAL（引擎批迁完，不再 PENDING）');
})();

// ==================================================================
section('C 带牙（变异自证：摘守卫/改常量 → 断言必红）');

teeth((src) => ok(fnBody(src, 'pub async fn cloud_sync').includes('"phase": "call"'), '牙内 A8'),
  CLM, '"reqId": rid, "phase": "call", "id": rid,', '"reqId": rid, "id": rid,',
  '牙1 摘 cloud_sync call 事件 → A8 红');

teeth((src) => {
  const d = fnBody(src, 'async fn do_sync');
  ok(d.indexOf('fetch_kind') < d.indexOf('verify_catalog_doc') && d.includes('verify_catalog_doc'), '牙内 A9');
}, CLM, 'if let Err(reason) = verify_catalog_doc(&f.0) {', 'if let Err(_reason) = { let _ = &f.0;',
  '牙2 do_sync 摘验签调用 → A9 红');

teeth((src) => ok(/MAX_NET_BYTES: usize = 512 \* 1024;/.test(src), '牙内 A10'),
  CLM, 'MAX_NET_BYTES: usize = 512 * 1024;', 'MAX_NET_BYTES: usize = 512 * 10240;',
  '牙3 512KB 上限失守 → A10 红');

teeth((src) => ok(src.includes('"' + VERIFY.PUBLIC_KEY + '"'), '牙内 A2'),
  CLM, 'MCowBQYDK2VwAyEApLOaTxlU9+BLCojX40uo/1KOw6d0wSPEuBXlYpcaFwY=',
  'MCowBQYDK2VwAyEApLOaTxlU9+BLCojX40uo/1KOw6d0wSPEuBXlYpcaFwX=',
  '牙4 生产公钥常量漂移 → A2 红');

teeth((src) => {
  const g = fnBody(src, 'async fn ui_gate');
  ok(/"__timeout__" => Err\("审批超时，已拒绝"\.into\(\)\)/.test(g) && g.includes('register_approval(rid, tx)'), '牙内 A5/A8');
}, CLM, '"__timeout__" => Err("审批超时，已拒绝".into()),', '"__timeout__" => Ok(()),',
  '牙5 审批超时臂翻转成放行 → A5 红');

teeth((src) => ok(/cloudSync: 'cloud_sync'/.test(src) && !/var PENDING_PREFIX = \[[\s\S]*?'cloud'/.test(src), '牙内 A13'),
  BR, "    cloudSync: 'cloud_sync',", '',
  '牙6 摘桥 REAL cloudSync 映射 → A13 红');

teeth((src) => ok(src.includes('"' + CLOUD.CATALOG_BASE + '"'), '牙内 A1'),
  CLM, 'https://gitee.com/xuanxiaoyunyou/glean-catalog/raw/main/catalog/',
  'https://evil.example.com/xuanxiaoyunyou/glean-catalog/raw/main/catalog/',
  '牙7 CATALOG_BASE 漂移 → A1 红');

// ==================================================================
section('结果');
bGroup.then(() => {
  console.log('\n----------------------------------------');
  console.log('v3.26.0 cloud sync/enable 迁移门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
});
