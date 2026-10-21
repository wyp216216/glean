/* ============================================================================
 * _probe_v32_query.js —— v3.2 REQ-D01（#16 查询升级）真机行为探针
 *
 * 对**真实启动**的应用走 CDP 断言（零第三方依赖，用 Node 原生 WebSocket）。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + CDP 端口。
 *
 * 断言分组：
 *   A 前置：查询面板三件（input / 正则开关 / 错误行）+ rail 标签已改名「查询」
 *   B IPC 契约真跑：旧裸字符串入参仍返回旧结构；{kw,regex} 出 snippets/matchCount；
 *     非法正则抛 BAD_REGEX；超长 pattern 抛 BAD_QUERY（全部走真实主进程，不是 mock）
 *   C 面板行为：非法正则就地红字**且结果区为空**（证明没发 IPC）；合法正则出命中 + <mark> 高亮；
 *     取消正则后错误行复隐
 *   D 防注入：结果区零 <script>（snippet 来自用户文件，全程 DOM 拼接）
 *
 * 隔离 profile（无文档库）时 B/C/D 的数据组自动 SKIP，A 仍全跑。
 *
 * 运行配方：
 *   1) bash _probe_v32_query.sh                      # 隔离 profile
 *   2) USE_REAL_PROFILE=1 bash _probe_v32_query.sh    # 真实 profile（B/C/D 全跑）
 * ========================================================================== */
'use strict';
const http = require('http');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9442);

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const J = (o) => JSON.stringify(o);
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（CDP ' + PORT + ' 未就绪？）');
  console.log('page url =', page.url);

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

  await send('Runtime.enable', {});
  const ready = await poll("typeof renderSearchPane === 'function' && !!searchPaneEl && !!window.api && !!window.api.searchFulltext", true, 30000);
  if (!ready) throw new Error('页面未就绪（renderer 未加载完）');
  ok(true, '前置：renderer 就绪（renderSearchPane / searchPaneEl / api.searchFulltext 可达）');

  const origTab = await ev("(settings && settings.sideTab) || ''");
  const origView = await ev('view');

  // ---- A. 面板结构与命名 ----
  const panel = JSON.parse(await ev("(function(){var p=document.getElementById('search-pane');if(!p)return JSON.stringify({ok:false});var i=p.querySelector('.search-pane-input');var r=document.getElementById('search-pane-regex');var e=document.getElementById('search-pane-err');var tab=(RAIL_TABS||[]).filter(function(t){return t.id==='search';})[0]||{};return JSON.stringify({ok:true,inp:!!i,re:!!r,err:!!e,alert:e?e.getAttribute('role'):'',errHidden:e?e.classList.contains('hidden'):null,railTitle:String(tab.title||'')});})()"));
  ok(panel.ok && panel.inp, '★ A1 #search-pane 与 .search-pane-input 在位');
  ok(panel.re === true, '★ A2 正则开关 #search-pane-regex 在位（REQ-D01② 的 UI 入口）');
  ok(panel.err === true && panel.alert === 'alert',
    '★ A3 错误行 #search-pane-err 在位且 role=alert（读屏可播报）', 'role=' + panel.alert);
  ok(panel.errHidden === true, '★ A4 错误行初始隐藏（未查询时不占位）');
  ok(/^查询/.test(panel.railTitle), '★ A5 rail 标签已改名「查询」（REQ-D01① 命名）', 'title=' + panel.railTitle);

  // ---- 数据前置：取当前库第一篇标题做关键词（隔离库为空则跳过 B/C/D 数据组）----
  const lib = JSON.parse(await ev("(function(){var a=(flatFiles||[]);var f=a[0]||null;return JSON.stringify({n:a.length,title:f?String(f.title||''):'',rel:f?String(f.rel||''):''});})()"));
  let KW = '';
  if (lib.n > 0) {
    const base = String(lib.title || lib.rel || '').replace(/\.[^.]+$/, '');
    // 取前 2 个字符做关键词：命中率足够高，又不至于把整标题当正则（含元字符会变成非法/过窄）
    KW = base.slice(0, 2);
  }
  if (!KW) {
    console.log('  [SKIP] 当前库无文档 → B/C/D 数据组跳过（用 USE_REAL_PROFILE=1 跑完整组）');
  } else {
    console.log('  关键词（取自首篇标题前 2 字）= ' + J(KW));

    // ---- B. IPC 契约真跑（走真实主进程）----
    const legacy = await ev("window.api.searchFulltext(" + J(KW) + ").then(function(r){return JSON.stringify({arr:Array.isArray(r),n:(r||[]).length,hasSnippet:!!((r||[])[0]||{}).snippet,hasSnips:((r||[])[0]||{}).snippets!==undefined,hasMc:((r||[])[0]||{}).matchCount!==undefined});}).catch(function(e){return JSON.stringify({err:String(e&&e.message||e)});})");
    const L = JSON.parse(legacy);
    ok(L.arr === true, '★ B1 旧口径（裸字符串入参）仍返回数组 —— 向后兼容硬约束', 'n=' + L.n);
    if (L.n > 0) {
      ok(L.hasSnippet === true, '★ B2 旧口径仍带 snippet 字段（旧渲染路径读它）');
      ok(L.hasSnips === false && L.hasMc === false,
        '★ B3 普通模式不挂 snippets/matchCount（返回体不膨胀）', 'snips=' + L.hasSnips + ' mc=' + L.hasMc);
    }
    const reHits = await ev("window.api.searchFulltext({kw:" + J(KW) + ",regex:true}).then(function(r){return JSON.stringify({n:(r||[]).length,mc:((r||[])[0]||{}).matchCount,sn:((r||[])[0]||{}).snippets?((r||[])[0].snippets.length):-1});}).catch(function(e){return JSON.stringify({err:String(e&&e.message||e)});})");
    const RH = JSON.parse(reHits);
    ok(!RH.err && RH.n > 0 && RH.mc >= 1 && RH.sn >= 1,
      '★ B4 正则模式返回 snippets[] + matchCount（多命中契约生效）', J({ n: RH.n, mc: RH.mc, sn: RH.sn }));
    const badRe = await ev("window.api.searchFulltext({kw:'(',regex:true}).then(function(){return 'NO_THROW';}).catch(function(e){return String(e&&e.message||e);})");
    ok(/BAD_REGEX/.test(String(badRe)), '★ B5 非法正则 → 主进程抛 BAD_REGEX（不返回半截、不崩）', String(badRe).slice(0, 60));
    const tooLong = await ev("window.api.searchFulltext({kw:new Array(202).join('a'),regex:true}).then(function(){return 'NO_THROW';}).catch(function(e){return String(e&&e.message||e);})");
    ok(/BAD_QUERY/.test(String(tooLong)), '★ B6 超长 pattern → BAD_QUERY（长度闸在跑）', String(tooLong).slice(0, 50));

    // ---- C. 面板行为（真 UI 链路）----
    await ev("(function(){ if (settings) settings.sideTab='search'; applySideTab(); return 1; })()");
    await sleep(200);
    ok(await ev("!document.getElementById('search-pane').classList.contains('hidden')") === true,
      '★ C0 面板已切到前台（sideTab=search）');

    // C1 非法正则 → 就地红字 + 结果区为空（= 没发 IPC）
    await ev("(function(){var p=document.getElementById('search-pane');var r=document.getElementById('search-pane-regex');r.checked=true;r.dispatchEvent(new Event('change'));var i=p.querySelector('.search-pane-input');i.value='(';i.dispatchEvent(new Event('input'));return 1;})()");
    await sleep(300);
    const errState = JSON.parse(await ev("(function(){var e=document.getElementById('search-pane-err');var o=document.getElementById('search-pane-results');return JSON.stringify({hidden:e.classList.contains('hidden'),txt:String(e.textContent||''),kids:o.children.length});})()"));
    ok(errState.hidden === false && /正则无效/.test(errState.txt),
      '★ C1 非法正则 → 就地红字「正则无效：…」', errState.txt.slice(0, 46));
    ok(errState.kids === 0, '★ C2 非法正则时结果区为空（证明第一道闸拦住了，没发 IPC）', 'kids=' + errState.kids);

    // C3 合法正则 + 搜正文 → 出命中 + <mark> 高亮
    await ev("(function(){var p=document.getElementById('search-pane');var ft=p.querySelector('.search-pane-ft');if(ft){ft.checked=true;ft.dispatchEvent(new Event('change'));}var i=p.querySelector('.search-pane-input');i.value=" + J(KW) + ";i.dispatchEvent(new Event('input'));return 1;})()");
    const gotHits = await poll("document.querySelectorAll('#search-pane-results .item').length > 0", true, 8000);
    ok(gotHits, '★ C3 合法正则 + 搜正文 → 结果区出现命中卡片（350ms 去抖 + 真实 IPC 往返）');
    if (gotHits) {
      const marks = await ev("document.querySelectorAll('#search-pane-results mark.hl').length");
      ok(marks > 0, '★ C4 命中片段带 <mark class=hl> 高亮', 'marks=' + marks);
      const inject = await ev("document.querySelectorAll('#search-pane-results script').length");
      ok(inject === 0, '★ C5 防注入：结果区零 <script>（全程 DOM 拼接）', 'scripts=' + inject);
    }

    // C6 关掉正则 + 清空 → 错误行复隐
    await ev("(function(){var p=document.getElementById('search-pane');var r=document.getElementById('search-pane-regex');r.checked=false;r.dispatchEvent(new Event('change'));var i=p.querySelector('.search-pane-input');i.value='';i.dispatchEvent(new Event('input'));return 1;})()");
    await sleep(300);
    ok(await ev("document.getElementById('search-pane-err').classList.contains('hidden')") === true,
      '★ C6 退出正则/清空输入 → 错误行复隐（不残留上一轮的红字）');
  }

  // ---- 复原 ----
  await ev("(function(){ if (settings) settings.sideTab=" + J(origTab) + "; applySideTab(); return 1; })()");
  await sleep(250);
  await ev("(function(){ if (typeof " + J(origView) + " === 'string') setView(" + J(origView) + "); return 1; })()");
  await sleep(250);
  ok(await ev("((settings && settings.sideTab) || '')") === origTab,
    'G1 sideTab 已复原到探针前状态', 'tab=' + await ev("(settings && settings.sideTab) || ''") + ' (orig=' + origTab + ')');

  ws.close();
  console.log('\n============================================');
  console.log('  v3.2 REQ-D01 查询升级真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('\n失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + (e && e.message ? e.message : e));
  console.log('  v3.2 REQ-D01 真机探针：' + pass + ' 通过 / ' + fail + ' 失败（提前中断）');
  process.exit(2);
});
