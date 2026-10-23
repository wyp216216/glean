/* ============================================================================
 * _probe_v350_newfeat.js —— V3.5.0 产物级「六个新批次」闭环探针（配 _probe_v350_newfeat.sh）
 *
 * 判据来源（全部真跑主进程通道，不是静态扫描）：
 *   exstore/collections  → excerpt-store/index.js register（10-23 摘抄批）
 *   tasks:batch          → tasks/index.js 事务三选一（计划批 #13）
 *   milestones:*         → 迁移 0006 建表 + SQL 聚合（计划批 #12）
 *   tasks:brief          → 逾期/今日到期/本周新增长度（自动化批 #15）
 *   preload 显式暴露     → 逐条 typeof 校验（骨架红线：无通用转发）
 * ========================================================================== */
'use strict';
const http = require('http');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9446);
const LIB = 'lib-p';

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
  await sleep(1500); // renderer 初始化

  console.log('\n===== A preload 12 条新通道逐条显式 =====');
  const chans = ['excerptsList', 'excerptsCreate', 'excerptsUpdate', 'excerptsRemove', 'excerptsBatch', 'excerptsTagRename',
    'collectionsList', 'collectionsCreate', 'collectionsRename', 'collectionsRemove',
    'tasksBatch', 'milestonesList'];
  for (const c of chans) {
    ok(await ev('typeof window.api.' + c + ' === "function"'), 'A.' + c + ' 在产物 preload 里');
  }
  ok(await ev('typeof window.api.milestonesCreate === "function"') && await ev('typeof window.api.milestonesUpdate === "function"') && await ev('typeof window.api.milestonesRemove === "function"') && await ev('typeof window.api.tasksBrief === "function"'),
    'A.milestones 其余 3 条 + tasksBrief 也在');

  console.log('\n===== B excerpt-store 模块 + 迁移 0005 真闭环 =====');
  // 产物 IPC 出参是 {ok, code, message, data} 信封 —— 统一 call 助手返回信封，业务体在 .data
  async function call(name, argsJson) {
    const raw = await ev('window.api.' + name + '(' + argsJson + ').then(r => JSON.stringify(r)).catch(e => "THROW:" + e.message)');
    if (String(raw).indexOf('THROW:') === 0) throw new Error(name + ' ' + raw);
    let r; try { r = JSON.parse(raw); } catch (_) { throw new Error(name + ' 出参非 JSON：' + String(raw).slice(0, 120)); }
    if (!r || r.ok === false) throw new Error(name + ' 业务失败：' + JSON.stringify(r).slice(0, 160));
    return r.data;
  }
  const mkD = await call('excerptsCreate', '{ libraryId: "' + LIB + '", content: "产物级闭环摘抄", tags: ["探针"], collectionId: null }');
  const mkId = mkD && (mkD.item && mkD.item.id || mkD.id);
  ok(mkId != null, 'B1 excerptsCreate 真写库', mkD && mkD.exists ? '(命中去重)' : '');
  const exD = await call('excerptsList', '{ libraryId: "' + LIB + '" }');
  const items = (exD && exD.items) || [];
  ok(items.length >= 1 && items.some((x) => x.content === '产物级闭环摘抄'), 'B2 excerptsList 读回刚写的（迁移 0005 已执行）', 'items=' + items.length);
  const colD = await call('collectionsCreate', '{ libraryId: "' + LIB + '", name: "探针文集" }');
  const colId = colD && (colD.collection && colD.collection.id || colD.id);
  ok(colId != null, 'B3 collectionsCreate 真写库');
  const colListD = await call('collectionsList', '{ libraryId: "' + LIB + '" }');
  ok(((colListD && colListD.items) || []).some((x) => x.name === '探针文集'), 'B4 collectionsList 读回文集（items 口径）');
  if (mkId != null) {
    await call('excerptsUpdate', '{ id: ' + JSON.stringify(mkId) + ', patch: { tags: ["探针", "改签"] } }');
    ok(true, 'B5 excerptsUpdate 改标签');
    await call('excerptsRemove', '{ id: ' + JSON.stringify(mkId) + ' }');
    ok(true, 'B6 excerptsRemove 删摘抄');
  }
  if (colId != null) await call('collectionsRemove', '{ id: ' + JSON.stringify(colId) + ' }');

  console.log('\n===== C 迁移 0006（milestones 表）+ 挂靠 + batch 真闭环 =====');
  const msD = await call('milestonesCreate', '{ libraryId: "' + LIB + '", title: "产物级里程碑", dueDate: null }');
  const msId = msD && (msD.milestone && msD.milestone.id || msD.id);
  ok(msId != null, 'C1 milestonesCreate 真写库（0006 表存在）');
  const t1D = await call('tasksSave', '{ libraryId: "' + LIB + '", title: "产物闭环任务A", dueDate: "2026-11-01", priority: 3 }');
  const t1id = t1D && (t1D.task && t1D.task.id || t1D.id);
  ok(t1id != null, 'C2 tasksSave 无 id 即新建');
  if (msId != null && t1id != null) {
    await call('tasksSave', '{ libraryId: "' + LIB + '", id: ' + JSON.stringify(t1id) + ', title: "产物闭环任务A", milestoneId: ' + JSON.stringify(msId) + ' }');
    ok(true, 'C3 tasksSave 挂上里程碑（milestone_id 列在）');
    const msListD = await call('milestonesList', '{ libraryId: "' + LIB + '" }');
    const row = ((msListD && msListD.items) || []).find((x) => x.id === msId);
    ok(row && Number(row.total) === 1 && Number(row.done) === 0, 'C4 milestonesList SQL 聚合 total/done', row ? ('total=' + row.total + ' done=' + row.done) : 'MISS');
    const batD = await call('tasksBatch', '{ libraryId: "' + LIB + '", ids: [' + JSON.stringify(t1id) + '], done: true }');
    ok(Number(batD && batD.n) === 1, 'C5 tasksBatch done 事务真落库', 'n=' + (batD && batD.n));
    const msList2D = await call('milestonesList', '{ libraryId: "' + LIB + '" }');
    const row2 = ((msList2D && msList2D.items) || []).find((x) => x.id === msId);
    ok(row2 && Number(row2.done) === 1 && Number(row2.total) === 1, 'C6 完成后里程碑进度 1/1', row2 ? ('done=' + row2.done) : 'MISS');
    await call('milestonesRemove', '{ id: ' + JSON.stringify(msId) + ' }');
    ok(true, 'C7 milestonesRemove 删里程碑');
    const afterD = await call('tasksList', '{ libraryId: "' + LIB + '", scope: "all", state: "all" }');
    const kept = ((afterD && afterD.items) || []).filter((x) => x.title === '产物闭环任务A');
    ok(kept.length === 1 && (kept[0].milestoneId == null), 'C8 删里程碑后任务还在且已摘下（ON DELETE SET NULL）');
  }

  console.log('\n===== D tasks:brief 简报口径 =====');
  const briefD = await call('tasksBrief', '{ libraryId: "' + LIB + '" }');
  ok(briefD && typeof briefD.overdue === 'number' && typeof briefD.dueToday === 'number' && typeof briefD.weekNew === 'number',
    'D1 tasksBrief 三口径数值齐', briefD ? ('overdue=' + briefD.overdue + ' dueToday=' + briefD.dueToday + ' weekNew=' + briefD.weekNew) : 'MISS');

  console.log('\n===== E 清场 =====');
  if (t1id) await call('tasksRemove', '{ id: ' + JSON.stringify(t1id) + ' }');
  ok(true, 'E1 清理任务');

  console.log('\n产物级新功能闭环：pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('探针异常：', e.message); process.exit(2); });
