'use strict';
// _probe_v217_net.js —— v2.17 联网工具真机验证（问题 4 的完整解）
//   A 开关接线：勾选 #ai-net-tools → settings.aiNetTools 内存+磁盘；aiChatOpts() 下发 7 只工具
//   B 端到端（零打桩真链路）：自建 OpenAI 兼容 SSE 打点服务器 →
//     ① 请求体 tools 里**真的出现 net__hot_news / net__fetch_url**（证明主进程注册成功且暴露给模型）
//     ② 服务器回一个 tool_call → 主进程审批闸门放行前必须问用户 → 审批层出现
//     ③ network 档风险文案正确（联网读取 / 不修改本地文件 / 外发域名）
//     ④ 点「拒绝」→ 工具卡转 denied、审批层关闭（且**没有真的联网**）
//   收尾：还原主进程 AI 配置 + settings.aiNetTools，清空日志/历史，复核磁盘态
//
// 纪律：起 app 与跑探针必须同一条 bash 命令（app 会在探针结束后自行退出）；
//       env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE；
//       本机有代理 → 探针自建服务器走 127.0.0.1，主进程 fetch 不走代理（ollama 分支）。
const http = require('http');
const fs = require('fs');

function getJSON(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function findTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await getJSON('http://127.0.0.1:' + (process.env.CDP_PORT || '9333') + '/json/list');
      const t = list.find((x) => x.type === 'page' && /^file:\/\//.test(x.url));
      if (t) return t;
    } catch { /* 等 app */ }
    await sleep(500);
  }
  throw new Error('未找到 file:// page target');
}
function connect(wsUrl) {
  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    let id = 0; const pend = new Map();
    ws.onopen = () => resolve({
      send: (method, params) => new Promise((res2, rej2) => { const mid = ++id; pend.set(mid, { res: res2, rej: rej2 }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); }),
      close: () => { try { ws.close(); } catch { /* 忽略 */ } },
    });
    ws.onerror = (e) => reject(new Error('WS error: ' + (e.message || e.type)));
    ws.onmessage = (ev) => {
      let msg; try { msg = JSON.parse(ev.data); } catch { return; }
      if (msg.id && pend.has(msg.id)) { const w = pend.get(msg.id); pend.delete(msg.id); if (msg.error) w.rej(new Error(JSON.stringify(msg.error))); else w.res(msg.result); }
    };
    setTimeout(() => reject(new Error('WS 连接超时')), 10000);
  });
}
async function ev(cdp, expr) {
  const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
  if (r.exceptionDetails) throw new Error('页面异常: ' + String((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || '').slice(0, 300));
  return r.result.value;
}
const results = [];
let pass = 0, fail = 0;
function ok(cond, label, extra) { if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); } else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); } results.push((cond ? 'OK ' : 'FAIL ') + label + (extra ? ' :: ' + extra : '')); }
const J = (v) => JSON.stringify(v);

(async () => {
  // ---------- 打点服务器（零打桩：只改主进程 baseUrl） ----------
  const capReqs = [];
  let stubMode = 'hot_news';                    // hot_news | fetch_url | text（每次只回一个工具，之后转文本收尾）
  const capServer = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      let body = null; try { body = JSON.parse(raw); } catch { /* 非 JSON */ }
      capReqs.push({ url: req.url, method: req.method, body });
      const mode = stubMode; stubMode = 'text';
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' });
      if (mode === 'hot_news' || mode === 'fetch_url') {
        // wire 名 = registry sanitize(id)：'.' → '__'，故 net.hot_news → net__hot_news
        const wire = (mode === 'hot_news') ? 'net__hot_news' : 'net__fetch_url';
        const argStr = (mode === 'hot_news') ? '{"source":"baidu","limit":5}' : '{"url":"https://news.qq.com/rain/a/probe"}';
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'call_' + mode, type: 'function', function: { name: wire, arguments: argStr } }] } }] }) + '\n\n');
      } else {
        res.write('data: ' + JSON.stringify({ choices: [{ delta: { content: '收到（探针）' } }] }) + '\n\n');
      }
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((r2, rj) => { capServer.once('error', rj); capServer.listen(0, '127.0.0.1', r2); });
  capServer.unref();   // ★ 别让打点服务器把探针进程吊住（异常分支没 close → 上轮实测多活了 4 分钟）
  const CAP_BASE = 'http://127.0.0.1:' + capServer.address().port;
  console.log('打点服务器: ' + CAP_BASE);

  const target = await findTarget();
  const cdp = await connect(target.webSocketDebuggerUrl);
  // GUI 窗口 visibilityState=hidden → rAF 不推；且主进程索引 pass 会阻塞 CDP
  try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* 老版本不支持 */ }
  for (let i = 0; i < 40; i++) { try { if (await ev(cdp, '!!window.api && typeof runAi === "function"')) break; } catch { /* 索引 pass 阻塞 */ } await sleep(500); }
  await ev(cdp, "document.body.dataset.reducedMotion = 'on';");
  await ev(cdp, "(function(){ if (document.body.dataset.aiState !== 'expanded') { document.body.dataset.aiState = 'expanded'; if (typeof applyAiPaneState === 'function') applyAiPaneState(); } })()");
  await sleep(300);

  // 主进程 AI 配置（收尾必还原）
  const origCfg = await ev(cdp, 'window.api.aiGetConfig()');
  console.log('原主进程 AI 配置: ' + J(origCfg));
  const origNet = await ev(cdp, 'settings.aiNetTools === true');

  // 前置：不得存在 net 工具的「总是允许」持久化授权（存在则审批被静默旁路，本探针结论全部失效）
  const preGrant = await ev(cdp, "(async function(){ var s = await window.api.getSettings(); var g = (s && s.mcpGrants && s.mcpGrants.glean) || {}; return JSON.stringify({ hot: g.hot_news || '', fetch: g.fetch_url || '' }); })()");
  ok(JSON.parse(preGrant).hot === '' && JSON.parse(preGrant).fetch === '',
    '前置：net 工具无「总是允许」残留授权（否则审批被旁路，结论无效）', preGrant);

  // ---------- A 开关接线 ----------
  console.log('\n===== A.  联网开关 → settings → aiChatOpts =====');
  const A0 = await ev(cdp, "JSON.stringify({ def: aiChatOpts() === undefined, on: aiNetToolsOn() })");
  console.log('  基线: ' + A0);
  await ev(cdp, "(function(){ var cb=document.getElementById('ai-net-tools'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await sleep(700);
  const A1 = await ev(cdp, `(async function(){
    var d = await window.api.getSettings();
    var o = aiChatOpts() || null;
    return JSON.stringify({ mem: settings.aiNetTools === true, disk: d.aiNetTools === true,
      enable: o ? o.enableTools === true : null, n: o ? o.tools.length : -1,
      ids: o ? o.tools.join(',') : '', hasHot: o ? o.tools.indexOf('net.hot_news') >= 0 : false,
      hasFetch: o ? o.tools.indexOf('net.fetch_url') >= 0 : false });
  })()`);
  const a1 = JSON.parse(A1);
  ok(a1.mem === true && a1.disk === true, '勾选 → settings.aiNetTools 内存与磁盘均为 true', A1);
  ok(a1.enable === true && a1.n === 7 && a1.hasHot && a1.hasFetch, 'aiChatOpts() 下发 enableTools + 7 只工具（含 net.hot_news / net.fetch_url）', a1.ids);
  await ev(cdp, "(function(){ var cb=document.getElementById('ai-net-tools'); cb.checked=false; cb.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await sleep(700);
  const A2 = await ev(cdp, "(async function(){ var d = await window.api.getSettings(); return JSON.stringify({ mem: settings.aiNetTools === true, disk: d.aiNetTools === true, opts: aiChatOpts() === undefined }); })()");
  const a2 = JSON.parse(A2);
  ok(a2.mem === false && a2.disk === false && a2.opts === true, '取消勾选 → 复原 false 且 aiChatOpts() 回到 undefined（与旧行为等价）', A2);

  // ---------- B 端到端：真链路 tool_call → 审批 ----------
  console.log('\n===== B.  端到端：请求体 tools → tool_call → 审批层 =====');
  await ev(cdp, 'window.api.aiSetConfig({ provider: "ollama", baseUrl: ' + J(CAP_BASE) + ', model: "probe-model" })');
  await ev(cdp, "aiCfg = Object.assign(aiCfg, { provider: 'ollama', keyRequired: false, hasKey: false, baseUrl: " + J(CAP_BASE) + ", model: 'probe-model' }); 1");
  ok((await ev(cdp, 'aiReady()')) === true, '前置：ollama 免 key，aiReady()===true', '');

  // 勾上联网开关（本次对话下发工具）
  await ev(cdp, "(function(){ var cb=document.getElementById('ai-net-tools'); cb.checked=true; cb.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await sleep(400);
  // 备一篇文档文本（runAi 要求非空），并断开 currentRel 防落盘
  await ev(cdp, `(function(){ window.__pn = { rel: currentRel, mode: mode, text: cm.getValue() };
    currentRel = ''; setMode('edit'); cm.setValue('探针：帮我查一下今天的新闻'); cm.setSelection({line:0,ch:0},{line:0,ch:0}); aiLogEmpty(); aiHistory = []; return 1; })()`);

  // ★ 必须**不等待** runAi 完成：awaitPromise 会一直等到整轮 AI（含审批开→关）结束，
  //   等回来时审批层已收，采不到「等待审批」态（上一轮实测踩过：卡已 denied）。
  await ev(cdp, "(function(){ runAi('ask',''); return 1; })()");
  // 时间线采样：等主进程发出 tool 事件并弹审批层（索引 pass 可能阻塞 → 容忍超时）
  const timeline = [];
  let appeared = false;
  for (let i = 0; i < 80; i++) {
    try {
      const snap = await ev(cdp, "(function(){ var m = document.getElementById('approve-mask'); var c = document.querySelector('#ai-log .ai-tool');"
        + " var rt = c && c.querySelector('.ai-tool-result'); return JSON.stringify({ mask: !!(m && !m.classList.contains('hidden')), state: c ? c.dataset.state : '', busy: aiBusyReqId || '', res: rt ? String(rt.textContent).slice(0, 24) : '' }); })()");
      timeline.push(snap);
      if (JSON.parse(snap).mask) { appeared = true; break; }
    } catch { /* 索引 pass 阻塞 */ }
    await sleep(250);
  }
  console.log('  时间线（前 3 / 后 3）: ' + J(timeline.slice(0, 3)) + ' … ' + J(timeline.slice(-3)));
  const q1 = capReqs[0] || {};
  const toolsSent = (q1.body && Array.isArray(q1.body.tools)) ? q1.body.tools : [];
  const names = toolsSent.map((t) => (t.function && t.function.name) || t.name || '');
  ok(names.indexOf('net__hot_news') >= 0 && names.indexOf('net__fetch_url') >= 0,
    '★ 请求体 tools 含 net__hot_news / net__fetch_url（主进程注册成功且已暴露给模型）', J(names));
  const hotDef = toolsSent.find((t) => ((t.function && t.function.name) || t.name) === 'net__hot_news') || {};
  const hotDesc = String((hotDef.function && hotDef.function.description) || '');
  ok(/不要凭记忆编造/.test(hotDesc), 'net__hot_news 描述含「不要凭记忆编造」纪律（模型看得到约束）', hotDesc.slice(0, 60));
  ok(appeared === true, '★ 审批层出现（network 级不被静默放行）', 'reqs=' + capReqs.length);

  const B = await ev(cdp, `(function(){
    var card = document.querySelector('#ai-log .ai-tool');
    var out = { hasCard: !!card, state: card ? card.dataset.state : '', name: '', src: '', risk: '', args: '', btns: '', title: '' };
    if (card) {
      var n = card.querySelector('.ai-tool-name'); out.name = n ? n.textContent : '';
      var s = card.querySelector('.ai-tool-src'); out.src = s ? s.textContent : '';
    }
    var am = document.getElementById('approve-mask');
    out.maskVisible = !!(am && !am.classList.contains('hidden'));
    var t = document.getElementById('approve-title'); out.title = t ? t.textContent : '';
    var rk = document.getElementById('approve-risk'); out.risk = rk ? rk.textContent : '';
    var ar = document.getElementById('approve-args'); out.args = ar ? ar.textContent : '';
    out.btns = Array.prototype.map.call(document.querySelectorAll('.approve-actions button'), function(b){ return b.textContent; }).join('|');
    return JSON.stringify(out);
  })()`);
  const b = JSON.parse(B);
  ok(b.hasCard === true && b.name === 'hot_news' && b.src === '本地 · hot_news', '工具卡：名 hot_news / 来源「本地 · hot_news」', b.name + ' / ' + b.src);
  ok(b.state === 'await', '工具卡状态 = 等待审批（await）', b.state);
  ok(b.maskVisible === true && b.title === '工具执行审批', '审批层可见且标题 = 工具执行审批', b.title);
  ok(/联网读取/.test(b.risk) && /不修改本地文件/.test(b.risk), 'network 档：文案「联网读取 … 不修改本地文件」（不谎报写盘）', b.risk);
  ok(b.risk.indexOf('外发至') < 0, 'hot_news 实参无 url → 不编造外发域名（域名只从实参推得，不猜；下一轮验 fetch_url）', b.risk);
  ok(b.args.indexOf('baidu') >= 0, '参数区展示 tool_call 实参（source=baidu）', b.args.slice(0, 40));
  ok(b.btns === '拒绝|本次会话允许|总是允许此工具|允许一次', '四档按钮齐备（network 非 danger → 可选 session/always）', b.btns);

  // 点「拒绝」：不真联网也能验证闸门收尾
  await ev(cdp, "(function(){ var bs = document.querySelectorAll('.approve-actions button'); for (var i=0;i<bs.length;i++) if (bs[i].textContent === '拒绝') { bs[i].click(); return 1; } return 0; })()");
  await sleep(1200);
  const D = await ev(cdp, `(function(){
    var card = document.querySelector('#ai-log .ai-tool');
    var am = document.getElementById('approve-mask');
    return JSON.stringify({ state: card ? card.dataset.state : 'gone', stateTxt: card && card.querySelector('.ai-tool-state-txt') ? card.querySelector('.ai-tool-state-txt').textContent : '', maskHidden: !am || am.classList.contains('hidden'), reqs: -1 });
  })()`);
  const d = JSON.parse(D);
  ok(d.state === 'denied' && /拒绝/.test(d.stateTxt), '点「拒绝」→ 工具卡转 denied（闸门收尾正确）', d.state + ' / ' + d.stateTxt);
  ok(d.maskHidden === true, '审批层已关闭', '');

  // ---------- B2 第二轮：net__fetch_url 带 url → 审批卡必须点名外发域名 ----------
  console.log('\n===== B2.  net.fetch_url：审批卡点名外发域名 =====');
  stubMode = 'fetch_url';
  await ev(cdp, "(function(){ aiLogEmpty(); runAi('ask',''); return 1; })()");
  let appeared2 = false; const tl2 = [];
  for (let i = 0; i < 80; i++) {
    try {
      const snap = await ev(cdp, "(function(){ var m = document.getElementById('approve-mask'); var c = document.querySelector('#ai-log .ai-tool'); return JSON.stringify({ mask: !!(m && !m.classList.contains('hidden')), state: c ? c.dataset.state : '' }); })()");
      tl2.push(snap);
      if (JSON.parse(snap).mask) { appeared2 = true; break; }
    } catch { /* 阻塞 */ }
    await sleep(250);
  }
  console.log('  时间线2（前 3 / 后 3）: ' + J(tl2.slice(0, 3)) + ' … ' + J(tl2.slice(-3)));
  const B2 = await ev(cdp, `(function(){
    var card = document.querySelector('#ai-log .ai-tool');
    var rk = document.getElementById('approve-risk');
    var ar = document.getElementById('approve-args');
    return JSON.stringify({ has: !!card, name: card ? (card.querySelector('.ai-tool-name') || {}).textContent || '' : '', state: card ? card.dataset.state : '', risk: rk ? rk.textContent : '', args: ar ? ar.textContent : '' });
  })()`);
  const b2 = JSON.parse(B2);
  ok(appeared2 === true && b2.state === 'await' && b2.name === 'fetch_url', 'fetch_url：审批层出现、卡为等待审批', b2.name + ' / ' + b2.state);
  ok(/news\.qq\.com/.test(b2.risk), 'fetch_url：审批卡点名外发域名（取自实参 url，不省略）', b2.risk);
  ok(/不修改本地文件/.test(b2.risk), 'fetch_url：同样明说「不修改本地文件」', '');
  await ev(cdp, "(function(){ var bs = document.querySelectorAll('.approve-actions button'); for (var i = 0; i < bs.length; i++) if (bs[i].textContent === '拒绝') { bs[i].click(); return 1; } return 0; })()");
  await sleep(1500);
  const d2 = await ev(cdp, "(function(){ var c = document.querySelector('#ai-log .ai-tool'); return c ? c.dataset.state : 'gone'; })()");
  ok(d2 === 'denied', 'fetch_url：点「拒绝」→ 卡转 denied（未真的抓取）', d2);

  // ---------- 收尾 ----------
  console.log('\n===== 收尾（还原磁盘态）=====');
  await ev(cdp, "(function(){ var cb=document.getElementById('ai-net-tools'); cb.checked=false; cb.dispatchEvent(new Event('change',{bubbles:true})); })()");
  await sleep(500);
  await ev(cdp, 'window.api.aiSetConfig({ provider: ' + J(origCfg && origCfg.provider || '') + ', baseUrl: ' + J((origCfg && origCfg.baseUrl) || '') + ', model: ' + J((origCfg && origCfg.model) || '') + ' })');
  await ev(cdp, `(async function(){ var p = window.__pn; if (p) { currentRel = p.rel; currentRaw = p.text; cm.setValue(p.text); setMode(p.mode || 'preview'); dirty = false; }
    aiLogEmpty(); aiHistory = []; await window.api.aiSessionClear(); return 1; })()`);
  await sleep(600);
  const finalCheck = await ev(cdp, `(async function(){
    var d = await window.api.getSettings();
    var c = await window.api.aiGetConfig();
    var g = (d && d.mcpGrants && d.mcpGrants.glean) || {};
    return JSON.stringify({ netMem: settings.aiNetTools === true, netDisk: d.aiNetTools === true,
      cfgBase: (c && c.baseUrl) || '', origBase: ${J(String((origCfg && origCfg.baseUrl) || ''))}, dirty: (typeof dirty === 'boolean' ? dirty : 'n/a'),
      grantHot: g.hot_news || '', grantFetch: g.fetch_url || '',
      hist: (await window.api.aiSessionList({limit:0})).sessions.length, cards: document.querySelectorAll('#ai-log .ai-tool').length });
  })()`);
  const f = JSON.parse(finalCheck);
  ok(f.netMem === false && f.netDisk === false, '收尾：settings.aiNetTools 已复原（磁盘态复核）', finalCheck);
  ok(f.cfgBase === f.origBase, '收尾：主进程 AI baseUrl 已还原为原值', f.cfgBase);
  ok(f.grantHot === '' && f.grantFetch === '', '收尾：本次点「拒绝」未产生任何「总是允许」授权（闸门真在拦）', 'hot=' + f.grantHot);
  ok(f.cards === 0 && f.hist === 0, '收尾：AI 日志与历史已清空', J(f));
  console.log('  原 net 开关 = ' + origNet);

  cdp.close();
  try { capServer.close(); } catch { /* 忽略 */ }
  fs.writeFileSync('_probe_v217_net.out.txt', results.join('\n'), 'utf-8');
  console.log('\n===== ' + pass + ' pass / ' + fail + ' fail =====');
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('PROBE FAIL: ' + ((e && e.message) || e));
  try { fs.writeFileSync('_probe_v217_net.out.txt', 'FAIL: ' + ((e && e.message) || e), 'utf-8'); } catch { /* 忽略 */ }
  process.exitCode = 1;
});
