'use strict';
/* ==================================================================
   v2.18 M8（V18-07）：云端目录**签名与内容真验**（cloud/verify.js）

   职责单一：给「来源不可信」的目录数据做两件事 ——
     ① **内容真验**：条目的 checksum 与「条目内容」是否真的对得上（不是只看格式）
     ② **目录级签名校验**：整份目录是否由持有私钥的发布方签过

   ★★ 本模块**只有「验」，没有「签」** —— 包内绝不出现签名能力、绝不含任何私钥。
      签名能力只在仓库外的离线脚本里（`D:/project/glean-catalog-keys/`）；
      校验方（本模块）与发布方（离线脚本）**共用同一个 canonicalJson**，
      从而「怎么算」这件事在构造上不可能不一致。

   硬约束（与 cloud/manifest.js 同范式）：
   - **纯函数**：零 IO、零网络、不读盘、不写盘、不知道 userData 在哪
   - 只依赖 Node **内置** `crypto`（零第三方依赖）；不 require('electron')
   - 绝不写 stdout（mcp-server.js 的 stdout 是协议通道）
   - ★ 不碰 `cloud/manifest.js`：那个模块被门禁钉死「零 require」，而本模块要 crypto，
     所以真验落在**这里**（cloud/manifest.js 只做形态/白名单校验）

   与 R1/R2/R3 的关系：
   - 本模块不加载任何东西、不执行任何声明 → 与 R1（零代码下发）同向加固
   - 无网络 → 与 R2 无关（签名校验发生在 fetch 之后、落盘之前）
   - 不碰 settings / 不碰信任层 → 与 R3 无关
   ================================================================== */

const crypto = require('crypto');

// --------------------------- 常量（对外可见，写进门禁断言） ---------------------------

const SIG_ALG = 'ed25519';        // 唯一允许的签名算法（alg 字段必须等于它 → 防算法降级）
const SIG_FIELD = 'signature';    // 签名在目录 JSON 里的字段名
const SIG_PAYLOAD_V = 1;          // 被签名载荷的版本（改口径必须递增，否则新旧签名可互相冒充）
const CHECKSUM_PREFIX = 'sha256:';

/**
 * ★★ 生产公钥 —— **代码常量，用户不可配**（与 CATALOG_HOSTS 同级的白名单化思路：
 *   一旦可配，攻击者只要把公钥换成自己的就能自签自验，签名形同虚设）。
 *
 * ⚠️ **开发期占位密钥**：上线前必须换成正式密钥（正式私钥离线保管），
 *    并在 M12 收口时重跑一次全量 + 重基线。登记处：M8 交付包 §8。
 *    私钥路径（仓库外，**绝不进仓库、绝不进包**）：D:/project/glean-catalog-keys/catalog-private.pem
 */
const PUBLIC_KEY = '-----BEGIN PUBLIC KEY-----\n'
  + 'MCowBQYDK2VwAyEApLOaTxlU9+BLCojX40uo/1KOw6d0wSPEuBXlYpcaFwY=\n'
  + '-----END PUBLIC KEY-----\n';

// --------------------------- 确定性序列化 ---------------------------

/**
 * canonicalJson(v) —— **键序无关**的确定性 JSON 串。
 *
 * 规则（与 JSON.stringify 对齐，唯一差别是对象键按字典序输出）：
 *   · 对象：只取自有可枚举键 → 排序 → 值为 undefined 的键**整体丢弃**
 *   · 数组：元素逐个序列化（函数 / symbol → 'null'，与 JSON.stringify 一致）
 *   · 数字：非有限值 → 'null'（NaN / Infinity 与 JSON.stringify 同）
 *   · 其他：null / 布尔 / 字符串走 JSON.stringify
 *
 * ★ 发布方与校验方必须用**同一个实现**（离线脚本 require 本文件），
 *   否则「怎么算 checksum」会在两侧漂移 —— 这类漂移的后果是「合法目录被判非法」。
 */
function canonicalJson(v) {
  if (v === null) return 'null';
  const t = typeof v;
  if (t === 'number') return isFinite(v) ? String(v) : 'null';
  if (t === 'boolean') return v ? 'true' : 'false';
  if (t === 'string') return JSON.stringify(v);
  if (t === 'undefined' || t === 'function' || t === 'symbol') return undefined;
  if (Array.isArray(v)) {
    const parts = [];
    for (let i = 0; i < v.length; i++) {
      const s = canonicalJson(v[i]);
      parts.push(s === undefined ? 'null' : s);
    }
    return '[' + parts.join(',') + ']';
  }
  if (t === 'object') {
    const keys = Object.keys(v).sort();
    const parts = [];
    for (const k of keys) {
      const s = canonicalJson(v[k]);
      if (s === undefined) continue;                 // undefined 值 → 键整体丢（与 JSON.stringify 同）
      parts.push(JSON.stringify(k) + ':' + s);
    }
    return '{' + parts.join(',') + '}';
  }
  return 'null';
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(String(text), 'utf8').digest('hex');
}

/** 浅拷贝并去掉某个键（不修改入参）—— 算 checksum 时要把 checksum 自身排除 */
function omitKey(obj, key) {
  const out = {};
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
  for (const k of Object.keys(obj)) { if (k !== key) out[k] = obj[k]; }
  return out;
}

// --------------------------- ① 内容真验 ---------------------------

/**
 * 一条声明的 checksum —— 覆盖「该条目的原始 JSON，去掉 checksum 字段本身」的 canonical 串。
 *
 * 为什么对**原始 raw** 算、而不是对归一后的 entry 算：
 *   归一化会 trim / 截断 / 丢白名单外字段 → 发布方无法在没有实现的情况下复现同一结果。
 *   对 raw 算则只有一条约定：「你怎么写的，我就怎么算」。
 */
function entryDigest(raw) {
  return CHECKSUM_PREFIX + sha256Hex(canonicalJson(omitKey(raw, 'checksum')));
}

/**
 * verifyEntryChecksum(raw) → { status:'skip'|'ok'|'fail', expected, actual }
 *   · 未填 checksum / 非字符串 → **skip**（不校验，也不判错）
 *   · 相符 → ok / 不符 → fail
 * ★ **绝不抛异常**：调用方（sync / 库内层）按 status 决策，异常会在外层被吞成「整批失败」，
 *   那样就分不清「校验不过」和「代码炸了」。
 */
function verifyEntryChecksum(raw) {
  const cs = (raw && typeof raw === 'object' && !Array.isArray(raw)) ? raw.checksum : undefined;
  if (typeof cs !== 'string' || !cs) return { status: 'skip', expected: '', actual: '' };
  const actual = entryDigest(raw);
  return { status: (cs === actual) ? 'ok' : 'fail', expected: cs, actual: actual };
}

// --------------------------- ② 目录级签名 ---------------------------

/** 被签名的载荷：`canonicalJson({ v: SIG_PAYLOAD_V, entries })` —— 定义唯一，见 L3 */
function signaturePayload(entries) {
  return canonicalJson({ v: SIG_PAYLOAD_V, entries: Array.isArray(entries) ? entries : [] });
}

/**
 * verifyCatalogSignature(doc, pubKey?) → { status:'missing'|'bad'|'ok', error }
 *   · doc 不是对象 / 无 signature 字段 → missing
 *   · alg 缺失或 ≠ 'ed25519' → bad（**防算法降级**）
 *   · entries 不是数组 → bad
 *   · 验签失败 / 任何异常 → bad
 * ★ pubKey 缺省用生产常量；门禁注入测试公钥（生产公钥不进实跑段）。
 */
function verifyCatalogSignature(doc, pubKey) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) return { status: 'missing', error: '目录不是对象' };
  const sig = doc[SIG_FIELD];
  if (typeof sig !== 'string' || !sig) return { status: 'missing', error: '' };
  if (doc.alg !== SIG_ALG) {
    return { status: 'bad', error: '算法不受支持（必须为 ' + SIG_ALG + '）：' + String(doc.alg == null ? '(缺失)' : doc.alg) };
  }
  if (!Array.isArray(doc.entries)) return { status: 'bad', error: 'entries 不是数组' };
  const pem = (typeof pubKey === 'string' && pubKey) ? pubKey : PUBLIC_KEY;
  try {
    const key = crypto.createPublicKey(pem);
    const data = Buffer.from(signaturePayload(doc.entries), 'utf8');
    const okv = crypto.verify(null, data, key, Buffer.from(sig, 'base64'));
    return okv ? { status: 'ok', error: '' } : { status: 'bad', error: '签名与目录内容不匹配' };
  } catch (err) {
    return { status: 'bad', error: '验签异常：' + String((err && err.message) || err) };
  }
}

/**
 * verifyCatalogDoc(doc, opts) → { ok, reason, sig:{status,error}, badEntries:[{i,id}], checked }
 * 两道闸门的**合并入口**（供 cloud/index.js 的 sync 路径一次调用）：
 *   签名不过 → 直接失败（不再逐条算，省算力也避免「用未签名数据做结论」）
 *   签名过了 → 逐条真验；**任一不符即整批失败**（L5：fail-closed，不半信）
 */
function verifyCatalogDoc(doc, opts) {
  const o = opts || {};
  const out = { ok: false, reason: '', sig: { status: 'missing', error: '' }, badEntries: [], checked: 0 };
  const sig = verifyCatalogSignature(doc, o.pubKey);
  out.sig = sig;
  if (sig.status !== 'ok') {
    out.reason = (sig.status === 'missing')
      ? '目录缺少签名（云来源目录必须签名）'
      : ('签名校验失败：' + (sig.error || '签名不匹配'));
    return out;
  }
  const entries = Array.isArray(doc.entries) ? doc.entries : [];
  for (let i = 0; i < entries.length; i++) {
    const r = verifyEntryChecksum(entries[i]);
    if (r.status === 'skip') continue;
    out.checked++;
    if (r.status === 'fail') {
      const e = entries[i] || {};
      out.badEntries.push({ i: i, id: String(e.id == null ? ('#' + i) : e.id) });
    }
  }
  if (out.badEntries.length) {
    out.reason = '内容与声明不符（checksum 不匹配）：'
      + out.badEntries.slice(0, 3).map((b) => b.id).join('、')
      + (out.badEntries.length > 3 ? (' 等 ' + out.badEntries.length + ' 条') : '');
    return out;
  }
  out.ok = true;
  return out;
}

module.exports = {
  SIG_ALG, SIG_FIELD, SIG_PAYLOAD_V, CHECKSUM_PREFIX, PUBLIC_KEY,
  canonicalJson, sha256Hex, omitKey,
  entryDigest, verifyEntryChecksum,
  signaturePayload, verifyCatalogSignature, verifyCatalogDoc,
};
