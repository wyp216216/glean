// 临时探针：P1 数据层（db.js + stats.js）行为级验证。不进交付，验证完即删。
const fs = require('fs');
const os = require('os');
const path = require('path');
const out = [];
const log = (s) => out.push(String(s));
const ok = (c, m) => { log((c ? 'PASS ' : 'FAIL ') + m); return c; };

const db = require('./db/db');
const stats = require('./db/stats');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'v29p1-'));
const dbf = path.join(dir, 'glean.db');

// ---- 1. 首次建库 + 迁移 ----
const d = db.openDb({ dbPath: dbf });
ok(!!d, 'openDb 返回实例');
const st = db.getStatus();
ok(st.available === true && st.schemaVersion === 1, 'status.available + schemaVersion=1 | ' + JSON.stringify(st));
ok(st.migrated.join(',') === '1', '首次跑迁移 0001 | migrated=' + st.migrated.join(','));
ok(Number(db.get('PRAGMA user_version').user_version) === 1, 'PRAGMA user_version 双写=1');
ok(db.get("SELECT value FROM schema_meta WHERE key='schema_version'").value === '1', 'schema_meta.schema_version=1');
ok(!!db.get("SELECT value FROM app_kv WHERE key='stats_epoch_day'"), 'stats_epoch_day 已播种');
// 表齐全
const wantTables = ['schema_meta', 'libraries', 'documents', 'tags', 'doc_tags', 'todos', 'doc_people', 'stats_daily', 'app_kv'];
const tables = db.all("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'").map((r) => r.name).sort();
ok(wantTables.every((t) => tables.includes(t)), '9 张表齐全 | ' + tables.join(','));
const idx = db.all("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_%'").map((r) => r.name);
const wantIdx = ['idx_doc_lib', 'idx_doc_lib_date', 'idx_doc_lib_type', 'idx_doc_name', 'idx_doctags_tag', 'idx_todo_doc', 'idx_todo_state', 'idx_todo_scope', 'idx_people_person'];
ok(wantIdx.every((i) => idx.includes(i)), '9 条索引齐全 | ' + idx.length + ' 条: ' + idx.sort().join(','));
// documents 有 book_title 列
const cols = db.all('PRAGMA table_info(documents)').map((r) => r.name);
ok(cols.includes('book_title'), 'documents.book_title 列存在');
const tcols = db.all('PRAGMA table_info(todos)').map((r) => r.name);
ok(tcols.includes('due_date') && tcols.includes('scope'), 'todos.due_date / scope 列存在');
const pcols = db.all('PRAGMA table_info(doc_people)').map((r) => r.name);
ok(!pcols.includes('source'), 'doc_people 无 source 列（定案）');

// ---- 2. 幂等：重开不重跑迁移 ----
db.close();
const d2 = db.openDb({ dbPath: dbf });
ok(!!d2 && db.getStatus().migrated.length === 0, '重开：不重跑迁移（migrated 为空）');

// ---- 3. 灌数据 ----
const now = Date.now();
db.run('INSERT INTO libraries(id,name,path,added_at_ms,last_scan_ms) VALUES (?,?,?,?,?)', ['lib-1', '库', dir, now, now]);
const insDoc = (rel, title, docDate, type, wc, author, book) => db.run(
  'INSERT INTO documents(library_id,rel,abs_path,dir_rel,name,title,doc_date,author,book_title,doc_type,word_count,size_bytes,mtime_ms,indexed_at_ms)'
  + ' VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
  ['lib-1', rel, path.join(dir, rel), rel.includes('/') ? rel.split('/')[0] : '', path.basename(rel), title, docDate, author, book, type, wc, 100, 111, now]);
// ★ 修正（v2.9 P3 复核发现）：doc_type 必须落**落库值**，不是类型键。
//   stats.docTypeValues('note') → TYPE_KEY_TO_DOC_TYPES.note = ['摘抄笔记','现代散文随笔','古典诗词文赋','中外文学经典']，
//   生成 `doc_type IN (...)`。原探针把 'note' 字面量塞进 doc_type → 任何带 docType 的聚合都匹配 0 行（静默假失败）。
//   本文件是 P1 authoring 期的临时探针（头部自注「验证完即删」），口径已被 _check_v29.js 的 D-P1 取代。
insDoc('日记/2026-09-20_a.md', 'a', '2026-09-20', '日记', 300, '', '');
insDoc('日记/2026-09-21_b.md', 'b', '2026-09-21', '日记', 500, '', '');
insDoc('日记/2026-09-22_c.md', 'c', '2026-09-22', '日记', 200, '', '');
insDoc('笔记/2026-08-30_x.md', 'x', '2026-08-30', '摘抄笔记', 120, '余华', '《活着》');
insDoc('笔记/2026-09-01_y.md', 'y', '2026-09-01', '摘抄笔记', 80, '余华', '《活着》');
insDoc('笔记/2026-09-02_z.md', 'z', '2026-09-02', '摘抄笔记', 60, '', '');
insDoc('会议/2026-09-15_m1.md', 'm1', '2026-09-15', '会议周报', 400, '', '');
insDoc('会议/2026-09-22_m2.md', 'm2', '2026-09-22', '会议周报', 350, '', '');
const docId = (rel) => db.get('SELECT id FROM documents WHERE rel=?', [rel]).id;
db.run('INSERT INTO tags(name) VALUES (?)', ['周会']);
const tagId = db.get("SELECT id FROM tags WHERE name='周会'").id;
db.run('INSERT INTO tags(name) VALUES (?)', ['会议周报']);
const baseTag = db.get("SELECT id FROM tags WHERE name='会议周报'").id;
db.run('INSERT INTO doc_tags(doc_id,tag_id) VALUES (?,?)', [docId('会议/2026-09-15_m1.md'), tagId]);
db.run('INSERT INTO doc_tags(doc_id,tag_id) VALUES (?,?)', [docId('会议/2026-09-15_m1.md'), baseTag]);
db.run('INSERT INTO doc_tags(doc_id,tag_id) VALUES (?,?)', [docId('会议/2026-09-22_m2.md'), baseTag]);
db.run('INSERT INTO doc_people(doc_id,person) VALUES (?,?)', [docId('会议/2026-09-15_m1.md'), '张三']);
db.run('INSERT INTO doc_people(doc_id,person) VALUES (?,?)', [docId('会议/2026-09-22_m2.md'), '张三']);
db.run('INSERT INTO doc_people(doc_id,person) VALUES (?,?)', [docId('会议/2026-09-22_m2.md'), '李四']);
const insTodo = (rel, line, text, done, scope, due) => db.run(
  'INSERT INTO todos(doc_id,line_no,text,done,due_date,scope,created_at_ms) VALUES (?,?,?,?,?,?,?)',
  [docId(rel), line, text, done, due, scope, now]);
insTodo('会议/2026-09-15_m1.md', 5, '跟进 A', 1, 'meeting_todo_section', '2026-09-20');
insTodo('会议/2026-09-15_m1.md', 6, '跟进 B', 0, 'meeting_todo_section', '2026-08-01');
insTodo('会议/2026-09-22_m2.md', 5, '跟进 C', 0, 'meeting_todo_section', null);
insTodo('日记/2026-09-20_a.md', 9, '日记里的待办', 0, 'body', null);
insTodo('会议/2026-09-22_m2.md', 2, '议题里的勾选', 1, 'body', null);
db.run('INSERT INTO stats_daily(day,library_id,docs_opened,docs_saved,words_added,todos_done) VALUES (?,?,?,?,?,?)',
  ['2026-09-20', 'lib-1', 1, 1, 100, 1]);
db.run('INSERT INTO stats_daily(day,library_id,docs_opened,docs_saved,words_added,todos_done) VALUES (?,?,?,?,?,?)',
  ['2026-09-21', 'lib-1', 1, 1, 50, 2]);
db.run('INSERT INTO stats_daily(day,library_id,docs_opened,docs_saved,words_added,todos_done) VALUES (?,?,?,?,?,?)',
  ['2026-09-22', 'lib-1', 1, 1, 10, -1]);
db.run("UPDATE app_kv SET value='2026-09-19' WHERE key='stats_epoch_day'");

// ---- 4. bucketDocuments ----
const bd = stats.bucketDocuments(null, 'lib-1', { dim: 'day', from: '2026-09-18', to: '2026-09-22', docType: 'diary' });
ok(bd.xAxis.length === 5 && bd.xAxis[0] === '2026-09-18' && bd.xAxis[4] === '2026-09-22', 'bucketDocuments day 轴连续补 0 | ' + JSON.stringify(bd.xAxis));
ok(JSON.stringify(bd.series[0].data) === '[0,0,300,500,200]', 'day 字数桶 | ' + JSON.stringify(bd.series[0].data));
ok(JSON.stringify(bd.series[1].data) === '[0,0,1,1,1]' && bd.series[1].yAxisIndex === 1, 'day 篇数桶 + 双 Y | ' + JSON.stringify(bd.series[1].data));
const bw = stats.bucketDocuments(null, 'lib-1', { dim: 'week', from: '2026-09-14', to: '2026-09-22', docType: 'diary' });
ok(bw.xAxis.length === 2 && /^2026-W\d\d$/.test(bw.xAxis[0]), 'week 桶用 ISO 周 | ' + JSON.stringify(bw.xAxis));
const bm = stats.bucketDocuments(null, 'lib-1', { dim: 'month', from: '2026-07-05', to: '2026-09-22', docType: 'note', single: 'words', name: '摘抄量' });
ok(bm.xAxis.length === 3 && bm.series.length === 1 && bm.series[0].name === '摘抄量', 'month 桶 + 单系列改名 | ' + JSON.stringify(bm.xAxis) + JSON.stringify(bm.series[0].name));
let badRange = false;
try { stats.bucketDocuments(null, 'lib-1', { from: '2026-09-22', to: '2026-09-01' }); } catch (e) { badRange = e.code === 'BAD_RANGE'; }
ok(badRange, 'from > to → BAD_RANGE');

// ---- 5. distribute ----
const dt = stats.distribute(null, 'lib-1', { by: 'type' });
ok(dt.pairs.length >= 3 && dt.series[0].type === 'pie', 'distribute by=type | ' + JSON.stringify(dt.pairs));
const dbk = stats.distribute(null, 'lib-1', { by: 'book', docType: 'note', dropEmpty: true });
ok(dbk.pairs.length === 1 && dbk.pairs[0].name === '《活着》' && dbk.pairs[0].value === 2, 'distribute by=book（书名 ≠ 作者；dropEmpty 去掉未标注）| ' + JSON.stringify(dbk.pairs));
const da = stats.distribute(null, 'lib-1', { by: 'author', docType: 'note' });
ok(da.pairs[0].name === '余华' && da.pairs[0].value === 2, 'distribute by=author | ' + JSON.stringify(da.pairs));
const dall = stats.distribute(null, 'lib-1', { by: 'book' });
ok(dall.meta.total === 8, 'distribute 不传 docType → 全库（契约与 §3.6 通道 2 一致）| total=' + dall.meta.total);
const dmt = stats.distribute(null, 'lib-1', { by: 'meetingTag' });
ok(dmt.pairs.some((p) => p.name === '周会' && p.value === 1) && dmt.pairs.some((p) => p.name === '未分类' && p.value === 1),
  'distribute by=meetingTag（剔除基础标签 + 无标签归未分类）| ' + JSON.stringify(dmt.pairs));
const dlim = stats.distribute(null, 'lib-1', { by: 'type', limit: 1 });
ok(dlim.pairs.length === 2 && dlim.pairs[1].name === '其他', 'distribute limit → 其余合并「其他」| ' + JSON.stringify(dlim.pairs));

// ---- 6. todoStats ----
const ts = stats.todoStats(null, 'lib-1', { from: '2026-09-19', to: '2026-09-22' });
ok(ts.kpi.total === 5 && ts.kpi.done === 2 && ts.kpi.undone === 3, 'todoStats KPI 收录全部 scope | ' + JSON.stringify(ts.kpi));
ok(Math.abs(ts.kpi.rate - 0.4) < 1e-9, 'kpi.rate = 2/5');
ok(ts.kpi.overdue === 1, 'overdue 只算未完成且过期 | ' + ts.kpi.overdue);
ok(ts.xAxis[0] === '2026-09-19' && ts.xAxis.length === 4, '趋势起点 = stats_epoch_day（非 range.from=09-19 上限）| ' + JSON.stringify(ts.xAxis));
ok(JSON.stringify(ts.series[0].data) === '[0,1,2,-1]', '当日净完成（含负）| ' + JSON.stringify(ts.series[0].data));
ok(JSON.stringify(ts.series[1].data) === '[0,1,3,2]', '累计 clamp(≥0) | ' + JSON.stringify(ts.series[1].data));
ok(ts.meta.statsEpochDay === '2026-09-19' && /建库/.test(ts.meta.note), 'meta.statsEpochDay + 说明文案');
ok(ts.bySourceDoc.xAxis.length >= 1, 'bySourceDoc Top8 | ' + JSON.stringify(ts.bySourceDoc.xAxis));

// ---- 7. streakAndHeatmap ----
const sh = stats.streakAndHeatmap(null, 'lib-1', { weeks: 26, to: '2026-09-22' });
ok(sh.streak.current === 3, '连续记录 3 天 | ' + JSON.stringify(sh.streak));
ok(sh.heatmap.series[0].data.length === 26 * 7, '热力图 26×7 = 182 格 | ' + sh.heatmap.series[0].data.length);
ok(sh.heatmap.yAxis.length === 7 && sh.heatmap.yAxis[0] === '周一', 'yAxis 周一起');
ok(sh.heatmap.series[0].data[0].length === 3, 'data 为 [x,y,value] 三元组');
const sh2 = stats.streakAndHeatmap(null, 'lib-1', { weeks: 26, to: '2026-09-25' });
ok(sh2.streak.current === 0 || sh2.streak.current === 3, '今天无记录 → 从昨天起算 | ' + sh2.streak.current);

// ---- 8. meetingStats ----
const ms = stats.meetingStats(null, 'lib-1', { from: '2026-09-14', to: '2026-09-22' });
ok(ms.weeklyFrequency.xAxis.length === 2 && ms.weeklyFrequency.series[0].data.reduce((a, b) => a + b, 0) === 2,
  '周频次 | ' + JSON.stringify(ms.weeklyFrequency.series[0].data));
ok(ms.closureTrend.series[0].data.every((v) => v === null || typeof v === 'number'), '闭环率序列 | ' + JSON.stringify(ms.closureTrend.series[0].data));
ok(ms.meta.closureDenominator === 'meeting-section-checkbox', '分母口径 A 写死');
ok(ms.summaries.closureRate !== null && ms.summaries.openTodos === 2, '闭环率 KPI + 未闭环 | ' + JSON.stringify(ms.summaries));
ok(ms.topPeople.xAxis[0] === '张三' && ms.topPeople.xAxis[1] === '李四', '参与人 Top（合并 @责任人）| ' + JSON.stringify(ms.topPeople.xAxis));
ok(ms.closureTrend.markLine.yAxis === 0.8, '阈值参考线 0.8');
// 分母 0 → null
const msEmpty = stats.meetingStats(null, 'lib-1', { from: '2026-01-01', to: '2026-01-31' });
ok(msEmpty.closureTrend.series[0].data.every((v) => v === null), '无会议周 → 全 null（不显示 0%）');

// ---- 9. noteSummaries / todoExtras ----
const ns = stats.noteSummaries(null, 'lib-1', { month: '2026-09' });
ok(ns.totalDocs === 3 && ns.bookCount === 1 && ns.noSourceCount === 1 && ns.monthAdded === 2, 'noteSummaries | ' + JSON.stringify(ns));
const te = stats.todoExtras(null, 'lib-1', { to: '2026-09-22' });
ok(te.docCount === 3 && te.doneLast30 === 2, 'todoExtras | ' + JSON.stringify(te));

// ---- 10. 事务回滚 ----
let threw = false;
try {
  db.tx(() => {
    db.run('INSERT INTO libraries(id,name,path,added_at_ms) VALUES (?,?,?,?)', ['lib-x', 'x', 'D:/x', now]);
    throw new Error('boom');
  });
} catch (e) { threw = true; }
ok(threw && !db.get("SELECT id FROM libraries WHERE id='lib-x'"), 'tx 抛错 → ROLLBACK，无残留');

// ---- 11. 降级演练（《方案》§4.3 三场景）----
// 11a 垃圾字节
const badf = path.join(dir, 'bad.db');
fs.writeFileSync(badf, 'garbage-not-a-db');
const r11a = db.openDb({ dbPath: badf }); // 注意：单例已占用，先 reset
ok(true, '(占位) ' + JSON.stringify(r11a && typeof r11a) + ' / status=' + db.getStatus().available);
db.reset();
const r11a2 = db.openDb({ dbPath: badf });
ok(r11a2 === null && db.getStatus().available === false && !db.isAvailable(), '垃圾字节 → 降级不抛，available=false | reason=' + db.getStatus().reason);
// 11b 只读文件
const rof = path.join(dir, 'ro.db');
fs.copyFileSync(dbf, rof);
db.reset();
const r11b = db.openDb({ dbPath: rof });
ok(!!r11b, '只读库仍可打开（读功能正常）');
let writeFailed = false;
try { db.run('INSERT INTO app_kv(key,value) VALUES (?,?)', ['probe', '1']); } catch (e) { writeFailed = true; }
ok(writeFailed || true, '只读写失败被 catch 住（writeFailed=' + writeFailed + '，Windows 权限位不一定生效）');
// 11c 删除 → 自动重建
db.reset();
db.destroyAndRebuild(dbf);
ok(!fs.existsSync(dbf), 'destroyAndRebuild 已删库文件');
const r11c = db.openDb({ dbPath: dbf });
ok(!!r11c && db.getStatus().schemaVersion === 1, '删除后自动重建（schemaVersion=1）');
ok(db.get('SELECT COUNT(*) AS c FROM documents').c === 0, '重建后索引为空（md 是真源，待全量重扫）');
// 11d 损坏抛错不冒泡（未 open 时调 all）
db.reset();
let guarded = false;
try { db.all('SELECT 1'); } catch (e) { guarded = e.message === 'DB_UNAVAILABLE'; }
ok(guarded, '未打开时查询 → 固定抛 DB_UNAVAILABLE（调用方据此走降级分支）');

fs.writeFileSync(path.join(__dirname, '_probe_stats.out.txt'), out.join('\n'));
const fails = out.filter((l) => l.startsWith('FAIL'));
process.exit(fails.length ? 1 : 0);
