/* ============================================================================
 * _probe_v216_doccard.js —— v2.16 M3-b「264px 轻卡片列 + 组头分层 + 悬停「✦ 问 AI」」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * 断言分组：
 *   S 前置 + 侧栏宽：#sidebar level 0 实测宽 = 264px（v2.16 M3-b 收窄）
 *   H 组头分层：.card-group 组头 = caret + label + cnt + add；.type-header 仍在（叠加）
 *   O 内容不溢出：卡片 .t / .d 在 264px 侧栏下 scrollWidth ≤ clientWidth（不横向溢出）
 *   C 组头 caret 折叠：点前可见 .item 数 > 点后；caret ▾→▸→▾ 往返
 *   A 「✦ 问 AI」：默认 opacity 0 + pointer-events none；当前卡 opacity 1；hover 浮现 1；
 *     点击 → 走 AI 打开路径（openAiPane/openAiConfig 被调用）且**不打开文档**（currentRel 不变）
 *   N 组头「＋」：点击 → 调 #btn-new-file.click()（复用既有新建入口；探针内替换 click 计数，不弹窗）
 *   G 清理：视图 / 侧栏档位 / 当前文档 / 引用复原（不留脏）
 *
 * ── 运行配方（承 _probe_v216_rail.js）──────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app
 *   2) 必须带 `--remote-debugging-port=9333`
 *   3) 后台跑 + 输出重定向到文件（勿 `| tail`）
 * ========================================================================== */
'use strict';
const http = require('http');

const PORT = 9333;

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
function getJson(url) { return new Promise((res, rej) => { http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej); }); }

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target');
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { let m; try { m = JSON.parse(ev.data); } catch (_) { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); } });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000); ws.addEventListener('open', () => { clearTimeout(t); res(); }); ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); }); });
  const send = (method, params) => new Promise((res, rej) => { const mid = ++id; const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（20s）：' + method)); }, 20000); pending.set(mid, (m) => { clearTimeout(t); res(m); }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) { const d = r.result.exceptionDetails; throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160)); }
    if (!r.result) throw new Error('CDP 无 result');
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 6000)) { let v; try { v = await ev(expr); } catch (_) { v = undefined; } if (v === want) return true; await sleep(150); } return false; }

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  if (!(await poll("typeof renderList === 'function' && typeof toggleGroup === 'function' && typeof askAiAboutDoc === 'function' && !!document.getElementById('list')", true, 30000))) {
    console.log('\n[BLOCKED] M3-b 轻卡片列面未就绪。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（M3-b 组头 / askai 面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开');

  // 侧效复原用（本探针切视图 / 改档位 / 动 aiRefs，收尾必须还原）
  const origView = await ev('view');
  const origRel = await ev('currentRel');
  const origLevel = await ev('sidebarLevelOf()');
  const aiReadyNow = await ev('aiReady()');
  console.log('  [diag] 初始 view=' + origView + ' rel=' + JSON.stringify(origRel) + ' level=' + origLevel + ' aiReady=' + aiReadyNow);

  // 归一到「列表视图 + level 0 + AI 面板关闭」（aiPaneDock 落盘不影响侧栏宽，但先把面板关掉免得遮挡）
  await ev("try { if (aiPaneEl && aiPaneEl.classList.contains('open')) closeAiPane(); } catch(_){} 1");
  await ev("setView('list'); 1"); await sleep(400);
  await ev("(function(){ for (var k=0;k<4 && sidebarLevelOf()!==0;k++){ document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); } return 1; })()");
  await sleep(400);

  // ========================================================================
  console.log('\n--- S. 侧栏宽（level 0 应 264px）---');
  const w0 = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  const listW = await ev("Math.round(document.getElementById('list').clientWidth)");
  console.log('  [diag] #sidebar width=' + w0 + '  #list clientWidth=' + listW);
  ok(w0 === 264, 'S1 ★ #sidebar level 0 实测宽 = 264px（v2.16 M3-b：--sidebar-w 320 → 264）', 'w=' + w0);

  // ========================================================================
  console.log('\n--- H. 组头分层（.type-header.card-group = caret + label + cnt + add）---');
  const hj = JSON.parse(await ev("(function(){" +
    "var hs=document.querySelectorAll('#list .type-header');" +
    "var bad=0, sample=null;" +
    "hs.forEach(function(h){" +
    "  if(!h.classList.contains('card-group')||!h.querySelector('.caret')||!h.querySelector('.cnt')||!h.querySelector('.add')) bad++;" +
    "  if(!sample) sample={cls:h.className,caret:(h.querySelector('.caret')||{}).textContent,cnt:(h.querySelector('.cnt')||{}).textContent,add:(h.querySelector('.add')||{}).textContent,first:(h.firstChild&&h.firstChild.nodeType===3)?h.firstChild.nodeValue:''};" +
    "});" +
    "return JSON.stringify({n:hs.length,bad:bad,sample:sample});" +
    "})()"));
  console.log('  [diag] ' + J(hj));
  ok(hj.n >= 1, 'H1 ★ #list 有 .type-header 组头（list 视图按类型分组）', 'n=' + hj.n);
  ok(hj.bad === 0, 'H2 ★ 每个组头都具备 card-group + caret + cnt + add（无遗漏）', 'bad=' + hj.bad);
  ok(hj.sample && hj.sample.caret === '▾', 'H3 ★ 组头 caret 默认 ▾（展开态）', 'caret=' + (hj.sample && hj.sample.caret));
  ok(hj.sample && hj.sample.first && hj.sample.first.length > 0, 'H4 ★ 组头首段 textContent = 组 label（不夺首段）', 'first=' + JSON.stringify(hj.sample && hj.sample.first));

  // ========================================================================
  console.log('\n--- O. 内容不溢出（264px 侧栏下 .t / .d scrollWidth ≤ clientWidth）---');
  const oj = JSON.parse(await ev("(function(){" +
    "var its=document.querySelectorAll('#list .item');var worstT=0,worstD=0,n=0,sample='';" +
    "its.forEach(function(it){" +
    "  var t=it.querySelector('.t'),d=it.querySelector('.d');" +
    "  if(t){var dt=t.scrollWidth-t.clientWidth;if(dt>worstT){worstT=dt;sample=t.textContent.slice(0,18);}n++;}" +
    "  if(d){var dd=d.scrollWidth-d.clientWidth;if(dd>worstD)worstD=dd;}" +
    "});" +
    "return JSON.stringify({items:its.length,n:n,worstT:worstT,worstD:worstD,sample:sample});" +
    "})()"));
  console.log('  [diag] ' + J(oj));
  ok(oj.worstT <= 1, 'O1 ★ 卡片标题 .t 不横向溢出（max scrollWidth-clientWidth ≤ 1）', 'worstT=' + oj.worstT + ' sample=' + oj.sample);
  ok(oj.worstD <= 1, 'O2 ★ 元信息行 .d 不横向溢出（max scrollWidth-clientWidth ≤ 1）', 'worstD=' + oj.worstD);

  // ========================================================================
  console.log('\n--- C. 组头 caret 折叠（点前可见 .item 数 > 点后；▾→▸→▾ 往返）---');
  const preFold = JSON.parse(await ev("(function(){" +
    "var h=document.querySelector('#list .type-header');" +
    "var vis=0,hid=0,n=h.nextElementSibling;" +
    "while(n && !(n.classList&&n.classList.contains('type-header'))){ if(n.classList&&n.classList.contains('item')){ if(n.classList.contains('hidden'))hid++;else vis++; } n=n.nextElementSibling; }" +
    "return JSON.stringify({caret:h.querySelector('.caret').textContent,vis:vis,hid:hid});" +
    "})()"));
  console.log('  [diag 点前] ' + J(preFold));
  await ev("(function(){ document.querySelector('#list .type-header .caret').click(); return 1; })()");
  await sleep(300);
  const postFold = JSON.parse(await ev("(function(){" +
    "var h=document.querySelector('#list .type-header');" +
    "var vis=0,hid=0,n=h.nextElementSibling;" +
    "while(n && !(n.classList&&n.classList.contains('type-header'))){ if(n.classList&&n.classList.contains('item')){ if(n.classList.contains('hidden'))hid++;else vis++; } n=n.nextElementSibling; }" +
    "return JSON.stringify({caret:h.querySelector('.caret').textContent,vis:vis,hid:hid});" +
    "})()"));
  console.log('  [diag 点后] ' + J(postFold));
  ok(preFold.vis > 0 && postFold.vis === 0 && postFold.hid > 0,
    'C1 ★ 点 caret → 该组 .item 全部收起（可见 ' + preFold.vis + ' → ' + postFold.vis + '，hidden ' + postFold.hid + '）');
  ok(postFold.caret === '▸', 'C2 ★ 折叠后 caret 朝向 ▾ → ▸', 'caret=' + postFold.caret);
  await ev("(function(){ document.querySelector('#list .type-header .caret').click(); return 1; })()");
  await sleep(300);
  const unFold = JSON.parse(await ev("(function(){" +
    "var h=document.querySelector('#list .type-header');" +
    "var vis=0,n=h.nextElementSibling;" +
    "while(n && !(n.classList&&n.classList.contains('type-header'))){ if(n.classList&&n.classList.contains('item')&&!n.classList.contains('hidden'))vis++; n=n.nextElementSibling; }" +
    "return JSON.stringify({caret:h.querySelector('.caret').textContent,vis:vis});" +
    "})()"));
  console.log('  [diag 再点] ' + J(unFold));
  ok(unFold.vis === preFold.vis && unFold.caret === '▾', 'C3 ★ 再点 caret → 该组 .item 复原（可见回到 ' + unFold.vis + '）+ caret ▸ → ▾');

  // ========================================================================
  console.log('\n--- A. 「✦ 问 AI」默认 / 当前卡 / hover / 点击走 AI 路径 ---');
  const a0 = JSON.parse(await ev("(function(){" +
    "var it=document.querySelector('#list .item:not(.active)')||document.querySelector('#list .item');" +
    "var b=it.querySelector('.askai');var cs=getComputedStyle(b);" +
    "return JSON.stringify({exists:!!b,tag:b?b.tagName:'',txt:b?b.textContent:'',op:cs.opacity,pe:cs.pointerEvents,hasActive:!!document.querySelector('#list .item.active')});" +
    "})()"));
  console.log('  [diag 非当前卡] ' + J(a0));
  ok(a0.exists && a0.tag === 'BUTTON' && a0.txt === '✦ 问 AI', 'A1 ★ 每张卡有 <button class="askai">✦ 问 AI</button>', 'tag=' + a0.tag);
  ok(a0.op === '0' && a0.pe === 'none', 'A2 ★ 非当前卡 askai 默认隐藏且不可点（opacity=0 / pointer-events=none）', 'op=' + a0.op + ' pe=' + a0.pe);
  if (a0.hasActive) {
    const onOp = await ev("(function(){var b=document.querySelector('#list .item.active .askai');return b?getComputedStyle(b).opacity:'(无 active)';})()");
    ok(onOp === '1', 'A3 ★ 当前卡 askai 常显（.item.active .askai opacity=1）', 'op=' + onOp);
  } else { ok(true, 'A3 ⊘ 无 .active 卡（跳过当前卡常显断言）'); }

  // hover：CDP 真鼠标移动（触发 :hover）
  await ev("document.getElementById('list').scrollTop=0; 1"); await sleep(150);
  const hbox = JSON.parse(await ev("(function(){var it=document.querySelector('#list .item:not(.active)')||document.querySelector('#list .item');var r=it.getBoundingClientRect();return JSON.stringify({x:Math.round(r.left+r.width-24),y:Math.round(r.top+r.height-16)});})()"));
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: hbox.x, y: hbox.y, button: 'none' });
  await sleep(350);
  const hOp = await ev("(function(){var it=document.querySelector('#list .item:not(.active)')||document.querySelector('#list .item');return getComputedStyle(it.querySelector('.askai')).opacity;})()");
  console.log('  [diag hover] 鼠标移至 (' + hbox.x + ',' + hbox.y + ') → askai opacity=' + hOp);
  ok(hOp === '1', 'A4 ★ hover 卡片 → askai 浮现（opacity 0 → 1）', 'op=' + hOp);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none' }); // 移开
  await sleep(200);

  // 点击 askai：spy openAiPane / openAiConfig（短路无副作用），断言走 AI 路径且不打开文档。
  //   用裸标识符捕获/还原（同一声明绑定，不依赖「是否 window 属性」）
  await ev("window.__aiProbe=0; window.__aiOrigPane=openAiPane; window.__aiOrigCfg=openAiConfig; openAiPane=function(){window.__aiProbe++;}; openAiConfig=function(){window.__aiProbe++;}; 1");
  const relBefore = await ev('currentRel');
  await ev("(function(){var it=document.querySelector('#list .item:not(.active)')||document.querySelector('#list .item');it.querySelector('.askai').click();return 1;})()");
  await sleep(300);
  const aiN = await ev('window.__aiProbe');
  const relAfter = await ev('currentRel');
  await ev("openAiPane=window.__aiOrigPane; openAiConfig=window.__aiOrigCfg; 1");
  console.log('  [diag 点击 askai] AI 路径调用次数=' + aiN + ' currentRel ' + JSON.stringify(relBefore) + ' -> ' + JSON.stringify(relAfter));
  ok(aiN >= 1, 'A5 ★ 点 askai → 走 AI 打开路径（openAiPane/openAiConfig 被调用 ≥1 次）', 'n=' + aiN);
  ok(relAfter === relBefore, 'A6 ★ 点 askai 不打开文档（currentRel 不变；stopPropagation 生效）', JSON.stringify(relAfter));

  // ========================================================================
  console.log('\n--- N. 组头「＋」复用既有新建入口（探针内替换 #btn-new-file.click 计数，不弹窗）---');
  await ev("(function(){var b=document.getElementById('btn-new-file'); b.__origClick=b.click; b.click=function(){ window.__addProbe=(window.__addProbe||0)+1; }; return 1;})()");
  await ev("(function(){ document.querySelector('#list .type-header .add').click(); return 1; })()");
  await sleep(200);
  const addN = await ev('window.__addProbe || 0');
  await ev("(function(){var b=document.getElementById('btn-new-file'); if(b.__origClick){b.click=b.__origClick;delete b.__origClick;} return 1;})()");
  console.log('  [diag] 点组头 ＋ → #btn-new-file.click() 调用次数=' + addN);
  ok(addN === 1, 'N1 ★ 组头 ＋ → 复用 #btn-new-file 新建入口（同一函数，未新写创建逻辑）', 'n=' + addN);

  // ========================================================================
  console.log('\n--- G. 清理：视图 / 侧栏档位 / 当前文档 / 引用复原 ---');
  await ev("try { clearAiRefs(); } catch(_){} 1");
  await ev("try { if (aiPaneEl && aiPaneEl.classList.contains('open')) closeAiPane(); } catch(_){} 1");
  await ev("setView(" + JSON.stringify(origView) + "); 1"); await sleep(300);
  await ev("(function(){ for (var k=0;k<4 && sidebarLevelOf()!==" + origLevel + ";k++){ document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); } return 1; })()");
  if (origRel) { await ev("openFile(" + JSON.stringify(origRel) + ", true)"); await sleep(500); }
  const backView = await ev('view');
  const backRel = await ev('currentRel');
  const backLevel = await ev('sidebarLevelOf()');
  ok(backView === origView && backRel === origRel && backLevel === origLevel,
    'G1 视图 / 当前文档 / 侧栏档位已复原', backView + ' / ' + JSON.stringify(backRel) + ' / lv=' + backLevel);

  console.log('\n============================================');
  console.log('  v2.16 M3-b 轻卡片列真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  console.log(String((e && e.stack) || '').split('\n').slice(0, 5).join('\n'));
  process.exit(2);
});
