/* ============================================================================
 * _check_v31_plusmenu.js —— v3.1 批次五 REQ #13「agents/skills/MCP 调用交互」专项门禁
 *
 * 用户原话（需求文档 #13 + 截图）：「这是其他软件的，agents、skills、MCP 调用时候的
 *   交互形式，你也可以模仿下」。拍板：AI 面板底部「＋」弹出菜单 + 四分组
 *   （专家 / 技能 / 内置工具 / MCP 连接器）。
 *
 * 覆盖：
 *   A DOM：#ai-plus / #ai-plus-menu 在位、菜单默认 hidden、role=menu
 *   B 状态真源（★★★ 本批核心）：四组**零复制状态** ——
 *      专家 → aiAgentSel + #ai-agent-sel 同步；技能 → aiMountedSkills；
 *      内置工具 → aiNetToolsOn 闸（派发 change，不直改 opts）；MCP → activateResTab('mcp')
 *   C 菜单行为：每次 open 重建（buildPlusMenu 在 openAiPlusMenu 里）、点外即关、Esc 关、
 *      定位向上弹 + 越界夹视口 + 上方放不下翻下方
 *   D 样式：零字面色值、z-index 同浮层族(30)、fixed 定位
 *   E 不破坏既有：专家 change 监听原样保留；折叠时收起菜单
 *   F 有牙自证 ≥ 8 处
 *
 * 纪律：纯 Node 可跑、不启 GUI；锚全部从源码原文复制；EOL 归一；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b);
  if (i < 0 || j < 0 || j <= i) return '';
  return src.slice(i + a.length, j);
}
const mut = (src, a, b) => (src.indexOf(a) < 0 ? src : src.split(a).join(b));

const REN = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const HTML = readSrc('index.html');

// 本批 JS 段（begin/end 标记区切片，不靠相邻函数名）
const SEG_A = '// v3.1 批次五 REQ #13：agents / skills / 内置工具 / MCP 调用入口';
// ★ 终点锚不能用 ai-collapse 那行 —— 14283 行的旧绑定被我加了同样注释，indexOf 命中的是**前者**
//   （j < i → between 返回空串 → 几乎全部断言假红）。改用段尾唯一函数「function markDirty()」。
const SEG_B = '\nfunction markDirty() {';
const SEG = between(REN, SEG_A, SEG_B);

console.log('===== v3.1 批次五 REQ #13 调用菜单门禁 =====');

// ============================================================
section('A. DOM：按钮 + 菜单容器');
// ============================================================
ok(/<button id="ai-plus" class="ai-plus" type="button" title="调用：专家 \/ 技能 \/ 内置工具 \/ MCP 连接器">＋<\/button>/.test(HTML),
  'A1 #ai-plus 按钮在位（在 .ai-input-row 内、输入框之前）');
ok(/<div id="ai-plus-menu" class="ai-plus-menu hidden" role="menu" aria-label="调用菜单"><\/div>/.test(HTML),
  'A2 #ai-plus-menu 容器在位、默认 hidden、role=menu');
// ★ A3 判据用「id 出现次序」而不是 {0,60} 字符窗 —— 按钮与 textarea 之间隔着完整属性串，
//   110 字符早就超窗（第一次就假红了）；次序比较才是真语义。
ok(HTML.indexOf('id="ai-plus"') >= 0 && HTML.indexOf('id="ai-plus"') < HTML.indexOf('id="ai-input"'),
  'A3 ★ 按钮排在输入框**之前**（左下角位，与截图交互一致）');
// ★★ B6 双重纪律：① 在**本段切片内**判（全仓 4 处合法引用会算进来 → 恒假红）；
//   ② 先剥注释再判（段内 2 处命中都在自我说明的注释里，不剥就假红 —— 本批第三次踩）。
// ★ 行首注释也要剥：`//   xxx` 的 // 前面**没有空白**（紧跟换行），旧正则 (^[^\S\n]) 带 m 才能命中 ——
//   没写 m 标志 = 行首注释全部漏剥（B6 第四次假红，都在同一处自伤：判据自己的正则）。
const SEG_CODE = SEG.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^[ \t]*\/\/[^\n]*/gm, '');
ok(SEG_CODE.indexOf('AI_CHAT_TOOL_IDS') < 0,
  'B6 ★★ 菜单段**代码内**不直接引用 AI_CHAT_TOOL_IDS（注释里的说明不算；名单真源在 aiChatOpts）');
ok(/const aiPlusBtn = el\('ai-plus'\);/.test(SEG), 'A4 渲染层取到 aiPlusBtn');
ok(/const aiPlusMenuEl = el\('ai-plus-menu'\);/.test(SEG), 'A5 渲染层取到 aiPlusMenuEl');

// ============================================================
section('B. 状态真源：四组零复制状态（本批核心）');
// ============================================================
// 专家：写入 aiAgentSel + persist + 同步 #ai-agent-sel 的 value（三件套）
ok(/aiAgentSel = a\.rel;[\s\S]{0,120}persist\(\{ aiAgent: aiAgentSel \}\);[\s\S]{0,120}sel\.value = a\.rel;/.test(SEG),
  'B1 ★★★ 专家选中 = aiAgentSel 真源 + persist + 同步下拉 value（三件套，不另开状态）');
ok(/aiAgentSel = '';[\s\S]{0,120}persist\(\{ aiAgent: '' \}\);/.test(SEG),
  'B2 通用助手 = 清空 aiAgentSel（与下拉 change 同一口径）');
// 技能：只有 aiMountedSkills 一个 Set
ok(/aiMountedSkills\.has\(sk\.rel\)/.test(SEG) && /aiMountedSkills\.(add|delete)\(sk\.rel\)/.test(SEG),
  'B3 ★★★ 技能挂载 = aiMountedSkills（与技能库页签同一 Set，零复制）');
ok(SEG.indexOf("aiMountedSkills = ") < 0,
  'B4 ★ 菜单内**不重新赋值** aiMountedSkills（只 add/delete，不 new Set 覆盖）');
// 内置工具：走 #ai-net-tools 的 change 派发（真源仍是 aiNetToolsOn 闸）
ok(/chk\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\)/.test(SEG),
  'B5 ★★★ 内置工具开关 = 派发 #ai-net-tools 的 change（真源仍是现有闸，不直改 aiChatOpts）');
// MCP：跳转 activateResTab('mcp')，不内嵌配置 UI
ok(/await openAiLibManager\(\);[\s\S]{0,60}await activateResTab\('mcp'\);/.test(SEG),
  'B7 ★★★ MCP = 复用 openAiLibManager + activateResTab(\'mcp\')（配置 UI 零复制）');
// 每次打开重建（列表不缓存）
ok(/function openAiPlusMenu\(\)[\s\S]*?buildPlusMenu\(\);/.test(SEG),
  'B8 ★★ 每次 open 都先 buildPlusMenu()（切库后菜单不会挂旧列表）');

// ============================================================
section('C. 菜单行为：定位 / 关闭 / 焦点');
// ============================================================
ok(/b\.top - mh - 8/.test(SEG), 'C1 ★ 默认贴按钮**上方**弹（面板底部空间小）');
ok(/y < 8\) y = Math\.min\(b\.bottom \+ 8,/.test(SEG),
  'C2 ★ 上方放不下 → 翻下方（与 #16 askbox 同款翻边口径）');
ok(/x \+ mw > window\.innerWidth - 8\) x = window\.innerWidth - 8 - mw;/.test(SEG) && /if \(x < 8\) x = 8;/.test(SEG),
  'C3 ★ 左右越界夹视口（不飞出窗口）');
ok(/if \(aiPlusOpen && aiPlusMenuEl && !aiPlusMenuEl\.contains\(e\.target\) && e\.target !== aiPlusBtn\) closeAiPlusMenu\(\);/.test(SEG),
  'C4 ★★ 点外即关（document 级收口，排除按钮自身与菜单内部）');
ok(/if \(e\.key === 'Escape' && aiPlusOpen\) closeAiPlusMenu\(\);/.test(SEG), 'C5 Esc 也可关');
ok(/e\.stopPropagation\(\);\s*aiPlusOpen \? closeAiPlusMenu\(\) : openAiPlusMenu\(\);/.test(SEG),
  'C6 ★ 按钮点击 stopPropagation（否则同一次点击会立刻被 C4 的点外收口关掉，菜单闪一下就退）');
ok(/it\.addEventListener\('keydown'[\s\S]{0,120}e\.key === 'Enter' \|\| e\.key === ' '/.test(SEG),
  'C7 菜单项支持 Enter/Space 键激活（可键盘操作）');
ok(SEG.indexOf("aiPlusMenuEl.classList.remove('hidden')") >= 0 && SEG.indexOf("aiPlusMenuEl.classList.add('hidden')") >= 0,
  'C8 显隐走 .hidden（与全仓浮层族同款，不吃 display 直改）');

// ============================================================
section('D. 样式：零字面色值 / 浮层族 / fixed');
// ============================================================
const CSS_SEG = between(CSS, '/* ① 令牌：单处定义，组件段只引用（改幅度只改这里） */', 'ZZZ_END') // 兜底空段（防误切）
  || '';
const PM = between(CSS, '.ai-plus {', '/* ⑥ 减弱动效闸：去掉「动」'); // 从 .ai-plus 到文件段尾（含 3D 段，但本批样式在其后）
const PM_SEG = (() => {
  const i = CSS.indexOf('v3.1 批次五 REQ #13：agents/skills/内置工具/MCP 调用入口');
  if (i < 0) return '';
  return CSS.slice(i);
})();
ok(PM_SEG.length > 800, 'D0 #13 样式段可切片（' + PM_SEG.length + ' 字符）');
ok((PM_SEG.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length === 0,
  'D1 ★★ 样式段零 #hex 字面色值', 'hits=' + (PM_SEG.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length);
ok(/z-index: 30;/.test(PM_SEG), 'D2 ★ z-index:30 = 与 #ctx-menu / #selbar / #ai-askbox 同浮层族');
ok(/position: fixed;/.test(PM_SEG), 'D3 fixed 定位（基准 = 视口，与 C1/C3 的定位计算同坐标系）');
ok(/var\(--shadow\)/.test(PM_SEG) && /var\(--highlight\)/.test(PM_SEG),
  'D4 ★ 阴影/受光走既有 token（18 套主题自动跟随）');
ok(/transition:[\s\S]{0,120}var\(--motion-fast\)/.test(PM_SEG) && !/transition:[^;]*box-shadow/.test(PM_SEG),
  'D5 ★★ 过渡只碰非 box-shadow 属性（全仓红线 E5/C-12）');

// ============================================================
section('E. 不破坏既有');
// ============================================================
ok(/el\('ai-agent-sel'\)\.addEventListener\('change', \(e\) => \{[\s\S]{0,200}aiAgentSel = e\.target\.value \|\| '';/.test(REN),
  'E1 ★ 原专家下拉 change 监听原样保留（菜单与下拉双向同步的另一半）');
ok(/el\('ai-collapse'\)\.addEventListener\('click', \(\) => \{ closeAiPlusMenu\(\); setAiPaneState\('rail'\); \}\);/.test(REN),
  'E2 ★ 折叠 AI 面板时收起调用菜单（否则 rail 态下菜单还挂着）');
ok(/loadAiAgents\(\); \/\/ 启动即扫（无 glean-ai\/ 时不报错不弹窗）/.test(REN),
  'E3 启动扫描调用保留（菜单数据依赖 aiAgents/aiSkills，启动即有）');
ok(/function apmItem\(mark, name, desc, on, run\)/.test(SEG) && SEG.indexOf('function apmGroup(label)') >= 0,
  'E4 菜单构造三件套（item/group/empty）齐备');

// ============================================================
section('F. 有牙自证');
// ============================================================
hasTeeth('F1 专家三件套同步',
  (s) => /aiAgentSel = a\.rel;[\s\S]{0,120}persist\(\{ aiAgent: aiAgentSel \}\);[\s\S]{0,120}sel\.value = a\.rel;/.test(between(s, SEG_A, SEG_B)),
  REN,
  mut(REN, "        persist({ aiAgent: aiAgentSel });\n        const sel = document.getElementById('ai-agent-sel');", "        const sel = document.getElementById('ai-agent-sel');"));
// ★ F2 判据必须是「整行取自同一 Set」而不是「段内出现过 has(」——
//   段内共 3 处 aiMountedSkills.has(sk.rel)（勾选态 / 改后态 / toast 文案），
//   只砍第一处时另外两处仍命中 → 谓词照真、牙变死。故钉整行（唯一）。
hasTeeth('F2 技能走同一 Set',
  (s) => {
    const seg = between(s, SEG_A, SEG_B);
    const hits = (seg.match(/aiMountedSkills\.has\(sk\.rel\)/g) || []).length;
    return seg.indexOf('const on = aiMountedSkills.has(sk.rel);') >= 0 && hits === 3;
  },
  REN,
  mut(REN, 'const on = aiMountedSkills.has(sk.rel);', 'const on = false;'));
hasTeeth('F3 内置工具派发 change',
  (s) => /chk\.dispatchEvent\(new Event\('change', \{ bubbles: true \}\)\)/.test(between(s, SEG_A, SEG_B)),
  REN,
  mut(REN, "if (chk) { chk.checked = next; chk.dispatchEvent(new Event('change', { bubbles: true })); }", "if (chk) { chk.checked = next; }"));
hasTeeth('F4 MCP 跳转',
  (s) => /await activateResTab\('mcp'\);/.test(between(s, SEG_A, SEG_B)),
  REN,
  mut(REN, "    await activateResTab('mcp');", ''));
hasTeeth('F5 点外即关',
  (s) => /if \(aiPlusOpen && aiPlusMenuEl && !aiPlusMenuEl\.contains\(e\.target\) && e\.target !== aiPlusBtn\) closeAiPlusMenu\(\);/.test(s),
  REN,
  mut(REN, 'if (aiPlusOpen && aiPlusMenuEl && !aiPlusMenuEl.contains(e.target) && e.target !== aiPlusBtn) closeAiPlusMenu();', ''));
hasTeeth('F6 按钮点击 stopPropagation',
  (s) => /e\.stopPropagation\(\);\s*aiPlusOpen \? closeAiPlusMenu\(\) : openAiPlusMenu\(\);/.test(s),
  REN,
  mut(REN, "    e.stopPropagation();\n    aiPlusOpen ? closeAiPlusMenu() : openAiPlusMenu();", "    aiPlusOpen ? closeAiPlusMenu() : openAiPlusMenu();"));
hasTeeth('F7 样式段零字面色值',
  (s) => {
    const i = s.indexOf('v3.1 批次五 REQ #13：agents/skills/内置工具/MCP 调用入口');
    const seg = i < 0 ? '' : s.slice(i);
    return (seg.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length === 0;
  },
  CSS,
  mut(CSS, '  border-radius: 10px;\n  box-shadow: 0 4px 16px var(--shadow), inset 0 1px 0 var(--highlight);\n}\n.ai-plus-menu .apm-group {',
    '  border-radius: 10px;\n  box-shadow: 0 4px 16px #000, inset 0 1px 0 var(--highlight);\n}\n.ai-plus-menu .apm-group {'));
hasTeeth('F8 浮层族 z-index',
  (s) => {
    const i = s.indexOf('.ai-plus-menu {');
    const seg = i < 0 ? '' : s.slice(i, i + 400);
    return /z-index: 30;/.test(seg);
  },
  CSS,
  mut(CSS, '.ai-plus-menu {\n  position: fixed;\n  z-index: 30;', '.ai-plus-menu {\n  position: fixed;\n  z-index: 99;'));
hasTeeth('F9 折叠收起菜单',
  (s) => /el\('ai-collapse'\)\.addEventListener\('click', \(\) => \{ closeAiPlusMenu\(\); setAiPaneState\('rail'\); \}\);/.test(s),
  REN,
  mut(REN, "el('ai-collapse').addEventListener('click', () => { closeAiPlusMenu(); setAiPaneState('rail'); }); // #13：折叠时收起调用菜单",
    "el('ai-collapse').addEventListener('click', () => { setAiPaneState('rail'); });"));

// ============================================================
console.log('\n===== 汇总 =====');
console.log('通过 ' + pass + ' / 失败 ' + fail + ' / 有牙自证 ' + teeth + ' 处');
if (fail) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('PLUSMENU ALL PASS');
process.exit(0);
