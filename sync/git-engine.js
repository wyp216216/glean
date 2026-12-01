'use strict';
// sync/git-engine.js —— isomorphic-git 同步引擎
// 流程与状态机规格：设计文档 §5.1 / §5.5；冲突行为 §5.4（动作执行在 applyPlan）。
// 红线：凭据仅经 onAuth 内存态注入（remote URL 永远干净）；任何错误 message 出本模块前过 redactSecrets。
//
// 偏差记录（相对设计文档 §5.1「fetch 120s 超时」）：isomorphic-git 的 http 层不支持 abort，
// Promise.race 假超时后真实操作仍在写工作区，比超时不敏感更危险——改为不做主动超时，
// 依赖底层 socket 错误 + inFlight 防重入保护，已同步回传主理人记录。

const path = require('path');
const fs = require('fs');
const git = require('isomorphic-git');
const http = require('isomorphic-git/http/node');
const { planThreeWay } = require('./merge-plan');
const { E, redactSecrets } = require('./errors');
const gitcli = require('./gitcli');
// v3.0 批 9b-1（REQ-2510）：素材顶层目录判据（唯一真源在 storyboard/index.js，本处只复用，不另写一套）
//   依赖方向单向：sync/git-engine → storyboard/index → sync/errors（无环）。
const { isMaterialRel } = require('../storyboard/index');

const AUTHOR = { name: '摘抄集同步', email: 'sync@excerpt.local' };
const GITIGNORE = ['Desktop.ini', 'Thumbs.db', '$RECYCLE.BIN/', '*.tmp', '~$*'].join('\n') + '\n';

function makeErr(code, message, data) {
  const e = new Error(redactSecrets(message));
  e.code = code;
  if (data !== undefined) e.data = data;
  return e;
}

function authCallback(platform, token, username) {
  // GitHub PAT 标准用法：任意 username + token 作 password；凭据不进 .git/config
  // Gitee：username 须为 Gitee 账号（未存则退化为 token 本身），password = 私人令牌
  return () => (platform === 'gitee'
    ? { username: username || token, password: token }
    : { username: 'x-access-token', password: token });
}

// 认证回调统一入口（token 与 Gitee 账密二选一；§10.2 认证矩阵）
function makeOnAuth({ platform, token, passwordAuth }) {
  if (token) return authCallback(platform, token, passwordAuth && passwordAuth.username);
  if (passwordAuth && passwordAuth.username && passwordAuth.password) {
    const u = passwordAuth.username;
    const p = passwordAuth.password;
    return () => ({ username: u, password: p });
  }
  return undefined;
}

// HTTPS remote URL（token/password 模式；ssh 模式走 gitcli.sshRemoteUrl）
function remoteUrl(platform, owner, repo) {
  const host = platform === 'gitee' ? 'gitee.com' : 'github.com';
  return 'https://' + host + '/' + owner + '/' + repo + '.git';
}

function fmtNow() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate())
    + ' ' + p(d.getHours()) + ':' + p(d.getMinutes());
}

function fmtStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

// git 异常 → 冻结错误码（§4.1）
function classifyGitError(e, opLabel) {
  const statusCode = (e && e.data && e.data.statusCode) || (e && e.statusCode) || null;
  const name = (e && e.name) || '';
  const msg = String((e && e.message) || e);
  if (name === 'MergeConflictError' || name === 'MergeNotSupportedError' || name === 'CheckoutConflictError') {
        // 交给上层走手动合并 / 明确提示（不该进这里，防御用）
    return makeErr(6001, '本地存在需要人工处理的合并冲突');
  }
  if (statusCode === 401) return makeErr(3001, 'Token 无效或已过期，请重新粘贴 PAT');
  if (statusCode === 403) return makeErr(3002, '权限不足：请检查 Token 是否勾选该仓库并授予 Contents 读写');
  if (statusCode === 404) return makeErr(4001, '仓库不存在（检查用户名/仓库名拼写与可见性）');
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|network|socket/i.test(msg)) {
    return makeErr(2002, '网络不可达，请检查网络或代理设置');
  }
  return makeErr(9001, opLabel + '失败：' + msg);
}

// ---------- 基础操作 ----------

// index.lock 残留清理（§5.5：进程被杀后的恢复）
function clearIndexLock(dir) {
  const lock = path.join(dir, '.git', 'index.lock');
  try {
    if (fs.existsSync(lock)) fs.unlinkSync(lock);
  } catch {}
}

async function ensureRepo({ dir, owner, repo, branch }) {
  clearIndexLock(dir);
  const existed = fs.existsSync(path.join(dir, '.git'));
  if (!existed) {
    await git.init({ fs, dir, defaultBranch: branch });
    await git.setConfig({ fs, dir, path: 'user.name', value: AUTHOR.name });
    await git.setConfig({ fs, dir, path: 'user.email', value: AUTHOR.email });
  }
  // .gitignore 以点开头，scanTree 不展示（main.js 跳过点文件）；让 git 忽略系统噪声文件
  const gi = path.join(dir, '.gitignore');
  if (!fs.existsSync(gi)) {
    try { fs.writeFileSync(gi, GITIGNORE, 'utf-8'); } catch {}
  }
  try {
    const remotes = await git.listRemotes({ fs, dir });
    // v2.15 M3：仅当确有 owner/repo 时才建 origin（否则会写出 https://github.com/undefined/undefined.git 这种坏远端）。
    // 既有同步调用方恒传 owner/repo，故此守卫对其零影响；仅本地初始化场景（git:commit 按需）受益。
    if (owner && repo && !remotes.some((r) => r.remote === 'origin')) {
      // remote URL 永远干净，凭据走 onAuth（§2.3 红线）
      await git.addRemote({ fs, dir, remote: 'origin', url: remoteUrl(owner, repo) });
    }
  } catch {}
  return { existed };
}

async function fetchOrigin({ dir, branch, onAuth }) {
  try {
    await git.fetch({ fs, http, dir, remote: 'origin', ref: branch, onAuth });
    return {};
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/not found|couldn't find remote ref|no such ref|empty/i.test(msg)) {
      return { freshRemote: true }; // 远端仓库为空（无任何分支）§5.1 步骤 6
    }
    throw classifyGitError(e, '拉取');
  }
}

async function remoteBranchSha(dir, branch) {
  try {
    return await git.resolveRef({ fs, dir, ref: 'refs/remotes/origin/' + branch });
  } catch {
    return null;
  }
}

async function headSha(dir) {
  try {
    return await git.resolveRef({ fs, dir, ref: 'HEAD' });
  } catch {
    return null;
  }
}

// statusMatrix 变更收集（§5.2：内容级判定，不用 mtime）
// ★ v3.0 批 9b-1（REQ-2510）：素材产出目录的 git 隔离**运行时过滤**（双保险的第 ② 道）。
//   第 ① 道是 storyboard 模块在 `<库>/素材/<分镜名>/` 内写 `.gitignore`（内容一行 `*`）；
//   但 isomorphic-git 的 `statusMatrix` **默认不读/不应用 gitignore**（它按 HEAD vs workdir 的
//   blob 比较逐文件返回），只靠 ① 素材照样会出现在 added/modified 里被自动提交。
//   所以在此处按路径前缀硬跳过 —— 素材（几十 MB 的 mp4/png）永不进版本库。
//   判据是 `isMaterialRel`（storyboard/index.js 导出的**唯一真源**）：只认顶层 `素材/` 前缀，
//   `正文/素材.txt` 这类仅名字含「素材」的普通文档**不受影响**（门禁 _check_v3_media.js 两侧都钉）。
async function collectChanges(dir) {
  const matrix = await git.statusMatrix({ fs, dir });
  const added = [];
  const modified = [];
  const deleted = [];
  for (const row of matrix) {
    const fp = row[0];
    const head = row[1];
    const work = row[2];
    const stage = row[3];
    if (isMaterialRel(fp)) continue; // 素材顶层目录：整条跳过（不进 added/modified/deleted）
    if (head === 1 && work === 1 && stage === 1) continue; // 干净
    if (work === 0) deleted.push(fp);
    else if (head === 0) added.push(fp);
    else modified.push(fp);
  }
  return { added, modified, deleted, dirty: added.length + modified.length + deleted.length };
}

// 本地改动落基线（§5.1 步骤 7）：删除先 stage，其余 add('.')，统一 commit
async function autoCommit({ dir, changes }) {
  for (const fp of changes.deleted) {
    try { await git.remove({ fs, dir, filepath: fp }); } catch {}
  }
  await git.add({ fs, dir, filepath: '.' });
  return git.commit({ fs, dir, message: 'sync: 自动提交 ' + fmtNow(), author: AUTHOR });
}

// 一次 stage 收尾（applyPlan 用）：重扫工作区，删的 remove、余的 add
async function stageAll(dir) {
  const ch = await collectChanges(dir);
  for (const fp of ch.deleted) {
    try { await git.remove({ fs, dir, filepath: fp }); } catch {}
  }
  if (ch.dirty || ch.deleted.length) await git.add({ fs, dir, filepath: '.' });
  return ch;
}

async function historySet(dir, ref) {
  const set = new Set();
  try {
    const commits = await git.log({ fs, dir, ref });
    for (const c of commits) set.add(c.oid);
  } catch {}
  return set;
}

// 某个 ref 的文件快照 { rel: blobOid }（planThreeWay 输入）
async function treeSnapshot(dir, ref) {
  const files = {};
  try {
    const list = await git.listFiles({ fs, dir, ref });
    for (const fp of list) {
      try {
        const blob = await git.readBlob({ fs, dir, ref, filepath: fp });
        files[fp] = blob.oid;
      } catch {}
    }
  } catch {}
  return files;
}

async function readBlobText(dir, ref, filepath) {
  try {
    const { blob } = await git.readBlob({ fs, dir, ref, filepath });
    return Buffer.from(blob).toString('utf-8');
  } catch {
    return null;
  }
}

// ---------- 同步主流程 ----------

/**
 * 双向同步完整流程（§5.1）。可重入保护由 index.js 的 inFlight 锁负责。
 * @returns {{code:number, pushed:number, pulled:number, deleted:number, conflicts:Array}}
 *   code: 0 成功 | 6003 无变更 | 6001 有待处理冲突（数据已安全）
 * 抛错 = FAILED（§5.5），重试幂等。
 */
async function runSync({ dir, owner, repo, branch, platform, token, passwordAuth, strategy = null }) {
  const invoke = () => syncOnce({ dir, owner, repo, branch, platform, token, passwordAuth, strategy });
  let r;
  try {
    r = await invoke();
  } catch (e) {
    // 4005：远端有本机没有的提交 → 回步骤 6 重跑一轮（§5.1 步骤 11，限一轮）
    if (!(e && e.retry)) throw e;
    r = await invoke();
  }
  try { r.headSha = await headSha(dir); } catch {}
  return r;
}

async function syncOnce({ dir, owner, repo, branch, platform, token, passwordAuth, strategy }) {
  const result = { code: 0, pushed: 0, pulled: 0, deleted: 0, conflicts: [] };
  const onAuth = makeOnAuth({ platform, token, passwordAuth });

  await ensureRepo({ dir, owner, repo, branch, url: remoteUrl(platform, owner, repo) });
  await fetchOrigin({ dir, branch, onAuth });
  let rSha = await remoteBranchSha(dir, branch);

  // 步骤 7：本地改动落基线
  const changes = await collectChanges(dir);
  if (changes.dirty > 0) await autoCommit({ dir, changes });
  let hSha = await headSha(dir);

  // 远端为空（无分支）→ 本地全量推
  if (rSha == null) {
    const fileList = await git.listFiles({ fs, dir });
    if (hSha == null && fileList.length === 0) {
      result.code = 6003; // 空库 + 空远端
      return result;
    }
    await pushWithRetry({ dir, branch, onAuth });
    result.pushed = hSha == null ? 1 : 2; // 粗略计数
    return result;
  }

  // 本地无 commit 且远端有内容 → 首次同步（§5.4 情形 10）
  if (hSha == null) {
    return await firstSyncFromRemote({ dir, branch, onAuth, strategy, result });
  }

  // 分叉分析（§5.1 步骤 8）
  if (hSha === rSha) {
    if (changes.dirty > 0) {
      await pushWithRetry({ dir, branch, onAuth });
      result.pushed = 1;
    } else {
      result.code = 6003; // 无变更
    }
    return result;
  }

  const headHistory = await historySet(dir, 'HEAD');
  const originHistory = await historySet(dir, 'refs/remotes/origin/' + branch);

  if (originHistory.has(hSha)) {
    // 远端领先、本地无新提交 → fast-forward 拉取
    await git.fastForward({ fs, http, dir, remote: 'origin', ref: branch });
    result.pulled = Math.max(1, originHistory.size - headHistory.size);
    return result;
  }

  if (headHistory.has(rSha)) {
    // 本地领先、远端无新提交 → push
    await pushWithRetry({ dir, branch, onAuth });
    result.pushed = Math.max(1, headHistory.size - originHistory.size);
    return result;
  }

  // 双方分叉 → 冲突判定与合并（§5.1 步骤 9）
  await divergeMerge({ dir, branch, onAuth, result });
  return result;
}

// ---------- 三层合并防线（§2.1.2） ----------

async function divergeMerge({ dir, branch, onAuth, result }) {
  let conflicts = [];
  try {
    // 第 1 层：git.merge() 自动合并（内置 diff3，覆盖不同区域改动）
    const m = await git.merge({
      fs, dir,
      ours: branch,
      theirs: 'refs/remotes/origin/' + branch,
      author: AUTHOR,
    });
    if (m && m.cleanMerge === false) {
      conflicts = await manualMerge({ dir, branch });
    }
  } catch (e) {
    const name = (e && e.name) || '';
    if (name === 'MergeConflictError' || name === 'MergeNotSupportedError') {
      // 第 2 层：手动三方合并 fallback（findMergeBase 单 base + 逐文件 diff3 + 冲突副本）
      conflicts = await manualMerge({ dir, branch });
    } else {
      throw classifyGitError(e, '合并');
    }
  }
  result.conflicts = conflicts;
  if (conflicts.length) result.code = 6001;
  await pushWithRetry({ dir, branch, onAuth });
  result.pushed = 1;
  return result;
}

// 第 2 层：手动三方合并。冲突时工作区文件不动，副本兜底（第 3 层）。
async function manualMerge({ dir, branch }) {
  const oursRef = branch;
  const theirsRef = 'refs/remotes/origin/' + branch;
  let baseRef = null;
  try {
    const bases = await git.findMergeBase({ fs, dir, refs: [oursRef, theirsRef] });
    baseRef = bases && bases[0] ? bases[0] : null;
  } catch {}
  const ours = await treeSnapshot(dir, oursRef);
  const theirs = await treeSnapshot(dir, theirsRef);
  const base = baseRef ? await treeSnapshot(dir, baseRef) : {};

  const rels = new Set([...Object.keys(ours), ...Object.keys(theirs)]);
  const contents = {};
  const binary = new Set();
  for (const rel of rels) {
    const ob = ours[rel] != null ? await readBlobText(dir, oursRef, rel) : null;
    const tb = theirs[rel] != null ? await readBlobText(dir, theirsRef, rel) : null;
    const bb = baseRef ? await readBlobText(dir, baseRef, rel) : null;
    // 含 \0 视为二进制，不参与 diff3
    if ((ob && ob.includes('\u0000')) || (tb && tb.includes('\u0000'))) binary.add(rel);
    contents[rel] = { base: bb === null ? undefined : bb, ours: ob === null ? undefined : ob, theirs: tb === null ? undefined : tb };
  }

  const plan = planThreeWay({ base, ours, theirs, contents, binary });
  return applyPlan({ dir, plan, theirsRef, branch });
}

// 冲突项 UI 元数据映射（契约见文档 §4.2 sync:now conflicts 项；UI 三选文案按 type 区分）
// kind 是内部流转标识（index.js conflict:resolve 依赖），type/localExists 是前端契约字段
function conflictMeta(kind) {
  if (kind === 'content') return { type: 'content', localExists: true };
  if (kind === 'ours-deleted') return { type: 'delete-modify', localExists: false };
  if (kind === 'theirs-deleted') return { type: 'modify-delete', localExists: true };
  return { type: kind || 'content', localExists: true };
}

// 执行动作矩阵 + 双亲 merge commit（干净部分）；冲突走副本
async function applyPlan({ dir, plan, theirsRef, branch }) {
  const stampStr = fmtStamp();
  const conflicts = [];

  for (const rel of Object.keys(plan)) {
    const a = plan[rel];
    const abs = path.join(dir, rel);
    if (a.action === 'identical' || a.action === 'take-ours') continue;

    if (a.action === 'take-theirs') {
      if (a.deleted) {
        try { fs.unlinkSync(abs); } catch {}
      } else {
        const text = await readBlobText(dir, theirsRef, rel);
        fs.mkdirSync(path.dirname(abs), { recursive: true });
        fs.writeFileSync(abs, text === null ? '' : text, 'utf-8');
      }
      continue;
    }

    if (a.action === 'merged') {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, a.text, 'utf-8');
      continue;
    }

    if (a.action === 'conflict') {
      // §5.4 #4：本地文件不动 + .conflict- 副本（内容=本地版）；远端版留在 origin 树（resolve 时读取）
      const ext = path.extname(rel);
      const copyRel = rel.slice(0, rel.length - ext.length) + '.conflict-' + stampStr + ext;
      fs.mkdirSync(path.dirname(path.join(dir, copyRel)), { recursive: true });
      fs.writeFileSync(path.join(dir, copyRel), a.localText || '', 'utf-8');
      conflicts.push({ rel, kind: 'content', copyRel, preview: a.preview || '', ...conflictMeta('content') });
      continue;
    }

    if (a.action === 'mod-del') {
      const ext = path.extname(rel);
      const stem = rel.slice(0, rel.length - ext.length);
      if (a.kind === 'ours-deleted') {
        // §5.4 #5：静默默认③「两者都要」——远端版落 .restored- 副本，本地保持删除
        const copyRel = stem + '.restored-' + stampStr + ext;
        fs.writeFileSync(path.join(dir, copyRel), a.keepText || '', 'utf-8');
        conflicts.push({ rel, kind: 'ours-deleted', copyRel, preview: String(a.keepText || '').slice(0, 200), ...conflictMeta('ours-deleted') });
      } else {
        // §5.4 #6：静默默认①保留本地改动（最不丢数据；远端版在 git 历史可找回）
        conflicts.push({ rel, kind: 'theirs-deleted', copyRel: null, preview: '远端已删除该文件，本地修改已保留', ...conflictMeta('theirs-deleted') });
      }
      continue;
    }
  }

  await stageAll(dir);
  const parents = [await headSha(dir), await remoteBranchSha(dir, branch)].filter(Boolean);
  if (parents.length) {
    await git.commit({
      fs, dir,
      message: conflicts.length ? 'merge: 双向同步（含 ' + conflicts.length + ' 个冲突副本）' : 'merge: 双向同步合并',
      author: AUTHOR,
      parent: parents,
    });
  }
  return conflicts;
}

// ---------- 首次同步（本地无 commit、远端有内容；§5.4 情形 10 → 6005） ----------

async function firstSyncFromRemote({ dir, branch, onAuth, strategy, result }) {
  const theirsRef = 'refs/remotes/origin/' + branch;
  const theirs = await treeSnapshot(dir, theirsRef);
  const remoteCount = Object.keys(theirs).length;

  // 本地文件清单（排除 .git / .gitignore）
  const localFiles = listLocalFiles(dir);
  const localCount = localFiles.length;

  if (localCount === 0) {
    // 本地空库 → 直接取远端
    await git.branch({ fs, dir, ref: branch, objectish: theirsRef, checkout: true, force: true });
    result.pulled = remoteCount;
    return result;
  }

  if (!strategy) {
    throw makeErr(6005, '首次同步：本地与远端都有内容，需要选择合并策略', {
      needStrategy: true,
      localCount,
      remoteCount,
    });
  }

  if (strategy === 'ours') {
    // 本地优先：commit 本地成基线 → 与远端无共同祖先 → 走分叉合并（远端整库留在 git 历史）
    const ch = await collectChanges(dir);
    if (ch.dirty > 0) await autoCommit({ dir, changes: ch });
    await divergeMerge({ dir, branch, onAuth, result });
    return result;
  }

  // strategy === 'theirs'：远端优先。与远端不同的本地文件先落 .conflict- 副本保全，
  // 再 force checkout（同内容覆盖无损；远端没有的本地文件保留）
  const stampStr = fmtStamp();
  const conflicts = [];
  for (const rel of localFiles) {
    if (theirs[rel] == null) continue;
    const remoteText = await readBlobText(dir, theirsRef, rel);
    let localText;
    try { localText = fs.readFileSync(path.join(dir, rel), 'utf-8'); } catch { continue; }
    if (localText === remoteText) continue;
    const ext = path.extname(rel);
    const copyRel = rel.slice(0, rel.length - ext.length) + '.conflict-' + stampStr + ext;
    fs.writeFileSync(path.join(dir, copyRel), localText, 'utf-8');
    conflicts.push({ rel, kind: 'content', copyRel, preview: String(remoteText || '').slice(0, 200), ...conflictMeta('content') });
  }
  await git.branch({ fs, dir, ref: branch, objectish: theirsRef, checkout: true, force: true });
  const ch = await collectChanges(dir);
  if (ch.dirty > 0) await autoCommit({ dir, changes: ch }); // 副本也进历史（数据保全）
  result.conflicts = conflicts;
  result.pulled = remoteCount;
  if (conflicts.length) result.code = 6001;
  await pushWithRetry({ dir, branch, onAuth });
  return result;
}

function listLocalFiles(root) {
  const out = [];
  const SKIP = new Set(['.git', 'node_modules', '.workbuddy', '$RECYCLE.BIN']);
  (function walk(rel) {
    let entries = [];
    try { entries = fs.readdirSync(rel ? path.join(root, rel) : root, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue; // .gitignore 等不入清单
      if (e.isDirectory()) {
        if (SKIP.has(e.name)) continue;
        walk(rel ? rel + '/' + e.name : e.name);
      } else if (e.isFile()) {
        out.push(rel ? rel + '/' + e.name : e.name);
      }
    }
  })('');
  return out;
}

// ---------- push ----------

async function pushWithRetry({ dir, branch, onAuth }) {
  try {
    await git.push({ fs, http, dir, remote: 'origin', ref: branch, onAuth });
  } catch (e) {
    const msg = String((e && e.message) || e);
    const statusCode = (e && e.data && e.data.statusCode) || null;
    if (statusCode === 401) throw makeErr(3001, 'Token 无效或已过期，请重新粘贴 PAT');
    if (statusCode === 403) throw makeErr(3002, '权限不足：请检查 Token 是否勾选该仓库并授予 Contents 写权限');
    if (/non-fast-forward|rejected|fetch first|behind|contains work/i.test(msg)) {
      // 4005：回 fetch 重跑一轮（§5.1 步骤 11）——retry 信号由 runSync 捕获
      const err = makeErr(4005, '推送被拒绝：远端有本机没有的提交');
      err.retry = true;
      throw err;
    }
    if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|ECONNRESET|network|socket/i.test(msg)) {
      throw makeErr(2002, '网络不可达，请检查网络或代理设置');
    }
    throw classifyGitError(e, '推送');
  }
}

// ---------- git CLI 通道（ssh 模式，设计文档 §10.5） ----------
// 全部走 gitcli.spawnGit，凭据交给 ssh-agent/known_hosts，remote URL 恒净。
// 分叉分析用 merge-base --is-ancestor 替代 isomorphic 历史集合对比；合并用原生 recursive。

async function cliHeadSha(dir) {
  const r = await gitcli.spawnGit(['rev-parse', 'HEAD'], { cwd: dir });
  return r.code === 0 ? (r.stdout || '').trim() : null;
}

async function cliRemoteSha(dir, branch) {
  const r = await gitcli.spawnGit(['rev-parse', '--verify', '-q', 'refs/remotes/origin/' + branch], { cwd: dir });
  return r.code === 0 ? (r.stdout || '').trim() : null;
}

async function cliStatusLines(dir) {
  // v2.15 M3 修：`-c name=value` 是 git 顶层选项，必须**置于子命令之前**。
  //   旧写法 `git status --porcelain -c core.quotepath=false` 会被 git 判为 `unknown switch 'c'`
  //   （退出码 129）→ 连带 cliCommitAll / cliMerge 全挂（且其 usage 文案里的 ahead-behind 会被
  //   classifyCliError 误判成 4005）。修正为顶层选项前置。
  const r = await gitcli.spawnGit(['-c', 'core.quotepath=false', 'status', '--porcelain'], { cwd: dir });
  if (r.code !== 0) throw gitcli.classifyCliError(r, '状态检查', { isSsh: true });
  return (r.stdout || '').split('\n').filter((l) => l.trim());
}

async function cliCommitAll(dir, message) {
  const lines = await cliStatusLines(dir);
  if (!lines.length) return false;
  const add = await gitcli.spawnGit(['add', '-A'], { cwd: dir });
  if (add.code !== 0) throw gitcli.classifyCliError(add, '暂存', { isSsh: true });
  const cm = await gitcli.spawnGit(['commit', '-m', message || ('sync: 自动提交 ' + fmtNow())], { cwd: dir });
  if (cm.code !== 0 && !/nothing to commit/i.test(String(cm.stderr || ''))) {
    throw gitcli.classifyCliError(cm, '提交', { isSsh: true });
  }
  return true;
}

async function cliFetch(dir, branch) {
  const r = await gitcli.spawnGit(['fetch', 'origin', branch], { cwd: dir });
  if (r.code === 0) return {};
  const text = String(r.stderr || '');
  if (/couldn't find remote ref|no such ref/i.test(text)) return { freshRemote: true }; // 远端仓库为空 §5.1 步骤 6
  throw gitcli.classifyCliError(r, '拉取', { isSsh: true });
}

async function cliPush(dir, branch) {
  const r = await gitcli.spawnGit(['push', 'origin', branch], { cwd: dir });
  if (r.code === 0) return;
  const err = gitcli.classifyCliError(r, '推送', { isSsh: true });
  if (err.code === E.PUSH_REJECTED) err.retry = true; // 4005 → runSyncCli 回 fetch 重跑一轮
  throw err;
}

async function gitShow(dir, branch, rel) {
  const r = await gitcli.spawnGit(['show', 'origin/' + branch + ':' + rel], { cwd: dir });
  return r.code === 0 ? r.stdout : null;
}

/** ssh 通道同步主流程（无 token；4005 重试一轮，与 runSync 同构）。 */
async function runSyncCli({ dir, owner, repo, branch, platform, strategy = null }) {
  const invoke = () => syncOnceCli({ dir, owner, repo, branch, platform, strategy });
  let r;
  try {
    r = await invoke();
  } catch (e) {
    if (!(e && e.retry)) throw e;
    r = await invoke();
  }
  try { r.headSha = await cliHeadSha(dir); } catch {}
  return r;
}

async function syncOnceCli({ dir, owner, repo, branch, platform, strategy }) {
  const result = { code: 0, pushed: 0, pulled: 0, deleted: 0, conflicts: [] };

  await ensureRepo({ dir, owner, repo, branch, url: gitcli.sshRemoteUrl(platform, owner, repo) });
  await cliFetch(dir, branch);
  const rSha = await cliRemoteSha(dir, branch);

  // 本地改动落基线（git add -A + commit，无改动跳过）
  await cliCommitAll(dir);
  const hSha = await cliHeadSha(dir);

  if (rSha == null) {
    if (hSha == null && listLocalFiles(dir).length === 0) {
      result.code = 6003; // 空库 + 空远端
      return result;
    }
    await cliPush(dir, branch);
    result.pushed = hSha == null ? 1 : 2;
    return result;
  }

  if (hSha == null) {
    return await firstSyncFromRemoteCli({ dir, branch, strategy, result });
  }

  // 分叉分析（merge-base --is-ancestor）
  if (hSha === rSha) {
    result.code = 6003; // 刚提交过则 HEAD 必为新 sha，此处相等即无变更
    return result;
  }
  const remoteAhead = await gitcli.spawnGit(['merge-base', '--is-ancestor', 'HEAD', 'origin/' + branch], { cwd: dir });
  if (remoteAhead.code === 0) {
    const m = await gitcli.spawnGit(['merge', '--ff-only', 'origin/' + branch], { cwd: dir });
    if (m.code !== 0) throw gitcli.classifyCliError(m, '合并', { isSsh: true });
    result.pulled = 1; // CLI 通道不做精确 commit 计数
    return result;
  }
  const localAhead = await gitcli.spawnGit(['merge-base', '--is-ancestor', 'origin/' + branch, 'HEAD'], { cwd: dir });
  if (localAhead.code === 0) {
    await cliPush(dir, branch);
    result.pushed = 1;
    return result;
  }

  // 双方分叉 → 原生 merge（recursive，三层防线不需要）
  await cliMerge({ dir, branch, result });
  return result;
}

/**
 * CLI 通道冲突处理（§10.5）：merge 非零退出 → status --porcelain 抓 XY 清单 →
 * merge --abort 清理 → 逐文件副本（与 isomorphic 通道同语义，conflict:resolve 复用）：
 *   UU/AA/AU/UA → content：主文件保持本地版，.conflict- 副本（本地版），远端版留 origin 树
 *   DU（本地删远端改）→ ours-deleted：.restored- 副本（远端版），主文件保持删除
 *   UD（本地改远端删）→ theirs-deleted：保留本地，无副本
 * 之后 add -A + 普通 commit（副本进历史保全）→ push。
 */
async function cliMerge({ dir, branch, result }) {
  const m = await gitcli.spawnGit(['merge', '--no-edit', '--allow-unrelated-histories', 'origin/' + branch], { cwd: dir });
  if (m.code === 0) {
    await cliPush(dir, branch);
    result.pushed = 1;
    return result;
  }

  const lines = await cliStatusLines(dir);
  const conflicted = lines
    .map((l) => ({ xy: l.slice(0, 2), rel: l.slice(3).trim() }))
    .filter((it) => ['UU', 'AA', 'AU', 'UA', 'DU', 'UD'].includes(it.xy));

  // abort 前先把本地版全文捞进内存（AU 在 abort 后文件会消失）
  const localTexts = {};
  for (const it of conflicted) {
    try { localTexts[it.rel] = fs.readFileSync(path.join(dir, it.rel), 'utf-8'); } catch { localTexts[it.rel] = null; }
  }
  await gitcli.spawnGit(['merge', '--abort'], { cwd: dir }); // 回 HEAD（本地版）

  const stampStr = fmtStamp();
  const conflicts = [];
  for (const it of conflicted) {
    const ext = path.extname(it.rel);
    const stem = it.rel.slice(0, it.rel.length - ext.length);
    if (it.xy === 'DU') {
      const remoteText = await gitShow(dir, branch, it.rel);
      const copyRel = stem + '.restored-' + stampStr + ext;
      fs.writeFileSync(path.join(dir, copyRel), remoteText == null ? '' : remoteText, 'utf-8');
      conflicts.push({ rel: it.rel, kind: 'ours-deleted', copyRel, preview: String(remoteText || '').slice(0, 200), ...conflictMeta('ours-deleted') });
      continue;
    }
    if (it.xy === 'UD') {
      // 本地版在 abort 后已回到主文件，直接保留
      conflicts.push({ rel: it.rel, kind: 'theirs-deleted', copyRel: null, preview: '远端已删除该文件，本地修改已保留', ...conflictMeta('theirs-deleted') });
      continue;
    }
    // UU / AA / AU / UA → content
    const localText = localTexts[it.rel] || '';
    if (!fs.existsSync(path.join(dir, it.rel))) {
      fs.mkdirSync(path.dirname(path.join(dir, it.rel)), { recursive: true });
      fs.writeFileSync(path.join(dir, it.rel), localText, 'utf-8'); // AU：恢复本地新增文件
    }
    const copyRel = stem + '.conflict-' + stampStr + ext;
    fs.writeFileSync(path.join(dir, copyRel), localText, 'utf-8');
    const remoteText = await gitShow(dir, branch, it.rel);
    conflicts.push({ rel: it.rel, kind: 'content', copyRel, preview: String(remoteText || '').slice(0, 200), ...conflictMeta('content') });
  }

  await cliCommitAll(dir, conflicts.length ? 'merge: 双向同步（含 ' + conflicts.length + ' 个冲突副本）' : 'merge: 双向同步合并');
  await cliPush(dir, branch);
  result.conflicts = conflicts;
  if (conflicts.length) result.code = 6001;
  result.pushed = 1;
  return result;
}

// CLI 通道首次同步（本地无 commit、远端有内容；与 firstSyncFromRemote 同构）
async function firstSyncFromRemoteCli({ dir, branch, strategy, result }) {
  const ls = await gitcli.spawnGit(['ls-tree', '-r', '--name-only', 'origin/' + branch], { cwd: dir });
  if (ls.code !== 0) throw gitcli.classifyCliError(ls, '读取远端清单', { isSsh: true });
  const remoteFiles = (ls.stdout || '').split('\n').filter(Boolean);
  const remoteCount = remoteFiles.length;
  const localFiles = listLocalFiles(dir);
  const localCount = localFiles.length;

  if (localCount === 0) {
    const r = await gitcli.spawnGit(['reset', '--hard', 'origin/' + branch], { cwd: dir });
    if (r.code !== 0) throw gitcli.classifyCliError(r, '检出', { isSsh: true });
    result.pulled = remoteCount;
    return result;
  }

  if (!strategy) {
    throw makeErr(6005, '首次同步：本地与远端都有内容，需要选择合并策略', {
      needStrategy: true,
      localCount,
      remoteCount,
    });
  }

  if (strategy === 'ours') {
    await cliCommitAll(dir); // 本地成基线 → 与远端无共同祖先 → 走分叉合并
    await cliMerge({ dir, branch, result });
    return result;
  }

  // theirs：与远端不同的本地文件先落 .conflict- 副本保全，再 reset --hard（副本是 untracked，不会被清）
  const stampStr = fmtStamp();
  const conflicts = [];
  for (const rel of localFiles) {
    if (!remoteFiles.includes(rel)) continue;
    const remoteText = await gitShow(dir, branch, rel);
    let localText;
    try { localText = fs.readFileSync(path.join(dir, rel), 'utf-8'); } catch { continue; }
    if (localText === remoteText) continue;
    const ext = path.extname(rel);
    const copyRel = rel.slice(0, rel.length - ext.length) + '.conflict-' + stampStr + ext;
    fs.writeFileSync(path.join(dir, copyRel), localText, 'utf-8');
    conflicts.push({ rel, kind: 'content', copyRel, preview: String(remoteText || '').slice(0, 200), ...conflictMeta('content') });
  }
  const r = await gitcli.spawnGit(['reset', '--hard', 'origin/' + branch], { cwd: dir });
  if (r.code !== 0) throw gitcli.classifyCliError(r, '检出', { isSsh: true });
  await cliCommitAll(dir); // 副本进历史（数据保全）
  result.conflicts = conflicts;
  result.pulled = remoteCount;
  if (conflicts.length) result.code = 6001;
  await cliPush(dir, branch);
  return result;
}

// ---------- 只读辅助（sync:history / sync:status 用） ----------

async function listHistory({ dir, branch, limit = 20 }) {
  if (!fs.existsSync(path.join(dir, '.git'))) return [];
  try {
    const commits = await git.log({ fs, dir, ref: branch, depth: Math.min(Math.max(1, limit), 100) });
    return commits.map((c) => ({
      sha: c.oid.slice(0, 10),
      message: String((c.commit && c.commit.message) || '').split('\n')[0].slice(0, 80),
      date: c.commit && c.commit.author ? new Date(c.commit.author.timestamp * 1000).toISOString() : null,
    }));
  } catch {
    return []; // 空仓库（无 commit）
  }
}

async function hasRepo(dir) {
  return fs.existsSync(path.join(dir, '.git'));
}

// 冲突副本模式匹配：<stem>.conflict-<stamp>.<ext> | <stem>.restored-<stamp>.<ext>
function findConflictCopies(dir, rel) {
  const ext = path.extname(rel);
  const stem = rel.slice(0, rel.length - ext.length);
  const parent = path.dirname(path.join(dir, rel));
  const base = path.basename(stem);
  const re = new RegExp('^' + base.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
    + '\\.(conflict|restored|theirs)-\\d{8}-\\d{6}$');
  let names = [];
  try { names = fs.readdirSync(parent); } catch { return []; }
  return names
    .filter((n) => re.test(n))
    .map((n) => path.join(parent, n))
    .sort()
    .reverse(); // 最新 stamp 优先
}

// 从 origin 树读远端版全文（conflict:resolve 的 choice='remote' 用）
async function readRemoteVersion({ dir, branch, rel }) {
  return readBlobText(dir, 'refs/remotes/origin/' + branch, rel);
}

module.exports = {
  runSync,
  runSyncCli,
  listHistory,
  hasRepo,
  collectChanges,
  findConflictCopies,
  readRemoteVersion,
  clearIndexLock,
  conflictMeta,
  AUTHOR,
  // v2.15 M3：对外开放给 git/ 模块复用的基础动作（纯追加，零行为改动）——
  // 目的：让「库内 Git 提交/推送」复用本引擎，而不是另起一套 spawn。
  ensureRepo,
  cliCommitAll,
  cliPush,
  cliHeadSha,
  cliRemoteSha,
  cliStatusLines,
};
