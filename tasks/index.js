'use strict';
// tasks/index.js —— v3.3 批次二（V3.2 遗留 #15）：任务工作台的**数据层单点**
//
// 【拍板】2026-10-21 若云老师：**任务完全独立存 SQLite，不碰 md**。
//   老库 md 里的 `- [ ]` 不迁移、不进本表、不在工作台展示（规格「已拍板」节）。
//
// 定位：与 cards / novel / office 同范式 —— **IO 单点模块**，渲染层零 fs、零 sqlite。
//   6 条通道全在本模块内 `register`，故 main.js 的 `ipcMain.handle` 计数保持 33。
//
//   tasks:list   { libraryId, scope:'day'|'week'|'month'|'year'|'all', anchor:'YYYY-MM-DD', state? }
//                → { items:[…], counts:{open,done} }        （时间窗由 scope+anchor 决定；all 忽略 anchor）
//   tasks:save   { libraryId, id?, title, note?, dueDate?, dueTime?, planAtMs?, recurrence?, priority?, tags? }
//                → { id }                                    （id 缺省 = 新建；写 updated_at_ms）
//   tasks:remove { libraryId, id }                            → { removed:1 }   （硬删，规格未要求软删）
//   tasks:toggle { libraryId, id, done }                      → { id, state, doneAtMs }
//   tasks:defer  { libraryId, id, days }                      → { id, dueDate }  （V3.5 #7：延期 ±N 天，主进程算日期）
//   tasks:stats  { libraryId, from:'YYYY-MM-DD', to:'YYYY-MM-DD' }
//                → { byDay:[…], byPriority:[…], rate, streak, overdue }  （全 SQL 聚合，渲染层只画）
//
// ★★ 三条不可越的线：
//   ① **只支持位置参数 `?`**。实测 node-sqlite3-wasm 0.8.5 的命名绑定（`:name` / `$name` /
//      `@name`）三种前缀**配对象参数时**才抛 `Unknown binding parameter`（db/db.js 头注释
//      红线 2；实测 :name 配**数组**会按位置绑定且结果正确，故「位置参数」是团队口径、
//      与 db.js/cards 模块保持一致，非引擎硬约束），
//      故本模块一律数组参数 —— 门禁 F 段真跑 5 条通道，命名绑定会当场 throw。
//   ② **聚合只在 SQL 里做**。byDay / byPriority / rate / overdue 全用 `GROUP BY` / `CASE WHEN`
//      算完再回，渲染层不许自己遍历算（规格 §2.2 表格最后一行）。streak 是「连续段」语义，
//      SQL 聚不出来，由本模块在主进程侧从 byDay 结果推（仍不进渲染层）。
//   ③ **不 require('electron')、不 require('fs')**。sqlite 句柄由 ctx 注入（`ctx.db`）——
//      无头可跑、门禁能真跑、打包后也不会因为漏 build.files 里的 tasks 白名单项而静默降级。
//      ★ 注释里**刻意不写**那个 glob 通配原文（目录名 + 斜杠 + 星号）：它拼出来正好是块注释
//        起始符，各门禁的 stripJs 会把本文件下半段（含 const E 错误码表）当注释整段剥掉，
//        表现是「明明有的字符串，剥注释后 indexOf 返回 -1」。2026-10-21 实测踩过。
//
// 【tx 的使用判据（v3.5 起有两处达标）】
//   一次操作里出现 ≥2 条写语句就必须用 `ctx.db.tx(fn)`
//   （db/db.js:329，抛错自动 ROLLBACK）—— 目前两处：save（更新 state 时改任务 + 快照）、
//   toggle（完成任务 + 快照，V3.5 #6）。例如 B1-3 若实现「完成任务 + 生成下一次重复实例」

const E = {
  PARAM: 400,
  NO_DB: 503,
  NOT_FOUND: 404,
  UNKNOWN: 599,
};

// 时间窗四档 + 全部（规格 §2.2：scope 只有这五个值，非法值按 day 兜底并留痕在代码里）
const SCOPES = ['day', 'week', 'month', 'year', 'all'];
// V3.5 #6：状态补第三态 cancelled（取消 ≠ 完成 ≠ 待办）。
//   全模块口径：**凡「未完成」语义的判定一律用 state = 'open'**（不再写 state <> 'done'），
//   否则取消的任务会被当成逾期 / 长期未动 / 待办堆积算进威胁格 —— 用户明明取消了还挨骂。
const STATES = ['open', 'done', 'cancelled'];

// ---------- 本地时区自然日工具（不引依赖、不用 Date.toISOString —— 那是 UTC，会跨时区漂一天） ----------
function pad2(n) { return String(n).padStart(2, '0'); }
function dayOf(d) { return d.getFullYear() + '-' + pad2(d.getMonth() + 1) + '-' + pad2(d.getDate()); }
function parseDay(s) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s == null ? '' : s).trim());
  if (!m) return null;
  const y = Number(m[1]);
  const mo = Number(m[2]);
  const da = Number(m[3]);
  const d = new Date(y, mo - 1, da);
  // 回读校验：Date 会把溢出的月/日悄悄进位（2026-13-40 → 2027-02-09）。
  //   只查格式会把「2026-13-40」当成合法到期日写库，用户看到的是个他从未输入过的日期。
  if (d.getFullYear() !== y || d.getMonth() !== mo - 1 || d.getDate() !== da) return null;
  return Number.isFinite(d.getTime()) ? d : null;
}
function addDays(d, n) {
  const x = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  x.setDate(x.getDate() + n);
  return x;
}
function normScope(v) {
  const s = String(v == null ? '' : v).trim();
  return SCOPES.indexOf(s) >= 0 ? s : 'day';
}
function normAnchor(v) {
  const d = parseDay(v);
  return d ? dayOf(d) : dayOf(new Date());
}
/** scope + anchor → 闭区间 [from, to]（'YYYY-MM-DD'）；all 返回 null（不限时间窗） */
function windowOf(scope, anchorDay) {
  const d = parseDay(anchorDay) || new Date();
  if (scope === 'all') return null;
  if (scope === 'day') { const s = dayOf(d); return { from: s, to: s }; }
  if (scope === 'week') {
    // 周一起算（中文语境「本周」）；getDay(): 周日=0 → 换算成「距周一几天」
    const dow = (d.getDay() + 6) % 7;
    const from = addDays(d, -dow);
    return { from: dayOf(from), to: dayOf(addDays(from, 6)) };
  }
  if (scope === 'month') {
    return { from: dayOf(new Date(d.getFullYear(), d.getMonth(), 1)),
      to: dayOf(new Date(d.getFullYear(), d.getMonth() + 1, 0)) };
  }
  // year
  return { from: d.getFullYear() + '-01-01', to: d.getFullYear() + '-12-31' };
}

// ---------- 入参归一（坏值一律返回 false 作为「参数非法」哨兵，不静默吞成空值） ----------
function normDueDate(v) {
  if (v == null || v === '') return null;
  const d = parseDay(v);
  return d ? dayOf(d) : false;
}
function normDueTime(v) {
  if (v == null || v === '') return null;
  const m = /^(\d{1,2}):(\d{2})$/.exec(String(v).trim());
  if (!m) return false;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (h > 23 || mi > 59) return false;
  return pad2(h) + ':' + pad2(mi);
}
function normPlanAt(v) {
  // ★ 只认 number（2026-10-21 审查 S3）：`true` 经 Number() 会变成 1 → 1970-01-01 00:00:00.001，
  //   渲染层就显示一条「1970 年的定时计划」。字符串数字同样不收（调用方该给 number）。
  if (typeof v !== 'number' || !Number.isFinite(v) || v <= 0) return null;
  return Math.round(v);
}
function normPriority(v) {
  // ★ 省略 / null / 空串一律回落到默认档 1（审查 S3：`null` 经 Number() 是 0，会被当成「低」，
  //   与「不传就用默认 1」自相矛盾 —— 同一个语义两种落库值，统计出来的分布是假的）。
  if (v == null || v === '') return 1;
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0, Math.min(3, Math.round(n)));
}
/** source 白名单（审查 S1）：只允许 manual / import，其它值一律回落 manual，绝不原样入库 */
const SOURCES = ['manual', 'import'];
function normSource(v) {
  const s = String(v == null ? '' : v).trim();
  return SOURCES.indexOf(s) >= 0 ? s : 'manual';
}
function normTags(v) {
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean).join(',');
  return String(v == null ? '' : v).split(/[、,，;；]+/).map((x) => x.trim()).filter(Boolean).join(',');
}
/** recurrence 存 JSON 文本；对象 → 序列化，字符串 → 必须是合法 JSON；坏值返回 false */
function normRecurrence(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'string') {
    const s = v.trim();
    if (!s) return null;
    try { JSON.parse(s); return s; } catch (_) { return false; }
  }
  try { return JSON.stringify(v); } catch (_) { return false; }
}
function parseJson(s) {
  if (s == null || s === '') return null;
  try { return JSON.parse(String(s)); } catch (_) { return null; }
}

// ---------- V3.5 #6：每日快照（DailySnapshot { date, total, done }） ----------
//   需求原文「每次勾选完成落一条快照」。实现按 (library_id, day) **upsert 当天全量计数**：
//   同一天勾了又取消再勾，保留的是「当天该时刻」的最新形态，趋势图不会重复累加。
//   ★ total / done 都不含 cancelled（取消既不是待办也不是完成，进了快照趋势就是假的）。
//   ★ 调用方必须在 tx 里调（toggle = 改任务 + 写快照 ≥2 条写语句，db.js 红线）。
function snapshotToday(db, libId, diag) {
  const day = dayOf(new Date());
  const row = db.get(
    "SELECT COUNT(*) AS total, SUM(CASE WHEN state = 'done' THEN 1 ELSE 0 END) AS done "
    + "FROM tasks WHERE library_id = ? AND state <> 'cancelled'", [libId]) || {};
  db.run(
    'INSERT INTO task_daily_snapshots(library_id, day, total, done) VALUES(?,?,?,?) '
    + 'ON CONFLICT(library_id, day) DO UPDATE SET total = excluded.total, done = excluded.done',
    [libId, day, Number(row.total) || 0, Number(row.done) || 0]);
  if (diag) diag('任务快照落库 ' + libId + ' ' + day + ' total=' + (Number(row.total) || 0) + ' done=' + (Number(row.done) || 0));
}

// 行 → 对外任务对象（DB 列名与 UI 字段名解耦：改表结构不影响渲染层）
function rowToTask(r) {
  if (!r) return null;
  return {
    id: r.id,
    libraryId: r.library_id,
    title: r.title,
    note: r.note == null ? '' : r.note,
    // V3.5 计划批修正：三态原样透传（此前折叠成 done/open，cancelled 传到渲染层就丢，
    //   列表取消态样式与日历逾期口径全被打破 —— 取消的任务不该被算成「未完成逾期」）
    state: r.state === 'done' ? 'done' : (r.state === 'cancelled' ? 'cancelled' : 'open'),
    dueDate: r.due_date || '',
    dueTime: r.due_time || '',
    planAtMs: r.plan_at_ms == null ? null : Number(r.plan_at_ms),
    recurrence: parseJson(r.recurrence),
    priority: Number(r.priority) || 0,
    tags: r.tags ? String(r.tags).split(',').filter(Boolean) : [],
    source: r.source || 'manual',
    // V3.5 #6：来源文档（库内 rel，渲染层「跳转原文档」用）+ 指派人（空串 = 未指派）
    sourceDocId: r.source_doc_id == null ? '' : String(r.source_doc_id),
    milestoneId: r.milestone_id == null ? null : Number(r.milestone_id),
    assignee: r.assignee == null ? '' : String(r.assignee),
    createdAtMs: Number(r.created_at_ms) || 0,
    updatedAtMs: Number(r.updated_at_ms) || 0,
    doneAtMs: r.done_at_ms == null ? null : Number(r.done_at_ms),
  };
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag('[tasks] ' + msg); } catch (_) { } };
  const ok = (data) => ({ ok: true, code: 0, message: '成功', data: data === undefined ? null : data });
  const fail = (code, message, data) => ({ ok: false, code: code, message: message || '失败', data: data === undefined ? null : data });
  const guard = async (fn) => {
    try { return await fn(); } catch (e) {
      if (e && typeof e.code === 'number') return fail(e.code, String(e.message || '失败'));
      return fail(E.UNKNOWN, String((e && e.message) || e));
    }
  };
  // ctx.db 由 main.js 注入（= db/db.js 的薄封装：all/get/run/tx/isAvailable）。
  //   ★ 拿不到就明确报 503，**不静默降级成空数组** —— 空数组会让 UI 显示「一个任务都没有」，
  //     用户会以为任务丢了（与 cards 的 dbOf 同一口径，理由见 cards/index.js:105-107）。
  const dbOf = () => {
    const d = ctx && ctx.db;
    if (!d || typeof d.get !== 'function' || typeof d.all !== 'function' || typeof d.run !== 'function') return null;
    if (typeof d.isAvailable === 'function' && !d.isAvailable()) return null;
    return d;
  };
  const libIdOf = (v) => {
    if (typeof v === 'string' && v) return v;
    const lib = ctx.activeLib && ctx.activeLib();
    return (lib && lib.id) || '';
  };

  // ---- list：时间窗 + 状态筛选 + 同窗口计数（计数不受 state 筛选影响，UI 顶部要同时显示两档）----
  ipcMain.handle('tasks:list', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const scope = normScope(a && a.scope);
    const anchor = normAnchor(a && a.anchor);
    const st = STATES.indexOf(String((a && a.state) || '')) >= 0 ? String(a.state) : '';
    const win = windowOf(scope, anchor);
    // V3.5 #10：排序口径二选一（due=截止时间主序[默认，原行为] / priority=优先级高者先）；
    //   #13：source（来源文档 rel）筛选——口径在主进程，渲染层不自己 filter。
    const sort = String((a && a.sort) || '') === 'priority' ? 'priority' : 'due';
    const source = String((a && a.source) == null ? '' : a.source).trim().slice(0, 512);

    const where = ['library_id = ?'];
    const args = [libId];
    if (source) { where.push('source_doc_id = ?'); args.push(source); }
    if (win) {
      // 无 due_date 的任务不属于任何自然日档（只在 scope='all' 里出现）
      where.push('due_date IS NOT NULL', 'due_date >= ?', 'due_date <= ?');
      args.push(win.from, win.to);
    }
    const whereSql = where.join(' AND ');
    // 排序口径（日档主序）：到期日 → 到期时刻（未定时排当日末尾）→ 优先级高者先 → 建得早者先
    // #10 排序切换：priority 档 = 优先级主序（高者先）→ 截止日次序；due 档保持原口径
    const orderSql = sort === 'priority'
      ? ' ORDER BY priority DESC, (due_date IS NULL), due_date, (due_time IS NULL), due_time, created_at_ms'
      : ' ORDER BY (due_date IS NULL), due_date, (due_time IS NULL), due_time, priority DESC, created_at_ms';
    const rows = db.all(
      'SELECT * FROM tasks WHERE ' + whereSql + (st ? ' AND state = ?' : '') + orderSql,
      st ? args.concat([st]) : args);
    // V3.5 #6：计数口径三分 —— open 只认 state='open'（cancelled 不再混进「未完成」，
    //   否则取消的任务永远挂在「2 未完成」里，用户取消了也清不掉）。
    const agg = db.get(
      "SELECT SUM(CASE WHEN state = 'done' THEN 1 ELSE 0 END) AS done, "
      + "SUM(CASE WHEN state = 'open' THEN 1 ELSE 0 END) AS open, "
      + "SUM(CASE WHEN state = 'cancelled' THEN 1 ELSE 0 END) AS cancelled "
      + 'FROM tasks WHERE ' + whereSql, args) || {};
    return ok({
      items: rows.map(rowToTask),
      counts: { open: Number(agg.open) || 0, done: Number(agg.done) || 0 },
      // V3.5 #13：来源文档 facets（全库 DISTINCT，**不受本请求 source 筛选影响**——
      //   否则筛上某文档后下拉里只剩它自己，再也筛不回来）。渲染层只画不查库。
      sources: db.all(
        "SELECT DISTINCT source_doc_id FROM tasks WHERE library_id = ? "
        + "AND source_doc_id IS NOT NULL AND source_doc_id <> '' ORDER BY source_doc_id", [libId])
        .map((r) => String(r.source_doc_id)),
    });
  }));

  // ---- save：id 缺省 = 新建 ----
  ipcMain.handle('tasks:save', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const title = String((a && a.title) == null ? '' : a.title).trim();
    if (!title) return fail(E.PARAM, '任务标题不能为空');
    const dueDate = normDueDate(a && a.dueDate);
    if (dueDate === false) return fail(E.PARAM, 'dueDate 必须是 YYYY-MM-DD');
    const dueTime = normDueTime(a && a.dueTime);
    if (dueTime === false) return fail(E.PARAM, 'dueTime 必须是 HH:MM');
    const recurrence = normRecurrence(a && a.recurrence);
    if (recurrence === false) return fail(E.PARAM, 'recurrence 必须是合法 JSON');
    const note = String((a && a.note) == null ? '' : a.note);
    const priority = normPriority(a && a.priority);
    const tags = normTags(a && a.tags);
    const planAtMs = normPlanAt(a && a.planAtMs);
    // V3.5 #6：可选 state（详情抽屉 / 后续 AI 导入用取消态）。给非法值直接报参数错，
    //   不静默改写 —— 「传了 'cancel' 想取消却被存成 open」比报错更伤。
    let saveState = null;
    if (a && a.state != null && a.state !== '') {
      if (STATES.indexOf(String(a.state)) < 0) return fail(E.PARAM, 'state 必须是 open / done / cancelled');
      saveState = String(a.state);
    }
    // V3.5 #6：来源文档 / 指派人。sourceDocId 约定存**库内相对路径 rel**（渲染层 openFile(rel) 直达）；
    //   空串/缺省 = 清空。截断到 512 字符防脏数据（路径不该那么长，超了说明调用方拼错了）。
    const sourceDocId = String((a && a.sourceDocId) == null ? '' : a.sourceDocId).trim().slice(0, 512);
    const assignee = String((a && a.assignee) == null ? '' : a.assignee).trim().slice(0, 64);
    // V3.5 #12：里程碑挂靠（null/undefined 语义区分：undefined=不改，null=摘下）
    let milestoneId;
    if (a && a.milestoneId !== undefined) {
      if (a.milestoneId == null) milestoneId = null;
      else {
        milestoneId = Number(a.milestoneId);
        if (!Number.isFinite(milestoneId)) return fail(E.PARAM, 'milestoneId 必须是数字');
        const m = db.get('SELECT id FROM milestones WHERE id = ? AND library_id = ?', [milestoneId, libId]);
        if (!m) return fail(E.NOT_FOUND, '里程碑不存在');
      }
    }
    const now = Date.now();
    const id = Number(a && a.id) || 0;

    if (id) {
      const cur = db.get('SELECT id, state, done_at_ms, milestone_id FROM tasks WHERE id = ? AND library_id = ?', [id, libId]);
      if (!cur) return fail(E.NOT_FOUND, '任务不存在');
      // state 语义与 toggle 对齐：改成 done 落完成时刻；改成 open / cancelled 清掉
      //   （「取消的任务还挂着完成时刻」会让按期完成数虚增）。不给 state = 维持原状。
      //   ★ 本来就是 done 的任务再被编辑（改标题/备注…）**不得重写完成时刻** ——
      //     否则改一次备注，「按期完成」就被改成「今天才完成」，亮点数据被悄悄污染。
      const nextState = saveState || String(cur.state || 'open');
      const prevDoneAt = cur.done_at_ms == null ? null : Number(cur.done_at_ms);
      const nextDoneAt = nextState === 'done'
        ? (nextState === String(cur.state) ? (prevDoneAt || now) : now)
        : null;
      db.tx(() => {
        db.run(
          'UPDATE tasks SET title=?, note=?, due_date=?, due_time=?, plan_at_ms=?, recurrence=?, '
          + 'priority=?, tags=?, source_doc_id=?, assignee=?, state=?, done_at_ms=?, updated_at_ms=?, '
          + 'milestone_id=? WHERE id=? AND library_id=?',
          [title, note, dueDate, dueTime, planAtMs, recurrence, priority, tags,
            sourceDocId, assignee, nextState, nextDoneAt, now,
            milestoneId === undefined ? (cur.milestone_id == null ? null : Number(cur.milestone_id)) : milestoneId,
            id, libId]);
        if (nextState !== String(cur.state)) snapshotToday(db, libId, diag); // 状态动了 → 当天快照跟一次
      });
    diag('更新任务 id=' + id + ' title=' + title);
    scheduleReminders(); // v3.4 REQ#6：计划时间可能被改 → 重排提醒
    return ok({ id: id });
    }
    db.run(
      'INSERT INTO tasks(library_id, title, note, state, due_date, due_time, plan_at_ms, recurrence, '
      + 'priority, tags, source, source_doc_id, assignee, milestone_id, created_at_ms, updated_at_ms) '
      + 'VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      [libId, title, note, saveState || 'open', dueDate, dueTime, planAtMs, recurrence, priority, tags,
        normSource(a && a.source), sourceDocId || null, assignee || null,
        milestoneId === undefined ? null : milestoneId, now, now]);
    const nid = db.get('SELECT last_insert_rowid() AS id');
    const newId = nid ? Number(nid.id) : 0;
    diag('新建任务 id=' + newId + ' title=' + title);
    scheduleReminders(); // v3.4 REQ#6：新任务可能带计划时间 → 重排提醒
    return ok({ id: newId });
  }));

  // ---- remove：硬删（任务不是正文，删了不留幽灵行；规格未要求回收站）----
  ipcMain.handle('tasks:remove', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    const id = Number(a && a.id);
    if (!libId || !id) return fail(E.PARAM, '缺少参数（libraryId / id）');
    const row = db.get('SELECT id, title FROM tasks WHERE id = ? AND library_id = ?', [id, libId]);
    if (!row) return fail(E.NOT_FOUND, '任务不存在');
    db.run('DELETE FROM tasks WHERE id = ? AND library_id = ?', [id, libId]);
    diag('删除任务 id=' + id + '（硬删）');
    scheduleReminders(); // v3.4 REQ#6：清掉已删任务的在途提醒
    return ok({ removed: 1 });
  }));

  // ---- toggle：完成 / 恢复（done_at_ms 同步；恢复必须清空，否则「已完成时刻」漂在未完成任务上）----
  ipcMain.handle('tasks:toggle', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    const id = Number(a && a.id);
    if (!libId || !id) return fail(E.PARAM, '缺少参数（libraryId / id）');
    // ★ 审查 S2：done 必须是真 boolean。原先 `!!a.done` 会把「漏传 / 传字符串 'false'」静默当成
    //   「置为未完成」—— 一次网络式重放或上层拼错字段，用户的任务就被悄悄打回未完成，且没有任何报错。
    const done = a && a.done;
    if (typeof done !== 'boolean') return fail(E.PARAM, '缺少参数（done 必须是 true / false）');
    const row = db.get('SELECT id FROM tasks WHERE id = ? AND library_id = ?', [id, libId]);
    if (!row) return fail(E.NOT_FOUND, '任务不存在');
    const now = Date.now();
    const state = done ? 'done' : 'open';
    const doneAtMs = done ? now : null;
    // V3.5 #6：勾选完成 = 改任务 + 落当天快照，两条写语句 → 必须包 tx（db.js 红线：
    //   快照写失败而任务改成功，趋势图就和列表对不上账）。
    db.tx(() => {
      db.run('UPDATE tasks SET state=?, done_at_ms=?, updated_at_ms=? WHERE id = ? AND library_id = ?',
        [state, doneAtMs, now, id, libId]);
      snapshotToday(db, libId, diag);
    });
    scheduleReminders(); // v3.4 REQ#6：完成任务 → 清其提醒；恢复 → 补排
    return ok({ id: id, state: state, doneAtMs: doneAtMs });
  }));

  // ---- defer：延期 N 天（V3.5 #7 卡片快捷操作：+1 天 / +7 天）----
  //   日期加法在**主进程**做（渲染层不重复实现日历逻辑，与 windowOf 同纪律）；
  //   无到期日的任务从「今天」起算（+1 天 = 明天），否则没有锚点可延。
  ipcMain.handle('tasks:defer', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    const id = Number(a && a.id);
    const days = Math.round(Number(a && a.days));
    if (!libId || !id) return fail(E.PARAM, '缺少参数（libraryId / id）');
    if (!Number.isFinite(days) || days === 0 || Math.abs(days) > 3650) return fail(E.PARAM, 'days 必须是非零整数（±3650 内）');
    const row = db.get('SELECT id, due_date FROM tasks WHERE id = ? AND library_id = ?', [id, libId]);
    if (!row) return fail(E.NOT_FOUND, '任务不存在');
    const base = parseDay(row.due_date) || parseDay(dayOf(new Date()));
    const next = dayOf(addDays(base, days));
    db.run('UPDATE tasks SET due_date=?, updated_at_ms=? WHERE id = ? AND library_id = ?',
      [next, Date.now(), id, libId]);
    diag('延期任务 id=' + id + ' → ' + next + '（' + (days > 0 ? '+' : '') + days + ' 天）');
    scheduleReminders(); // 计划提醒按 plan_at_ms 排，不受延期影响；但重扫一次无害且口径单一
    return ok({ id: id, dueDate: next });
  }));

  // ---- stats：全 SQL 聚合（规格 §2.2 末行「禁在渲染层算」）----
  //   B1-3 按规格 §5.1 裁决重定口径（2026-10-21）：
  //     ① byDay / byPriority / rate 一律**受 from..to 窗口**（三者必须同口径，否则「完成率 80%、
  //        优先级分布却含窗口外任务」这种自相矛盾的报表会出现在同一个面板上）；
  //     ② overdue 按定义是「截至今天」，与窗口无关，返回体带 overdueAsOf 明示；
  //     ③ 时间窗支持两种给法：显式 {from,to}（门禁/外部调用）或 {scope,anchor}（渲染层只传档位，
  //        窗口在主进程算 —— 渲染层不重复实现 windowOf，防两套日历逻辑漂移）。
  //   B1-3 新增（SWOT 全部素材，渲染层只画不算）：
  //     total / doneTotal 窗口内计数
  //     stale   { days, count }        长期未动：未完成且 ≥14 天没改过（Weaknesses）
  //     gaps    { count, days[] }      空档：窗口内「今天及以后」没有任何任务的日子（Opportunities）
  //     plans   { threshold, clusters }未到点定时计划按日堆积 ≥ threshold（Threats）
  //   streak     连续达成天数：从 min(to, 今天) 往回数，连续「当天有任务且全部完成」的天数
  const STALE_DAYS = 14;
  const GAP_LIST_MAX = 10;
  const PLAN_CLUSTER_MIN = 3;

  // ---- V3.5 #13：批量操作（多选完成 / 延期 / 删除），一个事务 ----
  //   完成走与 toggle 同口径（state + done_at_ms + 快照）；延期复用 defer 的日期算法；
  //   删除为硬删（与 tasks:remove 同口径）。三条动作一次调用只执行一种（防误传组合）。
  ipcMain.handle('tasks:batch', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const ids = Array.isArray(a && a.ids) ? a.ids.map(Number).filter((n) => Number.isFinite(n) && n > 0) : [];
    if (!ids.length) return fail(E.PARAM, '缺少 ids');
    if (ids.length > 500) return fail(E.PARAM, '一次最多 500 条');
    const done = !!(a && a.done);
    const deferDays = Number(a && a.deferDays) || 0;
    const remove = !!(a && a.remove);
    const acts = [done, deferDays !== 0, remove].filter(Boolean).length;
    if (acts !== 1) return fail(E.PARAM, 'done / deferDays / remove 三选一');
    const now = Date.now();
    let n = 0;
    db.tx(() => {
      for (const id of ids) {
        const cur = db.get('SELECT id, state, due_date FROM tasks WHERE id = ? AND library_id = ?', [id, libId]);
        if (!cur) continue;
        if (remove) { n += db.run('DELETE FROM tasks WHERE id = ? AND library_id = ?', [id, libId]).changes; continue; }
        if (done) {
          if (String(cur.state) !== 'done') {
            db.run("UPDATE tasks SET state='done', done_at_ms=?, updated_at_ms=? WHERE id=? AND library_id=?",
              [now, now, id, libId]);
            snapshotToday(db, libId, diag);
          }
          n += 1;
          continue;
        }
        // deferDays（正数顺延；0 已在 acts 检查排除）
        const base = parseDay(cur.due_date) || parseDay(dayOf(new Date()));
        if (base) {
          base.setDate(base.getDate() + deferDays);
          db.run('UPDATE tasks SET due_date=?, updated_at_ms=? WHERE id=? AND library_id=?',
            [dayOf(base), now, id, libId]);
        }
        n += 1;
      }
    });
    if (n) scheduleReminders();
    return ok({ n: n });
  }));

  // ---- V3.5 #12：里程碑（月度目标拆解，进度自动从下属任务汇总） ----
  //   list 出参带每条的 done/total（SQL 聚合：done = state='done'；total 不含 cancelled）
  ipcMain.handle('milestones:list', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const rows = db.all(
      "SELECT m.id, m.title, m.due_date, m.created_at_ms, "
      + "COUNT(t.id) AS total, "
      + "SUM(CASE WHEN t.state = 'done' THEN 1 ELSE 0 END) AS done "
      + 'FROM milestones m LEFT JOIN tasks t ON t.milestone_id = m.id AND t.state <> \'cancelled\' '
      + 'WHERE m.library_id = ? GROUP BY m.id ORDER BY m.created_at_ms', [libId]);
    return ok({
      items: rows.map((r) => ({
        id: Number(r.id), title: String(r.title || ''), dueDate: r.due_date || '',
        total: Number(r.total) || 0, done: Number(r.done) || 0,
        createdAtMs: Number(r.created_at_ms) || 0,
      })),
    });
  }));

  ipcMain.handle('milestones:create', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const title = String((a && a.title) == null ? '' : a.title).trim().slice(0, 120);
    if (!title) return fail(E.PARAM, '里程碑名不能为空');
    const dueDate = normDueDate(a && a.dueDate);
    if (dueDate === false) return fail(E.PARAM, 'dueDate 必须是 YYYY-MM-DD');
    const r = db.run('INSERT INTO milestones (library_id, title, due_date, created_at_ms) VALUES (?, ?, ?, ?)',
      [libId, title, dueDate, Date.now()]);
    return ok({ id: Number(r.lastInsertRowid) });
  }));

  ipcMain.handle('milestones:update', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const id = Number(a && a.id) || 0;
    if (!id) return fail(E.PARAM, '缺少 id');
    const cur = db.get('SELECT * FROM milestones WHERE id = ? AND library_id = ?', [id, libId]);
    if (!cur) return fail(E.NOT_FOUND, '里程碑不存在');
    const title = a && a.title != null ? String(a.title).trim().slice(0, 120) : cur.title;
    if (!title) return fail(E.PARAM, '里程碑名不能为空');
    const dueDate = a && a.dueDate !== undefined ? normDueDate(a.dueDate) : cur.due_date;
    if (dueDate === false) return fail(E.PARAM, 'dueDate 必须是 YYYY-MM-DD');
    db.run('UPDATE milestones SET title = ?, due_date = ? WHERE id = ? AND library_id = ?',
      [title, dueDate, id, libId]);
    return ok({ id: id });
  }));

  ipcMain.handle('milestones:remove', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const id = Number(a && a.id) || 0;
    if (!id) return fail(E.PARAM, '缺少 id');
    const cur = db.get('SELECT id FROM milestones WHERE id = ? AND library_id = ?', [id, libId]);
    if (!cur) return fail(E.NOT_FOUND, '里程碑不存在');
    // 删里程碑不删任务：milestone_id 由外键 ON DELETE SET NULL 置空（0006 表结构红线）
    db.run('DELETE FROM milestones WHERE id = ? AND library_id = ?', [id, libId]);
    return ok({ removed: 1 });
  }));

  ipcMain.handle('tasks:stats', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');

    // ---- 定窗口：显式 from/to 或 scope/anchor（二选一，不许半给）----
    const hasFrom = !!(a && a.from != null && a.from !== '');
    const hasTo = !!(a && a.to != null && a.to !== '');
    let fromD = null, toD = null, scope = '', anchorDay = '';
    if (hasFrom || hasTo) {
      if (!hasFrom || !hasTo) return fail(E.PARAM, 'from / to 必须成对给出');
      fromD = parseDay(a.from);
      toD = parseDay(a.to);
      if (!fromD || !toD) return fail(E.PARAM, '缺少参数（from / to，格式 YYYY-MM-DD）');
    } else {
      scope = normScope(a && a.scope);
      anchorDay = normAnchor(a && a.anchor);
      const win = windowOf(scope, anchorDay);
      if (win) {
        fromD = parseDay(win.from);
        toD = parseDay(win.to);
      } else {
        // 全部档没有自然窗：取「最早任务日 .. 今天」作为分析窗（历史到现在），无任务则 = 今天
        const e = db.get('SELECT MIN(due_date) AS d FROM tasks WHERE library_id = ? AND due_date IS NOT NULL',
          [libId]) || {};
        fromD = parseDay(e.d) || parseDay(dayOf(new Date()));
        toD = parseDay(dayOf(new Date()));
      }
    }
    const todayDay = dayOf(new Date());
    const todayD = parseDay(todayDay);
    const from = dayOf(fromD);
    const to = dayOf(toD);
    if (from > to) return fail(E.PARAM, 'from 不能晚于 to');

    const byDay = db.all(
      "SELECT due_date AS day, "
      + "SUM(CASE WHEN state = 'done' THEN 1 ELSE 0 END) AS done, "
      + "SUM(CASE WHEN state = 'open' THEN 1 ELSE 0 END) AS open "
      + 'FROM tasks WHERE library_id = ? AND due_date IS NOT NULL AND due_date >= ? AND due_date <= ? '
      + 'GROUP BY due_date ORDER BY due_date',
      [libId, from, to]).map((r) => ({
      day: r.day,
      open: Number(r.open) || 0,
      done: Number(r.done) || 0,
    }));

    // ★ 审查/裁决 ①：byPriority 也吃窗口（B1-1 版本漏了 → 面板会出现「窗口内 12 条、优先级分布
    //   合计 40 条」的对不上）。无 due_date 的任务不属于任何自然日档，故在此与 byDay 同口径排除。
    const byPriority = db.all(
      'SELECT priority AS priority, COUNT(*) AS total, '
      + "SUM(CASE WHEN state = 'done' THEN 1 ELSE 0 END) AS done "
      + 'FROM tasks WHERE library_id = ? AND due_date IS NOT NULL AND due_date >= ? AND due_date <= ? '
      + 'GROUP BY priority ORDER BY priority',
      [libId, from, to]).map((r) => ({
      priority: Number(r.priority) || 0,
      total: Number(r.total) || 0,
      done: Number(r.done) || 0,
    }));

    // V3.5 #6：total 不含 cancelled（取消的任务不进完成率分母）；
    //   onTime = 按期完成（完成时刻的本地日 ≤ 到期日）—— V3.5 Bug3「优势格放亮点指标」的数据源。
    const win = db.get(
      "SELECT SUM(CASE WHEN state = 'done' THEN 1 ELSE 0 END) AS done, "
      + "SUM(CASE WHEN state <> 'cancelled' THEN 1 ELSE 0 END) AS total, "
      + "SUM(CASE WHEN state = 'done' AND due_date IS NOT NULL AND due_date <> '' "
      + "AND date(done_at_ms / 1000, 'unixepoch', 'localtime') <= due_date THEN 1 ELSE 0 END) AS onTime "
      + 'FROM tasks WHERE library_id = ? AND due_date IS NOT NULL AND due_date >= ? AND due_date <= ?',
      [libId, from, to]) || {};
    const total = Number(win.total) || 0;
    const doneTotal = Number(win.done) || 0;
    const rate = total ? Math.round(doneTotal / total * 10000) / 10000 : 0;
    const onTimeCount = Number(win.onTime) || 0;

    // V3.5 Bug1：两个「剩余天数」拆开算，口径互不混用 ——
    //   windowLeft：**窗口剩余天数** = 分析窗口结束日(to) 距今天几天（窗口是统计口径，不是任务）；
    //   dueLeft：**最近截止剩余** = 最近一条未完成任务的到期日距今天几天（没有到期任务 → null）。
    //   旧版把两者混着展示（顶部「距离截止 0 天」vs 机会卡「剩余 8 天」打架），根因就是口径没拆。
    const windowLeft = Math.max(0, Math.round((parseDay(to) - parseDay(todayDay)) / 86400000));
    const dueRow = db.get(
      "SELECT MIN(due_date) AS d FROM tasks WHERE library_id = ? AND state = 'open' "
      + 'AND due_date IS NOT NULL AND due_date >= ?', [libId, todayDay]) || {};
    const dueDay = dueRow.d ? String(dueRow.d) : '';
    const dueLeft = dueDay ? Math.round((parseDay(dueDay) - parseDay(todayDay)) / 86400000) : null;

    // streak：连续段语义（SQL 聚不出来），从「to 与今天里更早的那个」往回走到第一个
    //   「无任务或未全完成」的日子为止。
    //   ★ 为什么先夹到 today：视图传的 to 通常是「本月底/本周末」，未来那几天还没到，
    //     若把它们当成「没达成」去打断连续段，今天刚打完卡的用户会看到 streak=0，
    //     以为白打了。判据：未来的日子不参与连续段判定。
    const byDayMap = {};
    for (const r of byDay) byDayMap[r.day] = r;
    let cursor = toD;
    if (todayD && dayOf(toD) > todayDay) cursor = todayD;
    let streak = 0;
    while (true) {
      const day = dayOf(cursor);
      if (day < from) break;
      const r = byDayMap[day];
      if (!r || (r.open + r.done) <= 0 || r.open > 0) break;
      streak++;
      cursor = addDays(cursor, -1);
    }

    // ② overdue：截至今天（与窗口无关）
    const od = db.get(
      "SELECT COUNT(*) AS n FROM tasks WHERE library_id = ? AND state = 'open' "
      + 'AND due_date IS NOT NULL AND due_date < ?', [libId, todayDay]) || {};
    const overdue = Number(od.n) || 0;

    // ---- Weaknesses：长期未动（未完成 + ≥STALE_DAYS 天没改过）----
    const staleSince = Date.now() - STALE_DAYS * 86400000;
    const sl = db.get(
      "SELECT COUNT(*) AS n FROM tasks WHERE library_id = ? AND state = 'open' AND updated_at_ms < ?",
      [libId, staleSince]) || {};
    const staleCount = Number(sl.n) || 0;

    // ---- Opportunities：窗口内「今天及以后」没有任何任务的日子 ----
    //   只数未来（历史空档没有行动价值）；窗口过长时列表截断，只给总数。
    const gapDays = [];
    let gapCount = 0;
    {
      let d = fromD;
      if (todayD && dayOf(fromD) < todayDay) d = todayD; // 从今天起算
      while (dayOf(d) <= to) {
        if (!byDayMap[dayOf(d)]) {
          gapCount++;
          if (gapDays.length < GAP_LIST_MAX) gapDays.push(dayOf(d));
        }
        d = addDays(d, 1);
      }
    }

    // ---- Threats：未到点的定时计划按「自然日」堆积 ----
    //   plan_at_ms 是 epoch ms，按本地日历分组必须落到 JS（SQLite 侧时区不可靠）；
    //   分组逻辑仍在数据层，渲染层只拿结果画。
    const planRows = db.all(
      'SELECT plan_at_ms AS ms FROM tasks WHERE library_id = ? AND state = \'open\' '
      + 'AND plan_at_ms IS NOT NULL AND plan_at_ms > ?', [libId, Date.now()]);
    const planMap = {};
    for (const r of planRows) {
      const k = dayOf(new Date(Number(r.ms)));
      planMap[k] = (planMap[k] || 0) + 1;
    }
    const planClusters = Object.keys(planMap)
      .filter((k) => planMap[k] >= PLAN_CLUSTER_MIN)
      .sort()
      .map((k) => ({ day: k, n: planMap[k] }))
      .slice(0, 5);

    return ok({
      from: from,
      to: to,
      scope: scope,
      byDay: byDay,
      byPriority: byPriority,
      total: total,
      doneTotal: doneTotal,
      rate: rate,
      streak: streak,
      overdue: overdue,
      overdueAsOf: todayDay,
      stale: { days: STALE_DAYS, count: staleCount },
      gaps: { count: gapCount, days: gapDays },
      plans: { threshold: PLAN_CLUSTER_MIN, clusters: planClusters },
      // V3.5 Bug1/Bug3：口径拆分后的新字段（渲染层只画不算）
      onTime: onTimeCount,
      windowLeft: windowLeft,
      dueLeft: dueLeft,
      dueLeftDay: dueDay,
    });
  }));

  // ---- V3.5 #15：每日简报（仪表盘置顶卡：逾期 / 今日到期 / 本周新增，点条目直达任务） ----
  //   口径全部在主进程算（渲染层只画，与 stats 同纪律）：逾期 = open 且 due_date < 今天（截至今天，
  //   不受窗口约束）；今日到期 = due_date = 今天；本周新增 = created_at_ms >= 本周一 00:00（周一起算，
  //   与 windowOf 同口径）。各给前 5 条明细（id/title/dueDate/priority）供「点条目直达任务」。
  ipcMain.handle('tasks:brief', (_e, a) => guard(async () => {
    const db = dbOf();
    if (!db) return fail(E.NO_DB, '数据库未就绪');
    const libId = libIdOf(a && a.libraryId);
    if (!libId) return fail(E.PARAM, '缺少库 ID');
    const today = dayOf(new Date());
    const monday = parseDay(today);
    monday.setDate(monday.getDate() - (monday.getDay() + 6) % 7); // 周一起算
    monday.setHours(0, 0, 0, 0);
    const OVERDUE_W = "AND state = 'open' AND due_date IS NOT NULL AND due_date <> '' AND due_date < ?";
    const TODAY_W = "AND state = 'open' AND due_date = ?";
    const WEEK_W = 'AND created_at_ms >= ?';
    const count = (where, args) => {
      const r = db.get('SELECT COUNT(*) AS n FROM tasks WHERE library_id = ? ' + where,
        [libId].concat(args || [])) || {};
      return Number(r.n) || 0;
    };
    const top = (where, order, args) => db.all(
      'SELECT id, title, due_date, priority FROM tasks WHERE library_id = ? ' + where + ' ' + order + ' LIMIT 5',
      [libId].concat(args || [])).map((r) => ({
        id: Number(r.id), title: String(r.title || ''), dueDate: r.due_date || '', priority: Number(r.priority) || 0,
      }));
    return ok({
      overdue: count(OVERDUE_W, [today]),
      dueToday: count(TODAY_W, [today]),
      weekNew: count(WEEK_W, [monday.getTime()]),
      overdueList: top(OVERDUE_W, 'ORDER BY due_date, priority DESC', [today]),
      dueTodayList: top(TODAY_W, 'ORDER BY (due_time IS NULL), due_time, priority DESC', [today]),
      weekNewList: top(WEEK_W, 'ORDER BY created_at_ms DESC', [monday.getTime()]),
      asOf: today,
    });
  }));

  // ---------- v3.4 REQ#6：任务定时到期提醒（系统联动消息提示） ----------
  //   调度器只依赖 setTimeout（纯 JS，不破「不 require electron / 不 require fs」红线）；
  //   通知出口经 ctx.notify（main.js 注入：系统 Notification + 应用内 app:notice toast）。
  //   口径：只排未来 24h 内到点的未完成任务；远期的随每次任务变更 / 应用重启重扫补排。
  const REMINDER_WINDOW_MS = 24 * 60 * 60 * 1000;
  // taskId → { t: timer, at: 计划时刻ms }
  //   ★ 必须记 at：只按 taskId 去重的话，「把时间从 6 秒后改成 0.6 秒后」会走进
  //   「已排程 → continue」分支，旧 timer 仍按旧时刻触发、新时刻永远不生效；
  //   旧 timer 到点后又把自己删掉，新时刻早已过去 → 提醒永久丢失（2026-10-22 真跑现场抓出）。
  const reminderTimers = new Map();
  function scheduleReminders() {
    const db = dbOf();
    if (!db) return;
    const now = Date.now();
    let rows = [];
    try {
      rows = db.all(
        "SELECT id, title, plan_at_ms FROM tasks WHERE state = 'open' AND plan_at_ms IS NOT NULL"
        + ' AND plan_at_ms > ? AND plan_at_ms <= ?', [now, now + REMINDER_WINDOW_MS]) || [];
    } catch (e) {
      if (ctx && ctx.diag) ctx.diag('任务提醒扫描失败: ' + (e && e.message));
      return;
    }
    const alive = new Set();
    for (const r of rows) {
      const id = Number(r.id);
      const at = Number(r.plan_at_ms);
      alive.add(id);
      const cur = reminderTimers.get(id);
      if (cur && cur.at === at) continue; // 计划时刻没变 → 已排程的不重复排
      if (cur) { clearTimeout(cur.t); reminderTimers.delete(id); } // 时刻改了 → 清旧排新
      const delay = Math.max(0, at - now);
      const t = setTimeout(() => {
        reminderTimers.delete(id);
        // 到点瞬间重读：标题可能改过；任务可能已完成 / 已删除（那时不该再弹）
        let title = String(r.title || '').trim();
        try {
          const live = db.get('SELECT title, state FROM tasks WHERE id = ?', [id]);
          if (!live || String(live.state) !== 'open') return;
          if (String(live.title || '').trim()) title = String(live.title).trim();
        } catch (_) {}
        title = title || '（无标题任务）';
        try { if (ctx && typeof ctx.notify === 'function') ctx.notify('任务提醒', '计划时间已到：' + title); } catch (_) {}
      }, delay);
      if (typeof t.unref === 'function') t.unref(); // 不阻塞进程退出
      reminderTimers.set(id, { t: t, at: at });
    }
    for (const [id, rec] of reminderTimers) { // 已完成 / 已删除的任务：清在途 timer
      if (!alive.has(id)) { clearTimeout(rec.t); reminderTimers.delete(id); }
    }
  if (ctx && ctx.diag) ctx.diag('任务提醒排程：' + alive.size + ' 条（24h 窗口）');
  try { scheduleDueReminders(); } catch (_) {} // V3.5 #16：到期节点提醒随同一次重扫补排
}

  // ---------- V3.5 #16：临期 / 逾期提醒（D-3 / D-1 / 逾期每日 = Snooze 次日再提醒） ----------
  //   需求原文的「飞书/Slack webhook」在 Glean 里落成**内置通知**（零外部依赖、零密钥）：
  //   出口同 ctx.notify（系统 Notification + 应用内 toast）。
  //   节点口径：到期日前 3 天 / 前 1 天的 09:00 各提一次；逾期后每天 09:00 再提一次 ——
  //   这就是「Snooze 次日再提醒」的落地：逾期任务在完成 / 改期前天然每天催一次。
  //   timer 键 'due:<taskId>:<node>'（与 plan_at_ms 的数字键隔离，两张 Map 各管各的）。
  const DUE_REMIND_HOUR = 9;
  const dueRemindTimers = new Map();
  function dueRemindAtMs(dueDateStr, dayOffset) {
    const d = parseDay(dueDateStr);
    if (!d) return 0;
    d.setDate(d.getDate() + dayOffset);
    d.setHours(DUE_REMIND_HOUR, 0, 0, 0);
    return d.getTime();
  }
  function scheduleDueReminders() {
    const db = dbOf();
    if (!db) return;
    const now = Date.now();
    const today = dayOf(new Date());
    let rows = [];
    try {
      rows = db.all("SELECT id, title, due_date FROM tasks WHERE state = 'open'"
        + " AND due_date IS NOT NULL AND due_date <> ''") || [];
    } catch (e) { rows = []; }
    const alive = new Set();
    for (const r of rows) {
      const id = Number(r.id);
      const due = String(r.due_date || '');
      const dueD = parseDay(due);
      if (!dueD) continue;
      const nodes = [];
      const at3 = dueRemindAtMs(due, -3);
      const at1 = dueRemindAtMs(due, -1);
      if (at3 > now) nodes.push(['D3', at3, '还有 3 天到期']);
      if (at1 > now) nodes.push(['D1', at1, '明天到期']);
      if (due < today) {
        // 逾期：下一次提醒点 = max(到期日+1, 今天) 的 09:00；今天的点已过就自动落到明天
        let base = parseDay(due);
        base.setDate(base.getDate() + 1);
        const todayD = parseDay(today);
        if (base < todayD) base = todayD;
        base.setHours(DUE_REMIND_HOUR, 0, 0, 0);
        if (base.getTime() > now) nodes.push(['OD', base.getTime(), '已逾期']);
      }
      for (const nd of nodes) {
        const key = 'due:' + id + ':' + nd[0];
        alive.add(key);
        const cur = dueRemindTimers.get(key);
        if (cur && cur.at === nd[1]) continue; // 同一节点同一次不重排
        if (cur) clearTimeout(cur.t);
        const at = nd[1];
        const label = nd[2];
        const t = setTimeout(() => {
          dueRemindTimers.delete(key);
          // 到点瞬间重读：可能已完成 / 删除 / 改期（那时不该再弹）
          let title = '';
          try {
            const live = db.get('SELECT title, state, due_date FROM tasks WHERE id = ?', [id]);
            if (!live || String(live.state) !== 'open') return;
            title = String(live.title || '').trim() || '（无标题任务）';
          } catch (_) { return; }
          try {
            if (ctx && typeof ctx.notify === 'function') {
              ctx.notify('任务到期提醒', '「' + title + '」' + label + '：' + due);
            }
          } catch (_) {}
        }, Math.max(0, at - now));
        if (typeof t.unref === 'function') t.unref();
        dueRemindTimers.set(key, { t: t, at: at });
      }
    }
    for (const [key, rec] of dueRemindTimers) { // 已完成 / 已删除：清在途节点
      if (!alive.has(key)) { clearTimeout(rec.t); dueRemindTimers.delete(key); }
    }
    if (ctx && ctx.diag) ctx.diag('临期/逾期提醒排程：' + alive.size + ' 个节点（D-3 / D-1 / 逾期每日）');
  }
  try { scheduleReminders(); } catch (_) {} // 挂载即首扫（dbLayer 已就绪；失败只降级）

  diag('任务工作台数据层已挂载（11 通道：list / save / remove / toggle / defer / stats / batch + milestones 4 条）');
}

module.exports = {
  register,
  E,
  SCOPES,
  STATES,
  // 纯函数外露：给门禁做单元级断言（不经过 IPC）
  dayOf,
  parseDay,
  addDays,
  windowOf,
  normScope,
  normAnchor,
  normDueDate,
  normDueTime,
  normPriority,
  normTags,
  normRecurrence,
  rowToTask,
  snapshotToday,
};
