'use strict';
// git/index.js —— v2.15 M3：库内 Git 提交 / 推送（作用于当前激活库目录）
//
// 挂载方式与 sync/ai/history/prompts 同口径：main.js 只 `require('./git/index').register(ipcMain, ctx)`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（4 条通道全在本模块内 register）。
//
// ★ 复用口径（绝不重写 git 动作）：本模块 `require('../sync/git-engine')`，提交/推送一律走它的
//   cliCommitAll / cliPush / collectChanges / ensureRepo / hasRepo / listHistory；本模块**不 require
//   'child_process'、不自己 spawn**。少量“当前分支/远端”读取走 sync/gitcli 的 spawnGit 封装（亦是复用）。
//
// 4 条通道（统一响应 { ok, code?, error? }，错误码复用 sync/errors 的 E.*）：
//   git:status → { ok, isRepo, branch, changes:{added,modified,deleted}, ahead, behind }
//   git:commit { message } → { ok, sha7, message }（无改动 → E.NO_CHANGES「没有需要提交的改动」）
//   git:push  → { ok, branch }
//   git:log   → { ok, commits:[{ sha7, subject, date }] }（最近 20 条）
//
// 安全：提交信息折叠换行/限长/拒绝以 '-' 开头（防被当 git 选项）；所有错误过 redactSecrets 后回传。

const gitEngine = require('../sync/git-engine');
const gitcli = require('../sync/gitcli');
const { E, redactSecrets } = require('../sync/errors');

/* v2.15_M3_GIT_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / 模块外变量，供门禁 new Function / require 抽取真跑）----
const COMMIT_MSG_MAX = 200;

// 提交信息清洗：折叠 CR/LF 与连续空白（防多行/注入）→ 去首尾 → 限长 → 拒绝以 '-' 开头（防选项注入）
function sanitizeCommitMessage(msg) {
  const s = String(msg == null ? '' : msg).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) return { ok: false, error: '提交信息不能为空' };
  if (s.length > COMMIT_MSG_MAX) return { ok: false, error: '提交信息最多 ' + COMMIT_MSG_MAX + ' 个字' };
  if (s[0] === '-') return { ok: false, error: '提交信息不能以 - 开头' };
  return { ok: true, message: s };
}
/* v2.15_M3_GIT_PURE_END */

function register(ipcMain, ctx) {
  const diag = (m) => { try { ctx.diag('[git] ' + redactSecrets(m)); } catch {} };
  const fail = (code, message) => ({ ok: false, code: code, error: message });
  function lib() { const l = ctx.activeLib(); return (l && l.path) ? l : null; }

  // 当前分支（走 gitcli 封装；detached / 无 commit → ''）
  async function currentBranch(dir) {
    const r = await gitcli.spawnGit(['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: dir });
    const b = (r && r.code === 0) ? String(r.stdout || '').trim() : '';
    return (b && b !== 'HEAD') ? b : '';
  }

  ipcMain.handle('git:status', async () => {
    const l = lib();
    if (!l) return fail(E.PARAM, '未选择文档库');
    const dir = l.path;
    let isRepo = false;
    try { isRepo = await gitEngine.hasRepo(dir); } catch (e) { diag('hasRepo 失败: ' + (e && e.message)); }
    if (!isRepo) {
      return { ok: true, isRepo: false, branch: '', changes: { added: [], modified: [], deleted: [] }, ahead: 0, behind: 0 };
    }
    let ch = { added: [], modified: [], deleted: [] };
    try { ch = await gitEngine.collectChanges(dir); } catch (e) { diag('collectChanges 失败: ' + (e && e.message)); }
    const branch = await currentBranch(dir);
    let ahead = 0, behind = 0;
    if (branch) {
      const r = await gitcli.spawnGit(['rev-list', '--left-right', '--count', 'origin/' + branch + '...HEAD'], { cwd: dir });
      if (r && r.code === 0) {
        const m = String(r.stdout || '').trim().split(/\s+/);
        behind = Number(m[0]) || 0; // 左 = 仅远端有（落后）
        ahead = Number(m[1]) || 0;  // 右 = 仅本地有（领先）
      }
    }
    return {
      ok: true, isRepo: true, branch,
      changes: { added: ch.added || [], modified: ch.modified || [], deleted: ch.deleted || [] },
      ahead, behind,
    };
  });

  ipcMain.handle('git:commit', async (_e, args) => {
    const l = lib();
    if (!l) return fail(E.PARAM, '未选择文档库');
    const dir = l.path;
    const v = sanitizeCommitMessage(args && args.message);
    if (!v.ok) return fail(E.PARAM, v.error);
    // 非 git 仓库 → 按需初始化（本地库，无远端；远端绑定仍由 sync 设置负责）
    let isRepo = false;
    try { isRepo = await gitEngine.hasRepo(dir); } catch (e) { diag('hasRepo 失败: ' + (e && e.message)); }
    if (!isRepo) {
      try { await gitEngine.ensureRepo({ dir, branch: 'main' }); }
      catch (e) { return fail(E.UNKNOWN, '初始化 git 仓库失败：' + redactSecrets((e && e.message) || String(e))); }
    }
    let ch = null;
    try { ch = await gitEngine.collectChanges(dir); }
    catch (e) { return fail(E.LOCAL_IO, '读取改动失败：' + redactSecrets((e && e.message) || String(e))); }
    if (!ch || !ch.dirty) return fail(E.NO_CHANGES, '没有需要提交的改动');
    try { await gitEngine.cliCommitAll(dir, v.message); }
    catch (e) { return fail((e && e.code) || E.UNKNOWN, redactSecrets((e && e.message) || String(e))); }
    let sha7 = '';
    try { const s = await gitEngine.cliHeadSha(dir); sha7 = s ? String(s).slice(0, 7) : ''; } catch (e) { diag('读 HEAD 失败: ' + (e && e.message)); }
    diag('已提交 ' + sha7 + '：' + v.message);
    return { ok: true, sha7, message: v.message };
  });

  ipcMain.handle('git:push', async () => {
    const l = lib();
    if (!l) return fail(E.PARAM, '未选择文档库');
    const dir = l.path;
    let isRepo = false;
    try { isRepo = await gitEngine.hasRepo(dir); } catch (e) { diag('hasRepo 失败: ' + (e && e.message)); }
    if (!isRepo) return fail(E.PARAM, '当前文档库不是 git 仓库，请先提交');
    const branch = await currentBranch(dir);
    if (!branch) return fail(E.PARAM, '当前仓库没有已检出的分支，无法推送');
    // 无远端 → 可读错误（不抛裸异常）
    const rem = await gitcli.spawnGit(['remote'], { cwd: dir });
    const names = (rem && rem.code === 0) ? String(rem.stdout || '').split('\n').map((s) => s.trim()) : [];
    if (names.indexOf('origin') < 0) {
      return fail(E.NOT_CONFIGURED, '当前仓库未配置远端（origin），请先在「同步设置」里绑定远端仓库');
    }
    try { await gitEngine.cliPush(dir, branch); }
    catch (e) { return fail((e && e.code) || E.UNKNOWN, redactSecrets((e && e.message) || String(e))); }
    diag('已推送到 origin/' + branch);
    return { ok: true, branch };
  });

  ipcMain.handle('git:log', async () => {
    const l = lib();
    if (!l) return fail(E.PARAM, '未选择文档库');
    const dir = l.path;
    let isRepo = false;
    try { isRepo = await gitEngine.hasRepo(dir); } catch (e) { diag('hasRepo 失败: ' + (e && e.message)); }
    if (!isRepo) return { ok: true, commits: [] };
    const branch = await currentBranch(dir);
    let commits = [];
    try {
      const rows = await gitEngine.listHistory({ dir, branch: branch || 'HEAD', limit: 20 });
      commits = rows.map((c) => ({ sha7: String(c.sha || '').slice(0, 7), subject: c.message, date: c.date }));
    } catch (e) { diag('log 读取失败: ' + (e && e.message)); }
    return { ok: true, commits };
  });

  diag('已挂载（4 通道：status / commit / push / log）');
}

module.exports = { register, COMMIT_MSG_MAX, sanitizeCommitMessage };
