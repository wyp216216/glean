/* ============================================================================
 * _check_v216_rail.js —— v2.16 M3-a「侧栏三级折叠（卡片列 → 48px 首字圆标条 → 全隐藏）」专项门禁
 *
 * 覆盖（派单稿 §3/§5）：
 *   A 状态模型：settings.sidebarLevel ∈ 0|1|2 + sidebarCollapsed 派生（名字仍在）；老配置迁移；
 *     sidebarLevelOf() 兜底；main.js 默认 sidebarLevel:0（不改 sidebarCollapsed 声明）
 *   B applyCollapse：body.sidebar-rail ⇔ level 1 / body.sidebar-collapsed ⇔ level 2；
 *     旧「列表条」sidebar-listbar + SIDEBAR_LISTBAR_VIEWS 已删净；AI 停靠尾行逐字保留
 *   C toggleSidebar：三档循环 (level+1)%3 + persist 两键（入口 = #tb-sidebar-toggle / Ctrl+\）；
 *     #btn-sb-restore 的 » = 「恢复完整」→ 固定回 level 0（不调 toggleSidebar）；仅 level 1 显示
 *   D 圆标条：#rail-dots 空容器在 #type-dock 之后；renderRailDots()：.doc-dot / .on / .g /
 *     railDotTitle 三件套 / 点击复用 openFile；容器 overflow-y:auto
 *   E CSS 段：zero 字面色值 / 只用既有字号档 / #type-dock DOM 结构未动 / M6 R4 起 body.side-tools-folded 折叠机制已全删（反向钉）
 *   F 文案同步：SHORTCUTS + FAB_ACTIONS（仍 12 项）+ 两处 title；--sidebar-w 已按 M3-b 收窄为 264px
 *   G ★ 有牙自证（多处，原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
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
const M = readSrc('main.js');
// 判据只看「声明」不看「注释」——留痕注释里出现的 sidebar-listbar 属正当记录（派单稿 §1.3 要求写）
const jsNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');

// ============================================================================
section('A. 状态模型：sidebarLevel 三档 + sidebarCollapsed 派生 + 老配置迁移');
// ============================================================================
ok(/sidebarLevel: 0,/.test(R), 'A1 renderer settings 默认含 sidebarLevel: 0（init 前访问安全）');
ok(/sidebarLevel: 0,/.test(M), 'A2 main.js defaults 含 sidebarLevel: 0（不改 sidebarCollapsed 的声明）');
ok(/sidebarCollapsed: false,/.test(M), 'A3 main.js 仍声明 sidebarCollapsed（名字不许删：_check_asar* 的 /sidebarCollapsed/ 依赖）');
const MIG_RE = /if \(settings\.sidebarLevel !== 0 && settings\.sidebarLevel !== 1 && settings\.sidebarLevel !== 2\) \{[\s\S]{0,220}?settings\.sidebarLevel = settings\.sidebarCollapsed \? 2 : 0;[\s\S]{0,120}?\}/;
ok(MIG_RE.test(R), 'A4 ★ init 迁移：老配置（无 sidebarLevel）→ sidebarCollapsed true=2 / false=0');
ok(/settings\.sidebarCollapsed = settings\.sidebarLevel === 2;/.test(R), 'A5 ★ sidebarCollapsed 派生量回填 = (level === 2)');
ok(/function sidebarLevelOf\(\) \{[\s\S]{0,200}?\(lv === 0 \|\| lv === 1 \|\| lv === 2\) \? lv : \(settings\.sidebarCollapsed \? 2 : 0\)/.test(R),
  'A6 sidebarLevelOf() 兜底（非法值回落布尔派生，防未归一路径）');
// ★ 迁移必须在 main.js 读文件处做：defaults 已含 sidebarLevel:0，renderer 侧永远看不到「缺失」
const MAIN_MIG = /const raw = JSON\.parse\(fs\.readFileSync\(settingsFile\(\), 'utf-8'\)\);[\s\S]{0,500}?if \(raw && raw\.sidebarLevel !== 0 && raw\.sidebarLevel !== 1 && raw\.sidebarLevel !== 2\) \{[\s\S]{0,200}?raw\.sidebarLevel = raw\.sidebarCollapsed \? 2 : 0;/;
ok(MAIN_MIG.test(M), 'A7 ★ main.js loadSettings 老配置迁移（defaults 遮蔽缺失键的根因修复点）');
ok(/raw\.sidebarCollapsed = raw\.sidebarLevel === 2;/.test(M), 'A8 main.js 回填派生量 sidebarCollapsed = (level === 2)');
hasTeeth('A7 main.js 迁移',
  (src) => MAIN_MIG.test(src),
  M, M.replace('raw.sidebarLevel = raw.sidebarCollapsed ? 2 : 0;', 'raw.sidebarLevel = 0;'));
hasTeeth('A4 迁移映射',
  (src) => MIG_RE.test(src),
  R, R.replace('settings.sidebarLevel = settings.sidebarCollapsed ? 2 : 0;', 'settings.sidebarLevel = 0;'));

// ============================================================================
section('B. applyCollapse：三档 = sidebar-rail / sidebar-collapsed；旧「列表条」删净');
// ============================================================================
const AC = sliceBetween(R, 'function applyCollapse() {', '\n}');
ok(/document\.body\.classList\.toggle\('sidebar-rail', level === 1\);/.test(AC),
  'B1 ★ level 1 ⇔ body.sidebar-rail');
ok(/document\.body\.classList\.toggle\('sidebar-collapsed', level === 2\);/.test(AC),
  'B2 ★ level 2 ⇔ body.sidebar-collapsed（语义与现状一致）');
ok(jsNC(R).indexOf('sidebar-listbar') < 0 && !/SIDEBAR_LISTBAR_VIEWS/.test(jsNC(R)),
  'B3 ★ 旧「列表条」分支与 SIDEBAR_LISTBAR_VIEWS 已从 renderer.js 删净（被圆标条取代；注释留痕不算）');
ok(cssNC(S).indexOf('sidebar-listbar') < 0 && htmlNC(H).indexOf('sidebar-listbar') < 0,
  'B4 ★ styles.css / index.html 零 sidebar-listbar 声明/属性残留（注释留痕不算）');
ok(/document\.body\.classList\.toggle\('topbar-collapsed', !!settings\.topbarCollapsed\);/.test(AC),
  'B5 topbar-collapsed 分支保留（不受侧栏改档影响）');
// v2.16 M5-b1：原 B6「AI 停靠尾行」随 AI 停靠态退役删除（锚点 paintAiDockRect/aiDock 已不存在）；
//   原 B8/B9（aiDockLeftInset / body.sidebar-collapsed.ai-dock-left）同批删除。新三态门禁见 _check_v211.js（整文件重写）。
ok(!/aiDock|aiDockLeftInset|paintAiDockRect/.test(jsNC(R)),
  'M5-b1 ★ renderer.js 无 AI 停靠残留（原 B6 锚点消失；#ai-pane 改 flex 一等栏）');
ok(!/\.ai-dock-left|\.ai-dock-right|\.ai-dock-preview/.test(cssNC(S)),
  'M5-b1 ★ styles.css 无 AI 停靠残留（原 B9 锚点消失）');
ok(/if \(btnSbRestore\) btnSbRestore\.classList\.toggle\('hidden', level !== 1\);/.test(AC),
  'B7 ★ #btn-sb-restore 仅 level 1 显示（设计稿「保留为图标条态 » 钮」）');
hasTeeth('B1 rail ⇔ level 1',
  (src) => /document\.body\.classList\.toggle\('sidebar-rail', level === 1\);/.test(src),
  R, R.replace("document.body.classList.toggle('sidebar-rail', level === 1);", "document.body.classList.toggle('sidebar-listbar', level === 1);"));
hasTeeth('B3 列表条删净',
  (src) => {
    const nc = jsNC(src);
    return !/SIDEBAR_LISTBAR_VIEWS/.test(nc) && nc.indexOf('sidebar-listbar') < 0;
  },
  R, R.replace('function sidebarLevelOf() {', "const SIDEBAR_LISTBAR_VIEWS = ['list'];\nfunction sidebarLevelOf() {"));
hasTeeth('M5-b1 无 AI 停靠残留',
  (src) => !/aiDock|aiDockLeftInset|paintAiDockRect/.test(jsNC(src)),
  R, R + "\nconst aiDock = null;");

// ============================================================================
section('C. toggleSidebar：三档循环 + persist 两键');
// ============================================================================
const TG = sliceBetween(R, 'function toggleSidebar() {', '\n}');
ok(/const next = \(sidebarLevelOf\(\) \+ 1\) % 3;/.test(TG), 'C1 ★ 三档循环 (level + 1) % 3');
ok(/persist\(\{ sidebarLevel: next, sidebarCollapsed: next === 2 \}\);/.test(TG),
  'C2 ★ persist 同时落 sidebarLevel 与派生 sidebarCollapsed');
ok(/applyCollapse\(\);/.test(TG), 'C3 仍走 applyCollapse（收口不变；syncFabItems 调用已随 #fab 退役）');
// v2.16 M3-a 修（team-lead 裁定）：入口分流 —— #tb-sidebar-toggle / Ctrl+\ 走三档循环；
//   #btn-sb-restore 的 » = 「恢复完整」，固定回 level 0（点击不得再进 level 2）
const eTb = /if \(tbSidebarToggleEl\) tbSidebarToggleEl\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); toggleSidebar\(\); \}\);/.test(R);
const eKey = /if \(e\.shiftKey\) toggleTopbar\(\);\s*else toggleSidebar\(\);/.test(R);
// #btn-sb-restore 监听体（从 addEventListener 到 syncFabItems(); });）
const RESTORE_BODY = (R.match(/if \(btnSbRestore\) btnSbRestore\.addEventListener\('click'[\s\S]*?applyCollapse\(\);\s*\}\);/) || [''])[0];
ok(eTb && eKey, 'C4a ★ #tb-sidebar-toggle 与 Ctrl+\\ 走三档循环（只调 toggleSidebar()）', 'tb=' + eTb + ' key=' + eKey);
ok(RESTORE_BODY.length > 50 && /persist\(\{ sidebarLevel: 0, sidebarCollapsed: false \}\);/.test(RESTORE_BODY),
  'C4b ★ #btn-sb-restore 点击 = 回 level 0（persist sidebarLevel:0 + 派生 sidebarCollapsed:false 同时写）');
ok(RESTORE_BODY.length > 50 && RESTORE_BODY.indexOf('toggleSidebar()') < 0,
  'C5 ★ #btn-sb-restore 监听体内零 toggleSidebar()（脱离三档循环 —— 点「展开」不再「消失」）',
  'len=' + RESTORE_BODY.length);
hasTeeth('C1 三档循环',
  (src) => /const next = \(sidebarLevelOf\(\) \+ 1\) % 3;/.test(src),
  R, R.replace('const next = (sidebarLevelOf() + 1) % 3;', 'const next = settings.sidebarCollapsed ? 0 : 2;'));
hasTeeth('C4b » 回 level 0',
  (src) => (src.match(/if \(btnSbRestore\) btnSbRestore\.addEventListener\('click'[\s\S]*?applyCollapse\(\);\s*\}\);/) || [''])[0].indexOf('sidebarLevel: 0') >= 0,
  R, R.replace('persist({ sidebarLevel: 0, sidebarCollapsed: false }); // 派生量必须同时写（applyCollapse 依赖）',
    'persist({ sidebarLevel: (sidebarLevelOf() + 1) % 3, sidebarCollapsed: (sidebarLevelOf() + 1) % 3 === 2 });'));
hasTeeth('C5 » 脱离循环',
  (src) => {
    const b = (src.match(/if \(btnSbRestore\) btnSbRestore\.addEventListener\('click'[\s\S]*?applyCollapse\(\);\s*\}\);/) || [''])[0];
    return b.length > 50 && b.indexOf('toggleSidebar()') < 0;
  },
  R, R.replace("  persist({ sidebarLevel: 0, sidebarCollapsed: false }); // 派生量必须同时写（applyCollapse 依赖）", "  persist({ sidebarLevel: 0, sidebarCollapsed: false }); // 派生量必须同时写（applyCollapse 依赖）\n  toggleSidebar();"));

// ============================================================================
section('D. 圆标条：#rail-dots 容器 + renderRailDots()');
// ============================================================================
const iDock = H.indexOf('<div id="type-dock" class="type-dock"></div>');
const iRail = H.indexOf('<div id="rail-dots" class="rail-dots"></div>');
const iRestore = H.indexOf('id="btn-sb-restore"');
ok(iDock >= 0 && iRail > iDock, 'D1 ★ index.html：#rail-dots 空容器在 #type-dock 之后（#sidebar 内）', 'dock=' + iDock + ' rail=' + iRail);
ok(iRestore > iRail, 'D2 #btn-sb-restore 排在 #rail-dots 之后（DOM 序不变）');
const RR = sliceBetween(R, 'function renderRailDots() {', '\n}\n');
ok(/function renderRailDots\(\) \{/.test(R), 'D3 renderRailDots() 已实现');
ok(/if \(!railDotsEl\) return;/.test(RR), 'D4 ★ 空容器守卫（index.html 未挂载 / vm stub 缺容器 → 静默不抛）');
ok(/const shown = items\.filter\(\(it\) => matchesFilters\(it, kw\)\);/.test(RR),
  'D5 ★ 显示集口径 = items + matchesFilters（与 #list 同一口径）');
ok(/dot\.className = 'doc-dot' \+ \(it\.file === currentRel \? ' on' : ''\);/.test(RR),
  'D6 ★ .on = 当前文档（currentRel）');
ok(/dot\.appendChild\(document\.createTextNode\(t \? Array\.from\(t\)\[0\] : '•'\)\);/.test(RR),
  'D7 ★ 首字 = 标题首个非空白字符；空标题回落 •（Array.from 兼容代理对）');
ok(/gm\.className = 'g';[\s\S]{0,80}?gm\.textContent = '▾';/.test(RR) && /if \(i === g\.items\.length - 1\)/.test(RR),
  'D8 ★ 每组最后一条加 <span class="g">▾</span>（与 listGroupOf 同分组口径）');
ok(/dot\.addEventListener\('click', \(\) => openFile\(it\.file\)\);/.test(RR),
  'D9 ★ 点击复用 openFile()（与 #list 卡片点击同一条打开路径）');
ok(/dot\.createElement\(|document\.createElement\('button'\)/.test(RR), 'D10 .doc-dot 用语义 <button>（非 div@click）');
const RT = sliceBetween(R, 'function railDotTitle(it) {', '\n}');
ok(/bits\.join\(' · '\)/.test(RT) && /it\.date/.test(RT) && /w \+ ' 字'/.test(RT) && /（当前）/.test(RT),
  'D11 ★ tooltip 三件套：标题 · 日期 · 字数（当前文档追加「（当前）」）');
ok(/if \(it\.file === currentRel\) s \+= '（当前）';/.test(RT), 'D12 （当前）判定同 .on');
// 收口：renderList / refresh / openFile / applyCollapse 均调用 renderRailDots()
const calls = (R.match(/renderRailDots\(\);/g) || []).length;
ok(calls >= 4, 'D13 renderRailDots() 收口调用齐备（renderList / refresh / openFile / applyCollapse）', 'n=' + calls);
ok(/listEl\.innerHTML = '';\n\s*\/\/ v2\.16 M3-a：#rail-dots 与 #list 同一显示集[\s\S]{0,160}?renderRailDots\(\);/.test(R),
  'D14 renderList 收口处（含 early return 之前）调用');
hasTeeth('D5 显示集口径',
  (src) => /const shown = items\.filter\(\(it\) => matchesFilters\(it, kw\)\);/.test(sliceBetween(src, 'function renderRailDots() {', '\n}\n')),
  R, R.replace("  railDotsEl.innerHTML = '';\n  const kw = currentKw();\n  const shown = items.filter((it) => matchesFilters(it, kw));",
    "  railDotsEl.innerHTML = '';\n  const kw = currentKw();\n  const shown = items.slice();"));
hasTeeth('D9 复用 openFile',
  (src) => /dot\.addEventListener\('click', \(\) => openFile\(it\.file\)\);/.test(src),
  R, R.replace("dot.addEventListener('click', () => openFile(it.file));", "dot.addEventListener('click', () => {});"));

// ============================================================================
section('E. CSS 段：zero 字面色值 / 既有字号档 / #type-dock DOM 未动');
// ============================================================================
const START = '/* ===== v2.16 M3-a：侧栏三档折叠';
const END = '/* ===== /v2.16 M3-a ===== */';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 400, 'E1 找到 v2.16 M3-a 样式段（起止哨兵齐备）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, '');
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), 'E2 ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
const FONT_TIERS = SEG_NC.match(/font-size:\s*(\d+)px/g) || [];
const badTier = FONT_TIERS.map((s) => s.match(/(\d+)px/)[1]).filter((n) => !['10', '11', '12', '13', '15'].includes(n));
ok(badTier.length === 0, 'E3 ★ 只用既有字号档（10/11/12/13/15）', 'bad=' + (badTier.join(',') || '无'));
ok(/body\.sidebar-rail #sidebar \{ width: 48px; min-width: 48px; \}/.test(SEG_NC),
  'E4 ★ 图标条态侧栏宽 = 48px（--rail）');
ok(/body\.sidebar-rail \.rail-dots \{[\s\S]{0,260}?overflow-y: auto;/.test(SEG_NC),
  'E5 ★ #rail-dots 自身可滚（flex:1 + min-height:0 + overflow-y:auto → rail 不撑破侧栏）');
ok(/body\.sidebar-rail #type-dock \.type-dock-head \{ display: none; \}/.test(SEG_NC),
  'E6 #type-dock 图标条态：隐藏标题行');
ok(/body\.sidebar-rail #type-dock \.type-row \{[\s\S]{0,120}?width: 34px;[\s\S]{0,60}?height: 34px;/.test(SEG_NC),
  'E7 #type-dock 图标条态：.type-row 收成 34×34（对齐设计稿 .dock-rail）');
ok(/body\.sidebar-rail #type-dock \.type-row \.tn,[\s\S]{0,140}?\.tp,[\s\S]{0,80}?\.tadd \{ display: none; \}/.test(SEG_NC),
  'E8 #type-dock 图标条态：.tn/.tp/.tadd 隐藏');
ok(/body\.sidebar-rail #type-dock \.type-row \.tc\.wb-has \{[\s\S]{0,180}?border-radius: 50%;[\s\S]{0,60}?background: var\(--accent\);/.test(SEG_NC),
  'E9 #type-dock 图标条态：计数徽标缩成小圆点（--accent，零新增色）');
ok(/body\.sidebar-rail #sidebar #sync-bar,\s*\n\s*body\.sidebar-rail #sidebar \.dir-hint \{/.test(SEG_NC)
  && !/body\.sidebar-rail #sidebar #sync-bar,[\s\S]{0,90}?\.dir-hint \{\s*display: none/.test(SEG_NC),
  'E10 ★ 底部区竖排紧凑（容器不整块 display:none —— 云同步 / Git / 随机仍可触达）');
// #type-dock DOM 结构未动（与 M1-b 门禁同源，逐字钉住）
ok(/row\.className = 'type-row' \+ \(view === d\.key \? ' active' : ''\)/.test(R),
  'E11 ★ renderTypeDock 的 row.className 形态原样（DOM 结构不动，门禁钉住）');
ok((R.match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
  'E12 #type-dock 仍恰 4 行（TYPE_DEFS 四条）');
ok(/<div id="type-dock" class="type-dock"><\/div>/.test(H),
  'E13 ★ index.html #type-dock 仍是精确空容器串（未往 HTML 写内容）');
// v2.16 M6 R4：侧栏内容折叠钮删除 → body.side-tools-folded 整套折叠机制退役 → 反向钉（防死选择器回流）。
ok(!/body\.side-tools-folded/.test(S), 'E14 ★ M6 R4：body.side-tools-folded 折叠机制已全删（无残留选择器）');
hasTeeth('E14 R4 body.side-tools-folded 已全删',
  (s) => !/body\.side-tools-folded/.test(s),
  S, S.replace('.sidebar-head {', 'body.side-tools-folded #type-dock { display: none; }\n.sidebar-head {'));
hasTeeth('E2 零字面色值',
  (src) => {
    const nc = sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '');
    return !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(nc);
  },
  S, S.replace('body.sidebar-rail #sidebar { width: 48px; min-width: 48px; }', 'body.sidebar-rail #sidebar { width: 48px; min-width: 48px; background: #123456; }'));
hasTeeth('E5 rail-dots 可滚',
  (src) => /body\.sidebar-rail \.rail-dots \{[\s\S]{0,260}?overflow-y: auto;/.test(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, S.replace('  overflow-y: auto;\n  overflow-x: hidden;\n  padding: 6px 0;\n}', '  overflow: hidden;\n  padding: 6px 0;\n}'));

// ============================================================================
section('F. 文案同步 + 宽度不动 + M5-a 反向钉（#fab 退役）');
// ============================================================================
ok(/label: '侧边栏 三档切换'/.test(R), 'F1 SHORTCUTS 的 Ctrl+\\ 文案 = 侧边栏 三档切换');
ok(/\{ id: 'sidebar',[\s\S]{0,150}?run: \(\) => toggleSidebar\(\)/.test(R), 'F2 ★ CMD_ITEMS「侧栏」项在场且转调 toggleSidebar()（原 FAB title 已随 #fab 退役）');
ok(/label: '侧栏 三档切换'/.test(R), 'F3 命令面板「布局」组 label 同步');
// M5-a ★ 反向钉：原 FAB_ACTIONS「仍恰 12 项」断言随数据删除。
ok(!/const FAB_ACTIONS/.test(R), 'F4 ★ M5-a：#fab 退役 → renderer.js 无 FAB_ACTIONS 残留');
ok(/id="tb-sidebar-toggle" class="tb-ic" title="侧栏 三档切换（Ctrl\+\\）"/.test(H),
  'F5 #tb-sidebar-toggle title 同步（index.html）');
ok(/id="btn-sb-restore" class="hidden" title="展开侧栏（回完整卡片列）"/.test(H),
  'F6 ★ #btn-sb-restore title = 「展开侧栏（回完整卡片列）」（不再暗示 Ctrl+\\ 循环 —— » 语义是恢复完整）');
// v2.16 M3-b：设计稿把卡片列由 320px 收窄为 264px → 本行改钉 264px（本断言语义是「宽度在本稿落定」）
ok(/:root \{ --sidebar-w: 264px; \}/.test(S), 'F7 ★ --sidebar-w 已按 M3-b 收窄为 264px（设计稿轻卡片列）');
// M5-a：#fab 退役 → syncFabItems 的 sidebar active 判定已随函数删除（F8 原断言移除）。
// M5-a ★ 反向钉（带牙）：#fab 已退役——DOM / CSS / JS 三处零残留；把对应字符串塞回副本必须翻红。
ok(!/const FAB_ACTIONS/.test(R), 'M5-a R1 renderer.js 无 FAB_ACTIONS 残留');
ok(!/function initFab|initFab\(\)/.test(R), 'M5-a R2 renderer.js 无 initFab 残留');
ok(!/fabPlaceItems|fabRingCenter|syncFabItems|openFab|closeFab|toggleFab/.test(R), 'M5-a R3 renderer.js 无 FAB 函数残留');
ok(!/fabEl|fabBallEl|fabMenuEl|fabMaskEl/.test(R), 'M5-a R4 renderer.js 无 FAB 句柄残留');
ok(H.indexOf('id="fab"') < 0 && H.indexOf('fab-ball') < 0 && H.indexOf('fab-menu') < 0, 'M5-a R5 index.html 无 #fab 子树');
ok(!/\.fab-ball|\.fab-item|#fab\b|#fab-menu|#fab-mask/.test(S), 'M5-a R6 styles.css 无 .fab-* / #fab* 残留');
ok(H.indexOf('id="sidebar-hotzone"') >= 0 && H.indexOf('id="topbar-hotzone"') >= 0, 'M5-a R7 ★ .edge-hotzone 两条未被误删');
ok(typeof todayISOStr !== 'undefined' || /const todayISOStr/.test(R), 'M5-a R8 ★ todayISOStr 未随 FAB 段被删');
hasTeeth('M5-a R1 FAB_ACTIONS 无残留',
  (src) => !/const FAB_ACTIONS/.test(src),
  R, R + "\nconst FAB_ACTIONS = [];");
hasTeeth('M5-a R3 FAB 函数无残留',
  (src) => !/fabPlaceItems|fabRingCenter|syncFabItems|openFab|closeFab|toggleFab/.test(src),
  R, R + "\nfunction fabPlaceItems() {}");
hasTeeth('M5-a R5 index.html 无 #fab 子树',
  (src) => src.indexOf('id="fab"') < 0 && src.indexOf('fab-ball') < 0 && src.indexOf('fab-menu') < 0,
  H, H.replace('</body>', '<div id="fab" class="fab-ball"></div>\n</body>'));
hasTeeth('M5-a R6 styles.css 无 .fab-* 残留',
  (src) => !/\.fab-ball|\.fab-item|#fab\b|#fab-menu|#fab-mask/.test(src),
  S, S + "\n.fab-ball { display: none; }");

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M3-a 侧栏三级折叠门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
