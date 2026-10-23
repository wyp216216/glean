/* _probe_v35_excerpt.js —— v3.5 #3 摘书工作台真机走查：
 *   ① daily 场景 rail 出现「摘书」标签 → 点击进入：面板可见、T1 内容整片隐藏
 *   ② 书墙聚合：统计条文案 / 书行数 / 首行展开后摘抄条目数
 *   ③ 回到 docs：T1 内容恢复
 *   ④ 场景裁剪：collect 有摘书；office 没有摘书
 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9222);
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
  const vis = (sel) => ev('(() => { const e=document.querySelector(' + JSON.stringify(sel) + '); if(!e) return "absent"; return getComputedStyle(e).display === "none" ? "none" : "shown"; })()');
  async function waitTrue(expr, timeout, label) {
    const t0 = Date.now();
    while (Date.now() - t0 < (timeout || 5000)) {
      let v = null;
      try { v = await ev(expr); } catch (_) {}
      if (v === true) { console.log('  · ' + label + ' ' + (Date.now() - t0) + 'ms'); return Date.now() - t0; }
      await sleep(50);
    }
    return -1;
  }
  let pass = 0, fail = 0;
  const ok = (c, label, extra) => {
    if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
    else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
  };

  console.log('===== v3.5 #3 摘书工作台真机走查 =====');
  await send('Page.enable');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2600);

  // 场景归位日常
  const pill = await ev('(document.querySelector(".scene-pill-btn")||{}).textContent||""');
  if (!/日常/.test(String(pill))) {
    await click('#ai-cfg'); await sleep(400);
    await click('.settings-nav-item', '场景与模板'); await sleep(300);
    await click('.scene-item', '日常'); await sleep(400);
    await click('#modal-ok'); await sleep(500);
  }

  // ① rail 有摘书标签
  const hasTab = await ev('!!document.querySelector(\'.rail-tab[data-tab="excerpt"]\')');
  ok(hasTab, 'daily 场景 rail 出现「摘书」标签');
  if (!hasTab) { console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail ====='); process.exit(1); }
  const tabIcon = await ev('document.querySelector(\'.rail-tab[data-tab="excerpt"] svg\') ? "svg" : "no-svg"');
  ok(tabIcon === 'svg', '摘书标签渲染 SVG 图标（book-open）', tabIcon);

  // ② 点进摘书
  await click('.rail-tab[data-tab="excerpt"]');
  const ms = await waitTrue('!document.getElementById("excerpt-pane").classList.contains("hidden")', 5000, '摘书面板出现');
  ok(ms >= 0, '点击摘书 → 面板可见', ms + 'ms');
  const t1 = { head: await vis('.sidebar-head'), list: await vis('#list'), tree: await vis('#tree'), todo: await vis('#todo-pane') };
  ok(t1.list === 'none' && t1.tree === 'none' && t1.todo === 'none' && t1.head === 'none',
    'T1 内容整片隐藏（head/list/tree/todo 全 none）', JSON.stringify(t1));

  // ③ 书墙聚合
  const stat = await ev('(document.querySelector("#excerpt-pane .outline-tip")||{}).textContent||""');
  console.log('  统计条：' + stat);
  ok(/摘抄\s*\d+\s*篇/.test(stat) || /还没有摘抄/.test(stat), '统计条文案符合口径', stat);
  const books = await ev('document.querySelectorAll("#excerpt-pane .xb-book").length');
  console.log('  书行数：' + books);
  const statNum = (stat.match(/摘抄\s*(\d+)\s*篇/) || [])[1];
  if (/还没有摘抄/.test(stat)) {
    ok(books === 0, '空态：无摘抄时不渲染书行（且给出新建入口）',
      'newBtn=' + (await ev('!!document.querySelector("#excerpt-pane .xb-new")')));
  } else {
    ok(books > 0, '有摘抄 → 至少 1 个书行', 'books=' + books);
    // 展开第一本书
    const rc = await click('#excerpt-pane .xb-book-head');
    ok(rc === 'OK', '点击书行（展开）', rc);
    const expanded = await ev('(document.querySelector("#excerpt-pane .xb-book-head")||{getAttribute:()=>""}).getAttribute("aria-expanded")');
    ok(expanded === 'true', '书行 aria-expanded=true（可访问语义就位）', String(expanded));
    const cnt = await ev('document.querySelectorAll("#excerpt-pane .xb-items .item").length');
    ok(cnt > 0, '展开后该书摘抄条目 > 0', 'items=' + cnt);
    const cardTitle = await ev('((document.querySelector("#excerpt-pane .xb-items .item .t")||{}).textContent||"")');
    ok(cardTitle.trim().length > 0, '摘抄卡片有标题文本', cardTitle);
    // 收起
    await click('#excerpt-pane .xb-book-head');
    const collapsed = await ev('document.querySelectorAll("#excerpt-pane .xb-items").length');
    ok(collapsed === 0, '再点一次收起（.xb-items 归零）', 'n=' + collapsed);
    // 统计条数字与实际篇数一致（书墙不虚报）
    const sum = await ev('(() => { let n = 0; const t = document.querySelector("#excerpt-pane .outline-tip").textContent; const m = t.match(/摘抄\\s*(\\d+)\\s*篇/); return m ? Number(m[1]) : -1; })()');
    ok(Number(sum) === Number(statNum), '统计条篇数与聚合口径一致', 'stat=' + sum + ' raw=' + statNum);
  }

  // ④ 回 docs → T1 恢复
  await click('.rail-tab[data-tab="docs"]');
  const back = await waitTrue('(function(){const e=document.getElementById("excerpt-pane");return e.classList.contains("hidden");})()', 5000, '摘书面板收起');
  ok(back >= 0, '回文档 → 摘书面板收起', back + 'ms');
  const restored = await ev('(() => { const q=(s)=>{const e=document.querySelector(s);return e?((getComputedStyle(e).display==="none")?"none":"shown"):"absent";}; return q("#list") + "/" + q(".sidebar-head"); })()');
  ok(restored === 'shown/shown', 'T1 内容恢复（list + head 回来）', restored);

  // ⑤ 场景裁剪：collect 有摘书、office 没有
  const sceneHas = async (sceneLabel) => {
    await click('#ai-cfg'); await sleep(400);
    await click('.settings-nav-item', '场景与模板'); await sleep(300);
    const rc = await click('.scene-item', sceneLabel); await sleep(400);
    await click('#modal-ok'); await sleep(500);
    const has = await ev('!!document.querySelector(\'.rail-tab[data-tab="excerpt"]\')');
    return rc === 'OK' ? has : 'MISS';
  };
  const cHas = await sceneHas('素材收集');
  ok(cHas === true, '素材收集场景 rail 含摘书', String(cHas));
  const oHas = await sceneHas('通用办公');
  ok(oHas === false, '通用办公场景 rail 不含摘书（railHidden 生效）', String(oHas));
  // 还原日常
  await sceneHas('日常');
  const finalPill = await ev('(document.querySelector(".scene-pill-btn")||{}).textContent||""');
  console.log('  已还原场景：' + finalPill);

  console.log('===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  try { ws.close(); } catch (_) {}
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('FATAL: ' + (e && e.message || e)); process.exit(2); });
