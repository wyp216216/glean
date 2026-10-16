/* ============================================================================
 * _probe_v216_reader.js —— v2.16 M4-1b「阅读态零 chrome + 悬停浮现条 + 幽灵品牌」真机探针
 *
 * 对**真实启动**的应用（真 main.js + 真 preload + 真 renderer.js + 真 index.html）走 CDP 断言。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app、沙箱外、且要保活。零第三方依赖。
 *
 * 断言分组（派单稿 §4.2）：
 *   P1 阅读态：body.reader-clean / #topbar 收起（max-height 0 + visibility hidden）/ #zen-hotzone 可见 /
 *      #topbar-hotzone 被禁用
 *   P2 #ghost-brand 可见 + opacity .4 + 文案非空
 *   P3 悬停 #zen-hotzone（CDP 真鼠标）→ #zen-bar .show / opacity 1 / transform none / body.reader-peek
 *   P4 Alt 唤出（CDP 真键盘，回落合成事件）→ 同上
 *   P5 浮现时 #ghost-brand opacity 归 0
 *   P6 切编辑态：reader-clean 撤、#topbar 恢复、#ghost-brand display:none、#zen-hotzone 收
 *   P7 #zen-exit：阅读态隐藏 / zen 态显示
 *   P8 v2.16 M4-1b1：#zen-edit 阅读态浮现条内可见（实几何）→ 真鼠标点击 → 切编辑态 + #topbar 恢复 + 自身隐藏
 *   G 收尾复原：mode / settings.zen / topbarCompact / #zen-bar 收起 / settings.json 磁盘态核对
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

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);
  }
  if (!(await poll("typeof el === 'function' && typeof showZenBar === 'function' && typeof syncReaderChrome === 'function' && !!document.getElementById('ghost-brand')", true, 30000))) {
    console.log('\n[BLOCKED] M4-1b 阅读态面未就绪。');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（阅读态零 chrome 面可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置1 减动效总闸已开（过渡 0s，避免过渡未推进假红）');

  // ---- 快照原态（收尾必复原） -------------------------------------------------
  const snap = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,syntaxHelp:!!settings.syntaxHelp,typewriter:!!settings.typewriter,cur:currentRel})"));
  const disk0 = disk();
  console.log('  [diag] 初始 mode=' + snap.mode + ' zen=' + snap.zen + ' compact=' + snap.compact + ' cur=' + snap.cur + '（磁盘 mode=' + disk0.mode + ' zen=' + disk0.zen + '）');
  // 确保有文档（编辑态 / 标题几何才有真内容）
  if (!snap.cur) {
    const first = await ev("(function(){var s=sequence();return s.length?s[0]:'';})()");
    if (first) { await ev('openFile(' + J(first) + '); 1'); await sleep(600); }
  }
  const curRel = await ev('currentRel');
  console.log('  [diag] 当前文档 = ' + curRel);
  // 归一化：先退出 zen（否则 body[data-zen] display:none 会污染 P1/P6 的几何判定），收尾再还原
  await ev("if (zenActive()) exitZen(); 1"); await sleep(250);

  // ========================================================================
  console.log('\n--- P1. 阅读态零 chrome：body.reader-clean + #topbar 收起 + 热区 ---');
  await ev("setMode('preview')"); await sleep(400);
  const p1 = JSON.parse(await ev("(function(){var t=document.getElementById('topbar');var cs=getComputedStyle(t);var hz=document.getElementById('zen-hotzone');var hcs=getComputedStyle(hz);var hr=hz.getBoundingClientRect();var thz=document.getElementById('topbar-hotzone');return JSON.stringify({rc:document.body.classList.contains('reader-clean'),maxH:cs.maxHeight,vis:cs.visibility,disp:cs.display,hzDisp:hcs.display,hzRect:[Math.round(hr.width),Math.round(hr.height)],thzDisp:getComputedStyle(thz).display,mode:mode});})()"));
  console.log('  [diag] P1 = ' + J(p1));
  ok(p1.rc === true, 'P1a ★ 阅读态 → body.reader-clean === true');
  ok(p1.maxH === '0px', 'P1b ★ #topbar 收起（computed max-height === 0px）', 'maxH=' + p1.maxH);
  ok(p1.vis === 'hidden', 'P1c ★ #topbar visibility === hidden', 'vis=' + p1.vis);
  ok(p1.hzDisp !== 'none' && p1.hzRect[0] > 0 && p1.hzRect[1] > 0,
    'P1d ★ #zen-hotzone 可见（display≠none 且热区有实几何；注：fixed 元素 offsetParent 恒 null，不能用它判可见）',
    'disp=' + p1.hzDisp + ' rect=' + J(p1.hzRect));
  ok(p1.thzDisp === 'none', 'P1e ★ #topbar-hotzone 阅读态被禁用（不与 #zen-hotzone 打架）', 'disp=' + p1.thzDisp);

  // ========================================================================
  console.log('\n--- P2. 幽灵品牌：可见 + opacity .4 + 文案非空 ---');
  const p2 = JSON.parse(await ev("(function(){var g=document.getElementById('ghost-brand');var cs=getComputedStyle(g);return JSON.stringify({vis:g.offsetParent!==null,op:cs.opacity,disp:cs.display,txt:g.textContent.trim()});})()"));
  console.log('  [diag] P2 = ' + J(p2));
  ok(p2.vis === true && p2.disp !== 'none', 'P2a ★ #ghost-brand 阅读态可见', 'disp=' + p2.disp);
  ok(p2.op === '0.4', 'P2b ★ #ghost-brand opacity === 0.4（幽灵字标）', 'op=' + p2.op);
  ok(/Glean/.test(p2.txt), 'P2c ★ #ghost-brand 文案非空（含品牌字标）', J(p2.txt));

  // ========================================================================
  console.log('\n--- P3. 悬停 #zen-hotzone（CDP 真鼠标）→ 浮现条 ---');
  // 先确保条收起；并把指针先挪开（若上一轮指针已停在热区内，直接再报同位 mousemove 不会触发 mouseenter）
  await ev("zenBarEl.classList.remove('show'); document.body.classList.remove('reader-peek'); 1"); await sleep(150);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 600 }); await sleep(400);
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 401, y: 8 });
  const shown = await poll("document.getElementById('zen-bar').classList.contains('show')", true, 4000);
  const p3 = JSON.parse(await ev("(function(){var b=document.getElementById('zen-bar');var cs=getComputedStyle(b);return JSON.stringify({show:b.classList.contains('show'),op:cs.opacity,tf:cs.transform,peek:document.body.classList.contains('reader-peek')});})()"));
  console.log('  [diag] P3 = ' + J(p3));
  ok(shown && p3.show === true, 'P3a ★ 悬停顶缘热区 → #zen-bar 有 .show（真鼠标 mouseMoved）');
  ok(parseFloat(p3.op) > 0.9, 'P3b ★ 浮现条 opacity → 1（实测可见，非仅类名）', 'op=' + p3.op);
  ok(p3.tf === 'none', 'P3c ★ 浮现条 transform 归位（none，已滑入）', 'tf=' + p3.tf);
  ok(p3.peek === true, 'P3d body.reader-peek 置位（幽灵品牌让位）');

  // ========================================================================
  console.log('\n--- P5. 浮现时 #ghost-brand opacity 归 0 ---');
  const p5 = await ev("getComputedStyle(document.getElementById('ghost-brand')).opacity");
  ok(p5 === '0', 'P5 ★ 浮现条接管时 #ghost-brand opacity === 0（不重影）', 'op=' + p5);

  // ========================================================================
  console.log('\n--- P4. Alt 唤出（CDP 真键盘，回落合成事件）---');
  // 先收起
  await ev("zenBarEl.classList.remove('show'); document.body.classList.remove('reader-peek'); 1"); await sleep(150);
  const before4 = await ev("document.getElementById('zen-bar').classList.contains('show')");
  await send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, nativeVirtualKeyCode: 18 });
  await send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'Alt', code: 'AltLeft', windowsVirtualKeyCode: 18, nativeVirtualKeyCode: 18 });
  let altOk = await poll("document.getElementById('zen-bar').classList.contains('show')", true, 2500);
  let altSrc = 'CDP-Input';
  if (!altOk) {
    await ev("document.dispatchEvent(new KeyboardEvent('keydown',{key:'Alt',bubbles:true})); 1");
    altOk = await poll("document.getElementById('zen-bar').classList.contains('show')", true, 2500);
    altSrc = '合成 KeyboardEvent（CDP Input 未触发）';
  }
  const p4 = JSON.parse(await ev("(function(){var b=document.getElementById('zen-bar');var cs=getComputedStyle(b);return JSON.stringify({show:b.classList.contains('show'),op:cs.opacity,peek:document.body.classList.contains('reader-peek')});})()"));
  console.log('  [diag] P4 = ' + J(p4) + ' altSrc=' + altSrc);
  ok(before4 === false, 'P4b 前置：Alt 之前 #zen-bar 已收起（证明是 Alt 唤出）');
  ok(altOk && p4.show === true, 'P4a ★ Alt 键 → #zen-bar 浮现（阅读态键盘可达）', 'src=' + altSrc);
  ok(parseFloat(p4.op) > 0.9 && p4.peek === true, 'P4c ★ Alt 唤出后 opacity→1 且 body.reader-peek 置位', 'op=' + p4.op);

  // ========================================================================
  console.log('\n--- P7. #zen-exit：阅读态隐藏 / zen 态显示 ---');
  const exRead = await ev("document.getElementById('zen-exit').classList.contains('hidden')");
  ok(exRead === true, 'P7a ★ 阅读态零 chrome 下 #zen-exit 隐藏（zen 专用语义）');
  await ev("enterZen(false)"); await sleep(300);
  const zenBarState = JSON.parse(await ev("(function(){var b=document.getElementById('zen-bar');var hz=document.getElementById('zen-hotzone');return JSON.stringify({zen:document.body.dataset.zen==='on',exitHidden:document.getElementById('zen-exit').classList.contains('hidden'),hzDisp:getComputedStyle(hz).display});})()"));
  await ev("showZenBar()"); await sleep(300);
  const exZen = await ev("document.getElementById('zen-exit').classList.contains('hidden')");
  console.log('  [diag] P7 zen = ' + J(zenBarState));
  ok(zenBarState.zen === true, 'P7b 前置：enterZen 后 data-zen === on');
  ok(exZen === false, 'P7c ★ zen 态下 #zen-exit 显示（能力不丢）');
  await ev("exitZen()"); await sleep(300);

  // ========================================================================
  console.log('\n--- P8. #zen-edit：阅读态浮现条里的「切回编辑态」鼠标出口 ---');
  await ev("setMode('preview')"); await sleep(300);
  await ev("zenBarEl.classList.remove('show'); document.body.classList.remove('reader-peek'); 1"); await sleep(120);
  await ev("showZenBar()"); await sleep(300);
  const ze = JSON.parse(await ev("(function(){var b=document.getElementById('zen-edit');var cs=getComputedStyle(b);var r=b.getBoundingClientRect();return JSON.stringify({show:document.getElementById('zen-bar').classList.contains('show'),disp:cs.display,w:Math.round(r.width),h:Math.round(r.height),txt:b.textContent.trim()});})()"));
  console.log('  [diag] P8 = ' + J(ze));
  ok(ze.show === true, 'P8a 前置：浮现条已唤出（.show）');
  ok(ze.disp !== 'none' && ze.w > 0 && ze.h > 0,
    'P8b ★ 阅读态浮现条内 #zen-edit 可见（display≠none 且实几何>0；不用 offsetParent——#zen-bar 为 fixed，offsetParent 恒 null）',
    'disp=' + ze.disp + ' rect=' + ze.w + '×' + ze.h);
  ok(/编辑/.test(ze.txt), 'P8c #zen-edit 文案 = 编辑（可见按钮）', J(ze.txt));
  // 真鼠标点击 #zen-edit 中心
  await ev("(function(){var b=document.getElementById('zen-edit');var r=b.getBoundingClientRect();window.__zeC={x:Math.round(r.left+r.width/2),y:Math.round(r.top+r.height/2)};return 1;})()");
  const zeC = JSON.parse(await ev('JSON.stringify(window.__zeC)'));
  await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: zeC.x, y: zeC.y, button: 'left', clickCount: 1 });
  await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: zeC.x, y: zeC.y, button: 'left', clickCount: 1 });
  const zeOk = await poll("mode === 'edit'", true, 4000);
  const ze2 = JSON.parse(await ev("(function(){var t=document.getElementById('topbar');var cs=getComputedStyle(t);var b=document.getElementById('zen-edit');return JSON.stringify({mode:mode,rc:document.body.classList.contains('reader-clean'),maxH:cs.maxHeight,vis:cs.visibility,zeHidden:b.classList.contains('hidden'),zeDisp:getComputedStyle(b).display});})()"));
  console.log('  [diag] P8 after click = ' + J(ze2) + ' clickedAt=' + J(zeC));
  ok(zeOk && ze2.mode === 'edit', 'P8d ★ 点击 #zen-edit → 进入编辑态（走 requestMode(\'edit\')）', 'mode=' + ze2.mode);
  ok(ze2.rc === false, 'P8e ★ 点击后 body.reader-clean 撤销');
  ok(ze2.maxH !== '0px' && ze2.vis !== 'hidden', 'P8f ★ 点击后 #topbar 恢复可见', 'maxH=' + ze2.maxH + ' vis=' + ze2.vis);
  ok(ze2.zeHidden === true, 'P8g ★ 切编辑态后 #zen-edit 自身变隐藏（该出口只在阅读态零 chrome 出现）');

  // ========================================================================
  console.log('\n--- P6. 切编辑态：零 chrome 撤销 ---');
  await ev("setMode('edit')"); await sleep(600);
  const p6 = JSON.parse(await ev("(function(){var t=document.getElementById('topbar');var cs=getComputedStyle(t);var g=document.getElementById('ghost-brand');var hz=document.getElementById('zen-hotzone');return JSON.stringify({rc:document.body.classList.contains('reader-clean'),maxH:cs.maxHeight,vis:cs.visibility,gDisp:getComputedStyle(g).display,hzDisp:getComputedStyle(hz).display,mode:mode});})()"));
  console.log('  [diag] P6 = ' + J(p6));
  ok(p6.rc === false, 'P6a ★ 编辑态 → body.reader-clean 撤销');
  ok(p6.maxH !== '0px' && p6.vis !== 'hidden', 'P6b ★ #topbar 恢复（max-height 非 0 且可见）', 'maxH=' + p6.maxH + ' vis=' + p6.vis);
  ok(p6.gDisp === 'none', 'P6c ★ #ghost-brand display:none（编辑态不显幽灵品牌）', 'disp=' + p6.gDisp);
  ok(p6.hzDisp === 'none', 'P6d #zen-hotzone 编辑态收起（display:none，非 zen 非阅读）', 'disp=' + p6.hzDisp);

  // ========================================================================
  console.log('\n--- G. 收尾复原 ---');
  // v2.16 M4-1b1：先把指针移开顶缘热区——否则阅读态下 #zen-hotzone 在光标正下方由 display:none 变 block，
  //   Chrome 会补发 hover（mouseenter）→ showZenBar() 又把条弹出，G4 会假红（探针收尾问题，非产品缺陷）
  await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 400, y: 600 }); await sleep(250);
  await ev("setMode(" + J(snap.mode) + ")"); await sleep(350);
  await ev("if (document.body.dataset.zen) exitZen(); 1"); await sleep(200);
  // 还原持久化键（probe 可能改到 mode / syntaxHelp / typewriter / zen / topbarCompact）
  await ev("settings.syntaxHelp = " + JSON.stringify(snap.syntaxHelp) + "; settings.typewriter = " + JSON.stringify(snap.typewriter) + "; settings.topbarCompact = " + JSON.stringify(snap.compact) + "; settings.zen = " + JSON.stringify(snap.zen) + "; applyTopbarCompact(); window.api.setSettings({mode:" + JSON.stringify(snap.mode) + ",syntaxHelp:" + JSON.stringify(snap.syntaxHelp) + ",typewriter:" + JSON.stringify(snap.typewriter) + ",topbarCompact:" + JSON.stringify(snap.compact) + ",zen:" + JSON.stringify(snap.zen) + "}); 1");
  await sleep(800);
  await ev("zenBarEl.classList.remove('show'); document.body.classList.remove('reader-peek'); 1"); await sleep(250);

  const g = JSON.parse(await ev("JSON.stringify({mode:mode,zen:!!settings.zen,compact:!!settings.topbarCompact,rc:document.body.classList.contains('reader-clean'),show:document.getElementById('zen-bar').classList.contains('show')})"));
  const d2 = disk();
  console.log('  [diag] 收尾内存态 = ' + J(g) + ' ｜ 磁盘 = ' + J({ mode: d2.mode, zen: d2.zen, topbarCompact: d2.topbarCompact }));
  ok(g.mode === snap.mode, 'G1 mode 已复原', snap.mode + ' -> ' + g.mode);
  ok(g.zen === snap.zen, 'G2 settings.zen 已复原', snap.zen + ' -> ' + g.zen);
  ok(g.compact === snap.compact, 'G3 settings.topbarCompact 已复原', snap.compact + ' -> ' + g.compact);
  ok(g.show === false, 'G4 #zen-bar 已收起（不留 .show）');
  ok(d2.mode === snap.mode || d2.mode === undefined, 'G5 磁盘 mode 与初始一致', String(d2.mode));
  ok((d2.zen === snap.zen) || (d2.zen === undefined), 'G6 磁盘 zen 与初始一致', String(d2.zen));
  ok((d2.topbarCompact === snap.compact) || (d2.topbarCompact === undefined), 'G7 磁盘 topbarCompact 与初始一致', String(d2.topbarCompact));

  console.log('\n============================================');
  console.log('  v2.16 M4-1b 阅读态零 chrome 真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close(); process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.log('ERR ' + e.message); process.exit(2); });
