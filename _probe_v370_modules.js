/* ============================================================================
 * _probe_v370_modules.js —— v3.7 新能力行为探针（零 GUI：links:graph / writeTrend 纯 Node 直跑）
 *
 * 为什么存在：_check_v39_graph / _check_v310_writetrend 是静态锚断言 + eval 自证；本探针把
 *   两条新通道当作真实 ipcMain handler 跑一遍（stub ctx + 临时目录真文件），验证行为级正确性：
 *   A. links:graph —— 真建库（A↔B、自引用、歧义名、同名碰撞）→ 节点/边/去重逐条断言
 *   B. writeTrend:daily —— 真建临时库（可控 mtime）→ 日分桶 / streak / skipped 逐条断言
 *
 * 纪律：纯 Node（不 require electron 模块本体，stub ipcMain）；收尾清理全部临时目录。
 * 用法：node _probe_v370_modules.js
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v370-probe-'));

// ---------- A. links:graph ----------
section('A. links:graph 行为级（真实 handler + 临时库）');
{
  const libDir = path.join(TMP, 'lib');
  fs.mkdirSync(path.join(libDir, 'x'), { recursive: true });
  fs.writeFileSync(path.join(libDir, 'a.md'), '# A\n\n去 [[b]] 看看。\n');
  fs.writeFileSync(path.join(libDir, 'b.md'), '# B\n\n提到 [[a]] 和 [[孤.md]] 不存在，也 [[x/同名]]。\n');
  fs.writeFileSync(path.join(libDir, 'x', '同名.md'), '# 同名一\n\n链 [[a]]，也自引用 [[同名]]。\n');
  fs.writeFileSync(path.join(libDir, '同名.md'), '# 同名二\n\n无链孤立文档。\n');
  fs.mkdirSync(path.join(libDir, '.hid'), { recursive: true });
  fs.writeFileSync(path.join(libDir, '.hid', 'hide.md'), '# 藏\n\n[[a]] 隐藏目录不进图。\n');

  const CAP = {};
  const ipcStub = { handle: (name, fn) => { CAP[name] = fn; } };
  const mod = require('./links/index.js');
  mod.register(ipcStub, {
    activeLib: () => null,
    findLib: (id) => (id === 'L1' ? { id: 'L1', path: libDir } : null),
    diag: () => {},
  });
  ok(typeof CAP['links:graph'] === 'function', 'links:graph handler 已注册');

  const r = CAP['links:graph'](null, { libraryId: 'L1' });
  ok(r && Array.isArray(r.nodes) && Array.isArray(r.edges) && typeof r.truncated === 'boolean',
    '出参三件套 nodes / edges / truncated');
  const names = r.nodes.map((n) => n.name).sort();
  ok(!names.includes('同名二'), '孤立文档不入图（同名二 无任何边）', JSON.stringify(names));
  ok(!names.some((n) => n.indexOf('hide') >= 0), '隐藏目录不进图');
  ok(!names.includes('孤'), '解析失败的目标不出节点（[[孤.md]] 目标不存在）');
  const aNode = r.nodes.filter((n) => n.rel === 'a.md')[0];
  ok(!!aNode && aNode.inDegree === 2 && aNode.outDegree === 1,
    'a.md 入度 2（b/同名一）出度 1（b）', JSON.stringify(aNode));
  const selfEdge = r.edges.some((e) => e.from === e.to);
  ok(!selfEdge, '自引用不出边（x/同名 → 自己）');
  const dupEdge = r.edges.filter((e) => e.from === 'b.md' && e.to === 'a.md').length;
  ok(dupEdge === 1, '同一篇链同一目标多条只算一条边', 'n=' + dupEdge);
  const tongName1 = r.nodes.filter((n) => n.rel === 'x/同名.md')[0];
  ok(tongName1 && tongName1.name === '同名', '无碰撞时显示名 = 去后缀文件名', tongName1 && tongName1.name);
  // 显示名碰撞：再造一篇与 x/同名.md 同名的（y/同名.md），有边 → 撞名加序号
  fs.mkdirSync(path.join(libDir, 'y'), { recursive: true });
  fs.writeFileSync(path.join(libDir, 'y', '同名.md'), '# 同名三\n\n链 [[a]]。\n');
  const r2 = CAP['links:graph'](null, { libraryId: 'L1' });
  const sameNames = r2.nodes.filter((n) => n.name === '同名').length;
  const suffixNames = r2.nodes.filter((n) => n.name === '同名 · 2').length;
  ok(sameNames === 1 && suffixNames === 1, '撞名加序号后缀（同名 / 同名 · 2），echarts 唯一键不并点',
    JSON.stringify(r2.nodes.map((n) => n.name)));
  const edgesValid = r2.edges.every((e) => r2.nodes.some((n) => n.rel === e.from) && r2.nodes.some((n) => n.rel === e.to));
  ok(edgesValid, '所有边两端节点都在（截断/过滤不留悬空边）');
  ok(CAP['links:graph'](null, { libraryId: 'NOPE' }).nodes.length === 0, '未知库 → 空图（不抛）');
}

// ---------- B. writeTrend:daily ----------
section('B. writeTrend:daily 行为级（真实 handler + 临时库 + 可控 mtime）');
{
  const libDir = path.join(TMP, 'lib2');
  fs.mkdirSync(libDir, { recursive: true });
  const DAY = 86400000;
  const now = Date.now();
  const dayOf = (offset) => now - offset * DAY;
  fs.writeFileSync(path.join(libDir, 'd0.md'), '今天改动');           // 今天
  fs.writeFileSync(path.join(libDir, 'd1.md'), '昨天改动');           // 昨天
  fs.writeFileSync(path.join(libDir, 'd1b.md'), '昨天也改动');
  fs.writeFileSync(path.join(libDir, 'd3.md'), '三天前改动');         // 三天前
  fs.utimesSync(path.join(libDir, 'd0.md'), new Date(now), new Date(now));
  fs.utimesSync(path.join(libDir, 'd1.md'), new Date(dayOf(1)), new Date(dayOf(1)));
  fs.utimesSync(path.join(libDir, 'd1b.md'), new Date(dayOf(1)), new Date(dayOf(1)));
  fs.utimesSync(path.join(libDir, 'd3.md'), new Date(dayOf(3)), new Date(dayOf(3)));
  // 大文件：>2MB 只计活跃不计字数
  fs.writeFileSync(path.join(libDir, 'big.md'), 'x'.repeat(2 * 1024 * 1024 + 10));
  fs.utimesSync(path.join(libDir, 'big.md'), new Date(now), new Date(now));
  fs.mkdirSync(path.join(libDir, '.hid'), { recursive: true });
  fs.writeFileSync(path.join(libDir, '.hid', 'h.md'), '隐藏不进统计');

  const CAP2 = {};
  const ipcStub2 = { handle: (name, fn) => { CAP2[name] = fn; } };
  const mod2 = require('./writeTrend/index.js');
  mod2.register(ipcStub2, {
    activeLib: () => null,
    findLib: (id) => (id === 'L2' ? { id: 'L2', path: libDir } : null),
    diag: () => {},
  });
  ok(typeof CAP2['writeTrend:daily'] === 'function', 'writeTrend:daily handler 已注册');

  const r = CAP2['writeTrend:daily'](null, { libraryId: 'L2', days: 7 });
  ok(r && r.ok === true && r.data && Array.isArray(r.data.days), '统一响应 { ok, data.days }');
  ok(r.data.days.length === 7, 'days 长度 = 请求天数 7');
  const last = r.data.days[6];
  ok(last.docs === 2, '今天活跃 2 篇（d0 + big；大文件也计活跃）', JSON.stringify(last));
  ok(r.data.days[5].docs === 2, '昨天活跃 2 篇');
  ok(r.data.days[4].docs === 0 && r.data.days[3].docs === 1, '无改动日补 0 / 三天前 1 篇');
  ok(r.data.totals.docs === 5 && r.data.totals.skipped === 1, '全库 5 篇（隐藏目录不进）/ skipped=1（>2MB）',
    JSON.stringify(r.data.totals));
  ok(r.data.totals.words > 0 && r.data.totals.words < 100, '字数只计 ≤2MB 文件（大文件不计）', 'words=' + r.data.totals.words);
  ok(r.data.streak.current === 2, '连续写作 2 天（今天+昨天；三天前断档不计入 current）', JSON.stringify(r.data.streak));
  ok(r.data.streak.longest === 2, '最长连续 2 天');
  // days 入参夹取
  const r2 = CAP2['writeTrend:daily'](null, { libraryId: 'L2', days: 99999 });
  ok(r2.data.days.length === 365, 'days 超上限 → 夹到 365');
  const r3 = CAP2['writeTrend:daily'](null, { libraryId: 'L2', days: -5 });
  ok(r3.data.days.length === 1, 'days 非法（负数）→ 夹到下限 1（守卫口径，渲染层恒传 90 不受影响）');
  ok(CAP2['writeTrend:daily'](null, { libraryId: 'NOPE' }).data.days.length === 0, '未知库 → 空序列（不抛）');
}

// ---------- 清理 ----------
fs.rmSync(TMP, { recursive: true, force: true });

console.log('\n============================================');
console.log('  _probe_v370_modules：' + pass + ' 通过 / ' + fail + ' 失败');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
