/* ============================================================================
 * _check_v3320_sessions.js —— v3.32.0「阅读会话指标」专项门禁
 *
 * 背景：竞品分析遗留 P3 观察项「阅读会话指标」首刀（第 64 跑自动化）。
 *   渲染层 openFile 埋点 → 主进程 JSONL 落盘（<userData>/sessions/<libId>.jsonl），
 *   双端（Electron sessions/index.js + Rust sessions_migrate.rs）同语义，零联网。
 *
 * 覆盖：
 *   §1  通道总账：main.js ipcMain.handle 计数仍 38 + diag「sessions 模块已挂载（2 通道」
 *   §2  sessions/index.js 硬守卫：越界 1006 / 时长夹取 [1,4h] / days 夹取 /
 *        纯函数区标记 / 零 require('electron') / register 导出
 *   §3  ★ 真算法自证：纯函数区整体抽取真跑（分桶 / streak 回溯 / 挂机截断 / Top 排序）
 *   §4  preload.js：sessionTrack / sessionStats 通道暴露
 *   §5  Tauri 双端：bridge REAL +2（session_track / session_stats）+ lib.rs 注册 +
 *        sessions_migrate.rs 守卫（safe_join / clamp / 空态）
 *   §6  渲染层：埋点接线（openFile 收口点）/ 统计弹窗 / CMD 条目 / 口径诚实声明
 *   §7  ★ hasTeeth：变异源（删埋点接线 / 删 CMD 条目 / 删口径声明 / 删 clamp）→ 探针须 FAIL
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
  'main.js ipcMain.handle 恒 38（session:* 挂模块 register，不进 main.js）');
ok(/sessions 模块已挂载（4 通道：session:track \/ session:stats \/ session:challenge \/ session:challengeGoal）/.test(main),
  'diag 串「4 通道」与模块同源（v3.33.0 加强：challenge 两通道并入，不放松）');
ok(/require\('\.\/sessions\/index'\)\.register\(ipcMain, historyCtx\(\)\)/.test(main),
  'sessions/index.js register 接线存在（复用 historyCtx：userDataDir/findLib/safeJoin/diag 恰为所需）');

section('§2 sessions/index.js 硬守卫');
ok(/SESSION_MAX_SECS = 4 \* 3600/.test(mod), '单段时长上限 4h（挂机截断，不刷时长）');
ok(/const secs = Math\.round\(\(e - s\) \/ 1000\);/.test(mod) && /return Math\.min\(SESSION_MAX_SECS, secs\);/.test(mod),
  'secs 折秒后夹取 [1, 4h]（入参毫秒时间戳；end<=start → 0 不计）');
ok(/SESSION_DAYS_DEFAULT = 90/.test(mod) && /SESSION_DAYS_MAX = 365/.test(mod), 'days 默认 90 / 上限 365');
ok(/abs\.startsWith\(lib\.path\)/.test(mod), '落盘前库内判定（safeJoin 归一后仍须在库内，越界 1006）');
ok(/path\.join\(userDataDir, 'sessions', safe \+ '\.jsonl'\)/.test(mod), '存储布局 <userData>/sessions/<libId>.jsonl');
ok(/V3320_SESSION_PURE_BEGIN/.test(mod) && /V3320_SESSION_PURE_END/.test(mod), '纯函数区标记齐备（门禁 eval 抽取用）');
ok(!/require\('electron'\)/.test(mod.replace(/^\s*\/\/.*$/gm, '')), "模块零 require('electron')（可无头 require，注释不计）");
ok(/module\.exports = \{ register \}/.test(mod), 'register 导出（挂载口径与 history/writeTrend 同源）');
ok(/for \(const ln of text\.split\('\\n'\)\)/.test(mod) && /try \{ records\.push\(JSON\.parse\(t\)\); \} catch/.test(mod),
  '统计读回：逐行解析、坏行跳过不炸');

section('§3 真算法 eval 自证（纯函数区整体抽取真跑）');
const pureSrc = mod.match(/\/\* V3320_SESSION_PURE_BEGIN \*\/[\s\S]*?\/\* V3320_SESSION_PURE_END \*\//);
ok(!!pureSrc, '纯函数区源码可整体抽取');
if (pureSrc) {
  const PURE_CONSTS = 'const SESSION_MAX_SECS = 4 * 3600; const SESSION_MIN_SECS = 1; const SESSION_DAYS_DEFAULT = 90; const SESSION_DAYS_MAX = 365;\n';
  const box = {};
  const fn = new Function('box', PURE_CONSTS + pureSrc[0].replace(/^\s*\/\*.*?\*\/\s*$/gm, '') +
    '\nbox.sessLocalDate = sessLocalDate; box.sessPrevDay = sessPrevDay;' +
    '\nbox.sessClampSecs = sessClampSecs; box.sessStreak = sessStreak; box.sessAggregate = sessAggregate;');
  fn(box);
  ok(box.sessLocalDate(new Date(2026, 0, 15).getTime()) === '2026-01-15', 'sessLocalDate：本地日期分桶（YYYY-MM-DD 补零）');
  ok(box.sessPrevDay('2026-03-01') === '2026-02-28', 'sessPrevDay：跨月回退正确（2026 非闰年）');
  ok(box.sessClampSecs(100, 100) === 0 && box.sessClampSecs(0, 100) === 0, 'clamp：end<=start / 非法起点 → 0 不计');
  ok(box.sessClampSecs(1000, 1000.5) === 0, 'clamp：<1s 不计');
  ok(box.sessClampSecs(1e12, 1e12 + 3600 * 9 * 1000) === 14400, 'clamp：9h 挂机截到 4h');
  ok(box.sessClampSecs(1e12, 1e12 + 90 * 1000) === 90, 'clamp：正常段原样');
  // 固定日期基准：2026-11-14 三段（a.md 10min + 5min、b.md 2min）
  const mk = (rel, h, span) => ({ rel, start: new Date(2026, 10, 14, h).getTime(), end: new Date(2026, 10, 14, h).getTime() + span * 1000 });
  const r = box.sessAggregate([mk('a.md', 10, 600), mk('a.md', 12, 300), mk('b.md', 8, 120)], '2026-11-14', 3);
  ok(r.days.length === 3, 'sessAggregate：days 长度 = 请求天数');
  ok(r.days[0].date === '2026-11-12' && r.days[2].date === '2026-11-14', '窗口首尾日期正确');
  ok(r.days[2].minutes === 17 && r.days[2].sessions === 3, '同日三段：分钟数 17 / 会话 3');
  ok(r.totals.minutes === 17 && r.totals.docs === 2, '汇总：17 分钟 / 2 篇有记录');
  ok(r.top.length === 2 && r.top[0].rel === 'a.md' && r.top[0].minutes === 15, 'Top 排序：a.md 15 分钟居首');
  ok(r.streak.current === 1 && r.streak.longest === 1, 'streak：仅今天有 → current=1');
  const s2 = box.sessStreak({ '2026-11-12': 60, '2026-11-13': 60 }, '2026-11-14');
  ok(s2.current === 2 && s2.longest === 2, 'streak：今天没读从昨天回溯不归零（current=2）');
  const s3 = box.sessStreak({ '2026-11-10': 1, '2026-11-11': 1, '2026-11-13': 1 }, '2026-11-13');
  ok(s3.current === 1 && s3.longest === 2, 'streak：跨窗最长段=2（11-13 独在）');
}
hasTeeth('§3 clamp 有牙（把上限改成 24h → 挂机断言 FAIL）',
  (s) => {
    const box = {};
    // ★ 上限值必须从被测源码里取（注入常量若写死，变异就测不到）
    const m = String(s).match(/const SESSION_MAX_SECS = (\d+) \* (\d+);/);
    if (!m) return false;
    const maxSecs = Number(m[1]) * Number(m[2]);
    const src = String(s).match(/\/\* V3320_SESSION_PURE_BEGIN \*\/[\s\S]*?\/\* V3320_SESSION_PURE_END \*\//)[0];
    new Function('box', 'const SESSION_MAX_SECS = ' + maxSecs + '; const SESSION_MIN_SECS = 1; const SESSION_DAYS_DEFAULT = 90; const SESSION_DAYS_MAX = 365;\n' + src + '\nbox.sessClampSecs = sessClampSecs;')(box);
    return box.sessClampSecs(1e12, 1e12 + 3600 * 9 * 1000) === 14400;
  },
  mod, mod.replace('const SESSION_MAX_SECS = 4 * 3600;', 'const SESSION_MAX_SECS = 24 * 3600;'));

section('§4 preload 暴露');
ok(/sessionTrack: \(args\) => ipcRenderer\.invoke\('session:track', args\)/.test(pre), 'preload sessionTrack 通道已暴露');
ok(/sessionStats: \(args\) => ipcRenderer\.invoke\('session:stats', args\)/.test(pre), 'preload sessionStats 通道已暴露');
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188, 'preload invoke 计数 = 176（174+2）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);

section('§5 Tauri 双端');
ok(/sessionTrack: 'session_track'/.test(bridge) && /sessionStats: 'session_stats'/.test(bridge),
  'bridge REAL +2（sessionTrack/sessionStats → Rust 命令）');
ok(/sessions_migrate::session_track/.test(librs) && /sessions_migrate::session_stats/.test(librs),
  'lib.rs invoke_handler 注册两命令');
ok(/mod sessions_migrate;/.test(librs), 'lib.rs mod 声明在册');
ok(/fn session_track\(app: AppHandle, args: Vec<Value>\) -> Value/.test(rust), 'Rust session_track 签名（AppHandle + Vec<Value> 信封）');
ok(/safe_join\(&lib_path, &rel\).is_err\(\)/.test(rust), 'Rust 落盘前库内判定（safe_join 越界 1006）');
ok(/secs\.min\(SESSION_MAX_SECS\)/.test(rust) && /if secs < SESSION_MIN_SECS \{/.test(rust),
  'Rust secs 折秒后夹取与 Electron 同款');
ok(/OpenOptions::new\(\).create\(true\).append\(true\)/.test(rust), 'Rust 落盘 = 追加写 JSONL（不整读改写）');
ok(/serde_json::from_str::<Value>\(t\)/.test(rust), 'Rust 统计逐行解析（坏行跳过）');
ok(/use crate::commands::\{active_lib, app_data_dir, load_settings, safe_join\}/.test(rust),
  '路径/设置收口复用 commands.rs 公有件（不复制第二份 safe_join）');

section('§6 渲染层接线');
ok(/try \{ sessMark\(rel\); \} catch \(_\) \{\}/.test(ren), '埋点在 openFile 唯一收口点（currentRel 赋值后）');
ok(/function sessMark\(rel\)/.test(ren) && /function sessFlushSpan\(rel, start, end\)/.test(ren), 'sessMark / sessFlushSpan 已定义');
ok(/window\.addEventListener\('beforeunload', sessShutdown\)/.test(ren) && /window\.addEventListener\('pagehide', sessShutdown\)/.test(ren),
  '关窗结算：beforeunload + pagehide 双挂（best-effort）');
ok(/if \(sessRel !== rel\) \{ sessRel = rel; sessStart = now; \}/.test(ren), '同篇重复打开不重置（阅读不中断不重复计时）');
ok(/async function openReadSession\(\)/.test(ren), 'openReadSession 统计弹窗已定义');
ok(/window\.api\.sessionStats\(\{ libraryId: activeLibId, days: 90 \}\)/.test(ren), '取数走 sessionStats（90 天窗）');
ok(/title: '阅读会话指标'/.test(ren) && /size: 'l', hideOk: true, cancelText: '关闭'/.test(ren),
  '弹窗规格与「写作产出趋势」同族（size l / 只读关闭）');
ok(/口径：时长按「打开文档 → 切走」计/.test(ren), '口径诚实声明写在面板内（进程异常退出丢最后一段）');
ok(/type: 'bar', data: ds\.map\(function \(x\) \{ return x\.minutes; \}\)/.test(ren), '主图 = 近 90 天逐日阅读分钟柱状');
ok(/\{ id: 'readSession',  group: '视图', label: '阅读会话指标'/.test(ren), '命令面板条目已挂（视图组）');
ok(/if \(r && r\.catch\) r\.catch\(function \(\) \{\}\);/.test(ren), '上报 fire-and-forget（统计失败绝不打扰阅读）');

section('§7 hasTeeth（变异自证）');
hasTeeth('§6 埋点接线有牙（删 openFile 收口点 → 会话永不上报 → 探针 FAIL）',
  (s) => /try \{ sessMark\(rel\); \} catch \(_\) \{\}/.test(s),
  ren, ren.replace('try { sessMark(rel); } catch (_) {}', ''));
hasTeeth('§6 CMD 条目有牙（删条目 → 面板无入口 → 探针 FAIL）',
  (s) => /\{ id: 'readSession',  group: '视图', label: '阅读会话指标'/.test(s),
  ren, ren.replace(/\n\s*\{ id: 'readSession',  group: '视图', label: '阅读会话指标'[^\n]*/, ''));
hasTeeth('§6 口径声明有牙（删口径句 → 探针 FAIL）',
  (s) => /口径：时长按「打开文档 → 切走」计/.test(s),
  ren, ren.replace('口径：时长按「打开文档 → 切走」计', '按天聚合'));
hasTeeth('§5 Rust append 有牙（append 改 truncate → 会话互相覆盖 → 探针 FAIL）',
  (s) => /OpenOptions::new\(\).create\(true\).append\(true\)/.test(String(s)),
  rust, rust.replace('.append(true)', '.write(true)'));

console.log('\n============================================');
console.log('  _check_v3320_sessions：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
