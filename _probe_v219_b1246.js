/* _probe_v219_b1246.js — v2.19 B 线真机取证（对 54f2420 的 app 代码）
 *
 * 覆盖：
 *   B3  #zen-bar 动效同源化（值等价 200ms == 0.2s + 减动效行为不变）
 *   B2  气泡环几何多档（1/2/3/6/12）：步进 ≥ minStep / 不重叠 / 轴角方向
 *   B4  #btn-ai-topbar 退役（DOM 不存在）+ AI 面板仍有可用入口（能力未丢）
 *   B6  右击文档「打开所在文件夹」workbench:reveal（★ 不真触发文件管理器）
 *   E   18 主题走查：rail 8 标签 / #type-ops / #zen-bar / 气泡环 / 顶栏
 *
 * 纪律（照 v2.18/v2.19 探针范式）：
 *   · 起 app 与跑探针同一条 bash（见 _run_probe.sh）；端口默认 9340
 *   · 隔离 profile；本探针显式 process.exit 便于驱动脚本取 rc
 *   · ★ 判可见性用 getBoundingClientRect().width/height > 0，不用 getComputedStyle().display
 *   · ★ 浮层终态一律轮询，不 fixed sleep
 *   · ★ B6 ok:true 需主进程侧桩 shell.showItemInFolder（PROBE_INSPECT_PORT 提供时才有；
 *        无则跳过并如实记「未取证」，绝不真弹资源管理器）
 *
 * 产物：截图 + 主题表 JSON 落 B1246_OUT_DIR（默认 outputs/v2.19需求/），不入仓库。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');

const CDP_PORT = Number((process.argv.find((a) => a.indexOf('--port=') === 0) || '').split('=')[1] || process.env.PROBE_CDP_PORT || 9340);
const INSP_PORT = Number(process.env.PROBE_INSPECT_PORT || 0);
const OUT_DIR = process.env.B1246_OUT_DIR || 'C:/Users/71941/WorkBuddy/文本摘抄/outputs/v2.19需求';
const SHOT_DIR = path.join(OUT_DIR, 'shots-v219-b1246');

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

let PASS = 0, FAIL = 0; const LINES = []; const WARNS = []; const ANOM = [];
function log(s) { LINES.push(s); console.log(s); }
function okN(cond, label, extra) { if (cond) { PASS++; log('  \u2713 ' + label + (extra ? '  ' + extra : '')); } else { FAIL++; log('  \u2717 ' + label + (extra ? '  ' + extra : '')); } }
function warn(s) { WARNS.push(s); log('  \u26a0 ' + s); }
function anomaly(s) { ANOM.push(s); log('  \u26a0 [异常] ' + s); }
function sec(t) { log('\n===== ' + t + ' ====='); }

/* ---------- 颜色工具（对比度） ---------- */
function parseColor(c) {
  const m = String(c).match(/rgba?\(([^)]+)\)/);
  if (!m) return null;
  const p = m[1].split(',').map((x) => parseFloat(x.trim()));
  if (p.length < 3 || p.some((v) => !isFinite(v))) return null;
  return { r: p[0], g: p[1], b: p[2], a: p.length > 3 ? p[3] : 1 };
}
function lum(c) { const f = (v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4); }; return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b); }
function contrast(fg, bg) { const a = parseColor(fg), b = parseColor(bg); if (!a || !b) return null; const L1 = lum(a), L2 = lum(b); const hi = Math.max(L1, L2), lo = Math.min(L1, L2); return (hi + 0.05) / (lo + 0.05); }
function dist2(p, q) { return Math.hypot(p[0] - q[0], p[1] - q[1]); }

async function main() {
  if (!fs.existsSync(SHOT_DIR)) fs.mkdirSync(SHOT_DIR, { recursive: true });

  const R = await cdp(CDP_PORT, 'page');
  await R.send('Page.enable', {});
  // 等 renderer 就绪（settings 初始化完成）——否则 ORIG 快照取 settings 会 ReferenceError 假红
  {
    let ready = false;
    for (let i = 0; i < 40; i++) { const r = await R.rv('typeof settings!=="undefined" && !!settings'); if (r === true) { ready = true; break; } await sleep(500); }
    if (!ready) { log('renderer 未就绪（settings 未初始化）→ 中止'); R.close(); process.exit(2); }
  }
  const shot = async (name) => {
    const m = await R.send('Page.captureScreenshot', { format: 'png' });
    const d = m.result && m.result.data;
    if (!d) { warn('截图失败: ' + name); return false; }
    fs.writeFileSync(path.join(SHOT_DIR, name + '.png'), Buffer.from(d, 'base64'));
    return true;
  };

  // 原始态快照（收尾复原）
  const ORIG = await R.J('(function(){ return JSON.stringify({ theme: settings.theme, sideTab: settings.sideTab, view: (typeof view!=="undefined"?view:null), zen: !!document.body.dataset.zen, ai: settings.aiPaneState, bubblePos: settings.bubblePos, rm: settings.reducedMotion }); })()');
  log('原始态 = ' + JSON.stringify(ORIG));

  /* ================= B3 ================= */
  sec('B3 · #zen-bar 动效同源化（值等价 + 减动效行为不变）');
  try {
    const b3 = await R.J('(function(){ var zb=document.getElementById("zen-bar"); if(!zb) return JSON.stringify({missing:true}); var cs=getComputedStyle(zb); var bd=getComputedStyle(document.body); return JSON.stringify({ token: bd.getPropertyValue("--motion-normal").trim(), dur: cs.transitionDuration, prop: cs.transitionProperty, timing: cs.transitionTimingFunction }); })()');
    log('  [diag] ' + JSON.stringify(b3));
    okN(!b3.missing && b3.token === '200ms', 'B3-1 令牌 --motion-normal = 200ms（同源真源）', 'token=' + b3.token);
    const durs = String(b3.dur).split(',').map((s) => s.trim());
    okN(durs.length >= 2 && durs.every((d) => d === '0.2s'), 'B3-2 \u2605 值等价：#zen-bar computed transition-duration = 0.2s（== 200ms）', 'dur=' + b3.dur);
    okN(/transform/.test(b3.prop) && /opacity/.test(b3.prop), 'B3-3 transition 覆盖 transform + opacity（与旧硬编码同一对）', 'prop=' + b3.prop);
    okN(String(b3.timing).indexOf('cubic-bezier(0.4, 0, 0.2, 1)') >= 0, 'B3-4 缓动取 --ease-inout = cubic-bezier(0.4,0,0.2,1)', 'timing=' + b3.timing);

    const b3r = await R.J('(function(){ window.__b3saveReduced = settings.reducedMotion; settings.reducedMotion = true; if(typeof applyReducedMotion==="function") applyReducedMotion(); var cs=getComputedStyle(document.getElementById("zen-bar")); return JSON.stringify({ attr: document.body.dataset.reducedMotion||null, dur: cs.transitionDuration }); })()');
    okN(b3r.attr === 'on', 'B3-5 减动效开 → body[data-reduced-motion] 落位', 'attr=' + b3r.attr);
    const rd = String(b3r.dur).split(',').map((s) => s.trim());
    okN(rd.every((d) => d === '0s'), 'B3-6 \u2605 减动效下 #zen-bar 时长被全局闸压为 0s（旧硬编码 0.2s 同样被压 0 → 行为不变）', 'dur=' + b3r.dur);
    await R.rv('(function(){ try{ settings.reducedMotion = (window.__b3saveReduced===true); if(typeof applyReducedMotion==="function") applyReducedMotion(); }catch(e){} return 1; })()');
  } catch (e) { okN(false, 'B3 段异常', String(e && e.message)); }

  /* ================= B2 ================= */
  sec('B2 · 气泡环几何多档（1/2/3/6/12）');
  try {
    // 探测侧关掉入场动画（不改 app 代码）：让 getBoundingClientRect 取终态
    await R.rv('(function(){ if(!document.getElementById("__probe_noanim")){ var s=document.createElement("style"); s.id="__probe_noanim"; s.textContent="#bubble .bubble-item{animation:none !important;}"; document.head.appendChild(s);} return 1; })()');
    // 先显示默认环，读几何常量
    const base = await R.J('(function(){ hideBubbleRing(); showBubbleRing(); var ring=document.getElementById("bubble-ring"); var it=ring.querySelector(".bubble-item"); var csr=getComputedStyle(ring); var csi=it?getComputedStyle(it):null; return JSON.stringify({ stepMin: parseFloat(csr.getPropertyValue("--bubble-step-min")), r: it?parseFloat(csi.getPropertyValue("--r")):null, w: it?it.getBoundingClientRect().width:null, count: ring.querySelectorAll(".bubble-item").length, isFn: (typeof bubbleItems==="function") }); })()');
    log('  [diag] 几何常量 ' + JSON.stringify(base));
    okN(Math.abs(base.stepMin - 29.92) < 0.001, 'B2-1 minStep 真源 = CSS --bubble-step-min = 29.92deg（v2.19.1 半径 92 口径）', 'stepMin=' + base.stepMin);
    okN(Math.abs(base.r - 92) < 0.001, 'B2-2 环半径 R 真源 = CSS --r = 92px（v2.19.1 收紧）', 'r=' + base.r);
    okN(base.isFn === true, 'B2-0 bubbleItems 为可覆写的全局函数（探针注入合成 N 档用）', '');

    const minStep = base.stepMin, Rr = base.r, D = base.w;
    const savedOrig = await R.rv('(function(){ if(!window.__origBubbleItems) window.__origBubbleItems = bubbleItems; return 1; })()');

    for (const n of [1, 2, 3, 6, 12]) {
      const res = await R.J('(function(){ var N=' + n + '; bubbleItems = function(){ var out=[]; for(var i=0;i<N;i++){ out.push(CMD_ITEMS[i % CMD_ITEMS.length]); } return out; }; hideBubbleRing(); showBubbleRing(); var ring=document.getElementById("bubble-ring"); var items=Array.prototype.slice.call(ring.querySelectorAll(".bubble-item")); var out={ n:N, count:items.length, angles:[], centers:[] }; items.forEach(function(el){ out.angles.push(parseFloat(el.style.getPropertyValue("--a"))); var r=el.getBoundingClientRect(); out.centers.push([r.left+r.width/2, r.top+r.height/2, r.width, r.left, r.top, r.right, r.bottom]); }); out.viewport=[window.innerWidth, window.innerHeight]; out.axis=(typeof bubbleAxisAngle==="function")?bubbleAxisAngle():null; out.fanAxis=parseFloat(ring.dataset.fanAxis); out.fanFit=ring.dataset.fanFit||null; return JSON.stringify(out); })()');
      const ang = res.angles;
      log('  [diag] N=' + n + ' count=' + res.count + ' angles=[' + ang.map((x) => x.toFixed(2)).join(', ') + '] axis=' + (res.axis == null ? 'null' : res.axis.toFixed(2)));
      okN(res.count === n, 'B2 N=' + n + ' 条目数 = ' + n, 'count=' + res.count);
      if (n === 1) {
        okN(Math.abs(ang[0] - res.axis) < 0.001 || Math.abs(ang[0] - res.axis) > 359.999, 'B2 N=1 单条落在轴角（step=0）', 'a=' + ang[0].toFixed(2) + ' axis=' + res.axis.toFixed(2));
      } else {
        const step = ang[1] - ang[0];
        const uniform = ang.every((a, i) => i === 0 || Math.abs((a - ang[i - 1]) - step) < 1e-6);
        const expectStep = Math.max(minStep, 180 / (n - 1));
        const chord = 2 * Rr * Math.sin((step / 2) * Math.PI / 180);
        const startA = res.fanAxis - (step * (n - 1)) / 2;
        // 实测最小中心距（相邻对）
        let minD = Infinity;
        for (let i = 1; i < res.centers.length; i++) minD = Math.min(minD, dist2(res.centers[i], res.centers[i - 1]));
        okN(uniform, 'B2 N=' + n + ' 步进均匀', 'step=' + step.toFixed(4));
        okN(Math.abs(step - expectStep) < 0.01, 'B2 N=' + n + ' step == max(minStep, 180/(n-1))', 'step=' + step.toFixed(4) + ' expect=' + expectStep.toFixed(4));
        okN(step >= minStep - 1e-9, 'B2 N=' + n + ' \u2605 步进 ≥ minStep(29.92)', 'step=' + step.toFixed(4));
        okN(chord >= D - 0.01, 'B2 N=' + n + ' \u2605 相邻弦距 ≥ 条目直径（不重叠）', 'chord=' + chord.toFixed(2) + ' D=' + D);
        okN(minD >= D - 0.01, 'B2 N=' + n + ' \u2605 实测中心距 ≥ 直径（real DOM 不重叠）', 'minD=' + minD.toFixed(2) + ' D=' + D.toFixed(2));
        okN(Math.abs(ang[0] - startA) < 0.001, 'B2 N=' + n + ' 起点 = 夹取后扇心 − span/2（扇形以扇心对称）', 'a0=' + ang[0].toFixed(3) + ' start=' + startA.toFixed(3));
        // 扇形中位角 ≈ 夹取后扇心（视口夹取可能偏离「朝视口中心」，以 dataset.fanAxis 为准）
        const mid = ang[0] + step * (n - 1) / 2;
        okN(Math.abs(mid - res.fanAxis) < 0.001, 'B2 N=' + n + ' 扇形中位 = 夹取后扇心', 'mid=' + mid.toFixed(3) + ' fanAxis=' + res.fanAxis.toFixed(3) + ' rawAxis=' + (res.axis == null ? 'null' : res.axis.toFixed(3)));
        // ★ 越界检查（v2.19 环几何修正：由 anomaly 升级为**断言**；不可行兜底档只校验兜底不变量）
        const vw = res.viewport[0], vh = res.viewport[1];
        const MARGIN = 4; // 与 renderer FAN_SAFE 同口径
        const outN = res.centers.filter((c) => c[3] < MARGIN - 0.5 || c[4] < MARGIN - 0.5 || c[5] > vw - MARGIN + 0.5 || c[6] > vh - MARGIN + 0.5).length;
        if (res.fanFit === 'infeasible') {
          okN(outN === 0 || Math.abs(res.fanAxis - res.axis) < 0.001,
            'B2 N=' + n + ' \u2605 不可行兜底：扇心 == bubbleAxisAngle() 原值（行为与旧版一致，不静默改进）',
            'fit=infeasible fanAxis=' + res.fanAxis.toFixed(2) + ' axis=' + (res.axis == null ? 'null' : res.axis.toFixed(2)) + ' 越界=' + outN + '/' + n);
        } else {
          okN(outN === 0, 'B2 N=' + n + ' \u2605 整条目在视口内（含 ' + MARGIN + 'px 边；fanFit=' + res.fanFit + '）',
            outN ? ('越界 ' + outN + '/' + n) : 'ok');
        }
      }
    }

    // 轴角方向：4 角
    const vp = await R.J('(function(){ return JSON.stringify([window.innerWidth, window.innerHeight]); })()');
    const vw = vp[0], vh = vp[1];
    const corners = [
      { name: '左上', left: 40, top: 40, qd: [1, 1] },
      { name: '右上', left: Math.max(40, vw - 80), top: 40, qd: [-1, 1] },
      { name: '左下', left: 40, top: Math.max(40, vh - 80), qd: [1, -1] },
      { name: '右下', left: Math.max(40, vw - 80), top: Math.max(40, vh - 80), qd: [-1, -1] },
    ];
    for (const c of corners) {
      // v2.19.1 #10 搬家注：applyBubblePos 现带「压正文回落」守卫（I31），几何测量要的是
      // 「球必在 P 点」→ applyBubblePos 之后强制内联落位（不写 settings，纯测量放球）。
      const r = await R.J('(function(){ var save=settings.bubblePos; settings.bubblePos={left:' + c.left + ',top:' + c.top + '}; if(typeof applyBubblePos==="function") applyBubblePos(); var be=document.getElementById("bubble"); be.style.left=' + c.left + '+\'px\'; be.style.top=' + c.top + '+\'px\'; var b=document.getElementById("bubble").getBoundingClientRect(); var bcx=b.left+b.width/2, bcy=b.top+b.height/2; var dx=window.innerWidth/2-bcx, dy=window.innerHeight/2-bcy; var axis=(typeof bubbleAxisAngle==="function")?bubbleAxisAngle():null; var exp=(Math.abs(dx)<0.5&&Math.abs(dy)<0.5)?225:(Math.atan2(dy,dx)*180/Math.PI); settings.bubblePos=save; if(typeof applyBubblePos==="function") applyBubblePos(); return JSON.stringify({dx:dx,dy:dy,axis:axis,exp:exp}); })()');
      const signOk = Math.sign(Math.round(r.dx)) === c.qd[0] && Math.sign(Math.round(r.dy)) === c.qd[1];
      okN(signOk, 'B2 轴角·球在' + c.name + ' → 球心指向视口中心方向正确', 'dx=' + r.dx.toFixed(1) + ' dy=' + r.dy.toFixed(1));
      okN(Math.abs(r.axis - r.exp) < 0.01, 'B2 轴角·球在' + c.name + ' bubbleAxisAngle() == atan2(球心→视口中心)', 'axis=' + r.axis.toFixed(2) + ' exp=' + r.exp.toFixed(2));
    }

    await R.rv('(function(){ if(window.__origBubbleItems) bubbleItems = window.__origBubbleItems; hideBubbleRing(); return 1; })()');
    void savedOrig;
  } catch (e) { okN(false, 'B2 段异常', String(e && e.message)); }

  /* ================= B4 ================= */
  sec('B4 · 顶栏 AI 钮退役（DOM 不存在）+ AI 入口仍可用');
  try {
    const b4 = await R.J('(function(){ var topbar=document.getElementById("topbar"); var railAi=document.getElementById("ai-rail-ai"); var rr=railAi?railAi.getBoundingClientRect():null; return JSON.stringify({ bt: document.querySelector("#btn-ai-topbar")?1:0, btById: document.getElementById("btn-ai-topbar")?1:0, unset: topbar?topbar.querySelectorAll(".ai-unset").length:(-1), railAi: !!railAi, railAiExists: !!railAi, cmdAi: (typeof CMD_ITEMS!=="undefined")?!!CMD_ITEMS.find(function(x){return x.id==="ai";}):null, pane: !!document.getElementById("ai-pane"), state: document.body.dataset.aiState||null }); })()');
    log('  [diag] ' + JSON.stringify(b4));
    okN(b4.bt === 0 && b4.btById === 0, 'B4-1 \u2605 反向钉：#btn-ai-topbar 已不在 DOM（querySelector/getElementById 双查为空）', 'q=' + b4.bt + ' byId=' + b4.btById);
    okN(b4.unset === 0, 'B4-2 顶栏内 .ai-unset 未配置角标已清零（随钮退役）', 'unset=' + b4.unset);
    okN(b4.railAi === true, 'B4-3 AI 面板折叠态 rail 入口 #ai-rail-ai 仍在 DOM', '');
    okN(b4.cmdAi === true, 'B4-4 命令面板 AI 项（CMD_ITEMS id=ai）仍在', '');
    okN(b4.pane === true, 'B4-5 #ai-pane 面板本体仍在 DOM', '');

    // 功能验证：折叠态 rail → 点入口 → 展开
    const f = await R.J('(function(){ try{ if(typeof setAiPaneState==="function") setAiPaneState("rail"); }catch(e){} return JSON.stringify({ state: document.body.dataset.aiState||null }); })()');
    let opened = false, diag = '';
    const railAi = await R.J('(function(){ var el=document.getElementById("ai-rail-ai"); if(!el) return JSON.stringify({ok:false}); var r=el.getBoundingClientRect(); if(!(r.width>0&&r.height>0)) return JSON.stringify({ok:false,vis:false,w:r.width,h:r.height}); el.click(); return JSON.stringify({ok:true,w:r.width,h:r.height}); })()');
    if (railAi.ok) {
      for (let i = 0; i < 20; i++) {
        const s = await R.J('(function(){ var p=document.getElementById("ai-pane"); var r=p?p.getBoundingClientRect():null; return JSON.stringify({ state: document.body.dataset.aiState||null, open: p?p.classList.contains("open"):false, w: r?r.width:0 }); })()');
        diag = JSON.stringify(s);
        if (s.state === 'expanded' && s.open && s.w > 0) { opened = true; break; }
        await sleep(120);
      }
    } else { diag = 'rail入口不可见 ' + JSON.stringify(railAi); }
    okN(opened, 'B4-6 \u2605 能力未丢：折叠态 rail 入口可点 → AI 面板展开（data-ai-state=expanded + .open + 宽>0）', 'before=' + f.state + ' after=' + diag);
    if (!opened) anomaly('B4-6 AI 入口未能展开面板，需人工复核 rail 入口可见性');
    await R.rv('(function(){ try{ if(typeof setAiPaneState==="function") setAiPaneState(' + JSON.stringify(ORIG.ai || 'expanded') + '); }catch(e){} return 1; })()');
  } catch (e) { okN(false, 'B4 段异常', String(e && e.message)); }

  /* ================= B6 ================= */
  sec('B6 · 右击文档「打开所在文件夹」workbench:reveal（★ 不真触发文件管理器）');
  let M = null;
  try {
    // 确保有当前文档
    let rel = await R.rv('typeof currentRel!=="undefined"?(currentRel||null):null');
    if (!rel) {
      await R.rv('(function(){ var sels=["#tree .item","#tree [data-rel]","#tree .tree-item"]; for(var i=0;i<sels.length;i++){ var n=document.querySelector(sels[i]); if(n){ n.click(); return 1; } } return 0; })()');
      for (let i = 0; i < 25; i++) { rel = await R.rv('currentRel||null'); if (rel) break; await sleep(300); }
    }
    log('  [diag] currentRel = ' + JSON.stringify(rel));
    okN(!!rel, 'B6-0 已打开一个库内文档（currentRel 有值）', 'rel=' + rel);

    // 菜单项存在
    const menu = await R.J('(function(){ showCtxMenu(200,200,{rel:' + JSON.stringify(rel) + ',name:"doc"}); var items=Array.prototype.slice.call(ctxMenuEl.querySelectorAll(".ctx-item")).map(function(x){return x.textContent;}); hideCtxMenu(); return JSON.stringify({ items: items }); })()');
    log('  [diag] 文档右键菜单 = ' + JSON.stringify(menu.items));
    const hasReveal = menu.items.indexOf('打开所在文件夹') >= 0;
    okN(hasReveal, 'B6-1 \u2605 文档右键菜单含「打开所在文件夹」', '');
    const iOpen = menu.items.indexOf('打开'), iRev = menu.items.indexOf('打开所在文件夹');
    okN(iRev === iOpen + 1, 'B6-2 「打开所在文件夹」紧随「打开」（语义相邻）', 'iOpen=' + iOpen + ' iRev=' + iRev);

    // 主进程侧桩（若能连）
    if (INSP_PORT > 0) { try { M = await cdp(INSP_PORT, 'node', 8); } catch (e) { M = null; warn('主进程 inspector 未连上：' + (e && e.message)); } }
    let stubbed = false;
    if (M) {
      const s = await M.rv('(function(){ var s=require("electron").shell; if(!s.__origShowItemInFolder) s.__origShowItemInFolder=s.showItemInFolder; s.showItemInFolder=function(p){ global.__revealed=p; }; try{ delete global.__revealed; }catch(e){ global.__revealed=null; } return typeof s.showItemInFolder; })()', { includeCommandLineAPI: true });
      stubbed = (s === 'function');
      okN(stubbed, 'B6-3 已桩掉主进程 shell.showItemInFolder（禁止真弹资源管理器）', '');
    }

    // 真实通道：缺失文件 → 校验链全过 + isFile 闸拦下（零弹窗）
    const miss = await R.J('(async function(){ var r=null; try{ r=await window.api.workbenchReveal({rel:"__probe_no_such__.md"}); }catch(e){ return JSON.stringify({throw:String(e&&e.message)}); } return JSON.stringify(r); })()');
    log('  [diag] 缺失 rel → ' + JSON.stringify(miss));
    okN(miss && miss.ok === false && miss.error === 'FILE_NOT_FOUND', 'B6-4 缺失 rel → {ok:false, error:FILE_NOT_FOUND}（校验链 NO_BASE→validateRel→isInside→insideAnyRoot 全过，isFile 闸拦下，未触达 shell）', 'code=' + (miss && miss.code) + ' error=' + (miss && miss.error));

    // 真实通道：越界 → PATH_ESCAPE
    const esc = await R.J('(async function(){ var r=null; try{ r=await window.api.workbenchReveal({rel:"../probe_escape.md"}); }catch(e){ return JSON.stringify({throw:String(e&&e.message)}); } return JSON.stringify(r); })()');
    log('  [diag] 越界 rel → ' + JSON.stringify(esc));
    okN(esc && esc.ok === false && esc.error === 'PATH_ESCAPE', 'B6-5 越界 rel ../ → {ok:false, error:PATH_ESCAPE}', 'code=' + (esc && esc.code) + ' error=' + (esc && esc.error));

    if (stubbed && rel) {
      // 真实通道 + 已桩 shell → 应得 ok:true，且主进程收到解析后的绝对路径
      await M.rv('(function(){ try{ delete global.__revealed; }catch(e){ global.__revealed=null; } return 1; })()', { includeCommandLineAPI: true });
      const good = await R.J('(async function(){ var r=null; try{ r=await window.api.workbenchReveal({rel:' + JSON.stringify(rel) + '}); }catch(e){ return JSON.stringify({throw:String(e&&e.message)}); } return JSON.stringify(r); })()');
      log('  [diag] 存在 rel → ' + JSON.stringify(good));
      okN(good && good.ok === true, 'B6-6 \u2605 通道返回 ok:true（存在文件 + 桩 shell，零弹窗）', 'ok=' + (good && good.ok));
      const revealed = await M.rv('String(global.__revealed||"")', { includeCommandLineAPI: true });
      const relBase = String(rel).split('/').pop();
      okN(!!revealed && String(revealed).indexOf(relBase) >= 0, 'B6-7 \u2605 主进程收到解析后的绝对路径（路径校验通过：库根 + rel → abs）', 'revealed=' + revealed);
      // 通过菜单项真实点击再走一遍（证明「菜单项 → IPC」端到端接线）
      await M.rv('(function(){ try{ delete global.__revealed; }catch(e){ global.__revealed=null; } return 1; })()', { includeCommandLineAPI: true });
      await R.rv('(function(){ showCtxMenu(200,200,{rel:' + JSON.stringify(rel) + ',name:"doc"}); var its=Array.prototype.slice.call(ctxMenuEl.querySelectorAll(".ctx-item")); var t=its.find(function(x){return x.textContent==="打开所在文件夹";}); if(t) t.click(); return 1; })()');
      let clicked = '';
      for (let i = 0; i < 15; i++) { clicked = await M.rv('String(global.__revealed||"")', { includeCommandLineAPI: true }); if (clicked) break; await sleep(150); }
      okN(!!clicked, 'B6-8 \u2605 点菜单项「打开所在文件夹」→ 主进程 workbench:reveal 被调用（端到端接线成立）', 'revealed=' + clicked);
    } else {
      warn('B6-6/7/8 未取证：无主进程 inspector（PROBE_INSPECT_PORT 未提供或连接失败）→ 为遵守「不真触发文件管理器」未走 ok:true 路径');
    }
    if (M) { await M.rv('(function(){ try{ var s=require("electron").shell; if(s.__origShowItemInFolder) s.showItemInFolder=s.__origShowItemInFolder; }catch(e){} return 1; })()', { includeCommandLineAPI: true }); M.close(); }
  } catch (e) { okN(false, 'B6 段异常', String(e && e.message)); }

  /* ================= E · 18 主题走查 ================= */
  sec('E · 18 主题走查（rail 8 标签 / #type-ops / #zen-bar / 气泡环 / 顶栏）');
  const themeRows = [];
  try {
    const ids = await R.J('JSON.stringify(THEMES.map(function(t){return t.id;}))');
    log('  主题数 = ' + ids.length + ' → ' + ids.join(', '));
    okN(ids.length === 18, 'E-0 主题总数 = 18', 'n=' + ids.length);

    // 布展：展开侧栏 + 进四类内容视图（rail 标签 + #type-ops 可见）+ 显示动作环
    await R.rv('(function(){ try{ setView("diary"); }catch(e){} try{ document.body.classList.remove("sidebar-collapsed","sidebar-rail"); }catch(e){} try{ if(typeof applyCollapse==="function") applyCollapse(); }catch(e){} try{ document.body.classList.remove("sidebar-collapsed"); }catch(e){} try{ settings.bubblePos=null; if(typeof applyBubblePos==="function") applyBubblePos(); }catch(e){} try{ hideBubbleRing(); showBubbleRing(); }catch(e){} return 1; })()');
    await sleep(400);
    const exhibit = await R.J('(function(){ function vis(s){ var e=document.querySelector(s); if(!e) return -1; var r=e.getBoundingClientRect(); return (r.width>0&&r.height>0)?1:0; } return JSON.stringify({ rail: vis("#activity-rail"), railTabs: document.querySelectorAll("#activity-rail .rail-tab").length, typeOps: vis("#type-ops"), zenBar: vis("#zen-bar"), topbar: vis("#topbar"), ringItems: document.querySelectorAll("#bubble-ring .bubble-item").length }); })()');
    log('  [布展] ' + JSON.stringify(exhibit));
    okN(exhibit.rail === 1, 'E-1 rail 可见（getBoundingClientRect 口径）', '');
    okN(exhibit.railTabs === 8, 'E-2 rail 标签数 = 8（B1 覆盖点）', 'n=' + exhibit.railTabs);
    okN(exhibit.typeOps === 1, 'E-3 #type-ops 可见（四类内容视图档，B1 覆盖点）', '');
    if (exhibit.zenBar !== 1) log('  （注：#zen-bar 非 zen 态不显示，走查以 computed 取色为准，另拍 zen 专项截图）');

    const COLLECT = '(function(){ function effBg(el){ var e=el; while(e){ var c=getComputedStyle(e).backgroundColor; if(c && c!=="rgba(0, 0, 0, 0)" && c!=="transparent") return c; e=e.parentElement; } return "rgb(255,255,255)"; } function grab(sel){ var el=document.querySelector(sel); if(!el) return null; var cs=getComputedStyle(el); var r=el.getBoundingClientRect(); return { bg: cs.backgroundColor, color: cs.color, border: cs.borderTopColor, eff: effBg(el), w: Math.round(r.width), h: Math.round(r.height) }; } var bd=getComputedStyle(document.body); return JSON.stringify({ body: { bg: bd.backgroundColor, color: bd.color, accent: bd.getPropertyValue("--accent").trim(), line: bd.getPropertyValue("--line").trim(), panel: bd.getPropertyValue("--panel").trim(), text: bd.getPropertyValue("--text").trim(), bgv: bd.getPropertyValue("--bg").trim() }, railTabOn: grab("#activity-rail .rail-tab.on")||grab("#activity-rail .rail-tab"), typeOps: grab("#type-ops .type-ops-row")||grab("#type-ops"), zenBar: grab("#zen-bar"), bubbleItem: grab("#bubble-ring .bubble-item"), topbar: grab("#topbar") }); })()';

    for (const id of ids) {
      await R.rv('(function(){ settings.theme=' + JSON.stringify(id) + '; if(typeof applyTheme==="function") applyTheme(); if(typeof applyFontSlots==="function") applyFontSlots(); if(typeof applyReading==="function") applyReading(); return 1; })()');
      await sleep(140);
      await R.rv('(function(){ try{ hideBubbleRing(); showBubbleRing(); }catch(e){} return 1; })()');
      await sleep(60);
      const row = await R.J(COLLECT);
      row.id = id;
      themeRows.push(row);
      await shot('theme-' + id);
      log('  · ' + id + '  body.bg=' + row.body.bg + ' railTab.bg=' + (row.railTabOn && row.railTabOn.bg) + ' typeOps.bg=' + (row.typeOps && row.typeOps.bg) + ' zenBar.bg=' + (row.zenBar && row.zenBar.bg) + ' item.bg=' + (row.bubbleItem && row.bubbleItem.bg) + ' topbar.bg=' + (row.topbar && row.topbar.bg));
    }

    // 主题化区漏硬编码检测：某元素 bg 在 18 主题下恒定，而 body.bg 变化
    const distinct = (arr) => Array.from(new Set(arr.filter((x) => x != null && x !== '')));
    const bodyBgs = distinct(themeRows.map((r) => r.body.bg));
    okN(bodyBgs.length >= 15, 'E-4 body 背景随主题变化（distinct ≥ 15）', 'distinct=' + bodyBgs.length);
    const regions = [['railTab', (r) => r.railTabOn && r.railTabOn.bg], ['typeOps', (r) => r.typeOps && r.typeOps.bg], ['zenBar', (r) => r.zenBar && r.zenBar.bg], ['bubbleItem', (r) => r.bubbleItem && r.bubbleItem.bg], ['topbar', (r) => r.topbar && r.topbar.bg]];
    for (const [nm, f] of regions) {
      const vals = distinct(themeRows.map(f));
      if (vals.length === 1 && vals[0] !== 'rgba(0, 0, 0, 0)') anomaly('主题化区疑似硬编码：' + nm + '.backgroundColor 在 18 主题下恒定 = ' + vals[0]);
      else if (vals.length === 0) warn(nm + ' 未取到背景色（元素可能未渲染）');
      log('  [主题变化面·bg] ' + nm + ' distinct=' + vals.length);
    }
    // 文字色变化面（针对 bg 透明的元素，如 #type-ops 行/rail 图标，看前景色是否随主题走）
    const regionsFg = [['railTab.fg', (r) => r.railTabOn && r.railTabOn.color], ['typeOps.fg', (r) => r.typeOps && r.typeOps.color], ['zenBar.fg', (r) => r.zenBar && r.zenBar.color], ['bubbleItem.fg', (r) => r.bubbleItem && r.bubbleItem.color], ['topbar.fg', (r) => r.topbar && r.topbar.color]];
    for (const [nm, f] of regionsFg) {
      const vals = distinct(themeRows.map(f));
      if (vals.length === 1) anomaly('主题化区疑似硬编码（前景）：' + nm + ' 在 18 主题下恒定 = ' + vals[0]);
      else if (vals.length === 0) warn(nm + ' 未取到前景色');
      log('  [主题变化面·fg] ' + nm + ' distinct=' + vals.length);
    }

    // 对比度检测
    let worst = { ratio: 99, id: '', where: '' };
    for (const r of themeRows) {
      const checks = [['railTab', r.railTabOn, 'rail 标签'], ['typeOps', r.typeOps, '#type-ops'], ['zenBar', r.zenBar, '#zen-bar'], ['topbar', r.topbar, '#topbar']];
      for (const [nm, el, label] of checks) {
        if (!el) continue;
        const ratio = contrast(el.color, el.eff || el.bg);
        if (ratio != null && ratio < worst.ratio) worst = { ratio: ratio, id: r.id, where: label };
        if (ratio != null && ratio < 3.0) anomaly('对比度崩坏：主题 ' + r.id + ' 的 ' + label + ' 前景/背景对比 = ' + ratio.toFixed(2) + '（< 3.0）  fg=' + el.color + ' bg=' + (el.eff || el.bg));
      }
    }
    okN(worst.ratio >= 3.0, 'E-5 \u2605 18 主题 × 4 区域 文字对比度最低值 ≥ 3.0（WCAG 大字/图形下限）', '最低=' + worst.ratio.toFixed(2) + ' @ ' + worst.id + '/' + worst.where);

    // zen 专项截图（3 个代表主题）
    for (const id of ['paper', 'dark', 'mo']) {
      if (ids.indexOf(id) < 0) continue;
      // ★ showZenBar 会排 800ms 自动收回 → 探针侧钉住 zenHideTimer（顶层 let，可读写），否则截图时条已收回
      await R.rv('(function(){ settings.theme=' + JSON.stringify(id) + '; if(typeof applyTheme==="function") applyTheme(); if(typeof enterZen==="function") enterZen(true); if(typeof showZenBar==="function") showZenBar(); try{ clearTimeout(zenHideTimer); zenHideTimer=null; }catch(e){} return 1; })()');
      let vis = 0;
      for (let i = 0; i < 20; i++) { const v = await R.J('(function(){ var e=document.getElementById("zen-bar"); var r=e?e.getBoundingClientRect():null; return JSON.stringify({ v:(r&&r.width>0&&r.height>0)?1:0, bg:e?getComputedStyle(e).backgroundColor:null }); })()'); vis = v.v; if (v.v === 1) { log('  [zen ' + id + '] zen-bar 可见 bg=' + v.bg); break; } await sleep(120); }
      okN(vis === 1, 'E-6 zen 专项（' + id + '）：#zen-bar 浮现可见', '');
      await R.rv('(function(){ try{ if(typeof showZenBar==="function") showZenBar(); clearTimeout(zenHideTimer); zenHideTimer=null; }catch(e){} return 1; })()');
      await shot('zen-' + id);
      await R.rv('(function(){ if(typeof exitZen==="function") exitZen(); return 1; })()');
      await sleep(150);
    }

    // 写主题表
    fs.writeFileSync(path.join(OUT_DIR, 'theme-table-v219-b1246.json'), JSON.stringify(themeRows, null, 2), 'utf8');
  } catch (e) { okN(false, 'E 段异常', String(e && e.message)); }

  /* ================= 复原 ================= */
  sec('G · 收尾复原');
  try {
    await R.rv('(function(){ try{ hideCtxMenu(); }catch(e){} try{ if(typeof exitZen==="function") exitZen(); }catch(e){} try{ hideBubbleRing(); }catch(e){} try{ settings.theme=' + JSON.stringify(ORIG.theme) + '; if(typeof applyTheme==="function") applyTheme(); }catch(e){} try{ settings.bubblePos=' + JSON.stringify(ORIG.bubblePos) + '; if(typeof applyBubblePos==="function") applyBubblePos(); }catch(e){} try{ if(typeof setAiPaneState==="function") setAiPaneState(' + JSON.stringify(ORIG.ai || 'expanded') + '); }catch(e){} return 1; })()');
    okN(true, 'G1 收尾复原已执行（theme/bubblePos/zen/ai/ctx/ring）', '');
  } catch (e) { okN(false, 'G1 复原异常', String(e && e.message)); }

  R.close();

  log('\n================ 异常/告警汇总 ================');
  if (ANOM.length === 0) log('  （无真缺陷类异常）');
  ANOM.forEach((a) => log('  \u26a0 ' + a));
  if (WARNS.length) { log('  —— 告警 ——'); WARNS.forEach((a) => log('  • ' + a)); }

  log('\n============================================');
  log('  v2.19 B 线真机取证（B3/B2/B4/B6 + 18 主题走查）：' + PASS + ' 通过 / ' + FAIL + ' 失败');
  log('  截图目录：' + SHOT_DIR);
  log('============================================');
  try { fs.writeFileSync(path.join(OUT_DIR, 'probe-v219-b1246.log'), LINES.join('\n'), 'utf8'); } catch (_) {}
  process.exit(FAIL ? 1 : 0);
}

main().catch((e) => { console.log('PROBE ERROR:', e && e.message); process.exit(2); });
