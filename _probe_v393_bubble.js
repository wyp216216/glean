'use strict';
/* ============================================================================
 * _probe_v393_bubble.js —— 复现「悬浮球功能按键不起作用」（CDP 驱动真实 UI）
 *
 * 前置：exe 已以 --remote-debugging-port=9223 起第二实例（settings.json 已预置 fnLib '@active'）。
 * 验证：
 *   R1 点击球体 → 环展开（ring-on）
 *   R2 theme 条目 → 弹「主题与外观」面板
 *   R3 top 条目 → 可见滚动容器回到顶部
 *   R4 bubble-ask 条目 → 就地查询抽屉展开
 *   R5 diary-today 条目 → 进入日记档
 *   R6 random 条目 → 无异常（环收起 + 无 console 异常）
 * 收尾：Browser.close → taskkill → 恢复 settings.json 快照。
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
  const exceptions = [];
  try {
    const list = await httpGetJson('http://127.0.0.1:9223/json');
    const page = list.find((t) => t.type === 'page');
    if (!page) throw new Error('no page target');
    ws = new WebSocket(page.webSocketDebuggerUrl);
    let id = 0;
    const pend = new Map();
    ws.onmessage = (e) => {
      const m = JSON.parse(e.data);
      if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
      if (m.method === 'Runtime.exceptionThrown') {
        const d = m.params && m.params.exceptionDetails;
        exceptions.push((d && d.text) || 'exception');
      }
      if (m.method === 'Runtime.consoleAPICalled' && m.params && m.params.type === 'error') {
        exceptions.push('console.error: ' + (m.params.args || []).map((a) => a.value || a.description || '').join(' '));
      }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((resolve) => { const i = ++id; pend.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Runtime.enable');
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      return r && r.result && r.result.result ? r.result.result.value : undefined;
    };

    let ready = false;
    for (let i = 0; i < 60; i++) { if (await evalJs("!!document.querySelector('#bubble-ball')")) { ready = true; break; } await sleep(500); }
    if (!ready) throw new Error('app not ready');

    const out = [];
    const check = (label, cond, extra) => { out.push((cond ? 'PASS ' : 'FAIL ') + label + (extra ? '  [' + extra + ']' : '')); if (!cond) process.exitCode = 1; };
    const ringOn = () => evalJs(`document.getElementById('bubble').classList.contains('ring-on')`);
    const modalHidden = () => evalJs(`document.getElementById('modal-mask').classList.contains('hidden')`);
    const ringItem = (cmd) => `document.querySelector('.bubble-item[data-cmd="${cmd}"]')`;

    // ---- R1 展开环 ----
    await evalJs(`document.getElementById('bubble-ball').click()`);
    await sleep(500);
    const items = await evalJs(`[...document.querySelectorAll('.bubble-item')].map(b => b.dataset.cmd)`);
    check('R1 点击球体环展开（≥4 条目）', (await ringOn()) === true && Array.isArray(items) && items.length >= 4, JSON.stringify(items));

    // ---- R2 theme ----
    if (items && items.indexOf('theme') >= 0) {
      await evalJs(ringItem('theme') + '.click()');
      await sleep(700);
      const title = await evalJs(`document.getElementById('modal-title').textContent`);
      check('R2 theme 条目 → 「主题与外观」面板弹出', (await modalHidden()) === false && String(title).indexOf('主题') >= 0, title);
      if ((await modalHidden()) === false) { await evalJs(`document.getElementById('modal-cancel').click()`); await sleep(400); }
      // 重开环
      await evalJs(`document.getElementById('bubble-ball').click()`); await sleep(400);
    }

    // ---- R3 top ----
    if (items && items.indexOf('top') >= 0) {
      const sc = await evalJs(`(() => { for (const id of ['reader','list','tree']) { const c = document.getElementById(id); if (c && c.offsetParent) { c.scrollTop = 600; return id; } } return null; })()`);
      await evalJs(ringItem('top') + '.click()');
      await sleep(900);
      const st = await evalJs(`(() => { for (const id of ['reader','list','tree']) { const c = document.getElementById(id); if (c && c.offsetParent) return c.scrollTop; } return -1; })()`);
      check('R3 top 条目 → 滚动容器回顶（容器 ' + sc + '）', st !== null && st < 100, 'scrollTop=' + st);
      if ((await ringOn()) === false) { await evalJs(`document.getElementById('bubble-ball').click()`); await sleep(400); }
    }

    // ---- R4 bubble-ask ----
    if (items && items.indexOf('bubble-ask') >= 0) {
      await evalJs(ringItem('bubble-ask') + '.click()');
      await sleep(600);
      const askShown = await evalJs(`!document.getElementById('bubble-ask').classList.contains('hidden')`);
      check('R4 bubble-ask 条目 → 就地查询抽屉展开', askShown === true);
      if (askShown) {
        await evalJs(`document.getElementById('bubble-ask-close') ? document.getElementById('bubble-ask-close').click() : document.getElementById('bubble-ask').classList.add('hidden')`);
        await sleep(300);
      }
      if ((await ringOn()) === false) { await evalJs(`document.getElementById('bubble-ball').click()`); await sleep(400); }
    }

    // ---- R5 diary-today ----
    if (items && items.indexOf('diary-today') >= 0) {
      await evalJs(ringItem('diary-today') + '.click()');
      await sleep(1500);
      const on = await evalJs(`(document.querySelector('.rail-tab.on') || {}).title || ''`);
      check('R5 diary-today 条目 → 进入日记档', String(on).indexOf('日记（') === 0, on);
    }

    // ---- R6 random ----
    await evalJs(`document.getElementById('bubble-ball').click()`); await sleep(400);
    if (items && items.indexOf('random') >= 0) {
      const before = await evalJs(`(document.querySelector('.doc-title') || {}).textContent || ''`);
      await evalJs(ringItem('random') + '.click()');
      await sleep(1200);
      const after = await evalJs(`(document.querySelector('.doc-title') || {}).textContent || ''`);
      check('R6 random 条目无异常（环收起）', exceptions.length === 0, 'title: ' + before + ' → ' + after);
    }

    check('R7 全程无 JS 异常 / console.error', exceptions.length === 0, exceptions.slice(0, 3).join(' | '));
    console.log(out.join('\n'));
    console.log('----------------------------------------');
    console.log('v3.9.3 环探针：' + out.filter((l) => l.indexOf('PASS') === 0).length + ' 通过 / ' + out.filter((l) => l.indexOf('FAIL') === 0).length + ' 失败');
  } finally {
    try { if (ws) { ws.send(JSON.stringify({ id: 9999, method: 'Browser.close', params: {} })); await sleep(800); } } catch (_) {}
    try { execSync('taskkill /F /IM glean-tauri-poc.exe /T', { stdio: 'ignore' }); } catch (_) {}
    await sleep(500);
    try {
      if (snap === null) fs.rmSync(SETTINGS, { force: true });
      else fs.writeFileSync(SETTINGS, snap);
      console.log('settings.json 快照已恢复');
    } catch (e) { console.log('settings.json 恢复失败：' + e.message); process.exitCode = 1; }
  }
}
main().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
