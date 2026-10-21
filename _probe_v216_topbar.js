/* ============================================================================
 * _probe_v216_topbar.js —— v2.16 M2-b1「#topbar 三区化」/ M2-b2「顶栏左区对齐设计稿」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * 断言分组：
 *   A 三区容器 + #cmd-trigger 存在且可见；★ A6 托盘是 abspos 下拉——浮出时**不占内联宽度、
 *     不改变中区宽度、不撑高顶栏**（v2.16 M4-1a：A6c 由「开关展开态 ≥ 收起态」改为「只 toggle 托盘
 *     hidden，中区宽度不变」，原断言与 applyTopbarCompact 同开关耦合，恒失败）
 *   B ★ #topbar 计算高度与改动前一致（基线 43.333335876464844px，改动前后各测一次）
 *   C #cmd-trigger 点击 → #cmd-palette 打开
 *   D ★ 次级钮默认不可见 → 点 #btn-topbar-fold 后可见（#topbar-tray 与 settings.topbarCompact 单一真源）；
 *     ★ D8/D9 编辑态动作（预览/保存）不在托盘内 → 收起态仍可按编辑态显示（能力不丢）
 *   E ★ 命令面板点「大纲」→ #toc-panel 打开（能力未丢）
 *   F 窄窗 900px：三区不换行（v2.16 M4-1a：#now-title 已迁出顶栏，省略号断言 F2 退役）
 *   G 清理：topbarCompact 磁盘态复原（settings.json）
 *
 * ── 运行配方（承 _probe_v216_cmdpalette.js）──────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app
 *   2) 必须带 `--remote-debugging-port=9333`
 *   3) 后台跑 + 输出重定向到文件（勿 `| tail`）
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
const BASE_TOP_H = 43.333335876464844; // 改动前基线（见回报 §4）
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
function getJson(url) { return new Promise((res, rej) => { http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej); }); }
const SETTINGS_JSON = path.join(process.env.APPDATA || '', 'Glean', 'settings.json');
function diskCompact() { try { return JSON.parse(fs.readFileSync(SETTINGS_JSON, 'utf8')).topbarCompact; } catch (_) { return '(unreadable)'; } }
function diskSidebar() { try { return JSON.parse(fs.readFileSync(SETTINGS_JSON, 'utf8')).sidebarCollapsed; } catch (_) { return '(unreadable)'; } }
// v2.16 M3-a：三档折叠唯一真源 sidebarLevel（0/1/2），sidebarCollapsed 仅为派生量
function diskSidebarLevel() { try { return JSON.parse(fs.readFileSync(SETTINGS_JSON, 'utf8')).sidebarLevel; } catch (_) { return '(unreadable)'; } }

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
  const ready = await poll("typeof el === 'function' && !!window.api && typeof window.api.listLibraries === 'function'", true, 30000);
  if (!ready) throw new Error('页面未就绪');
  if (!(await poll("typeof applyTopbarCompact === 'function' && typeof openCmdPalette === 'function' && !!document.getElementById('cmd-trigger')", true, 15000))) {
    console.log('\n[BLOCKED] M2-b1 顶栏面未就绪。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（三区化面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开');

  // v2.16 M4-1b：阅读态零 chrome 会把 #topbar 整条收起（max-height:0）——本探针测的是「顶栏几何」，
  //   必须在顶栏**可见**的态下量。故先归一化到编辑态（非 reader-clean）、退出 zen，收尾（G6）还原。
  const origMode = await ev('mode');
  const origZen = await ev('!!settings.zen');
  const origSyntaxHelp = await ev('!!settings.syntaxHelp');
  console.log('  [diag] 归一化前 mode=' + origMode + ' zen=' + origZen);
  await ev("(async function(){ if (zenActive()) exitZen(); if (mode !== 'edit') await setMode('edit'); return true; })()");
  await sleep(400);
  ok(await ev("!document.body.classList.contains('reader-clean')"),
    '前置2 ★ 已归一化到顶栏可见态（非 reader-clean；M4-1b 起阅读态会把顶栏收起）');

  const origCompact = await ev('!!settings.topbarCompact');
  const origDisk = diskCompact();
  console.log('  [diag] 初始 topbarCompact = ' + origCompact + '（磁盘=' + origDisk + '）');
  const origSidebar = await ev('!!settings.sidebarCollapsed');
  const origSidebarDisk = diskSidebar();
  console.log('  [diag] 初始 sidebarCollapsed = ' + origSidebar + '（磁盘=' + origSidebarDisk + '）');
  const origLevel = await ev('settings.sidebarLevel');
  const origLevelDisk = diskSidebarLevel();
  console.log('  [diag] 初始 sidebarLevel = ' + origLevel + '（磁盘=' + origLevelDisk + '）');

  // ========================================================================
  console.log('\n--- A. 三区容器 + #cmd-trigger ---');
  const zones = JSON.parse(await ev("JSON.stringify({l:!!document.querySelector('#topbar > .tb-left'), m:!!document.querySelector('#topbar > .tb-mid'), r:!!document.querySelector('#topbar > .tb-right'), direct:document.getElementById('topbar').children.length})"));
  ok(zones.l && zones.m && zones.r, 'A1 .tb-left / .tb-mid / .tb-right 三区都是 #topbar 的直接子元素');
  ok(zones.direct === 3, 'A2 #topbar 直接子元素恰 3 个（三区化，无残留散元素）', 'n=' + zones.direct);
  // v2.16 M2-b2：左区新元素齐备 + DOM 次序（brand→npin→lib-select→tb-sidebar-toggle）
  // ★ v3.2 REQ #9：#mode-seg 已整块迁出顶栏 → 从本组摘除，改在 A13 钉它的新家与新几何。
  const lz = JSON.parse(await ev("(function(){var l=document.querySelector('#topbar > .tb-left');var ids=['npin','lib-select'];var present=ids.map(function(id){var e=document.getElementById(id);return !!e && l.contains(e);});var ord=[];for(var i=0;i<ids.length-1;i++){ord.push(!!(document.getElementById(ids[i]).compareDocumentPosition(document.getElementById(ids[i+1])) & Node.DOCUMENT_POSITION_FOLLOWING));}var bf=!!(document.getElementById('brand').compareDocumentPosition(document.getElementById('npin')) & Node.DOCUMENT_POSITION_FOLLOWING);return JSON.stringify({present:present,ordered:ord.every(function(x){return x;}),brandFirst:bf,leftW:Math.round(l.getBoundingClientRect().width)});})()"));
  ok(lz.present.every(function (x) { return x; }), 'A7 ★ 顶栏左区含 #npin / #lib-select（2 件齐备且都在 .tb-left 内；mode-seg 已迁出、☰ 已退役）', J(lz.present));
  ok(lz.brandFirst && lz.ordered, 'A8 ★ 左区 DOM 次序 brand→npin→lib-select（v3.2 REQ #10 起 ☰ 已退役）', 'ordered=' + lz.ordered + ' leftW=' + lz.leftW);
  const li = JSON.parse(await ev("(function(){var s=document.getElementById('lib-select');var t=document.getElementById('tb-sidebar-toggle');var tog=t?t.offsetParent!==null:null;var n=document.getElementById('npin');var d=document.getElementById('dir-text');return JSON.stringify({selVis:s.offsetParent!==null,selOpts:s.options.length,togVis:tog,npin:n.textContent,dir:d.textContent,flat:String(typeof flatFiles!=='undefined'?flatFiles.length:'?')});})()"));
  ok(li.selVis === true, 'A9 #lib-select 在顶栏左区可见（offsetParent≠null）');
  ok(li.togVis === null, 'A10 ★ v3.2 REQ #10：#tb-sidebar-toggle 已退役（顶栏零残留）', 'tog=' + li.togVis);
  ok(li.npin === li.flat || (li.npin === '—' && li.dir === '—'),
    'A11 ★ #npin 文本 === 当前库文档总数 flatFiles.length（无库时回落 —，与 #dir-text 同源）',
    'npin=' + li.npin + ' flat=' + li.flat + ' dir=' + J(li.dir));
  ok(li.selOpts >= 1, 'A12 ★ #lib-select 已填充库选项（迁位后 loadLibraries 仍生效）', 'options.length=' + li.selOpts);
  // ★ v3.2 REQ #9：mode-seg 新家 = #reader-wrap > #doc-toolbar；并实测「搬到主区后仍量得到尺寸」
  //   （几何探针的意义：静态门禁只能证明位置对，证明不了它在 flex column 里没被压成 0 高）。
  const seg = JSON.parse(await ev("(function(){var tb=document.getElementById('doc-toolbar');var s=document.getElementById('mode-seg');var rw=document.getElementById('reader-wrap');if(!tb||!s)return JSON.stringify({ok:false});tb.classList.remove('hidden');var r=s.getBoundingClientRect();var rt=tb.getBoundingClientRect();return JSON.stringify({ok:true,parentIsToolbar:s.parentElement===tb,tbParentIsRw:tb.parentElement===rw,inTopbar:!!document.querySelector('#topbar #mode-seg'),w:Math.round(r.width),h:Math.round(r.height),tbH:Math.round(rt.height),btns:s.querySelectorAll('button').length,thumb:!!s.querySelector('.mode-thumb')});})()"));
  ok(seg.ok === true && seg.parentIsToolbar === true,
    'A13 ★ v3.2 REQ #9：#mode-seg 的父容器是 #doc-toolbar（整块迁入主区，不再是 .tb-left）', JSON.stringify(seg));
  ok(seg.tbParentIsRw === true && seg.inTopbar === false,
    'A13b ★ #doc-toolbar 是 #reader-wrap 的直系子项、且 #topbar 内已无 #mode-seg（DOM 单份，非复制）');
  ok(seg.btns === 3 && seg.thumb === true, 'A13c 三钮 + .mode-thumb 随块搬入（结构完整）',
    'btns=' + seg.btns + ' thumb=' + seg.thumb);
  ok(seg.w >= 150 && seg.h >= 20 && seg.tbH >= 20 && seg.tbH <= 60,
    'A13d ★ 新家几何：mode-seg 宽≥150px / 高≥20px，工具条高 20–60px（flex column 内没被压成 0 高）',
    'w=' + seg.w + ' h=' + seg.h + ' toolbarH=' + seg.tbH);
  // ★ 先压到**产品默认态**（settings.topbarCompact 默认 true → 次级托盘收起），使 A 段测量可复现
  await ev("settings.topbarCompact = true; applyTopbarCompact(); 1");
  await sleep(150);
  const trig = JSON.parse(await ev("(function(){var b=document.getElementById('cmd-trigger');var r=b.getBoundingClientRect();var cs=getComputedStyle(b);var t=document.getElementById('topbar');return JSON.stringify({tag:b.tagName,vis:b.offsetParent!==null,w:r.width,h:r.height,disp:cs.display,tbW:t.getBoundingClientRect().width,tbScroll:t.scrollWidth,tbClient:t.clientWidth});})()"));
  ok(trig.tag === 'BUTTON', 'A3 #cmd-trigger 是 <button>（非 input，不抢焦点 / 不触发 inInput 守卫）', trig.tag);
  ok(trig.vis === true && trig.disp !== 'none' && trig.w >= 200 && trig.h > 10,
    'A4 ★ #cmd-trigger 可见且宽 ≥200px（= .tb-mid 文档下限；M2-b2 左区增宽后中区可坐此下限）',
    'w=' + trig.w.toFixed(1) + ' h=' + trig.h.toFixed(1) + ' #topbar宽=' + trig.tbW.toFixed(0));
  ok(trig.w <= 462, 'A5 #cmd-trigger 宽 ≤ max-width:460px', 'w=' + trig.w.toFixed(1));
  ok(trig.tbScroll <= trig.tbClient + 1, 'A14 ★ 顶栏无横向溢出（三区都在顶栏内容盒内，无脱屏）', 'scrollW=' + trig.tbScroll + ' clientW=' + trig.tbClient);
  // 切到 topbarCompact=false（托盘显隐 + 次级钮 .compact-hide 同一开关），测托盘的几何：可见性 /
  //   定位方式 / 是否浮在顶栏之下（A6a/A6b/A6d）。
  await ev("settings.topbarCompact = false; applyTopbarCompact(); 1");
  await sleep(150);
  const trigExp = JSON.parse(await ev("(function(){var b=document.getElementById('cmd-trigger');var r=b.getBoundingClientRect();var tray=document.getElementById('topbar-tray');var tr=tray.getBoundingClientRect();return JSON.stringify({w:r.width,trayVis:tray.offsetParent!==null,trayPos:getComputedStyle(tray).position,trayTop:Math.round(tr.top),topbarBottom:Math.round(document.getElementById('topbar').getBoundingClientRect().bottom)});})()"));
  console.log('  [diag] compact=false 展开态 #cmd-trigger 宽 = ' + trigExp.w.toFixed(1) + 'px（托盘 position=' + trigExp.trayPos + '，顶栏底=' + trigExp.topbarBottom + '，托盘顶=' + trigExp.trayTop + '）');
  ok(trigExp.trayVis === true, 'A6a 托盘展开态：托盘可见（compact=false → 去掉 hidden）');
  ok(trigExp.trayPos === 'absolute', 'A6b ★ 托盘是绝对定位下拉（脱离文档流）', trigExp.trayPos);
  // ★ A6c（v2.16 M4-1a 重写）：验「托盘是 abspos 下拉 → 浮出时不占内联宽度、不改变中区宽度」。
  //   旧断言比「compact=false 展开态 ≥ compact=true 收起态」，但 applyTopbarCompact() 把「托盘显隐」
  //   与「次级钮 .compact-hide」绑成**同一开关** —— 其中 #btn-theme 在主行（非托盘），.compact-hide
  //   一摘即让 .tb-right 由 161→212px，中区必被挤 → 旧断言与实现天然矛盾、恒失败（真机取证：
  //   收起 409 / 展开 358，与 M4-1a 无关）。新断言**只单独 toggle #topbar-tray.hidden**（不碰开关），
  //   真机实测中区恒 409px —— 这才精确对应「abspos 不占内联宽度」。
  //（原断言：ok(trigExp.w >= trig.w - 0.5, 'A6c ★ 托盘**展开**时中区命令入口未被挤压（展开态宽度 ≥ 收起态，下拉不占内联宽度）', 'exp=' + trigExp.w.toFixed(1) + ' collapsed=' + trig.w.toFixed(1));）
  ok(trigExp.trayTop >= trigExp.topbarBottom - 2, 'A6d 托盘下拉**浮在顶栏之下/底边齐平**（不撑高顶栏、不侵入顶栏）', 'trayTop=' + trigExp.trayTop + ' topbarBottom=' + trigExp.topbarBottom);
  await ev("settings.topbarCompact = true; applyTopbarCompact(); 1");
  await sleep(150);
  const w0 = await ev("Math.round(document.getElementById('cmd-trigger').getBoundingClientRect().width)");
  await ev("document.getElementById('topbar-tray').classList.remove('hidden'); 1");
  await sleep(150);
  const w1 = await ev("Math.round(document.getElementById('cmd-trigger').getBoundingClientRect().width)");
  await ev("document.getElementById('topbar-tray').classList.add('hidden'); 1");
  await sleep(150);
  ok(Math.abs(w1 - w0) <= 0.5,
    'A6c ★ 托盘浮出（abspos 下拉）不占内联宽度、不改变中区宽度（只 toggle 托盘 hidden，不碰 topbarCompact 开关）',
    '中区宽 ' + w0 + ' → ' + w1 + 'px');

  // ========================================================================
  console.log('\n--- B. ★ #topbar 计算高度与改动前一致 ---');
  const hNow = await ev("document.getElementById('topbar').getBoundingClientRect().height");
  console.log('  [diag] 改动前基线=' + BASE_TOP_H.toFixed(4) + 'px ｜ 改动后实测=' + hNow.toFixed(4) + 'px');
  ok(Math.abs(hNow - BASE_TOP_H) < 0.75, 'B1 ★ #topbar 高度与改动前一致（容差 0.75px）', (hNow - BASE_TOP_H).toFixed(4) + 'px 差');
  const padNow = await ev("getComputedStyle(document.getElementById('topbar')).paddingTop");
  ok(padNow === '8px', 'B2 顶栏上下内边距仍 8px（未把高度转嫁到 padding）', padNow);

  // ========================================================================
  console.log('\n--- C. #cmd-trigger 点击 → 命令面板打开 ---');
  await ev("document.getElementById('cmd-palette').classList.add('hidden'); 1");
  await ev("document.getElementById('cmd-trigger').click(); 1");
  await sleep(250);
  let st = JSON.parse(await ev("JSON.stringify({open:!document.getElementById('cmd-palette').classList.contains('hidden'), focusInput:document.activeElement===document.getElementById('cmd-input')})"));
  ok(st.open === true, 'C1 点 #cmd-trigger → #cmd-palette 打开', 'open=' + st.open);
  ok(st.focusInput === true, 'C2 打开后焦点落在 #cmd-input（与 Ctrl+K 同路径）');

  // ========================================================================
  console.log('\n--- E. ★ 命令面板点「大纲」→ #toc-panel 打开（能力未丢） ---');
  await ev("(function(){var i=document.getElementById('cmd-input');i.value='大纲';i.dispatchEvent(new Event('input',{bubbles:true}));return true;})()");
  await sleep(200);
  const filtered = JSON.parse(await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#cmd-list .cmd-item .cmd-label'),function(x){return x.textContent;}))"));
  ok(filtered.length >= 1 && filtered.some((l) => /大纲/.test(l)), 'E1 面板内搜「大纲」命中', J(filtered));
  await ev("document.getElementById('toc-panel').classList.add('hidden'); 1");
  await ev("(function(){var e=new KeyboardEvent('keydown',{key:'Enter',code:'Enter',bubbles:true,cancelable:true});document.getElementById('cmd-input').dispatchEvent(e);return true;})()");
  const palClosed = await poll("document.getElementById('cmd-palette').classList.contains('hidden')", true, 2500);
  const tocOpen = await ev("!document.getElementById('toc-panel').classList.contains('hidden')");
  ok(tocOpen === true, 'E2 ★ 面板内执行「大纲」→ #toc-panel 打开（M2-b1 移入托盘后能力未丢）', 'tocOpen=' + tocOpen);
  ok(palClosed === true, 'E3 命令执行后面板已自动关闭（轮询 ≤2.5s，消除固定 sleep 的时序抖动）', 'closed=' + palClosed);
  await ev("document.getElementById('toc-panel').classList.add('hidden'); 1"); // 复原

  // ========================================================================
  console.log('\n--- D. ★ 次级钮默认不可见 → 点 #btn-topbar-fold 后可见 ---');
  const probeIds = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-export'];
  const visOf = "JSON.stringify((function(){var ids=" + J(probeIds) + ";return ids.map(function(id){var e=document.getElementById(id);var cs=getComputedStyle(e);return {id:id,op:e.offsetParent!==null,disp:cs.display};});})())";
  // 压到 compact=true（只改内存，先不 persist）
  await ev("settings.topbarCompact = true; applyTopbarCompact(); 1");
  await sleep(150);
  let trayHidden = await ev("document.getElementById('topbar-tray').classList.contains('hidden')");
  let vs = JSON.parse(await ev(visOf));
  ok(trayHidden === true, 'D1 compact=true → #topbar-tray hidden', 'hidden=' + trayHidden);
  ok(vs.every((x) => x.op === false || x.disp === 'none'), 'D2 ★ compact=true → 次级钮不可见（offsetParent=null / display:none）', J(vs.map((x) => x.id + ':' + x.disp)));
  // 点折叠钮 → 翻转（走真实 toggleTopbarCompact）
  await ev("document.getElementById('btn-topbar-fold').click(); 1");
  await sleep(300);
  const compactAfter = await ev('!!settings.topbarCompact');
  trayHidden = await ev("document.getElementById('topbar-tray').classList.contains('hidden')");
  vs = JSON.parse(await ev(visOf));
  ok(compactAfter === false && trayHidden === false, 'D3 点 #btn-topbar-fold → settings.topbarCompact=true→false 且托盘展开');
  ok(vs.every((x) => x.op === true && x.disp !== 'none'), 'D4 ★ 展开后次级钮可见（offsetParent≠null）', J(vs.map((x) => x.id + ':' + x.disp)));
  ok(await ev("document.body.classList.contains('topbar-secondary-folded') === false"), 'D5 body.topbar-secondary-folded 同步（折叠图标翻转）');
  // 再点 → 收起
  await ev("document.getElementById('btn-topbar-fold').click(); 1");
  await sleep(300);
  ok(await ev("document.getElementById('topbar-tray').classList.contains('hidden')") === true, 'D6 再点 → 托盘收起（可反复）');
  ok(await ev('!!settings.topbarCompact') === true, 'D7 compact 回到 true（单一真源一致）');
  // ★ 编辑态动作（预览 / 保存）：不在托盘内 → 收起态下仍可按编辑态显示（不受 fold 连带隐藏）
  const psInTray = JSON.parse(await ev("JSON.stringify(['btn-preview','btn-save'].map(function(id){return document.getElementById('topbar-tray').contains(document.getElementById(id));}))"));
  ok(psInTray.every((x) => x === false), 'D8 ★ #btn-preview / #btn-save 不在 #topbar-tray 内（不随 fold 隐藏）', J(psInTray));
  await ev("settings.topbarCompact = true; applyTopbarCompact(); document.getElementById('btn-preview').classList.remove('hidden'); document.getElementById('btn-save').classList.remove('hidden'); 1");
  await sleep(160);
  const psVis = JSON.parse(await ev("JSON.stringify(['btn-preview','btn-save'].map(function(id){var e=document.getElementById(id);return {id:id,op:e.offsetParent!==null};}))"));
  ok(psVis.every((x) => x.op === true), 'D9 ★ 收起态（compact=true）下预览/保存仍可见（模拟编辑态摘 hidden，能力不丢）', J(psVis.map((x) => x.id + ':' + x.op)));
  await ev("document.getElementById('btn-preview').classList.add('hidden'); document.getElementById('btn-save').classList.add('hidden'); settings.topbarCompact = true; applyTopbarCompact(); 1");
  await sleep(120);

  // ========================================================================
  console.log('\n--- F. 窄窗 900px：三区不换行 ---');
  try {
    await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 800, deviceScaleFactor: 1, mobile: false });
  } catch (e) { console.log('  [warn] Emulation.setDeviceMetricsOverride 不可用：' + e.message); }
  await sleep(350);
  const nar = JSON.parse(await ev("(function(){var t=document.getElementById('topbar');var l=t.querySelector('.tb-left'),m=t.querySelector('.tb-mid'),r=t.querySelector('.tb-right');var lb=l.getBoundingClientRect(),mb=m.getBoundingClientRect(),rb=r.getBoundingClientRect(),tb=t.getBoundingClientRect();return JSON.stringify({vp:window.innerWidth,ordered:lb.left<mb.left&&mb.left<rb.left,contained:Math.max(lb.bottom,mb.bottom,rb.bottom)<=tb.bottom+0.5&&Math.min(lb.top,mb.top,rb.top)>=tb.top-0.5,topH:tb.height,tbW:tb.width,zones:[Math.round(lb.width),Math.round(mb.width),Math.round(rb.width)],trigW:Math.round(document.getElementById('cmd-trigger').getBoundingClientRect().width)});})()"));
  console.log('  [diag] 窄窗实测 = ' + J(nar));
  ok(nar.ordered === true && nar.contained === true,
    'F1 ★ 900px 下三区同一行（水平有序 + 纵向都在顶栏带内 = 未换行）',
    'zones=' + J(nar.zones) + ' topH=' + nar.topH.toFixed(3));
  // v2.16 M4-1a：#now-title 已迁出顶栏 → F2（省略号截断）退役；本批不改测 #zen-title（阅读态/zen 才是它的舞台）
  ok(Math.abs(nar.topH - BASE_TOP_H) < 0.75, 'F3 窄窗下顶栏高度不变（未换行撑高）', nar.topH.toFixed(3));
  await send('Emulation.clearDeviceMetricsOverride', {});
  await sleep(250);
  const hBack = await ev("document.getElementById('topbar').getBoundingClientRect().height");
  ok(Math.abs(hBack - BASE_TOP_H) < 0.75, 'F4 清除窄窗模拟后高度复原', hBack.toFixed(3));
  // v2.16 M2-b2：左区增元素后，窄窗下不得挤压中区 / 不得溢出行
  ok(nar.zones[0] < 560, 'F5 ★ 窄窗 900px 下 .tb-left 未失控膨胀（M4-1a 起左区不含标题）', 'leftW=' + nar.zones[0]);
  ok(nar.trigW > 150, 'F6 ★ 窄窗 900px 下 #cmd-trigger 仍可用（中区未被左区挤没）', 'trigW=' + nar.trigW);

  // ========================================================================
  console.log('\n--- H. ★ 点 #tb-sidebar-toggle → 三档循环（0 → 1 → 2 → 0，复用 toggleSidebar） ---');
  // v2.16 M3-a：侧栏由两级改三级（0 卡片列 / 1 48px 圆标条 / 2 全隐藏）。原 H1/H3 的「翻转」口径
  //   已不成立 → 改为三档循环逐档验（rail / collapsed body class 各自出现的步骤）。
  const level0 = await ev('settings.sidebarLevel');
  const clsOf = () => ev("(function(){var c=document.body.classList;return (c.contains('sidebar-rail')?'rail':'-')+'/'+(c.contains('sidebar-collapsed')?'collapsed':'-');})()");
  const cls0 = await clsOf();
  // ★ v3.2 REQ #10：顶栏 ☰ 已退役 → 三档循环改走 Ctrl+\\（唯一键盘持久入口；与命令面板项同一 toggleSidebar）
  const SB_KEY = "document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); 1";
  const step = async () => { await ev(SB_KEY); await sleep(220); return { lv: await ev('settings.sidebarLevel'), cl: await clsOf(), sc: await ev('!!settings.sidebarCollapsed') }; };
  const s1 = await step(), s2 = await step(), s3 = await step();
  ok([level0, s1.lv, s2.lv, s3.lv].join('>') === [0, 1, 2, 0].join('>') || (s1.lv === (level0 + 1) % 3 && s2.lv === (level0 + 2) % 3 && s3.lv === level0),
    'H1 ★ 点 #tb-sidebar-toggle 三次 = 三档循环 0→1→2→0（起点 ' + level0 + '）', [level0, s1.lv, s2.lv, s3.lv].join('→'));
  ok(s1.cl === 'rail/-' && s1.sc === false, 'H2 ★ level 1 ⇔ body.sidebar-rail（无 sidebar-collapsed）', 'class=' + s1.cl + ' sc=' + s1.sc);
  ok(s2.cl === '-/collapsed' && s2.sc === true, 'H3 ★ level 2 ⇔ body.sidebar-collapsed（派生量 sidebarCollapsed=true）', 'class=' + s2.cl + ' sc=' + s2.sc);
  ok(s3.cl === cls0 && s3.lv === level0, 'H4 第三次 → 回到原档 + body class 复原（可反复）', 'class=' + s3.cl + ' / 起始=' + cls0);
  ok((await ev("document.body.classList.contains('sidebar-listbar')")) === false,
    'H5 ★ 已无 sidebar-listbar 残留（v2.16 起中间档由 rail 承接；v2.18 M1 rail 常驻）');
  // v2.18 M1：#rail-dots 圆标条 + #btn-sb-restore » 钮**已退役**，rail（#activity-rail）承接；
  //   H6 改挂新宿主，并补一条退役零残留反向钉（不再指着退役 ID）。
  ok((await ev("!!document.getElementById('activity-rail')")) === true,
    'H6 ★ #activity-rail 容器就位（v2.18 M1 rail 宿主，承接原圆标条）');
  ok((await ev("!!document.getElementById('rail-dots') || !!document.getElementById('btn-sb-restore')")) === false,
    'H6b ★ 退役零残留：#rail-dots / #btn-sb-restore 不在 DOM 中');

  // ========================================================================
  console.log('\n--- G. 清理：topbarCompact + sidebarLevel/sidebarCollapsed 磁盘态复原 ---');
  await ev("settings.topbarCompact = " + (origCompact ? 'true' : 'false') + "; applyTopbarCompact(); settings.sidebarLevel = " + JSON.stringify(origLevel) + "; settings.sidebarCollapsed = " + (origSidebar ? 'true' : 'false') + "; applyCollapse(); window.api.setSettings({ topbarCompact: " + (origCompact ? 'true' : 'false') + ", sidebarLevel: " + JSON.stringify(origLevel) + ", sidebarCollapsed: " + (origSidebar ? 'true' : 'false') + " }); 1");
  await sleep(750);
  const nowDisk = diskCompact();
  ok(nowDisk === origDisk, 'G1 settings.json 的 topbarCompact 已复原为原值', J(origDisk) + ' -> ' + J(nowDisk));
  ok(await ev('!!settings.topbarCompact') === origCompact, 'G2 内存态 topbarCompact 已复原', 'orig=' + origCompact);
  const nowLevelDisk = diskSidebarLevel();
  ok(nowLevelDisk === origLevelDisk, 'G3 settings.json 的 sidebarLevel 已复原为原值（不留脏）', J(origLevelDisk) + ' -> ' + J(nowLevelDisk));
  const nowSidebarDisk = diskSidebar();
  ok(nowSidebarDisk === origSidebarDisk, 'G4 settings.json 的 sidebarCollapsed 已复原为原值', J(origSidebarDisk) + ' -> ' + J(nowSidebarDisk));
  ok(await ev('settings.sidebarLevel') === origLevel && await ev('!!settings.sidebarCollapsed') === origSidebar,
    'G5 内存态 sidebarLevel + sidebarCollapsed 均已复原', 'origLevel=' + origLevel + ' origSC=' + origSidebar);
  await ev("document.getElementById('cmd-palette').classList.add('hidden'); document.getElementById('toc-panel').classList.add('hidden'); 1");
  // v2.16 M4-1b：还原探针归一化前的 mode / zen / syntaxHelp（归一化到编辑态是本探针的前提，非用户态变更）
  await ev("(async function(){ if (zenActive()) exitZen(); if (mode !== " + JSON.stringify(origMode) + ") await setMode(" + JSON.stringify(origMode) + "); settings.syntaxHelp = " + JSON.stringify(origSyntaxHelp) + "; window.api.setSettings({ mode: " + JSON.stringify(origMode) + ", syntaxHelp: " + JSON.stringify(origSyntaxHelp) + ", zen: " + JSON.stringify(origZen) + " }); return true; })()");
  await sleep(500);
  ok(await ev('mode') === origMode, 'G6 mode 已复原（M4-1b 归一化态回滚）', origMode + ' -> ' + await ev('mode'));

  console.log('\n============================================');
  console.log('  v2.16 M2-b1/b2 顶栏三区化 + 左区真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  console.log('  v2.16 M2-b1/b2 真机探针：' + pass + ' 通过 / ' + fail + ' 失败（提前中断）');
  process.exit(2);
});
