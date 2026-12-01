'use strict';
// writeTrend/index.js —— v3.7 F2：写作产出趋势（竞品分析 G7：全库缺「产出随时间」曲线）
//
// 为什么是独立模块而不是进 db/stats：现有 12 张总览图全部走 SQLite documents 落库口径
//   （diary/note/meeting/todo 四类），novel 正文与未落库文档根本不在库里 —— 在 SQLite 层
//   硬造「全库」口径会把没有落库的文档悄悄漏掉。文件侧 mtime 活跃度是诚实的 v1 口径
//   （文档头部注明），不碰落库层，不与既有 stats:* 通道互相污染。
//
// 挂载方式与 links/backup 同口径：main.js 只 `require('./writeTrend/index').register(ipcMain, ctx)`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 36 不变**（1 条通道全在本模块内 register）。
//
// 1 条通道：
//   writeTrend:daily { libraryId, days } → { ok, code, data: {
//     days:   [{ date, docs }]   // 近 N 天逐日「改动文档数」（mtime 本地日期分桶，无改动日补 0）
//     totals: { docs, words, skipped } // 全库当前文档数 / 字数（≤2MB 逐文件统计）/ 超限跳过数
//     streak: { current, longest }     // 连续写作天数（当日有改动即算；今天没写从昨天回溯）
//   } }
//
// 硬性守卫（会被 _check_v310_writetrend.js 逐条断言）：
//   · days 入参夹取 [1, TREND_DAYS_MAX(365)]，默认 TREND_DAYS_DEFAULT(90)。
//   · 单文件 > TREND_FILE_MAX(2MB) 只计活跃不计字数（skipped 计数，与版本快照同阈值）。
//   · 隐藏目录/文件不进扫描（与 links 模块同口径）。
//   · 模块零 `require('electron')`（可无头 require）。
//   · 纯函数区（V37_WRITETREND_PURE_BEGIN/END）零 DOM/零 fs/零 IPC，门禁 new Function 抽取真跑。

const fs = require('fs');
const path = require('path');

const TREND_FILE_MAX = 2 * 1024 * 1024;
const TREND_DAYS_DEFAULT = 90;
const TREND_DAYS_MAX = 365;

/* v37_WRITETREND_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / path / 模块外变量，供门禁 new Function 抽取真跑）----

/** 时间戳 → 本地日期串 YYYY-MM-DD（分桶唯一真源，主进程/门禁同用一份实现） */
function trendLocalDate(ts) {
  const d = new Date(Number(ts));
  if (isNaN(d.getTime())) return '';
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
}

/** 日期串 s 的前一天（纯字符串算术，不碰 Date 时区坑之外的东西） */
function trendPrevDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return '';
  const dt = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  dt.setDate(dt.getDate() - 1);
  const p = (n) => String(n).padStart(2, '0');
  return dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
}

/**
 * 连续写作天数：dayDocs['YYYY-MM-DD'] = 当日改动文档数（>0 算活跃）。
 * current：今天活跃从今天数，否则从昨天回溯（「今天还没写」不归零，与复习打卡同口径）。
 * longest：历史最长连续段（全表扫描，不依赖时间窗）。
 */
function trendStreak(dayDocs, today) {
  const map = dayDocs || {};
  const has = (s) => (map[s] || 0) > 0;
  let cur = String(today || '');
  let current = 0;
  if (cur && !has(cur)) cur = trendPrevDay(cur);
  while (cur && has(cur)) { current++; cur = trendPrevDay(cur); }
  let longest = 0, run = 0, last = '';
  for (const k of Object.keys(map).sort()) {
    if (!(map[k] > 0)) continue;
    run = (last && trendPrevDay(k) === last) ? run + 1 : 1;
    if (run > longest) longest = run;
    last = k;
  }
  return { current, longest };
}

/**
 * 逐日分桶：items [{ mtimeMs }] → 近 n 天 { date, docs } 序列（无改动日补 0）+ streak。
 * n 夹取 [1, 365]；today 是 YYYY-MM-DD 基准（门禁可传固定日期做确定性断言）。
 */
function trendDaily(items, today, n) {
  const days = Math.max(1, Math.min(TREND_DAYS_MAX, Number(n) || TREND_DAYS_DEFAULT));
  const map = {};
  for (const it of (Array.isArray(items) ? items : [])) {
    if (!it || !(Number(it.mtimeMs) > 0)) continue;
    const d = trendLocalDate(it.mtimeMs);
    if (!d) continue;
    map[d] = (map[d] || 0) + 1;
  }
  const base = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(today || ''));
  const baseTime = base ? new Date(Number(base[1]), Number(base[2]) - 1, Number(base[3])).getTime() : Date.now();
  const out = [];
  for (let i = days - 1; i >= 0; i--) {
    const dt = new Date(baseTime - i * 86400000);
    const p = (x) => String(x).padStart(2, '0');
    const key = dt.getFullYear() + '-' + p(dt.getMonth() + 1) + '-' + p(dt.getDate());
    out.push({ date: key, docs: map[key] || 0 });
  }
  return { days: out, streak: trendStreak(map, String(today || trendLocalDate(Date.now()))) };
}
/* v37_WRITETREND_PURE_END */

// 库内 md 清单扫描（与 links 模块同口径：模块内自含，隐藏目录不进）
function scanMd(root) {
  const out = [];
  const walk = (dir, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) walk(abs, r);
      else if (/\.md$/i.test(e.name)) out.push({ rel: r, abs });
    }
  };
  walk(root, '');
  return out;
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  ipcMain.handle('writeTrend:daily', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId) || ctx.activeLib();
    const days = Number(args && args.days) || TREND_DAYS_DEFAULT;
    if (!lib || !fs.existsSync(lib.path)) {
      return { ok: true, code: 'OK', data: { days: [], totals: { docs: 0, words: 0, skipped: 0 }, streak: { current: 0, longest: 0 } } };
    }
    const files = scanMd(lib.path);
    const items = [];
    let words = 0, skipped = 0;
    for (const f of files) {
      let st;
      try { st = fs.statSync(f.abs); } catch { continue; }
      let w = 0;
      if (st.size <= TREND_FILE_MAX) {
        try { w = fs.readFileSync(f.abs, 'utf-8').replace(/\s/g, '').length; } catch { w = 0; }
      } else {
        skipped++; // >2MB 只计活跃不计字数（与版本快照同阈值）
      }
      items.push({ rel: f.rel, mtimeMs: st.mtimeMs, words: w });
      words += w;
    }
    const today = trendLocalDate(Date.now());
    const r = trendDaily(items, today, days);
    return {
      ok: true,
      code: 'OK',
      data: {
        days: r.days,
        streak: r.streak,
        totals: { docs: items.length, words, skipped },
      },
    };
  });

  diag('writeTrend 模块已挂载（1 通道：writeTrend:daily）');
  return { channels: ['writeTrend:daily'] };
}

module.exports = { register };
