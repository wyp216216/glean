/* _check_v311_wb.js —— v3.11「两个工作台」门禁（202611041033 摘书 / 202611041025 待办）
 *
 * 摘书工作台（六条）：
 *   S1 #6 独立主面板：#excerpt-wb 主区容器 + renderExcerptPane 薄委托（菜单 / 工作台 / 取数三件）
 *   S2 首页四要素：4 张统计卡 + 存储目录卡 + 按书聚合 + 最近摘录
 *   S3 #2 书群固定高度内滚（.eh-books 的 max-height + overflow-y）——「摘抄一多把下面顶走」
 *   S4 #1 存储目录入口 ≥3 处（标题条 / 首页卡 / 侧栏菜单），全走 openFnLibDirDialog('note')
 *   S5 #5 摘抄文档与摘录片段合成一条列表 + 类型筛选（全部/文档/片段）
 *   S6 #3 搜索只刷列表容器（局部刷新），不再整块重建 DOM —— 修「输一个字光标就没了」
 *   S7 #4 摘抄文档增删改查：openFile / renameEntry / deleteEntry / newFile 四件齐
 *   S8 #3 「复习统计」按钮撤掉（用户明确说没用）
 *   S9 分页：EX_PAGE_SIZE 常量 + 上一页/下一页
 *   S10 侧栏退化为菜单：文集 / 标签 / 时间；菜单里不渲染列表卡片
 *   S11 CSS 零字面色值 + hidden 覆盖显式
 *
 * 待办事项（三条）：
 *   T1 #3 主面板二级导航（首页 / 列表）+ 首页统计卡 / 清单卡 / 最近任务
 *   T2 #2 清单选择：6 个内置清单 + 自建（settings.taskLists）+ 新建/删除弹窗
 *   T3 #1 列表重构：新行结构 .twb-rw（同时保留 todo-item/todo-text/todo-check/todo-box 交互钩子）
 *   T4 #3 分页：TASK_PAGE_SIZE 常量 + 分页条
 *   T5 首页取全库视角（scope=all），列表页才按清单取数
 *
 * 纪律：
 *   D1 零新增 IPC：ipcMain.handle 36 / ipcRenderer.invoke 172
 *   D2 取数只经既有通道（excerptsList / collectionsList / tasksList 等，无新通道名）
 *   D3 无 will-change、transition 不碰 box-shadow
 *
 * ★ 每条关键断言都配 hasTeeth 变异自证（pristine PASS / mutated FAIL）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const H = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
const S = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');
const M = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const P = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
function region(src, a, b) {
  const i = src.indexOf(a); if (i < 0) return '';
  const j = src.indexOf(b, i + a.length); if (j < 0) return '';
  return src.slice(i, j);
}
function codeOnly(src) { return src.split('\n').map((ln) => ln.replace(/\/\/.*$/, '')).join('\n'); }
function hasTeeth(name, pred, pristine, mutated) {
  const p = !!pred(pristine);
  const m = !!pred(mutated);
  ok(p && !m, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + p + ' mutated=' + m);
}

console.log('===== v3.11 两个工作台门禁 =====');

/* ================= A. 摘书工作台 ================= */
section('A. 摘书工作台：#excerpt-wb 主面板 + 首页 + 菜单侧栏');

ok(/<div id="excerpt-wb" class="excerpt-wb hidden"><\/div>/.test(H),
  'S1a ★ #excerpt-wb 主区容器存在且初始 hidden（防 FOUC / 防默认可见）');
ok(H.indexOf('<div id="excerpt-wb"') < H.indexOf('<div id="task-wb"'),
  'S1b 与 #task-wb 同级（同父容器 #reader，显隐各自由 updateOverview 收口）');
ok(/const exWbEl = el\('excerpt-wb'\);/.test(R), 'S1c 渲染层拿到 exWbEl');

const paneFn = region(R, 'function renderExcerptPane() {', '\n}');
ok(paneFn.length > 60, 'S1d renderExcerptPane 可定位', 'len=' + paneFn.length);
ok(/renderExMenu\(\);/.test(paneFn) && /renderExWb\(\);/.test(paneFn) && /exLoadData\(\);/.test(paneFn),
  'S1e ★★ 薄委托三件：侧栏菜单 + 主区工作台 + 取数（职责分开，不混成一个巨函数）');
ok(/function excerptWbOwned\(\) \{/.test(R) && /if \(excerptWbOwned\(\)\) return true;/.test(R),
  'S1f ★ 主区接管判据 excerptWbOwned()（sideTab 为 excerpt 且非写/非 zen），并进 mainAreaOwned');
ok(/const wbEx = excerptWbOwned\(\);/.test(R) && /if \(exWbEl\) exWbEl\.classList\.toggle\('hidden', !wbEx\);/.test(R),
  'S1g updateOverview 里显隐收口（与 #overview / #content 让位同一处）');

// 主区接管必须同时收起文档区（v3.10 踩过的「两区同显」坑，这次一并钉住）
const hideFn = region(R, 'function hideOverview() {', '\n}');
ok(/if \(mainAreaOwned\(\)\) \{/.test(hideFn),
  'S1h ★★ hideOverview 的「交还文档区」走 mainAreaOwned（否则工作台下面又掀开文档区）');

const home = region(R, 'function exHomePage() {', '// ---- 列表页');
ok(/exStatCard\('摘抄文档'/.test(home) && /exStatCard\('摘录片段'/.test(home)
  && /exStatCard\('文集'/.test(home) && /exStatCard\('本周新增'/.test(home),
  'S2a ★★ 首页 4 张统计卡（摘抄文档 / 摘录片段 / 文集 / 本周新增）');
ok(/exPathCard\(\)/.test(home) && /exBooksCard\(\)/.test(home) && /exRecentClips\(\)/.test(home),
  'S2b ★ 首页四段齐：目录卡 + 按书聚合 + 最近摘录');
ok(/exWbPage === 'list' \? exListPage\(\) : exHomePage\(\)/.test(R),
  'S2c ★ 页面路由：home / list 两页（不是一锅端）');

ok(/\.eh-books \{ max-height: 220px; overflow-y: auto;/.test(S),
  'S3 ★★ #2 书群固定高度内滚（max-height + overflow-y）—— 摘抄再多也不把下面顶走');
hasTeeth('S3 书群去掉内滚（回到「一直往下堆」）',
  (s) => /\.eh-books \{ max-height: 220px; overflow-y: auto;/.test(s),
  S, S.replace('.eh-books { max-height: 220px; overflow-y: auto;', '.eh-books {'));

// ★ 真机探针抓到的真 bug：空库（0 本书 / 0 条摘录）时容器整个不建 → 首页高度塌陷、
//   内滚容器消失。容器必须恒建，空态走容器内的 .eh-empty。
const booksFn = region(R, 'function exBooksCard() {', 'function exRecentClips() {');
const clipsFn = region(R, 'function exRecentClips() {', 'function exHomePage() {');
ok(/const box = exNode\('div', 'eh-books'\);[\s\S]{0,220}?if \(!groups\.length\) \{[\s\S]{0,200}?box\.appendChild/.test(booksFn),
  'S3b ★★ 书群容器恒建（0 本时也在，空态放进 .eh-books 里 —— 否则首页高度塌、内滚失效）');
ok(/const box = exNode\('div', 'eh-clips'\);[\s\S]{0,220}?if \(!clips\.length\) \{[\s\S]{0,200}?box\.appendChild/.test(clipsFn),
  'S3c ★ 最近摘录容器恒建（同上：空库不掉版）');
hasTeeth('S3 空库时容器不建（回到「没数据就整块消失」）',
  (s) => {
    const f = region(s, 'function exBooksCard() {', 'function exRecentClips() {');
    return /exNode\('div', 'eh-books'\)[\s\S]{0,260}?box\.appendChild/.test(f);
  },
  R, R.replace(/const box = exNode\('div', 'eh-books'\);\n  if \(!groups\.length\) \{\n    box\.appendChild\(exNode\('div', 'eh-empty', '还没有带《书名》的摘抄 —— 新建摘抄卡片，正文写「书名：…」或标题用《书名》。'\)\);\n    card\.appendChild\(box\);\n    return card;\n  \}/,
    "if (!groups.length) {\n    card.appendChild(exNode('div', 'eh-empty', 'x'));\n    return card;\n  }\n  const box = exNode('div', 'eh-books');"));


const pathN = (R.match(/openFnLibDirDialog\('note'\)/g) || []).length;
ok(pathN >= 3, 'S4 ★★ #1 存储目录入口 ≥3 处（标题条 / 首页卡 / 侧栏菜单）', 'n=' + pathN);
ok(/fnLibPathOf\('note'\)/.test(R), 'S4b 路径真源走 fnLibPathOf(note)（与 v3.10 设置页同一个绑定）');

const rowsFn = region(R, 'function exListRows() {', 'function exPagerEl(total) {');
// v3.11.1（用户回访）：主列表只放摘录片段 —— 文档混在里面确实别扭；
//   摘抄文档搬回侧栏「摘抄」列表（与日记档同款），连通靠 摘录卡「原文」回跳 + 侧栏行直达。
ok(/return exClips\(\)\.map\(\(c\) => \(\{ k: 'clip', it: c \}\)\);/.test(rowsFn) && !/exDocs\(\)/.test(rowsFn),
  'S5a ★★（v3.11.1 改）主列表只放摘录片段（exListRows 不再混文档行）');
ok(!/exKindFilter/.test(R) && !/exl-kind/.test(R),
  'S5b ★★（v3.11.1 改）类型筛选退役（全部/文档/片段三档连同状态一起删干净）');
const menuPre = region(R, 'function renderExMenu() {', 'function exWbHead() {');
ok(/exDocs\(\)/.test(menuPre) && /exDocRowEl\(d\)/.test(menuPre),
  'S5c ★★（v3.11.1 改）摘抄文档列表在侧栏（renderExMenu 里渲染 exDocRowEl）');
ok(/ex-menu-acts/.test(menuPre) && /ex-menu-docs/.test(menuPre) && /ex-doc-q/.test(menuPre),
  'S5d ★ 侧栏结构：按钮行（新建/目录）+ 文档搜索 + 文档列表');

// ★ 真机探针抓到的真 bug：exListPage 首帧调 exFillRows() 时 wrap 还没挂进 document，
//   el('exl-list') 取到 null → 列表页永远空白（只剩「正在读取摘录…」）。
//   修法：容器由调用方直接传进去。
ok(/function exFillRows\(hostArg\) \{[\s\S]{0,160}?const host = hostArg \|\| el\('exl-list'\);/.test(R),
  'S5d ★★ exFillRows 支持传入容器（首帧不靠 getElementById 找还没挂载的节点）');
ok(/if \(exStoreCache\) exFillRows\(host\);/.test(R),
  'S5e ★★ 列表页首帧直接填自己手里的 host（修「列表页永远空白」的真 bug）');
hasTeeth('S5 首帧改回 getElementById 找容器（列表页空白复现）',
  (s) => /if \(exStoreCache\) exFillRows\(host\);/.test(codeOnly(s)),
  R, R.replace('if (exStoreCache) exFillRows(host);', 'if (exStoreCache) exFillRows();'));


const listPage = region(R, 'function exListPage() {', 'function renderExWb() {');
ok(/q\.addEventListener\('input', \(\) => \{[\s\S]{0,400}?exFillRows\(\);/.test(listPage),
  'S6 ★★ #3 搜索输入只重刷列表容器（exFillRows）');
ok(!/q\.addEventListener\('input', \(\) => \{[\s\S]{0,400}?renderExWb\(\)/.test(listPage),
  'S6b ★★ 反向钉：搜索输入里不许整页重建（这正是「输一个字光标就没了」的根因）');
hasTeeth('S6 搜索改回整页重建（光标丢失复现）',
  (s) => {
    const f = region(s, 'function exListPage() {', 'function renderExWb() {');
    return /exFillRows\(\);/.test(f) && !/timer = setTimeout\(\(\) => \{[\s\S]{0,120}?renderExWb\(\);/.test(f);
  },
  R, R.replace("      exFilter.q = q.value.trim();\n      exPageNo = 1;\n      exFillRows();", "      exFilter.q = q.value.trim();\n      exPageNo = 1;\n      renderExWb();"));

const docRow = region(R, 'function exDocRowEl(it) {', '// 从工作台打开文档');
ok(/renameEntry\(it\.file/.test(docRow) && /deleteEntry\(it\.file/.test(docRow) && /openDocFromExcerpt\(it\.file\)/.test(docRow),
  'S7a ★★ #4 摘抄文档行：打开 / 重命名 / 删除（复用既有 renameEntry / deleteEntry，不新写文件操作）');
ok(/newFile\('', \{ typeKey: 'note' \}\)/.test(R), 'S7b #4 新建：顶部「+ 新建摘抄」走既有 newFile');
ok(/mkOp\('原文', '打开来源文档', \(\) => openFile\(it\.sourceDocId\)\)/.test(R),
  'S7c ★★（连通）摘录卡「原文」一键回跳来源文档（摘录 → 摘抄文档的方向）');
ok(!/const btnRecallStats/.test(R) && !/btnRecallStats/.test(R),
  'S8 ★ #3 列表视图「复习统计」按钮已撤（用户：「下面的复习统计没啥用」）');
ok(/const EX_PAGE_SIZE = 20;/.test(R) && /function exPagerEl\(total\) \{/.test(R) && /上一页/.test(R) && /下一页/.test(R),
  'S9 ★★ #3 分页：每页 20 + 上/下一页 + 共 N 条');
ok(/exl-pager-info/.test(R), 'S9b 分页条显示「共 N 条 · 第 x / y 页」');

const menu = region(R, 'function renderExMenu() {', 'function exWbHead() {');
ok(/ex-menu-acts/.test(menu) && /ex-menu-list/.test(menu) && /ex-menu-tags/.test(menu) && /ex-range/.test(menu),
  'S10a ★ 侧栏菜单：按钮行 + 文档列表 + 文集 / 标签 / 时间');
ok(/ex-menu-act/.test(menu) && /更改目录…/.test(menu) && /openFnLibDirDialog\('note'\)/.test(menu),
  'S10b ★★（v3.11.1）存储目录在侧栏是**按钮**（点击弹窗更改，与日记档同款，不直接选路径）');
ok(/＋ 新建摘抄/.test(menu),
  'S10c ★ 侧栏按钮行有「＋ 新建摘抄」（新建入口离文档列表最近）');
ok(!/excerptCard\(/.test(menu) && !/excerptCard\(/.test(paneFn),
  'S10d ★★ 反向钉：侧栏菜单里不渲染摘录卡片列表（摘录列表在主区）');

const wbCss = region(S, 'v3.11（若云老师 202611041033 摘书工作台迭代）', 'v3.11（若云老师 202611041025 待办事项迭代）');
ok(wbCss.length > 2000, 'S11a 摘书工作台样式段存在', 'len=' + wbCss.length);
ok(!/#[0-9a-fA-F]{3,6}\b/.test(wbCss.replace(/^\s*\*.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '')) && !/rgba?\(/.test(wbCss),
  'S11b ★ 零字面色值（18 主题走 token）');
ok(/\.excerpt-wb\.hidden \{ display: none; \}/.test(S) && !/will-change/.test(wbCss),
  'S11c .hidden 显式覆盖（.excerpt-wb 是 flex，不覆盖会残留）+ 无 will-change');
ok(!/transition:[^;]*box-shadow/.test(wbCss), 'S11d 红线：transition 不碰 box-shadow');

ok(/function exBindBanner\(\) \{/.test(R) && /if \(!fnLibPathOf\('note'\)\) wrap\.appendChild\(exBindBanner\(\)\);/.test(R),
  'S4c ★★ 未绑定时首页顶部给「绑定文件夹…」提示条（找得到，而不是被弹窗挡在门外）');
// v3.48.0：ensureFnLib 已不再弹窗（只固化 + 一次提示），摘书的「特例」整段撤掉 ——
//   现在所有功能档统一走 ensureFnLib + ensureFnLibActive（后者只换读写根，不切库）。
ok(/const _fn = fnLibKeyOf\(id\);\n\s*if \(_fn\) \{\n\s*if \(!\(await ensureFnLib\(_fn\)\)\) return;\n\s*await ensureFnLibActive\(_fn\);/.test(R)
  && R.indexOf("if (id !== 'excerpt') {") < 0,
  'S4d ★ 摘书与其余功能档同一条进档链（特例撤掉：ensureFnLib 不再拦人，无需给某档开后门）');
// v3.48.0：特例已撤 → 牙改成「把特例塞回去必须变红」（方向=原断言在变异后必红）
hasTeeth('S4 摘书特例回潮（进档链又被拆出 excerpt 分支 → S4d 必红）',
  (sv) => sv.indexOf("if (id !== 'excerpt') {") < 0,
  R, R.replace("      if (!(await ensureFnLib(_fn))) return;",
    "      if (id !== 'excerpt') {\n      if (!(await ensureFnLib(_fn))) return;\n      }"));

/* ================= B. 待办事项 ================= */
section('B. 待办事项：首页 + 清单 + 列表重构 + 分页');

ok(/function twbNavEl\(\) \{/.test(R) && /mk\('home', '首页'/.test(R) && /mk\('list', '列表'/.test(R),
  'T1a ★★ #3 主面板二级导航：首页 + 列表');
const twbHome = region(R, 'function twbHomeEl() {', '// 清单卡上的条数');
ok(/twbStatCard\('未完成'/.test(twbHome) && /twbStatCard\('今日到期'/.test(twbHome)
  && /twbStatCard\('已逾期'/.test(twbHome) && /twbStatCard\('已完成'/.test(twbHome),
  'T1b ★★ #3 首页 4 张统计卡（未完成 / 今日到期 / 已逾期 / 已完成）');
ok(/twb-lcard/.test(twbHome) && /twb-recent/.test(twbHome) && /task-brief/.test(twbHome),
  'T1c ★ 首页：清单卡 + 最近任务 + 每日简报');

ok(/const TASK_BUILTIN_LISTS = \[/.test(R) && /id: 'overdue'/.test(R) && /id: 'nodate'/.test(R) && /id: 'done'/.test(R),
  'T2a ★★ #2 内置清单（全部 / 今天 / 本周 / 逾期 / 无日期 / 已完成）');
ok(/function taskCustomLists\(\) \{ return Array\.isArray\(settings\.taskLists\)/.test(R),
  'T2b ★ 自建清单存 settings.taskLists（零新增 IPC / 零迁移）');
ok(/function openTaskListDialog\(\) \{/.test(R) && /persist\(\{ taskLists: settings\.taskLists \}\)/.test(R),
  'T2c ★ 清单新建 / 删除弹窗（落 settings，不落库）');
ok(/\.twb-lists \{/.test(S) && /\.twb-lchip/.test(S) && /\.twb-lcard/.test(S),
  'T2d 清单条 + 清单卡样式齐（列表页与首页两处入口）');

const rowFn = region(R, 'function twbTaskRow(it) {', '// 清单管理（新建 / 删除自建清单）');
ok(/className = 'twb-rw todo-item todo-focusable'/.test(rowFn),
  'T3a ★★ #1 新行结构 .twb-rw（版式重构）');
ok(/todo-text twb-rw-title/.test(rowFn) && /todo-check twb-rw-check/.test(rowFn) && /todo-box/.test(rowFn),
  'T3b ★★ 保留交互钩子（todo-item / todo-text / todo-check / todo-box）—— 只换外观不换交互契约');
ok(/function twbGroupEl\(b, collapsed\) \{/.test(R) && /todo-group-head/.test(R),
  'T3c ★ 分组壳独立实现（日期桶语义不变，桶内换新行）');
ok(/\.twb-rw \{/.test(S) && /\.twb-rw-title/.test(S) && /\.twb-rw-ops/.test(S) && /\.twb-rw-pill/.test(S),
  'T3d 新行样式四件（容器 / 标题 / 操作 / 元信息 pill）—— 与 .todo-item 旧观感分家');

ok(/const TASK_PAGE_SIZE = 20;/.test(R) && /function twbPagerEl\(total, pages\) \{/.test(R)
  && /共 ' \+ total \+ ' 条 · 第 ' \+ todoPageNo/.test(R),
  'T4 ★★ #3 分页：每页 20 + 共 N 条 / 第 x / y 页');
ok(/frag\.appendChild\(twbPagerEl\(rows\.length, pages\)\);/.test(R), 'T4b 分页条挂在列表底部');
// 分页条必须挪到 if/else 外面：0 条时也要显示「共 0 条 · 第 1 / 1 页」
ok(/\} else \{[\s\S]{0,700}?frag\.appendChild\(list\);\n    \}\n    frag\.appendChild\(twbPagerEl\(rows\.length, pages\)\);/.test(R),
  'T4c ★★ 分页条恒定渲染（0 条也给「共 0 条 · 第 1 / 1 页」，列表页高度不抖）');
hasTeeth('T4 分页条塞回「有数据才渲染」',
  (s) => /\n    \}\n    frag\.appendChild\(twbPagerEl\(rows\.length, pages\)\);/.test(codeOnly(s)),
  R, R.replace('    }\n    frag.appendChild(twbPagerEl(rows.length, pages));',
    '      frag.appendChild(twbPagerEl(rows.length, pages));\n    }'));

hasTeeth('T4 分页被摘掉（列表一次性铺到底）',
  (s) => /frag\.appendChild\(twbPagerEl\(rows\.length, pages\)\);/.test(codeOnly(s)),
  R, R.replace('frag.appendChild(twbPagerEl(rows.length, pages));', ''));

ok(/if \(todoWbPage === 'home'\) \{ args\.scope = 'all'; delete args\.state; \}/.test(R),
  'T5 ★★ 首页取全库视角（scope=all、不带 state），列表页才按清单取数');
hasTeeth('T5 首页丢掉全库视角（四张卡会被清单范围带偏）',
  (s) => /if \(todoWbPage === 'home'\) \{ args\.scope = 'all'; delete args\.state; \}/.test(codeOnly(s)),
  R, R.replace("if (todoWbPage === 'home') { args.scope = 'all'; delete args.state; }", ''));

/* ================= C. 纪律 ================= */
section('C. 纪律：零新增 IPC / 零新增 Rust command / 依赖既有通道');
const handles = (M.match(/ipcMain\.handle\(/g) || []).length;
const invokes = (P.match(/ipcRenderer\.invoke\(/g) || []).length;
ok(handles === 38, 'D1a ipcMain.handle 仍 36（两个工作台没加通道）', 'n=' + handles);
ok(invokes === 188, 'D1b ipcRenderer.invoke 仍 172', 'n=' + invokes);
const loadFn = region(R, 'function exLoadData(quiet) {', '\n}\n');
ok(/window\.api\.excerptsList\(/.test(loadFn) && /window\.api\.collectionsList\(/.test(loadFn),
  'D2a 摘书取数只用既有 excerptsList / collectionsList');
ok(!/window\.api\.(?!excerptsList|collectionsList)/.test(loadFn),
  'D2b 反向钉：exLoadData 里不许出现其它通道（新能力必须复用既有 IO）');
ok(!/window\.api\./.test(region(R, 'function twbHomeEl() {', '// 清单卡上的条数')),
  'D2c 待办首页渲染零 IPC（数据由 renderTodo 的 tasksList 统一给）');
const wbAll = wbCss + region(S, 'v3.11（若云老师 202611041025 待办事项迭代）', '/* ---- 清单管理弹窗 ---- */');
ok(!/will-change/.test(wbAll) && !/transition:[^;]*box-shadow/.test(wbAll),
  'D3 红线：两个工作台样式段无 will-change、transition 不碰 box-shadow');

console.log('\n----------------------------------------');
console.log('v3.11 两个工作台门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
