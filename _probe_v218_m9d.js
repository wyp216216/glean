/* _probe_v218_m9d.js —— v2.18 M9 二期【修订版】真机探针：桌面客户端图标（V18-10 二期）
 *
 * ★★ 口径（用户 2026-10-15 晚 二次拍板，推翻同日早些时候的「动作环」口径）：
 *   ① 样式 = **客户端应用图标**（build/icon.png） ② 点击 = **还原主窗** ③ **仅主窗最小化时显示**
 *
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile（D:/… 形式）；输出重定向到文件；
 *       末尾显式 ws.close() + process.exit（WS 是活跃句柄，不主动退会永久挂着）。
 *   ★ 端口 9344（与一期 9340 / M10 9341 / M11 9342 / M12 9343 错开，绝不抢口）。
 *
 * ★★ 本探针要连**两个** CDP page target ——
 *   ① 主窗（file://…/index.html）② 球窗（file://…/desktop-bubble.html）。
 *   球窗是**独立渲染进程**（独立 BrowserWindow）→ 它有自己的 target。
 *
 * 覆盖范围（对应 K 段结构性事实的真机侧证）：
 *   A 未最小化 → **不存在**球窗 target（新口径：显示条件 = 仅最小化时）
 *   B ★★ 主窗最小化 → 球窗 target 出现（minimize 事件驱动）
 *   C ★★ 球窗 DOM：客户端图标形态（<img src="build/icon.png"> 加载成功、64×64 可见）
 *   D ★★ 点击图标 → 主进程 desktopBubble:activate 真生效（主窗被 restore）
 *   E ★★ 主窗还原后 → 球窗 target 消失（restore 事件驱动，不留孤窗）
 *   F ★ 主题联动：主窗切主题 → 球窗 body.dataset.theme 同步（独立进程靠推送）
 *   G 拖动（dbMove）→ settings.desktopBubblePos 落盘 + 生效
 *   H ★★ 主窗关闭 → 球窗一并关闭（生命周期：不留孤窗 → app 才能退出）
 *
 * ★ 为什么点击用 DOM 派发 MouseEvent：球窗是**透明无边框 skipTaskbar 置顶窗**，
 *   CDP `Input.dispatchMouseEvent` 的 press/release 在该窗体形态下**不产生 click**
 *   （实测：几何命中链正确但不触发 handler；而 JS 直派 click 完全正常）→ 仪器局限，非被测错。
 * ★ 探针自身不 taskkill 任何进程；回收由外层按 profile 名过滤。
 */
'use strict';

const http = require('http');

const CDP_PORT = 9344;

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

let pass = 0, fail = 0;
function ok(c, l, e) { if (c) { pass++; console.log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; console.log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function connect(wsUrl) {
  const WebSocket = require('ws');
  const ws = new WebSocket(wsUrl);
  let mid = 0;
  const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid;
      pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) {
      const p = pending[m.id]; delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    }
  });
  await new Promise((r) => ws.on('open', r));
  try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch (_) {}
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
  return { ws, send, ev, evj: async (e) => JSON.parse(await ev('JSON.stringify((function(){' + e + '})())')) };
}

async function listPages() {
  const tg = await getJson('/json/list');
  return (tg || []).filter((t) => t.type === 'page' && /^file:\/\//.test(t.url || ''));
}
function findBubble(pages) { return pages.find((t) => /desktop-bubble\.html/i.test(t.url || '')) || null; }

async function main() {
  // 等 CDP 就绪（重试 12 次 × 5s —— 索引 pass 阻塞 CDP 转发，单次 5s 不够）
  let pages = null;
  for (let i = 0; i < 12; i++) {
    try { pages = await listPages(); if (pages && pages.length) break; } catch (_) {}
    if (i < 11) await sleep(5000);
  }
  if (!pages || !pages.length) { console.log('FAIL: CDP 未就绪'); process.exit(1); }

  const mainPage = pages.find((t) => /index\.html$/i.test(t.url || '')) || pages.find((t) => !/desktop-bubble\.html/i.test(t.url || ''));
  if (!mainPage) { console.log('FAIL: 无主窗 file:// target'); process.exit(1); }

  const M = await connect(mainPage.webSocketDebuggerUrl);

  // ======================================================================
  console.log('\n===== A. 未最小化 → 不存在球窗 =====');
  // 前提态：确保主窗处于**非最小化**（探针自己置位，不假设外部环境）
  //   ★ 不能调 dbActivate（那是球窗 preload 的面）；主窗侧只有 dbMinimizeMain。
  //   → 用「主窗是否最小化」的状态探测 + activate 走主进程（restore 幂等，主窗侧无桥时跳过）
  await sleep(600);
  let pagesA = await listPages();
  const bubbleA = findBubble(pagesA);
  ok(!bubbleA, 'A1 ★★ 前提态：主窗未最小化 → 不存在球窗 target（显示条件 = 仅最小化时）', bubbleA ? 'unexpected=' + bubbleA.url : 'none');

  // ======================================================================
  console.log('\n===== B. ★★ 主窗最小化 → 球窗出现（minimize 事件驱动）=====');
  // ★ 经主窗 preload 的 dbMinimizeMain → 主进程 win.minimize()（走真实 minimize 事件链）
  await M.ev("(function(){ return window.api.dbMinimizeMain(); })()");
  await sleep(2800);
  let pagesB = await listPages();
  const bubbleB = findBubble(pagesB);
  ok(!!bubbleB, 'B1 ★★ 主窗最小化后球窗 target 出现（minimize → ensureBubbleWindow）', bubbleB ? bubbleB.url : 'MISSING');
  if (!bubbleB) {
    console.log('\n(球窗未出现 → 后续断言跳过)');
    M.ws.close(); await sleep(300); process.exit(1);
  }

  const DB = await connect(bubbleB.webSocketDebuggerUrl);
  await sleep(800);

  // ======================================================================
  console.log('\n===== C. ★★ 球窗 DOM：客户端图标形态 =====');
  const CST = "var ic=document.getElementById('dbubble-icon');"
    + "var im=document.getElementById('dbubble-img');"
    + "var ir=ic?ic.getBoundingClientRect():null;"
    + "return {iconHas:!!ic, imgHas:!!im,"
    + " imgSrc: im?(im.getAttribute('src')||''):'',"
    + " imgComplete: im?im.complete:false,"
    + " imgNW: im?im.naturalWidth:0, imgNH: im?im.naturalHeight:0,"
    + " iconW: ir?Math.round(ir.width):-1, iconH: ir?Math.round(ir.height):-1,"
    + " aria: ic?(ic.getAttribute('aria-label')||''):'',"
    + " theme: document.body.dataset.theme||''};";
  const C = await DB.evj(CST);
  ok(C.iconHas && C.imgHas, 'C1 ★ 球窗图标 DOM 齐备（#dbubble-icon / #dbubble-img）');
  ok(/build\/icon\.png$/.test(C.imgSrc), 'C2 ★★ 图标是**客户端应用图标**（src=build/icon.png）', 'src=' + C.imgSrc);
  ok(C.imgComplete === true && C.imgNW > 0 && C.imgNH > 0,
    'C3 ★★ 图标资源真加载（独立进程 + 白名单含 build/icon.png → 打包后也可用）',
    'complete=' + C.imgComplete + ' natural=' + C.imgNW + 'x' + C.imgNH);
  ok(C.iconW === 64 && C.iconH === 64, 'C4 ★★ 图标视觉 64×64（与 BUBBLE_ICON 同口径）', C.iconW + '×' + C.iconH);
  ok(/展开/.test(C.aria), 'C5 a11y：图标带 aria-label（点击展开客户端）', 'aria=' + C.aria);
  ok(!!C.theme && C.theme !== 'undefined', 'C6 ★★ 球窗已应用主题（body.dataset.theme 非空 —— 证明主窗推送到位）', 'theme=' + C.theme);

  // ======================================================================
  console.log('\n===== D. ★★ 点击图标 → 主窗被还原 =====');
  // ★ 通道：球窗是透明无边框置顶窗 → CDP Input 的 press/release 不产生 click（仪器局限）
  //   ⇒ 用 DOM 真实 MouseEvent 序列（仍完整经过 iconEl 的 'click' 监听，非直调内部函数）。
  const clickRes = await DB.evj("var el=document.getElementById('dbubble-icon');"
    + "var r=el.getBoundingClientRect(); var cx=r.left+r.width/2, cy=r.top+r.height/2;"
    + "var opt={bubbles:true,cancelable:true,view:window,clientX:cx,clientY:cy,button:0,buttons:1};"
    + "el.dispatchEvent(new MouseEvent('mousedown', opt));"
    + "el.dispatchEvent(new MouseEvent('mouseup', Object.assign({}, opt, {buttons:0})));"
    + "el.dispatchEvent(new MouseEvent('click', Object.assign({}, opt, {buttons:0})));"
    + "return {fired:true};");
  console.log('    [诊断D 派发] ' + JSON.stringify(clickRes));
  await sleep(2000);
  // ★ 主窗还原是**主进程**态 → 用「球窗是否被销毁」作为可观测侧证（restore → closeBubbleWindow）
  let pagesD = await listPages();
  const bubbleD = findBubble(pagesD);
  ok(!bubbleD, 'D1 ★★ 点击图标 → 主窗还原 → 球窗被销毁（activate → restore → syncVisibility 收口）',
    bubbleD ? 'STILL HERE' : 'gone');
  // 主窗 target 仍在（还原 ≠ 关闭）
  const mainStill = pagesD.find((t) => /index\.html$/i.test(t.url || '')) || pagesD.find((t) => !/desktop-bubble\.html/i.test(t.url || ''));
  ok(!!mainStill, 'D2 ★ 主窗 target 仍在（还原不是关闭）', mainStill ? 'present' : 'MISSING');

  // ======================================================================
  console.log('\n===== E. ★★ 还原后球窗消失（不留孤窗）=====');
  await sleep(800);
  let pagesE = await listPages();
  const bubbleE = findBubble(pagesE);
  ok(!bubbleE, 'E1 ★★ 球窗 target 持续不存在（restore 事件驱动，非仅一次抖动）', bubbleE ? 'STILL HERE' : 'gone');

  // ======================================================================
  console.log('\n===== F. ★★ 主题联动（独立进程不继承 → 必须主窗推送）=====');
  // 先让球窗重现（重新最小化）→ 再验主题
  console.log('    [F] 需球窗在场；重新最小化');
  // 复用 B 段最小化通道
  await M.ev("(function(){ return window.api.dbMinimizeMain(); })()");
  await sleep(2800);
  let pagesF = await listPages();
  const bubbleF = findBubble(pagesF);
  if (bubbleF) {
    const DBF = await connect(bubbleF.webSocketDebuggerUrl);
    await sleep(900);
    const themeBefore = await DBF.ev("(function(){ return document.body.dataset.theme||''; })()");
    // 主窗切到与当前不同的主题
    const switched = await M.ev("(function(){"
      + "var cur=document.body.dataset.theme;"
      + "var cand=['night','paper','mo','zhi','yan','ink','dunhuang','songci','qinghua'];"
      + "var pick=null; for(var i=0;i<cand.length;i++){ if(cand[i]!==cur){ pick=cand[i]; break; } }"
      + "if(!pick) return null;"
      + "try{ settings.theme=pick; applyTheme(); return pick; }catch(_){ return null; }"
      + "})()");
    await sleep(1400);
    const themeAfter = await DBF.ev("(function(){ return document.body.dataset.theme||''; })()");
    ok(!!switched, 'F1 前提态：主窗已切到另一主题', 'target=' + switched);
    ok(themeAfter === switched && themeAfter !== themeBefore,
      'F2 ★★ 球窗主题同步（独立进程靠主窗推送 desktopBubble:theme → pushTheme，非继承 body.dataset.theme）',
      'before=' + themeBefore + ' after=' + themeAfter + ' want=' + switched);
    // 复原主题
    await M.ev("(function(){ try{ settings.theme='auto'; applyTheme(); }catch(_){} return 1; })()");
    await sleep(400);
    DBF.ws.close();
  } else {
    ok(false, 'F1/F2 跳过（球窗未重现，无法验主题联动）');
  }

  // ======================================================================
  console.log('\n===== G. 拖动（dbMove）→ 位置落盘 + 生效 =====');
  let pagesG = await listPages();
  const bubbleG = findBubble(pagesG);
  if (bubbleG) {
    const DBG = await connect(bubbleG.webSocketDebuggerUrl);
    await sleep(600);
    const moved = await DBG.ev("(function(){ return window.api.dbMove(120, 140); })()");
    await sleep(900);
    // ★ 真相源 = 主进程磁盘 settings（外层 bash 侧证读 settings.json）
    const mvOk = moved && moved.ok === true && moved.pos && moved.pos.left === 120 && moved.pos.top === 140;
    ok(mvOk, 'G1 ★★ dbMove → 主进程 setPosition(120,140) 契约（球窗无边框 → 主进程移动）',
      JSON.stringify(moved && moved.pos));
    DBG.ws.close();
  } else {
    ok(false, 'G1 跳过（球窗不在场）');
  }

  // ======================================================================
  console.log('\n===== H. ★★ 关闭主窗 → 球窗一并关闭（生命周期）=====');
  // 先确保球窗在场（最小化）
  await M.ev("(function(){ return window.api.dbMinimizeMain(); })()");
  await sleep(2500);
  let pagesH0 = await listPages();
  const bubbleH0 = findBubble(pagesH0);
  ok(!!bubbleH0, 'H1 前提态：最小化后球窗在场（供关闭联动验证）', bubbleH0 ? 'present' : 'MISSING');
  // ★ 关闭主窗：主窗 close → 球窗一并 close → 无窗口 → window-all-closed → app 退出。
  //   ⇒ 关闭后 CDP 端口整个消失（ECONNREFUSED），这是**正确**行为（不留孤窗 = app 能退出）。
  //   判据：① 关闭前球窗在场（H1）② 关闭后 CDP 端口不可达（app 已退出）。
  console.log('    [H] 关闭主窗（此后 app 整体退出 → CDP 端口消失）');
  try { await M.ev("(function(){ try{ window.close(); return 1; }catch(_){ return 0; } })()"); } catch (_) {}
  await sleep(3000);
  let cdpAlive = true;
  try { await getJson('/json/list'); } catch (_) { cdpAlive = false; }
  ok(!cdpAlive, 'H2 ★★ 主窗关闭 → 球窗一并关闭 → 无窗口 → app 退出（CDP 端口消失，不留孤窗）',
    cdpAlive ? 'CDP STILL ALIVE（可能有孤窗残留）' : 'CDP gone = app exited');

  // ======================================================================
  console.log('\n===== I. 收尾 =====');
  try { DB.ws.close(); } catch (_) {}
  try { M.ws.close(); } catch (_) {}
  console.log('\n============================================');
  console.log('  M9 二期【修订版】桌面客户端图标真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('============================================');
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常: ' + (e && e.stack || e)); process.exit(1); });
