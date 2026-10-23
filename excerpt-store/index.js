'use strict';
// excerpt-store/index.js —— V3.5.0 需求文档 #18~#26：摘录片段 + 文集（收藏夹）的**数据层单点**
//
// 定位：与 tasks / cards 同范式 —— IO 单点模块，渲染层零 fs、零 sqlite。
//   12 条通道全在本模块内 register，故 main.js 的 `ipcMain.handle` 计数保持 33。
//
//   exstore:list     { libraryId, q?, collectionId?, tag?, fromDay?, toDay? }
//                     → { items:[…], allTags:[…], counts:{ total, week, linked } }
//   exstore:create   { libraryId, content, sourceDocId?, sourceAnchor?, tags?, collectionId? }
//                     → { id, exists }            （同库同来源同内容命中 → 不重复插，exists:true）
//   exstore:update   { libraryId, id, content?, tags?, collectionId?, linkedIds? } → { id }
//   exstore:remove   { libraryId, id }           → { removed:1 }
//   exstore:batch    { libraryId, ids:[…], tagsAdd?, collectionId?, remove? } → { n }
//                     （#23 整理多选：批量打标签 / 移动文集 / 删除，一次调用一个事务）
//   exstore:tagRename{ libraryId, from, to }     → { n }   （#22 标签重命名 = 合并语义：to 已有则并入）
//   collections:list    { libraryId }             → { items:[…], counts per id }
//   collections:create  { libraryId, name }       → { id }
//   collections:rename  { libraryId, id, name }   → { id }
//   collections:remove  { libraryId, id }         → { removed:1 }（摘抄置 NULL，不删摘抄）
//
// ★★ 三条不可越的线（与 tasks/index.js 完全同款）：
//   ① 只支持位置参数 `?`（node-sqlite3-wasm 命名绑定抛 Unknown binding parameter）
//   ② 聚合只在 SQL 里做，渲染层只画
//   ③ 不 require('electron')、不 require('fs')，sqlite 句柄由 ctx 注入
//
// 【tx 的使用判据】一次操作 ≥2 条写语句必须 ctx.db.tx —— 本模块 batch(批量更新) /
//   collections:remove(删文集 + 置 NULL) 两处达标。

const E = {
  PARAM: 400,
  NO_DB: 503,
  NOT_FOUND: 404,
  DUP: 409,
  UNKNOWN: 599,
};

const CONTENT_MAX = 20000;   // 摘录正文上限（防整篇文档误存；划词选区远小于此）
const NAME_MAX = 40;         // 文集名上限
const ID_MAX = 500;          // 批量操作一次上限（防误传全库）

// ---------- 归一化 ----------
function normTags(v) {
  const arr = Array.isArray(v) ? v : String(v == null ? '' : v).split(',');
  const seen = new Set();
  const out = [];
  for (let t of arr) {
    t = String(t).trim().slice(0, 40);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.join(',');
}
function normLinked(v) {
  const arr = Array.isArray(v) ? v : String(v == null ? '' : v).split(',');
  const seen = new Set();
  const out = [];
  for (let t of arr) {
    t = String(t).trim().slice(0, 560);
    if (!t || seen.has(t)) continue;
    seen.add(t);
    out.push(t);
  }
  return out.join(',');
}
// 本地时区自然日（不引依赖；与 main.js / tasks 同口径）
function dayOf(d) {
  const t = d || new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return t.getFullYear() + '-' + p2(t.getMonth() + 1) + '-' + p2(t.getDate());
}
// 'YYYY-MM-DD' → 当日 00:00 的 ms（非法返回 null）
function dayStartMs(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return isNaN(d.getTime()) ? null : d.getTime();
}

function rowToExcerpt(r) {
  return {
    id: Number(r.id),
    content: String(r.content || ''),
    sourceDocId: r.source_doc_id || '',
    sourceAnchor: r.source_anchor || '',
    tags: r.tags ? String(r.tags).split(',').filter(Boolean) : [],
    collectionId: r.collection_id == null ? null : Number(r.collection_id),
    linkedIds: r.linked_ids ? String(r.linked_ids).split(',').filter(Boolean) : [],
    createdAtMs: Number(r.created_at_ms) || 0,
    updatedAtMs: Number(r.updated_at_ms) || 0,
  };
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag('[excerpt-store] ' + msg); } catch (_) { } };
  const ok = (data) => ({ ok: true, code: 0, message: '成功', data: data === undefined ? null : data });
  const fail = (code, message, data) => ({ ok: false, code: code, message: message || '失败', data: data === undefined ? null : data });
  const guard = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e && typeof e.code === 'number') return fail(e.code, String(e.message || '失败'));
      return fail(E.UNKNOWN, String((e && e.message) || e));
    }
  };
  const dbOf = () => {
    const d = ctx && ctx.db;
    if (!d || typeof d.get !== 'function' || typeof d.all !== 'function' || typeof d.run !== 'function') return null;
    if (typeof d.isAvailable === 'function' && !d.isAvailable()) return null;
    return d;
  };
  const libIdOf = (v) => {
    if (typeof v === 'string' && v) return v;
    const lib = ctx.activeLib && ctx.activeLib();
    return (lib && lib.id) || '';
  };

  // ---------- excerpts:list（q 全文 LIKE / collectionId / tag / 时间段，全 SQL 过滤） ----------
  ipcMain.handle('exstore:list', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const q = String((a && a.q) == null ? '' : a.q).trim().slice(0, 200);
    const coll = (a && a.collectionId) == null ? null : Number(a.collectionId);
    const tag = String((a && a.tag) == null ? '' : a.tag).trim().slice(0, 40);
    const fromMs = dayStartMs(a && a.fromDay);
    const toMs = dayStartMs(a && a.toDay);
    if ((a && a.fromDay && fromMs == null) || (a && a.toDay && toMs == null)) {
      return fail(E.PARAM, 'fromDay/toDay 必须是 YYYY-MM-DD');
    }

    const where = ['library_id = ?'];
    const args = [libId];
    if (q) { where.push('content LIKE ?'); args.push('%' + q + '%'); }
    if (coll != null && Number.isFinite(coll)) { where.push('collection_id = ?'); args.push(coll); }
    if (tag) { where.push("(',' || tags || ',') LIKE ?"); args.push('%,' + tag + ',%'); }
    if (fromMs != null) { where.push('created_at_ms >= ?'); args.push(fromMs); }
    if (toMs != null) { where.push('created_at_ms < ?'); args.push(toMs + 86400000); }
    const rows = db.all(
      'SELECT * FROM excerpts WHERE ' + where.join(' AND ') + ' ORDER BY updated_at_ms DESC, id DESC',
      args);
    // 全量标签汇聚（#22：不受筛选影响 —— 标签筛选器的候选来自全库）
    const tagRows = db.all("SELECT tags FROM excerpts WHERE library_id = ? AND tags <> ''", [libId]);
    const tagSet = [];
    for (const tr of tagRows) {
      for (const t of String(tr.tags).split(',')) if (t && tagSet.indexOf(t) < 0) tagSet.push(t);
    }
    tagSet.sort();
    // 统计（#24 本周新增 / #26 关联记录）：全量口径，不随筛选变
    const weekAgo = Date.now() - 7 * 86400000;
    const agg = db.get(
      "SELECT COUNT(*) AS total, "
      + "SUM(CASE WHEN created_at_ms >= ? THEN 1 ELSE 0 END) AS week, "
      + "SUM(CASE WHEN linked_ids <> '' THEN 1 ELSE 0 END) AS linked "
      + 'FROM excerpts WHERE library_id = ?', [weekAgo, libId]) || {};
    return ok({
      items: rows.map(rowToExcerpt),
      allTags: tagSet,
      counts: { total: Number(agg.total) || 0, week: Number(agg.week) || 0, linked: Number(agg.linked) || 0 },
    });
  }));

  // ---------- excerpts:create（同来源同内容去重，#17 AI 重复抽取 / #19 重复划词兜底） ----------
  ipcMain.handle('exstore:create', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const content = String((a && a.content) == null ? '' : a.content).trim().slice(0, CONTENT_MAX);
    if (!content) return fail(E.PARAM, '摘录内容不能为空');
    const sourceDocId = String((a && a.sourceDocId) == null ? '' : a.sourceDocId).trim().slice(0, 512);
    const sourceAnchor = String((a && a.sourceAnchor) == null ? '' : a.sourceAnchor).trim().slice(0, 64);
    const tags = normTags(a && a.tags);
    let collectionId = (a && a.collectionId) == null ? null : Number(a.collectionId);
    if (collectionId != null) {
      if (!Number.isFinite(collectionId)) return fail(E.PARAM, 'collectionId 必须是数字');
      const c = db.get('SELECT id FROM collections WHERE id = ? AND library_id = ?', [collectionId, libId]);
      if (!c) return fail(E.NOT_FOUND, '文集不存在');
    }
    const now = Date.now();
    const dup = sourceDocId
      ? db.get('SELECT id FROM excerpts WHERE library_id = ? AND source_doc_id = ? AND content = ?',
        [libId, sourceDocId, content])
      : null;
    if (dup) return ok({ id: Number(dup.id), exists: true });
    const r = db.run(
      'INSERT INTO excerpts (library_id, content, source_doc_id, source_anchor, tags, collection_id, linked_ids, created_at_ms, updated_at_ms) '
      + 'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      [libId, content, sourceDocId, sourceAnchor, tags, collectionId, '', now, now]);
    return ok({ id: Number(r.lastInsertRowid), exists: false });
  }));

  // ---------- excerpts:update ----------
  ipcMain.handle('exstore:update', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const id = Number(a && a.id) || 0;
    if (!id) return fail(E.PARAM, '缺少 id');
    const cur = db.get('SELECT * FROM excerpts WHERE id = ? AND library_id = ?', [id, libId]);
    if (!cur) return fail(E.NOT_FOUND, '摘录不存在');
    const next = {
      content: a && a.content != null ? String(a.content).trim().slice(0, CONTENT_MAX) : cur.content,
      tags: a && a.tags != null ? normTags(a.tags) : (cur.tags || ''),
      collectionId: a && a.collectionId !== undefined ? (a.collectionId == null ? null : Number(a.collectionId)) : (cur.collection_id == null ? null : Number(cur.collection_id)),
      linkedIds: a && a.linkedIds != null ? normLinked(a.linkedIds) : (cur.linked_ids || ''),
    };
    if (!next.content) return fail(E.PARAM, '摘录内容不能为空');
    if (next.collectionId != null && next.collectionId !== Number(cur.collection_id)) {
      const c = db.get('SELECT id FROM collections WHERE id = ? AND library_id = ?', [next.collectionId, libId]);
      if (!c) return fail(E.NOT_FOUND, '文集不存在');
    }
    db.run('UPDATE excerpts SET content = ?, tags = ?, collection_id = ?, linked_ids = ?, updated_at_ms = ? WHERE id = ? AND library_id = ?',
      [next.content, next.tags, next.collectionId, next.linkedIds, Date.now(), id, libId]);
    return ok({ id: id });
  }));

  // ---------- excerpts:remove ----------
  ipcMain.handle('exstore:remove', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const id = Number(a && a.id) || 0;
    if (!id) return fail(E.PARAM, '缺少 id');
    const r = db.run('DELETE FROM excerpts WHERE id = ? AND library_id = ?', [id, libId]);
    if (!r.changes) return fail(E.NOT_FOUND, '摘录不存在');
    return ok({ removed: 1 });
  }));

  // ---------- excerpts:batch（#23 整理多选：打标签 / 移动文集 / 删除，一个事务） ----------
  ipcMain.handle('exstore:batch', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const ids = Array.isArray(a && a.ids) ? a.ids.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
    if (!ids.length) return fail(E.PARAM, '缺少 ids');
    if (ids.length > ID_MAX) return fail(E.PARAM, '一次最多 ' + ID_MAX + ' 条');
    const addTags = (a && a.tagsAdd != null) ? normTags(a.tagsAdd) : '';
    const coll = (a && a.collectionId) !== undefined ? (a.collectionId == null ? null : Number(a.collectionId)) : undefined;
    const doRemove = !!(a && a.remove);
    if (!addTags && coll === undefined && !doRemove) return fail(E.PARAM, '没有任何批量动作');

    let n = 0;
    db.tx(() => {
      if (doRemove) {
        for (const id of ids) {
          n += db.run('DELETE FROM excerpts WHERE id = ? AND library_id = ?', [id, libId]).changes;
        }
        return;
      }
      for (const id of ids) {
        const cur = db.get('SELECT tags, collection_id FROM excerpts WHERE id = ? AND library_id = ?', [id, libId]);
        if (!cur) continue;
        const nextTags = addTags ? normTags(String(cur.tags || '').split(',').concat(addTags.split(','))) : (cur.tags || '');
        const nextColl = coll === undefined ? (cur.collection_id == null ? null : Number(cur.collection_id)) : coll;
        db.run('UPDATE excerpts SET tags = ?, collection_id = ?, updated_at_ms = ? WHERE id = ? AND library_id = ?',
          [nextTags, nextColl, Date.now(), id, libId]);
        n += 1;
      }
    });
    return ok({ n: n });
  }));

  // ---------- excerpts:tagRename（#22 重命名即合并：旧标签的所有摘录换挂新标签） ----------
  ipcMain.handle('exstore:tagRename', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const from = String((a && a.from) == null ? '' : a.from).trim().slice(0, 40);
    const to = String((a && a.to) == null ? '' : a.to).trim().slice(0, 40);
    if (!from || !to) return fail(E.PARAM, 'from/to 标签名不能为空');
    const rows = db.all("SELECT id, tags FROM excerpts WHERE library_id = ? AND (',' || tags || ',') LIKE ?",
      [libId, '%,' + from + ',%']);
    let n = 0;
    db.tx(() => {
      for (const r of rows) {
        const set = new Set();
        for (let t of String(r.tags).split(',')) {
          t = t.trim();
          if (!t) continue;
          set.add(t === from ? to : t);
        }
        const next = Array.from(set).join(',');
        if (next !== r.tags) {
          db.run('UPDATE excerpts SET tags = ?, updated_at_ms = ? WHERE id = ?', [next, Date.now(), r.id]);
          n += 1;
        }
      }
    });
    return ok({ n: n });
  }));

  // ---------- collections:list（带每文集计数，未归档单独给） ----------
  ipcMain.handle('collections:list', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const rows = db.all(
      'SELECT c.id, c.name, c.sort, c.created_at_ms, COUNT(e.id) AS n '
      + 'FROM collections c LEFT JOIN excerpts e ON e.collection_id = c.id '
      + 'WHERE c.library_id = ? GROUP BY c.id ORDER BY c.sort, c.id', [libId]);
    const loose = db.get('SELECT COUNT(*) AS n FROM excerpts WHERE library_id = ? AND collection_id IS NULL', [libId]);
    return ok({
      items: rows.map((r) => ({ id: Number(r.id), name: String(r.name), sort: Number(r.sort), count: Number(r.n) || 0, createdAtMs: Number(r.created_at_ms) || 0 })),
      unfiled: Number(loose && loose.n) || 0,
    });
  }));

  // ---------- collections:create ----------
  ipcMain.handle('collections:create', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const name = String((a && a.name) == null ? '' : a.name).trim().slice(0, NAME_MAX);
    if (!name) return fail(E.PARAM, '文集名不能为空');
    const dup = db.get('SELECT id FROM collections WHERE library_id = ? AND name = ?', [libId, name]);
    if (dup) return fail(E.DUP, '同名文集已存在');
    const max = db.get('SELECT COALESCE(MAX(sort), 0) AS m FROM collections WHERE library_id = ?', [libId]) || {};
    const r = db.run('INSERT INTO collections (library_id, name, sort, created_at_ms) VALUES (?, ?, ?, ?)',
      [libId, name, (Number(max.m) || 0) + 1, Date.now()]);
    return ok({ id: Number(r.lastInsertRowid) });
  }));

  // ---------- collections:rename ----------
  ipcMain.handle('collections:rename', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const id = Number(a && a.id) || 0;
    const name = String((a && a.name) == null ? '' : a.name).trim().slice(0, NAME_MAX);
    if (!id || !name) return fail(E.PARAM, 'id 与文集名不能为空');
    const cur = db.get('SELECT id FROM collections WHERE id = ? AND library_id = ?', [id, libId]);
    if (!cur) return fail(E.NOT_FOUND, '文集不存在');
    const dup = db.get('SELECT id FROM collections WHERE library_id = ? AND name = ? AND id <> ?', [libId, name, id]);
    if (dup) return fail(E.DUP, '同名文集已存在');
    db.run('UPDATE collections SET name = ? WHERE id = ? AND library_id = ?', [name, id, libId]);
    return ok({ id: id });
  }));

  // ---------- collections:remove（删文集不删摘抄：摘录置 NULL，一个事务） ----------
  ipcMain.handle('collections:remove', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const id = Number(a && a.id) || 0;
    if (!id) return fail(E.PARAM, '缺少 id');
    const cur = db.get('SELECT id FROM collections WHERE id = ? AND library_id = ?', [id, libId]);
    if (!cur) return fail(E.NOT_FOUND, '文集不存在');
    db.tx(() => {
      db.run('UPDATE excerpts SET collection_id = NULL WHERE collection_id = ? AND library_id = ?', [id, libId]);
      db.run('DELETE FROM collections WHERE id = ? AND library_id = ?', [id, libId]);
    });
    return ok({ removed: 1 });
  }));

  diag('excerpt-store 已挂载（10 通道）');
}

module.exports = { register };
