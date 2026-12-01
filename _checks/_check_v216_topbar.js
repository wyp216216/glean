/* ============================================================================
 * _check_v216_topbar.js —— v2.16 M2-b1「#topbar 三区化」+ M2-b2「顶栏左区对齐设计稿」专项门禁
 *
 * 覆盖（M2-b1 三区化 + M2-b2 左区；逐项展开为断言 + 有牙自证）：
 *   §1  index.html 结构：#topbar 区间内 .tb-left/.tb-mid/.tb-right/#cmd-trigger/#topbar-tray 齐备
 *        且三区各一、★ 左区**第一组连续相邻**（brand→npin→tb-sep→lib-select→tb-sidebar-toggle→mode-seg）
 *        + 左区次序（v2.16 M4-1a 起仅此一组的 6 件；第二组 nav/title 已迁出）、右区次序、#topbar-tray 是
 *        .tb-right 末子、#cmd-trigger 子件齐
 *   §2  ★ #btn-ai-topbar 已退役（反向钉：index.html/renderer.js 均无）+ 三重承接替身正向钉
 *        （v2.19 B-批1 B4：原「ai-topbar 下标 < theme」正向顺序钉随钮退役转反向）
 *   §3/§4/§5  btn-more+more-menu（且 more-menu 未进 #topbar）/ btn-topbar-fold+fold-ico / mode-seg（迁左区）
 *   §6  TOPBAR_SECONDARY 的 7 个 id 在 index.html 全部存在（M2-b1 一个都不许删）
 *   §7  ★ 次级 6 钮真搬进托盘：6 个 id 下标都在 #topbar-tray 之后，且全在 .tb-right 段内；
 *        且 #topbar 开标签与 .tb-left 之间无 id="btn-*；★ 编辑态动作 #btn-preview/#btn-save 留主行
 *   §8  renderer.js：TOPBAR_SECONDARY 逐字未变 + applyTopbarCompact/toggleTopbarCompact 仍在 +
 *        托盘同源同步 + #cmd-trigger→openCmdPalette + persist 单一真源 + 启动路径调用
 *   §9  CSS 段：M2-b1 段（零字面色值 + 无新增字号档 + 三区弹性 + 托盘**绝对定位下拉** + no-drag）
 *        + M2-b2 段（npin 胶囊 / #lib-select 胶囊化 / .tb-ic；同样零字面色值 + 零新增字号档）
 *   §10 ★ 有牙自证 15 处（顺序对调 / 删托盘 / 6 钮移出 / 预览留主行 / 字面色值 / 删同源同步 / 托盘内联 /
 *                          数组变更 / 左区定宽 + M2-b2：首组连续 / mode-seg 出右区 / lib-select 归位 /
 *                          tb-sidebar-toggle / npin / M2-b2 字面色值）
 *
 * 纪律（沿用 _check_v214 / _check_v215 / _check_v216_* 系列）：纯 Node 可跑、不启 GUI、不联网；
 *   关键否定断言配有牙自证；收尾显式 process.exit。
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
// 出现顺序全部递增（前一个必须在后一个之前）——用于钉「区内部元素次序」
function inOrder(src, arr) {
  let last = -1;
  for (const m of arr) { const i = src.indexOf(m); if (i < 0 || i < last) return false; last = i; }
  return true;
}
const cnt = (s, m) => s.split(m).length - 1;
// #topbar 区间：开标签 → 下一个兄弟（v2.16 M6 R2 起 = `<div id="shell-row">`）
// v2.16 M4-4：#syntax-bar 已删 → 右边界哨兵由 '<div id="syntax-bar"' 改锚为 '<main id="reader">'
//   （带尾部 '>' 才能与 '<main id="reader-wrap">' 区分，二者不互为子串）。region 内容一字不变。
// v2.16 M6 R2：#topbar 已提升为 body 直属全宽首行（不再位于 #reader-wrap 内）→ 右边界再改锚为
//   紧随其后的兄弟 `<div id="shell-row">`（三栏行容器）。改锚后 region 仍**恰好=顶栏块**，
//   1i 尾部三闭合 / 1c 无 .flex-sp / 1e 三区各一 / 3b #more-menu 在区间外 等断言语义不变。
function topbarRegion(src) {
  const i = src.indexOf('<div id="topbar">');
  if (i < 0) return '';
  const j = src.indexOf('<div id="shell-row">', i);
  return src.slice(i, j < 0 ? src.length : j);
}
const trayCss = (seg) => { const i = seg.indexOf('#topbar .topbar-tray {'); return i < 0 ? '' : seg.slice(i, seg.indexOf('}', i)); };

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const REGION = topbarRegion(H);
const RIGHT_SEG = REGION.slice(REGION.indexOf('<div class="tb-right">'));
// v2.16 M2-b2：#.tb-left 区间（开标签 → .tb-mid 之前，含嵌套的 #mode-seg 块）
// v2.16 M6 R4：侧栏 .lib-row 容器已删 → 原 LIBROW_SEG 随之删除（#lib-select 的迁位判据改锚 #sidebar）。
const LEFT_SEG = REGION.slice(REGION.indexOf('<div class="tb-left">'), REGION.indexOf('<div class="tb-mid">'));
// ---- v2.16 M2-b2 具名判据（供 §1 断言 + §10 有牙自证共用同一真源）----
const tbLeftSlice = (src) => { const reg = topbarRegion(src); return reg.slice(reg.indexOf('<div class="tb-left">'), reg.indexOf('<div class="tb-mid">')); };
// 左区第一组「品牌→npin→竖线→库切换→＋库→移除→列表开关」**连续相邻**（跨度内不得插入其它具名元素）
//   v2.16 M2-b2b：＋库/移除 自侧栏迁入（紧贴 #lib-select）后，本组由 6 项扩为 8 项。
//   ★ v3.2 REQ #9：末项由 #mode-seg 改为 #tb-sidebar-toggle —— mode-seg 已整块搬去主区 #doc-toolbar。
function leftFirstGroupContiguous(src) {
  const L = tbLeftSlice(src);
  // ★ v3.2 REQ #10：#tb-sidebar-toggle 已退役 → 本组末项回落 #btn-remove-lib。
  const END = 'id="btn-remove-lib"';
  const iB = L.indexOf('id="brand"'), iM = L.indexOf(END);
  if (iB < 0 || iM < 0 || iM < iB) return false;
  const span = L.slice(iB, iM + END.length);
  const marks = span.match(/id="[^"]+"|class="tb-sep"/g) || [];
  // v2.16 M2-b2b：＋库/移除 自侧栏迁入（紧贴 #lib-select）→ 由 6 项扩为 8 项。
  const want = ['id="brand"', 'id="npin"', 'class="tb-sep"', 'id="lib-select"', 'id="btn-add-lib"', 'id="btn-remove-lib"'];
  return marks.length === want.length && want.every((w, i) => marks[i] === w);
}
function modeSegNotInRight(src) {
  const reg = topbarRegion(src);
  return reg.slice(reg.indexOf('<div class="tb-right">')).indexOf('id="mode-seg"') < 0;
}
// ★ v3.2 REQ #9：#mode-seg 不在 #topbar 任何一区（整块迁出顶栏），且落在 #reader-wrap 的 #doc-toolbar 内。
function modeSegInDocToolbar(src) {
  const reg = topbarRegion(src);
  if (reg.indexOf('id="mode-seg"') >= 0) return false;
  const rw = sliceBetween(src, '<main id="reader-wrap">', '<main id="reader">');
  return rw.indexOf('id="doc-toolbar"') >= 0 && rw.indexOf('id="mode-seg"') >= 0;
}
function libSelectInLeftNotSidebar(src) {
  return tbLeftSlice(src).indexOf('id="lib-select"') >= 0
    && sliceBetween(src, '<aside id="sidebar"', '</aside>').indexOf('id="lib-select"') < 0;
}
const tbToggleInLeft = (src) => tbLeftSlice(src).indexOf('id="tb-sidebar-toggle"') >= 0;
const npinInLeft = (src) => tbLeftSlice(src).indexOf('id="npin"') >= 0;
// 托盘承载的 6 个「受 topbarCompact 管辖」的次级动作（= TOPBAR_SECONDARY 中除 #btn-theme 外的 6 个）
const TRAY_IDS = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export'];
// 编辑态动作（预览 / 保存）：留 .tb-right 主行、**不进托盘** —— 不随 topbarCompact 隐藏（M2-b1 前语义）
const MAINROW_PS = ['btn-preview', 'btn-save'];
const SEC7 = ['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'];

// ============================================================================
section('1. index.html：#topbar 三区容器 + 命令入口 + 托盘（均在 #topbar 区间内）');
// ============================================================================
ok(REGION.length > 300, '1a #topbar 区间已定位', 'len=' + REGION.length);
['class="tb-left"', 'class="tb-mid"', 'class="tb-right"', 'id="cmd-trigger"', 'id="topbar-tray"'].forEach((m) => {
  ok(REGION.indexOf(m) >= 0, '1 ' + m + ' 在 #topbar 区间内');
});
ok(/<button id="cmd-trigger" class="tb-cmd" type="button" aria-label="[^"]*">/.test(H),
  '1b #cmd-trigger 是带 .tb-cmd/type=button/aria-label 的 <button>（非真 input）');
ok(REGION.indexOf('<span class="flex-sp">') < 0, '1c #topbar 里原 .flex-sp 已删（占位职责交给 .tb-mid flex:1）');
ok(REGION.indexOf('class="tb-sep"') >= 0, '1d 左区含 .tb-sep 竖分隔');
ok(cnt(REGION, 'class="tb-left"') === 1 && cnt(REGION, 'class="tb-mid"') === 1 && cnt(REGION, 'class="tb-right"') === 1,
  '1e 三区容器各恰 1 个（无重复/无残留）');
// v2.16 M2-b2：左区重排为「设计稿第一组 + 遗留导航第二组」（设计稿 :665-680 / :1052 / :1058-1059）。
// v2.16 M4-1a：第二组（#btn-prev/#btn-next/#now-title + 第二个 .tb-sep）已整体迁出 → 本断言收敛为第一组。
// ★ v3.2 REQ #9：#mode-seg 已整块迁出顶栏 → 本组末项回落 #tb-sidebar-toggle。
//   改判更强：不但钉「左区次序」，还钉「mode-seg 不在 #topbar 任何一区 + 落在 #doc-toolbar 内」（1h3）。
ok(inOrder(LEFT_SEG, ['id="brand"', 'id="npin"', 'class="tb-sep"', 'id="lib-select"', 'id="btn-add-lib"', 'id="btn-remove-lib"']),
  '1f .tb-left 内部次序：brand → npin → tb-sep → lib-select → ＋库 → 移除（mode-seg 已迁出 / ☰ 已退役）');
// v2.16 M4-1a：第二个 .tb-sep 随 #btn-prev/#btn-next/#now-title 一并迁出，本断言退役（前提消失）。
//   覆盖：1d 已钉「左区含 .tb-sep」；新增门禁 _check_v216_m4a.js 用 cnt() 精确钉「.tb-left 内 .tb-sep 恰 1 个」。
//（原断言：ok(LEFT_SEG.indexOf('id="mode-seg"') < LEFT_SEG.lastIndexOf('class="tb-sep"'), '1f1 第二组 .tb-sep 在 #mode-seg 之后（两组之间的分隔）');）
ok(leftFirstGroupContiguous(H),
  '★ 1f2 左区第一组连续相邻：brand→npin→tb-sep→lib-select→＋库→移除（跨度内无其它具名元素插入；v3.2 REQ #10 起末项 = 移除）');
ok(libSelectInLeftNotSidebar(H), '★ 1f3 #lib-select 已在 .tb-left 内、且不在侧栏 #sidebar 内（真迁位）');
// ★ v3.2 REQ #10：反向钉 —— 顶栏 ☰ 已退役（判据从「在左区」翻成「左区没有」；能力等价入口见 B7/F2）
ok(tbToggleInLeft(H) === false, '1f4 ★ #tb-sidebar-toggle 已退役（.tb-left 内零残留；能力走 Ctrl+\\ / 命令面板 / rail 标签）');
ok(npinInLeft(H), '1f5 #npin 在 .tb-left 内（品牌右侧计数徽标）');
{
  const midSeg = sliceBetween(REGION, '<div class="tb-mid">', '</div>');
  ok(midSeg.indexOf('id="cmd-trigger"') >= 0 && !/id="btn-[a-z]/.test(midSeg),
    '1g .tb-mid 只收纳 #cmd-trigger（无其他具名按钮混入）');
}
// v2.19 B-批1 B4：#btn-ai-topbar 已退役 → 从次序数组摘除该项（数组余项与 inOrder 断言整体保留）；
//   退役以 §2 反向钉承接（顶栏不再有 #btn-ai-topbar），能力替身见 §2b。
ok(inOrder(RIGHT_SEG, ['id="btn-new-file"', 'id="btn-preview"', 'id="btn-save"', 'id="btn-theme"', 'id="btn-more"', 'id="btn-topbar-fold"', 'id="topbar-tray"']),
  '1h .tb-right 内部次序：new-file → preview → save → theme → more → fold → tray（#mode-seg / #btn-ai-topbar 均已迁出/退役）');
ok(modeSegNotInRight(H), '★ 1h2 #mode-seg 不在 .tb-right 内（v3.2 REQ #9 起整块迁出顶栏，见 1h3）');
// ★ v3.2 REQ #9 新增（比原 1h2 更强）：不但在右区没有，在**顶栏任何一区**都没有；且真的落在主区工具条里。
ok(modeSegInDocToolbar(H),
  '★ 1h3 v3.2 REQ #9：#mode-seg 已整块迁出 #topbar，落到 #reader-wrap > #doc-toolbar 内（三钮 + thumb 随块搬）');
ok(/id="btn-export"[\s\S]*?<\/button>\s*<\/div>\s*<\/div>\s*<\/div>\s*$/.test(REGION),
  '1i #topbar-tray 是 .tb-right 的末子元素（结构收尾 = 三区闭合）');
ok(REGION.indexOf('class="tb-cmd-ico"') >= 0 && REGION.indexOf('class="tb-cmd-text"') >= 0 && REGION.indexOf('class="tb-cmd-kbd"') >= 0,
  '1j #cmd-trigger 内含 tb-cmd-ico / tb-cmd-text / tb-cmd-kbd 三件');

// ============================================================================
// §1k. ★ v3.0 外壳批次（REQ-S05）：云 / Git 簇由 .tb-right 再迁 #statusbar（只搬 DOM，id 与 renderer 接线零改动）
//   v2.19.1 #5 版本（簇在 .tb-right 内、save→sync-bar→theme 顺序、no-drag 放行）已随搬迁整段退役，
//   改为底栏版判据 + 新增「#topbar 内零 sync 元素」反向钉（防回流顶栏）。
// ============================================================================
{
  const SIDE = sliceBetween(H, '<aside id="sidebar"', '</aside>');
  // ★ 不能按 '</div>' 切：#statusbar 内首个 </div> 是 #sync-bar 自己的闭合 → 只切到簇，后面 10 个子件全丢。
  //   改切到紧随其后的兄弟 #toc-panel 之前（底栏区间 = 整块 #statusbar）。
  const SB = sliceBetween(H, '<div id="statusbar">', '<div id="toc-panel"');
  const SYNC_IDS = ['sync-bar', 'sync-info', 'sync-icon', 'sync-text', 'btn-sync-now', 'btn-git'];
  const inStatus = SYNC_IDS.filter((id) => SB.indexOf('id="' + id + '"') >= 0);
  ok(inStatus.length === SYNC_IDS.length,
    '1k ★ v3.0 REQ-S05：云/Git 簇 6 个 id（sync-bar/info/icon/text/btn-sync-now/btn-git）全在 #statusbar 区间内',
    'in-statusbar=' + inStatus.length + '/' + SYNC_IDS.length);
  ok(inOrder(SB, ['id="status-file"', 'id="sync-bar"', 'class="flex-sp"']),
    '1k2 ★ v3.0 REQ-S05 位置钉：#statusbar 内 status-file 之后、flex-sp 之前');
  ok(SIDE.indexOf('id="sync-bar"') < 0 && SIDE.indexOf('id="sync-info"') < 0 && SIDE.indexOf('id="btn-git"') < 0,
    '1k3 ★ 反向钉：#sidebar 区间内零 sync-bar / sync-info / btn-git（不留空壳、不许回流）');
  ok(REGION.indexOf('id="sync-bar"') < 0 && REGION.indexOf('id="sync-info"') < 0 && REGION.indexOf('id="btn-git"') < 0,
    '1k3b ★ 反向钉：#topbar 区间内零 sync 元素（防回流顶栏 —— 顶栏是拖拽区，<div> 形态会被吃掉点击）');
  ok(/#statusbar \.sync-bar \{ display: flex;[\s\S]{0,200}?padding: 0; border: none; background: transparent;[\s\S]{0,80}?font-size: 11px;/.test(S),
    '1k4 ★ v3.0 REQ-S05：底栏语境覆写侧栏基线（border/背景/padding 归零 + font-size: 11px 与底栏同档）');
  // ★ 判「无 #topbar .sync-bar 残留」必须先剥注释：搬迁说明里会提到这串历史选择器，裸判会误命中。
  ok(/#statusbar \.sync-bar #sync-info \{ flex: 0 1 auto; min-width: 0; max-width: 220px;/.test(S)
    && !/#topbar \.sync-bar/.test(S.replace(/\/\*[\s\S]*?\*\//g, '')),
    '1k5 ★ v3.0 REQ-S05：#sync-info 放宽到 220px；且 styles.css 已无 #topbar .sync-bar 残留（不留假真源）');
}

// ============================================================================
section('2. ★ #btn-ai-topbar 已退役（反向钉）+ 三重承接能力替身（正向钉）');
// ============================================================================
{
  // v2.19 B-批1 B4：原「#btn-ai-topbar 在 #btn-theme 之前」正向顺序钉随该钮退役 → 转反向钉。
  //   锚用唯一字符串 id="btn-ai-topbar"（禁裸词 btn-ai-topbar，防注释误命中）。
  const iAi = H.indexOf('id="btn-ai-topbar"');
  ok(iAi === -1, '2a ★ 反向:index.html 不再出现 id="btn-ai-topbar"（顶栏 AI 钮已退役）', 'idx=' + iAi);
  // v2.16 M2-b1 留下的唯一形态探针（renderer.js 真源 const btnAiTopbar = el('btn-ai-topbar')）→ 反向钉。
  //   「导出缺失但文件里明明有」的历史教训（循环引用）不适用；此处是刻意退役，故钉「不再存在」。
  ok(!/el\('btn-ai-topbar'\)/.test(R), "2b ★ 反向:renderer.js 不再出现 el('btn-ai-topbar')（唯一形态探针）");
  // ---- 能力替身正向钉：证明「删了零损失」——AI 入口三重承接各自还在 ----
  ok(/id="ai-rail-ai"/.test(H), '2c ★ 替身:index.html 仍有 #ai-rail-ai（折叠态 rail 承接入口）');
  ok(/CMD_ITEMS[\s\S]*?\{[^}]*id:\s*['"]ai['"][\s\S]*?run:\s*\(\)\s*=>\s*toggleAiPane\(\)/.test(R),
    "2d ★ 替身:renderer.js CMD_ITEMS 含 {id:'ai', … run:()=>toggleAiPane()}（命令面板承接）");
  ok(/Ctrl\+Shift\+A/.test(R) && /toggleAiPane/.test(R),
    '2e ★ 替身:renderer.js 仍有 Ctrl+Shift+A → toggleAiPane 快捷键承接');
}

// ============================================================================
section('3/4/5. btn-more+more-menu / btn-topbar-fold+fold-ico / mode-seg 仍在');
// ============================================================================
ok(/id="btn-more"/.test(H) && /id="more-menu"/.test(H), '3 id="btn-more" + id="more-menu" 仍在');
ok(H.indexOf('id="more-menu"') >= 0 && REGION.indexOf('id="more-menu"') < 0, '3b #more-menu 仍在 #topbar 区间**外**（未误搬进顶栏）');
ok(/id="btn-topbar-fold"/.test(H) && /fold-ico/.test(H), '4 id="btn-topbar-fold" + fold-ico 仍在');
ok(/<button id="btn-topbar-fold"[^>]*>\s*<span class="fold-ico"/.test(H), '4b fold-ico 是 #btn-topbar-fold 的子元素');
// ★ v3.2 REQ #9：原判据只钉「还在 HTML 里」，搬完位置后已不足以防回归 → 改判「在 #doc-toolbar 内」。
ok(modeSegInDocToolbar(H), '5 .mode-seg 仍在 HTML，且位置 = #reader-wrap > #doc-toolbar（v3.2 REQ #9 迁入主区）');
ok(/body\.topbar-secondary-folded/.test(S), '5b CSS 仍有 body.topbar-secondary-folded（asar 门禁钉住）');

// ============================================================================
section('6. TOPBAR_SECONDARY 7 个 id 在 index.html 全部存在（一个都不许删）');
// ============================================================================
{
  const miss = SEC7.filter((id) => H.indexOf('id="' + id + '"') < 0);
  ok(miss.length === 0, '★ 7 个次级 id 齐备', miss.length ? 'missing=' + miss.join(',') : 'ok');
  const missR = SEC7.filter((id) => RIGHT_SEG.indexOf('id="' + id + '"') < 0);
  ok(missR.length === 0, '6b 7 个次级 id 全在 .tb-right 段内（承载位置正确）', missR.length ? 'missing=' + missR.join(',') : 'ok');
}

// ============================================================================
section('7. ★ 次级 6 钮真搬进托盘 + 编辑态动作留主行');
// ============================================================================
{
  const iTray = REGION.indexOf('id="topbar-tray"');
  const after = TRAY_IDS.filter((id) => REGION.indexOf('id="' + id + '"') > iTray);
  ok(after.length === TRAY_IDS.length, '★ 6 个次级 id 下标均在 #topbar-tray 之后（真搬进托盘）',
    'in-tray=' + after.length + '/' + TRAY_IDS.length);
  const headSeg = REGION.slice(0, REGION.indexOf('<div class="tb-left">'));
  ok(headSeg.indexOf('id="btn-') < 0, '★ #topbar 开标签与 .tb-left 之间无 id="btn-*（无直接子按钮残留）');
  const miss = TRAY_IDS.filter((id) => RIGHT_SEG.indexOf('id="' + id + '"') < 0);
  ok(miss.length === 0, '7c 6 个次级 id 全在 .tb-right 段内（托盘归位右区）', miss.length ? 'missing=' + miss.join(',') : 'ok');
  ok(MAINROW_PS.every((id) => REGION.indexOf('id="' + id + '"') > 0 && REGION.indexOf('id="' + id + '"') < iTray),
    '★ 7d #btn-preview / #btn-save 在 #topbar-tray **之前**（主行，不随 topbarCompact 隐藏）');
  const trayInner = REGION.slice(iTray);
  ok(MAINROW_PS.every((id) => trayInner.indexOf('id="' + id + '"') < 0),
    '★ 7e 托盘内不含 #btn-preview / #btn-save（编辑态能力不受 fold 连带隐藏）');
}

// ============================================================================
section('7f. ★ M6 R2：#topbar 全宽首行（body 直属）+ #shell-row 三栏行');
// ============================================================================
{
  const iTop = H.indexOf('<div id="topbar">');
  const iRow = H.indexOf('<div id="shell-row">');
  const iSide = H.indexOf('<aside id="sidebar"');
  const iRW = H.indexOf('<main id="reader-wrap">');
  const iAI = H.indexOf('<aside id="ai-pane"');
  ok(iTop > 0 && iRow > iTop, '7f1 ★ #topbar 在 #shell-row **之前**（全宽首行，不再是三栏行的成员）');
  ok(iTop > 0 && iRW > 0 && iTop < iRW,
    '7f2 ★ #topbar 已移出 #reader-wrap（#topbar 开标签下标 < #reader-wrap 开标签下标 → 不可能是其后代）');
  ok(iSide > iRow && iRW > iSide && iAI > iRW,
    '7f3 ★ #shell-row 包住三栏且次序 = #sidebar → #reader-wrap → #ai-pane');
  const closeIdx = H.indexOf('</div>', H.indexOf('</aside>', iAI));
  ok(closeIdx > iAI && H.indexOf('<div id="toc-panel"') > closeIdx,
    '7f4 ★ #shell-row 在 #ai-pane 之后闭合，且浮层容器（#toc-panel…）在 #shell-row **之外**');
}
// 锚定**行首**的顶层 body 规则（`\nbody {`）：styles.css 里还有若干 `*-body {`（.todo-group-body /
//   .ai-*-body…）也含 flex-direction: column;，若只用 `body {` 会被它们影子命中 → 判据恒真、变异不翻。
ok(/\nbody \{[\s\S]{0,220}?flex-direction: column;/.test(S), '7f5 ★ CSS body 改竖排（flex-direction: column）');
ok(/#shell-row \{\s*flex: 1;\s*display: flex;\s*min-width: 0;\s*min-height: 0;\s*\}/.test(S),
  '7f6 ★ CSS #shell-row 承接三栏横排（flex:1 + display:flex + min-width/min-height:0）');
ok(/\.ai-pane \{[\s\S]{0,300}?height: 100%;/.test(S), '7f7 .ai-pane 仍吃满 #shell-row 同高（height:100%）');

// ============================================================================
// §7g. ★ v2.19.1 #9：#statusbar 上提为 body 直属的**全宽末行**（与 #topbar 全宽首行完全对称）
// ============================================================================
{
  const iRow = H.indexOf('<div id="shell-row">');
  const iSb = H.indexOf('<div id="statusbar">');
  // #shell-row 闭合 = #ai-pane 的 </aside> 之后第一个 </div>
  const iRowEnd = H.indexOf('</div>', H.indexOf('</aside>', H.indexOf('<aside id="ai-pane"')));
  ok(iRow > 0 && iSb > 0 && iSb > iRowEnd,
    '7g1 ★ #statusbar 在 #shell-row 闭合**之后**（body 直属末行，不再是三栏中段的成员）',
    'shellRow@' + iRow + ' close@' + iRowEnd + ' statusbar@' + iSb);
  // #reader-wrap 区间 = 外层 <main id="reader-wrap"> 开 → 第 2 个 </main>（内层 <main id="reader"> 先闭合）
  const iRW = H.indexOf('<main id="reader-wrap">');
  const iRWend = H.indexOf('</main>', H.indexOf('</main>', iRW) + 1);
  ok(!(iSb > iRW && iSb < iRWend),
    '7g2 ★ #statusbar 不在 #reader-wrap 区间内（真上提，不是原地留壳）',
    'rw=[' + iRW + ',' + iRWend + '] statusbar@' + iSb);
  ok(H.indexOf('<div id="toc-panel"') > H.indexOf('</div>', iSb),
    '7g3 ★ #statusbar 仍在 #toc-panel 等浮层容器之前（body 直属行次序稳定，不被浮层插队）');
  // 子元素 id 一个不删、不改名（10 个）+ .flex-sp 弹性占位
  // ★ v3.0 外壳批次：底栏内新增了 #sync-bar 子块（其自身有 </div>）→ 仍按 '</div>' 切只会切到 sync-bar 闭合处，
  //   后面 9 个子件全落空。改切到紧随其后的兄弟 #toc-panel 之前（底栏区间 = 整块 #statusbar）。
  const SB = sliceBetween(H, '<div id="statusbar">', '<div id="toc-panel"');
  const SB_IDS = ['status-file', 'status-count', 'status-page', 'status-dirty', 'status-cols',
    'status-mmdual', 'status-zen', 'status-fullscreen', 'status-shortcuts', 'status-clock'];
  const missSb = SB_IDS.filter((id) => SB.indexOf('id="' + id + '"') < 0);
  ok(missSb.length === 0 && SB.indexOf('class="flex-sp"') >= 0,
    '7g4 ★ 底栏 10 个子 id + .flex-sp 弹性占位一个不少（renderer 的 el(...) 引用零改动的前提）',
    missSb.length ? 'missing=' + missSb.join(',') : 'ok');
  ok(/#statusbar \{[\s\S]{0,320}?flex: 0 0 auto/.test(S),
    '7g5 ★ CSS：#statusbar flex:0 0 auto（贴底、不参与高度伸缩）');
  ok(/#shell-row \{[^}]*min-height: 0/.test(S) && /#shell-row \{[^}]*flex: 1/.test(S),
    '7g6 ★ CSS：#shell-row flex:1 + min-height:0 仍在（中段吃掉剩余高度的前提，底栏才能贴底）');
  ok(H.indexOf('<div id="statusbar">') === H.lastIndexOf('<div id="statusbar">'),
    '7g7 ★ #statusbar 全仓 HTML 唯一（不许留双份：一份在 #reader-wrap 一份在 body）');
}

// ============================================================================
section('8. renderer.js：TOPBAR_SECONDARY 逐字未变 + applyTopbarCompact 仍在 + 托盘同源同步 + 接线');
// ============================================================================
ok(/const TOPBAR_SECONDARY = \['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'\]/.test(R),
  '★ TOPBAR_SECONDARY 数组内容逐字未变');
ok(/function applyTopbarCompact\(\)/.test(R), '★ applyTopbarCompact() 函数仍在');
ok(/function toggleTopbarCompact\(\)/.test(R), '8b toggleTopbarCompact() 仍在（折叠钮唯一入口）');
ok(/classList\.toggle\('topbar-secondary-folded', compact\)/.test(R), '8c body.topbar-secondary-folded 切换逻辑保留');
ok(/const b = el\(id\);[\s\S]{0,40}?b\.classList\.toggle\('compact-hide', compact\)/.test(R), '8d .compact-hide 切换逻辑保留');
ok(/const tray = el\('topbar-tray'\);\s*\n\s*if \(tray\) tray\.classList\.toggle\('hidden', compact\);/.test(R),
  '★ 托盘显隐与 topbarCompact 同源同步（收起态 = 整盘隐藏）');
ok(/if \(cmdTriggerEl\) cmdTriggerEl\.addEventListener\('click', \(\) => openCmdPalette\(\)\);/.test(R),
  '★ #cmd-trigger 点击 → openCmdPalette()（复用，未复制逻辑）');
ok(/const cmdTriggerEl = el\('cmd-trigger'\);/.test(R), '8e cmdTriggerEl 引用存在');
ok(/function openCmdPalette\(\)/.test(R), '8f openCmdPalette() 定义存在（复用的落点）');
ok(/if \(btnTopbarFold\) btnTopbarFold\.addEventListener\('click', \(\) => toggleTopbarCompact\(\)\);/.test(R),
  '8g #btn-topbar-fold 点击 → toggleTopbarCompact()（唯一入口）');
ok(/function toggleTopbarCompact\(\) \{\s*\n\s*persist\(\{ topbarCompact: !settings\.topbarCompact \}\);/.test(R),
  '8h toggleTopbarCompact 经 persist 落盘（settings.topbarCompact 单一真源）');
ok((R.match(/applyTopbarCompact\(\)/g) || []).length >= 3, '8i applyTopbarCompact 在启动路径被调用（≥2 调用点）',
  'hits=' + (R.match(/applyTopbarCompact\(\)/g) || []).length);
// v2.16 M6 R3：⋯ 菜单项代理 src.click() 前必须 stopPropagation —— 否则同一次点击会继续冒泡到
//   document 级的「点浮层外即关」统一收口，把刚被代理打开的浮层（主题 / 目录树…）同帧关掉。
ok(/item\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); closeMoreMenu\(\); src\.click\(\); \}\)/.test(R),
  '8j ★ M6 R3：⋯ 菜单项代理点击前先 stopPropagation（挡同一次点击穿透到 document 级点外关闭）');

// ============================================================================
section('9. 新增 CSS 段：零字面色值 + 无新增字号档 + 三区弹性 + 托盘绝对定位下拉');
// ============================================================================
const START = '/* ===== v2.16 M2-b1：顶栏三区化';
const END = '/* ===== /v2.16 M2-b1';
const SEG = sliceBetween(S, START, END);
ok(SEG.length > 400, '9a 找到 v2.16 M2-b1 样式段（起止哨兵齐备）', 'len=' + SEG.length);
const SEG_NC = SEG.replace(/\/\*[\s\S]*?\*\//g, '');
const TRAY_CSS = trayCss(SEG_NC);
const LITCOLOR_RE = /#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/;
ok(!LITCOLOR_RE.test(SEG_NC), '9b ★ 本段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG_NC) ? '命中: ' + (SEG_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
ok(/\.tb-left,?\s*\n?\.tb-mid,?\s*\n?\.tb-right \{ display: flex;/.test(SEG_NC), '9c 三区容器统一 display:flex');
// v2.19.1 #11：原「中区 200px 宽度下限」退役（下限会把 .tb-right 连同折叠钮挤出视口）→ 9d 收紧为 min-width:0。
ok(/\.tb-mid \{ flex: 1; min-width: 0; justify-content: center; \}/.test(SEG_NC)
  || /\.tb-mid \{ flex: 1; justify-content: center; \}/.test(SEG_NC),
  '9d .tb-mid 弹性居中（接管原 .flex-sp 占位；v2.19.1 #11 起 min-width:0，不再有 200px 下限）');
ok(/\.tb-left \{ flex: 0 1 auto; min-width: 0; \}/.test(SEG_NC), '9e ★ 左区可收缩（窄窗先让标题让位，非 flex:none）');
ok(/\.tb-right \{ flex: none; position: relative; \}/.test(SEG_NC), '9f ★ 右区定宽 + position:relative（托盘下拉锚点）');
// v2.19.1 #11（退役能力 → 反向钉）：原「.tb-mid 200px 宽度下限」随窄态遮挡修复**退役** ——
//   保留下限会把 .tb-right 连同最右常驻折叠钮 #btn-topbar-fold 一起挤出视口右缘（折叠钮被盖/不可点
//   = 能力回退，违反「任何宽度下折叠钮完整可见可点」的验收口径）。故钉「不得再有正数 min-width 下限」。
//   优先级口径 = 折叠钮 > 编辑/预览/保存 > 命令面板文字（挤压先由中区/左区吸收）。
ok(!/\.tb-mid \{[^}]*min-width:\s*(?!0\b|0px\b)[0-9]/.test(SEG_NC),
  '9g ★ v2.19.1 #11 反向钉：.tb-mid 不得再带正数 min-width 下限（原 200px 已退役，否则折叠钮被挤出视口）');
// 能力替身（「命令入口不被挤没」的承接）：① #cmd-trigger 内文字自带省略三件套（单一真源仍在 M2-b1 段）；
//   ② 窄态分级降级段在场（1100 / 980px 两档）。
ok(/#topbar \.tb-cmd-text \{[^}]*overflow:\s*hidden[^}]*text-overflow:\s*ellipsis[^}]*white-space:\s*nowrap/.test(S)
  || (/\.tb-cmd-text \{[\s\S]{0,200}?overflow:\s*hidden[\s\S]{0,120}?text-overflow:\s*ellipsis/.test(S)
      && /\.tb-cmd-text \{[\s\S]{0,200}?white-space:\s*nowrap/.test(S)),
  '9v1 ★ v2.19.1 #11 替身①：#topbar .tb-cmd-text 省略三件套在场（中区归零后文字不外溢）');
ok(/@media \(max-width: 1100px\)/.test(S) && /#topbar \.tb-cmd-kbd \{ display: none; \}/.test(S)
  && /@media \(max-width: 980px\)/.test(S) && /#mode-seg \.mode-opt:not\(\.active\) \{ display: none; \}/.test(S),
  '9v2 ★ v2.19.1 #11 替身②：窄态分级降级两档在场（≤1100 收 kbd / ≤980 mode-seg 只留当前项）');
ok(/max-width: 460px;/.test(SEG_NC), '9h #cmd-trigger max-width 460px');
// v2.16 M4-1a：#now-title 元素已迁出顶栏 → 其 max-width 断言退役（元素不存在，前提消失）。
//（原断言：ok(/#topbar \.tb-left #now-title \{ max-width: min/.test(SEG_NC), '9i #now-title 有 max-width（长标题不挤飞中区）');）
ok(/#topbar \.topbar-tray \{/.test(SEG_NC), '9j .topbar-tray 样式在段内');
ok(/position: absolute/.test(TRAY_CSS) && /top: 100%/.test(TRAY_CSS), '9k ★ 托盘绝对定位下拉（脱离文档流，不撑高不挤压中区）',
  TRAY_CSS ? '' : 'TRAY_CSS 未取到');
ok(/right: 0/.test(TRAY_CSS), '9l 托盘贴右（right:0，右对齐下拉）');
ok(/z-index: 31/.test(TRAY_CSS) && !/z-index:\s*9{3,}/.test(SEG_NC), '9m ★ 托盘 z-index=31（顶栏衍生层，无 9999 魔法数）');
ok(/background: var\(--panel\)/.test(TRAY_CSS) && /box-shadow: 0 8px 24px var\(--shadow\)/.test(TRAY_CSS),
  '9n 托盘背景走 --panel / 阴影走 --shadow（零字面色值）');
ok(/-webkit-app-region: no-drag/.test(TRAY_CSS), '9o ★ 托盘 no-drag（下拉浮出顶栏拖拽区后仍可点）');
ok(/flex-direction: column/.test(TRAY_CSS), '9p 托盘纵向排布（下拉菜单形态）');
ok(/\.tb-sep \{ flex: none; width: 1px; align-self: stretch; margin: 2px 4px; background: var\(--line\); \}/.test(SEG_NC),
  '9q 左区 1px 分隔走 var(--line)');
{
  const sizes = (SEG_NC.match(/font-size:\s*([0-9.]+)px/g) || []).map((s) => s.replace(/font-size:\s*/, '').replace('px', ''));
  const bad = sizes.filter((n) => ['10', '11', '12', '13', '15'].indexOf(n) < 0);
  ok(sizes.length > 0 && bad.length === 0, '9r ★ 本段零新增字号档（仅 10/11/12/13/15px）',
    'found=' + sizes.join('/') + (bad.length ? ' bad=' + bad.join(',') : ''));
}
ok(!/animation:[^;]*[0-9]+ms/.test(SEG_NC) && !/transition:[^;]*[0-9]+ms/.test(SEG_NC),
  '9s 动效时长走变量（无写死毫秒）');
ok(!/body\.topbar-collapsed/.test(SEG), '9t 本段未触碰 body.topbar-collapsed*（asar 门禁钉住）');

// ---- v2.16 M2-b2 样式段（顶栏左区：npin / lib-select 胶囊化 / tb-ic）----
const START2 = '/* ===== v2.16 M2-b2';
const END2 = '/* ===== /v2.16 M2-b2';
const SEG2 = sliceBetween(S, START2, END2);
const SEG2_NC = SEG2.replace(/\/\*[\s\S]*?\*\//g, '');
ok(SEG2.length > 300, '9u 找到 v2.16 M2-b2 样式段（起止哨兵齐备）', 'len=' + SEG2.length);
ok(!LITCOLOR_RE.test(SEG2_NC), '9v ★ M2-b2 段零字面色值（全走变量表）',
  LITCOLOR_RE.test(SEG2_NC) ? '命中: ' + (SEG2_NC.match(LITCOLOR_RE) || [])[0] : 'clean');
{
  const sizes2 = (SEG2_NC.match(/font-size:\s*([0-9.]+)px/g) || []).map((s) => s.replace(/font-size:\s*/, '').replace('px', ''));
  const bad2 = sizes2.filter((n) => ['10', '11', '12', '13', '15'].indexOf(n) < 0);
  ok(sizes2.length > 0 && bad2.length === 0, '9w ★ M2-b2 段零新增字号档（仅 10/11/12/13/15px）',
    'found=' + sizes2.join('/') + (bad2.length ? ' bad=' + bad2.join(',') : ''));
}
ok(/#topbar \.tb-npin \{/.test(SEG2_NC) && /background: var\(--accent-soft\)/.test(SEG2_NC) && /color: var\(--text-dim\)/.test(SEG2_NC),
  '9x #npin 样式：胶囊底 --accent-soft + 字 --text-dim（设计稿 :667）');
ok(/#topbar \.tb-left > #lib-select \{/.test(SEG2_NC) && /appearance: none/.test(SEG2_NC) && /var\(--text-dim\)/.test(SEG2_NC),
  '9y ★ #lib-select 胶囊化（appearance:none + --line 描边 + ▾ 用 var(--text-dim) 绘制，零字面色值）');
// ★ v3.2 REQ #10：钮退役 → 其专属样式规则一并删除（#topbar .tb-ic 的唯一使用者就是它）→ 改判为死 CSS 反向钉
ok(!/#topbar \.tb-ic \{/.test(SEG2_NC), '9z ★ v3.2 REQ #10：#topbar .tb-ic 样式规则随 ☰ 钮退役删除（无死 CSS 残留）');

// ============================================================================
section('10. ★ 有牙自证（原样 PASS / 变异 FAIL）');
// ============================================================================
// v2.16 M6 R2：#topbar 提升为 body 直属首行 → 块缩进由 8 空格改 6 空格。变异锚改成**缩进无关**正则，
//   否则旧字面（8 空格）不再命中 → 变异 no-op → 该牙假绿（原样真、变异也真）。
// v2.19 B-批1 B4：#btn-ai-topbar 已退役 → 原「顺序对调」变异锚（btn-ai-topbar/btn-theme 相邻）不复存在。
//   改为「把退役钮注回 #btn-theme 之前」——真变异：反向钉 2a 必须翻假（有牙自证）。
const reinjectAiTopbar = (src) => src.replace(
  /([ \t]*)<button id="btn-theme"/,
  '$1<button id="btn-ai-topbar" class="tb-ic" title="AI（Ctrl+Shift+A）">✦ AI</button>\n$1<button id="btn-theme"');
const delTray = (src) => src.replace(/\s*<div id="topbar-tray"[\s\S]*?<\/div>\n/, '\n');
// ---- v2.16 M2-b2 变异构造（全部在内存字符串上做，不动磁盘 index.html）----
const injectExtraInFirstGroup = (src) => src.replace('<span id="npin"', '<button id="zzz-injected" title="x">z</button><span id="npin"');
const delNpin = (src) => src.replace(/ *<span id="npin"[\s\S]*?<\/span>\n/, '\n');
const delTbToggle = (src) => src.replace(/ *<button id="tb-sidebar-toggle"[\s\S]*?<\/button>\n/, '\n');
// v2.16 M6 R2：#topbar 缩进 8→6 空格 → 本变异锚改成**缩进无关**（用 lastIndexOf('\n') 退到行首，
//   不写死前导空格），否则 mode-seg 锚失配 → 变异 no-op → 1h2 牙假绿。
const moveModeSegToRight = (src) => {
  let sStart = src.indexOf('<div id="mode-seg"');
  const editBtn = src.indexOf('<button id="btn-mode-edit"');
  if (sStart < 0 || editBtn < 0) return src;
  sStart = src.lastIndexOf('\n', sStart) + 1;                       // 退到 mode-seg 所在行首（含缩进）
  const sEnd = src.indexOf('</div>', editBtn) + '</div>\n'.length;
  const block = src.slice(sStart, sEnd);
  const without = src.slice(0, sStart) + src.slice(sEnd);
  const aAnchor = without.indexOf('<button id="btn-preview"');
  const aStart = without.lastIndexOf('\n', aAnchor) + 1;            // 插到 btn-preview 所在行首（含缩进）
  return without.slice(0, aStart) + block + without.slice(aStart);
};
const moveLibSelectToSidebar = (src) => {
  const SEL = '<select id="lib-select" title="切换文档库"></select>';
  const i = src.indexOf(SEL);
  if (i < 0) return src;
  const ls = src.lastIndexOf('\n', i) + 1, le = src.indexOf('\n', i) + 1;
  const without = src.slice(0, ls) + src.slice(le);
  // v2.16 M6 R4：侧栏折叠钮/容器已删 → 变异锚由「插回侧栏旧单钮容器」改为「插回 #sidebar 内」，
  //   使 libSelectInLeftNotSidebar(mutated) 翻假（#lib-select 落回侧栏 → 判据不成立）。
  const anchor = without.indexOf('<div id="side-tools">');
  const rs = without.lastIndexOf('\n', anchor) + 1;
  return without.slice(0, rs) + '        ' + SEL + '\n' + without.slice(rs);
};

hasTeeth('2 #btn-ai-topbar 已退役（反向钉有牙）',
  (src) => src.indexOf('id="btn-ai-topbar"') === -1,
  H, reinjectAiTopbar(H));
hasTeeth('1 #topbar-tray 存在',
  (src) => topbarRegion(src).indexOf('id="topbar-tray"') >= 0,
  H, delTray(H));
hasTeeth('7 托盘 6 钮在托盘之后',
  (src) => {
    const reg = topbarRegion(src); const iT = reg.indexOf('id="topbar-tray"');
    return iT >= 0 && TRAY_IDS.every((id) => reg.indexOf('id="' + id + '"') > iT);
  },
  H, delTray(H));
hasTeeth('7d 预览/保存留主行（不进托盘）',
  (src) => { const r = topbarRegion(src); const iT = r.indexOf('id="topbar-tray"'); return iT >= 0 && MAINROW_PS.every((id) => r.indexOf('id="' + id + '"') > 0 && r.indexOf('id="' + id + '"') < iT); },
  // v2.16 M6 R2：#topbar 缩进 8→6 空格 → 删除锚改缩进无关正则（去掉整行），否则 no-op → 该牙假绿。
  H, H.replace(/[ \t]*<button id="btn-preview"[^\n]*\n/, '')
    .replace('<div id="topbar-tray" class="topbar-tray hidden" aria-label="次级工具">',
      '<div id="topbar-tray" class="topbar-tray hidden" aria-label="次级工具">\n      <button id="btn-preview" class="hidden" title="编辑同步预览（Ctrl+Shift+P）">预览</button>'));
hasTeeth('9b 零字面色值',
  (src) => !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, S.replace('#topbar .tb-cmd {', '#topbar .tb-cmd { background: #abcdef;'));
hasTeeth('8 托盘同源同步',
  (src) => /const tray = el\('topbar-tray'\);\s*\n\s*if \(tray\) tray\.classList\.toggle\('hidden', compact\);/.test(src),
  R, R.replace("if (tray) tray.classList.toggle('hidden', compact);", 'void 0;'));
hasTeeth('9k 托盘绝对定位下拉',
  (src) => { const t = trayCss(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')); return /position: absolute/.test(t) && /top: 100%/.test(t); },
  S, S.replace('  position: absolute;\n  top: 100%;', '  position: static;\n  top: auto;'));
hasTeeth('8 TOPBAR_SECONDARY 逐字未变',
  (src) => /const TOPBAR_SECONDARY = \['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme'\]/.test(src),
  R, R.replace("['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-export', 'btn-theme']",
    "['btn-fs-dec', 'btn-fs-inc', 'btn-lh', 'btn-toc', 'btn-mindmap', 'btn-theme', 'btn-export']"));
// v2.16 M6 R3 有牙：把 stopPropagation 退化掉（模拟修复前形态）→ 立即翻红
hasTeeth('8j M6 R3 托盘代理先 stopPropagation',
  (src) => /item\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); closeMoreMenu\(\); src\.click\(\); \}\)/.test(src),
  R, R.replace("item.addEventListener('click', (e) => { e.stopPropagation(); closeMoreMenu(); src.click(); });",
    "item.addEventListener('click', () => { closeMoreMenu(); src.click(); });"));
hasTeeth('9e 左区可收缩（非 flex:none）',
  (src) => /\.tb-left \{ flex: 0 1 auto; min-width: 0; \}/.test(sliceBetween(src, START, END).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, S.replace('.tb-left { flex: 0 1 auto; min-width: 0; }', '.tb-left { flex: none; }'));
// ---- v2.16 M2-b2 有牙（4 条结构 + 1 条样式）----
hasTeeth('1f2 左区第一组连续相邻',
  (src) => leftFirstGroupContiguous(src),
  H, injectExtraInFirstGroup(H));
hasTeeth('1h2 #mode-seg 不在 .tb-right 内',
  (src) => modeSegNotInRight(src),
  H, moveModeSegToRight(H));
// ★ v3.2 REQ #9：1h3 的牙 —— 把 mode-seg 整块搬回 .tb-left（真正回到顶栏）必须翻红。
hasTeeth('1h3 #mode-seg 在 #doc-toolbar 内（搬回顶栏即红）',
  (src) => modeSegInDocToolbar(src),
  H, (() => {
    const i = H.indexOf('<div id="mode-seg"');
    const j = H.indexOf('</div>', H.indexOf('<button id="btn-mode-markdown"')) + '</div>'.length;
    const block = H.slice(H.lastIndexOf('\n', i) + 1, j);
    const without = H.slice(0, H.lastIndexOf('\n', i) + 1) + H.slice(j);
    const anchor = without.indexOf('<div class="tb-mid">');
    return without.slice(0, anchor) + block + '\n      ' + without.slice(anchor);
  })());
hasTeeth('1f3 #lib-select 在 .tb-left 且不在侧栏',
  (src) => libSelectInLeftNotSidebar(src),
  H, moveLibSelectToSidebar(H));
hasTeeth('1f4 #tb-sidebar-toggle 在 .tb-left 内',
  (src) => tbToggleInLeft(src) === false,
  H, H.replace('<button id="btn-remove-lib" class="tb-lib-btn" title="从列表移除当前库（不删磁盘文件）">移除</button>', '<button id="btn-remove-lib" class="tb-lib-btn" title="从列表移除当前库（不删磁盘文件）">移除</button>\n      <button id="tb-sidebar-toggle" class="tb-ic" title="侧栏 三档切换（Ctrl+\\）">☰</button>'));
hasTeeth('1f5 #npin 在 .tb-left 内',
  (src) => npinInLeft(src),
  H, delNpin(H));
hasTeeth('9v M2-b2 零字面色值',
  (src) => !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(sliceBetween(src, START2, END2).replace(/\/\*[\s\S]*?\*\//g, '')),
  S, S.replace('#topbar .tb-npin {', '#topbar .tb-npin { color: #abcdef;'));

// ---- v2.16 M6 R2 有牙（3 条：#topbar 首行 / body 竖排 / #shell-row 容器）----
hasTeeth('7f2 R2 #topbar 已移出 #reader-wrap',
  (src) => { const iT = src.indexOf('<div id="topbar">'); const iRW = src.indexOf('<main id="reader-wrap">'); return iT > 0 && iRW > 0 && iT < iRW; },
  H,
  // 变异体 = 还原 R2 之前的旧形态：首行 #topbar 的 id 改名退位 + 在 #reader-wrap 开标签**之内**注入一个 #topbar
  //   → indexOf 首个 '<div id="topbar">' 落到 reader-wrap 之内（iT > iRW）→ 判据翻假（真带牙）。
  H.replace('<div id="topbar">', '<div id="topbar-old">')
   .replace('<main id="reader-wrap">', '<main id="reader-wrap">\n    <div id="topbar">'));
hasTeeth('7f5 R2 body 竖排',
  (src) => /\nbody \{[\s\S]{0,220}?flex-direction: column;/.test(src),
  S, S.replace('\n  flex-direction: column; /* v2.16 M6 R2', '\n  /* removed */ /* v2.16 M6 R2'));
hasTeeth('7f6 R2 #shell-row 三栏横排容器',
  (src) => /#shell-row \{\s*flex: 1;\s*display: flex;\s*min-width: 0;\s*min-height: 0;\s*\}/.test(src),
  S, S.replace('#shell-row {\n  flex: 1;\n  display: flex;', '#shell-row {\n  flex: 0;\n  display: block;'));

// ---- v2.19.1 #5 有牙（2 条：簇在右区 / 不许回流侧栏）----
const delSyncBar = (src) => src.replace(/[ \t]*<div id="sync-bar" class="sync-bar">[\s\S]*?<\/button>\n\s*<\/div>\n/, '\n');
const backToSidebar = (src) => src.replace('<div class="dir-hint">',
  '<div id="sync-bar" class="sync-bar"><div id="sync-info" class="sync-info"><span id="sync-icon">☁</span>'
  + '<span id="sync-text" class="txt">云同步未配置</span></div>'
  + '<button id="btn-sync-now" title="立即同步">⟳</button>'
  + '<button id="btn-git" title="库内 Git 提交 / 推送">Git</button></div>\n      <div class="dir-hint">');
// v3.0 外壳批次（REQ-S05）：1k3b 变异体 = 把云/Git 簇注回顶栏 .tb-right（回流顶栏即翻红）
const backToTopbar = (src) => src.replace('<button id="btn-theme" title="切换主题（多套配色）">',
  '<div id="sync-bar" class="sync-bar"><div id="sync-info" class="sync-info"><span id="sync-icon">☁</span>'
  + '<span id="sync-text" class="txt">云同步未配置</span></div>'
  + '<button id="btn-sync-now" title="立即同步">⟳</button>'
  + '<button id="btn-git" title="库内 Git 提交 / 推送">Git</button></div>\n      '
  + '<button id="btn-theme" title="切换主题（多套配色）">');
hasTeeth('1k 云/Git 簇在 #statusbar（从底栏删簇须翻红）',
  (src) => {
    const sb = sliceBetween(src, '<div id="statusbar">', '<div id="toc-panel"');   // 同 1k：切到兄弟容器前
    return ['sync-bar', 'sync-info', 'sync-icon', 'sync-text', 'btn-sync-now', 'btn-git'].every((id) => sb.indexOf('id="' + id + '"') >= 0);
  },
  H, delSyncBar(H));
hasTeeth('1k3 云/Git 簇不许回流 #sidebar（注回侧栏须翻红）',
  (src) => sliceBetween(src, '<aside id="sidebar"', '</aside>').indexOf('id="sync-bar"') < 0,
  H, backToSidebar(H));
hasTeeth('1k3b 云/Git 簇不许回流 #topbar（注回顶栏须翻红）',
  (src) => topbarRegion(src).indexOf('id="sync-bar"') < 0,
  H, backToTopbar(H));

// ---- v2.19.1 #9 有牙（2 条：末行在 body 直属 / 子 id 齐备）----
const putStatusbarInReaderWrap = (src) => src.replace('<main id="reader-wrap">',
  '<main id="reader-wrap">\n      <div id="statusbar"><span id="status-file">—</span></div>');
hasTeeth('7g1 #statusbar 是 body 直属末行（注回 #reader-wrap 内须翻红）',
  (src) => {
    const iSb = src.indexOf('<div id="statusbar">');
    const iRowEnd = src.indexOf('</div>', src.indexOf('</aside>', src.indexOf('<aside id="ai-pane"')));
    return iSb > 0 && iSb > iRowEnd;
  },
  H, putStatusbarInReaderWrap(H));
hasTeeth('7g4 底栏 10 子 id + flex-sp 齐备（删占位须翻红）',
  (src) => {
    const SB = sliceBetween(src, '<div id="statusbar">', '<div id="toc-panel"');   // 同 7g4：切到兄弟容器前
    const IDS = ['status-file', 'status-count', 'status-page', 'status-dirty', 'status-cols',
      'status-mmdual', 'status-zen', 'status-fullscreen', 'status-shortcuts', 'status-clock'];
    return IDS.every((id) => SB.indexOf('id="' + id + '"') >= 0) && SB.indexOf('class="flex-sp"') >= 0;
  },
  // ★ v3.0 外壳批次：底栏内插入了 #sync-bar 簇，原「4 空格缩进的 flex-sp + status-count」相邻锚已不成立
  //   → 变异体改为「删掉底栏的 flex-sp 弹性占位」（用底栏区间内唯一的那一处 flex-sp 定位，防咬空）。
  H, (() => {
    const i = H.indexOf('<div id="statusbar">');
    const j = H.indexOf('    <span class="flex-sp"></span>', i);
    return H.slice(0, j) + H.slice(j + '    <span class="flex-sp"></span>'.length);
  })());
hasTeeth('7g5 #statusbar flex:0 0 auto（删掉即翻红）',
  (src) => /#statusbar \{[\s\S]{0,320}?flex: 0 0 auto/.test(src),
  S, S.replace('  gap: 10px;\n  flex: 0 0 auto; /* v2.19.1 #9：底栏贴底、不参与高度伸缩（剩余高度归 #shell-row） */',
    '  gap: 10px;'));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M2-b1/b2 顶栏三区化 + 左区门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
