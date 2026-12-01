'use strict';
// scene/index.js —— v3.0 批 10（REQ-3001 / REQ-3002）：场景配置的导出 / 导入（本地文件 + 云端来源）
//
// 挂载方式与 history / storyboard 同口径：main.js 只
//   `require('./scene/index').register(ipcMain, sceneCtx())`，
// 因此 **main.js 的 `ipcMain.handle(` 计数保持 33 不变**（2 条通道全在本模块内 register）。
//
// 两条通道（统一响应 { ok, code, message, data }）：
//   scene:export  { scenes?: Array, defaultPath?: string }  → { file, count, schemaVersion, doc }
//   scene:import  { source?: 'file'|'cloud', sourceId?: string, url?: string }
//                 → 本地：{ file, added, total, userScenes, imported }
//                 → 云端：CLOUD_UNTRUSTED / CLOUD_SCENE_UNAVAILABLE（fail-closed，绝不返回假数据）
//   两条都是写动作（sideEffect=write）→ **必须经 ctx.gateInvoke 审批**：
//   本模块自己不做落盘动作，只把请求转交给注册表工具 glean.scene_export / glean.scene_import
//   （handler 里回调本模块导出的 exportNow / importNow，见 ai/index.js 的注册段）。
//
// ★ 场景表的唯一真源在 **renderer.js 的 SCENE_DEFS**（内置 6）+ `settings.userScenes`（自建）。
//   主进程**不持有第二份场景表**：导出时由渲染层下发 `scenes`（缺省则用 settings.userScenes）；
//   导入时的「撞内置 key」判据用 ctx.builtinSceneKeys() —— 即 main.js 既有的 LIB_SCENE_KEYS
//   （它已由 _check_v3_libscene.js 钉住「与 renderer SCENE_DEFS 六键一致」），不新增第二真源。
//
// ★ 导入的原子性（正文 §4）：**先全量校验，再一次性写**。任一环节不过 → settings.userScenes
//   一个字节都不变（不存在「导了一半」）。撞内置 key 的条目 → **拒绝整份**（不静默改名，
//   否则用户以为导入成功，实际少了一条）。
//
// ★ 云端来源（REQ-3002）能力边界（本版只做客户端侧对齐，不伪造云端数据）：
//   · 信任判据 fail-closed：读 settings.cloudTrust（**只读**；写入点仍是 cloud/index.js 的 setTrustLocal，
//     全仓唯一），未信任的源一律不下发。
//   · 网络出口**只走 tools/net-tools.js 的 fetchText**（受域名白名单 + 10s 单跳上限 + 512KB 上限守卫），
//     本文件**不出现**裸 fetch。
//   · 云端场景目录服务端**尚未上线**（CLOUD_SCENE_CATALOG_URL === null）→ 一律返回
//     ok:false / code:'CLOUD_SCENE_UNAVAILABLE'，绝不返回假数据。
//   · **不扩** cloud:catalog 的 kind（本批裁决）：本模块不碰 cloud/index.js 的调用点
//     —— _check_v218_cloud.js E1 钉住那边 `fetchText(` 恰好 1 处，本模块在自己的文件里计数。
//
// 纪律：CommonJS、零第三方依赖、**不 require('electron')**、不写 stdout（诊断走 ctx.diag）。
//   不 require('electron') 是为了门禁能直接 require 本模块、用假 ipcMain + 假 dialog 跑真 handler。

const fs = require('fs');
const path = require('path');
const { E, redactSecrets } = require('../sync/errors');
const { createNetTools } = require('../tools/net-tools');
const TRUST = require('../cloud/trust');

/* V3_SCENE_IO_PURE_BEGIN */
// ---- 纯逻辑区（不依赖 fs / dialog / 模块外状态，门禁直接抽出来真跑）----
const SCHEMA_VERSION = 1;
const MAX_IMPORT_SCENES = 50;                 // 单份文件的场景条目上限
const MAX_DOC_BYTES = 512 * 1024;             // 单份文件读取上限（与 net-tools 单次抓取同档）
const EXPORT_FILE_DEFAULT = 'glean-scenes.json';
const CLOUD_SCENE_SOURCE_ID = 'glean_scene_catalog'; // 云端场景目录的信任条目 id
// 云端场景目录服务端**尚未上线**：置为 null 时 scene:import 的 cloud 分支一律回
// CLOUD_SCENE_UNAVAILABLE（绝不返回假数据）。上线时只改这一行，其余路径已就位。
const CLOUD_SCENE_CATALOG_URL = null;
// 场景 key 禁用四值（与 renderer.js 同口径：rail 标签 id，硬约束 11）
const SCENE_KEY_FORBIDDEN = ['diary', 'note', 'meeting', 'todo'];
// 条目字段集（顺序即序列化顺序 → 导出/导入/再导出逐字段相等的前提）
// ★★ 19 字段 = renderer.js SCENE_DEFS 的 18 个内容字段 + custom。
//   加字段的规矩（v3.0 外壳批次 B-2 教训）：**SCENE_DEFS 新增一个字段，本表 + renderer.js 的
//   SCENE_USER_KEYS 必须同时在同一个提交里补上**，否则该字段在导出→导入链路上被 canonicalScene
//   重建时静默丢弃（用户导出的文件看起来「成功」，实际少了那一维设置）。
//   tools（REQ-S10 ①）就是这么漏的：SCENE_DEFS 加了、两个字段表都没加。
const SCENE_FIELDS = ['key', 'label', 'family', 'railOrder', 'railHidden', 'defaultTab', 'typeKeys',
  'cardTypes', 'newDefault', 'workbenchView', 'templateSet', 'agent', 'theme', 'tools',
  'officeOn', 'exportFormat', 'searchSort', 'collapse', 'custom'];
// 工具组 key 白名单（与 renderer.js 的 SCENE_TOOL_KEYS 同口径；这里**只做过滤**，不持有第二份取值表）
const SCENE_TOOL_KEYS = ['office', 'writing', 'meeting', 'collect'];
// key / 来源 id 的合法形状（与 cloud/trust.js 的 ID_RE 同口径，保证将来能被 setTrustLocal 写入）
const SCENE_KEY_RE = /^[a-z0-9][a-z0-9-]{0,63}$/;
const SOURCE_ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const LABEL_MAX = 40;

function isPlainObject(v) { return !!v && typeof v === 'object' && !Array.isArray(v); }
function str(v, max) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!s) return null;
  return (max && s.length > max) ? null : s;
}
function strList(v) {
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v) { if (typeof x !== 'string') return null; out.push(x); }
  return out;
}
/**
 * 工具组数组归一：**白名单过滤**（不是报错），与 renderer.js getSceneTools 同口径 ——
 * 未知 key 一律丢掉、重复去重、保持原顺序。
 * 缺省（undefined / null）视为空数组：老文件（REQ-S10 之前导出的）没有 tools 字段，
 * 必须能导进来（缺失 ≠ 类型错）。非数组且非缺省 → null（调用方按「整份拒绝」处理）。
 * @returns {string[]|null}
 */
function toolList(v) {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return null;
  const out = [];
  for (const x of v) {
    if (typeof x !== 'string') return null;         // 元素不是字符串 = 结构坏，拒绝整份
    if (SCENE_TOOL_KEYS.indexOf(x) >= 0 && out.indexOf(x) < 0) out.push(x);
  }
  return out;
}
function sanitizeSourceId(v) {
  const s = (typeof v === 'string') ? v.trim() : '';
  return SOURCE_ID_RE.test(s) ? s : '';
}

/**
 * 条目归一：把任意来源的一条场景规整成**导出/导入同一个形状**（字段顺序固定）。
 * 任一处类型不对 → null（调用方按「整份拒绝」处理）。`custom` 必须严格为 true。
 * @returns {Object|null}
 */
function canonicalScene(raw) {
  if (!isPlainObject(raw)) return null;
  const key = str(raw.key, 64);
  if (!key || !SCENE_KEY_RE.test(key)) return null;
  const label = str(raw.label, LABEL_MAX);
  if (!label) return null;
  const railOrder = strList(raw.railOrder);
  const railHidden = strList(raw.railHidden);
  const typeKeys = strList(raw.typeKeys);
  const cardTypes = strList(raw.cardTypes);
  if (!railOrder || !railHidden || !typeKeys || !cardTypes) return null;
  const tools = toolList(raw.tools);
  if (!tools) return null;
  const family = str(raw.family, 32) || 'custom';
  const optStr = (v, max) => (v === null || v === undefined || v === '') ? '' : (str(v, max) || null);
  const defaultTab = optStr(raw.defaultTab, 32);
  const newDefault = optStr(raw.newDefault, 32);
  const templateSet = optStr(raw.templateSet, 32);
  const agent = optStr(raw.agent, 64);
  const theme = optStr(raw.theme, 32);
  const workbenchView = optStr(raw.workbenchView, 32);
  const exportFormat = optStr(raw.exportFormat, 16);
  const searchSort = optStr(raw.searchSort, 32);
  if (defaultTab === null || newDefault === null || templateSet === null || agent === null
    || theme === null || workbenchView === null || exportFormat === null || searchSort === null) return null;
  if (typeof raw.officeOn !== 'boolean') return null;
  if (!(raw.collapse === null || raw.collapse === undefined
    || (typeof raw.collapse === 'number' && raw.collapse >= 0 && raw.collapse <= 2))) return null;
  if (raw.custom !== true) return null;   // 只接受自建场景（内置条目不参与导入，见 validateSceneDoc）
  const out = {};
  out.key = key;
  out.label = label;
  out.family = family;
  out.railOrder = railOrder;
  out.railHidden = railHidden;
  out.defaultTab = defaultTab;
  out.typeKeys = typeKeys;
  out.cardTypes = cardTypes;
  out.newDefault = newDefault;
  out.workbenchView = workbenchView;
  out.templateSet = templateSet;
  out.agent = agent;
  out.theme = theme;
  out.tools = tools;
  out.officeOn = raw.officeOn;
  out.exportFormat = exportFormat;
  out.searchSort = searchSort;
  out.collapse = (raw.collapse === undefined) ? null : raw.collapse;
  out.custom = true;
  return out;
}

/** 组装一份导出文档（exportedAt 是唯一的时间字段；round-trip 比对时按约定排除它）。 */
function buildSceneDoc(scenes, opts) {
  const o = opts || {};
  const list = [];
  for (const s of (Array.isArray(scenes) ? scenes : [])) {
    const c = canonicalScene(s);
    if (c) list.push(c);
  }
  return {
    schemaVersion: SCHEMA_VERSION,
    exportedAt: (typeof o.exportedAt === 'string' && o.exportedAt) ? o.exportedAt : new Date().toISOString(),
    source: (o.source === 'cloud') ? 'cloud' : 'file',
    scenes: list,
  };
}

/**
 * 校验一份导入文档（**整份**语义：任一条不过 → 整份拒绝 + 具体 code/message）。
 * @param {string} text 文件全文
 * @param {string[]} builtinKeys 内置场景 key（来自 ctx.builtinSceneKeys()，主进程不另存一份）
 * @returns {{ok:boolean, code:string, message:string, scenes:Array}}
 */
function validateSceneDoc(text, builtinKeys) {
  const bad = (code, message) => ({ ok: false, code: code, message: message, scenes: [] });
  if (typeof text !== 'string' || !text.trim()) return bad('SCENE_BAD_JSON', '文件是空的');
  if (text.length > MAX_DOC_BYTES) return bad('SCENE_DOC_TOO_BIG', '文件超过 ' + Math.round(MAX_DOC_BYTES / 1024) + 'KB，拒绝解析');
  let doc = null;
  try { doc = JSON.parse(text); } catch (_) { return bad('SCENE_BAD_JSON', '文件不是合法 JSON'); }
  if (!isPlainObject(doc)) return bad('SCENE_BAD_DOC', '文件顶层必须是一个 JSON 对象');
  if (doc.schemaVersion !== SCHEMA_VERSION) {
    return bad('SCENE_BAD_SCHEMA', '缺少或无法识别的 schemaVersion（本版只认 ' + SCHEMA_VERSION + '）');
  }
  if (!Array.isArray(doc.scenes)) return bad('SCENE_BAD_SCENES', 'scenes 必须是数组');
  if (doc.scenes.length > MAX_IMPORT_SCENES) {
    return bad('SCENE_TOO_MANY', '场景条目超过上限 ' + MAX_IMPORT_SCENES + ' 条');
  }
  const builtins = Array.isArray(builtinKeys) ? builtinKeys : [];
  const seen = [];
  const out = [];
  for (let i = 0; i < doc.scenes.length; i++) {
    const raw = doc.scenes[i];
    // 撞内置 key：**拒绝整份**（不静默改名、不静默跳过 —— 那会让用户以为导入成功）
    const rawKey = isPlainObject(raw) ? String(raw.key == null ? '' : raw.key) : '';
    if (builtins.indexOf(rawKey) >= 0) {
      return bad('SCENE_KEY_BUILTIN', '第 ' + (i + 1) + ' 条 key「' + rawKey + '」与内置场景撞名，整份拒绝');
    }
    if (SCENE_KEY_FORBIDDEN.indexOf(rawKey) >= 0) {
      return bad('SCENE_KEY_FORBIDDEN', '第 ' + (i + 1) + ' 条 key「' + rawKey + '」是保留字（rail 标签 id），整份拒绝');
    }
    const c = canonicalScene(raw);
    if (!c) return bad('SCENE_BAD_FIELD', '第 ' + (i + 1) + ' 条场景的字段类型不合法（或缺少 custom:true）');
    if (seen.indexOf(c.key) >= 0) return bad('SCENE_DUP_KEY', '文件里 key「' + c.key + '」重复出现');
    seen.push(c.key);
    out.push(c);
  }
  return { ok: true, code: '', message: '', scenes: out };
}

/**
 * 合并进既有自建场景：同 key **原位覆盖**（导入即更新）、新 key 追加。
 * 顺序确定（既有顺序不变、新增按文件顺序）→ round-trip 才能逐字段相等。
 */
function mergeUserScenes(existing, incoming) {
  const cur = [];
  for (const s of (Array.isArray(existing) ? existing : [])) {
    const c = canonicalScene(s);
    if (c) cur.push(c);        // 既有脏条目在这里被丢掉（不阻断导入）
  }
  const out = cur.slice();
  for (const inc of (Array.isArray(incoming) ? incoming : [])) {
    const i = out.findIndex((x) => x.key === inc.key);
    if (i >= 0) out[i] = inc; else out.push(inc);
  }
  if (out.length > MAX_IMPORT_SCENES) {
    return { ok: false, code: 'SCENE_TOO_MANY', message: '导入后自建场景超过上限 ' + MAX_IMPORT_SCENES + ' 条', scenes: [] };
  }
  return { ok: true, code: '', message: '', scenes: out };
}

/**
 * 云端来源是否受信任（**只读** settings.cloudTrust，fail-closed）。
 *   · 用 cloud/trust.js 的 normalizeTrust 做白名单重建（脏数据出不去；本模块不写回）
 *   · 三个 kind 任意一个里有 `[sourceId] = {on:true}` 即视为该源受信任
 *   · 形状不认识 / id 不合法 → false（绝不放行）
 */
function cloudSceneTrusted(cloudTrust, sourceId) {
  const id = sanitizeSourceId(sourceId) || CLOUD_SCENE_SOURCE_ID;
  if (!SOURCE_ID_RE.test(id)) return false;
  const t = TRUST.normalizeTrust(cloudTrust);
  for (const kind of ['expert', 'skill', 'connector']) {
    const m = t[kind];
    if (isPlainObject(m) && isPlainObject(m[id]) && m[id].on === true) return true;
  }
  return false;
}

/** round-trip 比对用：去掉时间字段后的稳定序列化（门禁与 UI 自查共用同一口径）。 */
function stableDocText(doc) {
  const d = isPlainObject(doc) ? doc : {};
  return JSON.stringify({
    schemaVersion: d.schemaVersion,
    source: d.source,
    scenes: Array.isArray(d.scenes) ? d.scenes : [],
  });
}
/* V3_SCENE_IO_PURE_END */

// ---- 模块级 API（供注册表工具的 handler 迟到取值；register 时绑定）----
let API = null;
function getApi() { return API; }

function register(ipcMain, ctx) {
  ctx = ctx || {};
  const diag = (msg) => { try { ctx.diag(redactSecrets(String(msg))); } catch (_) { } };
  /** 统一失败响应：code 为字符串（场景域专用）或数字（复用 sync/errors 的 E.*） */
  function fail(code, message, data) {
    return { ok: false, code: code, message: message || '失败', data: data === undefined ? null : data };
  }
  function ok(data) { return { ok: true, code: '', message: '', data: data }; }
  function guard(fn) {
    return Promise.resolve().then(fn).catch((e) => {
      if (e && (typeof e.code === 'number' || typeof e.code === 'string')) return fail(e.code, e.message, e.data);
      return fail(E.UNKNOWN, redactSecrets((e && e.message) || String(e)));
    });
  }
  const settingsRef = () => (isPlainObject(ctx.settings) ? ctx.settings : null);
  const userScenes = () => {
    const s = settingsRef();
    return (s && Array.isArray(s.userScenes)) ? s.userScenes : [];
  };
  const builtinKeys = () => (typeof ctx.builtinSceneKeys === 'function' ? (ctx.builtinSceneKeys() || []) : []);
  const nt = createNetTools({ diag: diag, fetchImpl: ctx.fetchImpl });

  // ---------- 落盘动作（**只在审批通过后被调用**）----------
  async function exportNow(args) {
    const a = isPlainObject(args) ? args : {};
    const raw = Array.isArray(a.scenes) ? a.scenes : userScenes();
    const scenes = [];
    for (let i = 0; i < raw.length; i++) {
      const c = canonicalScene(raw[i]);
      if (!c) return fail('SCENE_BAD_FIELD', '导出中止：第 ' + (i + 1) + ' 条场景字段类型不合法');
      scenes.push(c);
    }
    // 云端来源的配置导出给本地文件时，source 字段如实标注来源（T-32 的「来源标注」）
    const doc = buildSceneDoc(scenes, { source: a.source === 'cloud' ? 'cloud' : 'file', exportedAt: a.exportedAt });
    if (typeof ctx.dialog !== 'object' || typeof ctx.dialog.showSaveDialog !== 'function') {
      return fail('SCENE_NO_DIALOG', '保存对话框不可用（dialog 未注入）');
    }
    let res = null;
    try {
      res = await ctx.dialog.showSaveDialog(ctx.getWindow ? ctx.getWindow() : undefined, {
        title: '导出场景配置',
        defaultPath: str(a.defaultPath, 260) || EXPORT_FILE_DEFAULT,
        filters: [{ name: 'JSON', extensions: ['json'] }],
      });
    } catch (e) { return fail('SCENE_DIALOG_FAILED', '保存对话框失败：' + ((e && e.message) || e)); }
    if (!res || res.canceled || !res.filePath) return fail('SCENE_CANCELED', '已取消导出');
    const file = String(res.filePath);
    try { fs.writeFileSync(file, JSON.stringify(doc, null, 2), 'utf-8'); }
    catch (e) { return fail('SCENE_WRITE_FAILED', '写文件失败：' + ((e && e.message) || e)); }
    diag('[scene] 已导出 ' + doc.scenes.length + ' 条场景 → ' + file);
    return ok({ file: file, count: doc.scenes.length, schemaVersion: SCHEMA_VERSION, doc: doc });
  }

  async function importNow(args) {
    const a = isPlainObject(args) ? args : {};
    if (typeof ctx.dialog !== 'object' || typeof ctx.dialog.showOpenDialog !== 'function') {
      return fail('SCENE_NO_DIALOG', '文件选择对话框不可用（dialog 未注入）');
    }
    let res = null;
    try {
      res = await ctx.dialog.showOpenDialog(ctx.getWindow ? ctx.getWindow() : undefined, {
        title: '导入场景配置', properties: ['openFile'], filters: [{ name: 'JSON', extensions: ['json'] }],
      });
    } catch (e) { return fail('SCENE_DIALOG_FAILED', '文件选择对话框失败：' + ((e && e.message) || e)); }
    if (!res || res.canceled || !Array.isArray(res.filePaths) || !res.filePaths.length) {
      return fail('SCENE_CANCELED', '已取消导入');
    }
    const file = String(res.filePaths[0]);
    let text = '';
    try { text = fs.readFileSync(file, 'utf-8'); }
    catch (e) { return fail('SCENE_READ_FAILED', '读文件失败：' + ((e && e.message) || e)); }
    // ★ 先全量校验（下面一行之后**才**可能有写入）
    const v = validateSceneDoc(text, builtinKeys());
    if (!v.ok) {
      diag('[scene] 导入被拒（' + v.code + '）：' + v.message);
      return fail(v.code, v.message);
    }
    const s = settingsRef();
    if (!s) return fail('SCENE_NO_SETTINGS', 'settings 不可用（模块未注入），拒绝写入');
    const m = mergeUserScenes(userScenes(), v.scenes);
    if (!m.ok) return fail(m.code, m.message);
    const before = userScenes().length;
    s.userScenes = m.scenes;                 // ★ 一次性赋值：全量校验通过后才写
    if (typeof ctx.saveSettings === 'function') ctx.saveSettings();
    diag('[scene] 已导入 ' + v.scenes.length + ' 条 → 自建场景 ' + before + ' → ' + m.scenes.length);
    return ok({ file: file, added: v.scenes.length, total: m.scenes.length, userScenes: m.scenes, imported: v.scenes });
  }

  /**
   * 从一个**已受信任**的 url 拉场景文档（网络出口唯一：nt.fetchText）。
   * ★ 本版不可达（CLOUD_SCENE_CATALOG_URL === null），但路径与守卫已就位、门禁真跑这一段：
   *   域名白名单由 net-tools 的 SSRF 守卫兜底，本函数只负责「截断/非 JSON/超限 → 拒绝解析半份」。
   */
  async function fetchSceneDoc(url) {
    const u = String(url == null ? '' : url).trim();
    if (!u) return fail('CLOUD_SCENE_UNAVAILABLE', '云端场景目录地址为空');
    const r = await nt.fetchText(u);
    if (!r || !r.ok) return fail('CLOUD_FETCH_FAILED', '拉取失败：' + ((r && r.error) || '未知错误'));
    if (r.truncated) return fail('CLOUD_FETCH_TRUNCATED', '响应体被截断，拒绝解析半份 JSON');
    const v = validateSceneDoc(r.text, builtinKeys());
    if (!v.ok) return fail(v.code, v.message);
    return ok({ url: r.url, scenes: v.scenes, doc: buildSceneDoc(v.scenes, { source: 'cloud' }) });
  }

  /** 云端分支：先信任判定（fail-closed），再谈可用性 —— 未信任连「有没有上线」都不告诉。 */
  async function importFromCloud(args) {
    const a = isPlainObject(args) ? args : {};
    const s = settingsRef();
    if (!s) return fail('SCENE_NO_SETTINGS', 'settings 不可用（模块未注入），拒绝下发云端场景');
    const sourceId = sanitizeSourceId(a.sourceId) || CLOUD_SCENE_SOURCE_ID;
    // ★ 只读：绝不写 settings.cloudTrust（写入点仍是 cloud/index.js 的 setTrustLocal）
    if (!cloudSceneTrusted(s.cloudTrust, sourceId)) {
      diag('[scene] 云端场景下发被拒：来源未受信任 sourceId=' + sourceId);
      return fail('CLOUD_UNTRUSTED', '来源未受信任（settings.cloudTrust 里没有「' + sourceId + '」），已拒绝下发云端场景');
    }
    if (!CLOUD_SCENE_CATALOG_URL) {
      return fail('CLOUD_SCENE_UNAVAILABLE', '云端场景目录尚未上线（本版只支持本地文件导入/导出）');
    }
    const f = await fetchSceneDoc(str(a.url, 512) || CLOUD_SCENE_CATALOG_URL);
    if (!f.ok) return f;
    const m = mergeUserScenes(userScenes(), f.data.scenes);
    if (!m.ok) return fail(m.code, m.message);
    const before = userScenes().length;
    s.userScenes = m.scenes;
    if (typeof ctx.saveSettings === 'function') ctx.saveSettings();
    diag('[scene] 已从云端导入 ' + f.data.scenes.length + ' 条 → 自建场景 ' + before + ' → ' + m.scenes.length);
    return ok({
      source: 'cloud', sourceUrl: f.data.url, added: f.data.scenes.length,
      total: m.scenes.length, userScenes: m.scenes, imported: f.data.scenes,
    });
  }

  // 给注册表工具的 handler 用（迟到取值，避免 ai 模块与本模块的加载顺序耦合）
  API = {
    exportNow: exportNow,
    importNow: importNow,
    importFromCloud: importFromCloud,
    fetchSceneDoc: fetchSceneDoc,
    canonicalScene: canonicalScene,
    buildSceneDoc: buildSceneDoc,
    validateSceneDoc: validateSceneDoc,
    mergeUserScenes: mergeUserScenes,
    cloudSceneTrusted: cloudSceneTrusted,
    stableDocText: stableDocText,
  };

  const gateInvoke = (typeof ctx.gateInvoke === 'function') ? ctx.gateInvoke : null;
  async function viaGate(id, args) {
    if (!gateInvoke) return { ok: false, denied: true, error: '审批链路未就绪（gateInvoke 未注入），已拒绝' };
    try { return await gateInvoke(id, args); } catch (e) {
      return { ok: false, denied: false, error: '审批链路异常：' + ((e && e.message) || e) };
    }
  }
  // 通道只做三件事：转交闸门 → 判拒绝语义 → 把工具 handler 的执行结果原样返回
  // ★ 拒绝 / 未就绪 → **零副作用**（连对话框都不弹，否则用户点了拒绝却看见保存框）
  async function runGated(toolId, args) {
    if (!gateInvoke) return fail('SCENE_NO_GATE', '审批链路未就绪（gateInvoke 未注入），已拒绝');
    const r = await viaGate(toolId, args);
    if (!r) return fail('SCENE_NO_RESULT', '审批链路无返回');
    if (r.denied === true) return fail('SCENE_DENIED', String(r.error || '未获授权，已取消'));
    const extra = isPlainObject(r.extra) ? r.extra : null;
    if (extra) return extra;
    if (r.ok !== true) return fail('SCENE_TOOL_FAILED', String(r.error || '工具执行失败'));
    return fail('SCENE_NO_RESULT', '工具执行完成但没有返回结果');
  }

  // ==================== scene:export（write，走审批） ====================
  ipcMain.handle('scene:export', (_e, args) => guard(() => runGated('glean.scene_export', args)));
  // ==================== scene:import（write，走审批；source=cloud 走信任判定） ====================
  ipcMain.handle('scene:import', (_e, args) => guard(() => runGated('glean.scene_import', args)));

  return { getApi: getApi };
}

module.exports = {
  register,
  getApi,
  // 纯函数导出（门禁直跑，不起 Electron）
  canonicalScene,
  buildSceneDoc,
  validateSceneDoc,
  mergeUserScenes,
  cloudSceneTrusted,
  stableDocText,
  SCHEMA_VERSION,
  MAX_IMPORT_SCENES,
  CLOUD_SCENE_CATALOG_URL,
  CLOUD_SCENE_SOURCE_ID,
  SCENE_FIELDS,
};
