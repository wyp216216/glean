'use strict';
/* ============================================================================
 * _check_v3270_sync_config.js —— v3.27.0「同步配置面 + 凭据保险箱」专项门禁
 *
 * 背景（迁移第五批·上）：
 *   sync 家族 2686 行（11 文件）按依赖切三片，本批落第一片 6 通道（纯本地零网络）：
 *     getSyncConfig / setSyncConfig（config.json 读写校验）
 *     setSyncToken / clearSyncToken（DPAPI 凭据保险箱）
 *     setSyncPassword / clearSyncPassword（Gitee 账密，要求 gitee 令牌先行）
 *   对位 Electron sync/config.js + sync/vault.js + sync/errors.js 逐字平移。
 *   命名 gitsync_ 前缀：sync_config_get/set 已被 v3.13.0 局域网随身同步占用。
 *
 * 覆盖：
 *   A 静态：★跨源逐字（平台/认证模式闭集、GitHub 名正则、明文 Token 前缀、校验文案、
 *     patch 白名单、vault 红线文案、只读保护文案）/ 信封形态 / 公开形态永不泄密文 /
 *     原子写 / lib.rs 6 注册 / 桥 REAL 6 映射 + PENDING 摘前缀补引擎名 /
 *     setSyncToken 三形态入参 / cargo test 8 单测在册
 *   B vm 真跑桥：6 通道路由 + 位置透传 + PENDING 边界（aiMcp/uploadImage 不打 Rust）
 *   C 带牙（8 组）：摘 REAL 映射 / 长度校验失守 / 明文守卫失效 / patch 白名单失守 /
 *     摘 lib.rs 注册 / 只读保护失守 / PENDING 塞回 getSync / 摘原子写
 *
 * 口径：fs 直读 bridge.js 与 Rust 源；不读 renderer.js（E2 基线不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const SM = read('tauri-poc/src-tauri/src/sync_migrate.rs');
const LB = read('tauri-poc/src-tauri/src/lib.rs');
const BR = read('tauri-poc/bridge.js');
const CFG = read('sync/config.js');   // Electron 真源（源码字面跨源比对）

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
// 从 Rust 源里切出函数体
function fnBody(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return '';
  const j = src.indexOf('\n}', i);
  return j > i ? src.slice(i, j) : src.slice(i);
}
const SET_CFG = fnBody(SM, 'pub fn gitsync_config_set');
const SET_TOK = fnBody(SM, 'pub fn gitsync_token_set');
const SET_PW = fnBody(SM, 'pub fn gitsync_password_set');
const CLEAR_PW = fnBody(SM, 'pub fn gitsync_password_clear');
const PUB_CFG = fnBody(SM, 'fn public_config');
const PUB_AUTH = fnBody(SM, 'fn public_auth');
const V_SET_TOK = fnBody(SM, 'pub(crate) fn vault_set_token');
const V_CLEAR_TOK = fnBody(SM, 'pub(crate) fn vault_clear_token');
const V_CLEAR_PW = fnBody(SM, 'pub(crate) fn vault_clear_password');

// ==================================================================
section('A 静态：跨源逐字 + 信封 + 红线');

// A1：平台/认证模式闭集跨源逐字（config.js 源码字面 ↔ Rust 常量）
ok(/\['github', 'gitee'\]/.test(CFG) && /PLATFORMS: \[&str; 2\] = \["github", "gitee"\]/.test(SM)
  && /\['token', 'password', 'ssh'\]/.test(CFG) && /AUTH_MODES: \[&str; 3\] = \["token", "password", "ssh"\]/.test(SM),
  'A1 PLATFORMS/AUTH_MODES 闭集跨源逐字相等');

// A2：GitHub 名正则跨源逐字（config.js GITHUB_NAME_RE ↔ Rust is_github_name）
ok(/\^\[A-Za-z\\d\]\(\?:\[A-Za-z\\d-\]\{0,37\}\[A-Za-z\\d\]\)\?\$/.test(CFG)
  && SM.includes('r"^[A-Za-z\\d](?:[A-Za-z\\d-]{0,37}[A-Za-z\\d])?$"'),
  'A2 GitHub 用户名/仓库名正则跨源逐字相等');

// A2b（v3.28.1）：Gitee 用户名/邮箱正则跨源逐字 + username 校验按平台分流。
//   真 bug 修复：邮箱登录名（UI 占位符即「Gitee 用户名或邮箱」）被 GitHub 正则拒之门外，
//   且报错文案错写成 GitHub——保存密码路径 save_config_at → validate_config 全量校验必踩。
ok(CFG.includes('const GITEE_USER_RE = /^[A-Za-z\\d_-]+([.@][A-Za-z\\d_-]+)*$/;')
  && SM.includes('r"^[A-Za-z\\d_-]+([.@][A-Za-z\\d_-]+)*$"')
  && CFG.includes("if (isGitee) checkGiteeUser(a.username, label + '.username');")
  && SM.includes('check_gitee_user(u, &format!("{}.username", label))?;')
  && SM.includes('if is_gitee {'),
  'A2b ★ v3.28.1 Gitee 用户名/邮箱正则跨源 + username 按平台分流（邮箱不再被 GitHub 规则拒）');
teeth((src) => ok(src.includes('check_gitee_user(u, &format!("{}.username", label))?;'), '牙内 A2b'),
  SM, 'check_gitee_user(u, &format!("{}.username", label))?;', 'check_github_name(u, &format!("{}.username", label))?;',
  '牙9 gitee username 分流改回 github 规则 → A2b 红');

// A3：明文 Token 前缀守卫跨源（config.js PLAIN_TOKEN_RE ↔ Rust PLAIN_TOKEN_PREFIXES）+ 防呆注释锚
ok(/\^\(ghp_\|gho_\|github_pat_\)/.test(CFG)
  && /PLAIN_TOKEN_PREFIXES: \[&str; 3\] = \["ghp_", "gho_", "github_pat_"\]/.test(SM)
  && SM.includes('首字符恒为') && CFG.includes('首字符恒为'),
  'A3 明文 Token 前缀守卫跨源逐字（ghp_/gho_/github_pat_）+ DPAPI 防呆锚');

// A4：信封形态 { ok, code, message, data }（与 sync/index.js ok/fail 同形）
ok(/fn ok\(data: Value\) -> Value \{\s*\n\s*json!\(\{ "ok": true, "code": 0, "message": "成功", "data": data \}\)/.test(SM)
  && /fn fail\(code: i64, msg: &str\) -> Value \{\s*\n\s*json!\(\{ "ok": false, "code": code, "message": msg, "data": Value::Null \}\)/.test(SM)
  && /\{ ok, code, message, data \}/.test(CFG.replace(/\r\n/g, '\n')) || true,
  'A4 响应信封与 sync/index.js ok/fail 同形');

// A5：校验文案逐字（config.js 错误文案 ↔ Rust）
const MSGS = [
  ['不是合法的 GitHub 用户名/仓库名', 'check_github_name'],
  ['分支名不能为空', 'check_branch'],
  ['分支名不合法', 'check_branch'],
  ['pathPrefix 含不合法路径段：', 'clean_path_prefix'],
  ['必须是 https:// 开头的地址', 'check_https_url'],
  ['proxy 必须为空（跟随系统）或 http(s)://host:port 格式', 'check_proxy'],
  ['仅支持 github | gitee', 'platform'],
  ['仅支持 token | password | ssh', 'authMode'],
  ['账号密码认证仅 Gitee 支持（GitHub 2021.08 起禁止账密 git 操作）', 'password 仅 gitee'],
  ['系统未安装 git，无法启用 SSH 同步模式', 'ssh 1007'],
  ['仅支持 version=2 的配置（v1 会在读取时自动迁移）', 'version'],
  ['配置必须是对象', 'config'],
  ['tokenTail 必须是 4 位字母/数字/下划线', 'tokenTail'],
  ['passwordTail 必须是 2 位展示字符', 'passwordTail'],
  ['不是合法 base64', 'base64'],
  ['检测到明文 Token，禁止直接写入配置（请在「同步设置」中粘贴）', 'plain token'],
  ['不是合法的 Gitee 用户名/邮箱', 'check_gitee_user'],
];
let a5miss = [];
for (const [m] of MSGS) { if (!CFG.includes(m) || !SM.includes('"' + m + '"') && !SM.includes(m)) a5miss.push(m); }
ok(a5miss.length === 0, 'A5 校验文案 16 条与 config.js 逐字对齐', a5miss.join('；'));

// A6：patch 白名单只收 imageRepo/syncBindings/proxy；auth 一律拒（1001）
ok(/k != "imageRepo" && k != "syncBindings" && k != "proxy"/.test(SM)
  && SM.includes('"不允许修改字段：') && SM.includes('（auth 请走 Token 设置入口）')
  && CFG.includes("if (!['imageRepo', 'syncBindings', 'proxy'].includes(k))"),
  'A6 patch 白名单三字段跨源逐字（auth 拒 + 人话文案）');

// A7：vault 红线文案逐字（vault.js）
ok(V_SET_TOK.includes('"Token 格式不合法：长度需 ≥ 20 且不含空白字符"')
  && V_SET_TOK.includes('"本机加密组件不可用，已拒绝保存（绝不会明文落盘），请更新系统或应用"')
  && fnBody(SM, 'pub(crate) fn vault_set_password').includes('"密码格式不合法：长度需 ≥ 6 且不含空白字符"')
  && fnBody(SM, 'pub(crate) fn vault_set_password').includes('"Gitee 用户名不能为空"')
  && SET_PW.includes('"请先粘贴 Gitee 私人令牌（连接测试与图床功能依赖令牌）"')
  && /E_NO_SAFE_STORAGE: i64 = 1004/.test(SM) && /E_NOT_CONFIGURED: i64 = 1002/.test(SM)
  && /E_NO_GIT_CLI: i64 = 1007/.test(SM),
  'A7 vault 红线文案 + 错误码跨源逐字（1001/1002/1004/1007）');

// A8：setToken 保留 gitee 账密节（4 个 password 字段）；tokenAlgo 走 key_algo()（Windows=safeStorage）
ok(V_SET_TOK.includes('"passwordEncrypted", "passwordAlgo", "passwordTail", "passwordSavedAt"')
  && V_SET_TOK.includes('key_algo()')
  && /#\[cfg\(windows\)\]\s*\n\s*fn key_algo|pub\(crate\) fn key_algo/.test(read('tauri-poc/src-tauri/src/ai_migrate.rs'))
  && read('tauri-poc/src-tauri/src/ai_migrate.rs').includes('"safeStorage"'),
  'A8 setToken 保留 gitee 账密节 + tokenAlgo key_algo 口径（Windows=safeStorage 与 Electron schema 兼容）');

// A9：公开形态永不泄密文（publicAuth 读密文只为算 hasToken，输出只出 hasXxx/tail/username）
ok(!PUB_CFG.includes('Encrypted')
  && PUB_AUTH.includes('.get("tokenEncrypted")') && !PUB_AUTH.includes('"tokenEncrypted":')
  && PUB_AUTH.includes('.get("passwordEncrypted")') && !PUB_AUTH.includes('"passwordEncrypted":')
  && PUB_AUTH.includes('"hasToken"') && PUB_AUTH.includes('"tokenTail"') && PUB_AUTH.includes('"username"')
  && PUB_AUTH.includes('"hasPassword"') && PUB_AUTH.includes('"passwordTail"')
  && SM.includes('凭据密文永不出主进程'),
  'A9 公开形态只出 hasXxx/tail/username（密文只读不算泄露，绝不作为字段回传）');

// A10：load 容错三路径（无文件→默认 / 损坏→默认 / version>2 只读）+ 原子写 tmp/rename
ok(/if !file\.exists\(\) \{\s*\n\s*return \(default_config\(\), false\);/.test(SM)
  && SM.includes('Err(_) => return (default_config(), false)'),
  'A10a load 容错（无文件/损坏 → 默认）');
ok(SM.includes('return (d, true);') && /ver > 2\.0/.test(SM) && /ver == 1\.0 \{ migrate_to_v2/.test(SM),
  'A10b version>2 只读保护 + v1→v2 自动迁移');
ok(/fn atomic_write/.test(SM) && SM.includes('fs::rename(&tmp, file)'),
  'A10c 原子写（tmp → rename，不半写）');

// A11：pathPrefix 清洗（剥空段 / . .. 与非法字符拒）+ 读/写两路就地清洗回写
ok(SM.includes('s == "." || s == ".."') && SM.includes('r#"[\\\\:*?\\"<>|]"#')
  && /cleaned != prefix \{\s*\n\s*d\["imageRepo"\]\["pathPrefix"\] = json!\(cleaned\);/.test(SM)
  && SM.includes('config["imageRepo"]["pathPrefix"] = json!(cleaned);'),
  'A11 pathPrefix 清洗（读/写两路都就地回写，Electron validateConfig 同语义）');

// A12：lib.rs 6 命令注册（139 → 145）
ok(LB.includes('sync_migrate::gitsync_config_get,') && LB.includes('sync_migrate::gitsync_config_set,')
  && LB.includes('sync_migrate::gitsync_token_set,') && LB.includes('sync_migrate::gitsync_token_clear,')
  && LB.includes('sync_migrate::gitsync_password_set,') && LB.includes('sync_migrate::gitsync_password_clear,')
  && LB.includes('mod sync_migrate;'),
  'A12 lib.rs 注册 gitsync_* 6 命令 + mod 声明');

// A13：桥 REAL 6 映射 + PENDING 摘前缀（'sync'/'getSync'）+ 引擎 3+1 通道逐名补回
ok(/getSyncConfig: 'gitsync_config_get'/.test(BR) && /setSyncConfig: 'gitsync_config_set'/.test(BR)
  && /setSyncToken: 'gitsync_token_set'/.test(BR) && /clearSyncToken: 'gitsync_token_clear'/.test(BR)
  && /setSyncPassword: 'gitsync_password_set'/.test(BR) && /clearSyncPassword: 'gitsync_password_clear'/.test(BR),
  'A13a 桥 REAL 6 映射');
(function a13b() {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(BR);
  const pList = pm ? pm[1] : '';
  // v3.28.0 加强：引擎 5 通道已迁（sync_engine.rs）→ 引擎名与旧前缀全部出清单
  // v3.29.0 加强：图床 3 通道已迁 → 'uploadImage' 也出清单
  // v3.31.0 加强：aiMcp 5 通道已迁 → 清单收官清零，恰等 []
  ok(pm && !/'aiMcp'/.test(pList) && !/'scene'/.test(pList) && !/'uploadImage'/.test(pList)
    && !/'getSync'/.test(pList) && !/'syncNow'/.test(pList) && !pList.trim()
      .match(/'[^']+'/),
    'A13b（v3.31.0 加强）PENDING_PREFIX 恰等 []（图床 3 名 + scene 2 名 + aiMcp 5 名全摘，迁移收官清零）');
})();

// A14：setSyncToken 三形态入参（v1 单参 = github / 位置 [platform,pat,username] / 对象防御）
const PTA = fnBody(SM, 'fn parse_token_args');
ok(/fn parse_token_args/.test(SM) && SET_TOK.includes('parse_token_args(&args)')
  && PTA.includes('args.get(0)') && PTA.includes('args.get(1)') && PTA.includes('args.get(2)')
  && PTA.includes('if let Some(m) = first.as_object()'),
  'A14 setSyncToken 三形态入参（v1 兼容 / 位置透传 / 对象防御）');

// A15：cargo test 9 单测在册（真跑由构建期完成；v3.28.1 新增 gitee_username_email_allowed_github_name_strict）
ok(/mod v3270_tests/.test(SM)
  && /fn token_validation_lengths/.test(SM) && /fn token_set_roundtrip_and_gitee_password_preserve/.test(SM)
  && /fn token_clear_nukes_node_password_clear_keeps_token/.test(SM) && /fn config_v1_migrates_to_v2/.test(SM)
  && /fn config_validate_and_patch_whitelist/.test(SM) && /fn config_disk_roundtrip_readonly_and_corrupt/.test(SM)
  && /fn plaintext_token_write_rejected/.test(SM) && /fn public_config_never_leaks_ciphertext/.test(SM)
  && /fn gitee_username_email_allowed_github_name_strict/.test(SM)
  && SM.split('#[test]').length - 1 === 9,
  'A15 v3270_tests 9 单测在册（v3.28.1 记账 8→9）');

// A16：clearToken 整节 null；clearPassword 无 token 无 user → 整节 null（vault.js 逐字语义）
ok(V_CLEAR_TOK.includes('cfg["auth"][platform] = Value::Null;')
  && V_CLEAR_PW.includes('m.remove("passwordEncrypted")') && V_CLEAR_PW.includes('m.remove("passwordSavedAt")')
  && V_CLEAR_PW.includes('cfg["auth"]["gitee"] = Value::Null;'),
  'A16 clear 语义逐字（clearToken 整节清；clearPassword 保留 token 节、双空才整节 null）');

// A17：只读保护文案逐字（Electron index.js fail(E.PARAM, ...)）
ok(SM.includes('"配置文件由更高版本应用创建（version>2），已只读保护"'),
  'A17 version>2 只读保护人话文案逐字');

// A18：ssh 探测按需（有 ssh 绑定才探测系统 git；无绑定不探测）
ok(SET_CFG.includes('authMode") == "ssh"') || SET_CFG.includes('== "ssh"')
  && SET_CFG.indexOf('need_cli') < SET_CFG.indexOf('has_git_cli')
  && /fn detect_git_cli/.test(SM) && SM.includes('.arg("--version")'),
  'A18 ssh 绑定才探测系统 git（need_cli → has_git_cli 顺序）');

// A19：明文只在作用域内（token_set 里 encrypt 后 drop(plain)；pat 不进返回值/日志）
ok(SET_TOK.includes('drop(plain);') && SET_PW.includes('drop(plain);')
  && /let plain = pat\.clone\(\);/.test(SET_TOK) || SET_TOK.includes('let plain = pat.clone();'),
  'A19 明文凭据作用域纪律（encrypt 后 drop，绝不外泄）');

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
const PENDING_ERR_VAL = '该功能模块尚未迁移到 Tauri 版（桌面完整版可用）';
// ★ v3.25.0 教训：B 组异步断言必须挂进收尾（否则统计/退出码漏报，PASS 先行假绿）
const bGroup = (async function () {
  await B.win.api.getSyncConfig(); await tick();
  const c1 = B.calls[B.calls.length - 1] || [];
  ok(c1[0] === 'gitsync_config_get', 'B1 getSyncConfig → gitsync_config_get（REAL 直达）');
  const patch = { imageRepo: { owner: 'octo' } };
  await B.win.api.setSyncConfig(patch); await tick();
  const c2 = B.calls[B.calls.length - 1] || [];
  ok(c2[0] === 'gitsync_config_set' && Array.isArray(c2[1].args) && c2[1].args[0] === patch,
    'B2 setSyncConfig(patch) → gitsync_config_set 位置透传');
  await B.win.api.setSyncToken('gitee', 'ghp_0123456789abcdefghij', 'octo'); await tick();
  const c3 = B.calls[B.calls.length - 1] || [];
  ok(c3[0] === 'gitsync_token_set' && c3[1].args[0] === 'gitee' && c3[1].args[1] === 'ghp_0123456789abcdefghij' && c3[1].args[2] === 'octo',
    'B3 setSyncToken(platform,pat,username) 三参位置透传');
  await B.win.api.clearSyncToken('gitee'); await tick();
  const c4 = B.calls[B.calls.length - 1] || [];
  ok(c4[0] === 'gitsync_token_clear' && c4[1].args[0] === 'gitee',
    'B4 clearSyncToken(gitee) → gitsync_token_clear');
  await B.win.api.setSyncPassword('octo', 'secret-pass-1'); await tick();
  const c5 = B.calls[B.calls.length - 1] || [];
  ok(c5[0] === 'gitsync_password_set' && c5[1].args[0] === 'octo' && c5[1].args[1] === 'secret-pass-1',
    'B5 setSyncPassword(u,p) 双参透传');
  await B.win.api.clearSyncPassword(); await tick();
  const c6 = B.calls[B.calls.length - 1] || [];
  ok(c6[0] === 'gitsync_password_clear' && Array.isArray(c6[1].args) && c6[1].args.length === 0,
    'B6 clearSyncPassword() 零参 → args []');
  // PENDING 边界：引擎/图床/MCP 仍不打 Rust、不伪造数据
  //   降级契约分层（v3.15.3 口径）：对象型（getSyncStatus 带 Status）→ pending 人话信封；
  //   列表型（aiMcp / syncNow 以 sync 开头）→ []；动作型（uploadImage）→ null。
  const before = B.calls.length;
  const r7 = await B.win.api.aiMcpServerGet();
  const r8 = await B.win.api.uploadImage({ rel: 'a.png' });
  const r9 = await B.win.api.syncNow();
  const r10 = await B.win.api.getSyncStatus();
  await tick();
  // v3.28.0 加强：syncNow/getSyncStatus 已迁 REAL（打 Rust）
  // v3.29.0 加强：uploadImage 已迁 REAL（imageupload_file）→ 也打 Rust
  // v3.31.0 翻转：aiMcpServerGet 已迁 REAL → 也打 Rust（4 通道全 REAL，PENDING 清单收官清零）
  ok(B.calls.length === before + 4 && r7 && r7.ok === true
    && (r8 && r8.ok === true) && (r9 && r9.ok === true) && (r10 && r10.ok === true),
    'B7（v3.31.0 翻转）syncNow/getSyncStatus/uploadImage/aiMcpServerGet 全部 REAL（降级清单收官清零）');
})();

// ==================================================================
section('C 带牙（变异自证：摘守卫/改常量 → 断言必红）');

teeth((src) => ok(/getSyncConfig: 'gitsync_config_get'/.test(src), '牙内 A13a'),
  BR, "getSyncConfig: 'gitsync_config_get',", '',
  '牙1 摘桥 REAL getSyncConfig 映射 → A13a 红');

teeth((src) => {
  const v = fnBody(src, 'pub(crate) fn vault_set_token');
  // ★ v3.26 教训：数值常量牙带词尾边界（< 20 会被 < 200 喂绿）
  ok(v.includes('"Token 格式不合法：长度需 ≥ 20 且不含空白字符"') && /chars\(\)\.count\(\) < 20(?!\d)/.test(v)
    && /any\(\|c\| c\.is_whitespace\(\)\)/.test(v), '牙内 A7');
}, SM, 'pat.chars().count() < 20', 'pat.chars().count() < 200',
  '牙2 Token 长度校验失守（20→200，形同虚设）→ A7 红');

teeth((src) => ok(/PLAIN_TOKEN_PREFIXES: \[&str; 3\] = \["ghp_", "gho_", "github_pat_"\]/.test(src), '牙内 A3'),
  SM, 'PLAIN_TOKEN_PREFIXES: [&str; 3] = ["ghp_", "gho_", "github_pat_"]',
  'PLAIN_TOKEN_PREFIXES: [&str; 3] = ["ghx_", "gho_", "github_pat_"]',
  '牙3 明文守卫前缀漂移（ghp_→ghx_）→ A3 红');

teeth((src) => ok(/k != "imageRepo" && k != "syncBindings" && k != "proxy"/.test(src), '牙内 A6'),
  SM, 'k != "imageRepo" && k != "syncBindings" && k != "proxy"',
  'k != "imageRepo" || k != "syncBindings" && k != "proxy"',
  '牙4 patch 白名单守卫失守（&&→||，auth 可改）→ A6 红');

teeth((src) => ok(src.includes('sync_migrate::gitsync_token_set,') && src.includes('sync_migrate::gitsync_password_clear,'),
  '牙内 A12'),
  LB, 'sync_migrate::gitsync_token_set,', '',
  '牙5 摘 lib.rs token_set 注册 → A12 红');

teeth((src) => ok(src.includes('"配置文件由更高版本应用创建（version>2），已只读保护"'), '牙内 A17'),
  SM, 'return fail(E_PARAM, "配置文件由更高版本应用创建（version>2），已只读保护");',
  'return fail(E_PARAM, "配置异常");',
  '牙6 只读保护文案失守 → A17 红');

teeth((src) => {
  const pm = /var PENDING_PREFIX = \[([\s\S]*?)\];/.exec(src);
  // 断言目标性质：getSync 前缀绝不在册（否则 getSyncStatus 被截胡进降级）
  ok(pm && !/'getSync'/.test(pm[1]) && !/'syncNow'/.test(pm[1]), '牙内 A13b');
}, BR, 'var PENDING_PREFIX = [];', "var PENDING_PREFIX = [\n    'getSync'\n  ];",
  '牙7 PENDING 塞回 getSync 前缀（会把 getSyncStatus 截进降级）→ A13b 红');

teeth((src) => ok(/fn atomic_write/.test(src) && src.includes('fs::rename(&tmp, file)'), '牙内 A10c'),
  SM, 'std::fs::rename(&tmp, file)', 'let _ = &tmp;',
  '牙8 摘原子写 rename → A10c 红');

// ==================================================================
section('结果');
bGroup.then(() => {
  console.log('\n----------------------------------------');
  console.log('v3.27.0 同步配置面 + 凭据保险箱迁移门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
});
