'use strict';
/* ============================================================================
 * _probe_v393_mut.js —— MutationObserver 盯 #bubble 子树：mousedown 瞬间谁动了 DOM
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
    for (let i = 0; i < 60; i++) { if (await evalJs("!!document.querySelector('#bubble-ball')")) break; await sleep(500); }

    // 装 MutationObserver（#bubble 子树 + 属性）+ mousedown 时间戳
    await evalJs(`(() => {
      const bub = document.getElementById('bubble');
      window.__muts = [];
      window.__mo = new MutationObserver((ml) => {
        for (const m of ml) {
          window.__muts.push({
            t: performance.now(),
            type: m.type,
            tgt: m.target && (m.target.id || m.target.className || m.target.tagName),
            added: m.addedNodes ? m.addedNodes.length : 0,
            removed: m.removedNodes ? m.removedNodes.length : 0,
            attr: m.attributeName || '',
            val: m.type === 'attributes' ? String(m.target.getAttribute && m.target.getAttribute(m.attributeName)).slice(0, 60) : ''
          });
        }
      });
      window.__mo.observe(bub, { subtree: true, childList: true, attributes: true, attributeOldValue: true });
      document.addEventListener('mousedown', () => { window.__muts.push({ t: performance.now(), type: 'MARK-mousedown' }); }, true);
      document.addEventListener('mouseup', () => { window.__muts.push({ t: performance.now(), type: 'MARK-mouseup' }); }, true);
      document.addEventListener('click', () => { window.__muts.push({ t: performance.now(), type: 'MARK-click' }); }, true);
      return 1;
    })()`);

    const center = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const move = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }); };
    const click = async (x, y) => {
      await move(x, y); await sleep(150);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(70);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    };

    const ball = await center('#bubble-ball');
    await move(ball.x, ball.y); await sleep(700);
    console.log('ring-on after hover = ' + JSON.stringify(await evalJs(`document.getElementById('bubble').classList.contains('ring-on')`)));
    await evalJs(`window.__muts.length = 0`);
    const it = await center('.bubble-item[data-cmd="theme"]');
    await click(it.x, it.y);
    await sleep(900);
    const muts = await evalJs(`window.__muts.slice(0, 40)`);
    console.log('mutations = ' + JSON.stringify(muts, null, 1));
    console.log('ring-on = ' + JSON.stringify(await evalJs(`document.getElementById('bubble').classList.contains('ring-on')`)));
    console.log('modal hidden = ' + JSON.stringify(await evalJs(`document.getElementById('modal-mask').classList.contains('hidden')`)));
  } finally {
    try { if (ws) { ws.send(JSON.stringify({ id: 9999, method: 'Browser.close', params: {} })); await sleep(800); } } catch (_) {}
    try { execSync('taskkill /F /IM glean-tauri-poc.exe /T', { stdio: 'ignore' }); } catch (_) {}
    await sleep(500);
    try { if (snap === null) fs.rmSync(SETTINGS, { force: true }); else fs.writeFileSync(SETTINGS, snap); } catch (_) {}
  }
}
main().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
