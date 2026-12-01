'use strict';
// sync/errors.js —— v2.0.0 错误码常量表 + 统一响应辅助 + 日志脱敏
// 码表与分段冻结于 docs/v2/03-后端设计-图床与同步.md §4.1，改动必须先改文档再改这里。

// 分段：0 成功 | 1xxx 本地/参数 | 2xxx 网络 | 3xxx 认证 | 4xxx 仓库资源 | 5xxx 限流 | 6xxx 同步状态 | 9xxx 系统
const E = {
  OK: 0,
  // 1xxx 本地/参数
  PARAM: 1001,
  NOT_CONFIGURED: 1002,
  LOCAL_IO: 1003,
  NO_SAFE_STORAGE: 1004,
  TOKEN_DECRYPT: 1005,
  PATH_ESCAPE: 1006,
  NO_GIT_CLI: 1007, // §10.3：系统 git CLI 不可用（ssh 模式无法启用）
  // 2xxx 网络
  TIMEOUT: 2001,
  UNREACHABLE: 2002,
  PROXY_FAIL: 2003,
  // 3xxx 认证
  AUTH_FAIL: 3001,
  FORBIDDEN: 3002,
  SSO_REQUIRED: 3003,
  SSH_AUTH_FAIL: 3004, // §10.3：SSH 认证失败（公钥被拒/known_hosts/agent 无凭据）
  // 4xxx 仓库资源
  REPO_NOT_FOUND: 4001,
  BRANCH_NOT_FOUND: 4002,
  FILE_NOT_FOUND: 4003,
  REPO_FULL: 4004,
  PUSH_REJECTED: 4005,
  // 5xxx 限流
  RATE_LIMIT: 5001,
  RATE_LIMIT_SECONDARY: 5002,
  // 6xxx 同步状态
  CONFLICTS: 6001,
  IN_FLIGHT: 6002,
  NO_CHANGES: 6003,
  DIRTY_HEAD: 6004,
  FIRST_SYNC_DIVERGED: 6005,
  // 9xxx 系统
  UNKNOWN: 9001,
};

const MESSAGES = {
  0: '成功',
  1001: '参数或配置校验失败',
  1002: '同步尚未配置',
  1003: '本地文件读写失败',
  1004: '本机加密组件不可用',
  1005: '凭据无法解密，请重新粘贴 Token',
  1006: '路径越界，已拒绝',
  1007: '系统未安装 git 或不可执行，SSH 同步模式无法启用',
  2001: '请求超时，请检查网络或代理',
  2002: '网络不可达，请检查网络或代理',
  2003: '代理连接失败',
  3001: 'Token 无效或已过期，请重新粘贴',
  3002: '权限不足，请检查 Token 仓库范围与 Contents 权限',
  3003: '该 Token 需要完成 SSO 授权',
  3004: 'SSH 认证失败：请确认 ssh-agent 已加载密钥且 known_hosts 已信任该主机',
  4001: '仓库不存在，请检查用户名/仓库名拼写与可见性',
  4002: '分支不存在',
  4003: '文件不存在',
  4004: '仓库配额已满',
  4005: '推送被拒绝，请再次尝试同步',
  5001: 'GitHub API 小时配额已用尽',
  5002: '触发 GitHub 次要限流，请稍后再试',
  6001: '存在待处理的冲突（数据已安全保存为副本）',
  6002: '有同步正在进行中，请稍候',
  6003: '没有需要同步的变更',
  6004: '本地有未完成的合并残留',
  6005: '首次同步：本地与远端都有内容，需要选择合并策略',
  9001: '未知异常',
};

function messageOf(code) {
  return MESSAGES[code] || '未知错误（' + code + '）';
}

// 构造带错误码的异常（供深层模块抛出，index.js 统一转响应）
function makeErr(code, message, data) {
  const e = new Error(message || messageOf(code));
  e.code = code;
  if (data !== undefined) e.data = data;
  return e;
}

// ---------- 日志脱敏（§6.3：先脱敏再落盘，不是落盘后删） ----------
// 规则：
//   1) PAT 明文形态（ghp_/gho_/github_pat_ + 足够长度）→ ***
//   2) Authorization 头值 → ***
//   3) URL 内嵌凭据 https://user:pass@ 与 https://user@ → https://***@
function redactSecrets(input) {
  let s = String(input == null ? '' : input);
  s = s.replace(/(ghp_|gho_|github_pat_)[A-Za-z\d_]{16,}/g, '***');
  s = s.replace(/(access_token=)[A-Za-z\d_\-]{8,}/gi, '$1***'); // Gitee query 形态（§10.6）
  s = s.replace(/(authorization\s*:\s*)\S+/gi, '$1***');
  s = s.replace(/(https?:\/\/)[^\s/@]+:[^\s/@]+@/gi, '$1***@');
  s = s.replace(/(https?:\/\/)[^\s/@]+@/gi, '$1***@');
  return s;
}

module.exports = { E, MESSAGES, messageOf, makeErr, redactSecrets };
