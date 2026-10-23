/* _probe_v35_diary.js —— V3.5 日记批真机走查（隔离 profile，端口默认 9370）：
 *   ① 建库 + 建前天日记（昨天不写 → 断签场景）+ reload
 *   ② 切 diary 档：统计卡 4 张（值填充）+ 断签提示条 + 头部四钮（今天/回顾/模板/AI 月报）
 *      + 常驻「＋ 写今天的日记」
 *   ③ statsOverview(type=diary) 读回：summaries 含 monthWords 卡 + streakDays 带 best（主进程真跑）
 *   ④ 「今天」= 纯导航（点击后不新建：日记数不变、日档渲染）
 *   ⑤ 写今天按钮 → 今天日记真创建（diaryList +1）
 *   ⑥ 模板弹窗：三预设钮在；选「自由写」→ settings.diaryTemplate 存预setText
 *   ⑦ 回顾弹窗：那年今天 / 上月今天段 + 「随机回顾」钮
 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9370);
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
  const dayISO = (off) => { const d = new Date(); d.setDate(d.getDate() + off); const p = (n) => String(n).padStart(2, '0'); return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()); };

  console.log('===== V3.5 日记批真机走查 =====');
  await send('Page.enable');

  // ① 建库 + 前天日记（昨天不写 = 断签场景）
  const libRes = await api('window.api.addLibrary({ create: { name: "v35日记探针库" } })');
  ok(libRes && String(libRes).indexOf('ERR') !== 0 && libRes.ok !== false, '① 建库');
  await sleep(600);
  const d2 = dayISO(-2);
  const mk = await api('window.api.diaryEnsure("' + d2 + '", "# {{date}} {{weekday}}\\n\\n").then(() => window.api.writeFile("日记/' + d2.slice(0, 4) + '/' + d2.slice(0, 7) + '/' + d2 + '.md", "# ' + d2 + '\\n\\n前天写的一篇日记。\\n"))');
  ok(mk && mk.ok !== false, '① 建前天日记（' + d2 + '）', String(mk).slice(0, 60));
  await send('Page.reload', { ignoreCache: true });
  await sleep(2800);

  // ② 切 diary 档
  await ev('(function(){ const t=document.querySelector(".rail-tab[data-tab=\'diary\']"); if(t)t.click(); return "OK"; })()');
  await sleep(1200);
  const statN = await ev('document.querySelectorAll(".diary-stats .diary-stat").length');
  ok(statN === 4, '② 统计卡 4 张（连续记录/本月篇数/本月字数/本周字数）', 'n=' + statN);
  const vals = await ev('[].slice.call(document.querySelectorAll(".diary-stat-value")).map(x=>x.textContent).join("|")');
  ok(!/\.\.\./.test(vals), '② 统计卡已填充（无「…」骨架残留）', vals);
  const hint = await ev('(document.querySelector(".diary-stat-hint")||{}).textContent||""');
  ok(/中断|破纪录|刷新纪录|从今天开始/.test(hint), '② #34 激励文案在（' + hint + '）');
  const breakBar = await ev('(document.querySelector(".diary-break")||{}).textContent||""');
  ok(/昨天没写/.test(breakBar), '② #36 断签提示条（昨天没写场景）', breakBar);
  const heads = await ev('(function(){ const h=document.querySelector(".diary-head"); if(!h) return ""; return [].slice.call(h.querySelectorAll("button")).map(b=>b.textContent).join("|"); })()');
  ok(/今天/.test(heads) && /回顾/.test(heads) && /模板/.test(heads) && /AI 月报/.test(heads),
    '② 头部四钮齐（今天/回顾/模板/AI 月报）', heads);
  const writeBtn = await ev('!!document.querySelector(".diary-write-today")');
  ok(writeBtn, '② 常驻「＋ 写今天的日记」');

  // ③ statsOverview 通道读回（主进程真跑）
  const ov = await api('window.api.statsOverview({ type: "diary" })');
  const sm = (ov && ov.ok && ov.summaries) || [];  // statsShell 出参是平的
  const streak = sm.find((s) => s.key === 'streakDays');
  const mw = sm.find((s) => s.key === 'monthWords');
  ok(!!streak && typeof streak.best === 'number', '③ ★ streak 卡带 best（主进程算）', JSON.stringify(streak));
  ok(!!mw && typeof mw.value === 'number', '③ 「本月字数」卡在 summaries', JSON.stringify(mw));

  // ④ 「今天」= 纯导航
  const before = await api('window.api.listTree().then(r => (r.flat||[]).filter(f=>/^日记\\//.test(String(f.rel))).length)');
  await ev('(function(){ const b=[].slice.call(document.querySelectorAll(".diary-head button")).find(x=>x.textContent==="今天"); if(b)b.click(); return "OK"; })()');
  await sleep(500);
  const after = await api('window.api.listTree().then(r => (r.flat||[]).filter(f=>/^日记\\//.test(String(f.rel))).length)');
  ok(before === after, '④ ★ 「今天」纯导航（日记数 ' + before + ' → ' + after + '，零新建）');
  const groupTxt = await ev('(document.querySelector(".diary-group")||{}).textContent||""');
  ok(/月（点日期打开）/.test(groupTxt), '④ 定位后落到日档（本月逐日）', groupTxt);

  // ⑤ 写今天按钮 → 真创建
  await ev('(function(){ const b=document.querySelector(".diary-write-today"); if(b)b.click(); return "OK"; })()');
  await sleep(1600);
  const afterWrite = await api('window.api.listTree().then(r => (r.flat||[]).filter(f=>/^日记\\//.test(String(f.rel))).length)');
  ok(afterWrite === after + 1, '⑤ ★ 写今天按钮创建今天日记（' + after + ' → ' + afterWrite + '）');
  // 写完会打开文档 → 回日记视图
  await ev('(function(){ const t=document.querySelector(".rail-tab[data-tab=\'diary\']"); if(t)t.click(); return "OK"; })()');
  await sleep(900);
  const breakGone = await ev('(document.querySelector(".diary-break")||{}).textContent||""');
  ok(/重新计数/.test(breakGone), '⑤ 写完今天 → 断签条转「重新计数」口径（昨天已断只陈述）', breakGone);

  // ⑥ 模板弹窗
  await ev('(function(){ const b=[].slice.call(document.querySelectorAll(".diary-head button")).find(x=>x.textContent==="模板"); if(b)b.click(); return "OK"; })()');
  await sleep(600);
  const presetN = await ev('document.querySelectorAll(".modal-body .diary-tpl-preset").length');
  ok(presetN === 3, '⑥ ★ 模板弹窗三预设', 'n=' + presetN);
  await ev('(function(){ const b=[].slice.call(document.querySelectorAll(".modal-body .diary-tpl-preset")).find(x=>x.textContent==="自由写"); if(b)b.click(); return "OK"; })()');
  await sleep(500);
  const tplSaved = await api('window.api.getSettings ? window.api.getSettings() : Promise.resolve({})');
  // settings 经 persist 落盘（主进程）；这里从渲染层记忆验证（settings 全局不可达 → 用行为面：再开弹窗 textarea 首行）
  await ev('(function(){ const b=[].slice.call(document.querySelectorAll(".diary-head button")).find(x=>x.textContent==="模板"); if(b)b.click(); return "OK"; })()');
  await sleep(500);
  const taVal = await ev('(document.querySelector(".modal-body .diary-tpl-input")||{}).value||""');
  ok(/^# \{\{date\}\} \{\{weekday\}\}\n\n$/.test(taVal), '⑥ 选用「自由写」后模板已切换', JSON.stringify(taVal.slice(0, 30)));
  await ev('(function(){ const c=document.querySelector("#modal-cancel"); if(c)c.click(); return "OK"; })()');
  await sleep(300);

  // ⑦ 回顾弹窗
  await ev('(function(){ const b=[].slice.call(document.querySelectorAll(".diary-head button")).find(x=>x.textContent==="回顾"); if(b)b.click(); return "OK"; })()');
  await sleep(600);
  const secTxt = await ev('[].slice.call(document.querySelectorAll(".modal-body .ex-review-sec")).map(x=>x.textContent).join("|")');
  ok(/那年今天/.test(secTxt) && /上月今天/.test(secTxt), '⑦ ★ 回顾弹窗两段（那年今天/上月今天）', secTxt);
  const okBtn = await ev('(document.querySelector("#modal-ok")||{}).textContent||""');
  ok(okBtn === '随机回顾', '⑦ 弹窗确认钮 = 随机回顾', okBtn);
  await ev('(function(){ const c=document.querySelector("#modal-cancel"); if(c)c.click(); return "OK"; })()');

  console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
