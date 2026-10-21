/* ============================================================================
 * _probe_v216_rail.js —— v2.18 M1「常驻功能标签栏（rail）+ 折叠三态语义升级」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * ── v2.18 M1 形态变更（相对 v2.16 M3-a 的「48px 首字圆标条」）────────────────
 *   态③ 0 = rail + 面板同显（默认）；
 *   态① 1 = body.sidebar-rail ：面板 **display:none**（让出 264px，非 width:0），仅剩 48px rail；
 *   态② 2 = body.sidebar-collapsed：rail 与面板同隐（沿用 margin-left:-264px + #sidebar-hotzone 唤起）。
 *   48px 真源由 #sidebar 迁到 #activity-rail（--rail）；面板 264px = --sidebar-w 不变。
 *   退役（本探针改为「不存在」反向钉 + 能力替身正向钉）：
 *     · #rail-dots / .rail-dots / renderRailDots（圆标条容器）→ 能力迁「文档」标签**悬停浮层** #doc-peek
 *     · #btn-sb-restore（» 恢复完整侧栏钮）→ 入口替身（3 持久：rail 选中标签 / Ctrl+\ / 顶栏 ☰；1 热区临时预览：#sidebar-hotzone → sidebar-peek）
 *
 * 断言分组：
 *   N ★ 三档循环 + 退役反向钉（#rail-dots / #btn-sb-restore 零残留）+ 入口替身（3 持久 + 1 热区临时预览）逐个可测
 *   W ★ 宽度：W1 #sidebar（态③）264px；W2 #activity-rail 48px（--rail）
 *   R ★ 「文档」悬停浮层 #doc-peek（承原圆标条 R1–R8 逐条语义）+ 几何（fixed/z-index）+ 收放 + 焦点
 *   O ★ 长列表 + 短窗：浮层自身可滚（max-height 约束）、rail 与浮层不撑破视口
 *   M （--expect-level N）老状态迁移校验
 *   G 清理：库 / 视图 / 文档 / 档位复原 + **磁盘态复核**（本探针会持久化 → 收尾必须查盘并复原）
 *
 * ★ v2.19 B1 迁移：T3「类型速记」档（#type-pane / #type-dock / .type-row）整族退役 ——
 *   rail 由 5 标签扩为 **8 标签**（v2.19.1 #6 起顺序 = docs / recent / search / diary / note / meeting / todo / ai），
 *   四类内容视图升为 **rail 直选标签**（属 T1 内容档，点标签 = 预置 view = key，不经中间面板）。
 *   本探针随之搬家（一条不删）：X3b / X-E 段改锚 `#type-ops`；X-E 段改为**反向钉**（types 档不可达：
 *   persist({sideTab:'types'}) 被 RAIL_TABS 白名单归一回落 docs）+ 四类标签直选正/反向钉；
 *   X16 End 尾项 recent → **ai**（8 标签尾项）；X23 互斥清单 `#type-pane/#type-dock` → `#type-ops`。
 *
 * ── 运行配方 ────────────────────────────────────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app；**起 app 与跑探针放同一条 bash 命令**
 *   2) 启动必须带 `--remote-debugging-port=9333`（端口可配：探针加 `--port <n>`，默认 9333）
 *   3) 探针隔离 user-data-dir（预置 settings.json 才有库 / 文档）；磁盘复核用 --userdata <dir> 指同一目录
 *   4) 绝不 `taskkill /F /IM electron.exe`（用 kill <pid> 或 timeout 收）
 *   5) 迁移校验：node _probe_v216_rail.js --expect-level 2
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
// v2.19 B1 探针实跑：CDP 端口可配（默认 9333；实跑用 --port 9336，避开正在 9337 的 A 批B 验证）
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9333);
const EXPECT_LEVEL = argOf('--expect-level'); // 迁移校验模式（可选）
// 磁盘复核目录：探针会持久化状态，收尾必须查盘并复原（默认指真实 profile，隔离跑时显式传 --userdata）
const USERDATA = argOf('--userdata') || path.join(process.env.APPDATA || '', 'Glean');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
function getJson(url) {
  // 加超时：调试端口未就绪时 TCP SYN 可能被丢弃（非 RST）→ 无超时会永久挂住（实测踩过）
  return new Promise((res, rej) => {
    const req = http.get(url, { agent: false, timeout: 5000 }, (r) => {
      let d = '';
      r.on('data', (c) => (d += c));
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('timeout', () => { req.destroy(new Error('连接 ' + url + ' 超时（5s）——调试端口未就绪？')); });
    req.on('error', rej);
  });
}
function diskSettings() { try { return JSON.parse(fs.readFileSync(path.join(USERDATA, 'settings.json'), 'utf8')); } catch (_) { return null; } }
// Ctrl+\ 的 key 值是单个反斜杠；在「被求值源码」里必须写成 '\\'（两个字符），故此处拼两个 BS
const BS = String.fromCharCode(92);
const CTRL_BACKSLASH = "document.dispatchEvent(new KeyboardEvent('keydown',{key:'" + BS + BS + "',ctrlKey:true,bubbles:true,cancelable:true})); 1";

(async () => {
  // 初次 /json/list：索引 pass 会阻塞 CDP 转发（既有行为）→ 单次 5s 超时不够，改带重试（至多 60s）。
  //   ★ 只加固启动容错，不动任何断言口径。
  let list = null;
  let lastErr = null;
  for (let i = 0; i < 12 && !list; i++) {
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); }
    catch (e) { lastErr = e; await sleep(5000); }
  }
  if (!list) throw lastErr || new Error('/json/list 多次超时');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target');
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { let m; try { m = JSON.parse(ev.data); } catch (_) { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); } });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000); ws.addEventListener('open', () => { clearTimeout(t); res(); }); ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); }); });
  const send = (method, params) => new Promise((res, rej) => { const mid = ++id; const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（60s）：' + method)); }, 60000); pending.set(mid, (m) => { clearTimeout(t); res(m); }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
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
    ok(/^file:/.test(href0), 'P0 ★ location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  if (!(await poll("typeof sidebarLevelOf === 'function' && typeof renderActivityRail === 'function' && typeof renderDocPeek === 'function' && !!document.getElementById('activity-rail') && !!document.getElementById('doc-peek')", true, 30000))) {
    console.log('\n[BLOCKED] v2.18 M1 rail 面未就绪（#activity-rail / #doc-peek / renderActivityRail 缺一）。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（M1 rail + 悬停浮层面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), 'P1 前置：减动效总闸已开');

  const clsOf = () => ev("(function(){var c=document.body.classList;return JSON.stringify({lv:(typeof sidebarLevelOf==='function'?sidebarLevelOf():settings.sidebarLevel),rail:c.contains('sidebar-rail'),collapsed:c.contains('sidebar-collapsed'),listbar:c.contains('sidebar-listbar'),cls:document.body.className});})()");
  const levelNow = () => ev('sidebarLevelOf()');
  const setLevel = async (n) => {
    for (let k = 0; k < 4; k++) {
      if ((await ev('sidebarLevelOf()')) === n) break;
      await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); 1");
      await sleep(220);
    }
    return JSON.parse(await clsOf());
  };
  // 浮层显隐判定：.doc-peek 是 position:fixed（offsetParent 恒 null），只能用 hidden class + 计算 display
  const isFloatOpen = () => ev("(function(){var p=document.getElementById('doc-peek');return !!p && !p.classList.contains('hidden') && getComputedStyle(p).display!=='none';})()");
  const hoverDocsTab = () => ev("(function(){var b=document.querySelector('#activity-rail .rail-tab');if(!b)return false;b.dispatchEvent(new MouseEvent('mouseenter',{bubbles:false}));return true;})()");
  const leaveFloat = () => ev("(function(){var p=document.getElementById('doc-peek');if(!p)return false;p.dispatchEvent(new MouseEvent('mouseleave',{bubbles:false,relatedTarget:document.body}));return true;})()");
  const hoverHotzone = () => ev("(function(){var h=document.getElementById('sidebar-hotzone');if(!h)return 'NOHOT';h.dispatchEvent(new MouseEvent('mouseenter',{bubbles:false}));return 1;})()");
  const leaveHotzone = () => ev("(function(){var h=document.getElementById('sidebar-hotzone');if(!h)return 'NOHOT';h.dispatchEvent(new MouseEvent('mouseleave',{bubbles:false,relatedTarget:document.body}));return 1;})()");

  const origLevel = await ev('sidebarLevelOf()');
  const origSideTab = await ev("settings.sideTab");
  console.log('  [diag] 初始 sidebarLevel = ' + origLevel + ' sideTab = ' + J(origSideTab) + '（磁盘=' + J(diskSettings() && diskSettings().sidebarLevel) + '）');
  const origLib = await ev("document.getElementById('lib-select').value");
  const origView = await ev('view');
  const origRel = await ev('currentRel');
  console.log('  [diag] 初始 lib=' + origLib + ' view=' + origView + ' rel=' + JSON.stringify(origRel));

  // ========================================================================
  if (EXPECT_LEVEL != null) {
    console.log('\n--- M. 老状态迁移校验（期望启动即为 level ' + EXPECT_LEVEL + '） ---');
    const s = JSON.parse(await clsOf());
    ok(s.lv === Number(EXPECT_LEVEL), 'M1 ★ 启动后 settings.sidebarLevel = ' + EXPECT_LEVEL + '（老 sidebarCollapsed:true → 2 / false → 0 迁移生效）', 'lv=' + s.lv);
    ok(s.rail === (Number(EXPECT_LEVEL) === 1) && s.collapsed === (Number(EXPECT_LEVEL) === 2),
      'M2 ★ body class 与档位一致（level 1=rail / level 2=collapsed）', 'rail=' + s.rail + ' collapsed=' + s.collapsed);
    ok(s.listbar === false, 'M3 无 sidebar-listbar 残留');
    console.log('\n============================================');
    console.log('  v2.18 M1 迁移校验：' + pass + ' 通过 / ' + fail + ' 失败');
    if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
    console.log('============================================');
    ws.close();
    process.exitCode = fail === 0 ? 0 : 1;
    return;
  }

  // ========================================================================
  console.log('\n--- N. ★ 三档循环 + 退役反向钉 + 入口替身（3 持久 + 1 热区临时预览）---');
  const n0 = await setLevel(0);
  const railShell = JSON.parse(await ev("(function(){var sr=document.getElementById('shell-row');var fc=sr.firstElementChild;var rail=document.getElementById('activity-rail');return JSON.stringify({fc:fc?fc.id:'',railFirst:fc===rail,railVis:rail.offsetParent!==null,sidebarDisp:getComputedStyle(document.getElementById('sidebar')).display});})()"));
  console.log('  [step0 态③] ' + J(n0) + ' ' + J(railShell));
  ok(railShell.fc === 'activity-rail' && railShell.railFirst === true, 'N0 ★ #activity-rail 是 #shell-row 首子项（容器/兄弟口径：容器 #shell-row、期望首子项 rail）', 'firstChild=' + railShell.fc);
  ok(n0.lv === 0 && n0.rail === false && n0.collapsed === false, 'N1 态③ level 0：无 sidebar-rail / 无 collapsed（rail + 面板同显）', 'class=' + n0.cls);
  ok(railShell.railVis === true && railShell.sidebarDisp !== 'none', 'N5a 态③：rail 可见 + 面板可见');
  await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); 1"); await sleep(300);
  const n1 = JSON.parse(await clsOf());
  const s1 = JSON.parse(await ev("(function(){var rail=document.getElementById('activity-rail');var sb=document.getElementById('sidebar');return JSON.stringify({railVis:rail.offsetParent!==null,railDisp:getComputedStyle(rail).display,sbDisp:getComputedStyle(sb).display,sc:!!settings.sidebarCollapsed});})()"));
  console.log('  [step1 态①] ' + J(n1) + ' ' + J(s1));
  ok(n1.lv === 1 && n1.rail === true && n1.collapsed === false, 'N2 ★ 态① level 1 ⇔ body.sidebar-rail（无 collapsed）', 'class=' + n1.cls);
  ok(s1.sc === false, 'N3 ★ 态① 派生量 settings.sidebarCollapsed 仍为 false（只有态②才是 true）', 'sc=' + s1.sc);
  ok(s1.railVis === true && s1.railDisp === 'flex' && s1.sbDisp === 'none', 'N5 ★ 态①：rail 常驻可见，面板 display:none（让出 264px，非 width:0）', 'rail=' + s1.railDisp + ' sidebar=' + s1.sbDisp);
  const retired = JSON.parse(await ev("JSON.stringify({dots:!!document.getElementById('rail-dots'),restore:!!document.getElementById('btn-sb-restore')})"));
  ok(retired.dots === false && retired.restore === false, 'N4 ★ 退役反向钉：#rail-dots 与 #btn-sb-restore 在 DOM 中不存在（能力已迁浮层 / 入口）', J(retired));
  await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); 1"); await sleep(300);
  const n2 = JSON.parse(await clsOf());
  const s2 = JSON.parse(await ev("(function(){var rail=document.getElementById('activity-rail');var sb=document.getElementById('sidebar');return JSON.stringify({railDisp:getComputedStyle(rail).display,sbMl:getComputedStyle(sb).marginLeft,hot:getComputedStyle(document.getElementById('sidebar-hotzone')).display});})()"));
  console.log('  [step2 态②] ' + J(n2) + ' ' + J(s2));
  ok(n2.lv === 2 && n2.rail === false && n2.collapsed === true, 'N6 ★ 态② level 2 ⇔ body.sidebar-collapsed', 'class=' + n2.cls);
  ok(s2.sbMl === '-264px', 'N6b ★ 态② 面板沿用既有整收 margin-left:-264px（一个字节不动）', 'marginLeft=' + s2.sbMl);
  ok(await ev('!!settings.sidebarCollapsed') === true, 'N7 态② 派生量 settings.sidebarCollapsed = true');
  ok(s2.hot === 'block', 'N8 ★ 态② 下 #sidebar-hotzone 热区出现（display:block）', 'display=' + s2.hot);
  ok(s2.railDisp === 'none', 'N8b 态② rail 与面板同隐（.activity-rail display:none）', 'rail=' + s2.railDisp);
  await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); 1"); await sleep(300);
  const n3 = JSON.parse(await clsOf());
  console.log('  [step3 回态③] ' + J(n3));
  ok(n3.lv === 0 && n3.rail === false && n3.collapsed === false, 'N9 ★ 第三次 → 回到 level 0（三档可循环）', 'class=' + n3.cls);
  ok((await ev("document.body.classList.contains('sidebar-listbar')")) === false, 'N10 全程无 sidebar-listbar 残留');

  // ---- 入口替身（承 #btn-sb-restore 退役的「恢复完整侧栏」能力）----
  // 替身①：rail 选中标签（态① 点选中的「文档」标签 → 回态③）
  await setLevel(1); await sleep(150);
  const tabClick = await ev("(function(){var b=document.querySelector('#activity-rail .rail-tab');if(!b)return 'NOBTN';b.click();return 1;})()");
  await sleep(320);
  const t1 = JSON.parse(await clsOf());
  const t1w = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  ok(tabClick === 1 && t1.lv === 0 && t1.rail === false && t1.collapsed === false,
    'N11 ★ 替身① rail 选中标签：态① 点「文档」标签 → 回态③（面板复现）', 'lv=' + t1.lv + ' class=' + t1.cls);
  ok(t1w === 264, 'N11b ★ 回态③ 后 #sidebar 宽 = 264px', 'w=' + t1w);
  // 替身②：Ctrl+\（脚本派发 keydown → 三档循环）
  await setLevel(0); await sleep(150);
  await ev(CTRL_BACKSLASH); await sleep(300);
  const c1 = await levelNow();
  await ev(CTRL_BACKSLASH); await sleep(300);
  const c2 = await levelNow();
  await ev(CTRL_BACKSLASH); await sleep(300);
  const c3 = await levelNow();
  ok(c1 === 1 && c2 === 2 && c3 === 0, 'N12 ★ 替身② Ctrl+\\ ：0→1→2→0 三档循环（与命令面板项同一 toggleSidebar；v3.2 REQ #10 起顶栏 ☰ 已退役，故用 Ctrl+\\）', c1 + '→' + c2 + '→' + c3);
  // 替身③：#sidebar-hotzone 悬停（态② → sidebar-peek 临时展开）
  await setLevel(2); await sleep(200);
  await hoverHotzone(); await sleep(250);
  const h1 = JSON.parse(await ev("(function(){return JSON.stringify({peek:document.body.classList.contains('sidebar-peek'),sbMl:getComputedStyle(document.getElementById('sidebar')).marginLeft,railDisp:getComputedStyle(document.getElementById('activity-rail')).display});})()"));
  await leaveHotzone(); await sleep(250);
  const h2 = await ev("document.body.classList.contains('sidebar-peek')");
  ok(h1.peek === true && h1.sbMl === '0px' && h1.railDisp === 'flex',
    'N13 ★ 替身③ #sidebar-hotzone：态② 悬停热区 → body.sidebar-peek（面板归位 + rail 复现）', 'ml=' + h1.sbMl + ' rail=' + h1.railDisp);
  ok(h2 === false, 'N13b 离开热区 → sidebar-peek 收起');
  // 替身④：顶栏 ☰（#tb-sidebar-toggle click → 循环前进）
  await setLevel(1); await sleep(150);
  await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:String.fromCharCode(92),ctrlKey:true,bubbles:true,cancelable:true})); 1"); await sleep(300);
  const d1 = await levelNow();
  ok(d1 === 2, 'N14 ★ 替身④ Ctrl+\\（v3.2 REQ #10 起顶栏 ☰ 已退役）：态① 触发 → 态②（三档循环前进）', 'lv=' + d1);
  await setLevel(0);

  // ========================================================================
  console.log('\n--- W. ★ 宽度真源（面板 264 / rail 48）---');
  const w0b = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  ok(w0b === 264, 'W1 ★ 态③ #sidebar 实测宽 = 264px（--sidebar-w；v2.16 M3-b 收窄）', 'w=' + w0b);
  const wRail = await ev("Math.round(document.getElementById('activity-rail').getBoundingClientRect().width)");
  const wRailTok = await ev("getComputedStyle(document.documentElement).getPropertyValue('--rail').trim()");
  ok(wRail === 48, 'W2 ★ #activity-rail 实测宽 = 48px（48px 真源已由 #sidebar 迁到 rail）', 'w=' + wRail);
  ok(wRailTok === '48px', 'W2b ★ --rail token = 48px（rail 宽度唯一真源）', '--rail=' + wRailTok);

  // ========================================================================
  console.log('\n--- R. ★ 「文档」悬停浮层（#doc-peek，承原圆标条 R1–R8 语义） ---');
  await ev("setView('list'); 1"); await sleep(300);
  await setLevel(0);
  // 先确认态③「不弹」（浮层仅面板不可见时弹，避免与面板内同一份列表重复）
  await hoverDocsTab(); await sleep(220);
  const noPop = await isFloatOpen();
  ok(noPop === false, 'R11 ★ 态③ 悬停「文档」标签**不弹**浮层（面板里已是同一份列表，守卫 sidebarLevelOf()===0）');
  // 态①：悬停弹出
  await setLevel(1); await sleep(200);
  await hoverDocsTab(); await sleep(260);
  ok(await isFloatOpen() === true, 'R0 ★ 态① 悬停 rail「文档」标签 → #doc-peek 弹出（承接圆标条能力）');
  const rj = JSON.parse(await ev("(function(){var kw=currentKw();var shown=items.filter(function(it){return matchesFilters(it,kw);});var keys={};var n=0;shown.forEach(function(it){var k=listGroupOf(it).key;if(!keys[k]){keys[k]=1;n++;}});var p=document.getElementById('doc-peek');var dots=p.querySelectorAll('.doc-dot');var on=p.querySelectorAll('.doc-dot.on');var first=dots[0];" +
    "function titleOf(it){var b=[];b.push(String(it.title||it.name||'').trim()||'（无标题）');if(it.date)b.push(it.date);var w=Number(it.words);if(w>0)b.push(w+' 字');var s=b.join(' · ');if(it.file===currentRel)s+='（当前）';return s;}" +
    // ★ 期望序 = renderDocPeek 的**渲染序**（按 listGroupOf 分组：先见即建桶 + sink 沉底，与 #list 卡片组序同源），
    //   而非 items 原始序 —— 浮层按组渲染，逐条对齐必须用渲染序，否则 per-index 比较无意义（口径修正）。
    "var buckets={},order=[];shown.forEach(function(it){var g=listGroupOf(it);if(!buckets[g.key]){buckets[g.key]={sink:!!g.sink,items:[]};order.push(g.key);}buckets[g.key].items.push(it);});" +
    "var gkeys=order.filter(function(k){return !buckets[k].sink;}).concat(order.filter(function(k){return buckets[k].sink;}));var ordered=[];gkeys.forEach(function(k){buckets[k].items.forEach(function(it){ordered.push(it);});});" +
    "var expected=ordered.map(titleOf);var rawExpected=shown.map(titleOf);" +
    "var mismatch=0;for(var i=0;i<dots.length;i++){if(dots[i].title!==expected[i])mismatch++;}" +
    "var rawMismatch=0;for(var i=0;i<dots.length;i++){if(dots[i].title!==rawExpected[i])rawMismatch++;}" +
    "var tri=shown.filter(function(it){return it.date&&Number(it.words)>0;}).length;var withSep=0,withWord=0;for(var j=0;j<dots.length;j++){if(dots[j].title.indexOf(' · ')>=0)withSep++;if(dots[j].title.indexOf('字')>=0)withWord++;}" +
    "return JSON.stringify({docs:shown.length,groups:n,dots:dots.length,gs:p.querySelectorAll('.doc-dot .g').length,onN:on.length,onTitle:on[0]?on[0].title:'',cur:currentRel,firstDot:first?(first.childNodes[0]&&first.childNodes[0].nodeValue):'',firstTitle:ordered[0]?String(ordered[0].title||ordered[0].name||'').trim():'',mismatch:mismatch,rawMismatch:rawMismatch,tri:tri,withSep:withSep,withWord:withWord});})()"));
  console.log('  [diag] ' + J(rj));
  ok(rj.dots === rj.docs, 'R1 ★ .doc-dot 数 == 显示集条数（同一 items+matchesFilters 口径）', 'dots=' + rj.dots + ' docs=' + rj.docs);
  ok(rj.gs === rj.groups, 'R2 ★ .g 组标记数 == 分组数（每组末条一个）', 'gs=' + rj.gs + ' groups=' + rj.groups);
  ok(rj.onN === 1 && rj.onTitle.indexOf('（当前）') >= 0, 'R3 ★ .on 唯一且 title 末尾带「（当前）」（= currentRel）', 'onN=' + rj.onN + ' title=' + rj.onTitle);
  ok(rj.mismatch === 0, 'R4 ★ 每条 tooltip == 「标题 · 日期 · 字数」（当前项补「（当前）」）——逐条对齐 docDotTitle 口径（渲染序）', 'mismatch=' + rj.mismatch + '/' + rj.dots + ' rawMismatch=' + rj.rawMismatch + ' sample=' + rj.onTitle);
  ok(rj.withSep >= 1 && rj.withWord >= 1 && (rj.tri === 0 || (rj.withSep >= rj.tri && rj.withWord >= rj.tri)),
    'R4b ★ 三件套格式被真实覆盖（含日期+字数的条目都带「 · 」分隔与「字」）', 'tri=' + rj.tri + ' withSep=' + rj.withSep + ' withWord=' + rj.withWord);
  // R4c/R4d：R4 的 expected 是**复刻** listGroupOf 分组算法构造的（与实现同源 → 存在**同源假绿**：
  //   若 renderDocPeek 分组有缺陷、复刻同样有缺陷 → 恒绿）。故补两条**不依赖复刻**的独立第二源断言：
  //   以 #list 的**真实卡片**为准（renderList 是分组参考实现，与 renderDocPeek 是两段独立代码）。
  const rj2 = JSON.parse(await ev("(function(){var p=document.getElementById('doc-peek');var dots=Array.prototype.slice.call(p.querySelectorAll('.doc-dot'));" +
    "var dseq=dots.map(function(d){return (d.childNodes[0]&&d.childNodes[0].nodeValue)||'';});" +
    "var dtitles=dots.map(function(d){return d.title||'';});" +
    "var l=document.getElementById('list');var kids=Array.prototype.slice.call(l.children);var iseq=[],sizes=[],cur=-1;" +
    "kids.forEach(function(k){if(k.classList.contains('type-header')){if(cur>=0)sizes.push(cur);cur=0;}else if(k.classList.contains('item')){var t=k.querySelector('.t');iseq.push(t?String(t.textContent||'').trim():'');if(cur<0)cur=0;cur++;}});" +
    "if(cur>0)sizes.push(cur);" +
    "var ends=[],acc=0;sizes.forEach(function(s){acc+=s;ends.push(acc);});" +
    "var dotEnds=[];dots.forEach(function(d,i){if(d.querySelector('.g'))dotEnds.push(i+1);});" +
    "function fc(s){return s?Array.from(s)[0]:'\\u2022';}" +
    "var N=Math.max(dseq.length,iseq.length);var fcEq=(dseq.length===iseq.length);for(var i=0;i<N&&fcEq;i++){if(fc(dseq[i])!==fc(iseq[i]))fcEq=false;}" +
    "var prefEq=(dseq.length===iseq.length);for(var j=0;j<iseq.length&&prefEq;j++){if(dtitles[j].indexOf(iseq[j])!==0)prefEq=false;}" +
    "var endsEq=(dotEnds.length===ends.length);for(var m=0;m<ends.length&&endsEq;m++){if(dotEnds[m]!==ends[m])endsEq=false;}" +
    "return JSON.stringify({dN:dseq.length,iN:iseq.length,fcEq:fcEq,prefEq:prefEq,endsEq:endsEq,dotEnds:dotEnds,listEnds:ends,sizes:sizes});})()"));
  console.log('  [diag] 交叉源(#list) ' + J(rj2));
  ok(rj2.dN === rj2.iN && rj2.fcEq === true && rj2.prefEq === true,
    'R4c ★ 浮层 dot 序列 == #list 真实卡片序列（独立第二源：首字序 + 标题前缀，不依赖 listGroupOf 复刻）',
    'dotN=' + rj2.dN + ' listN=' + rj2.iN + ' fcEq=' + rj2.fcEq + ' prefEq=' + rj2.prefEq);
  ok(rj2.endsEq === true && rj2.dotEnds.length === rj2.sizes.length,
    'R4d ★ 组边界独立源：.g 组末标记位置 == #list 各组累计条数（证组内连续 + 组序=首见序，不依赖复刻）',
    'dotEnds=' + J(rj2.dotEnds) + ' listEnds=' + J(rj2.listEnds) + ' sizes=' + J(rj2.sizes));
  ok(rj.firstDot === (rj.firstTitle ? Array.from(rj.firstTitle)[0] : '•') || rj.firstTitle === '',
    'R5 ★ 首个圆标首字 == 首个文档标题首字（空标题回退 •）', 'dot=' + rj.firstDot + ' title0=' + rj.firstTitle);
  const beforeCur = await ev('currentRel');
  const clicked = await ev("(function(){var d=document.querySelectorAll('#doc-peek .doc-dot');for(var i=0;i<d.length;i++){if(!d[i].classList.contains('on')){d[i].click();return true;}}return false;})()");
  await sleep(650);
  // 点击可能触发 renderDocPeek 重绘（.on 跟随）；若浮层被收则重开再判定
  if (!(await isFloatOpen())) { await hoverDocsTab(); await sleep(250); }
  const afterCur = await ev('currentRel');
  const onAfter = await ev("(function(){var on=document.querySelectorAll('#doc-peek .doc-dot.on');return JSON.stringify({n:on.length,tail:(on[0]&&on[0].title)?on[0].title.slice(-4):''});})()");
  ok(clicked === true, 'R6 存在可点的非当前圆标（文档数 ≥ 2 时）', 'docs=' + rj.docs);
  ok(afterCur !== beforeCur, 'R7 ★ 点圆标 → currentRel 切换（复用 openFile 打开路径）', beforeCur + ' -> ' + afterCur);
  ok(JSON.parse(onAfter).n === 1 && /（当前）/.test(JSON.parse(onAfter).tail + ''), 'R8 ★ 点击后 .on 跟随新当前文档', onAfter);
  // 几何：position:fixed + 有效 z-index（浮层族口径 ≥30）
  const fg = JSON.parse(await ev("(function(){var p=document.getElementById('doc-peek');var cs=getComputedStyle(p);var r=p.getBoundingClientRect();return JSON.stringify({pos:cs.position,z:cs.zIndex,zInt:parseInt(cs.zIndex||'0',10),w:Math.round(r.width),h:Math.round(r.height),overflowY:cs.overflowY,maxH:cs.maxHeight});})()"));
  console.log('  [diag] 浮层几何 ' + J(fg));
  ok(fg.pos === 'fixed' && fg.zInt >= 30, 'R9 ★ 浮层 position:fixed + 有效 z-index ≥30（对齐 #ctx-menu / #selbar 浮层族）', 'pos=' + fg.pos + ' z=' + fg.z);
  // 鼠标移出浮层 → 收起
  await leaveFloat(); await sleep(220);
  ok(await isFloatOpen() === false, 'R10 ★ 鼠标移出浮层（或标签）→ 浮层收起');
  // 展开集完整性：鼠标从标签移入浮层 **不应** 收起（relatedTarget 在浮层内则保留）
  await hoverDocsTab(); await sleep(220);
  const inside = await ev("(function(){var b=document.querySelector('#activity-rail .rail-tab');var p=document.getElementById('doc-peek');var child=p.querySelector('.doc-dot')||p;b.dispatchEvent(new MouseEvent('mouseleave',{bubbles:false,relatedTarget:child}));return 1;})()");
  await sleep(160);
  ok(inside === 1 && (await isFloatOpen()) === true, 'R10b ★ 标签 → 浮层的位移不算「移出」（relatedTarget 在浮层内时保持展开）');
  // 态②（peek 之后 rail 可见）悬停亦弹
  await leaveFloat(); await sleep(150);
  await setLevel(2); await sleep(150);
  await hoverHotzone(); await sleep(200);
  await hoverDocsTab(); await sleep(250);
  ok(await isFloatOpen() === true, 'R12 ★ 态②（热区 peek 使 rail 复现）悬停「文档」标签亦弹浮层（hover-only 覆盖态①/态②）');
  await leaveFloat(); await sleep(120);
  await leaveHotzone(); await sleep(200);
  // 焦点断言（不许放宽 / SKIP）：rail 标签与浮层圆标都是真 <button>，可见时可聚焦；态②隐藏时不可聚焦
  await send('Page.bringToFront', {});
  await setLevel(0); await sleep(200);
  const hasFocus = await ev('document.hasFocus()');
  const f1 = await ev("(function(){var b=document.querySelector('#activity-rail .rail-tab');if(!b)return 'NOBTN';if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();b.focus();return (b.tagName==='BUTTON')&&(document.activeElement===b)?'FOCUSED':'NOTFOCUSED';})()");
  ok(f1 === 'FOCUSED', 'RF1 ★ rail 标签是真 <button> 且可见时可聚焦（键盘可达，不放宽）', 'hasFocus=' + hasFocus + ' → ' + f1);
  await setLevel(1); await sleep(150);
  await hoverDocsTab(); await sleep(220);
  const f2 = await ev("(function(){var d=document.querySelector('#doc-peek .doc-dot');if(!d)return 'NODOT';if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();d.focus();return (d.tagName==='BUTTON')&&(document.activeElement===d)?'FOCUSED':'NOTFOCUSED';})()");
  ok(f2 === 'FOCUSED', 'RF2 ★ 浮层圆标是真 <button> 且可聚焦（不放宽）', f2);
  await leaveFloat(); await sleep(150);
  await setLevel(2); await sleep(200);
  const f3 = await ev("(function(){var b=document.querySelector('#activity-rail .rail-tab');if(!b)return 'NOBTN';if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();b.focus();return document.activeElement===b?'FOCUSED':'NOTFOCUSED';})()");
  ok(f3 === 'NOTFOCUSED', 'RF3 ★ 态② rail 隐藏（display:none）时标签不可聚焦（脱离焦点序）', f3);
  await setLevel(0);

  // ========================================================================
  console.log('\n--- O. ★ 长列表 + 短窗：浮层自身可滚、不撑破视口 ---');
  const libOpts = JSON.parse(await ev("(function(){var s=document.getElementById('lib-select');return JSON.stringify(Array.prototype.map.call(s.options,function(o){return o.value;}));})()"));
  let bestLib = origLib, bestN = -1;
  for (const v of libOpts) {
    if (bestN >= 40) break; // 已够长（≥40 条 → 8 行，短窗必溢出），不再切更大的库（大库读正文可能拖垮 CDP）
    let n = -1;
    try {
      await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(v) + ";s.dispatchEvent(new Event('change'));return 1;})()");
      await sleep(650);
      n = (await ev("(typeof flatFiles!=='undefined'?flatFiles.length:-1)")) || 0;
    } catch (e) {
      console.log('  [diag] 库 ' + v + ' 切换超时/异常，跳过：' + ((e && e.message) || e));
      continue;
    }
    console.log('  [diag] 库 ' + v + ' 文档数 = ' + n);
    if (n > bestN) { bestN = n; bestLib = v; }
  }
  await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(bestLib) + ";s.dispatchEvent(new Event('change'));return 1;})()");
  await sleep(700);
  await ev("setView('list'); 1"); await sleep(300);
  await setLevel(1); await sleep(200);
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 400, deviceScaleFactor: 1, mobile: false });
  await sleep(400);
  await hoverDocsTab(); await sleep(260); // 先短窗再悬停 → 浮层按短窗定位
  const ov = JSON.parse(await ev("(function(){var p=document.getElementById('doc-peek');var rail=document.getElementById('activity-rail');var vh=window.innerHeight;var pr=p.getBoundingClientRect();var rr=rail.getBoundingClientRect();return JSON.stringify({lib:document.getElementById('lib-select').value,docs:(typeof flatFiles!=='undefined'?flatFiles.length:'?'),itemsOnScreen:(typeof items!=='undefined'?items.length:'?'),dots:document.querySelectorAll('#doc-peek .doc-dot').length,scrollH:p.scrollHeight,clientH:p.clientHeight,canScroll:p.scrollHeight>p.clientHeight,overflowY:getComputedStyle(p).overflowY,pBottom:Math.round(pr.bottom),railBottom:Math.round(rr.bottom),vh:vh,open:!p.classList.contains('hidden')});})()"));
  console.log('  [diag 短窗溢出] ' + J(ov));
  ok(ov.dots >= 10 && ov.open === true, 'O0 ★ 已切到长列表库且浮层展开（圆标数 ≥ 10，真·长列表）', 'lib=' + ov.lib + ' docs=' + ov.docs + ' dots=' + ov.dots);
  ok(ov.canScroll === true && ov.overflowY === 'auto', 'O1 ★ 长列表 + 短窗下 #doc-peek 自身溢出可滚（max-height 约束 + overflow-y:auto）', ov.scrollH + '>' + ov.clientH + ' overflowY=' + ov.overflowY);
  ok(ov.railBottom <= ov.vh + 1, 'O2 ★ #activity-rail 不撑破视口（底边 ≤ 视口高）', 'railBottom=' + ov.railBottom + ' vh=' + ov.vh);
  ok(ov.pBottom <= ov.vh + 1, 'O3 ★ 浮层底边 ≤ 视口高（不溢出视口底）', 'pBottom=' + ov.pBottom + ' vh=' + ov.vh);
  await send('Emulation.clearDeviceMetricsOverride', {});
  await leaveFloat(); await sleep(200);

  // ========================================================================
  console.log('\n--- X. ★ v2.18 M2：T2 搜索面板互斥切换 + rail 库入口 + 键盘模型 ---');
  await send('Page.bringToFront', {});
  const sideTabNow = () => ev('settings.sideTab');
  const disp = (sel) => ev("(function(){var e=document.querySelector(" + JSON.stringify(sel) + ");return e?getComputedStyle(e).display:'NOEL';})()");
  const clickTab = (id) => ev("(function(){var b=document.querySelector('#activity-rail .rail-tab[data-tab=" + JSON.stringify(id) + "]');if(!b)return 'NOBTN';b.click();return 1;})()");
  const clickSel = (sel) => ev("(function(){var e=document.querySelector(" + JSON.stringify(sel) + ");if(!e)return 'NOEL';e.click();return 1;})()");
  // 建立基准态：确定性置 sideTab + 态③（不用 click，避免点「已选中标签」触发收起）
  const setSideTab = (id) => ev("(function(){persist({sideTab:" + JSON.stringify(id) + ",sidebarLevel:0,sidebarCollapsed:false});applyCollapse();return 1;})()");
  // 在目标元素上派发 keydown（焦点先落到该元素；返回聚焦后 activeElement 的 data-tab）
  const fireKey = (sel, k) => ev("(function(){var e=document.querySelector(" + JSON.stringify(sel) + ");if(!e)return 'NOEL';e.focus();e.dispatchEvent(new KeyboardEvent('keydown',{key:" + JSON.stringify(k) + ",bubbles:true,cancelable:true}));var a=document.activeElement;return (a&&a.dataset&&a.dataset.tab)?a.dataset.tab:(a===e?'SELF':(a?a.tagName:'NULL'));})()");
  const paneState = () => ev("(function(){return JSON.stringify({tab:settings.sideTab,sideTools:getComputedStyle(document.getElementById('side-tools')).display,typeOps:getComputedStyle(document.getElementById('type-ops')).display,sp:getComputedStyle(document.getElementById('search-pane')).display,tree:getComputedStyle(document.getElementById('tree')).display,body:document.body.classList.contains('side-tab-search')});})()");

  // X-A：面板互斥切换（验收判据 = 旧面板 display:none，切回原样恢复、无叠加/无丢失）
  await setSideTab('docs'); await sleep(250);
  const A0 = JSON.parse(await paneState());
  ok(A0.tab === 'docs' && A0.sp === 'none' && A0.sideTools !== 'none' && A0.body === false,
    'X1 ★ T1（docs）档：T1 内容可见 + #search-pane display:none（互斥非叠加）', 'sideTools=' + A0.sideTools + ' searchPane=' + A0.sp);
  await clickTab('search'); await sleep(350);
  const A1 = JSON.parse(await paneState());
  ok(A1.tab === 'search' && A1.body === true, 'X2 ★ 点 rail「搜索」标签 → settings.sideTab=search + body.side-tab-search', 'tab=' + A1.tab);
  ok(A1.sp !== 'none', 'X3 ★ T2 档：#search-pane 可见', 'display=' + A1.sp);
  ok(A1.sideTools === 'none' && A1.typeOps === 'none' && A1.tree === 'none',
    'X3b ★ T2 档：T1 内容（#side-tools / #type-ops / #tree）display:none —— **互斥而非叠加**（M2 验收判据）',
    'sideTools=' + A1.sideTools + ' typeOps=' + A1.typeOps + ' tree=' + A1.tree);
  // 搜索面板内容：输入 → 结果（文档名搜索，无新 IPC）
  const sx = await ev("(function(){var i=document.querySelector('#search-pane .search-pane-input');if(!i)return 'NOIN';i.value='a';i.dispatchEvent(new Event('input'));return 1;})()");
  await sleep(450);
  const sr = JSON.parse(await ev("(function(){var r=document.getElementById('search-pane-results');return JSON.stringify({n:r?r.querySelectorAll('.item').length:-1,head:r&&r.querySelector('.type-header')?r.querySelector('.type-header').textContent:'',empty:r&&r.querySelector('.empty-tip')?r.querySelector('.empty-tip').textContent:''});})()"));
  console.log('  [diag] 搜索面板结果 ' + J(sr));
  ok(sx === 1 && sr.n >= 0 && (sr.n > 0 || sr.empty !== ''),
    'X4 ★ T2 搜索面板输入触发渲染（结果 .item 或空态，不抛）', 'items=' + sr.n + ' head=' + sr.head + ' empty=' + sr.empty);
  await clickTab('docs'); await sleep(350);
  const A2 = JSON.parse(await paneState());
  ok(A2.tab === 'docs' && A2.sp === 'none' && A2.sideTools !== 'none' && A2.body === false,
    'X5 ★ 切回 T1：T1 内容原样恢复 + #search-pane 复隐（无叠加 / 无丢失）', 'sideTools=' + A2.sideTools + ' searchPane=' + A2.sp);
  // 命令入口：CMD_ITEMS.search.run() → 切 search + 聚焦面板输入框
  await ev("(function(){var it=(typeof CMD_ITEMS!=='undefined'?CMD_ITEMS:[]).filter(function(x){return x.id==='search';})[0];if(it)it.run();return 1;})()");
  await sleep(450);
  const X6 = JSON.parse(await ev("(function(){var i=document.querySelector('#search-pane .search-pane-input');return JSON.stringify({tab:settings.sideTab,focusInPane:document.activeElement===i});})()"));
  ok(X6.tab === 'search' && X6.focusInPane === true, 'X6 ★ CMD_ITEMS.search → 切 search 标签 + 焦点落 #search-pane 输入框', J(X6));
  await setSideTab('docs'); await sleep(250);

  // X-B：rail 库入口（#rail-lib）
  const libInfo = JSON.parse(await ev("(function(){var r=document.getElementById('activity-rail');var b=document.getElementById('rail-lib');var topbar=document.querySelector('#topbar');var sidebar=document.getElementById('sidebar');return JSON.stringify({exist:!!b,firstChild:r.firstElementChild?r.firstElementChild.id:'',inRail:!!(r&&b&&r.contains(b)),notInTopbar:!(topbar&&b&&topbar.contains(b)),notInSidebar:!(sidebar&&b&&sidebar.contains(b)),cls:b?b.className:'',tag:b?b.tagName:''});})()"));
  console.log('  [diag] #rail-lib ' + J(libInfo));
  ok(libInfo.exist && libInfo.inRail && libInfo.firstChild === 'rail-lib' && libInfo.tag === 'BUTTON',
    'X7 ★ #rail-lib 在 #activity-rail 内且为首子项（位置硬约束 → 顶栏 1f2/1f3 天然安全）', J(libInfo));
  ok(libInfo.notInTopbar && libInfo.notInSidebar, 'X7b ★ #rail-lib 不在 #topbar / #sidebar 内（不破 1f2/1f3）', J(libInfo));
  ok(libInfo.cls.split(' ').indexOf('rail-tab') < 0 && /rail-lib/.test(libInfo.cls),
    'X8 ★ #rail-lib 用新 class .rail-lib（不复用 .rail-tab，不污染「标签数」语义）', 'cls=' + libInfo.cls);
  const noDup = await ev("document.querySelectorAll('#rail-lib').length");
  const libSelStill = await ev("!!document.getElementById('lib-select')");
  ok(noDup === 1 && libSelStill === true, 'X9 ★ 未复用 id="lib-select"（#rail-lib 唯一 + 顶栏 #lib-select 仍在）', 'railLibN=' + noDup + ' libSelect=' + libSelStill);
  await clickSel('#rail-lib'); await sleep(300);
  const pk = JSON.parse(await ev("(function(){var p=document.getElementById('rail-lib-peek');return JSON.stringify({open:!!p&&!p.classList.contains('hidden')&&getComputedStyle(p).display!=='none',pos:p?getComputedStyle(p).position:'',z:p?parseInt(getComputedStyle(p).zIndex||'0',10):0,items:p?p.querySelectorAll('.lib-peek-item').length:-1,on:p?p.querySelectorAll('.lib-peek-item.on').length:-1,opts:document.getElementById('lib-select').options.length});})()"));
  console.log('  [diag] 库浮层 ' + J(pk));
  ok(pk.open === true && pk.pos === 'fixed' && pk.z >= 30, 'X10 ★ 点 #rail-lib → 库列表浮层弹出（fixed + z≥30，同 #doc-peek 族）', J(pk));
  ok(pk.items === pk.opts && pk.on === 1, 'X11 ★ 浮层条目数 == #lib-select 选项数；.on 唯一（与当前库同源）', 'items=' + pk.items + '/' + pk.opts + ' on=' + pk.on);
  const curLib = await ev("document.getElementById('lib-select').value");
  const switched = await ev("(function(){var p=document.getElementById('rail-lib-peek');if(!p)return 'NOP';var items=p.querySelectorAll('.lib-peek-item');for(var i=0;i<items.length;i++){if(!items[i].classList.contains('on')){items[i].click();return 'clicked';}}return 'onlyone';})()");
  await sleep(900);
  const afterLib = await ev("document.getElementById('lib-select').value");
  const activeLibNow = await ev("typeof activeLibId!=='undefined'?activeLibId:''");
  ok(switched === 'onlyone' || (switched === 'clicked' && afterLib === activeLibNow && afterLib !== curLib),
    'X12 ★ rail 库入口切库 → 与顶栏 #lib-select 状态一致（同一 switchLibrary 单一真源）',
    'switch=' + switched + ' ' + curLib + ' -> ' + afterLib + ' active=' + activeLibNow);
  await ev("(function(){if(typeof closeLibPeek==='function')closeLibPeek();return 1;})()"); await sleep(150);
  await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(origLib) + ";s.dispatchEvent(new Event('change'));return 1;})()"); await sleep(900);

  // X-C：键盘模型（role + ↑/↓ + Home/End + Enter；焦点≠选中）
  const roleInfo = JSON.parse(await ev("(function(){var r=document.getElementById('activity-rail');return JSON.stringify({role:r.getAttribute('role'),ori:r.getAttribute('aria-orientation'),lbl:r.getAttribute('aria-label')});})()"));
  ok(roleInfo.role === 'toolbar' && roleInfo.ori === 'vertical' && !!roleInfo.lbl,
    'X13 ★ #activity-rail role="toolbar" + aria-orientation="vertical" + aria-label 保留', J(roleInfo));
  await setSideTab('docs'); await sleep(250);
  const roving = JSON.parse(await ev("(function(){var ts=document.querySelectorAll('#activity-rail .rail-tab');var out=[];for(var i=0;i<ts.length;i++)out.push({tab:ts[i].dataset.tab,ti:ts[i].tabIndex,on:ts[i].classList.contains('on')});return JSON.stringify(out);})()"));
  console.log('  [diag] rail tabs ' + J(roving));
  ok(roving.filter(function(x){return x.ti===0;}).length === 1 && roving.filter(function(x){return x.on && x.ti===0;}).length === 1,
    'X14 ★ roving tabindex：选中项 tabindex=0（唯一）、其余 -1', J(roving));
  const beforeArrow = await sideTabNow();
  const kd = await fireKey('#activity-rail .rail-tab[data-tab="docs"]', 'ArrowDown');
  const afterArrow = await sideTabNow();
  // v2.19.1 #6：recent 提到 docs 正下方 → ↓ 焦点从「文档」落到「最近」（迁移项：原期望 search）。
  ok(kd === 'recent', 'X15 ★ ↓ 焦点从「文档」移到「最近」标签（垂直 toolbar 用 ↑/↓，APG 口径；v2.19.1 #6 顺序随实现搬家）', 'focused=' + kd);
  ok(afterArrow === beforeArrow, 'X15b ★ 焦点移动**不改变选中态**（焦点≠选中）', beforeArrow + ' -> ' + afterArrow);
  const ku = await fireKey('#activity-rail .rail-tab[data-tab="search"]', 'ArrowUp');
  // v2.19.1 #6：search 的前一项由 docs 变为 recent（迁移项：原期望 docs）。
  ok(ku === 'recent', 'X15c ★ ↑ 焦点从「搜索」回到「最近」（v2.19.1 #6 顺序随实现搬家）', 'focused=' + ku);
  const khome = await fireKey('#activity-rail .rail-tab[data-tab="search"]', 'Home');
  const kend = await fireKey('#activity-rail .rail-tab[data-tab="docs"]', 'End');
  // v2.18 M3：RAIL_TABS 增第 3 项 types（原 M2 只有 docs/search 时是 search）。
  // v2.18 T4：再增第 4 项 recent → End 跳尾落到 recent（迁移项：原期望 types）。
  // v2.19 B1：T3 types 退役 + 四类内容标签（diary/note/meeting/todo）升为 rail 直选 + T6 ai →
  //   rail 恰 8 项、尾项 = ai ⇒ End 跳尾落到 ai（迁移项：原期望 recent）。
  ok(khome === 'docs' && kend === 'ai', 'X16 ★ Home 跳首（docs）/ End 跳尾（ai，8 标签尾项）', 'home=' + khome + ' end=' + kend);
  const beforeEnter = await sideTabNow();
  await fireKey('#activity-rail .rail-tab[data-tab="search"]', 'Enter');
  await sleep(400);
  const afterEnter = await sideTabNow();
  ok(afterEnter === 'search', 'X17 ★ Enter 激活焦点所在标签（切到 search）', beforeEnter + ' -> ' + afterEnter);
  await setSideTab('docs'); await sleep(300);

  // ========================================================================
  console.log('\n--- X-D. ★ v2.18 M2 a11y 实现红灯闭环：R1 焦点还原 / R2 去 dedupe / P2 落点 ---');
  const focusInfo = () => ev("(function(){var a=document.activeElement;var r=document.getElementById('activity-rail');return JSON.stringify({tag:a?a.tagName:'',tab:(a&&a.dataset&&a.dataset.tab)||'',isBody:a===document.body,isRailTab:!!(a&&a.classList&&a.classList.contains('rail-tab')),inRail:!!(r&&a&&r.contains(a)),isLibBtn:!!(a&&a.id==='rail-lib')});})()");
  const stateNow = () => ev("(function(){return JSON.stringify({tab:settings.sideTab,lv:sidebarLevelOf()});})()");
  // 焦点不在 rail 时派发 keydown（先 blur，再 dispatch 到 railEl 本身）——专测 P2 首键落点
  const fireKeyOnRail = (k) => ev("(function(){var r=document.getElementById('activity-rail');if(document.activeElement&&document.activeElement.blur)document.activeElement.blur();r.dispatchEvent(new KeyboardEvent('keydown',{key:" + JSON.stringify(k) + ",bubbles:true,cancelable:true}));var a=document.activeElement;return (a&&a.dataset&&a.dataset.tab)?a.dataset.tab:(a===r?'RAIL':(a?a.tagName:'NULL'));})()");

  // R1-①：Enter 激活后焦点还原到选中标签（renderActivityRail innerHTML='' 后若不还原 → 掉到 body）
  await send('Page.bringToFront', {});
  await setSideTab('docs'); await sleep(250);
  await fireKey('#activity-rail .rail-tab[data-tab="search"]', 'Enter');
  await sleep(400);
  const r1a = JSON.parse(await focusInfo());
  const r1s = JSON.parse(await stateNow());
  ok(r1s.tab === 'search' && r1a.isRailTab === true && r1a.tab === 'search',
    'R1-① ★ Enter 激活后焦点还原到选中标签（activeElement.dataset.tab === settings.sideTab）',
    'sideTab=' + r1s.tab + ' focusTab=' + r1a.tab + ' isRailTab=' + r1a.isRailTab + ' isBody=' + r1a.isBody);
  // R1-②：激活后 ↑/↓ 仍能移动焦点（焦点没被「锁死」/掉出 rail）
  //   v2.19.1 #6：recent 提到 docs 正下方 → search 的 ↑ 与 docs 的 ↓ 都落「最近」（迁移项：原期望 docs/search）。
  const r1b = await fireKey('#activity-rail .rail-tab[data-tab="search"]', 'ArrowUp');
  const r1c = await fireKey('#activity-rail .rail-tab[data-tab="docs"]', 'ArrowDown');
  ok(r1b === 'recent' && r1c === 'recent',
    'R1-② ★ 激活后 ↑/↓ 焦点仍能移动（search→recent→docs→recent，键盘流未断；v2.19.1 #6 顺序随实现搬家）',
    'up=' + r1b + ' down=' + r1c);
  // P2：焦点不在 rail 时，↓ 与 ↑ **都直接落到选中项**（旧实现 ↓ 落「选中项+1」）
  await setSideTab('search'); await sleep(250); // 选中 = search（index 1）：旧实现 ↓ 会落 docs，最能区分
  const p2d = await fireKeyOnRail('ArrowDown');
  const p2u = await fireKeyOnRail('ArrowUp');
  ok(p2d === 'search' && p2u === 'search',
    'P2 ★ 焦点不在 rail 时 ↓ 与 ↑ 都直接落到**选中项**（旧实现：↓/↑ 均落 docs）',
    'down=' + p2d + ' up=' + p2u);
  // R2：键盘激活**恰好一次**（单步判定：tab 切到目标 + level 仍 0；双触发会再走一步 → level=1）
  await setSideTab('docs'); await sleep(250);
  await fireKey('#activity-rail .rail-tab[data-tab="search"]', 'Enter');
  await sleep(400);
  const r2a = JSON.parse(await stateNow());
  ok(r2a.tab === 'search' && r2a.lv === 0,
    'R2-a ★ Enter 激活恰好一次（单步：tab=search 且 level 仍 0；双触发 → level=1）', 'tab=' + r2a.tab + ' lv=' + r2a.lv);
  await setSideTab('docs'); await sleep(250);
  await fireKey('#activity-rail .rail-tab[data-tab="search"]', ' ');
  await sleep(400);
  const r2b = JSON.parse(await stateNow());
  ok(r2b.tab === 'search' && r2b.lv === 0,
    'R2-b ★ Space 激活恰好一次（同一单步判定）', 'tab=' + r2b.tab + ' lv=' + r2b.lv);
  // R2-c：键盘激活后**同 tick 的真实鼠标点击不再被吞**（去 dedupe 前会被 150ms 时间窗吞掉 → 停在 search）
  await setSideTab('docs'); await sleep(250);
  const r2c = await ev("(function(){var s=document.querySelector('#activity-rail .rail-tab[data-tab=\"search\"]');s.focus();s.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));var d=document.querySelector('#activity-rail .rail-tab[data-tab=\"docs\"]');d.click();return settings.sideTab;})()");
  await sleep(300);
  ok(r2c === 'docs',
    'R2-c ★ 键盘激活后同 tick 的真实鼠标点击不再被吞（去 dedupe 前被窗口吞 → 停在 search）', 'sideTab=' + r2c);
  // R2-d：**真实 Enter 键**（CDP 原生键，会走浏览器默认动作）→ 恰好一次；验证 preventDefault 抑制了原生 click
  await setSideTab('docs'); await sleep(250);
  await send('Page.bringToFront', {});
  await ev("document.querySelector('#activity-rail .rail-tab[data-tab=\"search\"]').focus(); 1");
  await send('Input.dispatchKeyEvent', { type: 'keyDown', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, code: 'Enter', key: 'Enter', text: '\r', unmodifiedText: '\r' });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', windowsVirtualKeyCode: 13, nativeVirtualKeyCode: 13, code: 'Enter', key: 'Enter' });
  await sleep(450);
  const r2d = JSON.parse(await stateNow());
  ok(r2d.tab === 'search' && r2d.lv === 0,
    'R2-d ★ 真实 Enter（CDP 原生键）激活恰好一次（单步；原生 click 未被 suppress 会 level=1）', 'tab=' + r2d.tab + ' lv=' + r2d.lv);
  // R1 反向路径：鼠标点 #rail-lib → 浮层选库 → switchLibrary → renderActivityRail，焦点**不被拽到 rail 标签**
  //   ★ 关键前置：先 focus #rail-lib（它在 rail 内）再走鼠标选库流程 —— 若按「重建前 activeElement 在 rail 内」
  //     启发式判来源，会误把鼠标流程当键盘 → 拽走焦点。本断言须先确认前置成立（beforeIsRailTab=true）。
  await setSideTab('docs'); await sleep(250);
  await send('Page.bringToFront', {});
  await ev("document.getElementById('rail-lib').focus(); 1");
  await clickSel('#rail-lib'); await sleep(300);
  const fBefore = JSON.parse(await focusInfo());
  const libSw2 = await ev("(function(){var p=document.getElementById('rail-lib-peek');if(!p)return 'NOP';var it=p.querySelectorAll('.lib-peek-item');for(var i=0;i<it.length;i++){if(!it[i].classList.contains('on')){it[i].click();return 'clicked';}}return 'onlyone';})()");
  await sleep(900);
  const fAfter = JSON.parse(await focusInfo());
  ok(fBefore.inRail === true && fAfter.isRailTab === false,
    'R1-反向 ★ 鼠标点 #rail-lib → 选库 → renderActivityRail 后焦点不被拽到 rail 标签（来源标志法；前置 = activeElement 在 rail 容器内）',
    'switch=' + libSw2 + ' beforeInRail=' + fBefore.inRail + ' beforeIsLibBtn=' + fBefore.isLibBtn + ' afterIsRailTab=' + fAfter.isRailTab + ' afterIsBody=' + fAfter.isBody);
  await ev("(function(){if(typeof closeLibPeek==='function')closeLibPeek();return 1;})()"); await sleep(150);
  await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(origLib) + ";s.dispatchEvent(new Event('change'));return 1;})()"); await sleep(900);
  await setSideTab('docs'); await sleep(300);

  // ========================================================================
  console.log('\n--- X-E. ★ v2.19 B1：T3「类型速记」档已退役（反向钉）+ 四类内容标签直选 ---');
  const t3state = () => ev("(function(){var g=function(id){var e=document.getElementById(id);return e?getComputedStyle(e).display:'NOEL';};return JSON.stringify({tab:settings.sideTab,view:view,sideTools:g('side-tools'),typeOps:g('type-ops'),sp:g('search-pane'),tree:g('tree'),todo:g('todo-pane'),list:g('list'),bodyTypes:document.body.classList.contains('side-tab-types'),bodySearch:document.body.classList.contains('side-tab-search'),paneGone:!document.getElementById('type-pane'),dockGone:!document.getElementById('type-dock'),railIds:Array.prototype.map.call(document.querySelectorAll('#activity-rail .rail-tab'),function(b){return b.dataset.tab;}),railOn:Array.prototype.filter.call(document.querySelectorAll('#activity-rail .rail-tab'),function(b){return b.classList.contains('on');}).map(function(b){return b.dataset.tab;}).join(',')});})()");
  await send('Page.bringToFront', {});
  // ① 反向钉：types 已整族退役 → 非法档值无法在 rail 表示（rail 恒 8 标签、不含 types、无选中项）。
  //   ★ 实测订正（v2.19 B1 探针实跑）：`persist({sideTab:'types'})` **不**在写入时归一（白名单归一
  //     只在 init 读盘时执行一次）→ 内存里 settings.sideTab 会停在 'types'，但 UI 层零表示：
  //     无 side-tab-types class、无 #type-pane/#type-dock、rail 不渲染该标签也无选中项。
  //     「读旧值 'types' → 回落 docs」的红线是 **init 语义**，由下方 ①-b（seed 读盘）端到端实证。
  await setSideTab('types'); await sleep(320);
  const T3 = JSON.parse(await t3state());
  console.log('  [diag T3 退役] ' + J(T3));
  ok(T3.paneGone === true && T3.dockGone === true && T3.bodyTypes === false,
    'X18 ★ v2.19 B1 反向钉：T3「类型速记」整族退役（#type-pane / #type-dock 已从 DOM 删除，无 body.side-tab-types）', J(T3));
  ok(T3.railIds.length === 8 && T3.railIds.indexOf('types') < 0 && T3.railOn === '',
    'X18b ★ 反向钉：退役档 types 在 rail 不可表示（恒 8 标签 / 不含 types / 无选中项 —— RAIL_TABS 白名单是唯一真源）',
    'rail=' + J(T3.railIds) + ' railOn=' + JSON.stringify(T3.railOn));
  ok(T3.bodyTypes === false && T3.bodySearch === false && T3.sideTools !== 'none' && (T3.tree !== 'none' || T3.list !== 'none') && T3.typeOps === 'none',
    'X18c ★ 反向钉：非法档 types 不产生任何 side-tab-* class（applySideTab 无 types 分支 → default）→ T1 内容照常可见、#type-ops 随 view 保持 hidden',
    'bodyTypes=' + T3.bodyTypes + ' bodySearch=' + T3.bodySearch + ' sideTools=' + T3.sideTools + ' tree=' + T3.tree + ' list=' + T3.list + ' typeOps=' + T3.typeOps);
  // ② 四类内容标签直选：点 rail「日记」→ sideTab=diary（属 T1 内容档）+ view 预置 + 操作条可见
  await setSideTab('docs'); await sleep(250);
  await clickTab('diary'); await sleep(400);
  const D1 = JSON.parse(await t3state());
  console.log('  [diag 点日记标签] ' + J(D1));
  ok(D1.tab === 'diary' && D1.view === 'diary' && D1.bodyTypes === false && D1.typeOps !== 'none',
    'X18d ★ 点 rail「日记」标签 → settings.sideTab=diary + view 预置 diary + #type-ops 可见（属 T1 内容档，无 body class）', J(D1));
  // ③ docs 式：四类标签 =「T1 内容可见 + 预置 view = key」，不经中间面板；点「待办」→ #todo-pane
  await clickTab('todo'); await sleep(400);
  const D2 = JSON.parse(await t3state());
  console.log('  [diag 点待办标签] ' + J(D2));
  ok(D2.tab === 'todo' && D2.view === 'todo' && D2.todo !== 'none' && D2.sideTools !== 'none',
    'X19 ★ 点 rail「待办事项」标签 → sideTab=todo + view=todo + #todo-pane 可见（docs 式：不经中间面板）', J(D2));
  ok(D2.railIds.indexOf('todo') >= 0 && D2.railIds.indexOf('note') >= 0 && D2.railIds.indexOf('meeting') >= 0 && D2.railIds.indexOf('diary') >= 0,
    'X19b ★ 四类内容标签（diary / note / meeting / todo）均落在 rail 直选标签上（不再有 .type-row 中间层）',
    'rail=' + J(D2.railIds));
  // ④ 复原：点回「文档」标签
  await clickTab('docs'); await sleep(400);
  const DBack = JSON.parse(await t3state());
  ok(DBack.tab === 'docs' && DBack.sideTools !== 'none' && DBack.bodyTypes === false,
    'X19c ★ 点 rail「文档」标签回 docs：T1 内容恢复、无 body.side-tab-types 残留', 'tab=' + DBack.tab + ' sideTools=' + DBack.sideTools);
  await setSideTab('docs'); await sleep(300);

  // ========================================================================
  console.log('\n--- X-E. ★ v2.18 T4：T4「最近」面板（rail 第 4 标签 + 两分组卡片列）---');
  // 前提态四段式：读原态 → 建立前提 → 断言前提成立 → 测量 → 复原 → 断言已复原。
  const REC_ORIG = JSON.parse(await ev("(function(){return JSON.stringify({recent:(settings.recentDocs||[]).slice(0,40),pinned:(settings.pinnedDocs||[]).slice(0,40),sideTab:settings.sideTab});})()"));
  const recentState = () => ev("(function(){var p=document.getElementById('recent-pane');var groups=p?p.querySelectorAll('.recent-group'):[];var heads=p?p.querySelectorAll('.recent-group-head'):[];var cards=p?p.querySelectorAll('.item'):[];var pins=p?p.querySelectorAll('.pinbtn'):[];return JSON.stringify({exist:!!p,disp:p?getComputedStyle(p).display:'NOEL',sideTab:settings.sideTab,bodyCls:document.body.classList.contains('side-tab-recent'),groups:groups.length,heads:Array.prototype.map.call(heads,function(h){return h.textContent;}),cards:cards.length,pins:pins.length,sideTools:getComputedStyle(document.getElementById('side-tools')).display,typeOps:getComputedStyle(document.getElementById('type-ops')).display,sp:getComputedStyle(document.getElementById('search-pane')).display,tree:getComputedStyle(document.getElementById('tree')).display});})()");

  // 前提：造两条 recent 记录（当前库 + 真实存在的 rel）+ 一条 pinned
  //   ★ 数据源用全局 items（excerpts:list；flatFiles 来自 tree:list、**无 file 字段**——首版探针踩到 undefined seed）。
  const seed = JSON.parse(await ev("(function(){var L=(typeof items!=='undefined'&&items.length)?items:null;if(!L)return JSON.stringify({err:'NOITEMS'});var f=L[0].file;var g=L.length>1?L[1].file:f;persist({recentDocs:[{libraryId:activeLibId,rel:g,at:Date.now()-1000},{libraryId:activeLibId,rel:f,at:Date.now()}],pinnedDocs:[{libraryId:activeLibId,rel:f,at:Date.now()}]});return JSON.stringify({f:f,g:g,lib:activeLibId,n:L.length});})()"));
  console.log('  [diag] T4 seed ' + J(seed));
  await sleep(600); // 等 persist 去抖落定（单去抖缺陷：连续 persist 前一次会被取消）
  // 断言前提成立（最近 2 条 / 置顶 1 条已在 settings）
  const preOK = JSON.parse(await ev("(function(){return JSON.stringify({r:(settings.recentDocs||[]).length,p:(settings.pinnedDocs||[]).length});})()"));
  ok(!seed.err && preOK.r === 2 && preOK.p === 1, 'X20-a ★ 前提成立：recentDocs=2 / pinnedDocs=1 已写入 settings', J(preOK));

  // X20：切到 T4 档
  await setSideTab('recent'); await sleep(400);
  const T4 = JSON.parse(await recentState());
  console.log('  [diag] T4 档 ' + J(T4));
  ok(T4.sideTab === 'recent' && T4.bodyCls === true,
    'X20 ★ 切 T4「最近」档：settings.sideTab=recent + body.side-tab-recent（且无 side-tab-* 残留）', J(T4));
  ok(T4.disp !== 'none', 'X20b ★ T4 档：#recent-pane 可见', 'display=' + T4.disp);

  // X21：两分组（上「置顶」/ 下「最近」，顺序硬约束）
  ok(T4.groups === 2 && T4.heads.length === 2 && T4.heads[0] === '置顶' && T4.heads[1] === '最近',
    'X21 ★ 两分组：恰 2 组，顺序**置顶在上 / 最近在下**（硬约束）', 'groups=' + T4.groups + ' heads=' + J(T4.heads));

  // X22：卡片渲染（置顶 1 + 最近 2 = 3 张；置顶项**仍在**最近区 → 故意重复）
  ok(T4.cards === 3 && T4.pins === 3,
    'X22 ★ 卡片数 = 置顶(1) + 最近(2) = 3（置顶项**仍在**最近区，两区故意重复）；每卡一个 .pinbtn',
    'cards=' + T4.cards + ' pins=' + T4.pins);

  // X23：四路互斥 —— T4 档下 T1 内容 + #type-ops + #search-pane 全隐
  ok(T4.sideTools === 'none' && T4.typeOps === 'none' && T4.sp === 'none' && T4.tree === 'none',
    'X23 ★ T4 档互斥：T1 内容（#side-tools / #type-ops / #tree）+ #search-pane 全隐藏（互斥非叠加）',
    'sideTools=' + T4.sideTools + ' typeOps=' + T4.typeOps + ' sp=' + T4.sp + ' tree=' + T4.tree);

  // X24：置顶按钮 hover 浮现（默认 opacity:0 + pointer-events:none；hover 后可视）
  //   ★ 被测对象必须选**未置顶**的卡（`.pinbtn:not(.on)`）—— 已置顶的 .pinbtn 走 `.on` 常显规则（opacity:1），
  //     拿它测「默认隐藏」是选错对象（首版探针踩到：首卡恰是置顶卡 → 假红）。
  //   ★ hover 必须用 CDP **真实鼠标事件**（Input.dispatchMouseEvent）—— JS 派发 mouseenter 只触发 JS 监听器，
  //     **不激活 CSS :hover 伪类**（合成事件无真实指针状态；首版探针踩到 → hoverOp 恒 0 假红）。
  const pinOffGeom = JSON.parse(await ev("(function(){var b=document.querySelector('#recent-pane .item .pinbtn:not(.on)');if(!b)return JSON.stringify({err:'NOPIN_OFF'});var c=b.closest('.item');var s=getComputedStyle(b);var r=c.getBoundingClientRect();return JSON.stringify({idleOp:s.opacity,idlePe:s.pointerEvents,cx:r.left+r.width/2,cy:r.top+r.height/2});})()"));
  console.log('  [diag] pin(off) idle ' + J(pinOffGeom));
  let pinHover = { hoverOp: '', hoverPe: '' };
  if (!pinOffGeom.err) {
    // ★ 实跑加固（v2.19 B1 探针实跑发现偶发假红）：CDP 合成 mouseMoved 若与 Chromium 缓存的指针位置
    //   相同则不产生 mousemove → :hover 不重算（实测同一坐标一次通过一次失败）。先移开到角落再移入目标，
    //   保证坐标变化 + 新鲜 hit-test，断言口径不变。
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none', buttons: 0 });
    await sleep(150);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: Math.round(pinOffGeom.cx), y: Math.round(pinOffGeom.cy), button: 'none', buttons: 0 });
    await sleep(350); // 过渡走 var(--motion-fast)，等动画收敛
    pinHover = JSON.parse(await ev("(function(){var b=document.querySelector('#recent-pane .item .pinbtn:not(.on)');if(!b)return JSON.stringify({err:'NOPIN_OFF'});var s=getComputedStyle(b);return JSON.stringify({hoverOp:s.opacity,hoverPe:s.pointerEvents});})()"));
    console.log('  [diag] pin(off) hover ' + J(pinHover));
  }
  ok(!pinOffGeom.err && pinOffGeom.idleOp === '0' && pinOffGeom.idlePe === 'none'
    && parseFloat(pinHover.hoverOp) > 0 && pinHover.hoverPe !== 'none',
    'X24 ★ .pinbtn 照 .askai 范式：未置顶卡默认 opacity:0 + pointer-events:none（hover 前不可点，hover 后浮现可点）',
    'idle=' + pinOffGeom.idleOp + '/' + pinOffGeom.idlePe + ' hover=' + pinHover.hoverOp + '/' + pinHover.hoverPe);
  // 移开鼠标（防 hover 态污染后续断言）
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 2, y: 2, button: 'none', buttons: 0 });
  // X24b：已置顶卡走 .on 常显（opacity:1 + pointer-events:auto）
  const pinOn = JSON.parse(await ev("(function(){var b=document.querySelector('#recent-pane .item .pinbtn.on');if(!b)return JSON.stringify({err:'NOPIN_ON'});var s=getComputedStyle(b);return JSON.stringify({op:s.opacity,pe:s.pointerEvents});})()"));
  console.log('  [diag] pin(on) ' + J(pinOn));
  ok(!pinOn.err && pinOn.op === '1' && pinOn.pe !== 'none',
    'X24b ★ 已置顶卡 .pinbtn.on 常显（opacity:1 + pointer-events:auto，不必悬停即可见「已钉」）', J(pinOn));

  // X25：点未置顶卡的 .pinbtn → 置顶（0 → 1；不冒泡触发 openFile）+ 面板重渲
  const relBefore = await ev("typeof currentRel!=='undefined'?currentRel:''");
  const pinClick = JSON.parse(await ev("(function(){var b=document.querySelector('#recent-pane .item .pinbtn:not(.on)');if(!b)return JSON.stringify({err:'NOPIN_OFF'});var before=(settings.pinnedDocs||[]).length;var rel=b.closest('.item')?b.closest('.item').__rel4probe:undefined;b.click();return JSON.stringify({before:before});})()"));
  await sleep(800);
  const afterPin = JSON.parse(await ev("(function(){var relAfter=typeof currentRel!=='undefined'?currentRel:'';return JSON.stringify({p:(settings.pinnedDocs||[]).length,relAfter:relAfter,onCt:document.querySelectorAll('#recent-pane .item .pinbtn.on').length});})()"));
  console.log('  [diag] pinClick ' + J(pinClick) + ' -> ' + J(afterPin));
  ok(pinClick.before === 1 && afterPin.p === 2 && afterPin.relAfter === relBefore,
    'X25 ★ 点未置顶卡 .pinbtn → pinnedDocs 1 → 2（置顶；stopPropagation 未触发 openFile / 当前文档不变）',
    'before=' + pinClick.before + ' after=' + afterPin.p + ' rel=' + JSON.stringify(relBefore) + '->' + JSON.stringify(afterPin.relAfter) + ' onCt=' + afterPin.onCt);
  // X25b：再点同一张卡（现已置顶）→ 取消置顶（2 → 1）。用**同一 rel** 定位，避免两区重复卡的索引歧义。
  const pinClick2 = JSON.parse(await ev("(function(){var ons=document.querySelectorAll('#recent-pane .item .pinbtn.on');if(!ons.length)return JSON.stringify({err:'NOPIN_ON'});var before=(settings.pinnedDocs||[]).length;ons[0].click();return JSON.stringify({before:before});})()"));
  await sleep(800);
  const afterPin2 = await ev("(settings.pinnedDocs||[]).length");
  console.log('  [diag] pinClick2 ' + J(pinClick2) + ' -> p=' + afterPin2);
  ok(pinClick2.before === 2 && afterPin2 === 1,
    'X25b ★ 再点已置顶卡 .pinbtn → pinnedDocs 2 → 1（取消置顶；往返一致）',
    'before=' + pinClick2.before + ' after=' + afterPin2);

  // X26：最近 20 截断 —— 直接驱动**真实录入函数** recordRecentDoc() 25 次（非裸 persist，后者不截断）。
  const trunc = JSON.parse(await ev("(function(){if(typeof recordRecentDoc!=='function')return JSON.stringify({err:'NOFN'});for(var i=0;i<25;i++)recordRecentDoc('__t4_probe_' + i);return JSON.stringify({n:(settings.recentDocs||[]).length,head:(settings.recentDocs||[])[0]&&(settings.recentDocs||[])[0].rel});})()"));
  console.log('  [diag] trunc via recordRecentDoc x25 = ' + J(trunc));
  ok(!trunc.err && trunc.n === 20 && trunc.head === '__t4_probe_24',
    'X26 ★ recordRecentDoc() 录入 25 次 → recentDocs 截断到恰 20，且最新在前（head=最后录入项）', J(trunc));
  // 复原 recentDocs / pinnedDocs 到原态
  await ev("persist({recentDocs:" + JSON.stringify(REC_ORIG.recent) + ",pinnedDocs:" + JSON.stringify(REC_ORIG.pinned) + "}); 1");
  await sleep(700);
  const restored = JSON.parse(await ev("(function(){return JSON.stringify({r:(settings.recentDocs||[]).length,p:(settings.pinnedDocs||[]).length});})()"));
  ok(restored.r === REC_ORIG.recent.length && restored.p === REC_ORIG.pinned.length,
    'X26b ★ 复原：recentDocs / pinnedDocs 已回到探针前原态',
    'r=' + restored.r + '/' + REC_ORIG.recent.length + ' p=' + restored.p + '/' + REC_ORIG.pinned.length);
  // ★ 收尾复原 sideTab：sleep 需 ≥ persist 去抖窗口 —— persist() 单去抖会**取消**前一个未落盘的 patch
  //   （既有缺陷），故此处与上一个 persist（X26b 的 recentDocs/pinnedDocs）之间必须留足间隔，否则后者被取消。
  await sleep(800);
  await setSideTab(REC_ORIG.sideTab || 'docs');
  await sleep(900); // 等这次 persist 真正落盘，再交给 G 段磁盘复核

  // ========================================================================
  console.log('\n--- G. 清理：库 / 视图 / 文档 / 档位复原 + 磁盘态复核 ---');
  await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(origLib) + ";s.dispatchEvent(new Event('change'));return 1;})()");
  await sleep(700);
  await ev("setView(" + JSON.stringify(origView) + "); 1"); await sleep(300);
  if (origRel) { await ev("openFile(" + JSON.stringify(origRel) + ", true)"); await sleep(650); }
  await setLevel(origLevel);
  await sleep(700); // ★ 先等档位写盘落定：persist() 共用单一去抖定时器，紧随其后的另一次 persist 会**取消**未落盘的 patch
  if (typeof origSideTab === 'string' && origSideTab) { await ev("persist({ sideTab: " + JSON.stringify(origSideTab) + " }); 1"); await sleep(700); }
  const back = await ev('sidebarLevelOf()');
  const backLib = await ev("document.getElementById('lib-select').value");
  const backView = await ev('view');
  const backRel = await ev('currentRel');
  ok(back === origLevel, 'G1 侧栏档位已复原为初始值', origLevel + ' -> ' + back);
  ok(backLib === origLib, 'G2 活动库已复原', origLib + ' -> ' + backLib);
  ok(backView === origView && backRel === origRel, 'G3 视图 / 当前文档已复原（不留 lastFile 脏）', backView + ' / ' + JSON.stringify(backRel));
  const disk = diskSettings();
  const diskOk = !!disk && disk.sidebarLevel === origLevel && (origSideTab ? disk.sideTab === origSideTab : true);
  ok(diskOk, 'G4 ★ 磁盘态复核（' + USERDATA + '/settings.json）：sidebarLevel / sideTab 已落定复原',
    disk ? ('lv=' + disk.sidebarLevel + '/' + origLevel + ' sideTab=' + J(disk.sideTab) + '/' + J(origSideTab)) : '(磁盘不可读)');

  console.log('\n============================================');
  console.log('  v2.19 B1 rail（8 标签）+ 文档悬停浮层 + T2 搜索面板 + 库入口 + 键盘模型真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  console.log(String((e && e.stack) || '').split('\n').slice(0, 5).join('\n'));
  process.exitCode = 2;
});
