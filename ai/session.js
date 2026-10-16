/* ============================================================================
 * ai/session.js —— v2.19 A 批 B · ④ 会话持久化与格式版本化（纯函数优先）
 *
 * 背景：会话历史原在渲染层 localStorage（键 glean-ai-chat-log-v1，见 renderer.js），
 *       契约历经 v2.15「纯内存」→ v2.17「localStorage 不写文件」→ 本批「主进程落盘」。
 *       本模块负责**格式与迁移逻辑**（纯函数），主进程 fs 读写在 ai/index.js 侧接线。
 *
 * 格式：
 *   落盘对象 = { v: SESSION_FORMAT_VERSION, sessions: [ {id,t0,t1,doc,title,msgs[]} ] }
 *   · 每条会话自带 id；msgs 上限 MSG_MAX，会话数上限 SESSION_MAX（超出丢最旧）。
 *   · 读到的旧格式（v 缺失 / 更小）经 upgradeStore 幂等升版，不改结构。
 *
 * 约束：数据函数纯（无副作用、不依赖 electron、不写 stdout）；只有 readStore/writeStore 触盘。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

/* v2.19_B_SESSION_BEGIN */
const SESSION_FORMAT_VERSION = 1;
const LEGACY_KEY = 'glean-ai-chat-log-v1';   // 既有渲染层 localStorage 键（迁移源）
const SESSION_MAX = 30;
const MSG_MAX = 40;

function num(v, d) { return (typeof v === 'number' && Number.isFinite(v)) ? v : d; }
function str(v, d) { return (typeof v === 'string') ? v : d; }

/**
 * normalizeSession(raw) -> { id, t0, t1, doc, title, msgs } | null
 *   无 id → null（无法索引）。
 */
function normalizeSession(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = str(raw.id, '');
  if (!id) return null;
  const msgs = Array.isArray(raw.msgs)
    ? raw.msgs.filter((m) => m && typeof m === 'object')
      .map((m) => ({ role: str(m.role, ''), content: str(m.content, '') }))
      .slice(-MSG_MAX)
    : [];
  return {
    id: id,
    t0: num(raw.t0, 0),
    t1: num(raw.t1, 0),
    doc: str(raw.doc, ''),
    title: str(raw.title, ''),
    msgs: msgs,
  };
}

/**
 * migrateLegacy(list) -> { v, source, migrated, sessions }
 *   把既有 localStorage v1 数组迁移为新格式（规整 + 截断 + 打版本号）。
 */
function migrateLegacy(list) {
  const arr = Array.isArray(list) ? list : [];
  const sessions = [];
  for (const raw of arr) {
    const s = normalizeSession(raw);
    if (s) sessions.push(s);
  }
  return { v: SESSION_FORMAT_VERSION, source: LEGACY_KEY, migrated: sessions.length, sessions: sessions };
}

/**
 * mergeSessions(existing, incoming) -> sessions[]
 *   同 id 取 t1 更新者；按 t1 倒序；截断到 SESSION_MAX。幂等。
 */
function mergeSessions(existing, incoming) {
  const byId = new Map();
  const add = (raw) => {
    const s = normalizeSession(raw);
    if (!s) return;
    const prev = byId.get(s.id);
    if (!prev || (s.t1 || 0) >= (prev.t1 || 0)) byId.set(s.id, s);
  };
  for (const raw of (Array.isArray(existing) ? existing : [])) add(raw);
  for (const raw of (Array.isArray(incoming) ? incoming : [])) add(raw);
  return Array.from(byId.values()).sort((a, b) => ((b.t1 || 0) - (a.t1 || 0))).slice(0, SESSION_MAX);
}

/** deleteSession(list, id) -> sessions[] */
function deleteSession(list, id) {
  return (Array.isArray(list) ? list : []).filter((s) => s && s.id !== id);
}

/**
 * clearStore() -> { v, sessions: [] }（⑦ 破坏性清空：返回空 store，供**一次覆盖写**）
 *   破坏性操作走单一通道原子清空，不逐条删——避免渲染层用循环重建事务语义（非原子 / 中途失败无回滚）。
 */
/* v2.19_B_SESSION_CLEAR_BEGIN */
function clearStore() { return { v: SESSION_FORMAT_VERSION, sessions: [] }; }
/* v2.19_B_SESSION_CLEAR_END */

/** storeOf(list) -> { v, sessions }（写盘前的规范化载体） */
function storeOf(list) {
  return { v: SESSION_FORMAT_VERSION, sessions: mergeSessions([], list) };
}

/** upgradeStore(store) -> { v, sessions, upgradedFrom }（幂等升版） */
function upgradeStore(store) {
  const s = (store && typeof store === 'object') ? store : {};
  const from = num(s.v, 0);
  return { v: SESSION_FORMAT_VERSION, sessions: mergeSessions([], s.sessions), upgradedFrom: from };
}

/** readStore(file) -> { v, sessions }（文件不存在 / 损坏 → 空；不抛） */
function readStore(file) {
  try {
    const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (raw && Array.isArray(raw.sessions)) {
      const up = upgradeStore(raw);
      return { v: up.v, sessions: up.sessions };
    }
    return { v: 0, sessions: [] };
  } catch (_) { return { v: 0, sessions: [] }; }
}

/** writeStore(file, store) -> boolean（自动建目录；失败静默 false） */
function writeStore(file, store) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify(storeOf((store && store.sessions) || []), null, 1), 'utf8');
    return true;
  } catch (_) { return false; }
}

/** fallbackTitle(session) -> string（LLM 关时以首条 user 消息作标题） */
function fallbackTitle(session) {
  const s = (session && typeof session === 'object') ? session : {};
  if (typeof s.title === 'string' && s.title) return s.title;
  const msgs = Array.isArray(s.msgs) ? s.msgs : [];
  const first = msgs.find((m) => m && m.role === 'user' && m.content);
  const t = first ? String(first.content).replace(/\s+/g, ' ').trim().slice(0, 24) : '';
  return t || '未命名会话';
}

/** statsOfSessions(list) -> { count, msgs, docs, spanT0, spanT1 }（⑥ 统计，纯函数） */
function statsOfSessions(list) {
  const arr = Array.isArray(list) ? list : [];
  let count = 0, msgs = 0;
  const docs = new Set();
  let spanT0 = 0, spanT1 = 0;
  for (const s of arr) {
    if (!s || typeof s !== 'object') continue;
    count += 1;
    if (Array.isArray(s.msgs)) msgs += s.msgs.length;
    if (s.doc) docs.add(s.doc);
    const t0 = num(s.t0, 0), t1 = num(s.t1, 0);
    if (t0 && (spanT0 === 0 || t0 < spanT0)) spanT0 = t0;
    if (t1 && t1 > spanT1) spanT1 = t1;
  }
  return { count: count, msgs: msgs, docs: docs.size, spanT0: spanT0, spanT1: spanT1 };
}

/**
 * titleSourceText(session, maxChars) -> string（⑥ 供 LLM 生成标题的纯文本源，纯函数）
 *   取会话内文本消息，拼「角色：内容」，受 maxChars 约束（缺省 2000）。
 */
function titleSourceText(session, maxChars) {
  const cap = (typeof maxChars === 'number' && maxChars > 0) ? maxChars : 2000;
  const s = (session && typeof session === 'object') ? session : {};
  const msgs = Array.isArray(s.msgs) ? s.msgs : [];
  const parts = [];
  for (const m of msgs) {
    if (!m || typeof m.content !== 'string' || !m.content) continue;
    parts.push((m.role === 'user' ? '用户：' : '助手：') + m.content);
    if (parts.join('\n').length >= cap) break;
  }
  return parts.join('\n').slice(0, cap);
}
/* v2.19_B_SESSION_END */

module.exports = {
  SESSION_FORMAT_VERSION, LEGACY_KEY, SESSION_MAX, MSG_MAX,
  normalizeSession, migrateLegacy, mergeSessions, deleteSession, clearStore,
  storeOf, upgradeStore, readStore, writeStore, fallbackTitle,
  statsOfSessions, titleSourceText,
};
