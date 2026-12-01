-- ============================================================================
-- v3.1 批次二 · 迁移 0002_cards —— 创作模式设定卡结构化（REQ #12）
--
-- 【用户原话】
--   「创作模式哪个设定卡，我体验了下，交互不怎么样，进行调整吧，使用页面交互，
--     数据存储到 sq 里，类似于，在点击创作模式的时候，里面有几个固定的页面，
--     设定，然后里面分人物、背景、等等，当然也有关系图，再往下就是正文创作」
--
-- 【为什么要新表，而不是继续从 md 里解析】
--   现状（v3.0 批 6a）：设定卡 = 一篇 md，卡头用 frontmatter / 引用块写五项，
--   关系靠正文 `[[双链]]` 扫。问题：
--     · 改一个字段要动 md 语法（用户不该为了改「人物年龄」去背 frontmatter）；
--     · 关系只能靠双链**隐式**存在，没法「选两个卡 → 建一条带标签的关系」；
--     · 工作台没有「列表 / 筛选 / 排序」的结构化查询能力（每次全量正则扫盘）。
--   ★ 但 md 仍是真源（这条不能翻）：卡片表是**投影 + 增量**，md 文件照旧存在、照旧可编辑，
--     老库里的 md 卡走「提示式导入」（见 renderer 的 cardImportScan），**不静默转换、不改写原文件**。
--
-- 【设计口径】
--   · library_id + rel 唯一：一张卡对应库内一篇 md（rel 为卡片文档的库内相对路径）。
--     rel 允许为 ''（纯 DB 卡，尚未落文件）—— 但 UI 默认总是先落文件再入库，避免「库里没有这张卡」。
--   · fields 用 TEXT 存 JSON：卡头字段是**开放集合**（不同场景不同字段：人物有年龄/外貌，
--     地点有气候/人口），用固定列会逼着每加一个字段就写一次迁移。JSON 在这里是对的。
--   · 关系独立成表 card_relations：from/to 都指向 cards.id，带 label 与 note。
--     双向展示由查询侧处理（不去写两行），单向语义靠 directed 标记。
--   · 全部 CREATE ... IF NOT EXISTS —— 迁移可重入。
--   · 时间统一 INTEGER epoch 毫秒（与 0001 口径一致）。
-- ============================================================================

-- ============ 设定卡（人物 / 势力 / 地点 / 物品 / 体系 / 事件 / 自定义）============
CREATE TABLE IF NOT EXISTS cards (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id  TEXT    NOT NULL,
  rel         TEXT    NOT NULL DEFAULT '',   -- 卡片文档的库内相对路径；'' = 纯 DB 卡（尚未落文件）
  type_key    TEXT    NOT NULL DEFAULT 'custom',  -- 与 renderer 的 CARD_TYPES.key 同域
  name        TEXT    NOT NULL,
  aliases     TEXT    NOT NULL DEFAULT '',   -- 逗号分隔的别名（与 md 卡头 aliases 同口径）
  one_line    TEXT    NOT NULL DEFAULT '',   -- 一句话简介（列表 / 关系图节点标签用）
  fields      TEXT    NOT NULL DEFAULT '{}', -- JSON：类型专属字段（开放集合，见上）
  body        TEXT    NOT NULL DEFAULT '',   -- 正文（Markdown 片段）
  source      TEXT    NOT NULL DEFAULT 'ui', -- 'ui' = 工作台新建 / 'import' = 从 md 导入
  created_ms  INTEGER NOT NULL,
  updated_ms  INTEGER NOT NULL
);
-- 同一库内「同一篇 md」只允许一条卡；纯 DB 卡（rel=''）不受此约束，故用部分索引
CREATE UNIQUE INDEX IF NOT EXISTS ux_cards_lib_rel
  ON cards(library_id, rel) WHERE rel <> '';
-- 工作台主查询：按库 + 类型列出（人物页 / 地点页），再按名字排
CREATE INDEX IF NOT EXISTS ix_cards_lib_type ON cards(library_id, type_key, name);
-- 重名检测（导入去重、新建查重都靠它）
CREATE INDEX IF NOT EXISTS ix_cards_lib_name ON cards(library_id, name);

-- ============ 卡片关系（关系图的数据源）============
CREATE TABLE IF NOT EXISTS card_relations (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  library_id  TEXT    NOT NULL,
  from_id     INTEGER NOT NULL,              -- cards.id
  to_id       INTEGER NOT NULL,              -- cards.id
  label       TEXT    NOT NULL DEFAULT '',   -- 关系标签（师徒 / 宿敌 / 隶属 / 位于…）
  note        TEXT    NOT NULL DEFAULT '',   -- 关系说明（图上悬停显示）
  directed    INTEGER NOT NULL DEFAULT 1,    -- 1 = 单向（A→B），0 = 双向（对称展示）
  source      TEXT    NOT NULL DEFAULT 'ui', -- 'ui' / 'link'（从 [[双链]] 扫出来的）/ 'import'
  created_ms  INTEGER NOT NULL,
  updated_ms  INTEGER NOT NULL,
  FOREIGN KEY (from_id) REFERENCES cards(id) ON DELETE CASCADE,
  FOREIGN KEY (to_id)   REFERENCES cards(id) ON DELETE CASCADE
);
-- 同一对卡片 + 同一标签只存一条（重复点「加关系」不该长出两条一样的边）
CREATE UNIQUE INDEX IF NOT EXISTS ux_rel_edge
  ON card_relations(library_id, from_id, to_id, label);
CREATE INDEX IF NOT EXISTS ix_rel_from ON card_relations(library_id, from_id);
CREATE INDEX IF NOT EXISTS ix_rel_to   ON card_relations(library_id, to_id);

-- ============ 工作台布局记忆（每个库一份，跨重启保持）============
-- 用户把「人物页」切成卡片网格、关掉「正文创作」页 —— 这些是使用习惯，该记住。
CREATE TABLE IF NOT EXISTS workbench_layout (
  library_id  TEXT PRIMARY KEY,
  pages       TEXT NOT NULL DEFAULT '',  -- JSON：当前可用的分页与顺序（与内置页合并）
  active_page TEXT NOT NULL DEFAULT 'character',
  view_mode   TEXT NOT NULL DEFAULT 'grid', -- grid / list
  updated_ms  INTEGER NOT NULL
);

-- ============ 版本推进（与 db.js 的 PRAGMA user_version 双写）============
INSERT OR REPLACE INTO schema_meta(key, value) VALUES ('schema_version', '2');
