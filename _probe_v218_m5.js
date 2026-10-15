/* _probe_v218_m5.js —— v2.18 M5 真机探针：工具元数据卡 + 执行时间线 + 输入区大气化 + AI 工具栏
 * 纪律：起 app + 探针同一条 bash；隔离 profile D:/tmp/m5prof；输出重定向到文件。
 * 覆盖：
 *   A V18-09 #ai-acts（展开态可见 / rail 态隐藏 / 宽度 = --rail / 8 个入口 / title+aria）
 *   B V18-09 入口复用（点「工具元数据」→ 共享大弹窗；关闭复原）
 *   C V18-04 元数据出口（ai:tools:catalog 真返回 displayName/summary/examples/version/origin）
 *   D V18-03 时间线（call→result：耗时出现 + 组头总耗时结算）
 *   E V18-04 同源 + V18-03 档位（await：审批弹层「工具 / 用途」= displayName/summary；卡片档位 = 联网）
 *   F V18-03 denied / aborted 也结算 + 组头不卡「进行中」
 *   G V18-08 输入区尺寸（14px / 10px 12px / 10px / 66px；聚焦 110px；失焦回落）
 *   H 复原（日志清空 + 弹层关闭 + 状态复位）
 */
'use strict';

const http = require('http');

const CDP_PORT = 9335;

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
  // 等 CDP 就绪（重试 12 次 × 5s —— 索引 pass 会阻塞 CDP 转发，单次 5s 不够）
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

  console.log('\n===== A. V18-09 #ai-acts 活动栏 =====');
  await ev("(function(){ setAiPaneState('expanded'); return 1; })()");
  await sleep(500);
  const A = await ev("(function(){ var p=document.getElementById('ai-pane'); var box=document.getElementById('ai-acts'); var r=box?box.getBoundingClientRect():null; var paneR=p.getBoundingClientRect(); var items=box?box.querySelectorAll('.ai-act'):[]; var first=items[0]; return JSON.stringify({has:!!box, n:items.length, w:r?Math.round(r.width):0, h:r?Math.round(r.height):0, rightGap:r?Math.round(paneR.right-r.right):-1, display:box?getComputedStyle(box).display:'', acts:Array.prototype.map.call(items,function(b){return b.dataset.act;}), t0:first?first.title:'', a0:first?first.getAttribute('aria-label'):''}); })()");
  const a = JSON.parse(A);
  ok(a.has === true, 'A1 #ai-acts 存在');
  ok(a.n === 8, 'A2 活动栏入口数 = 8（拍板 #13 五项 + 新建/删除拆分 + 工具元数据 + **v2.18 M6 追加「云端目录」**）', 'n=' + a.n);
  ok(a.display === 'flex', 'A3 展开态 display = flex', a.display);
  ok(a.h > 0 && a.w > 0, 'A4 展开态真实可见（rect > 0）', a.w + 'x' + a.h);
  ok(a.w === 48, 'A5 宽度 = --rail(48px)', 'w=' + a.w);
  ok(a.rightGap === 0, 'A6 贴 #ai-pane 右缘', 'gap=' + a.rightGap);
  ok(['qa', 'quick', 'lib', 'refs', 'newdoc', 'deldoc', 'tools', 'cloud'].join(',') === a.acts.join(','), 'A7 入口次序与 AI_ACT_ITEMS 一致（cloud 追加在末位，既有 7 项未动）', a.acts.join(','));
  ok(!!a.t0 && !!a.a0, 'A8 首入口带 title + aria-label', a.t0 + ' / ' + a.a0);

  const A2 = await ev("(function(){ setAiPaneState('rail'); var box=document.getElementById('ai-acts'); var r=box.getBoundingClientRect(); return JSON.stringify({h:Math.round(r.height), railVisible:(function(){var ra=document.querySelector('.ai-rail');return ra?getComputedStyle(ra).display:'none';})()}); })()");
  const a2 = JSON.parse(A2);
  await sleep(500);
  const A3 = await ev("(function(){ var box=document.getElementById('ai-acts'); var r=box.getBoundingClientRect(); return JSON.stringify({h:Math.round(r.height)}); })()");
  const a3 = JSON.parse(A3);
  ok(a3.h === 0, 'A9 rail 态 #ai-acts 隐藏（不与 .ai-rail 双显）', 'h=' + a3.h);
  ok(a2.railVisible === 'flex', 'A10 rail 态既有 .ai-rail 仍照常显示（未被动过）', a2.railVisible);
  await ev("(function(){ setAiPaneState('expanded'); return 1; })()");
  await sleep(400);

  console.log('\n===== B. 入口复用（工具元数据卡弹窗） =====');
  await ev("(function(){ var b=document.querySelector('#ai-acts .ai-act[data-act=\"tools\"]'); b.click(); return 1; })()");
  await sleep(700);
  const B = await ev("(function(){ var mb=document.getElementById('modal-mask'); var mbVisible=mb && !mb.classList.contains('hidden'); var cards=document.querySelectorAll('.tool-meta-card'); var first=cards[0]; var nm=first?first.querySelector('.tool-meta-name').textContent:''; var eg=first?first.querySelectorAll('.tool-meta-eg').length:0; var kv=document.querySelectorAll('.tool-meta-kv').length; var wrap=document.querySelectorAll('.tool-meta-wrap').length; var lb=document.querySelectorAll('.tool-meta-k').length; return JSON.stringify({mbVisible:mbVisible,wrap:wrap,cards:cards.length,nm:nm,eg:eg,kv:kv,labels:lb}); })()");
  const b = JSON.parse(B);
  ok(b.mbVisible === true, 'B1 点「工具元数据」打开共享大弹窗（复用 openModal，零新增弹层机制）');
  ok(b.wrap === 1, 'B2 .tool-meta-wrap 渲染');
  ok(b.cards >= 5, 'B3 至少 5 张工具卡（内建 5 只读）', 'n=' + b.cards);
  ok(!!b.nm, 'B4 卡片显示展示名', b.nm);
  ok(b.eg >= 1, 'B5 卡片有示例问法按钮', 'n=' + b.eg);
  ok(b.kv >= 3 * b.cards, 'B6 每卡至少 3 个元信息（来源/版本/标识）', 'kv=' + b.kv + ' cards=' + b.cards);
  // 示例问法点击 → 填入 AI 输入框（★ closeModal 有 ~240ms 关闭动画窗，必须等落定再读 class）
  await ev("(function(){ var b=document.querySelector('.tool-meta-eg'); window.__egTxt=b.textContent; b.click(); return 1; })()");
  await sleep(600);
  const B2 = await ev("(function(){ var ta=document.getElementById('ai-input'); return JSON.stringify({txt:window.__egTxt,val:ta.value,mbHidden:document.getElementById('modal-mask').classList.contains('hidden')}); })()");
  const b2 = JSON.parse(B2);
  ok(b2.val === b2.txt, 'B7 点示例问法 → 填入 AI 输入框', JSON.stringify(b2.val));
  ok(b2.mbHidden === true, 'B8 点击后弹窗关闭（等过 240ms 关闭动画窗）');
  await ev("(function(){ var ta=document.getElementById('ai-input'); ta.value=''; updateImgSyntaxHint(); return 1; })()");

  console.log('\n===== C. V18-04 元数据出口真机核对 =====');
  const C = await ev("(async function(){ var r=await window.api.aiToolsCatalog(); var ts=r.tools||[]; var g=null,n=null,ap=null; for(var i=0;i<ts.length;i++){ if(ts[i].id==='glean.list_docs') g=ts[i]; if(ts[i].id==='net.hot_news') n=ts[i]; if(ts[i].id==='glean.append_diary') ap=ts[i]; } return JSON.stringify({ok:r.ok,n:ts.length,g:!!g,dn:g&&g.displayName,sm:g&&g.summary,ex:g&&g.examples&&g.examples.length,ver:g&&g.version,org:g&&g.origin,se:g&&g.sideEffect,netSe:n&&n.sideEffect,netOrg:n&&n.origin,apSe:ap&&ap.sideEffect,hasHandler:ts.some(function(t){return 'handler' in t;})}); })()");
  const c = JSON.parse(C);
  ok(c.ok === true, 'C1 ai:tools:catalog 返回 ok');
  ok(c.n >= 8, 'C2 工具数 ≥ 8（5 只读 + append_diary + 2 联网）', 'n=' + c.n);
  ok(c.g === true && !!c.dn, 'C3 glean.list_docs 有 displayName', c.dn);
  ok(!!c.sm, 'C4 有 summary', c.sm);
  ok(c.ex === 2, 'C5 examples 有 2 条', 'n=' + c.ex);
  ok(!!c.ver && c.org === 'builtin', 'C6 version + origin 齐', c.ver + ' / ' + c.org);
  ok(c.se === 'read', 'C7 sideEffect = read', c.se);
  ok(c.netSe === 'network' && c.apSe === 'write', 'C8 联网 / 写档位如实', c.netSe + ' / ' + c.apSe);
  ok(c.hasHandler === false, 'C9 载荷**不含 handler**（元数据面不泄实现）');

  console.log('\n===== D. V18-03 时间线（call → result） =====');
  await ev("(function(){ aiToolResetRound(); aiToolAnchor=null; aiToolHandler=handleAiToolEvent; var lg=document.getElementById('ai-log'); lg.innerHTML=''; return 1; })()");
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'call',id:'c1',name:'glean__list_docs',args:{},turn:1}); return 1; })()");
  await sleep(260);
  const D1 = await ev("(function(){ var ms=document.querySelector('.ai-tool-ms'); var se=document.querySelector('.ai-tool-se'); var nm=document.querySelector('.ai-tool-name'); return JSON.stringify({ms:ms?ms.textContent:'',msHiddenFlag:ms?ms.classList.contains('hidden'):null,seTxt:se?se.textContent:'',seHidden:se?se.classList.contains('hidden'):null,seAttr:se?se.getAttribute('data-se'):'',nm:nm?nm.textContent:'',gt:document.querySelector('.ai-tool-group-time')?document.querySelector('.ai-tool-group-time').textContent:''}); })()");
  const d1 = JSON.parse(D1);
  ok(d1.ms === '\u2014', 'D1 在途时不显示「已耗时」（占位 —）', JSON.stringify(d1.ms));
  ok(d1.gt === '进行中', 'D2 组头在途显示「进行中」', d1.gt);
  ok(d1.nm === '列出文档', 'D3 工具卡显示元数据 displayName（同源）', d1.nm);
  // read 工具不发 await（免审批）→ 事件流拿不到档位 → 由**元数据表**补齐（设计契约 L3）
  ok(d1.seHidden === false && d1.seTxt === '只读' && d1.seAttr === 'read',
    'D4 read 工具档位由元数据表补齐为「只读」（事件流无 await 也不丢档位）', d1.seTxt + '/' + d1.seAttr);
  // 未注册的 wire（元数据表查不到）→ 档位整段隐藏（不猜 read）
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'call',id:'c9',name:'mcp__unknown__whatever',args:{},turn:9}); return 1; })()");
  await sleep(150);
  const D1b = await ev("(function(){ var g=document.querySelectorAll('.ai-tool-group'); var last=g[g.length-1]; var se=last.querySelector('.ai-tool-se'); var nm=last.querySelector('.ai-tool-name'); return JSON.stringify({seHidden:se?se.classList.contains('hidden'):null,seTxt:se?se.textContent:'',nm:nm?nm.textContent:''}); })()");
  const d1b = JSON.parse(D1b);
  ok(d1b.seHidden === true && d1b.seTxt === '', 'D4b 元数据表查不到档位 → 整段隐藏（不猜 read）', 'hidden=' + d1b.seHidden);
  ok(d1b.nm === 'whatever', 'D4c 无元数据时工具名回退裸名（fail-soft）', d1b.nm);
  // ★ c9 必须**收尾**：aiToolAbortRound 是「轮级」事件，会收束**所有**未终态卡（不按 turn 过滤）
  //   —— 留着它会污染 F 段的 aborted 断言（拿到 c9 而非 c3）
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'result',id:'c9',ok:true,summary:'x',error:null,turn:9}); return 1; })()");
  await sleep(150);
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'result',id:'c1',ok:true,summary:'共 12 篇',error:null,turn:1}); return 1; })()");
  await sleep(200);
  const D2 = await ev("(function(){ var ms=document.querySelector('.ai-tool-ms'); return JSON.stringify({ms:ms?ms.textContent:'',gt:document.querySelector('.ai-tool-group-time').textContent}); })()");
  const d2 = JSON.parse(D2);
  ok(/^\d+(\.\d+)?(ms|s)$/.test(d2.ms), 'D5 终态后耗时出现（NNNms / N.Ns）', d2.ms);
  ok(/^\d+(\.\d+)?(ms|s)$/.test(d2.gt), 'D6 组头总耗时结算（不再是「进行中」）', d2.gt);

  console.log('\n===== E. V18-04 同源 + V18-03 档位（await） =====');
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'call',id:'c2',name:'net__hot_news',args:{},turn:1}); return 1; })()");
  await sleep(120);
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'await',id:'c2',name:'net__hot_news',args:{},turn:1,policy:{sideEffect:'network',source:'builtin',requiresApproval:true}}); return 1; })()");
  await sleep(400);
  const E = await ev("(function(){ var mask=document.getElementById('approve-mask'); var vis=mask&&!mask.classList.contains('hidden'); var rows=document.querySelectorAll('#approve-box .approve-meta-row'); var out=[]; for(var i=0;i<rows.length;i++){ out.push(rows[i].querySelector('.approve-meta-k').textContent+'='+rows[i].querySelector('.approve-meta-v').textContent); } var card=document.querySelector('.ai-tool[data-state=\"await\"]'); var se=card?card.querySelector('.ai-tool-se'):null; var seTxt=se?se.textContent:''; var seHidden=se?se.classList.contains('hidden'):null; return JSON.stringify({vis:vis,rows:out,seTxt:seTxt,seHidden:seHidden,seAttr:se?se.getAttribute('data-se'):''}); })()");
  const e = JSON.parse(E);
  ok(e.vis === true, 'E1 await → 审批弹层打开');
  ok(e.rows[0] === '工具=读取热搜榜', 'E2 审批弹层「工具」行 = displayName（与元数据卡同源）', e.rows[0]);
  ok(String(e.rows[1]).indexOf('用途=') === 0 && String(e.rows[1]).length > 4, 'E3 新增「用途」行（summary 填充）', e.rows[1]);
  ok(String(e.rows[2]).indexOf('来源=') === 0, 'E4 既有「来源」行保留在用途之后', e.rows[2]);
  ok(e.seHidden === false && e.seTxt === '联网' && e.seAttr === 'network', 'E5 卡片档位 = 联网（取自 policy.sideEffect）', e.seTxt + '/' + e.seAttr);
  // 关掉审批层（模拟拒绝）
  await ev("(function(){ if(approveState) approveClose(); handleAiToolEvent({reqId:'probe',phase:'denied',id:'c2',reason:'已拒绝',turn:1}); return 1; })()");
  await sleep(200);
  const E2 = await ev("(function(){ var card=document.querySelector('.ai-tool[data-state=\"denied\"]'); var ms=card?card.querySelector('.ai-tool-ms'):null; var se=card?card.querySelector('.ai-tool-se'):null; return JSON.stringify({state:!!card,ms:ms?ms.textContent:'',se:se?se.textContent:'',gt:document.querySelector('.ai-tool-group-time').textContent}); })()");
  const e2 = JSON.parse(E2);
  ok(e2.state === true, 'E6 卡片进入 denied 态');
  ok(/^\d+(\.\d+)?(ms|s)$/.test(e2.ms), 'E7 被拒也结算耗时', e2.ms);
  ok(e2.se === '联网', 'E8 档位在终态仍可见（不因状态切换丢失）', e2.se);

  console.log('\n===== F. aborted 也结算 =====');
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'call',id:'c3',name:'glean__search_notes',args:{q:'x'},turn:2}); return 1; })()");
  await sleep(150);
  await ev("(function(){ handleAiToolEvent({reqId:'probe',phase:'aborted',reason:'user-abort',turn:2}); return 1; })()");
  await sleep(200);
  const F = await ev("(function(){ var card=document.querySelector('.ai-tool[data-state=\"aborted\"]'); var ms=card?card.querySelector('.ai-tool-ms'):null; var groups=document.querySelectorAll('.ai-tool-group-time'); var last=groups[groups.length-1]; return JSON.stringify({state:!!card,ms:ms?ms.textContent:'',lastGt:last?last.textContent:'',nm:card?card.querySelector('.ai-tool-name').textContent:''}); })()");
  const f = JSON.parse(F);
  ok(f.state === true, 'F1 中断卡进入 aborted 态');
  ok(/^\d+(\.\d+)?(ms|s)$/.test(f.ms), 'F2 中断也结算耗时', f.ms);
  ok(f.lastGt !== '进行中' && /^\d+(\.\d+)?(ms|s)$/.test(f.lastGt), 'F3 组头不永久卡「进行中」', f.lastGt);
  ok(f.nm === '搜索笔记', 'F4 第二组工具卡同样走 displayName', f.nm);

  console.log('\n===== G. V18-08 输入区尺寸 =====');
  const G = await ev("(function(){ var ta=document.getElementById('ai-input'); ta.blur(); var cs=getComputedStyle(ta); var r=ta.getBoundingClientRect(); return JSON.stringify({fs:cs.fontSize,pt:cs.paddingTop,pr:cs.paddingRight,br:cs.borderRadius,mh:cs.minHeight,h:Math.round(r.height),w:Math.round(r.width)}); })()");
  const g = JSON.parse(G);
  ok(g.fs === '14px', 'G1 字号 14px', g.fs);
  ok(g.pt === '10px' && g.pr === '12px', 'G2 内距 10px 12px', g.pt + ' ' + g.pr);
  ok(g.br === '10px', 'G3 圆角 10px', g.br);
  ok(g.mh === '66px', 'G4 默认 min-height 66px', g.mh);
  ok(g.h >= 66 && g.w > 0, 'G5 实际高度 ≥ 66px 且可见', g.h + 'x' + g.w);
  await ev("(function(){ document.getElementById('ai-input').focus(); return 1; })()");
  await sleep(600);
  const G2 = await ev("(function(){ var ta=document.getElementById('ai-input'); var cs=getComputedStyle(ta); return JSON.stringify({mh:cs.minHeight,h:Math.round(ta.getBoundingClientRect().height),focused:document.activeElement===ta}); })()");
  const g2 = JSON.parse(G2);
  ok(g2.focused === true, 'G6 输入框真获得焦点', 'focused=' + g2.focused);
  ok(g2.mh === '110px', 'G7 聚焦 min-height 110px（≈5 行）', g2.mh);
  ok(g2.h >= 110, 'G8 聚焦后实际增高', 'h=' + g2.h);
  await ev("(function(){ document.getElementById('ai-input').blur(); return 1; })()");
  await sleep(600);
  const G3 = await ev("(function(){ var cs=getComputedStyle(document.getElementById('ai-input')); return JSON.stringify({mh:cs.minHeight,h:Math.round(document.getElementById('ai-input').getBoundingClientRect().height)}); })()");
  const g3 = JSON.parse(G3);
  ok(g3.mh === '66px', 'G9 失焦回落 66px', g3.mh);
  ok(g3.h < 110, 'G10 失焦后高度确实回落', 'h=' + g3.h);

  console.log('\n===== H. 复原 =====');
  await ev("(function(){ try{ if(approveState) approveClose(); }catch(_){} aiToolEndRound(); var lg=document.getElementById('ai-log'); if(lg) lg.innerHTML=''; aiLogEmpty(); var ta=document.getElementById('ai-input'); if(ta){ta.value='';} updateImgSyntaxHint(); setAiPaneState('expanded'); return 1; })()");
  await sleep(900);
  const H = await ev("(function(){ return JSON.stringify({maskHidden:document.getElementById('modal-mask').classList.contains('hidden'),apMaskHidden:document.getElementById('approve-mask')?document.getElementById('approve-mask').classList.contains('hidden'):true,dirty:!!dirty,inReview:inReview(),toolCards:(document.querySelectorAll('.ai-tool').length),empty:document.querySelectorAll('#ai-log .ai-empty').length}); })()");
  const h = JSON.parse(H);
  ok(h.maskHidden === true, 'H1 共享弹窗已关（状态不留残）');
  ok(h.apMaskHidden === true, 'H2 审批层已关');
  ok(h.inReview === false, 'H3 未误入审阅态');
  ok(h.toolCards === 0, 'H4 探针造的合成工具卡已清空');
  ok(h.dirty === false, 'H5 无 dirty 残留');

  console.log('\n================ 汇总 ================');
  console.log('M5 探针：pass=' + pass + ' fail=' + fail);
  // 收尾：关 WS 并显式退出（输出已重定向到文件 → 同步写，不会丢）；
  //   ★ 不能只靠「自然收尾」——WS 是活跃句柄，node 会永久挂着不退（本探针实证过一次）
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
