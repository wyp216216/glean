// 临时探针：验证 node-sqlite3-wasm 在纯 Node 下的能力（P1 前置体检）
// 不参与交付，验证完即删。
const fs = require('fs');
const os = require('os');
const path = require('path');
const out = [];
function log(s) { out.push(String(s)); }

let Database, SQLite3Error;
try {
  ({ Database } = require('node-sqlite3-wasm'));
  SQLite3Error = require('node-sqlite3-wasm').SQLite3Error;
  log('require ok. Database=' + typeof Database + ' SQLite3Error=' + typeof SQLite3Error);
} catch (e) {
  log('require FAIL ' + e.message);
  fs.writeFileSync(path.join(__dirname, '_probe_sqlite.out.txt'), out.join('\n'));
  process.exit(1);
}

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-sqlite-'));
const dbf = path.join(dir, 'glean.db');
try {
  const db = new Database(dbf);
  log('open ok. isOpen=' + db.isOpen + ' inTransaction=' + db.inTransaction);

  // PRAGMA（连接级）
  db.exec('PRAGMA journal_mode = DELETE;');
  db.exec('PRAGMA synchronous  = FULL;');
  db.exec('PRAGMA foreign_keys = ON;');
  db.exec('PRAGMA busy_timeout = 4000;');
  const jm = db.get('PRAGMA journal_mode');
  const fk = db.get('PRAGMA foreign_keys');
  const bt = db.get('PRAGMA busy_timeout');
  const sv = db.get('PRAGMA user_version');
  log('PRAGMA journal_mode=' + JSON.stringify(jm) + ' foreign_keys=' + JSON.stringify(fk) + ' busy_timeout=' + JSON.stringify(bt) + ' user_version=' + JSON.stringify(sv));

  // 建表 + 索引（照抄方案 §3.1 的关键片段做能力验证）
  db.exec('CREATE TABLE IF NOT EXISTS libraries(id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL, added_at_ms INTEGER NOT NULL, last_scan_ms INTEGER, UNIQUE(path));');
  db.exec('CREATE TABLE IF NOT EXISTS documents(id INTEGER PRIMARY KEY AUTOINCREMENT, library_id TEXT NOT NULL REFERENCES libraries(id) ON DELETE CASCADE, rel TEXT NOT NULL, title TEXT NOT NULL, doc_date TEXT, word_count INTEGER NOT NULL DEFAULT 0, size_bytes INTEGER NOT NULL DEFAULT 0, mtime_ms INTEGER NOT NULL DEFAULT 0, UNIQUE(library_id, rel));');
  db.exec('CREATE INDEX IF NOT EXISTS idx_doc_lib_date ON documents(library_id, doc_date DESC);');
  log('create table/index ok');

  // 事务 + 批量 upsert + 级联删除
  db.exec('BEGIN');
  db.run('INSERT INTO libraries(id,name,path,added_at_ms,last_scan_ms) VALUES (?,?,?,?,NULL)', ['lib-1', '默认库', 'D:/x', Date.now()]);
  const st = db.prepare('INSERT INTO documents(library_id,rel,title,doc_date,word_count) VALUES (?,?,?,?,?)');
  for (let i = 0; i < 3; i++) st.run(['lib-1', 'a/doc' + i + '.md', '标题' + i, '2026-09-0' + (i + 1), 100 * (i + 1)]);
  st.finalize();
  db.exec('COMMIT');
  log('tx insert ok. all=' + JSON.stringify(db.all('SELECT rel,word_count FROM documents ORDER BY id')));

  // 聚合 + GROUP BY + 排序
  log('agg=' + JSON.stringify(db.all("SELECT doc_date, SUM(word_count) w, COUNT(*) c FROM documents GROUP BY doc_date ORDER BY doc_date DESC")));

  // RunResult（lastInsertRowid 类型）
  const r = db.run('INSERT INTO libraries(id,name,path,added_at_ms) VALUES (?,?,?,?)', ['lib-2', '二库', 'D:/y', Date.now()]);
  log('run result=' + JSON.stringify(r) + ' typeof lastInsertRowid=' + typeof r.lastInsertRowid);

  // 级联删除
  db.run('DELETE FROM libraries WHERE id=?', ['lib-1']);
  log('after cascade delete docs count=' + db.all('SELECT COUNT(*) c FROM documents')[0].c);

  // 命名参数绑定（三种前缀都试，探明本库支持哪种）
  for (const pfx of [':', '$', '@']) {
    try {
      const nb = db.get('SELECT COUNT(*) c FROM documents WHERE library_id=' + pfx + 'lib', { lib: 'lib-2' });
      log('named bind ' + pfx + ' -> ' + JSON.stringify(nb));
    } catch (e) { log('named bind ' + pfx + ' ERR: ' + e.message.slice(0, 70)); }
  }

  // expand 选项
  log('expand=' + JSON.stringify(db.get('SELECT 1 AS a', [], { expand: true })));

  // 整数/bigint/boolean/null 绑定
  db.exec('CREATE TABLE IF NOT EXISTS t(v)');
  db.run('INSERT INTO t(v) VALUES (?)', [true]);
  db.run('INSERT INTO t(v) VALUES (?)', [null]);
  db.run('INSERT INTO t(v) VALUES (?)', [1n]);
  db.run('INSERT INTO t(v) VALUES (?)', ['str']);
  log('mixed bind=' + JSON.stringify(db.all('SELECT v, typeof(v) ty FROM t')));

  // 事务内错误 → 回滚
  try {
    db.exec('BEGIN');
    db.run('INSERT INTO t(v) VALUES (?)', ['will-rollback']);
    db.exec('ROLLBACK');
    log('manual rollback ok');
  } catch (e) { log('rollback ERR ' + e.message); }
  log('t count after rollback=' + db.all('SELECT COUNT(*) c FROM t')[0].c);

  // 错误类型
  try { db.exec('SELCT bad syntax'); } catch (e) { log('syntax err: ' + e.constructor.name + ' / ' + e.message.slice(0, 80)); }
  try { db.exec('INSERT INTO t(v) VALUES (1)'); db.exec('INSERT INTO t(v) VALUES (1)'); db.exec('CREATE TABLE t2(v UNIQUE)'); db.run('INSERT INTO t2(v) VALUES (1)'); db.run('INSERT INTO t2(v) VALUES (1)'); } catch (e) { log('constraint err: ' + e.constructor.name + ' / ' + e.message.slice(0, 80)); }

  // PRAGMA integrity_check
  log('integrity=' + JSON.stringify(db.get('PRAGMA integrity_check')));

  // 关闭 + 重开（落到磁盘了没）
  db.close();
  log('closed. isOpen=' + db.isOpen);
  const sz = fs.statSync(dbf).size;
  log('file size on disk=' + sz);
  const db2 = new Database(dbf);
  log('reopen ok. t count=' + db2.all('SELECT COUNT(*) c FROM t')[0].c + ' user_version=' + JSON.stringify(db2.get('PRAGMA user_version')));
  db2.close();

  // fileMustExist / readOnly
  try { new Database(path.join(dir, 'nope.db'), { fileMustExist: true }); log('fileMustExist NOT enforced!'); } catch (e) { log('fileMustExist enforced: ' + e.message.slice(0, 60)); }

  // 垃圾字节 → 打开/读取应报错
  const badf = path.join(dir, 'bad.db');
  fs.writeFileSync(badf, 'garbage-not-a-db');
  try { const bd = new Database(badf); const rr = bd.get('PRAGMA integrity_check'); log('garbage open ok, integrity=' + JSON.stringify(rr)); bd.close(); } catch (e) { log('garbage open err: ' + e.constructor.name + ' / ' + e.message.slice(0, 90)); }

  // wasm 路径
  log('resolved wasm path=' + require.resolve('node-sqlite3-wasm'));
  const wasmP = path.join(path.dirname(require.resolve('node-sqlite3-wasm')), 'node-sqlite3-wasm.wasm');
  log('wasm exists=' + fs.existsSync(wasmP) + ' size=' + fs.statSync(wasmP).size);
} catch (e) {
  log('FATAL ' + e.stack);
}
fs.writeFileSync(path.join(__dirname, '_probe_sqlite.out.txt'), out.join('\n'));
process.exit(0);
