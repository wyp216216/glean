/* ============================================================================
 * _probe_v33_a1.js —— v3.3 REQ #1（编辑态编辑区默认占满主界面）真机行为探针
 *
 * 对**真实启动**的应用走 CDP 断言（零第三方依赖，用 Node 原生 WebSocket）。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + CDP 端口。
 *
 * ── 判据的纸面期望值（先算再断言，不靠「看起来差不多」）────────────────────
 * 样式事实（styles.css）：`* { box-sizing: border-box; }`；`#reader` 无 padding，
 * 是 `flex:1; overflow-y:auto` 的确定高度滚动容器；`#content` 是它的块级子元素，
 * `margin: 0 auto; padding: 48px 48px 96px;`，本批追加 `max-width:none; min-height:100%`。
 *
 * ① 预览档（阅读版心）：`max-width: min(--content-max, 100% - 64px)`
 *    → 期望宽 = min(720, readerW − 64)（默认「标准」档 720；跑前先读实际 --content-max 再算）
 * ② 编辑档（本批）：border-box + max-width:none + width:auto + margin 0
 *    → 期望宽 = containing block 宽 = readerW（**精确相等**，容差只留给亚像素舍入 ±2）
 *    → 视觉左/右留白 = #content 自身 padding 48px（不是版心）
 * ③ 编辑档高度：min-height:100% 的百分比基准 = #reader 内容框高（flex 确定高度）
 *    → 期望高 ≥ readerH − 2（单行文档也必须撑满，这就是「塌成一条」的反证）
 * ④ 预览档高度：本批的 min-height 只挂 .wysiwyg-editing，回预览必须回落
 *    → 单行文档期望高 ≈ 48 + 行高 + 96 ≈ 200，必须显著小于 readerH（< readerH − 40）
 * ⑤ 双栏态（body[data-columns='2']，特异性 (1,1,1) 高于本批 (1,1,0)）：
 *    → 期望宽 = min(--content-max, (readerW − 112)/2) × 2 + 48（仍受版心管控 = 不回归）
 *    → 且 reader.scrollWidth ≤ clientWidth + 1（不产生横向滚动）
 *
 * ── 环境口径（两条实测教训，改之前先读）─────────────────────────────────
 * ★ 不用 Emulation.setDeviceMetricsOverride 压视口：实测压到 1440×900 后 readerW 只剩 714
 *   ——(a) 低于双栏断点 792，双栏组直接 SKIP；(b) readerW−64 与版心 720 只差 −70，
 *   「占满」和「本来就窄」分不清 = 假绿温床。改用**真实窗口**（实测 2560 宽 → readerW 2000+），
 *   版心与可用宽拉开 1000px 以上，判据才有牙。
 * ★ 量宽前先 `setAiPaneState('hidden')`：v3.2 REQ #8「进预览自动折叠 AI 栏」会在
 *   preview ⇄ edit 切换时改变 readerW（实测差 70px），跨相位比宽度会失真。
 *   AI 栏先置 hidden → previewAiFoldState('hidden') 仍是 hidden，切换不再动宽度。
 *
 * 分组：A 预览档基线（不回归的参照面）→ B 编辑档占满（宽度/高度/描边/无横向滚动）
 *      → C 双栏态不回归 → D 回预览档（宽度回落 + min-height 不泄漏）
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9446);
const BOOTSTRAP_LIB = process.argv.indexOf('--bootstrap-lib') >= 0;
const LIB_PATH = argOf('--lib-path') || '';

let pass = 0, fail = 0, skips = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function skip(label, why) { skips++; console.log('  [SKIP] ' + label + ' —— ' + why); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const J = (o) => JSON.stringify(o);
const r2 = (n) => Math.round(Number(n) * 100) / 100;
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
  const ready = await poll("typeof setMode === 'function' && typeof openFile === 'function' && !!document.getElementById('content') && !!window.api", true, 30000);
  if (!ready) throw new Error('页面未就绪（renderer 未加载完）');
  ok(true, '前置：renderer 就绪（setMode / openFile / #content / api 可达）');

  // ---- 用真实窗口，不压视口（见文件头「环境口径」第 1 条）；AI 栏先置 hidden 锁死宽度 ----
  await ev("setAiPaneState('hidden')");
  await sleep(400);
  const env0 = JSON.parse(await ev('JSON.stringify({iw:window.innerWidth,ih:window.innerHeight,ai:String((document.getElementById("ai-pane")||{}).className||"")})'));
  console.log('  实测窗口 ' + env0.iw + '×' + env0.ih + '，AI 栏已置 hidden（切档不再改 readerW）');

  // ---- 临时库 + 单行 seed 文档（隔离 profile 无库；min-height 塌陷必须在「只有一行」时验）----
  const SEED_SUB = '_v33a1probe';
  async function ensureLib() {
    let libs = await ev('window.api.listLibraries()');
    let active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    if (active && active.exists) return active;
    if (!BOOTSTRAP_LIB || !LIB_PATH) return null;
    const boot = await ev('window.api.addLibrary({create:{parentPath:' + J(path.dirname(LIB_PATH))
      + ',name:' + J(path.basename(LIB_PATH)) + ",scene:'daily'}}).then(function(r){return JSON.stringify(r);}).catch(function(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});})");
    const B = JSON.parse(boot);
    if (!B || B.ok !== true) return null;
    await ev('(async function(){ await loadLibraries(); activeLibId=' + J(B.activeId)
      + '; currentRel=null; expanded.clear(); await refresh(); renderTree(); return 1; })()');
    await sleep(400);
    libs = await ev('window.api.listLibraries()');
    active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    return active && active.exists ? active : null;
  }
  // Windows 上主进程可能正读这些文件（索引 / 搜索）→ 直接 unlink 会 EBUSY。重试即可。
  async function rmDir(p) {
    for (let i = 0; i < 10; i++) {
      try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 60 }); return true; }
      catch (e) {
        if (i === 9) { console.log('  [warn] 临时目录删不掉（不影响断言结论）：' + e.message); return false; }
        await sleep(150);
      }
    }
    return false;
  }

  const bootLib = await ensureLib();
  if (!bootLib) throw new Error('无活动库（隔离态需 --bootstrap-lib 自建临时库）');
  ok(true, '★ 前置：活动库就位（隔离 profile 由本探针自建，不碰真实用户库）', String(bootLib.path || ''));

  const SEEDABS = path.join(String(bootLib.path), SEED_SUB, 'one-line.md');
  fs.mkdirSync(path.dirname(SEEDABS), { recursive: true });
  // ★ 只有一行正文：这是「编辑面塌成一条」的最小复现样本（内容多了高度断言就没有牙）。
  fs.writeFileSync(SEEDABS, '# v33a1\n\n单行内容。\n', 'utf8');
  await ev('(async function(){ await refresh(); renderTree(); return 1; })()');
  await sleep(300);

  const rel = SEED_SUB + '/one-line.md';
  await ev('openFile(' + J(rel) + ')');
  const opened = await poll("mode === 'preview' && !document.getElementById('content').classList.contains('hidden')", true, 15000);
  ok(opened, '前置：文档已打开且处于预览档（#content 可见）', rel);
  if (!opened) throw new Error('文档未能打开到预览态，后续断言无意义');

  // 统一量测：一次往返取全部几何/计算样式（口径单点，避免各条各写一遍选择器）
  const METRICS = "(function(){var c=document.getElementById('content'),r=document.getElementById('reader');"
    + "var cr=c.getBoundingClientRect(),cs=getComputedStyle(c);"
    + "return JSON.stringify({editing:c.classList.contains('wysiwyg-editing'),mode:String(mode||''),"
    + "cw:Math.round(cr.width*100)/100,ch:Math.round(cr.height*100)/100,"
    + "rw:r.clientWidth,rh:r.clientHeight,rsw:r.scrollWidth,rsh:r.scrollHeight,"
    + "maxW:String(cs.maxWidth),minH:String(cs.minHeight),padL:cs.paddingLeft,padR:cs.paddingRight,"
    + "outStyle:cs.outlineStyle,outW:cs.outlineWidth,outOff:cs.outlineOffset,"
    + "contentMax:String(getComputedStyle(document.documentElement).getPropertyValue('--content-max')).trim(),"
    + "cols:String(document.body.dataset.columns||'')});})()";
  const M = async () => JSON.parse(await ev(METRICS));

  // 编辑态提示的**几何**判据（M1 整改：验收标准 4 要的是「描边仍环绕整个编辑面」，
  //   computed 的 outline 属性只能证明「声明在」，证明不了「看得见」。#reader 是 overflow:auto
  //   的卷动容器，画在 border box 之外的东西一律被裁 —— 这里直接比几何。）
  //   halo = 视觉提示的实际外扩量：outline 画在 border box 外（offset + width）；
  //          inset box-shadow 画在内部（不越界，halo=0）。
  const GEO = "(function(){var c=document.getElementById('content'),r=document.getElementById('reader');"
    + "r.scrollTop=0;"                                          // 判「四边可见」必须在滚到顶部时量
    + "var cr=c.getBoundingClientRect(),rr=r.getBoundingClientRect(),cs=getComputedStyle(c);"
    + "var ow=parseFloat(cs.outlineWidth)||0,off=parseFloat(cs.outlineOffset)||0;"
    + "var hasOutline=cs.outlineStyle!=='none'&&ow>0;"
    + "var halo=hasOutline?off+ow:0;"
    + "var vl=rr.left+r.clientLeft,vt=rr.top+r.clientTop,vr=vl+r.clientWidth,vb=vt+r.clientHeight;"
    + "var ol=cr.left-halo,ot=cr.top-halo,orr=cr.right+halo,ob=cr.bottom+halo;"
    + "return JSON.stringify({hasOutline:hasOutline,style:String(cs.outlineStyle),ow:ow,off:off,halo:halo,"
    + "boxShadow:String(cs.boxShadow),"
    + "over:{l:Math.round((vl-ol)*10)/10,t:Math.round((vt-ot)*10)/10,r:Math.round((orr-vr)*10)/10,b:Math.round((ob-vb)*10)/10},"
    + "clipped:{l:ol<vl-0.5,t:ot<vt-0.5,r:orr>vr+0.5,b:ob>vb+0.5}});})()";
  const G = async () => JSON.parse(await ev(GEO));

  // ==========================================================================
  console.log('\n========== A. 预览档基线（不回归的参照面） ==========');
  const A = await M();
  const CM = parseFloat(A.contentMax) || 720;          // --content-max 四档解析值（默认「标准」720）
  const EXPECT_PREVIEW_W = Math.min(CM, A.rw - 64);    // 纸面期望：min(版心, 100% - 64)
  ok(A.editing === false && A.maxW !== 'none',
    'A1 \u2605 预览档未挂 .wysiwyg-editing 且 max-width 仍是消费式 min()（本批没污染阅读档）',
    'maxW=' + A.maxW);
  ok(Math.abs(A.cw - EXPECT_PREVIEW_W) <= 2,
    'A2 \u2605 预览宽 = min(版心 ' + CM + ', readerW−64) = ' + r2(EXPECT_PREVIEW_W) + '（阅读版心原样生效）',
    'cw=' + A.cw + ' rw=' + A.rw);
  ok(A.ch < A.rh - 40,
    'A3 预览档高度不受 min-height 影响（单行文档 ' + A.ch + 'px，远小于 readerH）', 'rh=' + A.rh);
  // 假绿护栏：版心与可用宽必须拉得开，否则 B 组「占满」与「本来就窄」分不清
  const GAP = (A.rw - 64) - CM;
  ok(GAP > 40, 'A4 \u2605 前置：readerW−64 与版心差 ' + r2(GAP) + 'px > 40（拉开差距，判据才有判别力）');

  // ==========================================================================
  console.log('\n========== B. 编辑档：编辑区占满主界面（REQ #1 主体） ==========');
  await ev("setMode('edit')");
  const editOn = await poll("document.getElementById('content').classList.contains('wysiwyg-editing')", true, 15000);
  ok(editOn, 'B0 进编辑档 → .wysiwyg-editing 已挂上（本批选择器的作用对象）');
  const B = await M();
  ok(B.rw === A.rw,
    'B0b 前置：切档前后 readerW 不变（AI 栏已锁 hidden，跨相位比宽度才成立）',
    'A=' + A.rw + ' B=' + B.rw);
  ok(B.maxW === 'none',
    'B1 \u2605 编辑档 max-width 计算值 = none（--content-max 四档对编辑面失效，验收标准 1）',
    'maxW=' + B.maxW);
  ok(Math.abs(B.cw - B.rw) <= 2,
    'B2 \u2605\u2605 编辑宽 = readerW（border-box + width:auto 填满，纸面期望精确相等）',
    'cw=' + B.cw + ' rw=' + B.rw + ' 差=' + r2(B.cw - B.rw));
  ok(B.cw > A.cw + 100,
    'B3 \u2605 编辑宽比预览宽多出 ' + r2(B.cw - A.cw) + 'px > 100（真·变宽，不是「两边本来一样宽」的假绿）',
    'edit=' + B.cw + ' preview=' + A.cw);
  ok(B.ch >= B.rh - 2,
    'B4 \u2605\u2605 编辑面高 ≥ readerH − 2（min-height:100% 生效：单行内容也撑满，不塌成一条，验收标准 2）',
    'ch=' + B.ch + ' rh=' + B.rh);
  const geo = await G();
  ok(geo.hasOutline || /inset/.test(geo.boxShadow),
    'B5 \u2605 「现在可编辑」的提示没丢（dashed outline 或 inset box-shadow 至少一生效）',
    J({ outline: geo.style, boxShadow: geo.boxShadow.slice(0, 40) }));
  ok(!geo.clipped.l && !geo.clipped.t && !geo.clipped.r && !geo.clipped.b,
    'B5b \u2605\u2605 提示的四条边都在 #reader 可视区内（getBoundingClientRect ± halo ⊆ reader client 框）',
    J({ halo: geo.halo, 越界: geo.over, clipped: geo.clipped }));
  ok(B.padL === '48px' && B.padR === '48px',
    'B6 左右保留 48px padding（占满的是外框，正文不贴边）', B.padL + '/' + B.padR);
  ok(B.rsw <= B.rw + 1,
    'B7 \u2605 无横向滚动（reader.scrollWidth ≤ clientWidth + 1）', 'rsw=' + B.rsw + ' rw=' + B.rw);

  // ==========================================================================
  console.log('\n========== C. 双栏态不回归（验收标准 5：仍受版心管控、不溢出） ==========');
  const canCols = await ev('columnsAvailable()');   // 断点真源就在 renderer（COLS_MIN_WIDTH），不在这里抄常数
  if (!canCols) {
    skip('C1~C3 双栏态', 'columnsAvailable() = false（readerW ' + B.rw + ' 未达双栏断点），双栏开不起来');
  } else {
    await ev("(function(){ settings.columns=2; applyColumns(); return 1; })()");
    await sleep(300);
    const C2 = await M();
    const EXPECT_DUAL_W = Math.min(CM, (C2.rw - 64 - 48) / 2) * 2 + 48;   // 纸面：栏宽 = min(版心, 可用/2 − 24)
    ok(C2.cols === '2', 'C1 已切到双栏态（body[data-columns=2]）', 'cols=' + C2.cols);
    ok(Math.abs(C2.cw - EXPECT_DUAL_W) <= 2,
      'C2 \u2605 双栏宽 = min(版心 ' + CM + ', (readerW−112)/2)×2+48 = ' + r2(EXPECT_DUAL_W)
      + '（(1,1,1) 仍压过本批 (1,1,0)：分栏态语义不变）', 'cw=' + C2.cw);
    ok(C2.rsw <= C2.rw + 1,
      'C3 \u2605 双栏 + 编辑态无横向滚动（验收标准 5 的溢出断言）', 'rsw=' + C2.rsw + ' rw=' + C2.rw);
    await ev("(function(){ settings.columns=1; applyColumns(); return 1; })()");
    await sleep(250);
  }

  // ==========================================================================
  console.log('\n========== D. 回预览档：宽度回落 + min-height 不泄漏（验收标准 3） ==========');
  await ev("setMode('preview')");
  const back = await poll("!document.getElementById('content').classList.contains('wysiwyg-editing')", true, 15000);
  ok(back, 'D0 退出编辑档 → .wysiwyg-editing 已摘除');
  const D = await M();
  ok(D.maxW !== 'none' && D.maxW === A.maxW,
    'D1 \u2605 预览档 max-width 回到消费式 min() 且与基线逐字一致（编辑态全宽零残留，验收标准 3）',
    'maxW=' + D.maxW);
  ok(Math.abs(D.cw - Math.min(CM, D.rw - 64)) <= 2,
    'D2 \u2605 预览宽回落到 ' + r2(Math.min(CM, D.rw - 64)) + '（版心重新接管）', 'cw=' + D.cw + ' rw=' + D.rw);
  ok(D.cw < B.cw - 100,
    'D3 预览宽比编辑宽少 ' + r2(B.cw - D.cw) + 'px > 100（宽度回落在行为上可见，不只是计算值变化）',
    'preview=' + D.cw + ' edit=' + B.cw);
  ok(D.ch < D.rh - 40,
    'D4 \u2605 min-height 未泄漏到预览档（单行文档高 ' + D.ch + 'px，远小于 readerH ' + D.rh + '）');
  ok(D.minH === A.minH,
    'D5 预览档 min-height 计算值与编辑前基线一致（本批 min-height 只挂编辑态载体类）',
    'A=' + A.minH + ' D=' + D.minH);

  // ---- 收尾：删临时库内子目录（绝不碰真实用户库）+ 还原 AI 栏 ----
  await rmDir(path.join(String(bootLib.path), SEED_SUB));
  try { await ev("(function(){ setAiPaneState('expanded'); return 1; })()"); } catch (_) {}
  try { await ev('(async function(){ await refresh(); renderTree(); return 1; })()'); } catch (_) {}

  console.log('\n============================================');
  console.log('  v3.3 REQ #1 真机探针：' + pass + ' 通过 / ' + fail + ' 失败 / ' + skips + ' SKIP');
  console.log('============================================');
  if (fail) { console.log('失败明细：'); fails.forEach((f) => console.log('  - ' + f)); }
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.error('\n探针异常终止：' + (e && e.stack || e));
  process.exit(2);
});
