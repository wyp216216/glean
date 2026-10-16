/* _probe_v219_b8f_closefloat.js —— v2.19 B8 closeFloat 重入缺陷：真机「先红后绿」回归探针
 *
 * 目的（team-lead B8 交付要求 3「真机回归，不止那一个流」）：
 *   P1  复现用例：openAiChatHistory → 「继续此会话」→ 确认弹层 → 点「确定」= **双 closeModal()**
 *       → 断言 #modal-mask **真的收起**（判可见性用 getBoundingClientRect，非 getComputedStyle；**终态轮询**非 fixed sleep）。
 *   P2-P6 回归：≥4 个其它浮层/弹层路径，**开→关各一次，终态均 hidden**：
 *       #cal-panel / #shortcut-panel / #cmd-palette / #insert-panel / #cm-find(查找)
 *   P7  幂等：真实 DOM 上连调两次 closeFloat(同一元素) → 终态 hidden（双关闭重入的最小化直测）。
 *   P8  #ctx-menu 右键菜单 开→关（closeFloat 第 7 个调用点）。
 *   P9  #approve-mask 重入直测（第 8 个调用点；真实 opener 需活体 AI 工具调用，本环境不可达，故直接置可见）。
 *       合计覆盖 closeFloat 的 **全部 8 个调用点**（470/2078/2221/2394/4826/5031/7725/10218）。
 *
 * 判据说明：
 *   · 终态 = `getBoundingClientRect()` 的 width/height 都 > 0 才算「可见」；否则视为已隐藏。
 *   · 「先红后绿」用法：本探针在**基线（未修）**上跑必须 P1 红（遮罩卡留）；在**修复后**跑必须全绿。
 *     本探针不区分红/绿，只输出事实；红绿由两次运行（git stash 切换 renderer.js）对照得出。
 *   · 前置条件：必须走**动画路径**（typeof AnimationEvent==='function' 且 motionReduce()===false）——
 *     无 AnimationEvent 或减弱动效时 closeFloat 直接 finish()，本缺陷不会显形（探针会明示该前置不满足）。
 *
 * 运行（本 worktree 无 node_modules，故 electron 二进制借用 _wt-v219b，应用目录仍取本 worktree）：
 *   cd /d/project/_wt-v219b8f
 *   rm -rf D:/tmp/v219prof_b8f && mkdir -p D:/tmp/v219prof_b8f
 *   env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS NODE_PATH=D:/project/_wt-v219b/node_modules \
 *     /d/project/_wt-v219b/node_modules/electron/dist/electron.exe . \
 *     --remote-debugging-port=9339 --no-sandbox --user-data-dir=D:/tmp/v219prof_b8f > build-tmp/_b8f_app.out 2>&1 &
 *   sleep 9
 *   CDP_PORT=9339 B8F_OUT=_probe_v219_b8f_green.out.txt node _probe_v219_b8f_closefloat.js
 *   # 收尾：taskkill //F //T //PID <上面那个 $!>  （绝不 taskkill /F /IM electron.exe）
 * 亦可用封装脚本 _run_probe_v219_b8f.sh（被 .gitignore 的 /_run_* 忽略；内容即上面这段）。
 *   「先红后绿」：git stash push -- renderer.js → B8F_TAG=red 跑 → git stash pop → B8F_TAG=green 跑。
 */
'use strict';
const http = require('http');
const fs = require('fs');

const CDP_PORT = Number(process.env.CDP_PORT || 9339);
const OUT = process.env.B8F_OUT || '_probe_v219_b8f.out.txt';

function getJSON(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = ''; res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
let pass = 0, fail = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
  results.push((cond ? 'OK   ' : 'FAIL ') + label + (extra ? ' :: ' + extra : ''));
}
function info(s) { console.log('  · ' + s); results.push('INFO ' + s); }

async function findTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await getJSON('/json/list');
      const t = list.find((x) => x.type === 'page' && /^file:\/\//.test(x.url));
      if (t) return t;
    } catch { /* 等 app */ }
    await sleep(1000);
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
      let m; try { m = JSON.parse(ev.data); } catch { return; }
      if (m.id && pend.has(m.id)) { const w = pend.get(m.id); pend.delete(m.id); if (m.error) w.rej(new Error(JSON.stringify(m.error))); else w.res(m.result); }
    };
    setTimeout(() => reject(new Error('WS 连接超时')), 10000);
  });
}

(async () => {
  const target = await findTarget();
  const cdp = await connect(target.webSocketDebuggerUrl);
  async function ev(expr) {
    const r = await cdp.send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    if (r.exceptionDetails) throw new Error('页面异常: ' + String((r.exceptionDetails.exception && r.exceptionDetails.exception.description) || '').slice(0, 400));
    return r.result.value;
  }
  for (let i = 0; i < 40; i++) { try { if (await ev('!!window.api')) break; } catch { /* 索引 pass 阻塞 */ } await sleep(500); }

  // 反「后台窗口节流」：窗口被判定不可见时 Chromium 会把 setTimeout 钳到 ≥1s、动画也会被降频，
  //   会让「终态时间」失真（且与产品逻辑无关）。显式前置页面聚焦/置顶，保证时间量测有意义。
  try { await cdp.send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch { /* 忽略 */ }
  try { await cdp.send('Page.bringToFront'); } catch { /* 忽略 */ }

  // ---------- 注入页面内助手（几何判可见 + 终态轮询）----------
  await ev(`
    (function(){
    window.__b8f = {
      snap: function(sel){ var e = document.querySelector(sel); if(!e) return { miss: true };
        var r = e.getBoundingClientRect();
        return { miss:false, vis: (r.width > 0 && r.height > 0), w: Math.round(r.width), h: Math.round(r.height),
                 hid: e.classList.contains('hidden'), ic: e.classList.contains('is-closing'),
                 closing: e.__closing === true, gen: e.__closeGen || 0 }; },
      waitVis: function(sel, ms){ return new Promise(function(res){ var t0 = Date.now();
        (function loop(){ var s = window.__b8f.snap(sel);
          if (s.vis) return res({ ok:true, ms: Date.now()-t0, s:s });
          if (Date.now()-t0 > ms) return res({ ok:false, ms: Date.now()-t0, s:s });
          setTimeout(loop, 25); })(); }); },
      waitHidden: function(sel, ms){ return new Promise(function(res){ var t0 = Date.now();
        (function loop(){ var s = window.__b8f.snap(sel);
          if (!s.miss && !s.vis) return res({ ok:true, ms: Date.now()-t0, s:s });
          if (Date.now()-t0 > ms) return res({ ok:false, ms: Date.now()-t0, s:s });
          setTimeout(loop, 25); })(); }); }
    };
    return 1;
    })()
  `);

  // ---------- P0 前置条件：必须走动画路径，否则缺陷不显形（红证据将无意义） ----------
  console.log('\n===== P0 前置条件（必须走动画路径）=====');
  const pre = JSON.parse(await ev(`
    (function(){ return JSON.stringify({
      api: !!(window.api),
      animEvt: (typeof window.AnimationEvent === 'function'),
      reduced: (typeof motionReduce === 'function') ? !!motionReduce() : null,
      curRel: (typeof currentRel !== 'undefined') ? currentRel : null,
      hasCm: (typeof cm !== 'undefined' && !!cm),
      hasOpenAiChatHistory: (typeof openAiChatHistory === 'function')
    }); })()
  `));
  info('前置快照 = ' + JSON.stringify(pre));
  ok(pre.api === true, 'P0 window.api 就绪');
  ok(pre.animEvt === true, 'P0 ★ 具备 AnimationEvent（动画路径可用）', 'animEvt=' + pre.animEvt);
  ok(pre.reduced === false, 'P0 ★★ 未开启减弱动效（motionReduce()===false，缺陷才会显形）', 'reduced=' + pre.reduced);
  ok(pre.hasOpenAiChatHistory === true && pre.hasCm === true, 'P0 openAiChatHistory / cm 就绪');
  if (!pre.animEvt || pre.reduced !== false) {
    info('★ 前置不满足：本机当前走的是「直接隐藏」分支，closeFloat 重入缺陷不会显形——红/绿证据在此环境下无效。');
  }
  info('P0 currentRel（原始）= ' + JSON.stringify(pre.curRel) + '；P1 会保证其为非空且 ≠ 会话 doc（无文档打开时临时置哨兵值，收尾还原）。');

  // ---------- P1 复现用例：openAiChatHistory → 继续此会话 → 双 closeModal ----------
  console.log('\n===== P1 ★ 复现用例：openAiChatHistory →「继续此会话」→ 点确定（双 closeModal）=====');
  const P1 = JSON.parse(await ev(`
    (async function(){
      var out = {};
      try { aiChatLogClearAll(); } catch(_){}
      // 保证「当前文档」非空且与将要留档的会话 doc 不同 → 点「继续此会话」必弹确认层。
      out.relBefore = (typeof currentRel !== 'undefined') ? currentRel : null;
      if (!currentRel) { window.__b8f_restoreRel = ''; currentRel = '__b8f_fake_current__.md'; }
      out.curRel = currentRel;
      window.__b8f_openState = { dirty: (typeof dirty !== 'undefined') ? dirty : null, mode: (typeof mode !== 'undefined') ? mode : null };
      // 会话绑定一个「与当前文档不同」的 doc
      aiChatLogTouch([{role:'user',content:'旧会话：用户问题'},{role:'assistant',content:'旧会话：AI 回答'}], '__b8f_other_doc__.md', 40);
      openAiChatHistory();
      await new Promise(function(r){ setTimeout(r, 80); });
      out.afterOpen = window.__b8f.snap('#modal-mask');
      var items = document.querySelectorAll('.ai-hist-item');
      out.items = items.length;
      var btns = items.length ? items[0].querySelectorAll('.ai-hist-acts button') : [];
      out.btnLabels = Array.prototype.map.call(btns, function(b){ return b.textContent; }).join('/');
      if (btns[1]) btns[1].click();                       // 「继续此会话」→ askConfirm → 确认弹层
      await new Promise(function(r){ setTimeout(r, 150); });
      out.afterContinue = window.__b8f.snap('#modal-mask');
      out.okEnabled = !!document.getElementById('modal-ok');
      document.getElementById('modal-ok').click();        // ★ 确定 → closeModal(true) + handler 再 closeModal() = 双关闭
      out.justAfterOk = window.__b8f.snap('#modal-mask'); // 双关闭刚发生后的即时态（应仍在 .is-closing 动画中）
      var w = await window.__b8f.waitHidden('#modal-mask', 3000);
      out.termOk = w.ok; out.hiddenMs = w.ms; out.terminal = w.s;
      return JSON.stringify(out);
    })()
  `));
  info('P1 快照 = ' + JSON.stringify(P1));
  ok(!!P1.curRel && P1.curRel !== '__b8f_other_doc__.md', 'P1 复现前置：会话 doc ≠ 当前文档（确认弹层必弹）', 'curRel=' + P1.curRel + ' relBefore=' + P1.relBefore);
  ok(P1.items === 1, 'P1 回看弹层有 1 条历史会话', 'items=' + P1.items);
  ok(P1.btnLabels === '查看全文/继续此会话/删除', 'P1 三条动作齐备', P1.btnLabels);
  ok(P1.afterOpen && P1.afterOpen.vis === true, 'P1 打开回看弹层 → 遮罩可见', JSON.stringify(P1.afterOpen));
  ok(P1.afterContinue && P1.afterContinue.vis === true, 'P1 ★ 点「继续此会话」→ 确认弹层出现（复现路径成立）', JSON.stringify(P1.afterContinue));
  ok(P1.termOk === true, 'P1 ★★★ 终态 #modal-mask 真的收起（getBoundingClientRect 无面积）',
    'hiddenMs=' + P1.hiddenMs + ' terminal=' + JSON.stringify(P1.terminal));

  // ---------- P2-P6 回归：其它浮层 开→关 各一次，终态 hidden ----------
  const REG = [
    { sel: '#cal-panel', label: '日历面板', open: 'openCalendar()', close: 'closeCalendar()' },
    { sel: '#shortcut-panel', label: '快捷键面板', open: 'openShortcuts()', close: 'closeShortcuts()' },
    { sel: '#cmd-palette', label: '命令面板', open: 'openCmdPalette()', close: 'closeCmdPalette()' },
    { sel: '#insert-panel', label: '插入面板', open: 'showInsertPanel()', close: 'hideInsertPanel()' }, // 注：opener 读已删的 #btn-insert → 抛异常（v2.16 M4-4 遗留），面板仍先可见再关
    { sel: '#cm-find', label: '查找条', open: 'openFindBar()', close: 'closeFindBar()' },
  ];
  console.log('\n===== P2-P6 回归：其它浮层 / 弹层 开→关 终态 hidden =====');
  for (const r of REG) {
    const R = JSON.parse(await ev(`
      (async function(){
        var out = {};
        try { ${r.open}; } catch(e){ out.openErr = String(e && e.message || e); }
        var v = await window.__b8f.waitVis('${r.sel}', 1500);
        out.vis = v.ok; out.visSnap = v.s; out.visMs = v.ms;
        try { ${r.close}; } catch(e){ out.closeErr = String(e && e.message || e); }
        var h = await window.__b8f.waitHidden('${r.sel}', 3000);
        out.hid = h.ok; out.hidMs = h.ms; out.termSnap = h.s;
        return JSON.stringify(out);
      })()
    `));
    ok(R.vis === true, 'P2-P6 [' + r.label + '] 打开后可见', 'visSnap=' + JSON.stringify(R.visSnap) + (R.openErr ? ' openErr=' + R.openErr : ''));
    ok(R.hid === true, 'P2-P6 [' + r.label + '] 关闭后终态 hidden', 'hiddenMs=' + R.hidMs + ' termSnap=' + JSON.stringify(R.termSnap) + (R.closeErr ? ' closeErr=' + R.closeErr : ''));
    if (R.openErr) info('[' + r.label + '] 打开时抛异常（既有遗留，非 B8）：' + R.openErr + '  —— 面板已先 remove(' + "'hidden'" + ') 再抛，故开→关终态仍成立。');
  }

  // ---------- P5+ 插入面板 opener 空引用修复（v2.16 M4-4 遗留）----------
  console.log('\n===== P5+ 插入面板 opener 空引用修复（v2.16 M4-4 遗留）=====');
  const P5B = JSON.parse(await ev(`
    (async function(){
      var out = {};
      try { showInsertPanel(); out.threw = false; } catch(e){ out.threw = true; out.err = String(e && e.message || e); }
      var p = document.getElementById('insert-panel');
      out.left = p.style.left || ''; out.top = p.style.top || '';
      out.originX = p.style.getPropertyValue('--origin-x') || '';
      out.originY = p.style.getPropertyValue('--origin-y') || '';
      out.vis = p.getBoundingClientRect().width > 0;
      try { hideInsertPanel(); } catch(_){}
      await new Promise(function(r){ setTimeout(r, 400); });
      return JSON.stringify(out);
    })()
  `));
  info('P5+ 快照 = ' + JSON.stringify(P5B));
  ok(P5B.threw === false, 'P5+ ★★ showInsertPanel() 不再抛异常（v2.16 M4-4 遗留已修）', 'threw=' + P5B.threw + (P5B.err ? ' err=' + P5B.err : ''));
  ok(P5B.vis === true, 'P5+ 面板仍可见（remove(\'hidden\') 生效）');
  ok(/^\d+px$/.test(P5B.left) && /^\d+px$/.test(P5B.top), 'P5+ ★ 定位确被执行（style.left/top 已落 px）——修前抛在定位之前，故为空', 'left=' + P5B.left + ' top=' + P5B.top);
  info('P5+ origin（无触发源时应为空 → 走 CSS 默认 50%/50%）= x:' + JSON.stringify(P5B.originX) + ' y:' + JSON.stringify(P5B.originY));

  // ---------- P7 幂等：同一元素连调两次 closeFloat ----------
  console.log('\n===== P7 幂等：连调两次 closeFloat(同一浮层) =====');
  const P7 = JSON.parse(await ev(`
    (async function(){
      var out = {};
      openShortcuts();
      var v = await window.__b8f.waitVis('#shortcut-panel', 1500);
      out.vis = v.ok;
      closeFloat(shortcutPanelEl);            // 第一次关闭（真发起，占 gen）
      closeFloat(shortcutPanelEl);            // ★ 第二次关闭（动画进行中重入）——修复前会把在飞 finish 判陈旧
      out.justAfter = window.__b8f.snap('#shortcut-panel');
      var h = await window.__b8f.waitHidden('#shortcut-panel', 3000);
      out.hid = h.ok; out.hidMs = h.ms; out.termSnap = h.s;
      return JSON.stringify(out);
    })()
  `));
  info('P7 快照 = ' + JSON.stringify(P7));
  ok(P7.vis === true, 'P7 快捷键面板打开可见');
  ok(P7.hid === true, 'P7 ★★ 连调两次 closeFloat → 终态仍 hidden（重入幂等）', 'hiddenMs=' + P7.hidMs + ' termSnap=' + JSON.stringify(P7.termSnap));

  // ---------- P8 #ctx-menu：右键菜单 开→关（补齐 closeFloat 第 7 个调用点） ----------
  console.log('\n===== P8 #ctx-menu：右键菜单 开→关（closeFloat 调用点覆盖）=====');
  const P8 = JSON.parse(await ev(`
    (async function(){
      var out = {};
      try { showCtxMenu(40, 40, { kind: '', rel: '__b8f_ctx__.md', name: 'x' }); } catch(e){ out.openErr = String(e && e.message || e); }
      var v = await window.__b8f.waitVis('#ctx-menu', 1500);
      out.vis = v.ok; out.visSnap = v.s;
      try { hideCtxMenu(); } catch(e){ out.closeErr = String(e && e.message || e); }
      var h = await window.__b8f.waitHidden('#ctx-menu', 3000);
      out.hid = h.ok; out.hidMs = h.ms; out.termSnap = h.s;
      return JSON.stringify(out);
    })()
  `));
  ok(P8.vis === true, 'P8 [#ctx-menu] 打开后可见', 'visSnap=' + JSON.stringify(P8.visSnap) + (P8.openErr ? ' openErr=' + P8.openErr : ''));
  ok(P8.hid === true, 'P8 [#ctx-menu] 关闭后终态 hidden', 'hiddenMs=' + P8.hidMs + ' termSnap=' + JSON.stringify(P8.termSnap) + (P8.closeErr ? ' closeErr=' + P8.closeErr : ''));

  // ---------- P9 #approve-mask：重入直测（补齐 closeFloat 第 8 个调用点）----------
  console.log('\n===== P9 #approve-mask：重入直测（真实 opener 需活体 AI 工具调用，本环境不可达）=====');
  const P9 = JSON.parse(await ev(`
    (async function(){
      var out = {};
      var m = (typeof approveLayer === 'function') ? approveLayer() : document.getElementById('approve-mask');
      out.created = !!m;
      if (!m) return JSON.stringify(out);
      // 直接置可见：绕过 approveOpen（其需 approveState 与活体工具卡）。
      //   本项只证「#approve-mask 走 closeFloat 时的重入幂等」，不证 opener。
      m.classList.remove('hidden');
      closeFloat(m);                       // 第一次关闭
      closeFloat(m);                       // ★ 重入
      out.justAfter = window.__b8f.snap('#approve-mask');
      var h = await window.__b8f.waitHidden('#approve-mask', 3000);
      out.hid = h.ok; out.hidMs = h.ms; out.termSnap = h.s;
      return JSON.stringify(out);
    })()
  `));
  info('P9 快照 = ' + JSON.stringify(P9));
  ok(P9.created === true, 'P9 #approve-mask 懒建层可取到');
  ok(P9.hid === true, 'P9 ★★ #approve-mask 连调两次 closeFloat → 终态 hidden（第 8 个调用点重入幂等）', 'hiddenMs=' + P9.hidMs + ' termSnap=' + JSON.stringify(P9.termSnap));

  // ---------- 收尾 ----------
  await ev("(function(){ try{ closeModal(); }catch(_){} try{ closeFindBar(); }catch(_){} try{ closeCalendar(); }catch(_){} try{ closeShortcuts(); }catch(_){} try{ closeCmdPalette(); }catch(_){} try{ hideInsertPanel(); }catch(_){} try{ hideCtxMenu(); }catch(_){} try{ aiChatLogClearAll(); }catch(_){} try{ if (window.__b8f_restoreRel === '') currentRel = ''; }catch(_){} return 1; })()");
  await sleep(400);
  const left = await ev("JSON.stringify({ mask: window.__b8f.snap('#modal-mask'), hist: (typeof aiChatLogLoad==='function')? aiChatLogLoad().length : -1 })");
  console.log('\n收尾状态: ' + left);

  cdp.close();
  fs.writeFileSync(OUT, results.join('\n'), 'utf-8');
  console.log('\n===== ' + pass + ' pass / ' + fail + ' fail =====');
  process.exitCode = fail ? 1 : 0;
  setTimeout(() => process.exit(process.exitCode), 200);
})().catch((e) => {
  console.error('PROBE FAIL: ' + ((e && e.message) || e));
  try { fs.writeFileSync(OUT, results.join('\n') + '\nPROBE FAIL: ' + ((e && e.message) || e), 'utf-8'); } catch { /* 忽略 */ }
  process.exit(1);
});
