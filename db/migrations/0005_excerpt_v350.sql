-- ============================================================================
-- V3.5.0 需求文档 #18 · 迁移 0005_excerpt_v350 —— 摘录片段 + 文集（收藏夹）
--
-- 【需求原文（#18）】
--   Excerpt { id, content, sourceDocId, sourceAnchor, tags[], collectionId,
--             createdAt, updatedAt, linkedIds[] }，与待办同样落数据库。
--   #20 收藏夹 CRUD：左侧补成可新建/重命名/删除文集，摘抄可归入文集。
--
-- 【与既有形态的关系（改动前先读）】
--   ① 「摘抄笔记」md 文档（TYPE_DEFS.note）**原样保留** —— 整篇摘抄文档的采集/同步/
--      导出链路不动。本表只收「划词摘录」（#19）产生的**片段**级摘抄：正文选区 →
--      一条 excerpt 行，带来源文档与位置。
--   ② source_doc_id 约定存**库内相对路径 rel**（与 tasks.source_doc_id 同口径，
--      渲染层 openFile(rel) 直达原文）。
--   ③ source_anchor 存「选区字符偏移」"from-to"（cm.indexFromPos 算出，纯标量
--      可反查：posFromIndex(from/to) 还原光标位置）；不存快照文本，正文改了锚就老 ——
--      这是「位置指针」不是「内容副本」。
--   ④ tags / linked_ids 逗号分隔存 TEXT（与 tasks.tags 同范式；linked_ids 存
--      'x:<id>' / 'd:<rel>' 前缀区分摘录关联与文档关联，#26 双向关联读它）。
--   ⑤ collection_id 外键指向 collections，置 NULL = 未归档（ON DELETE SET NULL：
--      删文集不删摘抄，#20 红线）。
--   ⑥ 全部 IF NOT EXISTS / 幂等，可重入（与 0001~0004 同纪律）。
-- ============================================================================

-- ============ 文集（#20 收藏夹） ============
CREATE TABLE IF NOT EXISTS collections (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id    TEXT NOT NULL,
  name          TEXT NOT NULL,
  sort          INTEGER NOT NULL DEFAULT 0,     -- 排列顺序（新建追加；重排后续需要再动）
  created_at_ms INTEGER NOT NULL,
  UNIQUE(library_id, name)                      -- 同库文集不重名（改名时由模块层校验）
);

-- ============ 摘录片段（#18 Excerpt） ============
CREATE TABLE IF NOT EXISTS excerpts (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id     TEXT NOT NULL,
  content        TEXT NOT NULL,                 -- 摘录正文（选区文本，trim 后非空）
  source_doc_id  TEXT NOT NULL DEFAULT '',      -- 来源文档 rel（库内相对路径）
  source_anchor  TEXT NOT NULL DEFAULT '',      -- 选区位置 "from-to"（字符偏移，改文后仅作近似定位）
  tags           TEXT NOT NULL DEFAULT '',      -- 逗号分隔
  collection_id  INTEGER REFERENCES collections(id) ON DELETE SET NULL,
  linked_ids     TEXT NOT NULL DEFAULT '',      -- 逗号分隔（x:<id> 摘录 / d:<rel> 文档，#26）
  created_at_ms  INTEGER NOT NULL,
  updated_at_ms  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_excerpts_lib    ON excerpts(library_id, updated_at_ms);
CREATE INDEX IF NOT EXISTS idx_excerpts_coll   ON excerpts(library_id, collection_id);
CREATE INDEX IF NOT EXISTS idx_excerpts_source ON excerpts(library_id, source_doc_id);

-- ============ 版本推进（与 db.js 的 PRAGMA user_version 双写）============
INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('schema_version', '5');
