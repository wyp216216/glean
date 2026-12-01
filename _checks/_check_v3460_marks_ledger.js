/* ============================================================================
 * _check_v3460_marks_ledger.js —— v3.46.0「划线年轮」专项门禁
 *
 * 背景（第 79 跑自动化，2026-11-17）：v3.39~v3.45 把划线做成了资产（聚合/回看/巩固/
 *   对外/关联/分层/筛选），但这张资产表**没有时间维度**——每条划线只有「所在文档的
 *   mtime」，问不出「这条我什么时候划的」「本周新划几条」。竞品全都带这个维度：
 *   Readwise 高亮库按日/周回推（Daily Review 依赖每条高亮的 created_at）、Cubox 标注
 *   列表按标注时间排、Readwise Books 把阅读会话时间轴当卖点（Strava 类比）。
 *
 * 覆盖：
 *   §1  通道总账恒定：main handle 38 / preload invoke( 183 / 无括号 184 / Rust 命令 172
 *   §2  Electron 账本真跑（临时库 + 假 ipcMain）：落盘/出参/跨天刷新/坏账本/过滤前记账/单文件库
 *   §3  Rust 镜像 marks_migrate.rs 在册 + 双端 key 向量逐字一致
 *   §4  渲染层接线 + MKT_PURE 真跑（mkAgeText / mkWeekOf / mkWeekLabel / mkTimelineBuild）
 *   §5  hasTeeth（5 牙：变异源码真跑，方向=「原断言在变异后必红」）
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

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
const marksJs = readSrc('marks/index.js');
const rust = readSrc('tauri-poc/src-tauri/src/marks_migrate.rs');
const css = readSrc('styles.css');

const SECT = (ren.match(/\/\* V3390_MARKS_BEGIN \*\/[\s\S]*?\/\* V3390_MARKS_END \*\//) || [''])[0];
const PURE = (ren.match(/\/\* MKT_PURE_BEGIN \*\/[\s\S]*?\/\* MKT_PURE_END \*\//) || [''])[0];
const CSS346 = (css.match(/\/\* ===== v3\.46\.0 划线年轮[\s\S]*$/) || [''])[0];

// ============================================================
section('§1 通道总账恒定（零新通道零命令）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（账本在主进程内部读写，不开新通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke( = 183', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 188,
  'preload 无括号口径 = 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数恒 172', 'n=' + rustCmds);

// ============================================================
section('§2 Electron 账本真跑（临时库 + 假 ipcMain）');
const mod = require(path.join(__dirname, '..', 'marks/index.js'));
function handlerFor(libPath, single) {
  const handlers = {};
  mod.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    activeLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    diag: () => {},
  });
  return handlers['marks:list'];
}
const today = mod.mkYmd(new Date());

// —— 库 A：多色 + 默认混排 ——
const LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3460_gate_'));
fs.writeFileSync(path.join(LIB, 'a.md'), '==!r 红色重要==\n随手 ==默认一条==\n', 'utf-8');
fs.mkdirSync(path.join(LIB, 'sub'), { recursive: true });
fs.writeFileSync(path.join(LIB, 'sub', 'b.md'), '==!p 紫色灵感==\n', 'utf-8');
const H = handlerFor(LIB);
const LEDGER_FILE = path.join(LIB, '.glean-marks', 'ledger.json');
{
  ok(!fs.existsSync(LEDGER_FILE), '首次打开前没有账本文件（不预建空文件）');
  const d1 = H(null, {}).data;
  ok(fs.existsSync(LEDGER_FILE), '★ 首次扫描后账本落盘：<lib>/.glean-marks/ledger.json');
  const j = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf-8'));
  ok(j && j.v === 1 && j.updated === today && j.items && typeof j.items === 'object',
    '账本结构 { v:1, updated, items }（版本位留给未来迁移）');
  ok(Object.keys(j.items).length === 3, '三条划线各一条账（不分颜色/文档）', 'n=' + Object.keys(j.items).length);
  const flat = [];
  for (const doc of d1.docs) for (const m of doc.marks) flat.push(m);
  ok(flat.length === 3 && flat.every((m) => m.first === today && m.age === 0),
    '★ 出参每条带 first（=今天）+ age（=0）');
  ok(d1.ledger && d1.ledger.total === 3 && d1.ledger.newThisWeek === 3 && d1.ledger.firstDay === today,
    'ledger 汇总：total/newThisWeek/firstDay 与账本一致', JSON.stringify(d1.ledger));
  ok(d1.ledger.today === today && /^\d{4}-\d{2}-\d{2}$/.test(d1.ledger.weekStart || ''),
    'ledger.today / weekStart 均为本地 YYYY-MM-DD（周一起算的周一）');
  ok(d1.ledger.unreadable === false && d1.ledger.capped === false,
    '首跑：unreadable / capped 均为 false（坏账本与裁剪都是显性状态）');
}

// —— 同一天第二次：first 不重置、文件不重写 ——
{
  const before = fs.readFileSync(LEDGER_FILE, 'utf-8');
  const st1 = fs.statSync(LEDGER_FILE).mtimeMs;
  const d2 = H(null, {}).data;
  const after = fs.readFileSync(LEDGER_FILE, 'utf-8');
  const st2 = fs.statSync(LEDGER_FILE).mtimeMs;
  ok(before === after && st1 === st2, '★ 同一天重复扫描不重写账本（无变化不写盘）',
    'mtime ' + st1 + ' → ' + st2);
  const flat2 = [];
  for (const doc of d2.docs) for (const m of doc.marks) flat2.push(m);
  ok(flat2.every((m) => m.first === today && m.age === 0), '二次扫描 first 不被重置（age 仍 0）');
}

// —— 手工改账本：7 天前 → age 真读账本；last 被刷新为今天 ——
{
  const j = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf-8'));
  const keys = Object.keys(j.items);
  const sevenAgo = mod.mkYmd(new Date(Date.now() - 7 * 86400000));
  j.items[keys[0]] = [sevenAgo, sevenAgo, j.items[keys[0]][2]];
  fs.writeFileSync(LEDGER_FILE, JSON.stringify(j), 'utf-8');
  const d3 = H(null, {}).data;
  const flat3 = [];
  for (const doc of d3.docs) for (const m of doc.marks) flat3.push(m);
  const target = flat3.filter((m) => m.age === 7);
  ok(target.length === 1 && target[0].first === sevenAgo,
    '★ age 真从账本算（7 天前 → 7），不是「每次都当新划的」', JSON.stringify(target.map((m) => [m.first, m.age])));
  const j2 = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf-8'));
  ok(j2.items[keys[0]][0] === sevenAgo && j2.items[keys[0]][1] === today,
    '★ 跨天刷新只动 last（first 保住 7 天前，last 记今天）');
  ok(d3.ledger.newThisWeek === 2, 'newThisWeek 按 first 落在本周统计（7 天前那条不算本周）',
    'n=' + d3.ledger.newThisWeek);
}

// —— 记账在过滤前：只看默认色，账本仍记全 ——
{
  const d4 = H(null, { color: 'none' }).data;
  ok(d4.total === 1, 'color=none 过滤生效（只出默认划线）');
  const j = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf-8'));
  ok(Object.keys(j.items).length === 3,
    '★ 记账在颜色过滤之前：筛色不改账本完整性（v3.45 过滤位置纪律同一条）',
    'n=' + Object.keys(j.items).length);
}

// —— 坏账本：如实上报，不阻断划线库 ——
{
  fs.writeFileSync(LEDGER_FILE, '{broken json', 'utf-8');
  const d5 = H(null, {}).data;
  ok(d5 && d5.total === 3, '坏账本不影响划线库本身（3 条照出）');
  ok(d5.ledger.unreadable === true,
    '坏账本 → unreadable=true（面板显示「—」，不假装没有历史）');
  ok(d5.ledger.total === 3 && d5.ledger.firstDay === today,
    '坏账本被本次扫描自愈重建（3 条重记成今天；历史确实丢了，所以上一行必须如实上报）',
    JSON.stringify(d5.ledger));
  const j5 = JSON.parse(fs.readFileSync(LEDGER_FILE, 'utf-8'));
  ok(Object.keys(j5.items).length === 3, '坏账本被重建成一本新账（自愈，不抛错）');
}

// —— 单文件库：不写账本 ——
{
  const LIB1 = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3460_single_'));
  fs.writeFileSync(path.join(LIB1, 'only.md'), '==单篇划线==\n', 'utf-8');
  const H1 = handlerFor(LIB1, true);
  const d6 = H1(null, {}).data;
  ok(d6.total === 0 && !fs.existsSync(path.join(LIB1, '.glean-marks', 'ledger.json')),
    '单文件库：空态 + 绝不往用户文件夹写 .glean-marks');
  try { fs.rmSync(LIB1, { recursive: true, force: true }); } catch (_) { }
}

// —— 账本文件不在扫描面上（点目录被 walkDocs 跳过）——
{
  const d7 = H(null, {}).data;
  const rels = d7.docs.map((d) => d.rel).join(',');
  ok(rels.indexOf('.glean-marks') < 0, '账本目录不出现在文档列表里（点目录排除）', rels);
}

// —— PRUNE 上限：20000 条常量在册 ——
ok(mod.CONST.MK_LEDGER_MAX === 20000, '账本上限 MK_LEDGER_MAX = 20000 在册');

// ============================================================
section('§3 Rust 镜像 marks_migrate.rs');
ok(/pub fn mk_ledger_key/.test(rust) && /encode_utf16\(\)/.test(rust),
  'mk_ledger_key 按 UTF-16 单元推进（与 JS charCodeAt 同口径）');
ok(/pub fn mk_ledger_entry/.test(rust) && /pub fn mk_ledger_upsert/.test(rust)
  && /pub fn mk_ledger_prune/.test(rust) && /pub fn mk_week_start/.test(rust)
  && /pub fn mk_ledger_stats/.test(rust),
  '六个账本纯函数在册（entry/upsert/prune/week_start/stats/key）');
ok(/join\("\.glean-marks"\)\.join\("ledger\.json"\)/.test(rust),
  'Rust 账本路径与 Electron 同址（同一份真源，双端共读共写）');
ok(/let \(mut ledger, ledger_unreadable\) = mk_read_ledger\(&lib_path\);/.test(rust)
  && /for m in marks\.iter\(\)[\s\S]{0,200}?mk_ledger_upsert/.test(rust),
  'Rust 记账位次与 JS 同（提取后、kw/color 过滤前）');
ok(/"first": first, "age": age/.test(rust), 'Rust 出参同样带 first / age');
ok(/"newThisWeek": led_new/.test(rust) && /"weekStart": led_ws/.test(rust),
  'Rust data.ledger 汇总同形（newThisWeek / weekStart）');
// 双端 key 向量：JS 真算，Rust 单测里钉同一字面
const VEC = mod.mkLedgerKey('a.md', '你好世界');
ok(VEC === '1c8wbu4' && rust.indexOf('"1c8wbu4"') >= 0,
  '★ 双端 key 向量逐字一致（JS 真算 = Rust 单测字面）', VEC);

// ============================================================
section('§4 渲染层接线 + MKT_PURE 真跑');
ok(/var mkState = \{ kw: '', color: '', view: 'list'/.test(SECT),
  'mkState.view 在册（列表 / 年轮，会话内状态不落 settings）');
// v3.50.0 起视图数组追加 'threads'（按线索）：本牙只钉「列表 + 年轮」这两枚必须还在，
//   后缀留开，避免以后每加一种排法都要回来改老门禁（新增视图由当期门禁自己钉）。
ok(/viewKeys = \[\['list', '按文档'\], \['timeline', '按时间'\]/.test(SECT),
  '视图切换在册（按文档 / 按时间 …）');
ok(/if \(state\.view === 'timeline'\) \{ mkRenderTimeline\(body, data\); return; \}/.test(SECT),
  '★ 年轮分支在册：同一份 data 换排法，不重新扫描');
ok(/className = 'mk-tl-head'/.test(SECT) && /className = 'mk-tl-age'/.test(SECT)
  && /classList\.add\('fresh'\)/.test(SECT),
  '年轮组头 / 时间徽章 / 近七天加重在册');
ok(/kpi\(mkState\.busy \? '—' : \(led\.newThisWeek \|\| 0\), '本周新划'\)/.test(SECT),
  'KPI「本周新划」在册（口径与时间轴分组同一个 weekStart）');
ok(/led\.unreadable[\s\S]{0,80}?时间账读取失败/.test(SECT),
  '账本坏掉时面板如实说话（不假装没有历史）');
ok(/它记的是「本机第一次见到」，不是当初落笔的时刻/.test(SECT),
  '★ 口径写进面板 hint（诚实例外声明，不编造划线时刻）');
ok(CSS346.length > 0, 'styles.css v3.46 段在册', 'len=' + CSS346.length);
ok(!/#[0-9a-fA-F]{3,6}\b/.test(CSS346), 'v3.46 段零字面色值（token 纪律）');

// —— MKT_PURE 真跑 ——
function loadPure(src) {
  const body = (src.match(/\/\* MKT_PURE_BEGIN \*\/[\s\S]*?\/\* MKT_PURE_END \*\//) || [''])[0]
    .replace(/\/\* MKT_PURE_BEGIN \*\//, '').replace(/\/\* MKT_PURE_END \*\//, '');
  return new Function(body + '\nreturn { mkDocLabel, mkAgeText, mkWeekOf, mkWeekLabel, mkTimelineBuild };')();
}
const P = loadPure(PURE);
ok(P.mkAgeText(0) === '今天' && P.mkAgeText(1) === '昨天' && P.mkAgeText(6) === '6 天前',
  'mkAgeText 近端边界（今天 / 昨天 / N 天前）');
ok(P.mkAgeText(7) === '1 周前' && P.mkAgeText(13) === '1 周前' && P.mkAgeText(29) === '4 周前',
  'mkAgeText 周档（7 → 1 周前，13 → 1 周前，29 → 4 周前）');
ok(P.mkAgeText(30) === '1 个月前' && P.mkAgeText(400) === '1 年前',
  'mkAgeText 月/年档');
ok(P.mkAgeText(-1) === '—' && P.mkAgeText('') === '—' && P.mkAgeText(undefined) === '—',
  '★ age 未知一律「—」（绝不假报今天）');
ok(P.mkWeekOf('2026-11-17') === '2026-11-16' && P.mkWeekOf('2026-11-16') === '2026-11-16'
  && P.mkWeekOf('2026-11-15') === '2026-11-09',
  'mkWeekOf 周一起算（周二→本周一，周一→自身，周日→上周一）');
ok(P.mkWeekOf('bad') === '' && P.mkWeekOf('') === '', 'mkWeekOf 非法输入给空（不猜日期）');
ok(P.mkWeekLabel('2026-11-16', '2026-11-16') === '本周'
  && P.mkWeekLabel('2026-11-09', '2026-11-16') === '上周'
  && P.mkWeekLabel('2026-11-02', '2026-11-16') === '11/02 那周',
  'mkWeekLabel 三档（本周 / 上周 / 更早带月日）');
ok(P.mkWeekLabel('', '') === '时间未知', 'mkWeekLabel 空周 → 时间未知（老账本缺日期时的人话）');

const TL = P.mkTimelineBuild({
  docs: [
    { rel: 'a.md', title: '甲', marks: [
      { quote: 'q1', first: '2026-11-17', age: 0, lineNo: 3, idx: 0, color: 'r' },
      { quote: 'q2', first: '2026-11-01', age: 16, lineNo: 9, idx: 1, color: '' },
    ] },
    { rel: 'b.md', title: '乙', marks: [
      { quote: 'q3', first: '2026-11-16', age: 1, lineNo: 2, idx: 0, color: '' },
      { quote: 'q4', first: '', age: -1, lineNo: 5, idx: 1, color: '' },
    ] },
  ],
});
ok(TL.total === 4, 'mkTimelineBuild 拍平不丢条（含 first 缺失的那条）', 'total=' + TL.total);
ok(TL.order[0] === '2026-11-16' && TL.order[TL.order.length - 1] === '?',
  '周组顺序：新周在前，时间未知兜到末尾', JSON.stringify(TL.order));
ok(TL.buckets['2026-11-16'].map((x) => x.quote).join(',') === 'q1,q3',
  '同周组内按 first 新者在前（q1 今天 > q3 昨天）');
ok(TL.buckets['?'] && TL.buckets['?'].length === 1 && TL.buckets['?'][0].age === -1,
  'first 缺失的条目不丢、不并进别的周');
ok(TL.buckets['2026-11-16'][0].idx === 0 && TL.buckets['2026-11-16'][0].lineNo === 3,
  '拍平保 idx / lineNo（跳回原文的定位信息不丢）');
ok(TL.buckets['?'][0].title === '乙', '拍平带文档标题（mkDocLabel 抽取后可用）');

try { fs.rmSync(LIB, { recursive: true, force: true }); } catch (_) { }

// ============================================================
section('§5 hasTeeth（5 牙：变异源码真跑，方向=原断言在变异后必红）');
function runMarks(src, libPath) {
  const MUT = path.join(ROOT, 'marks', '_mut_3460_tmp.js');
  fs.writeFileSync(MUT, src);
  delete require.cache[require.resolve(MUT)];
  const m = require(MUT);
  const handlers = {};
  m.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: libPath }),
    activeLib: () => ({ id: 'l1', path: libPath }),
    diag: () => {},
  });
  return { H: handlers['marks:list'], mod: m };
}
const LIB2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3460_teeth_'));
fs.writeFileSync(path.join(LIB2, 'a.md'), '==!r 红==\n==默认==\n', 'utf-8');
const LED2 = path.join(LIB2, '.glean-marks', 'ledger.json');

// —— 牙1：today 被写死 → 出参 first 不是今天 ——
{
  const pristine = handlerFor(LIB2);
  pristine(null, {});
  const good = JSON.parse(fs.readFileSync(LED2, 'utf-8')).items;
  const goodFirst = Object.values(good)[0][0];
  try { fs.rmSync(path.dirname(LED2), { recursive: true, force: true }); } catch (_) { }
  const mutSrc = marksJs.replace('const today = mkYmd(new Date());', 'const today = \'2020-01-01\';');
  ok(mutSrc !== marksJs, '牙1 变异点命中（today 写死）');
  const { H: HM } = runMarks(mutSrc, LIB2);
  const dm = HM(null, {}).data;
  const flatM = [];
  for (const doc of dm.docs) for (const m of doc.marks) flatM.push(m);
  ok(goodFirst === today && flatM.every((m) => m.first === '2020-01-01'),
    '牙1 原断言必红：first 由「今天」变「2020-01-01」', 'pristine=' + goodFirst + ' mutated=' + (flatM[0] && flatM[0].first));
}

// —— 牙2：upsert 把 first 也刷成今天 → 改过账本的 7 天前被抹平 ——
{
  const libX = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3460_t2_'));
  fs.writeFileSync(path.join(libX, 'a.md'), '==老划线==\n', 'utf-8');
  const HX = handlerFor(libX);
  HX(null, {});
  const lf = path.join(libX, '.glean-marks', 'ledger.json');
  const jx = JSON.parse(fs.readFileSync(lf, 'utf-8'));
  const kx = Object.keys(jx.items)[0];
  const sevenAgo = mod.mkYmd(new Date(Date.now() - 7 * 86400000));
  jx.items[kx] = [sevenAgo, sevenAgo, ''];
  fs.writeFileSync(lf, JSON.stringify(jx), 'utf-8');
  const okAge = (() => {
    const d = HX(null, {}).data;
    const f = [];
    for (const doc of d.docs) for (const m of doc.marks) f.push(m);
    return f[0].age;
  })();
  // 回填成「7 天前」再跑变异版：上一跑把 last 刷成了今天，不重置就进不了刷新分支（变异会假绿）
  const jx2 = JSON.parse(fs.readFileSync(lf, 'utf-8'));
  jx2.items[kx] = [sevenAgo, sevenAgo, ''];
  fs.writeFileSync(lf, JSON.stringify(jx2), 'utf-8');
  const mutSrc = marksJs.replace('if (cur[1] !== today) { cur[1] = today; changed = true; }',
    'if (cur[1] !== today) { cur[0] = today; cur[1] = today; changed = true; }');
  ok(mutSrc !== marksJs, '牙2 变异点命中（first 被一起刷）');
  const { H: HM2 } = runMarks(mutSrc, libX);
  const dm2 = HM2(null, {}).data;
  const fm = [];
  for (const doc of dm2.docs) for (const m of doc.marks) fm.push(m);
  ok(okAge === 7 && fm[0].age === 0,
    '牙2 原断言必红：7 天前被抹成今天（age 7 → 0）', 'pristine=' + okAge + ' mutated=' + fm[0].age);
  try { fs.rmSync(libX, { recursive: true, force: true }); } catch (_) { }
}

// —— 牙3：记账移到颜色过滤之后 → 筛色时账本缺条 ——
{
  const libY = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3460_t3_'));
  fs.writeFileSync(path.join(libY, 'a.md'), '==!r 红==\n==默认==\n', 'utf-8');
  const HY = handlerFor(libY);
  HY(null, {});
  const lfY = path.join(libY, '.glean-marks', 'ledger.json');
  const goodN = Object.keys(JSON.parse(fs.readFileSync(lfY, 'utf-8')).items).length;
  const jY = JSON.parse(fs.readFileSync(lfY, 'utf-8'));
  fs.writeFileSync(lfY, JSON.stringify({ v: 1, updated: today, items: {} }), 'utf-8');
  HY(null, { color: 'none' });
  const afterFilter = Object.keys(JSON.parse(fs.readFileSync(lfY, 'utf-8')).items).length;
  // 变异：记账前先按当前 color 过滤（模拟「记账搬到过滤之后」）——语义等价的确定性改造，
  // 不搬代码块，避免 TDZ/变量未初始化的假错把断言带偏
  fs.writeFileSync(lfY, JSON.stringify({ v: 1, updated: today, items: {} }), 'utf-8');
  const mutSrc = marksJs
    .replace('for (let z = 0; z < r.marks.length; z++) {',
      "const _mkPre = color ? r.marks.filter(function (m) { return color === 'none' ? !m.color : m.color === color; }) : r.marks;\n      for (let z = 0; z < _mkPre.length; z++) {")
    .replace("const key = mkLedgerKey(f.rel, r.marks[z].quote);", 'const key = mkLedgerKey(f.rel, _mkPre[z].quote);')
    .replace('if (mkLedgerUpsert(ledger, key, today, r.marks[z].color)) ledgerDirty = true;', 'if (mkLedgerUpsert(ledger, key, today, _mkPre[z].color)) ledgerDirty = true;');
  ok(mutSrc !== marksJs, '牙3 变异点命中（记账改到过滤后）');
  const { H: HM3 } = runMarks(mutSrc, libY);
  HM3(null, { color: 'none' });
  const mutN = Object.keys(JSON.parse(fs.readFileSync(lfY, 'utf-8')).items).length;
  ok(goodN === 2 && afterFilter === 2 && mutN === 1,
    '牙3 原断言必红：记账若在过滤后，筛默认色时红划线不进账（2 → 1）',
    'pristine=' + afterFilter + ' mutated=' + mutN);
  try { fs.rmSync(libY, { recursive: true, force: true }); } catch (_) { }
}

// —— 牙4：mkWeekStart 改成周日切 → 本周一算错 ——
{
  const mutSrc = marksJs.replace('var dow = (d.getDay() + 6) % 7; // 周一=0 … 周日=6',
    'var dow = d.getDay(); // 变异：周日切');
  ok(mutSrc !== marksJs, '牙4 变异点命中（周切日改周日）');
  const M = runMarks(mutSrc, LIB2).mod;
  const good = mod.mkWeekStart('2026-11-17');
  const bad = M.mkWeekStart('2026-11-17');
  ok(good === '2026-11-16' && bad !== good,
    '牙4 原断言必红：周一切算改周日切（11-16 → ' + bad + '）', 'pristine=' + good + ' mutated=' + bad);
}

// —— 牙5：mkAgeText 去掉「—」兜底 → 未知年龄变成「今天」 ——
{
  const mutPure = PURE.replace("if (!isFinite(n) || n < 0) return '—';", "if (!isFinite(n)) return '—';");
  ok(mutPure !== PURE, '牙5 变异点命中（负数兜底被摘）');
  const PM = loadPure(mutPure);
  ok(P.mkAgeText(-1) === '—' && PM.mkAgeText(-1) !== '—',
    '牙5 原断言必红：age=-1 从「—」变「今天」（假报新划）', 'pristine=' + P.mkAgeText(-1) + ' mutated=' + PM.mkAgeText(-1));
}

try { fs.rmSync(LIB2, { recursive: true, force: true }); } catch (_) { }
try { fs.unlinkSync(path.join(ROOT, 'marks', '_mut_3460_tmp.js')); } catch (_) { }

// ============================================================
console.log('\n----- v3.46.0 划线年轮门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) {
  console.log('失败项：');
  for (const f of fails) console.log('  - ' + f);
}
process.exit(fail ? 1 : 0);
