'use strict';
/* ============================================================================
 * _check_v3280_sync_engine.js —— v3.28.0「sync 引擎收口」专项门禁
 *
 * 背景（迁移第五批·下，sync 家族 11/11 收口）：
 *   sync_engine.rs 5 通道：
 *     gitsync_test（REST 连通性，github/gitee 双适配 + 限流头缓存）
 *     gitsync_now（§5.1 状态机 + 4005 重试一轮 + 6001 冲突副本 + inFlight 互斥）
 *     gitsync_status（dirty/conflicts/rate/cli/auth 展示性状态）
 *     gitsync_history（提交历史 ≤100）
 *     gitsync_conflict_resolve（冲突三选；缺席则 6001 不可操作——「入口断」跨端变体）
 *
 * ★ 架构拍板（红线必须钉死）：
 *   Rust 侧统一系统 git CLI + 环境变量凭据注入：
 *     · credential.helper= 先清空再挂 helper（禁 wincred/store 落凭据）
 *     · helper 片段只含 $GLEAN_SYNC_USER/$GLEAN_SYNC_PASS 引用，绝不内嵌密文
 *     · GIT_TERMINAL_PROMPT=0 防交互挂起
 *     · remote URL 恒净（https://host/o/r.git，绝不拼凭据）
 *     · 冲突就地解决 + 借 MERGE_HEAD 双亲合并提交（修正 Electron CLI 通道推拒缺陷）
 *
 * 覆盖：
 *   A 静态：桥 REAL 5 映射 / PENDING_PREFIX 集合恰等 / lib.rs 5 注册 /
 *     ★跨源通道集合逐字相等（sync:* 11）/ 凭据注入红线四件套 / 4005 重试 /
 *     冲突副本与 meta 映射 / inFlight / state 落盘 / 历史限幅 / 分类器锚
 *   B vm 真跑桥：5 通道路由 + PENDING 边界（uploadImage 仍 PENDING / listImageRepo 降级 []）
 *   C 带牙（9 组）：摘 REAL 映射 / 摘 credential.helper= 重置 / 摘 GIT_TERMINAL_PROMPT /
 *     摘 4005 retry / 摘 .conflict- 副本 / PENDING 塞回 getSync / remote URL 拼凭据 / 摘 lastSyncedAt
 *
 * 口径：fs 直读 bridge.js 与 Rust 源；不读 renderer.js（E2 基线不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const SE = read('tauri-poc/src-tauri/src/sync_engine.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');
const IDX = read('sync/index.js');          // Electron 真源（通道注册）
const GENG = read('sync/git-engine.js');    // Electron 引擎（语义锚）
const GCLI = read('sync/gitcli.js');        // Electron CLI 分类器（文案锚）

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

const NET_PRE = fnBody(SE, 'fn net_prepend');
const REMOTE_URL = fnBody(SE, 'fn remote_url(platform');
const CLI_PUSH = fnBody(SE, 'fn cli_push');
const CLI_MERGE = fnBody(SE, 'fn cli_merge');
const RUN_SYNC = fnBody(SE, 'fn run_sync(');
const CLI_FETCH = fnBody(SE, 'fn cli_fetch');
const NOW_INNER = fnBody(SE, 'async fn gitsync_now_inner');
const TEST_CMD = fnBody(SE, 'pub async fn gitsync_test');
const STATUS_CMD = fnBody(SE, 'pub async fn gitsync_status');
const HISTORY_CMD = fnBody(SE, 'pub fn gitsync_history');
const RESOLVE_CMD = fnBody(SE, 'pub fn gitsync_conflict_resolve');
const ULS = fnBody(SE, 'fn update_library_state');
const CLASSIFY = fnBody(SE, 'fn classify_cli_error');

// ==================================================================
section('A 静态：桥映射 + 跨源通道集合 + 凭据红线');

// A1：桥 REAL 5 映射
ok(/testSyncConnection: 'gitsync_test'/.test(BR) && /syncNow: 'gitsync_now'/.test(BR)
  && /getSyncStatus: 'gitsync_status'/.test(BR) && /getSyncHistory: 'gitsync_history'/.test(BR)
  && /resolveConflict: 'gitsync_conflict_resolve'/.test(BR),
  'A1 桥 REAL 5 映射（test/now/status/history/conflict:resolve）');

// A2：PENDING_PREFIX 集合恰等 []（迁移收官）；引擎 5 名与旧前缀绝不在册
//   v3.29.0 加强（不删）：图床 3 名（uploadImage/uploadImageFromDataUrl/listImageRepo）已迁 → 摘 'uploadImage'
//   v3.30.0 加强（不删）：scene 2 通道已迁 → 摘 'scene'
//   v3.31.0 加强（不删）：aiMcp 5 通道已迁 → 摘 'aiMcp'，清单收官清零
(function a2() {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(BR);
  const names = pm ? (pm[1].match(/'[^']+'/g) || []).map((s) => s.slice(1, -1)) : [];
  ok(pm && names.length === 0
    && !names.includes('syncNow') && !names.includes('getSyncStatus') && !names.includes('getSyncHistory')
    && !names.includes('testSync') && !names.includes('getSync') && !names.includes('sync') && !names.includes('cloud')
    && !names.includes('uploadImage') && !names.includes('scene') && !names.includes('aiMcp'),
    'A2（v3.31.0 加强）PENDING_PREFIX 恰等 []（引擎 5 名 + 图床 3 名 + scene 2 名 + aiMcp 5 名全摘）',
    names.join(','));
})();

// A3：lib.rs 5 注册
ok(LB.includes('sync_engine::gitsync_test,') && LB.includes('sync_engine::gitsync_now,')
  && LB.includes('sync_engine::gitsync_status,') && LB.includes('sync_engine::gitsync_history,')
  && LB.includes('sync_engine::gitsync_conflict_resolve,') && LB.includes('mod sync_engine;'),
  'A3 lib.rs mod sync_engine + 5 命令注册');

// A4：★跨源通道集合逐字相等——Electron sync/index.js ipcMain.handle('sync:*'/'image:*')
//   的 sync 家族 11 通道 ↔ 桥 REAL 11 名（sync_migrate 6 + sync_engine 5）
(function a4() {
  const electron = new Set((IDX.match(/ipcMain\.handle\('([^']+)'/g) || [])
    .map((s) => s.replace("ipcMain.handle('", '').replace(/'$/, ''))
    .filter((c) => c.startsWith('sync:')));
  const bridgeMap = {
    getSyncConfig: 'sync:config:get', setSyncConfig: 'sync:config:set',
    setSyncToken: 'sync:token:set', clearSyncToken: 'sync:token:clear',
    setSyncPassword: 'sync:password:set', clearSyncPassword: 'sync:password:clear',
    testSyncConnection: 'sync:test', syncNow: 'sync:now',
    getSyncStatus: 'sync:status', getSyncHistory: 'sync:history',
    resolveConflict: 'sync:conflict:resolve',
  };
  const rust = new Set(Object.values(bridgeMap));
  const miss = [...electron].filter((c) => !rust.has(c));
  const extra = [...rust].filter((c) => !electron.has(c));
  ok(electron.size === 11 && rust.size === 11 && miss.length === 0 && extra.length === 0,
    'A4 sync 家族 11 通道跨源集合逐字相等（Electron sync:index ↔ 桥 REAL ↔ Rust gitsync_*）',
    miss.length ? '缺 ' + miss.join(',') : (extra.length ? '多 ' + extra.join(',') : ''));
})();

// A5：凭据注入红线四件套（本批安全核心）
ok(NET_PRE.includes('"credential.helper=".into()') && NET_PRE.includes('format!("credential.helper={}", CRED_HELPER)'),
  'A5a credential.helper= 先清空再挂 helper（禁系统 credential store 落凭据）');
// ★ A5e：第二个 -c 的取值是「key=value」整串。裸 helper 片段会被 git 当成配置键
//   → `fatal: key does not contain a section: !f(){ echo username`（v3.28.0 真机探针实测栽在这）
ok(/"-c"\.into\(\)\s*,\s*format!\("credential\.helper=\{\}", CRED_HELPER\)/.test(NET_PRE)
  && !/"-c"\.into\(\)\s*,\s*CRED_HELPER\.into\(\)/.test(NET_PRE),
  'A5e helper 以 key=value 整串进 -c（裸片段会被 git 当配置键 fatal，单测片段存在断言抓不住）');
ok(/CRED_HELPER: &str = "!f\(\)\{ echo username=\$GLEAN_SYNC_USER; echo password=\$GLEAN_SYNC_PASS; \};f"/.test(SE)
  && !SE.includes('CRED_HELPER: &str = "!f(){ echo username=ghp_'),
  'A5b helper 片段只含环境变量引用，绝不内嵌密文');
ok(NET_PRE.includes('"GIT_TERMINAL_PROMPT", "0"') && NET_PRE.includes('Creds::Ssh => (Vec::new(), Vec::new())'),
  'A5c GIT_TERMINAL_PROMPT=0 防挂起；ssh 模式零注入（凭据交给 ssh-agent）');
ok(REMOTE_URL.includes('format!("https://{}/{}/{}.git", host, owner, repo)')
  && !REMOTE_URL.includes('pass') && !REMOTE_URL.includes('token')
  && SE.includes('fn ssh_remote_url') && fnBody(SE, 'fn ssh_remote_url').includes('git@{}:{}/{}.git'),
  'A5d remote URL 恒净（https://host/o/r.git 与 git@host:o/r.git，绝不拼凭据）');

// A6：4005 重试一轮（§5.1 步骤 11）
ok(CLI_PUSH.includes('with_retry()') && RUN_SYNC.includes('if !e.retry') && RUN_SYNC.includes('invoke()'),
  'A6 push 被拒 4005 → runSync 回 fetch 重跑一轮（限一轮）');

// A7：冲突语义逐字（与 Electron git-engine.js conflictMeta / 副本形态对齐）
ok(SE.includes('"content" => ("content".to_string(), true)')
  && SE.includes('"ours-deleted" => ("delete-modify".to_string(), false)')
  && SE.includes('"theirs-deleted" => ("modify-delete".to_string(), true)')
  && CLI_MERGE.includes('.conflict-') && CLI_MERGE.includes('.restored-')
  && GENG.includes("'ours-deleted'") && GENG.includes('delete-modify'),
  'A7 冲突 meta 映射 + .conflict-/.restored- 副本形态与 Electron 逐字对齐');

// A8：merge 态内就地解决 + 双亲合并提交（本批对 Electron CLI 通道的修正）
ok(CLI_MERGE.includes(':2:{}') && CLI_MERGE.includes(':3:{}') && !CLI_MERGE.includes('"merge", "--abort"')
  && CLI_MERGE.includes('"add", "-A"') && CLI_MERGE.includes('"commit", "-m", &msg'),
  'A8 冲突就地解决（:2:/:3: stage 读取，无 abort）+ add -A + commit 借 MERGE_HEAD 双亲提交');

// A9：inFlight 互斥（6002）
ok(/static IN_FLIGHT: AtomicBool/.test(SE) && SE.includes('IN_FLIGHT.swap(true, Ordering::SeqCst)')
  && SE.includes('"有同步正在进行中，请稍候"') && IDX.includes("'有同步正在进行中，请稍候'"),
  'A9 inFlight 互斥锁 + 6002 人话文案与 Electron 逐字');

// A10：state 落盘（lastSyncedAt 恒更 + lastError）
ok(ULS.includes('lastSyncedAt') && NOW_INNER.includes('"lastError"') && SE.includes('STATE_NAME: &str = "sync-state.json"'),
  'A10 sync-state.json 展示性落盘（lastSyncedAt/lastResult/lastError）');

// A11：分类器冻结语义锚（gitcli.js 文案逐字）
ok(CLASSIFY.includes('"系统未安装 git，SSH 同步模式不可用"') && CLASSIFY.includes('"Host key verification failed"')
  && CLASSIFY.includes('take(400)') && GCLI.includes('text.slice(0, 400)')
  && CLASSIFY.includes('redact_secrets(&text)'),
  'A11 CLI 错误分类器冻结文案 + 400 字截断 + redact 前置（与 gitcli.js 对齐）');

// A12：status 展示性字段全量
ok(STATUS_CMD.includes('"dirtyCount"') && STATUS_CMD.includes('"conflictsPending"')
  && STATUS_CMD.includes('"hasGitCli"') && STATUS_CMD.includes('"gitCliVersion"')
  && STATUS_CMD.includes('"rateRemaining"') && STATUS_CMD.includes('"auth"'),
  'A12 status 字段全量（dirty/conflicts/rate/cli/auth，与 Electron sync:status 同形）');

// A13：test 槽位分发 + 失败不拖垮整包
ok(TEST_CMD.includes('"target 必须是 image | sync | both"') && TEST_CMD.includes('"图床仓库尚未配置"')
  && TEST_CMD.includes('"当前库未绑定同步仓库"') && TEST_CMD.includes('"results"')
  && TEST_CMD.includes('请先粘贴 {} 私人令牌'),
  'A13 test 槽位分发（image/sync/both）+ 单槽失败逐项 ok:false');

// A14：history 限幅 1..100 + 空仓库 []
ok(/clamp\(1, 100\)/.test(HISTORY_CMD) && SE.includes('return Vec::new(); // 空仓库（无 commit）'),
  'A14 history limit clamp(1,100) + 空仓库 []');

// A15：resolve 冲突三选 + 路径防线
ok(RESOLVE_CMD.includes('"rel 不合法"') && RESOLVE_CMD.includes('"choice 必须是 local | remote | both"')
  && RESOLVE_CMD.includes('rel.contains("..")') && RESOLVE_CMD.includes('safe_join(&lib_path, &rel)')
  && RESOLVE_CMD.includes('"路径越界，已拒绝"')
  && RESOLVE_CMD.includes('"未找到该文件的冲突记录，请重新执行一次同步"'),
  'A15 conflict:resolve 三选 + rel 校验 + safeJoin 越界拒 + 兜底文案逐字');

// A16：素材隔离防线（porcelain 过滤 + is_material_rel 判据）
ok(SE.includes('fn is_material_rel') && SE.includes('t == "素材" || t.starts_with("素材/")')
  && SE.includes('is_material_rel(&path)'),
  'A16 素材顶层目录 porcelain 过滤（storyboard 防线②跨端平移）');

// A17：cargo test 引擎真跑单测在册（4 只真实 git 全流程）
ok(/fn engine_full_cycle_pull_then_push/.test(SE) && /fn engine_diverge_conflict_then_resolve/.test(SE)
  && /fn engine_empty_library_empty_remote/.test(SE) && /fn engine_first_sync_both_nonempty_unrelated_merge/.test(SE),
  'A17 cargo test 4 只真实 git 临时仓全流程真跑在册');

// A18：vault 使用路径（1005 自动清节）
ok(SE.includes('"凭据无法在本机解密（换机或重装系统后属正常现象），请重新粘贴 Token"')
  && SE.includes('"Gitee 账密无法在本机解密，请重新设置"')
  && SE.includes('凭据算法不受支持，请重新粘贴 Token')
  && SE.includes('save_config_at(&config_dir(app), cfg, None)'),
  'A18 vault 使用路径：解密失败 1005 + 自动清节落盘（vault.js 失效路径）');

// A19：超时口径（fetch/push/merge 120s；gitcli.js GIT_TIMEOUT 120000）
ok(/GIT_TIMEOUT_MS: u64 = 120000/.test(SE) && GCLI.includes('GIT_TIMEOUT = 120000'),
  'A19 git 操作超时 120000ms 与 gitcli.js 逐字');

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
  await B.win.api.syncNow({ libraryId: 'lib1' }); await tick();
  const c1 = B.calls[B.calls.length - 1] || [];
  ok(c1[0] === 'gitsync_now' && c1[1].args[0] && c1[1].args[0].libraryId === 'lib1',
    'B1 syncNow(args) → gitsync_now 位置透传');
  await B.win.api.getSyncStatus(); await tick();
  const c2 = B.calls[B.calls.length - 1] || [];
  ok(c2[0] === 'gitsync_status', 'B2 getSyncStatus → gitsync_status（对象型信封不再截胡）');
  await B.win.api.testSyncConnection('both'); await tick();
  const c3 = B.calls[B.calls.length - 1] || [];
  ok(c3[0] === 'gitsync_test' && c3[1].args[0] === 'both', 'B3 testSyncConnection(target) → gitsync_test');
  await B.win.api.getSyncHistory({ limit: 50 }); await tick();
  const c4 = B.calls[B.calls.length - 1] || [];
  ok(c4[0] === 'gitsync_history' && c4[1].args[0].limit === 50, 'B4 getSyncHistory → gitsync_history');
  await B.win.api.resolveConflict({ rel: 'a.md', choice: 'remote' }); await tick();
  const c5 = B.calls[B.calls.length - 1] || [];
  ok(c5[0] === 'gitsync_conflict_resolve' && c5[1].args[0].choice === 'remote', 'B5 resolveConflict → gitsync_conflict_resolve');
  // PENDING 边界（v3.29.0 加强：图床 3 通道已迁 REAL，翻转原「仍 PENDING」断言为「真路由」）
  const up = await B.win.api.uploadImage({ rel: 'a.png' });
  const cu = B.calls[B.calls.length - 1] || [];
  ok(cu[0] === 'imageupload_file' && cu[1].args[0] && cu[1].args[0].rel === 'a.png'
    && up && up.ok === true,
    'B6 uploadImage({rel}) → imageupload_file（v3.29.0 翻转：不再 PENDING）');
  await B.win.api.uploadImageFromDataUrl({ dataUrl: 'data:image/png;base64,QQ==' }); await tick();
  const cd = B.calls[B.calls.length - 1] || [];
  ok(cd[0] === 'imageupload_data' && cd[1].args[0].dataUrl.indexOf('base64') > 0,
    'B6b uploadImageFromDataUrl → imageupload_data（v3.29.0 新钉）');
  const lr = await B.win.api.listImageRepo({ page: 2 });
  const cl = B.calls[B.calls.length - 1] || [];
  ok(cl[0] === 'imagelist' && cl[1].args[0].page === 2,
    'B7 listImageRepo({page}) → imagelist（v3.29.0 翻转：不再静默 [] 降级）');
  const ip = await B.win.api.importSample;
  ok(typeof ip === 'function', 'B8 既有特例入口不受影响（importSample 直达）');
})();

// ==================================================================
section('C 带牙（9 组，变异自证）');

teeth((src) => ok(/testSyncConnection: 'gitsync_test'/.test(src), '牙内 A1'),
  BR, "testSyncConnection: 'gitsync_test',", "testSyncConnection: 'gitsync_test_old',",
  '牙1 摘桥 testSync 映射 → A1 红');

teeth((src) => {
  const b = fnBody(src, 'fn net_prepend');
  ok(b.includes('"credential.helper=".into()'), '牙内 A5a');
}, SE, '"credential.helper=".into()', '"credential.helperx".into()',
  '牙2 credential.helper= 重置失守（系统 credential store 可能吃凭据）→ A5a 红');

teeth((src) => {
  const b = fnBody(src, 'fn net_prepend');
  ok(b.includes('"GIT_TERMINAL_PROMPT", "0"'), '牙内 A5c');
}, SE, '("GIT_TERMINAL_PROMPT", "0".to_string())', '("GIT_TERMINAL_PROMPTX", "0".to_string())',
  '牙3 GIT_TERMINAL_PROMPT=0 失守（交互挂起风险）→ A5c 红');

teeth((src) => {
  const b = fnBody(src, 'fn cli_push');
  ok(b.includes('with_retry()'), '牙内 A6');
}, SE, 'if e.code == E_PUSH_REJECTED {\n        e = e.with_retry();', 'if e.code == E_PUSH_REJECTED {\n        let _ = e;',
  '牙4 摘 4005 retry 信号 → A6 红');

teeth((src) => {
  const b = fnBody(src, 'fn cli_merge');
  ok(b.includes('.conflict-'), '牙内 A7');
}, SE, '.conflict-', '.confict-',
  '牙5 冲突副本命名失守 → A7 红');

teeth((src) => {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(src);
  ok(pm && !/'getSync'/.test(pm[1]) && !/'syncNow'/.test(pm[1]), '牙内 A2');
}, BR, 'var PENDING_PREFIX = [];', "var PENDING_PREFIX = [\n    'getSync'\n  ];",
  '牙6 PENDING 塞回 getSync 前缀（会把 getSyncStatus 截进降级）→ A2 红');

teeth((src) => {
  const b = fnBody(src, 'fn remote_url(platform');
  ok(b.includes('format!("https://{}/{}/{}.git", host, owner, repo)'), '牙内 A5d');
}, SE, 'format!("https://{}/{}/{}.git", host, owner, repo)', 'format!("https://{}:{}@{}/{}.git", user, pass, host, owner, repo)',
  '牙7 remote URL 拼凭据（红线失守）→ A5d 红');

teeth((src) => {
  const b = fnBody(src, 'fn update_library_state');
  ok(b.includes('lastSyncedAt'), '牙内 A10');
}, SE, 'merged.insert("lastSyncedAt".into(), json!(now_iso()));', 'let _ = now_iso();',
  '牙8 摘 lastSyncedAt 落盘 → A10 红');

// 牙9：裸片段喂回 -c（v3.28.0 真机探针实测的原始缺陷形态）——A5e 必红
teeth((src) => {
  const b = fnBody(src, 'fn net_prepend');
  ok(/format!\("credential\.helper=\{\}", CRED_HELPER\)/.test(b), '牙内 A5e');
}, SE, 'format!("credential.helper={}", CRED_HELPER)', 'CRED_HELPER.into()',
  '牙9 helper 裸片段进 -c（git 报 key does not contain a section）→ A5e 红');

// ==================================================================
section('结果');
bGroup.then(() => {
  console.log('\n----------------------------------------');
  console.log('v3.28.0 sync 引擎收口门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
  process.exit(0);
}).catch((e) => { console.error('B 组异常：', e); process.exit(1); });
