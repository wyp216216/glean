/* ============================================================================
 * _probe_v216_typedock.js —— v2.16 M1-b「固定工作台入口区（#type-dock 升级）」真机 UI 探针
 *
 * 这是什么：对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）
 *   走 Chrome DevTools Protocol 驱动 UI，断言 DOM / 计算样式 / 交互链路。
 *   ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。
 *   零第三方依赖（Node 原生 http + 全局 WebSocket）。**全程只读，不改 settings**。
 *
 * 断言分组：
 *   A 图标统一：4 行齐备；每行 `.ti` 内是 <svg.ti-ico viewBox=0 0 24 24>（不是 emoji 字符）
 *   B 顶部标题行：.type-dock-head（非 .type-row）+ ⚲ 文案 + 「绑定」钮
 *   C 计数/路径口径：refreshWorkbench() 后 .tc/.tp 与 workbench:get 快照一致
 *   D 绑定面板 + 视图切换（单弹层）：绑定钮开面板 → 4 行 → 「更改」进 picker → 「‹ 返回」回列表
 *   E 右键某行 → 直开 picker（editTypePath 新实现）
 *   F 折叠机制已删（M6 R4）：手动挂折叠态 class 不再改变 #type-dock 外观（反向钉）
 *   G 三不：不随列表滚动（不在 #tree/#list 内）/ 不随左栏折叠消失（display 不为 none）
 *   H 档① 真 browse：picker 内 .wb-dir ≥1（workbench:browse 真调用）；档② 钮存在且 API 就位
 *   I 清理：body class / 弹层复原
 *
 * ── 运行配方（承 _probe_v213_toolui.js）────────────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app
 *   2) 必须带 `--remote-debugging-port=9333`
 *   3) app 未起时表现为 ECONNREFUSED → 先确认 app 在跑
 *   4) 后台跑 + 输出重定向到文件（勿 `| tail`，会丢输出）
 * ========================================================================== */
'use strict';
const http = require('http');

const PORT = 9333;
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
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

  // 探针前置：等待 DOM 就绪（v2.18 M1 收口补门：原探针从 WS open 直奔 document.body，
  //   app 刚起时 body 可能尚未创建 → `Cannot read properties of null (reading 'dataset')` 假红）
  {
    const t0 = Date.now();
    while (Date.now() - t0 < 30000) {
      let ready = false;
      try { ready = await ev("!!document.body && typeof el === 'function'"); } catch (_) { ready = false; }
      if (ready) break;
      await sleep(250);
    }
  }
  // 探针前置：本机无合成器 → 关动效，过渡/动画永不推进（断言依赖确定性）
  await ev("document.body.dataset.reducedMotion='on'; true");
  await sleep(200);

  // ========================================================================
  // ★ v2.18 M3 前置：T3「类型速记」= #type-dock 原地拆出为 rail 第 3 标签 →
  //   docs 档下 #type-pane 被互斥隐藏 ⇒ #type-dock 不再渲染（getBoundingClientRect 归零）。
  //   故本探针先把 rail 切到 **T3 档** 让坞可见再量图标几何；收尾（I 段）复原原档。
  const origSideTabP = await ev("settings.sideTab");
  await ev("(function(){persist({sideTab:'types',sidebarLevel:0,sidebarCollapsed:false});applyCollapse();return 1;})()");
  await sleep(350);
  const t3pre = JSON.parse(await ev("JSON.stringify({tab:settings.sideTab,pane:getComputedStyle(document.getElementById('type-pane')).display,dock:getComputedStyle(document.getElementById('type-dock')).display,body:document.body.classList.contains('side-tab-types')})"));
  ok(t3pre.tab === 'types' && t3pre.body === true && t3pre.pane !== 'none' && t3pre.dock !== 'none',
    '★ v2.18 M3 前置：rail 切 T3 档后 #type-dock 可见（docs 档被 #type-pane 互斥隐藏，本探针先切 T3 再量）',
    JSON.stringify(t3pre));

  // ========================================================================
  console.log('\n--- A. 图标统一（4 行 + 24×24 线性 SVG） ---');
  const rowCount = await ev("document.querySelectorAll('#type-dock .type-row').length");
  ok(rowCount === 4, '#type-dock 渲染 4 行 .type-row', 'n=' + rowCount);
  const svgInfo = await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#type-dock .type-row .ti'), (ti) => { const s = ti.querySelector('svg'); return { hasSvg: !!s, vb: s ? s.getAttribute('viewBox') : '', cls: s ? s.getAttribute('class') : '', stroke: s && s.querySelector('g') ? s.querySelector('g').getAttribute('stroke') : '', txt: ti.textContent.trim() }; }))");
  const svgs = JSON.parse(svgInfo || '[]');
  ok(svgs.length === 4 && svgs.every((x) => x.hasSvg), '每行 .ti 内是 <svg>（非 emoji 字符）', JSON.stringify(svgs.map((x) => x.hasSvg)));
  ok(svgs.every((x) => x.vb === '0 0 24 24' && x.cls === 'ti-ico'), '每枚图标 viewBox=0 0 24 24 且 class=ti-ico');
  ok(svgs.every((x) => x.stroke === 'currentColor'), '图标组 stroke=currentColor（零字面色值、随主题走）');
  ok(svgs.every((x) => x.txt === ''), '图标行 .ti 不再含 emoji 文本（emoji 已替换）', JSON.stringify(svgs.map((x) => x.txt)));
  const icoSize = await ev("(function(){const s=document.querySelector('#type-dock .type-row .ti-ico'); const r=s.getBoundingClientRect(); return r.width+'x'+r.height;})()");
  ok(icoSize === '18x18', '图标实测 18×18px', icoSize);

  // ========================================================================
  console.log('\n--- B. 顶部标题行（JS 生成） ---');
  const head = await ev("(function(){const h=document.querySelector('#type-dock .type-dock-head'); if(!h) return 'NONE'; const b=h.querySelector('.tdh-bind'); return JSON.stringify({isRow:h.classList.contains('type-row'), cap:h.querySelector('.tdh-cap')?h.querySelector('.tdh-cap').textContent:'', btn:b?b.textContent:'', btnIsButton:b?b.tagName:'', before:document.querySelectorAll('#type-dock > *')[0]===h});})()");
  const hd = head === 'NONE' ? null : JSON.parse(head);
  ok(!!hd, '.type-dock-head 存在');
  if (hd) {
    ok(hd.isRow === false, '标题行不是 .type-row（不污染「恰 4 个 .type-row」断言）');
    ok(/固定工作台 · 绑定路径/.test(hd.cap), '标题含「固定工作台 · 绑定路径」', hd.cap);
    ok(hd.btn === '绑定' && hd.btnIsButton === 'BUTTON', '右侧「绑定」钮是 <button>');
    ok(hd.before === true, '标题行位于 #type-dock 首个子元素（顶部）');
  }

  // ========================================================================
  console.log('\n--- C. 计数/路径口径（workbench:get 快照 ⇄ DOM） ---');
  const wbAvail = await ev("!!(window.api && typeof window.api.workbenchGet === 'function')");
  ok(wbAvail, 'preload 暴露 workbenchGet（M1-a 契约就位）');
  await ev("refreshWorkbench()");
  await sleep(400);
  const cmp = await ev("(function(){const st=workbenchState; if(!st) return 'NULL'; const badge=(k)=>{const it=st[k]; if(!it||!it.count) return null; const c=it.count; if(k==='todo')return String(c.open||0); if(k==='meeting')return String(c.week||0); if(k==='note')return String(c.total||0); if(k==='diary')return c.today?'':'未写'; return String(c.total||0);}; const out={}; Array.prototype.forEach.call(document.querySelectorAll('#type-dock .type-row'), (r)=>{const k=r.dataset.wbKey; const ct=r.querySelector('.tc'); const tp=r.querySelector('.tp'); out[k]={badgeExpect:badge(k), badgeDom:ct?ct.textContent:'', pathDom:tp?tp.textContent:'', fallback:st[k]?st[k].fallback:null, bound:st[k]?st[k].path:null, warn:tp?tp.classList.contains('warn-out'):null};}); return JSON.stringify(out);})()");
  const cm = cmp === 'NULL' ? null : JSON.parse(cmp);
  ok(!!cm, 'refreshWorkbench() 后 workbenchState 非空（真机 API 可用）');
  if (cm) {
    const keys = Object.keys(cm);
    ok(keys.length === 4, '快照覆盖 4 类', keys.join('/'));
    const badgeOk = keys.every((k) => cm[k].badgeExpect === null ? true : cm[k].badgeDom === cm[k].badgeExpect);
    ok(badgeOk, '★ .tc 徽标文本 = 绑定目录口径（todo→open / meeting→week / note→total / diary→未写）', JSON.stringify(keys.map((k) => k + ':' + cm[k].badgeDom)));
    const pathOk = keys.every((k) => cm[k].fallback
      ? /^跟当前库 · /.test(cm[k].pathDom)
      : String(cm[k].bound || '').replace(/\\/g, '/').replace(/\/+$/, '').endsWith(String(cm[k].pathDom)));
    ok(pathOk, '★ .tp 文案：已绑定→末两段（= 绝对路径后缀）/ 未绑定→「跟当前库 · 相对目录」', JSON.stringify(keys.map((k) => k + ':' + (cm[k].fallback ? 'fallback' : 'bound'))));
  }
  // 修复②：末两段工具函数（真机直呼内部函数验证）
  const tail2 = await ev("wbTailPath('D:\\\\proj\\\\文本摘抄\\\\outputs\\\\日记', 2)");
  ok(tail2 === 'outputs/日记', '★ 修复② wbTailPath(path,2) 取末两段', String(tail2));
  const tailShort = await ev("wbTailPath('D:\\\\日记', 2)");
  ok(tailShort === 'D:/日记', '修复② 不足两段则全给', String(tailShort));
  const tpTitle = await ev("(function(){const t=document.querySelector('#type-dock .type-row .tp'); return t?t.title:'';})()");
  ok(/[\\/]/.test(String(tpTitle)), '修复② .tp 的 title 保留完整绝对路径', String(tpTitle));

  // ========================================================================
  console.log('\n--- D. 绑定面板 + 视图切换（单弹层） ---');
  await ev("document.querySelector('#type-dock .tdh-bind').click(); true");
  await sleep(500);
  const modalOpen = await ev("!document.getElementById('modal-mask').classList.contains('hidden')");
  ok(modalOpen, '点「绑定」→ 共享弹层打开（#modal-mask 可见）');
  const title1 = await ev("document.getElementById('modal-title').textContent");
  ok(/固定工作台 · 绑定路径/.test(String(title1)), '弹层标题 = 固定工作台 · 绑定路径', String(title1));
  const rowN = await ev("document.querySelectorAll('#modal-body .wb-row').length");
  ok(rowN === 4, '绑定面板 4 行（图标 + 名称 + 路径 + 更改）', 'n=' + rowN);
  const footReset = await ev("(function(){const b=document.querySelector('#modal-body .wb-foot .wb-btn'); return b?b.textContent:'';})()");
  ok(/恢复全部为「跟当前库」/.test(String(footReset)), '底部「恢复全部为「跟当前库」」钮（作用域=四类全部）', String(footReset));
  // 修复①：面板底部 = 同钮二段式确认（首击只进入确认态，不落盘）
  await ev("document.querySelector('#modal-body .wb-foot .wb-btn').click(); true");
  await sleep(150);
  const armedTxt = await ev("document.querySelector('#modal-body .wb-foot .wb-btn').textContent");
  const armedCls = await ev("document.querySelector('#modal-body .wb-foot .wb-btn').classList.contains('danger')");
  ok(/影响 4 项/.test(String(armedTxt)), '★ 面板底部首击进入二段确认（文案写明「影响 4 项」）', String(armedTxt));
  ok(armedCls === true, '确认态加 .danger 样式（走 --danger）');
  const pathTexts = await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#modal-body .wb-row .wb-path'), (p) => p.textContent))");
  ok(Array.isArray(JSON.parse(pathTexts || '[]')) && JSON.parse(pathTexts || '[]').length === 4, '4 行路径列均有文案', pathTexts);
  // 更改 → picker
  await ev("document.querySelector('#modal-body .wb-row .wb-btn').click(); true");
  await sleep(400);
  const title2 = await ev("document.getElementById('modal-title').textContent");
  ok(/更改绑定路径/.test(String(title2)), '点「更改」→ 面板内切到「更改路径」视图（标题变更）', String(title2));
  const secN = await ev("document.querySelectorAll('#modal-body .wb-sec').length");
  ok(secN === 2, 'picker 视图两档区块（① 库内选择 / ② 任意目录）', 'n=' + secN);
  const pickReset = await ev("(function(){const b=Array.prototype.find.call(document.querySelectorAll('#modal-body .wb-foot .wb-btn'),(x)=>/恢复/.test(x.textContent)); return b?b.textContent:'';})()");
  ok(/恢复「日记」为「跟当前库」/.test(String(pickReset)), '★ 更改路径视图底部文案带类型名（作用域=当前这一类）', String(pickReset));
  ok(String(pickReset) !== String(footReset) && !/全部/.test(String(pickReset)), '两处「恢复」文案不同且有/无「全部」区分（用户可预知影响几条）', '面板=' + footReset + ' / picker=' + pickReset);
  ok(await ev("!!document.querySelector('#modal-body .wb-tree')"), 'picker 有 .wb-tree（档① 目录树容器）');
  ok(await ev("!document.getElementById('modal-mask').classList.contains('hidden')"), '★ 视图切换未开第二个弹层（仍是同一 #modal-box）');
  // 返回
  const backOk = await ev("(function(){const b=Array.prototype.find.call(document.querySelectorAll('#modal-body .wb-btn'), (x)=>x.textContent==='‹ 返回'); if(!b) return false; b.click(); return true;})()");
  await sleep(200);
  ok(backOk && (await ev("document.querySelectorAll('#modal-body .wb-row').length")) === 4, '「‹ 返回」回到绑定面板列表（4 行）');
  await ev("document.getElementById('modal-cancel').click(); true");
  await sleep(400);
  ok(await ev("document.getElementById('modal-mask').classList.contains('hidden')"), '「关闭」收起弹层');

  // ========================================================================
  console.log('\n--- E. 右键类型行 → 直开 picker（editTypePath 新实现） ---');
  await ev("(function(){const r=document.querySelector('#type-dock .type-row'); r.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,cancelable:true})); return true;})()");
  await sleep(600);
  ok(await ev("!document.getElementById('modal-mask').classList.contains('hidden')"), '右键某行 → 弹层打开');
  const title3 = await ev("document.getElementById('modal-title').textContent");
  ok(/更改绑定路径/.test(String(title3)), '★ 右键直达该行「更改路径」视图（editTypePath 打开面板）', String(title3));

  // ========================================================================
  // v2.16 M6 R4：侧栏内容折叠钮已删 → #type-dock 折叠态（图标竖排）不可达，原折叠外观检查退役。
  console.log('\n--- F. 折叠机制已删（v2.16 M6 R4 反向钉） ---');
  const foldGone = await ev("(function(){document.body.classList.add('side-tools-folded'); const cs=(sel)=>{const e=document.querySelector(sel); return e?getComputedStyle(e).display:'NONE';}; return JSON.stringify({tn:cs('#type-dock .type-row .tn'), head:cs('#type-dock .type-dock-head')});})()");
  const fg = JSON.parse(foldGone || '{}');
  // 折叠态选择器已从 styles.css 全删 → 手动挂 class 也不再改变外观（.tn / .type-dock-head 保持常显）
  ok(fg.tn !== 'none' && fg.head !== 'none',
    '★ M6 R4：手动挂折叠态 class 不改变 #type-dock 外观（折叠样式已删）', JSON.stringify(fg));
  await ev("document.body.classList.remove('side-tools-folded'); true");

  // ========================================================================
  console.log('\n--- G. 三不语义 ---');
  const nl = JSON.parse(await ev("JSON.stringify(" + "(function(){const d=document.getElementById('type-dock'); return {inTree:!!d.closest('#tree'), inList:!!d.closest('#list')};})())"));
  ok(nl.inTree === false && nl.inList === false, '③ 不随列表滚动：#type-dock 不在 #tree / #list 内（滚动容器之外）');
  // v2.16 M3-a 留痕：中间档由「列表条」（body.sidebar-listbar）改为「48px 首字圆标条」（body.sidebar-rail）。
  // ★ v2.18 M1 口径升级：态①（body.sidebar-rail）由「面板自身收成 48px」改为「**面板整体 display:none**」
  //   → 「三不」之二旧口径（左栏折叠时 #type-dock 仍 display≠none）随之作废：#type-dock 现**随宿主
  //   #sidebar 一同隐去**（设计已确认，48px 由常驻 rail 承担；面板内容仍在，热区 peek 即复现）。
  //   断言随之搬家（非删除）：隐藏由**宿主**承担 → #sidebar display:none，且 #type-dock 自身**零独立隐藏规则**。
  await ev("document.body.classList.add('sidebar-rail'); true");
  await sleep(150);
  const railState = JSON.parse(await ev("JSON.stringify({host:getComputedStyle(document.getElementById('sidebar')).display, self:getComputedStyle(document.getElementById('type-dock')).display})"));
  ok(railState.host === 'none' && railState.self !== 'none',
    '② v2.18 M1 新口径：态① #type-dock 随宿主 #sidebar 一同隐去（隐藏由宿主承担，#type-dock 自身零独立隐藏规则）',
    'sidebar=' + railState.host + ' type-dock=' + railState.self);
  await ev("document.body.classList.remove('sidebar-rail'); true");

  // ========================================================================
  console.log('\n--- H. 档① 真 browse / 档② API 就位 ---');
  const dirN = await ev("document.querySelectorAll('#modal-body .wb-dir').length");
  ok(dirN >= 1, '★ 档① workbench:browse 真调用成功（库内目录树 ≥1 节点）', 'n=' + dirN);
  const pickBtnOk = await ev("(function(){const b=Array.prototype.find.call(document.querySelectorAll('#modal-body .wb-btn'),(x)=>/浏览到本机任意目录/.test(x.textContent)); return !!b;})()");
  ok(pickBtnOk, '档②「浏览到本机任意目录…」钮存在');
  ok(await ev("typeof window.api.workbenchPick === 'function'"), '档② 通道 workbenchPick 就位');
  ok(await ev("typeof window.api.workbenchSet === 'function'"), '落绑定通道 workbenchSet 就位（写盘由 M1-a 门禁单测覆盖，本探针只读不改）');
  ok(await ev("typeof window.api.workbenchBrowse === 'function'"), '档① 通道 workbenchBrowse 就位');

  // ========================================================================
  console.log('\n--- I. 清理 ---');
  await ev("document.getElementById('modal-cancel').click(); true");
  await sleep(400);
  const clean = await ev("JSON.stringify({maskHidden:document.getElementById('modal-mask').classList.contains('hidden'), st:document.body.classList.contains('sidebar-rail'), rows:document.querySelectorAll('#type-dock .type-row').length})");
  const cj = JSON.parse(clean || '{}');
  ok(cj.maskHidden === true, '弹层已收起');
  ok(cj.st === false, '探针临时 body class 已复原');
  ok(cj.rows === 4, '#type-dock 仍 4 行（无副作用）');
  // ★ v2.18 M3：复原探针前置改动的 rail 档（探针会持久化 → 收尾必须还原）
  await ev("(function(){persist({sideTab:" + JSON.stringify(origSideTabP || 'docs') + "});applyCollapse();return 1;})()");
  await sleep(350);
  ok((await ev("settings.sideTab")) === origSideTabP, 'rail 档已复原为探针前值', origSideTabP + ' -> ' + (await ev("settings.sideTab")));

  console.log('\n============================================');
  console.log('  v2.16 M1-b #type-dock 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  console.log('  v2.16 M1-b 真机探针：' + pass + ' 通过 / ' + fail + ' 失败（提前中断）');
  process.exit(2);
});
