-- ============================================================================
-- V3.5.0 需求文档 #6 · 迁移 0004_task_v350 —— 任务模型补齐 + 每日快照
--
-- 【需求原文（#6）】
--   Task { id, title, status(todo|done|cancelled), dueAt, completedAt, priority,
--          sourceDocId, assignee, tags[] }；另建 DailySnapshot { date, total, done }
--          供趋势图使用，每次勾选完成落一条快照。
--
-- 【与既有 0003 的关系（改动前先读）】
--   ① status 映射：本表 state 列沿用 'open' | 'done'，本次补第三态 'cancelled'
--      （取消 ≠ 完成 ≠ 待办：counts / 统计 / 提醒一律把 cancelled 排除在
--      「未完成」之外，见 tasks/index.js 与 db/stats.js 的口径注释）。
--   ② completedAt = 0003 已有的 done_at_ms（命名不同语义相同，**不加重复列**）。
--   ③ dueAt = due_date + due_time 两列（0003 拍板：哪天与几点是两个维度）。
--   ④ source_doc_id / assignee 走 ALTER TABLE ADD COLUMN（SQLite 允许，NULL 兜底，
--      老任务两列为空 = 无来源 / 未指派，出参归 '' 与既有 note 口径一致）。
--   ⑤ 快照表按 (library_id, day) 主键 upsert：同一天多次勾选只保留最新全量计数，
--      趋势图取「当天结束时」的形态；写入由 tasks/index.js 的 toggle 在 tx 里做。
--   ⑥ 全部 IF NOT EXISTS / 幂等，可重入（与 0001~0003 同纪律）。
-- ============================================================================

ALTER TABLE tasks ADD COLUMN source_doc_id TEXT;   -- 来源文档（库内 rel 或文档 id；渲染层跳转用）
ALTER TABLE tasks ADD COLUMN assignee TEXT;        -- 指派人（自由文本；空 = 未指派）

-- ============ 每日快照（V3.5 #6：DailySnapshot，趋势图数据源） ============
CREATE TABLE IF NOT EXISTS task_daily_snapshots (
  library_id TEXT NOT NULL,                 -- 活动库 ID（lib-<ms>），与 tasks 同口径
  day        TEXT NOT NULL,                 -- 'YYYY-MM-DD'（本地时区自然日）
  total      INTEGER NOT NULL DEFAULT 0,    -- 当天快照时刻的全量任务数（不含 cancelled）
  done       INTEGER NOT NULL DEFAULT 0,    -- 当天快照时刻的已完成数
  PRIMARY KEY (library_id, day)
);

-- ============ 版本推进（与 db.js 的 PRAGMA user_version 双写）============
INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('schema_version', '4');
