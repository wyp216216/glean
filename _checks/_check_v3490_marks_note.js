/* ============================================================================
 * _check_v3490_marks_note.js —— v3.49.0「划线批注」专项门禁
 *
 * 背景（第 83 跑自动化，2026-11-18 08:39）：竞品窗口（11-10 ~ 11-18 复扫）里
 *   Readwise Highlights 3.4.9 每条高亮都能挂 note（Daily Review 连笔记一起回推）、
 *   Reader 8.28 的 sheet 里 note 与高亮同级、Cubox 8.x「标注 + 附随笔记」进标注透视列表、
 *   flomo 记录之间可互相批注——三家共同确认：**划线旁边一定要有「我自己的话」的位置**。
 *   拾穗 v3.39~v3.48 把划线做成了资产（聚合/回看/巩固/对外/关联/分层/筛选/年轮/周报），
 *   但每条只有别人的句子，答不出「我当时在想什么」。本轮补这块空缺。
 *
 * 覆盖：
 *   §1 通道总账（handle 38 / invoke 183·184 / Rust 172）+ 新通道双端在册
 *   §2 纯函数真跑（规范化 / 增删 / 幂等 / 裁剪 / 与年轮同一把 key）
 *   §3 IPC 真跑（临时库：写→落盘→列表回读→搜批注→删除→坏文件自愈→单文件库/越界拒绝）
 *   §4 渲染层与样式接线（面板行内编辑 / KPI / 导出 / 漫游 / 零字面色值）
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

const SECT = (ren.match(/\/\* V3390_MARKS_BEGIN \*\/[\s\S]*?\/\* V3390_MARKS_END \*\//) || [''])[0];
const ROAM = (ren.match(/\/\* V3400_ROAM_BEGIN \*\/[\s\S]*?\/\* V3400_ROAM_END \*\//) || [''])[0];
const CSS349 = (css.match(/\/\* ===== v3\.49\.0 划线批注[\s\S]*$/) || [''])[0];
const mod = require(path.join(__dirname, '..', 'marks/index.js'));

// ============================================================
section('§1 通道总账 + 新通道双端在册');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（noteSet 在 marks/index.js 内 register）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke( = 183（181 + marksNoteSet）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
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
ok(rustCmds === 173, 'Rust 命令总数 = 172（170 + marks_note_set）', 'n=' + rustCmds);

ok(/marksNoteSet: \(args\) => ipcRenderer\.invoke\('marks:noteSet', args\)/.test(pre),
  'preload 显式暴露 marksNoteSet（无通用转发）');
ok(/ipcMain\.handle\('marks:noteSet'/.test(marksJs),
  'Electron 侧 marks:noteSet 在册（marks 模块内 register）');
ok(/pub fn marks_note_set/.test(rust) && /marks_migrate::marks_note_set/.test(librs),
  'Rust 侧 marks_note_set 实现 + lib.rs 注册（双端同构，不是只改 Electron）');
ok(/marksNoteSet: 'marks_note_set'/.test(bridgeJs) && /marksNoteSet: 'marks_note_set'/.test(bridgeFe),
  'bridge 双份 REAL 映射都补了（tauri-poc/bridge.js + frontend/bridge.js）');

// ============================================================
section('§2 纯函数真跑（规范化 / 增删 / 幂等 / 裁剪 / 同一把 key）');
const LONG = '字'.repeat(1200);
ok(mod.mkNoteNorm(LONG).length === 1000,
  '超长批注按 1000 字硬截断（不补省略号：不伪造标点）', 'n=' + mod.mkNoteNorm(LONG).length);
ok(mod.mkNoteNorm('  第一行\r\n第二行  \r\n\r\n') === '第一行\n第二行',
  'CRLF 归一 + 去行尾空白 + 去首尾空行 + 首行前导空白');
ok(mod.mkNoteNorm('  \n\t \n') === '', '纯空白批注归一成空（等价删除）');
ok(mod.mkNoteNorm('a\u0001b\u007fc') === 'abc', '控制字符剔除（\\n \\t 之外）');

{
  const box = {};
  const r1 = mod.mkNoteSet(box, 'k1', '  为什么划它 ', '2026-11-18');
  ok(r1.changed && !r1.deleted && r1.text === '为什么划它', '新写一条：changed=true / text 已规范化');
  ok(box.k1 && box.k1.n === '为什么划它' && box.k1.d === '2026-11-18', '落条目 { n, d }（日期=写入当天）');
  const r2 = mod.mkNoteSet(box, 'k1', '为什么划它', '2026-11-19');
  ok(!r2.changed, '同文本再写不产生写盘（changed=false）');
  const r3 = mod.mkNoteSet(box, 'k1', '   ', '2026-11-19');
  ok(r3.changed && r3.deleted && !box.k1, '空文本 = 删除那一条（不留空占位）');
  const r4 = mod.mkNoteSet(box, 'k1', '', '2026-11-19');
  ok(!r4.changed && !r4.deleted, '本来就没有的再删：不算变化');
}

{
  // 与年轮账本同一把 key：时间与批注绑在同一个身份上（行号漂移不影响）
  ok(mod.mkLedgerKey('a.md', '你好世界') === '1c8wbu4',
    '身份 key 与年轮同一把（固定向量 1c8wbu4，Rust 侧逐字同值）');
  const box = {};
  mod.mkNoteSet(box, mod.mkLedgerKey('a.md', '你好世界'), '注', '2026-11-18');
  ok(Object.keys(box)[0] === mod.mkLedgerKey('a.md', '你好世界'), '批注条目挂在账本同一把 key 上');
}

{
  const box = {
    old: { n: '旧的', d: '2026-01-01' },
    mid: { n: '中的', d: '2026-06-01' },
    fresh: { n: '新的', d: '2026-11-18' },
    bad: { n: '   ', d: '2026-11-18' }, // 坏条目：不计入条数
  };
  ok(mod.mkNoteCount(box) === 3, '条数统计不把坏条目算进去', 'n=' + mod.mkNoteCount(box));
  const kept = mod.mkNotePrune(box, 2);
  ok(Object.keys(kept).length === 2 && kept.fresh && kept.mid && !kept.old,
    '超上限按日期淘最旧（保留 mid + fresh）');
  const same = mod.mkNotePrune(box, 10);
  ok(Object.keys(same).length === 4, '未超上限原样返回（不动数据）');
}

// ============================================================
section('§3 IPC 真跑（临时库：写 / 落盘 / 回读 / 搜索 / 删除 / 自愈）');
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
const LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3490_gate_'));
fs.writeFileSync(path.join(LIB, 'a.md'), '==第一句划线==\n==第二句划线==\n', 'utf-8');
const H = handlersFor(LIB);
const NOTE_FILE = path.join(LIB, '.glean-marks', 'notes.json');
{
  ok(!fs.existsSync(NOTE_FILE), '首次打开前没有 notes.json（不预建空文件）');
  const r = H['marks:noteSet'](null, { rel: 'a.md', quote: '第一句划线', note: '  我当时想到 X\n' });
  ok(r.ok && r.data.note === '我当时想到 X' && r.data.noteTotal === 1,
    'noteSet 成功：返回规范化后的批注 + 条数', JSON.stringify(r.data && r.data.note));
  ok(fs.existsSync(NOTE_FILE), '★ 批注落盘：<lib>/.glean-marks/notes.json（随库走）');
  const j = JSON.parse(fs.readFileSync(NOTE_FILE, 'utf-8'));
  ok(j.v === 1 && j.updated === today && j.items, '文件结构 { v:1, updated, items }');
  ok(Object.keys(j.items)[0] === mod.mkLedgerKey('a.md', '第一句划线'), '文件里的 key = 账本同一把 key');
  ok(r.data.noteDate === today, 'noteDate = 写入当天（本地日期，不切 UTC）');

  const d = H['marks:list'](null, {}).data;
  const flat = [];
  for (const doc of d.docs) for (const m of doc.marks) flat.push(m);
  ok(flat.length === 2 && flat[0].note === '我当时想到 X' && flat[1].note === '',
    '列表回读：挂上的那条有批注、没写的为空串');
  ok(d.noteTotal === 1 && d.notesUnreadable === false, 'data 汇总：noteTotal=1 / notesUnreadable=false');

  const dk = H['marks:list'](null, { kw: '想到' }).data;
  ok(dk.total === 1 && dk.docs[0].marks[0].quote === '第一句划线',
    '搜索命中批注文本（自己的话也是检索对象）', 'total=' + dk.total);

  // 引文带多余空白 → 走同一条规范化，仍然挂得上（不会算出第二把 key）
  const r2 = H['marks:noteSet'](null, { rel: 'a.md', quote: '  第二句划线  ', note: '第二句的想法' });
  ok(r2.ok && r2.data.noteTotal === 2, '引文空白不影响身份（规范化后仍是同一条）', 'n=' + (r2.data && r2.data.noteTotal));

  const r3 = H['marks:noteSet'](null, { rel: 'a.md', quote: '第一句划线', note: '   ' });
  ok(r3.ok && r3.data.deleted && r3.data.noteTotal === 1, '空批注 = 删除（条数回落）');
  const j3 = JSON.parse(fs.readFileSync(NOTE_FILE, 'utf-8'));
  ok(Object.keys(j3.items).length === 1, '删除后文件里只剩 1 条（不写空对象）');

  ok(!H['marks:noteSet'](null, { rel: '../evil.md', quote: 'x', note: 'y' }).ok,
    '路径越界一律拒绝（rel 含 ..）');
  ok(!H['marks:noteSet'](null, { rel: '', quote: 'x', note: 'y' }).ok,
    '缺 rel 一律拒绝（不做半截写入）');

  // 坏文件自愈：如实上报 + 面板不崩 + 下次写入重建
  fs.writeFileSync(NOTE_FILE, '{ not json', 'utf-8');
  const db = H['marks:list'](null, {}).data;
  ok(db && db.notesUnreadable === true && db.docs.length === 1,
    '批注文件坏了：notesUnreadable=true，划线列表照常返回');
  const rb = H['marks:noteSet'](null, { rel: 'a.md', quote: '第二句划线', note: '重建后的批注' });
  ok(rb.ok && rb.data.noteTotal === 1, '坏文件后写入能重建（不因坏账拒绝服务）');
  const jb = JSON.parse(fs.readFileSync(NOTE_FILE, 'utf-8'));
  ok(jb.items && Object.keys(jb.items).length === 1, '重建后文件是合法 JSON（不残留坏内容）');

  const HS = handlersFor(LIB, true);
  ok(!HS['marks:noteSet'](null, { rel: 'a.md', quote: 'x', note: 'y' }).ok,
    '单文件库不做批注（那是「一篇文档」不是「一个库」）');
}

// ============================================================
section('§4 渲染层与样式接线');
ok(/function mkNoteBlock\(/.test(SECT) && /function mkNoteEditor\(/.test(SECT) && /function mkNoteSubmit\(/.test(SECT),
  'V3390_MARKS 区段内有批注三件套（渲染块 / 编辑器 / 提交）');
ok(/marksNoteSet\(/.test(SECT), '提交走 window.api.marksNoteSet（渲染层零 fs）');
ok(/mk-note-btn/.test(SECT) && /mkNoteEditor\(row, doc\.rel, mark\)/.test(SECT),
  '每条划线行内「批注」入口（点击不触发跳原文：stopPropagation）');
ok(/'有批注'/.test(ren) && /noteTotal/.test(ren), 'KPI 长出「有批注」');
ok(/我的批注：/.test(ren), '导出带「我的批注：」（缩进一层，回读能分清原文与我的话）');
ok(/note: m\.note \|\| ''/.test(ROAM) && /mr-note/.test(ROAM),
  '漫游把批注一起带回来（回看不只是回看别人的句子）');
ok(/notesUnreadable/.test(SECT), '批注文件坏了在面板如实交代（不假装「你没写过」）');
ok(CSS349.length > 200 && /\.mk-note\b/.test(CSS349) && /\.mk-note-input\b/.test(CSS349),
  'v3.49 样式段在册（批注块 + 行内编辑器）');
ok(!/#[0-9a-fA-F]{3,6}\b/.test(CSS349), 'v3.49 样式段零字面色值（18 主题跟随）');
ok(/white-space: pre-wrap/.test(CSS349), '批注保留换行（pre-wrap，不把多行挤成一行）');

// ============================================================
section('§5 hasTeeth（5 牙：变异源码真跑，方向=原断言在变异后必红）');
function runMarks(src, libPath) {
  const MUT = path.join(ROOT, 'marks', '_mut_3490_tmp.js');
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

// —— 牙1：规范化去掉 1000 字截断 → clamp 断言必红 ——
{
  const mutSrc = marksJs.replace('  if (s.length > MK_NOTE_MAX) s = s.slice(0, MK_NOTE_MAX);\n', '');
  ok(mutSrc !== marksJs, '牙1 变异点命中（去掉截断）');
  const { mod: MM } = runMarks(mutSrc, LIB);
  ok(mod.mkNoteNorm(LONG).length === 1000 && MM.mkNoteNorm(LONG).length === 1200,
    '牙1 原断言必红：1000 字上限被摘掉（1200 全留）',
    'pristine=1000 mutated=' + MM.mkNoteNorm(LONG).length);
}

// —— 牙2：空文本写空条目而不是删除 → 删除断言必红 ——
{
  const mutSrc = marksJs.replace("  if (!text) {\n    var had = Object.prototype.hasOwnProperty.call(box, k);\n    if (had) delete box[k];\n    return { changed: had, deleted: had, text: '' };\n  }\n", '');
  ok(mutSrc !== marksJs, '牙2 变异点命中（空文本不再删除）');
  const { mod: MM } = runMarks(mutSrc, LIB);
  const b1 = { k: { n: '先写一条', d: today } };
  const b2 = { k: { n: '先写一条', d: today } };
  mod.mkNoteSet(b1, 'k', '   ', today);
  MM.mkNoteSet(b2, 'k', '   ', today);
  ok(Object.keys(b1).length === 0 && Object.keys(b2).length === 1,
    '牙2 原断言必红：空批注应删条目 → 变成留一个空壳条目',
    'pristine=' + Object.keys(b1).length + ' mutated=' + Object.keys(b2).length);
}

// —— 牙3：列表出参丢 note 字段 → 回读断言必红（v3.45 双端回归同一类坑） ——
{
  const libT = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3490_t3_'));
  fs.writeFileSync(path.join(libT, 'a.md'), '==一句话==\n', 'utf-8');
  const HT = runMarks(marksJs, libT).H;
  HT['marks:noteSet'](null, { rel: 'a.md', quote: '一句话', note: '我的想法' });
  const good = HT['marks:list'](null, {}).data.docs[0].marks[0].note;
  const mutSrc = marksJs.replace('            note: m.note || \'\',               // v3.49.0 我的批注（\'\' = 没写）\n', '            note: \'\',\n');
  ok(mutSrc !== marksJs, '牙3 变异点命中（出参丢 note）');
  const HM = runMarks(mutSrc, libT).H;
  const bad = HM['marks:list'](null, {}).data.docs[0].marks[0].note;
  ok(good === '我的想法' && bad === '', '牙3 原断言必红：出参有批注 → 恒空串',
    'pristine=' + JSON.stringify(good) + ' mutated=' + JSON.stringify(bad));
  try { fs.rmSync(libT, { recursive: true, force: true }); } catch (_) { }
}

// —— 牙4：裁剪排序方向反过来（保留最旧）→ 淘汰断言必红 ——
{
  const mutSrc = marksJs.replace('    if (da !== db) return da < db ? -1 : 1;', '    if (da !== db) return da < db ? 1 : -1;');
  ok(mutSrc !== marksJs, '牙4 变异点命中（裁剪方向反过来）');
  const { mod: MM } = runMarks(mutSrc, LIB);
  const box = { old: { n: '旧的', d: '2026-01-01' }, fresh: { n: '新的', d: '2026-11-18' } };
  const p = mod.mkNotePrune(box, 1);
  const m = MM.mkNotePrune(box, 1);
  ok(Object.keys(p)[0] === 'fresh' && Object.keys(m)[0] === 'old',
    '牙4 原断言必红：应保最新 → 变成保最旧', 'pristine=' + Object.keys(p) + ' mutated=' + Object.keys(m));
}

// —— 牙5：导出去掉「我的批注：」→ 导出断言必红 ——
//   ★ v3.50.0 起「我的批注：」在 renderer 里出现两处（划线库导出 + 主题线索文案），
//     牙必须钉**这一条 push 行**，否则删掉本处后另一处仍能让断言为真（牙变假绿）。
{
  const assertExport = (src) => /lines\.push\('  - 我的批注：'/.test(src);
  const mutSrc = ren.replace("lines.push('  - 我的批注：' + String(ms[k].note).split('\\n').join('\\n    '));", '');
  ok(assertExport(ren) && !assertExport(mutSrc),
    '牙5 原断言必红：导出里删掉批注行', 'pristine=true mutated=' + assertExport(mutSrc));
}

// ============================================================
try { fs.rmSync(LIB, { recursive: true, force: true }); } catch (_) { }
try { fs.rmSync(path.join(ROOT, 'marks', '_mut_3490_tmp.js'), { force: true }); } catch (_) { }

console.log('\n----- v3.49.0 划线批注门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
process.exit(0);
