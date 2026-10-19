/* ============================================================================
 * _probe_b8d_walkthrough.js —— 批 8d CDP 真机走查（C5：清单弹窗的「取消」必须真的取消）
 *
 * 为什么必须有这一轮：
 *   门禁 G7~G10 全是**源码字符串**判据 —— 它能证明 `if (!go) return false;` 写在文件里，
 *   但证不了下面这些只有活体能答的事：
 *     ① 清单弹窗**真的画出来了**（不是 hidden、标题对、条目真的有「本次有 N 处」）；
 *     ② 点「取消」之后 `exportOffice` 的 promise **真的 resolve 成 false**、目录**真的没多文件**；
 *     ③ 点遮罩关掉同样；点「继续导出」才**真的**生成 `-导出.pptx` 且 toast 带页数；
 *     ④ 弹窗里那句「（第3页 …）」在**真机 UI 上**也是第3页（顺手复核 where 页码那处修复）。
 *   主理人复核退回的就是「返回值被丢弃」，那种缺陷**门禁绿、用户却丢文件**，正需要这一轮。
 *
 * ⚠ 一个重要实测发现（不是假设，是跑出来的）：
 *   `openModal` 的关闭路径实际只有**两条**——cancel 按钮 click、mask click
 *   （`modal-input` 上那个 Escape 监听只在 input 可见时挂得上，本弹窗没有 input）。
 *   文档级 ESC 收口走的是 `closeThemePanel()`，而它判 `themePanelOpen()`（主题面板专用），
 *   对本弹窗是空操作 → **ESC 不会关闭降级清单弹窗**。
 *   所以 C5d 只断「ESC 之后零导出」这条安全性质（无论关不关都不许导出），
 *   ESC 到底关没关，作为**读数如实打印**，不当成期望值钉住 ——
 *   把当前行为钉成「通过标准」是批 8c B9 踩过的坑（把错误建议当成期望）。
 *
 * ★ 取值纪律：poll() 返回布尔不是取值，取值一律再 ev 一次。
 * ★ 环境纪律：只杀本批进程树（见 _launch_b8d.sh），端口 9451，profile/库全部隔离。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b8d.sh。
 * ========================================================================== */
'use strict';
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9451);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

const REL = '笔记/季度.md';
const DIR = '笔记';
const PPTX = '季度-导出.pptx';

// ---------- 页面侧小工具（每次重算，不依赖上次读数） ----------
const MASK_OPEN = "(function(){var m=document.getElementById('modal-mask');"
  + "return !!m && !m.classList.contains('hidden');})()";
const MASK_HIDDEN = "(function(){var m=document.getElementById('modal-mask');"
  + "return !!m && m.classList.contains('hidden');})()";
const CLEAR_TOAST = "(function(){[].slice.call(document.querySelectorAll('.toast-item'))"
  + ".forEach(function(n){n.remove();}); return 1;})()";
// ★ 注意：CDP 的 returnByValue 会把数组直接还原成 JS 数组，
//   所以这里**自己 JSON.stringify**，取值侧统一 JSON.parse —— 否则 String(array) 是 "a,b"。
const TOASTS = "(function(){return JSON.stringify([].slice.call(document.querySelectorAll('.toast-item'))"
  + ".map(function(n){return String(n.textContent||'');}));})()";

/** 发起一次导出，把 promise 的结果收进 window.__c5res（用字符串，避免 false 被 poll 当成「还没好」） */
function startExport(rel, fmt) {
  return "(function(){window.__c5res='';window.__c5state='pending';"
    + 'var p=exportOffice(' + JSON.stringify(rel) + ',' + JSON.stringify(fmt) + ');'
    + "if(!p||typeof p.then!=='function'){window.__c5state='notpromise';return 'notpromise';}"
    + "p.then(function(v){window.__c5res=String(v);window.__c5state='done';},"
    + "function(e){window.__c5res='ERR:'+((e&&e.message)||e);window.__c5state='done';});"
    + "return 'started';})()";
}

(async () => {
  const P = await kit.connect({ port: PORT });
  const ev = P.ev, poll = P.poll, rectOf = P.rectOf, textOf = P.textOf;
  await P.send('Runtime.enable', {});

  const dirNow = () => L.list(DIR).filter((n) => n.endsWith('.pptx'));
  const relNow = () => L.exists(DIR + '/' + PPTX);

  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }

  const READY = "typeof exportOffice === 'function' && typeof openModal === 'function'"
    + " && typeof closeModal === 'function'";
  ok(await poll(READY, 20000), 'P1 页面就绪：exportOffice / openModal / closeModal 都在全局');
  if (!(await ev(READY))) throw new Error('页面未就绪 → 中止');

  ok(L.exists(REL), 'P2 fixture 在库（' + REL + '）');
  ok(dirNow().length === 0, 'P3 基线：目录里还没有任何 .pptx 产物', J(dirNow()));

  // ==========================================================================
  // C5a 清单弹窗真的出现，内容带「本次计数 + 页码」
  // ==========================================================================
  console.log('\n== C5a 点导出 → 清单弹窗出现 ==');
  await ev(CLEAR_TOAST);
  ok(String(await ev(startExport(REL, 'pptx'))) === 'started', 'C5a1 exportOffice 已发起（返回 promise）');
  const opened = await poll(MASK_OPEN, 20000);
  ok(opened, 'C5a2 ★ #modal-mask 可见（不是 hidden）—— 清单真的画到了屏幕上');
  if (!opened) {
    // ★ 弹窗没出现时，后面每一条都要**显式判红**，不能让它们因为「读不到东西」而静默算过。
    for (const lb of ['C5a4 标题', 'C5a5 动态计数', 'C5a6 表格计数', 'C5a7 页码真实性',
      'C5a8 pptx 专属条目', 'C5a9 取消按钮可见', 'C5a10 取消文案', 'C5a11 未写盘']) {
      ok(false, lb + ' —— 弹窗没出现，本条无法验证（不做空转通过）');
    }
    throw new Error('清单弹窗未出现 → 中止（后续 C5b~C5e 全部依赖它）');
  }

  const title = String(await ev("String(document.getElementById('modal-title').textContent||'')"));
  ok(title === '导出为 PowerPoint', 'C5a4 ★ 弹窗标题 === 「导出为 PowerPoint」', J(title));

  const items = JSON.parse(String(await ev("JSON.stringify([].slice.call(document.querySelectorAll('#modal-body .office-degrade-list li'))"
    + ".map(function(n){return String(n.textContent||'');}))")));
  const countItems = items.filter((s) => /本次有\s*\d+\s*处/.test(s));
  ok(countItems.length >= 4, 'C5a5 ★ 清单带**本次动态计数**（「本次有 N 处X（第Y页 …）」至少 4 条）',
    'n=' + countItems.length + ' ' + J(countItems));
  ok(countItems.some((s) => /本次有\s*1\s*处表格/.test(s)), 'C5a6 ★ 表格计数 1（第2页那条）',
    J(countItems.filter((s) => /表格/.test(s))));
  ok(countItems.some((s) => /第3页/.test(s)) && countItems.some((s) => /第2页/.test(s)),
    'C5a7 ★★ 页码在真机 UI 上也是真的（同时出现「第2页」与「第3页」—— 顺手复核 where 修复）',
    J(countItems));
  ok(items.some((s) => /版式与母版/.test(s)), 'C5a8 ★ pptx 专属静态条目在（版式与母版），没混进 docx 那份');

  const cancelRect = JSON.parse(String(await ev("(function(){var b=document.getElementById('modal-cancel');"
    + "if(!b)return JSON.stringify({miss:1});var r=b.getBoundingClientRect();"
    + "return JSON.stringify({w:Math.round(r.width),h:Math.round(r.height),"
    + "t:String(b.textContent||''),hidden:b.classList.contains('hidden')});})()")));
  ok(cancelRect.w > 0 && cancelRect.h > 0 && !cancelRect.hidden,
    'C5a9 ★★★ 有**可见的**取消按钮（rect>0 且没 hidden）—— 用户不用靠猜 X/ESC',
    J(cancelRect));
  ok(String(cancelRect.t || '').trim() === '取消', 'C5a10 ★ 取消按钮文案是「取消」', J(cancelRect.t));

  const filesAfterOpen = dirNow();
  ok(filesAfterOpen.length === 0, 'C5a11 ★★ 只弹窗、**还没写盘**（dryRun + 等确认）', J(filesAfterOpen));

  // ==========================================================================
  // C5b 点「取消」→ 零导出、零写盘、无成功 toast
  // ==========================================================================
  console.log('\n== C5b 点「取消」→ 必须什么都不发生 ==');
  await ev("(function(){document.getElementById('modal-cancel').click();return 1;})()");
  ok(await poll("window.__c5state==='done'", 20000), 'C5b1 exportOffice 的 promise 已 settle（没卡住）');
  const resCancel = String(await ev('String(window.__c5res)'));
  ok(resCancel === 'false', 'C5b2 ★★★ 取消后 exportOffice 返回 **false**（返回值被尊重了）', J(resCancel));
  ok(await poll(MASK_HIDDEN, 8000), 'C5b3 弹窗已关闭（mask 回到 hidden）');
  await P.frame();
  ok(dirNow().length === 0, 'C5b4 ★★★ 取消后目录里**没有** .pptx 产物（零导出）', J(dirNow()));
  ok(!relNow(), 'C5b5 ★★★ `' + PPTX + '` 不存在（用户以为自己取消了，就真的没有文件）');
  const toastCancel = JSON.parse(String(await ev(TOASTS)));
  ok(!toastCancel.some((s) => /已导出/.test(s)), 'C5b6 ★★ 没有「已导出」toast', J(toastCancel));

  // ==========================================================================
  // C5c 点遮罩 → 同样零导出
  // ==========================================================================
  console.log('\n== C5c 点遮罩关闭 → 同样必须零导出 ==');
  await ev(CLEAR_TOAST);
  ok(String(await ev(startExport(REL, 'pptx'))) === 'started', 'C5c1 再次发起导出');
  ok(await poll(MASK_OPEN, 20000), 'C5c2 清单弹窗再次出现');
  await ev("(function(){var m=document.getElementById('modal-mask');"
    + "m.dispatchEvent(new MouseEvent('click',{bubbles:true}));return 1;})()");
  ok(await poll("window.__c5state==='done'", 20000), 'C5c3 promise 已 settle');
  const resMask = String(await ev('String(window.__c5res)'));
  ok(resMask === 'false', 'C5c4 ★★★ 点遮罩关闭后返回 **false**（三条关闭路径都是 closeModal(null)）', J(resMask));
  await P.frame();
  ok(dirNow().length === 0, 'C5c5 ★★★ 点遮罩关闭后仍**没有** .pptx 产物', J(dirNow()));
  const toastMask = JSON.parse(String(await ev(TOASTS)));
  ok(!toastMask.some((s) => /已导出/.test(s)), 'C5c6 ★★ 没有「已导出」toast', J(toastMask));

  // ==========================================================================
  // C5d ESC —— 只断「零导出」这条安全性质；关没关如实打印（见文件头说明）
  // ==========================================================================
  console.log('\n== C5d ESC → 安全性质：无论关不关，都不许导出 ==');
  ok(String(await ev(startExport(REL, 'pptx'))) === 'started', 'C5d1 再次发起导出');
  ok(await poll(MASK_OPEN, 20000), 'C5d2 清单弹窗再次出现');
  await ev("(function(){document.dispatchEvent(new KeyboardEvent('keydown',"
    + "{key:'Escape',bubbles:true,cancelable:true}));return 1;})()");
  await P.frame();
  await new Promise((r) => setTimeout(r, 400));
  const maskAfterEsc = String(await ev(MASK_OPEN)) === 'true';
  const stateAfterEsc = String(await ev('String(window.__c5state)'));
  console.log('  [读数] ESC 之后：mask 仍可见=' + maskAfterEsc + ' / export 状态=' + stateAfterEsc
    + '（注：本弹窗没有 input，文档级 ESC 收口只认主题面板 → ESC 不关闭通用弹窗）');
  ok(dirNow().length === 0, 'C5d3 ★★★ ESC 之后**没有** .pptx 产物（安全性质：关不关都不许导出）', J(dirNow()));
  ok(String(await ev('String(window.__c5res)')) !== 'true', 'C5d4 ★★★ ESC 之后 export 没有 resolve 成 true');
  // 收尾：把还开着的弹窗关掉，别把这状态留给下一条
  if (maskAfterEsc) {
    await ev("(function(){var b=document.getElementById('modal-cancel');if(b)b.click();return 1;})()");
    await poll(MASK_HIDDEN, 8000);
  }
  ok(await poll(MASK_HIDDEN, 8000), 'C5d5 收尾：弹窗已关（不影响后续步骤）');

  // ==========================================================================
  // C5e 点「继续导出」→ 才真的生成文件、命名 -导出.pptx、toast 带页数
  // ==========================================================================
  console.log('\n== C5e 点「继续导出」→ 文件生成 + 命名 + toast ==');
  await ev(CLEAR_TOAST);
  ok(String(await ev(startExport(REL, 'pptx'))) === 'started', 'C5e1 再次发起导出');
  ok(await poll(MASK_OPEN, 20000), 'C5e2 清单弹窗再次出现');
  const okRect = JSON.parse(String(await ev("(function(){var b=document.getElementById('modal-ok');"
    + "var r=b.getBoundingClientRect();return JSON.stringify({w:Math.round(r.width),"
    + "t:String(b.textContent||'')});})()")));
  ok(okRect.w > 0 && String(okRect.t).trim() === '继续导出', 'C5e3 确认按钮可见且文案「继续导出」', J(okRect));
  await ev("(function(){document.getElementById('modal-ok').click();return 1;})()");
  ok(await poll("window.__c5state==='done'", 25000), 'C5e4 导出流程跑完');
  const resOk = String(await ev('String(window.__c5res)'));
  ok(resOk === 'true', 'C5e5 ★★★ 点「继续导出」才返回 **true**', J(resOk));
  await P.frame();
  const after = dirNow();
  ok(after.length === 1 && after[0] === PPTX, 'C5e6 ★★★ 生成 1 个产物且命名「' + PPTX + '」（原名-导出.pptx）', J(after));
  const bytes = L.exists(DIR + '/' + PPTX) ? require('fs').statSync(path.join(LIB, DIR, PPTX)).size : 0;
  ok(bytes > 4000, 'C5e7 ★ 产物非空且像个真 pptx（>4000 字节）', bytes + ' 字节');
  const toastOk = JSON.parse(String(await ev(TOASTS)));
  ok(toastOk.some((s) => /已导出/.test(s) && /PPTX/.test(s) && /页/.test(s)),
    'C5e8 ★★ toast 带「已导出 …（PPTX，N 页）」', J(toastOk));

  // ==========================================================================
  // C6 docx 那处同款写法（批 5 就存在）也守住了：点遮罩 → 零导出
  // ==========================================================================
  console.log('\n== C6 docx 分支同样尊重取消（批 5 同款写法，本批一起修）==');
  await ev(CLEAR_TOAST);
  const docxBefore = L.list(DIR).length;
  const pptxBefore = dirNow().length;
  ok(docxBefore === pptxBefore + 1, 'C6a0 基线：目录里只有 1 个 pptx（上一步生成的），没有 docx',
    J(L.list(DIR)));
  ok(String(await ev(startExport(REL, 'docx'))) === 'started', 'C6a1 发起 docx 导出');
  const docxModal = await poll("(function(){var m=document.getElementById('modal-mask');"
    + "var t=String(document.getElementById('modal-title').textContent||'');"
    + "return !!m && !m.classList.contains('hidden') && /Office/.test(t);})()", 20000);
  ok(docxModal, 'C6a2 docx 的一次性告知弹窗出现（officeExportHintShown 缺席）');
  if (docxModal) {
    await ev("(function(){var m=document.getElementById('modal-mask');"
      + "m.dispatchEvent(new MouseEvent('click',{bubbles:true}));return 1;})()");
    ok(await poll("window.__c5state==='done'", 20000), 'C6a3 promise 已 settle');
    const resDocx = String(await ev('String(window.__c5res)'));
    ok(resDocx === 'false', 'C6a4 ★★★ docx 点遮罩关闭后返回 **false**（同款缺陷也修了）', J(resDocx));
    await P.frame();
    ok(L.list(DIR).length === docxBefore, 'C6a5 ★★★ docx 取消后目录文件数不变（零导出）',
      docxBefore + ' → ' + L.list(DIR).length);
    const toastDocx = JSON.parse(String(await ev(TOASTS)));
    ok(!toastDocx.some((s) => /已导出/.test(s)), 'C6a6 ★★ 没有「已导出」toast', J(toastDocx));
  } else {
    ok(false, 'C6a3 docx 弹窗没出现 → 后续 C6a4~a6 直接判红（不在「没弹窗」的前提下空转通过）');
    ok(false, 'C6a4 docx 取消路径未能验证');
    ok(false, 'C6a5 docx 取消路径未能验证');
    ok(false, 'C6a6 docx 取消路径未能验证');
  }

  // ==========================================================================
  // 收尾：库只多了那一个 pptx，原 md 一字未改
  // ==========================================================================
  console.log('\n== 收尾 ==');
  const mdNow = L.read(REL);
  ok(mdNow.indexOf('# 季度复盘') === 0 && mdNow.indexOf('#### 深层标题一') > 0,
    'Z1 原 md 未被回写（导出是单向的）');
  ok(L.list(DIR).length === 2, 'Z2 目录里恰好 2 个文件：原 md + 1 个 pptx', J(L.list(DIR)));

  const r = T.done(P);
  setTimeout(() => process.exit(r.fail ? 1 : 0), 400);
})().catch((e) => {
  console.log('\n[PROBE ERROR] ' + ((e && e.stack) || e));
  T.done(null);
  setTimeout(() => process.exit(2), 400);
});
