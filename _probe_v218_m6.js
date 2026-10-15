/* _probe_v218_m6.js —— v2.18 M6 真机探针：云端目录（阶段一：只读目录）
 * 纪律：起 app + 探针**放同一条 bash**；隔离 profile（D:/... 形式）；输出重定向到文件；
 *       末尾显式 ws.close() + process.exit（WS 是活跃句柄，不主动退会永久挂着）。
 *
 * 覆盖：
 *   A 活动栏第 8 入口「云端目录」（在场 / title+aria / 点击打开共享大弹窗）
 *   B 弹窗结构（标题 / 三分区 / 同步按钮与状态行 / 条目卡数量 = 内置基线 1+4+1）
 *   C 内置基线条目渲染（专家名 / 技能档位徽标 只读·会写盘·会联网 / 连接器 transport 标签 / 来源 KV）
 *   D 授权入口（★ M7 迁移后口径）：每卡有启用 / 停用按钮，但**不得**出现
 *       「安装 / 下载代码 / 自动启用」这类「无需用户动作即生效」的措辞
 *       （M6/M7 范围界定：只做目录 + 本地信任标记，不做安装代码）
 *   E ★ R2 真机验证：点「同步」→ 必须弹出既有审批卡（工具=同步云端目录 / 档位=联网）
 *       → 点「取消」→ 状态回到「已取消同步（未联网）」且**没有**发生联网同步
 *   F 复原（关弹窗 / 无审批残留 / 未误入审阅态 / 无 dirty）
 */
'use strict';

const http = require('http');

const CDP_PORT = 9337;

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

  // 先确保 AI 面板是展开态（活动栏只在展开态且非窄窗出现）
  await ev("(function(){ try{ setAiPaneState('expanded'); }catch(_){} return 1; })()");
  await sleep(500);

  // ======================================================================
  console.log('\n===== A. 活动栏第 8 入口「云端目录」 =====');
  const A = await ev("(function(){ var box=document.getElementById('ai-acts'); if(!box) return JSON.stringify({has:false}); var items=box.querySelectorAll('.ai-act'); var last=items[items.length-1]; return JSON.stringify({has:!!box, n:items.length, act:last?last.dataset.act:'', title:last?last.title:'', aria:last?last.getAttribute('aria-label'):'', visible:box.getBoundingClientRect().width>0}); })()");
  const a = JSON.parse(A);
  ok(a.has === true && a.visible === true, 'A1 活动栏在展开态可见');
  ok(a.n === 8, 'A2 入口数 = 8（M6 追加第 8 项）', 'n=' + a.n);
  ok(a.act === 'cloud', 'A3 末位入口 = cloud', a.act);
  ok(a.title === '云端目录' && a.aria === '云端目录', 'A4 带 title + aria-label', a.title + ' / ' + a.aria);

  await ev("(function(){ var box=document.getElementById('ai-acts'); var items=box.querySelectorAll('.ai-act'); items[items.length-1].click(); return 1; })()");
  await sleep(500);
  const A2 = await ev("(function(){ var m=document.getElementById('modal-mask'); var w=document.querySelector('.cloud-wrap'); return JSON.stringify({maskHidden:m?m.classList.contains('hidden'):true, hasWrap:!!w}); })()");
  const a2 = JSON.parse(A2);
  ok(a2.maskHidden === false, 'A5 点击后共享大弹窗打开（复用 openModal，不新建弹层机制）');
  ok(a2.hasWrap === true, 'A6 弹窗内是 .cloud-wrap');

  // ======================================================================
  console.log('\n===== B. 弹窗结构 =====');
  const B = await ev("(function(){ var secs=document.querySelectorAll('.cloud-sec'); var kinds=Array.prototype.map.call(secs,function(s){return s.dataset.kind;}).join(','); var cards=document.querySelectorAll('.cloud-card'); var sync=document.querySelector('.cloud-sync'); var status=document.querySelector('.cloud-status'); var src=document.querySelector('.cloud-src'); return JSON.stringify({ns:secs.length,kinds:kinds,nc:cards.length,syncTxt:sync?sync.textContent:'',syncDisabled:sync?sync.disabled:null,status:status?status.textContent:'',src:src?src.textContent:''}); })()");
  const b = JSON.parse(B);
  ok(b.ns === 3 && b.kinds === 'expert,skill,connector', 'B1 三分区（专家/技能/连接器）按常量次序渲染', b.kinds);
  ok(b.nc === 6, 'B2 条目卡 = 6（内置基线 1 专家 + 4 技能 + 1 连接器）', 'n=' + b.nc);
  ok(b.syncTxt === '同步', 'B3 顶部有「同步」按钮');
  ok(b.syncDisabled === false, 'B4 同步按钮初始可用');
  ok(/内置基线/.test(b.src), 'B5 来源行如实标「内置基线」（无缓存时的兜底）', b.src);
  ok(/尚未同步|上次同步/.test(b.status), 'B6 状态行显示同步时间口径', b.status);

  // ======================================================================
  console.log('\n===== C. 内置基线条目渲染 =====');
  const C = await ev("(function(){ var secs=document.querySelectorAll('.cloud-sec'); var out={}; for(var i=0;i<secs.length;i++){ var k=secs[i].dataset.kind; var cs=secs[i].querySelectorAll('.cloud-card'); var arr=[]; for(var j=0;j<cs.length;j++){ var nm=cs[j].querySelector('.cloud-name'); var se=cs[j].querySelector('.tool-meta-se'); var tg=cs[j].querySelector('.cloud-tag'); var kv=cs[j].querySelectorAll('.tool-meta-v'); var kvs=[]; for(var m=0;m<kv.length;m++) kvs.push(kv[m].textContent); arr.push({name:nm?nm.textContent:'', se:se?se.textContent:'', seAttr:se?se.getAttribute('data-se'):'', tag:tg?tg.textContent:'', kv:kvs.join('|'), invalid:cs[j].classList.contains('invalid')}); } out[k]=arr; } return JSON.stringify(out); })()");
  const c = JSON.parse(C);
  ok(c.expert.length === 1 && c.expert[0].name === '摘抄整理员', 'C1 专家卡显示 displayName', c.expert[0] && c.expert[0].name);
  const skillNames = c.skill.map((x) => x.name).join(',');
  ok(skillNames === '库内全文检索,读取笔记正文,读取热搜榜,追加到日记', 'C2 技能 4 张按内置顺序', skillNames);
  const seSet = c.skill.map((x) => x.se + ':' + x.seAttr).join(',');
  ok(/只读:read/.test(seSet) && /写入:write/.test(seSet) && /联网:network/.test(seSet),
    'C3 ★ 档位徽标如实（只读 / 写入 / 联网 —— 联网档不许被标成只读）', seSet);
  ok(c.connector.length === 1 && c.connector[0].tag === 'stdio', 'C4 连接器卡带 transport 标签', c.connector[0] && c.connector[0].tag);
  ok(/内置基线/.test(c.skill[0].kv), 'C5 卡片脚注标来源（内置基线）', c.skill[0].kv);
  ok(c.skill.filter((x) => x.invalid).length === 0, 'C6 内置基线条目全部可用（无 invalid 灰显）');

  // ======================================================================
  console.log('\n===== D. 授权入口（阶段二口径：存在，但只能经审批） =====');
  // ★ M7 迁移（重基线四原则：退役项 → 反向钉 + 能力替身，**不删断言**）：
  //   退役：M6 阶段一的「弹窗内无任何启用 / 信任 / 授权字样」（阶段二已引入条目信任层）。
  //   能力替身：每张条目卡有启用 / 停用按钮（信任层已落地）。
  //   反向钉：不得出现「安装 / 下载代码 / 自动启用」这类「无需用户动作即生效」的措辞
  //           —— M7 只做本地信任标记，**不做安装代码**（范围界定的可校验条款）。
  const D = await ev("(function(){ var w=document.querySelector('.cloud-wrap'); var txt=w?w.textContent:''; var btns=w?w.querySelectorAll('button'):[]; var labels=[]; for(var i=0;i<btns.length;i++) labels.push(btns[i].textContent); var tg=w?w.querySelectorAll('.cloud-toggle'):[]; return JSON.stringify({nbtns:btns.length, labels:labels.join(','), nToggle:tg.length, autoWording:/安装|下载代码|自动启用|已自动/.test(txt)}); })()");
  const d = JSON.parse(D);
  ok(d.nToggle === 6, 'D1 ★ 能力替身：每张条目卡一个启用 / 停用按钮（阶段二信任层已落地）', 'n=' + d.nToggle);
  ok(d.autoWording === false, 'D2 ★ 反向钉：无「安装 / 下载代码 / 自动启用」字样（只做信任标记，不做安装）');
  ok(/启用/.test(d.labels), 'D3 按钮集合里确有「启用」', d.labels);

  // ======================================================================
  console.log('\n===== E. R2 真机验证：点「同步」必须走审批 =====');
  await ev("(function(){ document.querySelector('.cloud-sync').click(); return 1; })()");
  await sleep(1500);
  const E = await ev("(function(){ var am=document.getElementById('approve-mask'); var hidden=am?am.classList.contains('hidden'):true; var txt=am?am.textContent:''; var kvs=[]; if(am){ var vs=am.querySelectorAll('.approve-meta-v'); for(var i=0;i<vs.length;i++) kvs.push(vs[i].textContent); } var status=document.querySelector('.cloud-status'); var decisions=[]; if(am){ var ds=am.querySelectorAll('[data-decision]'); for(var j=0;j<ds.length;j++) decisions.push(ds[j].getAttribute('data-decision')); } return JSON.stringify({hidden:hidden, hasSync:/同步云端目录/.test(txt), kvs:kvs.join('|'), decisions:decisions.join(','), status:status?status.textContent:''}); })()");
  const e1 = JSON.parse(E);
  ok(e1.hidden === false, 'E1 ★ 点「同步」→ 弹出既有审批卡（network 档不免审）');
  ok(e1.hasSync === true, 'E2 审批卡上工具名 = 同步云端目录（与元数据同源）');
  ok(/联网/.test(e1.kvs), 'E3 ★ 审批卡「档位」= 联网（绝不被标成只读）', e1.kvs);
  ok(/deny/.test(e1.decisions), 'E4 审批卡提供「取消」按钮');
  ok(/等待你在审批卡上确认/.test(e1.status), 'E5 状态行同步进入「等待审批」', e1.status);
  const eCards = await ev("(function(){ return JSON.stringify({cards:document.querySelectorAll('.ai-tool').length, name:(document.querySelector('.ai-tool-name')||{}).textContent||''}); })()");
  const ec = JSON.parse(eCards);
  ok(ec.cards >= 1, 'E6 既有工具卡已挂出（call 事件补齐后才有卡可挂审批）', 'n=' + ec.cards);

  // 点「取消」→ 不得发生同步
  await ev("(function(){ var am=document.getElementById('approve-mask'); if(!am) return 0; var b=am.querySelector('[data-decision=\"deny\"]'); if(b) b.click(); return 1; })()");
  await sleep(1200);
  const E2 = await ev("(function(){ var am=document.getElementById('approve-mask'); var status=document.querySelector('.cloud-status'); var src=document.querySelector('.cloud-src'); var card=document.querySelector('.ai-tool'); return JSON.stringify({hidden:am?am.classList.contains('hidden'):true, status:status?status.textContent:'', src:src?src.textContent:'', cards:document.querySelectorAll('.cloud-card').length, cardTxt:card?card.textContent.slice(0,240):'', cardDenied:card?/拒绝/.test(card.textContent):false}); })()");
  const e2 = JSON.parse(E2);
  ok(e2.hidden === true, 'E7 ★ 拒绝后审批卡关闭（不悬挂）');
  ok(/已取消同步/.test(e2.status), 'E8 ★ 状态回到「已取消同步（未联网）」', e2.status);
  ok(/内置基线/.test(e2.src), 'E9 ★ 未发生同步：来源仍为内置基线（联网被审批拦下）', e2.src);
  ok(e2.cards === 6, 'E10 条目数不变（没有半写进来的云端条目）', 'n=' + e2.cards);
  ok(e2.cardDenied === true, 'E11 ★ 工具卡结算为「已拒绝」（denied 相也落到既有工具卡上）', e2.cardTxt);

  // ======================================================================
  console.log('\n===== F. 复原 =====');
  await ev("(function(){ try{ if(approveState) approveClose(); }catch(_){} try{ closeModal(); }catch(_){} try{ aiToolEndRound(); aiToolResetRound(); }catch(_){} var lg=document.getElementById('ai-log'); if(lg) lg.innerHTML=''; try{ aiLogEmpty(); }catch(_){} var ta=document.getElementById('ai-input'); if(ta){ta.value='';} try{ updateImgSyntaxHint(); }catch(_){} return 1; })()");
  await sleep(900);
  const F = await ev("(function(){ return JSON.stringify({maskHidden:document.getElementById('modal-mask').classList.contains('hidden'),apMaskHidden:document.getElementById('approve-mask')?document.getElementById('approve-mask').classList.contains('hidden'):true,dirty:!!dirty,inReview:inReview(),cloudWrap:document.querySelectorAll('.cloud-wrap').length,toolCards:document.querySelectorAll('.ai-tool').length}); })()");
  const f = JSON.parse(F);
  ok(f.maskHidden === true, 'F1 共享弹窗已关（过了 ~240ms 关闭动画窗）');
  ok(f.apMaskHidden === true, 'F2 审批层已关');
  ok(f.cloudWrap === 0, 'F3 弹窗内容已随弹层卸载');
  ok(f.inReview === false, 'F4 未误入审阅态');
  ok(f.toolCards === 0, 'F5 无合成工具卡残留');
  ok(f.dirty === false, 'F6 无 dirty 残留');

  console.log('\n================ 汇总 ================');
  console.log('M6 探针：pass=' + pass + ' fail=' + fail);
  // 收尾：关 WS 并显式退出（输出已重定向到文件 → 同步写不丢）；
  //   ★ WS 是活跃句柄 —— 只靠「自然收尾」node 会永久挂着不退
  try { ws.close(); } catch (_) {}
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
}

main().catch((e) => { console.log('探针异常：' + (e && e.stack || e)); process.exit(1); });
