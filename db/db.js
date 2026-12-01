'use strict';
/**
 * ============================================================================
 * v2.9 P1 —— SQLite 数据层「单点封装」
 * 依据：docs/v2.9/v2.9 SQLite 落地方案.md（下称《方案》）
 *   · 选型结论 @§1.7：node-sqlite3-wasm（纯 wasm / 0 依赖 / 自带文件 VFS /
 *     纯 Node 下可跑 → 不进 asarUnpack、不碰 electron-rebuild、smoke 体系续用）
 *   · 连接级 PRAGMA @§3.1 / §1.6
 *   · 迁移与回滚 @§3.4 / §4.4
 *   · 降级红线 @§4.3（「DB 是加速层，不是必经层」）
 *
 * 【设计红线，改这个文件前先读】
 *   1) 所有 DB 调用都不许把异常冒泡出本模块 —— 换引擎（备选 better-sqlite3）
 *      只改这一个文件（《方案》§1.7 收尾的承诺）。
 *   2) 只支持**位置参数**（`?`）。实测 node-sqlite3-wasm 0.8.5 的
 *      `{ name: value }` 命名绑定三种前缀（`:name` / `$name` / `@name`）**全部**抛
 *      `Unknown binding parameter`（`_probe_sqlite.js` 实测），故一律用数组参数。
 *   3) 不用 WAL（wasm VFS 对 xShmMap 支持有限）→ 默认回滚日志 + synchronous=FULL。
 *      `-wal` / `-shm` 副作用文件因此不会产生，便携版装配无需额外关注。
 *   4) 单连接、单进程：node-sqlite3-wasm 的 Database 不是线程安全的，
 *      本模块只允许 db.js 内部持有实例（main.js 一律经本模块的 all/get/run/tx）。
 * ============================================================================
 */

const fs = require('fs');
const path = require('path');

const MIGRATIONS_DIR = path.join(__dirname, 'migrations');

// ---------- 连接级 PRAGMA（《方案》§3.1 顶部四条，每次 open 后立即执行） ----------
const CONNECTION_PRAGMAS = [
  'PRAGMA journal_mode = DELETE;',   // 不用 WAL：wasm VFS 对 shared-memory 支持有限，且本应用单进程单连接
  'PRAGMA synchronous  = FULL;',     // 抗断电优先；本项目写入量极小，性能损失可忽略
  'PRAGMA foreign_keys = ON;',       // 级联删除依赖它，默认可能关闭，必须显式打开
  'PRAGMA busy_timeout = 4000;',     // 防偶发锁等待直接抛错
];

// ---------- 单例状态 ----------
let db = null;
let diagFn = null;
const status = {
  available: false,
  path: null,
  error: null,
  reason: '',        // 降级原因（DIAG 用，也给 stats:overview 的 meta 兜底）
  schemaVersion: 0,
  openedAtMs: 0,
  migrated: [],      // 本次 open 实际跑的迁移版本号
  degradedAtMs: 0,
};

function diag(msg) {
  try { if (typeof diagFn === 'function') diagFn('[db] ' + msg); } catch {}
}

/** 本地时区自然日 'YYYY-MM-DD'（与 main.js 的 diary 命名同口径，避免时区漂移） */
function localDayISO(d) {
  const t = d || new Date();
  const p2 = (n) => String(n).padStart(2, '0');
  return t.getFullYear() + '-' + p2(t.getMonth() + 1) + '-' + p2(t.getDate());
}

// ============================ 迁移 ============================

/** 扫描 db/migrations/*.sql，按文件名前导数字升序（0001_init.sql → 1） */
function listMigrations() {
  let names = [];
  try {
    names = fs.readdirSync(MIGRATIONS_DIR).filter((n) => /^\d+_.+\.sql$/i.test(n));
  } catch (err) {
    diag('迁移目录不可读: ' + err.message);
    return [];
  }
  return names
    .map((name) => ({ name, ver: Number(name.match(/^(\d+)_/)[1]) }))
    .filter((m) => Number.isFinite(m.ver) && m.ver > 0)
    .sort((a, b) => a.ver - b.ver);
}

/** 包一层事务执行单条迁移；失败 ROLLBACK 并抛出（交给上层降级） */
function applyMigration(d, mig, fromVer) {
  const sql = fs.readFileSync(path.join(MIGRATIONS_DIR, mig.name), 'utf-8');
  d.exec('BEGIN');
  try {
    d.exec(sql); // 多语句一次执行（emscripten sqlite3_exec 语义）
    // 双写：元表给人看 + PRAGMA user_version 给代码零查询判断（《方案》§3.0）
    d.run("UPDATE schema_meta SET value=? WHERE key='schema_version'", [String(mig.ver)]);
    d.exec('PRAGMA user_version = ' + mig.ver);
    d.exec('COMMIT');
    diag('迁移 ' + mig.name + ' 完成：' + fromVer + ' → ' + mig.ver);
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch {}
    throw new Error('迁移 ' + mig.name + ' 失败: ' + (err && err.message));
  }
}

function runMigrations(d, dbPath) {
  let cur = 0;
  try { cur = Number(d.get('PRAGMA user_version').user_version) || 0; } catch { cur = 0; }
  // 元表可读时以它为准做交叉核对（不一致只留痕，不阻断）
  try {
    const row = d.get("SELECT value FROM schema_meta WHERE key='schema_version'");
    if (row && Number(row.value) !== cur) {
      diag('schema_version 双写不一致：user_version=' + cur + ' meta=' + row.value + '（以 user_version 为准）');
    }
  } catch { /* 首次建库时表还不存在，属正常 */ }

  const pending = listMigrations().filter((m) => m.ver > cur);
  if (!pending.length) {
    status.schemaVersion = cur;
    return cur;
  }

  // 迁移前留退路（《方案》§4.4）：只有确实要动 schema 且文件已有内容时才备份
  try {
    if (cur > 0 && fs.existsSync(dbPath) && fs.statSync(dbPath).size > 0) {
      const bak = dbPath + '.v' + cur + '.bak';
      fs.copyFileSync(dbPath, bak);
      diag('迁移前备份：' + path.basename(bak));
    }
  } catch (err) {
    diag('迁移前备份失败（不阻断迁移）: ' + err.message);
  }

  for (const mig of pending) {
    applyMigration(d, mig, cur);
    cur = mig.ver;
    status.migrated.push(mig.ver);
  }
  status.schemaVersion = cur;
  return cur;
}

// ---------- 统计趋势起点（stats_epoch_day）：KV 的 key 与读取 SQL **只在此处定义一处** ----------
// 消费点有两个（ensureStatsEpoch 播种 / getStatsEpochDay 纯读），两者共用下面两个常量；
// 编排层（main.js）一律经 getStatsEpochDay()，不得再出现 app_kv 表名与 key 字面量。
const STATS_EPOCH_KEY = 'stats_epoch_day';
const SQL_SELECT_STATS_EPOCH = 'SELECT value FROM app_kv WHERE key = ?';

/**
 * 统计趋势起点（《方案》§3.5(3)）：建库完成时写一次，**只在缺失时写**。
 * 不是「首次使用应用」（应用早就在用，那时没有 DB），也不是「首个勾选动作」。
 * 注意：本函数语义是「确保存在（必要时播种）」，**不是纯读** —— 纯读取用 getStatsEpochDay()。
 */
function ensureStatsEpoch(d) {
  try {
    const row = d.get(SQL_SELECT_STATS_EPOCH, [STATS_EPOCH_KEY]);
    if (row && row.value) return row.value;
    const day = localDayISO();
    d.run('INSERT OR REPLACE INTO app_kv(key, value) VALUES (?, ?)', [STATS_EPOCH_KEY, day]);
    diag('stats_epoch_day 已播种 = ' + day);
    return day;
  } catch (err) {
    diag('stats_epoch_day 播种失败（不影响其它功能）: ' + err.message);
    return null;
  }
}

/**
 * 统计趋势起点 —— **纯读、无副作用**，与 ensureStatsEpoch 共用同一处 SQL（不散落第二份字面量）。
 * 供主进程编排层（main.js）取用，使「app_kv 表名 / key 字面量」只存在于本模块，
 * 未来表名或存储格式变更时只需改这里一处。
 * 降级红线（《方案》§4.3）：DB 不可用时返回 null，**绝不抛**（编排层原实现即 catch → null）。
 */
function getStatsEpochDay() {
  try {
    const row = requireDb().get(SQL_SELECT_STATS_EPOCH, [STATS_EPOCH_KEY]);
    return (row && row.value) || null;
  } catch {
    return null;
  }
}

/**
 * 通用 KV 读（app_kv）—— 与 stats_epoch_day 同表，但**表名 / SQL 仍只在本模块出现**，
 * 编排层只传 key。DB 不可用返回 null，绝不抛（与 getStatsEpochDay 同一条降级红线）。
 * v3.12.2（REQ-3103）引入：类型推导版本号用它在首启判「要不要强制全量重算」。
 */
const SQL_SELECT_KV = 'SELECT value FROM app_kv WHERE key = ?';
const SQL_UPSERT_KV = 'INSERT OR REPLACE INTO app_kv(key, value) VALUES (?, ?)';
function getKv(key) {
  try {
    const row = requireDb().get(SQL_SELECT_KV, [String(key)]);
    return (row && row.value) || null;
  } catch {
    return null;
  }
}
function setKv(key, value) {
  try {
    requireDb().run(SQL_UPSERT_KV, [String(key), String(value)]);
    return true;
  } catch {
    return false;
  }
}

// ============================ 打开 / 降级 ============================

function degrade(reason, err) {
  const msg = reason + (err ? (': ' + (err && err.message)) : '');
  status.available = false;
  status.error = err ? String((err && err.message) || err) : null;
  status.reason = msg;
  status.degradedAtMs = Date.now();
  db = null;
  diag('DB 不可用，进入无索引模式（降级） —— ' + msg);
  return null;
}

/**
 * 打开（或复用）索引库。
 *
 * @param {object} opts
 * @param {string}   opts.dbPath  glean.db 绝对路径（userData 下）
 * @param {function} [opts.diag]  诊断日志函数
 * @returns {object|null} Database 实例；任何失败都返回 null（**绝不抛**，见《方案》§4.3）
 */
function openDb(opts) {
  const o = opts || {};
  if (o.diag) diagFn = o.diag;
  const dbPath = o.dbPath;
  if (!dbPath) return degrade('未提供 dbPath');

  status.migrated = []; // 「本次 open 跑了哪些迁移」是调用级信息，每次进 openDb 先清空
  if (db) return db; // 已打开：单连接复用
  status.path = dbPath;

  let Database;
  try {
    ({ Database } = require('node-sqlite3-wasm'));
  } catch (err) {
    return degrade('node-sqlite3-wasm 加载失败（依赖缺失/asar 内容不完整）', err);
  }

  let d = null;
  try {
    try { fs.mkdirSync(path.dirname(dbPath), { recursive: true }); } catch {}
    d = new Database(dbPath);
  } catch (err) {
    return degrade('打开数据库失败（文件损坏或权限不足）', err);
  }

  try {
    for (const p of CONNECTION_PRAGMAS) d.exec(p);
  } catch (err) {
    try { d.close(); } catch {}
    // v2.9 加固：node-sqlite3-wasm 在 Windows 用 <dbPath>.lock 目录做进程间互斥，
    // 进程被强杀（任务管理器/会话回收）时锁目录残留 → 此后每次启动都 locked → 永久降级。
    // 默认单实例（requestSingleInstanceLock）下，能走到这里说明没有别的存活实例；
    // ★ v2.18 M10 起该前提**不再恒真**：settings.allowMultiInstance=true 时允许「不同库」多开
    //   （相同库由库级互斥登记拦下，不会有第二实例连同一个 dbPath）。
    // 仅当锁目录 mtime 距今超 30 秒（活实例建连在秒级完成）才判孤儿，清理后重试一次；
    // 刚创建的锁（≤30s）可能是 --allow-multi-instance 逃生下的真竞争 → 照旧降级，不冒险。
    const lockDir = dbPath + '.lock';
    try {
      const st = fs.statSync(lockDir);
      const ageMs = Date.now() - st.mtimeMs;
      if (st.isDirectory() && ageMs > 30 * 1000) {
        fs.rmSync(lockDir, { recursive: true, force: true });
        diag('发现孤儿锁目录（mtime ' + Math.round(ageMs / 1000) + 's 前），已清理并重试连接');
        d = new Database(dbPath);
        for (const p of CONNECTION_PRAGMAS) d.exec(p);
      } else {
        return degrade('连接级 PRAGMA 执行失败', err);
      }
    } catch (err2) {
      return degrade('连接级 PRAGMA 执行失败（孤儿锁清理后重试仍失败）', err2);
    }
  }

  // 启动自检（《方案》§4.3 第 1 条）：垃圾字节/截断文件在这里被拦下 → 降级而非崩溃
  try {
    const chk = d.get('PRAGMA integrity_check');
    const v = chk && chk.integrity_check;
    if (v !== 'ok') {
      try { d.close(); } catch {}
      return degrade('integrity_check 未通过（' + String(v) + '）');
    }
  } catch (err) {
    try { d.close(); } catch {}
    return degrade('integrity_check 抛错（大概率不是合法 SQLite 文件）', err);
  }

  try {
    d.exec('CREATE TABLE IF NOT EXISTS schema_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);');
    d.exec("INSERT OR IGNORE INTO schema_meta(key, value) VALUES ('schema_version', '0');");
    runMigrations(d, dbPath);
    ensureStatsEpoch(d);
  } catch (err) {
    try { d.close(); } catch {}
    return degrade('建表/迁移失败（已回滚，schema_version 不前进，下次启动重试）', err);
  }

  db = d;
  status.available = true;
  status.error = null;
  status.reason = '';
  status.openedAtMs = Date.now();
  diag('DB 已就绪 path=' + dbPath + ' schemaVersion=' + status.schemaVersion
    + (status.migrated.length ? ' 本次迁移=' + status.migrated.join(',') : ''));
  return db;
}

/** 关闭（应用退出 / 测试收尾用）。关不掉的异常也不冒泡。 */
function close() {
  try { if (db) db.close(); } catch (err) { diag('close 异常（忽略）: ' + err.message); }
  db = null;
  status.available = false;
  return true;
}

/** 应急「重建索引」：删库文件 + 清单例，下次 openDb 会全量重建（md 是真源，零数据丢失） */
function destroyAndRebuild(dbPath) {
  close();
  const p = dbPath || status.path;
  const removed = [];
  if (p) {
    for (const suffix of ['', '-wal', '-shm']) {
      const f = p + suffix;
      try {
        if (fs.existsSync(f)) { fs.rmSync(f, { force: true }); removed.push(path.basename(f)); }
      } catch (err) { diag('删库失败 ' + path.basename(f) + ': ' + err.message); }
    }
  }
  status.schemaVersion = 0;
  status.migrated = [];
  diag('已删库待重建：' + (removed.join(', ') || '(无文件)'));
  return removed;
}

// ============================ 查询门面 ============================

/** DB 不可用时统一抛这个固定串，调用方按它走降级分支（《方案》§4.3） */
const DB_UNAVAILABLE = 'DB_UNAVAILABLE';

function isAvailable() { return !!(db && status.available); }

function requireDb() {
  if (!db) throw new Error(DB_UNAVAILABLE);
  return db;
}

function all(sql, params) { return requireDb().all(sql, params === undefined ? [] : params); }
function get(sql, params) { return requireDb().get(sql, params === undefined ? [] : params); }
function run(sql, params) { return requireDb().run(sql, params === undefined ? [] : params); }
function exec(sql) { return requireDb().exec(sql); }

/**
 * 事务包装：fn 内用本模块的 all/get/run；抛错即 ROLLBACK 并向上抛（调用方决定降级）。
 * 嵌套调用直接加入外层事务（不使用 savepoint —— 本项目写入模型简单，够用且少一层坑）。
 */
function tx(fn) {
  const d = requireDb();
  if (d.inTransaction) return fn();
  d.exec('BEGIN');
  try {
    const out = fn();
    d.exec('COMMIT');
    return out;
  } catch (err) {
    try { d.exec('ROLLBACK'); } catch {}
    throw err;
  }
}

function integrityCheck() {
  try {
    const r = requireDb().get('PRAGMA integrity_check');
    return { ok: r && r.integrity_check === 'ok', value: r && r.integrity_check };
  } catch (err) {
    return { ok: false, value: null, error: String(err && err.message) };
  }
}

/** 只读状态快照（给 diag / stats:overview 的 meta / _check_v29 断言用） */
function getStatus() {
  return {
    available: status.available,
    path: status.path,
    error: status.error,
    reason: status.reason,
    schemaVersion: status.schemaVersion,
    openedAtMs: status.openedAtMs,
    migrated: status.migrated.slice(),
  };
}

/** 仅供测试：清空单例（不碰磁盘文件） */
function reset() {
  try { if (db) db.close(); } catch {}
  db = null;
  status.available = false;
  status.error = null;
  status.reason = '';
  status.schemaVersion = 0;
  status.migrated = [];
}

module.exports = {
  MIGRATIONS_DIR,
  DB_UNAVAILABLE,
  CONNECTION_PRAGMAS,
  localDayISO,
  ensureStatsEpoch,
  getStatsEpochDay,
  getKv,
  setKv,
  openDb,
  close,
  destroyAndRebuild,
  isAvailable,
  getStatus,
  all,
  get,
  run,
  exec,
  tx,
  integrityCheck,
  listMigrations,
  reset,
};
