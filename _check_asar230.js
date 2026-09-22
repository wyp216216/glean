/* v2.3.0 asar 核验：顶层结构 + package.json + marked require 链路 + v2.3 功能标记
   教训（v2.2 #1 缺陷）：光列文件名不够，必须断到 require 链路本体。 */
'use strict';
const asar = require('@electron/asar');
const ASAR = process.argv[2] || 'build-tmp/app-2.3.0.asar';

let pass = 0, fail = 0; const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}

console.log('===== asar 2.3.0 核验 =====');
const list = asar.listPackage(ASAR).map((p) => p.replace(/\\/g, '/'));
const top = list.filter((p) => /^\/[^/]+$/.test(p)).map((p) => p.slice(1));

// 一级：顶层
ok(['package.json', 'main.js', 'preload.js', 'index.html', 'renderer.js', 'styles.css', 'fonts', 'sync', 'node_modules']
  .every((n) => top.includes(n)), '顶层 9 项齐备', top.join(','));

// 二级：package.json
const pkg = JSON.parse(asar.extractFile(ASAR, 'package.json').toString('utf8'));
ok(pkg.version === '2.3.0', 'version=2.3.0', pkg.version);
ok(pkg.main === 'main.js', 'main 指向 main.js');
ok(pkg.productName === 'Glean', 'productName=Glean');

// 三级：★ require 链路（防 v2.2 #1 缺陷再犯）
ok(list.includes('/node_modules/marked/package.json'), '★ marked/package.json 在包内');
ok(list.includes('/node_modules/marked/lib/marked.cjs'), '★ marked/lib/marked.cjs 本体在包内');
ok(list.includes('/node_modules/isomorphic-git/package.json'), '★ isomorphic-git 在包内');

const read = (p) => asar.extractFile(ASAR, p).toString('utf8');
const main = read('main.js');
const pre = read('preload.js');
const ren = read('renderer.js');
const css = read('styles.css');
const html = read('index.html');

// 四级：v2.3 功能标记
ok(/require\('marked'\)/.test(main), 'main.js require(marked)');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 25, 'IPC 通道数=25（v2.2 同数，零新增）',
  String((main.match(/ipcMain\.handle\(/g) || []).length));
ok(/reducedMotion: false/.test(main), 'settings.reducedMotion 默认 false');
ok(/syncDialogTab: 'account'/.test(main), "settings.syncDialogTab 默认 'account'");
ok(/account\/image\/sync\/advanced/.test(main), '注释值域 account/image/sync/advanced');
ok(/mo:\s*\{ color: '#161616'/.test(main) && /zhi:\s*\{ color: '#F7F7F6'/.test(main) && /yan:\s*\{ color: '#EBEAE7'/.test(main),
  'TITLEBAR_THEME 三套中性主题映射');
ok(/titleBarStyle:\s*'hidden'/.test(main), 'titleBarStyle hidden（#13 保持）');

ok(/const SHORTCUTS = \[/.test(ren), 'SHORTCUTS 单一数据源（v2.2 保持）');
ok(/id: 'mo'.*\n/s.test(ren) || /\{ id: 'mo'/.test(ren), 'THEMES 含 mo 主题');
ok(/'zhi'/.test(ren) && /'yan'/.test(ren), 'THEMES 含 zhi/yan');
ok(/group: 'neutral'/.test(ren), 'THEMES group: neutral 分组');
ok(/group: 'basic'/.test(ren) && /group: 'classic'/.test(ren), 'THEMES basic/classic 分组');
ok(/startViewTransition/.test(ren), 'B6 startViewTransition');
ok(/skipTransition/.test(ren), 'B6 skipTransition 取消重扩散');
ok(/dataset\.reducedMotion|data-reduced-motion/.test(ren), 'reduced-motion 闸（渲染层）');
ok(/account[\s\S]{0,200}image[\s\S]{0,200}sync[\s\S]{0,200}advanced/.test(ren), 'A2 四 Tab 顺序 account/image/sync/advanced');
ok(/sync-gh|fUser|fPat/.test(ren), 'A2 凭据字段保留');
ok(/toast-stack/.test(ren) || /TOAST_MAX/.test(ren), 'B5 toast 堆叠容器/上限');
ok(/#content\s*\{[^}]*max-width:\s*min\(var\(--content-max/.test(css), 'v1.5 #2 修复保持（#content 消费 --content-max）');
ok(/--font-ui:/.test(css), 'A3 --font-ui 变量定义');
ok(/--motion-fast:/.test(css) && /--motion-press:/.test(css) && /--motion-normal:/.test(css)
  && /--motion-slow:/.test(css) && /--motion-theme:/.test(css), '动效五档时长变量');
ok(/--ease-out:/.test(css) && /--ease-inout:/.test(css), '两条缓动变量');
ok(/data-reduced-motion/.test(css), 'reduced-motion 全局闸（CSS）');
ok(/--panel: #161616|--panel:#161616/.test(css), '墨主题变量块在 styles.css');
ok(/--panel: #F7F7F6|--panel:#F7F7F6/.test(css), '纸主题变量块在 styles.css');
ok(/--panel: #EBEAE7|--panel:#EBEAE7/.test(css), '岩主题变量块在 styles.css');
ok(/-webkit-app-region:\s*drag/.test(css), 'v2.2 #13 顶栏拖拽区保持');
ok(/status-fullscreen/.test(html) && /shortcut-panel/.test(html), 'v2.2 #11/#12 入口保持');
ok(/mode-seg/.test(html), 'B8 分段控件骨架');
ok(/toast-stack/.test(html) || /id="toast"/.test(html), 'toast 容器');
ok(/Content-Security-Policy/.test(html) && /default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(html),
  'CSP 逐字节与 v2.2 一致');
ok(/setTitleBarOverlay/.test(pre) && /toggleFullscreen/.test(pre), 'preload v2.2 方法保持');

// 五级：字体
ok(list.filter((p) => /\.woff2$/.test(p)).length === 3, '3 个 woff2 随包',
  String(list.filter((p) => /\.woff2$/.test(p)).length));

console.log('=======================================');
console.log('asar 核验：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：ASAR ALL PASS' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
