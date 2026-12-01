-- ============================================================================
-- v3.48.0 迁移 0007_tasks_global —— 任务 / 里程碑 / 任务快照「去库分区」
--
-- 【用户原话 / 拍板】2026-11-17 若云老师：
--   「我不希望日记、摘书、待办什么的这些功能跟随切库走……要不然一会这个库，一会那个库，太乱了吧」
--   「待办不应该按文档库分家，任务是我的任务」
--
-- 【为什么用归一而不是改查询】
--   任务的数据层（Electron: tasks/index.js；Tauri: commands.rs 的 tasks_*）就是按
--   library_id 这个字符串过滤的，两端各有一套实现。若改成「查询时不筛库」，要动
--   30+ 处 SQL 与十几处 Rust 过滤点，两端必然漂移。
--   更稳的做法：**把这个分区键固定成哨兵值 '__all__'** ——
--     · 数据层一行不改（它本来就不关心这个字符串的含义）；
--     · 读路径天然全命中（渲染层所有任务调用统一带 '__all__'，见 renderer.js 的 TASK_GLOBAL_LIB）；
--     · 写路径照旧（新任务也写 '__all__'）。
--   历史行由本迁移一次性搬过来（幂等：WHERE library_id <> '__all__'）。
--
-- 【不动的东西】
--   · documents / stats_daily（阅读统计）仍按库分区 —— 那些**本来就该按库**（不同库是不同的文档集）。
--   · 任务快照表合并时 total/done 取 SUM：它是「当天全量计数」，跨库合并后的总数才是全局视图的真值。
-- ============================================================================

-- ============ 任务：全部归一到全局池 ============
UPDATE tasks SET library_id = '__all__' WHERE library_id <> '__all__';

-- ============ 里程碑：同上 ============
UPDATE milestones SET library_id = '__all__' WHERE library_id <> '__all__';

-- ============ 任务每日快照：先按天合并（主键是 library_id + day，直接 UPDATE 会撞键），再删旧行 ====
INSERT OR REPLACE INTO task_daily_snapshots(library_id, day, total, done)
SELECT '__all__', day, SUM(total), SUM(done)
FROM task_daily_snapshots
WHERE library_id <> '__all__'
GROUP BY day;

DELETE FROM task_daily_snapshots WHERE library_id <> '__all__';

-- ============ 版本推进（与 db.js 的 PRAGMA user_version 双写）============
INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('schema_version', '7');
