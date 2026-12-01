/* ============================================================================
 * tests/walkthrough/_probe-kit.js —— 真机走查探针工具箱（批 7c 沉淀块 #1）
 *
 * 为什么有它：6a / 6b / 6c / 7a / 7b 五份探针里，**CDP 连接 + ev/poll/rectOf + 库基线 +
 * 分界断言**这四段是逐字重复的（第五次手写时立的项）。抽成 parametrized kit：
 *   · port / lib / doc 全部参数化（不再每份探针各写一遍默认值）
 *   · 不引任何依赖（只用 node 内置 http / fs / crypto + 全局 WebSocket）
 *
 * 用法（三步）：
 *   const kit = require('./_probe-kit');
 *   const T = kit.reporter();                       // 断言计数器（ok / done / exitCode）
 *   const P = await kit.connect({ port: 9421 });    // CDP 连接（含 /json/list 重试 + file:// 校验）
 *   const L = kit.library(P.lib || '/path/lib');    // 库基线：md5 / read / list / snapshot
 *
 *   T.ok(cond, '标签', extra)                        // 逐条断言
 *   await P.poll(expr, 30000)                        // 轮询真值
 *   await P.frame()                                  // 显式等一帧（rAF 合并的 UI 必用，禁 sleep）
 *   await P.rectOf('#rel-pane')                      // { w, h } 或 { miss: 1 }
 *   await P.rowsOf('.item .t')                       // DOM 文本数组
 *   kit.boundary([0,1,2], [3,7])                     // 分界断言：max(hit) < min(others)
 *   T.done(P)                                        // 收尾（打印 TOTAL + 关 ws + exitCode）
 *
 * ★ 两条口径（前一版探针吃过亏，写进 kit 免得再吃）：
 *   1. 可见性一律 getBoundingClientRect()：display:none 下 getComputedStyle 仍返回 'block'。
 *   2. 顺序类断言钉**分界**而不是「恰好前两位」：数据里常有第三个成员（7b 的 todo 模板）。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// ---------------------------------------------------------------------------
// 断言计数器
// ---------------------------------------------------------------------------
function reporter(opts) {
  const o = opts || {};
  let pass = 0, fail = 0;
  const fails = [];
  function ok(c, label, extra) {
    if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
    else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
  }
  function done(conn) {
    console.log('\n----------------------------------------');
    if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
    console.log('TOTAL pass=' + pass + ' fail=' + fail);
    try { if (conn && conn.close) conn.close(); } catch (_) { }
    process.exitCode = fail ? 1 : (o.blocked ? 3 : 0);
    return { pass, fail, fails };
  }
  return { ok, done, get pass() { return pass; }, get fail() { return fail; }, fails };
}

// ---------------------------------------------------------------------------
// 库基线：md5 / read / list / snapshot（「只读不动作品」的判据源）
// ---------------------------------------------------------------------------
function library(libPath) {
  const root = String(libPath || '');
  const abs = (rel) => path.join(root, rel);
  return {
    root,
    md5(rel) {
      try { return crypto.createHash('md5').update(fs.readFileSync(abs(rel))).digest('hex'); }
      catch (_) { return '(读取失败)'; }
    },
    read(rel) { try { return fs.readFileSync(abs(rel), 'utf8'); } catch (_) { return ''; } },
    list(rel) { try { return fs.readdirSync(abs(rel)).sort(); } catch (_) { return []; } },
    exists(rel) { try { return fs.existsSync(abs(rel)); } catch (_) { return false; } },
    /** 整库快照：{ rel: 'size:md5' }，用于「整轮跑完库只多了 X」这类断言 */
    snapshot() {
      const out = {};
      const walk = (rel) => {
        let ents = [];
        try { ents = fs.readdirSync(abs(rel), { withFileTypes: true }); } catch (_) { return; }
        for (const e of ents) {
          if (e.name.startsWith('.')) continue;
          const r = rel ? rel + '/' + e.name : e.name;
          if (e.isDirectory()) { walk(r); continue; }
          try {
            const buf = fs.readFileSync(abs(r));
            out[r] = buf.length + ':' + crypto.createHash('md5').update(buf).digest('hex');
          } catch (_) { out[r] = 'unreadable'; }
        }
      };
      walk('');
      return out;
    },
    /** 快照差异：{ added:[], removed:[], changed:[] } */
    diff(before, after) {
      const added = [], removed = [], changed = [];
      for (const k of Object.keys(after || {})) {
        if (!(k in (before || {}))) added.push(k);
        else if (before[k] !== after[k]) changed.push(k);
      }
      for (const k of Object.keys(before || {})) if (!(k in (after || {}))) removed.push(k);
      return { added: added.sort(), removed: removed.sort(), changed: changed.sort() };
    },
  };
}

// ---------------------------------------------------------------------------
// 分界断言：所有「命中集」索引都排在所有「非命中集」索引之前
//   ★ 钉契约不钉清单 —— 数据里往往早有第三个成员（批 7b 的 todo 模板就声明了 scene: project）。
// ---------------------------------------------------------------------------
function boundary(hitIdx, otherIdx) {
  const hits = (Array.isArray(hitIdx) ? hitIdx : []).filter((n) => typeof n === 'number' && n >= 0).sort((a, b) => a - b);
  const others = (Array.isArray(otherIdx) ? otherIdx : []).filter((n) => typeof n === 'number' && n >= 0).sort((a, b) => a - b);
  if (!hits.length) return { ok: false, reason: '命中集为空（要么真没有，要么选择器写错）', max: -1, min: -1 };
  if (!others.length) return { ok: true, reason: '无对照集（全部命中）', max: hits[hits.length - 1], min: -1 };
  const max = hits[hits.length - 1];
  const min = others[0];
  return { ok: max < min, reason: 'max(hit)=' + max + ' min(others)=' + min, max, min };
}

// ---------------------------------------------------------------------------
// CDP 连接
// ---------------------------------------------------------------------------
function getJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, { agent: false, timeout: 5000 }, (r) => {
      let d = '';
      r.on('data', (c) => (d += c));
      r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on('timeout', () => { req.destroy(new Error('连接 ' + url + ' 超时（5s）')); });
    req.on('error', rej);
  });
}

/**
 * 连上活体 app（需 --remote-debugging-port）。
 * @param {{port?:number, tries?:number, lib?:string, log?:(s:string)=>void}} opts
 * @returns {Promise<{ev,poll,rectOf,rowsOf,textOf,send,close,page,ws,port}>}
 */
async function connect(opts) {
  const o = opts || {};
  const PORT = Number(o.port || process.env.PROBE_CDP_PORT || 9421);
  const log = o.log || ((s) => console.log(s));
  let list = null, lastErr = null;
  for (let i = 0; i < (o.tries || 12) && !list; i++) {
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); }
    catch (e) { lastErr = e; await sleep(5000); }
  }
  if (!list) throw lastErr || new Error('/json/list 多次超时（port=' + PORT + '）');
  // v3.15.1：acceptUrl 可覆盖默认 file:// 过滤 —— Tauri 版页面 URL 是 http://tauri.localhost/，
  //   不加这个口子只能在 Electron（file://）上跑探针，Tauri 包永远探不到。
  //   默认仍只认 file:（老探针行为零变化；连错 target 依然会假红，所以不给通配）。
  const accept = o.acceptUrl || /^file:/;
  const page = (list || []).find((t) => t.type === 'page' && accept.test(String(t.url || '')));
  if (!page) throw new Error('无匹配 page target（acceptUrl=' + String(accept) + '；连到别的 target 会假红）');
  log('page url = ' + page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 超时（60s）：' + method)); }, 60000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + String(expr).slice(0, 160));
    }
    if (!r.result) throw new Error('CDP 无 result');
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v) return true;
      await sleep(150);
    }
    return false;
  }
  async function rectOf(sel) {
    const s = String(await ev('(function(){var e=document.querySelector(' + JSON.stringify(sel) + ');'
      + 'if(!e)return JSON.stringify({miss:1});var r=e.getBoundingClientRect();'
      + 'return JSON.stringify({w:Math.round(r.width),h:Math.round(r.height)});})()'));
    try { return JSON.parse(s); } catch (_) { return { miss: 1 }; }
  }
  async function rowsOf(sel) {
    const s = String(await ev('(function(){var ns=[].slice.call(document.querySelectorAll(' + JSON.stringify(sel) + '));'
      + 'return JSON.stringify(ns.map(function(n){return String(n.textContent||"").trim();}));})()'));
    try { return JSON.parse(s); } catch (_) { return []; }
  }
  async function textOf(sel) {
    try { return String(await ev('(function(){var e=document.querySelector(' + JSON.stringify(sel) + ');'
      + 'return e?String(e.textContent||"").trim():"";})()')); } catch (_) { return ''; }
  }
  /**
   * 显式等一帧（rAF 落地）。
   * ★ 为什么必须有它：本仓多处 UI 是 **rAF 合并**的（syncWiki / syncSelbar / syncSlash …），
   *   即「事件里只排帧、下一帧才真渲染」。探针里用 sleep 等这一拍是**不可靠**的 ——
   *   批 7c 实测：b6b 步 8 靠 sleep 稳定假红（HEAD 版同样红），手动 syncWikiNow 立刻全绿。
   *   等一帧既保证渲染真跑过，又能在「这帧根本不来」时直接超时炸出来（不静默）。
   */
  async function frame() {
    await ev('new Promise(function(res){requestAnimationFrame(function(){res(1);});})');
  }
  function close() { try { ws.close(); } catch (_) { } }

  log('renderer 连接就绪（port=' + PORT + '）');
  return { ev, poll, rectOf, rowsOf, textOf, frame, send, close, page, ws, port: PORT };
}

module.exports = { connect, reporter, library, boundary, sleep, getJson };
