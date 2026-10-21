/* _probe_v219_b3.js —— v2.19 B-批3「B7 文档三模式」真机探针（CDP，独立 worktree）
 *
 * 覆盖（对应 B7 六条裁决 + step5 真机/走查）：
 *   P1 三段控件静态/几何：三钮存在、旧钮退役、#mode-seg 三等分（thumb 宽 ≈ 段宽/3）、段序 x 递增
 *   P2 点击三段切换：data-mode 三值 + active 钮 + #editor 显隐（isWritable）+ #btn-preview/#preview-pane 隐（isRichEdit）
 *      + thumb translateX 步进（0 / 1/3 / 2/3）
 *   P3 Ctrl+E 三档循环（真实 KeyboardEvent）：preview→edit→markdown→preview（裁决 4）
 *   P4 markdown 档写入能力：气泡环含 save、命令面板「插入」分组在列、#zen-save 显示（裁决 ⑤/⑥）
 *   P5 18 主题走查：逐主题取计算样式，thumb 与段底可区分 / 文字可读 / 段宽仍三等分
 *   P6 旧值归一（端到端实证）：显式 setMode('read') → 内部 mode 与 #mode-seg[data-mode] 均归一到 'preview'
 *
 * 纪律（照 B8 真机探针 + team-lead 已复核两坑）：
 *   · 起 app 与跑探针分开（用 _run_probe_b3.sh），本文件只连 CDP
 *   · 端口：--port / PROBE_CDP_PORT（默认 9339）
 *   · ★ 浮层/终态断言一律 poll（≤3000ms），不用 fixed sleep 判终态
 *   · ★ motionReduce() 不读 body.dataset.reducedMotion → 本探针不依赖减动效，只查终态
 *   · 文件名 _probe_* → 不入 runall（只 glob _check_*.js）
 */
'use strict';
const fs = require('fs');
const http = require('http');

const argPort = (() => { const i = process.argv.indexOf('--port'); return i >= 0 ? process.argv[i + 1] : null; })();
const CDP_PORT = Number(argPort || process.env.PROBE_CDP_PORT || 9339);
const OUT = process.env.B3_PROBE_OUT || 'build-tmp/_b3_probe.out';

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = ''; res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

let pass = 0, fail = 0;
const lines = [];
function log(s) { lines.push(String(s)); console.log(String(s)); }
function ok(c, l, e) { if (c) { pass++; log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const THEMES18 = ['paper', 'sepia', 'green', 'celadon', 'dark', 'night', 'ink',
  'songyan', 'sujuan', 'gongqiang', 'yuguo', 'dunhuang', 'songci', 'taoyao', 'xinghan', 'mo', 'zhi', 'yan'];

async function main() {
  // ---------- 连 CDP ----------
  let targets = null;
  for (let i = 0; i < 20; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(3000);
  }
  if (!targets || !targets.length) { log('FAIL: CDP 未就绪'); process.exit(2); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || '')) || targets.find((t) => t.type === 'page');
  if (!page) { log('FAIL: 无 page target'); process.exit(2); }

  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0; const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid; pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) { const p = pending[m.id]; delete pending[m.id]; if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
  });
  await new Promise((r) => ws.on('open', r));
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error((r.exceptionDetails.text || '') + ' :: ' + ((r.exceptionDetails.exception || {}).description || ''));
    return r.result.value;
  }
  // 终态轮询：expr 求值为 truthy 即返回 true；超时返回 false（★ 不用 fixed sleep 判终态）
  async function poll(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 3000)) {
      try { if (await ev('(function(){ return !!(' + expr + '); })()')) return true; } catch (_) {}
      await sleep(60);
    }
    return false;
  }
  const click = (id) => ev("(function(){ var b=document.getElementById('" + id + "'); if(!b) return false; b.click(); return true; })()");
  // 单元素计算样式快照
  const SNAP1 = (id) => "(function(){ var e=document.getElementById(" + JSON.stringify(id) + "); if(!e) return JSON.stringify({missing:true}); var cs=getComputedStyle(e); var r=e.getBoundingClientRect(); return JSON.stringify({ hidden:e.classList.contains('hidden'), disp:cs.display, w:Math.round(r.width), h:Math.round(r.height), bg:cs.backgroundColor, color:cs.color, border:cs.borderTopColor, fs:cs.fontSize, tf:cs.transform }); })()";

  log('===== v2.19 B7 真机探针（CDP :' + CDP_PORT + '）=====');
  log('page = ' + page.url);

  // =====================================================================
  // P1. 静态 / 几何
  // =====================================================================
  log('\n--- P1. 三段控件静态 / 几何 ---');
  // ★ v3.2 REQ #9：#mode-seg 已从顶栏搬进 #reader-wrap > #doc-toolbar，而工具条在「无文档 / 工作台 /
  //   zen」时是 .hidden（display:none）—— 隐藏态量到的 rect 全是 0，几何断言会假红。
  //   本段只验「控件自身几何」，故先强制显形（只动 class，不动业务状态；后续切档断言仍走真实路径）。
  await ev("(function(){ var tb=document.getElementById('doc-toolbar'); if(tb) tb.classList.remove('hidden'); return 1; })()");
  await sleep(120);
  const d0 = await ev("(function(){ var s=document.getElementById('mode-seg'); return s ? s.dataset.mode : '(no #mode-seg)'; })()");
  ok(['edit', 'preview', 'markdown'].indexOf(d0) >= 0, 'P1-0 #mode-seg 存在且 data-mode ∈ {edit,preview,markdown}', 'data-mode=' + d0);
  const btns = await ev("(function(){ return ['btn-mode-edit','btn-mode-preview','btn-mode-markdown','btn-mode-read'].map(function(i){return i+'='+!!document.getElementById(i);}).join(' '); })()");
  log('  [钮存在性] ' + btns);
  ok(/btn-mode-edit=true/.test(btns) && /btn-mode-preview=true/.test(btns) && /btn-mode-markdown=true/.test(btns),
    'P1-1 三枚 mode-opt（edit / preview / markdown）存在');
  ok(/btn-mode-read=false/.test(btns), 'P1-2 旧 #btn-mode-read 已退役');
  // 段序 x 递增（[编辑, 预览, Markdown]）
  const geo = await ev("(function(){ var ids=['btn-mode-edit','btn-mode-preview','btn-mode-markdown']; return JSON.stringify(ids.map(function(i){ var r=document.getElementById(i).getBoundingClientRect(); return {id:i, x:Math.round(r.left), w:Math.round(r.width)}; })); })()");
  log('  [段几何] ' + geo);
  {
    const G = JSON.parse(geo);
    ok(G[0].x < G[1].x && G[1].x < G[2].x, 'P1-3 ★ 段序 x 递增 = [编辑, 预览, Markdown]', G.map((g) => g.x).join(' < '));
    const maxW = Math.max.apply(null, G.map((g) => g.w)), minW = Math.min.apply(null, G.map((g) => g.w));
    ok(maxW - minW <= 2, 'P1-4 三段等宽（flex:1 1 0 生效）', 'min=' + minW + ' max=' + maxW);
    ok(minW >= 58, 'P1-5 段宽 ≥ min-width 58px（可点性）', 'minW=' + minW);
  }
  // thumb 宽 ≈ 段宽/3（三等分，非 2 位硬编码 50%）
  const thumbGeo = await ev("(function(){ var s=document.getElementById('mode-seg'); var t=s.querySelector('.mode-thumb'); var rs=s.getBoundingClientRect(), rt=t.getBoundingClientRect(); return JSON.stringify({ segW:Math.round(rs.width), thumbW:Math.round(rt.width), ratio:+(rt.width/rs.width).toFixed(3) }); })()");
  log('  [thumb 几何] ' + thumbGeo);
  {
    const T = JSON.parse(thumbGeo);
    ok(Math.abs(T.ratio - 1 / 3) < 0.02, 'P1-6 ★ .mode-thumb 宽 ≈ #mode-seg 宽 1/3（三段等分实测）', 'ratio=' + T.ratio);
  }
  // #btn-preview 文案 + #preview-pane 存在
  const pvTxt = await ev("(function(){ var b=document.getElementById('btn-preview'); return b ? b.textContent.trim() : '(none)'; })()");
  ok(/分栏预览/.test(pvTxt), 'P1-7 #btn-preview 文案含「分栏预览」', pvTxt);
  ok(await ev("!!document.getElementById('preview-pane')"), 'P1-8 #preview-pane id 保留');

  // =====================================================================
  // P2. 点击三段切换
  // =====================================================================
  log('\n--- P2. 点击三段切换 ---');
  const LI = JSON.parse(await ev("(function(){ var fs=(typeof flatFiles!=='undefined')?flatFiles:[]; var md=fs.filter(function(f){return /\\.md$/i.test(f.rel);}); return JSON.stringify({ rels: md.slice(0,2).map(function(f){return f.rel;}) }); })()"));
  const A = LI.rels && LI.rels[0];
  if (!A) { ok(false, 'P2-0 存在 md 样本文档'); }
  else {
    ok(true, 'P2-0 存在 md 样本文档', A);
    await ev("(async function(){ await openFile(" + JSON.stringify(A) + "); return 1; })()");
    await poll("document.getElementById('mode-seg') && document.getElementById('mode-seg').dataset.mode==='preview'", 2500);
  }

  async function modeSnap() {
    return JSON.parse(await ev("(function(){ var s=document.getElementById('mode-seg'); var act=null; ['btn-mode-edit','btn-mode-preview','btn-mode-markdown'].forEach(function(i){ if(document.getElementById(i).classList.contains('active')) act=i; }); var t=s.querySelector('.mode-thumb'); void t.offsetWidth; var cs=getComputedStyle(t); var m=/matrix\\(([^)]+)\\)/.exec(cs.transform); var tx=(m?parseFloat(m[1].split(',')[4]):0)||0; var ed=document.getElementById('editor'), bp=document.getElementById('btn-preview'), pp=document.getElementById('preview-pane'); return JSON.stringify({ mode:s.dataset.mode, active:act, tx:Math.round(tx), editorHidden:ed.classList.contains('hidden'), btnPreviewHidden:bp.classList.contains('hidden'), paneHidden:pp.classList.contains('hidden') }); })()"));
  }
  const segW = JSON.parse(thumbGeo).segW;
  const step = Math.round(segW / 3);

  // ★ 真机实测坑（team-lead 已复核）：窗口被遮挡时 Chromium 节流后台定时器 / transitions。
  //   坑一：模式切换有 200ms modeInFlight 锁（requestMode finally 里 setTimeout 释放），被节流后可能 ~1s；
  //         固定 sleep(340) 不够 → 下一次点击 / Ctrl+E 被 `if (modeInFlight || m === mode) return;` **静默吞掉**。
  //   坑二：CSS transition 不推进 → getComputedStyle(transform) 停在过渡前值 → thumb 位移断言假红。
  //   对策：① 锁状态一律 poll（不 fixed sleep）；② 探针期注入 transition:none 让 transform 落终态（收尾移除）。
  const lockFree = "(typeof modeInFlight==='undefined')||modeInFlight===false";
  await ev("(function(){ if(!document.getElementById('b3-notrans')){ var st=document.createElement('style'); st.id='b3-notrans'; st.textContent='.mode-seg .mode-thumb{transition:none !important;}'; document.head.appendChild(st);} return 1; })()");

  async function gotoMode(m) {
    await poll(lockFree, 4000);                                      // 等上一把锁释放
    await click('btn-mode-' + m);
    await poll("document.getElementById('mode-seg').dataset.mode===" + JSON.stringify(m), 4000);
    await poll(lockFree, 4000);                                      // 等本次锁释放
  }

  // —— 进编辑档 ——
  await gotoMode('edit');
  { const s = await modeSnap(); log('  [编辑档] ' + JSON.stringify(s));
    ok(s.mode === 'edit' && s.active === 'btn-mode-edit', 'P2-1 点「编辑」→ data-mode=edit + 编辑钮 active');
    ok(s.editorHidden === false, 'P2-2 编辑档 #editor 可见（isWritable）');
    ok(Math.abs(s.tx - 0) <= 1.5, 'P2-3 编辑档 thumb translateX ≈ 0（第一位）', 'tx=' + s.tx);
    ok(s.btnPreviewHidden === false, 'P2-4 编辑档 #btn-preview 可见（isRichEdit）');
  }
  // —— 进预览档 ——
  await gotoMode('preview');
  { const s = await modeSnap(); log('  [预览档] ' + JSON.stringify(s));
    ok(s.mode === 'preview' && s.active === 'btn-mode-preview', 'P2-5 点「预览」→ data-mode=preview + 预览钮 active');
    ok(s.editorHidden === true, 'P2-6 预览档 #editor 隐藏（!isWritable）');
    ok(Math.abs(s.tx - step) <= 3, 'P2-7 预览档 thumb translateX ≈ 段宽 1/3（第二位）', 'tx=' + s.tx + ' 期望≈' + step);
    ok(s.btnPreviewHidden === true && s.paneHidden === true, 'P2-8 预览档 #btn-preview / #preview-pane 隐藏');
  }
  // —— 进 Markdown 档 ——
  await gotoMode('markdown');
  { const s = await modeSnap(); log('  [Markdown 档] ' + JSON.stringify(s));
    ok(s.mode === 'markdown' && s.active === 'btn-mode-markdown', 'P2-9 点「Markdown」→ data-mode=markdown + Markdown 钮 active');
    ok(s.editorHidden === false, 'P2-10 Markdown 档 #editor 可见（isWritable：仍可写）');
    ok(Math.abs(s.tx - 2 * step) <= 4, 'P2-11 Markdown 档 thumb translateX ≈ 段宽 2/3（第三位）', 'tx=' + s.tx + ' 期望≈' + (2 * step));
    ok(s.btnPreviewHidden === true && s.paneHidden === true, 'P2-12 ★ Markdown 档 #btn-preview / #preview-pane 隐藏（裁决 ②，判据 isRichEdit）');
  }

  // =====================================================================
  // P3. Ctrl+E 三档循环（真实 KeyboardEvent）
  // =====================================================================
  log('\n--- P3. Ctrl+E 三档循环 ---');
  const fireCtrlE = () => ev("(function(){ document.dispatchEvent(new KeyboardEvent('keydown', {key:'e', ctrlKey:true, bubbles:true, cancelable:true})); return true; })()");
  await gotoMode('preview'); // 已知基线
  const cyc = [];
  let prevM = 'preview';
  for (let i = 0; i < 3; i++) {
    await poll(lockFree, 4000);
    await fireCtrlE();
    // 等 data-mode 前进**且**锁释放（终态判定，禁 fixed sleep）
    const moved = await poll("document.getElementById('mode-seg').dataset.mode!==" + JSON.stringify(prevM) + " && (" + lockFree + ")", 5000);
    const m = await ev("document.getElementById('mode-seg').dataset.mode");
    if (!moved) log('    （第 ' + (i + 1) + ' 次 Ctrl+E 未推进：仍为 ' + m + '）');
    cyc.push(m); prevM = m;
  }
  log('  [循环] preview --Ctrl+E--> ' + cyc.join(' -> '));
  ok(cyc[0] === 'edit' && cyc[1] === 'markdown' && cyc[2] === 'preview',
    'P3-0 ★ Ctrl+E 循环 = preview→edit→markdown→preview（裁决 4）', cyc.join('→'));

  // =====================================================================
  // P4. Markdown 档写入能力（气泡环 save / 命令面板插入 / #zen-save）
  // =====================================================================
  log('\n--- P4. Markdown 档写入能力（裁决 ⑤/⑥）---');
  async function writeCaps() {
    return JSON.parse(await ev("(function(){ var r={}; try{ r.bubble=(typeof bubbleItems==='function')?bubbleItems().map(function(x){return x.id;}):null; }catch(e){ r.bubbleErr=String(e); } try{ r.cmdHasInsert=(typeof cmdMatches==='function')?cmdMatches().some(function(x){return /^ins:/.test(x.id);}):null; }catch(e){ r.cmdErr=String(e); } try{ r.previewOnBtn=document.getElementById('preview-on'); }catch(_){} var zs=document.getElementById('zen-save'); r.zenSaveHidden= zs? zs.classList.contains('hidden') : null; return JSON.stringify(r); })()"));
  }
  // 编辑档基线
  await gotoMode('edit');
  const wEdit = await writeCaps(); log('  [编辑档写入能力] ' + JSON.stringify(wEdit));
  ok(Array.isArray(wEdit.bubble) && wEdit.bubble.indexOf('save') >= 0, 'P4-0 编辑档气泡环含 save', JSON.stringify(wEdit.bubble));
  ok(wEdit.cmdHasInsert === true, 'P4-1 编辑档命令面板含「插入」分组');
  ok(wEdit.zenSaveHidden === false, 'P4-2 编辑档 #zen-save 显示');
  // Markdown 档
  await gotoMode('markdown');
  const wMd = await writeCaps(); log('  [Markdown 档写入能力] ' + JSON.stringify(wMd));
  ok(Array.isArray(wMd.bubble) && wMd.bubble.indexOf('save') >= 0, 'P4-3 ★ Markdown 档气泡环含 save（写入能力不清零，裁决 ⑥）', JSON.stringify(wMd.bubble));
  ok(wMd.cmdHasInsert === true, 'P4-4 ★ Markdown 档命令面板「插入」分组仍在列（剥编辑增强非写入能力）');
  ok(wMd.zenSaveHidden === false, 'P4-5 ★ Markdown 档 #zen-save 显示（裁决 ⑤）');
  // 预览档对照：两者都清零
  await gotoMode('preview');
  const wPv = await writeCaps(); log('  [预览档写入能力] ' + JSON.stringify(wPv));
  ok(Array.isArray(wPv.bubble) && wPv.bubble.indexOf('save') < 0, 'P4-6 预览档气泡环不含 save（对照）', JSON.stringify(wPv.bubble));
  ok(wPv.cmdHasInsert === false, 'P4-7 预览档命令面板不含「插入」分组（对照）');
  ok(wPv.zenSaveHidden === true, 'P4-8 预览档 #zen-save 隐藏（对照）');

  // =====================================================================
  // P5. 18 主题走查
  // =====================================================================
  log('\n--- P5. 18 主题走查（thumb 可辨 / 文字可读 / 段宽三等分）---');
  await gotoMode('edit'); // 用编辑档（#btn-preview 可见，观察完整）
  const rows = [];
  let themeFail = 0;
  for (const tid of THEMES18) {
    await ev("(function(){ try{ pickTheme(" + JSON.stringify(tid) + ", {clientX:600, clientY:400}); }catch(e){} return 1; })()");
    await sleep(90);
    const snap = JSON.parse(await ev("(function(){ var s=document.getElementById('mode-seg'); var t=s.querySelector('.mode-thumb'); var opt=s.querySelector('.mode-opt'); var cs=getComputedStyle(s), ct=getComputedStyle(t), co=getComputedStyle(opt); var rs=s.getBoundingClientRect(), rt=t.getBoundingClientRect(); var applied=document.body.getAttribute('data-theme')||document.documentElement.getAttribute('data-theme'); return JSON.stringify({ applied:applied, segBg:cs.backgroundColor, thumbBg:ct.backgroundColor, segBorder:cs.borderTopColor, thumbShadow:ct.boxShadow!=='none', optColor:co.color, optFs:co.fontSize, ratio:+(rt.width/rs.width).toFixed(3) }); })()"));
    const bad = [];
    if (snap.thumbBg === snap.segBg) bad.push('thumb 与段底同色');
    if (!snap.thumbShadow) bad.push('thumb 无阴影');
    if (Math.abs(snap.ratio - 1 / 3) >= 0.03) bad.push('thumb 非三等分');
    if (snap.optFs !== '12px') bad.push('字号漂移 ' + snap.optFs);
    if (!snap.segBg || snap.segBg === 'rgba(0, 0, 0, 0)') bad.push('段底透明');
    if (bad.length) themeFail++;
    rows.push('    ' + (bad.length ? '\u2717' : '\u2713') + ' ' + tid.padEnd(10) + ' seg=' + snap.segBg + ' thumb=' + snap.thumbBg + ' ratio=' + snap.ratio + (bad.length ? '  ← ' + bad.join('; ') : ''));
  }
  rows.forEach((r) => log(r));
  ok(themeFail === 0, 'P5-0 ★ 18 主题全部：thumb 可辨 + 有阴影 + 段宽三等分 + 字号 12px', '异常主题数=' + themeFail);

  // =====================================================================
  // P6. 旧值归一（端到端实证）—— 唯一真源 normalizeMode 的真机链路覆盖
  // =====================================================================
  // ★ v2.19 lit-sweep：本批把全部探针里「进预览档」的 setMode('read') 改成了 setMode('preview')，
  //   归一 shim 便只剩「隐式依赖」。此处显式喂**旧值** 'read'（模拟老代码 / 老调用方），
  //   把「normalizeMode 向后兼容」从**推断**升级为**真机端到端实证**
  //   （真源运行时单测另见 _check_v219_b3.js §S1-5 的 new Function 提取钉）。
  log('\n--- P6. 旧值归一（端到端）：setMode(\'read\') → preview ---');
  {
    // 前置：先落到一个**不同于 preview** 的档，确保后面「变为 preview」是真变更而非 no-op
    await gotoMode('edit');
    const pre = JSON.parse(await ev("(function(){ return JSON.stringify({ mode: (typeof mode!=='undefined'?mode:null), dataMode: document.getElementById('mode-seg').dataset.mode }); })()"));
    ok(pre.mode === 'edit' && pre.dataMode === 'edit', 'P6-0 前置：先落到编辑档（保证后续归一为真变更，非 no-op）', JSON.stringify(pre));
    // ★ 故意喂旧值 'read' —— A 类清扫后全仓仅此一处显式旧值 setMode 调用，**请勿「顺手统一」改成 'preview'**，
    //   改了等于删掉这条端到端迁移测试。setMode 首行 normalizeMode('read') → 'preview'。
    await ev("(async function(){ await setMode('read'); return 1; })()");
    await poll("document.getElementById('mode-seg').dataset.mode==='preview'", 3000);
    const post = JSON.parse(await ev("(function(){ return JSON.stringify({ mode: (typeof mode!=='undefined'?mode:null), dataMode: document.getElementById('mode-seg').dataset.mode }); })()"));
    ok(post.mode === 'preview', 'P6-1 ★ 端到端：setMode(\'read\') 后渲染层内部 mode 归一为 \'preview\'', 'mode=' + post.mode);
    ok(post.dataMode === 'preview', 'P6-2 ★ 端到端：setMode(\'read\') 后 #mode-seg[data-mode] 同步为 \'preview\'', 'data-mode=' + post.dataMode);
  }

  // -------- 复原 --------
  log('\n--- 复原 ---');
  await ev("(function(){ try{ pickTheme('paper', {clientX:600, clientY:400}); }catch(_){} try{ setMode('preview'); }catch(_){} var st=document.getElementById('b3-notrans'); if(st) st.remove(); return 1; })()");
  await sleep(150);

  log('\n============================================');
  log('  v2.19 B7 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  log('============================================');
  try { fs.writeFileSync(OUT, lines.join('\n'), 'utf8'); } catch (_) {}
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('PROBE ERROR:', e && e.message); try { fs.writeFileSync(OUT, lines.join('\n') + '\nPROBE ERROR: ' + (e && e.message), 'utf8'); } catch (_) {} process.exit(1); });
