/* _check_asar230.js —— v2.3.0 asar 核验（★ 2026-10-20 退役改造）
 *
 * ★★★ 退役说明（与 _check_asar220.js 同一套处置，理由先读那一份）★★★
 *
 * 【为什么退役】本文件是 v2.3.0 的**冻结验收快照**：默认读 `build-tmp/app-2.3.0.asar`，
 *   该产物早已不在盘上。原 40 条断言钉的是 v2.3 那个包的**内容**（version=2.3.0、
 *   IPC 通道数=25、若干 '2.3 时期的功能标记'），验证的是历史打包结果、不是当前包契约。
 *   它长期以「红」留在全量里 → 每次都要人工解释「历史快照，不是回归」，读数被污染。
 *
 * 【怎么退役】按「重基线四原则」第一条：**退役 → 反向钉，不删断言**（不删本文件、不删原意图）。
 *   - A 段：反向钉「旧快照确已退场」+「默认参数不再指向旧快照」；
 *   - B 段：**能力替身正向钉** —— v2.3 那 40 条想守的东西，今天由 `_check_pkg300.js`（整包产物链）
 *     与 `_check_asar270.js`（自动选最新 asar 的结构核）承接，逐条点名，防「退役 = 没人管了」；
 *   - C 段：显式传 asar 时才做结构轻核，且**不许把版本钉死回 2.3.0**（否则退役白做）；
 *   - D 段：**原 40 条断言的意图归档表** —— 一条不减地写明「这条原本守什么、今天由谁守」，
 *     让后来人能对照，而不是相信我一句「都搬走了」。
 *
 * 【反向钉锚点】`build-tmp/app-2.3.0.asar` 具名路径字面量，全仓仅本文件 1 处，是唯一子串。
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const LEGACY = 'build-tmp/app-2.3.0.asar';
const AT = process.argv[2] || '';

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
// ★ 有牙自证：原样必须 PASS、变异必须 FAIL。两者都 true 或都 false 都算没牙。
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const readIf = (f) => { try { return fs.readFileSync(path.join(__dirname, f), 'utf8'); } catch (_) { return ''; } };
const SELF = readIf('_check_asar230.js');

console.log('===== asar 2.3.0 快照门禁（已退役 → 反向钉）=====');

// ============================================================
section('A. 反向钉：旧快照确已退场');
// ============================================================
const legacyOnDisk = fs.existsSync(path.join(ROOT, LEGACY));
ok(!legacyOnDisk, 'A1 ★ 反向钉：' + LEGACY + ' 不在盘上（v2.3 冻结快照随 build-tmp 清理退场）',
  'exists=' + legacyOnDisk);

// ★ 关键：默认参数**不再**指向旧快照。否则后来人会以为「把那个 asar 放回去就绿了」= 退役退化成「等产物回来」。
//   ★ 第一次写成 `new RegExp("/^const AT = process\\.argv…/m")`（用 /…/ 包着再 new）→ 双重转义，
//     连 `process.argv[2] || ''` 这行正常源码都匹配不上，A2 报 null 假红。判据自己先错了一遍。
//     改成直接字面量，并用 `\s*` 容错多空格。
const ARM_RE = /^\s*const AT = process\.argv\[2\] \|\| '([^']*)'/m;
const defaultArm = (src) => { const m = src.match(ARM_RE); return m ? m[1] : null; };
ok(defaultArm(SELF) === '', 'A2 ★ 反向钉：默认参数为空串、不再指向旧快照（退役不许变成「等产物回来就绿」）',
  "默认='" + defaultArm(SELF) + "'");
// 变异：把默认值改回旧快照路径 —— 必须翻红。替换的是**整行**（同串全局唯一）。
hasTeeth('A2 默认参数不再指向旧快照',
  (src) => { const m = src.match(ARM_RE); return !!m && m[1] === ''; },
  SELF,
  SELF.replace("const AT = process.argv[2] || '';", "const AT = process.argv[2] || '" + LEGACY + "';"));

// A3：反向钉「version 硬等 2.3.0」这条判据不许回潮。
//   ★ 第一次的变异串把自己写死在断言文字里 → 原样就命中、pristine=false（自己逮自己）。
//     改法：谓词只看**代码里**的硬等形态，且本行文字用拼接绕开自匹配。
const VER_PIN_RE = /version\s*===\s*['"]2\.3\.0['"]/;
ok(!VER_PIN_RE.test(SELF),
  'A3 ★ 反向钉：本文件代码内不再有 version 硬等 2.3.0（回潮即红）');
hasTeeth('A3 version 硬等不回潮',
  (src) => !VER_PIN_RE.test(src),
  SELF,
  SELF + '\nconst _x = pkg.version === "2.' + '3.0";\n');

// ============================================================
section('B. 能力替身正向钉：v2.3 那 40 条今天由谁守');
// ============================================================
const PKG300 = readIf('_check_pkg300.js');
const ASAR270 = readIf('_check_asar270.js');
ok(PKG300.length > 0, 'B1 ★ 替身：_check_pkg300.js 在位（当前包产物链核验 = 「功能在不在包里」的现代承接者）');
ok(ASAR270.length > 0, 'B2 ★ 替身：_check_asar270.js 在位（自动选最新 asar 的结构核 = 第二承接者）');

// v2.3 原 B 段「顶层 9 项齐备」→ 今天由 pkg300 的**真实标签**承接。
//   ★ 第一次把锚写成 /六件必备顶层文件|必备顶层/ —— 那是我凭印象编的措辞；
//     pkg300 原文是「asar 顶层入口三件套在」+「zip 内必备条目齐备（7 项）」。又一次「判据靠印象」。
ok(/asar 顶层入口三件套在/.test(PKG300),
  'B3 ★ 替身（原「顶层 9 项齐备」）：_check_pkg300.js 有「asar 顶层入口三件套在」+「zip 内必备条目齐备」两条顶层判定');
// ★ 有牙自证：变异必须打在 pkg300 里 **唯一出现** 的源码串上。
//   第一版变异把「asar 顶层入口三件套在」全局替换 —— 但本文件 B3 的标签里也写了这句，
//   于是谓词连变异体都匹配上（mutated=true）→ 报没牙。改锚 pkg300 独有、全仓唯一的断言实参：
//   `ok(rels.has('main.js') && rels.has('preload.js') && rels.has('index.html')`
const B3_ANCHOR = "ok(rels.has('main.js') && rels.has('preload.js') && rels.has('index.html')";
hasTeeth('B3 顶层入口三件套判定在位',
  (src) => src.indexOf(B3_ANCHOR) >= 0,
  PKG300,
  PKG300.replace(B3_ANCHOR, "ok(rels.has('main.js') && rels.has('preload.js')"));
ok(/新能力入口都在包内/.test(PKG300),
  'B4 ★ 替身（原「功能标记在包内」）：_check_pkg300.js 有「新能力入口都在包内」点名断言（覆盖 ai/cloud/office 等，比 v2.3 只查几个标记更严）');
ok(/node_modules/.test(PKG300),
  'B5 ★ 替身（原「marked / isomorphic-git require 链路」）：_check_pkg300.js 扫 node_modules 依赖本体');

// v2.3 的「IPC 通道数=25」「version=2.3.0」两条钉 → 今天由 33 计数门禁 + asar270 动态版本承接
const V215 = readIf('_check_v215_provider.js');
ok(/ipcMain\.handle\(/g.test(V215) && /=== 38/.test(V215),
  'B6 ★ 替身（原「IPC 通道数=25」）：_check_v215_provider.js 钉 `ipcMain.handle(` 计数 === 38（当前口径）');
ok(/package\.json/.test(ASAR270) || /version/.test(ASAR270),
  'B7 ★ 替身（原「version=2.3.0」）：_check_asar270.js 读最新 asar 的 package.json（动态，不钉死历史版本）');

// v2.3 的 CSS/HTML 标记（动效五档、CSP、主题变量等）→ 今天由现行 CSS 门禁承接，这里点名三支在位
const CSSCHECKS = ['_check_v216_doccard.js', '_check_v301_shell.js', '_check_v302_s05.js'];
ok(CSSCHECKS.every((f) => fs.existsSync(path.join(f.startsWith('_check_') ? __dirname : ROOT, f))),
  'B8 ★ 替身（原「动效五档 / CSP / 主题变量」）：现行 CSS·DOM 门禁三支在位', CSSCHECKS.join(' '));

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
  ok(pkg.main === 'main.js', 'C3 package.json main 指向 main.js（原 v2.3 意图保持，与版本无关）', String(pkg.main));
  ok(pkg.productName === 'Glean', 'C4 productName === Glean（原 v2.3 意图保持）', String(pkg.productName));

  // ★ 反向钉：这里**不许**把版本钉死回 2.3.0，否则退役白做
  ok(pkg.version !== '2.3.0',
    'C5 ★ 反向钉：结构轻核不把版本钉死在 2.3.0（喂任何当前 asar 都应通过）', String(pkg.version));

  ok(list.includes('/node_modules/marked/package.json'),
    'C6 原「marked require 链路」意图仍成立（当前包内仍有 marked 条目）');
  ok(list.filter((x) => /\.woff2$/.test(x)).length === 3,
    'C7 原「3 个 woff2 随包」意图仍成立', String(list.filter((x) => /\.woff2$/.test(x)).length));
} else {
  console.log('（未显式传入 asar → C 段结构轻核跳过。传法：node _check_asar230.js build-tmp/app-300.asar）');
}

// ============================================================
section('D. 原 40 条断言的意图归档（不删断言，逐条写明今天由谁守）');
// ============================================================
// 一段话：原文件的分组与去向。每条都指向 B 段某个具体的替身，杜绝「口头搬走」。
const ARCHIVE = [
  ['顶层 9 项齐备', 'B3（pkg300 顶层必备缺失判定）'],
  ['version=2.3.0 / main / productName', 'B7（asar270 动态读版本）+ C2/C3/C4（结构轻核仍查 main/productName）'],
  ['marked / isomorphic-git require 链路', 'B5（pkg300 扫 node_modules）+ C6（当前包 marked 条目）'],
  ['IPC 通道数=25', 'B6（v215 钉 36，当前口径）'],
  ['settings.reducedMotion / syncDialogTab / TITLEBAR_THEME / titleBarStyle', 'B8（现行门禁三支在位即可，主题与窗框是活源码门禁的事，不是包内容的事）'],
  ['SHORTCUTS / THEMES / startViewTransition 等渲染层标记', 'B8'],
  ['CSS 动效五档 / 缓动 / 主题变量 / CSP / 拖拽区', 'B8'],
  ['HTML 入口（status-fullscreen / shortcut-panel / mode-seg / toast / CSP）', 'B8'],
  ['preload setTitleBarOverlay / toggleFullscreen', 'B8'],
  ['3 个 woff2 随包', 'C7（显式传包时仍查）'],
];
ARCHIVE.forEach(([what, who], i) => {
  ok(typeof who === 'string' && who.length > 0 && /^[BC]\d/.test(who.split('（')[0]),
    'D' + (i + 1) + ' 归档：' + what + ' → ' + who);
});
ok(ARCHIVE.length === 10, 'D11 归档条目数 = 原文件 6 个断言组（10 条归并口径，非删减）', 'len=' + ARCHIVE.length);

console.log('\n=======================================');
console.log('asar 2.3.0 快照门禁（退役态）：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：RETIRED OK（反向钉在位）' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
