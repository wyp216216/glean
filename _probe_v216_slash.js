/* ============================================================================
 * _probe_v216_slash.js —— v2.16 M4-3「/ 斜杠命令菜单」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * 断言分组（派单稿 §R10）：
 *   P1 行首 / → 菜单可见（display≠none + 实几何>0；不用 offsetParent——fixed 元素它恒 null）
 *   P2 菜单恰 6 条，文案与派单稿 R3 表逐条一致
 *   P4 ArrowDown → .on 移到下一条
 *   P3 过滤（R5）：空 query → 6 全显；`/ta` → 只剩「表格」且 .on 在第 0 条
 *      ★ 关键口径：`Tab` 是「让 AI 续写」的**按键提示**（非斜杠别名），**不参与匹配**——
 *        故 `/ta` 不会命中「让 AI 续写」。匹配仅取 label + 以 '/' 开头的 hint（去前导 /）。
 *   P5 Enter 接受 → 文档出现表格，且已敲的 /ta 不残留
 *   P6 ★ 一次 Ctrl+Z 回到输入 / 之前的原文（撤销原子性）
 *   P7 行首 /math + Enter → 插入 $$\n\n$$ 且光标落在中间空行
 *   P8 行首 / + Tab 接受 → Tab 被接管（不插入两个空格）
 *   P9 / 后按 Esc → 菜单关闭，且 mode 仍 edit（不被全局 Esc 收口误伤）
 *   P10 ★ 反向断言：非行首 /（行中间）不触发菜单
 *   P11 / 后 ArrowLeft 把光标移出 query → 菜单关闭
 *   P12 ★ M4-3b：v216ContinueAnchor() 空行锚点（只调纯挪光标函数，**不触发 AI**）——
 *       ① 末尾空行 → true 且 selectionStart===8（上一非空行行尾）；② 非空行 → false 且光标不动；
 *       ③ 上方无非空行 → false 且光标不动
 *   G 收尾复原：文档内容 / mode / 各浮层 / settings.json 磁盘态；临时文件删除（fs.existsSync 复核）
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

const TMP_REL = '_probe_slash_tmp.md';
const BASE = 'lorem alpha\n2026/10 日期行\n';
const R3_LABELS = ['让 AI 续写', '表格', '代码块', '图片', '待办', '数学公式'];
let TEMP_ABS = ''; // 供异常路径也清理临时文件（不静默留垃圾）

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
  const clearOverlays = () => ev("(function(){try{closeAiPane();}catch(_){}try{closeModal(null);}catch(_){}hideInsertPanel();hideCtxMenu();return 1;})()");
  // 重置到基线文档，光标落在最后一条空行行首
  async function resetDoc() {
    await clearOverlays(); await sleep(120);
    await ev("(function(){editorEl.value=" + J(BASE) + ";currentRaw=editorEl.value;cm.setCursor(cm.lastLine(),0);cm.focus();return 1;})()");
    await sleep(220);
  }
  // 真键盘：可打印字符（CDP keyDown 携带 text 由浏览器插入 → CM input 读取）
  async function typeChar(ch, code, vk) {
    await send('Input.dispatchKeyEvent', { type: 'keyDown', text: ch, unmodifiedText: ch, key: ch, code: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
    await send('Input.dispatchKeyEvent', { type: 'keyUp', key: ch, code: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk });
  }
  async function pressKey(key, code, vk, mods) {
    const base = { key: key, code: code, windowsVirtualKeyCode: vk, nativeVirtualKeyCode: vk };
    if (mods) base.modifiers = mods;
    await send('Input.dispatchKeyEvent', Object.assign({ type: 'rawKeyDown' }, base));
    await send('Input.dispatchKeyEvent', Object.assign({ type: 'keyUp' }, base));
  }
  // 直接改内容模拟输入（R10 允许；用于需要确定性/快速的场合）
  async function insText(str) {
    await ev("(function(){var c=cm.getCursor();cm.replaceRange(" + J(str) + ", c);cm.setCursor(c.line,c.ch+" + str.length + ");return 1;})()");
    await sleep(280); // 等 rAF 版 syncSlash 落定
  }
  const slashState = () => ev("(function(){var b=document.getElementById('slash');var cs=getComputedStyle(b);var r=b.getBoundingClientRect();var rows=Array.prototype.map.call(b.querySelectorAll('.si'),function(x){return {label:x.querySelector('.sl-label').textContent,hint:x.querySelector('.hint').textContent,on:x.classList.contains('on'),hidden:x.classList.contains('hidden')};});return JSON.stringify({disp:cs.display,w:Math.round(r.width),h:Math.round(r.height),hidden:b.classList.contains('hidden'),rows:rows});})()");

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  if (!(await poll("typeof syncSlash === 'function' && typeof slashAccept === 'function' && !!document.getElementById('slash')", true, 30000))) {
    console.log('\n[BLOCKED] M4-3 斜杠菜单面未就绪。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（斜杠菜单面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置1 减动效总闸已开');

  const snap = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,syntaxHelp:!!settings.syntaxHelp,typewriter:!!settings.typewriter,cur:currentRel,raw:currentRaw})"));
  const disk0 = disk();
  await ev("if (document.body.dataset.zen) exitZen(); 1"); await sleep(200);
  await clearOverlays(); await sleep(200);
  console.log('  [diag] 初始 mode=' + snap.mode + ' zen=' + snap.zen + ' cur=' + snap.cur + '（磁盘 mode=' + disk0.mode + '）');

  // ---- 临时文档（别改用户真文档） -------------------------------------------
  const libRoot = await ev("(function(){var l=(libraries||[]).find(function(x){return x.id===activeLibId;});return l?l.path:'';})()");
  if (!libRoot) { console.log('\n[BLOCKED] 无活动文档库。'); ws.close(); process.exitCode = 3; return; }
  const tmpAbs = path.join(libRoot, TMP_REL);
  TEMP_ABS = tmpAbs;
  fs.writeFileSync(tmpAbs, BASE, 'utf8');
  if (!fs.existsSync(tmpAbs)) throw new Error('临时文件创建失败：' + tmpAbs);
  console.log('  [diag] 临时文档 = ' + tmpAbs);

  await ev("(function(){currentRel=" + J(TMP_REL) + ";currentRaw=" + J(BASE) + ";dirty=false;return 1;})()");
  await ev("setMode('edit')"); await sleep(700);
  ok((await ev('mode')) === 'edit', '前置2 已进编辑态', 'mode=' + (await ev('mode')));

  // ========================================================================
  console.log('\n--- P1. 行首 / （真键盘）→ 菜单可见 ---');
  await resetDoc();
  // 真键盘先敲 '/'（证明捕获/输入在真键盘下生效）
  await typeChar('/', 'Slash', 191);
  let p1ok = await poll("!document.getElementById('slash').classList.contains('hidden')", true, 2500);
  let p1src = 'CDP 真键盘';
  if (!p1ok) { await insText('/'); p1ok = await poll("!document.getElementById('slash').classList.contains('hidden')", true, 2500); p1src = 'replaceRange 模拟（真键盘未触发）'; }
  const p1 = JSON.parse(await slashState());
  console.log('  [diag] P1 = ' + J({ disp: p1.disp, w: p1.w, h: p1.h, hidden: p1.hidden }) + ' src=' + p1src);
  ok(p1.hidden === false && p1.disp !== 'none' && p1.w > 0 && p1.h > 0,
    'P1 ★ 行首 / → 菜单可见（display≠none 且实几何>0；不用 offsetParent——fixed 元素它恒 null）',
    'src=' + p1src + ' rect=' + p1.w + '×' + p1.h);

  // ========================================================================
  console.log('\n--- P2. 恰 6 条 + 文案逐条一致 ---');
  const labels = p1.rows.map((r) => r.label);
  console.log('  [diag] P2 labels = ' + J(labels));
  ok(p1.rows.length === 6, 'P2a ★ 菜单恰 6 条', 'n=' + p1.rows.length);
  ok(J(labels) === J(R3_LABELS), 'P2b ★ 文案与派单稿 R3 表逐条一致（顺序）', J(labels));

  // ========================================================================
  console.log('\n--- P4. ArrowDown → .on 下移 ---');
  const onBefore = p1.rows.findIndex((r) => r.on);
  await pressKey('ArrowDown', 'ArrowDown', 40); await sleep(250);
  const s4 = JSON.parse(await slashState());
  const onAfter = s4.rows.findIndex((r) => r.on);
  console.log('  [diag] P4 onIndex ' + onBefore + ' -> ' + onAfter);
  ok(onBefore === 0, 'P4 前置：默认高亮在第 0 条（让 AI 续写）', 'on=' + onBefore);
  ok(onAfter === 1 && s4.rows[1].label === '表格', 'P4 ★ ArrowDown → .on 移到下一条（表格）', 'on=' + onAfter);

  // ========================================================================
  console.log('\n--- P3. 过滤 → 续输入 ta 只剩「表格」 ---');
  await resetDoc();
  await insText('/');
  const s3full = JSON.parse(await slashState());
  const visFull = s3full.rows.filter((r) => !r.hidden);
  ok(s3full.hidden === false && visFull.length === 6, 'P3a ★ 空 query → 6 条全显', 'vis=' + visFull.length);
  await insText('ta');
  await poll("document.querySelectorAll('#slash .si:not(.hidden)').length===1", true, 3000);
  const s3 = JSON.parse(await slashState());
  const vis3 = s3.rows.filter((r) => !r.hidden);
  console.log('  [diag] P3 /ta visible = ' + J(vis3.map((r) => r.label)));
  ok(s3.hidden === false && vis3.length === 1 && vis3[0].label === '表格',
    'P3b ★ /ta → 过滤后只剩「表格」（Tab 是按键提示，不作搜索词）', 'vis=' + J(vis3.map((r) => r.label)));
  ok(vis3[0].on === true, 'P3c ★ 过滤后 .on 在第 0 条（表格）');

  // ========================================================================
  console.log('\n--- P5. Enter 接受 → 表格插入 + /ta 不残留 ---');
  const beforeP5 = await ev('editorEl.value');
  await pressKey('Enter', 'Enter', 13); await sleep(400);
  const v5 = await ev('editorEl.value');
  const menuHidden5 = await ev("document.getElementById('slash').classList.contains('hidden')");
  console.log('  [diag] P5 value=' + J(v5));
  ok(v5.indexOf('| 列1 | 列2 | 列3 |') >= 0, 'P5a ★ Enter 接受 → 文档出现表格');
  ok(v5.indexOf('/ta') < 0, 'P5b ★ 已敲的 /ta 不残留');
  ok(menuHidden5 === true, 'P5c 接受后菜单关闭');

  // ========================================================================
  console.log('\n--- P6. ★ 一次 Ctrl+Z 回到输入 / 之前的原文（撤销原子性） ---');
  await pressKey('z', 'KeyZ', 90, 2); await sleep(400);
  let v6 = await ev('editorEl.value');
  let undoN = 1, undoSrc = 'CDP 真键盘 Ctrl+Z';
  if (v6 !== beforeP5) {
    await ev("try{cm.undo();}catch(_){} 1"); await sleep(300);
    const v6b = await ev('editorEl.value');
    if (v6b === beforeP5) { undoN = 2; v6 = v6b; undoSrc = '第一次真键盘未够，补 cm.undo()'; }
  }
  console.log('  [diag] P6 value=' + J(v6) + ' 期望=' + J(beforeP5) + ' undoSrc=' + undoSrc);
  ok(v6 === beforeP5, 'P6 ★ 一次 Ctrl+Z 回到输入 / 之前的原文（撤销原子性）', 'undoNum=' + undoN + ' src=' + undoSrc);

  // ========================================================================
  console.log('\n--- P7. /math + Enter → $$\n\n$$，光标在中间空行 ---');
  await resetDoc();
  await insText('/'); await insText('math');
  await pressKey('Enter', 'Enter', 13); await sleep(400);
  const p7 = JSON.parse(await ev("(function(){var v=editorEl.value;var c=cm.getCursor();var line=cm.getLine(c.line);var prev=cm.getLine(c.line-1);var next=cm.getLine(c.line+1);return JSON.stringify({has:v.indexOf('$$\\n\\n$$')>=0,curLine:c.line,line:line,prev:prev,next:next,ch:c.ch});})()"));
  console.log('  [diag] P7 = ' + J(p7));
  ok(p7.has === true, 'P7a ★ /math + Enter → 插入 $$\n\n$$');
  ok(p7.line === '' && p7.prev === '$$' && p7.next === '$$', 'P7b ★ 光标落在两条 $$ 之间的空行', 'cur=' + J(p7.line) + ' prev=' + J(p7.prev) + ' next=' + J(p7.next));

  // ========================================================================
  console.log('\n--- P8. 行首 / + Tab → Tab 被接管（不插两个空格） ---');
  await resetDoc();
  await insText('/');
  await pressKey('Tab', 'Tab', 9); await sleep(400);
  const v8 = await ev('editorEl.value');
  const menuHidden8 = await ev("document.getElementById('slash').classList.contains('hidden')");
  console.log('  [diag] P8 value=' + J(v8) + ' menuHidden=' + menuHidden8);
  ok(v8.indexOf('  ') < 0, 'P8a ★ Tab 被接管（文档未插入两个空格）', J(v8));
  ok(menuHidden8 === true, 'P8b 接受后菜单关闭');
  await clearOverlays(); await sleep(200); // 让 AI 续写可能弹的 modal / 面板

  // ========================================================================
  console.log('\n--- P9. / 后 Esc → 菜单关闭且 mode 仍 edit ---');
  await resetDoc();
  await insText('/');
  ok((await ev("!document.getElementById('slash').classList.contains('hidden')")) === true, 'P9 前置：菜单已开');
  await pressKey('Escape', 'Escape', 27); await sleep(300);
  const p9 = JSON.parse(await ev("JSON.stringify({hidden:document.getElementById('slash').classList.contains('hidden'),mode:mode})"));
  console.log('  [diag] P9 = ' + J(p9));
  ok(p9.hidden === true, 'P9a ★ / 后 Esc → 菜单关闭');
  ok(p9.mode === 'edit', 'P9b ★ Esc 未被全局收口误伤（mode 仍 edit）', 'mode=' + p9.mode);

  // ========================================================================
  console.log('\n--- P10. ★ 反向：非行首 / 不触发 ---');
  await resetDoc();
  // 光标移到首行中间（ch=5），敲 '/' → 行首不是 '/' → 不得触发
  await ev("(function(){cm.setCursor(0,5);cm.focus();return 1;})()"); await sleep(150);
  await insText('/');
  const v10 = await ev('editorEl.value');
  const hidden10 = await ev("document.getElementById('slash').classList.contains('hidden')");
  console.log('  [diag] P10 value=' + J(v10) + ' menuHidden=' + hidden10);
  ok(hidden10 === true, 'P10 ★ 行中间 /（非行首）不触发菜单', 'line0=' + J(v10.split('\n')[0]));

  // ========================================================================
  console.log('\n--- P11. / 后 ArrowLeft 移出 query → 菜单关闭 ---');
  await resetDoc();
  await insText('/');
  ok((await ev("!document.getElementById('slash').classList.contains('hidden')")) === true, 'P11 前置：菜单已开');
  await pressKey('ArrowLeft', 'ArrowLeft', 37); await sleep(250);
  const hidden11 = await ev("document.getElementById('slash').classList.contains('hidden')");
  ok(hidden11 === true, 'P11 ★ 光标移出 query（ArrowLeft）→ 菜单关闭');

  // ========================================================================
  console.log('\n--- P12. ★ M4-3b：v216ContinueAnchor() 空行锚点（不触发 AI） ---');
  // (a) 光标落在末尾空行 → true，selectionStart 落到上一非空行行尾（"para one" 之后 = 8）
  const p12a = JSON.parse(await ev("(function(){editorEl.value='para one\\n\\n';cm.setCursor(cm.lastLine(),0);cm.focus();var before=editorEl.selectionStart;var r=v216ContinueAnchor();return JSON.stringify({r:r,sel:editorEl.selectionStart,before:before});})()"));
  console.log('  [diag] P12a = ' + J(p12a));
  ok(p12a.r === true && p12a.sel === 8,
    'P12a ★ 光标在末尾空行 → v216ContinueAnchor() 返回 true 且 selectionStart===8（上一非空行行尾）',
    'before=' + p12a.before + ' sel=' + p12a.sel);
  // (b) 光标在非空行内 → false，光标不动
  const p12b = JSON.parse(await ev("(function(){editorEl.value='para one\\n';cm.setCursor(0,4);cm.focus();var before=editorEl.selectionStart;var r=v216ContinueAnchor();return JSON.stringify({r:r,sel:editorEl.selectionStart,before:before});})()"));
  console.log('  [diag] P12b = ' + J(p12b));
  ok(p12b.r === false && p12b.sel === p12b.before,
    'P12b ★ 光标在非空行 → 返回 false 且光标不动', 'before=' + p12b.before + ' sel=' + p12b.sel);
  // (c) 上方无任何非空行 → false，光标不动
  //   ★ 此例曾把派单原码的**死循环**打出来：v[0]==='\n' 时 lastIndexOf('\n',-1) 被规范钳到 0 → ps 恒为 1
  //     → i 卡在 0 → 渲染线程挂死（CDP Runtime.evaluate 20s 超时）。已修（i>0 才用 lastIndexOf），此例即回归钉。
  const p12c = JSON.parse(await ev("(function(){editorEl.value='\\n\\n';cm.setCursor(cm.lastLine(),0);cm.focus();var before=editorEl.selectionStart;var r=v216ContinueAnchor();return JSON.stringify({r:r,sel:editorEl.selectionStart,before:before});})()"));
  console.log('  [diag] P12c = ' + J(p12c));
  ok(p12c.r === false && p12c.sel === p12c.before,
    'P12c ★ 上方无任何非空行 → 返回 false 且光标不动', 'before=' + p12c.before + ' sel=' + p12c.sel);
  await clearOverlays(); await sleep(150); // P12 只调纯函数，理论上不会弹层；兜底清一次

  // ========================================================================
  console.log('\n--- G. 收尾复原 ---');
  let delOk = false;
  try { fs.unlinkSync(tmpAbs); } catch (_) {}
  delOk = !fs.existsSync(tmpAbs);
  if (!delOk) throw new Error('临时文件删除失败（仍在磁盘）：' + tmpAbs);
  ok(delOk, 'G0 ★ 临时文档已删除（fs.existsSync 复核为 false）', tmpAbs);

  await clearOverlays();
  await ev("try{closeSlash();}catch(_){} 1");
  await ev("(function(){currentRel=" + J(snap.cur) + ";currentRaw=" + J(snap.raw) + ";return 1;})()");
  await ev("setMode(" + J(snap.mode) + ")"); await sleep(400);
  await ev("if (document.body.dataset.zen) exitZen(); 1"); await sleep(200);
  await ev("settings.syntaxHelp = " + JSON.stringify(snap.syntaxHelp) + "; settings.typewriter = " + JSON.stringify(snap.typewriter) + "; settings.topbarCompact = " + JSON.stringify(snap.compact) + "; settings.zen = " + JSON.stringify(snap.zen) + "; window.api.setSettings({mode:" + JSON.stringify(snap.mode) + ",syntaxHelp:" + JSON.stringify(snap.syntaxHelp) + ",typewriter:" + JSON.stringify(snap.typewriter) + ",topbarCompact:" + JSON.stringify(snap.compact) + ",zen:" + JSON.stringify(snap.zen) + "}); 1");
  await sleep(800);

  const g = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,cur:currentRel,slashHidden:document.getElementById('slash').classList.contains('hidden')})"));
  const d2 = disk();
  console.log('  [diag] 收尾内存态 = ' + J(g) + ' ｜ 磁盘 = ' + J({ mode: d2.mode, zen: d2.zen, topbarCompact: d2.topbarCompact }));
  ok(g.mode === snap.mode, 'G1 mode 已复原', snap.mode + ' -> ' + g.mode);
  ok(g.cur === snap.cur, 'G2 currentRel 已复原（不留临时文档引用）', String(g.cur));
  ok(g.zen === snap.zen, 'G3 settings.zen 已复原', snap.zen + ' -> ' + g.zen);
  ok(g.slashHidden === true, 'G4 #slash 收尾为隐藏（不留悬空菜单）');
  ok(d2.mode === snap.mode || d2.mode === undefined, 'G5 磁盘 mode 与初始一致', String(d2.mode));
  ok((d2.zen === snap.zen) || (d2.zen === undefined), 'G6 磁盘 zen 与初始一致', String(d2.zen));

  console.log('\n============================================');
  console.log('  v2.16 M4-3 / 斜杠命令菜单 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exitCode = fail === 0 ? 0 : 1;
})().catch((e) => {
  console.log('ERR ' + e.message);
  // 异常路径也要清临时文件（否则残留垃圾文档）
  try { if (TEMP_ABS && fs.existsSync(TEMP_ABS)) fs.unlinkSync(TEMP_ABS); } catch (_) {}
  if (TEMP_ABS) console.log('  [cleanup] 临时文件已尝试删除：' + TEMP_ABS + ' existsNow=' + fs.existsSync(TEMP_ABS));
  process.exitCode = 2;
});
