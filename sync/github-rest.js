'use strict';
// sync/github-rest.js —— 图床 REST 平台路由（v2.1）
// 文件名保留（历史出口 + 测试兼容），实际是「唯一 fetch 出口」的平台分发层：
//   platform 取值 'github'（默认）| 'gitee'，来源：调用参数 > cfg.platform（imageRepo.platform）。
// 失败路径分类/重试/限流头全部在 rest-core（§4.3/§4.4 + §10.6），本文件零网络代码。

const core = require('./rest-core');
const github = require('./rest-github');
const gitee = require('./rest-gitee');

function adapter(platform) {
  return platform === 'gitee' ? gitee : github;
}

// platform 解析优先级：显式参数 > cfg.platform > 'github'
function pickPlatform(opts) {
  if (opts && opts.platform) return opts.platform;
  if (opts && opts.cfg && opts.cfg.platform) return opts.cfg.platform;
  return 'github';
}

async function uploadImage(opts) {
  return adapter(pickPlatform(opts)).uploadImage(opts);
}

async function testRepo(opts) {
  return adapter(pickPlatform(opts)).testRepo(opts);
}

async function listImages(opts) {
  return adapter(pickPlatform(opts)).listImages(opts);
}

// 兼容 v1 二参签名：buildImageUrl(cfg, relPath)——platform 缺省按 cfg.platform，再缺省 github
function buildImageUrl(cfg, relPath, platform) {
  return adapter(platform || (cfg && cfg.platform) || 'github').buildImageUrl(cfg, relPath);
}

module.exports = {
  // 业务入口（带平台分发）
  uploadImage, testRepo, listImages, buildImageUrl,
  // v1 兼容直通（§4.3 分类规则/限流头缓存，平台无关）
  getRate: core.getRate,
  classify: core.classify,
  IMAGE_EXT: core.IMAGE_EXT,
  MAX_IMAGE_BYTES: core.MAX_IMAGE_BYTES,
  // 内部（测试/诊断用）
  adapter,
  API_BASES: { github: github.API_BASE, gitee: gitee.API_BASE },
};
