/* _probe_v35_plan.js —— V3.5 计划视图批真机走查（隔离 profile，端口默认 9352）：
 *   ① 建库（取真实 activeId —— ★ tasks 模块 libIdOf 不做 'current' 魔法，探针必须传真 id）
 *      + 里程碑真跑（milestonesCreate → milestonesList 聚合 done/total）
 *   ② 任务挂靠真跑（tasksSave milestoneId → list 出参回读；null = 摘下）
 *   ③ tasksBatch 真跑（deferDays / done / remove + 三选一拒绝）
 *   ④ sort=priority 真跑（主进程 ORDER BY，紧急在前）
 *   ⑤ sources facets + source 筛选真跑（全库 DISTINCT 不受筛选影响）
 *   ⑥ UI：工具行四件（视图/排序/来源筛选/整理）+ 里程碑段渲染（errText 时序重试）
 *   ⑦ UI：日历视图 42 格 + 逾期红点（昨日到期未完成）+ 点格回列表
 *   ⑧ UI：整理模式批量条 + 全部档全选 + 完成所选落库
 *   ⑨ UI：详情抽屉里程碑下拉带真值
 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9352);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
(async () => {
  let list = null;
  for (let i = 0; i < 80; i++) {
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); break; } catch (_) {}
    await sleep(500);
  }
  if (!list) throw new Error('CDP 40s 内未就绪');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  if (!page) throw new Error('no page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('ws timeout')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP timeout: ' + method)); }, 20000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    const inner = r.result && r.result.result ? r.result.result : r.result;
    if (inner && inner.exceptionDetails) {
      const d = inner.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text));
    }
    return inner ? inner.value : undefined;
  }
  let pass = 0, fail = 0;
  const ok = (c, label, extra) => {
    if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
    else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
  };
  async function api(expr) {
    const r = await ev('(async () => { try { const r = await (' + expr + '); return JSON.stringify(r); } catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message) }); } })()');
    try { return JSON.parse(r); } catch (_) { return { ok: false, error: String(r).slice(0, 120) }; }
  }
  const click = async (sel) => ev('(function(){ const t=document.querySelector(' + JSON.stringify(sel) + '); if(!t) return "MISS"; t.click(); return "OK"; })()');
  const dayISO = (off) => { const d = new Date(); d.setDate(d.getDate() + off); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };

  console.log('===== V3.5 计划视图批真机走查 =====');
  await send('Page.enable');

  // ① 建库（真实 activeId）+ 里程碑真跑
  const libRes = await api('window.api.addLibrary({ create: { name: "v35计划探针库" } })');
  ok(libRes && String(libRes).indexOf('ERR') !== 0 && libRes.ok !== false, '① 建库');
  const LIB = (libRes && (libRes.activeId || (libRes.data && libRes.data.id))) || '';
  ok(!!LIB, '① 拿到真实库 id（tasks libIdOf 不做 current 魔法）', 'id=' + LIB);
  await sleep(600);
  const msRes = await api('window.api.milestonesCreate({ libraryId: "' + LIB + '", title: "十月上线数据质量模块", dueDate: "' + dayISO(20) + '" })');
  ok(msRes && msRes.ok === true && msRes.data && msRes.data.id > 0, '① #12 milestonesCreate 真跑（拿 id）', JSON.stringify(msRes).slice(0, 80));
  const MS_ID = msRes && msRes.data ? msRes.data.id : 0;
  const msList = await api('window.api.milestonesList({ libraryId: "' + LIB + '" })');
  const msItem = msList && msList.ok && msList.data.items[0];
  ok(msItem && msItem.total === 0 && msItem.done === 0, '① #12 milestonesList 聚合（空挂靠 done=0/total=0）', JSON.stringify(msList).slice(0, 100));

  // ② 任务挂靠真跑
  const t1 = await api('window.api.tasksSave({ libraryId: "' + LIB + '", title: "写非标数据治理方案", dueDate: "' + dayISO(2) + '", priority: 3, milestoneId: ' + MS_ID + ' })');
  ok(t1 && t1.ok === true, '② #12 建任务挂里程碑（milestoneId 随 save 入库）', JSON.stringify(t1).slice(0, 80));
  const t2 = await api('window.api.tasksSave({ libraryId: "' + LIB + '", title: "回复渠道反馈邮件", dueDate: "' + dayISO(-1) + '", priority: 0 })');
  ok(t2 && t2.ok === true, '② 建昨日到期未完成任务（逾期红点靶）');
  const t3 = await api('window.api.tasksSave({ libraryId: "' + LIB + '", title: "整理采集监控截图", dueDate: "' + dayISO(5) + '", priority: 1, sourceDocId: "甲文档/渠道治理.md" })');
  ok(t3 && t3.ok === true, '② #13 建带来源文档任务（sourceDocId=库内 rel）');
  const msList2 = await api('window.api.milestonesList({ libraryId: "' + LIB + '" })');
  const msItem2 = msList2 && msList2.ok && msList2.data.items.find((m) => m.id === MS_ID);
  ok(msItem2 && msItem2.total === 1 && msItem2.done === 0, '② #12 里程碑进度自动汇总（1 个下属任务）', JSON.stringify(msItem2));
  const lst = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all" })');
  const t1row = lst.ok && lst.data.items.find((x) => x.title === '写非标数据治理方案');
  ok(t1row && t1row.milestoneId === MS_ID, '② list 出参回读 milestoneId（rowToTask 透传）', JSON.stringify(t1row || {}).slice(0, 90));
  const det = await api('window.api.tasksSave({ libraryId: "' + LIB + '", id: ' + t1row.id + ', title: "写非标数据治理方案", dueDate: "' + dayISO(2) + '", priority: 3, milestoneId: null })');
  const lstB = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all" })');
  const t1b = lstB.ok && lstB.data.items.find((x) => x.id === t1row.id);
  ok(det && det.ok === true && t1b && t1b.milestoneId === null, '② #12 摘下挂靠（milestoneId=null → 出参 null）');
  const msList3 = await api('window.api.milestonesList({ libraryId: "' + LIB + '" })');
  ok(msList3.data.items.find((m) => m.id === MS_ID).total === 0, '② #12 摘下后里程碑 total 回 0');
  await api('window.api.tasksSave({ libraryId: "' + LIB + '", id: ' + t1row.id + ', title: "写非标数据治理方案", dueDate: "' + dayISO(2) + '", priority: 3, milestoneId: ' + MS_ID + ' })');

  // ③ tasksBatch 真跑：先 defer（open 态）→ 再 done 全部 → 再 remove 一条
  const mk = [];
  for (let i = 0; i < 3; i++) {
    const r = await api('window.api.tasksSave({ libraryId: "' + LIB + '", title: "批量靶 ' + i + '", dueDate: "' + dayISO(3) + '" })');
    if (r && r.ok) mk.push(r.data.id);
  }
  const b3 = await api('window.api.tasksBatch({ libraryId: "' + LIB + '", ids: [' + mk[1] + '], deferDays: 7 })');
  const lstD = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all" })');
  const moved = lstD.ok && lstD.data.items.find((x) => x.id === mk[1]);
  ok(b3 && b3.ok === true && moved && moved.dueDate === dayISO(10), '③ #13 tasksBatch deferDays=7（' + dayISO(3) + ' → ' + dayISO(10) + '）', moved ? moved.dueDate : 'null');
  const b1 = await api('window.api.tasksBatch({ libraryId: "' + LIB + '", ids: [' + mk.join(',') + '], done: true })');
  ok(b1 && b1.ok === true && b1.data.n === 3, '③ #13 tasksBatch done 真跑（n=3）', JSON.stringify(b1));
  const lstC = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all", state: "done" })');
  ok(lstC.ok && lstC.data.items.filter((x) => mk.includes(x.id)).length === 3, '③ 批量完成后 state=done 落库');
  const b2 = await api('window.api.tasksBatch({ libraryId: "' + LIB + '", ids: [' + mk[0] + '], done: true, remove: true })');
  ok(b2 && b2.ok === false, '③ #13 done+remove 组合拒绝（三选一红线真跑）');
  const b4 = await api('window.api.tasksBatch({ libraryId: "' + LIB + '", ids: [' + mk[2] + '], remove: true })');
  const lstE = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all" })');
  ok(b4 && b4.ok === true && !lstE.data.items.find((x) => x.id === mk[2]), '③ #13 tasksBatch remove 真删');

  // ④ sort=priority：紧急(3)在前
  const lstP = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all", sort: "priority" })');
  const pris = lstP.ok ? lstP.data.items.map((x) => Number(x.priority)) : [];
  let priSorted = true;
  for (let i = 1; i < pris.length; i++) if (pris[i] > pris[i - 1]) { priSorted = false; break; }
  ok(lstP.ok && pris.length >= 3 && priSorted, '④ #10 sort=priority 主进程真排序（优先级降序）', pris.join(','));

  // ⑤ sources facets + source 筛选
  const lstF = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all" })');
  ok(lstF.ok && Array.isArray(lstF.data.sources) && lstF.data.sources.includes('甲文档/渠道治理.md'),
    '⑤ #13 sources facets 全库 DISTINCT', JSON.stringify(lstF.data.sources));
  const lstG = await api('window.api.tasksList({ libraryId: "' + LIB + '", scope: "all", source: "甲文档/渠道治理.md" })');
  ok(lstG.ok && lstG.data.items.length === 1 && lstG.data.items[0].title === '整理采集监控截图',
    '⑤ #13 source 筛选真跑（只出该来源任务）');
  ok(lstG.ok && lstG.data.sources.length >= 1 && lstG.data.sources.includes('甲文档/渠道治理.md'),
    '⑤ #13 筛选态下 sources 仍全库口径（不会被筛成只剩自己）');

  // ⑥ UI：切 todo 档 → 工具行 + 里程碑段（reload 后 db 就绪有时序 → errText 则重切一次）
  await send('Page.reload', { ignoreCache: true });
  await sleep(3200);
  await ev('(function(){ const t=document.querySelector(".rail-tab[data-tab=\'todo\']"); if(t)t.click(); return "OK"; })()');
  await sleep(1500);
  const hint1 = await ev('(document.querySelector("#todo-pane .todo-hint")||{}).textContent||""');
  if (hint1) { // 第一次取数失败（库恢复竞态）→ 重进视图
    await ev('(function(){ const t=document.querySelector(".rail-tab[data-tab=\'overview\']"); if(t)t.click(); return "OK"; })()');
    await sleep(900);
    await ev('(function(){ const t=document.querySelector(".rail-tab[data-tab=\'todo\']"); if(t)t.click(); return "OK"; })()');
    await sleep(1500);
  }
  const tools = await ev('(function(){ const w=document.querySelector("#todo-pane .task-tools"); if(!w) return ""; return ["task-view-chips","task-sort-chips","task-src-filter","task-batch-toggle"].map(function(c){ return (w.querySelector("."+c)||document.querySelector("#todo-pane ."+c)) ? c : ("MISS-"+c); }).join("|"); })()');
  ok(/task-view-chips/.test(tools) && !/MISS/.test(tools), '⑥ #10~#13 工具行四件齐（视图/排序/来源筛选/整理）', tools);
  const msSec = await ev('!!document.querySelector("#todo-pane .task-milestones") && !!document.querySelector("#todo-pane .task-ms-row")');
  ok(msSec, '⑥ #12 里程碑段渲染（含真值行）');
  const msName = await ev('(document.querySelector("#todo-pane .task-ms-name")||{}).textContent||""');
  ok(/十月上线数据质量模块/.test(msName), '⑥ #12 里程碑名称真值', msName);

  // ⑦ UI：日历视图（先切「全部」档让红点靶稳定在窗内数据集里其实月历自己拉整月——直接切）
  await click("#todo-pane .task-view-chip[data-view='calendar']");
  await sleep(1400);
  const calN = await ev('document.querySelectorAll("#todo-pane .task-cal-cell").length');
  ok(calN === 42, '⑦ #11 月历 42 格', 'n=' + calN);
  const isFirst = await ev('new Date().getDate() === 1');
  if (isFirst) await click('#todo-pane .task-nav .task-nav-btn');
  await sleep(900);
  const overN = await ev('document.querySelectorAll("#todo-pane .task-cal-cell.is-overdue").length');
  ok(overN >= 1, '⑦ #11 逾期未完成红点（昨日到期靶）', 'n=' + overN);
  await click('#todo-pane .task-cal-cell.today');
  await sleep(1000);
  const backList = await ev('(function(){ const b=document.querySelector("#todo-pane .task-view-chip[data-view=\'list\']"); return b && b.classList.contains("active") ? "LIST" : "NO"; })()');
  ok(backList === 'LIST', '⑦ #11 点日期格回列表视图');

  // ⑧ UI：切「全部」档（day 档可能没任务）→ 整理模式
  await click("#todo-pane .task-scope-chip[data-scope='all']");
  await sleep(1200);
  await ev('(function(){ const b=document.querySelector("#todo-pane .task-batch-toggle"); if(b)b.click(); return "OK"; })()');
  await sleep(900);
  const bar = await ev('!!document.querySelector("#todo-pane .task-batch-bar")');
  ok(bar, '⑧ #13 整理模式批量条出现');
  await click('#todo-pane .task-batch-selall');
  await sleep(600);
  const cnt = await ev('(document.querySelector("#todo-pane .task-batch-count")||{}).textContent||""');
  ok(/已选 [1-9]/.test(cnt), '⑧ #13 全选后计数', cnt);
  await click('#todo-pane .task-batch-do');
  await sleep(1400);
  const cntAfter = await ev('(document.querySelector("#todo-pane .task-batch-count")||{}).textContent||""');
  ok(/已选 0/.test(cntAfter), '⑧ #13 完成后选择清空', cntAfter);
  await ev('(function(){ const b=document.querySelector("#todo-pane .task-batch-toggle"); if(b)b.click(); return "OK"; })()');
  await sleep(900);

  // ⑨ UI：详情抽屉里程碑下拉（先切回列表态再点行；点行 = 开抽屉，非整理模式）
  const hasRow = await ev('!!document.querySelector("#todo-pane .todo-item")');
  ok(hasRow, '⑨ 列表有可点行（挂靠靶 t1 尚未完成）');
  if (hasRow) {
    await click('#todo-pane .todo-item');
    await sleep(1200);
    const msOpts = await ev('(function(){ const s=document.querySelector("#task-drawer .td-ms"); if(!s) return ""; return [].slice.call(s.options).map(function(o){ return o.textContent; }).join("|"); })()');
    ok(/十月上线数据质量模块/.test(msOpts), '⑨ #12 抽屉里程碑下拉带真值', msOpts.slice(0, 60));
    await ev('(function(){ const d=document.querySelector("#task-drawer"); if(d)d.classList.remove("open"); return "OK"; })()');
  }

  console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
  if (fail) process.exit(1);
  ws.close();
  process.exit(0);
})().catch((e) => { console.error('PROBE ERROR: ' + (e && e.message ? e.message : e)); process.exit(2); });
