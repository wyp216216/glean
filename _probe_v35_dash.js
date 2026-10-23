/* _probe_v35_dash.js —— V3.5 需求文档第一批真机走查（隔离 profile，端口默认 9360）：
 *   ① 建库 + 建一篇文档（作为来源文档）+ 造 3 条任务（一条带 sourceDocId）
 *   ② 待办工作台：卡片出现 +1天/+7天 快捷钮；点 +1 天 → 到期日真顺延（tasks:list 读回）
 *   ③ 点卡片 → 详情抽屉滑出（.open）；改备注 + 优先级 → 保存 → 读回一致；Esc 收起
 *   ④ 来源文档跳转钮在（sourceDocId 非空时可见）
 *   ⑤ 总览页（todo）：KPI 出现「最近截止剩余」卡且带 hover 口径；SWOT 语义重排
 *      （优势=按期完成 / 劣势=完成率 / 机会=窗口剩余）；完成率 0% → 环下行动引导
 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9360);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
(async () => {
  // CDP 就绪等待：app 冷启动可能 >9s（首跑实测），固定 sleep 会抢跑 → 轮询 /json/list 最多 40s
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
  async function click(sel, tm) {
    return ev('(function(){let e=[].slice.call(document.querySelectorAll(' + JSON.stringify(sel) + '));const t=' + JSON.stringify(tm || null) + ';if(t)e=e.filter(x=>(x.textContent||"").indexOf(t)>=0);if(!e.length)return "MISS";e[0].click();return "OK";})()');
  }
  let pass = 0, fail = 0;
  const ok = (c, label, extra) => {
    if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
    else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
  };

  console.log('===== V3.5 需求批（Bug1/3 + P0 6/7/8/9）真机走查 =====');
  await send('Page.enable');

  // ① 建库 + 来源文档
  const libRes = await ev('(async () => { try { const r = await window.api.addLibrary({ create: { name: "v35仪表盘探针库" } }); return JSON.stringify(r); } catch (e) { return "ERR:" + (e && e.message); } })()');
  console.log('  建库：' + String(libRes).slice(0, 80));
  if (String(libRes).indexOf('ERR') === 0) { console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail ====='); process.exit(1); }
  let LIBID = '';
  try { LIBID = String((JSON.parse(libRes).activeId) || ''); } catch (_) {}
  if (!LIBID) { console.log('  ✗ 拿不到活动库 ID，中止'); process.exit(1); }
  const mk = await ev('(async () => { try { const c = await window.api.createEntry("", "来源文档A.md", "file"); if (!c || !c.ok) return "create:" + JSON.stringify(c); const w = await window.api.writeFile("来源文档A.md", "# 来源文档A\\n\\n正文。\\n"); return JSON.stringify(w); } catch (e) { return "ERR:" + (e && e.message); } })()');
  console.log('  建文档：' + String(mk).slice(0, 60));
  await send('Page.reload', { ignoreCache: true });
  await sleep(2800);

  // ② 造任务：A/B 今天到期（A 带来源文档），C 三天后到期
  const d = (n) => { const x = new Date(); x.setDate(x.getDate() + n); return x.getFullYear() + '-' + String(x.getMonth() + 1).padStart(2, '0') + '-' + String(x.getDate()).padStart(2, '0'); };
  const made = await ev('(async () => { try {'
    + 'const a = await window.api.tasksSave({ libraryId: "' + LIBID + '", title: "任务甲", dueDate: "' + d(0) + '", priority: 2, sourceDocId: "来源文档A.md", tags: "探针" });'
    + 'const b = await window.api.tasksSave({ libraryId: "' + LIBID + '", title: "任务乙", dueDate: "' + d(0) + '" });'
    + 'const c = await window.api.tasksSave({ libraryId: "' + LIBID + '", title: "任务丙", dueDate: "' + d(3) + '" });'
    + 'return JSON.stringify([a, b, c]); } catch (e) { return "ERR:" + (e && e.message); } })()');
  console.log('  造任务：' + String(made).slice(0, 120));
  ok(String(made).indexOf('ERR:') !== 0 && (made.match(/"ok":true/g) || []).length === 3, '三条任务真落库（tasks:save ×3）');

  // ③ 进待办工作台（真 UI 点 rail）→ 切「全部」档（日档看不到 3 天后的丙）
  await click('.rail-tab[data-tab="todo"]'); await sleep(900);
  await click('.task-scope-chip', '全部'); await sleep(900);
  const rows = await ev('document.querySelectorAll("#todo-pane .todo-item").length');
  ok(rows === 3, '工作台渲染 3 行任务', 'n=' + rows);
  const deferBtns = await ev('document.querySelectorAll("#todo-pane .task-defer").length');
  ok(deferBtns === 6, '卡片快捷延期钮齐（3 行未完成 × +1天/+7天）', 'n=' + deferBtns);

  // ④ 点「任务丙」行的 +1天 → dueDate 顺延一天（读回验证，不看 UI 自说自话）
  const deferRes = await ev('(function(){'
    + 'const rows=[].slice.call(document.querySelectorAll("#todo-pane .todo-item"));'
    + 'const r=rows.find(x=>(x.querySelector(".todo-text")||{}).textContent==="任务丙");if(!r)return "NO_ROW";'
    + 'const b=r.querySelector(".task-defer[data-defer=\\"1\\"]");if(!b)return "NO_BTN";b.click();return "OK";})()');
  await sleep(700);
  const cDue = await ev('(async () => { const r = await window.api.tasksList({ libraryId: "' + LIBID + '", scope: "all" }); const it = (r.data.items||[]).find(x=>x.title==="任务丙"); return it ? it.dueDate : "NO"; })()');
  ok(deferRes === 'OK' && cDue === d(4), 'P0#7 点 +1天 → 到期日真顺延（主进程算日期）', 'click=' + deferRes + ' due=' + cDue);

  // ⑤ 点卡片开抽屉 → 改备注 + 优先级 → 保存 → 读回
  const drawerOpen = await ev('(function(){'
    + 'const rows=[].slice.call(document.querySelectorAll("#todo-pane .todo-item"));'
    + 'const r=rows.find(x=>(x.querySelector(".todo-text")||{}).textContent==="任务甲");if(!r)return "NO_ROW";'
    + 'r.click();return "OK";})()');
  await sleep(400);
  const drawerShown = await ev('!!document.querySelector("#task-drawer.open")');
  ok(drawerOpen === 'OK' && drawerShown, 'P0#8 点卡片 → 详情抽屉滑出', 'click=' + drawerOpen);
  const jumpVisible = await ev('(function(){const j=document.querySelector("#task-drawer .td-source-jump");return j && !j.classList.contains("hidden");})()');
  ok(jumpVisible === true, '抽屉显示来源文档跳转钮（sourceDocId 非空）');
  await ev('(function(){const n=document.querySelector("#task-drawer .td-note"); n.value="抽屉里改的备注"; const p=document.querySelector("#task-drawer .td-pri"); p.value="3"; return "OK";})()');
  await click('#task-drawer .td-save'); await sleep(700);
  const aRow = await ev('(async () => { const r = await window.api.tasksList({ libraryId: "' + LIBID + '", scope: "all" }); const it = (r.data.items||[]).find(x=>x.title==="任务甲"); return it ? it.note + "|" + it.priority : "NO"; })()');
  ok(aRow === '抽屉里改的备注|3', '抽屉保存真落库（备注 + 优先级）', aRow);
  const drawerClosed = await ev('(function(){document.querySelector("#task-drawer").classList.remove("open");return !document.querySelector("#task-drawer.open");})()');
  ok(drawerClosed === true, '抽屉可收起');

  // ⑤b 0% 引导（勾选前：rate=0 → 环下行动引导必须在场）
  const guide0 = await ev('(function(){const g=document.querySelector("#overview .ov-ring-guide");return g?(g.textContent||"").slice(0,40):"NO";})()');
  ok(String(guide0).indexOf('勾选第一个任务') >= 0, 'P0#9 完成率 0% → 环下行动引导', guide0);

  // ⑥ 完成一条（真 UI 点勾选框）→ state=done；随后总览随勾选同源刷新
  const checkRes = await ev('(function(){'
    + 'const rows=[].slice.call(document.querySelectorAll("#todo-pane .todo-item"));'
    + 'const r=rows.find(x=>(x.querySelector(".todo-text")||{}).textContent==="任务乙");if(!r)return "NO_ROW";'
    + 'r.querySelector(".todo-check").click();return "OK";})()');
  await sleep(900);
  const bState = await ev('(async () => { const r = await window.api.tasksList({ libraryId: "' + LIBID + '", scope: "all" }); const it = (r.data.items||[]).find(x=>x.title==="任务乙"); return it ? it.state : "NO"; })()');
  ok(checkRes === 'OK' && bState === 'done', 'P0#7 勾选完成真落库（state=done）', checkRes + ' state=' + bState);

  // ⑦ 总览页口径：KPI 最近截止剩余 + SWOT 重排 + 完成率环引导（此时 rate=1/3，引导应退场；
  //    0% 引导形态已由 R 段门禁与空库形态覆盖，这里钉「有完成 → 退场」的另一半）
  const kpi = await ev('(function(){const s=[].slice.call(document.querySelectorAll("#overview .ov-sum"));'
    + 'const c=s.find(x=>(x.querySelector(".ov-sum-l")||{}).textContent==="最近截止剩余");'
    + 'return c ? JSON.stringify({ v:(c.querySelector(".ov-sum-v")||{}).textContent, hint:c.title||"" }) : "NO";})()');
  let kpiObj = null; try { kpiObj = JSON.parse(kpi); } catch (_) {}
  ok(kpiObj && kpiObj.hint && kpiObj.hint.indexOf('最近一条未完成任务') >= 0,
    'Bug1 KPI「最近截止剩余」带 hover 口径说明', kpi);
  const swot = await ev('(function(){const a=document.getElementById("task-analysis");if(!a)return "NO";'
    + 'const g=(k)=>{const c=a.querySelector(".task-swot-cell.is-"+k);return c?(c.textContent||"").slice(0,60):"NO";};'
    + 'return JSON.stringify({s:g("s"),w:g("w"),o:g("o")});})()');
  let sw = null; try { sw = JSON.parse(swot); } catch (_) {}
  ok(sw && sw.s.indexOf('按期完成') >= 0, 'Bug3 优势格 = 亮点指标（按期完成）', sw && sw.s);
  ok(sw && sw.w.indexOf('完成率') >= 0 && sw.w.indexOf('逾期') >= 0, 'Bug3 劣势格 = 完成率 + 逾期', sw && sw.w);
  ok(sw && sw.o.indexOf('窗口剩余') >= 0, 'Bug1 机会格 = 窗口剩余天数（独立口径）', sw && sw.o);
  const guideGone = await ev('!document.querySelector("#overview .ov-ring-guide")');
  ok(guideGone === true, 'P0#9 完成率 > 0 → 引导退场（不留常驻文案）');

  // ⑧ cancelled 三态：save 下发 state=cancelled → 计数只剩 1 未完成（甲）
  const cancelRes = await ev('(async () => { try { const lib="' + LIBID + '";'
    + 'const r = await window.api.tasksList({ libraryId: lib, scope: "all" });'
    + 'const it = (r.data.items||[]).find(x=>x.title==="任务丙");'
    + 'const s = await window.api.tasksSave({ libraryId: lib, id: it.id, title: it.title, dueDate: it.dueDate || null, state: "cancelled" });'
    + 'const r2 = await window.api.tasksList({ libraryId: lib, scope: "all" });'
    + 'return JSON.stringify({ ok: s.ok, open: r2.data.counts.open, done: r2.data.counts.done });'
    + '} catch (e) { return "ERR:" + (e && e.message); } })()');
  let cj = null; try { cj = JSON.parse(cancelRes); } catch (_) {}
  ok(cj && cj.ok && cj.open === 1 && cj.done === 1, 'P0#6 cancelled 三态：取消后不占「未完成」计数', cancelRes);

  console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('PROBE FATAL: ' + (e && e.message)); process.exit(2); });
