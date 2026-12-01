-- ============================================================================
-- V3.5.0 需求文档 #12 · 迁移 0006_plan_v350 —— 里程碑（月度目标拆解）
--
-- 【需求原文（#12）】
--   新增里程碑：分析段的月度目标（10-01 → 10-31 窗口）可拆解为里程碑，
--   里程碑进度自动从下属任务汇总。
--
-- 【与既有表的关系（改动前先读）】
--   ① tasks 加 milestone_id 列（ALTER 增量，NULL = 不挂里程碑，老任务零影响）。
--   ② 进度自动汇总：milestones:list 出参按 SQL 子查询聚合 done/total（done = state='done'
--     且挂在该里程碑下的任务数；total = 挂靠总数，cancelled 不进分母）——渲染层只画。
--   ③ 删里程碑不删任务：milestone_id 置 NULL（ON DELETE SET NULL，与 0005 文集同纪律）。
--   ④ 全部 IF NOT EXISTS / 幂等，可重入。
-- ============================================================================

CREATE TABLE IF NOT EXISTS milestones (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id    TEXT NOT NULL,
  title         TEXT NOT NULL,
  due_date      TEXT,                            -- 目标日（YYYY-MM-DD，可空 = 月度窗口尾）
  created_at_ms INTEGER NOT NULL
);

ALTER TABLE tasks ADD COLUMN milestone_id INTEGER REFERENCES milestones(id) ON DELETE SET NULL;

-- ============ 版本推进（与 db.js 的 PRAGMA user_version 双写）============
INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('schema_version', '6');
