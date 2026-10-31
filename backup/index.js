'use strict';
// backup/index.js —— v3.6 R3：每日定时全库备份（竞品对标：Joplin/思源均有备份恢复，拾穗此前只有
//   单文档版本快照（history/，≤50 个/篇），误删整个文件夹无法兜底）。
//
// 挂载方式与 history/sync 同口径：main.js 只 `require('./backup/index').register(ipcMain, backupCtx())`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 36 不变**（3 条通道全在本模块内 register）。
//
// 3 条通道：
//   backup:now      { libraryId }            → 立即备份该库（覆盖当日）→ { dir, files }
//   backup:list     ()                       → 各库 { libraryId, name, last, count }
//   backup:openDir  { libraryId }            → 打开该库备份文件夹
//
// 调度（register 返回值 .start()，main.js whenReady 里调一次）：
//   启动后延迟 30s 首查（避开启动 IO 峰值），此后每 60min 轮询；每库每天至多 1 份，
//   已存在当日备份则跳过（同日重复启动不重复备份）。完成后经 ctx.notice 提示（不打断、不弹窗）；
//   失败静默记 diag，下次轮询/启动重试。
//
// 存储布局：<userData>/backups/<libraryId>/<YYYY-MM-DD>/（**整库文件夹副本**，不用 zip——
//   零新增依赖、恢复即复制回库目录，无需解压步骤；忽略规则：隐藏目录/文件（.git 等）不备份）
//   保留窗口：每库最近 BACKUP_KEEP(14) 份，超出按日期从最旧删起。
//   原子性：先拷到 <date>.partial，成功后 rename 成 <date>——半途中断的残留不会以假乱真。

const fs = require('fs');
const path = require('path');

const BACKUP_KEEP = 14;
const BACKUP_INTERVAL_MS = 60 * 60 * 1000;   // 轮询间隔 60min
const BACKUP_FIRST_DELAY_MS = 30 * 1000;     // 启动首查延迟 30s

function dateStr(d) {
  const p2 = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p2(d.getMonth() + 1) + '-' + p2(d.getDate());
}

function backupsRoot(ctx) {
  return path.join(ctx.userDataDir(), 'backups');
}

function libBackupDir(ctx, libraryId) {
  return path.join(backupsRoot(ctx), String(libraryId));
}

// 列某库已有备份（日期目录名倒序，新→旧；.partial 残留不计）
function listBackups(ctx, libraryId) {
  const dir = libBackupDir(ctx, libraryId);
  let entries = [];
  try { entries = fs.readdirSync(dir); } catch { return []; }
  return entries
    .filter((n) => /^\d{4}-\d{2}-\d{2}$/.test(n))
    .sort()
    .reverse();
}

// 整库拷贝（忽略隐藏目录/文件）；dst 必须不存在或为空（调用方保证）
function copyLibrary(libPath, dst) {
  fs.mkdirSync(dst, { recursive: true });
  let files = 0;
  const walk = (src, rel) => {
    let entries = [];
    try { entries = fs.readdirSync(src, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue; // .git 等隐藏内容不备份
      const s = path.join(src, e.name);
      const d = path.join(dst, rel ? rel + '/' + e.name : e.name);
      if (e.isDirectory()) {
        fs.mkdirSync(d, { recursive: true });
        walk(s, rel ? rel + '/' + e.name : e.name);
      } else if (e.isFile()) {
        fs.copyFileSync(s, d);
        files++;
      }
    }
  };
  walk(libPath, '');
  return files;
}

function trimOld(ctx, libraryId) {
  const all = listBackups(ctx, libraryId);
  for (let i = BACKUP_KEEP; i < all.length; i++) {
    try { fs.rmSync(path.join(libBackupDir(ctx, libraryId), all[i]), { recursive: true, force: true }); } catch {}
  }
}

// 核心：备份一个库。opts.force=true（手动）时覆盖当日备份。
function backupLib(ctx, lib, opts) {
  if (!lib || !lib.path || !fs.existsSync(lib.path)) return { ok: false, message: '库不存在或目录不可用' };
  const today = dateStr(new Date());
  const dir = libBackupDir(ctx, lib.id);
  // 保留窗口清理与「今天是否已备」无关（v3.6 探针抓出：skip 早退会让超限旧份永远清不掉），
  //   故 trim 提前到 skip 判定之前——手动/自动/跳过三条路径都会跑。
  trimOld(ctx, lib.id);
  if (!opts || !opts.force) {
    try { if (fs.existsSync(path.join(dir, today))) return { ok: true, skipped: true }; } catch {}
  }
  fs.mkdirSync(dir, { recursive: true });
  const partial = path.join(dir, today + '.partial');
  try { fs.rmSync(partial, { recursive: true, force: true }); } catch {}
  let files = 0;
  try {
    files = copyLibrary(lib.path, partial);
    const final = path.join(dir, today);
    if (fs.existsSync(final)) fs.rmSync(final, { recursive: true, force: true }); // 手动备份覆盖当日
    fs.renameSync(partial, final);
  } catch (err) {
    try { fs.rmSync(partial, { recursive: true, force: true }); } catch {}
    return { ok: false, message: (err && err.message) || '备份失败' };
  }
  return { ok: true, dir: path.join(dir, today), files, date: today };
}

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(msg); } catch {} };

  ipcMain.handle('backup:now', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId);
    const r = backupLib(ctx, lib, { force: true });
    if (r.ok && !r.skipped) ctx.notice('已备份〈' + ((lib && lib.name) || '库') + '〉（' + r.files + ' 个文件）');
    return r;
  });

  ipcMain.handle('backup:list', () => {
    const libs = (ctx.settings && ctx.settings.libraries) || [];
    return {
      libs: libs.map((l) => {
        const all = listBackups(ctx, l.id);
        return { libraryId: l.id, name: l.name, last: all[0] || null, count: all.length };
      }),
      root: backupsRoot(ctx),
    };
  });

  ipcMain.handle('backup:openDir', (_e, args) => {
    const lib = ctx.findLib(args && args.libraryId);
    if (!lib) return { ok: false, message: '库不存在' };
    const dir = libBackupDir(ctx, lib.id);
    try { fs.mkdirSync(dir, { recursive: true }); } catch {}
    return ctx.shell.openPath(dir).then((err) => ({ ok: !err, message: err || '' }));
  });

  // 每日自动备份调度：只查「库目录可用」的库；同日已有备份即跳过（backupLib 内部判定）
  function tick() {
    const libs = (ctx.settings && ctx.settings.libraries) || [];
    for (const lib of libs) {
      if (!lib.path || !fs.existsSync(lib.path)) continue;
      const r = backupLib(ctx, lib, { force: false });
      if (r.ok && !r.skipped) {
        ctx.notice('已自动备份〈' + (lib.name || '库') + '〉（' + r.files + ' 个文件）');
        diag('backup: auto ' + lib.id + ' → ' + r.date + ' (' + r.files + ' files)');
      } else if (!r.ok) {
        diag('backup: auto failed ' + lib.id + ': ' + r.message);
      }
    }
  }
  function start() {
    const t1 = setTimeout(tick, BACKUP_FIRST_DELAY_MS);
    const t2 = setInterval(tick, BACKUP_INTERVAL_MS);
    try { t1.unref(); } catch {}
    try { t2.unref(); } catch {}
  }

  diag('backup 模块已挂载（3 通道：backup:now / backup:list / backup:openDir）');
  return { channels: ['backup:now', 'backup:list', 'backup:openDir'], start, tick };
}

module.exports = { register };
