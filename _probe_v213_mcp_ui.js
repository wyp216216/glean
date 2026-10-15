/* ============================================================================
 * _probe_v213_mcp_ui.js —— v2.13 M1.3 渲染层接线「真机 UI 断言」探针
 *
 * 这是什么：对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）
 *   走 Chrome DevTools Protocol 驱动 UI，断言 DOM/aria/持久化/键盘可达。
 *   ⚠ 它不是 CI 门禁（不叫 _check_*）：需要活体 app、沙箱外、且要保活，混进静态门禁会误导。
 *   零第三方依赖（Node 原生 http + 全局 WebSocket）。
 *
 * ── 运行配方（★ 本机实测踩过的 5 个坑，缺一步就跑不通）──────────────────────────
 *   1) 本机 shell 环境预设了 ELECTRON_RUN_AS_NODE=1 → 直接 `electron .` 会以**纯 Node** 跑、
 *      `require('electron').app` 为 undefined，main.js:18 直接炸。**必须**用：
 *          env -u ELECTRON_RUN_AS_NODE node_modules/electron/dist/electron.exe .
 *   2) 必须带 `--remote-debugging-port=9333`（本探针固定连 9333）。
 *   3) 若在沙箱内连不上 127.0.0.1（ECONNREFUSED；native curl 走代理才通）→ 改在**沙箱外**跑。
 *      注：本机两次实践结果不一致（另一次沙箱内直跑即通、RC=0），更像是与 app 的启动方式/时机
 *      相关（app 未起来时自然连不上），**并非「沙箱内一律不通」**——先按沙箱内试，连不上再出来。
 *   4) 前台跑约 57s 会被 SIGTERM → 用后台任务运行 + 输出重定向到文件，勿用 `| tail` 管道（丢输出）。
 *   5) 无 compositor 环境里 `Page.captureScreenshot` 会**永久挂起**（不是慢）→ 已加 6s 超时，跳过即通过。
 *
 * ── 推荐调用序列 ────────────────────────────────────────────────────────────
 *   A. 杀掉旧实例：taskkill //F //IM electron.exe
 *   B. 后台起 app（run_in_background）：env -u ELECTRON_RUN_AS_NODE \
 *        node_modules/electron/dist/electron.exe . --remote-debugging-port=9333 --no-sandbox
 *   C. sleep 6 后：node _probe_v213_mcp_ui.js > /tmp/probe.out 2>&1   （也放后台）
 *   D. 读 /tmp/probe.out，期望末行 `结果：UI ALL PASS`，RC=0
 *   注：探针开头会等 renderer 就绪（冷启动偏慢）；先在干净实例上跑（弹窗须是关的，否则 A 段会报）。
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
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', (e) => rej(new Error('ws error'))); });
  function send(method, params) {
    return new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  }
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 120));
    }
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
  await send('Runtime.enable', {});
  await send('Page.enable', {});
  // 等待渲染脚本就绪（冷启动可能偏慢；renderer.js 是最后加载的脚本）
  const ready = await poll("typeof el === 'function' && !!document.getElementById('res-panel') && !!el('ai-act-lib')", true, 25000);
  if (!ready) throw new Error('页面未就绪：renderer.js 未执行 / #res-panel 或 #ai-act-lib 缺失');
  console.log('renderer 就绪（typeof el=function，DOM 完整）');

  console.log('\n===== A. 启动基线 / #res-panel 存在性 =====');
  ok(await ev("typeof resPanelEl === 'object' && !!resPanelEl"), "模块顶层缓存 resPanelEl 已解析（非 null）");
  ok(await ev("el('res-panel').classList.contains('hidden')"), "#res-panel 启动默认 hidden");
  // ★ v2.18 M11（V18-09 二期 · T6）：容器落点由 #modal-body 迁到 rail 侧栏 #ai-res-pane。
  //   （源断言 `parentElement.id !== 'modal-body'` 的**语义**是「启动时不在弹窗内」——迁移后更强：根本不在 modal-body。）
  ok(await ev("el('res-panel').parentElement && el('res-panel').parentElement.id !== 'modal-body'"), "#res-panel 启动不在 modal-body 内（M11：已迁 rail）");
  ok(await ev("!!el('res-tab-agent') && !!el('res-tab-skill') && !!el('res-tab-mcp')"), "三枚页签在场");
  ok(await ev("!!el('res-pane-agent') && !!el('res-pane-skill') && !!el('res-pane-mcp')"), "三个 pane 在场");
  ok(await ev("!!document.querySelector('#res-pane-mcp input[data-mcp-tool=\"list_docs\"]')"), "MCP 工具行在场");

  console.log('\n===== A2. 初始页签跟随 DOM 的 aria-selected（单一真源=index.html，非硬编码）=====');
  // 临时把 index.html 的默认值改成 Agent，验证渲染层「跟着 DOM 走」；跑完复原
  await ev("el('res-tab-agent').setAttribute('aria-selected','true'); el('res-tab-skill').setAttribute('aria-selected','false'); 1");
  await ev("el('ai-act-lib').click(); 1");
  // ★ M11：打开 = 挂进 #ai-res-pane（不再挂 #modal-body，也不再有 modal 显隐）
  await poll("el('res-panel') && el('res-panel').parentElement && el('res-panel').parentElement.id === 'ai-res-pane'", true, 5000);
  await sleep(250);
  ok((await ev("!el('res-pane-agent').classList.contains('hidden')")) === true, "★ DOM 默认设 Agent 时，打开落在 Agent 页签（跟随 DOM，非硬编码）");
  ok((await ev("el('res-pane-skill').classList.contains('hidden')")) === true, "  Skill 页签随之隐藏");
  ok((await ev("el('res-tab-agent').tabIndex")) === 0 && (await ev("el('res-tab-skill').tabIndex")) === -1, "  跟随初始化的 roving tabindex 正确");
  // ★ M11：关闭 = 切走 sideTab（**不 detach** —— 面板常驻 #ai-res-pane，只由 applySideTab 切显隐）
  await ev("settings.sideTab='search'; applySideTab(); 1");
  await poll("!document.getElementById('res-panel') || el('res-panel').classList.contains('hidden')", true, 6000);
  // 复原：面板未 detach，getElementById 直取即可
  await ev("el('res-tab-agent').setAttribute('aria-selected','false'); el('res-tab-skill').setAttribute('aria-selected','true'); 1");

  console.log('\n===== B. 打开「技能库」（openAiLibManager）=====');
  await ev("el('ai-act-lib').click(); 1");
  await poll("el('res-panel') && el('res-panel').parentElement && el('res-panel').parentElement.id === 'ai-res-pane'", true, 4000);
  ok(await ev("el('res-panel').parentElement.id === 'ai-res-pane'"), "#res-panel 已挂进 rail 侧栏 #ai-res-pane（M11）");
  ok(await ev("settings.sideTab === 'ai' && document.body.classList.contains('side-tab-ai')"), "打开 AI 资源即切到 ai 档（body.side-tab-ai）");
  ok(!(await ev("el('res-panel').classList.contains('hidden')")), "#res-panel 已去 hidden");
  ok(!(await ev("el('ai-res-pane').classList.contains('hidden')")), "#ai-res-pane 已去 hidden（T6 面板可见）");
  // ★ v2.18 M11：不再是弹窗 → 无 #modal-title；面板头由 rail 标签 title 承担（仅在档位切换）。
  ok(await ev("!!el('res-panel') && !!el('ai-res-pane') && el('res-panel').parentElement.id === 'ai-res-pane'"),
    "面板已挂于 rail 侧栏（M11 无 #modal-title，落点 = #ai-res-pane）");
  ok(!(await ev("el('res-pane-skill').classList.contains('hidden')")), "默认激活 Skill：skill pane 可见");
  ok(await ev("el('res-pane-mcp').classList.contains('hidden')"), "mcp pane 默认隐藏");
  ok(await ev("el('res-pane-agent').classList.contains('hidden')"), "agent pane 默认隐藏");
  ok((await ev("el('res-tab-skill').getAttribute('aria-selected')")) === 'true', "skill tab aria-selected=true");
  ok((await ev("el('res-tab-skill').tabIndex")) === 0, "skill tab roving tabindex=0");
  ok((await ev("el('res-tab-mcp').tabIndex")) === -1, "mcp tab tabindex=-1");
  ok(await ev("el('res-pane-skill').childElementCount > 0"), "Skill 内容已注入（buildAiLibBody 产物）", 'children=' + (await ev("el('res-pane-skill').childElementCount")));
  ok(await ev("/占位|本批 M1.3 未交付/.test(el('res-pane-skill').textContent) === false"), "Skill 页签占位文案已被替换（非占位）");

  console.log('\n===== C. 切到 MCP 页签（拉最新配置渲染）=====');
  const st0 = await ev("(async()=>{const s=await window.api.getSettings();return JSON.stringify(s.mcpServer||null);})()");
  console.log('  [info] settings.mcpServer =', st0);
  await ev("el('res-tab-mcp').click(); 1");
  await poll("!el('res-pane-mcp').classList.contains('hidden')", true, 4000);
  await sleep(300);
  ok(!(await ev("el('res-pane-mcp').classList.contains('hidden')")), "mcp pane 已显示");
  ok(await ev("el('res-pane-skill').classList.contains('hidden')"), "skill pane 已隐藏");
  ok((await ev("el('res-tab-mcp').getAttribute('aria-selected')")) === 'true', "mcp tab aria-selected=true");
  const view = await ev("(async()=>{const r=await window.api.aiMcpServerGet();return JSON.stringify(r);})()");
  const V = JSON.parse(view);
  console.log('  [info] aiMcpServerGet =', view.slice(0, 600));
  const domExposed = await ev("el('mcp-exposed').getAttribute('aria-checked')");
  ok(domExposed === String(!!V.exposed), "exposed 开关初始态与通道一致", 'dom=' + domExposed + ' view=' + V.exposed);
  ok((await ev("el('mcp-auto-shim').getAttribute('aria-checked')")) === String(!!V.autoShim), "autoShim 开关初始态一致");
  const domAllowAppend = await ev("el('mcp-allow-append').getAttribute('aria-checked')");
  const expAllowAppend = (typeof V.allowAppend === 'boolean') ? V.allowAppend : (Array.isArray(V.toolAllow) && V.toolAllow.includes('append_diary'));
  ok(domAllowAppend === String(!!expAllowAppend), "allowAppend 开关初始态一致", 'dom=' + domAllowAppend + ' view=' + V.allowAppend);
  // 工具勾选与 toolAllow 一致
  const chk = await ev("JSON.stringify(Array.from(document.querySelectorAll('input[data-mcp-tool]')).map(i=>[i.dataset.mcpTool,i.checked]))");
  const chkArr = JSON.parse(chk);
  const allowSet = Array.isArray(V.toolAllow) ? V.toolAllow : [];
  ok(chkArr.every(([n, c]) => c === allowSet.includes(n)), "6 个工具 checkbox 与 toolAllow 一致", chk);
  // exposed hint 可见性 + aria-describedby 同步
  const exposedNow = !!V.exposed;
  ok((await ev("el('mcp-exposed-on').classList.contains('hidden')")) === !exposedNow, "exposed=on hint 显隐正确（exposed=" + exposedNow + "）");
  ok((await ev("el('mcp-exposed-off').classList.contains('hidden')")) === exposedNow, "exposed=off hint 显隐正确");
  ok((await ev("el('mcp-exposed').getAttribute('aria-describedby')")) === (exposedNow ? 'mcp-exposed-on' : 'mcp-exposed-off'), "aria-describedby 指向可见 hint");
  // shim 路径
  const shimTxt = await ev("el('mcp-shim-path').textContent");
  const shimTitle = await ev("el('mcp-shim-path').title");
  ok(/glean-mcp\.cmd/.test(shimTxt), "shim 文案含 basename", shimTxt);
  ok(!!shimTitle && shimTitle.length >= shimTxt.replace('（未生成）', '').length, "shim title 为全路径/非空", shimTitle);
  // libraryBinding
  const libName = await ev("el('mcp-lib-name').textContent");
  const libPath = await ev("el('mcp-lib-path').textContent");
  const lb = V.libraryBinding || {};
  ok(libName === (lb.name ? String(lb.name) : '—'), "绑定库名称渲染", 'dom=' + libName + ' view=' + lb.name);
  ok(libPath === (lb.path ? String(lb.path) : '—'), "绑定库路径渲染", 'dom=' + libPath.slice(0, 60));
  const warnHidden = await ev("el('mcp-lib-warning').classList.contains('hidden')");
  ok(warnHidden === !(lb.bound === false && lb.warning), "绑定库 warning 显隐正确", 'hidden=' + warnHidden);
  // probe 接线态（v2.13 M1.4 已接线：去 disabled + 摘陈旧 tooltip + 换真实说明）
  // v2.13 M1.4 更新：原断言「仍 disabled（未接线）」已过期 → 翻转为「已接线」。
  ok((await ev("el('mcp-probe').disabled")) === false, "#mcp-probe 已接线（disabled=false，M1.4）");
  ok((await ev("(el('mcp-probe').closest('.tip-hold') ? el('mcp-probe').closest('.tip-hold').getAttribute('title') : 'NO-HOLD')")) === null,
    "★ .tip-hold 陈旧 title 已摘除（不再有「本轮未开放」假话）");
  ok((await ev("!!el('mcp-probe').closest('.tip-hold')")) === true, "#mcp-probe 仍在 .tip-hold 内（未动 index.html）");
  ok((await ev("el('mcp-probe').title.indexOf('自检') >= 0 && el('mcp-probe').title.indexOf('MCP') >= 0")) === true,
    "按钮已换接线后的真实 title");

  console.log('\n===== D. 写回：关掉 exposed → 重开弹窗仍在 =====');
  const before = await ev("el('mcp-exposed').getAttribute('aria-checked')");
  const expect = before === 'true' ? 'false' : 'true';
  await ev("el('mcp-exposed').click(); 1");
  await poll("el('mcp-exposed').getAttribute('aria-checked')", expect, 4000);
  const afterToggle = await ev("el('mcp-exposed').getAttribute('aria-checked')");
  ok(afterToggle !== before && afterToggle === expect, "点 exposed 后取反：" + before + '→' + afterToggle);
  const persisted = await ev("(async()=>{const r=await window.api.aiMcpServerGet();return String(!!r.exposed);})()");
  ok(persisted === expect, "已持久化（通道回读 exposed=" + expect + "）");

  console.log('\n===== E. 切走档位 → 切回 → MCP 页签仍在（M11：面板常驻 #ai-res-pane，不 detach）=====');
  for (let round = 1; round <= 3; round++) {
    // ★ M11：关闭 = 切走 sideTab（面板**不** detach，只是随档位隐藏 / 挂回 T1 内容）
    await ev("settings.sideTab='search'; applySideTab(); 1");
    const stillMounted = await poll("!!document.getElementById('res-panel')", true, 6000);
    console.log('  [diag] 第' + round + '轮 切走后 stillMounted=' + stillMounted + ' resPanelHidden=' + (await ev("el('res-panel').classList.contains('hidden')")));
    ok(stillMounted, '第' + round + '轮：切走档位后 res-panel **未** detach（常驻文档，M11 更稳）');
    ok(await ev("typeof resPanelEl === 'object' && !!resPanelEl"), '第' + round + '轮：★ 顶层缓存 resPanelEl 仍持有节点（未丢失）');
    await ev("el('ai-act-lib').click(); 1");
    const reattached = await poll("document.getElementById('res-panel') !== null && el('res-panel').parentElement && el('res-panel').parentElement.id === 'ai-res-pane'", true, 6000);
    ok(reattached, '第' + round + '轮：★ 重开后 res-panel 仍挂 #ai-res-pane（MCP 页签没消失）');
    ok(await ev("!!el('res-tab-mcp') && !!el('res-pane-mcp')"), '第' + round + '轮：重开后 MCP 页签仍在 ★');
    ok(await ev("el('res-pane-mcp').querySelectorAll('input[data-mcp-tool]').length === 6"), '第' + round + '轮：MCP 6 工具行仍在');
  }
  // 重开时 exposed 记得住
  await ev("el('res-tab-mcp').click(); 1");
  await poll("el('mcp-exposed').getAttribute('aria-checked')", expect, 4000);
  ok((await ev("el('mcp-exposed').getAttribute('aria-checked')")) === expect, "重开后 exposed 仍为 " + expect + "（本轮所设）★");

  console.log('\n===== F. 取消勾选 list_docs → 重开仍为未勾选 =====');
  await ev("(function(){const i=document.querySelector('input[data-mcp-tool=\"list_docs\"]'); i.checked=false; i.dispatchEvent(new Event('change',{bubbles:true})); return 1;})()");
  await sleep(400);
  ok((await ev("document.querySelector('input[data-mcp-tool=\"list_docs\"]').checked")) === false, "list_docs 已取消勾选");
  const backendAllow = await ev("(async()=>{const r=await window.api.aiMcpServerGet();return JSON.stringify(r.toolAllow);})()");
  ok(!JSON.parse(backendAllow).includes('list_docs'), "后端 toolAllow 已不含 list_docs", backendAllow);
  // ★ M11：不再是弹窗 → 无 #modal-ok；写回即时（切走档位再切回即验证持久化）
  await ev("settings.sideTab='search'; applySideTab(); 1"); await sleep(300);
  await ev("el('ai-act-lib').click(); 1");
  await poll("el('res-panel') && el('res-panel').parentElement && el('res-panel').parentElement.id === 'ai-res-pane'", true, 4000);
  await ev("el('res-tab-mcp').click(); 1");
  await poll("el('mcp-exposed').getAttribute('aria-checked')", 'false', 4000);
  ok((await ev("document.querySelector('input[data-mcp-tool=\"list_docs\"]').checked")) === false, "重开后 list_docs 仍未勾选 ★");

  console.log('\n===== G. 关 allowAppend → .is-gated，但 checkbox 仍可勾 =====');
  const apBefore = await ev("el('mcp-allow-append').getAttribute('aria-checked')");
  if (apBefore === 'true') { await ev("el('mcp-allow-append').click(); 1"); await poll("el('mcp-allow-append').getAttribute('aria-checked')", 'false', 4000); }
  ok((await ev("el('mcp-allow-append').getAttribute('aria-checked')")) === 'false', "allowAppend 已关闭");
  ok(await ev("document.querySelector('input[data-mcp-tool=\"append_diary\"]').closest('.mcp-tool-row').classList.contains('is-gated')"), "append_diary 行已加 .is-gated（视觉降权）");
  ok((await ev("document.querySelector('input[data-mcp-tool=\"append_diary\"]').disabled")) === false, "★ append_diary checkbox 未被 disabled（与 toolAllow 独立）");
  // 仍可勾选：勾上 → 写回后 is-gated 不因 toolAllow 变化而误改（并验证不 disabled 真能点）
  const apCheckedBefore = await ev("document.querySelector('input[data-mcp-tool=\"append_diary\"]').checked");
  await ev("(function(){const i=document.querySelector('input[data-mcp-tool=\"append_diary\"]'); i.checked=!i.checked; i.dispatchEvent(new Event('change',{bubbles:true})); return 1;})()");
  await sleep(400);
  ok((await ev("document.querySelector('input[data-mcp-tool=\"append_diary\"]').checked")) === !apCheckedBefore, "append_diary 可正常勾选/取消（未被锁死）");
  ok(await ev("document.querySelector('input[data-mcp-tool=\"append_diary\"]').closest('.mcp-tool-row').classList.contains('is-gated')"), "勾选后 .is-gated 仍由 allowAppend 决定（不受 toolAllow 影响）");

  console.log('\n===== H. 生成配置：两格式都能出内容 =====');
  ok(await ev("!el('mcp-gen-config').disabled"), "[生成配置] 可点");
  await ev("el('mcp-gen-config').click(); 1"); await sleep(200);
  ok(await ev("!!el('mcp-gen-row')"), "点击后展开格式选择行");
  const btns = await ev("JSON.stringify(Array.from(el('mcp-gen-row').querySelectorAll('button')).map(b=>b.textContent))");
  ok(/Claude Desktop/.test(btns) && /通用 JSON/.test(btns), "两个格式按钮在场", btns);
  // 直接验证通道两分支都出内容
  const cd = await ev("(async()=>{const r=await window.api.aiMcpServerCopyConfig('claudeDesktop');return JSON.stringify({ok:r.ok,len:(r.text||'').length});})()");
  const ge = await ev("(async()=>{const r=await window.api.aiMcpServerCopyConfig('generic');return JSON.stringify({ok:r.ok,len:(r.text||'').length});})()");
  ok(JSON.parse(cd).ok === true && JSON.parse(cd).len > 0, "claudeDesktop 有内容", cd);
  ok(JSON.parse(ge).ok === true && JSON.parse(ge).len > 0, "generic 有内容", ge);
  // window.api 由 contextBridge 暴露（主世界只读）→ 不能改 window.api；
  // 改观测 navigator.clipboard.writeText，看 UI 实际复制的是哪一格式的文本。
  const cdText = await ev("(async()=>{const r=await window.api.aiMcpServerCopyConfig('claudeDesktop');return r.text;})()");
  const geText = await ev("(async()=>{const r=await window.api.aiMcpServerCopyConfig('generic');return r.text;})()");
  await ev("window.__copied=[]; (function(){try{Object.defineProperty(navigator.clipboard,'writeText',{configurable:true,value:async(t)=>{window.__copied.push(String(t));}});window.__copyPatch=true;}catch(e){window.__copyPatch=String(e);}return 1;})()");
  const patch = await ev("window.__copyPatch");
  ok(patch === true, "剪贴板探针已挂（navigator.clipboard.writeText）", patch === true ? '' : String(patch));
  await ev("(function(){for(const b of el('mcp-gen-row').querySelectorAll('button')){if(b.textContent==='Claude Desktop')b.click();}return 1;})()");
  await sleep(400);
  const copied1 = await ev("window.__copied.slice()");
  ok(Array.isArray(copied1) && copied1.some((t) => t === cdText), "UI 点 Claude Desktop → 复制到 claudeDesktop 文本 ★", 'n=' + (Array.isArray(copied1) ? copied1.length : typeof copied1));
  ok((await ev("!!el('mcp-gen-row')")) === false, "点选格式后选择行收起");
  await ev("el('mcp-gen-config').click(); 1"); await sleep(200);
  await ev("(function(){for(const b of el('mcp-gen-row').querySelectorAll('button')){if(b.textContent==='通用 JSON')b.click();}return 1;})()");
  await sleep(400);
  const copied2 = await ev("window.__copied.slice()");
  ok(Array.isArray(copied2) && copied2.some((t) => t === geText), "UI 点 通用 JSON → 复制到 generic 文本 ★", 'n=' + (Array.isArray(copied2) ? copied2.length : typeof copied2));

  console.log('\n===== I. 键盘：← →（循环）/ Home / End + 焦点跟随 =====');
  const arrow = (key) => "(function(){const bar=document.querySelector('.res-tabs'); bar.dispatchEvent(new KeyboardEvent('keydown',{key:'" + key + "',bubbles:true})); return 1;})()";
  await ev("el('res-tab-skill').click(); 1"); await sleep(250);
  ok((await ev("el('res-tab-skill').getAttribute('aria-selected')")) === 'true', "前置：点击激活 Skill");
  await ev(arrow('ArrowRight')); await sleep(250);
  ok((await ev("el('res-tab-mcp').getAttribute('aria-selected')")) === 'true', "ArrowRight：Skill→MCP");
  await ev(arrow('ArrowRight')); await sleep(250);
  ok((await ev("el('res-tab-agent').getAttribute('aria-selected')")) === 'true', "ArrowRight 循环：MCP→Agent");
  await ev(arrow('ArrowLeft')); await sleep(250);
  ok((await ev("el('res-tab-mcp').getAttribute('aria-selected')")) === 'true', "ArrowLeft 反向循环：Agent→MCP");
  await ev(arrow('Home')); await sleep(250);
  ok((await ev("el('res-tab-agent').getAttribute('aria-selected')")) === 'true', "Home：切到首枚 Agent");
  ok((await ev("document.activeElement && document.activeElement.id")) === 'res-tab-agent', "Home 后焦点跟随到 Agent tab");
  await ev(arrow('End')); await sleep(250);
  ok((await ev("el('res-tab-mcp').getAttribute('aria-selected')")) === 'true', "End：切到末枚 MCP");
  ok((await ev("document.activeElement && document.activeElement.id")) === 'res-tab-mcp', "End 后焦点跟随到 MCP tab");

  console.log('\n===== J. 截图（best-effort，环境不支持 compositor 则跳过）=====');
  await ev("el('res-tab-mcp').click(); 1"); await sleep(300);
  try {
    const shot = await Promise.race([
      send('Page.captureScreenshot', { format: 'png' }),
      new Promise((r) => setTimeout(() => r(null), 6000)),
    ]);
    const b64 = shot && shot.result && shot.result.data;
    if (b64) { const d = path.join(os.tmpdir(), 'glean_m13'); try { fs.mkdirSync(d, { recursive: true }); } catch (_) {} const f = path.join(d, 'mcp_pane.png'); fs.writeFileSync(f, Buffer.from(b64, 'base64')); ok(true, "MCP 页签截图已存 " + f); }
    else ok(true, "截图跳过：环境不支持 compositor（非功能断言，不计失败）");
  } catch (e) { ok(true, '截图跳过：' + e.message + '（非功能断言，不计失败）'); }

  console.log('\n===== L. 生成配置内联行：键盘可达（focus / Esc / 取消 / 复制后均还焦点）=====');
  await ev("el('mcp-gen-config').focus(); 1"); await sleep(100);
  ok((await ev("document.activeElement && document.activeElement.id")) === 'mcp-gen-config', "前置：焦点在 [生成配置]");
  await ev("el('mcp-gen-config').click(); 1"); await sleep(200);
  ok((await ev("!!el('mcp-gen-row')")) === true, "展开选择行");
  ok((await ev("document.activeElement && document.activeElement.textContent")) === 'Claude Desktop', "★ 展开后焦点落在第一个格式按钮");
  await ev("(function(){const r=el('mcp-gen-row'); r.dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true})); return 1;})()");
  await sleep(250);
  ok((await ev("!!el('mcp-gen-row')")) === false, "★ Esc 收起选择行");
  ok((await ev("document.activeElement && document.activeElement.id")) === 'mcp-gen-config', "★ Esc 后焦点还给 [生成配置]");
  await ev("el('mcp-gen-config').click(); 1"); await sleep(200);
  ok((await ev("document.activeElement && document.activeElement.textContent")) === 'Claude Desktop', "再展开焦点仍在首钮");
  await ev("(function(){for(const b of el('mcp-gen-row').querySelectorAll('button')){if(b.textContent==='取消')b.click();}return 1;})()");
  await sleep(250);
  ok((await ev("!!el('mcp-gen-row')")) === false, "点 [取消] 收起");
  ok((await ev("document.activeElement && document.activeElement.id")) === 'mcp-gen-config', "★ 取消后焦点还给 [生成配置]");
  await ev("el('mcp-gen-config').click(); 1"); await sleep(200);
  await ev("(function(){for(const b of el('mcp-gen-row').querySelectorAll('button')){if(b.textContent==='Claude Desktop')b.click();}return 1;})()");
  await sleep(400);
  ok((await ev("document.activeElement && document.activeElement.id")) === 'mcp-gen-config', "★ 复制后自动收起 + 焦点还给 [生成配置]");

  console.log('\n===== K. 复原 settings.mcpServer（免污染开发环境）=====');
  const restored = await ev("(async()=>{const r=await window.api.aiMcpServerSet({exposed:true,autoShim:true,allowAppend:true,toolAllow:['list_docs','search_notes','read_note','recent_notes','list_diary','append_diary']});return JSON.stringify(r.config);})()");
  const R2 = JSON.parse(restored);
  ok(R2.exposed === true && R2.allowAppend === true && R2.toolAllow.length === 6, "已复原为默认（exposed/allowAppend=true，6 工具全勾）", restored.slice(0, 90));

  console.log('\n=======================================');
  console.log('真机验证：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI HAS FAILURES');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：', e); process.exit(2); });
