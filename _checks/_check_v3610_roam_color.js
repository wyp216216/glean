/* ============================================================================
 * _check_v3610_roam_color.js —— v3.61.0「漫游按色筛选」专项门禁
 *
 * 背景（2026-11-20 16:52 开发轮）：v3.60.0 之前，回看账只有「时间」一维（多久没看 + 看过几次）。
 *   v3.44.0 已有五色划线、v3.45.0 划线库已有按色 chips，但颜色在「回看」这条主线上还只是装饰。
 *   本轮把颜色做成漫游的筛选键——「今天只翻红的（疑问）」从此是一种复习策略。
 *   Obsidian 有颜色没有复习队列，拾穗有队列没有颜色，这条交叉空白是本轮落点。
 *
 * 覆盖：
 *   §1 通道总账不变（handle 38 / invoke 184·185 / Rust 173 —— 按色筛选是纯前端现算，零新通道）
 *   §2 MR_PURE 三个纯函数 vm 真跑（键归一 / 筛选 / 计数表，含「认不出的色键」兜底）
 *   §3 标签表与划线库 MKF_LABELS 逐字一致（两处色名不许各自漂）
 *   §4 接线与契约（all 快照 / 切色只筛不重扫 / chips 复用 .mk-chip / 0 条置灰 / 结算态不跨色）
 *   §5 样式（v3.61 段在册，零字面色值）
 *   §6 hasTeeth（5 牙：变异 MR_PURE 源码重新求值真跑，不是读源码断言）
 *
 * 纪律：纯 Node、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0;
let fail = 0;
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

const MR = (ren.match(/\/\* MR_PURE_BEGIN \*\/[\s\S]*?\/\* MR_PURE_END \*\//) || [''])[0];
const SECT = (ren.match(/\/\* V3400_ROAM_BEGIN \*\/[\s\S]*?\/\* V3400_ROAM_END \*\//) || [''])[0];

// ============================================================
section('§1 通道总账不变（按色筛选纯前端现算，一个通道都不许顺手开）');
const handleCount = (main.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'main.js ipcMain.handle 恒 38（按色筛选零新通道）', 'n=' + handleCount);
const invParen = (pre.match(/ipcRenderer\.invoke\(/g) || []).length;
ok(invParen === 188, 'preload ipcRenderer.invoke( = 184', 'n=' + invParen);
const invAll = (pre.match(/ipcRenderer\.invoke/g) || []).length;
ok(invAll === 189, 'preload 无括号口径 = 189（v3.97.1 +winSetAlwaysOnTop）', 'n=' + invAll);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数 = 173（本轮回看侧零 Rust 改动）', 'n=' + rustCmds);
ok(!/colorFilter|roamColor|mrColorSet/.test(pre) && !/colorFilter|roamColor|mrColorSet/.test(main),
  '没有为按色筛选偷偷开新通道名');

// ============================================================
section('§2 MR_PURE 纯函数真跑（键归一 / 筛选 / 计数表）');
ok(/function mrColorKeyOf\(/.test(MR) && /function mrFilterByColor\(/.test(MR) && /function mrColorTallies\(/.test(MR),
  '三个纯函数都在 MR_PURE 区（可无 DOM 真跑）');

function build(srcPure) {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(
    'var mkPad2=function(n){var s=String(n);return s.length>=2?s:"0"+s;};'
    + 'function mkDocLabel(d){return String((d&&d.title)||(d&&d.rel)||"");}\n'
    + srcPure
    + '\n;this.__c={mrColorKeyOf,mrFilterByColor,mrColorTallies,MR_COLOR_KEYS,MR_COLOR_LABELS};',
    ctx, { timeout: 8000 }
  );
  return ctx.__c;
}
const c = build(MR);

// 夹具：2 红 / 1 绿 / 1 无颜色 / 1 认不出的色键（必须归到「默认」，不许冒出无名色）
const FIX = [
  { rel: 'a.md', quote: '一', color: 'r' },
  { rel: 'b.md', quote: '二', color: '' },
  { rel: 'c.md', quote: '三', color: 'g' },
  { rel: 'd.md', quote: '四', color: 'r' },
  { rel: 'e.md', quote: '五', color: 'zzz' },
];

ok(c.mrColorKeyOf({ color: 'r' }) === 'r', '键归一：r → r');
ok(c.mrColorKeyOf({ color: '' }) === 'none', '★ 键归一：没标颜色 → none（不是「全部」）');
ok(c.mrColorKeyOf({ color: 'zzz' }) === 'none', '★ 认不出的色键 → none（不造第六色）');
ok(c.mrColorKeyOf(null) === 'none' && c.mrColorKeyOf({}) === 'none', '空条目兜底 → none，不炸');

const fAll = c.mrFilterByColor(FIX, '');
ok(fAll.length === 5, '全部：5 条', 'n=' + fAll.length);
ok(fAll !== FIX, '★ 全部返回副本（调用方洗牌不许改动源快照的引用）');
ok(c.mrFilterByColor(FIX, null).length === 5 && c.mrFilterByColor(FIX, undefined).length === 5, 'color 空值兜底 = 全部');
ok(FIX.map((x) => x.rel).join(',') === 'a.md,b.md,c.md,d.md,e.md', '★ 源数组顺序未被筛动（快照只读）');
const fR = c.mrFilterByColor(FIX, 'r');
ok(fR.length === 2 && fR.every((x) => x.color === 'r'), '红：2 条（a/d）', fR.map((x) => x.rel).join('/'));
const fN = c.mrFilterByColor(FIX, 'none');
ok(fN.length === 2 && fN.every((x) => !x.color || x.color === 'zzz'), '默认：无颜色 + 认不出色键 = 2 条（b/e）',
  fN.map((x) => x.rel).join('/'));
ok(c.mrFilterByColor(FIX, 'g').length === 1, '绿：1 条');
ok(c.mrFilterByColor(FIX, 'b').length === 0 && c.mrFilterByColor(FIX, 'o').length === 0 && c.mrFilterByColor(FIX, 'p').length === 0,
  '库里没有的颜色 → 0 条（不假报）');
ok(c.mrFilterByColor(null, 'r').length === 0 && c.mrFilterByColor(undefined, '').length === 0, 'items 空值兜底不炸');

const tal = c.mrColorTallies(FIX);
ok(tal.length === 7, '计数表固定 7 项（全部 + 默认 + 五色，n=0 也在册）', 'n=' + tal.length);
ok(tal.map((x) => x.k).join(',') === ',none,r,g,b,o,p', '★ 计数表顺序 = MR_COLOR_KEYS 固定序', tal.map((x) => x.k).join(','));
const tn = {}; tal.forEach((x) => { tn[x.k] = x.n; });
ok(tn[''] === 5, '全部计数 = 条目总数', 'n=' + tn['']);
ok(tn.none === 2 && tn.r === 2 && tn.g === 1, '默认 2 / 红 2 / 绿 1（与筛选结果同源）', JSON.stringify(tn));
ok(tn.b === 0 && tn.o === 0 && tn.p === 0, '没有的颜色计数为 0（界面据此置灰，不删按钮）');
ok(tal[0].label === '全部' && tal[1].label === '默认' && tal[2].label === '红 · 重要', '标签表随计数表下发（界面不另抄一份）');
ok(c.mrColorTallies(null).length === 7 && c.mrColorTallies([]).every((x) => x.n === 0), '空列表：7 项全 0，不炸');

// ============================================================
section('§3 标签表与划线库 MKF_LABELS 逐字一致（两处色名不许各自漂）');
function objLiteral(src, name) {
  const i = src.indexOf('var ' + name + ' = {');
  if (i < 0) return '';
  const a = src.indexOf('{', i);
  const b = src.indexOf('};', a);
  if (b < 0) return '';
  return src.slice(a, b + 1).replace(/\s+/g, ' ').trim();
}
const labRoam = objLiteral(MR, 'MR_COLOR_LABELS');
const labMarks = objLiteral(ren, 'MKF_LABELS');
ok(!!labRoam && !!labMarks, '两处标签表都可解析', 'roam=' + labRoam.length + ' marks=' + labMarks.length);
ok(labRoam === labMarks, '★ 漫游色名与划线库色名逐字一致（改一处必须改另一处）');
ok(/MR_COLOR_KEYS = \['', 'none', 'r', 'g', 'b', 'o', 'p'\]/.test(MR),
  "色键集合与 marks:list 的 color 参数同口径（空串 / none / r / g / b / o / p）");

// ============================================================
section('§4 接线与契约（切色只筛不重扫，结算态不跨色）');
ok(/all: \[\], color: ''/.test(SECT), 'mrState 初始含 all 快照与 color 当前色键');
ok(/mrState\.all = list;/.test(SECT), '★ openMarksRoam 每次把全量账快照存进 mrState.all（切色不重扫库）');
ok(/mrState\.color = '';/.test(SECT), '每次开面板回到「全部」（会话内状态不落 settings）');
ok(/chipsRow\.className = 'mk-chips mr-chips'/.test(SECT), '★ chips 行复用 v3.45.0 的 .mk-chips/.mk-chip 胶囊（18 主题零新样式）');
ok(/wrap\.appendChild\(chipsRow\);/.test(SECT) && SECT.indexOf('wrap.appendChild(chipsRow)') < SECT.indexOf('wrap.appendChild(card)'),
  'chips 行在卡片上方（不抢卡片位）');
ok(/var mrPaintChips = function \(\) \{/.test(SECT) && /mrPaintChips\(\);/.test(SECT), 'chips 行有独立建函数并被调用（探针可切片真跑）');
ok(/var mrPaintHint = function \(\) \{/.test(SECT) && (SECT.match(/mrPaintHint\(\);/g) || []).length >= 3,
  'hint 收成函数并被多处调用（切色/开面板共用同一句文案）');
ok(/var mrApplyColor = function \(k\) \{/.test(SECT) && /if \(mrState\.color === k\) return;/.test(SECT),
  '切色入口幂等（点当前色不重排）');
ok(/mrWeightedOrder\(mrFilterByColor\(mrState\.all, k\)/.test(SECT), '★ 切色 = 从全量快照筛 + 加权重排（不重扫库、不重读账）');
ok(/mrState\.idx = 0;/.test(SECT) && /mrState\.done = false;   \/\/ 换范围即开新一轮/.test(SECT),
  '切色重置游标并解除结算态（结算卡不能跨颜色带着走）');
ok(/mrWeightedOrder\(mrFilterByColor\(mrState\.all, mrState\.color\)/.test(SECT)
  && (SECT.match(/mrFilterByColor\(mrState\.all, mrState\.color\)/g) || []).length >= 2,
  '★「换一批」与「再来一轮」都在当前颜色范围内重排（拿全量快照重筛，不在子集上二次洗）');
ok(/chip\.disabled = true;/.test(SECT) && /tt\.n === 0/.test(SECT),
  '★ 0 条的色 chip 置灰（留位置、不让点出空面板）');
ok(/chip\.dataset\.color = tt\.k;/.test(SECT) && /classList\.toggle\('on', cs\[z\]\.dataset\.color === mrState\.color\)/.test(SECT),
  '选中态按 dataset.color 同步（与划线库 chips 同一套判据）');
ok(/mk-dot mk-dot-/.test(SECT), '色点走既有 .mk-dot-* 类（--mk-h-* 派生的色相，零字面色值）');
ok(/MR_COLOR_LABELS\[mrState\.color\]/.test(SECT), '★ 状态行标出当前色筛（「第 1/3 条」不让人误以为丢数据）');
ok(/MR_COLOR_LABELS\[it\.color\]/.test(SECT), '★ 卡片出处行标出色名（按色筛时一眼确认）');
ok(/这个范围里只有 1 条划线/.test(SECT), 'hint 对「筛完只剩 1 条」说实话（不再说「库里只有 1 条」）');
ok(/点上方「全部」/.test(SECT), 'hint 写清怎么回到全库（口径不藏着）');
ok(!/innerHTML/.test(SECT), 'chips 与卡片零 innerHTML（全走 createElement + textContent）');

// ============================================================
section('§5 样式（v3.61 段在册，零字面色值）');
const idx61 = css.indexOf('v3.61.0 漫游按色筛选');
ok(idx61 > 0 && idx61 > css.indexOf('.mr-btn { font-size: 12px; }') && idx61 < css.indexOf('v3.43.0 相近划线'),
  'v3.61 样式段落在漫游基础样式里（.mr-btn 之后、v3.43 相近划线之前）', 'at=' + idx61);
const CSS61 = idx61 > 0 ? css.slice(idx61, idx61 + 900) : '';
ok(/\.mr-chips\b/.test(CSS61), '.mr-chips 容器在册');
ok(/\.mr-chips \.mk-chip:disabled/.test(CSS61), '置灰态在册');
ok(!/#[0-9a-fA-F]{3,8}\b/.test(CSS61), '零字面色值（18 主题自动跟随）');
ok(!/rgba?\(/.test(CSS61), '零 rgba 字面');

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
  let pristine = false;
  let mutated = false;
  try { pristine = probe(build(MR)); } catch (_) { pristine = false; }
  try { mutated = probe(build(src)); } catch (_) { mutated = false; }
  ok(pristine && !mutated, '有牙自证：' + label, 'pristine=' + pristine + ' mutated=' + mutated);
}

// 牙1：「全部」直接返回源数组（副本承诺被拆掉 → 洗牌会改动快照顺序）
teeth('牙1 全部返回副本（改成返回源引用即红）',
  [['if (!c) return a.slice();', 'if (!c) return a;']],
  (x) => x.mrFilterByColor(FIX, '') !== FIX);

// 牙2：键归一不再兜底（空颜色/怪色键会漏出 ''/'zzz' 这类无名键）
teeth('牙2 键归一兜底（去掉 none 归一即红）',
  [["return MR_COLOR_KEYS.indexOf(c) > 1 ? c : 'none';", 'return c;']],
  (x) => x.mrColorKeyOf({ color: '' }) === 'none' && x.mrColorKeyOf({ color: 'zzz' }) === 'none');

// 牙3：计数表的「全部」不按总数算（口径被拆开后 chips 与筛选结果对不上）
teeth('牙3 全部计数 = 条目总数（改成 0 即红）',
  [["cnt[''] = a.length;", "cnt[''] = 0;"]],
  (x) => { const t = {}; x.mrColorTallies(FIX).forEach((y) => { t[y.k] = y.n; }); return t[''] === 5; });

// 牙4：筛选不过滤（全部颜色混进结果 → 「只看红」名不副实）
teeth('牙4 筛选真过滤（去掉判据即红）',
  [['if (mrColorKeyOf(a[i]) === c) out.push(a[i]);', 'out.push(a[i]);']],
  (x) => x.mrFilterByColor(FIX, 'r').length === 2);

// 牙5：色键固定序被打乱（chips 顺序会随数据漂，界面位置记不住）
teeth('牙5 色键固定序（打乱后 chips 顺序漂移）',
  [["var MR_COLOR_KEYS = ['', 'none', 'r', 'g', 'b', 'o', 'p'];", "var MR_COLOR_KEYS = ['', 'r', 'none', 'g', 'b', 'o', 'p'];"]],
  (x) => x.mrColorTallies(FIX)[1].k === 'none');

// ============================================================
console.log('\n----------------------------------------');
if (fail === 0) console.log('\u2713 全部通过 ' + pass + '/' + pass);
else {
  console.log('\u2717 失败 ' + pass + '/' + (pass + fail));
  console.log('失败项：');
  fails.forEach((f) => console.log(' - ' + f));
}
process.exit(fail === 0 ? 0 : 1);
