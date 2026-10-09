/* ============================================================================
 * _probe_v216_rail.js —— v2.16 M3-a「侧栏三级折叠（卡片列 → 48px 首字圆标条 → 全隐藏）」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * 断言分组：
 *   N ★ 三档循环：level 0 → 1 → 2 → 0 四步实测（settings.sidebarLevel + body.className），
 *     含 body.sidebar-rail（level 1）/ body.sidebar-collapsed（level 2）各自出现的步骤
 *   W ★ #sidebar 实测宽度：level 0 = 264px（v2.16 M3-b 收窄）/ level 1 = 48px
 *   R 圆标条：.doc-dot 数量 == #list 显示集；.on 唯一且跟随 currentRel；.g 数 == 分组数；
 *     title 含「标题 · 日期 · 字数」（当前加「（当前）」）；点非当前圆标 → currentRel 切换（复用 openFile）
 *   O ★ 窄窗 + 长列表溢出：#rail-dots 自身可滚（scrollHeight>clientHeight）且不撑破侧栏（底部区仍在视口内）
 *   M （--expect-level N）老状态迁移：磁盘 {sidebarCollapsed:true} 且无 sidebarLevel → 启动即为该档
 *
 * ── 运行配方（承 _probe_v216_topbar.js）──────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app
 *   2) 必须带 `--remote-debugging-port=9333`
 *   3) 后台跑 + 输出重定向到文件（勿 `| tail`）
 *   4) 迁移校验：node _probe_v216_rail.js --expect-level 2
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
const EXPECT_LEVEL = argOf('--expect-level'); // 迁移校验模式（可选）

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
  if (!(await poll("typeof sidebarLevelOf === 'function' && typeof renderRailDots === 'function' && !!document.getElementById('rail-dots')", true, 30000))) {
    console.log('\n[BLOCKED] M3-a 三档折叠面未就绪。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（M3-a 三档折叠面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开');

  const clsOf = () => ev("(function(){var c=document.body.classList;return JSON.stringify({lv:(typeof sidebarLevelOf==='function'?sidebarLevelOf():settings.sidebarLevel),rail:c.contains('sidebar-rail'),collapsed:c.contains('sidebar-collapsed'),listbar:c.contains('sidebar-listbar'),cls:document.body.className});})()");
  const setLevel = async (n) => {
    // 点到目标档（每档一次 click 前进 1）
    for (let k = 0; k < 4; k++) {
      if ((await ev('sidebarLevelOf()')) === n) break;
      await ev("document.getElementById('tb-sidebar-toggle').click(); 1");
      await sleep(220);
    }
    return JSON.parse(await clsOf());
  };
  const origLevel = await ev('sidebarLevelOf()');
  console.log('  [diag] 初始 sidebarLevel = ' + origLevel + '（磁盘=' + JSON.stringify(diskLevelRaw()) + '）');
  // 侧效复原用（本探针会切库 / 切视图 / 打开文档，收尾必须还原，不留脏）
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
    console.log('  v2.16 M3-a 迁移校验：' + pass + ' 通过 / ' + fail + ' 失败');
    if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
    console.log('============================================');
    ws.close();
    process.exit(fail === 0 ? 0 : 1);
    return;
  }

  // ========================================================================
  console.log('\n--- N. ★ 三档循环（0 → 1 → 2 → 0）---');
  const n0 = await setLevel(0);
  const w0 = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  console.log('  [step0 卡片列] ' + J(n0));
  ok(n0.lv === 0 && n0.rail === false && n0.collapsed === false, 'N1 level 0：无 rail / 无 collapsed（卡片列）', 'class=' + n0.cls);
  await ev("document.getElementById('tb-sidebar-toggle').click(); 1"); await sleep(300);
  const n1 = JSON.parse(await clsOf());
  const w1 = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  const railUi = JSON.parse(await ev("JSON.stringify({rail:document.body.classList.contains('sidebar-rail'),restoreVis:document.getElementById('btn-sb-restore').offsetParent!==null,restoreHiddenCls:document.getElementById('btn-sb-restore').classList.contains('hidden'),dotsVis:document.getElementById('rail-dots').offsetParent!==null,dotsDisplay:getComputedStyle(document.getElementById('rail-dots')).display,sc:!!settings.sidebarCollapsed})"));
  console.log('  [step1 圆标条] ' + J(n1) + ' width=' + w1);
  ok(n1.lv === 1 && n1.rail === true && n1.collapsed === false, 'N2 ★ level 1 ⇔ body.sidebar-rail（无 collapsed）', 'class=' + n1.cls);
  ok(railUi.sc === false, 'N3 ★ level 1 时派生量 settings.sidebarCollapsed 仍为 false（只有 level 2 才是 true）', 'sc=' + railUi.sc);
  ok(railUi.restoreVis === true && railUi.restoreHiddenCls === false, 'N4 ★ #btn-sb-restore 在 level 1 显示（图标条态 » 钮）');
  ok(railUi.dotsVis === true && railUi.dotsDisplay === 'flex', 'N5 ★ #rail-dots 在 level 1 可见（display:flex）', 'display=' + railUi.dotsDisplay);
  await ev("document.getElementById('tb-sidebar-toggle').click(); 1"); await sleep(300);
  const n2 = JSON.parse(await clsOf());
  const ml2 = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().left - document.getElementById('reader-wrap').getBoundingClientRect().left)");
  console.log('  [step2 全隐藏] ' + J(n2));
  ok(n2.lv === 2 && n2.rail === false && n2.collapsed === true, 'N6 ★ level 2 ⇔ body.sidebar-collapsed（margin-left -320 整收）', 'class=' + n2.cls);
  ok(await ev('!!settings.sidebarCollapsed') === true, 'N7 level 2 时派生量 settings.sidebarCollapsed = true');
  ok(await ev("getComputedStyle(document.getElementById('sidebar-hotzone')).display") === 'block', 'N8 ★ level 2 下 #sidebar-hotzone 热区出现');
  await ev("document.getElementById('tb-sidebar-toggle').click(); 1"); await sleep(300);
  const n3 = JSON.parse(await clsOf());
  console.log('  [step3 回到卡片列] ' + J(n3));
  ok(n3.lv === 0 && n3.rail === false && n3.collapsed === false, 'N9 ★ 第三次 → 回到 level 0（三档可循环）', 'class=' + n3.cls);
  ok((await ev("document.body.classList.contains('sidebar-listbar')")) === false, 'N10 全程无 sidebar-listbar 残留');

  // ========================================================================
  console.log('\n--- N2. ★ #btn-sb-restore 语义 = 「恢复完整」（回 level 0），非循环下一档 ---');
  await setLevel(1);
  await ev("document.getElementById('btn-sb-restore').click(); 1"); await sleep(320);
  const rb = JSON.parse(await clsOf());
  const rbW = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  console.log('  [diag » 点击后] ' + J(rb) + ' width=' + rbW);
  ok(rb.lv === 0 && rb.rail === false && rb.collapsed === false,
    'N11 ★ level 1 点 #btn-sb-restore → 回 level 0（完整卡片列；不再进 level 2「消失」）', 'lv=' + rb.lv + ' class=' + rb.cls);
  ok(rbW === 264, 'N12 ★ 点 » 后 #sidebar 宽回 264px（完整卡片列；v2.16 M3-b 收窄）', 'w=' + rbW);
  await setLevel(2);
  const rv = JSON.parse(await ev("JSON.stringify({hidden:document.getElementById('btn-sb-restore').classList.contains('hidden'),vis:document.getElementById('btn-sb-restore').offsetParent!==null,hotzone:getComputedStyle(document.getElementById('sidebar-hotzone')).display})"));
  ok(rv.hidden === true && rv.vis === false, 'N13 ★ level 2（整收）下 #btn-sb-restore 不可见（hidden；侧栏已移出屏）', 'hidden=' + rv.hidden);
  ok(rv.hotzone === 'block', 'N14 level 2 下唤出通道 = #sidebar-hotzone（display:block；另有 ☰ / Ctrl+\\ 循环）');
  await setLevel(0);

  // ========================================================================
  console.log('\n--- W. ★ #sidebar 实测宽度 ---');
  const w0b = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  ok(w0b === 264, 'W1 ★ level 0 侧栏宽 = 264px（v2.16 M3-b：--sidebar-w 320 → 264）', 'w=' + w0b);
  await setLevel(1);
  const w1b = await ev("Math.round(document.getElementById('sidebar').getBoundingClientRect().width)");
  ok(w1b === 48, 'W2 ★ level 1 侧栏宽 = 48px（--rail）', 'w=' + w1b);

  // ========================================================================
  console.log('\n--- R. 圆标条渲染 / tooltip / .on / 点击打开 ---');
  // 切到列表视图（#list 显示集口径最直观），并回到 level 1
  await ev("setView('list'); 1"); await sleep(300);
  await setLevel(1); await sleep(200);
  const rj = JSON.parse(await ev("(function(){var kw=currentKw();var shown=items.filter(function(it){return matchesFilters(it,kw);});var keys={};var n=0;shown.forEach(function(it){var k=listGroupOf(it).key;if(!keys[k]){keys[k]=1;n++;}});var dots=document.querySelectorAll('#rail-dots .doc-dot');var on=document.querySelectorAll('#rail-dots .doc-dot.on');return JSON.stringify({docs:shown.length,groups:n,dots:dots.length,gs:document.querySelectorAll('#rail-dots .doc-dot .g').length,onN:on.length,onTitle:on[0]?on[0].title:'',cur:currentRel,firstDot:dots[0]?(dots[0].childNodes[0]&&dots[0].childNodes[0].nodeValue):'',firstTitle:shown[0]?String(shown[0].title||'').trim():''});})()"));
  console.log('  [diag] ' + J(rj));
  ok(rj.dots === rj.docs, 'R1 ★ .doc-dot 数 == #list 显示集条数（同一 items+matchesFilters 口径）', 'dots=' + rj.dots + ' docs=' + rj.docs);
  ok(rj.gs === rj.groups, 'R2 ★ .g 组标记数 == 分组数（每组末条一个）', 'gs=' + rj.gs + ' groups=' + rj.groups);
  ok(rj.onN === 1 && rj.onTitle.indexOf('（当前）') >= 0, 'R3 ★ .on 唯一且 title 末尾带「（当前）」', 'onN=' + rj.onN + ' title=' + rj.onTitle);
  ok(/ · /.test(rj.onTitle) && /字/.test(rj.onTitle), 'R4 ★ tooltip 三件套含「 · 」分隔与「字」（标题 · 日期 · 字数）', rj.onTitle);
  ok(rj.firstDot === (rj.firstTitle ? Array.from(rj.firstTitle)[0] : '•') || rj.firstTitle === '',
    'R5 ★ 首个圆标首字 == 首个文档标题首字', 'dot=' + rj.firstDot + ' title0=' + rj.firstTitle);
  // 点一个非当前圆标 → currentRel 切换
  const beforeCur = await ev('currentRel');
  const clicked = await ev("(function(){var d=document.querySelectorAll('#rail-dots .doc-dot');for(var i=0;i<d.length;i++){if(!d[i].classList.contains('on')){d[i].click();return true;}}return false;})()");
  await sleep(600);
  const afterCur = await ev('currentRel');
  const onAfter = await ev("(function(){var on=document.querySelectorAll('#rail-dots .doc-dot.on');return JSON.stringify({n:on.length,tail:(on[0]&&on[0].title)?on[0].title.slice(-4):''});})()");
  ok(clicked === true, 'R6 存在可点的非当前圆标（文档数 ≥ 2 时）', 'docs=' + rj.docs);
  ok(afterCur !== beforeCur, 'R7 ★ 点圆标 → currentRel 切换（复用 openFile 打开路径）', beforeCur + ' -> ' + afterCur);
  ok(JSON.parse(onAfter).n === 1 && /（当前）/.test(JSON.parse(onAfter).tail + ''), 'R8 ★ 点击后 .on 跟随新当前文档', onAfter);

  // ========================================================================
  console.log('\n--- O. ★ 窄窗 + 长列表：圆标条自身可滚、不撑破侧栏 ---');
  // 切到「文档最多」的库，让圆标条真正长（收尾在 G 复原库 / 视图 / 文档）
  const libOpts = JSON.parse(await ev("(function(){var s=document.getElementById('lib-select');return JSON.stringify(Array.prototype.map.call(s.options,function(o){return o.value;}));})()"));
  let bestLib = origLib, bestN = -1;
  for (const v of libOpts) {
    await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(v) + ";s.dispatchEvent(new Event('change'));return 1;})()");
    await sleep(650);
    const n = (await ev("(typeof flatFiles!=='undefined'?flatFiles.length:-1)")) || 0;
    console.log('  [diag] 库 ' + v + ' 文档数 = ' + n);
    if (n > bestN) { bestN = n; bestLib = v; }
  }
  await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(bestLib) + ";s.dispatchEvent(new Event('change'));return 1;})()");
  await sleep(700);
  await ev("setView('list'); 1"); await sleep(300);
  await setLevel(1);
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 420, deviceScaleFactor: 1, mobile: false });
  await sleep(500);
  const ov = JSON.parse(await ev("(function(){var rd=document.getElementById('rail-dots');var sb=document.getElementById('sidebar');var sy=document.getElementById('sync-bar');var vh=window.innerHeight;var r=rd.getBoundingClientRect();var s=sb.getBoundingClientRect();return JSON.stringify({lib:document.getElementById('lib-select').value,docs:(typeof flatFiles!=='undefined'?flatFiles.length:'?'),itemsOnScreen:(typeof items!=='undefined'?items.length:'?'),dots:document.querySelectorAll('#rail-dots .doc-dot').length,scrollH:rd.scrollHeight,clientH:rd.clientHeight,canScroll:rd.scrollHeight>rd.clientHeight,rdBottom:Math.round(r.bottom),sbBottom:Math.round(s.bottom),vh:vh,syncVis:sy.offsetParent!==null,syncBottom:Math.round(sy.getBoundingClientRect().bottom),sbH:Math.round(s.height)});})()"));
  console.log('  [diag 窄窗溢出] ' + J(ov));
  ok(ov.dots >= 10, 'O0 ★ 已切到长列表库（圆标条文档数 ≥ 10，真·长列表）', 'lib=' + ov.lib + ' docs=' + ov.docs + ' dots=' + ov.dots);
  ok(ov.canScroll === true, 'O1 ★ 长列表 + 窄窗下 #rail-dots 自身溢出可滚（scrollHeight>clientHeight）', ov.scrollH + '>' + ov.clientH + ' dots=' + ov.dots);
  ok(ov.sbBottom <= ov.vh + 1, 'O2 ★ #sidebar 不撑破视口（底边 ≤ 视口高）', 'sbBottom=' + ov.sbBottom + ' vh=' + ov.vh);
  ok(ov.syncVis === true && ov.syncBottom <= ov.vh + 1, 'O3 ★ 圆标条态底部区仍在视口内可触达（未 display:none / 未被挤出）', 'syncBottom=' + ov.syncBottom);
  await send('Emulation.clearDeviceMetricsOverride', {});
  await sleep(300);

  // ========================================================================
  console.log('\n--- G. 清理：库 / 视图 / 文档 / 侧栏档位复原为初始值 ---');
  await ev("(function(){var s=document.getElementById('lib-select');s.value=" + JSON.stringify(origLib) + ";s.dispatchEvent(new Event('change'));return 1;})()");
  await sleep(700);
  await ev("setView(" + JSON.stringify(origView) + "); 1"); await sleep(300);
  if (origRel) { await ev("openFile(" + JSON.stringify(origRel) + ", true)"); await sleep(600); }
  await setLevel(origLevel);
  const back = await ev('sidebarLevelOf()');
  const backLib = await ev("document.getElementById('lib-select').value");
  const backView = await ev('view');
  const backRel = await ev('currentRel');
  ok(back === origLevel, 'G1 侧栏档位已复原为初始值', origLevel + ' -> ' + back);
  ok(backLib === origLib, 'G2 活动库已复原', origLib + ' -> ' + backLib);
  ok(backView === origView && backRel === origRel, 'G3 视图 / 当前文档已复原（不留 lastFile 脏）', backView + ' / ' + JSON.stringify(backRel));

  console.log('\n============================================');
  console.log('  v2.16 M3-a 侧栏三级折叠真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  console.log(String((e && e.stack) || '').split('\n').slice(0, 5).join('\n'));
  process.exit(2);
});

// 读磁盘 sidebarLevel（仅诊断用）
function diskLevelRaw() {
  try { return JSON.parse(fs.readFileSync(path.join(process.env.APPDATA || '', 'Glean', 'settings.json'), 'utf8')).sidebarLevel; }
  catch (_) { return '(unreadable)'; }
}
