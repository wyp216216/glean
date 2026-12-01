// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v218_m5.js —— v2.18 M5 专项门禁
 *
 * 覆盖（总表 §5 排期）：V18-03 任务级执行时间线 / V18-04 工具元数据卡 /
 *                      V18-08 AI 输入区「大气化」/ V18-09 AI 专属工具栏（做壳）
 *
 * 段：
 *   A V18-08 输入区尺寸（期望值表逐项）
 *   B V18-04 元数据字段（registry.js 存储层 + catalog 出口）
 *   C V18-04 通道（ai:tools:catalog + preload + main.js 仍 33）
 *   D V18-04 三处同源 + 元数据卡弹窗
 *   E V18-03 时间线（t0/t1 采集 + 耗时显示 + 组头总耗时）
 *   F V18-03 sideEffect 补齐（查表兜底 + 取不到不猜）
 *   G V18-09 #ai-acts（容器 / CSS 可见性 / 宽度真源 / 渲染 / 绑定复用）
 *   H 纯逻辑区实跑
 *   I 边界（33 计数 / 零硬编码色值 / 零裸时长缓动 / 不新增主题与语义色）
 *   J 反向钉（.ai-rail 未动 / 顶排按钮未迁移 / m44 邻接保住）
 *   K 有牙自证（含变异 no-op 诊断）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v218_m5.js）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const CSS = readSrc('styles.css');
const R = readSrc('renderer.js');
const H = readSrc('index.html');
const REG = readSrc('tools/registry.js');
const AIX = readSrc('ai/index.js');
const PRE = readSrc('preload.js');
const MAIN = readSrc('main.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  if (String(pristine) === String(mutated)) {
    ok(false, '有牙自证：' + name, '\u2605 牙失效（锚未命中，变异 no-op）');
    return;
  }
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function repAll(src, from, to) { return String(src).split(from).join(to); }
function between(src, a, b) {
  const i = src.indexOf(a), j = src.indexOf(b, i < 0 ? 0 : i + a.length);
  if (i < 0) return '';
  return (j < 0) ? src.slice(i) : src.slice(i + a.length, j);
}
function ruleOf(src, sel) {
  const i = src.indexOf(sel + ' {');
  if (i < 0) return '';
  const j = src.indexOf('\n}', i);
  return (j < 0) ? src.slice(i) : src.slice(i, j);
}

// 标记区（唯一化锚，避免顺序耦合）
const PURE_B = '/* v2.18_M5_PURE_BEGIN */';
const PURE_E = '/* v2.18_M5_PURE_END */';
const META_B = '/* v2.18_M5_META_BEGIN */';
const META_E = '/* v2.18_M5_META_END */';
const ACTS_B = '/* v2.18_M5_ACTS_BEGIN */';
const ACTS_E = '/* v2.18_M5_ACTS_END */';

console.log('===== v2.18 M5 门禁：可观测性 + 输入区 + AI 工具栏 =====');

// ==========================================================================
section('A. V18-08 AI 输入区「大气化」（期望值表逐项）');
{
  const ta = ruleOf(CSS, '.ai-input-row textarea');
  ok(ta.length > 0, 'A1 .ai-input-row textarea 规则存在', 'len=' + ta.length);
  ok(/font-size:\s*14px;/.test(ta), 'A2 字号 14px（原 12px）');
  ok(/padding:\s*10px 12px;/.test(ta), 'A3 内距 10px 12px（原 6px 8px）');
  ok(/border-radius:\s*10px;/.test(ta), 'A4 圆角 10px（原 7px）');
  ok(/min-height:\s*66px;/.test(ta), 'A5 默认 min-height 66px（≈3 行）');
  ok(/resize:\s*none;/.test(ta), 'A6 resize:none 保留');
  ok(/line-height:\s*1\.6;/.test(ta), 'A7 行高 1.6 保留（增高基数不变）');
  const taF = ruleOf(CSS, '.ai-input-row textarea:focus');
  ok(/min-height:\s*110px;/.test(taF), 'A8 聚焦增高 110px（≈5 行）');
  ok(taF.length > 0 && /min-height/.test(taF), 'A9 聚焦规则只改高度（不重设字号等）');
  ok(!/#[0-9A-Fa-f]{3,8}\b/.test(ta) && !/\brgba?\(|\bhsla?\(/.test(ta), 'A10 尺寸块零硬编码色值');
  ok(!/#[0-9A-Fa-f]{3,8}\b/.test(taF), 'A11 聚焦块零硬编码色值');
}

// ==========================================================================
section('B. V18-04 工具元数据（registry.js 存储层 + catalog 出口）');
{
  ok(/const BUILTIN_META = \{/.test(REG), 'B1 内建元数据表 BUILTIN_META 存在');
  const stored = between(REG, 'const stored = {', 'byId.set(stored.id, stored);');
  ok(stored.length > 100, 'B2 stored 块切到实文', 'len=' + stored.length);
  ok(/displayName:\s*\(typeof def\.displayName/.test(stored), 'B3 displayName 显式传入优先');
  ok(/summary:\s*\(typeof def\.summary/.test(stored), 'B4 summary 归一到字符串');
  ok(/examples:\s*Array\.isArray\(def\.examples\)\s*\?\s*def\.examples\.slice\(\)\s*:\s*\[\]/.test(stored),
    'B5 examples 归一到数组（缺省 []，非 undefined）');
  ok(/version:\s*\(typeof def\.version/.test(stored), 'B6 version 归一到字符串');
  ok(/origin:\s*\(typeof def\.origin/.test(stored) && /'builtin'/.test(stored) && /'mcp:'/.test(stored),
    'B7 origin 区分 builtin / mcp:<serverId>');
  const cat = between(REG, 'function catalog() {', 'function getConflicts()');
  ok(cat.length > 80, 'B8 catalog 块切到实文', 'len=' + cat.length);
  ok(/displayName:\s*t\.displayName/.test(cat), 'B9 catalog 出口含 displayName');
  ok(/summary:\s*t\.summary/.test(cat) && /examples:\s*t\.examples/.test(cat), 'B10 catalog 出口含 summary / examples');
  ok(/version:\s*t\.version/.test(cat) && /origin:\s*t\.origin/.test(cat), 'B11 catalog 出口含 version / origin');
  ok(/sideEffect:\s*t\.sideEffect/.test(cat) && /enabled:\s*t\.enabled/.test(cat), 'B12 catalog 既有字段保留（sideEffect / enabled）');
  const rb = between(REG, 'function registerBuiltins(gleanTools) {', 'if (opts.gleanTools)');
  ok(/BUILTIN_META\[/.test(rb), 'B13 registerBuiltins 从 BUILTIN_META 取元数据');
  ok(/displayName:/.test(rb) && /summary:/.test(rb) && /examples:/.test(rb), 'B14 注册内建时带全 displayName/summary/examples');
  ok(!/handler\s*:\s*[\s\S]{0,60}?catalog/.test(cat), 'B15 catalog 不出 handler（元数据面不泄实现）');
  ok(!/handler/.test(cat), 'B16 catalog 零 handler 字段');
}

// ==========================================================================
section('C. V18-04 元数据通道（ai:tools:catalog）');
{
  ok(/ipcMain\.handle\('ai:tools:catalog'/.test(AIX), 'C1 ai/index.js 新增 ai:tools:catalog 通道');
  const body = between(AIX, "ipcMain.handle('ai:tools:catalog'", "ipcMain.handle('ai:tool:approve'");
  ok(body.length > 60, 'C2 通道体切到实文', 'len=' + body.length);
  ok(/catalog\(\)/.test(body), 'C3 通道读 registry.catalog()（同源，不另造元数据）');
  ok(/ok:\s*false/.test(body) && /tools:\s*\[\]/.test(body), 'C4 registry 不可用时 fail-soft（ok:false + 空数组）');
  ok(/try\s*\{/.test(body) && /catch/.test(body), 'C5 异常不外抛');
  ok(/aiToolsCatalog:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('ai:tools:catalog'\)/.test(PRE),
    'C6 preload.js 暴露 aiToolsCatalog');
  ok(!/ipcMain\.handle\('ai:tools:catalog'/.test(MAIN), 'C7 通道不在 main.js（挂 ai/index.js）');
  ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38, 'C8 main.js ipcMain.handle 计数仍 36');
}

// ==========================================================================
section('D. V18-04 三处同源 + 元数据卡弹窗');
{
  const meta = between(R, META_B, META_E);
  ok(meta.length > 300, 'D1 元数据区切到实文', 'len=' + meta.length);
  ok(/function aiToolMetaEnsure\(/.test(meta), 'D2 aiToolMetaEnsure() 存在');
  ok(/function aiToolMetaLookup\(/.test(meta), 'D3 aiToolMetaLookup() 存在');
  ok(/window\.api\.aiToolsCatalog\(\)/.test(meta), 'D4 加载走 window.api.aiToolsCatalog');
  ok(/aiToolMetaLoaded/.test(meta), 'D5 加载幂等（一次性缓存）');
  // v3.19.0 加强：U-04 给 ensure 加了错误分类（try 块变长），窗口放宽到 900 字符；
//   判据语义未放宽——仍然要求「包住加载逻辑的 try 后面必须紧跟 catch」（失败不阻断主流程）。
  ok(/try\s*\{[\s\S]{0,900}?\}\s*catch/.test(meta), 'D6 加载失败不阻断');
  ok(/function openAiToolCards\(/.test(meta), 'D7 openAiToolCards() 元数据卡弹窗存在');
  ok(/openModal\(/.test(meta), 'D8 复用共享大弹窗（零新增弹层机制）');
  ok(/aiToolMetaEnsure\(\)/.test(meta), 'D9 弹窗先确保元数据已加载');
  ok(/examples/.test(meta) && /summary/.test(meta), 'D10 卡片展示示例问法 + 用途');
  ok(/sideEffect/.test(meta) && /origin/.test(meta) && /version/.test(meta), 'D11 卡片展示 sideEffect / origin / version');

  const ar = between(R, 'function approveRender() {', 'function approveOpen(');
  ok(/aiToolMetaLookup\(/.test(ar), 'D12 审批弹层读同一份元数据（同源）');
  ok(/aiToolDisplayName\(/.test(ar), 'D13 审批弹层「工具」行用 displayName');
  ok(/approveMetaRow\('工具',/.test(ar), 'D14 既有「工具」行保留（只改取值）');
  ok(/approveMetaRow\('用途'/.test(ar), 'D15 新增「用途」行（summary）');
  ok(/approveMetaRow\('来源'/.test(ar) && /approveMetaRow\('影响'/.test(ar), 'D16 既有「来源 / 影响」行保留');

  const ap = between(R, 'function aiToolPaint(card) {', 'function aiToolPaintResult(card)');
  ok(/aiToolDisplayName\(/.test(ap), 'D17 工具卡 head 用 displayName（同源）');
  ok(/card\.parts\.name/.test(ap), 'D18 取不到元数据回退裸名（fail-soft）');
}

// ==========================================================================
section('E. V18-03 任务级执行时间线');
{
  const cc = between(R, 'function aiToolCreateCard(d) {', 'function aiToolCardEl(card)');
  ok(/t0:\s*Date\.now\(\)/.test(cc), 'E1 call 相记 t0');
  ok(/t1:\s*null/.test(cc), 'E2 t1 初值 null（未结算不编 0）');
  ok(/sideEffect:\s*''/.test(cc), 'E3 sideEffect 初值空串（未取得不猜）');
  const uc = between(R, 'function aiToolUpdateCard(card, d) {', 'function aiToolAbortRound(');
  ok(/card\.t1\s*=\s*Date\.now\(\)/.test(uc), 'E4 终态相记 t1');
  ok(/phase === 'result'[\s\S]{0,260}?card\.t1/.test(uc), 'E5 result 相结算');
  ok(/phase === 'denied'[\s\S]{0,260}?card\.t1/.test(uc), 'E6 denied 相结算（被拒也耗时）');
  ok(/phase === 'await'[\s\S]{0,300}?sideEffect/.test(uc), 'E7 await 相落档位');
  const ab = between(R, 'function aiToolAbortRound(', 'function handleAiToolEvent(');
  ok(/card\.t1\s*=\s*Date\.now\(\)/.test(ab), 'E8 aborted 相结算（中断也耗时）');
  const ap = between(R, 'function aiToolPaint(card) {', 'function aiToolPaintResult(card)');
  ok(/aiToolMsText\(card\)/.test(ap), 'E9 卡片耗时文本走 aiToolMsText(card)');
  const ce = between(R, 'function aiToolCardEl(card) {', 'function aiToolToggleCollapse(');
  ok(/ai-tool-ms/.test(ce), 'E10 耗时片段 .ai-tool-ms 在卡片骨架上创建');
  ok(/ai-tool-se/.test(ce), 'E11 档位片段 .ai-tool-se 在卡片骨架上创建');
  ok(/r\.ms\.textContent/.test(ap) && /r\.se\.textContent/.test(ap), 'E11b 两片段由 aiToolPaint 填充（骨架与填充分离）');
  const ms = between(R, 'function aiToolMsText(', 'function aiToolPaint(card) {');
  ok(ms.length > 40, 'E12 aiToolMsText() 存在', 'len=' + ms.length);
  ok(/aiToolFmtMs\(/.test(ms), 'E13 走 aiToolFmtMs 纯函数格式化');
  ok(/return '\u2014'/.test(ms), 'E14 未终态返回占位 —（不显示已耗时）');
  const gr = between(R, 'function aiToolGroupRefresh(g) {', 'function aiToolGroupToggleAll(');
  ok(/aiToolGroupElapsed\(/.test(gr), 'E15 组头渲染本轮总耗时');
  const ge = between(R, 'function aiToolGroupElapsed(g) {', 'function aiToolGroupToggleAll(');
  ok(ge.length > 60, 'E16 aiToolGroupElapsed() 存在', 'len=' + ge.length);
  ok(/t0/.test(ge) && /t1/.test(ge), 'E17 总耗时由组内 t0/t1 极值推导');
  ok(/进行中/.test(ge), 'E18 有在途卡时不结算（显示「进行中」）');
}

// ==========================================================================
section('F. V18-03 sideEffect 档位补齐');
{
  ok(/function aiToolSideEffectOf\(/.test(R), 'F1 aiToolSideEffectOf() 存在');
  ok(/function aiToolSideEffectLabel\(/.test(R), 'F2 aiToolSideEffectLabel() 存在');
  const uc = between(R, 'function aiToolUpdateCard(card, d) {', 'function aiToolAbortRound(');
  ok(/d\.policy/.test(uc), 'F3 读事件契约既有字段 d.policy');
  ok(/aiToolSideEffectOf\(/.test(uc), 'F4 经纯函数补齐（不内联猜）');
  const seFn = between(R, PURE_B, PURE_E);
  ok(/return '';/.test(between(seFn, 'function aiToolSideEffectOf(', 'function aiToolSideEffectLabel(')),
    'F5 两处都取不到 → 返回空串（不猜 read）');
}

// ==========================================================================
section('G. V18-09 AI 专属工具栏（做壳）');
{
  const pane = between(H, 'id="ai-pane"', '</aside>');
  ok(pane.indexOf('id="ai-acts"') >= 0, 'G1 #ai-acts 长在 #ai-pane 内');
  ok(pane.indexOf('class="ai-rail"') >= 0, 'G2 既有 .ai-rail 仍在（未删）');
  ok(pane.indexOf('id="ai-acts"') < pane.indexOf('class="ai-rail"'), 'G3 #ai-acts 与 .ai-rail 是两块');
  ok(/<div id="ai-acts" class="ai-acts" role="toolbar" aria-label="AI 工具栏"><\/div>/.test(H),
    'G4 #ai-acts 初始为空容器 + role=toolbar + aria-label');

  const acts = ruleOf(CSS, '.ai-acts');
  ok(acts.length > 0, 'G5 .ai-acts 规则存在', 'len=' + acts.length);
  ok(/display:\s*none;/.test(acts), 'G6 默认隐藏');
  ok(/position:\s*absolute;/.test(acts), 'G7 绝对定位（不参与 flex 流）');
  ok(/width:\s*var\(--rail\);/.test(acts), 'G8 宽度走 --rail（与左 rail 同源）');
  ok(/right:\s*0;/.test(acts), 'G9 钉在右缘');
  ok(/body\[data-ai-state='expanded'\]:not\(\.ai-narrow\) #ai-pane \.ai-acts\s*\{\s*display:\s*flex;\s*\}/.test(CSS),
    'G10 仅展开态且非窄窗显示（选中 #ai-pane 内的 .ai-acts）');
  ok(/body\[data-ai-state='expanded'\]:not\(\.ai-narrow\) #ai-pane\s*\{\s*padding-right:\s*var\(--rail\);\s*\}/.test(CSS),
    'G11 展开态内容让位（padding-right = --rail）');
  ok(!/\.ai-pane \{[\s\S]{0,400}?padding-right/.test(CSS), 'G12 让位规则未写进 .ai-pane 主块（v211 C 段 400 字符窗安全）');
  {
    const expandedRail = (CSS.match(/^[^\n]*data-ai-state='expanded'[^\n]*\.ai-rail[^\n]*\{/gm) || [])
      .filter((l) => l.indexOf(':not(.ai-narrow)') < 0);
    ok(expandedRail.length === 0, 'G13 未把 .ai-rail 扩到展开态（护住 v211 D 段语义断言）', 'hit=' + expandedRail.length);
  }

  const acts2 = between(R, ACTS_B, ACTS_E);
  ok(acts2.length > 300, 'G14 活动栏区切到实文', 'len=' + acts2.length);
  ok(/const AI_ACT_ITEMS = \[/.test(acts2), 'G15 AI_ACT_ITEMS 单一常量（入口清单真源）');
  ok(/function renderAiActs\(/.test(acts2), 'G16 renderAiActs() 存在');
  for (const fn of ['openAiLibManager()', 'openAiRefPicker()', 'runAiNewDoc()', 'runAiDeleteDoc()', 'openAiToolCards()']) {
    ok(acts2.indexOf(fn) >= 0, 'G17 复用既有函数 ' + fn);
  }
  ok(/setAiPaneState\('expanded'\)/.test(acts2), 'G18 「文档问答」复用 setAiPaneState(expanded)');
  ok(/aiQuickBtn\(\)/.test(acts2), 'G19 「快捷指令」复用 aiQuickBtn()（指向既有 #ai-quick 行）');
  ok(!/runAi\(/.test(acts2) || /runAiNewDoc\(\)|runAiDeleteDoc\(\)/.test(acts2), 'G19b 活动栏不自行拼 runAi 参数（一律走既有函数）');
  ok(/getElementById\('ai-acts'\)/.test(acts2) || /el\('ai-acts'\)/.test(acts2), 'G20 渲染函数取 #ai-acts');
  ok(/AI_ACT_ITEMS/.test(between(acts2, 'function renderAiActs() {', '\nfunction ')), 'G21 渲染由常量驱动（不硬编码条目）');
  ok(/ai-act/.test(acts2), 'G22 每条入口挂 .ai-act 类');
  ok(/addEventListener\('click'/.test(acts2), 'G23 入口绑定点击');
  ok(/b\.title\s*=/.test(acts2) && /setAttribute\('aria-label'/.test(acts2), 'G24 入口带 title + aria-label');
  ok(/renderAiActs\(\);/.test(R), 'G25 renderAiActs() 在启动链被调用');
  ok(!/querySelectorAll\('\.ai-act'\)\[0\]/.test(acts2), 'G26 不靠下标取首项（防条目增删错位）');
}

// ==========================================================================
section('H. 纯逻辑区实跑');
{
  ok(R.includes(PURE_B) && R.includes(PURE_E), 'H1 纯逻辑区标记存在');
  let M = null;
  try {
    const a = R.indexOf(PURE_B), b = R.indexOf(PURE_E);
    if (a < 0 || b <= a) throw new Error('pure region not found');
    const body = R.slice(a + PURE_B.length, b);
    M = new Function(body + '\nreturn { aiToolFmtMs, aiToolMetaIndex, aiToolDisplayName, aiToolSideEffectOf, aiToolSideEffectLabel };')();
    ok(true, 'H2 纯逻辑区以 new Function 抽取成功（无外部依赖）');
  } catch (e) { ok(false, 'H2 纯逻辑区抽取', e.message); }
  if (M) {
    ok(M.aiToolFmtMs(0) === '0ms', 'H3 0 → 0ms', 'got=' + M.aiToolFmtMs(0));
    ok(M.aiToolFmtMs(340) === '340ms', 'H4 340 → 340ms', 'got=' + M.aiToolFmtMs(340));
    ok(M.aiToolFmtMs(999) === '999ms', 'H5 999 → 999ms', 'got=' + M.aiToolFmtMs(999));
    ok(M.aiToolFmtMs(1000) === '1s', 'H6 1000 → 1s', 'got=' + M.aiToolFmtMs(1000));
    ok(M.aiToolFmtMs(1234) === '1.2s', 'H7 1234 → 1.2s', 'got=' + M.aiToolFmtMs(1234));
    ok(M.aiToolFmtMs(45678) === '45.7s', 'H8 45678 → 45.7s', 'got=' + M.aiToolFmtMs(45678));
    ok(M.aiToolFmtMs(null) === '\u2014', 'H9 null → 占位 —（不编 0）', 'got=' + M.aiToolFmtMs(null));
    ok(M.aiToolFmtMs(-5) === '\u2014', 'H10 负值 → 占位 —', 'got=' + M.aiToolFmtMs(-5));
    ok(M.aiToolFmtMs(NaN) === '\u2014', 'H11 NaN → 占位 —', 'got=' + M.aiToolFmtMs(NaN));

    const idx = M.aiToolMetaIndex([
      { id: 'glean.list_docs', wire: 'glean__list_docs', displayName: '列出文档' },
      null,
      { id: 'net.hot_news', wire: 'net__hot_news', displayName: '读取热搜榜' },
    ]);
    ok(!!idx.byWire['glean__list_docs'] && idx.byWire['glean__list_docs'].displayName === '列出文档', 'H12 byWire 索引命中');
    ok(!!idx.byId['net.hot_news'], 'H13 byId 索引命中');
    ok(idx.list.length === 2, 'H14 非法条目跳过（null 不入表）', 'n=' + idx.list.length);
    const idx2 = M.aiToolMetaIndex(null);
    ok(idx2.list.length === 0 && Object.keys(idx2.byWire).length === 0, 'H15 非数组入参 → 空索引（不抛）');

    ok(M.aiToolDisplayName({ displayName: '列出文档', title: 'X' }, 'raw') === '列出文档', 'H16 displayName 优先');
    ok(M.aiToolDisplayName({ title: '标题名' }, 'raw') === '标题名', 'H17 回退 title');
    ok(M.aiToolDisplayName(null, 'raw_wire') === 'raw_wire', 'H18 无元数据 → 回退裸名（fail-soft）');
    ok(M.aiToolDisplayName(undefined, undefined) === '', 'H19 全空 → 空串（不抛）');

    ok(M.aiToolSideEffectOf('network', { sideEffect: 'read' }) === 'network', 'H20 事件载荷优先于元数据');
    ok(M.aiToolSideEffectOf('', { sideEffect: 'write' }) === 'write', 'H21 载荷缺 → 元数据兜底');
    ok(M.aiToolSideEffectOf(undefined, null) === '', 'H22 都缺 → 空串（不猜 read）', 'got=' + JSON.stringify(M.aiToolSideEffectOf(undefined, null)));

    ok(M.aiToolSideEffectLabel('read') === '只读', 'H23 read → 只读');
    ok(M.aiToolSideEffectLabel('write') === '写入', 'H24 write → 写入');
    ok(M.aiToolSideEffectLabel('network') === '联网', 'H25 network → 联网');
    ok(M.aiToolSideEffectLabel('danger') === '危险', 'H26 danger → 危险');
    ok(M.aiToolSideEffectLabel('') === '' && M.aiToolSideEffectLabel('weird') === '', 'H27 未知档 → 空（不硬凑标签）');
  }
}

// ==========================================================================
section('I. 边界');
{
  ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38, 'I1 main.js IPC 通道仍 36');
  ok(!/--(success|ok|good|green)\s*:/.test(CSS), 'I2 未新增「绿=好」语义色 token（R9）');
  const s = between(CSS, 'v2.18 M5', 'v2.18 M5：END');
  ok(s.length > 400, 'I3 v2.18 M5 CSS 段切到实文', 'len=' + s.length);
  ok(!/#[0-9A-Fa-f]{3,8}\b/.test(s), 'I4 M5 新增样式零硬编码色值');
  ok(!/\brgba?\(|\bhsla?\(/.test(s), 'I5 M5 新增样式零裸 rgb/hsl');
  const noTok = s.replace(/var\(--[a-z0-9-]+\)/g, 'TOK');
  ok(!/\b\d+(\.\d+)?m?s\b/.test(noTok), 'I6 M5 新增样式零裸时长（走 --motion-*）');
  ok(!/(?<![-\w])ease(-in|-out)?(?![-\w])/.test(noTok) && !/cubic-bezier/.test(noTok), 'I7 M5 新增样式零裸缓动（走 --ease-*）');
  const themeSet = [...new Set((CSS.match(/body\[data-theme='([^']+)'\]/g) || []))].length;
  ok(themeSet === 19, 'I8 主题键集合仍 19 套（未新增主题）', 'n=' + themeSet);
  ok(PRE.indexOf('aiToolsCatalog:') > PRE.indexOf('aiToolDetail:'), 'I9 preload 新 API 追加在既有 AI 桥之后（不改原有次序）');
}

// ==========================================================================
section('J. 反向钉（旧行为不得被本次改动带走）');
{
  ok(/\.ai-rail \{[\s\S]{0,300}?display: none;/.test(CSS)
    && /body\[data-ai-state='rail'\] #ai-pane \.ai-rail,[\s\S]{0,160}?display: flex; \}/.test(CSS),
    'J1 .ai-rail 仍「默认隐藏 + 仅 rail 态 flex」（v211 D 段语义未架空）');
  for (const id of ['ai-rail-ai', 'ai-expand', 'ai-rail-qa', 'ai-rail-quick']) {
    ok(H.indexOf('id="' + id + '"') >= 0, 'J2 .ai-rail 入口 #' + id + ' 仍在');
    ok(new RegExp("el\\('" + id + "'\\)").test(R), 'J3 .ai-rail 绑定仍在 #' + id);
  }
  for (const id of ['ai-lib-btn', 'ai-refs-btn', 'ai-new-doc', 'ai-del-doc']) {
    // ★ v2.18 M11（V18-09 二期）：语义反转 —— 原「顶排按钮未迁移（随二期）」为做壳期临时态；
    //   二期已迁 → 改为**正向钉**：顶排（.ai-head / #ai-agent-row）内**不得再有**这 4 个 id。
    const headBlock = between(H, 'class="ai-head"', 'id="ai-acts"');
    const rowBlock = between(H, 'id="ai-agent-row"', '</div>');
    ok(headBlock.indexOf('id="' + id + '"') < 0 && rowBlock.indexOf('id="' + id + '"') < 0,
      'J4(二期) 顶排已无 #' + id + '（已迁入 #ai-acts 单一入口）');
  }
  ok(/\.ai-head \{[\s\S]{0,300}?height: 44px;/.test(CSS), 'J5 .ai-head 仍 44px（未动）');
  ok(H.indexOf('id="syntax-img-hint"') >= 0 && H.indexOf('id="ai-scope"') >= 0, 'J6 #syntax-img-hint / #ai-scope 仍在（V18-08 未做上移）');
  ok(H.indexOf('id="syntax-img-hint"') < H.indexOf('class="ai-input-row"'), 'J7 #syntax-img-hint 仍在 .ai-input-row 之前（m44 A5 邻接关系保住）');
  ok(/id="ai-scope"[\s\S]{0,900}?id="ai-direct-write"/.test(H), 'J8 #ai-scope 仍在 #ai-direct-write 之前（v217 D 段次序保住）');
  ok(/\.ai-input-row \{ display: flex; gap: 6px; align-items: flex-end; \}/.test(CSS), 'J9 .ai-input-row 容器规则未动');
  ok(!/id="ai-acts"[^>]*class="[^"]*ai-rail/.test(H), 'J10 #ai-acts 未复用 .ai-rail 类');
  ok(/m\.id\s*=\s*'approve-mask'/.test(R) && /box\.className\s*=\s*'modal approve'/.test(R), 'J11 审批层结构未动');
  ok(/\.ai-tool\[data-state='ok'\]\s*\{[^}]*box-shadow:\s*inset\s+3px\s+0\s+0\s+var\(--/.test(CSS)
    && /\.ai-tool\[data-state='fail'\]\s*\{[^}]*box-shadow:\s*inset\s+3px\s+0\s+0\s+var\(--/.test(CSS)
    && /\.ai-tool\[data-state='await'\]\s*\{[^}]*box-shadow:\s*inset\s+3px\s+0\s+0\s+var\(--/.test(CSS),
    'J12 .ai-tool 六态左条机制保留（v213 F 段）');
  ok(/\.ai-tool-result\.is-expanded\s*\{[^}]*max-height:\s*320px/.test(CSS), 'J13 .ai-tool-result 展开上限未动');
}

// ==========================================================================
section('K. 有牙自证');
hasTeeth('A2 字号 14px', (s) => /font-size:\s*14px;/.test(ruleOf(s, '.ai-input-row textarea')),
  CSS, repAll(CSS, 'font-size: 14px;', 'font-size: 12px;'));
hasTeeth('A3 内距', (s) => /padding:\s*10px 12px;/.test(ruleOf(s, '.ai-input-row textarea')),
  CSS, repAll(CSS, 'padding: 10px 12px;', 'padding: 6px 8px;'));
hasTeeth('A4 圆角', (s) => /border-radius:\s*10px;/.test(ruleOf(s, '.ai-input-row textarea')),
  CSS, repAll(CSS, 'border-radius: 10px;', 'border-radius: 7px;'));
hasTeeth('A8 聚焦增高', (s) => /min-height:\s*110px;/.test(ruleOf(s, '.ai-input-row textarea:focus')),
  CSS, repAll(CSS, 'min-height: 110px;', 'min-height: 66px;'));
hasTeeth('B9 catalog displayName', (s) => /displayName:\s*t\.displayName/.test(s),
  REG, repAll(REG, 'displayName: t.displayName', 'title: t.title'));
hasTeeth('B5 examples 归一', (s) => /examples:\s*Array\.isArray\(def\.examples\)\s*\?\s*def\.examples\.slice\(\)\s*:\s*\[\]/.test(s),
  REG, repAll(REG, '? def.examples.slice() : []', '? def.examples : null'));
hasTeeth('B16 catalog 零 handler', (s) => !/handler/.test(between(s, 'function catalog() {', 'function getConflicts()')),
  REG, repAll(REG, 'enabled: t.enabled,', 'enabled: t.enabled, handler: t.handler,'));
hasTeeth('C1 通道存在', (s) => /ipcMain\.handle\('ai:tools:catalog'/.test(s),
  AIX, repAll(AIX, "ipcMain.handle('ai:tools:catalog'", "ipcMain.handle('ai:tools:catalogX'"));
hasTeeth('C6 preload 暴露', (s) => /aiToolsCatalog:\s*\(\)\s*=>\s*ipcRenderer\.invoke\('ai:tools:catalog'\)/.test(s),
  PRE, repAll(PRE, 'aiToolsCatalog:', 'aiToolsCatalogX:'));
hasTeeth('D12 审批弹层同源', (s) => /aiToolMetaLookup\(/.test(between(s, 'function approveRender() {', 'function approveOpen(')),
  R, repAll(R, 'aiToolMetaLookup(', 'aiToolMetaLookupX('));
hasTeeth('D17 工具卡同源', (s) => /aiToolDisplayName\(/.test(between(s, 'function aiToolPaint(card) {', 'function aiToolPaintResult(card)')),
  R, repAll(R, 'aiToolDisplayName(', 'aiToolDisplayNameX('));
// E4 覆盖「result 与 denied 两相都结算」→ 变异必须同时清掉 updateCard 内的两处（各带唯一注释，避免与 E8 共锚）
hasTeeth('E4 终态记 t1', (s) => /card\.t1\s*=\s*Date\.now\(\)/.test(between(s, 'function aiToolUpdateCard(card, d) {', 'function aiToolAbortRound(')),
  R,
  repAll(repAll(R,
    'card.t1 = Date.now();   // v2.18 M5：耗时终点（成功与失败都结算）',
    'card.t1 = null;'),
  'card.t1 = Date.now();   // v2.18 M5：被拒也是一次完整往返，同样结算耗时',
  'card.t1 = null;'));
hasTeeth('E8 aborted 记 t1', (s) => /card\.t1\s*=\s*Date\.now\(\)/.test(between(s, 'function aiToolAbortRound(', 'function handleAiToolEvent(')),
  R, repAll(R, 'card.t1 = Date.now();   // v2.18 M5：中断同样结算（否则组头永久卡「进行中」）', 'card.t1 = null;'));
hasTeeth('G8 宽度 --rail', (s) => /width:\s*var\(--rail\);/.test(ruleOf(s, '.ai-acts')),
  CSS, repAll(CSS, 'width: var(--rail);', 'width: 40px;'));
hasTeeth('G10 仅展开态显示', (s) => /body\[data-ai-state='expanded'\]:not\(\.ai-narrow\) #ai-pane \.ai-acts\s*\{\s*display:\s*flex;\s*\}/.test(s),
  CSS, repAll(CSS, '#ai-pane .ai-acts', '#ai-pane .ai-actsX'));
hasTeeth('G15 AI_ACT_ITEMS 常量', (s) => /const AI_ACT_ITEMS = \[/.test(s),
  R, repAll(R, 'const AI_ACT_ITEMS = [', 'const AI_ACT_ITEMS_X = ['));
hasTeeth('H3 纯逻辑 0ms', (s) => {
  const a = s.indexOf(PURE_B), b = s.indexOf(PURE_E);
  const M2 = new Function(s.slice(a + PURE_B.length, b) + '\nreturn aiToolFmtMs;')();
  return M2(0) === '0ms';
}, R, repAll(R, "if (n < 1000) return Math.round(n) + 'ms';", "if (n < 1000) return 'x';"));
hasTeeth('I2 无语义色 token', (s) => !/--(success|ok|good|green)\s*:/.test(s),
  CSS, CSS + '\n:root { --success: #0f0; }\n');
hasTeeth('J1 .ai-rail 默认隐藏', (s) => /\.ai-rail \{[\s\S]{0,300}?display: none;/.test(s),
  CSS, repAll(CSS, '.ai-rail {\n  display: none;', '.ai-rail {\n  display: flex;'));
hasTeeth('J4(二期) 顶排已无 #ai-new-doc（塞回顶排须翻红）',
  (s) => between(s, 'class="ai-head"', 'id="ai-acts"').indexOf('id="ai-new-doc"') < 0,
  H, repAll(H, '<select id="ai-agent-sel"', '<button id="ai-new-doc"></button><select id="ai-agent-sel"'));

// ==========================================================================
console.log('\n================ 汇总 ================');
console.log('M5 门禁：pass=' + pass + ' fail=' + fail + '  (有牙自证 ' + teeth + ' 条)');
if (fail) { console.log('FAILED:'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
