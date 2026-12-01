/* ============================================================================
 * _check_v3_rail11.js —— v3.0.0 批 7c「T-26 rail 扩池 8 → 11」专项门禁（REQ-2307）
 *
 * 依据（主理人批 7c 裁决 A / 裁决 B 原文）：
 *   裁决 A：「`meeting` 是四类内容视图之一（会议记录文档类型），不是工作族入口。所以「会议」工作族
 *            入口**不能复用既有 `meeting` id** —— 那是会议记录文档视图，两种语义挤一个标签会让
 *            门禁和用户都分不清。」→ 三个新 id：project（项目工作台）/ task（任务视图）/
 *            meetings（会议工作台，聚合入口）。**既有 meeting 一字不动**。
 *   裁决 B：池子 8 → 11；新 3 项**紧跟 todo 之后、ai 之前**（工作族三标签相邻，ai 永远最后 ——
 *            顺序即契约）。生活三场景 railHidden 补三新 id（宁可少挂，不留死标签）。
 *
 * 覆盖：
 *   A  RAIL_TABS = 11 项 + 顺序精确 + 既有 8 项一字不动（反向钉）+ 新三项语义可辨 + glyph 互异
 *   B  SCENE_DEFS 场景配置：11 池 / railHidden = 精确补集 / 生活三场景不挂 / project 挂 task
 *      / office 挂三入口 / conference 挂 meetings / normalizeSceneValue 值域自动扩（沙箱实跑）
 *   C  applySideTab 11 路：三新 case + body 三档 + 三面板显隐 + 边沿渲染守卫 + 不污染 currentType
 *   D  index.html 三面板：id / class="pane hidden" / 同级同父 / 在 #ai-res-pane 之后 / 不在 .sidebar-head
 *   E  icons.js：三个新图标真有（D5 幽灵名反向）+ 视觉同族外壳 + 与 RAIL_TABS 引用一致
 *   F  三个渲染函数：定义 + 被 applySideTab 调 + 数据源只吃既有索引（不新起扫描）+ 各有空态
 *   G  有牙自证（6 颗，变异锚互不共用）
 *
 * 纪律：纯 Node 可跑；场景纯函数全部沙箱实跑（不起 Electron）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一（v3.0 外壳批次统一修）：renderer.js 是 **CRLF**，而本仓所有跨行切片锚都写成 '\n}\n' 这种 LF 形式。
//   indexOf 在 CRLF 里永远找不到 → region() 的「找不到 end 就切到文件尾」兜底会把**后面的函数**整片框进来，
//   谓词就判到邻居代码上。实测代价：新增一个排在后面的函数，就会让前面已有的牙集体失效
//   （pristine=true/mutated=true 假绿）。统一成 LF 后切片才真的只切目标函数。
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const htmlCode = (s) => codeOnly(s).replace(/<!--[\s\S]*?-->/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const ICON_SRC = readSrc('icons.js');
const TPL_SRC = readSrc('templates/index.js');

function region(src, B, E) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
const RAIL_B = '/* V219_B1B_RAILTABS_BEGIN */', RAIL_E = '/* V219_B1B_RAILTABS_END */';
const STAB_B = '/* V219_B1B_SIDETAB_BEGIN */', STAB_E = '/* V219_B1B_SIDETAB_END */';
const SCENE_B = '/* V3_SCENE_DEFS_BEGIN */', SCENE_E = '/* V3_SCENE_DEFS_END */';

// ★ 顺序即契约（裁决 B）：工作族三标签紧邻，ai 永远最后
// v3.1 批次六（走查 #4）：池 11 → 12 —— 追加创作工作台直选标签 studio（场景专属标签第一个成员）。
//   ★ 「ai 永远最后」的旧契约由 studio 接棒收尾（studio 是内容入口，不是设置类，允许在 ai 后）。
// v3.5 #3：excerpt（摘书工作台）紧跟 note（摘书 = 摘抄的聚合台，两者池内相邻）
// v3.10（迭代 #2）：note 退役（合并进 excerpt）→ 期望表删 note，池 14 → 13
const EXPECT = ['docs', 'doclist', 'recent', 'search', 'diary', 'excerpt', 'meeting', 'todo',
  'project', 'task', 'meetings', 'ai', 'studio'];
const NEW3 = ['project', 'task', 'meetings'];
// v3.1 批次六：场景专属标签（只有场景 railOrder 点名的场景才渲染；现仅 write）
const SCENE_ONLY = ['studio'];
// v3.10：既有项里的 note 已并入 excerpt → 反向钉改为「既有 7 项 + excerpt」
const OLD8 = ['docs', 'recent', 'search', 'diary', 'excerpt', 'meeting', 'todo', 'ai'];
// 新三标签的图标约定（唯一真源 = 本表；icons.js 必须真有 —— E 段逐值核对）
const EXPECT_ICON = { project: 'progress', task: 'check-list', meetings: 'calendar-stack' };

const TABS_IN = (src) => (src.match(/\{\s*id:\s*'([a-z]+)'/g) || [])
  .map((m) => (m.match(/'([a-z]+)'/) || [])[1]);

function sceneApi(src) {
  return new Function(src + '\nreturn { SCENE_DEFS, normalizeSceneKey, normalizeSceneValue };')();
}
function iconsApi(src) {
  return new Function(src + '\nreturn { iconSvg: iconSvg, iconNames: iconNames, ICON_PATHS: ICON_PATHS };')();
}

console.log('===== v3.0 批 7c 门禁：T-26 rail 扩池 8 → 11（REQ-2307）=====');

/* ==========================================================================
 * A. RAIL_TABS = 11 项 + 顺序精确
 * ========================================================================== */
section('A. RAIL_TABS 11 项 + 顺序精确（新三标签紧跟 todo、ai 收尾）');
{
  const reg = region(R, RAIL_B, RAIL_E);
  ok(reg.length > 0, 'A0 RAIL_TABS 标记区存在（V219_B1B_RAILTABS_BEGIN/END）');
  const ids = TABS_IN(reg);
  ok(ids.length === 13, 'A1 ★ RAIL_TABS 恰 12 项（11 → 12 studio → 13 excerpt → v3.10 删 note 回 12）', 'n=' + ids.length + ' → ' + ids.join(','));
  ok(ids.join(',') === EXPECT.join(','), 'A2 ★★ 顺序契约精确匹配（工作族紧跟 todo、ai 次尾、studio 收尾）', ids.join(','));
  // 反向钉：既有 8 项 id 一个不少、一个不改名（扩池不等于重排既有能力）
  const lost = OLD8.filter((id) => ids.indexOf(id) < 0);
  ok(lost.length === 0, 'A3 ★★ 反向：既有项 id 全部仍在（note 由 excerpt 顶替；扩池不删旧）', '缺=' + (lost.join(',') || '无'));
  // 新三项「语义可辨」——title 必须让人能跟既有 meeting 分开（裁决 A 的原话：别让用户猜）
  const titles = {};
  for (const id of EXPECT) {
    const m = new RegExp("id: '" + id + "'[\\s\\S]{0,200}?title: '([^']*)'").exec(reg);
    titles[id] = m ? m[1] : '';
  }
  ok(titles.project === '项目',
    'A4 ★ project（retired）title = 短句「项目」（v3.12.7 #5 tooltip 全面改短）', titles.project);
  ok(titles.task === '任务',
    'A5 ★ task（retired）title = 短句「任务」（v3.12.7 #5；该标签已不渲染，仅池内保留）', titles.task);
  // ★ v3.3 批二（V3.2 遗留 #15 / B1-2）：todo 从「待办事项（md checkbox 聚合）」升级为
  //   「任务工作台（SQLite 任务表 + 年月日视图 + 定时计划）」——A5 的「可区分」原意必须仍然成立，
  //   故改判成三条更强判据：① todo 点明「任务工作台」② 两项 title 不相等（不是只靠措辞）
  //   ③ task 仍指向计划文件（**数据源不同**才是真区分）。
  ok(/任务工作台/.test(titles.todo) && titles.todo !== titles.task,
    'A5b ★★ todo（任务工作台）与 task（任务）仍可区分：title 不同',
    'todo=' + titles.todo + ' / task=' + titles.task);
  ok(titles.meetings === '会议工作台',
    'A6 ★★ meetings title =「会议工作台」（带工作台字样，与会议周报可分；v3.12.7 #5 短句）', titles.meetings);
  ok(titles.meeting === '会议周报',
    'A7 ★★ meeting（retired）title =「会议周报」短句（视图语义不变；v3.12.7 #5）', titles.meeting);
  const glyphs = (reg.match(/glyph: '([^']*)'/g) || []).map((g) => g.replace(/glyph: '|'/g, ''));
  ok(glyphs.length === 13 && new Set(glyphs).size === 13,
    'A8 ★ 12 个 glyph 互不相同（无回退环境下的可辨性；防复制粘贴留重复）',
    'n=' + glyphs.length + ' uniq=' + new Set(glyphs).size);
  const iconOf = {};
  const reIcon = /\{ id: '([a-z]+)', glyph: '(?:\\u[0-9A-Fa-f]{4}|[^']*)', icon: '([a-z-]+)'/g;
  let mm;
  while ((mm = reIcon.exec(reg)) !== null) iconOf[mm[1]] = mm[2];
  ok(Object.keys(iconOf).length === 13, 'A9 ★ 12 项逐项带 icon 字段（glyph 保留第二字段，既有门禁锚不动）',
    'n=' + Object.keys(iconOf).length);
  ok(!!iconOf.project && !!iconOf.task && !!iconOf.meetings
    && iconOf.project !== 'dot' && iconOf.task !== 'dot' && iconOf.meetings !== 'dot',
    'A10 ★ 三个新标签的 icon 不是兜底 dot（防「名字写错 → 静默小圆」）', JSON.stringify({ p: iconOf.project, t: iconOf.task, m: iconOf.meetings }));
  ok(new Set(Object.keys(iconOf).map((k) => iconOf[k])).size === 13,
    'A11 ★ 12 个 icon 名互不相同（同一套图标里不许两个标签共用一个图形）');
}

/* ==========================================================================
 * B. SCENE_DEFS 场景配置（11 池 / 精确补集 / 生活三场景不挂）
 * ========================================================================== */
section('B. SCENE_DEFS：railHidden = 池 − railOrder（精确补集）；生活三场景不挂新标签');
let SCN = null;
{
  const reg = region(R, SCENE_B, SCENE_E);
  ok(reg.length > 0, 'B0 SCENE_DEFS 标记区存在（V3_SCENE_DEFS_BEGIN/END）');
  SCN = sceneApi(reg);
  const S6 = SCN.SCENE_DEFS;
  const pool = TABS_IN(region(R, RAIL_B, RAIL_E));
  ok(pool.length === 13, 'B1 池提取自洽（12 标签，与 A1 同源；v3.10 池 12）', 'n=' + pool.length);
  ok(S6.every((s) => s.railOrder.every((t) => pool.indexOf(t) >= 0)),
    'B2 ★ 每场景 railOrder ⊆ 12 标签池（不引用不存在的标签）');
  const badComp = S6.filter((s) => s.railHidden.join(',') !== pool.filter((t) => s.railOrder.indexOf(t) < 0).join(','));
  ok(badComp.length === 0, 'B3 ★★ railHidden === 池 − railOrder（精确补集，六场景逐格；扩池后必须同步补集）',
    badComp.length ? '不一致=' + badComp.map((s) => s.key).join(',') : '六场景全对');
  // v3.12.7（第三轮 #1/#2，BUG-15 执行）：场景切换入口退役 → B4/B5 反转为「四场景统一平铺」。
  const FLAT_IDS = ['doclist', 'diary', 'excerpt', 'todo', 'meetings', 'studio', 'recent', 'search', 'ai'];
  const flatLeak = [];
  for (const s of S6) {
    for (const id of FLAT_IDS) if (s.railOrder.indexOf(id) < 0) flatLeak.push(s.key + '缺' + id);
  }
  ok(flatLeak.length === 0, 'B4 ★★ v3.12.7 平铺：四场景 railOrder 全含九图标（工作台常驻）',
    flatLeak.join(',') || '四场景全平铺');
  const hiddenAll = [];
  for (const s of S6) {
    if (s.railHidden.join(',') !== 'docs,meeting,project,task') hiddenAll.push(s.key + '=' + s.railHidden.join(','));
  }
  ok(hiddenAll.length === 0, 'B5 ★ 四场景 railHidden 统一（docs 树/meeting/project/task；与 B3 补集同源）',
    hiddenAll.join(',') || 'ok');
  const byKey = {};
  for (const s of S6) byKey[s.key] = s;
  // v3.12.6（BUG-08/13/14）：office/project 场景退役、meeting/task 软退役 —— B6/B7 的事实基础消失，
  //   反转为退役断言：这两段不再出现在 SCENE_DEFS；工作入口由 todo/meetings 工作台承担。
  ok(!byKey.project && !byKey.office,
    'B6/B7 ★ v3.12.6：office/project 场景键已退役（原「项目挂 task / 办公挂三入口」随场景一并退役）');
  ok(byKey.conference && byKey.conference.railOrder.indexOf('meetings') >= 0,
    'B8 ★ 会议跟踪场景挂 meetings（会议聚合入口，与既有 meeting 相邻并存）',
    byKey.conference ? byKey.conference.railOrder.join(',') : '缺场景');
  ok(S6.every((s) => s.railOrder.indexOf(s.defaultTab) >= 0),
    'B9 ★ 不变式保持：每场景 defaultTab ∈ 自身 railOrder（默认选中必可见）');
  // 值域自动扩（沙箱实跑）：新 id 进了某场景配置 → normalizeSceneValue 就认它
  // v3.12.6：railOrder 维度的值域取自现役场景实际出现过的 id（task/meeting 只剩 railHidden 补集里有）
  ok(SCN.normalizeSceneValue('railOrder', 'meetings') === 'meetings'
    && SCN.normalizeSceneValue('railOrder', 'todo') === 'todo'
    && SCN.normalizeSceneValue('railHidden', 'task') === 'task'
    && SCN.normalizeSceneValue('railHidden', 'docs') === 'docs',
    'B10 ★★ 值域自动扩：normalizeSceneValue 认场景表实际出现过的 id（v3.12.7：railHidden 维改咬 docs，meetings 已入 railOrder）');
  ok(SCN.normalizeSceneValue('railOrder', 'no-such-tab') === null,
    'B11 ★ 反向：不存在的标签仍归 null（值域不是「什么都收」）');
  // 防「第二真源」：值域实现必须是遍历**场景表**展平，不许出现写死的 id 数组
  //   ★ 批 10（REQ-3003）迁移：展平源由 SCENE_DEFS 改为 allSceneDefs()（内置 ∪ 自建合并表）。
  //     断言意图一字不变 —— 仍然禁「值域里写死 id 清单」，只是把「场景表」的取法跟着实现搬家。
  const nc = codeOnly(reg);
  ok(/for \(const s of allSceneDefs\(\)\)/.test(nc) && !/'meetings'\s*,/.test(nc.slice(nc.indexOf('function normalizeSceneValue'))),
    'B12 ★★ 反向：normalizeSceneValue 仍从场景表展平（allSceneDefs = 内置 ∪ 自建；禁止在值域里写死 id 清单 = 第二真源）');
  ok(TPLSET_OK(), 'B13 反向：模板集与场景键同步收窄（templateSet 四值；v3.12.6 前 6）');
  // ★ 批 7c 收口补丁（主理人裁决：缺口 1 关闭）：项目管理场景必须**自己挂自己**，且放第一位。
  //   理由（裁决原话）：「『项目管理』场景下点不到『项目工作台』，等于场景主入口缺席 ——
  //   用户切到这个场景，第一眼该看到的就是它的主工作台。railOrder 只是顺序数组，self-reference 无技术问题。」
  // v3.12.6：project 场景退役 —— B14 一并退役；主入口缺席检查改为 B9 的 defaultTab ∈ railOrder 通式（已覆盖四场景）
}
function TPLSET_OK() {
  // v3.12.6（BUG-13/14）：场景 6→4，模板集标记随场景键收窄（office/project 模板标记成为孤儿值，无害保留）
  const want = ['daily', 'collect', 'conference', 'write'];
  return !!SCN && SCN.SCENE_DEFS.map((s) => s.templateSet).join(',') === want.join(',');
}

/* ==========================================================================
 * C. applySideTab 11 路
 * ========================================================================== */
section('C. applySideTab() 13 路分发（三新档 + 三面板显隐 + 边沿渲染守卫 + v3.5 excerpt 档）');
{
  const reg = region(R, STAB_B, STAB_E);
  ok(reg.length > 0, 'C0 applySideTab 分发标记区存在（V219_B1B_SIDETAB_BEGIN/END）');
  const cases = (reg.match(/case\s+'[a-z]+'/g) || []);
  ok(cases.length === 13, 'C1 ★ applySideTab 分支数 = 13（11 → 12 studio → 13 excerpt）', 'n=' + cases.length + ' → ' + cases.join(','));
  for (const id of NEW3) {
    ok(new RegExp("case\\s+'" + id + "'").test(reg), 'C2·' + id + ' ★ 新分支 case \'' + id + '\' 在场');
  }
  const nc = codeOnly(reg);
  // v3.12.7（第三轮 #3）：meetings 分支现在**合法地**走 enterTypeView('meeting')（meeting 是 TYPE_TAB_IDS
  //   成员，与「非内容类型不许走」的旧口径不冲突）→ 本条只考 project/task 两个真非内容档。
  const missingType = ['project', 'task'].filter((id) => {
    const m = new RegExp("case\\s+'" + id + "':([\\s\\S]*?)case\\s+'").exec(nc);
    return m && m[1].indexOf('enterTypeView') >= 0;
  });
  ok(missingType.length === 0,
    'C3 ★★ 反向：project/task 两档不走 enterTypeView（不是内容类型）；meetings 走 enterTypeView(\'meeting\') 合法',
    missingType.length ? '误走=' + missingType.join(',') : 'ok');
}
{
  // body 三档 class + 三面板显隐 + 边沿守卫（在 applySideTab 函数体内，不在 SIDETAB 标记区）
  const fn = (() => {
    const i = R.indexOf('function applySideTab()');
    if (i < 0) return '';
    return R.slice(i, R.indexOf('\n}', i) + 2);
  })();
  ok(fn.length > 500, 'C4 applySideTab 函数体可定位', 'len=' + fn.length);
  const fnc = codeOnly(fn);
  for (const id of NEW3) {
    ok(new RegExp("classList\\.toggle\\('side-tab-" + id + "', is" + id.charAt(0).toUpperCase() + id.slice(1) + "\\)").test(fnc),
      'C5·' + id + ' ★ body 档位 class side-tab-' + id + ' 由 is' + id.charAt(0).toUpperCase() + id.slice(1) + ' 收口');
  }
  // 三面板 toggle（一律走「isX → !isX 隐藏」同一条范式）
  ok(/projectPaneEl\.classList\.toggle\('hidden',\s*!isProject\)/.test(fnc)
    && /taskPaneEl\.classList\.toggle\('hidden',\s*!isTask\)/.test(fnc)
    && /meetingsPaneEl\.classList\.toggle\('hidden',\s*!isMeetings\)/.test(fnc),
    'C6 ★ 三面板显隐唯一真源 = applySideTab（互斥 toggle hidden）');
  ok(/if \(isProject && !projectPaneShown\) renderProjectPane\(\);/.test(fnc)
    && /if \(isTask && !taskPaneShown\) renderTaskPane\(\);/.test(fnc)
    && /if \(isMeetings && !meetingsPaneShown\) renderMeetingsPane\(\);/.test(fnc),
    'C7 ★★ 边沿守卫：进入该档才重渲（同 search / recent / ai 范式；切回不重跑）');
  ok(/projectPaneShown = isProject;/.test(fnc) && /taskPaneShown = isTask;/.test(fnc)
    && /meetingsPaneShown = isMeetings;/.test(fnc),
    'C8 ★ 三个 shown 标记回写（否则边沿守卫恒真 = 每次 applySideTab 都重渲）');
}

/* ==========================================================================
 * D. index.html 三面板
 * ========================================================================== */
section('D. index.html：三面板与 #ai-res-pane 同级、初始 hidden');
{
  const hc = htmlCode(H);
  for (const [id, varName] of [['project', 'projectPaneEl'], ['task', 'taskPaneEl'], ['meetings', 'meetingsPaneEl']]) {
    ok(new RegExp('id="' + id + '-pane"').test(hc), 'D1·' + id + ' ★ index.html 有 #' + id + '-pane');
  }
  const badHidden = ['project', 'task', 'meetings'].filter((id) => !new RegExp('<div id="' + id + '-pane" class="pane hidden">').test(H));
  ok(badHidden.length === 0, 'D2 ★★ 三面板均带 class="pane hidden" 初值（防 FOUC / 防默认可见回归）',
    badHidden.join(',') || 'ok');
  const iAi = hc.indexOf('id="ai-res-pane"');
  const idx = { project: hc.indexOf('id="project-pane"'), task: hc.indexOf('id="task-pane"'), meetings: hc.indexOf('id="meetings-pane"') };
  ok(iAi > 0 && idx.project > iAi && idx.task > idx.project && idx.meetings > idx.task,
    'D3 ★ 落点：三面板在 #ai-res-pane 之后、彼此按 project → task → meetings 顺序（同级同父）',
    JSON.stringify(idx));
  // 反向：不得挂进 .sidebar-head（那里是随折叠收起的工具区，面板要留在 #sidebar 主体）
  const iHead = H.indexOf('class="sidebar-head"');
  const iHeadEnd = H.indexOf('id="type-ops"');
  const inHead = ['project', 'task', 'meetings'].filter((id) => {
    const p = H.indexOf('id="' + id + '-pane"');
    return iHead > 0 && p > iHead && p < iHeadEnd;
  });
  ok(inHead.length === 0, 'D4 ★ 反向：三面板不在 .sidebar-head 内（不随工具区折叠收起）', inHead.join(',') || 'ok');
  // renderer 侧容器常量就位（缺了 applySideTab 会在 init 期抛 undefined）
  const rc = codeOnly(R);
  ok(/const projectPaneEl = el\('project-pane'\)/.test(rc) && /const taskPaneEl = el\('task-pane'\)/.test(rc)
    && /const meetingsPaneEl = el\('meetings-pane'\)/.test(rc),
    'D5 ★ renderer 侧三容器常量就位（el(\'x-pane\')，与 index.html id 一一对应）');
}

/* ==========================================================================
 * E. icons.js：三个新图标
 * ========================================================================== */
section('E. icons.js：三新图标真有（幽灵名反向）+ 视觉同族 + 与 RAIL_TABS 引用一致');
{
  let ICONS = null;
  try { ICONS = iconsApi(ICON_SRC); } catch (_) { ICONS = null; }
  ok(!!ICONS && typeof ICONS.iconSvg === 'function', 'E0 icons.js 可求值（唯一真源可加载）');
  if (ICONS) {
    const names = ICONS.iconNames();
    const want = Object.keys(EXPECT_ICON).map((k) => EXPECT_ICON[k]);
    const ghost = want.filter((n) => names.indexOf(n) < 0);
    ok(ghost.length === 0, 'E1 ★★ 三个新图标名在 icons.js 真有（D5 幽灵名反向：钉一个不存在的名字 → 静默小圆）',
      ghost.length ? '幽灵=' + ghost.join(',') : 'progress/check-list/calendar-stack 全在');
    const SHELL = /^<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1\.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">/;
    const badShell = want.filter((n) => !SHELL.test(ICONS.iconSvg(n)));
    ok(badShell.length === 0, 'E2 ★ 新图标外壳合规（同族规格：24 网格 / 1.6 圆头 / currentColor / aria-hidden）',
      badShell.join(',') || 'ok');
    const noShape = want.filter((n) => !/<(path|circle|rect|line|polyline|ellipse)\b/.test(ICONS.ICON_PATHS[n] || ''));
    ok(noShape.length === 0, 'E3 ★ 新图标有真实图形元素（防空壳占位）', noShape.join(',') || 'ok');
    ok(want.every((n) => n !== 'dot'), 'E4 ★ 反向：新图标名不得是兜底 dot');
    // 与 RAIL_TABS 的引用一致（真源 → 消费点，防两处各写一套名字）
    const reg = region(R, RAIL_B, RAIL_E);
    const iconOf = {};
    const reIcon = /\{ id: '([a-z]+)', glyph: '(?:\\u[0-9A-Fa-f]{4}|[^']*)', icon: '([a-z-]+)'/g;
    let mm;
    while ((mm = reIcon.exec(reg)) !== null) iconOf[mm[1]] = mm[2];
    const mismatch = NEW3.filter((id) => iconOf[id] !== EXPECT_ICON[id]);
    ok(mismatch.length === 0, 'E5 ★★ 三新标签的 icon 与约定一致（RAIL_TABS ↔ 本门禁 ↔ icons.js 三方同源）',
      mismatch.map((id) => id + ':期望' + EXPECT_ICON[id] + '实际' + (iconOf[id] || '缺')).join(' ') || 'ok');
  }
}

/* ==========================================================================
 * F. 三个渲染函数
 * ========================================================================== */
section('F. renderProjectPane / renderTaskPane / renderMeetingsPane：定义 + 调用 + 数据源 + 空态');
{
  const rc = codeOnly(R);
  for (const fn of ['renderProjectPane', 'renderTaskPane', 'renderMeetingsPane']) {
    ok(new RegExp('function\\s+' + fn + '\\s*\\(').test(rc), 'F1·' + fn + ' ★ 定义在场');
  }
  // 数据源：一律吃既有索引（flatFiles / todoScan），不新起扫描、不新开通道
  const bodyOf = (name) => {
    const i = R.indexOf('function ' + name + '(');
    if (i < 0) return '';
    return R.slice(i, R.indexOf('\n}', i) + 2);
  };
  ok(/flatFiles/.test(bodyOf('renderProjectPane')), 'F2 ★ renderProjectPane 数据源 = flatFiles（既有索引，零新扫描）');
  // v3.12.6（BUG-08）：renderTaskPane 改为壳（入口并入待办侧栏），数据源断言跟到 renderTaskPaneInto
  ok(/reportTaskItems|todoItems|planTask/.test(bodyOf('renderTaskPaneInto')),
    'F3 ★ renderTaskPaneInto 数据源 = 计划任务段（todoScan 出参，不新起扫描）');
  ok(/meetingTaskItems|todoItems|flatFiles/.test(bodyOf('renderMeetingsPane')),
    'F4 ★ renderMeetingsPane 聚合会议记录 + 行动项（既有索引 + todoScan）');
  const newScan = ['renderProjectPane', 'renderTaskPane', 'renderMeetingsPane']
    .filter((n) => /listTree\(|window\.api\.listExcerpts\(|window\.api\.listTree\(/.test(bodyOf(n)));
  ok(newScan.length === 0, 'F5 ★★ 反向：三个渲染函数内零 listTree/listExcerpts 调用（禁止每次切档重扫全库）',
    newScan.join(',') || 'ok');
  const emptyWord = ['renderProjectPane', 'renderTaskPane', 'renderMeetingsPane']
    .filter((n) => !/暂无|还没|没有/.test(bodyOf(n)));
  ok(emptyWord.length === 0, 'F6 ★ 三个面板各有空态文案（无计划文件 / 无任务 / 无会议都不留白屏）',
    emptyWord.join(',') || 'ok');
}

/* ==========================================================================
 * G. 有牙自证（6 颗）
 * ========================================================================== */
section('G. 有牙自证（6 颗，变异锚互不共用）');
{
  const A1 = (src) => TABS_IN(region(src, RAIL_B, RAIL_E)).length === 13;
  hasTeeth('A1 池子被退回 8 项（扩池被回滚）', A1, R,
    repAll(R, "{ id: 'meetings', glyph:", "{ id: 'meetingsX', glyph:"));

  const A2 = (src) => TABS_IN(region(src, RAIL_B, RAIL_E)).join(',') === EXPECT.join(',');
  hasTeeth('A2 顺序契约被破坏（新标签 id 被改写）', A2, R,
    repAll(R, "{ id: 'task', glyph:", "{ id: 'ztask', glyph:"));

  const B4 = (src) => {
    const X = sceneApi(region(src, SCENE_B, SCENE_E));
    const FLAT = ['doclist', 'diary', 'excerpt', 'todo', 'meetings', 'studio', 'recent', 'search', 'ai'];
    return X.SCENE_DEFS.every((s) => FLAT.every((id) => s.railOrder.indexOf(id) >= 0));
  };
  hasTeeth('B4 平铺被拆（某场景少挂工作台图标）', B4, R,
    repAll(R, "railOrder: ['doclist', 'diary', 'excerpt', 'todo', 'meetings', 'studio', 'recent', 'search', 'ai']",
      "railOrder: ['doclist', 'diary', 'excerpt', 'todo', 'studio', 'recent', 'search', 'ai']"));

  const E1 = (src) => {
    let I = null;
    try { I = iconsApi(src); } catch (_) { return false; }
    return Object.keys(EXPECT_ICON).every((k) => I.iconNames().indexOf(EXPECT_ICON[k]) >= 0);
  };
  hasTeeth('E1 新标签 icon 指向幽灵名（icons.js 里没有）', E1, ICON_SRC,
    repAll(ICON_SRC, "  'progress':", "  'progress-ghost':"));

  const C1 = (src) => (region(src, STAB_B, STAB_E).match(/case\s+'[a-z]+'/g) || []).length === 13;
  hasTeeth('C1 applySideTab 少了 task 分支（13 → 12）', C1, R,
    repAll(R, "    case 'task': // 10 任务视图（跨计划文件任务段）\n", ''));

  // ★ 批 7c 收口补丁的新牙：把 project 从自身 railOrder 里摘掉（回到「场景里点不到主工作台」）
  // v3.12.6（BUG-08）：project 场景退役，B14 旧牙随事实退役 —— 新牙咬「retired 软退役真的被过滤」：
  //   sceneRailTabIds 里 retired 过滤条件摘掉后（retired 图标重新出现在 rail）→ 红。
  // sceneRailTabIds 在场景区体之外（sceneApi 沙箱不含它）—— 静态谓词直接咬渲染器源码。
  const B14v3126 = (src) => /const ids = def\.railOrder\.filter\(\(id\) => hidden\.indexOf\(id\) < 0\s*\n?\s*&& \!\(RAIL_TABS\.some\(\(t\) => t\.id === id && t\.retired\)\)\)/.test(src);
  hasTeeth('B14v3126 retired 标签渲染前过滤（摘掉过滤即红）', B14v3126, R,
    R.split("&& !(RAIL_TABS.some((t) => t.id === id && t.retired))").join(""));
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
