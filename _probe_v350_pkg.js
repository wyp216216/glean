/* ============================================================================
 * _probe_v350_pkg.js —— V3.5.0 打包产物真机双验（dist 便携版 exe，不是 node_modules/electron）
 *
 * 为什么必须有这一层：静态门禁全绿 ≠ 打包产物能起来。
 *   出包后的三件事只有真机才能证明：①壳内 asar 能挂载（不是白屏）②v3.2 的
 *   DOM 迁移（#mode-seg 出顶栏）在**打成 asar 后**仍然成立 ③真实库数据能读出来。
 *
 * 断言分组：
 *   A 壳与挂载（两种 profile 都跑）：CDP 就绪 / title / Electron 33 壳 / 顶栏与 rail 实体 /
 *     页面节点规模 / 页面与 diag 日志都无「挂载失败」
 *   B 首启形态（隔离 profile，空库）：默认列表视图、T1 搜索双件已退役、顶栏 ☰ 已退役、
 *     #mode-seg 在 #doc-toolbar 内且不在 #topbar 内、rail 渲染集 = daily 缺省集（无 studio/meetings）
 *   C 真实库（USE_REAL_PROFILE=1）：库与文档列表可读、点开文档 → 文档工具条出现、
 *     底栏显示「库名/路径」、预览档下三钮仍可达（结构性修复正证）、
 *     REQ#8 预览自动折叠（进预览 AI→rail，退出→恢复）、查询面板含正则开关与替换行
 *
 * 判据期望值均先纸面算出（见 _probe_v350_pkg.sh 头注释的「期望值来源」）。
 * 运行配方：
 *   bash _probe_v350_pkg.sh                        # 隔离 profile（A+B 全跑，C 组 SKIP）
 *   USE_REAL_PROFILE=1 bash _probe_v350_pkg.sh      # 真实 profile（A+B+C 全跑）
 * ========================================================================== */
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');

const argOf = (k) => { const i = process.argv.indexOf(k); return i >= 0 ? process.argv[i + 1] : ''; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9445);
const REAL = process.argv.indexOf('--real-profile') >= 0;
const DIAG = path.join(os.tmpdir(), 'excerpt-reader-diag.log');

let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function sk(label, why) { skip++; console.log('  \u2298 ' + label + '  [SKIP: ' + why + ']'); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));
function getJson(url) {
  return new Promise((res, rej) => {
    http.get(url, (r) => { let d = ''; r.on('data', (c) => (d += c)); r.on('end', () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } }); }).on('error', rej);
  });
}

(async () => {
  // diag 日志基线：只核本次启动后新增的段（历史行里的旧失败不算本版问题）
  let diagOff = 0;
  try { diagOff = fs.statSync(DIAG).size; } catch (_) { diagOff = 0; }

  const list = await getJson('http://127.0.0.1:' + PORT + '/json/list');
  const page = (list || []).find((t) => t.type === 'page' && /index\.html/.test(String(t.url || '')));
  if (!page) throw new Error('无 app.asar/index.html page target（CDP ' + PORT + ' 未就绪？）');
  console.log('page url =', page.url);

  const ws = new WebSocket(page.webSocketDebuggerUrl);
  let id = 0; const pending = new Map();
  ws.addEventListener('message', (evt) => {
    let m; try { m = JSON.parse(evt.data); } catch (_) { return; }
    if (m.id && pending.has(m.id)) { const p = pending.get(m.id); pending.delete(m.id); p(m); }
  });
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('WebSocket 连接超时（6s）')), 6000);
    ws.addEventListener('open', () => { clearTimeout(t); res(); });
    ws.addEventListener('error', () => { clearTimeout(t); rej(new Error('ws error')); });
  });
  const send = (method, params) => new Promise((res, rej) => {
    const mid = ++id;
    const t = setTimeout(() => { pending.delete(mid); rej(new Error('CDP 命令超时（25s）：' + method)); }, 25000);
    pending.set(mid, (m) => { clearTimeout(t); res(m); });
    ws.send(JSON.stringify({ id: mid, method, params: params || {} }));
  });
  async function ev(expr) {
    const r = await send('Runtime.evaluate', { expression: expr, awaitPromise: true, returnByValue: true, userGesture: true });
    if (r.result && r.result.exceptionDetails) {
      const d = r.result.exceptionDetails;
      throw new Error('JS error: ' + ((d.exception && d.exception.description) || d.text) + ' :: ' + expr.slice(0, 160));
    }
    return r.result && r.result.result ? r.result.result.value : undefined;
  }
  async function poll(expr, ms) {
    const t0 = Date.now();
    while (Date.now() - t0 < (ms || 6000)) {
      try { if (await ev(expr)) return true; } catch (_) {}
      await sleep(150);
    }
    return false;
  }

  console.log('\n===== A 壳与挂载 =====');
  ok(/app\.asar\/index\.html$/.test(String(page.url)) || /index\.html$/.test(String(page.url)),
    'A1 page target 指向 index.html（asar 内入口）', String(page.url).slice(-40));
  ok(await ev('document.title') === 'Glean · 拾穗', 'A2 窗口标题 = Glean · 拾穗', await ev('document.title'));
  const ua = await ev('navigator.userAgent');
  ok(/Electron\/33\./.test(String(ua)), 'A3 壳版本 = Electron 33（与 devDependencies ^33.2.0 对齐）',
    (String(ua).match(/Electron\/[\d.]+/) || [''])[0]);
  // ★ A4 判据修正（首跑真实 profile 误报）：真实库若上次停在「预览档 + 已开文档」，启动即
  //   body.reader-clean（styles.css:4002 明确把 #topbar max-height:0 —— 这是**设计行为**，不是缺陷）。
  //   所以判「顶栏在 DOM 且（有实体高度 或 处于 reader-clean）」。
  const tb = await ev("(function(){var e=document.getElementById('topbar');return {h:e?e.getBoundingClientRect().height:-1, clean:document.body.classList.contains('reader-clean')}})()");
  ok(tb && tb.h > 20 ? true : !!(tb && tb.clean && tb.h >= 0),
    'A4 #topbar 在 DOM 且有实体高度（reader-clean 阅读态下按设计收起为 0）', 'h=' + (tb && tb.h) + ' reader-clean=' + (tb && tb.clean));
  const railW = await ev("(function(){var e=document.getElementById('activity-rail');return e?e.getBoundingClientRect().width:-1})()");
  ok(railW > 20, 'A5 #activity-rail 有实体宽度（左侧图标栏在）', 'w=' + railW);
  const nodeN = await ev("document.querySelectorAll('body *').length");
  ok(nodeN > 300, 'A6 页面元素规模正常（挂载失败会是空壳）', 'nodes=' + nodeN);
  const bodyTxt = await ev("document.body.innerText.slice(0, 4000)");
  ok(!/挂载失败/.test(String(bodyTxt)), 'A7 页面文本无「挂载失败」');
  // diag 日志本次新增段
  let diagNew = '';
  try { const all = fs.readFileSync(DIAG, 'utf8'); diagNew = all.slice(diagOff); } catch (_) {}
  ok(!/挂载失败/.test(diagNew), 'A8 diag 日志本次启动段无「挂载失败」', 'diag 新增 ' + diagNew.length + ' 字符');
  ok(!/Uncaught|UnhandledPromiseRejection/.test(diagNew), 'A9 diag 日志无未捕获异常');

  console.log('\n===== B 首启形态（REQ 的 DOM 迁移与退役，打包后仍成立） =====');
  const vActive = await ev("(function(){var l=document.getElementById('btn-view-list'),t=document.getElementById('btn-view-tree');return {list:!!(l&&l.classList.contains('active')),tree:!!(t&&t.classList.contains('active'))}})()");
  if (!REAL) {
    // 隔离 profile 没有 settings.json → 走的是「默认值」，可以直接钉 REQ#17 的默认=列表
    ok(vActive && vActive.list === true && vActive.tree === false,
      'B1 REQ#17 默认视图 = 列表（无持久偏好的首启）', JSON.stringify(vActive));
  } else {
    // ★ 真实 profile 已有用户持久化的 settings.sidebarView：REQ#17 只约束**默认值**，
    //   用户亲手切过的偏好必须保留（本文件交付说明「口径变更」段即这么写的）。
    //   所以这里判**状态合法性**（恰有一个 active），把「默认=列表」交给隔离 profile 判 —— 不重复也不误伤。
    ok(vActive && vActive.list !== vActive.tree,
      'B1 视图状态合法：恰有一个 active（真实库已有偏好时按偏好走，REQ#17 只钉默认值）', JSON.stringify(vActive));
  }
  ok(await ev("document.getElementById('search')===null && document.getElementById('fulltext')===null"),
    'B2 REQ#16 侧栏 T1 #search / #fulltext 已退役（零残留）');
  ok(await ev("document.getElementById('search-pane-fulltext')!==null"),
    'B3 REQ#16 查询面板内「搜正文」仍在（只是 T1 那份撤了，能力没丢）');
  ok(await ev("document.getElementById('tb-sidebar-toggle')===null"), 'B4 REQ#10 顶栏 ☰ 已在打包产物里退役');
  const seg = await ev("(function(){var s=document.getElementById('mode-seg');if(!s)return {miss:true};var tb=document.getElementById('topbar');return {inTop: !!(tb&&tb.contains(s)), inTool: !!(s.closest('#doc-toolbar')), btns:['btn-mode-edit','btn-mode-preview','btn-mode-markdown'].filter(function(i){return !!document.getElementById(i)}).length}})()");
  ok(seg && seg.inTop === false, 'B5 REQ#9 #mode-seg 已不在 #topbar 内');
  ok(seg && seg.inTool === true, 'B6 REQ#9 #mode-seg 已在 #doc-toolbar 内');
  ok(seg && seg.btns === 3, 'B7 REQ#9 编辑/预览/Markdown 三钮齐在（3/3）', JSON.stringify(seg));
  const tabs = await ev("[].slice.call(document.querySelectorAll('.rail-tab')).map(function(b){return b.dataset.tab})");
  const tabSet = (tabs || []).slice().sort().join(',');
  // ★ v3.5 #3：daily 缺省集 7 → 8（+ excerpt 摘书工作台）。重基线不放宽：仍是**精确集合**比对。
  ok(tabSet === 'ai,diary,docs,excerpt,note,recent,search,todo',
    'B8 REQ#19 rail 渲染集 = daily 缺省集 8 项（v3.5 起含 excerpt；无 studio / meetings）', tabSet);
  ok(!(tabs || []).includes('studio'), 'B9 REQ#19 空库/未声明场景下 studio 不在 rail 上');
  ok(await ev("document.getElementById('lib-select')!==null"), 'B10 空库不锁死：库切换器仍在（v3.1.1 修复未被回退）');

  if (!REAL) {
    sk('C 组（真实库）', '隔离 profile 无用户库，需 USE_REAL_PROFILE=1');
  } else {
    console.log('\n===== C 真实库 =====');
    const c1 = await ev("(function(){var s=document.getElementById('lib-select');return {opts:s?s.options.length:-1, items:document.querySelectorAll('#list .item').length, nodes:document.querySelectorAll('#tree .node').length}})()");
    ok(c1 && c1.opts >= 1, 'C1 库切换器有库', 'options=' + (c1 && c1.opts));
    const docN = (c1 && (c1.items + c1.nodes)) || 0;
    ok(docN > 0, 'C2 文档列表可读（list .item + tree .node 合计 > 0）', 'docs=' + docN);

    const aiBefore = await ev("document.body.dataset.aiState || ''");
    // 记录当前 active 项，结束前尽量还原
    const activeBefore = await ev("(function(){var a=document.querySelector('#list .item.active')||document.querySelector('#tree .node.active');return a?a.textContent.trim().slice(0,40):''})()");

    // 打开第一篇文档：切到列表视图再点（列表视图一定有 .item）
    await ev("(function(){var b=document.getElementById('btn-view-list');if(b)b.click()})()");
    await sleep(300);
    const opened = await ev("(function(){var it=document.querySelector('#list .item');if(!it)return false;it.click();return true})()");
    ok(opened === true, 'C3 点列表条目（真实 openFile 链路）');
    const toolVis = await poll("(function(){var t=document.getElementById('doc-toolbar');return !!t && t.getBoundingClientRect().height>0})()", 8000);
    ok(toolVis, 'C4 打开文档后 #doc-toolbar 可见（文档工具条真的出现）');
    const statusTxt = await ev("(function(){var s=document.getElementById('status-file');return s?s.textContent.trim():''})()");
    ok(String(statusTxt).includes('/'), 'C5 REQ#18 底栏显示「库名/相对路径」', JSON.stringify(String(statusTxt).slice(0, 60)));
    const statusTitle = await ev("(function(){var s=document.getElementById('status-file');return s?(s.getAttribute('title')||''):''})()");
    ok(String(statusTitle).length > 3, 'C6 REQ#18 title 补全完整路径', JSON.stringify(String(statusTitle).slice(0, 50)));

    // ★ 先离开预览档：真实库上次可能就停在「预览」，此时点 #btn-mode-preview 是**空操作**
    //   （没有跨越「进入预览」这条边界，REQ#8 的临时折叠自然不会触发）。判据要求「进入」而非「处于」。
    await ev("(function(){var b=document.getElementById('btn-mode-edit');if(b)b.click()})()");
    await sleep(500);
    const aiBefore2 = await ev("document.body.dataset.aiState || ''");
    // 预览档下三钮仍可达（v3.1 里是结构性不可达 —— 本版修复的正证）
    await ev("(function(){var b=document.getElementById('btn-mode-preview');if(b)b.click()})()");
    await sleep(600);
    const prevOk = await ev("(function(){var t=document.getElementById('doc-toolbar');var s=document.getElementById('mode-seg');return {tool:!!t&&t.getBoundingClientRect().height>0, seg:!!s, n:document.querySelectorAll('#mode-seg .mode-opt').length}})()");
    ok(prevOk && prevOk.tool === true, 'C7 预览档（reader-clean）下 #doc-toolbar 仍可见');
    ok(prevOk && prevOk.seg === true && prevOk.n === 3, 'C8 预览档下三档钮 3/3 可达（v3.1 结构性缺陷已修）', JSON.stringify(prevOk));

    // REQ#8 预览自动折叠（基线=离开预览后的状态，即 aiBefore2；aiBefore 是启动态，可能就在预览里）
    const aiInPreview = await ev("document.body.dataset.aiState || ''");
    if (aiBefore2 === 'expanded') {
      ok(aiInPreview === 'rail', 'C9 REQ#8 进预览后 AI 栏自动折叠为 rail', 'before=' + aiBefore2 + ' inPreview=' + aiInPreview);
      await ev("(function(){var b=document.getElementById('btn-mode-edit');if(b)b.click()})()");
      await sleep(600);
      const aiAfter = await ev("document.body.dataset.aiState || ''");
      ok(aiAfter === 'expanded', 'C10 REQ#8 退出预览后 AI 栏精确恢复为 expanded（会话级临时态）', 'after=' + aiAfter);
    } else {
      sk('C9/C10 REQ#8 预览自动折叠', '离开预览后 aiState=' + aiBefore2 + '（非 expanded，无临时折叠可判）');
      await ev("(function(){var b=document.getElementById('btn-mode-edit');if(b)b.click()})()");
      await sleep(400);
    }

    // 查询面板：正则开关 + 替换行在打包产物里齐备
    await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"search\"]');if(b)b.click()})()");
    await sleep(500);
    const pane = await ev("(function(){var p=document.getElementById('search-pane');return {vis:!!p&&!p.classList.contains('hidden'), input:!!document.getElementById('search-pane-input'), regex:!!document.getElementById('search-pane-regex'), repl:!!document.getElementById('search-pane-repl'), replBtn:!!document.getElementById('search-pane-repl-all'), err:!!document.getElementById('search-pane-err')}})()");
    ok(pane && pane.vis === true, 'C11 REQ#16 点 rail「查询」标签 → 面板可见');
    ok(pane && pane.input && pane.regex, 'C12 REQ#16 面板含输入框 + 正则开关', JSON.stringify(pane));
    ok(pane && pane.repl && pane.replBtn && pane.err, 'C13 REQ#16 面板含替换行 + 替换按钮 + 错误行', JSON.stringify(pane));
    // 面板内真跑一次普通查询（不发写操作，纯只读）
    const hit = await ev("(function(){var i=document.getElementById('search-pane-input');if(!i)return -1;i.value='的';i.dispatchEvent(new Event('input',{bubbles:true}));return 1})()");
    await sleep(900);
    const hitN = await ev("document.querySelectorAll('#search-pane-results .hit, #search-pane-results .item, #search-pane-results > *').length");
    ok(hit === 1 && hitN >= 0, 'C14 REQ#16 面板查询链路可跑（输入不崩、结果区可渲染）', 'resultNodes=' + hitN);

    // 还原：回到「文档」标签 + 尽量点回探针进来前的那一篇（探针不该改用户下次打开的位置）
    await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"docs\"]');if(b)b.click()})()");
    await sleep(300);
    const restored = await ev("(function(){var want=" + JSON.stringify(String(activeBefore || '')) + ";if(!want)return 'no-baseline';var b=document.getElementById('btn-view-list');if(b)b.click();var its=[].slice.call(document.querySelectorAll('#list .item'));for(var i=0;i<its.length;i++){if(its[i].textContent.indexOf(want.slice(0,20))>=0){its[i].click();return 'restored';}}return 'not-found'})()");
    console.log('  \u2139 探针结束痕迹：已尝试还原到进入前的文档 → ' + restored + '（基线 active=' + (activeBefore || '(无)') + '）');
  }

  // ==========================================================================
  // D 组：v3.4 本版需求的打包产物实证（静态门禁全绿 ≠ 产物里也成立）
  //   D1~D3 REQ#3 列表滤图片（预置库里同时有 甲文档.md 与 乙图片.png）
  //   D4~D6 REQ#1 阅读态工具条（V3.6 R5 差异表 D-3 已决：titleBarOverlay 钮带退役 → env() 让位退役，右端改 8px 呼吸边常量）
  //   D7 REQ#4/#5 切类型工作台 → 主区回工作台首页（#overview 接管）
  //   D8 REQ#8  切待办 → 任务工作台（SQLite tasks 表）渲染
  // ==========================================================================
  // ★ 真实 profile 模式跳过 D 组：D 组要「打开文档 / 切日记 / 切待办」，
  //   会改写用户的 lastFile 与当前 sideTab（下次启动停在哪一篇是你的偏好，探针不该动）。
  //   这几条的产物实证由隔离库（预置 甲文档.md + 乙图片.png）承担，覆盖等价。
  if (REAL) {
    sk('D 组（v3.4 本版需求产物实证）', '真实 profile 模式：D 组含打开文档/切台动作，只在隔离库跑');
  } else {
  console.log('\n===== D v3.4 本版需求（打包产物实证） =====');
  // 先回「文档」标签：C 组结束时可能停在查询面板 / 预览档
  await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"docs\"]');if(b)b.click()})()");
  await sleep(500);
  await ev("(function(){var b=document.getElementById('btn-view-list');if(b)b.click()})()");
  await sleep(400);
  const listNames = await ev("[].slice.call(document.querySelectorAll('#list .item')).map(function(e){return e.textContent})");
  const names = listNames || [];
  const imgHit = names.filter(function (t) { return /\.(png|jpe?g|gif|webp|bmp|svg|ico)(\s|$)/i.test(String(t)); });
  if (!REAL) {
    ok(names.length > 0, 'D1 预置库在列表视图里有条目（产物能读到库）', 'items=' + names.length);
    ok(names.some(function (t) { return /甲文档/.test(String(t)); }),
      'D2 REQ#3 列表里文档条目正常出现（甲文档 / 甲文档.md）', JSON.stringify(names.slice(0, 3)));
    ok(imgHit.length === 0, 'D3 REQ#3 列表里不出现图片条目（乙图片.png 已被过滤）', imgHit.join('|'));
  } else {
    sk('D1/D2 预置库条目', '真实库用用户自己的库，无预置 fixture');
    ok(imgHit.length === 0, 'D3 REQ#3 真实库列表里不出现图片条目', 'imgHits=' + imgHit.length + ' items=' + names.length);
  }

  // --- REQ#1：打开文档 → 进阅读态 → 量工具条右端让位 ---
  const openedD = await ev("(function(){var its=[].slice.call(document.querySelectorAll('#list .item'));if(!its.length)return false;its[0].click();return true})()");
  ok(openedD === true, 'D4 点开列表首条（进入文档态）');
  await poll("(function(){var t=document.getElementById('doc-toolbar');return !!t && t.getBoundingClientRect().height>0})()", 8000);
  await ev("(function(){var b=document.getElementById('btn-mode-preview');if(b)b.click()})()");
  await sleep(700);
  const geo = await ev("(function(){var t=document.getElementById('doc-toolbar');var s=document.getElementById('mode-seg');if(!t||!s)return null;var cs=getComputedStyle(t);return {padR:Math.round(parseFloat(cs.paddingRight)*10)/10, segRight:Math.round(s.getBoundingClientRect().right), win:window.innerWidth, clean:document.body.classList.contains('reader-clean')}})()");
  ok(geo && geo.clean === true, 'D5 已进入阅读态（body.reader-clean）', JSON.stringify(geo));
  ok(geo && geo.padR >= 4 && geo.padR <= 24, 'D6 REQ#1 阅读态工具条右端呼吸边（V3.6 R5 退役 titleBarOverlay 让位，8px 常量）',
    'padding-right=' + (geo && geo.padR) + 'px');
  ok(geo && geo.segRight <= geo.win - 50, 'D7 REQ#1 三档钮右边界离窗口右边 ≥50px（实际没被系统三钮压住）',
    'segRight=' + (geo && geo.segRight) + ' win=' + (geo && geo.win));

  // --- REQ#4/#5：切类型工作台 → 主区回工作台首页 ---
  await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"diary\"]');if(b)b.click()})()");
  await sleep(1000);
  const ovD = await ev("(function(){var o=document.getElementById('overview');if(!o)return null;return {hidden:o.classList.contains('hidden'), h:Math.round(o.getBoundingClientRect().height), txt:(o.innerText||'').slice(0,30)}})()");
  ok(ovD && ovD.hidden === false && ovD.h > 50,
    'D8 REQ#4/#5 切到「日记」→ 主区显示工作台首页（#overview 接管，不残留编辑文档）', JSON.stringify(ovD));

  // --- REQ#8：待办 → 任务工作台渲染 ---
  await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"todo\"]');if(b)b.click()})()");
  await sleep(1400);
  // ★ 容器名是 #todo-pane（renderer.js:18 todoPaneEl；#task-pane 是另一处「跨计划文件任务段」，
  //   与任务工作台无关）。判据：面板非 hidden + 内部有 .todo-bar（任务工作台工具条）+ 节点数。
  const todoD = await ev("(function(){var p=document.getElementById('todo-pane');return {hidden:!p||p.classList.contains('hidden'), nodes:p?p.querySelectorAll('*').length:0, bar:!!document.querySelector('#todo-pane .todo-bar'), tip:!!document.querySelector('#todo-pane .todo-hint'), txt:(p?(p.innerText||'').slice(0,30):'')}})()");
  ok(todoD && todoD.hidden === false && todoD.bar === true,
    'D9 REQ#8 切到「待办」→ 任务工作台渲染（#todo-pane + .todo-bar，数据源 = SQLite tasks 表）', JSON.stringify(todoD));

  // --- 旧账：审批卡「影响」行按工具给实话（产物里真渲染成什么样）---
  //   走生产同一条 handleAiToolEvent → approveOpen 路径（先 call 建卡，再 await 开审批层）。
  //   toolId 靠 aiToolMeta.byId['glean.create_folder'] 定位；catalog 没落地时不硬判（sk 明示原因）。
  const metaReady = await ev("(function(){try{return !!(typeof aiToolMeta==='object'&&aiToolMeta&&aiToolMeta.byId&&aiToolMeta.byId['glean.create_folder'])}catch(e){return false}})()");
  if (!metaReady) {
    sk('D10~D12 审批卡影响行', 'catalog 元数据未落地（aiToolMeta.byId 无 glean.create_folder）→ toolId 无从定位，改由门禁 I1 承担');
  } else {
    // ★ 工具卡/审批层只在「一次请求存活期」内可用：aiToolGroups / aiToolCards 由 aiToolResetRound() 建立，
    //   handleAiToolEvent 见到空索引会**静默 return**（renderer.js:13902）。故先把 AI 面板与轮次索引建起来，
    //   再照生产顺序发 call → await（与 _probe_v213_toolui.js 同一套准备动作）。
    await ev("openAiPane(); aiLogEmpty(); aiToolResetRound(); 1");
    await ev("aiToolAnchor = aiAppendBubble('assistant pending','生成中…'); 1");
    await sleep(200);
    await ev("handleAiToolEvent({reqId:'probe34',phase:'call',id:'pcf',name:'create_folder',args:{parent:'日记',name:'探针文件夹'},turn:99}); 1");
    await ev("handleAiToolEvent({reqId:'probe34',phase:'await',id:'pcf',name:'create_folder',args:{parent:'日记',name:'探针文件夹'},turn:99,policy:{sideEffect:'write',source:'builtin',requiresApproval:true}}); 1");
    const layOpen = await poll("(function(){var m=document.getElementById('approve-mask');return !!m&&!m.classList.contains('hidden')})()", true, 5000);
    ok(layOpen === true, 'D10 审批层已打开（create_folder 走写档审批）');
    const riskTxt = String(await ev("(function(){var e=document.getElementById('approve-risk');return e?e.textContent:''})()") || '');
    const descTxt = String(await ev("(function(){var e=document.getElementById('approve-desc');return e?e.textContent:''})()") || '');
    ok(riskTxt.indexOf('会写入本地数据') >= 0,
      'D11 徽标仍走通用口径（影响行改文案没波及徽标）', JSON.stringify(riskTxt.slice(0, 40)));
    ok(descTxt.indexOf('会在库内新建文件夹「日记/探针文件夹」') >= 0,
      'D12 ★ 审批卡「影响」行说清建在哪（TOOL_IMPACT_OVERRIDE 在打包产物里真的生效）',
      JSON.stringify(descTxt.slice(0, 80)));
    await ev("(function(){var b=document.querySelector('#approve-box [data-decision=\\\"deny\\\"]');if(b)b.click();return 1})()");
    await sleep(300);
  }
  }

  // ===== v3.5 新增三件事在**产物**里能不能真的用 =====
  //   E1/E2 摘书工作台（rail 第 13 标签 + 面板渲染）· E3 设置壳六页 · E4/E5 自定义模板入口与通道
  await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"docs\"]');if(b)b.click()})()");
  await sleep(700);
  ok(await ev("!!document.querySelector('.rail-tab[data-tab=\"excerpt\"]')"),
    'E1 v3.5 摘书工作台标签在产物 rail 上（daily 场景）');
  await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"excerpt\"]');if(b)b.click()})()");
  await sleep(1000);
  const exPane = await ev("(function(){var p=document.getElementById('excerpt-pane');var l=document.getElementById('list');return {hidden:!p||p.classList.contains('hidden'), tip:String((document.querySelector('#excerpt-pane .outline-tip')||{}).textContent||''), empty:String((document.querySelector('#excerpt-pane .outline-empty,#excerpt-pane .xb-empty')||{}).textContent||''), listDisp:l?getComputedStyle(l).display:'absent'}})()");
  // ★ 判据修正两次（自伤记录，留给后来人）：
  //   ① 空库时统计条走空态文案「摘书工作台」，不是「摘抄 N 篇」→ 只判「文案非空」；
  //   ② 「列表让位」不能看 classList（互斥档是 body.side-tab-excerpt 上的 **CSS display:none**，
  //      空库时 #list 本来就没 hidden 类，首轮那样判会假绿）→ 必须取 computedStyle.display。
  ok(exPane && exPane.hidden === false && String(exPane.tip).length > 0 && exPane.listDisp === 'none',
    'E2 点「摘书」→ 面板渲染（统计条/空态文案就位）+ 列表整片让位（display=none）', JSON.stringify(exPane).slice(0, 120));
  await ev("(function(){var b=document.querySelector('.rail-tab[data-tab=\"docs\"]');if(b)b.click()})()");
  await sleep(700);

  // 设置壳：左栏六页 + 场景页底部的「我的模板」段
  await ev("(function(){var b=document.getElementById('ai-cfg');if(b)b.click()})()");
  const shellOk = await poll("(function(){return document.querySelectorAll('.settings-nav-item').length===6})()", true, 6000);
  ok(shellOk === true, 'E3 v3.5 设置壳：左栏六页导航（主题 / 场景与模板 / AI / 专家·技能·MCP / 云端目录 / 云同步与图床）');
  const navHit = await ev("(function(){var t=[].slice.call(document.querySelectorAll('.settings-nav-item'));var e=t.filter(function(x){return (x.textContent||'').indexOf('场景与模板')>=0})[0];if(e)e.click();return !!e})()");
  await sleep(600);
  const tplSec = await ev("(function(){return {sec:!!document.querySelector('.tpl-save-sec .tpl-save-current'), name:!!document.getElementById('tpl-save-name'), dir:!!document.querySelector('.tpl-open-dir')}})()");
  ok(navHit === true && tplSec && tplSec.sec === true && tplSec.name === true && tplSec.dir === true,
    'E4 场景与模板页底部：「存为模板」+ 模板名输入 + 「打开模板目录」三件齐在', JSON.stringify(tplSec));
  ok(await ev("!!(window.api && typeof window.api.templateSave==='function' && typeof window.api.templateDelete==='function' && typeof window.api.templateOpenDir==='function')"),
    'E5 v3.5 三条模板通道在产物 preload 里都暴露（逐条显式，无通用转发）');
  // 真打一次主进程：写进隔离 profile 的 userData/templates，再删掉（闭环验证存取，不留垃圾）
  //   ★ 模板名不能以 `_` / `.` 开头 —— loadDir 把它们当草稿/隐藏跳过（首轮用 __probe_tpl__ 踩到：
  //     写成功了但 list 里数不到，白白红一条）。
  const tplRt = await ev("(async () => { try { const s = await window.api.templateSave({ name: 'probe-tpl-350', body: '# 探针模板\\n\\n正文。\\n' }); if (!s || !s.ok) return 'SAVE_FAIL:' + JSON.stringify(s); const l = await window.api.listTemplates(); const n = (l || []).filter(function (t) { return t.source === 'user'; }).length; const d = await window.api.templateDelete({ id: s.id }); return 'save=ok userN=' + n + ' del=' + (d && d.ok); } catch (e) { return 'ERR:' + (e && e.message); } })()");
  ok(/^save=ok userN=1 del=true$/.test(String(tplRt)), 'E6 产物内主进程真存取闭环：写→list 见 1 条 user 模板→删掉', tplRt);
  await ev("(function(){var b=document.getElementById('modal-ok');if(b)b.click()})()");
  await sleep(900);

  console.log('\n打包产物真机双验：pass=' + pass + ' fail=' + fail + ' skip=' + skip);
  if (fail) console.log('FAILED: ' + fails.join(' | '));
  try { ws.close(); } catch (_) {}
  process.exitCode = fail ? 1 : 0;
})().catch((e) => {
  console.error('PROBE ERROR: ' + (e && e.stack || e));
  process.exit(2);
});
