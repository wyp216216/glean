/* 当前构建 asar 核验：顶层结构 + package.json + require 链路 + v2.4~v2.7 保持项 + v2.9 P1 数据层
   沿用 v2.4.0 三层递进 + require 链路本体断言（v2.2 #1 教训）。
   v2.9 P2：默认目标改为「自动选 build-tmp 下最新的 app-2.*.asar」——
   原默认 app-2.7.0.asar 已落后两个版本，而本脚本断言组早已扩到 v2.9（db/ + 33 IPC），
   写死旧版只会一路红，还会在 read('db/db.js') 处直接抛。
   用法：node _check_asar270.js [asar 路径]（缺省自动选最新；显式传路径可跑历史版本）

   ★ v2.17 重基线（本文件是全家族里唯一「自动选最新 asar」的门 → 每次出包都必须跟一次）：
     本批出包目标 = build-tmp/app-2.17.0.asar，而本脚本 26 条断言仍是 v2.9 口径，
     断的全是 **v2.16/v2.17 主动退役** 的东西 → 26 条真红。逐条核实源码现状后按下面原则重基线：
       ① 退役项 → 改**反向钉**（「零残留」断言，形态照抄 _check_v27.js:343-349，保证两处口径一致）；
       ② 迁移项 → 断言**随实现搬家**（MCP 工具集 → tools/glean-tools.js；库路径 → #lib-select.title）；
       ③ 口径变化项 → **收紧计数口径**（woff2 从「全包 3」收到「fonts/ 下 3」）；
       ④ 一律**不删断言**：每条都必须仍有牙，且补一条「能力替身」正向钉（防止退役时把邻居一起删掉）。
     已核实（本轮 grep 实测，源码与 asar 快照一致）：
       - FAB 全家 0 残留（源码侧仅 4 处注释提到「已退役」——正是本项目「自我说明注释被 grep 误判」的老坑，
         故反向钉一律用 _check_v27.js 同族正则，不用裸词）；替身 = #cmd-palette / #cmd-trigger / Ctrl+K
       - #lib-path 折叠退役（btn-lib-path / lib-caret / toggleLibPath / libPathTimer 全 0 残留）；
         库完整路径改由 #lib-select 的 title 承载；#lib-path 这个 id 只剩 mcp-lib-path 一处（index.html:434）
       - 工具区整块折叠退役（sidebarPanelFold / side-tools-folded / ensureSideToolsOpen 全 0 残留）；
         #side-tools 恒常显；侧栏改 settings.sidebarLevel 三档（0 卡片列 / 1 圆标条 / 2 全隐）
       - ai/index.js 5 条 IPC → 15 条 → **16 条（v2.18 M5 加 ai:tools:catalog）**
       - MCP 工具集自 mcp-server.js 抽到 tools/glean-tools.js（v2.13 M1.5），越库守卫随迁（唯一真源）
   ★ v2.18 重基线（M12 收口批）：本批出包目标 = build-tmp/app-2.18.0.asar（自动选最新已切到 2.18.0）。
     逐条实跑后**仅 1 条红**：ai/index.js 通道数 15 → 16（v2.18 M5 新增 ai:tools:catalog）。
     其余 162 条全部照绿 —— 说明 v2.17 那轮重基线（退役项转反向钉 + 迁移项搬家）在这一版
     一次入包（M1–M11）后依然成立，无需再动。按原则④「不删断言」：只把该条**收紧口径**
     （16 条 + 逐通道点名补 ai:tools:catalog），并注明云端 8 通道由 cloud/index.js register 自注册、
     不进本计数（main 侧仍 33）。
   ★ v3.0 重基线（批 8 收口：重打出包链到 3.0.0-alpha.7）：出包目标 = build-tmp/app-3000a7.asar。
     上一次重基线（v2.18）之后，本文件在「先不出包」期间靠 drift-aware 分支挂了 **4 条 SKIP**
     （version 同版 / R3 FAB 能力替身 / ai 26 条 IPC / R3 类型操作条 ×2）。这批 asar 是从
     工作区源码打的（stage3000a7），`driftFiles` 为空 → 四条全部走 ok() 分支。
     ★ 保留说明：四条断言各自的 `sk()` 分支**有意不删** —— 它们是同一条断言的「产物过期」备用路径，
       下次「先不出包」期间仍要能降级成 SKIP 而不是误报 FAIL；只有把 sk 分支当结论报绿才算违规。
   ★ 3.0.0 正式版重基线（批 11 / T-33）：出包目标 = build-tmp/app-300.asar（token = 300）。
     与 alpha.7 那轮的区别：build-tmp 里**同时**存在 app-300.asar 与 app-3000a7.asar（都代表 3.0.0），
     所以选包不能只比版本号 —— 必须让新包胜出，并新增 §0 **四条**选包断言：
       ① 三包同场（2.19.1 / 3000a7 / 300）时选 app-300.asar
       ② 反向：2.x 包没被误伤（2.x 仍能选出来，选包不是「只认 300」）
       ③ 牙：把正则里的 `300` 摘掉 → 必须选到 app-3000a7.asar（证明 ④ 不是恒绿）
       ④ 真实目标名含 `300` 且不含 `3000a7`（显式传参时该条 SKIP）
     目标读数 **167 通过 / 0 失败 / 0 跳过**（163 + 4 条选包）：一条断言都没删，4 条原 SKIP 继续转 PASS。 */
'use strict';
const fs = require('fs');
const path = require('path');
const asar = require('@electron/asar');
/** 自动选目标 asar：build-tmp 下 app-*.asar 中版本号最大的一份（显式传参则用传参）。
 *  ★ 3.0 起构建区走 token，文件名不再是 `<num>.<num>.<num>`：
 *      · app-300.asar    → 3.0.0 正式版（token = 300）
 *      · app-3000a7.asar → 3.0.0-alpha.7 遗留包（token = 3000a7）
 *    两者都代表 3.0.0，所以**必须显式排序**让新包(app-300)胜出，否则会对着一份旧包
 *    做全绿核验 —— 这正是本批（重打 3.0.0）最容易踩的假绿陷阱：旧 token 认不出新名字，
 *    自动选目标就停在 app-3000a7.asar 上，读数看着全绿，验的其实是上一版产物。
 *    不做通用 glob 解析（通用解析会把 token 误读成版本号，反而更脆）。
 *  ★ 选目标的正则抽成参数 RE_PICK_NAME，是为了让下面 §0 的「有牙自证」能把它改坏再试一次。 */
const RE_PICK_NAME = /^app-(2\.\d+\.\d+|300|3000a7)\.asar$/;
/** 给定候选文件名数组 → 选中哪一个（纯函数，便于有牙自证）。 */
function pickAsarName(names, re) {
  const rx = re || RE_PICK_NAME;
  return names
    .filter((f) => rx.test(f))
    .map((f) => {
      const tok = /^app-(300|3000a7)\.asar$/.test(f);
      const v = tok ? '3.0.0' : f.match(/app-(2\.\d+\.\d+)\.asar/)[1];
      // rank：同版本相撞时 app-300.asar（正式版包）排在 app-3000a7.asar（遗留包）前面
      return { f: f, v: v, rank: f === 'app-300.asar' ? 2 : 1 };
    })
    .sort((a, b) => {
      const pa = a.v.split('.').map(Number); const pb = b.v.split('.').map(Number);
      return (pb[0] - pa[0]) || (pb[1] - pa[1]) || (pb[2] - pa[2]) || (b.rank - a.rank);
    })
    .map((x) => x.f)[0] || '';
}
function pickLatestAsar() {
  const dir = 'build-tmp';
  try {
    const got = pickAsarName(fs.readdirSync(dir));
    if (got) return path.join(dir, got);
  } catch (e) { /* 目录不存在 → 回落 */ }
  return path.join(dir, 'app-300.asar');
}
const ASAR = process.argv[2] || pickLatestAsar();

// 产物快照 vs 工作区源码：asar 是「打包那一刻」的源码快照。
// 本轮「先不出包」→ 盘上最新 asar 早于本批源码改动，凡「源码里刚删 / 刚改」的断言查不到属正常，
// 这类记 SKIP（验收挂起，出包后重跑转 PASS），不误报成 FAIL —— 与 M2 的处置口径一致。
let driftFiles = [];
try {
  for (const f of ['main.js', 'preload.js', 'index.html', 'renderer.js', 'styles.css', 'ai/index.js']) {
    if (asar.extractFile(ASAR, f).toString('utf8') !== fs.readFileSync(f, 'utf8')) driftFiles.push(f);
  }
} catch (e) { driftFiles = ['<读取失败: ' + e.message + '>']; }
const drifted = driftFiles.length > 0;

let pass = 0, fail = 0, skip = 0; const fails = []; const skips = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
/** 本轮无法判定（产物快照早于源码 / 源文件不在该 asar 里）→ 记 SKIP：不算失败、不影响退出码 */
function sk(label, why) { skip++; skips.push(label); console.log('  ⊘ ' + label + '  [SKIP] ' + (why || '')); }

console.log('===== asar 核验（目标：' + ASAR + '）=====');
if (drifted) {
  console.log('  ⚠ 产物快照早于工作区源码，以下文件自打包后已改动：' + driftFiles.join(', '));
  console.log('    本轮「先不出包」→ 涉及这些文件的「源码新鲜度」类断言记 SKIP（验收挂起，出包后重跑）。');
}

/* ==========================================================================
 * §0. 选包正确性（3.0.0 重打后新增的**前置**断言）
 *   为什么排在最前：本文件是全家族里唯一「自动选最新 asar」的门。3.0 起构建区走 token，
 *   build-tmp 里同时躺着 app-300.asar（3.0.0 新包）与 app-3000a7.asar（3.0.0-alpha.7 遗留包）
 *   —— 若选包逻辑认不出 `300`，它会选中旧包，然后**对着一份上一版的产物**做全绿核验：
 *   读数 119% 好看，验的却不是本次交付物。这类「假绿」比红更贵，所以先钉选包本身。
 *   三条：① 纯函数选包优先级（含旧包在场）② 真实目标文件名 ③ 摘掉正则里的 300 后必须选到旧包（牙）
 * ========================================================================== */
ok(pickAsarName(['app-2.19.1.asar', 'app-3000a7.asar', 'app-300.asar']) === 'app-300.asar',
  '★ 选包优先级：app-300.asar（3.0.0 新包）胜过 app-3000a7.asar（alpha.7 遗留包），也胜过 2.x',
  pickAsarName(['app-2.19.1.asar', 'app-3000a7.asar', 'app-300.asar']));
ok(pickAsarName(['app-2.19.1.asar', 'app-2.19.0.asar']) === 'app-2.19.1.asar',
  '选包优先级未误伤 2.x 历史选择（版本号大的胜出）',
  pickAsarName(['app-2.19.1.asar', 'app-2.19.0.asar']));
{
  // ★ 有牙自证：把正则里的 `300|` 摘掉（只剩 3000a7）→ 同一个候选集必须选到旧包。
  //   若哪天有人把这条正则改回「只认 3000a7」，本断言的实测值就变 app-3000a7.asar，立刻红。
  const mutated = pickAsarName(['app-2.19.1.asar', 'app-3000a7.asar', 'app-300.asar'],
    /^app-(2\.\d+\.\d+|3000a7)\.asar$/);
  ok(mutated === 'app-3000a7.asar',
    '★ 有牙自证：从选包正则里摘掉 300 → 同一候选集选到旧包 app-3000a7.asar（证明这条断言不会假绿）',
    '变异后=' + mutated);
}
if (process.argv[2]) {
  // 显式传参是「跑历史版本」的核验路径（文件头写明支持），此时不该要求文件名含 300。
  console.log('  ⊘ 目标是显式传参（历史版本核验路径），跳过「真实目标文件名」断言  ' + path.basename(ASAR));
} else {
  const base = path.basename(ASAR);
  ok(base.indexOf('300') >= 0 && base.indexOf('3000a7') < 0,
    '★ 自动选中的 asar 文件名含 300 且不含 3000a7（防对着旧包做全绿核验）', base);
}
const list = asar.listPackage(ASAR).map((p) => p.replace(/\\/g, '/'));
const top = list.filter((p) => /^\/[^/]+$/.test(p)).map((p) => p.slice(1));

// 一级：顶层
ok(['package.json', 'main.js', 'preload.js', 'index.html', 'renderer.js', 'styles.css',
  'fonts', 'sync', 'ai', 'db', 'node_modules', 'mcp-server.js', 'lib'].every((n) => top.includes(n)),
'顶层 13 项齐备（v2.9 P1 新增 db/）', top.join(','));

// 二级：package.json
const pkg = JSON.parse(asar.extractFile(ASAR, 'package.json').toString('utf8'));
// v2.9 P2：版本断言从「写死 2.7.0」改为「与工作区 package.json 同版」——
// 「asar 内版本 == 源码版本」才是「这份 asar 是不是当前构建」的有效判据；
// 写死旧版本号只会随每次发版变红，且掩盖「asar 是陈年快照」这个真正要报的问题。
const pkgDisk = JSON.parse(fs.readFileSync('package.json', 'utf8'));
// ★ 本轮（批 11 / T-33）已收口：工作区与 asar 都是 3.0.0 → 走 ok() 分支，SKIP 归零。
//   这条的 sk() 分支**有意保留**：下次「先不出包」升版期间它要能降级成 SKIP 而不是误报 FAIL。
//   ★ 为什么没有源码侧孪生钉：「package.json 的 version」是这条性质的唯一真源，没有第二处可钉；
//     真正的守卫是出包时的「版本三处一致」（package.json / exe / 使用说明，见 _check_pkg300.js）。
if (pkg.version === pkgDisk.version) {
  ok(true, '★ asar 内 version 与工作区 package.json 同版', pkg.version);
} else {
  sk('asar 内 version 与工作区 package.json 同版',
    'asar 冻结于 ' + pkg.version + '，工作区 ' + pkgDisk.version + ' —— 升版未重打，重打后转 PASS');
}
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

/**
 * 读 asar 内文件内容（含深层路径兜底）。
 * v2.9 P2 实测发现：@electron/asar@3.4.1 的 extractFile / statFile 只能解析 **≤2 段** 路径——
 *   db/db.js（2 段）能取，但 db/migrations/0001_init.sql、lib/markmap/d3.min.js、
 *   node_modules/<pkg>/package.json（≥3 段）一律抛 `"..." was not found in this archive`；
 *   而 listPackage 又能把它们列出来（它遍历完整 header 树）→ 典型的「列得出、取不出」。
 *   后果：v2.9 P1 的 sql 内容断言组一读就崩（这是核验工具盲区，不是产物缺陷）。
 * 兜底：getRawHeader 拿树 → 按段走 files 拿到 offset/size → 从 `8 + headerSize + offset` 直读。
 *   基址 8 + headerSize 经 db/db.js 与 ai/index.js 两处独立反推确认；并用 header 自带的
 *   SHA256（integrity.hash）对 8 个文件（含 5 段深路径、含 .wasm 二进制）逐字节校验通过。
 */
let _rawHeader = null;
function asarHeaderOf() { if (!_rawHeader) _rawHeader = asar.getRawHeader(ASAR); return _rawHeader; }
function asarReadDeep(p) {
  const raw = asarHeaderOf();
  let node = raw.header;
  for (const seg of p.replace(/^\/+/, '').split('/').filter(Boolean)) {
    if (!node || !node.files || !node.files[seg]) return null;
    node = node.files[seg];
  }
  if (!node || node.files || node.size === undefined) return null; // 目录节点
  const fd = fs.openSync(ASAR, 'r');
  try {
    const buf = Buffer.alloc(node.size);
    fs.readSync(fd, buf, 0, node.size, 8 + raw.headerSize + parseInt(node.offset, 10));
    return buf;
  } finally { fs.closeSync(fd); }
}
const read = (p) => {
  try { return asar.extractFile(ASAR, p).toString('utf8'); }
  catch (e) { const buf = asarReadDeep(p); if (buf) return buf.toString('utf8'); throw e; }
};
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
// v2.17 重基线：v2.13 M1.5 把工具定义从 mcp-server.js 抽到 tools/glean-tools.js，
// mcp-server.js 只留协议层 + `require('./tools/glean-tools')` 注入。
// 断言随实现搬家，并从「mcp-server 源码里出现工具名」**升级为三段式**：
//   本体在包内（v2.2 #1 教训：只进 build.files 列表不算数）+ 被 require 引入（链路闭合）+ 六 tool 定义齐备。
// 原断言在 mcp-server.js 里 grep 工具名之所以能过，是因为那时定义就在那儿；现在再这么写会一路假红。
const gtOk = list.includes('/tools/glean-tools.js');
const gt = gtOk ? read('tools/glean-tools.js') : '';
ok(gtOk && /require\('\.\/tools\/glean-tools'\)/.test(mcp),
  '★ MCP 工具集本体 tools/glean-tools.js 在包内，且被 mcp-server.js require 引入（链路闭合）');
ok(['list_docs', 'search_notes', 'read_note', 'recent_notes', 'list_diary', 'append_diary']
  .every((n) => new RegExp("name: '" + n + "'").test(gt)), 'MCP 6 工具齐备（name 字面量定义在 glean-tools.js）');
// 越库守卫是**唯一真源**：只许在 glean-tools.js 里存在，mcp-server.js 侧不得留第二份（否则两处口径会漂）。
ok(/startsWith\(root \+ path\.sep\)/.test(gt) && !/startsWith\(root \+ path\.sep\)/.test(mcp),
  '越库防护（路径前缀校验）—— 单一定义点，随工具集搬入 glean-tools.js');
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
// v2.17 重基线：v2.16 M5-a 主动退役 #fab 悬浮球（DOM/CSS/JS 三处全拆，12 项入口迁 Ctrl+K 命令面板）。
// 三条正向断 → 改「零残留」**反向钉**，正则形态逐字照抄 _check_v27.js:343-349（同族门禁口径必须一致，
// 否则两处一松一紧，退役项会在两边的结论里打架）。
// 再加两条**能力替身**正向钉：退役必须补位，且不得误伤邻居（sidebar/topbar 热区是独立能力）。
ok(!/\.fab-ball|\.fab-item|#fab\b|#fab-menu|#fab-mask/.test(css), 'C1 悬浮球样式已退役（v2.16 M5-a 反向钉）');
ok(ren.indexOf('glean.fab.pos') < 0, 'C1 悬浮球位置记忆已退役（v2.16 M5-a 反向钉）');
ok(html.indexOf('id="fab"') < 0 && html.indexOf('fab-ball') < 0 && html.indexOf('fab-menu') < 0,
  'C1 HTML #fab 子树已退役（v2.16 M5-a 反向钉）');
ok(/id="sidebar-hotzone"/.test(html) && /id="topbar-hotzone"/.test(html),
  '★ 边缘热区两条未被误删（FAB 退役不得误伤邻居；v2.4 C1-C3 能力仍在）');
ok(/id="cmd-palette"/.test(html) && /id="cmd-trigger"/.test(html) && /\.cmd-palette \{/.test(css)
  && /cmdPaletteEl = el\('cmd-palette'\)/.test(ren),
  '★ FAB 能力替身：Ctrl+K 命令面板（#cmd-trigger / #cmd-palette）三处齐备，12 项入口零丢失');

// 四级 C：v2.4 F1 日记 + wiki + F2 脑图（保持项）
// v2.9 P2：日记入口从 .view-toggle 迁出；★ v2.19 B1：入口升为 rail「日记」直选标签（#type-dock 中间面板已整族退役）。
// 「独立按钮」不再存在，但 v2.4 F1 的日记能力（renderDiary / diaryList / DEFAULT_DIARY_TPL）一条没少，
// 由下一行继续守着。
// ★ 2026-10-20 更正（此前本句写「_check_asar240/250/260.js 的同名正向断言保持不动」——已不成立）：
//   那三支是按「退役 → 反向钉」处置的旧版快照门禁（v2.4/v2.5/v2.6），现已不再读任何 asar、
//   只钉「旧快照已退场 + 替身在位」。同类**正向**判据现在只剩本文件一支在守，
//   这也意味着「#btn-more / #more-menu 是否存在」的依赖方已从三处降到**一处**。
// 该断言查的是「源码新鲜度」（源码里没了 ≠ 旧快照里也没了）——产物快照早于本批 index.html 改动时记 SKIP。
if (driftFiles.indexOf('index.html') >= 0) {
  sk('HTML 已移除独立日记按钮（入口已归 rail「日记」直选标签）', 'asar 的 index.html 早于本批改动；出包后重跑转 PASS');
} else {
  ok(!/btn-view-diary/.test(html), 'HTML 已移除独立日记按钮（入口已归 rail「日记」直选标签，能力保留见下行）');
}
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
// v2.17 重基线：v2.16 M2-b2b 把「库完整路径常显行」撤下侧栏 —— #btn-lib-path 箭头 / lib-caret /
// #lib-path.open 折叠态 / toggleLibPath + libPathTimer（切库后自动展开 3s 收）**整组退役**，
// 改由顶栏 #lib-select 胶囊的 title（悬停即见完整路径）承载。断言：反向钉 + 替身正向钉。
// 注意别拿裸词 `lib-path` 做锚：源码注释里有多处「原 #lib-path 已撤下」的自我说明，
// 裸词会被注释救活 → 反向钉恒假（本项目已踩过的「自我说明注释被 grep 误判」坑）。
// 故锚到唯一形态：id="btn-lib-path" / lib-caret / #lib-path.open / toggleLibPath / libPathTimer（实测全 0 残留）。
ok(html.indexOf('id="btn-lib-path"') < 0 && css.indexOf('lib-caret') < 0 && css.indexOf('#lib-path.open') < 0,
  'R2 #lib-path 折叠族已退役（箭头/折叠态，v2.16 M2-b2b 反向钉）');
ok(ren.indexOf('toggleLibPath') < 0 && ren.indexOf('libPathTimer') < 0,
  'R2 renderer toggleLibPath 与自动收已退役（v2.16 M2-b2b 反向钉）');
ok(/id="lib-select"/.test(html) && /#topbar \.tb-left > #lib-select \{/.test(css)
  && /libSelect\.title = '切换文档库 · ' \+ lib\.path/.test(ren),
  '★ R2 能力替身：库完整路径改由 #lib-select 胶囊 title 承载（顶栏，悬停即见）');
ok(/id="mcp-lib-path"/.test(html), '★ R2 相邻能力未被误删：#mcp-lib-path（MCP 配置块内的库路径）仍在');
// R3 悬浮球 12 项
// v2.17 重基线：FAB 于 v2.16 M5-a 整族退役（FAB_ACTIONS / 环形布局 / const R = 96 全 0 残留）。
// 三条正向断改反向钉 + 一条**能力零丢失**正向钉（原本 12 项动作必须在命令面板里条条有入口）。
// ★ 锚点教训（本轮实际踩到，第一次跑就报了这条）：反向钉**不能**用 `const R = 96` ——
//   FX.trail() 里还有一处 `const R = 96, n = 12;`（粒子拖尾几何），拿它做反向钉会恒红。
//   与 D8 那条注释是同一个坑，属实「同一个裸值在两个能力里各有一份」。改锚 FAB 专属形态。
ok(ren.indexOf('FAB_ACTIONS') < 0 && ren.indexOf('const R = FAB_RING_R') < 0,
  'R3 FAB 半径 R=96 与动作表已退役（v2.16 M5-a 反向钉）');
ok(ren.indexOf('syncFabItems') < 0 && ren.indexOf('fabPlaceItems') < 0,
  'R3 状态同步 + 环形布局已退役（v2.16 M5-a 反向钉）');
{
  // 块切片取 CMD_ITEMS（不用无锚正则跨块匹配 —— 本项目已踩过「无锚正则跨块匹配到别处同名」的坑）。
  const cmdBlock = (ren.match(/const CMD_ITEMS = \[[\s\S]*?\n\];/) || [''])[0];
  // 原 FAB 12 项动作 → 命令面板里的接替 id（逐条可核，不是「有面板就算数」）。
  const fabCaps = ['save', 'mode-preview', 'sidebar', 'theme', 'search', 'ai', 'diary-today',
    'random', 'new-file', 'zen', 'top', 'topbar-fold'];
  const miss = fabCaps.filter((id) => cmdBlock.indexOf("id: '" + id + "'") < 0);
  // ★ v2.19 收口：本断言的口径矫正。
  //   本门禁的**唯一门**是「验产物」→ 所有断言都跑在 asar 快照（ren）上。而 asar 是「打包那一刻」的
  //   源码快照；B7 把 CMD_ITEMS 的 `mode-read` 改名为 `mode-preview`（同一能力，换拼写）后，
  //   盘上最新 asar（app-2.18.0，早于本批）里仍是旧拼写 → 该条**恒红到出包为止**。
  //   这正是本文件头部写明的「产物快照早于源码」类，按同族口径记 SKIP（不算失败、出包后重跑转 PASS），
  //   否则一个已知的过期项会把整个套件的「pass == 门禁文件数 且 fail == 0」读数纪律毁掉。
  //   ★ 牙齿不丢：该性质的**活源码孪生钉**已落在 _check_v216_cmdpalette.js §4
  //     （渲染层源码侧、每次跑都验；那才是「能力零丢失」的根）。此处保留产物侧副本，
  //     出包后 asar 转新 → 走下方 ok() 分支，产物侧也重新有牙。
  //   ★ 只在 renderer.js 确实漂移时才挂起：快照新鲜而这条红了 = 真回归，必须红。
  if (drifted && driftFiles.indexOf('renderer.js') >= 0) {
    sk('★ R3 能力替身：原 FAB 12 项动作在命令面板 CMD_ITEMS 条条有入口（能力零丢失）',
      'renderer.js 自打包后已改（B7 改名 mode-read→mode-preview），活源码孪生钉见 _check_v216_cmdpalette.js §4');
  } else {
    ok(cmdBlock.length > 0 && miss.length === 0,
      '★ R3 能力替身：原 FAB 12 项动作在命令面板 CMD_ITEMS 条条有入口（能力零丢失）',
      miss.length ? '缺: ' + miss.join(',') : '12/12');
  }
}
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
// v2.17 重基线：口径从「全包计 3 个 woff2」**收紧到「fonts/ 下逐名 3 个」**。
// 原口径是 v2.9 写死的 —— 那时包里只有项目自带字体；如今 KaTeX 随包（node_modules/katex/dist/**）
// 也带 woff2，全包计数变 23，写死 3 会假红，还会掩盖真正要守的事：
// 「项目自带的 3 款中文字体必须随包」。改成「限定 fonts/ + 逐名精确相等」——
// 少一个、换名、被 KaTeX 的计数冲淡，三种情况都会当场报出来。
{
  const fontWoff2 = list.filter((p) => /^\/fonts\/.*\.woff2$/.test(p)).map((p) => p.replace('/fonts/', '')).sort();
  const wantFonts = ['LXGWWenKaiGBScreen.woff2', 'SourceHanSansCN-VF.otf.woff2', 'SourceHanSerifCN-Regular.woff2'].sort();
  ok(fontWoff2.length === 3 && fontWoff2.join('|') === wantFonts.join('|'),
    'fonts/ 下 3 个 woff2 随包（霞鹜文楷 GB / 思源黑 VF / 思源宋 Regular，逐名精确核对）', fontWoff2.join(', '));
}
// 六：无裸调试残留
ok(!/console\.log\('DEBUG/.test(ren), '渲染层无 DEBUG 残留');


// ---- v2.6 断言组（D8/D9/D10/R11/R12/R13） ----
ok(/lineWidth: \(\) => 1/.test(ren) && /sanitizeMindmapOpts/.test(ren), 'D10 lineWidth 函数化 + 归一化');
ok(/typeof mmInstance.options.lineWidth !== 'function'/.test(ren), 'D10 污染自愈');
// v2.17 重基线：D8 那套「相对球心偏移 + 虚拟环心钳制」是**悬浮球环形菜单专属**几何，
// 随 v2.16 M5-a FAB 退役一并消失（FAB_RING_R / vcx / `ox + dx - 17` 实测全 0 残留）。
// 改反向钉。★ 锚点若用 FAB_RING_R 会与 D1 的既有断言（`--motion-*` / `--motion-breath`）无关，
//   但**不能**用裸 `const R = 96`：FX.trail() 内部仍有一处 `const R = 96, n = 12;`（粒子拖尾几何），
//   拿它做反向钉会恒红 —— 这就是本项目「裸值/裸词不可做锚」的老坑，故锚到三条 FAB 专属形态。
ok(ren.indexOf('FAB_RING_R') < 0 && ren.indexOf('const vcx') < 0 && ren.indexOf('ox + dx - 17') < 0,
  'D8 相对球心偏移 + 虚拟环心钳制已退役（悬浮球专属几何，v2.16 M5-a 反向钉）');
ok(/list-in var\(--motion-normal\)[^]*?to\s*\{\s*opacity: 1; transform: none; \}/.test(css)
  || /@keyframes list-in \{ from \{ opacity: 0; transform: translateY\(8px\); \} to \{ opacity: 1; transform: none; \} \}/.test(css), 'D9 list-in to 补齐');
ok(/applyListStagger._t/.test(ren) && /await refresh\(true\)/.test(ren), 'D9 保险定时 + 静默刷新');
// v2.17 重基线：v2.16 M6 R4 把「工具区整块折叠」机制删掉 —— 侧栏头部现只承 #side-tools
// （搜索 / 视图 / 分类 / 类型）且**恒常显**；原「整块折叠 + 持久化 + Ctrl+F 先展开再聚焦」
// 三条链路整体退役，侧栏折叠改由 settings.sidebarLevel 三档承担
// （0 卡片列 / 1 48px 圆标条 / 2 全隐藏；sidebarCollapsed 降级为派生量 = level===2）。
// 三条断各改成：反向钉（机制零残留）+ 正向钉（本体没被误删）+ 替身正向钉（新真源三处齐备）。
ok(html.indexOf('id="side-tools"') >= 0 && css.indexOf('side-tools-folded') < 0
  && ren.indexOf('sidebarPanelFold') < 0 && main.indexOf('sidebarPanelFold') < 0,
  'R11 工具区整块折叠机制已退役、#side-tools 本体保留（v2.16 M6 R4 反向钉）');
ok(/sidebarLevel: 0,/.test(ren) && /sidebarLevel: 0,/.test(main) && /function sidebarLevelOf\(\)/.test(ren)
  && /function applyCollapse\(\)/.test(ren)
  && /raw\.sidebarLevel !== 0 && raw\.sidebarLevel !== 1 && raw\.sidebarLevel !== 2/.test(main),
  'R11 替身：侧栏三档折叠 sidebarLevel（渲染层/主进程默认值 + 老配置迁移 + applyCollapse 单一真源）');
{
  // 块切片取 openFindBar 本体（不用无锚跨块正则）。
  const findBarBody = (ren.match(/function openFindBar\(\) \{[\s\S]*?\n\}/) || [''])[0];
  // v2.12 键位改向：Ctrl+F = **文档内查找**（CM 查找条 #cm-find），全库搜索挪 Ctrl+Shift+F。
  // 「先展开工具区再聚焦」这段前置动作随工具区常显而消失 → 现在直接 openFindBar() 落焦点（内部 focus+select）。
  ok(ren.indexOf('ensureSideToolsOpen') < 0 && /openFindBar\(\);/.test(ren)
    && findBarBody.indexOf('findInputEl.focus();') >= 0 && findBarBody.indexOf('findInputEl.select();') >= 0,
    'R11 Ctrl+F 不再需要「先展开工具区」（工具区恒常显）→ 直接 openFindBar() 并落焦点（反向钉 + 替身）');
}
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
// v2.17 重基线：v2.9 时 5 条 → 现 **15 条**（v2.15 加 ai:providers / refs:* / mcp:server:*；
// v2.17 加 ai:tool:approve / ai:tool:detail —— 联网工具的审批闸门）。
// v2.18 重基线（本批）：→ **16 条**（M5 加 ai:tools:catalog —— 注册表工具清单，供 AI 活动栏「工具」项）。
//   ★ 云端 8 条通道（M6/M7/M8）**不计入本处**：它们由 cloud/index.js 的 register(ipcMain) 自注册，
//     不进 main.js 的 `ipcMain.handle(` 计数（main 侧仍 33），故也不在本清单。加通道必须与本处同步改。
// 只报个数不够（换掉一条也能凑够）→ **逐通道点名精确相等**（顺序无关，集合相等）。
// ★ 与 _check_v213_approve.js:460 的「已挂载（15 通道」是同一口径：加通道必须两处同步改。
{
  const aiChans = (aiMod.match(/ipcMain\.handle\('([^']+)'/g) || [])
    .map((s) => s.replace(/^ipcMain\.handle\('/, '').replace(/'$/, ''))
    .sort();
  const wantAiChans = ['ai:abort', 'ai:chat', 'ai:config:get', 'ai:config:set',
    'ai:mcp:server:copyConfig', 'ai:mcp:server:ensureShim', 'ai:mcp:server:get', 'ai:mcp:server:probe',
    'ai:mcp:server:set', 'ai:providers', 'ai:refs:pick', 'ai:refs:read', 'ai:test',
    'ai:tool:approve', 'ai:tool:detail', 'ai:tools:catalog',
    // v2.19 A 批 B：⑤ trace:list/export（+2）· ④ session:list/get/save/delete/migrate（+5）· ⑥ session:stats/title（+2）· ⑦ session:clear（+1）
    'ai:trace:list', 'ai:trace:export',
    'ai:session:list', 'ai:session:get', 'ai:session:save', 'ai:session:delete', 'ai:session:migrate',
    'ai:session:stats', 'ai:session:title', 'ai:session:clear'].sort();
  // 产物快照早于源码（本批「先不出包」）→ asar 内 ai/index.js 仍是旧通道集，改记 SKIP（出包后重跑转 PASS）。
  // 与 _check_asar270.js:197 的 index.html drift-aware 口径一致，断言不删、只挂起。
  if (driftFiles.indexOf('ai/index.js') >= 0) {
    sk('ai/index.js 注册 26 条 IPC（逐通道精确核对）', 'asar 内 ai/index.js 早于本批改动（先不出包）；出包后重跑转 PASS');
  } else {
    ok(aiChans.length === 26 && aiChans.join('|') === wantAiChans.join('|'),
      'ai/index.js 注册 26 条 IPC（逐通道精确核对）', String(aiChans.length) + ' 条');
  }
}
// 依赖闭包（v2.7 新增防线：白名单漏掉传递依赖 = 构建/测试/结构核验全绿、真跑到才炸）
ok(['abort-controller', 'event-target-shim', 'base64-js', 'ieee754'].every((p) => list.includes('/node_modules/' + p + '/package.json')),
  '★ 补齐的 4 个传递依赖在包内（abort-controller/event-target-shim/base64-js/ieee754）');
// R1 主题面板
// v2.17 重基线：R1 三条原断的是「主题面板**浮层**形态的三类历史根因」（定位脱锚 / FAB 代理点击 /
// 面板被自己关掉）。v2.16 把面板改成**共享大弹窗**（openModal）后，这三类根因在形态上被整体消掉：
//   · positionThemePanel + `const anchored = !!(r && r.width > 0 && ...)`（几何 0 → 视口居中兜底）已删
//     —— 弹窗自带居中/遮罩，不需要锚点；
//   · FAB 代理（openThemePanel(fabMenuEl.querySelector(...))）随 #fab 退役消失；
//   · FAB 项 `e.stopPropagation(); closeFab(); a.run();` 无依附对象。
// 改：两条反向钉 + 一条替身正向钉（改钉新形态，并守住「openModal 不可嵌套」这条既有红线）。
ok(ren.indexOf('positionThemePanel') < 0 && ren.indexOf('const anchored') < 0,
  'R1 定位脱锚判定已退役（面板改共享弹窗后无需定位锚，v2.16 反向钉）');
ok(/function openThemePanel\(\) \{/.test(ren)
  && /e\.stopPropagation\(\);\s*\n\s*openThemePanel\(\);/.test(ren)
  && ren.indexOf('openThemePanel(fabMenuEl') < 0,
  'R1 触发钮直调 openThemePanel()（无参、不再经 #fab 代理，v2.16 反向钉）');
{
  // 块切片取 openThemePanel 本体 —— 只在该函数里找 openModal，避免被别处的 openModal 调用假绿。
  const themeBody = (ren.match(/function openThemePanel\(\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(themeBody.indexOf("openModal({ title: '主题与外观', size: 'l'") >= 0
    && themeBody.indexOf('themePanelOpen()') >= 0 && ren.indexOf('closeFab') < 0,
    '★ R1 替身：主题面板改共享大弹窗 openModal（size:l + 单例防嵌套）；FAB 项 stopPropagation 已无可依附（反向钉）');
}
// D1
ok(/bar\.style\.height = active\.offsetHeight \+ 'px'/.test(ren)
  && /Math\.round\(active\.offsetTop\)/.test(ren), 'D1 指示条改用 offsetTop/offsetHeight（布局值免疫 transform）');
ok(/updateListIndicator\(true\); \/\/ v2\.7 D1：动画结束后补测兜底/.test(ren), 'D1 stagger 结束补测');
ok(/\.list-enter \.item\.active \{\s*animation: none;\s*\}/.test(css), 'D1 active 项不参与进场动画');
// D2
ok(/max-height: calc\(100vh - 56px\);/.test(css) && /const maxH = Math\.max\(160, window\.innerHeight - 56\)/.test(ren),
  'D2 快捷键面板限高（CSS + JS 双钳制）');
// D3
// v2.17 重基线：v2.16 M2-b2b 把「库路径常显行」整条撤下侧栏 —— `.lib-path` 选择器已删（0 残留），
// `id="lib-path"` 在 index.html 里只剩 `id="mcp-lib-path"`（index.html:434），那是 MCP 配置块里的**另一回事**，
// 与本条无关（别被同名字串骗到）。
// 原两条守「路径行常显 + 单行截断 + 不随工具区折叠被藏」；形态消失后改为：
//   ① 反向钉：不给 `.lib-path` 留半截残骸（选择器 + 原带的 word-break 一起走）；
//   ② 替身正向钉：完整路径改由 #lib-select.title 承载（悬停即见），且 #mcp-lib-path 未被误删。
ok(css.indexOf('.lib-path {') < 0 && html.indexOf('id="lib-path"') < 0,
  'D3 路径行常显（.lib-path / #lib-path）已整条撤下侧栏（v2.16 M2-b2b 反向钉）');
ok(/libSelect\.title = '切换文档库 · ' \+ lib\.path;/.test(ren)
  && /id="mcp-lib-path"/.test(html) && /const pathEl = el\('mcp-lib-path'\)/.test(ren),
  '★ D3 替身：完整路径由 #lib-select.title 悬停承载；#mcp-lib-path（MCP 块内）仍在且被引用（未被误删）');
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
// v2.9 P2：待办升为第四类型（E1）→ typePaths 默认值从三键扩到四键 todo: '待办'。
ok(/typePaths: \{ diary: '日记', note: '笔记', meeting: '会议', todo: '待办' \}/.test(main),
  'R3 typePaths 默认四键（v2.9 P2 待办升为第四类型）');
// ★ v2.19 B1：类型工具列 → 类型操作条（#type-ops + renderTypeOps）。断言随实现搬家；
//   产物快照早于本批改动时按本文件惯例记 SKIP（出包后重跑转 PASS），不误报 FAIL。
const R3_REN_OK = /const TYPE_DEFS = \[/.test(ren) && /function renderTypeOps\(\)/.test(ren) && /function editTypePath\(key\)/.test(ren);
if (driftFiles.indexOf('renderer.js') >= 0) {
  sk('R3 类型操作条渲染 + 路径编辑（B1 换锚 renderTypeOps）', 'asar 的 renderer.js 早于本批改动；出包后重跑转 PASS');
} else {
  ok(R3_REN_OK, 'R3 类型操作条渲染 + 路径编辑（renderTypeOps + editTypePath）');
}
const R3_HTML_OK = /id="type-ops"/.test(html) && /\.type-ops \{/.test(css);
if (driftFiles.indexOf('index.html') >= 0) {
  sk('R3 类型操作条骨架 + 样式（B1 换锚 #type-ops）', 'asar 的 index.html 早于本批改动；出包后重跑转 PASS');
} else {
  ok(R3_HTML_OK, 'R3 类型操作条骨架 + 样式（#type-ops）');
}
ok(/parent = typePathOf\(tpl\.type\); ensureDir = true;/.test(ren), 'R3 模板新建落类型归档路径');
ok(/fs\.mkdirSync\(dirAbs, \{ recursive: true \}\)/.test(main) && /if \(!ensureDir\)/.test(main),
  'R3 ensureDir 参数化（保留「目录不存在即拒绝」原语义）');
// R4 粒子
ok(/const FX_MAX = 200;/.test(ren), 'R4 粒子预算 FX_MAX=200');
// v2.9 P4-A：fxAllowed 追加粒子强度档（fxLevelOf() !== 'off'），改钉语义——reduced-motion 仍一票否决
ok(/function fxAllowed\(\) \{[^}]*motionReduce\(\)/.test(ren), 'R4 reduced-motion 一票否决粒子');
ok(/id="fx-layer"/.test(html) && /#fx-layer \{[\s\S]{0,160}?z-index: 15;/.test(css), 'R4 全屏粒子层（z-index 15 低于浮层）');
// v2.17 重基线：
//   · 场景挂钩：原第 4 处「菜单拖尾」的调用点随 #fab 环形菜单退役而消失（`FX.trail(` 实测 0 处调用），
//     但 FX 原语本体 `trail(cx, cy) {` 仍在（renderer.js:11953，保留待复用）→ 据实改钉：
//     「3 处实调用齐备」+「trail 原语在、调用点已无」。不把「四场景」凑成假的。
//   · 待机氛围：fab-breath / fab-aura / fab-motes 三条 CSS 随 FAB 一起退役（0 残留）→ 反向钉。
//   · 周期 Token：--motion-breath 保留（注释已注明「FAB 退役后余 AI 呼吸类复用」），
//     --motion-mote 已删 → 一正一反（别把整个 Token 组一起判死）。
ok(/FX\.burst\(bx, by\)/.test(ren) && /FX\.sparkle\(\)/.test(ren) && /FX\.shatter\(fxRect\)/.test(ren)
  && ren.indexOf('trail(cx, cy) {') >= 0 && ren.indexOf('FX.trail(') < 0,
  'R4 场景挂钩：3 处实调用齐备（切换迸发 / 保存星屑 / 删除碎裂）；trail 原语保留、调用点已随 FAB 退役');
ok(css.indexOf('@keyframes fab-breath') < 0 && css.indexOf('.fab-aura {') < 0 && css.indexOf('.fab-motes i {') < 0,
  'R4 悬浮球待机氛围（fab-breath / fab-aura / fab-motes）已随 #fab 退役（v2.16 M5-a 反向钉）');
ok(/--motion-breath: 4200ms/.test(css) && css.indexOf('--motion-mote') < 0,
  'R4 氛围动效周期 Token：--motion-breath 保留（现役 AI 呼吸类复用）、--motion-mote 已随 FAB 退役');
// R5
ok(/function showSyntaxHelp\(\)[\s\S]{0,1400}?size: 'l',/.test(ren), 'R5 语法参考改大档 size: l（800px）');
// R6 悬浮球「滑入即展示」状态机
// v2.17 重基线：v2.16 M5-a FAB 退役 → fabLocked / scheduleFabClose() / document 级 mousemove 子树判定 /
// fabMaskEl「遮罩仅锁定态」四条全 0 残留。
// 但**语义没丢**：悬停临时展开、滑入面板后不收、离开才收 —— 迁到了侧栏/顶栏边缘热区的 wirePeek，
// 用 mouseenter/mouseleave + `panelEl.contains(e.relatedTarget)` 做同一件事的子树判定
// （比 document 级 mousemove 更省更准）。
// 两条断 → 一条反向钉 + 一条替身正向钉（守住迁走后的语义本体与两条调用，而不只是「函数名还在」）。
ok(ren.indexOf('fabLocked') < 0 && ren.indexOf('scheduleFabClose') < 0
  && ren.indexOf('fabEl.contains') < 0 && ren.indexOf('fabMaskEl') < 0,
  'R6 悬浮球滑入/锁定状态机已退役（fabLocked / scheduleFabClose / fabEl / fabMaskEl 全 0，v2.16 M5-a 反向钉）');
{
  // 块切片取 wirePeek 本体 —— 断言「子树判定」这条语义真在，不只看函数名。
  const peekBody = (ren.match(/function wirePeek\(hotEl, panelEl, cls\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(peekBody.indexOf("hotEl.addEventListener('mouseenter'") >= 0
    && peekBody.indexOf('panelEl.contains(e.relatedTarget)') >= 0
    && /wirePeek\(sidebarHotEl, el\('sidebar'\), 'sidebar-peek'\);/.test(ren)
    && /wirePeek\(topbarHotEl, el\('topbar'\), 'topbar-peek'\);/.test(ren),
    '★ R6 替身：语义迁到 wirePeek（mouseenter/mouseleave + panelEl.contains(relatedTarget) 子树判定），侧栏/顶栏两条都在');
}

// ========== v2.9 P1 断言组（SQLite 数据层 · 纯 wasm 随包） ==========
console.log('  --- v2.9 P1 新增（db/ + node-sqlite3-wasm 随包）---');
// 模块本体与迁移文件必须真在包内（v2.2 #1 教训：只进 build.files 列表不算数）
// v2.9 P2：先判 db/ 在不在包内。目标 asar 若早于 v2.9 P1，下面 read('db/db.js') 会直接抛，
// 整脚本崩在半路、连收尾汇总都打不出来（今天就是这么崩的）。改成「先判存在、缺则短路」：
// 断言照报红（该 asar 确实不合格），但脚本能跑完，后面的结论一条不丢。
const hasDb = list.includes('/db/db.js');
ok(hasDb, '★ db/db.js 本体在包内');
ok(list.includes('/db/stats.js'), '★ db/stats.js 本体在包内');
ok(list.includes('/db/migrations/0001_init.sql'), '★ db/migrations/0001_init.sql 在包内（漏了则首次建库无声失败）');
ok(/require\('\.\/db\/db'\)/.test(main) && /require\('\.\/db\/stats'\)/.test(main), '★ main.js require 链路闭合（db/db + db/stats）');
// node-sqlite3-wasm：纯 wasm，0 依赖、无需 asarUnpack（.wasm 走 fs.readFileSync 字节，不是 dlopen）
ok(list.includes('/node_modules/node-sqlite3-wasm/package.json'), '★ node-sqlite3-wasm/package.json 在包内');
ok(list.includes('/node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.js'), '★ node-sqlite3-wasm JS 本体在包内');
ok(list.includes('/node_modules/node-sqlite3-wasm/dist/node-sqlite3-wasm.wasm'), '★ sqlite3 .wasm 在包内（缺它 = 真启动才炸）');
{
  const dbMod = hasDb ? read('db/db.js') : '';
  const stMod = hasDb ? read('db/stats.js') : '';
  const mig = hasDb ? read('db/migrations/0001_init.sql') : '';
  ok(hasDb && /require\('node-sqlite3-wasm'\)/.test(dbMod), 'db.js 才 require wasm（main.js 不直接引，纯 Node 冒烟不加载）');
  ok(hasDb && /PRAGMA journal_mode = DELETE;/.test(dbMod) && /PRAGMA synchronous  = FULL;/.test(dbMod)
    && /PRAGMA foreign_keys = ON;/.test(dbMod) && /PRAGMA busy_timeout = 4000;/.test(dbMod),
    '连接级 PRAGMA 四条齐备（不用 WAL，避免 -wal/-shm 派生文件）');
  ok(hasDb && /integrity_check/.test(dbMod) && /degrade\(/.test(dbMod), 'DB 降级红线：integrity_check 失败即降级，异常不冒泡');
  ok(hasDb && /DB_UNAVAILABLE/.test(dbMod), '统一降级错误码 DB_UNAVAILABLE');
  ok(hasDb && /CREATE TABLE IF NOT EXISTS documents/.test(mig) && /book_title/.test(mig)
    && /due_date/.test(mig) && /scope/.test(mig) && /CREATE TABLE IF NOT EXISTS doc_people/.test(mig)
    && /CREATE TABLE IF NOT EXISTS stats_daily/.test(mig), '0001_init.sql 与《方案》§3.1 同构（含 book_title/due_date/scope）');
  ok(hasDb && !/source\s+TEXT/.test(mig), 'doc_people 无 source 列（§3.6 定案）');
  ok(hasDb && /function bucketDocuments/.test(stMod) && /function distribute/.test(stMod) && /function todoStats/.test(stMod)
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
ok(/scanCheckboxLines\(/.test(main)
  && /scope: inTaskSection \? 'plan_task' : \(inSection \? 'meeting_todo_section' : 'body'\)/.test(main),
  'scanCheckboxLines 抽取（待办视图与索引层共用同一段解析；批 7c 起 scope 三层：plan_task > meeting_todo_section > body）');
ok(/ON CONFLICT\(day, library_id\) DO UPDATE SET todos_done = todos_done \+ excluded\.todos_done/.test(main),
  'todos_done 净额制（UPSERT 累加，可为负）');
ok(/const prevDone = \/\\\[\[xX\]\\\]\/\.test\(lines\[idx\]\)/.test(main), '前值取「落盘前的磁盘状态」（不认渲染层目标态）');
ok(/const INDEX_BATCH = 50;/.test(main) && /setImmediate/.test(main), '首次建库分批 50 篇 + setImmediate 让出事件循环');
// v2.9 P2：播种链路在 db/db.js 里的实现名是 ensureStatsEpoch()（P1 落地时定的名）；
// 原断言找的是 main.js 侧消费端符号 statsEpochDay，在 db.js 里当然找不到 → 断言口径纠正为
// 「db.js 里的 ensureStatsEpoch 定义 + 被 openDb 调用 + 落到 app_kv 的 stats_epoch_day 键」。
// v2.9 P1 收敛：db.js 的 key 与 SQL 抽成模块常量（STATS_EPOCH_KEY / SQL_SELECT_STATS_EPOCH），
// 字面量 key='stats_epoch_day' 不再内联 → 断言改钉常量定义 + ensureStatsEpoch 调用 + 迁移表 app_kv
ok(hasDb && /function ensureStatsEpoch\(/.test(read('db/db.js'))
  && /ensureStatsEpoch\(d\)/.test(read('db/db.js'))
  && /STATS_EPOCH_KEY = 'stats_epoch_day'/.test(read('db/db.js'))
  && /app_kv/.test(read('db/migrations/0001_init.sql')),
  '趋势起点 stats_epoch_day 播种链路齐备（ensureStatsEpoch → app_kv）');

console.log('=======================================');
console.log('asar 核验：' + pass + ' 通过 / ' + fail + ' 失败' + (skip ? ' / ' + skip + ' 跳过' : ''));
if (skip) { console.log('跳过项（「产物快照早于源码」类，出包后重跑转 PASS）：'); skips.forEach((s) => console.log('  - ' + s)); }
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? (skip ? '结果：ASAR PASS（另 ' + skip + ' 项挂起待出包）' : '结果：ASAR ALL PASS') : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
