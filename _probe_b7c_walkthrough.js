/* ============================================================================
 * _probe_b7c_walkthrough.js —— 批 7c CDP 真机走查（T-26 rail 8→11 / 报告骨架 / 工作族三面板）
 *
 * 这轮必须证明的四件事（门禁证明不了的）：
 *   ① **rail 真的多出 3 个标签，顺序在真机上与契约一致**：门禁只读源码数组；真机要证
 *      渲染层按场景过滤后 DOM 里真有 11 池 / 9 渲染，且 project/task/meetings 紧邻 todo；
 *   ② **三个工作族面板真的各显各的**：点标签 → 面板 rect > 0、另两个 rect = 0、
 *      body class 跟着换，且**不污染 currentType**（它们不是内容类型）；
 *   ③ **报告骨架的「事实」是真的**：改动清单按 mtime 区间过滤（今天进 / 20 天前只进本月 /
 *      60 天前都不进）、计划任务只收 scope=plan_task（## 风险 段与正文 checkbox 不许混进来）、
 *      每个列出的文件都能在库里指到（D-63 对账）；
 *   ④ **「提示 + 生成」原则没破**：点「生成骨架」→ 进编辑器但**零写盘**（整库快照零变化）；
 *      只有用户按 Ctrl+S 并填了名字才落一份报告文件（快照只多这一份）。
 *
 * 判可见性一律 getBoundingClientRect()（display:none 下 getComputedStyle 不返回 'none'）。
 *
 * ★ 环境坑（批 7c 定因，写在这里免得下次再踩）：本仓多处 UI 是 **rAF 合并**的
 *   （syncWiki / syncSelbar / syncSlash …）。CDP 探针里页面 visibilityState = 'hidden'
 *   时 Chromium **直接暂停 rAF**，那些「只排帧」的路径永远不落地。本批 launcher 已加
 *   `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding
 *    --disable-features=CalculateNativeWinOcclusion` 让帧正常跑；报告骨架本身不走 rAF，
 *   所以本探针不依赖帧调度（真依赖时用 kit 的 P.frame()，禁 sleep 等）。
 *
 * ⚠ 不是 CI 门禁（不叫 _check_*）：需活体 app + 端口。配方见 _launch_b7c.sh（PORT 9421）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ARG = process.argv.slice(2);
const argOf = (n) => { const i = ARG.indexOf(n); return i >= 0 ? ARG[i + 1] : null; };
const PORT = Number(argOf('--port') || process.env.PROBE_CDP_PORT || 9421);
const LIB = argOf('--lib') || '';

const kit = require(path.join(__dirname, 'tests', 'walkthrough', '_probe-kit'));
const T = kit.reporter();
const ok = T.ok;
const sleep = kit.sleep;
const J = (v) => { try { return JSON.stringify(v); } catch (_) { return String(v); } };
const L = kit.library(LIB);

const PLAN_REL = '计划/迭代计划-Q4.md';
const MEET_REL = '会议/2026-10-16-会议记录.md';
const DOC_REL = '正文/新稿.md';
const MID_REL = '正文/中稿.md';
const OLD_REL = '正文/旧稿.md';
const OUT_REL = '报告/批7c-报告.md';

const RAIL_ORDER = 'docs,recent,search,diary,note,meeting,todo,project,task,meetings,ai';
const OFFICE_ORDER = 'meeting,docs,todo,project,task,meetings,search,recent,ai';

(async () => {
  const P = await kit.connect({ port: PORT });
  const ev = P.ev, poll = P.poll, rectOf = P.rectOf, rowsOf = P.rowsOf;
  await P.send('Runtime.enable', {});
  {
    const href0 = String(await ev('location.href'));
    ok(/^file:/.test(href0), 'P0 location.href 以 file:// 开头（防连 about:blank 假红）', href0);
    if (!/^file:/.test(href0)) throw new Error('page 非 file:// → 中止');
  }
  const READY = "typeof RAIL_TABS !== 'undefined' && RAIL_TABS.length === 11"
    + " && typeof railTabsForRender === 'function' && typeof applySideTab === 'function'"
    + " && typeof renderProjectPane === 'function' && typeof renderTaskPane === 'function'"
    + " && typeof renderMeetingsPane === 'function' && typeof genReportSkeleton === 'function'"
    + " && typeof buildReportSkeleton === 'function' && typeof saveReportDraftAs === 'function'"
    + " && !!document.getElementById('project-pane') && !!document.getElementById('task-pane')"
    + " && !!document.getElementById('meetings-pane') && !!cm";
  if (!(await poll(READY, 30000))) {
    console.log('\n[BLOCKED] 三面板 / 11 池 / 报告骨架函数未全部就绪');
    P.close(); process.exitCode = 3; return;
  }
  console.log('renderer 就绪（RAIL_TABS 11 / 三面板 / 报告骨架函数全可达）');
  await ev("if (settings.sidebarLevel !== 0) { persist({sidebarLevel:0, sidebarCollapsed:false}); applyCollapse(); } 1");
  await ev("document.body.dataset.reducedMotion='on'; 1");
  await sleep(300);

  /** 点 rail 标签（真 click）。当前标签且面板已开时 click 会收起面板 —— 故先归一化。 */
  const clickRail = async (id) => {
    const r = await ev("(function(){var id=" + JSON.stringify(id) + ";"
      + "if(settings.sideTab===id && sidebarLevelOf()===0) return 'already';"
      + "var b=document.querySelector('#activity-rail .rail-tab[data-tab=\"'+id+'\"]');"
      + "if(!b) return 'no-btn';b.click();return 'clicked';})()");
    await sleep(400);
    return r;
  };
  const railIds = async () => JSON.parse(String(await ev(
    "JSON.stringify([].slice.call(document.querySelectorAll('#activity-rail .rail-tab')).map(function(b){return b.dataset.tab;}))")));
  const paneTip = async (sel) => String(await ev("(function(){var e=document.querySelector(" + JSON.stringify(sel + ' .outline-tip') + ");"
    + "return e?String(e.textContent||'').trim():'';})()"));

  const BASE_MD5 = L.md5(DOC_REL);
  const BASE_SNAP = L.snapshot();

  // ======================================================================
  console.log('\n--- 步 1：★ 池子 11 项 + 顺序精确 + 三新标签语义可辨（裁决 A/B） ---');
  {
    const boot = JSON.parse(String(await ev(
      "JSON.stringify({lib:activeLibId,scene:effectiveLibSceneKey(),n:RAIL_TABS.length,"
      + "ids:RAIL_TABS.map(function(t){return t.id;}).join(','),"
      + "titles:{project:RAIL_TABS.filter(function(t){return t.id==='project';})[0].title,"
      + "task:RAIL_TABS.filter(function(t){return t.id==='task';})[0].title,"
      + "meetings:RAIL_TABS.filter(function(t){return t.id==='meetings';})[0].title,"
      + "meeting:RAIL_TABS.filter(function(t){return t.id==='meeting';})[0].title},"
      + "icons:RAIL_TABS.map(function(t){return t.id+'='+t.icon;}).join(' ')})")));
    ok(boot.lib === 'lib-b7c', '步1-1 激活库 = fixture 库', 'lib=' + boot.lib);
    ok(boot.scene === 'office', '步1-2 场景 = office（三新标签全挂的唯一工作场景）', 'scene=' + boot.scene);
    ok(boot.n === 11, '步1-3 ★★ RAIL_TABS 真机 11 项（原 8 + 工作族 3）', 'n=' + boot.n);
    ok(boot.ids === RAIL_ORDER, '步1-4 ★★★ 顺序精确：三新项紧跟 todo、ai 永远最后（顺序即契约）', boot.ids);
    ok(/项目工作台/.test(boot.titles.project),
      '步1-5 ★★ project 的 title 自证语义「项目工作台」（不是复用某个模糊名字）', boot.titles.project);
    ok(/任务清单/.test(boot.titles.task),
      '步1-6 ★★ task 的 title 说明它是「跨计划文件的任务清单」', boot.titles.task);
    ok(/会议/.test(boot.titles.meetings) && /工作台/.test(boot.titles.meetings),
      '步1-7 ★★★ meetings 的 title 同时带「会议」与「工作台」—— 与既有「会议周报」靠字面就能分开', boot.titles.meetings);
    ok(boot.titles.meeting === '会议周报（点击展开 / 收起侧栏）',
      '步1-8 ★★★ 反向钉：既有 meeting（会议周报）一字未动 —— 两个 id 两种语义，谁也别挤谁',
      boot.titles.meeting);
    const ic = JSON.parse(String(await ev(
      "JSON.stringify({progress:iconSvg('progress'),list:iconSvg('check-list'),stack:iconSvg('calendar-stack'),"
      + "dot:iconSvg('dot')})")));
    const isSvg = (s) => typeof s === 'string' && s.indexOf('<svg') >= 0 && s.length > 40;
    ok(isSvg(ic.progress) && isSvg(ic.list) && isSvg(ic.stack),
      '步1-9 ★★ 三个新图标都真在 icons.js 里出图形（不是 D5 幽灵名，也不是 dot 兜底）',
      [ic.progress.length, ic.list.length, ic.stack.length].join('/'));
    ok(ic.progress !== ic.list && ic.list !== ic.stack && ic.progress !== ic.stack,
      '步1-10 三个新图标互不相同（一眼能分开，不是同一个图形换个 key）');
    ok(ic.progress !== ic.dot && ic.stack !== ic.dot,
      '步1-11 ★ 新图标不是 dot 兜底（兜底会静默把「没这个图标」变成「一个点」）');
  }

  // ======================================================================
  console.log('\n--- 步 2：★★ office 场景真机渲染 9 个标签（11 池 ∩ 场景可见） ---');
  {
    await clickRail('docs');
    const ids = await railIds();
    const n = Number(await ev("railTabsForRender().length"));
    ok(ids.join(',') === OFFICE_ORDER,
      '步2-1 ★★★ office 场景 DOM rail = 9 个标签，顺序与 SCENE_DEFS.railOrder 一致（渲染层真按池子过滤）',
      ids.join(','));
    ok(n === 9 && ids.length === 9, '步2-2 渲染数 = 9（11 池 − 2 个 office 隐藏：diary/note）', 'n=' + n);
    const svgN = Number(await ev("document.querySelectorAll('#activity-rail .rail-tab svg').length"));
    ok(svgN === 9, '步2-3 ★ 每个标签都渲染成内联 SVG 图标（9/9，不是退化成 glyph 文本）', 'svg=' + svgN);
    const titles = JSON.parse(String(await ev(
      "JSON.stringify([].slice.call(document.querySelectorAll('#activity-rail .rail-tab')).map(function(b){return b.dataset.tab+'|'+b.title;}))")));
    const byId = {};
    for (const s of titles) { const p = s.split('|'); byId[p[0]] = p.slice(1).join('|'); }
    ok(/项目工作台/.test(byId.project || '') && /任务/.test(byId.task || '') && /工作台/.test(byId.meetings || ''),
      '步2-4 ★★ DOM 上的 title 与池子同源（不是渲染时另写一套文案）',
      J([byId.project, byId.task, byId.meetings]));
    // 反向：生活场景不挂工作族三标签（§9.3「宁可少挂，不留死标签」）
    await ev("applyScene('daily',{temp:true,silent:true}); applyCollapse(); 1");
    await sleep(500);
    const dailyIds = await railIds();
    ok(dailyIds.length === 7 && ['project', 'task', 'meetings'].every((x) => dailyIds.indexOf(x) < 0),
      '步2-5 ★★★ 反向：切「日常记录」后 rail 真不含 project/task/meetings（生活场景不挂死标签）',
      dailyIds.join(','));
    await ev("applyScene('office',{temp:true,silent:true}); applyCollapse(); 1");
    await sleep(500);
    const backIds = await railIds();
    ok(backIds.join(',') === OFFICE_ORDER, '步2-6 切回 office 后恢复 9 个（场景切换只是过滤，不破坏池子）', backIds.join(','));

    // ★ 批 7c 收口补丁（裁决：缺口 1 关闭）：项目管理场景要挂**自身**且放第一位
    await ev("applyScene('project',{temp:true,silent:true}); applyCollapse(); 1");
    await sleep(500);
    const projIds = await railIds();
    ok(projIds[0] === 'project' && projIds.indexOf('project') >= 0,
      '步2-7 ★★★ 项目管理场景 rail **第一个就是「项目工作台」**（场景主入口不再缺席）', projIds.join(','));
    ok(projIds.join(',') === 'project,todo,task,docs,meeting,search,recent,ai',
      '步2-8 ★★ 该场景完整顺序 = project 打头 + 其余相对顺序不动（8 个：池 11 − diary/note/meetings）',
      projIds.join(','));
    const btn0 = String(await ev("(function(){var b=document.querySelector('#activity-rail .rail-tab');"
      + "return b?b.dataset.tab+'|'+b.title:'';})()"));
    ok(/^project\|/.test(btn0) && /项目工作台/.test(btn0),
      '步2-9 ★★ 排头那个按钮的 title 也确实是「项目（项目工作台…）」（不是顺序对了标签错了）', btn0);
    await ev("applyScene('office',{temp:true,silent:true}); applyCollapse(); 1");
    await sleep(500);
  }

  // ======================================================================
  console.log('\n--- 步 3：★★★ 三面板各显各的（真机 rect + body class + 不污染 currentType） ---');
  {
    const typeBefore = String(await ev('String(currentType || "")'));
    await clickRail('project');
    const rP = await rectOf('#project-pane');
    const rT = await rectOf('#task-pane');
    const rM = await rectOf('#meetings-pane');
    ok(rP.w > 0 && rP.h > 0, '步3-1 ★★★ 点「项目」→ #project-pane 真可见（rect 宽高 > 0，不是查 display）', J(rP));
    ok(rT.w === 0 && rM.w === 0, '步3-2 ★★ 另两个工作族面板尺寸为 0（互斥，不是叠加）', J([rT, rM]));
    const cls = String(await ev("document.body.className"));
    ok(cls.indexOf('side-tab-project') >= 0 && cls.indexOf('side-tab-task') < 0,
      '步3-3 ★ body class 跟着换（side-tab-project 在、side-tab-task 不在）', cls.slice(0, 80));
    const inHead = await ev("(function(){var e=document.getElementById('project-pane');"
      + "var h=document.querySelector('.sidebar-head');return !!(e&&h&&h.contains(e));})()");
    ok(inHead === false, '步3-4 ★ 面板落点不在 .sidebar-head 内（那里是 T1 内容区，混进去会互相挤）');
    const card = Number(await ev("document.querySelectorAll('#project-pane .rp-card').length"));
    const genBtn = Number(await ev("document.querySelectorAll('#project-pane button.rp-gen').length"));
    ok(card === 1 && genBtn === 1, '步3-5 ★★ 面板里真有报告骨架卡与「生成骨架」按钮（不是空壳 div）', 'card=' + card + ' btn=' + genBtn);

    await clickRail('task');
    const rT2 = await rectOf('#task-pane');
    const rP2 = await rectOf('#project-pane');
    ok(rT2.w > 0 && rT2.h > 0 && rP2.w === 0, '步3-6 ★★ 切「任务」→ 任务面板可见、项目面板收起（边沿守卫真生效）', J([rT2, rP2]));
    await clickRail('meetings');
    const rM2 = await rectOf('#meetings-pane');
    const rT3 = await rectOf('#task-pane');
    ok(rM2.w > 0 && rM2.h > 0 && rT3.w === 0, '步3-7 ★★ 切「会议（工作台）」→ 会议面板可见、任务面板收起', J([rM2, rT3]));
    await clickRail('docs');
    const all0 = J([await rectOf('#project-pane'), await rectOf('#task-pane'), await rectOf('#meetings-pane')]);
    const z = JSON.parse(all0);
    ok(z.every((r) => r.w === 0 && r.h === 0), '步3-8 切回「文档」→ 三个工作族面板全收起（互斥不留残影）', all0);
    ok(String(await ev('String(currentType || "")')) === typeBefore,
      '步3-9 ★★★ 反向：来回切三档后 currentType 没被改（它们不是内容类型，不许走 enterTypeView）',
      typeBefore + ' -> ' + String(await ev('String(currentType || "")')));
  }

  // ======================================================================
  console.log('\n--- 步 4：★★★ 生成报告骨架（本周）—— 事实真实 + 零写盘 ---');
  let weekText = '';
  {
    await clickRail('project');
    const opts = JSON.parse(String(await ev(
      "JSON.stringify([].slice.call(document.querySelectorAll('#project-pane .rp-range option')).map(function(o){return o.value+'|'+o.textContent;}))")));
    ok(opts.join(',') === 'week|本周,month|本月', '步4-1 区间下拉真有两档（本周 / 本月）', J(opts));
    // ★ 面板里有两条 .outline-bar（「项目工作台」栏 + 「计划文件 N」栏），取第一条会取错 —— 取全部再找
    const planTips = JSON.parse(String(await ev("JSON.stringify([].slice.call(document.querySelectorAll('#project-pane .outline-tip')).map(function(e){return String(e.textContent||'').trim();}))")));
    ok(planTips.join('|').indexOf('计划文件 1') >= 0,
      '步4-2 面板头部报「计划文件 1」条数（计划文件里的任务段被认出 1 个文件）', J(planTips));

    await ev("document.querySelector('#project-pane .rp-range').value='week'; 1");
    await ev("document.querySelector('#project-pane button.rp-gen').click(); 1");
    const made = await poll("reportDraft != null && cm.getValue().indexOf('# 项目报告') >= 0", 15000);
    weekText = String(await ev('cm.getValue()'));
    ok(made && /^# 项目报告（本周）/.test(weekText), '步4-3 ★★★ 点「生成骨架」→ 草稿真进编辑器（首行带区间名）', weekText.split('\n')[0]);
    ok(String(await ev('currentRel')) === '', '步4-4 ★★★ 草稿态：currentRel 为空（否则 Ctrl+S 会把骨架写进上一篇文档）',
      J(await ev('currentRel')));
    ok((await ev('dirty')) === true, '步4-5 草稿标记成 dirty（状态栏看得出「有未保存内容」）');
    const toastTxt = String(await ev("(function(){var e=document.querySelector('#toast .toast-item');return e?e.textContent:'';})()"));
    ok(/未保存/.test(toastTxt) && /另存/.test(toastTxt), '步4-6 ★★ 提示明说「未保存，确认后另存」（不骗用户已存盘）', toastTxt.slice(0, 40));

    ok(weekText.indexOf('## 一、本周改动') >= 0, '步4-7 骨架第一节 = 本周改动清单');
    ok(weekText.indexOf('`' + DOC_REL + '`') >= 0, '步4-8 ★★ 今天改过的正文在清单里（mtime 落在本周区间）');
    ok(weekText.indexOf('`' + PLAN_REL + '`') >= 0, '步4-9 ★★ 计划文件也在清单里（全库改动，不只正文）');
    ok(weekText.indexOf('中稿') < 0, '步4-10 ★★★ 反向：20 天前的中稿**不在**本周清单（区间真的在过滤，不是全量罗列）');
    ok(weekText.indexOf('旧稿') < 0, '步4-11 ★★ 反向：60 天前的旧稿更不在本周清单');
    ok(weekText.indexOf('把出包体积压到 120MB 以内') >= 0 && weekText.indexOf('- [ ] 把出包体积压到 120MB 以内') >= 0,
      '步4-12 ★★★ 计划「## 任务」段的 checkbox 真被收进任务节（带 checkbox 语法，可直接勾）');
    ok(/\[x\] 门禁全量跑绿/.test(weekText), '步4-13 ★★ 已完成的条目保留 [x]（历史看得出做完了什么）');
    ok(weekText.indexOf('这条不是任务') < 0,
      '步4-14 ★★★ 反向：计划文件「## 风险」段里的 checkbox **不在**任务节（scope 三层分离真的生效）');
    ok(weekText.indexOf('正文里的随手勾') < 0, '步4-15 ★★★ 反向：正文里的 checkbox 不进任务节（body 不算项目任务）');
    ok(weekText.indexOf('把走查产物入库') < 0, '步4-16 ★★ 反向：会议待办（meeting_todo_section）也不混进计划任务');
    ok(weekText.indexOf('把出包体积压到 120MB') < weekText.indexOf('门禁全量跑绿'),
      '步4-17 ★ 未完成排在已完成之前（任务节第一眼是待办）');
    ok(weekText.indexOf('（待填') >= 0 && weekText.indexOf('## 三、结论与下一步') >= 0,
      '步4-18 ★★ 骨架留了「结论与下一步」空位（只列事实，结论要人写 —— 这是骨架不是成品）');

    // D-63 对账：骨架里列的每个文件都必须能在库里指到
    const listed = (weekText.match(/^- `([^`]+)`/gm) || []).map((s) => s.replace(/^- `|`$/g, ''));
    const rels = listed.filter((r) => /\.[a-z]+$/.test(r));
    const inIndex = JSON.parse(String(await ev("JSON.stringify(flatFiles.map(function(f){return f.rel;}))")));
    const bad = rels.filter((r) => inIndex.indexOf(r) < 0 || !L.exists(r));
    ok(rels.length >= 3 && bad.length === 0,
      '步4-19 ★★★ D-63 对账：骨架列出的每个文件都能在库里指到（索引 + 磁盘两侧都命中）',
      'n=' + rels.length + ' 坏项=' + J(bad));

    const snapNow = L.snapshot();
    const d = L.diff(BASE_SNAP, snapNow);
    ok(d.added.length === 0 && d.removed.length === 0 && d.changed.length === 0,
      '步4-20 ★★★ 生成骨架**零写盘**：整库快照与开局逐字节一致（「提示 + 生成」，绝不自动保存）', J(d));
    ok(!L.exists('报告'), '步4-21 连「报告」目录都还没建（目录也是到用户点头那一步才建）');
  }

  // ======================================================================
  console.log('\n--- 步 5：★★ 区间切「本月」—— 20 天前的文件该进来了 ---');
  let monthText = '';
  {
    await ev("document.querySelector('#project-pane .rp-range').value='month'; 1");
    await ev("document.querySelector('#project-pane button.rp-gen').click(); 1");
    const made = await poll("reportDraft != null && cm.getValue().indexOf('本月改动') >= 0", 15000);
    monthText = String(await ev('cm.getValue()'));
    ok(made && /^# 项目报告（本月）/.test(monthText), '步5-1 ★★ 切「本月」再生成 → 草稿换成本月报告', monthText.split('\n')[0]);
    ok(monthText.indexOf('中稿') >= 0,
      '步5-2 ★★★ 20 天前的「中稿」进本月清单（同一份 flat，只换区间 —— 说明过滤真按 mtime 而不是按批）');
    ok(monthText.indexOf('旧稿') < 0, '步5-3 ★★ 60 天前的旧稿仍不进本月（30 天窗口边界正常）');
    ok(monthText.indexOf('`' + DOC_REL + '`') >= 0, '步5-4 今天的改动在两个区间里都在（不是互斥）');
    const d2 = L.diff(BASE_SNAP, L.snapshot());
    ok(d2.added.length === 0 && d2.changed.length === 0, '步5-5 ★★ 换区间再生成仍然零写盘', J(d2));
  }

  // ======================================================================
  console.log('\n--- 步 6：★★★ 用户点头才落盘（先取消一次，再真存） ---');
  {
    await ev("save(); 1");
    const modalUp = await poll("(function(){var e=document.getElementById('modal-title');"
      + "return !!e && e.textContent.indexOf('保存报告骨架') >= 0 && !document.getElementById('modal-mask').classList.contains('hidden');})()", 10000);
    ok(modalUp, '步6-1 ★★★ Ctrl+S 先弹「保存报告骨架」问名字（不静默落盘）');
    const suggested = String(await ev("(function(){var e=document.getElementById('modal-input');return e?e.value:'';})()"));
    ok(/^项目报告-\d{4}-\d{2}-\d{2}$/.test(suggested), '步6-2 输入框预填了带日期的建议名（用户可直接回车）', suggested);
    await ev("document.getElementById('modal-cancel').click(); 1");
    await sleep(600);
    ok(!L.exists(OUT_REL) && (await ev('reportDraft')) != null,
      '步6-3 ★★★ 取消 → 一份都没写，草稿还在（「点了才改」不是「问了就算」）');
    const d3 = L.diff(BASE_SNAP, L.snapshot());
    ok(d3.added.length === 0, '步6-4 取消后整库快照零新增（连空目录都不留）', J(d3));

    await ev("save(); 1");
    await poll("(function(){return !document.getElementById('modal-mask').classList.contains('hidden');})()", 8000);
    await ev("(function(){var e=document.getElementById('modal-input');e.value='批7c-报告';return 1;})()");
    await ev("document.getElementById('modal-ok').click(); 1");
    let wrote = false;
    for (let i = 0; i < 24 && !wrote; i++) { await sleep(250); wrote = L.exists(OUT_REL); }
    ok(wrote, '步6-5 ★★★ 填名字点确定 → 真落一份 报告/批7c-报告.md', OUT_REL);
    const saved = L.read(OUT_REL);
    ok(/^# 项目报告（本月）/.test(saved) && saved === monthText,
      '步6-6 ★★★ 落盘内容 == 刚才那份草稿（逐字节，没有被二次加工）',
      'len=' + saved.length + ' vs ' + monthText.length);
    // ★ 不要「断言时读一次、打印时再读一次」—— openFile 是异步的，两次读之间值会变（假红现场）
    const opened = await poll("currentRel === " + JSON.stringify(OUT_REL), 8000);
    const relNow = String(await ev('String(currentRel || "")'));
    ok(opened && relNow === OUT_REL, '步6-7 存完自动打开这份报告（当前文档切过去）', relNow);
    ok((await ev('reportDraft')) === null, '步6-8 草稿态清空（否则后续 Ctrl+S 会一直走另存分支）');
    const d4 = L.diff(BASE_SNAP, L.snapshot());
    ok(d4.added.length === 1 && d4.added[0] === OUT_REL && d4.removed.length === 0 && d4.changed.length === 0,
      '步6-9 ★★★ 整库只多了这一份报告（别的一个字节都没动 —— 走查不污染作品）', J(d4));
    ok(L.md5(DOC_REL) === BASE_MD5, '步6-10 ★★★ 正文 md5 == 开局基线（全流程只读正文）',
      BASE_MD5.slice(0, 8) + ' → ' + L.md5(DOC_REL).slice(0, 8));
  }

  // ======================================================================
  console.log('\n--- 步 7：★★★ 任务视图 —— 只收计划任务，跨文件汇总 ---');
  {
    await clickRail('task');
    const tip = await paneTip('#task-pane');
    ok(/计划任务 2 项/.test(tip) && /未完成 1/.test(tip),
      '步7-1 ★★★ 任务视图头部：计划任务 2 项、未完成 1（数字来自真扫描，不是写死）', tip);
    const texts = await rowsOf('#task-pane .item .t');
    ok(texts.length === 2, '步7-2 ★★ 行数 = 2（## 任务 段两条；## 风险 段与正文、会议待办都不进）', J(texts));
    ok(texts[0] && texts[0].indexOf('· 把出包体积压到 120MB 以内') === 0,
      '步7-3 ★★ 第一行是未完成那条（未完成在前，任务视图先看欠账）', J(texts[0]));
    ok(texts[1] && texts[1].indexOf('✓ 门禁全量跑绿') === 0, '步7-4 已完成那条带 ✓ 且在后面', J(texts[1]));
    const subs = await rowsOf('#task-pane .item .d');
    // 来源标注取的是**文档标题**（首行 # 文本），不是文件名 —— 夹具首行是「# 迭代 Q4 计划」
    ok(subs.length === 2 && subs.every((s) => /迭代/.test(s)),
      '步7-5 ★★ 每行都标了来源（跨文件汇总时用户知道去哪改）', J(subs));
    ok(texts.join('|').indexOf('这条不是任务') < 0 && texts.join('|').indexOf('正文里的随手勾') < 0
      && texts.join('|').indexOf('把走查产物入库') < 0,
      '步7-6 ★★★ 反向：三类别家 checkbox（风险段 / 正文 / 会议待办）一条都没混进来');
    await ev("(function(){var ns=document.querySelectorAll('#task-pane .item');if(ns[1])ns[1].click();return 1;})()");
    await sleep(900);
    ok(String(await ev('currentRel')) === PLAN_REL, '步7-7 ★★ 点任务行 → 打开来源计划文件（点得动，不是死列表）',
      String(await ev('currentRel')));
  }

  // ======================================================================
  console.log('\n--- 步 8：★★ 会议（工作台）—— 会议记录 + 行动项汇总 ---');
  {
    await clickRail('meetings');
    const tip = await paneTip('#meetings-pane');
    ok(/行动项 1 项/.test(tip), '步8-1 ★★★ 会议工作台报行动项 1 项（scope=meeting_todo_section 的聚合）', tip);
    ok(/会议记录 1 篇/.test(tip), '步8-2 ★★ 会议记录 1 篇（按标题含「会议」筛出的文档）', tip);
    const texts = await rowsOf('#meetings-pane .item .t');
    ok(texts.join('|').indexOf('把走查产物入库') >= 0, '步8-3 ★★ 行动项列表里真有会议「## 待办」那条', J(texts));
    ok(texts.join('|').indexOf('会议记录') >= 0, '步8-4 ★★ 会议记录文档也在列表里（两个来源合在一个入口）', J(texts));
    ok(texts.join('|').indexOf('把出包体积') < 0, '步8-5 ★★ 反向：计划任务不出现在会议工作台（聚合入口各管各的）');
  }

  // ======================================================================
  console.log('\n--- 步 9：收尾 —— 整轮只多了那一份报告，正文零变化 ---');
  {
    const d = L.diff(BASE_SNAP, L.snapshot());
    ok(d.added.length === 1 && d.added[0] === OUT_REL, '步9-1 ★★★ 整轮快照差异 = 恰好新增报告/批7c-报告.md', J(d));
    ok(L.md5(DOC_REL) === BASE_MD5, '步9-2 ★★★ 正文 md5 全程未变（走查只读作品）',
      BASE_MD5.slice(0, 8) + ' -> ' + L.md5(DOC_REL).slice(0, 8));
    ok(String(await ev('effectiveLibSceneKey()')) === 'office',
      '步9-3 临时场景切换已还原成库声明场景（不把探针的临时态留下）');
    ok(!fs.existsSync(path.join(LIB, '未命名.md')), '步9-4 没有「未命名.md」之类意外产物');
    ok(String(await ev("String(mode)")) === 'edit', '步9-5 结束仍在编辑视图（流程没把用户踢出编辑）', String(await ev('String(mode)')));
  }

  console.log('\n============================================');
  console.log('  批 7c 走查（断言计数与收尾走 kit.reporter）');
  T.done(P);
  setTimeout(() => process.exit(process.exitCode || 0), 400);
})().catch((e) => {
  console.error('\n[FATAL] ' + ((e && e.stack) || e));
  process.exit(2);
});
