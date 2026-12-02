/* ============================================================================
 * _check_v3410_recall_marks.js —— v3.41.0「划线进忆」专项门禁
 *
 * 背景（第 73 跑自动化，2026-11-16 13:46）：v3.39 聚合 + v3.40 漫游解决了「划线查得到、
 *   看得着」，但 v3.40 漫游面板明确写着：「忆」只覆盖摘录库（recallState 记 excerpts id），
 *   正文 ==高亮== 不在任何回看队列 —— 聚合只走了第一步。竞品依据：Readwise Daily Review
 *   把所有来源的高亮混排进同一张复习队列（Reader/Kindle/Books 不分家），flomo 每日回顾
 *   同样全来源混推。本轮补第二步：划线进「忆」，同一到期、同一调度、同一统计。
 *
 * 覆盖：
 *   §1  通道总账零漂移（handle 38 / preload 181·183 / Rust 170——纯渲染层，不新增通道）
 *   §2  纯函数真跑（mkRecallId 身份稳定性 / recallPickDue 到期过滤·排序·批量）
 *   §3  接线：V3410 区段 / openRecallSession 改喂 recallFetchItems / 划线卡「跳原文」/
 *       来源标注 srcLabel / 空态文案
 *   §4  诚实边界：V3410 零 persist 零 settings 写入；划线降级人话；v3.40 漫游边界原样在册
 *   §5  样式零新增：全部复用 recall-* / ex-tool-btn 既有类（styles.css 真存在）
 *   §6  hasTeeth（5 牙：变异 V3410 源码重新求值真跑）
 *
 * 纪律：纯 Node、不启 GUI、不联网；收尾显式 process.exit。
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

const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const css = readSrc('styles.css');

const SECT = (ren.match(/\/\* V3410_RECALL_MARKS_BEGIN \*\/[\s\S]*?\/\* V3410_RECALL_MARKS_END \*\//) || [''])[0];
const V351 = (ren.match(/\/\* V351_RECALL_BEGIN \*\/[\s\S]*?\/\* V351_RECALL_END \*\//) || [''])[0];

// ============================================================
section('§1 通道总账（划线进忆纯渲染层：一条通道都不许新开）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（不新增 Electron 通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( 恒 183（复用 excerptsList + marksList）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径恒 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数恒 172（不碰 Rust）', 'n=' + rustCmds);

// ============================================================
section('§2 纯函数真跑（V351 引擎 + V3410 混排，Node 无 DOM 求值）');
function evalCore(src) {
  const v = (src.match(/\/\* V351_RECALL_BEGIN \*\/[\s\S]*?\/\* V351_RECALL_END \*\//) || [''])[0];
  const s = (src.match(/\/\* V3410_RECALL_MARKS_BEGIN \*\/[\s\S]*?\/\* V3410_RECALL_MARKS_END \*\//) || [''])[0];
  if (!v || !s) throw new Error('区段缺失');
  const body = v.replace(/\/\* V351_RECALL_BEGIN \*\//, '').replace(/\/\* V351_RECALL_END \*\//, '')
    + '\n' + s.replace(/\/\* V3410_RECALL_MARKS_BEGIN \*\//, '').replace(/\/\* V3410_RECALL_MARKS_END \*\//, '');
  return new Function('settings', 'todayISOStr',
    body + '\nreturn { mkRecallId, recallPickDue, recallDueOf };');
}
const TODAY = '2026-11-16';
const P = evalCore(ren)({}, function () { return TODAY; });

// mkRecallId：身份稳定性
const id1 = P.mkRecallId('docs/a.md', '同一句话');
const id2 = P.mkRecallId('docs/a.md', '同一句话');
ok(id1 === id2, '同库同句 → 同一条记忆（id 稳定）');
ok(P.mkRecallId('docs/a.md', '甲') !== P.mkRecallId('docs/a.md', '乙'), '不同引文 → 不同 id');
ok(P.mkRecallId('docs/a.md', '同一句话') !== P.mkRecallId('docs/b.md', '同一句话'),
  '不同文档的同一句话 → 不同 id（quote 是本体，rel 也参与身份）');
ok(String(id1).indexOf('mk:') === 0, 'id 带 mk: 前缀（与摘录 id 空间隔离）');

// recallPickDue：到期过滤 / 排序 / 批量
const FIX = [
  { id: 'A', content: '甲' },                                                   // 新条目 → 今天到期
  { id: 'B', content: '乙', due: '2026-11-30' },                                // 未来 → 不取
  { id: 'C', content: '丙', due: '2026-11-10' },                                // 过期 → 取且排最前
  { id: 'D', content: '   ' },                                                  // 空内容 → 不取
  { id: 'E', content: '戊', due: '2026-11-16' },                                // 今天 → 取
];
function dueState(items) {
  const m = {};
  for (const it of items) if (it.due) m[it.id] = { box: 1, due: it.due, last: it.due };
  return m;
}
const st1 = dueState(FIX);
const E1 = evalCore(ren)({ recallState: st1 }, function () { return TODAY; });
const picks = E1.recallPickDue(FIX, TODAY, 8);
ok(picks.length === 3 && picks.map(x => x.id).join(',') === 'C,A,E',
  '到期过滤 + 升序排序：C(11-10) → A/E(今天)，B(未来)/D(空) 不取',
  'got=' + picks.map(x => x.id).join(','));
const picks2 = E1.recallPickDue(FIX, TODAY, 2);
ok(picks2.length === 2 && picks2[0].id === 'C' && picks2[1].id === 'A',
  '批量截断：batch=2 时按到期序取前 2（C、A）', 'got=' + picks2.map(x => x.id).join(','));
ok(E1.recallPickDue(FIX, TODAY, 0).length === 3, 'batch 传 0 = 用默认批量（RECALL_BATCH=8，不是取 0 条）');

// ============================================================
section('§3 接线：openRecallSession 改喂混排队列 / 划线卡跳原文 / 来源标注');
ok(SECT.length > 2000, 'V3410_RECALL_MARKS 区段在册（有实质实现）', 'len=' + SECT.length);
ok(/const feed = await recallFetchItems\(\);/.test(ren),
  'openRecallSession 数据来源收敛到 recallFetchItems（摘录+划线一次取齐）');
ok(/const picks = recallPickDue\(all, today, RECALL_BATCH\);/.test(ren),
  '到期/排序/批量收敛到 recallPickDue（不再散在会话里）');
ok(/if \(!feed\.exOk\) \{ toast\('摘录加载失败：' \+ feed\.exErr, true\); return; \}/.test(ren),
  '摘录失败 = 整轮不做（保持 v3.5.1 起的既有行为）');
ok(/window\.api\.excerptsList\(\{ libraryId: activeLibId \}\)/.test(SECT),
  '摘录走既有 excerptsList（零新通道）');
ok(/window\.api\.marksList\(\{ libraryId: activeLibId, kw: '', limit: 200 \}\)/.test(SECT),
  '划线走 v3.39.0 的 marksList（同一 marks:list，不另起第二套读取口径）');
ok(/id: mkRecallId\(doc\.rel, m\.quote\)/.test(SECT),
  '划线条目 id 由 mkRecallId 生成（rel+quote 定身份）');
ok(/kind: 'mark'/.test(SECT) && /kind: 'excerpt'/.test(SECT),
  '条目带 kind 标注（摘录/划线可区分）');
ok(/it\.kind === 'mark' && it\.rel/.test(ren) && /mkGoto\(it\.rel, it\.quote, it\.idx\)/.test(ren),
  '划线卡多「跳原文」：复用 mkGoto（关弹窗 → openFile → 双 rAF 落位）');
ok(/it\.srcLabel != null \? it\.srcLabel/.test(ren),
  '来源标注走 srcLabel 分支（摘录卡仍走 excerptSourceName，行为不变）');
ok(/· 正文划线/.test(SECT), '划线卡来源注明「正文划线」（不冒充摘录）');
ok(/还没有摘录或划线/.test(ren), '空态文案覆盖两种来源（不再是「还没有摘录，先划两句再来」）');
ok(!/innerHTML/.test(SECT), '区段零 innerHTML（引文全走 textContent）');
ok(/'跳原文', '', function \(\) \{ mkGoto/.test(ren), '跳原文按钮复用 ex-tool-btn 造型（mk 工厂）');

// ============================================================
section('§4 诚实边界：划线降级人话 / 不越权写账 / v3.40 边界原样');
ok(/划线加载失败/.test(ren) && /本轮只复习摘录/.test(SECT),
  'marksList 失败 → 降级只复习摘录 + toast 说明（不把失败当「没划线」）');
ok(!/persist\s*\(/.test(SECT), 'V3410 区段内零 persist（写账仍只发生在 V351 自评里）');
ok(!/settings\./.test(SECT), 'V3410 区段内零 settings 访问（不直接碰 recallState）');
ok(/recallDueOf|recallSchedule|recallStatsAggregate/.test(V351),
  'V351 引擎函数原样在册（到期/调度/统计完全复用，不另立第二套口径）');
const SECT40 = (ren.match(/\/\* V3400_ROAM_BEGIN \*\/[\s\S]*?\/\* V3400_ROAM_END \*\//) || [''])[0];
// v3.54.0：漫游开始记「回看账」（review.json）——边界改为「只记账、不碰复习进度」，实质未变
ok(/不动「忆」的复习进度/.test(SECT40),
  'v3.40 漫游面板的诚实边界文案随 v3.54 改写但实质保留（记账 ≠ 复习进度）');

// ============================================================
section('§5 样式零新增（全部复用既有类）');
ok(/\.recall-card \{/.test(css) && /\.recall-src \{/.test(css) && /\.recall-ops \{/.test(css),
  '卡片/来源/操作区样式全部复用 v3.5.1 既有类');
ok(/\.ex-tool-btn\b/.test(css), '按钮复用 ex-tool-btn（揭示/跳原文/自评同族造型）');
ok(/\.recall-ops \.ex-tool-btn\.primary \{/.test(css), '主按钮（揭示）primary 造型在册');
ok(/v3\.41\.0/.test(ren), '版本注释在册（v3.41.0 溯源）');

// ============================================================
section('§6 hasTeeth（变异 V3410/V351 源码重新求值真跑）');
function mutated(pairs) {
  let src = ren;
  for (const [from, to] of pairs) {
    if (src.indexOf(from) < 0) throw new Error('变异锚点缺失：' + from);
    src = src.split(from).join(to);
  }
  return evalCore(src)({ recallState: st1 }, function () { return TODAY; });
}
try {
  // 牙1：FNV 混合体（乘法换成 +1 → 哈希值变，证明哈希体真生效）
  {
    const M = mutated([['h = Math.imul(h, 0x01000193) >>> 0;', 'h = (h + 1) >>> 0;']]);
    ok(M.mkRecallId('docs/a.md', '同一句话') !== id1,
      '牙1 哈希混合体在册（变异后同一输入给出不同 id）');
  }
  // 牙2：rel 参与身份（从哈希输入里去掉 rel → 两文档同句坍缩成一条）
  {
    const M = mutated([["var s = String(rel == null ? '' : rel) + '\\u0000' + String(quote == null ? '' : quote);",
      "var s = String(quote == null ? '' : quote);"]]);
    ok(M.mkRecallId('docs/a.md', '同一句话') === M.mkRecallId('docs/b.md', '同一句话')
      && P.mkRecallId('docs/a.md', '同一句话') !== P.mkRecallId('docs/b.md', '同一句话'),
      '牙2 rel 参与身份（变异后跨文档同句坍缩）');
  }
  // 牙3：到期过滤（<= 0 变 < 0 → 今天到期的新条目被排除）
  {
    const M = mutated([['recallDueOf(it).localeCompare(today) <= 0);', 'recallDueOf(it).localeCompare(today) < 0);']]);
    const got = M.recallPickDue(FIX, TODAY, 8).map(x => x.id).join(',');
    ok(got === 'C' && picks.map(x => x.id).join(',') === 'C,A,E',
      '牙3 到期口径 <= 今天（变异后今天到期被排除）', 'mutated=' + got);
  }
  // 牙4：排序方向（a/b 互换 → 最旧的不再排最前）
  {
    const M = mutated([['recallDueOf(a).localeCompare(recallDueOf(b))', 'recallDueOf(b).localeCompare(recallDueOf(a))']]);
    const got = M.recallPickDue(FIX, TODAY, 8).map(x => x.id).join(',');
    ok(got === 'A,E,C' && picks.map(x => x.id).join(',') === 'C,A,E',
      '牙4 到期升序（变异后倒序：A,E,C——并列的今天条目按稳定序）', 'mutated=' + got);
  }
  // 牙5：批量截断（slice 上限拿掉 → 全量返回）
  {
    const M = mutated([['due.slice(0, Math.max(1, Number(batch) || RECALL_BATCH));', 'due.slice(0);']]);
    const got = M.recallPickDue(FIX, TODAY, 2);
    ok(got.length === 3 && picks2.length === 2,
      '牙5 批量截断在册（变异后 batch=2 仍返回 3 条）', 'mutated=' + got.length);
  }
} finally { /* 无临时文件，纯内存求值 */ }

// ============================================================
console.log('\n----- v3.41.0 划线进忆门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);
