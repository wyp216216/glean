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
// v2.13 M2.2：工具注册表（单一真源，M2.1 交付；命名空间/冲突裁决/execute 超时）
const { createToolRegistry } = require('../tools/registry');

const CONFIG_FILE = 'ai-config.json';

// ---------- v2.13 M2.2：tool use 常量与纯函数（④ §3.1–3.5 / §7.4） ----------
const DEFAULT_MAX_TURNS = 8;         // §3.4
const HARD_MAX_TURNS = 24;           // §3.4 硬上限（防 front-matter 写大数打爆账单）
const LOOP_WALL_MS = 300000;         // §7.4 loop 墙钟 5min
const TOOL_RESULT_MAX_CHARS = 32768; // §3.5 单次工具结果上限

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

function createAi({ userDataDir, safeStorage, getWindow, diag, activeLib, safeJoin, dialog, settings, saveSettings, ensureMcpShim, mcpShimPath }) {
  let cfg = null;
  const pending = new Map(); // reqId → AbortController

  // v2.10 块 C：引用注入上限（单文件 8K 字，主进程截断并带标记；总量 24K 由渲染层拼装时控制）
  const REF_FILE_MAX_CHARS = 8192;

  const log = (m) => { try { if (diag) diag('[ai] ' + m); } catch {} };

  function file() { return path.join(userDataDir(), CONFIG_FILE); }

  function load() {
    if (cfg) return cfg;
    cfg = { baseUrl: '', model: '', keyEncrypted: '', keyAlgo: 'safeStorage', keyTail: '', savedAt: '' };
    try {
      const raw = JSON.parse(fs.readFileSync(file(), 'utf-8'));
      if (raw && typeof raw === 'object') cfg = Object.assign(cfg, raw);
    } catch { /* 无配置 = 首次使用，走默认空值 */ }
    return cfg;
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
    return {
      baseUrl: c.baseUrl || '',
      model: c.model || '',
      hasKey: !!c.keyEncrypted,
      keyTail: c.keyTail || '',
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

  function send(channel, data) {
    const w = getWindow && getWindow();
    if (w && !w.isDestroyed()) {
      try { w.webContents.send(channel, data); } catch { /* 窗口正在销毁 */ }
    }
  }

  // ---------- v2.13 M1.2：MCP 服务端（Glean 作为 MCP Server，④ §6.2/§6.3） ----------
  // 工具真源在 tools/glean-tools.js。唯一写入口 append_diary → sideEffect 'write'，其余 'read'。
  const MCP_TOOL_SIDE_EFFECT = { append_diary: 'write' };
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
      launch: { command: process.execPath, args: ['--glean-mcp'], shimCommand: shim.path },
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
  //   ② 开发态（execPath 以 electron.exe 结尾）→ [<app 路径>, '--glean-mcp']；打包态 → ['--glean-mcp']
  //       （打包态直接复刻 shim 的调用形态 `Glean.exe --glean-mcp`，不经 cmd.exe → 单进程、免 shell 转义、kill 干净）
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
    const args = devMode ? [appPathOf(), '--glean-mcp'] : ['--glean-mcp'];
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

  // ---------- v2.13 M2.2：工具注册表实例（内建 5 只读；懒加载缓存） ----------
  // M2.1 明确不注册 append_diary（唯一 write 入口，归 M2.3 审批链路）。
  let toolRegistry = null;
  function getToolRegistry() {
    if (toolRegistry) return toolRegistry;
    const gt = createGleanTools({ activeLib, settings, diag });
    toolRegistry = createToolRegistry({ diag, gleanTools: gt });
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
    const doFetch = (withTools) => fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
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
        return { ok: false, code: 2002, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
      }
    }
    if (!res.ok) {
      let detail = '';
      try { detail = (await res.text()).slice(0, 300); } catch {}
      return { ok: false, code: 2002, error: 'HTTP ' + res.status + (detail ? '：' + detail : '') };
    }

    const reader = res.body.getReader();
    const dec = new TextDecoder();
    let buf = '', full = '';
    const toolAcc = {};
    let finishReason = '';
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
        } catch { continue; }
        if (!ch) continue;
        const d = ch.delta || {};
        const delta = (d.content || ch.text) || '';                 // 与改前逐字等价：delta.content 优先，回退 ch.text
        if (delta) { full += delta; send('ai:stream', { reqId, delta: delta }); }
        if (Array.isArray(d.tool_calls)) {                          // 新增：工具调用分片归并
          for (const frag of d.tool_calls) mergeToolCallDelta(toolAcc, frag);
        }
        if (ch.finish_reason) finishReason = ch.finish_reason;
      }
    }
    return { ok: true, text: full, toolCalls: finalizeToolCalls(toolAcc), finishReason, degraded };
  }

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
        const r = await streamOnce(reqId, c, key, url, working, sendTools, ac, sendTools.length > 0);
        if (r.degraded) {
          degradedSeen = true;
          log('端点不支持 tools，已降级为纯文本重试（第 ' + turn + ' 轮）');
        }
        if (!r.ok) return { ok: false, code: r.code, error: r.error }; // 请求级失败向上抛
        lastText = r.text || lastText;
        if (stop.aborted) break;
        const calls = r.toolCalls || [];
        if (!calls.length) {
          return { ok: true, text: lastText, turns: turnsUsed, trace, degraded: degradedSeen || undefined };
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
          send('ai:tool', { reqId, phase: 'call', id: call.id, name: call.name, args: call.args, turn });
          const tool = reg.findByWire(call.name);
          if (tool && tool.sideEffect !== 'read') {   // await 只在非只读时发（M2.2 只有 5 只读 → 实际 0 条）
            send('ai:tool', {
              reqId, phase: 'await', id: call.id, name: call.name, args: call.args, turn,
              policy: { sideEffect: tool.sideEffect, source: tool.source, requiresApproval: true },
            });
          }
          let res;
          if (call.__parseError !== undefined) {
            res = { ok: false, denied: false, error: '工具参数不是合法 JSON', ms: 0 };
          } else {
            res = await reg.execute({ id: call.id, name: call.name, args: call.args }, { reqId, ac, sendRenderer: send });
          }
          trace.push({ turn, id: call.id, name: call.name, args: call.args, ok: !!res.ok, denied: !!res.denied, error: res.error || null, ms: res.ms });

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

          // 失败路径没有 content → 取 error；成功路径 → 文本化 + 截断
          const content = res.ok ? clampText(textOf(res.content)) : ('[工具执行失败] ' + (res.error || '未知错误'));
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
      return { ok: true, text: lastText, turns: turnsUsed, trace, aborted: stop.reason, degraded: degradedSeen || undefined };
    }
    return { ok: true, text: lastText, turns: turnsUsed, trace, degraded: degradedSeen || undefined };
  }

  function register(ipcMain) {
    ipcMain.handle('ai:config:get', () => publicCfg());

    ipcMain.handle('ai:config:set', (_e, patch) => {
      const c = load();
      const p = (patch && typeof patch === 'object') ? patch : {};
      if (typeof p.baseUrl === 'string') c.baseUrl = p.baseUrl.trim();
      if (typeof p.model === 'string') c.model = p.model.trim();
      if (p.clearKey === true) { c.keyEncrypted = ''; c.keyTail = ''; c.savedAt = ''; }
      if (typeof p.apiKey === 'string' && p.apiKey.trim()) {
        const k = p.apiKey.trim();
        if (!safeStorage || typeof safeStorage.isEncryptionAvailable !== 'function'
          || !safeStorage.isEncryptionAvailable()) {
          // 绝不降级明文：宁可拒存
          return { ok: false, code: 1006, error: '本机加密组件不可用，已拒绝保存（绝不会明文落盘），请更新系统或应用' };
        }
        c.keyEncrypted = Buffer.from(safeStorage.encryptString(k)).toString('base64');
        c.keyAlgo = 'safeStorage';
        c.keyTail = k.slice(-4);
        c.savedAt = new Date().toISOString();
      }
      save();
      log('配置已更新（hasKey=' + !!c.keyEncrypted + ', model=' + (c.model || '-') + '）');
      return { ok: true, config: publicCfg() };
    });

    // 一次极短请求验证「地址 / 模型 / Key」三件套是否可用
    ipcMain.handle('ai:test', async () => {
      const c = load();
      const url = endpointOf(c.baseUrl);
      if (!url) return { ok: false, code: 1001, error: '请先填写接口地址（baseURL）' };
      if (!c.model) return { ok: false, code: 1001, error: '请先填写模型名' };
      let key = '';
      try { key = getKey(); } catch (err) { return { ok: false, code: err.code || 1006, error: err.message }; }
      if (!key) return { ok: false, code: 1001, error: '请先填写 ApiKey' };
      try {
        const res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key },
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
      let key = '';
      try { key = getKey(); } catch (err) { return { ok: false, code: err.code || 1006, error: err.message }; }
      if (!key) return { ok: false, code: 1001, error: '请先在 AI 设置里填写 ApiKey' };

      const ro = normalizeRunOpts(opts);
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
          if (wireTools.length) {
            return await runAgentLoop(reqId, c, key, url, messages, wireTools, reg, ro, ac);
          }
          // spec 全非法/解析后为空 → 优雅回落单轮纯文本
        }
        // 零行为变更路径：不带工具（老调用 opts 缺省）→ 单轮，请求体/返回体与 v2.13 前逐字节一致
        const r = await streamOnce(reqId, c, key, url, messages, [], ac, false);
        if (!r.ok) return { ok: false, code: r.code, error: r.error };
        return { ok: true, text: r.text };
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

    log('已挂载（12 通道：config:get / config:set / test / chat / abort / refs:pick / refs:read / mcp:server:get / set / ensureShim / copyConfig / probe）');
  }

  return { register, publicCfg };
}

module.exports = { createAi };
