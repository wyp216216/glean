'use strict';
/* ==================================================================
   v2.18 M6（V18-05）：专家 / 技能 / 连接器云端目录（阶段一：只读目录）
   v2.18 M7（V18-06）：同上 —— **阶段二：接审批**（本模块新增「条目信任层」）

   依据：docs/v2.18/v2.18 M6 V18-05 云端目录 细化方案.md
         docs/v2.18/v2.18 M7 V18-06 开工前门禁影响清单.md
         （上承 总表 §5 拍板 #8/#9 与 outputs/2026-10-14_Glean-工具生态借鉴与差异化比对.md §三）

   本模块**不注册进 main.js 的 handle 计数**：8 条通道全在本模块 register →
   `main.js` 的 `ipcMain.handle(` 计数保持 33（8 个门禁同时钉着这个数）。

   v2.18 M8（V18-07）：**阶段三 —— 签名与回滚**（本模块新增两道闸门 + 一处口径分叉）
   - **sync 路径**：fetch 之后、校验/落盘之前插 `V.verifyCatalogDoc()` —— 签名缺失/无效
     **或** 任一 checksum 不符 → **整批硬拒 + 旧缓存原样保留**（L5：fail-closed，不半信）。
   - **库内层**：**不要求签名**（用户自己的文件即信任源），但填了 checksum 就必须相符
     → 不符者**该条**丢弃（L6，与 sync 路径的「整批拒」**有意不同**，见 D2 拍板）。
   - **回退内置基线**：复用 M6 的 `reset()`（全仓**唯一删除点**），本批只补 UI 入口，
     **不新增第二条删除路径**。
   ★★ 签名能力（私钥 / createSign / generateKeyPair）**绝不进包** —— 包内只有「验」
      （cloud/verify.js，只依赖 Node 内置 crypto；发布方签名走仓库外离线脚本）。

   硬约束（与 db/ sync/ history/ workbench/ 同范式）：
   - CommonJS；零第三方依赖；不得 require('electron')（app 版本经 ctx 注入）
   - 日志一律走可注入 diag；绝不写 stdout
   - 渲染层零 fs / 零网络：一切读盘与联网在主进程

   三条红线（细化方案 §1）在本模块的落点：
   - R1：字段白名单 + 危险键整条拒 + `handlerRef` **查表校验**（见 cloud/manifest.js）。
         本文件**不出现** eval / new Function / 动态 import() / 变量 require()。
   - R2：本模块内**只有一处网络**（fetchKind），且它的唯一入口是注册表工具
         `cloud.sync_catalog`（sideEffect 'network'）——`cloud:sync` 通道**必须**经
         syncViaGate 注入的闸门执行器，未注入则 **fail-closed**，绝不直连。
   - R3：不碰 settings.mcpGrants；不碰 sessionGrants。
         `settings.cloudTrust`（云端**条目信任**）的写入点**唯一** —— 只在 trust.js 的
         `setTrust()` 内，且**写入内容不来自云端条目**（见 cloud/trust.js 头注）。
         ★ 授权分两层，绝不可混：
           · settings.mcpGrants   = 运行时**工具授权**（「这个工具可以执行」）
           · settings.cloudTrust  = 云端**条目信任**（「这条云端条目被本地启用」）
   ================================================================== */

const fs = require('fs');
const path = require('path');
const M = require('./manifest');
const T = require('./trust');
// M8：签名与内容真验（只依赖 Node 内置 crypto 的纯函数模块；A7 要求 require 参数全是字面量）
const V = require('./verify');
const { BUILTIN_CATALOG } = require('./builtin');
const { createNetTools } = require('../tools/net-tools');

// --------------------------- 常量 ---------------------------

const CACHE_DIR = 'cloud-cache';
const META_FILE = 'index.json';
const LIB_SUBDIR = path.join('glean-ai', 'cloud');
const SYNC_TIMEOUT_MS = 20000;
const STALE_MS = 24 * 3600 * 1000;

// 目录基准地址：**代码常量，用户不可配**（可配 = 把目录地址变成任意 URL，等于给 SSRF 开后门）。
// ★ 上线前必须定稿（细化方案 §13 D1）；实现期用占位值，域名与路径都走下面的 host 白名单二次校验。
const CATALOG_BASE = 'https://gitee.com/xuanxiaoyunyou/glean-catalog/raw/main/catalog/';
// 二次域名校验（双保险）：即便上面的常量被改错，host 不命中这里也一律拒。
const CATALOG_HOSTS = ['gitee.com', 'raw.githubusercontent.com'];
const CATALOG_FILE = { expert: 'experts.json', skill: 'skills.json', connector: 'connectors.json' };

function catalogUrl(kind) {
  return CATALOG_BASE + CATALOG_FILE[kind];
}

function hostOf(url) {
  try { return new URL(String(url)).hostname.toLowerCase(); } catch { return ''; }
}

/**
 * createCloud(opts)
 *   opts.userDataDir  : () => string        —— 缓存根（只写这里，不写库目录 / 不写 build-tmp）
 *   opts.activeLib    : () => {path}|null   —— 第三层（库内覆盖）的库根；无库则跳过该层
 *   opts.diag         : (msg) => void
 *   opts.settings     : object              —— settings 对象（M7 起读写 settings.cloudTrust）
 *   opts.saveSettings : () => void          —— 信任状态变更后落盘（M7 起真正被调用）
 *   opts.appVersion   : string              —— minAppVersion 比对基准
 *   opts.knownToolIds : () => string[]      —— 生产 registry 已注册工具 id（handlerRef 解析域）
 *   opts.syncViaGate  : (id, args) => Promise —— **经审批闸门**的执行器（M6 名，由 main.js 注入）
 *   opts.gateInvoke   : (id, args) => Promise —— 同上（M7 通用名；缺省回落到 syncViaGate）
 *   opts.fetchImpl    : fn?                 —— 测试接缝（门禁注入假 fetch；生产不传）
 *   opts.pubKey       : string?             —— M8 测试接缝（门禁注入临时测试公钥；
 *                                              生产**不传** → 回落 verify.js 的代码常量 PUBLIC_KEY）
 */
function createCloud(opts) {
  opts = opts || {};
  const diag = (typeof opts.diag === 'function') ? opts.diag : function () {};
  const userDataDir = (typeof opts.userDataDir === 'function') ? opts.userDataDir : function () { return ''; };
  const activeLib = (typeof opts.activeLib === 'function') ? opts.activeLib : function () { return null; };
  const appVersion = (typeof opts.appVersion === 'string') ? opts.appVersion : '';
  const knownToolIds = (typeof opts.knownToolIds === 'function') ? opts.knownToolIds : function () { return []; };
  const syncViaGate = (typeof opts.syncViaGate === 'function') ? opts.syncViaGate : null;
  // M7：通用闸门执行器（启用动作经它）。缺省回落到 syncViaGate —— 两者都是
  //   「把动作交给注册表工具 → registry 审批闸门」的同一条链，只是命名维度不同。
  const gateInvoke = (typeof opts.gateInvoke === 'function') ? opts.gateInvoke : syncViaGate;
  const settingsRef = () => (opts.settings && typeof opts.settings === 'object') ? opts.settings : null;
  const saveSettings = (typeof opts.saveSettings === 'function') ? opts.saveSettings : function () {};

  // M8：验签公钥。生产走 verify.js 的**代码常量** PUBLIC_KEY（L2：用户不可配）；
  //   本接缝只给门禁实跑段注入临时测试公钥用（生产公钥常量因而**不进实跑段**）。
  //   '' → verifyCatalogDoc 内部回落 PUBLIC_KEY（见 cloud/verify.js）。
  const pubKey = (typeof opts.pubKey === 'string' && opts.pubKey) ? opts.pubKey : '';

  const nt = createNetTools({ diag: diag, fetchImpl: opts.fetchImpl, timeoutMs: SYNC_TIMEOUT_MS });

  // --------------------------- 路径与 IO ---------------------------

  function rootDir() {
    const base = userDataDir();
    return base ? path.join(base, CACHE_DIR) : '';
  }
  function kindDir(kind) {
    const r = rootDir();
    return r ? path.join(r, kind) : '';
  }

  function readJson(abs) {
    try { return JSON.parse(fs.readFileSync(abs, 'utf8')); } catch { return null; }
  }

  /** 原子写：先写 <file>.tmp 再 rename —— 崩在中间只会留 .tmp，正式文件要么旧要么新 */
  function writeJsonAtomic(abs, obj) {
    const tmp = abs + '.tmp';
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(tmp, JSON.stringify(obj, null, 2), 'utf8');
    fs.renameSync(tmp, abs);
  }

  function knownSet() {
    try {
      const a = knownToolIds();
      return new Set(Array.isArray(a) ? a : []);
    } catch (err) {
      diag('[cloud] knownToolIds 取值失败（handlerRef 校验将保守拒绝）: ' + (err && err.message));
      return new Set();
    }
  }

  // --------------------------- ② 云端缓存层（读） ---------------------------

  function readCachedKind(kind) {
    const dir = kindDir(kind);
    if (!dir) return { entries: [], syncedAt: 0, sourceUrl: '', sigStatus: '', sigAlg: '' };
    const idx = readJson(path.join(dir, META_FILE));
    if (!idx || !Array.isArray(idx.entries)) return { entries: [], syncedAt: 0, sourceUrl: '', sigStatus: '', sigAlg: '' };
    const out = [];
    for (const it of idx.entries) {
      if (!it || typeof it !== 'object') continue;
      const file = M.safeSegment(it.file);           // safeSegment 已由写盘侧保证；读侧再收一次
      if (!file) continue;
      const e = readJson(path.join(dir, file));
      if (e && typeof e === 'object' && typeof e.id === 'string' && e.id) out.push(e);
    }
    return {
      entries: out,
      syncedAt: Number(idx.syncedAt) || 0,
      sourceUrl: String(idx.sourceUrl || ''),
      // M8：这份缓存是**哪次同步**写下的、当时签名过没过（UI 的「已签名 · ed25519」读这里）
      sigStatus: String(idx.sigStatus || ''),
      sigAlg: String(idx.sigAlg || ''),
    };
  }

  // --------------------------- ③ 库内覆盖层（读） ---------------------------

  /**
   * <库>/glean-ai/cloud/<kind>/*.json —— 每文件 = 一条或一个数组。
   * 该目录用户可写 → 与云端层**过同一套校验**（不因为「是本地的」就放行）。
   */
  function readLibKind(kind, known) {
    const lib = activeLib();
    if (!lib || !lib.path) return [];
    const dir = path.join(lib.path, LIB_SUBDIR, kind);
    let names = [];
    try {
      names = fs.readdirSync(dir, { withFileTypes: true })
        .filter((e) => e.isFile() && /\.json$/i.test(e.name) && !e.name.startsWith('.') && !e.name.startsWith('_'))
        .map((e) => e.name);
    } catch { return []; }                     // 目录不存在（绝大多数用户）→ 空层
    names.sort();
    const out = [];
    for (const n of names) {
      const raw = readJson(path.join(dir, n));
      if (raw == null) { diag('[cloud] 库内云端条目解析失败（跳过）: ' + n); continue; }
      // 单文件可以是「一条」或「一个数组」（与目录 JSON 的两种形态一致）；
      // 裸对象包成单元素数组后交给同一套校验 —— 库内层不放行、不特殊化。
      const payload = (Array.isArray(raw) || (raw && Array.isArray(raw.entries))) ? raw : [raw];
      /* M8_LIBVERIFY_BEGIN */
      /* 库内层内容真验（L6）
       * ★ 口径与 sync 路径**有意不同**（D2 拍板）：
       *   · 库内层**不要求签名** —— 这是用户自己放的文件，用户即信任源；
       *     若强制签名，本地自建条目会全废。
       *   · 但**填了 checksum 就必须相符**：不符 → **该条**丢弃（不整批拒）。
       *     理由：库内层是逐文件独立维护的，一条坏文件不该让其余全不可用；
       *     而 sync 路径是**一次整批发布**，签名已保证整批完整，一条不符即发布流程自身有错。
       */
      const list = Array.isArray(payload) ? payload : ((payload && Array.isArray(payload.entries)) ? payload.entries : []);
      const kept = [];
      for (const it of list) {
        if (V.verifyEntryChecksum(it).status === 'fail') {
          diag('[cloud] 库内条目 checksum 与内容不符（该条丢弃，其余照常）: ' + n
            + ' → ' + String((it && it.id) || ''));
          continue;
        }
        kept.push(it);
      }
      /* M8_LIBVERIFY_END */
      const v = M.validateCatalog(kind, kept, { appVersion: appVersion, knownIds: known });
      if (!v.ok) { diag('[cloud] 库内云端条目校验失败（跳过）: ' + n + ' → ' + v.error); continue; }
      for (const e of v.entries) out.push(e);
    }
    return out;
  }

  // --------------------------- 三层合并（与 templates.resolve() 同范式） ---------------------------

  function resolveKind(kind, known) {
    const map = new Map();
    // ① 内置基线（随包，唯一不走校验的一层 —— 它是本应用自己写下的声明）
    for (const e of (BUILTIN_CATALOG[kind] || [])) map.set(e.id, Object.assign({}, e, { source: 'builtin' }));
    // ② 云端缓存
    for (const e of readCachedKind(kind).entries) map.set(e.id, Object.assign({}, e, { source: 'cloud' }));
    // ③ 库内覆盖（最高）
    for (const e of readLibKind(kind, known)) map.set(e.id, Object.assign({}, e, { source: 'lib' }));
    return Array.from(map.values());
  }

  function syncedAtOf() {
    let max = 0;
    for (const k of M.KINDS) {
      const s = readCachedKind(k).syncedAt;
      if (s > max) max = s;
    }
    return max;
  }

  /**
   * M8：**最近一次同步**的签名状态（取 syncedAt 最大的那个 kind）。
   * 读的是写盘时随 index.json 一起落下的 `sigStatus` / `sigAlg` ——
   *   · `sigStatus === 'ok'` = 这份缓存来自「签名验过且逐条 checksum 全对」的目录
   *   · 空串 = 没同步过（走内置基线），或这份缓存是 M8 之前写下的（老缓存 → 视为未签名）
   * @returns {{ syncedAt:number, sigStatus:string, sigAlg:string }}
   */
  function sigStateOf() {
    let best = { syncedAt: 0, sigStatus: '', sigAlg: '' };
    for (const k of M.KINDS) {
      const c = readCachedKind(k);
      if (c.syncedAt > best.syncedAt) {
        best = { syncedAt: c.syncedAt, sigStatus: c.sigStatus, sigAlg: c.sigAlg };
      }
    }
    return best;
  }

  // --------------------------- 通道实现 ---------------------------

  /** 只读目录：**纯读盘，零网络**（冷启动不阻塞；同步一律由用户显式触发） */
  function catalog(arg) {
    const out = { ok: false, byKind: {}, syncedAt: 0, source: 'builtin', stale: true, error: '',
      signed: false, sigStatus: '', sigAlg: '' };
    try {
      const only = M.normalizeKind(arg && arg.kind);
      const kinds = only ? [only] : M.KINDS;
      const known = knownSet();
      for (const k of kinds) out.byKind[k] = resolveKind(k, known);
      const s = syncedAtOf();
      out.syncedAt = s;
      out.source = s ? 'cache' : 'builtin';
      out.stale = s ? (Date.now() - s > STALE_MS) : true;
      // M8：签名状态（UI 的「已签名 · ed25519」/「未签名」读这三个字段）
      const sig = sigStateOf();
      out.sigStatus = sig.sigStatus;
      out.sigAlg = sig.sigAlg;
      out.signed = sig.sigStatus === 'ok';
      out.ok = true;
    } catch (err) {
      out.error = String((err && err.message) || err);
      diag('[cloud] catalog 读取失败: ' + out.error);
    }
    return out;
  }

  function entry(arg) {
    const a = (arg && typeof arg === 'object') ? arg : {};
    const k = M.normalizeKind(a.kind);
    const id = String(a.id == null ? '' : a.id);
    if (!k || !id) return { ok: false, error: '入参需要 kind 与 id', entry: null };
    try {
      const list = resolveKind(k, knownSet());
      const found = list.find((e) => e.id === id) || null;
      if (!found) return { ok: false, error: '目录里没有该条目', entry: null };
      return { ok: true, entry: found };
    } catch (err) {
      return { ok: false, error: String((err && err.message) || err), entry: null };
    }
  }

  // --------------------------- 网络（R2：唯一入口，且必经闸门） ---------------------------

  /** 拉一份 kind 的目录 JSON。三条前置：host 白名单 → 未截断 → 能解析成 JSON */
  async function fetchKind(kind) {
    const url = catalogUrl(kind);
    const host = hostOf(url);
    if (!host || CATALOG_HOSTS.indexOf(host) < 0) {
      return { ok: false, error: '目录域名不在白名单：' + (host || '(无法解析)') };
    }
    const r = await nt.fetchText(url);
    if (!r.ok) return { ok: false, error: '拉取失败：' + r.error };
    if (r.truncated) return { ok: false, error: '响应体被截断，拒绝解析半份 JSON' };
    let json = null;
    try { json = JSON.parse(r.text); } catch { return { ok: false, error: '返回内容不是合法 JSON' }; }
    return { ok: true, url: r.url, json: json };
  }

  /**
   * 同步：拉取 → **验签 + 逐条内容真验** → 形态校验 → **整批通过才落盘**
   *   （任一步失败则旧缓存**原样保留** —— 落盘集中在最后一次性完成，天然不半写）。
   * 调用方是注册表工具 cloud.sync_catalog 的 handler（经审批闸门）。
   */
  async function sync() {
    const known = knownSet();
    const stamp = Date.now();
    const res = { ok: false, kinds: {}, accepted: 0, rejected: 0, droppedFields: 0, syncedAt: 0, error: '' };
    const staged = {};
    try {
      for (const k of M.KINDS) {
        const f = await fetchKind(k);
        if (!f.ok) throw new Error(M.KIND_LABEL[k] + '：' + f.error);
        /* M8_SYNCGATE_BEGIN */
        /* ★★ 两道闸门（L5：fail-closed，整批硬拒）
         * V.verifyCatalogDoc() 一次做完两件事：
         *   ① **目录级签名**：缺失 → 'missing'；alg 不是 ed25519 或验签不过 → 'bad'。
         *      两者都**直接整批拒** —— 云来源目录必须签名，未签名的目录无从判断是否被中途篡改。
         *   ② **内容真验**：签名过了才逐条比对 checksum；**任一不符即整批拒**
         *      （签名已保证整批完整，此时还有一条对不上 → 发布流程自身有错，不该半信）。
         * ★ 位置：必须在 fetch **之后**（有数据可验）、落盘 **之前**（不合格的数据绝不落盘）。
         * ★ 本段内**不出现任何网络调用** → E 段「fetchKind 是唯一联网出口」不受影响。
         */
        const vs = V.verifyCatalogDoc(f.json, { pubKey: pubKey });
        if (!vs.ok) throw new Error(M.KIND_LABEL[k] + '：' + vs.reason);
        /* M8_SYNCGATE_END */
        const v = M.validateCatalog(k, f.json, { appVersion: appVersion, knownIds: known });
        if (!v.ok) throw new Error(M.KIND_LABEL[k] + '：' + v.error);
        staged[k] = { entries: v.entries, rejected: v.rejected, droppedFields: v.droppedFields,
          sourceUrl: f.url, sigStatus: vs.sig.status, sigAlg: V.SIG_ALG };
        res.kinds[k] = { accepted: v.accepted, rejected: v.rejected, droppedFields: v.droppedFields };
        res.accepted += v.accepted;
        res.rejected += v.rejected;
        res.droppedFields += v.droppedFields;
      }
      // 全部 kind 都过了 → 一次性落盘
      for (const k of M.KINDS) writeKind(k, staged[k], stamp);
      res.syncedAt = stamp;
      res.ok = true;
      diag('[cloud] 同步完成：接受 ' + res.accepted + ' / 拒绝 ' + res.rejected + ' / 丢字段 ' + res.droppedFields
        + '（' + V.SIG_ALG + ' 签名已验）');
    } catch (err) {
      res.error = String((err && err.message) || err);
      diag('[cloud] 同步失败（旧缓存保留）: ' + res.error);
    }
    return res;
  }

  /** 落一个 kind：每条一文件 + 一份 index.json；随后淘汰（同 id 只留当前 + 上一版） */
  function writeKind(kind, s, stamp) {
    const dir = kindDir(kind);
    if (!dir) throw new Error('缓存目录不可用（未注入 userDataDir）');
    fs.mkdirSync(dir, { recursive: true });
    const idx = { kind: kind, syncedAt: stamp, sourceUrl: s.sourceUrl, rejected: s.rejected,
      droppedFields: s.droppedFields,
      // M8：把「这份缓存是签名验过的」写进 index.json —— catalog() 的签名状态读这里。
      //   ★ 只记录**结论**，不落签名原文（本地重验没有意义：数据已被本地归一化过，
      //     验签必须对**原始** doc 做，那一步已在 sync 的闸门里完成）。
      sigStatus: s.sigStatus || '', sigAlg: s.sigAlg || '',
      entries: [] };
    const keep = [];
    for (const e of s.entries) {
      const name = M.safeSegment(e.id) + '@' + M.safeSegment(e.version) + '.json';
      writeJsonAtomic(path.join(dir, name), e);
      keep.push(name);
      idx.entries.push({ id: e.id, version: e.version, file: name, invalid: e.invalid || '' });
    }
    writeJsonAtomic(path.join(dir, META_FILE), idx);
    prune(dir, keep);
  }

  function prune(dir, keep) {
    let names = [];
    try { names = fs.readdirSync(dir); } catch { return; }
    const keepSet = new Set(keep.concat([META_FILE]));
    const byId = new Map();
    for (const n of names) {
      if (keepSet.has(n) || n.endsWith('.tmp')) continue;
      const at = n.indexOf('@');
      if (at <= 0 || !/\.json$/i.test(n)) continue;
      const id = n.slice(0, at);
      if (!byId.has(id)) byId.set(id, []);
      byId.get(id).push(n);
    }
    for (const arr of byId.values()) {
      let st = [];
      for (const n of arr) {
        try { st.push({ n: n, t: fs.statSync(path.join(dir, n)).mtimeMs }); } catch { /* 已消失 */ }
      }
      st.sort((a, b) => b.t - a.t);
      for (const x of st.slice(1)) {                       // 每个 id 的旧版本只留 1 份（供阶段三回滚）
        try { fs.unlinkSync(path.join(dir, x.n)); } catch { /* 已消失 */ }
      }
    }
    for (const n of names) {                               // 残留 .tmp
      if (!n.endsWith('.tmp')) continue;
      try { fs.unlinkSync(path.join(dir, n)); } catch { /* 已消失 */ }
    }
  }

  /** 清缓存 → 回落内置基线。**只删这一个目录**，且必须确认它落在 userData 内 */
  function reset() {
    const base = userDataDir();
    const root = rootDir();
    // ★ 必须先归一化再比：path.join 在 Windows 上产出反斜杠，而传进来的 base 常是正斜杠形态，
    //   直接比字符串会误判为「不安全」（本机实测踩过）。
    const baseAbs = base ? path.resolve(base) : '';
    const rootAbs = root ? path.resolve(root) : '';
    if (!baseAbs || !rootAbs || path.basename(rootAbs) !== CACHE_DIR || path.dirname(rootAbs) !== baseAbs) {
      return { ok: false, removed: 0, error: '缓存目录不安全，拒绝清理' };
    }
    let removed = 0;
    try {
      if (fs.existsSync(root)) {
        for (const k of M.KINDS) {
          const d = kindDir(k);
          try { removed += fs.readdirSync(d).length; } catch { /* 该 kind 无缓存 */ }
        }
        fs.rmSync(root, { recursive: true, force: true });
      }
    } catch (err) {
      return { ok: false, removed: removed, error: String((err && err.message) || err) };
    }
    diag('[cloud] 已清空云端缓存（' + removed + ' 个文件），回落内置基线');
    return { ok: true, removed: removed, error: '' };
  }

  // --------------------------- IPC ---------------------------

  /* M7_TRUST_BEGIN —— 条目信任层（V18-06 阶段二）
   *
   * ★★ R3 的结构性交点：`setTrustLocal()` 是**全仓唯一**写 `settings.cloudTrust` 的地方。
   *   它只把 (kind, id, on) 三个标量交给 trust.js 的纯函数 —— **不读任何云端条目字段**，
   *   于是「云端在 manifest 里声称我已授权」在结构上无法自我生效（详见 cloud/trust.js 头注）。
   * ★ 提权（on=true）**只**可能发生在注册表工具 `cloud.enable_entry` 的 handler 之后 ——
   *   因为本模块的 `cloud:enable` 通道**自己不写**，只把动作转交给闸门执行器；
   *   而注册表工具 handler 只在审批闸门通过后才会被调用。
   * ★ 降权（on=false）走 `cloud:disable` 通道，**免审**（拍板 D1：安全边界在「引入」而非「移除」；
   *   用户被锁死比多点一次更糟）—— 门禁钉死它「只能写 false」。
   */

  /** 读信任快照（纯读；顺带按 trust.js 的白名单归一，脏数据出不去）。 */
  function trustSnapshot() {
    const s = settingsRef();
    return T.normalizeTrust(s ? s.cloudTrust : null);
  }

  /**
   * ★★ **全仓唯一**的 `settings.cloudTrust` 赋值点 —— 所有信任变更都必须经它落盘。
   *   把「赋值」收拢成一个函数（而不是散在各处）是为了让「写入点唯一」成为
   *   **可机械校验**的事实：`/.cloudTrust\s*=\s*[^=]/` 在 cloud/ 内恰好命中 1 次。
   * @returns {boolean} false = settings 不可用（未注入）
   */
  function commitTrust(next) {
    const s = settingsRef();
    if (!s) return false;
    s.cloudTrust = next;
    saveSettings();
    return true;
  }

  /**
   * 写信任（单条）。入参只有 (kind, id, on, meta)，与 trust.js 的 setTrust 同形。
   * @returns {{ ok: boolean, error: string, trust: Object }}
   */
  function setTrustLocal(kind, id, on, meta) {
    const s = settingsRef();
    if (!s) return { ok: false, error: 'settings 不可用（模块未注入）', trust: T.normalizeTrust(null) };
    const r = T.setTrust(T.normalizeTrust(s.cloudTrust), kind, id, on, meta);
    if (!r.ok) return { ok: false, error: r.error, trust: T.normalizeTrust(s.cloudTrust) };
    commitTrust(r.trust);
    return { ok: true, error: '', trust: r.trust };
  }

  /** 经闸门启用（提权**必须**过审批）。本函数**不写**信任 —— 写入在工具 handler 之后。 */
  async function enableViaGate(kind, id) {
    if (!gateInvoke) {
      diag('[cloud] cloud:enable 被拒：审批闸门未注入（fail-closed）');
      return { ok: false, denied: true, error: '审批链路未就绪，已拒绝启用' };
    }
    const res = await gateInvoke('cloud.enable_entry', { kind: kind, id: id });
    const out = (res && typeof res === 'object') ? res : {};
    if (out.denied === true) return { ok: false, denied: true, error: String(out.error || '未获授权') };
    if (out.ok !== true) return { ok: false, denied: false, error: String(out.error || '启用未完成') };
    return { ok: true, denied: false, error: '' };
  }

  /** 降权（免审）。**只写 false** —— 门禁钉死本函数体内不出现「置为真」。 */
  function disableLocal(kind, id) {
    const r = setTrustLocal(kind, id, false);
    return { ok: r.ok, error: r.error };
  }

  /** 清空全部信任（设置页「撤销全部」入口；只降权，免审）。 */
  function clearTrust() {
    const s = settingsRef();
    if (!s) return { ok: false, removed: 0, error: 'settings 不可用（模块未注入）' };
    const before = T.countTrusted(T.normalizeTrust(s.cloudTrust));
    commitTrust(T.normalizeTrust(null));   // 仍经**唯一**赋值点落盘
    return { ok: true, removed: before, error: '' };
  }
  /* M7_TRUST_END */

  function register(ipcMain) {
    ipcMain.handle('cloud:catalog', (_e, arg) => catalog(arg));

    // ★ R2 落地：本通道**不自己联网**，而是把动作交给注册表工具 cloud.sync_catalog
    //   （sideEffect 'network'）→ 复用既有审批闸门（一次 / 本次会话 / 总是）。
    //   未注入 syncViaGate → fail-closed（绝不因为注入缺失就静默直连）。
    //
    // ★ 标记区（M7 加固）：门禁 E10/E11 的谓词与 E11 的**变异锚**都切在这一段里。
    //   原先切片用的是**相邻通道名**（between('cloud:sync','cloud:entry')）—— 只要有新通道
    //   落到两者之间，切片就会变宽、把旧牙的变异命中点遮住 → 牙**静默变死**。
    //   改成标记区后，切片与「新通道插在哪」彻底解耦。
    /* CLOUD_SYNC_BEGIN */
    ipcMain.handle('cloud:sync', async () => {
      if (!syncViaGate) {
        diag('[cloud] cloud:sync 被拒：审批闸门未注入（fail-closed）');
        return { ok: false, denied: true, ms: 0, error: '审批链路未就绪，已拒绝联网同步' };
      }
      const r = await syncViaGate('cloud.sync_catalog', {});
      const out = (r && typeof r === 'object') ? r : {};
      return {
        ok: out.ok === true,
        denied: out.denied === true,
        ms: Number(out.ms) || 0,
        error: out.error ? String(out.error) : (out.ok === true ? '' : '同步未完成'),
        catalog: out.ok === true ? catalog({}) : null,
      };
    });
    /* CLOUD_SYNC_END */

    ipcMain.handle('cloud:entry', (_e, arg) => entry(arg));
    ipcMain.handle('cloud:reset', () => reset());

    /* M7 新增 4 通道 —— ★★ 一律追加在**末尾**。
     * 禁止插进 `cloud:catalog` / `cloud:sync` / `cloud:entry` 之间：
     * 门禁 E10/E11/E12 的切片用的是**相邻通道名** `between('cloud:sync', 'cloud:entry')`，
     * 新通道一旦落进该切片，就会把旧有牙自证的变异命中点遮住 → 牙**静默变死**
     * （M6 已实证过这一类破坏，见 v2.18 M6 沉淀清单 坑 1）。 */
    ipcMain.handle('cloud:trust', () => trustSnapshot());
    // 启用：**自己不写信任**，只经闸门转交注册表工具 cloud.enable_entry
    //   （write 档 → registry 只对 read 免审 → 必走审批卡）
    ipcMain.handle('cloud:enable', async (_e, arg) => {
      const a = (arg && typeof arg === 'object') ? arg : {};
      const r = await enableViaGate(a.kind, a.id);
      return { ok: r.ok === true, denied: r.denied === true, error: r.error || '', trust: trustSnapshot() };
    });
    // 停用：**降权免审**（拍板 D1），只写 false
    ipcMain.handle('cloud:disable', (_e, arg) => {
      const a = (arg && typeof arg === 'object') ? arg : {};
      const r = disableLocal(a.kind, a.id);
      return { ok: r.ok === true, error: r.error || '', trust: trustSnapshot() };
    });
    // 忘掉全部信任（设置页「撤销全部」入口；降权免审）
    ipcMain.handle('cloud:forget', () => {
      const r = clearTrust();
      return { ok: r.ok === true, removed: r.removed || 0, error: r.error || '', trust: trustSnapshot() };
    });

    diag('[cloud] 已挂载（8 通道：catalog / sync / entry / reset / trust / enable / disable / forget）');
  }

  return {
    register: register,
    // 供 ai/index.js 的注册表工具 handler 调用（经闸门之后）
    sync: sync,
    catalog: catalog,
    entry: entry,
    reset: reset,
    // M7：信任层出口 —— ★ 提权路径 `setTrust` **只应被注册表工具 handler 调用**
    //   （handler 只在审批闸门通过后才被触发）；降权路径 `disableLocal` / `clearTrust`
    //   供免审通道直接使用（拍板 D1）。渲染层拿不到这些（不经 preload 桥）。
    setTrust: setTrustLocal,
    disableTrust: disableLocal,
    clearTrust: clearTrust,
    trustSnapshot: trustSnapshot,
    // 门禁可直接读的常量（不暴露给渲染层）
    CATALOG_BASE: CATALOG_BASE,
    CATALOG_HOSTS: CATALOG_HOSTS,
    CACHE_DIR: CACHE_DIR,
    TRUST: T,
    // M8：验签模块（门禁 F3 段直接 require 它做实跑单测；渲染层拿不到）
    VERIFY: V,
  };
}

module.exports = { createCloud, CATALOG_BASE, CATALOG_HOSTS, CATALOG_FILE, CACHE_DIR, STALE_MS, SYNC_TIMEOUT_MS };
