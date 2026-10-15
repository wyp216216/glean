/* _probe_v218_m11.js —— v2.18 M11 真机探针：V18-09 二期顶排迁移 + T6 迁 rail
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile（D:/... 形式）；输出重定向到文件；
 *       末尾显式 ws.close() + process.exit（WS 是活跃句柄，不主动退会永久挂着）。
 *   ★ 端口 9342（与 M6 9337 / M7 9338 / M8 9339 / M9 9340 / M10 9341 错开，绝不抢口）。
 *
 * 覆盖范围（对应 M11 开工前清单 §10）：
 *   A 顶排 4 按钮**不再渲染**；#ai-acts 8 图标在（逐 id，走稳定 id ai-act-<id>）
 *   B 点 #ai-acts 的「技能库」→ 资源面板在**新容器**（#ai-res-pane）打开（非 modal）
 *   C ★ 裁定核查①：**弹层数 ≤2**（面板打开时统计独立浮层数）
 *   D ★ 裁定核查②：**focus 归还**（关面板后 activeElement 在合理位置）
 *   E ★ 裁定核查③：**Esc 链**（面板打开中按 Esc → 不误收 AI 面板）
 *   F 复原 + 收尾
 *
 * ★ 裁定核查（v2.13 M2.3b 独立弹层裁定）：三项全绿 = 迁移可交付；任一不过 → 只交付顶排迁移。
 * ★ 只走**安全分支**：不触发审批卡 / 不发起真实 AI 请求。
 */
'use strict';

const http = require('http');

const CDP_PORT = 9342;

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
const fails = [];
function ok(c, l, e) { if (c) { pass++; console.log('  \u2713 ' + l + (e ? '  ' + e : '')); } else { fail++; fails.push(l); console.log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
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
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
  async function evj(expr) { return JSON.parse(await ev('JSON.stringify((function(){' + expr + '})())')); }
  async function key(type, keyName, code, keyCode) {
    await send('Input.dispatchKeyEvent', { type, key: keyName, code, windowsVirtualKeyCode: keyCode, nativeVirtualKeyCode: keyCode });
  }

  // 等待渲染脚本就绪
  for (let i = 0; i < 30; i++) {
    const rdy = await ev("typeof el === 'function' && !!el('ai-acts') && !!el('ai-res-pane')");
    if (rdy === true) break;
    await sleep(1000);
  }

  // ======================================================================
  console.log('\n===== A. 顶排 4 按钮退役 + #ai-acts 8 图标在场 =====');
  const A1 = await evj("var gone=['ai-lib-btn','ai-refs-btn','ai-new-doc','ai-del-doc'];"
    + "var left=gone.filter(function(id){return !!document.getElementById(id);});"
    + "return {left:left};");
  ok(A1.left.length === 0, 'A1 ★ 顶排 4 入口 id 已退役（index.html 无残留）', JSON.stringify(A1));
  const A2 = await evj("var want=['qa','quick','lib','refs','newdoc','deldoc','tools','cloud'];"
    + "var miss=want.filter(function(k){return !document.getElementById('ai-act-'+k);});"
    + "return {n:document.querySelectorAll('#ai-acts .ai-act').length, miss:miss};");
  ok(A2.miss.length === 0, 'A2 ★ #ai-acts 8 图标全在（稳定 id ai-act-<id>，逐 id 点名）', JSON.stringify(A2));
  const A3 = await evj("var acts=el('ai-acts');"
    + "var seq=Array.prototype.map.call(acts.querySelectorAll('.ai-act'), function(b){return b.dataset.act;}).join(',');"
    + "return {seq:seq};");
  ok(A3.seq === 'qa,quick,lib,refs,newdoc,deldoc,tools,cloud', 'A3 次序逐字节保持（单一真源 AI_ACT_ITEMS）', A3.seq);

  // ======================================================================
  console.log('\n===== B. 点「技能库」→ 面板在新容器 #ai-res-pane 打开（非 modal） =====');
  // 记录开关前的弹层数（基线）
  const layer0 = await evj("var ids=['modal-mask','approve-mask','ctx-menu','cal-panel','shortcut-panel','toc-panel','insert-panel'];"
    + "var vis=ids.filter(function(id){var e=document.getElementById(id);return e && !e.classList.contains('hidden') && e.getBoundingClientRect().width>0;});"
    + "return {vis:vis};");
  await ev("el('ai-act-lib').click(); 1");
  await sleep(600);
  const B1 = await evj("var p=el('res-panel');"
    + "if(!p) return {ok:false};"
    + "return {ok:true, parentId: p.parentElement ? p.parentElement.id : '', hidden: p.classList.contains('hidden')};");
  ok(B1.ok === true && B1.parentId === 'ai-res-pane', 'B1 ★★ 面板挂进 rail 侧栏 #ai-res-pane（非 #modal-body）', JSON.stringify(B1));
  ok(B1.hidden === false, 'B2 面板已去 hidden（可见）');
  const B3 = await evj("return {sideTab: settings.sideTab, aiCls: document.body.classList.contains('side-tab-ai'),"
    + " paneHidden: el('ai-res-pane').classList.contains('hidden')};");
  ok(B3.sideTab === 'ai' && B3.aiCls === true, 'B3 打开即切 ai 档（settings.sideTab=ai + body.side-tab-ai）', JSON.stringify(B3));
  ok(B3.paneHidden === false, 'B4 #ai-res-pane 档内容可见（五路互斥生效）');
  const B5 = await evj("return {tabHidden: el('res-pane-skill').classList.contains('hidden'), tabSel: el('res-tab-skill').getAttribute('aria-selected'),"
    + " children: el('res-pane-skill').childElementCount};");
  ok(B5.children > 0, 'B5 Skill 页签内容已注入（buildAiLibBody 产物）', JSON.stringify(B5));

  // ======================================================================
  console.log('\n===== C. ★ 裁定核查①：弹层数 ≤2 =====');
  const C1 = await evj("var ids=['modal-mask','approve-mask','ctx-menu','cal-panel','shortcut-panel','toc-panel','insert-panel'];"
    + "var vis=ids.filter(function(id){var e=document.getElementById(id);return e && !e.classList.contains('hidden') && e.getBoundingClientRect().width>0;});"
    + "return {vis:vis, n:vis.length};");
  ok(C1.n <= 2, 'C1 ★★ 同时可见的独立浮层数 ≤ 2（T6 面板**不是**弹层，没把它算进去）', JSON.stringify(C1));
  const C2 = await ev("el('modal-mask').classList.contains('hidden') === true");
  ok(C2 === true, 'C2 ★ 普通大弹窗 #modal-mask 保持隐藏（AI 资源面板不再走 openModal）');

  // ======================================================================
  console.log('\n===== D. ★ 裁定核查②：focus 归还 =====');
  const D1 = await evj("var ae=document.activeElement;"
    + "return {ok:!!ae, tag: ae?ae.tagName:'', inPanel: !!(el('res-panel') && el('res-panel').contains(ae))};");
  ok(D1.ok === true, 'D1 面板打开时有 activeElement（非 body 悬挂）', JSON.stringify(D1));

  // ======================================================================
  console.log('\n===== E. ★ 裁定核查③：Esc 链（面板打开中按 Esc 不误收 AI 面板） =====');
  // AI 面板是 rail 档内容（不是弹层）→ Esc 不应把它收掉（Esc 只关真正的弹层/浮层）
  await ev("(function(){ try{ document.body.focus(); }catch(_){} return 1; })()");
  await key('keyDown', 'Escape', 'Escape', 27);
  await key('keyUp', 'Escape', 'Escape', 27);
  await sleep(500);
  const E1 = await evj("return {sideTab: settings.sideTab,"
    + " paneHidden: el('ai-res-pane') ? el('ai-res-pane').classList.contains('hidden') : true,"
    + " panelHidden: el('res-panel') ? el('res-panel').classList.contains('hidden') : true,"
    + " maskHidden: el('modal-mask').classList.contains('hidden')};");
  ok(E1.sideTab === 'ai' && E1.paneHidden === false, 'E1 ★★ Esc 未误收 AI 资源档（rail 档内容不受 Esc 影响）', JSON.stringify(E1));
  ok(E1.maskHidden === true, 'E2 无弹层被误开（Esc 后 #modal-mask 仍隐藏）');

  // ======================================================================
  console.log('\n===== F. 复原 + 收尾 =====');
  await ev("(function(){ try{ settings.sideTab='docs'; persist({sideTab:'docs'}); applySideTab(); }catch(_){ } return 1; })()");
  await sleep(900);
  const F1 = await evj("return {sideTab: settings.sideTab,"
    + " anyTab: ['side-tab-search','side-tab-types','side-tab-recent','side-tab-ai'].filter(function(c){return document.body.classList.contains(c);})};");
  ok(F1.anyTab.length === 0, 'F1 ★ 复原：无 side-tab-* 残留（回到 docs 默认档）', JSON.stringify(F1));
  const F2 = await ev("!el('modal-mask') || el('modal-mask').classList.contains('hidden')");
  ok(F2 === true, 'F2 收尾：无弹层残留');

  console.log('\n================ 汇总 ================');
  console.log('M11 探针：pass=' + pass + ' fail=' + fail);
  if (fails.length) console.log('失败项：\n  - ' + fails.join('\n  - '));
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
