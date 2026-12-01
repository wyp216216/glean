'use strict';
// sessions/index.js —— v3.32.0：阅读会话指标（竞品分析遗留 P3 观察项「阅读会话指标」首刀）
//
// 为什么是独立模块（与 writeTrend / history 同口径）：阅读「会话」在库里没有任何落载体
//   （SQLite documents 是写作四类落库口径；mtime 只反映文件改动，读一篇不改不动的文档
//   不会留痕）。本模块自建 **渲染层上报 + 主进程 JSONL 落盘** 的 v1 口径：
//     · 渲染层 openFile 成功切换文档时埋点（sessMark），切走 / 关窗时结算上报；
//     · 主进程校验后逐行追加 <userDataDir>/sessions/<libraryId>.jsonl；
//     · 统计通道读回聚合：逐日阅读分钟 / 会话数 / 连续阅读天数 / Top 常读文档。
//   诚实边界（面板内注明）：时长按「打开文档 → 切走」计，跨文档长读在切换时才结算，
//   进程异常退出会丢最后一段（不编造心跳补齐，v2 再议）。
//
// 挂载方式与 history 同口径：main.js 只 `require('./sessions/index').register(ipcMain, historyCtx())`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 38 不变**（2 条通道全在本模块内 register）。
//
// 4 条通道（统一响应 { ok, code, message, data }，错误码对齐 sync/errors.js E 表）：
//   session:track  { libraryId, rel, start, end } → { secs }   // 追加一行，静默上限截断
//   session:stats  { libraryId, days }            → { days:[{date,minutes,sessions}],
//                                                      totals:{minutes,sessions},
//                                                      streak:{current,longest},
//                                                      top:[{rel,minutes}] }
//   v3.33.0 年度阅读挑战（同一份 JSONL 派生，零新落盘数据类型）：
//   session:challenge       { libraryId } → { year, goalMinutes, minutes, sessions, days, docs,
//                                              percent, remainMinutes, paceMinutes, gapMinutes,
//                                              streak, months[12], top[5], badges[8] }
//   session:challengeGoal   { libraryId, goalMinutes } → { goalMinutes }  // 落 <libId>.goal.json
//
// 硬性守卫（会被 _check_v3320_sessions.js 逐条断言）：
//   · rel 非空串且必须落在库内（ctx.safeJoin 归一后判定，越界 1006 拒绝）。
//   · start/end 必须是有限正数且 end > start；secs = end-start 夹取 [1, SESSION_MAX_SECS(4h)]。
//   · days 入参夹取 [1, SESSION_DAYS_MAX(365)]，默认 SESSION_DAYS_DEFAULT(90)。
//   · 模块零 `require('electron')`（可无头 require）。
//   · 纯函数区（V3320_SESSION_PURE_BEGIN/END）零 DOM/零 fs/零 IPC，门禁 new Function 抽取真跑。

const fs = require('fs');
const path = require('path');

const SESSION_MAX_SECS = 4 * 3600; // 单段时长上限：4 小时（超长按 4h 计，防挂机刷时长）
const SESSION_MIN_SECS = 1;        // <1s 的一律不落盘（误触不计）
const SESSION_DAYS_DEFAULT = 90;
const SESSION_DAYS_MAX = 365;

// v3.33.0 年度阅读挑战：目标值夹取区间（分钟）。默认 1200 = 20 小时/年（低门槛不逼人）
const CHG_GOAL_DEFAULT = 1200;
const CHG_GOAL_MIN = 60;     // 1 小时（再低没有「挑战」含义）
const CHG_GOAL_MAX = 60000;  // ~1000 小时（防呆上限，超此按上限落盘）

/* V3320_SESSION_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / path / 模块外变量，供门禁 new Function 抽取真跑）----

/** 时间戳 → 本地日期串 YYYY-MM-DD（分桶唯一真源，主进程/门禁同用一份实现） */
function sessLocalDate(ts) {
  const d = new Date(Number(ts));
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/** 日期串 s 的前一天（纯字符串算术，与 writeTrend 同款） */
function sessPrevDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  dt.setDate(dt.getDate() - 1);
  const p = (n) => String(n).padStart(2, '0');
  return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
}

/** 单段时长夹取：非有限 / end<=start → 0（调用方跳过）；入参为毫秒时间戳，
 *  secs = 差值折秒后夹取 [1, SESSION_MAX_SECS]（v3.32.0 门禁首跑抓出的单位 bug：原按秒算） */
function sessClampSecs(start, end) {
  const s = Number(start), e = Number(end);
  if (!isFinite(s) || !isFinite(e) || s <= 0 || e <= 0 || e <= s) return 0;
  const secs = Math.round((e - s) / 1000);
  if (secs < SESSION_MIN_SECS) return 0;
  return Math.min(SESSION_MAX_SECS, secs);
}

/** 连续阅读天数（与 writeTrend streak 同口径：今天没读从昨天回溯，不归零） */
function sessStreak(daySecs, today) {
  const map = daySecs || {};
  const has = (x) => (map[x] || 0) > 0;
  let cur = String(today || '');
  let current = 0;
  if (cur && !has(cur)) cur = sessPrevDay(cur);
  while (cur && has(cur)) { current++; cur = sessPrevDay(cur); }
  let longest = 0, run = 0, last = '';
  for (const k of Object.keys(map).sort()) {
    if (!(map[k] > 0)) continue;
    run = (last && sessPrevDay(k) === last) ? run + 1 : 1;
    if (run > longest) longest = run;
    last = k;
  }
  return { current, longest };
}

/**
 * 聚合：records [{rel,start,end,secs}] → 近 n 天逐日 / 汇总 / streak / Top5 常读。
 * n 夹取 [1, 365]；today 是 YYYY-MM-DD 基准（门禁可传固定日期做确定性断言）。
 * 分桶键 = 每段 start 的本地日期（跨天段算在开始那天，口径面板内注明）。
 */
function sessAggregate(records, today, n) {
  const days = Math.max(1, Math.min(SESSION_DAYS_MAX, Number(n) || SESSION_DAYS_DEFAULT));
  const daySecs = {}, dayCnt = {}, perDoc = {};
  let totalSecs = 0, sessions = 0;
  const uniqDocs = {};
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r || typeof r.rel !== 'string' || !r.rel) continue;
    const secs = sessClampSecs(r.start, r.end);
    if (secs < SESSION_MIN_SECS) continue;
    const d = sessLocalDate(r.start);
    if (!d) continue;
    daySecs[d] = (daySecs[d] || 0) + secs;
    dayCnt[d] = (dayCnt[d] || 0) + 1;
    perDoc[r.rel] = (perDoc[r.rel] || 0) + secs;
    uniqDocs[r.rel] = 1;
    totalSecs += secs;
    sessions++;
  }
  const base = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  const baseTime = base ? new Date(Number(base[1]), Number(base[2]) - 1, Number(base[3])).getTime() : Date.now();
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(baseTime - i * 86400000);
    const p = (x) => String(x).padStart(2, '0');
    const key = dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
    out.push({
      date: key,
      minutes: Math.round((daySecs[key] || 0) / 60),
      sessions: dayCnt[key] || 0,
    });
  }
  const top = Object.keys(perDoc)
    .map((rel) => ({ rel, minutes: Math.round(perDoc[rel] / 60) }))
    .sort((a, b) => b.minutes - a.minutes || (a.rel < b.rel ? -1 : 1))
    .slice(0, 5);
  return {
    days: out,
    totals: { minutes: Math.round(totalSecs / 60), sessions, docs: Object.keys(uniqDocs).length },
    streak: sessStreak(daySecs, String(today || sessLocalDate(Date.now()))),
    top,
  };
}

// ---- v3.33.0 年度阅读挑战（P3 观察项第二刀）派生纯函数 ----
// 纪律：徽章与进度**全部现算**，不落盘、不看历史快照 —— 数据变了徽章就变，绝不「发过就永久留着」。

/** 年度目标夹取：非法 / <=0 → 默认 1200 分钟；否则夹取 [60, 60000]（越界按边界值，不报错） */
function chgClampGoal(m) {
  const n = Math.round(Number(m));
  if (!isFinite(n) || n <= 0) return CHG_GOAL_DEFAULT;
  return Math.max(CHG_GOAL_MIN, Math.min(CHG_GOAL_MAX, n));
}

/** 当年第几天（1 起）+ 当年总天数（纯日期算术；配速基准用） */
function chgDayOfYear(today) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  if (!m) return { day: 1, total: 365 };
  const y = Number(m[1]);
  const start = new Date(y, 0, 1).getTime();
  let day = Math.floor((new Date(y, Number(m[2]) - 1, Number(m[3])).getTime() - start) / 86400000) + 1;
  const total = Math.round((new Date(y, 11, 31).getTime() - start) / 86400000) + 1;
  day = Math.max(1, Math.min(total, day));
  return { day, total };
}

/** 配速基准：按年进度线性「今天该读到哪」（诚实口径：是基准不是承诺，面板内注明） */
function chgPaceMinutes(goal, today) {
  const p = chgDayOfYear(today);
  return Math.round(chgClampGoal(goal) * (p.day / p.total));
}

/** 徽章八枚：入参当年聚合 { minutes, sessions, docs, days, longest, nightSessions } */
function chgBadges(s) {
  const v = s || {};
  const mk = (id, name, desc, have, need) => {
    const h = Number(have) || 0;
    return { id, name, desc, have: h, need, got: h >= need };
  };
  return [
    mk('first_open', '开卷', '当年首次打开文档阅读', v.sessions, 1),
    mk('hour_1', '一小时', '当年累计阅读 1 小时', v.minutes, 60),
    mk('hour_10', '十小时', '当年累计阅读 10 小时', v.minutes, 600),
    mk('hour_50', '五十小时', '当年累计阅读 50 小时', v.minutes, 3000),
    mk('week_7', '七日不辍', '当年最长连续阅读 7 天', v.longest, 7),
    mk('month_30', '月读不辍', '当年最长连续阅读 30 天', v.longest, 30),
    mk('docs_10', '博览十篇', '当年有阅读记录的文档达 10 篇', v.docs, 10),
    mk('night_owl', '夜读', '当年在 0–5 点开读（夜猫子彩蛋）', v.nightSessions, 1),
  ];
}

/**
 * 年度聚合：records → { year, goalMinutes, minutes, sessions, days, docs, percent,
 * remainMinutes, paceMinutes, gapMinutes, streak, months[12], top[5], badges[8] }。
 * 只算 today 所在年份；坏段（空 rel / 零时长 / 挂机）与 sessAggregate 同款过滤。
 */
function chgAggregate(records, today, goal) {
  const base = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  const year = base ? base[1] : String(new Date().getFullYear());
  const daySecs = {}, perDoc = {};
  let totalSecs = 0, sessions = 0, night = 0;
  for (const r of (Array.isArray(records) ? records : [])) {
    if (!r || typeof r.rel !== 'string' || !r.rel) continue;
    const secs = sessClampSecs(r.start, r.end);
    if (secs < SESSION_MIN_SECS) continue;
    const d = sessLocalDate(r.start);
    if (!d || d.slice(0, 4) !== year) continue; // 只算当年（跨年记录不混进来）
    daySecs[d] = (daySecs[d] || 0) + secs;
    perDoc[r.rel] = (perDoc[r.rel] || 0) + secs;
    totalSecs += secs;
    sessions++;
    const h = new Date(Number(r.start)).getHours();
    if (h >= 0 && h < 5) night++;
  }
  const minutes = Math.round(totalSecs / 60);
  const g = chgClampGoal(goal);
  const docs = Object.keys(perDoc).length;
  const days = Object.keys(daySecs).length;
  const streak = sessStreak(daySecs, String(today || sessLocalDate(Date.now())));
  const months = [];
  for (let i = 1; i <= 12; i++) months.push({ month: i, minutes: 0 });
  for (const k of Object.keys(daySecs)) {
    const mi = Number(k.slice(5, 7));
    if (mi >= 1 && mi <= 12) months[mi - 1].minutes += daySecs[k];
  }
  for (const mm of months) mm.minutes = Math.round(mm.minutes / 60);
  const top = Object.keys(perDoc)
    .map((rel) => ({ rel, minutes: Math.round(perDoc[rel] / 60) }))
    .sort((a, b) => b.minutes - a.minutes || (a.rel < b.rel ? -1 : 1))
    .slice(0, 5);
  const pace = chgPaceMinutes(g, today);
  return {
    year: Number(year),
    goalMinutes: g,
    minutes,
    sessions,
    days,
    docs,
    percent: Math.min(100, Math.round((minutes / g) * 100)),
    remainMinutes: Math.max(0, g - minutes),
    paceMinutes: pace,
    gapMinutes: minutes - pace,
    streak,
    months,
    top,
    badges: chgBadges({ minutes, sessions, docs, days, longest: streak.longest, nightSessions: night }),
  };
}
/* V3320_SESSION_PURE_END */

// ---- IO 区 ----

/** 会话文件：<userDataDir>/sessions/<libraryId>.jsonl（libraryId 先做文件名消毒） */
function sessFileOf(userDataDir, libraryId) {
  const safe = String(libraryId || 'default').replace(/[^\w.-]+/g, '_');
  return path.join(userDataDir, 'sessions', safe + '.jsonl');
}

/** 读回会话记录：逐行解析、坏行跳过不炸（无文件 = 空数组） */
function sessReadRecords(userDataDir, libraryId) {
  const records = [];
  try {
    const text = fs.readFileSync(sessFileOf(userDataDir, libraryId), 'utf-8');
    for (const ln of text.split('\n')) {
      const t = ln.trim();
      if (!t) continue;
      try { records.push(JSON.parse(t)); } catch { /* 坏行跳过，不炸统计 */ }
    }
  } catch { /* 无会话文件 = 空态 */ }
  return records;
}

/** 年度目标文件：<userDataDir>/sessions/<libraryId>.goal.json（与 jsonl 同目录，便于整体清理） */
function chgGoalFileOf(userDataDir, libraryId) {
  const safe = String(libraryId || 'default').replace(/[^\w.-]+/g, '_');
  return path.join(userDataDir, 'sessions', safe + '.goal.json');
}

/** 读目标：文件缺失 / 坏 JSON / 非法值一律回落默认 1200（绝不因坏文件让面板打不开） */
function chgReadGoal(userDataDir, libraryId) {
  try {
    const j = JSON.parse(fs.readFileSync(chgGoalFileOf(userDataDir, libraryId), 'utf-8'));
    return chgClampGoal(j && j.goalMinutes);
  } catch { return CHG_GOAL_DEFAULT; }
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  ipcMain.handle('session:track', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    const rel = String(a.rel || '');
    if (!lib) return { ok: false, code: 1002, message: '库不存在', data: null };
    if (!rel) return { ok: false, code: 1001, message: 'rel 不能为空', data: null };
    // 越界拦截：safeJoin 归一后必须仍在库内（编码前判定，与 history 同款）
    let abs = '';
    try { abs = ctx.safeJoin(lib.path, rel); } catch { return { ok: false, code: 1006, message: '路径越界', data: null }; }
    if (!abs || !abs.startsWith(lib.path)) return { ok: false, code: 1006, message: '路径越界', data: null };
    const secs = sessClampSecs(a.start, a.end);
    if (secs < SESSION_MIN_SECS) return { ok: true, code: 'OK', message: '时长过短不计', data: { secs: 0 } };
    const line = JSON.stringify({ rel, start: Math.round(Number(a.start)), end: Math.round(Number(a.end)), secs });
    try {
      const file = sessFileOf(ctx.userDataDir(), lib.id || a.libraryId);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, line + '\n', 'utf-8');
    } catch (err) {
      diag('session:track 落盘失败（阅读统计不可用）: ' + (err && err.message));
      return { ok: false, code: 1003, message: '本地写入失败', data: null };
    }
    return { ok: true, code: 'OK', data: { secs } };
  });

  ipcMain.handle('session:stats', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    const days = Number(a.days) || SESSION_DAYS_DEFAULT;
    if (!lib) {
      return { ok: true, code: 'OK', data: { days: [], totals: { minutes: 0, sessions: 0, docs: 0 }, streak: { current: 0, longest: 0 }, top: [] } };
    }
    const records = sessReadRecords(ctx.userDataDir(), lib.id || a.libraryId);
    const today = sessLocalDate(Date.now());
    return { ok: true, code: 'OK', data: sessAggregate(records, today, days) };
  });

  // v3.33.0 年度阅读挑战：读（当年聚合 + 目标 + 徽章）
  ipcMain.handle('session:challenge', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    const today = sessLocalDate(Date.now());
    if (!lib) return { ok: true, code: 'OK', data: chgAggregate([], today, CHG_GOAL_DEFAULT) };
    const libId = lib.id || a.libraryId;
    const records = sessReadRecords(ctx.userDataDir(), libId);
    return { ok: true, code: 'OK', data: chgAggregate(records, today, chgReadGoal(ctx.userDataDir(), libId)) };
  });

  // v3.33.0 年度阅读挑战：写（调整年度目标；越界夹取后如实返回落盘值）
  ipcMain.handle('session:challengeGoal', (_e, args) => {
    const a = args || {};
    const lib = ctx.findLib(a.libraryId) || ctx.activeLib();
    if (!lib) return { ok: false, code: 1002, message: '库不存在', data: null };
    const n = Math.round(Number(a.goalMinutes));
    if (!isFinite(n) || n <= 0) return { ok: false, code: 1001, message: '目标必须是正数分钟', data: null };
    const goal = chgClampGoal(n);
    try {
      const file = chgGoalFileOf(ctx.userDataDir(), lib.id || a.libraryId);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.writeFileSync(file, JSON.stringify({ goalMinutes: goal }), 'utf-8');
    } catch (err) {
      diag('session:challengeGoal 落盘失败（目标改不动）: ' + (err && err.message));
      return { ok: false, code: 1003, message: '本地写入失败', data: null };
    }
    return { ok: true, code: 'OK', data: { goalMinutes: goal } };
  });

  diag('sessions 模块已挂载（4 通道：session:track / session:stats / session:challenge / session:challengeGoal）');
  return { channels: ['session:track', 'session:stats', 'session:challenge', 'session:challengeGoal'] };
}

module.exports = { register };
