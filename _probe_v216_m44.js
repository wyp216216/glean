/* ============================================================================
 * _probe_v216_m44.js —— v2.16 M4-4「取消 #syntax-bar」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * 断言分组（派单稿 §R10）：
 *   P1 ★ 编辑态 document.getElementById('syntax-bar') === null（长条整条已删）
 *   P2 顶栏正常（#topbar 有高度、#cmd-trigger 在位）+ #reader.top 与改前对比（布局没塌）
 *       改前（HEAD 7cc1fbf 本机实测）：编辑态 reader.top = 76（topbar 43 + 旧条 33）
 *   P3 ★ Ctrl+K 命令面板 → 搜「表格（3 列）」→ 执行 → 文档出现表格（证明「插入」能力真没丢）
 *        ★ 注：搜宽词「表格」会同时命中「代码块」（因 alias 含分组名「代码块与表格」）→ 探针记录 diag，
 *          断言用精确 label 词以锁定「表格（3 列）」这一条（选中项=首条）。
 *   P4 Ctrl+/ 仍能打开语法参考弹层（证明「保留函数」有效）
 *   P5 #ai-rail-ai（v2.19 B4 替身：#btn-ai-topbar 已退役）仍能开 AI 面板
 *   P6 ★ 编辑态 AI 输入框打 `/img` → #syntax-img-hint 在**新宿主**（.ai-foot / .ai-input-row 前一兄弟）可见
 *   P7 #selbar / #slash 各一条最简断言（确认没被本批打死）
 *   P8 #insert-panel 本体仍在 DOM，但 #btn-insert 不存在（无鼠标入口）
 *   G 收尾复原：文档内容 / mode / 各浮层 / settings.json 磁盘态；临时文档删除（fs.existsSync 复核）
 *     ★ 别真触发 AI 生成（本机未配置，runAi 会弹 openModal，须 closeModal 清场）。
 *
 * ── 运行配方 ─────────────────────────────────────────────────────────────
 *   1) env -u NODE_OPTIONS -u ELECTRON_RUN_AS_NODE 起 app
 *   2) 必须带 `--remote-debugging-port=9333`
 *   3) 后台跑 / 单条命令内 start → poll 就绪 → probe → kill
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

const TMP_REL = '_probe_m44_tmp.md';
const BASE = 'lorem alpha\n2026/10 日期行\n';
const READER_TOP_BEFORE_EDIT = 76; // HEAD 7cc1fbf 本机实测（编辑态）
let TEMP_ABS = '';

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
  const clearOverlays = () => ev("(function(){try{closeAiPane();}catch(_){}try{closeModal(null);}catch(_){}try{closeCmdPalette();}catch(_){}try{hideInsertPanel();}catch(_){}try{hideCtxMenu();}catch(_){}try{closeSlash();}catch(_){}return 1;})()");
  async function pressKey(key, code, vk, mods) {
    const base = { key: key, code: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    if (mods) base.modifiers = mods;
    await send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
    await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  }
  async function resetDoc() {
    await clearOverlays(); await sleep(120);
    await ev("(function(){editorEl.value=" + J(BASE) + ";currentRaw=editorEl.value;cm.setCursor(cm.lastLine(),0);cm.focus();return 1;})()");
    await sleep(220);
  }

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  if (!(await poll("typeof openCmdPalette === 'function' && typeof showSyntaxHelp === 'function' && !!document.getElementById('cmd-palette')", true, 30000))) {
    console.log('\n[BLOCKED] M4-4 面未就绪。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（命令面板 / 语法参考面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置1 减动效总闸已开');

  const snap = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,syntaxHelp:!!settings.syntaxHelp,typewriter:!!settings.typewriter,cur:currentRel,raw:currentRaw})"));
  const disk0 = disk();
  await ev("if (document.body.dataset.zen) exitZen(); 1"); await sleep(200);
  await clearOverlays(); await sleep(200);
  console.log('  [diag] 初始 mode=' + snap.mode + ' zen=' + snap.zen + ' cur=' + snap.cur + '（磁盘 mode=' + disk0.mode + '）');

  // 临时文档（别改用户真文档）
  const libRoot = await ev("(function(){var l=(libraries||[]).find(function(x){return x.id===activeLibId;});return l?l.path:'';})()");
  if (!libRoot) { console.log('\n[BLOCKED] 无活动文档库。'); ws.close(); process.exitCode = 3; return; }
  const tmpAbs = path.join(libRoot, TMP_REL);
  TEMP_ABS = tmpAbs;
  fs.writeFileSync(tmpAbs, BASE, 'utf8');
  if (!fs.existsSync(tmpAbs)) throw new Error('临时文件创建失败：' + tmpAbs);
  await ev("(function(){currentRel=" + J(TMP_REL) + ";currentRaw=" + J(BASE) + ";dirty=false;return 1;})()");
  await ev("setMode('edit')"); await sleep(700);
  ok((await ev('mode')) === 'edit', '前置2 已进编辑态', 'mode=' + (await ev('mode')));

  // ========================================================================
  console.log('\n--- P1. 编辑态 #syntax-bar 不存在 ---');
  const p1has = await ev("document.getElementById('syntax-bar') === null");
  const p1all = await ev("['syntax-bar','btn-insert','syntax-hint','btn-ai','btn-syntax-help','btn-syntax-close'].filter(function(x){return document.getElementById(x)!==null;})");
  console.log('  [diag] P1 syntax-bar===null = ' + p1has + '  残余子 id = ' + J(p1all));
  ok(p1has === true, 'P1 ★ 编辑态 #syntax-bar 整条已删（getElementById === null）');
  ok(Array.isArray(p1all) && p1all.length === 0, 'P1b ★ 其子元素 6 个 id 均不在 DOM', J(p1all));

  // ========================================================================
  console.log('\n--- P2. 顶栏正常 + #reader.top 与改前对比（布局没塌） ---');
  const p2 = JSON.parse(await ev("(function(){var t=document.getElementById('topbar').getBoundingClientRect();var r=document.getElementById('reader').getBoundingClientRect();var c=document.getElementById('cmd-trigger');var cr=c?c.getBoundingClientRect():null;return JSON.stringify({mode:mode,topbarH:Math.round(t.height),topbarBottom:Math.round(t.bottom),readerTop:Math.round(r.top),readerH:Math.round(r.height),cmdTrigger:!!c,cmdTriggerH:cr?Math.round(cr.height):0});})()"));
  console.log('  [diag] P2 = ' + J(p2) + '  ｜ 改前(HEAD)=编辑态 readerTop ' + READER_TOP_BEFORE_EDIT + '（topbar 43 + 旧条 33）');
  ok(p2.topbarH > 0, 'P2a ★ #topbar 有高度（顶栏未塌）', 'h=' + p2.topbarH);
  ok(p2.cmdTrigger === true && p2.cmdTriggerH > 0, 'P2b ★ #cmd-trigger 在位且可见', 'h=' + p2.cmdTriggerH);
  ok(Math.abs(p2.readerTop - p2.topbarBottom) <= 1 && p2.readerH > 0,
    'P2c ★ #reader 紧接 #topbar 底边（无缝、无重叠、无塌陷）', 'readerTop=' + p2.readerTop + ' topbarBottom=' + p2.topbarBottom);
  ok(p2.readerTop < READER_TOP_BEFORE_EDIT,
    'P2d ★ #reader.top 较改前上移（长条高度已让出）', '现 ' + p2.readerTop + ' < 改前 ' + READER_TOP_BEFORE_EDIT);

  // ========================================================================
  console.log('\n--- P3. ★ Ctrl+K → 搜「表格」→ 执行 → 文档出现表格 ---');
  await resetDoc();
  await pressKey('k', 'KeyK', 75, 2); await sleep(350);
  const palOpen = await ev("!document.getElementById('cmd-palette').classList.contains('hidden')");
  console.log('  [diag] P3 palette open = ' + palOpen);
  ok(palOpen === true, 'P3a ★ Ctrl+K 打开命令面板');
  // 先用「表格」宽词取一条 diag（记录：因 alias 含分组名「代码块与表格」，宽词会同时命中「代码块」）
  await ev("(function(){var i=document.getElementById('cmd-input');i.value='表格';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
  await sleep(200);
  const p3broad = await ev("(function(){return Array.prototype.map.call(document.querySelectorAll('#cmd-list .cmd-item .cmd-label'),function(e){return e.textContent;});})()");
  console.log('  [diag] P3 宽词「表格」命中 ' + (p3broad || []).length + ' 条 → ' + J(p3broad) + '（分组名进 alias，属预期）');
  // 再用精确 label 定位「表格（3 列）」（唯一命中 → 选中项即它）
  await ev("(function(){var i=document.getElementById('cmd-input');i.value='表格（3 列）';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
  await sleep(200);
  const p3n = await ev("(function(){return document.querySelectorAll('#cmd-list .cmd-item').length;})()");
  const p3lbl = await ev("(function(){var e=document.querySelector('#cmd-list .cmd-item .cmd-label');return e?e.textContent:'';})()");
  console.log('  [diag] P3 精确词「表格（3 列）」命中 ' + p3n + ' 条，首条=' + J(p3lbl));
  ok(p3n === 1 && p3lbl.indexOf('表格') >= 0, 'P3b ★ 过滤「表格（3 列）」唯一命中 MD_SYNTAX 插入项', 'n=' + p3n + ' label=' + p3lbl);
  const beforeP3 = await ev('editorEl.value');
  await pressKey('Enter', 'Enter', 13); await sleep(450);
  const v3 = await ev('editorEl.value');
  console.log('  [diag] P3 value=' + J(v3));
  ok(v3.indexOf('| 列1 | 列2 | 列3 |') >= 0 && v3 !== beforeP3,
    'P3c ★ 执行「表格」→ 文档出现表格（插入能力真没丢）');

  // ========================================================================
  console.log('\n--- P4. Ctrl+/ 仍能打开语法参考弹层 ---');
  await resetDoc();
  await pressKey('/', 'Slash', 191, 2); await sleep(400);
  const p4 = JSON.parse(await ev("(function(){var m=document.getElementById('modal-mask');var t=document.getElementById('modal-title');return JSON.stringify({maskHidden:m.classList.contains('hidden'),title:t?t.textContent:''});})()"));
  console.log('  [diag] P4 = ' + J(p4));
  ok(p4.maskHidden === false && p4.title.indexOf('Markdown 语法参考') >= 0,
    'P4 ★ Ctrl+/ → 语法参考弹层（showSyntaxHelp 保留有效）', 'title=' + J(p4.title));
  await ev("try{closeModal(null);}catch(_){} 1"); await sleep(200);

  // ========================================================================
  console.log('\n--- P5. AI 入口（#ai-rail-ai）开合 AI 面板 ---');
  // v2.19 B-批1 B4：#btn-ai-topbar 退役 → 改用现役折叠态 rail 入口 #ai-rail-ai（rail → expanded）。
  await clearOverlays(); await sleep(150);
  await ev("(function(){try{setAiPaneState('rail');}catch(_){}}())"); await sleep(250);
  const p5a = await ev("document.getElementById('ai-pane').classList.contains('open')");
  await ev("(function(){var b=document.getElementById('ai-rail-ai');if(b)b.click();return 1;})()"); await sleep(300);
  const p5b = await ev("document.getElementById('ai-pane').classList.contains('open')");
  console.log('  [diag] P5 open before=' + p5a + ' after=' + p5b);
  ok(p5b === true && p5b !== p5a, 'P5 ★ #ai-rail-ai 点击开 AI 面板（现役等价入口有效，B4 替身）');

  // ========================================================================
  console.log('\n--- P6. ★ /img → #syntax-img-hint 在新宿主可见 ---');
  // AI 面板保持打开（P5 已开）；确保编辑态
  await ev("setMode('edit')"); await sleep(400);
  await ev("(function(){var i=document.getElementById('ai-input');i.value='/img 一只戴帽子的猫';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
  await sleep(350);
  const p6 = JSON.parse(await ev("(function(){var h=document.getElementById('syntax-img-hint');var cs=getComputedStyle(h);var r=h.getBoundingClientRect();var par=h.parentElement;var nx=h.nextElementSibling;return JSON.stringify({disp:cs.display,hidden:h.classList.contains('hidden'),w:Math.round(r.width),h:Math.round(r.height),parent:par?par.className:'',nextCls:nx?nx.className:'',text:h.textContent});})()"));
  console.log('  [diag] P6 = ' + J(p6));
  ok(p6.hidden === false && p6.disp !== 'none' && p6.h > 0 && p6.w > 0,
    'P6a ★ #syntax-img-hint 在新宿主可见（display≠none 且实几何>0）', 'rect=' + p6.w + '×' + p6.h);
  ok(p6.parent.indexOf('ai-foot') >= 0 && p6.nextCls.indexOf('ai-input-row') >= 0,
    'P6b ★ 宿主正确：父 = .ai-foot、后一兄弟 = .ai-input-row', 'parent=' + p6.parent + ' next=' + p6.nextCls);
  await ev("(function(){var i=document.getElementById('ai-input');i.value='';i.dispatchEvent(new Event('input',{bubbles:true}));return 1;})()");
  await sleep(200);

  // ========================================================================
  console.log('\n--- P7. #selbar / #slash 未被本批打死（各一条最简断言） ---');
  await clearOverlays(); await ev("setMode('edit')"); await sleep(400);
  await resetDoc();
  // selbar：非空选区 → 浮现
  await ev("(function(){cm.setSelection(cm.posFromIndex(0),cm.posFromIndex(5));cm.focus();return 1;})()"); await sleep(350);
  const p7sel = await ev("!document.getElementById('selbar').classList.contains('hidden')");
  const p7selN = await ev("document.querySelectorAll('#selbar button').length");
  console.log('  [diag] P7 selbar visible=' + p7sel + ' buttons=' + p7selN);
  ok(p7sel === true && p7selN > 0, 'P7a ★ #selbar 选区浮动工具条仍可用', 'buttons=' + p7selN);
  // slash：行首 '/' → 菜单浮现
  await resetDoc();
  await ev("(function(){cm.setCursor(cm.lastLine(),0);var c=cm.getCursor();cm.replaceRange('/',c);cm.setCursor(c.line,c.ch+1);cm.focus();return 1;})()"); await sleep(400);
  const p7slash = await ev("!document.getElementById('slash').classList.contains('hidden')");
  console.log('  [diag] P7 slash visible=' + p7slash);
  ok(p7slash === true, 'P7b ★ #slash 斜杠命令菜单仍可用');
  await clearOverlays(); await sleep(150);

  // ========================================================================
  console.log('\n--- P8. #insert-panel 本体仍在，但 #btn-insert 不存在 ---');
  const p8 = JSON.parse(await ev("JSON.stringify({panel:document.getElementById('insert-panel')!==null,btn:document.getElementById('btn-insert')!==null})"));
  console.log('  [diag] P8 = ' + J(p8));
  ok(p8.panel === true, 'P8a #insert-panel 本体仍在 DOM（后置清理）');
  ok(p8.btn === false, 'P8b ★ #btn-insert 不存在（无鼠标入口，能力经 Ctrl+K）');

  // ========================================================================
  console.log('\n--- G. 收尾复原 ---');
  let delOk = false;
  try { fs.unlinkSync(tmpAbs); } catch (_) {}
  delOk = !fs.existsSync(tmpAbs);
  if (!delOk) throw new Error('临时文件删除失败（仍在磁盘）：' + tmpAbs);
  ok(delOk, 'G0 ★ 临时文档已删除（fs.existsSync 复核为 false）', tmpAbs);

  await clearOverlays();
  await ev("(function(){currentRel=" + J(snap.cur) + ";currentRaw=" + J(snap.raw) + ";return 1;})()");
  await ev("setMode(" + J(snap.mode) + ")"); await sleep(400);
  await ev("if (document.body.dataset.zen) exitZen(); 1"); await sleep(200);
  await ev("settings.syntaxHelp = " + JSON.stringify(snap.syntaxHelp) + "; settings.typewriter = " + JSON.stringify(snap.typewriter) + "; settings.topbarCompact = " + JSON.stringify(snap.compact) + "; settings.zen = " + JSON.stringify(snap.zen) + "; window.api.setSettings({mode:" + JSON.stringify(snap.mode) + ",syntaxHelp:" + JSON.stringify(snap.syntaxHelp) + ",typewriter:" + JSON.stringify(snap.typewriter) + ",topbarCompact:" + JSON.stringify(snap.compact) + ",zen:" + JSON.stringify(snap.zen) + "}); 1");
  await sleep(800);

  const g = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,cur:currentRel,aiOpen:document.getElementById('ai-pane').classList.contains('open'),cmdHidden:document.getElementById('cmd-palette').classList.contains('hidden')})"));
  const d2 = disk();
  console.log('  [diag] 收尾内存态 = ' + J(g) + ' ｜ 磁盘 = ' + J({ mode: d2.mode, zen: d2.zen, topbarCompact: d2.topbarCompact }));
  ok(g.mode === snap.mode, 'G1 mode 已复原', snap.mode + ' -> ' + g.mode);
  ok(g.cur === snap.cur, 'G2 currentRel 已复原（不留临时文档引用）', String(g.cur));
  ok(g.zen === snap.zen, 'G3 settings.zen 已复原', snap.zen + ' -> ' + g.zen);
  ok(g.cmdHidden === true, 'G4 #cmd-palette 收尾为隐藏');
  ok(d2.mode === snap.mode || d2.mode === undefined, 'G5 磁盘 mode 与初始一致', String(d2.mode));
  ok((d2.zen === snap.zen) || (d2.zen === undefined), 'G6 磁盘 zen 与初始一致', String(d2.zen));

  console.log('\n============================================');
  console.log('  v2.16 M4-4 / 取消 #syntax-bar 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((e) => {
  console.log('ERR ' + e.message);
  try { if (TEMP_ABS && fs.existsSync(TEMP_ABS)) fs.unlinkSync(TEMP_ABS); } catch (_) {}
  if (TEMP_ABS) console.log('  [cleanup] 临时文件已尝试删除：' + TEMP_ABS + ' existsNow=' + fs.existsSync(TEMP_ABS));
  process.exitCode = 2;
});
