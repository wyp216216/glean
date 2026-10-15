/* cloud/trust.js —— v2.18 M7（V18-06 阶段二）：云端条目的「本地信任」层
 *
 * 定位：纯函数模块。**零 require、零 IO、零 electron、零全局状态**（可无头直跑）。
 *       存储载体由调用方持有（`settings.cloudTrust`），本模块只做「读 → 算 → 返回新对象」。
 *
 * ★★ R3 的**结构性保证**（本模块存在的全部理由）：
 *   `setTrust()` 的入参**只有 (store, kind, id, on, meta) 这几样标量**，
 *   它**从不读云端条目的任何字段**。于是「云端在 manifest 里声称我已授权」
 *   在结构上**无法自我生效** —— 唯一能改变信任状态的输入来自**用户动作**。
 *   这条不是靠自觉，是靠函数签名与函数体的形状保证的（门禁按标记区切片钉住）。
 *
 * ★★ 本模块**永不触碰** `settings.mcpGrants` 与 `sessionGrants`（门禁按名钉住）。
 *   两者是**不同层**的东西，绝不可混：
 *     · `settings.mcpGrants`  = 运行时**工具授权**（「这个工具可以执行」）
 *     · `settings.cloudTrust` = 云端**条目信任**（「这条云端条目被本地启用」）
 *
 * 存储形状（每 kind 一张表，键 = 条目 id）：
 *   {
 *     expert:    { '<id>': { on: true, at: <ms>, version: '<x.y.z>' } },
 *     skill:     { … },
 *     connector: { … },
 *   }
 *   · `on` 恒为 `true`（停用 = **删条目**，不留 `on:false`，避免存储膨胀与语义歧义）
 *   · `at` = 写入时刻（ms）；`version` = 信任时的条目版本（用于 UI 提示「云端已更新」）
 *   · **其余一切字段一律丢弃** —— 这是 R3 的第二道保险：即便调用方传脏数据也进不来
 */
'use strict';

const KINDS = ['expert', 'skill', 'connector'];

/** 信任表规模上限（护栏：云端不可能靠无限灌条目把设置文件撑爆）。 */
const MAX_TRUST_ENTRIES = 500;

/** 版本号字段长度上限（防超长字符串）。 */
const MAX_VERSION_LEN = 32;

/** 合法段：与 manifest 的 ID_RE 同口径（小写字母/数字/下划线/连字符，1–64）。 */
const ID_RE = /^[a-z0-9][a-z0-9_-]{0,63}$/;

function isPlainObject(v) {
  return !!v && typeof v === 'object' && !Array.isArray(v);
}

/**
 * 归一化一个 id：非法即 ''（调用方据此拒绝，不静默降级）。
 * @param {*} id
 * @returns {string}
 */
function safeId(id) {
  if (typeof id !== 'string') return '';
  const s = id.trim();
  if (!s || s.length > 64) return '';
  if (!ID_RE.test(s)) return '';
  return s;
}

/**
 * 归一化版本号：非字符串/超长 → ''（只作展示与提示，不作为判定依据）。
 * @param {*} v
 * @returns {string}
 */
function safeVersion(v) {
  if (typeof v !== 'string') return '';
  const s = v.trim();
  if (!s || s.length > MAX_VERSION_LEN) return '';
  return s;
}

/**
 * 归一化整张信任表。
 * ★ 白名单式重建：只保留 {on:true, at:number, version:string}，
 *   其余字段（含任何看起来像授权的字段）**一律丢弃**。
 * @param {*} raw 磁盘上读到的任意值（可能是 null / 数组 / 字符串 / 旧版本结构）
 * @returns {Object} 归一后的新对象（始终是三 kind 齐全的对象）
 */
function normalizeTrust(raw) {
  const out = { expert: {}, skill: {}, connector: {} };
  if (!isPlainObject(raw)) return out;           // 非对象（含数组）→ 全空
  for (const kind of KINDS) {
    const src = raw[kind];
    if (!isPlainObject(src)) continue;
    let n = 0;
    for (const key of Object.keys(src)) {
      if (n >= MAX_TRUST_ENTRIES) break;         // 上限护栏
      const id = safeId(key);
      if (!id) continue;                         // 非法键直接丢
      const e = src[key];
      if (!isPlainObject(e)) continue;
      if (e.on !== true) continue;               // 只认显式 true（'true' / 1 / 缺省 一律不认）
      const at = Number(e.at);
      out[kind][id] = {
        on: true,
        at: (isFinite(at) && at > 0) ? at : 0,
        version: safeVersion(e.version),
      };
      n++;
    }
  }
  return out;
}

/**
 * 该条目是否已被本地启用。
 * @param {*} trust 归一后的信任表（调用方应已归一）
 * @param {string} kind
 * @param {string} id
 * @returns {boolean}
 */
function isTrusted(trust, kind, id) {
  if (KINDS.indexOf(kind) < 0) return false;
  const id2 = safeId(id);
  if (!id2) return false;
  const table = isPlainObject(trust) ? trust[kind] : null;
  if (!isPlainObject(table)) return false;
  const e = table[id2];
  return !!e && isPlainObject(e) && e.on === true;
}

/**
 * 列出某 kind 下所有已启用条目（按 id 升序，稳定输出便于断言与渲染）。
 * @param {*} trust
 * @param {string} kind
 * @returns {string[]}
 */
function listTrusted(trust, kind) {
  if (KINDS.indexOf(kind) < 0) return [];
  const table = isPlainObject(trust) ? trust[kind] : null;
  if (!isPlainObject(table)) return [];
  return Object.keys(table).filter((k) => isTrusted(trust, kind, k)).sort();
}

/**
 * ★★ 本模块**唯一**的写入函数 —— R3 的结构性交点在它身上。
 *
 * 契约（门禁按标记区逐条钉住）：
 *   1. 入参只有 `(trust, kind, id, on, meta)` —— `meta` 只接受 `{ version }` 这一个键；
 *   2. **函数体内不读任何 entry / 目录条目对象** —— 所以云端无法自我授权；
 *   3. 返回**新对象**，不改动入参（调用方负责写回 settings 并落盘）；
 *   4. `on === true` → 写入 `{ on:true, at:now, version }`；否则**删除**该条目；
 *   5. 只写当前 kind 的当前 id，**绝不跨越到别的 kind**。
 *
 * @param {Object} trust 归一后的信任表
 * @param {string} kind 'expert' | 'skill' | 'connector'
 * @param {string} id 条目 id
 * @param {boolean} on true = 启用；false = 停用（删除）
 * @param {{version?: string}} [meta] 只认 version 一个键
 * @param {number} [now] 注入当前时刻（便于测试；缺省取 Date.now()）
 * @returns {{ ok: boolean, trust: Object, error: string }}
 */
function setTrust(trust, kind, id, on, meta, now) {
  /* M7_SETTRUST_BEGIN */
  if (KINDS.indexOf(kind) < 0) return { ok: false, trust: trust, error: '未知条目类型：' + String(kind) };
  const id2 = safeId(id);
  if (!id2) return { ok: false, trust: trust, error: '非法条目 id' };
  if (typeof on !== 'boolean') return { ok: false, trust: trust, error: 'on 必须是布尔值' };

  const base = normalizeTrust(trust);            // 先归一（顺带完成上限裁剪）
  const next = { expert: {}, skill: {}, connector: {} };
  for (const k of KINDS) {
    const src = base[k];
    for (const key of Object.keys(src)) next[k][key] = src[key];
  }

  if (on === true) {
    if (Object.keys(next[kind]).length >= MAX_TRUST_ENTRIES && !next[kind][id2]) {
      return { ok: false, trust: trust, error: '信任条目已达上限（' + MAX_TRUST_ENTRIES + '）' };
    }
    const ver = (meta && typeof meta === 'object') ? safeVersion(meta.version) : '';
    const t = (typeof now === 'number' && isFinite(now) && now > 0) ? now : Date.now();
    next[kind][id2] = { on: true, at: t, version: ver };
  } else {
    delete next[kind][id2];                      // 停用 = 删条目（不留 on:false）
  }
  return { ok: true, trust: next, error: '' };
  /* M7_SETTRUST_END */
}

/**
 * 是否为空信任表（UI 用来决定要不要显示「已启用 N 项」）。
 * @param {*} trust
 * @returns {boolean}
 */
function isEmptyTrust(trust) {
  for (const kind of KINDS) {
    if (listTrusted(trust, kind).length > 0) return false;
  }
  return true;
}

/** 已启用条目总数（跨 kind 汇总）。 */
function countTrusted(trust) {
  let n = 0;
  for (const kind of KINDS) n += listTrusted(trust, kind).length;
  return n;
}

module.exports = {
  KINDS: KINDS,
  MAX_TRUST_ENTRIES: MAX_TRUST_ENTRIES,
  ID_RE: ID_RE,
  safeId: safeId,
  safeVersion: safeVersion,
  normalizeTrust: normalizeTrust,
  isTrusted: isTrusted,
  listTrusted: listTrusted,
  setTrust: setTrust,
  isEmptyTrust: isEmptyTrust,
  countTrusted: countTrusted,
};
