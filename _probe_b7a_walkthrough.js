/* ============================================================================
 * _probe_b7a_walkthrough.js —— 批 7a CDP 真机走查（T-23 投稿出包落盘 / T-24 清单勾选持久化）
 *
 * 这轮必须证明的四件事（门禁证明不了的）：
 *   ① **产物真落盘，且文件名与清单里显示的那个同值**：清单上的「最终文件名」不是装饰 ——
 *      点出包后磁盘上必须真有这个名字的文件（两处各算一遍就会算出两个值，批 6c CHG-16 的病根）；
 *   ② **产物不进文档列表**：`投稿/` 是输出物，scanTree 扫进来就会污染文档池 / 周报数字；
 *   ③ **勾选刷新后还在**：勾两条 → 出包 → **重载页面**再开面板，勾选与「上次已出包」都还在
 *      （只验内存 = 没验持久化，这是这类需求最容易假绿的地方）；
 *   ④ **正文一个字没动**：整轮走查结束作品正文 md5 与开局基线逐字节相同。
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返回 'none'）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b7a.sh。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9401);
const LIB = argOf('--lib') || '';
const DOC_REL = '正文/第1卷/001-楔子.md';
const TARGET = '走查刊';

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const md5 = (rel) => {
  try { return crypto.createHash('md5').update(fs.readFileSync(path.join(LIB, rel))).digest('hex'); }
  catch (_) { return '(读取失败)'; }
};
/** 库内产物清单（走查要证明「磁盘上真有」，不看 DOM 说了什么） */
function listDir(rel) {
  try { return fs.readdirSync(path.join(LIB, rel)).sort(); } catch (_) { return []; }
}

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

(async () => {
  let list = null, lastErr = null;
  for (let i = 0; i < 12 && !list; i++) {
    try { list = await getJson('http://127.0.0.1:' + PORT + '/json/list'); }
    catch (e) { lastErr = e; await sleep(5000); }
  }
  if (!list) throw lastErr || new Error('/json/list 多次超时');
  const page = (list || []).find((t) => t.type === 'page' && /^file:/.test(String(t.url || '')));
  if (!page) throw new Error('无 file:// page target');
  console.log('page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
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
    while (Date.now() - t0 < (ms || 8000)) { let v; try { v = await ev(expr); } catch (_) { v = undefined; } if (v) return true; await sleep(150); }
    return false;
  }
  const rectOf = async (sel) => {
    const s = String(await ev("(function(){var e=document.querySelector('" + sel + "');if(!e)return JSON.stringify({miss:1});"
      + "var r=e.getBoundingClientRect();return JSON.stringify({w:Math.round(r.width),h:Math.round(r.height)});})()"));
    try { return JSON.parse(s); } catch (_) { return { miss: 1 }; }
  };
  /** 清单快照（唯一取值入口：断言与证据都从这里来） */
  const rowsOf = async () => JSON.parse(String(await ev(
    "(function(){var rows=[].slice.call(document.querySelectorAll('.sub-panel .sub-cl'));"
    + "return JSON.stringify(rows.map(function(n){var cb=n.querySelector('input.cl-check');"
    + "return {k:n.dataset.k||'',label:(n.querySelector('.cl-label')||{}).textContent||'',"
    + "value:(n.querySelector('.cl-value')||{}).textContent||'',checked:!!(cb&&cb.checked)};}));})()")));
  const doneText = async () => String(await ev(
    "(function(){var e=document.querySelector('.sub-panel .sub-done .sd-label');return e?e.textContent:'';})()"));
  const savedText = async () => String(await ev(
    "(function(){var e=document.querySelector('.sub-panel .sub-saved');return e?e.textContent:'';})()"));

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }
  const READY = "typeof openSubmissionPanel === 'function' && typeof submissionPacket === 'function'"
    + " && typeof submissionChecksKey === 'function' && typeof submissionChecksPrune === 'function'"
    + " && typeof submissionChecksMarkDone === 'function' && typeof revealInFolder === 'function'"
    + " && typeof currentRel !== 'undefined' && !!currentRel";
  if (!(await poll(READY, 30000))) {
    console.log('\n[BLOCKED] 投稿面板/勾选纯函数未就绪');
    ws.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（投稿面板 + 勾选纯函数可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  await sleep(300);

  // ★ 指纹基线：整轮走查前后各取一次，用来证「正文什么都没被偷偷改」
  const BASE_MD5 = md5(DOC_REL);

  // ======================================================================
  console.log('\n--- 步 1：库 / 当前文档（出包源与勾选键都要它） ---');
  const boot = JSON.parse(String(await ev("JSON.stringify({rel:currentRel,lib:activeLibId,len:String(currentRaw||'').length})")));
  ok(boot.rel === DOC_REL, '步1-1 首文已打开（lastFile 生效）', 'rel=' + boot.rel);
  ok(boot.lib === 'lib-b7a', '步1-2 激活库 = fixture 库（勾选键第一维）', 'lib=' + boot.lib);
  ok(boot.len > 30, '步1-3 正文已载入', 'len=' + boot.len);
  ok(!fs.existsSync(path.join(LIB, '投稿')), '步1-4 开局库内没有 投稿/ 目录（产物是这一轮的产出，不是 fixture）');

  // ======================================================================
  console.log('\n--- 步 2：打开投稿面板，选「走查刊」（三层模板的第三层：用户级） ---');
  await ev("openSubmissionPanel(); 1");
  ok(await poll("!!document.querySelector('.sub-panel .sub-item')", 10000), '步2-1 面板打开且列出投稿目标（用户级卡被读到）');
  const picked = String(await ev("(function(){var rows=[].slice.call(document.querySelectorAll('.sub-panel .sub-item'));"
    + "for(var i=0;i<rows.length;i++){var n=rows[i].querySelector('.si-name');"
    + "if(n&&n.textContent===" + JSON.stringify(TARGET) + "){rows[i].click();return 'ok';}}return 'miss';})()"));
  ok(picked === 'ok', '步2-2 点中「' + TARGET + '」', picked);
  ok(await poll("!!document.querySelector('.sub-panel .sub-detail')", 8000), '步2-3 详情区展开（②校验 / ③清单 / ④出包）');
  const checkBoxes = Number(await ev("document.querySelectorAll('.sub-panel .sub-checklist input.cl-check').length"));
  ok(checkBoxes >= 5, '步2-4 清单每行有勾选框（T-24 入口在清单里，不另开一个页面）', 'n=' + checkBoxes);
  ok((await doneText()).indexOf('还没出过包') >= 0, '步2-5 首次进来显示「还没出过包」', await doneText());

  // ======================================================================
  console.log('\n--- 步 3：清单上的「最终文件名」= 出包产物的名字（两处同值） ---');
  const rows0 = await rowsOf();
  const fnRow = rows0.filter((r) => r.k === 'fileNameFinal')[0] || {};
  const NAME_ON_LIST = String(fnRow.value || '');
  ok(/^走查库-001-楔子\.txt$/.test(NAME_ON_LIST),
    '步3-1 清单显示收边后的最终文件名（作者留空 → 无尾随 `-`，批 6c CHG-16 在产物侧也成立）',
    JSON.stringify(NAME_ON_LIST));

  // ======================================================================
  console.log('\n--- 步 4：勾选两条（持久化的写入侧） ---');
  const ticked = String(await ev("(function(){var cbs=[].slice.call(document.querySelectorAll('.sub-panel .sub-checklist input.cl-check'));"
    + "if(cbs.length<2)return 'few';cbs[0].checked=true;cbs[0].dispatchEvent(new Event('change',{bubbles:true}));"
    + "cbs[1].checked=true;cbs[1].dispatchEvent(new Event('change',{bubbles:true}));return 'ok';})()"));
  ok(ticked === 'ok', '步4-1 勾上清单里前两条规则', ticked);
  const rows1 = await rowsOf();
  ok(rows1.filter((r) => r.checked).length === 2, '步4-2 DOM 上确实两条已勾', 'n=' + rows1.filter((r) => r.checked).length);
  ok((await ev("document.querySelectorAll('.sub-panel .sub-cl.done').length")) === 2,
    '步4-3 勾过的行有 done 视觉态（不是只改了个布尔值）');
  const keyNow = String(await ev("submissionChecksKey(activeLibId, " + JSON.stringify(TARGET) + ", String(currentRel||''))"));
  ok(keyNow === 'lib-b7a|' + TARGET + '|' + DOC_REL, '步4-4 三维键 = 库|目标|文档（同一家刊投两篇稿不串）', keyNow);

  // ======================================================================
  console.log('\n--- 步 5：★★ 出包 → 磁盘上真有这个文件（门禁证明不了的那一步） ---');
  const clicked = String(await ev("(function(){var b=document.querySelector('.sub-panel .sub-act.primary');"
    + "if(!b)return 'nobtn';b.click();return 'ok';})()"));
  ok(clicked === 'ok', '步5-1 点「出包并保存到投稿目录」', clicked);
  const savedOk = await poll("!!document.querySelector('.sub-panel .sub-saved')", 20000);
  ok(savedOk, '步5-2 面板出现「已保存：…」（主进程回传了落盘结果）');
  const savedTxt = await savedText();
  const savedRel = (savedTxt.match(/已保存：([^\s　]+)/) || [])[1] || '';
  ok(savedRel === '投稿/' + TARGET + '/' + NAME_ON_LIST,
    '步5-3 ★★★ 产物相对路径 = 投稿/<目标>/<清单里那个文件名>（同值）', JSON.stringify(savedRel));
  const files = listDir(path.join('投稿', TARGET));
  ok(files.indexOf(NAME_ON_LIST) >= 0, '步5-4 ★★★ 磁盘上真有这个文件（不是只 toast 了一句）', JSON.stringify(files));
  ok(files.indexOf('投稿信.txt') >= 0, '步5-5 投稿信非空 → 同目录写了 投稿信.txt', JSON.stringify(files));
  let head = '';
  try { head = fs.readFileSync(path.join(LIB, '投稿', TARGET, NAME_ON_LIST), 'utf8').slice(0, 20); } catch (_) { }
  ok(head.length > 0, '步5-6 产物正文非空（内容来自作品正文，不是空文件）', JSON.stringify(head));
  // ★ fixture 正文首行是 `#` 标题，applyIndent 按设计**不缩进标题** ——
  //   要验的是段落行被缩进（第一版拿首字符判，把标题当成了没缩进，是断言写错了不是实现错了）
  let full = '';
  try { full = fs.readFileSync(path.join(LIB, '投稿', TARGET, NAME_ON_LIST), 'utf8'); } catch (_) { }
  ok(full.indexOf('\n　　雨下了三天') >= 0 && full.indexOf('　　# 第一章') < 0,
    '步5-7 ★ 产物正文段落套了「首行缩进：2全角」，标题行按设计不缩进（规则作用在副本上）',
    JSON.stringify(full.split('\n').slice(0, 4)));

  // ======================================================================
  console.log('\n--- 步 6：出包成功后不清空勾选，只盖「上次已出包」 ---');
  const doneAfter = await doneText();
  ok(doneAfter.indexOf('上次已出包') >= 0, '步6-1 状态行变「上次已出包（时间）」', doneAfter);
  const rows2 = await rowsOf();
  ok(rows2.filter((r) => r.checked).length === 2, '步6-2 ★★★ 勾选**没有被清空**（用户下次接着核，不从零开始）',
    'n=' + rows2.filter((r) => r.checked).length);

  // ======================================================================
  console.log('\n--- 步 7：★★ 产物不进文档列表（SKIP_DIRS 含 投稿） ---');
  const flat = JSON.parse(String(await ev("(async function(){var r=await window.api.listTree();"
    + "return JSON.stringify((r&&r.flat?r.flat:[]).map(function(x){return x.rel||x.name||'';}));})()")));
  const inList = flat.filter((r) => String(r).indexOf('投稿/') === 0 || String(r).indexOf(NAME_ON_LIST) >= 0);
  ok(inList.length === 0, '步7-1 ★★★ 文档列表里一条产物都没有（scanTree 跳过了 投稿/）',
    inList.slice(0, 3).join(' ; ') || ('flat=' + flat.length + ' 条'));
  ok(flat.some((r) => String(r) === DOC_REL), '步7-2 反向：真正的正文文档仍在列表里（不是把整个库都跳过了）');

  // ======================================================================
  console.log('\n--- 步 8：真持久化（读主进程 settings，不看渲染层内存） ---');
  // ★ persist 有 400ms 去抖：不能 sleep 一次就读（偶发假红），轮询到键出现为止
  const t0Check = Date.now();
  let hitMs = -1, hitTries = 0;
  const gotCheck = await (async () => {
    for (let i = 1; i <= 20; i++) {
      const v = await ev("(async function(){var s=await window.api.getSettings();"
        + "var m=(s&&s.submissionChecks)||{};return !!(m[" + JSON.stringify(keyNow) + "]);})()");
      if (v === true) { hitMs = Date.now() - t0Check; hitTries = i; return true; }
      await sleep(250);
    }
    return false;
  })();
  // ★ 这个数就是「persist 400ms 去抖 + IPC 往返」的实测上界：观察项靠它才能被关闭
  console.log('  [timing] settings 首次读到该键：' + hitMs + 'ms（第 ' + hitTries + ' 次轮询，间隔 250ms）');
  const persisted = JSON.parse(String(await ev("(async function(){var s=await window.api.getSettings();"
    + "var m=(s&&s.submissionChecks)||{};var k=" + JSON.stringify(keyNow) + ";return JSON.stringify({has:!!m[k],"
    + "entry:m[k]||null, keys:Object.keys(m).length});})()")));
  ok(gotCheck === true && persisted.has === true, '步8-1 ★★★ 勾选真的写进了 settings（主进程侧读得到，不是渲染层内存）',
    JSON.stringify(persisted.entry));
  const entry = persisted.entry || {};
  const flags = Object.keys(entry).filter((k) => k.charAt(0) !== '_' && entry[k] === true);
  ok(flags.length === 2, '步8-2 两条规则都为 true', JSON.stringify(flags));
  ok(Number(entry._at) > 0, '步8-3 带 _at 时间戳（90 天惰性清理的判据）', String(entry._at));
  ok(Number(entry._doneAt) > 0, '步8-4 带 _doneAt（出包时间，UI 用它显示「上次已出包」）', String(entry._doneAt));

  // ======================================================================
  console.log('\n--- 步 9：★★★ 刷新页面后勾选还在（这条才是 T-24 的验收点） ---');
  await ev('location.reload(); 1');
  await sleep(1200);
  try { await send('Runtime.enable', {}); } catch (_) { }
  const back = await poll(READY, 40000);
  ok(back, '步9-1 重载后 renderer 重新就绪');
  if (back) {
    await sleep(500);
    await ev("openSubmissionPanel(); 1");
    await poll("!!document.querySelector('.sub-panel .sub-item')", 10000);
    await ev("(function(){var rows=[].slice.call(document.querySelectorAll('.sub-panel .sub-item'));"
      + "for(var i=0;i<rows.length;i++){var n=rows[i].querySelector('.si-name');"
      + "if(n&&n.textContent===" + JSON.stringify(TARGET) + "){rows[i].click();return 1;}}return 0;})()");
    await poll("!!document.querySelector('.sub-panel .sub-detail')", 8000);
    const rows3 = await rowsOf();
    ok(rows3.filter((r) => r.checked).length === 2,
      '步9-2 ★★★ 刷新后两条勾选仍是勾上的（持久化生效，不是只活在这一次会话）',
      'n=' + rows3.filter((r) => r.checked).length);
    const doneReload = await doneText();
    ok(doneReload.indexOf('上次已出包') >= 0, '步9-3 刷新后仍显示「上次已出包」', doneReload);
    // 重置清单：只清这一条三维键
    const rst = String(await ev("(function(){var b=[].slice.call(document.querySelectorAll('.sub-panel .sub-done .sub-act'))"
      + ".filter(function(n){return n.textContent==='重置清单';})[0];if(!b)return 'nobtn';b.click();return 'ok';})()"));
    ok(rst === 'ok', '步9-4 有「重置清单」按钮', rst);
    await sleep(400);
    const rows4 = await rowsOf();
    ok(rows4.filter((r) => r.checked).length === 0, '步9-5 重置后勾选清零（且不动别的文档/目标）',
      'n=' + rows4.filter((r) => r.checked).length);
    ok(fs.existsSync(path.join(LIB, '投稿', TARGET, NAME_ON_LIST)),
      '步9-6 重置清单**不删产物**（勾选是核对进度，产物是交付物）');
  }

  // ======================================================================
  console.log('\n--- 步 10：★ 整轮跑完，作品正文一个字节都没变 ---');
  ok(md5(DOC_REL) === BASE_MD5, '步10-1 ★★★ 正文 md5 == 开局基线（②③④ 只生成副本，从不回写正文）',
    BASE_MD5.slice(0, 8) + ' → ' + md5(DOC_REL).slice(0, 8));
  const docTxt = fs.readFileSync(path.join(LIB, DOC_REL), 'utf8');
  ok(docTxt.indexOf('　　') < 0, '步10-2 正文里没有被塞进全角缩进（缩进只加在副本上）');

  // ======================================================================
  console.log('\n--- 步 11：★★ CHG-17 卡要求 pdf → 按钮置灰，且绕过 UI 也拒（双保险） ---');
  await ev("openSubmissionPanel(); 1");
  await poll("!!document.querySelector('.sub-panel .sub-item')", 10000);
  const pickPdf = String(await ev("(function(){var rows=[].slice.call(document.querySelectorAll('.sub-panel .sub-item'));"
    + "for(var i=0;i<rows.length;i++){var n=rows[i].querySelector('.si-name');"
    + "if(n&&n.textContent==='无楷刊'){rows[i].click();return 'ok';}}return 'miss';})()"));
  ok(pickPdf === 'ok', '步11-1 面板里选得到要求 pdf 的那张卡（用户自建卡的路径）', pickPdf);
  await poll("!!document.querySelector('.sub-panel .sub-detail')", 8000);
  const dis = await ev("(function(){var b=document.querySelector('.sub-panel .sub-act.primary');"
    + "return b?(b.disabled?'disabled':'enabled'):'nobtn';})()");
  ok(dis === 'disabled', '步11-2 ★★★ 出包按钮 disabled（不是点完报错，是根本不给点）', String(dis));
  const warn = String(await ev("(function(){var e=document.querySelector('.sub-panel .sub-warn');return e?e.textContent:'';})()"));
  ok(warn.indexOf('pdf') >= 0 && warn.indexOf('导出为 PDF') >= 0,
    '步11-3 提示点名 pdf 并指向既有「导出为 PDF」入口（用户知道该走哪条路）', warn.slice(0, 56));
  const bypass = String(await ev("(async function(){var r=await window.api.novelSubmissionPacket("
    + "{libId:activeLibId,target:'无楷刊',fileName:'绕过.pdf',format:'txt',text:'x',letter:''});"
    + "return JSON.stringify({ok:r&&r.ok,code:r&&r.code,msg:r&&r.message});})()"));
  ok(/"ok":false/.test(bypass) && /400/.test(bypass),
    '步11-4 ★★★ 绕过 UI 直接调通道 → 400（置灰是体验，通道拒绝才是底线）', bypass.slice(0, 90));
  ok(listDir('投稿').indexOf('无楷刊') < 0,
    '步11-5 被拒后磁盘上没有 投稿/无楷刊（拒绝先于落盘，不是「先写再报错」）', JSON.stringify(listDir('投稿')));

  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  ws.close();
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.log('\n[FATAL] ' + ((e && e.stack) || e));
  process.exitCode = 2;
});
