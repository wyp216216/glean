'use strict';
// history/index.js —— v2.14 M3：文档版本快照（本地历史 + 一键回滚）
//
// 挂载方式与 sync/ai 同口径：main.js 只 `require('./history/index').register(ipcMain, ctx)`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（4 条通道全在本模块内 register）。
//
// 存储布局：<userDataDir>/snapshots/<libraryId>/<encodeURIComponent(rel)>/<id>.md
//   · 元数据全部从 `fs.statSync` 派生 —— **不建 index.json**（少一个一致性面，不存在「索引与文件对不上」）
//   · id = 本地时间 `YYYYMMDD-HHmmss-SSS`（毫秒补 3 位）；同名已存在则退避（追加 `-2`、`-3`…）
//   · rel 用 `encodeURIComponent` 整体编成一个目录名 → 天然无路径分隔符；
//     **越界拦截由 validateRel 的「分段 === '..'」在编码之前完成**（编码只负责生成安全目录名）
//
// 4 条通道（统一响应 { ok, code, message, data }，错误码复用 sync/errors 的 E.*）：
//   history:list     { libraryId, rel }        → { rel, items:[{ id, ts, bytes }] } 倒序（新→旧），≤ 50
//   history:read     { libraryId, rel, id }    → { id, text, bytes, words }
//   history:restore  { libraryId, rel, id }    → 先快照「当前磁盘内容」再写回该版本 → { mtime, bytes }
//   history:snapshot { libraryId, rel }        → 手动快照当前磁盘内容 → { id }
//
// 硬性守卫（会被门禁逐条断言）：
//   · 入参校验：rel 非空串；libraryId 必须在 ctx.findLib 找得到；目标必须落在库内（ctx.safeJoin 归一后判定）
//   · 单文件 > SNAP_MAX_BYTES(2MB) 不打快照（静默跳过）
//   · 去重：最新快照内容与本次要存内容逐字节相同 → 不新建，返回既有 id
//   · 裁剪：每篇最多 SNAP_KEEP_MAX(50) 个，超出按 id（时间序）从最旧删起
//   · 自动快照 autoSnapshot 为 **best-effort**：任何异常都吞掉，绝不打断保存
//
// ★ 真机探针方法学（复验必读）：起 app 与跑探针**都**加 `env -u NODE_OPTIONS`。
//   本机 NODE_OPTIONS 挂着 WorkBuddy 的 node-language-shim（broker/safe-delete），会被 Electron 继承并
//   **显著拖慢主进程 fs** —— 同一套量测的中位数：writeFile 614ms → 5616ms、readFile 280ms → 6207ms（约 9 倍）。
//   ⚠ 但**它不会让删除失败**：单独实测 `fs.unlinkSync` 在「默认环境」与「-u NODE_OPTIONS」下均正常
//   （%TEMP% 与 AppData\Roaming 两个位置都测过）。曾把一次「裁剪一个文件都没删」误判成它劫持了 unlink，
//   真因是**去重分支提前 return 跳过了 trim**（已修，见 writeSnapshot）—— 记录在此避免后人重复误判。
//   裁剪失败仍必须留 diag 痕迹：环境 / 文件锁 / 权限问题才不会无声无息。

const fs = require('fs');
const path = require('path');
const { E, redactSecrets } = require('../sync/errors');

/* v2.14_M3_HISTORY_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 path / fs / 模块外变量，供门禁 new Function 抽取真跑）----
const SNAP_MAX_BYTES = 2 * 1024 * 1024; // 单文件 > 2MB 不打快照（静默跳过）
const SNAP_KEEP_MAX = 50;               // 每篇最多保留 50 个快照

// rel 合法性（纯字符串判定，不依赖 path）：拒绝 空/非串/NUL/以 / 或 \ 开头/盘符(C:)/**任一段 === '..'**
//   ★ 判据是「按 / 与 \ 切段后任一段 === '..'」，**不是**子串匹配 —— 否则 `a..b.md` / `note..2026.md`
//     这类合法文件名会被静默打回（用户表现为「这篇文档就是没有历史版本」）。
function validateRel(rel) {
  if (typeof rel !== 'string' || !rel.trim()) return { ok: false, reason: 'empty' };
  const s = rel.trim();
  if (s.indexOf('\0') >= 0) return { ok: false, reason: 'escape' };
  if (s[0] === '/' || s[0] === '\\') return { ok: false, reason: 'escape' };
  if (s.length >= 2 && s[1] === ':') return { ok: false, reason: 'escape' }; // Windows 盘符 C:\ C:/
  if (s.split(/[\\/]+/).indexOf('..') >= 0) return { ok: false, reason: 'escape' }; // 段判定，非子串
  return { ok: true, rel: s };
}

// 快照目录名 = encodeURIComponent(rel) 整体编成一个目录名（**纯编码职责，不承担越界拦截**）
//   · encodeURIComponent 把 / \ 分别编成 %2F %5C → 结果天然不含路径分隔符
//   · 不对编码串做 `..` 子串判定：`.` 是非保留字符不会被编码（`a..b.md` 编码后仍是 `a..b.md`），
//     在此拦 `..` 会把合法文件名静默打回 —— 越界拦截统一由 validateRel 在编码之前完成。
function snapDirName(rel) {
  return encodeURIComponent(String(rel));
}

// 本地时间 id：YYYYMMDD-HHmmss-SSS（毫秒补 3 位；n>1 时追加 -n）
function snapId(date, n) {
  const d = (date instanceof Date) ? date : new Date(date == null ? Date.now() : date);
  const p = (x, w) => String(x).padStart(w, '0');
  const base = p(d.getFullYear(), 4) + p(d.getMonth() + 1, 2) + p(d.getDate(), 2)
    + '-' + p(d.getHours(), 2) + p(d.getMinutes(), 2) + p(d.getSeconds(), 2)
    + '-' + p(d.getMilliseconds(), 3);
  return (n && n > 1) ? base + '-' + n : base;
}

// 快照 id 合法性（id 参与路径拼接前先校验，防穿越）
const SNAP_ID_RE = /^[0-9]{8}-[0-9]{6}-[0-9]{3}(-[0-9]+)?$/;
function isValidSnapId(id) { return SNAP_ID_RE.test(String(id)); }

// 时间序比较：前 19 位为本地时间戳，相同则比 -n 后缀（数值）→ 保证裁剪/排序按时间序稳定
function compareSnapId(a, b) {
  const A = String(a), B = String(b);
  const ba = A.slice(0, 19), bb = B.slice(0, 19);
  if (ba !== bb) return ba < bb ? -1 : 1;
  const na = A.length > 19 ? (parseInt(A.slice(20), 10) || 1) : 1;
  const nb = B.length > 19 ? (parseInt(B.slice(20), 10) || 1) : 1;
  return na - nb;
}
/* v2.14_M3_HISTORY_PURE_END */

// 字数口径与 main.js docWordCount 一致（非空白字符数）
function countWords(text) {
  return String(text == null ? '' : text).replace(/\s/g, '').length;
}

function overflowErr() {
  const e = new Error('路径越界，已拒绝');
  e.code = E.PATH_ESCAPE;
  return e;
}

// 快照目录绝对路径；libraryId / rel 任一非法即抛 PATH_ESCAPE
//   ★ 越界拦截在此（编码**之前**）用段判定做掉；snapDirName 只负责编码。
function snapDirOf(userDataDir, libraryId, rel) {
  const lid = String(libraryId == null ? '' : libraryId);
  if (!lid || /[\\/]/.test(lid) || lid === '..') throw overflowErr();
  const v = validateRel(rel);
  if (!v.ok) throw overflowErr();
  return path.join(String(userDataDir), 'snapshots', lid, snapDirName(v.rel));
}

// 列快照（纯 statSync 派生；倒序 = 新→旧）
function listSnapItems(dir) {
  let names = [];
  try { names = fs.readdirSync(dir); } catch { return []; }
  const items = [];
  for (const n of names) {
    if (!/\.md$/.test(n)) continue;
    const id = n.slice(0, -3);
    if (!isValidSnapId(id)) continue;
    let st;
    try { st = fs.statSync(path.join(dir, n)); } catch { continue; }
    if (!st.isFile()) continue;
    items.push({ id, ts: Math.round(st.mtimeMs), bytes: st.size });
  }
  items.sort((a, b) => compareSnapId(b.id, a.id));
  return items;
}

// 模块作用域诊断钩子：register 时注入 ctx.diag；未注入时 no-op（单测/纯函数环境静默）。
//   深层函数（trimSnapItems 等）拿不到 ctx，靠它留痕；但钩子自身异常同样被吞（best-effort）。
let diagHook = null;
function emitDiag(msg) {
  try { if (diagHook) diagHook(msg); } catch {}
}

// 裁剪：仅保留最新 SNAP_KEEP_MAX 个（按 id 时间序从最旧删）
//   ★ 删除失败**必须留痕**（emitDiag）：对外宣称「最多 50 份」，删失败却静默就是**承诺与行为
//     不一致且不可诊断**（环境 / 文件锁 / 权限都可能让 unlink 失败）。行为仍 best-effort（不抛），
//     但绝不静默 —— 这也是「静默失败」类缺陷的通用处置：吞异常 + 留痕。
function trimSnapItems(dir) {
  const items = listSnapItems(dir); // 新→旧
  for (let i = SNAP_KEEP_MAX; i < items.length; i++) {
    try {
      fs.unlinkSync(path.join(dir, items[i].id + '.md'));
    } catch (e) {
      emitDiag('[history] 快照裁剪失败 ' + items[i].id + ' : ' + (e && e.message));
    }
  }
}

// 写一个快照；返回 { id, dedup, bytes } 或 { skipped:'too-large', bytes }
//   · > SNAP_MAX_BYTES → 静默跳过（不落盘）
//   · 最新快照逐字节相同 → 复用既有 id（不新建）
function writeSnapshot(userDataDir, libraryId, rel, text) {
  const content = String(text == null ? '' : text);
  const bytes = Buffer.byteLength(content, 'utf-8');
  if (bytes > SNAP_MAX_BYTES) return { skipped: 'too-large', bytes };
  const dir = snapDirOf(userDataDir, libraryId, rel);
  fs.mkdirSync(dir, { recursive: true });
  // ★ 先裁剪（自愈）：即便此前因锁/权限/杀进程残留导致超限，也先收敛回 SNAP_KEEP_MAX，
  //   再去重判断 —— 保证「去重命中提前 return」这条路径同样让上限回到 50（不会永久卡在 >50）。
  trimSnapItems(dir);
  const latest = listSnapItems(dir)[0];
  if (latest) {
    try {
      if (fs.readFileSync(path.join(dir, latest.id + '.md'), 'utf-8') === content) {
        return { id: latest.id, dedup: true, bytes };
      }
    } catch {}
  }
  const base = snapId(new Date());
  let id = base, n = 1;
  while (fs.existsSync(path.join(dir, id + '.md'))) { n += 1; id = base + '-' + n; }
  fs.writeFileSync(path.join(dir, id + '.md'), content, 'utf-8');
  trimSnapItems(dir); // 新增后可能 51 → 再裁一次
  return { id, dedup: false, bytes };
}

// ==================== 自动快照（供 main.js 写盘前调用） ====================
// best-effort：任何异常都吞掉，绝不打断保存。
// 触发条件：目标文件**已存在** && 新内容 !== 磁盘旧内容 → 对**旧内容**打快照。
function autoSnapshot(ctx, lib, rel, newText, absPath) {
  try {
    if (!ctx || !lib || !lib.id || !rel || !absPath) return null;
    let oldText;
    try {
      if (!fs.existsSync(absPath) || !fs.statSync(absPath).isFile()) return null; // 文件不存在 → 跳过
      oldText = fs.readFileSync(absPath, 'utf-8');                                 // 旧内容 = 读一次盘
    } catch { return null; }                                                       // 读失败 → 跳过
    const newStr = String(newText == null ? '' : newText);
    if (oldText === newStr) return null; // 内容没变 → 不打
    const w = writeSnapshot(ctx.userDataDir(), lib.id, rel, oldText);
    if (w && !w.skipped) {
      try { ctx.diag('[history] 自动快照 ' + rel + ' → ' + w.id + (w.dedup ? '（复用）' : '')); } catch {}
      return w.id;
    }
    return null;
  } catch {
    return null; // 兜底：绝不让快照异常影响保存主流程
  }
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(redactSecrets(msg)); } catch {} };
  diagHook = diag; // 注入模块作用域钩子：trimSnapItems 等深层函数据此留痕（裁剪失败可诊断）
  function ok(data) { return { ok: true, code: 0, message: '成功', data }; }
  function fail(code, message, data) {
    return { ok: false, code, message: message || '失败', data: data === undefined ? null : data };
  }
  async function guard(fn) {
    try {
      return await fn();
    } catch (e) {
      if (e && typeof e.code === 'number') return fail(e.code, e.message, e.data);
      return fail(E.UNKNOWN, redactSecrets((e && e.message) || String(e)));
    }
  }

  const userDataDir = () => ctx.userDataDir();

  // 公共前置：库存在 + rel 合法 + 落在库内（safeJoin 归一后判定）
  function resolveDoc(libraryId, rel) {
    const v = validateRel(rel);
    if (!v.ok) {
      return { err: fail(v.reason === 'empty' ? E.PARAM : E.PATH_ESCAPE,
        v.reason === 'empty' ? 'rel 不合法' : '路径越界，已拒绝') };
    }
    const lib = (typeof libraryId === 'string' && libraryId) ? ctx.findLib(libraryId) : null;
    if (!lib || !lib.path) return { err: fail(E.LOCAL_IO, '文档库不存在') };
    let abs;
    try { abs = ctx.safeJoin(lib.path, v.rel); } catch { return { err: fail(E.PATH_ESCAPE, '路径越界，已拒绝') }; }
    return { lib, rel: v.rel, abs };
  }

  // ==================== history:list ====================
  ipcMain.handle('history:list', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveDoc(args.libraryId, args.rel);
    if (r.err) return r.err;
    let dir;
    try { dir = snapDirOf(userDataDir(), r.lib.id, r.rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    const items = listSnapItems(dir).slice(0, SNAP_KEEP_MAX);
    return ok({ rel: r.rel, items });
  }));

  // ==================== history:read ====================
  ipcMain.handle('history:read', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveDoc(args.libraryId, args.rel);
    if (r.err) return r.err;
    const id = String(args.id || '');
    if (!isValidSnapId(id)) return fail(E.PARAM, '快照 id 不合法');
    let dir;
    try { dir = snapDirOf(userDataDir(), r.lib.id, r.rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    const file = path.join(dir, id + '.md');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return fail(E.FILE_NOT_FOUND, '该版本不存在');
    let text;
    try { text = fs.readFileSync(file, 'utf-8'); } catch { return fail(E.LOCAL_IO, '版本读取失败'); }
    return ok({ id, text, bytes: Buffer.byteLength(text, 'utf-8'), words: countWords(text) });
  }));

  // ==================== history:restore ====================
  // ★ 顺序是门禁断言点：先把「当前磁盘内容」打一次快照（保证回滚本身可撤），再写回该版本。
  ipcMain.handle('history:restore', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveDoc(args.libraryId, args.rel);
    if (r.err) return r.err;
    const id = String(args.id || '');
    if (!isValidSnapId(id)) return fail(E.PARAM, '快照 id 不合法');
    let dir;
    try { dir = snapDirOf(userDataDir(), r.lib.id, r.rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    const file = path.join(dir, id + '.md');
    if (!fs.existsSync(file) || !fs.statSync(file).isFile()) return fail(E.FILE_NOT_FOUND, '该版本不存在');
    let text;
    try { text = fs.readFileSync(file, 'utf-8'); } catch { return fail(E.LOCAL_IO, '版本读取失败'); }
    // (1) 先快照当前磁盘内容（回滚可撤；失败不阻断本次回滚）
    try {
      if (fs.existsSync(r.abs) && fs.statSync(r.abs).isFile()) {
        writeSnapshot(userDataDir(), r.lib.id, r.rel, fs.readFileSync(r.abs, 'utf-8'));
      }
    } catch {}
    // (2) 再写回该版本
    try {
      fs.mkdirSync(path.dirname(r.abs), { recursive: true });
      fs.writeFileSync(r.abs, text, 'utf-8');
    } catch { return fail(E.LOCAL_IO, '文档写入失败'); }
    diag('[history] 回滚 ' + r.rel + ' ← ' + id);
    return ok({ mtime: fs.statSync(r.abs).mtimeMs, bytes: Buffer.byteLength(text, 'utf-8') });
  }));

  // ==================== history:snapshot（手动） ====================
  ipcMain.handle('history:snapshot', (_e, args) => guard(async () => {
    args = args || {};
    const r = resolveDoc(args.libraryId, args.rel);
    if (r.err) return r.err;
    if (!fs.existsSync(r.abs) || !fs.statSync(r.abs).isFile()) return fail(E.FILE_NOT_FOUND, '文档不存在');
    let text;
    try { text = fs.readFileSync(r.abs, 'utf-8'); } catch { return fail(E.LOCAL_IO, '文档读取失败'); }
    let w;
    try { w = writeSnapshot(userDataDir(), r.lib.id, r.rel, text); } catch (e) { throw e; }
    if (w.skipped) return fail(E.PARAM, '文档过大，未创建快照');
    diag('[history] 手动快照 ' + r.rel + ' → ' + w.id + (w.dedup ? '（复用）' : ''));
    return ok({ id: w.id });
  }));

  // 供内部 / 手动快照复用
  const takeSnapshot = (libraryId, rel, text) => writeSnapshot(userDataDir(), libraryId, rel, text);
  return { ok, fail, takeSnapshot, autoSnapshot };
}

module.exports = { register, autoSnapshot };
