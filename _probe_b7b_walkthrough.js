/* ============================================================================
 * _probe_b7b_walkthrough.js —— 批 7b CDP 真机走查（A1 信息卡 13 类 / A2 计划层置顶 / A3 干系人网）
 *
 * 这轮必须证明的四件事（门禁证明不了的）：
 *   ① **场景卡片池不再塌成一项「其他」**：门禁只能证「cardTypes ⊆ CARD_TYPES」这条**静态关系**；
 *      真机要证的是 sceneCardPool() 在同一场景下真返回多类、且不含 custom
 *      （批 7b 前 office/project 两场景的池子是 **1 项「其他」**，用户根本选不出类型）；
 *   ② **选「客户」真建出客户卡**：卡头写「客户」、落在 设定/客户/ —— 类型贯通建卡路径；
 *   ③ **干系人卡真出节点和边，且图是真画出来的**：不只读 relState（数据），还要读画布像素
 *      （批 6b 的口径教训：验渲染必须验到画布，不能验配置）；
 *   ④ **计划层模板真在最前面**：切项目管理场景 → 新建文档 → 模板卡里 plan-* 排在前两位、
 *      带「本场景模板」标记；且换到别的场景就不置顶（证明是**按场景**置顶而不是无条件）。
 *
 * 另附带一条 A4 的通道证据：listTemplates('delivery') 走真 IPC 拿得到交付规格卡，
 * 无参 listTemplates() 里一张都没有（A4 没有 UI，这条是它能被真机证到的部分）。
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返回 'none'）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b7b.sh。
 * ========================================================================== */
'use strict';
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9411);
const LIB = argOf('--lib') || '';
const DOC_REL = '正文/第1卷/001-楔子.md';

// 批 7c 沉淀：断言计数 / CDP 连接 / 库基线 / 分界断言四段全走 kit（第七次手写时抽的）
const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const sleep = kit.sleep;
const L = kit.library(LIB);
const md5 = (rel) => L.md5(rel);
const readLib = (rel) => L.read(rel);
const listLib = (rel) => L.list(rel);

(async () => {
  const P = await kit.connect({ port: PORT });
  const ev = P.ev, poll = P.poll, send = P.send;
  const rectOf = P.rectOf;
  /** 画布指纹：验渲染必须验到画布（批 6b 口径）；空画布 dataURL 明显更短 */
  const canvasSig = async () => String(await ev(
    "(function(){var c=document.querySelector('#rel-canvas canvas');if(!c)return 'nocanvas';"
    + "var s=c.toDataURL();var h=0;for(var i=0;i<s.length;i+=101){h=(h*31+s.charCodeAt(i))|0;}"
    + "return c.width+'x'+c.height+':'+s.length+':'+h;})()"));
  /** 当前场景卡片池（唯一取值入口） */
  const poolOf = async () => JSON.parse(String(await ev(
    "JSON.stringify(sceneCardPool().map(function(d){return {k:d.key,l:d.label};}))")));
  /** 模板选择器里的卡片顺序（DOM 顺序即展示顺序） */
  const tplCardsOf = async () => JSON.parse(String(await ev(
    "(function(){var cs=[].slice.call(document.querySelectorAll('.tpl-grid .tpl-card'));"
    + "return JSON.stringify(cs.map(function(c){var nm=c.querySelector('.nm');"
    + "var tg=c.querySelector('.tpl-scene-tag');"
    + "return {name:nm?nm.textContent:'',scene:c.classList.contains('tpl-scene'),tag:tg?tg.textContent:''};}));})()")));

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }
  const READY = "typeof CARD_TYPES !== 'undefined' && CARD_TYPES.length > 0"
    + " && typeof sceneCardPool === 'function' && typeof applyScene === 'function'"
    + " && typeof openNewCardPanel === 'function' && typeof createCardFromPanel === 'function'"
    + " && typeof askNewDoc === 'function' && typeof orderTemplatesForScene === 'function'"
    + " && typeof setView === 'function' && typeof relState === 'object'"
    + " && !!document.getElementById('rel-pane') && !!currentRel";
  if (!(await poll(READY, 30000))) {
    console.log('\n[BLOCKED] 卡片池 / 建卡 / 模板选择器 / 关系图 未全部就绪');
    P.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（卡片池 + 建卡 + 模板选择器 + relState 全可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  await sleep(300);

  const BASE_MD5 = md5(DOC_REL);
  const BASE_CARDS = listLib('设定/客户');

  // ======================================================================
  console.log('\n--- 步 1：库 / 场景基线（工作场景才谈得上「参数化复用」） ---');
  const boot = JSON.parse(String(await ev(
    "JSON.stringify({lib:activeLibId,scene:effectiveLibSceneKey(),n:CARD_TYPES.length,"
    + "keys:CARD_TYPES.map(function(d){return d.key;}).join(',')})")));
  ok(boot.lib === 'lib-b7b', '步1-1 激活库 = fixture 库', 'lib=' + boot.lib);
  ok(boot.scene === 'project', '步1-2 场景 = project（工作场景·项目管理，A2 置顶的判据来源）', 'scene=' + boot.scene);
  ok(boot.n === 13, '步1-3 真机里 CARD_TYPES 有 13 类（7 既有 + 6 工作族）', 'n=' + boot.n);
  ok(boot.keys === 'character,faction,place,item,system,event,client,project,colleague,supplier,term,contract,custom',
    '步1-4 顺序契约真机一致（custom 收尾，仍可否定制兜底）', boot.keys);
  ok(BASE_CARDS.length === 1, '步1-5 开局只有 1 张客户卡（张总）—— 后面新增的王供是本轮产物', J(BASE_CARDS));

  // ======================================================================
  console.log('\n--- 步 2：★★★ 场景卡片池不再塌成一项「其他」（批 7b 前的真实现象） ---');
  const poolProj = await poolOf();
  ok(poolProj.map((d) => d.l).join(',') === '项目,同事',
    '步2-1 ★★★ 项目管理场景池 = 项目 / 同事（两条真实类型，不是一项「其他」）',
    poolProj.map((d) => d.k + '=' + d.l).join(' '));
  ok(poolProj.every((d) => d.k !== 'custom'),
    '步2-2 ★★★ 池里没有 custom（悬空键清空后不再整池塌成一类）', J(poolProj.map((d) => d.k)));
  // 切到通用办公：['term','client'] 两键本批起才注册 —— 批 7b 前这里必是 1 项「其他」
  await ev("applyScene('office',{temp:true,silent:true}); 1");
  await sleep(400);
  const poolOffice = await poolOf();
  ok(poolOffice.map((d) => d.l).join(',') === '术语,客户',
    '步2-3 ★★★ 通用办公场景池 = 术语 / 客户（office 声明了两键，批 7b 前整池塌成 1 项「其他」）',
    poolOffice.map((d) => d.k + '=' + d.l).join(' '));
  ok(poolOffice.every((d) => d.k !== 'custom'), '步2-4 办公场景池同样没有 custom');
  await ev("applyScene('project',{temp:true,silent:true}); 1");
  await sleep(400);
  const back = await poolOf();
  ok(back.map((d) => d.k).join(',') === 'project,colleague', '步2-5 切回项目管理，池随之变回 项目/同事（跟场景走，不串）',
    back.map((d) => d.k).join(','));

  // ======================================================================
  console.log('\n--- 步 3：新建卡片面板（真 UI）—— 类型下拉就是场景池 ---');
  await ev("openNewCardPanel(); 1");
  ok(await poll("!!document.getElementById('new-card-type')", 8000), '步3-1 新建卡片面板打开');
  const opts = JSON.parse(String(await ev(
    "JSON.stringify([].slice.call(document.querySelectorAll('#new-card-type option')).map(function(o){return {v:o.value,t:o.textContent};}))")));
  ok(opts.map((o) => o.t).join(',') === '项目,同事',
    '步3-2 ★★ 面板下拉项 = 场景池（UI 与纯函数同源，不是各自抄一份）', opts.map((o) => o.t).join(','));
  const msg = String(await ev("(function(){var e=document.getElementById('modal-message');return e?e.textContent:'';})()"));
  ok(msg.indexOf('类型池跟随当前场景') >= 0 && msg.indexOf('项目 / 同事') >= 0,
    '步3-3 面板文案把「池子从哪来」写给用户看（不是让人猜）', msg.slice(0, 40));
  await ev("closeModal(null); 1");
  await sleep(300);

  // ======================================================================
  console.log('\n--- 步 4：★★ 真建一张「客户」卡 —— 卡头必须写客户，不只目录名 ---');
  const created = String(await ev("(async function(){ await createCardFromPanel('client','王供'); return 'ok';})()"));
  ok(created === 'ok', '步4-1 createCardFromPanel 走通（真实落盘路径）', created);
  const cardRel = '设定/客户/王供.md';
  ok(L.exists(cardRel), '步4-2 ★★ 文件落在 设定/客户/王供.md（目录名 = 类型 label）', cardRel);
  const cardTxt = readLib(cardRel);
  ok(cardTxt.indexOf('> 类型：客户') >= 0,
    '步4-3 ★★★ 卡头写的是「客户」而不是「人物」（A11~A13 修的就是这条：类型必须贯通到卡头）',
    J(cardTxt.split('\n').slice(0, 5)));
  const reparsed = JSON.parse(String(await ev(
    "JSON.stringify((function(){var p=parseCardHeader(" + J(cardTxt) + ");"
    + "return {name:p.fields.name,typeKey:p.fields.typeKey,typeLabel:p.fields.typeLabel,form:p.form};})())")));
  ok(reparsed.typeKey === 'client' && reparsed.typeLabel === '客户' && reparsed.name === '王供',
    '步4-4 ★★ 同一份解析器读回来 = 客户/王供（建出来的卡能被内核认出，不是只有文件名对）', J(reparsed));

  // ======================================================================
  console.log('\n--- 步 5：★★★ 关系图：客户/同事卡出节点和边，且图是真画出来的 ---');
  await ev("setView('rel'); 1");
  ok(await poll("typeof relState==='object' && relState.nodes.length>0", 15000), '步5-1 关系图数据已加载（走 novel:relScan 真通道）');
  await sleep(1200);
  const paneR = await rectOf('#rel-pane');
  ok(paneR.w > 0 && paneR.h > 0, '步5-2 #rel-pane 可见（getBoundingClientRect 宽高 > 0）', J(paneR));
  const st = JSON.parse(String(await ev(
    "JSON.stringify({nodes:relState.nodes.map(function(n){return {name:n.name,rel:n.rel,type:n.type,ph:!!n.placeholder};}),"
    + "links:relState.links.map(function(l){return {s:l.source,t:l.target,layer:l.layer,label:l.label};})})")));
  console.log('    [diag] nodes = ' + J(st.nodes));
  console.log('    [diag] links = ' + J(st.links));
  const realN = st.nodes.filter((n) => !n.ph);
  ok(realN.length === 3 && realN.every((n) => ['client', 'colleague'].indexOf(n.type) >= 0),
    '步5-3 ★★★ 三张真卡全是工作族类型（客户/同事），没有一个被当成非卡过滤',
    realN.map((n) => n.name + ':' + n.type).join(','));
  ok(st.links.some((l) => l.s === '张总' && l.t === '李工' && l.layer === 'labeled' && l.label === '项目对接人'),
    '步5-4 ★★★ 客户卡「### 关系」段里的 `- [[李工]] 项目对接人` 真出 labeled 边（带标签）',
    st.links.filter((l) => l.s === '张总' && l.t === '李工').map((l) => l.layer + '/' + l.label).join(','));
  ok(st.links.some((l) => l.s === '李工' && l.t === '张总' && l.layer === 'weak'),
    '步5-5 ★★ 同事卡正文里随口一句 `[[张总]]` 出 weak 边（三层边机制与卡类型无关）');
  // 张总的关系段里有两行：`- [[李工]] 项目对接人`（labeled）与 `另见[[王供]]…`（同在 ### 关系 内 → strong）
  ok(st.links.length === 3 && st.links.some((l) => l.s === '张总' && l.t === '王供' && l.layer === 'strong')
    && st.nodes.filter((n) => n.ph).length === 0,
    '步5-6 边数 3（labeled / weak / strong 三层各有）/ 无占位节点（王供建卡后从「提及」升级成真卡）',
    'links=' + st.links.length + ' ph=' + st.nodes.filter((n) => n.ph).length);
  // ★ 验渲染必须验到画布（批 6b 教训）：只读 relState 等于只验数据，不验「用户看得见」
  const sig = await canvasSig();
  const sigLen = Number((sig.split(':')[1] || 0));
  ok(/^\d+x\d+:\d+:/.test(sig) && sigLen > 3000,
    '步5-7 ★★★ 画布真有内容（canvas.toDataURL 长度 > 3000，不是一块空白画布）', sig);

  // ======================================================================
  console.log('\n--- 步 6：★★★ 新建文档 → 模板选择器里计划层在最前面 ---');
  await ev("(async function(){ askNewDoc(); return 1; })(); 1");
  ok(await poll("!!document.querySelector('.tpl-grid .tpl-card')", 10000), '步6-1 模板选择器打开且列出模板');
  const cards0 = await tplCardsOf();
  console.log('    [diag] 模板顺序 = ' + J(cards0.map((c) => c.name)));
  // 契约不是「前两位恰好是计划层」—— 待办清单（id todo）本来就声明了 scene: project，
  // 所以它也是本场景模板。真正该钉的是**分界**：所有本场景模板都在所有其它模板之前。
  const sceneIdx = cards0.map((c, i) => (c.scene ? i : -1)).filter((i) => i >= 0);
  const otherIdx = cards0.map((c, i) => (c.scene ? -1 : i)).filter((i) => i >= 0);
  const sceneNames = cards0.filter((c) => c.scene).map((c) => c.name).sort().join(',');
  console.log('    [diag] 本场景模板 = ' + sceneNames);
  // ★ 分界断言走 kit.boundary（第七次手写时抽的）：钉「max(hit) < min(others)」，不钉「前两位是谁」
  const bd = kit.boundary(sceneIdx, otherIdx);
  ok(sceneIdx.length >= 2 && bd.ok,
    '步6-2 ★★★ 分界成立：本场景模板全排在非本场景模板之前（置顶真的挪了位置，不是只打标记）',
    'sceneIdx=' + J(sceneIdx) + ' ' + bd.reason);
  ok(sceneNames.indexOf('迭代计划') >= 0 && sceneNames.indexOf('项目计划') >= 0,
    '步6-3 ★★★ 计划层两套都在本场景组里（A2 就是这一批新增的那两张）', sceneNames);
  ok(cards0.filter((c) => c.scene).every((c) => c.tag === '本场景模板'),
    '步6-4 ★★ 本场景组每张都带「本场景模板」标记（置顶 + 标记是两件事，都得真做出来）',
    J(cards0.filter((c) => c.scene).map((c) => c.tag)));
  ok(cards0.filter((c) => !c.scene).every((c) => !c.tag),
    '步6-5 非本场景模板一个标记都没有（标记不是给所有人都盖一个）',
    'n=' + cards0.filter((c) => !c.scene).length);
  ok(cards0.length >= 12, '步6-6 模板池条数来自真 IPC（内置 8 AI + 2 计划层 + legacy 8）', 'n=' + cards0.length);
  await ev("closeModal(null); 1");
  await sleep(300);
  ok(!L.exists('未命名.md') && listLib('.').indexOf('未命名.md') < 0,
    '步6-7 只选不建 → 没有多出任何文件（关弹层不等于建文档）');

  // ======================================================================
  console.log('\n--- 步 7：★★ 反向 —— 换场景就不置顶（证明是「按场景」而非无条件） ---');
  await ev("applyScene('write',{temp:true,silent:true}); 1");
  await sleep(500);
  await ev("(async function(){ askNewDoc(); return 1; })(); 1");
  ok(await poll("!!document.querySelector('.tpl-grid .tpl-card')", 10000), '步7-1 写作场景下模板选择器打开');
  const cards1 = await tplCardsOf();
  const writeSceneN = cards1.filter((c) => c.scene).length;
  const writeFront = cards1.slice(0, Math.max(1, writeSceneN)).map((c) => c.name);
  ok(writeFront.indexOf('项目计划') < 0 && writeFront.indexOf('迭代计划') < 0,
    '步7-2 ★★ 写作场景里计划层**不再**落在置顶组里（置顶跟着场景走）',
    'front=' + J(writeFront) + ' sceneN=' + writeSceneN);
  ok(cards1.filter((c) => c.scene).every((c) => c.tag === '本场景模板'),
    '步7-3 只有命中当前场景模板集的才有标记（写作场景命中设定卡）',
    J(cards1.filter((c) => c.scene).map((c) => c.name)));
  await ev("closeModal(null); 1");
  await ev("applyScene('project',{temp:true,silent:true}); 1");
  await sleep(400);

  // ======================================================================
  console.log('\n--- 步 8：A4 交付规格卡（无 UI，走真 IPC 取证） ---');
  const dl = JSON.parse(String(await ev("(async function(){var r=await window.api.listTemplates('delivery');"
    + "return JSON.stringify((r||[]).map(function(t){return {id:t.id,name:t.name,kind:t.kind,cardKind:t.cardKind,"
    + "hasBody:typeof t.body==='string'&&t.body.length>0,secs:(String(t.body||'').match(/^##\\s+.+$/gm)||[]).map(function(s){return s.replace(/^##\\s+/,'').trim();})};}));})()")));
  console.log('    [diag] delivery = ' + J(dl.map((x) => x.name)));
  ok(dl.length === 2, '步8-1 ★ 真 IPC listTemplates(\'delivery\') 返回内嵌 2 张交付规格卡', 'n=' + dl.length);
  ok(dl.every((x) => x.kind === 'delivery' && x.hasBody),
    '步8-2 每张 kind=delivery 且带 body（字段组解析留给渲染层）');
  ok(dl.every((x) => J(x.secs) === J(['汇报对象偏好', '交付格式', '提交周期'])),
    '步8-3 ★★ 字段组三组齐备且顺序一致（对位投稿目标的 genres / 导出规则 / status）', J(dl[0] && dl[0].secs));
  const plainIds = JSON.parse(String(await ev("(async function(){var r=await window.api.listTemplates();"
    + "return JSON.stringify((r||[]).map(function(t){return t.id;}));})()")));
  ok(plainIds.indexOf('项目周报') < 0 && plainIds.indexOf('里程碑交付') < 0,
    '步8-4 ★★ 不传 kind 时交付卡一张都不在普通模板池里（数据源剔除）',
    'n=' + plainIds.length);
  ok(plainIds.indexOf('plan-project') >= 0 && plainIds.indexOf('plan-iteration') >= 0,
    '步8-5 反向：计划层模板**在**普通池里（它是作品模板，不是工具级资源）');

  // ======================================================================
  console.log('\n--- 步 9：★ 整轮跑完，正文一个字节没变，库里只多了那一张卡 ---');
  ok(md5(DOC_REL) === BASE_MD5, '步9-1 ★★★ 正文 md5 == 开局基线（走查只读、不动作品）',
    BASE_MD5.slice(0, 8) + ' → ' + md5(DOC_REL).slice(0, 8));
  const afterCards = listLib('设定/客户');
  ok(afterCards.length === BASE_CARDS.length + 1 && afterCards.indexOf('王供.md') >= 0,
    '步9-2 客户卡目录只多了 王供.md 一张（其余零新增）', J(afterCards));
  ok(listLib('设定/同事').join(',') === '李工.md', '步9-3 同事目录原样（没有被动过）');

  // ======================================================================
  console.log('\n============================================');
  console.log('  批 7b 走查（断言计数与收尾走 kit.reporter）');
  T.done(P);
  setTimeout(() => process.exit(process.exitCode || 0), 400);
})().catch((e) => {
  console.log('\n[PROBE ERROR] ' + ((e && e.stack) || e));
  process.exitCode = 2;
});
