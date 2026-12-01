'use strict';
/**
 * ============================================================================
 * v2.9 P1 —— 统计聚合「单一真源」
 * 依据：docs/v2.9/v2.9 SQLite 落地方案.md §3.6（聚合口径复用 / 禁止同一维度写两遍）
 *
 * 【硬约定（《方案》§3.6 末「聚合口径复用」）】
 *   · 所有 `stats:*` 通道**禁止在 handler 里内联 SQL** —— 一律调本文件导出的函数。
 *   · `stats:overview` 的 handler **只做编排**（type 分发 + 调函数 + 拼 {summaries, charts}）。
 *   · handler 里出现 `db.prepare(` / 裸 SELECT 即视为违规（口径漂移信号）。
 *
 * 【本文件的两条工程约定】
 *   1) 首个形参 `dbh` 是「查询句柄」：传 null/undefined 时用 db.js 的模块门面（推荐）；
 *      也可传 db.js 门面本身或 node-sqlite3-wasm 的 Database 实例（两者都有 all/get）。
 *      保留这个形参是为了对齐《方案》§3.6 的函数签名，同时让纯函数能在单测里
 *      直接喂一个「假句柄」。
 *   2) 时间桶一律**在 JS 里分桶 + 补 0**，不依赖 SQLite 的 strftime 周计算
 *      （`%W` 不是 ISO 周、`%Y-%W` 在跨年周会错位；数据量是「几百行」量级，
 *      JS 分桶既准又可读，还能顺带完成「缺失桶补 0」）。
 * ============================================================================
 */

const dbModule = require('./db');

// ============================ 查询句柄解析 ============================

function q(dbh) {
  if (dbh && typeof dbh.all === 'function' && typeof dbh.get === 'function') return dbh;
  return dbModule;
}

// ============================ 类型键 ⇄ 落库值（唯一一份映射） ============================
/**
 * ★ 落地时踩到的口径坑（本项目实况，不是理论）：
 * 《方案》§3.6 的 `docType` 入参写的是 `diary / note / meeting`（类型**键**），
 * 而 `documents.doc_type` 落库的是**标签首值**（v2.7 R3 三处一致契约里
 * `TEMPLATES[].body` 的「**标签：**」行首词 = `TYPE_DEFS[].label`）：
 *     键 diary   → 落库 '日记'
 *     键 note    → 落库 '摘抄笔记'
 *     键 meeting → 落库 '会议周报'
 *     键 todo    → 落库 '待办事项'
 * 更麻烦的是：没有「**标签：**」行的老摘抄文档（本项目真实库大量存在，
 * 形如 `2026-09-20_荷塘月色.md` 只有「**作者：**」行），其 doc_type 取的是
 * **作者自动分类**（现代散文随笔 / 古典诗词文赋 / 中外文学经典）。若 note 只映射
 * '摘抄笔记'，用户的真实摘抄库会在总览页显示 0 条 —— 这是必须修的实质缺陷。
 * 故 note 归组同时收编这三档作者分类。
 *
 * 这份映射是**唯一实现**：所有 `doc_type` 过滤都必须经 docTypeWhere()，
 * 任何地方再写一次 `doc_type = '...'` 都会造成口径分叉。
 *
 * ★ 契约来源：`docs/v2.9/v2.9 SQLite 落地方案.md` §3.6（stats:overview 的 `docType` 入参口径）
 *   ——后端已将本表回写进该章节。改本表 → 必须同步改文档；
 *   改文档 → 必须同步改本表。另一处消费点在渲染层：
 *   `renderer.js` 的 `TYPE_DEFS[].match`（列表 / 侧栏筛选口径，由 `_check_v29.js` A-P2-4 断言同表）。
 */
const TYPE_KEY_TO_DOC_TYPES = {
  diary: ['日记'],
  note: ['摘抄笔记', '现代散文随笔', '古典诗词文赋', '中外文学经典'],
  meeting: ['会议周报'],
  todo: ['待办事项'],
};

/** 解析 docType 入参 → 落库值数组；null = 不过滤。也接受原始落库值 / 数组。 */
function docTypeValues(docType) {
  if (!docType) return null;
  if (TYPE_KEY_TO_DOC_TYPES[docType]) return TYPE_KEY_TO_DOC_TYPES[docType].slice();
  return Array.isArray(docType) ? docType.slice() : [String(docType)];
}

/**
 * 生成 doc_type 过滤片段并把参数推入 params（位置参数，`?` 绑定）。
 * @param {string} alias 表别名，'' 表示无别名
 */
function docTypeWhere(alias, docType, params) {
  const vals = docTypeValues(docType);
  if (!vals || !vals.length) return '';
  for (const v of vals) params.push(v);
  return ' AND ' + (alias ? alias + '.' : '') + 'doc_type IN (' + vals.map(() => '?').join(',') + ')';
}

// ============================ 日期工具（本地时区，周一为一周起点） ============================

const DAY_MS = 86400000;

function p2(n) { return String(n).padStart(2, '0'); }

/** 本地自然日 'YYYY-MM-DD' */
function dayISO(d) {
  const t = d instanceof Date ? d : new Date();
  return t.getFullYear() + '-' + p2(t.getMonth() + 1) + '-' + p2(t.getDate());
}

function todayISO() { return dayISO(new Date()); }

/** 'YYYY-MM-DD' → 本地 0 点的 Date */
function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s || ''));
  if (!m) return null;
  return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function addDays(s, n) {
  const d = parseDay(s);
  if (!d) return null;
  d.setDate(d.getDate() + n);
  return dayISO(d);
}

/** 该日所在周的周一（本地） */
function mondayOf(s) {
  const d = parseDay(s);
  if (!d) return null;
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7)); // 周一=0 … 周日=6
  return dayISO(d);
}

/** ISO 周 'YYYY-Www'（跨年周归到「含周四的那一年」，与 ISO-8601 一致） */
function isoWeek(s) {
  const d = parseDay(s);
  if (!d) return null;
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7) + 3); // 本周周四
  const firstThursday = new Date(t.getFullYear(), 0, 4);
  firstThursday.setDate(firstThursday.getDate() - ((firstThursday.getDay() + 6) % 7) + 3);
  const week = 1 + Math.round((t.getTime() - firstThursday.getTime()) / (7 * DAY_MS));
  return t.getFullYear() + '-W' + p2(week);
}

/** 月桶 'YYYY-MM' */
function monthKey(s) { return String(s || '').slice(0, 7); }

/** 星期几 0=周一 … 6=周日 */
function weekdayIdx(s) {
  const d = parseDay(s);
  return d ? (d.getDay() + 6) % 7 : -1;
}

/** 按维度取桶键：day → 'YYYY-MM-DD'；week → ISO 周；month → 'YYYY-MM' */
function bucketKeyFor(day, dim) {
  if (dim === 'week') return isoWeek(day);
  if (dim === 'month') return monthKey(day);
  return day;
}

/** 生成 [from, to] 之间连续桶键序列（含首尾；缺失桶补 0 的依据） */
function bucketSeq(from, to, dim) {
  const out = [];
  if (!from || !to || from > to) return out;
  if (dim === 'month') {
    let y = Number(from.slice(0, 4)); let m = Number(from.slice(5, 7));
    const ey = Number(to.slice(0, 4)); const em = Number(to.slice(5, 7));
    while (y < ey || (y === ey && m <= em)) {
      out.push(y + '-' + p2(m));
      m++; if (m > 12) { m = 1; y++; }
      if (out.length > 600) break; // 防呆
    }
    return out;
  }
  if (dim === 'week') {
    let cur = mondayOf(from);
    const end = mondayOf(to);
    while (cur && end && cur <= end) {
      out.push(isoWeek(cur));
      cur = addDays(cur, 7);
      if (out.length > 600) break;
    }
    return out;
  }
  let cur = from;
  while (cur && cur <= to) {
    out.push(cur);
    cur = addDays(cur, 1);
    if (out.length > 1200) break; // 防呆（≈3.3 年）
  }
  return out;
}

/** 入参时间范围解析（《方案》§3.6「入参公共约定」）：不传默认近 N 天；from > to → BAD_RANGE */
function resolveRange(from, to, defDays) {
  const t = /^\d{4}-\d{2}-\d{2}$/.test(String(to || '')) ? to : todayISO();
  const f = /^\d{4}-\d{2}-\d{2}$/.test(String(from || '')) ? from : addDays(t, -((defDays || 90) - 1));
  if (f > t) { const e = new Error('BAD_RANGE'); e.code = 'BAD_RANGE'; throw e; }
  return { from: f, to: t };
}

// ============================ 取数（唯一的几段 SQL） ============================

/**
 * 文档基本行。**doc_date 缺失时回退 indexed_at_ms**（《方案》§3.6 通道 1）。
 * 一次取回后在 JS 里做所有分桶/分布/汇总 —— 「同一维度的聚合只允许存在一份实现」
 * 靠的就是「只有这一处 SELECT documents」。
 */
function fetchDocs(dbh, libraryId, opts) {
  const o = opts || {};
  const where = [];
  const params = [];
  if (libraryId) { where.push('library_id = ?'); params.push(libraryId); }
  const dt = docTypeWhere('', o.docType, params); // ★ 经唯一映射，不写裸 doc_type = ?
  if (dt) where.push(dt.replace(/^ AND /, ''));
  // 时间范围不在 SQL 里过滤：doc_date 可能为 NULL 而回退 indexed_at_ms，
  // 统一在 JS 里判（见下方 map 出的 day 字段），避免 SQL 与 JS 两套日期口径。
  const sql = 'SELECT id, library_id, rel, dir_rel, name, title, doc_date, author, book_title, doc_type, word_count, indexed_at_ms'
    + ' FROM documents' + (where.length ? ' WHERE ' + where.join(' AND ') : '');
  const rows = q(dbh).all(sql, params) || [];
  return rows.map((r) => ({
    id: r.id,
    libraryId: r.library_id,
    rel: r.rel,
    dirRel: r.dir_rel,
    name: r.name,
    title: r.title,
    day: r.doc_date || dayISO(new Date(Number(r.indexed_at_ms) || Date.now())),
    author: r.author || '',
    book: r.book_title || '',
    type: r.doc_type || '',
    words: Number(r.word_count) || 0,
  }));
}

/** 会议文档的「会议内部分类」标签（《方案》§3.6 ③：取标签行里**除「会议周报」以外**的标签） */
const MEETING_BASE_TAG = '会议周报';

function fetchMeetingTags(dbh, libraryId) {
  const params = [];
  let sql = 'SELECT dt.doc_id AS doc_id, t.name AS name'
    + ' FROM doc_tags dt JOIN tags t ON t.id = dt.tag_id'
    + ' JOIN documents d ON d.id = dt.doc_id'
    + ' WHERE 1=1';
  if (libraryId) { sql += ' AND d.library_id = ?'; params.push(libraryId); }
  sql += docTypeWhere('d', 'meeting', params); // ★ 经唯一映射
  sql += ' AND t.name <> ?';
  params.push(MEETING_BASE_TAG);
  const rows = q(dbh).all(sql, params) || [];
  const map = new Map();
  for (const r of rows) {
    if (!map.has(r.doc_id)) map.set(r.doc_id, []);
    map.get(r.doc_id).push(r.name);
  }
  return map;
}

// ============================ ① bucketDocuments ============================

/**
 * 按 day / week / month 分桶的「字数 + 篇数」序列。
 * 复用于：stats:words-series、stats:overview（diary 的 dailyWords / weeklyDocs、note 的 monthlyVolume）
 *
 * @param {*}      dbh
 * @param {string} libraryId
 * @param {object} opts { docType, from, to, dim, single, name }
 *   single: 'words' | 'docs' —— 只输出一个系列（overview 的单系列图用），name 可改名
 * @returns {{ xAxis:string[], series:object[], buckets:Array, totals:object, meta:object }}
 */
function bucketDocuments(dbh, libraryId, opts) {
  const o = opts || {};
  const dim = ['day', 'week', 'month'].includes(o.dim) ? o.dim : 'day';
  const range = resolveRange(o.from, o.to, dim === 'month' ? 365 : 90);
  const seq = bucketSeq(range.from, range.to, dim);
  const map = new Map();
  for (const k of seq) map.set(k, { words: 0, docs: 0 });

  let docs = fetchDocs(dbh, libraryId, { docType: o.docType });
  docs = docs.filter((d) => d.day >= range.from && d.day <= range.to);
  for (const d of docs) {
    const k = bucketKeyFor(d.day, dim);
    if (!map.has(k)) continue; // 落在范围内但桶键越界（跨年周），忽略
    const b = map.get(k);
    b.words += d.words;
    b.docs += 1;
  }

  const buckets = seq.map((k) => Object.assign({ key: k }, map.get(k)));
  const xAxis = buckets.map((b) => b.key);
  const wordsData = buckets.map((b) => b.words);
  const docsData = buckets.map((b) => b.docs);
  let series;
  if (o.single === 'words') {
    series = [{ name: o.name || '字数', type: 'bar', data: wordsData }];
  } else if (o.single === 'docs') {
    series = [{ name: o.name || '篇数', type: 'bar', data: docsData }];
  } else {
    series = [
      { name: o.name || '字数', type: 'bar', data: wordsData },
      { name: '篇数', type: 'line', yAxisIndex: 1, smooth: true, data: docsData },
    ];
  }
  return {
    xAxis,
    series,
    buckets,
    totals: { docs: docs.length, words: docs.reduce((a, d) => a + d.words, 0) },
    meta: {
      dim,
      docType: o.docType || null,
      from: range.from,
      to: range.to,
      units: { 字数: '字', 篇数: '篇' },
    },
  };
}

// ============================ ② distribute ============================

const DIST_LABEL = {
  type: '类型分布',
  book: '来源书分布',
  author: '作者分布',
  tag: '标签分布',
  meetingTag: '会议类型',
};
const DIST_EMPTY = {
  type: '未分类',
  book: '未标注',
  author: '未标注',
  tag: '未标注',
  meetingTag: '未分类',
};

/**
 * 分布聚合（当前快照，无时间范围）。
 * 复用于：stats:source-dist、stats:overview（note 的 topBooks / typePie、meeting 的 typeDist）
 *
 * @param {object} opts { by, limit, docType, dropEmpty }
 *   · docType    可选，把分布范围限定在某一类文档（overview 的 note 视图传 'note'）。
 *                `stats:source-dist` 通道**不传**，与《方案》§3.6 通道 2 的入参契约一致。
 *   · dropEmpty  可选，默认 false。true 时丢弃「未标注 / 未分类」这类空值占位项
 *                （用于 note 的 topBooks：无来源书的条数已由 summaries.noSourceCount 单独展示，
 *                 混进横向条形里只剩噪音）。
 * @returns {{ series:object[], pairs:Array<{name,value}>, meta:object }}
 */
function distribute(dbh, libraryId, opts) {
  const o = opts || {};
  const by = ['type', 'book', 'author', 'tag', 'meetingTag'].includes(o.by) ? o.by : 'type';
  const limit = Number(o.limit) > 0 ? Number(o.limit) : (by === 'book' ? 10 : 12);
  const counter = new Map();
  const bump = (k, n) => counter.set(k, (counter.get(k) || 0) + (n === undefined ? 1 : n));

  if (by === 'tag') {
    const cond = [];
    const params = [];
    if (libraryId) { cond.push('d.library_id = ?'); params.push(libraryId); }
    const dt = docTypeWhere('d', o.docType, params); // ★ 经唯一映射
    if (dt) cond.push(dt.replace(/^ AND /, ''));
    const rows = q(dbh).all(
      'SELECT t.name AS k, COUNT(dt.doc_id) AS c'
      + ' FROM doc_tags dt JOIN tags t ON t.id = dt.tag_id JOIN documents d ON d.id = dt.doc_id'
      + (cond.length ? ' WHERE ' + cond.join(' AND ') : '')
      + ' GROUP BY k', params) || [];
    for (const r of rows) bump(r.k, Number(r.c) || 0);
  } else if (by === 'meetingTag') {
    // 会议内部分类：标签行里除「会议周报」以外的标签；无标签（或只有基础标签）→ 未分类
    const docs = fetchDocs(dbh, libraryId, { docType: 'meeting' });
    const tagMap = fetchMeetingTags(dbh, libraryId);
    for (const d of docs) {
      const tags = tagMap.get(d.id) || [];
      if (!tags.length) bump(DIST_EMPTY.meetingTag);
      else for (const t of new Set(tags)) bump(t);
    }
  } else {
    const col = by === 'type' ? 'doc_type' : (by === 'book' ? 'book_title' : 'author');
    const cond = [];
    const params = [];
    if (libraryId) { cond.push('library_id = ?'); params.push(libraryId); }
    const dt = docTypeWhere('', o.docType, params); // ★ 经唯一映射
    if (dt) cond.push(dt.replace(/^ AND /, ''));
    const rows = q(dbh).all(
      'SELECT ' + col + ' AS k, COUNT(*) AS c FROM documents'
      + (cond.length ? ' WHERE ' + cond.join(' AND ') : '')
      + ' GROUP BY k', params) || [];
    for (const r of rows) bump(String(r.k || '').trim() || DIST_EMPTY[by], Number(r.c) || 0);
  }

  const dropList = o.dropEmpty ? [DIST_EMPTY[by]] : [];
  let pairs = [...counter.entries()]
    .map(([name, value]) => ({ name, value }))
    .filter((p) => p.value > 0 && !dropList.includes(p.name))
    .sort((a, b) => b.value - a.value || String(a.name).localeCompare(String(b.name), 'zh'));
  const total = pairs.reduce((a, p) => a + p.value, 0);
  let others = 0;
  if (pairs.length > limit) {
    others = pairs.slice(limit).reduce((a, p) => a + p.value, 0);
    pairs = pairs.slice(0, limit);
    if (others > 0) pairs.push({ name: '其他', value: others });
  }
  const series = [{
    name: DIST_LABEL[by],
    type: 'pie',
    radius: ['40%', '70%'],
    avoidLabelOverlap: true,
    data: pairs,
  }];
  return { series, pairs, meta: { by, total, limit, mergedOthers: others, docType: o.docType || null, dropEmpty: !!o.dropEmpty } };
}

// ============================ ③ todoStats ============================

/**
 * 待办 KPI（todos 当前静态态，**收录全部 scope**）+ 日趋势（stats_daily.todos_done 净额）。
 * 复用于：stats:todo-rate、stats:overview（todo 的 rateRing / dailyTrend / bySourceDoc）
 *
 * @returns {{ kpi:object, xAxis:string[], series:object[], bySourceDoc:object, meta:object }}
 */
function todoStats(dbh, libraryId, opts) {
  const o = opts || {};
  const range = resolveRange(o.from, o.to, 30);
  const db = q(dbh);
  const libWhere = libraryId ? ' AND d.library_id = ?' : '';
  const libParams = libraryId ? [libraryId] : [];

  // KPI：静态态。scpoe 不过滤 —— 待办视图收录全部 scope（《方案》§3.6「scope 列的使用边界」）
  const kpiRow = db.get(
    'SELECT COUNT(*) AS total, SUM(CASE WHEN t.done = 1 THEN 1 ELSE 0 END) AS done'
    + ' FROM todos t JOIN documents d ON d.id = t.doc_id WHERE 1=1' + libWhere, libParams) || {};
  const total = Number(kpiRow.total) || 0;
  const done = Number(kpiRow.done) || 0;
  const today = todayISO();
  const overdueRow = db.get(
    'SELECT COUNT(*) AS c FROM todos t JOIN documents d ON d.id = t.doc_id'
    + " WHERE t.done = 0 AND t.due_date IS NOT NULL AND t.due_date <> '' AND t.due_date < ?" + libWhere,
    [today].concat(libParams)) || {};
  const overdue = Number(overdueRow.c) || 0;

  // 趋势：起点 = stats_epoch_day（《方案》§3.5(3)）。X 轴从起点起，当天零行为也给 0（空轴不隐藏）
  let epoch = today;
  try {
    const r = db.get("SELECT value FROM app_kv WHERE key='stats_epoch_day'");
    if (r && r.value) epoch = r.value;
  } catch { /* app_kv 缺失时回落今天 */ }
  const from = range.from > epoch ? range.from : epoch;
  const seq = from <= range.to ? bucketSeq(from, range.to, 'day') : [];
  const rows = seq.length ? (db.all(
    'SELECT day, todos_done AS v FROM stats_daily'
    + ' WHERE day >= ? AND day <= ? AND (? = 0 OR library_id = ?)'
    + ' ORDER BY day', [from, range.to, libraryId ? 1 : 0, libraryId || null]) || []) : [];
  const dayMap = new Map(rows.map((r) => [r.day, Number(r.v) || 0]));
  const daily = seq.map((d) => dayMap.get(d) || 0);
  // 累计由主进程算好并 clamp(≥0)（《方案》§3.6 通道 3：前端不得自行累加）
  let acc = 0;
  const cumulative = daily.map((v) => { acc += v; return Math.max(0, acc); });

  // 按来源文档分布 Top 8（未完成条数；标签用文档标题）
  const bySrcRows = db.all(
    'SELECT d.title AS title, d.rel AS rel, COUNT(t.id) AS c, SUM(CASE WHEN t.done = 1 THEN 1 ELSE 0 END) AS done'
    + ' FROM todos t JOIN documents d ON d.id = t.doc_id WHERE 1=1' + libWhere
    + ' GROUP BY t.doc_id ORDER BY c DESC LIMIT 8', libParams) || [];
  const bySourceDoc = {
    xAxis: bySrcRows.map((r) => r.title || r.rel),
    series: [{ name: '待办数', type: 'bar', data: bySrcRows.map((r) => Number(r.c) || 0) }],
    rows: bySrcRows.map((r) => {
      const c = Number(r.c) || 0;
      const dn = Number(r.done) || 0;
      return { title: r.title, rel: r.rel, count: c, done: dn, openCount: c - dn };
    }),
  };
  // 《v2.9 UI 规范要点》E6「按来源文档分布」要求的是**未完成条数** Top 8，
  // 而《方案》§3.6 ④ 的 SQL 是全部条数 —— 两处口径不一致，故**两个都给**：
  // bySourceDoc（全部，§3.6 契约）+ bySourceDocOpen（未完成，E6 设计口径），由渲染层选用。
  const byRowsOpen = [...bySrcRows].sort((a, b) => (Number(b.c) - Number(b.done)) - (Number(a.c) - Number(a.done))).slice(0, 8);
  const bySourceDocOpen = {
    xAxis: byRowsOpen.map((r) => r.title || r.rel),
    series: [{ name: '未完成', type: 'bar', data: byRowsOpen.map((r) => (Number(r.c) || 0) - (Number(r.done) || 0)) }],
  };

  return {
    kpi: { total, done, undone: total - done, rate: total ? done / total : 0, overdue, openCount: total - done },
    xAxis: seq,
    series: [
      { name: '当日净完成', type: 'line', data: daily },
      { name: '累计完成', type: 'line', smooth: true, data: cumulative },
    ],
    bySourceDoc,
    bySourceDocOpen,
    daily,
    meta: {
      statsEpochDay: epoch,
      from,
      to: range.to,
      note: '趋势自建库之日起记录；此前已完成的待办只计入完成率，不计入历史趋势',
    },
  };
}

// ============================ ③b todoTaskStats（v3.4 REQ#8 新增） ============================

/**
 * 任务工作台 tasks 表口径的待办总览聚合（v3.4 REQ#8：待办全部用数据库）。
 * 与 todoStats（md checkbox 索引口径）并存但**互不替代**：
 *   - todoStats   → stats:todo-rate 通道（旧 md 口径，随 md 待办退役后仅存档）；
 *   - todoTaskStats → stats:overview 的 todo 档（新真源 = SQLite tasks 表），
 *     与任务工作台 / rail 徽标计数同一数据面。
 * 聚合全部在 SQL 里做（红线 ②），main.js 只编排。
 *
 * @returns {{ kpi:object, dailyTrend:object, byPriority:object, meta:object }}
 */
function todoTaskStats(dbh, libraryId, opts) {
  const o = opts || {};
  const days = Math.max(7, Math.min(120, Number(o.days) || 30));
  const db = q(dbh);
  const libWhere = libraryId ? ' WHERE library_id = ?' : '';
  const libParams = libraryId ? [libraryId] : [];

  // KPI：一条 SQL 出 total / done（tasks 表全量，不设时间窗 —— 与任务工作台「全部」档同口径）。
  //   V3.5 #6：total 不含 cancelled（取消既非待办也非完成，进分母完成率就是假的）
  const kpiRow = db.get(
    "SELECT SUM(CASE WHEN state <> 'cancelled' THEN 1 ELSE 0 END) AS total, "
    + "SUM(CASE WHEN state = 'done' THEN 1 ELSE 0 END) AS done"
    + ' FROM tasks' + libWhere, libParams) || {};
  const total = Number(kpiRow.total) || 0;
  const done = Number(kpiRow.done) || 0;
  const undone = Math.max(0, total - done);
  const rate = total ? done / total : 0;

  // 过期：未完成且 due_date < 今天（本地时区 todayISO，不进渲染层）。
  //   V3.5 #6：只认 state = 'open'（cancelled 不是「未完成」，不该算逾期）
  const today = todayISO();
  const overdueRow = db.get(
    'SELECT COUNT(*) AS c FROM tasks WHERE state = \'open\' AND due_date IS NOT NULL'
    + " AND due_date <> '' AND due_date < ?" + (libraryId ? ' AND library_id = ?' : ''),
    libraryId ? [today, libraryId] : [today]) || {};
  const overdue = Number(overdueRow.c) || 0;

  // V3.5 Bug1：最近截止剩余 —— 最近一条**未完成**任务的到期日距今天几天（无 → null）。
  //   与「窗口剩余」（任务分析里的 windowLeft，tasks/index.js 算）是两个独立口径，别合并。
  const dueRow = db.get(
    "SELECT MIN(due_date) AS d FROM tasks WHERE state = 'open' AND due_date IS NOT NULL"
    + " AND due_date <> '' AND due_date >= ?" + (libraryId ? ' AND library_id = ?' : ''),
    libraryId ? [today, libraryId] : [today]) || {};
  const dueLeftDay = dueRow.d ? String(dueRow.d) : '';
  const dueLeft = dueLeftDay
    ? Math.max(0, Math.round((parseDay(dueLeftDay) - parseDay(today)) / 86400000))
    : null;

  // 近 N 天完成趋势：done_at_ms 按**本地日**聚合（date(...,'localtime)，聚合不进渲染层）；
  //   缺日补 0（空轴不隐藏，与 todoStats 的 daily 同纪律）。
  const fromDay = dayISO(new Date(Date.now() - (days - 1) * 86400000));
  const fromMs = new Date(fromDay + 'T00:00:00').getTime();
  const trendRows = db.all(
    "SELECT date(done_at_ms / 1000, 'unixepoch', 'localtime') AS day, COUNT(*) AS c"
    + " FROM tasks WHERE state = 'done' AND done_at_ms IS NOT NULL AND done_at_ms >= ?"
    + (libraryId ? ' AND library_id = ?' : '') + ' GROUP BY day ORDER BY day',
    libraryId ? [fromMs, libraryId] : [fromMs]) || [];
  const trendMap = new Map(trendRows.map((r) => [r.day, Number(r.c) || 0]));
  const seq = [];
  for (let i = 0; i < days; i++) seq.push(dayISO(new Date(fromMs + i * 86400000)));
  const daily = seq.map((d) => trendMap.get(d) || 0);
  const doneLast30 = daily.reduce((a, v) => a + v, 0);

  // 按优先级分布（全部任务；priority 0低 / 1普通 / 2高 / 3紧急，与渲染层 TASK_PRI_LABELS 同映射）
  const PRI_LABELS = ['低', '普通', '高', '紧急'];
  const priRows = db.all(
    'SELECT priority AS p, COUNT(*) AS c FROM tasks' + libWhere + ' GROUP BY p ORDER BY c DESC',
    libParams) || [];
  const byPriority = {
    xAxis: priRows.map((r) => PRI_LABELS[Number(r.p)] || ('P' + r.p)),
    series: [{ name: '任务数', type: 'bar', data: priRows.map((r) => Number(r.c) || 0) }],
  };

  return {
    kpi: { total, done, undone, rate, overdue, doneLast30, dueLeft, dueLeftDay },
    dailyTrend: { xAxis: seq, series: [{ name: '完成条数', type: 'bar', data: daily }] },
    byPriority: byPriority,
    meta: { source: 'tasks-table', from: fromDay, days: days },
  };
}

// ============================ ④ streakAndHeatmap ============================

/**
 * 连续记录天数 + 26×7 日历热力图（仅日记）。
 * 复用于：stats:overview（diary）
 *
 * @param {object} opts { weeks, to }
 * @returns {{ streak:object, heatmap:object, diaryDays:Array }}
 */
function streakAndHeatmap(dbh, libraryId, opts) {
  const o = opts || {};
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(o.to || '')) ? o.to : todayISO();
  const weeks = Number(o.weeks) > 0 ? Number(o.weeks) : 26;
  const docs = fetchDocs(dbh, libraryId, { docType: 'diary' });

  const wordsByDay = new Map();
  for (const d of docs) wordsByDay.set(d.day, (wordsByDay.get(d.day) || 0) + d.words);
  const daySet = wordsByDay; // 有该日的日记即视为「有记录」（字数 0 的空日记也算写了）

  // 连续记录（《方案》§3.6 ①）：以 to 为锚，to 当天无记录则从 to-1 起算，首次缺失即停
  let anchor = to;
  if (!daySet.has(anchor)) anchor = addDays(anchor, -1);
  let current = 0;
  let p = anchor;
  while (p && daySet.has(p)) { current++; p = addDays(p, -1); }
  // 历史最长连续段
  const days = [...daySet.keys()].sort();
  let longest = 0;
  let run = 0;
  let prev = null;
  for (const d of days) {
    run = (prev && addDays(prev, 1) === d) ? run + 1 : 1;
    if (run > longest) longest = run;
    prev = d;
  }

  // 热力图：x=周序(0..weeks-1)，y=星期(0=周一..6=周日)，value=当日日记字数
  const endMonday = mondayOf(to);
  const start = addDays(endMonday, -(weeks - 1) * 7);
  const data = [];
  const weekStarts = [];
  let max = 0;
  for (let w = 0; w < weeks; w++) {
    const ws = addDays(start, w * 7);
    weekStarts.push(ws);
    for (let wd = 0; wd < 7; wd++) {
      const day = addDays(ws, wd);
      const v = daySet.get(day) || 0;
      if (v > max) max = v;
      data.push([w, wd, v]); // 与《方案》§3.6 ① 的 [x, y, value] 同序
    }
  }

  return {
    streak: { current, longest, anchor, days: days.length },
    heatmap: {
      weeks,
      xAxis: weekStarts,
      yAxis: ['周一', '周二', '周三', '周四', '周五', '周六', '周日'],
      series: [{ name: '日记字数', type: 'heatmap', data, max: Math.max(1, max) }],
    },
    diaryDays: days,
    meta: { weeks, to, from: start, max: Math.max(1, max) },
  };
}

// ============================ ⑤ meetingStats ============================

/**
 * 会议：周频次 + 闭环率序列 + 会议内部分类 + 参与人 Top。
 * 复用于：stats:overview（meeting）
 *
 * 闭环率分母**写死为 A 口径**（《方案》§3.6「会议闭环率的分母定义」）：
 *   分母 = 落在「待办」小节内的 checkbox（todos.scope='meeting_todo_section'）；
 *   分子 = 其中 done=1 的条数。分母为 0 的周给 **null**（前端断线 / 显示「—」，绝不显示 0%）。
 */
function meetingStats(dbh, libraryId, opts) {
  const o = opts || {};
  const range = resolveRange(o.from, o.to, 84); // 默认近 12 周
  const db = q(dbh);
  const libWhere = libraryId ? ' AND d.library_id = ?' : '';
  const libParams = libraryId ? [libraryId] : [];

  const docs = fetchDocs(dbh, libraryId, { docType: 'meeting' });
  const inRange = docs.filter((d) => d.day >= range.from && d.day <= range.to);

  // 周频次（含 0 补齐，柱图 Y 轴从 0 起）
  const seq = bucketSeq(range.from, range.to, 'week');
  const freqMap = new Map(seq.map((k) => [k, 0]));
  for (const d of inRange) {
    const k = isoWeek(d.day);
    if (freqMap.has(k)) freqMap.set(k, freqMap.get(k) + 1);
  }

  // 闭环率：按周聚合 scope='meeting_todo_section' 的 checkbox（分子/分母都只算这一档）
  // v2.9 P1：doc_type 过滤一律经 docTypeWhere()（唯一映射，禁裸写）
  const closureParams = [];
  const closureType = docTypeWhere('d', 'meeting', closureParams).replace(/^ AND /, '');
  const closureRows = db.all(
    "SELECT t.line_no AS line_no, t.done AS done, d.id AS doc_id, d.doc_date AS doc_date, d.indexed_at_ms AS idx"
    + " FROM todos t JOIN documents d ON d.id = t.doc_id"
    + " WHERE " + closureType + " AND t.scope = 'meeting_todo_section'" + libWhere,
    closureParams.concat(libParams)) || [];
  const wk = new Map(seq.map((k) => [k, { done: 0, total: 0 }]));
  let allDone = 0;
  let allTotal = 0;
  const closureByDoc = [];
  for (const r of closureRows) {
    const day = r.doc_date || dayISO(new Date(Number(r.idx) || Date.now()));
    const k = isoWeek(day);
    const isDone = Number(r.done) === 1;
    if (wk.has(k)) {
      const b = wk.get(k);
      b.total += 1;
      if (isDone) b.done += 1;
    }
    if (day >= range.from && day <= range.to) {
      allTotal += 1;
      if (isDone) allDone += 1;
    }
    closureByDoc.push({ docId: r.doc_id, day, done: isDone });
  }
  const closureSeries = seq.map((k) => {
    const b = wk.get(k);
    return b.total > 0 ? Number((b.done / b.total).toFixed(4)) : null; // 分母 0 → null（不画点）
  });
  const weeklyFrequency = {
    xAxis: seq.slice(),
    series: [{ name: '会议数', type: 'bar', data: seq.map((k) => freqMap.get(k) || 0) }],
  };
  const closureTrend = {
    xAxis: seq.slice(),
    series: [{ name: '闭环率', type: 'line', data: closureSeries }],
    markLine: { yAxis: 0.8, label: '目标 80%' },
  };

  // 会议内部分类（走标签，不复用 doc_type）+ 参与人 Top（doc_people，正式参与人与 @负责人合并）
  const typeDist = distribute(dbh, libraryId, { by: 'meetingTag', limit: 4 });
  const peopleParams = [];
  const peopleType = docTypeWhere('d', 'meeting', peopleParams).replace(/^ AND /, '');
  const peopleRows = db.all(
    'SELECT p.person AS person, COUNT(DISTINCT p.doc_id) AS c'
    + ' FROM doc_people p JOIN documents d ON d.id = p.doc_id'
    + ' WHERE ' + peopleType + libWhere
    + ' GROUP BY p.person ORDER BY c DESC, p.person LIMIT 10', peopleParams.concat(libParams)) || [];
  const topPeople = {
    xAxis: peopleRows.map((r) => r.person),
    series: [{ name: '参与次数', type: 'bar', data: peopleRows.map((r) => Number(r.c) || 0) }],
    rows: peopleRows.map((r) => ({ person: r.person, count: Number(r.c) || 0 })),
  };

  // 本月会议数（按本地自然月）
  const mk = monthKey(todayISO());
  const monthMeetings = inRange.filter((d) => monthKey(d.day) === mk).length;
  const openParams = [];
  const openType = docTypeWhere('d', 'meeting', openParams).replace(/^ AND /, '');
  const openRows = db.all(
    "SELECT COUNT(*) AS c FROM todos t JOIN documents d ON d.id = t.doc_id"
    + " WHERE " + openType + " AND t.scope = 'meeting_todo_section' AND t.done = 0" + libWhere,
    openParams.concat(libParams)) || [];

  return {
    weeklyFrequency,
    closureTrend,
    typeDist,
    topPeople,
    summaries: {
      monthMeetings,
      closureRate: allTotal > 0 ? Number((allDone / allTotal).toFixed(4)) : null,
      openTodos: Number((openRows[0] || {}).c) || 0,
      topPerson: (peopleRows[0] && peopleRows[0].person) || '',
    },
    meta: {
      closureDenominator: 'meeting-section-checkbox', // A 口径写死（《方案》§3.6）
      closureNumerator: { done: allDone, total: allTotal },
      from: range.from,
      to: range.to,
    },
  };
}

// ============================ 附加小聚合（overview 摘要用，非重复实现） ============================

/**
 * 某类文档的总量（篇数 / 字数，全时段）+ 指定自然月的新增。
 * 用途：diary 的「累计篇数」、note 的「本月新增」（noteSummaries 的重复度仅在于 monthAdded，
 * 但这支是**通用计数**而不是摘抄专属口径，故并存且都被 overview 编排层调用）。
 */
function documentTotals(dbh, libraryId, opts) {
  const o = opts || {};
  const db = q(dbh);
  const w = [];
  const p = [];
  if (libraryId) { w.push('library_id = ?'); p.push(libraryId); }
  if (o.docType) {
    // v2.9 P1：类型键 → 落库值 的唯一映射，禁裸写 doc_type = ?
    const tf = docTypeWhere('', o.docType, p).replace(/^ AND /, '');
    if (tf) w.push(tf);
  }
  const ws = w.length ? ' WHERE ' + w.join(' AND ') : '';
  const row = db.get('SELECT COUNT(*) AS c, COALESCE(SUM(word_count),0) AS s FROM documents' + ws, p) || {};
  const mk = monthKey(o.month || todayISO());
  const m = db.get(
    "SELECT COUNT(*) AS c, COALESCE(SUM(word_count),0) AS s FROM documents"
    + (w.length ? ' WHERE ' + w.join(' AND ') + ' AND' : ' WHERE')
    + " substr(COALESCE(doc_date,''),1,7) = ?", p.concat([mk])) || {};
  return {
    total: Number(row.c) || 0,
    words: Number(row.s) || 0,
    monthDocs: Number(m.c) || 0,
    monthWords: Number(m.s) || 0,
    month: mk,
  };
}

/**
 * 摘抄（note）摘要口径（《方案》§3.6 ②）：
 *   totalDocs / bookCount / monthAdded / noSourceCount
 * 这是**与分布不同的维度**（计数 vs 分布），不是「同一维度写两遍」。
 */
function noteSummaries(dbh, libraryId, opts) {
  const o = opts || {};
  const db = q(dbh);
  const w = libraryId ? ' AND library_id = ?' : '';
  const p = libraryId ? [libraryId] : [];
  const noteParams = [];
  const noteType = docTypeWhere('', 'note', noteParams).replace(/^ AND /, '');
  const row = db.get(
    "SELECT COUNT(*) AS total,"
    + " COUNT(DISTINCT CASE WHEN book_title <> '' THEN book_title END) AS books,"
    + " SUM(CASE WHEN book_title = '' AND author = '' THEN 1 ELSE 0 END) AS nosrc"
    + " FROM documents WHERE " + noteType + w, noteParams.concat(p)) || {};
  const mk = monthKey(o.month || todayISO());
  const m = db.get(
    "SELECT COUNT(*) AS c FROM documents WHERE " + noteType + " AND substr(COALESCE(doc_date,''),1,7) = ?" + w,
    noteParams.concat([mk]).concat(p)) || {};
  return {
    totalDocs: Number(row.total) || 0,
    bookCount: Number(row.books) || 0,
    monthAdded: Number(m.c) || 0,
    noSourceCount: Number(row.nosrc) || 0,
    month: mk,
  };
}

/** 待办「连续清空天数」+ 涉及文档数（《方案》§3.6 ④ summary 之外的两个展示位，同一维度只此一处实现） */function todoExtras(dbh, libraryId, opts) {
  const o = opts || {};
  const db = q(dbh);
  const libWhere = libraryId ? ' AND d.library_id = ?' : '';
  const libParams = libraryId ? [libraryId] : [];
  const docsRow = db.get(
    'SELECT COUNT(DISTINCT t.doc_id) AS c FROM todos t JOIN documents d ON d.id = t.doc_id WHERE 1=1' + libWhere, libParams) || {};
  const to = /^\d{4}-\d{2}-\d{2}$/.test(String(o.to || '')) ? o.to : todayISO();
  const from = addDays(to, -29);
  const rows = db.all(
    'SELECT day, todos_done AS v FROM stats_daily WHERE day >= ? AND day <= ? AND (? = 0 OR library_id = ?) ORDER BY day DESC',
    [from, to, libraryId ? 1 : 0, libraryId || null]) || [];
  let streak = 0;
  const marker = new Date(to + 'T00:00:00');
  const map = new Map(rows.map((r) => [r.day, Number(r.v) || 0]));
  for (let i = 0; i < 30; i++) {
    const d = dayISO(new Date(marker.getFullYear(), marker.getMonth(), marker.getDate() - i));
    if ((map.get(d) || 0) > 0) streak++;
    else if (i > 0) break; // 今天还没动不影响连续性（与「连续记录」同口径）
  }
  const sum = rows.reduce((a, r) => a + (Number(r.v) || 0), 0);
  return { doneLast30: sum, streakClearDays: streak, docCount: Number(docsRow.c) || 0, from, to };
}

// ============================ 会议模板识别（P2 复用） ============================

/**
 * 会议文档判定：渲染层 `doc.type === 'meeting'`（模板 type，非落库 doc_type）。
 * 落库侧由 TYPE_KEY_TO_DOC_TYPES.meeting 映射到 '会议周报'，见 v2.7 R3 契约。
 */
function isMeetingDoc(doc) { return !!doc && doc.type === 'meeting'; }

module.exports = {
  // 五个「单一真源」聚合函数
  bucketDocuments,
  distribute,
  todoStats,
  todoTaskStats, // v3.4 REQ#8：任务工作台 tasks 表口径（stats:overview todo 档真源）
  streakAndHeatmap,
  meetingStats,
  // 附加小聚合（非重复维度）
  documentTotals,
  noteSummaries,
  todoExtras,
  // 日期工具（main.js / _check_v29 断言共用，避免第二份实现）
  dayISO,
  todayISO,
  addDays,
  mondayOf,
  isoWeek,
  monthKey,
  weekdayIdx,
  bucketKeyFor,
  bucketSeq,
  resolveRange,
  // 常量
  MEETING_BASE_TAG,
  DIST_EMPTY,
  isMeetingDoc,
  fetchDocs,
};
