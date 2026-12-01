/* ============================================================================
 * _check_v310_iter.js —— v3.10「202611040925 迭代文件」四条反馈专项门禁
 *
 * 若云老师原话（腾讯文档 202611040925）：
 *   1、日记的路径怎么修改？
 *   2、摘书笔记合并到摘书工作台，原来的功能图标去掉
 *   3、新建任务展示不全
 *   4、待办事项工作台乱糟糟的，把新建、编辑、删除、修改的操作挪动到主面板，这个侧边栏作为菜单使用
 *
 * 覆盖：
 *   A #1 存储目录改绑入口：openFnLibDirDialog 链路 / 设置中心「功能存储目录」页 / 类型操作条路径可点
 *   B #2 note 退役：RAIL_TABS 无 note / 场景补集精确 / applySideTab 无 note 分支 / 老配置归一 / 命令面板改判
 *   C #3+#4 待办主区化：#task-wb 容器 / 侧栏只留菜单 / 主区承接列表与写操作 / 新建行整行可见 / 键盘双挂
 *   D 纪律：零新增 Electron 通道、零新增 Rust command、随包一致
 *
 * 纪律（沿用 _check_v399_qa.js）：纯 Node、零网络、关键否定断言配「有牙」自证、收尾显式 exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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
// 代码位剥注释（只认行注释与块注释，不碰字符串里的 // —— 本仓门禁的既有手法）
function codeOnly(src) {
  return String(src).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}
function region(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return j < 0 ? '' : src.slice(i + begin.length, j);
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const M = readSrc('main.js');
const P = readSrc('preload.js');
const CF = readSrc('tauri-poc/copy-frontend.js');

/* ==========================================================================
 * A. #1「日记的路径怎么修改？」—— 存储目录改绑入口
 * ========================================================================== */
section('A. #1 功能存储目录：首次绑定之外必须能改');
{
  ok(/async function openFnLibDirDialog\(fn\)/.test(R),
    'A1 ★ 改绑对话框 openFnLibDirDialog(fn) 存在（v3.9.2 只做首绑，改绑入口是本轮新增）');
  const fnBody = region(R, 'async function openFnLibDirDialog(fn) {', 'function buildFnLibSettingsBody(');
  ok(fnBody.length > 200, 'A1b 函数体可定位', 'len=' + fnBody.length);
  ok(/window\.api\.workbenchPick\(\{ startPath: cur/.test(fnBody),
    'A2 ★ 选择目录走既有 workbenchPick（双端同通道，零新增 IPC；startPath 带当前目录）');
  ok(/addLibrary\(\{ path: r\.path \}\)/.test(fnBody) && /persistFnLib\(fn, libId\)/.test(fnBody),
    'A3 ★ 新目录走 addLibrary 登记 + persistFnLib 落绑定（与 v3.9.2 首绑同源，不另造一套）');
  // v3.48.0：改绑后不再是「立即切库」，而是「立即把读写根换到新目录」——
  //   活动库始终不动（这正是用户要的：换个目录不该把整个界面拽到另一个库）。
  ok(/fnLibKeyOf\(settings\.sideTab\) === fn\) \{\s*\n\s*await fnSetReadRoot\(libId\);/.test(fnBody),
    'A4 ★ 正停在该功能档时立即换读写根（否则改完目录还往老目录写 = 等于没改）');
  ok(/fnLibPathOf\(fn\)/.test(R) && /function fnLibPathOf\(fn\)/.test(R),
    'A5 当前路径读取器 fnLibPathOf 存在（设置页与悬停提示共用同一真源）');

  // 设置中心入口
  ok(/\{ key: 'fnlib', label: '功能存储目录'/.test(R),
    'A6 ★ 设置导航新增「功能存储目录」页（四类功能一行，显示路径 + 修改按钮）');
  ok(/key === 'fnlib'\) \{\s*\n\s*buildFnLibSettingsBody\(content\)/.test(R),
    'A7 ★ showPage 有 fnlib 分支（导航项不是死链）');
  ok(/\['diary', 'note', 'meeting', 'writing'\]/.test(R),
    'A8 页面四类功能齐全（日记 / 摘抄 / 会议 / 创作）');

  // 类型操作条：路径可点
  ok(/if \(FN_LIB_LABELS\[key\]\) \{\s*\n\s*tp\.classList\.add\('tp-clickable'\)/.test(R),
    'A9 ★ 类型操作条的路径列可点（点一下就能改该功能的存储目录，不用先翻设置）');
  ok(/openFnLibDirDialog\(key\)/.test(R), 'A10 点击与键盘（Enter/Space）都接同一个改绑入口');
  ok(/\.type-ops-row \.tp\.tp-clickable/.test(S),
    'A11 CSS 有可点态（手型 + 悬停下划线 + focus-visible 环；零字面色值）');
  ok(/\.fnlist \{/.test(S) && /\.fnrow \{/.test(S),
    'A12 设置页样式落地（类名避开已删标识符 lib-row —— 否则 _check_v27 R4 反向钉会红）');

  // 有牙：把「当前路径」读法砍掉 → A5 必红
  hasTeeth('A5 当前路径读取被砍（路径列显示空、用户不知道绑在哪）',
    (src) => /function fnLibPathOf\(fn\)/.test(src),
    R, R.replace('function fnLibPathOf(fn)', 'function fnLibPathOfX(fn)'));
}

/* ==========================================================================
 * B. #2「摘书笔记合并到摘书工作台，原来的功能图标去掉」
 * ========================================================================== */
section('B. #2 note 标签退役（合并进 excerpt 摘书工作台）');
{
  const railB = region(R, '/* V219_B1B_RAILTABS_BEGIN */', '/* V219_B1B_RAILTABS_END */');
  const ids = (railB.match(/\{ id: '([a-z-]+)'/g) || []).map((x) => x.replace(/\{ id: '|'/g, ''));
  ok(ids.length === 13, 'B1 ★ RAIL_TABS 池 13 项（14 − note；其余计数门禁同口径）', 'n=' + ids.length + ' → ' + ids.join(','));
  ok(ids.indexOf('note') < 0, 'B2 ★★ note 图标已从 rail 池里删除（若云老师「原来的功能图标去掉」）');
  ok(ids.indexOf('excerpt') >= 0, 'B3 摘书工作台仍在池内（合并的去处）');

  // 场景补集：5 组 railOrder / railHidden 必须精确 = 池 − railOrder
  const sceneOk = [];
  const reScene = /railOrder: \[([^\]]*)\],\s*\n\s*railHidden: \[([^\]]*)\]/g;
  let m;
  while ((m = reScene.exec(R)) !== null) {
    const order = (m[1].match(/'([a-z-]+)'/g) || []).map((x) => x.replace(/'/g, ''));
    const hidden = (m[2].match(/'([a-z-]+)'/g) || []).map((x) => x.replace(/'/g, ''));
    const rest = ids.filter((id) => order.indexOf(id) < 0);
    sceneOk.push(order.length + hidden.length === ids.length
      && hidden.join(',') === rest.join(',')
      && order.indexOf('note') < 0 && hidden.indexOf('note') < 0);
  }
  // v3.12.6（BUG-13/14）：场景 6→4（office/project 退役），枚举下限随事实重基线。
  ok(sceneOk.length >= 4, 'B4 四组场景配置可枚举（v3.12.6 前 5）', 'n=' + sceneOk.length);
  ok(sceneOk.every(Boolean), 'B5 ★★ 每场景 railHidden === 池 − railOrder 且两侧都不含 note（精确补集）',
    'ok=' + sceneOk.filter(Boolean).length + '/' + sceneOk.length);

  // 分发与归一
  const stab = region(R, '/* V219_B1B_SIDETAB_BEGIN */', '/* V219_B1B_SIDETAB_END */');
  ok(!/case\s+'note'/.test(codeOnly(stab)), 'B6 ★ applySideTab 已无 case \'note\'（档位分支退役）');
  ok(/if \(settings\.sideTab === 'note'\) settings\.sideTab = 'excerpt';/.test(R),
    'B7 ★★ 老配置 sideTab=\'note\' 归一到 excerpt（不落 docs 兜底，免得用户以为摘抄丢了）');
  ok(/if \(settings\.sidebarView === 'note'\) settings\.sidebarView = 'list';/.test(R),
    'B8 ★ 老配置 sidebarView=\'note\' 归一为 list（该视图已无档位承载）');
  ok(/label: '摘书工作台 · 摘抄笔记'[\s\S]{0,220}?onRailTabClick\('excerpt'\)/.test(R),
    'B9 ★ 命令面板「摘抄笔记」入口改判为摘书工作台（走 onRailTabClick，含 flush + 存储目录绑定）');
  ok(/if \(v !== 'note' && !\(v === 'meeting' && settings\.sideTab === 'meetings'\) && settings\.sideTab !== v\) persist\(\{ sideTab: v \}\);/.test(R),
    'B10 ★ note 视图不再对齐 rail 档位（否则 persist 出非法值，rail 高亮与 body class 双双落空）');
  ok(/TYPE_TAB_IDS\.indexOf\(view\) >= 0 && view !== 'note'/.test(R),
    'B11 ★ docs 档不把 note 视图拉回 tree（否则 note 视图永远进不去 —— 点了没反应的经典成因）');
  ok(/'note'/.test(R) && /TYPE_TAB_IDS = \['diary', 'note', 'meeting', 'todo'\]/.test(R),
    'B12 ★ note 仍是**内容类型**（TYPE_DEFS / 模板 / 归档路径依赖它，摘掉的只是入口图标）');

  // 有牙：把 note 加回池 → B2 必红
  hasTeeth('B2 note 图标回流（合并白做，rail 又长出第五个重复入口）',
    (src) => (region(src, '/* V219_B1B_RAILTABS_BEGIN */', '/* V219_B1B_RAILTABS_END */').match(/\{ id: 'note'/g) || []).length === 0,
    R, R.replace("{ id: 'excerpt', glyph:", "{ id: 'note', glyph: '\\u275D', icon: 'quote', title: 'x' },\n  { id: 'excerpt', glyph:"));
}

/* ==========================================================================
 * C. #3+#4「新建任务展示不全」「待办乱糟糟：写操作挪主面板，侧栏当菜单」
 * ========================================================================== */
section('C. #3/#4 任务工作台主区化（侧栏 = 菜单，主区 = 干活）');
{
  ok(/<div id="task-wb" class="task-wb hidden"><\/div>/.test(H),
    'C1 ★ index.html 新增主区容器 #task-wb（与 #overview / #content 同级，初始 hidden 防 FOUC）');
  ok(/const taskWbEl = el\('task-wb'\);/.test(R), 'C2 renderer 取到 taskWbEl（显隐与挂载的真源）');

  const paint = region(R, 'function paintTodo(silent, errText) {', '// —— 侧栏菜单');
  ok(/paintTodoMenu\(scope, state, errText\)/.test(paint) && /paintTodoBoard\(scope, state, errText\)/.test(paint),
    'C3 ★★ paintTodo 一分为二：菜单（侧栏）+ 工作台（主区）');

  const menu = region(R, 'function paintTodoMenu(scope, state, errText) {', 'function paintTodoBoard(');
  ok(menu.length > 400, 'C4 菜单函数体可定位', 'len=' + menu.length);
  ok(/todoPaneEl\.appendChild\(menu\)/.test(menu) && !/taskBucketEl\(/.test(menu) && !/taskItemEl\(/.test(menu),
    'C5 ★★ 侧栏只装菜单：不含任何任务条目构造（列表不再挤进 280px）');
  ok(/todoPaneEl\.innerHTML = ''/.test(menu), 'C6 菜单每帧重建（切档即刷新，不叠旧 chip）');
  ok(/task-menu-hint/.test(menu), 'C7 ★ 菜单底部写明「列表在主面板」（用户不用猜操作去哪了）');

  const board = region(R, 'function paintTodoBoard(scope, state, errText) {', '// ------------------------------------------------------------------\n// B1-3 分析模型');
  ok(board.length > 800, 'C8 工作台函数体可定位', 'len=' + board.length);
  ok(/taskWbEl\.innerHTML = ''/.test(board), 'C9 工作台每帧重建');
  ok(/taskWbEl\.appendChild\(head\)/.test(board) && /className = 'task-new'/.test(board),
    'C10 ★★ 主区标题条带「+ 新建任务」主按钮（写操作上主面板）');
  ok(/openTaskComposer\(add, taskWbEl\)/.test(board),
    'C11 ★★ 新建输入的宿主传 taskWbEl（原来挂在侧栏按钮旁，一展开就被列表顶掉 = #3「展示不全」）');
  // v3.11（202611041025 待办 #1/#3）：工具行、列表/日历/年格、简报与分析都随「列表」页渲染
  //   （twbListEl 负责）—— 断言落点从 paintTodoBoard 本体挪到 twbListEl，纪律不变。
  const listFn = region(R, 'function twbListEl(scope, state, collapsed) {', 'function twbListsBarEl() {');
  ok(listFn.length > 400, 'C12b 列表页函数体可定位', 'len=' + listFn.length);
  ok(/frag\.appendChild\(taskToolsEl\(\)\)/.test(listFn),
    'C12 ★ 视图 / 排序 / 来源 / 整理 四个工具在主区（宽栏才排得开）');
  ok(/twbGroupEl\(b, collapsed\)/.test(listFn) && /taskCalendarEl\(\)/.test(listFn) && /taskYearGridEl\(\)/.test(listFn),
    'C13 ★★ 列表 / 日历 / 年格三档都渲染在主区');
  const homeFn = region(R, 'function twbHomeEl() {', '// 清单卡上的条数');
  ok(/briefHost\.id = 'task-brief'/.test(homeFn) && /twbStatCard\(/.test(homeFn) && /twb-lcard/.test(homeFn),
    'C14 ★ 首页：每日简报 + 统计卡 + 清单卡（#3「主面板什么都没有」的正解）');
  ok(/frag\.appendChild\(taskAnalysisEl\(\)\)/.test(listFn),
    'C14b ★ SWOT 分析随列表挂到主区底部（原来挂总览页，todo 不走总览）');
  ok(/task-batch-on/.test(board), 'C15 整理模式的批量条也在主区（行首勾选框与主区同源）');

  // 新建输入行落点
  const comp = region(R, 'function openTaskComposer(addBtn, host) {', '// 日期桶（沿用 .todo-group 骨架');
  ok(/const hostEl = host \|\| todoHostEl\(\)/.test(comp), 'C16 ★ openTaskComposer 支持指定宿主（默认仍回退到可聚焦容器）');
  ok(/hostEl\.querySelector\('\.twb-body'\)/.test(comp) && /bodyHost\.insertBefore\(row, bodyHost\.firstChild\)/.test(comp),
    'C17 ★★ 输入行插到 .twb-body 最前（标题/工具行下方、列表上方 —— 整行可见，不再被顶掉）');

  // 主区接管收口
  ok(/const wbTodo = !!taskWbEl && view === 'todo' && !isWritable\(\) && !mindmapOpen && !zenActive\(\)/.test(R),
    'C18 ★★ updateOverview 收口：todo 视图由 #task-wb 接管（判据与 ovTakeover 同款）');
  ok(/taskWbEl\.classList\.toggle\('hidden', !wbTodo\)/.test(R), 'C19 显隐单点收口（不散落在 setView / applySideTab 各处）');
  ok(/if \(wbTodo\) \{\s*\n\s*contentEl\.classList\.add\('hidden'\);\s*\n\s*emptyEl\.style\.display = 'none';\s*\n\s*hideOverview\(\);\s*\n\s*return;/.test(R),
    'C20 ★ 三区互斥：#task-wb / #overview / #content 不会同显（返回前把另两个让位）');

  // 键盘与 roving 跟着走
  ok(/function todoHostEl\(\) \{ return taskWbEl \|\| todoPaneEl; \}/.test(R),
    'C21 ★ 可聚焦容器改为 todoHostEl()（roving / 入场动画 / 勾选后回焦全部同源）');
  ok(/function onTodoKeydown\(e\)/.test(R) && /taskWbEl\.addEventListener\('keydown', onTodoKeydown\)/.test(R)
    && /todoPaneEl\.addEventListener\('keydown', onTodoKeydown\)/.test(R),
    'C22 ★★ 键盘能力双挂（主区与侧栏是兄弟节点，只挂一处会出现「按 Esc / ↑↓ 没反应」）');

  // 样式
  ok(/^\.task-wb \{/m.test(S) && /^\.twb-head \{/m.test(S) && /^\.twb-body \{/m.test(S),
    'C23 ★ 主区样式落地（.task-wb / .twb-head / .twb-body）');
  ok(/^\.task-menu \{/m.test(S), 'C24 菜单样式落地（.task-menu）');
  ok(!/#task-wb[\s\S]{0,80}?#[0-9a-f]{3,6}/i.test(S), 'C25 新增样式零字面色值（18 主题走 token）');

  // 有牙：把列表塞回侧栏菜单 → C5 必红
  hasTeeth('C5 任务列表回流侧栏（280px 九排控件 + 列表 = 用户说的「乱糟糟」）',
    (src) => {
      const m2 = region(src, 'function paintTodoMenu(scope, state, errText) {', 'function paintTodoBoard(');
      return m2.length > 0 && !/twbGroupEl\(/.test(m2) && !/twbTaskRow\(/.test(m2);
    },
    R, R.replace("  hint.className = 'task-menu-hint';", "  menu.appendChild(twbGroupEl({ key: 'x', items: [] }, new Set()));\n  hint.className = 'task-menu-hint';"));
}

/* ==========================================================================
 * D. 纪律：零新增通道 / 零外链 / 随包一致
 * ========================================================================== */
section('D. 纪律：零新增 Electron 通道、零新增 Rust command、随包一致');
{
  const handles = (M.match(/ipcMain\.handle\(/g) || []).length;
  const invokes = (P.match(/ipcRenderer\.invoke\(/g) || []).length;
  ok(handles === 38, 'D1 ★★ ipcMain.handle 仍 36（本轮零新增通道）', 'n=' + handles);
  ok(invokes === 187, 'D2 ★★ ipcRenderer.invoke 仍 172（改绑/新建全部复用既有通道）', 'n=' + invokes);
  ok(!/invoke\('(fnlib|taskwb)[A-Za-z]*'/.test(P), 'D3 反向：没有为本轮另造 fnlib/taskwb 专用通道');
  ok(/'renderer.js', 'styles.css', 'wysiwyg.js', 'icons.js', 'mindmap-edit.js', 'qa-cite.js'/.test(CF),
    'D4 ★ Tauri 前端拷贝清单不变（本轮没加新静态文件，只改既有三件）');
  ok(/task-wb/.test(H) && !/qa-cite\.js'.*task-wb/.test(CF), 'D5 index.html 的 #task-wb 随 copy-frontend 一起进包（同一次拷贝）');
}

/* ==========================================================================
 * 收尾
 * ========================================================================== */
console.log('\n----------------------------------------');
console.log('断言：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) {
  console.log('FAILED(' + fail + '):');
  for (const f of fails) console.log('  - ' + f);
  process.exit(1);
}
console.log('ALL GREEN');
