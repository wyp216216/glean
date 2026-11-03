'use strict';
/* ============================================================================
 * _probe_v393_diag.js —— 抓真实指针点击环条目时的事件流（document 捕获层 + elementFromPoint）
 * ========================================================================== */
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const SETTINGS = path.join(process.env.APPDATA || '', 'com.ruoyun.glean.poc', 'settings.json');
function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
  });
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const snap = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
  let ws = null;
  try {
    const list = await httpGetJson('http://127.0.0.1:9223/json');
    const page = list.find((t) => t.type === 'page');
    if (!page) throw new Error('no page target');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pend = new Map();
    ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((resolve) => { const i = ++id; pend.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      return r && r.result && r.result.result ? r.result.result.value : undefined;
    };
    // 装捕获层记录器
    await evalJs(`(() => {
      window.__evts = [];
      ['pointerdown','pointerup','mousedown','mouseup','click','mouseenter','mouseleave'].forEach((t) => {
        document.addEventListener(t, (e) => {
          const tgt = e.target && e.target.closest ? (e.target.closest('.bubble-item') ? 'ITEM:' + e.target.closest('.bubble-item').dataset.cmd : (e.target.id || e.target.tagName)) : String(e.target);
          window.__evts.push(t + '→' + tgt);
        }, true);
      });
      return 1;
    })()`);
    let ready = false;
    for (let i = 0; i < 60; i++) { if (await evalJs("!!document.querySelector('#bubble-ball')")) { ready = true; break; } await sleep(500); }
    if (!ready) throw new Error('app not ready');
    const evalExpr = (expr) => evalJs(expr);
    const center = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const move = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }); };
    const click = async (x, y) => {
      await move(x, y); await sleep(150);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(70);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    };
    for (let i = 0; i < 60; i++) { if (await evalJs("!!document.querySelector('#bubble-ball')")) break; await sleep(500); }

    const ball = await center('#bubble-ball');
    await move(ball.x, ball.y); await sleep(600);
    console.log('ring-on after hover = ' + JSON.stringify(await evalExpr(`document.getElementById('bubble').classList.contains('ring-on')`)));
    const it = await center('.bubble-item[data-cmd="theme"]');
    console.log('theme center = ' + JSON.stringify(it));
    // 命中测试：这个点上是哪个元素？沿祖先链看 pointer-events
    const hit = await evalJs(`(() => {
      const c = document.querySelector('.bubble-item[data-cmd="theme"]');
      const r = c.getBoundingClientRect();
      const x = r.left + r.width / 2, y = r.top + r.height / 2;
      const e = document.elementFromPoint(x, y);
      const chain = [];
      let n = e;
      while (n && chain.length < 8) { chain.push((n.id || n.tagName) + (n.classList && n.classList.length ? '.' + [...n.classList].join('.') : '') + ' pe=' + getComputedStyle(n).pointerEvents); n = n.parentElement; }
      return { hit: (e && (e.id || e.tagName)) || null, isItem: !!(e && e.closest && e.closest('.bubble-item')), chain };
    })()`);
    console.log('elementFromPoint = ' + JSON.stringify(hit, null, 1));
    await evalExpr(`window.__evts.length = 0`);
    await click(it.x, it.y); await sleep(900);
    const evts = await evalExpr(`window.__evts.slice(0, 30)`);
    console.log('事件流（捕获层）= ' + JSON.stringify(evts, null, 1));
    console.log('ring-on after click = ' + JSON.stringify(await evalExpr(`document.getElementById('bubble').classList.contains('ring-on')`)));
    console.log('modal hidden = ' + JSON.stringify(await evalExpr(`document.getElementById('modal-mask').classList.contains('hidden')`)));
  } finally {
    try { if (ws) { ws.send(JSON.stringify({ id: 9999, method: 'Browser.close', params: {} })); await sleep(800); } } catch (_) {}
    try { execSync('taskkill /F /IM glean-tauri-poc.exe /T', { stdio: 'ignore' }); } catch (_) {}
    await sleep(500);
    try { if (snap === null) fs.rmSync(SETTINGS, { force: true }); else fs.writeFileSync(SETTINGS, snap); } catch (_) {}
  }
}
main().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
