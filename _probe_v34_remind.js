/* ============================================================================
 * _probe_v34_remind.js —— v3.4 REQ#6 任务到期提醒（打包产物真机）
 *
 * 链路：window.api.tasksSave(planAtMs = now+6s)
 *        → 主进程 scheduleReminders 排 setTimeout
 *        → 到点 ctx.notify('任务提醒', '计划时间已到：<标题>')
 *        → main.js: Notification（OS 级）+ win.webContents.send('app:notice', {text, kind:'info'})
 *        → preload onAppNotice → renderer toast(text, false) → #toast .toast-item（无 .error）
 *
 * 本探针验的是**打包产物里这条链真的通**，以及样式没走错（提醒不该是 6 秒红条）。
 * 系统通知本身（OS 横幅）页面侧读不到 —— 那半条由 _check_v34_b.js 在模块级钉「notify 被调」，
 * 页面侧钉「同一次调用渲染成了普通 toast」，两侧合起来覆盖整条链。
 * ========================================================================== */
'use strict';
const http = require('http');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9450);
const TITLE = '探针提醒任务';
const LEAD_MS = 6000;

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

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
    const t = setTimeout(() => rej(new Error('ws 连接超时')), 6000);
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

  console.log('\n===== R. 任务到期提醒（打包产物） =====');
  const apiOk = await ev("!!(window.api && typeof window.api.tasksSave === 'function')");
  ok(apiOk === true, 'R1 preload 桥在产物里可用（window.api.tasksSave）');

  const created = await ev("(async function(){var r=await window.api.tasksSave({title:" + JSON.stringify(TITLE)
    + ", planAtMs: Date.now() + " + LEAD_MS + "});return r})()");
  const newId = created && created.data && created.data.id;
  ok(created && created.ok === true && newId > 0, 'R2 建任务成功（planAtMs = now + 6s）', JSON.stringify(created && created.data));

  const t0 = Date.now();
  await sleep(3000);
  const early = await ev("(function(){return [].slice.call(document.querySelectorAll('#toast .toast-item')).map(function(e){return e.textContent}).filter(function(t){return t.indexOf('计划时间已到')>=0}).length})()");
  ok(early === 0, 'R3 3 秒时还没到点 → 不弹（不是「建了就弹」）', 'hits=' + early);

  let hit = null;
  for (let i = 0; i < 60; i++) {   // 最多再等 ~12s
    hit = await ev("(function(){var es=[].slice.call(document.querySelectorAll('#toast .toast-item'));for(var i=0;i<es.length;i++){if(es[i].textContent.indexOf('计划时间已到')>=0)return {txt:es[i].textContent, err:es[i].classList.contains('error')};}return null})()");
    if (hit) break;
    await sleep(200);
  }
  const lag = Date.now() - t0;
  ok(!!hit, 'R4 \u2605 到点后 #toast 出现「计划时间已到」提示', hit ? JSON.stringify(hit.txt) : '未出现（等了 ' + lag + 'ms）');
  ok(hit && lag >= LEAD_MS - 300 && lag <= LEAD_MS + 6000,
    'R5 提示出现在计划时刻之后（不是别处残留的旧 toast）', 'lag=' + lag + 'ms');
  ok(hit && hit.txt.indexOf(TITLE) >= 0, 'R6 提示文案带任务标题（知道是哪件事）', hit ? JSON.stringify(hit.txt) : '');
  ok(hit && hit.err === false,
    'R7 \u2605 这条 toast **不是 error 样式**（提醒 ≠ 报错；裸字符串那批错误通知仍走 error）',
    hit ? 'error=' + hit.err : '');

  // 清理：删掉探针建的任务，避免污染隔离库（隔离库本就一次性，删掉更干净）
  const removed = await ev("(async function(){var r=await window.api.tasksRemove({id:" + Number(newId) + "});return r})()");
  ok(removed && removed.ok === true, 'R8 探针痕迹已清理（tasksRemove）', JSON.stringify(removed && removed.data));

  console.log('\n到期提醒真机验证：pass=' + pass + ' fail=' + fail);
  if (fail) console.log('FAILED: ' + fails.join(' | '));
  try { ws.close(); } catch (_) {}
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('PROBE ERROR: ' + (e && e.stack || e));
  process.exit(2);
});
