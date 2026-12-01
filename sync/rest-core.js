'use strict';
// sync/rest-core.js —— 平台无关 REST 网络核心（图床唯一 fetch 出口的基础层）
// 设计文档 §4.3/§4.4（v1 基线）+ §10.6（平台适配边界）。
// 失败路径分类规则集中于此：HTTP 状态码 + 响应体关键字 → 冻结错误码；业务层只认 code。
// 网络层统一走 globalThis.fetch（测试替换该入口即可 mock 全部）。

const { E, redactSecrets } = require('./errors');

const IMAGE_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'avif', 'ico']);
const MAX_IMAGE_BYTES = 20 * 1024 * 1024; // Contents API 上限 100MB，取保守值

// 最新限流头缓存（§4.4；Gitee 无 x-ratelimit 头，自然不更新 → rateRemaining 恒 null，§10.6）
const rateCache = { remaining: null, reset: null };
function getRate() { return Object.assign({}, rateCache); }

function ghError(code, message, data) {
  const e = new Error(redactSecrets(message));
  e.code = code;
  if (data !== undefined) e.data = data;
  return e;
}

function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

// 分类规则（§4.3 + §10.6 Gitee 语义对齐）：
// 401→3001；403 按 body 关键字分 5001/3003/3002；404→fallback(4001/4003)；429→5002；5xx→2002
function classify(status, bodyText, fallback404) {
  const b = String(bodyText || '').toLowerCase();
  if (status === 401) return { code: 3001, message: 'Token 无效或已过期，请重新粘贴 PAT' };
  if (status === 403) {
    if (b.includes('rate limit')) return { code: 5001, message: 'API 小时配额已用尽' };
    if (b.includes('saml')) return { code: 3003, message: '该 Token 需要完成 SSO 授权后使用' };
    return { code: 3002, message: '权限不足：请检查 Token 是否勾选了该仓库并授予 Contents 读写' };
  }
  if (status === 404) {
    return fallback404 === E.FILE_NOT_FOUND
      ? { code: E.FILE_NOT_FOUND, message: '文件不存在' }
      : { code: E.REPO_NOT_FOUND, message: '仓库不存在（检查用户名/仓库名拼写与可见性）' };
  }
  if (status === 429) return { code: 5002, message: '触发次要限流' };
  if (status >= 500) return { code: 2002, message: '服务端错误（HTTP ' + status + '）' };
  return { code: 9001, message: '服务端返回未预期的状态码 ' + status };
}

/**
 * 统一请求入口（平台无关）。
 * @param {Object} o
 *   url        完整 URL（鉴权 query 由适配器拼好，或 tokenStyle='bearer' 时注入头）
 *   tokenStyle 'bearer'（GitHub）| 'query'（Gitee：url 已带 access_token，这里不再处理）
 * 重试策略（§4.4）：GET 网络失败重试 2 次（1s/2s 退避）；写方法不自动重试；
 * 429 带 Retry-After(≤30s) 时等一次。主限流绝不重试。
 */
async function ghFetch(url, { method = 'GET', body = null, token = '', tokenStyle = 'bearer', timeoutMs = 30000, fallback404 = 4001, extraHeaders = null } = {}) {
  let attempt = 0;
  for (;;) {
    attempt++;
    let res = null;
    let netErr = null;
    try {
      res = await fetch(url, {
        method,
        headers: Object.assign(
          { accept: 'application/json' },
          token && tokenStyle === 'bearer' ? { authorization: 'Bearer ' + token } : {},
          body ? { 'content-type': 'application/json' } : {},
          extraHeaders || {}
        ),
        body: body ? JSON.stringify(body) : undefined,
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (e) {
      netErr = e;
    }

    if (netErr) {
      const isTimeout = netErr.name === 'TimeoutError' || netErr.name === 'AbortError';
      if (method === 'GET' && attempt <= 2) { await sleep(attempt * 1000); continue; }
      if (isTimeout) throw ghError(E.TIMEOUT, '请求超时（' + Math.round(timeoutMs / 1000) + 's），请检查网络或代理');
      throw ghError(E.UNREACHABLE, '网络不可达：' + (netErr.message || netErr.name || 'fetch failed'));
    }

    const remaining = res.headers && res.headers.get('x-ratelimit-remaining');
    const reset = res.headers && res.headers.get('x-ratelimit-reset');
    if (remaining != null) {
      rateCache.remaining = Number(remaining);
      rateCache.reset = reset ? Number(reset) : null;
    }

    if (res.status === 429) {
      const retryAfter = Number(res.headers && res.headers.get('retry-after') || 0);
      if (attempt === 1 && retryAfter > 0 && retryAfter <= 30) { await sleep(retryAfter * 1000); continue; }
      throw ghError(E.RATE_LIMIT_SECONDARY, '触发次要限流，请稍后再试');
    }

    if (!res.ok) {
      const bodyText = await res.text().catch(() => '');
      const c = classify(res.status, bodyText, fallback404);
      throw ghError(c.code, c.message);
    }
    return res;
  }
}

async function ghJson(url, opts) {
  const res = await ghFetch(url, opts);
  const text = await res.text();
  try { return text ? JSON.parse(text) : {}; } catch { return {}; }
}

// ---------- 公共工具（平台无关） ----------

function sanitizeFileName(name) {
  return String(name).replace(/[\\/:*?"<>|\u0000-\u001f]/g, '_').slice(0, 120) || 'image';
}

function stamp(d) {
  const x = d || new Date();
  const p = (n) => String(n).padStart(2, '0');
  return x.getFullYear() + p(x.getMonth() + 1) + p(x.getDate()) + '-' + p(x.getHours()) + p(x.getMinutes()) + p(x.getSeconds());
}

function encodePath(p) {
  return p.split('/').map(encodeURIComponent).join('/');
}

// 上传前置：平台无关的校验 + 内容读取 + 目标路径构造（适配器只差提交方式与 URL）
function prepareUpload({ cfg, absPath, origName, bytes, now }) {
  if (!cfg || !cfg.owner || !cfg.repo) throw ghError(E.NOT_CONFIGURED, '图床仓库尚未配置');
  const m = /\.([a-z0-9]+)$/i.exec(origName || '');
  const ext = m ? m[1].toLowerCase() : (bytes ? 'png' : '');
  if (!IMAGE_EXT.has(ext)) {
    throw ghError(E.PARAM, '不支持的图片格式：.' + (ext || '未知') + '（支持 png/jpg/jpeg/gif/webp/bmp/avif/ico）');
  }
  let buf;
  if (bytes) {
    buf = bytes;
  } else {
    const fs = require('fs');
    let st;
    try { st = fs.statSync(absPath); } catch { throw ghError(E.LOCAL_IO, '本地图片不存在或不可读'); }
    if (st.size > MAX_IMAGE_BYTES) throw ghError(E.PARAM, '图片超过 20MB，不适合放图床（请压缩后再试）');
    buf = fs.readFileSync(absPath);
  }
  if (!buf || !buf.length) throw ghError(E.PARAM, '图片内容为空');
  if (buf.length > MAX_IMAGE_BYTES) throw ghError(E.PARAM, '图片超过 20MB，不适合放图床（请压缩后再试）');

  const prefix = cfg.pathPrefix ? cfg.pathPrefix + '/' : '';
  const baseNoExt = sanitizeFileName(String(origName || 'image').replace(/\.[a-z0-9]+$/i, ''));
  const relPath = prefix + stamp(now) + '-' + baseNoExt + '.' + ext;
  const apiPath = '/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo)
    + '/contents/' + encodePath(relPath);
  return { buf, relPath, apiPath, displayName: sanitizeFileName(baseNoExt) };
}

module.exports = {
  getRate, ghError, classify, sleep, ghFetch, ghJson,
  sanitizeFileName, stamp, encodePath, prepareUpload,
  IMAGE_EXT, MAX_IMAGE_BYTES,
};
