'use strict';
/* ==================================================================
   v2.13 M2.1：工具注册表（tools/registry.js）
   依据 docs/v2.13/主进程方案（tool use 与 MCP）§4.1–4.5 / §7.1 / §8.2。

   单一真源：三类来源（内建 builtin / agent 白名单引用 / 外部 MCP）统一注册、
   统一命名、统一冲突裁决。命名空间与 wire 规则见 §4.2；冲突裁决 R1–R6 见 §4.3。

   硬约束（与 tools/glean-tools.js 同款）：
   - CommonJS；不得 require('electron')（保证可无头测试）
   - 零第三方依赖
   - 日志一律走可注入的 diag；绝不写 stdout（mcp-server.js 的 stdout 是协议通道）
   ================================================================== */

const MAX_WIRE = 64;                 // §4.2：OpenAI wire 名长度上限
const MAX_TOOLS_PER_REQUEST = 64;    // §4.3 R6：单次请求工具数上限
const DEFAULT_TIMEOUT_MS = 30000;    // §7.4：单次工具执行默认超时

// §7.1：风险级字面量写死为四个（不用 readonly 之类写法）
const SIDE_EFFECTS = ['read', 'write', 'network', 'danger'];
const SIDE_RANK = { read: 0, write: 1, network: 1, danger: 2 };
const SIDE_WORD = { read: '只读', write: '可能写盘', network: '会联网', danger: '危险操作' };
const VALID_WIRE_RE = /^[a-zA-Z0-9_-]{1,64}$/;

// 内建只读工具的中文展示名（§4.5 title：UI 展示名）
const BUILTIN_TITLES = {
  list_docs: '列出文档',
  search_notes: '搜索笔记',
  read_note: '读取笔记',
  recent_notes: '最近修改',
  list_diary: '列出日记',
};

// v2.18 M5（V18-04）：内建只读工具的**用户向元数据**（summary = 用途一句话；examples = 示例问法）。
//   与 BUILTIN_TITLES（展示名）合并成「元数据卡」的数据面；catalog() 是**唯一**出口，
//   审批弹层 / AI 工具卡 / 元数据卡弹窗三处共用同一份（总表 §5 判据②「与审批弹层同源」）。
//   ★ 只放「给人看的声明」：不含 handler / 不含执行语义（handler 永不出 catalog）。
const BUILTIN_META = {
  list_docs: {
    summary: '列出当前文档库内的全部文档',
    examples: ['库里都有哪些文档？', '把最近的笔记列出来'],
  },
  search_notes: {
    summary: '按关键词在库内做全文检索',
    examples: ['搜一下「发行认证」相关的内容'],
  },
  read_note: {
    summary: '读取指定文档的正文内容',
    examples: ['把「周报-10月.md」的内容读出来'],
  },
  recent_notes: {
    summary: '列出最近修改过的文档',
    examples: ['我最近改过哪些文档？'],
  },
  list_diary: {
    summary: '列出日记目录下的条目',
    examples: ['这个月写了哪些日记？'],
  },
};
// 内建工具的实现版本（随 tools/glean-tools.js 的能力面走；联网工具在 ai/index.js 侧另标）
const BUILTIN_VERSION = '1.0.0';

// v2.19 A 批 A · ⑦：内建 5 只读工具的**参数契约（显式补声明）**。
//   ★ 为什么不直接复用 inputSchema：list_docs / list_diary 的 inputSchema 带
//     `additionalProperties:false` 且 properties 为空 —— 直接用作 paramsSchema 会让
//     历史调用里出现过的无害额外字段（如 {"limit":3}）从「放行」变为「拒绝」，
//     破坏「既有工具行为不变」的向后兼容契约（_check_v213_loop.js 组 2 就是这类调用）。
//   故此处按**显式声明**给出经度适中的契约：无参工具只声明 type=object（不锁 additionalProperties）；
//   有参工具声明 required + properties；额外字段一律放行（不写 additionalProperties:false）。
const BUILTIN_PARAMS = {
  list_docs: { type: 'object' },
  list_diary: { type: 'object' },
  search_notes: { type: 'object', properties: { query: { type: 'string' }, fulltext: { type: 'boolean' } }, required: ['query'] },
  read_note: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
  recent_notes: { type: 'object', properties: { limit: { type: 'number' } } },
};

/** §4.2 命名空间：'.' → '__'，其余非法字符 → '_' */
function sanitize(str) {
  return String(str).replace(/\./g, '__').replace(/[^a-zA-Z0-9_-]/g, '_');
}

function serverKey(serverId) {
  return String(serverId == null ? '' : serverId).toLowerCase();
}

/**
 * createToolRegistry(opts?)
 *   opts.diag        : (msg) => void，日志出口（默认 no-op）
 *   opts.gate        : 默认授权闸门（可选；亦可每次 execute 时经 ctx.gate 注入）
 *   opts.gleanTools  : tools/glean-tools.js 的实例；提供时自动注册内建 5 只读工具
 */
function createToolRegistry(opts) {
  opts = opts || {};
  const diag = (typeof opts.diag === 'function') ? opts.diag : function () {};

  /** id -> 工具定义（注册表的单一真源） */
  const byId = new Map();
  /** wire -> id 的精确反查表（§4.2：反解只走此表，不做字符串反解析） */
  const byWire = new Map();
  /** serverKey -> 规范 serverId（§4.3 R2：大小写不敏感的唯一性） */
  const servers = new Map();
  /** serverKey -> 冻结后的 server 命名段（§4.2：长度守护，冻结截断值） */
  const serverSeg = new Map();
  /** 冲突记录（§4.3：R4/R5 显式记录，供 server 卡片标红） */
  let conflicts = [];

  // ---------------- 命名空间 / wire ----------------

  /** §4.2 长度守护：serverId 过长时截断并冻结（不允许每次下发算出不同结果） */
  function segmentFor(serverId, toolSeg) {
    const key = serverKey(serverId);
    if (serverSeg.has(key)) return serverSeg.get(key);
    let seg = sanitize(serverId);
    const avail = MAX_WIRE - ('mcp__'.length + '__'.length + toolSeg.length);
    if (seg.length > avail) {
      const cut = seg.slice(0, Math.max(1, avail));
      diag('[registry] serverId 过长，截断为 ' + cut + '（原始：' + serverId + '）');
      seg = cut;
    }
    serverSeg.set(key, seg);
    return seg;
  }

  /** id 的「理想派生 wire」（不冻结命名段、不做截断）——仅用于「显式 wire 是否与派生值一致」的留痕比对 */
  function derivedWireOf(id, serverId) {
    if (serverId != null) {
      const prefix = 'mcp.' + serverId + '.';
      const rest = (String(id).indexOf(prefix) === 0)
        ? String(id).slice(prefix.length)
        : String(id).split('.').slice(2).join('.');
      return 'mcp__' + sanitize(serverId) + '__' + sanitize(rest);
    }
    return sanitize(id);
  }

  /** 由内部 id 计算下发 wire（内置 / 显式 wire 之外的通用路径） */
  function computeWire(id, serverId) {
    if (serverId != null) {
      // id 形如 mcp.<serverId>.<tool…>；命名段取 serverId，工具段取其余（工具名可含 '.'）
      const prefix = 'mcp.' + serverId + '.';
      const rest = (String(id).indexOf(prefix) === 0)
        ? String(id).slice(prefix.length)
        : String(id).split('.').slice(2).join('.');
      const toolSeg = sanitize(rest);
      const seg = segmentFor(serverId, toolSeg);
      let w = 'mcp__' + seg + '__' + toolSeg;
      if (w.length > MAX_WIRE) {
        const budget = MAX_WIRE - ('mcp__'.length + seg.length + '__'.length);
        if (budget < 1) return null;
        w = 'mcp__' + seg + '__' + toolSeg.slice(0, budget);
        diag('[registry] wire 超长，工具段截断为：' + w);
      }
      return w;
    }
    const w = sanitize(id);
    return (w.length <= MAX_WIRE) ? w : null;
  }

  // ---------------- §7.1 副作用分级 ----------------

  /** 分级来源：优先 MCP annotations（destructive > readOnly）→ 缺失保守判 'write'（不猜 read） */
  function deriveSideEffect(def) {
    const ann = (def.annotations && typeof def.annotations === 'object') ? def.annotations : {};
    if (def.source === 'mcp') {
      let base = 'write'; // 保守兜底：无 annotations / 无提示一律 write
      if (ann.destructiveHint === true) base = 'danger';
      else if (ann.readOnlyHint === true) base = 'read';
      // 显式声明只允许「上调」，不允许把 destructive/write 降成 read
      if (SIDE_EFFECTS.indexOf(def.sideEffect) >= 0 && SIDE_RANK[def.sideEffect] > SIDE_RANK[base]) {
        base = def.sideEffect;
      }
      return base;
    }
    // 内建等：用显式声明，缺省保守 write
    return (SIDE_EFFECTS.indexOf(def.sideEffect) >= 0) ? def.sideEffect : 'write';
  }

  // ---------------- 注册 / 注销 ----------------

  function reject(code, error) {
    diag('[registry] 注册被拒（' + code + '）：' + error);
    return { ok: false, code: code, error: error };
  }

  /**
   * register(def) -> { ok:true, id, wire } | { ok:false, code, error }
   * code ∈ R1/R2/R3/R4/R5/invalid/invalid-wire
   */
  function register(def) {
    if (!def || typeof def !== 'object') return reject('invalid', '工具定义为空');
    if (typeof def.id !== 'string' || !def.id) return reject('invalid', '缺少 id');
    if (typeof def.handler !== 'function') return reject('invalid', '缺少 handler 函数：' + def.id);
    if (def.source !== 'builtin' && def.source !== 'mcp') {
      return reject('invalid', 'source 必须是 builtin 或 mcp：' + def.id);
    }

    // §4.3 R1：glean 为保留命名空间，外部 serverId 不得为 glean（大小写不敏感）
    if (def.source === 'mcp') {
      if (typeof def.serverId !== 'string' || !def.serverId) {
        return reject('invalid', 'mcp 工具缺少 serverId：' + def.id);
      }
      if (serverKey(def.serverId) === 'glean') {
        return reject('R1', 'serverId 不得为保留命名空间 glean');
      }
      // §4.3 R2：serverId 全局唯一（大小写不敏感）
      const key = serverKey(def.serverId);
      const canon = servers.get(key);
      if (canon === undefined) servers.set(key, def.serverId);
      else if (canon !== def.serverId) {
        return reject('R2', 'serverId 重名（大小写不敏感）：已存在 ' + canon);
      }
    }

    // §4.3 R3：同一 id（同 server 内工具名）重复 → 后者丢弃 + 日志
    if (byId.has(def.id)) {
      return reject('R3', '重复工具（后者丢弃）：' + def.id);
    }

    // wire：缺省由 id 计算；显式提供时以其为准（§4.5 的 def schema 本身就含 wire 字段）。
    // 显式覆盖若与 id 派生值不一致，必须在 diag 留痕——否则「wire 与内部 id 对不上」会变成
    // 查不出来的隐形映射漂移（违反 §4.3 原则：模型看到的工具名必须与内部真源一致）。
    let wire;
    if (typeof def.wire === 'string' && def.wire) {
      wire = def.wire;
      const derived = derivedWireOf(def.id, def.serverId);
      if (derived !== wire) {
        diag('[registry] 显式 wire 与 id 派生值不一致：id=' + def.id
          + '，显式 wire=' + wire + '，派生=' + derived + '（模型所见名与内部 id 映射将不一致）');
      }
    } else {
      wire = computeWire(def.id, def.serverId);
    }
    if (!wire || !VALID_WIRE_RE.test(wire)) {
      return reject('invalid-wire', 'wire 名不合法（须 ^[a-zA-Z0-9_-]{1,64}$）：' + String(wire));
    }

    // §4.3 R4/R5：wire 冲突（sanitize 后撞名）——一律显式报错，绝不自动改名
    const existingId = byWire.get(wire);
    const existing = existingId ? byId.get(existingId) : null;
    if (existing) {
      if (existing.source === 'builtin' && def.source !== 'builtin') {
        // R5：内置优先保留，外部工具标记冲突并禁用
        // 防御性规则：在 id 派生命名空间（glean__ / mcp__ 前缀先天隔离）下不可达，
        // 仅当显式 wire 或 sanitize 规则变更时才触发。保留它守三种真实情形：
        // ① sanitize 规则将来被改；② 出现非命名空间来源（内建直注册/插件）；③ 显式 wire 覆盖。
        conflicts.push({
          serverId: def.serverId || null, id: def.id, wire: wire, rule: 'R5',
          reason: '外部工具与内置工具 ' + existing.id + ' 撞名，内置优先保留', conflictWith: existing.id,
        });
        return reject('R5', '与内置工具 ' + existing.id + ' wire 撞名：' + wire);
      }
      // R4：拒绝该工具 + 标记冲突；注册表里的名字不被偷偷改掉
      conflicts.push({
        serverId: def.serverId || null, id: def.id, wire: wire, rule: 'R4',
        reason: 'wire 名冲突：已存在 ' + existing.id, conflictWith: existing.id,
      });
      return reject('R4', 'wire 名冲突：' + wire + ' 已被 ' + existing.id + ' 占用');
    }

    const stored = {
      id: def.id,
      wire: wire,
      title: def.title || def.id,
      // v2.18 M5（V18-04）：displayName = 面向用户的展示名；缺省回退 title → id（绝不空）
      displayName: (typeof def.displayName === 'string' && def.displayName)
        ? def.displayName : (def.title || def.id),
      summary: (typeof def.summary === 'string') ? def.summary : '',
      examples: Array.isArray(def.examples) ? def.examples.slice() : [],
      version: (typeof def.version === 'string' && def.version) ? def.version : '',
      origin: (typeof def.origin === 'string' && def.origin)
        ? def.origin
        : ((def.source === 'mcp') ? ('mcp:' + (def.serverId == null ? '' : def.serverId)) : 'builtin'),
      description: (typeof def.description === 'string') ? def.description : '',
      inputSchema: (def.inputSchema && typeof def.inputSchema === 'object')
        ? def.inputSchema : { type: 'object', properties: {} },
      // v2.19 A 批 A · ⑦：可选参数契约（**加法**，不破坏既有注册）。
      //   ★ 必须显式传入才生效（**不回落 inputSchema**）：回落会让所有既有工具
      //     突然变严格（如 list_docs 的 additionalProperties:false 会拒掉历史调用里的
      //     额外字段），破坏「缺省时行为与改前逐字节一致」的向后兼容契约。
      //   缺省 → null → validateArgs 直接放行。新增工具按约定显式声明 paramsSchema。
      paramsSchema: (def.paramsSchema && typeof def.paramsSchema === 'object')
        ? def.paramsSchema : null,
      source: def.source,
      serverId: (def.serverId === undefined) ? null : def.serverId,
      sideEffect: deriveSideEffect(def),
      annotations: (def.annotations && typeof def.annotations === 'object') ? def.annotations : null,
      timeoutMs: (typeof def.timeoutMs === 'number' && def.timeoutMs > 0) ? def.timeoutMs : DEFAULT_TIMEOUT_MS,
      handler: def.handler,
      enabled: def.enabled !== false,
    };
    byId.set(stored.id, stored);
    byWire.set(stored.wire, stored.id);
    return { ok: true, id: stored.id, wire: stored.wire };
  }

  /** 卸载某 server 的全部工具，并释放其 serverId / 命名段冻结值 */
  function unregisterByServer(serverId) {
    const key = serverKey(serverId);
    let n = 0;
    for (const [id, t] of Array.from(byId)) {
      if (t.serverId != null && serverKey(t.serverId) === key) {
        byId.delete(id); byWire.delete(t.wire); n++;
      }
    }
    servers.delete(key);
    serverSeg.delete(key);
    conflicts = conflicts.filter((c) => !(c.serverId != null && serverKey(c.serverId) === key));
    return n;
  }

  // ---------------- 查询 ----------------

  function get(id) { return byId.get(id) || null; }
  /** §4.2：反解只走精确查表（瞎编 wire 必落空，不做字符串反解析） */
  function findByWire(wire) {
    const id = byWire.get(wire);
    return id ? (byId.get(id) || null) : null;
  }
  function list() { return Array.from(byId.values()); }
  /** §9：ai:tools:catalog 的工具行（供前端展示工具集） */
  function catalog() {
    return list().map((t) => ({
      id: t.id, wire: t.wire, title: t.title, source: t.source,
      sideEffect: t.sideEffect, enabled: t.enabled,
      // v2.18 M5（V18-04）：用户向元数据（唯一出口；经 ai:tools:catalog 下发渲染层）
      displayName: t.displayName, summary: t.summary, examples: t.examples,
      version: t.version, origin: t.origin,
    }));
  }
  function getConflicts() { return conflicts.slice(); }
  function serverConflicts(serverId) {
    const key = serverKey(serverId);
    return conflicts.filter((c) => c.serverId != null && serverKey(c.serverId) === key);
  }

  // ---------------- agent 白名单 / 缺省语义 ----------------

  /**
   * 选择工具集：展开精确 id 与命名空间通配（namespace.*）。
   * 缺省（无 spec）→ 仅内建只读集（安全默认，绝不放任何 mcp.*）。
   * 非法项丢弃，errors 供 UI 提示（toolSpecError）。
   * category：0=内建 / 1=agent 白名单精确引用 / 2=MCP（通配/兜底）；R6 按此优先级截断。
   */
  function select(spec) {
    const errors = [];
    const chosen = new Map(); // id -> { def, category, explicit }
    const all = list().filter((t) => t.enabled);

    function add(def, explicit) {
      const cat = def.source === 'builtin' ? 0 : (explicit ? 1 : 2);
      const prev = chosen.get(def.id);
      if (!prev) chosen.set(def.id, { def: def, category: cat, explicit: !!explicit });
      else {
        prev.explicit = prev.explicit || !!explicit;
        prev.category = Math.min(prev.category, cat);
      }
    }

    function addDefaultBuiltins() {
      for (const t of all) {
        if (t.source === 'builtin' && t.sideEffect === 'read') add(t, false);
      }
    }

    if (spec == null || (Array.isArray(spec) && spec.length === 0)) {
      addDefaultBuiltins();
    } else if (!Array.isArray(spec)) {
      errors.push({ item: String(spec), reason: 'spec 必须是数组' });
      addDefaultBuiltins();
    } else {
      for (const raw of spec) {
        if (typeof raw !== 'string' || !raw.trim()) {
          errors.push({ item: String(raw), reason: '非法项（非字符串或为空）' });
          continue;
        }
        const item = raw.trim();
        if (item.endsWith('.*')) {
          const prefix = item.slice(0, -1); // 'mcp.filesystem.'
          const matched = all.filter((t) => t.id.indexOf(prefix) === 0);
          if (!matched.length) errors.push({ item: item, reason: '通配未匹配到任何已注册工具' });
          for (const t of matched) add(t, false);
        } else {
          const t = all.find((x) => x.id === item);
          if (!t) { errors.push({ item: item, reason: '未找到该工具 id' }); continue; }
          add(t, true);
        }
      }
    }

    // R6：按「内建 → agent 白名单 → MCP」优先级截断（稳定排序）
    const sorted = Array.from(chosen.values()).sort((a, b) => a.category - b.category);
    let kept = sorted;
    const truncated = [];
    if (sorted.length > MAX_TOOLS_PER_REQUEST) {
      kept = sorted.slice(0, MAX_TOOLS_PER_REQUEST);
      for (const x of sorted.slice(MAX_TOOLS_PER_REQUEST)) truncated.push(x.def.id);
    }
    return { tools: kept.map((x) => x.def), errors: errors, truncated: truncated };
  }

  function resolveAllowSpec(spec) { return select(spec).tools; }
  function resolveAllowSpecReport(spec) { return select(spec); }

  // ---------------- §4.4 描述前缀（不改原始 description） ----------------

  function prefixOf(def) {
    if (def.source === 'mcp') return '【MCP:' + def.serverId + '·' + SIDE_WORD[def.sideEffect] + '】';
    return '【Glean·' + SIDE_WORD[def.sideEffect] + '】';
  }

  /** toWireTools(allowSpec) -> [{type:'function', function:{name, description, parameters}}] */
  function toWireTools(allowSpec) {
    const sel = select(allowSpec);
    return sel.tools.map((t) => ({
      type: 'function',
      function: {
        name: t.wire,
        description: prefixOf(t) + t.description, // 拼在前缀上，绝不改写原 description
        parameters: t.inputSchema,
      },
    }));
  }

  // ---------------- execute（本步：反查 + 超时 + 规范化；不实现审批） ----------------

  function defaultGate(tool) {
    // 默认「只读放行」：非只读一律拒绝，等 M2.3 注入真实审批
    if (tool.sideEffect === 'read') return { allow: true };
    return { allow: false, reason: '该工具（' + tool.sideEffect + '）需用户审批，审批链路归 M2.3：' + tool.id };
  }

  function withTimeout(promise, ms, tool) {
    let timer = null;
    const timeout = new Promise((_resolve, reject) => {
      timer = setTimeout(() => {
        const e = new Error('工具执行超时（' + ms + 'ms）：' + tool.wire);
        e.__timeout = true;
        reject(e);
      }, ms);
    });
    // 结算即清定时器：超时正常触发、执行结束不留悬挂定时器（进程可自然退出）
    return Promise.race([promise, timeout]).then(
      (v) => { if (timer) clearTimeout(timer); return v; },
      (e) => { if (timer) clearTimeout(timer); throw e; }
    );
  }

  function normalizeResult(res) {
    if (res == null) return { content: [{ type: 'text', text: '' }], summary: null };
    if (typeof res === 'string') return { content: [{ type: 'text', text: res }], summary: null };
    const content = (res.content !== undefined)
      ? res.content
      : [{ type: 'text', text: String(res.text == null ? '' : res.text) }];
    const out = { content: content, summary: (res.summary === undefined ? null : res.summary) };
    if (res.extra !== undefined) out.extra = res.extra;
    return out;
  }

  /** 解析 OpenAI 风格 tool_call：{function:{name,arguments}} 或 {name,arguments|args} */
  function parseCall(call) {
    if (!call || typeof call !== 'object') return null;
    let name; let raw;
    if (call.function && typeof call.function === 'object') {
      name = call.function.name; raw = call.function.arguments;
    } else {
      name = call.name; raw = (call.arguments !== undefined ? call.arguments : call.args);
    }
    if (typeof name !== 'string' || !name) return { name: null };
    let args = {};
    if (raw == null || raw === '') args = {};
    else if (typeof raw === 'string') { try { args = JSON.parse(raw); } catch { return { name: name, badArgs: true }; } }
    else if (typeof raw === 'object') args = raw;
    else return { name: name, badArgs: true };
    return { name: name, args: args };
  }

  // ==================================================================
  /* v2.19_A_VALIDATE_BEGIN */
  // v2.19 A 批 A · ⑦ 工具参数 schema 校验（最小子集，自研，零第三方依赖）
  //   支持：type（含联合数组 ["string","null"]）/ required / properties / enum /
  //         additionalProperties:false。
  //   语义：**校验失败 = 拒绝执行**，由 execute 转成既有错误返回体（error 字段），
  //         绝不进 handler，也不复用 denied（denied 语义专属审批拒绝）。
  //   向后兼容：tool.paramsSchema 缺省 → 直接放行（行为与改前逐字节一致）。

  /** 判定一个字面量是否匹配单一 JSON Schema 类型名 */
  function matchesType(v, t) {
    switch (t) {
      case 'string': return typeof v === 'string';
      case 'number': return typeof v === 'number' && Number.isFinite(v);
      case 'integer': return typeof v === 'number' && Number.isInteger(v);
      case 'boolean': return typeof v === 'boolean';
      case 'null': return v === null;
      case 'array': return Array.isArray(v);
      case 'object': return (v !== null && typeof v === 'object' && !Array.isArray(v));
      default: return true; // 未知类型名不拦（前向兼容）
    }
  }

  /**
   * v2.19 出包前修（⑦ 校验误伤 v2.18 行为回归）：**先归一再校验**。
   *   v2.18 无 schema 校验，handler 自己 Number()/Boolean() 兜底 → 形如 {"limit":"5"} 能跑；
   *   v2.19 A 批 A 引入严格 typeof 校验后 "5" 被拒 = 行为回归。
   *   修法：**仅在 schema 声明类型为 number/integer/boolean 时**把对应形态的字符串归一为原值，
   *   然后对**归一后的值**做严格校验，并把归一后的 args 交给 gate/handler。
   *   ★ 只放宽「数值/布尔形态的字符串」；string 类型保持严格（{"path":123} 继续拒）。
   *   ★ 归一放在校验**之前**（而非放宽 matchesType）——否则 "5" 会绕过 enum 等在原值上的判断；
   *     归一后 enum 在真实值上判，语义正确。
   */
  function coerceScalar(v, schema) {
    const t = (schema && schema.type);
    const types = (t === undefined) ? [] : (Array.isArray(t) ? t : [t]);
    if (types.indexOf('number') >= 0 || types.indexOf('integer') >= 0) {
      if (typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v))) return Number(v);
    }
    if (types.indexOf('boolean') >= 0) {
      if (v === 'true') return true;
      if (v === 'false') return false;
    }
    return v;
  }
  /** 按 schema 递归归一（object 分支返回**新对象**，不改调用方入参）；无 properties 的 object 分支原样返回 */
  function coerceNode(v, schema) {
    if (!schema || typeof schema !== 'object') return v;
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const props = (schema.properties && typeof schema.properties === 'object') ? schema.properties : null;
      if (!props) return v;
      const out = Object.assign({}, v);
      for (const key of Object.keys(out)) {
        if (Object.prototype.hasOwnProperty.call(props, key)) out[key] = coerceNode(out[key], props[key]);
      }
      return out;
    }
    return coerceScalar(v, schema);
  }
  /** coerceArgs(tool, args) -> 归一后的 args（缺省 paramsSchema 时原样返回，行为与改前逐字节一致） */
  function coerceArgs(tool, args) {
    if (!tool || !tool.paramsSchema || typeof tool.paramsSchema !== 'object') return args;
    if (args === null || typeof args !== 'object' || Array.isArray(args)) return args;
    return coerceNode(args, tool.paramsSchema);
  }

  /** 递归校验；返回错误说明字符串，或 null 表示通过 */
  function validateNode(v, schema, path) {
    if (!schema || typeof schema !== 'object') return null;
    const p = path || '(root)';
    // type（单值或联合数组）
    if (schema.type !== undefined) {
      const types = Array.isArray(schema.type) ? schema.type : [schema.type];
      if (!types.some((t) => matchesType(v, t))) {
        return p + ' 类型不符（期望 ' + types.join('|') + '）';
      }
    }
    // enum
    if (Array.isArray(schema.enum) && schema.enum.indexOf(v) < 0) {
      return p + ' 取值不在允许集合内';
    }
    // object 分支
    if (v !== null && typeof v === 'object' && !Array.isArray(v)) {
      const props = (schema.properties && typeof schema.properties === 'object') ? schema.properties : null;
      if (Array.isArray(schema.required)) {
        for (const key of schema.required) {
          if (!Object.prototype.hasOwnProperty.call(v, key)) return p + ' 缺少必填字段 ' + key;
        }
      }
      if (props) {
        for (const key of Object.keys(v)) {
          if (!Object.prototype.hasOwnProperty.call(props, key)) {
            if (schema.additionalProperties === false) return p + ' 含多余字段 ' + key;
            continue;
          }
          const sub = validateNode(v[key], props[key], p + '.' + key);
          if (sub) return sub;
        }
      } else if (schema.additionalProperties === false && Object.keys(v).length) {
        return p + ' 声明为无参但收到字段';
      }
    }
    return null;
  }

  /**
   * validateArgs(tool, args) -> null（通过）| string（失败原因）
   *   缺省 paramsSchema → 返回 null（放行，保持改前行为）。
   */
  function validateArgs(tool, args) {
    if (!tool || !tool.paramsSchema || typeof tool.paramsSchema !== 'object') return null;
    const err = validateNode(args, tool.paramsSchema, '(root)');
    return err ? ('工具参数不合法：' + err) : null;
  }
  /* v2.19_A_VALIDATE_END */
  // ==================================================================

  /**
   * async execute(call, ctx) -> { ok, content, summary, error, denied?, ms }
   *   ctx.gate(tool, args, ctx) -> boolean | { allow, reason }（可 async）
   *   默认 gate = 只读放行；denied 字段现在就定义好，M2.3 注入真审批无需改接口。
   */
  async function execute(call, ctx) {
    ctx = ctx || {};
    const started = Date.now();
    const parsed = parseCall(call);
    if (!parsed || !parsed.name) {
      return { ok: false, error: '无效的工具调用（缺少 name）', denied: false, ms: Date.now() - started };
    }
    if (parsed.badArgs) {
      return { ok: false, error: '工具参数不是合法 JSON：' + parsed.name, denied: false, ms: Date.now() - started };
    }
    const tool = findByWire(parsed.name);
    if (!tool) {
      return { ok: false, error: '未知工具（wire 未注册）：' + parsed.name, denied: false, ms: Date.now() - started };
    }
    if (!tool.enabled) {
      return { ok: false, error: '工具已禁用：' + tool.id, denied: false, ms: Date.now() - started };
    }

    // v2.19 A 批 A · ⑦：参数 schema 校验（在审批闸门**之前**）——参数不合法直接拒绝执行，
    //   不进 handler、不弹审批（对无效请求不浪费用户一次审批交互）。
    //   缺省 paramsSchema → validateArgs 返回 null（放行，行为与改前一致）。
    // v2.19 出包前修：先归一再校验 —— 兼容 v2.18「handler 自兜底」宽入（{"limit":"5"} 归一为 5），
    //   对归一**后**的值严格校验；归一后的 args 一路交给 gate 与 handler。
    parsed.args = coerceArgs(tool, parsed.args);
    const argErr = validateArgs(tool, parsed.args);
    if (argErr) {
      return { ok: false, error: argErr, denied: false, ms: Date.now() - started };
    }

    const gate = (typeof ctx.gate === 'function') ? ctx.gate : defaultGate;
    let decision;
    try {
      decision = await gate(tool, parsed.args, ctx);
    } catch (err) {
      return { ok: false, denied: true, error: '授权判定失败：' + err.message, ms: Date.now() - started };
    }
    const allowed = decision === true || (decision && decision.allow === true);
    if (!allowed) {
      const reason = (decision && decision.reason) || '未获授权';
      return { ok: false, denied: true, error: reason, ms: Date.now() - started };
    }

    try {
      const running = Promise.resolve().then(() => tool.handler(parsed.args, ctx));
      const res = await withTimeout(running, tool.timeoutMs, tool);
      return Object.assign({ ok: true, ms: Date.now() - started }, normalizeResult(res));
    } catch (err) {
      const msg = (err && err.__timeout) ? err.message : ('工具执行失败：' + (err && err.message));
      return { ok: false, error: msg, denied: false, ms: Date.now() - started };
    }
  }

  // ---------------- 内建 5 只读工具接入（§8.2） ----------------

  function registerBuiltins(gleanTools) {
    if (!gleanTools || typeof gleanTools.toolDefs !== 'function' || typeof gleanTools.callTool !== 'function') {
      diag('[registry] registerBuiltins：gleanTools 不可用，跳过内建接入');
      return 0;
    }
    // ① 只接 5 只读工具；② append_diary 是唯一 write 入口，需审批链路 → 归 M2.3，本步明确不注册。
    const READONLY = ['list_docs', 'search_notes', 'read_note', 'recent_notes', 'list_diary'];
    let n = 0;
    for (const d of gleanTools.toolDefs()) {
      if (READONLY.indexOf(d.name) < 0) continue; // append_diary（write）留给 M2.3
      const meta = BUILTIN_META[d.name] || {};
      const r = register({
        id: 'glean.' + d.name,
        title: BUILTIN_TITLES[d.name] || d.name,
        // v2.18 M5（V18-04）：元数据随注册一并进入 stored
        displayName: BUILTIN_TITLES[d.name] || d.name,
        summary: meta.summary || '',
        examples: Array.isArray(meta.examples) ? meta.examples : [],
        version: BUILTIN_VERSION,
        origin: 'builtin',
        description: d.description,
        inputSchema: d.inputSchema,
        // v2.19 A 批 A · ⑦：显式补声明参数契约（见 BUILTIN_PARAMS 的说明：经度适中，不锁额外字段）
        paramsSchema: BUILTIN_PARAMS[d.name] || { type: 'object' },
        source: 'builtin',
        serverId: null,
        sideEffect: 'read',
        timeoutMs: DEFAULT_TIMEOUT_MS,
        handler: async (args) => {
          const out = gleanTools.callTool(d.name, args || {});
          if (out == null) return { content: [{ type: 'text', text: '工具未实现：' + d.name }] };
          return { content: out.content };
        },
      });
      if (r.ok) n++;
    }
    return n;
  }

  if (opts.gleanTools) registerBuiltins(opts.gleanTools);

  return {
    register: register,
    unregisterByServer: unregisterByServer,
    registerBuiltins: registerBuiltins,
    toWireTools: toWireTools,
    resolveAllowSpec: resolveAllowSpec,
    resolveAllowSpecReport: resolveAllowSpecReport,
    findByWire: findByWire,
    get: get,
    list: list,
    catalog: catalog,
    conflicts: getConflicts,
    serverConflicts: serverConflicts,
    execute: execute,
    MAX_TOOLS_PER_REQUEST: MAX_TOOLS_PER_REQUEST,
    MAX_WIRE: MAX_WIRE,
  };
}

module.exports = {
  createToolRegistry: createToolRegistry,
  MAX_TOOLS_PER_REQUEST: MAX_TOOLS_PER_REQUEST,
  MAX_WIRE: MAX_WIRE,
  SIDE_EFFECTS: SIDE_EFFECTS,
};
