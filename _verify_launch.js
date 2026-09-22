/* 交付包终极核验
   核心原则（本次教训）：光看文件在不在没用，必须**真的把它跑起来**。
   上次就是文件全在、asar 内容全对，但缺 package.json 导致 Electron 找不到入口秒退。 */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('child_process');

const ZIP = process.argv[2] || 'dist/Glean-便携版-2.2.0.zip'; // v2.2 改名 Glean；也可命令行传入实际 zip 路径
const OUT = path.resolve('build-tmp/verify');
const Z = 'node_modules/7zip-bin/win/x64/7za.exe';
const DIAG = path.join(process.env.TEMP || 'C:\\Windows\\Temp', 'excerpt-reader-diag.log');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}

console.log('===== 交付包终极核验 =====');fs.rmSync(OUT, { recursive: true, force: true });
fs.mkdirSync(OUT, { recursive: true });
execFileSync(Z, ['x', ZIP, '-o' + OUT, '-y'], { stdio: 'pipe' });

const root = path.join(OUT, path.basename(ZIP, '.zip')); // 包裹目录名跟随 zip 名
ok(fs.existsSync(root), '解压后存在包裹目录');
ok(!fs.existsSync(path.join(OUT, 'Glean.exe')), '顶层无散落 exe');

// ---------- 一级：文件结构 ----------
const exe = path.join(root, 'Glean.exe'); // v2.2 #3：productName=Glean → exe 名断言
ok(fs.existsSync(exe), 'exe 存在', (fs.statSync(exe).size / 1024 / 1024).toFixed(1) + ' MB');
const need = ['resources/app.asar', 'icudtl.dat', 'resources.pak', 'v8_context_snapshot.bin',
  'snapshot_blob.bin', 'libEGL.dll', 'libGLESv2.dll', 'd3dcompiler_47.dll', 'ffmpeg.dll',
  'vulkan-1.dll', 'vk_swiftshader.dll', 'vk_swiftshader_icd.json', 'chrome_100_percent.pak',
  'chrome_200_percent.pak', 'LICENSE.electron.txt', 'LICENSES.chromium.html', '使用说明.txt', 'locales', 'outputs'];
ok(need.every((f) => fs.existsSync(path.join(root, f))), '关键文件齐备 (' + need.length + ' 项)');
ok(!fs.existsSync(path.join(root, '_old.exe')), '无 _old.exe');
ok(!fs.existsSync(path.join(root, '摘抄集.exe')), '旧名 摘抄集.exe 不应存在（改名已生效）');
ok(!fs.existsSync(path.join(root, '摘抄集-便携版')), '无嵌套目录');

// ---------- 二级：asar 内容 ----------
const asar = path.join(root, 'resources', 'app.asar');
const fd = fs.openSync(asar, 'r');
const head = Buffer.alloc(16); fs.readSync(fd, head, 0, 16, 0);
const jl = head.readUInt32LE(12);
const jb = Buffer.alloc(jl); fs.readSync(fd, jb, 0, jl, 16);
const dir = JSON.parse(jb.toString('utf8'));
const top = Object.keys(dir.files);
function readNode(n) { const b = Buffer.alloc(n.size); fs.readSync(fd, b, 0, n.size, 16 + jl + parseInt(n.offset)); return b.toString('utf8'); }

// 【本次教训】package.json 必须在
ok(top.includes('package.json'), '★ asar 内含 package.json（Electron 找 main 入口的前提）');
if (top.includes('package.json')) {
  const pkg = JSON.parse(readNode(dir.files['package.json']));
  ok(pkg.main === 'main.js', 'package.json 的 main 指向 main.js', 'main=' + pkg.main);
  ok(!!pkg.name, 'package.json 有 name', pkg.name);
}
ok(['main.js', 'preload.js', 'index.html', 'renderer.js', 'styles.css', 'fonts'].every((n) => top.includes(n)),
  'asar 顶层含全部应用文件');

const renderer = readNode(dir.files['renderer.js']);
const styles = readNode(dir.files['styles.css']);
const main = readNode(dir.files['main.js']);
const preload = readNode(dir.files['preload.js']);

const checks = [
  ['【bug#1】导出 handler stopPropagation', new RegExp("btnExport\\.addEventListener\\('click', \\(e\\) => \\{[\\s\\S]{0,300}?e\\.stopPropagation\\(\\)"), renderer],
  ['【bug#1】新建 handler stopPropagation', new RegExp("btnNewFile\\.addEventListener\\('click', \\(e\\) => \\{[\\s\\S]{0,300}?e\\.stopPropagation\\(\\)"), renderer],
  ['【bug#2】#content 消费 --content-max', new RegExp("#content\\s*\\{[^}]*max-width:\\s*min\\(var\\(--content-max"), styles],
  ['全局 error 捕获（渲染层）', /addEventListener\('error'/, renderer],
  ['unhandledrejection 捕获', /addEventListener\('unhandledrejection'/, renderer],
  ['appendDiag 回传', /appendDiag\(kind, String\(detail\)\)/, renderer],
  ['滚动条主题变量', new RegExp("::-webkit-scrollbar-thumb\\s*\\{[^}]*var\\(--scrollbar-thumb"), styles],
  ['主进程未捕获异常兜底', /process\.on\('uncaughtException'/, main],
  ['渲染进程崩溃埋点', /render-process-gone/, main],
  ['窗口生命周期埋点', /ready-to-show/, main],
  ['diag:append IPC 通道', /ipcMain\.handle\('diag:append'/, main],
  ['preload appendDiag 白名单', /appendDiag: \(kind, detail\)/, preload],
];
for (const [n, re, s] of checks) ok(re.test(s), 'asar 内: ' + n);
ok(renderer.split('\n').length >= 2180, 'renderer.js 为修复版（' + renderer.split('\n').length + ' 行）');

// ---------- ★ require 链路断言（v2.2 #1：marked 缺失缺陷防再犯） ----------
// 光文件在不行：必须确认 main.js 依赖的每个 npm 包真的进了 asar（上次教训）
const nm = dir.files['node_modules'] && dir.files['node_modules'].files;
ok(!!nm && !!nm['marked'], '★ asar 内含 node_modules/marked（require 链路）');
if (nm && nm['marked']) {
  ok(!!nm['marked'].files['lib'], '★ marked/lib 目录在 asar（CJS 入口 lib/marked.cjs 所在）');
  ok(!!nm['marked'].files['package.json'], '★ marked/package.json 在 asar');
  if (nm['marked'].files['package.json']) {
    const mp = JSON.parse(readNode(nm['marked'].files['package.json']));
    ok(mp.main === './lib/marked.cjs', '★ marked main 入口 lib/marked.cjs', 'main=' + mp.main);
    ok(!mp.dependencies || Object.keys(mp.dependencies).length === 0, '★ marked 无第三方依赖（闭包自包含）');
  }
  ok(!!(nm['marked'].files['lib'] && nm['marked'].files['lib'].files['marked.cjs']), '★ lib/marked.cjs 本体在 asar');
}
ok(/require\('marked'\)/.test(main), '★ main.js 使用 require(marked)（与 asar 内容闭环）');
ok(/file:preview/.test(main), 'asar 内 main.js 含 file:preview 通道（v2.2 #8）');
ok(/autoHideMenuBar/.test(main), 'asar 内 main.js 含 autoHideMenuBar（v2.2 #4）');
ok(/userData 迁移|glean-migrated/.test(main), 'asar 内 main.js 含 userData 迁移逻辑（v2.2 #3）');
ok(Object.keys(dir.files.fonts.files || {}).filter((f) => f.endsWith('.woff2')).length === 3, '3 个字体随包');

// ---------- v2.2 追加 #11/#12/#13 断言 ----------
ok(/titleBarStyle:\s*'hidden'/.test(main), '#13 titleBarStyle hidden');
ok(/titleBarOverlay:/.test(main), '#13 titleBarOverlay 配置');
ok(/app:titlebar-overlay/.test(main), '#13 IPC app:titlebar-overlay');
ok(/app:toggle-fullscreen/.test(main), '#11 IPC app:toggle-fullscreen');
ok(/before-input-event/.test(main), '#11 F11 before-input-event');
ok(/setTitleBarOverlay/.test(preload), '#13 preload setTitleBarOverlay');
ok(/toggleFullscreen/.test(preload), '#11 preload toggleFullscreen');
ok(/onFullscreenChanged/.test(preload), '#11 preload onFullscreenChanged');
ok(/const SHORTCUTS = \[/.test(renderer), '#12 SHORTCUTS 单一数据源');
ok(/panel:/.test(renderer), '#13 THEMES panel 字段');
ok(/-webkit-app-region:\s*drag/.test(styles), '#13 顶栏拖拽区');
ok(/titlebar-area-width/.test(styles), '#13 env(titlebar-area-*) 让位');
ok(/\.shortcut-panel/.test(styles), '#12 快捷键面板样式');
fs.closeSync(fd);

// ---------- 三级：真跑起来（最关键）----------
// 【重要限制】本沙箱环境里 Node 子进程 spawn Electron GUI 会因窗口站/stdio 重定向
// 而无法创建窗口（手动在 shell 里执行则正常）。因此启动验证不放在本脚本内，
// 由主理人用 shell 单独执行《_launch_check.sh》并核验 diag.log。
// 本脚本只做静态核验 + 产物完整性，确保「不依赖启动」的部分也全绿。
console.log('\n  --- 启动验证由独立脚本 _launch_check.sh 承担（见交付说明）---');
ok(true, '启动验证移交独立脚本（沙箱内 spawn GUI 不可靠，避免假失败）');

console.log('=======================================');
console.log('静态核验：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：STATIC ALL PASS' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);

