'use strict';
// ai-ext/index.js —— v2.15 M4：多模态（OCR 图片识别 + 文生图）
//
// 挂载方式与 sync/ai/history/prompts/git 同口径：main.js 只 `require('./ai-ext/index').register(ipcMain, ctx)`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（2 条通道全在本模块内 register）。
//
// ★ 配置来源：**独立读取** `<userDataDir>/ai-config.json`（与 ai/index.js 同文件、同结构），
//   为避免与 ai/index.js 抢改而**不复用其内部函数**——本模块自持一份精简的 endpointOf / 解密 / keyRequired。
//
// 2 条通道：
//   ai:ocr   { dataUrl } | { rel } → { ok, text }   OpenAI 兼容 vision 消息；图片 > 4MB → 拒（图片过大）
//   ai:image { prompt }            → { ok, dataUrl } POST <baseUrl>/v1/images/generations（body n:1 size:1024x1024）
//                                   应答 data[0].b64_json → 直接转 dataUrl；data[0].url → **主进程 fetch 转 base64**
//
// ★ 本模块**绝不写盘**：文生图/OCR 结果只回 dataUrl，存库由渲染层调既有 assets:save。
// ★ 绝不空 catch：每个 catch 块都 diag 或 return 可读错误。

const fs = require('fs');
const path = require('path');

const CONFIG_FILE = 'ai-config.json';

/* v2.15_M4_MULTIMODAL_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / 模块外变量，供门禁 new Function / require 抽取真跑）----
const IMAGE_MAX_BYTES = 4 * 1024 * 1024; // 4MB
const OCR_PROMPT = '请提取这张图片中的所有文字，原样输出，不要翻译、不要解释、不要包裹代码围栏。';

// baseURL 收敛（与 ai/index.js 同口径）：裸域名/带 /v1/完整端点都能用
function endpointOf(base) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  if (!b) return '';
  if (/\/chat\/completions$/.test(b)) return b;
  if (/\/v\d+$/.test(b)) return b + '/chat/completions';
  return b + '/v1/chat/completions';
}
// 文生图端点：<baseUrl>/v1/images/generations（带 /v1 或完整端点均能收敛）
function imageUrlOf(base) {
  const b = String(base || '').trim().replace(/\/+$/, '');
  if (!b) return '';
  if (/\/images\/generations$/.test(b)) return b;
  if (/\/v\d+$/.test(b)) return b + '/images/generations';
  return b + '/v1/images/generations';
}
// OpenAI 兼容 vision 消息（图 + 指令）
function buildOcrMessages(dataUrl) {
  return [{
    role: 'user',
    content: [
      { type: 'text', text: OCR_PROMPT },
      { type: 'image_url', image_url: { url: String(dataUrl == null ? '' : dataUrl) } },
    ],
  }];
}
// 文生图请求体
function buildImageBody(model, prompt) {
  return { model: String(model == null ? '' : model), prompt: String(prompt == null ? '' : prompt), n: 1, size: '1024x1024' };
}
// base64 字节数（不实际解码，避免为体积检查分配大缓冲）
function base64Bytes(b64) {
  const s = String(b64 == null ? '' : b64).replace(/[^A-Za-z0-9+/=]/g, '');
  const pad = (s.match(/=+$/) || [''])[0].length;
  return Math.max(0, Math.floor(s.length * 3 / 4) - pad);
}
// dataURL 解析：必须是 base64 形态；返回 { mime, base64, bytes } 或 null
function parseDataUrl(dataUrl) {
  const m = /^data:([^;,]*)?(;base64)?,([\s\S]*)$/.exec(String(dataUrl == null ? '' : dataUrl));
  if (!m || !m[2]) return null;
  const b64 = m[3] || '';
  return { mime: m[1] || 'image/png', base64: b64, bytes: base64Bytes(b64) };
}
// HTTP 错误 → 可读中文（视觉不支持时给出换模型指引）
function describeOcrHttpError(status, detail) {
  const d = String(detail || '');
  if (/vision|image_url|image\b|multimodal|content.*(array|list)|不支持|invalid.*content/i.test(d)) {
    return '当前模型不支持图片识别，请在 AI 设置里换成支持视觉的模型（如 gpt-4o / qwen-vl-max）'
      + (d ? '。服务端：' + d.slice(0, 160) : '');
  }
  return 'HTTP ' + status + (d ? '：' + d.slice(0, 200) : '');
}
function describeImageHttpError(status, detail) {
  const d = String(detail || '');
  if (status === 404 || /images|generation|not (found|supported)|unknown (url|endpoint)/i.test(d)) {
    return '当前接口不支持文生图，请在 AI 设置里换成支持 images 端点的服务（如 OpenAI gpt-image-1 / DALL·E）'
      + (d ? '。服务端：' + d.slice(0, 160) : '');
  }
  return 'HTTP ' + status + (d ? '：' + d.slice(0, 200) : '');
}
/* v2.15_M4_MULTIMODAL_PURE_END */

const MIME_BY_EXT = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', webp: 'image/webp', gif: 'image/gif', bmp: 'image/bmp' };

function register(ipcMain, ctx) {
  const log = (m) => { if (typeof ctx.diag === 'function') ctx.diag('[ai-ext] ' + m); };
  const fail = (code, error) => ({ ok: false, code: code, error: error });

  function configFile() { return path.join(ctx.userDataDir(), CONFIG_FILE); }
  function loadCfg() {
    try { const raw = JSON.parse(fs.readFileSync(configFile(), 'utf-8')); return (raw && typeof raw === 'object') ? raw : {}; }
    catch (e) { log('读 AI 配置失败（按未配置处理）: ' + ((e && e.message) || String(e))); return {}; }
  }
  // ollama 为本地免 key 端点；其余（含未知）要求 key
  function needKey(c) { return !(c && c.provider === 'ollama'); }
  function getKey(c) {
    const enc = c && c.keyEncrypted;
    if (!enc) return '';
    if (c.keyAlgo !== 'safeStorage' || !ctx.safeStorage || typeof ctx.safeStorage.decryptString !== 'function') {
      throw Object.assign(new Error('ApiKey 无法解密（存储算法不受支持），请重新填写'), { code: 1006 });
    }
    try {
      const buf = ctx.safeStorage.decryptString(Buffer.from(enc, 'base64'));
      const s = typeof buf === 'string' ? buf : buf.toString('utf-8');
      if (!s) throw new Error('解密结果为空');
      return s;
    } catch (e) {
      log('ApiKey 解密失败: ' + ((e && e.message) || String(e)));
      throw Object.assign(new Error('ApiKey 无法在本机解密（换机或重装系统后属正常现象），请重新填写'), { code: 1006 });
    }
  }

  // 取待识别图片的 dataURL：优先入参 dataUrl；否则 { libraryId?, rel } 读库内文件（safeJoin 收敛）
  function resolveImage(a) {
    if (typeof a.dataUrl === 'string' && a.dataUrl) return { ok: true, value: a.dataUrl };
    const rel = String(a.rel || '').trim();
    if (!rel) return { ok: false, error: '缺少图片（需 dataUrl 或 rel）' };
    // libraryId 优先用 findLib 定位；缺省回落到当前激活库
    let lib = null;
    if (a.libraryId && typeof ctx.findLib === 'function') lib = ctx.findLib(a.libraryId);
    if (!lib && typeof ctx.activeLib === 'function') lib = ctx.activeLib();
    if (!lib || !lib.path) return { ok: false, error: '文档库不存在（或未选择文档库）' };
    let abs;
    try { abs = ctx.safeJoin(lib.path, rel); } catch (e) { return { ok: false, error: '路径越界，已拒绝' }; }
    let buf;
    try { buf = fs.readFileSync(abs); } catch (e) { return { ok: false, error: '图片读取失败：' + ((e && e.message) || String(e)) }; }
    const ext = (path.extname(abs) || '').replace('.', '').toLowerCase();
    return { ok: true, value: 'data:' + (MIME_BY_EXT[ext] || 'image/png') + ';base64,' + buf.toString('base64') };
  }

  // 公共前置：读配置 + 校验 baseUrl/model/key，返回 { c, headers } 或 { error }
  function prepare(baseUrl) {
    const c = loadCfg();
    if (!String(c.baseUrl || '').trim()) return { error: fail(1001, '请先在 AI 设置里填写接口地址（baseURL）') };
    if (!String(c.model || '').trim()) return { error: fail(1001, '请先在 AI 设置里填写模型名') };
    let key = '';
    try { key = getKey(c); } catch (e) { if (needKey(c)) return { error: fail(e.code || 1006, e.message) }; key = ''; }
    if (needKey(c) && !key) return { error: fail(1001, '请先在 AI 设置里填写 ApiKey') };
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    return { c: c, headers: headers };
  }

  // ---------- ai:ocr ----------
  ipcMain.handle('ai:ocr', async (_e, args) => {
    const a = (args && typeof args === 'object') ? args : {};
    const img = resolveImage(a);
    if (!img.ok) return fail(1001, img.error);
    const info = parseDataUrl(img.value);
    if (!info) return fail(1001, '图片格式不合法（需 base64 dataURL）');
    if (info.bytes > IMAGE_MAX_BYTES) return fail(1001, '图片过大（超过 4MB），请压缩后重试');
    const prep = prepare();
    if (prep.error) return prep.error;
    const url = endpointOf(prep.c.baseUrl);
    try {
      log('OCR 请求 model=' + prep.c.model + '（' + info.bytes + 'B）');
      const res = await fetch(url, {
        method: 'POST', headers: prep.headers,
        body: JSON.stringify({ model: prep.c.model, messages: buildOcrMessages(img.value), stream: false }),
      });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 300); } catch (e) { log('读 OCR 错误体失败: ' + ((e && e.message) || String(e))); }
        return fail(2002, describeOcrHttpError(res.status, detail));
      }
      let j = null;
      try { j = await res.json(); } catch (e) { log('解析 OCR 响应失败: ' + ((e && e.message) || String(e))); j = null; }
      const text = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
      if (typeof text !== 'string') {
        return fail(2002, '模型未返回文本（可能不支持图片识别，请在 AI 设置里换成支持视觉的模型，如 gpt-4o / qwen-vl-max）');
      }
      return { ok: true, text: text };
    } catch (e) {
      return fail(2001, '识别失败：' + ((e && e.message) || String(e)));
    }
  });

  // ---------- ai:image ----------
  ipcMain.handle('ai:image', async (_e, args) => {
    const a = (args && typeof args === 'object') ? args : {};
    const prompt = String(a.prompt == null ? '' : a.prompt).trim();
    if (!prompt) return fail(1001, '请输入图片描述（prompt）');
    const prep = prepare();
    if (prep.error) return prep.error;
    const url = imageUrlOf(prep.c.baseUrl);
    try {
      log('文生图请求 model=' + prep.c.model);
      const res = await fetch(url, {
        method: 'POST', headers: prep.headers,
        body: JSON.stringify(buildImageBody(prep.c.model, prompt)),
      });
      if (!res.ok) {
        let detail = '';
        try { detail = (await res.text()).slice(0, 300); } catch (e) { log('读文生图错误体失败: ' + ((e && e.message) || String(e))); }
        return fail(2002, describeImageHttpError(res.status, detail));
      }
      let j = null;
      try { j = await res.json(); } catch (e) { log('解析文生图响应失败: ' + ((e && e.message) || String(e))); j = null; }
      const d0 = j && Array.isArray(j.data) ? j.data[0] : null;
      if (!d0) return fail(2002, '文生图失败：服务端未返回图片数据（data[0] 缺失）');
      if (typeof d0.b64_json === 'string' && d0.b64_json) {
        return { ok: true, dataUrl: 'data:image/png;base64,' + d0.b64_json };
      }
      if (typeof d0.url === 'string' && d0.url) {
        // ★ 主进程 fetch 回图片转 base64（规避渲染层跨域 + CSP 限制）
        const imgRes = await fetch(d0.url);
        if (!imgRes.ok) return fail(2002, '下载生成的图片失败：HTTP ' + imgRes.status);
        let buf;
        try { buf = Buffer.from(await imgRes.arrayBuffer()); } catch (e) { return fail(2002, '读取生成图字节失败：' + ((e && e.message) || String(e))); }
        const mime = String(imgRes.headers && imgRes.headers.get ? (imgRes.headers.get('content-type') || '') : '').split(';')[0] || 'image/png';
        return { ok: true, dataUrl: 'data:' + mime + ';base64,' + buf.toString('base64') };
      }
      return fail(2002, '文生图失败：响应既无 b64_json 也无 url');
    } catch (e) {
      return fail(2001, '生成失败：' + ((e && e.message) || String(e)));
    }
  });

  log('已挂载（2 通道：ocr / image）');
}

module.exports = {
  register,
  IMAGE_MAX_BYTES, OCR_PROMPT,
  endpointOf, imageUrlOf, buildOcrMessages, buildImageBody,
  base64Bytes, parseDataUrl, describeOcrHttpError, describeImageHttpError,
};
