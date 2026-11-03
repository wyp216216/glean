'use strict';
// _probe_v394_exc.js —— P 链路单独复跑，抓完整异常详情（text + exception.description）
const http = require('http');
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const SETTINGS = path.join(process.env.APPDATA || '', 'com.ruoyun.glean.poc', 'settings.json');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

function httpGetJson(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => { try { resolve(JSON.parse(b)); } catch (e) { reject(e); } }); }).on('error', reject);
  });
}

async function main() {
  const snap = fs.existsSync(SETTINGS) ? fs.readFileSync(SETTINGS, 'utf8') : null;
  let ws = null;
  const excs = [];
  try {
    const list = await httpGetJson('http://127.0.0.1:9223/json');
    const page = list.find((t) => t.type === 'page');
    if (!page) throw new Error('no page target');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0; const pend = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params && m.params.exceptionDetails || {};
        excs.push(JSON.stringify({
          text: d.text,
          desc: d.exception && (d.exception.description || d.exception.value),
          url: d.url, line: d.lineNumber, col: d.columnNumber,
        }));
      }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((resolve) => { const i = ++id; pend.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Runtime.enable');
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      return r && r.result && r.result.result ? r.result.result.value : undefined;
    };
    await sleep(1500);

    const railTab = (t) => `[...document.querySelectorAll('.rail-tab')].find(x => (x.title || '').indexOf(${JSON.stringify(t)}) === 0)`;
    await evalJs(railTab('日记（') + '.click()');
    await sleep(1000);
    const tmpPick = 'D:\\glean-probe-fnlib-diary';
    fs.mkdirSync(tmpPick, { recursive: true });
    await evalJs(`window.api.workbenchPick = async () => ({ ok: true, path: ${JSON.stringify(tmpPick)} })`);
    await evalJs(`[...document.querySelectorAll('#modal-body button')].find(b => b.textContent.indexOf('选择目录') >= 0).click()`);
    await sleep(700);
    await evalJs(`document.getElementById('modal-ok').click()`);
    await sleep(3000);

    console.log('异常数 =', excs.length);
    excs.forEach((x, i) => console.log('  #' + i + ' ' + x));
  } finally {
    try { if (ws) { ws.send(JSON.stringify({ id: 9999, method: 'Browser.close', params: {} })); await sleep(800); } } catch (_) {}
    try { execSync('taskkill /F /IM glean-tauri-poc.exe /T', { stdio: 'ignore' }); } catch (_) {}
    await sleep(500);
    try {
      if (snap === null) fs.rmSync(SETTINGS, { force: true });
      else fs.writeFileSync(SETTINGS, snap);
      try { fs.rmSync('D:\\glean-probe-fnlib-diary', { recursive: true, force: true }); } catch (_) {}
      console.log('settings.json 快照已恢复');
    } catch (e) { console.log('恢复失败：' + e.message); process.exitCode = 1; }
  }
}
main().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
