/* ============================================================================
 * _probe_v32_mm.js —— V3.2 REQ #12「脑图编辑（退出时合并写回）」真机行为探针
 *
 * 对**真实启动**的应用走 CDP 断言（零第三方依赖，Node 原生 WebSocket）。
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + CDP 端口 + 真 electron。
 *
 * ── 为什么门禁不够（_check_v32_mindmap_edit.js 覆盖不到的那一段）─────────────
 * 门禁能证明「纯逻辑核在 node 里行为正确」「源码长这样」。它证明不了：
 *   (a) markmap 真渲出来的 DOM 与自建行索引**真的能对上**（这两者是两个库的约定，纸面推不出来）；
 *   (b) 双击手势 → contenteditable → 提交，这条真人路径是通的；
 *   (c) 退出脑图真的把改动落到**磁盘文件**上，且除目标行外逐字未变；
 *   (d) 切文档时 A 的改动不会串写进 B（规格 §一 事实 8：本需求最大的隐性 bug 源）。
 *
 * ── 夹具（先算期望值再断言）──────────────────────────────────────────────
 * A.md（18 行，行号 0-based）：
 *   0  # 项目笔记       ← 星图根节点
 *   2  ## 代码
 *   4  ```  / 5 - 不是列表 / 6 ```   ← 围栏代码块：markmap 画成 <pre> 节点（不对应单行）
 *   8  ## 小节
 *   10 - 甲   ← 要改的行
 *   11 - 乙
 *   12 - [ ] 待办        ← 只读（复选框）
 *   14 段落一句。 / 16 尾部一行。  ← 段落不是节点，必须逐字不变
 *   ⇒ 行索引 6 条：0/2/8/10/11/12；DOM 节点 7 个（多出来的那个是 <pre>）
 *   ⇒ 过滤掉 pre 后 6 ↔ 6 → strict 绑定（门禁里 C 段同一套 fixture 逻辑）
 * B.md：`# B 文档 / - 丙 / - 丁`（只做「未被改动」的对照）
 *
 * ── 四条硬判据（规格 §4.2）───────────────────────────────────────────────
 *   ① 改文字 → 退出 → 读盘：目标行 inline 变、其余行**逐字未变**（含段落与代码块）
 *   ② 外部改动冲突 → 退出不写 + UI 有提示（MTIME_CHANGED 不覆盖别人的修改）
 *   ③ 切文档不串写：A 改完不退出直接点 B → A 写回、B 一字未动
 *   ④ 定位不到行就不写：<pre> 节点双击 → 拒编辑 + 提示；退出后文件未变
 *
 * 用法（由 _probe_v32_mm.sh 调，不单独跑）：
 *   node _probe_v32_mm.js --port 9448 --bootstrap-lib --lib-path DIR
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9448);
const BOOTSTRAP_LIB = process.argv.indexOf('--bootstrap-lib') >= 0;
const LIB_PATH = argOf('--lib-path') || '';

const A_REL = 'A-脑图编辑.md';
const B_REL = 'B-对照.md';
const A_LINES = [
  '# 项目笔记',            // 0
  '',                      // 1
  '## 代码',               // 2
  '',                      // 3
  '```',                   // 4
  '- 不是列表',            // 5
  '```',                   // 6
  '',                      // 7
  '## 小节',               // 8
  '',                      // 9
  '- 甲',                  // 10 ← 要改
  '- 乙',                  // 11
  '- [ ] 待办',            // 12 ← 只读
  '',                      // 13
  '段落一句。',            // 14
  '',                      // 15
  '尾部一行。',            // 16
  '',                      // 17
];
const A_RAW = A_LINES.join('\n');
const B_LINES = ['# B 文档', '', '- 丙', '- 丁', ''];
const B_RAW = B_LINES.join('\n');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
const J = (o) => JSON.stringify(o);
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}
const abs = (rel) => path.join(LIB_PATH, rel);
const readDisk = (rel) => fs.readFileSync(abs(rel), 'utf8');
const linesOf = (raw) => String(raw).split(/\r?\n/);

// 一次取全：脑图态 / 节点文本 / 提示条 / 绑定信息
const SNAP = "(function(){"
  + "try{"
  + "var svg=document.getElementById('mindmap-svg');"
  + "var layers=svg?[].slice.call(svg.querySelectorAll('.markmap-foreign')).map(function(fo){"
  + "var d=fo.firstElementChild&&fo.firstElementChild.firstElementChild;return d||null;}).filter(Boolean):[];"
  + "var hint=document.getElementById('mindmap-edit-hint');"
  + "var toast=document.getElementById('toast');"
  + "return JSON.stringify({"
  + "open:(typeof mindmapOpen!=='undefined')?!!mindmapOpen:false,"
  + "locked:(typeof mindmapDoc!=='undefined')?!!mindmapDoc:false,"
  + "bind:(typeof mmBindInfo!=='undefined')?mmBindInfo:{ok:null},"
  + "n:layers.length,"
  + "texts:layers.map(function(d){return (d.textContent||'').replace(/\\s+/g,' ').trim();}),"
  + "blocks:layers.map(function(d){return /^\\s*<(pre|table)\\b/i.test(d.innerHTML||'');}),"
  + "editable:layers.map(function(d){return d.getAttribute('contenteditable');}),"
  + "hint:hint?hint.textContent:'',"
  + "toast:toast?toast.textContent:''"
  + "});}catch(e){return JSON.stringify({err:String(e&&e.message||e)});}})()";

(async () => {
  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（CDP ' + PORT + ' 未就绪？）');
  console.log('[probe] page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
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
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（25s）：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  const snap = async () => JSON.parse(await ev(SNAP));
  async function waitSnap(pred, ms) {
    const t0 = Date.now();
    let s = null;
    while (Date.now() - t0 < (ms || 10000)) {
      try { s = await snap(); } catch (_) { s = null; }
      if (s && s.err === undefined && pred(s)) return s;
      await sleep(120);
    }
    return s;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(120);
    }
    return false;
  }

  await send('Runtime.enable', {});
  const ready = await poll("typeof openFile === 'function' && typeof openMindmap === 'function' && !!window.api && !!window.MindmapEdit", true, 30000);
  if (!ready) throw new Error('页面未就绪（renderer / mindmap-edit.js 未加载完）');
  ok(true, '前置：renderer + mindmap-edit.js 就绪（openFile / openMindmap / window.MindmapEdit）');

  // ---- 隔离库（首启无库 → 用 --bootstrap-lib 在 /d/tmp 自建）----
  async function ensureLib() {
    let libs = await ev('window.api.listLibraries()');
    let active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    if (active && active.exists) return active;
    if (!BOOTSTRAP_LIB || !LIB_PATH) return null;
    const boot = await ev('window.api.addLibrary({create:{parentPath:' + J(path.dirname(LIB_PATH))
      + ',name:' + J(path.basename(LIB_PATH)) + ",scene:'daily'}}).then(function(r){return JSON.stringify(r);}).catch(function(e){return JSON.stringify({ok:false,error:String(e&&e.message||e)});})");
    const B = JSON.parse(boot);
    if (!B || B.ok !== true) { console.log('  引导建库返回：', boot); return null; }
    await ev('(async function(){ await loadLibraries(); activeLibId=' + J(B.activeId)
      + '; currentRel=null; expanded.clear(); await refresh(); renderTree(); return 1; })()');
    await sleep(400);
    libs = await ev('window.api.listLibraries()');
    active = libs && (libs.libraries || []).find((l) => l.id === libs.activeId);
    return active && active.exists ? active : null;
  }
  const lib = await ensureLib();
  if (!lib) { ok(false, '隔离库不可用（--bootstrap-lib 没生效？）'); throw new Error('no lib'); }
  ok(!!lib && !!lib.id, '前置：隔离库就绪', J(lib.id));

  // ---- 写夹具（node 直接落盘，绕过 UI：这是「磁盘真值」的来源）----
  fs.mkdirSync(LIB_PATH, { recursive: true });
  fs.writeFileSync(abs(A_REL), A_RAW, 'utf8');
  fs.writeFileSync(abs(B_REL), B_RAW, 'utf8');
  await ev('(async function(){ await refresh(); return 1; })()');
  await sleep(300);
  ok(readDisk(A_REL) === A_RAW && readDisk(B_REL) === B_RAW, '夹具落盘（A 18 行 / B 5 行）');

  // ---- 切到预览档（#btn-mindmap 只在 !isWritable() 即 preview 档可见）----
  await ev("(async function(){ await setMode('preview'); return 1; })()");
  await sleep(200);
  ok((await ev('isWritable()')) === false, '前置：当前是预览档（脑图入口的可见条件 = !isWritable()）');

  const openA = async () => {
    await ev('(async function(){ await openFile(' + J(A_REL) + '); return 1; })()');
    await poll("String(currentRel||'').indexOf('A-') === 0", true, 8000);
  };
  const enterMm = async () => {
    await ev('(async function(){ await openMindmap(); return 1; })()');
    return (await waitSnap((s2) => s2.open === true && s2.n > 0, 15000)) || (await snap());
  };
  /**
   * 等绑定落定：markmap 的 setData 是 keyed join，内容变过的节点「旧 g 退出（带 250ms 过渡）+ 新 g 进入」，
   * 刚渲完那一瞬 DOM 里会短暂多出旧节点 → 渲染层会等过渡结束再绑一次（mmRebind 的 400ms 重试）。
   * 探针这里同样给足等待窗口，但最终断言仍然是「bind.ok === true 且 mode === 'strict'」。
   */
  const waitBind = async () => waitSnap((s) => s.bind && s.bind.ok === true, 5000);
  const exitMm = async () => {
    const r = await ev('(async function(){ await closeMindmap(); return 1; })()');
    await sleep(500);            // 等写盘 + 内存同步（renderCurrent 是异步的）
    return r;
  };
  /** 双击某个文本层并把它改成 newText（Enter 提交）。返回是否拿到 contenteditable */
  const dblEdit = async (want, newText) => {
    return ev("(function(){"
      + "var svg=document.getElementById('mindmap-svg');"
      + "var layers=[].slice.call(svg.querySelectorAll('.markmap-foreign')).map(function(fo){"
      + "var d=fo.firstElementChild&&fo.firstElementChild.firstElementChild;return d||null;}).filter(Boolean);"
      + "var d=layers.filter(function(x){return (x.textContent||'').replace(/\\s+/g,' ').trim()===" + J(want) + ";})[0];"
      + "if(!d)return JSON.stringify({found:false});"
      + "d.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,view:window}));"
      + "var ce=d.getAttribute('contenteditable');"
      + "if(ce){d.textContent=" + J(newText) + ";"
      + "d.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));}"
      + "return JSON.stringify({found:true,ce:ce,now:d.getAttribute('contenteditable')});})()");
  };

  // ==========================================================================
  console.log('\n===== ① 改文字 → 退出 → 读盘（其余行逐字未变）=====');
  // ==========================================================================
  await openA();
  let s = await enterMm();
  s = (await waitBind()) || s;
  ok(!!s && s.open === true && s.locked === true, '① 进入脑图：mindmapOpen + mindmapDoc 已锚定');
  ok(!!s && s.bind && s.bind.ok === true && s.bind.mode === 'strict',
    '① ★ 节点 ↔ 原文行 strict 绑定（7 个 DOM 节点，其中 1 个是 <pre> 块，过滤后 6 ↔ 6）',
    s && J({ mode: s.bind && s.bind.mode, n: s.n, texts: s.texts, detail: s.bind && s.bind.detail }));
  ok(!!s && s.blocks.filter(Boolean).length === 1,
    '① 围栏代码块被认成 1 个「跨多行块」节点（不参与绑定）', s && J(s.blocks));
  ok(!!s && /双击改文字/.test(s.hint), '① 提示条说明可编辑（可发现性）', s && s.hint.slice(0, 40));
  {
    const r = JSON.parse(await dblEdit('甲', '甲改'));
    ok(r && r.found === true && r.ce === 'plaintext-only' && r.now === null,
      '① ★ 双击节点 → contenteditable=plaintext-only → Enter 提交后属性被摘掉（纯文本编辑）', J(r));
  }
  s = await snap();
  ok(!!s && /有改动待写回/.test(s.hint), '① 提交后提示条显示「有改动待写回」（改动先进内存，不立刻写盘）', s && s.hint.slice(-18));
  await exitMm();
  {
    const disk = linesOf(readDisk(A_REL));
    const want = A_LINES.slice();
    want[10] = '- 甲改';
    ok(disk[10] === '- 甲改', '① ★ 读盘：第 10 行 inline 已变成「甲改」', J(disk[10]));
    const diff = [];
    for (let i = 0; i < Math.max(disk.length, want.length); i++) {
      if (disk[i] !== want[i]) diff.push(i + ':' + J(disk[i]) + '≠' + J(want[i]));
    }
    ok(diff.length === 0 && disk.length === want.length,
      '① ★★ 除第 10 行外逐字未变（整篇 == 期望文件：段落 / 代码块 / 复选框 / 空行一个没动）',
      diff.join(' ') || 'all equal, n=' + disk.length);
  }

  // ==========================================================================
  console.log('\n===== ② 外部改动冲突 → 不写 + 提示 =====');
  // ==========================================================================
  await openA();
  s = await enterMm();
  s = (await waitBind()) || s;
  ok(!!s && s.bind && s.bind.ok === true, '② 重新进脑图（基线重新锚定到当前磁盘内容）');
  {
    const r = JSON.parse(await dblEdit('乙', '乙改'));
    ok(r && r.found === true && r.ce === 'plaintext-only', '② 双击「乙」进入编辑并提交', J(r));
  }
  // 外部进程改同一文件（追加一行 → mtime 必变；sleep 保证跨毫秒）
  await sleep(30);
  const beforeExt = readDisk(A_REL);
  fs.appendFileSync(abs(A_REL), '外部追加一行。\n', 'utf8');
  const afterExt = readDisk(A_REL);
  ok(afterExt !== beforeExt && afterExt.indexOf('外部追加一行') >= 0, '② 外部改动已落盘（内容 + mtime 都变了）');
  await exitMm();   // 我们主动退出 → flush → 文件已被外部改过 → MTIME_CHANGED（一个字节都不写）
  // ★ 立刻抓 toast 文本再等外部变更链路收敛：toast 是同一个容器，随后 fs.watch 弹出的
  //   「检测到外部修改，已刷新」会把我们那条 MTIME_CHANGED 提示**盖掉**（本轮实测：两条串在同一个
  //   textContent 里，`/已被外部修改/` 有时匹配不上）→ 断言必须抓「退出那一刻」的快照。
  const toastAfterExit = (await snap()).toast;
  // ★ 再等应用自己发现外部改动（fs.watch → onExternalChange → renderCurrent → closeMindmap）落定：
  //   这条链路会把脑图收起来并重渲正文。不等它 settle，下一步刚进脑图就会被它顺手关掉
  //   （本轮实测踩到：③ 里 openMindmap 明明成功，5 秒后却是 open=false + 旧节点树，被误判成「绑定失败」）。
  //   超时不算失败 —— 只是让状态收敛，真正的判据是下面的读盘断言。
  await poll("!!((document.getElementById('toast')||{}).textContent||'').match(/检测到外部修改/)", true, 6000);
  await sleep(500);
  {
    const disk = readDisk(A_REL);
    ok(disk === afterExt, '② ★★ MTIME_CHANGED → 一个字节都没写（外部版本原样保留）',
      disk === afterExt ? 'identical' : 'diff@' + linesOf(disk).findIndex((l, i) => l !== linesOf(afterExt)[i]));
    ok(disk.indexOf('乙改') < 0, '② ★ 我们的改动没有混进文件（没有「部分写」）');
    ok(/已被外部修改/.test(toastAfterExit), '② ★ UI 有提示「文档已被外部修改」', toastAfterExit.slice(-30));
  }

  // ==========================================================================
  console.log('\n===== ③ 切文档不串写（A 写回 / B 一字未动）=====');
  // ==========================================================================
  const bBefore = readDisk(B_REL);
  await openA();
  s = await enterMm();
  s = (await waitBind()) || s;
  ok(!!s && s.bind && s.bind.ok === true, '③ 再进 A 的脑图（外部追加那行是段落，不影响索引 6 条）',
    s && J({ bind: s.bind, n: s.n, open: s.open, texts: s.texts }));
  {
    const r = JSON.parse(await dblEdit('甲改', '甲再改'));
    ok(r && r.found === true && r.ce === 'plaintext-only', '③ 双击「甲改」改成「甲再改」（不退出）', J(r));
  }
  // ★ 关键：不退出脑图，直接切到 B —— openFile 会先改 currentRel 再 renderCurrent → closeMindmap，
  //   所以「退出时写回」这条路径读 currentRel 就会把 A 的改动写进 B（规格 §一 事实 8，本需求最大隐性 bug 源）
  await ev('(async function(){ await openFile(' + J(B_REL) + '); return 1; })()');
  await poll('String(currentRel||"") === ' + J(B_REL), true, 8000);
  await sleep(700);
  {
    const aDisk = readDisk(A_REL);
    const bDisk = readDisk(B_REL);
    ok(aDisk.indexOf('- 甲再改') >= 0, '③ ★★ A 的改动被写回（用的仍是进门锚定的 mindmapDoc.rel）',
      J(linesOf(aDisk)[10]));
    ok(bDisk === bBefore, '③ ★★ B 一字未动（切文档串写 = 最危险的隐性 bug，这条直接钉它）');
    ok((await ev('String(currentRel||"")')) === B_REL, '③ 当前文档已切到 B');
  }

  // ==========================================================================
  console.log('\n===== ④ 定位不到行就不写（<pre> 块节点）=====');
  // ==========================================================================
  await openA();
  const aBefore4 = readDisk(A_REL);
  s = await enterMm();
  s = (await waitBind()) || s;
  ok(!!s && s.blocks.filter(Boolean).length === 1, '④ 脑图里有一个 <pre> 块节点（对应围栏代码块，跨 3 行）');
  {
    const r = JSON.parse(await ev('(function(){'
      + "var svg=document.getElementById('mindmap-svg');"
      + "var layers=[].slice.call(svg.querySelectorAll('.markmap-foreign')).map(function(fo){"
      + "var d=fo.firstElementChild&&fo.firstElementChild.firstElementChild;return d||null;}).filter(Boolean);"
      + "var d=layers.filter(function(x){return /^\\s*<(pre|table)\\b/i.test(x.innerHTML||'');})[0];"
      + "if(!d)return JSON.stringify({found:false});"
      + "d.dispatchEvent(new MouseEvent('dblclick',{bubbles:true,cancelable:true,view:window}));"
      + "return JSON.stringify({found:true,ce:d.getAttribute('contenteditable')});})()"));
    ok(r && r.found === true && r.ce === null, '④ ★ 双击 <pre> 块节点 → 不进编辑态（不给他改多行块的机会）', J(r));
  }
  s = await snap();
  ok(!!s && /无法定位到原文行/.test(s.toast),
    '④ ★ 明确提示「该节点无法定位到原文行」（铁律②：不猜、不模糊匹配）', s && s.toast.slice(-24));
  await exitMm();
  ok(readDisk(A_REL) === aBefore4, '④ ★★ 退出后文件一字未变（没编辑 → 连写盘都不会发生）');

  // ==========================================================================
  console.log('\n----------------------------------------');
  if (fail) {
    console.log('FAIL ' + fail + ' / pass ' + pass);
    console.log('失败项：\n  - ' + fails.join('\n  - '));
    process.exit(1);
  }
  console.log('PASS ' + pass + ' 项真机断言全绿（四条硬判据：写回 / 冲突 / 切文档 / 拒写）');
  process.exit(0);
})().catch((e) => {
  console.log('\n✗ 探针异常：' + ((e && e.stack) || e));
  process.exit(1);
});
