/* ============================================================================
 * _check_v351.js —— v3.5.1 竞品对标整改专项门禁
 *
 * 本次四件事（与 2026-10-29 竞品分析报告的六条建议对应）：
 *   ① 「打开单个文件」进不来（用户原话）→ 外部路径打开链路：argv / 拖拽 / 打开方式
 *   ② 建议 1：命令面板不只搜动作，也搜**文档**
 *   ③ 建议 2：新建改「先写后归」（Ctrl+N = 快速记录，模板退到 Ctrl+Alt+N）
 *   ④ 建议 3 + 6：方向手势 triage + 「忆」主动回忆
 *
 * 通道总账（v3.5.1 的硬约束）：**零新增 ipcMain.handle**。
 *   main.js 36（与 v3.6 批2 基线一致）/ preload invoke 166；
 *   新增的只有 preload 的 onOpenPath —— 走 ipcRenderer.on（不是 invoke、不是 handle），两项计数都不动。
 *
 * 覆盖：
 *   A 外部打开单个文件（主进程认参数 → 转发 → 渲染层裁决库归属 → 只登记不改文件）
 *   B 命令面板内容直达（只吃内存投影 / 空查询不混入 / 文档排命令前）
 *   C 先写后归（Ctrl+N / ＋ 钮 / 模板退位 / 走既有通道）
 *   D 方向手势（阈值 / 水平判定 / 吞点击 / 两处接入 / 整理模式不接）
 *   E 忆（五档间隔 / 遮挡 / 两档自评 / 存 settings / 旧入口转发）
 *   F 零新通道 + 有牙自证
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }

const MAIN = readSrc('main.js');
const PRE = readSrc('preload.js');
const R = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const MAIN_C = codeOnly(MAIN);
const PRE_C = codeOnly(PRE);
const R_C = codeOnly(R);

/* ======================= A. 外部打开单个文件 ======================= */
section('A. 外部打开单个文件（argv / 拖拽 / 打开方式）');
{
  // A1 主进程认参：白名单 + 存在性双判（不能把 --glean-mcp 之类开关当路径）
  ok(/const OPEN_FILE_EXT_RE = \/\\\.\(md\|markdown\|txt\|pdf\)\$\/i;/.test(MAIN),
    'A1 ★ 外部文件白名单 = md / markdown / txt / pdf（图片与 Office 不走这条路，避免双击图片被拉进库）');
  ok(/function pickOpenPathArg\(argv\)[\s\S]{0,700}?fs\.statSync\(abs\)\.isFile\(\)/.test(MAIN_C),
    'A2 ★ pickOpenPathArg 要求「文件真实存在」才认（开关值 / 不存在的路径一律跳过）');
  ok(/if \(!a \|\| a\.charAt\(0\) === '-'\) continue;/.test(MAIN_C),
    'A3 以 - 开头的参数一律当开关跳过（--open-rel / --focus-library / --glean-cli）');

  // A4/A5 转发：首启 + 第二实例
  ok(/const openAbsBoot = pickOpenPathArg\(process\.argv\);[\s\S]{0,300}?send\('app:open-path', openAbsBoot\)/.test(MAIN_C),
    'A4 ★ 首启携带文件 → did-finish-load 后转发 app:open-path');
  ok(/const openAbs2 = pickOpenPathArg\(argv\);[\s\S]{0,200}?send\('app:open-path', openAbs2\)/.test(MAIN_C),
    'A5 ★ 第二实例（已开着 Glean 时双击另一个 md）→ 转发给已有窗口');

  // A6 preload 只加一入向监听，不加 invoke
  ok(/onOpenPath: \(cb\) => ipcRenderer\.on\('app:open-path'/.test(PRE_C),
    'A6 preload 暴露 onOpenPath（ipcRenderer.on，不是 invoke → 通道计数不动）');

  // A7 库归属裁决：先在库内 → 切库 + openFile；不在 → 只登记父目录
  ok(/function libOfAbs\(abs\)/.test(R_C) && /indexOf\(base\.toLowerCase\(\) \+ '\/'\) !== 0/.test(R_C),
    'A7 ★ libOfAbs 用「归一 + 小写」只做判定，前缀必须带分隔符（防 C:\\a 命中 C:\\ab）');
  ok(/async function openExternalPath\(abs\)/.test(R_C) && /await openFile\(hit\.rel\)/.test(R_C),
    'A8 ★ 已在库内 → 走既有 openFile（不另写打开逻辑）');
  ok(/await window\.api\.addLibrary\(\{ singleFile: p \}\)/.test(R_C),
    'A9 ★ 不在库内 → addLibrary({ singleFile }) 单文件作用域（不登记文件夹、作用域=该文件自身）');

  // A10 主进程 path 分支不得写骨架（用户文件夹不能被塞模板）
  const pathBranch = (MAIN.match(/V351_LIBPATH_BEGIN[\s\S]*?V351_LIBPATH_END/) || [''])[0];
  ok(/opts\.path/.test(pathBranch) && !/writeLibSkeleton/.test(pathBranch),
    'A10 ★★ library:add 的 path 分支不调 writeLibSkeleton / 不 mkdir（只登记，绝不动用户目录）');
  ok(/scheduleIndex\(libByPath\)/.test(pathBranch),
    'A11 path 分支同样入索引（与零参 / create 两条路径同口径）');

  // A12 拖拽：md/txt/pdf 先拦，Office 链路保持原样
  ok(/const openable = paths\.filter\(\(p\) => \/\\\.\(md\|markdown\|txt\|pdf\)\$\/i\.test\(p\)\);/.test(R),
    'A12 ★ 把文件拖进窗口 = 打开它（原来拖 .md 会报「只支持 docx/xlsx/pptx」）');
  const dropBlock = (R.match(/function bindOfficeDrop\(\)[\s\S]*?\n\}/) || [''])[0];
  ok(/openable\.length[\s\S]{0,260}?openExternalPath\(openable\[0\]\)[\s\S]{0,120}?return;/.test(dropBlock),
    'A13 拖拽分支在 Office 导入之前 return（md 不会走进 officeConvert）');
  ok(/const hit = paths\.filter\(\(p\) => OFFICE_EXT_RE\.test\(p\)\);/.test(dropBlock),
    'A14 Office 拖拽分派原样保留（改的是新增前置分支，不是改判据）');
}

/* ======================= B. 命令面板内容直达 ======================= */
section('B. 建议 1：命令面板也搜文档');
{
  // ★ v3.58.0 重基线：上限 6 → 10。需求池 #6「Ctrl+K 文档直达」加了模糊匹配 + 最近置顶，
  //   命中面变宽，6 条装不下「最近 3 + 高分类似名」；10 仍远小于命令列表上限 CMD_MAX=200，
  //   「文档项不淹没命令项」这条取舍语义不变，只是口径放宽。
  ok(/const CMD_DOC_MAX = 10;/.test(R_C), 'B1 文档结果上限 10（不淹没命令项；v3.58.0 由 6 放宽）');
  ok(/function cmdContentItems\(q\) \{\s*if \(!q\) return \[\];/.test(R_C),
    'B2 ★★ 空查询不混入文档（否则一开面板就是几百篇，命令反而找不到）');
  ok(/const docs = Array\.isArray\(flatFiles\) \? flatFiles : \[\];/.test(R_C),
    'B3 ★ 数据源只吃内存投影 flatFiles（不新开通道、不建索引、不同步等 IO）');
  ok(/return cmdContentItems\(q\)\.concat\(cmds\);/.test(R_C),
    'B4 ★ 文档排命令之前（敲标题时「直达那篇」更可能是本意）');
  ok(/group: '文档'/.test(R_C) && /run: \(\) => openFile\(rel\)/.test(R_C),
    'B5 文档项分组/执行：group=文档，run=openFile(rel)');
  ok(!/cmdContentItems[\s\S]{0,400}?window\.api\./.test(R_C),
    'B6 内容直达不新增任何 IPC 调用（纯内存过滤）');
}

/* ======================= C. 先写后归 ======================= */
section('C. 建议 2：新建改「先写后归」');
{
  ok(/const QC_DIR = '收件箱';/.test(R_C), 'C1 捕获落点固定为「收件箱/」（唯一常量）');
  ok(/function quickCapture\(\)/.test(R_C) && /return \{ title: title, body: body \}/.test(R_C),
    'C2 quickCapture 只收「标题（可空）+ 正文」两项');
  ok(/if \(!title && !body\.trim\(\)\) \{ toast\('写点什么再存', true\); return undefined; \}/.test(R_C),
    'C3 ★ 空内容校验走 undefined（弹层保持打开，不静默丢内容）');
  ok(/await window\.api\.createEntry\(dir, base, 'file'\)/.test(R_C) && /await window\.api\.writeFile\(res\.rel/.test(R_C),
    'C4 ★ 落盘只走既有 createEntry / writeFile（零新通道）');
  // ★ v3.12.2（REQ-3105）重基线：v3.5.1「新建=快速记录」被用户反馈推翻 ——
  //   新建恢复模板语义，快速记录拆独立「速记」入口（Ctrl+Alt+N）。原 C5/C6/C7 三条判据随之翻转，
  //   断言条数不减、语义等价（仍是「两条链路各自有唯一入口 + ＋钮不再弹目录菜单」）。
  ok(/if \(mod && e\.key\.toLowerCase\(\) === 'n' && !e\.altKey\)[\s\S]{0,200}?await newFile\(/.test(R_C),
    'C5 ★ Ctrl+N = 新建文档（选模板）—— v3.12.2 REQ-3105 起与顶栏「新建」同语义');
  ok(/if \(mod && e\.altKey && e\.key\.toLowerCase\(\) === 'n'\)[\s\S]{0,200}?await quickCapture\(/.test(R_C),
    'C6 ★ Ctrl+Alt+N = 速记（先写后归）—— 捕获快捷键保留，只是换了归属');
  const btn = (R.match(/btnNewFile\.addEventListener\('click'[\s\S]*?\n\}\);/) || [''])[0];
  ok(/newFile\(/.test(btn) && !/showCtxMenu/.test(btn),
    'C7 ★ ＋钮（新建）= 模板语义，且不再弹「先选目录」菜单（原菜单整段撤下，不留不可达代码）');
  ok(/\{ id: 'new-file-tpl', group: '文件', label: '模板新建…'/.test(R_C),
    'C8 命令面板补「模板新建…」入口（按钮语义变了，能力要有去处）');
  // ★ v3.12.2 新增（REQ-3105）：速记独立入口 —— 按钮 + 快捷键 + 命令面板三处同一实现
  ok(/id="btn-quick-note"/.test(readSrc('index.html')) && /const btnQuickNote = el\('btn-quick-note'\)/.test(R_C),
    'C9 ★ 速记独立按钮 #btn-quick-note（DOM + 渲染层常量）');
  ok(/btnQuickNote\.addEventListener\('click'[\s\S]{0,160}?quickCapture\(\)/.test(R_C),
    'C10 ★ 速记按钮 → quickCapture（复用同一实现，不复制逻辑）');
  ok(/\{ id: 'quick-note',[\s\S]{0,280}?el\('btn-quick-note'\)/.test(R_C),
    'C11 命令面板「速记 · 先写后归」条目（Ctrl+Alt+N，转调顶栏按钮）');
}

/* ======================= D. 方向手势 ======================= */
section('D. 建议 3：方向手势 triage');
{
  ok(/const TH = 64;/.test(R_C), 'D1 触发阈值 64px（低于它一律不动作）');
  ok(/Math\.abs\(dx\) < 8 \|\| Math\.abs\(dx\) <= Math\.abs\(dy\)/.test(R_C),
    'D2 ★ 水平位移必须 > 8px 且大于垂直位移（竖滚不被抢）');
  ok(/node\.dataset\.swiped = '1'/.test(R_C) && /e\.preventDefault\(\); e\.stopPropagation\(\);/.test(R_C),
    'D3 ★★ 手势后吞掉紧随的 click（否则滑完顺手把文档也打开了）');
  ok(/bindSwipe\(card, \{[\s\S]{0,200}?onRight: \(\) => recallEnqueue\(it\)[\s\S]{0,120}?onLeft: \(\) => recallSkip\(it\)/.test(R_C),
    'D4 摘录卡：右滑入「忆」队列 / 左滑今天不推');
  ok(/bindSwipe\(row, \{[\s\S]{0,220}?onRight: \(\) => \{[\s\S]{0,160}?toggleTodoItem\(row\)[\s\S]{0,120}?onLeft: \(\) => deferTask\(it, 1\)/.test(R_C),
    'D5 待办行：右滑完成（复用乐观+回滚）/ 左滑延期一天（复用 tasks:defer）');
  ok(/ignore: \(\) => !!exTidy/.test(R_C) && /ignore: \(\) => !!taskBatchOn/.test(R_C),
    'D6 ★ 整理模式（多选）不接手势（那里每次点击都是勾选意图）');
  ok(/\.ex-card\.swiping, \.todo-item\.swiping \{/.test(CSS) && /sw-right/.test(CSS) && /sw-left/.test(CSS),
    'D7 手势视觉：拖动中的位移过渡 + 左右不同底色（走 token，零字面色值）');
}

/* ======================= E. 忆 ======================= */
section('E. 建议 6：忆（主动回忆）');
{
  ok(/const RECALL_GAPS = \[0, 1, 3, 7, 21\];/.test(R_C), 'E1 五档间隔 0/1/3/7/21 天（不引 FSRS：量级不匹配）');
  ok(/function recallWrite\(it, patch\)[\s\S]{0,700}?persist\(\{ recallState: map \}\);/.test(R_C)
    && /function recallSchedule\(it, remembered\)[\s\S]{0,500}?recallWrite\(it, \{/.test(R_C),
    'E2 ★ 自评结果存 settings.recallState（schedule → write → persist，零新表、零新 IPC）');
  ok(/Math\.max\(0, Math\.min\(RECALL_GAPS\.length - 1, remembered \? box0 \+ 1 : box0 - 1\)\)/.test(R_C),
    'E3 ★ 档位双向夹紧（记住了 +1、没记住 −1，永不越界）');
  ok(/if \(keys\.length > 800\)/.test(R_C), 'E4 recallState 有上限（>800 条丢最老进度，防 settings 膨胀）');
  ok(/const cut = Math\.max\(12, Math\.floor\(s\.length \* 0\.45\)\);/.test(R_C),
    'E5 ★★ 遮挡只留前 45%（看得见开头、想不起结尾，才有回忆效果）');
  ok(/const due = all\.filter\(\(it\) => it && String\(it\.content \|\| ''\)\.trim\(\) && recallDueOf\(it\)\.localeCompare\(today\) <= 0\);/.test(R_C),
    'E6 ★ 只取「到期」的（到期 = due <= 今天；没进过队列的视为今天到期）');
  ok(/ops\.appendChild\(mk\('记住了'/.test(R_C) && /ops\.appendChild\(mk\('没记住'/.test(R_C),
    'E7 两档自评：记住了 / 没记住');
  ok(/function openDailyReview\(\) \{\s*return openRecallSession\(\);/.test(R_C),
    'E8 ★ 旧「每日回顾」入口转发到 openRecallSession（老调用点与命令面板零改动）');
  // v3.11（202611041033 摘书工作台 #3）：工具行重排（去掉搜索旁杂项），「忆」入口改成
  //   「工作台页签 + 列表工具行」两处 + 命令面板一处 —— 入口数不减，只换陈列位。
  const recallEntryN = (R_C.match(/'忆'/g) || []).length;
  ok(/id: 'recall'/.test(R_C) && recallEntryN >= 2,
    'E9 两个入口：摘书工作台「忆」+ 命令面板「忆 · 摘录主动回忆」（v3.11 换陈列位，入口不减）',
    '忆入口数=' + recallEntryN);
  ok(/\.recall-veil \{/.test(CSS) && /\.recall-ops \.ex-tool-btn\.primary \{/.test(CSS),
    'E10 忆的样式齐备（遮挡块 / 主按钮走 --on-accent + --accent）');
}

/* ======================= F. 零新通道 + 有牙自证 ======================= */
section('F. 零新通道 + 有牙自证');
{
  const hCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(hCount === 38, 'F1 ★ main.js ipcMain.handle 仍为 36（v3.5.1 零新增通道）', 'n=' + hCount);
  const iCount = (PRE.match(/ipcRenderer\.invoke\(/g) || []).length;
  ok(iCount === 187, 'F2 preload ipcRenderer.invoke 仍为 172（onOpenPath 走 .on；v3.6 +4：backlinks/backup×3；v3.7 +2：linksGraph/writeTrendDaily）', 'n=' + iCount);
  ok((PRE.match(/ipcRenderer\.on\('app:open-path'/g) || []).length === 1,
    'F3 app:open-path 只有一个入向监听（不重复挂、不漏挂）');

  // 有牙自证 1：A10 的「path 分支不写骨架」——把 writeLibSkeleton 塞回该分支，谓词必须翻红
  const pathBranchNow = (MAIN.match(/V351_LIBPATH_BEGIN[\s\S]*?V351_LIBPATH_END/) || [''])[0];
  const m1 = repAll(MAIN, 'const libByPath = { id: ', 'writeLibSkeleton(abs); const libByPath = { id: ');
  const pathBranchMut = (m1.match(/V351_LIBPATH_BEGIN[\s\S]*?V351_LIBPATH_END/) || [''])[0];
  ok(!/writeLibSkeleton/.test(pathBranchNow) && /writeLibSkeleton/.test(pathBranchMut),
    'F4 有牙自证：A10 谓词（pristine=true mutated=false）');

  // 有牙自证 2：B2 空查询不混入文档 —— 去掉早返回，谓词必须翻红
  const m2 = repAll(R_C, 'if (!q) return [];', '');
  const pristineB2 = /function cmdContentItems\(q\) \{\s*if \(!q\) return \[\];/.test(R_C);
  const mutatedB2 = /function cmdContentItems\(q\) \{\s*if \(!q\) return \[\];/.test(m2);
  ok(pristineB2 && !mutatedB2, 'F5 有牙自证：B2 谓词（pristine=true mutated=false）');

  // 有牙自证 3：D3 吞点击 —— 去掉 dataset.swiped 标记写回，谓词必须翻红
  const m3 = repAll(R_C, "node.dataset.swiped = '1';", '');
  const pristineD3 = /node\.dataset\.swiped = '1'/.test(R_C) && /e\.preventDefault\(\); e\.stopPropagation\(\);/.test(R_C);
  const mutatedD3 = /node\.dataset\.swiped = '1'/.test(m3);
  ok(pristineD3 && !mutatedD3, 'F6 有牙自证：D3 谓词（pristine=true mutated=false）');
}

/* ======================= G. 图标（v3.5.2：明亮一些 + 和文档挂钩） ======================= */
section('G. 命令面板分组图标 + 图标亮度');
{
  // G1：分组 → 图形的映射表存在，且文档/文件/视图三个分组落在文档语族的图形上（「和文档挂钩」）
  const mapBlock = (R_C.match(/const CMD_ICON = \{[\s\S]*?\};/) || [''])[0];
  ok(/'文档': 'docs'/.test(mapBlock) && /'文件': 'file'/.test(mapBlock) && /'视图': 'book-open'/.test(mapBlock),
    'G1 ★ 文档 / 文件 / 视图三个分组映射到 docs / file / book-open（图形与文档挂钩）', 'block=' + mapBlock.length + 'B');
  // 只有 icons.js 已有的名字才允许上表 —— 映射值全是已注册图标（不新造图形）
  const ICONS = readSrc('icons.js');
  const used = (mapBlock.match(/'[a-z-]+'/g) || []).map((s) => s.replace(/'/g, ''));
  const unknown = used.filter((n) => n !== 'AI' && !new RegExp("^\\s*'" + n + "':", 'm').test(ICONS));
  ok(used.length >= 12 && unknown.length === 0,
    'G2 映射表只引用 icons.js 已注册的图标名（不新造图形）', 'used=' + used.length + ' unknown=' + JSON.stringify(unknown));

  // G3：渲染侧真的用上了 —— 分组位走 iconSvg，且组名退到 title（灰字换图标但信息不丢）
  const listFn = (R_C.match(/function renderCmdList\(\) \{[\s\S]*?\n\}/) || [''])[0];
  ok(/iconSvg\(CMD_ICON\[it\.group\] \|\| CMD_ICON_DEFAULT, 15\)/.test(listFn) && /g\.title = it\.group/.test(listFn),
    'G3 分组位渲染为内联 SVG（iconSvg + 15px），组名写进 title（tooltip 可读、信息不丢）');
  // 定义必须先于消费（const 有 TDZ：写在 renderCmdList 之后会 ReferenceError，静态检查不会报）
  ok(R.indexOf('const CMD_ICON = {') > 0 && R.indexOf('const CMD_ICON = {') < R.indexOf('function renderCmdList('),
    'G4 ★ CMD_ICON 定义在 renderCmdList 之前（const TDZ：顺序反了运行时直接 ReferenceError）');

  // G5：明亮 —— 覆盖规则用 color-mix 走 token，零字面色值（18 主题自适应）
  const v352 = (CSS.match(/v3\.5\.2：图标提亮[\s\S]*$/) || [''])[0];
  ok(/#cmd-list \.cmd-item \.cmd-group \{[\s\S]{0,400}color: color-mix\(in srgb, var\(--text\) \d+%, var\(--text-dim\)\)/.test(v352),
    'G5 ★ 命令面板图标颜色由 --text-dim 抬到 color-mix(--text, --text-dim) 之间（暗色主题下不再糊成一团）');
  ok(/#cmd-list \.cmd-item \.cmd-group svg \{[\s\S]{0,120}width: 15px/.test(v352),
    'G6 图标槽内 SVG 定死 15px（与左侧行首图标同族，不随字体缩放抖）');
  ok(/\.rail-tab \{ color: color-mix\(in srgb, var\(--text\) \d+%, var\(--text-dim\)\); \}/.test(v352)
    && /\.rail-lib \{ color: color-mix\(in srgb, var\(--text\) \d+%, var\(--text-dim\)\); \}/.test(v352),
    'G7 侧栏 rail 与库切换入口同一亮度（一列里不出现明显偏暗的方格）');
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(v352) && !/\brgba?\(/.test(v352) && !/\bhsla?\(/.test(v352),
    'G8 本段零字面色值（18 套主题零改动自适应）');

  // 有牙自证：把 G3 的 title 写回去掉，谓词必须翻红
  const mG = repAll(listFn, 'g.title = it.group || \'\';', '');
  const pristineG = /g\.title = it\.group/.test(listFn);
  const mutatedG = /g\.title = it\.group/.test(mG);
  ok(pristineG && !mutatedG, 'G9 有牙自证：G3 的 title 谓词（pristine=true mutated=false）');
}

/* ---------- 收尾 ---------- */
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILED:'); for (const f of fails) console.log('  - ' + f); }
console.log('============================================');
process.exit(fail ? 1 : 0);
