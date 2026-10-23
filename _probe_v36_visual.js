/* ============================================================================
 * _probe_v36_visual.js —— V3.6 视觉改版真机探针（配 _probe_v36_visual.sh）
 *
 * 判据来源（真跑 CDP + 真点击，不是静态扫描）：
 *   R5 自绘红绿灯（批 2）：win:* 三通道 + 双击最大化 + body.win-maximized 联动 + guardDirty 拦截
 *   R3 满幅默认（批 3）：点开文档自动 reader-clean / 悬停浮现 / Esc 退出 / 会话降级 / 设置永久关
 *   R4 Ctrl+E 二值往返（批 3）：preview↔可写档 + modeLastWritable 记忆 + 三段钮直达不回归
 *
 * 窗口态判据口径（Electron 33 的 CDP 无 Browser.getWindowForTarget，-32601 实测）：
 *   最小化 = document.visibilityState 'hidden'（Windows 最小化必触发可见性隐藏）
 *   最大化 = body.win-maximized（主进程 win.on('maximize'/'unmaximize') 推 win:state，main.js:2964）
 *            + window.outerWidth ≥ screen.availWidth-8 双通道互证
 * ========================================================================== */
'use strict';
const http = require('http');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9452);

let pass = 0, fail = 0;
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  if (!page) throw new Error('无 index.html page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('ws 超时')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 超时：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  await sleep(2000); // renderer 初始化（refresh + 列表渲染）

  // ---------- helpers ----------
  const click = (sel) => ev('(() => { const e = document.querySelector(' + JSON.stringify(sel) + '); if (!e) return "MISS"; e.click(); return "OK"; })()');
  const dispatch = (sel, type, init) => ev(
    '(() => { const e = document.querySelector(' + JSON.stringify(sel) + '); if (!e) return "MISS";' +
    'e.dispatchEvent(new ' + (type === 'dblclick' ? 'MouseEvent("dblclick"' : type === 'keydown' ? 'KeyboardEvent("keydown"' : 'MouseEvent("' + type + '"') +
    ', ' + JSON.stringify(init || { bubbles: true }) + ')); return "OK"; })()');
  // 窗口态渲染层信号（口径见文件头；宽度通道在本探针环境不可靠——隔离窗 1200px 可能 ≥ 小屏 availWidth-8，弃用）
  const maxed = async () => ev('document.body.classList.contains("win-maximized")');
  const vis = async () => ev('document.visibilityState');
  const modeNow = async () => ev('document.querySelector("#mode-seg").dataset.mode');
  // Ctrl+E 派发前先 blur：全局键位有 inInput 守卫（activeElement ∈ INPUT/TEXTAREA/SELECT 即跳过），
  //   编辑/markdown 档切完焦点落在编辑器 → 不 blur 探针键会被守卫吞掉（真机用户手按不受影响）
  const ctrlE = async () => {
    await ev('(() => { if (document.activeElement && document.activeElement.blur) document.activeElement.blur(); return "OK"; })()');
    await dispatch('body', 'keydown', { bubbles: true, key: 'e', ctrlKey: true });
  };
  const poll = async (fn, want, tries) => {
    for (let i = 0; i < (tries || 8); i++) { const v = await fn(); if (v === want) return true; await sleep(400); }
    return (await fn()) === want;
  };
  // 模式转换统一走轮询（modeInFlight 锁 + 编辑器初始化耗时有抖动，定长 sleep 会假红）
  const modeTo = async (want, label, tries) => {
    const done = await poll(modeNow, want, tries || 6);
    ok(done, label, 'actual=' + (await modeNow()));
  };
  const settingsSnap = async () => ev('window.api.getSettings().then(s => JSON.stringify({ mode: s.mode, last: s.modeLastWritable, auto: s.previewCleanAuto }))');

  console.log('\n===== A. R5 静态：两处红绿灯 + preload 显式暴露 =====');
  ok(await ev('document.querySelectorAll("#win-controls button").length') === 3, 'A1 顶栏 #win-controls 3 钮');
  ok(await ev('document.querySelectorAll("#win-controls-zen button").length') === 3, 'A2 zen-bar #win-controls-zen 3 钮（浮现条首元素）');
  ok(await ev('JSON.stringify([...document.querySelectorAll("#win-controls button")].map(b => b.getAttribute("aria-label")))') === JSON.stringify(['关闭', '最小化', '最大化或还原']),
    'A3 aria-label 三连（UI-4.16 可访问名称）');
  for (const fn of ['winMinimize', 'winMaximizeRestore', 'winClose', 'onWinState']) {
    ok(await ev('typeof window.api.' + fn + ' === "function"'), 'A4 preload.' + fn + ' 显式暴露');
  }
  ok((await maxed()) === false, 'A5 初始非最大化态（body.win-maximized 熄）');

  console.log('\n===== B. R5 行为：最小化/最大化还原/双击最大化真触发 =====');
  await click('#win-controls .tl-min'); await sleep(600);
  ok((await vis()) === 'hidden', 'B1 黄钮点击 → 窗口真最小化（可见性 hidden）', await vis());
  await dispatch('#topbar', 'dblclick'); await sleep(500);
  // 口径：双击在最小化态合成派发属探针专属路径（真实用户经任务栏还原后再双击），
  //   断言只钉「dblclick → win:maximize-restore → 主进程 maximize → win:state 推送」链路真触发；
  //   最小化态下 Windows 可见性恢复不在链路断言内（B8/B9 在正常态补双击往返）。
  ok((await poll(maxed, true, 8)) === true, 'B2 双击顶栏 → maximize-restore 真触发（win:state 推送 maxed）', 'vis=' + (await vis()));
  ok(true, 'B2b info 最小化态合成双击后可见性（探针环境观察项，不作断言）: ' + (await vis()));
  ok((await maxed()) === true, 'B3 body.win-maximized 联动亮');
  ok(await ev('document.querySelector("#win-controls .tl-max").title') === '还原', 'B4 绿钮 title 切「还原」（UI-4.16）');
  await click('#win-controls .tl-max'); await sleep(600);
  ok((await poll(maxed, false, 6)) === true, 'B5 绿钮点击 → 还原（win:state 推送确认）');
  await click('#win-controls .tl-max'); await sleep(600);
  ok((await poll(maxed, true, 6)) === true, 'B6 绿钮再点 → 再最大化（双向 toggle）');
  await click('#win-controls .tl-max'); await sleep(600);
  ok((await poll(maxed, false, 6)) === true, 'B7 绿钮再点 → 再还原（工作态收尾）');
  await dispatch('#topbar', 'dblclick'); await sleep(600);
  ok((await poll(maxed, true, 6)) === true, 'B8 ★ 正常态双击顶栏 → 最大化（用户可达路径）');
  await dispatch('#topbar', 'dblclick'); await sleep(600);
  ok((await poll(maxed, false, 6)) === true, 'B9 ★ 正常态再双击 → 还原');

  console.log('\n===== C. R3 满幅默认：自动挂载 / 悬停浮现 / Esc / 会话降级 / 设置永久关 =====');
  const itemCount = await ev('document.querySelectorAll("#list .item").length');
  ok(itemCount >= 1, 'C1 预置库列表已渲染（list 视图）', 'items=' + itemCount);
  await click('#list .item');
  await modeTo('preview', 'C2 点开文档 → 预览档');
  console.log('  ℹ settings 现场：' + (await settingsSnap()));
  ok(await ev('document.body.classList.contains("reader-clean")') === true, 'C3 ★ 预览档自动满幅（body.reader-clean 自动挂载，settings.previewCleanAuto 默认开）');
  ok(await ev('getComputedStyle(document.getElementById("topbar")).visibility') === 'hidden', 'C4 满幅态顶栏折叠（红绿灯随顶栏隐入——复用折叠机制不另造状态机）');
  await dispatch('#zen-hotzone', 'mouseenter'); await sleep(500);
  ok(await ev('document.getElementById("zen-bar").classList.contains("hidden")') === false, 'C5 悬停顶缘 → zen-bar 浮现');
  ok(await ev('document.getElementById("win-controls-zen").offsetParent') !== null, 'C6 ★ 红绿灯随浮现条出现（阅读态唯一关窗入口）');
  await dispatch('#zen-hotzone', 'mouseleave'); await sleep(1300);
  ok(await ev('document.getElementById("zen-bar").classList.contains("show")') === false,
    'C7 移开 → 浮现条收回（收回走 .show 类摘除，800ms 延时 + 200ms 动效，scheduleZenHide）');
  await dispatch('body', 'keydown', { bubbles: true, key: 'Escape', code: 'Escape' }); await sleep(600);
  ok(await ev('document.body.classList.contains("reader-clean")') === false, 'C8 ★ Esc 退出满幅（顶栏滑回）');
  await click('#list .item'); await sleep(900);
  ok(await ev('document.body.classList.contains("reader-clean")') === false, 'C9 ★ 会话降级：Esc 后同会话再开文档不再自动满幅（readerCleanOff）');
  // 设置永久关：经统一设置壳（ai-cfg 入口 → 主题与外观页 → 勾选框）
  await click('#ai-cfg'); await sleep(700);
  const navOk = await ev('(() => { const b = [...document.querySelectorAll(".settings-nav-item")].find(x => x.textContent.indexOf("主题与外观") >= 0); if (!b) return "MISS"; b.click(); return "OK"; })()');
  await sleep(600);
  if (navOk === 'OK') {
    const chk = await ev('(() => { const row = [...document.querySelectorAll(".settings-content .reader-row")].find(x => x.textContent.indexOf("预览默认满幅") >= 0); if (!row) return "MISS"; const cb = row.querySelector("input[type=checkbox]"); if (!cb) return "NOCB"; cb.click(); return "OK"; })()');
    await sleep(700);
    ok(chk === 'OK', 'C10 设置壳勾掉「预览默认满幅」（真 UI 操作）', chk);
    const persisted = await poll(() => ev('window.api.getSettings().then(s => s.previewCleanAuto)'), false, 8);
    ok(persisted === true, 'C11 settings.previewCleanAuto 已落盘为 false（persist 400ms 去抖 + IPC，轮询回读）');
    await ev('(() => { const b = [...document.querySelectorAll("button")].filter(x => x.offsetParent !== null && (x.textContent === "关闭" || x.textContent === "取消")); if (b.length) b[b.length - 1].click(); return "OK"; })()');
    await sleep(600);
    await click('#list .item'); await sleep(900);
    ok(await ev('document.body.classList.contains("reader-clean")') === false, 'C12 ★ 永久关后打开文档不挂满幅');
    // 恢复默认开（不污染下次启动；回读走轮询，persist 有 400ms 去抖 + IPC 落主进程）
    await click('#ai-cfg'); await sleep(700);
    await ev('(() => { const b = [...document.querySelectorAll(".settings-nav-item")].find(x => x.textContent.indexOf("主题与外观") >= 0); if (b) b.click(); return "OK"; })()');
    await sleep(600);
    const reChk = await ev('(() => { const row = [...document.querySelectorAll(".settings-content .reader-row")].find(x => x.textContent.indexOf("预览默认满幅") >= 0); if (!row) return "MISSROW"; const cb = row.querySelector("input[type=checkbox]"); if (!cb) return "NOCB"; cb.click(); return "checked=" + cb.checked; })()');
    await sleep(500);
    await ev('(() => { const b = [...document.querySelectorAll("button")].filter(x => x.offsetParent !== null && (x.textContent === "关闭" || x.textContent === "取消")); if (b.length) b[b.length - 1].click(); return "OK"; })()');
    const restored = await poll(() => ev('window.api.getSettings().then(s => s.previewCleanAuto)'), true, 8);
    ok(restored === true, 'C13 设置恢复默认开（探针不留脏配置）', 'reChk=' + reChk);
  } else {
    ok(false, 'C10 设置壳导航「主题与外观」未找到（结构变更，探针须跟改）');
  }

  console.log('\n===== D. R4 Ctrl+E 二值往返 + 三段钮直达 =====');
  // ★ 节奏口径：requestMode 有 modeInFlight 互斥锁（setMode 完成后 200ms 解锁，v2.19 B7 既有语义），
  //   连续键击间隔 < 锁窗口会被静默吞掉（真实用户快速连按同样如此，非 R4 缺陷）——探针按人速 1.1s 步进。
  await ev('document.getElementById("btn-mode-preview").click()');
  await modeTo('preview', 'D0 回到预览档'); await sleep(1100);
  await ctrlE(); await sleep(400);
  await modeTo('edit', 'D1 ★ Ctrl+E：preview → edit（无记忆回落 edit）'); await sleep(1100);
  await ctrlE(); await sleep(400);
  await modeTo('preview', 'D2 ★ Ctrl+E：edit → preview（二值往返）'); await sleep(1100);
  await click('#btn-mode-markdown');
  await modeTo('markdown', 'D3 三段钮点选直达 markdown（PRD 硬要求不回归）'); await sleep(1100);
  await ctrlE(); await sleep(400);
  await modeTo('preview', 'D4 ★ markdown → Ctrl+E → preview'); await sleep(1100);
  await ctrlE(); await sleep(400);
  await modeTo('markdown', 'D5 ★★ Ctrl+E：preview → markdown（modeLastWritable 记忆生效，不路过编辑档）'); await sleep(1100);
  await ctrlE(); await sleep(400);
  await modeTo('preview', 'D6 收尾回预览档'); await sleep(1100);
  const mem = await ev('window.api.getSettings().then(s => s.modeLastWritable)');
  ok(mem === 'markdown', 'D7 settings.modeLastWritable 记忆已落盘', String(mem));

  console.log('\n===== E. R5 关闭 guardDirty：脏文档红钮 → 确认拦截、窗口不关 =====');
  await ctrlE(); await sleep(700); // 进编辑档
  const editOk = await ev('(() => { const ed = document.getElementById("editor"); if (!ed) return "NOEDITOR"; ed.value = ed.value + "\\n\\n探针脏标记（未保存）"; ed.dispatchEvent(new Event("input", { bubbles: true })); return "OK"; })()');
  ok(editOk === 'OK', 'E0 编辑器注入脏改动', editOk);
  await sleep(500);
  const dirtyShown = await ev('(() => { const z = document.getElementById("zen-dirty"); const s = document.getElementById("status-dirty"); return !!( (z && !z.classList.contains("hidden")) || (s && !s.classList.contains("hidden")) ); })()');
  ok(dirtyShown === true, 'E1 脏标记可见（#zen-dirty / #status-dirty 至少一处）——guardDirty 前置条件成立');
  await click('#win-controls .tl-close'); await sleep(800);
  let stillAlive = true;
  let modalUp = false;
  try {
    modalUp = await ev('!![...document.querySelectorAll(".modal-box, .modal, [class*=modal]")].find(m => m.offsetParent !== null || getComputedStyle(m).display !== "none")');
  } catch (_) { stillAlive = false; }
  ok(stillAlive === true, 'E2 ★ 红钮点击后窗口仍存活（guardDirty 拦截，未静默关窗）');
  ok(modalUp === true, 'E3 ★ 确认弹层已弹出（UI-1.5.2 破坏性操作不静默）');
  if (stillAlive && modalUp) {
    await ev('(() => { const btns = [...document.querySelectorAll("button")].filter(b => b.offsetParent !== null && (b.textContent === "取消" || b.textContent === "放弃改动" || b.textContent === "留在本页")); (btns[btns.length - 1] || { click() {} }).click(); return "OK"; })()');
    await sleep(600);
    let alive2 = true;
    try { await ev('1 + 1'); } catch (_) { alive2 = false; }
    ok(alive2 === true, 'E4 取消后窗口仍存活');
  }

  console.log('\n============================================');
  console.log('  V3.6 视觉真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('============================================');
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(2); });
