-- ============================================================================
-- v2.9 P1 · 迁移 0001_init —— 首个 schema（建表 SQL 照抄《v2.9 SQLite 落地方案》§3.1）
--
-- 【与 §3.1 的两处刻意差异，实现时必须知道】
--   1) §3.1 顶部那 4 条「连接级 PRAGMA」（journal_mode / synchronous /
--      foreign_keys / busy_timeout）**不放在本文件里**，由 `db/db.js`
--      在每次 open 之后立即执行。原因：PRAGMA 是「连接级」状态而不是 schema，
--      放进迁移事务里会在二次打开时被重复执行，且 `journal_mode` 在事务内切换
--      的行为随 SQLite 版本不同（WAL 甚至直接报错）。schema 归迁移文件、
--      连接状态归 db.js，职责分离。
--   2) §3.1 的 `INSERT OR IGNORE INTO schema_meta ... ('schema_version','0')`
--      保留在本文件（它是 schema 引导行）。`db.js` 在迁移执行前会先做一次
--      「schema_meta 不存在则建表 + 播种』的引导，保证 0001 能读到版本号。
--
-- 【设计前提（§3.0）】
--   · 本库是「索引 + 统计」库，不是正文仓库；所有跟文档相关的表都是磁盘 md 的投影，
--     允许被清空重建（md 才是真源）。
--   · 时间字段：统一 INTEGER epoch 毫秒（*_ms / *_at）；只有「自然日」用 TEXT 'YYYY-MM-DD'（本地时区）。
--   · 主键：库/文档用业务键（library_id + rel）保证幂等重建；明细行用 AUTOINCREMENT 代理键。
--   · 全部 CREATE ... IF NOT EXISTS —— 迁移可重入，手工补建也不炸。
-- ============================================================================

-- ============ 迁移元表 ============
CREATE TABLE IF NOT EXISTS schema_meta (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);
-- 约定：key='schema_version'，value 为整数文本，如 '1'
INSERT OR IGNORE INTO schema_meta(key, value) VALUES ('schema_version', '0');

-- ============ 库（与 settings.libraries 对应，为 FK 提供锚点）============
-- 注意：这张表是 settings.libraries 的**投影**，settings.json 仍是库列表的真源；
-- 本表只为 FK 提供锚点，删了重建即可（§2.1 第 3 行：设置留文件、不进 DB）。
CREATE TABLE IF NOT EXISTS libraries (
  id           TEXT PRIMARY KEY,               -- 沿用 settings.libraries[].id（'lib-1' / 'lib-<ts>'）
  name         TEXT NOT NULL,
  path         TEXT NOT NULL,                  -- 库根目录绝对路径
  added_at_ms  INTEGER NOT NULL,               -- 首次入库时间（epoch ms）
  last_scan_ms INTEGER,                        -- 上次全量/增量扫描完成时间；NULL=从未扫过
  UNIQUE(path)
);

-- ============ 文档索引（派生缓存，正文在磁盘 md）============
CREATE TABLE IF NOT EXISTS documents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id    TEXT    NOT NULL REFERENCES libraries(id) ON DELETE CASCADE,
  rel           TEXT    NOT NULL,              -- 库内相对路径，'/' 分隔（与现有 toRel 同口径）
  abs_path      TEXT    NOT NULL,              -- 便于排查/直接打开
  dir_rel       TEXT    NOT NULL DEFAULT '',   -- 所在目录（列表分组/类型归档用）
  name          TEXT    NOT NULL,              -- 文件名（含 .md）
  title         TEXT    NOT NULL,              -- 解析标题（文件名日期前缀剥离后）
  doc_date      TEXT,                          -- 'YYYY-MM-DD'；非日期命名文档为 NULL
  author        TEXT    NOT NULL DEFAULT '',   -- 摘抄卡片「**作者：**」行（≠ 书名）
  book_title    TEXT    NOT NULL DEFAULT '',   -- 摘抄卡片「**书名：**」行；支撑 stats:source-dist by=book
  doc_type      TEXT    NOT NULL DEFAULT '',   -- 标签首值 > 文件名覆盖 > 作者分类；无则 ''（渲染层归「未分类」）
  word_count    INTEGER NOT NULL DEFAULT 0,    -- 字数（口径见 §5.3；本项目取「与状态栏一致」的去空白字符数）
  size_bytes    INTEGER NOT NULL DEFAULT 0,    -- 磁盘 size，失效判定用
  mtime_ms      INTEGER NOT NULL DEFAULT 0,    -- 磁盘 mtimeMs，失效判定用
  content_hash  TEXT,                          -- 可选：sha1(正文) 前 16 位；mtime 相同但内容变时的兜底
  indexed_at_ms INTEGER NOT NULL,              -- 本行写入/更新时间
  UNIQUE(library_id, rel)
);
CREATE INDEX IF NOT EXISTS idx_doc_lib      ON documents(library_id);               -- 「按库查文档」
CREATE INDEX IF NOT EXISTS idx_doc_lib_date ON documents(library_id, doc_date DESC); -- 列表默认排序
CREATE INDEX IF NOT EXISTS idx_doc_lib_type ON documents(library_id, doc_type);      -- 类型胶囊筛选
CREATE INDEX IF NOT EXISTS idx_doc_name     ON documents(name);                      -- 篇名搜索

-- ============ 标签（来自文档「**标签：**」行，多值）============
CREATE TABLE IF NOT EXISTS tags (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE
);
CREATE TABLE IF NOT EXISTS doc_tags (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  tag_id INTEGER NOT NULL REFERENCES tags(id)      ON DELETE CASCADE,
  PRIMARY KEY (doc_id, tag_id)
);
CREATE INDEX IF NOT EXISTS idx_doctags_tag ON doc_tags(tag_id);

-- ============ 待办条目（从 md 的「- [ ] / - [x]」行抽取，带行号）============
CREATE TABLE IF NOT EXISTS todos (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  doc_id        INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  line_no       INTEGER NOT NULL,              -- 1-based 行号，用于「跳回原文该行」
  text          TEXT    NOT NULL,              -- 去掉「- [ ] 」标记后的正文
  done          INTEGER NOT NULL DEFAULT 0,    -- 0 未完成 / 1 已完成
  due_date      TEXT,                          -- 可选：从 checkbox 行「截止 YYYY-MM-DD」解析；无则 NULL
  scope         TEXT    NOT NULL DEFAULT 'body', -- 'meeting_todo_section' = 落在会议「待办」小节内；其余 'body'
  created_at_ms INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_todo_doc   ON todos(doc_id);          -- 「按文档查其待办」
CREATE INDEX IF NOT EXISTS idx_todo_state ON todos(done, doc_id);    -- 「按状态查待办」（v2.8 #4 待办视图核心查询）
CREATE INDEX IF NOT EXISTS idx_todo_scope ON todos(scope, done);     -- 会议闭环率：只统计待办小节内 checkbox

-- ============ 会议关联人（正式参与人 + 待办里被 @ 的负责人，合并统计）============
-- 定案：不加 source 列，「正式参与人」与「@负责人」合并（个人笔记应用，两者在用户心中同义）；
--       摘要标签相应为「最常出现」而非「参与最多」。
CREATE TABLE IF NOT EXISTS doc_people (
  doc_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
  person TEXT    NOT NULL,                     -- 去重后的姓名（来源不区分）
  PRIMARY KEY (doc_id, person)
);
CREATE INDEX IF NOT EXISTS idx_people_person ON doc_people(person);  -- 「最常出现的人」Top N

-- ============ 统计日聚合（DB 为唯一真源，ECharts 数据源）============
CREATE TABLE IF NOT EXISTS stats_daily (
  day          TEXT    NOT NULL,               -- 'YYYY-MM-DD'（本地时区）
  library_id   TEXT,                           -- NULL = 全库合计行；否则单库
  docs_opened  INTEGER NOT NULL DEFAULT 0,
  docs_saved   INTEGER NOT NULL DEFAULT 0,
  words_added  INTEGER NOT NULL DEFAULT 0,     -- 保存时净增字数，可为负
  todos_done   INTEGER NOT NULL DEFAULT 0,
  read_seconds INTEGER NOT NULL DEFAULT 0,     -- 阅读时长（可选，先留字段）
  PRIMARY KEY (day, library_id)
);

-- ============ 通用 KV（可选；不存设置，只存一次性迁移标记等技术位）============
-- 说明：设置/UI 态一律留 settings.json，本表不承担设置存储职责；删表不影响任何设置正确性。
-- 正当用途：'stats_epoch_day'（统计趋势起点，§3.5）等一次性技术标记。
CREATE TABLE IF NOT EXISTS app_kv (
  key   TEXT PRIMARY KEY,
  value TEXT
);
