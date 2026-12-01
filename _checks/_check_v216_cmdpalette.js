/* ============================================================================
 * _check_v216_cmdpalette.js —— v2.16 M2-a「命令面板（Ctrl+K）+ 键位迁移」专项门禁
 *
 * 覆盖（派单稿 §3.1 八项必覆盖）：
 *   1 index.html 含 id="cmd-palette"，且**在 <body> 内、</body> 之前**
 *   2 renderer.js 有 toggleCmdPalette / openCmdPalette / closeCmdPalette 且 CMD_ITEMS 存在
 *   3 ★ 三处键位同步：
 *       keydown 里 Ctrl+K → 命令面板（不限 mode）；Ctrl+Shift+K → v215InsertLink；
 *       SHORTCUTS 表同时含「命令面板 = Ctrl K」与「链接 = Ctrl Shift K」；
 *       MD_SYNTAX memo 不再含 Ctrl+K（且含 Ctrl+Shift+K）
 *   4 M5-a 反向钉：#fab 整族退役零残留 + ★ 配套能力替身钉（原 FAB 12 项动作在
 *       CMD_ITEMS 条条有入口，能力零丢失；v2.19 收口从 _check_asar270.js 的产品侧搬到源码侧）
 *   5 TOPBAR_SECONDARY 的 7 个 id 仍全部存在（M2-a 不许动顶栏）
 *   6 #btn-ai-topbar 已退役（反向钉，v2.19 B-批1 B4）+ #ai-rail-ai 替身正向钉
 *   7 新增 CSS 段零字面色值 + 无新增字号档（15/13/12/11/10px）
 *   8 ★ 有牙自证：① SHORTCUTS「命令面板」keys 变异 → 第 3 条翻红；
 *                  ② index.html 的 id="cmd-palette" 变异 → 第 1 条翻红
 *
 * 纪律（沿用 _check_v214 / _check_v215 / _check_v216_typedock 系列）：纯 Node 可跑、不启 GUI、
 *   不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return src.slice(i, j < 0 ? src.length : j);
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');

// ============================================================================
section('1. index.html 含 #cmd-palette（且落在 <body> 内、</body> 之前）');
// ============================================================================
ok(/id="cmd-palette"/.test(H), '1a index.html 含 id="cmd-palette"');
{
  const iBody = H.indexOf('<body');
  const iCmd = H.indexOf('id="cmd-palette"');
  const iEnd = H.indexOf('</body>');
  ok(iBody >= 0 && iBody < iCmd && iCmd < iEnd,
    '1b ★ #cmd-palette 在 <body> 之内、</body> 之前', 'body=' + iBody + ' cmd=' + iCmd + ' /body=' + iEnd);
  // <head> 区不许出现（CSP/4 link 被钉死，只能动 body 中段）
  const iHeadEnd = H.indexOf('</head>');
  ok(iCmd > iHeadEnd, '1c #cmd-palette 不在 <head> 区（只动 body 中段）');
}
ok(/<input id="cmd-input"[^>]*>/.test(H) && /<div id="cmd-list"[^>]*>/.test(H),
  '1d 面板含 #cmd-input 搜索框（<input>）+ #cmd-list 列表容器');
ok(/<div class="cmd-box">/.test(H), '1e 面板含 .cmd-box 本体（遮罩内层，点击其外关闭）');
hasTeeth('1a id="cmd-palette" 存在',
  (src) => /id="cmd-palette"/.test(src),
  H, H.replace('id="cmd-palette"', 'id="cmd-palette-X"'));

// ============================================================================
section('2. renderer.js：命令面板函数 + CMD_ITEMS 数据源');
// ============================================================================
['toggleCmdPalette', 'openCmdPalette', 'closeCmdPalette', 'renderCmdList'].forEach((nm) => {
  ok(new RegExp('function ' + nm + '\\(').test(R), '2 ' + nm + '() 已实现');
});
ok(/const CMD_ITEMS = \[/.test(R), '2b CMD_ITEMS 命令数据源常量存在');
ok(/const cmdPaletteEl = el\('cmd-palette'\)/.test(R) && /const cmdInputEl = el\('cmd-input'\)/.test(R)
  && /const cmdListEl = el\('cmd-list'\)/.test(R), '2c 三个 DOM 引用齐备（#cmd-palette / #cmd-input / #cmd-list）');
// 不用 openModal（共享单例弹层不可嵌套）
const CMD_REGION = sliceBetween(R, '// ===== v2.16 M2-a：命令面板（Ctrl+K，全局）=====', '// 语法参考弹层');
ok(CMD_REGION.length > 1500, '2d 命令面板区已定位', 'len=' + CMD_REGION.length);
ok(CMD_REGION.indexOf('openModal(') < 0, '2e ★ 命令面板区零 openModal（照 #insert-panel 范式，不碰共享 #modal-box 单例）');
ok(/playOpen\(cmdPaletteEl\)/.test(CMD_REGION) && /closeFloat\(cmdPaletteEl\)/.test(CMD_REGION),
  '2f 开合走 playOpen / closeFloat（与 #insert-panel 同族）');
// 命令项 run 一律判空再转调（M2-b 移走按钮后不崩）
{
  const clickCalls = CMD_REGION.match(/el\('btn-[a-z-]+'\); if \(b\) b\.click\(\)/g) || [];
  ok(clickCalls.length >= 9, '2g ★ 命令项「点按钮」一律判空再 click 转调', 'n=' + clickCalls.length);
}
// 上限 / 空态 / 聚焦
ok(/const CMD_MAX = 200;/.test(CMD_REGION), '2h 列表上限 CMD_MAX = 200（口径同 openAiRefPicker）');
ok(/没有匹配的命令/.test(CMD_REGION), '2i 无结果给空态文案「没有匹配的命令」');
ok(/cmdInputEl\.focus\(\)/.test(CMD_REGION), '2j 打开时输入框自动聚焦');
ok(/document\.body\.focus\(\)/.test(CMD_REGION), '2k 关闭后焦点交还 document.body（不滞留隐藏输入框）');
ok(/scrollIntoView\(\{ block: 'nearest' \}\)/.test(CMD_REGION), '2l ↑↓ 选中项滚动入视');
ok(/if \(e\.key === 'Tab'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); return; \}/.test(CMD_REGION),
  '2m Tab 不逃逸（preventDefault）');
ok(/e\.target === cmdPaletteEl\) closeCmdPalette\(\)/.test(CMD_REGION),
  '2n 点遮罩（.cmd-box 以外）关闭');

// ============================================================================
section('3. ★ 键位迁移三处同步（keydown / SHORTCUTS / MD_SYNTAX.memo）');
// ============================================================================
// (1) keydown：Ctrl+K → toggleCmdPalette（不限 mode，且在早退守卫之前）
const CMDBR = "if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') {";
const iCmdBr = R.indexOf(CMDBR);
const iGuard = R.indexOf('if (inInput || mod) return;');
ok(iCmdBr >= 0, '3a keydown 有 Ctrl+K 分支');
ok(iCmdBr >= 0 && iGuard > 0 && iCmdBr < iGuard,
  '3b ★ 命令面板分支落在 `if (inInput || mod) return;` 早退守卫**之前**（不被吞）',
  'cmd=' + iCmdBr + ' guard=' + iGuard);
ok(new RegExp(CMDBR.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '\\s*\\n\\s*e\\.preventDefault\\(\\);\\s*\\n\\s*toggleCmdPalette\\(\\);').test(R),
  '3c Ctrl+K 分支调 toggleCmdPalette()');
ok(!/mod && !e\.shiftKey && e\.key\.toLowerCase\(\) === 'k'[\s\S]{0,40}?isRichEdit\(\)/.test(R),
  '3d ★ Ctrl+K 命令面板**不限 mode**（分支内无 isRichEdit() 守卫）');
// (2) keydown：Ctrl+Shift+K → v215InsertLink（仅编辑态）
ok(/if \(mod && e\.shiftKey && e\.key\.toLowerCase\(\) === 'k' && isRichEdit\(\)\) \{/.test(R),
  '3e Ctrl+Shift+K 链接分支仍在，且带 isRichEdit() 守卫');
ok(/if \(mod && e\.shiftKey && e\.key\.toLowerCase\(\) === 'k' && isRichEdit\(\)\) \{[\s\S]{0,120}?v215InsertLink\(\);/.test(R),
  '3f Ctrl+Shift+K 分支体内调 v215InsertLink()');
// (3) SHORTCUTS 表：命令面板 = Ctrl K；链接 = Ctrl Shift K
const SH = sliceBetween(R, 'const SHORTCUTS = [', '];');
ok(SH.indexOf("{ keys: ['Ctrl', 'K'], label: '命令面板' }") >= 0,
  "3g ★ SHORTCUTS 含「命令面板 = Ctrl K」条");
ok(SH.indexOf("{ keys: ['Ctrl', 'Shift', 'K'], label: '链接（编辑模式）' }") >= 0,
  "3h ★ SHORTCUTS 含「链接 = Ctrl Shift K」条（旧单 Ctrl+K 链接条已消失）");
// (4) MD_SYNTAX.memo：不再含 Ctrl+K，且含 Ctrl+Shift+K
const MD = sliceBetween(R, 'const MD_SYNTAX = [', '// 行首特征 → 当前行的语法提示');
ok(MD.length > 200, '3i MD_SYNTAX 已定位', 'len=' + MD.length);
ok(MD.indexOf("memo: '选中文字后点，直接套成链接；Ctrl+Shift+K 快捷键'") >= 0,
  '3j ★ 链接项 memo 含 Ctrl+Shift+K');
ok(!/链接；Ctrl\+K 快捷键/.test(MD), '3k ★ 链接项 memo 不再含旧事实「Ctrl+K 快捷键」');
// 有牙①：SHORTCUTS「命令面板」keys 变异 → 3g 翻红
hasTeeth('3g SHORTCUTS「命令面板 = Ctrl K」',
  (src) => sliceBetween(src, 'const SHORTCUTS = [', '];').indexOf("{ keys: ['Ctrl', 'K'], label: '命令面板' }") >= 0,
  R, R.replace("{ keys: ['Ctrl', 'K'], label: '命令面板' }", "{ keys: ['Ctrl', 'Shift', 'Q'], label: '命令面板' }"));

// ============================================================================
section('4. M5-a 反向钉：#fab 退役（原 FAB_ACTIONS 12 项断言已随数据删除）');
// ============================================================================
ok(!/const FAB_ACTIONS/.test(R) && !/fabPlaceItems|fabRingCenter|syncFabItems/.test(R),
  'M5-a：renderer.js 无 FAB_ACTIONS / FAB 布局函数残留（#fab 退役）');
ok(!/\.fab-ball|\.fab-item|#fab\b|#fab-menu|#fab-mask/.test(S), 'M5-a：styles.css 无 .fab-* / #fab* 残留');
ok(H.indexOf('id="fab"') < 0 && H.indexOf('sidebar-hotzone') >= 0,
  'M5-a：index.html 无 #fab 子树且 .edge-hotzone 保留');
// ★ v2.19 收口：本条是上面三条反向钉的**配套能力替身正向钉**（原则④：反向钉必配替身）。
//   原 FAB 的 12 项动作在 v2.16 M5-a 整族退役，能力改由 Ctrl+K 命令面板 CMD_ITEMS 承接 ——
//   「零残留」只证明没留下旧壳，**不证明能力没丢**，故必须另钉「12 项条条有入口」。
//   ★ 为什么真源落这里而不是 _check_asar270.js：那份跑在 asar 快照上，快照过期（先不出包）即恒红；
//     而这是**源码侧**性质，必须每次跑都验。_check_asar270.js 侧保留产物副本（漂移时记 SKIP）。
{
  const cmdBlock = (R.match(/const CMD_ITEMS = \[[\s\S]*?\n\];/) || [''])[0];
  // 逐条可核的接替 id（不是「有面板就算数」）。mode-preview = B7 改名后的预览档入口。
  const fabCaps = ['save', 'mode-preview', 'sidebar', 'theme', 'search', 'ai', 'diary-today',
    'random', 'new-file', 'zen', 'top', 'topbar-fold'];
  const miss = fabCaps.filter((id) => cmdBlock.indexOf("id: '" + id + "'") < 0);
  ok(cmdBlock.length > 0 && miss.length === 0,
    '★ M5-a 能力替身：原 FAB 12 项动作在命令面板 CMD_ITEMS 条条有入口（能力零丢失）',
    miss.length ? '缺: ' + miss.join(',') : '12/12');
  hasTeeth('M5-a 能力替身 12 项条条有入口',
    (src) => {
      const b = (src.match(/const CMD_ITEMS = \[[\s\S]*?\n\];/) || [''])[0];
      return b.length > 0 && fabCaps.every((id) => b.indexOf("id: '" + id + "'") >= 0);
    },
    // 变异：把 B7 改名后的 mode-preview 退回旧拼写 mode-read（既证有牙，又反向钉住新名）
    R, R.replace("id: 'mode-preview'", "id: 'mode-read'"));
}

// ============================================================================
section('5. TOPBAR_SECONDARY 7 个 id 仍全部存在（M2-a 不许动顶栏）');
// ============================================================================
{
  const TOP = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'];
  const missing = TOP.filter((id) => H.indexOf('id="' + id + '"') < 0);
  ok(missing.length === 0, '★ 顶栏次级 7 个 id 在 index.html 中齐备', missing.length ? 'missing=' + missing.join(',') : 'ok');
  ok(/const TOPBAR_SECONDARY = \['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'\]/.test(R),
    '★ TOPBAR_SECONDARY 常量原样（7 项未增删）');
}

// ============================================================================
section('6. #btn-ai-topbar 已退役（反向钉，v2.19 B-批1 B4）');
// ============================================================================
{
  // v2.19 B-批1 B4：原「#btn-ai-topbar 在 #btn-theme 之前」正向顺序钉随该钮退役 → 转反向钉。
  const iAi = H.indexOf('id="btn-ai-topbar"');
  ok(iAi === -1, '★ 反向:index.html 不再出现 id="btn-ai-topbar"（顶栏 AI 钮已退役）', 'idx=' + iAi);
  // 能力替身正向钉：AI 入口三重承接仍在（index.html rail 存在）。
  ok(/id="ai-rail-ai"/.test(H), '★ 替身:index.html 仍有 #ai-rail-ai（折叠态 rail 承接入口）');
}

// ============================================================================
section('7. 新增 CSS 段：零字面色值 + 无新增字号档');
// ============================================================================
const START = '/* ===== v2.16 M2-a：命令面板';
const END = '/* ===== /v2.16 M2-a';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 400, '7a 找到 v2.16 M2-a 样式段（起止哨兵齐备）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, ''); // 剥注释
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), '7b ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
ok(/color-mix\(in srgb, var\(--text\)/.test(SEG_NC), '7c 遮罩半透明走既有 color-mix 口径（照抄同族）');
ok(/\.cmd-palette \{[\s\S]{0,220}?z-index: 45;/.test(SEG_NC), '7d z-index 45（高于 toast 40，低于 modal-mask 50）');
ok(/width: min\(560px, 92vw\);/.test(SEG_NC) && /max-height: min\(420px, 70vh\);/.test(SEG_NC),
  '7e 面板尺寸 width min(560px,92vw) / max-height min(420px,70vh)');
ok(/overflow-y: auto/.test(SEG_NC), '7f 列表区内部滚动（overflow-y:auto）');
// 字号档扫描：只许 15/13/12/11/10px
{
  const sizes = (SEG_NC.match(/font-size:\s*([0-9.]+)px/g) || []).map((s) => s.replace(/font-size:\s*/, '').replace('px', ''));
  const bad = sizes.filter((n) => ['15', '13', '12', '11', '10'].indexOf(n) < 0);
  ok(sizes.length > 0 && bad.length === 0, '7g ★ 本段零新增字号档（仅 15/13/12/11/10px）',
    'found=' + sizes.join('/') + (bad.length ? ' bad=' + bad.join(',') : ''));
}
ok(!/animation:[^;]*[0-9]+ms/.test(SEG_NC), '7h 动效时长走变量（无写死毫秒 animation）');
hasTeeth('7b 零字面色值',
  (src) => {
    const nc = sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '');
    return !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(nc);
  },
  S, S.replace('.cmd-input {', '.cmd-input { background: #123456;'));

// ============================================================================
section('8. 命令项覆盖顶栏次级动作（M2-b 移走后能力不丢）');
// ============================================================================
{
  const TOP = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'];
  const miss = TOP.filter((id) => CMD_REGION.indexOf("el('" + id + "')") < 0);
  ok(miss.length === 0, '★ 顶栏次级 7 个 id 均有对应命令项（转调 click）', miss.length ? 'missing=' + miss.join(',') : 'ok');
  ['btn-new-file', 'btn-more', 'btn-topbar-fold'].forEach((id) => {
    ok(CMD_REGION.indexOf("el('" + id + "')") >= 0, '8 命令项含 ' + id + ' 转调');
  });
  ['toggleSidebar()', 'flushThenView(', 'flushThenType(', 'toggleAiPane()', 'toggleZen()'].forEach((fn) => {
    ok(CMD_REGION.indexOf(fn) >= 0, '8 命令项含 ' + fn + ' 调用（v3.5 #43 起视图项经 flush 统一钩子）');
  });
}

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M2-a 命令面板门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
