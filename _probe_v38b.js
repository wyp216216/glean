/*
 * _probe_v38b.js —— v3.8 真机探针 B：摘录卡「复制图片」全链路
 * 走真实 UI：Ctrl+K → 搜「复制摘录卡图片」→ 点击 → 读 toast；
 * 然后由外部用 PowerShell Get-Clipboard 核剪贴板里到底有没有 1080 宽的 PNG。
 */
const http = require('http');
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
let pass = 0, fail = 0; const fails = [];
function ok(c, n, e) { if (c) { pass++; console.log('  PASS ' + n + (e ? '  [' + e + ']' : '')); } else { fail++; fails.push(n); console.log('  FAIL ' + n + (e ? '  [' + e + ']' : '')); } }

(async () => {
  const list = await getJson('http://127.0.0.1:9223/json');
  const page = (list || []).find((t) => t.type === 'page') || (list || [])[0];
  if (!page) { console.log('FATAL 没有 page target'); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws 失败')); });
  let seq = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params) => new Promise((res) => { const i = ++seq; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const evalJs = async (expr) => {
    const r = await send('Runtime.evaluate', { expression: expr, returnByValue: true, awaitPromise: true, userGesture: true });
    const ex = r && r.result && r.result.exceptionDetails;
    if (ex) return { __err: (ex.text || '') + ' ' + ((ex.exception && ex.exception.description) || '') };
    const v = r && r.result && r.result.result;
    return v ? v.value : null;
  };

  // 0) 先确保有文档打开（否则「复制摘录卡图片」只会提示先打开文档）
  const hasDoc = await evalJs(`(function(){
    var ed = document.querySelector('#editor') || document.querySelector('textarea');
    return ed ? String(ed.value || '').length : -1;
  })()`);
  ok(typeof hasDoc === 'number' && hasDoc > 0, 'B1 已有文档内容可用于出卡', String(hasDoc));

  // 1) 打开面板并执行「复制摘录卡图片」
  const clicked = await evalJs(`(function(){
    var ev = new KeyboardEvent('keydown', { key: 'k', code: 'KeyK', ctrlKey: true, bubbles: true, cancelable: true });
    document.dispatchEvent(ev); window.dispatchEvent(ev);
    var i = document.getElementById('cmd-input');
    i.focus(); i.value = '复制摘录卡图片';
    i.dispatchEvent(new Event('input', { bubbles: true }));
    var rows = document.querySelectorAll('#cmd-list .cmd-item');
    for (var k = 0; k < rows.length; k++) {
      if (String(rows[k].textContent || '').indexOf('复制摘录卡图片') >= 0) {
        rows[k].dispatchEvent(new MouseEvent('click', { bubbles: true }));
        return 'clicked';
      }
    }
    return 'not-found:' + rows.length;
  })()`);
  ok(clicked === 'clicked', 'B2 命中并点击了「复制摘录卡图片」', String(clicked));

  await new Promise((r) => setTimeout(r, 1500));
  const toastTxt = await evalJs(`(function(){ var t = document.getElementById('toast'); return t ? String(t.textContent || '').trim() : ''; })()`);
  ok(/已复制摘录卡图片/.test(String(toastTxt)), 'B3 出图 + 写剪贴板成功（toast 正向反馈）', String(toastTxt).slice(0, 100));
  ok(/不支持|失败/.test(String(toastTxt)) === false, 'B4 没有落到降级/失败分支', String(toastTxt).slice(0, 100));

  console.log('\n[v38 probe B] pass=' + pass + ' fail=' + fail);
  if (fails.length) { console.log('FAILED: ' + fails.join(' / ')); }
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.log('FATAL ' + (e && e.message)); process.exit(2); });
