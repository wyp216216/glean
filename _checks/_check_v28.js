/* _check_v28.js —— v2.8 专项核验（#1 图标 / #2 AI 关闭钮 / #3 预览恢复 / #5 折叠作用域 / #6 FAB hover）
   分三段：
   A. 静态扫描（源码锚，手法同 _check_v27.js）
   B. #1 产物链核验：zip（解压语义）→ app.asar → 断言 build/icon.ico 在包内且与源文件 md5 一致
      （r4 教训：不能只验构建目录，必须验最终分发包。默认找 build-tmp/app-2.8.0.asar，
        其次 dist/Glean-便携版-2.8.0.zip；可用 argv 传入任意 asar / zip 路径）
   C. 行为级（node:vm + DOM stub，手法沿用 _probe_v23.js）：
      #2 openAiPane → 点顶栏 ✦（全隐藏）→ 面板收起（含在途请求中止）；#ai-close 已退役、槽位让给 #ai-collapse »
      #3 编辑+预览双栏：启动空帧后 openFile → 预览重渲非空 + 编辑器滚动位置恢复
      #5 折叠钮（M6 R4 已删）→ 折叠机制整套退役反向钉（DOM 无钮 / body 不挂折叠态 class）
      #6 mousemove 序列：球→环带空隙→环项→范围外（含贴角钳制环心情形）
   用法：node _check_v28.js [asar|zip 路径]
   A-META（注释毒化元检查，与既有负向断言并列）：扫描本脚本自身的否定断言（`!/pat/.test(` 形态），
     把 pattern 拿去撞 styles.css / renderer.js 的注释文本；撞上却未剥注释 = 未收口（要求 0）。
     ⚠ 改这个扫描器前必读（本项目连踩三次的坑）：
       ① 只认 `!/pat/.test(` 形态（用前瞻）——否则注释里写到的 `!/…/` 字样会被当成断言扫进来；
       ② 负向对照的 needle / replacement 必须**字符串拼接**构造，否则它们自己就以 `!/…/.test(` 形态入表、污染计数；
       ③ 语句窗口不能按 `;` 切——正则体内可能含 `;`（如 [^;}]），会在模式中间截断、漏掉同语句的 stripC；
       ④ 收口识别要同时认「同语句 stripC()」与「先赋给 stripC 产出的变量」两种形态；
       ⑤ 扫描器**自身的门控谓词**绝不能写成断言形态（`!` + 正则字面量 + `.test(`）——否则会被自己扫成「未收口」，
          且越「写得像真断言」越会自中（本次即踩：代码位判据 `prevCh` 那行）。改用**正向形态**
          （`const codePos = /(…)/.test(x); if (!codePos) continue;`）或 `new RegExp(...)` 构造，天然不入网。
     ★ mutant（「有牙」证明）那几行**不许删**：删了元检查就退化成恒真装饰。 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

let pass = 0, fail = 0, skip = 0; const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function sk(label, extra) { skip++; console.log('  ○ SKIP ' + label + (extra ? '  ' + extra : '')); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms || 0));

const R = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
const S = fs.readFileSync(path.join(__dirname, '..', 'styles.css'), 'utf8');
const H = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const M = fs.readFileSync(path.join(__dirname, '..', 'main.js'), 'utf8');
const P = fs.readFileSync(path.join(__dirname, '..', 'preload.js'), 'utf8');
const PKG = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'package.json'), 'utf8'));
const NOTES = fs.readFileSync(path.join(__dirname, '..', 'docs', 'DEV-NOTES.md'), 'utf8');

// ★ 机器判据只看「声明」，不看「注释」——否定断言（!/…/）扫的必须是**剥注释后**的文本。
//   理由：规则体 / 函数体里的说明性注释（尤其「为什么不这么写」那种）会把否定断言随机激活 → 假失败。
const stripC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');                              // CSS 块注释
const stripJs = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, ''); // JS 行注释 + 块注释

// ================= A. 静态扫描 =================
console.log('===== A. 静态扫描 =====');
console.log('  --- A1. #1 图标（白名单 / rcedit / 窗口挂载链保持） ---');
ok(Array.isArray(PKG.build.files) && PKG.build.files.includes('build/icon.ico'),
  '#1 build.files 白名单含 build/icon.ico（asar 内无它 → existsSync 假 → 窗口图标静默回落）');
ok(!PKG.build.files.includes('build/**'), '#1 白名单用精确项 build/icon.ico 而非 build/**（不把 png 源/构建物带进包）');
ok(/win32'.*removeMenu|fs\.existsSync\(iconPath\) \? \{ icon: iconPath \}/.test(M) && M.includes("path.join(__dirname, 'build', 'icon.ico')"),
  '#1 main.js 窗口图标挂载链保持（存在即挂，不用改）');
ok(NOTES.includes('--set-icon'), '#1 DEV-NOTES 打包链 rcedit 命令补 --set-icon（exe 资源图标）');
const icoPath = path.join(__dirname, '..', 'build', 'icon.ico');
let icoMagic = '';
try { icoMagic = fs.readFileSync(icoPath).slice(0, 4).toString('hex'); } catch (_) {}
ok(icoMagic === '00000100', '#1 build/icon.ico 存在且为 ICO 魔数（00 00 01 00）', 'magic=' + icoMagic);

console.log('  --- A2. #2 AI 面板关闭钮 ---');
ok(H.includes('id="ai-collapse"') && H.includes('id="ai-cfg"'), '#2 #ai-collapse/#ai-cfg 结构在 HTML（× 退役、槽位让给 »）');
ok(/\.ai-pane \{[\s\S]{0,400}?position: relative;/.test(S) && /\.ai-pane \{[\s\S]{0,400}?flex: none;/.test(S),
  '#2 .ai-pane 改 flex 第三栏（position:relative 作分隔条锚 + flex:none；原 position:fixed 浮层退役）');
ok(/body\[data-ai-state='hidden'\] #ai-pane \{ display: none; \}/.test(S)
  && /body\[data-ai-state='rail'\] #ai-pane \{ width: var\(--rail\); \}/.test(S),
  '#2 三态载体 body[data-ai-state]（hidden→display:none / rail→48px；原浮层 visibility+transform 退役）');
ok(/function closeAiPane\(\) \{[\s\S]{0,400}?aiAbort/.test(R),
  '#2 closeAiPane 关面板时中止在途请求（浮层状态清干净：reqId/按钮态由 runAi finally 复位）');
// v3.1 #13 收紧：箭头体里新增 closeAiPlusMenu()（折叠时收起调用菜单），
// 故不再以 `))` 收尾。判据从「整句一字不差」改为「箭头体必以 setAiPaneState('rail') 收口」——
// 比原判据更强（原判据只认两种合法体，任何附加语句都误红）。
ok(/el\('ai-collapse'\)\.addEventListener\('click', \(\) => \{?[^}]{0,80}?setAiPaneState\('rail'\);\s*\}?\)/.test(R),
  '#2 #ai-collapse 绑定折叠成图标条（全隐藏入口改走顶栏 ✦ / Ctrl+Shift+A / 命令面板）');
// ★ v3.2 REQ #13（需求 #13）重基线：rail 主图标 ✦ 由「单向展开」改**真 toggle**（expanded ↔ rail）。
//   原判据只钉了 #ai-collapse 侧（→ rail），无法区分「✦ 是 toggle」还是「✦ 只会展开」——
//   本条把 ✦ 侧也钉成状态驱动（判据更强：任何写死方向的实现都过不了），并要求仍经 setAiPaneState
//   （不新开写入路径，折叠/展开的持久化语义与 v2.16 一致）。
ok(/setAiPaneState\(aiPaneStateOf\(\) === 'expanded' \? 'rail' : 'expanded'\)/.test(R),
  '#13 rail ✦ 改 expanded ↔ rail toggle（状态驱动，与 #ai-collapse 终态一致；不新开 persist 路径）');

console.log('  --- A3. #3 预览恢复 ---');
// v2.9 S3 修订：原窗口 {0,900} 因「滚动恢复改 rAF + 注释」变长而失真——改为
// 「起于 editorEl.value 赋值、止于 edit 分支的 } else {」，语义更强（证明补渲在 edit 分支内）。
ok(/editorEl\.value = currentRaw;[\s\S]*?if \(document\.body\.dataset\.preview === 'on'\) schedulePreviewRender\(0\);[\s\S]{0,120}?\} else \{/.test(R),
  '#3 renderCurrent 编辑分支：内容就绪后补一次预览渲染调度（且在 edit 分支内、else 之前）');
ok(/const erRatio = rdRatioOf\('edit:' \+ currentRel\);[\s\S]{0,400}?requestAnimationFrame\(\(\) => \{[\s\S]{0,220}?editorEl\.clientHeight <= 0/.test(R),
  '#3b(S3 复审) 编辑态滚动恢复移入 rAF + clientHeight>0 守卫（v3.37.0 起位置走 rdRatioOf 库内优先；rAF 守卫语义不变）');
ok(/rdRecord\('edit:', currentRel, ratio\)/.test(R) && !/persist\(\{ scroll: settings\.scroll \}\)/.test(R),
  '#3 编辑态滚动记忆（edit: 前缀键；v3.37.0 起落库内 .glean-reading，settings 全量 persist 写放大退役）');
ok(/document\.body\.dataset\.preview !== 'on'\) return;[\s\S]{0,200}const seq = \+\+previewSeq;/.test(R) === false
  || R.includes('if (seq !== previewSeq) return;'),
  '#3 renderPreview 保留 previewSeq 最新帧守卫（补渲覆盖启动空帧的前提）');

console.log('  --- A4. #5 折叠作用域（v2.16 M6 R4：折叠钮删除 → 机制整套退役）---');
// v2.16 M6 R4：侧栏内容折叠钮（用户拍板「没用」）已删 → 整套折叠机制（容器 / class / 持久化键 / 三条函数）退役。
//   原「折叠作用域 / 过渡走 Token / 持久化 / 文案」四条正向判据前提消失，改反向钉：机制 0 残留（含注释）。
{
  const GONE = ['btn-lib-path', 'lib-caret', 'lib-row', 'side-tools-folded', 'sidebarPanelFold', 'toggleSideFold', 'applySideFold', 'ensureSideToolsOpen'];
  ok(GONE.every((t) => H.indexOf(t) < 0 && R.indexOf(t) < 0 && S.indexOf(t) < 0),
    '#5 ★ M6 R4 折叠机制 ' + GONE.length + ' 标识符在 index.html/renderer.js/styles.css 全 0 命中（含注释）');
  ok(H.indexOf('id="side-tools"') >= 0 && !/body\.side-tools-folded/.test(S),
    '#5 ★ M6 R4 #side-tools 常显仍在、折叠态选择器已全删');
}

// M5-a ★：A5「#6 FAB hover 命中区」+ A6「#7 悬浮球移入波纹」整组随 v2.16 M5-a #fab 退役移除
//   （FAB_RING_R / fabRingCenter / fabPlaceItems / .fab-ball / .fab-* 已全部从 styles.css / renderer.js 清零）。
//   反向钉见 _check_v27.js「M5-a 反向钉：#fab 已退役」组 + _check_v216_rail.js 的 hasTeeth 版。
console.log('\n  --- A7. #8 列表条目卡片化（规范三） ---');
// V3.6 R1（2026-10-23 苹果系视觉改版）对账：padding 14 → 16px（面板加宽呼吸）、间距 8 → 10px；
// 选中态四重信号收敛两件（--fill-active 底 + accent 字 + 左指示条，border-color 回 --line）；
// hover 收敛中性底单通道（--fill-hover，accent 描边件删除）。抬升通道/烘焙 ::after 机制不动。
ok(/\.item \{[^}]*padding:\s*12px 16px;[^}]*border-radius:\s*10px;[^}]*background:\s*var\(--bg\);[^}]*border:\s*1px solid var\(--line\);/.test(S),
  '#8 .item 卡：padding 12px 16px / 圆角 10px / --bg 底 / 1px --line 描边（V3.6 R1）');
ok(/\.item \+ \.item \{ margin-top: 10px; \}/.test(S), '#8 条目间距 10px（V3.6 R1）');
ok(/\.item\.active \{[^}]*background:\s*var\(--fill-active\);[^}]*color:\s*var\(--accent\);[^}]*border-color:\s*var\(--line\);[^}]*box-shadow:\s*inset 3px 0 0 var\(--accent\);/.test(S),
  '#8 选中态 = 两件套（--fill-active 底 + accent 字 + 左指示条，描边件删除）（V3.6 R1）');
// v2.9 P4 块 C（§C1/§C2）：hover 抬升从「字面量 translateY(-2px)」改为「通道变量 --card-ty」
// （幅度也由 §C1 表定为 -2px → **-3px**，属设计变更，非实现走样）。故本条**钉语义 + 通道，不钉实现字面量**：
//   ① 抬升通道 --card-ty 有非零值（-2px / -3px 皆可，只要通道机制在位、幅度非零）；
//   ② hover 静态底色为中性 --fill-hover（V3.6 R1：accent 8% 混色退役）；③ 卡身 transform 是**单一出口**（两通道合成）。
// 口径：门禁脚本钉「语义」，不钉「实现形状」——否则下次改通道形式又会假失败一次。
{
  // ★ styles.css 里 `.item {` 有两处：775 行（v2.8 卡片骨架）/ 2018 行（v2.9 P4 通道改造）。
  //   必须切到 P4「块 C」作用域内取，否则拿到旧骨架规则（无通道出口）→ 假失败。
  const cStart = S.indexOf('B2 列表悬停浮起');
  const cEnd = S.indexOf('B3 打开文档标题');
  const SC = (cStart >= 0 && cEnd > cStart) ? S.slice(cStart, cEnd) : S;
  const itemBase = (SC.match(/(?:^|\n)[ \t]*\.item\s*\{([^}]*)\}/) || [])[1] || '';
  const itemHover = (SC.match(/(?:^|\n)[ \t]*\.item:hover\s*\{([^}]*)\}/) || [])[1] || '';
  const ty = (itemHover.match(/--card-ty:\s*(-?[\d.]+)px/) || [])[1];
  ok(/transform:\s*translateY\(var\(--card-ty,\s*0\)\)\s*scale\(var\(--card-sc,\s*1\)\)/.test(itemBase)
    && !!ty && parseFloat(ty) !== 0
    && /background:\s*var\(--fill-hover\)/.test(itemHover)
    && !/border-color:\s*var\(--accent\)/.test(itemHover),
    '#8 hover 语义锚（V3.6 R1 对账）：抬升走通道 --card-ty=' + (ty ? ty + 'px' : '(缺)')
    + ' + 中性 --fill-hover 底 + 无 accent 描边（卡身 transform 单一出口在位）');
}
ok(/\.item::after \{[^}]*box-shadow:\s*0 4px 12px var\(--shadow\);[^}]*opacity:\s*0;[^}]*transition:\s*opacity var\(--motion-normal\) var\(--ease-out\);/.test(S)
  && /\.item:hover::after \{ opacity: 1; \}/.test(S),
  '#8 hover 阴影走烘焙 ::after（阴影只 var(--shadow)，动画只动 opacity）');
ok(!/\.item::before\s*\{/.test(S) && !/\.item:hover::before\s*\{/.test(S) && !/\.is-scrolling \.item::before\s*\{/.test(S),
  '#8 v2.5 R9 光带（.item::before 及 .is-scrolling 对其的抑制）已删除（注释可留，选择器必须消失）');
ok(/\.diary-item \{[^}]*border-radius:\s*10px;[^}]*background:\s*var\(--bg\);[^}]*border:\s*1px solid var\(--line\);/.test(S)
  && /\.diary-item \+ \.diary-item \{ margin-top: 8px; \}/.test(S)
  && /\.diary-item:hover \{ background:\s*color-mix\(in srgb, var\(--accent\) 8%, var\(--bg\)\); border-color:\s*var\(--accent\); \}/.test(S),
  '#8 日记条目同步卡片骨架（列表改 / 目录树不改 / .diary-item 同步）');
ok(!/body\[data-theme='[a-z]+'\]\s+\.item\b/.test(S) && !/\.item[^{]*\{[^}]*rgba\(255/.test(S),
  '#8 深色主题不给 .item 写例外 / 不加白 glow（层次靠两阶底色差 + 描边，阴影只 var(--shadow)）');
ok(/\.node:hover \{ background: var\(--accent-soft\); \}/.test(S), '#8 目录树 .node 保持行样式（不改卡片）');

console.log('\n  --- A8. #4 待办独立视图（规范五） ---');
// v2.9 P2 修订：#btn-view-todo 已按 UI 规范 E1 从 .view-toggle 第四档迁出。
//   ★ v2.19 B1：入口升为 rail「待办事项」直选标签（#type-dock 四行中间面板已整族退役）。
// 断言强度保持：入口必须**存在且唯一**（不在旧位置、在新位置）+ 容器 #todo-pane 不变。
ok(!H.includes('id="btn-view-todo"') && H.includes('id="todo-pane"'),
  '#4/#v2.9 P2 待办入口已迁出 .view-toggle（旧 #btn-view-todo 删除）+ #todo-pane 容器保持');
ok(/\{ id: 'todo', glyph:/.test(R) && /\{ id: 'diary', glyph:/.test(R)
  && /enterTypeView\(settings\.sideTab\)/.test(R) && /\['list', 'diary', 'note', 'meeting', 'todo', 'outline', 'cardwall', 'rel', 'writing', 'studio'\]/.test(R),
  '#4/#v2.19 B1 入口改由 rail 四类直选标签承担（RAIL_TABS 含 todo/diary + applySideTab → enterTypeView），view 值扩为**十**值含 todo / 批 6a 的 outline·cardwall / 批 6b 的 rel / 批 6c 的 writing / v3.1 #12 的 studio');
ok(/else if \(v === 'todo'\) renderTodo\(\)/.test(R) && /if \(view === 'todo'\) renderTodo\(silent\)/.test(R)
  && /view = \['list', 'diary', 'note', 'meeting', 'todo', 'outline', 'cardwall', 'rel', 'writing', 'studio'\]\.includes\(settings\.sidebarView\)/.test(R),
  '#4 视图状态机接入 setView / refresh / init 恢复（阅读区不接管，currentRel 不动；批 6a 七值 → 批 6b 八值加 rel → 批 6c 九值加 writing → v3.1 #12 十值加 studio）');
ok(/if \(view === 'todo' && todoPaneEl[\s\S]{0,140}?setView\('list'\);/.test(R), '#4 全局 Esc → 回列表视图（固定去向）');
ok(/if \(hadPanel\) return;[\s\S]{0,400}?if \(view === 'todo' && todoPaneEl/.test(R),
  '#4b(S1 复审) 待办 Esc 分支排在「先关浮层」之后（有浮层先关浮层，不抢视图切换）');
// ★ v3.3 批二（#15 B1-2）重基线：勾选回写从「md 行号 + 三道写闸」改成「SQLite 按 id + 乐观回滚」。
//   原断言的三件（dirty 协调 / LINE_MOVED 重扫 / 行号漂移补偿）随 md 回写整体退役 —— 不是少了校验，
//   而是换成贴新实现的三件：① 数据源单一（tasksList，带 scope/anchor）② 勾选按 id 走 tasksToggle
//   ③ 失败必须把视觉回滚（乐观更新的另一半，缺了就是「看着勾上了其实没存」）。
ok(/const args = \{ libraryId: TASK_GLOBAL_LIB, scope: taskScopeValue\(\), anchor: taskAnchorValue\(\) \}/.test(R)
  && /window\.api\.tasksList\(args\)/.test(R)
  && /window\.api\.tasksToggle\(\{ libraryId: TASK_GLOBAL_LIB, id: id, done: nextDone \}\)/.test(R)
  && /setTodoItemVisual\(el, !nextDone\); \/\/ 失败回滚/.test(R),
  '#4 勾选回写：tasksList 取数（scope+anchor）+ 按 id tasksToggle + 失败回滚视觉（三件齐）');
ok(M.includes('const TODO_LINE_RE = /^\\s*[-*]\\s+\\[( |x|X)\\]\\s+/;') && /const TODO_MAX_ITEMS = 2000;/.test(M)
  && /const lo = Math\.max\(0, target0 - 5\);/.test(M) && /const hi = Math\.min\(lines\.length - 1, target0 \+ 5\);/.test(M)
  && /error: 'LINE_MOVED'/.test(M),
  '#4 main.js 闸一：±5 行窗口唯一命中，零/多命中 → LINE_MOVED（不做子串/模糊匹配）');
ok(/const mtimeChanged = !!a\.mtime && a\.mtime !== mtimeBefore;/.test(M)
  && M.includes("lines[idx] = lines[idx].replace(/\\[( |x|X)\\]/, wantDone ? '[x]' : '[ ]');"),
  '#4 main.js 闸二 mtime 留痕 + 只改 checkbox 一处字节（不改文字不删行）');
ok(/todoScan: \(args\) => ipcRenderer\.invoke\('todo:scan', args\)/.test(P) && /todoToggle: \(args\) => ipcRenderer\.invoke\('todo:toggle', args\)/.test(P),
  '#4 preload 暴露 todoScan / todoToggle 白名单');
ok(/\.todo-item \{[^}]*border-radius:\s*10px;[^}]*background:\s*var\(--bg\);[^}]*border:\s*1px solid var\(--line\);/.test(S),
  '#4 待办条目复用规范三卡片骨架（10px / --bg / --line）');
ok(/\.todo-box \{[^}]*width:\s*18px;[^}]*height:\s*18px;/.test(S)
  && /\.todo-item\.done \.todo-box \{ background:\s*var\(--accent\); border-color:\s*var\(--accent\); color:\s*var\(--on-accent\); \}/.test(S),
  '#4 勾选框自绘 18×18；已选 --accent 实底 + --on-accent 对勾');
ok(/\.list-enter \.todo-item \{ animation: list-in var\(--motion-normal\) var\(--ease-out\) both;/.test(S),
  '#4 待办条目复用交错入场（同 keyframes / Token）');
ok(/\.todo-bar \{[^}]*position:\s*sticky;/.test(S) && /\.todo-count \{[^}]*font-variant-numeric:\s*tabular-nums;/.test(S),
  '#4 sticky 筛选行 + 计数（tabular-nums）');
ok(!/body\[data-theme='[a-z]+'\]\s+\.todo-/.test(S), '#4 18 套主题零硬编码（无按主题点名的 todo 例外）');
ok(/<div id="todo-pane" class="pane hidden">/.test(H) && !/body\.side-tools-folded \.pane \{/.test(S),
  '#4 第四档视图与树/列表同规则常驻（折叠不触碰 .pane，切待办后列表行为一致）');

// ================= A-META. 注释毒化元检查（否定断言必须先剥注释） =================
//   机制：扫描**本脚本自身**的否定断言（`!/pat/.test(` 形态），把 pattern 拿去撞 styles.css / renderer.js
//     的注释文本；撞上却未对「剥注释后」的文本求值 = 未收口，要求 0。
//   why：注释毒化会被下一次设计变更「随机」激活，且越像正确的注释（解释「为什么不这么写」）越易触发。
console.log('\n===== A-META. 注释毒化元检查 =====');
console.log('  扫描面：本脚本自身（_check_v28.js）× 源注释（styles.css ∪ renderer.js）；'
  + '判定形态 = !/pat/ + .test( 的否定断言（注释行与自身措辞不计）；收口 = 操作数先过 stripC()/stripJs()');
{
  const SELF = fs.readFileSync(path.join(__dirname, '_check_v28.js'), 'utf8');
  const commentText = [
    ...(S.match(/\/\*[\s\S]*?\*\//g) || []),
    ...(R.match(/(?:\/\/[^\n]*|\/\*[\s\S]*?\*\/)/g) || []),
  ].join('\n');
  // ★ 只认真正的断言形态 `!/pat/.test(`——前瞻排除注释里写到的 `!/…/` 字样（自省扫描器不得被自身措辞污染）。
  const reNeg = /!\/((?:[^\/\\\n]|\\.)+)\/[gimsuy]*(?=\.test\()/g;
  const scanNeg = (src) => {
    const srcLines = src.split('\n');
    // 收口识别认两种形态：① 同语句直接 stripC/stripJs；② 先 `const y = stripC(x)…` 再对 y 求值。
    const strippedVars = new Set((src.match(/(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=[^\n;]*strip(?:C|Js)\(/g) || [])
      .map((t) => t.replace(/.*?(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=.*/, '$1')));
    const rows = [];
    let mm;
    reNeg.lastIndex = 0;
    while ((mm = reNeg.exec(src)) !== null) {
      const pat = mm[1];
      const ln = src.slice(0, mm.index).split('\n').length - 1;
      const lineTrim = srcLines[ln].trim();
      // ★ 排除「自身措辞」的两道闸：① 注释行不算断言；② 真断言必在**代码位**——`!` 前一字是
      //   ( & | , = ; : ? > { 之一；prose 里写成「`!…`」的（前面是反引号/全角括号）自然被排除。
      //   ⚠ 不要用「数 /* 与 */ 是否配平」的偷懒法——glob 串里的 '/**' 含 '/*'，计数必然失准（已踩）。
      if (lineTrim.startsWith('//') || lineTrim.startsWith('*') || lineTrim.startsWith('/*')) continue;
      const prevCh = src.slice(0, mm.index).trimEnd().slice(-1);
      // ★ 第⑤坑：门控谓词写成正向形态（`/[…]/.test(x)`）——**不写** `!` + 正则字面量 + `.test(`，
      //   否则本行会被自己扫成一条「未收口」的否定断言（门控谓词 ≠ 对源文本的断言）。
      const codePos = /[(&|,=;:?>{]/.test(prevCh);
      if (!codePos) continue;
      let stmt = '';
      for (let k = ln; k < srcLines.length && k <= ln + 4; k++) {
        stmt += srcLines[k] + '\n';
        if (/\)\s*;\s*$/.test(srcLines[k])) break;
      }
      if (stmt.includes('reNeg')) continue; // 元检查自己的扫描正则不算
      let inComment = false;
      try { inComment = new RegExp(pat).test(commentText); } catch (e) { inComment = false; }
      const guarded = stmt.includes('stripC(') || stmt.includes('stripJs(')
        || [...strippedVars].some((v) => new RegExp('\\.test\\(\\s*' + v + '\\b').test(stmt));
      rows.push({ pat, inComment, guarded });
    }
    const prone = rows.filter((r) => r.inComment);
    return { total: rows.length, prone, unsafe: prone.filter((r) => !r.guarded) };
  };
  const self = scanNeg(SELF);
  ok(self.unsafe.length === 0,
    '★ A-META 否定断言收口：凡 pattern 能命中源注释的断言，必须对「剥注释后」的文本求值',
    '扫到否定断言 ' + self.total + ' 条 / 模式命中注释 ' + self.prone.length + ' 条 / 未收口 ' + self.unsafe.length
    + (self.unsafe.length ? ' → ' + self.unsafe.map((u) => '!/' + u.pat + '/').join(' , ') : ''));
  if (self.prone.length) {
    console.log('      · 毒化嫌疑（措辞一改即激活，已由 stripC/stripJs 兜住）：'
      + self.prone.map((r) => '!/' + r.pat + '/').join(' , '));
  }
  // ★★★ 以下 mutant 是元检查的「有牙」证明——**不许删**：删了它，元检查就退化成恒真装饰。 ★★★
  //   构造一条**合成的**未收口毒化断言（用真实会命中注释的 pattern documentElement），跑同一扫描器，
  //   必须报出「未收口」。用合成断言而非本文件某条真实断言，是为了让它**抗重构**（真实断言改了就跟着失效）。
  //   ⚠ needle / replacement 用字符串拼接，避免它们自己以 `!/…/.test(` 形态被扫进来、污染计数。
  const SYN = 'ok(!/' + 'documentElement' + '/.test(cssFn), "synthetic unguarded negation");';
  const synUnsafe = scanNeg(SYN).unsafe;
  ok(synUnsafe.some((u) => u.pat === 'documentElement'),
    '负向对照·A-META 元检查有牙（合成一条未收口的毒化断言 → 必须报「未收口」，否则元检查是空壳）',
    '合成源未收口 ' + synUnsafe.length + (synUnsafe.length ? ' → ' + synUnsafe.map((u) => '!/' + u.pat + '/').join(' , ') : ''));
}

// ================= B. #1 产物链核验 =================
console.log('\n===== B. #1 产物链核验（zip → app.asar → build/icon.ico） =====');
const asar = require('@electron/asar');
const crypto = require('crypto');
const arg = process.argv[2] || '';
let asarFile = null, artifactDesc = '';
// v2.8 O1 复审修：原来拆成「空体 zip if」+「attached else if 探 asar」+「重复 zip if」三段，
// 导致显式传 zip 时空体 if 吃掉分支、asar 兜底探测永不执行（死分支）。合并为单一优先级链：
// 显式 .asar > 显式 .zip（解出 app.asar） > build-tmp/app-2.8.0.asar 兜底。
if (arg && arg.endsWith('.asar') && fs.existsSync(arg)) {
  asarFile = arg; artifactDesc = arg;
} else if (arg && arg.endsWith('.zip') && fs.existsSync(arg)) {
  // 从 zip 提取 app.asar 到临时目录（Node 无内置 zip → 借打包链同款 python zipfile）
  const { execSync } = require('child_process');
  const dst = path.join(__dirname, '..', 'build-tmp', 'verify280');
  fs.mkdirSync(dst, { recursive: true });
  execSync(`python -c "import zipfile,os,sys;z=zipfile.ZipFile(sys.argv[1]);n=[x for x in z.namelist() if x.endswith('resources/app.asar')][0];open(os.path.join(sys.argv[2],'app.asar'),'wb').write(z.read(n))" "${arg}" "${dst}"`, { stdio: 'inherit' });
  asarFile = path.join(dst, 'app.asar'); artifactDesc = arg + ' → app.asar';
} else if (fs.existsSync(path.join(__dirname, '..', 'build-tmp', 'app-2.8.0.asar'))) {
  asarFile = path.join(__dirname, '..', 'build-tmp', 'app-2.8.0.asar'); artifactDesc = asarFile;
}
if (asarFile) {
  const list = asar.listPackage(asarFile).map((p) => p.replace(/\\/g, '/'));
  ok(list.includes('/build/icon.ico'), '#1 产物 asar 内存在 build/icon.ico', artifactDesc);
  if (list.includes('/build/icon.ico')) {
    const buf = asar.extractFile(asarFile, 'build/icon.ico');
    ok(buf.slice(0, 4).toString('hex') === '00000100' && buf.length > 0, '#1 包内 icon.ico 为合法 ICO', 'bytes=' + buf.length);
    const srcMd5 = crypto.createHash('md5').update(fs.readFileSync(icoPath)).digest('hex');
    const pkgMd5 = crypto.createHash('md5').update(buf).digest('hex');
    ok(srcMd5 === pkgMd5, '#1 包内 icon.ico 与源文件 md5 一致（字节级同一图标）', srcMd5);
  }
} else {
  sk('#1 产物核验：尚无 v2.8.0 产物', '出包后跑 node _check_v28.js dist/Glean-便携版-2.8.0.zip');
}
// 诊断信息（非断言）：v2.7.0 既有 asar 应无图标——证明回归根因
const oldAsar = path.join(__dirname, '..', 'build-tmp', 'app-2.7.0.asar');
if (fs.existsSync(oldAsar)) {
  const has = asar.listPackage(oldAsar).map((p) => p.replace(/\\/g, '/')).includes('/build/icon.ico');
  console.log('  ℹ 诊断：v2.7.0 asar 含 build/icon.ico = ' + has + '（期望 false，即回归现场）');
}

// ================= C. 行为级（vm + DOM stub，沿用 _probe_v23.js 手法） =================
console.log('\n===== C. 行为级探针 =====');
function makeStyle() {
  return { props: {},
    setProperty(k, v) { this.props[k] = v; },
    getPropertyValue(k) { return this.props[k] || ''; },
    removeProperty(k) { delete this.props[k]; } };
}
const listeners = new Map();
function addListener(el, ev, fn) {
  if (!listeners.has(el)) listeners.set(el, new Map());
  const mm = listeners.get(el);
  if (!mm.has(ev)) mm.set(ev, []);
  mm.get(ev).push(fn);
}
function fire(el, ev, evt) {
  const mm = listeners.get(el);
  if (!mm || !mm.has(ev)) return;
  evt = evt || {};
  evt.stopPropagation = evt.stopPropagation || (() => { evt.__stopped = true; });
  evt.preventDefault = evt.preventDefault || (() => {});
  evt.target = evt.target || el;
  for (const fn of mm.get(ev)) fn(evt);
}
function makeEl(tag) {
  tag = tag || 'div';
  const el = {
    tagName: String(tag).toUpperCase(),
    children: [], dataset: {}, style: makeStyle(),
    contains(node) { if (node === el) return true; return (el.children || []).some((c) => c.contains && c.contains(node)); },
    get className() { return [...this.classList._s].join(' '); },
    set className(v) { this.classList._s = new Set(String(v).split(/\s+/).filter(Boolean)); },
    classList: {
      _s: new Set(),
      add(...cs) { cs.forEach((c) => this._s.add(c)); },
      remove(c) { this._s.delete(c); },
      toggle(c, f) { if (f === undefined) { this._s.has(c) ? this._s.delete(c) : this._s.add(c); } else if (f) this._s.add(c); else this._s.delete(c); },
      contains(c) { return this._s.has(c); },
    },
    _text: '', _html: '',
    // v2.8 #4：#todo-pane 每次重绘靠 `innerHTML = ''` 清空；stub 必须真清子节点，
    // 否则重绘会不断累加旧条目（探针实测会虚增焦点集合）。赋值非空串不解析 HTML（保持裸属性语义）。
    get innerHTML() { return el._html; },
    set innerHTML(v) { el._html = String(v); el.children.length = 0; },
    appendChild(c) {
      el.__removeChild = el.__removeChild || ((x) => { const i = el.children.indexOf(x); if (i >= 0) el.children.splice(i, 1); });
      el.children.push(c); c.parentNode = el; return c;
    },
    insertBefore(c) { el.children.push(c); c.parentNode = el; return c; },
    remove() { if (el.parentNode && el.parentNode.__removeChild) el.parentNode.__removeChild(el); },
    querySelectorAll(sel) {
      if (sel.startsWith('#')) {
        const want = sel.slice(1); const out = [];
        (function walk(n) { for (const c of n.children || []) { if (c.id === want) out.push(c); walk(c); } })(el);
        return out;
      }
      if (sel.startsWith('.')) {
        const need = sel.slice(1).split('.'); const out = [];
        (function walk(n) { for (const c of n.children || []) { if (c.classList && need.every((k) => c.classList.contains(k))) out.push(c); walk(c); } })(el);
        return out;
      }
      if (/^[a-z][a-z0-9]*$/i.test(sel)) {
        const want = sel.toUpperCase(); const out = [];
        (function walk(n) { for (const c of n.children || []) { if (c.tagName === want) out.push(c); walk(c); } })(el);
        return out;
      }
      const am = sel.match(/^\[data-([a-z-]+)="([^"]*)"\]$/i);
      if (am) {
        const key = am[1].replace(/-([a-z])/g, (_, c) => c.toUpperCase());
        const out = [];
        (function walk(n) { for (const c of n.children || []) { if (c.dataset && String(c.dataset[key]) === am[2]) out.push(c); walk(c); } })(el);
        return out;
      }
      return [];
    },
    querySelector(sel) { return el.querySelectorAll(sel)[0] || null; },
    addEventListener(ev, fn) { addListener(el, ev, fn); },
    removeEventListener() {},
    focus() { el.__focused = true; },
    select() {},
    click() { fire(el, 'click', {}); },
    getBoundingClientRect() { return { left: 0, top: 0, bottom: 0, right: 0, width: 0, height: 0 }; },
    scrollIntoView() {},
    _attrs: {},
    setAttribute(k, v) { el._attrs[k] = String(v); },
    getAttribute(k) { return Object.prototype.hasOwnProperty.call(el._attrs, k) ? el._attrs[k] : null; },
    removeAttribute(k) { delete el._attrs[k]; },
    // v2.8 #4：待办条目/组头判定依赖 closest（.todo-check / .todo-open / .todo-item / .todo-group-head）
    closest(sel) {
      let n = el;
      while (n) {
        if (typeof sel === 'string' && sel[0] === '.' && n.classList && n.classList.contains(sel.slice(1))) return n;
        if (typeof sel === 'string' && sel[0] === '#' && n.id === sel.slice(1)) return n;
        n = n.parentNode;
      }
      return null;
    },
    disabled: false, value: '', checked: false, open: false, title: '', tabIndex: 0,
    scrollTop: 0, scrollHeight: 0, clientHeight: 0, clientWidth: 0,
  };
  return el;
}
const ids = {};
function elById(id) { if (!ids[id]) { ids[id] = makeEl('div'); ids[id].id = id; } return ids[id]; }

// window.api stub
const apiCalls = [];
const apiStub = {};
const API_METHODS = ['getSettings', 'setSettings', 'listLibraries', 'addLibrary', 'removeLibrary',
  'setActiveLibrary', 'renameLibrary', 'listTree', 'listExcerpts', 'searchFulltext', 'listTemplates',
  'createFromTemplate', 'readFile', 'previewFile', 'writeFile', 'createEntry', 'renameEntry',
  'deleteEntry', 'moveEntry', 'exportHtml', 'exportPdf', 'onExcerptsChanged', 'onAppNotice',
  'setTitleBarOverlay', 'toggleFullscreen', 'onFullscreenChanged', 'getSyncConfig', 'setSyncConfig',
  'syncNow', 'getSyncStatus', 'aiGetConfig', 'aiSetConfig', 'aiTest', 'aiChat', 'aiAbort', 'onAiStream',
  'diaryEnsure', 'onOpenRel', 'todoScan', 'todoToggle',
  // v3.0 批 4（REQ-2012/2013）：Office 只读导入三桥 + 拖放取路径（渲染层初始化会读，缺名即假绿）
  'officeImport', 'officeConvert', 'officeOpenExternal',
  // v3.0 批 5（REQ-2102~2106）：导出 + 剪藏读剪贴板
  'officeExport', 'officeClipboardHtml',
  // v3.3 REQ #2：office:preview 只读预览桥（三处闭集逐字同步：_check_v28 / _check_v29 / _probe_v29_view）
  'officePreview',
  // v3.0 批 6a（REQ-2202/2203）：设定卡清单（只读）+ 升格并入（写）
  'novelCards', 'novelCardMove',
  // v3.0 批 6a（REQ-2209）：大纲落成（写）
  'novelOutlineBuild',
  // v3.0 批 9b-1（REQ-2506/2510）：素材产出目录三桥（渲染层会读，缺名即初始化 TypeError）
  'storyboardOutputs', 'storyboardEnsureDir', 'storyboardOpenOutput',
  // v3.0 批 10（REQ-3001/3002）：场景导出 / 导入两桥（渲染层场景面板会读，缺名即初始化 TypeError）
  'sceneExport', 'sceneImport',
  // v3.3 批二（V3.2 遗留 #15 / B1-1）：任务工作台数据层五桥（三处闭集逐字同步，见 _check_v33_b1 E 段）
  'tasksList', 'tasksSave', 'tasksRemove', 'tasksToggle', 'tasksStats'];
for (const nm of API_METHODS) apiStub[nm] = (...args) => { apiCalls.push({ name: nm, args }); return Promise.resolve({ ok: true, data: {} }); };
const DEFAULT_SETTINGS = {
  theme: 'paper', fontSize: 16, lineHeight: 2, mode: 'read', sidebarView: 'tree', syntaxHelp: true,
  scroll: {}, previewOn: false, reducedMotion: false, syncDialogTab: 'account',
  readingBg: { path: null, enabled: false, opacity: 12, blur: 0 },
  panelSections: { theme: true, font: true, reader: true, bg: true },
};
// #3 场景：双栏态（edit + previewOn）重启；编辑器滚动记忆 0.5
// ★ v3.1 重基线（REQ #7）：'edit' 档 = WYSIWYG（contenteditable 渲染态编辑，无 CM 双栏）；
//   本场景测的「可写 + CM 源码 + 同步预览双栏」载体整体迁到 markdown 档 —— 场景随语义搬家，断言不变。
const SETTINGS_OVERRIDE = { mode: 'markdown', previewOn: true, scroll: { 'edit:lib-1:a.md': 0.5 } };
apiStub.getSettings = () => Promise.resolve(Object.assign({}, DEFAULT_SETTINGS, SETTINGS_OVERRIDE));
apiStub.setSettings = (patch) => { apiCalls.push({ name: 'setSettings', args: [patch] }); return Promise.resolve(patch); };
apiStub.listLibraries = () => Promise.resolve({ libraries: [{ id: 'lib-1', name: '库一', path: 'D:/a', exists: true }], activeId: 'lib-1' });
apiStub.listTree = () => Promise.resolve({ tree: [], flat: [], library: { id: 'lib-1', name: '库一', path: 'D:/a', exists: true } });
apiStub.listExcerpts = () => Promise.resolve({ items: [{ file: 'a.md', name: 'a.md', title: '文档A', type: '甲', date: '2026-09-20' }] });
apiStub.listTemplates = () => Promise.resolve([]);
apiStub.onExcerptsChanged = () => {};
apiStub.onAppNotice = () => {};
const RAW = '# 标题\n\n正文段落';
const HTML = '<h1>标题</h1><p class="doc-body">正文段落</p>';
apiStub.readFile = () => Promise.resolve({ ok: true, raw: RAW, html: HTML });
const previewCalls = [];
apiStub.previewFile = (content) => { previewCalls.push(content); return Promise.resolve({ ok: true, html: content ? HTML : '' }); };
let aiAbortCalls = [];
apiStub.aiAbort = (id) => { aiAbortCalls.push(id); return Promise.resolve({ ok: true }); };

// v3.3 批二（V3.2 遗留 #15 / B1-2）重基线：待办视图 → 任务工作台。
//   行为级 stub 从 todoScan / todoToggle 改 tasksList / tasksToggle（数据源换成 tasks 表）。
//   ★ 不删断言：原「计数 / 分桶 / 筛选 / 折叠 / roving / 键盘勾选 / Esc」全部保留，另**加强**三处：
//     ① tasksList 的入参（scope / anchor / state）真被检查（切档必须重取，不许拿旧数据糊弄）；
//     ② 勾选失败必须回滚视觉（乐观更新的另一半）；
//     ③ 新能力：新建 / 就地改标题 / 删除二次确认。
const TASKS = [
  { id: 11, title: '写周报', state: 'open', dueDate: '2026-10-21', dueTime: '09:30', priority: 2, tags: ['工作'] },
  { id: 12, title: '归档会议纪要', state: 'done', dueDate: '2026-10-21', dueTime: '', priority: 1, tags: [] },
  { id: 13, title: '买牛奶', state: 'open', dueDate: '2026-10-22', dueTime: '', priority: 0, tags: [] },
];
const taskListCalls = [];
const taskToggleCalls = [];
const taskSaveCalls = [];
const taskRemoveCalls = [];
let taskToggleFail = false;
apiStub.tasksList = (args) => {
  const a = args || {};
  taskListCalls.push(a);
  const items = TASKS
    .filter((t) => !a.state || (a.state === 'open' ? t.state !== 'done' : t.state === 'done'))
    .map((t) => Object.assign({}, t));
  const openN = TASKS.filter((t) => t.state !== 'done').length;
  return Promise.resolve({ ok: true, code: 0, data: { items, counts: { open: openN, done: TASKS.length - openN } } });
};
apiStub.tasksToggle = (args) => {
  taskToggleCalls.push(args);
  if (taskToggleFail) return Promise.resolve({ ok: false, code: 599, message: '模拟失败' });
  const t = TASKS.find((x) => x.id === (args && args.id));
  if (t) t.state = args.done ? 'done' : 'open';
  return Promise.resolve({ ok: true, code: 0, data: { id: args && args.id, state: t ? t.state : 'open', doneAtMs: args && args.done ? 123 : null } });
};
apiStub.tasksSave = (args) => {
  taskSaveCalls.push(args);
  return Promise.resolve({ ok: true, code: 0, data: { id: (args && args.id) || 99 } });
};
apiStub.tasksRemove = (args) => {
  taskRemoveCalls.push(args);
  return Promise.resolve({ ok: true, code: 0, data: { removed: 1 } });
};

const sandbox = {
  console, setTimeout, clearTimeout, setInterval, clearInterval,
  requestAnimationFrame: (fn) => setTimeout(fn, 0),
  process,
  navigator: { clipboard: { writeText: async () => {} } },
  FileReader: class { readAsDataURL() {} },
  getComputedStyle: () => ({ getPropertyValue: () => '' }),
  document: {
    documentElement: makeEl('html'),
    getElementById: elById,
    createElement: (t) => makeEl(t),
    createTextNode: (t) => ({ text: t }),
    addEventListener(ev, fn) { addListener('document', ev, fn); },
    removeEventListener() {},
    body: makeEl('body'),
    activeElement: null,
    startViewTransition(cb) { cb(); return { skipTransition() {} }; },
  },
  window: {
    addEventListener(ev, fn) { addListener('window', ev, fn); },
    removeEventListener() {},
    innerWidth: 1400, innerHeight: 900,
    matchMedia: () => ({ matches: false, addEventListener() {}, removeEventListener() {}, addListener() {}, removeListener() {} }),
    api: apiStub,
    AnimationEvent: function AnimationEvent() {},
  },
  localStorage: { _s: {}, getItem(k) { return this._s[k] || null; }, setItem(k, v) { this._s[k] = String(v); }, removeItem(k) { delete this._s[k]; } },
};
sandbox.window.document = sandbox.document;
// v3.1：renderer.js 现引用全局 WYSIWYG（wysiwyg.js 提供，script 顺序保证先于 renderer 加载）。
//   vm 沙箱只加载 renderer.js 单文件 → 必须补同形 stub，否则 renderCurrent 当场 ReferenceError。
//   ★ 裸标识符解析落在 context global（=sandbox 本体）而非 sandbox.window → 两处都挂。
//   stub 用「不可用」形态（toMarkdown 返回 null = 降级路径），不影响本门禁关注的启动/双栏逻辑。
const WYSIWYG_STUB = { available: () => false, enter() {}, exit() {}, toMarkdown: () => null };
sandbox.WYSIWYG = WYSIWYG_STUB;
sandbox.window.WYSIWYG = WYSIWYG_STUB;
sandbox.globalThis = sandbox;
vm.createContext(sandbox);

elById('reader').clientWidth = 900; // 预览可用（≥720）
['modal-mask', 'toc-panel', 'insert-panel', 'ctx-menu', 'cal-panel', 'shortcut-panel']
  .forEach((id) => elById(id).classList.add('hidden'));
// DOM 血缘补线（stub 的 getElementById 各元素无父子关系，真实 HTML 里是嵌套的）：
elById('ai-pane').appendChild(elById('ai-head'));
elById('ai-head').appendChild(elById('ai-collapse')); // v2.16 M5-b1：× 退役 → 折叠成图标条钮 »（在 #ai-head 内）
elById('ai-head').appendChild(elById('ai-cfg'));

const code = fs.readFileSync(path.join(__dirname, '..', 'renderer.js'), 'utf8');
try {
  vm.runInContext(code, sandbox, { filename: 'renderer.js' });
  ok(true, 'renderer.js 在 vm 环境完整加载');
} catch (e) {
  ok(false, 'renderer.js 加载失败: ' + e.message);
  console.log('    stack: ' + String(e.stack || '').split('\n').slice(0, 6).join('\n    '));
  printSummary();
  process.exit(1);
}
const F = (name) => sandbox[name];

(async () => {
  await sleep(250); // init 跑完 + 启动期 applyPreview 的 100ms 空帧渲染落地

  // ---------- #3 双栏预览恢复 ----------
  console.log('\n--- C1. #3 编辑+预览双栏重启恢复 ---');
  ok(sandbox.document.body.dataset.preview === 'on', '#3 双栏态成立（data-preview=on）');
  ok(previewCalls.length >= 1 && previewCalls[0] === '', '#3 复现启动空帧：首帧 renderPreview 读到空编辑器',
    'first="' + previewCalls[0] + '"');
  ok(elById('preview-pane').classList.contains('hidden') === false, '#3 预览窗格可见');
  // 编辑器滚动记忆注入（renderCurrent 恢复用）
  const editorS = elById('editor');
  editorS.scrollHeight = 2000; editorS.clientHeight = 1000;
  previewCalls.length = 0; // 清空基线，只看 openFile 之后的渲染
  await F('openFile')('a.md');
  await sleep(60); // schedulePreviewRender(0) + previewFile 异步
  ok(previewCalls.length >= 1 && previewCalls[previewCalls.length - 1] === RAW,
    '#3 修法生效：文档载入后补渲，renderPreview 拿到全文（非空帧）',
    'last=' + JSON.stringify((previewCalls[previewCalls.length - 1] || '').slice(0, 12)));
  ok(elById('preview-pane').innerHTML.includes('<h1>'), '#3 预览区非空白（innerHTML 含渲染结果）');
  ok(editorS.scrollTop === 500, '#3 编辑器滚动位置按记忆恢复（0.5 × maxScroll=1000 → 500）',
    'scrollTop=' + editorS.scrollTop);

  // ---------- #2 AI 一等栏三态（M5-b1：expanded / rail / hidden） ----------
  console.log('\n--- C2. #2 AI 一等栏三态（真源 + DOM 载体 + .open 镜像） ---');
  const aiState = () => sandbox.document.body.getAttribute('data-ai-state');
  ok(aiState() === 'expanded', '#2 启动即镜像态 expanded（body[data-ai-state]）', 'state=' + aiState());
  ok(elById('ai-pane').classList.contains('open') === true && elById('ai-pane').getAttribute('aria-hidden') === 'false',
    '#2 expanded 态 #ai-pane 携 .open 镜像 + aria-hidden=false');
  ok(elById('ai-pane').contains(elById('ai-collapse')) === true, '#2 折叠钮 #ai-collapse 在面板子树内（结构性可见前提）');
  ok(elById('ai-collapse').disabled === false, '#2 折叠钮未禁用');
  // 点 » → rail（图标条）：真源=rail、仍算「已开」（.open 镜像保持，只有 hidden 才摘）
  elById('ai-collapse').click();
  await sleep(5);
  ok(aiState() === 'rail', '#2 点 #ai-collapse → 态切 rail（折叠成图标条）', 'state=' + aiState());
  ok(elById('ai-pane').classList.contains('open') === true, '#2 rail 仍算已开（.open 镜像保持，仅 hidden 才摘）');
  // 图标条展开钮 → 回 expanded
  elById('ai-expand').click();
  await sleep(5);
  ok(aiState() === 'expanded', '#2 点 #ai-expand → 态回 expanded', 'state=' + aiState());
  // toggleAiPane 三态语义：expanded → hidden → expanded（可反复）
  F('toggleAiPane')();
  await sleep(5);
  ok(aiState() === 'hidden' && elById('ai-pane').classList.contains('open') === false,
    '#2 toggleAiPane：expanded → hidden（真源 hidden + .open 摘除）', 'state=' + aiState());
  F('toggleAiPane')();
  await sleep(5);
  ok(aiState() === 'expanded' && elById('ai-pane').classList.contains('open') === true,
    '#2 toggleAiPane：hidden → expanded（开合可反复）', 'state=' + aiState());

  // ---------- C2b. #2（S2 复审）主动关面板中止 → 收尾不得残留 error 气泡 ----------
  // 复核意见指出：A2/C2 只覆盖面板 DOM 开合，未覆盖「中止结果怎么呈现」。
  // 这里走真行为：runAi 挂住 → 点 × 关面板（触发 aiAbort + 记 aiAbortedReqId）
  // → aiChat 以 code 1007（'已中止生成'）返回 → 断言无 .ai-msg.error、气泡为中性收尾。
  console.log('\n--- C2b. #2/S2 关面板中止的收尾气泡（不残留红条） ---');
  apiStub.aiGetConfig = () => Promise.resolve({ baseUrl: 'http://127.0.0.1:9/v1', model: 'test-model', hasKey: true, keyTail: '1234' });
  await sandbox.loadAiConfig(); // 让 aiReady() 为真
  let releaseChat = null;
  apiStub.aiChat = () => new Promise((res) => { releaseChat = res; });
  // 注意：不覆盖 aiAbort——保留默认记录器（它会往 apiCalls 里记一笔，用于断言「确实发了中止」）
  F('setAiPaneState')('expanded'); // v2.16 M5-b1：关面板前先确保 opened 态（不依赖上一段尾态）
  await sleep(5);
  ok(elById('ai-pane').classList.contains('open') === true, '#2/S2 前置：面板处于 opened 态');
  elById('editor').value = '一段用于 AI 的文本'; // aiScope() 默认取整篇（mode=edit）
  ok(sandbox.aiReady() === true, '#2/S2 前置：AI 已配置（aiReady）');
  const aiRun = sandbox.runAi('', '测试指令'); // 在途请求（aiChat 挂住不返回）
  await sleep(10);
  const abortBefore = aiAbortCalls.length;
  // v2.19 B-批1 B4：顶栏 ✦ #btn-ai-topbar 退役 → 该钮原绑定 toggleAiPane()（expanded → hidden）。
  //   直调同一函数（现役承接 = #ai-rail-ai / Ctrl+Shift+A / 命令面板 'ai' 项），语义等价。
  F('toggleAiPane')(); // → 态转 hidden → closeAiPane：aiAbortedReqId 记录 + aiAbort
  await sleep(5);
  ok(aiAbortCalls.length > abortBefore, '#2/S2 关面板确实向主进程发了 aiAbort', 'before=' + abortBefore + ' after=' + aiAbortCalls.length);
  ok(elById('ai-pane').classList.contains('open') === false, '#2/S2 关面板后 .open 已摘（hidden 态）');
  releaseChat({ ok: false, code: 1007, error: '已中止生成' }); // 中止结果回流
  await aiRun;
  const aiLog = elById('ai-log');
  const aiMsgs = aiLog.querySelectorAll('.ai-msg');
  const aiErrs = aiMsgs.filter((m) => m.classList.contains('error'));
  const aiLast = aiMsgs[aiMsgs.length - 1];
  ok(aiErrs.length === 0 && aiMsgs.length >= 2,
    '#2/S2 主动中止后无 error 气泡（重开面板不残留红条）', 'msgs=' + aiMsgs.length + ' errors=' + aiErrs.length);
  ok(!!aiLast && /已停止生成/.test(aiLast.textContent) && !aiLast.classList.contains('error'),
    '#2/S2 中止气泡走中性收尾文案', aiLast ? aiLast.textContent : '(none)');
  const releasedBubble = aiMsgs[1];
  ok(!releasedBubble || !releasedBubble.classList.contains('pending'),
    '#2/S2 中止后气泡不再停在「生成中…」（pending 态已收尾）');

  // ---------- #5 折叠作用域（v2.16 M6 R4：折叠钮删除 → 机制退役，改行为级反向钉） ----------
  console.log('\n--- C3. #5 侧栏折叠机制退役（M6 R4） ---');
  // 注：本 harness 的 elById 对任意 id 自动造节点 → 「钮不存在」以源/结构层判据为准（见 A4）；
  //   行为层只验证启动后 body 不挂折叠态 class（无任何代码路径再触发折叠）。
  ok(H.indexOf('btn-lib-path') < 0 && H.indexOf('id="side-tools"') >= 0,
    '#5 ★ M6 R4 index.html 无折叠钮、#side-tools 仍在（源层反向钉）');
  ok(sandbox.document.body.classList.contains('side-tools-folded') === false,
    '#5 ★ M6 R4 启动后 body 不挂折叠态 class（机制已删）');

  // ---------- #6 FAB hover 命中序列：已随 v2.16 M5-a #fab 退役移除（反向钉见 _check_v27.js） ----------
  // ---------- #4 待办视图：渲染 / 筛选 / 折叠 / 键盘 / 写闸协调 ----------
  console.log('\n--- C5. #4 待办独立视图（规范五） ---');
  // v2.19 B1 修订：入口从 .view-toggle 的 #btn-view-todo →（v2.9 P2）#type-dock 第四行 →（B1）rail 直选标签。
  //   ★ 取节点必须用**函数**而非变量缓存：applyCollapse() 内 renderActivityRail() 整表重建 rail，
  //     缓存下来的旧节点在点击后已脱离文档树，用它会读到点击前的选中态（假失败）。
  const railTab = (id) => elById('activity-rail').querySelectorAll('.rail-tab').find((b) => b.dataset.tab === id);
  // v3.84.0 重基线（若云老师 2026112801 #1 + 2026112809 追加）：缺省 rail = 必显两项，AI 资源/日记/摘书/待办默认收起。
  //   本节验的是待办视图机制 → 显式 railHiddenTabs=[] + aiRailChoice=1（存储态=全部显示）恢复全量 rail，与场景口径解耦。
  vm.runInContext('settings.railHiddenTabs = []; settings.aiRailChoice = 1; try { renderActivityRail(); } catch (_) {}', sandbox, { filename: 'v28-rail-showall.js' });
  // v3.2 REQ #19（C07）重基线：rail 缺省渲染集收敛为 daily 场景 7 项，会议标签属 conference 场景不再日常常驻。
  //   原「四类齐备」的意图拆成两条更强判据：①日常三类入口真在 DOM 里（且下面真点得动）；
  //   ②会议不常驻是**设计意图**（反向钉），能力未丢由 _check_v3_scene_switch.js 的场景过滤断言与
  //     _check_v29.js 的 rail 期望集承接 —— 不删断言，只把落点从「四类常在」改判到「三常在 + 一按场景」。
  // v3.10（迭代 #2）：note 标签退役（合并进 excerpt 摘书工作台）→ 日常常驻改判「日记 / 摘书 / 待办」
  ok(['diary', 'excerpt', 'todo'].every((id) => !!railTab(id)) && !railTab('note'),
    '#4/#v2.19 B1 rail 日常三类入口齐备（日记/摘书工作台/待办；note 已并入 excerpt）');
  ok(!railTab('meeting'),
    '#4/v3.2 C07 反向钉：daily 缺省集不含会议标签（会议属 conference 场景，不日常常驻）');
  fire(railTab('todo'), 'click');
  await sleep(40); // renderTodo 的异步 tasksList
  // v3.10（迭代 #3/#4）：任务列表已搬主区 #task-wb（侧栏 #todo-pane 只剩菜单）→ 行为断言看主区
  const pane = elById('task-wb');
  // v3.11（若云老师 202611041025 待办 #3）：主面板默认落「首页」（全库视角，取 scope=all）；
  //   列表页才按清单取数。这里先切到「列表」页，再断言下面这一串取数/分桶口径。
  const wbTabs = pane.querySelectorAll('.twb-tab');
  ok(wbTabs.length === 2 && wbTabs[0].textContent === '首页' && wbTabs[1].textContent === '列表',
    '#4/v3.11 主面板二级导航：首页 + 列表（#3「主面板什么都没有」的正解）', 'n=' + wbTabs.length);
  if (wbTabs.length === 2) { fire(wbTabs[1], 'click'); await sleep(60); }
  ok(elById('todo-pane').classList.contains('hidden') === false && railTab('todo').classList.contains('on') === true,
    '#4 进视图 #todo-pane 显示 + 任务台标签 .on（选中档跟 settings.sideTab 走）');
  // ★ 数据源换代：进来必须走 tasks:list（带 libraryId / scope=day / anchor=YYYY-MM-DD）
  const lastCall = taskListCalls[taskListCalls.length - 1] || {};
  ok(taskListCalls.length > 0 && lastCall.libraryId === '__all__'
    && lastCall.scope === 'day' && /^\d{4}-\d{2}-\d{2}$/.test(String(lastCall.anchor)),
    '#4 ★★ 数据源已换：进视图走 tasks:list（v3.48 起带全局库键 __all__ + scope=day + anchor 日期）', JSON.stringify(lastCall));
  ok(!apiCalls.some((c) => c.name === 'todoScan'),
    '#4 ★★ 反向钉：任务工作台不再调 todoScan（老通道留着服务项目/会议/报告，但本视图一条都不许调）');
  ok(pane.querySelectorAll('.todo-item').length === 3, '#4 3 条任务条目',
    'items=' + pane.querySelectorAll('.todo-item').length);
  ok(pane.querySelectorAll('.todo-group-head').length === 1, '#4 日档单桶（当天一个日期桶）',
    'buckets=' + pane.querySelectorAll('.todo-group-head').length);
  ok(/2 未完成 · 1 已完成/.test(pane.querySelector('.todo-count').textContent),
    '#4 顶部计数 n 未完成 · m 已完成（取主进程 counts，不是渲染层数的）', pane.querySelector('.todo-count').textContent);
  ok(pane.querySelector('.todo-count').getAttribute('aria-live') === 'polite', '#4 计数容器 aria-live=polite（勾选后播报）');
  // 五档：日 / 周 / 月 / 年 / 全部
  // v3.10（迭代 #4）：范围档属「菜单」→ 留在侧栏 #todo-pane，断言落点随之改到菜单容器
  const scopeChips = elById('todo-pane').querySelectorAll('.task-scope-chip');
  ok(scopeChips.length === 5 && scopeChips[0].textContent === '日' && scopeChips[4].textContent === '全部',
    '#4 ★ 五档齐（日 / 周 / 月 / 年 / 全部）', 'n=' + scopeChips.length);
  const nBeforeScope = taskListCalls.length;
  scopeChips[2].click(); // 月
  await sleep(40);
  ok(taskListCalls.length === nBeforeScope + 1 && taskListCalls[taskListCalls.length - 1].scope === 'month',
    '#4 ★ 切月档 → **重取**（scope=month；切档不许拿旧数据糊弄）',
    JSON.stringify(taskListCalls[taskListCalls.length - 1] || {}));
  ok(pane.querySelectorAll('.todo-group-head').length === 2,
    '#4 月档按日期分桶（10-21 / 10-22 → 2 桶）', 'buckets=' + pane.querySelectorAll('.todo-group-head').length);
  // 状态筛选（下发给主进程）
  const nBeforeState = taskListCalls.length;
  // v3.10（迭代 #4）：状态筛选属「菜单」→ 在侧栏 #todo-pane；每次现查（重绘会重建 chip 节点）
  elById('todo-pane').querySelectorAll('.task-state-chip')[1].click(); // 未完成
  await sleep(40);
  ok(taskListCalls.length === nBeforeState + 1 && taskListCalls[taskListCalls.length - 1].state === 'open',
    '#4 ★ 筛选「未完成」→ state=open 下发给主进程（渲染层不自己筛）',
    JSON.stringify(taskListCalls[taskListCalls.length - 1] || {}));
  ok(pane.querySelectorAll('.todo-item').length === 2 && !pane.querySelector('.todo-item.done'), '#4 筛选「未完成」只留未完成');
  elById('todo-pane').querySelectorAll('.task-state-chip')[2].click(); // 已完成
  await sleep(40);
  ok(pane.querySelectorAll('.todo-item').length === 1 && pane.querySelector('.todo-item').classList.contains('done'), '#4 筛选「已完成」只留已完成');
  elById('todo-pane').querySelectorAll('.task-state-chip')[0].click(); // 全部
  await sleep(40);
  ok(pane.querySelectorAll('.todo-item').length === 3 && taskListCalls[taskListCalls.length - 1].state === undefined,
    '#4 筛选「全部」复位（all 档不下发 state 参数）');
  // 折叠（持久化）
  pane.querySelector('.todo-group-head').click();
  await sleep(10);
  ok(pane.querySelectorAll('.todo-group-body').length === 1, '#4 点桶头折叠：该桶 body 收起');
  const collapsedHead = pane.querySelectorAll('.todo-group-head').find((h) => h.getAttribute('aria-expanded') === 'false');
  ok(!!collapsedHead, '#4 折叠后桶头 aria-expanded=false');
  await sleep(500);
  ok(apiCalls.some((c) => c.name === 'setSettings' && c.args[0] && Array.isArray(c.args[0].todoCollapsedRels) && c.args[0].todoCollapsedRels.length === 1
    && /^\d{4}-\d{2}-\d{2}$/.test(String(c.args[0].todoCollapsedRels[0]))),
    '#4 折叠态持久化（setSettings todoCollapsedRels，key = 日期桶）');
  collapsedHead.click();
  await sleep(10);
  ok(pane.querySelectorAll('.todo-group-body').length === 2, '#4 再点展开：body 恢复');
  // roving tabindex + 键盘
  const focusables = pane.querySelectorAll('.todo-focusable');
  ok(focusables.length === 5, '#4 roving 焦点集合 = 2 桶头 + 3 条目', 'n=' + focusables.length);
  ok(focusables[0].getAttribute('tabindex') === '0' && focusables[1].getAttribute('tabindex') === '-1', '#4 roving：仅首个 tabindex=0');
  sandbox.document.activeElement = focusables[0];
  fire(pane, 'keydown', { key: 'ArrowDown', target: focusables[0] });
  ok(focusables[1].__focused === true && focusables[1].getAttribute('tabindex') === '0', '#4 ↑/↓ 在桶头与条目间移动焦点');
  taskToggleCalls.length = 0;
  fire(pane, 'keydown', { key: ' ', target: pane.querySelector('.todo-item') });
  await sleep(80);
  ok(taskToggleCalls.length === 1 && taskToggleCalls[0].done === true && taskToggleCalls[0].id === 11,
    '#4 Space 勾选 → tasks:toggle(done=true, 按 id)', JSON.stringify(taskToggleCalls[0] || {}));
  // 勾选失败必须回滚视觉（乐观更新的另一半：看着勾上了其实没存是 P0 级误导）
  taskToggleFail = true;
  const backItem = pane.querySelectorAll('.todo-item').find((n) => n.getAttribute('aria-checked') === 'false');
  ok(!!backItem, '#4 勾选失败场景前置：存在一条未勾选的条目');
  fire(backItem, 'click', { target: backItem.querySelector('.todo-check') });
  await sleep(80);
  ok(backItem.getAttribute('aria-checked') === 'false' && !backItem.classList.contains('done'),
    '#4 ★ 勾选失败 → 视觉回滚（aria-checked 回到 false，不骗用户）');
  taskToggleFail = false;
  // 新建任务（就地输入，不弹窗）
  const newBtn = pane.querySelector('.task-new');
  ok(!!newBtn && /新建任务/.test(newBtn.textContent), '#4 顶部有「+ 新建任务」入口');
  newBtn.click();
  await sleep(10);
  const composer = pane.querySelector('.task-composer');
  ok(!!composer, '#4 点新建 → 就地展开输入行（不弹窗，不打断节奏）');
  const composerInput = composer.querySelector('.task-composer-input');
  composerInput.value = '新任务甲';
  taskSaveCalls.length = 0;
  fire(composerInput, 'keydown', { key: 'Enter' });
  await sleep(80);
  ok(taskSaveCalls.length === 1 && taskSaveCalls[0].title === '新任务甲'
    && /^\d{4}-\d{2}-\d{2}$/.test(String(taskSaveCalls[0].dueDate)),
    '#4 ★ 回车创建 → tasks:save(title + dueDate=当前锚点日)', JSON.stringify(taskSaveCalls[0] || {}));
  // 就地改标题
  const txtEl = pane.querySelector('.todo-text');
  const txtRow = txtEl.parentNode;
  fire(txtRow, 'click', { target: txtEl });
  await sleep(10);
  const editInput = pane.querySelector('.task-edit');
  ok(!!editInput && editInput.value === txtEl.textContent, '#4 点标题 → 就地出现输入框（带原值）',
    editInput ? editInput.value : '(无)');
  editInput.value = '写周报（改）';
  taskSaveCalls.length = 0;
  fire(editInput, 'keydown', { key: 'Enter' });
  await sleep(80);
  ok(taskSaveCalls.length === 1 && taskSaveCalls[0].id === 11 && taskSaveCalls[0].title === '写周报（改）',
    '#4 ★ 回车保存标题 → tasks:save(id + 新标题)', JSON.stringify(taskSaveCalls[0] || {}));
  // 删除（二次确认）
  const delBtn = pane.querySelector('.task-del');
  ok(!!delBtn, '#4 条目有删除按钮');
  fire(delBtn, 'click', { target: delBtn });
  await sleep(20);
  ok(elById('modal-mask').classList.contains('hidden') === false, '#4 ★ 删除先弹二次确认（不静默删）');
  taskRemoveCalls.length = 0;
  elById('modal-ok').click();
  await sleep(80);
  ok(taskRemoveCalls.length === 1 && taskRemoveCalls[0].id === 11,
    '#4 ★ 确认后 tasks:remove(id)（硬删，不进回收站）', JSON.stringify(taskRemoveCalls[0] || {}));
  // Esc → 回列表
  fire(pane, 'keydown', { key: 'Escape', target: pane.querySelector('.todo-group-head') || pane });
  await sleep(20);
  ok(elById('todo-pane').classList.contains('hidden') === true && elById('btn-view-list').classList.contains('active') === true,
    '#4 Esc → 固定回列表视图');

  // ---------- D. #4 三道写闸：main.js 真 IPC + 临时库真读写 ----------
  console.log('\n--- D. #4 todo:scan / todo:toggle 真读写（temp 库） ---');
  const osD = require('os');
  const ModuleD = require('module');
  const dhandlers = {};
  const udPath = path.join(osD.tmpdir(), 'excerpt-v28todo-' + process.pid);
  try { fs.rmSync(udPath, { recursive: true, force: true }); } catch (_) {}
  const dstub = {
    app: {
      getPath: (n) => (n === 'userData' ? udPath : (n === 'exe' ? process.execPath : osD.tmpdir())),
      setPath: () => {}, setName: () => {}, disableHardwareAcceleration: () => {},
      requestSingleInstanceLock: () => true, commandLine: { appendSwitch: () => {} },
      whenReady: () => Promise.resolve(), on: () => {}, quit: () => {},
    },
    BrowserWindow: class {
      constructor() { this.webContents = { on: () => {}, send: () => {}, setWindowOpenHandler: () => {} }; }
      loadFile() {} on() {} once() {} maximize() {} show() {} isMaximized() { return false; } isDestroyed() { return false; }
      setTitleBarOverlay() {} setFullScreen() {} isFullScreen() { return false; } setMenu() {} removeMenu() {}
      static getAllWindows() { return []; }
    },
    ipcMain: { handle: (ch, fn) => { dhandlers[ch] = fn; }, on: () => {} },
    shell: { trashItem: async () => {}, openExternal: async () => {} },
    dialog: { _dir: null, showOpenDialog: async () => (dstub.dialog._dir ? { canceled: false, filePaths: [dstub.dialog._dir] } : { canceled: true, filePaths: [] }), showSaveDialog: async () => ({ canceled: true }) },
    nativeTheme: { shouldUseDarkColors: false, on: () => {} },
    Menu: { setApplicationMenu: () => {}, buildFromTemplate: () => ({}) },
  };
  const origResolveD = ModuleD._resolveFilename;
  ModuleD._resolveFilename = function (request, ...rest) { return request === 'electron' ? 'ELECTRON_STUB_V28' : origResolveD.call(this, request, ...rest); };
  require.cache['ELECTRON_STUB_V28'] = { id: 'ELECTRON_STUB_V28', filename: 'ELECTRON_STUB_V28', loaded: true, exports: dstub };
  require(path.join(__dirname, '..', 'main.js'));
  ModuleD._resolveFilename = origResolveD;
  const dcall = (ch, ...args) => { if (!dhandlers[ch]) throw new Error('未注册通道: ' + ch); return dhandlers[ch]({}, ...args); };

  const libDir = fs.mkdtempSync(path.join(osD.tmpdir(), 'v28-todolib-'));
  fs.writeFileSync(path.join(libDir, 't1.md'), '# 清单\n\n- [ ] 任务甲\n- [x] 任务乙\n- [ ] 任务丙\n', 'utf-8');
  fs.writeFileSync(path.join(libDir, 't2.md'), '# 会议\n\n## 待办\n- [ ] 跟进 A\n', 'utf-8');
  fs.writeFileSync(path.join(libDir, 't3.md'), '# 重复\n\n- [ ] 重复任务\n\n- [ ] 重复任务\n', 'utf-8');
  dstub.dialog._dir = libDir;
  const addRes = await dcall('library:add');
  ok(addRes && addRes.ok, '#4 临时库可建（真实文件系统）');
  const dlib = addRes.activeId;
  await dcall('library:setActive', dlib);
  const sc = await dcall('todo:scan', { libraryId: dlib });
  const its = (sc && sc.items) || [];
  ok(its.length === 6, '#4 todo:scan 全库扫出 6 条 checkbox 行（跨 3 文件）', 'n=' + its.length);
  ok(its.filter((x) => x.rel === 't1.md').length === 3 && its.some((x) => x.rel === 't1.md' && x.done === true), '#4 逐文件聚合 + done 标记正确');
  ok(its.some((x) => x.fileTitle === '清单') && its.some((x) => x.fileTitle === '会议'), '#4 fileTitle 取首行 # 文本（缺省回落文件名）');
  const item1 = its.find((x) => x.rel === 't1.md' && x.text === '任务甲');
  ok(item1 && item1.line === 3 && item1.done === false, '#4 行号 1-based、text 剥掉 checkbox 前缀', JSON.stringify(item1));
  // 基本写
  const r1 = await dcall('todo:toggle', { libraryId: dlib, rel: 't1.md', line: item1.line, text: item1.text, done: true, mtime: item1.mtime });
  ok(r1 && r1.ok === true, '#4 todo:toggle 勾选成功', JSON.stringify(r1));
  const c1 = fs.readFileSync(path.join(libDir, 't1.md'), 'utf-8');
  ok(c1.includes('- [x] 任务甲'), '#4 目标行 [ ]→[x] 落盘');
  ok((c1.match(/- \[[ x]\]/g) || []).length === 3, '#4 只改一处：其余 checkbox 行字节不变');
  // 闸一：拒写
  const beforeRej = fs.readFileSync(path.join(libDir, 't1.md'), 'utf-8');
  const r2 = await dcall('todo:toggle', { libraryId: dlib, rel: 't1.md', line: 3, text: '不存在的任务', done: false, mtime: 0 });
  ok(r2 && r2.ok === false && r2.error === 'LINE_MOVED', '#4 闸一：行内容重验失败（±5 无唯一命中）→ LINE_MOVED', JSON.stringify(r2));
  ok(fs.readFileSync(path.join(libDir, 't1.md'), 'utf-8') === beforeRej, '#4 拒写后文件字节不变（绝不写错行）');
  // 闸一：漂移补偿（正文前插两行 → 真实行号 3→6，旧 line 仍能唯一命中）
  fs.writeFileSync(path.join(libDir, 't1.md'), '# 清单\n\n前言一\n前言二\n\n- [ ] 任务甲\n- [x] 任务乙\n- [ ] 任务丙\n', 'utf-8');
  const r3 = await dcall('todo:toggle', { libraryId: dlib, rel: 't1.md', line: 3, text: '任务甲', done: true, mtime: 0 });
  ok(r3 && r3.ok === true && r3.line === 6, '#4 闸一（漂移）：±5 窗口唯一命中 → 写命中行并回传真实行号 6', JSON.stringify(r3));
  ok(fs.readFileSync(path.join(libDir, 't1.md'), 'utf-8').split('\n')[5] === '- [x] 任务甲', '#4 漂移补偿改的是命中行（第 6 行）');
  // 闸一：多命中 → 拒写
  const r4 = await dcall('todo:toggle', { libraryId: dlib, rel: 't3.md', line: 4, text: '重复任务', done: true, mtime: 0 });
  ok(r4 && r4.ok === false && r4.error === 'LINE_MOVED', '#4 闸一：±5 窗口内多命中（重复文本）→ LINE_MOVED（宁可拒写）', JSON.stringify(r4));
  // 闸二：mtime 变化但文本精确对上 → 允许写
  const r5 = await dcall('todo:toggle', { libraryId: dlib, rel: 't2.md', line: 4, text: '跟进 A', done: true, mtime: 1 });
  ok(r5 && r5.ok === true && r5.mtimeChanged === true, '#4 闸二：mtime 变了但文本精确对上 → 允许写（mtimeChanged 留痕）', JSON.stringify(r5));
  ok(fs.readFileSync(path.join(libDir, 't2.md'), 'utf-8').includes('- [x] 跟进 A'), '#4 闸二允许写后落盘');

  printSummary();
})().catch((e) => { console.error('探针异常：', e); process.exit(1); });

function printSummary() {
  console.log('\n' + '='.repeat(60));
  console.log(`断言：${pass} 通过 / ${fail} 失败` + (skip ? ` / ${skip} 跳过` : ''));
  if (fails.length) { console.log('\n失败明细：'); for (const f of fails) console.log('  - ' + f); }
  console.log(fail ? '\n结果：FAIL' : '\n结果：ALL PASS');
  // renderer 的时钟 setInterval 会让事件循环常驻，必须显式退出（同 _probe_v23.js）
  process.exit(fail ? 1 : 0);
}
