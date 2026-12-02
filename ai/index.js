'use strict';
// ai/index.js —— v2.7 R2 编辑器 AI（OpenAI 兼容自定义接入）
//
// 拍板口径（docs/v2/17 §六）：baseURL + ApiKey + 模型名 三件套，通吃 OpenAI / DeepSeek /
// Kimi / 本地 Ollama 等一切 OpenAI 兼容端点；请求走主进程代理，渲染层不带 key。
//
// 红线（与 sync/vault.js 同源）：
//   - ApiKey 只进主进程内存，加密落盘（safeStorage / Windows DPAPI），明文绝不回传渲染层
//   - isEncryptionAvailable() 为 false → 拒存（1006），绝不降级明文
//   - 解密失败（换机 / 重装 / 手拷配置）→ 清 key 节（1006），引导重新填写
//   - 渲染层只拿 keyTail（后 4 位）与 hasKey，用于「已配置」展示
//
// 错误码分段（本模块 1xxx 配置域 / 2xxx 网络域）：
//   1001 配置缺失 · 1006 加密不可用或解密失败 · 1007 已中止 ·
//   2001 网络/连接失败 · 2002 服务端返回非 2xx

const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process'); // v2.13 M1.4：自检以子进程拉起被测 MCP server
// v2.13 M1.2：MCP 工具真源（工具集 6 项；toolDefs() 为纯函数，不依赖 settings/electron）
const { createGleanTools } = require('../tools/glean-tools');
// v2.17：联网工具（热搜 / 抓网页）。主进程执行、渲染层零网络权限的边界不变；
//   sideEffect='network' → 审批闸门**必须**放行（用户逐次/会话/长期授权），绝不静默联网。
const { createNetTools } = require('../tools/net-tools');
// v2.13 M2.2：工具注册表（单一真源，M2.1 交付；命名空间/冲突裁决/execute 超时）
const { createToolRegistry } = require('../tools/registry');
// v2.19 A 批 A · ③：上下文压缩（纯函数模块，轮原子性；见 ai/compact.js 头注）
const { compactMessages } = require('./compact');
// v2.19 A 批 B · ⑤：Trajectory 事件流（纯函数 + jsonl 落盘；见 ai/trace.js 头注）
const { traceFilePath, appendEvent, readEvents, statsOf, exportText, querySessions: traceQuery } = require('./trace');
// v2.19 A 批 B · ④：会话持久化与格式版本化（纯函数 + fs 读写；见 ai/session.js 头注）
const {
  SESSION_FORMAT_VERSION, readStore: sessReadStore, writeStore: sessWriteStore,
  mergeSessions: sessMerge, deleteSession: sessDelete, migrateLegacy: sessMigrateLegacy,
  clearStore: sessClearStore, normalizeSession: sessNormalize,
  statsOfSessions, titleSourceText, fallbackTitle,
} = require('./session');

const CONFIG_FILE = 'ai-config.json';
const TRACE_DIR = 'ai-traces';           // ⑤ 事件流落盘目录（userDataDir 下）
const TRACE_MAX_BYTES = 2 * 1024 * 1024; // 单会话 jsonl 上限 2MB（超限停止追加，防无限增长）
const SESSION_FILE = 'ai-sessions.json'; // ④ 会话落盘文件（userDataDir 下）


// ---------- v2.15 M1：provider 预设表（纯常量 + 纯函数，不依赖 electron/settings，供门禁 new Function / require 直跑） ----------
// 语义：ollama 为**本地** OpenAI 兼容端点，keyRequired=false（免 key 直连，且请求不附带 Authorization 头）；
//       其余 provider 一律要求 key。默认 provider = 'custom'（与旧配置向后兼容：旧配置无 provider 字段 → custom）。
// modelHint 仅作渲染层输入框 placeholder 示例，主进程不据此发请求。
const PROVIDERS = [
  { id: 'openai', label: 'OpenAI', baseUrl: 'https://api.openai.com', keyRequired: true, modelHint: 'gpt-4o-mini' },
  { id: 'deepseek', label: 'DeepSeek', baseUrl: 'https://api.deepseek.com', keyRequired: true, modelHint: 'deepseek-chat' },
  { id: 'moonshot', label: 'Kimi（Moonshot）', baseUrl: 'https://api.moonshot.cn', keyRequired: true, modelHint: 'moonshot-v1-8k' },
  { id: 'ollama', label: 'Ollama（本地）', baseUrl: 'http://localhost:11434/v1', keyRequired: false, modelHint: 'qwen2.5:7b' },
  { id: 'custom', label: '自定义（OpenAI 兼容）', baseUrl: '', keyRequired: true, modelHint: 'deepseek-chat' },
];
const PROVIDER_IDS = PROVIDERS.map((p) => p.id);
const DEFAULT_PROVIDER = 'custom';
// 归一 provider id：未知/缺失 → 默认 custom（绝不因脏配置把模块打崩）
function normalizeProvider(id) {
  return PROVIDER_IDS.indexOf(id) >= 0 ? id : DEFAULT_PROVIDER;
}
// 该 provider 是否必须填 key：ollama → false，其余（含未知兜底）→ true
function keyRequiredOf(id) {
  const p = PROVIDERS.find((x) => x.id === normalizeProvider(id));
  return !!(p && p.keyRequired !== false);
}

// ---------- v2.13 M2.2：tool use 常量与纯函数（④ §3.1–3.5 / §7.4） ----------
const DEFAULT_MAX_TURNS = 8;         // §3.4
const HARD_MAX_TURNS = 24;           // §3.4 硬上限（防 front-matter 写大数打爆账单）
const LOOP_WALL_MS = 300000;         // §7.4 loop 墙钟 5min
const TOOL_RESULT_MAX_CHARS = 32768; // §3.5 单次工具结果上限

// ---------- v2.19 A 批 A · ⑯：请求级重试（只作用于 loop 路径，见契约 2） ----------
//   只对**可重试错误**重试：网络错误（fetch 抛错）/ 5xx。4xx 业务错误一律不重试
//   （含既有的 400 降级分支——那是降级不是重试，原样保留）。
//   重试计入 LOOP_WALL_MS 墙钟、尊重 ac.signal、不突破 maxTurns 语义（重试 ≠ 加轮）。
const DEFAULT_RETRY_MAX = 2;         // 默认最多额外重试 2 次（首次 + 2 = 最多 3 次尝试）
const HARD_RETRY_MAX = 5;            // 硬上限（防配置写大数把用户拖死）
const DEFAULT_RETRY_BACKOFF_MS = 500;// 退避基数（指数退避：base * 2^(n-1)）
const HARD_RETRY_BACKOFF_MS = 5000;  // 退避上限

/**
 * 数值归一（模块级纯函数，便于门禁 require 直测）：
 *   仅「有限 number」或「非空字符串字面量」才走 Number()；其余（undefined/null/''/true/
 *   对象/数组）一律落回 dflt。
 *   ★ 显式排除 null 与空串：历史坑 Number(null) === 0、Number('') === 0，
 *     若不排除会把「未结算」静默显示成 0（例：retryMax 被悄悄关成 0 = 禁用重试）。
 */
function normInt(v, dflt, lo, hi) {
  const isNumericLiteral = (typeof v === 'number' && Number.isFinite(v))
    || (typeof v === 'string' && v.trim() !== '');
  const n = isNumericLiteral ? Number(v) : NaN;
  if (!Number.isFinite(n)) return dflt;
  return Math.max(lo, Math.min(hi, Math.floor(n)));
}

// ---------- v2.19 A 批 A · ③：上下文预算（字符近似 token，不引 tokenizer） ----------
const LOOP_CTX_BUDGET_CHARS = 24000;    // loop 会话预算（字符近似）；超此值在最旧轮次上折叠
const LOOP_KEEP_RECENT_TURNS = 1;       // 永保最近 1 整轮原文（契约 1 C1-2）

// OpenAI 流式 tool_calls 分片：id/name 只在首片；arguments 是**字符串分片，必须拼接**（覆盖 = 必错）
function mergeToolCallDelta(acc, frag) {
  const i = (frag && frag.index) | 0;
  const slot = acc[i] || (acc[i] = { id: '', type: 'function', name: '', argsRaw: '' });
  if (frag && frag.id) slot.id = frag.id;
  if (frag && frag.type) slot.type = frag.type;
  const fn = (frag && frag.function) || {};
  if (fn.name) slot.name = fn.name;
  if (typeof fn.arguments === 'string') slot.argsRaw += fn.arguments; // 拼接，不覆盖
  return slot;
}
// 收尾：argsRaw → 对象；解析失败标记 __parseError（当工具错误回填，别让整轮崩）
function finalizeToolCalls(acc) {
  return Object.keys(acc)
    .map((k) => acc[k])
    .filter((s) => s.id && s.name)
    .map((s) => {
      if (!s.argsRaw) return { id: s.id, name: s.name, args: {} };
      try { return { id: s.id, name: s.name, args: JSON.parse(s.argsRaw) }; }
      catch { return { id: s.id, name: s.name, __parseError: s.argsRaw }; }
    });
}
// 工具结果文本化（④ §3.5）：execute().content 是 MCP 原生结构，文本化只在回填边界做
function textOf(content) {
  if (content == null) return '';
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content.map((seg) => ((seg && seg.type === 'text')
      ? String((seg.text == null ? '' : seg.text))
      : '[' + ((seg && seg.type) || 'unknown') + ' 内容已省略]')).join('\n');
  }
  return JSON.stringify(content, null, 2);
}
// 截断口径写死：先拼完整串，再 slice(0, 32768)，再追加尾注 → 最终长度可略超 32768（尾注不计预算）
function clampText(s) {
  const str = String(s == null ? '' : s);
  if (str.length <= TOOL_RESULT_MAX_CHARS) return str;
  return str.slice(0, TOOL_RESULT_MAX_CHARS) + '\n…[已截断]';
}

// ---------- v2.13 M2.3a：审批 / 脱敏常量（④ §7.2 / §7.7） ----------
const APPROVAL_TIMEOUT_MS = 120000;  // §7.2 / §7.4（裁定 K6：UI 倒计时同 120s）
const DECISIONS = ['once', 'session', 'always', 'deny']; // §7.2 四值写死（不允许第五值）
const DENY_CONTENT = '用户拒绝了该工具调用';                 // §7.2 逐字：拒绝也是正常回路
// §7.7：唯一敏感清单常量组（§7.8.3 审计复用同一处，不得再定义第二份）
const SENSITIVE_KEY_RE = /(token|secret|password|passwd|authorization|cookie|credential|apikey)|(^|[-_])key($|[-_])/i;
const REDACTED_VALUE = '***';
const REDACTED_FLAG = 'argsRedacted';
// §7.7 值形态兜底：键名不敏感但值含令牌前缀 → 同样脱敏
const SENSITIVE_VALUE_RE = /(Bearer\s|sk-|ghp_|xoxb-|xoxp-|AKIA|-----BEGIN)/;
const TOOL_DETAIL_MAX = 64;           // ai:tool:detail 在途原文条数上限
// §7.4 单次工具执行默认超时。与 tools/registry.js 的 DEFAULT_TIMEOUT_MS 同值 30000；
// 本地声明而非从 registry 取：M2.1 文件已冻结发布（68 条门禁），不为本地复用新增导出
const TOOL_TIMEOUT_MS = 30000;
// v2.17 联网工具：单跳 10s ×（最多 3 跳重定向）+ 两榜串行 → 留 20s 余量（仍低于 registry 默认 30s 的上限语义）
const NET_TOOL_TIMEOUT_MS = 20000;
// v2.18 M6（V18-05）云端目录同步：3 份目录 JSON 串行拉取（复用 net-tools 的 10s 单跳上限）
const CLOUD_SYNC_TIMEOUT_MS = 30000;

/**
 * §7.2 安全硬规则：danger 级禁 always / 禁 session → 强制回退 once（双保险，防前端被绕过）。
 * 供审批闸门与门禁共同使用（单一实现，杜绝两处漂移）。
 */
function effectiveDecision(sideEffect, decision) {
  if (sideEffect === 'danger' && (decision === 'always' || decision === 'session')) return 'once';
  return decision;
}

/**
 * §7.7 脱敏：只作用于「发给渲染层的 ai:tool 载荷」。
 * gate 判定与 registry.execute 必须拿原文（否则工具没法干活）。
 * 返回 { value, redacted }：value 为脱敏副本（不改原对象），redacted 表示是否发生过脱敏。
 */
function redactArgs(args) {
  let redacted = false;
  const walk = (v) => {
    if (Array.isArray(v)) return v.map(walk);
    if (v && typeof v === 'object') {
      const o = {};
      for (const k of Object.keys(v)) {
        const val = v[k];
        if (SENSITIVE_KEY_RE.test(k) || (typeof val === 'string' && SENSITIVE_VALUE_RE.test(val))) {
          o[k] = REDACTED_VALUE;
          redacted = true;
          continue;
        }
        o[k] = walk(val);
      }
      return o;
    }
    return v;
  };
  const value = (args && typeof args === 'object') ? walk(args) : args;
  return { value: value, redacted: redacted };
}

function createAi({ userDataDir, safeStorage, getWindow, diag, activeLib, safeJoin, dialog, settings, saveSettings, ensureMcpShim, mcpShimPath, approvalTimeoutMs, extraTools, cloudSync, cloudGrant }) {
  let cfg = null;
  const pending = new Map(); // reqId → AbortController

  // v2.10 块 C：引用注入上限（单文件 8K 字，主进程截断并带标记；总量 24K 由渲染层拼装时控制）
  const REF_FILE_MAX_CHARS = 8192;

  const log = (m) => { try { if (diag) diag('[ai] ' + m); } catch {} };

  function file() { return path.join(userDataDir(), CONFIG_FILE); }

  function load() {
    if (cfg) return cfg;
    cfg = { provider: DEFAULT_PROVIDER, baseUrl: '', model: '', keyEncrypted: '', keyAlgo: 'safeStorage', keyTail: '', savedAt: '' };
    try {
      const raw = JSON.parse(fs.readFileSync(file(), 'utf-8'));
      if (raw && typeof raw === 'object') cfg = Object.assign(cfg, raw);
    } catch { /* 无配置 = 首次使用，走默认空值 */ }
    // v2.19 A 批 A · ⑯：重试字段**显式缺省 + 类型归一**（契约 3）。
    //   老配置没有这两个键 → 读出来 undefined → 必须在此归一到有限数并钳制上下界，
    //   禁止把 undefined 传进循环（历史坑：Number(null) === 0 曾把「未结算」显示成 0）。
    cfg.retryMax = normInt(cfg.retryMax, DEFAULT_RETRY_MAX, 0, HARD_RETRY_MAX);
    cfg.retryBackoffMs = normInt(cfg.retryBackoffMs, DEFAULT_RETRY_BACKOFF_MS, 0, HARD_RETRY_BACKOFF_MS);
    // v2.19 A 批 B · ⑥：LLM 标题生成开关 —— **默认关**（开启 = 会额外消耗 token）。
    //   仅显式 true 才算开启；老配置 undefined / 非布尔一律 false。
    cfg.autoTitle = (cfg.autoTitle === true);
    // v3.84.0（若云老师 2026112801 #3「我要可以配置多个 ApiKey 和模型」）：多配置档——
    //   老配置无 profiles → 现有单配置原地升格为唯一档「默认」（含已加密 key，零迁移成本）；
    //   activeProfile 指向当前档。顶层 baseUrl/model/keyEncrypted 恒为「当前档的镜像」：
    //   ai:chat / ai:test / getKey 等全部既有消费方读顶层，一行不用改（镜像在每次写档时同步）。
    if (!Array.isArray(cfg.profiles)) {
      cfg.profiles = [{
        id: 'p1', name: '默认',
        provider: cfg.provider || DEFAULT_PROVIDER,
        baseUrl: cfg.baseUrl || '', model: cfg.model || '',
        keyEncrypted: cfg.keyEncrypted || '', keyAlgo: cfg.keyAlgo || 'safeStorage',
        keyTail: cfg.keyTail || '', savedAt: cfg.savedAt || '',
      }];
      cfg.activeProfile = 'p1';
    } else {
      // 脏数据防御：只留合法档（id 非空字符串、name 归一），空列表补一个空档
      cfg.profiles = cfg.profiles.filter((p) => p && typeof p === 'object' && typeof p.id === 'string' && p.id)
        .map((p) => ({
          id: p.id, name: (typeof p.name === 'string' && p.name.trim()) ? p.name.trim() : '未命名',
          provider: typeof p.provider === 'string' ? p.provider : DEFAULT_PROVIDER,
          baseUrl: typeof p.baseUrl === 'string' ? p.baseUrl : '',
          model: typeof p.model === 'string' ? p.model : '',
          keyEncrypted: typeof p.keyEncrypted === 'string' ? p.keyEncrypted : '',
          keyAlgo: typeof p.keyAlgo === 'string' ? p.keyAlgo : 'safeStorage',
          keyTail: typeof p.keyTail === 'string' ? p.keyTail : '',
          savedAt: typeof p.savedAt === 'string' ? p.savedAt : '',
        }));
      if (!cfg.profiles.length) {
        cfg.profiles = [{ id: 'p1', name: '默认', provider: DEFAULT_PROVIDER, baseUrl: '', model: '', keyEncrypted: '', keyAlgo: 'safeStorage', keyTail: '', savedAt: '' }];
      }
    }
    if (typeof cfg.activeProfile !== 'string' || !cfg.profiles.some((p) => p.id === cfg.activeProfile)) {
      cfg.activeProfile = cfg.profiles[0].id;
    }
    return cfg;
  }

  // v3.84.0：当前档镜像 → 顶层（ai:chat / ai:test / getKey 只读顶层，零改动承接多档）
  function mirrorActiveToTop(c) {
    const prof = c.profiles.find((p) => p.id === c.activeProfile) || c.profiles[0];
    c.activeProfile = prof.id;
    c.provider = prof.provider;
    c.baseUrl = prof.baseUrl;
    c.model = prof.model;
    c.keyEncrypted = prof.keyEncrypted;
    c.keyAlgo = prof.keyAlgo;
    c.keyTail = prof.keyTail;
    c.savedAt = prof.savedAt;
    return prof;
  }

  function save() {
    try {
      fs.mkdirSync(path.dirname(file()), { recursive: true });
      fs.writeFileSync(file(), JSON.stringify(cfg, null, 2), 'utf-8');
    } catch (err) {
      log('配置写入失败: ' + (err && err.message));
    }
  }

  // 回渲染层的安全视图：只有尾 4 位与「是否已配置」，没有任何可逆信息
  function publicCfg() {
    const c = load();
    const pid = normalizeProvider(c.provider);
    // v3.84.0：多档安全视图 —— 每档只回元数据与 keyTail，加密体绝不外传
    return {
      provider: pid,
      keyRequired: keyRequiredOf(pid),
      baseUrl: c.baseUrl || '',
      model: c.model || '',
      hasKey: !!c.keyEncrypted,
      keyTail: c.keyTail || '',
      retryMax: c.retryMax,
      retryBackoffMs: c.retryBackoffMs,
      autoTitle: c.autoTitle === true,
      activeProfile: c.activeProfile,
      // v3.84.0 R10/R11：个性化四字段随 publicCfg 出（纯文本，无敏感信息）
      aiName: c.aiName || '',
      aiUserName: c.aiUserName || '',
      aiPersona: c.aiPersona || '',
      aiInstructions: c.aiInstructions || '',
      profiles: c.profiles.map((p) => ({
        id: p.id, name: p.name, provider: p.provider,
        baseUrl: p.baseUrl, model: p.model,
        hasKey: !!p.keyEncrypted, keyTail: p.keyTail, savedAt: p.savedAt,
      })),
    };
  }

  function getKey() {
    const c = load();
    if (!c.keyEncrypted) return '';
    if (c.keyAlgo !== 'safeStorage') {
      c.keyEncrypted = ''; c.keyTail = ''; save();
      throw Object.assign(new Error('ApiKey 存储算法不受支持，请重新填写'), { code: 1006 });
    }
    try {
      const buf = safeStorage.decryptString(Buffer.from(c.keyEncrypted, 'base64'));
      const s = typeof buf === 'string' ? buf : buf.toString('utf-8');
      if (!s) throw new Error('解密结果为空');
      return s;
    } catch {
      c.keyEncrypted = ''; c.keyTail = ''; save();
      throw Object.assign(
        new Error('ApiKey 无法在本机解密（换机或重装系统后属正常现象），请重新填写'),
        { code: 1006 }
      );
    }
  }

  // baseURL 收敛：用户填 https://api.deepseek.com / .../v1 / 完整 endpoints 都能用
  function endpointOf(base) {
    const b = String(base || '').trim().replace(/\/+$/, '');
    if (!b) return '';
    if (/\/chat\/completions$/.test(b)) return b;
    if (/\/v\d+$/.test(b)) return b + '/chat/completions';
    return b + '/v1/chat/completions';
  }

  // v2.19 A 批 B · ⑤：把五相 ai:tool 事件落盘为 jsonl（v2.19_B_TRACE）
  //   · sessionId 缺省用 reqId（渲染层后续可经 opts.sessionId 传入以归并到一会话）；
  //   · 落盘的 ev 是**已脱敏**值（调用点已过 redactArgs），故正文不入未脱敏原文；
  //   · 单会话超 TRACE_MAX_BYTES 停止追加（防无限增长）；失败静默（不阻断对话）。
  function recordTrace(ev) {
    try {
      if (!ev || typeof ev !== 'object') return;
      const sessionId = (typeof ev.sessionId === 'string' && ev.sessionId) ? ev.sessionId : (ev.reqId || 'default');
      const dir = path.join(userDataDir(), TRACE_DIR);
      const file = traceFilePath(dir, sessionId);
      try { if (fs.statSync(file).size > TRACE_MAX_BYTES) return; } catch (_) { /* 文件不存在 = 首次 */ }
      appendEvent(file, ev, { sessionId: sessionId });
    } catch (_) { /* 落盘失败不影响对话 */ }
  }

  function send(channel, data) {
    // ⑤：五相 ai:tool 事件（call/await/result/denied/aborted，含页面发起路径）在此统一落盘
    if (channel === 'ai:tool') recordTrace(data);
    const w = getWindow && getWindow();
    if (w && !w.isDestroyed()) {
      try { w.webContents.send(channel, data); } catch { /* 窗口正在销毁 */ }
    }
  }

  // ---------- v2.13 M1.2：MCP 服务端（Glean 作为 MCP Server，④ §6.2/§6.3） ----------
  // 工具真源在 tools/glean-tools.js。唯一写入口 append_diary → sideEffect 'write'，其余 'read'。
  // v3.0 批 9b-2（REQ-2507）：storyboard_generate 声明为 'danger' —— 与 GUI 注册表同一档位，
  //   不谎报成 'read'。**MCP 外部客户端路径只能「编译提示词」**（不联网、不计费、不写盘），
  //   故暴露本身无风险；danger 档约束的是 GUI 那条审批粒度（每次都要点头），两者不冲突。
  // v3.38.0（M5.59）：reading_progress_set 只写库内阅读位置文件（不碰文档正文）→ 'write' 如实标注
  const MCP_TOOL_SIDE_EFFECT = {
    append_diary: 'write', storyboard_generate: 'danger', reading_progress_set: 'write',
  };
  function mcpCatalog() {
    const gt = createGleanTools({ activeLib, settings: null, diag });
    return gt.toolDefs().map((t) => ({
      name: t.name,
      description: t.description,
      sideEffect: MCP_TOOL_SIDE_EFFECT[t.name] || 'read',
    }));
  }
  function mcpShimInfo() {
    const p = (typeof mcpShimPath === 'function')
      ? mcpShimPath()
      : path.join(path.dirname(process.execPath), 'glean-mcp.cmd');
    return { path: p, exists: fs.existsSync(p) };
  }
  // §6.2 视图（不含顶层 ok）：get 返回 {ok:true, ...view}；set 返回 {ok:true, config: view}
  // exposed / allowAppend 均为 fail-open 总闸——仅显式 false 才算关闭
  // allowAppend 为 M1.2 补口：§6.2 返回结构原文遗漏该字段（§6.1 定义、§6.3 set 亦支持），此处补回
  function mcpView() {
    const cfg = (settings && settings.mcpServer && typeof settings.mcpServer === 'object')
      ? settings.mcpServer : {};
    const lib = (typeof activeLib === 'function') ? activeLib() : null;
    const catalog = mcpCatalog();
    const shim = mcpShimInfo();
    return {
      serverId: 'glean',
      transport: 'stdio',
      protocolVersion: '2024-11-05',
      exposed: cfg.exposed !== false, // fail-open：仅显式 false 才算关闭
      allowAppend: cfg.allowAppend !== false, // fail-open：仅显式 false 才算关闭（与 exposed 同口径）
      shim: { ready: shim.exists, path: shim.path, exists: shim.exists }, // 只报事实，不因 dev 态谎报
      // M1.5 补丁：args 必须带 app 入口（与 shim 同形态）。缺入口时 node/electron 把 --glean-mcp 当选项 → bad option。
      launch: { command: process.execPath, args: [appPathOf(), '--glean-mcp'], shimCommand: shim.path },
      libraryBinding: lib
        ? { bound: true, libraryId: lib.id, name: lib.name, path: lib.path, warning: null }
        : { bound: false, libraryId: null, name: null, path: null, warning: '未选择文档库，外部客户端将拿不到任何文档' },
      capabilities: { tools: {} },
      // 裁定 A：tools[] 返回全部 6 项基础定义（UI 6 行 checkbox 需渲染未勾选项）；
      // 过滤只作用于 server 的 tools/list（外部客户端看到的），不作用于 get。
      tools: catalog,
      toolAllow: Array.isArray(cfg.toolAllow) ? cfg.toolAllow.slice() : catalog.map((t) => t.name),
      clientSnippets: {
        claudeDesktop: { mcpServers: { glean: { command: shim.path } } },
        generic: { command: shim.path },
      },
    };
  }
  function mcpKnownNames() { return mcpCatalog().map((t) => t.name); }

  // ---------- v2.13 M1.4：自检（ai:mcp:server:probe，④ §6.3 / §9 契约表） ----------
  // 以**子进程**跑被测 server，走真实 stdio 的 newline-delimited JSON-RPC：
  //   spawn → initialize → tools/list（可选 tools/call 不纳入总判定，避免无绑定库时误红）。
  // 返回 { ok, steps:[{name,ok,ms,detail}], protocolVersion, tools:[...], launch, devMode, error }。
  //
  // 硬要求逐条落地：
  //   ① spawn 显式注入 ELECTRON_RUN_AS_NODE='1'（shim 的全部意义；无此 env 会起完整 Electron）
  //   ② 两态统一下发 [<app 路径>, '--glean-mcp']（M1.5 补丁）：app 路径开发态=仓库根、打包态=resources/app.asar。
  //       直接复刻 shim 的调用形态（`<exe> <app 入口> --glean-mcp`），不经 cmd.exe → 单进程、免 shell 转义、kill 干净。
  //       ★ 不得退回只传 ['--glean-mcp']：缺 app 入口时 node/electron 会把 --glean-mcp 当命令行选项 → bad option，握手必败。
  //   ③ stdio 按 \n 分帧：处理「一行多条」「JSON 跨 chunk」——绝不做 split('\n')[0]
  //   ④ 每步独立超时（initialize / tools/list 各自）+ 总超时兜底
  //   ⑤ 成功/失败/超时/异常四条路径都收尾（Windows 用 taskkill /F /T /PID 兜底，连子进程一并收）
  const PROBE_STEP_TIMEOUT = 4000;
  const PROBE_TOTAL_TIMEOUT = 15000;

  // 开发态 spawn 需要 app 路径：GUI 态走 electron.app.getAppPath()；无 electron API 时退回 main 脚本所在目录
  function appPathOf() {
    try {
      const e = require('electron');
      if (e && e.app && typeof e.app.getAppPath === 'function') {
        const p = e.app.getAppPath();
        if (p) return p;
      }
    } catch { /* ELECTRON_RUN_AS_NODE 下 require('electron') 返回字符串，无 app */ }
    try {
      if (require.main && require.main.filename) return path.dirname(require.main.filename);
    } catch { /* 忽略 */ }
    return process.cwd();
  }

  function probeFailDetail(name, resp, ctx) {
    if (resp && resp.__exited) {
      const codeTxt = (resp.code === null || resp.code === undefined) ? '异常退出（无退出码）' : ('退出码 ' + resp.code);
      const lines = String(ctx.stderr || '').split('\n').map((s) => s.trim()).filter(Boolean);
      // 抓「原因行」而非栈尾：优先含 error/Cannot/bad option/拒绝 的行，兜底取首行
      const key = lines.filter((l) => /error|Error|TypeError|Cannot|bad option|拒绝/i.test(l));
      const pick = (key.length ? key : lines).slice(0, 2).join(' / ').slice(0, 300);
      return '被测进程提前退出（' + codeTxt + '）' + (pick ? '；stderr: ' + pick : '；无 stderr');
    }
    if (resp && resp.__timeout) return '未在 ' + PROBE_STEP_TIMEOUT + 'ms 内收到 ' + name + ' 响应（子进程无输出或未进入 stdio 循环）';
    if (resp && resp.__writeError) return '写入子进程 stdin 失败：' + resp.__writeError;
    if (resp && resp.error) return '服务端返回错误：' + (resp.error.message || JSON.stringify(resp.error));
    return '未收到 ' + name + ' 有效响应';
  }

  function mcpProbe() {
    const devMode = /(^|[\\/])electron\.exe$/i.test(String(process.execPath));
    const args = [appPathOf(), '--glean-mcp']; // M1.5 补丁：两态统一带 app 入口（见上方 ②），否则 bad option
    const shown = args.map((a) => (/\s/.test(a) ? '"' + a + '"' : a)).join(' ');
    const launch = process.execPath + ' ' + shown + '（ELECTRON_RUN_AS_NODE=1）';
    const steps = [];
    let protocolVersion = null;

    return new Promise((resolve) => {
      let child = null, finished = false, buf = '', stderrBuf = '', exited = false, exitCode = null;
      const pending = new Map(); // id → { timer, resolve }

      function killChild() {
        const c = child; child = null;
        if (!c) return;
        try { if (c.stdin) c.stdin.end(); } catch { /* 已关 */ }
        try {
          if (process.platform === 'win32' && c.pid) {
            // Windows：child.kill() 对 Electron 子树不彻底 → taskkill /F /T 连子进程一并收
            execFile('taskkill', ['/F', '/T', '/PID', String(c.pid)], () => { /* 已退出则忽略 */ });
          } else {
            c.kill('SIGKILL');
          }
        } catch { try { c.kill(); } catch { /* 忽略 */ } }
      }

      function settle(ok, error) {
        if (finished) return;
        finished = true;
        clearTimeout(totalTimer);
        for (const w of pending.values()) { try { clearTimeout(w.timer); } catch { /* 忽略 */ } }
        pending.clear();
        killChild();
        resolve({
          ok: !!ok,
          steps,
          protocolVersion,
          tools: (steps.find((s) => s.name === 'tools/list') || {}).toolNames || [],
          launch,
          devMode,
          error: ok ? null : (error || '握手未完成'),
        });
      }

      function onLine(line) {
        let msg; try { msg = JSON.parse(line); } catch { return; } // 非 JSON 帧直接跳过（不断流）
        const id = (msg && msg.id !== undefined) ? msg.id : null;
        const w = (id !== null) ? pending.get(id) : null;
        if (w) { clearTimeout(w.timer); pending.delete(id); w.resolve(msg); }
      }
      function onData(chunk) {
        buf += chunk;
        let i;
        while ((i = buf.indexOf('\n')) >= 0) {           // 逐个换行符切帧：一行多条、跨 chunk 半条都能对
          const line = buf.slice(0, i).replace(/\r$/, '').trim();
          buf = buf.slice(i + 1);
          if (line) onLine(line);
        }
      }
      function rpc(id, method, params, ms) {
        return new Promise((res) => {
          if (exited) { res({ __exited: true, code: exitCode }); return; } // 子进程已退出：不写（避免 EPIPE）
          const timer = setTimeout(() => { pending.delete(id); res({ __timeout: true }); }, ms);
          pending.set(id, { timer, resolve: res });
          try { child.stdin.write(JSON.stringify({ jsonrpc: '2.0', id, method, params: params || {} }) + '\n'); }
          catch (e) { clearTimeout(timer); pending.delete(id); res({ __writeError: (e && e.message) || String(e) }); }
        });
      }

      const totalTimer = setTimeout(() => {
        steps.push({ name: 'total', ok: false, ms: PROBE_TOTAL_TIMEOUT, detail: '探测总超时（' + PROBE_TOTAL_TIMEOUT + 'ms），未完成握手' });
        settle(false, '探测总超时');
      }, PROBE_TOTAL_TIMEOUT);

      // ① 启动子进程
      let t0 = Date.now();
      try {
        child = spawn(process.execPath, args, {
          env: Object.assign({}, process.env, { ELECTRON_RUN_AS_NODE: '1' }), // ① 必须在启动前注入
          windowsHide: true,
        });
      } catch (e) {
        steps.push({ name: 'spawn', ok: false, ms: Date.now() - t0, detail: 'spawn 抛错：' + ((e && e.message) || e) });
        settle(false, '无法启动被测进程');
        return;
      }
      child.stdout.setEncoding('utf8');
      child.stderr.setEncoding('utf8');
      child.stdout.on('data', onData);
      child.stderr.on('data', (d) => { stderrBuf += d; if (stderrBuf.length > 4000) stderrBuf = stderrBuf.slice(-4000); });
      try { child.stdin.on('error', () => { /* 吞掉 EPIPE，避免 unhandled 'error' 崩主进程 */ }); } catch { /* 忽略 */ }
      const flushPending = (extra) => {
        for (const w of pending.values()) { try { clearTimeout(w.timer); } catch { /* 忽略 */ } w.resolve(extra); }
        pending.clear();
      };
      child.once('error', (e) => { exited = true; exitCode = null; stderrBuf += '\n[spawn error] ' + ((e && e.message) || e); flushPending({ __exited: true, code: null }); });
      child.once('exit', (code) => { exited = true; exitCode = code; flushPending({ __exited: true, code }); });
      steps.push({ name: 'spawn', ok: true, ms: Date.now() - t0, detail: 'pid=' + child.pid + '；' + launch });

      // ② initialize → ③ tools/list
      (async () => {
        t0 = Date.now();
        const r1 = await rpc(1, 'initialize', {
          protocolVersion: '2024-11-05', capabilities: {},
          clientInfo: { name: 'glean-selfcheck', version: '1.0' },
        }, PROBE_STEP_TIMEOUT);
        if (r1 && r1.result && r1.result.serverInfo) {
          protocolVersion = r1.result.protocolVersion || null;
          const si = r1.result.serverInfo;
          steps.push({ name: 'initialize', ok: true, ms: Date.now() - t0, detail: 'protocolVersion=' + (protocolVersion || '?') + '；server=' + (si.name || '?') + '@' + (si.version || '?') });
        } else {
          steps.push({ name: 'initialize', ok: false, ms: Date.now() - t0, detail: probeFailDetail('initialize', r1, { stderr: stderrBuf }) });
          return settle(false, 'initialize 握手失败');
        }

        t0 = Date.now();
        const r2 = await rpc(2, 'tools/list', {}, PROBE_STEP_TIMEOUT);
        const list = (r2 && r2.result && Array.isArray(r2.result.tools)) ? r2.result.tools : null;
        if (list) {
          const names = list.map((t) => t && t.name).filter(Boolean);
          steps.push({ name: 'tools/list', ok: true, ms: Date.now() - t0, toolNames: names, detail: '返回 ' + list.length + ' 个工具：' + (names.join(', ') || '（空）') });
          return settle(true, null);
        }
        steps.push({ name: 'tools/list', ok: false, ms: Date.now() - t0, detail: probeFailDetail('tools/list', r2, { stderr: stderrBuf }) });
        return settle(false, 'tools/list 失败');
      })();
    });
  }

  // ---------- v2.13 M2.2：工具注册表实例（内建 5 只读 + append_diary；懒加载缓存） ----------
  // M2.3a：append_diary 在**本模块**注册（不改 tools/registry.js，避免动 M2.1 已提交的 68 条门禁）。
  let toolRegistry = null;
  function getToolRegistry() {
    if (toolRegistry) return toolRegistry;
    const gt = createGleanTools({ activeLib, settings, diag });
    toolRegistry = createToolRegistry({ diag, gleanTools: gt });
    // 唯一写入口 append_diary（sideEffect 'write'，走审批链路；allowAppend=false 时由闸门/下发双重拦截）
    const ap = gt.toolDefs().find((d) => d.name === 'append_diary');
    if (ap) {
      toolRegistry.register({
        id: 'glean.append_diary',
        title: '追加日记',
        // v2.18 M5（V18-04）：元数据（与 tools/registry.js 内建同款字段，供元数据卡与审批弹层同源读取）
        displayName: '追加日记',
        summary: '把一段内容追加到今天的日记里（会写盘，需你确认）',
        examples: ['把上面的总结追加到今天的日记'],
        version: '1.0.0',
        origin: 'builtin',
        description: ap.description,
        inputSchema: ap.inputSchema,
        // v2.19 A 批 A · ⑦：显式补声明参数契约（与 inputSchema 同源；既有工具先补声明）
        paramsSchema: ap.inputSchema,
        source: 'builtin',
        serverId: null,
        sideEffect: 'write',
        timeoutMs: TOOL_TIMEOUT_MS,
        handler: async (args) => {
          const out = gt.callTool('append_diary', args || {});
          if (out == null) return { content: [{ type: 'text', text: '工具未实现：append_diary' }] };
          return { content: out.content };
        },
      });
    }
    // v3.0 批 8c（REQ-2401）：会议纪要行动项 —— 第二个写入口，与 append_diary 同形同链
    //   ★ 行动项**不做卡片**：落地形态是 todos 表的行（scope=meeting_todo_section），
    //     故本工具只写文档「待办」小节，不碰 CARD_TYPES。
    const ma = gt.toolDefs().find((d) => d.name === 'meeting_extract_actions');
    if (ma) {
      toolRegistry.register({
        id: 'glean.meeting_extract_actions',
        title: '抽取行动项',
        displayName: '抽取行动项',
        summary: '把会议纪要里能执行的事项追加到文档「待办」小节末尾（会写盘，需你确认）',
        examples: ['把这份会议纪要的行动项抽出来', '把决议整理成待办追加到纪要里'],
        version: '1.0.0',
        origin: 'builtin',
        description: ma.description,
        inputSchema: ma.inputSchema,
        paramsSchema: ma.inputSchema,
        source: 'builtin',
        serverId: null,
        sideEffect: 'write',
        timeoutMs: TOOL_TIMEOUT_MS,
        handler: async (args) => {
          const out = gt.callTool('meeting_extract_actions', args || {});
          if (out == null) return { content: [{ type: 'text', text: '工具未实现：meeting_extract_actions' }] };
          return { content: out.content };
        },
      });
    }
    // v3.4 REQ#2：AI 新建文件夹 —— 第四个写入口，与 append_diary 同链（sideEffect 'write' 过审批）。
    //   ★ 实现在 tools/glean-tools.js 的 createFolder（刻意不进 toolDefs，不暴露给外部 MCP）。
    //   ★ parent 支持多级且 recursive 建齐；越库 / 非法字符 / 已存在均由实现侧拒绝并回显原因。
    toolRegistry.register({
      id: 'glean.create_folder',
      title: '新建文件夹',
      displayName: '新建文件夹',
      summary: '在当前文档库内新建一个文件夹（会写盘，需你确认）',
      examples: ['在库里建一个「项目资料」文件夹', '在日记目录下建 2026 年的子文件夹'],
      version: '1.0.0',
      origin: 'builtin',
      description: '在 Glean 当前文档库内新建文件夹。parent 是父目录相对路径（缺省为库根，支持多级）；name 是文件夹名称（不能含 \\ / : * ? " < > |）',
      inputSchema: {
        type: 'object',
        properties: {
          parent: { type: 'string', description: '父目录相对路径，缺省为库根；支持多级（如 "日记/2026"）' },
          name: { type: 'string', description: '文件夹名称（不含路径分隔符）' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      paramsSchema: {
        type: 'object',
        properties: {
          parent: { type: 'string', description: '父目录相对路径，缺省为库根；支持多级（如 "日记/2026"）' },
          name: { type: 'string', description: '文件夹名称（不含路径分隔符）' },
        },
        required: ['name'],
        additionalProperties: false,
      },
      source: 'builtin',
      serverId: null,
      sideEffect: 'write',
      timeoutMs: TOOL_TIMEOUT_MS,
      handler: async (args) => {
        const a = args || {};
        const r = gt.createFolder(a.parent, a.name);
        if (!r.ok) return { content: [{ type: 'text', text: '失败：' + r.error }] };
        return {
          content: [{ type: 'text', text: '已新建文件夹：' + r.rel }],
          summary: '已新建文件夹 ' + r.rel,
        };
      },
    });
    // v3.0 批 9b-2（REQ-2507）：分镜卡 → 平台提示词的**生成入口**（第三条显式注册）。
    //   ★ sideEffect 'danger'（裁决 B9-6）：联网 + 计费比普通 network 更重 → approvalGate 经
    //     effectiveDecision 把 always / session 强制回退成 once（每次都要点头，既有硬规则，不许绕过）。
    //   ★ 本版**不发起计费调用**（只编译提示词；真实平台调用未实现，理由见 tools/glean-tools.js 的 B9-7 注释）：
    //     成本口径在 summary（工具卡文案）与工具返回的 costNote 里都如实写明 —— 不写金额、不编时长。
    //   ★ handler 把 extra 一并回传：页面发起路径（runToolViaGate）要拿 costNote / next / prompt 弹层显示。
    const sg = gt.toolDefs().find((d) => d.name === 'storyboard_generate');
    if (sg) {
      toolRegistry.register({
        id: 'glean.storyboard_generate',
        title: '生成素材提示词',
        displayName: '生成素材提示词',
        summary: '把这张分镜卡编译成平台提示词（会先弹审批卡；本步只编译提示词，不产生费用）',
        examples: ['把这张分镜编译成 H3 的提示词', '生成这个镜头的可灵提示词'],
        version: '1.0.0',
        origin: 'builtin',
        description: sg.description,
        inputSchema: sg.inputSchema,
        paramsSchema: sg.inputSchema,
        source: 'builtin',
        serverId: null,
        sideEffect: 'danger',
        timeoutMs: TOOL_TIMEOUT_MS,
        handler: async (args) => {
          const out = gt.callTool('storyboard_generate', args || {});
          if (out == null) return { content: [{ type: 'text', text: '工具未实现：storyboard_generate' }] };
          return {
            content: out.content,
            // 工具卡结果行：失败必须给 null（不给 undefined）—— 与 loop 的 else 分支同口径
            summary: out.ok ? ('已编译「' + ((out.adapter && out.adapter.label) || '平台') + '」提示词（未调用平台）') : null,
            extra: {
              ok: out.ok === true,
              code: out.code,
              message: String(out.message || ''),
              prompt: String(out.prompt || ''),
              costNote: String(out.costNote || ''),
              next: String(out.next || ''),
              warnings: Array.isArray(out.warnings) ? out.warnings.slice() : [],
              ignoredSlots: Array.isArray(out.ignoredSlots) ? out.ignoredSlots.slice() : [],
              adapter: out.adapter ? { key: out.adapter.key, label: out.adapter.label } : null,
            },
          };
        },
      });
    }
    // v3.0 批 10（REQ-3001/3002）：场景配置导出 / 导入的**审批载体**（第三、第四条显式注册）。
    //   ★ 为什么要注册成工具：scene:export / scene:import 都是**写动作**（落盘 / 改 settings），
    //     按本仓口径必须经 registry 审批闸门。scene/index.js 自己不执行危险动作，
    //     只把请求转交 ctx.gateInvoke（与 cloud 的 syncViaGate、storyboard 的 gateInvoke 同一注入口径）。
    //   ★ 真正的落盘逻辑仍在 scene/index.js（导出/导入的校验与一次性写入都在那边）：
    //     handler 通过 sceneMod.getApi() **迟到取值**拿到它 —— scene 模块在 main.js 里先挂载，
    //     而本文件在 require 时机不依赖它的初始化顺序（惰性 → 挂载顺序无关）。
    //   ★ 刻意不放进 tools/glean-tools.js 的 toolDefs：那一份是 **MCP 服务端**暴露面，
    //     而导出/导入要弹系统对话框，外部 MCP 客户端调用它没有意义（弹框给谁看？）。
    const sceneApiOf = () => {
      try { return require('../scene/index').getApi(); } catch (_) { return null; }
    };
    const sceneGateSchema = {
      type: 'object',
      properties: {
        defaultPath: { type: 'string' },
        source: { type: 'string' },
        sourceId: { type: 'string' },
        url: { type: 'string' },
      },
      additionalProperties: true, // scenes 数组由渲染层下发（场景表唯一真源在 renderer.js）
    };
    toolRegistry.register({
      id: 'glean.scene_export',
      title: '导出场景配置',
      displayName: '导出场景配置',
      summary: '把自建场景（可选内置场景当前取值）导出成一个 JSON 文件（会先弹审批卡，再弹保存对话框）',
      examples: ['把我的场景配置导出成文件'],
      version: '1.0.0',
      origin: 'builtin',
      description: '把当前场景配置导出成 JSON 文件；只写用户选定的那一个文件，不改库内任何文档',
      inputSchema: sceneGateSchema,
      paramsSchema: sceneGateSchema,
      source: 'builtin',
      serverId: null,
      sideEffect: 'write',
      timeoutMs: TOOL_TIMEOUT_MS,
      handler: async (args) => {
        const api = sceneApiOf();
        if (!api) return { content: [{ type: 'text', text: '场景模块未就绪' }], summary: null };
        const out = await api.exportNow(args || {});
        return {
          content: [{ type: 'text', text: out.ok ? ('已导出 ' + out.data.count + ' 条场景 → ' + out.data.file) : ('导出失败：' + out.message) }],
          summary: out.ok ? ('已导出 ' + out.data.count + ' 条场景配置') : null,
          extra: out,
        };
      },
    });
    toolRegistry.register({
      id: 'glean.scene_import',
      title: '导入场景配置',
      displayName: '导入场景配置',
      summary: '从 JSON 文件（或受信任的云端来源）导入场景配置（会先弹审批卡，再弹文件选择框）',
      examples: ['从文件导入场景配置'],
      version: '1.0.0',
      origin: 'builtin',
      description: '导入场景配置到 settings.userScenes；整份校验通过才写，坏文件一个字节都不改',
      inputSchema: sceneGateSchema,
      paramsSchema: sceneGateSchema,
      source: 'builtin',
      serverId: null,
      sideEffect: 'write',
      timeoutMs: TOOL_TIMEOUT_MS,
      handler: async (args) => {
        const api = sceneApiOf();
        if (!api) return { content: [{ type: 'text', text: '场景模块未就绪' }], summary: null };
        const a = args || {};
        const out = (a.source === 'cloud') ? await api.importFromCloud(a) : await api.importNow(a);
        return {
          content: [{ type: 'text', text: out.ok ? ('已导入 ' + out.data.added + ' 条场景') : ('导入失败：' + out.message) }],
          summary: out.ok ? ('已导入 ' + out.data.added + ' 条场景配置') : null,
          extra: out,
        };
      },
    });
    // v2.17：联网工具（net.hot_news / net.fetch_url）。sideEffect='network' →
    //   registry.execute 的审批闸门只对 'read' 免审批，故这两只**每次都要用户点头**
    //   （可用既有「本次会话允许 / 总是允许」授权粒度）。默认不下发（select 缺省只给 read 内建）。
    const netTitles = { hot_news: '读取热搜榜', fetch_url: '抓取网页' };
    // v2.18 M5（V18-04）：联网工具的元数据（summary 明说「需联网审批」，示例问法给用户可照抄的句式）
    const netMeta = {
      hot_news: { summary: '读取实时热搜榜（每次联网都会先弹审批卡）', examples: ['今天有什么热搜？'] },
      fetch_url: { summary: '打开一个网址并抓取正文（每次联网都会先弹审批卡）', examples: ['帮我看看这个链接里写了什么'] },
    };
    const nt = createNetTools({ diag });
    for (const d of nt.toolDefs()) {
      const nm = netMeta[d.name] || {};
      toolRegistry.register({
        id: 'net.' + d.name,
        title: netTitles[d.name] || d.name,
        displayName: netTitles[d.name] || d.name,
        summary: nm.summary || '',
        examples: Array.isArray(nm.examples) ? nm.examples : [],
        version: '1.0.0',
        origin: 'builtin',
        description: d.description,
        inputSchema: d.inputSchema,
        // v2.19 A 批 A · ⑦：显式补声明参数契约（联网工具：source/limit、url/maxChars）
        paramsSchema: d.inputSchema,
        source: 'builtin',
        serverId: null,
        sideEffect: 'network',
        timeoutMs: NET_TOOL_TIMEOUT_MS,
        handler: async (args) => {
          const out = await nt.callTool(d.name, args || {});
          if (out == null) return { content: [{ type: 'text', text: '工具未实现：' + d.name }] };
          return { content: out.content };
        },
      });
    }
    // v2.18 M6（V18-05）：云端目录同步工具（cloud.sync_catalog）。
    //   ★ 把「同步」做成**注册表工具**而不是裸通道，是为了让 R2（联网必标 network、每次默认弹审批）
    //     零成本复用既有链路：审批卡 / 授权粒度 / ai:tool 事件 / M5 的工具卡时间线全部同源。
    //   handler 只转发给 cloud 模块的 sync()（真正拉取 + 校验 + 落盘在 cloud/index.js）。
    toolRegistry.register({
      id: 'cloud.sync_catalog',
      title: '同步云端目录',
      displayName: '同步云端目录',
      summary: '从云端拉取专家 / 技能 / 连接器目录并更新本地缓存（会联网，需你确认）',
      examples: ['把云端目录同步一下'],
      version: '1.0.0',
      origin: 'builtin',
      description: '拉取云端目录 JSON，经字段白名单与 handlerRef 可解析性校验后写入本地缓存（<userData>/cloud-cache/）。',
      inputSchema: { type: 'object', properties: {} },
      // v2.19 A 批 A · ⑦：显式补声明参数契约（无参工具）
      paramsSchema: { type: 'object', properties: {} },
      source: 'builtin',
      serverId: null,
      sideEffect: 'network',
      timeoutMs: CLOUD_SYNC_TIMEOUT_MS,
      handler: async () => {
        if (typeof cloudSync !== 'function') {
          return { content: [{ type: 'text', text: '云端目录同步未就绪（cloud 模块未挂载）' }] };
        }
        const r = await cloudSync();
        if (!r || r.ok !== true) {
          return { content: [{ type: 'text', text: '同步失败：' + ((r && r.error) || '未知原因') + '（已保留本地缓存）' }] };
        }
        const parts = [];
        for (const k of ['expert', 'skill', 'connector']) {
          const v = (r.kinds && r.kinds[k]) || null;
          if (v) parts.push(v.accepted + ' 个（拒绝 ' + v.rejected + '）');
        }
        return {
          content: [{
            type: 'text',
            text: '云端目录已同步：专家 ' + (parts[0] || '0 个')
              + ' / 技能 ' + (parts[1] || '0 个')
              + ' / 连接器 ' + (parts[2] || '0 个'),
          }],
        };
      },
    });

    // v2.18 M7（V18-06 阶段二）：云端条目**启用**工具（cloud.enable_entry）。
    //   ★ 与 cloud.sync_catalog 同范式：**提权做成注册表工具**而不是裸通道
    //     → 审批卡 / 授权粒度 / ai:tool 事件 / M5 工具卡时间线全部免费同源。
    //   ★ 标 `write`（**不是** `read`）：registry 只对 read 免审 → 启用**必弹审批卡**。
    //   ★ handler 是**唯一的提权写入触发点** —— 它只在审批闸门放行后才会被调用；
    //     cloud 模块的 `cloud:enable` 通道**自己不写信任**（见 cloud/index.js 的 M7_TRUST 段）。
    //   ★ 与「停用」的不对称是**有意**的（拍板 D1）：安全边界在「引入」而非「移除」，
    //     所以降权走免审通道 cloud:disable，不经过这里。
    toolRegistry.register({
      id: 'cloud.enable_entry',
      title: '启用云端条目',
      displayName: '启用云端条目',
      summary: '把一条云端专家 / 技能 / 连接器标记为本地已启用（会写入本地信任，需你确认）',
      examples: ['启用这条云端技能'],
      version: '1.0.0',
      origin: 'builtin',
      description: '把 (kind, id) 写入 settings.cloudTrust。**只记录用户动作**，不接受云端条目自带的任何授权声明。',
      inputSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'expert | skill | connector' },
          id: { type: 'string', description: '条目标识' },
        },
        required: ['kind', 'id'],
      },
      // v2.19 A 批 A · ⑦：显式补声明参数契约（kind/id 必填）
      paramsSchema: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: 'expert | skill | connector' },
          id: { type: 'string', description: '条目标识' },
        },
        required: ['kind', 'id'],
      },
      source: 'builtin',
      serverId: null,
      sideEffect: 'write',
      handler: async (args) => {
        const a = (args && typeof args === 'object') ? args : {};
        if (typeof cloudGrant !== 'function') {
          return { content: [{ type: 'text', text: '启用未就绪（cloud 模块未挂载）' }] };
        }
        const r = cloudGrant({ kind: a.kind, id: a.id });
        if (!r || r.ok !== true) {
          return { content: [{ type: 'text', text: '启用失败：' + ((r && r.error) || '未知原因') }] };
        }
        return {
          content: [{ type: 'text', text: '已启用：' + String(a.kind) + ' · ' + String(a.id) + '（可在「云端目录」里停用）' }],
        };
      },
    });

    // v3.0 批 4（REQ-2012）：Office 只读导入（AI 发起路径）。
    //   ★ 标 write（不是 read）：registry 只对 read 免审 → AI 发起导入**必弹审批卡**；
    //     UI 主动导入（office:import）不审批 —— 用户显式动作与模型动作必须区别对待。
    //   ★ handler 只转发给 office/index.js 的 importFiles（register._importFiles 单点），
    //     绝不在这里写第二套解析：两条路径的产物、降级清单、同名去重完全同源。
    toolRegistry.register({
      id: 'office.import_doc',
      title: '导入 Office 文档',
      displayName: '导入 Office 文档',
      summary: '把 docx / xlsx / pptx 转成 Markdown 存进当前库（只读转换、原文件不动，会写盘需你确认）',
      examples: ['把 D:/季度总结.docx 导入到库里'],
      version: '1.0.0',
      origin: 'builtin',
      description: '把本地 Office 文档（.docx / .xlsx / .pptx）转成 Markdown 写入当前文档库；未支持特性进降级清单回报，原文件不改动。',
      inputSchema: {
        type: 'object',
        properties: {
          files: { type: 'array', items: { type: 'string' }, description: '待导入文件的绝对路径列表' },
          dir: { type: 'string', description: '库内目标目录（相对路径，缺省库根）' },
        },
        required: ['files'],
      },
      // v2.19 A 批 A · ⑦：显式补声明参数契约（与 inputSchema 同源）
      paramsSchema: {
        type: 'object',
        properties: {
          files: { type: 'array', items: { type: 'string' }, description: '待导入文件的绝对路径列表' },
          dir: { type: 'string', description: '库内目标目录（相对路径，缺省库根）' },
        },
        required: ['files'],
      },
      source: 'builtin',
      serverId: null,
      sideEffect: 'write',
      timeoutMs: TOOL_TIMEOUT_MS,
      handler: async (args) => {
        const mod = require('../office/index');
        const impl = (mod && mod.register) ? mod.register._importFiles : null;
        if (typeof impl !== 'function') {
          return { content: [{ type: 'text', text: 'Office 导入未就绪（office 模块未挂载）' }] };
        }
        const lib = (typeof activeLib === 'function') ? activeLib() : null;
        if (!lib || !lib.path) return { content: [{ type: 'text', text: '未选择文档库' }] };
        const a = (args && typeof args === 'object') ? args : {};
        const files = Array.isArray(a.files) ? a.files.filter((x) => typeof x === 'string' && x) : [];
        if (!files.length) return { content: [{ type: 'text', text: 'files 不能为空（需要文件绝对路径）' }] };
        const r = await impl(lib, files, typeof a.dir === 'string' ? a.dir : '');
        if (!r || r.ok !== true) return { content: [{ type: 'text', text: '导入失败：' + ((r && r.error) || '未知原因') }] };
        if (typeof mod.register._scheduleIndex === 'function') mod.register._scheduleIndex(lib);
        const lines = r.files.map((f) => '- ' + f.docPath + '（' + f.format + '，降级 ' + ((f.degrade || []).length) + ' 项）');
        return {
          content: [{
            type: 'text',
            text: '已导入 ' + r.files.length + ' 份（原文件未改动）：\n' + lines.join('\n'),
          }],
        };
      },
    });

    // ★ 测试接缝（test seam）—— 生产调用方**永不传入** extraTools（裁定 2）：
    //   仅门禁用于注册 danger 级工具，端到端验证 §7.2「danger 禁 always / 禁 session」硬规则。
    //   缺省 undefined → 本段不执行，注册表内容与「无此接缝」逐项一致（_check_v213_approve.js 组 I 断言钉住）。
    //   保持「内部工厂可选参」而非「导出 effectiveDecision」：后者要扩大生产模块导出面，更脏。
    if (Array.isArray(extraTools)) {
      for (const d of extraTools) toolRegistry.register(d);
    }
    return toolRegistry;
  }

  // opts 归一（④ §3.1）：null/非对象 → {}；enableTools!==true → 关；tools 缺失/非数组/空数组 → 关
  function normalizeRunOpts(opts) {
    const o = (opts && typeof opts === 'object') ? opts : {};
    let maxTurns = DEFAULT_MAX_TURNS;
    if (typeof o.maxTurns === 'number' && isFinite(o.maxTurns) && o.maxTurns >= 1) {
      maxTurns = Math.min(HARD_MAX_TURNS, Math.floor(o.maxTurns));
    }
    const on = (o.enableTools === true) && Array.isArray(o.tools) && o.tools.length > 0;
    return { enableTools: on, tools: on ? o.tools.slice() : [], maxTurns };
  }

  function buildBody(model, messages, wireTools) {
    const body = { model, messages, stream: true };
    if (wireTools && wireTools.length) {
      body.tools = wireTools;
      body.tool_choice = 'auto';
    }
    return body;
  }

  // 单轮请求 + SSE 帧循环（**帧循环结构不重写**，仅在 data: 载荷解码处扩展）
  // 返回 { ok:true, text, toolCalls, finishReason, degraded } 或 { ok:false, code, error }
  async function streamOnce(reqId, c, key, url, messages, wireTools, ac, allowDegrade) {
    // v2.15 M1：无 key（免 key provider，如本地 ollama）时不附带 Authorization 头
    const headers = { 'Content-Type': 'application/json' };
    if (key) headers.Authorization = 'Bearer ' + key;
    const doFetch = (withTools) => fetch(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(buildBody(c.model, messages, withTools ? wireTools : [])),
      signal: ac.signal,
    });

    let degraded = false;
    let res = await doFetch(true);
    // 降级：仅「首个 chunk 到达前」的 HTTP 400 且 detail 提及 tool → 去 tools 重发**一次**
    if (res.status === 400 && allowDegrade && wireTools.length) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch {}
      if (/tool/i.test(detail)) {
        degraded = true;
        res = await doFetch(false);
      } else {
        // v2.19 A 批 A · ⑯：附结构化 status（加法，不改 error 文案）→ 重试包装判定可重试性
        return { ok: false, code: 2002, status: res.status, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
      }
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch {}
      // v2.19 A 批 A · ⑯：附结构化 status（加法，不改 error 文案）
      return { ok: false, code: 2002, status: res.status, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
    }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', full = '';
    const toolAcc = {};
    let finishReason = '';
    let usage = null;   // v3.97.2 #16：SSE 顶层 usage（多数 provider 在最后一个 chunk 携带；无则保持 null，不写 0）
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, idx).trim();
        buf = buf.slice(idx + 1);
        if (!line.startsWith('data:')) continue;
        const data = line.slice(5).trim();
        if (!data || data === '[DONE]') continue;
        let ch = null;
        try {
          const j = JSON.parse(data);
          ch = j && j.choices && j.choices[0];
          if (j && j.usage && typeof j.usage === 'object') usage = j.usage;   // v3.97.2 #16：只认 provider 实回的精确值
        } catch { continue; }
        if (!ch && !usage) continue;
        const d = ch.delta || {};
        const delta = (d.content || ch.text) || '';                 // 与改前逐字等价：delta.content 优先，回退 ch.text
        if (delta) { full += delta; send('ai:stream', { reqId, delta: delta }); }
        if (Array.isArray(d.tool_calls)) {                          // 新增：工具调用分片归并
          for (const frag of d.tool_calls) mergeToolCallDelta(toolAcc, frag);
        }
        if (ch.finish_reason) finishReason = ch.finish_reason;
      }
    }
    return { ok: true, text: full, toolCalls: finalizeToolCalls(toolAcc), finishReason, degraded, ...(usage ? { usage } : {}) };
  }

  // v3.97.2 #16：多轮工具循环的用量累加。只累加数值字段（prompt/completion/total_tokens），
  //   provider 没给的字段不出现、不算 0 —— 与「无 usage 不显示不写 0」口径一致。
  function accUsage(acc, u) {
    if (!u || typeof u !== 'object') return acc;
    const out = acc ? Object.assign({}, acc) : {};
    for (const k of ['prompt_tokens', 'completion_tokens', 'total_tokens']) {
      const v = Number(u[k]);
      if (Number.isFinite(v)) out[k] = (Number(out[k]) || 0) + v;
    }
    return out;
  }

  // ==================================================================
  /* v2.19_A_RETRY_BEGIN */
  // v2.19 A 批 A · ⑯：请求级重试包装（**只作用于 loop 路径**，见契约 2）。
  //   · 只对**可重试错误**重试：fetch 抛错（网络错误）/ HTTP 5xx。
  //     4xx 业务错误一律**不重试**（含既有 400 降级分支——那是降级不是重试）。
  //   · 尊重 ac.signal：abort 后立即停止，不再发起下一次尝试。
  //   · 退避等待用「可被 ac.signal 打断」的 sleep——中止要立刻返回，不能等满退避。
  //   · 返回体带 retry.attempts / retry.retried（可解释，非静默）。
  //   ★ 不改变 streamOnce 内部逻辑；不改变 maxTurns 语义（重试发生在**同一轮**内）。
  function isRetryable(r, err) {
    if (err) return true; // fetch 抛错 = 网络错误
    if (!r || r.ok) return false;
    const st = r.status;
    return typeof st === 'number' && st >= 500 && st <= 599; // 仅 5xx
  }

  function sleepAbortable(ms, ac) {
    return new Promise((resolve) => {
      if (!ms || ms <= 0) return resolve();
      if (ac && ac.signal && ac.signal.aborted) return resolve();
      const t = setTimeout(() => { cleanup(); resolve(); }, ms);
      const onAbort = () => { cleanup(); resolve(); };
      function cleanup() {
        clearTimeout(t);
        if (ac && ac.signal && typeof ac.signal.removeEventListener === 'function') {
          ac.signal.removeEventListener('abort', onAbort);
        }
      }
      if (ac && ac.signal && typeof ac.signal.addEventListener === 'function') {
        ac.signal.addEventListener('abort', onAbort, { once: true });
      }
    });
  }

  /**
   * streamOnceWithRetry(...) -> { ...streamOnce 结果, retry?: {attempts, retried} }
   *   opts.retryMax / opts.retryBackoffMs 来自配置（已归一）。
   *   仅在此包装内新增重试；streamOnce 本体不改。
   */
  async function streamOnceWithRetry(reqId, c, key, url, messages, wireTools, ac, allowDegrade, retryMax, retryBackoffMs) {
    const max = (typeof retryMax === 'number' && Number.isFinite(retryMax)) ? retryMax : DEFAULT_RETRY_MAX;
    const base = (typeof retryBackoffMs === 'number' && Number.isFinite(retryBackoffMs)) ? retryBackoffMs : DEFAULT_RETRY_BACKOFF_MS;
    let attempt = 0;
    for (;;) {
      attempt++;
      if (ac && ac.signal && ac.signal.aborted) {
        // 已中止：不再发起任何尝试（尊重 ac.signal）
        return { ok: false, code: 1007, error: '已中止', aborted: true, retry: { attempts: attempt - 1, retried: attempt - 1 } };
      }
      let r = null; let err = null;
      try {
        r = await streamOnce(reqId, c, key, url, messages, wireTools, ac, allowDegrade);
      } catch (e) { err = e; }
      if (err && ac && ac.signal && ac.signal.aborted) {
        // 中止引发的 AbortError：交回 loop 统一处理，不再重试
        throw err;
      }
      const canRetry = (err || isRetryable(r, null)) && attempt <= max;
      if (!canRetry) {
        if (err) throw err;
        if (attempt > 1) r.retry = { attempts: attempt, retried: attempt - 1 };
        return r;
      }
      // ★ v2.19 出包前修（修 2 · 重试重复推流）：重试会**重新**走 streamOnce，上一轮已经 send 给
      //   渲染层的增量会被再推一遍（重复文字 + 重复计费）。发起下一次尝试前，先发复位信号，令渲染层
      //   清空本条（reqId）累积。reset 只针对本次请求；对尚未推过内容的请求复位是无害 no-op。
      send('ai:stream', { reqId, reset: true });
      // 退避（可被中止打断）
      const wait = Math.min(HARD_RETRY_BACKOFF_MS, base * Math.pow(2, attempt - 1));
      log('请求失败（' + (err ? '网络错误' : 'HTTP ' + r.status) + '），第 ' + attempt + ' 次重试前等待 ' + wait + 'ms');
      await sleepAbortable(wait, ac);
      if (ac && ac.signal && ac.signal.aborted) {
        return { ok: false, code: 1007, error: '已中止', aborted: true, retry: { attempts: attempt, retried: attempt } };
      }
    }
  }
  /* v2.19_A_RETRY_END */
  // ==================================================================

  // 执行循环（④ §3.3）：主进程主持；四条中止路径（A/B/C/D）统一收尾
  async function runAgentLoop(reqId, c, key, url, messages, wireTools, reg, ro, ac) {
    const maxTurns = ro.maxTurns;
    const working = messages.slice();  // 会话消息，不污染调用方入参
    const trace = [];
    const stop = { aborted: false, reason: '' }; // 中止单一真源
    let lastText = '';
    let turnsUsed = 0;
    let degradedSeen = false;
    let consecFail = 0;
    let usageAcc = null;   // v3.97.2 #16：多轮用量累加（无 usage 的 provider 保持 null）
    const compactions = [];   // v2.19 A 批 A · ③：每次折叠的留痕（并入返回体，可解释）

    const wallTimer = setTimeout(() => {           // ★ 发射点 B：loop 墙钟
      stop.aborted = true; stop.reason = stop.reason || 'wall-clock';
      try { ac.abort(); } catch {}
    }, LOOP_WALL_MS);
    const onAbort = () => {                        // ★ 发射点 A：ai:abort → ac.abort()
      stop.aborted = true; stop.reason = stop.reason || 'user-abort';
      try { ac.abort(); } catch {}
    };
    if (ac.signal && typeof ac.signal.addEventListener === 'function') {
      ac.signal.addEventListener('abort', onAbort, { once: true });
    }

    try {
      for (let turn = 1; turn <= maxTurns; turn++) {
        if (stop.aborted || ac.signal.aborted) break;
        turnsUsed = turn;
        const sendTools = degradedSeen ? [] : wireTools;
        // v2.19 A 批 A · ③：**每轮请求前**对会话折叠（契约 1）。
        //   · 折叠只作用于「发出去的视图」sendMessages；working 仍是完整累积器（工具回填不受影响）。
        //   · compactMessages 纯函数：成组折叠、永保 system + 最近 1 整轮、折叠写进 folds（可解释）。
        //   · 折叠记录并入本轮返回体（C1-3），禁止静默折叠。
        const compacted = compactMessages(working, { budgetChars: LOOP_CTX_BUDGET_CHARS, keepRecentTurns: LOOP_KEEP_RECENT_TURNS });
        const sendMessages = compacted.messages;
        if (compacted.compacted) {
          compactions.push({ turn, folds: compacted.folds.length, chars: compacted.chars });
          log('上下文超预算，已折叠 ' + compacted.folds.length + ' 轮（第 ' + turn + ' 轮请求前）');
        }
        // v2.19 A 批 A · ⑯：loop 路径改用带重试的包装（**唯一**加重试点；
        //   零工具单轮路径仍走裸 streamOnce，护住「逐字节一致」承诺，见契约 2）。
        const r = await streamOnceWithRetry(reqId, c, key, url, sendMessages, sendTools, ac, sendTools.length > 0, ro.retryMax, ro.retryBackoffMs);
        if (r.aborted && stop.aborted) break; // 重试途中被中止 → 走统一收尾
        if (r.degraded) {
          degradedSeen = true;
          log('端点不支持 tools，已降级为纯文本重试（第 ' + turn + ' 轮）');
        }
        if (!r.ok) return { ok: false, code: r.code, error: r.error }; // 请求级失败向上抛
        if (r.usage) usageAcc = accUsage(usageAcc, r.usage);   // v3.97.2 #16
        lastText = r.text || lastText;
        if (stop.aborted) break;
        const calls = r.toolCalls || [];
        if (!calls.length) {
          return { ok: true, text: lastText, turns: turnsUsed, trace, degraded: degradedSeen || undefined, compactions: compactions.length ? compactions : undefined, ...(usageAcc ? { usage: usageAcc } : {}) };
        }

        // ① assistant（带 tool_calls）先入队——顺序错会让下一轮 400；content 用 '' 不用 null
        working.push({
          role: 'assistant',
          content: r.text || '',
          tool_calls: calls.map((t) => ({
            id: t.id, type: 'function',
            function: { name: t.name, arguments: JSON.stringify((t.__parseError === undefined ? t.args : {}) || {}) },
          })),
        });

        // ② 逐个执行 + 回填 tool 消息
        for (const call of calls) {
          // §7.7：ai:tool 载荷在**发出前**脱敏（call 与 await 皆是）；gate 判定 / execute 仍拿原文
          const cr = redactArgs(call.args);
          const callEv = { reqId, phase: 'call', id: call.id, name: call.name, args: cr.value, turn };
          if (cr.redacted) callEv[REDACTED_FLAG] = true;
          send('ai:tool', callEv);

          // 在途原文留档（限 64 条，调用结束即清）——仅供 ai:tool:detail 按需取原文（§7.7 审批卡例外）
          if (call.__parseError === undefined) rememberDetail(call.id, call.args);

          let res;
          if (call.__parseError !== undefined) {
            res = { ok: false, denied: false, error: '工具参数不是合法 JSON', ms: 0 };
          } else {
            // §7.2：审批闸门经 ctx.gate 注入 registry.execute；phase:'await' 由闸门在**真正需要等审批**时发
            // （不在 loop 里重复发——否则 read 免审批与「已授权免问」两路会多发一条 await）
            res = await reg.execute(
              { id: call.id, name: call.name, args: call.args },
              { reqId, ac, turn, callId: call.id, gate: approvalGate, sendRenderer: send }
            );
          }
          forgetDetail(call.id);
          // ★ 裁定 1：trace 在 ai:chat **返回体**里 = 渲染层拿到的数据 → §7.7「脱敏发生在主进程，
          //   渲染层只拿脱敏后的值」直接适用。调试要看原文有专门通道 ai:tool:detail（这正是它存在的意义）
          //   —— **禁止**把这里改回未脱敏的 res/call 原文（曾被视为 bug「修回去」，勿重蹈）。
          trace.push({ turn, id: call.id, name: call.name, args: cr.value, ok: !!res.ok, denied: !!res.denied, error: res.error || null, ms: res.ms });

          if (res.denied) {
            send('ai:tool', { reqId, phase: 'denied', id: call.id, reason: res.error || '未获授权', turn });
          } else {
            // summary：失败时必须给 null（不是 undefined），M2.1 只在 ok:true 路径产出 summary
            send('ai:tool', {
              reqId, phase: 'result', id: call.id, ok: !!res.ok,
              summary: res.ok ? (res.summary === undefined ? null : res.summary) : null,
              error: res.ok ? null : (res.error || '未知错误'), turn,
            });
          }

          // 回填三分支（§7.2 拒绝是正常回路 / §3.5 失败取 error / 成功文本化+截断）
          // ★ 裁定 3：denied 分支取闸门给的**精确 reason**（显式拒绝→DENY_CONTENT；超时→「审批超时，已拒绝」；
          //   allowAppend 关闭→对应说明）。不得一律盖成 DENY_CONTENT——那会丢掉「超时 vs 用户拒绝」的区别。
          //   denied 分支整体**不加** [工具执行失败] 前缀（拒绝是正常回路，非执行失败）。
          const content = res.ok
            ? clampText(textOf(res.content))
            : (res.denied ? (res.error || DENY_CONTENT) : ('[工具执行失败] ' + (res.error || '未知错误')));
          working.push({ role: 'tool', tool_call_id: call.id, content: content });

          if (res.ok) consecFail = 0; else consecFail++;
        }
        if (consecFail >= 3) {                       // ★ 发射点 D：连续工具失败止损
          stop.aborted = true; stop.reason = 'tool-failures'; break;
        }
      }
    } catch (err) {
      // A/B 中止会让在途 fetch 抛 AbortError——必须在此吞掉，否则异常越过收尾块 → aborted 永不发
      if (stop.aborted || (err && err.name === 'AbortError')) {
        stop.aborted = true; stop.reason = stop.reason || 'user-abort';
      } else {
        throw err;
      }
    } finally {
      clearTimeout(wallTimer);
      if (ac.signal && typeof ac.signal.removeEventListener === 'function') {
        ac.signal.removeEventListener('abort', onAbort);
      }
    }

    // ★ 发射点 C：跑满且未因其他原因中止 → max-turns（必须显式置位，不能靠自然退出）
    if (!stop.aborted && turnsUsed >= maxTurns) { stop.aborted = true; stop.reason = 'max-turns'; }
    if (stop.aborted) {
      send('ai:tool', { reqId, phase: 'aborted', reason: stop.reason, turn: turnsUsed }); // 唯一 aborted 发射口
      return { ok: true, text: lastText, turns: turnsUsed, trace, aborted: stop.reason, degraded: degradedSeen || undefined, compactions: compactions.length ? compactions : undefined, ...(usageAcc ? { usage: usageAcc } : {}) };
    }
    return { ok: true, text: lastText, turns: turnsUsed, trace, degraded: degradedSeen || undefined, compactions: compactions.length ? compactions : undefined, ...(usageAcc ? { usage: usageAcc } : {}) };
  }

  // ---------- v2.13 M2.3a：审批链路（④ §7.2 / §7.3 / §7.7） ----------
  const APPROVAL_MS = (typeof approvalTimeoutMs === 'number' && approvalTimeoutMs > 0) ? approvalTimeoutMs : APPROVAL_TIMEOUT_MS;
  const approvals = new Map();     // callId -> { resolve, timer, onAbort }
  const sessionGrants = new Set(); // 「本次会话允许」：内存 Set，进程结束失效
  const toolDetails = new Map();   // callId -> { args }：在途调用的原文（限条数，调用结束即清；仅供 ai:tool:detail 按需取）

  // allowAppend 总闸（§6.1 + M2.3a 延续裁定 D：同时管应用内 AI 写日记能力）。缺省 fail-open。
  function appendAllowed() {
    return !(settings && settings.mcpServer && settings.mcpServer.allowAppend === false);
  }
  function grantSid(tool) { return tool.serverId || 'glean'; }
  function grantShort(tool) {
    return (tool.id.indexOf('glean.') === 0) ? tool.id.slice('glean.'.length) : String(tool.id).split('.').pop();
  }
  function getGrant(tool) {
    const g = settings && settings.mcpGrants;
    if (!g || typeof g !== 'object') return '';
    const s = g[grantSid(tool)];
    if (!s || typeof s !== 'object') return '';
    const v = s[grantShort(tool)];
    return typeof v === 'string' ? v : '';
  }
  function setAlwaysGrant(tool) {
    if (!settings.mcpGrants || typeof settings.mcpGrants !== 'object') settings.mcpGrants = {};
    const sid = grantSid(tool);
    if (!settings.mcpGrants[sid] || typeof settings.mcpGrants[sid] !== 'object') settings.mcpGrants[sid] = {};
    settings.mcpGrants[sid][grantShort(tool)] = 'always';
    if (typeof saveSettings === 'function') saveSettings();  // §7.2：always 落盘
  }

  function rememberDetail(id, args) {
    toolDetails.set(id, { args: (args && typeof args === 'object') ? args : {} });
    while (toolDetails.size > TOOL_DETAIL_MAX) toolDetails.delete(toolDetails.keys().next().value);
  }
  function forgetDetail(id) { toolDetails.delete(id); }

  // 等一个审批决策；超时（APPROVAL_MS）/ loop 中止 → fail-closed deny，且不留悬挂
  function awaitApproval(id, ac) {
    return new Promise((resolve) => {
      let settled = false;
      const entry = { resolve: null, timer: null, onAbort: null };
      const finish = (decision, reason) => {
        if (settled) return;
        settled = true;
        if (entry.timer) clearTimeout(entry.timer);
        if (entry.onAbort && ac && ac.signal && typeof ac.signal.removeEventListener === 'function') {
          try { ac.signal.removeEventListener('abort', entry.onAbort); } catch {}
        }
        approvals.delete(id);                       // 决策后条目必须删干净（防泄漏）
        resolve({ decision: decision, reason: reason });
      };
      entry.resolve = (decision) => finish(decision, undefined);
      entry.timer = setTimeout(() => finish('deny', '审批超时，已拒绝'), APPROVAL_MS);
      entry.onAbort = () => finish('deny', DENY_CONTENT); // loop 中止 → 在途审批立即 deny
      if (ac && ac.signal && typeof ac.signal.addEventListener === 'function') {
        try { ac.signal.addEventListener('abort', entry.onAbort, { once: true }); } catch {}
        if (ac.signal.aborted) { finish('deny', DENY_CONTENT); return; }
      }
      approvals.set(id, entry);
    });
  }

  // 审批闸门（§7.2）：作为 ctx.gate 传给 registry.execute
  async function approvalGate(tool, args, ctx) {
    // allowAppend 双重保险之二：即便模型硬调 append_diary，闸门也拒
    // v3.0 批 8c：meeting_extract_actions 同为写入口，纳入同一总闸（口径不变：缺省 fail-open）
    if ((tool.id === 'glean.append_diary' || tool.id === 'glean.meeting_extract_actions') && !appendAllowed()) {
      // ★ 拒绝原文按工具分成两条（append_diary 那条是 _check_v213_loop.js 钉的精确文案，不许改）
      const shortName = (tool.id === 'glean.append_diary') ? 'append_diary' : 'meeting_extract_actions';
      return { allow: false, reason: shortName + ' 已在设置中关闭（allowAppend=false）' };
    }
    if (tool.sideEffect === 'read') return { allow: true, decision: 'auto' };
    if (sessionGrants.has(tool.id)) return { allow: true, decision: 'session' };
    if (getGrant(tool) === 'always') return { allow: true, decision: 'always' };

    // 发 await：args 脱敏（原文仅走 ai:tool:detail 按需取；gate/execute 仍拿原文）
    const red = redactArgs(args);
    const payload = {
      reqId: ctx.reqId, phase: 'await', id: ctx.callId, name: tool.wire, args: red.value, turn: ctx.turn,
      policy: { sideEffect: tool.sideEffect, source: tool.source, requiresApproval: true },
    };
    if (red.redacted) payload[REDACTED_FLAG] = true;
    send('ai:tool', payload);

    const r = await awaitApproval(ctx.callId, ctx.ac);
    const d = effectiveDecision(tool.sideEffect, r.decision);   // danger 禁 always/session → 强制 once
    if (d === 'deny') return { allow: false, reason: r.reason || DENY_CONTENT };
    if (d === 'session') sessionGrants.add(tool.id);
    else if (d === 'always') setAlwaysGrant(tool);
    return { allow: true, decision: d };
  }

  function register(ipcMain) {
    ipcMain.handle('ai:config:get', () => publicCfg());

    // v2.15 M1：provider 预设表（渲染层「一键连接」下拉用；纯只读，直接返回数组）
    ipcMain.handle('ai:providers', () => PROVIDERS.map((p) => ({
      id: p.id, label: p.label, baseUrl: p.baseUrl, keyRequired: p.keyRequired, modelHint: p.modelHint,
    })));

    ipcMain.handle('ai:config:set', (_e, patch) => {
      const c = load();
      const p = (patch && typeof patch === 'object') ? patch : {};
      // v3.84.0 多档操作（零新通道：搭既有 set 通道的白名单扩展）——
      //   profilesOp 先行（create/rename/delete），随后 activeProfile 切换，最后字段写当前档。
      if (p.profilesOp && typeof p.profilesOp === 'object') {
        const op = p.profilesOp;
        if (op.op === 'create') {
          const name = (typeof op.name === 'string' && op.name.trim()) ? op.name.trim() : ('配置 ' + (c.profiles.length + 1));
          let id = '';
          do { id = 'p' + Math.random().toString(36).slice(2, 8); } while (c.profiles.some((x) => x.id === id));
          c.profiles.push({ id, name, provider: DEFAULT_PROVIDER, baseUrl: '', model: '', keyEncrypted: '', keyAlgo: 'safeStorage', keyTail: '', savedAt: '' });
          c.activeProfile = id; // 新建即切入（用户下一步就是填它的地址和 key）
        } else if (op.op === 'rename') {
          const prof = c.profiles.find((x) => x.id === op.id);
          if (prof && typeof op.name === 'string' && op.name.trim()) prof.name = op.name.trim().slice(0, 30);
        } else if (op.op === 'delete') {
          if (c.profiles.length > 1) {
            const idx = c.profiles.findIndex((x) => x.id === op.id);
            if (idx >= 0) {
              c.profiles.splice(idx, 1);
              if (c.activeProfile === op.id) c.activeProfile = c.profiles[0].id;
            }
          }
        }
      }
      if (typeof p.activeProfile === 'string' && c.profiles.some((x) => x.id === p.activeProfile)) {
        c.activeProfile = p.activeProfile;
      }
      mirrorActiveToTop(c);
      const prof = c.profiles.find((x) => x.id === c.activeProfile);
      // v2.15 M1：白名单校验 provider（非法值忽略而非抛错，与 mcp:server:set 同口径）——
      //   v3.84.0 起字段写入当前档并镜像顶层（ai:chat 等消费方只读顶层，零改动）。
      if (typeof p.provider === 'string' && PROVIDER_IDS.indexOf(p.provider) >= 0) { prof.provider = p.provider; c.provider = p.provider; }
      if (typeof p.baseUrl === 'string') { prof.baseUrl = p.baseUrl.trim(); c.baseUrl = prof.baseUrl; }
      if (typeof p.model === 'string') { prof.model = p.model.trim(); c.model = prof.model; }
      // v2.19 A 批 A · ⑯：重试字段白名单（经 normInt 归一 + 上下界钳制，越界值被夹紧而非写脏）
      if (p.retryMax !== undefined) c.retryMax = normInt(p.retryMax, DEFAULT_RETRY_MAX, 0, HARD_RETRY_MAX);
      if (p.retryBackoffMs !== undefined) c.retryBackoffMs = normInt(p.retryBackoffMs, DEFAULT_RETRY_BACKOFF_MS, 0, HARD_RETRY_BACKOFF_MS);
      // v2.19 A 批 B · ⑥：LLM 标题开关（仅布尔生效；非布尔忽略，防写脏）
      if (typeof p.autoTitle === 'boolean') c.autoTitle = p.autoTitle;
      // v3.84.0 R10/R11（若云老师 2026112801 #10/#11）：AI 助手个性化（全局，不随接口配置档）——
      //   名字（命名后界面「AI 助手」字样跟随改名）/ 对用户的称呼 / 人设 / 常驻指令。
      //   全部字符串白名单 + 截断（名字 20、称呼 30、人设与指令各 2000 字），非字符串忽略防写脏。
      if (typeof p.aiName === 'string') c.aiName = p.aiName.trim().slice(0, 20);
      if (typeof p.aiUserName === 'string') c.aiUserName = p.aiUserName.trim().slice(0, 30);
      if (typeof p.aiPersona === 'string') c.aiPersona = p.aiPersona.slice(0, 2000);
      if (typeof p.aiInstructions === 'string') c.aiInstructions = p.aiInstructions.slice(0, 2000);
      if (p.clearKey === true) { prof.keyEncrypted = ''; prof.keyTail = ''; prof.savedAt = ''; c.keyEncrypted = ''; c.keyTail = ''; c.savedAt = ''; }
      if (typeof p.apiKey === 'string' && p.apiKey.trim()) {
        const k = p.apiKey.trim();
        if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function'
          || !safeStorage.isEncryptionAvailable()) {
          // 绝不降级明文：宁可拒存
          return { ok: false, code: 1006, error: '本机加密组件不可用，已拒绝保存（绝不会明文落盘），请更新系统或应用' };
        }
        const enc = Buffer.from(safeStorage.encryptString(k)).toString('base64');
        const tail = k.slice(-4);
        const now = new Date().toISOString();
        prof.keyEncrypted = enc; prof.keyAlgo = 'safeStorage'; prof.keyTail = tail; prof.savedAt = now;
        c.keyEncrypted = enc; c.keyAlgo = 'safeStorage'; c.keyTail = tail; c.savedAt = now;
      }
      save();
      log('配置已更新（profile=' + prof.name + ', hasKey=' + !!c.keyEncrypted + ', model=' + (c.model || '-') + '）');
      return { ok: true, config: publicCfg() };
    });

    // 一次极短请求验证「地址 / 模型 / Key」三件套是否可用
    // v3.84.0（若云老师 #3「AI接口要可以下拉出模型名称」）：搭车通道 op='models' ——
    //   零新 IPC 通道（handle 总数钉 38 的门禁零重基线），opts={op:'models'} 时改走
    //   GET {base}/models 拉模型清单（OpenAI 兼容口径 {data:[{id}]}，Ollama 同形返回）。
    ipcMain.handle('ai:test', async (_e, opts) => {
      const c = load();
      if (opts && typeof opts === 'object' && opts.op === 'models') {
        const b = String(c.baseUrl || '').trim().replace(/\/+$/, '');
        if (!b) return { ok: false, code: 1001, error: '请先填写接口地址（baseURL）' };
        let murl;
        if (/\/chat\/completions$/.test(b)) murl = b.replace(/\/chat\/completions$/, '/models');
        else if (/\/v\d+$/.test(b)) murl = b + '/models';
        else murl = b + '/v1/models';
        let key = '';
        try { key = getKey(); } catch (_) { key = ''; } // 拉模型尽力而为：无 key 也先试（本地 Ollama 免鉴权）
        try {
          const headers = {};
          if (key) headers.Authorization = 'Bearer ' + key;
          const res = await fetch(murl, { method: 'GET', headers });
          if (!res.ok) {
            let detail = '';
            try { detail = (await res.text()).slice(0, 160); } catch {}
            return { ok: false, code: 2002, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
          }
          const j = await res.json();
          const arr = (j && Array.isArray(j.data)) ? j.data : (Array.isArray(j) ? j : (Array.isArray(j && j.models) ? j.models : []));
          const ids = arr.map((m) => (typeof m === 'string' ? m : (m && (m.id || m.name)) || ''))
            .filter((s) => typeof s === 'string' && s).slice(0, 200);
          return { ok: true, models: ids };
        } catch (err) {
          return { ok: false, code: 2001, error: '拉取模型列表失败：' + ((err && err.message) || String(err)) };
        }
      }
      const url = endpointOf(c.baseUrl);
      if (!url) return { ok: false, code: 1001, error: '请先填写接口地址（baseURL）' };
      if (!c.model) return { ok: false, code: 1001, error: '请先填写模型名' };
      const needKey = keyRequiredOf(c.provider); // v2.15 M1：ollama 免 key
      let key = '';
      try { key = getKey(); } catch (err) {
        if (needKey) return { ok: false, code: err.code || 1006, error: err.message };
        key = ''; // 免 key provider：解密失败不阻断（本地端点本就不需要 key）
      }
      if (needKey && !key) return { ok: false, code: 1001, error: '请先填写 ApiKey' };
      try {
        const headers = { 'Content-Type': 'application/json' }; // v2.15 M1：无 key 时不附带 Authorization 头
        if (key) headers.Authorization = 'Bearer ' + key;
        const res = await fetch(url, {
          method: 'POST',
          headers,
          body: JSON.stringify({ model: c.model, messages: [{ role: 'user', content: 'ping' }], max_tokens: 1, stream: false }),
        });
        if (!res.ok) {
          let detail = '';
          try { detail = (await res.text()).slice(0, 200); } catch {}
          return { ok: false, code: 2002, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
        }
        return { ok: true, model: c.model };
      } catch (err) {
        return { ok: false, code: 2001, error: '连接失败：' + ((err && err.message) || String(err)) };
      }
    });

    // SSE 流式对话：主进程逐块推 ai:stream，invoke 的 Promise 在整段结束后 resolve
    // v2.13 M2.2：第 4 参 opts（可选）。缺省/非法 → 工具全程关闭 → 与 v2.13 前逐字节等价。
    ipcMain.handle('ai:chat', async (_e, reqId, messages, opts) => {
      const c = load();
      const url = endpointOf(c.baseUrl);
      if (!url) return { ok: false, code: 1001, error: '请先在 AI 设置里填写接口地址（baseURL）' };
      if (!c.model) return { ok: false, code: 1001, error: '请先在 AI 设置里填写模型名' };
      const needKey = keyRequiredOf(c.provider); // v2.15 M1：ollama 免 key
      let key = '';
      try { key = getKey(); } catch (err) {
        if (needKey) return { ok: false, code: err.code || 1006, error: err.message };
        key = ''; // 免 key provider：解密失败不阻断
      }
      if (needKey && !key) return { ok: false, code: 1001, error: '请先在 AI 设置里填写 ApiKey' };

      const ro = normalizeRunOpts(opts);
      // v2.19 A 批 A · ⑯：重试参数来自配置（load() 已归一，契约 3）→ 仅 loop 路径消费。
      //   c 即 load() 返回体（含已归一的 retryMax / retryBackoffMs），不把 undefined 传进循环。
      ro.retryMax = c.retryMax;
      ro.retryBackoffMs = c.retryBackoffMs;
      const ac = new AbortController();
      pending.set(reqId, ac);
      try {
        let wireTools = [];
        if (ro.enableTools) {
          const reg = getToolRegistry();
          const report = reg.resolveAllowSpecReport(ro.tools);   // spec 数组 → 工具；非法项丢弃
          if (report.errors && report.errors.length) log('工具 spec 含非法项：' + JSON.stringify(report.errors));
          if (report.truncated && report.truncated.length) log('工具数超限，已截断：' + report.truncated.join(','));
          wireTools = reg.toWireTools(ro.tools);
          // §6.1 + M2.3a 双保险之一（下发侧）：allowAppend=false → append_diary **不下发**（模型看不到它）
          // 之二在闸门 approvalGate：即便模型硬调该 wire，也拒（见下）
          if (!appendAllowed()) {
            const apTool = reg.get('glean.append_diary');
            const meTool = reg.get('glean.meeting_extract_actions');
            const hidden = [apTool && apTool.wire, meTool && meTool.wire].filter(Boolean);
            if (hidden.length) wireTools = wireTools.filter((w) => hidden.indexOf(w.function.name) < 0);
          }
          if (wireTools.length) {
            return await runAgentLoop(reqId, c, key, url, messages, wireTools, reg, ro, ac);
          }
          // spec 全非法/解析后为空 → 优雅回落单轮纯文本
        }
        // 零行为变更路径：不带工具（老调用 opts 缺省）→ 单轮，请求体/返回体与 v2.13 前逐字节一致
        const r = await streamOnce(reqId, c, key, url, messages, [], ac, false);
        if (!r.ok) return { ok: false, code: r.code, error: r.error };
        return r.usage ? { ok: true, text: r.text, usage: r.usage } : { ok: true, text: r.text };
      } catch (err) {
        if (err && err.name === 'AbortError') return { ok: false, code: 1007, error: '已中止生成' };
        return { ok: false, code: 2001, error: '请求失败：' + ((err && err.message) || String(err)) };
      } finally {
        pending.delete(reqId);
      }
    });

    ipcMain.handle('ai:abort', (_e, reqId) => {
      const ac = pending.get(reqId);
      if (!ac) return { ok: false };
      try { ac.abort(); } catch {}
      return { ok: true };
    });

    // ---------- v2.10 块 C：附件 / 文件引用（读盘只在主进程，渲染层零 fs） ----------
    function cutChars(s, max) {
      const arr = Array.from(String(s == null ? '' : s));
      if (arr.length <= max) return { text: arr.join(''), chars: arr.length, truncated: false };
      return { text: arr.slice(0, max).join(''), chars: arr.length, truncated: true };
    }

    // 本地选文件：系统 dialog，过滤器锁死 md（验收 16：选不到别的格式）
    ipcMain.handle('ai:refs:pick', async () => {
      const w = getWindow && getWindow();
      const res = await dialog.showOpenDialog(w, {
        title: '选择要引用的 Markdown 文件',
        filters: [{ name: 'Markdown', extensions: ['md', 'markdown'] }],
        properties: ['openFile', 'multiSelections'],
      });
      if (res.canceled || !res.filePaths.length) return { ok: false, canceled: true };
      return { ok: true, paths: res.filePaths };
    });

    // 引用读盘：rels[]（库内，safeJoin 收敛）+ paths[]（本地 dialog 选中的 md），
    // 每文件超 8K 字截断并带 truncated 标记（渲染层据此提示，不静默截断）
    ipcMain.handle('ai:refs:read', (_e, payload) => {
      if (typeof activeLib !== 'function' || typeof safeJoin !== 'function') {
        return { ok: false, error: '引用组件未挂载' };
      }
      const p = payload || {};
      const rels = Array.isArray(p.rels) ? p.rels.map(String) : [];
      const paths = Array.isArray(p.paths) ? p.paths.map(String) : [];
      const docs = [];
      if (rels.length) {
        const lib = activeLib();
        if (!lib) return { ok: false, error: '未选择文档库' };
        for (const rel of rels) {
          try {
            if (!/\.(md|markdown)$/i.test(rel)) throw new Error('仅支持引用 md 文档');
            const abs = safeJoin(lib.path, rel);
            if (!fs.statSync(abs).isFile()) throw new Error('不是文件');
            const c = cutChars(fs.readFileSync(abs, 'utf-8'), REF_FILE_MAX_CHARS);
            docs.push(Object.assign({ kind: 'library', rel }, c));
          } catch (err) {
            docs.push({ kind: 'library', rel, error: err.message });
          }
        }
      }
      for (const pt of paths) {
        try {
          if (!/\.(md|markdown)$/i.test(pt)) throw new Error('仅支持 md 文件');
          if (!fs.statSync(pt).isFile()) throw new Error('不是文件');
          const c = cutChars(fs.readFileSync(pt, 'utf-8'), REF_FILE_MAX_CHARS);
          docs.push(Object.assign({ kind: 'local', path: pt }, c));
        } catch (err) {
          docs.push({ kind: 'local', path: pt, error: err.message });
        }
      }
      return { ok: true, docs };
    });

    // ---------- v2.13 M1.2：MCP 服务端配置（④ §6.3，4 通道；挂 ai 模块以保住 main.js 的 ===33 计数门禁）----------
    ipcMain.handle('ai:mcp:server:get', () => Object.assign({ ok: true }, mcpView()));

    ipcMain.handle('ai:mcp:server:set', (_e, patch) => {
      const p = (patch && typeof patch === 'object') ? patch : {};
      if (!settings) return { ok: false, code: 1001, error: 'settings 未注入' };
      const cur = (settings.mcpServer && typeof settings.mcpServer === 'object' && !Array.isArray(settings.mcpServer))
        ? settings.mcpServer : {};
      const next = Object.assign({}, cur);
      // 白名单 4 字段：只认这 4 个，非法值忽略（而非抛错）
      if (typeof p.exposed === 'boolean') next.exposed = p.exposed;
      if (typeof p.autoShim === 'boolean') next.autoShim = p.autoShim;
      if (typeof p.allowAppend === 'boolean') next.allowAppend = p.allowAppend;
      if (Array.isArray(p.toolAllow)) {
        const known = mcpKnownNames();
        next.toolAllow = [...new Set(p.toolAllow.map((n) => String(n)).filter((n) => known.includes(n)))];
      }
      // 与 main.js normalizeMcpServer 同口径：布尔缺省取 true，toolAllow 非数组回填全量已知工具
      // （Array.isArray([]) 为真 → 用户主动全关的空数组原样保留，不回填）
      settings.mcpServer = {
        exposed: typeof next.exposed === 'boolean' ? next.exposed : true,
        autoShim: typeof next.autoShim === 'boolean' ? next.autoShim : true,
        toolAllow: Array.isArray(next.toolAllow) ? next.toolAllow : mcpKnownNames(),
        allowAppend: typeof next.allowAppend === 'boolean' ? next.allowAppend : true,
      };
      if (typeof saveSettings === 'function') saveSettings();
      log('MCP 服务端设置已更新（exposed=' + settings.mcpServer.exposed + ', allowAppend=' + settings.mcpServer.allowAppend + '）');
      return { ok: true, config: mcpView() };
    });

    ipcMain.handle('ai:mcp:server:ensureShim', (_e, args) => {
      if (typeof ensureMcpShim !== 'function') return { ok: false, code: 'no-impl', error: 'ensureShim 未注入' };
      return ensureMcpShim(!!(args && args.force));
    });

    // 裁定 B：只返回文本，不写剪贴板（写剪贴板归渲染层 navigator.clipboard；本通道保持无副作用、可测）
    ipcMain.handle('ai:mcp:server:copyConfig', (_e, fmt) => {
      const view = mcpView();
      const key = fmt === 'generic' ? 'generic' : 'claudeDesktop';
      return { ok: true, text: JSON.stringify(view.clientSnippets[key], null, 2) };
    });

    // v2.13 M1.4：自检 —— 以子进程拉起被测 server 并真实 stdio 握手（④ §6.3 通道表）
    ipcMain.handle('ai:mcp:server:probe', () => mcpProbe());

    // ---------- v2.13 M2.3a：审批应答 / 原文按需取（④ §7.2 / §7.7 / §9 契约表） ----------
    // v2.18 M5（V18-04）：工具元数据目录 —— 渲染层「元数据卡 / 审批弹层 / 工具卡」的**同一份**来源。
    //   ① 与审批弹层同源：审批卡上的「工具 / 用途」取自此表（不再各自拼字符串）
    //   ② 只出**声明**（displayName/summary/examples/sideEffect/version/origin），绝不出 handler
    //   ③ fail-soft：注册表构建失败时返回 ok:false + 空数组，绝不抛（渲染层回退裸 wire 名即可）
    ipcMain.handle('ai:tools:catalog', () => {
      try {
        const reg = getToolRegistry();
        const tools = (reg && typeof reg.catalog === 'function') ? reg.catalog() : [];
        // v3.21.0：wireRead —— 内建只读集的**真实 wire 面**（toWireTools() 缺省 spec = 内建只读集，
        //   与对话循环给模型下发的 tools 参数同一实现：name/description 前缀/inputSchema 全部运行时真值）。
        //   Tauri 版工具循环 include_str 同一份 JSON（ai/tools-catalog.json），绝不手抄第二套。
        let wireRead = [];
        if (reg && typeof reg.toWireTools === 'function') {
          try { wireRead = reg.toWireTools() || []; } catch (_) { wireRead = []; }
        }
        // v3.22.0（迁移第三批·下·上）：wireWrite —— 写工具的**真实 wire 面**（同 toWireTools
        //   运行时真值口径，绝不手抄第二套）。Tauri 审批链路落地后，写工具的 wire spec 与只读集
        //   同源同一份 JSON（ai/tools-catalog.json）。
        // v3.23.0（迁移第三批收尾）：扩为三只 —— append_diary / meeting_extract_actions（append 家族，
        //   受 allowAppend 总闸）+ create_folder（sideEffect 'write'，走常规审批，不挂 allowAppend）。
        let wireWrite = [];
        if (reg && typeof reg.toWireTools === 'function') {
          try {
            wireWrite = reg.toWireTools(['glean.append_diary', 'glean.meeting_extract_actions', 'glean.create_folder']) || [];
          } catch (_) { wireWrite = []; }
        }
        return { ok: true, tools: Array.isArray(tools) ? tools : [], wireRead: wireRead, wireWrite: wireWrite };
      } catch (e) {
        log('工具元数据目录读取失败：' + (e && e.message));
        return { ok: false, tools: [], error: String((e && e.message) || e) };
      }
    });

    // ai:tool:approve —— 渲染层审批卡回填决议。入参 {id, decision}；decision 四值闭集，非法值拒绝。
    ipcMain.handle('ai:tool:approve', (_e, payload) => {
      const p = (payload && typeof payload === 'object') ? payload : {};
      const id = (typeof p.id === 'string') ? p.id : '';
      const decision = p.decision;
      if (!id) return { ok: false, error: '缺少 id' };
      if (DECISIONS.indexOf(decision) < 0) return { ok: false, error: '非法 decision：' + String(decision) };
      const entry = approvals.get(id);
      // 幂等：条目不存在（已超时 / 已决议 / 非本次会话）→ 不报异常，只是不生效
      if (!entry) return { ok: false, error: '无在途审批（可能已超时或已决议）：' + id };
      entry.resolve(decision);
      return { ok: true };
    });

    // ai:tool:detail —— 审批卡「查看原文」按需取（§7.7 审批卡例外；默认卡片仍是脱敏值）。
    // 入参兼容两种写法：字符串 id（§9.1 桥接口径）或 {id}（§9 契约表口径）。
    ipcMain.handle('ai:tool:detail', (_e, arg) => {
      const id = (typeof arg === 'string') ? arg
        : ((arg && typeof arg === 'object' && typeof arg.id === 'string') ? arg.id : '');
      if (!id) return { ok: false, error: '缺少 id' };
      const rec = toolDetails.get(id);
      if (!rec) return { ok: false, error: '无该调用的在途原文（可能已结束）' }; // 调用结束即清，取不到属正常
      return { ok: true, argsRaw: rec.args };
    });

    // ---------- v2.19 A 批 B · ⑤：Trajectory 事件流读取 / 导出（只读，不新增工具） ----------
    // 事件来源：recordTrace 落盘的 ai-traces/<sessionId>.jsonl（五相）。
    const traceDir = () => path.join(userDataDir(), TRACE_DIR);
    const listTraceSessions = () => {
      try {
        return fs.readdirSync(traceDir()).filter((f) => f.endsWith('.jsonl'))
          .map((f) => f.slice(0, -6)).filter(Boolean);
      } catch (_) { return []; }
    };

    // ai:trace:list —— 给 sessionId → 该会话五相事件；不给 → 全部会话概览（含计数与统计）
    ipcMain.handle('ai:trace:list', (_e, opts) => {
      const o = (opts && typeof opts === 'object') ? opts : {};
      if (typeof o.sessionId === 'string' && o.sessionId) {
        const r = readEvents(traceFilePath(traceDir(), o.sessionId));
        return { ok: true, sessionId: o.sessionId, events: r.events, bad: r.bad };
      }
      const sessions = listTraceSessions().map((id) => {
        const r = readEvents(traceFilePath(traceDir(), id));
        return { sessionId: id, count: r.events.length, stats: statsOf(r.events) };
      });
      return { ok: true, sessions: sessions };
    });

    // ai:trace:export —— 导出某会话为 jsonl / md 文本（缺省 jsonl）
    ipcMain.handle('ai:trace:export', (_e, opts) => {
      const o = (opts && typeof opts === 'object') ? opts : {};
      const sessionId = (typeof o.sessionId === 'string') ? o.sessionId : '';
      const r = readEvents(traceFilePath(traceDir(), sessionId));
      const format = (o.format === 'md') ? 'md' : 'jsonl';
      return { ok: true, sessionId: sessionId, format: format, count: r.events.length, text: exportText(r.events, format) };
    });

    // ---------- v2.19 A 批 B · ④：会话持久化与格式版本化（主进程落盘；迁移既有 localStorage） ----------
    //   契约变更：v2.17「不写文件」→ 本批主进程落盘（见 renderer.js:5155 契约注释，第 3 次改）。
    const sessionFile = () => path.join(userDataDir(), SESSION_FILE);
    const sessOk = (extra) => Object.assign({ ok: true, v: SESSION_FORMAT_VERSION }, extra || {});

    // v2.19 出包前修（修 3）：会话库读取统一走 readSessions —— 损坏时**非静默**告警（坏文件已由
    //   session.js 改名留档 .corrupt-<时间戳>）；并在「留档失败」时**拒绝一切写入**，杜绝空库覆写坏文件。
    const SESSION_CORRUPT_CODE = 1009;
    const SESSION_REJECT_CODE = 1010;
    const readSessions = () => {
      const st = sessReadStore(sessionFile());
      if (st && st.corrupt) {
        log('会话库文件损坏：' + st.error
          + (st.corruptPath ? '（坏文件已留档：' + path.basename(st.corruptPath) + '）' : ''));
      }
      return st;
    };
    const corruptBlocksWrite = (st) => !!(st && st.corrupt && st.moved !== true);
    const corruptError = () => ({
      ok: false, v: SESSION_FORMAT_VERSION, code: SESSION_CORRUPT_CODE,
      error: '会话库文件损坏且留档失败，为避免覆盖损坏数据，本次未做写入（请人工检查 ai-sessions.json 后重试）',
    });

    // ai:session:list —— 列会话（opts.q 关键字 / opts.limit 截断；按 t1 倒序）
    ipcMain.handle('ai:session:list', (_e, opts) => {
      const o = (opts && typeof opts === 'object') ? opts : {};
      const store = readSessions();
      const limit = (typeof o.limit === 'number' && o.limit >= 0) ? o.limit : undefined;
      const q = (typeof o.q === 'string' && o.q.trim()) ? o.q : '';
      const list = traceQuery(store.sessions, q ? { q: q, limit: limit } : { limit: limit });
      // ⑥：LLM 标题关时给缺省标题（fallbackTitle），保证列表始终可读
      const withTitles = list.map((s) => Object.assign({}, s, {
        title: (typeof s.title === 'string' && s.title) ? s.title : fallbackTitle(s),
      }));
      return sessOk({ count: withTitles.length, total: store.sessions.length, sessions: withTitles });
    });

    // ai:session:get —— 取单会话
    ipcMain.handle('ai:session:get', (_e, id) => {
      const store = readSessions();
      const s = store.sessions.find((x) => x.id === id);
      return s ? sessOk({ session: s }) : { ok: false, v: SESSION_FORMAT_VERSION, error: '无该会话：' + String(id) };
    });

    // ai:session:save —— upsert（同 id 取新）
    ipcMain.handle('ai:session:save', (_e, session) => {
      const store = readSessions();
      if (corruptBlocksWrite(store)) return corruptError();
      // v2.19 出包前修（修 3b）：拒绝「对已存在会话写入空 messages」—— 旧行为下会把既有全部消息
      //   **静默截空**（数据丢失）。已 grep 全部调用点：唯一落盘路径 renderer.js:7935 经 aiChatLogTouch
      //   构造，空历史时**提前返回**、绝不把 msgs 置空（见 renderer.js:5241），故无合法流程依赖旧行为。
      const inc = sessNormalize(session);
      if (!inc) return { ok: false, v: SESSION_FORMAT_VERSION, code: SESSION_REJECT_CODE, error: '会话缺少 id，无法保存' };
      const prev = store.sessions.find((s) => s.id === inc.id);
      if (prev && prev.msgs.length > 0 && inc.msgs.length === 0) {
        return {
          ok: false, v: SESSION_FORMAT_VERSION, code: SESSION_REJECT_CODE,
          error: '拒绝对已存在会话（' + inc.id + '）写入空消息：会清空既有 ' + prev.msgs.length
            + ' 条历史。如需清空请用 ai:session:delete / ai:session:clear。',
        };
      }
      const merged = sessMerge(store.sessions, [inc]);
      const w = sessWriteStore(sessionFile(), { sessions: merged });
      return { ok: !!w, v: SESSION_FORMAT_VERSION, count: merged.length };
    });

    // ai:session:delete —— 按 id 删除
    ipcMain.handle('ai:session:delete', (_e, id) => {
      const store = readSessions();
      if (corruptBlocksWrite(store)) return corruptError();
      const list = sessDelete(store.sessions, id);
      const w = sessWriteStore(sessionFile(), { sessions: list });
      return { ok: !!w, v: SESSION_FORMAT_VERSION, count: list.length };
    });

    // ai:session:migrate —— 迁移既有 localStorage v1 数组（与磁盘现存合并，同 id 取新）
    ipcMain.handle('ai:session:migrate', (_e, legacyList) => {
      const mg = sessMigrateLegacy(legacyList);
      const store = readSessions();
      if (corruptBlocksWrite(store)) return corruptError();
      const merged = sessMerge(store.sessions, mg.sessions);
      const w = sessWriteStore(sessionFile(), { sessions: merged });
      return { ok: !!w, v: SESSION_FORMAT_VERSION, migrated: mg.migrated, source: mg.source, count: merged.length };
    });

    // ---------- v2.19 A 批 B · ⑥：会话查询 / 统计 / 标题 ----------
    //   查询（按关键字）由 ai:session:list({q}) 承担；此处补「统计」与「LLM 标题（默认关）」。
    ipcMain.handle('ai:session:stats', (_e, opts) => {
      const store = readSessions();
      const sess = statsOfSessions(store.sessions);
      // 轨迹侧汇总（⑤ 的 jsonl 索引）
      let events = 0, failures = 0, denied = 0;
      try {
        for (const id of listTraceSessions()) {
          const st = statsOf(readEvents(traceFilePath(traceDir(), id)).events);
          events += st.total; failures += st.failures; denied += st.denied;
        }
      } catch (_) { /* 无轨迹目录 = 0 */ }
      return { ok: true, v: SESSION_FORMAT_VERSION, sessions: sess, traces: { events: events, failures: failures, denied: denied } };
    });

    // ai:session:title —— LLM 生成标题；**默认关**（仅 autoTitle===true 或显式 force 才执行，会花 token）
    ipcMain.handle('ai:session:title', async (_e, opts) => {
      const o = (opts && typeof opts === 'object') ? opts : {};
      const c = load();
      if (o.force !== true && c.autoTitle !== true) {
        return { ok: false, code: 1008, error: '标题生成默认关闭（开启后会额外消耗 token）。请在 AI 设置中开启「自动生成标题」，或显式传 force:true' };
      }
      const store = readSessions();
      let session = null;
      if (typeof o.sessionId === 'string') session = store.sessions.find((x) => x.id === o.sessionId) || null;
      if (!session && Array.isArray(o.msgs)) session = { id: 'inline', msgs: o.msgs };
      const src = titleSourceText(session, 1500);
      if (!src) return { ok: false, code: 1001, error: '会话无可用于生成标题的内容' };
      const url = endpointOf(c.baseUrl);
      if (!url) return { ok: false, code: 1001, error: '请先填写接口地址（baseURL）' };
      if (!c.model) return { ok: false, code: 1001, error: '请先填写模型名' };
      const needKey = keyRequiredOf(c.provider);
      let key = '';
      try { key = getKey(); } catch (err) { if (needKey) return { ok: false, code: err.code || 1006, error: err.message }; key = ''; }
      if (needKey && !key) return { ok: false, code: 1001, error: '请先填写 ApiKey' };
      try {
        const headers = { 'Content-Type': 'application/json' };
        if (key) headers.Authorization = 'Bearer ' + key;
        const res = await fetch(url, {
          method: 'POST', headers,
          body: JSON.stringify({
            model: c.model, stream: false, max_tokens: 24,
            messages: [
              { role: 'system', content: '你是标题生成器。用不超过 12 个字概括下面这段对话的主题，只输出标题本身，不要引号、不要标点结尾。' },
              { role: 'user', content: src },
            ],
          }),
        });
        if (!res.ok) {
          let d = ''; try { d = (await res.text()).slice(0, 160); } catch {}
          return { ok: false, code: 2002, error: 'HTTP ' + res.status + (d ? '：' + d : '') };
        }
        const j = await res.json();
        const raw = (j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
        const title = String(raw).replace(/\s+/g, ' ').trim().slice(0, 40);
        if (!title) return { ok: false, code: 2002, error: '模型未返回标题' };
        return { ok: true, title: title, source: 'llm' };
      } catch (err) {
        return { ok: false, code: 2001, error: '连接失败：' + ((err && err.message) || String(err)) };
      }
    });

    // ai:session:clear —— 原子清空全部会话（⑦ 破坏性操作：一次覆盖写空 store，**非逐条删**）
    //   单通道语义完整、可原子断言；渲染层不必用循环重建事务语义（非原子 / 中途失败无回滚）。
    //   v2.19 出包前修（修 3）：清空前先读一次 —— 若盘上是**损坏文件且留档失败**，拒绝写入，
    //   否则这次「空库覆盖」会抹掉尚可人工抢救的损坏文件。
    ipcMain.handle('ai:session:clear', () => {
      const store = readSessions();
      if (corruptBlocksWrite(store)) return corruptError();
      const w = sessWriteStore(sessionFile(), sessClearStore());
      return { ok: !!w, v: SESSION_FORMAT_VERSION, count: 0 };
    });

    log('已挂载（26 通道：config:get / providers / config:set / test / chat / abort / refs:pick / refs:read / mcp:server:get / set / ensureShim / copyConfig / probe / tool:approve / tool:detail / tools:catalog / trace:list / trace:export / session:list / session:get / session:save / session:delete / session:migrate / session:stats / session:title / session:clear）');
  }

  // ---------- v2.18 M6（V18-05）：页面发起的工具执行（经审批闸门） ----------
  // 渲染层点「同步云端目录」→ cloud:sync 通道 → 这里 → registry.execute
  //   → 闸门判 sideEffect='network' → 发 ai:tool phase:'await' → 既有审批卡
  //   → 用户点「允许」→ 真正执行 → phase:'result'（M5 的工具卡时间线顺带结算）。
  // ★ 不走 ai:chat：它不是一轮对话，不该占用会话 / turn 语义（turn 固定 0）。
  // ★ 这是**唯一**的页面发起工具执行入口：它不绕过闸门，也不新增第二条审批代码路径。
  let manualToolSeq = 0;
  async function runToolViaGate(id, args) {
    const startedAt = Date.now();
    try {
      const reg = getToolRegistry();
      const tool = reg.get(String(id)) || reg.findByWire(String(id));
      if (!tool) return { ok: false, denied: false, ms: 0, error: '工具未注册：' + String(id) };
      const rid = 'manual-' + Date.now() + '-' + (++manualToolSeq);
      const ac = new AbortController();
      const safeArgs = (args && typeof args === 'object') ? args : {};
      // ★ 必须补发 call 事件：渲染层的 ai:tool 总入口（handleAiToolEvent）按「先见 call 才造卡」设计，
      //   未见 call 的 await 会被丢弃 → 审批卡根本不弹（本批真机探针实测踩到）。
      //   chat 轮里 call 由 loop 发出；页面发起的执行没有 loop，故在此补齐，保持渲染层零特例。
      //   与 loop 同口径：载荷先过 redactArgs，原文另存 toolDetails（仅供 ai:tool:detail 按需取）。
      const cr = redactArgs(safeArgs);
      const callEv = { reqId: rid, phase: 'call', id: rid, name: tool.wire, args: cr.value, turn: 0 };
      if (cr.redacted) callEv[REDACTED_FLAG] = true;
      send('ai:tool', callEv);
      rememberDetail(rid, safeArgs);
      const res = await reg.execute(
        { name: tool.wire, arguments: JSON.stringify(safeArgs) },
        { reqId: rid, ac: ac, turn: 0, callId: rid, gate: approvalGate, sendRenderer: send },
      );
      forgetDetail(rid);
      if (!res) return { ok: false, denied: false, ms: Date.now() - startedAt, error: '工具执行无返回' };
      // ★★★ 终态事件**两个生产者都要补齐**（M6 遗留真缺陷，M7 真机探针抓到）：
      //   `phase:'denied'` 与 `phase:'result'` 在 chat 轮里都**由 loop 发**
      //   （registry.execute 自身只负责执行，不发终态）。页面发起的执行没有 loop →
      //   只补 denied 不补 result 的话，**成功**执行后工具卡会永久停在「等待审批」，
      //   与「被拒后卡永久停在等待审批」是同一类缺生产者问题（M6 只测了拒绝路，故漏网）。
      //   载荷形状与 loop 的 else 分支**逐字段对齐**（summary 失败时必须给 null 不给 undefined）。
      if (res.denied) {
        send('ai:tool', { reqId: rid, phase: 'denied', id: rid, reason: res.error || '未获授权', turn: 0 });
      } else {
        send('ai:tool', {
          reqId: rid, phase: 'result', id: rid, ok: !!res.ok,
          summary: res.ok ? (res.summary === undefined ? null : res.summary) : null,
          error: res.ok ? null : (res.error || '未知错误'), turn: 0,
        });
      }
      return res;
    } catch (err) {
      log('页面发起工具执行失败（' + id + '）: ' + (err && err.message));
      return { ok: false, denied: false, ms: 0, error: String((err && err.message) || err) };
    }
  }

  // v2.18 M6（V18-05）：handlerRef 可解析性校验的**解析域** = 生产注册表已注册工具 id。
  // 刻意只出 id（catalog() 永不出 handler 字段）—— 云端给的名字只允许「查得到」，不允许「被加载」。
  function knownToolIds() {
    try { return getToolRegistry().catalog().map((t) => t.id); } catch { return []; }
  }

  return { register, publicCfg, runToolViaGate: runToolViaGate, knownToolIds: knownToolIds };
}

// v2.15 M1：PROVIDERS / normalizeProvider / keyRequiredOf 一并导出，供门禁纯函数真值单测
module.exports = {
  createAi, PROVIDERS, PROVIDER_IDS, DEFAULT_PROVIDER, normalizeProvider, keyRequiredOf,
  // v2.19 A 批 A：导出重试上下界常量，供门禁以「具名常量」锚定（不写裸值）
  RETRY_LIMITS: {
    DEFAULT_RETRY_MAX, HARD_RETRY_MAX,
    DEFAULT_RETRY_BACKOFF_MS, HARD_RETRY_BACKOFF_MS,
  },
  // 仅供门禁有牙自证：暴露归一函数本体
  __normIntForTest: normInt,
};
