'use strict';
/* ============================================================================
 * _probe_v393_press.js —— 只按不抬：mousedown 后 300ms 内命中点/几何/状态的演化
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

    // 采状态快照（指针坐标由探针端注入字符串）
    const snapState = async (tag, px, py) => evalJs(`(() => {
      const it = document.querySelector('.bubble-item[data-cmd="theme"]');
      const r = it ? it.getBoundingClientRect() : null;
      const e = document.elementFromPoint(${px}, ${py});
      return {
        tag: '${tag}',
        ringOn: document.getElementById('bubble').classList.contains('ring-on'),
        itemAlive: !!it,
        itemRect: r ? [Math.round(r.left), Math.round(r.top), Math.round(r.width), Math.round(r.height)] : null,
        itemTf: it ? getComputedStyle(it).transform.slice(0, 80) : null,
        hit: e ? (e.closest && e.closest('.bubble-item') ? 'ITEM:' + e.closest('.bubble-item').dataset.cmd : (e.id || e.tagName)) : null,
        bubbleCls: document.getElementById('bubble').className
      };
    })()`);

    const center = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    const move = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }); };

    const ball = await center('#bubble-ball');
    await move(ball.x, ball.y); await sleep(700);
    const it = await center('.bubble-item[data-cmd="theme"]');
    await move(it.x, it.y); await sleep(300);
    console.log('M0 悬停条目上: ' + JSON.stringify(await snapState('hover', it.x, it.y)));

    // 只按下，不抬起
    await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: it.x, y: it.y, button: 'left', buttons: 1, clickCount: 1 });
    await sleep(25);  console.log('M1 按下+25ms: ' + JSON.stringify(await snapState('press25', it.x, it.y)));
    await sleep(125); console.log('M2 按下+150ms: ' + JSON.stringify(await snapState('press150', it.x, it.y)));
    await sleep(150); console.log('M3 按下+300ms: ' + JSON.stringify(await snapState('press300', it.x, it.y)));

    // 现在抬起
    await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: it.x, y: it.y, button: 'left', buttons: 0, clickCount: 1 });
    await sleep(600);
    console.log('M4 抬起后: ' + JSON.stringify(await snapState('released', it.x, it.y)));
    console.log('modal hidden = ' + JSON.stringify(await evalJs(`document.getElementById('modal-mask').classList.contains('hidden')`)));
  } finally {
    try { if (ws) { ws.send(JSON.stringify({ id: 9999, method: 'Browser.close', params: {} })); await sleep(800); } } catch (_) {}
    try { execSync('taskkill /F /IM glean-tauri-poc.exe /T', { stdio: 'ignore' }); } catch (_) {}
    await sleep(500);
    try { if (snap === null) fs.rmSync(SETTINGS, { force: true }); else fs.writeFileSync(SETTINGS, snap); } catch (_) {}
  }
}
main().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
