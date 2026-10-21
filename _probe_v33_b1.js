/* ============================================================================
 * _probe_v33_b1.js —— v3.3 REQ #15 B1（任务工作台）真机行为探针
 *
 * 对**真实启动**的应用走 CDP 断言（零第三方依赖，Node 原生 WebSocket）。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + CDP 端口 + 真 electron。
 *
 * ── 为什么必须有这一条（门禁覆盖不到的那一段）─────────────────────────────
 * _check_v33_b1.js 里的「真跑」是在本进程内 require 模块 + 临时库，证明的是**模块逻辑**；
 * 它证明不了：(a) 渲染层真的把 UI 建出来了；(b) 数据真的落了 SQLite 磁盘文件、进程关掉还在
 * （本批唯一的持久化证明）；(c) 勾选/切档/删除这些**用户手势**串起来是通的。
 *
 * ── 判据的纸面期望值（先算再断言，不靠「看起来差不多」）────────────────────
 * 夹具：隔离 profile + 隔离库（/d/tmp/v33-b1-lib），库里**只有**探针建的 1 条任务。
 *   T = 锚点日（首启 settings.taskAnchor = '' → taskAnchorValue() = 今天）
 *   ① 新建（UI 走 + 新建任务 → 输入框回车）：composer 的 dueDate = taskAnchorValue() = T
 *      → 日档期望：条目 1 条、日期桶 1 个、桶徽标 = ✓（openN=0 时徽标是 ✓ 不是 0）
 *   ② 补元信息（走 tasksSave）：dueTime='09:30'、planAtMs=T 23:00
 *      → .task-meta 期望含 '09:30' 与 '⏰ 23:00'（taskMetaEl 的拼法）
 *   ③ 勾选（UI 点 .todo-check）→ 行 .done + aria-checked='true'；tasks:stats 期望
 *      total=1 / doneTotal=1 / rate=1 / streak=1 / overdue=0 / overdueAsOf=T
 *   ④ 四档条目数与桶位：
 *      日   → 1 条、1 桶（日档恒单桶）
 *      月   → 1 条、1 桶、桶标题以 MM-DD 开头（= T 的月日）
 *      年   → 1 条、1 桶、12 个月格、当月格 = '1/1'
 *      全部 → 1 条、1 桶
 *   ⑤ 关进程重开（phase b）：同 profile 再起 → 条目仍 1 条、标题一致、仍是已完成、
 *      .task-meta 仍含 '⏰ 23:00' ← **SQLite 真落盘的唯一证明**
 *   ⑥ 删除（UI 点 .task-del → 弹窗 #modal-ok）→ 条目 0 条；stats 期望 total=0 / rate=0
 *      （与手工计数一致：库里没有任务了）
 *
 * 用法（由 _probe_v33_b1.sh 调，不单独跑）：
 *   node _probe_v33_b1.js --port 9447 --phase a [--bootstrap-lib --lib-path DIR]
 *   node _probe_v33_b1.js --port 9447 --phase b
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9447);
const PHASE = String(argOf('--phase') || 'a');
const BOOTSTRAP_LIB = process.argv.indexOf('--bootstrap-lib') >= 0;
const LIB_PATH = argOf('--lib-path') || '';
const TITLE = 'B1-4 探针任务';

let pass = 0, fail = 0, skips = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function skip(label, why) { skips++; console.log('  [SKIP] ' + label + ' —— ' + why); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const J = (o) => JSON.stringify(o);
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

// 一次取全：条目 / 桶 / 月格 / 档位 / 锚点 / 分析区文本（B1-3 整改后分析区挂主面板 #overview）
const SNAP = "(function(){"
  + "var pane=document.getElementById('todo-pane');"
  + "if(!pane)return JSON.stringify({err:'no-pane'});"
  + "var rows=[].slice.call(pane.querySelectorAll('.todo-item'));"
  + "var groups=[].slice.call(pane.querySelectorAll('.todo-group'));"
  + "var months=[].slice.call(pane.querySelectorAll('.task-month'));"
  + "var ov=document.getElementById('overview');"
  + "var an=ov?ov.querySelector('#task-analysis'):null;"
  + "return JSON.stringify({"
  + "n:rows.length,"
  + "rows:rows.map(function(r){var t=r.querySelector('.todo-text');var m=r.querySelector('.task-meta');"
  + "return {id:Number(r.dataset.id),done:r.classList.contains('done'),checked:r.getAttribute('aria-checked'),"
  + "title:t?t.textContent:'',meta:m?m.textContent:'',pri:(r.querySelector('.task-pri')||{}).textContent||''};}),"
  + "groups:groups.length,"
  + "groupTitles:groups.map(function(g){var t=g.querySelector('.todo-group-title');return t?t.textContent:'';}),"
  + "groupBadges:groups.map(function(g){var b=g.querySelector('.todo-group-badge');return b?b.textContent:'';}),"
  + "months:months.length,"
  + "monthRates:months.map(function(m){var r=m.querySelector('.task-month-rate');return r?r.textContent:'';}),"
  + "scope:String(taskScopeValue()),anchor:String(taskAnchorValue()),"
  + "analysis:!!an,analysisText:an?an.textContent:'',"
  + "anInSidebar:!!(an&&pane.contains(an)),"
  + "anW:an?Math.round(an.getBoundingClientRect().width):0,"
  + "ovHidden:ov?ov.classList.contains('hidden'):true});})()";

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（CDP ' + PORT + ' 未就绪？）');
  console.log('[' + PHASE + '] page url =', page.url);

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
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（25s）：' + method)); }, 25000);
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
  const snap = async () => JSON.parse(await ev(SNAP));
  const waitSnap = async (pred, ms) => {
    const t0 = Date.now();
    let s = null;
    while (Date.now() - t0 < (ms || 8000)) {
      try { s = await snap(); } catch (_) { s = null; }
      if (s && pred(s)) return s;
      await sleep(150);
    }
    return s;
  };

  await send('Runtime.enable', {});
  const ready = await poll("typeof setView === 'function' && typeof renderTodo === 'function' && !!document.getElementById('todo-pane') && !!window.api", true, 30000);
  if (!ready) throw new Error('页面未就绪（renderer 未加载完）');
  ok(true, '前置：renderer 就绪（setView / renderTodo / #todo-pane / api 可达）');

  // ---- 隔离库（隔离 profile 首启无库 → 用 --bootstrap-lib 在 /d/tmp 自建）----
  async function ensureLib() {
    let libs = await ev('window.api.listLibraries()');
    let active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    if (active && active.exists) return active;
    if (!BOOTSTRAP_LIB || !LIB_PATH) return null;
    const boot = await ev('window.api.addLibrary({create:{parentPath:' + J(path.dirname(LIB_PATH))
      + ',name:' + J(path.basename(LIB_PATH)) + ",scene:'daily'}}).then(function(r){return JSON.stringify(r);}).catch(function(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});})");
    const B = JSON.parse(boot);
    if (!B || B.ok !== true) { console.log('  引导建库返回：', boot); return null; }
    await ev('(async function(){ await loadLibraries(); activeLibId=' + J(B.activeId)
      + '; currentRel=null; expanded.clear(); await refresh(); renderTree(); return 1; })()');
    await sleep(400);
    libs = await ev('window.api.listLibraries()');
    active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    return active && active.exists ? active : null;
  }
  const lib = await ensureLib();
  if (!lib) { ok(false, '隔离库不可用（--bootstrap-lib 没生效？）'); throw new Error('no lib'); }
  ok(!!lib && !!lib.id, '前置：隔离库就绪', J(lib.id));

  // ---- 进任务工作台（默认日档，锚点 = 今天）----
  // ★ B1-3 整改：先收起 AI 栏再量宽 —— 主面板 = 视口(1200) − 32(gap) − 48(rail) − 264(sidebar)
  //   = 856px ≥ 宽版容器断点 640 → SWOT 四格横排可验；AI 栏展开(380)时主面板只剩 476，只能验回落。
  //   手法同 _probe_v33_a1「量宽前先 setAiPaneState('hidden')」；persist 后 phase b 重启仍是 hidden。
  await ev("setView('todo')");
  if (await poll("typeof setAiPaneState === 'function'", true, 5000)) {
    await ev("setAiPaneState('hidden')");
    await sleep(450); // 等 width 过渡（--motion-fold 240ms）走完，几何判据不吃中间态
  }
  const s0 = await waitSnap((s) => s.err === undefined && s.scope === 'day' && s.ovHidden === false, 12000);
  ok(!!s0 && s0.err === undefined, '前置：任务工作台已渲染（日档）', s0 && s0.anchor);
  const T = s0.anchor;                       // 锚点日 = 今天（后续所有期望值都相对它）
  ok(/^\d{4}-\d{2}-\d{2}$/.test(T), '锚点日是 YYYY-MM-DD（期望值基准）', T);
  ok(s0.analysis === true, '分析区 #task-analysis 在主面板（B1-3 常驻）');
  ok(s0.anInSidebar === false, '★ 分析区不在 #todo-pane 子树（挂载归属改判：侧栏只留任务列表）');
  // 几何判据（team-lead 派单）：主面板宽版下分析区要明显宽于原 280px 窄栏。
  // 纸面：#overview ≈ 1200 − 32(gap) − 48(rail) − 264(sidebar) = 856；分析区减自身边框内距 ≈ 836。
  ok(s0.anW > 500, '★ 分析区几何宽 > 500px（宽版生效，不再是 280px 窄栏竖摞）', 'anW=' + (s0 && s0.anW));

  if (PHASE === 'a') {
    // ---------- ① 新建任务：走真 UI（+ 新建任务 → 输入框 → 回车）----------
    const before = s0.n;
    await ev("(function(){var b=document.querySelector('#todo-pane .task-new');b.click();return 1;})()");
    const composer = await poll("!!document.querySelector('#todo-pane .task-composer-input')", true, 4000);
    ok(composer, '① 点「+ 新建任务」展开就地输入行（不弹窗）');
    await ev("(function(){var i=document.querySelector('#todo-pane .task-composer-input');i.focus();i.value=" + J(TITLE)
      + ";i.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));return 1;})()");
    const s1 = await waitSnap((s) => s.n === before + 1, 10000);
    ok(!!s1 && s1.n === before + 1,
      '① 回车创建成功：日档条目 ' + before + ' → ' + (s1 && s1.n) + '（composer 的 dueDate = 锚点日）');
    const it1 = s1 && s1.rows.find((r) => r.title === TITLE);
    ok(!!it1 && s1.groups === 1,
      '① 新建的那条落在本档、且日档恒 1 个日期桶', it1 && ('id=' + it1.id));
    ok(!!it1 && s1.groupBadges[0] === '1',
      '① 桶徽标 = 未完成条数（这条还没勾，所以是 1，不是 ✓）', s1 && J(s1.groupBadges));
    const tid = it1 ? it1.id : 0;

    // ---------- ② 补到期时刻 + 定时计划（composer 只有标题；时间走 tasksSave）----------
    const planMs = await ev("(function(){var d=parseISO(" + J(T) + ");d.setHours(23,0,0,0);return d.getTime();})()");
    const up = await ev('window.api.tasksSave({libraryId:' + J(lib.id) + ',id:' + tid + ',title:' + J(TITLE)
      + ',dueDate:' + J(T) + ",dueTime:'09:30',planAtMs:" + Number(planMs) + "})");
    ok(!!up && up.ok === true, '② tasksSave 带 id 更新（补 dueTime + planAtMs）', up && J(up.code));
    await ev('renderTodo(true)');
    const s2 = await waitSnap((s) => s.n === before + 1 && s.rows.some((r) => /⏰/.test(r.meta)), 8000);
    const it2 = s2 && s2.rows.find((r) => r.title === TITLE);
    ok(!!it2 && /09:30/.test(it2.meta) && /⏰ 23:00/.test(it2.meta),
      '② 元信息显示到期时刻与定时计划（taskMetaEl：时刻 · ⏰ HH:MM）', it2 && it2.meta);

    // ---------- ③ 勾选完成（真手势）----------
    await ev("(function(){var r=document.querySelector('#todo-pane .todo-item[data-id=\"" + tid + "\"]');"
      + "r.querySelector('.todo-check').click();return 1;})()");
    // 等「重绘完成」而不只是「乐观更新」：toggleTodoItem 成功后 await renderTodo(true)，
    //   所以桶徽标变 ✓ 是重绘已发生的信号（只等 aria-checked 会拿到乐观态）。
    const s3 = await waitSnap((s) => s.rows.some((x) => x.id === tid && x.done && x.checked === 'true')
      && s.groupBadges[0] === '✓', 10000);
    const it3 = s3 && s3.rows.find((r) => r.id === tid);
    ok(!!it3 && it3.done === true && it3.checked === 'true',
      '③ 点勾选框 → 行 .done + aria-checked=true（乐观更新后落库成功不回滚）');
    ok(!!s3 && s3.groupBadges[0] === '✓',
      '③ 桶徽标从 1 变 ✓（openN=0 时徽标是 ✓，不是 0 —— taskBucketEl 的拼法）', s3 && J(s3.groupBadges));

    // ---------- ④ tasks:stats 与手工计数一致（B1-3 口径）----------
    const st = await ev('window.api.tasksStats({libraryId:' + J(lib.id) + ",scope:'day',anchor:" + J(T) + '})');
    const sd = (st && st.data) || {};
    ok(!!st && st.ok === true && sd.total === 1 && sd.doneTotal === 1 && sd.rate === 1,
      '④ stats 与手工计数一致：今天 1 条、完成 1 条、rate=1', J({ total: sd.total, done: sd.doneTotal, rate: sd.rate }));
    ok(sd.streak === 1 && sd.overdue === 0 && sd.overdueAsOf === T,
      '④ streak=1（今天全完成）、overdue=0、overdueAsOf=今天', J({ streak: sd.streak, overdue: sd.overdue, asOf: sd.overdueAsOf }));
    const planClusters = (sd.plans && sd.plans.clusters) || [];
    ok(Array.isArray(planClusters) && planClusters.length === 0,
      '④ 1 条定时计划不构成堆积（阈值 3）', J(planClusters));

    // ---------- ⑤ 四档：条目数与桶位 ----------
    // ★ 判据要带「已重绘」的标记（年档 months=12 / 其余 months=0），否则可能拿到上一档的 DOM
    //   ——taskScopeValue() 是同步改的，而 renderTodo 是异步的，只等 scope 变化会假绿。
    const goScope = async (sc) => {
      await ev("(function(){var b=document.querySelector('#todo-pane .task-scope-chip[data-scope=\"" + sc + "\"]');b.click();return 1;})()");
      return waitSnap((s) => s.scope === sc
        && (sc === 'year' ? s.months === 12 : s.months === 0) && s.n >= 1, 12000);
    };
    const sDay = await goScope('day');
    ok(!!sDay && sDay.n === 1 && sDay.groups === 1,
      '⑤ 日档：1 条 / 1 桶', sDay && J({ n: sDay.n, g: sDay.groups }));
    const sMon = await goScope('month');
    ok(!!sMon && sMon.n === 1 && sMon.groups === 1 && String(sMon.groupTitles[0]).indexOf(T.slice(5)) === 0,
      '⑤ 月档：1 条 / 1 桶，桶标题以锚点日的 MM-DD 开头', sMon && J(sMon.groupTitles));
    const sYear = await goScope('year');
    ok(!!sYear && sYear.n === 1 && sYear.groups === 1 && sYear.months === 12,
      '⑤ 年档：1 条 / 1 桶 + 12 个月格', sYear && J({ n: sYear.n, months: sYear.months }));
    ok(!!sYear && String(sYear.monthRates[Number(T.slice(5, 7)) - 1]) === '1/1',
      '⑤ 年档当月格 = 1/1（该月 1 条且已完成）', sYear && J(sYear.monthRates));
    const sAll = await goScope('all');
    ok(!!sAll && sAll.n === 1 && sAll.groups === 1,
      '⑤ 全部档：1 条 / 1 桶（不受时间窗约束）', sAll && J({ n: sAll.n, g: sAll.groups }));

    console.log('  [phase a 完成] 任务 id=' + tid + '（phase b 会重开进程验持久化）');
  } else {
    // ================= phase b：重开进程 → 持久化 → 删除 → 统计归零 =================
    const s1 = await waitSnap((s) => s.n === 1, 12000);
    ok(!!s1 && s1.n === 1, '⑥ 关进程重开后任务仍在：日档 1 条（SQLite 真落盘，不是内存态）', s1 && J({ n: s1.n }));
    const it1 = s1 && s1.rows[0];
    ok(!!it1 && it1.title === TITLE,
      '⑥ 标题一致（' + TITLE + '）', it1 && it1.title);
    ok(!!it1 && it1.done === true && it1.checked === 'true',
      '⑥ 完成状态也持久化了（state=done 落库）', it1 && J({ done: it1.done, checked: it1.checked }));
    ok(!!it1 && /⏰ 23:00/.test(it1.meta),
      '⑥ 定时计划（plan_at_ms）与到期时刻一并持久化', it1 && it1.meta);
    const tid = it1 ? it1.id : 0;

    const st = await ev('window.api.tasksStats({libraryId:' + J(lib.id) + ",scope:'day',anchor:" + J(T) + '})');
    const sd = (st && st.data) || {};
    ok(!!st && st.ok === true && sd.total === 1 && sd.doneTotal === 1 && sd.rate === 1,
      '⑥ 重开后统计与手工计数仍一致（1 条 / 完成 1 条）', J({ total: sd.total, rate: sd.rate }));

    // 删除：真手势 + 二次确认弹窗
    await ev("(function(){var r=document.querySelector('#todo-pane .todo-item[data-id=\"" + tid + "\"]');"
      + "r.querySelector('.task-del').click();return 1;})()");
    const modal = await poll("(function(){var m=document.getElementById('modal-mask');return !!(m&&!m.classList.contains('hidden'));})()", true, 4000);
    ok(modal, '⑦ 删除先弹二次确认（不直接删）');
    await ev("(function(){var b=document.getElementById('modal-ok');b.click();return 1;})()");
    const s2 = await waitSnap((s) => s.n === 0, 10000);
    ok(!!s2 && s2.n === 0, '⑦ 确认后条目归零（真删，不是软删藏起来）', s2 && J({ n: s2.n }));

    const st2 = await ev('window.api.tasksStats({libraryId:' + J(lib.id) + ",scope:'day',anchor:" + J(T) + '})');
    const sd2 = (st2 && st2.data) || {};
    ok(!!st2 && st2.ok === true && sd2.total === 0 && sd2.doneTotal === 0 && sd2.rate === 0,
      '⑦ 删除后统计与手工计数一致：0 条 / rate=0（不留幽灵统计）', J({ total: sd2.total, rate: sd2.rate }));
    const s3 = await waitSnap((s) => s.analysis === true, 6000);
    ok(!!s3 && s3.analysisText.length > 0, '⑦ 分析区仍常驻（空库也有口径与四格，不整块消失）');
    ok(!!s3 && s3.anInSidebar === false && s3.anW > 500,
      '⑦ 分析区仍在主面板且宽版几何不回落（挂主面板后的常驻语义）',
      s3 && ('anW=' + s3.anW));
  }

  console.log('\n============================================');
  console.log('  _probe_v33_b1 [' + PHASE + ']：' + pass + ' 通过 / ' + fail + ' 失败 / ' + skips + ' 跳过');
  console.log('============================================');
  if (fail) {
    console.log('失败明细：');
    fails.forEach((f) => console.log('  - ' + f));
    process.exit(1);
  }
  console.log('结果：ALL PASS');
  try { ws.close(); } catch (_) {}
  process.exit(0);
})().catch((e) => {
  console.error('探针异常：', e);
  process.exit(2);
});
