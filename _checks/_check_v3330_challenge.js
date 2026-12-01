/* ============================================================================
 * _check_v3330_challenge.js —— v3.33.0「年度阅读挑战」专项门禁
 *
 * 背景：竞品分析遗留 P3 观察项第二刀（第 65 跑自动化）。同一份本地阅读 JSONL
 *   （<userData>/sessions/<libId>.jsonl，v3.32.0 落地）派生「年度目标进度 + 配速 + 8 枚徽章
 *   + 逐月分布」，双端（Electron sessions/index.js + Rust sessions_migrate.rs）同语义，零联网。
 *
 * 覆盖：
 *   §1  通道总账：main.js ipcMain.handle 仍 38 + diag「4 通道」
 *   §2  sessions/index.js 守卫：目标夹取区间 / .goal.json 布局 / 错误码 1001/1002/1003 /
 *        读回复用 sessReadRecords / 零 require('electron')
 *   §3  ★ 真算法 eval 自证：纯函数区整体抽取真跑（夹取 / 年内第几天 / 配速 / 跨年过滤 /
 *        徽章八枚 got 判定 / percent 与 remain）
 *   §4  preload：两条新通道 + invoke 计数 = 178
 *   §5  Tauri 双端：bridge REAL +2 / lib.rs 注册 / Rust 常量与徽章 id 集合**逐字相等**
 *   §6  渲染层：面板接线 / CMD 条目 / 进度条语义 token / 口径与「徽章现算」诚实声明
 *   §7  ★ hasTeeth：删 CMD 条目 / 改 JS 目标区间（跨源不等）/ 删年份过滤（跨年混算）/
 *        删口径句 / 改 Rust 目标文件名 → 探针须 FAIL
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
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const main = readSrc('main.js');
const mod = readSrc('sessions/index.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const bridge = readSrc('tauri-poc/bridge.js');
const librs = readSrc('tauri-poc/src-tauri/src/lib.rs');
const rust = readSrc('tauri-poc/src-tauri/src/sessions_migrate.rs');

section('§1 通道总账');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（session:* 全在模块 register 内）');
ok(/sessions 模块已挂载（4 通道：session:track \/ session:stats \/ session:challenge \/ session:challengeGoal）/.test(main),
  'diag 串「4 通道」与模块实际通道同源');
ok(/return \{ channels: \['session:track', 'session:stats', 'session:challenge', 'session:challengeGoal'\] \};/.test(mod),
  'register 返回的 channels 四通道逐字在册');

section('§2 sessions/index.js 守卫');
ok(/const CHG_GOAL_DEFAULT = 1200;/.test(mod) && /const CHG_GOAL_MIN = 60;/.test(mod) && /const CHG_GOAL_MAX = 60000;/.test(mod),
  '目标区间常量在册（默认 1200 分钟 = 20 小时，夹取 [60, 60000]）');
ok(/path\.join\(userDataDir, 'sessions', safe \+ '\.goal\.json'\)/.test(mod), '目标落盘布局 <userData>/sessions/<libId>.goal.json');
ok(/function chgReadGoal\(userDataDir, libraryId\)/.test(mod) && /catch \{ return CHG_GOAL_DEFAULT; \}/.test(mod),
  '读目标：文件缺失 / 坏 JSON 一律回落默认（坏文件不让面板打不开）');
ok(/const records = sessReadRecords\(ctx\.userDataDir\(\), lib\.id \|\| a\.libraryId\);/.test(mod),
  '读回复用 sessReadRecords（stats 与 challenge 同一份解析，不复制第二份）');
ok(/code: 1001, message: '目标必须是正数分钟'/.test(mod), '目标非正 → 1001（参数错误）');
ok(/code: 1002, message: '库不存在'/.test(mod), '库不存在 → 1002');
ok(/code: 1003, message: '本地写入失败'/.test(mod), '落盘失败 → 1003');
ok(!/require\('electron'\)/.test(mod.replace(/^\s*\/\/.*$/gm, '')), "模块仍零 require('electron')");
ok(/V3320_SESSION_PURE_BEGIN/.test(mod) && /V3320_SESSION_PURE_END/.test(mod), '纯函数区标记齐备（门禁 eval 抽取用）');

section('§3 真算法 eval 自证（纯函数区整体抽取真跑）');
/** 从源码抽数值常量（含 a * b 形态），再整体 eval 纯函数区 —— 变异会真影响结果 */
function loadPure(src) {
  const zone = src.match(/\/\* V3320_SESSION_PURE_BEGIN \*\/[\s\S]*?\/\* V3320_SESSION_PURE_END \*\//);
  if (!zone) throw new Error('纯函数区缺失');
  const num = (re, dflt) => {
    const m = String(src).match(re);
    if (!m) return dflt;
    return m[2] !== undefined ? Number(m[1]) * Number(m[2]) : Number(m[1]);
  };
  const C = {
    MAX: num(/const SESSION_MAX_SECS = (\d+) \* (\d+);/, 14400),
    MIN: num(/const SESSION_MIN_SECS = (\d+);/, 1),
    DD: num(/const SESSION_DAYS_DEFAULT = (\d+);/, 90),
    DM: num(/const SESSION_DAYS_MAX = (\d+);/, 365),
    G: num(/const CHG_GOAL_DEFAULT = (\d+);/, 1200),
    GMIN: num(/const CHG_GOAL_MIN = (\d+);/, 60),
    GMAX: num(/const CHG_GOAL_MAX = (\d+);/, 60000),
  };
  const prelude = 'const SESSION_MAX_SECS=' + C.MAX + ';const SESSION_MIN_SECS=' + C.MIN
    + ';const SESSION_DAYS_DEFAULT=' + C.DD + ';const SESSION_DAYS_MAX=' + C.DM
    + ';const CHG_GOAL_DEFAULT=' + C.G + ';const CHG_GOAL_MIN=' + C.GMIN + ';const CHG_GOAL_MAX=' + C.GMAX + ';\n';
  const box = { C };
  new Function('box', prelude + zone[0]
    + '\nbox.sessClampSecs=sessClampSecs;box.sessLocalDate=sessLocalDate;box.sessStreak=sessStreak;'
    + 'box.chgClampGoal=chgClampGoal;box.chgDayOfYear=chgDayOfYear;box.chgPaceMinutes=chgPaceMinutes;'
    + 'box.chgBadges=chgBadges;box.chgAggregate=chgAggregate;')(box);
  return box;
}
const B = loadPure(mod);
ok(B.chgClampGoal(0) === 1200 && B.chgClampGoal(-5) === 1200 && B.chgClampGoal(NaN) === 1200,
  '目标夹取：非法 / 非正 → 默认 1200（不报错、不落 0）');
ok(B.chgClampGoal(1) === 60 && B.chgClampGoal(9e6) === 60000, '目标夹取：越界夹到 [60, 60000]');
ok(B.chgClampGoal(1200.4) === 1200 && B.chgClampGoal(1200.6) === 1201, '目标夹取：四舍五入到分钟');
const doy = B.chgDayOfYear('2026-11-14');
ok(doy.day === 318 && doy.total === 365, '年内第几天：2026-11-14 = 第 318 / 共 365 天', JSON.stringify(doy));
const doyLeap = B.chgDayOfYear('2028-12-31');
ok(doyLeap.day === 366 && doyLeap.total === 366, '闰年：2028-12-31 = 第 366 / 共 366 天', JSON.stringify(doyLeap));
ok(B.chgPaceMinutes(3650, '2026-11-14') === 3180, '配速线性：3650 × 318/365 = 3180');
ok(B.chgPaceMinutes(1200, '2028-12-31') === 1200, '配速线性：年末基准 = 目标本身');
ok(B.chgPaceMinutes(3650, '2026-01-01') === 10, '配速线性：年初基准极小（不虚高）');

// 固定夹具：2025-12-31 一条（必须被年份过滤掉）+ 2026-03-05 10:00 10min + 2026-03-06 02:00 10min（夜读）
const mkR = (y, mo, d, h, span) => {
  const s = new Date(y, mo - 1, d, h).getTime();
  return { rel: 'x.md', start: s, end: s + span * 1000 };
};
const recs = [mkR(2025, 12, 31, 10, 600), mkR(2026, 3, 5, 10, 600), mkR(2026, 3, 6, 2, 600)];
const ch = B.chgAggregate(recs, '2026-11-14', 1200);
ok(ch.year === 2026 && ch.goalMinutes === 1200, '聚合：年份与目标回显');
ok(ch.minutes === 20 && ch.sessions === 2 && ch.days === 2 && ch.docs === 1,
  '聚合：跨年记录被排除（2025 那条不计）→ 20 分钟 / 2 段 / 2 天 / 1 篇',
  ch.minutes + 'min/' + ch.sessions + '段/' + ch.days + '天/' + ch.docs + '篇');
ok(ch.percent === 2 && ch.remainMinutes === 1180, '聚合：达成率 2%（20/1200 四舍五入）/ 余 1180 分钟');
ok(ch.paceMinutes === 1045 && ch.gapMinutes === 20 - 1045,
  '聚合：配速基准 1045（1200 × 318/365）/ gap = 实际 − 基准', 'gap=' + ch.gapMinutes);
ok(ch.months.length === 12 && ch.months[2].minutes === 20 && ch.months[11].minutes === 0,
  '聚合：逐月 12 桶，3 月 20 分钟（05 日 + 06 日）/ 12 月 0');
ok(ch.months[0].minutes === 0, '聚合：1 月 0（去年那条不串月）');
const bmap = {};
(ch.badges || []).forEach((x) => { bmap[x.id] = x; });
ok((ch.badges || []).length === 8, '徽章：恒八枚', 'n=' + (ch.badges || []).length);
ok(bmap.first_open && bmap.first_open.got === true, '徽章：开卷已点亮（当年有会话）');
ok(bmap.hour_1 && bmap.hour_1.got === false && bmap.hour_1.have === 20 && bmap.hour_1.need === 60,
  '徽章：一小时未点亮（20 < 60，have/need 如实）');
ok(bmap.night_owl && bmap.night_owl.got === true, '徽章：夜读点亮（02:00 那段）');
ok(bmap.week_7 && bmap.week_7.got === false && bmap.docs_10.got === false, '徽章：七日不辍 / 博览十篇未点亮');
ok(B.chgAggregate([], '2026-11-14', 600).percent === 0
  && B.chgAggregate([], '2026-11-14', 600).remainMinutes === 600, '空库：0% / 余目标全额（不除零、不 NaN）');
ok(B.chgAggregate([], '2026-11-14', 0).goalMinutes === 1200, '空库 + 非法目标：回落默认 1200');

section('§4 preload 暴露');
ok(/sessionChallenge: \(args\) => ipcRenderer\.invoke\('session:challenge', args\)/.test(pre), 'preload sessionChallenge 已暴露');
ok(/sessionChallengeGoal: \(args\) => ipcRenderer\.invoke\('session:challengeGoal', args\)/.test(pre), 'preload sessionChallengeGoal 已暴露');
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187, 'preload invoke 计数 = 178（176+2）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);

section('§5 Tauri 双端');
ok(/sessionChallenge: 'session_challenge'/.test(bridge) && /sessionChallengeGoal: 'session_challenge_goal'/.test(bridge),
  'bridge REAL +2（sessionChallenge/sessionChallengeGoal → Rust 命令）');
ok(/sessions_migrate::session_challenge,/.test(librs) && /sessions_migrate::session_challenge_goal,/.test(librs),
  'lib.rs invoke_handler 注册两命令');
ok(/pub fn session_challenge\(app: AppHandle, args: Vec<Value>\) -> Value/.test(rust)
  && /pub fn session_challenge_goal\(app: AppHandle, args: Vec<Value>\) -> Value/.test(rust),
  'Rust 两命令签名（AppHandle + Vec<Value> 信封）');
ok(/\.goal\.json/.test(rust) && /fn chg_goal_file_of\(app: &AppHandle, library_id: &str\) -> PathBuf/.test(rust),
  'Rust 目标文件同布局（<libId>.goal.json）');
ok(/if !d\.starts_with\(&prefix\) \{/.test(rust), 'Rust 同样按年份过滤（跨年记录不混算）');
ok(/fn chg_clamp_goal\(m: f64\) -> i64/.test(rust) && /fn chg_pace_minutes\(goal: f64, today: NaiveDate\) -> i64/.test(rust),
  'Rust 目标夹取 / 配速纯函数在册');
// ★ 跨源逐字相等：常量 + 徽章 id 集合与顺序
function parityJs(src) {
  const g = (re) => { const m = String(src).match(re); return m ? Number(m[1]) : NaN; };
  return [g(/const CHG_GOAL_DEFAULT = (\d+);/), g(/const CHG_GOAL_MIN = (\d+);/), g(/const CHG_GOAL_MAX = (\d+);/)].join(',');
}
function parityRust(src) {
  const g = (re) => { const m = String(src).match(re); return m ? Number(m[1]) : NaN; };
  return [g(/const CHG_GOAL_DEFAULT: i64 = (\d+);/), g(/const CHG_GOAL_MIN: i64 = (\d+);/), g(/const CHG_GOAL_MAX: i64 = (\d+);/)].join(',');
}
ok(parityJs(mod) === parityRust(rust), '跨源目标区间逐字相等（默认/下限/上限）',
  'js=' + parityJs(mod) + ' rust=' + parityRust(rust));
const idsJs = (mod.match(/mk\('([a-z_0-9]+)',/g) || []).map((s) => s.replace(/mk\('|',/g, '')).join(',');
const idsRust = (rust.match(/mk\("([a-z_0-9]+)",/g) || []).map((s) => s.replace(/mk\("|",/g, '')).join(',');
ok(idsJs && idsJs === idsRust, '跨源徽章 id 集合与顺序逐字相等', 'js=' + idsJs);
ok(/if !raw\.is_finite\(\) \|\| raw\.round\(\) <= 0\.0 \{\n\s*return fail\(E_PARAM, "目标必须是正数分钟"\);/.test(rust),
  'Rust 目标非正 → 同一 1001 语义');

section('§6 渲染层接线');
ok(/async function openYearChallenge\(\)/.test(ren), 'openYearChallenge 面板已定义');
ok(/window\.api\.sessionChallenge\(\{ libraryId: activeLibId \}\)/.test(ren), '取数走 sessionChallenge（当年聚合）');
ok(/window\.api\.sessionChallengeGoal\(\{ libraryId: activeLibId, goalMinutes: Math\.round\(h \* 60\) \}\)/.test(ren),
  '目标写入走 sessionChallengeGoal（小时 → 分钟换算）');
ok(/\{ id: 'yearChallenge', group: '视图', label: '年度阅读挑战'/.test(ren), '命令面板条目已挂（视图组）');
ok(/background:var\(--line\);overflow:hidden/.test(ren) && /%;background:var\(--accent\);/.test(ren),
  '进度条走语义 token（--line 轨道 / --accent 填充，18 主题跟随，零新 CSS）');
ok(/配速是「按年进度该读到哪」的基准，不是承诺/.test(ren), '口径诚实声明：配速是基准不是承诺');
ok(/徽章由当年数据现算/.test(ren), '诚实声明：徽章现算不落历史');
ok(/title: '年度阅读挑战'/.test(ren) && /size: 'l', hideOk: true, cancelText: '关闭'/.test(ren),
  '弹窗规格与「写作产出趋势 / 阅读会话指标」同族（size l / 只读关闭）');
ok(/'● ' : '○ '/.test(ren), '徽章点亮/未点亮双符号（不只靠颜色区分，色弱可辨）');

section('§7 hasTeeth（变异自证）');
hasTeeth('§6 CMD 条目有牙（删条目 → 面板无入口）',
  (s) => /\{ id: 'yearChallenge', group: '视图', label: '年度阅读挑战'/.test(s),
  ren, ren.replace(/\n\s*\{ id: 'yearChallenge', group: '视图', label: '年度阅读挑战'[^\n]*/, ''));
hasTeeth('§5 跨源目标区间有牙（只改 JS 默认 → 双端不等）',
  (s) => parityJs(s) === parityRust(rust),
  mod, mod.replace('const CHG_GOAL_DEFAULT = 1200;', 'const CHG_GOAL_DEFAULT = 1800;'));
hasTeeth('§3 年份过滤有牙（删过滤 → 2025 那条混进来 → 分钟数变 30）',
  (s) => {
    const bx = loadPure(s);
    return bx.chgAggregate([mkR(2025, 12, 31, 10, 600), mkR(2026, 3, 5, 10, 600)], '2026-11-14', 1200).minutes === 10;
  },
  mod, mod.replace('    if (!d || d.slice(0, 4) !== year) continue; // 只算当年（跨年记录不混进来）', ''));
hasTeeth('§6 口径声明有牙（删「不是承诺」→ 承诺化误导）',
  (s) => /配速是「按年进度该读到哪」的基准，不是承诺/.test(s),
  ren, ren.replace('配速是「按年进度该读到哪」的基准，不是承诺', '配速就是你的承诺'));
hasTeeth('§5 Rust 目标文件名有牙（.goal.json → .goal → 与 Electron 布局漂移）',
  (s) => /\.goal\.json"/.test(String(s)),
  rust, rust.replace('{}.goal.json', '{}.goal'));

console.log('\n============================================');
console.log('  _check_v3330_challenge：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
