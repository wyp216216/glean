/* ============================================================================
 * _probe_v214_history.js —— v2.14 M3「文档版本快照」真机 UI + 行为断言探针
 *
 * 走 Chrome DevTools Protocol 驱动**真实启动**的应用，断言（真机行为，非静态扫描）：
 *   A lineDiff 纯函数：'a\nb\nc' vs 'a\nx\nc' → 恰含 1 个 del + 1 个 add
 *   B 自动快照存的是「旧内容」+ 去重：先写 v1（创建）→ 写 v2（保存）→
 *       historyList ≥1 且 historyRead(最新).text === v1（证明存旧不存新）
 *   C ★ 回滚可撤：historyRestore(该条) → 读盘 === v1，且 historyList 条数 +1
 *       （证明回滚前把「当前磁盘内容」v2 也打了一份快照）
 *   D 内容未变的重复保存不新增快照（去重生效）
 *   E ★ 手动快照连续两次同内容去重（historySnapshot 第二次不新增）
 *   F UI 真机：直呼 openHistoryPanel('<rel>') → #modal-box 含 modal--l、
 *       #modal-body 出现 .hist- 结构、版本项 > 0；点第一条后底部出现含「回滚」按钮；
 *       二次确认 = **面板内联确认条**（非嵌套 openModal）；F9 二次打开仍正常（DOM 局部创建）
 *   G 收尾：只删本次自建临时文档 + 快照目录；库根文件集与探针前一致
 *
 * ── 运行配方（承 _probe_v214_assets.js 的坑）────────────────────────────────────
 *   1) shell 预设 ELECTRON_RUN_AS_NODE=1 → 必须 `env -u ELECTRON_RUN_AS_NODE` 起 app。
 *   2) 必须带 `--remote-debugging-port=9333`；连不上 127.0.0.1 → 在沙箱外跑 / 先确认 app 已起。
 *   2b) ★ target 必须过滤 `type==='page' && /^file:\/\//`——连到 about:blank 会让断言全空 → 假红。
 *   3) 前台约 57s 被 SIGTERM → 后台任务 + 输出重定向到文件（勿用 `| tail` 管道）。
 *   4) 每轮跑前 `taskkill //F //IM electron.exe` 再重起（连跑第二次会 ECONNREFUSED）。
 *   5) 无 compositor → 过渡不推进；setup 前置 `document.body.dataset.reducedMotion='on'`，收尾还原。
 *   6) 依赖主进程侧（history/index.js + preload + main.js）已落盘；未就绪时本探针以退出码 3
 *      明确报「主进程侧未就绪」，**不制造假红**。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');

const PORT = 9333;
let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
function httpGetJson(url) {
  return new Promise((res, rej) => {
    const req = http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
    // 本机 Electron 启动瞬间可能「Network service crashed, restarting」→ 请求可能挂着不返回。
    // 加超时把它变成「快速失败」（退出码 2）而不是无限挂起（否则整条命令只能被外部 SIGTERM）。
    req.setTimeout(6000, () => req.destroy(new Error('CDP /json/list 超时（app 未起稳？先 taskkill 再重起后重跑）')));
  });
}
const J = (v) => JSON.stringify(v);

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  const pages = (list || []).filter((t) => t.type === 'page');
  const page = pages.find((t) => /^file:\/\//.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target（可能连到 about:blank）：' + JSON.stringify(pages.map((p) => p.url)));
  console.log('page url =', page.url);
  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0;
  const pending = new Map();
  ws.addEventListener('message', (ev) => {
    let m; try { m = JSON.parse(ev.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）：app 可能正在重启网络服务，重起后重跑')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（15s）：' + method)); }, 15000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr, awaitP) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: awaitP !== false, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
    if (!r.result) throw new Error('CDP 无 result：' + JSON.stringify(r).slice(0, 300) + ' :: ' + expr.slice(0, 120));
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, want, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 6000)) {
      let v; try { v = await ev(expr); } catch (_) { v = undefined; }
      if (v === want) return true;
      await sleep(150);
    }
    return false;
  }

  await send('Runtime.enable', {});
  // ★ 前置硬断言：确认当前页是 file://（否则连 about:blank 会造成整片假红）
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:\/\//.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 造成假红）', href0);
    if (!/^file:\/\//.test(href0)) throw new Error('page 非 file:// → 中止（避免假红）：' + href0);
  }
  const ready = await poll("typeof el === 'function' && !!window.api && typeof window.api.listLibraries === 'function'", true, 25000);
  if (!ready) throw new Error('页面未就绪：window.api.listLibraries 不可达');
  const ipcReady = await poll("typeof window.api.historyList === 'function' && typeof window.api.historyRead === 'function' && typeof window.api.historyRestore === 'function' && typeof window.api.historySnapshot === 'function'", true, 20000);
  if (!ipcReady) {
    console.log('\n[BLOCKED] 主进程侧未就绪：window.api.history* 未暴露 → UI 与探针已就绪，待主进程侧就绪后重跑。');
    ws.close();
    process.exit(3);
  }
  console.log('renderer 就绪（history IPC 可达）');

  // ---------- 0. 稳定化前置 + 取活动库 ----------
  console.log('\n===== 0. 准备（减动效稳定化 / 取活动库 / 记录库根）=====');
  const origReduced = await ev("document.body.dataset.reducedMotion || ''");
  await ev("document.body.dataset.reducedMotion = 'on'; 1");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开');

  const libs = await ev("window.api.listLibraries()");
  const activeId = libs && libs.activeId;
  const activeLib = libs && (libs.libraries || []).find((l) => l.id === activeId);
  ok(!!activeId && !!activeLib && activeLib.exists, '前置：有活动文档库', activeLib ? activeLib.name : '(none)');
  if (!activeId || !activeLib) throw new Error('无活动文档库，探针无法继续');

  const SUB = '_v214histprobe';
  const REL = SUB + '/t.md';
  const v1 = '# v1\n\nalpha\nbeta\n';
  const v2 = '# v2\n\nalpha\nBETA\n';
  // 自愈：清掉可能由「上一次被 SIGTERM 打断」遗留的临时目录（**只删本探针自建名**）→ 基线确定
  try { fs.rmSync(path.join(activeLib.path, SUB), { recursive: true, force: true }); } catch (_) {}
  // 库根基线：**排除本探针自建目录**后再比（G4 只断言「库里原有文件一个不动」）
  const rootBefore = fs.readdirSync(activeLib.path).filter((n) => n !== SUB).slice().sort();
  console.log('  [diag] 库根探针前条目数 = ' + rootBefore.length);

  // ---------- A. lineDiff 纯函数 ----------
  console.log('\n===== A. lineDiff 纯函数（真机取 renderer 内函数）=====');
  const seq = JSON.parse(await ev("JSON.stringify(lineDiff('a\\nb\\nc','a\\nx\\nc'))"));
  const nDel = seq.filter((r) => r.t === 'del').length;
  const nAdd = seq.filter((r) => r.t === 'add').length;
  ok(nDel === 1 && nAdd === 1, 'A1 ★ lineDiff(当前, 版本) 恰含 1 个 del + 1 个 add', 'del=' + nDel + ' add=' + nAdd);

  // ---------- B. 自动快照 = 旧内容（真机写盘链路） ----------
  console.log('\n===== B. 自动快照存「旧内容」（writeFile → 主进程 autoSnapshot）=====');
  await ev('window.api.writeFile(' + J(REL) + ',' + J(v1) + ')'); // 首次创建文件（不打快照）
  await ev('window.api.writeFile(' + J(REL) + ',' + J(v2) + ')'); // 保存 → 对旧内容 v1 打快照
  const rd0 = await ev('window.api.readFile(' + J(REL) + ')');
  ok(rd0 && rd0.ok && rd0.raw === v2, 'B0 磁盘当前内容 = v2（保存成功）');
  const L1 = await ev('window.api.historyList({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  console.log('  [diag] historyList #1 = ' + JSON.stringify(L1 && L1.data && L1.data.items));
  ok(!!(L1 && L1.ok && L1.data && Array.isArray(L1.data.items) && L1.data.items.length >= 1), 'B1 historyList ≥ 1 条（自动快照已产生）', 'n=' + (L1 && L1.data && L1.data.items ? L1.data.items.length : '?'));
  const first = (L1 && L1.data && L1.data.items && L1.data.items[0]) || null;
  ok(!!first && typeof first.id === 'string' && typeof first.ts === 'number' && typeof first.bytes === 'number', 'B2 item 形状 { id, ts, bytes }', JSON.stringify(first));
  const R1 = await ev('window.api.historyRead({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + ',' + J('id') + ':' + J(first && first.id) + '})');
  ok(!!(R1 && R1.ok && R1.data && R1.data.text === v1), 'B3 ★ 自动快照存的是**旧内容** v1（不是 v2）', 'text=' + JSON.stringify(R1 && R1.data && R1.data.text));

  // ---------- C. 回滚 + 回滚可撤 ----------
  console.log('\n===== C. 回滚写回该版本 + 回滚本身可撤 =====');
  const countBefore = (L1.data.items || []).length;
  const RS = await ev('window.api.historyRestore({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + ',' + J('id') + ':' + J(first && first.id) + '})');
  console.log('  [diag] historyRestore = ' + JSON.stringify(RS));
  ok(!!(RS && RS.ok && RS.data), 'C1 historyRestore 返回 ok');
  const rdAfter = await ev('window.api.readFile(' + J(REL) + ')');
  ok(!!(rdAfter && rdAfter.ok && rdAfter.raw === v1), 'C2 ★ 回滚后磁盘内容 = v1', 'raw=' + JSON.stringify(rdAfter && rdAfter.raw));
  const L2 = await ev('window.api.historyList({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  const countAfter = (L2 && L2.data && L2.data.items || []).length;
  ok(countAfter === countBefore + 1, 'C3 ★ 回滚本身可撤：条数 +1（回滚前内容也进了历史）', 'before=' + countBefore + ' after=' + countAfter);
  const newest2 = (L2 && L2.data && L2.data.items && L2.data.items[0]) || null;
  const R2 = await ev('window.api.historyRead({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + ',' + J('id') + ':' + J(newest2 && newest2.id) + '})');
  ok(!!(R2 && R2.ok && R2.data && R2.data.text === v2), 'C4 ★ 回滚前的 v2 已被快照（回滚可再撤回）', 'text=' + JSON.stringify(R2 && R2.data && R2.data.text));

  // ---------- D. 内容未变的重复保存不新增 ----------
  console.log('\n===== D. 内容未变的重复保存 → 不新增快照 =====');
  const countD0 = countAfter;
  await ev('window.api.writeFile(' + J(REL) + ',' + J(v1) + ')'); // 磁盘已是 v1 → 内容未变
  const L3 = await ev('window.api.historyList({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  const countD1 = (L3 && L3.data && L3.data.items || []).length;
  ok(countD1 === countD0, 'D1 ★ 内容未变的重复保存不新增快照（去重生效）', 'before=' + countD0 + ' after=' + countD1);

  // ---------- E. 手动快照 + 连续同内容去重 ----------
  console.log('\n===== E. 手动快照（historySnapshot）+ 同内容连续去重 =====');
  const s1 = await ev('window.api.historySnapshot({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  ok(!!(s1 && s1.ok && s1.data && s1.data.id), 'E1 historySnapshot 返回 ok + id', JSON.stringify(s1 && s1.data));
  const L4 = await ev('window.api.historyList({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  const c4 = (L4 && L4.data && L4.data.items || []).length;
  ok(c4 === countD1 + 1, 'E2 手动快照新增 1 条', 'before=' + countD1 + ' after=' + c4);
  await ev('window.api.historySnapshot({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  const L5 = await ev('window.api.historyList({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  const c5 = (L5 && L5.data && L5.data.items || []).length;
  ok(c5 === c4, 'E3 ★ 连续两次同内容手动快照，第二次去重（不新增）', 'after1=' + c4 + ' after2=' + c5);

  // ---------- F. UI 真机 ----------
  console.log('\n===== F. UI 真机（openHistoryPanel + 内联确认 + 二次打开）=====');
  await ev("if (typeof closeModal === 'function') closeModal(null); 1");
  await sleep(300);
  await ev('openHistoryPanel(' + J(REL) + ')'); // awaitPromise → 等 readCurrent + refreshList 完成
  ok(await ev("document.getElementById('modal-box').classList.contains('modal--l')"), 'F1 面板挂在 #modal-box.modal--l');
  ok(await ev("!!document.querySelector('#modal-title') && /历史版本/.test(document.getElementById('modal-title').textContent)"), 'F2 标题含「历史版本」');
  ok(await ev("!!document.querySelector('#modal-body .hist-wrap')"), 'F3 #modal-body 内出现 .hist- 结构');
  const nItems = await ev("document.querySelectorAll('#modal-body .hist-item').length");
  ok(nItems > 0, 'F4 ★ 版本列表项 > 0', 'n=' + nItems);
  ok((await ev("!!document.querySelector('#modal-body .hist-empty')")) === false, 'F5 非空态不出现 .hist-empty');
  ok(await ev("(function(){var h=document.querySelector('#modal-body .hist-diff-head');return !!h && /当前/.test(h.textContent);})()"), 'F6 diff 方向说明含「当前」（不让用户分不清方向）');
  ok(await ev("!!document.querySelector('#modal-body .hist-item.is-active')"), 'F6b 首项默认选中（.hist-item.is-active）');
  // 点第一条 → 底部出现含「回滚」的按钮
  await ev("(function(){var it=document.querySelector('#modal-body .hist-item'); if (it) it.click(); return 1;})()");
  await poll("(function(){var b=document.querySelector('#modal-body .hist-rollback');return !!(b && !b.classList.contains('hidden') && /回滚/.test(b.textContent));})()", true, 6000);
  ok(await ev("(function(){var b=document.querySelector('#modal-body .hist-rollback');return !!(b && !b.classList.contains('hidden') && /回滚/.test(b.textContent));})()"), 'F7 ★ 选中后底部出现含「回滚」按钮');
  // 点回滚 → 内联确认条（不是嵌套 openModal）
  await ev("document.querySelector('#modal-body .hist-rollback').click(); 1");
  await poll("(function(){var c=document.querySelector('#modal-body .hist-confirm');return !!(c && !c.classList.contains('hidden'));})()", true, 4000);
  ok(await ev("(function(){var c=document.querySelector('#modal-body .hist-confirm');return !!(c && !c.classList.contains('hidden') && /确认回滚/.test(c.textContent));})()"), 'F8 ★ 二次确认 = 面板内联确认条（非嵌套弹层）');
  // 取消 → 确认条收起
  await ev("(function(){var bs=document.querySelectorAll('#modal-body .hist-confirm button');for(var i=0;i<bs.length;i++){if(/取消/.test(bs[i].textContent)){bs[i].click();return 1;}}return 0;})()");
  ok(await ev("document.getElementById('modal-body') && document.querySelector('#modal-body .hist-confirm').classList.contains('hidden')"), 'F8b 取消后确认条收起');
  // 关闭面板 → 二次打开仍正常（证明 DOM 局部创建、非顶层缓存）
  await ev("if (typeof closeModal === 'function') closeModal(null); 1");
  await sleep(400);
  await ev('openHistoryPanel(' + J(REL) + ')');
  const nItems2 = await ev("document.querySelectorAll('#modal-body .hist-item').length");
  ok(nItems2 === nItems && nItems2 > 0, 'F9 ★ 二次打开面板列表仍正常（DOM 局部创建，非顶层缓存）', 'first=' + nItems + ' second=' + nItems2);
  await ev("if (typeof closeModal === 'function') closeModal(null); 1");
  await sleep(300);

  // ---------- G. 清理（只删本次自建） ----------
  console.log('\n===== G. 清理（只删自建临时文档 + 快照目录）=====');
  const subAbs = path.join(activeLib.path, SUB);
  try { fs.rmSync(subAbs, { recursive: true, force: true }); } catch (_) {}
  ok(!fs.existsSync(subAbs), 'G1 临时文档目录已删除', subAbs);

  // 快照目录：<userData>/snapshots/<libraryId>/<encodeURIComponent(rel)>/
  const enc = encodeURIComponent(REL);
  const cands = new Set();
  if (process.env.APPDATA) {
    cands.add(path.join(process.env.APPDATA, 'Glean'));
    cands.add(path.join(process.env.APPDATA, '摘抄集'));
    try { for (const d of fs.readdirSync(process.env.APPDATA)) cands.add(path.join(process.env.APPDATA, d)); } catch (_) {}
  }
  let snapRemoved = 0;
  const snapPaths = [];
  for (const b of cands) {
    const sd = path.join(b, 'snapshots', String(activeId), enc);
    if (fs.existsSync(sd)) {
      snapPaths.push(sd);
      try { fs.rmSync(sd, { recursive: true, force: true }); snapRemoved++; } catch (_) {}
    }
  }
  console.log('  [diag] 命中快照目录 = ' + JSON.stringify(snapPaths));
  const Lz = await ev('window.api.historyList({' + J('libraryId') + ':' + J(activeId) + ',' + J('rel') + ':' + J(REL) + '})');
  const left = (Lz && Lz.data && Lz.data.items || []).length;
  ok(snapRemoved > 0, 'G2 本次自建快照目录已删除', 'dirs=' + snapRemoved);
  ok(left === 0, 'G3 ★ 清理后该文档无残留快照（只删自建）', 'left=' + left);
  const rootAfter = fs.readdirSync(activeLib.path).filter((n) => n !== SUB).slice().sort();
  ok(JSON.stringify(rootBefore) === JSON.stringify(rootAfter), 'G4 ★ 库根原有文件集与探针前一致（原有文件一个不动）', 'before=' + rootBefore.length + ' after=' + rootAfter.length);
  await ev("(function(){var o=" + J(origReduced) + ";if(o){document.body.dataset.reducedMotion=o;}else{delete document.body.dataset.reducedMotion;}return 1;})()");
  ok((await ev("document.body.dataset.reducedMotion || ''")) === origReduced, 'G5 减动效开关已复原（不留痕）');

  console.log('\n=======================================');
  console.log('v2.14 M3 历史版本真机探针：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI HAS FAILURES');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：', e); process.exit(2); });
