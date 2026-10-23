/* _probe_v35_tpl.js —— v3.5 #4 自定义模板创建真机走查（隔离 profile，端口默认 9350）：
 *   ① 建库 + 建一篇文档并打开（真 UI 点击，不走内部函数）
 *   ② 设置壳「场景与模板」页 → 存为模板：磁盘出现 <userData>/templates/<name>.md
 *   ③ 再点一次同名 → 按钮转「覆盖保存」二态（不静默覆盖）；第二下才真覆盖
 *   ④ 新建文档弹层出现「我的模板（1）」组，卡名与磁盘一致
 *   ⑤ 卡上 × 两段式：第一下只有 armed 态，第二下才删；删后组消失、templates:list 无 user 项
 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9350);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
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
  async function waitTrue(expr, timeout, label) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 6000)) {
      let v = null;
      try { v = await ev(expr); } catch (_) {}
      if (v === true) { console.log('  · ' + label + ' ' + (Date.now() - t0) + 'ms'); return Date.now() - t0; }
      await sleep(60);
    }
    return -1;
  }
  let pass = 0, fail = 0;
  const ok = (c, label, extra) => {
    if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
    else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
  };

  console.log('===== v3.5 #4 自定义模板创建真机走查 =====');
  await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2800);

  // ① 建库（隔离 profile 是空的）→ 重载 → 建一篇文档 → 再重载 → 打开它
  const libRes = await ev('(async () => { try { const r = await window.api.addLibrary({ create: { name: "v35模板探针库" } }); return JSON.stringify(r); } catch (e) { return "ERR:" + (e && e.message); } })()');
  console.log('  建库：' + libRes);
  if (String(libRes).indexOf('ERR') === 0) { console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail ====='); process.exit(1); }
  await send('Page.reload', { ignoreCache: true });
  await sleep(2600);

  const libOk = await ev('(async () => { const l = await window.api.listLibraries(); return (l && l.length) ? l.filter(x=>x.active!==false).length + "/" + l.length : "0"; })()');
  console.log('  库列表：' + libOk);

  const docName = '探针文档A';
  const mk = await ev('(async () => { try { const c = await window.api.createEntry("", "' + docName + '.md", "file"); if (!c || !c.ok) return "create:" + JSON.stringify(c); const w = await window.api.writeFile("' + docName + '.md", "# 探针文档A\\n\\n第一段正文。\\n\\n- 条目一\\n- 条目二\\n"); return JSON.stringify(w); } catch (e) { return "ERR:" + (e && e.message); } })()');
  console.log('  建文档：' + mk);
  await send('Page.reload', { ignoreCache: true });
  await sleep(2600);

  // 打开文档：先确保在「文档」视图，再点列表/树里的条目
  await click('.rail-tab[data-tab="docs"]');
  await sleep(300);
  let opened = await click('#list .item', docName);
  if (opened !== 'OK') opened = await click('#tree .row', docName);
  if (opened !== 'OK') opened = await click('.item', docName);
  await sleep(700);
  const edLen = await ev('(document.getElementById("editor")||{textContent:""}).textContent.length');
  ok(opened === 'OK' && edLen > 5, '打开文档（真 UI 点击）：编辑器有内容', 'click=' + opened + ' len=' + edLen);
  if (edLen <= 5) { console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail ====='); process.exit(1); }

  // ② 设置壳 → 场景与模板 → 存为模板
  await click('#ai-cfg'); await sleep(500);
  const nav = await click('.settings-nav-item', '场景与模板'); await sleep(400);
  ok(nav === 'OK', '设置壳打开并切到「场景与模板」页', nav);
  const hasSec = await ev('!!document.querySelector(".tpl-save-sec .tpl-save-current")');
  ok(hasSec, '页面出现「存为模板」入口（.tpl-save-sec）');
  const nameVal = await ev('(document.getElementById("tpl-save-name")||{}).value||""');
  ok(nameVal === docName, '模板名默认取当前文档名（去 md 后缀）', nameVal);

  const tplName = '探针模板A';
  await ev('(function(){ const i=document.getElementById("tpl-save-name"); i.value=' + JSON.stringify(tplName) + '; return i.value; })()');
  await click('.tpl-save-current'); await sleep(900);
  const hint1 = await ev('(document.querySelector(".tpl-save-hint")||{}).textContent||""');
  ok(/已存为模板/.test(hint1), '第一次点「存为模板」→ 提示已存', hint1);
  const userTpls = await ev('(async () => { const l = await window.api.listTemplates(); return JSON.stringify((l||[]).filter(t => t.source === "user").map(t => ({ id: t.id, name: t.name, type: t.type, scene: t.scene }))); })()');
  console.log('  user 层模板：' + userTpls);
  const arr = JSON.parse(userTpls || '[]');
  ok(arr.length === 1 && arr[0].name === tplName, 'templates:list 出现 1 条 source=user 的自建模板', JSON.stringify(arr));
  // 探针文档建在库根（不在任何类型目录下）→ 反查必须回空串，不许瞎猜一个类型
  ok(arr.length === 1 && arr[0].type === '', 'typeKeyOfRel 对根目录文档回空串（不瞎猜类型）', 'type=' + JSON.stringify(arr[0] && arr[0].type));

  // ③ 同名二次 → 覆盖二态
  await click('.tpl-save-current'); await sleep(700);
  const armed = await ev('(function(){ const b=document.querySelector(".tpl-save-current"); return b.classList.contains("armed") + "|" + b.textContent; })()');
  ok(/^true\|覆盖保存/.test(String(armed)), '同名再点 → 按钮转「覆盖保存」二态（不静默覆盖）', armed);
  const hint2 = await ev('(document.querySelector(".tpl-save-hint")||{}).textContent||""');
  ok(/再点一次/.test(hint2), '提示明确要求再点一次', hint2);
  await click('.tpl-save-current'); await sleep(900);
  const hint3 = await ev('(document.querySelector(".tpl-save-hint")||{}).textContent||""');
  const back1 = await ev('(document.querySelector(".tpl-save-current")||{}).textContent||""');
  ok(/已存为模板/.test(hint3) && back1 === '存为模板', '第二下真覆盖 → 回到「存为模板」常态', hint3 + ' | btn=' + back1);
  const cnt2 = await ev('(async () => { const l = await window.api.listTemplates(); return (l||[]).filter(t => t.source === "user").length; })()');
  ok(cnt2 === 1, '覆盖不产生第二份（user 层仍 1 条）', 'n=' + cnt2);

  await click('#modal-ok'); await sleep(1200);   // 设置壳关闭钮是「关闭」
  // ★ 重载一次再验：既避开「关壳动画回调把新弹层 body 清空」的时序坑（后台窗口定时器节流到 1s+），
  //   又顺带验证「模板真的落盘了 —— 跨会话仍在」这个更强的点。
  await send('Page.reload', { ignoreCache: true });
  await sleep(2800);
  await click('.rail-tab[data-tab="docs"]');
  await sleep(300);

  // ④ 新建文档弹层 → 我的模板组
  //   ★ #btn-new-file 打开的是**上下文菜单**（不是弹层），菜单里点「新建文档」才进 askNewDoc。
  let newOk = await click('#btn-new-file');
  await sleep(500);
  const menuOpen = await ev('!document.getElementById("ctx-menu").classList.contains("hidden")');
  ok(menuOpen, '顶栏「新建」弹出上下文菜单', 'open=' + menuOpen);
  const pickNewDoc = await click('#ctx-menu .ctx-item', '新建文档');
  await sleep(800);
  const mTitle = await ev('(document.getElementById("modal-title")||{}).textContent||""');
  ok(pickNewDoc === 'OK' && /新建文档/.test(mTitle), '菜单项「新建文档」→ 打开模板选择器', 'click=' + newOk + '/' + pickNewDoc + ' title=' + mTitle);
  const grp = await ev('(document.querySelector(".tpl-group[data-group=\\"mine\\"] .tpl-group-title")||{}).textContent||""');
  ok(/我的模板（1）/.test(grp), '重载后弹层仍有「我的模板（1）」组（模板已落盘、跨会话可见）', grp);
  const cardName = await ev('(document.querySelector(".tpl-group[data-group=\\"mine\\"] .tpl-card .nm")||{}).textContent||""');
  ok(cardName === tplName, '组内卡名与磁盘模板一致', cardName);
  const firstGroup = await ev('(document.querySelector(".tpl-groups .tpl-group")||{getAttribute:()=>""}).getAttribute("data-group")');
  ok(firstGroup === 'mine', '「我的模板」是弹层里的第一档（空档不占位，本期只有它 + 内容模板）', firstGroup);
  const hasDel = await ev('!!document.querySelector(".tpl-group[data-group=\\"mine\\"] .tpl-del")');
  ok(hasDel, '自建模板卡上有删除角标 ×');

  // ⑤ 两段式删除
  await click('.tpl-group[data-group="mine"] .tpl-del'); await sleep(400);
  const armedDel = await ev('(function(){ const d=document.querySelector(".tpl-group[data-group=\\"mine\\"] .tpl-del"); const ds=document.querySelector(".tpl-group[data-group=\\"mine\\"] .tpl-card .ds"); return (d?d.classList.contains("armed"):"nodel") + "|" + ((ds&&ds.textContent)||""); })()');
  ok(/^true\|再点一次/.test(String(armedDel)), '第一下点 ×：只转 armed 态 + 卡内提示，不真删', armedDel);
  const stillThere = await ev('(async () => { const l = await window.api.listTemplates(); return (l||[]).filter(t => t.source === "user").length; })()');
  ok(stillThere === 1, '第一下之后模板仍在（没被误删）', 'n=' + stillThere);
  await click('.tpl-group[data-group="mine"] .tpl-del'); await sleep(900);
  const gone = await ev('(async () => { const l = await window.api.listTemplates(); return (l||[]).filter(t => t.source === "user").length; })()');
  ok(gone === 0, '第二下真删：templates:list 里 user 层归零', 'n=' + gone);
  const grpGone = await ev('!!document.querySelector(".tpl-group[data-group=\\"mine\\"]")');
  ok(grpGone === false, '删空后「我的模板」组整段消失（不渲染空档）');

  // 关闭弹层（新建文档框用 Esc）
  await send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Escape', code: 'Escape', windowsVirtualKeyCode: 27 });
  await sleep(500);

  console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  ws.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('PROBE ERROR: ' + (e && e.stack || e)); process.exit(2); });
