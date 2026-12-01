'use strict';
// sync/vault.js —— safeStorage 凭据封装
// v1 基线：设计文档 §3.4 四条路径（设置/使用/失效/清除）。
// v2 扩展（§10.1/§10.4）：凭据按平台分（github / gitee 各一套），Gitee 支持账密（password 节）。
// 红线：
//   - isEncryptionAvailable() 为 false → 拒存（1004），绝不降级明文
//   - 明文凭据只在本模块函数作用域内存活，绝不落盘、绝不回传渲染层
//   - 解密失败（换机/重装/手拷配置）→ 1005 + 自动清除该平台凭据节，引导重新粘贴
// 兼容：getToken()/hasToken() 等不传 platform 时默认 'github'（v1 调用面不变）。
// 依赖注入：safeStorage（生产 = electron.safeStorage，测试 = stub 可逆实现）

const PLATFORM_DEFAULT = 'github';

function createVault({ safeStorage, getConfig, setConfig }) {
  function node(platform) {
    const cfg = getConfig();
    const p = platform || PLATFORM_DEFAULT;
    return (cfg && cfg.auth && cfg.auth[p]) || null;
  }

  function writeNode(platform, value) {
    const cfg = getConfig();
    if (!cfg.auth || typeof cfg.auth !== 'object') cfg.auth = { github: null, gitee: null };
    cfg.auth[platform || PLATFORM_DEFAULT] = value;
    setConfig(cfg);
  }

  function hasToken(platform) {
    const a = node(platform);
    return !!(a && a.tokenEncrypted);
  }

  function tokenTail(platform) {
    const a = node(platform);
    return (a && a.tokenTail) || null;
  }

  // 【设置】粘贴 Token → 加密落盘。返回 { hasToken, tokenTail, platform }，明文不回传。
  function setToken(platform, pat, username) {
    if (pat === undefined) { pat = platform; platform = PLATFORM_DEFAULT; } // v1 兼容：setToken(pat)
    pat = String(pat == null ? '' : pat).trim();
    if (pat.length < 20 || /\s/.test(pat)) {
      throw Object.assign(new Error('Token 格式不合法：长度需 ≥ 20 且不含空白字符'), { code: 1001 });
    }
    if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function'
      || !safeStorage.isEncryptionAvailable()) {
      throw Object.assign(
        new Error('本机加密组件不可用，已拒绝保存（绝不会明文落盘），请更新系统或应用'),
        { code: 1004 }
      );
    }
    const enc = Buffer.from(safeStorage.encryptString(pat)).toString('base64');
    const prev = node(platform) || {};
    writeNode(platform, {
      username: (typeof username === 'string' && username.trim()) ? username.trim() : (prev.username || ''),
      tokenEncrypted: enc,
      tokenAlgo: 'safeStorage',
      tokenTail: pat.slice(-4),
      savedAt: new Date().toISOString(),
      ...(platform === 'gitee' && prev.passwordEncrypted
        ? { passwordEncrypted: prev.passwordEncrypted, passwordAlgo: prev.passwordAlgo || 'safeStorage', passwordTail: prev.passwordTail || '', passwordSavedAt: prev.passwordSavedAt || '' }
        : {}),
    });
    return { hasToken: true, tokenTail: pat.slice(-4), platform: platform || PLATFORM_DEFAULT };
  }

  // 清除加密数据但保留 username（便于 UI 展示，也方便重贴后对上账号）
  function clearAuthData(cfg, platform) {
    const a = cfg.auth && cfg.auth[platform];
    const username = (a && a.username) || '';
    const kept = username
      ? Object.assign({ username, tokenEncrypted: '', tokenAlgo: 'safeStorage', tokenTail: '', savedAt: '' },
        platform === 'gitee' && a && a.passwordEncrypted
          ? { passwordEncrypted: a.passwordEncrypted, passwordAlgo: a.passwordAlgo || 'safeStorage', passwordTail: a.passwordTail || '', passwordSavedAt: a.passwordSavedAt || '' }
          : {})
      : null;
    cfg.auth[platform] = kept;
  }

  // 【使用】解密到主进程内存。失败 → 1005 + 自动清该平台凭据节并落盘（§3.4 失效路径）
  function getToken(platform) {
    const p = platform || PLATFORM_DEFAULT;
    const a = node(p);
    if (!a || !a.tokenEncrypted) return null;
    if (a.tokenAlgo !== 'safeStorage') {
      const cfg = getConfig();
      clearAuthData(cfg, p);
      setConfig(cfg);
      throw Object.assign(new Error('凭据算法不受支持，请重新粘贴 Token'), { code: 1005 });
    }
    try {
      const buf = safeStorage.decryptString(Buffer.from(a.tokenEncrypted, 'base64'));
      const s = typeof buf === 'string' ? buf : buf.toString('utf-8');
      if (!s) throw new Error('解密结果为空');
      return s;
    } catch {
      const cfg = getConfig();
      clearAuthData(cfg, p);
      setConfig(cfg);
      throw Object.assign(
        new Error('凭据无法在本机解密（换机或重装系统后属正常现象），请重新粘贴 Token'),
        { code: 1005 }
      );
    }
  }

  // 【清除】
  function clearToken(platform) {
    const p = platform || PLATFORM_DEFAULT;
    const cfg = getConfig();
    if (!cfg.auth || typeof cfg.auth !== 'object') cfg.auth = { github: null, gitee: null };
    cfg.auth[p] = null;
    setConfig(cfg);
    return { hasToken: false, platform: p };
  }

  // ---------- Gitee 账密（§10.4：git onAuth 用；图床 REST 仍需令牌） ----------

  function hasPassword() {
    const a = node('gitee');
    return !!(a && a.passwordEncrypted);
  }

  function passwordTail() {
    const a = node('gitee');
    return (a && a.passwordTail) || null;
  }

  // 【设置】Gitee 账密 → 密码加密落盘（username 明文，非凭据）
  function setPassword(username, password) {
    username = String(username == null ? '' : username).trim();
    password = String(password == null ? '' : password);
    if (!username) throw Object.assign(new Error('Gitee 用户名不能为空'), { code: 1001 });
    if (password.length < 6 || /\s/.test(password)) {
      throw Object.assign(new Error('密码格式不合法：长度需 ≥ 6 且不含空白字符'), { code: 1001 });
    }
    if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function'
      || !safeStorage.isEncryptionAvailable()) {
      throw Object.assign(new Error('本机加密组件不可用，已拒绝保存'), { code: 1004 });
    }
    const enc = Buffer.from(safeStorage.encryptString(password)).toString('base64');
    const prev = node('gitee') || {};
    writeNode('gitee', {
      username,
      tokenEncrypted: prev.tokenEncrypted || '',
      tokenAlgo: 'safeStorage',
      tokenTail: prev.tokenTail || '',
      savedAt: prev.savedAt || '',
      passwordEncrypted: enc,
      passwordAlgo: 'safeStorage',
      passwordTail: password.slice(-2),
      passwordSavedAt: new Date().toISOString(),
    });
    return { hasPassword: true, passwordTail: password.slice(-2) };
  }

  // 【使用】解密 Gitee 账密 → { username, password }；失败 → 1005 + 自动清账密节
  function getPassword() {
    const a = node('gitee');
    if (!a || !a.passwordEncrypted) return null;
    try {
      const buf = safeStorage.decryptString(Buffer.from(a.passwordEncrypted, 'base64'));
      const s = typeof buf === 'string' ? buf : buf.toString('utf-8');
      if (!s) throw new Error('解密结果为空');
      return { username: a.username || '', password: s };
    } catch {
      const cfg = getConfig();
      if (cfg.auth && cfg.auth.gitee) {
        delete cfg.auth.gitee.passwordEncrypted;
        delete cfg.auth.gitee.passwordAlgo;
        delete cfg.auth.gitee.passwordTail;
        delete cfg.auth.gitee.passwordSavedAt;
        if (!cfg.auth.gitee.tokenEncrypted) cfg.auth.gitee = null;
      }
      setConfig(cfg);
      throw Object.assign(new Error('Gitee 账密无法在本机解密，请重新设置'), { code: 1005 });
    }
  }

  function clearPassword() {
    const cfg = getConfig();
    if (cfg.auth && cfg.auth.gitee) {
      delete cfg.auth.gitee.passwordEncrypted;
      delete cfg.auth.gitee.passwordAlgo;
      delete cfg.auth.gitee.passwordTail;
      delete cfg.auth.gitee.passwordSavedAt;
      if (!cfg.auth.gitee.tokenEncrypted && !cfg.auth.gitee.username) cfg.auth.gitee = null;
    }
    setConfig(cfg);
    return { hasPassword: false };
  }

  return {
    hasToken, tokenTail, setToken, getToken, clearToken,
    hasPassword, passwordTail, setPassword, getPassword, clearPassword,
  };
}

module.exports = { createVault };
