/* ============================================================================
 * _probe_v216_selbar.js —— v2.16 M4-2「选区浮动工具条（9 动作）」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * 断言分组（派单稿 §R10）：
 *   P1 进编辑态（无选区）→ #selbar 隐藏
 *   P2 造选区 → #selbar 可见（display≠none + 实几何>0；不用 offsetParent——fixed 元素它恒 null）
 *   P3 坐标合理性（在视口内 + 与 cm.charCoords 上下择一关系一致）
 *   P4 ★ 点 B → 选中文本被 ** 包裹（证明 R4 生效、选区没丢）
 *   P5 点 H → 文本变 ==x==；切阅读态后 #content mark.md-mark 命中数 === 1
 *   P6 点 译 → AI 面板打开 + 作用域为「选中文本」
 *   P7 点 ✦ 问 AI → AI 面板打开且 document.activeElement 是 #ai-input
 *   P8 右键 → #selbar 隐藏
 *   P9 切阅读态 → #selbar 隐藏
 *   G 收尾复原：文档内容 / 临时文件删除（fs.existsSync 复核）/ mode / AI 面板 / settings.json 磁盘态
 *
 * ── 运行配方 ─────────────────────────────────────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app
 *   2) 必须带 `--remote-debugging-port=9333`
 *   3) 后台跑 + 输出重定向到文件（勿 `| tail`）
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
function getJson(url) { return new Promise((res, rej) => { http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej); }); }
const SETTINGS_JSON = path.join(process.env.APPDATA || '', 'Glean', 'settings.json');
function disk() { try { return JSON.parse(fs.readFileSync(SETTINGS_JSON, 'utf8')); } catch (_) { return {}; } }

const TMP_REL = '_probe_selbar_tmp.md';
const TMP_TEXT = 'M4-2 probe: alpha beta gamma\ndelta epsilon token\n';

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target');
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { let m; try { m = JSON.parse(ev.data); } catch (_) { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); } });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000); ws.addEventListener('open', () => { clearTimeout(t); res(); }); ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); }); });
  const send = (method, params) => new Promise((res, rej) => { const mid = ++id; const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（20s）：' + method)); }, 20000); pending.set(mid, (m) => { clearTimeout(t); res(m); }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) { const d = r.result.exceptionDetails; throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160)); }
    if (!r.result) throw new Error('CDP 无 result');
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 4000)) { let v; try { v = await ev(expr); } catch (_) { v = undefined; } if (v === want) return true; await sleep(120); } return false; }
  async function clickAct(act) {
    const expr = "(function(){var b=document.querySelector('#selbar button[data-act=" + J(act) + "]');if(!b)return 'null';var r=b.getBoundingClientRect();var x=Math.round(r.left+r.width/2),y=Math.round(r.top+r.height/2);var top=document.elementFromPoint(x,y);return JSON.stringify({x:x,y:y,w:Math.round(r.width),h:Math.round(r.height),same:top===b,topTag:top?top.tagName:'',topId:(top&&top.id)||''});})()";
    const c = JSON.parse(await ev(expr));
    if (c === null) throw new Error('未找到动作按钮 data-act=' + act);
    await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: c.x, y: c.y });
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: c.x, y: c.y, button: 'left', clickCount: 1 });
    return c;
  }
  // AI 未配置时 runAi 会弹 openModal（阻断后续点击）→ 每阶段收尾清场
  const clearOverlays = () => ev("(function(){try{closeAiPane();}catch(_){}try{closeModal(null);}catch(_){}hideCtxMenu();return 1;})()");
  const selectRange = (needle, len) => ev("(function(){var v=editorEl.value;var i=v.indexOf(" + J(needle) + ");if(i<0)return -1;cm.setSelection(cm.posFromIndex(i),cm.posFromIndex(i+" + len + "));cm.focus();return i;})()");

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  if (!(await poll("typeof syncSelbar === 'function' && typeof buildSelbar === 'function' && !!document.getElementById('selbar')", true, 30000))) {
    console.log('\n[BLOCKED] M4-2 选区浮条面未就绪。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（选区浮条面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置1 减动效总闸已开');

  // ---- 快照原态（收尾必复原） -------------------------------------------------
  const snap = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,syntaxHelp:!!settings.syntaxHelp,typewriter:!!settings.typewriter,cur:currentRel,raw:currentRaw,aiOpen:!!(aiPaneEl&&aiPaneEl.classList.contains('open'))})"));
  const aiOrig = snap.aiOpen;
  const disk0 = disk();
  await ev("if (document.body.dataset.zen) exitZen(); 1"); await sleep(200);
  // 归一化起点：AI 面板 / modal / 右键菜单一律关闭（探针会反复开关它们，收尾按 aiOrig 复原）
  await clearOverlays(); await sleep(250);
  snap.aiOpen = false;
  console.log('  [diag] 初始 mode=' + snap.mode + ' zen=' + snap.zen + ' cur=' + snap.cur + '（AI 面板 aiOrig=' + aiOrig + ' 已归一化关闭，磁盘 mode=' + disk0.mode + '）');

  // ---- 造临时文档（别改用户真文档） ------------------------------------------
  const libRoot = await ev("(function(){var l=(libraries||[]).find(function(x){return x.id===activeLibId;});return l?l.path:'';})()");
  if (!libRoot) { console.log('\n[BLOCKED] 无活动文档库（无法落临时文件）。'); ws.close(); process.exitCode = 3; return; }
  const tmpAbs = path.join(libRoot, TMP_REL);
  fs.writeFileSync(tmpAbs, TMP_TEXT, 'utf8');
  if (!fs.existsSync(tmpAbs)) throw new Error('临时文件创建失败：' + tmpAbs);
  console.log('  [diag] 临时文档 = ' + tmpAbs);

  // 进编辑态：不走 openFile（避免污染 recents）→ 直接置 currentRel/currentRaw 再 setMode('edit')
  await ev("(function(){if(document.body.dataset.zen)exitZen();currentRel=" + J(TMP_REL) + ";currentRaw=" + J(TMP_TEXT) + ";dirty=false;return 1;})()");
  await ev("setMode('edit')"); await sleep(700);
  const inEdit = await ev("mode");
  ok(inEdit === 'edit' && (await ev('editorEl.value')).indexOf('alpha') >= 0, '前置2 已进编辑态且临时文档已载入编辑器', 'mode=' + inEdit);

  // ========================================================================
  console.log('\n--- P1. 编辑态无选区 → #selbar 隐藏 ---');
  const p1 = await ev("document.getElementById('selbar').classList.contains('hidden')");
  ok(p1 === true, 'P1 ★ 进编辑态（无选区）→ #selbar 隐藏');

  // ========================================================================
  console.log('\n--- P2. 造选区 → #selbar 可见 ---');
  const selIdx = await selectRange('beta', 4);
  ok(selIdx >= 0, 'P2 前置：已在编辑器选中 "beta"', 'idx=' + selIdx);
  await sleep(350);
  const p2 = JSON.parse(await ev("(function(){var b=document.getElementById('selbar');var cs=getComputedStyle(b);var r=b.getBoundingClientRect();return JSON.stringify({disp:cs.display,w:Math.round(r.width),h:Math.round(r.height),left:Math.round(r.left),top:Math.round(r.top),hidden:b.classList.contains('hidden')});})()"));
  const btnCount = await ev("document.querySelectorAll('#selbar button').length");
  console.log('  [diag] P2 = ' + J(p2) + ' buttons=' + btnCount);
  ok(p2.hidden === false && p2.disp !== 'none' && p2.w > 0 && p2.h > 0,
    'P2a ★ 有选区 → #selbar 可见（display≠none 且实几何>0；不用 offsetParent——fixed 元素它恒 null）',
    'disp=' + p2.disp + ' rect=' + p2.w + '×' + p2.h);
  ok(btnCount === 9, 'P2b #selbar 含 9 个动作按钮（数据表生成）', 'n=' + btnCount);

  // ========================================================================
  console.log('\n--- P3. 坐标合理性 ---');
  const p3 = JSON.parse(await ev("(function(){var b=document.getElementById('selbar');var r=b.getBoundingClientRect();var a=cm.charCoords(cm.getCursor('from'),'window');var z=cm.charCoords(cm.getCursor('to'),'window');return JSON.stringify({l:r.left,t:r.top,rr:r.right,bb:r.bottom,aTop:a.top,zBottom:z.bottom,iw:window.innerWidth,ih:window.innerHeight});})()"));
  console.log('  [diag] P3 = ' + J(p3));
  ok(p3.l >= -0.5 && p3.rr <= p3.iw + 0.5 && p3.t >= -0.5 && p3.bb <= p3.ih + 0.5,
    'P3a ★ 浮条 rect 落在视口内（横向已 clamp）', J({ l: Math.round(p3.l), t: Math.round(p3.t), rr: Math.round(p3.rr), bb: Math.round(p3.bb), iw: p3.iw, ih: p3.ih }));
  ok(p3.bb <= p3.aTop + 0.5 || p3.t >= p3.zBottom - 0.5,
    'P3b ★ 浮条在选区上方（底 ≤ 选区顶）或下方（顶 ≥ 选区底）择一', 'barBottom=' + Math.round(p3.bb) + ' selTop=' + Math.round(p3.aTop) + ' barTop=' + Math.round(p3.t) + ' selBottom=' + Math.round(p3.zBottom));

  // ========================================================================
  console.log('\n--- P4. ★ 点 B → ** 包裹（R4 生效、选区没丢）---');
  const cB = await clickAct('bold');
  await sleep(300);
  const v4 = await ev("editorEl.value");
  await ev("currentRaw = editorEl.value; 1");
  console.log('  [diag] P4 clickedAt=' + J(cB) + ' value=' + J(v4));
  ok(v4.indexOf('**beta**') >= 0, 'P4 ★★ 点 B 后选中文本被 ** 包裹（证明 R4 的 mousedown.preventDefault 保住了 CM 选区）', '含 **beta** = ' + (v4.indexOf('**beta**') >= 0));

  // ========================================================================
  console.log('\n--- P5. 点 H → ==x==；阅读态 mark.md-mark 命中 1 ---');
  const selG = await selectRange('gamma', 5);
  ok(selG >= 0, 'P5 前置：选中 "gamma"', 'idx=' + selG);
  await sleep(300);
  await clickAct('mark');
  await sleep(300);
  const v5 = await ev("editorEl.value");
  await ev("currentRaw = editorEl.value; 1");
  ok(v5.indexOf('==gamma==') >= 0, 'P5a 点 H 后文本变 ==gamma==', '含 ==gamma== = ' + (v5.indexOf('==gamma==') >= 0));
  fs.writeFileSync(tmpAbs, v5, 'utf8'); // 落盘，供阅读态渲染
  await ev("setMode('preview')"); await sleep(800);
  const mk = await ev("document.querySelectorAll('#content mark.md-mark').length");
  ok(mk === 1, 'P5b ★ 阅读态 #content mark.md-mark 命中数 === 1（==高亮== 渲染生效）', 'n=' + mk);

  // ========================================================================
  console.log('\n--- P6. 点 译 → AI 面板打开 + 作用域为选中文本 ---');
  await ev("setMode('edit')"); await sleep(700);
  await clearOverlays(); await sleep(150);
  await ev("(function(){var v=editorEl.value;var i=v.indexOf('gamma');cm.setSelection(cm.posFromIndex(i),cm.posFromIndex(i+5));cm.focus();return 1;})()");
  await sleep(300);
  const dir6 = await ev("document.getElementById('selbar').classList.contains('hidden')");
  ok(dir6 === false, 'P6 前置：#selbar 可见（点击前）');
  await clickAct('translate');
  await sleep(1000);
  const p6 = JSON.parse(await ev("(function(){var s=aiScope();return JSON.stringify({open:aiPaneEl.classList.contains('open'),sel:!!s.selected});})()"));
  console.log('  [diag] P6 = ' + J(p6));
  ok(p6.open === true, 'P6a ★ 点「译」→ AI 面板打开');
  ok(p6.sel === true, 'P6b ★ AI 作用域识别为「选中文本」');
  await clearOverlays(); await sleep(250); // AI 未配置 → runAi 弹的 modal 会阻断后续点击，清场

  // ========================================================================
  console.log('\n--- P7. 点 ✦ 问 AI → 面板打开 + 焦点 #ai-input ---');
  await ev("(function(){var v=editorEl.value;var i=v.indexOf('alpha');cm.setSelection(cm.posFromIndex(i),cm.posFromIndex(i+5));cm.focus();return 1;})()");
  await sleep(300);
  const dir7 = await ev("document.getElementById('selbar').classList.contains('hidden')");
  ok(dir7 === false, 'P7 前置：#selbar 可见（点击前）');
  const cAi = await clickAct('ai');
  await sleep(600);
  const p7 = JSON.parse(await ev("(function(){var a=document.activeElement;return JSON.stringify({open:aiPaneEl.classList.contains('open'),ae:a?a.id||a.tagName:''});})()"));
  console.log('  [diag] P7 = ' + J(p7) + ' clickedAt=' + J(cAi));
  ok(p7.open === true, 'P7a ★ 点「✦ 问 AI」→ AI 面板打开');
  ok(p7.ae === 'ai-input', 'P7b ★ 焦点落到 #ai-input（document.activeElement）', 'activeElement=' + p7.ae);

  // ========================================================================
  console.log('\n--- P8. 右键 → #selbar 隐藏 ---');
  await clearOverlays(); await sleep(200);
  await ev("(function(){var v=editorEl.value;var i=v.indexOf('beta');cm.setSelection(cm.posFromIndex(i),cm.posFromIndex(i+6));cm.focus();return 1;})()");
  await sleep(300);
  const before8 = await ev("!document.getElementById('selbar').classList.contains('hidden')");
  const pt = JSON.parse(await ev("(function(){var a=cm.charCoords(cm.getCursor('from'),'window');return JSON.stringify({x:Math.round(a.left+2),y:Math.round(a.top+6)});})()"));
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: pt.x, y: pt.y, button: 'right', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: pt.x, y: pt.y, button: 'right', clickCount: 1 });
  await sleep(200);
  let after8 = await ev("document.getElementById('selbar').classList.contains('hidden')");
  let ctxSrc = 'CDP 真右键';
  if (!after8) {
    await ev("(function(){var v=editorEl.value;var i=v.indexOf('beta');var a=cm.charCoords(cm.posFromIndex(i),'window');editorEl.dispatchEvent(new MouseEvent('contextmenu',{bubbles:true,clientX:a.left+2,clientY:a.top+6}));return 1;})()");
    await sleep(200);
    after8 = await ev("document.getElementById('selbar').classList.contains('hidden')");
    ctxSrc = '合成 contextmenu（CDP 真右键未触发）';
  }
  console.log('  [diag] P8 before8=' + before8 + ' after8=' + after8 + ' src=' + ctxSrc);
  ok(before8 === true, 'P8 前置：右键前 #selbar 可见');
  ok(after8 === true, 'P8 ★ 右键 → #selbar 隐藏（与 #ctx-menu 同层，先藏浮条）', 'src=' + ctxSrc);
  await ev("hideCtxMenu(); 1");

  // ========================================================================
  console.log('\n--- P9. 切阅读态 → #selbar 隐藏 ---');
  await ev("setMode('preview')"); await sleep(600);
  const p9 = await ev("document.getElementById('selbar').classList.contains('hidden')");
  ok(p9 === true, 'P9 ★ 切阅读态 → #selbar 隐藏（非编辑态收口）');

  // ========================================================================
  console.log('\n--- G. 收尾复原 ---');
  // 临时文件删除 + fs.existsSync 复核（删不掉就抛错，绝不静默吞）
  let delOk = false;
  try { fs.unlinkSync(tmpAbs); } catch (_) {}
  delOk = !fs.existsSync(tmpAbs);
  if (!delOk) throw new Error('临时文件删除失败（仍在磁盘）：' + tmpAbs);
  ok(delOk, 'G0 ★ 临时文档已删除（fs.existsSync 复核为 false）', tmpAbs);

  await ev("if (aiPaneEl && aiPaneEl.classList.contains('open')) closeAiPane(); 1"); await sleep(200);
  await ev("try{closeModal(null);}catch(_){} hideSelbar(); hideCtxMenu(); 1");
  // 还原当前文档 + 模式
  await ev("(function(){currentRel=" + J(snap.cur) + ";currentRaw=" + J(snap.raw) + ";return 1;})()");
  await ev("setMode(" + J(snap.mode) + ")"); await sleep(400);
  await ev("if (document.body.dataset.zen) exitZen(); 1"); await sleep(200);
  // 还原持久化键
  await ev("settings.syntaxHelp = " + JSON.stringify(snap.syntaxHelp) + "; settings.typewriter = " + JSON.stringify(snap.typewriter) + "; settings.topbarCompact = " + JSON.stringify(snap.compact) + "; settings.zen = " + JSON.stringify(snap.zen) + "; window.api.setSettings({mode:" + JSON.stringify(snap.mode) + ",syntaxHelp:" + JSON.stringify(snap.syntaxHelp) + ",typewriter:" + JSON.stringify(snap.typewriter) + ",topbarCompact:" + JSON.stringify(snap.compact) + ",zen:" + JSON.stringify(snap.zen) + "}); 1");
  await sleep(800);
  if (aiOrig) { await ev("try{openAiPane();}catch(_){} 1"); await sleep(300); }

  const g = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,cur:currentRel,aiOpen:!!(aiPaneEl&&aiPaneEl.classList.contains('open')),selHidden:document.getElementById('selbar').classList.contains('hidden')})"));
  const d2 = disk();
  console.log('  [diag] 收尾内存态 = ' + J(g) + ' ｜ 磁盘 = ' + J({ mode: d2.mode, zen: d2.zen, topbarCompact: d2.topbarCompact }));
  ok(g.mode === snap.mode, 'G1 mode 已复原', snap.mode + ' -> ' + g.mode);
  ok(g.cur === snap.cur, 'G2 currentRel 已复原（不留临时文档引用）', String(g.cur));
  ok(g.zen === snap.zen, 'G3 settings.zen 已复原', snap.zen + ' -> ' + g.zen);
  ok(g.compact === snap.compact, 'G4 settings.topbarCompact 已复原', snap.compact + ' -> ' + g.compact);
  ok(g.aiOpen === aiOrig, 'G5 AI 面板开合态已复原', aiOrig + ' -> ' + g.aiOpen);
  ok(g.selHidden === true, 'G6 #selbar 收尾为隐藏（不留悬空浮条）');
  ok(d2.mode === snap.mode || d2.mode === undefined, 'G7 磁盘 mode 与初始一致', String(d2.mode));
  ok((d2.zen === snap.zen) || (d2.zen === undefined), 'G8 磁盘 zen 与初始一致', String(d2.zen));
  ok((d2.topbarCompact === snap.compact) || (d2.topbarCompact === undefined), 'G9 磁盘 topbarCompact 与初始一致', String(d2.topbarCompact));

  console.log('\n============================================');
  console.log('  v2.16 M4-2 选区浮动工具条 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((e) => { console.log('ERR ' + e.message); process.exitCode = 2; });
