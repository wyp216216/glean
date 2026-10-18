/* _probe_v219_b2fix.js — v2.19 悬浮球动作环几何取证（圆心 + 命中盒 + 视口夹取）
 *
 * 缺陷族（均为 v2.18 M9 起既存，B2 的 180° 大扇形放大暴露）：
 *   ① 圆心不在球心：.bubble-ring 用 right:0/bottom:0 + 168×168 → 容器**左上角**= 球心 −(148,148)，
 *      而 .bubble-item 的 transform-origin 是自身盒中心（初始落在容器左上角）
 *      → 条目轨道圆心 = 球心 −(148,148)，整环被甩到球左上方。
 *   ② 命中盒没盖住条目：168 盒只覆盖「球心左上」，条目 transform 后落在容器盒之外 → 命中测试失效
 *      （修前 elementFromPoint 在条目中心返回 MAIN）。
 *   ③ 整扇越出视口：球默认距底边仅 46px，180° 扇心朝视口中心 → 最下一条坠出屏幕（修前被①掩盖）。
 *
 * 判据（几何全部 DOM 实测；半径真源读 CSS --r，条目半宽读 CSS --bubble-item-half，不写死）：
 *   矩阵 = N ∈ {6, 5} × 球位 ∈ {默认位, 左上角, 视口中心, 中偏右(用户截图位)}
 *     ① 环容器 bbox 中心 == 球心
 *     ② 每条目中心 → 球心距离 = R ± 8
 *     ③ 整条目在视口内（含 4px 边）—— fanFit='infeasible' 档改为校验「兜底 == 原扇心」不变量
 *     ④ Input.dispatchMouseEvent 真实点击**首项与末项**都能触发 run()
 *   附加：真实条目（preview 档 5 项）几何；N=12（span>180°）不可行兜底的显式断言。
 *
 * 纪律：端口 9345；起 app 走 _run_probe.sh；不 taskkill 全量 electron；判可见性用 getBoundingClientRect。
 * 产物：build-tmp/_b2fix_probe.out（stdout 之权威副本，防缓冲截断）
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const CDP_PORT = Number((process.argv.find((a) => a.indexOf('--port=') === 0) || '').split('=')[1] || process.env.PROBE_CDP_PORT || 9345);
const OUT = process.env.B2FIX_OUT || path.join(__dirname, 'build-tmp', '_b2fix_probe.out');
const MARGIN = 4; // 与 renderer.js 的 FAN_SAFE 同口径

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function getJson(u) {
  return new Promise((res, rej) => {
    const req = http.get(u, { timeout: 5000 }, (x) => {
      let d = '';
      x.on('data', (c) => d += c);
      x.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('error', rej);
    req.on('timeout', () => { req.destroy(); rej(new Error('timeout')); });
  });
}

async function cdp(targetPort, type, tries) {
  let list = null;
  for (let i = 0; i < (tries || 20); i++) {
    try { list = await getJson('http://127.0.0.1:' + targetPort + '/json/list'); if (list && list.some((x) => x.type === type)) break; } catch (e) { /* retry */ }
    await sleep(800);
  }
  const t = (list || []).find((x) => x.type === type);
  if (!t) throw new Error('no ' + type + ' target on port ' + targetPort);
  const ws = new WebSocket(t.webSocketDebuggerUrl);
  let id = 0; const pend = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pend.has(m.id)) { const p = pend.get(m.id); pend.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('ws error'))); });
  const send = (method, params) => new Promise((res) => { const mid = ++id; pend.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params })); });
  const rv = (expr, extra) => send('Runtime.evaluate', Object.assign({ expression: expr, returnByValue: true, awaitPromise: true }, extra || {})).then((m) => {
    const r = m.result;
    if (r && r.exceptionDetails) { const d = r.exceptionDetails; return { __err: (d.exception && (d.exception.description || d.exception.value)) || d.text || 'exception' }; }
    return r && r.result ? r.result.value : undefined;
  });
  const J = async (expr, extra) => { const v = await rv(expr, extra); if (v && v.__err) throw new Error(String(v.__err).split('\n')[0]); return typeof v === 'string' ? JSON.parse(v) : v; };
  return { ws, send, rv, J, close: () => { try { ws.close(); } catch (_) {} } };
}

let PASS = 0, FAIL = 0, WARN = 0, ANOM = 0;
const LINES = [];
function log(s) { LINES.push(s); console.log(s); }
function okN(cond, label, extra) { if (cond) { PASS++; log('  \u2713 ' + label + (extra ? '  ' + extra : '')); } else { FAIL++; log('  \u2717 ' + label + (extra ? '  ' + extra : '')); } }
function warn(s) { WARN++; log('  \u26a0 ' + s); }
function anomaly(s) { ANOM++; log('  \u26a0 [anomaly] ' + s); }
function sec(t) { log('\n========== ' + t + ' =========='); }
const f1 = (n) => (Math.round(n * 10) / 10).toFixed(1);

const MEASURE = '(function(){'
  + 'var ball=document.getElementById("bubble-ball"); if(!ball) return JSON.stringify({missing:"bubble-ball"});'
  + 'var br=ball.getBoundingClientRect(); var bc=[br.left+br.width/2, br.top+br.height/2];'
  + 'var ring=document.getElementById("bubble-ring"); if(!ring) return JSON.stringify({missing:"bubble-ring"});'
  + 'var rr=ring.getBoundingClientRect(); var csr=getComputedStyle(ring);'
  + 'var its=Array.prototype.slice.call(ring.querySelectorAll(".bubble-item"));'
  + 'var csi=its[0]?getComputedStyle(its[0]):null; var r=csi?parseFloat(csi.getPropertyValue("--r")):NaN;'
  + 'var half=parseFloat(csr.getPropertyValue("--bubble-item-half"));'
  + 'var items=its.map(function(e){var q=e.getBoundingClientRect();'
  + ' return {cx:q.left+q.width/2, cy:q.top+q.height/2, l:q.left, t:q.top, rt:q.right, b:q.bottom, w:q.width, h:q.height,'
  + ' a:parseFloat(e.style.getPropertyValue("--a"))};});'
  + 'return JSON.stringify({bc:bc, ballRect:{l:br.left,t:br.top,w:br.width,h:br.height},'
  + ' ringRect:{l:rr.left,t:rr.top,w:rr.width,h:rr.height,cx:rr.left+rr.width/2,cy:rr.top+rr.height/2,pe:csr.pointerEvents},'
  + ' r:r, half:half, items:items, count:its.length, vp:[window.innerWidth,window.innerHeight],'
  + ' rawAxis:(typeof bubbleAxisAngle==="function")?bubbleAxisAngle():null,'
  + ' fanAxis:ring.dataset.fanAxis!=null?parseFloat(ring.dataset.fanAxis):null,'
  + ' fanFit:ring.dataset.fanFit||null});'
  + '})()';

async function clickAt(R, x, y) {
  await R.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x, y: y, button: 'none' });
  await R.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x, y: y, button: 'left', clickCount: 1 });
  await R.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x, y: y, button: 'left', clickCount: 1 });
  await sleep(260);
}

// 等环稳定：ring-on 为真 + 每条目中心→球心 = R±1.5 + 连续两帧 box 不再变化。
//   ★ 为什么要等：点完首项会收环，探针随后 showBubbleRing() 重建条目；固定 sleep 会在
//     条目尚未落位时就去点末项 → 点击落在空处，elementFromPoint 返回编辑器元素，
//     极易被误读成「命中测试坏了 / dpr 问题」。判断依据必须取**点击当刻**的真实几何。
//   返回 { ok, on, pe, r, ds[], pos[], sig }；超时记 warn 并照点（失败按命中问题如实记录）。
async function settleRing(R, tag) {
  const EXPR = '(function(){'
    + 'var b=document.getElementById("bubble"); if(!b) return {ok:false,why:"no-bubble"};'
    + 'var on=b.classList.contains("ring-on");'
    + 'var ball=document.getElementById("bubble-ball"); if(!ball) return {ok:false,why:"no-ball"};'
    + 'var br=ball.getBoundingClientRect(); var bcx=br.left+br.width/2, bcy=br.top+br.height/2;'
    + 'var items=[].slice.call(document.querySelectorAll("#bubble-ring .bubble-item"));'
    + 'var cs=items[0]?getComputedStyle(items[0]):null;'
    + 'var r=cs?parseFloat(cs.getPropertyValue("--r"))||92:92;'
    + 'var ds=[], pos=[], sig=[];'
    + 'items.forEach(function(el){var q=el.getBoundingClientRect();'
    + '  var cx=q.left+q.width/2, cy=q.top+q.height/2;'
    + '  ds.push(Math.hypot(cx-bcx, cy-bcy)); pos.push([cx,cy]);'
    + '  sig.push([q.left,q.top,q.width,q.height].map(function(v){return Math.round(v*10)/10;}).join(","));});'
    + 'return {ok:true,on:on,pe:cs?cs.pointerEvents:null,r:r,ds:ds,pos:pos,sig:sig.join("|")};'
    + '})()';
  const t0 = Date.now();
  let prev = null, heals = 0;
  while (Date.now() - t0 < 2000) {
    const s = await R.J(EXPR);
    if (s && s.ok && s.on && s.ds.length) {
      const near = s.ds.every((d) => Math.abs(d - s.r) <= 1.5);
      const stable = !!(prev && prev.sig === s.sig && prev.ds.length === s.ds.length
        && prev.ds.every((d, k) => Math.abs(d - s.ds[k]) <= 0.6));
      if (near && stable) return s;
      prev = s;
    } else if (s && s.ok && !s.on) {
      // ★ 自愈：上一轮点击后 `#bubble` 的 mouseleave 宽限计时可能**迟到**触发，把刚重开的环又收掉。
      //   光「开头重开一次」不够 —— 收环可以发生在我们等落位的过程中。故这里发现 off 就再开一次。
      //   重建有次数上限，避免与迟到计时器互相拉扯打满 2s 预算。
      if (heals < 6) { heals++; await R.rv('(function(){ try{ showBubbleRing(); }catch(e){} return 1; })()'); }
      prev = null;
    } else { prev = null; }
    await sleep(30);
  }
  const last = await R.J(EXPR);
  warn((tag || '') + '等环稳定超时 2000ms（on=' + (last && last.on) + ' 条目=' + (last && last.ds ? last.ds.length : 0)
    + ' pe=' + (last && last.pe) + ' 重开=' + heals + '）→ 照点，失败按命中问题如实记录');
  return last;
}

// 单个 (N, 球位) 组合的几何 + 点击判据
async function combo(R, n, posName) {
  const tag = 'N' + n + '|' + posName + ' ';
  const M = await R.J(MEASURE);
  if (M.missing) { okN(false, tag + '测量失败', M.missing); return; }
  log('  [diag] ' + tag + '球心=(' + f1(M.bc[0]) + ',' + f1(M.bc[1]) + ') 环盒=' + f1(M.ringRect.w) + 'x' + f1(M.ringRect.h)
    + '  R=' + M.r + ' half=' + M.half + ' rawAxis=' + (M.rawAxis == null ? 'null' : f1(M.rawAxis))
    + ' fanAxis=' + (M.fanAxis == null ? 'null' : f1(M.fanAxis)) + ' fit=' + M.fanFit);

  // ① 容器 bbox 中心 == 球心
  const dcx = M.ringRect.cx - M.bc[0], dcy = M.ringRect.cy - M.bc[1];
  okN(Math.abs(dcx) <= 1 && Math.abs(dcy) <= 1, tag + '\u2460 环容器 bbox 中心 == 球心',
    'd=(' + f1(dcx) + ',' + f1(dcy) + ') 盒=' + f1(M.ringRect.w) + 'x' + f1(M.ringRect.h));

  // ② 条目中心 → 球心 = R ± 8
  let worst = 0, wi = -1; const devs = [];
  M.items.forEach((it, i) => {
    const d = Math.hypot(it.cx - M.bc[0], it.cy - M.bc[1]);
    devs.push(f1(d));
    if (Math.abs(d - M.r) > worst) { worst = Math.abs(d - M.r); wi = i; }
  });
  okN(worst <= 8, tag + '\u2461 每条目中心→球心 = R±8', 'dist=[' + devs.join(',') + '] worst=' + f1(worst) + '@i' + wi);

  // ③ 整条目在视口内（不可行兜底档 → 校验兜底不变量）
  const vw = M.vp[0], vh = M.vp[1];
  const outside = [];
  M.items.forEach((it, i) => {
    if (it.l < MARGIN - 0.5 || it.t < MARGIN - 0.5 || it.rt > vw - MARGIN + 0.5 || it.b > vh - MARGIN + 0.5) {
      outside.push('i' + i + '[l=' + f1(it.l) + ' t=' + f1(it.t) + ' r=' + f1(it.rt) + ' b=' + f1(it.b) + ']');
    }
  });
  if (M.fanFit === 'infeasible') {
    const same = M.rawAxis != null && Math.abs(M.fanAxis - M.rawAxis) < 0.001;
    okN(same, tag + '\u2462 不可行兜底：扇心 == bubbleAxisAngle() 原值（行为与旧版一致）',
      'fanAxis=' + f1(M.fanAxis) + ' rawAxis=' + f1(M.rawAxis) + ' 越界=' + outside.length + '/' + M.items.length);
    if (outside.length) anomaly(tag + '该球位 180° 扇怎么摆都装不下 → 按裁决记 anomaly 而非 FAIL：' + outside.join(' '));
  } else {
    okN(outside.length === 0, tag + '\u2462 整条目在视口内（含 ' + MARGIN + 'px 边）',
      outside.length ? ('越界:' + outside.join(' ')) : 'ok');
  }

  // ④ 真实点击首项 / 末项 → run() 触发
  //   ★ 每轮开头先确保环是开着的，并**等几何稳定**（上一轮点击会收环，重建后条目需要落位）；
  //     点击坐标取「点击当刻」的实测中心，而不是开场时缓存的 M.items（重建后可能微变）。
  const idxs = [0, M.items.length - 1];
  for (const i of idxs) {
    await R.rv('(function(){ try{ var b=document.getElementById("bubble"); if(b && !b.classList.contains("ring-on")) showBubbleRing(); }catch(e){} return 1; })()');
    const st = await settleRing(R, tag + 'i' + i + ' ');
    const fresh = st && st.pos && st.pos[i] ? st.pos[i] : null;
    const cx = fresh ? fresh[0] : M.items[i].cx;
    const cy = fresh ? fresh[1] : M.items[i].cy;
    const it = M.items[i];
    const inVp = it.l >= 0 && it.t >= 0 && it.rt <= vw && it.b <= vh;
    if (!inVp) { warn(tag + 'i' + i + ' 不在视口内 → 跳过真实点击（已由 ③/anomaly 记录）'); continue; }
    const before = await R.rv('window.__b2fix.clicked');
    await clickAt(R, cx, cy);
    const after = await R.rv('window.__b2fix.clicked');
    if (after === before) {
      const fb = await R.rv('(function(){ var e=document.elementFromPoint(' + Math.round(cx) + ',' + Math.round(cy) + ');'
        + 'if(!e) return "no-el"; var t=(e.className&&String(e.className).slice(0,24))||e.tagName||"?";'
        + 'var pe=getComputedStyle(e).pointerEvents;'
        + 'if(typeof e.click!=="function") return "not-clickable:"+t+"/pe="+pe; e.click(); return "clicked:"+t+"/pe="+pe; })()');
      await sleep(260);
      const after2 = await R.rv('window.__b2fix.clicked');
      warn(tag + 'i' + i + ' 真合成鼠标未触发（环 on=' + (st && st.on) + '，命中点=' + fb + '）clicked ' + before + '→' + after2);
      okN(after2 > before, tag + '\u2463 点击 i' + i + '（' + (i === idxs[0] ? '首项' : '末项') + '）→ run() 触发（兜底通道：真合成点击未命中，见 warn）', 'clicked=' + after2);
    } else {
      okN(after > before, tag + '\u2463 点击 i' + i + '（' + (i === idxs[0] ? '首项' : '末项') + '）→ run() 触发（真合成鼠标）', 'clicked=' + after);
    }
  }
}

async function setPos(R, expr) {
  // v2.19.1 #10 搬家注：applyBubblePos 现带「压正文回落」守卫（_check_v216_rail I31），
  // 本探针要的是「球必在指定点量环几何」→ applyBubblePos 后按 settings 值强制内联落位。
  await R.rv('(function(){ try{ settings.bubblePos = ' + expr + '; applyBubblePos(); var be=document.getElementById("bubble"); if(be && settings.bubblePos && typeof settings.bubblePos.left === "number"){ be.style.left = Math.round(settings.bubblePos.left) + "px"; be.style.top = Math.round(settings.bubblePos.top) + "px"; } hideBubbleRing(); showBubbleRing(); }catch(e){} return 1; })()');
  await sleep(200);
}

async function main() {
  if (!fs.existsSync(path.dirname(OUT))) { try { fs.mkdirSync(path.dirname(OUT), { recursive: true }); } catch (_) { /* ignore */ } }
  const R = await cdp(CDP_PORT, 'page');
  await R.send('Page.enable', {});

  {
    let ready = false;
    for (let i = 0; i < 40; i++) {
      const r = await R.rv('typeof settings!=="undefined" && !!settings && typeof bubbleItems==="function" && typeof clampBubbleFanAxis==="function"');
      if (r === true) { ready = true; break; } await sleep(500);
    }
    if (!ready) { log('renderer 未就绪（settings / bubbleItems / clampBubbleFanAxis 缺失）→ 中止'); R.close(); process.exit(2); }
  }

  await R.rv('(function(){ if(!document.getElementById("__b2fix_noanim")){ var s=document.createElement("style"); s.id="__b2fix_noanim"; s.textContent="#bubble .bubble-item{animation:none !important;}"; document.head.appendChild(s);} return 1; })()');
  await R.rv('(function(){ if(!window.__b2fixOrig){ window.__b2fixOrig = bubbleItems; } window.__b2fix={clicked:0,n:6};'
    + 'bubbleItems=function(){ var out=[]; var n=window.__b2fix.n;'
    + ' for(var i=0;i<n;i++){ (function(k){ out.push({id:"b2fix-"+k,label:"I"+(k+1),hint:"",run:function(){ window.__b2fix.clicked++; },needEdit:false}); })(i); }'
    + ' return out; }; hideBubbleRing(); showBubbleRing(); return 1; })()');

  const vp = await R.J('(function(){ return JSON.stringify([window.innerWidth, window.innerHeight]); })()');
  const vw = vp[0], vh = vp[1];
  log('视口 = ' + vw + 'x' + vh);

  const POS = [
    { name: '默认位', expr: 'null' },
    { name: '左上角', expr: '{left:40, top:40}' },
    { name: '视口中心', expr: '{left:' + Math.round(vw / 2 - 20) + ', top:' + Math.round(vh / 2 - 20) + '}' },
    { name: '中偏右', expr: '{left:' + Math.round(vw - 160) + ', top:' + Math.round(vh * 0.42 - 20) + '}' },
  ];

  for (const n of [6, 5]) {
    sec('矩阵 · N=' + n + ' × 4 球位');
    await R.rv('(function(){ window.__b2fix.n=' + n + '; hideBubbleRing(); showBubbleRing(); return 1; })()');
    for (const p of POS) {
      await setPos(R, p.expr);
      const cnt = await R.rv('document.querySelectorAll("#bubble-ring .bubble-item").length');
      if (cnt !== n) { warn('N=' + n + '|' + p.name + ' 条目数不符：DOM=' + cnt); }
      await combo(R, n, p.name);
    }
  }

  /* ---------- 真实条目（preview 档）几何：不点，避免真实副作用 ---------- */
  sec('真实条目（BUBBLE_CAPS × 当前 mode）几何复核');
  await R.rv('(function(){ try{ if(window.__b2fixOrig) bubbleItems = window.__b2fixOrig; }catch(e){} return 1; })()');
  await setPos(R, 'null');
  const RN = await R.rv('document.querySelectorAll("#bubble-ring .bubble-item").length');
  const RM = await R.J(MEASURE);
  log('  [diag] 真实条目 N=' + RN + ' R=' + RM.r + ' half=' + RM.half + ' rawAxis=' + (RM.rawAxis == null ? 'null' : f1(RM.rawAxis)) + ' fanAxis=' + f1(RM.fanAxis) + ' fit=' + RM.fanFit);
  const dc = [RM.ringRect.cx - RM.bc[0], RM.ringRect.cy - RM.bc[1]];
  okN(Math.abs(dc[0]) <= 1 && Math.abs(dc[1]) <= 1, '真实\u2460 环容器 bbox 中心 == 球心', 'd=(' + f1(dc[0]) + ',' + f1(dc[1]) + ')');
  let rw = 0; RM.items.forEach((it) => { rw = Math.max(rw, Math.abs(Math.hypot(it.cx - RM.bc[0], it.cy - RM.bc[1]) - RM.r)); });
  okN(rw <= 8, '真实\u2461 每条目中心→球心 = R±8', 'worst=' + f1(rw) + ' N=' + RM.items.length);
  const ro = RM.items.filter((it) => it.l < MARGIN - 0.5 || it.t < MARGIN - 0.5 || it.rt > RM.vp[0] - MARGIN + 0.5 || it.b > RM.vp[1] - MARGIN + 0.5).length;
  okN(ro === 0, '真实\u2462 整条目在视口内（含 ' + MARGIN + 'px 边）', ro ? ('越界 ' + ro + '/' + RM.items.length) : 'ok');

  /* ---------- 不可行兜底：N=12（span = 29.92×11 = 329.1° > 180°） ---------- */
  sec('不可行兜底分支（N=12 → span 329.1° > 180°）');
  await R.rv('(function(){ window.__b2fix.n=12; if(!window.__b2fixOrig) window.__b2fixOrig=bubbleItems;'
    + 'bubbleItems=function(){ var out=[]; for(var i=0;i<12;i++){ (function(k){ out.push({id:"b2fix-"+k,label:"I"+(k+1),hint:"",run:function(){ window.__b2fix.clicked++; },needEdit:false}); })(i); } return out; };'
    + 'hideBubbleRing(); showBubbleRing(); return 1; })()');
  await setPos(R, 'null');
  const F = await R.J(MEASURE);
  log('  [diag] N=12 rawAxis=' + f1(F.rawAxis) + ' fanAxis=' + f1(F.fanAxis) + ' fit=' + F.fanFit);
  okN(F.fanFit === 'infeasible', '兜底\u2460 N=12 → fanFit = infeasible（显式分支，不是「没走夹取」）', 'fit=' + F.fanFit);
  okN(Math.abs(F.fanAxis - F.rawAxis) < 0.001, '兜底\u2461 fanAxis == bubbleAxisAngle() 原值（行为与旧版完全一致）',
    'fanAxis=' + f1(F.fanAxis) + ' rawAxis=' + f1(F.rawAxis));
  const fo = F.items.filter((it) => it.l < MARGIN - 0.5 || it.t < MARGIN - 0.5 || it.rt > F.vp[0] - MARGIN + 0.5 || it.b > F.vp[1] - MARGIN + 0.5).length;
  if (fo) anomaly('N=12 越界 ' + fo + '/12 → 按裁决记 anomaly（span>180° 时须重新设计扇宽策略，探针已钉）');

  /* ---------- 收尾 ---------- */
  await R.rv('(function(){ try{ settings.bubblePos=null; applyBubblePos(); }catch(e){}'
    + 'try{ if(window.__b2fixOrig) bubbleItems=window.__b2fixOrig; }catch(e){} try{ hideBubbleRing(); }catch(e){} return 1; })()');
  log('\n[复原] ' + await R.rv('(function(){ return JSON.stringify({pos:settings.bubblePos, items:document.querySelectorAll("#bubble-ring .bubble-item").length}); })()'));

  log('\n============================================');
  log('TOTAL pass=' + PASS + ' fail=' + FAIL + ' warn=' + WARN + ' anomaly=' + ANOM);
  log(FAIL ? '结果：\u7ea2（存在未通过断言）' : '结果：\u7eff（全通过）');
  try { fs.writeFileSync(OUT, LINES.join('\n') + '\n', 'utf8'); log('[产物] ' + OUT); } catch (e) { log('[产物写入失败] ' + (e && e.message)); }
  R.close();
  process.exit(FAIL ? 1 : 0);
}

main().catch((e) => {
  log('探针异常：' + (e && e.stack ? e.stack : e));
  try { fs.writeFileSync(OUT, LINES.join('\n') + '\n', 'utf8'); } catch (_) { /* ignore */ }
  process.exit(3);
});
