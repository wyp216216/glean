/* _probe_v218_m8.js —— v2.18 M8 真机探针：签名与回退（阶段三）
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile（D:/... 形式）；输出重定向到文件；
 *       末尾显式 ws.close() + process.exit（WS 是活跃句柄，不主动退会永久挂着）。
 *   ★ 端口 9339（与 M6 探针 9337 / M7 探针 9338 错开，绝不抢口）。
 *
 * 覆盖范围（对应 M8 开工前清单 §4 G）：
 *   A 入口与弹窗未变 + 顶部出现「回退内置基线」按钮，且**有云端缓存时可见**
 *   B 前提态（四段式）：来源=云端缓存 / 状态行追加签名状态（假缓存无签名 →「未签名」）
 *   C ★ 点回退 → **内联二次确认条**出现（且全程无审批卡、无工具卡）→ 点「取消」→ 状态不变
 *   D ★ 再点回退 → 点「确认回退」→ 来源回「内置基线」+ 状态回「尚未同步」+ 按钮自动隐藏
 *       —— reset 是**免审**通道：全程不得出现审批卡，也不得出现工具卡（它不是工具调用）
 *   E 复原（关弹窗 / 无审批残留 / 无工具卡 / 无 dirty）
 *
 * ★ 为什么本探针**不测签名成功路径**：那需要真网 + 真私钥（危险分支）。
 *   按既有纪律「危险分支用注入接缝在门禁里覆盖成功路径，两路证据互补」——
 *   签名/内容真验的成功路径由门禁 F3 段（生成临时密钥对 + 注入 opts.pubKey）承担；
 *   真机只证「回退这条路走得通、且回退没有绕开任何该守的闸门」。
 */
'use strict';

const http = require('http');

const CDP_PORT = 9339;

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
  // 等 CDP 就绪（重试 12 次 × 5s —— 索引 pass 阻塞 CDP 转发，单次 5s 不够）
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

  // 弹窗内常用取值（★ 这个常量**自带 return** —— 绝不能再 `ST + "..."` 拼接，
  //   追加的代码在 return 之后 = 死代码。M7 首发版踩过这个坑，见 M7 交付包 §3。）
  const ST = "var wrap=document.querySelector('.cloud-wrap');"
    + "var rb=document.querySelector('.cloud-reset');"
    + "var status=document.querySelector('.cloud-status');"
    + "var src=document.querySelector('.cloud-src');"
    + "var box=document.querySelector('.cloud-reset-box');"
    + "var cb=document.querySelector('#cloud-reset-confirm');"
    + "var ap=document.getElementById('approve-mask');"
    + "return {hasWrap:!!wrap,"
    + " reset:!!rb, resetHidden: rb?rb.classList.contains('hidden'):null,"
    + " resetTxt: rb?rb.textContent:'',"
    + " status: status?status.textContent:'', src: src?src.textContent:'',"
    + " boxChildren: box?box.children.length:-1,"
    + " confirm: cb?{ visible: cb.getBoundingClientRect().height>0,"
    + "   okTxt: (cb.querySelector('.link-btn.danger')||{}).textContent||'',"
    + "   cancelTxt: (cb.querySelectorAll('.link-btn')[1]||{}).textContent||'' } : null,"
    + " apHidden: ap?ap.classList.contains('hidden'):true,"
    + " toolCards: document.querySelectorAll('.ai-tool').length};";

  await ev("(function(){ try{ setAiPaneState('expanded'); }catch(_){} return 1; })()");
  await sleep(600);

  // ======================================================================
  console.log('\n===== A. 入口与弹窗（阶段三不改入口） =====');
  const A = await evj("var box=document.getElementById('ai-acts'); if(!box) return {has:false};"
    + "var items=box.querySelectorAll('.ai-act'); var last=items[items.length-1];"
    + "return {has:true, n:items.length, act:last?last.dataset.act:'', title:last?last.title:'', visible:box.getBoundingClientRect().width>0};");
  ok(A.has === true && A.visible === true, 'A1 活动栏在展开态可见');
  ok(A.n === 8 && A.act === 'cloud', 'A2 仍是第 8 入口 cloud（阶段三不加新入口）', 'n=' + A.n + ' act=' + A.act);
  ok(A.title === '云端目录', 'A3 入口 title 未漂移', A.title);
  await ev("(function(){ var b=document.getElementById('ai-acts').querySelectorAll('.ai-act'); b[b.length-1].click(); return 1; })()");
  await sleep(1100);
  const A4 = await evj("var m=document.getElementById('modal-mask');"
    + "return {maskHidden:m?m.classList.contains('hidden'):true, hasWrap:!!document.querySelector('.cloud-wrap')};");
  ok(A4.maskHidden === false && A4.hasWrap === true, 'A4 点击后共享大弹窗打开（复用既有 openModal）');

  // ======================================================================
  console.log('\n===== B. 前提态（四段式）：有云端缓存 + 签名状态如实 =====');
  const B0 = await evj(ST);
  console.log('  · 读原态：src=' + B0.src + ' status=' + B0.status + ' resetHidden=' + B0.resetHidden);
  const Bcat = await ev("(function(){ return (window.api&&window.api.cloudCatalog)?window.api.cloudCatalog():null; })()");
  const Bc = Bcat || {};
  // 建立前提：bash 侧在起 app 前已预置一份假云端缓存（index.json 带 syncedAt、无 sigStatus）
  ok(Bc.syncedAt > 0 && Bc.source === 'cache', 'B1 ★ 前提成立：catalog 读到云端缓存（bash 预置的假缓存）',
    'source=' + Bc.source + ' syncedAt=' + Bc.syncedAt);
  ok(Bc.signed === false && Bc.sigAlg === '', 'B2 ★ 前提成立：该缓存**未签名**（M8 前写下的老缓存口径）',
    'signed=' + Bc.signed + ' alg=' + JSON.stringify(Bc.sigAlg));
  ok(B0.src.indexOf('云端缓存') >= 0, 'B3 来源行如实标「云端缓存」', B0.src);
  ok(B0.status.indexOf('上次同步：') === 0 && B0.status.indexOf('未签名') >= 0,
    'B4 ★★ 状态行追加签名状态（「未签名」）—— M8 新增的签名状态显示', B0.status);
  ok(B0.reset === true && B0.resetHidden === false, 'B5 ★★ 有云端缓存时「回退内置基线」按钮可见');
  ok(B0.resetTxt === '回退内置基线', 'B6 按钮文案未漂移', B0.resetTxt);
  ok(B0.boxChildren === 0, 'B7 未点击时确认条容器为空（不占位）');
  ok(B0.toolCards === 0, 'B8 前提态无任何工具卡');

  // ======================================================================
  console.log('\n===== C. ★ 点回退 → 内联二次确认条 → 取消 → 状态不变 =====');
  await ev("(function(){ var r=document.querySelector('.cloud-reset'); if(r) r.click(); return 1; })()");
  await sleep(500);
  const C1 = await evj(ST);
  ok(C1.confirm !== null && C1.confirm.visible === true, 'C1 ★★ 点回退 → 出现二次确认条（可见）');
  ok(C1.confirm && /确定回退|回退/.test(C1.confirm.okTxt), 'C2 确认条有「确认回退」按钮', C1.confirm ? C1.confirm.okTxt : '');
  ok(C1.confirm && C1.confirm.cancelTxt === '取消', 'C3 确认条有「取消」按钮', C1.confirm ? C1.confirm.cancelTxt : '');
  ok(C1.apHidden === true, 'C4 ★★ 回退**不弹审批卡**（它是免审通道，不是工具调用）');
  ok(C1.toolCards === 0, 'C5 ★★ 回退**不产生工具卡**（没走注册表工具 → 不该有审计卡）');
  const C1cat = await ev("(function(){ return window.api.cloudCatalog(); })()");
  ok(C1cat && C1cat.source === 'cache', 'C6 确认条弹出时缓存**尚未**被删（决定了才动手）', C1cat ? C1cat.source : '');

  await ev("(function(){ var b=document.querySelectorAll('#cloud-reset-confirm .link-btn'); if(b[1]) b[1].click(); return 1; })()");
  await sleep(600);
  const C2 = await evj(ST);
  ok(C2.confirm === null && C2.boxChildren === 0, 'C7 ★ 点「取消」→ 确认条消失、容器回到空');
  ok(C2.src === B0.src && C2.status === B0.status, 'C8 ★★ 取消后状态**不变**（来源与状态行逐字相同）', C2.src + ' | ' + C2.status);
  const C2cat = await ev("(function(){ return window.api.cloudCatalog(); })()");
  ok(C2cat && C2cat.source === 'cache' && C2cat.syncedAt > 0, 'C9 ★★ 取消后缓存**仍在**（没删 —— 取消是真取消）');

  // ======================================================================
  console.log('\n===== D. ★ 确认回退 → 回落内置基线（免审、无工具卡） =====');
  await ev("(function(){ var r=document.querySelector('.cloud-reset'); if(r) r.click(); return 1; })()");
  await sleep(400);
  const D0 = await evj(ST);
  ok(D0.confirm !== null && D0.confirm.visible === true, 'D1 再次点回退 → 确认条再次出现');
  await ev("(function(){ var b=document.querySelector('#cloud-reset-confirm .link-btn.danger'); if(b) b.click(); return 1; })()");
  await sleep(1400);
  const D1 = await evj(ST);
  ok(D1.apHidden === true, 'D2 ★★ 确认回退全程无审批卡（降权/清理一律免审）');
  ok(D1.toolCards === 0, 'D3 ★★ 确认回退全程无工具卡（不是工具调用 → 不参与审批与工具卡时间线）');
  ok(D1.src.indexOf('内置基线') >= 0, 'D4 ★★ 来源回「内置基线」', D1.src);
  ok(D1.status.indexOf('尚未同步') >= 0, 'D5 ★★ 状态行回「尚未同步」（签名状态随之消失 —— 不再显示「未签名」）', D1.status);
  ok(D1.status.indexOf('未签名') < 0, 'D6 回退后不再残留「未签名」字样（无缓存时不该有签名状态）', D1.status);
  ok(D1.resetHidden === true, 'D7 ★★ 回退后按钮自动隐藏（已是内置基线就没有可回退的东西）');
  const Dcat = await ev("(function(){ return window.api.cloudCatalog(); })()");
  ok(Dcat && Dcat.source === 'builtin' && Dcat.syncedAt === 0, 'D8 ★★ catalog 如实回落（source=builtin / syncedAt=0）',
    Dcat ? (Dcat.source + '/' + Dcat.syncedAt) : '');
  ok(Dcat && Dcat.signed === false && Dcat.sigAlg === '', 'D9 ★ 回退后签名状态清空（signed=false / sigAlg 空）');
  const Dcards = await evj("return {n:document.querySelectorAll('.cloud-card').length,"
    + " secs:Array.prototype.map.call(document.querySelectorAll('.cloud-sec'),function(s){return s.dataset.kind;}).join(',')};");
  ok(Dcards.n === 6 && Dcards.secs === 'expert,skill,connector', 'D10 回退后仍是内置基线 6 张卡 + 三分区',
    'cards=' + Dcards.n + ' secs=' + Dcards.secs);

  // ======================================================================
  console.log('\n===== E. 复原 =====');
  await ev("(function(){ try{ if(approveState) approveClose(); }catch(_){} try{ closeModal(); }catch(_){}"
    + "try{ aiToolEndRound(); aiToolResetRound(); }catch(_){} var lg=document.getElementById('ai-log'); if(lg) lg.innerHTML='';"
    + "try{ aiLogEmpty(); }catch(_){} var ta=document.getElementById('ai-input'); if(ta){ta.value='';}"
    + "try{ updateImgSyntaxHint(); }catch(_){} return 1; })()");
  await sleep(1200);
  const H = await evj("var am=document.getElementById('approve-mask');"
    + "return {maskHidden:document.getElementById('modal-mask').classList.contains('hidden'),"
    + " apHidden:am?am.classList.contains('hidden'):true, wrap:document.querySelectorAll('.cloud-wrap').length,"
    + " toolCards:document.querySelectorAll('.ai-tool').length, confirmLeft:document.querySelectorAll('#cloud-reset-confirm').length,"
    + " dirty:!!dirty, inReview:inReview()};");
  ok(H.maskHidden === true, 'E1 共享弹窗已关（过了 ~240ms 关闭动画窗）');
  ok(H.apHidden === true, 'E2 审批层已关');
  ok(H.wrap === 0, 'E3 弹窗内容已随弹层卸载');
  ok(H.toolCards === 0, 'E4 无工具卡残留');
  ok(H.confirmLeft === 0, 'E5 无确认条残留');
  ok(H.inReview === false, 'E6 未误入审阅态');
  ok(H.dirty === false, 'E7 无 dirty 残留');

  console.log('\n================ 汇总 ================');
  console.log('M8 探针：pass=' + pass + ' fail=' + fail);
  // 收尾：关 WS 并显式退出（输出已重定向到文件 → 同步写不丢）；
  //   ★ WS 是活跃句柄 —— 只靠「自然收尾」node 会永久挂着不退
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
