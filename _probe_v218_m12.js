/* _probe_v218_m12.js —— v2.18 M12 收口批：18 主题 × 三态走查（判据①）
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile；输出重定向；末尾 ws.close() + process.exit。
 *   ★ 端口 9343（与 M5 9335 / M6 9337 / M7 9338 / M8 9339 / M9 9340 / M10 9341 / M11 9342 错开）。
 *
 * 走查矩阵（判据①）：18 主题 × 3 态（sidebarLevel 0 展开 / 1 仅 rail / 2 双隐）
 *   ★ 只查**不变式**（客观可判定），不查主观观感：
 *     T1 主题生效：body.dataset.theme === 主题 id 且 --accent 计算值非空
 *     T2 rail：#activity-rail 在 L0/L1 可见；L2（全隐）→ 不可见（display:none，styles.css:1041）
 *     T3 侧栏三态：0 展开（#sidebar 可见）/ 1 仅 rail（#sidebar 不可见 + body.sidebar-rail）
 *        / 2 双隐（body.sidebar-collapsed + #sidebar margin-left:-264px 移出 + #sidebar-hotzone 热区在）
 *     T4 悬浮球（M9）：settings.bubbleOn 默认 true → #bubble 可见且 rect > 0；关掉 → 不可见
 *     T5 rail 第 5 标签（M11）：rail-tab[data-tab="ai"] 在场且可点 → 切档（body.side-tab-ai）
 *     T6 无溢出：body scrollWidth <= innerWidth（无横向溢出）
 *
 * 安全分支：不触发审批 / 不发起 AI 请求 / 不做破坏性写。收尾**复原**主题 + 三态 + 球开关。
 */
'use strict';

const http = require('http');

const CDP_PORT = 9343;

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
function ok(c, l, e) { if (c) { pass++; } else { fail++; fails.push(l); console.log('  \u2717 ' + l + (e ? '  ' + e : '')); } }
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
      const id = ++mid; pending[id] = { resolve, reject };
      ws.send(JSON.stringify({ id, method, params: params || {} }));
    });
  }
  ws.on('message', (raw) => {
    const m = JSON.parse(raw);
    if (m.id && pending[m.id]) { const p = pending[m.id]; delete pending[m.id]; if (m.error) p.reject(new Error(m.error.message)); else p.resolve(m.result); }
  });
  await new Promise((r) => ws.on('open', r));
  try { await send('Emulation.setFocusEmulationEnabled', { enabled: true }); } catch (_) {}
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.exceptionDetails) throw new Error(r.exceptionDetails.text);
    return r.result.value;
  }
  async function evj(expr) { return JSON.parse(await ev('JSON.stringify((function(){' + expr + '})())')); }

  for (let i = 0; i < 30; i++) {
    const rdy = await ev("typeof applyTheme === 'function' && typeof applyCollapse === 'function' && !!el('activity-rail')");
    if (rdy === true) break;
    await sleep(1000);
  }

  // 等 settings 就绪（冷启动 settings 可能尚未加载 → 直接读会拿到 undefined）
  for (let i = 0; i < 30; i++) {
    const s = await ev("typeof settings === 'object' && settings && typeof settings.theme === 'string' && settings.theme.length > 0");
    if (s === true) break;
    await sleep(500);
  }
  // 记录原态（收尾复原）
  //   ★ settings.theme 可能是 'auto'（解析为具体主题）→ 复原判据须比**解析后的** dataset.theme
  const orig = await evj("return {theme: settings.theme, dataTheme: document.body.dataset.theme,"
    + " level: String(settings.sidebarLevel), bubble: settings.bubbleOn};");

  const THEMES = await ev("JSON.stringify(THEMES.map(function(t){return {id:t.id,name:t.name,dark:!!t.dark};}))");
  const themeList = JSON.parse(THEMES);
  console.log('\n===== 走查矩阵：' + themeList.length + ' 主题 × 3 态 =====');

  let combo = 0;
  for (const t of themeList) {
    // 应用主题
    await ev("(function(){ settings.theme='" + t.id + "'; applyTheme('" + t.id + "'); return 1; })()");
    await sleep(120);
    for (const level of [0, 1, 2]) {
      combo++;
      // 置三态
      await ev("(function(){ settings.sidebarLevel=" + level + "; settings.sidebarCollapsed=" + (level === 2) + "; applyCollapse(); return 1; })()");
      await sleep(150);
      const st = await evj(
        "var rail=el('activity-rail'); var rr=rail?rail.getBoundingClientRect():{width:0,height:0};"
        + "var sb=el('sidebar'); var sr=sb?sb.getBoundingClientRect():{width:0};"
        + "var tabs=document.querySelectorAll('#activity-rail .rail-tab');"
        + "var bub=el('bubble'); var br=bub?bub.getBoundingClientRect():{width:0,height:0};"
        + "var hz=el('sidebar-hotzone'); var hzr=hz?hz.getBoundingClientRect():{width:0};"
        + "var acc=getComputedStyle(document.body).getPropertyValue('--accent').trim();"
        + "return {theme:document.body.dataset.theme,"
        + " railVis: rr.width>0 && rr.height>0,"
        + " tabs:(tabs?tabs.length:0),"
        + " sbVis: sr.width>0,"
        + " sbLeft: sb?sb.getBoundingClientRect().left:0,"
        + " railCls: document.body.classList.contains('sidebar-rail'),"
        + " colCls: document.body.classList.contains('sidebar-collapsed'),"
        + " hzVis: hzr.width>0,"
        + " bubVis: !!(bub && !bub.classList.contains('hidden') && br.width>0),"
        + " acc:acc,"
        + " overflow: document.body.scrollWidth - window.innerWidth};");
      const tag = '[' + t.name + '/' + t.id + ' L' + level + ']';
      // T1 主题生效
      ok(st.theme === t.id && st.acc.length > 0, tag + ' T1 主题生效（dataset.theme + --accent 非空）', JSON.stringify(st));
      // T2 rail：L0/L1 可见；L2 全隐 → 不可见（styles.css:1041 display:none）
      if (level === 2) {
        ok(st.railVis === false, tag + ' T2a L2 全隐 → #activity-rail 不可见（display:none）', 'vis=' + st.railVis);
      } else {
        ok(st.railVis === true, tag + ' T2a L' + level + ' #activity-rail 可见', 'vis=' + st.railVis);
      }
      ok(st.tabs === 5, tag + ' T2b rail 5 个标签（含 M11 ai）', 'n=' + st.tabs);
      // T3 三态
      if (level === 0) ok(st.sbVis === true, tag + ' T3 L0 侧栏可见（展开态）', 'sbVis=' + st.sbVis);
      if (level === 1) ok(st.sbVis === false && st.railCls === true, tag + ' T3 L1 仅 rail（#sidebar 隐 + body.sidebar-rail）', JSON.stringify(st));
      if (level === 2) ok(st.colCls === true && st.sbLeft < 0 && st.hzVis === true,
        tag + ' T3 L2 双隐（body.sidebar-collapsed + #sidebar margin-left:-264px 移出 + #sidebar-hotzone 热区在）', JSON.stringify(st));
      // T4 悬浮球（默认开）
      ok(st.bubVis === true, tag + ' T4 悬浮球可见（bubbleOn 默认 true）', 'bubVis=' + st.bubVis);
      // T6 无横向溢出
      ok(st.overflow <= 1, tag + ' T6 无横向溢出', 'overflow=' + st.overflow);
    }
  }
  console.log('  ✓ 走查 ' + combo + ' 组合完成（仅列失败项）');

  // ===== 悬浮球关掉 → 不可见（T4 另一半） =====
  console.log('\n===== T4b 悬浮球关掉 → 不可见 =====');
  await ev("(function(){ settings.bubbleOn=false; if(typeof applyBubble==='function') applyBubble(); return 1; })()");
  await sleep(300);
  const off = await evj("var b=el('bubble'); var r=b?b.getBoundingClientRect():{width:0,height:0};"
    + "return {vis: !!(b && !b.classList.contains('hidden') && r.width>0)};");
  ok(off.vis === false, 'T4b 关掉 bubbleOn → 球不可见');
  await ev("(function(){ settings.bubbleOn=true; if(typeof applyBubble==='function') applyBubble(); return 1; })()");
  await sleep(300);

  // ===== T5 rail 第 5 标签可点 → 切档 =====
  console.log('\n===== T5 rail「AI」标签可点 → 切档（M11） =====');
  await ev("(function(){ settings.sidebarLevel=0; settings.sidebarCollapsed=false; applyCollapse(); return 1; })()");
  await sleep(200);
  await ev("(function(){ var t=document.querySelector('#activity-rail .rail-tab[data-tab=\"ai\"]'); if(t) t.click(); return 1; })()");
  await sleep(400);
  const t5 = await evj("return {sideTab: settings.sideTab, aiCls: document.body.classList.contains('side-tab-ai'),"
    + " paneHidden: el('ai-res-pane') ? el('ai-res-pane').classList.contains('hidden') : true};");
  ok(t5.sideTab === 'ai' && t5.aiCls === true, 'T5 点 rail「AI」标签 → 切到 ai 档', JSON.stringify(t5));
  ok(t5.paneHidden === false, 'T5b #ai-res-pane 可见（rail 第 5 档内容）', JSON.stringify(t5));
  // 直点 rail AI 标签路径（不经动作栏）— 覆盖 M11 交付包 §5 B2
  const t5b = await ev("!!el('res-panel') && el('res-panel').parentElement && el('res-panel').parentElement.id === 'ai-res-pane'");
  ok(t5b === true, 'T5c ★ 直点 rail「AI」标签即把 #res-panel 挂进 #ai-res-pane（不经动作栏；覆盖 B2）');

  // ===== 复原 =====
  console.log('\n===== 复原 =====');
  await ev("(function(){ settings.theme='" + orig.theme + "'; applyTheme('" + orig.theme + "');"
    + "settings.sidebarLevel=0; settings.sidebarCollapsed=false; applyCollapse();"
    + "settings.sideTab='docs'; applySideTab();"
    + "settings.bubbleOn=" + (orig.bubble !== false) + "; if(typeof applyBubble==='function') applyBubble(); return 1; })()");
  await sleep(400);
  const fin = await evj("return {theme: document.body.dataset.theme,"
    + " anyTab:['side-tab-search','side-tab-types','side-tab-recent','side-tab-ai'].filter(function(c){return document.body.classList.contains(c);}),"
    + " tabs: document.querySelectorAll('#activity-rail .rail-tab').length};");
  ok(fin.theme === orig.dataTheme, 'R1 主题已复原（dataset.theme 回到原解析值）', 'now=' + fin.theme + ' orig=' + orig.dataTheme);
  ok(fin.anyTab.length === 0, 'R2 无 side-tab-* 残留', JSON.stringify(fin));

  console.log('\n================ 汇总 ================');
  console.log('M12 走查探针：pass=' + pass + ' fail=' + fail + '（组合 ' + combo + '）');
  if (fails.length) console.log('失败项（前 20）：\n  - ' + fails.slice(0, 20).join('\n  - '));
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
