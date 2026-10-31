/*
 * _probe_v38c.js —— v3.8 真机探针 C：把刚写进剪贴板的图片**读回来量尺寸**
 * 目的：toast 说"已复制"不算证据，要证明剪贴板里确实是 1080 宽的 PNG。
 */
const http = require('http');
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let s = ''; r.on('data', (d) => { s += d; }); r.on('end', () => { try { res(JSON.parse(s)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
(async () => {
  const list = await getJson('http://127.0.0.1:9223/json');
  const page = (list || []).find((t) => t.type === 'page') || (list || [])[0];
  if (!page) { console.log('FATAL 没有 page target'); process.exit(2); }
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  await new Promise((r, j) => { ws.onopen = r; ws.onerror = () => j(new Error('ws 失败')); });
  let seq = 0; const pend = new Map();
  ws.onmessage = (ev) => { const m = JSON.parse(ev.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } };
  const send = (method, params) => new Promise((res) => { const i = ++seq; pend.set(i, res); ws.send(JSON.stringify({ id: i, method, params: params || {} })); });
  const r = await send('Runtime.evaluate', {
    expression: `(async function(){
      try {
        var items = await navigator.clipboard.read();
        for (var i = 0; i < items.length; i++) {
          var t = items[i].types || [];
          if (t.indexOf('image/png') >= 0) {
            var blob = await items[i].getType('image/png');
            var bmp = await createImageBitmap(blob);
            return JSON.stringify({ ok: true, w: bmp.width, h: bmp.height, bytes: blob.size });
          }
        }
        var all = [];
        for (var j = 0; j < items.length; j++) all.push((items[j].types || []).join('+'));
        return JSON.stringify({ ok: false, types: all });
      } catch (e) { return JSON.stringify({ ok: false, err: String(e && e.message) }); }
    })()`,
    returnByValue: true, awaitPromise: true, userGesture: true
  });
  const ex = r && r.result && r.result.exceptionDetails;
  if (ex) { console.log('FATAL eval 异常: ' + JSON.stringify(ex).slice(0, 300)); process.exit(2); }
  const val = r.result.result.value;
  let o = {};
  try { o = JSON.parse(val); } catch (_) { o = { raw: val }; }
  console.log('CLIPBOARD: ' + JSON.stringify(o));
  const good = o.ok === true && o.w === 1080 && o.h >= 640 && o.bytes > 3000;
  console.log(good ? 'PASS 剪贴板里是 1080 宽的真实 PNG（' + o.bytes + ' B）' : 'FAIL 剪贴板内容不符合预期');
  process.exit(good ? 0 : 1);
})().catch((e) => { console.log('FATAL ' + (e && e.message)); process.exit(2); });
