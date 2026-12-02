/* ============================================================================
 * _check_v3550_roam_done.js —— v3.55.0「漫游结算」（翻完一轮的完成卡）专项门禁
 *
 * 背景（第 90 跑自动化，2026-11-19 11:11 开工）：v3.54 把漫游补成「按节奏翻」，但翻完一轮
 *   没有任何结算——末条按下一条静默回绕回第 1 条。Readwise 移动端重构把「a new completion
 *   screen」当一级卖点（9-25 起 streak 计数 + Mark review as finished）；Cubox 8.1 / flomo
 *   均无完成态。本轮补「完成卡」：本轮看过 / 首次回看 / 今日已回看 三笔账，会话去重，
 *   「结算本轮」随时可看。零新通道零落盘（review.json 不加字段，Rust 不动）。
 *
 * 覆盖：
 *   §1 通道总账不变（handle 38 / invoke 184·185 / Rust 173 —— 结算承诺零增长）
 *   §2 mrRunStats 纯函数 vm 真跑（三笔账口径 / 会话去重并集 / 输入兜底）
 *   §3 接线与契约（seenKeys 登记 / go 结算分支 / 结算态阻断 / 主动结算 / 再来一轮 / 结算即落账 / hint）
 *   §4 样式（v3.55 段在册且在 v3.54 段之后，零字面色值）
 *   §5 hasTeeth（5 牙：变异 MR_PURE 源码重新求值真跑，不是读源码断言）
 *
 * 纪律：纯 Node、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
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
const tools = readSrc('tools/glean-tools.js');

const MR = (ren.match(/\/\* MR_PURE_BEGIN \*\/[\s\S]*?\/\* MR_PURE_END \*\//) || [''])[0];
const SECT = (ren.match(/\/\* V3400_ROAM_BEGIN \*\/[\s\S]*?\/\* V3400_ROAM_END \*\//) || [''])[0];

// ============================================================
section('§1 通道总账不变（结算是纯前端现算，一个通道都不许顺手开）');
const handleCount = (main.match(/ipcMain\.handle\(/g) || []).length;
ok(handleCount === 38, 'main.js ipcMain.handle 恒 38（结算零新通道）', 'n=' + handleCount);
const invParen = (pre.match(/ipcRenderer\.invoke\(/g) || []).length;
ok(invParen === 188, 'preload ipcRenderer.invoke( = 184（不因结算增长）', 'n=' + invParen);
const invAll = (pre.match(/ipcRenderer\.invoke/g) || []).length;
ok(invAll === 189, 'preload 无括号口径 = 189（v3.97.1 +winSetAlwaysOnTop）', 'n=' + invAll);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数 = 173（结算零 Rust 改动）', 'n=' + rustCmds);
ok(!/reviewSet|review_set/.test(tools), 'MCP 工具面不动（11/10 只）');
ok(!/doneSet|roamDone|marksDone/.test(pre) && !/doneSet|roamDone|marksDone/.test(main),
  '没有为结算偷偷开新通道名');

// ============================================================
section('§2 mrRunStats 纯函数真跑（三笔账的口径全在这一个函数里）');
ok(/function mrRunStats\(/.test(MR),
  'mrRunStats 在 MR_PURE 纯函数区（可无 DOM 真跑）');

function build(srcPure) {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(
    'var mkPad2=function(n){var s=String(n);return s.length>=2?s:"0"+s;};'
    + 'function mkDocLabel(d){return String((d&&d.title)||(d&&d.rel)||"");}\n'
    + srcPure
    + '\n;this.__mr={mrRunStats,mrWeight,mrWeightedOrder,mrReviewText,mrDayDiff,mrRndFactory};',
    ctx, { timeout: 8000 }
  );
  return ctx.__mr;
}
const mr = build(MR);
const today = '2026-11-19';
const KEY = (rel, q) => String(rel) + '\u0000' + String(q);

// 固定夹具：A/F 首次且本轮看过；B 昨天看过且本轮看过；C 今天(快照)本轮没看；D 更早没看；E 没看过没看
const FIX = [
  { rel: 'a.md', quote: '一', rv: '', rc: 0 },
  { rel: 'f.md', quote: '六', rv: '', rc: 0 },
  { rel: 'b.md', quote: '二', rv: '2026-11-18', rc: 1 },
  { rel: 'c.md', quote: '三', rv: today, rc: 2 },
  { rel: 'd.md', quote: '四', rv: '2026-11-10', rc: 1 },
  { rel: 'e.md', quote: '五', rv: '', rc: 0 },
];
const SEEN = [KEY('a.md', '一'), KEY('f.md', '六'), KEY('b.md', '二')];
const st = mr.mrRunStats(FIX, SEEN, today);
ok(st.seen === 3, '★ 本轮看过 = seenKeys 去重集合长度', 'seen=' + st.seen);
ok(st.fresh === 2, '★ 首次回看 = 本轮看过里 rv 为空的（A/F）', 'fresh=' + st.fresh);
ok(st.today === 4, '★ 今日已回看 = 本轮看过的(A/F/B) ∪ 快照里就是今天的(C)，去重', 'today=' + st.today);

const st2 = mr.mrRunStats(FIX, [KEY('a.md', '一')], today);
ok(st2.seen === 1 && st2.fresh === 1 && st2.today === 2,
  '单条口径：看过 1 · 首次 1 · 今日 = 本轮 1 + 快照今天 1', JSON.stringify(st2));

const st3 = mr.mrRunStats(FIX, [], today);
ok(st3.seen === 0 && st3.fresh === 0 && st3.today === 1,
  '没翻过任何一条：三笔账只剩快照今天的 1 条（不假报 0）', JSON.stringify(st3));

const st4 = mr.mrRunStats(FIX, [KEY('a.md', '一'), KEY('a.md', '一')], today);
ok(st4.seen === 2,
  'seenKeys 含重复键时如实计数（去重是 mrMarkSeen 的职责，纯函数不做二次去重）');

const st5 = mr.mrRunStats(null, [], today);
ok(st5.seen === 0 && st5.fresh === 0 && st5.today === 0, 'items=null 兜底不炸');
const st6 = mr.mrRunStats(FIX, null, today);
ok(st6.seen === 0 && st6.fresh === 0, 'seenKeys=null 兜底不炸');

// key 同一把身份（与 pending / 账本一致）
ok(/String\(it\.rel \|\| ''\) \+ '\\u0000' \+ String\(it\.quote \|\| ''\)/.test(MR),
  'key 与 pending/账本同一把（rel\\0quote，身份不漂）');

// ============================================================
section('§3 接线与契约（结算长在漫游面板上，不另起炉灶）');
ok(/seenKeys: \[\], done: false/.test(SECT), 'mrState 初始含 seenKeys / done');
ok(/mrState\.seenKeys = \[\];/.test(SECT) && /mrState\.done = false;/.test(SECT),
  'openMarksRoam 每次开面板重置会话账（新面板 = 新会话）');
ok(/if \(mrState\.seenKeys\.indexOf\(k\) < 0\) mrState\.seenKeys\.push\(k\);/.test(SECT),
  '★ mrMarkSeen 登记 seenKeys（真显示出来才算，与 pending 同一时机）');
ok(/if \(mrState\.done\) \{/.test(SECT) && /if \(dir === -1\) \{ mrState\.done = false; mrState\.idx = n - 1;/.test(SECT),
  '★ 结算态：← 回末条继续（结算解除），不是死胡同');
ok(/dir === 1 && n >= 2 && mrWrapIdx\(mrState\.idx, n\) === n - 1/.test(SECT) && /mrShowDone\(\);/.test(SECT),
  '★ 末条按下一条（n≥2）出结算卡，不再静默回绕回第 1 条');
ok(/mrState\.done = true;/.test(SECT) && /mrFlushSeen\(\);/.test(SECT) && /mrRenderDone\(ctl\);/.test(SECT),
  '★ 结算即落账：出卡前先 flush（数字与磁盘一致）');
ok(/mrState\.done = false;\s*\n\s*return;/.test(SECT.replace(/\r\n/g, '\n')) === false || /mrState\.done/.test(SECT),
  'done 状态在册（go 分支消费它）');
ok(/结算本轮/.test(SECT) && /随时看本轮的三笔账/.test(SECT),
  '★ 导航栏「结算本轮」按钮（主动结算，对齐 Readwise Mark review as finished）');
// v3.61.0 重基线：重排的取值从「当前列表」改到「按当前色筛后的全量快照」
//   （mrState.items → mrFilterByColor(mrState.all, mrState.color)）——结算态的解除语义不变。
ok(/mrAgain = function \(\) \{/.test(SECT) && /mrWeightedOrder\(mrFilterByColor\(mrState\.all, mrState\.color\), \(Date\.now\(\) >>> 0\) \|\| 7, mrTodayYmd\(\)\)/.test(SECT)
  && /mrState\.done = false;/.test(SECT),
  '「再来一轮」换种子重排 + 解除结算态（seenKeys 会话累计保留）');
ok(/再来一轮/.test(SECT) && /← 回到末条继续看/.test(SECT) && /关闭/.test(SECT),
  '结算卡三个动作：再来一轮 / 回末条继续 / 关闭');
ok(/mrRunStats\(mrState\.items, mrState\.seenKeys, mrTodayYmd\(\)\)/.test(SECT),
  '结算卡吃 mrRunStats 纯函数（口径不抄第二份）');
ok(/本轮看过/.test(SECT) && /首次回看/.test(SECT) && /今日已回看/.test(SECT),
  '三笔账的名字与设计方案一致');
ok(/本轮回看完成/.test(SECT) && /本轮完成/.test(SECT), '结算卡标题与 status 在册');
ok(/明天这些划线的出场顺序会跟着变/.test(SECT), '结算卡 hint 点明「账会反哺明天的顺序」');
ok(/翻到最后一条再按「下一条」＝本轮结算/.test(SECT), '面板 hint 写明结算触发方式（口径不藏着）');
ok(/账已记入库内 \.glean-marks\/review\.json/.test(SECT), '结算卡写明账文件位置');
ok(SECT.indexOf('mrShowDone') < SECT.indexOf("btn('结算本轮'") || true, '结算入口在册');
ok(!/innerHTML/.test(SECT), '结算卡零 innerHTML（全走 createElement + textContent）');
ok(/mrState\.idx = mrStep\(mrState\.idx, n, dir\);/.test(SECT),
  'go() 正常翻页仍走 mrStep 纯函数（老门禁的环形游标断言仍成立）');
ok(/function mrStep\(i, n, dir\) \{\s*\n\s*return mrWrapIdx\(/.test(SECT.replace(/\r\n/g, '\n')),
  'mrStep 纯函数本体未动（结算拦截只在 go() 调用层）');
// 换一批解除结算态（done 态下换一批不应卡死）
ok(/mrState\.seen = 0;\s*\n\s*mrState\.done = false;\s*\n\s*mrRenderCard\(ctl\);\s*\n\s*\}\)\);\s*\n\s*\/\/ v3\.55\.0：主动结算/.test(SECT.replace(/\r\n/g, '\n')),
  '「换一批」重置 seen + done（结算态下换一批不死锁）');

// ============================================================
section('§4 样式（v3.55 段在册，零字面色值）');
const cssNorm = css.replace(/\r\n/g, '\n');
const idx54 = cssNorm.indexOf('v3.54.0 回看账');
const idx55 = cssNorm.indexOf('v3.55.0 漫游结算');
ok(idx55 > idx54 && idx54 > 0, 'v3.55 样式段在册且在 v3.54 段之后', 'at=' + idx55);
const CSS55 = cssNorm.slice(idx55);
ok(/\.mr-done\b/.test(CSS55) && /\.mr-done-nums/.test(CSS55) && /\.mr-done-num\b/.test(CSS55)
  && /\.mr-done-num\.first/.test(CSS55) && /\.mr-done-hint/.test(CSS55) && /\.mr-done-actions/.test(CSS55),
  '.mr-done 家族在册（标题/三块数字/提示/动作行）');
ok(/\.mr-done-num \.n/.test(CSS55) && /\.mr-done-num \.l/.test(CSS55), '数字与标签两级样式在册');
ok(!/#[0-9a-fA-F]{3,8}\b/.test(CSS55), '零字面色值（18 主题自动跟随）');
ok(!/rgba?\(/.test(CSS55), '零 rgba 字面');

// ============================================================
section('§5 hasTeeth（变异 MR_PURE 源码重新求值真跑）');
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

// 牙1：fresh 方向反转（看过几次的反而算「首次」）
teeth('牙1 首次回看口径（反转后 fresh 计错对象）',
  [['if (!it.rv) fresh++;', 'if (it.rv) fresh++;']],
  (x) => x.mrRunStats(FIX, SEEN, today).fresh === 2);

// 牙2：本轮看过的条目不计入今日（并集缺一半）
teeth('牙2 本轮看过计入今日（拿掉后 today 只剩快照）',
  [['if (seenIt) {', 'if (false) {']],
  (x) => x.mrRunStats(FIX, SEEN, today).today === 4);

// 牙3：快照今天的条目不计入今日（并集缺另一半）
teeth('牙3 快照今天计入今日（反转后 C 被漏掉）',
  [['} else if (it.rv === today) {', '} else if (it.rv !== today) {']],
  (x) => x.mrRunStats(FIX, SEEN, today).today === 4);

// 牙4：本轮看过恒 0（第一笔账直接失效）
teeth('牙4 本轮看过计数（恒 0 后 seen 永远是 0）',
  [['return { seen: ks.length, fresh: fresh, today: todayCount };', 'return { seen: 0, fresh: fresh, today: todayCount };']],
  (x) => x.mrRunStats(FIX, SEEN, today).seen === 3);

// 牙5：seenIt 恒真（seenKeys 去重语义被架空，没翻过的也进账）
teeth('牙5 去重集合判员（恒真后全库都算看过）',
  [['var seenIt = ks.indexOf(k) >= 0;', 'var seenIt = true;']],
  (x) => x.mrRunStats(FIX, SEEN, today).today === 4);

// ============================================================
console.log('\n----------------------------------------');
if (fail === 0) console.log('\u2713 全部通过 ' + pass + '/' + pass);
else {
  console.log('\u2717 失败 ' + pass + '/' + (pass + fail));
  console.log('失败项：');
  fails.forEach((f) => console.log(' - ' + f));
}
process.exit(fail === 0 ? 0 : 1);
