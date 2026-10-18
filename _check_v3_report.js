/* ============================================================================
 * _check_v3_report.js —— v3.0.0 批 7c「T-26 报告骨架」专项门禁（REQ-2308）
 *
 * 依据（主理人批 7c 裁决 C 原文）：
 *   「`tree:list` 返回的每个文件节点**已带 `mtime: stat.mtimeMs` 和 `size`**（main.js scanTree）。
 *     所以周报/月报骨架**不需要任何新 SQL、不需要新 IPC**——渲染层拿 `tree:list` 的 `flat`，
 *     按 `mtime` 过滤本周/本月区间就是「全库改动清单」。」
 *   「产物：一份 md 草稿（「提示 + 生成」原则——骨架生成后进编辑器，**绝不自动保存**，用户点头才落盘）」
 *   「D-63 对账：骨架里列的每个文件必须能在库里指到（走查验这条）」
 *
 * 覆盖：
 *   A  纯函数（沙箱实跑）：reportWindow / reportPickFiles / reportPickTasks / buildReportSkeleton
 *   B  D-63 对账：骨架里列出的每个 rel 都能在库 flat 里指到（且条数 = 命中数，不多列不漏列）
 *   C  「绝不自动保存」：生成链路零写盘调用；save() 在草稿态走「另存」而非静默丢弃
 *   D  零新通道：不新增 IPC / 不新增 preload 键 / handle 保持 33
 *   E  有牙自证（4 颗，变异锚互不共用）
 *   F  三面板首次进入即自取数据（走查揪出的缺陷 → 补门禁防回归；含 1 颗牙）
 *
 * 纪律：纯 Node 可跑；纯函数全部沙箱实跑（真实输入 → 真实输出，不看源码形状）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const R = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');

function region(src, B, E) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
// 把某一标记区替换成 fn(原区) 的结果（split/join 代替 String.replace，避免 $& 语义干扰）
const patchRegion = (src, B, E, fn) => {
  const b = region(src, B, E);
  if (!b) return src;
  return String(src).split(b).join(fn(b));
};
const PURE_B = '/* V3_REPORT_PURE_BEGIN */', PURE_E = '/* V3_REPORT_PURE_END */';
const UI_B = '/* V3_REPORT_UI_BEGIN */', UI_E = '/* V3_REPORT_UI_END */';

function reportApi(src) {
  const pure = region(src, PURE_B, PURE_E);
  return new Function(pure + '\nreturn { REPORT_RANGES, reportWindow, reportPickFiles, reportPickTasks, buildReportSkeleton };')();
}

// 固定夹具：不依赖「今天几号」——所有断言都传 nowMs，可复现
const NOW = Date.UTC(2026, 9, 18, 12, 0, 0); // 2026-10-18 12:00 UTC
const DAY = 24 * 3600 * 1000;
const FLAT = [
  { kind: 'file', rel: '正文/第1卷/001-楔子.md', title: '001-楔子', mtime: NOW - 1 * DAY, size: 900, date: '2026-10-17' },
  { kind: 'file', rel: '正文/第1卷/002-起风.md', title: '002-起风', mtime: NOW - 10 * DAY, size: 800, date: '2026-10-08' },
  { kind: 'file', rel: '项目/项目计划.md', title: '项目计划', mtime: NOW - 2 * DAY, size: 700, date: '' },
  { kind: 'file', rel: '项目/迭代计划.md', title: '迭代计划', mtime: NOW - 200 * DAY, size: 600, date: '' },
  { kind: 'file', rel: '附件/扫描.pdf', title: '扫描', mtime: NOW - 1 * DAY, size: 5000, binary: true },
  { kind: 'file', rel: '设定/人物/林清越.md', title: '林清越', mtime: NOW, size: 400, date: '' },
];
const TODO_ITEMS = [
  { rel: '项目/项目计划.md', text: '完成第三章初稿', done: false, scope: 'plan_task', dueDate: '2026-10-20', fileTitle: '项目计划', mtime: NOW - 2 * DAY },
  { rel: '项目/项目计划.md', text: '整理设定册', done: true, scope: 'plan_task', dueDate: null, fileTitle: '项目计划', mtime: NOW - 2 * DAY },
  { rel: '项目/迭代计划.md', text: '评审大纲', done: false, scope: 'plan_task', dueDate: null, fileTitle: '迭代计划', mtime: NOW - 200 * DAY },
  { rel: '会议/2026-10-15-周会.md', text: '同步排期', done: false, scope: 'meeting_todo_section', dueDate: null, fileTitle: '周会', mtime: NOW - 3 * DAY },
  { rel: '日记/2026-10-16.md', text: '买咖啡豆', done: false, scope: 'body', dueDate: null, fileTitle: '日记', mtime: NOW - 2 * DAY },
];

console.log('===== v3.0 批 7c 门禁：T-26 报告骨架（REQ-2308）=====');

/* ==========================================================================
 * A. 纯函数（沙箱实跑）
 * ========================================================================== */
section('A. 纯函数：区间 / mtime 过滤 / 计划任务段 / 骨架文本（全部沙箱实跑）');
let API = null;
{
  const pure = region(R, PURE_B, PURE_E);
  ok(pure.length > 0, 'A0 纯函数标记区存在（V3_REPORT_PURE_BEGIN/END —— 保证「可沙箱实跑」这件事本身可验证）');
  try { API = reportApi(R); } catch (e) { API = null; }
  ok(!!API && typeof API.buildReportSkeleton === 'function',
    'A1 纯函数区可求值（无 DOM / 无 IPC 依赖，纯 Node 可跑）', API ? 'ok' : '求值失败');
}
if (API) {
  // A2 区间：本周 7 天 / 本月 30 天，且 to 严格晚于 from（半开区间 (from, to]）
  const w = API.reportWindow('week', NOW);
  const mo = API.reportWindow('month', NOW);
  ok(!!w && w.to - w.from === 7 * DAY, 'A2 ★ reportWindow(week) 区间 = 7 天', w ? (w.to - w.from) / DAY + ' 天' : 'n/a');
  ok(!!mo && mo.to - mo.from === 30 * DAY, 'A3 ★ reportWindow(month) 区间 = 30 天', mo ? (mo.to - mo.from) / DAY + ' 天' : 'n/a');
  ok(!!w && w.to === NOW, 'A4 ★ 区间右端 = now（「到此刻为止」，不是到零点 —— 今天刚改的文件必须入榜）');
  ok(!!API.reportWindow('nope', NOW) && API.reportWindow('nope', NOW).key === 'week',
    'A5 反向：未知区间归一为 week（不返回 undefined / 不空窗）');

  // A6/A7 mtime 过滤：只留 (from, to] 内、剔二进制
  const picked = API.reportPickFiles(FLAT, w.from, w.to);
  const rels = picked.map((f) => f.rel).sort();
  const want = ['正文/第1卷/001-楔子.md', '项目/项目计划.md', '设定/人物/林清越.md'].sort();
  ok(rels.join('|') === want.join('|'),
    'A6 ★★ reportPickFiles：7 天内 3 个文件（10 天前 / 200 天前的不入榜；mtime === now 的入榜）', rels.join(','));
  ok(picked.every((f) => !f.binary), 'A7 ★★ 二进制（PDF）不入改动清单（二进制没有「改动内容」可汇报）');
  // A8 边界：from 当天（严格早于 from）排除 —— 半开区间口径
  const edge = API.reportPickFiles([{ rel: 'x/a.md', title: 'a', mtime: w.from, size: 1 }], w.from, w.to);
  ok(edge.length === 0, 'A8 ★ 边界：mtime === from 排除（半开区间 (from, to]，不重复计入上周）', 'n=' + edge.length);
  // A9 排序：最新在前（报告先看最近改的）
  const mtimes = picked.map((f) => f.mtime);
  ok(mtimes.every((m, i) => i === 0 || mtimes[i - 1] >= m), 'A9 ★ 改动清单按 mtime 倒序（最新在前）');

  // A10/A11 计划任务段：只认 plan_task，不混 body / meeting_todo_section
  const tasks = API.reportPickTasks(TODO_ITEMS);
  ok(tasks.length === 3, 'A10 ★★ reportPickTasks 只收 scope=plan_task（3 项）—— 日记里的 checkbox 与会议待办不进项目报告',
    'n=' + tasks.length);
  ok(tasks.every((t) => t.rel.indexOf('计划') >= 0), 'A11 ★ 任务全部来自计划文件', tasks.map((t) => t.rel).join(','));
  ok(tasks[0].done === false, 'A12 ★ 未完成排在前面（报告先看「还要做什么」）', JSON.stringify(tasks.map((t) => t.done)));

  // A13 骨架文本：区间 / 库名 / 每个文件名 / 任务 / 下一步占位
  const md = API.buildReportSkeleton({
    libraryName: '测试库', rangeLabel: w.label, rangeKey: 'week',
    from: w.from, to: w.to, nowMs: NOW, files: picked, tasks: tasks,
    planRels: ['项目/项目计划.md', '项目/迭代计划.md'],
  });
  ok(typeof md === 'string' && md.length > 100, 'A13 骨架文本已生成', 'len=' + (md || '').length);
  ok(/^# /.test(md), 'A14 ★ 骨架是合法 md（以一级标题开头，可直接进编辑器）');
  ok(/本周/.test(md) && /测试库/.test(md), 'A15 ★ 骨架含区间标签与库名（一份报告得说清「哪个库、哪段时间」）');
  const fileLines = picked.filter((f) => md.indexOf(f.rel) >= 0).length;
  ok(fileLines === picked.length, 'A16 ★★ 骨架列全每个命中文件（不漏列；D-63 对账的前提）',
    fileLines + '/' + picked.length);
  ok(picked.every((f) => md.indexOf('`' + f.rel + '`') >= 0),
    'A17 ★ 文件名以行内代码形式列出（可复制、可搜索，不是纯文本糊在一起）');
  ok(tasks.every((t) => md.indexOf(t.text) >= 0), 'A18 ★ 每条计划任务都进了骨架');
  ok(/\[ \]/.test(md) && /\[x\]/.test(md), 'A19 ★ 任务保留 checkbox 形态（完成态用 [x]，与待办扫描同口径）');
  ok(/下一步|待填/.test(md), 'A20 ★ 骨架留「下一步」人工填写位（生成的是骨架，不是成品）');
  ok(!/undefined|\[object Object\]|NaN/.test(md), 'A21 ★★ 反向：骨架里零 undefined/[object Object]/NaN（拼接事故的三种典型面貌）');

  // A22 空态：没有改动 / 没有任务时骨架仍成立且明说
  const emptyMd = API.buildReportSkeleton({
    libraryName: '空库', rangeLabel: w.label, rangeKey: 'week',
    from: w.from, to: w.to, nowMs: NOW, files: [], tasks: [], planRels: [],
  });
  ok(typeof emptyMd === 'string' && /没有|暂无|无改动/.test(emptyMd),
    'A22 ★★ 空区间不产出空壳：明说「这段时间没有改动」（不许生成一份啥也没有却看着像报告的 md）');
} else {
  ok(false, 'A2x 纯函数区不可求值 → 区间/过滤/骨架整段失效（不允许静默跳过：跳过 = 假装验过）');
}

/* ==========================================================================
 * B. D-63 对账
 * ========================================================================== */
section('B. D-63 对账：骨架里列的每个文件都能在库 flat 里指到');
if (API) {
  const w = API.reportWindow('week', NOW);
  const picked = API.reportPickFiles(FLAT, w.from, w.to);
  const flatRels = FLAT.map((f) => f.rel);
  const md = API.buildReportSkeleton({
    libraryName: '测试库', rangeLabel: w.label, rangeKey: 'week',
    from: w.from, to: w.to, nowMs: NOW, files: picked, tasks: API.reportPickTasks(TODO_ITEMS),
    planRels: ['项目/项目计划.md'],
  });
  // 从骨架里反解出现的路径（行内代码块），逐个校验 ∈ flat
  const inMd = (md.match(/`([^`]+\.(?:md|markdown|txt|pdf))`/g) || [])
    .map((s) => s.replace(/`/g, ''))
    .filter((rel) => rel.indexOf('/') >= 0);
  const ghost = inMd.filter((rel) => flatRels.indexOf(rel) < 0);
  ok(inMd.length > 0 && ghost.length === 0,
    'B1 ★★ D-63 对账：骨架里出现的每个路径都能在库 flat 里指到（零幽灵路径）',
    'n=' + inMd.length + ' 幽灵=' + (ghost.join(',') || '无'));
  // 反向：pick 的输入就是 flat —— 输出不可能超出 flat（纯函数契约）
  const outside = picked.filter((f) => flatRels.indexOf(f.rel) < 0);
  ok(outside.length === 0, 'B2 ★ reportPickFiles 输出 ⊆ 输入 flat（不做二次扫描、不虚构文件）');
  // 有界：命中数 === 骨架里列出的改动文件数（不多列不漏列）
  const listedCount = picked.filter((f) => md.indexOf('`' + f.rel + '`') >= 0).length;
  ok(listedCount === picked.length, 'B3 ★★ 对账等式：命中数 = 列出行数', listedCount + ' = ' + picked.length);

  // B4 反向牙位：把不存在的文件塞进 files，骨架照样会列它 —— 所以「对账」必须钉在**入参来源**上，
  //    而不是钉在输出文本上。本断言证明「输出文本无法自证来源」，故实现必须只喂 pick 的结果。
  const poisoned = picked.concat([{ rel: '幽灵/不存在.md', title: '幽灵', mtime: NOW, size: 1 }]);
  const badMd = API.buildReportSkeleton({
    libraryName: '测试库', rangeLabel: w.label, rangeKey: 'week',
    from: w.from, to: w.to, nowMs: NOW, files: poisoned, tasks: [], planRels: [],
  });
  ok(badMd.indexOf('幽灵/不存在.md') >= 0,
    'B4 ★★（认知钉）骨架会照抄喂进来的 files —— 所以「对账」只能在**入参**处成立；'
    + '实现链路必须是 flat → pick → build，禁止任何第二来源');
} else {
  ok(false, 'B0 纯函数不可用 → D-63 对账整段失效（不允许静默跳过：跳过 = 假装验过）');
}

/* ==========================================================================
 * C. 「绝不自动保存」
 * ========================================================================== */
section('C. 绝不自动保存：生成链路零写盘；草稿态保存走「另存」');
{
  const ui = region(R, UI_B, UI_E);
  ok(ui.length > 0, 'C0 报告 UI 标记区存在（V3_REPORT_UI_BEGIN/END）');
  const uic = codeOnly(ui);
  // 生成链路（genReportSkeleton / openReportDraft）体内零写盘
  const bodyOf = (name) => {
    const i = ui.indexOf('function ' + name + '(');
    if (i < 0) return '';
    return ui.slice(i, ui.indexOf('\n}', i) + 2);
  };
  const genBody = bodyOf('genReportSkeleton');
  const draftBody = bodyOf('openReportDraft');
  ok(genBody.length > 0 && draftBody.length > 0, 'C1 genReportSkeleton / openReportDraft 定义在场');
  const WRITE = /writeFile\(|createEntry\(|createFromTemplate\(|submissionSave\(|exportHtml\(|exportPdf\(/;
  ok(!WRITE.test(genBody), 'C2 ★★ genReportSkeleton 体内零写盘调用（「生成」不等于「保存」）');
  ok(!WRITE.test(draftBody), 'C3 ★★ openReportDraft 体内零写盘调用（只把文本放进编辑器）');
  // 草稿态标记：currentRel 必须清空 + dirty 置位（否则会被当成「某文档的未保存修改」）
  ok(/currentRel\s*=\s*''/.test(draftBody), 'C4 ★★ 草稿态显式清空 currentRel（草稿不属于任何文件，保存不能落到上一份文档上）');
  ok(/dirty\s*=\s*true/.test(draftBody), 'C5 ★ 草稿态置 dirty（状态栏「未保存」必须亮）');
  // save() 分支：草稿态下 Ctrl+S 必须走「另存」，不许静默 return false（用户会以为保存了）
  const saveFn = (() => {
    const i = R.indexOf('async function save()');
    return i < 0 ? '' : R.slice(i, R.indexOf('\n}', i) + 2);
  })();
  ok(/if \(!currentRel\) \{[\s\S]{0,200}?saveReportDraftAs\(\)/.test(codeOnly(saveFn)),
    'C6 ★★ save() 在 currentRel 为空且处于报告草稿态时转调 saveReportDraftAs()（用户点头才落盘）');
  // 另存链路：必须有「先问名字」的步骤
  const asFn = (() => {
    const i = ui.indexOf('function saveReportDraftAs(');
    if (i < 0) { const j = ui.indexOf('async function saveReportDraftAs('); return j < 0 ? '' : ui.slice(j, ui.indexOf('\n}', j) + 2); }
    return ui.slice(i, ui.indexOf('\n}', i) + 2);
  })();
  ok(/askText\(/.test(asFn), 'C7 ★ 另存前先问文件名（askText 既有弹层；不擅自取名落盘）');
  ok(WRITE.test(asFn), 'C8 ★ 另存链路才出现写盘调用（writeFile / createEntry）—— 与 C2/C3 形成「谁许写、谁不许写」的对照');
  ok(/openFile\(/.test(asFn), 'C9 ★ 落盘后打开该文件（保存完切换 currentRel，草稿态退出）');
  // 反向：不许在生成时用「新建文档」通道（那样用户在对话框点确认前文件已存在）
  ok(!/newFile\(|askNewDoc\(/.test(genBody), 'C10 ★★ 反向：生成链路不调 newFile/askNewDoc（那条路会在用户确认前就把文件建好）');
}

/* ==========================================================================
 * D. 零新通道
 * ========================================================================== */
section('D. 零新通道：不新增 IPC / 不新增 preload 键 / handle 保持 33');
{
  const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(handles === 33, 'D1 ★★ ipcMain.handle( 计数保持 33（报告骨架走既有通道）', 'n=' + handles);
  const ui = region(R, UI_B, UI_E);
  const calls = (ui.match(/window\.api\.([A-Za-z0-9_]+)\(/g) || []).map((s) => s.replace(/window\.api\.|\($/g, ''));
  // 只允许**既有**桥：todoScan（任务段）+ readFile（计划文件正文）+ createEntry/writeFile（用户点头后的另存）。
  // 这条钉的是「不新开桥」—— 新增任何键名都会在这里红，因为 allowed 是白名单。
  const allowed = ['todoScan', 'readFile', 'createEntry', 'writeFile'];
  const extra = calls.filter((c) => allowed.indexOf(c) < 0);
  ok(extra.length === 0, 'D2 ★★ 报告 UI 只调既有桥（todoScan / readFile / createEntry / writeFile）；新开通道即破 handle 33',
    extra.length ? '额外=' + extra.join(',') : 'ok');
  const pre = codeOnly(PRELOAD);
  ok(!/report/i.test(pre), 'D3 ★ 反向：preload 里零 report 相关键（不新建桥）');
  // tree:list 已有 mtime/size 是「无需新通道」的事实前提 —— 钉住它，防止哪天被删字段
  ok(/mtime:\s*stat\.mtimeMs/.test(MAIN) && /size:\s*stat\.size/.test(MAIN),
    'D4 ★★ 事实前提：scanTree 的文件节点仍带 mtime/size（裁决 C 的依据；缺了则「按 mtime 过滤」不成立）');
  // 计划任务段：复用 7c 扩展的 plan_task scope（同一段扫描器），不开第二套解析
  ok(/TODO_TASK_SECTION_HEAD_RE/.test(MAIN) && /'plan_task'/.test(MAIN),
    'D5 ★★ 任务段由既有 scanCheckboxLines 标注 scope=plan_task（同一实现、同一缓存；禁止第二套解析）');
}

/* ==========================================================================
 * E. 有牙自证（4 颗）
 * ========================================================================== */
section('E. 有牙自证（4 颗，变异锚互不共用）');
{
  // A6：去掉 mtime 区间过滤 → 清单变全集（区间失效）
  const A6 = (src) => {
    let A = null;
    try { A = reportApi(src); } catch (_) { return false; }
    const w = A.reportWindow('week', NOW);
    return A.reportPickFiles(FLAT, w.from, w.to).length === 3;
  };
  hasTeeth('A6 mtime 过滤被删（区间失效，全库都算本周改动）', A6, R,
    patchRegion(R, PURE_B, PURE_E,
      (b) => repAll(b, 'if (!(f.mtime > from && f.mtime <= to)) continue;', '')));

  // A10：去掉 plan_task 过滤 → 日记/会议待办混进项目报告
  const A10 = (src) => {
    let A = null;
    try { A = reportApi(src); } catch (_) { return false; }
    return A.reportPickTasks(TODO_ITEMS).length === 3;
  };
  hasTeeth('A10 plan_task 过滤被删（日记/会议待办混进项目报告）', A10, R,
    patchRegion(R, PURE_B, PURE_E, (b) => repAll(b, "scope === 'plan_task'", 'true')));

  // A21：field 名拼错 → 骨架里拼出 undefined
  const A21 = (src) => {
    let A = null;
    try { A = reportApi(src); } catch (_) { return false; }
    const w = A.reportWindow('week', NOW);
    const md = A.buildReportSkeleton({
      libraryName: 'k', rangeLabel: w.label, rangeKey: 'week',
      from: w.from, to: w.to, nowMs: NOW,
      files: A.reportPickFiles(FLAT, w.from, w.to), tasks: A.reportPickTasks(TODO_ITEMS), planRels: [],
    });
    return !/undefined/.test(md);
  };
  hasTeeth('A21 骨架拼出 undefined（字段名拼错）', A21, R,
    patchRegion(R, PURE_B, PURE_E, (b) => repAll(b, 'ri.libraryName', 'ri.libraryNam')));

  // C2：生成链路偷偷落盘（「绝不自动保存」被破坏）
  const C2 = (src) => {
    const ui = region(src, UI_B, UI_E);
    const i = ui.indexOf('function genReportSkeleton(');
    if (i < 0) return false;
    return !/writeFile\(|createEntry\(/.test(ui.slice(i, ui.indexOf('\n}', i) + 2));
  };
  hasTeeth('C2 生成链路偷偷落盘（自动保存）', C2, R,
    patchRegion(R, UI_B, UI_E,
      (b) => repAll(b, 'async function genReportSkeleton(rangeKey) {',
        'async function genReportSkeleton(rangeKey) {\n  window.api.writeFile("", "");')));
}

/* ==========================================================================
 * F. 首次进入即自取数据（走查揪出的缺陷 → 补门禁，防回归）
 * ========================================================================== */
section('F. 工作族三面板首次进入就自己拉数据（走查揪出：头部曾显示 0，要等点一次生成才对）');
{
  const fnBody = (src, name) => {
    const ui = region(src, UI_B, UI_E);
    const i = ui.indexOf('function ' + name + '(');
    return i < 0 ? '' : ui.slice(i, ui.indexOf('\n}', i) + 2);
  };
  const F1 = (src) => {
    if (src.indexOf('function ensureReportTodos(') < 0) return false;
    return ['renderProjectPane', 'renderTaskPane', 'renderMeetingsPane']
      .every((n) => /ensureReportTodos\(/.test(fnBody(src, n)));
  };
  ok(F1(R), 'F1 ★★ 三个工作族面板的 render 都先 ensureReportTodos(…) —— '
    + 'reportTodoCache 开局是空的，不主动拉就会显示「计划文件 0 / 计划任务 0 项」并一直不刷新'
    + '（批 7c 走查真机复现，修后仍要由门禁咬住）');
  hasTeeth('F1 项目面板漏掉 ensureReportTodos（首次进入显示 0）', F1, R,
    patchRegion(R, UI_B, UI_E, (b) => repAll(b, "ensureReportTodos('project', renderProjectPane);", '')));
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
