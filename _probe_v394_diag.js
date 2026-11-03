'use strict';
// _probe_v394_diag.js —— v3.9.4 诊断轮：① A 组胶囊 computed style 实况；② workbenchPick spy 链路
// （node22 内建 WebSocket，与 _probe_v393_real 同法，零 npm 依赖）
const http = require('http');
const { execSync } = require('child_process');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpGet(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve(d)); }).on('error', reject);
  });
}

async function main() {
  const targets = JSON.parse(await httpGet('http://127.0.0.1:9223/json'));
  const page = targets.find((t) => t.type === 'page');
  if (!page) throw new Error('无 page target');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0; const pend = new Map();
  ws.onmessage = (e) => { const x = JSON.parse(e.data); if (x.id && pend.has(x.id)) { pend.get(x.id)(x); pend.delete(x.id); } };
  const send = (method, params) => new Promise((resolve) => { const i = ++id; pend.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
  const ev = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
    return r.result && r.result.result ? r.result.result.value : undefined;
  };

  // ① 胶囊样式实况
  const st = await ev(`(() => { const t = document.querySelector('.rail-tab.on'); if (!t) return null; const cs = getComputedStyle(t);
    return { pad: cs.paddingTop, rad: cs.borderRadius, clip: cs.backgroundClip, boxSizing: cs.boxSizing,
      cls: t.className, sheets: [...document.styleSheets].length }; })()`);
  console.log('① rail-tab.on computed =', JSON.stringify(st));
  // 逐条样式表找 padding:4px 规则是否可达（appended 块是否真被解析）
  const ruleHit = await ev(`(() => { let hit = 0; for (const ss of document.styleSheets) { let rules; try { rules = ss.cssRules; } catch (_) { continue; }
    for (const r of rules) { if (r.selectorText && r.selectorText.indexOf('.rail-tab.on') >= 0 && r.style && r.style.padding === '4px') hit++; } } return hit; })()`);
  console.log('① padding:4px 规则命中数 =', ruleHit);

  // ② spy 链路
  await ev(`window.api.workbenchPick = async () => ({ ok: true, path: 'D:\\\\glean-probe-diag' })`);
  const after = await ev(`typeof window.api.workbenchPick`);
  console.log('② 赋值后 typeof api.workbenchPick =', after);
  const callRet = await ev(`window.api.workbenchPick({}).then(r => JSON.stringify(r))`);
  console.log('② 直接调用返回 =', callRet);
  // 模拟 ensureFnLib 的调用形态
  const callRet2 = await ev(`window.api.workbenchPick({}).then(r => (r && r.ok && r.path) ? 'OK:' + r.path : 'FALSY:' + JSON.stringify(r))`);
  console.log('② ensureFnLib 同形态调用 =', callRet2);

  ws.close();
  await sleep(300);
  console.log('② 诊断完成（不杀实例，由外层收尾）');
}
main().catch((e) => { console.error('诊断异常：' + (e && e.message)); process.exit(1); });
