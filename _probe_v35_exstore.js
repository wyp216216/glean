/* _probe_v35_exstore.js —— V3.5 摘录片段批真机走查（隔离 profile，端口默认 9362）：
 *   ① 建库 + 建来源文档 + reload
 *   ② 通道层：excerptsCreate（带 sourceDocId/sourceAnchor）→ excerptsList 读回 + counts（total/week/linked）
 *   ③ 去重：同来源同内容再 create → exists:true
 *   ④ 文集：create → 摘录归入 → list 计数 → 删文集 → 摘录仍在且未归档（#20 红线真跑）
 *   ⑤ 批量：batch 打标签 → tagRename 合并 → 读回（#22/#23 真跑）
 *   ⑥ UI 层：切 excerpt 档 → .ex-store 段出现 + 统计行 + 卡片（来源/标签/时间）+ 标签 chips
 *      + 工具行（文集/整理/每日回顾）+ 整理模式批量条（AI 归纳钮在）
 */
'use strict';
const http = require('http');
const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9362);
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
  // 主进程通道调用统一走页面里的 window.api（invoke 真跑）
  async function api(expr) {
    const r = await ev('(async () => { try { const r = await (' + expr + '); return JSON.stringify(r); } catch (e) { return JSON.stringify({ ok: false, error: String(e && e.message) }); } })()');
    try { return JSON.parse(r); } catch (_) { return { ok: false, error: String(r).slice(0, 120) }; }
  }

  console.log('===== V3.5 摘录片段批真机走查 =====');
  await send('Page.enable');

  // ① 建库 + 来源文档
  const libRes = await api('window.api.addLibrary({ create: { name: "v35摘录探针库" } })');
  ok(libRes && String(libRes).indexOf('ERR') !== 0 && libRes.ok !== false, '① 建库', String(libRes).slice(0, 60));
  await sleep(600);
  const mk = await api('window.api.createEntry("", "来源文档A.md", "file").then(() => window.api.writeFile("来源文档A.md", "# 来源文档A\\n\\n正文段落。\\n"))');
  ok(mk && mk.ok !== false, '① 建来源文档');
  await send('Page.reload', { ignoreCache: true });
  await sleep(2800);

  // ② 摘录 CRUD + counts
  const c1 = await api('window.api.excerptsCreate({ content: "第一段金句内容", sourceDocId: "来源文档A.md", sourceAnchor: "10-20", tags: ["金句"] })');
  ok(c1 && c1.ok && c1.data && c1.data.id > 0 && c1.data.exists === false, '② create 摘录（带来源+锚点）', JSON.stringify(c1).slice(0, 80));
  const c2 = await api('window.api.excerptsCreate({ content: "第二条摘录，无来源" })');
  ok(c2 && c2.ok && c2.data && c2.data.id > 0, '② create 无来源摘录');
  const dup = await api('window.api.excerptsCreate({ content: "第一段金句内容", sourceDocId: "来源文档A.md" })');
  ok(dup && dup.ok && dup.data && dup.data.exists === true && dup.data.id === c1.data.id, '③ ★ 去重：同来源同内容 → exists:true 且 id 不变', JSON.stringify(dup).slice(0, 80));
  const l1 = await api('window.api.excerptsList({})');
  ok(l1 && l1.ok && l1.data && l1.data.items.length === 2, '② list 读回 2 条');
  ok(l1.data.counts.total === 2 && l1.data.counts.week === 2 && l1.data.counts.linked === 0,
    '② counts：total=2 / week=2 / linked=0（全量口径）', JSON.stringify(l1.data.counts));
  ok(l1.data.allTags.indexOf('金句') >= 0, '② 标签自动汇聚（#22）');

  // ④ 文集
  const col = await api('window.api.collectionsCreate({ name: "散文集" })');
  ok(col && col.ok && col.data && col.data.id > 0, '④ 文集新建');
  const upd = await api('window.api.excerptsUpdate({ id: ' + c1.data.id + ', collectionId: ' + col.data.id + ' })');
  ok(upd && upd.ok, '④ 摘录归入文集');
  const dupCol = await api('window.api.collectionsCreate({ name: "散文集" })');
  ok(dupCol && !dupCol.ok && dupCol.code === 409, '④ 同名文集 → 409 DUP');
  const l2 = await api('window.api.collectionsList({})');
  ok(l2 && l2.ok && l2.data.items.length === 1 && l2.data.items[0].count === 1 && l2.data.unfiled === 1,
    '④ 文集计数 + 未归档数', JSON.stringify(l2.data));
  const rmCol = await api('window.api.collectionsRemove({ id: ' + col.data.id + ' })');
  ok(rmCol && rmCol.ok, '④ 删文集');
  const l3 = await api('window.api.excerptsList({})');
  ok(l3 && l3.ok && l3.data.items.length === 2
    && l3.data.items.every((x) => x.collectionId == null),
    '④ ★ 删文集后摘录仍在且未归档（零丢失红线）');

  // ⑤ 批量 + 标签合并
  const bat = await api('window.api.excerptsBatch({ ids: [' + c1.data.id + ',' + c2.data.id + '], tagsAdd: ["待整理"] })');
  ok(bat && bat.ok && bat.data.n === 2, '⑤ 批量打标签 2 条');
  const l4 = await api('window.api.excerptsList({ tag: "待整理" })');
  ok(l4 && l4.ok && l4.data.items.length === 2, '⑤ 按标签筛选命中 2 条');
  const trn = await api('window.api.excerptsTagRename({ from: "待整理", to: "金句" })');
  ok(trn && trn.ok && trn.data.n === 2, '⑤ 标签重命名即合并（#22）');
  const l5 = await api('window.api.excerptsList({ tag: "金句" })');
  ok(l5 && l5.ok && l5.data.items.length === 2, '⑤ 合并后新标签命中 2 条');
  const lq = await api('window.api.excerptsList({ q: "金句内容" })');
  ok(lq && lq.ok && lq.data.items.length === 1, '⑤ 全文搜索 LIKE 命中 1 条（#24）');

  // ⑥ UI 层：切 excerpt 档（rail 标签 .rail-tab[data-tab=excerpt]）
  const clickRes = await ev('(function(){ const t=document.querySelector(".rail-tab[data-tab=\'excerpt\']"); if(t){t.click();return "OK";} return "MISS:" + [].slice.call(document.querySelectorAll(".rail-tab")).map(x=>x.dataset.tab).join(","); })()');
  await sleep(900);
  const hasStore = await ev('!!document.querySelector(".ex-store")');
  ok(hasStore, '⑥ 摘录段 .ex-store 出现在摘书工作台');
  const stat = await ev('(document.querySelector(".ex-store-stat")||{}).textContent||""');
  ok(/共 2 条/.test(stat) && /本周新增 2/.test(stat) && /关联记录 0/.test(stat),
    '⑥ 统计行：共 2 条 · 本周新增 2 · 关联记录 0（#24/#26）', stat);
  const cardN = await ev('document.querySelectorAll(".ex-card").length');
  ok(cardN === 2, '⑥ 摘录卡片 2 张（#21）');
  const cardMeta = await ev('(document.querySelector(".ex-card .ex-meta")||{}).textContent||""');
  ok(/来源文档A/.test(cardMeta) && /金句/.test(cardMeta) && /\d{4}-\d{2}-\d{2}/.test(cardMeta),
    '⑥ 卡片元信息：来源文档名 + 标签 + 时间', cardMeta);
  const chipN = await ev('document.querySelectorAll(".ex-tag-chip").length');
  ok(chipN >= 1, '⑥ 标签 chips 汇聚显示');
  const tools = await ev('(function(){ const t=document.querySelector(".ex-store-tools"); if(!t) return ""; return [].slice.call(t.querySelectorAll("button")).map(b=>b.textContent).join("|"); })()');
  ok(/文集…/.test(tools) && /整理/.test(tools) && /每日回顾/.test(tools),
    '⑥ 工具行：文集 / 整理 / 每日回顾（#20/#23/#28）', tools);
  // 整理模式 → 批量条含 AI 归纳（#23/#27）
  await ev('(function(){ const b=[].slice.call(document.querySelectorAll(".ex-store-tools button")).find(x=>x.textContent==="整理"); if(b)b.click(); return "OK"; })()');
  await sleep(400);
  const tidyVisible = await ev('(function(){ const b=document.querySelector(".ex-tidy-bar"); return b && !b.classList.contains("hidden"); })()');
  ok(!!tidyVisible, '⑥ 整理模式批量条出现');
  const tidyBtns = await ev('(function(){ const b=document.querySelector(".ex-tidy-bar"); if(!b) return ""; return [].slice.call(b.querySelectorAll("button")).map(x=>x.textContent).join("|"); })()');
  ok(/打标签…/.test(tidyBtns) && /移入文集…/.test(tidyBtns) && /AI 归纳/.test(tidyBtns) && /删除/.test(tidyBtns),
    '⑥ 批量条四动作齐（#23 打标签/移文集/删除 + #27 AI 归纳）', tidyBtns);
  // 划词入口（#19）：编辑态打开文档 + 右键菜单组判据（无选区不出现 → 菜单组仅选区时注入；此处验证菜单能渲染摘抄组的前提链路）
  const hasEntry = await ev('typeof window.api.excerptsCreate === "function"');
  ok(hasEntry, '⑥ 划词链路通道就位（excerptsCreate 经 preload 暴露）');

  console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
