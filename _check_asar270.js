/* v2.7.0 asar 核验：顶层结构 + package.json + require 链路 + v2.4/v2.5/v2.6 保持项 + v2.7 新增项（R1~R6/D1~D3/R5）
   沿用 v2.4.0 三层递进 + require 链路本体断言（v2.2 #1 教训）。
   用法：node _check_asar270.js [asar 路径]（默认 build-tmp/app-2.7.0.asar） */
'use strict';
const asar = require('@electron/asar');
const ASAR = process.argv[2] || 'build-tmp/app-2.7.0.asar';

let pass = 0, fail = 0; const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}

console.log('===== asar 2.7.0 核验 =====');
const list = asar.listPackage(ASAR).map((p) => p.replace(/\\/g, '/'));
const top = list.filter((p) => /^\/[^/]+$/.test(p)).map((p) => p.slice(1));

// 一级：顶层
ok(['package.json', 'main.js', 'preload.js', 'index.html', 'renderer.js', 'styles.css',
  'fonts', 'sync', 'ai', 'db', 'node_modules', 'mcp-server.js', 'lib'].every((n) => top.includes(n)),
'顶层 13 项齐备（v2.9 P1 新增 db/）', top.join(','));

// 二级：package.json
const pkg = JSON.parse(asar.extractFile(ASAR, 'package.json').toString('utf8'));
ok(pkg.version === '2.7.0', 'version=2.7.0', pkg.version);
ok(pkg.main === 'main.js', 'main 指向 main.js');
ok(pkg.productName === 'Glean', 'productName=Glean');
ok(/拾穗/.test(pkg.description), 'description 含「拾穗」');
ok(pkg.build.files.includes('ai/**'), 'build.files 含 ai/**（模块必随包，否则 AI 功能静默失效）');

// 三级：★ require 链路
ok(list.includes('/node_modules/marked/package.json'), '★ marked/package.json 在包内');
ok(list.includes('/node_modules/marked/lib/marked.cjs'), '★ marked/lib/marked.cjs 本体在包内');
ok(list.includes('/node_modules/isomorphic-git/package.json'), '★ isomorphic-git 在包内');
ok(list.includes('/lib/markmap/d3.min.js') && list.includes('/lib/markmap/markmap-view.js')
  && list.includes('/lib/markmap/markmap-lib.js'), '★ lib/markmap 三件套在包内');
ok(list.includes('/node_modules/highlight.js/package.json'), '★ highlight.js/package.json 在包内（R10）');
ok(list.includes('/node_modules/highlight.js/lib/common.js'), '★ highlight.js/lib/common.js 本体在包内（R10）');

const read = (p) => asar.extractFile(ASAR, p).toString('utf8');
const main = read('main.js');
const pre = read('preload.js');
const ren = read('renderer.js');
const css = read('styles.css');
const html = read('index.html');
const mcp = read('mcp-server.js');
const aiMod = read('ai/index.js');

// 四级 A：v2.4 F3/F4 MCP + CLI（保持项）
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
// v2.9 P1 校正：v2.7 的 27 条 → v2.8 加 todo:scan/todo:toggle（2）→ 29；v2.9 P1 加 stats:*（4）→ 33。
// （v2.8 那两条当时没同步到这个脚本，因为本轮「先不出包」没跑打包链；此处一次性校正到位。）
ok((main.match(/ipcMain\.handle\(/g) || []).length === 33, 'IPC 通道数=33（v2.7 的 27 + v2.8 的 2 + v2.9 P1 的 4 条 stats:*）',
  String((main.match(/ipcMain\.handle\(/g) || []).length));

// 四级 B：v2.4 C1-C3 收纳 + 悬浮球（保持项）
ok(/sidebarCollapsed/.test(main) && /topbarCollapsed/.test(main) && /diaryTemplate/.test(main),
  'settings 收纳/日记模板默认值保持');
ok(/sidebar-collapsed/.test(css) && /topbar-collapsed/.test(css), 'CSS 收纳态');
ok(/edge-hotzone/.test(css) && /-webkit-app-region: drag/.test(css.split('edge-hotzone')[1] || ''),
  '热区接管拖拽区');
ok(/fab-ball/.test(css) && /fab-item/.test(css) && /#fab-menu/.test(css), '悬浮球样式');
ok(/glean\.fab\.pos/.test(ren), '悬浮球位置记忆');
ok(/id="fab"/.test(html) && /fab-ball/.test(html) && /sidebar-hotzone/.test(html), 'HTML 骨架');

// 四级 C：v2.4 F1 日记 + wiki + F2 脑图（保持项）
ok(/btn-view-diary/.test(html), 'HTML 日记视图按钮');
ok(/renderDiary/.test(ren) && /diaryList/.test(ren) && /DEFAULT_DIARY_TPL/.test(ren), '日记视图三件');
ok(/a\.wikilink/.test(css) && /wikilink/.test(main), 'wikilink 样式 + 主进程扩展');
ok(/resolveWikiTarget/.test(ren), '渲染层 wiki 寻址');
ok(/Markmap\.create/.test(ren) && /Transformer\(\[\]\)/.test(ren), 'markmap 空插件集（防 CDN 拉取）');
ok(/lib\/markmap\/d3\.min\.js/.test(html) && /lib\/markmap\/markmap-lib\.js/.test(html), 'markmap 本地脚本引入');

// 四级 D：v2.4 D2 tooltip + C4 弹窗（保持项）
ok(/id="tooltip"/.test(html) && /\.tooltip \{/.test(css), 'tooltip 容器 + 样式');
ok(/tipBak/.test(ren), 'tooltip title 还原机制');
ok(/modal--s/.test(css) && /modal--m/.test(css) && /modal--l/.test(css), '弹窗三档');
ok(/const tier = size \|\|/.test(ren), 'openModal 三档分发');

// 四级 E：v2.3 保持项（防回归抽检）
ok(/reducedMotion: false/.test(main), 'settings.reducedMotion 保持');
ok(/titleBarStyle:\s*'hidden'/.test(main), 'titleBarStyle hidden 保持');
ok(/startViewTransition/.test(ren), 'B6 保持');
ok(/mode-seg/.test(html), 'B8 分段控件保持');
ok(/Content-Security-Policy/.test(html) && /default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(html),
  'CSP 逐字节一致（无放宽——markmap/hljs 全本地）');
ok(/updateListIndicator\(true, false\)/.test(ren), 'v2.4 D1 修复在包内');
ok(/setView\(v\)/.test(ren) && /renderDiary\(\);/.test(ren), 'setView 三视图分发');

// ========== 四级 F：v2.5 R1~R10 新增项 ==========
console.log('  --- F. v2.5 新增（R1~R10）---');
// R4 更名
ok(/Glean · 拾穗/.test(main), 'R4 主进程窗口标题「Glean · 拾穗」');
ok(/<title>Glean · 拾穗<\/title>/.test(html) && /id="brand"/.test(html) && /brand-sub/.test(html),
  'R4 HTML 标题与品牌名（brand-sub）');
// R1 顶栏折叠
ok(/id="btn-more"/.test(html) && /id="more-menu"/.test(html), 'R1 HTML「⋯」与浮层容器');
ok(/compact-hide/.test(css) && /#more-menu/.test(css), 'R1 CSS compact-hide + 浮层');
ok(/TOPBAR_SECONDARY/.test(ren) && /applyTopbarCompact/.test(ren) && /buildMoreMenu/.test(ren)
  && /toggleTopbarCompact/.test(ren), 'R1 renderer 折叠三函数 + 次级清单');
ok(/topbarCompact: true/.test(main) && /topbarCompact: true/.test(ren), 'R1 settings.topbarCompact 默认双写');
// R2 库路径折叠
ok(/id="btn-lib-path"/.test(html) && /lib-caret/.test(css) && /#lib-path\.open/.test(css),
  'R2 HTML 箭头 + CSS 折叠态');
ok(/toggleLibPath/.test(ren) && /libPathTimer/.test(ren), 'R2 renderer toggleLibPath 与自动收');
// R3 悬浮球 12 项
ok(/FAB_ACTIONS/.test(ren) && /const R = 96/.test(ren), 'R3 FAB 半径 R=96');
ok((ren.match(/\{\s*id:\s*'(save|mode|sidebar|topbar|theme|search|diary|random|new|zen|shortcuts|top)'/g) || []).length === 12,
  'R3 FAB 动作 12 项', String((ren.match(/\{\s*id:\s*'(save|mode|sidebar|topbar|theme|search|diary|random|new|zen|shortcuts|top)'/g) || []).length));
ok(/syncFabItems/.test(ren) && /fabPlaceItems/.test(ren), 'R3 状态同步 + 环形布局');
// R5 脑图导出
ok(/id="mindmap-export-png"/.test(html) && /id="mindmap-export-svg"/.test(html), 'R5 HTML 导出双钮');
ok(/export:mindmap/.test(main) && /exportMindmap/.test(pre), 'R5 IPC export:mindmap + preload');
ok(/function exportMindmap/.test(ren) && /XMLSerializer/.test(ren), 'R5 渲染层导出实现');
// R6 脑图风格
ok(/id="mindmap-style"/.test(html), 'R6 HTML 风格选择器');
ok(/MINDMAP_STYLES/.test(ren) && /applyMindmapStyle/.test(ren) && /setOptions/.test(ren)
  && /mindmapStyle: 'mono'/.test(main), 'R6 四套风格 + 运行时切换');
ok(/id="mindmap-toolbar"/.test(html) && /#mindmap-toolbar/.test(css), 'R6/R5 脑图工具条');
// R7 脑图对照
ok(/id="status-mmdual"/.test(html), 'R7 HTML 对照钮');
ok(/setMindmapDual/.test(ren) && /data-mindmap-dual|dataset\.mindmapDual/.test(ren),
  'R7 setMindmapDual + dataset 开关');
ok(/body\[data-mindmap-dual='on'\] #reader/.test(css)
  && /body\[data-mindmap-dual='on'\] #mindmap/.test(css),
  'R7 CSS 分栏（正文/编辑器/脑图）');
ok(/function setMindmapDual[\s\S]{0,400}settings\.previewOn/.test(ren)
  && /function togglePreview[\s\S]{0,600}mindmapDualOn = false/.test(ren),
  'R7 与预览双向互斥（开对照踢预览 / 开预览关对照）');
// R8 平台分页
ok(/const TABS = \[/.test(ren) && /key: 'github'/.test(ren) && /key: 'gitee'/.test(ren)
  && /key: 'common'/.test(ren), 'R8 三页 TABS（github/gitee/common）');
ok(/reHomeSections/.test(ren), 'R8 平台区重挂载 reHomeSections');
ok(ren.indexOf('「凭据」') < 0 && ren.indexOf('「高级」') < 0 && ren.indexOf('「同步」页') < 0,
  'R8 旧页名零残留');
ok(/syncDialogTab: 'github'/.test(main), 'R8 settings.syncDialogTab 默认 github');
// R9 动效
ok(/--motion-stagger/.test(css), 'R9 stagger 步长 Token 化');
ok(/anim-tada-kf/.test(css) && /anim-pulse-kf/.test(css) && /anim-bounce-kf/.test(css)
  && /anim-shake-x/.test(css), 'R9 四个 keyframes 齐备');
ok(/applyListStagger/.test(ren), 'R9 列表交错入场');
// R10 代码高亮
ok(/require\('highlight\.js\/lib\/common'\)/.test(main), 'R10 主进程引入 hljs common');
ok(/renderer\.code|code\(token\)/.test(main) && /hljs/.test(main), 'R10 marked renderer.code 挂载');
ok(/--hl-keyword/.test(css) && /\.hljs-keyword/.test(css), 'R10 CSS hljs Token 与映射');
ok(/getLanguage/.test(main) && /highlightAuto/.test(main), 'R10 语言优先 + 自动兜底');
// v2.5 §15 登记 2：弹窗尺寸加大（已定稿）
ok(/#modal-box\.modal--s \{ width: 400px/.test(css) && /#modal-box\.modal--m \{ width: 600px/.test(css)
  && /#modal-box\.modal--l \{ width: 800px/.test(css), '登记2 弹窗三档 400/600/800');
ok(/\.modal\.wide \.modal-body \{ max-height: 70vh/.test(css), '登记2 wide body 滚动上限 70vh');
ok(/padding: 24px 28px 20px/.test(css), '登记2 弹窗内边距 24/28/20');
// D3~D7 修复保持
ok(/markmap-foreign/.test(css), 'D3 深色脑图节点文字修复');
ok(/\.sync-tab\.active/.test(css), 'D4 同步 Tab 激活态修复');
ok(/sync-settings/.test(css) && /58vh/.test(css), 'D5 弹窗定高修复');
ok(/color-mix\(in srgb, var\(--line\) 55%/.test(css), 'D6 按钮边框柔和化');

// 五级：字体
ok(list.filter((p) => /\.woff2$/.test(p)).length === 3, '3 个 woff2 随包',
  String(list.filter((p) => /\.woff2$/.test(p)).length));
// 六：无裸调试残留
ok(!/console\.log\('DEBUG/.test(ren), '渲染层无 DEBUG 残留');


// ---- v2.6 断言组（D8/D9/D10/R11/R12/R13） ----
ok(/lineWidth: \(\) => 1/.test(ren) && /sanitizeMindmapOpts/.test(ren), 'D10 lineWidth 函数化 + 归一化');
ok(/typeof mmInstance.options.lineWidth !== 'function'/.test(ren), 'D10 污染自愈');
ok(/const R = 96;/.test(ren) && /const vcx = Math.min\(Math.max\(cx, M\)/.test(ren)
  && /b.style.left = \(ox \+ dx - 17\)/.test(ren), 'D8 相对球心偏移 + 虚拟环心钳制');
ok(/list-in var\(--motion-normal\)[^]*?to\s*\{\s*opacity: 1; transform: none; \}/.test(css)
  || /@keyframes list-in \{ from \{ opacity: 0; transform: translateY\(8px\); \} to \{ opacity: 1; transform: none; \} \}/.test(css), 'D9 list-in to 补齐');
ok(/applyListStagger._t/.test(ren) && /await refresh\(true\)/.test(ren), 'D9 保险定时 + 静默刷新');
ok(/id="side-tools"/.test(html) && /body\.side-tools-folded #side-tools/.test(css), 'R11 工具区整块折叠');
ok(/sidebarPanelFold/.test(ren) && /sidebarPanelFold: false/.test(main), 'R11 持久化（渲染层+主进程默认值）');
ok(/ensureSideToolsOpen/.test(ren), 'R11 Ctrl+F/悬浮球先展开再聚焦');
ok(/id="btn-topbar-fold"/.test(html) && /fold-ico/.test(css) && /topbar-secondary-folded/.test(css), 'R12 顶栏常驻折叠钮');
ok(!/btnMore\.classList\.toggle\('hidden', !compact\)/.test(ren) && /btnTopbarFold\.addEventListener\('click'/.test(ren), 'R12 「⋯」不再被藏 + 折叠钮绑定');
ok(/--ease-in: cubic-bezier/.test(css) && /body\.boot-enter \{ animation: boot-in/.test(css)
  && /\.fade-swap \{ animation: fade-swap/.test(css) && /\.is-leaving \{ animation: item-out/.test(css), 'R13 四组新 keyframes/Token');
ok(/body\.topbar-collapsed:not\(\.topbar-peek\) #topbar/.test(css)
  && !/body\.topbar-collapsed #topbar \{ display: none; \}/.test(css), 'R13 顶栏折叠 max-height+visibility 过渡');
ok(/function fadeSwap\(/.test(ren) && /document\.body\.classList\.add\('boot-enter'\)/.test(ren)
  && /row\.classList\.add\('is-leaving'\)/.test(ren), 'R13 fadeSwap/boot-enter/移出动画 JS 挂载');
ok(/\.fold-ico \{ transition: transform var\(--motion-fast\)/.test(css), 'R13 fold-ico 翻转过渡');

// ========== v2.7 断言组（R1 / D1 / D2 / D3 / R2 / R3 / R4 / R5 / R6） ==========
console.log('  --- v2.7 新增（R1~R6 · D1~D3 · R5）---');
// 包完整性：ai 模块本体与 require 链路
ok(list.includes('/ai/index.js'), '★ ai/index.js 本体在包内（v2.2 #1 教训：只进 package.json 列表不算数）');
ok(/require\('\.\/ai\/index'\)\.createAi\(/.test(main), '★ main.js 挂载 ai 模块（require 链路闭合）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 33, 'main.js IPC 33 条（27 + v2.8 的 2 + v2.9 P1 的 4；ai 的 5 条在模块内自治）',
  String((main.match(/ipcMain\.handle\(/g) || []).length));
ok((aiMod.match(/ipcMain\.handle\(/g) || []).length === 5, 'ai/index.js 注册 5 条 IPC（config:get/set · test · chat · abort）',
  String((aiMod.match(/ipcMain\.handle\(/g) || []).length));
// 依赖闭包（v2.7 新增防线：白名单漏掉传递依赖 = 构建/测试/结构核验全绿、真跑到才炸）
ok(['abort-controller', 'event-target-shim', 'base64-js', 'ieee754'].every((p) => list.includes('/node_modules/' + p + '/package.json')),
  '★ 补齐的 4 个传递依赖在包内（abort-controller/event-target-shim/base64-js/ieee754）');
// R1 主题面板
ok(/function positionThemePanel\(trigger\)/.test(ren) && /const anchored = !!\(r && r\.width > 0 && r\.height > 0\)/.test(ren),
  'R1 定位脱锚判定（几何为 0 → 视口居中兜底）');
ok(/function openThemePanel\(trigger\)/.test(ren) && /openThemePanel\(fabMenuEl\.querySelector\('\[data-act="theme"\]'\)\)/.test(ren),
  'R1 悬浮球直调 openThemePanel（不再代理 btn-theme.click）');
ok(/e\.stopPropagation\(\); closeFab\(\); a\.run\(\);/.test(ren), 'R1 FAB 项点击 stopPropagation（根因 B 消除）');
// D1
ok(/bar\.style\.height = active\.offsetHeight \+ 'px'/.test(ren)
  && /Math\.round\(active\.offsetTop\)/.test(ren), 'D1 指示条改用 offsetTop/offsetHeight（布局值免疫 transform）');
ok(/updateListIndicator\(true\); \/\/ v2\.7 D1：动画结束后补测兜底/.test(ren), 'D1 stagger 结束补测');
ok(/\.list-enter \.item\.active \{\s*animation: none;\s*\}/.test(css), 'D1 active 项不参与进场动画');
// D2
ok(/max-height: calc\(100vh - 56px\);/.test(css) && /const maxH = Math\.max\(160, window\.innerHeight - 56\)/.test(ren),
  'D2 快捷键面板限高（CSS + JS 双钳制）');
// D3
ok(/\.lib-path \{[\s\S]{0,300}?text-overflow: ellipsis;/.test(css) && !/\.lib-path \{[\s\S]{0,300}?word-break: break-all;/.test(css),
  'D3 路径行常显单行截断（去 word-break）');
{
  const libAt = html.indexOf('id="lib-path"'), toolsAt = html.indexOf('id="side-tools"');
  ok(libAt >= 0 && toolsAt > libAt, 'D3 #lib-path 移出 #side-tools（不再随工具区折叠被藏）');
}
// R2 AI
ok(/aiGetConfig:/.test(pre) && /aiSetConfig:/.test(pre) && /aiTest:/.test(pre)
  && /aiChat:/.test(pre) && /aiAbort:/.test(pre) && /onAiStream:/.test(pre), 'R2 preload 六通道齐备');
ok(/isEncryptionAvailable\(\)/.test(aiMod) && /code: 1006/.test(aiMod), 'R2 加密不可用即拒存 1006');
ok(/safeStorage\.encryptString\(k\)/.test(aiMod) && /keyTail/.test(aiMod), 'R2 safeStorage 加密 + 只回尾 4 位');
ok(/res\.body\.getReader\(\)/.test(aiMod) && /ai:stream/.test(aiMod), 'R2 SSE 流式落主进程');
ok(/function lineDiff\(a, b\)/.test(ren) && /function aiAppendDiff\(before, after, scope\)/.test(ren),
  'R2 diff 预览三键（AI 不直接覆盖文稿）');
ok(/Content-Security-Policy/.test(html) && /default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:/.test(html),
  'R2 CSP 逐字节未放宽（AI 网络请求全在主进程，渲染层零出网）');
// R3 类型体系
ok(/type: 'diary'/.test(main) && /type: 'note'/.test(main) && /type: 'meeting'/.test(main), 'R3 模板 type 三值齐备');
ok(/typePaths: \{ diary: '日记', note: '笔记', meeting: '会议' \}/.test(main), 'R3 typePaths 默认三键');
ok(/const TYPE_DEFS = \[/.test(ren) && /function renderTypeDock\(\)/.test(ren) && /function editTypePath\(key\)/.test(ren),
  'R3 类型工具列渲染 + 路径编辑');
ok(/id="type-dock"/.test(html) && /\.type-dock \{/.test(css), 'R3 类型工具列骨架 + 样式');
ok(/parent = typePathOf\(tpl\.type\); ensureDir = true;/.test(ren), 'R3 模板新建落类型归档路径');
ok(/fs\.mkdirSync\(dirAbs, \{ recursive: true \}\)/.test(main) && /if \(!ensureDir\)/.test(main),
  'R3 ensureDir 参数化（保留「目录不存在即拒绝」原语义）');
// R4 粒子
ok(/const FX_MAX = 200;/.test(ren), 'R4 粒子预算 FX_MAX=200');
ok(/function fxAllowed\(\) \{ return !!fxCtx && !motionReduce\(\); \}/.test(ren), 'R4 reduced-motion 一票否决粒子');
ok(/id="fx-layer"/.test(html) && /#fx-layer \{[\s\S]{0,160}?z-index: 15;/.test(css), 'R4 全屏粒子层（z-index 15 低于浮层）');
ok(/FX\.burst\(bx, by\)/.test(ren) && /FX\.sparkle\(\)/.test(ren) && /FX\.shatter\(fxRect\)/.test(ren) && /FX\.trail\(/.test(ren),
  'R4 四场景挂钩齐备（切换迸发/保存星屑/删除碎裂/菜单拖尾）');
ok(/@keyframes fab-breath/.test(css) && /\.fab-aura \{/.test(css) && /\.fab-motes i \{/.test(css),
  'R4 悬浮球待机氛围（纯 CSS 零 JS 常驻）');
ok(/--motion-breath: 4200ms/.test(css) && /--motion-mote: 5400ms/.test(css), 'R4 氛围动效周期 Token 化');
// R5
ok(/function showSyntaxHelp\(\)[\s\S]{0,1400}?size: 'l',/.test(ren), 'R5 语法参考改大档 size: l（800px）');
// R6
ok(/let fabLocked = false;/.test(ren) && /function scheduleFabClose\(\)/.test(ren)
  && /document\.addEventListener\('mousemove', \(e\) => \{/.test(ren) && /fabEl\.contains\(e\.target\)/.test(ren),
  'R6 滑入即展示状态机（mousemove 子树判定 + 180ms 消抖）');
ok(/fabMaskEl\.classList\.toggle\('open', !!withMask\)/.test(ren), 'R6 遮罩仅锁定态（滑入展开不挂）');

// ========== v2.9 P1 断言组（SQLite 数据层 · 纯 wasm 随包） ==========
console.log('  --- v2.9 P1 新增（db/ + node-sqlite3-wasm 随包）---');
// 模块本体与迁移文件必须真在包内（v2.2 #1 教训：只进 build.files 列表不算数）
ok(list.includes('/db/db.js'), '★ db/db.js 本体在包内');
ok(list.includes('/db/stats.js'), '★ db/stats.js 本体在包内');
ok(list.includes('/db/migrations/0001_init.sql'), '★ db/migrations/0001_init.sql 在包内（漏了则首次建库无声失败）');
ok(/require\('\.\/db\/db'\)/.test(main) && /require\('\.\/db\/stats'\)/.test(main), '★ main.js require 链路闭合（db/db + db/stats）');
// node-sqlite3-wasm：纯 wasm，0 依赖、无需 asarUnpack（.wasm 走 fs.readFileSync 字节，不是 dlopen）
ok(list.includes('/node_modules/node-sqlite3-wasm/package.json'), '★ node-sqlite3-wasm/package.json 在包内');
ok(list.includes('/node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.js'), '★ node-sqlite3-wasm JS 本体在包内');
ok(list.includes('/node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.wasm'), '★ sqlite3 .wasm 在包内（缺它 = 真启动才炸）');
{
  const dbMod = read('db/db.js');
  const stMod = read('db/stats.js');
  const mig = read('db/migrations/0001_init.sql');
  ok(/require\('node-sqlite3-wasm'\)/.test(dbMod), 'db.js 才 require wasm（main.js 不直接引，纯 Node 冒烟不加载）');
  ok(/PRAGMA journal_mode = DELETE;/.test(dbMod) && /PRAGMA synchronous  = FULL;/.test(dbMod)
    && /PRAGMA foreign_keys = ON;/.test(dbMod) && /PRAGMA busy_timeout = 4000;/.test(dbMod),
    '连接级 PRAGMA 四条齐备（不用 WAL，避免 -wal/-shm 派生文件）');
  ok(/integrity_check/.test(dbMod) && /degrade\(/.test(dbMod), 'DB 降级红线：integrity_check 失败即降级，异常不冒泡');
  ok(/DB_UNAVAILABLE/.test(dbMod), '统一降级错误码 DB_UNAVAILABLE');
  ok(/CREATE TABLE IF NOT EXISTS documents/.test(mig) && /book_title/.test(mig)
    && /due_date/.test(mig) && /scope/.test(mig) && /CREATE TABLE IF NOT EXISTS doc_people/.test(mig)
    && /CREATE TABLE IF NOT EXISTS stats_daily/.test(mig), '0001_init.sql 与《方案》§3.1 同构（含 book_title/due_date/scope）');
  ok(!/source\s+TEXT/.test(mig), 'doc_people 无 source 列（§3.6 定案）');
  ok(/function bucketDocuments/.test(stMod) && /function distribute/.test(stMod) && /function todoStats/.test(stMod)
    && /function streakAndHeatmap/.test(stMod) && /function meetingStats/.test(stMod),
    'db/stats.js 五个聚合单一真源齐备');
  // 口径防漂：stats:* handler 里不得出现内联 SQL
  const statsBlock = main.slice(main.indexOf("ipcMain.handle('stats:words-series'"), main.indexOf('function initDbIndex'));
  ok(!/SELECT |INSERT |UPDATE |DELETE /i.test(statsBlock), '★ stats:* handler 内零内联 SQL（只有编排，零口径漂移风险）');
}
// preload 四通道 + 进度事件
ok(/statsWordsSeries:/.test(pre) && /statsSourceDist:/.test(pre) && /statsTodoRate:/.test(pre)
  && /statsOverview:/.test(pre) && /onIndexProgress:/.test(pre), 'preload stats 四通道 + 进度事件齐备');
// 降级与迁移链路
ok(/DATA_MARKERS = \['settings\.json', 'sync-config\.json', 'sync-state\.json', 'glean\.db'\]/.test(main),
  '★ DATA_MARKERS 两处共用的数组已含 glean.db（漏了则「只有 db 的旧目录」整场迁移被跳过）');
ok(/scanCheckboxLines\(/.test(main) && /scope: inSection \? 'meeting_todo_section' : 'body'/.test(main),
  'scanCheckboxLines 抽取（待办视图与索引层共用同一段解析）');
ok(/ON CONFLICT\(day, library_id\) DO UPDATE SET todos_done = todos_done \+ excluded\.todos_done/.test(main),
  'todos_done 净额制（UPSERT 累加，可为负）');
ok(/const prevDone = \/\\\[\[xX\]\\\]\/\.test\(lines\[idx\]\)/.test(main), '前值取「落盘前的磁盘状态」（不认渲染层目标态）');
ok(/const INDEX_BATCH = 50;/.test(main) && /setImmediate/.test(main), '首次建库分批 50 篇 + setImmediate 让出事件循环');
ok(/statsEpochDay/.test(read('db/db.js')) && /app_kv/.test(read('db/migrations/0001_init.sql')),
  '趋势起点 stats_epoch_day 播种链路齐备');

console.log('=======================================');
console.log('asar 核验：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：ASAR ALL PASS' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
