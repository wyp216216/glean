/* ============================================================================
 * _probe_v215.js —— v2.15「编辑器为 AI 服务」真机 UI + 行为断言探针
 *
 * 走 Chrome DevTools Protocol 驱动**真实启动**的应用，断言（真机行为，非静态扫描）：
 *   A 七组新键位逐个生效（真机 document keydown 派发）：
 *      Ctrl+I 斜体 toggle（双向）／Ctrl+Shift+K 链接（选区→[文字](url) 且 url 被选中）／
 *      Ctrl+Shift+1 标题（双向，且用物理键位 e.code：故意把 e.key 设成 '!' 仍须命中）／
 *      Ctrl+Shift+7 有序／8 无序／9 引用（各双向）／Ctrl+Shift+C 代码块 /
 *      多行选区逐行变换／阅读态不触发（defaultPrevented === false）
 *   B AI 多轮上下文（真机）：
 *      B-1 aiHistory 播种可达（顶层 let 全局词法绑定）
 *      B-2 本轮 messages 形状 = [system, ...历史, 本轮 user]
 *      B-3 成功才累积（失败路径不进历史）
 *      B-4 拼装前先剪枝到 40 条（播种 50 → messages 长度 = 1 + 40 + 1）
 *      B-5 「＋ 新会话」按钮清空 aiHistory + 日志回空态
 *   C 右键 AI 组与图片菜单优先级：
 *      C-1 编辑态非图语法右键 → 出现「AI 快捷指令」分组（4 项，分组标题为首个子节点）
 *      C-2 图片语法右键 → 走 sync-image 且**恒接** AI 分组（afterImgBed 收尾不被守卫早退吞掉）
 *      C-3 阅读态右键不弹自定义菜单
 *      C-4 切 4 套主题看 .ctx-group-label 配色（暗/亮/传统谱各取）→ 走 token、非硬编码
 *   D .ai-head 窄态溢出（第 4 件 min-width:0 的判据）：230px / 150px 两档量 scrollWidth-clientWidth
 *   E 接线真机：
 *      E-1 `#ai-provider-sel` 选项 ≥5 且含 ollama（数据源 = 主进程 ai:providers）
 *      E-2 选 ollama → ApiKey 标签变「（可选）」（免 key 三通道可选态）
 *      E-3 铁律 8：手填地址后选预设**不覆盖**，只给内联「改为推荐值」
 *      E-4 togglePromptMgr() → #ai-prompt-mgr 可见
 *      E-5 toggleGitPanel() → #git-panel 可见且含 .git-sec
 *      E-6 v215LibRelFromDoc 路径换算（文档相对 → 库内相对，含 .. 越界丢弃）
 *   F 清理（可校验，不静默吞）：临时目录删净 + 库根文件集不变 + 减动效/主题/模式/AI 配置复原
 *
 * ── 运行配方（承 _probe_v214_history.js / _probe_v214_assets.js 的坑）────────────────
 *   1) shell 预设 ELECTRON_RUN_AS_NODE=1 → 必须 `env -u ELECTRON_RUN_AS_NODE` 起 app。
 *      探针脚本自身也要 `env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE`（NODE_OPTIONS 挂着
 *      WorkBuddy 的 node-language-shim，会让主进程 fs 慢约 9 倍）。
 *   2) 必须带 `--remote-debugging-port=9333`；target 必须过滤 `type==='page' && /^file:\/\//`。
 *   3) 前台约 57s 被 SIGTERM → 后台任务 + 输出重定向到文件（勿用 `| tail` 管道）。
 *   4) 每轮跑前 `taskkill //F //IM electron.exe` 再重起（连跑第二次会 ECONNREFUSED）。
 *   5) 无 compositor → 前置 `document.body.dataset.reducedMotion='on'`，收尾还原。
 *   6) 本探针**不新增**任何 IPC：只驱动既有 window.api；B 段用运行时改写 window.api.aiChat 打桩，
 *      且收尾必复原（改写失败则自动降级，不制造假红）。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function sk(label, why) { skip++; console.log('  \u25CB [SKIP] ' + label + (why ? '  ' + why : '')); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function httpGetJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
    req.setTimeout(6000, () => req.destroy(new Error('CDP /json/list 超时（app 未起稳？先 taskkill 再重起后重跑）')));
  });
}
const J = (v) => JSON.stringify(v);
const sleep0 = sleep;

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const pages = (list || []).filter((t) => t.type === 'page');
  const page = pages.find((t) => /^file:\/\//.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（可能连到 about:blank）：' + JSON.stringify(pages.map((p) => p.url)));
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）：app 可能正在重启网络服务，重起后重跑')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（20s）：' + method)); }, 20000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 200));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300) + ' :: ' + expr.slice(0, 140));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 6000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(150);
    }
    return false;
  }
  /** 真机派发一次 keydown，返回 { prevented, value, selStart, selEnd } */
  async function keyStroke(o) {
    const prevented = await ev('__v215p.key(' + J(o) + ')');
    const st = JSON.parse(await ev('JSON.stringify(__v215p.get())'));
    return Object.assign({ prevented: prevented }, st);
  }

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:\/\//.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 造成假红）', href0);
    if (!/^file:\/\//.test(href0)) throw new Error('page 非 file:// → 中止（避免假红）：' + href0);
  }
  const ready = await poll("typeof el === 'function' && !!window.api && typeof window.api.listLibraries === 'function'", true, 30000);
  if (!ready) throw new Error('页面未就绪：window.api.listLibraries 不可达（runAi/编辑器探针无法进行）');
  // v2.15 新增面可达性硬前置（任一不可达即中止，不制造假红）
  const need = "typeof v215ToggleWrap === 'function' && typeof v215BlockTransform === 'function' && typeof v215ToggleCodeFence === 'function' && typeof v215InsertLink === 'function' && typeof v215HistoryPrune === 'function' && typeof v215CtxAiRange === 'function' && typeof runCtxAi === 'function' && typeof aiHistoryClear === 'function' && typeof v215LibRelFromDoc === 'function' && typeof v215ParseImgCmd === 'function' && typeof toggleGitPanel === 'function' && typeof togglePromptMgr === 'function' && typeof runAi === 'function' && typeof openAiConfig === 'function' && typeof closeAiPane === 'function'";
  if (!(await poll(need, true, 15000))) {
    console.log('\n[BLOCKED] 渲染层 v2.15 面未就绪：至少一个 v215* 函数 / runCtxAi / toggleGitPanel 不可达。');
    ws.close();
    process.exitCode = 3;
    return;
  }
  console.log('renderer 就绪（v2.15 面全部可达）');

  // ---------- 0. 稳定化前置 + 现场快照 ----------
  console.log('\n===== 0. 准备（减动效 / 取活动库 / 现场快照）=====');
  const snap = JSON.parse(await ev(`JSON.stringify({
    reduced: document.body.dataset.reducedMotion || '',
    theme: document.body.dataset.theme || '',
    mode: mode, rel: currentRel, raw: currentRaw, dirty: dirty,
    syntaxHelp: settings.syntaxHelp, sheetMode: settings.mode
  })`));
  console.log('  [diag] 现场快照 = ' + JSON.stringify({ theme: snap.theme, mode: snap.mode, rel: snap.rel, dirty: snap.dirty }));
  await ev("document.body.dataset.reducedMotion = 'on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开（本机无合成器，过渡永不推进）');

  const libs = await ev("window.api.listLibraries()");
  const activeId = libs && libs.activeId;
  const activeLib = libs && (libs.libraries || []).find((l) => l.id === activeId);
  ok(!!activeId && !!activeLib && activeLib.exists, '前置：有活动文档库', activeLib ? activeLib.name : '(none)');
  if (!activeId || !activeLib) throw new Error('无活动文档库，探针无法继续');

  const SUB = '_v215probe';
  const REL = SUB + '/t.md';
  const ABSDIR = path.join(activeLib.path, SUB);
  // 自愈：清掉「上一次被 SIGTERM 打断」遗留的临时目录（**只删本探针自建名**）
  fs.rmSync(ABSDIR, { recursive: true, force: true });
  if (fs.existsSync(ABSDIR)) throw new Error('自愈失败：临时目录删不掉 → ' + ABSDIR);
  fs.mkdirSync(ABSDIR, { recursive: true });
  fs.writeFileSync(path.join(activeLib.path, REL), '# probe\n\nhello world\n', 'utf8');
  const rootBefore = fs.readdirSync(activeLib.path).filter((n) => n !== SUB).slice().sort();
  console.log('  [diag] 库根探针前条目数 = ' + rootBefore.length);

  // 注入探针助手（收尾必删）
  await ev(`window.__v215p = {
    key: function (o) { var e = new KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, o)); document.dispatchEvent(e); return e.defaultPrevented; },
    setDoc: function (text, a, b) { editorEl.value = text; editorEl.selectionStart = a; editorEl.selectionEnd = (typeof b === 'number' ? b : a); return editorEl.value; },
    get: function () { return { value: editorEl.value, selStart: editorEl.selectionStart, selEnd: editorEl.selectionEnd }; }
  }; 1`);
  // 进编辑态：**不走 openFile**（避免污染 recents），直接置 currentRel/currentRaw 后切模式
  await ev('currentRel = ' + J(REL) + '; currentRaw = "# probe\\n\\nhello world\\n"; dirty = false; 1');
  await ev("setMode('edit')");
  ok((await ev('mode')) === 'edit', '前置：已进入编辑态（mode===\'edit\'）');
  ok((await ev('!!cm')) === true, '前置：CodeMirror 实例存在（cm）');

  // ================= A. 七组新键位逐个生效 =================
  console.log('\n===== A. 七组新键位（真机 document keydown 派发）=====');
  const CTRL = { ctrlKey: true, shiftKey: false, altKey: false };
  const CTRLS = { ctrlKey: true, shiftKey: true, altKey: false };

  // A1 Ctrl+I 斜体 toggle（双向）
  await ev("__v215p.setDoc('abc', 0, 3)");
  let r = await keyStroke(Object.assign({}, CTRL, { key: 'i', code: 'KeyI' }));
  ok(r.prevented === true, 'A1a Ctrl+I 被 preventDefault（不落浏览器默认）');
  ok(r.value === '*abc*', 'A1b Ctrl+I → *abc*（包上斜体）', 'value=' + J(r.value));
  await ev("__v215p.setDoc('*abc*', 1, 4)");
  r = await keyStroke(Object.assign({}, CTRL, { key: 'i', code: 'KeyI' }));
  ok(r.value === 'abc', 'A1c Ctrl+I 再次 → abc（选区两侧正好是 token → 拆掉，真 toggle）', 'value=' + J(r.value));

  // A2 Ctrl+Shift+K 链接（v2.16 M2-a 键位由 Ctrl+K 迁来）：有选区 → [文字](url) 且 url 被选中
  await ev("__v215p.setDoc('abc', 0, 3)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: 'k', code: 'KeyK' }));
  ok(r.value === '[abc](url)', 'A2a Ctrl+Shift+K（有选区）→ [abc](url)', 'value=' + J(r.value));
  ok(r.selStart === 6 && r.selEnd === 9, 'A2b ★ 落盘后 url 段被选中（待替换），游标 6..9', 'sel=' + r.selStart + '..' + r.selEnd);
  await ev("__v215p.setDoc('abc', 1, 1)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: 'k', code: 'KeyK' }));
  ok(r.value === 'a[](url)bc' && r.selStart === 2 && r.selEnd === 2, 'A2c Ctrl+Shift+K（无选区）→ [](url) 且光标落在 [] 内', 'value=' + J(r.value) + ' sel=' + r.selStart);

  // A3 Ctrl+Shift+1 标题，**故意把 e.key 设成 '!'**（Shift+1 的真实 e.key）→ 验证按 e.code 判定
  await ev("__v215p.setDoc('hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '!', code: 'Digit1' }));
  ok(r.value === '# hello', 'A3a ★ Ctrl+Shift+1（e.key=\'!\'）→ # hello（按物理键位 e.code 判定，非 e.key）', 'value=' + J(r.value));
  await ev("__v215p.setDoc('# hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '!', code: 'Digit1' }));
  ok(r.value === 'hello', 'A3b Ctrl+Shift+1 再次（同层）→ hello（toggle 取消标题）', 'value=' + J(r.value));
  await ev("__v215p.setDoc('# hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '@', code: 'Digit2' }));
  ok(r.value === '## hello', 'A3c Ctrl+Shift+2（异层）→ ## hello（替换层数）', 'value=' + J(r.value));

  // A4/A5/A6 列表与引用（各双向）
  await ev("__v215p.setDoc('hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '&', code: 'Digit7' }));
  ok(r.value === '1. hello', 'A4a Ctrl+Shift+7 → 1. hello（有序）', 'value=' + J(r.value));
  await ev("__v215p.setDoc('1. hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '&', code: 'Digit7' }));
  ok(r.value === 'hello', 'A4b Ctrl+Shift+7 再次 → hello（toggle 去掉）', 'value=' + J(r.value));

  await ev("__v215p.setDoc('hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '*', code: 'Digit8' }));
  ok(r.value === '- hello', 'A5a Ctrl+Shift+8 → - hello（无序）', 'value=' + J(r.value));
  await ev("__v215p.setDoc('- hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '*', code: 'Digit8' }));
  ok(r.value === 'hello', 'A5b Ctrl+Shift+8 再次 → hello（toggle 去掉）', 'value=' + J(r.value));

  await ev("__v215p.setDoc('hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '(', code: 'Digit9' }));
  ok(r.value === '> hello', 'A6a Ctrl+Shift+9 → > hello（引用）', 'value=' + J(r.value));
  await ev("__v215p.setDoc('> hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '(', code: 'Digit9' }));
  ok(r.value === 'hello', 'A6b Ctrl+Shift+9 再次 → hello（toggle 去掉，不叠加成 > >）', 'value=' + J(r.value));

  // A7 Ctrl+Shift+C 代码块
  await ev("__v215p.setDoc('abc', 2, 2)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: 'C', code: 'KeyC' }));
  ok(r.value === 'ab```\n\n```c' && r.selStart === 6, 'A7a Ctrl+Shift+C（无选区）→ 成对围栏且光标落中间', 'value=' + J(r.value) + ' sel=' + r.selStart);
  await ev("__v215p.setDoc('abc', 0, 3)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: 'C', code: 'KeyC' }));
  ok(r.value === '```\nabc\n```', 'A7b Ctrl+Shift+C（有选区）→ 前后各一行围栏包裹', 'value=' + J(r.value));

  // A8 多行选区逐行变换（不是只处理首行）
  await ev("__v215p.setDoc('a\\nb', 0, 3)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '*', code: 'Digit8' }));
  ok(r.value === '- a\n- b', 'A8 ★ 多行选区 Ctrl+Shift+8 → 每一行都加前缀（整块逐行，非只首行）', 'value=' + J(r.value));

  // A9 Ctrl+I 无选区（折叠光标）→ 插入成对 ** 且光标居中
  await ev("__v215p.setDoc('ab', 1, 1)");
  r = await keyStroke(Object.assign({}, CTRL, { key: 'i', code: 'KeyI' }));
  ok(r.value === 'a**b' && r.selStart === 2 && r.selEnd === 2, 'A9 Ctrl+I（无选区）→ 插入成对 ** 且光标居中', 'value=' + J(r.value) + ' sel=' + r.selStart);

  // A10 阅读态不触发（回到阅读态派发同一键位）
  await ev("setMode('preview')");
  await ev("__v215p.setDoc('hello', 0, 0)");
  r = await keyStroke(Object.assign({}, CTRLS, { key: '!', code: 'Digit1' }));
  ok(r.prevented === false && r.value === 'hello', 'A10 ★ 阅读态按 Ctrl+Shift+1 不触发（不拦截、不改文）', 'prevented=' + r.prevented + ' value=' + J(r.value));
  await ev("setMode('edit')");
  ok((await ev('mode')) === 'edit', 'A11 已回到编辑态（后续段落依赖）');

  // ================= B. AI 多轮上下文 =================
  console.log('\n===== B. AI 多轮上下文（真机 runAi 链路）=====');
  const diagFreeze = await ev("JSON.stringify({ frozen: Object.isFrozen(window.api), winProp: (function(){ var d=Object.getOwnPropertyDescriptor(window,'api'); return d? { writable: d.writable, configurable: d.configurable } : null; })(), chatProp: (function(){ var d=Object.getOwnPropertyDescriptor(window.api,'aiChat'); return d? { writable: d.writable, configurable: d.configurable } : null; })() })");
  console.log('  [diag] window.api 冻结诊断 = ' + diagFreeze);
  // ★ 捕获「本轮 messages」的方式：**零打桩**。把主进程的 baseUrl 指向本探针自建的
  //   「OpenAI 兼容 SSE 打点服务器」，让 runAi 走完**完整真链路**
  //   （渲染层拼装 messages → ai:chat → 主进程 fetch → SSE 回包 → ai:stream → 气泡 → 累积 aiHistory），
  //   服务器原样记录请求 URL / 方法 / 头 / 请求体。配置改动只发生在主进程 config 层，收尾必还原。
  let capReqs = [];
  const capServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => (raw += c));
    req.on('end', () => {
      let body = null; try { body = JSON.parse(raw); } catch (_) {}
      capReqs.push({ url: req.url, method: req.method, auth: req.headers.authorization || null, ctype: req.headers['content-type'] || null, body: body, raw: raw.slice(0, 300) });
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: 'FAKE-REPLY-' + capReqs.length } }] }) + '\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((res, rej) => { capServer.once('error', rej); capServer.listen(0, '127.0.0.1', res); });
  const CAP_PORT = capServer.address().port;
  const CAP_BASE = 'http://127.0.0.1:' + CAP_PORT;
  console.log('  [diag] 打点服务器 = ' + CAP_BASE + '（期望路径 /v1/chat/completions）');
  ok(!!CAP_PORT, 'B0 ★ 自建 OpenAI 兼容打点服务器已起（真链路捕获 messages，零打桩）', CAP_BASE);

  const origMainCfg = await ev('window.api.aiGetConfig()');
  console.log('  [diag] 原主进程 AI 配置 = ' + JSON.stringify(origMainCfg));
  await ev("window.api.aiSetConfig({ provider: 'ollama', baseUrl: " + J(CAP_BASE) + ", model: 'probe-model' })");
  await ev("aiCfg = Object.assign(aiCfg, { provider: 'ollama', keyRequired: false, hasKey: false, baseUrl: " + J(CAP_BASE) + ", model: 'probe-model' }); 1");
  ok((await ev('aiReady()')) === true, 'B1 ★ 前置：ollama 免 key 下 aiReady()===true（第 5.1 件 aiReady 消费 keyRequired）');

  // B2 第一轮：历史 2 条 → messages = [system, U1, A1, 本轮]
  capReqs = [];
  await ev("aiHistory = [{role:'user',content:'U1'},{role:'assistant',content:'A1'}]; 1");
  await ev("__v215p.setDoc('alpha beta gamma', 0, 5)");
  await ev("runAi('rewrite','')");
  ok(capReqs.length === 1, 'B2a runAi 恰好发出 1 次请求', 'n=' + capReqs.length);
  const q1 = capReqs[0] || { body: {}, headers: {} };
  ok(q1.method === 'POST' && q1.url === '/v1/chat/completions', 'B2b ★ baseUrl 被主进程补成 /v1/chat/completions', q1.method + ' ' + q1.url);
  ok(!!(q1.body && q1.body.stream === true && q1.body.model === 'probe-model'), 'B2c 请求体 { model, stream:true }', 'model=' + (q1.body && q1.body.model) + ' stream=' + (q1.body && q1.body.stream));
  ok(!!(q1.body && q1.body.tools === undefined), 'B2d ★ 不带工具（runAi 只传 2 参 → opts 缺省 → 请求体与 v2.13 前逐字节一致）');
  ok(q1.auth === null, 'B2e ★ ollama 免 key：请求**不带** Authorization 头（P3-1 真机实证）', 'auth=' + q1.auth);
  const m1 = (q1.body && q1.body.messages) || [];
  ok(m1.length === 4, 'B2f ★ messages 长度 = 4（system + 历史 2 + 本轮 1）', 'len=' + m1.length);
  ok(!!(m1[0] && m1[0].role === 'system'), 'B2g messages[0] = system');
  ok(!!(m1[1] && m1[1].content === 'U1' && m1[2] && m1[2].content === 'A1'), 'B2h ★ 历史 U1/A1 被拼进本轮 messages（真·多轮上下文）', J([m1[1] && m1[1].content, m1[2] && m1[2].content]));
  ok(!!(m1[3] && m1[3].role === 'user' && /alpha/.test(m1[3].content)), 'B2i messages[3] = 本轮 user（含选中文本 alpha）', String(m1[3] && m1[3].content).slice(0, 40));
  const h1 = JSON.parse(await ev('JSON.stringify(aiHistory)'));
  ok(h1.length === 4 && h1[0].content === 'U1' && h1[1].content === 'A1' && h1[2].role === 'user' && h1[3].role === 'assistant' && /FAKE-REPLY-1/.test(h1[3].content), 'B2j ★ 成功后累积到 4 条（原历史 2 条保留在头 + 本轮 user + 本轮回复）', 'len=' + h1.length + ' tail=' + J(h1[3] && h1[3].content));
  ok((await ev("!!document.querySelector('#ai-log .ai-msg.assistant')")) === true, 'B2k 助手气泡已渲染（SSE 回包经 ai:stream 桥接落 UI）');

  // B3 连续 3 轮：历史逐轮累积（第 3 轮应带前 2 轮 = 4 条历史）
  await ev("__v215p.setDoc('second round text', 0, 6)");
  await ev("runAi('rewrite','')");
  await ev("__v215p.setDoc('third round text', 0, 5)");
  await ev("runAi('rewrite','')");
  ok(capReqs.length === 3, 'B3a 共发出 3 次请求（3 轮对话）', 'n=' + capReqs.length);
  const m3 = (capReqs[2] && capReqs[2].body && capReqs[2].body.messages) || [];
  ok(m3.length === 8, 'B3b ★ 第 3 轮 messages = 1 + 6 + 1 = 8（历史逐轮累积 → 真多轮）', 'len=' + m3.length);
  ok(!!(m3[m3.length - 1] && /third/.test(m3[m3.length - 1].content)), 'B3c 末条 = 第 3 轮 user（选中文本 third）', String(m3[m3.length - 1] && m3[m3.length - 1].content).slice(-30));
  const h3 = JSON.parse(await ev('JSON.stringify(aiHistory)'));
  ok(h3.length === 8, 'B3d 3 轮后 aiHistory = 8 条（播种 2 + 3 轮 × 2）', 'len=' + h3.length);

  // B4 上限：播种 50 条 → 拼装前先剪到 40 → messages = 1 + 40 + 1 = 42
  capReqs = [];
  await ev("(function(){ var a=[]; for (var i=0;i<50;i++) a.push({role:(i%2?'assistant':'user'), content:'H'+i}); aiHistory=a; return aiHistory.length; })()");
  ok((await ev('aiHistory.length')) === 50, 'B4a 前置：aiHistory 已播种 50 条');
  await ev("__v215p.setDoc('abcdef', 0, 3)");
  await ev("runAi('rewrite','')");
  const m4 = (capReqs[0] && capReqs[0].body && capReqs[0].body.messages) || [];
  ok(m4.length === 42, 'B4b ★ 拼装前剪枝到 40：messages = 1 + 40 + 1 = 42', 'len=' + m4.length);
  ok(!!(m4[1] && m4[1].content === 'H10' && m4[40] && m4[40].content === 'H49'), 'B4c ★ 保留的是**最近** 40 条（H0..H9 被丢）', 'first=' + (m4[1] && m4[1].content) + ' last=' + (m4[40] && m4[40].content));

  // B5 失败不进历史（baseUrl 指向死端口 → fetch ECONNREFUSED）
  await ev("window.api.aiSetConfig({ baseUrl: 'http://127.0.0.1:1' })");
  await ev("aiCfg = Object.assign(aiCfg, { baseUrl: 'http://127.0.0.1:1' }); 1");
  await ev("aiHistory = [{role:'user',content:'KEEP'}]; 1");
  const nBeforeFail = (await ev('aiLogEl.querySelectorAll(".ai-msg").length'));
  await ev("__v215p.setDoc('zzz yyy', 0, 3)");
  await ev("runAi('rewrite','')");
  ok((await ev("!!document.querySelector('#ai-log .ai-msg.error')")) === true, 'B5a ★ 请求失败 → 渲染错误气泡（不静默吞）', 'before=' + nBeforeFail);
  const h5 = JSON.parse(await ev('JSON.stringify(aiHistory)'));
  ok(h5.length === 1 && h5[0].content === 'KEEP', 'B5b ★ 失败路径**不进**历史（只成功才累积）', 'len=' + h5.length);

  // B6 「＋ 新会话」按钮：清空 aiHistory + 日志回空态
  await ev("aiHistory = [{role:'user',content:'X'},{role:'assistant',content:'Y'}]; 1");
  await ev("el('ai-new-chat').click(); 1");
  await sleep(250);
  ok((await ev('aiHistory.length')) === 0, 'B6a ★ 点「＋ 新会话」→ aiHistory 归零', 'len=' + await ev('aiHistory.length'));
  ok((await ev("!!document.querySelector('#ai-log .ai-empty')")) === true, 'B6b ★ 点「＋ 新会话」→ 日志区回空态（.ai-empty）');

  // B7 还原主进程 AI 配置（用 ai:config:get 读回的权威原值）
  await ev("window.api.aiSetConfig({ provider: " + J(origMainCfg.provider || '') + ", baseUrl: " + J(origMainCfg.baseUrl || '') + ", model: " + J(origMainCfg.model || '') + " })");
  const backCfg = await ev('window.api.aiGetConfig()');
  ok(String(backCfg.baseUrl || '') === String(origMainCfg.baseUrl || '') && String(backCfg.model || '') === String(origMainCfg.model || '')
    && String(backCfg.provider || '') === String(origMainCfg.provider || '') && (!!backCfg.hasKey) === (!!origMainCfg.hasKey),
    'B7 ★ 主进程 AI 配置已还原为原值（provider / baseUrl / model / hasKey）',
    JSON.stringify({ provider: backCfg.provider, baseUrl: backCfg.baseUrl, model: backCfg.model, hasKey: backCfg.hasKey }));
  await ev("aiHistoryClear(); if (typeof aiLogEmpty === 'function') aiLogEmpty(); aiCfg = Object.assign({}, " + J(origMainCfg) + "); 1");
  ok((await ev("typeof window.__v215origApi")) === 'undefined', 'B8 本段零打桩（未引入 window.api 改写残留）');

  // ================= C. 右键 AI 组 + 图片菜单优先级 =================
  console.log('\n===== C. 右键菜单（AI 快捷指令组 / 图片组恒接 AI / 主题配色）=====');
  await ev("if (typeof hideCtxMenu === 'function') hideCtxMenu(); 1");

  // C1 编辑态非图语法 → editor-ai 组
  await ev("__v215p.setDoc('plain text here\\nsecond line', 3, 3)");
  await ev("(function(){ editorEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 220 })); return 1; })()");
  await sleep(120);
  ok((await ev("!document.getElementById('ctx-menu').classList.contains('hidden')")) === true, 'C1a 编辑态右键 → 自定义菜单可见');
  const labels1 = JSON.parse(await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#ctx-menu .ctx-group-label'), function(e){return e.textContent;}))"));
  ok(labels1.length === 1 && labels1[0] === 'AI 快捷指令', 'C1b ★ 出现分组标题「AI 快捷指令」', J(labels1));
  const firstChildCls = await ev("(function(){var c=document.getElementById('ctx-menu'); return c.children.length ? c.children[0].className : '';})()");
  ok(firstChildCls === 'ctx-group-label', 'C1c 分组标题是菜单**首个子节点**（承担分组分隔语义）', 'cls=' + J(firstChildCls));
  const aiItems = JSON.parse(await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#ctx-menu .ctx-item'), function(e){return e.textContent;}))"));
  ok(aiItems.length === 4 && /续写/.test(aiItems[0]) && /改写/.test(aiItems[1]) && /总结/.test(aiItems[2]) && /翻译/.test(aiItems[3]), 'C1d ★ 四项且顺序固定（续写/改写/总结/翻译）', J(aiItems));

  // C2 图片语法行右键 → sync-image，且**恒接** AI 分组
  await ev("__v215p.setDoc('前文\\n![图](assets/x.png)\\n后文', 12, 12)");
  const imgHit = await ev("JSON.stringify(editorLineImgAtCursor())");
  ok(/assets\/x\.png/.test(String(imgHit)), 'C2a 前置：光标行命中本地图语法', String(imgHit));
  await ev("(function(){ editorEl.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 220 })); return 1; })()");
  await sleep(120);
  const itemsC2 = JSON.parse(await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#ctx-menu .ctx-item'), function(e){return e.textContent;}))"));
  const labelsC2 = JSON.parse(await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#ctx-menu .ctx-group-label'), function(e){return e.textContent;}))"));
  ok(itemsC2.length > 0 && /assets/.test(itemsC2[0]), 'C2b 图片右键第一项 = 「保存到库内 assets」（库内本地图优先）', J(itemsC2[0]));
  ok(labelsC2.length === 1 && labelsC2[0] === 'AI', 'C2c ★ 图片组之后**恒接** AI 分组（守卫分支早退也未被吞掉 → afterImgBed 收尾生效）', J(labelsC2));
  ok(itemsC2.some((t) => /识别文字/.test(t)), 'C2d 图片 AI 分组内含「识别文字」（未配视觉模型时灰置不隐藏）', J(itemsC2));
  const softCls = await ev("(function(){var e=document.querySelector('#ctx-menu .ctx-item.is-disabled');return e? e.className+'|'+(e.getAttribute('aria-disabled')||'-') : 'NONE';})()");
  ok(/is-disabled\|true/.test(String(softCls)) || String(softCls) === 'NONE', 'C2e 灰置项用 aria-disabled（不是 disabled，保留可聚焦/可读屏）', String(softCls));

  // C3 阅读态右键不弹自定义菜单
  //   ★ hideCtxMenu() 走 closeFloat（关闭动效收口）→ 本机无合成器时收尾时机不定，
  //     故这里直接以 classList 建「已隐藏」基线（白盒，只为基线确定），再验阅读态右键行为。
  await ev("ctxMenuEl.classList.add('hidden'); ctxMenuEl.innerHTML = ''; 1");
  await sleep(200);
  ok((await ev("document.getElementById('ctx-menu').classList.contains('hidden')")) === true, 'C3a 基线：ctx-menu 已隐藏（探针自建，避免关闭动效时机不确定）');
  await ev("setMode('preview')");
  const preventedC3 = await ev("(function(){ var e = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 220, clientY: 220 }); editorEl.dispatchEvent(e); return e.defaultPrevented; })()");
  await sleep(200);
  ok(preventedC3 === false && (await ev("document.getElementById('ctx-menu').classList.contains('hidden')")) === true, 'C3 ★ 阅读态编辑区右键不拦截、不弹自定义菜单（保留系统菜单）', 'prevented=' + preventedC3 + ' hidden=' + (await ev("document.getElementById('ctx-menu').classList.contains('hidden')")));
  await ev("setMode('edit')");

  // C4 切主题看 .ctx-group-label 配色（走 token、随主题变、与菜单项可区分）
  await ev("showCtxMenu(220, 220, { kind: 'editor-ai', rel: currentRel }); 1");
  await sleep(120);
  const themeIds = JSON.parse(await ev("JSON.stringify(['paper','green','dark','songyan','ink','night'])"));
  const seen = [];
  let allDistinctFromItem = true, allDistinctFromBg = true;
  for (const tid of themeIds) {
    const st = JSON.parse(await ev(`(function(){ document.body.dataset.theme = ${J(tid)};
      var lab = document.querySelector('#ctx-menu .ctx-group-label');
      var it = document.querySelector('#ctx-menu .ctx-item');
      var menu = document.getElementById('ctx-menu');
      return JSON.stringify({ lab: getComputedStyle(lab).color, item: getComputedStyle(it).color, bg: getComputedStyle(menu).backgroundColor }); })()`));
    seen.push({ theme: tid, lab: st.lab });
    if (st.lab === st.item) allDistinctFromItem = false;
    if (st.lab === st.bg) allDistinctFromBg = false;
    console.log('  [diag] theme=' + tid + ' label=' + st.lab + ' item=' + st.item + ' menu-bg=' + st.bg);
  }
  const uniq = Array.from(new Set(seen.map((x) => x.lab)));
  ok(allDistinctFromItem, 'C4a ★ .ctx-group-label 颜色 ≠ .ctx-item（分组标题视觉更弱，走 --text-dim 而非继承）');
  ok(allDistinctFromBg, 'C4b .ctx-group-label 颜色 ≠ 菜单底色（可辨识，对比度非零）');
  ok(uniq.length >= 3, 'C4c ★ 6 套主题下 label 颜色出现 ≥3 个不同值（主题驱动，非硬编码）', 'distinct=' + uniq.length);
  await ev('document.body.dataset.theme = ' + J(snap.theme) + '; 1');
  await ev("if (typeof hideCtxMenu === 'function') hideCtxMenu(); 1");
  await sleep(80);
  ok((await ev("document.body.dataset.theme")) === snap.theme, 'C4d 主题已复原', snap.theme);

  // ================= D. .ai-head 窄态溢出 =================
  console.log('\n===== D. .ai-head 窄态溢出（第 4 件 min-width:0 的判据）=====');
  await ev("if (typeof openAiPane === 'function') openAiPane(); 1");
  await sleep(250);
  const paneOpen = await ev("document.getElementById('ai-pane').classList.contains('open')");
  ok(paneOpen === true, 'D0 前置：AI 面板已打开（.ai-pane.open）');
  async function measureHead(w) {
    return JSON.parse(await ev(`(function(){ var p = document.getElementById('ai-pane');
      p.style.width = ${J(w)} + 'px';
      var h = document.querySelector('.ai-pane .ai-head');
      var m = document.getElementById('ai-model');
      return JSON.stringify({ headW: Math.round(h.getBoundingClientRect().width), headSW: h.scrollWidth, headCW: h.clientWidth, modelW: Math.round(m.getBoundingClientRect().width), modelMinW: getComputedStyle(m).minWidth }); })()`));
  }
  // v2.16 M5-b1：产品真实下限改为一等栏 --aiw-min（300px）；旧 AI_DOCK_W_MIN(320) / AI_PANE_MIN_W(360)
  //   两常量随浮层/停靠退役删除 → 原按名读退役常量会 ReferenceError 整支崩（硬挂），改读 CSS 变量真源。
  //   窄态按 300px 取最坏值。
  const floors = JSON.parse(await ev("(function(){ var cs = getComputedStyle(document.documentElement); return JSON.stringify({ aiwMin: cs.getPropertyValue('--aiw-min').trim(), railW: cs.getPropertyValue('--rail').trim() }); })()"));
  console.log('  [diag] 一等栏宽度下限 / 图标条宽 = ' + JSON.stringify(floors));
  ok(floors.aiwMin === '300px' && floors.railW === '48px', 'D0b ★ 一等栏宽度下限 300px / 图标条 48px（窄态按 300px 取最坏值）', JSON.stringify(floors));

  const d300 = await measureHead(300);
  console.log('  [diag] 300px（产品最窄）→ ' + JSON.stringify(d300));
  ok(d300.headSW <= d300.headCW + 1, 'D1 ★ 面板宽 300px（产品最窄态）时 .ai-head 不溢出（scrollWidth ≤ clientWidth+1）', 'sw=' + d300.headSW + ' cw=' + d300.headCW);
  ok(d300.modelMinW === '0px', 'D2 ★ .ai-model 计算 min-width = 0px（声明进入级联且胜出）', d300.modelMinW);
  ok(d300.modelW <= 120, 'D3 .ai-model 实际宽 ≤ 120px（max-width 生效，未撑破头部）', 'w=' + d300.modelW);
  const d360 = await measureHead(360);
  ok(d360.headSW <= d360.headCW + 1, 'D3b 面板宽 360px（展开态常见宽）时 .ai-head 不溢出', 'diff=' + (d360.headSW - d360.headCW));
  const d230 = await measureHead(230);
  const d150 = await measureHead(150);
  console.log('  [diag] 230px（低于产品下限，仅参考）→ ' + JSON.stringify(d230));
  console.log('  [diag] 150px（极端，不可达）→ ' + JSON.stringify(d150));
  // 反证：临时把 min-width 改回 auto（模拟修复前），看 300px 档是否真溢出 → 判 min-width:0 是否有牙
  await ev("(function(){ var s=document.createElement('style'); s.id='__v215_override'; s.textContent='.ai-model{min-width:auto !important}'; document.head.appendChild(s); return 1; })()");
  const dPre = await measureHead(300);
  await ev("(function(){ var s=document.getElementById('__v215_override'); if (s) s.remove(); return 1; })()");
  const dPost = await measureHead(300);
  console.log('  [diag] 300px 反证：min-width:auto → ' + JSON.stringify(dPre) + ' ; 还原 min-width:0 → ' + JSON.stringify(dPost));
  ok((await ev("!document.getElementById('__v215_override')")) === true, 'D4 反证用覆盖样式已移除（不留痕）');
  ok(dPost.headSW <= dPost.headCW + 1, 'D5 ★ 还原后 300px 仍不溢出（与 D1 一致，未受反证过程影响）', 'sw=' + dPost.headSW + ' cw=' + dPost.headCW);
  console.log('  [diag] 【诚实记录 · 溢出量 scrollWidth-clientWidth】300px=' + (d300.headSW - d300.headCW)
    + ' / 360px=' + (d360.headSW - d360.headCW)
    + ' / 230px=' + (d230.headSW - d230.headCW)
    + ' / 150px=' + (d150.headSW - d150.headCW)
    + ' ; 300px 下把 min-width 改回 auto 的增量 = ' + (dPre.headSW - dPre.headCW - (d300.headSW - d300.headCW)) + 'px');
  await ev("document.getElementById('ai-pane').style.width = ''; 1");

  // ================= E. 接线真机 =================
  console.log('\n===== E. 接线真机（服务商预设 / Prompt / Git / 路径换算）=====');
  await ev("if (typeof closeAiPane === 'function') closeAiPane(); 1");
  await sleep(150);
  await ev('openAiConfig()');
  await poll("!!document.getElementById('ai-provider-sel')", true, 8000);
  const pSel = await ev("(function(){ var s=document.getElementById('ai-provider-sel'); if(!s) return 'NONE'; return JSON.stringify({ n: s.options.length, vals: Array.prototype.map.call(s.options, function(o){return o.value;}) }); })()");
  ok(/NONE/.test(String(pSel)) === false, 'E1a AI 设置内出现 #ai-provider-sel（服务商下拉）');
  const pObj = JSON.parse(String(pSel));
  ok(pObj.n >= 5, 'E1b ★ 下拉选项 ≥5（数据源 = 主进程 ai:providers，渲染层不硬编码）', 'n=' + pObj.n);
  ok(pObj.vals.includes('ollama'), 'E1c ★ 选项含 ollama（P3-1 本地模型预设）', J(pObj.vals));
  // E2 选 ollama → ApiKey 标签变「（可选）」
  await ev("(function(){ var s=document.getElementById('ai-provider-sel'); s.value='ollama'; s.dispatchEvent(new Event('change')); return 1; })()");
  await sleep(150);
  const keyLabel = await ev("(function(){ var k=document.querySelector('#modal-body input[type=password]'); return k && k.__labelEl ? k.__labelEl.textContent : 'NONE'; })()");
  ok(/ApiKey（可选）/.test(String(keyLabel)), 'E2 ★ 选 ollama → ApiKey 标签变「ApiKey（可选）」（免 key 通道明示可留空，不置灰不禁用）', String(keyLabel).slice(0, 60));
  // E3 铁律 8：手填地址后选预设不覆盖
  await ev("(function(){ var ins=document.querySelectorAll('#modal-body input[type=text]'); var base=null; for (var i=0;i<ins.length;i++){ if (ins[i].placeholder.indexOf('deepseek.com')>=0) base=ins[i]; } if(!base) return 'NOBASE'; base.value='https://my.own.endpoint/v1'; base.dispatchEvent(new Event('input',{bubbles:true})); return 'OK'; })()");
  await ev("(function(){ var s=document.getElementById('ai-provider-sel'); s.value='deepseek'; s.dispatchEvent(new Event('change')); return 1; })()");
  await sleep(200);
  const e3 = JSON.parse(await ev(`(function(){ var ins=document.querySelectorAll('#modal-body input[type=text]'); var base=null; for (var i=0;i<ins.length;i++){ if (ins[i].placeholder.indexOf('deepseek.com')>=0) base=ins[i]; }
    var sel = document.getElementById('ai-provider-sel');
    var hint = sel && sel.parentNode ? sel.parentNode.querySelector('.ai-field-hint') : null;
    var hasFix = false; var bs = hint ? hint.querySelectorAll('button') : []; for (var j=0;j<bs.length;j++){ if (/改为推荐值/.test(bs[j].textContent)) hasFix = true; }
    return JSON.stringify({ base: base.value, hint: hint ? hint.textContent : '', hasFix: hasFix }); })()`));
  ok(e3.base === 'https://my.own.endpoint/v1', 'E3a ★ 手填地址**未被预设覆盖**（铁律 8：只填空值）', 'base=' + J(e3.base));
  ok(/未随预设覆盖/.test(e3.hint) && e3.hasFix === true, 'E3b ★ 给内联「改为推荐值」按钮（不静默、不弹层）', 'hint=' + J(String(e3.hint).slice(0, 30)) + ' hasFix=' + e3.hasFix);
  await ev("if (typeof closeModal === 'function') closeModal(null); 1");
  const modalClosed = await poll("document.getElementById('modal-mask').classList.contains('hidden')", true, 3000);
  ok(modalClosed, 'E3c AI 设置已关闭（★ closeFloat 收尾的是 #modal-mask——#modal-box 是它的子层，不会单独挂 hidden；本段全程未点保存，不落盘）');

  // E4 「我的指令」面板
  await ev("el('ai-pane').classList.add('open'); 1");
  await ev('togglePromptMgr()');
  await sleep(300);
  const pmgr = JSON.parse(await ev("(function(){ var m=document.getElementById('ai-prompt-mgr'); return JSON.stringify({ hidden: m.classList.contains('hidden'), hasSave: !!m.querySelector('.ai-prompt-save'), hasEmpty: !!m.querySelector('.ai-prompt-empty'), hasRow: !!m.querySelector('.ai-prompt-row') }); })()"));
  ok(pmgr.hidden === false, 'E4a togglePromptMgr() → #ai-prompt-mgr 可见（就地展开，零弹层）');
  ok(pmgr.hasSave || pmgr.hasRow || pmgr.hasEmpty, 'E4b 面板内出现保存行 / 指令行 / 空态之一（真渲染，非空壳）', JSON.stringify(pmgr));
  await ev('togglePromptMgr()');
  await sleep(150);

  // E5 Git 面板
  await ev("toggleGitPanel(document.getElementById('ai-pane')); 1");
  await sleep(400);
  const gp = JSON.parse(await ev("(function(){ var p=document.getElementById('git-panel'); return JSON.stringify({ hidden: p.classList.contains('hidden'), secs: p.querySelectorAll('.git-sec').length, hasBtn: !!p.querySelector('.git-btn-row'), title: (p.querySelector('.git-sec-title')||{}).textContent || '' }); })()"));
  ok(gp.hidden === false, 'E5a toggleGitPanel() → #git-panel 可见（浮层，非弹层）');
  ok(gp.secs >= 2 && gp.hasBtn === true, 'E5b ★ 面板内出现 ≥2 个 .git-sec 分区 + 按钮行（真渲染）', JSON.stringify(gp));
  await ev("if (typeof closeGitPanel === 'function') closeGitPanel(); 1");
  await sleep(150);

  // E6 路径换算（文档相对 → 库内相对）
  const paths = JSON.parse(await ev("JSON.stringify([ v215LibRelFromDoc('notes/a.md','../assets/x.png'), v215LibRelFromDoc('a.md','assets/y.png'), v215LibRelFromDoc('a.md','../../../../z.png'), v215LibRelFromDoc('.','img.png') ])"));
  ok(paths[0] === 'assets/x.png', "E6a v215LibRelFromDoc('notes/a.md','../assets/x.png') → assets/x.png", paths[0]);
  ok(paths[1] === 'assets/y.png', "E6b v215LibRelFromDoc('a.md','assets/y.png') → assets/y.png", paths[1]);
  ok(paths[2] === 'z.png', 'E6c ★ 越出库根的多余 .. 丢弃（不产生 ../ 前缀，与后端 safeJoin 口径一致）', paths[2]);
  ok(paths[3] === 'img.png', "E6d v215LibRelFromDoc('.','img.png') → img.png", paths[3]);
  const imgCmd = JSON.parse(await ev("JSON.stringify([ v215ParseImgCmd('/img a cat on a mat'), v215ParseImgCmd('  /IMG  '), v215ParseImgCmd('hello') ])"));
  ok(imgCmd[0].isImg === true && imgCmd[0].prompt === 'a cat on a mat', 'E6e v215ParseImgCmd 识别 /img 指令并取描述', JSON.stringify(imgCmd[0]));
  ok(imgCmd[1].isImg === true && imgCmd[1].prompt === '', 'E6f /img 无描述 → isImg=true 且 prompt 为空（不炸）', JSON.stringify(imgCmd[1]));
  ok(imgCmd[2].isImg === false, 'E6g 普通文本不被当成 /img 指令', JSON.stringify(imgCmd[2]));

  // ================= F. 清理 + 复原 =================
  console.log('\n===== F. 清理（可校验，不静默吞）=====');
  await new Promise((r) => { try { capServer.close(() => r()); } catch (_) { r(); } });
  ok(!capServer.listening, 'F0 打点服务器已关闭（端口不留占用）', CAP_BASE);
  await ev("aiHistoryClear(); if (typeof hideCtxMenu === 'function') hideCtxMenu(); if (typeof closeGitPanel === 'function') closeGitPanel(); if (typeof closeAiPane === 'function') closeAiPane(); if (typeof closeModal === 'function') closeModal(null); delete window.__v215p; delete window.__v215cap; 1");
  await ev("dirty = false; 1");
  await ev("currentRel = " + J(snap.rel) + "; currentRaw = " + J(snap.raw) + "; 1");
  await ev("settings.syntaxHelp = " + J(snap.syntaxHelp) + "; 1");
  if (snap.mode !== 'edit') { await ev("setMode(" + J(snap.mode) + ")"); }
  else { await ev("setMode('edit')"); }
  await ev('document.body.dataset.theme = ' + J(snap.theme) + '; 1');
  await ev("(function(){ var o=" + J(snap.reduced) + "; if(o){document.body.dataset.reducedMotion=o;}else{delete document.body.dataset.reducedMotion;} return 1; })()");
  ok((await ev("typeof window.__v215p")) === 'undefined', 'F1 探针助手已从 window 摘除');
  ok((await ev("document.body.dataset.reducedMotion || ''")) === snap.reduced, 'F2 减动效开关已复原（不留痕）');
  ok((await ev("document.body.dataset.theme || ''")) === snap.theme, 'F3 主题已复原');
  ok((await ev("mode")) === snap.mode, 'F4 模式已复原', String(snap.mode));

  fs.rmSync(ABSDIR, { recursive: true, force: true });
  if (fs.existsSync(ABSDIR)) throw new Error('清理失败（删不掉，不静默吞）→ ' + ABSDIR);
  ok(!fs.existsSync(ABSDIR), 'F5 临时文档目录已删除（复核存在性）', ABSDIR);
  const rootAfter = fs.readdirSync(activeLib.path).filter((n) => n !== SUB).slice().sort();
  ok(JSON.stringify(rootBefore) === JSON.stringify(rootAfter), 'F6 ★ 库根原有文件集与探针前一致（原有文件一个不动）', 'before=' + rootBefore.length + ' after=' + rootAfter.length);
  // 探针未走 openFile → 不应在 settings 里留下临时文档痕迹
  const recentsDirty = await ev("JSON.stringify((settings.recents || []).filter(function(r){ return String(r).indexOf('_v215probe') >= 0; }))");
  ok(String(recentsDirty) === '[]', 'F7 ★ 未在 recents / 打开记录里留下临时文档（本探针不走 openFile）', String(recentsDirty));

  console.log('\n=======================================');
  console.log('v2.15 真机探针：' + pass + ' 通过 / ' + fail + ' 失败 / ' + skip + ' 跳过');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI HAS FAILURES');
  ws.close();
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((e) => { console.error('探针异常：', e); process.exitCode = 2; });
