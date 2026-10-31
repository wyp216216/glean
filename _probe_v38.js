/*
 * _probe_v38.js —— v3.8 真机探针（CDP）：验证「摘录卡长图 / 图片剪贴板 / 随机漫步」三个入口
 * 在真实渲染进程里**可被搜索到、且 run 已绑定**（静态门禁绿 ≠ 运行时在）。
 *
 * 用法（先起一个带调试端口的实例，用临时 user-data 不碰用户设置）：
 *   WEBVIEW2_USER_DATA_FOLDER=%TEMP%\glean_probe C:\...\Glean.exe --remote-debugging-port=9223
 *   node _probe_v38.js
 */
const http = require('http');

function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => {
      let s = '';
      r.on('data', (d) => { s += d; });
      r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } });
    }).on('error', rej);
  });
}

let pass = 0, fail = 0; const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  PASS ' + name + (extra ? '  [' + extra + ']' : '')); }
  else { fail++; fails.push(name + (extra ? ' :: ' + extra : '')); console.log('  FAIL ' + name + (extra ? '  [' + extra + ']' : '')); }
}

(async () => {
  const list = await getJson('http://127.0.0.1:9223/json');
  const page = (list || []).find((t) => t.type === 'page') || (list || [])[0];
  if (!page) { console.log('FATAL 没有可连的 page target（实例没起或端口不对）'); process.exit(2); }

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws 连接失败')); });
  let seq = 0; const pend = new Map();
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); }
  };
  const send = (method, params) => new Promise((res) => {
    const i = ++seq; pend.set(i, res);
    ws.send(JSON.stringify({ id: i, method, params: params || {} }));
  });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    const ex = r && r.result && r.result.exceptionDetails;
    if (ex) return { __err: (ex.text || '') + ' ' + ((ex.exception && ex.exception.description) || '') };
    const v = r && r.result && r.result.result;
    return v ? v.value : null;
  };

  // 1) 渲染进程活着
  const title = await evalJs('document.title');
  ok(typeof title === 'string' && /Glean|拾穗/i.test(title), 'P1 渲染进程加载完成', String(title));

  // 2) 打开命令面板（Ctrl+K 真派发，走真实监听器）
  const opened = await evalJs(`(function(){
    var ev = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(ev);
    window.dispatchEvent(ev);
    var p = document.getElementById('cmd-palette');
    return p ? !p.classList.contains('hidden') : false;
  })()`);
  ok(opened === true, 'P2 Ctrl+K 能打开命令面板', String(opened));

  // 3) 搜「摘录卡」→ 三个入口都在
  const search = (q) => evalJs(`(function(){
    var i = document.getElementById('cmd-input');
    i.focus();
    i.value = ${JSON.stringify(q)};
    i.dispatchEvent(new Event('input', { bubbles: true }));
    var rows = document.querySelectorAll('#cmd-list .cmd-item');
    var out = [];
    for (var k = 0; k < rows.length; k++) out.push(String(rows[k].textContent || '').replace(/\\s+/g, ' ').trim());
    return JSON.stringify(out);
  })()`);

  const raw1 = await search('摘录卡');
  let items1 = [];
  try { items1 = JSON.parse(raw1 || '[]'); } catch (_) { items1 = []; }
  const joined1 = items1.join(' | ');
  ok(items1.length >= 3, 'P3 搜「摘录卡」至少 3 条（文案/长图/复制图片）', joined1.slice(0, 160));
  ok(/分享文案/.test(joined1), 'P4 命中「复制摘录卡（分享文案）」', joined1.slice(0, 120));
  ok(/长图|PNG/i.test(joined1), 'P5 命中「导出摘录卡图片（长图 PNG）」', joined1.slice(0, 160));
  ok(/复制摘录卡图片/.test(joined1), 'P6 命中「复制摘录卡图片」', joined1.slice(0, 160));

  const raw2 = await search('随机');
  let items2 = [];
  try { items2 = JSON.parse(raw2 || '[]'); } catch (_) { items2 = []; }
  ok(items2.join(' | ').indexOf('随机漫步') >= 0, 'P7 搜「随机」命中「随机漫步 · 不期而遇」', items2.join(' | ').slice(0, 120));

  // 4) 回车执行随机漫步：空库下应给「库里还没有可漫步的文档」提示而不是崩（run 真绑定）
  const ran = await evalJs(`(function(){
    var i = document.getElementById('cmd-input');
    i.value = '随机漫步';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    var first = document.querySelector('#cmd-list .cmd-item');
    if (!first) return 'no-item';
    first.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    return 'clicked';
  })()`);
  ok(ran === 'clicked', 'P8 随机漫步条目可点击（run 已绑定）', String(ran));

  await new Promise((r) => setTimeout(r, 900));
  const toastTxt = await evalJs(`(function(){
    var t = document.getElementById('toast');
    return t ? String(t.textContent || '').trim() : '';
  })()`);
  ok(/漫步|库里还没有/.test(String(toastTxt)), 'P9 点击后给出反馈（不静默失败）', String(toastTxt).slice(0, 80));

  await send('Browser.close');
  console.log('\n[v38 probe] pass=' + pass + ' fail=' + fail);
  if (fails.length) { console.log('FAILED:'); fails.forEach((f) => console.log('  ✗ ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FATAL ' + (e && e.message)); process.exit(2); });
