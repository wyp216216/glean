'use strict';
// sync/config.js —— sync-config.json / sync-state.json 读写 + schema 校验
// 规格：设计文档 §3.2/§3.3（v1 基线）+ §10.1（v2 平台扩展：auth 按平台分、platform/authMode 字段、v1→v2 迁移）。
// 非法即拒（1001）；version>2 只读保护；
// 明文 token 防呆：以 ghp_/gho_/github_pat_ 开头的值一律视为明文拒绝写入
// （safeStorage 密文 base64 首字符恒为 'A'——DPAPI blob 首字节固定 0x01——不可能误命中）。

const fs = require('fs');
const path = require('path');
const { makeErr } = require('./errors');

const CONFIG_NAME = 'sync-config.json';
const STATE_NAME = 'sync-state.json';

const GITHUB_NAME_RE = /^[A-Za-z\d](?:[A-Za-z\d-]{0,37}[A-Za-z\d])?$/;
// v3.28.1：Gitee 登录名 = 个性地址（字母数字_-）或邮箱形态（a@b.c 逐段）——
//   「保存密码」允许填邮箱登录名（UI 占位符即如此），不能用 GitHub 用户名规则拒之门外。
const GITEE_USER_RE = /^[A-Za-z\d_-]+([.@][A-Za-z\d_-]+)*$/;
const PLAIN_TOKEN_RE = /^(ghp_|gho_|github_pat_)/;
const PLATFORMS = ['github', 'gitee']; // §10.2
const AUTH_MODES = ['token', 'password', 'ssh']; // §10.2：password 仅 gitee；ssh 需系统 git（CLI 检测在保存时做）

function blankPlatformAuth() {
  return { username: '', tokenEncrypted: '', tokenAlgo: 'safeStorage', tokenTail: '', savedAt: '' };
}

function defaultConfig() {
  return {
    version: 2,
    updatedAt: null,
    // §10.1：凭据按平台分；github 仅 token；gitee 可加 password（Gitee 账密，§10.4）
    auth: {
      github: null,
      gitee: null,
    },
    imageRepo: {
      platform: 'github',
      enabled: false,
      owner: '',
      repo: '',
      branch: 'main',
      pathPrefix: '',
      customDomain: '',
      cdnPrefix: '',
    },
    syncBindings: {}, // { [libId]: { platform, owner, repo, branch, authMode } }
    proxy: '',
  };
}

// §10.1 迁移：v1 → v2（读到旧版本自动升级，写回落 v2）
function migrateToV2(parsed) {
  if (!parsed || typeof parsed !== 'object' || parsed.version !== 1) return parsed;
  const v2 = defaultConfig();
  v2.updatedAt = parsed.updatedAt || null;
  v2.proxy = parsed.proxy || '';
  // auth 整体搬入 auth.github
  if (parsed.auth && typeof parsed.auth === 'object') {
    v2.auth.github = Object.assign(blankPlatformAuth(), parsed.auth);
  }
  v2.imageRepo = Object.assign(v2.imageRepo, parsed.imageRepo, { platform: 'github' });
  for (const k of Object.keys(parsed.syncBindings || {})) {
    v2.syncBindings[k] = Object.assign({}, parsed.syncBindings[k], { platform: 'github', authMode: 'token' });
  }
  return v2;
}

function err1001(msg) { return makeErr(1001, msg); }

function checkGithubName(v, label) {
  if (!GITHUB_NAME_RE.test(v)) throw err1001(label + ' 不是合法的 GitHub 用户名/仓库名');
}

function checkGiteeUser(v, label) {
  if (!GITEE_USER_RE.test(v) || v.length > 100) throw err1001(label + ' 不是合法的 Gitee 用户名/邮箱');
}

// git ref 规则简化版（§3.2：禁空格、..、~、^、:、\ 等）
function checkBranch(v, label) {
  if (!v || typeof v !== 'string') throw err1001(label + ' 分支名不能为空');
  if (/[\s~^:?*[\]\\]/.test(v) || v.includes('..') || v.startsWith('-') || v === '@' || v.endsWith('.lock')) {
    throw err1001(label + ' 分支名不合法');
  }
}

// 相对路径清洗：剥空段，禁 .. 与非法字符，防越界写仓库任意路径
function cleanPathPrefix(v) {
  if (!v) return '';
  const segs = String(v).split('/').map((s) => s.trim()).filter(Boolean);
  for (const seg of segs) {
    if (seg === '.' || seg === '..' || /[\\:*?"<>|]/.test(seg)) {
      throw err1001('pathPrefix 含不合法路径段：' + seg);
    }
  }
  return segs.join('/');
}

function checkHttpsUrl(v, label) {
  if (v && !/^https:\/\/[\w.-]+(:\d+)?(\/[\w\-./]*)?$/.test(v)) {
    throw err1001(label + ' 必须是 https:// 开头的地址');
  }
}

function checkProxy(v) {
  if (v && !/^https?:\/\/[\w.\-[\]]+(:\d+)?$/.test(v)) {
    throw err1001('proxy 必须为空（跟随系统）或 http(s)://host:port 格式');
  }
}

// 校验单平台凭据节（github/gitee 通用；§10.1）
function validatePlatformAuth(a, label, { isGitee = false } = {}) {
  if (a == null) return;
  if (typeof a !== 'object') throw err1001(label + ' 必须是对象或 null');
  if (a.tokenAlgo !== undefined && a.tokenAlgo !== null && a.tokenAlgo !== 'safeStorage') {
    throw err1001(label + '.tokenAlgo 仅支持 safeStorage');
  }
  // v3.28.1：按平台分流——GitHub 用户名走 GitHub 规则，Gitee 用户名/邮箱走 Gitee 规则
  if (a.username) {
    if (isGitee) checkGiteeUser(a.username, label + '.username');
    else checkGithubName(a.username, label + '.username');
  }
  if (a.tokenEncrypted) {
    if (PLAIN_TOKEN_RE.test(a.tokenEncrypted)) {
      throw err1001('检测到明文 Token，禁止直接写入配置（请在「同步设置」中粘贴）');
    }
    if (!/^[A-Za-z\d+/=\r\n]+$/.test(a.tokenEncrypted)) throw err1001(label + '.tokenEncrypted 不是合法 base64');
  }
  if (a.tokenTail && !/^[A-Za-z\d_]{4}$/.test(a.tokenTail)) {
    throw err1001(label + '.tokenTail 必须是 4 位字母/数字/下划线');
  }
  if (isGitee) {
    // Gitee 账密（§10.4）
    if (a.passwordAlgo !== undefined && a.passwordAlgo !== null && a.passwordAlgo !== 'safeStorage') {
      throw err1001(label + '.passwordAlgo 仅支持 safeStorage');
    }
    if (a.passwordEncrypted) {
      if (PLAIN_TOKEN_RE.test(a.passwordEncrypted)) {
        throw err1001('检测到明文密码形态异常，禁止直接写入配置');
      }
      if (!/^[A-Za-z\d+/=\r\n]+$/.test(a.passwordEncrypted)) throw err1001(label + '.passwordEncrypted 不是合法 base64');
    }
    if (a.passwordTail && !/^[A-Za-z\d_!@#$%^&*]{2}$/.test(a.passwordTail)) {
      throw err1001(label + '.passwordTail 必须是 2 位展示字符');
    }
  }
}

// 校验完整配置（写入前必过；读取时宽容，写入时严格）
// opts.hasGitCli：§10.2 ssh 模式需要系统 git——保存路径必须传探测结果；缺省跳过该检查（读取容错）
function validateConfig(cfg, opts) {
  const hasGitCli = opts && opts.hasGitCli;
  if (!cfg || typeof cfg !== 'object' || Array.isArray(cfg)) throw err1001('配置必须是对象');
  if (cfg.version !== 2) throw err1001('仅支持 version=2 的配置（v1 会在读取时自动迁移）');

  const a = cfg.auth;
  if (a != null) {
    if (typeof a !== 'object' || Array.isArray(a)) throw err1001('auth 必须是对象');
    validatePlatformAuth(a.github, 'auth.github');
    validatePlatformAuth(a.gitee, 'auth.gitee', { isGitee: true });
  }

  const img = cfg.imageRepo;
  if (img != null) {
    if (typeof img !== 'object') throw err1001('imageRepo 必须是对象');
    if (img.platform !== undefined && !PLATFORMS.includes(img.platform)) {
      throw err1001('imageRepo.platform 仅支持 github | gitee');
    }
    if (img.enabled) {
      checkGithubName(img.owner || '', 'imageRepo.owner');
      checkGithubName(img.repo || '', 'imageRepo.repo');
      checkBranch(img.branch || 'main', 'imageRepo.branch');
    } else {
      if (img.owner) checkGithubName(img.owner, 'imageRepo.owner');
      if (img.repo) checkGithubName(img.repo, 'imageRepo.repo');
      if (img.branch) checkBranch(img.branch, 'imageRepo.branch');
    }
    const cleaned = cleanPathPrefix(img.pathPrefix);
    if (cleaned !== img.pathPrefix) img.pathPrefix = cleaned; // 清洗后回写（剥空段）
    checkHttpsUrl(img.customDomain, 'imageRepo.customDomain');
    checkHttpsUrl(img.cdnPrefix, 'imageRepo.cdnPrefix');
  }

  const sb = cfg.syncBindings;
  if (sb != null) {
    if (typeof sb !== 'object' || Array.isArray(sb)) throw err1001('syncBindings 必须是对象');
    for (const k of Object.keys(sb)) {
      const b = sb[k];
      if (!b || typeof b !== 'object') throw err1001('syncBindings.' + k + ' 必须是对象');
      const platform = b.platform || 'github';
      if (!PLATFORMS.includes(platform)) throw err1001('syncBindings.' + k + '.platform 仅支持 github | gitee');
      const authMode = b.authMode || 'token';
      if (!AUTH_MODES.includes(authMode)) throw err1001('syncBindings.' + k + '.authMode 仅支持 token | password | ssh');
      if (authMode === 'password' && platform !== 'gitee') {
        throw err1001('账号密码认证仅 Gitee 支持（GitHub 2021.08 起禁止账密 git 操作）'); // §10.2
      }
      if (authMode === 'ssh' && hasGitCli === false) {
        throw makeErr(1007, '系统未安装 git，无法启用 SSH 同步模式'); // §10.2
      }
      checkGithubName(b.owner || '', 'syncBindings.' + k + '.owner');
      checkGithubName(b.repo || '', 'syncBindings.' + k + '.repo');
      checkBranch(b.branch || 'main', 'syncBindings.' + k + '.branch');
    }
  }

  checkProxy(cfg.proxy);
  return true;
}

// 读取配置：v1 → 自动迁移 v2（§10.1）；version>2 → 只读保护；损坏 → 默认
function loadConfig(userDataDir) {
  const file = path.join(userDataDir, CONFIG_NAME);
  if (!fs.existsSync(file)) return { config: defaultConfig(), readOnly: false };
  let parsed;
  try {
    parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return { config: defaultConfig(), readOnly: false };
  }
  if (parsed && typeof parsed === 'object' && typeof parsed.version === 'number' && parsed.version > 2) {
    return { config: Object.assign(defaultConfig(), parsed), readOnly: true };
  }
  if (parsed && typeof parsed === 'object' && parsed.version === 1) {
    parsed = migrateToV2(parsed); // §10.1
  }
  const d = defaultConfig();
  const config = Object.assign(d, parsed);
  config.auth = Object.assign({ github: null, gitee: null }, parsed.auth);
  config.imageRepo = Object.assign(defaultConfig().imageRepo, parsed.imageRepo);
  config.syncBindings =
    parsed.syncBindings && typeof parsed.syncBindings === 'object' && !Array.isArray(parsed.syncBindings)
      ? parsed.syncBindings
      : {};
  try { validateConfig(config); } catch { /* 磁盘已有配置非法：宽容读入，写入时再拒 */ }
  return { config, readOnly: false };
}

function atomicWrite(file, obj) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf-8');
  fs.renameSync(tmp, file);
}

// 保存配置：非法即拒（1001）；opts 透传 validateConfig（ssh 模式保存路径须传 { hasGitCli }，§10.2）
function saveConfig(userDataDir, config, opts) {
  validateConfig(config, opts);
  config.updatedAt = new Date().toISOString();
  atomicWrite(path.join(userDataDir, CONFIG_NAME), config);
  return config;
}

// sync:config:set 白名单补丁：只接受 imageRepo / syncBindings / proxy，auth 一律拒（1001）
function patchConfig(config, patch, allowedLibraryIds) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw err1001('patch 必须是对象');
  for (const k of Object.keys(patch)) {
    if (!['imageRepo', 'syncBindings', 'proxy'].includes(k)) {
      throw err1001('不允许修改字段：' + k + '（auth 请走 Token 设置入口）');
    }
  }
  if (patch.imageRepo !== undefined) {
    if (typeof patch.imageRepo !== 'object') throw err1001('imageRepo 必须是对象');
    config.imageRepo = Object.assign({}, config.imageRepo, patch.imageRepo);
    if (patch.imageRepo.enabled !== undefined) config.imageRepo.enabled = !!patch.imageRepo.enabled;
  }
  if (patch.syncBindings !== undefined) {
    if (typeof patch.syncBindings !== 'object' || Array.isArray(patch.syncBindings)) {
      throw err1001('syncBindings 必须是对象');
    }
    for (const k of Object.keys(patch.syncBindings)) {
      if (allowedLibraryIds && !allowedLibraryIds.has(k)) throw err1001('未知 libraryId：' + k);
      const v = patch.syncBindings[k];
      if (v === null) delete config.syncBindings[k];
      else config.syncBindings[k] = Object.assign({}, config.syncBindings[k], v);
    }
  }
  if (patch.proxy !== undefined) config.proxy = String(patch.proxy || '').trim();
  return config;
}

// ---------- sync-state.json（展示性元数据，损坏不影响同步正确性 §3.3） ----------
function defaultState() { return { version: 1, libraries: {} }; }

function loadState(userDataDir) {
  const file = path.join(userDataDir, STATE_NAME);
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return s && typeof s === 'object' && !Array.isArray(s) ? Object.assign(defaultState(), s) : defaultState();
  } catch {
    return defaultState();
  }
}

function saveState(userDataDir, state) {
  atomicWrite(path.join(userDataDir, STATE_NAME), state);
}

function updateLibraryState(userDataDir, libraryId, patch) {
  const state = loadState(userDataDir);
  const cur = state.libraries[libraryId] || {};
  state.libraries[libraryId] = Object.assign(cur, patch, { lastSyncedAt: new Date().toISOString() });
  saveState(userDataDir, state);
  return state.libraries[libraryId];
}

module.exports = {
  CONFIG_NAME,
  STATE_NAME,
  PLATFORMS,
  AUTH_MODES,
  defaultConfig,
  blankPlatformAuth,
  migrateToV2,
  validateConfig,
  loadConfig,
  saveConfig,
  patchConfig,
  defaultState,
  loadState,
  saveState,
  updateLibraryState,
};
