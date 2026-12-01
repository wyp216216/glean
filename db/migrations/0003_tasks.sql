-- ============================================================================
-- v3.3 批次二（V3.2 遗留 #15）· 迁移 0003_tasks —— 任务工作台结构化存储（REQ-A1 之后的 B1）
--
-- 【用户原话 / 拍板】
--   「待办与任务合并 + 年月日视图 + 定时计划 + SWOT/行为分析」；
--   2026-10-21 若云老师拍板：**任务完全独立存数据库，不碰 md** ——
--   md 里的 `- [ ]` 不再承载待办，老库 checkbox **不迁移、不展示**（规格「已拍板」节）。
--
-- 【与既有 todo 的关系（改动前先读）】
--   ① `todo:scan` / `todo:toggle` 两条通道**保留不动** —— 它们的出参还被四个别处消费
--      （项目工作台 renderProjectPane / 任务清单面板 renderTaskPane / 会议工作台
--      renderMeetingsPane / 报告骨架 buildReportSkeleton）。删通道 = 四处全塌。
--   ② 本表只是「任务工作台」这个视图的**唯一数据源**；md 扫描那条链路照旧服务上面四处。
--   ③ 老库 md checkbox 不入本表（拍板：不迁移）—— 故本迁移**不写任何数据搬运语句**，
--      只建表建索引。跑在用户库上是纯增量，零数据风险。
--
-- 【设计口径】
--   · library_id 隔离：与 todos / cards 同口径，用 `lib-<ms>` 形态的活动库 ID。
--   · 时间两类：
--       - 时刻 → INTEGER epoch 毫秒（*_at_ms / plan_at_ms，与 0001 口径一致）；
--       - 自然日 → TEXT 'YYYY-MM-DD'（本地时区，与 stats_daily.day 同口径）。
--     due_date / due_time 分开存：「哪天」与「几点」是两个独立维度（可只定日不定点）。
--   · recurrence 存 JSON 文本（开放集合：kind/every/until…），与 cards.fields 同理由 ——
--     用固定列会逼着每加一种重复规则就写一次迁移。
--   · 硬删（无软删）：规格未要求回收站；任务不是正文，删了不该留幽灵行。
--   · 全部 CREATE ... IF NOT EXISTS —— 迁移可重入（与 0001/0002 一致）。
--   · 末尾推进 schema_meta；版本真源仍是 PRAGMA user_version（db.js 双写）。
-- ============================================================================

-- ============ 任务（待办与任务合并后的唯一载体）============
CREATE TABLE IF NOT EXISTS tasks (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id    TEXT    NOT NULL,                      -- 活动库 ID（lib-<ms>）
  title         TEXT    NOT NULL,                      -- 任务标题（必填）
  note          TEXT,                                  -- 备注（可空）
  state         TEXT    NOT NULL DEFAULT 'open',       -- open | done
  due_date      TEXT,                                  -- 'YYYY-MM-DD'（自然日，可空）
  due_time      TEXT,                                  -- 'HH:MM'（可空；只定日不定点时留空）
  plan_at_ms    INTEGER,                               -- 定时计划（epoch ms，可空；触发提醒/排序用）
  recurrence    TEXT,                                  -- JSON：{kind:'daily'|'weekly'|'monthly'|'custom', every:n, until:'YYYY-MM-DD'}
  priority      INTEGER NOT NULL DEFAULT 1,            -- 0 低 / 1 普通 / 2 高 / 3 紧急
  tags          TEXT,                                  -- 逗号分隔
  source        TEXT    NOT NULL DEFAULT 'manual',     -- manual | import
  created_at_ms INTEGER NOT NULL,
  updated_at_ms INTEGER NOT NULL,
  done_at_ms    INTEGER                                -- 完成时刻（epoch ms；state 回 open 时置 NULL）
);
-- 工作台主查询：按库 + 状态列出（未完成 / 已完成两档），也是 counts 聚合的走法
CREATE INDEX IF NOT EXISTS idx_tasks_lib_state ON tasks(library_id, state);
-- 日/周/月/年四档时间窗全按 due_date 切（含范围扫描），单列组合索引
CREATE INDEX IF NOT EXISTS idx_tasks_lib_due   ON tasks(library_id, due_date);
-- 定时计划侧：按触发时刻排序 / 找「即将到点」的任务
CREATE INDEX IF NOT EXISTS idx_tasks_lib_plan  ON tasks(library_id, plan_at_ms);

-- ============ 版本推进（与 db.js 的 PRAGMA user_version 双写）============
INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('schema_version', '3');
