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
 * ── 运行配方 ────────────────────────────────────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app；**起 app 与跑探针放同一条 bash 命令**
 *   2) 启动必须带 `--remote-debugging-port=9333`
 *   3) 探针隔离 user-data-dir（预置 settings.json 才有库 / 文档）；磁盘复核用 --userdata <dir> 指同一目录
 *   4) 绝不 `taskkill /F /IM electron.exe`（用 kill <pid> 或 timeout 收）
 *   5) 迁移校验：node _probe_v216_rail.js --expect-level 2
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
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
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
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
      await ev("document.getElementById('tb-sidebar-toggle').click(); 1");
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
  await ev("document.getElementById('tb-sidebar-toggle').click(); 1"); await sleep(300);
  const n1 = JSON.parse(await clsOf());
  const s1 = JSON.parse(await ev("(function(){var rail=document.getElementById('activity-rail');var sb=document.getElementById('sidebar');return JSON.stringify({railVis:rail.offsetParent!==null,railDisp:getComputedStyle(rail).display,sbDisp:getComputedStyle(sb).display,sc:!!settings.sidebarCollapsed});})()"));
  console.log('  [step1 态①] ' + J(n1) + ' ' + J(s1));
  ok(n1.lv === 1 && n1.rail === true && n1.collapsed === false, 'N2 ★ 态① level 1 ⇔ body.sidebar-rail（无 collapsed）', 'class=' + n1.cls);
  ok(s1.sc === false, 'N3 ★ 态① 派生量 settings.sidebarCollapsed 仍为 false（只有态②才是 true）', 'sc=' + s1.sc);
  ok(s1.railVis === true && s1.railDisp === 'flex' && s1.sbDisp === 'none', 'N5 ★ 态①：rail 常驻可见，面板 display:none（让出 264px，非 width:0）', 'rail=' + s1.railDisp + ' sidebar=' + s1.sbDisp);
  const retired = JSON.parse(await ev("JSON.stringify({dots:!!document.getElementById('rail-dots'),restore:!!document.getElementById('btn-sb-restore')})"));
  ok(retired.dots === false && retired.restore === false, 'N4 ★ 退役反向钉：#rail-dots 与 #btn-sb-restore 在 DOM 中不存在（能力已迁浮层 / 入口）', J(retired));
  await ev("document.getElementById('tb-sidebar-toggle').click(); 1"); await sleep(300);
  const n2 = JSON.parse(await clsOf());
  const s2 = JSON.parse(await ev("(function(){var rail=document.getElementById('activity-rail');var sb=document.getElementById('sidebar');return JSON.stringify({railDisp:getComputedStyle(rail).display,sbMl:getComputedStyle(sb).marginLeft,hot:getComputedStyle(document.getElementById('sidebar-hotzone')).display});})()"));
  console.log('  [step2 态②] ' + J(n2) + ' ' + J(s2));
  ok(n2.lv === 2 && n2.rail === false && n2.collapsed === true, 'N6 ★ 态② level 2 ⇔ body.sidebar-collapsed', 'class=' + n2.cls);
  ok(s2.sbMl === '-264px', 'N6b ★ 态② 面板沿用既有整收 margin-left:-264px（一个字节不动）', 'marginLeft=' + s2.sbMl);
  ok(await ev('!!settings.sidebarCollapsed') === true, 'N7 态② 派生量 settings.sidebarCollapsed = true');
  ok(s2.hot === 'block', 'N8 ★ 态② 下 #sidebar-hotzone 热区出现（display:block）', 'display=' + s2.hot);
  ok(s2.railDisp === 'none', 'N8b 态② rail 与面板同隐（.activity-rail display:none）', 'rail=' + s2.railDisp);
  await ev("document.getElementById('tb-sidebar-toggle').click(); 1"); await sleep(300);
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
  ok(c1 === 1 && c2 === 2 && c3 === 0, 'N12 ★ 替身② Ctrl+\\ ：0→1→2→0 三档循环（与 #tb-sidebar-toggle 同一 toggleSidebar）', c1 + '→' + c2 + '→' + c3);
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
  await ev("document.getElementById('tb-sidebar-toggle').click(); 1"); await sleep(300);
  const d1 = await levelNow();
  ok(d1 === 2, 'N14 ★ 替身④ 顶栏 ☰：态① 点 ☰ → 态②（三档循环前进）', 'lv=' + d1);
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
    "var expected=shown.map(function(it){var b=[];b.push(String(it.title||it.name||'').trim()||'（无标题）');if(it.date)b.push(it.date);var w=Number(it.words);if(w>0)b.push(w+' 字');var s=b.join(' · ');if(it.file===currentRel)s+='（当前）';return s;});" +
    "var mismatch=0;for(var i=0;i<dots.length;i++){if(dots[i].title!==expected[i])mismatch++;}" +
    "var tri=shown.filter(function(it){return it.date&&Number(it.words)>0;}).length;var withSep=0,withWord=0;for(var j=0;j<dots.length;j++){if(dots[j].title.indexOf(' · ')>=0)withSep++;if(dots[j].title.indexOf('字')>=0)withWord++;}" +
    "return JSON.stringify({docs:shown.length,groups:n,dots:dots.length,gs:p.querySelectorAll('.doc-dot .g').length,onN:on.length,onTitle:on[0]?on[0].title:'',cur:currentRel,firstDot:first?(first.childNodes[0]&&first.childNodes[0].nodeValue):'',firstTitle:shown[0]?String(shown[0].title||'').trim():'',mismatch:mismatch,tri:tri,withSep:withSep,withWord:withWord});})()"));
  console.log('  [diag] ' + J(rj));
  ok(rj.dots === rj.docs, 'R1 ★ .doc-dot 数 == 显示集条数（同一 items+matchesFilters 口径）', 'dots=' + rj.dots + ' docs=' + rj.docs);
  ok(rj.gs === rj.groups, 'R2 ★ .g 组标记数 == 分组数（每组末条一个）', 'gs=' + rj.gs + ' groups=' + rj.groups);
  ok(rj.onN === 1 && rj.onTitle.indexOf('（当前）') >= 0, 'R3 ★ .on 唯一且 title 末尾带「（当前）」（= currentRel）', 'onN=' + rj.onN + ' title=' + rj.onTitle);
  ok(rj.mismatch === 0, 'R4 ★ 每条 tooltip == 「标题 · 日期 · 字数」（当前项补「（当前）」）——逐条对齐 docDotTitle 口径', 'mismatch=' + rj.mismatch + '/' + rj.dots + ' sample=' + rj.onTitle);
  ok(rj.withSep >= 1 && rj.withWord >= 1 && (rj.tri === 0 || (rj.withSep >= rj.tri && rj.withWord >= rj.tri)),
    'R4b ★ 三件套格式被真实覆盖（含日期+字数的条目都带「 · 」分隔与「字」）', 'tri=' + rj.tri + ' withSep=' + rj.withSep + ' withWord=' + rj.withWord);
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
  console.log('  v2.18 M1 rail + 文档悬停浮层真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  console.log(String((e && e.stack) || '').split('\n').slice(0, 5).join('\n'));
  process.exitCode = 2;
});
