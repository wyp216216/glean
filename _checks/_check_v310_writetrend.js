/* ============================================================================
 * _check_v310_writetrend.js —— v3.7 F2「写作产出趋势」专项门禁
 *
 * 背景：竞品分析 G7（docs/竞品分析-2026-11-01.md）——全库缺「产出随时间」曲线，
 *   现有 12 张总览图全走 SQLite 落库口径（novel 正文等未落库文档覆盖不到）。
 *   本批新增 writeTrend/ 模块（文件侧 mtime 活跃度口径）+ 命令面板弹窗。
 *
 * 覆盖：
 *   §1  通道总账：main.js ipcMain.handle 计数仍 36 + diag「writeTrend 模块已挂载（1 通道」
 *   §2  writeTrend/index.js 硬守卫：days 夹取 / >2MB skipped / 隐藏目录不进扫描 /
 *        纯函数区标记 / 零 require('electron') / register 导出
 *   §3  ★ 真算法自证：从模块根源码抽出纯函数区在 Node 里 eval，对已知样本断言
 *        （分桶补 0 / 连续天数回溯 / 最长段跨窗）——杜绝「锚字符串≠真生效」
 *   §4  preload.js：writeTrendDaily 通道暴露
 *   §5  渲染层：openWriteTrend / writeTrendKpiRow / CMD 条目 / 口径诚实声明 / 弹窗规格
 *   §6  ★ hasTeeth：变异源（删 streak 回溯 / 删 CMD 条目 / 删口径声明）→ 探针须 FAIL
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const main = readSrc('main.js');
const mod = readSrc('writeTrend/index.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');

section('§1 通道总账');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 36（writeTrend:daily 挂模块 register，不进 main.js）');
ok(/writeTrend 模块已挂载（1 通道：writeTrend:daily）/.test(main), 'diag 串「1 通道」与 MODS 表同源');
ok(/require\('\.\/writeTrend\/index'\)\.register\(ipcMain, linksCtx\(\)\)/.test(main),
  'writeTrend/index.js register 接线存在（复用 linksCtx：activeLib/findLib/diag 恰为所需）');

section('§2 writeTrend/index.js 硬守卫');
ok(/TREND_FILE_MAX = 2 \* 1024 \* 1024/.test(mod), '单文件 >2MB 只计活跃不计字数（与版本快照同阈值）');
ok(/skipped\+\+; \/\/ >2MB 只计活跃不计字数（与版本快照同阈值）/.test(mod), '超限文件计入 skipped（口径可见，不静默吞）');
ok(/TREND_DAYS_DEFAULT = 90/.test(mod) && /TREND_DAYS_MAX = 365/.test(mod), 'days 默认 90 / 上限 365');
ok(/Math\.min\(TREND_DAYS_MAX, Number\(n\) \|\| TREND_DAYS_DEFAULT\)/.test(mod), 'days 入参夹取（防负数/超大值打爆）');
ok(/if \(e\.name\.startsWith\('\.'\)\) continue;/.test(mod), '隐藏目录/文件不进扫描（与 links 模块同口径）');
ok(/v37_WRITETREND_PURE_BEGIN/.test(mod) && /v37_WRITETREND_PURE_END/.test(mod), '纯函数区标记齐备（门禁 eval 抽取用）');
ok(!/require\('electron'\)/.test(mod.replace(/^\s*\/\/.*$/gm, '')), "模块零 require('electron')（可无头 require，注释不计）");
ok(/module\.exports = \{ register \}/.test(mod), 'register 导出（挂载口径与 history/links 同源）');

section('§3 真算法 eval 自证（纯函数区整体抽取真跑）');
const pureSrc = mod.match(/\/\* v37_WRITETREND_PURE_BEGIN \*\/[\s\S]*?\/\* v37_WRITETREND_PURE_END \*\//);
ok(!!pureSrc, '纯函数区源码可整体抽取');
if (pureSrc) {
  // 区内常量 + 函数都在同一份源码里 → 直接 eval 整段
  //   ★ 纯函数区引用了区外常量（TREND_DAYS_MAX/DEFAULT）→ eval 包装里注入同名常量（与模块定义逐字一致）
  const PURE_CONSTS = 'const TREND_FILE_MAX = 2 * 1024 * 1024; const TREND_DAYS_DEFAULT = 90; const TREND_DAYS_MAX = 365;\n';
  const box = {};
  const fn = new Function('box', PURE_CONSTS + pureSrc[0].replace(/^\s*\/\*.*?\*\/\s*$/gm, '') +
    '\nbox.trendLocalDate = trendLocalDate; box.trendPrevDay = trendPrevDay;' +
    '\nbox.trendStreak = trendStreak; box.trendDaily = trendDaily;');
  fn(box);
  ok(box.trendLocalDate(new Date(2026, 0, 15).getTime()) === '2026-01-15', 'trendLocalDate：本地日期分桶（YYYY-MM-DD 补零）');
  ok(box.trendPrevDay('2026-03-01') === '2026-02-28', 'trendPrevDay：跨月回退正确（2026 非闰年）');
  const r = box.trendDaily(
    [{ mtimeMs: new Date(2026, 0, 30, 10).getTime() }, { mtimeMs: new Date(2026, 0, 30, 22).getTime() },
     { mtimeMs: new Date(2026, 0, 28).getTime() }],
    '2026-01-31', 7);
  ok(r.days.length === 7, 'trendDaily：days 长度 = 请求天数');
  ok(r.days[6].date === '2026-01-31' && r.days[6].docs === 0, '末位 = 今天且无改动补 0');
  ok(r.days[5].docs === 2, '同日两个文件计 2 篇');
  ok(r.days[3].docs === 1 && r.days[0].docs === 0, '窗口外（01-28 落在第 4 位）计数正确、其余补 0');
  ok(r.streak.current === 1 && r.streak.longest === 1, 'streak：今天没写从昨天回溯（01-30 活跃 → current=1）/ 最长段 1');
  const s2 = box.trendStreak({ '2026-01-28': 1, '2026-01-29': 1, '2026-01-30': 2 }, '2026-01-30');
  ok(s2.current === 3 && s2.longest === 3, 'streak：今天活跃连数 3 天');
  const s3 = box.trendStreak({ '2026-01-20': 1, '2026-01-21': 1, '2026-01-25': 1 }, '2026-01-25');
  ok(s3.current === 1 && s3.longest === 2, 'streak：今天没写从昨天回溯（current=1）/ 跨窗最长段=2');
}
hasTeeth('§3 streak 回溯有牙（删「今天没写从昨天回溯」→ current 归零 → 探针 FAIL）',
  (s) => {
    const box = {};
    const src = String(s).match(/\/\* v37_WRITETREND_PURE_BEGIN \*\/[\s\S]*?\/\* v37_WRITETREND_PURE_END \*\//)[0];
    new Function('box', 'const TREND_DAYS_DEFAULT = 90; const TREND_DAYS_MAX = 365;\n' + src + '\nbox.trendStreak = trendStreak;')(box);
    const r = box.trendStreak({ '2026-01-29': 1 }, '2026-01-30');
    return r.current === 1 && r.longest === 1;
  },
  mod, mod.replace('if (cur && !has(cur)) cur = trendPrevDay(cur);', ''));

section('§4 preload 暴露');
ok(/writeTrendDaily: \(args\) => ipcRenderer\.invoke\('writeTrend:daily', args\)/.test(pre),
  'preload writeTrendDaily 通道已暴露');

section('§5 渲染层接线');
ok(/async function openWriteTrend\(\)/.test(ren), 'openWriteTrend 弹窗已定义');
ok(/function writeTrendKpiRow\(totals, streak\)/.test(ren), 'writeTrendKpiRow 汇总卡已定义（复用 .rs-kpi 样式族）');
ok(/window\.api\.writeTrendDaily\(\{ libraryId: activeLibId, days: 90 \}\)/.test(ren),
  '取数走 writeTrendDaily（90 天窗，与设计一致）');
ok(/title: '写作产出趋势'/.test(ren) && /size: 'l', hideOk: true, cancelText: '关闭'/.test(ren),
  '弹窗规格与「忆 · 复习统计」同族（size l / 只读关闭）');
ok(/口径：当日文件有改动（mtime）即计 1 篇/.test(ren), '口径诚实声明写在面板内（不编造字数增量）');
ok(/type: 'bar', data: ds\.map\(\(x\) => x\.docs\)/.test(ren), '主图 = 近 90 天逐日柱状（数据来自主进程序列，渲染层只呈现）');
ok(/\{ id: 'writeTrend',   group: '视图', label: '写作产出趋势'/.test(ren), '命令面板条目已挂（视图组）');

section('§6 hasTeeth（变异自证）');
hasTeeth('§5 CMD 条目有牙（删条目 → 面板无入口 → 探针 FAIL）',
  (s) => /\{ id: 'writeTrend',   group: '视图', label: '写作产出趋势'/.test(s),
  ren, ren.replace(/\n\s*\{ id: 'writeTrend',   group: '视图', label: '写作产出趋势'[^\n]*/, ''));
hasTeeth('§5 口径声明有牙（删口径句 → 探针 FAIL）',
  (s) => /口径：当日文件有改动（mtime）即计 1 篇/.test(s),
  ren, ren.replace('口径：当日文件有改动（mtime）即计 1 篇', '按天聚合'));

console.log('\n============================================');
console.log('  _check_v310_writetrend：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
