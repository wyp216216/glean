/* ============================================================================
 * _probe_v2191_uifix.js —— v2.19.1 界面快修批（#9/#11/#6/#5）真机几何探针（一次性验证用）
 *
 * 验的是**静态门禁测不到的布局事实**：
 *   S  #statusbar 已是 body 直属全宽末行（left≈0 / right≈innerWidth / bottom≈innerHeight，
 *      且 #shell-row 底边 = #statusbar 顶边，中段吃掉剩余高度）
 *   F  任何宽度下 #btn-topbar-fold 完整可见可点（宽高>0、右边界≤视口宽、中心点命中的是自己）
 *   G  云/Git 簇迁入 .tb-right 后事件链仍通（#sync-info no-drag / #btn-git 点击开 #git-panel）
 *   R  rail 标签顺序 = docs/recent/search/diary/note/meeting/todo/ai + recent 注入 <svg>（history）
 *
 * 运行：bash _run_probe.sh _probe_v2191_uifix.js 9341
 * ========================================================================== */
'use strict';
const fs = require('fs');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9333);

let pass = 0, fail = 0;
const fails = [];
const ok = (c, label, extra) => { if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); } else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);

function getJson(url) {
  return new Promise((res, rej) => {
    const req = require('http').get(url, (r) => { let b = ''; r.on('data', (c) => { b += c; }); r.on('end', () => { try { res(JSON.parse(b)); } catch (e) { rej(e); } }); });
    req.on('error', rej);
    req.setTimeout(5000, () => { req.destroy(new Error('http timeout')); });
  });
}

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (ev) => { let m; try { m = JSON.parse(ev.data); } catch (_) { return; } if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); } });
  await new Promise((res, rej) => { const t = setTimeout(() => rej(new Error('WebSocket 连接超时')), 6000); ws.addEventListener('open', () => { clearTimeout(t); res(); }); ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); }); });
  const send = (method, params) => new Promise((res, rej) => { const mid = ++id; const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 超时：' + method)); }, 20000); pending.set(mid, (m) => { clearTimeout(t); res(m); }); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) { const d = r.result.exceptionDetails; throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text)); }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) { const t0 = Date.now(); while (Date.now() - t0 < (ms || 20000)) { let v; try { v = await ev(expr); } catch (_) { v = undefined; } if (v === want) return true; await sleep(200); } return false; }

  await send('Runtime.enable', {});
  const ready = await poll("typeof el === 'function' && !!window.api", true, 30000);
  if (!ready) throw new Error('页面未就绪');
  await ev("document.body.dataset.reducedMotion='on'; (function(){ if (typeof zenActive==='function' && zenActive()) exitZen(); return true; })(); 1");
  await sleep(300);

  // 归一化：出 zen、进**编辑态**（顶栏可见态）。★ 不能用预览/阅读态：M4-1b 阅读态零 chrome 会把
  //   #topbar 整条 visibility:hidden，且 #zen-hotzone（顶部 24px 唤出热区，body.reader-clean 时 display:block）
  //   会盖在顶栏上方 —— 这是**既有设计**（与 #11 无关），在该态量折叠钮必然命中热区。
  await ev("(async function(){ if (typeof zenActive==='function' && zenActive()) exitZen(); if (typeof mode!=='undefined' && mode!=='edit' && typeof setMode==='function') await setMode('edit'); return true; })()");
  await sleep(500);
  ok(await ev("!document.body.classList.contains('reader-clean')") === true,
    '前置 ★ 已归一化到顶栏可见态（非 reader-clean；阅读态下顶栏被 #zen-hotzone 覆盖属既有设计）');

  console.log('\n--- S. #statusbar 全宽末行 ---');
  const sb = JSON.parse(await ev("(function(){var s=document.getElementById('statusbar');var r=s.getBoundingClientRect();var row=document.getElementById('shell-row').getBoundingClientRect();return JSON.stringify({parentIsBody:s.parentElement===document.body,left:r.left,right:r.right,top:r.top,bottom:r.height?r.bottom:0,h:r.height,vw:window.innerWidth,vh:window.innerHeight,rowBottom:row.bottom,prev:null});})()"));
  ok(sb.parentIsBody === true, 'S1 ★ #statusbar 父容器是 body（不再关在 #reader-wrap 里）');
  ok(sb.left <= 1 && Math.abs(sb.right - sb.vw) <= 1, 'S2 ★ 底栏横贯全宽（left≈0 且 right≈innerWidth）', 'left=' + sb.left.toFixed(1) + ' right=' + sb.right.toFixed(1) + ' vw=' + sb.vw);
  ok(Math.abs(sb.bottom - sb.vh) <= 1, 'S3 ★ 底栏贴底（bottom≈innerHeight）', 'bottom=' + sb.bottom.toFixed(1) + ' vh=' + sb.vh);
  ok(Math.abs(sb.rowBottom - sb.top) <= 1, 'S4 ★ #shell-row 底边 = #statusbar 顶边（中段吃掉剩余高度，无塌陷无重叠）', 'rowBottom=' + sb.rowBottom.toFixed(1) + ' sbTop=' + sb.top.toFixed(1));
  ok(sb.h > 16 && sb.h < 60, 'S5 底栏高度合理（未被压成 0 或撑爆）', 'h=' + sb.h.toFixed(1));
  const sbIds = JSON.parse(await ev("(function(){var ids=['status-file','status-count','status-page','status-dirty','status-cols','status-mmdual','status-zen','status-fullscreen','status-shortcuts','status-clock'];var miss=ids.filter(function(i){return !document.getElementById(i);});return JSON.stringify({miss:miss,sp:!!document.querySelector('#statusbar .flex-sp')});})()"));
  ok(sbIds.miss.length === 0 && sbIds.sp, 'S6 ★ 底栏 10 子 id + .flex-sp 齐备', 'miss=' + J(sbIds.miss));

  console.log('\n--- F. 折叠钮任何宽度下可见可点 ---');
  async function foldCheck(tag) {
    const f = JSON.parse(await ev("(function(){var b=document.getElementById('btn-topbar-fold');var r=b.getBoundingClientRect();var cx=r.left+r.width/2, cy=r.top+r.height/2;var hit=document.elementFromPoint(cx,cy);return JSON.stringify({w:r.width,h:r.height,right:r.right,vw:window.innerWidth,hitIsSelf:!!hit&&(hit===b||b.contains(hit)),cs:getComputedStyle(b).display,hitTag:hit?hit.tagName:'',hitId:hit?(hit.id||''):'',hitCls:hit?String(hit.className||''):''});})()"));
    console.log('  [diag] ' + tag + ' hit = <' + f.hitTag + (f.hitId ? ' #' + f.hitId : '') + (f.hitCls ? ' .' + String(f.hitCls).split(' ').join('.') : '') + '>');
    ok(f.cs !== 'none' && f.w > 0 && f.h > 0, tag + ' · 宽高>0', 'w=' + f.w.toFixed(1) + ' h=' + f.h.toFixed(1));
    ok(f.right <= f.vw + 0.5, tag + ' · 右边界 ≤ 视口宽', 'right=' + f.right.toFixed(1) + ' vw=' + f.vw);
    ok(f.hitIsSelf === true, tag + ' · 中心点命中的是折叠钮自身（无兄弟遮挡）', 'hitIsSelf=' + f.hitIsSelf);
    return f;
  }
  await foldCheck('F1(默认宽)');
  await send('Emulation.setDeviceMetricsOverride', { width: 1100, height: 700, deviceScaleFactor: 0, mobile: false });
  await sleep(350);
  await foldCheck('F2(1100px)');
  const kbdNone = await ev("getComputedStyle(document.querySelector('#topbar .tb-cmd-kbd')).display === 'none'");
  ok(kbdNone === true, 'F3 ★ ≤1100px 第一级降级：.tb-cmd-kbd 已收起');
  const syncTxtNone = await ev("getComputedStyle(document.getElementById('sync-text')).display === 'none'");
  ok(syncTxtNone === true, 'F4 ★ ≤1100px 云/Git 簇窄态只留状态点（#sync-text 收起）');
  await send('Emulation.setDeviceMetricsOverride', { width: 900, height: 600, deviceScaleFactor: 0, mobile: false });
  await sleep(350);
  await foldCheck('F5(900px 最小宽)');
  const segCollapsed = JSON.parse(await ev("(function(){var seg=document.getElementById('mode-seg');var opts=[].slice.call(seg.querySelectorAll('.mode-opt'));var hiddenN=opts.filter(function(o){return getComputedStyle(o).display==='none';}).length;return JSON.stringify({total:opts.length,hiddenN:hiddenN,activeShown:getComputedStyle(seg.querySelector('.mode-opt.active')).display!=='none'});})()"));
  ok(segCollapsed.total === 3 && segCollapsed.hiddenN === 2 && segCollapsed.activeShown === true,
    'F6 ★ ≤980px 第三级降级：#mode-seg 只留当前项文字（非激活 2 项收起）', J(segCollapsed));
  const midZero = await ev("getComputedStyle(document.querySelector('#topbar .tb-mid')).minWidth === '0px'");
  ok(midZero === true, 'F7 ★ .tb-mid min-width 归 0（200px 下限已退役，不把右区挤出视口）');
  await send('Emulation.clearDeviceMetricsOverride', {});
  await sleep(350);

  console.log('\n--- G. 云 / Git 簇迁顶栏后事件链 ---');
  const gz = JSON.parse(await ev("(function(){var bar=document.getElementById('sync-bar');var info=document.getElementById('sync-info');var git=document.getElementById('btn-git');var r=info.getBoundingClientRect();return JSON.stringify({barParent:bar.parentElement.className,infoInBar:bar.contains(info),gitInBar:bar.contains(git),inTbRight:bar.parentElement.classList.contains('tb-right'),appRegion:getComputedStyle(info).webkitAppRegion,w:r.width,h:r.height,gitText:git.textContent});})()"));
  ok(gz.inTbRight === true && gz.infoInBar && gz.gitInBar, 'G1 ★ #sync-bar 整簇（info/sync-now/git）都在 .tb-right 内', 'barParent=' + gz.barParent);
  ok(gz.appRegion === 'no-drag', 'G2 ★★ #sync-info 计算态 -webkit-app-region = no-drag（拖拽区放行，点击才有效）', 'appRegion=' + gz.appRegion);
  ok(gz.w > 0 && gz.h > 0, 'G3 #sync-info 可见（宽高>0）', 'w=' + gz.w.toFixed(1) + ' h=' + gz.h.toFixed(1));
  ok(gz.gitText === 'Git', 'G4 #btn-git 文案原样（只搬 DOM）');
  const panelBefore = await ev("document.getElementById('git-panel').classList.contains('hidden')");
  await ev("document.getElementById('btn-git').click(); 1");
  await sleep(400);
  const panelAfter = await ev("document.getElementById('git-panel').classList.contains('hidden')");
  ok(panelBefore === true && panelAfter === false, 'G5 ★★ 事件链通：点 #btn-git → #git-panel 打开（监听绑元素自身，搬父不受影响）',
    'before=' + panelBefore + ' after=' + panelAfter);
  await ev("(function(){var p=document.getElementById('git-panel');if(p&&!p.classList.contains('hidden'))p.classList.add('hidden');return true;})(); 1");
  const syncTxtBefore = await ev("document.getElementById('sync-text').textContent");
  ok(typeof syncTxtBefore === 'string' && syncTxtBefore.length > 0, 'G6 #sync-text 文案由 renderer 刷新逻辑照常填充（零改动前提成立）', 'txt=' + syncTxtBefore);

  console.log('\n--- R. rail 顺序 + recent 用 history 图标 ---');
  const rail = JSON.parse(await ev("(function(){var t=[].slice.call(document.querySelectorAll('#activity-rail .rail-tab'));return JSON.stringify({order:t.map(function(x){return x.dataset.tab;}),recentSvg:(t.filter(function(x){return x.dataset.tab==='recent';})[0]||{}).innerHTML||''});})()"));
  ok(rail.order.join(',') === 'docs,recent,search,diary,note,meeting,todo,ai',
    'R1 ★ rail 顺序 = docs/recent/search/diary/note/meeting/todo/ai（recent 在 docs 正下方）', J(rail.order));
  ok(rail.recentSvg.indexOf('<svg') === 0 && rail.recentSvg.indexOf('viewBox="0 0 24 24"') > 0,
    'R2 ★ 「最近」标签已注入 history 内联 SVG（不再是 Unicode glyph）', 'len=' + rail.recentSvg.length);
  ok(rail.recentSvg.indexOf('A7.4 7.4 0 1 1') > 0, 'R3 ★ history 图标为断环（A 弧命令在场，与 clock 完整圆区分）');

  console.log('\n===== v2.19.1 界面快修批探针：' + pass + ' pass / ' + fail + ' fail =====');
  if (fail) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); }
  try { fs.mkdirSync('build-tmp', { recursive: true }); } catch (_) {}
  fs.writeFileSync('build-tmp/_v2191_uifix_probe.json', J({ pass: pass, fail: fail, fails: fails }));
  ws.close();
  process.exitCode = fail ? 1 : 0;
})().catch((e) => { console.error('[PROBE ERROR]', e && e.message); process.exit(2); });
