'use strict';
/* ============================================================================
 * _probe_v393_real.js —— 真实指针事件复现「环按键不起作用」（CDP Input 域，含 hover 展开）
 * 与 _probe_v393_bubble（合成 .click()）的差异：这里走 Input.dispatchMouseEvent，
 * 经合成器真实命中测试 + 触发 mouseenter/pointerdown/mousedown/mouseup/click 全链路。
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
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((resolve) => { const i = ++id; pend.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    await send('Runtime.enable');
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      return r && r.result && r.result.result ? r.result.result.value : undefined;
    };
    const center = (sel) => evalJs(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); if (!e) return null; const r = e.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; })()`);
    // 真实指针：移动（触发 hover/mouseenter）→ 按下 → 抬起
    const move = async (x, y) => { await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y, button: 'none' }); };
    const click = async (x, y) => {
      await move(x, y); await sleep(120);
      await send('Input.dispatchMouseEvent', { type: 'mousePressed', x, y, button: 'left', buttons: 1, clickCount: 1 });
      await sleep(60);
      await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x, y, button: 'left', buttons: 0, clickCount: 1 });
    };

    let ready = false;
    for (let i = 0; i < 60; i++) { if (await evalJs("!!document.querySelector('#bubble-ball')")) { ready = true; break; } await sleep(500); }
    if (!ready) throw new Error('app not ready');

    const out = [];
    const check = (label, cond, extra) => { out.push((cond ? 'PASS ' : 'FAIL ') + label + (extra ? '  [' + extra + ']' : '')); if (!cond) process.exitCode = 1; };
    const ringOn = () => evalJs(`document.getElementById('bubble').classList.contains('ring-on')`);
    const modalHidden = () => evalJs(`document.getElementById('modal-mask').classList.contains('hidden')`);

    // ---- T1 hover 球体 → 环自动展开（真实 mouseenter 路径）----
    const ball = await center('#bubble-ball');
    if (!ball) throw new Error('no ball');
    await move(ball.x, ball.y); await sleep(500);
    check('T1 hover 球体环自动展开（mouseenter 路径）', (await ringOn()) === true);

    // ---- T2 真实点击 theme 条目（从 hover 展开的环上直接点，= 用户手势）----
    const themeC = await center('.bubble-item[data-cmd="theme"]');
    check('T2a theme 条目几何可得', !!themeC, themeC && JSON.stringify(themeC));
    if (themeC) {
      await move(themeC.x, themeC.y); await sleep(250);       // 移到条目上（穿过空白带）
      check('T2b 指针移到条目上环仍在（350ms 宽限）', (await ringOn()) === true);
      await click(themeC.x, themeC.y); await sleep(800);
      const title = await evalJs(`document.getElementById('modal-title').textContent`);
      check('T2c 真实点击 theme → 「主题与外观」弹出', (await modalHidden()) === false && String(title).indexOf('主题') >= 0, title + ' / exceptions=' + exceptions.length);
      if ((await modalHidden()) === false) { await evalJs(`document.getElementById('modal-cancel').click()`); await sleep(500); }
    }

    // ---- T3 再走一遍 hover → 点 top ----
    await move(ball.x, ball.y); await sleep(500);
    if ((await ringOn()) === false) { await evalJs(`document.getElementById('bubble-ball').click()`); await sleep(400); }
    const topC = await center('.bubble-item[data-cmd="top"]');
    if (topC) {
      await evalJs(`(() => { for (const id2 of ['reader','list','tree']) { const c = document.getElementById(id2); if (c && c.offsetParent) { c.scrollTop = 600; return 1; } } return 0; })()`);
      await move(topC.x, topC.y); await sleep(250);
      await click(topC.x, topC.y); await sleep(900);
      const st = await evalJs(`(() => { for (const id2 of ['reader','list','tree']) { const c = document.getElementById(id2); if (c && c.offsetParent) return c.scrollTop; } return -1; })()`);
      check('T3 真实点击 top → 回顶', st >= 0 && st < 100, 'scrollTop=' + st);
    }

    check('T4 全程无 JS 异常', exceptions.length === 0, exceptions.slice(0, 3).join(' | '));

    // ---- A #1 rail 选中态胶囊化（v3.9.4 诊断轮实锤：fresh start 可能无 .rail-tab.on → 先点一个非功能档标签）----
    const ensured = await evalJs(`(function(){ if (document.querySelector('.rail-tab.on')) return 1; const t = [...document.querySelectorAll('.rail-tab')].find(x => (x.title || '').indexOf('文档') === 0); if (t) { t.click(); return 2; } return 0; })()`);
    await sleep(1000);
    const stl = await evalJs(`(() => { const t = document.querySelector('.rail-tab.on'); if (!t) return null; const cs = getComputedStyle(t); return { pad: cs.paddingTop, rad: cs.borderRadius, clip: cs.backgroundClip }; })()`);
    check('A1 选中态胶囊化 padding=4px（内贴 ~26px）', stl && stl.pad === '4px', stl && stl.pad);
    check('A2 选中态外贴圆角 12px（内贴 8px 圆润胶囊）', stl && stl.rad === '12px', stl && stl.rad);

    // ---- P v3.9.4 存储目录：先提示弹窗 → 弹窗内「选择目录…」→ 绑定（前提：探针端已预置 fnLib.diary=''）----
    const railTab = (t) => `[...document.querySelectorAll('.rail-tab')].find(x => (x.title || '').indexOf(${JSON.stringify(t)}) === 0)`;
    await evalJs(railTab('日记（') + '.click()');
    await sleep(1000);
    const modalUp = await evalJs(`!document.getElementById('modal-mask').classList.contains('hidden')`);
    const mTitle = await evalJs(`document.getElementById('modal-title').textContent`);
    check('P1 先弹提示弹窗（标题=日记 · 文档存储目录）', modalUp === true && String(mTitle).indexOf('文档存储目录') >= 0, mTitle);
    // 弹窗内未选目录点「绑定」→ 被拦截、弹层不关
    await evalJs(`document.getElementById('modal-ok').click()`);
    await sleep(600);
    const stillUp = await evalJs(`!document.getElementById('modal-mask').classList.contains('hidden')`);
    check('P2 未选目录点绑定 → 拦截且弹层不关', stillUp === true);
    // spy workbenchPick 返回临时目录 → 弹窗内点「选择目录…」→ 路径回显 → 绑定
    const tmpPick = 'D:\\glean-probe-fnlib-diary';
    fs.mkdirSync(tmpPick, { recursive: true });
    await evalJs(`window.api.workbenchPick = async () => ({ ok: true, path: ${JSON.stringify(tmpPick)} })`);
    const hasBtn = await evalJs(`[...document.querySelectorAll('#modal-body button')].some(b => b.textContent.indexOf('选择目录') >= 0)`);
    check('P3 弹窗内有「选择目录…」按钮', hasBtn === true);
    await evalJs(`[...document.querySelectorAll('#modal-body button')].find(b => b.textContent.indexOf('选择目录') >= 0).click()`);
    await sleep(700);
    const shown = await evalJs(`(() => { const s = [...document.querySelectorAll('#modal-body span')].pop(); return s ? s.textContent : ''; })()`);
    check('P4 选中路径回显到弹窗', String(shown).indexOf('glean-probe-fnlib-diary') >= 0, shown);
    await evalJs(`document.getElementById('modal-ok').click()`);
    await sleep(2500);                                  // addLibrary + loadLibraries + switchLibrary
    const modalGone = await evalJs(`document.getElementById('modal-mask').classList.contains('hidden')`);
    const diaryOn = await evalJs(`(document.querySelector('.rail-tab.on') || {}).title || ''`);
    const libVal = await evalJs(`(document.getElementById('lib-select') || {}).value || ''`);
    check('P5 绑定成功：弹窗关、进入日记档、活动库切到新目录库', modalGone === true && String(diaryOn).indexOf('日记（') === 0 && libVal !== '', 'on=' + diaryOn + ' lib=' + (libVal ? '已切' : '空'));
    check('P6 全链路无 JS 异常', exceptions.length === 0, exceptions.slice(0, 2).join(' | '));
    console.log(out.join('\n'));
    console.log('----------------------------------------');
    console.log('v3.9.4 真实指针探针：' + out.filter((l) => l.indexOf('PASS') === 0).length + ' 通过 / ' + out.filter((l) => l.indexOf('FAIL') === 0).length + ' 失败');
  } finally {
    try { if (ws) { ws.send(JSON.stringify({ id: 9999, method: 'Browser.close', params: {} })); await sleep(800); } } catch (_) {}
    try { execSync('taskkill /F /IM glean-tauri-poc.exe /T', { stdio: 'ignore' }); } catch (_) {}
    await sleep(500);
    try {
      if (snap === null) fs.rmSync(SETTINGS, { force: true });
      else fs.writeFileSync(SETTINGS, snap);
      try { fs.rmSync('D:\\glean-probe-fnlib-diary', { recursive: true, force: true }); } catch (_) {}
      console.log('settings.json 快照已恢复');
    } catch (e) { console.log('settings.json 恢复失败：' + e.message); process.exitCode = 1; }
  }
}
main().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
