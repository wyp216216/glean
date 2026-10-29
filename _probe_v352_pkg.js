/* ============================================================================
 * _probe_v352_pkg.js —— v3.5.2 **打包产物**真机验包探针
 *
 * 为什么单独一支：_probe_v351.js 起的是源码树（electron.exe + `.`），跑绿只能证明
 * 「源码能跑」，证明不了「asar 里装对了东西」。以下故障只有起**真实产物**才暴露：
 *   · build.files 白名单漏一个文件 → 源码树照常，包里少一个模块（启动即炸或某功能静默废）
 *   · 懒加载资源（mermaid / echarts / codemirror）没进包 → 只在用到那一刻 404
 *   · styles.css / renderer.js 的新版没被打进 asar → 源码里是新的，包里是旧的
 *   · 版本串 / 元信息没滚（version 3.5.1、asar 里 package.json 仍写 3.5.1）
 *
 * 被测面（起 build-tmp/pkg352/Glean-便携版-3.5.2/Glean.exe）：
 *   P 前置：file:// 目标 / 渲染层就绪 / 隔离确认 / 关键新增面可达
 *   A 启动：无「挂载失败」、核心面板节点齐、无未捕获异常
 *   B 命令面板：分组图标真出图（证明 styles.css + renderer.js 新版在包内且生效）
 *   C 快速记录：Ctrl+N → 存 → 真落盘到「收件箱/」（证明 main/preload/renderer 三条链完整）
 *   D 清理：删探针写入的文件与临时库
 *
 * ── 运行 ───────────────────────────────────────────────────────────────────
 *   APP_EXE=/d/project/excerpt-reader/build-tmp/pkg352/Glean-便携版-3.5.2/Glean.exe \
 *     bash _run_probe.sh _probe_v352_pkg.js 9357
 *
 * ── 口径纪律 ───────────────────────────────────────────────────────────────
 *   ① 探针产物一律在 D:/tmp/v352pkg-out，收尾整目录删；库登记也只指向这个目录。
 *   ② 前置硬断言「活动库数为 0」：跑之前 profile 必须是全新的，否则中止（宁可红，不污染）。
 *   ③ 断言只取**包内行为**，不读源码文件 —— 读源码就退化成静态门禁了。
 *   ④ 不验「双击外部文件」：那需要第二实例共用同一 user-data-dir，而这里刻意用隔离 profile，
 *      两条诉求冲突；该链路已由 _probe_v351.js（源码树）+ 真实人工双击覆盖。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');

const AV = process.argv.slice(2);
function argOf(name, dflt) {
  const i = AV.indexOf(name);
  return i >= 0 && AV[i + 1] ? AV[i + 1] : dflt;
}
const PORT = Number(argOf('--port', process.env.PROBE_CDP_PORT || 9357));
const PROFILE = argOf('--userdata', '');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);

const OUT_ROOT = 'D:/tmp/v352pkg-out';
const MD_A = OUT_ROOT + '/验包样本.md';

function rmQuiet(p) {
  try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }); return true; }
  catch (_) { return false; }
}
function httpGetJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:\/\//.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（打包产物没建窗口？）：' + JSON.stringify((list || []).map((t) => t.url)));
  console.log('page url =', page.url);
  // ★ 关键判据：url 里必须出现 app.asar —— 否则起的还是源码树，等于没验包
  ok(/app\.asar/.test(String(page.url)), 'P0 ★ 页面来自 app.asar（确实在验打包产物，不是源码树）', page.url.replace(/^file:\/\/\//, '').slice(0, 90));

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
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（25s）：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + String(expr).slice(0, 180));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300));
    return r.result.result ? r.result.result.value : undefined;
  }
  async function until(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v) return v;
      await sleep(150);
    }
    return null;
  }
  await send('Runtime.enable', {});

  // 未捕获异常收集（挂载期报错是「窗口开了但功能全废」的典型形态）
  await ev(`window.__p352err = []; window.addEventListener('error', function (e) {
    window.__p352err.push(String((e && e.message) || e));
  }); window.addEventListener('unhandledrejection', function (e) {
    window.__p352err.push('rejection: ' + String((e && e.reason && (e.reason.message || e.reason)) || ''));
  }); 1`);

  // ========================================================================
  console.log('\n--- P. 前置 ---');
  const href0 = String(await ev('location.href'));
  ok(/^file:\/\//.test(href0), 'P1 location.href 以 file:// 开头', href0.slice(0, 60));

  const ready = await until("typeof el === 'function' && !!window.api && typeof window.api.listLibraries === 'function' && typeof flatFiles !== 'undefined'", 30000);
  if (!ready) {
    // 挂载失败的现场最值钱：把错误一并打出来再中止
    const errs = await ev('JSON.stringify(window.__p352err || [])');
    throw new Error('页面未就绪（包内资源缺失的典型表现）：err=' + errs);
  }
  ok(true, 'P2 渲染层就绪（window.api / flatFiles 可达 —— 说明 main.js 与依赖都进包了）');

  const faceOk = await until("['quickCapture','cmdContentItems','openRecallSession','bindSwipe','iconSvg'].filter(function(n){try{return typeof eval(n)!=='function';}catch(e){return true;}}).length === 0", 15000);
  ok(!!faceOk, 'P3 v3.5.x 关键函数面可达（quickCapture / cmdContentItems / openRecallSession / bindSwipe / iconSvg）');

  // ★ 隔离判据（2026-10-29 修正）：
  //   原判据「库数必须为 0」在**验包**场景是错的 —— 便携版壳自带 outputs/ 样例库，
  //   首次启动会自动登记成「示例库」（源码树启动则不会）。这不是污染，库就在构建目录里。
  //   真正要防的是「探针往用户真实文档目录里塞库」，所以判据改成：
  //   所有库路径都必须落在本批构建目录（由 location.href 推导）之内。
  const lib0 = await ev('window.api.listLibraries()');
  const libs0 = (lib0 && lib0.libraries) || [];
  const rootOfApp = String(decodeURIComponent(String(await ev('location.href')).replace(/^file:\/\/\//, '')))
    .split('/resources/app.asar')[0].replace(/\/+$/, '');
  const norm = (s) => String(s || '').replace(/\\/g, '/').replace(/\/+$/, '');
  const outside = libs0.filter((l) => !norm(l.path).toLowerCase().startsWith(norm(rootOfApp).toLowerCase()));
  ok(libs0.length <= 1 && outside.length === 0,
    'P4 ★ 隔离确认：库全在构建目录内（不含任何用户真实目录）',
    'n=' + libs0.length + ' root=' + rootOfApp.slice(-40) + ' outside=' + J(outside.map((l) => l.path)));
  if (outside.length) throw new Error('库指向构建目录之外 → 中止，避免污染用户配置：' + J(outside.map((l) => l.path)));

  await ev("document.body.dataset.reducedMotion='on'; 1");

  // ========================================================================
  console.log('\n--- A. 启动完整性（包内资源齐备） ---');
  const dom = JSON.parse(await ev(`JSON.stringify({
    rail: !!document.getElementById('activity-rail'),
    ed: !!document.getElementById('editor'),
    tree: !!document.getElementById('list'),
    icons: document.querySelectorAll('svg').length,
    iconLib: (typeof iconNames === 'function') ? iconNames().length : -1
  })`));
  ok(dom.rail && dom.tree && dom.ed, 'A1 三大骨架节点都在（activity-rail / 列表 / 编辑区）', J(dom));
  ok(dom.icons > 5, 'A2 页面已有内联 SVG 图标渲染（icons.js 进包且被用上）', 'svg=' + dom.icons + ' iconLib=' + dom.iconLib);

  const errList = JSON.parse(await ev('JSON.stringify(window.__p352err || [])'));
  ok(errList.length === 0, 'A3 ★ 启动至今无未捕获异常 / 未处理 rejection', J(errList.slice(0, 3)));

  const mountFail = await ev("(document.body.innerText||'').indexOf('挂载失败') >= 0");
  ok(!mountFail, 'A4 界面上没有「挂载失败」类降级提示');

  // 样例库 / 使用说明等「壳自带件」也在（便携版结构完整）
  ok(await ev("typeof window.api.readFile === 'function' && typeof window.api.writeFile === 'function'"), 'A5 文件读写接口在（preload 桥完整）');

  // ========================================================================
  console.log('\n--- B. 命令面板：分组图标真出图（v3.5.2 的包装验点） ---');
  // 先备一个库内的文档，后面 C 段要用，顺带让 flatFiles 有东西
  rmQuiet(OUT_ROOT);
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  fs.writeFileSync(MD_A, '# 验包样本\n\n这条文件由 _probe_v352_pkg.js 生成，收尾会删。\n', 'utf8');
  ok(fs.existsSync(MD_A), 'B0 宿主已造库外样本目录', OUT_ROOT);

  // 走 UI 登记（与真实双击同一条路：askConfirm → addLibrary({path})）
  await ev('window.__p352_open = null; Promise.resolve(openExternalPath(' + J(MD_A) + ')).then(function (v) { window.__p352_open = v; }, function (e) { window.__p352_open = "ERR:" + (e && e.message); }); 1');
  await until("document.getElementById('modal-mask') && !document.getElementById('modal-mask').classList.contains('hidden')", 12000);
  ok(await ev("(document.getElementById('modal-title')||{}).textContent === '这篇不在文档库里'"),
    'B1 ★ 库外文件 → 询问「这篇不在文档库里」（包内 askConfirm 链路正常）',
    await ev("(document.getElementById('modal-title')||{}).textContent||''"));
  ok(await ev("(document.getElementById('modal-ok')||{}).textContent === '添加并打开'"), 'B1b 主按钮 =「添加并打开」');
  await ev("document.getElementById('modal-ok').click(); 1");
  const gotA = await until("currentRel === '验包样本.md'", 15000);
  ok(!!gotA, 'B2 ★ 确认后文档打开（currentRel = 验包样本.md）', 'rel=' + await ev('currentRel'));

  // 打开命令面板
  await ev("(function(){var e=new KeyboardEvent('keydown',{key:'k',code:'KeyK',ctrlKey:true,bubbles:true,cancelable:true});document.dispatchEvent(e);return 1;})()");
  await sleep(300);
  const c1 = JSON.parse(await ev(`(function(){
    var p = document.getElementById('cmd-palette');
    var rows = Array.prototype.slice.call(document.querySelectorAll('#cmd-list .cmd-item'));
    return JSON.stringify({
      open: !!p && !p.classList.contains('hidden'),
      n: rows.length,
      icons: rows.map(function(r){ return !!r.querySelector('.cmd-group svg'); }),
      slots: rows.map(function(r){ var g=r.querySelector('.cmd-group'); if(!g) return null; var b=g.getBoundingClientRect(); return [Math.round(b.width), Math.round(b.height)]; }),
      labels: rows.map(function(r){ var l=r.querySelector('.cmd-label'); return l?l.textContent:''; }),
      titles: rows.map(function(r){ var g=r.querySelector('.cmd-group'); return g?(g.getAttribute('title')||''):''; })
    });
  })()`));
  ok(c1.open && c1.n > 0, 'B3 Ctrl+K 面板能打开且有条目', 'n=' + c1.n);
  ok(c1.icons.length === c1.n && c1.icons.every(Boolean),
    'B4 ★ 每一行都渲染出内联 SVG 图标（不是 10px 灰字）—— 证明 styles.css / renderer.js 新版在包内', 'n=' + c1.icons.length);
  const slotOk = c1.slots.every((s) => s && s[0] === 18 && s[1] === 18);
  ok(slotOk, 'B5 图标槽实测 18×18（样式真的生效，不是只有 DOM 没有尺寸）', J(c1.slots.slice(0, 3)));
  ok(c1.titles.every((t) => !!t), 'B6 组名退到 title 仍在（组名没因换图标而丢）', J(c1.titles.slice(0, 4).map((t) => t.slice(0, 6))));

  // 内容直达（v3.5.1 的能力，确认包内也在）
  await ev("(function(){var i=document.getElementById('cmd-input'); i.value='验包'; i.dispatchEvent(new Event('input',{bubbles:true})); return 1;})()");
  await sleep(300);
  const c2 = JSON.parse(await ev(`(function(){
    var rows = Array.prototype.slice.call(document.querySelectorAll('#cmd-list .cmd-item'));
    return JSON.stringify({
      groups: rows.map(function(r){ var g=r.querySelector('.cmd-group'); return g?(g.getAttribute('title')||''):''; }),
      labels: rows.map(function(r){ var l=r.querySelector('.cmd-label'); return l?l.textContent:''; })
    });
  })()`));
  const docIdx = c2.groups.indexOf('文档');
  ok(docIdx === 0 && /验包样本/.test(c2.labels[0] || ''),
    'B7 ★ Ctrl+K 输标题 → 文档项排在最前（v3.5.1 内容直达在包内生效）', 'gt=' + J(c2.groups.slice(0, 4)) + ' l0=' + (c2.labels[0] || ''));
  await ev("(function(){var e=new KeyboardEvent('keydown',{key:'Escape',code:'Escape',bubbles:true,cancelable:true});document.dispatchEvent(e);return 1;})()");
  await sleep(200);

  // ========================================================================
  console.log('\n--- C. 快速记录（Ctrl+N）真落盘 ---');
  await ev("(function(){var e=new KeyboardEvent('keydown',{key:'n',code:'KeyN',ctrlKey:true,bubbles:true,cancelable:true});document.dispatchEvent(e);return 1;})()");
  await sleep(400);
  const mt = String(await ev("(document.getElementById('modal-title')||{}).textContent||''"));
  ok(mt === '快速记录', 'C1 ★ Ctrl+N → 「快速记录」弹层', mt);
  const hasQc = await ev("!!document.querySelector('.qc-wrap .qc-title') && !!document.querySelector('.qc-wrap .qc-body')");
  ok(hasQc, 'C2 弹层内标题输入 + 正文区都在（新面板 CSS 进包）');
  // 焦点：立刻聚焦 + 60ms 兜底（v3.5.1 真机抓出的竞态修复）
  await sleep(300);
  ok(await ev("document.activeElement === document.querySelector('.qc-wrap .qc-body')"),
    'C3 ★ 焦点落在正文（不是「存下」按钮 —— 竞态修复在包内生效）',
    await ev("(document.activeElement||{}).className||''"));

  const TITLE = '验包快记';
  await ev("(function(){var t=document.querySelector('.qc-wrap .qc-title'); t.value=" + J(TITLE) + "; return 1;})()");
  await ev("(function(){var b=document.querySelector('.qc-wrap .qc-body'); b.value='包内写入验证'; return 1;})()");
  await ev("document.getElementById('modal-ok').click(); 1");
  const saved = await until("typeof currentRel === 'string' && currentRel.indexOf('收件箱/') === 0", 20000);
  ok(!!saved, 'C4 ★ 存下 → 打开「收件箱/」下的文件', 'rel=' + await ev('currentRel'));
  const qcRel = String(await ev('currentRel || ""'));
  ok(qcRel.indexOf(TITLE) >= 0, 'C5 文件名用了标题', qcRel);
  const body = await ev('window.api.readFile(' + J(qcRel) + ')');
  ok(body && body.ok && JSON.stringify(body).indexOf('包内写入验证') >= 0,
    'C6 ★ 正文真写进磁盘（主进程写链在包内可用，不只是建了空文件）');

  // 磁盘侧独立复核（不经 app，直接看文件系统 —— 防「接口报 ok 但没落盘」）
  //   ★ 不用 activeLib()：渲染层是 IIFE，activeLib 不在顶层作用域（v351 探针也栽过）。
  //     库目录就是 B0 里我们自己造的 OUT_ROOT —— 比问 app「你现在是哪库」更硬。
  const diskPath = OUT_ROOT + '/' + qcRel;
  let diskOk = false, diskTxt = '';
  try { diskTxt = fs.readFileSync(diskPath, 'utf8'); diskOk = diskTxt.indexOf('包内写入验证') >= 0; } catch (e) { diskTxt = 'ERR:' + e.code; }
  ok(diskOk, 'C7 ★ 宿主侧直读磁盘复核（文件真在，不靠 app 自述）', diskPath);

  const errList2 = JSON.parse(await ev('JSON.stringify(window.__p352err || [])'));
  ok(errList2.length === 0, 'C8 全流程仍无未捕获异常', J(errList2.slice(0, 3)));

  // ========================================================================
  console.log('\n--- D. 清理 ---');
  const delQc = await ev('window.api.deleteEntry ? window.api.deleteEntry(' + J(qcRel) + ') : "no-api"');
  console.log('  [diag] 删快记文件：' + J(delQc));
  // 按路径认出本探针加的库（同样不依赖 activeLib）
  const libId = String(await ev(`(async function () {
    var all = await window.api.listLibraries();
    var libs = (all && (all.libraries || (all.data && all.data.libraries))) || [];
    var want = ${J(OUT_ROOT)}.toLowerCase();
    var hit = libs.filter(function (l) { return String(l.path || '').replace(/\\\\/g, '/').replace(/\\/+$/, '').toLowerCase() === want; })[0];
    return hit ? hit.id : '';
  })()`));
  console.log('  [diag] 待移除库 id = ' + J(libId));
  const rm = await ev('window.api.removeLibrary ? window.api.removeLibrary(' + J(libId) + ') : "no-api"');
  console.log('  [diag] 移除探针库：' + J(rm));
  const gone = rmQuiet(OUT_ROOT);
  ok(gone, 'D1 宿主侧探针目录已删（D:/tmp/v352pkg-out）', String(gone));
  const nEnd = await ev('window.api.listLibraries()');
  const nEndN = (nEnd && nEnd.libraries) ? nEnd.libraries.length : -1;
  ok(nEndN === libs0.length, 'D2 探针库已撤销，库数回到探针开始前的数量', 'n=' + nEndN + ' 初始=' + libs0.length);

  console.log('\n===== TOTAL pass=' + pass + ' fail=' + fail + ' =====');
  if (fail) console.log('FAILED: ' + J(fails));
  ws.close();
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('\nPROBE ERROR: ' + (e && e.stack || e));
  process.exit(2);
});
