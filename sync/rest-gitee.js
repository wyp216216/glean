'use strict';
// sync/rest-gitee.js —— Gitee REST v5 适配器（图床）
// 设计文档 §10.6：与 GitHub 的全部差异收敛在本文件：
//   1. 鉴权走 query `access_token=`（不在 header；错误信息由 redactSecrets 统一脱敏）
//   2. 上传：新建 POST / 更新 PUT（更新必须带 sha，PUT 无 sha 会报错）
//   3. 图床外链：https://gitee.com/{o}/{r}/raw/{branch}/{path}
//   4. 无 x-ratelimit 头 → rateCache 永不更新，getRate() 恒 null（§10.6）

const { E } = require('./errors');
const core = require('./rest-core');

const API_BASE = 'https://gitee.com/api/v5';

// access_token 一律拼在 query（URL 全程可能进错误信息 → 依赖 errors.redactSecrets 的 access_token= 规则）
function url(pathname, token) {
  const sep = pathname.includes('?') ? '&' : '?';
  return API_BASE + pathname + sep + 'access_token=' + encodeURIComponent(token || '');
}

async function req(pathname, token, opts = {}) {
  return core.ghJson(url(pathname, token), Object.assign({ tokenStyle: 'query' }, opts));
}

// 图床外链规则：cdnPrefix > customDomain > gitee.com raw（§10.6）
function buildImageUrl(cfg, relPath) {
  const base = cfg.cdnPrefix
    ? cfg.cdnPrefix.replace(/\/+$/, '')
    : cfg.customDomain
      ? cfg.customDomain.replace(/\/+$/, '')
      : 'https://gitee.com/' + cfg.owner + '/' + cfg.repo + '/raw/' + cfg.branch;
  return base + '/' + core.encodePath(relPath);
}

/**
 * 上传图片（Gitee 语义：有 sha → PUT 更新；无 sha → POST 新建）。
 * 其余校验/路径构造/时间戳文件名与 GitHub 共用 rest-core.prepareUpload。
 */
async function uploadImage({ cfg, token, absPath, origName, bytes = null, now = null, timeoutMs = 60000 }) {
  const { buf, relPath, apiPath, displayName } = core.prepareUpload({ cfg, absPath, origName, bytes, now });

  let sha = null;
  try {
    const cur = await req(apiPath + '?ref=' + encodeURIComponent(cfg.branch), token, { fallback404: E.FILE_NOT_FOUND });
    if (cur && cur.sha) sha = cur.sha;
  } catch (e) {
    if (e.code !== E.FILE_NOT_FOUND && e.code !== E.REPO_NOT_FOUND) throw e; // 404 = 新建，正常
  }

  const body = {
    message: 'upload: ' + relPath,
    content: Buffer.from(buf).toString('base64'),
    branch: cfg.branch,
  };
  if (sha) body.sha = sha; // Gitee：更新必须带 sha

  await req(apiPath, token, {
    method: sha ? 'PUT' : 'POST',
    timeoutMs,
    fallback404: E.REPO_NOT_FOUND,
    body,
  });

  const imageUrl = buildImageUrl(cfg, relPath);
  return {
    url: imageUrl,
    markdown: '![' + displayName + '](' + imageUrl + ')',
    size: buf.length,
    path: relPath,
  };
}

/** 测试仓库连通性与权限（Gitee v5 同样返回 full_name/private/default_branch）。 */
async function testRepo({ owner, repo, token, timeoutMs = 30000 }) {
  const data = await req(
    '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo),
    token,
    { timeoutMs }
  );
  return {
    fullName: (data && data.full_name) || owner + '/' + repo,
    private: !!(data && data.private),
    defaultBranch: (data && data.default_branch) || 'master',
    rate: core.getRate(),
  };
}

/** 列出图床已有文件（Gitee contents 返回结构与 GitHub 对齐；404 → 空列表）。 */
async function listImages({ cfg, token, page = 1, perPage = 50 }) {
  if (!cfg || !cfg.owner || !cfg.repo) throw core.ghError(E.NOT_CONFIGURED, '图床仓库尚未配置');
  const api = '/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo)
    + '/contents' + (cfg.pathPrefix ? '/' + core.encodePath(cfg.pathPrefix) : '')
    + '?ref=' + encodeURIComponent(cfg.branch);
  let arr;
  try {
    arr = await req(api, token, { fallback404: E.FILE_NOT_FOUND });
  } catch (e) {
    if (e.code === E.FILE_NOT_FOUND || e.code === E.REPO_NOT_FOUND) return { items: [], page, total: 0 };
    throw e;
  }
  if (!Array.isArray(arr)) throw core.ghError(9001, '图床目录返回格式异常');
  const items = arr
    .filter((x) => x && x.type === 'file')
    .map((x) => ({
      name: x.name,
      path: x.path,
      size: x.size,
      url: buildImageUrl(cfg, x.path),
      downloadUrl: x.download_url || null,
    }));
  const total = items.length;
  const start = (Math.max(1, page) - 1) * perPage;
  return { items: items.slice(start, start + perPage), page: Math.max(1, page), total };
}

module.exports = { uploadImage, testRepo, listImages, buildImageUrl, API_BASE };
