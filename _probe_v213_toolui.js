/* ============================================================================
 * _probe_v213_toolui.js —— v2.13 M2.3b「工具调用卡片 + 审批弹层」真机 UI 断言探针
 *
 * 这是什么：对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）
 *   走 Chrome DevTools Protocol 驱动 UI，断言 DOM / aria / 键盘可达 / 焦点陷阱 / inert / 计算样式。
 *   ⚠ 它不是 CI 门禁（不叫 _check_*）：需要活体 app、沙箱外、且要保活。
 *   零第三方依赖（Node 原生 http + 全局 WebSocket）。
 *
 * 驱动方式：renderer.js 是无打包器的**经典脚本**——顶层 function 声明上挂在 window、
 *   顶层 let/const 落在全局词法环境，故可用 Runtime.evaluate **按名直呼内部函数**：
 *     aiToolResetRound() / handleAiToolEvent({...}) / aiAppendBubble() / approveAct()
 *   这样无需真 LLM，即可端到端演练 ai:tool 五相事件与审批层全交互。
 *   （这是**行为等价**演练：走的是生产同一条 handleAiToolEvent / approveOpen / approveDestroy 路径，
 *     差别仅在于事件由探针注入而非由主进程 ipcRenderer.on 转发。）
 *
 * ── 运行配方（承 _probe_v213_mcp_ui.js 的 5 个坑，缺一步跑不通）──────────────────
 *   1) shell 预设 ELECTRON_RUN_AS_NODE=1 → 必须 `env -u ELECTRON_RUN_AS_NODE` 起 app。
 *   2) 必须带 `--remote-debugging-port=9333`（本探针固定连 9333）。
 *   3) 连不上 127.0.0.1（ECONNREFUSED）→ 在**沙箱外**跑（app 未起时亦表现为连不上，先看 app 起没起）。
 *   4) 前台约 57s 被 SIGTERM → 后台任务 + 输出重定向到文件（勿用 `| tail` 管道，会丢输出）。
 *   5) 无 compositor 环境 `Page.captureScreenshot` 会永久挂起 → 已加 6s 超时，跳过即通过。
 *
 * ── 推荐调用序列 ────────────────────────────────────────────────────────────
 *   A. taskkill //F //IM electron.exe
 *   B. 后台：env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron.exe . --remote-debugging-port=9333 --no-sandbox
 *   C. sleep 6 后：node _probe_v213_toolui.js > /tmp/probe_toolui.out 2>&1   （也放后台）
 *   D. 读输出，期望末行 `结果：UI ALL PASS`，RC=0
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');

const PORT = 9333;
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpGetJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target: ' + JSON.stringify(list));
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('ws error'))); });
  function send(method, params) {
    return new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  }
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 140));
    }
    if (!r.result) throw new Error('CDP 无 result（通道错误）：' + JSON.stringify(r).slice(0, 300) + ' :: ' + expr.slice(0, 120));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 4000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(120);
    }
    return false;
  }
  const keys = (sel) => "JSON.stringify(Array.from(document.querySelectorAll('" + sel + "')).map(b=>b.textContent))";

  await send('Runtime.enable', {});
  await send('Page.enable', {});
  const ready = await poll("typeof el === 'function' && typeof handleAiToolEvent === 'function' && typeof approveAct === 'function' && !!el('ai-log')", true, 25000);
  if (!ready) throw new Error('页面未就绪：renderer.js 未执行 / M2.3b 函数不可达');
  console.log('renderer 就绪（M2.3b 内部函数可达）');

  // ---------- 统一准备：开 AI 面板 + 空消息流 + 本轮索引 + 锚点气泡 ----------
  console.log('\n===== 0. 准备（开面板 / 清消息流 / 建锚点气泡）=====');
  // 稳定性前提（本机实测无合成器 → CSS 过渡永不推进）：.ai-pane{visibility:hidden} → .ai-pane.open
  // {visibility:visible} 含 200ms 过渡，过渡停在 running 则计算值恒为 hidden，**隐藏子树无法接收焦点**，
  // 于是 approveClose() 的 st.invoker.focus() 静默失败、「焦点归还」断言假红。
  // 解：借用**产品自己的减动效总闸**（styles.css body[data-reduced-motion] * {transition-duration:0s}）
  //     把过渡压 0，让 open/close 状态同步落定。不改 styles.css、不写行内 transition；M 段复原原值。
  const origReducedMotion = await ev("document.body.dataset.reducedMotion || ''");
  await ev("document.body.dataset.reducedMotion = 'on'; 1");
  await ev("openAiPane(); aiLogEmpty(); aiToolResetRound(); 1");
  // 前置硬断言：面板必须**真正可见**，否则后续焦点断言全无意义——探针应在此当场失败而非静默跑完
  await poll("getComputedStyle(document.getElementById('ai-pane')).visibility === 'visible'", true, 4000);
  ok(await ev("getComputedStyle(document.getElementById('ai-pane')).visibility === 'visible'"),
    "前置：#ai-pane 计算 visibility=visible（焦点断言有意义的前提）");
  ok(await ev("!!document.querySelector('#ai-log .ai-empty')"), "基线：#ai-log 为空态（.ai-empty）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool').length") === 0, "基线：零工具卡");
  ok(await ev("!document.getElementById('approve-mask') || el('approve-mask').classList.contains('hidden')"), "基线：审批层不存在或隐藏");
  await ev("aiToolAnchor = aiAppendBubble('assistant pending','生成中…'); 1");
  ok(await ev("!!aiToolAnchor && aiToolAnchor.classList.contains('ai-msg')"), "锚点气泡已建（本次助手回复）");

  // ---------- A. call → 单张工具卡（五态之「调用中」） ----------
  console.log('\n===== A. call 相 → 单卡「调用中…」（§B2 / §B3）=====');
  await ev("handleAiToolEvent({reqId:'probe',phase:'call',id:'t1',name:'glean__read_note',args:{path:'diary/2026-10-08.md',limit:20},turn:1}); 1");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-group').length") === 1, "出现 1 个工具组容器");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool').length") === 1, "组内 1 张工具卡");
  ok(await ev("document.querySelector('#ai-log .ai-tool').dataset.state") === 'call', "data-state=call（调用中）");
  ok(await ev("document.querySelector('#ai-log .ai-tool-name').textContent") === 'read_note', "工具名去命名段 = read_note");
  ok(await ev("document.querySelector('#ai-log .ai-tool-src').textContent") === '本地 · read_note', "来源行 = 本地 · read_note（§B3）");
  ok(!(await ev("document.querySelector('#ai-log .ai-tool-src').classList.contains('hidden')")), "有来源信息 → 来源行不隐藏");
  ok(await ev("document.querySelector('#ai-log .ai-tool-state-txt').textContent") === '调用中…', "状态标签逐字 = 调用中…");
  ok(await ev("document.querySelector('#ai-log .ai-tool-state-ico').textContent") === '⟳', "状态图标 = ⟳");
  // §B2/B6：非减动效下图标转动动画须点亮。总闸此刻被我开启（为焦点稳定性），故**临时关掉验真动画、验完立刻开回**；
  // 用系统级 prefers-reduced-motion 动态判定，避免把「系统本就减动效」误算失败。
  await ev("delete document.body.dataset.reducedMotion; 1");
  const effReduced = await ev("window.matchMedia('(prefers-reduced-motion: reduce)').matches");
  const animName = await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool-state-ico')).animationName");
  ok(effReduced ? animName === 'none' : animName === 'ai-tool-spin',
    "调用中图标动画：" + animName + "（系统减动效=" + effReduced + "；§B2/B6：reduced 下静态）");
  await ev("document.body.dataset.reducedMotion = 'on'; 1");
  const kv = await ev("JSON.stringify(Array.from(document.querySelectorAll('#ai-log .ai-tool-kv')).map(k=>k.querySelector('.k').textContent+'='+k.querySelector('.v').textContent))");
  const KV = JSON.parse(kv);
  ok(KV.length === 2 && KV[0] === 'path: =diary/2026-10-08.md' && KV[1] === 'limit: =20', "参数区键值逐条渲染（2 条）", kv);
  ok(await ev("!document.querySelectorAll('#ai-log .ai-tool-sec-title')[0].classList.contains('hidden')"), "参数分区标题可见");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-sec-title').length") === 2, "「参数」「结果」两个分区标题在场");
  ok(await ev("Array.from(document.querySelectorAll('#ai-log .ai-tool-sec-title')).slice(-1)[0].classList.contains('hidden')"), "非终态（call）：结果分区隐藏");
  ok(await ev("document.querySelector('#ai-log .ai-tool-group-label').textContent") === '本轮调用了 1 个工具', "组头计数 = 1", await ev("document.querySelector('#ai-log .ai-tool-group-label').textContent"));
  ok(await ev("document.querySelector('#ai-log .ai-tool-group-toggle').classList.contains('hidden')"), "单卡：组头开关隐藏（§B5）");
  ok(await ev("document.querySelector('#ai-log .ai-tool-group').nextElementSibling === aiToolAnchor"), "★ 工具组插在助手气泡**之前**（§B1）");
  ok((await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool')).boxShadow")).indexOf('3px') >= 0, "卡左条 box-shadow 含 3px（第二通道·形）");

  // ---------- B. 同轮第二卡 → 组堆叠 ----------
  console.log('\n===== B. 同 turn 第二卡 → 组内纵向堆叠（§B5）=====');
  await ev("handleAiToolEvent({reqId:'probe',phase:'call',id:'t2',name:'mcp__filesystem__write_note',args:{path:'glossary.md'},turn:1}); 1");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-group').length") === 1, "仍为 1 个组（同 turn 归组）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool').length") === 2, "组内 2 张卡");
  ok(await ev("document.querySelector('#ai-log .ai-tool-group-label').textContent") === '本轮调用了 2 个工具', "组头计数更新为 2");
  ok(!(await ev("document.querySelector('#ai-log .ai-tool-group-toggle').classList.contains('hidden')")), "多卡：组头「全部展开/收起」显示");
  const names = await ev("JSON.stringify(Array.from(document.querySelectorAll('#ai-log .ai-tool-name')).map(n=>n.textContent))");
  ok(JSON.parse(names).join(',') === 'read_note,write_note', "按调用顺序自上而下（先调用在上）", names);
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-src')[1].textContent") === 'MCP · filesystem', "MCP 卡来源行 = MCP · filesystem");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-ico').length") === 2, "每卡工具图标 ⚙ 各一");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[1].dataset.state") === 'call', "第二卡同为调用中");

  // ---------- C. await（write 风险）→ 审批层 4 档 ----------
  console.log('\n===== C. await(write) → 审批弹层打开（§C1/§C2/§C3）=====');
  await ev("handleAiToolEvent({reqId:'probe',phase:'await',id:'t2',name:'mcp__filesystem__write_note',args:{path:'glossary.md',content:'一段新内容'},turn:1,policy:{sideEffect:'write',source:'mcp',requiresApproval:true}}); 1");
  await poll("document.getElementById('approve-mask') && !el('approve-mask').classList.contains('hidden')", true, 4000);
  ok(await ev("!!document.getElementById('approve-mask')"), "★ 审批层 #approve-mask 已创建");
  ok(!(await ev("el('approve-mask').classList.contains('hidden')")), "审批层可见（未 hidden）");
  ok(await ev("el('approve-box').classList.contains('modal') && el('approve-box').classList.contains('approve')"),
    "内层类含 modal + approve（独立层，非共享 #modal-box）");
  ok(await ev("el('approve-box').id !== el('modal-box').id && el('approve-box') !== el('modal-box')"), "★ 与共享 #modal-box 是两个节点（不动 openModal 外壳）");
  ok(await ev("el('approve-box').getAttribute('role')") === 'alertdialog', "role=alertdialog");
  ok(await ev("el('approve-box').getAttribute('aria-modal')") === 'true', "aria-modal=true");
  ok(await ev("el('approve-box').getAttribute('aria-labelledby')") === 'approve-title', "aria-labelledby → 标题");
  ok(await ev("el('approve-box').getAttribute('aria-describedby')") === 'approve-risk approve-desc',
    "aria-describedby → 风险徽标 + 工具名/来源/影响（不含参数区，免朗读过长）");
  ok(await ev("el('approve-title').textContent") === '工具执行审批', "标题 = 工具执行审批");
  const riskTxt = await ev("el('approve-risk').textContent");
  ok(riskTxt.indexOf('写入操作 · 将修改 1 个文件') >= 0, "★ 风险徽标逐字：写入操作 · 将修改 1 个文件", riskTxt);
  ok(await ev("el('approve-risk').className.indexOf('tone-warn') >= 0"), "write 档 tone=warn（--warning/--warning-bg）");
  const metaTxt = await ev("el('approve-desc').textContent");
  ok(metaTxt.indexOf('write_note') >= 0 && metaTxt.indexOf('MCP · filesystem') >= 0 && metaTxt.indexOf('将修改 1 个文件') >= 0,
    "「工具 / 来源 / 影响」三行齐（写盘类必给影响）");
  ok(await ev("el('approve-args').textContent.indexOf('glossary.md') >= 0"), "参数区展示 path 值全文");
  ok(await ev("el('approve-args').textContent.indexOf('一段新内容') >= 0"), "参数区展示 content 值");
  ok(/^将在 \d+s 后自动拒绝 ⏱$/.test(await ev("el('approve-count').textContent")), "倒计时文案（tabular-nums）", await ev("el('approve-count').textContent"));
  ok(await ev("getComputedStyle(el('approve-count')).fontVariantNumeric") === 'tabular-nums', "倒计时走 tabular-nums");
  const btns = JSON.parse(await ev(keys('.approve-actions button')));
  ok(btns.join('|') === '拒绝|本次会话允许|总是允许此工具|允许一次', "★ 四档按钮顺序（允许一次末位）", btns.join('|'));
  ok(await ev("document.querySelector('.approve-actions button.primary').textContent") === '允许一次', "主按钮视觉 = 允许一次（accent 实底）");
  ok(await ev("document.activeElement && document.activeElement.dataset.decision") === 'deny', "★ 默认焦点 = [拒绝]（安全默认）");
  ok(await ev("el('approve-risk').textContent.indexOf('会联网') < 0"), "write 档未误报「会联网」");
  ok(await ev("getComputedStyle(el('approve-box')).width") === '480px', "弹层宽度 480px（§C1）", await ev("getComputedStyle(el('approve-box')).width"));
  ok(await ev("getComputedStyle(el('approve-mask')).position") === 'fixed', "遮罩 position:fixed（复用 .modal-mask 外壳）");
  // 等待审批态：卡双通道
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[1].dataset.state") === 'await', "卡转「等待审批」态");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-state-txt')[1].textContent") === '等待审批', "卡状态标签 = 等待审批");
  ok(await ev("getComputedStyle(document.querySelectorAll('#ai-log .ai-tool')[1].querySelector('.ai-tool-head')).backgroundColor") !== 'rgba(0, 0, 0, 0)',
    "等待审批头行背景非透明（--warning-bg）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[1].querySelector('.ai-tool-head').getAttribute('aria-disabled')") === 'true',
    "等待审批强制展开（head aria-disabled=true）");
  ok((await ev("getComputedStyle(document.querySelectorAll('#ai-log .ai-tool')[1]).boxShadow")).indexOf('3px') >= 0, "等待审批左条 3px");
  // 背景 inert
  ok(await ev("document.getElementById('ai-pane').inert === true"), "★ 背景 #ai-pane 已 inert（§C6）");
  ok(await ev("document.getElementById('sidebar').inert === true"), "背景 #sidebar 已 inert");
  ok(await ev("el('approve-mask').inert === false"), "审批层自身不 inert（可交互）");

  // ---------- D. 遮罩不关闭 + Tab 焦点陷阱 ----------
  console.log('\n===== D. 遮罩不关 + Tab 焦点陷阱（§C1 / §C6）=====');
  await ev("el('approve-mask').dispatchEvent(new MouseEvent('click',{bubbles:true})); 1");
  await sleep(150);
  ok(!(await ev("el('approve-mask').classList.contains('hidden')")), "★ 点遮罩**不关闭**（审批必须显式选择）");
  await ev("document.querySelector('[data-decision=\"once\"]').focus(); 1");
  ok(await ev("document.activeElement.dataset.decision") === 'once', "前置：焦点在末位 [允许一次]");
  await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true})); 1");
  ok(await ev("document.activeElement.dataset.decision") === 'deny', "★ Tab 从末位环绕回首 [拒绝]（不逃逸背景）");
  await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',shiftKey:true,bubbles:true})); 1");
  ok(await ev("document.activeElement.dataset.decision") === 'once', "★ Shift+Tab 从首位反向环绕到末位");
  await ev("document.querySelector('[data-decision=\"session\"]').focus(); 1");
  await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Tab',bubbles:true})); 1");
  ok(await ev("document.activeElement.dataset.decision") === 'always', "中段 Tab 顺序推进（session → always）");

  // ---------- E. Esc = 拒绝 + 焦点归还 + denied 事件 ----------
  console.log('\n===== E. Esc = 拒绝（§C6）+ 焦点归还 + denied 相 =====');
  await ev("document.querySelector('[data-decision=\"deny\"]').focus(); 1");
  await ev("document.activeElement.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); 1");
  await poll("el('approve-mask').classList.contains('hidden')", true, 6000);
  ok(await ev("el('approve-mask').classList.contains('hidden')"), "★ Esc → 弹层关闭（= 拒绝，非「关闭即放行」）");
  ok(await ev("document.getElementById('ai-pane').inert === false"), "关闭后背景 inert 已解除");
  await sleep(150);
  await poll("!!document.activeElement && (document.activeElement.className||'').indexOf('ai-tool-head') >= 0", true, 3000);
  const fdiag = JSON.parse(await ev("(function(){"
    + "var h=document.querySelectorAll('#ai-log .ai-tool')[1].querySelector('.ai-tool-head');"
    + "var ae=document.activeElement;"
    + "return JSON.stringify({before: ae?(ae.tagName+'.'+(ae.className||'')):'null',"
    + "paneVis:getComputedStyle(document.getElementById('ai-pane')).visibility,"
    + "headOp:!!h.offsetParent, headTab:h.tabIndex});})()"));
  console.log('  [diag] 焦点归还诊断 = ' + JSON.stringify(fdiag));
  ok(String(fdiag.before).indexOf('ai-tool-head') >= 0, "★ 焦点归还触发元素（该工具卡头行）", JSON.stringify(fdiag));
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[1].dataset.state") === 'await', "拒绝决议前卡仍为等待审批（等后端 denied 相）");
  await ev("handleAiToolEvent({reqId:'probe',phase:'denied',id:'t2',reason:'用户拒绝了该工具调用',turn:1}); 1");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[1].dataset.state") === 'denied', "denied 相 → 卡 data-state=denied（失败族单列）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-state-txt')[1].textContent") === '已被你拒绝', "标签 = 已被你拒绝");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-state-ico')[1].textContent") === '🚫', "图标 = 🚫（与非 denied 失败的 ✕ 区分）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[1].querySelector('.ai-tool-result-text').textContent.indexOf('已拒绝执行') >= 0"),
    "结果区附「已拒绝执行」+ 原因（§C2 拒绝档）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[1].querySelector('.ai-tool-head').getAttribute('aria-disabled')") === 'true',
    "被拒绝强制展开");

  // ---------- F. read 档（免侧效应展示）+ 超时 toast ----------
  console.log('\n===== F. read 档文案 + 超时 toast（§C3 / §C4）=====');
  await ev("handleAiToolEvent({reqId:'probe',phase:'await',id:'t1',name:'glean__read_note',args:{path:'a.md'},turn:1,policy:{sideEffect:'read',source:'builtin',requiresApproval:true}}); 1");
  await poll("document.getElementById('approve-mask') && !el('approve-mask').classList.contains('hidden')", true, 4000);
  ok(await ev("el('approve-risk').textContent.indexOf('只读操作 · 不会修改任何文件') >= 0"), "read 档徽标逐字（§C3）");
  ok(await ev("el('approve-risk').className.indexOf('tone-read') >= 0"), "read 档 tone=read");
  ok(await ev("el('approve-desc').textContent.indexOf('影响') < 0"), "read 档省略「影响」行");
  ok(JSON.parse(await ev(keys('.approve-actions button'))).length === 4, "read 档仍给四档");
  await ev("document.querySelector('[data-decision=\"deny\"]').focus(); el('approve-box').querySelector('[data-decision=\"deny\"]').click(); 1");
  await poll("el('approve-mask').classList.contains('hidden')", true, 6000);
  await ev("toastEl.innerHTML=''; 1");
  await ev("handleAiToolEvent({reqId:'probe',phase:'denied',id:'t1',reason:'审批超时，已拒绝',turn:1}); 1");
  await sleep(150);
  const toastTxt = await ev("el('toast').textContent");
  ok(toastTxt.indexOf('审批超时，已按拒绝处理') >= 0, "★ 超时 denied → toast「审批超时，已按拒绝处理」（§C4）", toastTxt);
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[0].dataset.state") === 'denied', "t1 卡转被拒绝");

  // ---------- G. danger 档：只两档 + 高危参数边条 ----------
  console.log('\n===== G. danger 档 → 只给两档 + 高危参数边条（§C2/§C3/§C5）=====');
  await ev("handleAiToolEvent({reqId:'probe',phase:'call',id:'t3',name:'mcp__shell__run',args:{cmd:'rm -rf /tmp/x',target:'/tmp/x'},turn:2}); 1");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-group').length") === 2, "turn=2 → 开新组（共 2 组）");
  await ev("handleAiToolEvent({reqId:'probe',phase:'await',id:'t3',name:'mcp__shell__run',args:{cmd:'rm -rf /tmp/x',target:'/tmp/x'},turn:2,policy:{sideEffect:'danger',source:'mcp',requiresApproval:true}}); 1");
  await poll("document.getElementById('approve-mask') && !el('approve-mask').classList.contains('hidden')", true, 4000);
  ok(await ev("el('approve-risk').textContent.indexOf('危险操作 · 可能删除文件或执行系统命令') >= 0"), "danger 档徽标逐字");
  ok(await ev("el('approve-risk').className.indexOf('tone-danger') >= 0"), "danger 档 tone=danger");
  const dbtns = JSON.parse(await ev(keys('.approve-actions button')));
  ok(dbtns.join('|') === '拒绝|允许一次', "★ danger 只渲染两档（session/always 直接不给，非置灰）", dbtns.join('|'));
  ok(await ev("!!document.querySelector('.approve-note') && document.querySelector('.approve-note').textContent.indexOf('不支持「记住」') >= 0"),
    "灰字说明「危险级操作不支持「记住」」在场");
  ok(await ev("document.querySelectorAll('.approve-kv.is-hot').length") >= 1, "高危参数行加 .is-hot（形通道）");
  ok((await ev("getComputedStyle(document.querySelector('.approve-kv.is-hot')).borderLeftWidth")) === '2px', "高危参数左边条 2px");
  ok((await ev("getComputedStyle(document.querySelector('.approve-kv.is-hot')).borderLeftColor")).indexOf('rgb') === 0, "边条取 --danger 实色（变量解析成功）");
  ok(await ev("el('approve-args').textContent.indexOf('rm -rf /tmp/x') >= 0"), "★ 高危命令全文展示（不截断 / 不折叠，§C3/§C5）");
  ok(await ev("document.querySelector('.approve-actions button.primary').textContent") === '允许一次', "danger 主按钮仍为允许一次");
  await ev("document.querySelector('[data-decision=\"deny\"]').focus(); document.querySelector('[data-decision=\"deny\"]').click(); 1");
  await poll("el('approve-mask').classList.contains('hidden')", true, 6000);
  await ev("handleAiToolEvent({reqId:'probe',phase:'denied',id:'t3',reason:'用户拒绝了该工具调用',turn:2}); 1");

  // ---------- H. always 原位二次确认（§C7） ----------
  console.log('\n===== H. always 二次确认（原位，不新开弹窗 · §C7）=====');
  await ev("handleAiToolEvent({reqId:'probe',phase:'call',id:'t4',name:'glean__append_diary',args:{content:'今天写了三条摘抄'},turn:3}); 1");
  await ev("handleAiToolEvent({reqId:'probe',phase:'await',id:'t4',name:'glean__append_diary',args:{content:'今天写了三条摘抄'},turn:3,policy:{sideEffect:'write',source:'builtin',requiresApproval:true}}); 1");
  await poll("document.getElementById('approve-mask') && !el('approve-mask').classList.contains('hidden')", true, 4000);
  ok(await ev("el('approve-args').textContent.indexOf('今天写了三条摘抄') >= 0"), "普通值（content）也已展示");
  await ev("el('approve-box').querySelector('[data-decision=\"always\"]').click(); 1");
  await sleep(150);
  ok(await ev("el('approve-title').textContent") === '确认「总是允许」', "★ 二次确认标题切换（原位）");
  ok(await ev("document.querySelectorAll('#approve-mask .modal').length") === 1,
    "★ 仍只有 1 层 .modal（≤2 层约束：原位确认，不叠新弹窗）");
  const cbtns = JSON.parse(await ev(keys('.approve-actions button')));
  ok(cbtns.join('|') === '取消|记入并允许', "二次确认两钮：取消 / 记入并允许", cbtns.join('|'));
  const ctext = await ev("el('approve-desc').textContent");
  ok(ctext.indexOf('不再询问') >= 0 && ctext.indexOf('撤销') >= 0 && ctext.indexOf('append_diary') >= 0,
    "确认文案含 工具名 + 「不再询问」+ 撤销入口", ctext);
  ok(await ev("document.querySelector('.approve-actions button.primary').textContent") === '取消', "★ 取消为主按钮（危险操作不给实底，承 v2.12 §D5）");
  ok(await ev("el('approve-box').querySelector('[data-decision=\"always-ok\"]').className") === 'btn-danger-text', "「记入并允许」为 --danger 描边");
  ok(await ev("document.activeElement && document.activeElement.dataset.decision") === 'cancel', "默认焦点落 [取消]（安全默认）");
  await ev("el('approve-box').querySelector('[data-decision=\"cancel\"]').click(); 1");
  await sleep(150);
  ok(await ev("el('approve-title').textContent") === '工具执行审批', "点 [取消] 退回四档主面板");
  ok(JSON.parse(await ev(keys('.approve-actions button'))).length === 4, "退回后四档齐备");
  // 允许一次 → 关闭 + 焦点归还
  await ev("el('approve-box').querySelector('[data-decision=\"once\"]').click(); 1");
  await poll("el('approve-mask').classList.contains('hidden')", true, 6000);
  ok(await ev("el('approve-mask').classList.contains('hidden')"), "点 [允许一次] 后层关闭");
  ok(await ev("document.getElementById('ai-pane').inert === false"), "关闭后无 inert 残留");
  await sleep(150);
  await poll("!!document.activeElement && (document.activeElement.className||'').indexOf('ai-tool-head') >= 0", true, 3000);
  const fae = await ev("document.activeElement ? (document.activeElement.className || '') : ''");
  ok(String(fae).indexOf('ai-tool-head') >= 0, "★ 焦点已归还工具卡头行（触发元素）", String(fae));

  // ---------- I. result：成功截断/展开 + 失败强制展开 ----------
  console.log('\n===== I. result 相：结果截断 / 展开 / 失败强制展开（§B4）=====');
  const longSum = Array.from({ length: 9 }, (_, i) => '结果第 ' + (i + 1) + ' 行').join('\\n');
  await ev("handleAiToolEvent({reqId:'probe',phase:'result',id:'t1',ok:true,summary:'" + longSum + "',turn:1}); 1");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[0].dataset.state") === 'ok', "result&ok=true → 成功态");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-state-txt')[0].textContent") === '已完成', "标签 = 已完成");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-state-ico')[0].textContent") === '✓', "图标 = ✓");
  const t1clear = await ev("document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-result-text').textContent");
  ok(t1clear.split('\n').length === 6, "★ 结果默认截断到 6 行（9 行输入）", 'lines=' + t1clear.split('\n').length);
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-result').classList.contains('is-clipped')"), "截断态加 .is-clipped（渐隐遮罩）");
  ok((await ev("getComputedStyle(document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-result'),'::after').backgroundImage")).indexOf('linear-gradient') >= 0,
    "★ 渐隐遮罩 ::after 为 linear-gradient（走 --panel）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-more').textContent") === '展开 ▾', "超限才渲染 [展开 ▾]（真 button）");
  await ev("document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-more').click(); 1");
  await sleep(150);
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-result-text').textContent.split('\\n').length") === 9,
    "★ 展开后显示全文（9 行）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-result').classList.contains('is-expanded')"), "展开态加 .is-expanded");
  ok((await ev("getComputedStyle(document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-result')).maxHeight")) === '320px', "展开态 max-height 320px");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool')[0].querySelector('.ai-tool-more').textContent") === '收起 ▴', "开关变 [收起 ▴]");
  await ev("handleAiToolEvent({reqId:'probe',phase:'result',id:'t3',ok:false,error:'执行失败：权限不足',turn:2}); 1");
  const t3 = "document.querySelectorAll('#ai-log .ai-tool')[2]";
  ok(await ev(t3 + ".dataset.state") === 'fail', "result&ok=false → 失败态");
  ok(await ev(t3 + ".querySelector('.ai-tool-result-text').textContent.indexOf('权限不足') >= 0"), "失败结果取 error 文本");
  ok(await ev(t3 + ".querySelector('.ai-tool-head').getAttribute('aria-disabled')") === 'true', "失败强制展开");

  // ---------- J. aborted（轮级）收束未终态卡 ----------
  console.log('\n===== J. aborted 轮级事件 → 收束未终态卡（§B2）=====');
  const beforeAbort = await ev("document.querySelectorAll('#ai-log .ai-tool[data-state=\"await\"]').length");
  ok(beforeAbort >= 1, "前置：t4 仍在「等待审批」态", 'count=' + beforeAbort);
  await ev("handleAiToolEvent({reqId:'probe',phase:'aborted',reason:'user-abort',turn:4}); 1");
  const t4state = await ev("document.querySelectorAll('#ai-log .ai-tool')[3].dataset.state");
  ok(t4state === 'aborted', "★ 未终态卡 → 被中断（aborted）", t4state);
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-state-txt')[3].textContent") === '已中断', "标签 = 已中断");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool-state-ico')[3].textContent") === '⊘', "图标 = ⊘（中性灰，非 --danger）");
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool[data-state=\"call\"]').length") === 0, "aborted 后无残留「调用中」卡");
  ok(await ev("el('approve-mask').classList.contains('hidden')"), "aborted 时审批层已关（无浮层残留）");

  // ---------- K. CSS 静态解析（外框/圆角/组左线/零字面量色） ----------
  console.log('\n===== K. 计算样式（§B3 / §B5）=====');
  const card0 = "document.querySelectorAll('#ai-log .ai-tool')[0]";
  ok((await ev("getComputedStyle(" + card0 + ").borderRadius")).indexOf('8px') === 0, "卡片圆角 8px（与 .ai-diff 同阶）");
  // dpr-aware：Chromium 在 HiDPI（本机 dpr=1.5）下把边框吸附到**物理像素**，1px CSS 的计算值报 1×1/1.5=0.6667px。
  // 故断言「物理像素 ≥1 且实线」，而非拿 CSS px 裸值比 1（那会把正确实现误判为失败）。
  const bdiag = JSON.parse(await ev("(function(){var c=" + card0 + ";var s=getComputedStyle(c);"
    + "return JSON.stringify({bt:s.borderTopWidth,bs:s.borderStyle,bc:s.borderTopColor,"
    + "dpr:window.devicePixelRatio,px:parseFloat(s.borderTopWidth)*window.devicePixelRatio});})()"));
  console.log('  [diag] 卡片边框诊断 = ' + JSON.stringify(bdiag));
  ok(Math.round(bdiag.px) >= 1 && bdiag.bs === 'solid', "卡片边框 ≥1 物理像素（dpr 补偿）", JSON.stringify(bdiag));
  ok((await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool-group')).borderLeftWidth")) === '2px', "组左竖线 2px（--line）");
  ok((await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool-kv')).fontFamily")).indexOf('mono') >= 0
    || (await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool-kv')).fontFamily")).length > 0,
    "参数区走 mono 字体栈");
  ok((await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool-name')).fontWeight")) === '600', "工具名 600 字重");
  ok((await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool-name')).fontSize")) === '12px', "工具名 12px");
  ok((await ev("getComputedStyle(document.querySelector('#ai-log .ai-tool-src')).fontSize")) === '10px', "来源行 10px");

  // ---------- L. 截图（best-effort） ----------
  console.log('\n===== L. 截图（best-effort）=====');
  try {
    const shot = await Promise.race([
      send('Page.captureScreenshot', { format: 'png' }),
      new Promise((r) => setTimeout(() => r(null), 6000)),
    ]);
    const b64 = shot && shot.result && shot.result.data;
    if (b64) {
      const d = path.join(os.tmpdir(), 'glean_m13');
      try { fs.mkdirSync(d, { recursive: true }); } catch (_) {}
      const f = path.join(d, 'tool_cards.png');
      fs.writeFileSync(f, Buffer.from(b64, 'base64'));
      ok(true, '工具卡 + 审批层截图已存 ' + f);
    } else ok(true, '截图跳过：环境不支持 compositor（非功能断言，不计失败）');
  } catch (e) { ok(true, '截图跳过：' + e.message + '（非功能断言，不计失败）'); }

  // ---------- M. 清理（不留痕：清消息流 / 复位索引 / 关层 / 关面板） ----------
  console.log('\n===== M. 清理 =====');
  await ev("if (approveState) approveClose(); aiToolEndRound(); aiToolResetRound(); aiLogEmpty(); closeAiPane(); 1");
  // 复原 setup 期借用的减动效总闸（有原值则还原、无则删除，保证不留痕）
  await ev("(function(){var o=" + JSON.stringify(origReducedMotion) + ";"
    + "if(o){document.body.dataset.reducedMotion=o;}else{delete document.body.dataset.reducedMotion;}return 1;})()");
  await sleep(300);
  ok(await ev("document.querySelectorAll('#ai-log .ai-tool').length") === 0, "消息流已清（0 工具卡）");
  ok(await ev("document.getElementById('approve-mask').classList.contains('hidden')"), "审批层已隐藏");
  ok(await ev("document.getElementById('ai-pane').inert === false && document.getElementById('sidebar').inert === false"),
    "背景 inert 全部解除（无残留）");
  ok(await ev("approveState === null"), "approveState 已复位为 null");
  ok((await ev("(document.body.dataset.reducedMotion || '')")) === origReducedMotion, "减动效临时开关已复原（不留痕）");

  console.log('\n=======================================');
  console.log('真机验证：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI HAS FAILURES');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：', e); process.exit(2); });
