/* ============================================================================
 * _probe_v213_mmd.js —— v2.13 mermaid「图/码切换」真机 UI 断言探针
 *
 * 这是什么：对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）
 *   走 Chrome DevTools Protocol 驱动，断言：主进程 renderMarkdown 的 mermaid 分支（经真实
 *   file:preview IPC）、渲染层 enhanceMermaid 的图/码两视图、幂等、失败回退、两处挂钩。
 *   ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、保活。零第三方依赖（Node 原生 http + 全局 WebSocket）。
 *
 * 驱动方式：renderer.js 是无打包器经典脚本 —— 顶层 function 上挂 window、顶层 let/const 落全局
 *   词法环境，故可用 Runtime.evaluate **按名直呼内部函数**：enhanceMermaid / mermaidSetView；
 *   并可直接读写 previewPaneEl / contentEl。
 *
 * ── 运行配方（承 _probe_v213_toolui.js 的 5 个坑，缺一步跑不通）──────────────────
 *   1) shell 预设 ELECTRON_RUN_AS_NODE=1 → 必须 `env -u ELECTRON_RUN_AS_NODE` 起 app。
 *   2) 必须带 `--remote-debugging-port=9333`（本探针固定连 9333）。
 *   3) 连不上 127.0.0.1（ECONNREFUSED）→ 在**沙箱外**跑（app 未起时亦表现为连不上，先看 app 起没起）。
 *   4) 前台约 57s 被 SIGTERM → 后台任务 + 输出重定向到文件（勿用 `| tail` 管道，会丢输出）。
 *   5) 无 compositor 环境 CSS 过渡永不推进 → setup 前置 `document.body.dataset.reducedMotion='on'`，
 *      让 open/close 等状态同步落定（本次 mermaid 渲染不依赖过渡，但沿用同一稳定化前提）。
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

// ---- 语料 ----
const MD_SHORT = '# 图\n\n```mermaid\ngraph TD\nA-->B\n```\n';
const MD_LONG = '# 长图\n\n```mermaid\n' + 'graph TD\n' + Array.from({ length: 14 }, (_, i) => 'N' + i + '-->N' + (i + 1)).join('\n') + '\n```\n';
const MD_BAD = '# 坏图\n\n```mermaid\ngraph TD\nA[Unclosed\n```\n';
const MD_PLAIN = '# 普通代码\n\n```js\nconst a = 1;\nconsole.log(a);\n```\n';

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = list.find((t) => t.type === 'page');
  if (!page) throw new Error('no page target: ' + JSON.stringify(list));
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('ws error'))); });
  function send(method, params) {
    return new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  }
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300) + ' :: ' + expr.slice(0, 120));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 4000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(150);
    }
    return false;
  }

  await send('Runtime.enable', {});
  const ready = await poll("typeof enhanceMermaid === 'function' && !!el('content') && typeof previewPaneEl !== 'undefined'", true, 25000);
  if (!ready) throw new Error('页面未就绪：enhanceMermaid / contentEl / previewPaneEl 不可达');
  console.log('renderer 就绪（mermaid 相关内部符号可达）');

  // ---------- 0. 稳定化前置 + 错误/CSP 采集器 ----------
  console.log('\n===== 0. 准备（减动效稳定化 / 错误与 CSP 采集 / 存档原 DOM）=====');
  await ev("document.body.dataset.reducedMotion = 'on'; 1");
  await ev("(function(){window.__mmdErrs=[];window.__cspV=[];"
    + "window.addEventListener('error',function(e){window.__mmdErrs.push(String((e&&e.message)||e));});"
    + "window.addEventListener('securitypolicyviolation',function(e){window.__cspV.push(e.violatedDirective+' :: '+e.blockedURI);});return 1;})()");
  ok(true, '前置：减动效总闸已开（无合成器环境过渡不推进）');
  const origPreview = await ev("previewPaneEl.innerHTML");
  const origContent = await ev("contentEl.innerHTML");
  ok(await ev("!!el('content') && typeof previewPaneEl !== 'undefined' && typeof contentEl !== 'undefined'"),
    '前置：previewPaneEl / contentEl 可达（在渲染进程作用域内判定）');

  // ---------- A. 主进程 renderMarkdown mermaid 分支（经真实 file:preview IPC） ----------
  console.log('\n===== A. 主进程 renderMarkdown：mermaid 分支 + 顺序（经真实 IPC）=====');
  const htmlShort = await ev('window.api.previewFile(' + JSON.stringify(MD_SHORT) + ').then(function(r){return r&&r.ok?r.html:\'\';})');
  ok(String(htmlShort).indexOf('class="md-mermaid"') >= 0, 'A1 短 mermaid → 输出 md-mermaid', String(htmlShort).slice(0, 90));
  ok(String(htmlShort).indexOf('language-mermaid') >= 0, 'A2 code 带 language-mermaid');
  const htmlLong = await ev('window.api.previewFile(' + JSON.stringify(MD_LONG) + ').then(function(r){return r&&r.ok?r.html:\'\';})');
  ok(String(htmlLong).indexOf('class="md-mermaid"') >= 0, 'A3 ★ 长 mermaid(>80字符) 仍输出 md-mermaid（未掉高亮分支）');
  ok(String(htmlLong).indexOf('hljs language-') < 0, 'A4 ★ 长 mermaid 未被 highlightAuto 猜成别的语言');
  const htmlPlain = await ev('window.api.previewFile(' + JSON.stringify(MD_PLAIN) + ').then(function(r){return r&&r.ok?r.html:\'\';})');
  ok(String(htmlPlain).indexOf('md-mermaid') < 0, 'A5 对照：普通 js 块不产 md-mermaid');
  ok(String(htmlPlain).indexOf('hljs') >= 0 || String(htmlPlain).indexOf('language-js') >= 0, 'A6 对照：普通 js 块仍走 hljs 高亮', String(htmlPlain).slice(0, 80));

  // ---------- B. 预览态：增强 → 图渲染 → 默认视图 = 图 ----------
  console.log('\n===== B. 预览态 enhanceMermaid：包裹 + 图渲染 + 默认视图 =====');
  await ev("previewPaneEl.innerHTML = " + JSON.stringify(htmlShort) + "; enhanceMermaid(previewPaneEl); 1");
  await poll("!!previewPaneEl.querySelector('.md-mermaid-graph svg')", true, 20000);
  const bdiag = await ev("(function(){var w=previewPaneEl.querySelector('.md-mermaid-wrap');"
    + "var g=previewPaneEl.querySelector('.md-mermaid-graph');var e=previewPaneEl.querySelector('.md-mermaid-err');"
    + "return JSON.stringify({wrap:!!w,mmd:w?w.dataset.mmd:null,gSvg:!!(g&&g.querySelector('svg')),"
    + "err:e&&!e.hidden?e.textContent:'',csp:window.__cspV,errs:window.__mmdErrs});})()");
  console.log('  [diag] 预览增强诊断 = ' + bdiag);
  const Bd = JSON.parse(bdiag);
  ok(Bd.wrap, 'B1 pre.md-mermaid 被包裹为 .md-mermaid-wrap');
  ok(Bd.mmd === '1', 'B2 wrap data-mmd=1（幂等标记）');
  ok(await ev("previewPaneEl.querySelector('pre.md-mermaid').dataset.mmd") === '1', 'B3 pre 带 data-mmd=1');
  ok(Bd.gSvg, 'B4 ★ 图渲染成功：graph 容器出现 <svg>');
  ok(await ev("previewPaneEl.querySelectorAll('.md-mermaid-wrap').length") === 1, 'B5 恰 1 个 wrap');
  const btnTexts = await ev("JSON.stringify(Array.from(previewPaneEl.querySelectorAll('.md-mermaid-btn')).map(function(b){return b.textContent;}))");
  ok(btnTexts === '["码","图"]', 'B6 工具条两枚按钮：码 / 图', btnTexts);
  ok(await ev("!previewPaneEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'B7 默认视图 = 图（无 .is-code）');
  ok(await ev("getComputedStyle(previewPaneEl.querySelector('pre.md-mermaid')).display === 'none'"), 'B8 默认码视图 display:none');
  ok(await ev("getComputedStyle(previewPaneEl.querySelector('.md-mermaid-graph')).display !== 'none'"), 'B9 默认图视图可见');
  ok(await ev("previewPaneEl.querySelector('.md-mermaid-btn[aria-pressed=\"true\"]').textContent") === '图', 'B10 aria-pressed=true 落在「图」');
  ok(await ev("previewPaneEl.querySelector('.md-mermaid-btn[aria-pressed=\"false\"]').textContent") === '码', 'B11 aria-pressed=false 落在「码」');

  // ---------- C. 点「码」→ 源码可见 / 图隐藏 ----------
  console.log('\n===== C. 点「码」：源码可见 / 图隐藏 =====');
  await ev("previewPaneEl.querySelectorAll('.md-mermaid-btn')[0].click(); 1");
  ok(await ev("previewPaneEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'C1 点「码」→ wrap 加 .is-code');
  ok(await ev("getComputedStyle(previewPaneEl.querySelector('pre.md-mermaid')).display !== 'none'"), 'C2 码视图可见');
  ok(await ev("getComputedStyle(previewPaneEl.querySelector('.md-mermaid-graph')).display === 'none'"), 'C3 图视图隐藏');
  ok(await ev("previewPaneEl.querySelector('.md-mermaid-btn[aria-pressed=\"true\"]').textContent") === '码', 'C4 aria-pressed 转到「码」');
  ok(await ev("previewPaneEl.querySelector('pre.md-mermaid code').textContent.indexOf('graph TD') >= 0"), 'C5 码视图保留原始源码');

  // ---------- D. 点「图」→ svg 回来 ----------
  console.log('\n===== D. 点「图」：回到图视图 =====');
  await ev("previewPaneEl.querySelectorAll('.md-mermaid-btn')[1].click(); 1");
  ok(await ev("!previewPaneEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'D1 点「图」→ 回图视图');
  ok(await ev("!!previewPaneEl.querySelector('.md-mermaid-graph svg')"), 'D2 svg 仍在（未销毁）');
  ok(await ev("previewPaneEl.querySelector('.md-mermaid-btn[aria-pressed=\"true\"]').textContent") === '图', 'D3 aria-pressed 转回「图」');

  // ---------- E. 幂等：重复 enhanceMermaid 不重复包裹 ----------
  console.log('\n===== E. 幂等（data-mmd）=====');
  await ev("enhanceMermaid(previewPaneEl); enhanceMermaid(previewPaneEl); 1");
  ok(await ev("previewPaneEl.querySelectorAll('.md-mermaid-wrap').length") === 1, 'E1 ★ 重复增强仍恰 1 个 wrap');
  ok(await ev("previewPaneEl.querySelectorAll('.md-mermaid-bar').length") === 1, 'E2 工具条未重复插入');

  // ---------- F. 失败回退：非法 mermaid → 停在码视图 + 错误行 + 无未捕获异常 ----------
  console.log('\n===== F. 失败回退（非法 mermaid）=====');
  const htmlBad = await ev('window.api.previewFile(' + JSON.stringify(MD_BAD) + ').then(function(r){return r&&r.ok?r.html:\'\';})');
  ok(String(htmlBad).indexOf('md-mermaid') >= 0, 'F1 非法块仍输出 md-mermaid（主进程不拦，交渲染层兜底）');
  await ev("previewPaneEl.innerHTML = " + JSON.stringify(htmlBad) + "; enhanceMermaid(previewPaneEl); 1");
  await poll("(function(){var e=previewPaneEl.querySelector('.md-mermaid-err');return !!(e&&!e.hidden);})()", true, 20000);
  const fdiag = await ev("(function(){var e=previewPaneEl.querySelector('.md-mermaid-err');var w=previewPaneEl.querySelector('.md-mermaid-wrap');"
    + "return JSON.stringify({errShown:e?!e.hidden:false,errTxt:e?e.textContent:'',isCode:w?w.classList.contains('is-code'):false,"
    + "errs:window.__mmdErrs.length,csp:window.__cspV});})()");
  console.log('  [diag] 失败回退诊断 = ' + fdiag);
  const Fd = JSON.parse(fdiag);
  ok(Fd.errShown, 'F2 ★ 非法 → 错误行可见');
  ok(String(Fd.errTxt).indexOf('图表渲染失败') >= 0, 'F3 错误行文案含「图表渲染失败」', Fd.errTxt);
  ok(Fd.isCode, 'F4 ★ 失败回退停在「码」视图');
  ok(await ev("getComputedStyle(previewPaneEl.querySelector('pre.md-mermaid')).display !== 'none'"), 'F5 失败后码视图可见（不留白块）');
  ok(Fd.errs === 0, 'F6 ★ 无未捕获异常', 'errs=' + Fd.errs + ' ' + JSON.stringify(Fd.csp));

  // ---------- G. 阅读态挂钩：#content 同一套两视图 ----------
  console.log('\n===== G. 阅读态挂钩（#content）=====');
  await ev("contentEl.innerHTML = " + JSON.stringify(htmlShort) + "; enhanceMermaid(contentEl); 1");
  await poll("!!contentEl.querySelector('.md-mermaid-graph svg')", true, 20000);
  ok(await ev("!!contentEl.querySelector('.md-mermaid-wrap')"), 'G1 阅读态 wrap 存在');
  ok(await ev("!!contentEl.querySelector('.md-mermaid-graph svg')"), 'G2 ★ 阅读态图渲染成功（svg 在场）');
  ok(await ev("getComputedStyle(contentEl.querySelector('pre.md-mermaid')).display === 'none'"), 'G3 阅读态默认视图 = 图（码隐藏）');
  await ev("contentEl.querySelectorAll('.md-mermaid-btn')[0].click(); 1");
  ok(await ev("contentEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'G4 阅读态切「码」生效');
  ok(await ev("getComputedStyle(contentEl.querySelector('pre.md-mermaid')).display !== 'none'"), 'G5 阅读态码视图可见');
  await ev("contentEl.querySelectorAll('.md-mermaid-btn')[1].click(); 1");
  ok(await ev("!contentEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'G6 阅读态切回「图」');

  // ---------- H. CSP 汇总（红线：不许要 unsafe-eval） ----------
  console.log('\n===== H. CSP 与库加载 =====');
  const cspV = await ev("JSON.stringify(window.__cspV)");
  ok(cspV === '[]', 'H1 ★ 无 CSP 违规（mermaid 渲染未需 unsafe-eval）', cspV);
  ok(await ev("!!(window.mermaid && typeof window.mermaid.render === 'function')"), 'H2 mermaid 库已挂 globalThis');
  ok(await ev("document.querySelectorAll('script[src*=mermaid]').length") === 1, 'H3 懒加载 <script> 恰 1 个（单例）');

  // ---------- J. 任务 A：面板固定尺寸（Agent/Skill/MCP 等高） ----------
  // ★ v2.18 M11（V18-09 二期 · T6）：AI 资源面板由 #modal-body 迁入 rail 侧栏 #ai-res-pane ——
  //   不再是弹窗 → 无 #modal-box / #modal-mask。等高判据改测**面板本体** #res-panel 的 rect.height
  //   （能力替身：三个页签等高的不变式仍成立，只是量尺从弹窗壳换成侧栏面板）。
  console.log('\n===== J. 任务 A 面板固定尺寸（Agent/Skill/MCP 等高）=====');
  await ev("openAiLibManager()");
  await poll("!!el('res-panel') && el('res-panel').parentElement && el('res-panel').parentElement.id === 'ai-res-pane'", true, 8000);
  await sleep(500);
  const boxH = "(function(){var r=el('res-panel').getBoundingClientRect();return r.height;})()";
  const jHeights = [];
  for (const k of ['agent', 'skill', 'mcp', 'agent']) {
    await ev("activateResTab('" + k + "')");
    await sleep(350);
    jHeights.push(await ev(boxH));
  }
  console.log('  [diag] #res-panel 高度序列(agent/skill/mcp/agent) = ' + JSON.stringify(jHeights));
  const jMax = Math.max.apply(null, jHeights), jMin = Math.min.apply(null, jHeights);
  ok(jHeights.length === 4 && jMax - jMin < 0.5, 'J1 ★ 四读 #res-panel 两两差 < 0.5px（不写死数值）', JSON.stringify(jHeights));
  const jPanel = await ev("(function(){var s=getComputedStyle(el('res-panel'));return JSON.stringify({h:s.height,mh:s.maxHeight,oy:s.overflowY});})()");
  console.log('  [diag] .res-panel computed = ' + jPanel);
  const Jp = JSON.parse(jPanel);
  const num = (v) => parseFloat(v) || 0;
  ok(num(Jp.h) > 0 && Math.abs(num(Jp.h) - num(Jp.mh)) < 0.5, 'J2 ★ .res-panel computed height === maxHeight', jPanel);
  ok(Jp.oy === 'auto', 'J3 .res-panel overflow-y = auto');
  // ★ M11：关闭 = 切走档位（面板常驻，不 detach）
  await ev("settings.sideTab='search'; applySideTab(); 1");
  ok(await poll("el('modal-mask').classList.contains('hidden')", true, 4000), 'J4 收尾：弹窗已关闭');

  // ---------- K. 视图偏好跨重渲保持（真链路 cm.setValue → renderPreview） ----------
  console.log('\n===== K. 视图偏好跨重渲保持（真链路）=====');
  await ev("window.__kBackup = { prev: document.body.dataset.preview || '', rel: (typeof currentRel !== 'undefined' ? currentRel : ''),"
    + " val: (typeof cm !== 'undefined' && cm && typeof cm.getValue === 'function') ? cm.getValue() : '' }; 1");
  // 置预览态；renderPreview 对 .txt 走纯文本分支会短路 → 临时改成 .md
  await ev("document.body.dataset.preview = 'on'; if (typeof currentRel !== 'undefined' && /\\.txt$/i.test(currentRel || '')) currentRel = 'probe-k.md'; 1");
  const mdK = '# 图\n\n```mermaid\ngraph TD\nA-->B\n```\n'; // 真换行（JSON.stringify 生成，非字面 \n）
  await ev("cm.setValue(" + JSON.stringify(mdK) + ")");
  await ev("renderPreview()");
  await poll("!!previewPaneEl.querySelector('.md-mermaid-graph svg')", true, 20000);
  ok(await ev("!!previewPaneEl.querySelector('.md-mermaid-wrap')"), 'K1 setValue→renderPreview 后 wrap 存在');
  ok(await ev("!previewPaneEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'K2 首渲默认图视图');
  await ev("previewPaneEl.querySelectorAll('.md-mermaid-btn')[0].click(); 1");
  ok(await ev("previewPaneEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'K3 点「码」→ 码视图');
  // 再重渲（等价「继续敲字 300ms 防抖后重渲」）→ 修复前此处必被吞回图
  await ev("renderPreview()");
  await poll("!!previewPaneEl.querySelector('.md-mermaid-wrap')", true, 20000);
  await sleep(400);
  const kdiag = await ev("(function(){var w=previewPaneEl.querySelector('.md-mermaid-wrap');"
    + "return JSON.stringify({isCode:w?w.classList.contains('is-code'):false,"
    + "preDisp:w?getComputedStyle(w.querySelector('pre.md-mermaid')).display:null,mmdView:w?w.dataset.mmdView:null});})()");
  console.log('  [diag] 重渲后视图诊断 = ' + kdiag);
  const Kd = JSON.parse(kdiag);
  ok(Kd.isCode, 'K4 ★ 重渲后仍停在「码」视图（修复前必红：会被吞回图）', kdiag);
  ok(Kd.preDisp !== 'none', 'K5 重渲后码视图仍可见');
  ok(Kd.mmdView === 'code', 'K6 dataset.mmdView === code（可读真源）');
  // 反向：切回图 → 再重渲仍图
  await ev("previewPaneEl.querySelectorAll('.md-mermaid-btn')[1].click(); 1");
  ok(await ev("!previewPaneEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'K7 点「图」→ 回图视图');
  await ev("renderPreview()");
  await poll("!!previewPaneEl.querySelector('.md-mermaid-graph svg')", true, 20000);
  await sleep(400);
  ok(await ev("!previewPaneEl.querySelector('.md-mermaid-wrap').classList.contains('is-code')"), 'K8 ★ 重渲后仍停图视图（偏好双向生效）');
  ok(await ev("!!previewPaneEl.querySelector('.md-mermaid-graph svg')"), 'K9 重渲后图 svg 在场');
  await ev("if (window.__kBackup) { document.body.dataset.preview = window.__kBackup.prev;"
    + " try { currentRel = window.__kBackup.rel; } catch (_) {}"
    + " if (typeof cm !== 'undefined' && cm && typeof cm.setValue === 'function') cm.setValue(window.__kBackup.val); } 1");
  ok(await ev("(function(){var b=window.__kBackup;return document.body.dataset.preview === (b?b.prev:'') && (typeof currentRel==='undefined' || currentRel === b.rel);})()"),
    'K10 原值已复原（dataset.preview / currentRel / 编辑器内容）');

  // ---------- I. 清理 ----------
  console.log('\n===== I. 清理 =====');
  await ev("previewPaneEl.innerHTML = " + JSON.stringify(origPreview) + "; 1");
  await ev("contentEl.innerHTML = " + JSON.stringify(origContent) + "; 1");
  await ev("delete document.body.dataset.reducedMotion; 1");
  ok(await ev("previewPaneEl.querySelectorAll('.md-mermaid-wrap').length") === 0, 'I1 预览区已还原');
  ok(await ev("document.body.dataset.reducedMotion === undefined"), 'I2 减动效开关已复原');

  console.log('\n=======================================');
  console.log('真机验证：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI HAS FAILURES');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：', e); process.exit(2); });
