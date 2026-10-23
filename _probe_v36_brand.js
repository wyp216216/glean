/* ============================================================================
 * _probe_v36_brand.js —— V3.6 批3 整改（小沈 §3 修3）brand 字号真机探针（配 _probe_v36_brand.sh）
 *
 * 判据：设计风格方案 §2.3 声明 .brand 用 var(--fs-title)（15px），现落地 13px。
 * 本探针在真机上把 .brand 注入 var(--fs-title)，量五个硬指标，全绿 → 改 styles.css；
 * 任一红 → 不改字号，设计方案 §2.3 补「落地偏差记录」。
 * ========================================================================== */
'use strict';
const http = require('http');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || 9457);

let pass = 0, fail = 0;
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
const MEASURE = `(() => {
  const tb = document.getElementById('topbar');
  const br = document.getElementById('brand');
  const wc = document.getElementById('win-controls');
  const npin = document.getElementById('npin');
  if (!tb || !br || !wc) return null;
  const r = (el) => { const b = el.getBoundingClientRect(); return { l: +b.left.toFixed(1), r: +b.right.toFixed(1), t: +b.top.toFixed(1), b: +b.bottom.toFixed(1), w: +b.width.toFixed(1), h: +b.height.toFixed(1) }; };
  return {
    fs: getComputedStyle(br).fontSize,
    tb: { sw: tb.scrollWidth, cw: tb.clientWidth },
    tbR: r(tb), br: r(br), wc: r(wc), npin: npin ? r(npin) : null,
  };
})()`;

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  if (!page) throw new Error('无 index.html page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('ws 超时')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 超时：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  await sleep(800); // 首屏渲染稳定

  const before = await ev(MEASURE);
  ok(!!before, 'M0 顶栏元素齐（topbar/brand/win-controls）');
  if (!before) { console.log('结果：FAIL ' + pass + '/' + (pass + fail)); process.exit(1); }
  ok(before.fs === '15px', 'A1 落地后基线 brand 字号 = var(--fs-title)（15px，对齐设计 §2.3；V3.6 批3 修3 起）', 'fs=' + before.fs);

  // 注入 var(--fs-title)（不落盘，纯运行时验证）
  await ev(`(() => { const s = document.createElement('style'); s.id = 'brand-fs-probe'; s.textContent = '.brand { font-size: var(--fs-title) !important; }'; document.head.appendChild(s); return 'OK'; })()`);
  await sleep(300); // max-height transition 稳定
  const after = await ev(MEASURE);
  ok(after.fs === '15px', 'A2 注入后 brand 字号 = var(--fs-title)（15px）', 'fs=' + after.fs);

  ok(after.tb.sw <= after.tb.cw + 1, 'B1 顶栏无横向溢出（scrollWidth ≤ clientWidth+1）',
    'sw=' + after.tb.sw + ' cw=' + after.tb.cw);
  ok(after.br.t >= after.tbR.t - 0.5 && after.br.b <= after.tbR.b + 0.5, 'B2 brand 垂直容内（不裁切）',
    'brand[' + after.br.t + '~' + after.br.b + '] topbar[' + after.tbR.t + '~' + after.tbR.b + ']');
  ok(after.br.l >= after.wc.r - 1, 'B3 brand 不压左侧红绿灯三钮',
    'wc.r=' + after.wc.r + ' brand.l=' + after.br.l);
  if (after.npin) {
    ok(after.br.r <= after.npin.l + 1, 'B4 brand 不压右侧文档数徽标',
      'brand.r=' + after.br.r + ' npin.l=' + after.npin.l);
  } else {
    ok(true, 'B4 npin 不在位（跳过）');
  }
  const dh = +(after.tbR.h - before.tbR.h).toFixed(1);
  ok(dh <= 3, 'B5 顶栏高度增量 ≤ 3px（行高位移可忽略）', 'h ' + before.tbR.h + ' → ' + after.tbR.h + ' (Δ' + dh + ')');

  console.log('=======================================');
  console.log('brand 15px 真机验证：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('结果：' + (fail === 0 ? 'ALL PASS' : 'HAS FAILURES'));
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：', e && e.message); process.exit(2); });
