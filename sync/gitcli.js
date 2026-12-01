'use strict';
// sync/gitcli.js —— 系统 git CLI 检测 + spawn 封装（ssh 同步通道专用，设计文档 §10.5）
// 红线：不写 credential helper、不内嵌凭据，remote URL 恒净（SSH 形态 git@host:o/r.git）；
//       stderr/stdout 出本模块前过 redactSecrets。
// 可测性：_impl 可注入（测试替换真实 spawn），detect 结果可缓存可重置。

const { spawn } = require('child_process');
const { E, redactSecrets } = require('./errors');

const GIT_TIMEOUT = 120000; // fetch/push/merge 超时（§10.5）

function makeErr(code, message, data) {
  const e = new Error(redactSecrets(message));
  e.code = code;
  if (data !== undefined) e.data = data;
  return e;
}

// spawn 实现包装（测试注入点）
let _impl = null;
function setImpl(fn) { _impl = fn; }

function spawnGit(args, { cwd, timeoutMs = GIT_TIMEOUT } = {}) {
  return new Promise((resolve) => {
    if (_impl) {
      _impl(args, { cwd, timeoutMs }).then(resolve, (e) => resolve({ code: -1, stdout: '', stderr: String((e && e.message) || e) }));
      return;
    }
    let child;
    try {
      child = spawn('git', args, { cwd, windowsHide: true });
    } catch (e) {
      resolve({ code: -1, stdout: '', stderr: String((e && e.message) || e) });
      return;
    }
    let stdout = '';
    let stderr = '';
    let done = false;
    const timer = setTimeout(() => {
      if (!done) {
        done = true;
        try { child.kill(); } catch {}
        resolve({ code: -1, stdout, stderr, timedOut: true });
      }
    }, timeoutMs);
    child.stdout.on('data', (d) => { stdout += d; });
    child.stderr.on('data', (d) => { stderr += d; });
    child.on('error', (e) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code: -1, stdout, stderr: String((e && e.message) || e), notFound: e.code === 'ENOENT' });
    });
    child.on('close', (code) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve({ code, stdout, stderr });
    });
  });
}

// ---------- 系统 git 检测（启动/保存配置时探测，结果缓存） ----------
let detectCache = null; // { available, version } | null

function resetDetect() { detectCache = null; }

async function detectGitCli() {
  if (detectCache) return detectCache;
  const r = await spawnGit(['--version'], { timeoutMs: 5000 });
  const m = /git version ([\w.\-]+)/.exec(r.stdout || '');
  detectCache = r.code === 0 && m
    ? { available: true, version: m[1] }
    : { available: false, version: null };
  return detectCache;
}

// ---------- stderr → 冻结错误码分类（§10.5） ----------
function classifyCliError(result, opLabel, { isSsh = false } = {}) {
  const text = String((result.stderr || '') + '\n' + (result.stdout || ''));
  if (result.timedOut) return makeErr(E.TIMEOUT, opLabel + '超时（' + Math.round(GIT_TIMEOUT / 1000) + 's）');
  if (result.notFound || /git.{0,20}(不是内部或外部命令|is not recognized|No such file)/i.test(text)) {
    return makeErr(E.NO_GIT_CLI, '系统未安装 git，SSH 同步模式不可用');
  }
  if (/Permission denied \(publickey\)|Could not read from remote repository/i.test(text)) {
    return makeErr(E.SSH_AUTH_FAIL, 'SSH 认证失败：请确认 ssh-agent 已加载密钥且 known_hosts 已信任该主机');
  }
  if (/Host key verification failed/i.test(text)) {
    return makeErr(E.SSH_AUTH_FAIL, 'SSH 主机校验失败：请先手动 git ls-remote 或 ssh 连接一次以信任该主机');
  }
  if (/Authentication failed|401/i.test(text)) {
    return makeErr(E.AUTH_FAIL, '认证失败：请检查该平台账号凭据设置');
  }
  if (/403|access denied|denied to/i.test(text)) {
    return makeErr(E.FORBIDDEN, '权限不足：请检查该账号对该仓库的权限');
  }
  if (/repository .* (not found|does not appear)|404|not found/i.test(text)) {
    return makeErr(E.REPO_NOT_FOUND, '仓库不存在（检查用户名/仓库名拼写与可见性）');
  }
  if (/non-fast-forward|rejected|fetch first|behind/i.test(text)) {
    return makeErr(E.PUSH_REJECTED, '推送被拒绝：远端有本机没有的提交');
  }
  if (/ENOTFOUND|ECONNREFUSED|ETIMEDOUT|Could not resolve host|Connection (refused|timed out)|network/i.test(text)) {
    return makeErr(E.UNREACHABLE, '网络不可达，请检查网络或代理设置');
  }
  return makeErr(E.UNKNOWN, opLabel + '失败：' + text.slice(0, 400));
}

// ssh 模式 remote URL（HTTPS 形态无法走 SSH 认证）
function sshRemoteUrl(platform, owner, repo) {
  const host = platform === 'gitee' ? 'gitee.com' : 'github.com';
  return 'git@' + host + ':' + owner + '/' + repo + '.git';
}

module.exports = { detectGitCli, resetDetect, spawnGit, setImpl, classifyCliError, sshRemoteUrl, GIT_TIMEOUT };
