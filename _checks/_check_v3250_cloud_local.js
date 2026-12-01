'use strict';
/* ============================================================================
 * _check_v3250_cloud_local.js —— v3.25.0「云端目录本地 6 通道迁 Tauri」专项门禁
 *
 * 背景（迁移第四批·中）：
 *   Electron 侧 cloud/ 8 通道在 Tauri 桥全在 PENDING → 「云端目录」弹窗只剩
 *   PENDING 信封，随包内置基线都看不到。本批迁**纯本地** 6 通道：
 *   catalog / entry / reset / trust / disable / forget；
 *   sync（联网 + ed25519 验签 + 审批闸）与 enable（提权审批）**不下发不假装**，
 *   仍走 PENDING 人话信封（随「cloud 8·下」迁）。
 *
 * 覆盖：
 *   A 静态：6 命令注册（lib.rs）/ 桥 REAL 6 映射 / PENDING_PREFIX 'cloud' 保留
 *     （REAL 命中优先 → cloudSync/cloudEnable 仍 PENDING）/
 *     ★跨源集合逐字相等三组：DANGER_KEYS / FIELDS（require cloud/manifest.js 真源）/
 *     BUILTIN_CATALOG（require cloud/builtin.js 逐条关键字段比对）/
 *     canonical_json 数字语义（r#"..."# 裸串断言）/ 唯一写入点 commit_trust /
 *     trust 白名单式重建（on !== true 跳过）/ reset 安全性先核再删 /
 *     越权语义（enable 路径在 Rust 侧不存在 = 提权不可能绕过审批闸）/ 单测存在
 *   B vm 真跑桥：cloudCatalog→cloud_catalog / cloudDisable→cloud_disable（参数形态
 *     {args:[kind,id]} 位置透传）/ cloudReset/cloudTrust/cloudForget 路由 /
 *     cloudSync / cloudEnable **仍 PENDING**（fallback 人话信封，不打到 Rust）
 *   C 带牙（6 组）：摘 cloudTrust 桥映射 / 把 'cloud' 前缀从 PENDING 摘掉 /
 *     DANGER_KEYS 混入合法键外项 / canonical_json 数字语义改走 serde（3.0→"3.0"漂移）/
 *     trust_normalize 摘掉显式 true 守卫 / reset 摘掉安全性先核再删
 *
 * 口径：fs 直读 bridge.js 与 Rust 源；**不读 renderer.js**（E2 touchesRenderer 基线不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const CLM = read('tauri-poc/src-tauri/src/cloud_migrate.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');
const MANIFEST = require(path.join(__dirname, '..', 'cloud/manifest.js'));   // Electron 真源（纯函数，可 require）
const BUILTIN = require(path.join(__dirname, '..', 'cloud/builtin.js'));     // Electron 真源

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

// 从 Rust 裸串常量里提取 JSON（标记区切片）
function rustJsonConst(src, marker) {
  const re = new RegExp('// ' + marker + '_BEGIN\\n(?:const [A-Z_]+: &str = )?r#"(.*?)"#;', 's');
  const m = re.exec(src);
  return m ? m[1] : null;
}

// ==================================================================
section('A 静态：Rust 实现 + 桥映射');

// v3.26.0：REAL 名单扩到 8（sync/enable 随「cloud 8·下」迁入）
const REAL_NAMES = ['cloudCatalog', 'cloudEntry', 'cloudReset', 'cloudTrust', 'cloudDisable', 'cloudForget', 'cloudSync', 'cloudEnable'];
const REAL_CMDS = ['cloud_catalog', 'cloud_entry', 'cloud_reset', 'cloud_trust', 'cloud_disable', 'cloud_forget', 'cloud_sync', 'cloud_enable'];

// A1：lib.rs 全部注册
ok(REAL_CMDS.every((c) => LB.includes('cloud_migrate::' + c + ',')),
  'A1 lib.rs 注册云端 8 命令', REAL_CMDS.filter((c) => !LB.includes('cloud_migrate::' + c)).join(','));

// A2：桥 REAL 八条映射齐全且指向正确
ok(REAL_NAMES.every((n) => new RegExp(n + ": 'cloud_").test(BR)),
  'A2 桥 REAL 表 8 条映射齐全');

// A3：v3.26.0 翻转：sync/enable 已迁 REAL → PENDING_PREFIX **不再**含 'cloud'，
//   REAL 表补 cloudSync/cloudEnable 两条（fallback 对象信封分支保留为死路保险）
ok(!/var PENDING_PREFIX = \[[\s\S]*?'cloud'/.test(BR)
  && /cloudSync: 'cloud_sync'/.test(BR) && /cloudEnable: 'cloud_enable'/.test(BR),
  "A3（v3.26.0 翻转）PENDING_PREFIX 去 'cloud'，REAL 表补 cloudSync/cloudEnable");

// A4：v3.26.0 翻转：命令 6 → 8
ok((CLM.match(/#\[tauri::command\]/g) || []).length === 8, 'A4（v3.26.0 翻转）cloud_migrate.rs 恰 8 个命令', 'n=' + (CLM.match(/#\[tauri::command\]/g) || []).length);

// A5：v3.26.0 翻转：sync/enable 已在 Rust 侧存在，但**必过审批闸**（ui_gate：
//   session/always 先查 → 否则发 await 等决议，120s 超时 fail-closed deny，
//   oneshot 经 tools_approval 共用链路）——「绝不绕闸」从结构性缺席升级为结构性必过闸
ok(/fn cloud_sync/.test(CLM) && /fn cloud_enable/.test(CLM)
  && /async fn ui_gate/.test(CLM)
  && /register_approval\(rid, tx\)/.test(CLM)
  && /"__timeout__" => Err\("审批超时，已拒绝"\.into\(\)\)/.test(CLM)
  && /_ => Err\(DENY_CONTENT\.into\(\)\), \/\/ deny \/ 未知值 → fail-closed/.test(CLM)
  && !/client\s*=\s*.*bypass|skip_approval/.test(CLM),
  'A5（v3.26.0 翻转）cloud_sync/cloud_enable 存在且必经 ui_gate 审批闸（fail-closed）');

// A17：v3.26.0 翻转：ed25519-dalek **有意引入**（拍板：纯 Rust 可交叉编译，
//   自实现 ed25519 不现实；只「验」不「签」），sha2/ring 仍零引入
ok(/ed25519-dalek = "2"/.test(read('tauri-poc/src-tauri/Cargo.toml'))
  && !/sha2|ring/.test(read('tauri-poc/src-tauri/Cargo.toml')),
  'A17（v3.26.0 翻转）ed25519-dalek 有意引入（纯 Rust），sha2/ring 仍零引入');

// A6：跨源 DANGER_KEYS 集合逐字相等（require manifest.js 真源）
(function a6() {
  const j = JSON.parse(rustJsonConst(CLM, 'CLOUD_DANGER_JSON') || 'null');
  const truth = MANIFEST.DANGER_KEYS;
  ok(!!j && JSON.stringify(j) === JSON.stringify(truth),
    'A6 DANGER_KEYS 与 cloud/manifest.js 跨源逐字相等',
    j ? (JSON.stringify(j) === JSON.stringify(truth) ? '' : 'rust=' + j.join(',') + ' js=' + truth.join(',')) : '未提取到');
})();

// A7：跨源 FIELDS 三张白名单逐字相等
(function a7() {
  const j = JSON.parse(rustJsonConst(CLM, 'CLOUD_FIELDS_JSON') || 'null');
  const truth = MANIFEST.FIELDS;
  const eq = j && ['expert', 'skill', 'connector'].every((k) => JSON.stringify(j[k]) === JSON.stringify(truth[k]));
  ok(!!eq, 'A7 FIELDS 白名单与 cloud/manifest.js 跨源逐字相等');
})();

// A8：跨源 BUILTIN_CATALOG 关键字段逐条相等（require builtin.js 真源）
(function a8() {
  const j = JSON.parse(rustJsonConst(CLM, 'CLOUD_BUILTIN_JSON') || 'null');
  const truth = BUILTIN.BUILTIN_CATALOG;
  let bad = '';
  if (!j) bad = '未提取到';
  else {
    for (const k of ['expert', 'skill', 'connector']) {
      const a = (j[k] || []), b = (truth[k] || []);
      if (a.length !== b.length) { bad = k + ' 条数 ' + a.length + '≠' + b.length; break; }
      for (let i = 0; i < b.length; i++) {
        const x = a[i], y = b[i];
        for (const f of ['id', 'version', 'displayName', 'summary', 'sideEffect', 'handlerRef', 'transport', 'origin', 'checksum', 'minAppVersion']) {
          if (JSON.stringify(x[f]) !== JSON.stringify(y[f])) { bad = k + '#' + i + '.' + f; break; }
        }
        if (bad) break;
        for (const f of ['tags', 'examples', 'extra']) {
          if (JSON.stringify(x[f]) !== JSON.stringify(y[f])) { bad = k + '#' + i + '.' + f; break; }
        }
        if (bad) break;
      }
      if (bad) break;
    }
  }
  ok(!bad, 'A8 BUILTIN_CATALOG 与 cloud/builtin.js 跨源逐条相等', bad);
})();

// A9：canonical_json 数字语义（3.0 → "3"）必须手写实现，不得走 serde 默认
ok(/fn canonical_json/.test(CLM) && /f == f\.trunc\(\)/.test(CLM) && /f as i64/.test(CLM),
  'A9 canonical_json 手写数字语义（3.0 → "3"，防 checksum 漂移）');

// A10：settings.cloudTrust 写入点全模块唯一（commit_trust）
ok((CLM.match(/s\["cloudTrust"\] = /g) || []).length === 1,
  'A10 cloudTrust 写入点唯一（commit_trust 内恰 1 次赋值）',
  'n=' + (CLM.match(/s\["cloudTrust"\] = /g) || []).length);

// A11：信任层只认显式 on:true（白名单式重建）
ok(/as_bool\(\)\) != Some\(true\)/.test(CLM) && /只认显式 true/.test(CLM),
  'A11 trust_normalize 只认显式 on:true');

// A12：reset 安全性先核再删（basename + parent 双查）
ok(/file_name\(\)\.map\(\|n\| n == CACHE_DIR\)/.test(CLM) && /parent\(\)\.map\(\|p\| p == base_abs\)/.test(CLM),
  'A12 reset 先核目录安全性再删');

// A13：setTrust 入参不读云端条目（meta 只认 version）
ok(/meta\.get\("version"\)/.test(CLM) && !/meta\.get\("(?!version)/.test(CLM.split('fn trust_set')[1] ? CLM.split('fn trust_set')[1].split('\n}')[0] : ''),
  'A13 trust_set 的 meta 只认 version 一个键');

// A14：单测存在（cargo test v3250_tests）
ok(/mod v3250_tests/.test(CLM) && /entry_digest_matches_node_vector/.test(CLM) && /canonical_json_matches_node_vector/.test(CLM),
  'A14 单测存在（Node 真源校验向量跨语言硬编码）');

// A15：校验向量与 Node 真源现场复算一致（双向：Node 算 → 断言 Rust 硬编码值）
(function a15() {
  const V = require(path.join(__dirname, '..', 'cloud/verify.js'));
  const raw = { id: 'probe-entry', version: '1.2.0', displayName: '探针条目', summary: '校验向量',
    checksum: 'sha256:0000000000000000000000000000000000000000000000000000000000000000' };
  const d1 = V.entryDigest(raw);
  const d2 = V.entryDigest({ id: 'x1', version: '0.0.1', tags: ['a', 'b'] });
  ok(CLM.includes(d1) && CLM.includes(d2),
    'A15 单测校验向量与 Node 真源现场复算一致', d1.slice(0, 20) + '…');
})();

// A16：sha256 复用 assets_migrate 同一实现（不复制第二份）
ok(/use crate::assets_migrate::sha256_hex;/.test(CLM) && /pub\(crate\) fn sha256_hex/.test(read('tauri-poc/src-tauri/src/assets_migrate.rs')),
  'A16 sha256_hex 复用 assets_migrate 实现（pub(crate) 单源）');

// A17（旧版）：零新增 crate —— v3.26.0 已翻转到上方（ed25519-dalek 有意引入）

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
const bRun = (async function () {
  // B1：cloudCatalog → cloud_catalog
  B.win.api.cloudCatalog();
  await tick();
  let c = B.calls[B.calls.length - 1] || [];
  ok(c[0] === 'cloud_catalog', 'B1 cloudCatalog → cloud_catalog', 'cmd=' + c[0]);

  // B2：cloudDisable(kind, id) → cloud_disable，参数 { args: [kind, id] } 位置透传
  //   （对齐 Electron preload 的 (kind, id) 包装语义）
  B.win.api.cloudDisable('skill', 'hot-news');
  await tick();
  c = B.calls[B.calls.length - 1] || [];
  ok(c[0] === 'cloud_disable' && c[1] && Array.isArray(c[1].args)
    && c[1].args[0] === 'skill' && c[1].args[1] === 'hot-news',
    'B2 cloudDisable(kind,id) → cloud_disable，位置参数透传');

  // B3：cloudEntry(kind, id) / cloudReset / cloudTrust / cloudForget 路由
  B.win.api.cloudEntry('expert', 'builtin-note-organizer'); await tick();
  ok((B.calls[B.calls.length - 1] || [])[0] === 'cloud_entry', 'B3a cloudEntry → cloud_entry');
  B.win.api.cloudReset(); await tick();
  ok((B.calls[B.calls.length - 1] || [])[0] === 'cloud_reset', 'B3b cloudReset → cloud_reset');
  B.win.api.cloudTrust(); await tick();
  ok((B.calls[B.calls.length - 1] || [])[0] === 'cloud_trust', 'B3c cloudTrust → cloud_trust');
  B.win.api.cloudForget(); await tick();
  ok((B.calls[B.calls.length - 1] || [])[0] === 'cloud_forget', 'B3d cloudForget → cloud_forget');

  // B4：v3.26.0 翻转：cloudSync / cloudEnable 已迁 REAL（打到 Rust cloud_sync / cloud_enable；
  //   vm 桩只断路由与参数形态——审批闸语义由 _check_v3260 与真机探针覆盖）
  const before = B.calls.length;
  await B.win.api.cloudSync();
  await tick();
  let c4 = B.calls[B.calls.length - 1] || [];
  ok(B.calls.length === before + 1 && c4[0] === 'cloud_sync',
    'B4a（翻转）cloudSync → cloud_sync（打到 Rust）');
  B.win.api.cloudEnable('skill', 'x'); await tick();
  c4 = B.calls[B.calls.length - 1] || [];
  ok(c4[0] === 'cloud_enable' && c4[1] && Array.isArray(c4[1].args)
    && c4[1].args[0] === 'skill' && c4[1].args[1] === 'x',
    'B4b（翻转）cloudEnable(kind,id) → cloud_enable 位置透传（Rust 双形态兼容）');
})();

// ==================================================================
section('C 带牙（变异自证：摘掉守卫/映射/跨源集合 → 门禁必红）');
// 牙的实现统一走「断言函数 + 变异源」形态：
function assertA2(src) { ok(new RegExp('cloudTrust: \'cloud_trust\'').test(src), '牙内 A2'); }
teeth(assertA2, BR, "    cloudTrust: 'cloud_trust',\n", '', '牙1 摘 cloudTrust 桥映射 → A2 红');
function assertA3(src) { ok(!/var PENDING_PREFIX = \[[\s\S]*?'cloud'/.test(src) && /cloudSync: 'cloud_sync'/.test(src), '牙内 A3'); }
teeth(assertA3, BR, "    cloudSync: 'cloud_sync',", '', '牙2（翻转）摘 REAL cloudSync 映射 → A3 红');
function assertA6(src) {
  const j = JSON.parse(rustJsonConst(src, 'CLOUD_DANGER_JSON') || 'null');
  ok(!!j && JSON.stringify(j) === JSON.stringify(MANIFEST.DANGER_KEYS), '牙内 A6');
}
teeth(assertA6, CLM, 'r#"[\"handler\",\"code\"', 'r#"[\"handler\",\"code2\"', '牙3 DANGER_KEYS 混入非法项 → A6 红');
function assertA9(src) { ok(/f == f\.trunc\(\) && f\.abs\(\) < 1e15/.test(src) && /f as i64/.test(src), '牙内 A9'); }
teeth(assertA9, CLM, 'f == f.trunc() && f.abs() < 1e15', 'f != f.trunc() || f.abs() >= 1e15',
  '牙4 canonical_json 数字语义失守 → A9 红');
function assertA11(src) { ok(/as_bool\(\)\) != Some\(true\)/.test(src), '牙内 A11'); }
teeth(assertA11, CLM, 'if e.get("on").and_then(|v| v.as_bool()) != Some(true) {',
  'if false {', '牙5 摘显式 true 守卫 → A11 红');
function assertA12(src) {
  ok(/file_name\(\)\.map\(\|n\| n == CACHE_DIR\)/.test(src)
    && /parent\(\)\.map\(\|p\| p == base_abs\)/.test(src), '牙内 A12');
}
teeth(assertA12, CLM, 'let safe = root_abs.file_name().map(|n| n == CACHE_DIR).unwrap_or(false)\n        && root_abs.parent().map(|p| p == base_abs).unwrap_or(false);',
  'let safe = true;', '牙6 摘 reset 安全性先核 → A12 红');

// ==================================================================
// 结果统计必须等 B 组异步断言全部落地后再打（否则统计/退出码会漏报 B 组红）
// ==================================================================
bRun.then(() => {
  section('结果');
  console.log('\n通过 ' + pass + ' / 失败 ' + fail);
  if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
  console.log('_check_v3250_cloud_local.js 全绿');
}).catch((e) => { console.log('门禁异常：' + (e && e.message)); process.exit(1); });
