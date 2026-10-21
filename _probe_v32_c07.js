/* ============================================================================
 * _probe_v32_c07.js —— v3.2 REQ #19(+#14) 真机行为探针（rail 渲染集 + studio 主区接管）
 *
 * 对**真实启动**的应用走 CDP 断言（零第三方依赖，用 Node 原生 WebSocket）。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + CDP 端口。
 *
 * 断言分组：
 *   A railDefaultTabs() 缺省集 = daily 7 项（不含 studio / meeting），且成员来自 RAIL_TABS 池
 *   B RAIL_TABS 池仍 12 项（5 处计数门禁的真源不破）
 *   C 当前（未声明场景的）库：railTabsForRender() 渲染集 === 缺省集（#19 根因现场验证）
 *   D studio 主区接管：已打开文档 → setView('studio') → #studio-body 可见 / #content 收起
 *   E 返回：setView('list') → 正文恢复且 currentRel 未丢（返回路径清晰）
 *
 * 运行配方：
 *   1) env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS ./node_modules/electron/dist/electron.exe . --remote-debugging-port=9333
 *   2) node _probe_v32_c07.js [--port 9333]
 * ========================================================================== */
'use strict';
const http = require('http');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9333);

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const J = (o) => JSON.stringify(o);
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（CDP ' + PORT + ' 未就绪？）');
  console.log('page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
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
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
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
  const ready = await poll("typeof railDefaultTabs === 'function' && typeof setView === 'function' && !!window.api", true, 30000);
  if (!ready) throw new Error('页面未就绪（renderer 未加载完）');
  ok(true, '前置：renderer 就绪（railDefaultTabs / setView / window.api 可达）');

  const origView = await ev('view');
  const origRel = await ev('currentRel');

  // ---- A. 缺省集 ----
  const def = await ev("JSON.stringify(railDefaultTabs().map(function(t){return t.id;}))");
  const defIds = JSON.parse(def);
  ok(defIds.join('/') === 'diary/note/todo/docs/search/recent/ai',
    '★ A1 railDefaultTabs() = daily 7 项（#19 根因修复：兜底不再给全量池）', defIds.join('/'));
  ok(defIds.indexOf('studio') < 0 && defIds.indexOf('meeting') < 0,
    '★ A2 缺省集不含 studio / meeting（日常使用不再被工作台入口塞满）', 'ids=' + defIds.join(','));
  ok(await ev("railDefaultTabs().every(function(t){ return RAIL_TABS.indexOf(t) >= 0; })") === true,
    '★ A3 缺省集成员是 RAIL_TABS 的同一批对象引用（不 clone，renderActivityRail 的 t.id/t.icon 才可用）');

  // ---- B. 池不动 ----
  ok(await ev('RAIL_TABS.length') === 12, '★ B1 RAIL_TABS 池仍 12 项（5 处 12 计数门禁真源不破）',
    'pool=' + await ev('RAIL_TABS.length'));

  // ---- C. 当前库渲染集 ----
  const info = JSON.parse(await ev("(function(){var l=libraries.find(function(x){return x.id===activeLibId;})||{};return JSON.stringify({declared:l.sceneDeclared===true, scene:l.scene||'', ids:railTabsForRender().map(function(t){return t.id;})});})()"));
  if (!info.declared) {
    ok(info.ids.join('/') === defIds.join('/'),
      '★ C1 未声明场景的库：rail 渲染集 === 缺省集（现场验证 #19）', info.ids.join('/'));
    ok(info.ids.indexOf('studio') < 0, '★ C2 该库 rail 无 studio 标签（用户不再「日常看到创作工作台」）', info.ids.join('/'));
  } else {
    ok(info.ids.length > 0, 'C1 当前库已声明场景（' + info.scene + '）→ 按场景集渲染（非本条的兜底分支）', info.ids.join('/'));
  }

  // ---- D. studio 主区接管（先确保有一篇文档）----
  await ev("document.body.dataset.reducedMotion='on'; 1");
  const opened = await ev("(async function(){ if (typeof flatFiles !== 'undefined' && flatFiles.length) { await openFile(flatFiles[0].rel, true); return true; } return false; })()");
  if (!opened) {
    console.log('  [SKIP] 当前库无文档 → studio 主区接管两组跳过（需有文档才能验「已打开文档时点 studio」）');
  } else {
    await sleep(400);
    ok(await ev('!!currentRel'), '★ D0 前置：已打开一篇文档（currentRel 非空）', await ev('currentRel'));

    // ★ 真实路径：studio 只在「长篇创作」场景集里出现（#19 要求日常不显示）→
    //   先临时声明创作场景（sessionSceneOverride，用户切场景才生效的会话档），再从 rail 点进去。
    await ev("(function(){ sessionSceneOverride = 'write'; applyCollapse(); return 1; })()");
    await sleep(500);
    const hasStudio = await ev("!!document.querySelector('.rail-tab[data-tab=\"studio\"]')");
    ok(hasStudio === true, '★ D0b 声明「长篇创作」场景后 rail 出现 studio 标签（场景挂钩生效；日常集里没有）');
    await ev("(function(){ var b=document.querySelector('.rail-tab[data-tab=\"studio\"]'); if(b) b.click(); return 1; })()");
    await poll("view === 'studio'", true, 8000);
    await sleep(500);
    const st = JSON.parse(await ev("(function(){var b=document.getElementById('studio-body');var c=document.getElementById('content');var e=document.getElementById('editor');return JSON.stringify({view:view,bodyVis:!!b&&!b.classList.contains('hidden'),bodyH:Math.round((b||{}).getBoundingClientRect?b.getBoundingClientRect().height:0),contentHidden:!!c&&c.classList.contains('hidden'),editorHidden:!!e&&e.classList.contains('hidden'),rel:currentRel});})()"));
    ok(st.view === 'studio' && st.bodyVis === true,
      '★ D1 点 studio（有文档打开）→ 主区真切到 #studio-body（原判据 && !currentRel = 这里会「没反应」）', J(st));
    ok(st.contentHidden === true && st.editorHidden === true,
      '★ D2 正文 / 编辑器让位（不与工作台内容叠显）', J(st));
    ok(!!st.rel, '★ D3 currentRel 未被清空（不静默关文档；保存链 / 状态栏真源保持）', 'rel=' + st.rel);

    // ---- E. 返回 ----
    await ev("(function(){ var b=document.querySelector('.rail-tab[data-tab=\"docs\"]'); if(b) b.click(); setView('list'); return 1; })()");
    await poll("view === 'list'", true, 8000);
    await sleep(500);
    const back = JSON.parse(await ev("(function(){var b=document.getElementById('studio-body');var c=document.getElementById('content');return JSON.stringify({view:view,bodyHidden:!!b&&b.classList.contains('hidden'),contentHidden:!!c&&c.classList.contains('hidden'),rel:currentRel});})()"));
    ok(back.view === 'list' && back.bodyHidden === true,
      '★ E1 离开 studio → #studio-body 收起', J(back));
    ok(back.rel === st.rel,
      '★ E2 返回后仍是同一篇文档（返回路径清晰，currentRel 未丢）', 'rel=' + back.rel);
  }

  // ---- 复原 ----
  await ev("(function(){ sessionSceneOverride = null; applyCollapse(); return 1; })()");
  await sleep(300);
  await ev("(function(){ if (typeof " + J(origView) + " === 'string') setView(" + J(origView) + "); return 1; })()");
  await sleep(300);
  ok(await ev('view') === origView, 'G1 view 已复原到探针前状态', 'view=' + await ev('view') + ' (orig=' + origView + ')');

  ws.close();
  console.log('\n============================================');
  console.log('  v3.2 REQ #19(+#14) 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('\n失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('\n✗ 探针异常：' + (e && e.message ? e.message : e));
  console.log('  v3.2 REQ #19 真机探针：' + pass + ' 通过 / ' + fail + ' 失败（提前中断）');
  process.exit(2);
});
