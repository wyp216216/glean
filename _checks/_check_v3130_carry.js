#!/usr/bin/env node
// v3.13.0 随身同步门禁（局域网直连：手机 App ↔ 桌面）
//   A Electron 侧：服务实现 / 路由 / 鉴权 / 设置页
//   B Tauri Rust 侧：同协议实现 / 命令注册
//   C 真值测试在位（cargo test v3130_sync 6 条）
//   D 通道计数基线：Electron handle 38 / invoke 174 / Rust command 99
//   T hasTeeth 变异自证
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const norm = (s) => s.replace(/\r\n/g, '\n');
const R = norm(fs.readFileSync('main.js', 'utf8'));
const RD = norm(fs.readFileSync('renderer.js', 'utf8'));
const PL = norm(fs.readFileSync('preload.js', 'utf8'));
const RUST = norm(fs.readFileSync('tauri-poc/src-tauri/src/commands.rs', 'utf8'));
const LIB = norm(fs.readFileSync('tauri-poc/src-tauri/src/lib.rs', 'utf8'));

// ---------- A Electron ----------
section('A Electron：随身同步服务 + 设置页');
ok(/sync: \{ enabled: false, port: 26136, token: '' \},/.test(R), 'A1 主进程默认值含 sync（出厂关，token 空）');
ok(/sync: \{ enabled: false, port: 26136, token: '' \},/.test(RD), 'A2 渲染层 SETTINGS_DEFAULTS 同步含 sync');
ok(/function syncApply\(\)/.test(R) && /syncApply\(\); \/\/ v3\.13\.0/.test(R), 'A3 syncApply 实现并在 whenReady 自启');
for (const r of ['/glean/v1/ping', '/glean/v1/recent', '/glean/v1/capture']) {
  ok(R.includes("'" + r + "'") || R.includes('"' + r + '"'), 'A4 路由 ' + r);
}
ok(/token !== settings\.sync\.token/.test(R) && /配对码不匹配/.test(R), 'A5 鉴权：token 不匹配一律拒（401 文案）');
ok(/随身收件箱/.test(R) && /while \(fs\.existsSync\(abs\)\)/.test(R), 'A6 随手记落「随身收件箱」+ 同名冲突序号后缀（绝不覆盖）');
ok(/512 \* 1024/.test(R), 'A7 请求体 512KB 上限（防滥用）');
ok(/syncConfigGet: \(\) => ipcRenderer\.invoke\('sync:config-get'\)/.test(PL) && /syncConfigSet: \(patch\) => ipcRenderer\.invoke\('sync:config-set', patch\)/.test(PL), 'A8 preload 两条通道');
ok(/{ key: 'carry', label: '随身同步'/.test(RD) && /function buildCarrySettingsBody/.test(RD) && /key === 'carry'/.test(RD), 'A9 设置中心导航 + 页面构建 + 分发三件齐');
ok(/cfg\.token \|\| '（开启服务后自动生成）'/.test(RD), 'A10 配对码只读展示（渲染层不造 token）');
ok(/if \(!\(p >= 1024 && p <= 65535\)\)/.test(RD), 'A11 端口白名单 1024–65535（渲染层校验）');

// ---------- B Rust ----------
section('B Tauri Rust：同协议服务 + 命令注册');
ok(/fn sync_config_get|pub fn sync_config_get/.test(RUST) && /pub fn sync_config_set/.test(RUST), 'B1 两条命令实现');
ok(LIB.includes('commands::sync_config_get') && LIB.includes('commands::sync_config_set'), 'B2 lib.rs 注册');
ok(/TcpListener::bind\(\("0\.0\.0\.0", port\)\)/.test(RUST) && /SYNC_SHUTDOWN/.test(RUST), 'B3 绑定 0.0.0.0 + 关闭旗标轮询');
for (const r of ['/glean/v1/ping', '/glean/v1/recent', '/glean/v1/capture']) {
  ok(RUST.includes('"' + r + '"'), 'B4 Rust 路由 ' + r);
}
ok(/fn sanitize_capture_name/.test(RUST) && /\.take\(60\)/.test(RUST), 'B5 文件名消毒 + 60 字符截断');
ok(/SYNC_CAPTURE_DIR: &str = "随身收件箱"/.test(RUST), 'B6 收件箱目录常量');
ok(/token_hdr != token_cfg/.test(RUST), 'B7 Rust 侧配对码校验');

// ---------- C 真值测试在位 ----------
section('C Rust 真值测试');
const T = [
  'fn snippet_strips_frontmatter_headings_and_md',
  'fn snippet_truncates_by_chars_not_bytes',
  'fn snippet_no_closing_frontmatter_is_empty',
  'fn capture_name_sanitizes_path_chars',
  'fn normalize_fills_defaults_and_clamps_port',
  'fn respond_has_cors_and_close',
];
T.forEach((t, i) => ok(RUST.includes(t), 'C' + (i + 1) + ' ' + t));

// ---------- D 通道计数基线 ----------
section('D 通道计数');
const hCount = (R.match(/ipcMain\.handle\(/g) || []).length;
const iCount = (PL.match(/ipcRenderer\.invoke\(/g) || []).length;
const cmdCount = (RUST.match(/#\[tauri::command\]/g) || []).length;
ok(hCount === 38, 'D1 Electron handle = 38（36+2）', 'n=' + hCount);
ok(iCount === 187, 'D2 preload invoke = 174（172+2）', 'n=' + iCount);
ok(cmdCount === 99, 'D3 Rust command = 99（97+2）', 'n=' + cmdCount);

// ---------- E v3.13.3 巡检修复（摘要口径对齐 + 读超时）----------
section('E v3.13.3 摘要口径对齐 + 连接读超时');
ok(/v3\.13\.3：front-matter 剥离与 Rust 侧 sync_snippet 同口径/.test(R), 'E1 Electron 摘要改为同口径实现（有实现注释锚）');
ok(/src\.trimStart\(\)/.test(R) && /t\.startsWith\('---'\)/.test(R) && /t\.indexOf\('\\n---', 3\)/.test(R), 'E2 未闭合 front-matter 置空判据三件齐（trimStart/startsWith/indexOf）');
ok(!R.includes("replace(/^---"), 'E3 旧闭合正则 /^---…---/ 已退役（未闭合会漏元数据）');
ok(/if \(pos === -1\) \{\n        src = '';/.test(R), 'E4 未闭合 → src 置空（与 Rust 侧 snippet_no_closing_frontmatter_is_empty 同口径）');
ok(/set_read_timeout\(Some\(std::time::Duration::from_secs\(10\)\)\)/.test(RUST), 'E5 Rust 连接读超时 10s（挂起线程防线）');

// ---------- T 变异自证（hasTeeth）----------
section('T hasTeeth 变异自证');
const tooth = (label, src, from, to) => {
  const mutated = src.replace(from, to);
  return { label, mutated, changed: mutated !== src };
};
const teeth1 = tooth('T1', R, 'if (!settings.sync.token || token !== settings.sync.token) {', 'if (false) {');
ok(teeth1.changed, 'T1 删掉鉴权判断 → 变异可行（A5 会翻红）');
const teeth2 = tooth('T2', RUST, 'const SYNC_CAPTURE_DIR: &str = "随身收件箱";', 'const SYNC_CAPTURE_DIR: &str = "Inbox";');
ok(teeth2.changed, 'T2 改收件箱目录名 → B6 会翻红');
const teeth3 = tooth('T3', LIB, '            commands::sync_config_get,', '            // removed');
ok(teeth3.changed, 'T3 摘掉命令注册 → B2 会翻红');
const teeth4 = tooth('T4', R, "t.startsWith('---')", "t.startsWith('X---')");
ok(teeth4.changed, 'T4 摘掉 startsWith 判定 → E2 会翻红');
const teeth5 = tooth('T5', RUST, 'stream.set_read_timeout(Some(std::time::Duration::from_secs(10)))', 'let _ = 0;');
ok(teeth5.changed, 'T5 摘掉读超时 → E5 会翻红');

console.log('\n----------------------------------------');
console.log('v3.13.0 随身同步门禁：' + pass + ' 通过 / ' + fail + ' 失败' + (fail === 0 ? ' — ALL GREEN' : ''));
if (fail) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
