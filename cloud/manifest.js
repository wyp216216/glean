'use strict';
/* ==================================================================
   v2.18 M6（V18-05）：云端目录 manifest 校验（cloud/manifest.js）

   职责单一：把「来源不可信」的一份 manifest 数据，收敛成「可展示」的形状。

   硬约束（与 tools/*.js 同款）：
   - **纯函数**：零 IO、零 electron、零第三方依赖 → 门禁可直接 require 做边界单测
   - 不做任何网络、不读盘、不写盘；不知道 userData 在哪
   - 绝不写 stdout（mcp-server.js 的 stdout 是协议通道）

   三条红线的落点（逐条可校验，不是口号）：
   - **R1 只认声明**：① 字段白名单裁剪，白名单之外一律丢弃；② 危险键名命中即**整条拒绝**；
     ③ `handlerRef` 只做「**查表**」（resolveHandlerRef）——绝不 require / import / 全局取值。
     第 ③ 条是关键：`require(云端给的字符串)` 就是代码下发，红线当场破。
   - **R2 档位如实**：`sideEffect` 必须是四值闭集；非法 / 缺失 → 标 invalid（**绝不猜 read**）。
   - **R3 授权无关**：任何 grant / trusted / approved / authorized 类键都不在白名单里 →
     直接被当作「未知字段」丢弃，不存在任何「云端声称已授权 → 写运行时 grant」的通路。
   ================================================================== */

// --------------------------- 常量（对外可见，写进门禁断言） ---------------------------

const KINDS = ['expert', 'skill', 'connector'];
const KIND_LABEL = { expert: '专家', skill: '技能', connector: '连接器' };

// §7.1 四值闭集（与 tools/registry.js 的 SIDE_EFFECTS 同口径；此处独立声明，
//   因为 cloud/ 不得依赖 registry 的内部常量）
const SIDE_EFFECTS = ['read', 'write', 'network', 'danger'];
const SIDE_LABEL = { read: '只读', write: '会写盘', network: '会联网', danger: '危险操作' };

const MAX_ID = 64;
const MAX_NAME = 60;
const MAX_SUMMARY = 200;
const MAX_REF = 128;          // handlerRef / systemPromptRef 长度上限
const MAX_ARRAY = 32;         // 列表类字段（tags / examples / skillRefs …）条数上限

const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;
const VER_RE = /^\d+(\.\d+){0,3}$/;
const HANDLER_RE = /^(glean|net|cloud)\.[a-z0-9_]+$/;
const CHECKSUM_RE = /^sha256:[0-9a-f]{64}$/;
const TRANSPORTS = ['stdio', 'http-sse'];

// 三份清单各自的**字段白名单**。白名单之外一律丢弃 —— 这是 R3 的结构性保证：
//   grant / trusted / approved / authorized / permissionsOverride 之类键**不在任何一张表里**。
const FIELDS = {
  expert: ['id', 'version', 'displayName', 'summary', 'category', 'tags',
    'systemPromptRef', 'skillRefs', 'quickPrompts', 'minAppVersion', 'checksum', 'origin'],
  skill: ['id', 'version', 'displayName', 'summary', 'inputs', 'outputs',
    'sideEffect', 'handlerRef', 'permissions', 'examples', 'minAppVersion', 'checksum'],
  connector: ['id', 'version', 'displayName', 'summary', 'transport', 'command', 'args',
    'envKeys', 'credentialRef', 'scope', 'checksum'],
};

// 危险键名：命中即**整条拒绝**（不是丢弃那一个字段）。
// `handlerRef` 不等于 `handler`（精确整键比对，不做子串匹配）→ 合法字段不会被误伤。
// 后三个防原型链污染。
const DANGER_KEYS = ['handler', 'code', 'script', 'exec', 'execsync', 'eval', 'function',
  'require', 'import', 'module', 'exports', 'process', 'child_process', 'spawn',
  'globalthis', 'vm', '__proto__', 'constructor', 'prototype'];

// --------------------------- 小工具（纯） ---------------------------

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

function str(v, max) {
  const s = String(v == null ? '' : v).replace(/[\u0000-\u001f\u007f-\u009f\u2028\u2029]+/g, ' ').trim();
  if (isFinite(max) && max > 0 && s.length > max) return s.slice(0, max);
  return s;
}

/**
 * 路径段安全收敛：用于缓存文件名（<id>@<version>.json）。
 * 拒空 / 拒分隔符 / 拒盘符字符 / 拒控制字符 / 拒「..」→ 路径穿越直接落空。
 * 返回 '' 表示不安全（调用方据此拒绝该条目）。
 */
function safeSegment(s) {
  const v = String(s == null ? '' : s).trim();
  if (!v || v.length > 96) return '';
  if (/[\\/:*?"<>|\u0000-\u001f]/.test(v)) return '';
  if (v === '.' || v === '..' || v.indexOf('..') >= 0) return '';
  return v;
}

/** 语义化版本比较：a<b → -1 / a==b → 0 / a>b → 1。非数字段按 0 处理（非法值不抛错） */
function cmpVersion(a, b) {
  const pa = String(a == null ? '' : a).split('.');
  const pb = String(b == null ? '' : b).split('.');
  const n = Math.max(pa.length, pb.length);
  for (let i = 0; i < n; i++) {
    const x = parseInt(pa[i], 10);
    const y = parseInt(pb[i], 10);
    const xx = isFinite(x) ? x : 0;
    const yy = isFinite(y) ? y : 0;
    if (xx !== yy) return xx < yy ? -1 : 1;
  }
  return 0;
}

/** 递归扫危险键名（只进对象；数组只扫元素，不进下标名）→ 命中路径数组 */
function findDangerKeys(v, prefix, out, depth) {
  const res = out || [];
  const p = prefix || '';
  const d = depth || 0;
  if (d > 6) return res;                          // 深度护栏：防深嵌套打爆栈
  if (Array.isArray(v)) {
    for (let i = 0; i < Math.min(v.length, MAX_ARRAY * 2); i++) findDangerKeys(v[i], p + '[' + i + ']', res, d + 1);
    return res;
  }
  if (!isPlainObject(v)) return res;
  for (const k of Object.keys(v)) {
    const kk = String(k).toLowerCase();
    if (DANGER_KEYS.indexOf(kk) >= 0) res.push(p ? (p + '.' + k) : k);
    else findDangerKeys(v[k], p ? (p + '.' + k) : k, res, d + 1);
  }
  return res;
}

/**
 * ★ R1 的支点：handlerRef 可解析性判定。
 *
 * 规则（两条都要过）：
 *   ① 形态合法：`^(glean|net|cloud)\.[a-z0-9_]+$`（只认三个自有命名空间）
 *   ② **在 knownIds 里查得到** —— knownIds 是「生产 registry 已注册工具 id」的 Set
 *
 * **本函数绝不加载任何模块**：不 require、不 import、不 globalThis 取值。
 * 想「按云端给的名字把实现捞起来」的任何写法都是代码下发，红线当场破。
 * 传入的 knownIds 不是 Set（或缺失）→ 一律返回 null（**保守拒绝**，不 fail-open）。
 */
function resolveHandlerRef(ref, knownIds) {
  if (typeof ref !== 'string' || !ref) return null;
  if (ref.length > MAX_REF) return null;
  if (!HANDLER_RE.test(ref)) return null;
  if (!knownIds || typeof knownIds.has !== 'function') return null;
  return knownIds.has(ref) ? ref : null;
}

function normalizeKind(k) {
  const v = String(k == null ? '' : k).trim().toLowerCase();
  return KINDS.indexOf(v) >= 0 ? v : '';
}

// --------------------------- 条目校验 ---------------------------

function pickArray(v) {
  if (!Array.isArray(v)) return [];
  const out = [];
  for (const x of v.slice(0, MAX_ARRAY)) {
    const s = str(x, MAX_NAME);
    if (s) out.push(s);
  }
  return out;
}

/**
 * validateEntry(kind, raw, opts) → {
 *   ok:boolean,                 // 是否产出可用条目（rejected 时 false）
 *   rejected:boolean,           // 硬拒绝（整条丢弃，不入列表）
 *   entry:object|null,          // 归一后的条目（含 invalid 字段）
 *   dropped:string[],           // 被白名单丢弃的字段名
 *   reasons:string[],           // rejected 的原因
 *   invalid:string,             // 软标记原因（'' = 可用）
 * }
 * opts: { appVersion:string, knownIds:Set }
 */
function validateEntry(kind, raw, opts) {
  const o = opts || {};
  const k = normalizeKind(kind);
  const out = { ok: false, rejected: false, entry: null, dropped: [], reasons: [], invalid: '' };
  if (!k) { out.rejected = true; out.reasons.push('未知的清单类型'); return out; }
  if (!isPlainObject(raw)) { out.rejected = true; out.reasons.push('条目不是对象'); return out; }

  // ① 危险键名 → 整条拒绝（最高优先级：先扫再裁剪，避免「裁剪掉了所以看不见」）
  const danger = findDangerKeys(raw, '', [], 0);
  if (danger.length) {
    out.rejected = true;
    out.reasons.push('含被禁止的字段名：' + danger.slice(0, 6).join(', '));
    return out;
  }

  // ② 字段白名单裁剪
  const allow = FIELDS[k];
  const kept = {};
  for (const key of Object.keys(raw)) {
    if (allow.indexOf(key) >= 0) kept[key] = raw[key];
    else out.dropped.push(key);
  }

  // ③ 必填：id / version
  const id = str(kept.id, MAX_ID);
  const version = str(kept.version, MAX_ID);
  if (!ID_RE.test(id)) { out.rejected = true; out.reasons.push('id 非法或缺失（须 ^[a-z0-9][a-z0-9_-]{0,63}$）'); return out; }
  if (!VER_RE.test(version)) { out.rejected = true; out.reasons.push('version 非法或缺失（须形如 1.0.0）'); return out; }

  // ④ 归一
  const entry = {
    kind: k,
    id: id,
    version: version,
    displayName: str(kept.displayName, MAX_NAME) || id,
    summary: str(kept.summary, MAX_SUMMARY),
    minAppVersion: str(kept.minAppVersion, MAX_ID),
    checksum: str(kept.checksum, MAX_REF),
    origin: str(kept.origin, MAX_ID),
    sideEffect: '',
    handlerRef: '',
    transport: '',
    tags: [],
    examples: [],
    extra: {},
    dropped: [],
    invalid: '',
  };

  const bad = [];
  // 版本门槛：高于当前 → 灰显不可用（**不隐藏**）
  if (entry.minAppVersion && VER_RE.test(entry.minAppVersion)
    && o.appVersion && cmpVersion(o.appVersion, entry.minAppVersion) < 0) {
    bad.push('需要 Glean ' + entry.minAppVersion + ' 或更高版本（当前 ' + o.appVersion + '）');
  }
  // checksum：阶段一只做格式校验（内容校验归阶段三）
  if (entry.checksum && !CHECKSUM_RE.test(entry.checksum)) bad.push('checksum 格式非法（须 sha256:<64 位十六进制>）');

  if (k === 'skill') {
    const se = str(kept.sideEffect, 16).toLowerCase();
    if (SIDE_EFFECTS.indexOf(se) >= 0) entry.sideEffect = se;
    else bad.push('sideEffect 缺失或非法（须为 read / write / network / danger 之一）');
    const ref = str(kept.handlerRef, MAX_REF);
    if (!ref) bad.push('缺少 handlerRef');
    else if (!resolveHandlerRef(ref, o.knownIds)) bad.push('handlerRef 无法解析到包内实现：' + ref);
    else entry.handlerRef = ref;
    entry.examples = pickArray(kept.examples);
    entry.extra.permissions = pickArray(kept.permissions);
    entry.extra.hasSchema = isPlainObject(kept.inputs) || isPlainObject(kept.outputs);
  } else if (k === 'expert') {
    entry.tags = pickArray(kept.tags);
    entry.extra.category = str(kept.category, MAX_NAME);
    entry.extra.systemPromptRef = str(kept.systemPromptRef, MAX_REF);
    entry.extra.skillRefs = pickArray(kept.skillRefs);
    entry.extra.quickPrompts = pickArray(kept.quickPrompts);
  } else {
    const tp = str(kept.transport, 16).toLowerCase();
    if (tp && TRANSPORTS.indexOf(tp) < 0) bad.push('transport 非法（须为 stdio / http-sse）');
    else entry.transport = tp;
    entry.extra.command = str(kept.command, MAX_REF);
    entry.extra.args = pickArray(kept.args);
    entry.extra.envKeys = pickArray(kept.envKeys);
    entry.extra.credentialRef = str(kept.credentialRef, MAX_REF);
    entry.extra.scope = str(kept.scope, MAX_NAME);
  }

  // 缓存文件名用的两个段必须安全；不安全 → 整条拒绝（否则会写到缓存目录之外）
  if (!safeSegment(entry.id) || !safeSegment(entry.version)) {
    out.rejected = true;
    out.reasons.push('id / version 不能安全用作缓存文件名（含路径分隔符或 ..）');
    return out;
  }

  entry.invalid = bad.length ? bad.join('；') : '';
  out.ok = true;
  out.entry = entry;
  out.invalid = entry.invalid;
  return out;
}

/**
 * validateCatalog(kind, json, opts) → {
 *   ok:boolean, entries:[], rejected:number, droppedFields:number,
 *   accepted:number, error:string
 * }
 * 接受两种入参形态：`{ entries:[…] }` 或裸数组（目录 JSON 契约见细化方案 §10）。
 * **整批不部分落盘**：本函数只判定，不做 IO；落盘由调用方在 ok 之后一次性完成。
 */
function validateCatalog(kind, json, opts) {
  const out = { ok: false, entries: [], rejected: 0, droppedFields: 0, accepted: 0, error: '' };
  const k = normalizeKind(kind);
  if (!k) { out.error = '未知的清单类型'; return out; }
  let list = null;
  if (Array.isArray(json)) list = json;
  else if (isPlainObject(json) && Array.isArray(json.entries)) list = json.entries;
  if (!list) { out.error = '目录内容不是数组，也没有 entries 数组'; return out; }

  const seen = new Set();
  for (const raw of list) {
    const r = validateEntry(k, raw, opts);
    out.droppedFields += r.dropped.length;
    if (r.rejected) { out.rejected++; continue; }
    if (seen.has(r.entry.id)) { out.rejected++; continue; }   // 同批次 id 重复 → 后者丢弃
    seen.add(r.entry.id);
    r.entry.dropped = r.dropped.slice();                      // 逐条留痕：白名单外丢掉了哪些字段
    out.entries.push(r.entry);
  }
  out.accepted = out.entries.length;
  out.ok = true;
  return out;
}

module.exports = {
  KINDS, KIND_LABEL, SIDE_EFFECTS, SIDE_LABEL, FIELDS, DANGER_KEYS, TRANSPORTS,
  MAX_ID, MAX_NAME, MAX_SUMMARY, MAX_REF, MAX_ARRAY,
  isPlainObject, str, safeSegment, cmpVersion, findDangerKeys, resolveHandlerRef,
  normalizeKind, validateEntry, validateCatalog,
};
