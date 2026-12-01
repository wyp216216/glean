'use strict';
// ============================================================================
// workbench/index.js —— v2.16 M1-a：固定工作台入口区（主进程子模块）
//
// 目标：把「日记 / 摘抄 / 会议周报 / 待办」四个入口升级为**固定工作台** —— 各自绑定一个
//   **固定绝对路径**（不随当前库切换），并能直接**读写该目录内的文件**。
//
// 现状卡点（M1-a 派单稿 §0 已实测）：现有全部文件通道（file:read/write/create…，main.js）
//   都以 activeLib 为根 + 只收库内相对路径，绑定目录在库外时会被 safeJoin 抛「路径越界」。
//   → 故本模块自带「按 allowed roots」的越界守卫，**不复用 safeJoin**。
//
// 挂载方式与 sync/ai/history 同口径：main.js 只
//   `require('./workbench/index').register(ipcMain, ctx)`，
//   因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（8 条通道全在本模块内 register）。
//
// 8 条通道（响应为**扁平**结构，非 history 的 data 包裹；见派单稿 §3 表）：
//   workbench:get     —                              → { ok, items:[{key,label,path,exists,isDir,insideLib,fallback,count}] }
//   workbench:set     { key, path|null }             → { ok, settings }
//   workbench:pick    { startPath? }                 → { ok, path|null }
//   workbench:browse  { path }                       → { ok, dirs, files, truncated }
//   workbench:read    { key, rel }                   → { ok, content }
//   workbench:write   { key, rel, content }          → { ok, mtime }
//   workbench:create  { key, rel, content }          → { ok }
//   workbench:reveal  { key?, rel }                  → { ok }（v2.19 B6：右击文档「打开所在文件夹」，只定位不改文件）
//
// 失败口径：{ ok:false, code:<E.*>, error:'<短码>', message }（code 走 sync/errors 的 E 分段，
//   与 history/index.js 同源；error 短码供前端 switch，见派单稿 §3 表）。
//
// ★★ 路径守卫（本模块核心，派单稿 §4）：**不复用 main.js 的 safeJoin** —— 它的
//   `full.startsWith(base + path.sep)` 是**大小写敏感的字符串比较**，而 Windows 文件系统
//   大小写不敏感 → 用户手填 / 系统返回的绑定路径只要盘符或目录名大小写不一致（`d:\` vs `D:\`），
//   就会被误判成「路径越界」。绑定路径是人手填/系统返回的场景，必踩。本模块改用 caseFold +
//   前缀判定（见 isInside），并用 `path.relative` 做双保险复核。
//
// ★ 分叉点名（派单稿 §2 要求）：`ai/host-boot.js:120` 另有一份 `typePaths` defaults（无头 MCP 侧），
//   与本模块无关、**本模块不动它**；但那处与 GUI settings 的 `typePaths` 是**两份 defaults**，
//   语义变更时须两处同步（登记备查）。

const fs = require('fs');
const path = require('path');
const { E, redactSecrets } = require('../sync/errors');

// ---------- 常量 ----------
const KEYS = ['diary', 'note', 'meeting', 'todo'];
// label 与渲染层 renderer.js:612-617 TYPE_DEFS[].label 一致（派单稿 §3）
const LABELS = { diary: '日记', note: '摘抄笔记', meeting: '会议周报', todo: '待办事项' };
// DEF_PATH 与渲染层 renderer.js:612-617 TYPE_DEFS[].defPath 同源（派单稿 §2）；
//   也是「未绑定」时的回落目录名（相对当前库）
const DEF_PATH = { diary: '日记', note: '笔记', meeting: '会议', todo: '待办' };
// 扫描口径沿用 main.js:70-71（同一套 SKIP_DIRS / MAX_SCAN_DEPTH）
const SKIP_DIRS = new Set(['node_modules', '.git', '.workbuddy', '$RECYCLE.BIN']);
const MAX_SCAN_DEPTH = 8;
const MAX_FILES = 500; // 文件数上限，超出置 truncated:true（派单稿 §4.4）

/* v2.16_M1A_WORKBENCH_PURE_BEGIN */
// ---- 纯逻辑区（不依赖模块外可变状态，供门禁 require 真跑 / new Function 抽取）----

/** Windows 下大小写归一（文件系统大小写不敏感）；非 win32 平台保持原样 */
function caseFold(p) {
  const s = String(p == null ? '' : p);
  return process.platform === 'win32' ? s.toLowerCase() : s;
}

/**
 * 判断绝对路径 abs 是否落在 base 之下（含相等）。
 * ★ 与 main.js safeJoin 的关键差别：**比较前对两边做大小写归一**（Windows 缺口修复）。
 *   主判据：折叠后 `fa === fb || fa.startsWith(fb + path.sep)`（去折叠 → 大小写用例必翻红，见门禁 §7.6）；
 *   双保险：再用 `path.relative(fb, fa)` 复核（OS 原生语义，天然规避大小写与 `..`）。
 *   不解析软链接（与既有 safeJoin 同口径，docs/v2.10/v2.10 代码审查报告.md:97 O3 已登记，本批不扩）。
 */
function isInside(base, abs) {
  const b = path.resolve(String(base == null ? '' : base));
  const a = path.resolve(String(abs == null ? '' : abs));
  const fb = caseFold(b);
  const fa = caseFold(a);
  if (fa === fb) return true;
  if (!fa.startsWith(fb + path.sep)) return false;
  const rel = path.relative(fb, fa);
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * rel 合法性（纯字符串判定，不依赖 path；与 history/index.js:46-54 validateRel 同口径）：
 *   拒绝 空/非串/NUL/以 / 或 \ 开头/盘符(C:)/**任一段 === '..'**。
 *   判据是「按 / 与 \ 切段后任一段 === '..'」，不是子串匹配 —— 否则 `a..b.md` 这类合法名会被打回。
 */
function validateRel(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return { ok: false, reason: 'empty' };
  const s = rel.trim();
  if (s.indexOf('\0') >= 0) return { ok: false, reason: 'escape' };
  if (s[0] === '/' || s[0] === '\\') return { ok: false, reason: 'escape' };
  if (s.length >= 2 && s[1] === ':') return { ok: false, reason: 'escape' }; // Windows 盘符
  if (s.split(/[\\/]+/).indexOf('..') >= 0) return { ok: false, reason: 'escape' };
  return { ok: true, rel: s };
}

const p2 = (n) => String(n).padStart(2, '0');
/** 本地自然日 'YYYY-MM-DD'（与 main.js / db/stats.js 同口径） */
function dayISO(d) { return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate()); }
/** 该日所在周的周一（本地 0 点） */
function mondayOf(d) {
  const t = new Date(d.getFullYear(), d.getMonth(), d.getDate());
  t.setDate(t.getDate() - ((t.getDay() + 6) % 7));
  return t;
}
const DATE_RE = /(\d{4})-(\d{2})-(\d{2})/;
/** 从文件名取日期（无则 null） */
function dateFromName(name) {
  const m = DATE_RE.exec(String(name || ''));
  if (!m) return null;
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3]);
  if (mo < 1 || mo > 12 || d < 1 || d > 31) return null;
  return new Date(y, mo - 1, d);
}
/** 文件日期：优先文件名日期，回落 mtime */
function dateOfFile(f) {
  const byName = dateFromName(f.name);
  if (byName) return byName;
  return f.mtime ? new Date(f.mtime) : null;
}

/**
 * 递归扫描目录（深度 ≤ MAX_SCAN_DEPTH、文件数 ≤ MAX_FILES）。
 * 只收「子目录」+ `.md/.markdown/.txt` 文件；跳 SKIP_DIRS 与 `.` 开头隐藏项。
 * 写法参考 main.js:788-834 scanTree，但**根参数是绑定目录**，不是 lib.path。
 * @returns {{ dirs:Array<{name,path,rel}>, files:Array<{name,rel,abs,size,mtime}>, truncated:boolean }}
 */
function scanDir(root) {
  const dirs = [];
  const files = [];
  let truncated = false;
  (function rec(dir, rel, depth) {
    if (truncated || depth > MAX_SCAN_DEPTH) return;
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    const subdirs = [];
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const childRel = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) {
        if (SKIP_DIRS.has(e.name)) continue;
        const dAbs = path.join(dir, e.name);
        dirs.push({ name: e.name, path: dAbs, rel: childRel });
        subdirs.push({ dir: dAbs, rel: childRel });
      } else if (e.isFile() && /\.(md|markdown|txt)$/i.test(e.name)) {
        let st = { size: 0, mtimeMs: 0 };
        try { st = fs.statSync(path.join(dir, e.name)); } catch {}
        files.push({
          name: e.name, rel: childRel, abs: path.join(dir, e.name),
          size: st.size, mtime: st.mtimeMs,
        });
        if (files.length >= MAX_FILES) { truncated = true; return; }
      }
    }
    subdirs.sort((a, b) => a.rel.localeCompare(b.rel, 'zh'));
    for (const s of subdirs) { if (truncated) return; rec(s.dir, s.rel, depth + 1); }
  })(root, '', 0);
  dirs.sort((a, b) => a.rel.localeCompare(b.rel, 'zh'));
  files.sort((a, b) => a.rel.localeCompare(b.rel, 'zh'));
  return { dirs, files, truncated };
}

const EMPTY_COUNT = {
  diary: { today: false, total: 0 },
  note: { total: 0 },
  meeting: { week: 0, total: 0 },
  todo: { open: 0, done: 0 },
};

/** GFM 任务列表行：`- [ ]` 未完成 / `- [x]` 已完成（* + 亦收） */
const TODO_LINE_RE = /^\s*[-*+]\s+\[([ xX])\]/;

/**
 * ★ 四个计数口径的**唯一实现**（派单稿 §5「收敛到一处」）。
 * 扫描范围 = 传入目录（深度 ≤8、文件数上限 500）。
 *   todo    : 该目录内所有 `.md` 的 GFM 任务列表 → { open, done }
 *   diary   : 该目录内是否存在「今天」这一篇（文件名日期 或 front-matter 日期）→ { today, total }
 *   meeting : 本周（周一 00:00 ~ 下周一 00:00）内命中文件数（文件名日期 或 mtime）→ { week, total }
 *   note    : 该目录内文档总数 → { total }
 * @param {string} key  KEYS 之一
 * @param {string} dir  绑定目录绝对路径（可为 null → 空计数）
 * @param {Date}   [now] 参考「今天/本周」的时间（默认 new Date()，门禁可注入固定值）
 */
function computeCount(key, dir, now) {
  const empty = Object.assign({}, EMPTY_COUNT[key] || {});
  if (KEYS.indexOf(key) < 0 || !dir) return empty;
  let isDir = false;
  try {
    isDir = fs.existsSync(dir) && fs.statSync(dir).isDirectory();
  } catch { isDir = false; }
  if (!isDir) return empty;

  const scan = scanDir(dir);
  const docs = scan.files;

  if (key === 'note') return { total: docs.length };

  if (key === 'todo') {
    let open = 0, done = 0;
    for (const f of docs) {
      if (!/\.md$/i.test(f.name)) continue; // 只算 .md
      let raw = '';
      try { raw = fs.readFileSync(f.abs, 'utf-8'); } catch { continue; }
      for (const ln of String(raw).split(/\r?\n/)) {
        const m = TODO_LINE_RE.exec(ln);
        if (!m) continue;
        if (m[1] === ' ') open++; else done++;
      }
    }
    return { open, done };
  }

  if (key === 'diary') {
    const d = (now instanceof Date) ? now : new Date();
    const today = dayISO(d);
    let hasToday = false;
    for (const f of docs) {
      const byName = dateFromName(f.name);
      if (byName && dayISO(byName) === today) { hasToday = true; break; }
      // front-matter / 正文头部兜底：读文件头找今天的日期串
      let head = '';
      try { head = String(fs.readFileSync(f.abs, 'utf-8')).slice(0, 400); } catch {}
      if (head.indexOf(today) >= 0) { hasToday = true; break; }
    }
    return { today: hasToday, total: docs.length };
  }

  if (key === 'meeting') {
    const d = (now instanceof Date) ? now : new Date();
    const start = mondayOf(d);
    const end = new Date(start.getFullYear(), start.getMonth(), start.getDate() + 7);
    let week = 0;
    for (const f of docs) {
      const day = dateOfFile(f);
      if (day && day >= start && day < end) week++;
    }
    return { week, total: docs.length };
  }

  return empty;
}
/* v2.16_M1A_WORKBENCH_PURE_END */

// ---------- 绑定路径唯一真源（派单稿 §2） ----------
/**
 * workbenchPathOf(key) =
 *     settings.workbenchPaths[key]                                    // 已绑定：绝对路径
 *  || path.join(activeLib().path, typePaths[key] || DEF_PATH[key])    // 未绑定：当前库 + 相对目录
 * @returns {string|null} 绝对路径；未绑定且无当前库 → null
 */
function workbenchPathOf(ctx, key) {
  const s = (ctx && ctx.settings) || {};
  const wb = (s.workbenchPaths && typeof s.workbenchPaths === 'object') ? s.workbenchPaths : {};
  const bound = wb[key];
  if (typeof bound === 'string' && bound.trim()) return path.resolve(bound.trim());
  const lib = ctx.activeLib ? ctx.activeLib() : null;
  if (!lib || !lib.path) return null;
  const tp = (s.typePaths && typeof s.typePaths === 'object') ? s.typePaths : {};
  const rel = (typeof tp[key] === 'string' && tp[key].trim()) ? tp[key].trim() : DEF_PATH[key];
  return path.resolve(lib.path, rel);
}

/** 是否已「显式绑定」（true = 已在 workbenchPaths 里填了绝对路径） */
function isBound(ctx, key) {
  const s = (ctx && ctx.settings) || {};
  const wb = (s.workbenchPaths && typeof s.workbenchPaths === 'object') ? s.workbenchPaths : {};
  return !!(typeof wb[key] === 'string' && wb[key].trim());
}

/** allowed roots（派单稿 §4.3）：已登记库根 + 已绑定目录（去重、resolve） */
function allowedRoots(ctx) {
  const s = (ctx && ctx.settings) || {};
  const out = [];
  const seen = new Set();
  const push = (p) => {
    if (typeof p !== 'string' || !p.trim()) return;
    const r = path.resolve(p.trim());
    const k = caseFold(r);
    if (seen.has(k)) return;
    seen.add(k); out.push(r);
  };
  for (const l of (s.libraries || [])) if (l && l.path) push(l.path);
  const wb = (s.workbenchPaths && typeof s.workbenchPaths === 'object') ? s.workbenchPaths : {};
  for (const k of KEYS) push(wb[k]);
  return out;
}

/** abs 是否落在任一 allowed root 之下 */
function insideAnyRoot(ctx, abs) {
  return allowedRoots(ctx).some((root) => isInside(root, abs));
}

/** 该绝对路径落在哪个已登记库内（无则 null） */
function findLibContaining(ctx, abs) {
  const s = (ctx && ctx.settings) || {};
  for (const l of (s.libraries || [])) {
    if (l && l.path && isInside(l.path, abs)) return { id: l.id, name: l.name };
  }
  return null;
}

// ---------- 响应辅助 ----------
function okObj(fields) { return Object.assign({ ok: true }, fields || {}); }
function failObj(code, error, message) {
  return { ok: false, code, error, message: message || error };
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(redactSecrets(msg)); } catch {} };

  async function guard(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e && typeof e.code === 'number') return failObj(e.code, 'ERR', redactSecrets((e && e.message) || ''));
      return failObj(E.UNKNOWN, 'UNKNOWN', redactSecrets((e && e.message) || String(e)));
    }
  }

  /** 解析 {key, rel} → 绑定目录 base + 落点 abs（全程走 isInside 守卫，派单稿 §4.3） */
  function resolveBind(key, rel) {
    const k = String(key || '');
    if (KEYS.indexOf(k) < 0) return { err: failObj(E.PARAM, 'BAD_KEY', '未知工作台类型') };
    const base = workbenchPathOf(ctx, k);
    if (!base) return { err: failObj(E.PARAM, 'NO_BASE', '未绑定且无当前库') };
    const v = validateRel(rel);
    if (!v.ok) {
      return {
        err: failObj(
          v.reason === 'empty' ? E.PARAM : E.PATH_ESCAPE,
          v.reason === 'empty' ? 'BAD_REL' : 'PATH_ESCAPE',
          v.reason === 'empty' ? 'rel 不能为空' : '路径越界，已拒绝'
        ),
      };
    }
    const abs = path.resolve(base, v.rel);
    if (!isInside(base, abs)) return { err: failObj(E.PATH_ESCAPE, 'PATH_ESCAPE') };
    if (!insideAnyRoot(ctx, abs)) return { err: failObj(E.PATH_ESCAPE, 'PATH_ESCAPE') }; // 双保险
    return { key: k, base, rel: v.rel, abs };
  }

  // ==================== workbench:get ====================
  // v3.4 REQ#8：todo 档计数改查 SQLite tasks 表（当前库口径，与任务工作台同一真源）——
  //   md checkbox 的扫描口径随「待办全部用数据库」退役；db 不可用 / 无当前库时回落 0。
  //   computeCount 的 todo 分支保留（纯函数仍被门禁/导出消费），只是本通道不再走它。
  function taskCountViaDb() {
    const d = ctx && ctx.db;
    if (!d || typeof d.get !== 'function') return null;
    if (typeof d.isAvailable === 'function' && !d.isAvailable()) return null;
    const lib = ctx.activeLib ? ctx.activeLib() : null;
    if (!lib || !lib.id) return null;
    const row = d.get(
      "SELECT SUM(CASE WHEN state = 'done' THEN 1 ELSE 0 END) AS done, "
      + "SUM(CASE WHEN state <> 'done' THEN 1 ELSE 0 END) AS open FROM tasks WHERE library_id = ?",
      [lib.id]);
    if (!row) return null;
    return { open: Number(row.open) || 0, done: Number(row.done) || 0 };
  }
  ipcMain.handle('workbench:get', () => guard(async () => {
    const items = KEYS.map((key) => {
      const p = workbenchPathOf(ctx, key);
      let exists = false, isDir = false;
      if (p) {
        try { exists = fs.existsSync(p); isDir = exists && fs.statSync(p).isDirectory(); } catch { exists = false; isDir = false; }
      }
      const insideLib = (p && exists) ? findLibContaining(ctx, p) : null;
      let count;
      try { count = computeCount(key, p); } catch (e) { count = Object.assign({}, EMPTY_COUNT[key]); }
      if (key === 'todo') {
        const viaDb = taskCountViaDb();
        if (viaDb) count = viaDb;
      }
      return {
        key, label: LABELS[key], path: p, exists, isDir,
        insideLib, fallback: !isBound(ctx, key), count,
      };
    });
    return okObj({ items });
  }));

  // ==================== workbench:set ====================
  ipcMain.handle('workbench:set', (_e, args) => guard(async () => {
    args = args || {};
    const key = String(args.key || '');
    if (KEYS.indexOf(key) < 0) return failObj(E.PARAM, 'BAD_KEY', '未知工作台类型');
    ctx.settings.workbenchPaths = Object.assign({}, ctx.settings.workbenchPaths || {});
    if (args.path == null || args.path === '') {
      ctx.settings.workbenchPaths[key] = null; // null = 恢复回落
      ctx.saveSettings();
      diag('[workbench] 解除绑定 ' + key);
      return okObj({ settings: ctx.settings });
    }
    const p = String(args.path);
    if (!path.isAbsolute(p)) return failObj(E.PARAM, 'BAD_PATH', '必须是绝对路径');
    let st;
    try { st = fs.statSync(p); } catch { return failObj(E.PARAM, 'BAD_PATH', '路径不存在'); }
    if (!st.isDirectory()) return failObj(E.PARAM, 'BAD_PATH', '必须是目录');
    ctx.settings.workbenchPaths[key] = path.resolve(p);
    ctx.saveSettings();
    diag('[workbench] 绑定 ' + key + ' → ' + path.resolve(p));
    return okObj({ settings: ctx.settings });
  }));

  // ==================== workbench:pick ====================
  ipcMain.handle('workbench:pick', (_e, args) => guard(async () => {
    args = args || {};
    const startPath = (typeof args.startPath === 'string' && args.startPath) ? args.startPath : undefined;
    const w = (typeof ctx.getWindow === 'function') ? ctx.getWindow() : null;
    const parent = (w && !w.isDestroyed()) ? w : undefined;
    const res = await ctx.dialog.showOpenDialog(parent, {
      title: '选择工作台目录',
      properties: ['openDirectory'],
      defaultPath: startPath,
    });
    if (!res || res.canceled || !res.filePaths || !res.filePaths.length) return okObj({ path: null });
    return okObj({ path: res.filePaths[0] });
  }));

  // ==================== workbench:browse ====================
  ipcMain.handle('workbench:browse', (_e, args) => guard(async () => {
    args = args || {};
    const raw = String(args.path || '');
    if (!raw || !path.isAbsolute(raw)) return failObj(E.PARAM, 'BAD_PATH', '需要绝对路径');
    const abs = path.resolve(raw);
    if (!insideAnyRoot(ctx, abs)) return failObj(E.PATH_ESCAPE, 'PATH_ESCAPE'); // 只放行 allowed roots 之下
    let st;
    try { st = fs.statSync(abs); } catch { return failObj(E.FILE_NOT_FOUND, 'FILE_NOT_FOUND', '目录不存在'); }
    if (!st.isDirectory()) return failObj(E.PARAM, 'BAD_PATH', '不是目录');
    const scan = scanDir(abs);
    return okObj({
      dirs: scan.dirs.map((d) => ({ name: d.name, path: d.path, rel: d.rel })),
      files: scan.files.map((f) => ({ name: f.name, rel: f.rel, abs: f.abs, size: f.size, mtime: f.mtime })),
      truncated: scan.truncated,
    });
  }));

  // ==================== workbench:read ====================
  ipcMain.handle('workbench:read', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveBind(args.key, args.rel);
    if (r.err) return r.err;
    let isFile = false;
    try { isFile = fs.existsSync(r.abs) && fs.statSync(r.abs).isFile(); } catch { isFile = false; }
    if (!isFile) return failObj(E.FILE_NOT_FOUND, 'FILE_NOT_FOUND', '文件不存在');
    let content;
    try { content = fs.readFileSync(r.abs, 'utf-8'); } catch { return failObj(E.LOCAL_IO, 'LOCAL_IO', '文件读取失败'); }
    return okObj({ content });
  }));

  // ==================== workbench:write ====================
  ipcMain.handle('workbench:write', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveBind(args.key, args.rel);
    if (r.err) return r.err;
    const content = String(args.content == null ? '' : args.content);
    try {
      fs.mkdirSync(path.dirname(r.abs), { recursive: true });
      fs.writeFileSync(r.abs, content, 'utf-8');
    } catch { return failObj(E.LOCAL_IO, 'LOCAL_IO', '文件写入失败'); }
    let mtime = 0;
    try { mtime = fs.statSync(r.abs).mtimeMs; } catch {}
    return okObj({ mtime });
  }));

  // ==================== workbench:create ====================
  ipcMain.handle('workbench:create', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveBind(args.key, args.rel);
    if (r.err) return r.err;
    if (fs.existsSync(r.abs)) return failObj(E.PARAM, 'EXISTS', '文件已存在');
    const content = String(args.content == null ? '' : args.content);
    try {
      fs.mkdirSync(path.dirname(r.abs), { recursive: true });
      fs.writeFileSync(r.abs, content, { encoding: 'utf-8', flag: 'wx' }); // wx = 不覆盖（原子）
    } catch (e) {
      if (e && e.code === 'EEXIST') return failObj(E.PARAM, 'EXISTS', '文件已存在');
      return failObj(E.LOCAL_IO, 'LOCAL_IO', '文件创建失败');
    }
    return okObj({});
  }));

  // ==================== workbench:reveal ====================
  // v2.19 B6：右击文档「打开所在文件夹」——只做「定位」，不改任何文件。
  //   参数：{ key?, rel }。key ∈ KEYS（日记/摘抄/会议/待办）→ 走 resolveBind（工作台绑定路径）；
  //   否则（key 缺省，如库内普通文档）→ 以 activeLib 为根，复用同一套 isInside + insideAnyRoot 守卫。
  //   ★ 成功只调 shell.showItemInFolder(abs)：Windows = 资源管理器选中该文件；macOS = Finder reveal
  //     （语义天然一致，无需分平台代码）。shell 由 ctx 注入（本模块内零 require('electron')）。
  /* V219_B6_REVEAL_BEGIN */
  ipcMain.handle('workbench:reveal', (_e, args) => guard(async () => {
    args = args || {};
    const rel = String(args.rel == null ? '' : args.rel);
    const key = (args.key == null) ? '' : String(args.key);
    let abs = '';
    if (KEYS.indexOf(key) >= 0) {
      const r = resolveBind(key, rel); // 工作台文档：含 isInside + insideAnyRoot 双守卫
      if (r.err) return r.err;
      abs = r.abs;
    } else {
      const lib = ctx.activeLib ? ctx.activeLib() : null; // 库内文档：以当前库为根
      if (!lib || !lib.path) return failObj(E.PARAM, 'NO_BASE', '未打开文档库');
      const v = validateRel(rel);
      if (!v.ok) {
        return failObj(
          v.reason === 'empty' ? E.PARAM : E.PATH_ESCAPE,
          v.reason === 'empty' ? 'BAD_REL' : 'PATH_ESCAPE',
          v.reason === 'empty' ? 'rel 不能为空' : '路径越界，已拒绝'
        );
      }
      abs = path.resolve(lib.path, v.rel);
      if (!isInside(lib.path, abs)) return failObj(E.PATH_ESCAPE, 'PATH_ESCAPE');
      if (!insideAnyRoot(ctx, abs)) return failObj(E.PATH_ESCAPE, 'PATH_ESCAPE'); // 双保险
    }
    let isFile = false;
    try { isFile = fs.existsSync(abs) && fs.statSync(abs).isFile(); } catch { isFile = false; }
    /* V3_S01_REVEAL_DIR_BEGIN */
    // v3.0 外壳批次（REQ-S01 / 反馈 #1）：目录也要能「打开文件夹位置」。
    //   ★ 为什么必须在**既有通道内**加分支，不开新通道：main.js 的 `ipcMain.handle(` 计数有硬门禁 33
    //     （_check_v219_b6.js A1），新开通道会同时动 33 与 workbench 8 通道两个钉子，收益为零。
    //   ★ 语义分工（不混用）：
    //     文件 → shell.showItemInFolder(abs)：资源管理器**选中**该文件（Windows）/ Finder reveal（macOS）。
    //     目录 → shell.openPath(abs)       ：把该目录**打开**成窗口。
    //     反例：openPath(目录) 对「定位文件」是错语义（不选中只打开父目录）；
    //          定位 API 对目录的跨平台行为不一致（部分实现打开父目录并选中子目录，部分返回空串不报错，
    //          用户看不到任何反应）→ 故目录一律 openPath，文件一律定位 API，另加反向钉防混用。
    //   ★ 安全：openPath 只接受路径，不接受参数也不经 shell 解释器，但**仍必须过上面同一套
    //     isInside + insideAnyRoot 双守卫**（本分支在守卫之后，abs 已可信）——绝不因为「是目录」就放宽。
    //   ★★ openPath 返回 string：'' = 成功，非空 = 系统错误文案。
    //     失败文案**一律回固定串，绝不回传原始 errMsg**（B-1 整改）：
    //       redactSecrets 只脱敏密钥类 token，**不处理文件路径**（实测 'EACCES ... open
    //       D:/客户资料/张三的合同/' 原样返回）→ 拿它「脱敏后回传」等于把用户的绝对路径
    //       （往往含真实姓名、客户名、项目代号）送到渲染层，再被 toast / 日志带出去。
    //       固定串足以让用户知道「打不开」，具体原因写进 diag（主进程侧，不进渲染层）。
    let isDir = false;
    try { isDir = fs.existsSync(abs) && fs.statSync(abs).isDirectory(); } catch { isDir = false; }
    if (!isFile && !isDir) return failObj(E.FILE_NOT_FOUND, 'FILE_NOT_FOUND', '文件或文件夹不存在');
    const sh = ctx.shell;
    if (!sh) return failObj(E.UNKNOWN, 'NO_SHELL', '当前环境不支持打开位置');
    if (isDir) {
      if (typeof sh.openPath !== 'function') return failObj(E.UNKNOWN, 'NO_SHELL', '当前环境不支持打开文件夹');
      let errMsg = '';
      try { errMsg = sh.openPath(abs); } catch (e) {
        diag('reveal 目录分支 openPath 抛错：' + ((e && e.message) || String(e)));
        return failObj(E.LOCAL_IO, 'LOCAL_IO', '打开文件夹失败');
      }
      // openPath 约定：成功 resolve ''；失败 resolve 一段错误说明（**不 reject**）→ 必须显式判空串。
      if (typeof errMsg === 'string' && errMsg) {
        diag('reveal 目录分支 openPath 返回错误文案（不回传渲染层）：' + errMsg);
        return failObj(E.LOCAL_IO, 'LOCAL_IO', '打开文件夹失败');
      }
      return okObj({ kind: 'dir' });
    }
    /* V3_S01_REVEAL_DIR_END */
    if (typeof sh.showItemInFolder !== 'function') {
      return failObj(E.UNKNOWN, 'NO_SHELL', '当前环境不支持定位文件');
    }
    try { sh.showItemInFolder(abs); } catch (e) {
      return failObj(E.LOCAL_IO, 'LOCAL_IO', redactSecrets((e && e.message) || '打开所在文件夹失败'));
    }
    return okObj({});
  }));
  /* V219_B6_REVEAL_END */

  return { okObj, failObj };
}

module.exports = {
  register,
  // 门禁单元测试入口（派单稿 §5 / §7.7：「四个口径收敛到一处」并导出给门禁）
  __internals: {
    isInside,
    caseFold,
    validateRel,
    scanDir,
    computeCount,
    workbenchPathOf,
    isBound,
    allowedRoots,
    insideAnyRoot,
    KEYS,
    LABELS,
    DEF_PATH,
    SKIP_DIRS,
    MAX_SCAN_DEPTH,
    MAX_FILES,
  },
};
