'use strict';
/* ============================================================================
 * _probe_v392.js —— v3.9.2 真机探针（CDP 驱动真实 UI，renderer IIFE 不可直取内部态）
 *
 * 前置：exe 已以 WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS=--remote-debugging-port=9223 起第二实例。
 * 验证：
 *   A #3 选中态小巧化：.rail-tab.on padding=5px + background-clip=content-box
 *   B #2 首次点「日记」→ 弹「日记 · 文档存储目录」→ 绑定临时目录 → 活动库切到新库、弹窗关闭
 *   C 离开功能档（点「文档库」）→ 自动回切进入前的库
 *   D 再进日记档 → 已绑定不再弹窗
 *   E settings.json 持久化 fnLib.diary
 * 收尾：Browser.close → taskkill → 恢复 settings.json 快照（探针零残留）→ 清理临时目录。
 * ========================================================================== */
const http = require('http');
const fs = require('fs');
const os = require('os');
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
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-fnlib-'));
  let ws = null;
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
      if (m.method === 'Runtime.consoleAPICalled' && m.params && m.params.type === 'warning') {
        consoleLogs.push((m.params.args || []).map((a) => a.value || a.description || '').join(' '));
      }
    };
    await new Promise((r) => { ws.onopen = r; });
    const send = (method, params) => new Promise((resolve) => { const i = ++id; pend.set(i, resolve); ws.send(JSON.stringify({ id: i, method, params })); });
    const consoleLogs = [];
    await send('Runtime.enable');
    const evalJs = async (expr) => {
      const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true });
      return r && r.result && r.result.result ? r.result.result.value : undefined;
    };
    const railTab = (t) => `[...document.querySelectorAll('.rail-tab')].find(x => (x.title || '').indexOf(${JSON.stringify(t)}) === 0)`;
    const modalHidden = () => evalJs(`document.getElementById('modal-mask').classList.contains('hidden')`);

    // 等应用就绪
    let ready = false;
    for (let i = 0; i < 60; i++) { if (await evalJs("!!document.querySelector('#activity-rail .rail-tab')")) { ready = true; break; } await sleep(500); }
    if (!ready) throw new Error('app not ready');

    const out = [];
    const check = (label, cond, extra) => { out.push((cond ? 'PASS ' : 'FAIL ') + label + (extra ? '  [' + extra + ']' : '')); if (!cond) process.exitCode = 1; };

    // ---- A 选中态小巧化（移到末尾 D 之后执行：此时 .on 必然存在） ----
    const checkStyle = async () => {
      const style = await evalJs(`(() => { const t = document.querySelector('.rail-tab.on'); if (!t) return null; const cs = getComputedStyle(t); return { pad: cs.paddingTop, clip: cs.backgroundClip }; })()`);
      check('A1 选中态 padding=5px（小巧方贴）', style && style.pad === '5px', style && (style.pad + ' / ' + style.clip));
    };

    // ---- B 首次进入日记 → 弹存储目录弹窗 → 绑定临时目录 ----
    const libSelDump = () => evalJs(`(() => { const s = document.getElementById('lib-select'); if (!s) return 'MISSING'; return JSON.stringify({ v: s.value, n: s.options.length, opts: [...s.options].map((o) => o.value) }); })()`);
    const libBefore = await evalJs(`(document.getElementById('lib-select') || {}).value || ''`);
    await evalJs(railTab('日记（') + '.click()');
    await sleep(600);
    const modalTitle = await evalJs(`document.getElementById('modal-title').textContent`);
    check('B1 首次进入日记弹出「日记 · 文档存储目录」', String(modalTitle).indexOf('日记 · 文档存储目录') === 0, modalTitle);
    check('B2 路径输入框可见', await evalJs(`!document.getElementById('modal-input').classList.contains('hidden')`));
    check('B3 含「跟随当前库」勾选项', await evalJs(`document.getElementById('modal-body').textContent.indexOf('跟随当前文档库') >= 0`));
    // 取消路径 → 中断进入（状态零污染）
    await evalJs(`document.getElementById('modal-cancel').click()`);
    await sleep(400);
    const sideTabAfterCancel = await evalJs(`(document.querySelector('.rail-tab.on') || {}).title || ''`);
    check('B4 取消弹窗 → 不进入日记档（仍停在原档）', String(sideTabAfterCancel).indexOf('日记（') !== 0, sideTabAfterCancel);
    // 再次进入并绑定
    await evalJs(railTab('日记（') + '.click()');
    await sleep(600);
    await evalJs(`document.getElementById('modal-input').value = ${JSON.stringify(tmpDir)}`);
    await evalJs(`document.getElementById('modal-ok').click()`);
    await sleep(2500); // addLibrary + switchLibrary + refresh
    const libAfter = await evalJs(`(document.getElementById('lib-select') || {}).value || ''`);
    console.log('  [diag] lib-select 绑定后 = ' + (await libSelDump()));
    check('B5 绑定后活动库切到新目录库', !!libAfter && libAfter !== libBefore, libBefore + ' → ' + libAfter);
    check('B6 弹窗已关闭、日记档已激活', (await modalHidden()) === true && String(await evalJs(`(document.querySelector('.rail-tab.on') || {}).title || ''`)).indexOf('日记（') === 0);

    // ---- C 离开功能档 → 回切（daily 场景下 docs 标签隐藏〔v3.8.6 railOrder〕，改点同场景存在的
    //      「文档列表」——同为非功能档，走同一条回切路径） ----
    await evalJs(railTab('文档列表（') + '.click()');
    await sleep(600);
    console.log('  [diag] doclist 点击后 .on = ' + JSON.stringify(await evalJs(`(document.querySelector('.rail-tab.on') || {}).title || ''`)));
    await sleep(2200);
    const libRestored = await evalJs(`(document.getElementById('lib-select') || {}).value || ''`);
    console.log('  [diag] lib-select 离开后 = ' + (await libSelDump()));
    if (consoleLogs.length) console.log('  [diag] console.warn = ' + JSON.stringify(consoleLogs));
    check('C1 离开日记档自动回切原库', libRestored === libBefore, libRestored);

    // ---- D 再进日记档 → 不再弹窗 ----
    await evalJs(railTab('日记（') + '.click()');
    await sleep(1200);
    check('D1 已绑定再次进入不弹窗、档位直达', (await modalHidden()) === true && String(await evalJs(`(document.querySelector('.rail-tab.on') || {}).title || ''`)).indexOf('日记（') === 0);

    // ---- A 选中态小巧化（此刻日记标签 .on，样式断言成立的前提） ----
    await checkStyle();

    // ---- E settings.json 持久化 ----
    await sleep(800); // persist 400ms 防抖
    const s = JSON.parse(fs.readFileSync(SETTINGS, 'utf8'));
    check('E1 fnLib.diary 已持久化为绑定库', !!(s.fnLib && typeof s.fnLib.diary === 'string' && s.fnLib.diary.indexOf('lib-') === 0), s.fnLib && s.fnLib.diary);

    console.log(out.join('\n'));
    console.log('----------------------------------------');
    console.log('v3.9.2 真机探针：' + out.filter((l) => l.indexOf('PASS') === 0).length + ' 通过 / ' + out.filter((l) => l.indexOf('FAIL') === 0).length + ' 失败');
  } finally {
    // ---- 收尾：关浏览器 → 杀 exe → 恢复 settings 快照 → 清临时目录（探针零残留） ----
    try { if (ws) { ws.send(JSON.stringify({ id: 9999, method: 'Browser.close', params: {} })); await sleep(800); } } catch (_) {}
    try { execSync('taskkill /F /IM glean-tauri-poc.exe /T', { stdio: 'ignore' }); } catch (_) {}
    await sleep(500);
    try {
      if (snap === null) fs.rmSync(SETTINGS, { force: true });
      else fs.writeFileSync(SETTINGS, snap);
      console.log('settings.json 快照已恢复（探针零残留）');
    } catch (e) { console.log('settings.json 恢复失败（需人工检查）：' + e.message); process.exitCode = 1; }
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
  }
}
main().catch((e) => { console.error('探针异常：' + (e && e.message)); process.exit(1); });
