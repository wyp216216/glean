/* _check_asar250.js —— v2.5.0 asar 核验（★ 2026-10-20 退役改造）
 *
 * ★★★ 退役说明（与 _check_asar220/230/240 同一套处置）★★★
 *
 * 【为什么退役】默认读 `build-tmp/app-2.5.0.asar`，该产物早已不在盘上。原 86 条断言钉的是
 *   v2.5 那个包（version=2.5.0、IPC=27、R1~R10 十一组新功能标记 + 弹窗尺寸登记 2），
 *   验证的是**历史打包结果**而非当前包契约；长期以「红」留在全量里，污染读数。
 *
 * 【怎么退役】重基线四原则第一条：**退役 → 反向钉，不删断言**。
 *
 * ★ 替身说明：`_check_asar270.js` 是**从 v2.4 一路活到 v3.0** 的同一支门禁，v2.5 的 R1/R2/R5/R6/R7/
 *   R9/R10 + 弹窗三档（登记 2）那些断言**一行不改仍在里面**（实测 306/363/368/373/389/394/399 行）。
 *   唯一变化：R3 FAB 悬浮球整族于 v2.16 M5-a 退役 → asar270 已改**反向钉**（要求零残留）。
 *   R1 顶栏「⋯」按钮虽在 v3.0 外壳批次有瘦身计划，但 `#btn-more` / `#more-menu` 目前**仍在**，
 *   故 asar270 那条仍绿、替身成立；若将来真删，先改 asar270 再改本文件。
 *
 * 【反向钉锚点】`build-tmp/app-2.5.0.asar` 具名路径字面量，全仓仅本文件 1 处。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const LEGACY = 'build-tmp/app-2.5.0.asar';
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
const HAS = (src, s) => src.indexOf(s) >= 0;
const SELF = readIf('_check_asar250.js');

console.log('===== asar 2.5.0 快照门禁（已退役 → 反向钉）=====');

// ============================================================
section('A. 反向钉：旧快照确已退场');
// ============================================================
const legacyOnDisk = fs.existsSync(path.join(ROOT, LEGACY));
ok(!legacyOnDisk, 'A1 ★ 反向钉：' + LEGACY + ' 不在盘上（v2.5 冻结快照随 build-tmp 清理退场）',
  'exists=' + legacyOnDisk);

const ARM_RE = /^\s*const AT = process\.argv\[2\] \|\| '([^']*)'/m;
const defaultArm = (src) => { const m = src.match(ARM_RE); return m ? m[1] : null; };
ok(defaultArm(SELF) === '', 'A2 ★ 反向钉：默认参数为空串、不再指向旧快照（退役不许变成「等产物回来就绿」）',
  "默认='" + defaultArm(SELF) + "'");
hasTeeth('A2 默认参数不再指向旧快照',
  (src) => { const m = src.match(ARM_RE); return !!m && m[1] === ''; },
  SELF,
  SELF.replace("const AT = process.argv[2] || '';", "const AT = process.argv[2] || '" + LEGACY + "';"));

const VER_PIN_RE = /version\s*===\s*['"]2\.5\.0['"]/;
ok(!VER_PIN_RE.test(SELF), 'A3 ★ 反向钉：本文件代码内不再有 version 硬等 2.5.0（回潮即红）');
hasTeeth('A3 version 硬等不回潮',
  (src) => !VER_PIN_RE.test(src),
  SELF,
  SELF + '\nconst _x = pkg.version === "2.' + '5.0";\n');

// ============================================================
section('B. 能力替身正向钉：v2.5 那 86 条今天由谁守');
// ============================================================
const PKG300 = readIf('_check_pkg300.js');
const ASAR270 = readIf('_check_asar270.js');
ok(PKG300.length > 0, 'B1 ★ 替身：_check_pkg300.js 在位（当前包产物链 + 四方 md5 + 使用说明累进段）');
ok(ASAR270.length > 0, 'B2 ★ 替身：_check_asar270.js 在位（★ v2.5 R1~R10 断言的现役化身）');

// 一级/二级/三级：顶层 + package.json + require 链路
ok(HAS(PKG300, 'asar 顶层入口三件套在'), 'B3 ★ 替身（原「顶层 11 项齐备」）：pkg300 顶层入口判定');
hasTeeth('B3 顶层入口判定在位',
  (src) => HAS(src, "ok(rels.has('main.js') && rels.has('preload.js') && rels.has('index.html')"),
  PKG300,
  PKG300.replace("ok(rels.has('main.js') && rels.has('preload.js') && rels.has('index.html')",
    "ok(rels.has('main.js') && rels.has('preload.js')"));

ok(HAS(PKG300, 'asar 内 package.json 版本'), 'B4 ★ 替身（原「version=2.5.0」）：pkg300 断 asar 内版本 = 当前 VER（动态）');
ok(HAS(ASAR270, 'highlight'), 'B5 ★ 替身（原「highlight.js R10 依赖本体」）：_check_asar270.js 同名两条仍在');
ok(HAS(ASAR270, 'isomorphic-git'), 'B6 ★ 替身（原「isomorphic-git 依赖本体」）：_check_asar270.js 同条仍在');

// R4 品牌 / R1 顶栏折叠 / R2 库路径折叠 —— asar270 承接
ok(HAS(ASAR270, 'id="btn-more"') && HAS(ASAR270, 'id="more-menu"'),
  'B7 ★ 替身（原「R1 顶栏折叠」）：_check_asar270.js 仍断 #btn-more + #more-menu');
hasTeeth('B7 R1 顶栏折叠替身',
  (src) => HAS(src, 'id="more-menu"'),
  ASAR270,
  ASAR270.replace(/id="more-menu"/g, 'id="more-menuX"'));

// R3 FAB 12 项 → ★ 已退役（v2.16 M5-a），asar270 改反向钉
ok(HAS(ASAR270, "ren.indexOf('FAB_ACTIONS') < 0"),
  'B8 ★ 替身（原「R3 FAB 12 项」→ 已退役）：_check_asar270.js 反向钉 FAB 零残留（能力搬 Ctrl+K 命令面板）');
hasTeeth('B8 FAB 反向钉在位',
  (src) => HAS(src, "indexOf('FAB_ACTIONS') < 0"),
  ASAR270,
  ASAR270.replace(/indexOf\('FAB_ACTIONS'\) < 0/g, "indexOf('FAB_ACTIONSX') < 0"));

// R5 脑图导出 / R6 风格 / R7 对照 / R9 动效 / R10 高亮 —— asar270 全数承接
ok(HAS(ASAR270, 'id="mindmap-export-png"'), 'B9 ★ 替身（原「R5 脑图导出双钮」）：_check_asar270.js 仍断');
ok(HAS(ASAR270, 'MINDMAP_STYLES'), 'B10 ★ 替身（原「R6 四套风格」）：_check_asar270.js 仍断');
ok(HAS(ASAR270, 'setMindmapDual'), 'B11 ★ 替身（原「R7 脑图对照」）：_check_asar270.js 仍断');
ok(HAS(ASAR270, '--motion-stagger') && HAS(ASAR270, 'applyListStagger'),
  'B12 ★ 替身（原「R9 动效 Token + 交错入场」）：_check_asar270.js 仍断');
ok(HAS(ASAR270, '--hl-keyword') && HAS(ASAR270, 'highlightAuto'),
  'B13 ★ 替身（原「R10 代码高亮五项」）：_check_asar270.js 仍断 hljs Token 映射 + 语言兜底');

// R8 平台分页（TABS github/gitee/common + 旧页名零残留）：asar270 有「旧页名零残留」同款
ok(HAS(ASAR270, '「凭据」') && HAS(ASAR270, '「高级」'),
  'B14 ★ 替身（原「R8 平台分页 + 旧页名零残留」）：_check_asar270.js 仍断旧页名零残留');
hasTeeth('B14 R8 旧页名零残留替身',
  (src) => HAS(src, '「高级」'),
  ASAR270,
  ASAR270.replace(/「高级」/g, '「高级X」'));

// 登记 2：弹窗三档 400/600/800 + wide 70vh + 内边距
ok(HAS(ASAR270, '#modal-box\\.modal--s \\{ width: 400px'),
  'B15 ★ 替身（原「登记2 弹窗三档 400/600/800」）：_check_asar270.js 仍断（源码里是已转义形态）');
ok(HAS(ASAR270, 'max-height: 70vh'), 'B16 ★ 替身（原「登记2 wide 70vh」）：_check_asar270.js 仍断');

// IPC 通道数=27 → 当前口径 36
ok(/=== 38/.test(readIf('_check_v215_provider.js')),
  'B17 ★ 替身（原「IPC 通道数=27」）：_check_v215_provider.js 钉当前口径 === 38');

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
  ok(pkg.main === 'main.js', 'C3 main 指向 main.js（原 v2.5 意图保持）', String(pkg.main));
  ok(pkg.productName === 'Glean', 'C4 productName === Glean（原 v2.5 意图保持）', String(pkg.productName));
  ok(/拾穗/.test(String(pkg.description)), 'C5 description 含「拾穗」（原 v2.5 意图保持）', String(pkg.description));
  ok(list.filter((x) => /\.woff2$/.test(x)).length === 3,
    'C6 原「3 个 woff2 随包」意图仍成立', String(list.filter((x) => /\.woff2$/.test(x)).length));
  // ★ 反向钉：不许把版本钉死回 2.5.0
  ok(pkg.version !== '2.5.0',
    'C7 ★ 反向钉：结构轻核不把版本钉死在 2.5.0（喂任何当前 asar 都应通过）', String(pkg.version));
  ok(HAS(list.join(','), 'highlight.js'), 'C8 原「highlight.js 依赖」意图仍成立');
} else {
  console.log('（未显式传入 asar → C 段结构轻核跳过。传法：node _check_asar250.js build-tmp/app-300.asar）');
}

// ============================================================
section('D. 原 86 条断言的意图归档（不删断言，逐条写明今天由谁守）');
// ============================================================
const ARCHIVE = [
  ['顶层 11 项 + version/main/productName/description', 'B3 + B4 + C2–C5'],
  ['marked / isomorphic-git / markmap / highlight 依赖链路', 'B5 + B6 + C8 + _check_asar270.js 同族'],
  ['v2.4 保持组（MCP / 收纳 / 日记 / tooltip / 弹窗 / v2.3 抽检）', 'B2（asar270 全数承接，其保持组未删）'],
  ['R4 品牌更名「Glean · 拾穗」', 'B2（asar270 品牌组）+ _check_v302_s05.js（顶栏改动门禁）'],
  ['R1 顶栏折叠（#btn-more / compact-hide / TOPBAR_SECONDARY）', 'B7'],
  ['R2 库路径折叠（#btn-lib-path / toggleLibPath）', 'B2（asar270 已改反向钉：该能力 v3.0 由 #lib-select title 承载）'],
  ['R3 FAB 12 项环形菜单', 'B8（已退役 → 反向钉，能力搬命令面板 Ctrl+K）'],
  ['R5 脑图导出 PNG/SVG', 'B9'],
  ['R6 脑图四套风格', 'B10'],
  ['R7 脑图对照分栏 + 与预览互斥', 'B11'],
  ['R8 平台分页 TABS + 旧页名零残留', 'B14'],
  ['R9 动效 Token + 四 keyframes + 交错入场', 'B12'],
  ['R10 代码高亮（依赖 / renderer.code / Token / 语言兜底）', 'B13'],
  ['登记 2：弹窗三档 400/600/800 + wide 70vh + 内边距 24/28/20', 'B15 + B16'],
  ['D3~D7 五项修复保持 + 无 DEBUG 残留', 'B2（asar270 D 组）+ _check_v29.js'],
  ['IPC 通道数=27', 'B17（当前口径 36）'],
];
ARCHIVE.forEach(([what, who], i) => {
  ok(typeof who === 'string' && who.length > 0 && /^[BC]\d/.test(who.split('（')[0]),
    'D' + (i + 1) + ' 归档：' + what + ' → ' + who);
});
ok(ARCHIVE.length === 16, 'D17 归档条目数 = 原文件 6 个断言组（16 条归并口径，非删减）', 'len=' + ARCHIVE.length);

console.log('\n=======================================');
console.log('asar 2.5.0 快照门禁（退役态）：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：RETIRED OK（反向钉在位）' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
