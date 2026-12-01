/* ============================================================================
 * _check_v3_scene_diff.js —— v3.0.0 批 3「场景差异接线」专项门禁（REQ-2008~2011）
 *
 * 覆盖（对应开工包 T-08~T-11 验收标准 + 消费点现状侦察结论）：
 *   A  取值出口层（H2 类型视图 / H3 卡片类型 / H4 新建默认 / H5 工作台视图 / H6 模板集
 *      + 软差异 agent / officeOn / exportFormat / searchSort）——全部只走 resolveSceneValue
 *   B  沙箱实跑：六场景 × 各维度逐格对齐 §3.5.4 矩阵 + override 优先 + 老库不接管
 *   C  消费点接线（H2 → syncTagSelection / H4 → newFile / H5 → applyScene / H6 → askNewDoc
 *      / searchSort → renderSearchPane）+ 模板 scene 标记透传
 *   D  T-10 恢复预设：逐键删 + 全量删 + 恢复后回落矩阵值 + 面板入口
 *   E  T-09 collapse 「null 不接管、有值才应用」
 *   F  维度消费点（批 3 落的是「占位」口径：agent / officeOn / exportFormat 均零消费点）
 *      → 批 5 已按约定翻转 officeOn / exportFormat 两条（接上消费点），agent / cardTypes 仍零
 *   G  有牙自证（≥6 处，变异锚全部为本批新增字符串，无共锚）
 *
 * ★ v3.2 裁决登记（2026-10-21，主理人书面拍板）——「H2 场景默认类型」整族退役：
 *   原 C 段有 5 条行为断言（老库/显式声明 daily/project 未建键/collect 回落 + H2 消费点计数），
 *   被测对象 sceneDefaultTypeLabel() 随 REQ #2「胶囊筛选入口退役」成为**零消费点死代码**，
 *   由主理人裁决删除（不是本批私删）。**净断言数下降是判据变更的必然结果，不是删断言**：
 *     · 4 条行为断言 → 收敛为 1 条**存在性否定**（全仓 0 处引用，比「行为正确」更强：
 *       函数不存在时，任何「接回筛选」的可能性都被物理排除）
 *     · 原 H2 消费点计数 1（只剩定义）→ 0（定义也没了），变异锚从「接回 currentType」改为
 *       「插入一处定义」—— 只要有人把函数请回来，计数 0 → 1 立即翻红
 *   ★ 连带口径变更登记：v3.2 起**切场景不再收窄文档列表**（v3.1 批九「切场景不展现其他场景文档」
 *     的落点已消失，列表恒为全库）—— 这是产品裁决，门禁按新口径改判，不回退。
 *
 * 消费点现状侦察结论（批 3 开工实测，逐条对应落点）：
 *   · #type-pane 已退役；类型筛选真源 = settings.tagSelection[libId] + 内存 currentType（存 label）
 *     → H2 落点 = syncTagSelection()（切库/渲染前的唯一对齐入口）
 *   · 新建默认项真源 = newFile(parentRel, opts) → askNewDoc('', typeKey) → 模板预选
 *     → H4 落点 = newFile 的 typeKey 缺省值
 *   · 工作台视图真源 = view 变量 + setView()（现役仅 tree / list 两档；cardwall/outline 批 6）
 *     → H5 落点 = 场景视图映射后调 setView，未建视图回落 list（P-5）
 *   · 模板来源真源 = templates:list，层内字段 id/name/desc/icon/type/category/source
 *     → H6 复用「新增可选 front-matter 键 scene」承载 templateSet（不动 type 语义：type 已用于归档）
 *   · 导出真源 = doExport(kind) kind ∈ {html,pdf}，与 exportFormat 值域（md/docx）无交集
 *     → 批 3 只做出口 + 门禁钉，**不造假映射**
 *   · AI 面板无「默认专家」选择点（全仓无 aiActiveAgent/agentId 类状态）→ 出口预埋，批 5 接
 *   · officeOn 能力批 4 才有 → 出口 + 门禁钉
 *   · 搜索排序真源 = renderSearchPane（名称搜索 = flatFiles 过滤，带 mtime 字段）
 *     → searchSort 只真接 mtime；due/meetingDate/chapterOrder 批 6 建，**回落 mtime 不造假**
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_scene_diff.js）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一（v3.0 外壳批次统一修）：renderer.js 是 **CRLF**，而本仓所有跨行切片锚都写成 '\n}\n' 这种 LF 形式。
//   indexOf 在 CRLF 里永远找不到 → region() 的「找不到 end 就切到文件尾」兜底会把**后面的函数**整片框进来，
//   谓词就判到邻居代码上。实测代价：新增一个排在后面的函数，就会让前面已有的牙集体失效
//   （pristine=true/mutated=true 假绿）。统一成 LF 后切片才真的只切目标函数。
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
const M = readSrc('main.js');
const T = readSrc(path.join('templates', 'index.js'));
const RNC = codeOnly(R);

const SB = '/* V3_SCENE_DEFS_BEGIN */';
const SE = '/* V3_SCENE_DEFS_END */';
const RB = '/* V3_SCENE_RESOLVE_BEGIN */';
const RE = '/* V3_SCENE_RESOLVE_END */';
const DB = '/* V3_SCENE_DIFF_BEGIN */';
const DE = '/* V3_SCENE_DIFF_END */';

// 沙箱：SCENE 区 + RESOLVE 区 + DIFF 区；依赖全注入
function makeSandbox(src, opt) {
  const o = opt || {};
  try {
    const body = region(src, SB, SE) + '\n' + region(src, RB, RE) + '\n' + region(src, DB, DE) +
      '\nreturn { getSceneTypeKeys: getSceneTypeKeys, getSceneCardTypes: getSceneCardTypes,' +
      ' getSceneNewDefault: getSceneNewDefault, getSceneWorkbenchView: getSceneWorkbenchView,' +
      ' getSceneTemplateSet: getSceneTemplateSet, getSceneAgent: getSceneAgent,' +
      ' isOfficeEnabled: isOfficeEnabled, getSceneExportFormat: getSceneExportFormat,' +
      ' getSceneSearchSort: getSceneSearchSort, sceneTakesOver: sceneTakesOver,' +
      ' orderTemplatesForScene: orderTemplatesForScene,' +
      ' sortSearchHitsForScene: sortSearchHitsForScene, applySceneCollapse: applySceneCollapse,' +
      ' applySceneWorkbenchView: applySceneWorkbenchView, restoreScenePresets: restoreScenePresets,' +
      ' getSession: () => sessionSceneOverride, setSession: (v) => { sessionSceneOverride = v; } };';
    return new Function('settings', 'libraries', 'TYPE_DEFS', 'persist', 'applyCollapse', 'setView', body)(
      o.settings || { sceneOverrides: {} }, o.libraries || [], o.TYPE_DEFS || [],
      o.persist || (() => {}), o.applyCollapse || (() => {}), o.setView || (() => {}));
  } catch (_) { return null; }
}
const TYPES4 = [
  { key: 'diary', label: '日记' },
  { key: 'note', label: '摘抄笔记' },
  { key: 'meeting', label: '会议周报' },
  { key: 'todo', label: '待办事项' },
];
const lib = (id, scene, declared) => ({ id: id, name: '库' + id, path: '/x', scene: scene, sceneDeclared: declared !== false });

console.log('===== v3.0 批 3 门禁：场景差异接线（H2~H6 + 软差异 5 项 + 恢复预设 + collapse）=====');

// ---------- A. 取值出口层 ----------
section('A. 取值出口层：9 个维度全部只走 resolveSceneValue（禁第二套解析）');
{
  ok(R.indexOf(DB) >= 0 && R.indexOf(DE) > R.indexOf(DB), 'DIFF 标记区存在（V3_SCENE_DIFF_BEGIN/END，标记独立整行）');
  const reg = region(R, DB, DE);
  ok(reg.length > 0, 'DIFF 区体非空（codeOnly 后）', 'len=' + reg.length);
  // ★ 唯一解析入口：DIFF 区里 SCENE_DEFS.find 出现次数必须为 0（取值一律走 resolveSceneValue）
  ok((reg.match(/SCENE_DEFS\.find/g) || []).length === 0,
    '★ DIFF 区零 SCENE_DEFS.find（禁止第二套场景解析，取值只走 resolveSceneValue）',
    'n=' + (reg.match(/SCENE_DEFS\.find/g) || []).length);
  const dims = [
    ['getSceneTypeKeys', 'typeKeys'], ['getSceneCardTypes', 'cardTypes'], ['getSceneNewDefault', 'newDefault'],
    ['getSceneWorkbenchView', 'workbenchView'], ['getSceneTemplateSet', 'templateSet'],
    ['getSceneAgent', 'agent'], ['getSceneExportFormat', 'exportFormat'], ['getSceneSearchSort', 'searchSort'],
  ];
  for (const [fn, key] of dims) {
    const m = new RegExp('function ' + fn + '\\(([^)]*)\\) \\{([\\s\\S]*?)\\n\\}').exec(reg);
    ok(!!m && m[2].indexOf("'" + key + "'") >= 0,
      '★ ' + fn + '() 经 resolveSceneValue 取 ' + key, m ? '' : '未找到函数');
  }
  /* V3_S10_TOOLS_GATE_BEGIN */
  // ★ REQ-S10 ① 口径迁移：isOfficeEnabled 不再自己读 officeOn，而是 hasTool('office') 的投影。
  //   原断言是 ['isOfficeEnabled','officeOn'] 走上面那条「函数体内含字段名」的通用判据 ——
  //   现在它体内不该再出现 'officeOn'（那是要禁的第二真源），故从 dims 摘出、单独钉三层：
  //   ① getSceneTools 走 resolveSceneValue 取 'tools'（新真源）
  //   ② hasTool 是唯一谓词，内部走 getSceneTools
  //   ③ isOfficeEnabled 是 hasTool 的投影，**体内零 'officeOn'**（反向钉：不许退回自己取值）
  const mTools = new RegExp('function getSceneTools\\(([^)]*)\\) \\{([\\s\\S]*?)\\n\\}').exec(reg);
  ok(!!mTools && mTools[2].indexOf("'tools'") >= 0,
    '★ getSceneTools() 经 resolveSceneValue 取 tools（REQ-S10 ① 新真源）', mTools ? '' : '未找到函数');
  const mHasTool = new RegExp('function hasTool\\(([^)]*)\\) \\{([\\s\\S]*?)\\n\\}').exec(reg);
  ok(!!mHasTool && mHasTool[2].indexOf('getSceneTools(') >= 0,
    '★ hasTool() 内部走 getSceneTools（唯一谓词，不自建第二套取值）', mHasTool ? '' : '未找到函数');
  // ★ 注意：isOfficeEnabled 是**单行函数**，不能用上面那条跨行非贪婪正则取体
  //   （`([\s\S]*?)\n\}` 会越过它一直吃到下一个函数的 `\n}` → 误把邻居体内的 resolveSceneValue 算成它的）。
  //   故这里按行取：定位到 'function isOfficeEnabled' 所在行，只判这一行。
  const officeLine = (reg.match(/^function isOfficeEnabled[^\n]*$/m) || [''])[0];
  ok(officeLine.indexOf("hasTool(") >= 0 && officeLine.indexOf("'office'") >= 0,
    '★ isOfficeEnabled() 是 hasTool(\'office\') 的投影（officeOn 降为派生值）', officeLine || '未找到函数');
  ok(officeLine.length > 0 && officeLine.indexOf('officeOn') < 0,
    '★★ 反向钉：isOfficeEnabled 体内零 officeOn（禁止退回自己读字段 → tools/officeOn 会漂移）');
  ok(officeLine.length > 0 && officeLine.indexOf('resolveSceneValue(') < 0,
    '★★ 反向钉：isOfficeEnabled 体内零 resolveSceneValue 直调（必须经 hasTool 这一层）');
  /* V3_S10_TOOLS_GATE_END */
  ok((reg.match(/resolveSceneValue\(/g) || []).length >= 9, 'DIFF 区 resolveSceneValue 调用 ≥ 9（九维各自一次）',
    'n=' + (reg.match(/resolveSceneValue\(/g) || []).length);
}

// ---------- B. 沙箱实跑：逐格对齐矩阵 ----------
section('B. 沙箱实跑：六场景逐格对齐 §3.5.4 矩阵（H2~H6 + 软差异）');
{
  const S = { sceneOverrides: {} };
  const L = (scene, declared) => [lib('L1', scene, declared)];
  const pick = (scene, declared) => makeSandbox(R, { settings: S, libraries: L(scene, declared), TYPE_DEFS: TYPES4 });

  // H2 typeKeys（数组原样下发，不做交集裁剪——消费点自己判已建类型）
  // ★ v3.12.6（BUG-13/14）：office/project 两场景退役 → 矩阵从六格收为四格。
  const expH2 = { daily: 'diary,note,todo', collect: 'note,clip,tag',
    conference: 'minutes,action', write: 'chapter,character,setting' };
  let h2ok = true, h2bad = '';
  for (const k of Object.keys(expH2)) {
    const X = pick(k);
    const got = X ? X.getSceneTypeKeys('L1').join(',') : '沙箱失败';
    if (got !== expH2[k]) { h2ok = false; h2bad = k + '=' + got; }
  }
  ok(h2ok, '★ H2 typeKeys 四场景逐格对齐矩阵', h2bad);

  // H3 cardTypes
  //   v3.0 批 7b（REQ-2303）：矩阵三格按裁决收紧 —— 悬空键清空（悬空键 → cardTypeDef 归 custom
  //   → sceneCardPool 按 key 去重 → 整池塌成一项「其他」）。逐条理由：
  //     · project 去掉 task      —— A2 的任务是**文件结构**（里程碑→任务→交付物），不是卡片类型
  //     · conference 去掉 meeting —— meeting 已是文档类型（typeKeys 里有），占两个层级会混淆
  //     · conference 去掉 action  —— 等 B2（REQ-2401 行动项）做任务卡时再加回来
  //   空 cardTypes 仍是既有设计：回落 CARD_TYPES 全集（sceneCardPool 的 if (!pool.length) 分支）。
  //   ★ CHG-18（7b 验收裁决 1）：conference **不允许留空** —— 空的后果不是「没有卡」，而是
  //     sceneCardPool 的 `if (!pool.length)` 回落 CARD_TYPES 全集 = 把这格 H3 交还全局默认。
  //     拍板默认集：客户（外部参会方）/ 同事（内部参会人）/ 术语（行业黑话）。
  // ★ v3.12.6（BUG-13/14）：office / project 两格随场景退役移除（原 office='term,client'、project='project,colleague'）。
  const expH3 = { daily: '', collect: '',
    conference: 'client,colleague,term', write: 'character,faction,location,item' };
  let h3ok = true, h3bad = '';
  for (const k of Object.keys(expH3)) {
    const X = pick(k);
    const got = X ? X.getSceneCardTypes('L1').join(',') : '沙箱失败';
    if (got !== expH3[k]) { h3ok = false; h3bad = k + '=' + got; }
  }
  ok(h3ok, '★ H3 cardTypes 四场景逐格对齐矩阵（批 3 只取值，不建卡片 UI）', h3bad);

  // H4 newDefault
  const expH4 = { daily: 'diary', collect: 'note', conference: 'meeting', write: 'chapter' };
  let h4ok = true, h4bad = '';
  for (const k of Object.keys(expH4)) {
    const X = pick(k);
    const got = X ? X.getSceneNewDefault('L1') : '沙箱失败';
    if (got !== expH4[k]) { h4ok = false; h4bad = k + '=' + got; }
  }
  ok(h4ok, '★ H4 newDefault 四场景逐格对齐矩阵', h4bad);

  // H5 workbenchView：批 6a 两档视图真建（cardwall / outline）→ 按约翻转「回落 list」的旧断言
  // ★ v3.12.6（BUG-06）：daily 由 'list' 改为类型视图 'diary'（进场景即见日记工作台）。
  const Xc = pick('collect'), Xw = pick('write'), Xd = pick('daily');
  ok(Xc && Xc.getSceneWorkbenchView('L1') === 'cardwall', '★ H5 collect 的 cardwall → 直用 cardwall（批 6a 已建）',
    Xc ? Xc.getSceneWorkbenchView('L1') : '沙箱失败');
  ok(Xw && Xw.getSceneWorkbenchView('L1') === 'outline', '★ H5 write 的 outline → 直用 outline（批 6a 已建）',
    Xw ? Xw.getSceneWorkbenchView('L1') : '沙箱失败');
  ok(Xd && Xd.getSceneWorkbenchView('L1') === 'diary', '★ H5 daily 的 diary 直用（v3.12.6 类型视图值域）',
    Xd ? Xd.getSceneWorkbenchView('L1') : '沙箱失败');

  // H6 templateSet
  const expH6 = { daily: 'daily', collect: 'collect', conference: 'conference', write: 'write' };
  let h6ok = true, h6bad = '';
  for (const k of Object.keys(expH6)) {
    const X = pick(k);
    const got = X ? X.getSceneTemplateSet('L1') : '沙箱失败';
    if (got !== expH6[k]) { h6ok = false; h6bad = k + '=' + got; }
  }
  ok(h6ok, '★ H6 templateSet 四场景逐格对齐矩阵', h6bad);

  // 软差异：agent / officeOn / exportFormat / searchSort
  // ★ v3.12.6（BUG-13/14）：office/project 退役 → 软差异取样点换成现役场景：
  //   office 的「办公助手 / officeOn=true」由 conference 承接（会议场景是唯一带办公工具组的场景）；
  //   project 的「项目助手 / docx」由 write 承接（长篇创作是唯一的 docx 导出场景）。
  const Xo = pick('conference'), Xp = pick('write');
  ok(Xo && Xo.getSceneAgent('L1') === '会议助手', '软差异 agent 取值（conference → 会议助手）', Xo ? Xo.getSceneAgent('L1') : '沙箱失败');
  ok(Xp && Xp.getSceneAgent('L1') === '责编', '软差异 agent 取值（write → 责编）', Xp ? Xp.getSceneAgent('L1') : '沙箱失败');
  ok(Xo && Xo.isOfficeEnabled('L1') === true && Xd && Xd.isOfficeEnabled('L1') === false,
    '软差异 officeOn 取值（conference=true / daily=false）');
  ok(Xp && Xp.getSceneExportFormat('L1') === 'docx' && Xd && Xd.getSceneExportFormat('L1') === 'md',
    '软差异 exportFormat 取值（write=docx / daily=md）');
  // searchSort 值域现役三档：mtime（daily/collect）/ meetingDate（conference）/ chapterOrder（write）。
  //   ★ SCENE_SEARCH_SORT_OK 现役只有 'mtime' —— 未建排序键一律回落 mtime（不造假排序）。
  //   原断言钉的 project.due 已随场景退役，取样点换成 write 的 chapterOrder（同为未建键）。
  ok(Xp && Xp.getSceneSearchSort('L1') === 'mtime',
    '★ 软差异 searchSort：write 的 chapterOrder 未建 → 回落 mtime（不造假排序）',
    Xp ? Xp.getSceneSearchSort('L1') : '沙箱失败');
  ok(Xd && Xd.getSceneSearchSort('L1') === 'mtime', '软差异 searchSort：daily 的 mtime 直用');
}

// ---------- C. override 优先 / 老库不接管 ----------
section('C. override 优先（场景碰不到用户手改）+ 老库不接管（D-76 口径）');
{
  // ★ override 只存「值域内的合法值」（normalizeSceneValue 白名单）——测试数据必须取值域内，
  //   否则被归一剔除（这正是 T-03 的设计：脏 override 存不进）。值域见 SCENE_DEFS 全表展平。
  // ★ v3.12.6（BUG-13/14）：override 取样值必须仍在值域内 —— 原 '项目助手'（project 专属）随场景退役
  //   掉出白名单，会被 normalizeSceneValue 当脏值剔除，改用现役 '责编'（write 的 agent）。
  const S = { sceneOverrides: { L1: { typeKeys: 'chapter', agent: '责编', newDefault: 'meeting' } } };
  const X = makeSandbox(R, { settings: S, libraries: [lib('L1', 'daily')], TYPE_DEFS: TYPES4 });
  ok(X && X.getSceneTypeKeys('L1').join(',') === 'chapter',
    '★ override 优先：typeKeys 被改成 chapter（daily 的 diary,note,todo 不覆盖）',
    X ? X.getSceneTypeKeys('L1').join(',') : '沙箱失败');
  ok(X && X.getSceneAgent('L1') === '责编', '★ override 优先：agent 被改成责编（daily 的记录助手不覆盖）',
    X ? X.getSceneAgent('L1') : '沙箱失败');
  ok(X && X.getSceneNewDefault('L1') === 'meeting', '★ override 优先：newDefault 被改成 meeting（daily 的 diary 不覆盖）',
    X ? X.getSceneNewDefault('L1') : '沙箱失败');
  ok(X && X.getSceneWorkbenchView('L1') === 'diary', 'override 未涉维度仍取场景值（workbenchView = daily 的 diary）',
    X ? X.getSceneWorkbenchView('L1') : '沙箱失败');

  const Xold = makeSandbox(R, { settings: { sceneOverrides: {} }, libraries: [lib('L1', 'daily', false)], TYPE_DEFS: TYPES4 });
  ok(Xold && Xold.sceneTakesOver('L1') === false, '★ 老库（sceneDeclared=false）→ sceneTakesOver 为 false（界面层不接管）');
  const Xnew = makeSandbox(R, { settings: { sceneOverrides: {} }, libraries: [lib('L1', 'daily', true)], TYPE_DEFS: TYPES4 });
  ok(Xnew && Xnew.sceneTakesOver('L1') === true, '新库（sceneDeclared=true）→ sceneTakesOver 为 true');
  // ★ v3.2 裁决（文件头已登记）：sceneDefaultTypeLabel 整族退役。
  //   原 4 条行为断言（老库空 / daily=日记 / project 未建键空 / collect=摘抄笔记）被测对象已删除，
  //   收敛为 1 条**存在性否定** —— 比「行为正确」更强：函数不存在，「接回筛选」在物理上不可能。
  ok((RNC.match(/sceneDefaultTypeLabel/g) || []).length === 0,
    '★ H2 真源已删除：sceneDefaultTypeLabel 全仓 0 处引用（原 4 条行为断言改为存在性否定）',
    'n=' + (RNC.match(/sceneDefaultTypeLabel/g) || []).length);
}

// ---------- D. 消费点接线 ----------
section('D. 消费点接线（每个维度落到已存在的真源）');
{
  // H2 → 消费点（★ v3.2 REQ #2 口径变更 + v3.2 裁决：真源本身删除）
  //   原判据：「syncTagSelection 调 sceneDefaultTypeLabel（无记忆时用场景默认）」+「以 tagSelection 记忆为最高优先」。
  //   这两条随「列表内类型筛选」整族退役而失效 —— 胶囊是它的**唯一可见入口**，入口删了还留着筛选
  //   = 看不见的筛子把列表收窄（跨启动恢复更隐蔽）。
  //   v3.2 裁决后判据再升一档：不只是「零消费」，而是**零定义** —— 函数已删，全仓 0 处引用。
  {
    const refs = (RNC.match(/sceneDefaultTypeLabel/g) || []).length;
    ok(refs === 0, '★ H2 消费点与真源双退役：sceneDefaultTypeLabel 全仓 0 处引用（列表恒为全库，不再被场景收窄）', 'n=' + refs);
    ok(!/settings\.tagSelection/.test(RNC), '★ 类型记忆 settings.tagSelection 零引用（胶囊退役后不得留跨启动幽灵筛选）');
    ok(!/function syncTagSelection\(/.test(RNC), '★ syncTagSelection（切库恢复筛选的唯一入口）已删除');
  }

  // H4 → newFile 的 typeKey 缺省
  const nf = region(R, 'async function newFile(parentRel, opts) {', '\n}\n');
  ok(/getSceneNewDefault\(/.test(nf), '★ H4 落点：newFile 的 typeKey 缺省取 getSceneNewDefault');
  ok(/opts && opts\.typeKey/.test(nf), 'H4 显式 typeKey 仍优先（场景只兜缺省值）');

  // H5 → applyScene 内应用
  const wb = region(R, '/* V3_SCENE_SWITCH_BEGIN */', '/* V3_SCENE_SWITCH_END */');
  ok(/applySceneWorkbenchView\(/.test(wb), '★ H5 落点：applyScene 内调 applySceneWorkbenchView（切场景/切库统一收口）');
  ok(/sceneTakesOver\(/.test(region(R, DB, DE)), 'DIFF 区自带 sceneTakesOver 唯一实现（老库判据单点）');

  // H6 → askNewDoc 模板排序
  const an = region(R, 'function askNewDoc(defaultName, presetType) {', '\n}\n');
  ok(/orderTemplatesForScene\(/.test(an), '★ H6 落点：askNewDoc 用 orderTemplatesForScene 排模板（同场景置顶）');
  ok(/tpl-scene/.test(an), 'H6 同场景模板有可视化标记（.tpl-scene）');
  // ---- v3.2 REQ #6：新建文档弹窗加宽到 L 档 + 模板按档分组 ----
  //   原状：wide(560px) × 2 列，8 个 AI 文档模板与内容模板混排，用户找不到「本场景的起点」。
  //   新契约（四条，都是可机判的结构断言）：
  ok(/size: 'l'/.test(an) && !/wide: true/.test(an),
    '★ v3.2 REQ #6：新建文档弹窗走 L 档(800px)，不再用 wide(560px) 历史窄档（两套宽度来源只留一套）');
  ok(/title: '本场景模板'/.test(an) && /title: '内容模板'/.test(an) && /title: 'AI 文档'/.test(an),
    '★ v3.2 REQ #6：模板三分档标题齐备（本场景模板 / 内容模板 / AI 文档）');
  ok(an.indexOf("title: '本场景模板'") < an.indexOf("title: '内容模板'")
    && an.indexOf("title: '内容模板'") < an.indexOf("title: 'AI 文档'"),
    '★ 档序固定：本场景 → 内容 → AI 文档（与「先给本场景的起点、再给通用内容、最后给 AI 结构化文件」一致）');
  ok(/t\.category === 'ai-doc'/.test(an) && /else buckets\.content\.push\(t\);/.test(an),
    '★ 分档判据：① 场景命中优先，②③ 按 category 互斥且 else 兜底 —— 每张模板必落一档，不重不漏');
  ok(/settings\.lastTemplate/.test(an) && /picked === t\.id \? ' active' : ''/.test(an),
    '★ 反向钉：settings.lastTemplate 记忆与模板卡 active 态不动（重构分组不得吃掉选中记忆）');

  // CSS 侧：3 列栅格 + 三档容器 + 模板区自滚动
  //   ★ 本门禁此前不读 styles.css（S 在下方是各段 sandbox 的 settings 变量），故就地起一个切片。
  const tplCss = region(readSrc('styles.css'), '/* ---------- 模板选择器 ---------- */', '.tpl-card {');
  ok(/\.tpl-grid \{[^}]*grid-template-columns: repeat\(3, minmax\(0, 1fr\)\)/.test(tplCss),
    '★ v3.2 REQ #6：.tpl-grid 改 3 列（800px 内宽下每列 ≈240px，2 列会空出半个卡位）');
  ok(/\.tpl-groups \{[^}]*display: flex/.test(tplCss) && /\.tpl-group-title \{/.test(tplCss),
    'v3.2 REQ #6：.tpl-groups（档纵排）+ .tpl-group-title（档标题）样式就位');
  ok(/\.tpl-picker \.tpl-groups \{[^}]*max-height: 58vh;[^}]*overflow-y: auto/.test(tplCss),
    '★ v3.2 REQ #6：滚动边界收在模板区（58vh），标题输入框与归档提示常驻可见');

  // H6 数据链：模板 scene 字段透传
  ok(/SCALAR_KEYS = \[[^\]]*'scene'/.test(T), '★ 模板 front-matter 支持可选键 scene（SCALAR_KEYS 含 scene）');
  ok(/scene: t\.scene \|\| ''/.test(T), '★ templates:list 透传 scene（缺省空串，旧模板零改动兼容）');
  ok(/scene: meta\.scene \|\| ''/.test(T) || /scene: meta\.scene/.test(T), 'templateFromFile 从 front-matter 取 scene');
  ok((M.match(/\n    scene: '(daily|collect|office|project|conference|write)',/g) || []).length >= 5,
    '★ 内置内容模板补 scene 标记（≥5 套，按「模板内容 → 场景」映射）',
    'n=' + (M.match(/\n    scene: '(daily|collect|office|project|conference|write)',/g) || []).length);

  // searchSort → renderSearchPane
  const sp = region(R, 'function renderSearchPane() {', '\n}\n');
  ok(/sortSearchHitsForScene\(/.test(sp), '★ searchSort 落点：renderSearchPane 名称结果按场景排序（未建键回落 mtime）');
}

// ---------- E. 恢复预设（T-10） ----------
section('E. T-10 恢复预设：逐键删 + 全量删 + 回落矩阵值 + 面板入口');
{
  const reg = region(R, DB, DE);
  ok(/function restoreScenePresets\(/.test(reg), 'restoreScenePresets() 定义在 DIFF 区（取值/恢复同源）');
  const fn = region(R, 'function restoreScenePresets(', '\n}\n');
  ok(/delete/.test(fn), '★ 恢复 = 逐键 delete（不是整体置空对象，避免误删其它库）');
  ok(/persist\(/.test(fn), '★ 恢复后 persist 落盘（唯一写盘链路）');
  ok(/sceneOverrides/.test(fn), '恢复作用于 settings.sceneOverrides');

  // 沙箱实跑：逐键删 + 全量删
  const S = { sceneOverrides: { L1: { newDefault: 'todo', agent: '办公助手' }, L2: { agent: '项目助手' } } };
  const X = makeSandbox(R, { settings: S, libraries: [lib('L1', 'daily', true), lib('L2', 'project', true)], TYPE_DEFS: TYPES4 });
  ok(X && S.sceneOverrides.L1 && Object.keys(S.sceneOverrides.L1).length === 2, '前置：L1 两条 override');
  if (X) X.restoreScenePresets('L1', ['agent']); // 逐键
  ok(S.sceneOverrides.L1 && !S.sceneOverrides.L1.agent && S.sceneOverrides.L1.newDefault === 'todo',
    '★ 逐键恢复：只删指定维度，其余保留', JSON.stringify(S.sceneOverrides.L1));
  if (X) X.restoreScenePresets('L1'); // 全量
  ok(!S.sceneOverrides.L1, '★ 全量恢复：该库条目整条删除（不残留空对象）', JSON.stringify(S.sceneOverrides.L1));
  ok(S.sceneOverrides.L2 && S.sceneOverrides.L2.agent === '项目助手', '★ 恢复只影响目标库（L2 原样保留）');
  ok(X && X.getSceneAgent('L1') === '记录助手', '★ 全量恢复后回落矩阵值（daily 的 agent = 记录助手）',
    X ? X.getSceneAgent('L1') : '沙箱失败');

  // 面板入口
  const wb = region(R, '/* V3_SCENE_SWITCH_BEGIN */', '/* V3_SCENE_SWITCH_END */');
  ok(/scene-reset-presets/.test(wb), '★ 面板底部「恢复预设」入口（.scene-reset-presets）');
  ok(/恢复预设/.test(wb), '入口文案 = 「恢复预设」');
}

// ---------- F. collapse：null 不接管 ----------
section('F. T-09 collapse：null 不接管（四场景值均为 null，不编默认折叠位）');
{
  const reg = region(R, DB, DE);
  ok(/function applySceneCollapse\(/.test(reg), 'applySceneCollapse() 定义在 DIFF 区');
  let called = 0;
  const S = { sceneOverrides: {} };
  const X = makeSandbox(R, {
    settings: S, libraries: [lib('L1', 'daily', true)], TYPE_DEFS: TYPES4,
    applyCollapse: () => { called++; },
  });
  if (X) X.applySceneCollapse('L1');
  ok(called === 0, '★ collapse 全为 null → 不调用 applyCollapse（不接管用户当前折叠态）', 'called=' + called);
  // 有值才应用（机制验证：collapse 值域现役为空集 → 用 explicitValue 入参下发，见 DIFF 区注释）
  const S2 = { sceneOverrides: {} };
  let applied = null;
  const X2 = makeSandbox(R, {
    settings: S2, libraries: [lib('L1', 'daily', true)], TYPE_DEFS: TYPES4,
    applyCollapse: () => { applied = 'called'; },
  });
  if (X2) X2.applySceneCollapse('L1', 2);
  ok(applied === 'called', '★ 有 collapse 值 → 应用（机制在位；母表填值后无需改本函数）', String(applied));

  // 四场景 collapse 值必须仍全为 null（母表未拍板前禁止编默认值）
  // ★ v3.12.6（BUG-13/14）：office/project 退役 → 现役四格。
  const nNull = (region(R, SB, SE).match(/collapse: null/g) || []).length;
  ok(nNull === 4, '★ 四场景 collapse 仍全为 null（批 1 母表口径，未经拍板不得填值）', 'n=' + nNull);
}

// ---------- G. 未建维度只做出口，不造空转 ----------
section('G. 维度消费点：四维全部已接（officeOn / exportFormat 批 5；agent / cardTypes 批 6a）');
{
  const cnt = (name) => (RNC.match(new RegExp(name + '\\(', 'g')) || []).length
    - (RNC.match(new RegExp('function ' + name + '\\(', 'g')) || []).length;
  // v3.0 批 6a：占位断言按约翻转 —— agent 在批 6a 接上消费点（AI 面板默认专家）。
  //   ★ 必须落在真取值上：renderAiAgentSel 里「用户没选过」时才取场景默认，且只落内存不写 settings，
  //     不抢用户显式选择（不许为凑数写一次不生效的取值）。
  ok(cnt('getSceneAgent') >= 1, '★ getSceneAgent 已接消费点（批 6a：AI 面板默认专家 —— 未选过时跟随场景，不写 settings）',
    'n=' + cnt('getSceneAgent'));
  // v3.0 批 5：占位断言按约翻转 —— officeOn / exportFormat 两维在批 5 接上消费点
  //   （批次约定见本文件头 F 段：批 4/5 接）。此处由「=== 0」改为「已接且落点对」。
  ok(cnt('isOfficeEnabled') >= 3, '★ isOfficeEnabled 已接消费点（批 5：右键导入 + 导出整组 + 面板 visible 谓词）',
    'n=' + cnt('isOfficeEnabled'));
  ok(cnt('getSceneExportFormat') >= 1, '★ getSceneExportFormat 已接消费点（批 5：officeExportDefault 取默认项，不硬映射 doExport）',
    'n=' + cnt('getSceneExportFormat'));
  // v3.0 批 6a：同上 —— cardTypes 接在「新建卡片」面板的类型池（sceneCardPool），
  //   值经 cardTypeDef 归一（批 1 母表的 location → 地点/place，不会漏成未注册键）。
  ok(cnt('getSceneCardTypes') >= 1, '★ getSceneCardTypes 已接消费点（批 6a：新建卡片面板类型池，location→地点 归一）',
    'n=' + cnt('getSceneCardTypes'));
}

// ---------- H. 有牙自证 ----------
section('H. 有牙自证（变异锚全部为本批新增字符串，无共锚）');
{
  // 1 唯一解析入口：DIFF 区插一处 SCENE_DEFS.find
  hasTeeth('DIFF 区零 SCENE_DEFS.find',
    (s) => (region(s, DB, DE).match(/SCENE_DEFS\.find/g) || []).length === 0,
    R, repAll(R, 'function getSceneTypeKeys(libId) {', 'function getSceneTypeKeys(libId) { const _x = SCENE_DEFS.find((s) => s.key === "daily");'));
  // 2 视图回落兜底（批 6a 起 cardwall/outline 已建 → 牙改钉「表里没有/值未注册时仍回落 list」的兜底本身，
  //   回落机制不许因为四档都建好就整个废掉：将来场景加新 workbenchView 值而视图没跟上，宁可给列表也不能白屏）
  hasTeeth('未注册 workbenchView 回落 list',
    (s) => /SCENE_VIEW_FALLBACK\[resolveSceneValue\(libId, 'workbenchView'\)\] \|\| 'list'/.test(region(s, DB, DE)),
    R, repAll(R, "SCENE_VIEW_FALLBACK[resolveSceneValue(libId, 'workbenchView')] || 'list'",
      "SCENE_VIEW_FALLBACK[resolveSceneValue(libId, 'workbenchView')]"));
  // 3 searchSort 未建键回落
  hasTeeth('searchSort 未建键回落 mtime',
    (s) => /SCENE_SEARCH_SORT_OK\.indexOf\(v\) >= 0 \? v : 'mtime'/.test(region(s, DB, DE)),
    R, repAll(R, "SCENE_SEARCH_SORT_OK.indexOf(v) >= 0 ? v : 'mtime'", "SCENE_SEARCH_SORT_OK.indexOf(v) >= 0 ? v : 'due'"));
  // 4 老库不接管
  hasTeeth('老库判据 sceneDeclared === true',
    (s) => /sceneDeclared === true/.test(region(s, DB, DE)),
    R, repAll(R, 'sceneDeclared === true', 'scene !== null'));
  // 5 collapse null 不接管
  hasTeeth('collapse null 直接 return',
    (s) => /if \(v === null \|\| v === undefined\) return;/.test(region(s, DB, DE)),
    R, repAll(R, 'if (v === null || v === undefined) return;', 'if (false) return;'));
  // 6 恢复预设逐键 delete
  hasTeeth('恢复预设逐键 delete',
    (s) => /delete\s+m\[k\]/.test(region(s, DB, DE)),
    R, repAll(R, 'delete m[k];', 'void 0;'));
  // 7 H2 真源（★ v3.2 裁决反向钉）：sceneDefaultTypeLabel 全仓 0 处引用。
  //   变异 = 把函数定义插回去（哪怕只有一行空实现）→ 计数 0 → 1 → 必红。
  //   这是「删除死代码」类裁决的标准有牙形态：被删对象一旦复活，门禁立刻咬住。
  hasTeeth('H2 真源已删除（sceneDefaultTypeLabel 零引用）',
    (s) => ((s.match(/sceneDefaultTypeLabel/g) || []).length === 0),
    R, repAll(R, '// H6：同场景模板置顶',
      'function sceneDefaultTypeLabel(libId) { return \'\'; }\n// H6：同场景模板置顶'));
  // 8 模板 scene 透传
  hasTeeth('templates:list 透传 scene',
    (s) => /scene: t\.scene \|\| ''/.test(s),
    T, repAll(T, "scene: t.scene || '',", ''));

  /* V3_S10_TOOLS_TEETH_BEGIN */
  // 9 ★ REQ-S10 ①：工具组脏值过滤（tools 里塞非法 key → 不许原样生效）
  //   原样：getSceneTools 有 SCENE_TOOL_KEYS.indexOf 白名单 → PASS
  //   变异：把白名单判据去掉（accept 一切）→ FAIL
  hasTeeth('REQ-S10 getSceneTools 过滤非法工具组 key',
    (s) => /SCENE_TOOL_KEYS\.indexOf\(t\) >= 0/.test(region(s, DB, DE)),
    R, repAll(R, 'if (SCENE_TOOL_KEYS.indexOf(t) >= 0 && out.indexOf(t) < 0) out.push(t);',
      'if (out.indexOf(t) < 0) out.push(t);'));
  // 10 ★ REQ-S10 ①：isOfficeEnabled 必须是 hasTool 的投影（变异：退回自己读 officeOn → FAIL）
  //   ★ 这条钉的是**漂移**：那两处都读得到正确值，但一个读 tools 一个读 officeOn，
  //     将来只改一处就静默不一致 —— 正是本升格要消灭的东西。
  hasTeeth('REQ-S10 isOfficeEnabled 是 hasTool 投影',
    (s) => {
      const line = (region(s, DB, DE).match(/^function isOfficeEnabled[^\n]*$/m) || [''])[0];
      return line.indexOf('hasTool(') >= 0 && line.indexOf('officeOn') < 0;
    },
    R, repAll(R, "function isOfficeEnabled(libId) { return hasTool(libId, 'office'); }",
      "function isOfficeEnabled(libId) { return resolveSceneValue(libId, 'officeOn') === true; }"));
  /* V3_S10_TOOLS_TEETH_END */
}

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
