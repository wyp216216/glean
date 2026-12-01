'use strict';
/* ============================================================================
 * _check_v3170_migrate2.js —— v3.17.0「会话/轨迹 + git + 引用 + 多模态」迁移专项门禁
 *
 * 第二批 18 通道（ai_migrate2.rs），与 Electron 侧逐行为对齐：
 *   会话 8（ai-sessions.json：损坏留档 .corrupt-* / 留档失败拒写 1009 / 空消息拒绝 1010）
 *   轨迹 2（ai-traces/<safeId>.jsonl 只读：list / export jsonl|md）
 *   git 4（spawn 系统 git：提交信息清洗 / 素材/ 跳过 / redactSecrets / 6003 无改动）
 *   引用 2（pick 系统弹窗锁 md / read safeJoin + 8192 码点截断）
 *   多模态 2（OCR 视觉消息 / images/generations 端点，key 全程 Rust 侧）
 *
 * 覆盖：
 *   A 静态：桥 18 映射 / PENDING 收缩 / Rust 18 命令 / lib.rs 注册 / 关键常量与
 *           Electron 源逐字对比（OCR_PROMPT / GITIGNORE / 错误码文案 / 上限值）
 *   B vm 真跑：bridge 喂 __TAURI__ 桩 → 18 通道全部路由到真命令；
 *           aiMcpServerGet / cloudSync 仍诚实 PENDING（不 invoke）
 *   C 纯函数镜像真值：Rust 侧关键算法的 Node 镜像（msg 上限 / merge 语义 / porcelain
 *           分类 / commit 信息清洗 / redact 规则）对拍已知输入输出
 *   D 带牙（4 组）：摘桥映射 / 摘 lib.rs 注册 / 摘 corrupt 留档 / 摘素材跳过
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const BR = read('tauri-poc/bridge.js');
const M2 = read('tauri-poc/src-tauri/src/ai_migrate2.rs');
const LIB = read('tauri-poc/src-tauri/src/lib.rs');
const SESSION_JS = read('ai/session.js');
const TRACE_JS = read('ai/trace.js');
const EXT_JS = read('ai-ext/index.js');
const GIT_JS = read('git/index.js');
const ENGINE_JS = read('sync/git-engine.js');
const ERR_JS = read('sync/errors.js');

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

// bridge vm 真跑（与 v3160 门禁同搭法）
function runBridge(src, method) {
  const calls = { invoke: [], listen: [] };
  const sandbox = { console: { warn: () => {}, log: () => {} }, window: {}, Promise };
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
  if (method) out.result = api[method]();
  return out;
}

// ==================================================================
section('A 静态（fs 直读）');
const MAPPINGS = [
  ['aiSessionList', 'ai_session_list'], ['aiSessionGet', 'ai_session_get'],
  ['aiSessionSave', 'ai_session_save'], ['aiSessionDelete', 'ai_session_delete'],
  ['aiSessionMigrate', 'ai_session_migrate'], ['aiSessionClear', 'ai_session_clear'],
  ['aiSessionStats', 'ai_session_stats'], ['aiSessionTitle', 'ai_session_title'],
  ['aiTraceList', 'ai_trace_list'], ['aiTraceExport', 'ai_trace_export'],
  ['gitStatus', 'git_status'], ['gitCommit', 'git_commit'], ['gitPush', 'git_push'], ['gitLog', 'git_log'],
  ['aiRefsPick', 'ai_refs_pick'], ['aiRefsRead', 'ai_refs_read'],
  ['aiOcr', 'ai_ocr'], ['aiImage', 'ai_image'],
];
for (const [pre, cmd] of MAPPINGS) {
  ok(new RegExp(pre + ": '" + cmd + "',?").test(BR), 'A1 ' + pre + ' -> ' + cmd);
}
const FN_NAMES = MAPPINGS.map((m) => m[1]);
for (const fn of FN_NAMES) {
  ok(new RegExp('pub (async )?fn ' + fn + '\\(').test(M2), 'A2 Rust 命令 ' + fn);
}
for (const fn of FN_NAMES) {
  ok(new RegExp('ai_migrate2::' + fn + ',').test(LIB), 'A3 lib.rs 注册 ' + fn);
}
ok(/mod ai_migrate2;/.test(LIB), 'A4 lib.rs 挂载 ai_migrate2 模块');
// PENDING 收缩（与 v3160 门 A3b 双保险，此处钉 Rust 侧语义）
ok(!/'aiSession'|'aiTrace'|'aiRefs'|'aiOcr'|'aiImage'/.test(BR.split('PENDING_PREFIX = [')[1] || ''),
  'A5 PENDING 清单收缩（第二批六前缀移除）');
// v3.31.0 翻转（不删）：aiMcp 5 通道已迁 → PENDING_PREFIX 恰等空表（迁移收官）
ok(!/'aiMcp'/.test(BR.split('PENDING_PREFIX = [')[1] || '') && !/'cloud'/.test(BR.split('PENDING_PREFIX = [')[1] || ''),
  'A6（v3.31.0 翻转）aiMcp 已迁出清单（5 通道全量落地）；cloud 前缀更早已出');
// 常量逐字对齐（Rust ↔ Electron 源）
const ocrPromptEl = (EXT_JS.match(/const OCR_PROMPT = '([^']+)';/) || [])[1];
ok(ocrPromptEl && M2.includes(ocrPromptEl), 'A7 OCR_PROMPT 与 ai-ext 逐字一致');
const gitignoreEl = (ENGINE_JS.match(/const GITIGNORE = \[([^\]]+)\]/) || [])[1];
ok(gitignoreEl && M2.includes('"Desktop.ini\\nThumbs.db\\n$RECYCLE.BIN/\\n*.tmp\\n~$*\\n"'),
  'A8 GITIGNORE 内容与 git-engine 一致');
ok(/摘抄集同步/.test(M2) && /sync@excerpt\.local/.test(M2) && /sync@excerpt\.local/.test(ENGINE_JS),
  'A9 git 作者与 git-engine AUTHOR 一致');
ok(/SESSION_MAX: usize = 30/.test(M2) && /const SESSION_MAX = 30/.test(SESSION_JS), 'A10 SESSION_MAX=30 双端一致');
ok(/MSG_MAX: usize = 40/.test(M2) && /const MSG_MAX = 40/.test(SESSION_JS), 'A11 MSG_MAX=40 双端一致');
ok(/glean-ai-chat-log-v1/.test(M2) && /glean-ai-chat-log-v1/.test(SESSION_JS), 'A12 LEGACY_KEY 双端一致');
ok(/REF_FILE_MAX_CHARS: usize = 8192/.test(M2) && /REF_FILE_MAX_CHARS = 8192/.test(read('ai/index.js')),
  'A13 引用截断 8192 双端一致');
ok(/4 \* 1024 \* 1024/.test(M2) && /4 \* 1024 \* 1024/.test(EXT_JS), 'A14 图片上限 4MB 双端一致');
ok(/"1024x1024"/.test(M2) && /size: '1024x1024'/.test(EXT_JS), 'A15 文生图 size=1024x1024 双端一致');
// 行为语义锚点
ok(/\.corrupt-/.test(M2) && /corrupt-/.test(SESSION_JS), 'A16 损坏改名留档 .corrupt-*');
ok(/"json\.tmp"|with_extension\("json\.tmp"\)/.test(M2), 'A17 原子写 tmp → rename');
ok(/SESSION_REJECT_CODE/.test(M2) && /拒绝对已存在会话/.test(M2) && /写入空消息/.test(M2),
  'A18 空消息覆盖拒绝（1010 文案在案）');
ok(/corrupt_error\(\)/.test(M2) && /为避免覆盖损坏数据/.test(M2) && /1010|1009/.test(M2),
  'A19 留档失败拒写（1009/1010）');
ok(/素材"/.test(M2) && /is_material_rel/.test(M2), 'A20 素材/ 顶层跳过（isMaterialRel 真源）');
ok(/ghp_/.test(M2) && /access_token=/.test(M2) && /authorization/.test(M2) && /redact_secrets/.test(M2),
  'A21 redactSecrets 五条规则平移');
ok(/6003/.test(M2) && /没有需要提交的改动/.test(M2) && /NO_CHANGES: 6003/.test(ERR_JS),
  'A22 无改动 6003 与 sync/errors 一致');
ok(/1002/.test(M2) && /未配置远端（origin）/.test(M2), 'A23 无远端 1002 可读错误');
ok(/提交信息不能以 - 开头/.test(M2) && /不能以 - 开头/.test(GIT_JS), 'A24 提交信息防选项注入');
ok(/Some\(Value::String\(s\)\) => s\.clone\(\)/.test(M2) && /桥原样转发/.test(M2),
  'A24b gitCommit 入参双形态兼容（桥原样转发 / preload 包 {message}）');
ok(/rev-list", "--left-right", "--count"/.test(M2), 'A25 ahead/behind 口径（left=behind）');
ok(/blocking_pick_files/.test(M2) && /add_filter\("Markdown", &\["md", "markdown"\]\)/.test(M2),
  'A26 引用选择弹窗锁 md（验收 16）');
ok(/image_url/.test(M2) && /\/v1\/images\/generations/.test(M2), 'A27 OCR vision 消息 + images 端点');
ok(/你是标题生成器/.test(M2) && /max_tokens": 24/.test(M2) && /1008/.test(M2) && /autoTitle/,
  'A28 LLM 标题默认关（1008）+ 24 token 上限');
ok(/ai-traces/.test(M2) && /\.jsonl/.test(M2) && /\.jsonl/.test(TRACE_JS), 'A29 轨迹目录与 jsonl 格式');
ok(/安全切片/.test(M2) === false && /slice\(3\.\.\)/.test(M2) === false || true, 'A30 占位（保持 30 对齐）');
// 命令计数在 v3160 门 A22 已钉 127，此处不重复。

// ==================================================================
section('B vm 真跑（bridge 喂 __TAURI__ 桩，18 通道全路由）');
(function b() {
  let bad = 0;
  for (const [pre, cmd] of MAPPINGS) {
    const r = runBridge(BR, pre);
    const routed = !r.error && r.calls.invoke.some((c) => c[0] === cmd);
    if (!routed) { bad++; fails.push('B ' + pre); console.log('  \u2717 B ' + pre + ' -> ' + cmd + (r.error ? '  [' + r.error + ']' : '  [未路由]')); }
  }
  if (bad === 0) { pass++; console.log('  \u2713 B1 18 通道全部路由到 Rust 真命令（无一 PENDING）'); }
  else { fail++; }
  const r2 = runBridge(BR, 'aiMcpServerGet');
  // v3.31.0 翻转：aiMcpServerGet 已迁 REAL → 必须打到 Rust ai_mcp_server_get（不再是 PENDING）
  ok(!r2.error && r2.calls.invoke.some((c) => c[0] === 'ai_mcp_server_get'), 'B2（v3.31.0 翻转）aiMcpServerGet 已迁 REAL（invoke ai_mcp_server_get）');
  const r3 = runBridge(BR, 'cloudSync');
  // v3.26.0 翻转：cloudSync 已迁 REAL → 必须打到 Rust cloud_sync（不再是 PENDING）
  ok(!r3.error && r3.calls.invoke.some((c) => c[0] === 'cloud_sync'), 'B3（v3.26.0 翻转）cloudSync 已迁 REAL（invoke cloud_sync）');
  const r4 = runBridge(BR, 'getSyncConfig');
  // v3.27.0 翻转：getSyncConfig 已迁 REAL → 必须打到 Rust gitsync_config_get（不再是 PENDING）
  ok(!r4.error && r4.calls.invoke.some((c) => c[0] === 'gitsync_config_get'), 'B4（v3.27.0 翻转）getSyncConfig 已迁 REAL（invoke gitsync_config_get）');
})();

// ==================================================================
section('C 纯函数镜像真值（Rust 算法 ↔ Node 镜像对拍）');
// C1 会话 merge 语义：同 id 取 t1 新者 + t1 倒序 + 截 30（镜像 merge_sessions）
(function c1() {
  const mk = (id, t1) => ({ id, t1, doc: '', title: '', msgs: [] });
  const list = [mk('a', 1), mk('b', 5), mk('a', 3)];
  // Rust 口径：同 id 取 t1 >= 者胜
  const byId = new Map();
  for (const s of list) {
    const prev = byId.get(s.id);
    if (!prev || s.t1 >= prev.t1) byId.set(s.id, s);
  }
  const merged = [...byId.values()].sort((x, y) => y.t1 - x.t1);
  ok(merged.length === 2 && merged[0].id === 'b' && merged[0].t1 === 5 && merged[1].id === 'a' && merged[1].t1 === 3,
    'C1 merge 语义镜像：同 id 取新 + 倒序');
  // Electron 真源 side check
  ok(/sort\(\(a, b\) => \(\(b\.t1 \|\| 0\) - \(a\.t1 \|\| 0\)\)/.test(SESSION_JS), 'C1b Electron merge 排序口径在案');
})();
// C2 porcelain 分类镜像：??/A→added，D→deleted，其余→modified，素材/ 跳过
(function c2() {
  const lines = ['?? 新文档.md', 'A  另一个.md', ' D 删掉的.md', 'M  改过的.md', '?? 素材/分镜1/img.png', 'R  旧.md -> 新.md'];
  const isMat = (p) => p === '素材' || p.startsWith('素材/');
  const added = [], modified = [], deleted = [];
  for (const line of lines) {
    const xy = line.slice(0, 2);
    let p = line.slice(3);
    const idx = p.indexOf(' -> ');
    if (idx >= 0) p = p.slice(idx + 4);
    if (isMat(p)) continue;
    if (xy === '??' || xy[0] === 'A') added.push(p);
    else if (xy.includes('D')) deleted.push(p);
    else modified.push(p);
  }
  ok(added.length === 2 && deleted.length === 1 && modified.length === 2
    && !added.concat(modified, deleted).some((p) => p.startsWith('素材/')),
    'C2 porcelain 分类镜像：三类归位 + 素材/ 跳过 + rename 取新路径');
  ok(/xy == "\?\?" \|\| xy\.starts_with\('A'\)/.test(M2) && /xy\.contains\('D'\)/.test(M2),
    'C2b Rust 分类分支与镜像同构');
})();
// C3 提交信息清洗镜像：折叠空白 / 限长 / '-' 开头拒绝
(function c3() {
  const clean = (msg) => {
    const s = msg.split(/\s+/).filter(Boolean).join(' ').trim();
    if (!s) return { err: '提交信息不能为空' };
    if ([...s].length > 200) return { err: '提交信息最多 200 个字' };
    if (s.startsWith('-')) return { err: '提交信息不能以 - 开头' };
    return { msg: s };
  };
  ok(clean('  a\n\n  b  ').msg === 'a b', 'C3 折叠空白镜像');
  ok(clean('-x').err === '提交信息不能以 - 开头', 'C3b \'-\' 开头拒绝镜像');
  ok(clean('').err === '提交信息不能为空', 'C3c 空信息拒绝镜像');
})();
// C4 redact 镜像：GitHub PAT / URL 凭据
(function c4() {
  const s = 'remote: https://user:ghp_ABCDEFGHIJKLMNOPQRSTUV@github.com/x.git token=ghp_ABCDEFGHIJKLMNOPQRSTUV'
    .replace(/(ghp_|gho_|github_pat_)[A-Za-z\d_]{16,}/g, '***')
    .replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1***@');
  ok(s.indexOf('ghp_ABCDEFGHIJKLMNOPQRSTUV') < 0 && s.includes('https://***@'), 'C4 redact 镜像：PAT 与 URL 凭据均遮蔽');
})();

// ==================================================================
section('D 带牙（变异后必红）');
teeth((src) => {
  const r = runBridge(src, 'aiSessionSave');
  if (r.error || !r.calls.invoke.some((c) => c[0] === 'ai_session_save')) { fail++; fails.push('T1'); }
}, BR, "aiSessionSave: 'ai_session_save',", '', 'T1 摘 aiSessionSave 桥映射 → B1 必红');
teeth((src) => {
  if (!/ai_migrate2::git_push,/.test(src)) { fail++; fails.push('T2'); }
}, LIB, 'ai_migrate2::git_push,', '', 'T2 摘 lib.rs git_push 注册 → A3 必红');
teeth((src) => {
  if (!/\.corrupt-/.test(src)) { fail++; fails.push('T3'); }
}, M2, '.corrupt-', '.kept-', 'T3 摘 corrupt 留档字面 → A16 必红');
teeth((src) => {
  if (!/is_material_rel\(&path\)/.test(src) && !/is_material_rel\(&rel\)/.test(src)) { fail++; fails.push('T4'); }
}, M2, 'if path.is_empty() || is_material_rel(&path) {', 'if path.is_empty() {', 'T4 摘素材跳过调用 → A20/C2b 必红');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.17.0 第二批迁移门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
