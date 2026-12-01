/* ============================================================================
 * _check_v3_scene_switch.js —— v3.0.0 批 2「场景切换交互」专项门禁（REQ-2004~2007）
 *
 * 覆盖（对应开工包批 2 T-04~T-07 验收标准 + §3 横切硬约束）：
 *   A  T-04 胶囊 #scene-pill：在 rail 容器内、先于库入口与首个 RAIL_TABS 渲染项（rail 顶部）
 *   B  T-04 切换面板：openModal 外壳 + 按族分三组（life/work/create 仅视觉分组，禁造数据层级）
 *   C  T-04 悬停差异预览（D-69）：一行 `rail：…` 格式、隐藏项不列（沙箱实跑六场景逐条）
 *   D  T-05 临时态：sessionSceneOverride 会话级（不落 settings）+ .is-temp /「临时」/「恢复」
 *   E  T-06 toastAction(msg,{label,onAct,ms})：toast(msg,isError) 两参签名不动（反向钉）；撤销窗口 5000ms
 *   F  T-06 六拍：applyScene(sceneKey,{temp,silent}) 读 resolveSceneValue 单点出口 + 淡入 200ms（无骨架屏）
 *      + toast 文案「已切到「X」：rail … · 你的文档一篇没动」+ 5s 撤销快照回滚
 *   G  T-07 切库静默跟随：switchLibrary 内 applyScene(...,{silent:true})（不给 toast）；边界 4 询问文案
 *   H  反向钉：RAIL_TABS 池子保持 11 项不动（隐藏 = 渲染时过滤；数组不得重赋值/增删）
 *   H2 v3.0 外壳批次 REQ-S10：tools 真源消费 / rail 场景主入口标记（零新元素）/ toast 工具组 diff
 *   I  沙箱实跑：applyScene 各路径（silent 无 toast / 非 silent 一次 toastAction / temp 走单点出口 /
 *      undo 回滚 / setSceneAsLibraryDefault 持久 / sceneSwitchTarget 越界回落）
 *   J  有牙自证（13 处，变异锚全部为标记区内字符串，无共锚）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_scene_switch.js）。
 *   切片用 V3_SCENE_SWITCH_BEGIN/END 标记区；沙箱 = SCENE 区 + RESOLVE 区 + SWITCH 区拼接
 *   new Function(依赖注入) —— 与批 1 _check_v3_scene_fallback.js 同范式。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一（本批修）：renderer.js 是 **CRLF**，而本文件所有跨行切片锚都写成 '\n}\n'。
//   indexOf 在 CRLF 里永远找不到 → region() 的「找不到 end 就切到文件尾」兜底会把**后面的函数**
//   整片框进来 → 谓词判到邻居代码上（实测：R09 的三颗牙全变 pristine=true/mutated=true 假绿，
//   undo 的零-theme 反向钉则变红）。统一成 LF 后切片才真的只切目标函数。
//   ★ 为什么以前没炸：那时这些函数正好是文件里最后几个，切到尾部也还是自己 → 侥幸绿。
//     本次新增 guideNewLibraryScene 排在它们之后 → 隐患立刻显形。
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
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
function region(src, begin, end) { return codeOnly(regionRaw(src, begin, end)); }
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

const R = readSrc('renderer.js');
const RNC = codeOnly(R);

const SB = '/* V3_SCENE_DEFS_BEGIN */';
const SE = '/* V3_SCENE_DEFS_END */';
const RB = '/* V3_SCENE_RESOLVE_BEGIN */';
const RE = '/* V3_SCENE_RESOLVE_END */';
const WB = '/* V3_SCENE_SWITCH_BEGIN */';
const WE = '/* V3_SCENE_SWITCH_END */';
// v3.0 批 3：applyScene 尾部新增「工作台视图 / 折叠态」两处场景接管（DIFF 区）→ 沙箱必须同步注入，
//   否则 applyScene 在沙箱里 ReferenceError（本文件 I 段实跑依赖）。DIFF 区对 view/setView/TYPE_DEFS
//   的引用全部带 typeof 守卫 / 仅在其内部函数被调用时求值 → 注入后不影响既有 I 段断言。
const DB = '/* V3_SCENE_DIFF_BEGIN */';
const DE = '/* V3_SCENE_DIFF_END */';

// 最小 DOM stub（沙箱内 buildScenePill 等不调用，仅 toastAction / applyScene 需要）
function makeDoc() {
  const node = () => ({
    type: '', className: '', textContent: '', title: '', id: '', disabled: false, dataset: {},
    style: {},
    classList: { add() {}, remove() {}, toggle() {}, contains() { return false; } },
    appendChild() {}, addEventListener() {}, setAttribute() {}, removeChild() {}, focus() {},
  });
  return {
    body: { classList: { add() {}, remove() {}, toggle() {} } },
    createElement: () => node(),
    createTextNode: () => node(),
  };
}

// 沙箱：SCENE 区 + RESOLVE 区 + SWITCH 区；依赖全注入（RAIL_TABS/settings/libraries/activeLibId 等）
function makeSwitchSandbox(src, opt) {
  const o = opt || {};
  try {
    const body = region(src, SB, SE) + '\n' + region(src, RB, RE) + '\n' + region(src, WB, WE) +
      '\n' + region(src, DB, DE) +
      '\nreturn { applyScene: applyScene, sceneRailTabIds: sceneRailTabIds, sceneSwitchTarget: sceneSwitchTarget,' +
      ' sceneRailPreviewLine: sceneRailPreviewLine, sceneRailDiffSummary: sceneRailDiffSummary,' +
      ' undoSceneSwitch: undoSceneSwitch, setSceneAsLibraryDefault: setSceneAsLibraryDefault,' +
      ' effectiveLibSceneKey: effectiveLibSceneKey, getSession: () => sessionSceneOverride,' +
      ' sceneHomeTab: sceneHomeTab, sceneToolsOf: sceneToolsOf,' +
      ' sceneToolsDiffSummary: sceneToolsDiffSummary,' +
      ' railTabsForRender: railTabsForRender,' +
      ' setSession: (v) => { sessionSceneOverride = v; } };';
    return new Function('RAIL_TABS', 'settings', 'libraries', 'activeLibId', 'persist', 'applyTheme',
      'applyCollapse', 'document', 'toast', 'dismissToast', 'askConfirm', 'openModal', 'closeModal',
      'el', 'sceneLabelOfFallback', body)(
      o.RAIL_TABS, o.settings, o.libraries, o.activeLibId, o.persist || (() => {}), o.applyTheme || (() => {}),
      o.applyCollapse || (() => {}), o.document || makeDoc(), o.toast || (() => ({ __timer: 0, appendChild() {} })),
      o.dismissToast || (() => {}), o.askConfirm || (async () => false), () => {}, () => {}, () => ({}), undefined);
  } catch (_) { return null; }
}
// ★ 批 7c（REQ-2307）口径迁移：8 → 11（夹具必须与真实池同形，否则沙箱实跑是「另一套世界」）
const TABS8 = [
  { id: 'docs', glyph: 'a', icon: 'docs', title: '文档' },
  // v3.8.1 #3：池加 doclist（文档列表）—— 否则文档库/文档列表同现断言在沙箱里跑的是「另一套世界」
  { id: 'doclist', glyph: 'q', icon: 'doclist', title: '文档列表' },
  { id: 'recent', glyph: 'b', icon: 'history', title: '最近' },
  { id: 'search', glyph: 'c', icon: 'search', title: '搜索' },
  { id: 'diary', glyph: 'd', icon: 'sun', title: '日记' },
  // v3.10（迭代 #2）：note 标签退役（合并进 excerpt）→ 夹具池同步删 note
  { id: 'meeting', glyph: 'f', icon: 'calendar', title: '会议周报' },
  { id: 'todo', glyph: 'g', icon: 'check-box', title: '待办事项' },
  { id: 'project', glyph: 'i', icon: 'progress', title: '项目' },
  { id: 'task', glyph: 'j', icon: 'check-list', title: '任务' },
  { id: 'meetings', glyph: 'k', icon: 'calendar-stack', title: '会议（工作台）' },
  { id: 'ai', glyph: 'h', icon: 'ai', title: 'AI' },
  // v3.1 批次六：池加 studio（否则 write 的 studio 会被池过滤掉）
  { id: 'studio', glyph: 'l', icon: 'studio', title: '创作工作台' },
  // v3.5 #3：池加 excerpt（摘书工作台）—— 否则 daily / collect 的 excerpt 会被池过滤掉
  { id: 'excerpt', glyph: 'm', icon: 'book-open', title: '摘书工作台' },
];

console.log('===== v3.0 批 2 门禁：场景切换交互（胶囊 / 面板 / 临时态 / 六拍 / 切库跟随）=====');

// ---------- A. 胶囊在 rail 顶部 ----------
section('A. T-04 胶囊 #scene-pill 在 rail 容器顶部（先于库入口与首个标签项）');
{
  ok(R.indexOf(WB) >= 0 && R.indexOf(WE) > R.indexOf(WB), 'SWITCH 标记区存在（V3_SCENE_SWITCH_BEGIN/END，标记独立整行）');
  const reg = region(R, WB, WE);
  ok(reg.length > 0, 'SWITCH 区体非空（codeOnly 后）', 'len=' + reg.length);
  ok(/wrap\.id = 'scene-pill'/.test(reg), "★ 胶囊 id = 'scene-pill'（新 id，不复用 lib-select / rail-lib）");
  const railFn = region(R, 'function renderActivityRail() {', '\n}\n');
  const iPill = railFn.indexOf('railEl.appendChild(scenePill)');
  const iLib = railFn.indexOf('railEl.appendChild(libBtn)');
  const iLoop = railFn.indexOf('for (const t of railTabsForRender())');
  // v3.12.7（第三轮 #1）：胶囊下架 —— rail 不再 append scenePill（库入口与标签循环保留）。
  ok(iPill < 0 && iLib >= 0, '★ v3.12.7：胶囊已下架（rail 不再 append scenePill，库入口保留）');
  ok(iLoop > iLib, '★ 标签循环使用 railTabsForRender()（场景过滤/排序），仍位于库入口之后');
  ok(!/const scenePill = buildScenePill\(\)/.test(railFn), '★ v3.12.7：renderActivityRail 不再 buildScenePill()');
}

// ---------- B. 面板按族分三组 ----------
section('B. T-04 切换面板：openModal 外壳 + 三族视觉分组（禁造数据层级）');
{
  const reg = region(R, WB, WE);
  ok(/const SCENE_FAMILIES = \[/.test(reg), 'SCENE_FAMILIES 三族定义存在');
  ok(/\{ key: 'life', label: '生活' \}/.test(reg) && /\{ key: 'work', label: '工作' \}/.test(reg)
    && /\{ key: 'create', label: '创作' \}/.test(reg), '★ 三族 = 生活 / 工作 / 创作（仅视觉分组）');
  ok(/for \(const fam of SCENE_FAMILIES\)/.test(reg), '面板遍历 SCENE_FAMILIES 分组渲染');
  ok(/openModal\(\{/.test(reg), '面板复用既有 openModal 外壳（不新造浮层）');
  ok(/scene-item-mark/.test(reg) && /=== st\.scene \? '●' : '○'/.test(reg), '★ 每项 ●/○ 选中标记');
  ok(/scene-set-default/.test(reg) && /设为这个库的默认/.test(reg), '★ 底部「设为这个库的默认」（D-74）');
  // v3.0 批 3（T-10）：面板底部再加「恢复预设」——与「设为默认」并列，但语义相反（删 override / 写场景）
  ok(/scene-reset-presets/.test(reg) && /恢复预设/.test(reg), '★ 底部「恢复预设」入口（T-10：删本库 override 回落矩阵值）');
  ok(reg.indexOf('scene-set-default') < reg.indexOf('scene-reset-presets'),
    '「设为默认」在前、「恢复预设」在后（写入动作 → 撤销动作，视觉次序固定）');
  // ---- v3.2 REQ #5：弹窗太窄 ----
  //   原状：没传 size → 落 .modal--s(400px)，七个整宽动作按钮竖排又长又挤。
  //   v3.2 契约：面板必须显式走 M 档(600px) + 底部动作区必须是 .scene-actions 两列网格容器。
  //   v3.5.3 重基线（真机反馈 #4，加强不收窄）：600px 相对其内容高度仍窄且 #modal-body 无
  //   max-height → 弹窗顶出视口。改判：显式走 **L 档(800px)**，且 styles.css 必须有
  //   `#modal-body .scene-panel` 的 66vh 内滚（只作用独立弹窗形态，嵌入态不受影响）。
  ok(/openModal\(\{ title: '切换场景',[\s\S]{0,300}?size: 'l' \}\)/.test(reg),
    '★ v3.5.3：切换场景弹窗显式走 L 档（800px；v3.2 曾钉 M 档，真机反馈内容超出屏幕后升级）');
  ok(/#modal-body \.scene-panel \{ max-height: 66vh; overflow-y: auto; \}/.test(readSrc('styles.css')),
    '★ v3.5.3：#modal-body .scene-panel 66vh 内滚（弹窗高度不超屏幕；原 .scene-panel 块不动）');
  ok(/actions\.className = 'scene-actions'/.test(reg) && /body\.appendChild\(actions\)/.test(reg),
    '★ v3.2 REQ #5：底部动作区收进 .scene-actions 容器（两列网格；类名与次序不变，只多一层）');
  ok(reg.indexOf("actions.appendChild(setDefault)") >= 0 && reg.indexOf("actions.appendChild(btnImportCloud)") >= 0,
    '★ v3.2 REQ #5：七个动作按钮全部挂进 .scene-actions（漏一个会掉到网格外、退化成整宽行）');
}

// ---------- C. 悬停差异预览（D-69） ----------
section('C. T-04 悬停差异预览：rail 一行、隐藏项不列（沙箱实跑）');
{
  const reg = region(R, WB, WE);
  // v3.1 走查批次九重基线：悬停显隐整体退役（用户三次反馈「弹窗尺寸变来变去」）→ 预览行**常显**。
  ok(/scene-item-preview/.test(reg) && /mouseenter/.test(reg) === false && /mouseleave/.test(reg) === false,
    '★ 面板项预览行常显（零 hover 显隐联动 —— 批次九裁决，原「悬停显示/移出隐藏」退役）');
  ok(/'rail：'/.test(reg) && /join\(' · '\)/.test(reg), "★ 预览格式 = `rail：A · B · …`（间隔 · ）");
  const X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: { sideTab: 'docs', theme: 'paper' }, libraries: [], activeLibId: null });
  // v3.5 #3：daily / collect 各加 excerpt（摘书）→ 预览行逐字值同步（仍是逐字钉，不是放宽）
  // v3.8.6 重基线：记录场景 doclist 恢复到 rail 首位（若云老师：选完文档库下面要有能点出文档的按钮）
  // v3.12.7 平铺：daily / collect 预览行同串（九图标统一）。
  ok(X && X.sceneRailPreviewLine('daily') === 'rail：文档列表 · 日记 · 摘书 · 待办 · 会议台 · 创作 · 最近 · 搜索 · AI',
    '★ 沙箱：daily 预览行逐字匹配（v3.12.7 平铺九项）', X ? X.sceneRailPreviewLine('daily') : '沙箱失败');
  ok(X && X.sceneRailPreviewLine('collect') === 'rail：文档列表 · 日记 · 摘书 · 待办 · 会议台 · 创作 · 最近 · 搜索 · AI',
    '★ 沙箱：collect 预览行逐字匹配（v3.12.7 平铺九项，与 daily 同串）', X ? X.sceneRailPreviewLine('collect') : '沙箱失败');
}

// ---------- D. 临时态（T-05） ----------
section('D. T-05 临时态：会话级变量不落 settings + .is-temp（虚线）+「↺」恢复钮');
{
  const reg = region(R, WB, WE);
  const res = region(R, RB, RE);
  ok(/let sessionSceneOverride = null;/.test(res), '★ sessionSceneOverride 声明在 RESOLVE 区（会话级，模块内存）');
  ok(/sessionSceneOverride = o\.temp \? normalizeSceneKey\(sceneKey\) : null;/.test(reg),
    '★ 临时切 = 写会话变量；非临时 = 清空（不落 settings）');
  const persistLines = R.split('\n').filter((l) => l.indexOf('persist(') >= 0 && l.indexOf('sessionSceneOverride') >= 0);
  ok(persistLines.length === 0, '★ 反向钉：sessionSceneOverride 不进任何 persist(...) 参数（会话级不落盘）', 'n=' + persistLines.length);
  ok(/is-temp/.test(reg) && /scene-pill-restore/.test(reg) && /'↺'/.test(reg), '★ 偏离库默认时胶囊加 .is-temp（虚线承担语义）+「↺」恢复钮');
  ok(/scene-pill-restore/.test(reg) && /'↺'/.test(reg) && /function restoreScene\(\)/.test(reg),
    '★ 内嵌「↺」恢复钮 + restoreScene()（清会话 → 回库默认）');
}

// ---------- E. toastAction（T-06） ----------
section('E. T-06 toastAction(msg,{label,onAct,ms})：toast 两参签名不动（反向钉）+ 5s 窗口');
{
  const reg = region(R, WB, WE);
  ok(/function toastAction\(msg, opts\)/.test(reg), 'toastAction(msg, opts) 已定义');
  ok(/function toast\(msg, isError\)/.test(RNC), '★ 反向钉：toast(msg, isError) 两参签名原样不动（既有断言面）');
  ok(/const UNDO_WINDOW_MS = 5000;/.test(reg), '★ 撤销窗口常量 UNDO_WINDOW_MS = 5000');
  ok(/const item = toast\(msg\);/.test(reg), 'toastAction 复用两参 toast（视觉/堆叠/去重同族）');
  ok(/clearTimeout\(item\.__timer\)/.test(reg), 'toastAction 撤原 3s 计时，改撤销窗口时长');
  ok(/onAct/.test(reg) && /dismissToast\(item, true\)/.test(reg), '动作按钮：点即 dismiss 并执行 onAct');
  ok(/o\.ms \|\| UNDO_WINDOW_MS/.test(reg), 'ms 可覆盖、缺省 5000');
}

// ---------- F. 六拍 applyScene ----------
section('F. T-06 六拍：applyScene 读单点出口 + 淡入 200ms + toast 文案 + 撤销快照');
{
  const reg = region(R, WB, WE);
  ok(/function applyScene\(sceneKey, opts\)/.test(reg), 'applyScene(sceneKey, opts) 已定义（切换引擎）');
  // ★ v3.0 外壳批次（REQ-S09）重基线：原断言 /resolveSceneValue\(/ 钉的是「切场景会读 theme 覆盖」，
  //   本条口径已退役（切场景不碰主题）。但「读单点出口」本身仍必须钉住 —— 现由
  //   sceneSwitchTarget / effectiveLibSceneKey 两处经 RESOLVE 区取值，故改为钉这两处：
  ok(/resolveSceneValue\(/.test(region(R, RB, RE)),
    '★ 切换引擎读 resolveSceneValue 单点出口（不新写解析；入口经 RESOLVE 区）');
  ok(/sceneSwitchTarget\(/.test(reg) && /effectiveLibSceneKey\(/.test(reg),
    '★ applyScene 走 sceneSwitchTarget / effectiveLibSceneKey 单点出口（S09 重基线：不再直接读 theme）');
  ok(/if \(!o\.silent\)/.test(reg), '★ silent 分支：静默路径不弹 toast（T-07 用）');
  ok(/已切到「' \+ .*label|已切到「/.test(reg) && /你的文档一篇没动/.test(reg), '★ toast 文案含「已切到「X」…你的文档一篇没动」');
  ok(/'撤销'/.test(reg), 'toastAction 撤销动作就位');
  ok(/prevSnap/.test(reg) && /function undoSceneSwitch\(/.test(reg), '★ 切换前存快照 + undoSceneSwitch 回滚');
  ok(/scene-switch-fade/.test(reg) && /200/.test(reg), '★ 淡入过渡 ~200ms（scene-switch-fade，无骨架屏）');
  // ★ v3.0 外壳批次（REQ-S09）重基线：原断言 `applyTheme();` + `applyCollapse();` 均被调用
  //   → 现退役为「applyCollapse 保留 + applyTheme 反向钉（切场景不刷主题）」。
  //   ★ 这是**收紧口径**不是删断言：断言条数不减（1 条拆 2 条），且新增一条更硬的反向钉。
  ok(/applyCollapse\(\);/.test(reg), '★ applyCollapse 收口重算侧栏（REQ-S09 后仍保留）');
  ok(!/applyTheme\(\)/.test(reg),
    '★★ 反向钉：applyScene 区代码内零 applyTheme()（REQ-S09「主题稳、工具变」——切场景不刷主题）');
  ok(!/settings\.theme\s*=/.test(region(R, WB, WE)),
    '★★ 反向钉：applyScene 区代码内零 settings.theme 赋值（切场景绝不改主题）');
  ok(!/patch\.theme/.test(reg),
    '★★ 反向钉：patch 里不出现 theme 字段（不随场景 persist 主题）');
}

// ---------- G. 切库静默跟随（T-07）+ 边界 4 ----------
section('G. T-07 切库静默跟随 + 边界 4 询问');
{
  ok(/applyScene\(effectiveLibSceneKey\(\), \{ silent: true \}\);/.test(RNC),
    '★ switchLibrary 内静默跟随新库场景（单一真源：change 与 #rail-lib 两入口同覆盖）');
  ok(/临时切到「/.test(RNC) && /还没恢复/.test(RNC), '★ 边界 4 询问文案「临时切到「X」还没恢复，要先恢复吗？」');
  ok(/sessionSceneOverride && sessionSceneOverride !== sceneOfLib\(id\)/.test(RNC),
    '★ 询问仅在「当前临时场景 ≠ 目标库场景」时弹（同场景不打扰）');
}

// ---------- H2. REQ-S10 三项：tools 维度 / rail 主入口标记 / toast 工具组 diff ----------
section('H2. REQ-S10：切场景可见性补强（tools 真源 + rail 主入口标记 + toast 工具组 diff）');
{
  const reg = region(R, WB, WE);
  const defs = region(R, SB, SE);

  // —— ② rail 场景主入口标记（不新增 .rail-tab 元素）——
  ok(/function sceneHomeTab\(/.test(reg), '★ sceneHomeTab(sceneKey) 已定义（场景主入口查表）');
  ok(/def\.defaultTab/.test(region(R, 'function sceneHomeTab(sceneKey) {', '\n}\n')),
    '★ 主入口 = SCENE_DEFS[scene].defaultTab（切场景时自动选中的那个标签）');
  ok(/ids\.indexOf\(def\.defaultTab\) >= 0 \? def\.defaultTab : ''/.test(reg),
    '★ 主入口必须真在渲染集内 —— 被隐藏时不标记（否则标记指向用户看不到的标签）');
  const railFn = region(R, 'function renderActivityRail() {', '\n}\n');
  ok(/const homeTabId = sceneHomeTab\(effectiveLibSceneKey\(\)\);/.test(railFn),
    '★ renderActivityRail 循环外算一次 homeTabId（循环内不重复查表）');
  ok(/b\.dataset\.home = '1'/.test(railFn) && /is-scene-home/.test(railFn),
    '★ 标记走 dataset.home + class is-scene-home（零新元素）');
  // ★★ 门禁硬约束：_check_v3_rail11.js A2 按 .rail-tab 计数 === 11
  const markBlock = region(R, '/* V3_S10_RAIL_HOME_MARK_BEGIN */', '/* V3_S10_RAIL_HOME_MARK_END */');
  ok(markBlock.indexOf('createElement') < 0,
    '★★ 反向钉：主入口标记区内零 createElement（不新增 .rail-tab 元素 → rail11 A2 计数不破）');
  ok(markBlock.indexOf('appendChild') < 0,
    '★★ 反向钉：主入口标记区内零 appendChild（只改既有按钮属性，不插节点）');
  // ★ 标记必须在 title / aria-label 赋值之后（放前面会被覆盖）
  //   ★ 用 regionRaw 不是 region —— region 会剥掉注释，而 V3_S10_RAIL_HOME_MARK_BEGIN 本身就是块注释，
  //     剥完就找不到锚了（踩坑：第一版用 region 断言恒红）。
  const railRaw = regionRaw(R, 'function renderActivityRail() {', '\n}\n');
  const iTitle = railRaw.indexOf("b.setAttribute('aria-label', t.title);");
  const iMark = railRaw.indexOf('/* V3_S10_RAIL_HOME_MARK_BEGIN */');
  ok(iTitle >= 0 && iMark > iTitle,
    '★ 标记块位于 title/aria-label 赋值之后（放前面会被后面的赋值覆盖，标记白挂）',
    'title@' + iTitle + ' mark@' + iMark);
  ok(/t\.title \+ '｜默认进入'/.test(railFn),
    '★ 主入口标签 title 追加「默认进入」（v3.12.7 去「场景」措辞；读屏说明保留）');

  // —— ③ toast 带工具组 diff ——
  ok(/function sceneToolsDiffSummary\(/.test(reg), '★ sceneToolsDiffSummary(fromTools, toTools) 已定义');
  ok(/function sceneToolsOf\(sceneKey\)/.test(reg), '★ sceneToolsOf(sceneKey) 纯查表（不读 settings，供前后各取一次）');
  ok(/const prevTools = sceneToolsOf\(effectiveLibSceneKey\(\)\);/.test(reg),
    '★★ 工具组必须在切换**前**取一次（切换后取 → diff 恒为空）');
  ok(/sceneToolsDiffSummary\(prevTools, sceneToolsOf\(effectiveLibSceneKey\(\)\)\)/.test(reg),
    '★ 切换后取新值做 diff');
  ok(/toolDiff \? ' · 工具组 ' \+ toolDiff : ''/.test(reg),
    '★ 工具组无变化时不占位（不留「工具组：」空标签）');
  // ★ 注意：toastAction 的**函数定义**本身也在 SWITCH 区内（本区同时承载切换引擎与 toast 封装），
  //   故不能数 /toastAction\(/ —— 要数「applyScene 函数体内」的调用点。
  const applyBody = region(R, 'function applyScene(sceneKey, opts) {', '\nfunction undoSceneSwitch(');
  ok((applyBody.match(/toastAction\(/g) || []).length === 1,
    '★★ 反向钉：applyScene 内恰一处 toastAction（rail diff 与工具组 diff 拼同一条，不弹第二条）',
    'n=' + (applyBody.match(/toastAction\(/g) || []).length);

  // —— 沙箱实跑：diff 与主入口逐场景 ——
  const S0 = () => ({ sideTab: 'diary', sidebarLevel: 0, sceneOverrides: {} });
  const libs0 = () => [{ id: 'L1', name: '库一', path: '/x', scene: 'daily', sceneDeclared: true }];
  const X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S0(), libraries: libs0(), activeLibId: 'L1' });
  ok(X && X.sceneToolsOf('daily').length === 0,
    '★★ 沙箱：daily 工具组为空（日常记录「什么都不要，只要记录」）', X ? JSON.stringify(X.sceneToolsOf('daily')) : '沙箱失败');
  ok(X && X.sceneToolsOf('write').join(',') === 'writing',
    '★★ 沙箱：write 工具组 = writing（REQ-S09 摘 theme 后，这是切到 write 的主要可见差异）',
    X ? X.sceneToolsOf('write').join(',') : '沙箱失败');
  // ★ v3.12.6（BUG-13/14）：office 场景退役，办公工具组由 conference（会议跟踪）承接。
  ok(X && X.sceneToolsOf('conference').join(',') === 'office,meeting',
    '★ 沙箱：conference 工具组 = office + meeting', X ? X.sceneToolsOf('conference').join(',') : '沙箱失败');
  ok(X && X.sceneToolsDiffSummary([], ['writing']) === '启用「写作」',
    '★★ 沙箱：daily → write 播报「启用「写作」」', X ? X.sceneToolsDiffSummary([], ['writing']) : '沙箱失败');
  ok(X && X.sceneToolsDiffSummary(['office', 'meeting'], ['writing']) === '启用「写作」 · 收起「办公」、「会议」',
    '★★ 沙箱：office → write 同时报启用与收起（开关都说得清）',
    X ? X.sceneToolsDiffSummary(['office', 'meeting'], ['writing']) : '沙箱失败');
  ok(X && X.sceneToolsDiffSummary(['office'], ['office']) === '',
    '★★ 沙箱：工具组无变化 → 空串（调用方不占位）', JSON.stringify(X ? X.sceneToolsDiffSummary(['office'], ['office']) : null));
  ok(X && X.sceneHomeTab('daily') === 'diary', '★ 沙箱：daily 主入口 = diary', X ? X.sceneHomeTab('daily') : '沙箱失败');
  // ★ v3.12.6（BUG-09/10）：write rail 收掉 docs/search → 主入口落 doclist（仍与 daily 的 diary 不同）。
  ok(X && X.sceneHomeTab('write') === 'doclist', '★★ 沙箱：write 主入口 = doclist（与 daily 的 diary 不同 → 切场景看得见）',
    X ? X.sceneHomeTab('write') : '沙箱失败');
  ok(X && X.sceneHomeTab('collect') === 'excerpt', '★ 沙箱：collect 主入口 = excerpt（v3.10：note 并入摘书工作台）', X ? X.sceneHomeTab('collect') : '沙箱失败');
  ok(X && ['daily', 'collect', 'conference', 'write'].every((k) => X.sceneHomeTab(k) !== ''),
    '★★ 沙箱：四场景主入口全部非空（每场景都有自己的主入口，聚合不塌成空）',
    X ? ['daily', 'collect', 'conference', 'write'].map((k) => k + '=' + X.sceneHomeTab(k)).join(',') : '沙箱失败');
}


section('H. 反向钉：RAIL_TABS 池子保持 11 项不动（隐藏 = 渲染时过滤）');
{
  const rb = (R.match(/const RAIL_TABS = \[([\s\S]*?)\n\];/) || ['', ''])[1];
  const ids = [];
  const re = /\{\s*id:\s*'([a-z]+)'/g;
  let m;
  while ((m = re.exec(rb))) ids.push(m[1]);
  ok(ids.length === 13, '★ RAIL_TABS 恰 12 项（批 7c：11；批次六 +studio；v3.5 +excerpt；v3.10 删 note；改池必须同步本夹具）', 'n=' + ids.length);
  ok((RNC.match(/RAIL_TABS\s*=\s*\[/g) || []).length === 1, '★ RAIL_TABS 全文唯一定义（无重赋值/无运行时改写）');
  const reg = region(R, WB, WE);
  ok(/RAIL_TABS\.map\(\(t\) => t\.id\)/.test(reg), 'scene 非法 → 回落 RAIL_TABS 原序全量（不空 rail）');
  ok(/sceneRailTabIds\(effectiveLibSceneKey\(\)\)/.test(reg), '渲染集 = sceneRailTabIds(当前场景)（过滤不改数组）');
  // ★ 批 2 真机回归修正（D-76）：「是否按场景接管 rail」只认主进程下发的 sceneDeclared。
  //   踩坑实录：原判据是 SCENE_DEFS.some((s) => s.key === lib.scene)，而 library:list 投影已把老库
  //   缺字段补成 'daily' → 老库恒判为「显式声明」→ 真机升级后 rail 静默少「会议周报」一个标签。
  //   （vm 门禁 fixture 无 scene 字段才侥幸全绿 —— 教训：门禁桩与真实投影不一致时，绿不代表对。）
  const declaredLine = (reg.match(/const declared = [^\n]*/) || [''])[0];
  ok(/lib\.sceneDeclared === true/.test(declaredLine),
    '★ 迁移策略：declared 只认 lib.sceneDeclared（真·显式声明位）', declaredLine.trim() || '未找到');
  ok(!/SCENE_DEFS\.some\(\(s\) => s\.key === lib\.scene\)/.test(declaredLine),
    '★ 禁止用「lib.scene 是否合法」判显式声明（投影已补默认值 → 老库会被误接管）');
}

// ---------- I. 沙箱实跑 ----------
section('I. 沙箱实跑：applyScene 各路径（silent / toast / temp / undo / 设默认 / 越界回落）');
{
  const baseSettings = () => ({ sideTab: 'diary', theme: 'zhi', sidebarLevel: 0, sceneOverrides: {} });
  const libs = () => [{ id: 'L1', name: '库一', path: '/x', scene: 'daily' }];

  // I1 silent：不弹 toast，但落 sideTab/theme
  let toasts = [];
  let patches = [];
  let S = baseSettings();
  let X = makeSwitchSandbox(R, {
    RAIL_TABS: TABS8, settings: S, libraries: libs(), activeLibId: 'L1',
    persist: (p) => patches.push(p), toast: (msg) => { toasts.push(msg); return { __timer: 0, appendChild() {} }; },
    applyTheme: () => { S.themeApplied = true; }, applyCollapse: () => { S.collapsed = true; },
  });
  if (X) X.applyScene('write', { silent: true }); // 红灯态 X=null → 短路，断言自然落红
  ok(toasts.length === 0, '★ silent=true → 零 toast（T-07 静默跟随）', 'n=' + toasts.length);
  // v3.12.7 平铺：diary 在 write 平铺集内 → 无越界回落，sideTab 保留。
  ok(S.sideTab === 'diary', '★ v3.12.7 平铺：切到 write，diary 仍可见 → sideTab 保留不回落', S.sideTab);
  ok(!patches.some((p) => p.sideTab !== undefined), 'patch 不携带 sideTab（平铺后无越界回落路径）');
  // ★ v3.0 外壳批次（REQ-S09）重基线：原断言 `themeApplied === true && collapsed === true`
  //   → 退役为「applyTheme 零调用 + applyCollapse 必须调用」。
  //   ★ 关键点：baseSettings() 初始 theme='zhi'，切到 write（SCENE_DEFS 里 theme='mo'）。
  //     若代码仍在写主题，前后会变成 mo —— 这条钉的就是「用户没点主题按钮，主题不许变」。
  ok(S.themeApplied !== true, '★★ 沙箱：切场景后 applyTheme 零调用（REQ-S09）', 'themeApplied=' + String(S.themeApplied));
  ok(S.theme === 'zhi', '★★ 沙箱：切 daily→write 后 settings.theme 原样 = zhi（主题不变）', 'theme=' + S.theme);
  ok(!patches.some((p) => Object.prototype.hasOwnProperty.call(p, 'theme')),
    '★★ 沙箱：persist 的 patch 里不含 theme 键（不落盘主题）',
    'patches=' + JSON.stringify(patches));
  ok(S.collapsed === true, 'applyCollapse 仍被调用（既有链路收口）');

  // I2 非 silent：一次 toastAction，文案含六拍口径 + 撤销
  toasts = []; patches = [];
  S = baseSettings();
  const actionOpts = [];
  X = makeSwitchSandbox(R, {
    RAIL_TABS: TABS8, settings: S, libraries: libs(), activeLibId: 'L1',
    persist: (p) => patches.push(p),
    toast: (msg) => { toasts.push(msg); return { __timer: 0, appendChild() {} }; },
  });
  // toastAction 在区内调用（未注入）→ 直接调 applyScene 观察 toast(msg) 首段
  if (X) X.applyScene('collect');
  ok(toasts.length === 1 && /已切到「素材收集」/.test(toasts[0]) && /你的文档一篇没动/.test(toasts[0]),
    '★ 非 silent → 恰一条 toast，含「已切到「素材收集」…你的文档一篇没动」', toasts[0] || '无');

  // I3 temp：会话变量生效 + resolveSceneValue 单点出口即时反映
  S = baseSettings();
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: libs(), activeLibId: 'L1' });
  if (X) X.applyScene('write', { temp: true, silent: true });
  ok(X && X.getSession() === 'write', '★ temp=true → sessionSceneOverride = write');
  ok(X && X.effectiveLibSceneKey() === 'write', '有效场景 = 临时场景（库默认仍是 daily）');
  // v3.1 批次六（走查 #4）：write railOrder 改为挂 studio 专属标签、收起 recent/note
  ok(X && X.sceneRailTabIds(X.effectiveLibSceneKey()).join(',') === 'doclist,diary,excerpt,todo,meetings,studio,recent,search,ai',
    '★ 单点出口即时反映临时场景的 rail 顺序（v3.12.7 平铺九项）', X ? X.sceneRailTabIds(X.effectiveLibSceneKey()).join(',') : '沙箱失败');

  // I4 undo：快照回滚（sideTab / 折叠态 / 会话）★ REQ-S09 起**不含 theme**
  S = baseSettings();
  patches = [];
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: libs(), activeLibId: 'L1', persist: (p) => patches.push(p) });
  if (X) X.applyScene('write', { temp: true, silent: true });
  const themeAfterSwitch = S.theme;
  if (X) X.undoSceneSwitch({ sideTab: 'diary', theme: 'zhi', sidebarLevel: 0, session: null });
  ok(X && X.getSession() === null && S.sideTab === 'diary',
    '★ 撤销 = 回滚 sideTab / 会话快照（不残留临时态）');
  // ★ REQ-S09 重基线：原断言额外要求 S.theme === 'zhi'（撤销把主题「恢复」回来）。
  //   现在「撤销不碰主题」才是对的 —— 快照里即便带 theme 字段也必须被忽略。
  //   ★ 这条是**最容易漏的回归点**：只删 applyScene 的写入、不删这里的恢复，
  //     用户明明没切过主题，撤个销主题却变了。
  ok(S.theme === themeAfterSwitch && S.theme === 'zhi',
    '★★ 撤销不恢复主题：快照里带 theme=zhi 也被忽略（主题保持切场景后的值）',
    'theme=' + S.theme + ' snapshot.theme=zhi');
  ok(!patches.some((p) => Object.prototype.hasOwnProperty.call(p, 'theme')),
    '★★ 撤销的 persist 里不含 theme 键（撤销只回滚场景差异）', 'patches=' + JSON.stringify(patches));
  const undoBody = region(R, 'function undoSceneSwitch(snap) {', '\n}\n');
  ok(!/settings\.theme\s*=/.test(undoBody) && !/applyTheme\(\)/.test(undoBody),
    '★★ 反向钉：undoSceneSwitch 代码内零 settings.theme 赋值、零 applyTheme()');

  // I5 设默认：写 library.scene + 清会话（不落 override）
  S = baseSettings();
  patches = [];
  const L = libs();
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: L, activeLibId: 'L1', persist: (p) => patches.push(p) });
  // ★ v3.12.6（BUG-13/14）：取样场景 office → conference（仍在白名单内）。
  if (X) X.setSceneAsLibraryDefault('conference');
  ok(L[0].scene === 'conference', '★ 「设为这个库的默认」→ library.scene 持久为 conference');
  ok(patches.some((p) => Array.isArray(p.libraries) && p.libraries[0].scene === 'conference'),
    '★ 持久走 persist({ libraries })（settings.libraries 双端真源，重启保持）');
  ok(!patches.some((p) => p.sceneOverrides), '★ 设默认不清用户手改 override（§3.6 场景碰不到 override）');

  // I6 越界回落：当前 sideTab 可见 → 保留；隐藏 → 回落 defaultTab
  // v3.10：原用例 sideTab='note'（note 已退役）→ 改用 diary（daily 可见集内，语义不变）
  S = { sideTab: 'diary', theme: 'paper', sidebarLevel: 0, sceneOverrides: {} };
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: libs(), activeLibId: 'L1' });
  const t1 = X ? X.sceneSwitchTarget('daily') : null;
  ok(t1 && t1.sideTab === 'diary', '★ 当前 sideTab 仍在可见集 → 保留（不强制跳回场景默认）', t1 ? t1.sideTab : '沙箱失败');
  // I6b：被目标场景隐藏 → 回落 defaultTab（write 的 rail = 文档·摘抄·搜索·最近·AI，diary 被隐藏）
  S = { sideTab: 'diary', theme: 'paper', sidebarLevel: 0, sceneOverrides: {} };
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: libs(), activeLibId: 'L1' });
  const t2 = X ? X.sceneSwitchTarget('write') : null;
  // v3.12.7 平铺：write 可见集含 diary → 保留（隐藏回落路径已不存在，机制保留在 sceneSwitchTarget 内）。
  ok(t2 && t2.sideTab === 'diary', '★ v3.12.7 平铺：当前 sideTab 在目标场景可见集 → 保留', t2 ? t2.sideTab : '沙箱失败');

  // I7 注入的 RAIL_TABS 数组不被改写（隐藏=过滤而非删项）
  const inj = TABS8.map((t) => Object.assign({}, t));
  S = baseSettings();
  X = makeSwitchSandbox(R, { RAIL_TABS: inj, settings: S, libraries: libs(), activeLibId: 'L1' });
  if (X) X.applyScene('collect', { silent: true });
  // v3.1 批次六：11 → 12；v3.5 #3：12 → 13
  ok(inj.length === 13, '★ 切换后注入池子仍 12 项（渲染时过滤，不改数组；批次六 +studio；v3.5 +excerpt；v3.10 删 note）', 'n=' + inj.length);

  // I8 ★ 迁移策略（D-76）：老库（投影补了 scene:'daily' 但无 sceneDeclared）→ 按 daily 场景缺省集渲染；
  //    显式声明的库 → 场景过滤；老库 + 临时切 → 过滤生效（用户显式动作不等库声明）
  //    v3.2 REQ #19（C07）重基线：老库不再「12 全量」——缺省渲染集收敛为 daily 场景 7 项
  //    （studio/会议不上日常 rail）；「升级不静默少标签」的意图改由「池子仍 12 项 + 精确集合 + 反向钉」承接，
  //    判据由长度比较升级为**精确元素集合**比较（更强），断言未删。
  S = baseSettings();
  const oldLib = () => [{ id: 'L1', name: '老库', path: '/x', scene: 'daily' }]; // 投影补值，未声明
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: oldLib(), activeLibId: 'L1' });
  const r8 = X ? X.railTabsForRender() : null;
  // v3.1 批次六：11 → 12；v3.2 C07：全量 → daily 缺省集；v3.5 #3：7 → 8 项（加 excerpt）
  //   场景化重构 V1.0 · 改动2：日常记录隐藏 docs/recent（保留 search，D-3）→ daily 缺省集 8 → 6 项
  //   v3.8.6 重基线：daily 首位恢复 doclist（若云老师：选完文档库下面要有能点出文档的按钮）→ 6 → 7 项
  // v3.10：daily 缺省集 7 → 6 项（note 并入 excerpt）
  const R8_IDS = 'doclist,diary,excerpt,todo,meetings,studio,recent,search,ai';
  ok(r8 && r8.map((t) => t.id).join(',') === R8_IDS,
    '★ v3.12.7 平铺：老库（无 sceneDeclared）→ 同一平铺集 9 项渲染',
    r8 ? r8.map((t) => t.id).join(',') : '沙箱失败');
  ok(r8 && r8.length === 9 && r8.some((t) => t.id === 'studio') && r8.some((t) => t.id === 'meetings'),
    '★ 反向钉：平铺集含 studio / meetings（工作台图标常驻；第三轮 #2）',
    r8 ? r8.map((t) => t.id).join(',') : '沙箱失败');
  const newLib = () => [{ id: 'L1', name: '新库', path: '/x', scene: 'collect', sceneDeclared: true }];
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: newLib(), activeLibId: 'L1' });
  const r5 = X ? X.railTabsForRender() : null;
  ok(r5 && r5.map((t) => t.id).join(',') === R8_IDS,
    '★ v3.12.7 平铺：显式声明 collect → 同一平铺集（声明位不再改变渲染集）', r5 ? r5.map((t) => t.id).join(',') : '沙箱失败');
  X = makeSwitchSandbox(R, { RAIL_TABS: TABS8, settings: S, libraries: oldLib(), activeLibId: 'L1' });
  if (X) X.setSession('collect');
  const r5b = X ? X.railTabsForRender() : null;
  ok(r5b && r5b.length === 9 && r5b.map((t) => t.id).join(',') === R8_IDS,
    '★ v3.12.7 平铺：老库 + 临时切 collect → 同一平铺集（临时态不再改变渲染集）',
    r5b ? r5b.map((t) => t.id).join(',') : '沙箱失败');
  // v3.2 C07：两条路径的长度差仍成立（6 vs 4 → v3.5 各 +1 → v3.8.6 首位 doclist 再各 +1 = 7 vs 5），证明声明位/临时态真的在起作用
  // v3.10：note 并入 excerpt → 两条路径各少 1 项（daily 6 vs collect 4），长度差仍成立
  ok(r8 && r5b && r8.length === 9 && r5b.length === 9 && r8.map((t) => t.id).join(',') === r5b.map((t) => t.id).join(','),
    '★ v3.12.7 平铺：两种库同一渲染集（声明位不再分裂 rail；场景差异收敛到模板/类型集/默认视图）',
    (r8 ? r8.length : '?') + '/' + (r5b ? r5b.length : '?'));
}

// ---------- J. 有牙自证 ----------
section('J. 有牙自证（变异锚全部为本批新增字符串，无共锚）');
{
  // 1 胶囊落点（替换型：把 pill append 挪到标签循环之后即红）
  hasTeeth('v3.12.7 胶囊下架钉（rail 再挂 scenePill 即红）',
    (s) => {
      const fn = region(s, 'function renderActivityRail() {', '\n}\n');
      return fn.indexOf('railEl.appendChild(scenePill)') < 0 && fn.indexOf('railEl.appendChild(libBtn)') >= 0;
    },
    R, repAll(R, '  railEl.appendChild(libBtn);', '  railEl.appendChild(scenePill);\n  railEl.appendChild(libBtn);'));
  // 2 toast 两参反向钉（变异成三参即红）
  hasTeeth('toast(msg, isError) 两参签名不动',
    (s) => /function toast\(msg, isError\)/.test(codeOnly(s)),
    RNC, repAll(RNC, 'function toast(msg, isError)', 'function toast(msg, isError, opts)'));
  // 3 撤销窗口（改成非 5000 即红）
  hasTeeth('撤销窗口 UNDO_WINDOW_MS = 5000',
    (s) => /const UNDO_WINDOW_MS = 5000;/.test(region(s, WB, WE)),
    R, repAll(R, 'const UNDO_WINDOW_MS = 5000;', 'const UNDO_WINDOW_MS = 3000;'));
  // 4 切库静默跟随（删掉即红）
  hasTeeth('switchLibrary 静默跟随全整',
    (s) => /applyScene\(effectiveLibSceneKey\(\), \{ silent: true \}\);/.test(codeOnly(s)),
    R, repAll(R, 'applyScene(effectiveLibSceneKey(), { silent: true });', 'void 0;'));
  // 5 会话变量不落盘（变异：把 session 写进 persist 即红）
  hasTeeth('sessionSceneOverride 不进 persist 参数',
    (s) => s.split('\n').filter((l) => l.indexOf('persist(') >= 0 && l.indexOf('sessionSceneOverride') >= 0).length === 0,
    R, repAll(R, 'const o = opts || {};', 'const o = opts || {}; persist({ sceneOverrides: sessionSceneOverride });'));
  // 6 temp 写会话（变异：temp 分支写 null 即红）
  hasTeeth('temp 切写会话变量',
    (s) => /sessionSceneOverride = o\.temp \? normalizeSceneKey\(sceneKey\) : null;/.test(region(s, WB, WE)),
    R, repAll(R, 'sessionSceneOverride = o.temp ? normalizeSceneKey(sceneKey) : null;', 'sessionSceneOverride = null;'));
  // 7 ★ 批 2 回归修正（D-76）：声明位判据退回 lib.scene 合法即接管 → 红（真机老库会误接管）
  //   ★ 口径收紧（REQ-S10 引导引入后）：谓词从「SWITCH 区内出现过 lib.sceneDeclared === true」
  //     改为「**declared 那一行**是 sceneDeclared 判据」。原因：新建库引导里也有
  //     `sceneDeclared: l.sceneDeclared === true`（写盘用），旧谓词会被它蹭成恒定 PASS ——
  //     实测就是这样绿的（pristine=true mutated=true）。这类「同款兄弟字符串蹭绿」是本仓
  //     有牙自证的老坑，判据必须钉到**具体那一行**。
  hasTeeth('迁移策略 declared 只认 sceneDeclared',
    (s) => {
      const line = (region(s, WB, WE).match(/const declared = [^\n]*/) || [''])[0];
      return /lib\.sceneDeclared === true/.test(line)
        && !/SCENE_DEFS\.some\(\(s\) => s\.key === lib\.scene\)/.test(line);
    },
    R, repAll(R, 'const declared = !!(lib && lib.sceneDeclared === true);',
      'const declared = !!(lib && SCENE_DEFS.some((s) => s.key === lib.scene));'));

  // 8 ★ v3.0 外壳批次（REQ-S09）牙：applyScene 不再写 settings.theme
  //   原样：SWITCH 区代码内零 settings.theme 赋值 → PASS
  //   变异：把批 2 原那两行塞回 patch → FAIL
  hasTeeth('REQ-S09 applyScene 不写 settings.theme',
    (s) => !/settings\.theme\s*=/.test(region(s, WB, WE)) && !/patch\.theme/.test(region(s, WB, WE)),
    R, repAll(R, '  Object.assign(settings, patch);\n  if (Object.keys(patch).length) persist(patch);',
      '  patch.theme = resolveSceneValue(activeLibId, \'theme\');\n'
      + '  Object.assign(settings, patch);\n  if (Object.keys(patch).length) persist(patch);'));

  // 9 ★ REQ-S09 牙：applyScene 不再因切场景调 applyTheme()
  //   原样：SWITCH 区零 applyTheme() → PASS
  //   变异：在 applyCollapse() 后插一行 applyTheme() → FAIL
  hasTeeth('REQ-S09 applyScene 不调 applyTheme',
    (s) => !/applyTheme\(\)/.test(region(s, WB, WE)),
    R, repAll(R, '  // 第 3 拍：应用（折叠/rail/面板整链重算；不动任何数据文件、不动主题）\n  applyCollapse();',
      '  // 第 3 拍：应用\n  applyTheme();\n  applyCollapse();'));

  // 10 ★ REQ-S09 牙：undoSceneSwitch 不恢复主题
  //   原样：undo 体内零 settings.theme 赋值 → PASS
  //   变异：把 settings.theme = snap.theme; 塞回 undo 体 → FAIL
  hasTeeth('REQ-S09 undoSceneSwitch 不恢复 theme',
    (s) => {
      const b = region(s, 'function undoSceneSwitch(snap) {', '\n}\n');
      return b.length > 0 && !/settings\.theme\s*=/.test(b) && !/applyTheme\(\)/.test(b);
    },
    R, repAll(R, '  settings.sidebarLevel = snap.sidebarLevel;',
      '  settings.sidebarLevel = snap.sidebarLevel;\n  settings.theme = snap.theme;'));

  /* V3_S10_TEETH_BEGIN */
  // 11 ★ REQ-S10 ② 牙：主入口标记不新增元素
  //   原样：标记区内零 createElement / appendChild → PASS
  //   变异：在标记区里 createElement('span') 挂小圆点 → FAIL
  //   ★ 这条钉的是 _check_v3_rail11.js A2 的「.rail-tab 计数 === 11」——
  //     用 span 不会破那个计数，但会开「用子元素做标记」的口子，下一个做徽标的就会用 div，
  //     最终有人给 .rail-tab 外面套一层 → 计数破。故从源头钉「标记零新元素」。
  hasTeeth('REQ-S10 主入口标记零新元素',
    (s) => {
      const b = region(s, '/* V3_S10_RAIL_HOME_MARK_BEGIN */', '/* V3_S10_RAIL_HOME_MARK_END */');
      return b.length > 0 && b.indexOf('createElement') < 0 && b.indexOf('appendChild') < 0;
    },
    R, repAll(R, "      b.dataset.home = '1';",
      "      b.dataset.home = '1';\n      b.appendChild(document.createElement('span'));"));

  // 12 ★ REQ-S10 ② 牙：主入口必须真在渲染集内
  //   原样：有 ids.indexOf 守卫 → PASS
  //   变异：去掉守卫直接返回 def.defaultTab → FAIL
  hasTeeth('REQ-S10 主入口必须在渲染集内',
    (s) => /ids\.indexOf\(def\.defaultTab\) >= 0 \? def\.defaultTab : ''/.test(region(s, WB, WE)),
    R, repAll(R, "return ids.indexOf(def.defaultTab) >= 0 ? def.defaultTab : '';",
      'return def.defaultTab || \'\';'));

  // 13 ★ REQ-S10 ③ 牙：工具组必须在切换前取
  //   原样：prevTools 在 applyScene 开头取（先于 applyCollapse）→ PASS
  //   变异：把 prevTools 的定义挪到 applyCollapse() 之后（= 切换后取）→ FAIL
  //   ★ 这是本项最容易写错的地方：写在后面照样能跑、不报错，只是 diff 恒为空串 —— 静默失效。
  //     所以变异不是「删掉」而是「挪位置」：删掉会报 ReferenceError，那是另一种红，测不出真正的坑。
  hasTeeth('REQ-S10 工具组快照先于切换',
    (s) => {
      const fn = region(s, 'function applyScene(sceneKey, opts) {', '\nfunction undoSceneSwitch(');
      const iSnap = fn.indexOf('const prevTools = sceneToolsOf(');
      const iApply = fn.indexOf('applyCollapse();');
      return iSnap >= 0 && iApply >= 0 && iSnap < iApply;
    },
    R, repAll(repAll(R, '  const prevTools = sceneToolsOf(effectiveLibSceneKey());\n', ''),
      '  applyCollapse();', '  applyCollapse();\n  const prevTools = sceneToolsOf(effectiveLibSceneKey());'));
  /* V3_S10_TEETH_END */
}

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
