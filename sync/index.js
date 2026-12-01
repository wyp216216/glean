'use strict';
// sync/index.js —— IPC 通道注册入口（唯一依赖注入点）
// 通道清单冻结于设计文档 §4.2；v2.1 增补 2 通道见 §10.4（sync:password:set/clear）。
// main.js 仅 require('./sync/index').register(ipcMain, ctx)。
// 新增通道统一响应 { ok, code, message, data }；现有 20 通道旧格式不动（§4.1）。
// 语义约定：code=0/6001/6003 表示流程已完整跑完（ok=true），6001 只是「有待处理冲突」；
//          其余 code 一律 ok=false（失败，FAILED 状态机可重试 §5.5）。

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const configStore = require('./config');
const { createVault } = require('./vault');
const githubRest = require('./github-rest');
const gitEngine = require('./git-engine');
const gitcli = require('./gitcli');
const { E, redactSecrets } = require('./errors');

const SYNC_OK_CODES = new Set([0, 6001, 6003]);

// 进程内同步互斥锁 + 最近一次冲突清单（重启丢失，靠副本文件模式兜底恢复）
let inFlight = false;
const lastConflicts = new Map(); // '<libraryId>:<rel>' -> { kind, copyRel, dir, branch }

function register(ipcMain, ctx) {
  const diag = (msg) => { try { ctx.diag(redactSecrets(msg)); } catch {} };

  function ok(data) { return { ok: true, code: 0, message: '成功', data }; }
  function done(code, data) {
    return { ok: true, code, message: code === 6001 ? '同步完成，存在待处理的冲突（数据已安全保存为副本）' : '没有需要同步的变更', data };
  }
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

  // ---- 组装凭据保险箱（依赖注入，§3.4） ----
  const userDataDir = () => ctx.userDataDir();
  const vault = createVault({
    safeStorage: ctx.safeStorage,
    getConfig: () => configStore.loadConfig(userDataDir()).config,
    setConfig: (cfg) => configStore.saveConfig(userDataDir(), cfg),
  });

  // v2 auth 公开形态（§10.4：只出 hasXxx/tail/username，凭据密文永不出主进程）
  function publicAuth(cfg) {
    const a = (cfg && cfg.auth) || {};
    const plat = (p, isGitee) => {
      const n = a[p] || null;
      const base = {
        hasToken: !!(n && n.tokenEncrypted),
        tokenTail: (n && n.tokenTail) || null,
        username: (n && n.username) || '',
      };
      if (isGitee) {
        base.hasPassword = !!(n && n.passwordEncrypted);
        base.passwordTail = (n && n.passwordTail) || null;
      }
      return base;
    };
    return { github: plat('github', false), gitee: plat('gitee', true) };
  }

  function publicConfig(cfg, readOnly) {
    return {
      version: cfg.version,
      imageRepo: cfg.imageRepo,
      syncBindings: cfg.syncBindings,
      proxy: cfg.proxy,
      auth: publicAuth(cfg),
      readOnly: !!readOnly,
    };
  }

  function allowedLibraryIds() {
    return new Set((ctx.settingsLibraries() || []).map((l) => l.id));
  }

  function resolveLib(libraryId) {
    const lib = libraryId ? ctx.findLib(libraryId) : ctx.activeLib();
    return lib || null;
  }

  // ==================== 配置与凭据 ====================

  ipcMain.handle('sync:config:get', () => guard(async () => {
    const { config, readOnly } = configStore.loadConfig(userDataDir());
    return ok(publicConfig(config, readOnly));
  }));

  ipcMain.handle('sync:config:set', (_e, patch) => guard(async () => {
    const { config, readOnly } = configStore.loadConfig(userDataDir());
    if (readOnly) return fail(E.PARAM, '配置文件由更高版本应用创建（version>2），已只读保护');
    configStore.patchConfig(config, patch, allowedLibraryIds());
    // §10.2：绑定存在 ssh 模式时保存前探测系统 git（结果缓存）；无绑定不探测
    const needCli = Object.keys(config.syncBindings || {})
      .some((k) => (config.syncBindings[k].authMode || 'token') === 'ssh');
    const hasGitCli = needCli ? (await gitcli.detectGitCli()).available : undefined;
    configStore.saveConfig(userDataDir(), config, { hasGitCli });
    diag('[sync] 配置已更新');
    return ok(publicConfig(config, false));
  }));

  // v2.1：入参 { platform, pat, username? }；v1 兼容：直接传 pat 字符串（等价 platform='github'）
  ipcMain.handle('sync:token:set', (_e, args) => guard(async () => {
    const legacy = typeof args === 'string';
    const platform = legacy ? 'github' : ((args && args.platform) || 'github');
    const pat = legacy ? args : args && args.pat;
    const username = legacy ? undefined : args && args.username;
    if (!['github', 'gitee'].includes(platform)) return fail(E.PARAM, 'platform 仅支持 github | gitee');
    const r = vault.setToken(platform, pat, username); // 明文只在此函数内存活，返回值不含明文
    diag('[sync] Token 已加密保存（' + platform + '，尾号 ' + r.tokenTail + '）');
    return ok(r);
  }));

  ipcMain.handle('sync:token:clear', (_e, args) => guard(async () => {
    const platform = typeof args === 'string' ? args : ((args && args.platform) || 'github');
    if (!['github', 'gitee'].includes(platform)) return fail(E.PARAM, 'platform 仅支持 github | gitee');
    const r = vault.clearToken(platform);
    diag('[sync] Token 已清除（' + platform + '）');
    return ok(r);
  }));

  // §10.4：Gitee 账密（safeStorage 加密）；要求 gitee 令牌已存在（图床 REST 依赖）
  ipcMain.handle('sync:password:set', (_e, args) => guard(async () => {
    args = args || {};
    if (!vault.hasToken('gitee')) {
      return fail(E.NOT_CONFIGURED, '请先粘贴 Gitee 私人令牌（连接测试与图床功能依赖令牌）');
    }
    const r = vault.setPassword(args.username, args.password);
    diag('[sync] Gitee 账密已加密保存（尾号 ' + r.passwordTail + '）');
    return ok(r);
  }));

  ipcMain.handle('sync:password:clear', () => guard(async () => {
    const r = vault.clearPassword();
    diag('[sync] Gitee 账密已清除');
    return ok(r);
  }));

  // ==================== 连通性测试（§10.4：按各仓库槽 platform 分发） ====================

  ipcMain.handle('sync:test', (_e, target) => guard(async () => {
    if (!['image', 'sync', 'both'].includes(target)) return fail(E.PARAM, 'target 必须是 image | sync | both');
    const { config } = configStore.loadConfig(userDataDir());
    const noToken = (platform) => ({
      ok: false, code: E.NOT_CONFIGURED,
      message: '请先粘贴 ' + (platform === 'gitee' ? 'Gitee' : 'GitHub') + ' 私人令牌（账密/SSH 同步模式同样需要）',
    });
    const results = {};
    const wrap = (p, platform) => p.then((r) => ({
      ok: true, code: 0, platform,
      fullName: r.fullName, private: r.private, defaultBranch: r.defaultBranch,
      rateRemaining: r.rate.remaining, rateResetAt: r.rate.reset,
    })).catch((e) => ({
      ok: false, code: e.code || E.UNKNOWN, message: e.message || '测试失败', platform,
      rateRemaining: githubRest.getRate().remaining, rateResetAt: githubRest.getRate().reset,
    }));
    if (target === 'image' || target === 'both') {
      const platform = config.imageRepo.platform || 'github';
      results.image = config.imageRepo.enabled && config.imageRepo.owner && config.imageRepo.repo
        ? (vault.hasToken(platform)
          ? await wrap(githubRest.testRepo({ owner: config.imageRepo.owner, repo: config.imageRepo.repo, token: vault.getToken(platform), platform }), platform)
          : noToken(platform))
        : { ok: false, code: E.NOT_CONFIGURED, message: '图床仓库尚未配置' };
    }
    if (target === 'sync' || target === 'both') {
      const lib = resolveLib(null);
      const binding = lib ? config.syncBindings[lib.id] : null;
      const platform = binding ? (binding.platform || 'github') : 'github';
      results.sync = binding
        ? (vault.hasToken(platform)
          ? await wrap(githubRest.testRepo({ owner: binding.owner, repo: binding.repo, token: vault.getToken(platform), platform }), platform)
          : noToken(platform))
        : { ok: false, code: E.NOT_CONFIGURED, message: '当前库未绑定同步仓库' };
    }
    return ok({ results });
  }));

  // ==================== 双向同步（§10.2 认证矩阵：token/password/ssh 三路由） ====================

  ipcMain.handle('sync:now', (_e, args) => guard(async () => {
    args = args || {};
    if (inFlight) return fail(E.IN_FLIGHT, '有同步正在进行中，请稍候');
    const { config } = configStore.loadConfig(userDataDir());
    const lib = resolveLib(args.libraryId);
    if (!lib || !fs.existsSync(lib.path)) return fail(E.LOCAL_IO, '文档库不存在或不可访问');
    const binding = config.syncBindings[lib.id];
    if (!binding) return fail(E.NOT_CONFIGURED, '当前库未绑定同步仓库，请先在「同步设置」里配置');
    const platform = binding.platform || 'github';
    const authMode = binding.authMode || 'token';

    let token = null;
    let passwordAuth = null;
    if (authMode === 'ssh') {
      // §10.2：凭据交给 ssh-agent/known_hosts；运行时再探测（可能保存后被卸载）
      const cli = await gitcli.detectGitCli();
      if (!cli.available) return fail(E.NO_GIT_CLI, '系统未安装 git，SSH 同步模式不可用');
    } else if (authMode === 'password') {
      passwordAuth = vault.getPassword(); // 失败抛 1005（自动清账密节）
      if (!passwordAuth) return fail(E.NOT_CONFIGURED, '尚未配置 Gitee 账密，请先在「同步设置」里设置');
    } else {
      token = vault.getToken(platform); // 失败抛 1005（已自动清凭据，引导重贴）
      if (!token) return fail(E.NOT_CONFIGURED, '尚未配置 ' + (platform === 'gitee' ? 'Gitee' : 'GitHub') + ' Token，请先在「同步设置」里粘贴');
    }

    inFlight = true;
    try {
      const r = authMode === 'ssh'
        ? await gitEngine.runSyncCli({
          dir: lib.path, owner: binding.owner, repo: binding.repo, branch: binding.branch,
          platform, strategy: args.strategy || null,
        })
        : await gitEngine.runSync({
          dir: lib.path, owner: binding.owner, repo: binding.repo, branch: binding.branch,
          platform, token, passwordAuth, strategy: args.strategy || null,
        });
      // 展示性状态落盘（§3.3：损坏不影响同步正确性）
      try {
        configStore.updateLibraryState(userDataDir(), lib.id, {
          headSha: r.headSha || null,
          lastResult: { pushed: r.pushed, pulled: r.pulled, conflicts: r.conflicts.length, deleted: r.deleted },
          lastError: null,
        });
      } catch {}
      // 冲突清单入内存映射，供 sync:conflict:resolve 使用
      lastConflicts.clear();
      for (const c of r.conflicts) {
        lastConflicts.set(lib.id + ':' + c.rel, { ...c, dir: lib.path, branch: binding.branch });
      }
      diag('[sync] 完成 pushed=' + r.pushed + ' pulled=' + r.pulled
        + ' deleted=' + r.deleted + ' conflicts=' + r.conflicts.length);
      if (r.conflicts.length) return done(6001, { pushed: r.pushed, pulled: r.pulled, deleted: r.deleted, conflicts: r.conflicts });
      if (r.code === 6003) return done(6003, { pushed: 0, pulled: 0, deleted: 0, conflicts: [] });
      return ok({ pushed: r.pushed, pulled: r.pulled, deleted: r.deleted, conflicts: [] });
    } catch (e) {
      try {
        configStore.updateLibraryState(userDataDir(), lib.id, {
          lastError: { code: e.code || 9001, message: redactSecrets(e.message || ''), at: new Date().toISOString() },
        });
      } catch {}
      throw e;
    } finally {
      inFlight = false;
    }
  }));

  ipcMain.handle('sync:status', (_e, args) => guard(async () => {
    args = args || {};
    const { config } = configStore.loadConfig(userDataDir());
    const lib = resolveLib(args.libraryId);
    const binding = lib ? config.syncBindings[lib.id] : null;
    const hasGit = !!(lib && fs.existsSync(lib.path) && await gitEngine.hasRepo(lib.path));
    let dirtyCount = 0;
    let conflictsPending = 0;
    if (hasGit) {
      try { dirtyCount = (await gitEngine.collectChanges(lib.path)).dirty; } catch {}
    }
    if (lib && fs.existsSync(lib.path)) {
      conflictsPending = countConflictCopies(lib.path);
    }
    const state = configStore.loadState(userDataDir()).libraries[lib ? lib.id : ''] || null;
    const rate = githubRest.getRate();
    const cli = await gitcli.detectGitCli(); // §10.4：启动探测缓存
    return ok({
      configured: !!(binding || config.imageRepo.enabled),
      bound: !!binding,
      hasToken: vault.hasToken(),
      hasGit,
      dirtyCount,
      conflictsPending,
      lastSyncedAt: state ? state.lastSyncedAt : null,
      lastResult: state ? state.lastResult : null,
      lastError: state ? state.lastError : null,
      rateRemaining: rate.remaining,
      rateResetAt: rate.reset,
      // §10.4 增补（只增）
      hasGitCli: cli.available,
      gitCliVersion: cli.version,
      auth: {
        github: { hasToken: vault.hasToken('github') },
        gitee: { hasToken: vault.hasToken('gitee'), hasPassword: vault.hasPassword() },
      },
    });
  }));

  ipcMain.handle('sync:history', (_e, args) => guard(async () => {
    args = args || {};
    const limit = Math.min(Math.max(parseInt(args.limit, 10) || 20, 1), 100);
    const { config } = configStore.loadConfig(userDataDir());
    const lib = resolveLib(args.libraryId);
    const binding = lib ? config.syncBindings[lib.id] : null;
    if (!binding || !lib || !fs.existsSync(lib.path)) return ok([]);
    if (!(await gitEngine.hasRepo(lib.path))) return ok([]);
    return ok(await gitEngine.listHistory({ dir: lib.path, branch: binding.branch, limit }));
  }));

  // ==================== 冲突处理（§5.4 三选） ====================

  ipcMain.handle('sync:conflict:resolve', (_e, args) => guard(async () => {
    args = args || {};
    const rel = String(args.rel || '');
    const choice = args.choice;
    if (!rel || rel.includes('..')) return fail(E.PARAM, 'rel 不合法');
    if (!['local', 'remote', 'both'].includes(choice)) return fail(E.PARAM, 'choice 必须是 local | remote | both');
    const lib = resolveLib(args.libraryId);
    if (!lib || !fs.existsSync(lib.path)) return fail(E.LOCAL_IO, '文档库不存在');
    let abs;
    try { abs = ctx.safeJoin(lib.path, rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }

    let info = lastConflicts.get(lib.id + ':' + rel) || null;
    if (!info) {
      // 重启后内存清单丢失：靠副本文件模式兜底恢复
      const copies = gitEngine.findConflictCopies(lib.path, rel);
      if (copies.length) info = { rel, kind: copies[0].includes('.restored-') ? 'ours-deleted' : 'content', copyRel: copies[0], dir: lib.path, branch: null };
    }
    if (!info) return fail(E.PARAM, '未找到该文件的冲突记录，请重新执行一次同步');

    const { kind, copyRel, branch } = info;
    const copyAbs = copyRel ? path.join(lib.path, copyRel) : null;

    if (kind === 'content') {
      if (choice === 'local') {
        if (copyAbs) await removeSafe(copyAbs, ctx.trash);
      } else if (choice === 'remote' || choice === 'both') {
        // 远端版从 origin 树读取（无需网络，本地 git 对象库就有）
        const remoteText = branch ? await gitEngine.readRemoteVersion({ dir: lib.path, branch, rel }) : null;
        if (remoteText == null) return fail(E.FILE_NOT_FOUND, '远端版本读取失败（可能远端已删除），可稍后重新同步再处理');
        if (choice === 'remote') {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, remoteText, 'utf-8');
          if (copyAbs) await removeSafe(copyAbs, ctx.trash);
        } else { // both：远端版另存 .theirs- 副本，主文件保留本地版
          const ext = path.extname(rel);
          const stampStr = timestampStamp();
          const theirsAbs = abs.slice(0, abs.length - ext.length) + '.theirs-' + stampStr + ext;
          fs.writeFileSync(theirsAbs, remoteText, 'utf-8');
          if (copyAbs) await removeSafe(copyAbs, ctx.trash);
        }
      }
    } else if (kind === 'ours-deleted') {
      // 本地删、远端改：副本=远端版
      if (choice === 'local') {
        if (copyAbs) await removeSafe(copyAbs, ctx.trash); // 保留删除，副本也不留
      } else if (choice === 'remote') {
        if (copyAbs && fs.existsSync(copyAbs)) {
          fs.mkdirSync(path.dirname(abs), { recursive: true });
          fs.writeFileSync(abs, fs.readFileSync(copyAbs, 'utf-8'), 'utf-8'); // 恢复（拉回远端版）
          await removeSafe(copyAbs, ctx.trash);
        } else {
          const remoteText = branch ? await gitEngine.readRemoteVersion({ dir: lib.path, branch, rel }) : null;
          if (remoteText == null) return fail(E.FILE_NOT_FOUND, '远端版本读取失败，可稍后重新同步再处理');
          fs.writeFileSync(abs, remoteText, 'utf-8');
        }
      }
      // both：副本即「两者都要」的形态，保持现状
    } else if (kind === 'theirs-deleted') {
      // 本地改、远端删：主文件=本地改动
      if (choice === 'remote') {
        await removeSafe(abs, ctx.trash); // 接受删除（进回收站，可反悔）
      }
      // local / both：保留本地改动，无动作
    }

    lastConflicts.delete(lib.id + ':' + rel);
    diag('[sync] 冲突已处理 ' + rel + ' → ' + choice + '（kind=' + kind + '）');
    return ok({ rel, choice });
  }));

  // ==================== 图床（§10.6：platform 由 imageRepo 槽分发） ====================

  ipcMain.handle('image:upload', (_e, args) => guard(async () => {
    args = args || {};
    const rel = String(args.rel || '');
    if (!rel) return fail(E.PARAM, 'rel 不能为空');
    const lib = resolveLib(args.libraryId);
    if (!lib || !fs.existsSync(lib.path)) return fail(E.LOCAL_IO, '文档库不存在');
    let abs;
    try { abs = ctx.safeJoin(lib.path, rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return fail(E.LOCAL_IO, '图片不存在');
    const { config } = configStore.loadConfig(userDataDir());
    if (!config.imageRepo.enabled || !config.imageRepo.owner || !config.imageRepo.repo) {
      return fail(E.NOT_CONFIGURED, '图床仓库尚未配置');
    }
    const token = vault.getToken(config.imageRepo.platform || 'github');
    const r = await githubRest.uploadImage({
      cfg: config.imageRepo,
      token,
      absPath: abs,
      origName: path.basename(rel),
    });
    diag('[image] 上传成功 ' + r.path + ' → ' + r.url);
    return ok(r);
  }));

  ipcMain.handle('image:uploadData', (_e, args) => guard(async () => {
    args = args || {};
    const dataUrl = String(args.dataUrl || '');
    const m = /^data:image\/(png|jpeg|jpg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon);base64,([A-Za-z\d+/=]+)$/.exec(dataUrl);
    if (!m) return fail(E.PARAM, 'dataUrl 必须是 base64 图片格式');
    const extMap = { jpeg: 'jpg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico' };
    const ext = extMap[m[1]] || m[1];
    const bytes = Buffer.from(m[2], 'base64');
    const { config } = configStore.loadConfig(userDataDir());
    if (!config.imageRepo.enabled || !config.imageRepo.owner || !config.imageRepo.repo) {
      return fail(E.NOT_CONFIGURED, '图床仓库尚未配置');
    }
    const token = vault.getToken(config.imageRepo.platform || 'github');
    const r = await githubRest.uploadImage({
      cfg: config.imageRepo,
      token,
      absPath: null,
      origName: 'clipboard.' + ext,
      bytes,
    });
    diag('[image] 剪贴板图片已上传 ' + r.path);
    return ok(r);
  }));

  ipcMain.handle('image:list', (_e, args) => guard(async () => {
    args = args || {};
    const { config } = configStore.loadConfig(userDataDir());
    if (!config.imageRepo.enabled || !config.imageRepo.owner || !config.imageRepo.repo) {
      return fail(E.NOT_CONFIGURED, '图床仓库尚未配置');
    }
    const token = vault.getToken(config.imageRepo.platform || 'github');
    const r = await githubRest.listImages({ cfg: config.imageRepo, token, page: args.page || 1 });
    return ok(r);
  }));

  // ==================== v2.14 M1：库内本地图（assets/，不动 CSP） ====================
  // 目的：「粘贴图 → 存进文档库 <lib>/assets/ → 预览/阅读态用绝对 file:// URL 显示」。
  //   主进程负责 IO / 命名 / 去重 / 路径安全；渲染层只传 dataUrl 或库内相对路径，
  //   **绝不接受渲染层传文件名/目标路径**（防目录穿越）。与 image:uploadData 同一套 base64 白名单。
  const ASSET_DATAURL_RE = /^data:image\/(png|jpeg|jpg|gif|webp|bmp|avif|x-icon|vnd\.microsoft\.icon);base64,([A-Za-z\d+/=]+)$/;
  const ASSET_EXT_MAP = { jpeg: 'jpg', 'x-icon': 'ico', 'vnd.microsoft.icon': 'ico' };
  const ASSET_MIME = {
    png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif',
    webp: 'image/webp', bmp: 'image/bmp', avif: 'image/avif', ico: 'image/x-icon',
  };
  // origName 仅用于**取扩展名兜底**（ext-only），不参与路径拼接。
  function assetExtFromOrigName(origName) {
    const m = /\.([A-Za-z0-9]+)$/.exec(String(origName || ''));
    const e = m ? m[1].toLowerCase() : '';
    return ASSET_MIME[e] ? e : '';
  }

  ipcMain.handle('assets:save', (_e, args) => guard(async () => {
    args = args || {};
    const m = ASSET_DATAURL_RE.exec(String(args.dataUrl || ''));
    if (!m) return fail(E.PARAM, 'dataUrl 必须是 base64 图片格式');
    const lib = resolveLib(args.libraryId);
    if (!lib || !lib.path || !fs.existsSync(lib.path)) return fail(E.LOCAL_IO, '文档库不存在');
    const ext = ASSET_EXT_MAP[m[1]] || m[1] || assetExtFromOrigName(args.origName) || 'png';
    const bytes = Buffer.from(m[2], 'base64');
    if (!bytes.length) return fail(E.PARAM, '图片数据为空');

    // 目标目录**固定** <lib>/assets/（递归建）；文件名与相对路径都在主进程生成
    let assetsDir, abs;
    try {
      assetsDir = ctx.safeJoin(lib.path, 'assets');
    } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    try { fs.mkdirSync(assetsDir, { recursive: true }); } catch { return fail(E.LOCAL_IO, '无法创建 assets 目录'); }

    const sha = crypto.createHash('sha256').update(bytes).digest('hex');
    const sha8 = sha.slice(0, 8);
    // 去重判据：assets/ 下若已存在**内容 sha256 相同**的文件 → 直接复用（dedup:true），不再落盘。
    //   先用文件名里的 `-<sha8>.` 做 O(1) 候选筛选，再读回候选文件复核完整 sha256（防 sha8 碰撞误判）。
    let dupName = null;
    try {
      for (const n of fs.readdirSync(assetsDir)) {
        if (n.indexOf('-' + sha8 + '.') < 0) continue;
        let buf = null;
        try { buf = fs.readFileSync(path.join(assetsDir, n)); } catch { continue; }
        if (crypto.createHash('sha256').update(buf).digest('hex') === sha) { dupName = n; break; }
      }
    } catch {}
    if (dupName) return ok({ rel: 'assets/' + dupName, fileName: dupName, bytes: bytes.length, dedup: true });

    // 文件名：img-YYYYMMDD-HHmmss-<6位随机hex>-<sha8>.<ext>（sha8 便于下次 O(1) 命中）
    const fileName = 'img-' + timestampStamp() + '-' + crypto.randomBytes(3).toString('hex') + '-' + sha8 + '.' + ext;
    try { abs = ctx.safeJoin(assetsDir, fileName); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    try { fs.writeFileSync(abs, bytes); } catch { return fail(E.LOCAL_IO, '图片写入失败'); }
    diag('[assets] 已保存 assets/' + fileName + '（' + bytes.length + 'B）');
    return ok({ rel: 'assets/' + fileName, fileName, bytes: bytes.length, dedup: false });
  }));

  // 读库内图片字节 → dataURL（供渲染层右键「保存到库内 assets」把既有本地图规范化进 assets/）。
  //   渲染层零 fs：读盘只在主进程；rel 走 safeJoin，且允许「库内绝对路径」形态（阅读态 img.src 解出的绝对路径）。
  ipcMain.handle('assets:import', (_e, args) => guard(async () => {
    args = args || {};
    let rel = String(args.rel || '');
    if (!rel) return fail(E.PARAM, 'rel 不能为空');
    const lib = resolveLib(args.libraryId);
    if (!lib || !lib.path || !fs.existsSync(lib.path)) return fail(E.LOCAL_IO, '文档库不存在');
    // 绝对路径：先归一成库内相对路径；不在库内 → 拒绝（不读库外文件）
    if (path.isAbsolute(rel)) {
      let relToLib = '';
      try { relToLib = ctx.toRel(lib.path, rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
      if (!relToLib || relToLib.split(/[\\/]/)[0] === '..') return fail(E.PATH_ESCAPE, '图片不在当前库内，已拒绝');
      rel = relToLib;
    }
    let abs;
    try { abs = ctx.safeJoin(lib.path, rel); } catch { return fail(E.PATH_ESCAPE, '路径越界，已拒绝'); }
    if (!fs.existsSync(abs) || !fs.statSync(abs).isFile()) return fail(E.LOCAL_IO, '图片不存在');
    let buf;
    try { buf = fs.readFileSync(abs); } catch { return fail(E.LOCAL_IO, '图片读取失败'); }
    const e = (path.extname(abs) || '').replace('.', '').toLowerCase();
    const mime = ASSET_MIME[ASSET_EXT_MAP[e] || e] || 'image/png';
    return ok({ rel, dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64'), bytes: buf.length });
  }));

  return { ok, fail }; // 便于测试扩展
}

function timestampStamp() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return d.getFullYear() + p(d.getMonth() + 1) + p(d.getDate()) + '-' + p(d.getHours()) + p(d.getMinutes()) + p(d.getSeconds());
}

async function removeSafe(abs, trash) {
  try {
    if (!fs.existsSync(abs)) return;
    if (trash) await trash(abs); // 进回收站，与 file:delete 同语义
    else fs.unlinkSync(abs);
  } catch {}
}

// 递归统计库目录内冲突副本数（<stem>.conflict-*/.restored-*/.theirs-*）
function countConflictCopies(root) {
  let count = 0;
  const re = /\.(conflict|restored|theirs)-\d{8}-\d{6}(\.\w+)?$/;
  const SKIP = new Set(['.git', 'node_modules', '.workbuddy', '$RECYCLE.BIN']);
  (function walk(dir) {
    let entries = [];
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      if (e.name.startsWith('.')) continue;
      const abs = path.join(dir, e.name);
      if (e.isDirectory()) {
        if (SKIP.has(e.name)) continue;
        walk(abs);
      } else if (re.test(e.name)) count++;
    }
  })(root);
  return count;
}

module.exports = { register };
