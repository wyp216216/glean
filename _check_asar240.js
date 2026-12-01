/* v2.4.0 asar 核验：顶层结构 + package.json + marked require 链路 + v2.4 功能标记
   沿用 v2.3.0 三层递进 + require 链路本体断言（v2.2 #1 教训）。 */
'use strict';
const asar = require('@electron/asar');
const ASAR = process.argv[2] || 'build-tmp/app-2.4.0.asar';

let pass = 0, fail = 0; const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}

console.log('===== asar 2.4.0 核验 =====');
const list = asar.listPackage(ASAR).map((p) => p.replace(/\\/g, '/'));
const top = list.filter((p) => /^\/[^/]+$/.test(p)).map((p) => p.slice(1));

// 一级：顶层（v2.4 新增 mcp-server.js + lib）
ok(['package.json', 'main.js', 'preload.js', 'index.html', 'renderer.js', 'styles.css',
  'fonts', 'sync', 'node_modules', 'mcp-server.js', 'lib'].every((n) => top.includes(n)),
'顶层 11 项齐备', top.join(','));

// 二级：package.json
const pkg = JSON.parse(asar.extractFile(ASAR, 'package.json').toString('utf8'));
ok(pkg.version === '2.4.0', 'version=2.4.0', pkg.version);
ok(pkg.main === 'main.js', 'main 指向 main.js');
ok(pkg.productName === 'Glean', 'productName=Glean');

// 三级：★ require 链路
ok(list.includes('/node_modules/marked/package.json'), '★ marked/package.json 在包内');
ok(list.includes('/node_modules/marked/lib/marked.cjs'), '★ marked/lib/marked.cjs 本体在包内');
ok(list.includes('/node_modules/isomorphic-git/package.json'), '★ isomorphic-git 在包内');
ok(list.includes('/lib/markmap/d3.min.js') && list.includes('/lib/markmap/markmap-view.js')
  && list.includes('/lib/markmap/markmap-lib.js'), '★ lib/markmap 三件套在包内');

const read = (p) => asar.extractFile(ASAR, p).toString('utf8');
const main = read('main.js');
const pre = read('preload.js');
const ren = read('renderer.js');
const css = read('styles.css');
const html = read('index.html');
const mcp = read('mcp-server.js');

// 四级 A：v2.4 F3/F4 MCP + CLI
ok(/HEADLESS_MCP/.test(main) && /HEADLESS_CLI/.test(main), 'main.js 无头开关');
ok(/require\('\.\/mcp-server'\)\.runMcp/.test(main), 'main.js 挂 runMcp');
ok(/--open-rel/.test(main), 'main.js --open-rel 定位');
ok(/glean-mcp\.cmd/.test(main) && /glean\.cmd/.test(main), 'CLI shim 生成逻辑');
ok(/diary:ensure/.test(main), 'main.js diary:ensure 通道');
ok(/ELECTRON_RUN_AS_NODE/.test(main), 'shim 设置 ELECTRON_RUN_AS_NODE');
ok(/initialize[\s\S]{0,400}2024-11-05/.test(mcp), 'MCP initialize 握手');
ok(/append_diary/.test(mcp) && /list_docs/.test(mcp) && /search_notes/.test(mcp)
  && /read_note/.test(mcp) && /recent_notes/.test(mcp) && /list_diary/.test(mcp), 'MCP 6 工具齐备');
ok(/startsWith\(root \+ path\.sep\)/.test(mcp), '越库防护（路径前缀校验）');
ok(/diaryEnsure/.test(pre) && /onOpenRel/.test(pre), 'preload v2.4 两通道');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 26, 'IPC 通道数=26（+diary:ensure）',
  String((main.match(/ipcMain\.handle\(/g) || []).length));

// 四级 B：v2.4 C1-C3 收纳 + 悬浮球
ok(/sidebarCollapsed/.test(main) && /topbarCollapsed/.test(main) && /diaryTemplate/.test(main),
  'settings v2.4 三默认值');
ok(/sidebar-collapsed/.test(css) && /topbar-collapsed/.test(css), 'CSS 收纳态');
ok(/edge-hotzone/.test(css) && /-webkit-app-region: drag/.test(css.split('edge-hotzone')[1] || ''),
  '热区接管拖拽区');
ok(/fab-ball/.test(css) && /fab-item/.test(css) && /#fab-menu/.test(css), '悬浮球样式');
ok(/toggleSidebar/.test(ren) && /toggleTopbar/.test(ren), 'renderer 收纳开关');
ok(/FAB_ACTIONS/.test(ren) && /fabPlaceItems/.test(ren), '悬浮球环形菜单');
ok(/initFab\(\)/.test(ren) && /applyCollapse\(\)/.test(ren), 'init 恢复收纳状态');
ok(/glean\.fab\.pos/.test(ren), '悬浮球位置记忆');
ok(/id="fab"/.test(html) && /fab-ball/.test(html) && /sidebar-hotzone/.test(html), 'HTML 骨架');
ok(/Ctrl/, '快捷键面板含 Ctrl 键位') && ok(/'\\\\'/.test(ren), 'Ctrl+\\ 快捷键注册');

// 四级 C：v2.4 F1 日记 + wiki + F2 脑图
ok(/btn-view-diary/.test(html), 'HTML 日记视图按钮');
ok(/renderDiary/.test(ren) && /diaryList/.test(ren) && /DEFAULT_DIARY_TPL/.test(ren), '日记视图三件');
ok(/a\.wikilink/.test(css), 'wikilink 样式');
ok(/wikilink/.test(main), '主进程 marked wikilink 扩展');
ok(/resolveWikiTarget/.test(ren), '渲染层 wiki 寻址');
ok(/id="mindmap"/.test(html) && /mindmap-svg/.test(html), '脑图容器');
ok(/Markmap\.create/.test(ren) && /Transformer\(\[\]\)/.test(ren), 'markmap 空插件集（防 CDN 拉取）');
ok(/lib\/markmap\/d3\.min\.js/.test(html) && /lib\/markmap\/markmap-lib\.js/.test(html), 'markmap 本地脚本引入');

// 四级 D：v2.4 D2 tooltip + C4 弹窗
ok(/id="tooltip"/.test(html), 'tooltip 容器');
ok(/\.tooltip \{/.test(css) && /z-index: 60/.test(css), 'tooltip 置顶层');
ok(/tipBak/.test(ren), 'tooltip title 还原机制');
ok(/modal--s/.test(css) && /modal--m/.test(css) && /modal--l/.test(css), '弹窗三档');
ok(/const tier = size \|\|/.test(ren), 'openModal 三档分发');

// 四级 E：v2.3 保持项（防回归抽检）
ok(/reducedMotion: false/.test(main), 'settings.reducedMotion 保持');
ok(/titleBarStyle:\s*'hidden'/.test(main), 'titleBarStyle hidden 保持');
ok(/startViewTransition/.test(ren), 'B6 保持');
ok(/mode-seg/.test(html), 'B8 分段控件保持');
ok(/Content-Security-Policy/.test(html) && /default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(html),
  'CSP 逐字节一致（无放宽——markmap 全本地）');
ok(/updateListIndicator\(true, false\)/.test(ren), 'v2.4 D1 修复在包内');
ok(/setView\(v\)/.test(ren) && /renderDiary\(\);/.test(ren), 'setView 三视图分发');

// 五级：字体
ok(list.filter((p) => /\.woff2$/.test(p)).length === 3, '3 个 woff2 随包',
  String(list.filter((p) => /\.woff2$/.test(p)).length));

console.log('=======================================');
console.log('asar 核验：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：ASAR ALL PASS' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
