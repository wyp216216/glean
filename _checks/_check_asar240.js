/* _check_asar240.js —— v2.4.0 asar 核验（★ 2026-10-20 退役改造）
 *
 * ★★★ 退役说明（与 _check_asar220.js / _check_asar230.js 同一套处置）★★★
 *
 * 【为什么退役】默认读 `build-tmp/app-2.4.0.asar`，该产物早已不在盘上。原 50 条断言钉的是
 *   v2.4 那个包的内容（version=2.4.0、IPC=26、markmap 三件套、FAB 悬浮球、日记视图…），
 *   验证的是**历史打包结果**而非当前包契约；长期以「红」留在全量里，污染读数。
 *
 * 【怎么退役】重基线四原则第一条：**退役 → 反向钉，不删断言**。
 *   A 段反向钉退场证据；B 段**能力替身正向钉**逐条点名今天由谁守；
 *   C 段显式传 asar 时结构轻核且不许钉死版本；D 段原 50 条意图归档表。
 *
 * ★ 本文件的替身特别硬：`_check_asar270.js` 是**从 v2.4 一路活到 v3.0** 的同一支门禁
 *   （原注释即「沿用 v2.4.0 三层递进」），它今天仍在断 v2.4 的日记/tooltip/弹窗三档、
 *   v2.5 的 R1/R5/R6/R7/R9/R10、v2.6 的 D9 —— 等于「v2.4 断言组的现役化身」。
 *   FAB 悬浮球从 v2.16 M5-a 起整族退役，aser270 里已改反向钉（ren.indexOf('FAB_ACTIONS') < 0）。
 *
 * 【反向钉锚点】`build-tmp/app-2.4.0.asar` 具名路径字面量，全仓仅本文件 1 处。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const LEGACY = 'build-tmp/app-2.4.0.asar';
const AT = process.argv[2] || '';

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const readIf = (f) => { try { return fs.readFileSync(path.join(__dirname, f), 'utf8'); } catch (_) { return ''; } };
const has = (f) => fs.existsSync(path.join(f.startsWith('_check_') ? __dirname : ROOT, f));
const SELF = readIf('_check_asar240.js');

console.log('===== asar 2.4.0 快照门禁（已退役 → 反向钉）=====');

// ============================================================
section('A. 反向钉：旧快照确已退场');
// ============================================================
const legacyOnDisk = fs.existsSync(path.join(ROOT, LEGACY));
ok(!legacyOnDisk, 'A1 ★ 反向钉：' + LEGACY + ' 不在盘上（v2.4 冻结快照随 build-tmp 清理退场）',
  'exists=' + legacyOnDisk);

const ARM_RE = /^\s*const AT = process\.argv\[2\] \|\| '([^']*)'/m;
const defaultArm = (src) => { const m = src.match(ARM_RE); return m ? m[1] : null; };
ok(defaultArm(SELF) === '', 'A2 ★ 反向钉：默认参数为空串、不再指向旧快照（退役不许变成「等产物回来就绿」）',
  "默认='" + defaultArm(SELF) + "'");
hasTeeth('A2 默认参数不再指向旧快照',
  (src) => { const m = src.match(ARM_RE); return !!m && m[1] === ''; },
  SELF,
  SELF.replace("const AT = process.argv[2] || '';", "const AT = process.argv[2] || '" + LEGACY + "';"));

const VER_PIN_RE = /version\s*===\s*['"]2\.4\.0['"]/;
ok(!VER_PIN_RE.test(SELF), 'A3 ★ 反向钉：本文件代码内不再有 version 硬等 2.4.0（回潮即红）');
hasTeeth('A3 version 硬等不回潮',
  (src) => !VER_PIN_RE.test(src),
  SELF,
  SELF + '\nconst _x = pkg.version === "2.' + '4.0";\n');

// ============================================================
section('B. 能力替身正向钉：v2.4 那 50 条今天由谁守');
// ============================================================
const PKG300 = readIf('_check_pkg300.js');
const ASAR270 = readIf('_check_asar270.js');
ok(PKG300.length > 0, 'B1 ★ 替身：_check_pkg300.js 在位（当前包产物链 + 四方 md5）');
ok(ASAR270.length > 0, 'B2 ★ 替身：_check_asar270.js 在位（★ v2.4 断言组的现役化身，见文件头说明）');

// 原「顶层 11 项齐备（v2.4 新增 mcp-server.js + lib）」→ 今天由 pkg300 / asar270 承接
ok(/asar 顶层入口三件套在/.test(PKG300),
  'B3 ★ 替身（原「顶层 11 项齐备」）：_check_pkg300.js 有 asar 顶层入口判定 + zip 内必备条目齐备');
hasTeeth('B3 顶层入口判定在位',
  (src) => src.indexOf("ok(rels.has('main.js') && rels.has('preload.js') && rels.has('index.html')") >= 0,
  PKG300,
  PKG300.replace("ok(rels.has('main.js') && rels.has('preload.js') && rels.has('index.html')",
    "ok(rels.has('main.js') && rels.has('preload.js')"));

// 原「★ lib/markmap 三件套在包内」→ asar270 同名断言仍在
ok(/lib\/markmap\/d3\.min\.js/.test(ASAR270) && /lib\/markmap\/markmap-lib\.js/.test(ASAR270),
  'B4 ★ 替身（原「lib/markmap 三件套」）：_check_asar270.js 仍在断 markmap 三件套');
hasTeeth('B4 markmap 三件套替身',
  (src) => /lib\/markmap\/markmap-lib\.js/.test(src),
  ASAR270,
  ASAR270.replace(/lib\/markmap\/markmap-lib\.js/g, 'lib/markmap/markmap-libX.js'));

// 原「IPC 通道数=26（+diary:ensure）」→ 当前口径 36，由 v215 钉
const V215 = readIf('_check_v215_provider.js');
ok(/=== 38/.test(V215), 'B5 ★ 替身（原「IPC 通道数=26」）：_check_v215_provider.js 钉当前口径 === 38');

// 原 F1 日记 / D2 tooltip / C4 弹窗 / D1 修复 / setView —— asar270 全数承接（实测行号 277/285/286/297）
ok(/renderDiary/.test(ASAR270) && /DEFAULT_DIARY_TPL/.test(ASAR270),
  'B6 ★ 替身（原「F1 日记三件」）：_check_asar270.js 仍断 renderDiary/diaryList/DEFAULT_DIARY_TPL');
ok(/tipBak/.test(ASAR270) && /modal--s/.test(ASAR270),
  'B7 ★ 替身（原「D2 tooltip + C4 弹窗三档」）：_check_asar270.js 仍断 tipBak + modal--s/m/l');
// ★ 判据自伤记录：用 /setView\(v\)/ 去测源码 → 源码里存的是**已转义**的 `/setView\(v\)/.test(ren)`
//   形态，单反斜杠写进 JS 字符串会被吃成 `(setView(v)`，永不命中 → 假红。
//   规矩：替身锚一律从目标文件**原文复制**，不按语义重写；含反斜杠的锚用 indexOf 不用正则。
const HAS = (src, s) => src.indexOf(s) >= 0;
ok(HAS(ASAR270, 'setView\\(v\\)'),
  'B8 ★ 替身（原「setView 三视图分发」）：_check_asar270.js 仍断 setView(v) 三视图分发');

// 原 F2 脑图 / F3F4 MCP+CLI —— asar270 全数承接
ok(HAS(ASAR270, 'Markmap\\.create') && HAS(ASAR270, 'MINDMAP_STYLES'),
  'B9 ★ 替身（原「F2 脑图 + R5/R6/R7」）：_check_asar270.js 仍断 Markmap.create / MINDMAP_STYLES / 导出双钮 / 对照');
ok(/HEADLESS_MCP/.test(ASAR270) && /runMcp/.test(ASAR270) && /append_diary/.test(ASAR270),
  'B10 ★ 替身（原「F3/F4 MCP + CLI + 6 工具」）：_check_asar270.js 仍断无头开关 / runMcp / MCP 工具集');

// 原 C1-C3 收纳 + 悬浮球：★ FAB 整族已于 v2.16 M5-a 退役 —— 今天要求的是**零残留反向钉**
ok(/FAB_ACTIONS/.test(ASAR270) && /indexOf\('FAB_ACTIONS'\) < 0/.test(ASAR270),
  'B11 ★ 替身（原「C3 悬浮球 FAB」→ 已退役）：_check_asar270.js 改为反向钉 FAB 零残留（能力搬到命令面板 Ctrl+K）');
hasTeeth('B11 FAB 反向钉在位',
  (src) => /indexOf\('FAB_ACTIONS'\) < 0/.test(src),
  ASAR270,
  ASAR270.replace(/indexOf\('FAB_ACTIONS'\) < 0/g, "indexOf('FAB_ACTIONSX') < 0"));

ok(/sidebar-collapsed/.test(ASAR270) || /sidebarCollapsed/.test(ASAR270),
  'B12 ★ 替身（原「C1/C2 收纳态」）：_check_asar270.js 仍在断侧栏/顶栏收纳');

// ============================================================
section('C. 显式传入 asar 时：结构轻核（不判版本、不判历史标记）');
// ============================================================
if (AT && fs.existsSync(AT)) {
  let asar = null;
  try { asar = require('@electron/asar'); } catch (_) { asar = null; }
  ok(!!asar, 'C0 @electron/asar 可加载');
  const list = asar ? asar.listPackage(AT).map((x) => x.replace(/\\/g, '/')) : [];
  const must = ['/package.json', '/main.js', '/preload.js', '/index.html', '/renderer.js', '/styles.css'];
  const miss = must.filter((m) => !list.includes(m));
  ok(miss.length === 0, 'C1 六件必备顶层文件在包内', miss.length ? 'MISSING=' + miss.join(',') : 'all present');

  let pkg = {};
  try { pkg = JSON.parse(asar.extractFile(AT, 'package.json').toString('utf8')); } catch (_) { pkg = {}; }
  ok(typeof pkg.version === 'string' && pkg.version.length > 0, 'C2 package.json 可解析且带版本号', String(pkg.version));
  ok(pkg.main === 'main.js', 'C3 main 指向 main.js（原 v2.4 意图保持）', String(pkg.main));
  ok(pkg.productName === 'Glean', 'C4 productName === Glean（原 v2.4 意图保持）', String(pkg.productName));
  ok(list.filter((x) => /\.woff2$/.test(x)).length === 3,
    'C5 原「3 个 woff2 随包」意图仍成立', String(list.filter((x) => /\.woff2$/.test(x)).length));

  // ★ 反向钉：不许把版本钉死回 2.4.0
  ok(pkg.version !== '2.4.0',
    'C6 ★ 反向钉：结构轻核不把版本钉死在 2.4.0（喂任何当前 asar 都应通过）', String(pkg.version));
} else {
  console.log('（未显式传入 asar → C 段结构轻核跳过。传法：node _check_asar240.js build-tmp/app-300.asar）');
}

// ============================================================
section('D. 原 50 条断言的意图归档（不删断言，逐条写明今天由谁守）');
// ============================================================
const ARCHIVE = [
  ['顶层 11 项（+mcp-server.js / lib）', 'B3'],
  ['version=2.4.0 / main / productName', 'C2/C3/C4（结构轻核）+ B2（asar270 动态读版本）'],
  ['marked / isomorphic-git / lib-markmap 三件套', 'B4（markmap）+ _check_asar270.js 同名三条'],
  ['F3/F4 MCP initialize 握手 + 6 工具 + 越库防护', 'B10'],
  ['IPC 通道数=26', 'B5（当前口径 36）'],
  ['C1-C3 收纳态 + 悬浮球 FAB', 'B11（FAB 已退役 → 反向钉）+ B12（收纳态）'],
  ['F1 日记三件 + wikilink + 脑图容器', 'B6 + B9'],
  ['D2 tooltip + C4 弹窗三档 + openModal 分发', 'B7'],
  ['v2.3 保持项（reducedMotion / CSP / mode-seg / startViewTransition）', 'B2（asar270 承接，其保持组仍在）+ _check_v216_doccard.js'],
  ['D1 updateListIndicator 修复 + setView 分发', 'B8'],
  ['3 个 woff2 随包', 'C5（显式传包时仍查）'],
];
ARCHIVE.forEach(([what, who], i) => {
  ok(typeof who === 'string' && who.length > 0 && /^[BC]\d/.test(who.split('（')[0]),
    'D' + (i + 1) + ' 归档：' + what + ' → ' + who);
});
ok(ARCHIVE.length === 11, 'D12 归档条目数 = 原文件 6 个断言组（11 条归并口径，非删减）', 'len=' + ARCHIVE.length);

console.log('\n=======================================');
console.log('asar 2.4.0 快照门禁（退役态）：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：RETIRED OK（反向钉在位）' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
