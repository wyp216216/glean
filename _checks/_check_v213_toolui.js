// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v213_toolui.js —— v2.13 M2.3b 渲染层「工具调用卡片 + 审批弹层」专项门禁
 *
 * 覆盖（docs/v2.13/v2.13 UI 规范要点.md 块 B / 块 C；配套裁定 docs/v2.13/v2.13 需求梳理与方案.md §8.2 #9/#10、§8.3 K2/K3/K4/K6）：
 *   A 事件接线：aiToolHandler 模块级单变量 / onAiTool 注册 / 两条 ai:chat 流程（runAi + runAiNewDoc）
 *     / finally 收尾 / 零新增 IPC 通道 / openModal·closeModal 零改动
 *   B 五态派生：由 (phase, ok) 唯一真源（§B2），标签 + 图标逐字（三通道之「文 + 形」）
 *   C 截断：默认 6 行（§B4 / 裁定 #9）/ 600 字触发 / 超大 1000 行·64KB → 200 行 / **参数永不截断**
 *   D 风险级：4 级 + 未知兜底 danger（§C3）/ network 显式「会联网」不并入 write / 影响数真实
 *     / danger 只给 deny+once（§C2 K4）/ 超时 120s（§C4 K6）
 *   E wire 解析 + 脱敏：命名规则（registry §4.2）/ 敏感键族 / 尾 4 位掩码 / 高危键
 *   F CSS 静态：.ai-tool / .ai-tool-group / .modal.approve / 六态左条 / 截断渐隐 / 减动效 / **零硬编码色值**
 *   G 审批层静态：独立层 id / alertdialog aria / 遮罩不关 / Esc=拒绝 / 默认焦点 / always 二次确认
 *     / danger 两档 / 超时不回发 / 焦点归还 / 背景 inert / 全局 Esc 兜底
 *
 * 纪律（沿用 _check_v212.js DEV-NOTES）：
 *   · 纯 Node 可跑，不启 GUI；纯逻辑经标记抽取 + new Function 做**真行为**测试
 *   · 每条否定断言配「有牙」自证（原样 PASS / 变异 FAIL）
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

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
const countOf = (hay, needle) => hay.split(needle).length - 1;

const R = readSrc('renderer.js');
const SS = readSrc('styles.css');
const PRE = readSrc('preload.js');
const MAIN = readSrc('main.js');

// ---------- 纯逻辑抽取（标记区内不得引用外部变量） ----------
const PURE_BEGIN = '/* v2.13_M2.3b_PURE_BEGIN */';
const PURE_END = '/* v2.13_M2.3b_PURE_END */';
const PURE_NAMES = [
  'aiToolState', 'AI_TOOL_STATE_META', 'aiToolForcedExpand',
  'aiToolWireParts',
  'AI_TOOL_RESULT_LINES', 'AI_TOOL_RESULT_MAXCHARS', 'AI_TOOL_HUGE_LINES', 'AI_TOOL_HUGE_CHARS', 'AI_TOOL_HUGE_SHOW',
  'aiToolLineCount', 'aiToolNeedsTruncate', 'aiToolIsHuge', 'aiToolTruncatedText',
  'aiToolFmtValue',
  'AI_TOOL_SENSITIVE_KEY_RE', 'aiToolIsSensitiveKey', 'AI_TOOL_HOT_KEY_RE', 'aiToolIsHotKey', 'aiToolMaskValue',
  'aiToolImpactFiles', 'aiToolImpactText', 'aiToolDomainOf',
  'AI_TOOL_RISK_LEVELS', 'aiToolRiskLevel', 'aiToolRiskMeta',
  // v3.4 旧账：impact 行按工具覆盖（表 + 查询 + 两个纯帮手）
  'TOOL_IMPACT_OVERRIDE', 'aiToolImpactOverride', 'aiToolLibPath', 'aiToolMatchText',
  'AI_APPROVAL_TIMEOUT_MS', 'aiToolCountdownText',
  'AI_TOOL_DECISIONS', 'aiToolDecisionsFor',
];
let PURE = null;
(() => {
  const a = R.indexOf(PURE_BEGIN);
  const b = R.indexOf(PURE_END);
  if (a < 0 || b <= a) return;
  const src = R.slice(a + PURE_BEGIN.length, b);
  try {
    PURE = new Function(src + '\nreturn {' + PURE_NAMES.join(', ') + '};')();
  } catch (e) {
    console.log('  ! 纯逻辑区抽取失败：' + e.message);
  }
})();

// ---------- 区间助手 ----------
function sliceBetween(src, startMark, endMark) {
  const a = src.indexOf(startMark);
  if (a < 0) return '';
  const b = src.indexOf(endMark, a + startMark.length);
  return (b < 0) ? src.slice(a) : src.slice(a, b);
}
const openModalBody = sliceBetween(R, 'function openModal({', 'let modalOnOk = null;');
const closeModalBody = sliceBetween(R, 'function closeModal(result) {', "el('modal-ok').addEventListener");
const approveLayerBody = sliceBetween(R, 'function approveLayer() {', 'function approveKeydown(e)');
const approveTimerBody = sliceBetween(R, 'function approveTimerStart() {', 'function approveOpen(card, d)');
const approveRenderBody = sliceBetween(R, 'function approveRender() {', 'function approveFocus(decision)');
const runAiBody = sliceBetween(R, 'async function runAi(kind, cmd) {', 'function aiField(label, inputEl, hint)');
const runAiNewDocBody = sliceBetween(R, 'async function runAiNewDoc() {', 'async function runAiDeleteDoc() {');
const globalKeyBody = sliceBetween(R, 'document.addEventListener(\'keydown\'', 'if (e.key === \'Escape\') {\n    // 优先级');
// CSS 新增段（M2.3b 之后）
// ★ 段尾显式收口：不能「切到文件尾」——「切到文件尾 + 零硬编码色」会让后来追加的
//   任何样式段把这条判红（与 AI 工具卡无关的改动也红）。收到下一个段头注释为止。
const SS_NEW_START = SS.indexOf('v2.13 M2.3b · AI 工具调用卡片');
const SS_NEW_STOP = SS_NEW_START < 0 ? -1 : SS.indexOf('\n/* =====', SS_NEW_START);
const SS_NEW = SS_NEW_START < 0 ? '' : SS.slice(SS_NEW_START, SS_NEW_STOP > SS_NEW_START ? SS_NEW_STOP : undefined);

// ============================================================================
section('A 事件接线（renderer.js）');
ok(PURE, '纯逻辑区可抽取并求值（标记区自洽）');
ok(/let\s+aiToolHandler\s*=\s*null;/.test(R), 'A1 aiToolHandler 为模块级单变量（照 aiStreamHandler 范式）');
ok(R.indexOf('window.api.onAiTool((d) => { if (aiToolHandler) aiToolHandler(d); })') >= 0,
  'A2 ai:tool 常驻转发到 aiToolHandler（单一出口）');
hasTeeth('A2 有牙：漏掉 aiToolHandler 转发即挂',
  (s) => s.indexOf('if (aiToolHandler) aiToolHandler(d)') >= 0,
  R, R.replace('if (aiToolHandler) aiToolHandler(d)', 'if (1) 1'));
// v2.18 M6 基线：第 3 处复位来自**页面发起的工具执行**（云端目录 → 同步）。
//   它不经 chat 轮，但同样需要初始化本轮索引 —— 否则 ai:tool 的 await 事件会被
//   handleAiToolEvent 的「索引未就绪」判据丢弃，审批卡根本不弹（M6 真机探针实测踩到）。
//   口径变化 → **收紧计数**（2 → 3），不删断言；配 A6b 钉住第三处的归属。
// v3.0 批 8c 基线：第 4 处复位来自**会议纪要「抽取行动项」入口**（runMeetingExtract）。
//   它同样是「页面直接发起一轮带工具的请求」，必须初始化本轮索引，否则审批卡不弹（同 M6 那条的机理）。
//   口径变化 → **收紧计数**（3 → 4），不删断言；配 A6d 钉住第四处的归属。
ok(countOf(R, 'aiToolResetRound();') === 4, 'A3 四条入口都复位本轮索引（runAi + runAiNewDoc + runPageTool + runMeetingExtract）',
  'count=' + countOf(R, 'aiToolResetRound();'));
ok(countOf(R, 'aiToolHandler = (d) => { if (!d || d.reqId !== aiBusyReqId) return; handleAiToolEvent(d); };') === 3,
  'A4 三条流程都在请求存活期赋值 aiToolHandler（reqId 二次过滤）；批 8c 起 +1 = runMeetingExtract');
ok(countOf(R, 'aiToolEndRound();') === 3, 'A5 三条流程 finally 都收尾（清 handler/锚点 + 关在途审批层）；批 8c 起 +1 = runMeetingExtract',
  'count=' + countOf(R, 'aiToolEndRound();'));
ok(runAiBody.indexOf('aiToolResetRound();') >= 0 && runAiNewDocBody.indexOf('aiToolResetRound();') >= 0,
  'A6 runAi / runAiNewDoc 函数体内均含复位调用（不在别处误加）');
{
  // A6b（v2.18 M6 追加 / **M7 修订**）：第三处复位必须落在**页面发起路径**的标记区内 ——
  //   保住 A6「不误加」的本意。
  //   ★ M7 迁移说明：M7 把「临时接管 aiToolHandler + 初始化本轮索引」的逻辑抽成通用函数
  //     runPageTool()（同步与「启用」共用 —— 避免每新增一个页面动作就复制一份接管代码），
  //     该函数落在 `v2.18_M7_CLOUD` 标记区内 → 断言按「**随实现搬家**」改到该区，
  //     **不删断言、不放松判据**（仍是「恰有 1 处」）。
  const cb = R.indexOf('/* v2.18_M7_CLOUD_BEGIN */');
  const ce = R.indexOf('/* v2.18_M7_CLOUD_END */');
  const seg = (cb >= 0 && ce > cb) ? R.slice(cb, ce) : '';
  ok(seg.length > 0 && countOf(seg, 'aiToolResetRound();') === 1,
    'A6b ★ 第三处复位落在 M7 页面发起路径标记区内（runPageTool 通用入口），未散落他处',
    'count=' + countOf(seg, 'aiToolResetRound();'));
  // A6c（v2.18 M7 追加）：通用入口**唯一** —— 页面动作不得各自再写一份接管逻辑。
  ok(countOf(R, 'const tookOver = (prevHandler === null);') === 1,
    'A6c ★「临时接管」全页只此一处（runPageTool），页面动作共用同一入口',
    'count=' + countOf(R, 'const tookOver = (prevHandler === null);'));
  // A6d（批 8c 追加）：第四处复位/赋值必须落在会议行动项入口的标记区内 —— 保住 A6「不误加」的本意。
  const mb = R.indexOf('/* V3_MEETING_UI_BEGIN */');
  const me = R.indexOf('/* V3_MEETING_UI_END */');
  const mseg = (mb >= 0 && me > mb) ? R.slice(mb, me) : '';
  ok(mseg.length > 0 && countOf(mseg, 'aiToolResetRound();') === 1
    && countOf(mseg, 'aiToolEndRound();') === 1,
    'A6d ★ 第四处复位/收尾落在 V3_MEETING_UI 标记区内（runMeetingExtract），未散落他处',
    'reset=' + countOf(mseg, 'aiToolResetRound();') + ' end=' + countOf(mseg, 'aiToolEndRound();'));
}
ok(/window\.api\.aiToolApprove\(\{\s*id:\s*id,\s*decision:\s*decision\s*\}\)/.test(R),
  'A7 决议回填走既有 window.api.aiToolApprove（契约 {id, decision}）');
ok(R.indexOf('window.api.aiToolDetail(st.id)') >= 0, 'A8 审批卡原文按需走 window.api.aiToolDetail');
ok(PRE.indexOf("aiToolApprove: (payload) => ipcRenderer.invoke('ai:tool:approve', payload)") >= 0
  && PRE.indexOf("aiToolDetail: (id) => ipcRenderer.invoke('ai:tool:detail', id)") >= 0
  && PRE.indexOf("onAiTool: (cb) => ipcRenderer.on('ai:tool', (_e, d) => cb(d))") >= 0,
  'A9 preload 三桥接（onAiTool / aiToolApprove / aiToolDetail）齐备（M2.3b 未改 preload）');
ok(countOf(MAIN, 'ipcMain.handle(') === 38, 'A10 main.js 的 ipcMain.handle 仍为 36（零新增通道 / 硬门）',
  'count=' + countOf(MAIN, 'ipcMain.handle('));
const R_CODE_LINES = R.split('\n').filter((ln) => {
  const t = ln.trim();
  return !(t.indexOf('//') === 0 || t.indexOf('*') === 0 || t.indexOf('/*') === 0);
});
ok(!R_CODE_LINES.some((ln) => ln.indexOf('ipcRenderer') >= 0),
  'A11 renderer.js 代码行零 ipcRenderer（仅注释里出现字样）');
ok(!R_CODE_LINES.some((ln) => ln.indexOf('require(') >= 0),
  'A12 renderer.js 代码行零 require（渲染层无 Node 能力）');
ok(openModalBody.length > 200 && openModalBody.indexOf('approve') < 0,
  'A13 openModal 函数体未被触碰（零 approve 引用）');
ok(closeModalBody.length > 100 && closeModalBody.indexOf('approve') < 0,
  'A14 closeModal 函数体未被触碰（零 approve 引用）');
ok(closeModalBody.indexOf("el('modal-body').innerHTML = '';") >= 0,
  'A15 closeModal 的 detach 语义原样保留（#approve-mask 必须独立层，正是为绕开它）');
hasTeeth('A15 有牙：把 approve 塞进 closeModal 即挂',
  (s) => sliceBetween(s, 'function closeModal(result) {', "el('modal-ok').addEventListener").indexOf('approve') < 0,
  R, R.replace("function closeModal(result) {", "function closeModal(result) {\n  approveClose();"));

// ============================================================================
section('B 五态派生（(phase, ok) 唯一真源 · §B2 / K2）');
if (PURE) {
  ok(PURE.aiToolState('call') === 'call', 'B1 phase=call → 调用中');
  ok(PURE.aiToolState('await') === 'await', 'B2 phase=await → 等待审批');
  ok(PURE.aiToolState('result', true) === 'ok', 'B3 phase=result & ok=true → 成功');
  ok(PURE.aiToolState('result', false) === 'fail', 'B4 phase=result & ok=false → 失败');
  ok(PURE.aiToolState('denied') === 'denied', 'B5 phase=denied → 归失败族但单列（未被静默并入 fail）');
  ok(PURE.aiToolState('aborted') === 'aborted', 'B6 phase=aborted → 被中断');
  ok(PURE.aiToolState('result') === 'fail' && PURE.aiToolState('whatever') === 'fail',
    'B7 未知 / 缺 ok 兜底为失败（保守，不谎报成功）');
  const META = PURE.AI_TOOL_STATE_META;
  ok(META.call && META.call.label === '调用中…' && META.call.icon === '⟳', 'B8 调用中：调用中… / ⟳（逐字）');
  ok(META.await && META.await.label === '等待审批' && META.await.icon === '⏸', 'B9 等待审批：等待审批 / ⏸');
  ok(META.ok && META.ok.label === '已完成' && META.ok.icon === '✓', 'B10 成功：已完成 / ✓');
  ok(META.fail && META.fail.label === '失败' && META.fail.icon === '✕', 'B11 失败：失败 / ✕');
  ok(META.denied && META.denied.label === '已被你拒绝' && META.denied.icon === '🚫', 'B12 被拒绝：已被你拒绝 / 🚫（与普通失败 ✕ 区分）');
  ok(META.aborted && META.aborted.label === '已中断' && META.aborted.icon === '⊘', 'B13 被中断：已中断 / ⊘（非 --danger，用户主动停止不算错）');
  ok(Object.keys(META).length === 6, 'B14 显示态恰 6 个（五态 + denied 子行），不另立枚举');
  ok(PURE.aiToolForcedExpand('fail') === true && PURE.aiToolForcedExpand('denied') === true
    && PURE.aiToolForcedExpand('await') === true, 'B15 失败 / 被拒绝 / 等待审批 → 强制展开（§B3）');
  ok(PURE.aiToolForcedExpand('call') === false && PURE.aiToolForcedExpand('ok') === false
    && PURE.aiToolForcedExpand('aborted') === false, 'B16 其它态可自选折叠（不因一张失败而收起其余）');
}

// ============================================================================
section('C 结果截断 + 参数永不截断（§B4 / 裁定 #9）');
if (PURE) {
  ok(PURE.AI_TOOL_RESULT_LINES === 6, 'C1 默认可见行数 = 6（裁定 #9）');
  ok(PURE.aiToolNeedsTruncate('a\nb\nc\nd\ne\nf') === false, 'C2 恰 6 行不触发截断');
  ok(PURE.aiToolNeedsTruncate('a\nb\nc\nd\ne\nf\ng') === true, 'C3 7 行触发截断');
  ok(PURE.aiToolNeedsTruncate('x'.repeat(600)) === false && PURE.aiToolNeedsTruncate('x'.repeat(601)) === true,
    'C4 字符阈值 600（>600 触发）');
  ok(PURE.aiToolTruncatedText('L1\nL2\nL3\nL4\nL5\nL6\nL7').split('\n').length === 6,
    'C5 截断保留前 6 行');
  ok(PURE.AI_TOOL_HUGE_LINES === 1000 && PURE.AI_TOOL_HUGE_CHARS === 65536 && PURE.AI_TOOL_HUGE_SHOW === 200,
    'C6 超大判据 = 1000 行 / 64KB；超大只渲染前 200 行');
  ok(PURE.aiToolIsHuge(Array.from({ length: 1001 }, (_, i) => 'L' + i).join('\n')) === true,
    'C7 1001 行 → 超大（走「在新窗口查看完整结果」）');
  ok(PURE.aiToolTruncatedText(Array.from({ length: 1001 }, (_, i) => 'L' + i).join('\n')).split('\n').length === 200,
    'C8 超大结果只截 200 行（不在消息流塞超大 DOM）');
  ok(PURE.aiToolIsHuge(Array.from({ length: 500 }, (_, i) => 'L' + i).join('\n')) === false,
    'C9 500 行不算超大（仍走 6 行 + 展开）');
} else { ok(false, 'C 段：纯逻辑区不可用'); }
// 参数永不截断：截断只被结果渲染路径调用
ok(countOf(R, 'aiToolNeedsTruncate(') === 2,
  'C10 aiToolNeedsTruncate 仅「定义 + 结果渲染」两处调用（参数区零截断，铁律 7）',
  'count=' + countOf(R, 'aiToolNeedsTruncate('));
ok(countOf(R, 'aiToolTruncatedText(') === 2, 'C11 aiToolTruncatedText 同为「定义 + 结果渲染」两处');
ok(sliceBetween(R, 'r.pBox.innerHTML = \'\';', 'aiToolPaintResult(card);').indexOf('Truncate') < 0,
  'C12 参数区渲染路径不含截断调用（静态锚）');
hasTeeth('C10 有牙：参数区多插一次截断即挂',
  (s) => s.split('aiToolNeedsTruncate(').length - 1 === 2,
  R, R.replace('vs.textContent = aiToolFmtValue(card.args[k]);',
    'vs.textContent = aiToolNeedsTruncate(card.args[k]) ? \'\' : aiToolFmtValue(card.args[k]);'));

// ============================================================================
section('D 风险级 / 影响数 / 超时（§C2 §C3 §C4 · K3 K4 K6）');
if (PURE) {
  ok(PURE.AI_TOOL_RISK_LEVELS.join(',') === 'read,write,network,danger', 'D1 风险级闭集 = read/write/network/danger');
  const rRead = PURE.aiToolRiskMeta('read', { path: 'a.md' });
  ok(rRead.level === 'read' && rRead.tone === 'read' && rRead.icon === '👁'
    && rRead.badge === '只读操作 · 不会修改任何文件' && rRead.impact === '',
    'D2 read：徽标逐字 + 无「影响」行');
  const rWrite = PURE.aiToolRiskMeta('write', { path: 'a.md' });
  ok(rWrite.level === 'write' && rWrite.badge === '写入操作 · 将修改 1 个文件' && rWrite.impact === '将修改 1 个文件',
    'D3 write：N 取自参数实算（单 path → 1）+ 「影响」必给');
  const rWrite2 = PURE.aiToolRiskMeta('write', { paths: ['a.md', 'b.md'] });
  ok(rWrite2.badge === '写入操作 · 将修改 2 个文件', 'D4 write：paths[] → 数组长度（不写死）');
  // v2.18 M7：write 档首次出现「不碰文件」的工具（cloud.enable_entry 只写本地设置）。
  //   旧实现一律套「将修改 未知数量 个文件」→ 谎报（与 v2.17 network 谎报同族）。
  const rWrite0 = PURE.aiToolRiskMeta('write', { kind: 'skill', id: 'demo' });
  ok(rWrite0.level === 'write' && rWrite0.badge === '写入操作 · 会写入本地数据（范围见下方参数）',
    'D3b ★ write + 参数里无文件影响数 → 不谎报「将修改 N 个文件」', rWrite0.badge);
  ok(rWrite0.impact === '会写入本地数据（范围见下方参数）', 'D3c 「影响」行同口径（不残留「个文件」）', rWrite0.impact);
  ok(PURE.aiToolRiskMeta('write', { paths: [] }).badge === '写入操作 · 会写入本地数据（范围见下方参数）',
    'D3d 空数组（真实 0 个文件）也走如实口径，不写「0 个文件」');
  hasTeeth('D3b 有牙：把「不谎报」分支改回旧文案即挂',
    (s) => s.indexOf('写入操作 · 会写入本地数据（范围见下方参数）') >= 0,
    R, R.replace("badge: '写入操作 · 会写入本地数据（范围见下方参数）'",
      "badge: '写入操作 · 将修改 ' + nTxt + ' 个文件'"));
  const rNet = PURE.aiToolRiskMeta('network', { path: 'a.md', url: 'https://api.example.com/v1/x' });
  ok(rNet.level === 'network', 'D5 network 独立档（不静默并入 write）');
  ok(rNet.badge.indexOf('会联网') >= 0 && rNet.badge.indexOf('api.example.com') >= 0,
    'D6 network 徽标逐字含「会联网」+ 外发域名全文', rNet.badge);
  ok(rNet.icon.indexOf('🌐') >= 0, 'D7 network 双图标 ⚠🌐（形通道第三通道）');
  const rDanger = PURE.aiToolRiskMeta('danger', { cmd: 'rm -rf /' });
  ok(rDanger.level === 'danger' && rDanger.badge === '危险操作 · 可能删除文件或执行系统命令',
    'D8 danger：徽标逐字');
  ok(PURE.aiToolRiskLevel(undefined) === 'danger' && PURE.aiToolRiskLevel(null) === 'danger'
    && PURE.aiToolRiskLevel('weird') === 'danger' && PURE.aiToolRiskMeta(undefined, {}).level === 'danger',
    'D9 未知 / 缺级兜底 danger（最严，§C3 复审必挂项）');
  ok(PURE.aiToolRiskLevel('read') === 'read', 'D10 合法级原样透传（兜底不误伤）');
  ok(PURE.aiToolImpactText({}) === '未知数量' && PURE.aiToolImpactText(null) === '未知数量',
    'D11 影响数取不到 → 「未知数量」，不编 0 / 1（承 v2.12 §D5）');
  ok(PURE.aiToolImpactFiles({ file: 'x.md' }) === 1 && PURE.aiToolImpactFiles({ paths: [] }) === 0,
    'D12 单 file → 1；空数组 → 0（真实值）');
  ok(PURE.AI_APPROVAL_TIMEOUT_MS === 120000, 'D13 超时 = 120000ms（K6，与后端同值）');
  ok(PURE.aiToolCountdownText(120) === '将在 120s 后自动拒绝 ⏱', 'D14 倒计时文案逐字');
  ok(PURE.AI_TOOL_DECISIONS.join(',') === 'once,session,always,deny', 'D15 decision 四值闭集（K4）');
  ok(PURE.aiToolDecisionsFor('danger').join(',') === 'deny,once', 'D16 danger 只给 deny + once（禁 session / always）');
  ok(PURE.aiToolDecisionsFor('write').join(',') === 'deny,session,always,once', 'D17 普通级四档齐备');
  ok(PURE.aiToolDecisionsFor(undefined).join(',') === 'deny,once', 'D18 未知级按 danger 走两档（兜底一致）');
} else { ok(false, 'D 段：纯逻辑区不可用'); }

// ============================================================================
section('E wire 解析 + 脱敏（registry §4.2 / §7.7 / §C5）');
if (PURE) {
  const mcp = PURE.aiToolWireParts('mcp__filesystem__read_note');
  ok(mcp.source === 'mcp' && mcp.server === 'filesystem' && mcp.name === 'read_note'
    && mcp.sourceText === 'MCP · filesystem', 'E1 MCP wire → {MCP · server} + 裸工具名');
  const bi = PURE.aiToolWireParts('glean__append_diary');
  ok(bi.source === 'builtin' && bi.name === 'append_diary' && bi.sourceText === '本地 · append_diary',
    'E2 内建 wire → {本地 · tool}');
  ok(PURE.aiToolWireParts('').sourceText === '' , 'E3 空 wire → 来源行留空（外层隐藏，不留空行）');
  ok(PURE.aiToolIsSensitiveKey('api_key') === true && PURE.aiToolIsSensitiveKey('token') === true
    && PURE.aiToolIsSensitiveKey('password') === true, 'E4 敏感键族识别');
  ok(PURE.aiToolIsSensitiveKey('path') === false && PURE.aiToolIsSensitiveKey('content') === false,
    'E5 普通键不被误判为敏感');
  ok(PURE.aiToolMaskValue('sk-1234567890abcd') === '••••abcd'
    && PURE.aiToolMaskValue('abcd') === '••••', 'E6 掩码只留尾 4 位（短值全掩，承 v2.10 口径）');
  ok(PURE.aiToolIsHotKey('path') === true && PURE.aiToolIsHotKey('command') === true
    && PURE.aiToolIsHotKey('url') === true && PURE.aiToolIsHotKey('target') === true,
    'E7 高危键（path/cmd/url/target…）命中 → 全展示不截断（§C5 铁律 7）');
  ok(PURE.aiToolIsHotKey('content') === false && PURE.aiToolIsHotKey('title') === false,
    'E8 非高危键不受全展示待遇');
  ok(PURE.aiToolFmtValue({ a: 1 }) === '{\n  "a": 1\n}' && PURE.aiToolFmtValue('x') === 'x'
    && PURE.aiToolFmtValue(null) === 'null', 'E9 值格式化：对象缩进 / 标量原样');
} else { ok(false, 'E 段：纯逻辑区不可用'); }

// ============================================================================
section('F CSS 静态（styles.css · 零硬编码色值）');
ok(/\.ai-tool\s*\{/.test(SS), 'F1 .ai-tool 卡片类存在');
ok(/\.ai-tool-group\s*\{/.test(SS), 'F2 .ai-tool-group 组容器类存在');
ok(/\.modal\.approve\s*\{[^}]*width:\s*480px/.test(SS), 'F3 .modal.approve 宽度 480px（§C1）');
['call', 'await', 'ok', 'fail', 'denied', 'aborted'].forEach((st, i) => {
  const re = new RegExp('\\.ai-tool\\[data-state=[\'"]' + st + '[\'"]\\]\\s*\\{[^}]*box-shadow:\\s*inset\\s+3px\\s+0\\s+0\\s+var\\(--');
  ok(re.test(SS), 'F4.' + (i + 1) + ' [data-state=' + st + '] 左条 box-shadow: inset 3px 0 0 var(--…)');
});
ok(/linear-gradient\(to bottom,\s*transparent,\s*var\(--panel\)\)/.test(SS),
  'F5 结果截断渐隐走 --panel 派生（零字面量）');
ok(/\.ai-tool-result\.is-expanded\s*\{[^}]*max-height:\s*320px[^}]*overflow-y:\s*auto/.test(SS),
  'F6 展开态 max-height 320px + 内滚（§B4）');
ok(/body\[data-reduced-motion\]\s+\.ai-tool\[data-state=[\'"]call[\'"]\]/.test(SS),
  'F7 减动效：调用中旋转图标短路（body[data-reduced-motion]）');
const COLOR_RE = /(?:#(?:[0-9a-fA-F]{3}){1,2}\b)|(?:rgba?\s*\()|(?:hsla?\s*\()|(?:^|[^-\w])(red|green|blue|yellow|orange|purple|pink|brown|cyan|magenta|black|gray|grey)\b/m;
ok(SS_NEW.length > 2000, 'F8 M2.3b 新增 CSS 段已定位', 'len=' + SS_NEW.length);
ok(!COLOR_RE.test(SS_NEW.replace(/white-space/g, 'WS')), 'F9 新增段零硬编码色值（全走令牌）');
hasTeeth('F9 有牙：插入 #fff 即挂',
  (s) => !COLOR_RE.test(s.replace(/white-space/g, 'WS')),
  SS_NEW, SS_NEW + '\n.x{color:#fff;}');

// ============================================================================
section('G 审批层静态（块 C）');
ok(/m\.id\s*=\s*'approve-mask'/.test(approveLayerBody), 'G1 独立层 id = approve-mask（新建层，非复用 modal-mask）');
ok(/box\.className\s*=\s*'modal approve'/.test(approveLayerBody), 'G2 内层类 = modal approve');
ok(/risk\.id = 'approve-risk'/.test(approveRenderBody) && /argsBox\.id = 'approve-args'/.test(approveRenderBody)
  && /count\.id = 'approve-count'/.test(approveRenderBody) && /title\.id = 'approve-title'/.test(approveRenderBody),
  'G2b 审批层关键节点均挂 id（risk/args/count/title —— aria 引用与探针经 el() 可达）');
ok(/\('approve-mask'\)/.test(R) && /box\.id\s*=\s*'approve-box'/.test(approveLayerBody),
  'G3 复用既有 #modal-mask 前先探测同名节点（幂等，防与静态骨架重复 id）');
ok(approveLayerBody.indexOf("setAttribute('role', 'alertdialog')") >= 0
  && approveLayerBody.indexOf("setAttribute('aria-modal', 'true')") >= 0,
  'G4 aria：role=alertdialog + aria-modal（§C1）');
ok(approveLayerBody.indexOf("setAttribute('aria-labelledby', 'approve-title')") >= 0
  && approveLayerBody.indexOf("setAttribute('aria-describedby', 'approve-risk approve-desc')") >= 0,
  'G5 aria-labelledby（标题）+ aria-describedby（风险徽标 + 工具名，不含参数区）');
ok(approveLayerBody.indexOf("m.addEventListener('keydown', approveKeydown)") >= 0
  && approveLayerBody.indexOf("addEventListener('click'") < 0,
  'G6 遮罩**不绑** click（§C1：审批必须显式选择，不得点外部即放行 / 即关闭）');
hasTeeth('G6 有牙：给遮罩加 click 关闭即挂',
  (s) => s.indexOf("addEventListener('click'") < 0,
  approveLayerBody, approveLayerBody + "\nm.addEventListener('click', () => approveClose());");
const kdBody = sliceBetween(R, 'function approveKeydown(e) {', 'function approveMetaRow(');
ok(/e\.key === 'Escape'[\s\S]{0,120}approveAct\('deny'\)/.test(kdBody),
  'G7 Esc = 拒绝（安全默认，非「关闭即放行」）');
ok(/e\.key === 'Tab'/.test(kdBody) && /f\.indexOf\(cur\)/.test(kdBody)
  && /f\[next\]\.focus\(\)/.test(kdBody) && /f\.length - 1/.test(kdBody),
  'G8 Tab 焦点陷阱（恒定接管：自行算下一位，首尾环绕，不逃逸到背景）');
ok(/e\.stopPropagation\(\);/.test(kdBody), 'G9 本层独占键盘（stopPropagation 阻断全局快捷键穿透）');
ok(globalKeyBody.indexOf('approveState') >= 0 && /approveAct\('deny'\)/.test(globalKeyBody),
  'G10 全局 keydown 兜底：审批态下 Esc 仍 = 拒绝（焦点意外逃离时也成立）');
ok(/approveFocus\('deny'\);/.test(sliceBetween(R, 'function approveOpen(card, d) {', 'function approveClose() {')),
  'G11 打开时默认焦点 = [拒绝]（§C2 / 铁律 8）');
ok(/if \(!st\.danger\)[\s\S]{0,220}session['\"]?,[\s\S]{0,220}always/.test(approveRenderBody),
  'G12 danger 级只渲染两档（session / always 由 !st.danger 包住，非置灰）');
ok(/approveBtn\('once', '允许一次', 'primary'\)/.test(approveRenderBody),
  'G13 [允许一次] 为主按钮（accent 实底），且末位渲染（最右）');
ok(/\.approve-actions\.is-main button\.primary\s*\{\s*margin-left:\s*auto;/.test(SS),
  'G14 CSS：主按钮末位最右（视觉顺序 = 左→右 [拒绝][本次会话][总是允许] … [允许一次]）');
ok(/approveBtn\('cancel', '取消', 'primary'\)/.test(approveRenderBody)
  && /approveBtn\('always-ok', '记入并允许', 'btn-danger-text'\)/.test(approveRenderBody),
  'G15 always 二次确认：取消 primary + 记入并允许 danger 描边（危险操作不给实底，承 v2.12 §D5）');
hasTeeth('G15 有牙：把「记入并允许」改成实底 primary 即挂',
  (s) => /always-ok', '记入并允许', 'btn-danger-text'/.test(s),
  approveRenderBody, approveRenderBody.replace("approveBtn('always-ok', '记入并允许', 'btn-danger-text')", "approveBtn('always-ok', '记入并允许', 'primary')"));
ok(/之后 ' \+[\s\S]{0,200}不再询问[\s\S]{0,200}撤销/.test(approveRenderBody),
  'G16 二次确认文案含「不再询问」+「撤销」入口（§C7）');
ok(approveTimerBody.indexOf('approveSend') < 0 && /remain <= 0/.test(approveTimerBody),
  'G17 §C4：倒计时归零只关层，**不回发** deny（拒绝由后端 120s fail-closed 唯一给出）');
ok(R.indexOf("toast('审批超时，已按拒绝处理', true)") >= 0 && R.indexOf("d.reason.indexOf('超时') >= 0") >= 0,
  'G18 超时 toast 逐字 + 以原因含「超时」单出口识别（防双 toast）');
ok(/st\.invoker[\s\S]{0,80}\.focus\(\)/.test(sliceBetween(R, 'function approveClose() {', 'function approveSend(')),
  'G19 关闭后焦点归还触发元素（工具卡头行 / #ai-send）');
ok(/ch\.inert = true/.test(R) && /approveInert\(true\)/.test(R) && /approveInert\(false\)/.test(R),
  'G20 背景 inert（§C6）+ 关闭时恢复');
ok(/g\.label\.textContent = '本轮调用了 ' \+ g\.count \+ ' 个工具'/.test(R),
  'G21 组头文案「本轮调用了 N 个工具」+ tabular-nums（§B5）');
ok(/g\.toggle\.classList\.toggle\('hidden', g\.count < 2\)/.test(R),
  'G22 单卡不显示组头开关（多工具才给「全部展开 / 收起」）');
ok(/aiLogEl\.insertBefore\(wrap, aiToolAnchor\)/.test(R),
  'G23 工具组插在本次助手气泡**之前**（§B1：插在对应 AI 回复的位置）');
ok(/aiToolAnchor\.parentNode === aiLogEl/.test(R),
  'G24 锚点已 detach 时回退 append（防 insertBefore 抛 NotFoundError）');

// ============================================================================
console.log('\n============================================');
console.log('  v2.13 M2.3b 工具卡 + 审批弹层门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) console.log('  失败项：\n   - ' + fails.join('\n   - '));
console.log('============================================');
process.exit(fail ? 1 : 0);
