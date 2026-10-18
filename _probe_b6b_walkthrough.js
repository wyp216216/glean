/* ============================================================================
 * _probe_b6b_walkthrough.js —— 批 6b CDP 真机走查（T-18 关系图 / T-21 零语法入口）
 *
 * 这轮必须证明的三件事（门禁证明不了的）：
 *   ① **关系图真的渲染出来了**：echarts 实例吃到了 nodes/links、三层开关真的改边数、
 *      点节点真的把光标落到那张卡的首行；
 *   ② **双链补全真的弹出来了**：打「[[沈」→ 浮层可见 + 候选带类型标签 → 回车补成 `[[沈砚舟]]`；
 *   ③ **宽容提示不擅自改文件**：跑完「语法体检」后四张设定卡的 md5 一个都没变。
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返回 'none'）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b6b.sh。
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ARG = process.argv.slice(2);
const argOf = (name) => { const i = ARG.indexOf(name); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9381);
const LIB = argOf('--lib') || '';

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const J = (o) => JSON.stringify(o);
const md5 = (rel) => {
  try { return crypto.createHash('md5').update(fs.readFileSync(path.join(LIB, rel))).digest('hex'); }
  catch (_) { return '(读取失败)'; }
};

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
  // ★ 画布指纹（像素级判据）：getOption() 只说配置变了，说不了画面变了。
  //   采样 toDataURL 做哈希 —— 力导向有随机初值，所以它只用来证「重画发生了」。
  const canvasSigExpr = "(function(){var c=document.querySelector('#rel-canvas canvas');"
    + "if(!c)return 'nocanvas';var s=c.toDataURL();var h=0;"
    + "for(var i=0;i<s.length;i+=101){h=(h*31+s.charCodeAt(i))|0;}return h+':'+s.length;})()";
  const rectObj = async (sel) => {
    const s = String(await ev("(function(){var e=document.querySelector('" + sel + "');if(!e)return JSON.stringify({miss:1});var r=e.getBoundingClientRect();return JSON.stringify({w:Math.round(r.width),h:Math.round(r.height)});})()"));
    try { return JSON.parse(s); } catch (_) { return { miss: 1 }; }
  };

  await send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }
  const ready = await poll("typeof view === 'string' && typeof setView === 'function' && typeof renderRelations === 'function'"
    + " && typeof grammarToleranceCheck === 'function' && typeof wikiQueryAt === 'function'"
    + " && !!document.getElementById('rel-pane') && typeof relState === 'object'", 30000);
  if (!ready) { console.log('\n[BLOCKED] 批 6b 面板/函数未就绪（rel-pane 或关系图/语法函数缺一）'); ws.close(); process.exitCode = 3; return; }
  console.log('renderer 就绪（rel-pane / relState / 语法入口函数可达）');
  await ev("document.body.dataset.reducedMotion='on'; 1");
  await ev("if (typeof refresh === 'function') refresh(); 1");
  await sleep(1500);

  // ======================================================================
  console.log('\n--- 步 1：库 + 场景（关系图/语法入口都依赖 activeLibId） ---');
  {
    const info = JSON.parse(String(await ev("JSON.stringify({active:activeLibId,key:(typeof effectiveLibSceneKey==='function'?effectiveLibSceneKey():null),files:(flatFiles||[]).length})")));
    ok(info.active === 'lib-b6b', '步1-1 激活库 = fixture 库', 'active=' + info.active);
    ok(info.key === 'write', '步1-2 场景 = write（创作）', 'key=' + info.key);
    ok(info.files >= 6, '步1-3 索引里有 fixture 文档（4 张设定卡 + 正文 + 大纲）', 'files=' + info.files);
  }

  // ======================================================================
  console.log('\n--- 步 2：切「关系图」→ #rel-pane 真可见、其余面板尺寸为 0 ---');
  await ev("setView('rel'); 1");
  await poll("typeof relState==='object' && relState.nodes.length>0", 12000);
  await sleep(1200);
  {
    const r = await rectObj('#rel-pane');
    ok(r.w > 0 && r.h > 0, '步2-1 ★★ #rel-pane 可见（getBoundingClientRect 宽高 > 0，不是查 display）', J(r));
    ok(String(await ev('view')) === 'rel', '步2-2 view === rel');
    for (const sel of ['#tree', '#list', '#cardwall-pane', '#outline-pane']) {
      const x = await rectObj(sel);
      ok(x.w === 0 && x.h === 0, '步2-3 ★ ' + sel + ' 尺寸为 0（不与关系图抢空间）', J(x));
    }
  }

  // ======================================================================
  console.log('\n--- 步 3：图数据 = 4 张设定卡 / 5 条边（三层各有） ---');
  {
    const st = JSON.parse(String(await ev("JSON.stringify({nodes:relState.nodes.map(function(n){return {name:n.name,rel:n.rel,anchorLine:n.anchorLine,type:n.type,placeholder:!!n.placeholder};}),links:relState.links.map(function(l){return {s:l.source,t:l.target,layer:l.layer,label:l.label,line:l.line};})})")));
    console.log('    [diag] nodes = ' + J(st.nodes.map((n) => n.name)));
    console.log('    [diag] links = ' + J(st.links));
    const realN = st.nodes.filter((n) => !n.placeholder);
    const phN = st.nodes.filter((n) => n.placeholder);
    ok(realN.length === 4,
      '步3-1 真卡节点 4 个（四张卡各一个，不多不少）', 'real=' + realN.length);
    // ★★ 占位节点（提到但还没建卡）：没有它 echarts 会把这条边**静默丢弃**
    ok(phN.length === 1 && phN[0].name === '青崖山',
      '步3-1b ★★ 悬空 target「青崖山」产出占位节点（placeholder），不是被悄悄扔掉',
      J(phN));
    const cnt = { weak: 0, strong: 0, labeled: 0 };
    for (const l of st.links) if (cnt[l.layer] != null) cnt[l.layer]++;
    ok(st.links.length === 5 && cnt.weak === 1 && cnt.strong === 2 && cnt.labeled === 2,
      '步3-2 ★★ 边三层**全部产出**（提及 1 / 关系 2 / 标注 2）—— 不是提前过滤掉 weak', J(cnt));
    // ★ 不按下标取：labeled 两条（师门同袍 / 同门师弟）谁在前取决于卡文件顺序，
    //   写成 links[0].label 就是又拿断言去押顺序（批 6a 走查踩过 sort/顺序的坑）。
    const lbls = st.links.filter((l) => l.layer === 'labeled').map((l) => l.label);
    ok(lbls.length === 2 && lbls.indexOf('师门同袍') >= 0 && lbls.indexOf('同门师弟') >= 0
      && lbls.every((x) => !!x),
      '步3-3 ★★ labeled 层带上那句话（`- [[林清越]] 师门同袍` → label；两条都在）', J(lbls));
    const hasLine = st.links.every((l) => Number(l.line) > 0);
    ok(hasLine, '步3-4 ★ 每条边都存了源文件行号（点边跳回原文那一行靠它）', J(st.links.map((l) => l.line)));
    const node0 = st.nodes.filter((n) => n.name === '沈砚舟')[0] || {};
    ok(node0.type === 'character' && node0.rel === '设定/人物/沈砚舟.md' && Number(node0.anchorLine) >= 1,
      '步3-5 节点带 {rel, anchorLine, type}（点节点定位 / 分色都靠它）', J(node0));
    const ph0 = phN[0] || {};
    ok(ph0.placeholder === true && ph0.rel === null && ph0.anchorLine === null && ph0.type === 'custom',
      '步3-6 ★ 占位节点 rel/anchorLine 为 null、type=custom（它没有源文件，不能假装能跳转）', J(ph0));
  }

  // ======================================================================
  console.log('\n--- 步 4：★★ 反向钉 —— 设定外的 [[沈砚舟]] 不进图 ---');
  {
    const outside = JSON.parse(String(await ev("JSON.stringify({badNodes:relState.nodes.filter(function(n){return !n.placeholder && !/^设定\\//.test(n.rel);}).map(function(n){return n.rel;}),badSources:relState.links.filter(function(l){return l.s==='第1章'||l.s==='入山';}).map(function(l){return l.s;})})")));
    ok(outside.badNodes.length === 0, '步4-1 ★★ 没有节点来自 `设定/` 之外（正文/大纲是引用，不是关系）', J(outside.badNodes));
    ok(outside.badSources.length === 0, '步4-2 ★★ 没有边以正文/大纲里的卡名作 source', J(outside.badSources));
    const isIn = (await ev("(function(){return document.querySelector('#rel-pane').textContent.indexOf('第1章')>=0;})()"));
    ok(isIn === false, '步4-3 面板 DOM 文本里不出现「第1章」（真没进图，不是藏起来）');
  }

  // ======================================================================
  console.log('\n--- 步 5：三层开关（默认关 weak → 打开后边数变多） ---');
  {
    const acts = Number(await ev("document.querySelectorAll('#rel-pane .rel-act[data-layer]').length"));
    ok(acts === 3, '步5-1 三个层开关都在 DOM（提及 / 关系 / 标注）', 'n=' + acts);
    const vis0 = JSON.parse(String(await ev("JSON.stringify(relState.visibility)")));
    ok(vis0.weak === false && vis0.strong === true && vis0.labeled === true,
      '步5-2 ★ weak 默认隐藏（图太乱时先关它），strong/labeled 默认显示', J(vis0));
    const shown0 = Number(await ev("relChart.getOption().series[0].links.length"));
    ok(shown0 === 4, '步5-3 ★ 默认只画 4 条边（5 条里那条 weak 收着）', 'shown=' + shown0);
    // ★★ 配置数只说明「我传了几条」，不说明「画出来几条」——悬空边被 echarts 静默丢弃时
    //    links.length 照样从 4 变 5，而图上什么都没多。所以要再加一条**画布层**判据。
    const sig0 = String(await ev(canvasSigExpr));
    await ev("(function(){var b=document.querySelector('#rel-pane .rel-act[data-layer=\\\"weak\\\"]');if(b)b.click();return 1;})()");
    await sleep(1600);
    const shown1 = Number(await ev("relChart.getOption().series[0].links.length"));
    ok(shown1 === 5, '步5-4 ★★ 点「提及」开关后 5 条全画（三层可切换，不是画死的）', 'shown=' + shown1);
    const sig1 = String(await ev(canvasSigExpr));
    ok(sig0 !== 'nocanvas' && sig1 !== 'nocanvas' && sig0 !== sig1,
      '步5-5 ★★ 画布**像素真的变了**（不是只有配置对象变了）—— 力导向有随机初值，这条只证「重画发生了」，'
      + '「多出来的那条边画得对」由步 5b 的真机 SVG 逐字证明',
      sig0 + ' -> ' + sig1);
    const onNow = await ev("(function(){var b=document.querySelector('#rel-pane .rel-act[data-layer=\\\"weak\\\"]');return !!(b&&b.className.indexOf('on')>=0);})()");
    ok(onNow === true, '步5-6 该开关按钮进入 on 态（用户看得出当前开没开）');
  }

  // ======================================================================
  console.log('\n--- 步 5b：★★★ 真机 SVG 复算 —— 悬空边到底画没画出来（生产用 canvas，这里只为看清图形） ---');
  {
    // 先把「提及」打开，让那条悬空边进 option（否则它被可见性过滤，验不到丢弃）
    await ev("(function(){var b=document.querySelector('#rel-pane .rel-act[data-layer=\\\"weak\\\"]');if(b&&b.className.indexOf('on')<0)b.click();return 1;})()");
    await sleep(1400);
    // 换 svg 渲染器重画：canvas 看不出「有没有这个节点」，svg 的文本节点能直接读
    const swapped = await ev("(function(){try{relChart.dispose();}catch(e){}var box=document.getElementById('rel-canvas');"
      + "if(!box)return 0;relChart=window.echarts.init(box,null,{renderer:'svg'});relChart.setOption(relOption(),true);return 1;})()");
    await sleep(1400);
    const svgTxt = String(await ev("(function(){var s=document.querySelector('#rel-canvas svg');return s?s.textContent:'';})()"));
    const svgPaths = Number(await ev("document.querySelectorAll('#rel-canvas svg path').length"));
    ok(swapped === 1 && svgPaths > 0, '步5b-1 真机切 svg 渲染器重画成功（这一步只为了能读到图形文本，生产仍用 canvas）', 'paths=' + svgPaths);
    // ★★★ 这条才真正钉死「静默丢弃」：名字出现在 SVG 文本里 = 这个点真被画了
    ok(svgTxt.indexOf('青崖山') >= 0,
      '步5b-2 ★★★ 悬空节点「青崖山」真的画在图上（SVG 文本里有它）—— 修前它会被 echarts 静默丢弃，'
      + '配置里加了、图上什么都没有', J(svgTxt.slice(0, 60)));
    ok(svgTxt.indexOf('未建卡') >= 0,
      '步5b-3 ★★ 标签带「（未建卡）」记号 —— 绝不能让占位点长得像真卡（那是另一种误导）');
    // 恢复生产口径：关掉「提及」并让 canvas 重画
    await ev("(function(){var b=document.querySelector('#rel-pane .rel-act[data-layer=\\\"weak\\\"]');if(b&&b.className.indexOf('on')>=0)b.click();return 1;})()");
    await sleep(1200);
    ok(Number(await ev("document.querySelectorAll('#rel-canvas canvas').length")) >= 1,
      '步5b-4 恢复后画布回到 canvas（走查不改变生产渲染口径）');
  }

  // ======================================================================
  console.log('\n--- 步 6：echarts 真实例 + 点节点定位落到实处 ---');
  {
    const hasCanvas = Number(await ev("document.querySelectorAll('#rel-pane #rel-canvas canvas').length"));
    ok(hasCanvas >= 1, '步6-1 ★★ #rel-canvas 里真有 canvas（echarts 真画了，不是空 div）', 'canvas=' + hasCanvas);
    const boxR = await rectObj('#rel-canvas');
    ok(boxR.w > 0 && boxR.h > 0, '步6-2 画布容器有真实尺寸（高度由 CSS 算出）', J(boxR));
    const node = JSON.parse(String(await ev("JSON.stringify(relState.nodes.filter(function(n){return n.name==='沈砚舟';})[0]||{})")));
    await ev("relJumpTo(" + JSON.stringify(node.rel) + "," + Number(node.anchorLine || 1) + "); 1");
    await sleep(1600);
    const after = JSON.parse(String(await ev("JSON.stringify({rel:currentRel,line:(cm?cm.getCursor().line:null),mode:mode})")));
    ok(after.rel === node.rel, '步6-3 ★★ 点节点 → 打开了那张卡（当前文档 = 该节点 rel）', after.rel);
    ok(after.line === Number(node.anchorLine || 1) - 1, '步6-4 ★★ 光标落到卡首行（anchorLine 换算 0-based 行号，不是停在文件顶）',
      'cursorLine=' + after.line + ' 期望=' + (Number(node.anchorLine || 1) - 1));
    ok(after.mode === 'edit', '步6-5 跳过去仍在编辑视图（可直接改）', 'mode=' + after.mode);
  }

  // ======================================================================
  console.log('\n--- 步 7：★★ 语法体检只提议，不擅自改文件（md5 前后一致） ---');
  {
    const FILES = ['设定/人物/沈砚舟.md', '设定/人物/林清越.md', '设定/势力/天枢阁.md', '设定/人物/无名客.md'];
    const before = {};
    for (const f of FILES) before[f] = md5(f);
    await ev("grammarToleranceCheck(); 1");
    await sleep(1800);
    const nNotes = Number(await ev("document.querySelectorAll('#modal-body .gr-note').length"));
    ok(nNotes >= 2, '步7-1 ★ 体检列出 ≥2 条建议（忘写卡头 / 提到卡名没加双链）', 'notes=' + nNotes);
    const txt = String(await ev("(function(){var e=document.querySelector('#modal-body');return e?e.textContent:'';})()"));
    ok(txt.indexOf('没写卡头') >= 0, '步7-2 无名客（没卡头）被点名，措辞是「已按其他识别」不是报错', txt.slice(0, 60));
    ok(txt.indexOf('林清越') >= 0 && txt.indexOf('加为关系') >= 0, '步7-3 ★★ 天枢阁正文里的「林清越」只提议「加为关系？」（不擅自改成双链）');
    const after = {};
    for (const f of FILES) after[f] = md5(f);
    const same = FILES.every((f) => before[f] === after[f]);
    ok(same, '步7-4 ★★★ 四张设定卡 md5 全部未变 —— 「要动就点头」，提示本身一个字都没写盘', J(before));
    await ev("(function(){var b=document.getElementById('modal-cancel');if(b)b.click();return 1;})()");
    await sleep(500);
  }

  // ======================================================================
  console.log('\n--- 步 8：★★ 双链补全真弹出 → 回车补成 `[[沈砚舟]]` ---');
  {
    // 在已经打开的沈砚舟.md 末尾追加半截双链（等价于用户打到「他说[[沈」）
    await ev("(function(){var t=cm.getValue();cm.setValue(t+'\\n\\n他说[[沈');var L=cm.lastLine();cm.setCursor(L,cm.getLine(L).length);return 1;})()");
    const opened = await poll("(function(){var e=document.getElementById('wiki-pop');if(!e||e.className.indexOf('hidden')>=0)return false;var r=e.getBoundingClientRect();return r.width>0&&r.height>0;})()", 8000);
    const r = await rectObj('#wiki-pop');
    ok(opened && r.w > 0 && r.h > 0, '步8-1 ★★★ 打「[[沈」→ #wiki-pop 真的弹出且可见（rect 宽高 > 0）', J(r));
    const popTxt = String(await ev("(function(){var e=document.getElementById('wiki-pop');return e?e.textContent:'';})()"));
    ok(popTxt.indexOf('沈砚舟') >= 0, '步8-2 候选里有「沈砚舟」', popTxt.slice(0, 40));
    ok(popTxt.indexOf('（人物）') >= 0, '步8-3 ★★ 候选带**类型标签**「（人物）」，不是裸名字');
    const rows = Number(await ev("document.querySelectorAll('#wiki-pop .wi').length"));
    ok(rows >= 1, '步8-4 候选行已渲染（.wi）', 'rows=' + rows);
    // 真按回车（走 editorEl 上的捕获阶段监听，不直接调 wikiAccept）
    await ev("(function(){editorEl.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true,cancelable:true}));return 1;})()");
    await sleep(700);
    const tail = String(await ev("(function(){var v=cm.getValue();return v.slice(-14);})()"));
    ok(/他说\[\[沈砚舟\]\]$/.test(tail), '步8-5 ★★★ 回车后补成 `[[沈砚舟]]`（`]]` 自动闭合，用户只打了「沈」）', J(tail));
    const popHidden = await ev("(function(){var e=document.getElementById('wiki-pop');if(!e)return true;var r=e.getBoundingClientRect();return e.className.indexOf('hidden')>=0||r.width===0;})()");
    ok(popHidden === true, '步8-6 补完浮层自动收起（不留在屏幕上挡字）');
  }

  console.log('\n============================================');
  console.log('  批 6b 走查：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail) console.log('  FAILED: ' + fails.join(' / '));
  ws.close();
  setTimeout(() => process.exit(fail ? 1 : 0), 400);
})().catch((e) => {
  console.error('\n[FATAL] ' + (e && e.stack || e));
  process.exit(2);
});
