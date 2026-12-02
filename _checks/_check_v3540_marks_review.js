/* ============================================================================
 * _check_v3540_marks_review.js —— v3.54.0「回看账」（漫游按节奏翻）专项门禁
 *
 * 背景（第 89 跑自动化，2026-11-19 08:41 开工）：v3.40 的漫游是「库 + 日期」洗牌——纯均匀随机，
 *   不记谁被回看过。大库里老划线几乎抽不到、同一条可能连抽几天。Readwise 官方文档把
 *   「每次展示后重现概率显著降低」「按占比分概率」写成了算法规则；Cubox / flomo 仍是随机与推送。
 *   本轮补「回看账」：<lib>/.glean-marks/review.json 记 [上次回看日, 次数]，漫游改加权排序。
 *
 * 覆盖：
 *   §1 通道总账（handle 38 不变 / invoke 184·185 / Rust 173）+ 新通道双端四处全等 + MCP 面不动
 *   §2 纯函数真跑（entry 规范化 / seen 计数与日期语义 / prune 方向 / IO round trip 与坏文件自愈）
 *   §3 MR 纯函数真跑（vm：mrWeight 四因子方向 / mrWeightedOrder 确定性与全序 / mrReviewText / mrDayDiff）
 *   §4 接线与契约（pending 去重 / 关面板落账 / 卡片回看史 / 列表徽章 / KPI / 只写 review.json）
 *   §5 样式（.mr-rv / .mk-rv 在册，零字面色值与零 rgba）
 *   §6 hasTeeth（5 牙：变异 MR_PURE 源码重新求值真跑，不是读源码断言）
 *
 * 纪律：纯 Node、不启 GUI、不联网；临时库写在系统 tmp 并清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');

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
const marksJs = readSrc('marks/index.js');
const bridge = readSrc('tauri-poc/bridge.js');
const libRs = readSrc('tauri-poc/src-tauri/src/lib.rs');
const marksRs = readSrc('tauri-poc/src-tauri/src/marks_migrate.rs');
const tools = readSrc('tools/glean-tools.js');

const MR = (ren.match(/\/\* MR_PURE_BEGIN \*\/[\s\S]*?\/\* MR_PURE_END \*\//) || [''])[0];
const SECT = (ren.match(/\/\* V3400_ROAM_BEGIN \*\/[\s\S]*?\/\* V3400_ROAM_END \*\//) || [''])[0];
const CSSSEC = (css.match(/\/\* ===== v3\.54\.0 回看账[\s\S]*$/) || [''])[0];

// ============================================================
section('§1 通道总账（回看账要一个写通道；不许顺手多开）');
const handleCount = (main.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'main.js ipcMain.handle 恒 38（marks 模块内注册，不动顶层通道）', 'n=' + handleCount);
const invParen = (pre.match(/ipcRenderer\.invoke\(/g) || []).length;
ok(invParen === 188, 'preload ipcRenderer.invoke( = 184（183 + marksReviewSet）', 'n=' + invParen);
const invAll = (pre.match(/ipcRenderer\.invoke/g) || []).length;
ok(invAll === 189, 'preload 无括号口径 = 189（v3.97.1 +winSetAlwaysOnTop）', 'n=' + invAll);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数 = 173（172 + marks_review_set）', 'n=' + rustCmds);
// 四处全等：同一件事在四个地方各写一遍，少一处就是「一端能记一端不记」
ok(/ipcMain\.handle\('marks:reviewSet'/.test(marksJs), 'Electron：marks 模块注册 marks:reviewSet');
ok(/marksReviewSet: \(args\) => ipcRenderer\.invoke\('marks:reviewSet', args\)/.test(pre),
  'preload：marksReviewSet 映射到同一条通道');
ok(/marksReviewSet: 'marks_review_set'/.test(bridge), 'Tauri bridge：marksReviewSet → marks_review_set');
ok(/marks_migrate::marks_review_set/.test(libRs), 'lib.rs：marks_review_set 已进 invoke_handler');
ok(/pub fn marks_review_set/.test(marksRs), 'Rust：marks_review_set 命令本体在册');
ok(/return \{ channels: \['marks:list', 'marks:noteSet', 'marks:threadSet', 'marks:reviewSet'\] \}/.test(marksJs),
  'marks 模块通道清单 4 条（对账面）');
ok(!/reviewSet|review_set/.test(tools), 'MCP 工具面不动（本轮不暴露回看账，token 面零增长）');

// ============================================================
section('§2 纯函数真跑（marks/index.js 直接 require）');
const M = require(path.join(__dirname, '..', 'marks/index.js'));
ok(typeof M.mkReviewEntry === 'function' && typeof M.mkReviewSeen === 'function'
  && typeof M.mkReviewCount === 'function' && typeof M.mkReviewPrune === 'function',
  '四个回看账纯函数已导出（门禁/探针可直跑）');
ok(M.mkReviewEntry(['2026-11-19', 2]) && M.mkReviewEntry(['2026-11-19', 2])[1] === 2, '合法条目读回 [日, 次数]');
ok(M.mkReviewEntry(['bad', 3]) === null, '坏日期当没有（一本坏账不能拖垮排序）');
ok(M.mkReviewEntry('x') === null && M.mkReviewEntry(null) === null, '非数组当没有');
ok(M.mkReviewEntry(['2026-11-19'])[1] === 1, '次数缺失兜底 1');
ok(M.mkReviewEntry(['2026-11-19', -5])[1] === 1, '次数负数夹成 1');

const box1 = {};
const s1 = M.mkReviewSeen(box1, 'k1', '2026-11-19');
ok(s1.changed && s1.count === 1 && s1.date === '2026-11-19', '首次回看 → 今天 / 1 次');
const s2 = M.mkReviewSeen(box1, 'k1', '2026-11-19');
ok(s2.count === 2 && s2.date === '2026-11-19', '同一天重复看：只加次数，日期不漂');
const s3 = M.mkReviewSeen(box1, 'k1', '2026-11-20');
ok(s3.count === 3 && s3.date === '2026-11-20', '跨天回看：次数 +1、日期跟到今天');
ok(M.mkReviewSeen(box1, '', '2026-11-20').changed === false, '空 key 不记（不制造无意义写盘）');
ok(M.mkReviewSeen(box1, 'k2', 'bad').changed === false, '坏日期不记');
ok(M.mkReviewCount(box1) === 1, '条数只数合法条目');

const box2 = { a: ['2026-11-01', 1], b: ['2026-11-10', 1], c: ['2026-11-19', 1] };
const kept = M.mkReviewPrune(box2, 2);
ok(Object.keys(kept).length === 2 && kept.c && kept.b && !kept.a, '裁剪淘最旧（留最近回看的）');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-review-'));
const read0 = M.mkReadReview(tmpDir);
ok(Object.keys(read0.items).length === 0 && read0.unreadable === false, '没文件不是错误（空账本）');
ok(/\.glean-marks[\\/]review\.json$/.test(M.mkReviewFileOf('/lib')), '账本落点 = <lib>/.glean-marks/review.json');
const w1 = {};
M.mkReviewSeen(w1, 'k1', '2026-11-19');
M.mkWriteReview(tmpDir, w1, '2026-11-19');
const back = M.mkReadReview(tmpDir);
ok(back.items.k1 && back.items.k1[0] === '2026-11-19' && back.items.k1[1] === 1, '写→读 round trip 一致');
fs.writeFileSync(M.mkReviewFileOf(tmpDir), '{ not json', 'utf-8');
const broken = M.mkReadReview(tmpDir);
ok(Object.keys(broken.items).length === 0 && broken.unreadable === true, '坏 JSON 自愈但不假装没有（unreadable 如实上报）');
try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}

// ============================================================
section('§3 MR 纯函数真跑（vm：mrWeight 四因子 / 加权排序 / 回看史文案）');
ok(MR.length > 800, 'MR_PURE 区段在册（含回看账三函数）', 'len=' + MR.length);
ok(/function mrWeight\(/.test(MR) && /function mrWeightedOrder\(/.test(MR) && /function mrReviewText\(/.test(MR),
  'mrWeight / mrWeightedOrder / mrReviewText 都在纯函数区（可无 DOM 真跑）');
ok(/function mrRndFactory\(/.test(MR) && /mrRndFactory\(seed\)/.test(MR),
  '★ 随机源抽成 mrRndFactory（洗牌与加权排序共用一条确定性流，不抄第二份）');

function build(srcPure) {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(
    'var mkPad2=function(n){var s=String(n);return s.length>=2?s:"0"+s;};'
    + 'function mkDocLabel(d){return String((d&&d.title)||(d&&d.rel)||"");}\n'
    + srcPure
    + '\n;this.__mr={mrWeight,mrWeightedOrder,mrReviewText,mrDayDiff,mrRndFactory,mrShuffle};',
    ctx, { timeout: 8000 }
  );
  return ctx.__mr;
}
const mr = build(MR);
const today = '2026-11-19';

const neverSeen = { first: '2026-11-01', age: 18, rv: '', rc: 0 };
const seenOnce = { first: '2026-11-01', age: 18, rv: '2026-11-18', rc: 1 };
// 只差「有没有回看过」这一项（同年龄、次数都是 0）——否则次数降权会混进来，说不清是哪个因子在起作用
const seenToday = { first: '2026-11-01', age: 18, rv: today, rc: 0 };
ok(mr.mrWeight(neverSeen, today) > mr.mrWeight(seenToday, today),
  '★ 只差「看过没有」时：没回看过的更重（先保证都见过一次）',
  mr.mrWeight(neverSeen, today).toFixed(2) + ' > ' + mr.mrWeight(seenToday, today).toFixed(2));

const sameState = { first: '2026-11-18', age: 1, rv: '', rc: 0 };
ok(mr.mrWeight(neverSeen, today) > mr.mrWeight(sameState, today), '同状态越老权重越大（年龄因子生效）');

const heavy = { first: '2026-11-01', age: 18, rv: '2026-11-18', rc: 8 };
ok(mr.mrWeight(heavy, today) < mr.mrWeight(seenOnce, today),
  '★ 看过越多权重越低（Readwise「展示后重现概率显著降低」）',
  mr.mrWeight(heavy, today).toFixed(2) + ' < ' + mr.mrWeight(seenOnce, today).toFixed(2));

const longAgo = { first: '2026-11-01', age: 18, rv: '2026-09-01', rc: 2 };
const justNow = { first: '2026-11-01', age: 18, rv: '2026-11-18', rc: 2 };
ok(mr.mrWeight(longAgo, today) > mr.mrWeight(justNow, today), '距上次回看越久权重越大');

const unknownAge = { first: '', age: -1, rv: '', rc: 0 };
const thirty = { first: '', age: 30, rv: '', rc: 0 };
ok(Math.abs(mr.mrWeight(unknownAge, today) - mr.mrWeight(thirty, today)) < 1e-9,
  '账本里没有这条（age=-1）按 30 天算（不把未知当刚划的）');
ok(mr.mrWeight({}, today) > 0, '空对象也给出正权重（不返回 0，否则永远排最后）');

// 加权排序：确定性 + 全序不丢条目 + 大权重更容易靠前
const pool = [];
for (let i = 0; i < 12; i++) {
  pool.push({ id: i, first: '2026-01-01', age: 300, rv: '', rc: 0 });  // 老且没看过 = 高权重
}
pool.push({ id: 'fresh', first: '2026-11-18', age: 1, rv: '2026-11-18', rc: 9 }); // 刚看过多次 = 低权重
const o1 = mr.mrWeightedOrder(pool, 20261119, today);
const o2 = mr.mrWeightedOrder(pool, 20261119, today);
ok(o1.length === pool.length, '排序不丢条目（全序，← → 仍能翻完整个库）', 'n=' + o1.length);
ok(o1.map((x) => x.id).join(',') === o2.map((x) => x.id).join(','), '同种子同序（跨进程可复现，门禁可钉死）');
let lowFirst = 0;
for (let t = 1; t <= 20; t++) {
  if (mr.mrWeightedOrder(pool, t * 7919, today)[0].id === 'fresh') lowFirst++;
}
ok(lowFirst <= 4, '★ 低权重条目偶尔能排第一但明显更少（不是「永远那几条最老的」）', 'lowFirst=' + lowFirst + '/20');
let highTop3 = 0;
for (let t = 1; t <= 20; t++) {
  const head = mr.mrWeightedOrder(pool, t * 104729, today).slice(0, 3);
  if (head.every((x) => x.id !== 'fresh')) highTop3++;
}
ok(highTop3 >= 14, '高权重条目在头部占优（20 个种子里至少 14 次前 3 名没有低权重那条）', 'ok=' + highTop3 + '/20');

ok(/还没回看过/.test(mr.mrReviewText(neverSeen, today)), '回看史文案：没看过就说没看过');
const txt = mr.mrReviewText({ first: '2026-11-01', age: 18, rv: '2026-11-02', rc: 3 }, today);
ok(/回看过 3 次/.test(txt) && /上次 2026-11-02/.test(txt), '回看史文案：次数 + 上次日期', txt);
ok(mr.mrDayDiff('2026-11-01', '2026-11-19') === 18, 'mrDayDiff 18 天');
ok(mr.mrDayDiff('bad', '2026-11-19') === -1, 'mrDayDiff 非法输入 → -1（不假报 0 天）');

// ============================================================
section('§3b IPC 真跑（临时库：list → reviewSet → 落盘 → 回读 rv/rc → 自愈 → 拒绝）');
function handlersFor(libPath, single) {
  const handlers = {};
  M.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    activeLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    diag: () => {},
  });
  return handlers;
}
const LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3540_gate_'));
const DOC = path.join(LIB, 'a.md');
fs.writeFileSync(DOC, '==第一句划线==\n==第二句划线==\n', 'utf-8');
const H = handlersFor(LIB);
const RV_FILE = M.mkReviewFileOf(LIB);
{
  const d0 = H['marks:list'](null, {}).data;
  ok(d0.reviewTotal === 0 && d0.reviewUnreadable === false, '没回看过时 reviewTotal = 0（字段给全）');
  ok(d0.docs[0].marks[0].rv === '' && d0.docs[0].marks[0].rc === 0, '每条划线初值 rv="" / rc=0');
  ok(!fs.existsSync(RV_FILE), '首次打开前没有 review.json（不预建空文件）');

  const r = H['marks:reviewSet'](null, {
    items: [{ rel: 'a.md', quote: '第一句划线' }, ['a.md', '第二句划线'], ['a.md', ''], ['../escape.md', 'x']],
  });
  ok(r.ok && r.data.marked === 2 && r.data.dropped === 2,
    '批量上报：2 条记上、2 条非法被丢（空引文 / 越界路径）', JSON.stringify(r.data && { m: r.data.marked, d: r.data.dropped }));
  ok(fs.existsSync(RV_FILE), '★ 回看账落盘：<lib>/.glean-marks/review.json（随库走）');
  const j = JSON.parse(fs.readFileSync(RV_FILE, 'utf-8'));
  ok(j.v === 1 && j.items && j.items[M.mkLedgerKey('a.md', '第一句划线')],
    '文件结构 { v:1, items }，key = 账本同一把（同一条划线同一个人）');

  const d1 = H['marks:list'](null, {}).data;
  ok(d1.reviewTotal === 2, '列表回读：回看过 2 条', 'n=' + d1.reviewTotal);
  const m0 = d1.docs[0].marks[0];
  ok(m0.rc === 1 && /^\d{4}-\d{2}-\d{2}$/.test(m0.rv), '每条划线带回 rc / rv（漫游权重直接用）', m0.rv + '/' + m0.rc);

  // 再来一轮 → 次数 +1（「看过几次」是跨会话累积，不是每次重扫就清）
  H['marks:reviewSet'](null, { items: [{ rel: 'a.md', quote: '第一句划线' }] });
  const d2 = H['marks:list'](null, {}).data;
  ok(d2.docs[0].marks[0].rc === 2, '第二次回看 → rc = 2');

  // 正文删掉一条划线 → 回看账仍留着（账是历史，不是快照）
  fs.writeFileSync(DOC, '==第一句划线==\n第二句划线（不再高亮）\n', 'utf-8');
  const d3 = H['marks:list'](null, {}).data;
  ok(d3.reviewTotal === 2, '★ 划线删了账不清零（回看史不是书单快照）', 'n=' + d3.reviewTotal);

  // 坏文件 → 自愈但不假装没有
  fs.writeFileSync(RV_FILE, '{ broken', 'utf-8');
  const d4 = H['marks:list'](null, {}).data;
  ok(d4.reviewUnreadable === true && d4.reviewTotal === 0, '★ 坏 JSON 如实上报（reviewUnreadable），不拖垮划线列表');
  ok(Array.isArray(d4.docs) && d4.docs.length > 0, '坏回看账不影响列表本体');

  // 拒绝路径：单文件库 / 无库
  const HS = handlersFor(LIB, true);
  const s1r = HS['marks:reviewSet'](null, { items: [] });
  ok(s1r.ok === false && /单文件库/.test(s1r.message), '单文件库拒绝记账（与批注/收藏同一条边界）');
  const HN = (() => {
    const h = {};
    M.register({ handle: (n, f) => { h[n] = f; } }, { findLib: () => null, activeLib: () => null, diag: () => {} });
    return h;
  })();
  ok(HN['marks:reviewSet'](null, { items: [] }).ok === false, '没有库时拒绝（不假装记上了）');
  const empty = H['marks:reviewSet'](null, { items: [] });
  ok(empty.ok === true && empty.data.marked === 0, '空批次不写盘也不报错');
}
try { fs.rmSync(LIB, { recursive: true, force: true }); } catch (_) {}

// ============================================================
section('§4 接线与契约（账记在哪、谁去记、记完界面看得见）');
ok(/marksReviewSet\(\{ libraryId: mrState\.libId \|\| activeLibId, items: batch \}\)/.test(SECT),
  '漫游用 marksReviewSet 上报（走新通道，不借批注/收藏的通道）');
ok(/if \(mrState\.pending\[i\]\.k === k\) return;/.test(SECT),
  '★ pending 按 key 去重（一次会话里来回翻只记一次，「次数」= 几次会话看到过）');
ok(/mrState\.pending\.length >= 5\) mrFlushSeen\(\)/.test(SECT), '攒 5 条批量上报（不是每点一次就写盘）');
ok(/mrFlushSeen\(\);/.test(SECT.replace(/function mrFlushSeen[\s\S]*?\n\}/, '')) &&
  /mrState\.host = null;[\s\S]{0,120}mrFlushSeen\(\)/.test(SECT),
  '★ 关面板时落账（不落盘就白看了）');
ok(/pending = batch\.concat\(mrState\.pending\)\.slice\(0, 200\)/.test(SECT),
  '写失败把条目放回队首重试（不静默丢账）');
ok(/mrMarkSeen\(it\)/.test(SECT), '卡片渲染时才算「回看过」（只记录，不改卡片上的数字）');
ok(/rvLine\.className = 'mr-rv'/.test(SECT) && /mrReviewText\(it, mrTodayYmd\(\)\)/.test(SECT),
  '漫游卡片显示回看史一行');
ok(/rv: m\.rv \|\| '', rc: Math\.max\(0, Math\.round\(Number\(m\.rc\) \|\| 0\)\)/.test(MR),
  'mrCollectItems 把 rv/rc 带进卡片（不重新读一遍库）');
ok(/rvs\.className = 'mk-rv'/.test(ren) && /'看过 ' \+ mark\.rc \+ ' 次'/.test(ren),
  '划线列表行内显示「看过 N 次」（账在列表里也看得见）');
ok(/data\.reviewTotal \|\| 0\), '回看过'/.test(ren), '面板 KPI 增「回看过」');
ok(/按「多久没看 \+ 看过几次」加权排序/.test(SECT), '面板 hint 把新排序规则写明（口径不藏着）');

// 契约：只写 review.json、绝不写正文
ok((marksJs.match(/fs\.writeFileSync/g) || []).length === 9,
  '★ marks 模块写点 9 处（ledger/notes/threads/review 各 tmp+兜底 8 处 + v3.73 键迁移的库外备份 1 处）——绝不动正文');
ok(/path\.join\(String\(libPath \|\| ''\), '\.glean-marks', 'review\.json'\)/.test(marksJs),
  '回看账只落 <lib>/.glean-marks/review.json（随库 git 同步，跨设备可带走）');
ok(!/writeFileSync\([^)]*lib\.path/.test(marksJs), '没有任何一处把正文写回磁盘（回看账不是写回）');
ok(/reviewTotal: mkReviewCount\(review\)/.test(marksJs) && /reviewUnreadable: !!reviewRead\.unreadable/.test(marksJs),
  'marks:list 出参带 reviewTotal / reviewUnreadable（坏文件如实上报）');

// ============================================================
section('§5 样式（回看史一行 + 行内徽章，走 token）');
ok(CSSSEC.length > 200 && /\.mr-rv\b/.test(CSSSEC) && /\.mk-rv\b/.test(CSSSEC),
  'v3.54 样式段在册（.mr-rv / .mk-rv）', 'len=' + CSSSEC.length);
ok(!/#[0-9a-fA-F]{3,8}\b/.test(CSSSEC), '零字面色值（18 主题自动跟随）');
ok(!/rgba?\(/.test(CSSSEC), '零 rgba 字面（同一条纪律）');

// ============================================================
section('§6 hasTeeth（变异 MR_PURE 源码重新求值真跑）');
function mutate(pairs) {
  let s = MR;
  for (const [a, b] of pairs) {
    if (!s.includes(a)) return null;
    s = s.split(a).join(b);
  }
  return s;
}
function teeth(label, pairs, probe) {
  const src = mutate(pairs);
  if (!src) { ok(false, label + '（变异锚点找不到 = 牙咬空）'); return; }
  let pristine = false, mutated = false;
  try { pristine = probe(build(MR)); } catch (_) { pristine = false; }
  try { mutated = probe(build(src)); } catch (_) { mutated = false; }
  ok(pristine && !mutated, '有牙自证：' + label, 'pristine=' + pristine + ' mutated=' + mutated);
}

// 牙1：未回看优先的 1.8 倍加成被拿掉
teeth('牙1 未回看优先加成（去掉后「没看过的更重」不成立）',
  [['if (since < 0) w *= 1.8;', 'if (since < 0) w *= 1.0;']],
  (x) => x.mrWeight(neverSeen, today) > x.mrWeight(seenToday, today));

// 牙2：次数降权被拿掉
teeth('牙2 次数降权（去掉后「看过 8 次更轻」不成立）',
  [['w /= 1 + Math.min(rc, 10) * 0.35;', 'w /= 1;']],
  (x) => x.mrWeight(heavy, today) < x.mrWeight(seenOnce, today));

// 牙3：加权排序方向翻转（降序 → 升序）
teeth('牙3 加权排序方向（翻转后高权重跑到尾部）',
  [['if (y.k !== x.k) return y.k - x.k;', 'if (y.k !== x.k) return x.k - y.k;']],
  (x) => {
    let hit = 0;
    for (let t = 1; t <= 20; t++) {
      const head = x.mrWeightedOrder(pool, t * 104729, today).slice(0, 3);
      if (head.every((y) => y.id !== 'fresh')) hit++;
    }
    return hit >= 14;
  });

// 牙4：mrDayDiff 恒 0（「距上次回看越久越重」失效）
teeth('牙4 天数差（恒 0 后「隔得久更重」不成立）',
  [['return Math.round((db.getTime() - da.getTime()) / 86400000);', 'return 0;']],
  (x) => x.mrWeight(longAgo, today) > x.mrWeight(justNow, today));

// 牙5：未知年龄兜底从 30 天变 0（新库被当成刚划的 → 权重垫底）
teeth('牙5 未知年龄兜底（改成 0 后「按 30 天算」不成立）',
  [['if (!isFinite(age) || age < 0) age = 30;', 'if (!isFinite(age) || age < 0) age = 0;']],
  (x) => Math.abs(x.mrWeight(unknownAge, today) - x.mrWeight(thirty, today)) < 1e-9);

// ============================================================
console.log('\n----------------------------------------');
if (fail === 0) console.log('\u2713 全部通过 ' + pass + '/' + pass);
else {
  console.log('\u2717 失败 ' + pass + '/' + (pass + fail));
  console.log('失败项：');
  fails.forEach((f) => console.log(' - ' + f));
}
process.exit(fail === 0 ? 0 : 1);
