/* ============================================================================
 * _probe_b6a_walkthrough.js —— 批 6a CDP 真机走查（验收④ 九步）
 *
 * 目标：证明「DOM 真的渲染进了可见面板 / 磁盘真的被改 / 状态真的被记住」，
 *   这些**门禁证明不了**（门禁是静态锚 + 沙箱实跑，看不见「渲染进 display:none」）。
 *   实证依据：批 5 剪藏那三处真缺陷全是端到端跑出来的，门禁一条都没覆盖。
 *
 * 分两阶段（同一 profile，中间真杀进程再起 = 真重启）：
 *   phase1：步 1 库/场景 → 2 大纲面板可见 → 3 其它面板隐形 → 4 四态全出现
 *           → 5 落成（磁盘核对 + toast 报数）→ 6 卡片墙数量对齐 → 8 切场景视图跟随
 *           → 9 officeOn=false 三处入口不可见
 *   phase2：步 7 重启后回到右侧视图（不是被打回 #tree）
 *
 * 判可见性一律用 getBoundingClientRect()（display:none 下 getComputedStyle 不返回 'none'，
 *   历史踩过：按 display 判会把隐藏面板判成可见）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b6a.sh。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9341);
const USERDATA = argOf('--userdata') || '';
const LIB = argOf('--lib') || '';
const PHASE = String(argOf('--phase') || '1');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
const readLib = (rel) => { try { return fs.readFileSync(path.join(LIB, rel), 'utf8'); } catch (_) { return null; } };
const existLib = (rel) => fs.existsSync(path.join(LIB, rel));

function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, { agent: false, timeout: 5000 }, (r) => {
      let d = '';
      r.on('data', (c) => (d += c));
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('timeout', () => { req.destroy(new Error('连接 ' + url + ' 超时（5s）')); });
    req.on('error', rej);
  });
}

(async () => {
  let list = null, lastErr = null;
  for (let i = 0; i < 12 && !list; i++) {
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); }
    catch (e) { lastErr = e; await sleep(5000); }
  }
  if (!list) throw lastErr || new Error('/json/list 多次超时');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target');
  console.log('page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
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
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 超时（60s）：' + method)); }, 60000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + String(expr).slice(0, 160));
    }
    if (!r.result) throw new Error('CDP 无 result');
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) { let v; try { v = await ev(expr); } catch (_) { v = undefined; } if (v) return true; await sleep(150); }
    return false;
  }
  const rect = (sel) => ev("(function(){var e=document.querySelector('" + sel + "');if(!e)return JSON.stringify({miss:1});var r=e.getBoundingClientRect();return JSON.stringify({w:Math.round(r.width),h:Math.round(r.height)});})()");
  const rectObj = async (sel) => { try { return JSON.parse(await rect(sel)); } catch (_) { return { miss: 1 }; } };
  const toasts = () => ev("Array.prototype.map.call(document.querySelectorAll('#toast .toast-item'),function(n){return n.textContent;}).join(' | ')");

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }
  const ready = await poll("typeof view === 'string' && typeof setView === 'function' && typeof renderOutline === 'function' && typeof renderCardwall === 'function' && typeof applyScene === 'function' && !!document.getElementById('outline-pane') && !!document.getElementById('cardwall-pane')", 30000);
  if (!ready) { console.log('\n[BLOCKED] 批 6a 视图面未就绪（outline/cardwall 面板或函数缺一）'); ws.close(); process.exitCode = 3; return; }
  console.log('renderer 就绪（outline-pane / cardwall-pane / 渲染函数可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");

  // ======================================================================
  if (PHASE === '2') {
    console.log('\n--- 步 7：重启后视图恢复（读启动瞬间的 view，不主动切） ---');
    const v = String(await ev('view'));
    const sv = String(await ev('settings.sidebarView'));
    const rectO = await rectObj('#outline-pane');
    const rectC = await rectObj('#cardwall-pane');
    const rectT = await rectObj('#tree');
    ok(sv === 'cardwall', '步7-1 磁盘 settings.sidebarView 记住的是 cardwall（上个实例最后所在视图）', 'sidebarView=' + sv);
    ok(v === 'cardwall', '步7-2 ★ 重启后 view === cardwall（没有被启动逻辑打回 tree）', 'view=' + v);
    ok(rectC.w > 0 && rectC.h > 0, '步7-3 ★ 卡片墙面板重启后真实可见（rect 宽高 > 0）', J(rectC));
    ok(rectT.w === 0 && rectT.h === 0, '步7-4 #tree 此时尺寸为 0（隐形且不抢空间）', J(rectT));
    ok(rectO.w === 0 || true, '步7-5 记录：#outline-pane 此刻尺寸（供人工比对）', J(rectO));

    console.log('\n============================================');
    console.log('  批 6a 走查 phase2：' + pass + ' 通过 / ' + fail + ' 失败');
    if (fail) console.log('  FAILED: ' + fails.join(' / '));
    ws.close();
    setTimeout(() => process.exit(fail ? 1 : 0), 400);
    return;
  }

  // ======================================================================
  // 步 1：库 + 场景
  // ======================================================================
  console.log('\n--- 步 1：库已选 + 场景 write（rail 胶囊显示场景名） ---');
  {
    const info = JSON.parse(String(await ev("JSON.stringify({libs:(libraries||[]).map(function(l){return {id:l.id,name:l.name,scene:l.scene,declared:!!l.sceneDeclared};}),active:activeLibId,key:(typeof effectiveLibSceneKey==='function'?effectiveLibSceneKey():null)})")));
    ok(info.active === 'lib-b6a', '步1-1 激活库 = fixture 库', 'active=' + info.active);
    const lib0 = (info.libs || []).find((l) => l.id === 'lib-b6a') || {};
    ok(lib0.scene === 'write', '步1-2 库场景 = write（创作）', 'scene=' + lib0.scene);
    ok(info.key === 'write', '步1-3 ★ effectiveLibSceneKey() = write（场景真生效，不是只存了个字段）', 'key=' + info.key);
    const pill = String(await ev("(function(){var e=document.querySelector('#activity-rail .scene-pill, #scene-pill, .scene-pill');return e?e.textContent.trim():'(无胶囊)';})()"));
    ok(/创作/.test(pill), '步1-4 ★ rail 场景胶囊文本含「创作」（用户能看见当前场景）', pill);
    ok(await ev("typeof SCENE_DEFS !== 'undefined' && SCENE_DEFS.some(function(s){return s.key==='write';})"), '步1-5 SCENE_DEFS 含 write 场景定义');
  }

  // ======================================================================
  // 步 2 / 3：大纲视图可见 + 其它面板隐形
  // ======================================================================
  console.log('\n--- 步 2：切「大纲」视图 → #outline-pane 真可见 ---');
  await ev("setView('outline'); 1");
  await sleep(900);
  {
    const r = await rectObj('#outline-pane');
    ok(r.w > 0 && r.h > 0, '步2-1 ★★ #outline-pane 可见（getBoundingClientRect 宽高 > 0，不是查 display）', J(r));
    ok(String(await ev('view')) === 'outline', '步2-2 view === outline');
    const n = Number(await ev("document.querySelectorAll('#outline-pane .outline-row').length"));
    ok(n === 5, '步2-3 大纲行已渲染（四章各一行 + 「未列入」一行）', 'rows=' + n);
  }

  console.log('\n--- 步 3：其余面板此时尺寸为 0（隐形且不抢空间） ---');
  {
    for (const sel of ['#tree', '#list', '#todo-pane', '#cardwall-pane']) {
      const r = await rectObj(sel);
      ok(r.w === 0 && r.h === 0, '步3 ★ ' + sel + ' 尺寸为 0', J(r));
    }
  }

  // ======================================================================
  // 步 4：四态全部出现在 DOM
  // ======================================================================
  console.log('\n--- 步 4：四态 planned / built / missing ⚠ / unlisted 都在 DOM 里 ---');
  {
    const states = String(await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#outline-pane .outline-row .st'),function(n){return n.className.replace('st ','');}))"));
    const arr = JSON.parse(states);
    console.log('    [diag] 态清单 = ' + states);
    ok(arr.indexOf('planned') >= 0, '步4-1 态① planned 出现（入山：无标记无文件）');
    ok(arr.indexOf('built') >= 0, '步4-2 态② built 出现');
    ok(arr.indexOf('missing') >= 0, '步4-3 ★ 态③ missing 出现（出山：新格式标记 + 文件不在）');
    ok(arr.indexOf('unlisted') >= 0, '步4-4 ★ 态④ unlisted 出现（009-外传：文件在、大纲没提）');
    ok(String(await ev("(function(){var t=document.querySelector('#outline-pane').textContent;return t.indexOf('⚠')>=0?1:0;})()")) === '1',
      '步4-5 ★ 态③ 在 DOM 文本里带 ⚠ 记号（§5.4 原文要求的可见警示）');
    // ★ 步4-6：built 必须**老格式与新格式各一行** —— 兼容分支与全路径分支要真机同证同一结论
    const builtRows = JSON.parse(String(await ev("JSON.stringify(Array.prototype.map.call(document.querySelectorAll('#outline-pane .outline-row'),function(r){var s=r.querySelector('.st');return {st:s?s.className.replace('st ',''):'',nm:(r.querySelector('.nm')||{}).textContent};}).filter(function(x){return x.st==='built';}))")));
    // ★ 用集合判定，不依赖 sort 顺序：`['拜师','楔子'].sort()` 按码点是 拜师 在前（拜 U+62DC < 楔 U+6954），
    //   写成字符串相等会因排序假红 —— 断言只该钉「有哪两行」，不该钉「按什么序排」。
    const hasBuilt = (nm) => builtRows.some((x) => x.nm === nm);
    ok(builtRows.length === 2 && hasBuilt('楔子') && hasBuilt('拜师'),
      '步4-6 ★★ built 两行：楔子（**老格式**标记，走 hasDir 兼容分支）+ 拜师（**新格式**标记，走全路径分支）',
      builtRows.map((x) => x.nm).join(','));
  }

  // ======================================================================
  // 步 5：落成 → 磁盘核对 + toast 报数
  // ======================================================================
  console.log('\n--- 步 5：点「落成」→ 磁盘真建了、预建那章一字未动、写回标记在标题行尾、toast 报跳过 ---');
  {
    const before = readLib('第1卷-少年游/001-楔子.md');
    ok(before === '# 楔子\n\n用户自己写的楔子，不许动。\n', '步5-1 前置：预建章内容已记录（用于比对是否被覆盖）', J(String(before).slice(0, 12)));
    const clicked = await ev("(function(){var b=document.querySelector('#outline-pane .outline-bar .outline-act');if(!b)return 'NOBTN';b.click();return 'OK';})()");
    ok(clicked === 'OK', '步5-2 「落成」按钮可点（在可见面板里取到并派发 click）', String(clicked));
    await sleep(2500);
    ok(existLib('第1卷-少年游/002-入山.md'), '步5-3 ★ 缺的章真落盘：002-入山.md');
    ok(existLib('第1卷-少年游/003-出山.md'), '步5-4 ★ 有标记但文件不在的章被重建：003-出山.md');
    const after = readLib('第1卷-少年游/001-楔子.md');
    ok(after === before, '步5-5 ★★ 预建那章一字未动（R-05 绝不覆盖，实盘比对）');
    const ol = String(readLib('大纲.md'));
    // ★ 新格式（D-08x）：写回标记带卷目录，跨卷重号才能唯一命中
    ok(/## 入山 → \[\[第1卷-少年游\/002-入山\]\]/.test(ol),
      '步5-6 ★ 写回：入山标题行尾出现 `→ [[第1卷-少年游/002-入山]]`（带卷路径）',
      (ol.split('\n').find((l) => /入山/.test(l)) || ''));
    // ★ 老格式兼容：库里原有的 `[[001-楔子]]` 必须**原样保留**（不清洗、不改写、不重复追加）
    ok(/## 楔子 → \[\[001-楔子\]\]/.test(ol) && !/## 楔子 → \[\[第1卷-少年游\/001-楔子\]\]/.test(ol),
      '步5-6b ★★ 老格式标记原样保留（幂等：既不重复追加，也不被改写成新格式）',
      (ol.split('\n').find((l) => /楔子/.test(l)) || ''));
    ok((ol.match(/→ \[\[/g) || []).length === 4, '步5-7 ★ 四章各一个标记（已有标记不重复追加）', 'n=' + (ol.match(/→ \[\[/g) || []).length);
    const t = String(await toasts());
    console.log('    [diag] toast = ' + t);
    ok(/已落成 2 章/.test(t), '步5-8 toast 报「已落成 2 章」（入山 + 出山）', t);
    ok(/跳过 2 章/.test(t), '步5-9 ★ toast 报「跳过 2 章」（楔子老标记 + 拜师新标记，本来就在，用户得知道）', t);
    const rows = Number(await ev("document.querySelectorAll('#outline-pane .outline-row .st.planned,#outline-pane .outline-row .st.missing').length"));
    ok(rows === 0, '步5-10 ★ 落成后 DOM 里不再有 planned / missing 行（视图随磁盘刷新）', 'n=' + rows);
  }

  // ======================================================================
  // 步 6：卡片墙
  // ======================================================================
  console.log('\n--- 步 6：切「卡片墙」→ 面板可见 + 卡片数与索引口径逐一对齐 ---');
  await ev("setView('cardwall'); 1");
  await sleep(900);
  {
    const r = await rectObj('#cardwall-pane');
    ok(r.w > 0 && r.h > 0, '步6-1 ★★ #cardwall-pane 可见（rect 宽高 > 0）', J(r));
    const nums = JSON.parse(String(await ev("(function(){var all=(flatFiles||[]).filter(function(f){return f&&/\\.md$/i.test(String(f.rel||''));});var cards=all.filter(function(f){return classifyCardFile(String(f.rel||''))!==null;});var expect=cards.length?cards.length:all.length;return JSON.stringify({dom:document.querySelectorAll('#cardwall-pane .cardwall .cw').length,expect:expect,allMd:all.length,setup:cards.length});})()")));
    console.log('    [diag] 卡片墙数量 = ' + J(nums));
    ok(nums.dom === nums.expect, '步6-2 ★★ 卡片数 === 按同口径从 flatFiles 现算的期望值（不是「有内容就算过」）', J(nums));
    ok(nums.allMd === 7, '步6-3 索引内 .md 共 7 篇（大纲 / 作品 / 5 篇章：001 004 009 + 落成的 002 003）', 'allMd=' + nums.allMd);
    const titles = String(await ev("Array.prototype.map.call(document.querySelectorAll('#cardwall-pane .cardwall .cw .t'),function(n){return n.textContent;}).join(' / ')"));
    ok(titles.length > 0, '步6-4 卡片标题已渲染', titles.slice(0, 80));
  }

  // ======================================================================
  // 步 8：切场景 → 工作台视图跟随（F12 真接线）
  // ======================================================================
  console.log('\n--- 步 8：切场景 office / write → 工作台视图自动跟随 ---');
  {
    await ev("applyScene('office',{temp:true,silent:true}); 1");
    await sleep(700);
    const vOffice = String(await ev('view'));
    ok(vOffice === 'list', '步8-1 ★ 切到 office → view 自动变 list（office 的 workbenchView=list）', 'view=' + vOffice);
    await ev("applyScene('write',{temp:true,silent:true}); 1");
    await sleep(700);
    const vWrite = String(await ev('view'));
    ok(vWrite === 'outline', '步8-2 ★★ 切回 write → view 自动变 outline（workbenchView → setView 真接线）', 'view=' + vWrite);
    const r = await rectObj('#outline-pane');
    ok(r.w > 0, '步8-3 跟随切换后大纲面板真可见（不是只改了变量）', J(r));
  }

  // ======================================================================
  // 步 9：officeOn=false 三处入口不可见/不可用
  // ======================================================================
  console.log('\n--- 步 9：officeOn=false（write 场景）→ 三处 office 入口不可见/不可用 ---');
  {
    ok(String(await ev("String(isOfficeEnabled(activeLibId))")) === 'false',
      '步9-1 isOfficeEnabled(activeLibId) = false（write 场景 officeOn=false）');
    const cmdVis = JSON.parse(String(await ev("(function(){var ids=['import-office','export-office-docx','export-office-xlsx','export-office-md'];var out={};ids.forEach(function(id){var it=(typeof CMD_ITEMS!=='undefined'?CMD_ITEMS:[]).filter(function(x){return x.id===id;})[0];out[id]=it?(typeof it.visible==='function'?!!it.visible():true):'MISSING';});return JSON.stringify(out);})()")));
    console.log('    [diag] 命令项 visible = ' + J(cmdVis));
    ok(Object.keys(cmdVis).every((k) => cmdVis[k] === false), '步9-2 ★ 命令面板四个 office 项 visible() 全 false（导入 + 三个导出）', J(cmdVis));
    await ev("openCmdPalette(); 1");
    await sleep(500);
    const labels = String(await ev("Array.prototype.map.call(cmdShown||[],function(x){return x.label;}).join(' / ')"));
    ok(labels.length > 0, '步9-3 命令面板已打开并渲染出条目（真 DOM 状态，不是只看谓词）', 'n=' + String(await ev("(cmdShown||[]).length")));
    ok(!/Office|导出为 Word|导出为 Excel/.test(labels), '步9-4 ★★ 面板里**一条 office 命令都没渲染出来**（不可见 = 真的不可见）', labels.slice(0, 80));
    await ev("closeCmdPalette(); 1");
    await sleep(300);
    // 右键菜单：直接调真实构建函数 showCtxMenu（条目由 `if (isOfficeEnabled(activeLibId)) addCtxItem(...)` 守卫），
    //   再读 #ctx-menu 的**真实 DOM 文本** —— 证明「不生成」而不是「生成了但灰显/隐藏」。
    const built = await ev("(function(){if(typeof showCtxMenu!=='function')return 'NOFN';showCtxMenu(60,60,{kind:'dir',rel:'',name:'测试目录'});var m=document.getElementById('ctx-menu');return m?('OPEN:'+m.textContent):'NOMENU';})()");
    await sleep(300);
    const menuText = String(await ev("(function(){var m=document.getElementById('ctx-menu');return m?m.textContent:'(无菜单)';})()"));
    console.log('    [diag] 目录右键菜单文本 = ' + menuText);
    ok(String(built).indexOf('OPEN:') === 0, '步9-5 ★ 目录右键菜单真被构建出来（菜单容器有内容）', String(built).slice(0, 40));
    ok(!/Office|导出为/.test(menuText), '步9-6 ★★ 菜单里没有任何 Office 条目（不生成 ≠ 灰显：officeOn=false 时整组不出现）', menuText.slice(0, 60));
    ok(/新建文档/.test(menuText), '步9-7 对照：非 office 条目照常出现（新建文档），证明确实是「按场景门控」而不是菜单坏了', menuText.slice(0, 60));
    await ev("(function(){var m=document.getElementById('ctx-menu');if(m)m.classList.add('hidden');return 1;})()");
  }

  // ======================================================================
  // 收尾：把视图落成 cardwall，供 phase2 验重启恢复
  // ======================================================================
  await ev("setView('cardwall'); 1");
  await sleep(600);
  const sv = String(await ev('settings.sidebarView'));
  ok(sv === 'cardwall', '收尾 视图已持久化为 cardwall（供 phase2 验重启恢复）', 'sidebarView=' + sv);

  console.log('\n============================================');
  console.log('  批 6a 走查 phase1：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) console.log('  FAILED: ' + fails.join(' / '));
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
})().catch((e) => {
  console.log('\n[PROBE ERROR] ' + ((e && e.stack) || String(e)));
  process.exit(1);
});
