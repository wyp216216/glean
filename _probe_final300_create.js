/* ============================================================================
 * _probe_final300_create.js —— 3.0.0 走查 · 创作全链（一条链走到底）
 *
 *   建作品 → 人物卡 → 关系图 → 大纲落成 → 写作 → 投稿出包
 *
 * 为什么必须一条链跑（而不是拆成六个探针各跑一遍）：
 *   这条链的价值在**接力**——大纲落成出来的章文件名，必须能被写作态打开、能被投稿出包
 *   当成源文件、能被关系图扫库**排除**。任何一环换口径（比如落成写 `第1卷-少年游/001-楔子.md`
 *   而大纲标记写 `[[001-楔子]]`），单环节全绿、串起来就断。批 6c CHG-16 就是这类病根。
 *
 * 六段（每段都验到**磁盘**，不只验 DOM 说了什么）：
 *   A 开局：库是**空的**（这一轮所有内容都由产品自己建出来）
 *   B 建作品：`设定/` + `大纲.md` 经 `file:create` / `file:write` 真落盘
 *   C 人物卡：两张卡被 `novel:cards` 认出来
 *   D 关系图：`novel:relScan` 只扫 `设定/`；三层边齐；weak 默认不可见；画布真有内容
 *   E 大纲落成：两章真建、大纲写回标记、二次落成幂等；★ 章里的 `[[X]]` 不进关系图
 *   F 写作：编辑态改一句 → Ctrl+S 真落盘（md5 变）
 *   G 投稿出包：产物真落盘、正文一字不动
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方：
 *   RUN=1 PORT=95xx bash _launch_portable300.sh _probe_final300_create.js create
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const kit = require('./tests/walkthrough/_probe-kit');

const ARG = process.argv.slice(2);
const argOf = (n, d) => { const i = ARG.indexOf('--' + n); return i >= 0 ? ARG[i + 1] : d; };
const PORT = Number(argOf('port', 9501));
const LIB = argOf('lib', 'D:/tmp/f300-lib-create');

const T = kit.reporter();
const ok = T.ok;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };

const VOL = '第1卷-少年游';
const CH1 = VOL + '/001-楔子.md';
const CH2 = VOL + '/002-雪夜.md';
const TARGET = '走查刊';

const OUTLINE = [
  '# 第一卷 少年游',
  '',
  '## 楔子',
  '',
  '雨下了三天，镇口的青石路被泡得发亮。',
  '',
  '## 雪夜',
  '',
  '他推开门，看见 [[玉玄枢]] 站在雪里。',
  '',
].join('\n');

// 三张卡的 body 特意把三层边各写一条（weak / strong / labeled 见 renderer.js linksOfBody 判据）：
//   · 外貌段随手提一句 `[[沈砚]]`            → weak（默认不可见）
//   · `### 关系` 段里裸写 `[[玉玄枢]]`       → strong（默认可见）
//   · `- [[沈砚]] 同门师兄`（列表 + 一句话） → labeled（默认可见，压过 strong）
const CARDS = [
  '# 人物册',
  '',
  '## 玉玄枢',
  '',
  '> 类型：人物 ｜ 别名：小玉 ｜ 一句话：白衣银发，眉心一点朱砂',
  '',
  '### 外貌',
  '',
  '常年一身素白广袖。与 [[沈砚]] 同出师门。',
  '',
  '### 关系',
  '',
  '- [[沈砚]] 同门师兄',
  '',
  '## 沈砚',
  '',
  '> 类型：人物 ｜ 一句话：青衫书生，随身一柄折扇',
  '',
  '### 外貌',
  '',
  '瘦，袖口总沾着墨。',
  '',
  '### 关系',
  '',
  '[[玉玄枢]]',
  '',
].join('\n');

(async () => {
  const P = await kit.connect({ port: PORT });
  const L = kit.library(LIB);
  console.log('===== 3.0.0 走查 · 创作全链（port=' + PORT + ' lib=' + LIB + '）=====');

  /* ==================== A 开局 ==================== */
  console.log('\n--- A 开局：库必须是空的 ---');
  ok(/^file:/.test(String(P.page && P.page.url)), 'A1 page 是 file:// 产物页（防连 about:blank 假红）',
    String(P.page && P.page.url).slice(-52));
  const READY = "typeof createEntry === 'function' ? 1 : 0";
  void READY;
  const globals = JSON.parse(String(await P.ev(`JSON.stringify({
    createEntry: typeof window.api.createEntry === 'function',
    writeFile: typeof window.api.writeFile === 'function',
    novelCards: typeof window.api.novelCards === 'function',
    relScan: typeof window.api.novelRelScan === 'function',
    packet: typeof window.api.novelSubmissionPacket === 'function',
    refresh: typeof refresh === 'function',
    planOutline: typeof planOutline === 'function',
    outlineBuildNow: typeof outlineBuildNow === 'function',
    relationCardsOf: typeof relationCardsOf === 'function',
    buildRelations: typeof buildRelations === 'function',
    relVisibleLinks: typeof relVisibleLinks === 'function',
    setView: typeof setView === 'function',
    openSubmissionPanel: typeof openSubmissionPanel === 'function',
    save: typeof save === 'function',
    markDirty: typeof markDirty === 'function'
  })`)));
  const missFn = Object.keys(globals).filter((k) => !globals[k]);
  ok(missFn.length === 0, 'A2 六段要走的产品入口都在（通道 + 纯函数 + 视图入口）', missFn.join(',') || '全在');

  const snap0 = L.snapshot();
  ok(Object.keys(snap0).length === 0, 'A3 ★ 开局库内**一个文件都没有**（这一轮所有产物都得是产品自己建的）',
    Object.keys(snap0).slice(0, 5).join(' ; ') || '(空)');
  ok(!L.exists('大纲.md') && !L.exists('设定') && !L.exists(VOL), 'A4 开局没有 大纲.md / 设定/ / 任一卷目录');

  /* ==================== B 建作品 ==================== */
  console.log('\n--- B 建作品：设定/ + 大纲.md 经产品写侧通道落盘 ---');
  const b1 = JSON.parse(String(await P.ev(`(async function(){
    var a = await window.api.createEntry('', '设定', 'dir');
    var b = await window.api.createEntry('', '大纲.md', 'file');
    var c = await window.api.writeFile('大纲.md', ${J(OUTLINE)});
    return JSON.stringify({dir:a, file:b, write:c});
  })()`)));
  ok(b1.dir && b1.dir.ok === true && b1.dir.kind === 'dir', 'B1 `file:create` 建出 设定/ 目录',
    J(b1.dir && (b1.dir.rel || b1.dir.error)));
  ok(b1.file && b1.file.ok === true && b1.file.rel === '大纲.md', 'B2 `file:create` 建出 大纲.md（无后缀也按 md 建）',
    J(b1.file && b1.file.rel));
  ok(b1.write && b1.write.ok === true, 'B3 `file:write` 把卷章结构写进大纲', J(b1.write && b1.write.ok));
  ok(L.exists('设定') && L.exists('大纲.md'), 'B4 磁盘上真有 设定/ 与 大纲.md');
  ok(!L.exists(VOL), 'B5 落成前**没有**卷目录（卷目录只能由落成动作生成，不靠手建）');

  /* ==================== C 人物卡 ==================== */
  console.log('\n--- C 人物卡：novel:cards 认得出来 ---');
  const c1 = JSON.parse(String(await P.ev(`(async function(){
    var a = await window.api.createEntry('设定', '人物册.md', 'file');
    var b = await window.api.writeFile('设定/人物册.md', ${J(CARDS)});
    var r = await window.api.novelCards({});
    return JSON.stringify({mk:a, wr:b, r:r});
  })()`)));
  ok(c1.mk && c1.mk.ok === true, 'C1 `file:create` 在 设定/ 下建出 人物册.md', J(c1.mk && c1.mk.rel));
  ok(c1.wr && c1.wr.ok === true, 'C2 两张卡的正文写入成功', J(c1.wr && c1.wr.ok));
  const cards = (c1.r && c1.r.data && c1.r.data.cards) || [];
  const names = cards.map((x) => x.name).sort();
  ok(c1.r && c1.r.ok === true && cards.length === 2, 'C3 `novel:cards` 扫出 2 张卡（不是 0、不是把标题也当卡）',
    J(names));
  ok(names.indexOf('玉玄枢') >= 0 && names.indexOf('沈砚') >= 0, 'C4 两张卡名逐字正确（`##` 才是卡边界）', J(names));
  const files = (c1.r && c1.r.data && c1.r.data.files) || [];
  ok(files.length === 1 && files[0] === '设定/人物册.md', 'C5 只扫 设定/ 子树里的设定册', J(files));
  const dups = (c1.r && c1.r.data && c1.r.data.duplicates) || [];
  ok(dups.length === 0, 'C6 无重名冲突清单（同名卡跨文件才会进这个清单）', J(dups));

  /* ==================== D 关系图 ==================== */
  console.log('\n--- D 关系图：只扫 设定/ + 三层边 + weak 默认不可见 + 画布真有内容 ---');
  const d1 = JSON.parse(String(await P.ev(`(async function(){
    var r = await window.api.novelRelScan({});
    var src = (r && r.data && r.data.sources) || [];
    var cards = relationCardsOf(src);
    var g = buildRelations(cards);
    var vis = relVisibleLinks(g.links, REL_VISIBILITY);
    return JSON.stringify({ok:r&&r.ok, srcRels:src.map(function(s){return s.rel;}),
      nCards:cards.length, nodes:g.nodes, links:g.links, nVis:vis.length,
      vis:REL_VISIBILITY, layers:REL_LAYERS});
  })()`)));
  ok(d1.ok === true, 'D1 `novel:relScan` 通');
  ok(d1.srcRels.length === 1 && d1.srcRels[0] === '设定/人物册.md',
    'D2 ★ 扫库范围 = 只有 设定/ 子树（大纲.md 与库根其它文档都不进）', J(d1.srcRels));
  ok(d1.nodes.length === 2 && d1.nodes.filter((n) => n.placeholder).length === 0,
    'D3 建出 2 个**真节点**（无占位节点：两个名字都有卡）', J(d1.nodes.map((n) => n.name)));
  const layerCnt = {};
  for (const l of d1.links) layerCnt[l.layer] = (layerCnt[l.layer] || 0) + 1;
  ok(layerCnt.labeled >= 1, 'D4 labeled 层：`- [[沈砚]] 同门师兄` 的尾随说明被当成边标签', J(layerCnt));
  ok(layerCnt.strong >= 1, 'D5 strong 层：`### 关系` 段里裸写的 `[[玉玄枢]]`', J(layerCnt));
  ok(layerCnt.weak >= 1, 'D6 weak 层：外貌段随手提一句也算边（但默认不显示）', J(layerCnt));
  ok(d1.nVis === d1.links.filter((l) => l.layer !== 'weak').length && d1.nVis < d1.links.length,
    'D7 ★ weak 默认不可见（默认可见边数 = 总数 − weak 数，且严格小于总数）',
    d1.nVis + ' / ' + d1.links.length);

  await P.ev("setView('rel'); 1");
  await P.poll("!document.getElementById('rel-pane').classList.contains('hidden')", 8000);
  const relR = await P.rectOf('#rel-pane');
  ok(relR.w > 0 && relR.h > 0, 'D8 关系图面板真显出来（getBoundingClientRect 宽高 > 0）', J(relR));
  const sig = String(await P.ev("(function(){var c=document.querySelector('#rel-canvas canvas');"
    + "if(!c)return 'nocanvas';try{return String(c.toDataURL('image/png').length);}catch(e){return 'err:'+e.message;}})()"));
  ok(Number(sig) > 3000, 'D9 ★ 画布真有内容（toDataURL 长度 > 3000；空白画布只有几百）', sig);
  const relUi = JSON.parse(String(await P.ev(
    "JSON.stringify({n:relState.nodes.length, l:relState.links.length, v:Object.assign({},relState.visibility)})")));
  ok(relUi.n === d1.nodes.length && relUi.l === d1.links.length,
    'D10 UI 用的就是同一份数据（relState 与纯函数产出同数，不是两套口径）', J(relUi));
  await P.ev("setView('tree'); 1");

  /* ==================== E 大纲落成 ==================== */
  console.log('\n--- E 大纲落成：两章真建 + 大纲写回 + 幂等 + 章节不进关系图 ---');
  const e1 = JSON.parse(String(await P.ev(`(async function(){
    await refresh();
    var raw = await readOutlineText();
    var plan = planOutline(raw, outlineIndexRels());
    return JSON.stringify({len:raw.length, creates:plan.creates.map(function(c){return c.rel;}),
      skips:plan.skips, states:plan.states});
  })()`)));
  ok(e1.creates.length === 2, 'E1 落成计划算出 2 章待建', J(e1.creates));
  ok(e1.skips.length === 0, 'E2 首次落成没有可跳过的（磁盘上确实一章都没有）', J(e1.skips));
  ok(e1.creates[0] === CH1 && e1.creates[1] === CH2,
    'E3 ★ 章路径 = `第1卷-少年游/001-楔子.md`（卷目录名与章号都按大纲推出来）', J(e1.creates));

  await P.ev('outlineBuildNow()');
  await P.poll(`(function(){return true;})()`, 1000);
  const built = await P.poll(`(async function(){var r=await window.api.listTree();
    return (r&&r.flat?r.flat:[]).length >= 3;})()`, 15000);
  ok(L.exists(CH1) && L.exists(CH2), 'E4 ★★ 两章文件真落盘（磁盘证据，不看 toast）', J([L.exists(CH1), L.exists(CH2)]));
  void built;
  const ch1 = L.read(CH1);
  const ch2 = L.read(CH2);
  ok(ch1.indexOf('# 楔子') === 0 && ch1.indexOf('雨下了三天') > 0,
    'E5 章文件 = `# 章名` + 大纲里的梗概（打开就是一章，不用再手写标题）', J(ch1.slice(0, 24)));
  ok(ch2.indexOf('[[玉玄枢]]') > 0, 'E6 章正文里带着大纲写下的 `[[玉玄枢]]`（这些引用**不该**变成关系边）',
    J(ch2.trim().slice(-20)));
  const outlineAfter = L.read('大纲.md');
  ok(outlineAfter.indexOf('## 楔子 → [[第1卷-少年游/001-楔子]]') > 0,
    'E7 ★ 大纲被写回落成标记（标记带卷目录 → 跨卷重号不会串卷）',
    J((outlineAfter.split('\n').filter((l) => l.indexOf('→') >= 0)[0] || '').trim()));

  const e2 = JSON.parse(String(await P.ev(`(async function(){
    await refresh();
    var raw = await readOutlineText();
    var plan = planOutline(raw, outlineIndexRels());
    return JSON.stringify({creates:plan.creates.length, skips:plan.skips.length, wb:plan.writeBack});
  })()`)));
  ok(e2.creates === 0 && e2.skips === 2, 'E8 ★ 二次落成幂等：0 待建 / 2 跳过（R-05 绝不覆盖已经写过的东西）',
    J(e2));
  const markCount = (e2.wb.split('\n').filter((l) => l.indexOf('→ [[') >= 0).length);
  ok(markCount === 2, 'E9 写回标记不重复追加（幂等键就在标记本身，不是每次再缀一个 `→ [[…]]`）',
    'marks=' + markCount);

  const e3 = JSON.parse(String(await P.ev(`(async function(){
    var r = await window.api.novelRelScan({});
    var src = (r && r.data && r.data.sources) || [];
    var g = buildRelations(relationCardsOf(src));
    return JSON.stringify({n:src.length, rels:src.map(function(s){return s.rel;}),
      nodes:g.nodes.length, links:g.links.length});
  })()`)));
  ok(e3.n === 1 && e3.rels[0] === '设定/人物册.md',
    'E10 ★★ 反钉：库里多了 2 章正文之后，关系图扫库**仍然只有 1 篇设定**', J(e3.rels));
  ok(e3.nodes === d1.nodes.length && e3.links === d1.links.length,
    'E11 ★★ 反钉续：章正文里的 `[[玉玄枢]]` **没有**变成边（节点/边数与落成前逐数相同）',
    '前 ' + d1.nodes.length + '/' + d1.links.length + ' → 后 ' + e3.nodes + '/' + e3.links);

  /* ==================== F 写作 ==================== */
  console.log('\n--- F 写作：编辑态改一句 → 保存真落盘 ---');
  const baseMd5 = L.md5(CH1);
  await P.ev('openFile(' + J(CH1) + ', false)');
  const opened = await P.poll('currentRel === ' + J(CH1), 10000);
  ok(opened, 'F1 落成出来的那章能被产品自己打开（文件名与打开链路同一口径）', J(CH1));
  await P.ev("document.getElementById('btn-mode-edit').click(); 1");
  const editOn = await P.poll("mode === 'edit'", 8000);
  const saveR = await P.rectOf('#btn-save');
  ok(editOn && saveR.w > 0 && saveR.h > 0, 'F2 进编辑态，保存按钮真显出来（rect > 0）', J(saveR));
  const typed = String(await P.ev(`(function(){
    var add = '\\n\\n他推开木门，雪落了一肩。\\n';
    editorEl.value = String(editorEl.value || '').replace(/\\s+$/, '') + add;
    markDirty();
    return JSON.stringify({dirty:dirty, len:String(editorEl.value||'').length});
  })()`));
  const typedObj = JSON.parse(typed);
  ok(typedObj.dirty === true, 'F3 程序化写入后标脏（状态栏会亮「未保存」）', typed);
  await P.ev("document.getElementById('btn-save').click(); 1");
  const saved = await P.poll('dirty === false', 15000);
  ok(saved, 'F4 点保存后 dirty 归 false（走的是产品自己那条保存链路）');
  const ch1After = L.read(CH1);
  ok(ch1After.indexOf('他推开木门，雪落了一肩。') > 0, 'F5 ★★ 磁盘上真有这句（不是只改了内存）',
    J(ch1After.trim().slice(-18)));
  ok(L.md5(CH1) !== baseMd5, 'F6 章文件 md5 变了（保存真的写了盘）', baseMd5.slice(0, 8) + ' → ' + L.md5(CH1).slice(0, 8));
  const rawSync = await P.ev("(function(){return currentRaw === editorEl.value;})()");
  ok(rawSync === true, 'F7 currentRaw 与编辑器内容同步（保存后不再算脏）');

  /* ==================== G 投稿出包 ==================== */
  console.log('\n--- G 投稿出包：产物真落盘 + 正文一字不动 ---');
  const chMd5BeforePacket = L.md5(CH1);
  ok(!L.exists('投稿'), 'G1 出包前库里没有 投稿/ 目录（产物是这一轮的产出）');
  await P.ev('openSubmissionPanel(); 1');
  const listOk = await P.poll("!!document.querySelector('.sub-panel .sub-item')", 12000);
  const targets = await P.rowsOf('.sub-panel .sub-item .si-name');
  ok(listOk && targets.indexOf(TARGET) >= 0, 'G2 投稿面板列出「' + TARGET + '」（用户级投稿目标卡被读到）',
    J(targets.slice(0, 6)));
  const picked = String(await P.ev("(function(){var rows=[].slice.call(document.querySelectorAll('.sub-panel .sub-item'));"
    + "for(var i=0;i<rows.length;i++){var n=rows[i].querySelector('.si-name');"
    + "if(n&&n.textContent===" + J(TARGET) + "){rows[i].click();return 'ok';}}return 'miss';})()"));
  ok(picked === 'ok', 'G3 点中「' + TARGET + '」', picked);
  ok(await P.poll("!!document.querySelector('.sub-panel .sub-detail')", 8000), 'G4 详情区展开（校验 / 清单 / 出包四段）');
  const nCheck = Number(await P.ev("document.querySelectorAll('.sub-panel .sub-checklist input.cl-check').length"));
  ok(nCheck >= 5, 'G5 清单每行有勾选框', 'n=' + nCheck);
  const fnFinal = String(await P.ev("(function(){var r=[].slice.call(document.querySelectorAll('.sub-panel .sub-cl'));"
    + "for(var i=0;i<r.length;i++){if(r[i].dataset.k==='fileNameFinal'){"
    + "var v=r[i].querySelector('.cl-value');return v?v.textContent:'';}}return '';})()"));
  ok(/^走查库-001-楔子\.txt$/.test(fnFinal),
    'G6 ★ 清单上的「最终文件名」按卡的 `{book}-{chapter}-{author}` 收边得出（作者留空 → 无尾随 `-`）',
    J(fnFinal));
  const clickPack = String(await P.ev("(function(){var b=document.querySelector('.sub-panel .sub-act.primary');"
    + "if(!b)return 'nobtn';if(b.disabled)return 'disabled';b.click();return 'ok';})()"));
  ok(clickPack === 'ok', 'G7 点「出包并保存到投稿目录」', clickPack);
  ok(await P.poll("!!document.querySelector('.sub-panel .sub-saved')", 25000), 'G8 面板回显「已保存：…」');
  const savedTxt = await P.textOf('.sub-panel .sub-saved');
  const savedRel = (savedTxt.match(/已保存[\s:：]*([^\s　]+)/) || [])[1] || '';
  ok(savedRel === '投稿/' + TARGET + '/' + fnFinal,
    'G9 ★★ 产物相对路径 = 投稿/<目标卡>/<清单里那个文件名>（两处同值，不各算一遍）', J(savedRel));
  const pktFiles = L.list('投稿/' + TARGET);
  ok(pktFiles.indexOf(fnFinal) >= 0, 'G10 ★★ 磁盘上真有这个文件', J(pktFiles));
  ok(pktFiles.indexOf('投稿信.txt') >= 0, 'G11 投稿信非空 → 同目录写了 投稿信.txt', J(pktFiles));
  const pkt = L.read('投稿/' + TARGET + '/' + fnFinal);
  ok(pkt.indexOf('\n　　他推开木门') > 0 && pkt.indexOf('　　# 楔子') < 0,
    'G12 产物段落套了「首行缩进：2全角」，标题行按设计不缩进（规则只作用在副本上）',
    J(pkt.split('\n').slice(0, 4)));
  const flat = JSON.parse(String(await P.ev("(async function(){var r=await window.api.listTree();"
    + "return JSON.stringify((r&&r.flat?r.flat:[]).map(function(x){return x.rel||x.name||'';}));})()")));
  ok(flat.filter((r) => String(r).indexOf('投稿/') === 0).length === 0,
    'G13 ★ 产物不进文档列表（`投稿/` 在 SKIP_DIRS 里，不污染文档池 / 周报数字）',
    'flat=' + flat.length + ' 条');
  ok(flat.indexOf(CH1) >= 0 && flat.indexOf('大纲.md') >= 0,
    'G14 反向：正文与大纲仍在列表里（不是把整个库都跳过了）');
  ok(L.md5(CH1) === chMd5BeforePacket,
    'G15 ★★ 出包全程**没有回写正文**（章 md5 与出包前逐字节相同）',
    chMd5BeforePacket.slice(0, 8));
  void fs; void path;

  T.done(P);
})().catch((e) => { console.error('探针异常：' + ((e && e.stack) || e)); process.exitCode = 2; });
