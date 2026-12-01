/* _check_asar220.js —— v2.2.0 asar 快速核验
 *
 * ★★★ 2026-10-20 退役改造（外壳批次收口）★★★
 *
 * 【为什么退役】本文件是 v2.2.0 的**冻结验收快照**：默认读 `build-tmp/app-2.2.0.asar`，
 *   而该产物早已不在盘上（build-tmp 是清目录即丢的产物区）。它的判据是
 *   「v2.2 的那几个功能标记在不在那个包里」—— 验证的是**某一个历史版本的打包结果**，
 *   不是当前包的契约。让它以「红」的形态长期留在全量里，会持续污染读数
 *   （每次都要人工解释「这是历史快照，不是回归」）。
 *
 * 【怎么退役】按「重基线四原则」第一条：**退役 → 反向钉，不删断言**。
 *   - 不删本文件、不删任何原断言所表达的意图；
 *   - 判据从「必须命中」翻转为「必须不再以那个形态存在」，用具体证据钉住「确实退役了」；
 *   - 同时留**能力替身正向钉**：v2.2 那批标记现在由 `_check_pkg300.js` 与
 *     `_check_asar270.js` 承接 —— 防「退役」被后人理解成「这块没人管了」。
 *
 * 【反向钉锚点】锚 `build-tmp/app-2.2.0.asar` 这个**具名路径字面量**
 *   （不是裸的 `2.2.0`，不是 `app-` 前缀）—— 全仓仅此一处，是唯一子串。
 */
'use strict';
const asar = require('@electron/asar');
const fs = require('fs');
const path = require('path');

const LEGACY = 'build-tmp/app-2.2.0.asar';
const p = process.argv[2] || '';

let pass = 0, fail = 0; const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}

console.log('===== v2.2.0 asar 快照门禁（已退役 → 反向钉）=====');
const ROOT = path.join(__dirname, "..");

// ---------- A. 反向钉：旧快照确已不在盘上 ----------
ok(!fs.existsSync(path.join(ROOT, LEGACY)),
  'A1 ★ 反向钉：' + LEGACY + ' 不在盘上（v2.2 冻结快照已随 build-tmp 清理退场）',
  'exists=' + fs.existsSync(path.join(ROOT, LEGACY)));

// ★ 关键一条：默认参数**不再**指向旧快照。
//   否则后来人会以为「只要把那个 asar 放回去就绿了」= 把退役退化成「等产物回来」。
const selfLines = fs.readFileSync(__filename, 'utf8').split('\n');
const defaultArgLine = selfLines.find((l) => /^const p = process\.argv\[2\]/.test(l)) || '';
ok(!new RegExp(LEGACY.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).test(defaultArgLine),
  'A2 ★ 反向钉：默认参数不再指向旧快照（退役不许变成「等产物回来就绿」）',
  '默认行=' + defaultArgLine.trim());

// ---------- B. 能力替身正向钉：v2.2 那批标记现在由谁验 ----------
const hasFile = (f) => fs.existsSync(path.join(__dirname, f));
ok(hasFile('_check_pkg300.js'),
  'B1 ★ 替身：_check_pkg300.js 在位（当前包产物链核验 = v2.2 那批「功能在不在包里」的现代承接者）');
ok(hasFile('_check_asar270.js'),
  'B2 ★ 替身：_check_asar270.js 在位（自动选最新 asar 的结构核验 = 第二个承接者）');
const pkg300Src = hasFile('_check_pkg300.js') ? fs.readFileSync(path.join(__dirname, '_check_pkg300.js'), 'utf8') : '';
ok(/node_modules/.test(pkg300Src),
  'B3 ★ 替身：_check_pkg300.js 扫 node_modules（v2.2「marked require 链路」那条的现代等价）');
// ★ 这条一开始写成找「依赖的入口文件」字面量 → 红。原文案是「2.10–3.0 新能力入口都在包内」，
//   我按记忆里的措辞找，而不是按文件实际内容找 = 典型的「判据靠印象」。改按真实标签锚。
ok(/新能力入口都在包内/.test(pkg300Src),
  'B4 ★ 替身：_check_pkg300.js 有「新能力入口都在包内」点名断言（覆盖 office/ai/cloud 等模块，比 v2.2 只查 marked 更严）');

// ---------- C. 显式传入 asar 时：只做结构性轻核（不判版本、不判历史标记）----------
if (p && fs.existsSync(p)) {
  console.log('\n--- C. 显式传入 asar：结构性轻核（不判版本、不判历史功能标记）---');
  const all = asar.listPackage(p).map((x) => x.replace(/\\/g, '/'));
  const must = ['/package.json', '/main.js', '/preload.js', '/index.html', '/renderer.js', '/styles.css'];
  const missing = must.filter((m) => !all.includes(m));
  ok(missing.length === 0, 'C1 六件必备顶层文件在包内', missing.length ? 'MISSING=' + missing : 'all present');
  const pkg = JSON.parse(asar.extractFile(p, 'package.json').toString('utf8'));
  ok(typeof pkg.version === 'string' && pkg.version.length > 0, 'C2 package.json 可解析且带版本号', pkg.version);
  // ★ 反向钉：这里**不许**把版本钉死回 2.2.0，否则退役白做
  ok(pkg.version !== '2.2.0',
    'C3 ★ 反向钉：结构轻核不把版本钉死在 2.2.0（喂任何当前 asar 都应通过）', pkg.version);
  ok(/marked/.test(all.join(',')),
    'C4 原「marked require 链路」意图仍成立（当前包内仍有 marked 相关条目）');
} else {
  console.log('\n（未显式传入 asar → C 段结构轻核跳过。传法：node _check_asar220.js build-tmp/app-300.asar）');
}

console.log('=======================================');
console.log('asar 2.2.0 快照门禁（退役态）：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? '结果：RETIRED OK（反向钉在位）' : '结果：HAS FAILURES');
process.exit(fail === 0 ? 0 : 1);
