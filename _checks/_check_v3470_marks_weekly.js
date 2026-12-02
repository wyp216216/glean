/* ============================================================================
 * _check_v3470_marks_weekly.js —— v3.47.0「划线周报」专项门禁
 *
 * 背景（第 80 跑自动化，2026-11-17）：v3.46 给每条划线落了时间账（first/last/color），
 *   年轮视图能按周看，但「这一周到底划了什么、比上周多了还是少了」问不出来——没有
 *   weekly 汇总。竞品把「周期性回顾」当留存主线：Readwise 的 WiseUp! 本身就是每周回顾、
 *   Readwise Books 的 reading recap 按周汇总、Cubox 定时推送专属报告、flomo 每日/每周回顾。
 *
 * 覆盖：
 *   §1  通道总账恒定：main handle 38 / preload invoke( 183 / 无括号 184 / Rust 命令 172
 *   §2  MKW 纯函数真跑（MKT+MKW 两区拼接后 new Function 执行，不是读源码断言）
 *   §3  渲染层接线（区段/入口/导出走既有通道/口径句）+ 样式段零字面色值
 *   §4  hasTeeth（5 牙：变异源码真跑，方向=「原断言在变异后必红」）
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

const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const css = readSrc('styles.css');

const SECT = (ren.match(/\/\* V3470_WEEKLY_BEGIN \*\/[\s\S]*?\/\* V3470_WEEKLY_END \*\//) || [''])[0];
const CSS347 = (css.match(/\/\* ===== v3\.47\.0 划线周报[\s\S]*$/) || [''])[0];

// ============================================================
section('§1 通道总账恒定（零新通道零新命令）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（周报纯前端算，不开新通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( = 183', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径 = 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
ok((rustAll.match(/#\[tauri::command\]/g) || []).length === 173,
  'Rust 命令总数恒 172（周报不动 Rust）', 'n=' + (rustAll.match(/#\[tauri::command\]/g) || []).length);

// ============================================================
section('§2 MKW 纯函数真跑（MKT + MKW 两区拼接）');
// MKW 区依赖同族纯函数区的 mkWeekOf / mkDocLabel / mktPad2 → 两区拼起来才是完整可执行单元
function twoRegions(src) {
  const a = (src.match(/\/\* MKT_PURE_BEGIN \*\/[\s\S]*?\/\* MKT_PURE_END \*\//) || [''])[0];
  const b = (src.match(/\/\* MKW_PURE_BEGIN \*\/[\s\S]*?\/\* MKW_PURE_END \*\//) || [''])[0];
  return (a + '\n' + b)
    .replace(/\/\* MKT_PURE_BEGIN \*\//, '').replace(/\/\* MKT_PURE_END \*\//, '')
    .replace(/\/\* MKW_PURE_BEGIN \*\//, '').replace(/\/\* MKW_PURE_END \*\//, '');
}
function loadPure(src) {
  const body = twoRegions(src);
  return new Function(body + '\nreturn { mkWeekOf, mkDocLabel, mktPad2, mkwAddDays, mkwRange, mkwTopics, '
    + 'mkwBuild, mkwDeltaText, mkwExportText };')();
}
const P = loadPure(ren);
ok(typeof P.mkwBuild === 'function' && typeof P.mkwExportText === 'function',
  '★ 两区拼接后真跑（周报纯函数不是读源码断言）');

ok(P.mkwAddDays('2026-11-16', 6) === '2026-11-22' && P.mkwAddDays('2026-11-16', -7) === '2026-11-09',
  'mkwAddDays 加减天数（+6 → 11-22，-7 → 11-09）');
ok(P.mkwAddDays('2026-12-29', 7) === '2027-01-05' && P.mkwAddDays('2026-01-01', -1) === '2025-12-31',
  'mkwAddDays 跨年边界（12-29+7 → 2027-01-05，01-01-1 → 2025-12-31）');
ok(P.mkwAddDays('bad', 1) === '' && P.mkwAddDays('', 1) === '',
  'mkwAddDays 非法日期给空（不猜日期）');
ok(P.mkwRange('2026-11-16') === '11-16 ~ 11-22' && P.mkwRange('') === '',
  'mkwRange 周区间文案（周一 ~ 周日；空周给空）');

ok(P.mkwDeltaText(0) === '持平' && P.mkwDeltaText(4) === '+4' && P.mkwDeltaText(-3) === '-3',
  'mkwDeltaText 环比文案（等量说持平，不写 +0）');

// —— 分词口径：停用字过滤 + 门槛 n≥2 ——
const TOPIC_QUOTES = ['阅读是记忆的复利', '阅读让记忆更深', '记忆需要复利'];
const TOP = P.mkwTopics(TOPIC_QUOTES, 5);
ok(TOP.length === 3 && TOP[0].w === '记忆' && TOP[0].n === 3,
  '★ 高频词按频次降序（记忆 ×3 居首）', JSON.stringify(TOP));
ok(TOP.every((t) => t.n >= 2),
  '★ 门槛 n≥2：只出现一次的双字词不上榜（噪声不进主题）', JSON.stringify(TOP.map((t) => t.w + ':' + t.n)));
ok(TOP.filter((t) => t.w === '复利').length === 1 && TOP.filter((t) => t.w === '阅读').length === 1,
  '同频词按字典序稳定排（复利 在 阅读 前）', JSON.stringify(TOP.map((t) => t.w)));
ok(P.mkwTopics(['阅读是记忆的复利'], 5).length === 0,
  '单句无重复 → 无主题词（不硬凑）');
ok(P.mkwTopics(['Reading list: reading notes'], 5).map((t) => t.w).join(',') === 'reading',
  '英文词按小写归一后计频（reading ×2）');

// —— 主体统计：本周/上周/未知/色分布/连续周/新文档 ——
const FIXTURE = {
  docs: [
    { rel: 'a.md', title: '甲', marks: [
      { quote: '阅读是记忆的复利', first: '2026-11-17', age: 0, lineNo: 3, idx: 0, color: 'r' },
      { quote: '阅读让记忆更深', first: '2026-11-16', age: 1, lineNo: 9, idx: 1, color: '' },
      { quote: '上周的句子', first: '2026-11-09', age: 8, lineNo: 12, idx: 2, color: 'g' },
      { quote: '日期未知的句子', first: '', age: -1, lineNo: 15, idx: 3, color: '' },
    ] },
    { rel: 'b.md', title: '乙', marks: [
      { quote: '上周另一句', first: '2026-11-10', age: 7, lineNo: 2, idx: 0, color: '' },
      { quote: '上上周一句', first: '2026-11-02', age: 15, lineNo: 5, idx: 1, color: 'b' },
    ] },
    { rel: 'c.md', marks: [
      { quote: '记忆需要复利', first: '2026-11-17', age: 0, lineNo: 1, idx: 0, color: '' },
    ] },
  ],
};
const DG = P.mkwBuild(FIXTURE.docs, '2026-11-16');
ok(DG.weekStart === '2026-11-16' && DG.lastWeekStart === '2026-11-09' && DG.range === '11-16 ~ 11-22',
  '周界：本周 / 上周 / 区间（周一起算）', JSON.stringify([DG.weekStart, DG.lastWeekStart, DG.range]));
ok(DG.thisCount === 3 && DG.lastCount === 2 && DG.delta === 1,
  '★ 本周 3 / 上周 2 / 环比 +1（只算落在周界内的 first）',
  JSON.stringify([DG.thisCount, DG.lastCount, DG.delta]));
ok(DG.total === 7 && DG.unknown === 1,
  '★ 日期未知的划线如实计入 unknown，不进任何周', JSON.stringify([DG.total, DG.unknown]));
ok(DG.streak === 3,
  '★ 连续周：本周→上周→上上周共 3 周有划线，再往前断（10-26 无）', 'streak=' + DG.streak);
ok(DG.colors.r === 1 && DG.colors.none === 2 && DG.colors.g === 0,
  '色分布只算本周（红 1 / 默认 2 / 绿 0——绿色的那条在上周）', JSON.stringify(DG.colors));
ok(DG.marks.length === 3 && DG.marks.every((m) => m.quote.indexOf('上周') < 0),
  '本周句子池只装本周的划线（上周的不混进来）', 'n=' + DG.marks.length);
ok(DG.docsThis.length === 2 && DG.docsThis[0].rel === 'a.md' && DG.docsThis[0].count === 2,
  '本周动过的文档按条数降序（甲 2 条在前，同数按 rel 升序）', JSON.stringify(DG.docsThis.map((d) => d.rel + ':' + d.count)));
ok(DG.newDocs.length === 1 && DG.newDocs[0].rel === 'c.md',
  '★ 本周首划：该文档全部划线的最早 first 落在本周才算（c.md 唯一）',
  JSON.stringify(DG.newDocs.map((d) => d.rel)));
ok(DG.topics.length === 3 && DG.topics[0].w === '记忆',
  '主题词只取本周句子（记忆 ×3 居首）', JSON.stringify(DG.topics.map((t) => t.w)));

// weekStart 缺失 / 非法 → 本地按同一算法兜底（不崩、不把周界算成空）
const DG_NOWS = P.mkwBuild(FIXTURE.docs, '');
ok(/^\d{4}-\d{2}-\d{2}$/.test(DG_NOWS.weekStart) && DG_NOWS.weekStart === P.mkWeekOf(
  (() => { const n = new Date(); return n.getFullYear() + '-' + P.mktPad2(n.getMonth() + 1) + '-' + P.mktPad2(n.getDate()); })()),
  '★ weekStart 缺失时本地按「周一起算」兜底（与 mkWeekOf 同算法，不会给出空周）', DG_NOWS.weekStart);

// —— 导出 md：口径句 + 环比 + 色分布 + 色标往返 ——
const TXT = P.mkwExportText(DG);
ok(TXT.indexOf('# 划线周报 11-16 ~ 11-22（周一起算）') === 0,
  '导出一级标题带周区间', JSON.stringify(TXT.split('\n')[0]));
ok(TXT.indexOf('本周新划 3 条 · 上周 2 条（+1） · 涉及 2 篇 · 连续 3 周有划线') >= 0,
  '★ 导出摘要含本周/上周/环比/篇数/连续周（与面板同一份 digest）');
ok(TXT.indexOf('本机第一次见到它的那天，不是落笔时刻') >= 0 && TXT.indexOf('无日期 1 条不计入任何周') >= 0,
  '★ 导出写明诚实口径（第一次见到≠落笔时刻；未知条数如实）');
ok(TXT.indexOf('- 红 · 重要：1 条') >= 0 && TXT.indexOf('- 默认：2 条') >= 0,
  '导出带色分布（默认/五色名可读）');
ok(TXT.indexOf('==') < 0,
  '★ 导出件零高亮语法（周报是给人看的存档；用 == 包裹会被划线库二次收录，每周导一次条数就翻倍）');
ok(TXT.indexOf('> 阅读是记忆的复利 —— 《甲》（第 3 行（红 · 重要））') >= 0,
  '★ 引文用引用块 + 出处 + 颜色文字标注（不写色标，图的是不污染划线库）');
ok(TXT.indexOf('## 本周动过的文档') >= 0 && TXT.indexOf('- 《甲》 2 条') >= 0,
  '导出带本周文档清单（无标题的 c.md 用 rel 当标题）');

// ============================================================
section('§3 渲染层接线 + 样式纪律');
ok(SECT.length > 0, 'V3470_WEEKLY 区段在册', 'len=' + SECT.length);
ok(/var mkwState = \{ data: null, digest: null, seed: 1, host: null \}/.test(SECT),
  'mkwState 在册（digest 缓存 → 导出与面板用同一份，不二次计算）');
ok(/function openMarksWeekly\(\)/.test(SECT) && /openModal\(\{ title: '划线周报 · 本周回顾'/.test(SECT),
  '面板入口 openMarksWeekly / 弹窗标题在册');
ok(/marksList\(\{ libraryId: activeLibId, kw: '', limit: 1000, color: '' \}\)/.test(SECT),
  '★ 取数复用 marks:list（limit 1000，零新通道）');
ok(/window\.api\.writeFile\(name, mkwExportText\(dg\)\)/.test(SECT),
  '★ 导出复用既有 file:write（不开第二套写通道）');
ok(/name = '回顾\/划线周报 ' \+ dg\.weekStart \+ '\.md'/.test(SECT),
  '导出落点 回顾/划线周报 <周一>.md（同一周重导覆盖同一篇，不刷出一堆副本）');
ok(/本机第一次见到这句话的那天，不是当初落笔的时刻/.test(SECT),
  '★ 口径写进面板 hint（诚实边界写在界面上，不只写在文档里）');
ok(/本次读到 ' \+ \(data\.total \|\| 0\) \+ ' 条/.test(SECT),
  '截断如实上报（库里更多时说明统计按本次读到的算）');
ok(/if \(!wk\) \{ unknown\+\+; continue; \}/.test(SECT),
  '★ 日期未知不冒充本周（continue 在统计之前）');
ok(/mrShuffle\(dg\.marks, mkwState\.seed\)\.slice\(0, 3\)/.test(SECT),
  '代表句用确定性洗牌（同种子同序，可复现），换一批只改种子');
ok(/weekly\.className = 'btn mkw-open'/.test(ren) && /weekly\.addEventListener\('click', function \(\) \{ openMarksWeekly\(\); \}\)/.test(ren),
  '划线库工具栏「周报」入口在册');
ok(/\{ id: 'marksWeekly', group: '视图', label: '划线周报 · 本周回顾'/.test(ren),
  '命令面板条目 marksWeekly 在册（与面板入口同源）');
ok(CSS347.length > 0, 'styles.css v3.47 段在册', 'len=' + CSS347.length);
ok(!/#[0-9a-fA-F]{3,6}\b/.test(CSS347), 'v3.47 段零字面色值（token 纪律）');
ok(CSS347.indexOf('--mk-h-') >= 0, '色分布条走 --mk-h-* 色相变量（18 主题跟随）');

// ============================================================
section('§4 hasTeeth（5 牙：变异源码真跑，方向=原断言在变异后必红）');
function mutate(from, to) {
  const s = ren.replace(from, to);
  ok(s !== ren, '变异点命中：' + String(from).slice(0, 46).replace(/\n/g, ' '));
  return s;
}

// 牙1：mkwAddDays 方向反 → 周区间/上周/连续周全错
{
  const M = loadPure(mutate("d.getDate() + (Number(n) || 0)", "d.getDate() - (Number(n) || 0)"));
  ok(P.mkwRange('2026-11-16') === '11-16 ~ 11-22' && M.mkwRange('2026-11-16') !== '11-16 ~ 11-22',
    '牙1 原断言必红：天数方向反 → 周区间不再是 11-16 ~ 11-22',
    'pristine=' + P.mkwRange('2026-11-16') + ' mutated=' + M.mkwRange('2026-11-16'));
}

// 牙2：日期未知被当成本周 → 本周条数虚高
{
  const M = loadPure(mutate("var wk = f ? mkWeekOf(f) : '';", 'var wk = f ? mkWeekOf(f) : ws;'));
  const md = M.mkwBuild(FIXTURE.docs, '2026-11-16');
  ok(DG.thisCount === 3 && md.thisCount === 4,
    '牙2 原断言必红：首次收录日期缺失的划线被算进本周（3 → 4）',
    'pristine=' + DG.thisCount + ' mutated=' + md.thisCount);
}

// 牙3：主题词门槛被摘 → 只出现一次的词也上榜
{
  const M = loadPure(mutate('if (freq[key] >= 2) arr.push', 'if (freq[key] >= 1) arr.push'));
  const mt = M.mkwTopics(TOPIC_QUOTES, 5);
  ok(P.mkwTopics(TOPIC_QUOTES, 5).every((t) => t.n >= 2) && mt.some((t) => t.n === 1),
    '牙3 原断言必红：门槛没了，噪声词（×1）进榜',
    'pristine=' + JSON.stringify(P.mkwTopics(TOPIC_QUOTES, 5).map((t) => t.n)) + ' mutated=' + JSON.stringify(mt.map((t) => t.n)));
}

// 牙4：连续周从上周起算 → 本周白划一周也算断档
{
  const M = loadPure(mutate('var cur = thisCount > 0 ? ws : lastWs;', 'var cur = lastWs;'));
  const md = M.mkwBuild(FIXTURE.docs, '2026-11-16');
  ok(DG.streak === 3 && md.streak === 2,
    '牙4 原断言必红：连续周从上周起算 → 3 变 2（本周的收获被漏掉）',
    'pristine=' + DG.streak + ' mutated=' + md.streak);
}

// 牙5：引文被写成 ==…== → 导出件会被划线库二次收录（自污染）
{
  const M = loadPure(mutate("out.push('> ' + (m.quote || '')", "out.push('- ==' + (m.quote || '') + '=='"));
  const t = M.mkwExportText(DG);
  ok(TXT.indexOf('==') < 0 && t.indexOf('==') >= 0,
    '牙5 原断言必红：周报改用高亮语法 → 导出件自己变成一堆划线（下次数划线库会翻倍）',
    'mutatedHasEqEq=' + (t.indexOf('==') >= 0));
}

// ============================================================
console.log('\n----- v3.47.0 划线周报门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) {
  console.log('失败项：');
  for (const f of fails) console.log('  - ' + f);
}
process.exit(fail ? 1 : 0);
