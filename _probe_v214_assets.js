/* ============================================================================
 * _probe_v214_assets.js —— v2.14 M1「库内本地图（assets/）」真机 UI 断言探针
 *
 * 走 Chrome DevTools Protocol 驱动**真实启动**的应用，断言：
 *   真实 IPC assets:save（生成 + 落盘）/ 磁盘真存在 / 同图二次 dedup / 预览 HTML 里
 *   `![](assets/x.png)` → 绝对 file:// URL → **真渲染出来**且零 CSP 违规 / 收尾只删本次自建文件。
 *   H 子目录文档：相对图基准 = **文档所在目录**（修复前按库根 → 裂图）；
 *   I 越界拒绝：`..` 逃出库根 → 不拼 file:// / 不读库外。
 *
 * ── 运行配方（承 _probe_v213_*.js 的坑）────────────────────────────────────────
 *   1) shell 预设 ELECTRON_RUN_AS_NODE=1 → 必须 `env -u ELECTRON_RUN_AS_NODE` 起 app。
 *   2) 必须带 `--remote-debugging-port=9333`；连不上 127.0.0.1 → 在沙箱外跑 / 先确认 app 已起。
 *   2b) ★ target 必须过滤 `type==='page' && /^file:\/\//`——连到 about:blank 时 file:// 图全裂、
 *       CSP 采集恒空 → **整片假红**（team-lead 2026-10 真机实测踩过）。
 *   3) 前台约 57s 被 SIGTERM → 后台任务 + 输出重定向到文件（勿用 `| tail` 管道）。
 *   4) 每轮跑前 `taskkill //F //IM electron.exe` 再重起（连跑第二次会 ECONNREFUSED）。
 *   5) 无 compositor → 过渡不推进；setup 前置 `document.body.dataset.reducedMotion='on'`，收尾还原。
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
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(new Error('bad json: ' + d.slice(0, 200))); } }); }).on('error', rej);
  });
}

(async () => {
  const list = await httpGetJson('http://127.0.0.1:' + PORT + '/json/list');
  // ★ 关键：必须连「真正的应用页」（file://）。若连到 about:blank，则所有 file:// 图都 nw=0、
  //   CSP 采集恒为空 → 制造**整片假红**（team-lead 2026-10 真机实测踩过此坑）。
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
  await new Promise((res, rej) => { ws.addEventListener('open', res); ws.addEventListener('error', () => rej(new Error('ws error'))); });
  const send = (method, params) => new Promise((res) => { const mid = ++id; pending.set(mid, res); ws.send(JSON.stringify({ id: mid, method, params: params || {} })); });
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
  // ★ 前置硬断言：确认当前页是 file://（否则图全裂/CSP 恒空 → 假红）
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:\/\//.test(href0), '前置0 ★ location.href 以 file:// 开头（防连 about:blank 造成整片假红）', href0);
    if (!/^file:\/\//.test(href0)) throw new Error('page 非 file:// → 中止（避免假红）：' + href0);
  }
  const ready = await poll("typeof el === 'function' && !!window.api && typeof window.api.assetsSave === 'function' && typeof window.api.listLibraries === 'function'", true, 25000);
  if (!ready) throw new Error('页面未就绪：window.api.assetsSave / listLibraries 不可达');
  console.log('renderer 就绪（assets IPC 可达）');

  // ---------- 0. 稳定化前置 + 采集器 ----------
  console.log('\n===== 0. 准备（减动效稳定化 / CSP 与错误采集 / 取活动库）=====');
  const origReduced = await ev("document.body.dataset.reducedMotion || ''");
  await ev("document.body.dataset.reducedMotion = 'on'; 1");
  await ev("(function(){window.__v14={errs:[],csp:[]};"
    + "window.addEventListener('error',function(e){window.__v14.errs.push(String((e&&e.message)||e));});"
    + "window.addEventListener('securitypolicyviolation',function(e){window.__v14.csp.push(e.violatedDirective+' :: '+e.blockedURI);});return 1;})()");
  ok(await ev("document.body.dataset.reducedMotion === 'on'"), '前置：减动效总闸已开');

  const libs = await ev("window.api.listLibraries()");
  const activeId = libs && libs.activeId;
  const activeLib = libs && (libs.libraries || []).find((l) => l.id === activeId);
  ok(!!activeId && !!activeLib && activeLib.exists, '前置：有活动文档库', activeLib ? activeLib.name : '(none)');
  if (!activeId || !activeLib) throw new Error('无活动文档库，探针无法继续');

  const created = []; // 只记录「本次自建」的文件（dedup:false）→ 收尾只删这些

  // ---------- A. assets:save 真实落盘 ----------
  console.log('\n===== A. assets:save（真实 IPC + 主进程命名/落盘）=====');
  // 用 canvas 生成**唯一**的 1×1 PNG（随机色 → 内容哈希唯一，避免撞上库里既有同图造成误删）
  const dataUrl = await ev("(function(){var c=document.createElement('canvas');c.width=1;c.height=1;"
    + "var x=c.getContext('2d');x.fillStyle='rgb('+[(Math.random()*256)|0,(Math.random()*256)|0,(Math.random()*256)|0].join(',')+')';"
    + "x.fillRect(0,0,1,1);return c.toDataURL('image/png');})()");
  ok(/^data:image\/png;base64,/.test(String(dataUrl)), 'A1 生成 1×1 PNG dataURL');
  const r1 = await ev('window.api.assetsSave(' + JSON.stringify({ libraryId: activeId, dataUrl: dataUrl, origName: 'probe.png' }) + ')');
  console.log('  [diag] assets:save #1 = ' + JSON.stringify(r1));
  ok(!!(r1 && r1.ok && r1.data), 'A2 assets:save 返回 ok');
  ok(/^assets\/img-\d{8}-\d{6}-[0-9a-f]{6}-[0-9a-f]{8}\.png$/.test(String(r1 && r1.data && r1.data.rel)),
    'A3 ★ rel 形如 assets/img-<时间戳>-<6随机>-<sha8>.png', String(r1 && r1.data && r1.data.rel));
  ok(r1 && r1.data && r1.data.dedup === false, 'A4 首次保存 dedup=false（本次自建）');
  if (r1 && r1.data && r1.data.rel && r1.data.dedup === false) created.push(r1.data.rel);

  // ---------- B. 磁盘真存在（用 assets:import 回读证明） ----------
  console.log('\n===== B. 磁盘真存在 + 可回读 =====');
  const imp = await ev('window.api.assetsImport(' + JSON.stringify({ libraryId: activeId, rel: r1.data.rel }) + ')');
  ok(!!(imp && imp.ok && imp.data), 'B1 assets:import 回读成功（主进程 fs.existsSync + readFileSync 通过）');
  ok(imp && /^data:image\/png;base64,/.test(String(imp.data && imp.data.dataUrl)), 'B2 回读 mime 正确（image/png）');
  ok(imp && imp.data && imp.data.bytes > 0, 'B3 字节数 > 0', 'bytes=' + (imp && imp.data && imp.data.bytes));
  // Node 侧复核：文件真在磁盘上，且大小一致
  const absAsset = path.join(activeLib.path, 'assets', r1.data.fileName);
  const onDisk = fs.existsSync(absAsset) && fs.statSync(absAsset).size;
  ok(onDisk > 0 && onDisk === r1.data.bytes, 'B4 ★ Node 侧确认磁盘文件存在且大小一致', absAsset + ' (' + onDisk + 'B)');

  // ---------- C. 同图二次保存 → dedup ----------
  console.log('\n===== C. sha256 去重 =====');
  const r2 = await ev('window.api.assetsSave(' + JSON.stringify({ libraryId: activeId, dataUrl: dataUrl }) + ')');
  console.log('  [diag] assets:save #2 = ' + JSON.stringify(r2));
  ok(!!(r2 && r2.ok && r2.data && r2.data.dedup === true), 'C1 ★ 同图二次保存 dedup=true');
  ok(r2 && r2.data && r2.data.rel === r1.data.rel, 'C2 ★ 复用同一 rel（未重复落盘）', String(r2 && r2.data && r2.data.rel));
  const afterCount = fs.existsSync(path.dirname(absAsset)) ? fs.readdirSync(path.dirname(absAsset)).filter((n) => n === r1.data.fileName).length : 0;
  ok(afterCount === 1, 'C3 磁盘上该文件仍只有 1 份');

  // ---------- D. 预览 HTML：相对 → 绝对 file:// ----------
  console.log('\n===== D. renderMarkdown：![](assets/x.png) → 绝对 file:// =====');
  const md = '# 图\n\n![' + '探针' + '](' + r1.data.rel + ')\n';
  const pv = await ev('window.api.previewFile(' + JSON.stringify(md) + ')');
  const pvHtml = String((pv && pv.ok && pv.html) || '');
  ok(pvHtml.indexOf('<img') >= 0, 'D1 预览 HTML 含 <img>');
  const libNorm = String(activeLib.path).replace(/\\/g, '/').replace(/\/+$/, '').replace(/^\/+/, '');
  const expectSrc = 'file:///' + libNorm + '/' + r1.data.rel;
  const srcM = /<img\s+src="([^"]*)"/.exec(pvHtml);
  const imgSrc = srcM ? srcM[1] : '';
  console.log('  [diag] img.src = ' + imgSrc);
  ok(/^file:\/\//.test(imgSrc), 'D2 ★ img src 为绝对 file:// URL（非相对）');
  ok(imgSrc === expectSrc, 'D3 ★ src === 库内绝对路径（不是库外）', expectSrc);
  ok(imgSrc.indexOf('assets/') >= 0, 'D4 src 指向 assets/');

  // ---------- E. 真渲染 + 零 CSP 违规 ----------
  console.log('\n===== E. 真渲染（naturalWidth）+ 零 CSP 违规 =====');
  await ev("(function(){var d=document.createElement('div');d.id='v14probe-host';"
    + "d.style.cssText='position:fixed;left:-9999px;top:0;width:80px;height:80px;overflow:hidden;';"
    + "d.innerHTML=" + JSON.stringify(pvHtml) + ";document.body.appendChild(d);return 1;})()");
  await poll("(function(){var i=document.querySelector('#v14probe-host img');return !!(i&&i.complete);})()", true, 10000);
  const nw = await ev("(function(){var i=document.querySelector('#v14probe-host img');return i?i.naturalWidth:-1;})()");
  ok(nw > 0, 'E1 ★ 图真渲染出来（naturalWidth > 0）', 'naturalWidth=' + nw);
  const cspNow = await ev("JSON.stringify(window.__v14.csp)");
  ok(cspNow === '[]', 'E2 ★ 零 securitypolicyviolation（本地图不需改 CSP）', cspNow);
  ok(await ev("JSON.stringify(window.__v14.errs)") === '[]', 'E3 零未捕获异常');

  // ---------- F. 只记录（不断言）：非白名单 https 仍被拦 ----------
  console.log('\n===== F. 对照记录（不断言）：非白名单 https 图 =====');
  await ev("(function(){var i=document.createElement('img');i.id='v14blocked';"
    + "i.style.cssText='position:fixed;left:-9999px;';i.src='https://not-whitelisted.example.invalid/x.png';"
    + "document.body.appendChild(i);return 1;})()");
  await sleep(1500);
  console.log('  [record-only] 非白名单 https 图触发的 CSP 违规 = ' + (await ev("JSON.stringify(window.__v14.csp)")));

  // ---------- H. 子目录文档：相对图按「文档所在目录」解析（v2.14 修） ----------
  console.log('\n===== H. 子目录文档：相对图基准 = 文档目录 =====');
  // 用 renderer canvas 生成**保证合法**的 1×1 PNG 字节（避免手写 base64 出错）
  const pngDataUrl = await ev("(function(){var c=document.createElement('canvas');c.width=1;c.height=1;"
    + "var x=c.getContext('2d');x.fillStyle='rgb(12,34,56)';x.fillRect(0,0,1,1);return c.toDataURL('image/png');})()");
  const pngBuf = Buffer.from(String(pngDataUrl).split(',')[1] || '', 'base64');
  ok(pngBuf.length > 0, 'H0 生成合法 1×1 PNG 字节', 'bytes=' + pngBuf.length);

  const SUB = '_probe_v214_sub';
  const subDir = path.join(activeLib.path, SUB);
  const subAssets = path.join(subDir, 'assets');
  const subPng = path.join(subAssets, 'p.png');
  const subDoc = path.join(subDir, 'doc.md');
  const subEsc = path.join(subDir, 'esc.md');
  const rootEsc = path.join(activeLib.path, 'esc.md');
  const outside = path.join(path.dirname(activeLib.path), '_probe_v214_outside.png');
  const createdSub = [subPng, subDoc, subEsc, rootEsc, outside];
  fs.mkdirSync(subAssets, { recursive: true });
  fs.writeFileSync(subPng, pngBuf);
  fs.writeFileSync(subDoc, '![sub](assets/p.png)\n', 'utf-8');
  fs.writeFileSync(subEsc, '![esc](../_probe_v214_outside.png)\n', 'utf-8');
  fs.writeFileSync(rootEsc, '![esc](../_probe_v214_outside.png)\n', 'utf-8');
  fs.writeFileSync(outside, pngBuf); // 库外真存在一张 1×1 PNG（否则「越界拒绝」无牙）

  const rdSub = await ev('window.api.readFile(' + JSON.stringify(SUB + '/doc.md') + ')');
  const hSub = String((rdSub && rdSub.ok && rdSub.html) || '');
  const sSub = (/<img\s+src="([^"]*)"/.exec(hSub) || [])[1] || '';
  console.log('  [diag] 子目录文档 img.src = ' + sSub);
  ok(sSub.indexOf('/' + SUB + '/assets/p.png') >= 0, 'H1 ★ 子目录文档：src 落在文档同级 assets', sSub);
  ok(/^file:\/\//.test(sSub), 'H2 子目录文档：src 为绝对 file://');
  await ev("(function(){var d=document.getElementById('v14sub-host');if(!d){d=document.createElement('div');d.id='v14sub-host';"
    + "d.style.cssText='position:fixed;left:-9999px;top:0;width:80px;height:80px;overflow:hidden;';document.body.appendChild(d);}"
    + "d.innerHTML=" + JSON.stringify(hSub) + ";return 1;})()");
  await poll("(function(){var i=document.querySelector('#v14sub-host img');return !!(i&&i.complete);})()", true, 10000);
  const nwSub = await ev("(function(){var i=document.querySelector('#v14sub-host img');return i?i.naturalWidth:-1;})()");
  ok(nwSub > 0, 'H3 ★ 子目录文档图片真渲染（nw>0）；修复前按库根解析必为 0（裂图）', 'naturalWidth=' + nwSub);

  // ---------- I. 越界拒绝：.. 不得读库外（v2.14 修） ----------
  console.log('\n===== I. 越界拒绝（.. 不得读库外）=====');
  const rdEsc = await ev('window.api.readFile(' + JSON.stringify(SUB + '/esc.md') + ')');
  const hEsc = String((rdEsc && rdEsc.ok && rdEsc.html) || '');
  const sEsc = (/<img\s+src="([^"]*)"/.exec(hEsc) || [])[1] || '';
  console.log('  [diag] 越界(subdir) img.src = ' + sEsc);
  ok(sEsc.indexOf('..') < 0, 'I1 ★ 越界（子目录文档）：产出 src 不含 ..（未被改写成库外绝对路径）', sEsc);
  await ev("(function(){var d=document.getElementById('v14esc-host');if(!d){d=document.createElement('div');d.id='v14esc-host';"
    + "d.style.cssText='position:fixed;left:-9999px;top:0;width:80px;height:80px;overflow:hidden;';document.body.appendChild(d);}"
    + "d.innerHTML=" + JSON.stringify(hEsc) + ";return 1;})()");
  await poll("(function(){var i=document.querySelector('#v14esc-host img');return !!(i&&i.complete);})()", true, 10000);
  const nwEsc = await ev("(function(){var i=document.querySelector('#v14esc-host img');return i?i.naturalWidth:-1;})()");
  ok(nwEsc === 0, 'I2 ★ 越界：图片未渲染（nw===0，未读到库外真存在的那张图）', 'naturalWidth=' + nwEsc);
  // 库根文档直接写 ../ → 必须原样返回（拒拼 file://，即 startsWith('..') 拒绝分支生效）
  const rdRoot = await ev('window.api.readFile("esc.md")');
  const hRoot = String((rdRoot && rdRoot.ok && rdRoot.html) || '');
  const sRoot = (/<img\s+src="([^"]*)"/.exec(hRoot) || [])[1] || '';
  console.log('  [diag] 越界(root) img.src = ' + sRoot);
  ok(!/^file:\/\//.test(sRoot) && sRoot.indexOf('..') >= 0, 'I3 ★ 库根文档写 ../ → src 保持原样（拒拼 file://）', sRoot);

  // ---------- G. 清理 ----------
  console.log('\n===== G. 清理（只删本次自建文件）=====');
  await ev("['v14probe-host','v14blocked','v14sub-host','v14esc-host'].forEach(function(x){var n=document.getElementById(x);if(n&&n.parentNode)n.parentNode.removeChild(n);}); 1");
  let removed = 0, kept = 0;
  for (const rel of created) {
    const abs = path.join(activeLib.path, rel.split('/').join(path.sep));
    try { fs.unlinkSync(abs); removed++; } catch (_) { kept++; }
  }
  for (const abs of createdSub) { try { fs.unlinkSync(abs); removed++; } catch (_) { kept++; } }
  try { fs.rmdirSync(subAssets); } catch (_) {}
  try { fs.rmdirSync(subDir); } catch (_) {}
  const totalCreated = created.length + createdSub.length;
  ok(totalCreated === 0 || removed === totalCreated, 'G1 ★ 本次自建文件已删除（只删自建）', 'removed=' + removed + ' created=' + totalCreated);
  ok(!created.some((rel) => fs.existsSync(path.join(activeLib.path, rel.split('/').join(path.sep)))), 'G2 自建文件确已不在磁盘');
  ok(!createdSub.some((abs) => fs.existsSync(abs)) && !fs.existsSync(subDir) && !fs.existsSync(outside),
    'G2b 子目录 / 越界自建文件与临时目录已清空');
  ok(await ev("['v14probe-host','v14blocked','v14sub-host','v14esc-host'].every(function(x){return document.getElementById(x) === null;})"),
    'G3 临时容器已移除');
  await ev("(function(){var o=" + JSON.stringify(origReduced) + ";if(o){document.body.dataset.reducedMotion=o;}else{delete document.body.dataset.reducedMotion;}return 1;})()");
  ok((await ev("document.body.dataset.reducedMotion || ''")) === origReduced, 'G4 减动效开关已复原（不留痕）');

  console.log('\n=======================================');
  console.log('真机验证：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
  console.log(fail === 0 ? '结果：UI ALL PASS' : '结果：UI HAS FAILURES');
  ws.close();
  process.exit(fail === 0 ? 0 : 1);
})().catch((e) => { console.error('探针异常：', e); process.exit(2); });
