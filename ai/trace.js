/* ============================================================================
 * ai/trace.js —— v2.19 A 批 B · ⑤ Trajectory 事件流（纯函数优先）
 *
 * 职责：把既有 `ai:tool` 五相事件（call / await / result / denied / aborted）
 *       序列化为 **jsonl 单行**，并提供解析 / 成组 / 查询 / 统计 / 导出 的纯函数，
 *       以及最小 fs 落盘辅助（appendEvent / readEvents）。
 *
 * 设计约束：
 *   · 五相相名沿用既有 ai:tool 那套，**不得自创**（PHASES 与 ai/index.js 发射相名一致）。
 *   · 数据函数（lineOf / parseJsonl / groupBySession / statsOf / querySessions / exportText）
 *     一律**纯函数**——无副作用、不依赖 electron、不写 stdout（可被门禁 require 直测）。
 *   · 只有 appendEvent / readEvents 触盘，且只吃「给定文件路径」，便于临时目录单测。
 *   · 每行自带 `v`（TRACE_VERSION）= 格式版本号；解析时跳过畸形行并计数（bad）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

/* v2.19_B_TRACE_BEGIN */
const TRACE_VERSION = 1;

// 五相相名 = 既有 ai:tool 那套（ai/index.js 的 send('ai:tool', { phase } ））
const PHASES = ['call', 'await', 'result', 'denied', 'aborted'];

/** 文件名安全化：会话 id → 可用于文件名 */
function safeId(id) {
  const s = String(id == null ? '' : id).replace(/[^A-Za-z0-9._-]/g, '_').slice(0, 80);
  return s || 'default';
}

/**
 * lineOf(ev, meta) -> string
 *   把一条事件序列化成**单行** JSON；注入 v(版本) / ts / sessionId。
 *   meta 字段由本函数**最后**写入，故 ev 无法伪造 v/ts/sessionId。
 */
function lineOf(ev, meta) {
  const m = meta && typeof meta === 'object' ? meta : {};
  const ts = (typeof m.ts === 'number' && Number.isFinite(m.ts)) ? m.ts : Date.now();
  const sessionId = (typeof m.sessionId === 'string') ? m.sessionId : '';
  const base = (ev && typeof ev === 'object') ? ev : {};
  return JSON.stringify(Object.assign({}, base, { v: TRACE_VERSION, ts: ts, sessionId: sessionId }));
}

/**
 * parseJsonl(text) -> { events, bad }
 *   逐行解析；空行跳过；畸形行计入 bad（不抛错）。
 */
function parseJsonl(text) {
  const events = [];
  let bad = 0;
  const lines = String(text == null ? '' : text).split('\n');
  for (const raw of lines) {
    const s = raw.trim();
    if (!s) continue;
    try { events.push(JSON.parse(s)); }
    catch (_) { bad += 1; }
  }
  return { events: events, bad: bad };
}

/** groupBySession(events) -> { sessionId: [events] } */
function groupBySession(events) {
  const out = {};
  for (const e of (Array.isArray(events) ? events : [])) {
    if (!e || typeof e !== 'object') continue;
    const k = (typeof e.sessionId === 'string') ? e.sessionId : '';
    if (!out[k]) out[k] = [];
    out[k].push(e);
  }
  return out;
}

/** statsOf(events) -> { total, byPhase, byTool, failures, denied, totalMs } */
function statsOf(events) {
  const list = Array.isArray(events) ? events : [];
  const byPhase = {};
  const byTool = {};
  let failures = 0, denied = 0, totalMs = 0;
  for (const e of list) {
    if (!e || typeof e !== 'object') continue;
    const ph = (typeof e.phase === 'string') ? e.phase : 'unknown';
    byPhase[ph] = (byPhase[ph] || 0) + 1;
    if (ph === 'call' && e.name) {
      const t = byTool[e.name] || (byTool[e.name] = { calls: 0, ok: 0, fail: 0, denied: 0, ms: 0 });
      t.calls += 1;
    }
    if (ph === 'result') {
      if (e.ok === false) failures += 1;
      if (typeof e.ms === 'number' && Number.isFinite(e.ms)) totalMs += e.ms;
      if (e.name && byTool[e.name]) {
        if (e.ok === false) byTool[e.name].fail += 1; else byTool[e.name].ok += 1;
        if (typeof e.ms === 'number' && Number.isFinite(e.ms)) byTool[e.name].ms += e.ms;
      }
    }
    if (ph === 'denied') {
      denied += 1;
      if (e.name && byTool[e.name]) byTool[e.name].denied += 1;
    }
  }
  return { total: list.length, byPhase: byPhase, byTool: byTool, failures: failures, denied: denied, totalMs: totalMs };
}

/**
 * querySessions(sessions, opts) -> sessions[]
 *   opts.q：关键字（在 title / doc / msgs[].content 里做不区分大小写包含匹配）
 *   opts.limit：截断条数
 *   返回按 t1 倒序（新→旧）。
 */
function querySessions(sessions, opts) {
  const o = opts && typeof opts === 'object' ? opts : {};
  const q = (typeof o.q === 'string') ? o.q.trim().toLowerCase() : '';
  let list = (Array.isArray(sessions) ? sessions : []).slice();
  if (q) {
    list = list.filter((s) => {
      if (!s || typeof s !== 'object') return false;
      const parts = [s.title, s.doc];
      if (Array.isArray(s.msgs)) for (const m of s.msgs) if (m && m.content) parts.push(m.content);
      return parts.filter(Boolean).join(' ').toLowerCase().indexOf(q) >= 0;
    });
  }
  list.sort((a, b) => (((b && b.t1) || 0) - ((a && a.t1) || 0)));
  if (typeof o.limit === 'number' && o.limit >= 0) list = list.slice(0, o.limit);
  return list;
}

/** exportText(events, format) -> string （format: 'jsonl'(缺省) | 'md'） */
function exportText(events, format) {
  const list = Array.isArray(events) ? events : [];
  if (format === 'md') {
    const out = ['# Trajectory', ''];
    for (const e of list) {
      if (!e || typeof e !== 'object') continue;
      const head = '- [' + (e.phase || '?') + '] ' + (e.name || e.id || '');
      out.push(head + (e.error ? ('  ' + e.error) : '') + (typeof e.ms === 'number' ? ('  ' + e.ms + 'ms') : ''));
    }
    return out.join('\n');
  }
  return list.map((e) => JSON.stringify(e)).join('\n');
}

/** traceFilePath(dir, sessionId) -> string */
function traceFilePath(dir, sessionId) {
  return path.join(dir, safeId(sessionId) + '.jsonl');
}

/** appendEvent(file, ev, meta) —— 追加一行（自动建目录） */
function appendEvent(file, ev, meta) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, lineOf(ev, meta) + '\n', 'utf8');
    return true;
  } catch (_) { return false; }
}

/** readEvents(file) -> { events, bad }（文件不存在 → 空） */
function readEvents(file) {
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch (_) { text = ''; }
  return parseJsonl(text);
}
/* v2.19_B_TRACE_END */

module.exports = {
  TRACE_VERSION, PHASES,
  lineOf, parseJsonl, groupBySession, statsOf, querySessions, exportText,
  traceFilePath, appendEvent, readEvents, safeId,
};
