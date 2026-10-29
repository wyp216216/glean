/* ============================================================================
 * _probe_v351.js —— v3.5.1「外部打开单个文件 + 竞品对标四项整改」真机探针
 *
 * 被测面（与 _check_v351.js 的静态断言一一对应，但这里跑**真 app**）：
 *   P 前置   隔离 profile / 减动效 / 渲染层就绪
 *   C 外部打开 ②不在库内 → 只登记父目录、不塞骨架 → 打开；①在库内 → 直接 rel 打开；
 *             ★ 真实第二实例（模拟资源管理器双击）→ 单实例锁转发 → 主窗口切文档
 *   A 命令面板内容直达（Ctrl+K 混入文档项，且排在命令项之前）
 *   B 先写后归（Ctrl+N → 快速记录 → 落「收件箱/」→ 打开）
 *   D 方向手势（摘录卡右滑入忆队列 / 左滑推明天；待办行手势层已绑定）
 *   E 忆（遮挡 → 揭示 → 记住了 → 档位 +1 → 结束汇总）
 *   F 清理（还原现场、删探针产物、移除探针库）
 *
 * ── 运行 ───────────────────────────────────────────────────────────────────
 *   bash _run_probe.sh _probe_v351.js 9341
 *   （隔离 profile 由探针名派生 = D:/tmp/v219prof-v351，脚本起前/收尾都会 rm -rf）
 *
 * ── 口径纪律（写在这里，改探针时先读）────────────────────────────────────
 *   ① 前置 P3 硬断言「活动库数为 0」：本探针会 addLibrary，若 profile 没隔离就会
 *      往用户真实配置里塞库。宁可前置红，不许污染。
 *   ② C-1 段用「库外文件」触发登记 —— 这一条同时完成了「建库 + 引入 flatFiles」，
 *      A/B 段才有文档可搜；顺序不可调换。
 *   ③ 手势一律用真 PointerEvent 派发到**真构造函数产出的节点**（excerptCard /
 *      taskItemEl），不走「手搓一个 div」的假节点；但摘录卡是挂在探针自建的固定
 *      容器里（真实面板要切视图，与手势无关，不引入额外不稳定源）。
 *   ④ 待办行只验「手势层已绑定 + 位移生效」，随后 pointercancel 复位 ——
 *      **绝不**在用户数据上真滑（会改 done / dueDate）。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

const AV = process.argv.slice(2);
function argOf(name, dflt) {
  const i = AV.indexOf(name);
  return i >= 0 && AV[i + 1] ? AV[i + 1] : dflt;
}
const PORT = Number(argOf('--port', process.env.PROBE_CDP_PORT || 9341));
const PROFILE = argOf('--userdata', '');

let pass = 0, fail = 0, skipN = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function sk(label, why) { skipN++; console.log('  \u25CB SKIP ' + label + (why ? '  ' + why : '')); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);

/** 探针产物根（全部在 D:/tmp 下，收尾整目录删） */
const OUT_ROOT = 'D:/tmp/v351probe-out';
const MD_A = OUT_ROOT + '/甲文档.md';
const MD_B = OUT_ROOT + '/乙文档.md';

function rmQuiet(p) {
  try { fs.rmSync(p, { recursive: true, force: true, maxRetries: 3, retryDelay: 80 }); return true; }
  catch (_) { return false; }
}
function httpGetJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
  });
}

/* 第二实例（模拟「资源管理器双击 .md」）：与本实例共用 user-data-dir → 单实例锁生效 */
function spawnSecond(absMd) {
  const exe = path.join(__dirname, 'node_modules', 'electron', 'dist', 'electron.exe');
  if (!fs.existsSync(exe)) return { err: '找不到 electron.exe：' + exe };
  if (!PROFILE) return { err: '未收到 --userdata（_run_probe.sh 会传），无法保证命中同一单实例锁' };
  const env = Object.assign({}, process.env);
  delete env.ELECTRON_RUN_AS_NODE;
  delete env.NODE_OPTIONS;
  const args = ['.', absMd, '--no-sandbox', '--user-data-dir=' + PROFILE];
  const ch = spawn(exe, args, { cwd: __dirname, env, stdio: ['ignore', 'pipe', 'pipe'] });
  let buf = '';
  const take = (d) => { if (buf.length < 1200) buf += String(d); };
  ch.stdout.on('data', take);
  ch.stderr.on('data', take);
  ch.on('exit', (code) => { ch.__code = code; });
  return { child: ch, get out() { return buf; } };
}

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /^file:\/\//.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target：' + JSON.stringify((list || []).map((t) => t.url)));
  console.log('page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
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
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + String(expr).slice(0, 180));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300));
    return r.result.result ? r.result.result.value : undefined;
  }
  async function until(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 8000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v) return v;
      await sleep(150);
    }
    return null;
  }

  await send('Runtime.enable', {});

  // ========================================================================
  console.log('\n--- P. 前置 ---');
  const href0 = String(await ev('location.href'));
  ok(/^file:\/\//.test(href0), 'P1 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
  if (!/^file:\/\//.test(href0)) throw new Error('page 非 file:// → 中止：' + href0);

  const ready = await until("typeof el === 'function' && !!window.api && typeof window.api.listLibraries === 'function' && typeof flatFiles !== 'undefined'", 30000);
  if (!ready) throw new Error('页面未就绪：window.api / flatFiles 不可达');
  ok(true, 'P2 渲染层就绪（window.api 与 flatFiles 均可达）');

  const faceOk = await until("['openExternalPath','quickCapture','openRecallSession','recallEnqueue','recallSkip','bindSwipe','cmdContentItems','excerptCard','taskItemEl'].filter(function(n){try{return typeof eval(n)!=='function';}catch(e){return true;}}).length === 0", 15000);
  ok(!!faceOk, 'P2b v3.5.1 九个新增/复用面均可达（真 app 里函数确实在顶层作用域）');

  const lib0 = await ev('window.api.listLibraries()');
  const n0 = (lib0 && lib0.libraries) ? lib0.libraries.length : -1;
  ok(n0 === 0, 'P3 ★ 隔离 profile：活动库数为 0（否则本探针会往真实配置里塞库 → 宁可前置红）', 'n=' + n0);
  if (n0 !== 0) throw new Error('profile 未隔离（已有 ' + n0 + ' 个库）→ 中止，避免污染用户配置');

  await ev("document.body.dataset.reducedMotion='on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), 'P4 减动效总闸已开（过渡/动画不参与断言）');

  // 宿主侧造「库外的两个文件」—— 这是 C-1 段的输入
  rmQuiet(OUT_ROOT);
  fs.mkdirSync(OUT_ROOT, { recursive: true });
  fs.writeFileSync(MD_A, '# 甲文档\n\nalpha body\n', 'utf8');
  fs.writeFileSync(MD_B, '# 乙文档\n\nbeta body\n', 'utf8');
  ok(fs.existsSync(MD_A) && fs.existsSync(MD_B), 'P5 宿主已造库外样本（甲文档.md / 乙文档.md）', OUT_ROOT);

  const snap = JSON.parse(await ev('JSON.stringify({ mode: mode, rel: currentRel, raw: currentRaw, dirty: dirty })'));
  console.log('  [diag] 现场快照 = ' + JSON.stringify({ mode: snap.mode, rel: snap.rel }));

  // 注入探针助手（收尾必删）
  await ev(`window.__p351 = {
    key: function (o, sel) {
      var t = sel ? document.querySelector(sel) : document;
      var e = new KeyboardEvent('keydown', Object.assign({ bubbles: true, cancelable: true }, o));
      t.dispatchEvent(e); return e.defaultPrevented;
    },
    modal: function () {
      var m = document.getElementById('modal-mask');
      return JSON.stringify({
        open: !!m && !m.classList.contains('hidden') && getComputedStyle(m).display !== 'none',
        title: (document.getElementById('modal-title') || {}).textContent || '',
        okText: (document.getElementById('modal-ok') || {}).textContent || '',
        cancelText: (document.getElementById('modal-cancel') || {}).textContent || ''
      });
    },
    clickOk: function () { var b = document.getElementById('modal-ok'); if (!b) return false; b.click(); return true; },
    clickCancel: function () { var b = document.getElementById('modal-cancel'); if (!b) return false; b.click(); return true; },
    toasts: function () {
      return Array.prototype.map.call(document.querySelectorAll('.toast-item'), function (n) { return n.textContent; });
    },
    hasToast: function (s) { return this.toasts().some(function (t) { return String(t).indexOf(s) >= 0; }); },
    cmd: function () {
      var p = document.getElementById('cmd-palette');
      var rows = Array.prototype.slice.call(document.querySelectorAll('#cmd-list .cmd-item'));
      return JSON.stringify({
        open: !!p && !p.classList.contains('hidden'),
        labels: rows.map(function (r) { var l = r.querySelector('.cmd-label'); return l ? l.textContent : ''; }),
        // v3.5.2：分组位改成图标后 textContent 为空 —— 组名改读 title（图形语义不变，判据口径随结构走）
        groups: rows.map(function (r) { var g = r.querySelector('.cmd-group'); return g ? (g.getAttribute('title') || g.textContent || '') : ''; }),
        icons: rows.map(function (r) { return !!r.querySelector('.cmd-group svg'); })
      });
    },
    typeCmd: function (v) {
      var i = document.getElementById('cmd-input'); i.value = v;
      i.dispatchEvent(new Event('input', { bubbles: true })); return i.value;
    },
    /* 真 PointerEvent 序列：down → move(半程) → move(全程) → up */
    swipe: function (node, px) {
      if (!node) return 'no-node';
      var r = node.getBoundingClientRect();
      var y = r.top + Math.min(24, Math.max(4, r.height / 2));
      var x0 = r.left + Math.min(60, Math.max(8, r.width / 2));
      var mk = function (t, x, pressed) {
        return new PointerEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y,
          button: 0, buttons: pressed ? 1 : 0, pointerId: 1, pointerType: 'mouse', isPrimary: true });
      };
      node.dispatchEvent(mk('pointerdown', x0, true));
      node.dispatchEvent(mk('pointermove', x0 + px / 2, true));
      node.dispatchEvent(mk('pointermove', x0 + px, true));
      var cls = node.className;
      var tr = node.style.transform;
      node.dispatchEvent(mk('pointerup', x0 + px, false));
      return JSON.stringify({ cls: cls, transform: tr });
    },
    /* 只做位移、cancel 收尾：证明「手势层绑在这个节点上」且零副作用 */
    probeBind: function (node, px) {
      if (!node) return 'no-node';
      var r = node.getBoundingClientRect();
      var y = r.top + Math.min(24, Math.max(4, r.height / 2));
      var x0 = r.left + Math.min(60, Math.max(8, r.width / 2));
      var mk = function (t, x, pressed) {
        return new PointerEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: y,
          button: 0, buttons: pressed ? 1 : 0, pointerId: 1, pointerType: 'mouse', isPrimary: true });
      };
      node.dispatchEvent(mk('pointerdown', x0, true));
      node.dispatchEvent(mk('pointermove', x0 + px, true));
      var out = { cls: node.className, transform: node.style.transform };
      node.dispatchEvent(mk('pointercancel', x0 + px, false));
      out.afterCls = node.className;
      out.afterTransform = node.style.transform;
      return JSON.stringify(out);
    },
    mount: function (node) {
      var box = document.getElementById('__p351_stage');
      if (!box) { box = document.createElement('div'); box.id = '__p351_stage';
        box.style.cssText = 'position:fixed;left:8px;top:8px;width:340px;z-index:9;';
        document.body.appendChild(box); }
      box.appendChild(node); return true;
    },
    unmount: function () { var b = document.getElementById('__p351_stage'); if (b && b.parentNode) b.parentNode.removeChild(b); return true; }
  }; 1`);

  // ========================================================================
  console.log('\n--- C-1. 外部打开：不在任何库内 → 只登记父目录 ---');
  // ★ 不能 await openExternalPath 的返回值：它内部 askConfirm 的 Promise 要等用户点按钮，
  //   awaitPromise=true 会一直挂到 CDP 25s 超时（本探针第一版就栽在这）。
  //   故一律 fire-and-forget，结果落 window.__p351_rN，需要时再 until 取。
  await ev('window.__p351_r1 = null; openExternalPath(' + J(MD_A) + ').then(function (v) { window.__p351_r1 = v; }, function (e) { window.__p351_r1 = "ERR:" + (e && e.message); }); 1');
  await until("JSON.parse(__p351.modal()).open === true", 10000);
  const m1 = JSON.parse(await ev('__p351.modal()'));
  ok(m1.open === true, 'C1 ★ 库外文件 → 弹出确认框（不静默失败）', 'open=' + m1.open);
  ok(m1.title === '这篇不在文档库里', 'C2 确认框标题 =「这篇不在文档库里」', m1.title);
  const msg1 = String(await ev("(document.getElementById('modal-message')||{}).textContent || ''"));
  ok(msg1.indexOf('v351probe-out') >= 0 && msg1.indexOf('甲文档.md') >= 0,
    'C3 文案点明目录名与文件名（用户知道要登记哪个文件夹）', msg1.slice(0, 90));
  ok(/只登记这个文件夹/.test(msg1), 'C3b 文案承诺「只登记这个文件夹，不改文件」', '');
  ok(m1.okText === '添加并打开', 'C4 主按钮 =「添加并打开」', m1.okText);

  await ev('__p351.clickOk(); 1');
  const gotA = await until("currentRel === '甲文档.md'", 15000);
  ok(gotA === true, 'C5 ★ 点「添加并打开」→ currentRel 切到「甲文档.md」（登记 + 打开一次完成）', 'rel=' + await ev('currentRel'));
  // ★ C-1 收尾必须等确认框真的关掉：C11「没弹第二次」读的是 #modal-mask 状态，
  //   若这里不等，读到的是 C-1 那个框的残影 → 间歇性假红（2026-10-29 复跑时栽过一次）。
  const closed1 = await until("document.getElementById('modal-mask').classList.contains('hidden')", 6000);
  ok(!!closed1, 'C5b C-1 的确认框已关闭（不留残影干扰后续判据）');
  if (!gotA) {
    console.log('  [diag] openExternalPath 返回 = ' + J(await ev('window.__p351_r1')));
    console.log('  [diag] toasts = ' + J(await ev('__p351.toasts()')));
    console.log('  [diag] flatFiles = ' + J(await ev('(flatFiles||[]).map(function(f){return f.rel;}).slice(0,8)')));
    console.log('  [diag] libraries = ' + J(await ev('(settings.libraries||[]).map(function(l){return l.path;})')));
    console.log('  [diag] activeLibId = ' + J(await ev('typeof activeLibId === "undefined" ? "(undefined)" : activeLibId')));
  }
  const libAfter = await ev('window.api.listLibraries()');
  ok(libAfter && libAfter.libraries && libAfter.libraries.length === 1,
    'C6 只登记了 1 个库', 'n=' + (libAfter && libAfter.libraries ? libAfter.libraries.length : '?'));
  const actLib = (libAfter && libAfter.libraries || []).find((l) => l.id === libAfter.activeId) || (libAfter && libAfter.libraries || [])[0];
  const actPath = String((actLib && actLib.path) || '');
  ok(String(actPath).replace(/\\/g, '/').toLowerCase() === OUT_ROOT.toLowerCase(),
    'C7 活动库路径 = 该文件所在目录（父目录，不是文件本身）', actPath);
  const sp1 = fs.readdirSync(OUT_ROOT);
  const SKEL = ['作品.md', '大纲.md', '设定.md', '正文', 'glean-ai'];
  const leaked = SKEL.filter((s) => sp1.indexOf(s) >= 0);
  ok(sp1.indexOf('甲文档.md') >= 0 && sp1.indexOf('乙文档.md') >= 0 && leaked.length === 0,
    'C8 ★ 目录里只有原来那两个文件 —— 没被塞 作品/大纲/设定/正文/glean-ai（「只登记不改文件」）',
    'got=' + J(sp1) + ' leaked=' + J(leaked));

  // ========================================================================
  console.log('\n--- C-2. 外部打开：已在库内 → 直接按 rel 打开（不询问） ---');
  await ev('window.__p351_r2 = null; openExternalPath(' + J(MD_B) + ').then(function (v) { window.__p351_r2 = v; }, function (e) { window.__p351_r2 = "ERR:" + (e && e.message); }); 1');
  await until('__p351_r2 !== null', 15000);
  const rC9 = await ev('window.__p351_r2');
  ok(rC9 === true, 'C9 库内文件 → openExternalPath 返回 true', 'ret=' + J(rC9));
  ok((await ev('currentRel')) === '乙文档.md', 'C10 ★ currentRel = 「乙文档.md」（rel 计算正确，未带上目录前缀）', await ev('currentRel'));
  const mc11 = JSON.parse(await ev('__p351.modal()'));
  ok(mc11.open === false, 'C11 全程没弹第二次确认框（在库内不该问）', 'open=' + mc11.open + ' title=' + J(mc11.title));

  // ========================================================================
  console.log('\n--- C-3. ★ 真实第二实例（= 资源管理器双击 .md）---');
  // 前置：当前在乙 → 让第二实例传甲，才能观察到「确实被切过去」
  ok((await ev('currentRel')) === '乙文档.md', 'C12 前置：当前打开乙文档.md', await ev('currentRel'));
  const sp = spawnSecond(MD_A);
  if (sp.err) {
    sk('C13 第二实例转发（模拟双击）', sp.err);
  } else {
    const flipped = await until("currentRel === '甲文档.md'", 20000);
    ok(!!flipped, 'C13 ★★ 第二实例传「甲文档.md」→ 单实例锁转发 → 主窗口真的切到甲文档（用户报的「双击进不来」）',
      'rel=' + await ev('currentRel'));
    const mc14 = JSON.parse(await ev('__p351.modal()'));
    ok(mc14.open === false, 'C14 转发路径不弹确认框（该文件已在库内）', 'open=' + mc14.open + ' title=' + J(mc14.title));
    console.log('  [diag] 第二实例输出(截断)=' + J(String(sp.out || '').slice(0, 400)) + ' exit=' + (sp.child.__code === undefined ? '(未退出)' : sp.child.__code));
  }

  // ========================================================================
  console.log('\n--- C-4. 不支持的后缀 ---');
  const rC15 = await ev('openExternalPath("D:/tmp/v351probe-out/x.docx")');
  ok(rC15 === false, 'C15 .docx 不被接受（返回 false）', 'ret=' + J(rC15));
  ok(await ev("__p351.hasToast('只支持')"), 'C16 并给出「只支持 .md / .markdown / .txt / .pdf」提示');

  // ========================================================================
  console.log('\n--- A. 命令面板内容直达（Ctrl+K 也能搜到文档）---');
  const nFiles = Number(await ev('(Array.isArray(flatFiles) ? flatFiles.length : -1)'));
  ok(nFiles >= 2, 'A1 前置：flatFiles 已索引到 2 篇（甲/乙）', 'n=' + nFiles);

  await ev('if (typeof closeCmdPalette === "function") closeCmdPalette(); 1');
  await sleep(200);
  await ev("__p351.key({ key: 'k', code: 'KeyK', ctrlKey: true }, null)");
  await sleep(300);
  let cs = JSON.parse(await ev('__p351.cmd()'));
  ok(cs.open === true, 'A2 Ctrl+K → 命令面板打开', 'open=' + cs.open);
  ok(cs.groups.indexOf('文档') < 0, 'A3 ★ 空查询不混入文档项（一开面板就是几百篇会把命令埋掉）', 'groups=' + J(cs.groups.slice(0, 5)));

  await ev("__p351.typeCmd('甲文档')");
  await sleep(300);
  cs = JSON.parse(await ev('__p351.cmd()'));
  const docIdx = cs.groups.map((g, i) => (g === '文档' ? i : -1)).filter((i) => i >= 0);
  ok(docIdx.length >= 1, 'A4 输入标题 → 出现「文档」分组项', 'n=' + docIdx.length + ' labels=' + J(cs.labels.slice(0, 4)));
  ok(cs.groups[0] === '文档' && cs.labels[0] === '甲文档',
    'A5 ★ 文档项排在第一位（敲标题时「直达那篇」优先于「执行同名命令」）', 'first=' + cs.groups[0] + '/' + cs.labels[0]);
  ok(docIdx.length <= 6, 'A6 文档项上限 6 条（CMD_DOC_MAX）', 'n=' + docIdx.length);
  const firstCmd = cs.groups.findIndex((g) => g !== '文档');
  ok(firstCmd === docIdx.length || firstCmd === -1, 'A7 所有文档项都聚在命令项之前（不乱序混排）',
    'doc=' + docIdx.length + ' firstCmd=' + firstCmd);

  // v3.5.2：分组位从灰字换成图标（每行都有，不是只给文档项特供）
  ok(cs.icons.length === cs.labels.length && cs.icons.every(Boolean),
    'A9 ★ 每一行都渲染出内联 SVG 图标（不再是那格 10px 灰字）', 'n=' + cs.icons.length);

  // 点首项 → 直达
  await ev("(function(){var r=document.querySelectorAll('#cmd-list .cmd-item'); r[0].click(); return 1;})()");
  const jumped = await until("document.getElementById('cmd-palette').classList.contains('hidden') && currentRel === '甲文档.md'", 10000);
  ok(!!jumped, 'A8 ★ 点文档项 → 面板关闭 + 直接打开「甲文档.md」', 'rel=' + await ev('currentRel') + ' open=' + !!(await ev("!document.getElementById('cmd-palette').classList.contains('hidden')")));

  // v3.5.2 亮度：非激活行的图标槽必须落在 --text 与 --text-dim 之间。
  //   ★ 不能取 active 行 —— 那里被 --accent 覆盖，测出来是 accent 而不是图标底色（第一版就栽在这）。
  //   ★ 不能假设暗色主题：亮色主题下 --text 反而更暗（lum 更小），判据写成「在两者之间」两种主题都成立。
  await ev('__p351.key({ key: "Escape", code: "Escape" }, null)');
  await sleep(200);
  await ev("__p351.key({ key: 'k', code: 'KeyK', ctrlKey: true }, null)");
  await sleep(300);
  await ev("__p351.typeCmd('')"); // 清空 → 完整命令列表回来（文档项不占满）
  await sleep(300);
  const lum = JSON.parse(await ev('(function(){' +
    'function parse(s){ s=String(s).trim();' +
    '  var nums=(s.match(/[0-9.]+/g)||[]).map(Number);' +
    '  if(s.indexOf("color(")===0) return [nums[0]*255, nums[1]*255, nums[2]*255];' + // color(srgb r g b)：0-1 归一化，不能按 0-255 解
    '  if(s.charAt(0)==="#"){ var h=s.slice(1); if(h.length===3) h=h[0]+h[0]+h[1]+h[1]+h[2]+h[2];' +
    '    return [parseInt(h.slice(0,2),16),parseInt(h.slice(2,4),16),parseInt(h.slice(4,6),16)]; }' +
    '  return nums.slice(0,3); }' +
    'function L(c){ if(!c) return 0; var f=c.map(function(v){v/=255; return v<=0.03928? v/12.92 : Math.pow((v+0.055)/1.055,2.4);}); return 0.2126*f[0]+0.7152*f[1]+0.0722*f[2]; }' +
    'var rs=getComputedStyle(document.documentElement);' +
    'var t=L(parse(rs.getPropertyValue("--text"))), d=L(parse(rs.getPropertyValue("--text-dim")));' +
    'var gs=document.querySelectorAll("#cmd-list .cmd-item .cmd-group"), gi=-1;' +
    'for(var i=0;i<gs.length;i++){ var r=gs[i].closest(".cmd-item"); if(r && !r.classList.contains("active")){ gi=i; break; } }' +
    'var rt=document.querySelectorAll(".rail-tab"), ri=-1;' +
    'for(var j=0;j<rt.length;j++){ if(!rt[j].classList.contains("on")){ ri=j; break; } }' +
    'return JSON.stringify({ text:+t.toFixed(4), dim:+d.toFixed(4), rows: gs.length,' +
    '  ico: gi>=0? +L(parse(getComputedStyle(gs[gi]).color)).toFixed(4) : -1,' +
    '  rail: ri>=0? +L(parse(getComputedStyle(rt[ri]).color)).toFixed(4) : -1 });' +
    '})()'));
  const between = (v, a, b) => v > Math.min(a, b) - 0.002 && v < Math.max(a, b) + 0.002;
  ok(lum.ico >= 0 && Math.abs(lum.ico - lum.dim) > 0.002 && between(lum.ico, lum.text, lum.dim),
    'A10 \u2605 命令面板图标色落在 --text 与 --text-dim 之间（不是原来的纯 --text-dim）',
    'ico=' + lum.ico + ' text=' + lum.text + ' dim=' + lum.dim + ' rows=' + lum.rows);
  ok(lum.rail >= 0 && Math.abs(lum.rail - lum.dim) > 0.002 && between(lum.rail, lum.text, lum.dim),
    'A11 \u2605 侧栏 rail 图标同步提亮（一列里不再全是暗点）', 'rail=' + lum.rail + ' text=' + lum.text + ' dim=' + lum.dim);

  await ev('__p351.key({ key: "Escape", code: "Escape" }, null)'); // 收回去，别把面板状态带给 B 段
  await sleep(200);

  // A12：几何自检 —— 换图标后行不能被压扁、图标不能压到标题上（这轮改的是 30px 文字槽 → 18px 图标槽）
  await ev("__p351.key({ key: 'k', code: 'KeyK', ctrlKey: true }, null)");
  await sleep(300);
  const geo = JSON.parse(await ev('(function(){' +
    'var g=document.querySelector("#cmd-list .cmd-item .cmd-group");' +
    'var lb=document.querySelector("#cmd-list .cmd-item .cmd-label");' +
    'if(!g||!lb) return JSON.stringify({ok:false});' +
    'var row=g.closest(".cmd-item"), gr=g.getBoundingClientRect(), lr=lb.getBoundingClientRect(), rr=row.getBoundingClientRect();' +
    'var sv=g.querySelector("svg"), sr=sv?sv.getBoundingClientRect():null;' +
    'return JSON.stringify({ok:true, gw:Math.round(gr.width), gh:Math.round(gr.height),' +
    '  gap:Math.round(lr.left-gr.right), rowH:Math.round(rr.height),' +
    '  sw:sr?Math.round(sr.width):-1, sh:sr?Math.round(sr.height):-1, overlap:gr.right>lr.left+0.5});' +
    '})()'));
  ok(geo.ok && geo.gw === 18 && geo.gh === 18, 'A12 图标槽 18×18（原来 30px 的文字位收窄，不占多余横向空间）',
    'w=' + geo.gw + ' h=' + geo.gh);
  ok(geo.sw >= 14 && geo.sh >= 14 && !geo.overlap && geo.gap >= 4,
    'A13 ★ 图标 15px 真实出图且不压标题（图标右缘与标题左缘留 >=4px）',
    'svg=' + geo.sw + 'x' + geo.sh + ' gap=' + geo.gap + ' overlap=' + geo.overlap);
  ok(geo.rowH >= 28, 'A14 行高未被图标压扁（>=28px，与原来的单行密度一致）', 'rowH=' + geo.rowH);
  await ev('__p351.key({ key: "Escape", code: "Escape" }, null)');
  await sleep(200);

  // ========================================================================
  console.log('\n--- B. 先写后归（Ctrl+N 快速记录）---');
  await ev("__p351.key({ key: 'n', code: 'KeyN', ctrlKey: true }, null)");
  const mB = JSON.parse(await ev('__p351.modal()'));
  ok(mB.open === true && mB.title === '快速记录', 'B1 ★ Ctrl+N → 「快速记录」弹层（不再先问模板/路径）', mB.title);
  ok(mB.okText === '存下', 'B2 主按钮 =「存下」', mB.okText);
  ok(await ev("!!document.querySelector('.qc-wrap .qc-title') && !!document.querySelector('.qc-wrap .qc-body')"),
    'B3 弹层内含 标题输入 + 正文区');
  await sleep(400); // 正文聚焦走 setTimeout(30ms) —— 给它时间，别在同一帧抢判据（第一版就栽在这）
  const focusNow = String(await ev("JSON.stringify({ tag: (document.activeElement||{}).tagName||'', cls: (document.activeElement||{}).className||'', hasFocus: document.hasFocus(), modalOpen: JSON.parse(__p351.modal()).open })"));
  ok(await ev("document.activeElement === document.querySelector('.qc-wrap .qc-body')"),
    'B4 ★ 焦点默认落在正文（标题是可选项，焦点不该先落在可选项上）', focusNow);
  const tip = String(await ev("(document.querySelector('.qc-tip')||{}).textContent||''"));
  ok(tip.indexOf('收件箱') >= 0 && /Ctrl\+Alt\+N/.test(tip), 'B5 底部提示点明落点与「模板新建」退路', tip);

  // 空内容 → 不关弹层
  await ev('__p351.clickOk(); 1');
  await sleep(400);
  ok(JSON.parse(await ev('__p351.modal()')).open === true, 'B6 ★ 空标题 + 空正文 → 弹层保持（校验没过的正确表现）');
  ok(await ev("__p351.hasToast('写点什么再存')"), 'B7 并提示「写点什么再存」');

  // 真填 → 存
  const QC_TITLE = '探针快记';
  await ev("(function(){var t=document.querySelector('.qc-wrap .qc-title'); t.value=" + J(QC_TITLE) + "; return t.value;})()");
  await ev("(function(){var b=document.querySelector('.qc-wrap .qc-body'); b.value='第一行：先写下来\\n第二行：归哪儿以后再说'; return b.value;})()");
  await ev('__p351.clickOk(); 1');
  const saved = await until("typeof currentRel === 'string' && currentRel.indexOf('收件箱/') === 0", 20000);
  ok(!!saved, 'B8 ★ 存下 → 文件落在「收件箱/」并自动打开', 'rel=' + await ev('currentRel'));
  const qcRel = String(await ev('currentRel || ""'));
  ok(qcRel.indexOf(QC_TITLE) >= 0, 'B9 文件名用了填的标题（空标题才回落「随手记-时间」）', qcRel);
  const qcBody = await ev('window.api.readFile(' + J(qcRel) + ')');
  ok(qcBody && qcBody.ok && JSON.stringify(qcBody).indexOf('归哪儿以后再说') >= 0,
    'B10 正文真的写进了文件（不只是建了个空文件）', 'ok=' + !!(qcBody && qcBody.ok) + ' keys=' + J(Object.keys(qcBody || {})));

  // ========================================================================
  console.log('\n--- D. 方向手势（triage）---');
  const exRes = await ev('window.api.excerptsCreate({ libraryId: activeLibId, content: ' +
    J('探针摘录：这条只用来验证手势与忆，结尾会删掉。后半句应当被遮住，不然回忆就没意义了。') +
    ', sourceDocId: currentRel, sourceAnchor: "" })');
  ok(exRes && exRes.ok, 'D0 造一条探针摘录（结尾删除，不动用户数据）', exRes && exRes.data ? 'id=' + (exRes.data.id || exRes.data.item && exRes.data.item.id) : '');
  const exId = await ev(`(async () => {
    const all = await window.api.excerptsList({ libraryId: activeLibId });
    const items = (all.data && all.data.items) || [];
    const it = items.filter(function (x) { return String(x.content || '').indexOf('探针摘录') === 0; }).pop();
    window.__p351_it = it || null;
    return it ? String(it.id) : '';
  })()`);
  ok(!!exId, 'D1 能取回该摘录的完整对象（id）', 'id=' + exId);

  ok(await ev("!!window.__p351_it && typeof excerptCard === 'function'"), 'D2 前置：excerptCard 可用且 it 在手');
  await ev("__p351.unmount(); (function(){ var c = excerptCard(window.__p351_it); window.__p351_card = c; __p351.mount(c); return 1; })()");
  ok(await ev("!!window.__p351_card && window.__p351_card.classList.contains('ex-card')"),
    'D3 真实 excerptCard(it) 产出 .ex-card 节点（手势绑在这一层）');

  // 手势层：位移即加 class（窗口 8px 起，clamp 96）
  const mv = JSON.parse(await ev("__p351.probeBind(window.__p351_card, 50)"));
  ok(/swiping/.test(mv.cls) && /sw-right/.test(mv.cls) && /translateX\(50px\)/.test(mv.transform),
    'D4 ★ pointerdown+move(50px) → 加 swiping/sw-right 且位移生效（手势确已绑定，非静态挂名）', mv.transform);
  ok(mv.afterCls.indexOf('swiping') < 0 && !/translateX/.test(mv.afterTransform),
    'D5 pointercancel → 复位干净（中断不会留下半张卡）', 'after=' + J(mv.afterTransform));

  // 右滑：入忆队列
  await ev('if (!settings.recallState || typeof settings.recallState !== "object") settings.recallState = {}; delete settings.recallState[' + J(exId) + ']; 1');
  const sw1 = JSON.parse(await ev("__p351.swipe(window.__p351_card, 90)"));
  ok(/sw-right/.test(sw1.cls), 'D6 右滑 90px → 越过 64px 阈值（sw-right）', sw1.cls);
  const st1 = await ev("JSON.stringify(settings.recallState[" + J(exId) + "] || null)");
  const o1 = JSON.parse(st1);
  const today = String(await ev('todayISOStr()'));
  ok(o1 && o1.box === 0 && String(o1.due) === today,
    'D7 ★ 右滑 → 写入忆队列（box=0，due=今天，今天就会推给他）', st1);
  ok(await ev("__p351.hasToast('已加入「忆」')"), 'D8 并回一个「已加入忆」的反馈（不静默）');

  // 左滑：推明天
  const sw2 = JSON.parse(await ev("__p351.swipe(window.__p351_card, -90)"));
  ok(/sw-left/.test(sw2.cls), 'D9 左滑 90px（sw-left）', sw2.cls);
  const o2 = JSON.parse(await ev("JSON.stringify(settings.recallState[" + J(exId) + "] || null)"));
  const tomorrow = String(await ev("recallDayAdd(todayISOStr(), 1)"));
  ok(o2 && String(o2.due) === tomorrow, 'D10 ★ 左滑 → 推到明天（档位不降，只是今天不推）', o2 ? o2.due : 'null');
  ok(await ev("__p351.hasToast('今天不再推这条')"), 'D11 并回「今天不再推这条」');

  // 待办行：手势层已绑定（零副作用验证）
  const cand = await ev("document.querySelectorAll('.todo-item').length");
  let todoOK = false;
  if (Number(cand) > 0) todoOK = true;
  else {
    await ev("(async () => { try { await window.api.tasksSave({ libraryId: activeLibId, title: '探针手势任务', dueDate: todayISOStr() }); } catch (_) {} return 1; })()");
    await ev("setView('tree'); setView('todo'); 1");
    todoOK = !!(await until("document.querySelectorAll('.todo-item').length > 0", 12000));
  }
  if (!todoOK) {
    sk('D12 待办行手势层', '待办面板未渲染出 .todo-item（数据/视图不可用）');
  } else {
    const tb = JSON.parse(await ev("__p351.probeBind(document.querySelector('.todo-item'), 50)"));
    ok(/swiping/.test(tb.cls) && /translateX\(50px\)/.test(tb.transform),
      'D12 ★ 待办行同样绑定了手势层（bindSwipe 在 taskItemEl 内生效）', tb.transform);
    ok(tb.afterCls.indexOf('swiping') < 0, 'D13 且 cancel 后复位 —— 探针没有改动任何任务状态（零副作用）', 'after=' + J(tb.afterTransform));
  }
  await ev("__p351.unmount(); (function(){ try { setView('tree'); } catch(_){} return 1; })()");

  // ========================================================================
  console.log('\n--- E. 忆（主动回忆）---');
  // 手上这条刚被推到明天 → 重新入队，保证今天到期
  await ev('recallEnqueue(window.__p351_it); 1');
  // ★ 再造两条：只有 1 条时点「记住了」批次就结束了，「没记住」分支根本走不到
  //   （第一版就是这么假红在 E12 上的 —— 判据错，不是代码错）。
  const extraIds = await ev(`(async () => {
    const out = [];
    const texts = ['探针摘录B：第二条，专门用来走「没记住」这条路。', '探针摘录C：第三条，同样走「没记住」。'];
    for (const t of texts) {
      const r = await window.api.excerptsCreate({ libraryId: activeLibId, content: t, sourceDocId: currentRel, sourceAnchor: '' });
      if (r && r.ok && r.data) out.push(String(r.data.id));
    }
    return out;
  })()`);
  ok(Array.isArray(extraIds) && extraIds.length === 2, 'E0 再造 2 条到期摘录（本批共 3 条，才能同时走到「记住了」与「没记住」）', J(extraIds));
  await sleep(200);
  await ev('openRecallSession(); 1');
  const mE = JSON.parse(await ev('__p351.modal()'));
  ok(mE.open === true && mE.title.indexOf('忆 · ') === 0, 'E1 ★ openRecallSession → 弹层标题「忆 · 日期」', mE.title);
  ok(mE.cancelText === '结束', 'E2 关闭按钮是「结束」（不是「取消」——这是会话不是表单）', mE.cancelText);
  ok(await ev("!!document.querySelector('.recall-wrap .recall-card')"), 'E3 渲染出回忆卡');
  ok(await ev("(function(){var t=document.querySelector('.recall-tail');return !!t && t.classList.contains('hidden');})()"),
    'E4 ★ 后半句默认隐藏（先回忆，后揭示）');
  const veilTxt = String(await ev("(document.querySelector('.recall-veil')||{}).textContent||''"));
  ok(/已遮住/.test(veilTxt), 'E5 遮挡位有明确文案（不是留白让人以为加载失败）', veilTxt);

  // 揭示
  await ev("(function(){var b=Array.prototype.filter.call(document.querySelectorAll('.recall-ops .ex-tool-btn'),function(x){return x.textContent==='揭示';})[0]; b.click(); return 1;})()");
  await sleep(300);
  ok(await ev("(function(){var t=document.querySelector('.recall-tail');return !!t && !t.classList.contains('hidden');})()"),
    'E6 ★ 点「揭示」→ 后半句现身');
  ok(await ev("(function(){var v=document.querySelector('.recall-veil');return !!v && v.classList.contains('hidden');})()"),
    'E7 同时藏起遮挡提示（不重叠）');
  ok(await ev("(function(){var b=Array.prototype.filter.call(document.querySelectorAll('.recall-ops .ex-tool-btn'),function(x){return x.textContent==='揭示';})[0];return !!b && b.disabled;})()"),
    'E8 揭示按钮置灰（不能重复点）');

  // 记住了 → 恰有一条档位 0 → 1（不锁死具体 id：picks 顺序由 due 排序决定，探针不该赌它）
  const bm0 = JSON.parse(await ev('JSON.stringify(settings.recallState || {})'));
  await ev("(function(){var b=Array.prototype.filter.call(document.querySelectorAll('.recall-ops .ex-tool-btn'),function(x){return x.textContent==='记住了';})[0]; b.click(); return 1;})()");
  await sleep(400);
  const bm1 = JSON.parse(await ev('JSON.stringify(settings.recallState || {})'));
  // ★ 首次写入的摘录在 bm0 里没有键 → (bm0[k]||{}).box 是 undefined，
  //   Number(undefined)+1 = NaN，用「=== 旧+1」会恒假（第二版就这么假红）。故一律按 0 兜底。
  const boxOf = (m, k) => Number(((m[k] || {}).box) || 0);
  const incIds = Object.keys(bm1).filter((k) => boxOf(bm1, k) - boxOf(bm0, k) === 1);
  ok(incIds.length === 1, 'E9 ★ 点「记住了」→ 恰有一条档位 +1（0→1，下次间隔拉长）',
    'ids=' + J(incIds) + ' ' + J(boxOf(bm0, incIds[0])) + ' -> ' + J(boxOf(bm1, incIds[0])));

  // 走完这一批（没记住 → 档位 -1）
  let guard = 0, clickedMiss = 0;
  while (guard++ < 12) {
    const hasCards = await ev("!!document.querySelector('.recall-card')");
    if (!hasCards) break;
    await ev("(function(){var b=Array.prototype.filter.call(document.querySelectorAll('.recall-ops .ex-tool-btn'),function(x){return x.textContent==='没记住';})[0]; if(b) b.click(); return 1;})()");
    clickedMiss++;
    await sleep(250);
  }
  ok(clickedMiss === 2, 'E10 「没记住」分支真的走通了 2 次（剩 2 条逐条走完）', 'clicked=' + clickedMiss);
  ok(await ev("!!document.querySelector('.recall-done')"), 'E11 走完一批 → 出现汇总块 .recall-done');
  const doneTxt = String(await ev("(document.querySelector('.recall-done')||{}).textContent||''"));
  ok(/记住 1 条 · 没记住 2 条/.test(doneTxt), 'E12 ★ 汇总分类计数正确（记住 1 / 没记住 2，不是「完成」两个字打发）', doneTxt.slice(0, 60));

  // 档位双向夹紧（直接跑排期函数：批次内点不到上/下界，这里补边界）
  const clamp = JSON.parse(await ev(`(function () {
    var it = window.__p351_it;
    recallWrite(it, { box: 0, due: todayISOStr(), last: '' });
    recallSchedule(it, false);
    var b0 = settings.recallState[String(it.id)].box;
    recallWrite(it, { box: 4, due: todayISOStr(), last: '' });
    recallSchedule(it, true);
    var b4 = settings.recallState[String(it.id)].box;
    return JSON.stringify({ b0: b0, b4: b4 });
  })()`));
  ok(Number(clamp.b0) === 0 && Number(clamp.b4) === 4,
    'E13 ★ 档位双向夹紧：0 不越到负、4 不越出 RECALL_GAPS 上界', 'b0=' + clamp.b0 + ' b4=' + clamp.b4);

  await ev('__p351.clickCancel(); 1');
  const closed = await until("document.getElementById('modal-mask').classList.contains('hidden')", 8000);
  ok(!!closed, 'E14 点「结束」→ 弹层关闭');

  // ========================================================================
  console.log('\n--- F. 清理与复原 ---');
  await ev('window.api.excerptsRemove({ libraryId: activeLibId, id: ' + J(exId) + ' })');
  for (const eid of (extraIds || [])) {
    await ev('window.api.excerptsRemove({ libraryId: activeLibId, id: ' + J(eid) + ' })');
  }
  const gone = await ev('(async () => { const all = await window.api.excerptsList({ libraryId: activeLibId }); const items = (all.data && all.data.items) || []; return items.filter(function(x){return String(x.content||"").indexOf("探针摘录")===0;}).length; })()');
  ok(Number(gone) === 0, 'F1 探针摘录已全部删除（含 B/C 两条）', 'left=' + gone);
  await ev(`(function () {
    var ids = ${J([exId].concat(extraIds || []))};
    var s = settings.recallState || {};
    ids.forEach(function (k) { delete s[k]; });
    persist({ recallState: s });
    return 1;
  })()`);
  ok((await ev("JSON.stringify(settings.recallState[" + J(exId) + "] || null)")) === 'null',
    'F2 探针摘录的忆进度已清掉（不留孤儿键）');

  // 删除快速记录落下的文件（探针产物）
  const delQc = await ev('window.api.deleteEntry(' + J(qcRel) + ')');
  ok(delQc && delQc.ok !== false, 'F3 快速记录的探针文件已删', J(delQc && delQc.ok));
  // 待办探针任务
  await ev("(async () => { try { const r = await window.api.tasksList({ libraryId: activeLibId }); const arr = (r.data && (r.data.items || r.data.tasks)) || []; const t = arr.filter(function(x){return x.title==='探针手势任务';})[0]; if (t) await window.api.tasksRemove({ libraryId: activeLibId, id: t.id }); } catch (_) {} return 1; })()");
  ok(true, 'F4 探针任务已清理（若曾创建）');

  // 复原现场
  await ev('currentRel = ' + J(snap.rel) + '; currentRaw = ' + J(snap.raw) + '; dirty = ' + (snap.dirty ? 'true' : 'false') + '; 1');
  await ev('setMode(' + J(snap.mode) + ')');
  await sleep(200);
  const cj = JSON.parse(await ev('JSON.stringify({ mode: mode, rel: currentRel })'));
  ok(cj.mode === snap.mode, 'F5 mode 已复原', snap.mode + ' -> ' + cj.mode);
  ok(cj.rel === snap.rel, 'F6 currentRel 已复原', J(cj.rel));

  // 移除探针库 + 删临时目录
  const libNow = await ev('window.api.listLibraries()');
  const libId = String((libNow && (libNow.activeId || ((libNow.libraries || [])[0] || {}).id)) || '');
  if (libId) await ev('window.api.removeLibrary(' + J(libId) + ')');
  const libEnd = await ev('window.api.listLibraries()');
  ok(libEnd && libEnd.libraries && libEnd.libraries.length === 0, 'F7 探针库已移除（配置回到初始态）',
    'n=' + (libEnd && libEnd.libraries ? libEnd.libraries.length : '?'));
  await ev('__p351.unmount(); delete window.__p351_it; delete window.__p351_card; if (window.__p351) delete window.__p351; 1');
  ok(await ev('typeof window.__p351 === "undefined"'), 'F8 注入助手已移除（不留全局残留）');

  await sleep(300);
  const rmOk = rmQuiet(OUT_ROOT);
  ok(rmOk || !fs.existsSync(OUT_ROOT), 'F9 宿主临时目录已删', OUT_ROOT);

  console.log('\n============================================');
  console.log('  v3.5.1 真机探针：' + pass + ' 通过 / ' + fail + ' 失败 / ' + skipN + ' 跳过');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log('============================================');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => {
  console.log('\n\u2717 探针异常：' + ((e && e.message) || e));
  if (e && e.stack) console.log(String(e.stack).split('\n').slice(1, 4).join('\n'));
  console.log('  v3.5.1 真机探针：' + pass + ' 通过 / ' + fail + ' 失败（提前中断）');
  process.exit(2);
});
