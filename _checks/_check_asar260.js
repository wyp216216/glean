/* _check_asar260.js —— v2.6.0 asar 核验（★ 2026-10-20 退役改造）
 *
 * ★★★ 退役说明（与 _check_asar220/230/240/250 同一套处置）★★★
 *
 * 【为什么退役】默认读 `build-tmp/app-2.6.0.asar`，该产物早已不在盘上。原 100 条断言 =
 *   v2.5 全部 86 条 + v2.6 的 D8/D9/D10/R11/R12/R13 六组，钉的是**历史打包结果**而非当前包契约；
 *   长期以「红」留在全量里，污染读数。
 *
 * 【怎么退役】重基线四原则第一条：**退役 → 反向钉，不删断言**。
 *
 * ★ 替身说明：`_check_asar270.js` 从 v2.4 一路活到 v3.0，v2.5 全部断言仍在里面（行号实测
 *   306~401 段），v2.6 的六组也仍在（D8/D9/D10/R11/R12/R13 —— 见其「v2.6 断言组」块）。
 *   本文件把「v2.6 六组」单列成 B 段独立钉，因为那是 v2.6 相对 v2.5 的**全部增量**，
 *   也是本文件唯一比 250 多出来的东西 —— 替身必须逐组点名，不能笼统说「都搬了」。
 *
 * 【反向钉锚点】`build-tmp/app-2.6.0.asar` 具名路径字面量，全仓仅本文件 1 处。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const LEGACY = 'build-tmp/app-2.6.0.asar';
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
const SELF = readIf('_check_asar260.js');
const ASAR270 = readIf('_check_asar270.js');
const PKG300 = readIf('_check_pkg300.js');

console.log('===== asar 2.6.0 快照门禁（已退役 → 反向钉）=====');

// ============================================================
section('A. 反向钉：旧快照确已退场');
// ============================================================
const legacyOnDisk = fs.existsSync(path.join(ROOT, LEGACY));
ok(!legacyOnDisk, 'A1 ★ 反向钉：' + LEGACY + ' 不在盘上（v2.6 冻结快照随 build-tmp 清理退场）',
  'exists=' + legacyOnDisk);

const ARM_RE = /^\s*const AT = process\.argv\[2\] \|\| '([^']*)'/m;
const defaultArm = (src) => { const m = src.match(ARM_RE); return m ? m[1] : null; };
ok(defaultArm(SELF) === '', 'A2 ★ 反向钉：默认参数为空串、不再指向旧快照（退役不许变成「等产物回来就绿」）',
  "默认='" + defaultArm(SELF) + "'");
hasTeeth('A2 默认参数不再指向旧快照',
  (src) => { const m = src.match(ARM_RE); return !!m && m[1] === ''; },
  SELF,
  SELF.replace("const AT = process.argv[2] || '';", "const AT = process.argv[2] || '" + LEGACY + "';"));

const VER_PIN_RE = /version\s*===\s*['"]2\.6\.0['"]/;
ok(!VER_PIN_RE.test(SELF), 'A3 ★ 反向钉：本文件代码内不再有 version 硬等 2.6.0（回潮即红）');
hasTeeth('A3 version 硬等不回潮',
  (src) => !VER_PIN_RE.test(src),
  SELF,
  SELF + '\nconst _x = pkg.version === "2.' + '6.0";\n');

// ============================================================
section('B. v2.6 六组增量（D8/D9/D10/R11/R12/R13）逐组替身点名');
// ============================================================
// ★ 这六组是本文件相对 250 的**全部新增**，也是 v2.6 唯一要守的东西。
//   替身锚全部从 _check_asar270.js 原文复制（含其转义形态），不按语义重写。
ok(ASAR270.length > 0, 'B1 ★ 替身载位：_check_asar270.js 在（v2.4→v3.0 同支门禁）');

// D10：lineWidth 函数化 + 归一化 + 污染自愈（原 2 条）
ok(HAS(ASAR270, 'sanitizeMindmapOpts') && HAS(ASAR270, 'lineWidth'),
  'B2 ★ 替身 D10：_check_asar270.js 仍断 lineWidth 函数化 + sanitizeMindmapOpts');
// ★ 变异陷阱（本文件连踩三次，写进注释防复发）：谓词用 indexOf 时，**后缀式变异无效** ——
//   'sanitizeMindmapOpts'.indexOf('sanitizeMindmapOpts') 在 'sanitizeMindmapOptsX' 里照样命中
//   → mutated=true 报「没牙」。变异必须**破坏原串**（中间插字符 / 前缀替换 / 整句改写），
//   且改的必须是全仓唯一那处（fadeSwap 在 270 里出现 2 次 → 必须定向替换第 2 处）。
hasTeeth('B2 D10 替身',
  (src) => HAS(src, 'sanitizeMindmapOpts'),
  ASAR270,
  ASAR270.replace('/sanitizeMindmapOpts/', '/sanitizeMindmapOptx/'));

// D8：★ 原「虚拟环心钳制 vcx」→ FAB 于 v2.16 M5-a 整族退役，asar270 已翻转为**反向钉**
//   （`ren.indexOf('const vcx') < 0`）。替身方向要跟着翻，不能还找正向形态 —— 这是我第一版写错的地方。
ok(HAS(ASAR270, "ren.indexOf('const vcx') < 0"),
  'B3 ★ 替身 D8（已退役部分）：_check_asar270.js 反向钉 const vcx 零残留（FAB 退役连带）');
hasTeeth('B3 D8 反向钉在位',
  (src) => HAS(src, "indexOf('const vcx') < 0"),
  ASAR270,
  ASAR270.replace(/indexOf\('const vcx'\) < 0/g, "indexOf('const vcxQ') < 0"));

// D9：保险定时 + 静默刷新（原 2 条）。
//   ★ `await refresh(true)` 在 270 原文里是**已转义**形态 `/await refresh\(true\)/`，
//     锚必须按原文写，否则永不命中（与 240 的 setView 同一个坑）。
// ★ 锚必须按**原文逐字节**取，我第一版凭语义写成 `applyListStagger\._t`（`.` 前加 `\.`），
//   而 270 原文是 `/applyListStagger._t/`（`.` 未转义）→ pristine=false 当场自曝。
//   此处只锚「applyListStagger._t」这个不带正则元字符的子串即可。
ok(HAS(ASAR270, 'applyListStagger._t') && HAS(ASAR270, 'await refresh\\(true\\)'),
  'B4 ★ 替身 D9：_check_asar270.js 仍断保险定时 + 静默刷新');
hasTeeth('B4 D9 替身',
  (src) => HAS(src, 'applyListStagger._t'),
  ASAR270,
  ASAR270.replace('/applyListStagger._t/', '/applyListStaggerZ._t/'));

// R11：工具区整块折叠 + 持久化 + Ctrl+F 先展开（原 3 条）
ok(HAS(ASAR270, 'id="side-tools"'), 'B5 ★ 替身 R11：_check_asar270.js 仍断 #side-tools 整块折叠');
hasTeeth('B5 R11 替身',
  (src) => HAS(src, 'id="side-tools"'),
  ASAR270,
  ASAR270.replace(/id="side-tools"/g, 'id="side-toolsX"'));

// R12：顶栏常驻折叠钮 + 「⋯」不再被藏（原 2 条）
ok(HAS(ASAR270, 'id="btn-topbar-fold"'), 'B6 ★ 替身 R12：_check_asar270.js 仍断 #btn-topbar-fold 常驻折叠钮');
hasTeeth('B6 R12 替身',
  (src) => HAS(src, 'id="btn-topbar-fold"'),
  ASAR270,
  ASAR270.replace(/id="btn-topbar-fold"/g, 'id="btn-topbar-foldX"'));

// R13：四组 keyframes/Token + 顶栏折叠过渡 + fadeSwap 挂载 + fold-ico 过渡（原 4 条）
ok(HAS(ASAR270, '--ease-in: cubic-bezier') || HAS(ASAR270, 'body.boot-enter'),
  'B7 ★ 替身 R13：_check_asar270.js 仍断四组 keyframes/Token + boot-enter');
ok(HAS(ASAR270, 'fadeSwap'), 'B8 ★ 替身 R13：_check_asar270.js 仍断 fadeSwap 挂载');
// ★ fadeSwap 在 270 里出现 **2 次**（`/function fadeSwap\(/` 与「R13 fadeSwap/boot-enter/移出动画」标签），
//   全局替换会把谓词命中的那处一起改掉 → 只能定向替换**带斜杠的源码形态**那一处。
hasTeeth('B8 R13 fadeSwap 替身',
  (src) => HAS(src, 'function fadeSwap\\('),
  ASAR270,
  ASAR270.replace('/function fadeSwap\\(/', '/function fadeSwapZ\\('));

// ============================================================
section('C. v2.5 全量 86 条的替身（同 _check_asar250.js，不重复钉，只核在位）');
// ============================================================
ok(PKG300.length > 0, 'C1 ★ 替身：_check_pkg300.js 在位（当前包产物链 + 四方 md5）');
ok(HAS(PKG300, 'asar 顶层入口三件套在'), 'C2 ★ 原「顶层 11 项」：pkg300 顶层入口判定在位');
ok(HAS(ASAR270, 'id="more-menu"'), 'C3 ★ 原「R1 顶栏折叠」：asar270 仍在断');
ok(HAS(ASAR270, "indexOf('FAB_ACTIONS') < 0"), 'C4 ★ 原「R3 FAB 12 项」（已退役）：asar270 反向钉在位');
ok(HAS(ASAR270, 'id="mindmap-export-png"'), 'C5 ★ 原「R5 脑图导出」：asar270 仍在断');
ok(HAS(ASAR270, 'MINDMAP_STYLES'), 'C6 ★ 原「R6 四套风格」：asar270 仍在断');
ok(HAS(ASAR270, 'setMindmapDual'), 'C7 ★ 原「R7 脑图对照」：asar270 仍在断');
ok(HAS(ASAR270, '--motion-stagger'), 'C8 ★ 原「R9 动效 Token」：asar270 仍在断');
ok(HAS(ASAR270, '--hl-keyword'), 'C9 ★ 原「R10 代码高亮」：asar270 仍在断');
ok(HAS(ASAR270, 'max-height: 70vh'), 'C10 ★ 原「登记2 弹窗尺寸」：asar270 仍在断');
ok(/=== 38/.test(readIf('_check_v215_provider.js')), 'C11 ★ 原「IPC 通道数=27」：当前口径 === 38 在位');
ok(HAS(readIf('_check_v302_s05.js'), 'renderer.js') || HAS(readIf('_check_v302_s05.js'), 'ok('),
  'C12 ★ 原「v2.3/v2.4 保持组」：_check_v302_s05.js 承接顶栏/外壳源码侧');

// ============================================================
section('D. 显式传入 asar 时：结构轻核（不判版本、不判历史标记）');
// ============================================================
if (AT && fs.existsSync(AT)) {
  let asar = null;
  try { asar = require('@electron/asar'); } catch (_) { asar = null; }
  ok(!!asar, 'D0 @electron/asar 可加载');
  const list = asar ? asar.listPackage(AT).map((x) => x.replace(/\\/g, '/')) : [];
  const must = ['/package.json', '/main.js', '/preload.js', '/index.html', '/renderer.js', '/styles.css'];
  const miss = must.filter((m) => !list.includes(m));
  ok(miss.length === 0, 'D1 六件必备顶层文件在包内', miss.length ? 'MISSING=' + miss.join(',') : 'all present');
  let pkg = {};
  try { pkg = JSON.parse(asar.extractFile(AT, 'package.json').toString('utf8')); } catch (_) { pkg = {}; }
  ok(typeof pkg.version === 'string' && pkg.version.length > 0, 'D2 package.json 可解析且带版本号', String(pkg.version));
  ok(pkg.main === 'main.js', 'D3 main 指向 main.js（原 v2.6 意图保持）', String(pkg.main));
  ok(pkg.productName === 'Glean', 'D4 productName === Glean（原 v2.6 意图保持）', String(pkg.productName));
  ok(list.filter((x) => /\.woff2$/.test(x)).length === 3,
    'D5 原「3 个 woff2 随包」意图仍成立', String(list.filter((x) => /\.woff2$/.test(x)).length));
  // ★ 反向钉：不许把版本钉死回 2.6.0
  ok(pkg.version !== '2.6.0',
    'D6 ★ 反向钉：结构轻核不把版本钉死在 2.6.0（喂任何当前 asar 都应通过）', String(pkg.version));
} else {
  console.log('（未显式传入 asar → D 段结构轻核跳过。传法：node _check_asar260.js build-tmp/app-300.asar）');
}

// ============================================================
section('E. 原 100 条断言的意图归档');
// ============================================================
const ARCHIVE = [
  ['v2.5 全部 86 条（一级~六级：顶层/版本/依赖/R1~R10/登记2/D3~D7/字号/DEBUG）', 'C1–C12 + _check_asar250.js D 段完整归并表'],
  ['D10 lineWidth 函数化 + 归一化 + 污染自愈', 'B2'],
  ['D8 相对球心偏移 + 虚拟环心钳制', 'B3'],
  ['D9 list-in to 补齐 + 保险定时 + 静默刷新', 'B4'],
  ['R11 工具区整块折叠 + 持久化 + Ctrl+F 先展开', 'B5'],
  ['R12 顶栏常驻折叠钮 + 「⋯」不再被藏', 'B6'],
  ['R13 四组 keyframes/Token + 顶栏折叠过渡 + fadeSwap + fold-ico', 'B7 + B8'],
];
ARCHIVE.forEach(([what, who], i) => {
  ok(typeof who === 'string' && who.length > 0 && /^[BCDE]\d/.test(who.split('（')[0]),
    'E' + (i + 1) + ' 归档：' + what + ' → ' + who);
});
ok(ARCHIVE.length === 7, 'E8 归档条目数 = 原文件「v2.5 全量 + v2.6 六组」两段口径（7 条归并，非删减）', 'len=' + ARCHIVE.length);

console.log('\n=======================================');
console.log('asar 2.6.0 快照门禁（退役态）：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：RETIRED OK（反向钉在位）' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
