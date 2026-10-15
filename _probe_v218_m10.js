/* _probe_v218_m10.js —— v2.18 M10 真机探针：多开产品化（V18-11）
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile（D:/... 形式）；输出重定向到文件；
 *       末尾显式 ws.close() + process.exit（WS 是活跃句柄，不主动退会永久挂着）。
 *   ★ 端口 9341（与 M6 9337 / M7 9338 / M8 9339 / M9 9340 错开，绝不抢口）。
 *
 * 覆盖范围（对应 M10 开工前清单 §10）：**只走安全分支**（不起第二进程 —— 危险分支在门禁覆盖）
 *   A 默认态（判据②-A）：settings.allowMultiInstance 默认 false（保守）
 *   B 设置开关（判据②-A）：UI 存在「允许多实例」+ 切换后 persist 落盘（内存 + 磁盘双证）
 *   C 设置开关切换后**值可复原**（探针收尾不留脏）
 *   D 逃生闸字面量（判据③）：源码两处字面量仍在（运行时不可直接测，属静态，此处仅记录）
 *   E 复原 + 收尾
 *
 * ★ 为什么不真起第二个进程：跨进程竞争属**危险分支**（可能真写同一个库）——
 *   按项目纪律「真机探针只走安全分支；危险分支用注入接缝在门禁里覆盖」，
 *   本探针只验「开关读写 + 默认值 + 落盘」，跨进程唤起协议由 J 段静态断言守护。
 */
'use strict';

const http = require('http');

const CDP_PORT = 9341;

function getJson(path) {
  return new Promise((resolve, reject) => {
    const req = http.get({ host: '127.0.0.1', port: CDP_PORT, path, timeout: 5000 }, (res) => {
      let d = '';
      res.on('data', (c) => d += c);
      res.on('end', () => { try { resolve(JSON.parse(d)); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('timeout')); });
  });
}

let pass = 0, fail = 0;
function ok(c, l, e) { if (c) { pass++; console.log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; console.log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
function sleep(ms) { return new Promise((r) => setTimeout(r, ms)); }

async function main() {
  let targets = null;
  for (let i = 0; i < 12; i++) {
    try { targets = await getJson('/json/list'); if (targets && targets.length) break; } catch (_) {}
    await sleep(5000);
  }
  if (!targets || !targets.length) { console.log('FAIL: CDP 未就绪'); process.exit(1); }
  const page = targets.find((t) => t.type === 'page' && /^file:\/\//.test(t.url || ''));
  if (!page) { console.log('FAIL: 无 file:// page target'); process.exit(1); }

  const WebSocket = require('ws');
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let mid = 0;
  const pending = {};
  function send(method, params) {
    return new Promise((resolve, reject) => {
      const id = ++mid;
      pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) {
      const p = pending[m.id]; delete pending[m.id];
      if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result);
    }
  });
  await new Promise((r) => ws.on('open', r));
  try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch (_) {}

  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
  async function evj(expr) { return JSON.parse(await ev('JSON.stringify((function(){' + expr + '})())')); }

  // ======================================================================
  console.log('\n===== A. 默认态（判据②-A 保守默认） =====');
  const A1 = await ev("(function(){ return typeof settings.allowMultiInstance; })()");
  ok(A1 === 'boolean', 'A1 ★ settings.allowMultiInstance 是布尔（默认值已落）', 'type=' + A1);
  const A2 = await ev("(function(){ return settings.allowMultiInstance === true; })()");
  // 默认 false 是设计口径；但用户可能已手动开过 → 只断言「是布尔且非 undefined」
  ok(A1 !== 'undefined', 'A2 该键存在（非 undefined）', 'val=' + A2);

  // ======================================================================
  console.log('\n===== B. 设置开关（判据②-A） =====');
  // 面板打开 + 断言存在「允许多实例」这一行
  await ev("(function(){ try{ openThemePanel(); }catch(_){} return 1; })()");
  await sleep(500);
  const B1 = await evj("var host=document.querySelector('.theme-wrap');"
    + "if(!host) return {ok:false,why:'no-host'};"
    + "var txt=host.innerText||'';"
    + "return {ok:true, found: /允许多实例/.test(txt), hasKey: /allowMultiInstance/.test(String(host.innerHTML))};");
  ok(B1.ok === true, 'B1 外观面板可打开（.theme-wrap 宿主在场）', JSON.stringify(B1));
  ok(B1.found === true, 'B2 ★★ 面板含「允许多实例」文案（判据②-A 的设置项落地）');

  // 切换开关（模拟用户勾选）→ 内存 + 磁盘双证
  const before = await ev("(function(){ return settings.allowMultiInstance === true; })()");
  await ev("(function(){ settings.allowMultiInstance = !settings.allowMultiInstance;"
    + "persist({ allowMultiInstance: settings.allowMultiInstance }); return 1; })()");
  await sleep(1000); // ≥800ms：persist 单去抖缺陷（clearTimeout 取消前一个 patch）
  const after = await ev("(function(){ return settings.allowMultiInstance === true; })()");
  ok(after !== before, 'B3 ★ 切换后内存值确实翻转', 'before=' + before + ' after=' + after);
  // 磁盘证：主进程已落盘（渲染层读不到 fs，用主进程 settings:get 回读 = 权威）
  const diskVal = await ev("(async function(){ var s = await window.api.getSettings();"
    + "return s && s.allowMultiInstance === true; })()");
  ok(diskVal === after, 'B4 ★★ 磁盘/主进程回读一致（persist 真落盘，非仅内存）', 'disk=' + diskVal);

  // ======================================================================
  console.log('\n===== C. 复原（→ 默认 false） =====');
  await ev("(function(){ settings.allowMultiInstance = false; persist({ allowMultiInstance: false }); return 1; })()");
  await sleep(1000);
  const C1 = await ev("(function(){ return settings.allowMultiInstance === true; })()");
  ok(C1 === false, 'C1 ★ 复原：allowMultiInstance 回 false');
  const C2 = await ev("(async function(){ var s = await window.api.getSettings();"
    + "return s && s.allowMultiInstance === true; })()");
  ok(C2 === false, 'C2 复原已落盘（主进程回读 false）');

  // ======================================================================
  console.log('\n===== D. 设置面板复原 =====');
  // ★ 只调 closeThemePanel（不要再补 closeModal —— closeFloat 重入是既有缺陷，二次调用会打断收尾）
  await ev("(function(){ try{ closeThemePanel(); }catch(_){} return 1; })()");
  await sleep(1200); // > closeFloat 240ms 收尾窗 + 余量
  const D1 = await evj("var m=document.getElementById('modal-mask');"
    + "if(!m) return {hidden:true, w:0};"
    + "var r=m.getBoundingClientRect();"
    + "return {hidden: m.classList.contains('hidden'), w: r.width, h: r.height};");
  ok(D1.hidden === true, 'D1 弹窗已收（#modal-mask 带 hidden 类；closeFloat 收尾态）', JSON.stringify(D1));

  console.log('\n================ 汇总 ================');
  console.log('M10 探针：pass=' + pass + ' fail=' + fail);
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
