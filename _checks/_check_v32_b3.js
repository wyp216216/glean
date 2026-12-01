/* ============================================================================
 * _check_v32_b3.js —— v3.2.0 批次三「布局与交互」专项门禁（REQ-C01~C07）
 *
 * 对应需求 #7 / #8 / #9 / #10 / #13 / #18 / #19(+#14)，验收标准真源：
 *   outputs/2026-10-21_Glean V3.2.0需求基线（19条·本轮开发入口）.md §2 批次三表
 *
 * 分段（与 commit 一一对应，逐条追加）：
 *   A  REQ-C01（#7）  日记视图不出「目录树 / 列表」两档
 *   B  REQ-C02（#8）  预览态 AI 栏会话级自动折叠（进 preview 记录 → 退出恢复，禁 persist）
 *   C  REQ-C03（#9）  mode-seg 物理迁入 md 主面板（DOM 唯一一份 + 工作台/空态隐藏 + 预览态可达）
 *   D  REQ-C04（#10） 顶栏 ☰ 退役（能力等价入口仍在：Ctrl+\ / 命令面板）
 *   E  REQ-C05（#13） AI 栏折叠钮改 expanded ↔ rail toggle
 *   F  REQ-C06（#18） 文档模式路径展示（库名/相对路径 + title 绝对路径）
 *   G  REQ-C07（#19+#14） rail 兜底不含 studio + syncStudioMain 切主区
 *   H  有牙自证（每条断言都能回答「篡改哪个表达式会让它 FAIL」）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v32_b3.js），零依赖、零副作用。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一：renderer.js / index.html 为 CRLF，切片锚一律按 LF 写（否则 indexOf 找不到 → 兜底切到文件尾）。
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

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
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const codeOnly = (s) => String(s == null ? '' : s)
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
function region(src, begin, end) { return codeOnly(regionRaw(src, begin, end)); }

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const RNC = codeOnly(R); // 剥注释求值：否定断言必须对剥注释文本生效（防「注释毒化」假绿）

// ===========================================================================
section('A. REQ-C01（#7）日记视图不出「目录树 / 列表」两档');
// ---- 原状（真源 S7）：#side-tools 只在 outline/cardwall/rel/writing/studio 隐藏，diary 不在其中，
//      于是日记视图里仍摆着两档结构视图排列钮 —— 点了既不代表当前排列，还会把用户拽走。
// ---- 新契约：只隐藏 .view-toggle 容器本身，判据恰为 v === 'diary'（其余视图一个不受影响）。
// ===========================================================================
{
  // A1 容器可被 JS 定位（无 id 就只能 querySelector，且门禁无法在静态层核）
  ok(/<div class="view-toggle" id="view-toggle">/.test(H),
    '★ .view-toggle 容器带 id（单点显隐的前提；class 书写顺序不动，_check_v29.js 的 A-P2-2 切片锚依赖 class="view-toggle" 在前）');
  // A2 容器仍只两档（不因加 id 顺手塞回入口）
  const vtStart = H.indexOf('class="view-toggle"');
  const vtBlock = vtStart < 0 ? '' : H.slice(vtStart, H.indexOf('</div>', vtStart));
  ok((vtBlock.match(/<button/g) || []).length === 2,
    '★ .view-toggle 仍只有 2 段（目录树 / 列表）—— 本条只改显隐，不新增入口',
    'n=' + (vtBlock.match(/<button/g) || []).length);
  // A3 常量就位
  ok(/const viewToggleEl = el\('view-toggle'\);/.test(R),
    'renderer 有 viewToggleEl 常量（el(\'view-toggle\') 单点定位）');
  // A4 判据恰为 diary（写成 v !== 'tree' 会把列表视图也一起藏掉 → 结构性错误）
  const sv = region(R, 'function setView(v', 'function enterTypeView'); // v3.12.7：签名 (v, opts) 前缀匹配
  ok(/if \(viewToggleEl\) viewToggleEl\.classList\.toggle\('hidden', v === 'diary' \|\| v === 'todo'\);/.test(sv),
    '★ setView 里判据恰为 v === \'diary\' || v === \'todo\'（待办视图同样无切换钮；不是 v !== \'tree\'：那样列表视图会一起消失）');
  // A5 只隐藏容器、不碰同排「搜正文」勾选与 #list 宿主（日记内容渲染进 #list，藏了就是白屏）
  ok(/listEl\.classList\.toggle\('hidden', !inListPane\)/.test(sv)
    && /const inListPane = v === 'list' \|\| v === 'diary' \|\| v === 'note' \|\| v === 'meeting';/.test(sv),
    '★ 日记仍渲染进 #list（inListPane 含 diary）—— 只藏切换钮，不动内容面板');
  ok(!/fulltext/.test(sv),
    '「搜正文」勾选不随日记视图隐藏（同排但作用域不同，不在本条范围）');

  // ---- 有牙自证（变异锚为本条新增字符串，无共锚） ----
  hasTeeth('日记/待办视图隐藏切换钮（判据 diary||todo → 任一改掉即红）',
    (src) => /viewToggleEl\.classList\.toggle\('hidden', v === 'diary' \|\| v === 'todo'\)/.test(src),
    sv, repAll(sv, "v === 'diary' || v === 'todo'", "v === 'list' || v === 'note'"));
  hasTeeth('切换钮显隐行不可缺（整行删掉即红）',
    (src) => /viewToggleEl\.classList\.toggle\('hidden'/.test(src),
    sv, repAll(sv, "if (viewToggleEl) viewToggleEl.classList.toggle('hidden', v === 'diary' || v === 'todo');", ''));
}

// ===========================================================================
section('B. REQ-C02（#8）预览态 AI 栏会话级自动折叠');
// ---- 原状（真源 S8）：AI 栏三态唯一真源 settings.aiPaneState，setAiPaneState 末端无条件 persist。
//      → 进预览若要折叠，只能调它 → 一次预览就把用户「展开」偏好永久改成 rail（跨启动污染）。
// ---- 新契约：内存态 previewAiFold 盖住持久值；临时态期间所有写入只改 cur + DOM。
//      expanded → 临时 rail；rail / hidden 原样（不强制展开）；退出预览按持久值精确恢复。
// ===========================================================================
{
  // B1 会话级载体存在（不是第二套 settings 键 —— 那是「持久化污染」的另一种写法）
  ok(/let previewAiFold = null;/.test(R),
    '★ 临时态载体是模块级内存变量 previewAiFold（不新增 settings 键：新增持久键 = 换个地方污染偏好）');
  // B2 纯函数判定：expanded → rail；rail / hidden 原样；脏值按 expanded 口径
  //   ★ 真跑一遍（new Function 注入 AI_STATE_SET 闭包值）—— 纯字符串匹配证明不了「hidden 不会被拿去做 rail」
  const foldBody = regionRaw(R, 'function previewAiFoldState(base) {', '\n}');
  const STATES = ['expanded', 'rail', 'hidden'];
  let foldFn = null;
  try {
    foldFn = new Function('AI_STATE_SET',
      'function previewAiFoldState(base) {' + foldBody + '\n}\nreturn previewAiFoldState;')(STATES);
  } catch (_) { foldFn = null; }
  ok(typeof foldFn === 'function' && foldFn('expanded') === 'rail'
    && foldFn('rail') === 'rail' && foldFn('hidden') === 'hidden' && foldFn('bogus') === 'rail',
    '★ 判定实测：expanded→rail、rail→rail、hidden→hidden、脏值→rail（不劫持 hidden、不把 rail 展开回去）',
    typeof foldFn === 'function' ? ['expanded=' + foldFn('expanded'), 'rail=' + foldFn('rail'), 'hidden=' + foldFn('hidden'), 'bogus=' + foldFn('bogus')].join(' ') : 'fn=null');
  // B3 读侧：临时态优先于持久值（顺序在 const s = settings 之前）
  const stateOf = region(R, 'function aiPaneStateOf()', 'function paintAiPaneState');
  ok(stateOf.indexOf('if (previewAiFold) return previewAiFold.cur;') >= 0
    && stateOf.indexOf('if (previewAiFold) return previewAiFold.cur;') < stateOf.indexOf('const s = settings'),
    '★ aiPaneStateOf 先判临时态再读 settings（顺序反了 = 临时折叠对 CSS/其它读点不可见）');
  // B4 写侧：临时态分支必须先于「写 settings」且自带 return（不得落到 persist）
  const setSt = region(R, 'function setAiPaneState(state)', 'function syncPreviewAiFold');
  const iFold = setSt.indexOf('if (previewAiFold) {');
  const iWrite = setSt.indexOf('settings.aiPaneState = st');
  const iPersist = setSt.indexOf("persist({ aiPaneState: st })");
  ok(iFold >= 0 && iWrite > iFold && iPersist > iWrite,
    '★ setAiPaneState 分支顺序：临时态判断 → 写 settings → persist（临时态分支内 return，走不到持久化）');
  ok(/previewAiFold\.cur = st;[\s\S]{0,40}?applyAiPaneStateNow\(st\);[\s\S]{0,20}?return;/.test(setSt),
    '★ 临时态分支：只改 cur + 落 DOM 后立刻 return（用户预览态手动展开也属临时查看）');
  // B5 DOM 落地共用同一函数（防「临时态走一套 DOM 逻辑」产生第二套三态实现）
  ok(/function applyAiPaneStateNow\(st\)/.test(R)
    && (setSt.match(/applyAiPaneStateNow\(st\);/g) || []).length >= 1
    && (region(R, 'function syncPreviewAiFold', 'function applyAiPaneState').match(/applyAiPaneStateNow\(/g) || []).length >= 2,
    '★ setAiPaneState 与 syncPreviewAiFold 共用 applyAiPaneStateNow（DOM 落地单点，避免双实现漂移）');
  // B6 红线：进出预览全程不写 settings、不 persist
  const sync = region(R, 'function syncPreviewAiFold', 'function applyAiPaneState');
  ok(!/persist\(/.test(sync) && !/settings\.aiPaneState\s*=/.test(sync),
    '★★ 预览进出零持久化：syncPreviewAiFold 内既无 persist(...) 也无 settings.aiPaneState 赋值');
  // B7 挂点：setMode 里在 mode 赋值之后调用（之前调会拿到旧 prevMode 语义、之后调则晚于布局动作）
  const sm = region(R, 'async function setMode(m)', 'function ');
  const iPrev = sm.indexOf('const prevMode = mode;');
  const iAssign = sm.indexOf('mode = m;');
  const iSync = sm.indexOf('syncPreviewAiFold(prevMode, m);');
  ok(iPrev >= 0 && iAssign > iPrev && iSync > iAssign,
    '★ setMode 顺序：记 prevMode → 赋 mode → syncPreviewAiFold（同一档内不重记）');
  // B8 幂等与恢复判据
  ok(/if \(prevMode === nextMode\) return;/.test(sync),
    '同档重复 setMode 直接返回（否则第二次进入 preview 会把已折叠的 rail 记成「进入前状态」）');
  ok(/if \(prevMode === 'preview' && previewAiFold\) \{[\s\S]{0,120}?previewAiFold = null;/.test(sync),
    '★ 只在「离开 preview」这一支恢复，且先清临时态再读持久值（顺序反了会读回临时 rail）');

  // ---- 有牙自证 ----
  hasTeeth('expanded 才折叠（rail/hidden 不得被动）',
    (src) => {
      const fn = new Function('AI_STATE_SET',
        'function previewAiFoldState(base) {' + src + '\n}\nreturn previewAiFoldState;')(STATES);
      return fn('expanded') === 'rail' && fn('rail') === 'rail' && fn('hidden') === 'hidden';
    },
    foldBody, repAll(foldBody, "b === 'expanded' ? 'rail' : b", "'rail'"));
  hasTeeth('预览进出不得 persist（插入一行 persist 即红）',
    (src) => !/persist\(/.test(src),
    sync, repAll(sync, 'previewAiFold = null;', "previewAiFold = null;\n    persist({ aiPaneState: 'rail' });"));
  hasTeeth('读侧临时态优先（删掉该行即红）',
    (src) => src.indexOf('if (previewAiFold) return previewAiFold.cur;') >= 0,
    stateOf, repAll(stateOf, 'if (previewAiFold) return previewAiFold.cur;', ''));
}

// ===========================================================================
section('C. REQ-C03（#9）mode-seg 整块迁入主区文档工具条');
// ---- 原状（真源 S9）：#mode-seg 在 .tb-left；预览态 body.reader-clean 下 #topbar 整条
//      max-height:0 + visibility:hidden → 三钮在预览态**实际不可达**（唯一出口是 #zen-bar）。
// ---- 新契约：整块（含三钮 id 与 .mode-thumb）物理迁入 #reader-wrap > #doc-toolbar；
//      无文档 / 工作台五视图 / zen 态隐藏；其余（含预览态）显示 → 缺陷由结构本身修掉。
// ===========================================================================
{
  // C1 物理位置：#doc-toolbar 是 #reader-wrap 的直系子项，且在 #reader 之前（flex column 首行）
  const rw = regionRaw(H, '<main id="reader-wrap">', '<main id="reader">');
  ok(rw.indexOf('id="doc-toolbar"') >= 0,
    '★ #doc-toolbar 在 #reader-wrap 内、#reader 之前（flex column 首行：工具条 flex:none + #reader flex:1）');
  ok(rw.indexOf('id="mode-seg"') >= 0 && rw.indexOf('id="mode-seg"') > rw.indexOf('id="doc-toolbar"'),
    '★ #mode-seg 整块落在 #doc-toolbar 之内（不是散落成兄弟节点）');
  // C2 顶栏已无三档（含任何一区）—— 必须在**剥 HTML 注释**后判：注释里提到旧位置不等于元素还在
  const hNoCmt = H.replace(/<!--[\s\S]*?-->/g, '');
  ok(regionRaw(hNoCmt, '<div id="topbar"', '<div id="shell-row"').indexOf('id="mode-seg"') < 0,
    '★ #topbar 内已无 #mode-seg（剥注释后判，不是复制双份：DOM 只有一处）');
  ok((H.match(/id="mode-seg"/g) || []).length === 1,
    'DOM 里 #mode-seg 恰 1 份（双份会造成状态双源：syncModeSeg 只认 modeSegEl 一个引用）');
  // C3 三钮 id / thumb 随块搬（id 不变 → renderer 零改动）
  ['btn-mode-edit', 'btn-mode-preview', 'btn-mode-markdown'].forEach((id) => {
    ok(rw.indexOf('id="' + id + '"') >= 0, '#doc-toolbar 内含 ' + id + '（id 未改名 → syncModeSeg / 事件绑定零改动）');
  });
  ok(/class="mode-thumb"/.test(rw), '.mode-thumb 滑块随块搬入工具条（三档滑动体的几何参照仍是 .mode-seg）');
  // C4 显隐判据：无文档 / 工作台五视图 / zen 三条件齐备
  const sync = region(R, 'function syncDocToolbar()', 'let modeInFlight');
  ok(/!currentRel \|\| zenActive\(\) \|\| DOC_TOOLBAR_HIDE_VIEWS\.indexOf\(view\) >= 0/.test(sync),
    '★ 隐藏判据三条件齐备：无文档 / zen 态 / 工作台族视图');
  ok(/const DOC_TOOLBAR_HIDE_VIEWS = \['outline', 'cardwall', 'rel', 'writing', 'studio'\];/.test(R),
    '工作台五视图清单与 setView 的 side-tools 隐藏集合同源（大纲 / 卡片墙 / 关系图 / 写作台 / 创作工作台）');
  // C5 调用点：updateOverview 顶部（视图/模式/开关文档/zen 全过它）+ refresh（删除文档等不经过 updateOverview 的路径）
  const uo = region(R, 'function updateOverview()', '// §E8 生命周期');
  ok(uo.indexOf('syncDocToolbar();') >= 0
    && uo.indexOf('syncDocToolbar();') < uo.indexOf('if (!overviewEl) return;'),
    '★ updateOverview 顶部调用（在早退之前：overviewEl 缺失时工具条也要判）');
  ok(/syncDocToolbar\(\);\s*\n\s*renderTypeOps\(\);/.test(R),
    'refresh() 内也补一次（删除当前文档 / 切库 / 外部变更不经过 updateOverview）');
  // C6 预览态可达（结构层）：reader-clean 收的是 #topbar，工具条不在其中 → 天然可达；CSS 还给了可见性兜底
  const css = S;
  ok(/body\.reader-clean #topbar \{[\s\S]{0,200}?visibility: hidden;/.test(css),
    '前提仍在：body.reader-clean 把 #topbar 整条收掉（这正是原缺陷的根因）');
  ok(/body\.reader-clean \.doc-toolbar \{[^}]*padding:/.test(css) && !/body\.reader-clean \.doc-toolbar \{[^}]*display: none/.test(css),
    '★ 阅读态零 chrome 下工具条**不被隐藏**（只压薄 + 降透明度，悬停恢复）→ 三钮在预览态可达');
  ok(/\.doc-toolbar \{[\s\S]{0,160}?flex: none;/.test(css),
    '.doc-toolbar flex:none（不参与伸缩；#reader flex:1 吃剩余高度，故正文不被挤变形）');

  // ---- 有牙自证 ----
  hasTeeth('工具条隐藏判据需三条件齐（删掉 zen 一支即红）',
    (src) => /!currentRel \|\| zenActive\(\) \|\| DOC_TOOLBAR_HIDE_VIEWS\.indexOf\(view\) >= 0/.test(src),
    sync, repAll(sync, 'zenActive() || ', ''));
  hasTeeth('mode-seg 单份（复制一份到顶栏即红）',
    (src) => (src.match(/id="mode-seg"/g) || []).length === 1 && regionRaw(src, '<main id="reader-wrap">', '<main id="reader">').indexOf('id="doc-toolbar"') >= 0,
    H, H.replace('<div class="tb-mid">', '<div id="mode-seg" class="mode-seg"></div>\n    <div class="tb-mid">'));
  hasTeeth('阅读态不得隐藏工具条（写成 display:none 即红）',
    (src) => /body\.reader-clean \.doc-toolbar \{[^}]*padding:/.test(src) && !/body\.reader-clean \.doc-toolbar \{[^}]*display: none/.test(src),
    css, repAll(css, 'body.reader-clean .doc-toolbar { padding: 4px 14px 0; opacity: .72; }', 'body.reader-clean .doc-toolbar { display: none; }'));
}

// ===========================================================================
section('D. REQ-C04（#10）顶栏 ☰ 侧栏折叠钮退役（能力等价入口保留）');
// ---- 原状（真源 S10）：#tb-sidebar-toggle = 三档循环（0/1/2 + persist）的顶栏入口。
// ---- 新契约：钮退役；能力等价入口仍在 = Ctrl+\ / 命令面板「侧栏 三档切换」/ rail 选中标签 /
//      热区临时预览；toggleSidebar() 本体与快捷键路径一字不动。
// ===========================================================================
{
  const hNoCmt = H.replace(/<!--[\s\S]*?-->/g, '');
  // D1 DOM 零残留（剥注释后判，防「注释里提到旧 id」被误判成还在）
  ok(hNoCmt.indexOf('id="tb-sidebar-toggle"') < 0,
    '★ #tb-sidebar-toggle 已从 index.html 退役（剥注释后零残留）');
  // D2 JS 侧监听与常量零残留（删钮不删码 = 死锚点，下一个人会以为还有入口）
  ok(RNC.indexOf('tbSidebarToggleEl') < 0,
    '★ renderer 内 tbSidebarToggleEl 常量与监听零残留（不是「删了钮留着监听」）');
  // D3 能力等价入口仍在：Ctrl+\ 分支 + 命令面板项 + toggleSidebar 本体
  ok(/if \(e\.shiftKey\) toggleTopbar\(\);\s*else toggleSidebar\(\);/.test(R),
    '★ Ctrl+\\ 三档循环分支仍在（唯一键盘入口）');
  ok(/\{ id: 'sidebar',[\s\S]{0,160}?run: \(\) => toggleSidebar\(\)/.test(R),
    '★ 命令面板「侧栏 三档切换」项仍在（run → toggleSidebar）');
  ok(/function toggleSidebar\(\) \{[\s\S]{0,200}?const next = \(sidebarLevelOf\(\) \+ 1\) % 3;/.test(R),
    '★ toggleSidebar 本体零改动（仍 (level+1)%3 + persist 两键）');
  // D4 死 CSS 清零（#topbar .tb-ic 的唯一使用者就是该钮）
  const sNoCmt = S.replace(/\/\*[\s\S]*?\*\//g, '');
  ok(!/#topbar \.tb-ic \{/.test(sNoCmt),
    '★ #topbar .tb-ic 样式规则随钮退役删除（不留死 CSS）');

  // ---- 有牙自证 ----
  hasTeeth('☰ 退役（把钮注回 HTML 即红）',
    (src) => src.replace(/<!--[\s\S]*?-->/g, '').indexOf('id="tb-sidebar-toggle"') < 0,
    H, H.replace('<button id="btn-remove-lib"', '<button id="tb-sidebar-toggle" class="tb-ic">☰</button>\n      <button id="btn-remove-lib"'));
  hasTeeth('Ctrl+\\ 入口不可丢（删掉 else toggleSidebar 即红）',
    (src) => /if \(e\.shiftKey\) toggleTopbar\(\);\s*else toggleSidebar\(\);/.test(src),
    R, repAll(R, 'else toggleSidebar();', 'else {}'));
}

// ===========================================================================
section('F. REQ-C06（#18）文档模式展示「库名/相对路径」+ title 绝对路径');
// ---- 原状（真源 S18）：#status-file 只显示相对路径、title 也只是相对路径 → 用户不知道这篇在哪个库。
// ---- 新契约：底栏「库名/相对路径」；title 补全为「库绝对路径 + 相对路径」；长路径 CSS 省略已有。
// ===========================================================================
{
  // F1 库元信息模块态（唯一数据源，只由 refresh() 的 treeRes.library 写）
  ok(/let libMeta = \{ name: '', path: '' \};/.test(R),
    '★ 库名/绝对路径的真源是模块态 libMeta（不另调一次 IPC、不新造统计口径）');
  ok(/libMeta = \{ name: lib\.name \|\| '', path: lib\.path \|\| '' \};/.test(R)
    && /libMeta = \{ name: '', path: '' \};/.test(R),
    '★ refresh() 两个分支都写 libMeta（有库 → 同步；无库 → 清空，不残留上一个库的路径）');
  // F2 底栏文案判据：库名/相对路径
  ok(/const fileLabel = rel \? \(libMeta\.name \? libMeta\.name \+ '\/' \+ rel : rel\) : '—';/.test(R),
    '★ 底栏展示「库名/相对路径」（无库名回落纯相对路径；无文档回落 —）');
  // F3 title 绝对路径
  ok(/statusFileEl\.title = rel \? \(absPathOf\(rel\) \|\| rel\) : '';/.test(R),
    '★ title 补全为绝对路径（库路径缺失时回落相对路径，不显示空 title）');
  // F4 absPathOf 纯函数真跑：Windows / POSIX / 尾分隔符 / 空入参
  const absBody = regionRaw(R, 'function absPathOf(rel) {', '\n}');
  const mkAbs = (meta) => {
    try {
      return new Function('libMeta', 'function absPathOf(rel) {' + absBody + '\n}\nreturn absPathOf;')(meta);
    } catch (_) { return null; }
  };
  const winAbs = mkAbs({ name: 'L', path: 'D:\\notes\\lib' });
  const posixAbs = mkAbs({ name: 'L', path: '/home/u/lib' });
  const noPath = mkAbs({ name: 'L', path: '' });
  ok(typeof winAbs === 'function'
    && winAbs('a/b.md') === 'D:\\notes\\lib\\a\\b.md'
    && winAbs('a.md') === 'D:\\notes\\lib\\a.md',
    '★ Windows 路径实测：反斜杠基路径 + 斜杠相对路径 → 统一反斜杠绝对路径（不会拼出「D:\\notes\\lib/a.md」）',
    typeof winAbs === 'function' ? winAbs('a/b.md') : 'fn=null');
  ok(typeof posixAbs === 'function' && posixAbs('x/y.md') === '/home/u/lib/x/y.md',
    '★ POSIX 路径实测：斜杠基路径不引入反斜杠', typeof posixAbs === 'function' ? posixAbs('x/y.md') : 'fn=null');
  ok(typeof posixAbs === 'function' && posixAbs('x.md') === '/home/u/lib/x.md',
    '★ 基路径尾部分隔符被吸收（不会拼出 //）', typeof posixAbs === 'function' ? posixAbs('x.md') : 'fn=null');
  ok(typeof noPath === 'function' && noPath('a.md') === '',
    '★ 无库路径 → 空串（updateStatus 里回落相对路径，不会显示一个孤零零的分隔符）');
  // F5 长路径省略 + title 兜底（CSS 已有，防止有人顺手删掉）
  ok(/#status-file \{ max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; \}/.test(S),
    '★ #status-file 长路径 CSS 省略在场（max-width 45% + ellipsis），title 作完整路径兜底');

  // ---- 有牙自证 ----
  hasTeeth('底栏必须带库名前缀（去掉前缀即红）',
    (src) => /libMeta\.name \? libMeta\.name \+ '\/' \+ rel : rel/.test(src),
    R, repAll(R, "const fileLabel = rel ? (libMeta.name ? libMeta.name + '/' + rel : rel) : '—';", "const fileLabel = rel || '—';"));
  hasTeeth('绝对路径拼接（把 sep 逻辑删成裸 + 即红）',
    (src) => {
      try {
        const f = new Function('libMeta', 'function absPathOf(rel) {' + src + '\n}\nreturn absPathOf;')({ name: 'L', path: 'D:\\notes\\lib' });
        return f('a/b.md') === 'D:\\notes\\lib\\a\\b.md';
      } catch (_) { return false; }
    },
    absBody, repAll(absBody, "return base.replace(/[\\\\/]+$/, '') + sep + rel.replace(/[\\\\/]+/g, sep);", "return base + rel;"));
}

// ===========================================================================
section('G. REQ-C07（#19+#14）studio 日常不显示 + 点 studio 切主区');
// ---- 原状（真源 S14/S15）：railTabsForRender 对未声明场景的库回落**全量 12 项池**（含 studio）；
//      syncStudioMain 要求 !currentRel 才接主区 → 已打开文档时点 studio「没反应」。
// ---- 新契约：兜底改 daily 场景集（池内已剔 studio）；studio 优先接管主区并暂存/恢复 currentRel；
//      RAIL_TABS 池 12 项不动（5 处计数门禁不破）。
// ===========================================================================
{
  // G1 兜底不再是全量池
  ok(/if \(!hasSession && !declared\) return railDefaultTabs\(\);/.test(R),
    '★ 未声明场景的库 → railDefaultTabs()（不再 return RAIL_TABS 全量池 = #19 根因）');
  ok(/function railDefaultTabs\(\) \{[\s\S]{0,260}?sceneRailTabIds\('daily'\)/.test(R),
    '★ 缺省集 = daily 场景集（railOrder − railHidden；池内已剔除 studio / meetings）');
  ok(/return out\.length \? out : railDefaultTabs\(\);/.test(R),
    '★ 场景表损坏时的兜底同样不是全量池（否则「复活」全部标签）');
  // G2 池本身不动（5 处 12 计数门禁的真源）
  const pool = regionRaw(R, 'const RAIL_TABS = [', '];');
  ok((pool.match(/\{ id: '/g) || []).length === 13,
    '★ RAIL_TABS 池仍 12 项（REQ #19 只收窄「渲染集」，不动池；v3.5 #3 池 12 → 13；v3.10 删 note → 12）',
    'n=' + (pool.match(/\{ id: '/g) || []).length);
  // G3 syncStudioMain：view === 'studio' 优先接管（不看 currentRel）
  const ssm = region(R, 'function syncStudioMain()', '// ---------- 卡片编辑器');
  ok(/if \(view === 'studio'\) \{[\s\S]{0,160}?studioBodyEl\.classList\.remove\('hidden'\)/.test(ssm),
    '★ view === \'studio\' 时无条件接管主区（原判据 && !currentRel = 已打开文档时点了没反应）');
  ok(/if \(currentRel\) studioStashRel = currentRel;/.test(ssm),
    '★ 进 studio 暂存当前文档路径（返回锚点）');
  ok(ssm.indexOf('const back = studioStashRel;') >= 0
    && /if \(!currentRel && backAlive\) \{ currentRel = back; renderCurrent\(\)/.test(ssm),
    '★ 离开 studio 时若 currentRel 被清空 → 用暂存值回填并重渲（返回路径清晰）');
  // v3.2 审查整改（清单 #1 · 必须修复）：回填前先校验暂存路径**仍在本库 flatFiles 内**。
  //   原实现只看 `!currentRel && back` → studio 里删掉该文档 / 切库后回来，会把一条不存在的路径
  //   塞回 currentRel（保存链 / 状态栏 / AI 作用域全指向不存在的文件）。
  //   方案 a 一处收口（不采纳 switchLibrary/deleteEntry 双清理点：清理点会随路径增加而漏）。
  ok(/const backAlive = !!back && flatFiles\.some\(\(f\) => f\.rel === back\);/.test(ssm),
    '★ 回填前校验路径仍在库内（无效即丢弃，studioStashRel 已置 null 不回填）');
  ok(ssm.indexOf('if (!currentRel && back) {') < 0,
    '★ 反向钉：裸 `!currentRel && back` 的回填形态不得残留（只许走 backAlive）');
  ok(/contentEl\.classList\.add\('hidden'\);/.test(ssm) && /editorEl\.classList\.add\('hidden'\);/.test(ssm),
    '★ 接管时正文 / 编辑器一并让位（不与 studio 内容打架）');

  // ---- 有牙自证 ----
  hasTeeth('兜底不得回到全量池（改回 RAIL_TABS 即红）',
    (src) => /if \(!hasSession && !declared\) return railDefaultTabs\(\);/.test(src),
    R, repAll(R, 'if (!hasSession && !declared) return railDefaultTabs();', 'if (!hasSession && !declared) return RAIL_TABS;'));
  hasTeeth('studio 接管不看 currentRel（加回 && !currentRel 即红）',
    (src) => /if \(view === 'studio'\) \{/.test(src),
    ssm, repAll(ssm, "if (view === 'studio') {", "if (view === 'studio' && !currentRel) {"));
  hasTeeth('回填前校验路径存在（变异：删掉存在性校验即红）',
    (src) => /const backAlive = !!back && flatFiles\.some\(\(f\) => f\.rel === back\);/.test(src)
      && src.indexOf('if (!currentRel && back) {') < 0,
    ssm, repAll(ssm, 'const backAlive = !!back && flatFiles.some((f) => f.rel === back);', 'const backAlive = !!back;'));
}

// ===========================================================================
section('E. REQ-C05（#13）rail ✦ 改 expanded ↔ rail 真 toggle');
// ---- 原状（真源 S13）：两个钮不同屏、各单向 —— expanded 只有 #ai-collapse（→ rail），
//      rail 只有 ✦（#ai-rail-ai）/ »（#ai-expand）（→ expanded）。同一件事两套语义两个元素。
// ---- 新契约：✦ 变状态驱动 toggle（expanded → rail / 其余 → expanded）；#ai-collapse 保持单向 → rail
//      （expanded 态唯一可见方向）；rail 其它入口（» / 💬 / ⚡）仍是单向 expanded，不在本条范围。
// ===========================================================================
{
  const rail = region(R, "const railAi = el('ai-rail-ai');", "const railExpand");
  // E1 状态驱动 toggle（不是又写死一个方向）
  ok(/aiPaneStateOf\(\) === 'expanded' \? 'rail' : 'expanded'/.test(rail),
    '★ rail ✦ 判据 = 状态驱动 toggle（aiPaneStateOf() === \'expanded\' ? \'rail\' : \'expanded\'）');
  // E2 真跑：三态输入 → 目标态（expanded→rail / rail→expanded / hidden→expanded）
  const exprMatch = rail.match(/(aiPaneStateOf\(\) === 'expanded' \? 'rail' : 'expanded')/);
  let toggleFn = null;
  try {
    toggleFn = new Function('aiPaneStateOf', 'return ' + exprMatch[1] + ';');
  } catch (_) { toggleFn = null; }
  ok(typeof toggleFn === 'function'
    && toggleFn(() => 'expanded') === 'rail'
    && toggleFn(() => 'rail') === 'expanded'
    && toggleFn(() => 'hidden') === 'expanded',
    '★ toggle 实测：expanded → rail、rail → expanded、hidden → expanded（hidden 点 ✦ 仍能叫回面板）',
    typeof toggleFn === 'function' ? ['expanded→' + toggleFn(() => 'expanded'), 'rail→' + toggleFn(() => 'rail'), 'hidden→' + toggleFn(() => 'hidden')].join(' ') : 'fn=null');
  // E3 写入口仍是 setAiPaneState（不新开写入路径、不绕过持久化）
  ok(/setAiPaneState\(aiPaneStateOf\(\) === 'expanded' \? 'rail' : 'expanded'\)/.test(rail)
    && !/persist\(/.test(rail),
    '★ 仍只经 setAiPaneState 写入（无新 persist 路径）→ 折叠/展开持久化语义与 v2.16 一致');
  // E4 #ai-collapse 保持单向（expanded 态唯一可见方向）
  ok(/el\('ai-collapse'\)\.addEventListener\('click', \(\) => \{ closeAiPlusMenu\(\); setAiPaneState\('rail'\); \}\)/.test(R),
    '#ai-collapse 仍单向 → rail（不改判：它是 expanded 态唯一可见的折叠方向）');
  // E5 不在本条范围：» / 💬 / ⚡ 仍单向 expanded（防止「顺手全改 toggle」扩散到未验收的交互）
  ok(/if \(railExpand\) railExpand\.addEventListener\('click', \(\) => setAiPaneState\('expanded'\)\);/.test(R)
    && /if \(railQa\) railQa\.addEventListener\('click', \(\) => setAiPaneState\('expanded'\)\);/.test(R)
    && /if \(railQuick\) railQuick\.addEventListener\('click', \(\) => setAiPaneState\('expanded'\)\);/.test(R),
    '» / 💬 / ⚡ 保持单向 expanded（本批只改 ✦ 一枚，其余入口语义不动）');

  // ---- 有牙自证 ----
  hasTeeth('✦ toggle 判据（把 rail 写成 expanded 即退化为单向）',
    (src) => /aiPaneStateOf\(\) === 'expanded' \? 'rail' : 'expanded'/.test(src),
    rail, repAll(rail, "? 'rail' : 'expanded'", "? 'expanded' : 'expanded'"));
  hasTeeth('✦ 必须经 setAiPaneState（直接改 settings 即红）',
    (src) => /setAiPaneState\(aiPaneStateOf\(\)/.test(src),
    rail, repAll(rail, 'setAiPaneState(aiPaneStateOf()', '((settings.aiPaneState = aiPaneStateOf(), null), (0, aiPaneStateOf()'));
}

console.log('\n========================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('\n失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
