/* ============================================================================
 * _check_v3730_marks_shift.js —— v3.73.0 专项门禁：划线身份键随改名/搬动迁移（需求池 #33）
 *
 * 背景：划线身份 key = fnv1a32(rel \0 quote)，落在 <lib>/.glean-marks/ 的 ledger / notes /
 *   review 三份 JSON（键即身份）+ threads.json（行里存 [rel, quote]）。改名/搬动只换磁盘路径，
 *   键里的 rel 还是旧的 → 数据一条不丢，但按文档聚合全部失配（划线年轮 / 批注 / 回看账 /
 *   线索「仍在库」都对不上）。v3.69 刻意把这块留给本单元（红线③「不动 marks 落盘格式」）。
 *
 * 口径（本门禁钉住）：
 *   · 哈希不可逆 → 只能**从搬完后的正文重算**：扫新位置 md 取 quote，同时算 oldKey/newKey
 *     对位搬迁。正文里已删掉的划线无法反推 → 留在旧键自然老化（不猜、不扫哈希空间）。
 *   · 撞键合并写死：账本 [最早 first, 最晚 last, 先到者色]；批注日期较新者胜（同日保留目标）；
 *     回看账 [最晚日, 次数相加]；线索行 rel\0quote 去重先到者留。
 *   · 副本语义（入参四份 items 不改）、幂等（二跑 changed=false 零写盘）、
 *     **落盘字段结构一字节不变**（只换 key）、**备份副本落库目录之外**（红线④）、
 *     **绝不改正文**；失败只记日志，不把改名报成失败。
 *   · 前缀规则只有一份：links.shiftRels 反向换算（本模块不重写前缀判定）；零新增 IPC 通道。
 *
 * 覆盖：
 *   §1 接线与红线（导出面 / 两个 handler 都接入 / 备份在库外 / 零新通道 / 渲染层零改动 / 结构不变）
 *   §2 ★ vm 真跑 mkShiftStores（迁移 / 撞键合并 / 副本语义 / 幂等 / 边界）
 *   §3 ★ 磁盘 fixture 真跑 mkShiftMarks（单文件 / 目录子树 / 幂等 / 备份内容 / 正文零改动 / 空库不白扫）
 *   §4 ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律 os.tmpdir()，不写仓库文件；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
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

const marksSrc = readSrc('marks/index.js');
const mainSrc = readSrc('main.js');
const rd = readSrc('renderer.js');
const M = require(path.join(__dirname, '..', 'marks/index'));

// ---------- 纯逻辑区抽取（vm 真跑，不读源码断言） ----------
const P_BEGIN = '/* MARK_PURE_BEGIN */';
const P_END = '/* MARK_PURE_END */';
function sliceRegion(src, b, e) {
  const i = src.indexOf(b);
  const j = src.indexOf(e);
  return (i >= 0 && j > i) ? src.slice(i + b.length, j) : '';
}
function pureOf(src) {
  const body = sliceRegion(src, P_BEGIN, P_END);
  if (!body) throw new Error('纯逻辑区抽取失败');
  return new Function(body + '\nreturn { mkShiftStores, mkLedgerKey, mkLedgerEntry, mkNoteEntry, mkReviewEntry, mkCollect, mkStripQuote };')();
}
const P = pureOf(marksSrc);
const K = (rel, q) => P.mkLedgerKey(rel, q);

// ---------- §1 接线与红线 ----------
section('§1 接线与红线');
ok(Object.prototype.hasOwnProperty.call(M, 'mkShiftStores') && typeof M.mkShiftStores === 'function', 'marks 导出 mkShiftStores（纯函数，门禁与探针可 require 真跑）');
ok(Object.prototype.hasOwnProperty.call(M, 'mkShiftMarks') && typeof M.mkShiftMarks === 'function', 'marks 导出 mkShiftMarks（IO 侧，main.js 直接调）');

const shiftFn = (() => {
  const i = mainSrc.indexOf('function shiftMarksOf(');
  if (i < 0) return '';
  let d = 0, started = false;
  for (let k = i; k < mainSrc.length; k++) {
    if (mainSrc[k] === '{') { d++; started = true; }
    else if (mainSrc[k] === '}') { d--; if (started && d === 0) return mainSrc.slice(i, k + 1); }
  }
  return '';
})();
ok(/function shiftMarksOf\(lib, pair\)/.test(mainSrc), 'main.js 有 shiftMarksOf(lib, pair) 收口（改名/搬动各调一次）');
ok(/require\('\.\/marks\/index'\)\.mkShiftMarks\(lib\.path, pair, isDir/.test(shiftFn), '⚠ 单一真源：走 marks/index 的 mkShiftMarks（不在 main 里另写一套键换算）');
ok(/app\.getPath\('userData'\)[\s\S]{0,60}marks-backup/.test(shiftFn), '★ 备份目录 = userData/marks-backup（库目录之外，需求池 #33 红线④）');
ok(shiftFn.indexOf('lib.path, \'marks-backup\'') < 0, '备份目录不拼库路径（不落进库里）');
ok(/try \{[\s\S]*catch \(err\)[\s\S]*diag\(/.test(shiftFn), '迁移失败只记日志（改名已成功，不反过来报失败）');

const rnStart = mainSrc.indexOf("ipcMain.handle('file:rename'");
const mvStart = mainSrc.indexOf("ipcMain.handle('file:move'");
const rnBody = rnStart >= 0 ? mainSrc.slice(rnStart, mvStart) : '';
const mvBody = mvStart >= 0 ? mainSrc.slice(mvStart, mainSrc.indexOf("ipcMain.handle('export:", mvStart)) : '';
ok(/shiftMarksOf\(lib, isDir \? dirPair : \{ srcRel: String\(rel\), newSrcRel: newRel \}\);/.test(rnBody), 'file:rename 收尾接迁移（文件走 rel→newRel、目录走 dirPair）');
ok(/shiftMarksOf\(lib, pair\);/.test(mvBody), 'file:move 收尾接迁移（与改名同一份 pair）');
ok(/const shifted = shiftRelsOf\(ro, pair\);\n      return \{ ok: true, rel: newRel, updated, shifted \};/.test(mvBody),
  '★ 迁移调用插在 shifted 之前：v3.69 的「回 shifted」相邻性没被破坏（老门禁仍咬得住）');
ok(/return \{ ok: true, rel: newRel, updated, shifted \};/.test(rnBody) && rnBody.indexOf('marksShift') < 0,
  'IPC 返回形状不变（渲染层不需要知道迁移结果，零 preload 变更）');

const nHandle = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
const pre = readSrc('preload.js');
const nInvoke = (pre.match(/ipcRenderer\.invoke\(/g) || []).length;
ok(nHandle === 38, 'main.js ipcMain.handle 恒 38（迁移搭改名/搬动的车，零新通道）', 'n=' + nHandle);
ok(nInvoke === 187, 'preload ipcRenderer.invoke 计数不变（没为迁移另开通道）', 'n=' + nInvoke);
ok(rd.indexOf('mkShift') < 0 && rd.indexOf('shiftMarks') < 0, '渲染层零改动：本单元不碰 UI / 不碰 relShift 链');
ok(/mkWriteLedger\(libPath, out\.ledger, \w+\)/.test(marksSrc) && /mkWriteNotes\(libPath, out\.notes, \w+\)/.test(marksSrc)
  && /mkWriteReview\(libPath, out\.review, \w+\)/.test(marksSrc) && /mkWriteThreads\(libPath, out\.threads, \w+\)/.test(marksSrc),
  '★ 只走既有四份写函数（落盘字段结构一字节不变：{ v, updated, items }）');
ok((marksSrc.match(/fs\.writeFileSync\(/g) || []).length === 4 + 4 + 1,
  'marks 写盘点收敛：四份落盘各 tmp+fallback（8 处）+ 备份 1 处，无新增落盘点',
  'n=' + (marksSrc.match(/fs\.writeFileSync\(/g) || []).length);
ok(/if \(!anyKeys\) \{ res\.reason = 'empty'; return res; \}/.test(marksSrc), '这库没有划线资产（四份全空）直接返回，不白扫正文');

// ---------- §2 纯函数 vm 真跑 ----------
section('§2 mkShiftStores 纯函数真跑');
const OLD = '甲/文.md', NEW = '乙/文.md';
function mkStores() {
  return {
    ledger: { [K(OLD, 'q1')]: ['2026-11-01', '2026-11-20', 'r'], [K(OLD, 'q2')]: ['2026-11-02', '2026-11-02', ''] },
    notes: { [K(OLD, 'q1')]: { n: '我的批注', d: '2026-11-05' } },
    review: { [K(OLD, 'q1')]: ['2026-11-10', 2] },
    threads: { h1: { w: '注意力', t: '注意力', c: '2026-11-01', u: '2026-11-02', k: [[OLD, 'q1'], [OLD, 'q2']] } },
  };
}
const s1 = mkStores();
const snap = JSON.stringify(s1);
const r1 = P.mkShiftStores(s1, [{ oldRel: OLD, newRel: NEW, quotes: ['q1', 'q2', 'q3'] }]);
ok(r1.changed === true, '四份都有命中时 changed=true');
ok(!!r1.ledger[K(NEW, 'q1')] && !r1.ledger[K(OLD, 'q1')], '账本键搬到新 rel、旧键删除');
ok(JSON.stringify(r1.ledger[K(NEW, 'q1')]) === JSON.stringify(['2026-11-01', '2026-11-20', 'r']), '账本 first/last/color 逐位保留（不重置年轮）');
ok(!!r1.notes[K(NEW, 'q1')] && r1.notes[K(NEW, 'q1')].n === '我的批注' && !r1.notes[K(OLD, 'q1')], '批注跟着走');
ok(!!r1.review[K(NEW, 'q1')] && r1.review[K(NEW, 'q1')][1] === 2 && !r1.review[K(OLD, 'q1')], '回看账跟着走');
ok(JSON.stringify(r1.threads.h1.k[0]) === JSON.stringify([NEW, 'q1']) && JSON.stringify(r1.threads.h1.k[1]) === JSON.stringify([NEW, 'q2']), '线索行 rel 全换');
ok(Object.keys(r1.ledger).length === 2, '正文里没有的 quote（q3）不凭空造键（只迁手上还有的）');
ok(r1.moved.ledger === 2 && r1.moved.notes === 1 && r1.moved.review === 1 && r1.moved.threads === 1, 'moved 计数如实（账 2 / 注 1 / 看 1 / 线 1）');
ok(JSON.stringify(s1) === snap, '★ 副本语义：入参四份 items 一字未改（调用方可继续用原对象）');

const r1b = P.mkShiftStores(r1, [{ oldRel: OLD, newRel: NEW, quotes: ['q1', 'q2', 'q3'] }]);
ok(r1b.changed === false, '★ 幂等：把结果再喂一遍 changed=false（旧键已不在 → 零写盘）');

// 撞键合并（同一份盘上同时存在旧键与新键 —— 目标位置此前有过同名文档留下的条目）
const mg = P.mkShiftStores({
  ledger: { [K(OLD, 'q1')]: ['2026-11-01', '2026-11-20', 'r'], [K(NEW, 'q1')]: ['2026-11-03', '2026-11-25', ''] },
  notes: { [K(OLD, 'q1')]: { n: '旧文案', d: '2026-11-01' }, [K(NEW, 'q1')]: { n: '新文案', d: '2026-11-08' } },
  review: { [K(OLD, 'q1')]: ['2026-11-10', 5], [K(NEW, 'q1')]: ['2026-11-12', 2] },
  threads: { h2: { w: 'w', t: 't', c: '2026-11-01', u: '2026-11-01', k: [[OLD, 'q1'], [OLD, 'q1']] } },
}, [{ oldRel: OLD, newRel: NEW, quotes: ['q1'] }]);
ok(JSON.stringify(mg.ledger[K(NEW, 'q1')]) === JSON.stringify(['2026-11-01', '2026-11-25', 'r']), '撞键合并·账本：最早 first + 最晚 last + 补色（不丢任一侧）');
ok(mg.notes[K(NEW, 'q1')].n === '新文案' && mg.notes[K(NEW, 'q1')].d === '2026-11-08', '撞键合并·批注：日期较新者胜（不拿旧文案覆盖新批注）');
ok(JSON.stringify(mg.review[K(NEW, 'q1')]) === JSON.stringify(['2026-11-12', 7]), '撞键合并·回看账：最晚日 + 次数相加（2+5=7）');
ok(mg.threads.h2.k.length === 1, '线索内同 rel+quote 重复行去重（搬家后撞键不涨条数）');
ok(mg.changed === true && mg.moved.threads === 1, '线程去重算作改动（changed 不能漏报）');

// 边界
ok(P.mkShiftStores(mkStores(), []).changed === false, '空 pairs → changed=false');
ok(P.mkShiftStores(mkStores(), [{ oldRel: OLD, newRel: OLD, quotes: ['q1'] }]).changed === false, 'oldRel===newRel → 不动');
ok(P.mkShiftStores({}, [{ oldRel: OLD, newRel: NEW, quotes: ['q1'] }]).changed === false, '空容器不抛异常');
ok(P.mkShiftStores(null, null).changed === false, 'null 入参不抛异常（坏库不能拖垮改名）');
const dirty = P.mkShiftStores({ ledger: { [K(OLD, 'q1')]: 'bad' }, notes: null, review: undefined, threads: [] }, [{ oldRel: OLD, newRel: NEW, quotes: ['q1'] }]);
ok(!!dirty.ledger[K(NEW, 'q1')], '账本坏值（非数组）也照样搬（不静默丢条目）');

// ---------- §3 磁盘 fixture 真跑 ----------
section('§3 mkShiftMarks 磁盘真跑');
function mkLib() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3730-'));
  const lib = path.join(root, 'lib');
  fs.mkdirSync(path.join(lib, '.glean-marks'), { recursive: true });
  return { root, lib, bak: path.join(root, 'backup') };
}
const BODY = '# 标题\n\n==划线一== 与 ==!r 划线二==\n还有 ==划线三== 也划了\n';
const QUOTES = ['划线一', '划线二', '划线三'];
function seedStores(lib, oldRel) {
  const w = (n, o) => fs.writeFileSync(path.join(lib, '.glean-marks', n), JSON.stringify(o), 'utf-8');
  w('ledger.json', { v: 1, updated: '2026-11-20', items: {
    [K(oldRel, QUOTES[0])]: ['2026-11-01', '2026-11-20', ''],
    [K(oldRel, QUOTES[1])]: ['2026-11-02', '2026-11-19', 'r'],
  } });
  w('notes.json', { v: 1, updated: '2026-11-20', items: { [K(oldRel, QUOTES[0])]: { n: '批注一', d: '2026-11-05' } } });
  w('review.json', { v: 1, updated: '2026-11-20', items: { [K(oldRel, QUOTES[2])]: ['2026-11-10', 3] } });
  w('threads.json', { v: 1, updated: '2026-11-20', items: { h1: { w: '注意力', t: '注意力', c: '2026-11-03', u: '2026-11-09', k: [[oldRel, QUOTES[0]]] } } });
}

// ① 单文件改名
{
  const { root, lib, bak } = mkLib();
  fs.writeFileSync(path.join(lib, 'a.md'), BODY, 'utf-8');
  seedStores(lib, 'a.md');
  fs.renameSync(path.join(lib, 'a.md'), path.join(lib, 'b.md')); // 模拟 file:rename 已完成 renameSync
  const r = M.mkShiftMarks(lib, { srcRel: 'a.md', newSrcRel: 'b.md' }, false, { backupDir: bak, diag: () => {} });
  const L = JSON.parse(fs.readFileSync(path.join(lib, '.glean-marks', 'ledger.json'), 'utf-8'));
  const N = JSON.parse(fs.readFileSync(path.join(lib, '.glean-marks', 'notes.json'), 'utf-8'));
  const R = JSON.parse(fs.readFileSync(path.join(lib, '.glean-marks', 'review.json'), 'utf-8'));
  const T = JSON.parse(fs.readFileSync(path.join(lib, '.glean-marks', 'threads.json'), 'utf-8'));
  ok(r.ok === true && r.changed === true, '单文件改名：迁移执行且 changed=true');
  ok(!!L.items[K('b.md', QUOTES[0])] && !L.items[K('a.md', QUOTES[0])] && L.v === 1, '账本落盘：新键在、旧键无、信封 v=1 不变');
  ok(!!N.items[K('b.md', QUOTES[0])] && !!R.items[K('b.md', QUOTES[2])], '批注 / 回看账一起搬（四份同批）');
  ok(JSON.stringify(T.items.h1.k[0]) === JSON.stringify(['b.md', QUOTES[0]]), '线索行 rel 已换');
  ok(!!r.backup && fs.existsSync(r.backup) && path.relative(lib, r.backup).startsWith('..'), '★ 备份副本已落盘且在库目录之外');
  const bk = JSON.parse(fs.readFileSync(r.backup, 'utf-8'));
  ok(!!bk.ledger[K('a.md', QUOTES[0])] && !bk.ledger[K('b.md', QUOTES[0])], '备份内容是**迁移前**原样（可回滚）');
  const r2 = M.mkShiftMarks(lib, { srcRel: 'a.md', newSrcRel: 'b.md' }, false, { backupDir: bak, diag: () => {} });
  ok(r2.ok === true && r2.changed === false, '★ 二跑幂等：changed=false（旧键已不在 → 零写盘）');
  ok(fs.readFileSync(path.join(lib, 'b.md'), 'utf-8') === BODY, '★ 正文一个字节没动（迁移只碰 .glean-marks）');
  fs.rmSync(root, { recursive: true, force: true });
}

// ② 目录搬动（子树多文件 + 深层 rel）
{
  const { root, lib, bak } = mkLib();
  fs.mkdirSync(path.join(lib, '甲', '深'), { recursive: true });
  fs.writeFileSync(path.join(lib, '甲', '内页.md'), '==内页一句==\n', 'utf-8');
  fs.writeFileSync(path.join(lib, '甲', '深', '更内.md'), '==更内一句==\n', 'utf-8');
  fs.mkdirSync(path.join(lib, '乙'), { recursive: true });
  const w = (n, o) => fs.writeFileSync(path.join(lib, '.glean-marks', n), JSON.stringify(o), 'utf-8');
  w('ledger.json', { v: 1, updated: '2026-11-20', items: { [K('甲/内页.md', '内页一句')]: ['2026-11-01', '2026-11-01', ''] } });
  w('notes.json', { v: 1, updated: '2026-11-20', items: {} });
  w('review.json', { v: 1, updated: '2026-11-20', items: { [K('甲/深/更内.md', '更内一句')]: ['2026-11-02', 1] } });
  w('threads.json', { v: 1, updated: '2026-11-20', items: {} });
  fs.renameSync(path.join(lib, '甲'), path.join(lib, '乙', '甲')); // 搬进 乙/
  const r = M.mkShiftMarks(lib, { srcRel: '甲', newSrcRel: '乙/甲' }, true, { backupDir: bak, diag: () => {} });
  const L = JSON.parse(fs.readFileSync(path.join(lib, '.glean-marks', 'ledger.json'), 'utf-8')).items;
  const R = JSON.parse(fs.readFileSync(path.join(lib, '.glean-marks', 'review.json'), 'utf-8')).items;
  ok(r.files === 2, '目录搬动：扫到子树两篇 md', 'files=' + r.files);
  ok(!!L[K('乙/甲/内页.md', '内页一句')] && !L[K('甲/内页.md', '内页一句')], '子树内浅层文件键跟着换前缀');
  ok(!!R[K('乙/甲/深/更内.md', '更内一句')] && !R[K('甲/深/更内.md', '更内一句')], '深层文件（两层前缀）同样换算（前缀规则走 shiftRels）');
  fs.rmSync(root, { recursive: true, force: true });
}

// ③ 空库不白扫 / 超限如实报
{
  const { root, lib, bak } = mkLib();
  fs.writeFileSync(path.join(lib, 'a.md'), BODY, 'utf-8');
  fs.renameSync(path.join(lib, 'a.md'), path.join(lib, 'b.md'));
  const r = M.mkShiftMarks(lib, { srcRel: 'a.md', newSrcRel: 'b.md' }, false, { backupDir: bak, diag: () => {} });
  ok(r.ok === true && r.files === 0 && r.reason === 'empty', '四份全空 → reason=empty 直接返回（不白读正文）');

  const big = '=x='.repeat(0) + ('==大文件一句==\n' + 'y'.repeat(1024)).repeat(2100); // > 2MB
  fs.writeFileSync(path.join(lib, 'big.md'), big, 'utf-8');
  fs.writeFileSync(path.join(lib, '.glean-marks', 'ledger.json'), JSON.stringify({ v: 1, updated: '2026-11-20', items: { [K('big.md', '大文件一句')]: ['2026-11-01', '2026-11-01', ''] } }), 'utf-8');
  fs.renameSync(path.join(lib, 'big.md'), path.join(lib, 'big2.md'));
  const r2 = M.mkShiftMarks(lib, { srcRel: 'big.md', newSrcRel: 'big2.md' }, false, { backupDir: bak, diag: () => {} });
  ok(r2.ok === true && r2.skippedBig === 1 && r2.changed === false, '超 2MB 不读正文：如实计 skippedBig、不崩也不假迁');
  fs.rmSync(root, { recursive: true, force: true });
}

// ④ pair 无效
{
  const { root, lib, bak } = mkLib();
  const r = M.mkShiftMarks(lib, { srcRel: 'a.md', newSrcRel: 'a.md' }, false, { backupDir: bak, diag: () => {} });
  ok(r.ok === false && r.reason === 'pair', 'pair 无效（原地不动）直接返回，不做任何事');
  fs.rmSync(root, { recursive: true, force: true });
}

// ---------- §4 五牙 ----------
section('§4 有牙自证（变异 → 必须 FAIL）');
// T1 删掉旧键删除 → 旧键残留（数据看起来「复制」了一份，按文档聚合仍错）
hasTeeth('T1 迁移后不删旧键（键残留，旧 rel 仍能聚合出影子条目）',
  (src) => {
    const p = pureOf(src);
    const out = p.mkShiftStores({ ledger: { [K(OLD, 'q1')]: ['2026-11-01', '2026-11-01', ''] }, notes: {}, review: {}, threads: {} }, [{ oldRel: OLD, newRel: NEW, quotes: ['q1'] }]);
    return !out.ledger[K(OLD, 'q1')];
  }, marksSrc, marksSrc.replace('        delete ledger[ok];\n', ''));

// T2 副本语义破坏：直接把入参当输出改
hasTeeth('T2 mkCloneBox 退化成恒等（直接改入参，调用方原对象被污染）',
  (src) => {
    const p = pureOf(src);
    const inp = { ledger: { [K(OLD, 'q1')]: ['2026-11-01', '2026-11-01', ''] }, notes: {}, review: {}, threads: {} };
    const before = JSON.stringify(inp);
    p.mkShiftStores(inp, [{ oldRel: OLD, newRel: NEW, quotes: ['q1'] }]);
    return JSON.stringify(inp) === before;
  }, marksSrc, marksSrc.replace('  try { return JSON.parse(JSON.stringify(box)); } catch { return {}; }', '  return box;'));

// T3 file:move 不接迁移（只改名接、搬动漏掉）
hasTeeth('T3 file:move 少了 shiftMarksOf（搬动后划线键全断，改名却正常）',
  (src) => /shiftMarksOf\(lib, pair\);/.test(src), mainSrc, mainSrc.replace('      shiftMarksOf(lib, pair);\n', ''));

// T4 备份落进库目录（红线④）
hasTeeth('T4 备份目录改成 lib.path/marks-backup（备份混进用户库）',
  (src) => /app\.getPath\('userData'\)[\s\S]{0,60}marks-backup/.test(src) && src.indexOf("lib.path, 'marks-backup'") < 0,
  mainSrc, mainSrc.replace("path.join(app.getPath('userData'), 'marks-backup')", "path.join(lib.path, 'marks-backup')"));

// T5 幂等破坏：去掉「旧键在盘上才搬」的守卫
hasTeeth('T5 去掉 has(ledger, ok) 守卫（旧键不在也搬 → 二跑仍 changed，重复写盘）',
  (src) => {
    const p = pureOf(src);
    const r1 = p.mkShiftStores({ ledger: { [K(OLD, 'q1')]: ['2026-11-01', '2026-11-01', ''] }, notes: {}, review: {}, threads: {} }, [{ oldRel: OLD, newRel: NEW, quotes: ['q1'] }]);
    const r2 = p.mkShiftStores(r1, [{ oldRel: OLD, newRel: NEW, quotes: ['q1'] }]);
    return r2.changed === false;
  }, marksSrc, marksSrc.replace('      if (has(ledger, ok)) {', '      if (true) {'));

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('v3.73.0 划线键迁移专项门禁：' + pass + ' 通过 / ' + fail + ' 失败（牙 ' + teeth + ' 组）');
if (fail) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
