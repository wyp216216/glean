// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v216_rail.js —— 侧栏折叠专项门禁（v2.16 M3-a 起，v2.18 M1 重基线）
 *
 * v2.18 M1 语义升级：档位值（settings.sidebarLevel 0/1/2）与真源**不变**，1 档语义由
 *   「面板自身收成 48px 圆标条」升级为「**面板整体隐藏**（display:none，让出 264px），48px 由
 *   常驻 rail（#shell-row 首子项 #activity-rail）承担」；随之退役：圆标条（#rail-dots /
 *   renderRailDots / railDotTitle / .rail-dots）、» 恢复钮（#btn-sb-restore）、1 档的 #type-dock
 *   紧凑化 / 底部区竖排。能力迁移：「文档」标签悬停浮层（#doc-peek，renderDocPeek / docDotTitle）承接圆标条。
 *
 * ★ v2.19 B1（四类内容视图与文档标签解绑）：RAIL_TABS 5 → **8**（v2.19.1 #6 起顺序 = docs/recent/search/
 *   diary/note/meeting/todo/ai；types 标签退役）；v2.18 M3 的 T3「类型速记」（#type-pane 包 #type-dock）**整族退役** —— 随之：
 *     · E11/E12/E13：原「#type-dock 四行 + 行 className 形态」改锚 **#type-ops 单条操作条**（断言随实现搬家）；
 *     · H1b：原「#type-pane 同级就位」改锚 **#type-ops 操作条就位（hidden 初值）**；H1d 反向钉 #type-pane 零残留；
 *     · H3：8 项计数 + 四类标签；H3b 由「钉 types」换锚「钉 diary」；H3e 反向钉「不含 types」；
 *     · H5/H5d：T2 档隐藏集 #type-pane → **#type-ops**（#type-ops 与 #side-tools 同族，per-node 显式命中）；
 *     · H5c/H5c-b/H5c-c：T3 档（body.side-tab-types）整族退役 → 三条**反向钉**（T3 档规则零残留 + #type-dock / #type-pane 选择器零残留）；
 *     · H5e/H5f：T4/T6 档隐藏集 #type-pane/#type-dock → **#type-ops**（各 8 条）。
 *
 * 重基线四原则（本文件逐条执行；一律不删断言）：
 *   ① 退役项 → 反向钉（源码侧零残留，锚用具名/唯一字面量，禁用裸值裸词）；
 *   ② 迁移项 → 断言随实现搬家（显示集口径 / .on / 首字回退 / .g 组末 / 复用 openFile / 收口调用数）；
 *   ③ 口径变化 → 收紧/改锚（48px 真源迁 #activity-rail（--rail）；1 档 #type-dock 紧凑化退役）；
 *   ④ 每条反向钉必配一条「能力替身」正向钉（防退役时误伤邻居）。
 *
 * 覆盖分组：
 *   A 状态模型：sidebarLevel ∈ 0|1|2 + sidebarCollapsed 派生（名字仍在）；老配置迁移；sidebarLevelOf 兜底；sideTab 双端默认
 *   B applyCollapse：sidebar-rail ⇔ level 1 / sidebar-collapsed ⇔ level 2；旧「列表条」删净；
 *     ★ v2.18 M1：#btn-sb-restore 退役（反向钉 + 入口替身：3 持久入口 + 1 热区临时预览）
 *   C toggleSidebar：三档循环 (level+1)%3 + persist 两键（入口 = #tb-sidebar-toggle / Ctrl+\）；
 *     ★ v2.18 M1：#btn-sb-restore 监听退役（反向钉）+ rail 标签点击替身（脱离三档循环）
 *   D ★ v2.18 M1：rail 骨架（#activity-rail 为 #shell-row 首子项）+ 圆标条退役（反向钉）+
 *     「文档」悬停浮层 #doc-peek（renderDocPeek / docDotTitle：显示集口径 / .on / 竖排全名（v3.12.9 重排） / 复用 openFile）
 *   E CSS：zero 字面色值 / 既有字号档 / rail 宽 48px（--rail）/ 浮层可滚 / 1 档紧凑化退役（反向钉）/ #type-ops 操作条 DOM（B1 换锚自 #type-dock）
 *   F 文案同步 + --sidebar-w 264px + M5-a 反向钉（旧悬浮球退役）；
 *     ★ v2.18 M9 语义补记：悬浮球以 **#bubble** 形态回归（命名不复用 fab 词干）——
 *       F 段全部反向钉**逐条保留不改**（源码零 fab* 标识符仍成立），M9 的新面在 I 段正向着钉。
 *   I ★ v2.18 M9 新增面：悬浮球回归（#bubble）—— DOM / 单一真源（CAPS 只列 id，label·run 取自 CMD_ITEMS）/
 *     关闭逻辑自持（不走 closeFloat，同步显隐、ring-on 唯一加唯一减）/ 位置记忆 / 双端默认 + 开关 / CSS 四红线 / zen 守卫
 *   G ★ 有牙自证（多处，原样 PASS / 变异 FAIL，变异全局替换 + 缩进无关）
 *   H ★ v2.18 M2 新增面：T2 搜索面板化（#search-pane 同级 / applySideTab 互斥 / RAIL_TABS 含 search /
 *     Ctrl+Shift+F 与命令改指 gotoSearchTab）+ rail 库入口（新 id/class、切库单一真源）+ a11y
 *     （role/aria + 键盘模型 + M1 留痕撤除）——每条配反向钉/有牙自证
 *     ★ v2.18 M11（V18-09 二期 · T6）：RAIL_TABS 增第 5 标签 ai（4→5）+ applySideTab 第五路（H2c）+
 *       T6 面板互斥（H5f：body.side-tab-ai 隐 9 条 + 反向钉不得隐 #ai-res-pane）；H5/H5c/H5e 清单同步追加
 *       #ai-res-pane（五路互斥，口径变化/断言随实现搬家，不删断言）。
 *   J ★ v2.18 M10 新增面：多开产品化（V18-11）—— 库级互斥登记（instance-locks.json 原子写）+ 实例唤起
 *     协议（focus-<sha1>.req + fs.watch）+ 逃生闸语义冻结 + 危险分支拒（无同库并发放行开关）。
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一（v3.0 外壳批次统一修）：renderer.js 是 **CRLF**，而本仓跨行切片锚都写成 '\n}\n' 这种 LF 形式。
//   indexOf 在 CRLF 里找不到 → region() 兜底切到文件尾 → 谓词判到邻居代码上（牙失效 / 假绿）。
//   统一 LF 后切片才真的只切目标函数。
const readSrc = (p) => fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8').replace(/\r\n/g, '\n');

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
  // ★ v2.18 M3 窄批「门禁锚唯一化」：**变异 no-op 显式诊断**——
  //   若 mutated 与 pristine 内容完全相同 ⇒ repAll 的锚在两份文本上都未命中
  //   （共锚被他人抹掉 / 实现改格式致锚失效）→ 报「牙失效（锚未命中）」，
  //   而不是让 pred 结果相同的假象伪装成「行为错」（triage 会误判成仪器坏了）。
  if (String(pristine) === String(mutated)) {
    fail++; fails.push('牙失效（变异 no-op·锚未命中/共锚/格式漂移）：' + name);
    console.log('  \u2717 牙失效（变异 no-op：锚未命中 / 共锚 / 格式漂移）：' + name);
    return;
  }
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
// 全局替换（String.replace 只替首处 → 牙死）；缩进无关（只锚字符串本身）
const repAll = (src, find, repl) => src.split(find).join(repl);

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const M = readSrc('main.js');
const PR = readSrc('preload.js');
// 判据只看「声明」不看「注释」——留痕注释里出现的退役名属正当记录（派单稿 §1.3 要求写）
const jsNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');
// 剥注释单例（小沈 T1：正/反向钉判据一律走剥注释串，避免留痕注释里出现退役名时误判）
const HNC = htmlNC(H);
const SNC = cssNC(S);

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
// v2.18 M1：rail 当前功能标签 sideTab 双端默认
ok(/sideTab: 'docs',/.test(R) && /sideTab: 'docs',/.test(M),
  'A9 ★ v2.18 M1：settings.sideTab 双端默认（renderer 声明 + main.js defaults 各一条，缺一即红）');
// v2.18 M1（审查 S5）：sideTab 归一必须是**白名单判定**（非「非空字符串」兜底）——非法值(含非空串)也回落 'docs'；
//   白名单取自 RAIL_TABS（renderer rail 段模块级 const），M2 新增 tab 自动纳入，归一逻辑无需再改。
const S5_NORM = /if \(!RAIL_TABS\.some\(\(t\) => t\.id === settings\.sideTab\)\) settings\.sideTab = 'docs';/;
ok(R.indexOf('const RAIL_TABS = [') >= 0 && S5_NORM.test(R),
  'A9b ★ v2.18 M1：settings.sideTab 归一走白名单（RAIL_TABS.some），非法值(含非空串)回落 docs（声明与实现一致，S5）');
hasTeeth('A9b sideTab 白名单归一（删归一语句须翻红）',
  (src) => src.indexOf('const RAIL_TABS = [') >= 0
    && /if \(!RAIL_TABS\.some\(\(t\) => t\.id === settings\.sideTab\)\) settings\.sideTab = 'docs';/.test(src),
  R, repAll(R, "if (!RAIL_TABS.some((t) => t.id === settings.sideTab)) settings.sideTab = 'docs';",
    "if (!settings.sideTab) settings.sideTab = 'docs';"));
hasTeeth('A7 main.js 迁移',
  (src) => MAIN_MIG.test(src),
  M, repAll(M, 'raw.sidebarLevel = raw.sidebarCollapsed ? 2 : 0;', 'raw.sidebarLevel = 0;'));
hasTeeth('A4 迁移映射',
  (src) => MIG_RE.test(src),
  R, repAll(R, 'settings.sidebarLevel = settings.sidebarCollapsed ? 2 : 0;', 'settings.sidebarLevel = 0;'));

// ============================================================================
section('B. applyCollapse：三档 = sidebar-rail / sidebar-collapsed；旧「列表条」删净；» 钮退役');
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
// v2.16 M5-b1：原 B6「AI 停靠尾行」随 AI 停靠态退役删除；原 B8/B9 同批删除。新三态门禁见 _check_v211.js。
ok(!/aiDock|aiDockLeftInset|paintAiDockRect/.test(jsNC(R)),
  'M5-b1 ★ renderer.js 无 AI 停靠残留（原 B6 锚点消失；#ai-pane 改 flex 一等栏）');
ok(!/\.ai-dock-left|\.ai-dock-right|\.ai-dock-preview/.test(cssNC(S)),
  'M5-b1 ★ styles.css 无 AI 停靠残留（原 B9 锚点消失）');
// ★ v2.18 M1：B7 原「#btn-sb-restore 仅 level 1 显示」→ 改**反向钉**（源码侧零残留）。
//   锚 = 具名 id 串 'btn-sb-restore' 与句柄名 btnSbRestore（唯一字面量，非裸词），避免误伤邻居。
ok(jsNC(R).indexOf('btnSbRestore') < 0 && jsNC(R).indexOf('btn-sb-restore') < 0,
  'B7 ★ v2.18 M1：#btn-sb-restore 句柄与监听已从 renderer.js 删净（反向钉）');
ok(cssNC(S).indexOf('#btn-sb-restore') < 0 && htmlNC(H).indexOf('btn-sb-restore') < 0,
  'B7 ★ v2.18 M1：#btn-sb-restore 选择器与 DOM 零残留（styles.css / index.html 反向钉）');
// ★ 替身正向钉：» 钮退役后「恢复完整侧栏」能力由「3 个持久入口 + 1 个热区临时预览」承接（逐个点名，缺一即红）。
//   小沈 S4：原 ENTRY_HOT 只判 `id="sidebar-hotzone"` 存在 → 补成语义断言（走 wirePeek 加 body.sidebar-peek；
//   该入口只做**临时预览**、不持久置 sidebarLevel=0，能持久回态③的是其余 3 个入口）。
const ENTRY_RAIL = /function onRailTabClick\(/.test(R) && /settings\.sideTab/.test(R);
const ENTRY_KEY = /if \(e\.shiftKey\) toggleTopbar\(\);\s*else toggleSidebar\(\);/.test(R);
const ENTRY_HOT = HNC.indexOf('id="sidebar-hotzone"') >= 0
  && /wirePeek\(sidebarHotEl, el\('sidebar'\), 'sidebar-peek'\);/.test(R)
  && /body\.sidebar-collapsed #sidebar-hotzone \{ display: block;/.test(S);
// ★ v3.2 REQ #10：顶栏 ☰ 已退役 → ENTRY_TOP 改判「顶栏零残留 + toggleSidebar() 本体仍在」。
const ENTRY_TOP = HNC.indexOf('id="tb-sidebar-toggle"') < 0 && /function toggleSidebar\(/.test(R);
ok(ENTRY_RAIL && ENTRY_KEY && ENTRY_HOT && ENTRY_TOP,
  'B7 替身 ★ v3.2 REQ #10 起「恢复完整侧栏」入口 = 2 持久入口（rail 选中标签 / Ctrl+\\）+ 命令面板项 + 1 热区临时预览（#sidebar-hotzone → sidebar-peek），顶栏 ☰ 零残留',
  'rail=' + ENTRY_RAIL + ' key=' + ENTRY_KEY + ' hot=' + ENTRY_HOT + ' top=' + ENTRY_TOP);
hasTeeth('B7 替身 热区语义（wirePeek → sidebar-peek）',
  (src) => /wirePeek\(sidebarHotEl, el\('sidebar'\), 'sidebar-peek'\);/.test(src),
  R, repAll(R, "wirePeek(sidebarHotEl, el('sidebar'), 'sidebar-peek');", "// hotzone wiring removed"));
hasTeeth('B1 rail ⇔ level 1',
  (src) => /document\.body\.classList\.toggle\('sidebar-rail', level === 1\);/.test(src),
  R, repAll(R, "document.body.classList.toggle('sidebar-rail', level === 1);", "document.body.classList.toggle('sidebar-listbar', level === 1);"));
// ★ 共锚登记（窄批审计 `_check_audit_coanchor.js`，已纳入全量）：本文件两处**注入型**共锚**不唯一化**——
//   · `function sidebarLevelOf() {` 被 6 条牙共用（B3 / M5-b1 / B7 / D2 / M5-a R1 / M5-a R3）；
//   · `</body>` 被 2 条牙共用（M5-a R5 / H6d）。
//   判据：注入型变异的锚串在 repl 里**保留** ⇒ 不会让他人 repAll 变 no-op；且各牙注入的符号名互不相同
//   ⇒ 既不产生 no-op、也不命中他人谓词 ⇒ **良性可容忍**（少改少错）。
//   替换/删除型共锚则**必须唯一**（见下方 E2 与 H5a 组的改造）。
hasTeeth('B3 列表条删净',
  (src) => {
    const nc = jsNC(src);
    return !/SIDEBAR_LISTBAR_VIEWS/.test(nc) && nc.indexOf('sidebar-listbar') < 0;
  },
  R, repAll(R, 'function sidebarLevelOf() {', "const SIDEBAR_LISTBAR_VIEWS = ['list'];\nfunction sidebarLevelOf() {"));
hasTeeth('M5-b1 无 AI 停靠残留',
  (src) => !/aiDock|aiDockLeftInset|paintAiDockRect/.test(jsNC(src)),
  R, repAll(R, 'function sidebarLevelOf() {', 'const aiDock = null;\nfunction sidebarLevelOf() {'));
// ★ v2.18 M1 新增反向钉有牙：把句柄塞回副本必须翻红
hasTeeth('B7 #btn-sb-restore 零残留（反向钉）',
  (src) => jsNC(src).indexOf('btnSbRestore') < 0,
  R, repAll(R, 'function sidebarLevelOf() {', 'const btnSbRestore = null;\nfunction sidebarLevelOf() {'));

// ============================================================================
section('C. toggleSidebar：三档循环 + persist 两键；rail 标签点击替身');
// ============================================================================
const TG = sliceBetween(R, 'function toggleSidebar() {', '\n}');
ok(/const next = \(sidebarLevelOf\(\) \+ 1\) % 3;/.test(TG), 'C1 ★ 三档循环 (level + 1) % 3');
ok(/persist\(\{ sidebarLevel: next, sidebarCollapsed: next === 2 \}\);/.test(TG),
  'C2 ★ persist 同时落 sidebarLevel 与派生 sidebarCollapsed');
ok(/applyCollapse\(\);/.test(TG), 'C3 仍走 applyCollapse（收口不变）');
// v2.16 M3-a 入口分流：三档循环 = #tb-sidebar-toggle / Ctrl+\（v2.18 M1：#btn-sb-restore 已退役）
// ★ v3.2 REQ #10：☰ 监听已删 → C4a 改判「顶栏钮监听零残留 + Ctrl+\\ 仍走三档循环」，
//   并加钉死代码不留：tbSidebarToggleEl 常量不得残存（残留 = 有人把钮删了却留着监听锚）。
const eTbGone = jsNC(R).indexOf('tbSidebarToggleEl') < 0;
const eKey = /if \(e\.shiftKey\) toggleTopbar\(\);\s*else toggleSidebar\(\);/.test(R);
ok(eTbGone && eKey, 'C4a ★ v3.2 REQ #10：☰ 监听已退役（tbSidebarToggleEl 零残留）+ Ctrl+\\ 仍走三档循环', 'gone=' + eTbGone + ' key=' + eKey);
// ★ v2.18 M1：C4b 原「#btn-sb-restore 监听 = 回 level 0」→ 改**反向钉 + 替身**。
//   反向钉：源码侧无 #btn-sb-restore 监听；替身：rail「文档」标签点击 = 回态③（persist sideTab + level 0）。
const RTAB_BODY = (R.match(/function onRailTabClick\(id\) \{[\s\S]*?\n\}/) || [''])[0];
ok(jsNC(R).indexOf('btnSbRestore') < 0,
  'C4b ★ v2.18 M1：#btn-sb-restore 监听已随退役删除（renderer.js 零 btnSbRestore 残留，反向钉）');
ok(RTAB_BODY.length > 50 && /persist\(\{ sideTab: id, sidebarLevel: 0, sidebarCollapsed: false \}\);/.test(RTAB_BODY),
  'C4b 替身 ★ rail 标签点击 = 选中该标签并回态③（persist sideTab + sidebarLevel:0 + 派生 false）');
// C5 原「» 脱离三档循环」→ 搬家：rail 标签点击同样脱离三档循环（体内零 toggleSidebar()）
ok(RTAB_BODY.length > 50 && RTAB_BODY.indexOf('toggleSidebar()') < 0,
  'C5 ★ rail 标签点击脱离三档循环（体内零 toggleSidebar()；循环只由 ☰ / Ctrl+\\ 承担）',
  'len=' + RTAB_BODY.length);
hasTeeth('C1 三档循环',
  (src) => /const next = \(sidebarLevelOf\(\) \+ 1\) % 3;/.test(src),
  R, repAll(R, 'const next = (sidebarLevelOf() + 1) % 3;', 'const next = settings.sidebarCollapsed ? 0 : 2;'));
hasTeeth('C4b 替身 rail 标签回态③',
  (src) => (src.match(/function onRailTabClick\(id\) \{[\s\S]*?\n\}/) || [''])[0].indexOf('sidebarLevel: 0') >= 0,
  R, repAll(R, 'persist({ sideTab: id, sidebarLevel: 0, sidebarCollapsed: false });',
    'persist({ sideTab: id, sidebarLevel: 1, sidebarCollapsed: false });'));
hasTeeth('C5 rail 标签脱离循环',
  (src) => {
    const b = (src.match(/function onRailTabClick\(id\) \{[\s\S]*?\n\}/) || [''])[0];
    return b.length > 50 && b.indexOf('toggleSidebar()') < 0;
  },
  // v3.9.2：onRailTabClick 尾部追加了 #2 功能绑定的 fnLibSyncTab / #4 卡顿埋点（try/catch 收尾），
  //   变异锚从「函数尾」改钉「applyCollapse(); 调用点 + 其后注释」—— 注入仍落在函数体内。
  // v3.9.5：卡顿埋点升级为分阶段计时，applyCollapse() 与旧注释之间插入了 _tPaint = perfNow()，
  //   锚随之改为「applyCollapse(); + _tPaint 赋值行」（仍逐字命中函数体内唯一处）。
  R, repAll(R, '  applyCollapse();\n  _tPaint = perfNow();', '  toggleSidebar();\n  applyCollapse();\n  _tPaint = perfNow();'));

// ============================================================================
section('D. ★ v2.18 M1：rail 骨架（#shell-row 首子项）+ 圆标条退役 + 悬停浮层 #doc-peek');
// ============================================================================
// D1：按「容器 → 兄弟 → 期望值」口径——容器 #shell-row，兄弟 #sidebar/编辑区/#ai-pane，期望 rail 为第一子项。
{
  const iRow = H.indexOf('<div id="shell-row">');
  const iRail = H.indexOf('<div id="activity-rail"');
  const iSide = H.indexOf('<aside id="sidebar"');
  const iRW = H.indexOf('<main id="reader-wrap">');
  const iAI = H.indexOf('<aside id="ai-pane"');
  ok(iRow >= 0 && iRail > iRow && iSide > iRail && iRW > iSide && iAI > iRW,
    'D1 ★ #activity-rail 恒为 #shell-row 首子项（次序 rail → #sidebar → #reader-wrap → #ai-pane）',
    'row=' + iRow + ' rail=' + iRail + ' side=' + iSide + ' rw=' + iRW + ' ai=' + iAI);
}
// 小沈 T3（rail 容器 role="toolbar" / aria-orientation="vertical" + 键盘导航模型）→ **v2.18 M2 已落地**：
//   容器补 role="toolbar" + aria-orientation="vertical"（**垂直 toolbar，按 APG 方向键用 ↑/↓**，
//   非 M1 误写的 ←/→）；键盘模型 onRailKeydown（roving tabindex / Home·End / Enter·Space 激活；
//   焦点移动与 .on 选中态分离）已实现。对应断言见 **H 段**（H8~H10b）。
// D2 ★ 退役项反向钉（#rail-dots / #btn-sb-restore 源码侧零残留）+ 替身（#doc-peek 就位并由 open/closeDocPeek 控显隐）
//   小沈 T1：index.html 侧判据改走 HNC（剥注释），否则留痕注释里出现 `id="rail-dots"` 字样会误判红。
ok(HNC.indexOf('id="rail-dots"') < 0 && HNC.indexOf('id="btn-sb-restore"') < 0
  && jsNC(R).indexOf('rail-dots') < 0 && jsNC(R).indexOf('railDotsEl') < 0
  && jsNC(R).indexOf('renderRailDots') < 0 && jsNC(R).indexOf('railDotTitle') < 0
  && cssNC(S).indexOf('rail-dots') < 0,
  'D2 ★ v2.18 M1 退役项源码侧零残留：#rail-dots / #btn-sb-restore / renderRailDots / railDotTitle / .rail-dots（反向钉）');
ok(/id="doc-peek"/.test(H) && /function openDocPeek\(/.test(R) && /function closeDocPeek\(/.test(R)
  && /docPeekEl\.classList\.remove\('hidden'\)/.test(R) && /docPeekEl\.classList\.add\('hidden'\)/.test(R),
  'D2 替身 ★ 「文档」悬停浮层 #doc-peek 就位，显隐由 openDocPeek / closeDocPeek 控制');
// 小沈 S2：浮层空容器「含 hidden 初值」此前无断言（删掉仍 FAIL=0）→ 照 E13 口径补精确串钉（剥注释）+ 有牙
ok(HNC.indexOf('<div id="doc-peek" class="doc-peek hidden"></div>') >= 0,
  'D18 ★ index.html #doc-peek 是精确空容器串（含 hidden 初值，防「默认可见」回归；照 E13 口径）');
hasTeeth('D18 #doc-peek 初值 hidden（精确串钉）',
  (src) => htmlNC(src).indexOf('<div id="doc-peek" class="doc-peek hidden"></div>') >= 0,
  H, repAll(H, '<div id="doc-peek" class="doc-peek hidden"></div>', '<div id="doc-peek" class="doc-peek"></div>'));
const RR = sliceBetween(R, 'function renderDocPeek() {', '\n}\n');
ok(/function renderDocPeek\(\) \{/.test(R), 'D3 ★ renderDocPeek() 已实现（承接 renderRailDots 能力）');
ok(/if \(!docPeekEl\) return;/.test(RR), 'D4 ★ 空容器守卫（index.html 未挂载 / vm stub 缺容器 → 静默不抛）');
ok(/const shown = items\.filter\(\(it\) => matchesFilters\(it\)\);/.test(RR),
  'D5 ★ 显示集口径 = items + matchesFilters（与 #list 同一口径，随实现搬家；v3.2 #16 起 kw 形参已删）');
ok(/dot\.className = 'doc-dot' \+ \(it\.file === currentRel \? ' on' : ''\);/.test(RR),
  'D6 ★ .on = 当前文档（currentRel）');
// v3.12.9 重基线（若云老师 2026-11-07 #1「不要这样排列」）：首字圆点横排 → 竖排完整标题列表。
// v3.98.0 重基线：气泡条目两行化，整条标题由 dot.textContent 改为 top.appendChild(createTextNode(t||'（无标题）'))；意图不变。
ok(/top\.appendChild\(document\.createTextNode\(t \|\| '（无标题）'\)\);/.test(RR),
  'D7 ★ 竖排列表：整条完整标题（createTextNode 全名，非首字截取）；空标题回落「（无标题）」');
ok(RR.indexOf('Array.from(t)[0]') < 0 && RR.indexOf("'▾'") < 0,
  'D7b ★ 反向钉：首字截取（Array.from(t)[0]）与组末 ▾ 角标零残留（随竖排重排退役）');
ok(/const g = listGroupOf\(it\);/.test(RR) && /buckets\.get\(g\.key\)\.items\.push\(it\);/.test(RR),
  'D8 ★ 分组仍与 #list 同口径（listGroupOf 建桶 + sink 沉底，组序不变；▾ 角标随竖排退役）');
ok(/dot\.addEventListener\('click', \(\) => openFile\(it\.file\)\);/.test(RR),
  'D9 ★ 点击复用 openFile()（与 #list 卡片点击同一条打开路径）');
ok(/document\.createElement\('button'\)/.test(RR), 'D10 .doc-dot 用语义 <button>（非 div@click）');
const RT = sliceBetween(R, 'function docDotTitle(it) {', '\n}');
ok(/bits\.join\(' · '\)/.test(RT) && /it\.date/.test(RT) && /w \+ ' 字'/.test(RT) && /（当前）/.test(RT),
  'D11 ★ tooltip 三件套：标题 · 日期 · 字数（当前文档追加「（当前）」）');
ok(/if \(it\.file === currentRel\) s \+= '（当前）';/.test(RT), 'D12 （当前）判定同 .on');
// 收口：renderList / refresh / openFile / applyCollapse 均调用 renderDocPeek()
const calls = (R.match(/renderDocPeek\(\);/g) || []).length;
ok(calls >= 4, 'D13 renderDocPeek() 收口调用齐备（renderList / refresh / openFile / applyCollapse）', 'n=' + calls);
ok(/listEl\.innerHTML = '';\n\s*\/\/ v2\.18 M1：#doc-peek 浮层与 #list 同一显示集[\s\S]{0,160}?renderDocPeek\(\);/.test(R),
  'D14 renderList 收口处（含 early return 之前）调用');
// ★ 新增替身钉：rail 渲染函数 + 「文档」标签 hover 绑定 + 面板不可见时才弹（避免与态③面板重复）
ok(/function renderActivityRail\(/.test(R) && /railEl\.innerHTML = ''/.test(R)
  && /b\.addEventListener\('mouseenter', \(\) => openDocPeek\(b\)\)/.test(R),
  'D15 ★ rail 标签渲染齐备：renderActivityRail 重建标签 + 「文档」标签 mouseenter → openDocPeek');
ok(/if \(sidebarLevelOf\(\) === 0\) return; \/\/ 态③/.test(R),
  'D16 ★ 浮层守卫：仅面板不可见（态①/态②）时弹；态③面板已含同一份列表 → 不弹（避免重复）');
// 小沈 S3：rail 标签此前只钉「渲染 + 绑定」，未钉「用语义 <button>」（红线 02 §5.6）→ D15 切片内补 + 有牙
// v2.18 M2（迁移/扩面）：renderActivityRail 内新增 #rail-lib（库入口）也用 <button> → 泛锚
//   `document.createElement('button')` 不再是「标签按钮特有的形态」（libBtn 也命中，致原变异失效）。
//   故把本组锚点**收紧到标签按钮专属形态**（`const b = document.createElement('button')` + .rail-tab），
//   既保留「标签是语义 button」的判据，又与库入口解耦（判据更硬，非放宽）。
const RAILFN = sliceBetween(R, 'function renderActivityRail() {', '\n}\n');
ok(/const b = document\.createElement\('button'\);/.test(RAILFN) && /b\.className = 'rail-tab'/.test(RAILFN),
  'D15b ★ rail 标签用语义 <button>（非 div@click）——红线 02 §5.6「有语义标签就不得用 div 承接点击」');
hasTeeth('D15b rail 标签语义 button',
  (src) => {
    const fn = sliceBetween(src, 'function renderActivityRail() {', '\n}\n');
    return /const b = document\.createElement\('button'\);/.test(fn) && /b\.className = 'rail-tab'/.test(fn);
  },
  R, repAll(R, "    const b = document.createElement('button');\n    b.type = 'button';\n    b.className = 'rail-tab'",
    "    const b = document.createElement('div');\n    b.type = 'button';\n    b.className = 'rail-tab'"));
// 小沈 S1：浮层落位（style.left/top）此前无断言，删掉「不移位」也不翻红 → 补定位锚 + 有牙
const OPFN = sliceBetween(R, 'function openDocPeek(tabBtn) {', '\n}\n');
ok(/docPeekEl\.style\.left = Math\.round\(r\.right \+ 6\) \+ 'px';/.test(OPFN)
  && /docPeekEl\.style\.top = Math\.round\(r\.top\) \+ 'px';/.test(OPFN),
  'D17 ★ 浮层落位：left = 「文档」标签右缘 + 6、top = 标签顶缘（position:fixed 脱离流后靠 inline style 定位，删了就不贴标签）');
hasTeeth('D17 浮层落位锚',
  (src) => /docPeekEl\.style\.left = Math\.round\(r\.right \+ 6\) \+ 'px';/.test(src)
    && /docPeekEl\.style\.top = Math\.round\(r\.top\) \+ 'px';/.test(src),
  R, repAll(R, "docPeekEl.style.left = Math.round(r.right + 6) + 'px';", "void 0;"));
hasTeeth('D5 显示集口径（搬家）',
  (src) => /const shown = items\.filter\(\(it\) => matchesFilters\(it\)\);/.test(sliceBetween(src, 'function renderDocPeek() {', '\n}\n')),
  R, repAll(R, "  const shown = items.filter((it) => matchesFilters(it));",
    "  const shown = items.slice();"));
hasTeeth('D9 复用 openFile（搬家）',
  (src) => /dot\.addEventListener\('click', \(\) => openFile\(it\.file\)\);/.test(src),
  R, repAll(R, "dot.addEventListener('click', () => openFile(it.file));", "dot.addEventListener('click', () => {});"));
hasTeeth('D2 退役项零残留（反向钉）',
  (src) => jsNC(src).indexOf('rail-dots') < 0 && jsNC(src).indexOf('renderRailDots') < 0,
  R, repAll(R, 'function sidebarLevelOf() {', 'function renderRailDots() {}\nfunction sidebarLevelOf() {'));

// ============================================================================
section('E. CSS：zero 字面色值 / 既有字号档 / rail 宽 48px / 浮层可滚 / 1 档紧凑化退役');
// ============================================================================
const START = '/* ===== v2.16 M3-a：';
const END = '/* ===== /v2.16 M3-a ===== */';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 400, 'E1 找到 v2.16 M3-a 样式段（起止哨兵齐备，v2.18 M1 语义升级后仍在）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, '');
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), 'E2 ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
// ★ v2.18 M1 新增：v2.18 M1 样式段（rail + 浮层）同样零字面色值 / 只用既有字号档
const M1START = '/* ===== v2.18 M1：';
const M1END = '/* ===== /v2.18 M1 ===== */';
const M1SEG = sliceBetween(S, M1START, M1END);
ok(M1SEG.length > 400, 'E2b 找到 v2.18 M1 样式段（rail + 浮层）', 'len=' + M1SEG.length);
const M1SEG_NC = M1SEG.replace(/\/\*[\s\S]*?\*\//g, '');
ok(!LITCOLOR_RE.test(M1SEG_NC), 'E2c ★ v2.18 M1 段零字面色值（rail + 浮层全走变量表，18 主题红线）',
  LITCOLOR_RE.test(M1SEG_NC) ? '命中: ' + (M1SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
// v2.18 M1：态① 面板隐藏 = display:none（让出 264px，非 width:0）；这是 1 档语义升级的核心规则
ok(/body\.sidebar-rail #sidebar \{ display: none; \}/.test(SEG_NC),
  'E2d ★ 态① 面板整体隐藏（body.sidebar-rail #sidebar { display:none }；让出 264px，非 width:0）');
const FT1 = (SEG_NC.match(/font-size:\s*(\d+)px/g) || []).map((s) => s.match(/(\d+)px/)[1]);
const FT2 = (M1SEG_NC.match(/font-size:\s*(\d+)px/g) || []).map((s) => s.match(/(\d+)px/)[1]);
const badTier = FT1.concat(FT2).filter((n) => !['10', '11', '12', '13', '15'].includes(n));
ok(badTier.length === 0, 'E3 ★ 只用既有字号档（10/11/12/13/15）', 'bad=' + (badTier.join(',') || '无'));
// E4 口径变化：48px 真源由「#sidebar 自身宽」迁「#activity-rail（--rail token）」——断言随实现搬家
ok(/\.activity-rail \{[\s\S]{0,220}?width: var\(--rail\);[\s\S]{0,80}?min-width: var\(--rail\);/.test(M1SEG_NC),
  'E4 ★ rail 宽 = 48px（--rail token，48px 真源迁 #activity-rail；与 .ai-pane rail 态同源）');
ok(/:root \{ --aiw: 380px;[^}]*?--rail: 48px;[^}]*?\}/.test(S),
  'E4b ★ --rail token 真源 = 48px（styles.css :root，未新造数值）');
// E5 搬家：原「.rail-dots 自身可滚」→ 浮层容器 .doc-peek 自身可滚
ok(/\.doc-peek \{[\s\S]{0,300}?max-height: 70vh;[\s\S]{0,80}?overflow-y: auto;/.test(M1SEG_NC),
  'E5 ★ 浮层 .doc-peek 自身可滚（max-height + overflow-y:auto → 长列表不撑破浮层）');
// ★ v2.18 M1 新增：浮层必须 position:fixed（否则作为流内元素插进 #shell-row 会撑坏三栏布局）
ok(/\.doc-peek \{[\s\S]{0,120}?position: fixed;[\s\S]{0,60}?z-index: 30;/.test(M1SEG_NC),
  'E5b ★ 浮层 .doc-peek 脱离文档流（position:fixed + z-index:30，对齐 #ctx-menu / #selbar 浮层族）');
// ★ v2.18 M1 新增：态② rail 与面板同隐（+ peek 临时还原）
ok(/body\.sidebar-collapsed \.activity-rail \{ display: none; \}/.test(M1SEG_NC)
  && /body\.sidebar-collapsed\.sidebar-peek \.activity-rail \{ display: flex; \}/.test(M1SEG_NC),
  'E5c ★ 态② rail 与面板同隐（body.sidebar-collapsed .activity-rail{display:none}；peek 临时还原）');
// ★ v2.18 M1：1 档 #type-dock 紧凑化 / 底部区竖排 随面板隐藏一并退役 → 反向钉（源码零残留）
//   小沈 T2：原只扫 M3-a 段（SEG_NC）会漏「别处回流」→ 改扫**全文件** cssNC(S)，判据更硬。
ok(!/body\.sidebar-rail #type-dock/.test(SNC),
  'E6 ★ v2.18 M1：1 档 #type-dock 紧凑化已退役（styles.css **全文件**零残留反向钉；宿主随面板隐藏）');
ok(!/body\.sidebar-rail #sidebar #sync-bar/.test(SNC) && !/body\.sidebar-rail #sidebar \.dir-hint/.test(SNC),
  'E10 ★ v2.18 M1：1 档底部区竖排已退役（styles.css **全文件**零残留反向钉）');
// 替身：rail 与标签样式在场（防退役时把 rail 本体一起删）
ok(/\.activity-rail \{/.test(M1SEG_NC) && /\.rail-tab \{/.test(M1SEG_NC) && /\.rail-tab\.on/.test(M1SEG_NC),
  'E6 替身 ★ rail 本体样式齐备（.activity-rail / .rail-tab / .rail-tab.on 选中态）');
// #type-ops 操作条 DOM（与 B1 专项门禁同源，逐字钉住）——★ v2.19 B1：原 #type-dock「四行 .type-row」改锚
//   「单条 .type-ops-row」（四类「进视图」入口已升为 rail 标签，操作条只承当前 view 的归档管理）。
ok(/row\.className = 'type-ops-row'/.test(R),
  'E11 ★ v2.19 B1：renderTypeOps 的 row.className = \'type-ops-row\'（单条操作条；DOM 形态随 B1 搬家）');
ok((R.match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
  'E12 TYPE_DEFS 仍恰四条（四类内容视图真源；B1 未动定义，只改入口坐标）');
ok(/<div id="type-ops" class="type-ops hidden"><\/div>/.test(H),
  'E13 ★ v2.19 B1：index.html #type-ops 是精确空容器串（未往 HTML 写内容；原 #type-dock 空容器串已退役）');
// v2.16 M6 R4：侧栏内容折叠钮删除 → body.side-tools-folded 整套折叠机制退役 → 反向钉（防死选择器回流）。
ok(!/body\.side-tools-folded/.test(S), 'E14 ★ M6 R4：body.side-tools-folded 折叠机制已全删（无残留选择器）');
hasTeeth('E14 R4 body.side-tools-folded 已全删',
  (s) => !/body\.side-tools-folded/.test(s),
  S, repAll(S, '.sidebar-head {', 'body.side-tools-folded #type-dock { display: none; }\n.sidebar-head {'));
hasTeeth('E2 零字面色值',
  (src) => {
    const nc = sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '');
    return !LITCOLOR_RE.test(nc);
  },
  S, repAll(S, 'body.sidebar-rail #sidebar { display: none; }', 'body.sidebar-rail #sidebar { display: none; background: #123456; }'));
hasTeeth('E2c v2.18 M1 段零字面色值',
  (src) => {
    const nc = sliceBetween(src, M1START, M1END).replace(/\/\*[\s\S]*?\*\//g, '');
    return !LITCOLOR_RE.test(nc);
  },
  S, repAll(S, '.activity-rail {\n  flex: none;', '.activity-rail {\n  flex: none;\n  background: #123456;'));
hasTeeth('E5 浮层可滚（搬家）',
  (src) => /\.doc-peek \{[\s\S]{0,300}?max-height: 70vh;[\s\S]{0,80}?overflow-y: auto;/.test(sliceBetween(src, M1START, M1END).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, repAll(S, '  max-height: 70vh;\n  overflow-y: auto;', '  max-height: 70vh;\n  overflow: hidden;'));
hasTeeth('E6 1 档 #type-dock 紧凑化零残留（反向钉·全文件）',
  (src) => !/body\.sidebar-rail #type-dock/.test(cssNC(src)),
  // ★ 窄批「门禁锚唯一化」：原与 E2/M5-a R6 共用锚 `body.sidebar-rail #sidebar { display: none; }`
  //   （E2 为替换型 → 抹锚 → 本牙 repAll 变 no-op → 红噪）。改锚至 `.activity-rail` 态②规则（全仓唯一）。
  S, repAll(S, 'body.sidebar-collapsed .activity-rail { display: none; }', 'body.sidebar-collapsed .activity-rail { display: none; }\nbody.sidebar-rail #type-dock { padding: 8px 0 4px; }'));

// ============================================================================
section('F. 文案同步 + 宽度不动 + M5-a 反向钉（旧悬浮球退役；v2.18 M9 以 #bubble 回归 → 见 I 段）');
// ============================================================================
ok(/label: '侧边栏 三档切换'/.test(R), 'F1 SHORTCUTS 的 Ctrl+\\ 文案 = 侧边栏 三档切换');
ok(/\{ id: 'sidebar',[\s\S]{0,150}?run: \(\) => toggleSidebar\(\)/.test(R), 'F2 ★ CMD_ITEMS「侧栏」项在场且转调 toggleSidebar()');
ok(/label: '侧栏 三档切换'/.test(R), 'F3 命令面板「布局」组 label 同步');
// M5-a ★ 反向钉：原 FAB_ACTIONS「仍恰 12 项」断言随数据删除。
ok(!/const FAB_ACTIONS/.test(R), 'F4 ★ M5-a：#fab 退役 → renderer.js 无 FAB_ACTIONS 残留');
// ★ v3.2 REQ #10：钮退役 → 反向钉（剥注释后 index.html 零残留；防止「删了又加回来」）
ok(htmlNC(H).indexOf('tb-sidebar-toggle') < 0, 'F5 ★ v3.2 REQ #10：#tb-sidebar-toggle 已退役（index.html 剥注释零残留）');
// ★ v2.18 M1：F6 原「#btn-sb-restore title」→ 改反向钉（该钮已退役；判据看声明不看注释）
ok(htmlNC(H).indexOf('btn-sb-restore') < 0, 'F6 ★ v2.18 M1：#btn-sb-restore 已退役（index.html 零残留反向钉）');
// v2.16 M3-b：设计稿把卡片列由 320px 收窄为 264px → 本行改钉 264px
// V3.6 R1（2026-10-23）对账：苹果系大气化回调 320px 标准档（384 宽档走 body[data-sidebar-w='384']）
ok(/:root \{ --sidebar-w: 320px; \}/.test(S), 'F7 ★ --sidebar-w 已按 V3.6 R1 回调为 320px（苹果系大气化标准档）');
ok(/body\[data-sidebar-w='384'\] \{ --sidebar-w: 384px; \}/.test(S), 'F7b ★ 384 宽档选择器在位（V3.6 R1）');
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
  R, repAll(R, 'function sidebarLevelOf() {', 'const FAB_ACTIONS = [];\nfunction sidebarLevelOf() {'));
hasTeeth('M5-a R3 FAB 函数无残留',
  (src) => !/fabPlaceItems|fabRingCenter|syncFabItems|openFab|closeFab|toggleFab/.test(src),
  R, repAll(R, 'function sidebarLevelOf() {', 'function fabPlaceItems() {}\nfunction sidebarLevelOf() {'));
hasTeeth('M5-a R5 index.html 无 #fab 子树',
  (src) => src.indexOf('id="fab"') < 0 && src.indexOf('fab-ball') < 0 && src.indexOf('fab-menu') < 0,
  H, repAll(H, '</body>', '<div id="fab" class="fab-ball"></div>\n</body>'));
hasTeeth('M5-a R6 styles.css 无 .fab-* 残留',
  (src) => !/\.fab-ball|\.fab-item|#fab\b|#fab-menu|#fab-mask/.test(src),
  // ★ 窄批「门禁锚唯一化」：原共用锚（被 E2 替换型变异抹掉 → no-op 红噪）→ 改锚至 `.doc-dot .g`（全仓唯一）。
  //   v3.12.9 二次改锚：`.doc-dot .g` 规则随首字圆点退役删除 → 锚迁到 `.doc-dot.on {`（仍全仓唯一）。
  S, repAll(S, '.doc-dot.on {', '.fab-ball { display: none; }\n.doc-dot.on {'));

// ============================================================================
section('H. ★ v2.18 M2 新增面：T2 搜索面板化 + rail 库入口 + 键盘可达性');
// ============================================================================
// 说明：本条按重基线四原则新增（一律不删断言）。每条否定/关键断言配一条有牙自证。
// ① M2-a：T2 全库搜索面板化（清单 §3.1「新增四条」）
{
  const SIDEBAR_SEG = sliceBetween(H, '<aside id="sidebar"', '</aside>');
  ok(SIDEBAR_SEG.indexOf('id="search-pane"') >= 0
    && SIDEBAR_SEG.indexOf('id="tree"') >= 0
    && SIDEBAR_SEG.indexOf('id="list"') >= 0 && SIDEBAR_SEG.indexOf('id="todo-pane"') >= 0
    && /<div id="search-pane" class="pane hidden">/.test(H),
    'H1 ★ M2-a①：#search-pane 在 #sidebar 内、与 #tree/#list/#todo-pane **同级**（复用 .pane 显隐族，精确串含 hidden 初值）');
  hasTeeth('H1 #search-pane 同级就位',
    (src) => {
      const seg = sliceBetween(src, '<aside id="sidebar"', '</aside>');
      return seg.indexOf('id="search-pane"') >= 0 && /<div id="search-pane" class="pane hidden">/.test(src);
    },
    H, repAll(H, '<div id="search-pane" class="pane hidden">', '<div id="search-pane" class="pane">'));
  // ★ v2.19 B1：T3 面板 #type-pane 整族退役 → H1b 由「#type-pane 同级就位」换锚为
  //   「#type-ops 操作条就位（.sidebar-head 内 + hidden 初值）」。断言随实现搬家、一条不删。
  hasTeeth('H1b #type-ops 操作条就位（hidden 初值）',
    (src) => {
      const seg = sliceBetween(src, '<aside id="sidebar"', '</aside>');
      return seg.indexOf('id="type-ops"') >= 0 && /<div id="type-ops" class="type-ops hidden">/.test(src);
    },
    H, repAll(H, '<div id="type-ops" class="type-ops hidden">', '<div id="type-ops" class="type-ops">'));
  // H1d（B1 反向钉）：#type-pane 退役 → index.html 零残留（含注释外正文；htmlNC 剥 HTML 注释）。
  ok(htmlNC(H).indexOf('id="type-pane"') < 0,
    'H1d ★ v2.19 B1：T3 面板 #type-pane 已退役（index.html 零残留反向钉）');
  hasTeeth('H1d index.html 零 id="type-pane"',
    (src) => htmlNC(src).indexOf('id="type-pane"') < 0,
    H, repAll(H, '<div id="tree" class="pane"></div>', '<div id="type-pane" class="pane hidden"></div>\n      <div id="tree" class="pane"></div>'));
  // H1c（T4）：#recent-pane 与 #search-pane 同口径 —— #sidebar 内 + 带 hidden 初值。
  //   锚 = 该行唯一字面量（`id="recent-pane"` 全仓只此一处）→ 无共锚风险。
  hasTeeth('H1c #recent-pane 同级就位（hidden 初值）',
    (src) => {
      const seg = sliceBetween(src, '<aside id="sidebar"', '</aside>');
      return seg.indexOf('id="recent-pane"') >= 0 && /<div id="recent-pane" class="pane hidden">/.test(src);
    },
    H, repAll(H, '<div id="recent-pane" class="pane hidden">', '<div id="recent-pane" class="pane">'));
}
const AST = sliceBetween(R, 'function applySideTab() {', '\n}\n');
{
  const ACSEG = sliceBetween(R, 'function applyCollapse() {', '\n}\n');
  ok(/settings\.sideTab === 'search'/.test(AST) && /searchPaneEl\.classList\.toggle\('hidden', !isSearch\)/.test(AST)
    && /document\.body\.classList\.toggle\('side-tab-search'/.test(AST) && /applySideTab\(\);/.test(ACSEG),
    'H2 ★ M2-a②：applySideTab() 按 settings.sideTab 互斥显隐（body.side-tab-search + #search-pane.hidden）；applyCollapse 收口调用');
  hasTeeth('H2 applySideTab 收口调用',
    (src) => /settings\.sideTab === 'search'/.test(sliceBetween(src, 'function applySideTab() {', '\n}\n'))
      && /applySideTab\(\);/.test(sliceBetween(src, 'function applyCollapse() {', '\n}\n')),
    // ★ v2.19 B1 换锚：原锚 `'  applySideTab(); // v2.18 M2'` 随调用点注释同步改写而失效 →
    //   改锚**注释无关**的唯一调用形态（调用在 applyCollapse 内，全仓仅此一处 `applySideTab();`）。
    R, repAll(R, '  applySideTab();', '  applySideTabX();'));
  // H2b（T4）：applySideTab 三路 → 四路 —— recent 分支须同时落 body class + #recent-pane 显隐。
  //   锚 = `settings.sideTab === 'recent'`（本行唯一字面量）。
  const H2B_OK = (src) => /settings\.sideTab === 'recent'/.test(sliceBetween(src, 'function applySideTab() {', '\n}\n'))
    && /recentPaneEl\.classList\.toggle\('hidden', !isRecent\)/.test(sliceBetween(src, 'function applySideTab() {', '\n}\n'))
    && /document\.body\.classList\.toggle\('side-tab-recent', isRecent\)/.test(sliceBetween(src, 'function applySideTab() {', '\n}\n'));
  ok(H2B_OK(R),
    'H2b ★ T4：applySideTab() 扩第四路（settings.sideTab === \'recent\' → body.side-tab-recent + #recent-pane.hidden 互斥）');
  hasTeeth('H2b applySideTab 第四路 recent 分支',
    H2B_OK, R, repAll(R, "settings.sideTab === 'recent'", "settings.sideTab === 'recentX'"));
  // H2c（v2.18 M11 · V18-09 二期 · T6）：applySideTab 四路 → 五路 —— ai 分支须同时落 body class + #ai-res-pane 显隐。
  //   锚 = `settings.sideTab === 'ai'`（本行唯一字面量）。
  const H2C_OK = (src) => /settings\.sideTab === 'ai'/.test(sliceBetween(src, 'function applySideTab() {', '\n}\n'))
    && /aiResPaneEl\.classList\.toggle\('hidden', !isAi\)/.test(sliceBetween(src, 'function applySideTab() {', '\n}\n'))
    && /document\.body\.classList\.toggle\('side-tab-ai', isAi\)/.test(sliceBetween(src, 'function applySideTab() {', '\n}\n'));
  ok(H2C_OK(R),
    'H2c ★ v2.18 M11 · T6：applySideTab() 扩第五路（settings.sideTab === \'ai\' → body.side-tab-ai + #ai-res-pane.hidden 互斥）');
  hasTeeth('H2c applySideTab 第五路 ai 分支',
    H2C_OK, R, repAll(R, "settings.sideTab === 'ai'", "settings.sideTab === 'aiX'"));
  hasTeeth('H2c applySideTab 第五路 ai 落 body class',
    H2C_OK, R, repAll(R, "document.body.classList.toggle('side-tab-ai', isAi)", "document.body.classList.toggle('side-tab-aiX', isAi)"));
}
{
  const RAILB = sliceBetween(R, 'const RAIL_TABS = [', '];');
  // v2.18 T4：口径变化（标签数 3 → 4）→ 收紧计数并追加 recent 判据（一律不删断言）。
  // v2.18 M11：口径变化（标签数 4 → 5）→ 收紧计数并追加 ai 判据（一律不删断言）。
  // ★ v2.19 B1：口径变化（标签数 5 → 8）→ types 退役 + 四类内容标签入列，再收紧计数（一律不删断言）。
  // ★ 批 7c（REQ-2307）口径迁移：8 → 11；v3.1 批次六（走查 #4）：11 → 12（+studio 收尾）。
  //   本断言只钉「id 齐备 + 计数」，顺序精确归 _check_v219_b1b.js A2 与 _check_v3_rail11.js A2。
  ok(/id: 'docs'/.test(RAILB) && /id: 'search'/.test(RAILB) && /id: 'diary'/.test(RAILB)
    // v3.10（迭代 #2）：note 标签退役（合并进 excerpt），「id 齐备」子句同步去掉 note
    && /id: 'meeting'/.test(RAILB) && /id: 'todo'/.test(RAILB)
    && /id: 'recent'/.test(RAILB) && /id: 'ai'/.test(RAILB)
    && /id: 'project'/.test(RAILB) && /id: 'task'/.test(RAILB) && /id: 'meetings'/.test(RAILB)
    && /id: 'studio'/.test(RAILB) && /id: 'excerpt'/.test(RAILB)
    && (RAILB.match(/\{ id: '/g) || []).length === 13,
    'H3 ★ M2-a③/M3/T4/M11/B1/7c/批次六/v3.5：RAIL_TABS = 12 项（既有八项 + 工作族三 + studio + excerpt；v3.10 删 note 合并进 excerpt；侧栏折叠白名单归一自动纳入新 tab）');
  hasTeeth('H3 RAIL_TABS 含 search',
    (src) => /id: 'search'/.test(sliceBetween(src, 'const RAIL_TABS = [', '];')),
    R, repAll(R, "{ id: 'search', glyph:", "{ id: 'search2', glyph:"));
  // H3b（★ v2.19 B1 换锚）：原钉 T3 标签 types（已退役）→ 改钉四类内容标签 diary（同范式，锚 = 本行唯一字面量）。
  hasTeeth('H3b RAIL_TABS 含 diary（B1 换锚自 types）',
    (src) => /id: 'diary'/.test(sliceBetween(src, 'const RAIL_TABS = [', '];')),
    R, repAll(R, "{ id: 'diary', glyph:", "{ id: 'diary2', glyph:"));
  // H3e（★ v2.19 B1 反向钉）：types 标签退役 → RAIL_TABS **不得**含 types。
  ok(!/id: 'types'/.test(RAILB),
    'H3e ★ v2.19 B1：RAIL_TABS 不含退役的 types 标签（反向钉；配置读到 types 由白名单归一回落 docs）');
  hasTeeth('H3e RAIL_TABS 不含 types',
    (src) => !/id: 'types'/.test(sliceBetween(src, 'const RAIL_TABS = [', '];')),
    R, repAll(R, "{ id: 'meeting', glyph:", "{ id: 'types', glyph:"));
  // H3c（T4）：第 4 标签 recent 须被钉住（删/改名即 FAIL）—— 与 H3b 同范式，锚 = 本行唯一字面量。
  hasTeeth('H3c RAIL_TABS 含 recent',
    (src) => /id: 'recent'/.test(sliceBetween(src, 'const RAIL_TABS = [', '];')),
    R, repAll(R, "{ id: 'recent', glyph:", "{ id: 'recent2', glyph:"));
  // H3d（M11）：第 5 标签 ai 须被钉住（删/改名即 FAIL）—— 与 H3c 同范式，锚 = 本行唯一字面量。
  hasTeeth('H3d RAIL_TABS 含 ai',
    (src) => /id: 'ai'/.test(sliceBetween(src, 'const RAIL_TABS = [', '];')),
    R, repAll(R, "{ id: 'ai', glyph:", "{ id: 'ai2', glyph:"));
}
{
  const CMDB = sliceBetween(R, 'const CMD_ITEMS = [', '\n];');
  ok(/if \(mod && e\.shiftKey && e\.key\.toLowerCase\(\) === 'f'\) \{[\s\S]{0,500}?gotoSearchTab\(\)/.test(R)
    && /id: 'search'[\s\S]{0,140}?run: \(\) => gotoSearchTab\(\)/.test(CMDB),
    'H4 ★ M2-a④：Ctrl+Shift+F 与 CMD_ITEMS.search 均指向 gotoSearchTab()（切标签 + 聚焦面板；命令 id 不变）');
  hasTeeth('H4 命令入口指向切标签',
    (src) => /id: 'search'[\s\S]{0,140}?run: \(\) => gotoSearchTab\(\)/.test(sliceBetween(src, 'const CMD_ITEMS = [', '\n];')),
    R, repAll(R, '() => gotoSearchTab()', '() => void 0'));
}
{
  // H5 完整清单判据抽成具名谓词 → ok() 与 H5a/H5b 的牙共用同一表达式（删任一节点行即 FAIL）。
  //   ★ M3 口径搬迁（清单 §3.4）：T1 内容的互斥锚由 #type-dock 换为包容器 #type-pane ——
  //     #type-dock 的显隐改由 styles.css 的**独立规则**承担（契约 §3.2a：只隐包容器时
  //     getComputedStyle(#type-dock) 不返回 none，探针 X3b 会红）。**换锚不删断言**。
  //   微批（审查岗发现）：每个选择器谓词**必须加词边界** `(?![\w-])`；
  //   否则 `#tree,`→`#treeX,` 这类「加后缀」变异下，无边界子串仍命中 → 正面断言偏松、只靠逗号配对牙兜住，
  //   一旦该牙失效就静默失去判别力。加边界后，此变异由 ok() 自身抓到（见 H5a 自证）。
  const H5_OK = (cssSrc) => {
    const c = cssNC(cssSrc);
    return /body\.side-tab-search \.sidebar-head(?![\w-])/.test(c) && /body\.side-tab-search #side-tools(?![\w-])/.test(c)
      && /body\.side-tab-search #type-ops(?![\w-])/.test(c) && /body\.side-tab-search #tree(?![\w-])/.test(c)
      && /body\.side-tab-search #list(?![\w-])/.test(c) && /body\.side-tab-search #todo-pane(?![\w-])/.test(c)
      // v2.18 T4：清单追加 #recent-pane（T2 档须隐 T4 面板 → 四路互斥）
      && /body\.side-tab-search #recent-pane(?![\w-])/.test(c)
      // v2.18 M11：清单追加 #ai-res-pane（T2 档须隐 T6 面板 → 五路互斥）
      && /body\.side-tab-search #ai-res-pane(?![\w-])/.test(c);
  };
  ok(H5_OK(S),
    'H5 ★ M2-a/T4/M11/B1 互斥：T2 档下 T1 内容（.sidebar-head/#side-tools/#type-ops/#tree/#list/#todo-pane）+ T4 面板 #recent-pane + T6 面板 #ai-res-pane 整体隐藏（body.side-tab-search；非叠加）');
  // ★ v2.18 M3 窄批「门禁锚唯一化」：本组三条牙（H5a/H5/H5b）改**三向解耦**——
  //   ① 谓词一律**单目的**（各管一个选择器行），不再共用整块 H5_OK：
  //      原 H5a/H5b 谓词 = H5_OK ⇒ 任一 T2 节点被外部变异都会让另一条的 pristine 归假 → 相互牵连（红噪）。
  //   ② 变异锚两两不同行 ⇒ 任一条的「替换型」变异不会再抹掉另一条的锚（原 H5a 与 H5 共用 `#tree,` 行）。
  //   ★ 取舍记录：原 H5a 是「整块自守护」（谓词直指 H5_OK 本体，能抓「正断言被放松」）；
  //     为解耦降级为单目的谓词 —— 「正断言被放松」的守护由正向断言 ok(H5_OK(S)) 本体承担。
  hasTeeth('H5a #tree 行词边界（#tree,→#treeX, 须翻红）',
    (src) => /body\.side-tab-search #tree(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-search #tree,', 'body.side-tab-search #treeX,'));
  hasTeeth('H5 搜索档隐藏 T1 内容（#list 行变异）',
    (src) => /body\.side-tab-search #list(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-search #list,', 'body.side-tab-search #listX,'));
  // H5b（第 11 项）：per-node 钉 #side-tools **自身** —— 上面那条牙的变异锚是 #list 行，删 #side-tools 行它不会响；
  //   故保留一条**独立**牙：删掉 `body.side-tab-search #side-tools,` 须使本牙翻红。
  //   判据说明：这是【既有弱点】（实现本身正确 —— #side-tools 在 .sidebar-head 内，祖先隐藏后本已不渲染），
  //   补的是**静态守护**：per-node 钉住该节点，防「误删此行使互斥退化到只靠祖先」的回流。
  hasTeeth('H5b #side-tools per-node 钉（删该行须翻红）',
    (src) => /body\.side-tab-search #side-tools(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-search #side-tools,', ''));
  // H5d（★ v2.19 B1 换锚）：原「T2 档 #type-dock 自身显式 display:none」→ 改锚 **#type-ops**（#type-ops 在
  //   .sidebar-head 内、与 #side-tools 同族，祖先隐藏不改变自身 computed.display → 须 per-node 显式命中）。
  //   这是探针 X3b 的静态前置（X3b 已随实现搬家断 typeOps==='none'）。
  //   ★ ok() 镜像：给行为本身一条正脸断言 —— 牙失败只报「有牙自证：…」易被 triage 误读成「仪器坏了」。
  //   ★ 变异锚用**前缀形态**（不锚整串 `{ display: none; }`）：实现改格式时锚仍命中，避免 no-op → 牙自失败。
  const H5D_OK = (src) => /body\.side-tab-search #type-ops(?![\w-])/.test(cssNC(src));
  ok(H5D_OK(S), 'H5d ★ v2.19 B1：T2 档 #type-ops 自身显式 display:none（探针 X3b 的静态前置；原锚 #type-dock）');
  hasTeeth('H5d T2 档 #type-ops 自身显式 display:none',
    H5D_OK, S, repAll(S, 'body.side-tab-search #type-ops', 'body.side-tab-search #type-opsX'));
}
// H5c（★ v2.19 B1 口径变化）：T3 档（body.side-tab-types）**整族退役** —— 原「T3 档互斥清单」失去宿主
//   （四类内容视图与 docs 同档、无独立 body class；#type-pane / #type-dock 选择器全删）。
//   ★ 断言随实现搬家、一条不删：原 H5c / H5c-b / H5c-c 三条正/反向钉 → 改**三条反向钉**
//     （T3 档位规则零残留 + #type-dock 选择器零残留 + #type-pane 选择器零残留）。
//   ★★ 共锚纪律：三条牙变异锚**两两不同行**（H5c 锚 `.sidebar-head {...}` 规则；H5c-b 锚 `.type-ops-row {`；
//     H5c-c 锚 `.type-ops { padding-top: 4px; }`）—— 共锚会让一条的变异抹掉另一条的锚 → no-op → 红噪。
{
  const H5C_REV = (src) => !/body\.side-tab-types/.test(cssNC(src));
  ok(H5C_REV(S), 'H5c ★ v2.19 B1：T3 档位规则已整族退役（styles.css 零 body.side-tab-types 残留；四类标签与 docs 同档）');
  hasTeeth('H5c T3 档规则零残留（注入 body.side-tab-types 行须翻红）',
    H5C_REV, S, repAll(S, '.sidebar-head { padding: 8px 14px 8px; border-bottom: 1px solid var(--line); }',
      'body.side-tab-types #tree { display: none; }\n.sidebar-head { padding: 8px 14px 8px; border-bottom: 1px solid var(--line); }'));
  // H5c-b（★ v2.19 B1 换锚）：原「T3 档不得隐 #type-dock」（#type-dock 已整族退役）→ 改**反向钉**：
  //   styles.css **全文件**零 `#type-dock` / `.type-dock` 选择器（id 与类两种形态均覆盖；cssNC 剥块注释）。
  const H5CB_OK = (src) => !/(#type-dock|\.type-dock)(?![\w-])/.test(cssNC(src));
  ok(H5CB_OK(S), 'H5c-b ★ v2.19 B1：#type-dock 已整族退役（styles.css 零 id/类选择器残留，反向钉）');
  hasTeeth('H5c-b styles.css 零 #type-dock 选择器（注入须翻红）',
    H5CB_OK, S, repAll(S, '.type-ops-row {', '.type-dock .type-ops-row {'));
  // H5c-c（★ v2.19 B1 换锚）：原「T3 档不得隐 #type-pane」（#type-pane 已退役）→ 改**反向钉**：
  //   styles.css **全文件**零 `#type-pane` 选择器。
  const H5CC_OK = (src) => !/#type-pane(?![\w-])/.test(cssNC(src));
  ok(H5CC_OK(S), 'H5c-c ★ v2.19 B1：#type-pane 已退役（styles.css 零 #type-pane 选择器残留，反向钉）');
  hasTeeth('H5c-c styles.css 零 #type-pane 选择器（注入须翻红）',
    H5CC_OK, S, repAll(S, '.type-ops { padding-top: 4px; }', '#type-pane { display: none; }\n.type-ops { padding-top: 4px; }'));
}
// H5e（T4 新增面）：T4「最近」档互斥 —— body.side-tab-recent 下 T1 内容 + #type-pane + #search-pane 整体隐藏（8 条）。
//   ★ 与 H5/H5c 同范式：H5e 正断言（整块清单）+ 三条单目的牙（各管一行，锚两两不同）+ 两条反向钉。
//   ★ 反向钉（H5e-b/H5e-c）：T4 档**不得**隐自身面板 #recent-pane，也不得误隐 #type-dock（#type-dock 是 T3 面板内容，
//     按本批口径已由 M2 段独立规则只隐 T2 档；若有人把它塞进 T4 档同样致命 → 一并钉住）。
{
  const H5E_OK = (cssSrc) => {
    const c = cssNC(cssSrc);
    return /body\.side-tab-recent \.sidebar-head(?![\w-])/.test(c) && /body\.side-tab-recent #side-tools(?![\w-])/.test(c)
      && /body\.side-tab-recent #tree(?![\w-])/.test(c) && /body\.side-tab-recent #list(?![\w-])/.test(c)
      && /body\.side-tab-recent #todo-pane(?![\w-])/.test(c) && /body\.side-tab-recent #type-ops(?![\w-])/.test(c)
      && /body\.side-tab-recent #search-pane(?![\w-])/.test(c)
      // v2.18 M11：清单追加 #ai-res-pane（T4 档须隐 T6 面板 → 五路互斥）
      && /body\.side-tab-recent #ai-res-pane(?![\w-])/.test(c);
  };
  ok(H5E_OK(S),
    'H5e ★ T4/M11/B1 互斥：T4 档下 T1 内容（.sidebar-head/#side-tools/#type-ops/#tree/#list/#todo-pane）+ #search-pane + T6 面板 #ai-res-pane 整体隐藏（body.side-tab-recent；8 条，非叠加）');
  // 单目的牙（锚两两不同行）：① `#tree,` 行 ② `#side-tools,` 行 ③ `#search-pane { … }` 收尾行
  hasTeeth('H5e T4 档 #tree 行词边界（#tree,→#treeX, 须翻红）',
    (src) => /body\.side-tab-recent #tree(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-recent #tree,', 'body.side-tab-recent #treeX,'));
  hasTeeth('H5e T4 档 #side-tools per-node 钉（删该行须翻红）',
    (src) => /body\.side-tab-recent #side-tools(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-recent #side-tools,', ''));
  hasTeeth('H5e T4 档 #search-pane 收尾行钉（删该行须翻红）',
    (src) => /body\.side-tab-recent #search-pane(?![\w-])/.test(cssNC(src)),
    // ★ v2.18 M11：T4 块末尾新增 `#ai-res-pane` 行 → 原锚 `#search-pane { display: none; }` 整串已不存在
    //   （现为逗号续行 `body.side-tab-recent #search-pane,`）。锚随实现搬家（不删断言）。
    S, repAll(S, 'body.side-tab-recent #search-pane,', ''));
  // 反向钉（H5e-b）：T4 档**不得**隐自身面板 #recent-pane（否则 T4 面板永远空白）。
  //   锚 = `body.side-tab-recent #type-ops` 行（B1 换锚；与上方三条牙错开）。
  //   ★ 语义订正记录：本段原拟照 H5c-c 设「T4 档不得隐 #type-pane」的对称守卫 —— **实现后实证该假设错误**：
  //     T3 档下 #type-pane 是**面板本体**（不得隐）；而 T4 档下 #type-pane 是**别档内容**（四路互斥下**必须**隐）。
  //     两档语义相反，直接照搬 = 同源假红。故该向改为**正断言**（已并入 H5E_OK），不设反向钉。
  const H5EB_OK = (src) => !/body\.side-tab-recent #recent-pane(?![\w-])/.test(cssNC(src));
  ok(H5EB_OK(S), 'H5e-b ★ T4：T4 档不得隐自身面板 #recent-pane（它是 T4 档可见内容）');
  hasTeeth('H5e-b T4 档不得隐 #recent-pane（注入该规则须翻红）',
    H5EB_OK, S, repAll(S, 'body.side-tab-recent #type-ops,',
      'body.side-tab-recent #recent-pane, body.side-tab-recent #type-ops,'));
  // H5f（M11 新增面）：T6「AI 资源」档互斥 —— body.side-tab-ai 下 T1 内容 + #type-ops
  //   + #recent-pane + #search-pane 整体隐藏（8 条）。★ 与 H5e 同范式：正断言（整块清单）+ 单目的牙 + 反向钉。
  const H5F_OK = (cssSrc) => {
    const c = cssNC(cssSrc);
    return /body\.side-tab-ai \.sidebar-head(?![\w-])/.test(c) && /body\.side-tab-ai #side-tools(?![\w-])/.test(c)
      && /body\.side-tab-ai #tree(?![\w-])/.test(c) && /body\.side-tab-ai #list(?![\w-])/.test(c)
      && /body\.side-tab-ai #todo-pane(?![\w-])/.test(c) && /body\.side-tab-ai #type-ops(?![\w-])/.test(c)
      && /body\.side-tab-ai #recent-pane(?![\w-])/.test(c)
      && /body\.side-tab-ai #search-pane(?![\w-])/.test(c);
  };
  ok(H5F_OK(S),
    'H5f ★ M11/B1 互斥：T6 档下 T1 内容（.sidebar-head/#side-tools/#type-ops/#tree/#list/#todo-pane）+ #recent-pane + #search-pane 整体隐藏（body.side-tab-ai；8 条，非叠加）');
  // 单目的牙（锚两两不同行）：① `#tree,` 行 ② `#side-tools,` 行 ③ `#search-pane { … }` 收尾行
  hasTeeth('H5f T6 档 #tree 行词边界（#tree,→#treeX, 须翻红）',
    (src) => /body\.side-tab-ai #tree(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-ai #tree,', 'body.side-tab-ai #treeX,'));
  hasTeeth('H5f T6 档 #side-tools per-node 钉（删该行须翻红）',
    (src) => /body\.side-tab-ai #side-tools(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-ai #side-tools,', ''));
  hasTeeth('H5f T6 档 #search-pane 收尾行钉（删该行须翻红）',
    (src) => /body\.side-tab-ai #search-pane(?![\w-])/.test(cssNC(src)),
    S, repAll(S, 'body.side-tab-ai #search-pane { display: none; }', ''));
  // 反向钉（H5f-b）：T6 档**不得**隐自身面板 #ai-res-pane（否则 T6 面板永远空白）。
  //   锚 = `body.side-tab-ai #type-ops` 行（B1 换锚；与上方三条牙错开）。
  const H5FB_OK = (src) => !/body\.side-tab-ai #ai-res-pane(?![\w-])/.test(cssNC(src));
  ok(H5FB_OK(S), 'H5f-b ★ M11：T6 档不得隐自身面板 #ai-res-pane（它是 T6 档可见内容）');
  hasTeeth('H5f-b T6 档不得隐 #ai-res-pane（注入该规则须翻红）',
    H5FB_OK, S, repAll(S, 'body.side-tab-ai #type-ops,',
      'body.side-tab-ai #ai-res-pane, body.side-tab-ai #type-ops,'));
}
// ② M2-b：rail 顶部库切换入口（清单 §4.2 + §3.2 红线）
{
  const RAILF = sliceBetween(R, 'function renderActivityRail() {', '\n}\n');
  const iLib = RAILF.indexOf('railEl.appendChild(libBtn)');
  const iLoop = RAILF.indexOf('for (const t of railTabsForRender())'); // v3.0 批 2 口径迁移：渲染集走场景过滤/排序（RAIL_TABS 池子仍 8 项，_check_v3_scene_switch.js H 段守）
  ok(/libBtn\.id = 'rail-lib'/.test(R) && /libBtn\.className = 'rail-lib'/.test(R)
    && !/'lib-select'/.test(RAILF) && iLib >= 0 && iLoop > iLib,
    'H6 ★ M2-b：库入口 = 新 id #rail-lib + 新 class .rail-lib（不复用 .rail-tab / 不复用 id="lib-select"），且为 rail 首子项（先于标签循环）');
  hasTeeth('H6 库入口新 id/新 class',
    (src) => /libBtn\.id = 'rail-lib'/.test(src) && /libBtn\.className = 'rail-lib'/.test(src),
    R, repAll(R, "libBtn.className = 'rail-lib';", "libBtn.className = 'rail-tab';"));
  // H6c：反向钉扩到**全 renderer.js**（原 H6 的 `/'lib-select'/.test(RAILF)` 只扫 rail 切片）——
  //   且配「libBtn.id → 'lib-select'」的**配对有牙自证**（H6 的牙只变异了 className，未覆盖 id 回归）。
  //   注：全文件不能禁 'lib-select' 字样（renderer.js 合法地用 getElementById('lib-select') 取顶栏下拉），
  //       故反向钉精确锚到 **libBtn 这个入口节点**的 id/class 赋值。
  ok(!/libBtn\.id = 'lib-select'/.test(R) && !/libBtn\.className = '[^']*lib-select/.test(R),
    'H6c ★ M2-b 反向钉：#rail-lib 入口（libBtn）不得复用 id/class "lib-select"（**全 renderer.js** 扫描，非仅 rail 切片）');
  hasTeeth('H6c libBtn 未复用 lib-select（id 变异须翻红）',
    (src) => !/libBtn\.id = 'lib-select'/.test(src),
    R, repAll(R, "libBtn.id = 'rail-lib';", "libBtn.id = 'lib-select';"));
  // H6d：HTML 层 id 唯一性计数钉（清单 §3.1 原①条要求**保留**）——钉「顶栏那一个」，防 #rail-lib 复用 id="lib-select"。
  {
    const nSel = (HNC.match(/id="lib-select"/g) || []).length;
    ok(nSel === 1,
      'H6d ★ M2-b：index.html 中 id="lib-select" 恰 1 处（钉「顶栏那一个」；#rail-lib 不得复用该 id）', 'n=' + nSel);
    hasTeeth('H6d id="lib-select" 唯一（重复 id 须翻红）',
      (src) => (htmlNC(src).match(/id="lib-select"/g) || []).length === 1,
      H, repAll(H, '</body>', '<div id="lib-select"></div>\n</body>'));
  }
  ok(/id="rail-lib-peek"/.test(HNC) && /\.rail-lib-peek \{[\s\S]{0,160}?position: fixed;/.test(cssNC(S)),
    'H6b ★ M2-b：库列表浮层 #rail-lib-peek 就位（同 #doc-peek 族：position:fixed；不新增浮层族）');
  // H6b 配对有牙自证（原 H6b 只有 ok()，无牙）：HTML 就位 + CSS fixed 各一条（跨两文件，各钉一处）。
  hasTeeth('H6b #rail-lib-peek 就位（HTML 侧）',
    (src) => htmlNC(src).indexOf('id="rail-lib-peek"') >= 0,
    H, repAll(H, 'id="rail-lib-peek"', 'id="rail-lib-peekX"'));
  hasTeeth('H6b #rail-lib-peek 就位（CSS fixed 侧）',
    (src) => /\.rail-lib-peek \{[\s\S]{0,160}?position: fixed;/.test(cssNC(src)),
    S, repAll(S, '.rail-lib-peek {\n  position: fixed;', '.rail-lib-peek {\n  position: absolute;'));
}
{
  ok(/async function switchLibrary\(id, opts\) \{/.test(R)
    && /const done = await switchLibrary\(libSelect\.value/.test(R)
    && /await switchLibrary\(lib\.id/.test(R) && R.indexOf('function switchLibrary') === R.lastIndexOf('function switchLibrary'),
    'H7 ★ M2-b：切库**单一真源** switchLibrary()——顶栏 #lib-select 与 rail 库入口共用（唯一实现，不新写切库逻辑）');
  hasTeeth('H7 切库单一真源',
    (src) => /await switchLibrary\(lib\.id/.test(src),
    R, repAll(R, 'await switchLibrary(lib.id, { jumpDoc: true })', 'await void 0'));
}
// ③ M2-c：rail 键盘可达性（清单 §3.1「补三条」+ §4.3 口径纠正）
{
  ok(/<div id="activity-rail" class="activity-rail" role="toolbar" aria-orientation="vertical" aria-label="功能标签栏">/.test(HNC),
    'H8 ★ M2-c①：#activity-rail role="toolbar" + aria-orientation="vertical" + aria-label 保留（精确串钉）');
  hasTeeth('H8 容器 role/aria 就位',
    (src) => /role="toolbar" aria-orientation="vertical"/.test(src),
    H, repAll(H, ' role="toolbar" aria-orientation="vertical"', ''));
}
{
  // 自检：M1 旧留痕注释必须已撤（改为「v2.18 M2 已落地」口径），否则声明与实现漂移。
  //   注：判据串用**字符串拼接**构造——若直接写字面串，本条断言的源码自身就会命中，成恒红自指（本轮实测踩到）。
  const SELF = readSrc('_check_v216_rail.js');
  const OLD_A = '经团队' + '裁决';
  const OLD_B = '半成品' + ' a11y';
  ok(SELF.indexOf(OLD_A) < 0 && SELF.indexOf(OLD_B) < 0 && SELF.indexOf('v2.18 M2 已落地') >= 0,
    'H9 ★ M2-c②：M1 旧留痕注释已撤（改为「M2 已落地」口径，消除声明/实现漂移）');
  hasTeeth('H9 M1 留痕已撤',
    (src) => src.indexOf(OLD_A) < 0 && src.indexOf(OLD_B) < 0,
    SELF, SELF + '\n// ' + OLD_A + '：' + OLD_B + '\n');
  // H9b：注释引用的段名必须 == a11y 断言**实际所在段** —— H9 原判据只判「留痕已撤」，
  //   不判「注释引用的段名对不对」，故「注释说 D 段、断言在 H 段」这类漂移正落在门禁盲区（主理人复核指出）。
  //   ★ 自指防护：锚点串用拼接构造（本断言源码自身即含该锚）+ 只在注释块切片内取 ref，
  //     否则 indexOf/match 会命中本断言源码自身（H9 同类坑，已踩过）。
  const REF_ANCHOR = '小沈 T' + '3（rail 容器';
  const ci = SELF.indexOf(REF_ANCHOR);
  const cblk = ci >= 0 ? SELF.slice(ci, ci + 600) : '';
  const refM = cblk.match(/对应断言见\s*\*{0,2}([A-Z])\s*段/);
  const refLetter = refM ? refM[1] : '';
  const iH8 = SELF.indexOf("'H8 ★ M2-c①");
  const pre = iH8 >= 0 ? SELF.slice(0, iH8) : '';
  const secs = pre.match(/section\('([A-Z])\./g) || [];
  const actualLetter = (secs[secs.length - 1] || '').replace(/^section\('/, '').charAt(0);
  ok(refLetter === actualLetter && actualLetter === 'H',
    'H9b ★ M2-c②：注释引用的段名 == a11y 断言**实际所在段**（H 段；防「注释说 X 段、断言在 Y 段」漂移）',
    'ref=' + refLetter + ' actual=' + actualLetter);
  hasTeeth('H9b 注释段名与实际段一致（改指须翻红）',
    (src) => {
      const a = src.indexOf(REF_ANCHOR);
      const blk = a >= 0 ? src.slice(a, a + 600) : '';
      const m2 = blk.match(/对应断言见\s*\*{0,2}([A-Z])\s*段/);
      return (m2 ? m2[1] : '') === actualLetter;
    },
    SELF, repAll(SELF, '对应断言见 **H 段**', '对应断言见 **D 段**'));
}
{
  const KDFN = sliceBetween(R, 'function onRailKeydown(e) {', '\n}\n');
  ok(KDFN.length > 100 && /'ArrowDown'/.test(KDFN) && /'ArrowUp'/.test(KDFN)
    && /'Home'/.test(KDFN) && /'End'/.test(KDFN) && /'Enter'/.test(KDFN)
    && !/ArrowLeft|ArrowRight/.test(KDFN)
    && /railEl\.addEventListener\('keydown', onRailKeydown\)/.test(R)
    && /b\.tabIndex = \(t\.id === active\) \? 0 : -1;/.test(R),
    'H10 ★ M2-c③：onRailKeydown 就位（↑/↓ + Home/End + Enter/Space 激活 + keydown 绑定 + roving tabindex）；'
      + '垂直 toolbar **不用 ←/→**（APG，纠正 M1 口径）');
  hasTeeth('H10 键盘模型 + 绑定存在',
    (src) => /railEl\.addEventListener\('keydown', onRailKeydown\)/.test(src),
    R, repAll(R, "railEl.addEventListener('keydown', onRailKeydown);", 'void 0;'));
  hasTeeth('H10b 方向键口径（垂直 → ↑/↓，禁 ←/→）',
    (src) => {
      const k = sliceBetween(src, 'function onRailKeydown(e) {', '\n}\n');
      return /'ArrowUp'/.test(k) && !/ArrowLeft|ArrowRight/.test(k);
    },
    R, repAll(R, "case 'ArrowUp': e.preventDefault();", "case 'ArrowLeft': e.preventDefault();"));
}
// ④ M2-c a11y 实现红灯闭环（主理人复核 R1/R2/P2）：焦点还原 / 去 dedupe / 落点修正
{
  // H11（R2）：键盘去重已移除 —— railKbdActivateAt 标识零残留（反向钉）。去重会吞掉紧随键盘激活的真实鼠标点击。
  ok(/railKbdActivateAt/.test(jsNC(R)) === false,
    'H11 ★ M2-c（R2）：键盘去重标识 railKbdActivateAt 已移除（反向钉；防「吞真实鼠标点击」回流）');
  hasTeeth('H11 去 dedupe（注入去重标识须翻红）',
    (src) => !/railKbdActivateAt/.test(jsNC(src)),
    R, repAll(R, 'function renderActivityRail() {', 'let railKbdActivateAt = 0;\nfunction renderActivityRail() {'));
}
{
  // H12（R1）：焦点还原走**显式来源标志** —— onRailKeydown 的 Enter/Space 置位 → renderActivityRail 收尾消费清零并聚焦选中标签。
  const RAR = sliceBetween(R, 'function renderActivityRail() {', '\n}\n');
  const KDFN = sliceBetween(R, 'function onRailKeydown(e) {', '\n}\n');
  ok(/let railKbdRestoreFocus = false;/.test(R)
    && /railKbdRestoreFocus = true;/.test(KDFN)
    && /if \(railKbdRestoreFocus\) \{/.test(RAR) && /railKbdRestoreFocus = false;/.test(RAR)
    && /rail-tab\[data-tab="' \+ active \+ '"\]/.test(RAR),
    'H12 ★ M2-c（R1）：焦点还原用**显式来源标志**（Enter/Space 置位 → renderActivityRail 收尾消费清零 + 聚焦选中标签）');
  hasTeeth('H12 焦点还原收尾消费',
    (src) => /if \(railKbdRestoreFocus\) \{/.test(sliceBetween(src, 'function renderActivityRail() {', '\n}\n')),
    R, repAll(R, 'if (railKbdRestoreFocus) {', 'if (false) {'));
}
{
  // H13（P2）：焦点不在 rail 时，↓ 与 ↑ **都落选中项**（tabs[inRail ? … : i]），非「选中项±1」。
  const KDFN2 = sliceBetween(R, 'function onRailKeydown(e) {', '\n}\n');
  ok(/tabs\[inRail \? \(i \+ 1\) % tabs\.length : i\]\.focus\(\)/.test(KDFN2)
    && /tabs\[inRail \? \(i - 1 \+ tabs\.length\) % tabs\.length : i\]\.focus\(\)/.test(KDFN2),
    'H13 ★ M2-c（P2）：焦点不在 rail 时 ↓/↑ **都直接落选中项**（tabs[inRail ? … : i]）');
  hasTeeth('H13 P2 落点修正（↓ 退化须翻红）',
    (src) => /tabs\[inRail \? \(i \+ 1\) % tabs\.length : i\]\.focus\(\)/.test(sliceBetween(src, 'function onRailKeydown(e) {', '\n}\n')),
    R, repAll(R, 'tabs[inRail ? (i + 1) % tabs.length : i].focus()', 'tabs[(i + 1) % tabs.length].focus()'));
}

// ============================================================================
section('I. ★ v2.18 M9 新增面：悬浮球回归（#bubble）');
// ============================================================================
// 总规划 §2 M9 五条交付判据逐条落断言；§3 B 组结论 = 既有 FAB 反向钉**逐条不删不改**
//   （命名切 `bubble` 后「renderer.js / index.html / styles.css 零 fab* 标识符」仍成立），
//   语义变更登记见 docs/v2.18/v2.18 M9 交付包.md §8。
// 切片一律走**整行标记区**（禁相邻函数名）；谓词一律先剥注释（codeOnly 口径 = jsNC/cssNC）。
const M9A = '/* v2.18 M9_BUBBLE_BEGIN */';
const M9B = '/* v2.18 M9_BUBBLE_END */';
const M9RAW = sliceBetween(R, M9A, M9B);
const M9CODE = jsNC(M9RAW);
const CAPSA = '/* v2.18 M9_BUBBLE_CAPS_BEGIN */';
const CAPSB = '/* v2.18 M9_BUBBLE_CAPS_END */';
const CAPSRAW = sliceBetween(R, CAPSA, CAPSB);
const CAPSCODE = jsNC(CAPSRAW);
const M9CSSA = '/* ===== v2.18 M9：';
const M9CSSB = '/* ===== /v2.18 M9 ===== */';
const M9CSSRAW = sliceBetween(S, M9CSSA, M9CSSB);
const M9CSS = cssNC(M9CSSRAW);

// ---- I-A DOM（index.html 三件 + 语义标签）----
{
  const HN = htmlNC(H);
  ok(HN.indexOf('id="bubble"') >= 0 && HN.indexOf('id="bubble-ball"') >= 0 && HN.indexOf('id="bubble-ring"') >= 0,
    'I1 ★ M9：index.html 悬浮球三件齐备（#bubble / #bubble-ball / #bubble-ring）');
  ok(/<button type="button" id="bubble-ball"/.test(HN),
    'I2 球体用真 <button>（语义标签红线：有语义标签就不得用 div 承接点击）');
  ok(/id="bubble-ring"[^>]*role="toolbar"/.test(HN) && /aria-haspopup="true"/.test(HN) && /aria-expanded="false"/.test(HN),
    'I3 a11y：环是 role=toolbar、球体 aria-haspopup + aria-expanded 初态 false');
}

// ---- I-B 单一真源：BUBBLE_CAPS 只列 id，label/run 运行期从 CMD_ITEMS 解析 ----
{
  ok(CAPSRAW.length > 60, 'I4 ★ 找到 BUBBLE_CAPS 标记区（起止哨兵齐备）', 'len=' + CAPSRAW.length);
  ok(!/\blabel\s*:/.test(CAPSCODE) && !/\brun\s*:/.test(CAPSCODE) && !/\bhint\s*:/.test(CAPSCODE),
    'I5 ★★ 单一真源：CAPS 标记区内**零 label / 零 run / 零 hint**（不允许第二套动作表）',
    /\blabel\s*:/.test(CAPSCODE) ? '命中 label:' : (/\brun\s*:/.test(CAPSCODE) ? '命中 run:' : 'clean'));
  ok(/const BUBBLE_CAPS = \[/.test(CAPSCODE) && (CAPSCODE.match(/'[a-z-]+'/g) || []).length >= 4,
    'I6 CAPS 是 id 字符串数组（至少 4 项）',
    'n=' + ((CAPSCODE.match(/'[a-z-]+'/g) || []).length));
  // ★ 能力替身正向钉：CAPS 每个 id 必须在现役 CMD_ITEMS 里解析得到（id 打错 → 环静默少一项）
  const CMDB = sliceBetween(R, 'const CMD_ITEMS = [', '\n];');
  const CMDIDS = (CMDB.match(/id: '([^']+)'/g) || []).map((s) => s.replace(/id: '|'/g, ''));
  const CAPIDS = (CAPSCODE.match(/'(?!const)([a-z-]+)'/g) || []).map((s) => s.replace(/'/g, ''));
  const missing = CAPIDS.filter((id) => CMDIDS.indexOf(id) < 0);
  ok(CMDB.length > 500 && missing.length === 0,
    'I7 ★ 能力替身：BUBBLE_CAPS 逐 id 在现役 CMD_ITEMS 中可解析（零丢失、零拼错）',
    'capIds=' + CAPIDS.length + ' 未命中=' + (missing.join(',') || '无'));
  ok(/CMD_ITEMS\.find\(\(x\) => x\.id === id\)/.test(M9CODE),
    'I8 ★ 渲染期按 id 从 CMD_ITEMS 解析（不复制动作实现）');
  // ★ v2.19.1 迁移（断言随实现搬家，不删断言）：环内条目正文由**中文 label** 改为**内联 SVG 图标**
  //   （用户反馈：「散开的按钮能用icon的吗，你这个文字都超出按钮范围了」—— 38×38 小圆里塞
  //   「打开今天日记」这类 label 必然溢出）。原钉 `b.textContent = it.label` 的**语义**不变：
  //   label 仍必须取自 CMD_ITEMS，只是承载位置从可见文字搬到 aria-label（可访问性由它承担）。
  ok(/b\.setAttribute\('aria-label', it\.label\);/.test(M9CODE) && !/b\.textContent = it\.label;/.test(M9CODE),
    'I9 ★ 环内文案取自 CMD_ITEMS 的 label（v2.19.1 搬到 aria-label；可见 textContent 已退役）');
  ok(/b\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\(BUBBLE_ICONS\[it\.id\] \|\| 'dot'\) : '';/.test(M9CODE),
    'I9b ★★ 环内正文 = 内联 SVG 图标（BUBBLE_ICONS 纯展示映射 + typeof 守卫静默降级）');
  {
    // ★ 能力替身（④ 每条反向钉必配正向钉）：BUBBLE_ICONS 的每个取值必须在 icons.js 里**真有**
    //   —— 否则映射到幽灵名字 → 全部退化成兜底小圆，而上面两条仍然 PASS（假绿）。
    let ICON_API = null;
    try { ICON_API = new Function(readSrc('icons.js') + '\nreturn { iconNames: iconNames };')(); } catch (_) { ICON_API = null; }
    const mMap = /const BUBBLE_ICONS = \{([^}]*)\};/.exec(M9RAW);
    let BIMAP = null;
    try { BIMAP = mMap ? new Function('return ({' + mMap[1] + '});')() : null; } catch (_) { BIMAP = null; }
    const names = ICON_API ? ICON_API.iconNames() : [];
    const ghosts = (BIMAP && names.length)
      ? Object.keys(BIMAP).filter((k) => names.indexOf(BIMAP[k]) < 0).map((k) => k + '→' + BIMAP[k])
      : ['(icons.js 或 BUBBLE_ICONS 解析失败)'];
    ok(!!BIMAP && names.length > 0 && ghosts.length === 0,
      'I9c ★★ 能力替身：BUBBLE_ICONS 逐值在 icons.js 图标集中真有（零幽灵名，否则全退化成兜底）',
      'ghost=' + (ghosts.join(',') || '无'));
    // ★ 有牙自证：把图标注入改回「中文 label 直写」→ 本组必须翻红（这就是 38×38 溢出的回归钉）
    hasTeeth('I9 环内正文必须是图标注入（回退 textContent 须翻红）',
      (src) => {
        const s = jsNC(sliceBetween(src, M9A, M9B));
        return /b\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\(BUBBLE_ICONS\[it\.id\] \|\| 'dot'\) : '';/.test(s)
          && !/b\.textContent = it\.label;/.test(s);
      },
      R,
      repAll(R,
        "b.innerHTML = (typeof iconSvg === 'function') ? iconSvg(BUBBLE_ICONS[it.id] || 'dot') : '';",
        "b.textContent = it.label;"));
  }
}

// ---- I-C 关闭逻辑：规避 closeFloat 缺陷，同步显隐、唯一开态 ----
{
  ok(M9RAW.length > 1200, 'I10 ★ M9 段非空（后续否定断言的前提，防「段为空 → 恒真假绿」）', 'len=' + M9RAW.length);
  ok(!/closeFloat\(/.test(M9CODE),
    'I11 ★★ 关闭逻辑不走 closeFloat（规避其已知「重入 + gen 校验 → 元素永久卡可见」缺陷）');
  ok(!/is-closing|__closeGen|__closing/.test(M9CODE),
    'I12 ★★ M9 段内零 closeFloat 状态机痕迹（is-closing / __closeGen / __closing）');
  ok((M9CODE.match(/classList\.add\('ring-on'\)/g) || []).length === 1
    && (M9CODE.match(/classList\.remove\('ring-on'\)/g) || []).length === 1,
    'I13 ★ 环的显隐唯一真源：ring-on 唯一加（show）+ 唯一减（hide）');
  ok(/function showBubbleRing\(\) \{/.test(M9CODE) && /function hideBubbleRing\(\) \{/.test(M9CODE)
    && /bubbleEl\.classList\.remove\('ring-on'\);/.test(M9CODE),
    'I14 ★ hideBubbleRing 第一句即落终态（「状态清除第一步」：先落终态再做收尾）');
}

// ---- I-D 位置记忆 ----
{
  ok(/const p = settings && settings\.bubblePos;/.test(M9CODE),
    'I15 ★ 位置真源：读 settings.bubblePos');
  ok((M9CODE.match(/persist\(\{ bubblePos: pos \}\);/g) || []).length === 1,
    'I16 ★ 拖拽结束才写盘一次（持久化调用恰好 1 处，拖动期不逐帧写 settings）',
    'n=' + ((M9CODE.match(/persist\(\{ bubblePos: pos \}\);/g) || []).length));
  ok(!/persist\(/.test(M9CODE.replace(/persist\(\{ bubblePos: pos \}\);/, '')),
    'I17 ★ M9 段内除 bubblePos 外无其它持久化调用（不越界改别人的设置键）');
  // ---- v2.19.1 #10「水印压住内容」回归钉：球不许停在正文阅读列上 ----
  //   根因：bubblePos 绝对视口坐标 + 只在拖拽时钳制 → 窗口最大化/换屏后球停在正文正中
  //   （待机 opacity .5 + 呼吸光晕被当成「半透明水印」）。三条防线：钳制 / 压正文回落 / resize+RO 重钉。
  ok(/function bubbleReaderVisibleRect\(\) \{/.test(M9CODE) && /function bubbleOverReader\(left, top\) \{/.test(M9CODE),
    'I30 ★★ #10 压正文检测双 helper 在场（bubbleReaderVisibleRect + bubbleOverReader）');
  ok(/if \(bubbleOverReader\(left, top\)\) \{ bubbleEl\.style\.removeProperty\('left'\); bubbleEl\.style\.removeProperty\('top'\); return; \}/.test(M9CODE),
    'I31 ★★ #10 applyBubblePos 压正文回落：清内联 left/top 走 CSS 默认右下角（不覆盖 settings.bubblePos）');
  hasTeeth('I31 有牙：删压正文回落 → 翻红',
    (src) => /if \(bubbleOverReader\(left, top\)\) \{ bubbleEl\.style\.removeProperty\('left'\); bubbleEl\.style\.removeProperty\('top'\); return; \}/.test(jsNC(sliceBetween(src, M9A, M9B))),
    R,
    repAll(R, "if (bubbleOverReader(left, top)) { bubbleEl.style.removeProperty('left'); bubbleEl.style.removeProperty('top'); return; }", ''));
  ok(/Math\.min\(Math\.max\(4, Math\.round\(p\.left\)\), Math\.max\(4, \(window\.innerWidth \|\| 0\) - 44\)\)/.test(M9CODE)
    && /Math\.min\(Math\.max\(4, Math\.round\(p\.top\)\), Math\.max\(4, \(window\.innerHeight \|\| 0\) - 44\)\)/.test(M9CODE),
    'I32 ★ #10 保存位先钳回视口（口径与拖拽一致 4..dim-44，旧值来自更小窗/另一块屏也不出界）');
  hasTeeth('I32 有牙：钳制改直通（还原漂移）→ 翻红',
    (src) => /Math\.min\(Math\.max\(4, Math\.round\(p\.left\)\), Math\.max\(4, \(window\.innerWidth \|\| 0\) - 44\)\)/.test(jsNC(sliceBetween(src, M9A, M9B))),
    R,
    repAll(R, 'Math.min(Math.max(4, Math.round(p.left)), Math.max(4, (window.innerWidth || 0) - 44))', 'Math.round(p.left)'));
  ok(/window\.addEventListener\('resize', \(\) => \{ if \(bubbleEl && !bubbleEl\.classList\.contains\('hidden'\)\) applyBubblePos\(\); \}\)/.test(M9CODE),
    'I33 ★★ #10 resize 重钉：窗口尺寸变化即重估落位（根因路径：绝对坐标无 resize 重钉）');
  hasTeeth('I33 有牙：删 resize 重钉 → 翻红',
    (src) => /window\.addEventListener\('resize', \(\) => \{ if \(bubbleEl && !bubbleEl\.classList\.contains\('hidden'\)\) applyBubblePos\(\); \}\)/.test(jsNC(sliceBetween(src, M9A, M9B))),
    R,
    repAll(R, "window.addEventListener('resize', () => { if (bubbleEl && !bubbleEl.classList.contains('hidden')) applyBubblePos(); });", 'void 0;'));
  ok(/new ResizeObserver\(\(\) => \{ syncBubbleInset\(\); applyBubblePos\(\); \}\)/.test(M9CODE),
    'I34 ★ #10 AI 栏宽度变化（ResizeObserver）同步重估落位（AI 栏收展会改 #reader 宽度）');
}

// ---- I-E 默认开 + 开关 ----
{
  ok(/bubbleOn: true,/.test(M), 'I18 ★ main.js defaults：bubbleOn 默认 true（判据⑤ 默认开启）');
  ok(/bubbleOn: true,/.test(R), 'I19 ★ renderer settings 初值：bubbleOn 默认 true（init 前访问安全）');
  ok(/chkControl\('悬浮球'/.test(R), 'I20 ★★ 提供关闭开关：renderThemePanel 有「悬浮球」勾选项');
  ok(/bubbleEl\.classList\.toggle\('hidden', !on\);/.test(M9CODE),
    'I21 本体显隐唯一收口 = applyBubble()（classList.toggle hidden）');
}

// ---- I-F CSS ----
{
  ok(M9CSSRAW.length > 800, 'I22 ★ 找到 v2.18 M9 样式段（哨兵齐备）', 'len=' + M9CSSRAW.length);
  ok(/\.bubble-ball \{/.test(M9CSS) && /\.bubble-ring \{/.test(M9CSS) && /\.bubble-item \{/.test(M9CSS),
    'I23 球体 / 环 / 条目三条样式齐备');
  ok(!LITCOLOR_RE.test(M9CSS),
    'I24 ★ 零字面色值（18 主题红线：全走变量表）',
    LITCOLOR_RE.test(M9CSS) ? '命中: ' + (M9CSS.match(LITCOLOR_RE) || [])[0] : 'clean');
  const DUR = (M9CSS.match(/\b\d+(?:\.\d+)?m?s\b/g) || []).filter((d) => d !== '0s');
  ok(DUR.length === 0,
    'I25 ★ 零裸时长（时长/缓动只走 --motion-* / --ease-* Token；仅允许 0s 归零）',
    '裸值=' + (DUR.join(',') || '无'));
  const FTS = (M9CSS.match(/font-size:\s*(\d+)px/g) || []).map((s) => s.match(/(\d+)px/)[1]);
  const BADFT = FTS.filter((n) => ['10', '11', '12', '13', '15'].indexOf(n) < 0);
  ok(BADFT.length === 0, 'I26 ★ 只用既有字号档（10/11/12/13/15）', 'bad=' + (BADFT.join(',') || '无'));
  ok(/body\[data-zen='on'\] #bubble \{ display: none; \}/.test(M9CSS),
    'I27 ★ zen（无干扰）下悬浮球不出现（与 #doc-peek / #rail-lib-peek 的 zen 守卫同口径）');
  ok(/\bbubble-(ball|item|ring|aura)\b|--bubble-inset/.test(M9CSS) && !/\bfab-/i.test(M9CSS),
    'I28 ★ M9 样式段命名全走 bubble（零 fab 词干；旧族反向钉继续成立）');
}

// ---- I-J 悬停宽限窗（真机探针抓到的真实缺陷：球与条目之间的空白带）----
{
  ok(/const BUBBLE_HIDE_GRACE = \d+;/.test(M9CODE),
    'I29 ★ 存在收环宽限常量 BUBBLE_HIDE_GRACE（球与条目之间的空白带需要宽限窗）');
  ok(/bubbleEl\.addEventListener\('mouseleave', scheduleBubbleHide\);/.test(M9CODE),
    'I30 ★★ mouseleave **不直接**收环（直接收 → 鼠标扫过空白就收 → 环内条目永远点不到）');
  ok(/bubbleEl\.addEventListener\('mouseenter', cancelBubbleHide\);/.test(M9CODE),
    'I31 ★ 重新进入「球或环」即取消宽限（从空白扫到条目上时靠这条把环留住）');
  ok(/if \(bubbleDrag\) return;/.test(M9CODE)
    && /bubblePtr\.x === bubbleHidePtr\.x/.test(M9CODE)
    && /showBubbleRing\(\);/.test(M9CODE),
    'I31b ★★ 球的 mouseenter 两道守卫：拖拽中不展开 + 「指针没动」的伪 enter 不展开');
  ok(/function hideBubbleRing\(\) \{[\s\S]{0,220}?clearTimeout\(bubbleHideTimer\);/.test(M9CODE),
    'I32 ★ hideBubbleRing 收尾先清宽限 timer（防陈旧 timer 事后又收一次）');
  ok(!/closeFloat\(/.test(M9CODE) && !/scheduleFabClose/.test(M9CODE),
    'I33 ★ 宽限窗不是 closeFloat 那类状态机（单 timer + clearTimeout；也不复活旧族命名）');
}

// ---- I-K 指针真源 + 伪事件免疫（真机探针二轮抓到的两个缺陷：环凭空收起 / 拖拽后环自己冒出）----
{
  ok(/bubblePtr = \{ x: e\.clientX, y: e\.clientY \};/.test(M9CODE),
    'I34 ★★ 指针坐标真源：onBubbleMove 每次都记 bubblePtr（收环复核与伪 enter 判别共用一份）');
  ok(/\b(?:let|const) bubbleHidePtr = /.test(M9CODE)
    && /bubbleHidePtr = bubblePtr \? \{ x: bubblePtr\.x, y: bubblePtr\.y \} : null;/.test(M9CODE),
    'I37 ★ hideBubbleRing 收尾记下收起时的指针坐标（伪 enter 判别的基准）');
  ok(/function bubbleInScope\(\)/.test(M9CODE)
    && /bubbleRingEl\.querySelectorAll\('\.bubble-item'\)/.test(M9CODE)
    && /Math\.hypot\(/.test(M9CODE),
    'I35 ★★ 环作用域从 DOM 实测（球心→各条目中心距离 + 条目半径）—— 几何真源仍只在 CSS --r，不落 JS 常量');
  ok(/if \(bubbleInScope\(\)\) return;/.test(M9CODE),
    'I36 ★★ 宽限窗到点先复核：指针其实还在球/环作用域内 → 不收（治「指针静置却收到伪 mouseleave → 环凭空收起」）');
  ok(/if \(!bubbleDrag\) \{/.test(M9CODE)
    && /if \(bubbleRingOn\(\)\) \{/.test(M9CODE)
    && /if \(bubbleInScope\(\)\) cancelBubbleHide\(\); else scheduleBubbleHide\(\);/.test(M9CODE),
    'I38 ★★ 收环由「指针真实移动」驱动（pointermove 天然不产生伪事件 → 免疫 hover 抖动）');
}

// ---- I-G 有牙自证（7 条）----
hasTeeth('I5 CAPS 区内禁 label/run（第二套动作表须翻红）',
  (src) => !/\blabel\s*:/.test(jsNC(sliceBetween(src, CAPSA, CAPSB))),
  // v3.1 批次二 REQ #9：BUBBLE_CAPS 首项由 'search' 换成就地查询 'bubble-ask' ——
  //   变异锚点必须跟着实现搬家（否则 replace 不命中 → 变异没生效 → 牙静默变死）。
  //   ★ 两个方向一起改：谓词看的是「CAPS 区里不许出现 label:」，变异注入同一整串。
  R, repAll(R, "const BUBBLE_CAPS = ['bubble-ask',", "const BUBBLE_CAPS = ['bubble-ask', label: 'x',"));
hasTeeth('I11 关闭逻辑不走 closeFloat',
  (src) => !/closeFloat\(/.test(jsNC(sliceBetween(src, M9A, M9B))),
  R, repAll(R, "bubbleEl.classList.add('ring-on');", "closeFloat(bubbleEl);\nbubbleEl.classList.add('ring-on');"));
hasTeeth('I16 拖拽落盘唯一一处',
  (src) => (jsNC(sliceBetween(src, M9A, M9B)).match(/persist\(\{ bubblePos: pos \}\);/g) || []).length === 1,
  R, repAll(R, 'persist({ bubblePos: pos });', 'void 0;'));
hasTeeth('I18 main.js bubbleOn 默认 true',
  (src) => /bubbleOn: true,/.test(src),
  M, repAll(M, 'bubbleOn: true,', 'bubbleOn: false,'));
hasTeeth('I20 悬浮球开关在场',
  (src) => /chkControl\('悬浮球'/.test(src),
  R, repAll(R, "chkControl('悬浮球'", "chkControl('悬浮球OFF'"));
hasTeeth('I24 M9 段零字面色值',
  (src) => !LITCOLOR_RE.test(cssNC(sliceBetween(src, M9CSSA, M9CSSB))),
  S, repAll(S, '.bubble-ball {', '.bubble-ball { background: #123456;'));
hasTeeth('I1 index.html 悬浮球三件齐备',
  (src) => {
    const n = htmlNC(src);
    return n.indexOf('id="bubble"') >= 0 && n.indexOf('id="bubble-ball"') >= 0 && n.indexOf('id="bubble-ring"') >= 0;
  },
  H, repAll(H, '<div id="bubble-ring" class="bubble-ring"', '<div class="bubble-ring"'));
hasTeeth('I27 zen 下悬浮球隐藏',
  (src) => /body\[data-zen='on'\] #bubble \{ display: none; \}/.test(cssNC(src)),
  S, repAll(S, "body[data-zen='on'] #bubble { display: none; }", "body[data-zen='on'] #bubble { display: block; }"));
hasTeeth('I30 mouseleave 走宽限窗（直连收环须翻红）',
  (src) => /bubbleEl\.addEventListener\('mouseleave', scheduleBubbleHide\);/.test(jsNC(sliceBetween(src, M9A, M9B))),
  R, repAll(R, "bubbleEl.addEventListener('mouseleave', scheduleBubbleHide);", "bubbleEl.addEventListener('mouseleave', hideBubbleRing);"));
hasTeeth('I29 宽限常量在场',
  (src) => /const BUBBLE_HIDE_GRACE = \d+;/.test(jsNC(sliceBetween(src, M9A, M9B))),
  R, repAll(R, 'const BUBBLE_HIDE_GRACE = 350;', 'const BUBBLE_HIDE_GRACE_X = 350;'));
hasTeeth('I34 指针坐标真源在场（删掉须翻红）',
  (src) => /bubblePtr = \{ x: e\.clientX, y: e\.clientY \};/.test(jsNC(sliceBetween(src, M9A, M9B))),
  R, repAll(R, 'bubblePtr = { x: e.clientX, y: e.clientY };', 'void 0;'));
hasTeeth('I36 到点复核（改成直接收环须翻红）',
  (src) => /if \(bubbleInScope\(\)\) return;/.test(jsNC(sliceBetween(src, M9A, M9B))),
  R, repAll(R, 'if (bubbleInScope()) return;', 'void 0;'));
hasTeeth('I38 pointermove 驱动收环（整段删掉须翻红）',
  (src) => /if \(!bubbleDrag\) \{/.test(jsNC(sliceBetween(src, M9A, M9B))),
  R, repAll(R, 'if (!bubbleDrag) {', 'if (false) {'));
hasTeeth('I31b 伪 enter 守卫（放宽成无守卫须翻红）',
  (src) => /bubblePtr\.x === bubbleHidePtr\.x/.test(jsNC(sliceBetween(src, M9A, M9B))),
  R, repAll(R, 'if (bubbleHidePtr && bubblePtr && bubblePtr.x === bubbleHidePtr.x && bubblePtr.y === bubbleHidePtr.y) return;', 'void 0;'));

// ============================================================================
section('J. ★ v2.18 M10 新增面：多开产品化（V18-11 · 库级互斥登记 + 唤起协议）');
// 切片标记（★ 独立整行，禁附说明文字 —— 说明移下一行，见 M9 血的教训）
const M10A = '/* v2.18 M10_MULTI_BEGIN */';
const M10B = '/* v2.18 M10_MULTI_END */';
const M10RAW = sliceBetween(M, M10A, M10B);
const M10CODE = jsNC(M10RAW);
// 设置页开关落 renderer.js（与 M9 悬浮球开关同区）；登记/协议落 main.js
const J_M10_UI = /allowMultiInstance/.test(jsNC(R));

// ---- J-A 配置与开关（默认保守关 + 设置页开关 + persist 键名）----
{
  ok(/allowMultiInstance:\s*false/.test(jsNC(M)),
    'J1 ★ settings.allowMultiInstance 默认 false（保守默认：不开即维持现单实例行为）');
  ok(/allowMultiInstance/.test(jsNC(R)),
    'J2 ★ 设置页存在「允许多实例」开关（键名 allowMultiInstance）', 'ui=' + J_M10_UI);
  ok(/persist\(\{\s*allowMultiInstance/.test(jsNC(R)),
    'J2b ★ 开关经 persist 落盘（渲染层零 fs，只走 IPC）');
}

// ---- J-B 库级互斥登记（写点唯一 + 规范化路径）----
{
  ok(M10RAW.length > 0,
    'J3 ★ 存在 M10 标记区（登记/协议实现的单一落点）', 'len=' + M10RAW.length);
  ok(/path\.resolve\(/.test(M10CODE),
    'J4 ★ 登记键先 path.resolve 规范化（路径比较必先归一的既有纪律）');
  const regWrites = (M10CODE.match(/M10_OCCUPIED\s*\[[^\]]*\]\s*=/g) || []).length;
  ok(regWrites <= 1,
    'J5 ★★ 占用登记写点唯一（多处写 = 共锚隐患）；若为 Map/Set 形态则另计', 'writes=' + regWrites);
}

// ---- J-C 唤起协议（另立载荷标识，不复用 --open-rel）----
{
  ok(/second-instance/.test(jsNC(M)),
    'J6 ★ 唤起复用既有 second-instance 事件（不新起进程/不新窗口）');
  ok(/const M10_FOCUS_PREFIX = 'focus-'/.test(M10CODE) && /'app:focus-library'/.test(jsNC(M)),
    'J7 ★ 唤起协议另立载荷标识（focus-* 文件前缀 + app:focus-library 通道，不复用 --open-rel 语义）');
}

// ---- J-D 危险分支拒（C 方案不做：同库并发不放行）----
{
  ok(!/M10_ALLOW_SAME_LIB\s*=\s*true/.test(M10CODE),
    'J8 ★★ 危险分支拒：不存在「同库并发放行」开关（总表 §4 C 方案不做）');
}

// ---- J-E 逃生闸冻结（语义一字不改）----
{
  ok(/--allow-multi-instance/.test(jsNC(M)) && /EXCERPT_ALLOW_MULTI/.test(jsNC(M)),
    'J9 ★★ 逃生闸两处字面量原样保留（--allow-multi-instance / EXCERPT_ALLOW_MULTI）—— 语义冻结');
  ok(/const allowMulti = /.test(jsNC(M)) && /const gotLock = /.test(jsNC(M)),
    'J9b ★ allowMulti / gotLock 计算式结构不变（越界即红）');
  ok(/allowMultiInstance && !gotLock/.test(jsNC(M)) && /allowMultiInstance && !allowMulti/.test(jsNC(M)),
    'J9c ★★ 逃生态短路在库级判定之前（allowMultiInstance && !allowMulti）—— 逃生闸优先级最高');
}

// ---- J-F 生命周期（就绪登记 / 退出注销）----
{
  ok(/function m10UnregisterOccupied\(\)/.test(M10CODE),
    'J10 ★ 占用登记有反注册函数（m10UnregisterOccupied）—— 不做则登记表永久脏');
  ok(/app\.on\('will-quit'/.test(jsNC(M)) && /m10UnregisterOccupied\(\)/.test(jsNC(M)),
    'J10b ★ will-quit 挂钩反注册（退出即摘登记，避免下次启动误判「库被占用」）');
}

// ---- 有牙自证（J 段，锚用具名常量 / 唯一字面量；变异全局替换）----
// ★ M10 牙随实现同批落（断言先行期：锚目标尚不存在 → 写牙必报「锚未命中」= 假诊断）。
//   本批先落 3 条**锚已存在**的牙（J9/J9b 逃生闸冻结 + J8 危险分支拒），其余 J 段牙在对应实现单元落地时补。
hasTeeth('J9 逃生闸短路结构在场（整式改名须翻红）',
  (src) => /const allowMulti = process\.argv\.includes\('--allow-multi-instance'\)/.test(jsNC(src)),
  M, repAll(M, "const allowMulti = process.argv.includes('--allow-multi-instance')", 'const allowMultiX = process.argv.includes("--allow-multi-instance")'));
hasTeeth('J9b gotLock 结构在场（改名须翻红）',
  (src) => /const gotLock = /.test(jsNC(src)),
  M, repAll(M, 'const gotLock = ', 'const gotLockX = '));
hasTeeth('J8 危险分支拒（无同库放行开关；注入后须翻红）',
  (src) => !/M10_ALLOW_SAME_LIB\s*=\s*true/.test(jsNC(src)),
  M, M.replace('function bootstrap() {', 'function bootstrap() { var M10_ALLOW_SAME_LIB = true;'));
// ★ 以下四条牙的锚**落在 M10 标记区内** → 变异时须同时改标记区内容（repAll 全局替换即可）
hasTeeth('J3 标记区在场（整段删掉须翻红）',
  (src) => sliceBetween(src, M10A, M10B).length > 0,
  M, repAll(M, M10A, '/* M10_MULTI_DISABLED */').replace(M10B, '/* /M10_MULTI_DISABLED */'));
hasTeeth('J4 登记键 path.resolve 归一（全部去掉须翻红）',
  (src) => /const key = path\.resolve\(String\(libAbs\)\);/.test(jsNC(sliceBetween(src, M10A, M10B))),
  M, repAll(M, 'path.resolve(String(libAbs))', 'String(libAbs)'));
hasTeeth('J7 唤醒协议前缀在场（改名须翻红）',
  (src) => /M10_FOCUS_PREFIX = 'focus-'/.test(jsNC(sliceBetween(src, M10A, M10B))),
  M, repAll(M, "const M10_FOCUS_PREFIX = 'focus-';", "const M10_FOCUS_PREFIX = 'focusX-';"));
hasTeeth('J10 反注册函数在场（改名须翻红）',
  (src) => /function m10UnregisterOccupied\(\)/.test(jsNC(sliceBetween(src, M10A, M10B))),
  M, repAll(M, 'function m10UnregisterOccupied()', 'function m10UnregisterOccupiedX()'));

// ============================================================================
section('K. ★ v2.18 M9 二期【修订版】：桌面客户端图标（V18-10 · 独立置顶窗体 + 还原主窗）');
// ============================================================================
// ★★ 口径变更（用户 2026-10-15 晚 二次拍板，推翻同日早些时候的「动作环」口径）：
//   ① 样式 = **正圆小珠**（v2.19.1 快修：56×56 透明窗 + 50px CSS 正圆 + 28px 图标居中 56%；build/icon.png 仍复用）；
//   ② 作用 = 点击**还原（restore + focus）被最小化的主窗**（原动作环/DBUBBLE_CAPS/CMD_ITEMS 转发整族退役）；
//   ③ 触发 = **仅主窗最小化时显示**（restore/show/focus/closed → 隐藏），无用户开关（desktopBubbleOn 退役）。
//   ★ 本段只钉「结构性事实」（存在性 / 计数 / 联动 / 真源唯一），不钉视觉细节（那归真机探针）。
const DB_MOD = readSrc('desktop-bubble/index.js');
const DB_HTML = readSrc('desktop-bubble.html');
const DB_CSS = readSrc('desktop-bubble.css');
const DB_JS = readSrc('desktop-bubble.js');
const DB_PRELOAD = readSrc('desktop-bubble-preload.js');
const PKG_RAW = readSrc('package.json');

// ---- K1–K3 主进程窗体与模块挂载 ----
ok(/require\('\.\/desktop-bubble\/index'\)\.createDesktopBubble\(/.test(jsNC(M)),
  'K1 ★ main.js 挂载 desktop-bubble/index（require + createDesktopBubble）');
{
  // 球窗的 new BrowserWindow 落在**模块内**（desktop-bubble/index.js）而非 main.js ——
  //   因为模块持有 createDesktopBubble 闭包；main.js 侧只 require + register。
  const mMainWin = (jsNC(M).match(/new BrowserWindow\(/g) || []).length;
  ok(mMainWin === 2, 'K2 ★ main.js 内 new BrowserWindow 计数 === 2（打印窗 + 主窗；球窗不在 main.js）', 'count=' + mMainWin);
  const dBWin = (jsNC(DB_MOD).match(/new BrowserWindow\(/g) || []).length;
  ok(dBWin === 1, 'K3 ★ 球窗 new BrowserWindow 落在 desktop-bubble 模块内（恰好 1 处）', 'count=' + dBWin);
}

// ---- K4 置顶 / 不占任务栏 / 无边框透明（窗体形态）----
{
  const c = jsNC(DB_MOD);
  ok(/alwaysOnTop:\s*true/.test(c) && /setAlwaysOnTop\(true,\s*'screen-saver'\)/.test(c),
    'K4a ★ 置顶：alwaysOnTop:true + setAlwaysOnTop(true,"screen-saver")（盖普通窗）');
  ok(/skipTaskbar:\s*true/.test(c), 'K4b ★ 不占任务栏：skipTaskbar:true');
  ok(/frame:\s*false/.test(c) && /transparent:\s*true/.test(c),
    'K4c ★ 无边框 + 透明底（图标自己画）');
  ok(/resizable:\s*false/.test(c) && /movable:\s*true/.test(c),
    'K4d ★ 不可缩放 + 可拖动（图标能拖到任意角落）');
  // ★★ v2.19.1 几何口径：窗 56 = 球 50 + 四周各 3px（hover scale(1.06)=53 < 56 不被窗口裁角）
  ok(/const BUBBLE_WIN = 56/.test(c) && /const BUBBLE_ICON = 50/.test(c) && /const BUBBLE_ICON_IMG = 28/.test(c),
    'K4e ★★ 几何常量：BUBBLE_WIN = 56 / BUBBLE_ICON = 50 / BUBBLE_ICON_IMG = 28（图标 = 球体 56%）');
  ok(/width:\s*BUBBLE_WIN/.test(c) && /height:\s*BUBBLE_WIN/.test(c),
    'K4f ★ 窗体 width/height 引用 BUBBLE_WIN（同口径，防两处硬编码漂移）');
  // ★ 旧口径整族退役：无 ignoreMouseEvents 穿透（那是「透明空区不挡桌面」为大窗留的）
  ok(!/setIgnoreMouseEvents/.test(c),
    'K4g ★★ 旧口径整族退役：模块内**无** setIgnoreMouseEvents 穿透（窗口 ≡ 图标，无需穿透）');
  // ★★ v2.19.1 正圆钉：球体 CSS 必须是 border-radius:50% + aspect-ratio:1/1（方球回归即翻红）
  ok(/border-radius:\s*50%;/.test(cssNC(DB_CSS)) && /aspect-ratio:\s*1\s*\/\s*1/.test(cssNC(DB_CSS)),
    'K4h ★★ v2.19.1 正圆钉：desktop-bubble.css 球体 border-radius:50% + aspect-ratio:1/1');
}

// ---- K5 红线复钉：main.js handle 计数仍 === 38 ----
{
  const hc = (jsNC(M).match(/ipcMain\.handle\(/g) || []).length;
  ok(hc === 38, 'K5 ★★ main.js ipcMain.handle( 计数仍 === 38（新通道全在模块内 register）', 'count=' + hc);
}

// ---- K5b 通道面：4 条 handle + 3 条 on（不动 handle 计数）----
{
  const c = jsNC(DB_MOD);
  ok(/ipcMain\.handle\('desktopBubble:get'/.test(c)
    && /ipcMain\.handle\('desktopBubble:activate'/.test(c)
    && /ipcMain\.handle\('desktopBubble:move'/.test(c)
    && /ipcMain\.handle\('desktopBubble:minimizeMain'/.test(c),
    'K5b ★ 4 条 handle 通道在场（get / activate / move / minimizeMain）');
  ok(/\bon\('desktopBubble:persistPos'/.test(c) && /\bon\('desktopBubble:theme'/.test(c),
    'K5c ★ 2 条关键 on 通道在场（persistPos 落盘 / theme 主题转推）');
  // ★ 计数钉：模块内 handle 恰好 4 条（防有人再加通道却忘了同步本门禁）
  const mh = (c.match(/ipcMain\.handle\(/g) || []).length;
  ok(mh === 5, 'K5d ★★ 模块内 ipcMain.handle 计数 === 5（v3.97.1 #14 win:set-always-on-top 已同步）', 'count=' + mh);
}

// ---- K6 白名单六件套（白名单无兜底 → 缺一条即不进包）----
{
  let j = null; try { j = JSON.parse(PKG_RAW); } catch (_) { j = null; }
  const filesArr = (j && j.build && j.build.files) || [];
  const need = ['desktop-bubble/**', 'desktop-bubble.html', 'desktop-bubble.css', 'desktop-bubble.js', 'desktop-bubble-preload.js', 'build/icon.png'];
  const miss = need.filter((p) => filesArr.indexOf(p) < 0);
  ok(miss.length === 0, 'K6 ★★ build.files 白名单含桌面球五件 + build/icon.png（球窗 HTML 引用图标）', miss.length ? 'missing=' + miss.join(',') : 'all present');
}

// ---- K7 图标形态：HTML 引用 build/icon.png（客户端图标）----
ok(/<img[^>]+id="dbubble-img"[^>]+src="build\/icon\.png"/.test(DB_HTML.replace(/\s+/g, ' ')),
  'K7 ★ 球窗 HTML 用 <img src="build/icon.png"> 呈现客户端图标（非 CSS 画圆）');
ok(/aria-label="[^"]*展开[^"]*"/.test(DB_HTML) || /title="[^"]*展开[^"]*"/.test(DB_HTML),
  'K7b ★ 图标带可访问语义（aria-label / title 声明「点击展开客户端」）');

// ---- K8 点击 = 还原主窗（新口径唯一动作）----
ok(/window\.api\.dbActivate\(\)/.test(jsNC(DB_JS)),
  'K8 ★ 球窗点击 → window.api.dbActivate()（唯一动作）');
ok(/ipcMain\.handle\('desktopBubble:activate'[\s\S]{0,120}?activateMainWindow\(\)/.test(jsNC(DB_MOD)),
  'K8b ★ activate 通道 → activateMainWindow()（主进程收口）');
{
  const c = jsNC(DB_MOD);
  ok(/w\.restore\(\)/.test(c) && /w\.focus\(\)/.test(c),
    'K8c ★★ activateMainWindow：restore() + focus()（还原并聚焦被最小化的主窗）');
}
// ★★ 旧口径整族退役：不得再有任何动作环/动作转发痕迹
ok(!/CMD_ITEMS/.test(jsNC(DB_JS)) && !/\.run\(\)/.test(jsNC(DB_JS)) && !/dbCmd/.test(jsNC(DB_JS)) && !/dbCmd/.test(jsNC(DB_PRELOAD)),
  'K8d ★★ 旧动作环整族退役：球窗侧零 CMD_ITEMS / 零 run / 零 dbCmd 转发');

// ---- K9 显示条件：仅主窗最小化时（minimize/restore 事件驱动）----
{
  const c = jsNC(DB_MOD);
  ok(/function shouldShow\(\)[\s\S]{0,260}?isMinimized\(\)/.test(c),
    'K9a ★★ shouldShow()：唯一判定源 = 主窗 isMinimized()');
  ok(/function syncVisibility\(\)[\s\S]{0,120}?shouldShow\(\)[\s\S]{0,80}?ensureBubbleWindow\(\)[\s\S]{0,80}?closeBubbleWindow\(\)/.test(c),
    'K9b ★★ syncVisibility()：最小化 → ensureBubbleWindow / 否则 → closeBubbleWindow（双分支）');
  const m = jsNC(M);
  ok(/win\.on\('minimize'/.test(m) && /win\.on\('restore'/.test(m),
    'K9c ★★ main.js 主窗 minimize / restore 两事件订阅在场');
  ok(/win\.on\('minimize'[\s\S]{0,120}?syncBubble\(\)/.test(m) && /win\.on\('restore'[\s\S]{0,120}?syncBubble\(\)/.test(m),
    'K9d ★★ minimize/restore 事件体内调用 syncBubble()（→ syncVisibility）');
  ok(/win\.on\('show',\s*syncBubble\)/.test(m) && /win\.on\('focus',\s*syncBubble\)/.test(m),
    'K9e ★ show/focus 作兜底同步（进入前最小化 → 纠偏）');
}

// ---- K10 生命周期联动（主窗关 → 球窗关；否则 app 不退出）----
ok(/desktopBubbleMod\.closeWindow\(\)/.test(jsNC(M)),
  'K10 ★★ 主窗 closed → 球窗一并 close（否则 window-all-closed 不触发 → app 永不退出）');

// ---- K11 无用户开关（desktopBubbleOn 退役）----
{
  const m = jsNC(M);
  ok(!/desktopBubbleOn/.test(m), 'K11 ★★ 退役钉：main.js 内**无** desktopBubbleOn（显示条件由 minimize 驱动，不走用户设置）');
  ok(/desktopBubblePos:\s*null/.test(m), 'K11b ★ 位置记忆键保留：main.js defaults desktopBubblePos === null（首次默认右下角）');
  ok(/ipcMain\.on\('desktopBubble:persistPos'/.test(jsNC(DB_MOD)) && /desktopBubblePos = clamped \|\| p/.test(jsNC(DB_MOD)),
    'K11c ★ 拖拽结束 → persistPos 落盘 settings.desktopBubblePos（先按落点所在屏 workArea 夹取，主进程唯一写点）');
  // ★ 渲染层/预加载层不得再有旧开关调用面
  ok(!/bubbleDesktopSet|bubbleDesktopGet|bubbleSync|onBubbleCmd|pushDesktopBubbleSync/.test(jsNC(R)),
    'K11d ★★ 渲染层无旧开关调用面（bubbleDesktopSet/Get/Sync/onBubbleCmd/pushDesktopBubbleSync 全退役）');
  ok(!/bubbleDesktopSet|bubbleDesktopGet|bubbleSync|onBubbleCmd/.test(jsNC(PR)),
    'K11e ★★ preload 无旧开关桥接面（仅保留 bubbleTheme）');
  ok(/bubbleTheme:\s*\(theme\)\s*=>\s*ipcRenderer\.send\('desktopBubble:theme'/.test(jsNC(PR)),
    'K11f ★ preload 保留 bubbleTheme（→ desktopBubble:theme，供球窗主题联动）');
}

// ---- K12 决策：v2.19.1 曾裁定「不做系统托盘」（D）；v3.77.0 用户反馈④「点 X 缩到后台不是关闭」
//      推翻该裁定 → main.js 挂托盘（close 拦截 hide + 托盘菜单唯一退出），而**桌面球模块仍无托盘**
//      （球窗仍由 minimize 事件驱动，与托盘互不搭手）。反向钉改为正向钉 + 球模块隔离钉。
ok(new RegExp('new\\s+Tray\\(').test(jsNC(M)) && /win\.on\('close', \(e\) => \{/.test(jsNC(M))
  && /appQuitting/.test(jsNC(M)),
  'K12 ★ v3.77.0 口径：main.js 挂系统托盘 + close 拦截（点 X 缩后台，appQuitting 放行真退出）');
ok(!new RegExp('Tray').test(jsNC(DB_MOD)),
  'K12b ★ 球模块隔离不变：desktop-bubble 模块仍无托盘（球 = minimize 驱动，托盘 = 常驻，零搭手）');

// ---- K13 主题联动接缝（球窗独立进程，不继承 body.dataset.theme）----
ok(/bubbleTheme\(effectiveTheme\(\)\)/.test(jsNC(R)),
  'K13a ★ 主窗在切主题收口点下发解析后的主题（applyTitleBarOverlay → bubbleTheme）');
ok(/ipcMain\.on\('desktopBubble:theme'/.test(jsNC(DB_MOD)) && /pushTheme\(theme\)/.test(jsNC(DB_MOD)),
  'K13b ★★ 主进程挂 desktopBubble:theme 监听 → pushTheme（★ 接缝必须落在 register 内，不能只靠返回值）');
ok(/webContents\.send\('app:theme-changed'/.test(jsNC(DB_MOD)),
  'K13c ★ 主进程把主题转推球窗（app:theme-changed）');
ok(/onThemeChanged/.test(jsNC(DB_PRELOAD)) && /applyTheme\(th\)/.test(jsNC(DB_JS)),
  'K13d ★ 球窗订阅并应用主题（preload onThemeChanged → body.dataset.theme）');

// ---- 模块纯净性（与 tools/*.js 同纪律的放宽版：允许 require electron，但不得 require 第三方）----
{
  const reqs = (jsNC(DB_MOD).match(/require\('([^']+)'\)/g) || [])
    .map((s) => s.replace(/require\('|'\)/g, ''))
    .filter((m) => !m.startsWith('.') && m !== 'electron' && m !== 'path');
  ok(reqs.length === 0, 'K14 模块无第三方依赖（只允许 ./ / electron / path）', reqs.length ? 'extra=' + reqs.join(',') : 'none');
}

// ---- 纯逻辑单测（normalizePos / clampPos / defaultPos，require 真跑）----
{
  let mod = null;
  try { mod = require(path.join(__dirname, '..', 'desktop-bubble/index')); } catch (_) { mod = null; }
  ok(!!mod && typeof mod.normalizePos === 'function' && typeof mod.clampPos === 'function' && typeof mod.defaultPos === 'function',
    'K15 ★ 纯逻辑区可 require（导出 normalizePos / clampPos / defaultPos）');
  if (mod) {
    ok(mod.normalizePos(null) === null && mod.normalizePos({ left: NaN, top: 1 }) === null && mod.normalizePos('x') === null,
      'K15a ★ normalizePos：坏输入（null/NaN/字符串）→ null（回落默认位置）');
    ok(JSON.stringify(mod.normalizePos({ left: 12.6, top: -3.2 })) === JSON.stringify({ left: 13, top: -3 }),
      'K15b normalizePos：取整（round）');
    const c1 = mod.clampPos({ left: -50, top: 99999 }, { width: 1000, height: 800 });
    ok(c1 && c1.left === 0 && c1.top === 800 - mod.BUBBLE_WIN,
      'K15c ★ clampPos：夹进工作区（左 0 / 下界 = height - BUBBLE_WIN）', JSON.stringify(c1));
    const c2 = mod.defaultPos({ width: 1000, height: 800 });
    ok(c2 && c2.left === 1000 - mod.BUBBLE_WIN - 24 && c2.top === 800 - mod.BUBBLE_WIN - 24,
      'K15d ★ defaultPos：默认落右下角（margin 24）', JSON.stringify(c2));
    ok(mod.BUBBLE_WIN === 56 && mod.BUBBLE_ICON === 50 && mod.BUBBLE_ICON_IMG === 28,
      'K15e ★ 导出几何常量（BUBBLE_WIN=56 / BUBBLE_ICON=50 / BUBBLE_ICON_IMG=28）');
    ok(Math.round(mod.BUBBLE_ICON_IMG / mod.BUBBLE_ICON * 100) === 56,
      'K15f ★ 图标占比 = 28/50 = 56%（落在 55–60% 区间）');
  }
}

// ---- 有牙自证（K 段；锚具名常量 / 唯一字面量；变异全局替换）----
hasTeeth('K5 main.js handle 计数 36（多注册一条即翻红）',
  (src) => (jsNC(src).match(/ipcMain\.handle\(/g) || []).length === 38,
  M, repAll(M, "ipcMain.handle('settings:get'", "ipcMain.handle('settings:getX', () => 1); ipcMain.handle('settings:get'"));
hasTeeth('K10 主窗 closed → 关闭球窗（删掉即翻红）',
  (src) => /desktopBubbleMod\.closeWindow\(\)/.test(jsNC(src)),
  M, repAll(M, 'desktopBubbleMod.closeWindow()', 'desktopBubbleModCLOSEX()'));
hasTeeth('K4a 置顶窗体（去掉 alwaysOnTop 即翻红）',
  (src) => /alwaysOnTop:\s*true/.test(jsNC(src)),
  DB_MOD, repAll(DB_MOD, 'alwaysOnTop: true', 'alwaysOnTop: false'));
hasTeeth('K4e 几何常量 BUBBLE_WIN=56 / BUBBLE_ICON=50 / BUBBLE_ICON_IMG=28（改值即翻红）',
  (src) => /const BUBBLE_WIN = 56/.test(jsNC(src)) && /const BUBBLE_ICON = 50/.test(jsNC(src)) && /const BUBBLE_ICON_IMG = 28/.test(jsNC(src)),
  DB_MOD, repAll(DB_MOD, 'const BUBBLE_WIN = 56;', 'const BUBBLE_WIN = 240;'));
hasTeeth('K4h 正圆钉（border-radius 改 14px 方角即翻红）',
  (src) => /border-radius:\s*50%;/.test(src),
  DB_CSS, repAll(DB_CSS, 'border-radius: 50%;', 'border-radius: 14px;'));
hasTeeth('K4g 旧口径穿透退役（加回 setIgnoreMouseEvents 即翻红）',
  (src) => !/setIgnoreMouseEvents/.test(jsNC(src)),
  DB_MOD, repAll(DB_MOD, 'try { bubbleWin.setAlwaysOnTop(true', 'try { bubbleWin.setIgnoreMouseEvents(true, { forward: true }); } catch {}\n    try { bubbleWin.setAlwaysOnTop(true'));
hasTeeth('K8c activateMainWindow restore+focus（去掉 restore 即翻红）',
  (src) => /w\.restore\(\)/.test(jsNC(src)) && /w\.focus\(\)/.test(jsNC(src)),
  DB_MOD, repAll(DB_MOD, 'w.restore()', 'wRESTOREX()'));
hasTeeth('K9a shouldShow 判定源 = isMinimized（改成恒 true 即翻红）',
  (src) => /function shouldShow\(\)[\s\S]{0,260}?isMinimized\(\)/.test(jsNC(src)),
  DB_MOD, repAll(DB_MOD, 'return typeof w.isMinimized === \'function\' && w.isMinimized();', 'return true;'));
hasTeeth('K9c 主窗 minimize 事件订阅（改名即翻红）',
  (src) => /win\.on\('minimize'/.test(jsNC(src)),
  M, repAll(M, "win.on('minimize'", "win.on('minimizeX'"));
hasTeeth('K11 desktopBubbleOn 已退役（加回即翻红）',
  (src) => !/desktopBubbleOn/.test(jsNC(src)),
  M, repAll(M, 'desktopBubblePos: null,', 'desktopBubblePos: null, desktopBubbleOn: false,'));
hasTeeth('K13b 主题接缝落在 register 内（删监听即翻红）',
  (src) => /ipcMain\.on\('desktopBubble:theme'/.test(jsNC(src)),
  DB_MOD, repAll(DB_MOD, "ipcMain.on('desktopBubble:theme'", "ipcMainONX('desktopBubble:theme'"));
hasTeeth('K6 白名单含 desktop-bubble（去掉即翻红）',
  (src) => {
    let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
    return ((j.build && j.build.files) || []).indexOf('desktop-bubble/**') >= 0;
  },
  PKG_RAW, repAll(PKG_RAW, '"desktop-bubble/**",', ''));
hasTeeth('K6b 白名单含 build/icon.png（去掉即翻红）',
  (src) => {
    let j = null; try { j = JSON.parse(src); } catch (_) { return false; }
    return ((j.build && j.build.files) || []).indexOf('build/icon.png') >= 0;
  },
  PKG_RAW, repAll(PKG_RAW, '"build/icon.png",', ''));
hasTeeth('K15c clampPos 下界 = 原点 + height - BUBBLE_WIN（改成硬编码即翻红）',
  (src) => /const maxY = by \+ Math\.max\(0, \(bounds\.height \|\| 0\) - BUBBLE_WIN\);/.test(jsNC(src)),
  DB_MOD, repAll(DB_MOD, 'const maxY = by + Math.max(0, (bounds.height || 0) - BUBBLE_WIN);', 'const maxY = by + Math.max(0, (bounds.height || 0) - 240);'));
// ============================================================================
/* ===== v3.0 外壳批次 REQ-S04：rail「文档」标签**点击**也弹同款浮层 ===== */
section('S04. 「文档」标签点击触发同款浮层（复用 #doc-peek，不另造第二套）');
{
  const B = '/* V3_S04_DOCPEEK_CLICK_BEGIN */';
  const E = '/* V3_S04_DOCPEEK_CLICK_END */';
  const seg = sliceBetween(R, B, E);
  ok(seg.length > 0, 'S04-1 ★ 点击通道标记区存在（V3_S04_DOCPEEK_CLICK_BEGIN/END）');
  // ① 复用同一渲染：点击路径必须调 renderDocPeek（禁止另写一套圆标列表）
  ok(/renderDocPeek\(\);/.test(seg), 'S04-2 ★ 点击路径复用 renderDocPeek()（同一显示集，不另造就地渲染）');
  // ② 复用同一落位公式（右缘 + 6 / 顶缘），与悬停路径一字同款
  ok(/docPeekEl\.style\.left = Math\.round\(r\.right \+ 6\) \+ 'px';/.test(seg)
    && /docPeekEl\.style\.top = Math\.round\(r\.top\) \+ 'px';/.test(seg),
    'S04-3 ★ 落位复用悬停路径同款公式（right+6 / top）');
  // ③ 复用同一容器 #doc-peek —— 反向钉：不得新建第二个浮层容器
  ok(/docPeekEl/.test(seg), 'S04-4 ★ 只操作 docPeekEl（#doc-peek），无第二容器');
  ok(!/createElement\(['"]div['"]\)\s*;?\s*\n?\s*[a-zA-Z]*\.id = 'doc-peek2'/.test(seg)
    && (seg.match(/classList\.remove\('hidden'\)/g) || []).length === 1,
    'S04-5 ★ 反向钉：标记区内只显示一次浮层（无第二套浮层族）');
  // ④ 态③ 守卫差异必须显式成文：点击是显式动作，不能被悬停的「面板可见就不弹」吞掉
  ok(jsNC(seg).indexOf('sidebarLevelOf()') < 0 && /态③/.test(R.slice(R.indexOf('V3_S04_DOCPEEK_CLICK_BEGIN'))),
    'S04-6 ★ 点击路径**不带**态③守卫（sidebarLevelOf 零命中）+ 注释说明为什么不复用（显式动作不被静默吞）');
  // ⑤ 不碰 closeFloat（既有重入缺陷）—— 显隐只切 .hidden class
  ok(!/closeFloat/.test(jsNC(seg)), 'S04-7 ★ 反向钉：点击通道零 closeFloat（避开既有重入 → 卡可见缺陷）');
  // ⑥ 接线：docs 标签 click 里调用，且**先于** onRailTabClick（重建按钮前先定位）
  {
    const hook = sliceBetween(R, '/* V3_S04_DOCPEEK_CLICK_HOOK_BEGIN */', '/* V3_S04_DOCPEEK_CLICK_HOOK_END */');
    ok(hook.length > 0, 'S04-8 ★ 接线标记区存在（V3_S04_DOCPEEK_CLICK_HOOK）');
    ok(/if \(t\.id === 'docs'\) toggleDocPeekByClick\(b\);/.test(hook),
      "S04-9 ★ 只对 docs 标签生效（其它标签没有对应浮层）");
    const railFn = sliceBetween(R, 'function renderActivityRail() {', '\n}\n');
    const iToggle = railFn.indexOf('toggleDocPeekByClick(b)');
    const iClick = railFn.indexOf('onRailTabClick(t.id)');
    ok(iToggle >= 0 && iClick > iToggle,
      'S04-10 ★ 顺序：toggle 在 onRailTabClick 之前（applyCollapse 会重建按钮，先定位再重建）');
  }
  // ⑦ toggle 语义：再点一次收起（与 #rail-lib 的 toggleLibPeek 同款交互模型）
  ok(/function toggleDocPeekByClick\(tabBtn\)/.test(R)
    && /if \(docPeekClickOpened && !docPeekEl\.classList\.contains\('hidden'\)\) \{ closeDocPeek\(\); return; \}/.test(R),
    'S04-11 ★ toggle：已由点击打开且可见 → 再点收起（真源仍是 .hidden，不引第二状态位）');
  // ⑧ 内容收口：renderDocPeek 的既有显示集口径未被改动（反向钉，防「顺手简化」）
  ok(/const shown = items\.filter\(\(it\) => matchesFilters\(it\)\);/.test(RR),
    'S04-12 ★ 反向钉：renderDocPeek 显示集口径仍是 items + matchesFilters（与 #list 同源；v3.2 #16 起无 kw 形参）');
  // 有牙
  hasTeeth('S04 点击路径复用 renderDocPeek',
    (src) => /renderDocPeek\(\);/.test(sliceBetween(src, '/* V3_S04_DOCPEEK_CLICK_BEGIN */', '/* V3_S04_DOCPEEK_CLICK_END */')),
    R, (() => {
      const s = sliceBetween(R, '/* V3_S04_DOCPEEK_CLICK_BEGIN */', '/* V3_S04_DOCPEEK_CLICK_END */');
      return R.replace(s, repAll(s, '  renderDocPeek(); // 复用同一渲染', '  // 复用同一渲染'));
    })());
  hasTeeth('S04 docs 标签接线',
    (src) => sliceBetween(src, '/* V3_S04_DOCPEEK_CLICK_HOOK_BEGIN */', '/* V3_S04_DOCPEEK_CLICK_HOOK_END */')
      .indexOf("if (t.id === 'docs') toggleDocPeekByClick(b);") >= 0,
    R, repAll(R, "if (t.id === 'docs') toggleDocPeekByClick(b);", ''));
  hasTeeth('S04 点击通道零 closeFloat',
    (src) => !/closeFloat/.test(jsNC(sliceBetween(src, '/* V3_S04_DOCPEEK_CLICK_BEGIN */', '/* V3_S04_DOCPEEK_CLICK_END */'))),
    R, (() => {
      const s = sliceBetween(R, '/* V3_S04_DOCPEEK_CLICK_BEGIN */', '/* V3_S04_DOCPEEK_CLICK_END */');
      return R.replace(s, s.replace("  docPeekEl.classList.remove('hidden');", "  closeFloat(docPeekEl);\n  docPeekEl.classList.remove('hidden');"));
    })());
}

// ============================================================================
console.log('\n============================================');
console.log('  侧栏折叠门禁（v2.16 M3-a + v2.18 M1/M2/M9/M9二期/M10/M11 重基线）：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
