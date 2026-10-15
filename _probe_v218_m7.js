/* _probe_v218_m7.js —— v2.18 M7 真机探针：云端目录阶段二（条目信任层 + 接审批）
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile（D:/... 形式）；输出重定向到文件；
 *       末尾显式 ws.close() + process.exit（WS 是活跃句柄，不主动退会永久挂着）。
 *   ★ 端口 9338（与 M6 探针的 9337 / M5 的 9336 错开，绝不抢口）。
 *
 * 覆盖：
 *   A 入口与弹窗（活动栏第 8 入口仍是「云端目录」；点击打开共享大弹窗）
 *   B 阶段二结构（顶部「已启用 N 项」计数 + 每张条目卡新增「启用」按钮）
 *   C 前提态（四段式：读原态 → 建立前提[忘掉全部信任] → 断言前提成立 → 才进入测量）
 *   D ★ 启用 → **必弹审批卡**（工具=启用云端条目 / 档位=写入 / 风险徽标如实不谎报「个文件」）
 *       → 点「拒绝」→ 状态**不变**（未启用、按钮仍是「启用」）
 *   E ★ 端到端：启用 → 「允许一次」→ 已启用 1 项 + 卡片 .on + 按钮变「停用」+ 快照落盘正确键
 *   F ★ 降权免审：点「忘掉全部信任」→ 计数回 0 且**全程不弹**审批卡（拍板 D1）
 *   G ★ 降权免审（单条）：再启用一次 → 点「停用」→ 计数回 0 且**全程不弹**卡
 *   H 复原（关弹窗 / 无审批残留 / 无工具卡 / 信任快照为空 —— 断言已复原）
 */
'use strict';

const http = require('http');

const CDP_PORT = 9338;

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
  // 便捷读：返回 JSON 对象
  async function evj(expr) { return JSON.parse(await ev('JSON.stringify((function(){' + expr + '})())')); }

  // 复用弹窗内常用取值
  // ★ 注意：ST **自带 return**，绝不能再 `ST + "..."` 拼接（追加的代码在 return 之后
  //   = 死代码 → 取到 undefined → 断言恒假。M7 首发版踩过，见交付包 §3 探针缺陷）。
  const ST = "var w=document.querySelector('.cloud-wrap');"
    + "var cnt=document.querySelector('.cloud-trust-count');"
    + "var fg=document.querySelector('.cloud-forget');"
    + "var ap=document.getElementById('approve-mask');"
    + "var card=document.querySelector('.cloud-sec[data-kind=\"expert\"] .cloud-card');"
    + "var tg=card?card.querySelector('.cloud-toggle'):null;"
    + "return {hasWrap:!!w, count:cnt?cnt.textContent:'', forgetHidden: fg?fg.classList.contains('hidden'):null,"
    + " apHidden: ap?ap.classList.contains('hidden'):true,"
    + " cardOn: card?card.classList.contains('on'):null,"
    + " toggleTxt: tg?tg.textContent:'', toggleOn: tg?tg.classList.contains('on'):null,"
    + " cards:document.querySelectorAll('.cloud-card').length};";

  await ev("(function(){ try{ setAiPaneState('expanded'); }catch(_){} return 1; })()");
  await sleep(600);

  // ======================================================================
  console.log('\n===== A. 入口与弹窗（阶段二不改入口） =====');
  const A = await evj("var box=document.getElementById('ai-acts'); if(!box) return {has:false};"
    + "var items=box.querySelectorAll('.ai-act'); var last=items[items.length-1];"
    + "return {has:true, n:items.length, act:last?last.dataset.act:'', title:last?last.title:'', visible:box.getBoundingClientRect().width>0};");
  ok(A.has === true && A.visible === true, 'A1 活动栏在展开态可见');
  ok(A.n === 8 && A.act === 'cloud', 'A2 仍是第 8 入口 cloud（阶段二不加新入口）', 'n=' + A.n + ' act=' + A.act);
  ok(A.title === '云端目录', 'A3 入口 title 未漂移', A.title);

  await ev("(function(){ var b=document.getElementById('ai-acts').querySelectorAll('.ai-act'); b[b.length-1].click(); return 1; })()");
  await sleep(900);
  const A2 = await evj("var m=document.getElementById('modal-mask');"
    + "return {maskHidden:m?m.classList.contains('hidden'):true, hasWrap:!!document.querySelector('.cloud-wrap')};");
  ok(A2.maskHidden === false && A2.hasWrap === true, 'A4 点击后共享大弹窗打开（复用既有 openModal）');

  // ======================================================================
  console.log('\n===== B. 阶段二结构（计数 + 启用按钮） =====');
  const B = await evj("var bar=document.querySelector('.cloud-bar');"
    + "var cnt=document.querySelector('.cloud-trust-count'); var fg=document.querySelector('.cloud-forget');"
    + "var cards=document.querySelectorAll('.cloud-card'); var withBtn=0, labels=[];"
    + "for(var i=0;i<cards.length;i++){ var t=cards[i].querySelector('.cloud-toggle'); if(t){withBtn++; labels.push(t.textContent);} }"
    + "return {hasBar:!!bar, cntTxt:cnt?cnt.textContent:'', fgTxt:fg?fg.textContent:'',"
    + " n:cards.length, withBtn:withBtn, labels:labels.join(',')};");
  ok(B.hasBar === true, 'B1 顶部工具条存在（同步 / 状态 / 来源 / 计数 / 撤销）');
  ok(/^已启用 \d+ 项$/.test(B.cntTxt), 'B2 ★ 新增「已启用 N 项」计数', B.cntTxt);
  ok(B.fgTxt === '忘掉全部信任', 'B3 ★ 新增撤销入口「忘掉全部信任」（拍板 D3）', B.fgTxt);
  ok(B.n === 6 && B.withBtn === 6, 'B4 ★ 每张内置条目卡都带启用按钮（6/6）', 'cards=' + B.n + ' withBtn=' + B.withBtn);
  ok(B.labels.split(',').every((x) => x === '启用'), 'B5 初始全部为「启用」文案（未信任）', B.labels);

  // ======================================================================
  console.log('\n===== C. 前提态（四段式） =====');
  const C0 = await evj(ST);
  console.log('  · 读原态：count=' + C0.count + ' forgetHidden=' + C0.forgetHidden);
  await ev("(function(){ return (window.api&&window.api.cloudForget)?window.api.cloudForget():null; })()");
  await sleep(400);
  // 建立前提后，让弹窗重画（避免用陈旧缓存测）
  await ev("(function(){ var fg=document.querySelector('.cloud-forget'); if(fg && !fg.classList.contains('hidden')) fg.click(); return 1; })()");
  await sleep(500);
  const C1 = await evj(ST);
  console.log('  · 建立前提后：count=' + C1.count + ' forgetHidden=' + C1.forgetHidden);
  // 前提真源取自主进程信任快照（不是只看界面文案）
  const Csnap = await ev("(function(){ return (window.api&&window.api.cloudTrust)?window.api.cloudTrust():null; })()");
  const Cs = Csnap || {};
  const Ccount = ['expert', 'skill', 'connector']
    .reduce((n, k) => n + (Cs[k] ? Object.keys(Cs[k]).filter((i) => Cs[k][i] && Cs[k][i].on === true).length : 0), 0);
  ok(Ccount === 0, 'C1 ★ 前提成立：信任快照为空（测量前状态已知）', 'entries=' + Ccount);
  ok(C1.count === '已启用 0 项', 'C2 界面计数与快照一致（0 项）', C1.count);

  // ======================================================================
  console.log('\n===== D. ★ 启用 → 必弹审批卡 → 拒绝 → 状态不变 =====');
  await ev("(function(){ var c=document.querySelector('.cloud-sec[data-kind=\"expert\"] .cloud-card .cloud-toggle'); c.click(); return 1; })()");
  await sleep(1500);
  const D = await evj("var am=document.getElementById('approve-mask'); var hidden=am?am.classList.contains('hidden'):true;"
    + "var kvs=[], ds=[]; if(am){ var v=am.querySelectorAll('.approve-meta-v'); for(var i=0;i<v.length;i++) kvs.push(v[i].textContent);"
    + " var b=am.querySelectorAll('[data-decision]'); for(var j=0;j<b.length;j++) ds.push(b[j].getAttribute('data-decision')); }"
    + "var risk=document.querySelector('.approve-risk-txt');"
    + "return {hidden:hidden, tool:kvs[0]||'', kvs:kvs.join(' | '), decisions:ds.join(','), risk:risk?risk.textContent:''};");
  ok(D.hidden === false, 'D1 ★★ 点「启用」→ 弹出既有审批卡（提权必审，不因是本地按钮就免审）');
  ok(D.tool === '启用云端条目', 'D2 审批卡工具名 = 启用云端条目（与工具元数据同源）', D.tool);
  ok(/写入/.test(D.kvs), 'D3 ★ 档位如实标「写入」（绝不被标成只读）', D.kvs);
  ok(D.risk.indexOf('个文件') < 0, 'D4 ★ 风险徽标如实：write 档不碰文件时不谎报「将修改 N 个文件」', D.risk);
  ok(/deny/.test(D.decisions) && /once/.test(D.decisions), 'D5 提供「拒绝」与「允许一次」', D.decisions);
  const Dcard = await evj("return {cards:document.querySelectorAll('.ai-tool').length};");
  ok(Dcard.cards >= 1, 'D6 既有工具卡已挂出（call 事件补齐后才有卡可挂审批）', 'n=' + Dcard.cards);

  await ev("(function(){ var am=document.getElementById('approve-mask'); if(!am) return 0;"
    + "var b=am.querySelector('[data-decision=\"deny\"]'); if(b) b.click(); return 1; })()");
  await sleep(1200);
  const D2 = await evj(ST);
  ok(D2.apHidden === true, 'D7 拒绝后审批卡关闭（不悬挂）');
  ok(D2.count === '已启用 0 项' && D2.cardOn === false && D2.toggleTxt === '启用',
    'D8 ★★ 拒绝后状态**不变**（未启用 / 卡未点亮 / 按钮仍「启用」）',
    D2.count + ' on=' + D2.cardOn + ' btn=' + D2.toggleTxt);

  // ======================================================================
  console.log('\n===== E. ★ 端到端：启用 → 允许一次 → 已启用 =====');
  await ev("(function(){ var c=document.querySelector('.cloud-sec[data-kind=\"expert\"] .cloud-card .cloud-toggle'); c.click(); return 1; })()");
  await sleep(1500);
  const E1 = await evj("var am=document.getElementById('approve-mask'); return {hidden:am?am.classList.contains('hidden'):true};");
  ok(E1.hidden === false, 'E1 再次点「启用」→ 审批卡再次弹出（不因上次拒绝而记恨）');
  await ev("(function(){ var am=document.getElementById('approve-mask'); if(!am) return 0;"
    + "var b=am.querySelector('[data-decision=\"once\"]'); if(b) b.click(); return 1; })()");
  await sleep(1600);
  const E2 = await evj(ST);
  ok(E2.apHidden === true, 'E2 授权后审批卡关闭');
  ok(E2.count === '已启用 1 项', 'E3 ★★ 计数变为「已启用 1 项」', E2.count);
  ok(E2.cardOn === true && E2.toggleOn === true, 'E4 ★★ 该条目卡点亮（.on / 按钮 .on）');
  ok(E2.toggleTxt === '停用', 'E5 ★★ 按钮文案切换为「停用」', E2.toggleTxt);
  const Esnap = await ev("(function(){ return (window.api&&window.api.cloudTrust)?window.api.cloudTrust():null; })()");
  const Eexp = Esnap && Esnap.expert ? Object.keys(Esnap.expert) : [];
  ok(Eexp.length === 1 && Esnap.expert[Eexp[0]].on === true,
    'E6 ★ 落盘键正确（只写了被点的那一条 expert 条目）', Eexp.join(','));
  const Ecards = await evj("var cs=document.querySelectorAll('.ai-tool');"
    + "return {n:cs.length, first: cs[0]?cs[0].textContent.slice(0,160):'', last: cs[cs.length-1]?cs[cs.length-1].textContent.slice(0,220):''};");
  ok(Ecards.n === 2, 'E7 ★ 两次页面发起执行各留一张审计卡（D 段被拒那张仍在 —— 与 chat 同源，不清理是有意为之）', 'n=' + Ecards.n);
  ok(Ecards.first.indexOf('已被你拒绝') >= 0, 'E8 ★ 首卡（D 段被拒那次）结算为「已被你拒绝」，未被后一次覆盖', Ecards.first.slice(0, 70));
  ok(Ecards.last.indexOf('已完成') >= 0 && Ecards.last.indexOf('等待审批') < 0,
    'E9 ★★ 末卡（本次成功那张）结算为「已完成」—— 页面路径补齐 result 生产者后才可能（M6 遗留缺陷）', Ecards.last.slice(0, 96));
  ok(/\d+(\.\d+)?s/.test(Ecards.last), 'E10 ★ M5 耗时时线对「页面发起」路径同样结算（免费同源）', Ecards.last.slice(0, 60));

  // ======================================================================
  console.log('\n===== F. ★ 降权免审：「忘掉全部信任」不弹卡（拍板 D1） =====');
  await ev("(function(){ var fg=document.querySelector('.cloud-forget'); if(fg) fg.click(); return 1; })()");
  await sleep(1200);
  const F = await evj(ST);
  ok(F.apHidden === true, 'F1 ★★ 全程未弹审批卡（撤销 = 降权，安全边界在「引入」而非「移除」）');
  ok(F.count === '已启用 0 项', 'F2 ★★ 计数回 0', F.count);
  ok(F.forgetHidden === true, 'F3 无已启用项时撤销按钮自动隐藏（不误导）', 'forgetHidden=' + F.forgetHidden);
  const Fsnap = await ev("(function(){ return (window.api&&window.api.cloudTrust)?window.api.cloudTrust():null; })()");
  const Fn = Fsnap ? ['expert', 'skill', 'connector'].reduce((n, k) => n + (Fsnap[k] ? Object.keys(Fsnap[k]).length : 0), 0) : -1;
  ok(Fn === 0, 'F4 ★ 信任快照已清空（不是只改了界面）', 'entries=' + Fn);

  // ======================================================================
  console.log('\n===== G. ★ 降权免审（单条停用）不弹卡 =====');
  await ev("(function(){ var c=document.querySelector('.cloud-sec[data-kind=\"skill\"] .cloud-card .cloud-toggle'); c.click(); return 1; })()");
  await sleep(1400);
  await ev("(function(){ var am=document.getElementById('approve-mask'); if(!am) return 0;"
    + "var b=am.querySelector('[data-decision=\"once\"]'); if(b) b.click(); return 1; })()");
  await sleep(1500);
  const G1 = await evj("var cnt=document.querySelector('.cloud-trust-count'); var c=document.querySelector('.cloud-sec[data-kind=\"skill\"] .cloud-card');"
    + "var t=c?c.querySelector('.cloud-toggle'):null;"
    + "return {cnt:cnt?cnt.textContent:'', on:c?c.classList.contains('on'):null, btn:t?t.textContent:''};");
  ok(G1.cnt === '已启用 1 项' && G1.on === true && G1.btn === '停用',
    'G1 前置成立：先经审批把一条 skill 条目启用', G1.cnt + ' on=' + G1.on + ' btn=' + G1.btn);
  await ev("(function(){ var t=document.querySelector('.cloud-sec[data-kind=\"skill\"] .cloud-card .cloud-toggle'); t.click(); return 1; })()");
  await sleep(1200);
  const G2 = await evj("var cnt=document.querySelector('.cloud-trust-count');"
    + "var ap=document.getElementById('approve-mask');"
    + "var sk=document.querySelector('.cloud-sec[data-kind=\"skill\"] .cloud-card');"
    + "return {apHidden: ap?ap.classList.contains('hidden'):true, cnt:cnt?cnt.textContent:'',"
    + " skOn: sk?sk.classList.contains('on'):null};");
  ok(G2.apHidden === true, 'G2 ★★ 点「停用」全程不弹审批卡（单条降权同样免审）');
  ok(G2.cnt === '已启用 0 项' && G2.skOn === false, 'G3 ★ 单条停用生效（计数回 0 / 卡不再点亮）', G2.cnt + ' on=' + G2.skOn);

  // ======================================================================
  console.log('\n===== H. 复原 =====');
  await ev("(function(){ try{ if(approveState) approveClose(); }catch(_){} try{ closeModal(); }catch(_){}"
    + "try{ aiToolEndRound(); aiToolResetRound(); }catch(_){} var lg=document.getElementById('ai-log'); if(lg) lg.innerHTML='';"
    + "try{ aiLogEmpty(); }catch(_){} var ta=document.getElementById('ai-input'); if(ta){ta.value='';}"
    + "try{ updateImgSyntaxHint(); }catch(_){} return 1; })()");
  await sleep(1200);
  const H = await evj("var am=document.getElementById('approve-mask');"
    + "return {maskHidden:document.getElementById('modal-mask').classList.contains('hidden'),"
    + " apHidden:am?am.classList.contains('hidden'):true, wrap:document.querySelectorAll('.cloud-wrap').length,"
    + " toolCards:document.querySelectorAll('.ai-tool').length, dirty:!!dirty, inReview:inReview()};");
  ok(H.maskHidden === true, 'H1 共享弹窗已关（过了 ~240ms 关闭动画窗）');
  ok(H.apHidden === true, 'H2 审批层已关');
  ok(H.wrap === 0, 'H3 弹窗内容已随弹层卸载');
  ok(H.toolCards === 0, 'H4 无合成工具卡残留');
  ok(H.inReview === false, 'H5 未误入审阅态');
  ok(H.dirty === false, 'H6 无 dirty 残留');
  const Hsnap = await ev("(function(){ return (window.api&&window.api.cloudTrust)?window.api.cloudTrust():null; })()");
  const Hn = Hsnap ? ['expert', 'skill', 'connector'].reduce((n, k) => n + (Hsnap[k] ? Object.keys(Hsnap[k]).length : 0), 0) : -1;
  ok(Hn === 0, 'H7 ★ 断言已复原：信任快照回到空（探针不留持久化残留）', 'entries=' + Hn);

  console.log('\n================ 汇总 ================');
  console.log('M7 探针：pass=' + pass + ' fail=' + fail);
  // 收尾：关 WS 并显式退出（输出已重定向到文件 → 同步写不丢）；
  //   ★ WS 是活跃句柄 —— 只靠「自然收尾」node 会永久挂着不退
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
