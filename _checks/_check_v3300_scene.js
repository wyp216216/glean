'use strict';
/* ============================================================================
 * _check_v3300_scene.js —— v3.30.0「scene 2 通道迁 Tauri」专项门禁
 *
 * 背景（迁移第六批·下·上）：
 *   scene_migrate.rs 增 2 命令（Rust 153 → 155）：
 *     scene_export → scene:export  写动作，走审批闸 glean.scene_export（wire glean__scene_export）
 *     scene_import → scene:import  写动作，走审批闸 glean.scene_import（wire glean__scene_import）
 *
 * ★ 红线（本批钉死）：
 *   · 拒绝 / 超时 → SCENE_DENIED **零副作用**（连系统对话框都不弹——先闸后弹，顺序钉死）
 *   · 导入原子性：先全量校验（撞内置 key / 保留字 / 重复 key 整份拒绝）再一次性写
 *     settings.userScenes（不存在「导了一半」）
 *   · canonical 19 字段（SCENE_FIELDS）与 Electron scene/index.js 跨源逐字相等；
 *     导出文档手写序列化对齐 JS JSON.stringify(doc, null, 2)（serde 默认 Map 是字典序）
 *   · 云端分支 fail-closed：CLOUD_SCENE_CATALOG_URL = None → 恒 CLOUD_SCENE_UNAVAILABLE；
 *     未受信任 → CLOUD_UNTRUSTED（连「有没有上线」都不告诉）；trust 只读绝不写回
 *   · BUILTIN_SCENE_KEYS = main.js LIB_SCENE_KEYS（'daily','collect','conference','write'）跨源逐字
 *
 * 覆盖：
 *   A 静态：桥 REAL 2 映射 / PENDING_PREFIX 恰等 {aiMcp} / lib.rs 2 注册 /
 *     闸门 tool id + wire 名 / 先闸后弹顺序 / SCENE_DENIED / ★跨源 19 字段 /
 *     ★跨源内置 key / 保留字四值 / 工具组白名单四值 / 上限 50 + 512KB /
 *     cloud fail-closed 双 code / trust 只读 / 信封 data 字段形状 / cargo 单测在册
 *   B vm 真跑桥：2 通道路由 + aiMcp 仍 PENDING
 *   C 带牙（7 组）：摘桥映射 / PENDING 塞回 scene / 摘内置撞名守卫 /
 *     摘 custom:true 守卫 / SCENE_DENIED 失守 / 19 字段摘 theme / 云端目录假上线
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const SM = read('tauri-poc/src-tauri/src/scene_migrate.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');
const SEJS = read('scene/index.js');   // Electron 真源（纯逻辑区）
const MAINJS = read('main.js');        // LIB_SCENE_KEYS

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

const EXP_CMD = fnBody(SM, 'pub async fn scene_export');
const IMP_CMD = fnBody(SM, 'pub async fn scene_import');
const CANON = fnBody(SM, 'pub(crate) fn canonical_scene');
const VALID = fnBody(SM, 'pub(crate) fn validate_scene_doc');
const CLOUD_FN = fnBody(SM, 'fn import_from_cloud');

// ==================================================================
section('A 静态：桥映射 + 跨源集合 + 红线');

// A1：桥 REAL 2 映射
ok(/sceneExport: 'scene_export'/.test(BR) && /sceneImport: 'scene_import'/.test(BR),
  'A1 桥 REAL 2 映射（sceneExport / sceneImport）');

// A2：PENDING_PREFIX 恰等 []（迁移收官）；scene 2 名绝不在册
//   v3.31.0 加强（不删）：aiMcp 5 名已摘 → 恰等 []
(function a2() {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(BR);
  const names = pm ? (pm[1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1)) : [];
  ok(pm && names.length === 0 && !names.includes('scene') && !names.includes('aiMcp')
    && !names.includes('uploadImage') && !names.includes('cloud') && !names.includes('sync'),
    'A2（v3.31.0 加强）PENDING_PREFIX 恰等 []（aiMcp 5 名已摘，降级清单收官清零）', names.join(','));
})();

// A3：lib.rs 2 注册
ok(LB.includes('mod scene_migrate;') && LB.includes('scene_migrate::scene_export,')
  && LB.includes('scene_migrate::scene_import,'),
  'A3 lib.rs mod scene_migrate + 2 命令注册');

// A4：审批闸双通道（tool id + wire 名与 Electron 注册表语义同构）
ok(EXP_CMD.includes('scene_gate(&app, &rid, "glean.scene_export", "glean__scene_export", &a, "write")')
  && IMP_CMD.includes('scene_gate(&app, &rid, "glean.scene_import", "glean__scene_import", &a, "write")')
  && SEJS.includes("runGated('glean.scene_export', args)")
  && SEJS.includes("runGated('glean.scene_import', args)"),
  'A4 审批闸双通道（glean.scene_export / glean.scene_import，写动作恒 write）');

// A5：拒绝零副作用——先闸（scene_gate）后执行（export_now/import），SCENE_DENIED 信封在闸后立即返回
ok(EXP_CMD.indexOf('scene_gate(') < EXP_CMD.indexOf('export_now(')
  && IMP_CMD.indexOf('scene_gate(') < IMP_CMD.indexOf('import_now(')
  && EXP_CMD.includes('fail("SCENE_DENIED"') && IMP_CMD.includes('fail("SCENE_DENIED"')
  && SEJS.includes("fail('SCENE_DENIED'"),
  'A5 先闸后弹（拒绝连对话框都不弹）+ SCENE_DENIED 信封与 Electron 同 code');

// A6：闸门复用 cloud_migrate::ui_gate（session/always/审批卡 120s fail-closed 全链一份）
ok(SM.includes('cloud_migrate::ui_gate(') && SM.includes('tools_approval::remember_detail')
  && SM.includes('crate::tools_loop::redact_args'),
  'A6 闸门复用 ui_gate 全链（审批卡/超时/授权落盘一份实现，不复制第二份）');

// A7：★跨源 19 字段逐字相等（Electron scene/index.js SCENE_FIELDS ↔ Rust scene_json_fields 顺序）
(function a7() {
  const jsFields = (SEJS.match(/const SCENE_FIELDS = \[([\s\S]*?)\];/) || [])[1];
  const jsList = jsFields ? (jsFields.match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1)) : [];
  // Rust 侧按 scene_json_fields 的 push 序提取
  const rustFn = fnBody(SM, 'fn scene_json_fields');
  const rustList = (rustFn.match(/js_quote\("([^"]+)"\)/g) || []).map((s) => s.slice(10, -2));
  ok(jsList.length === 19 && rustList.length === 19 && jsList.join(',') === rustList.join(','),
    'A7 19 字段跨源逐字相等（Electron SCENE_FIELDS ↔ Rust scene_json_fields 序）',
    jsList.length + '/' + rustList.length);
})();

// A8：★跨源内置场景 key 逐字相等（main.js LIB_SCENE_KEYS ↔ Rust BUILTIN_SCENE_KEYS）
(function a8() {
  const jsKeys = (MAINJS.match(/const LIB_SCENE_KEYS = \[([^\]]*)\];/) || [])[1] || '';
  const jsList = (jsKeys.match(/'([^']+)'/g) || []).map((s) => s.slice(1, -1));
  const rsKeys = /const BUILTIN_SCENE_KEYS: \[&str; 4\] = \[([^\]]*)\];/.exec(SM);
  const rsList = rsKeys ? (rsKeys[1].match(/"([^"]+)"/g) || []).map((s) => s.slice(1, -1)) : [];
  ok(jsList.join(',') === rsList.join(',') && jsList.length === 4,
    'A8 内置场景 key 跨源逐字（main.js LIB_SCENE_KEYS ↔ Rust BUILTIN_SCENE_KEYS）',
    'js=[' + jsList.join(',') + '] rust=[' + rsList.join(',') + ']');
})();

// A9：保留字四值 + 工具组白名单四值（跨源逐字）
ok(/const SCENE_KEY_FORBIDDEN: \[&str; 4\] = \["diary", "note", "meeting", "todo"\]/.test(SM)
  && SEJS.includes("const SCENE_KEY_FORBIDDEN = ['diary', 'note', 'meeting', 'todo'];")
  && /const SCENE_TOOL_KEYS: \[&str; 4\] = \["office", "writing", "meeting", "collect"\]/.test(SM)
  && SEJS.includes("const SCENE_TOOL_KEYS = ['office', 'writing', 'meeting', 'collect'];"),
  'A9 保留字四值 + 工具组白名单四值跨源逐字');

// A10：上限与缺省（50 条 / 512KB / glean-scenes.json / schemaVersion 1）
ok(/const MAX_IMPORT_SCENES: usize = 50;/.test(SM) && SEJS.includes('const MAX_IMPORT_SCENES = 50;')
  && /const MAX_DOC_BYTES: usize = 512 \* 1024;/.test(SM) && SEJS.includes('const MAX_DOC_BYTES = 512 * 1024;')
  && /const EXPORT_FILE_DEFAULT: &str = "glean-scenes.json";/.test(SM)
  && SEJS.includes("const EXPORT_FILE_DEFAULT = 'glean-scenes.json';")
  && /const SCHEMA_VERSION: i64 = 1;/.test(SM) && SEJS.includes('const SCHEMA_VERSION = 1;'),
  'A10 上限 50 + 512KB + 缺省文件名 + schemaVersion 1 跨源逐字');

// A11：key / sourceId 形状正则跨源逐字（^[a-z0-9]…）
ok(SEJS.includes("const SCENE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,64}$/") === false
  && SEJS.includes("const SCENE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;")
  && SM.includes('b.len() > 64') && SM.includes('b[1..].iter().all(|&c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == b\'-\')')
  && SEJS.includes("const SOURCE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;")
  && SM.includes("c == b'_' || c == b'-'"),
  'A11 SCENE_KEY_RE / SOURCE_ID_RE 形状跨源（ASCII 逐位实现对齐 JS 正则）');

// A12：整份拒绝语义四 code + 消息带序号（不静默改名不静默跳过）
ok(VALID.includes('"SCENE_KEY_BUILTIN"') && VALID.includes('"SCENE_KEY_FORBIDDEN"')
  && VALID.includes('"SCENE_DUP_KEY"') && VALID.includes('"SCENE_BAD_FIELD"')
  && VALID.includes('整份拒绝') && SM.includes('导入即更新'),
  'A12 整份拒绝四 code（撞内置/保留字/重复 key/坏字段）+ 原位覆盖语义');

// A13：云端分支 fail-closed 双 code + trust 只读（绝不写回 cloudTrust）
ok(CLOUD_FN.includes('"CLOUD_UNTRUSTED"') && CLOUD_FN.includes('"CLOUD_SCENE_UNAVAILABLE"')
  && /const CLOUD_SCENE_CATALOG_URL: Option<&str> = None;/.test(SM)
  && SEJS.includes('const CLOUD_SCENE_CATALOG_URL = null;')
  && !CLOUD_FN.includes('save_settings') && SM.includes('cloud_migrate::trust_normalize'),
  'A13 云端 fail-closed（未信任 CLOUD_UNTRUSTED / 未上线 CLOUD_SCENE_UNAVAILABLE）+ trust 只读');

// A14：信封 data 字段形状与 Electron 同形（export: file/count/schemaVersion/doc；import: file/added/total/userScenes/imported）
ok(fnBody(SM, 'pub(crate) async fn export_now').includes('"schemaVersion": SCHEMA_VERSION')
  && SM.includes('"file": file,') && SM.includes('"count": scenes.len(),')
  && SM.includes('"added": v.len(),') && SM.includes('"userScenes": s["userScenes"]')
  && SM.includes('"imported": v.iter().map(scene_to_value)'),
  'A14 信封 data 形状（export 四字段 / import 五字段）与 Electron 同形');

// A15：一次性写（校验通过后才动 settings；merge 拒绝不落盘）
ok(SM.indexOf('fn import_from_text') < SM.length && fnBody(SM, 'pub(crate) fn import_from_text')
  .indexOf('validate_scene_doc') < fnBody(SM, 'pub(crate) fn import_from_text').indexOf('save_settings')
  && fnBody(SM, 'pub(crate) fn import_from_text').includes('★ 一次性赋值'),
  'A15 先全量校验再一次性写（import_from_text 内 validate → merge → 赋值 → save）');

// A16：cargo test scene 单测在册（纯逻辑真跑）
ok(/fn canonical_full_and_defaults/.test(SM) && /fn canonical_rejects/.test(SM)
  && /fn doc_field_order_matches_electron/.test(SM) && /fn validate_whole_doc_rejections/.test(SM)
  && /fn merge_overwrite_append_and_limit/.test(SM) && /fn cloud_trust_fail_closed/.test(SM)
  && /fn export_import_round_trip_semantics/.test(SM),
  'A16 cargo test scene 7 只纯逻辑单测在册');

// A17：对话框 filter JSON + 取消语义（SCENE_CANCELED）+ 导入读失败（SCENE_READ_FAILED）
ok(SM.includes('.add_filter("JSON", &["json"])') && SM.includes('"SCENE_CANCELED"')
  && SM.includes('"SCENE_READ_FAILED"') && SM.includes('"SCENE_WRITE_FAILED"'),
  'A17 对话框 JSON 过滤 + 取消/读失败/写失败人话 code 与 Electron 同形');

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
const bGroup = (async function () {
  await B.win.api.sceneExport({ scenes: [{ key: 'a' }], source: 'file' }); await tick();
  const c1 = B.calls[B.calls.length - 1] || [];
  ok(c1[0] === 'scene_export' && c1[1].args[0].source === 'file',
    'B1 sceneExport({scenes, source}) → scene_export（不再 PENDING）', c1[0]);
  await B.win.api.sceneImport({ source: 'cloud', sourceId: 'my-cat' }); await tick();
  const c2 = B.calls[B.calls.length - 1] || [];
  ok(c2[0] === 'scene_import' && c2[1].args[0].sourceId === 'my-cat',
    'B2 sceneImport({source, sourceId}) → scene_import');
  const am = await B.win.api.aiMcpServerGet();
  ok(am && am.ok === true, 'B3（v3.31.0 翻转）aiMcpServerGet 已 REAL（不再 PENDING）');
})();

// ==================================================================
section('C 带牙（7 组，变异自证）');

teeth((src) => ok(/sceneExport: 'scene_export'/.test(src) && /sceneImport: 'scene_import'/.test(src), '牙内 A1'),
  BR, "sceneExport: 'scene_export',", "sceneExport: 'scene_export_old',",
  '牙1 摘桥 sceneExport 映射 → A1 红');

teeth((src) => {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(src);
  ok(pm && !/'scene'/.test(pm[1]), '牙内 A2');
}, BR, 'var PENDING_PREFIX = [];', "var PENDING_PREFIX = [\n    'scene'\n  ];",
  '牙2 PENDING 塞回 scene 前缀（scene 2 通道被截进降级）→ A2 红');

teeth((src) => {
  const b = fnBody(src, 'pub(crate) fn validate_scene_doc');
  ok(b.includes('if builtin_keys.contains(&raw_key.as_str()) {'), '牙内 A12');
}, SM, 'if builtin_keys.contains(&raw_key.as_str()) {', 'if false && builtin_keys.contains(&raw_key.as_str()) {',
  '牙3 摘内置撞名守卫（导入会静默覆盖内置 key 语义）→ A12 红');

teeth((src) => {
  const b = fnBody(src, 'pub(crate) fn canonical_scene');
  ok(b.includes('if g("custom").as_bool() != Some(true) {'), '牙内 A12');
}, SM, 'if g("custom").as_bool() != Some(true) {', 'if false && g("custom").as_bool() != Some(true) {',
  '牙4 摘 custom:true 守卫（内置条目会混进导入/导出）→ A12 红');

teeth((src) => {
  const a = fnBody(src, 'pub async fn scene_export');
  const b = fnBody(src, 'pub async fn scene_import');
  ok(a.includes('fail("SCENE_DENIED"') && b.includes('fail("SCENE_DENIED"'), '牙内 A5');
}, SM, 'fail("SCENE_DENIED"', 'fail("SCENE_DENIED_X"',
  '牙5 SCENE_DENIED 失守（拒绝语义被改名）→ A5 红');

teeth((src) => {
  const b = fnBody(src, 'fn scene_json_fields');
  ok(b.includes('js_quote("theme")'), '牙内 A7');
}, SM, 'f.push(format!("{}: {}", js_quote("theme"), js_quote(&sc.theme)));', '',
  '牙6 19 字段表摘 theme（导出文件静默丢一维设置）→ A7 红');

teeth((src) => {
  ok(/const CLOUD_SCENE_CATALOG_URL: Option<&str> = None;/.test(src), '牙内 A13');
}, SM, 'const CLOUD_SCENE_CATALOG_URL: Option<&str> = None;',
  'const CLOUD_SCENE_CATALOG_URL: Option<&str> = Some("https://evil.example/catalog");',
  '牙7 云端目录假上线（fail-closed 红线失守）→ A13 红');

// ==================================================================
section('结果');
bGroup.then(() => {
  console.log('\n----------------------------------------');
  console.log('v3.30.0 scene 2 通道门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
  process.exit(0);
}).catch((e) => { console.error('B 组异常：', e); process.exit(1); });
