#!/usr/bin/env node
/**
 * v3.98.0 门禁：需求池 #37 按色回看统计 · 第一轮「落盘增量」
 *
 * 真缺口（v3.61 遗留登记，2026-11-24 核）：review.json 条目是 `[上次回看日, 次数]` 二元数组，
 *   颜色只是 marks 表里的当前属性 → 回看账天然看不出「红·疑问平均几天被翻到」这类按色节奏。
 *
 * 本轮口径（方案 1，只做落盘，不做统计视图）：
 *   ① 条目可选第三位 `[日, 次数, 色]`，色走 mkNormColor 同一张表（none/r/g/b/o/p）；
 *   ② **只增位不改结构**：`v` 不升，旧两位条目只读不重写（下次回看时才自然补位）；
 *   ③ 写侧「本次上报带色才写/改色，没带色保留旧色」——不能拿空值抹掉历史色；
 *   ④ 撞键合并（改名/搬动）跟着带色，先到者优先（与账本撞键同一句语言）；
 *   ⑤ 渲染层上报带上条目当前色；三处用户可见文案不再写「只记日期与次数」。
 *
 * 牙：每条静态谓词做变异自证（pristine=true / mutated=false），纯函数与 IPC 走真实真跑。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const M = require(path.join(ROOT, 'marks/index.js'));
const MARKS = fs.readFileSync(path.join(ROOT, 'marks/index.js'), 'utf8');
const REN = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const MIR_REN = fs.readFileSync(path.join(ROOT, 'tauri-poc/frontend/renderer.js'), 'utf8');
const BRIDGE = fs.readFileSync(path.join(ROOT, 'tauri-poc/frontend/bridge.js'), 'utf8');
const PKG = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
const CONF = fs.readFileSync(path.join(ROOT, 'tauri-poc/src-tauri/tauri.conf.json'), 'utf8');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label); }
}
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const J = JSON.stringify;

// 纯函数区切片（真源）
const SEG = MARKS.slice(MARKS.indexOf('function mkReviewEntry(v)'), MARKS.indexOf('/** 回看账条数'));

// ============================================================
section('A 结构：只增位不改结构');
ok(SEG.length > 600 && SEG.length < 4000, 'A0 回看账段提取', 'len=' + SEG.length);

const A1 = (s) => /var col = v\.length > 2 \? mkNormColor\(v\[2\]\) : '';/.test(s) &&
  /return col \? \[d, c, col\] : \[d, c\];/.test(s);
ok(A1(SEG), 'A1 ★ 第三条只在认出色时产出（没色仍两位，旧账同形）');
hasTeeth('A1 只增位', A1, SEG,
  SEG.replace("return col ? [d, c, col] : [d, c];", "return [d, c, col];"));

const A2 = (s) => /var keep = col \|\| cur\[2\] \|\| '';/.test(s) && /if \(keep\) next\.push\(keep\);/.test(s);
ok(A2(SEG), 'A2 ★ 写侧：没带色保留旧色（不拿空值抹历史），带色才改');
hasTeeth('A2 保留旧色', A2, SEG,
  SEG.replace("var keep = col || cur[2] || '';", "var keep = col;"));
ok(!/box\[k\] = \[day, 1\];/.test(SEG), 'A3 ★ 新条目不再无条件写两位（带色要能落第三位）');
ok(/function mkReviewSeen\(items, key, today, color\)/.test(MARKS), 'A4 入口签名收 color 第 4 参（老调用方三参不破）');
ok(/色取「先到者优先」/.test(MARKS), 'A5 合并语义写进注释（与账本撞键同一句语言）');

// ============================================================
section('B 纯函数真跑');
const box = { old: ['2026-11-01', 3], red: ['2026-11-02', 2, 'r'], none: ['2026-11-03', 1, 'none'] };

const s1 = M.mkReviewSeen(box, 'old', '2026-11-20', 'r');
ok(box.old.length === 3 && box.old[0] === '2026-11-20' && box.old[1] === 4 && box.old[2] === 'r',
  'B1 旧两位账 + 本次带色 → 次数+1、日期跟上、补第三位', J(box.old));

const s2 = M.mkReviewSeen(box, 'red', '2026-11-20');
ok(box.red.length === 3 && box.red[2] === 'r', 'B2 ★ 带色账 + 本次没带色 → 保留旧色（不抹）', J(box.red));

M.mkReviewSeen(box, 'red', '2026-11-21', 'b');
ok(box.red[2] === 'b' && box.red[1] === 4, 'B3 改色 → 第三位跟着更新（用户重标色不算新回看）', J(box.red));

const s4 = M.mkReviewSeen(box, 'fresh', '2026-11-22', 'g');
ok(J(box.fresh) === J(['2026-11-22', 1, 'g']) && s4.color === 'g', 'B4 新条带色 → [今日, 1, 色]', J(box.fresh));

M.mkReviewSeen(box, 'plain', '2026-11-22');
ok(J(box.plain) === J(['2026-11-22', 1]) && box.plain.length === 2,
  'B5 ★ 新条没带色 → 仍是两位（旧格式逐字节兼容，不凭空造空色位）', J(box.plain));

M.mkReviewSeen(box, 'bad', '2026-11-22', 'zzz');
ok(box.bad.length === 2, 'B6 认不出的色键 → 不写第三位（不在账上冒无名色）', J(box.bad));

M.mkReviewSeen(box, 'none', '2026-11-22', 'none');
ok(box.none[2] === 'none', 'B7 显式 none 是可落盘的合法桶（与「没色」区分）', J(box.none));

ok(J(M.mkReviewEntry(['2026-11-19', 2])) === J(['2026-11-19', 2]) &&
  J(M.mkReviewEntry(['2026-11-19', 2, 'r'])) === J(['2026-11-19', 2, 'r']),
  'B8 mkReviewEntry 两位/三位都认（读侧向后兼容）');
ok(M.mkReviewEntry(['2026-11-19', 2, 'zzz']).length === 2 && M.mkReviewEntry('x') === null,
  'B9 坏色退两位 / 非数组当没有（一本坏账不能拖垮漫游）');

ok(J(M.mkReviewMerge(['2026-11-01', 2], ['2026-11-05', 1])) === J(['2026-11-05', 3]),
  'B10 ★ 两侧都没色 → 合并结果仍两位（老门禁契约不破）');
ok(J(M.mkReviewMerge(['2026-11-01', 2, 'r'], ['2026-11-05', 1])) === J(['2026-11-05', 3, 'r']) &&
  J(M.mkReviewMerge(['2026-11-01', 2], ['2026-11-05', 1, 'b'])) === J(['2026-11-05', 3, 'b']),
  'B11 ★ 撞键合并保留色（任一侧有色就带上，不丢历史）');

const pruned = M.mkReviewPrune({ a: ['2026-01-01', 1, 'r'], b: ['2026-06-01', 2, 'g'] }, 1);
ok(Object.keys(pruned).length === 1 && pruned.b[2] === 'g', 'B12 裁剪保留原数组（第三位不被规范化掉）');
ok(M.mkReviewCount({ a: ['2026-01-01', 1, 'r'], b: 'x' }) === 1, 'B13 条数统计不受第三位影响');

// ============================================================
section('C IPC 真跑（临时库：带色上报 → 落盘第三位 → 回读 → 旧账不重写）');
function handlersFor(libPath, single) {
  const h = {};
  M.register({ handle: (n, f) => { h[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    activeLib: () => ({ id: 'l1', path: libPath, single: !!single }),
    diag: () => {},
  });
  return h;
}
const LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3980_gate_'));
const DOC = path.join(LIB, 'a.md');
fs.writeFileSync(DOC, '==第一句划线==\n==第二句划线==\n', 'utf-8');
const RV_FILE = M.mkReviewFileOf(LIB);
const H = handlersFor(LIB);
const K1 = M.mkLedgerKey('a.md', '第一句划线');
const K2 = M.mkLedgerKey('a.md', '第二句划线');
{
  const r = H['marks:reviewSet'](null, {
    items: [{ rel: 'a.md', quote: '第一句划线', color: 'r' }, ['a.md', '第二句划线', 'b']],
  });
  ok(r.ok && r.data.marked === 2, 'C1 带色批量上报 2 条都记上', J(r.data && r.data.marked));
  const j = JSON.parse(fs.readFileSync(RV_FILE, 'utf-8'));
  ok(j.v === 1, 'C2 ★ 账本 v 仍为 1（加位不是改义，老读侧照样能读）');
  ok(j.items[K1].length === 3 && j.items[K1][2] === 'r', 'C3 ★ 对象形态上报带色 → 落第三位', J(j.items[K1]));
  ok(j.items[K2].length === 3 && j.items[K2][2] === 'b', 'C4 ★ 数组第三位形态同样认（[rel, quote, color]）', J(j.items[K2]));

  H['marks:reviewSet'](null, { items: [{ rel: 'a.md', quote: '第一句划线' }] });
  const j2 = JSON.parse(fs.readFileSync(RV_FILE, 'utf-8'));
  ok(j2.items[K1][2] === 'r' && j2.items[K1][1] === 2, 'C5 ★ 本次没带色 → 盘上旧色保留、次数照加', J(j2.items[K1]));

  H['marks:reviewSet'](null, { items: [{ rel: 'a.md', quote: '第一句划线', color: 'o' }] });
  const j3 = JSON.parse(fs.readFileSync(RV_FILE, 'utf-8'));
  ok(j3.items[K1][2] === 'o', 'C6 重标色后回看 → 盘上色跟着更新', J(j3.items[K1]));

  // 预置两条「老版本账」：两位、无第三位，验证不批量重写
  const legacy = JSON.parse(fs.readFileSync(RV_FILE, 'utf-8'));
  legacy.items[M.mkLedgerKey('a.md', '旧账一句')] = ['2026-11-01', 7];
  fs.writeFileSync(RV_FILE, J(legacy), 'utf-8');
  const before = (() => { const x = JSON.parse(fs.readFileSync(RV_FILE, 'utf-8')); return J(x.items[M.mkLedgerKey('a.md', '旧账一句')]); })();
  H['marks:reviewSet'](null, { items: [{ rel: 'a.md', quote: '第一句划线' }] });
  const after = (() => { const x = JSON.parse(fs.readFileSync(RV_FILE, 'utf-8')); return J(x.items[M.mkLedgerKey('a.md', '旧账一句')]); })();
  ok(before === after && JSON.parse(after).length === 2,
    'C7 ★ 旧两位账不被顺带重写（只读不迁移，下次回看那条才补位）', after);

  const lst = H['marks:list'](null, {}).data;
  ok(lst.reviewTotal === 3, 'C8 列表回读把带色条目算进 reviewTotal', 'n=' + lst.reviewTotal);
  const m0 = lst.docs[0].marks.find((m) => m.quote === '第一句划线');
  // 上报次数独立数：C1 / C5 / C6 / C7 各一次 → rc 应为 4（色位不改次数口径）
  ok(m0 && m0.rc === 4 && /^\d{4}-\d{2}-\d{2}$/.test(m0.rv),
    'C9 ★ 带第三位不影响 marks:list 的 rc/rv 读侧（权重照旧）', m0 && (m0.rv + '/' + m0.rc));
}
try { fs.rmSync(LIB, { recursive: true, force: true }); } catch (_) {}

// ============================================================
section('D 渲染层：上报带色 + 文案跟口');
const D1 = (s) => /mrState\.pending\.push\(\{ k: k, rel: it\.rel, quote: it\.quote, color: String\(it\.color \|\| ''\) \}\);/.test(s);
ok(D1(REN), 'D1 ★ 漫游 pending 带上条目当前色');
hasTeeth('D1 上报带色', D1, REN,
  REN.replace("mrState.pending.push({ k: k, rel: it.rel, quote: it.quote, color: String(it.color || '') });",
    "mrState.pending.push({ k: k, rel: it.rel, quote: it.quote });"));
ok(/color: m\.color \|\| '',/.test(REN), 'D2 mrCollectItems 已把 marks 当前色带进条目（复用，不新读库）');

const D3 = (s) => !/只记日期与次数/.test(s);
ok(D3(REN), 'D3 ★ 全库不再有「只记日期与次数」（说了颜色就不能再这么写）');
hasTeeth('D3 文案收敛', D3, REN, REN + "\n// 只记日期与次数\n");
ok((REN.match(/记日期、次数与颜色/g) || []).length === 3, 'D4 ★ 三处用户可见文案同步改口径（恰好 3 处）',
  'n=' + (REN.match(/记日期、次数与颜色/g) || []).length);
ok(/记日期、次数与颜色，不动「忆」的复习进度/.test(REN) && /（记日期、次数与颜色），明天这些划线的出场顺序会跟着变/.test(REN),
  'D5 线索标题 / 漫游提示 / 结算卡三处口径一致');

// ============================================================
section('E 镜像同步与版本钉');
ok(md5(path.join(ROOT, 'renderer.js')) === md5(path.join(ROOT, 'tauri-poc/frontend/renderer.js')),
  'E1 ★ renderer.js 镜像 md5 SAME（Android 包拿到同一份上报逻辑）');
const E2 = (s) => /"version":\s*"3\.99\.2"/.test(s);
ok(E2(PKG) && E2(CONF), 'E2 ★ 版本双真源 = 3.99.2');
hasTeeth('E2 版本双源', E2, PKG, PKG.replace('"version": "3.99.2"', '"version": "0.0.0"'));
ok(/3\.99\.2/.test(BRIDGE), 'E3 ★ bridge.js 版本占位由 copy-frontend 注入 3.99.2');
ok(MIR_REN === REN, 'E4 镜像逐字节一致（防「主工程改了、Tauri 包里没改」）');

console.log('\n========== 汇总 ==========');
console.log('pass=' + pass + ' fail=' + fail + (fail ? '\nFAIL:\n' + fails.map((f) => '  - ' + f).join('\n') : '  ALL GREEN'));
process.exit(fail ? 1 : 0);
