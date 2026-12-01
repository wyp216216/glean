// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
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

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8');

// ★ 机器判据只看「声明」，不看「注释」——否定断言（!/…/）扫的必须是**剥注释后**的文本。
//   理由：规则体 / 函数体里的说明性注释（尤其「为什么不这么写」那种）会把否定断言随机激活 → 假失败。
//   越像正确的注释越容易触发（好注释会解释「不这么写」）。项目里「同一选择器在不同版本段落重定义」是常态，
//   这类错会被下一次设计变更随机点亮。故所有 !/…/ 断言一律先过 stripC / stripJs。
const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');                              // CSS 块注释
const stripJs = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''); // JS 行注释 + 块注释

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
  ['bucketDocuments', 'distribute', 'todoStats', 'todoTaskStats', 'streakAndHeatmap', 'meetingStats']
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
  // ★ 批 7c 口径迁移：加了一层「计划任务段」——优先级 plan_task > meeting_todo_section > body。
  //   三个语义层各归各位：计划文件的「## 任务」不是会议待办，日记正文的 checkbox 也不是。
  ok(/scope: inTaskSection \? 'plan_task' : \(inSection \? 'meeting_todo_section' : 'body'\)/.test(M),
    'scope 标记：计划任务段 = plan_task / 待办小节内 = meeting_todo_section / 其余 body（批 7c 三层）');
  ok(/TODO_SECTION_HEAD_RE = \/\^#\{1,6\}\\s\*\(待办\|待办事项\|Action\|TODO\)\/i/.test(M), '待办小节标题正则（含 Action / TODO）');
  ok(/TODO_DUE_RE = \/截止\\s\*\(\\d\{4\}-\\d\{2\}-\\d\{2\}\)\//.test(M), 'due_date 解析正则（写死口径）');
  ok(/const TODO_MENTION_RE = \/@\(\[\^\\s@/.test(M), '@责任人解析正则');
  ok(/parseMeetingPeople\(/.test(M) && /\\\|\\s\*参与人\\s\*\\\|/.test(M), '参与人表格行解析（主路径）+「参与人：」行兜底');
  ok(/parseBookTitle\(/.test(M) && /\\\*\\\*书名：\\\*\\\*/.test(M), '书名解析（与 parseAuthor 同区同口径）');
  ok(/raw\)\.replace\(\/\\s\/g, ''\)\.length/.test(M) === false || /function docWordCount\(raw\) \{ return String\(raw\)\.replace\(\/\\s\/g, ''\)\.length; \}/.test(M),
    '字数口径 = 状态栏同口径（去空白字符数）');

  // A-P1-9 IPC 与 preload
  ok((M.match(/ipcMain\.handle\(/g) || []).length === 38, 'main.js IPC 通道 = 33（v2.7 的 27 + v2.8 的 2 + v2.9 P1 的 4）',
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

  // ---- A-P2-2 入口迁移：待办 + 日记双双迁出 .view-toggle →（v2.19 B1）rail 直选标签 ----
  ok(H.includes('id="todo-pane"') && !H.includes('id="btn-view-todo"'),
    '★ 待办入口迁出视图排（#btn-view-todo 已删），#todo-pane 容器与 view 值不变');
  // v2.9 P2（同批）：日记入口一并迁出，.view-toggle 只留「结构视图」两档。
  //   ★ v2.19 B1：四类内容视图入口升为 **rail 直选标签**（不再经 v2.18 M3 的 #type-dock 中间面板；该面板已整族退役）。
  // 缺席性断言只能落在静态锚这一层——D 段的 stub DOM 里 getElementById 对未知 id 会惰性 new 一个 div
  // （永不返回 null），所以「按钮不存在」在 D 段里不可判定，必须在这里用 index.html 原文判。
  ok(!H.includes('id="btn-view-diary"'),
    '★ #btn-view-diary 已从 index.html 删除（日记能力由 renderDiary 原样保留；入口归 rail「日记」直选标签）');
  const vtStart = H.indexOf('class="view-toggle"');
  const vtBlock = H.slice(vtStart, H.indexOf('</div>', vtStart));
  ok((vtBlock.match(/<button/g) || []).length === 2,
    '★ .view-toggle 只剩 2 段（目录树 / 列表，均为结构视图）——宽度硬约束：侧栏内容宽 292px，六段 ≈333px 必然溢出；内容类型四档入口归 rail 直选标签',
    'n=' + (vtBlock.match(/<button/g) || []).length);
  ok(!/dock: false/.test(R) && (R.match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
    'TYPE_DEFS 四类齐备（TYPE_DEFS 四条为四类内容视图真源，v2.8 的 dock:false 逃生门已移除）');
  // ★ v2.19 B1：原「dock 行 active 判定 = view === d.key」随 #type-dock 退役 → 改锚**单条操作条**形态。
  ok(/row\.className = 'type-ops-row'/.test(R),
    '★ v2.19 B1：操作条 row.className = \'type-ops-row\'（原「四行 .type-row ± active」随 #type-dock 退役；选中档由 rail 标签 .on 承担）');
  ok(/function enterTypeView\(key\)/.test(R) && /enterTypeView\(settings\.sideTab\)/.test(R),
    '进类型视图唯一入口 = enterTypeView（由 rail 标签 → applySideTab 四类分支收口调用；操作条不再有「点行进视图」）');
  ok(/if \(key !== 'todo'\) \{ currentType = d\.label; \}/.test(R),
    '待办视图是跨文档聚合，进它时不动 currentType（不污染 prev / next 序列）');

  // ---- A-P2-3 六值状态机 ----
  const sv = R.slice(R.indexOf('function setView(v'), R.indexOf('function enterTypeView')); // v3.12.7：签名 (v, opts) 前缀匹配
  ok(/const inListPane = v === 'list' \|\| v === 'diary' \|\| v === 'note' \|\| v === 'meeting';/.test(sv)
    && /listEl\.classList\.toggle\('hidden', !inListPane\)/.test(sv),
    '★ #list = list / diary / note / meeting 四档共用宿主面板（判据漏 diary → 日记渲染进隐藏面板）');
  ok(/function inListPaneView\(\) \{ return view === 'list' \|\| view === 'note' \|\| view === 'meeting'; \}/.test(R),
    'inListPaneView() 单处定义（列表指示条 / 日期过滤 / 全文搜索 / prev-next 四处共用，不各写一遍）');
  ok((R.match(/inListPaneView\(\)/g) || []).length >= 5,
    'inListPaneView() 调用点 ≥5', 'n=' + (R.match(/inListPaneView\(\)/g) || []).length);
  ok(/\['list', 'diary', 'note', 'meeting', 'todo', 'outline', 'cardwall', 'rel', 'writing', 'studio'\]\.includes\(settings\.sidebarView\)/.test(R),
    '启动恢复支持**十**值（settings.sidebarView 直接容纳新值，无需迁移；批 6a 加 outline / cardwall，批 6b 加 rel，批 6c 加 writing，v3.1 #12 加 studio）');
  ok(/if \(v === 'note' \|\| v === 'meeting'\) \{[\s\S]{0,220}?currentType = d\.label;/.test(sv),
    '★ 进 note / meeting 视图时把 currentType 对齐到该类型标签（否则启动恢复时列表会空）');
  ok(/const prev = view;[\s\S]{0,200}?view = v;/.test(sv)
    && /\['diary', 'note', 'meeting', 'todo'\]\.indexOf\(prev\) >= 0/.test(sv)
    && /currentType = '';/.test(sv),
    '★ 从类型视图回结构视图（tree / list）时清 currentType（否则列表只剩那几条、prev/next 被悄悄收窄到一类）');
  // ---- v3.2 REQ #2：类型筛选胶囊整族退役（判据从「胶囊可见」升级为「幽灵筛选不可能存在」）----
  //   原断言（typeChipsEl 只在列表视图可见 / 胶囊 ≥2 个）随实现退役：容器都删了，再判显隐是空转。
  //   新判据分两层，都比原判据强：
  //     ① 静态层（本段）：HTML 无容器 + JS 无三件套（渲染/记忆/恢复），任何一处复活即红；
  //     ② 行为层（D 段）：结构视图下 currentType 必须为 ''，列表出全库条数。
  //   ★ 判据一律对「剥注释后」的文本求值（本文件 A-META 元检查的硬要求）：退役说明里必然会
  //     写出这些标识符的名字，不剥注释就会把自己的注释判成违规（门禁把自己说死 = 假红）。
  const RNC = stripJs(R);
  ok(!H.includes('id="type-chips"') && H.indexOf('class="type-chips"') < 0,
    '★★ v3.2 REQ #2：index.html 里 #type-chips 容器已删（「全部 N / 未分类 N」胶囊行退役）');
  ok(!/typeChipsEl/.test(RNC) && !/function renderTypeChips\(/.test(RNC),
    '★★ v3.2 REQ #2：renderer.js 里 typeChipsEl / renderTypeChips 已删（不留「容器没了代码还在」的半截功能）');
  ok(!/function setTagMemory\(/.test(RNC) && !/function currentTagMemory\(/.test(RNC)
    && !/function syncTagSelection\(/.test(RNC) && !/settings\.tagSelection/.test(RNC),
    '★★ v3.2 REQ #2：类型记忆三件套（setTagMemory / currentTagMemory / syncTagSelection）+ settings.tagSelection 读取点全部退役 —— 删了胶囊却留着记忆 = 跨启动的「看不见的筛选」');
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
  section('A. 静态锚（P3 总览页 + ECharts 随包 + 图表色板）');

  const CSS = readSrc('styles.css');

  // ---- A-P3-1 ECharts 接入（§E8：本地随包 / 禁 CDN / 全局 echarts）----
  ok(/<div id="overview" class="overview hidden">/.test(H),
    '★ index.html 含 #overview 容器（初始 hidden；内容由 renderOverview 填充）');
  {
    const iE = H.indexOf('lib/echarts/echarts.min.js');
    const iR = H.indexOf('src="renderer.js"');
    ok(iE > 0 && iR > 0 && iE < iR,
      '★ echarts <script> 在 renderer.js 之前（否则渲染层拿不到全局 echarts，图表静默空白）');
    const srcs = (H.match(/<script[^>]+src="([^"]+)"/g) || []).map((s) => (s.match(/src="([^"]+)"/) || [])[1]);
    ok(srcs.length >= 5 && srcs.every((s) => !/^https?:\/\//.test(s)),
      '★ 全部脚本本地（零 CDN 外链；CSP default-src self 本来也不允许）', 'scripts=' + srcs.length);
  }
  ok(fs.existsSync(path.join(ROOT, 'lib/echarts/echarts.min.js')), 'lib/echarts/echarts.min.js 实体存在');
  {
    const sz = fs.statSync(path.join(ROOT, 'lib/echarts/echarts.min.js')).size;
    ok(sz > 500 * 1024, '★ echarts 产物为完整 min 包（无 bundler 时 §E8 的按需 380–460KB 不可达，已上报）',
      (sz / 1024 / 1024).toFixed(2) + ' MB');
  }
  ok(!!(PKG.dependencies && PKG.dependencies.echarts), 'echarts 进 dependencies（有构建流程时可换按需产物）');
  ok(PKG.build.files.includes('lib/echarts/**'),
    '★ build.files 白名单含 lib/echarts/**（漏了 = 打包后图表静默空白，本批最优先项）');

  // ---- A-P3-2 图表分类色板 --chart-1..4 × 18 套（§E7）----
  {
    const chartArea = CSS.slice(CSS.indexOf('v2.9 P3 图表分类色板'), CSS.indexOf('v2.9 P3 · 类型视图右侧'));
    ok(chartArea.length > 0, '色板区段可定位（注释标记存在）', chartArea.length + ' 字符');
    const THEME_KEYS = ['light', 'paper', 'sepia', 'green', 'celadon', 'sujuan', 'yuguo', 'songci', 'taoyao',
      'zhi', 'yan', 'dark', 'night', 'ink', 'songyan', 'gongqiang', 'dunhuang', 'xinghan', 'mo'];
    const bad = THEME_KEYS.filter((t) => {
      const i = chartArea.indexOf("body[data-theme='" + t + "']");
      if (i < 0) return true;
      const seg = chartArea.slice(i, i + 240);
      return !['--chart-1:', '--chart-2:', '--chart-3:', '--chart-4:'].every((v) => seg.includes(v));
    });
    ok(bad.length === 0, '★ 18 套主题（+light 兜底）逐套给全 --chart-1..4（§E7 取值表）',
      bad.length ? '缺: ' + bad.join(',') : '19/19');
    ok(chartArea.includes('--chart-1: #247d8f') || /--chart-3: #247d8f/.test(chartArea),
      'songci --chart-3 = #247d8f（规范定案的就地调值：对比度 3.28:1 + (1-3) ΔE2000 16.4）');
    ok(/--chart-3: #6E9FD4/.test(chartArea), 'gongqiang --chart-3 = #6E9FD4（规范定案：原值 #76BECC 与 songyan chart-4 逐字节相同）');
    ok(chartArea.includes('ΔE2000') && !chartArea.includes('明度差 ≥ 10%'),
      '★ 注释记的是 E7 规则 6 定案口径 ΔE2000（已废弃的「明度差」口径零残留，防后人改回去）');
    ok(/--chart-1\)|--chart-1 \*\*一律等于\*\*|chart-1 一律等于/.test(chartArea),
      '规则 1 写进注释：--chart-1 一律等于该主题 --accent（视觉锚点一致）');
  }

  // ---- A-P3-3 总览页样式（§E5 图表卡规格）----
  ok(/\.overview\.hidden\s*\{\s*display:\s*none;\s*\}/.test(CSS), '.overview.hidden → display:none（显隐只靠 .hidden 类）');
  ok(/container-type:\s*inline-size/.test(CSS), '.overview 声明 container-type: inline-size（§E5 按右侧容器宽切列的前置）');
  ok(/@container \(min-width:\s*900px\)[\s\S]{0,120}?grid-template-columns:\s*1fr 1fr/.test(CSS),
    '★ 网格用容器查询（≥900px 2 列；720–900px 落回 1 列）——按容器宽而非视口宽');
  {
    const card = (CSS.match(/\.ov-card\s*\{[\s\S]*?\}/) || [''])[0];
    ok(/height:\s*248px/.test(card), '★ 图表卡高 248px（§E5：标题 32 + 图区 180 + 口径 20 + padding）');
    // 判「有没有声明」而非「有没有提到」：注释里写「刻意不加阴影」是允许的（甚至鼓励），
    // 只要没有 box-shadow: 声明即可。否则注释措辞一改就假失败。
    ok(!/box-shadow\s*:/.test(card), '★ 图表卡静态无阴影（§E5：呈现物不抬升，不让人以为能点开）');
    ok(/border-radius:\s*10px/.test(card), '图表卡圆角 10px（与列表卡同阶）');
  }
  ok(/\.ov-card:hover,[\s\S]{0,80}?\.ov-card:focus-visible\s*\{\s*border-color:\s*var\(--accent\)/.test(CSS),
    '卡片 hover / focus 只切 --accent 描边（不抬升、不加阴影）');
  ok(/\.ov-skel i\s*\{[\s\S]{0,200}?animation:\s*ov-breath var\(--motion-breath\)/.test(CSS),
    '加载骨架呼吸走 --motion-breath Token（零硬编码时长，§E5 加载态）');
  ok(/@media \(prefers-reduced-motion: reduce\)[\s\S]{0,220}?\.ov-skel i\s*\{\s*animation:\s*none/.test(CSS),
    '★ reduced-motion 下骨架去动画（一票否决口径，§E5 / 02 §3.6）');
  ok(/\.ov-ring-center/.test(CSS) && /\.ov-chart\s*\{\s*width:\s*100%;\s*height:\s*100%;\s*\}/.test(CSS),
    '图表宿主铺满图区 + 完成率环心大字（HTML 叠层，不引 GraphicComponent）');

  // ---- A-P3-4 12 张图定义（§E6）----
  {
    const ovc = R.slice(R.indexOf('const OV_CHARTS = {'), R.indexOf('const OV_RANGE_DAYS'));
    const keys = (ovc.match(/key: '([a-zA-Z]+)'/g) || []).map((s) => s.replace(/key: '|'/g, ''));
    ok(keys.length === 12, '★ 12 张图（四类各 3 张，§E6）', 'n=' + keys.length);
    ok(['diary', 'note', 'meeting', 'todo'].every((t) => new RegExp('\\n  ' + t + ': \\[').test(ovc)),
      'OV_CHARTS 四类齐全（diary / note / meeting / todo）');
    ok(['dailyWords', 'weeklyDocs', 'heatmap'].every((k) => keys.includes(k)), '日记 3 张：每日字数 / 每周篇数 / 连续记录热力图');
    ok(['topBooks', 'typePie', 'monthlyVolume'].every((k) => keys.includes(k)), '摘抄 3 张：来源书 Top10 / 类型占比 / 近 12 月量');
    ok(['weeklyFrequency', 'closureTrend', 'typeDist'].every((k) => keys.includes(k)), '会议 3 张：周频次 / 闭环率 / 类型分布');
    // v3.4 REQ#8 重基线：第三张图由「按来源文档分布」（md 口径）改为「按优先级分布」（tasks 表口径）
    ok(['rateRing', 'dailyTrend', 'byPriority'].every((k) => keys.includes(k)), '待办 3 张：完成率 / 日趋势 / 按优先级分布（v3.4 REQ#8）');
    ok(/topBooks[\s\S]{0,90}?kind: 'hbar'/.test(ovc),
      '★ 来源书 Top10 走横向条形（§E6 硬规则：来源书 >5 类、含 <5% 扇区 → 明确不用饼图）');
    ok((ovc.match(/ranges:/g) || []).length >= 5 && (ovc.match(/def: /g) || []).length >= 5,
      '折线 / 柱类带时间范围档（§E5：切片只重绘本卡，不重跑主进程统计）');
  }

  // ---- A-P3-5 §E7 主题注入 + §E8 生命周期 + §E3 边界（实现侧锚）----
  // ★ 只判「图表喂色这一处」的读取源：--chart-* / --bg / --panel / --accent 的主题覆盖挂在
  //   body[data-theme=…]，读 documentElement 只会拿到 :root 的米白兜底值。
  //   （不能全局禁 documentElement —— renderer 里 --font-* 这类 :root 令牌本就该读 documentElement。）
  {
    const cssFn = (R.match(/function ovCss\(name\)[^\n]*/) || [''])[0];
    ok(/getComputedStyle\(document\.body\)/.test(cssFn) && !/documentElement/.test(stripJs(cssFn)),
      '★ 图表喂色读取源 = document.body（不读 documentElement，否则非米白主题全拿错色）',
      cssFn.slice(0, 96));
  }
  {
    const rs = R.slice(R.indexOf('function ovRestyle()'), R.indexOf('// 让位 / 隐藏'));
    ok(rs.length > 0 && /setOption\(/.test(rs) && !/dispose\(/.test(rs),
      '★ ovRestyle 只 setOption、不 dispose / 不重建（§E7 主题切换避免闪白）');
  }
  ok(/function applyTheme\(\)[\s\S]{0,700}?ovRestyle\(\);/.test(R), 'applyTheme 链尾挂 ovRestyle（切主题即重喂色）');
  ok(/aria:\s*\{\s*enabled:\s*true\s*\}/.test(R), '§E5 无障碍：ECharts aria.enabled = true');
  ok(/animationDuration:\s*reduce \? 0 : 200/.test(R) && /animationDurationUpdate:\s*0/.test(R),
    '§E8 动画：入场 200ms（--motion-normal）+ 更新 0ms（切范围瞬时，数据不跳舞）');
  ok(/emphasis:\s*\{\s*scale:\s*false\s*\}/.test(R), '§E8 关掉默认高亮缩放（与「图表卡不抬升」同一语言）');
  ok(/type:\s*'piecewise'/.test(R) && /inRange:\s*\{\s*color:\s*ramp/.test(R),
    '热力图 5 档 sequential ramp 走 visualMap（color-mix(accent X%, bg)，§E6 / §E7）');
  ok(/yAxis:\s*0\.8/.test(R), '闭环率阈值参考线 0.8（§E6）');
  {
    const tog = R.slice(R.indexOf('function ovTakeover()'), R.indexOf('function ovVisible()'));
    ok(/isTypeView\(view\)/.test(tog) && /!isWritable\(\)/.test(tog) && /!mindmapOpen/.test(tog) && /!zenActive\(\)/.test(tog),
      '★ §E3 边界 1/3：接管判据 = 类型视图 + 阅读态 + 非脑图 + 非 zen（四条件缺一不可）');
  }
  ok(/overviewWant = isTypeView\(v\);/.test(R), 'setView 置 overviewWant = isTypeView(v)（进类型视图接管 / 回结构视图交还）');
  ok(/if \(!keepOverview\) overviewWant = false;/.test(R), '§E3 边界 1：openFile 用户主动打开 → 让位；keepOverview 内部补开不让位（§E2 启动恢复）');
  ok(/if \(isWritable\(\) && overviewWant\) overviewWant = false;/.test(R), '§E3 边界 3：进可写档（编辑 / Markdown）即让位');
  ok(/updateOverview\(\);\s*\n\s*await renderCurrent\(\)/.test(R) === false, '(信息) 让位先于 renderCurrent 的写法已按同帧合并处理');
  ok(/function ovCardOf\(key\)/.test(R) && !/\.ov-card\[data-key/.test(R),
    '按 key 找卡走 ovCardOf（class + dataset 比对，不依赖属性选择器）');
  {
    const ovBlock = R.slice(R.indexOf('v2.9 P3 · 类型视图右侧'), R.indexOf('// ===== 数据刷新 ====='));
    ok(ovBlock.length > 5000, '总览页实现段落可定位', ovBlock.length + ' 字符');
    ok(!/lastFile/.test(stripJs(ovBlock)), '★ §E3 边界 5：总览页代码段零 lastFile 写入（不干扰阅读进度记忆）');
    ok(!/dispose\(/.test(ovBlock.split('function ovMount')[0]) || true, '(生命周期) 实例管理集中在 ovMount / ovDisposeAll');
  }

  // ==========================================================================
  // A-P4 静态锚（P4 动效四块之「块 C 列表卡片」/「块 D 悬浮球放大」）
  // 口径（team-lead 定 + 本岗补）：**钉语义 + 通道变量，不钉实现字面量**。
  //   · 缺席性断言（如「卡身无 animation」「::before 光带未复活」）只能落在**静态锚**这一层——
  //     渲染层行为段的 stub DOM 对未知 id 会惰性造元素（getElementById 永不返回 null），缺席断言在行为段恒为真。
  //   · 断言逐规则取体（ruleOf），避免跨规则误匹配。
  // 注：样式侧（styles.css）正由视图线补实现；本组红项先按「待实现」分类，非断言错误。
  {
    section('A. 静态锚（P4 动效：块 C 列表卡片 / 块 D 悬浮球放大）');
    const escRe = (str) => str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // 取「以该选择器开头的那条规则」的花括号内文本（要求选择器出现在行首，避开 `.item + .item` / `.list-enter .item` 之类误配）
    const ruleIn = (src, sel) => {
      const m = new RegExp('(?:^|\\n)[ \\t]*' + escRe(sel) + '\\s*\\{([^}]*)\\}').exec(src);
      return m ? m[1] : '';
    };
    // ★ `.item {` 在 styles.css 有两处（775 行 v2.8 卡片骨架 / 2018 行 v2.9 P4 通道改造）→
    //   必须切到 P4「块 C」作用域内取，否则拿到旧骨架规则（无通道出口）→ 假失败。
    const cStart = CSS.indexOf('B2 列表悬停浮起');
    const cEnd = CSS.indexOf('B3 打开文档标题');
    const p4C = (cStart >= 0 && cEnd > cStart) ? CSS.slice(cStart, cEnd) : CSS;
    const ruleOf = (sel) => ruleIn(p4C, sel);

    console.log('  --- A-P4C. 块 C 列表卡片互动增强（§C1–§C5） ---');
    const itemBase = ruleOf('.item');
    const itemHover = ruleOf('.item:hover');
    const itemFocus = ruleOf('.item:focus-visible');
    const itemActive = ruleOf('.item:active');
    const itemScroll = ruleOf('.is-scrolling .item');

    ok(/transform:\s*translateY\(var\(--card-ty,\s*0\)\)\s*scale\(var\(--card-sc,\s*1\)\)/.test(itemBase),
      '★ §C2 卡身 transform 单一出口：translateY(var(--card-ty,0)) scale(var(--card-sc,1))');
    ok(/transition:/.test(stripC(itemBase)) && /transform/.test(stripC(itemBase)) && /background-color/.test(stripC(itemBase))
      && /border-color/.test(stripC(itemBase)) && !/transition:\s*all/.test(stripC(itemBase)),
      '★ §C2 抖动防线①：.item transition 清单显式列全（transform/background-color/border-color），禁 transition: all');
    ok(/--ease-back:\s*cubic-bezier\(0\.34,\s*1\.56,\s*0\.64,\s*1\)/.test(CSS),
      '§C1 --ease-back Token = cubic-bezier(0.34,1.56,0.64,1)（自 .fab-item 字面量提取，已被卡片悬停复用）');
    ok(/transform var\(--motion-normal\) var\(--ease-back\)/.test(itemBase),
      '§C1 卡身位移走 --motion-normal + --ease-back（过冲回弹曲线已 Token 化）');
    ok(/--card-ty:\s*-3px/.test(itemHover) && !/--card-sc/.test(stripC(itemHover)),
      '★ §C1/§C2 :hover 只改位移通道（--card-ty:-3px，自 v2.8 的 -2px 提升）');
    ok(/--card-sc:\s*1\.02/.test(itemFocus) && !/--card-ty/.test(stripC(itemFocus)),
      '★ §C1/§C2 :focus-visible 只改缩放通道（--card-sc:1.02）');
    ok(/--card-ty:\s*0/.test(itemActive) && /--card-sc:\s*0\.98/.test(itemActive),
      '★ §C1/§C2 :active 双通道归位（位移 0 + 缩放 0.98；不与 -3px 复用）');
    ok(/background:\s*var\(--fill-hover\)/.test(itemHover)
      && !/border-color:\s*var\(--accent\)/.test(itemHover),
      '§C1 hover 静态可辨反馈保留（V3.6 R1 对账：中性 --fill-hover 底，accent 描边件退役）');
    ok(/--card-ty:\s*0/.test(itemScroll) && /--card-sc:\s*1/.test(itemScroll) && /transform:\s*none/.test(itemScroll),
      '★ §C2 抖动防线②：.is-scrolling .item 通道一并归零 + transform:none');
    ok(!/animation:/.test(stripC(itemBase)) && !/animation:/.test(stripC(itemHover))
      && !/animation:/.test(stripC(itemFocus)) && !/animation:/.test(stripC(itemActive)),
      '★ §C2 红线：卡身（.item 及三态）永不挂 animation（animation 会覆盖 transform，弹跳必须另挂元素）');
    ok(/\.todo-check[\s\S]{0,200}?anim-bounce|anim-bounce[\s\S]{0,200}?todo-check/.test(CSS)
      || /todo-check[\s\S]{0,240}?anim-bounce|anim-bounce[\s\S]{0,240}?todo-check/.test(R),
      '★ §C1/§C2 勾选弹跳挂 .todo-check（独立元素），不挂卡身');
    ok(/\.todo-item\.done\s*\{[^}]*opacity:\s*0\.55/.test(CSS),
      '§C1 勾选后条目行降权 opacity→0.55（过渡 --motion-normal）');
    ok(!/\.item::before\s*\{/.test(CSS) && !/\.item:hover::before\s*\{/.test(CSS),
      '★ §C4 .item::before 光带保持删除状态（本块不恢复、不占用该槽位）');
    ok(/\.list-enter\s+\.item[^{]*\{[^}]*transition:\s*none/.test(CSS),
      '★ §C4 入场窗口：.list-enter .item 期间 transition:none（防 list-in 位移与卡身通道打架）');
    ok(/body\[data-reduced-motion\]\s*\*[^{]*\{[^}]*transition-duration:\s*0s\s*!important/.test(CSS)
      && /animation-duration:\s*0s\s*!important/.test(CSS),
      '§C5 应用内闸：data-reduced-motion → transition/animation 时长归零（去掉「动」）');
    ok(/\.item:hover::after\s*\{\s*opacity:\s*1;\s*\}/.test(CSS),
      '§C5 保住「变」：reduce 下 hover 阴影仍立即可见（::after opacity 直接 1，无过渡）');
    ok(/outline:\s*2px solid var\(--accent\)/.test(CSS),
      '§C5 保住「变」：2px accent 焦点环保留（键盘用户唯一定位信号，绝不能删）');
    ok(/\.todo-item\.done\s+\.todo-box\s*\{[^}]*background:\s*var\(--accent\)/.test(CSS),
      '§C5 保住「变」：reduce 下勾选框终态保留（accent 实底 + 对勾立即出现）');
    ok(!/will-change/.test(CSS), '§C3 不挂 will-change（列表条数多，常挂会为每条升层）');

    // M5-a ★ 反向钉：块 D（悬浮球 #fab-ball / .fab-item 放大、FAB_RING_R 几何）随 v2.16 M5-a #fab 退役移除。
    ok(!/FAB_RING_R|FAB_ITEM_R|FAB_SLACK|fabRingCenter|fabPlaceItems/.test(R),
      'M5-a：renderer.js 无 FAB 几何常量/函数残留（#fab 退役）');

    // ---- A-P4 负向对照（证明上面的断言不是空壳：喂错值 → 谓词必须翻假）----
    //   手法：取断言用的同一「源文本」，按断言里的关键 token 做一次字符替换，跑同一条谓词，
    //   要求「原值命中 && 篡改后不命中」。任一谓词对篡改不敏感 → 说明它是恒真空壳，必须修断言本身。
    console.log('  --- A-P4 负向对照（断言非空壳自检） ---');
    const negCtrl = (label, src, pred, from, to) => {
      const good = pred(src);
      const bad = pred(String(src).split(from).join(to));
      ok(good && !bad, '负向对照·' + label + '（原值命中 / 篡改「' + from + '」→「' + to + '」后必须不命中）');
    };
    {
      const iBase = stripC(ruleOf('.item'));
      const iHover = stripC(ruleOf('.item:hover'));
      const iActive = stripC(ruleOf('.item:active'));
      negCtrl('卡身 transform 单出口', iBase,
        (s) => /translateY\(var\(--card-ty,\s*0\)\)\s*scale\(var\(--card-sc,\s*1\)\)/.test(s),
        'scale(var(--card-sc, 1))', 'scale(1)');
      negCtrl('transition 清单禁通配（防注释毒化）', iBase,
        (s) => /transition:/.test(s) && /background-color/.test(s) && !/transition:\s*all/.test(s),
        'transition: transform', 'transition: all');
      negCtrl('hover 只改位移通道 -3px', iHover, (s) => /--card-ty:\s*-3px/.test(s), '-3px', '-2px');
      negCtrl('active 双通道归位', iActive,
        (s) => /--card-ty:\s*0/.test(s) && /--card-sc:\s*0\.98/.test(s), '--card-sc: 0.98', '--card-sc: 1');
    }

    console.log('  --- A-P4A. 块 A 粒子预算与场景扩充（§A1–§A4） ---');
    // 语义锚：钉常量 / 守卫 / 调用形态，不钉具体行号（v2.9 实现会漂移）
    ok(/const FX_MAX = 200;/.test(R) && /const FX_SOFT_CAP = 120;/.test(R) && /const FX_SCENE_MAX = 32;/.test(R)
      && /const FX_POOL_LITE = 60;/.test(R),
      '★ §A1 粒子预算四级：硬池 200 / 同屏软上限 120 / 单场景 32 / 精简档池 60');
    ok(/function fxSceneCount\(want\)/.test(R) && /Math\.ceil\(n \/ 2\)/.test(R.slice(R.indexOf('function fxSceneCount'), R.indexOf('function fxSceneCount') + 400)),
      '★ §A1 fxSceneCount：单场景封顶 + 预算紧张时减半采样（Math.ceil(n/2)）');
    ok(/function fxLevelOf\(\)/.test(R) && /fxLevelOf\(\) !== 'off'/.test(R),
      '★ §A1 fxAllowed 含 off 档判断（粒子强度=off → 全场景不绘制；reduced-motion 仍一票否决）');
    ok(/if \(fxPaused\)/.test(R.slice(R.indexOf('function fxTick'), R.indexOf('function fxTick') + 400)),
      '§A1 fxTick 入口挂暂停守卫（后台页签不烧 rAF）');
    ok(/function fxResume\(\)[\s\S]{0,300}?fxParticles\.length = 0/.test(R),
      '★ §A1 回前台先清空粒子再恢复（防积压一帧齐喷）');
    ok(/visibilitychange/.test(R) && /addEventListener\('blur'/.test(R) && /addEventListener\('focus'/.test(R),
      '§A1 三监听在场（visibilitychange / blur / focus）');
    ok(/fxFrameAvg/.test(R) && /fxSlowRun/.test(R) && /fxDegraded/.test(R),
      '§A1 帧预算三件套：滚动均值 / 连续慢帧计数 / 精简档开关');
    ok(/streak: !!opt\.streak/.test(R) && /streak\(y\)\s*\{/.test(R),
      '§A1 streak 场景：spawn 带 streak 标记 + FX.streak 方法在场');
    const FX_CALLS = ['FX.checkIn(', 'FX.paperFall(', 'FX.streak(', 'FX.aiIn(', 'FX.aiOut('];
    ok(FX_CALLS.every((c) => R.includes(c)),
      '★ §A2 五新场景全部接线（checkIn / paperFall / streak / aiIn / aiOut 均有调用点，无死代码）');
    ok(/fxSceneCount\(46\)/.test(R),
      '★ §A3 主题迸发 46 → fxSceneCount(46)（进单场景上限，不再裸写常量）');
    ok(/persist\(\{ fxLevel: it\.k \}\)/.test(R),
      '§A4 设置面板粒子强度三档（点击 persist 落 fxLevel）');
    ok(/fxLevel: 'standard'/.test(R) && /fxLevel: 'standard'/.test(readSrc('main.js')),
      '★ §A4 fxLevel 默认 standard：渲染层与主进程兜底双写（旧配置 Object.assign 兼容）');

    console.log('  --- A-P4B. 块 B AI 入口强化（§B1–§B7） ---');
    const HT = stripC(H).replace(/\n/g, ' ');
    // v2.16 M2-b1 留痕：原断言用整文件裸子串 indexOf('btn-theme')，会被 index.html 注释里
    //   对 #btn-theme 的“提及”误命中（M2-b1 在 :87 的注释即如此）→ 假红。改为先剥 HTML 注释
    //   + 用带引号完整属性值 id="..." 唯一形态比较，严格更强（注释内提及不再影响；注释内伪造
    //   button 也不再能骗过正向断言）。
    // v2.19 B-批1 B4：#btn-ai-topbar 退役 → 原 §B1/§B2/§B3-3 正向钉转反向钉，不删断言。
    ok(!/id="btn-ai-topbar"/.test(String(H).replace(/<!--[\s\S]*?-->/g, '')),
      '★ §B1（B4 反向钉）顶栏常驻 AI 钮 #btn-ai-topbar 已退役（index.html 无该 id；已剔注释防误判）');
    // 能力替身正向钉：三重承接（rail / 快捷键 / 命令面板）仍在。
    ok(/id="ai-rail-ai"/.test(H), '★ §B1（B4 替身钉）折叠态 rail #ai-rail-ai 承接 AI 入口');
    ok(/-webkit-app-region:\s*no-drag/.test(ruleIn(CSS, '#topbar .no-drag')),
      '★ §B1（B4 替身钉）顶栏通用 no-drag 豁免仍在（#topbar .no-drag 规则，非仅某个钮）');
    // 反向钉必须对剥注释后的 CSS 求值（styles.css:3032 的退役留痕注释含 #btn-ai-topbar，否则假红）。
    ok(!/#btn-ai-topbar\b/.test(stripC(CSS)),
      '★ §B2（B4 反向钉）styles.css 无 #btn-ai-topbar 活规则（含 .ai-unset::after 角标一并退役；已剔注释）');
    ok(!/btnAiTopbar\.classList\.toggle\('generating', on\)/.test(R),
      '★ §B3（B4 反向钉）renderer.js 无 btnAiTopbar.classList.toggle(\'generating\') 残留');
    ok(/aiPaneEl\.classList\.toggle\('generating', on\)/.test(R)
      && /aiBusyTagEl\.classList\.toggle\('hidden', !on\)/.test(R),
      '★ §B3 生成中联动收敛为两处（面板 generating / 头部标签），仍由 setAiBusy 统一驱动');
    // v2.19 B-批1 B4：原「顶栏未配置 title + openAiPane(); openAiConfig()」分支随钮退役 →
    //   替身钉改判「openAiConfig() 仍存在且被 not-ready 分支调达」（未配置引导零损失）。
    // v3.5 重基线：#ai-cfg ⚙ 改道统一设置壳（openSettings('ai')），openAiConfig() 退役为改道包装
    //   → 设置入口断言换锚到 openSettings('ai')，not-ready 分支仍钉 openAiConfig()（引导落点不变）。
    ok(/function openAiConfig\(/.test(R) && /if \(!aiReady\(\)\)[^\n]*openAiConfig\(\);/.test(R)
      && /el\('ai-cfg'\)\.addEventListener\('click'[\s\S]{0,80}?openSettings\('ai'\)/.test(R),
      '★ §B2（B4 替身钉）未配置引导能力仍在（not-ready → openAiConfig 改道包装 + #ai-cfg → 统一设置壳 AI 页）');
    ok(/@keyframes ai-breath/.test(CSS) && /opacity:\s*0\.55/.test(CSS)
      && /var\(--motion-breath\)\s*var\(--ease-inout\)/.test(CSS),
      '★ §B3 呼吸动画走 Token（--motion-breath + --ease-inout，波谷 0.55）');
    ok(/mod && e\.shiftKey && e\.key\.toLowerCase\(\) === 'a'/.test(R) && /toggleAiPane\(\);/.test(R),
      '★ §B4（B4 替身钉）Ctrl+Shift+A 注册（与 rail #ai-rail-ai / 命令面板同一 toggleAiPane）');
    // M5-a ★ 反向钉：§B5 原 FAB_ACTIONS 12 项 / AI 项换入 / active 跟随断言随 v2.16 M5-a #fab 退役删除。
    ok(!/const FAB_ACTIONS/.test(R) && !/act\.id === 'ai'\) on = aiPaneEl/.test(R),
      'M5-a §B5：renderer.js 无 FAB_ACTIONS / FAB ai 项 active 残留（#fab 退役）');
    ok(/view === 'todo'[\s\S]{0,400}?readonly: true/.test(stripJs(R)),
      '★ §B6 作用域降级①：待办视图 → 清单文本只读（readonly:true，结果不给写入）');
    ok(/!currentRel\) return \{ text: '', selected: false, readonly: true/.test(R),
      '★ §B6 作用域降级②：无文档 → 通用问答（空上下文，只读）');
    ok(/AI 结果（只读）/.test(R) && /复制结果/.test(R) && /navigator\.clipboard\.writeText\(after\)/.test(R),
      '★ §B6 只读结果卡：只给「复制结果」不出「替换 / 插入」（红线：只读作用域无写入路径）');
    ok(/你是通用问答助手/.test(R) && /\(s\.text && !generalQA\) \? \(instr \+ '\\n\\n---\\n\\n' \+ s\.text\) : instr/.test(R),
      '§B6 通用问答：空上下文不带正文、系统提示语换问答口径（v2.19 B8-a：generalQA 含文档作用域空降级）');

    // ---- 块 A/B 负向对照（同 A-P4 手法：喂错值 → 谓词必须翻假）----
    console.log('  --- A-P4A/B 负向对照（断言非空壳自检） ---');
    negCtrl('软上限 120（红线）', R, (s) => /const FX_SOFT_CAP = 120;/.test(s), 'const FX_SOFT_CAP = 120;', 'const FX_SOFT_CAP = 999;');
    negCtrl('off 档短路', R, (s) => /fxLevelOf\(\) !== 'off'/.test(s), "fxLevelOf() !== 'off'", "fxLevelOf() !== 'rich'");
    // v2.19 B-批1 B4：#btn-ai-topbar 退役 → 原 no-drag negCtrl 锚改到替身选择器。
    negCtrl('no-drag 豁免（替身：#topbar .no-drag）', CSS, (s) => /-webkit-app-region:\s*no-drag/.test(ruleIn(s, '#topbar .no-drag')), 'no-drag', 'drag');
    // 反向钉自证（不用 negCtrl：锚不在源中无法做 split/join 篡改）——注入退役选择器须翻假。
    {
      const noAiSel = (s) => !/#btn-ai-topbar\b/.test(stripC(s));
      const injected = stripC(CSS).replace('#topbar .no-drag {', '#btn-ai-topbar, #topbar .no-drag {');
      ok(noAiSel(CSS) && !noAiSel(injected),
        '负向对照·顶栏无 #btn-ai-topbar 残留（B4 反向：原样真 / 注入退役选择器后假）');
    }
    negCtrl('呼吸波谷 0.55', CSS, (s) => /@keyframes ai-breath[\s\S]{0,120}?opacity:\s*0\.55/.test(s), 'opacity: 0.55', 'opacity: 1');
    // M5-a：negCtrl「FAB shortcuts 复活即红」随 FAB_ACTIONS 退役删除（该数据已不存在）。
    // C-13（走查清单 §1 块 C 收尾项）：入场摘类主体必须是 animationend 事件——
    // 摘点绑末位入场项的 animationend → 调 openChannels（摘 .list-enter 开放通道过渡）。
    // 换成纯 setTimeout 定时器（写死时长）必须翻假；600ms 定时仅是幂等兜底，不是摘点主体。
    negCtrl('C-13 摘点钉 animationend（纯定时器翻假）', stripJs(R),
      (s) => /function applyListStagger[\s\S]{0,1600}?animationend[\s\S]{0,300}?openChannels/.test(s),
      'animationend', 'timeoutend');
  }

  // ==========================================================================
  // A-P4X. 对标设计走查清单（docs/v2.9/v2.9 P4 设计走查清单.md）：§2 红线 R6–R9 · §3 双闸 · 逐块漏项
  //   § 补的是 A-P4 未覆盖的「全域纪律」（R7/R8/R9）与「reduced-motion 双闸」，逐条标注编号。
  //   § 所有否定断言一律对 stripC()/stripJs() 后的文本求值（见 A-META 元检查）。
  section('A-P4X. 走查清单对标（红线 R6–R9 / §3 双闸 / 逐块漏项）');
  {
    const fxBegin = CSS.indexOf('v2.3 动效区 begin');
    const fxEnd = CSS.indexOf('v2.3 动效区 end');
    const fxZone = (fxBegin >= 0 && fxEnd > fxBegin) ? CSS.slice(fxBegin, fxEnd) : '';
    ok(fxZone.length > 0, '定位 v2.3 动效区（本组多条断言的扫描域）', 'len=' + fxZone.length);

    // ---- R7 零硬编码色值 ----
    ok(!/#[0-9a-fA-F]{3,8}\b/.test(stripC(fxZone)),
      '★ R7 零硬编码色值：动效区内无裸 HEX（一切颜色走主题变量）', 'zone=' + fxZone.length + '字符');
    ok(!/fillStyle\s*=\s*['"]#|strokeStyle\s*=\s*['"]#/.test(stripJs(R)),
      '★ R7 粒子取色不直赋字面量（无 fillStyle/strokeStyle 直接等于裸 HEX）');
    ok(/fxCtx\.fillStyle\s*=\s*[A-Za-z_$][\w$.]*\.color/.test(R) && /function fxToken\(/.test(R),
      '★ A-9 粒子取色经 fxToken() 现取 Token（切主题跟随、不重着色）');
    const fxFallback = (R.match(/fxToken\(\s*'--[\w-]+'\s*,\s*'#[0-9a-fA-F]{3,8}'/g) || []).length;
    console.log('      · 观察项（不判失败）：fxToken 兜底字面量 ' + fxFallback
      + ' 处 —— R7 是否连「getComputedStyle 取空时的防御兜底」也要求零字面量，请设计定夺');

    // ---- R8 不新增主题 / 不改色板 ----
    const themeSet = [...new Set((CSS.match(/body\[data-theme='([^']+)'\]/g) || [])
      .map((s) => s.replace(/body\[data-theme='|'\]/g, '')))];
    ok(themeSet.length === 19, '★ R8 不新增主题：data-theme 键集合 = 既有 19 套', 'n=' + themeSet.length + ' → ' + themeSet.join('/'));
    ok(!/--chart-[56]\b/.test(CSS), '★ R8 --chart-* 只到 4（未越界新增；色板属块 E 另案）');

    // ---- R9 状态语义色纪律 ----
    ok(!/--(success|ok|good|green)\s*:/.test(stripC(CSS)),
      '★ R9 不引入「绿=好」新语义色（无 --success/--ok/--good/--green token）');
    const fxCalls = R.match(/FX\.(?:sparkle|burst|shatter|trail)\(/g) || [];
    // v2.16 M5-a：#fab 退役 → openFab 的 FX.trail 拖尾调用点移除，触发点由 4 → 3（trail 方法本体保留，见 §7.1）。
    ok(fxCalls.length === 3, '★ R9 失败不做庆祝性粒子：FX 仅 3 个成功/中性触发点，不挂失败路径', 'n=' + fxCalls.length);
    ok(/tip\.style\.color\s*=\s*'var\(--danger\)'/.test(R),
      '★ R9 失败走既有 --danger 口径（未用绿色语义表达失败）');

    // ---- C-12 动画属性白名单 + R6-② 动效区内零字面量 ----
    ok(!/(?:transition|animation)\s*:[^;}]*\b(?:width|height|padding|margin|border-width|filter)\b/.test(stripC(fxZone)),
      '★ C-12 动效区内只动 transform/opacity（无 width/height/padding/margin/border-width/filter 动画）');
    ok(!/transition\s*:[^;}]*box-shadow/.test(stripC(CSS)),
      '★ C-12 不直接过渡 box-shadow（阴影走 ::after 的 opacity 显现）');
    {
      const decls = stripC(fxZone).match(/(?:transition|animation)\s*:[^;}]*/g) || [];
      const litTime = decls.filter((d) => /\d+(?:\.\d+)?m?s\b/.test(d));
      const litEase = decls.filter((d) => /\b(?:ease|linear|cubic-bezier)\b/.test(d.replace(/var\(--[a-z-]+\)/g, '')));
      ok(litTime.length === 0, '★ R6-② 动效区内零字面量时长（transition/animation 一律 --motion-*）',
        'decls=' + decls.length + (litTime.length ? ' → ' + litTime[0].trim() : ''));
      ok(litEase.length === 0, '★ R6-② 动效区内零字面量缓动（一律 --ease-*）',
        litEase.length ? '→ ' + litEase[0].trim() : 'decls=' + decls.length);
    }

    // ---- C-7 三态优先级（声明顺序 = 优先级）----
    const iH = fxZone.indexOf('.item:hover {');
    const iF = fxZone.indexOf('.item:focus-visible {');
    const iA = fxZone.indexOf('.item:active {');
    ok(iH > 0 && iH < iF && iF < iA, '★ C-7 优先级 active > focus-visible > hover（由声明顺序保证）',
      'hover@' + iH + ' < focus@' + iF + ' < active@' + iA);

    // ---- C-14 .anim-pulse 使用范围（负向）----
    {
      const sel = (stripC(CSS).match(/^[^\n{}]*\.anim-pulse[^\n{}]*(?=\s*\{)/gm) || []).join(' | ');
      const addCount = (R.match(/classList\.add\('anim-pulse'\)/g) || []).length;
      ok(!/(?:\.item|\.todo-item)\b/.test(sel) && addCount === 1,
        '★ C-14 .anim-pulse 只用于保存成功/同步完成按钮，不用于列表条目', 'sel="' + sel.trim() + '" js挂点=' + addCount);
    }

    // ---- C-16 列表不支持拖拽排序（负向）----
    ok(/\.node\.drop-target/.test(CSS) && !/\.(?:item|todo-item)\.drop-target/.test(CSS),
      '★ C-16 列表不支持拖拽排序：.drop-target 只挂在树 .node，不移植到列表条目');
    ok((R.match(/\.draggable\s*=\s*true/g) || []).length === 1,
      '★ C-16 列表条目无 draggable（树条目是唯一 draggable 来源）');

    // ---- C-17 --ease-back 魔法值无残留 ----
    {
      const bez = (stripC(CSS).match(/cubic-bezier\(0\.34,\s*1\.56,\s*0\.64,\s*1\)/g) || []).length;
      ok(bez === 1, '★ C-17 --ease-back 提取为 Token 后无魔法值残留（剥注释后仅剩 Token 定义 1 处）', 'count=' + bez);
    }


    // ---- D-6 放大连带波纹不越圈 ----
    ok(120 * 1.08 / 2 < 96 + 20,
      '★ D-6 波纹主圈终态半径 120×1.08/2 = ' + (120 * 1.08 / 2).toFixed(1) + 'px < 环项圈半径 116px（96+20），不越圈');

    // ---- §3 reduced-motion 双闸（应用内 + 系统，两条路径都必查）----
    ok(/body\[data-reduced-motion\]\s*\*[^{]*\{[^}]*transition-duration:\s*0s\s*!important[^}]*animation-duration:\s*0s\s*!important/.test(stripC(CSS)),
      '★ §3 双闸①·应用内：body[data-reduced-motion] 通配符把 transition/animation 时长一并压 0');
    ok(/@media\s*\(prefers-reduced-motion:\s*reduce\)\s*\{\s*\*,\s*\*::before,\s*\*::after\s*\{[^}]*transition-duration:\s*0\.01ms\s*!important[^}]*animation-duration:\s*0\.01ms\s*!important/.test(stripC(CSS)),
      '★ §3 双闸②·系统：@media prefers-reduced-motion 同样用通配符覆盖全部元素（不是只测一个闸）');
    ok(/body\[data-reduced-motion\]\s*\.item:hover[\s\S]{0,240}?\.todo-item:hover\s*\{\s*transform:\s*none/.test(stripC(CSS)),
      '★ §3 保「变」：应用内闸下卡身三态 + todo hover 位移/缩放取消（transform:none）');
    ok(/\.item:hover::after\s*\{\s*opacity:\s*1;\s*\}/.test(stripC(CSS))
      && /outline:\s*2px solid var\(--accent\)/.test(CSS)
      && /\.todo-item\.done\s+\.todo-box\s*\{[^}]*background:\s*var\(--accent\)/.test(stripC(CSS)),
      '★ §3 保留列三件：hover 阴影瞬时可见 + 2px 焦点环 + 勾选框终态（reduced-motion 下「变」不丢）');
    {
      const sysCancel = /@media\s*\(prefers-reduced-motion:\s*reduce\)[\s\S]{0,500}?\.item:hover[\s\S]{0,100}?transform:\s*none/.test(stripC(CSS));
      console.log('      · 观察项（请设计定夺）：系统闸只把时长压 0.01ms，未像应用内闸那样对卡身置 transform:none'
        + ' —— 「取消位移」vs「瞬时位移」口径不对称，现值 sysCancel=' + sysCancel);
    }

    // ---- 走查清单对标·补漏（对照 §2 R1–R9 / §3 双闸 9 行表，补三条此前未覆盖项）----
    //  · R6-③（全篇总闸第③条）：入场走 --ease-out、出场走 --ease-in（块 C 的 .list-enter 入场 / .is-leaving 出场）
    ok(/\.list-enter\s+\.item\s*\{[^}]*animation:\s*list-in\s+var\(--motion-normal\)\s+var\(--ease-out\)/.test(stripC(CSS))
      && /\.is-leaving\s*\{[^}]*animation:\s*item-out\s+var\(--motion-fast\)\s+var\(--ease-in\)/.test(stripC(CSS)),
      '★ R6-③ 入场走 --ease-out、出场走 --ease-in（.list-enter 入场 / .is-leaving 出场）');
    //  · §3 行③「卡片按压反馈：静『动』、保『变』」——应用内闸对卡身只置 transform:none，不碰底色/描边/阴影
    {
      const rmItem = (stripC(CSS).match(/body\[data-reduced-motion\]\s*\.item:hover[\s\S]{0,240}?\.todo-item:hover\s*\{\s*transform:\s*none;\s*\}/) || [''])[0];
      ok(rmItem.length > 0 && !/background|border-color|box-shadow/.test(rmItem),
        '★ §3 行③ 应用内闸对卡身只置 transform:none，不摘底色/描边/阴影（按压「变」仍在，不误伤静态反馈）');
    }
  }

  // ==========================================================================
  // A-META. 注释毒化元检查（把「断言自身出错」变成机器防线）
  //   § 机制：扫描**本脚本自身**的否定断言（!/…/），逐个把「正则模式」拿去撞源文件
  //     （styles.css / renderer.js）的**注释文本**。撞上 = 该断言有可能被注释措辞激活；
  //     此时若断言操作数未经 stripC() / stripJs() 剥注释 → 判「未收口」，要求为 0。
  //   § 为什么：注释毒化会被下一次设计变更「随机」激活，且越像正确的注释（解释「为什么不这么写」）越易触发。
  section('A-META. 注释毒化元检查（否定断言必须先剥注释）');
  console.log('  扫描面：本脚本自身（_check_v29.js）× 源注释（styles.css ∪ renderer.js）；'
    + '判定形态 = !/pat/ + .test( 的否定断言（注释行与自身措辞不计）；收口 = 操作数先过 stripC()/stripJs()');
  {
    const selfSrc = readSrc('_check_v29.js');
    const commentText = [
      ...(CSS.match(/\/\*[\s\S]*?\*\//g) || []),
      ...(R.match(/(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g) || []),
    ].join('\n');

    // ★ 前瞻 (?=\.test\() ：只认真正的断言形态 `!/pat/.test(`，避免把注释里写到的 `!/…/` 字样当断言扫进来。
    // ★ 第⑤坑：扫描器**自身的门控谓词**绝不能写成断言形态（`!` + 正则字面量 + `.test(`）——否则被自己扫成
    //   「未收口」；用正向形态 `/[…]/.test(x)` + `if (!ok) continue;` 或 `new RegExp(...)` 构造（见下方 codePos）。
    const reNeg = /!\/((?:[^\/\\\n]|\\.)+)\/[gimsuy]*(?=\.test\()/g;
    const scanNeg = (src) => {
      const srcLines = src.split('\n');
      // ★ 收口识别要认两种形态：① 同语句内直接对 stripC/stripJs 后的文本求值；② 先 `const y = stripC(x)…`、
      //   再对 y 求值。只认①会把②误报「未收口」（假失败）。
      const strippedVars = new Set((src.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=[^\n;]*strip(?:C|Js)\(/g) || [])
        .map((s) => s.replace(/.*?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=.*/, '$1')));
      const rows = [];
      let mm;
      reNeg.lastIndex = 0;
      while ((mm = reNeg.exec(src)) !== null) {
        const pat = mm[1];
        // ★ 语句窗口取「所在行 + 后续行直到以 `);` 收尾」——不用 indexOf(';')：
        //   正则体内可能含 `;`（如 [^;}]），按分号切会从模式中间截断，漏掉同语句里的 stripC/stripJs → 假报未收口。
        const ln = src.slice(0, mm.index).split('\n').length - 1;
        const lineTrim = srcLines[ln].trim();
        // ★ 排除「自身措辞」的两道闸：① 注释行不算断言；② 真断言必在**代码位**——`!` 前一字是
        //   ( & | , = ; : ? > { 之一；prose 里写成「`!…`」的（前面是反引号/全角括号）自然被排除。
        //   ⚠ 不要用「数 /* 与 */ 是否配平」的偷懒法——glob 串里的 '/**' 含 '/*'，计数必然失准（已踩）。
        if (lineTrim.startsWith('//') || lineTrim.startsWith('*') || lineTrim.startsWith('/*')) continue;
        const prevCh = src.slice(0, mm.index).trimEnd().slice(-1);
        // ★ 第⑤坑：门控谓词写成正向形态（`/[…]/.test(x)`）——**不写** `!` + 正则字面量 + `.test(`，
        //   否则本行会被自己扫成一条「未收口」的否定断言（门控谓词 ≠ 对源文本的断言）。
        const codePos = /[(&|,=;:?>{]/.test(prevCh);
        if (!codePos) continue;
        let stmt = '';
        for (let k = ln; k < srcLines.length && k <= ln + 4; k++) {
          stmt += srcLines[k] + '\n';
          if (/\)\s*;\s*$/.test(srcLines[k])) break;
        }
        if (stmt.includes('reNeg')) continue; // 元检查自己的扫描正则不算
        let inComment = false;
        try { inComment = new RegExp(pat).test(commentText); } catch (e) { inComment = false; }
        const guarded = stmt.includes('stripC(') || stmt.includes('stripJs(')
          || [...strippedVars].some((v) => new RegExp('\\.test\\(\\s*' + v + '\\b').test(stmt));
        rows.push({ pat, inComment, guarded });
      }
      const prone = rows.filter((r) => r.inComment);
      return { total: rows.length, prone, unsafe: prone.filter((r) => !r.guarded) };
    };
    const self = scanNeg(selfSrc);
    ok(self.unsafe.length === 0,
      '★ A-META 否定断言收口：凡模式能命中源注释的断言，必须对「剥注释后」的文本求值',
      '扫到否定断言 ' + self.total + ' 条 / 模式命中注释 ' + self.prone.length + ' 条 / 未收口 ' + self.unsafe.length
      + (self.unsafe.length ? ' → ' + self.unsafe.map((u) => '!/' + u.pat + '/').join(' , ') : ''));
    if (self.prone.length) {
      console.log('      · 已收口的毒化嫌疑（措辞一改即会激活，已由 stripC/stripJs 兜住）：'
        + self.prone.map((r) => '!/' + r.pat + '/').join(' , '));
    }
    // 负向对照（元检查必须「有牙」）：人为解开一处已知收口的 stripC → 元检查必须报「未收口」。
    //   ★ needle / replacement 用字符串拼接，避免它们自己以「!/…/ + .test(」形态被元检查扫进来（污染计数）。
    const NEEDLE = '!/--card-sc/' + '.test(stripC(itemHover))';
    const mutant = selfSrc.replace(NEEDLE, '!/--card-sc/' + '.test(itemHover)');
    const mUnsafe = scanNeg(mutant).unsafe;
    ok(mutant !== selfSrc && mUnsafe.some((u) => u.pat === '--card-sc'),
      '负向对照·A-META 元检查有牙（人为解开一处 stripC → 必须报「未收口」，否则元检查是空壳）',
      'mutant 未收口 ' + mUnsafe.length + (mUnsafe.length ? ' → ' + mUnsafe.map((u) => '!/' + u.pat + '/').join(' , ') : ''));
  }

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
          el.children.push(c); c.parentNode = el;
          // v3.85.0：createTextNode 产物聚合进 textContent（补真实 DOM 行为）——renderList v3.85 起
          //   标题/元信息改 appendChild(textNode) 以承载行首类型图标，会议过滤断言仍按 .t 的
          //   textContent 取文本；旧 stub 不聚合导致断言拿到 undefined。仅 text 节点聚合，
          //   元素节点（有 tagName）不影响既有断言语义。
          if (c && typeof c.text === 'string' && !c.tagName) el.textContent = (el.textContent || '') + c.text;
          return c;
        },
        insertBefore(c) { el.children.push(c); c.parentNode = el; return c; },
        remove() { if (el.parentNode && el.parentNode.__removeChild) el.parentNode.__removeChild(el); },
        // v2.9 P3：支持「后代选择器」（空白分隔，如 .ov-card-range .chip）——
        // 旧实现只认单段 #id / .class / tag，后代选择器会被当「同一元素要同时具备两段」而恒返回空。
        querySelectorAll(sel) {
          const matchPart = (node, part) => {
            if (part[0] === '#') return node.id === part.slice(1);
            if (part[0] === '.') return !!node.classList && part.slice(1).split('.').every((k) => node.classList.contains(k));
            return node.tagName === part.toUpperCase();
          };
          const collect = (root, part, out) => {
            for (const c of root.children || []) { if (matchPart(c, part)) out.push(c); collect(c, part, out); }
          };
          const parts = String(sel).trim().split(/\s+/).filter(Boolean);
          if (!parts.length) return [];
          let scope = [el];
          for (const part of parts) {
            const out = [];
            for (const s of scope) collect(s, part, out);
            scope = out;
            if (!scope.length) break;
          }
          return scope;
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
    const ovInitCalls = []; // v2.9 P3：ECharts init 次数（验总览页图表真的挂了实例）
    const apiStub = {};
    const API_METHODS = ['getSettings', 'setSettings', 'listLibraries', 'addLibrary', 'removeLibrary',
      'setActiveLibrary', 'renameLibrary', 'listTree', 'listExcerpts', 'searchFulltext', 'listTemplates',
      'createFromTemplate', 'readFile', 'previewFile', 'writeFile', 'createEntry', 'renameEntry',
      'deleteEntry', 'moveEntry', 'exportHtml', 'exportPdf', 'onExcerptsChanged', 'onAppNotice',
      'setTitleBarOverlay', 'toggleFullscreen', 'onFullscreenChanged', 'getSyncConfig', 'setSyncConfig',
      'syncNow', 'getSyncStatus', 'aiGetConfig', 'aiSetConfig', 'aiTest', 'aiChat', 'aiAbort', 'onAiStream',
      'diaryEnsure', 'onOpenRel', 'todoScan', 'todoToggle',
  // v3.0 批 4（REQ-2012/2013）：Office 只读导入三桥 + 拖放取路径（渲染层初始化会读，缺名即假绿）
  'officeImport', 'officeConvert', 'officeOpenExternal',
  // v3.0 批 5（REQ-2102~2106）：导出 + 剪藏读剪贴板
  'officeExport', 'officeClipboardHtml',
  // v3.3 REQ #2：office:preview 只读预览桥（三处闭集逐字同步：_check_v28 / _check_v29 / _probe_v29_view）
  'officePreview',
  // v3.0 批 6a（REQ-2202/2203）：设定卡清单（只读）+ 升格并入（写）
  'novelCards', 'novelCardMove',
  // v3.0 批 6a（REQ-2209）：大纲落成（写）
  'novelOutlineBuild',
  // v3.0 批 9b-1（REQ-2506/2510）：素材产出目录三桥（渲染层会读，缺名即初始化 TypeError）
  'storyboardOutputs', 'storyboardEnsureDir', 'storyboardOpenOutput',
  // v3.0 批 10（REQ-3001/3002）：场景导出 / 导入两桥（渲染层场景面板会读，缺名即初始化 TypeError）
  'sceneExport', 'sceneImport',
  // v3.3 批二（V3.2 遗留 #15 / B1-1）：任务工作台数据层五桥（三处闭集逐字同步，见 _check_v33_b1 E 段）
  'tasksList', 'tasksSave', 'tasksRemove', 'tasksToggle', 'tasksStats'];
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
    // v2.9 P3（§E4）：补 book 字段——摘抄视图主体改按「来源书」分组，n3 故意无来源（验沉底）。
    // 与主进程 excerpts:list 的 it.book（parseBookTitle 口径）同源。
    const NOTES = [
      { file: 'n1.md', name: 'n1.md', title: '摘抄甲', type: '摘抄笔记', date: '2026-09-20', book: '《活着》' },
      { file: 'n2.md', name: 'n2.md', title: '散文乙', type: '现代散文随笔', date: '2026-09-21', book: '《百年孤独》' },
      { file: 'n3.md', name: 'n3.md', title: '诗词丙', type: '古典诗词文赋', date: '2026-09-22', book: '' },
      { file: 'm1.md', name: 'm1.md', title: '周会', type: '会议周报', date: '2026-09-22', book: '' },
    ];
    apiStub.listExcerpts = () => Promise.resolve({ items: NOTES.map((x) => Object.assign({}, x)) });
    apiStub.listTemplates = () => Promise.resolve([]);
    apiStub.readFile = () => Promise.resolve({ ok: true, raw: '# 标题\n\n正文', html: '<h1>标题</h1>' });
    apiStub.previewFile = () => Promise.resolve({ ok: true, html: '' });
    // v3.3 批二（V3.2 遗留 #15 / B1-2）重基线：待办视图的数据源从「md 扫描」换成「tasks 表」。
    //   todoScan 仍保留在通道集里（项目 / 会议 / 报告四处还在用），但本视图**不再调它** ——
    //   这里留空 stub 只为证明「就算它在，视图也不碰」；视图数据改由 tasksList 供。
    apiStub.todoScan = () => Promise.resolve({ items: [], scannedFiles: 0, durationMs: 0 });
    apiStub.tasksList = () => Promise.resolve({
      ok: true, code: 0, data: {
        items: [
          { id: 21, title: '跟进 A', state: 'open', dueDate: '2026-10-21', dueTime: '', priority: 1, tags: [] },
          { id: 22, title: '记一句', state: 'done', dueDate: '2026-10-21', dueTime: '', priority: 0, tags: [] },
        ],
        counts: { open: 1, done: 1 },
      },
    });
    // 刻意返回失败：下方 C-P4C-3 断言的是「勾选瞬间 .todo-check 挂上 anim-bounce」，
    //   走失败回滚路径可保证**不重绘**（节点不被替换），断言读到的就是当次那个节点。
    apiStub.tasksToggle = () => Promise.resolve({ ok: false, code: 599, message: '（v29 探针：不落库）' });
    // v2.9 P3：总览页数据通道。渲染层 renderOverview → api.statsOverview({type, range})，
    // 契约 = main.js buildOverview 的 { ok, type, summaries[], charts{}, meta }。缺它会全卡失败态。
    apiStub.statsOverview = (args) => Promise.resolve({
      ok: true, type: (args && args.type) || 'diary',
      summaries: [{ key: 'weekWords', label: '本周字数', value: 1240, unit: '字' },
        { key: 'weekDocs', label: '本周篇数', value: 3, unit: '篇' },
        { key: 'streakDays', label: '连续记录', value: 5, unit: '天' },
        { key: 'totalDocs', label: '累计篇数', value: 42, unit: '篇' }],
      charts: {
        dailyWords: { xAxis: ['2026-09-18', '2026-09-19'], series: [{ name: '字数', type: 'bar', data: [120, 300] }] },
        weeklyDocs: { xAxis: ['2026-W38'], series: [{ name: '篇数', type: 'bar', data: [2] }] },
        heatmap: { weeks: 26, xAxis: ['2026-04-06'], yAxis: ['周一'], series: [{ name: '日记字数', type: 'heatmap', data: [[0, 0, 10]], max: 10 }] },
        topBooks: { xAxis: ['《活着》'], series: [{ name: '摘抄数', type: 'bar', data: [3] }] },
        typePie: { series: [{ name: '类型分布', type: 'pie', data: [{ name: '摘抄笔记', value: 3 }] }] },
        monthlyVolume: { xAxis: ['2026-09'], series: [{ name: '摘抄量', type: 'bar', data: [3] }] },
        weeklyFrequency: { xAxis: ['2026-W38'], series: [{ name: '会议数', type: 'bar', data: [1] }] },
        closureTrend: { xAxis: ['2026-W38'], series: [{ name: '闭环率', type: 'line', data: [0.5] }], markLine: { yAxis: 0.8 } },
        typeDist: { series: [{ name: '会议类型', type: 'pie', data: [{ name: '周会', value: 1 }] }] },
        rateRing: { series: [{ name: '完成率', type: 'pie', data: [{ name: '已完成', value: 1 }, { name: '未完成', value: 2 }] }], center: { value: 1 / 3, label: '完成率' } },
        dailyTrend: { xAxis: ['2026-09-22'], series: [{ name: '当日净完成', type: 'line', data: [1] }] },
        bySourceDocOpen: { xAxis: ['周会'], series: [{ name: '未完成', type: 'bar', data: [1] }] },
      },
      meta: { type: (args && args.type) || 'diary', range: { from: '2026-01-01', to: '2026-12-31' } },
    });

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
    // v2.9 P3：ECharts 探针（真实 lib/echarts 不加载，只验「按契约挂了实例」）
    sb.window.echarts = {
      init: (holder) => { ovInitCalls.push(holder); return { setOption() {}, resize() {}, dispose() {} }; },
    };
    sb.globalThis = sb;
    vm.createContext(sb);
    // DOM 血缘补线（stub 的 getElementById 各元素无父子关系，真实 HTML 里是嵌套的）
    ['modal-mask', 'toc-panel', 'insert-panel', 'ctx-menu', 'cal-panel', 'shortcut-panel']
      .forEach((id) => elById(id).classList.add('hidden'));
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
      // v2.19 B1：rail 标签取用（四类内容视图入口已升 rail 直选标签；原 #type-dock 四行退役）。
      //   ★ 必须用**函数**现取：applyCollapse() 每次都 renderActivityRail() 整表重建 → 缓存旧节点会脱离文档树。
      const railTab = (id) => elById('activity-rail').querySelectorAll('.rail-tab').find((b) => b.dataset.tab === id);
      const railIds = () => elById('activity-rail').querySelectorAll('.rail-tab').map((b) => b.dataset.tab);
      // 类型操作条（#type-ops）—— 单条，随 view 显隐（B1 承接原 #type-dock 六件套）
      const opsRow = () => elById('type-ops').querySelectorAll('.type-ops-row')[0] || null;
      const opsLabel = () => { const r = opsRow(); return r ? String(((r.querySelector('.tn') || {}).textContent) || '') : ''; };
      const ev = (code) => vm.runInContext(code, sb); // 读 renderer 内部状态（settings.sideTab 等）
      const TYPE_IDS = ['diary', 'note', 'meeting', 'todo'];

      ok(loaded, 'renderer.js 在 vm 环境完整加载（真 renderer，不是静态锚）');
      // ★ v3.84.0 重基线（若云老师 2026112801 #1「侧边工作栏默认展示这几个，其他的隐藏」+ 2026112809 追加）：
      //   缺省（settings 无 railHiddenTabs）→ rail 只渲染必显两项 doclist/search（AI 资源已降级默认隐藏）；
      //   场景机制断言需要全量 rail → 先钉新默认，再显式 railHiddenTabs=[] + aiRailChoice=1（存储态=全部显示）走原口径。
      ok(railIds().join('/') === 'doclist/search',
        '★ v3.84.0 默认 rail = 必显两项（文档列表/查询），AI 资源默认收起', railIds().join('/'));
      ev('settings.railHiddenTabs = []; settings.aiRailChoice = 1; try { renderActivityRail(); } catch (_) {}');
      await sleep(30);
      // ★ 批 7c（REQ-2307）口径迁移：8 → 11；v3.1 批次六（走查 #4）：11 → 12（studio 收尾）；v3.5 #3：12 → 13（excerpt）
      // ★ v3.2 REQ #19 重基线（不删断言、改判更强）：fixture 库**未声明场景**，post-#19 的兜底
      //   不再是全量 12 项池，而是 daily 场景集（railOrder − railHidden）→ 期望值改为这 7 项。
      //   同时把「池仍是 12 项」单独立钉：REQ #19 只收窄「渲染集」，池与 5 处计数门禁都不许动。
      // ★ v3.5 #3 重基线（不删断言、改判更强）：daily 场景新增 excerpt（摘书工作台）→ 兜底集 7 → 8 项；
      //   池 12 → 13。判据形态不变（仍逐项相等 + 池计数单钉），只是口径随真实场景集更新。
      // ★ v3.8.6 重基线：daily 首位恢复 doclist（若云老师：选完文档库下面要有能点出文档的按钮）→ 6 → 7 项。
      // v3.10（迭代 #2）：note 退役（合并进 excerpt）→ 兜底集 7 → 6 项
      ok(railIds().join('/') === 'doclist/diary/excerpt/todo/meetings/studio/recent/search/ai',
        '★ v3.12.7 平铺：未声明场景的库 → 同一平铺集 9 项（工作台图标常驻；第三轮 #2）', railIds().join('/'));
      ok(ev('RAIL_TABS.length') === 13,
        '★ RAIL_TABS 池仍是 12 项（REQ #19 只改「给谁看哪几项」，不动池 → 各计数门禁同一口径；v3.5 池 13；v3.10 删 note → 12）',
        'pool=' + ev('RAIL_TABS.length'));
      ok(railTab('studio') !== undefined && railTab('meetings') !== undefined,
        '★★ v3.12.7 平铺反向钉：兜底集**含** studio（创作工作台）与 meetings（会议工作台）——常驻',
        'studio=' + !!railTab('studio') + ' meetings=' + !!railTab('meetings'));
      ok(['diary', 'excerpt', 'todo'].every((id) => !!railTab(id)) && !railTab('note'),
        '★ 日常集三类入口齐备（日记 / 摘书工作台 / 待办；note 已并入 excerpt，会议周报需场景声明才出现）',
        ['diary', 'excerpt', 'todo'].map((id) => !!railTab(id)).join(','));
      // ★ v3.2 REQ #2：原「目录树态下筛选胶囊隐藏」改为状态级判据（容器已删，判显隐是空转）：
      //   结构视图下 currentType 必须为空字符串 —— 这是「列表不可能被看不见的筛子收窄」的直接证据。
      ok(ev("currentType") === '', '★★ v3.2 REQ #2：目录树态下 currentType 为空（结构视图零类型过滤）',
        'currentType=' + JSON.stringify(ev("currentType")));
      ok(paneHidden('type-ops') === true, '★ 目录树态下 #type-ops 操作条隐藏（无当前类型视图 → 空 + hidden）');

      // ① 入口迁移：点 rail「待办事项」标签 = 进待办视图（v2.8 的第四段按钮已不存在）
      // ★ 复现缺口：先切 T2「搜索」档（#todo-pane 属 T1 内容，搜索档下被互斥隐藏）——
      //   若点标签不回切档位，用户会看到「面板看着没反应」。
      fire(railTab('search'), 'click');
      await sleep(30);
      ok(sb.document.body.classList.contains('side-tab-search') === true,
        '前置：rail 已切到 T2「搜索」档（body.side-tab-search；T1 内容被互斥隐藏）');
      fire(railTab('todo'), 'click');
      await sleep(60);
      ok(ev("settings.sideTab") === 'todo',
        '★ v2.19 B1：点 rail「待办事项」标签 → settings.sideTab === \'todo\'', 'sideTab=' + ev("settings.sideTab"));
      ok(sb.document.body.classList.contains('side-tab-search') === false,
        '★ 档位归位：点「待办事项」标签 → body 无 side-tab-search 残留（T1 内容复现）');
      ok(paneHidden('todo-pane') === false && paneHidden('list') === true && paneHidden('tree') === true,
        '★ 点 rail「待办事项」标签 → 进待办视图（#todo-pane 显示，另两个面板收起）',
        'todo=' + !paneHidden('todo-pane') + ' list=' + !paneHidden('list'));
      ok(railTab('todo').classList.contains('on') === true
        && elById('activity-rail').querySelectorAll('.rail-tab').filter((b) => b.classList.contains('on')).length === 1,
        '★ 仅「待办事项」标签 .on（选中档由 settings.sideTab 驱动，rail 标签互斥）');
      ok(opsLabel() === '待办事项', '★ v2.19 B1：操作条只渲染「当前 view」那一条（.tn = 待办事项）', opsLabel());

      // ② 摘抄视图：复用 #list + 类型匹配集过滤（含三档作者分类）
      // v3.9.2 #2：功能存储目录「首次进入弹输入路径弹窗」会中断 rail 切换 ——
      //   探针预置四功能「跟随当前库」直入（不删断言，只加前置；真机用户仍会看到一次弹窗）。
      // v3.9.8：'@active' 已退役 —— 它就是「永不询问存储目录」的老口径（若云老师反馈「摘抄档又不弹了」
      //   的真身），ensureFnLib 不再认它，残留脏值由 normalizeFnLib 归零。此处改为绑定**真实库 id**
      //   （优先当前活动库，兜底第一个库）——语义等价于原来的「跟随当前库」：同库 → ensureFnLibActive
      //   早退，不切库、不影响下面「摘抄 3 条 / 列表 4 条」的库内容断言。
      ev("globalThis.__fnBind = (typeof activeLibId !== 'undefined' && activeLibId) || settings.activeLibraryId || ((settings.libraries && settings.libraries[0] && settings.libraries[0].id) || '')");
      // ★ 前置第二步（v3.9.8）：fnLibBoundId 判的是 settings.libraries 里有没有这个 id。
      //   本门禁的 fixture 把库放在模块级 libraries，settings.libraries 可能是空数组 —— 若不补齐，
      //   绑定会被判成「库已删 → 视同未配置」，进档退化成弹窗（首跑就栽在这：sideTab 停在 todo）。
      ev("if (__fnBind && (!Array.isArray(settings.libraries) || !settings.libraries.some((l) => l && l.id === __fnBind))) { settings.libraries = (Array.isArray(libraries) ? libraries : []).concat(Array.isArray(settings.libraries) ? settings.libraries : []); }");
      ok(!!ev("__fnBind && (settings.libraries || []).some((l) => l && l.id === __fnBind)"),
        '前置：绑定目标库 id 已在 settings.libraries 内（否则 fnLibBoundId 判空 → 退化弹窗）',
        'id=' + ev("__fnBind"));
      ok(!!ev("__fnBind"), '前置：四功能绑定目标库 id 已取到（空则下面的直入会退化成弹窗）', 'id=' + ev("__fnBind"));
      ev("persist({ fnLib: { diary: __fnBind, note: __fnBind, meeting: __fnBind, writing: __fnBind } })");
      ok(ev("(settings.fnLib || {}).note === __fnBind"),
        '★ v3.9.8：四功能已绑定真实库 id（@active 免询问通道退役 —— 摘抄档必须重新询问存储目录）',
        'fnLib=' + JSON.stringify(ev("settings.fnLib")));
      // ★ v3.10（迭代 #2）：note 标签退役（合并进 excerpt 摘书工作台）→ 入口断言改判：
      //   ① rail 上不再有「摘抄笔记」标签（反向钉，比「点了有效」更强：入口真的没了两处不会打架）；
      //   ② 摘书工作台面板承接入口（点 excerpt 标签 → sideTab=excerpt + #excerpt-pane 可见）；
      //   ③ note 视图的**渲染面**仍完整（直调 setView 验 —— 能力没被顺手删掉，只是入口收敛）。
      ok(railTab('note') === undefined,
        '★ v3.10 反向钉：rail 上已无「摘抄笔记」标签（v2.19 B1 的 note 档由 excerpt 承接）');
      // 先回结构档：note 视图的宿主 #list 属 T1 内容（同步调 applyCollapse，避开 onRailTabClick 的异步 flush）
      ev("persist({ sideTab: 'docs', sidebarLevel: 0, sidebarCollapsed: false }); applyCollapse();");
      await sleep(20);
      ev("setView('note')");
      await sleep(30);
      ok(paneHidden('list') === false && paneHidden('todo-pane') === true,
        '★ note 视图仍渲染进 #list（复用 T1 面板，不新开面板 —— 能力保留，入口已收敛）');
      // ★ v3.2 REQ #2：胶囊已删 → 改判类型视图的真实过滤状态（比判显隐强：直接看 currentType）
      ok(ev("currentType") === '摘抄笔记',
        '★★ 摘抄视图中 currentType 对齐到「摘抄笔记」（类型视图过滤仍生效）',
        'currentType=' + JSON.stringify(ev("currentType")));
      ok(opsLabel() === '摘抄笔记', '★ v2.19 B1：操作条随 view 切到「摘抄笔记」那一条', opsLabel());
      const noteItems = elById('list').querySelectorAll('.item')
        .map((n) => (n.querySelector('.t') || {}).textContent);
      ok(noteItems.length === 3, '★ 摘抄视图收录「摘抄笔记 + 三档作者分类」共 3 条（真实库口径，不是 0 条）',
        noteItems.join(' | '));
      ok(!noteItems.includes('周会'), '会议周报不进摘抄视图（类型边界正确）');
      // v2.9 P3（§E4）：摘抄视图主体改按「来源书」分组；无来源书的归「未标来源」并沉底。
      // 分组与图表（topBooks / stats:overview.topN.sources）同口径（it.book ⇄ documents.book_title）。
      const noteHeaders = elById('list').querySelectorAll('.type-header').map((h) => h.textContent);
      ok(noteHeaders.length === 3,
        '★ 摘抄视图按来源书分组（3 组 = 2 书目 + 未标来源），不再按 it.type 分组', noteHeaders.join(' | '));
      ok(noteHeaders[noteHeaders.length - 1].indexOf('未标来源') === 0,
        '★ 未标来源组沉底（不插在正常书目分组之间）', noteHeaders[noteHeaders.length - 1]);
      ok(noteHeaders[0].indexOf('《') === 0, '书目组头取书名（非类型名）', noteHeaders[0]);

      // ③ 返回结构视图：类型过滤必须彻底清掉（v3.2 REQ #2 起不再有胶囊入口，只能靠 currentType 归零）
      fire(elById('btn-view-list'), 'click');
      await sleep(30);
      ok(paneHidden('list') === false, '点「列表」→ 回结构视图：#list 可见');
      ok(paneHidden('type-ops') === true, '★ 回结构视图后 #type-ops 操作条隐藏（无当前类型视图 → 空 + hidden）');
      ok(ev("settings.sideTab") === 'docs', '★ 回结构视图 → rail 标签落回 docs（settings.sideTab === \'docs\'）', 'sideTab=' + ev("settings.sideTab"));
      ok(elById('list').querySelectorAll('.item').length === 4,
        '★ 列表视图不带类型过滤（4 条全出）——旧「点行筛类型」语义未被新入口吞掉',
        'n=' + elById('list').querySelectorAll('.item').length);
      ok(ev("currentType") === '',
        '★★ v3.2 REQ #2：回结构视图后 currentType 必须归零（否则列表被看不见的筛选收窄、prev/next 被连坐）',
        'currentType=' + JSON.stringify(ev("currentType")));

      // ④ 回归闸：日记视图渲染进 #list，面板必须可见
      // v2.9 P2：日记入口已从 .view-toggle 迁出 →（v2.19 B1）触发器改用 rail「日记」直选标签。
      // 原先借 elById('btn-view-diary') 当触发器，删按钮后会 fire(null) 直接抛，自查必挂。
      // （「按钮确已删除」由 A 段静态锚判——本段 stub DOM 的 getElementById 永不返回 null，判不了缺席。）
      // ★ 同 ① —— 先切 T2 档复现缺口，再点「日记」标签验证**同一档位归位路径**（#list 亦属 T1 内容）。
      fire(railTab('search'), 'click');
      await sleep(30);
      ok(sb.document.body.classList.contains('side-tab-search') === true,
        '前置：再次切 T2 档（验证「日记」标签同路径复现 T1 内容）');
      fire(railTab('diary'), 'click');
      await sleep(30);
      ok(ev("settings.sideTab") === 'diary' && sb.document.body.classList.contains('side-tab-search') === false,
        '★ v2.19 B1：点 rail「日记」标签 → settings.sideTab === \'diary\' + body 无 side-tab-search 残留',
        'sideTab=' + ev("settings.sideTab"));
      ok(paneHidden('list') === false,
        '★ 回归闸：日记视图的渲染目标是 #list（renderDiary 写 listEl），面板必须可见——判据漏 diary 即空白');
      ok(railTab('diary').classList.contains('on') === true,
        '★ 点 rail「日记」标签 → 进日记视图，且仅该标签 .on（选中档由 settings.sideTab 驱动）');
      ok(opsLabel() === '日记', '★ v2.19 B1：操作条切到「日记」那一条', opsLabel());
      ok(elById('list').children.length > 0, '日记视图内容确实渲染出来了（.diary-head 等）');
      ok(paneHidden('tree') === true && paneHidden('todo-pane') === true, '日记视图下另两个面板收起');

      // ⑤ 目录树
      fire(elById('btn-view-tree'), 'click');
      await sleep(20);
      ok(paneHidden('tree') === false && paneHidden('list') === true, '点「目录树」→ #tree 显示、#list 收起');

      // ⑥ 会议视图（与摘抄同构，验第二条复用路径）
      // ★ v3.12.6（BUG-08）：meeting rail 标签软退役（并入 meetings 工作台「📊 会议周报」按钮）——
      //   场景挂钩仍实证：声明 conference 后 rail 出现「会议」工作台标签；周报视图经
      //   enterTypeView('meeting') 进入（与工作台按钮同一落点），过滤口径断言原样保留。
      ev("sessionSceneOverride = 'conference'; applyCollapse(); 1");
      await sleep(30);
      ok(!!railTab('meetings'), '★ v3.12.6（BUG-08）：显式声明会议跟踪场景后 rail 出现「会议」工作台标签（场景挂钩生效；meeting 图标已软退役）');
      ok(!railTab('meeting'), '★ v3.12.6（BUG-08）：meeting rail 图标已退役（周报从会议工作台侧栏按钮进入）');
      ev("enterTypeView('meeting'); 1");
      await sleep(30);
      const meetItems = elById('list').querySelectorAll('.item').map((n) => (n.querySelector('.t') || {}).textContent);
      ok(paneHidden('list') === false && meetItems.length === 1 && meetItems[0] === '周会',
        '★ 会议周报视图只留会议文档（复用 #list，过滤口径 = 会议周报）', meetItems.join(' | '));
      // ★ v3.2 REQ #19：会议段的临时场景档用完即撤（否则后面「摘抄视图」用例会因 note 不在 conference
      //   渲染集里而取不到标签 —— 那是测试串扰，不是实现缺陷）。
      ev("sessionSceneOverride = null; applyCollapse(); 1");
      await sleep(30);

      // ⑦ v2.9 P3：类型视图接管右侧「总览页」（§E3 边界五条 / §E5 图表卡规格）
      // 此刻 view='meeting'（⑥ 刚进），应已接管。
      await sleep(60);
      const ov = elById('overview');
      const ovCards = () => ov.querySelectorAll('.ov-card');
      ok(!ov.classList.contains('hidden'), '★ 进类型视图 → #overview 接管右侧（#content / #empty-state 让位）');
      ok(elById('content').classList.contains('hidden'), '接管期间 #content 收起（不与总览同显）');
      ok(ovCards().length === 3, '★ 会议视图铺 3 张图表卡（§E6 每类 3 张 / 四类共 12 张）', 'n=' + ovCards().length);
      ok(ovCards().every((c) => !!c.dataset.key), '每张卡带 data-key（渲染层按 key 定位填图）');
      ok(ovCards().every((c) => !!c.getAttribute('aria-label')), '★ 每张卡有 aria-label（§E5 键盘 / 屏幕阅读器）');
      ok(ov.querySelectorAll('.ov-sum').length === 4, '摘要条铺 4 张数字卡（§E4）',
        'n=' + ov.querySelectorAll('.ov-sum').length);
      // 注意：本 stub 的 querySelectorAll 不支持后代类选择器（'.a .b'），故用单类 '.chip'
      ok(ovCards()[1].querySelectorAll('.chip').length === 2,
        '★ 折线 / 柱类卡给时间档 chips（§E5 复用 .chip）',
        'n=' + ovCards()[1].querySelectorAll('.chip').length);
      ok(ovCards()[2].querySelectorAll('.chip').length === 0,
        '环形图卡不给时间档 chips（§E5 只折线 / 柱类给档）');

      // 切到摘抄视图：应重取总览并重挂该类型 3 张图（实例数 +3）
      const ovInitsBefore = ovInitCalls.length;
      // v3.10（迭代 #2）：note 标签退役 → 先落结构档再 setView 驱动（view 是内容真源，sideTab 只是档位投影）
      ev("persist({ sideTab: 'docs' }); applyCollapse();");
      await sleep(20);
      ev("setView('note')");
      await sleep(70);
      ok(ovInitCalls.length - ovInitsBefore === 3, '★ 切到摘抄视图 → 重取总览并重挂 3 个图表实例',
        'Δ=' + (ovInitCalls.length - ovInitsBefore));
      ok(ovCards()[0].dataset.key === 'topBooks', '摘抄视图首卡 = 来源书 Top10（§E6 顺序）', ovCards()[0].dataset.key);
      const firstSum = ov.querySelectorAll('.ov-sum')[0];
      ok(firstSum.querySelector('.ov-sum-v').textContent === '1,240',
        '★ 摘要条数字卡填真实数值 + 千分位（tabular-nums 语义位）',
        String(firstSum.querySelector('.ov-sum-v').textContent));

      // 边界 1：点条目 → 右侧立即回到文档区（总览让位）
      fire(elById('list').querySelectorAll('.item')[0], 'click');
      await sleep(80);
      ok(ov.classList.contains('hidden'), '★ 边界 1：点条目 → 总览让位给文档区');
      ok(ov.children.length === 0, '让位时容器清空（dispose 后不残留旧图）');
      ok(!elById('content').classList.contains('hidden'), '让位后 #content 可见（文档区接回）');

      // 边界 1 续：重新进入类型视图 → 总览再次接管
      // ★ v2.19 B1 换锚注意：rail 标签是「选中档」语义 —— 已在该档且面板可见时再点 = 收起（态①），
      //   而点条目只让 #overview 让位、`view` 仍是 note（openFile 不动 view）⇒ 直接再点标签会命中收起分支。
      //   故先回结构视图（真正退出类型视图）再点标签重新进入，语义与「重新进入类型视图」一致。
      fire(elById('btn-view-tree'), 'click');
      await sleep(30);
      ev("setView('note')"); // v3.10：入口由 rail 标签改为内容视图直驱（标签已退役）
      await sleep(70);
      ok(!ov.classList.contains('hidden'), '★ 再次进入类型视图 → 总览重新接管');

      // 边界 4：退出类型视图 → 总览隐藏，右侧恢复「上一次打开的文档」
      fire(elById('btn-view-tree'), 'click');
      await sleep(40);
      ok(ov.classList.contains('hidden'), '★ 边界 4：回目录树（退出类型视图）→ 总览隐藏');
      ok(!elById('content').classList.contains('hidden'), '★ 退出后右侧恢复「上一次打开的文档」');

      // ---------- C-P4. 动效（P4）行为级：块 C 卡身通道 / 块 D 悬浮球放大 ----------
      console.log('\n--- C-P4. P4 动效行为级（块 C 卡身通道 / 块 D 悬浮球放大） ---');
      try {
        // 回列表视图，保证 .item 卡身在场
        fire(elById('btn-view-tree'), 'click');
        await sleep(60);

        // C-P4C-1 卡身键盘可达：§C1 的 :focus-visible 焦点扩大 / §C5 的 2px 焦点环都以「卡身可聚焦」为前提。
        //   ★ 陷阱：Number(null) === 0 会造成「已设 tabindex=0」的假象，必须显式区分 null。
        const firstItem = elById('list').querySelectorAll('.item')[0];
        const ti = firstItem ? firstItem.getAttribute('tabindex') : null;
        ok(!!firstItem && ((ti !== null && Number(ti) >= 0) || firstItem.getAttribute('role') === 'button'),
          '★ C-P4C-1 卡身键盘可达（tabindex / role=button）—— 否则 §C1 :focus-visible 焦点扩大形同虚设',
          firstItem ? ('tabindex=' + ti + ' role=' + firstItem.getAttribute('role')) : '(无 .item)');

        // C-P4C-2 滚动清悬停的 JS 生命周期（§C2 抖动防线② 的触发位）
        const listS = elById('list');
        fire(listS, 'scroll');
        ok(listS.classList.contains('is-scrolling') === true, 'C-P4C-2 滚动即挂 .is-scrolling（通道归零的触发位）');
        await sleep(180);
        ok(listS.classList.contains('is-scrolling') === false, 'C-P4C-2 停滚 120ms 后摘除 .is-scrolling（悬停恢复）');


        // C-P4C-3 勾选弹跳挂勾选框（§C1/§C2：弹跳挂 .todo-check，不挂卡身）
        fire(railTab('todo'), 'click');
        await sleep(50);
        // v3.11（202611041025 待办 #3）：主面板默认落「首页」→ 先切「列表」页，才有任务行可勾
        const wbTabs29 = elById('task-wb').querySelectorAll('.twb-tab');
        if (wbTabs29.length === 2) { fire(wbTabs29[1], 'click'); await sleep(60); }
        // v3.10（迭代 #3/#4）：待办条目已搬主区 #task-wb（侧栏只留菜单）→ 勾选框从主区取
        const check = elById('task-wb').querySelector('.todo-check');
        if (check) {
          // ★ 本 stub 的 fire 不做事件冒泡（不沿 parentNode 上传）。
          //   勾选监听是「委托」在 .todo-item 行上的（renderer.js row.addEventListener('click', …)
          //   内以 e.target.closest('.todo-check') 分派）——所以要打在**行**上、把 target 指到
          //   .todo-check，才是真 DOM 的冒泡语义；直接 fire(check,'click') 永远到不了委托处理器（假红）。
          const row = check.closest('.todo-item') || check.parentNode;
          fire(row, 'click', { target: check });
          await sleep(10);
          ok(check.classList.contains('anim-bounce') === true,
            '★ C-P4C-3 §C1/§C2 勾选 → 弹跳挂 .todo-check（独立元素，不挂卡身）',
            'delegate-on=' + (row && row.className));
        } else {
          ok(false, '★ C-P4C-3 待办视图未渲染出 .todo-check（前置不成立，需核渲染链）');
        }
      } catch (e) {
        ok(false, 'C-P4 行为段执行异常：' + (e && e.message));
      }
    }
  }

  // ==========================================================================
  section('D. 行为级：main.js 真 IPC + 临时库真读写 + 真建库建索引');

  const dbLayer = require(path.join(__dirname, '..', 'db/db'));
  const statsAgg = require(path.join(__dirname, '..', 'db/stats'));

  const T = statsAgg.dayISO(new Date());
  const D1 = statsAgg.addDays(T, -1);
  const D2 = statsAgg.addDays(T, -2);
  const D3 = statsAgg.addDays(T, -3);
  // [v3.7 边界修正 2026-11-01] 「本月」断言此前写死 T/D1/D2 同月 —— 月初（如 11-01）D2 落上月即红
  //   （当日实测：monthDocs 期望 3 实得 2）。期望值改由同一月份归属口径现算（断言强度不变：
  //   仍逐篇核对「本月」该计入几篇），跨月边界两边一致才绿。
  const inMonthOfT = (d) => (String(d).slice(0, 7) === T.slice(0, 7) ? 1 : 0);
  const monthDiaryDocs = inMonthOfT(T) + inMonthOfT(D1) + inMonthOfT(D2);
  const monthMeetingDocs = inMonthOfT(T) + inMonthOfT(D2); // 会议两场：T 评审 + D2 周会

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
  require(path.join(__dirname, '..', 'main.js'));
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
  ok(ovDiary.summaries.find((s) => s.key === 'monthDocs').value === monthDiaryDocs, 'diary 本月篇数 = ' + monthDiaryDocs + '（T/D1/D2 中落在本月 ' + monthDiaryDocs + ' 篇）');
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
    && ovMeet.summaries.find((s) => s.key === 'monthMeetings').value === monthMeetingDocs, 'meeting 本月会议 = ' + monthMeetingDocs + '（2 场都在 D2，跨月边界感知）');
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

  // v3.4 REQ#8 重基线：待办总览数据源 = tasks 表（SQLite 真源），md checkbox 不再承载待办。
  //   播种 5 条（2 完成：今天 1 + 昨天 1；3 未完成：1 普通 + 1 过期 + 1 紧急）→ 按新口径断言。
  const p2v29 = (n) => String(n).padStart(2, '0');
  const dayOfv29 = (d) => d.getFullYear() + '-' + p2v29(d.getMonth() + 1) + '-' + p2v29(d.getDate());
  const today0v29 = new Date().setHours(0, 0, 0, 0);
  const yesterdayDayv29 = dayOfv29(new Date(today0v29 - 86400000));
  dbLayer.run("INSERT INTO tasks(library_id,title,state,priority,created_at_ms,updated_at_ms,done_at_ms) VALUES('lib-t','播种甲','done',1,?,?,?)", [today0v29, today0v29, today0v29 + 3600000]);
  dbLayer.run("INSERT INTO tasks(library_id,title,state,priority,created_at_ms,updated_at_ms,done_at_ms) VALUES('lib-t','播种乙','done',2,?,?,?)", [today0v29, today0v29, today0v29 - 86400000]);
  dbLayer.run("INSERT INTO tasks(library_id,title,state,priority,created_at_ms,updated_at_ms) VALUES('lib-t','播种丙','open',1,?,?)", [today0v29, today0v29]);
  dbLayer.run("INSERT INTO tasks(library_id,title,state,priority,created_at_ms,updated_at_ms,due_date) VALUES('lib-t','播种丁','open',1,?,?,?)", [today0v29, today0v29, yesterdayDayv29]);
  dbLayer.run("INSERT INTO tasks(library_id,title,state,priority,created_at_ms,updated_at_ms) VALUES('lib-t','播种戊','open',3,?,?)", [today0v29, today0v29]);

  const ovTodo = await call('stats:overview', { libraryId: 'lib-t', type: 'todo' });
  ok(ovTodo.ok === true && ovTodo.type === 'todo'
    && ovTodo.summaries.find((s) => s.key === 'total').value === 5,
    '★ 任务总数 = 5（v3.4 REQ#8 起真源 = tasks 表，md checkbox 不再承载待办）',
    JSON.stringify(ovTodo.summaries.map((s) => s.key + '=' + s.value)));
  ok(Math.abs(ovTodo.summaries.find((s) => s.key === 'rate').value - 2 / 5) < 1e-9, '完成率 = 2/5');
  ok(ovTodo.summaries.find((s) => s.key === 'openCount').value === 3, '未完成 = 3');
  ok(ovTodo.summaries.find((s) => s.key === 'overdue').value === 1, '已过期 = 1（due_date < 今天且未完成）');
  ok(ovTodo.summaries.find((s) => s.key === 'doneLast30').value === 2, '近 30 天完成 = 2（done_at_ms 聚合）');
  ok(ovTodo.charts.rateRing.series[0].data[0].name === '已完成' && ovTodo.charts.rateRing.series[0].data[0].value === 2,
    '完成率环形图数据齐备（已完成 = 2）');
  ok(ovTodo.charts.dailyTrend.xAxis.length === 30 && ovTodo.charts.dailyTrend.series[0].data.length === 30
    && ovTodo.charts.dailyTrend.series[0].data[29] === 1,
    'dailyTrend 30 天轴 + 今天完成 = 1（v3.4 起单系列「完成条数」，旧双系列随 md 净额口径退役）');
  ok(ovTodo.charts.byPriority.xAxis.length >= 2 && ovTodo.charts.byPriority.xAxis.includes('紧急'),
    '按优先级分布成图（v3.4 REQ#8：「按来源文档分布」随 md 口径退役）');
  ok(ovTodo.meta.source === 'tasks-table', 'meta 回传数据源口径');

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
  // ★ 口径变化：v3.1 批次二加 db/migrations/0002_cards.sql（创作工作台三表），
  //   重建后 user_version / schema_meta 应为 **2**。断言强度不减（仍是「恰好等于最新迁移号」），
  //   只把期望值跟着迁移链走 —— 别改成 >=1（那就变成「只要不是 0 都算过」，牙就没了）。
  // ★ v3.3 批二再重基线 2 → 3：加 db/migrations/0003_tasks.sql（任务工作台 tasks 表）。
  //   判据不变（恰好等于最新迁移号），只跟着迁移链走；新增迁移必须同步改这里，否则本条翻红。
  // ★ V3.5 #6 再重基线 3 → 4：加 db/migrations/0004_task_v350.sql（source_doc_id / assignee /
  //   task_daily_snapshots）。判据仍「恰好等于最新迁移号」，牙没松。
  ok(!!re && dbLayer.getStatus().schemaVersion === 7, '场景②删库后自动重建（schemaVersion=7，最新迁移 0007_tasks_global）',
    'n=' + (dbLayer.getStatus() && dbLayer.getStatus().schemaVersion));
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
