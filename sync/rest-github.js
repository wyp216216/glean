'use strict';
// sync/rest-github.js —— GitHub REST 适配器（图床）
// v1 基线行为原样迁移到 rest-core 之上（§4.3/§4.4），本文件只保留平台差异：
// 鉴权 Bearer 头、x-github-api-version、raw.githubusercontent.com 外链。

const { E } = require('./errors');
const core = require('./rest-core');

const API_BASE = 'https://api.github.com';
const GH_HEADERS = { accept: 'application/vnd.github+json', 'x-github-api-version': '2022-11-28' };

function url(pathname) { return API_BASE + pathname; }

async function req(pathname, opts = {}) {
  return core.ghJson(url(pathname), Object.assign({ tokenStyle: 'bearer', extraHeaders: GH_HEADERS }, opts));
}

// 图片 URL 规则：cdnPrefix > customDomain > raw.githubusercontent.com（§3.1，冻结不变）
function buildImageUrl(cfg, relPath) {
  const base = cfg.cdnPrefix
    ? cfg.cdnPrefix.replace(/\/+$/, '')
    : cfg.customDomain
      ? cfg.customDomain.replace(/\/+$/, '')
      : 'https://raw.githubusercontent.com/' + cfg.owner + '/' + cfg.repo + '/' + cfg.branch;
  return base + '/' + core.encodePath(relPath);
}

/**
 * 上传图片（§1.1：Contents REST PUT，两步走：GET sha → PUT 覆盖/新建）。
 */
async function uploadImage({ cfg, token, absPath, origName, bytes = null, now = null, timeoutMs = 60000 }) {
  const { buf, relPath, apiPath, displayName } = core.prepareUpload({ cfg, absPath, origName, bytes, now });

  let sha = null;
  try {
    const cur = await req(apiPath + '?ref=' + encodeURIComponent(cfg.branch), { token, fallback404: E.FILE_NOT_FOUND });
    if (cur && cur.sha) sha = cur.sha;
  } catch (e) {
    if (e.code !== E.FILE_NOT_FOUND && e.code !== E.REPO_NOT_FOUND) throw e; // 404 = 新建，正常
  }

  await req(apiPath, {
    method: 'PUT',
    token,
    timeoutMs,
    fallback404: E.REPO_NOT_FOUND,
    body: {
      message: 'upload: ' + relPath,
      content: Buffer.from(buf).toString('base64'),
      branch: cfg.branch,
      sha: sha || undefined,
    },
  });

  const imageUrl = buildImageUrl(cfg, relPath);
  return {
    url: imageUrl,
    markdown: '![' + displayName + '](' + imageUrl + ')',
    size: buf.length,
    path: relPath,
  };
}

/** 测试仓库连通性与权限（sync:test；§4.3：404 提示拼写、401 提示重贴 PAT）。 */
async function testRepo({ owner, repo, token, timeoutMs = 30000 }) {
  const data = await req(
    '/repos/' + encodeURIComponent(owner) + '/' + encodeURIComponent(repo),
    { token, timeoutMs }
  );
  return {
    fullName: (data && data.full_name) || owner + '/' + repo,
    private: !!(data && data.private),
    defaultBranch: (data && data.default_branch) || 'main',
    rate: core.getRate(),
  };
}

/** 列出图床已有文件（image:list；404 → 空列表，视为还没传过东西 §4.3）。 */
async function listImages({ cfg, token, page = 1, perPage = 50 }) {
  if (!cfg || !cfg.owner || !cfg.repo) throw core.ghError(E.NOT_CONFIGURED, '图床仓库尚未配置');
  const api = '/repos/' + encodeURIComponent(cfg.owner) + '/' + encodeURIComponent(cfg.repo)
    + '/contents' + (cfg.pathPrefix ? '/' + core.encodePath(cfg.pathPrefix) : '')
    + '?ref=' + encodeURIComponent(cfg.branch);
  let arr;
  try {
    arr = await req(api, { token, fallback404: E.FILE_NOT_FOUND });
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
