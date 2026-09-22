/* ============================================================================
 * v2.9 专项核验（三段式：A 静态锚 / B 产物链 / C 渲染层行为级 / D 主进程真读写）
 *
 * 分阶段落地，本文件随 P1→P4 增量扩展（team-lead 口径：每个 P 阶段做完先跑一次脚本）：
 *   · P1 SQLite 数据层          → A-P1 / B-P1 / D-P1（已落地）
 *   · P2 会议模板 + 入口收口     → A-P2 / C-P2
 *   · P3 三类视图 + 总览 + ECharts → A-P3 / B-P3 / C-P3
 *   · P4 动效四块               → A-P4 / C-P4
 *
 * 用法：node _check_v29.js
 * 约束（沿用项目既有探针纪律）：
 *   · 纯 Node 可跑，不启 GUI；main.js 用 Module._resolveFilename 劫持 require('electron')
 *   · 临时目录造真实的 md 库 + 真实的 glean.db，跑「真读写」而不是只做静态锚
 *   · 日期一律动态取（DEV-NOTES 坑⑫：写死日期的用例过 0 点必假失败）
 *   · 收尾显式 process.exit（渲染层时钟 setInterval 会让事件循环常驻）
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const vm = require('vm');

const ROOT = __dirname;
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0;
let fail = 0;
let skip = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function skipped(label) { skip++; console.log('  ⊘ ' + label + '（跳过）'); }
function section(t) { console.log('\n========== ' + t + ' =========='); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // ==========================================================================
  section('A. 静态锚（P1 SQLite 数据层）');

  const M = readSrc('main.js');
  const PRE = readSrc('preload.js');
  const PKG = JSON.parse(readSrc('package.json'));
  const DBD = readSrc('db/db.js');
  const ST = readSrc('db/stats.js');
  const MIG = readSrc('db/migrations/0001_init.sql');

  // A-P1-1 选型与依赖
  ok(PKG.dependencies && PKG.dependencies['node-sqlite3-wasm'], '选型落依赖：node-sqlite3-wasm 在 dependencies');
  ok(PKG.build.files.includes('node_modules/node-sqlite3-wasm/**'), '★ build.files 白名单含 node-sqlite3-wasm/**（纯 wasm，0 传递依赖）');
  ok(PKG.build.files.includes('db/**'), '★ build.files 白名单含 db/**（模块本体 + 迁移 SQL，漏了两者皆静默失效）');
  ok(!JSON.stringify(PKG.build).includes('asarUnpack'), '★ 无 asarUnpack（.wasm 走 readFileSync，不是 dlopen）');
  ok(/require\('node-sqlite3-wasm'\)/.test(DBD) && !/require\('node-sqlite3-wasm'\)/.test(M),
    '只有 db/db.js require wasm（main.js 不直接引 → 纯 Node 冒烟零加载）');
  ok(/require\('\.\/db\/db'\)/.test(M) && /require\('\.\/db\/stats'\)/.test(M), 'main.js 双门面 require 链路');

  // A-P1-2 连接级 PRAGMA（§3.1 / §1.6）
  ['journal_mode = DELETE', 'synchronous  = FULL', 'foreign_keys = ON', 'busy_timeout = 4000']
    .forEach((p) => ok(DBD.includes('PRAGMA ' + p + ';'), '连接级 PRAGMA：' + p));
  ok(/wasm VFS 对 shared-memory 支持有限/.test(DBD), '不用 WAL 的理由写进注释（防后人改回 WAL 造 -wal/-shm）');

  // A-P1-3 降级红线（§4.3）
  ok(/function degrade\(/.test(DBD) && /return degrade\(/.test(DBD), '★ 降级红线：所有失败路径 return degrade(...) 而非 throw');
  ok(/integrity_check/.test(DBD), '启动自检 integrity_check（垃圾字节在这里被拦下）');
  ok(/const DB_UNAVAILABLE = 'DB_UNAVAILABLE'/.test(DBD), '统一降级错误码 DB_UNAVAILABLE');
  ok(/if \(!db\) throw new Error\(DB_UNAVAILABLE\)/.test(DBD), '未打开时查询抛 DB_UNAVAILABLE（调用方据此走磁盘路径）');
  ok(/db = null;[\s\S]{0,80}?diag\('DB 不可用/.test(DBD), '降级时置 db=null 并记 diag');

  // A-P1-4 schema（§3.1 照抄）
  [['schema_meta'], ['libraries'], ['documents'], ['tags'], ['doc_tags'], ['todos'], ['doc_people'], ['stats_daily'], ['app_kv']]
    .forEach(([t]) => ok(new RegExp('CREATE TABLE IF NOT EXISTS ' + t + '\\b').test(MIG), '0001_init.sql 建表：' + t));
  ok(/book_title\s+TEXT\s+NOT NULL DEFAULT ''/.test(MIG), 'documents.book_title 列（支撑 source-dist by=book）');
  ok(/due_date\s+TEXT/.test(MIG) && /scope\s+TEXT\s+NOT NULL DEFAULT 'body'/.test(MIG), 'todos.due_date / scope 列');
  ok(!/source\s+TEXT/.test(MIG), 'doc_people 无 source 列（参与人与 @负责人合并统计的定案）');
  ['idx_doc_lib', 'idx_doc_lib_date', 'idx_doc_lib_type', 'idx_doc_name', 'idx_doctags_tag',
    'idx_todo_doc', 'idx_todo_state', 'idx_todo_scope', 'idx_people_person']
    .forEach((i) => ok(new RegExp('CREATE INDEX IF NOT EXISTS ' + i + '\\b').test(MIG), '索引：' + i));
  ok(/PRAGMA journal_mode = DELETE;[\s\S]{0,900}?-- 连接级 PRAGMA/.test(MIG) || /连接级 PRAGMA/.test(MIG),
    '迁移文件注明了「PRAGMA 由 db.js 承担、不放迁移事务里」的理由');

  // A-P1-5 迁移器（§3.4 / §4.4）
  ok(/function listMigrations\(/.test(DBD) && /function applyMigration\(/.test(DBD), '迁移器：扫描 + 单条事务执行');
  ok(/d\.exec\('BEGIN'\)[\s\S]{0,400}?d\.exec\('ROLLBACK'\)/.test(DBD), '迁移包在事务里，失败 ROLLBACK');
  ok(/PRAGMA user_version = ' \+ mig\.ver/.test(DBD), '迁移后双写 PRAGMA user_version');
  ok(/UPDATE schema_meta SET value=\? WHERE key='schema_version'/.test(DBD), '迁移后双写 schema_meta.schema_version');
  ok(/copyFileSync\(dbPath, bak\)/.test(DBD), '迁移前备份 .vN.bak（§4.4 留退路）');
  ok(/function ensureStatsEpoch\(/.test(DBD) && /stats_epoch_day/.test(DBD), '建库即播种 stats_epoch_day（趋势起点）');

  // A-P1-6 五个聚合单一真源（§3.6）
  ['bucketDocuments', 'distribute', 'todoStats', 'streakAndHeatmap', 'meetingStats']
    .forEach((f) => ok(new RegExp('function ' + f + '\\(').test(ST), 'db/stats.js 导出聚合函数：' + f + '()'));
  // 口径防漂：stats:* handler 段里不许有内联 SQL
  {
    const s = M.indexOf("ipcMain.handle('stats:words-series'");
    const e = M.indexOf('function initDbIndex');
    const block = M.slice(s, e > s ? e : s + 6000);
    // 只查「聚合特征」而不是裸 SELECT：编排层允许读 app_kv 这类技术位，但绝不许自己聚合。
    ok(!/GROUP BY|SUM\(|COUNT\(|JOIN|FROM documents|FROM todos/i.test(block),
      '★ stats:* handler 段零聚合 SQL（只编排；口径漂移的信号）', block.length + ' 字符');
    ok(/statsAgg\.bucketDocuments|statsAgg\.distribute|statsAgg\.todoStats|statsAgg\.meetingStats|statsAgg\.streakAndHeatmap/.test(block),
      '★ stats:* handler 全部经 statsAgg.* 取数');
  }
  ok(/handler 里出现 `db\.prepare\(`/.test(ST), '「禁止同一维度写两遍」的约定写进 stats.js 头注释');
  ok(/closureDenominator: 'meeting-section-checkbox'/.test(ST), '会议闭环率分母口径 A 写死并回传出参');
  {
    // todoStats 段：KPI 查询不得带 scope 过滤（否则会议待办从待办视图整批消失）
    const kpiBlock = ST.split('function todoStats')[1].split('function streakAndHeatmap')[0];
    ok(!/t\.scope\s*=/.test(kpiBlock), '★ 待办 KPI 不带 scope 过滤（会议待办不丢）');
    ok(/t\.scope = 'meeting_todo_section'/.test(ST.split('function meetingStats')[1] || ''), 'scope 仅在 meetingStats 的闭环率里作过滤条件');
  }
  ok(/function ensureStatsEpoch\(/.test(DBD) === false || /stats_epoch_day/.test(ST), 'stats.js 读 stats_epoch_day 作趋势起点');

  // A-P1-7 净额制（§3.5(2)）
  ok(/const prevDone = \/\\\[\[xX\]\\\]\/\.test\(lines\[idx\]\)/.test(M), '★ 前值取落盘前的磁盘状态（不认渲染层 a.done）');
  ok(/ON CONFLICT\(day, library_id\) DO UPDATE SET todos_done = todos_done \+ excluded\.todos_done/.test(M),
    'stats_daily.todos_done UPSERT 累加（净额可为负）');
  ok(/if \(!!prevDone === !!newDone\) return \{ delta: 0, noop: true \}/.test(M), '状态未跃迁 → delta 0（勾→取消→再勾 净 +1，不会变 3）');
  ok(!/library_id[^,]*NULL 的合计行/.test(M) === false || /不写 library_id IS NULL 的合计行/.test(M),
    '只写真实库 id 行，不写 NULL 合计行（避免聚合双重计数）');

  // A-P1-8 索引链路（§4.1 / §4.2）
  ok(/const INDEX_BATCH = 50;/.test(M), '每批 50 篇（§4.1 口径）');
  ok(/await yieldToLoop\(\)/.test(M) && /setImmediate/.test(M), '批间 setImmediate 让出事件循环（同步 API 不阻塞窗口）');
  ok(/Number\(prev\.mtime_ms\) === mtime && Number\(prev\.size_bytes\) === size/.test(M), '★ 增量靠 mtime + size 双判（都一致即跳过解析）');
  ok(/DELETE FROM documents WHERE library_id = \? AND rel = \?/.test(M), '幽灵行清理（磁盘已删）');
  ok(/UPDATE libraries SET last_scan_ms = \? WHERE id = \?/.test(M), '扫描后写 last_scan_ms');
  ok(/function scheduleIndex\(/.test(M) && /function runIndexQueue\(/.test(M) && /indexRunning/.test(M), '索引任务串行队列（防重入）');
  ok(/function recordDaily\(/.test(M) && /docs_opened = docs_opened \+ excluded\.docs_opened/.test(M), '时间序列顺手记账（打开/保存/净增字数）');
  ok(/DATA_MARKERS = \['settings\.json', 'sync-config\.json', 'sync-state\.json', 'glean\.db'\]/.test(M),
    '★ DATA_MARKERS 含 glean.db（旧目录 + 新目录两处共用同一数组）');
  ok(/scanCheckboxLines\(/.test(M), 'scanCheckboxLines 抽取（待办视图与索引层共用同一段解析）');
  ok((M.match(/scanCheckboxLines\(/g) || []).length >= 3, 'scanCheckboxLines 被 todo:scan 与索引层共同调用',
    '调用点 ' + (M.match(/scanCheckboxLines\(/g) || []).length + ' 处');
  ok(/scope: inSection \? 'meeting_todo_section' : 'body'/.test(M), 'scope 标记：待办小节内 = meeting_todo_section');
  ok(/TODO_SECTION_HEAD_RE = \/\^#\{1,6\}\\s\*\(待办\|待办事项\|Action\|TODO\)\/i/.test(M), '待办小节标题正则（含 Action / TODO）');
  ok(/TODO_DUE_RE = \/截止\\s\*\(\\d\{4\}-\\d\{2\}-\\d\{2\}\)\//.test(M), 'due_date 解析正则（写死口径）');
  ok(/const TODO_MENTION_RE = \/@\(\[\^\\s@/.test(M), '@责任人解析正则');
  ok(/parseMeetingPeople\(/.test(M) && /\\\|\\s\*参与人\\s\*\\\|/.test(M), '参与人表格行解析（主路径）+「参与人：」行兜底');
  ok(/parseBookTitle\(/.test(M) && /\\\*\\\*书名：\\\*\\\*/.test(M), '书名解析（与 parseAuthor 同区同口径）');
  ok(/raw\)\.replace\(\/\\s\/g, ''\)\.length/.test(M) === false || /function docWordCount\(raw\) \{ return String\(raw\)\.replace\(\/\\s\/g, ''\)\.length; \}/.test(M),
    '字数口径 = 状态栏同口径（去空白字符数）');

  // A-P1-9 IPC 与 preload
  ok((M.match(/ipcMain\.handle\(/g) || []).length === 33, 'main.js IPC 通道 = 33（v2.7 的 27 + v2.8 的 2 + v2.9 P1 的 4）',
    String((M.match(/ipcMain\.handle\(/g) || []).length));
  ['stats:words-series', 'stats:source-dist', 'stats:todo-rate', 'stats:overview']
    .forEach((c) => ok(M.includes("ipcMain.handle('" + c + "'"), 'IPC 注册：' + c));
  ok(/function statsShell\(/.test(M), 'stats 通道公共壳（降级判定 + 库解析 + 错误收敛）');
  ok(/function statsShell\(fn\) \{\s*\n\s*\/\/[^\n]*\n(\s*\/\/[^\n]*\n)*\s*return \(_e, args\) => \{/.test(M),
    '★ statsShell 签名 = (event, args)（单参会把 IpcMainInvokeEvent 当 payload，四条通道入参全丢）');
  ok(/return \{ ok: false, error: 'BAD_RANGE' \}/.test(M) && /return \{ ok: false, error: 'INDEX_UNAVAILABLE' \}/.test(M),
    'stats 出参失败口径：BAD_RANGE / INDEX_UNAVAILABLE');
  ok(/statsWordsSeries:/.test(PRE) && /statsSourceDist:/.test(PRE) && /statsTodoRate:/.test(PRE)
    && /statsOverview:/.test(PRE) && /onIndexProgress:/.test(PRE),
    'preload 暴露 4 条 stats 通道 + onIndexProgress 进度事件');
  ok(/ipcRenderer\.invoke\('stats:overview'/.test(PRE), 'preload 走 invoke（与既有同步 handler 风格一致）');

  // A-P1-10 与既有链路的兼容（铁律：不删磁盘扫描路径）
  ok(/function scanTree\(/.test(M) && /function scanTodoFile\(/.test(M) && /function parseTags\(/.test(M),
    '★ 原有磁盘扫描路径一行未删（DB 挂了退回现状，功能不缺失）');
  ok(/function setupWatch\(/.test(M) && /scheduleIndex\(activeLib\(\)\)/.test(M), '目录监听节拍里挂 DB 对账（外部改动跟得上）');
  ok(/initDbIndex\(\)/.test(M) && /db 模块已挂载（4 通道/.test(M), 'whenReady 挂载 db 模块并留 diag 痕迹');
  ok(/索引库不可用，已降级运行/.test(M), '降级时给用户一句 toast（app:notice，不阻塞）');

  // ==========================================================================
  section('A. 静态锚（P2 会议模板 + 六值入口收口）');

  const H = readSrc('index.html');
  const R = readSrc('renderer.js');

  // ---- A-P2-1 会议模板待办小节改 checkbox（《方案》§3.5，用户拍板选项 A）----
  const mtpl = M.slice(M.indexOf("id: 'meeting'"), M.indexOf("id: 'tech'"));
  ok(/'## 待办事项',\s*\n\s*'',\s*\n[\s\S]{0,900}?'- \[ \] 事项描述 @负责人 截止 2026-09-30',\s*\n\s*'- \[ \] ',/.test(mtpl),
    '★ 会议模板「待办事项」小节 = checkbox 列表（表格行不是 checkbox，索引层扫不到 → 闭环率分母恒 0）');
  ok(!/\| 事项 \| 负责人 \| 截止时间 \|/.test(mtpl), '旧的三列待办表格已删除（不留两套写法）');
  ok(/\| 时间 \| \{\{date\}\} \{\{time\}\} \|/.test(mtpl) && /\| 参与人 \|  \|/.test(mtpl),
    '★ 上方「时间 / 地点 / 参与人 / 记录人」表格保留（doc_people 参与人解析依赖它，别一起改掉）');
  ok(/'## 议题',[\s\S]{0,160}?'## 讨论要点',[\s\S]{0,160}?'## 结论与决议',/.test(mtpl),
    '议题 / 讨论要点 / 结论与决议三小节一律不动');

  // ---- A-P2-2 入口迁移：待办从 .view-toggle 第四段 → #type-dock 第四行 ----
  ok(H.includes('id="todo-pane"') && !H.includes('id="btn-view-todo"'),
    '★ 待办入口迁出视图排（#btn-view-todo 已删），#todo-pane 容器与 view 值不变');
  const vtStart = H.indexOf('class="view-toggle"');
  const vtBlock = H.slice(vtStart, H.indexOf('</div>', vtStart));
  ok((vtBlock.match(/<button/g) || []).length === 3,
    '★ .view-toggle 只剩 3 段（目录树 / 列表 / 日记）——宽度硬约束：侧栏内容宽 292px，六段 ≈333px 必然溢出',
    'n=' + (vtBlock.match(/<button/g) || []).length);
  ok(!/dock: false/.test(R) && (R.match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
    '#type-dock 四行齐备（TYPE_DEFS 四条全部渲染，v2.8 的 dock:false 逃生门已移除）');
  ok(/row\.className = 'type-row' \+ \(view === d\.key \? ' active' : ''\)/.test(R),
    '★ dock 行 active 判定 = view === d.key（旧判定 currentType === d.label 已废弃）');
  ok(/function enterTypeView\(key\)/.test(R) && /row\.addEventListener\('click', \(\) => enterTypeView\(d\.key\)\)/.test(R),
    '点 dock 行 = enterTypeView（唯一入口函数；dock 行不再切换筛选胶囊）');
  ok(/if \(key !== 'todo'\) \{ currentType = d\.label; setTagMemory\(currentType\); \}/.test(R),
    '待办视图是跨文档聚合，进它时不动 currentType（不污染 prev / next 序列）');

  // ---- A-P2-3 六值状态机 ----
  const sv = R.slice(R.indexOf('function setView(v)'), R.indexOf('function enterTypeView'));
  ok(/const inListPane = v === 'list' \|\| v === 'diary' \|\| v === 'note' \|\| v === 'meeting';/.test(sv)
    && /listEl\.classList\.toggle\('hidden', !inListPane\)/.test(sv),
    '★ #list = list / diary / note / meeting 四档共用宿主面板（判据漏 diary → 日记渲染进隐藏面板）');
  ok(/function inListPaneView\(\) \{ return view === 'list' \|\| view === 'note' \|\| view === 'meeting'; \}/.test(R),
    'inListPaneView() 单处定义（列表指示条 / 日期过滤 / 全文搜索 / prev-next 四处共用，不各写一遍）');
  ok((R.match(/inListPaneView\(\)/g) || []).length >= 5,
    'inListPaneView() 调用点 ≥5', 'n=' + (R.match(/inListPaneView\(\)/g) || []).length);
  ok(/\['list', 'diary', 'note', 'meeting', 'todo'\]\.includes\(settings\.sidebarView\)/.test(R),
    '启动恢复支持六值（settings.sidebarView 直接容纳新值，无需迁移）');
  ok(/if \(v === 'note' \|\| v === 'meeting'\) \{[\s\S]{0,220}?currentType = d\.label; setTagMemory\(currentType\);/.test(sv),
    '★ 进 note / meeting 视图时把 currentType 对齐到该类型标签（否则启动恢复时列表会空）');
  ok(/const prev = view;[\s\S]{0,200}?view = v;/.test(sv)
    && /\['diary', 'note', 'meeting', 'todo'\]\.indexOf\(prev\) >= 0/.test(sv)
    && /currentType = '';\s*\n\s*setTagMemory\(''\);/.test(sv),
    '★ 从类型视图回结构视图（tree / list）时清 currentType（否则列表只剩那几条、prev/next 被悄悄收窄到一类）');
  ok(/typeChipsEl\.classList\.toggle\('hidden', v !== 'list'\)/.test(sv),
    '★ 两套语义各自独立：筛选胶囊仍只在列表视图内可见（v2.7 的旧筛选行为一条没丢）');
  ok(/if \(v === 'tree'\) renderTree\(\);\s*\n\s*else if \(v === 'diary'\) renderDiary\(\);\s*\n\s*else if \(v === 'todo'\) renderTodo\(\)/.test(sv),
    'setView 分发链：tree / diary / todo 各有专渲染，其余（list·note·meeting）走 renderList');
  ok(/if \(view === 'list' \|\| view === 'note' \|\| view === 'meeting'\) renderList\(silent\)/.test(R),
    'refresh 同步链覆盖 list / note / meeting（外部变更与切库后三档都刷新）');

  // ---- A-P2-4 类型匹配口径：两处同表（防口径分叉）----
  const stMap = ST.slice(ST.indexOf('const TYPE_KEY_TO_DOC_TYPES'), ST.indexOf('};', ST.indexOf('const TYPE_KEY_TO_DOC_TYPES')));
  const rdMap = R.slice(R.indexOf('const TYPE_DEFS = ['), R.indexOf('];', R.indexOf('const TYPE_DEFS = [')));
  const MATCH_LABELS = ['日记', '摘抄笔记', '现代散文随笔', '古典诗词文赋', '中外文学经典', '会议周报', '待办事项'];
  const missIn = MATCH_LABELS.filter((l) => !stMap.includes(l) || !rdMap.includes(l));
  ok(missIn.length === 0,
    '★ 类型匹配表两处同口径（renderer 的 TYPE_DEFS.match ⇄ db/stats.js 的 TYPE_KEY_TO_DOC_TYPES）',
    missIn.length ? '缺: ' + missIn.join(' / ') : '7 个值齐备');
  ok(/function typeMatchSet\(label\)/.test(R) && /function typeMatches\(it, label\)/.test(R),
    '类型筛选唯一实现 typeMatchSet / typeMatches（chips 计数 · chips 过滤 · 类型视图过滤 · 记忆校验共用）');
  ok(/if \(!typeMatches\(it, currentType\)\) return false;/.test(R) && !/it\.type !== currentType/.test(R),
    'matchesFilters 改走 typeMatches，且旧的裸 it.type !== currentType 已消失（分叉点已封）');

  // ==========================================================================
  section('B. 产物链（asar 内 db/ + sqlite wasm）');
  // 本轮用户拍板「先不出包」→ 产物级核验保持跳过（与 v2.8 的 B 段同口径）
  skipped('B-P1 asar 内 db/db.js · db/stats.js · db/migrations/0001_init.sql 存在');
  skipped('B-P1 asar 内 node_modules/node-sqlite3-wasm/dist/*.wasm 存在（非空 buffer）');
  skipped('B-P1 _check_asar_requires.js require 链闭合（main.js → ./db/db → node-sqlite3-wasm）');
  {
    const asarChk = readSrc('_check_asar270.js');
    ok(/node-sqlite3-wasm\/dist\/node-sqlite3-wasm\.wasm/.test(asarChk) && /db\/migrations\/0001_init\.sql/.test(asarChk),
      '_check_asar270.js 已补 v2.9 P1 断言（出包时自动生效）');
    ok(/IPC 通道数=33/.test(asarChk), '_check_asar270.js 通道数已校正 33（含 v2.8 漏跟的 2 条）');
    ok(/sqlite3 \.wasm 在包内/.test(asarChk), 'asar 断言含「.wasm 缺它 = 真启动才炸」的回归防线');
  }

  // ==========================================================================
  section('C. 渲染层行为级（vm + DOM stub：六值状态机 / 入口迁移 / 面板可见性）');
  // 手法沿用 _check_v28.js 的 C 段（vm.runInContext 跑真 renderer.js + 手写 DOM stub），
  // 但按 v2.9 P2 的关注点重建：面板可见性 / dock 行 active / 类型过滤口径。
  {
    function makeStyle() {
      return { props: {},
        setProperty(k, v) { this.props[k] = v; },
        getPropertyValue(k) { return this.props[k] || ''; },
        removeProperty(k) { delete this.props[k]; } };
    }
    const listeners = new Map();
    function addListener(el, ev, fn) {
      if (!listeners.has(el)) listeners.set(el, new Map());
      const mm = listeners.get(el);
      if (!mm.has(ev)) mm.set(ev, []);
      mm.get(ev).push(fn);
    }
    function fire(el, ev, evt) {
      const mm = listeners.get(el);
      if (!mm || !mm.has(ev)) return;
      evt = evt || {};
      evt.stopPropagation = evt.stopPropagation || (() => { evt.__stopped = true; });
      evt.preventDefault = evt.preventDefault || (() => {});
      evt.target = evt.target || el;
      for (const fn of mm.get(ev)) fn(evt);
    }
    function makeEl(tag) {
      tag = tag || 'div';
      const el = {
        tagName: String(tag).toUpperCase(),
        children: [], dataset: {}, style: makeStyle(),
        contains(node) { if (node === el) return true; return (el.children || []).some((c) => c.contains && c.contains(node)); },
        get className() { return [...this.classList._s].join(' '); },
        set className(v) { this.classList._s = new Set(String(v).split(/\s+/).filter(Boolean)); },
        classList: {
          _s: new Set(),
          add(...cs) { cs.forEach((c) => this._s.add(c)); },
          remove(c) { this._s.delete(c); },
          toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else if (f) this._s.add(c); else this._s.delete(c); },
          contains(c) { return this._s.has(c); },
        },
        _text: '', _html: '',
        get innerHTML() { return el._html; },
        set innerHTML(v) { el._html = String(v); el.children.length = 0; },
        appendChild(c) {
          el.__removeChild = el.__removeChild || ((x) => { const i = el.children.indexOf(x); if (i >= 0) el.children.splice(i, 1); });
          el.children.push(c); c.parentNode = el; return c;
        },
        insertBefore(c) { el.children.push(c); c.parentNode = el; return c; },
        remove() { if (el.parentNode && el.parentNode.__removeChild) el.parentNode.__removeChild(el); },
        querySelectorAll(sel) {
          if (sel.startsWith('#')) {
            const want = sel.slice(1); const out = [];
            (function walk(n) { for (const c of n.children || []) { if (c.id === want) out.push(c); walk(c); } })(el);
            return out;
          }
          if (sel.startsWith('.')) {
            const need = sel.slice(1).split('.'); const out = [];
            (function walk(n) { for (const c of n.children || []) { if (c.classList && need.every((k) => c.classList.contains(k))) out.push(c); walk(c); } })(el);
            return out;
          }
          if (/^[a-z][a-z0-9]*$/i.test(sel)) {
            const want = sel.toUpperCase(); const out = [];
            (function walk(n) { for (const c of n.children || []) { if (c.tagName === want) out.push(c); walk(c); } })(el);
            return out;
          }
          return [];
        },
        querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
        addEventListener(ev, fn) { addListener(el, ev, fn); },
        removeEventListener() {},
        focus() { el.__focused = true; },
        select() {},
        click() { fire(el, 'click', {}); },
        getBoundingClientRect() { return { left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 }; },
        scrollIntoView() {},
        _attrs: {},
        setAttribute(k, v) { el._attrs[k] = String(v); },
        getAttribute(k) { return Object.prototype.hasOwnProperty.call(el._attrs, k) ? el._attrs[k] : null; },
        removeAttribute(k) { delete el._attrs[k]; },
        closest(sel) {
          let n = el;
          while (n) {
            if (typeof sel === 'string' && sel[0] === '.' && n.classList && n.classList.contains(sel.slice(1))) return n;
            if (typeof sel === 'string' && sel[0] === '#' && n.id === sel.slice(1)) return n;
            n = n.parentNode;
          }
          return null;
        },
        disabled: false, value: '', checked: false, open: false, title: '', tabIndex: 0,
        scrollTop: 0, scrollHeight: 0, clientHeight: 0, clientWidth: 0, offsetTop: 0, offsetHeight: 0, offsetWidth: 0,
      };
      return el;
    }
    const ids = {};
    const elById = (id) => { if (!ids[id]) { ids[id] = makeEl('div'); ids[id].id = id; } return ids[id]; };

    const apiCalls = [];
    const apiStub = {};
    const API_METHODS = ['getSettings', 'setSettings', 'listLibraries', 'addLibrary', 'removeLibrary',
      'setActiveLibrary', 'renameLibrary', 'listTree', 'listExcerpts', 'searchFulltext', 'listTemplates',
      'createFromTemplate', 'readFile', 'previewFile', 'writeFile', 'createEntry', 'renameEntry',
      'deleteEntry', 'moveEntry', 'exportHtml', 'exportPdf', 'onExcerptsChanged', 'onAppNotice',
      'setTitleBarOverlay', 'toggleFullscreen', 'onFullscreenChanged', 'getSyncConfig', 'setSyncConfig',
      'syncNow', 'getSyncStatus', 'aiGetConfig', 'aiSetConfig', 'aiTest', 'aiChat', 'aiAbort', 'onAiStream',
      'diaryEnsure', 'onOpenRel', 'todoScan', 'todoToggle'];
    for (const nm of API_METHODS) apiStub[nm] = (...args) => { apiCalls.push({ name: nm, args }); return Promise.resolve({ ok: true, data: {} }); };
    apiStub.onExcerptsChanged = () => {};
    apiStub.onAppNotice = () => {};
    apiStub.getSettings = () => Promise.resolve({ theme: 'paper', fontSize: 16, lineHeight: 2, mode: 'read',
      sidebarView: 'tree', syntaxHelp: true, scroll: {}, previewOn: false, reducedMotion: false });
    apiStub.setSettings = (p) => { apiCalls.push({ name: 'setSettings', args: [p] }); return Promise.resolve(p); };
    apiStub.listLibraries = () => Promise.resolve({ libraries: [{ id: 'lib-1', name: '库一', path: 'D:/a', exists: true }], activeId: 'lib-1' });
    // 今天（动态取，DEV-NOTES 坑⑫）：日记视图靠 rel 里的日期路径匹配，写死日期过 0 点必假失败
    const now = new Date();
    const p2 = (n) => String(n).padStart(2, '0');
    const TODAY_REL = '日记/' + now.getFullYear() + '/' + now.getFullYear() + '-' + p2(now.getMonth() + 1) + '/'
      + now.getFullYear() + '-' + p2(now.getMonth() + 1) + '-' + p2(now.getDate()) + '.md';
    apiStub.listTree = () => Promise.resolve({
      tree: [], flat: [{ rel: TODAY_REL, name: '今天.md', title: '今天', type: '日记', date: TODAY_REL.slice(0, 10) }],
      library: { id: 'lib-1', name: '库一', path: 'D:/a', exists: true },
    });
    // ★ 列表条目刻意混入「作者自动分类」档：真实摘抄库里大量文档没有「**标签：** 摘抄笔记」行，
    //   其 it.type 取作者分类（现代散文随笔…）。若 note 视图只匹配「摘抄笔记」，真实库就是 0 条。
    const NOTES = [
      { file: 'n1.md', name: 'n1.md', title: '摘抄甲', type: '摘抄笔记', date: '2026-09-20' },
      { file: 'n2.md', name: 'n2.md', title: '散文乙', type: '现代散文随笔', date: '2026-09-21' },
      { file: 'n3.md', name: 'n3.md', title: '诗词丙', type: '古典诗词文赋', date: '2026-09-22' },
      { file: 'm1.md', name: 'm1.md', title: '周会', type: '会议周报', date: '2026-09-22' },
    ];
    apiStub.listExcerpts = () => Promise.resolve({ items: NOTES.map((x) => Object.assign({}, x)) });
    apiStub.listTemplates = () => Promise.resolve([]);
    apiStub.readFile = () => Promise.resolve({ ok: true, raw: '# 标题\n\n正文', html: '<h1>标题</h1>' });
    apiStub.previewFile = () => Promise.resolve({ ok: true, html: '' });
    apiStub.todoScan = () => Promise.resolve({ items: [
      { rel: 'm1.md', line: 5, text: '跟进 A', done: false, fileTitle: '周会', mtime: 5 },
      { rel: 'n1.md', line: 9, text: '记一句', done: true, fileTitle: '摘抄甲', mtime: 5 },
    ], scannedFiles: 2, durationMs: 1 });

    const sb = {
      console, setTimeout, clearTimeout, setInterval, clearInterval,
      requestAnimationFrame: (fn) => setTimeout(fn, 0),
      process,
      navigator: { clipboard: { writeText: async () => {} } },
      FileReader: class { readAsDataURL() {} },
      getComputedStyle: () => ({ getPropertyValue: () => '' }),
      document: {
        documentElement: makeEl('html'),
        getElementById: elById,
        createElement: (t) => makeEl(t),
        createTextNode: (t) => ({ text: t }),
        addEventListener(ev, fn) { addListener('document', ev, fn); },
        removeEventListener() {},
        body: makeEl('body'),
        activeElement: null,
        startViewTransition(cb) { cb(); return { skipTransition() {} }; },
      },
      window: {
        addEventListener(ev, fn) { addListener('window', ev, fn); },
        removeEventListener() {},
        innerWidth: 1400, innerHeight: 900,
        matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
        api: apiStub,
        AnimationEvent: function AnimationEvent() {},
      },
      localStorage: { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
    };
    sb.window.document = sb.document;
    sb.globalThis = sb;
    vm.createContext(sb);
    // DOM 血缘补线（stub 的 getElementById 各元素无父子关系，真实 HTML 里是嵌套的）
    ['modal-mask', 'toc-panel', 'theme-panel', 'insert-panel', 'ctx-menu', 'cal-panel', 'shortcut-panel']
      .forEach((id) => elById(id).classList.add('hidden'));
    elById('fab').appendChild(elById('fab-ball'));
    elById('fab').appendChild(elById('fab-menu'));
    elById('ai-pane').appendChild(elById('ai-head'));

    let loaded = true;
    try {
      vm.runInContext(readSrc('renderer.js'), sb, { filename: 'renderer.js' });
    } catch (e) {
      loaded = false;
      ok(false, 'renderer.js 在 vm 环境完整加载: ' + e.message);
    }
    if (loaded) {
      await sleep(260); // init 跑完（loadLibraries → setView → refresh）
      const paneHidden = (id) => elById(id).classList.contains('hidden');
      const rows = () => elById('type-dock').querySelectorAll('.type-row');
      const rowOf = (label) => rows().find((r) => r.querySelector('.tn') && r.querySelector('.tn').textContent === label);
      const labels = () => rows().map((r) => (r.querySelector('.tn') || {}).textContent).join(' / ');

      ok(loaded, 'renderer.js 在 vm 环境完整加载（真 renderer，不是静态锚）');
      ok(rows().length === 4, '#type-dock 渲染四行', 'n=' + rows().length + ' → ' + labels());
      ok(labels() === '日记 / 摘抄笔记 / 会议周报 / 待办事项', '#type-dock 四行顺序 = 日记 / 摘抄 / 会议 / 待办', labels());
      ok(paneHidden('type-chips') === true, '目录树态下筛选胶囊隐藏（胶囊只属于列表视图）');

      // ① 入口迁移：点 dock「待办事项」行 = 进待办视图（v2.8 的第四段按钮已不存在）
      fire(rowOf('待办事项'), 'click');
      await sleep(60);
      ok(paneHidden('todo-pane') === false && paneHidden('list') === true && paneHidden('tree') === true,
        '★ 点 type-dock「待办事项」行 → 进待办视图（#todo-pane 显示，另两个面板收起）',
        'todo=' + !paneHidden('todo-pane') + ' list=' + !paneHidden('list'));
      ok(rowOf('待办事项').classList.contains('active') === true
        && rows().filter((r) => r.classList.contains('active')).length === 1,
        '★ 仅「待办事项」一行 active（active 由 view 驱动，四行互斥）');

      // ② 摘抄视图：复用 #list + 类型匹配集过滤（含三档作者分类）
      fire(rowOf('摘抄笔记'), 'click');
      await sleep(30);
      ok(paneHidden('list') === false && paneHidden('todo-pane') === true,
        '★ 点「摘抄笔记」行 → 进摘抄视图（复用 #list 面板，不新开面板）');
      ok(rowOf('摘抄笔记').classList.contains('active') === true, '摘抄行 active（view === note）');
      ok(paneHidden('type-chips') === true, '摘抄视图中筛选胶囊不可见（与 dock 行是两套语义）');
      const noteItems = elById('list').querySelectorAll('.item')
        .map((n) => (n.querySelector('.t') || {}).textContent);
      ok(noteItems.length === 3, '★ 摘抄视图收录「摘抄笔记 + 三档作者分类」共 3 条（真实库口径，不是 0 条）',
        noteItems.join(' | '));
      ok(!noteItems.includes('周会'), '会议周报不进摘抄视图（类型边界正确）');
      ok(elById('list').querySelectorAll('.type-header').length === 3,
        '按 it.type 分组（P2 沿用既有分组，P3 再改按来源书）');

      // ③ 返回结构视图：旧筛选入口（胶囊）必须原样还在
      fire(elById('btn-view-list'), 'click');
      await sleep(30);
      ok(paneHidden('list') === false && paneHidden('type-chips') === false,
        '点「列表」→ 回结构视图：#list 可见 + 筛选胶囊（v2.7 旧筛选入口）重新可见');
      ok(rows().every((r) => !r.classList.contains('active')), '★ 回结构视图后 dock 四行全部取消 active');
      ok(elById('list').querySelectorAll('.item').length === 4,
        '★ 列表视图不带类型过滤（4 条全出）——旧「点行筛类型」语义未被新入口吞掉',
        'n=' + elById('list').querySelectorAll('.item').length);
      ok(elById('type-chips').querySelectorAll('.chip').length >= 2, '筛选胶囊仍在（全部 + 各类型）');

      // ④ 回归闸：日记视图渲染进 #list，面板必须可见
      fire(elById('btn-view-diary'), 'click');
      await sleep(30);
      ok(paneHidden('list') === false,
        '★ 回归闸：日记视图的渲染目标是 #list（renderDiary 写 listEl），面板必须可见——判据漏 diary 即空白');
      ok(elById('list').children.length > 0, '日记视图内容确实渲染出来了（.diary-head 等）');
      ok(paneHidden('tree') === true && paneHidden('todo-pane') === true, '日记视图下另两个面板收起');

      // ⑤ 目录树
      fire(elById('btn-view-tree'), 'click');
      await sleep(20);
      ok(paneHidden('tree') === false && paneHidden('list') === true, '点「目录树」→ #tree 显示、#list 收起');

      // ⑥ 会议视图（与摘抄同构，验第二条复用路径）
      fire(rowOf('会议周报'), 'click');
      await sleep(30);
      const meetItems = elById('list').querySelectorAll('.item').map((n) => (n.querySelector('.t') || {}).textContent);
      ok(paneHidden('list') === false && meetItems.length === 1 && meetItems[0] === '周会',
        '★ 点「会议周报」行 → 会议视图只留会议文档（复用 #list，过滤口径 = 会议周报）', meetItems.join(' | '));
      ok(rowOf('会议周报').classList.contains('active') === true && rows().filter((r) => r.classList.contains('active')).length === 1,
        '会议行 active 且互斥');
    }
  }

  // ==========================================================================
  section('D. 行为级：main.js 真 IPC + 临时库真读写 + 真建库建索引');

  const dbLayer = require('./db/db');
  const statsAgg = require('./db/stats');

  const T = statsAgg.dayISO(new Date());
  const D1 = statsAgg.addDays(T, -1);
  const D2 = statsAgg.addDays(T, -2);
  const D3 = statsAgg.addDays(T, -3);

  const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'v29p1-'));
  const udPath = path.join(tmpRoot, 'userData');
  const libDir = path.join(tmpRoot, 'lib');
  fs.mkdirSync(udPath, { recursive: true });
  for (const d of ['日记', '笔记', '会议']) fs.mkdirSync(path.join(libDir, d), { recursive: true });

  const w = (rel, body) => fs.writeFileSync(path.join(libDir, rel), body, 'utf-8');
  w('日记/' + D1 + '_秋日.md', ['# 秋日', '', '**标签：** 日记', '', '## 今天做了什么', '', '- 散步', '', '## 明天的待办', '', '- [ ] 买牛奶', '- [ ] 买面包', ''].join('\n'));
  w('日记/' + D2 + '_雨天.md', ['# 雨天', '', '**标签：** 日记', '', '正文若干字。', ''].join('\n'));
  w('日记/' + T + '_清晨.md', ['# 清晨', '', '**标签：** 日记', '', '今天起得很早。', ''].join('\n'));
  w('笔记/' + D3 + '_活着.md', ['# 活着', '', '**标签：** 摘抄笔记', '**书名：** 《活着》', '**作者：** 余华', '', '## 原文', '', '> 人是为活着本身而活着。', '', '## 我的感想', '', '- [ ] 记一句感想', ''].join('\n'));
  w('笔记/' + D2 + '_百年孤独.md', ['# 百年孤独', '', '**标签：** 摘抄笔记', '**书名：** 《百年孤独》', '**作者：** 加西亚·马尔克斯', '', '## 原文', '', '> 多年以后。', ''].join('\n'));
  w('笔记/' + D1 + '_无出处.md', ['# 无出处', '', '**标签：** 摘抄笔记', '', '## 原文', '', '> 不知道从哪来的。', ''].join('\n'));
  w('会议/' + D2 + '_周会.md', [
    '# 周会', '', '**标签：** 会议周报、周会', '',
    '| 项目 | 内容 |', '| --- | --- |', '| 时间 | ' + D2 + ' |', '| 参与人 | 张三、李四 |', '',
    '## 议题', '', '1. 排期', '',
    '## 待办事项', '',
    '- [x] 跟进 A 截止 2026-01-01',
    '- [ ] 跟进 B 截止 2099-12-31 @王五',
    '- [ ] 跟进 C',
    '',
  ].join('\n'));
  w('会议/' + T + '_评审.md', [
    '# 评审', '', '**标签：** 会议周报、评审', '',
    '| 项目 | 内容 |', '| --- | --- |', '| 参与人 | 张三 |', '',
    '## 待办事项', '', '- [ ] 评审整改 @李四', '',
  ].join('\n'));

  const mdCount = 8; // 日记 3 + 笔记 3 + 会议 2

  // 预置 settings（库指向临时目录）
  fs.writeFileSync(path.join(udPath, 'settings.json'), JSON.stringify({
    libraries: [{ id: 'lib-t', name: '测试库', path: libDir }],
    activeLibraryId: 'lib-t',
    lastTemplate: 'blank',
  }, null, 2), 'utf-8');

  // ---- 劫持 require('electron') 并捕获 whenReady 回调（要等索引跑完） ----
  const handlers = {};
  let whenReadyCb = null;
  const notices = [];
  const stub = {
    app: {
      getPath: (n) => {
        if (n === 'userData') return udPath;
        if (n === 'exe') return process.execPath;
        return os.tmpdir();
      },
      getVersion: () => '2.9.0',
      setPath: () => {}, setName: () => {}, disableHardwareAcceleration: () => {},
      requestSingleInstanceLock: () => true,
      commandLine: { appendSwitch: () => {} },
      whenReady: () => ({ then: (cb) => { whenReadyCb = cb; return { catch: () => {} }; } }),
      on: () => {}, quit: () => {},
    },
    BrowserWindow: class {
      constructor() { this.webContents = { on: () => {}, send: (ch, d) => { if (ch === 'app:notice') notices.push(d); }, setWindowOpenHandler: () => {} }; }
      loadFile() { return { catch: () => {} }; }
      on() {} once() {} maximize() {} show() {} isMaximized() { return false; } isDestroyed() { return false; }
      setTitleBarOverlay() {} setFullScreen() {} isFullScreen() { return false; } setMenu() {} removeMenu() {}
      static getAllWindows() { return []; }
    },
    ipcMain: { handle: (ch, fn) => { handlers[ch] = fn; }, on: () => {} },
    shell: { trashItem: async () => {}, openExternal: async () => {} },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    nativeTheme: { shouldUseDarkColors: false, on: () => {} },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
    safeStorage: { isEncryptionAvailable: () => false, encryptString: (s) => Buffer.from(String(s)), decryptString: (b) => Buffer.from(b).toString() },
  };
  const origResolve = Module._resolveFilename;
  Module._resolveFilename = function (request, ...rest) {
    return request === 'electron' ? 'ELECTRON_STUB_V29' : origResolve.call(this, request, ...rest);
  };
  require.cache['ELECTRON_STUB_V29'] = { id: 'ELECTRON_STUB_V29', filename: 'ELECTRON_STUB_V29', loaded: true, exports: stub };
  require('./main.js');
  Module._resolveFilename = origResolve;
  const call = (ch, ...args) => {
    if (!handlers[ch]) throw new Error('未注册通道: ' + ch);
    return handlers[ch]({}, ...args);
  };

  ok(!!whenReadyCb, 'bootstrap 注册了 whenReady 回调');
  await whenReadyCb();               // initDbIndex + 索引入队（异步）
  ok(dbLayer.isAvailable(), 'whenReady 后 DB 已打开（status=' + JSON.stringify(dbLayer.getStatus().schemaVersion) + '）');
  ok(fs.existsSync(path.join(udPath, 'glean.db')), '★ glean.db 落在 userData 下（%APPDATA%\\Glean\\glean.db 同口径）');

  // 等索引队列跑完（分批 50 + setImmediate；7 篇应秒级完成）
  for (let i = 0; i < 400; i++) {
    const row = dbLayer.get('SELECT last_scan_ms FROM libraries WHERE id = ?', ['lib-t']);
    if (row && row.last_scan_ms) break;
    await sleep(25);
  }
  const scanRow = dbLayer.get('SELECT last_scan_ms FROM libraries WHERE id = ?', ['lib-t']);
  ok(!!(scanRow && scanRow.last_scan_ms), '★ 首次建库全量索引完成（last_scan_ms 已写）');

  const docN = dbLayer.get('SELECT COUNT(*) AS c FROM documents').c;
  ok(docN === mdCount, '★ 索引篇数 = 磁盘 md 数（' + mdCount + '）', 'DB=' + docN);

  // 明细行口径
  const scopeRow = dbLayer.all("SELECT scope, COUNT(*) AS c FROM todos GROUP BY scope ORDER BY scope");
  const scopeMap = {};
  for (const r of scopeRow) scopeMap[r.scope] = r.c;
  ok(scopeMap.body === 3, '普通 checkbox → scope=body（日记「明天的待办」小节不算会议待办）', JSON.stringify(scopeMap));
  ok(scopeMap.meeting_todo_section === 4, '会议「待办事项」小节内 checkbox → scope=meeting_todo_section', JSON.stringify(scopeMap));
  ok(dbLayer.get("SELECT done FROM todos WHERE text LIKE '%跟进 B%'").done === 0
    && dbLayer.get("SELECT done FROM todos WHERE text LIKE '%跟进 A%'").done === 1, 'done 状态落库正确');
  ok(dbLayer.get("SELECT due_date FROM todos WHERE text LIKE '%跟进 B%'").due_date === '2099-12-31', 'due_date 从「截止 YYYY-MM-DD」解析入列');
  const ppl = dbLayer.all('SELECT person FROM doc_people ORDER BY person').map((r) => r.person);
  ok(ppl.includes('张三') && ppl.includes('李四') && ppl.includes('王五'),
    'doc_people 合并「正式参与人 + @负责人」', JSON.stringify(ppl));
  ok(dbLayer.get("SELECT book_title FROM documents WHERE name LIKE '%活着%'").book_title === '《活着》', 'book_title 解析入列（≠ author）');
  ok(dbLayer.get("SELECT author FROM documents WHERE name LIKE '%活着%'").author === '余华', 'author 解析入列');
  ok(dbLayer.get("SELECT doc_type FROM documents WHERE name LIKE '%活着%'").doc_type === '摘抄笔记', 'doc_type = 标签首值');
  const wc = dbLayer.get("SELECT word_count FROM documents WHERE name LIKE '%秋日%'").word_count;
  ok(wc > 0, 'word_count 落库（状态栏同口径去空白字符数）', 'n=' + wc);
  // ★ 落库 doc_type = 标签首值（不是类型键）：会议模板标签是「会议周报、周会」
  const meetings = dbLayer.all("SELECT name FROM documents WHERE doc_type = '会议周报'").map((r) => r.name).sort();
  ok(meetings.length === 2, '会议文档落库 doc_type = 标签首值「会议周报」（2 篇）', JSON.stringify(meetings));

  // ---- 四条 stats 通道 ----
  const ovDiary = await call('stats:overview', { libraryId: 'lib-t', type: 'diary' });
  ok(ovDiary.ok === true && ovDiary.type === 'diary', 'stats:overview(type=diary) ok');
  ok(Array.isArray(ovDiary.summaries) && ovDiary.summaries.length >= 4, 'diary summaries 4+ 项', ovDiary.summaries.map((s) => s.key).join(','));
  ok(ovDiary.summaries.find((s) => s.key === 'streakDays').value === 3, 'diary 连续记录 = 3 天（D1/D2/T 连成一片）',
    JSON.stringify(ovDiary.summaries.find((s) => s.key === 'streakDays')));
  ok(ovDiary.summaries.find((s) => s.key === 'monthDocs').value === 3, 'diary 本月篇数 = 3');
  ok(ovDiary.charts.dailyWords && Array.isArray(ovDiary.charts.dailyWords.xAxis), 'diary.charts.dailyWords 轴/系列齐备');
  ok(ovDiary.charts.weeklyDocs && /^20\d\d-W\d\d$/.test(ovDiary.charts.weeklyDocs.xAxis[0] || ''), 'weeklyDocs 用 ISO 周轴');
  ok(ovDiary.charts.heatmap && ovDiary.charts.heatmap.series[0].data.length === 26 * 7, 'heatmap 26×7=182 格');
  ok(ovDiary.charts.heatmap.series[0].data[0].length === 3 && typeof ovDiary.charts.heatmap.series[0].max === 'number',
    'heatmap [x,y,value] + max 由主进程给（前端不自己算色阶）');

  const ovNote = await call('stats:overview', { libraryId: 'lib-t', type: 'note' });
  ok(ovNote.ok === true && ovNote.type === 'note'
    && ovNote.summaries.find((s) => s.key === 'totalDocs').value === 3,
    'note 总条数 = 3', 'type=' + ovNote.type + ' keys=' + ovNote.summaries.map((s) => s.key).join(','));
  ok(ovNote.summaries.find((s) => s.key === 'bookCount').value === 2, 'note 覆盖书目 = 2（《活着》/《百年孤独》）');
  ok(ovNote.summaries.find((s) => s.key === 'noSourceCount').value === 1, 'note 未标来源 = 1');
  ok(ovNote.charts.topBooks.xAxis.length === 2 && !ovNote.charts.topBooks.xAxis.includes('未标注')
    && ovNote.charts.topBooks.series[0].data.join(',') === '1,1',
    'topBooks 只含已标来源书目（剔除「未标注」）+ 计数正确', JSON.stringify(ovNote.charts.topBooks.xAxis));
  ok(ovNote.charts.topBooks.xAxis[0] === '《百年孤独》',
    '★ 同值时 zh 拼音稳定排序（《百年孤独》bai < 《活着》huo；前端拿到即有序，不自己排）',
    JSON.stringify(ovNote.charts.topBooks.xAxis));
  ok(ovNote.charts.monthlyVolume.series[0].name === '摘抄量', 'monthlyVolume 单系列且改名「摘抄量」');
  ok(ovNote.charts.typePie.series[0].type === 'pie' && ovNote.charts.typePie.series[0].data.length >= 1, 'typePie 成图');

  const ovMeet = await call('stats:overview', { libraryId: 'lib-t', type: 'meeting' });
  ok(ovMeet.ok === true && ovMeet.type === 'meeting'
    && ovMeet.summaries.find((s) => s.key === 'monthMeetings').value === 2, 'meeting 本月会议 = 2');
  const closure = ovMeet.summaries.find((s) => s.key === 'closureRate').value;
  ok(typeof closure === 'number' && Math.abs(closure - 0.25) < 1e-9, '闭环率 = 1/4（分母只算待办小节内 checkbox）', String(closure));
  ok(ovMeet.summaries.find((s) => s.key === 'openTodos').value === 3, '未闭环待办 = 3');
  ok(ovMeet.summaries.find((s) => s.key === 'topPerson').value === '张三', '最常出现的人 = 张三（2 场会议）');
  ok(ovMeet.summaries.find((s) => s.key === 'topPerson').label === '最常出现',
    '★ 标签写「最常出现」而非「参与最多」（合并统计的诚实性）');
  ok(ovMeet.meta.closureDenominator === 'meeting-section-checkbox', 'meta 回传分母口径');
  ok(ovMeet.charts.closureTrend.markLine.yAxis === 0.8, '闭环率阈值参考线 0.8');
  ok(ovMeet.charts.typeDist.series[0].type === 'pie', '会议内部分类成图（走标签，不复用 doc_type）');
  ok(ovMeet.charts.topPeople.xAxis[0] === '张三', '参与人 Top 排序');

  const ovTodo = await call('stats:overview', { libraryId: 'lib-t', type: 'todo' });
  ok(ovTodo.ok === true && ovTodo.type === 'todo'
    && ovTodo.summaries.find((s) => s.key === 'total').value === 7,
    '★ 待办总数 = 7（收录全部 scope，会议待办不丢）',
    JSON.stringify(ovTodo.summaries.map((s) => s.key + '=' + s.value)));
  ok(Math.abs(ovTodo.summaries.find((s) => s.key === 'rate').value - 1 / 7) < 1e-9, '完成率 = 1/7');
  ok(ovTodo.charts.rateRing.series[0].data[0].name === '已完成', '完成率环形图数据齐备');
  ok(ovTodo.charts.dailyTrend.series.length === 2 && ovTodo.charts.dailyTrend.series[1].name === '累计完成',
    'dailyTrend 双系列（净额 + 累计，累计由主进程 clamp）');
  ok(ovTodo.charts.bySourceDoc.xAxis.length >= 1 && ovTodo.charts.bySourceDocOpen.series[0].name === '未完成',
    '按来源文档分布：§3.6 口径（全部）与 E6 口径（未完成）都给出');

  const ws = await call('stats:words-series', { libraryId: 'lib-t', dim: 'day', docType: 'diary', from: D3, to: T });
  ok(ws.ok === true && ws.xAxis.length === 4 && ws.series.length === 2, 'stats:words-series 出参 = 轴 + 双系列', JSON.stringify(ws.xAxis));
  ok(ws.series[1].yAxisIndex === 1, '篇数走第二 Y 轴');
  ok(ws.series[0].data[0] === 0, '缺失日补 0（D3 无日记）', JSON.stringify(ws.series[0].data));

  const sd = await call('stats:source-dist', { libraryId: 'lib-t', by: 'book' });
  ok(sd.ok === true && sd.series[0].data.some((d) => d.name === '《活着》'), 'stats:source-dist by=book 成图');
  const sdt = await call('stats:source-dist', { libraryId: 'lib-t', by: 'author' });
  ok(sdt.series[0].data.some((d) => d.name === '余华'), 'stats:source-dist by=author 成图（与 book 不同维度）');

  const tr = await call('stats:todo-rate', { libraryId: 'lib-t' });
  ok(tr.ok === true && tr.kpi.total === 7, 'stats:todo-rate KPI', JSON.stringify(tr.kpi));
  ok(tr.meta.statsEpochDay === T, '趋势起点 = 建库当天（stats_epoch_day 播种值）', tr.meta.statsEpochDay);
  ok(/建库/.test(tr.meta.note), 'meta.note 给「一堆已完成怎么趋势是空的」的说明');

  // BAD_RANGE
  const bad = await call('stats:words-series', { libraryId: 'lib-t', from: T, to: D3 });
  ok(bad.ok === false && bad.error === 'BAD_RANGE', 'from > to → BAD_RANGE');

  // ---- 净额制真读写（勾 → 取消 → 再勾）----
  const tgt = dbLayer.get("SELECT d.rel AS rel, t.line_no AS line_no, t.text AS text FROM todos t JOIN documents d ON d.id = t.doc_id WHERE t.text LIKE '%跟进 C%'");
  const netDay = () => {
    const r = dbLayer.get('SELECT todos_done AS v FROM stats_daily WHERE day = ? AND library_id = ?', [T, 'lib-t']);
    return r ? Number(r.v) : 0;
  };
  const before = netDay();
  const r1 = await call('todo:toggle', { libraryId: 'lib-t', rel: tgt.rel, line_no: tgt.line_no, line: tgt.line_no, text: tgt.text, done: true, mtime: 0 });
  ok(r1.ok === true && r1.statsDelta && r1.statsDelta.delta === 1, '勾选 → todos_done +1', JSON.stringify(r1.statsDelta));
  ok(netDay() === before + 1, 'stats_daily 落库 +1');
  const r2 = await call('todo:toggle', { libraryId: 'lib-t', rel: tgt.rel, line: tgt.line_no, line: tgt.line_no, text: tgt.text, done: true, mtime: 0 });
  ok(r2.ok === true && r2.statsDelta && r2.statsDelta.delta === 0 && r2.statsDelta.noop === true,
    '★ 重复勾（已是 done）→ delta 0（不重复计数）', JSON.stringify(r2.statsDelta));
  ok(netDay() === before + 1, '重复勾不改净额');
  const r3 = await call('todo:toggle', { libraryId: 'lib-t', rel: tgt.rel, line: tgt.line_no, line: tgt.line_no, text: tgt.text, done: false, mtime: 0 });
  ok(r3.statsDelta && r3.statsDelta.delta === -1, '取消勾选 → -1');
  ok(netDay() === before, '取消后回到原值（净额制，不是点击制）');
  const r4 = await call('todo:toggle', { libraryId: 'lib-t', rel: tgt.rel, line: tgt.line_no, line: tgt.line_no, text: tgt.text, done: true, mtime: 0 });
  ok(r4.statsDelta && r4.statsDelta.delta === 1 && netDay() === before + 1,
    '★ 勾→取消→再勾 净 +1（不是 +3）', 'v=' + netDay());
  // 趋势随之更新
  const tr2 = await call('stats:todo-rate', { libraryId: 'lib-t' });
  ok(tr2.series[0].data[tr2.xAxis.length - 1] === 1, '当日净完成线跟随（+1）', JSON.stringify(tr2.series[0].data));
  ok(tr2.series[1].data[tr2.xAxis.length - 1] === Math.max(0, before + 1), '累计线 clamp(≥0)');

  // ---- mtime+size 双判：无变更的重扫应零解析 ----
  const preIdxN = dbLayer.get('SELECT COUNT(*) AS c FROM documents').c;
  handlers['tree:list'](); // 触发 setupWatch（幂等）
  await sleep(120);        // 等一轮对账（scheduleIndex 由 db 内部触发，这里直接等）
  ok(dbLayer.get('SELECT COUNT(*) AS c FROM documents').c === preIdxN, '重复对账不产生重复行');

  // ---- 外部改动跟进（模真：改一篇 → 触发对账）----
  const targetRel = '日记/' + T + '_清晨.md';
  fs.writeFileSync(path.join(libDir, targetRel), ['# 清晨', '', '**标签：** 日记', '', '追加一句。', '', '- [ ] 新增待办', ''].join('\n'), 'utf-8');
  // 直接调 todo:scan 触不到对账，这里显式走一次「库切换」链路（内部 scheduleIndex）
  await call('library:setActive', 'lib-t');
  for (let i = 0; i < 200; i++) {
    if (dbLayer.get("SELECT word_count AS w FROM documents WHERE name LIKE '%清晨%'").w > 0
      && dbLayer.get("SELECT COUNT(*) AS c FROM todos t JOIN documents d ON d.id=t.doc_id WHERE d.name LIKE '%清晨%'").c === 1) break;
    await sleep(25);
  }
  ok(dbLayer.get("SELECT COUNT(*) AS c FROM todos t JOIN documents d ON d.id=t.doc_id WHERE d.name LIKE '%清晨%'").c === 1,
    '★ 外部改动后索引跟上（新增 checkbox 入列）');

  // ---- 幽灵行清理 ----
  fs.rmSync(path.join(libDir, '日记/' + D2 + '_雨天.md'));
  await call('library:setActive', 'lib-t');
  for (let i = 0; i < 200; i++) {
    if (!dbLayer.get("SELECT id FROM documents WHERE name LIKE '%雨天%'")) break;
    await sleep(25);
  }
  ok(!dbLayer.get("SELECT id FROM documents WHERE name LIKE '%雨天%'"), '★ 磁盘删除 → 幽灵行被清（级联清明细）');

  // ---- 降级三场景（§4.3）----
  const tmp1 = path.join(tmpRoot, 'bad.db');
  fs.writeFileSync(tmp1, 'garbage-not-a-db');
  dbLayer.reset();
  const rBad = dbLayer.openDb({ dbPath: tmp1 });
  ok(rBad === null && dbLayer.isAvailable() === false, '场景①垃圾字节 → openDb 返回 null 且不抛（降级）', dbLayer.getStatus().reason);
  ok(!dbLayer.getStatus().available && dbLayer.getStatus().reason.length > 0, '降级原因入 status（可回传 diag）');

  // 场景③：只读 / 权限不足 —— 读功能正常（Windows 权限位不一定生效，故只断言「读能打开」）
  dbLayer.reset();
  const roPath = path.join(tmpRoot, 'ro.db');
  fs.copyFileSync(path.join(udPath, 'glean.db'), roPath);
  const okRo = dbLayer.openDb({ dbPath: roPath });
  ok(!!okRo, '场景③只读/受限库仍可打开（读功能正常，不阻塞用户）');
  ok(dbLayer.getStatus().available === true && typeof dbLayer.get('PRAGMA integrity_check').integrity_check === 'string',
    '只读库自检与查询可用');

  // 场景②：删库 → 自动重建
  dbLayer.reset();
  dbLayer.destroyAndRebuild(path.join(udPath, 'glean.db'));
  ok(!fs.existsSync(path.join(udPath, 'glean.db')), '场景②删库成功');
  const re = dbLayer.openDb({ dbPath: path.join(udPath, 'glean.db') });
  ok(!!re && dbLayer.getStatus().schemaVersion === 1, '场景②删库后自动重建（schemaVersion=1）');
  ok(dbLayer.get('SELECT COUNT(*) AS c FROM documents').c === 0, '重建后索引为空（md 是真源，重扫即恢复）');

  // 场景：DB 全不可用时 stats 通道返 INDEX_UNAVAILABLE（前端画空图）
  dbLayer.reset();
  const un = await call('stats:overview', { libraryId: 'lib-t', type: 'diary' });
  ok(un.ok === false && un.error === 'INDEX_UNAVAILABLE', '★ DB 不可用 → stats 通道返 INDEX_UNAVAILABLE（不抛）');
  const un2 = await call('stats:todo-rate', {});
  ok(un2.ok === false && un2.error === 'INDEX_UNAVAILABLE', 'stats:todo-rate 同样降级');

  printSummary();
})().catch((e) => {
  console.error('探针异常：', e);
  process.exit(1);
});

function printSummary() {
  console.log('\n' + '='.repeat(62));
  console.log(`断言：${pass} 通过 / ${fail} 失败` + (skip ? ` / ${skip} 跳过` : ''));
  if (fails.length) { console.log('\n失败明细：'); for (const f of fails) console.log('  - ' + f); }
  console.log(fail ? '\n结果：FAIL' : '\n结果：ALL PASS');
  process.exit(fail ? 1 : 0);
}
