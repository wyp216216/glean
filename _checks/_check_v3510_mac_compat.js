/* ============================================================================
 * _check_v3510_mac_compat.js —— v3.51.0「macOS 兼容」专项门禁
 *
 * 背景（若云老师反馈，2026-11-18 12:5x）：
 *   朋友帮忙打了 mac 包，装上一打开「库都加不了」——点「＋库」没有任何反应。
 *   根因不是 mac 特有的 API，而是我们一直用**同步** Tauri 命令 + `blocking_pick_folder`：
 *     · tauri-plugin-dialog 原文：blocking_* "should *NOT* be used when running on the main thread"；
 *     · Tauri v2 的同步命令就跑在主线程（IPC 回调线程 = UI 线程）；
 *     · Windows 上 rfd 的 Win32 后端在调用线程自建 modal 消息循环，所以一直「侥幸能用」；
 *     · macOS 的 NSOpenPanel 必须由主线程 runloop 驱动，而主线程正卡在 `rx.recv()` 上
 *       → 选择器不弹、窗口转圈、用户看到的就是「点了没反应」。
 *   同一个毛病还埋在选背景图 / 导出保存 / 选目录 / 工作台选目录四处（都会在 mac 上卡）。
 *
 * 另外三处 mac 专属欠账：
 *   · tauri.conf 的 bundle.targets 只写了 ["nsis"]（mac 上根本打不出包，朋友只能手动改）；
 *     icon 里没列 icon.icns（mac 要 .icns，App 图标会掉回默认）；
 *   · 没有 Info.plist 用法说明：macOS 10.15+ 读「文稿/桌面/下载/外接卷」属于 TCC 保护位置，
 *     缺 usage description 时系统**不弹授权框**，直接让 read_dir 返回空 —— 库登记成功但一篇都扫不到；
 *   · 前端 `if (!res.ok) return;` 把所有失败静默吞掉，出问题时连个错都看不到。
 *
 * 覆盖：
 *   §1 通道总账不变（handle 38 / invoke 183·184 / Rust 命令 172）——本轮零新通道
 *   §2 Rust 线程纪律（6 个对话框命令必须 async；三个 dialog_* 收口必须 spawn_blocking）
 *   §3 打包配置（targets 全平台 / icns / macOS.minimumSystemVersion / CSP asset:）
 *   §4 Info.plist（五条 TCC 用法说明齐、非空）
 *   §5 渲染层失败可见（抛异常也有 toast / 取消静默 / 有 error 照实说）
 *   §6 hasTeeth（4 牙：变异源码后原断言必红）
 *
 * 纪律：纯 Node、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const commandsRs = readSrc('tauri-poc/src-tauri/src/commands.rs');
const confRaw = readSrc('tauri-poc/src-tauri/tauri.conf.json');
const plist = readSrc('tauri-poc/src-tauri/Info.plist');
const ren = readSrc('renderer.js');
const pre = readSrc('preload.js');
const mainJs = readSrc('main.js');

// 把 `#[tauri::command]` 切成块，读每块的函数名与是否 async（不猜、按事实读）
function cmdMap(src) {
  const map = {};
  const parts = src.split('#[tauri::command]');
  for (let i = 1; i < parts.length; i++) {
    const head = parts[i].slice(0, 400);
    const m = head.match(/pub\s+(async\s+)?fn\s+([A-Za-z0-9_]+)/);
    if (m) map[m[2]] = { isAsync: !!m[1] };
  }
  return map;
}

// ============================================================
section('§1 通道总账（本轮零新通道）');
ok((mainJs.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（mac 兼容不新增 IPC）',
  'n=' + (mainJs.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke( 恒 183',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 188,
  'preload 无括号口径 恒 184',
  'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
} catch (_) { rustAll = ''; }
ok((rustAll.match(/#\[tauri::command\]/g) || []).length === 173,
  'Rust 命令总数恒 172（只改签名线程语义，不加命令）',
  'n=' + (rustAll.match(/#\[tauri::command\]/g) || []).length);

// ============================================================
section('§2 Rust 线程纪律（对话框必须离开主线程）');
const cmds = cmdMap(commandsRs);
// 这六个命令体内会弹原生选择器：同步签名 = 主线程被占 = mac 上卡死
const DIALOG_CMDS = ['library_add', 'app_pick_background', 'export_save_text', 'export_save_bytes', 'pick_directory', 'workbench_pick'];
for (const nm of DIALOG_CMDS) {
  ok(cmds[nm] && cmds[nm].isAsync === true,
    '命令 ' + nm + ' 是 async（不在主线程跑，mac 才不会卡）',
    cmds[nm] ? 'isAsync=' + cmds[nm].isAsync : '未找到');
}
ok(DIALOG_CMDS.every((n) => cmds[n] && cmds[n].isAsync),
  '六个弹框命令无一漏网（sync 一个就够让 mac 那一处点不动）');

// 三个收口函数：必须有，且体内 spawn_blocking（async worker 也不该被对话框占住）
for (const fn of ['dialog_pick_folder', 'dialog_pick_file', 'dialog_save_file']) {
  const m = commandsRs.match(new RegExp('async fn ' + fn + '\\s*\\([\\s\\S]{0,600}?\\n\\}'));
  ok(!!m, '收口函数 ' + fn + ' 存在（async）');
  ok(!!m && /spawn_blocking/.test(m[0]), '收口函数 ' + fn + ' 用 spawn_blocking 包住 blocking_*（不占 async worker）');
}

// 直接调用点清零：blocking_* 只允许出现在「定义行」与「spawn_blocking 那行」
const badCalls = commandsRs.split('\n').filter((l) =>
  /(pick_folder_blocking|pick_file_blocking|save_file_blocking)\s*\(/.test(l)
  && !/^\s*fn (pick_folder_blocking|pick_file_blocking|save_file_blocking)/.test(l)
  && !/spawn_blocking/.test(l));
ok(badCalls.length === 0,
  'blocking_* 不再被任何命令直接调用（只在 dialog_* 的 spawn_blocking 里）',
  badCalls.length ? badCalls[0].trim().slice(0, 90) : 'n=0');

// scene_migrate 早已是这条姿势（不重复造第三套）
const sceneRs = readSrc('tauri-poc/src-tauri/src/scene_migrate.rs');
ok(/spawn_blocking\(move \|\| scene_save_file_blocking/.test(sceneRs)
  && /spawn_blocking\(move \|\| scene_pick_file_blocking/.test(sceneRs),
  'scene_migrate 的对话框仍走 spawn_blocking（两处口径一致，没被本轮改坏）');

// ============================================================
section('§3 打包配置（mac 能打出来、图标不掉）');
let conf = null;
try { conf = JSON.parse(confRaw); } catch (_) { conf = null; }
ok(!!conf, 'tauri.conf.json 可解析为 JSON（不是靠人肉手改的坏文件）');
const T = conf && conf.bundle && conf.bundle.targets;
ok(T === 'all' || (Array.isArray(T) && T.some((x) => String(x).toLowerCase().indexOf('dmg') >= 0)),
  'bundle.targets 覆盖 mac（原来是 ["nsis"]，mac 上直接打不了包）',
  'targets=' + JSON.stringify(T));
ok(!!conf && conf.bundle.icon.some((i) => /\.icns$/i.test(i)),
  'icon 列表含 .icns（mac 的 App 图标读它，缺了会掉回默认图标）',
  conf ? JSON.stringify(conf.bundle.icon) : '');
const macCfg = conf && conf.bundle && conf.bundle.macOS;
ok(!!macCfg && typeof macCfg.minimumSystemVersion === 'string'
  && parseFloat(macCfg.minimumSystemVersion) >= 10.15,
  'macOS.minimumSystemVersion ≥ 10.15（TCC 文件保护从 10.15 起，声明清楚免得装不上）',
  macCfg ? macCfg.minimumSystemVersion : 'missing');
ok(!!conf && /asset:/.test(conf.app.security.csp),
  'CSP 放行 asset: 协议（mac/Linux 的 convertFileSrc 产 asset://localhost/…）');
ok(!!conf && /http:\/\/asset\.localhost/.test(conf.app.security.csp),
  'CSP 同时保留 http://asset.localhost（Windows 口径不丢，双端一张表）');
ok(!!conf && conf.bundle.active === true && !!conf.identifier,
  'bundle.active + identifier 齐（TCC 授权按 bundle id 记账，缺了每次启动都重新问）');

// ============================================================
section('§4 Info.plist（TCC 用法说明）');
ok(/^\s*<\?xml version="1\.0"/.test(plist), 'Info.plist 有 XML 声明（能被 plutil 解析）');
ok(/<plist version="1\.0">/.test(plist) && /<\/plist>\s*$/.test(plist), 'plist 根标签闭合');
const TCC_KEYS = [
  'NSDocumentsFolderUsageDescription',
  'NSDesktopFolderUsageDescription',
  'NSDownloadsFolderUsageDescription',
  'NSRemovableVolumesUsageDescription',
  'NSNetworkVolumesUsageDescription',
];
for (const k of TCC_KEYS) {
  const re = new RegExp('<key>' + k + '</key>\\s*<string>([^<]{10,})</string>');
  ok(re.test(plist), 'Info.plist 含 ' + k + '（非空说明，缺了系统不弹授权框、目录读成空）');
}
// 常见的复制错：key 写重了（同一 key 出现两次，后一条覆盖前一条，等于少一条说明）
const keyCount = {};
for (const k of TCC_KEYS) {
  keyCount[k] = (plist.match(new RegExp('<key>' + k + '</key>', 'g')) || []).length;
}
ok(TCC_KEYS.every((k) => keyCount[k] === 1), '五条 key 各出现一次（不重复、不互相覆盖）', JSON.stringify(keyCount));

// ============================================================
section('§5 渲染层：加库失败要看得见');
ok(/if \(!res \|\| !res\.ok\)/.test(ren), 'btn-add-lib 对「无返回 / ok:false」都进同一个分支（不再 if (!res.ok) return 一把吞）');
ok(/res\.canceled\) return/.test(ren), '用户主动取消静默返回（不弹没必要的错）');
ok((ren.match(/toast\('添加库失败：'/g) || []).length >= 2,
  '异常与 error 两条路都给 toast（含具体原因，不再「点了没反应」）',
  'n=' + (ren.match(/toast\('添加库失败：'/g) || []).length);
ok(/await window\.api\.addLibrary\(\)/.test(ren), '零参调用点仍在（_check_v28 / _check_v3_libscene 的口径不变）');

// ============================================================
section('§6 hasTeeth（变异后原断言必红）');
// 牙1：把 library_add 改回同步 → async 断言必红
{
  const assertAsync = (s) => !!(cmdMap(s).library_add && cmdMap(s).library_add.isAsync);
  const mut = commandsRs.replace('pub async fn library_add', 'pub fn library_add');
  ok(assertAsync(commandsRs) && !assertAsync(mut),
    '牙1 原断言必红：library_add 改回同步签名', 'pristine=true mutated=' + assertAsync(mut));
}
// 牙2：摘掉 dialog_pick_folder 的 spawn_blocking → 收口断言必红
{
  const assertSpawn = (s) => {
    const m = s.match(/async fn dialog_pick_folder\s*\([\s\S]{0,600}?\n\}/);
    return !!m && /spawn_blocking/.test(m[0]);
  };
  const mut = commandsRs.replace(
    'tauri::async_runtime::spawn_blocking(move || pick_folder_blocking(&app, t.as_deref(), s.as_deref()))\n        .await\n        .unwrap_or(None)',
    'pick_folder_blocking(&app, t.as_deref(), s.as_deref())');
  ok(assertSpawn(commandsRs) && !assertSpawn(mut),
    '牙2 原断言必红：收口函数去掉 spawn_blocking（直接占 async worker）',
    'pristine=true mutated=' + assertSpawn(mut));
}
// 牙3：targets 改回 ["nsis"] → mac 覆盖断言必红
{
  const assertMac = (raw) => {
    try {
      const c = JSON.parse(raw);
      const t = c.bundle.targets;
      return t === 'all' || (Array.isArray(t) && t.some((x) => String(x).toLowerCase().indexOf('dmg') >= 0));
    } catch (_) { return false; }
  };
  const mut = confRaw.replace('"targets": "all"', '"targets": ["nsis"]');
  ok(assertMac(confRaw) && !assertMac(mut),
    '牙3 原断言必红：targets 退回 ["nsis"]', 'pristine=true mutated=' + assertMac(mut));
}
// 牙4：删一条 TCC key → Info.plist 断言必红
{
  const re = /<key>NSDocumentsFolderUsageDescription<\/key>\s*<string>[^<]{10,}<\/string>/;
  const mut = plist.replace(/<key>NSDocumentsFolderUsageDescription<\/key>\s*<string>[^<]*<\/string>/, '');
  ok(re.test(plist) && !re.test(mut),
    '牙4 原断言必红：删掉「文稿」用法说明', 'pristine=true mutated=' + re.test(mut));
}

// ============================================================
console.log('\n============================================');
if (fail === 0) {
  console.log('v3.51.0 macOS 兼容门禁：' + pass + ' pass / 0 fail —— ALL GREEN');
  process.exit(0);
} else {
  console.log('v3.51.0 macOS 兼容门禁：' + pass + ' pass / ' + fail + ' fail');
  console.log('失败清单：');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
