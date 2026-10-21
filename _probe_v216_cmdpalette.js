/* ============================================================================
 * _probe_v216_cmdpalette.js —— v2.16 M2-a「命令面板（Ctrl+K）+ 键位迁移」真机探针
 *
 * 这是什么：对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）
 *   走 Chrome DevTools Protocol 驱动 UI，断言 DOM / 计算样式 / 交互链路。
 *   ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。
 *   零第三方依赖（Node 原生 http + 全局 WebSocket）。
 *
 * 断言分组：
 *   A 全局 Ctrl+K 打开（阅读态也可）→ #cmd-palette 可见 + 输入框自动聚焦 + 列表=全集
 *   B 输入框内 Ctrl+K 也能开（★ 不被 `inInput || mod` 早退守卫吞掉）
 *   C 输入即过滤（输入「大纲」→ 列表收窄且含该项）
 *   D ↑↓ 改变 .active（scrollIntoView 不崩）
 *   E Tab 被 preventDefault（不逃逸）/ Esc 关闭且焦点不滞留隐藏输入框
 *   F ★ Ctrl+Shift+K 编辑态插入链接（本次最关键的回归点）
 *   G 清理：mode / currentRel / 临时目录 全复原
 *
 * ── 运行配方（承 _probe_v216_typedock.js）──────────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app
 *   2) 必须带 `--remote-debugging-port=9333`
 *   3) app 未起时表现为 ECONNREFUSED → 先确认 app 在跑
 *   4) 后台跑 + 输出重定向到文件（勿 `| tail`，会丢输出）
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
// Windows：主进程可能正读/索引临时文件 → unlink 会 EBUSY。重试即可（不改变任何断言结论）。
async function rmDir(p) {
  for (let i = 0; i < 10; i++) {
    try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 }); return true; }
    catch (e) {
      if (i === 9) { console.log('  [warn] 临时目录删不掉（不影响断言结论）：' + e.message); return false; }
      await sleep(150);
    }
  }
  return false;
}
function httpGetJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:\/\//.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target：' + JSON.stringify((list || []).map((t) => t.url)));
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（20s）：' + method)); }, 20000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 6000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(150);
    }
    return false;
  }

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:\/\//.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:\/\//.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  const ready = await poll("typeof el === 'function' && !!window.api && typeof window.api.listLibraries === 'function'", true, 30000);
  if (!ready) throw new Error('页面未就绪：window.api.listLibraries 不可达');
  const face = "typeof toggleCmdPalette === 'function' && typeof openCmdPalette === 'function' && typeof closeCmdPalette === 'function' && typeof CMD_ITEMS === 'object' && typeof CMD_ITEMS.length === 'number'";
  if (!(await poll(face, true, 15000))) {
    console.log('\n[BLOCKED] 渲染层 M2-a 命令面板面未就绪（toggleCmdPalette / CMD_ITEMS 不可达）。');
    ws.close();
    process.exitCode = 3;
    return;
  }
  console.log('renderer 就绪（命令面板面可达）');

  // 前置：减动效（本机无合成器，过渡/动画永不推进 → 断言依赖确定性）
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开');

  // 现场快照（收尾复原）
  const snap = JSON.parse(await ev("JSON.stringify({ mode: mode, rel: currentRel, raw: currentRaw, dirty: dirty })"));
  console.log('  [diag] 现场快照 = ' + JSON.stringify({ mode: snap.mode, rel: snap.rel }));

  // 注入探针助手（收尾必删）
  await ev(`window.__cmdp = {
    key: function (o, sel) { var t = sel ? document.querySelector(sel) : document; var e = new KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, o)); t.dispatchEvent(e); return e.defaultPrevented; },
    type: function (v) { var i = document.getElementById('cmd-input'); i.value = v; i.dispatchEvent(new Event('input', { bubbles: true })); return i.value; },
    st: function () {
      var p = document.getElementById('cmd-palette');
      var rows = Array.prototype.slice.call(document.querySelectorAll('#cmd-list .cmd-item'));
      var labels = rows.map(function (r) { var l = r.querySelector('.cmd-label'); return l ? l.textContent : ''; });
      var act = -1; rows.forEach(function (r, i) { if (r.classList.contains('active')) act = i; });
      return JSON.stringify({ open: !p.classList.contains('hidden'), display: getComputedStyle(p).display,
        focusInput: document.activeElement === document.getElementById('cmd-input'),
        focusTag: document.activeElement ? document.activeElement.tagName : '',
        n: rows.length, labels: labels, act: act, hasEmpty: !!document.querySelector('#cmd-list .cmd-empty') });
    },
    fullN: function () { return CMD_ITEMS.length; },
    close: function () { if (typeof closeCmdPalette === 'function') closeCmdPalette(); return true; },
    setDoc: function (text, a, b) { editorEl.value = text; editorEl.selectionStart = a; editorEl.selectionEnd = (typeof b === 'number' ? b : a); return editorEl.value; },
    getDoc: function () { return { value: editorEl.value, s: editorEl.selectionStart, e: editorEl.selectionEnd }; }
  }; 1`);
  const fullN = await ev('__cmdp.fullN()');
  // v3.0 批 5 起 cmdMatches() 还有一层 visible() 谓词（officeOn 门控）→ 渲染条数可能 < CMD_ITEMS.length。
  //   改判更强（不删断言）：断言「渲染条数 === 当前过滤结果条数」，而不是硬等于常量总数。
  const visN = Number(await ev('(typeof cmdMatches === "function") ? cmdMatches().length : CMD_ITEMS.length'));

  // ========================================================================
  console.log('\n--- A. 全局 Ctrl+K 打开（阅读态也可） ---');
  await ev('__cmdp.close(); 1');
  await sleep(200);
  const modeBefore = String(await ev('mode'));
  await ev("__cmdp.key({ key: 'k', code: 'KeyK', ctrlKey: true }, null)");
  await sleep(250);
  let st = JSON.parse(await ev('__cmdp.st()'));
  ok(st.open === true, 'A1 Ctrl+K → #cmd-palette 打开', 'open=' + st.open);
  ok(st.display === 'flex', 'A2 面板可见（display:flex，非 none）', st.display);
  ok(st.focusInput === true, 'A3 打开后 #cmd-input 自动聚焦');
  ok(st.n === visN && visN > 10, 'A4 未输入时列表 = 当前可见命令全集（v3.0 可见性谓词生效后仍 > 10 条）', 'n=' + st.n + '/' + visN);
  console.log('  [diag] 按键时 mode=' + modeBefore + '（命令面板分支无 mode 守卫 → 各模式均可用；实测已打开）');

  // ========================================================================
  console.log('\n--- B. 输入框内 Ctrl+K 也能开（不被 inInput||mod 守卫吞掉） ---');
  await ev('__cmdp.close(); 1');
  await sleep(200);
  // v3.2 REQ #16（REQ-D01①）：B 段要切查询档才能聚焦面板输入框 → 先记原档，G 段复原（settings 会 persist）
  const origTab = await ev("(settings && settings.sideTab) || ''");
  // v3.2 REQ #16（REQ-D01①）+ 主理人裁决 ④：T1 的 #search 已退役 → 焦点锚改 rail 查询面板输入框。
  //   ★ 改判更强（不删断言）：不只是「焦点在查询输入框」，还要「sideTab 真的被切到 search」，
  //     且切换必须是**真按 Ctrl+Shift+F 走 gotoSearchTab()** 产生的（不是探针手写 settings）。
  //   ★ 为什么要先离档：面板带 hidden（display:none）时 focus() 不生效 → 直接聚焦会假红。
  //     故先把档位放到 recent（合法档，面板可渲染），再按键验证「切档 + 聚焦」两步都发生。
  await ev("(function(){ if (settings) { settings.sideTab='recent'; applySideTab(); } return 1; })()");
  await sleep(250);
  const tabBefore = await ev("(settings && settings.sideTab) || ''");
  await ev("__cmdp.key({ key: 'f', code: 'KeyF', ctrlKey: true, shiftKey: true }, null)");
  await sleep(300);
  const tabAfter = await ev("(settings && settings.sideTab) || ''");
  const focusedSearch = await ev("(function(){ var s=document.getElementById('search-pane-input'); return !!s && document.activeElement===s; })()");
  ok(tabBefore !== 'search' && tabAfter === 'search',
    'B0 ★ Ctrl+Shift+F → sideTab 由「' + tabBefore + '」切到「search」（真按键走 gotoSearchTab，非探针手写）',
    'after=' + tabAfter);
  ok(focusedSearch === true, 'B0b ★ 同一次按键后焦点落在 rail 查询面板真实输入框 #search-pane-input', 'focused=' + focusedSearch);
  await ev("__cmdp.key({ key: 'k', code: 'KeyK', ctrlKey: true }, '#search-pane-input')");
  await sleep(250);
  st = JSON.parse(await ev('__cmdp.st()'));
  ok(st.open === true, 'B1 ★ 输入框内按 Ctrl+K 仍能打开命令面板（早退守卫之前）', 'open=' + st.open);
  ok(st.focusInput === true, 'B2 焦点已转移到 #cmd-input');

  // ========================================================================
  console.log('\n--- C. 输入即过滤 ---');
  await ev("__cmdp.type('大纲')");
  await sleep(200);
  st = JSON.parse(await ev('__cmdp.st()'));
  ok(st.n >= 1 && st.labels.some((l) => /大纲/.test(l)), 'C1 输入「大纲」→ 列表收窄且含该项', J(st.labels));
  ok(st.n < fullN, 'C2 过滤后数量 < 全集', 'n=' + st.n + ' full=' + fullN);
  await ev("__cmdp.type('zzz_无此命令_zzz')");
  await sleep(200);
  st = JSON.parse(await ev('__cmdp.st()'));
  ok(st.n === 0 && st.hasEmpty === true, 'C3 无结果显示空态文案节点 .cmd-empty', 'n=' + st.n + ' empty=' + st.hasEmpty);

  // ========================================================================
  console.log('\n--- D. ↑↓ 改变 .active ---');
  await ev("__cmdp.type('')");
  await sleep(200);
  st = JSON.parse(await ev('__cmdp.st()'));
  const a0 = st.act;
  ok(a0 === 0, 'D0 复位后选中第 0 项', 'act=' + a0);
  await ev("__cmdp.key({ key: 'ArrowDown', code: 'ArrowDown' }, '#cmd-input')");
  await sleep(150);
  st = JSON.parse(await ev('__cmdp.st()'));
  ok(st.act === a0 + 1, 'D1 ↓ 后 .active 下移一项', a0 + ' -> ' + st.act);
  await ev("__cmdp.key({ key: 'ArrowUp', code: 'ArrowUp' }, '#cmd-input')");
  await sleep(150);
  st = JSON.parse(await ev('__cmdp.st()'));
  ok(st.act === a0, 'D2 ↑ 后 .active 回到原位', 'act=' + st.act);

  // ========================================================================
  console.log('\n--- E. Tab 不逃逸 / Esc 关闭 ---');
  const tabPrevented = String(await ev("__cmdp.key({ key: 'Tab', code: 'Tab' }, '#cmd-input')"));
  ok(tabPrevented === 'true', 'E1 Tab 被 preventDefault（焦点不逃出面板）');
  await ev("__cmdp.key({ key: 'Escape', code: 'Escape' }, '#cmd-input')");
  await sleep(350);
  st = JSON.parse(await ev('__cmdp.st()'));
  ok(st.open === false, 'E2 Esc → 关闭命令面板（既有统一收口）', 'open=' + st.open);
  ok(st.focusInput === false, 'E3 Esc 后焦点不滞留在隐藏输入框', 'focusTag=' + st.focusTag);

  // ========================================================================
  console.log('\n--- F. ★ Ctrl+Shift+K 编辑态插入链接（最关键回归点） ---');
  const libs = await ev('window.api.listLibraries()');
  const activeId = libs && libs.activeId;
  const activeLib = libs && (libs.libraries || []).find((l) => l.id === activeId);
  ok(!!activeLib && activeLib.exists, 'F0 前置：有活动文档库', activeLib ? activeLib.name : '(none)');
  if (activeLib && activeLib.exists) {
    const SUB = '_cmdpalprobe';
    const REL = SUB + '/t.md';
    const ABSDIR = path.join(activeLib.path, SUB);
    await rmDir(ABSDIR); // 自愈上次遗留（EBUSY 有重试）
    if (fs.existsSync(ABSDIR)) throw new Error('自愈失败：临时目录删不掉 → ' + ABSDIR);
    fs.mkdirSync(ABSDIR, { recursive: true });
    fs.writeFileSync(path.join(activeLib.path, REL), '# probe\n\nhello world\n', 'utf8');
    try {
      await ev('currentRel = ' + J(REL) + "; currentRaw = '# probe\\n\\nhello world\\n'; dirty = false; 1");
      await ev("setMode('markdown')");
      await sleep(250);
      // ★ v3.1 走查后的事实：'edit' 档已是 WYSIWYG，CM 系格式化快捷键（含 Ctrl+Shift+K）只在 markdown 源码档生效
      //   （isRichEdit() === mode === 'markdown'）。本组必须进 markdown 档，否则按键走进 WYS 守卫被拦 → 假红。
      const isRich = await ev('typeof isRichEdit === "function" ? isRichEdit() === true : false');
      ok((await ev('mode')) === 'markdown' && isRich === true,
        'F1 进入 Markdown 源码档（isRichEdit() 为真 —— 格式化快捷键只在该档生效）',
        'mode=' + await ev('mode'));
      ok((await ev('!!cm')) === true, 'F2 CodeMirror 实例存在（cm）');
      // 有选区：abc → [abc](url) 且 url 段被选中待替换
      await ev("__cmdp.setDoc('abc', 0, 3)");
      await ev("__cmdp.key({ key: 'k', code: 'KeyK', ctrlKey: true, shiftKey: true }, null)");
      await sleep(150);
      const d1 = await ev('JSON.stringify(__cmdp.getDoc())');
      const doc1 = JSON.parse(d1);
      ok(doc1.value === '[abc](url)', 'F3 ★ Ctrl+Shift+K（有选区）→ [abc](url)', 'value=' + J(doc1.value));
      ok(doc1.s === 6 && doc1.e === 9, 'F4 ★ url 段被选中（6..9）待替换', 'sel=' + doc1.s + '..' + doc1.e);
      // 无选区：光标处 → [](url)
      await ev("__cmdp.setDoc('abc', 1, 1)");
      await ev("__cmdp.key({ key: 'k', code: 'KeyK', ctrlKey: true, shiftKey: true }, null)");
      await sleep(150);
      const doc2 = JSON.parse(await ev('JSON.stringify(__cmdp.getDoc())'));
      ok(doc2.value === 'a[](url)bc' && doc2.s === 2 && doc2.e === 2, 'F5 Ctrl+Shift+K（无选区）→ [](url) 且光标在 [] 内', J(doc2.value) + ' sel=' + doc2.s);
      // 反证：单 Ctrl+K 在编辑态**不**插链接（已让给命令面板）——改为开面板
      await ev("__cmdp.setDoc('abc', 0, 3)");
      await ev("__cmdp.key({ key: 'k', code: 'KeyK', ctrlKey: true }, null)");
      await sleep(250);
      const doc3 = JSON.parse(await ev('JSON.stringify(__cmdp.getDoc())'));
      st = JSON.parse(await ev('__cmdp.st()'));
      ok(doc3.value === 'abc', 'F6 ★ 反证：编辑态单 Ctrl+K 不再插链接（原值不变）', 'value=' + J(doc3.value));
      ok(st.open === true, 'F7 反证：编辑态单 Ctrl+K = 开命令面板（键位确已让位）', 'open=' + st.open);
      await ev('__cmdp.close(); 1');
      await sleep(150);
    } finally {
      // 复原现场（先复位 currentRel/currentRaw，再切模式，最后删临时目录）
      await ev('currentRel = ' + J(snap.rel) + '; currentRaw = ' + J(snap.raw) + '; dirty = ' + (snap.dirty ? 'true' : 'false') + '; 1');
      await ev('setMode(' + J(snap.mode) + ')');
      await sleep(200);
      await rmDir(ABSDIR);
    }
  }

  // ========================================================================
  console.log('\n--- G. 清理与自检 ---');
  const cj = JSON.parse(await ev('JSON.stringify({ mode: mode, rel: currentRel, paletteHidden: document.getElementById("cmd-palette").classList.contains("hidden") })'));
  ok(cj.mode === snap.mode, 'G1 mode 已复原', snap.mode + ' -> ' + cj.mode);
  ok(cj.rel === snap.rel, 'G2 currentRel 已复原', J(cj.rel));
  ok(cj.paletteHidden === true, 'G3 命令面板已关闭（无残留）');
  // v3.2 REQ #16：B 段切过查询档，这里复原（否则探针会改掉用户持久化的侧栏档）
  await ev("(function(){ if (settings) settings.sideTab=" + J(origTab) + "; applySideTab(); return 1; })()");
  await sleep(200);
  ok(await ev("((settings && settings.sideTab) || '')") === origTab,
    'G4 sideTab 已复原（探针不改用户的侧栏档）', 'tab=' + await ev("(settings && settings.sideTab) || ''"));
  await ev('if (window.__cmdp) delete window.__cmdp; 1'); // 移除注入助手

  console.log('\n============================================');
  console.log('  v2.16 M2-a 命令面板真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  console.log('  v2.16 M2-a 真机探针：' + pass + ' 通过 / ' + fail + ' 失败（提前中断）');
  process.exit(2);
});
