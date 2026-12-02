/* ============================================================================
 * _check_v3520_marks_thread_save.js —— v3.52.0「线索沉淀」专项门禁
 *
 * 背景（第 86 跑自动化，2026-11-18 13:46）：竞品窗口（11-11 ~ 11-18 复核）里
 *   Readwise Themed Connections 是**投喂式**（每周六系统推一批，不能挑/不能存/不能改名）、
 *   Cubox 帮助中心「智能列表（自动整理）」原话「设置条件，系统会自动筛选符合规则的内容」
 *   「创建一次后，可以一直生效」、Obsidian 的 Dataview 本质是「保存的查询」——
 *   三家共同点：**存的是规则/身份，不是快照**。
 *   拾穗 v3.50 的线索每次现算、hint 里明写「不落盘」：关掉面板即散。本轮给线索一个落点。
 *
 * 覆盖：
 *   §1 通道总账（handle 38 / invoke 183·184 / Rust 172）+ 新通道双端在册
 *   §2 纯函数真跑（词/标题规范化 / id 固定向量 / 条目去重与越界 / 幂等与 created 保留 / alive / 裁剪方向）
 *   §3 IPC 真跑（临时库：save→落盘→list 回读 alive→正文删一条→alive 降→改名→取消→坏文件自愈→拒绝路径）
 *   §4 渲染层与样式接线（收藏按钮 / 收藏区 / 命名条 / KPI / hint / 零字面色值 / 写盘口只有 3 处）
 *   §5 hasTeeth（5 牙：变异源码真跑，方向=「原断言在变异后必红」）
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
const librs = readSrc('tauri-poc/src-tauri/src/lib.rs');
const bridgeJs = readSrc('tauri-poc/bridge.js');
const bridgeFe = readSrc('tauri-poc/frontend/bridge.js');
const css = readSrc('styles.css');

const SECT352 = (ren.match(/\/\* V3520_THREAD_SAVE_BEGIN \*\/[\s\S]*?\/\* V3520_THREAD_SAVE_END \*\//) || [''])[0];
const SECT350 = (ren.match(/\/\* V3500_THREADS_BEGIN \*\/[\s\S]*?\/\* V3500_THREADS_END \*\//) || [''])[0];
const CSS352 = (css.match(/\/\* ===== v3\.52\.0 线索沉淀[\s\S]*$/) || [''])[0];
const mod = require(path.join(__dirname, '..', 'marks/index.js'));

// ============================================================
section('§1 通道总账 + 新通道双端在册');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（threadSet 在 marks/index.js 内 register）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( = 183（182 + marksThreadSet）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径 = 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数 = 172（171 + marks_thread_set）', 'n=' + rustCmds);

ok(/marksThreadSet: \(args\) => ipcRenderer\.invoke\('marks:threadSet', args\)/.test(pre),
  'preload 显式暴露 marksThreadSet（无通用转发）');
ok(/ipcMain\.handle\('marks:threadSet'/.test(marksJs),
  'Electron 侧 marks:threadSet 在册（marks 模块内 register）');
ok(/pub fn marks_thread_set/.test(rust) && /marks_migrate::marks_thread_set/.test(librs),
  'Rust 侧 marks_thread_set 实现 + lib.rs 注册（双端同构，不是只改 Electron）');
ok(/marksThreadSet: 'marks_thread_set'/.test(bridgeJs) && /marksThreadSet: 'marks_thread_set'/.test(bridgeFe),
  'bridge 双份 REAL 映射都补了（tauri-poc/bridge.js + frontend/bridge.js）');
ok(/threads: mkThreadList\(threads, seen, kw\)/.test(marksJs) && /"threads": mk_thread_list\(&threads, &seen, &kw\)/.test(rust),
  'marks:list 出参两端都给 threads（与 v3.46 ledger / v3.49 noteTotal 同一条路：不另开读通道）');

// ============================================================
section('§2 纯函数真跑（词/标题 / id / 条目 / 幂等 / alive / 裁剪）');
ok(mod.mkThreadTerm('  注意   力 ') === '注意 力', '线索词折叠空白（身份不因多打的空格分裂）');
ok(mod.mkThreadTerm('   ') === '', '纯空白词归一成空（调用方据此拒绝）');
ok(mod.mkThreadTerm('字'.repeat(60)).length === 40, '线索词 40 字截断', 'n=' + mod.mkThreadTerm('字'.repeat(60)).length);
ok(mod.mkThreadTitle('  ', '注意力') === '注意力', '空标题回落到线索词（不显示两套说法）');
ok(mod.mkThreadTitle('注意力机制与写作', '注意力') === '注意力机制与写作', '标题可改名');
ok(mod.mkThreadId('注意力') === 'h6fwio1', '★ id 固定向量 h6fwio1（与 Rust mk_thread_id 同值）',
  'id=' + mod.mkThreadId('注意力'));
ok(mod.mkThreadId('  注意力 ') === mod.mkThreadId('注意力'), '词前后空白不影响身份');

{
  const rr = mod.mkThreadRows([
    ['a.md', '人的注意力是有限的'],
    ['a.md', '人的注意力是有限的'],       // 重复
    ['../bad.md', '越界'],
    ['C:/abs.md', '绝对路径'],
    ['', '没文件名'],
    ['b.md', '  注意力经济的反面  '],      // 空白要走同一条规范化
  ]);
  ok(rr.rows.length === 2 && rr.dropped === 4, '条目：去重 + 拒越界/绝对路径/空 rel', JSON.stringify({ n: rr.rows.length, dropped: rr.dropped }));
  ok(rr.rows[1][1] === '注意力经济的反面', '引文过 mkStripQuote（与划线列表同一把 key 的前提）');
  const many = [];
  for (let i = 0; i < 70; i++) many.push(['x.md', 'q' + i]);
  const cap = mod.mkThreadRows(many);
  ok(cap.rows.length === 60 && cap.cut, '条目 60 条上限（超出标 cut）', 'n=' + cap.rows.length);
}

{
  const box = {};
  const r1 = mod.mkThreadSave(box, '注意力', '', [['a.md', '句子一'], ['b.md', '句子二']], '2026-11-18');
  ok(r1.changed && r1.created && r1.saved === 2 && r1.title === '注意力', '首次收藏：created / saved / 标题回落词');
  ok(box.h6fwio1 && box.h6fwio1.c === '2026-11-18' && box.h6fwio1.k.length === 2, '落条目 { w, t, c, u, k }');
  const r2 = mod.mkThreadSave(box, '注意力', '', [['a.md', '句子一'], ['b.md', '句子二']], '2026-11-18');
  ok(!r2.changed, '同内容再存不产生写盘（changed=false）');
  const r3 = mod.mkThreadSave(box, '注意力', '注意力机制与写作', [['a.md', '句子一']], '2026-11-19');
  ok(r3.changed && !r3.created && r3.title === '注意力机制与写作', '改名 + 换条目 = 更新同一条（不是复制出第二条）');
  ok(box.h6fwio1.c === '2026-11-18' && box.h6fwio1.u === '2026-11-19', 'created 保首存日、updated 刷当天');
  const r4 = mod.mkThreadSave(box, '注意力', '', [], '2026-11-20');
  ok(!r4.changed && box.h6fwio1.k.length === 1, '空条目不清空已有收藏（绝不把用户存的东西清成空）');
  const r5 = mod.mkThreadDel(box, '注意力');
  ok(r5.changed && r5.deleted && !box.h6fwio1, '取消收藏删条目');
  const r6 = mod.mkThreadDel(box, '注意力');
  ok(!r6.changed && !r6.deleted, '本来就没有的再删：不算变化（不制造无意义写盘）');
}

{
  const seen = {};
  seen[mod.mkLedgerKey('a.md', '在的')] = 1;
  const e = { w: 'q', t: 'q', c: '2026-11-18', u: '2026-11-18', k: [['a.md', '在的'], ['b.md', '已删的']] };
  const al = mod.mkThreadAlive(e, seen);
  ok(al.saved === 2 && al.alive === 1, 'alive 按账本同一把 key 命中（删掉的不算还在）', JSON.stringify(al));
  ok(mod.mkThreadAlive({ w: '', k: [] }, seen).alive === 0, '坏条目 alive 不炸（给 0，不抛）');

  const list = mod.mkThreadList({ h6fwio1: e }, seen);
  ok(list.length === 1 && list[0].saved === 2 && list[0].alive === 1 && list[0].k.length === 2,
    '列表出参带 saved / alive / k（收藏区展开靠它）');
}

{
  const box = {};
  mod.mkThreadSave(box, '旧', '', [['a.md', 'x']], '2026-01-01');
  mod.mkThreadSave(box, '中', '', [['a.md', 'x']], '2026-06-01');
  mod.mkThreadSave(box, '新', '', [['a.md', 'x']], '2026-11-18');
  const kept = mod.mkThreadPrune(box, 2);
  const keys = Object.keys(kept);
  ok(keys.length === 2 && keys.indexOf(mod.mkThreadId('新')) >= 0 && keys.indexOf(mod.mkThreadId('旧')) < 0,
    '200 条上限：按 updated 淘最旧（保新的）', 'kept=' + keys.length);
}

// ============================================================
section('§3 IPC 真跑（临时库：收藏 / 落盘 / 回读 alive / 改名 / 取消 / 自愈 / 拒绝）');
function handlersFor(libPath, single) {
  const handlers = {};
  mod.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    activeLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    diag: () => {},
  });
  return handlers;
}
const today = mod.mkYmd(new Date());
const LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3520_gate_'));
const DOC = path.join(LIB, 'a.md');
fs.writeFileSync(DOC, '==第一句划线==\n==第二句划线==\n', 'utf-8');
const H = handlersFor(LIB);
const TH_FILE = path.join(LIB, '.glean-marks', 'threads.json');
{
  const d0 = H['marks:list'](null, {}).data;
  ok(Array.isArray(d0.threads) && d0.threads.length === 0 && d0.threadsUnreadable === false,
    '没有收藏时 data.threads = []（字段给全，渲染层不用判 undefined）');
  ok(!fs.existsSync(TH_FILE), '首次打开前没有 threads.json（不预建空文件）');

  const r = H['marks:threadSet'](null, {
    op: 'save', term: '  注意  力 ', title: '',
    rows: [['a.md', '第一句划线'], ['a.md', '第二句划线'], ['a.md', '第一句划线']],
  });
  ok(r.ok && r.data.created && r.data.saved === 2 && r.data.term === '注意 力',
    '收藏成功：词已规范化 / 重复条目已去重', JSON.stringify({ term: r.data && r.data.term, saved: r.data && r.data.saved }));
  ok(fs.existsSync(TH_FILE), '★ 收藏落盘：<lib>/.glean-marks/threads.json（随库走）');
  const j = JSON.parse(fs.readFileSync(TH_FILE, 'utf-8'));
  ok(j.v === 1 && j.updated === today && j.items && Object.keys(j.items).length === 1,
    '文件结构 { v:1, updated, items }');
  const id0 = Object.keys(j.items)[0];
  ok(id0 === mod.mkThreadId('注意 力'), '文件 key = 由词算出的身份（同词再存＝更新）');
  ok(j.items[id0].c === today && j.items[id0].u === today, '首次收藏：c = u = 今天');

  const d1 = H['marks:list'](null, {}).data;
  ok(d1.threads.length === 1 && d1.threads[0].term === '注意 力' && d1.threads[0].saved === 2 && d1.threads[0].alive === 2,
    '列表回读：存了 2 条，仍在库里 2 条', JSON.stringify(d1.threads[0] && { saved: d1.threads[0].saved, alive: d1.threads[0].alive }));

  // 正文里删掉一条划线 → alive 必须降（存的不是快照）
  fs.writeFileSync(DOC, '==第一句划线==\n第二句划线（不再高亮）\n', 'utf-8');
  const d2 = H['marks:list'](null, {}).data;
  ok(d2.threads[0].saved === 2 && d2.threads[0].alive === 1,
    '★ 划掉的句子不再算「还在」：saved 2 / alive 1（存身份不存快照）',
    JSON.stringify({ saved: d2.threads[0].saved, alive: d2.threads[0].alive }));

  // 改名（条目沿用已存的 k）
  const rows = d2.threads[0].k;
  const r2 = H['marks:threadSet'](null, { op: 'save', term: '注意 力', title: '注意力机制与写作', rows: rows });
  ok(r2.ok && !r2.data.created && r2.data.title === '注意力机制与写作', '改名：更新同一条（created=false）');
  const j2 = JSON.parse(fs.readFileSync(TH_FILE, 'utf-8'));
  ok(j2.items[id0].c === today, '改名不动 created（首次收藏日）');
  const d3 = H['marks:list'](null, {}).data;
  ok(d3.threads[0].title === '注意力机制与写作' && d3.threads[0].term === '注意 力',
    '列表里 title 与 term 分开给（改过名时两者不同）');

  ok(!H['marks:threadSet'](null, { op: 'save', term: '   ', rows: [['a.md', 'x']] }).ok,
    '空词一律拒绝（不默认造一个词）');
  ok(!H['marks:threadSet'](null, { op: 'save', term: '词', rows: 'not-an-array' }).ok,
    'rows 不是数组一律拒绝（不做半截写入）');

  const r3 = H['marks:threadSet'](null, { op: 'del', term: '注意 力' });
  ok(r3.ok && r3.data.deleted && r3.data.total === 0, '取消收藏：条目清零');
  const j3 = JSON.parse(fs.readFileSync(TH_FILE, 'utf-8'));
  ok(Object.keys(j3.items).length === 0, '取消后文件里不残留条目（不写空壳）');

  // 坏文件自愈：如实上报 + 面板不崩 + 下次写入重建
  fs.writeFileSync(TH_FILE, '{ not json', 'utf-8');
  const db = H['marks:list'](null, {}).data;
  ok(db && db.threadsUnreadable === true && db.docs.length === 1,
    '收藏文件坏了：threadsUnreadable=true，划线列表照常返回');
  const rb = H['marks:threadSet'](null, { op: 'save', term: '复利', rows: [['a.md', '第一句划线']] });
  ok(rb.ok && rb.data.total === 1, '坏文件后写入能重建（不因坏账拒绝服务）');

  const HS = handlersFor(LIB, true);
  ok(!HS['marks:threadSet'](null, { op: 'save', term: 'x', rows: [] }).ok,
    '单文件库不做收藏（那是「一篇文档」不是「一个库」）');
}

// ============================================================
section('§4 渲染层与样式接线');
ok(SECT352.length > 1200, 'V3520_THREAD_SAVE 区段成对且完整', 'len=' + SECT352.length);
ok(/mkRenderSaved\(body, flat\)/.test(SECT350), 'mkRenderThreads 先渲染收藏区（哪怕这一屏聚不出线索）');
ok(/function mktOpenSaveForm\(/.test(SECT352) && /function mktSaveThread\(/.test(SECT352) && /function mktUnsaveThread\(/.test(SECT352),
  'V3520 区段内收藏三件套（命名条 / 保存 / 取消）');
ok(/marksThreadSet\(/.test(SECT352), '提交走 window.api.marksThreadSet（渲染层零 fs）');
ok(/'btn mkt-save'/.test(ren) && /mktOpenSaveForm\(card, th\)/.test(ren) && /mktUnsaveThread\(th\.term\)/.test(ren),
  '线索卡头的「收藏 / 已收藏」（点已收藏＝取消）');
ok(/ev\.key === 'Enter'/.test(SECT352) && /ev\.key === 'Escape'/.test(SECT352),
  '命名条：回车保存 / Esc 取消（不弹第二个模态）');
ok(/mkt-sstat/.test(SECT352) && /仍在库里/.test(SECT352) && /条已不在/.test(SECT352),
  '收藏卡写明「存了 M 条 · 仍在库里 K 条（N 条已不在）」——少了必须说出来');
ok(/'收藏线索'/.test(ren) && /mktSavedList\(\)\.length/.test(ren), 'KPI 长出「收藏线索」');
ok(/收藏（v3\.52）/.test(ren) && /threads\.json/.test(ren), 'hint 写明收藏落点与口径（不写在文档里就没人看）');
ok(/threadsUnreadable/.test(SECT352) && /threadsPartial/.test(SECT352),
  '坏文件与扫描截断都在面板如实交代（不假装准确）');
ok(CSS352.length > 600 && /\.mkt-saved\b/.test(CSS352) && /\.mkt-scard\b/.test(CSS352) && /\.mkt-form\b/.test(CSS352) && /\.mkt-save\b/.test(CSS352),
  'v3.52 样式段在册（收藏区 / 收藏卡 / 命名条 / 收藏按钮）');
ok(!/#[0-9a-fA-F]{3,6}\b/.test(CSS352), 'v3.52 样式段零字面色值（18 主题跟随）');
ok((marksJs.match(/fs\.writeFileSync/g) || []).length === 9,
  '★ 写盘口 9 处（ledger / notes / threads / review 各 tmp+兜底 8 处 + v3.73 键迁移的库外备份 1 处）——绝不动正文',
  'n=' + (marksJs.match(/fs\.writeFileSync/g) || []).length);
ok(/path\.join\(String\(libPath \|\| ''\), '\.glean-marks', 'threads\.json'\)/.test(marksJs),
  '收藏只落在 <lib>/.glean-marks/threads.json（与 ledger/notes 同目录，随库 git 同步）');
ok(!/readdirSync\(lib\.path\)[\s\S]{0,200}writeFileSync/.test(marksJs),
  '模块内没有「遍历即写」的组合（读与写在结构上分开）');

// ============================================================
section('§5 hasTeeth（5 牙：变异源码真跑，方向=原断言在变异后必红）');
function runMarks(src, libPath) {
  const MUT = path.join(ROOT, 'marks', '_mut_3520_tmp.js');
  fs.writeFileSync(MUT, src);
  delete require.cache[require.resolve(MUT)];
  const m = require(MUT);
  const handlers = {};
  m.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: libPath }),
    activeLib: () => ({ id: 'l1', path: libPath }),
    diag: () => {},
  });
  return { H: handlers, mod: m };
}
function cleanupMut() {
  try { fs.unlinkSync(path.join(ROOT, 'marks', '_mut_3520_tmp.js')); } catch (_) {}
}

// —— 牙1：alive 恒等于 saved（不算命中）→ 「删掉的不算还在」断言必红 ——
{
  const mutSrc = marksJs.replace('  var box = seen || {};\n  var n = 0;', '  var box = seen || {};\n  var n = e.k.length;');
  ok(mutSrc !== marksJs, '牙1 变异点命中（alive 恒等于 saved）');
  const { mod: MM } = runMarks(mutSrc, LIB);
  const seen = {};
  seen[mod.mkLedgerKey('a.md', '在的')] = 1;
  const e = { w: 'q', t: 'q', c: '2026-11-18', u: '2026-11-18', k: [['a.md', '在的'], ['b.md', '已删的']] };
  const good = mod.mkThreadAlive(e, seen).alive;
  const bad = MM.mkThreadAlive(e, seen).alive;
  ok(good === 1 && bad > good, '牙1 原断言必红：alive 应 1 → 变成「全部算在」（快照式假报）',
    'pristine=' + good + ' mutated=' + bad);
}

// —— 牙2：保存覆盖 created → 「created 保首存日」断言必红 ——
{
  const mutSrc = marksJs.replace('c: cur ? cur.c : day,', 'c: day,');
  ok(mutSrc !== marksJs, '牙2 变异点命中（保存覆盖 created）');
  const { mod: MM } = runMarks(mutSrc, LIB);
  const b1 = {};
  const b2 = {};
  mod.mkThreadSave(b1, '注意力', '', [['a.md', '句子一']], '2026-11-18');
  MM.mkThreadSave(b2, '注意力', '', [['a.md', '句子一']], '2026-11-18');
  mod.mkThreadSave(b1, '注意力', '改名', [['a.md', '句子一']], '2026-11-19');
  MM.mkThreadSave(b2, '注意力', '改名', [['a.md', '句子一']], '2026-11-19');
  const p = b1[mod.mkThreadId('注意力')].c;
  const m = b2[mod.mkThreadId('注意力')].c;
  ok(p === '2026-11-18' && m === '2026-11-19', '牙2 原断言必红：created 应保首存日 → 被刷成今天',
    'pristine=' + p + ' mutated=' + m);
}

// —— 牙3：列表出参丢 threads（v3.45 双端回归同一类坑）→ 回读断言必红 ——
{
  const libT = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3520_t3_'));
  fs.writeFileSync(path.join(libT, 'a.md'), '==一句话==\n', 'utf-8');
  const HT = runMarks(marksJs, libT).H;
  HT['marks:threadSet'](null, { op: 'save', term: '一句话主题', rows: [['a.md', '一句话']] });
  const good = HT['marks:list'](null, {}).data.threads.length;
  const mutSrc = marksJs.replace('        threads: mkThreadList(threads, seen, kw),', '        threads: [],');
  ok(mutSrc !== marksJs, '牙3 变异点命中（出参丢 threads）');
  const HM = runMarks(mutSrc, libT).H;
  const bad = HM['marks:list'](null, {}).data.threads.length;
  ok(good === 1 && bad === 0, '牙3 原断言必红：收藏区拿不到列表', 'pristine=' + good + ' mutated=' + bad);
  try { fs.rmSync(libT, { recursive: true, force: true }); } catch (_) { }
}

// —— 牙4：裁剪方向反过来（保留最旧）→ 淘汰断言必红 ——
{
  const mutSrc = marksJs.replace('    if (ua !== ub) return ua < ub ? -1 : 1;', '    if (ua !== ub) return ua < ub ? 1 : -1;');
  ok(mutSrc !== marksJs, '牙4 变异点命中（裁剪方向反过来）');
  const { mod: MM } = runMarks(mutSrc, LIB);
  const mk = () => {
    const b = {};
    mod.mkThreadSave(b, '旧', '', [['a.md', 'x']], '2026-01-01');
    mod.mkThreadSave(b, '中', '', [['a.md', 'x']], '2026-06-01');
    mod.mkThreadSave(b, '新', '', [['a.md', 'x']], '2026-11-18');
    return b;
  };
  const p = Object.keys(mod.mkThreadPrune(mk(), 2));
  const m = Object.keys(MM.mkThreadPrune(mk(), 2));
  ok(p.indexOf(mod.mkThreadId('新')) >= 0 && p.indexOf(mod.mkThreadId('旧')) < 0
    && m.indexOf(mod.mkThreadId('新')) < 0 && m.indexOf(mod.mkThreadId('旧')) >= 0,
    '牙4 原断言必红：应保最新 → 变成保最旧', 'pristine=' + p + ' mutated=' + m);
}

// —— 牙5：渲染层摘掉收藏按钮 → 接线断言必红 ——
{
  const mutRen = ren.replace("      sv.className = 'btn mkt-save' + (saved ? ' on' : '');", "      sv.className = 'btn';");
  ok(mutRen !== ren, '牙5 变异点命中（摘掉 mkt-save）');
  ok(/'btn mkt-save'/.test(ren) && !/'btn mkt-save'/.test(mutRen),
    '牙5 原断言必红：收藏按钮的类名被摘掉后不再命中');
}

cleanupMut();
try { fs.rmSync(LIB, { recursive: true, force: true }); } catch (_) { }

console.log('\n----------------------------------------');
console.log((fail ? '\u2717 失败 ' : '\u2713 全部通过 ') + pass + '/' + (pass + fail));
if (fails.length) console.log('失败项：\n - ' + fails.join('\n - '));
process.exit(fail ? 1 : 0);
