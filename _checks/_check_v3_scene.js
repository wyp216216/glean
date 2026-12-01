/* ============================================================================
 * _check_v3_scene.js —— v3.0.0 批 1「场景地基」T-01 专项门禁（REQ-2001 SCENE_DEFS）
 *
 * 覆盖（对应开工包批 1 T-01 验收标准）：
 *   A  落点与切片安全（避开 _check_v27.js:251 的 TYPE_DEFS→function typeDef 切片区间；
 *      全文 `key: '` 计数收紧钉 = TYPE_DEFS 4 + SCENE_DEFS 6）
 *   B  枚举数 === 4（v3.12.6 砍 office/project）+ 每场景字段键集精确（18 字段、顺序敏感）+ key 禁用四值
 *      （diary/note/meeting/todo，_check_v29.js:204 全文件计数的镜像守）
 *   C  值域对齐基线 §3.5.4 差异矩阵 + 批 1 拍板：
 *      workbenchView ∈ tree/list/cardwall/outline（P-5：时间线/看板砍掉暂存 'list'）；
 *      theme 只从既有 18 套 THEMES 取值（书卷→paper / 清晰→zhi / 墨迹→mo）；
 *      railOrder ⊆ 11 标签池（批 7c：8 → 11）、railHidden = 池 − railOrder（精确补集）；officeOn/exportFormat/searchSort 逐格
 *   D  白名单归一 normalizeSceneKey / normalizeSceneValue 存在且行为正确
 *      （照 settings.sideTab 的 RAIL_TABS.some 范式；四值撞名 / 非法值 → 'daily'，边界 8）
 *   E  命名铁律（基线 §3.9）：family 仅作展示字段、六场景平铺无嵌套层级
 *   F  有牙自证（6 处，原样 PASS / 变异 FAIL；变异锚全部为本批新增字符串，
 *      不与既有 68 门禁任何 repAll 锚重复 —— 共锚红线，_check_audit_coanchor.js 兜底）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_scene.js）。
 *   切片用 V3_SCENE_DEFS_BEGIN / END 块注释标记区（标记独立整行）；区体一律 codeOnly。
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
// ★ 变异全局替换（String.replace 只替首处，新增同款字符串会让旧牙静默失效）
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
// 切片：标记区 + 状态机版剥注释（与 _check_v219_b8.js 同款）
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
// 18 字段（顺序敏感，与基线 §3.5.4 差异矩阵 + 批 1 任务书字段清单一致）
// ★ v3.0 外壳批次（REQ-S10 ①）口径迁移：17 → 18，新增 `tools`（场景工具组数组）。
//   ★ 位置在 `theme` 之后、`officeOn` 之前 —— 因为 tools 是 officeOn 的**真源**（officeOn 由它推出），
//     读代码时「因 → 果」顺序顺；
//   ★ 这是**收紧**不是放松：字段总数从 17 变 18，键集断言强度不变（仍然顺序敏感、精确相等）。
const FIELDS = ['key', 'label', 'family', 'railOrder', 'railHidden', 'defaultTab', 'typeKeys',
  'cardTypes', 'newDefault', 'workbenchView', 'templateSet', 'agent', 'theme', 'tools',
  'officeOn', 'exportFormat', 'searchSort', 'collapse'];
const FOUR = ['diary', 'note', 'meeting', 'todo']; // ★ 场景 key 禁用四值（TYPE_DEFS 内容视图真源）

// 把标记区源码 eval 成活对象（区体自包含：SCENE_DEFS + 两个归一函数，无外部引用）。
// ★ 实现缺失/语法坏时返回 null（红灯态仍要跑完全部断言并归入 fail，不许异常中断门禁本身）。
function evalScene(src) {
  try {
    const reg = region(src, SB, SE);
    const fn = new Function(reg +
      '\nreturn { SCENE_DEFS: SCENE_DEFS, normalizeSceneKey: normalizeSceneKey, normalizeSceneValue: normalizeSceneValue };');
    return fn();
  } catch (_) { return null; }
}

console.log('===== v3.0 批 1 T-01 门禁：SCENE_DEFS 六场景常量 =====');

// ---------- A. 落点与切片安全 ----------
section('A. 落点与切片安全');
{
  const iB = R.indexOf(SB);
  const iE = R.indexOf(SE);
  ok(iB >= 0 && iE > iB, 'SCENE_DEFS 标记区存在（V3_SCENE_DEFS_BEGIN/END，标记独立整行）');
  const reg = region(R, SB, SE);
  ok(reg.length > 0, 'SCENE_DEFS 区体非空（codeOnly 后）', 'len=' + reg.length);
  // _check_v27.js:251 切片端点 = R.indexOf('function typeDef')；SCENE_DEFS 必须落在它之后
  ok(R.indexOf('const SCENE_DEFS') > R.indexOf('function typeDef'),
    '★ SCENE_DEFS 落在 function typeDef 之后（避开 _check_v27.js:251 切片区间）');
  // 全文 `key: '` 收紧钉：TYPE_DEFS 4 + SCENE_DEFS 6 + SCENE_FAMILIES 3（批 2 三族）= 37
  //   ★ 批 6a 设定卡白名单：CARD_TYPES 7 类（character/faction/place/item/system/event/custom）
  //     + CARD_TYPE_CUSTOM 单例（custom 兜底对象）= 8 → 37 + 8 = 45。
  //   ★ 批 6c 投稿目标（REQ-2216/2217）：SUB_CARD_KINDS 五分类 5
  //     + SUB_RULE_KEYS 七类格式规则 7 + 清单条目形状 `{ key: '', … }` 1
  //     + 清单「最终文件名」行 `{ key: 'fileNameFinal', … }` 1 = 14 → 45 + 14 = 59。
  //     （这两张表是**数据不是分支**，正是 D5「零 kind 硬编码」的前提；数错就是漏表）
  //   （口径收紧不变：新增合法 key 对象须同步本数，防止「key 误增」被静默吞掉）
  //   ★ 批 7b（REQ-2303）工作族 6 类落进 CARD_TYPES：character/faction/place/item/system/event 之后、
  //     custom 之前 → CARD_TYPES 7 → 13，总数 59 → 65（+6，**纯新增**，无一处 key 对象被合并或删除）。
  //     ★ 口径诚实说明：上面那串是「批 6a 以来的增量台账」而不是全量拆解（全量 59 里另有若干
  //       历史区的 key 对象未逐项列出）。本批只按**增量口径**收紧：59 + 6 = 65，牙 F1 钉顺序、
  //       本数钉条数，两条一起才能挡住「加了一类却改了另一类」。
  //   （口径收紧不变：新增合法 key 对象须同步本数，防止「key 误增」被静默吞掉）
  // ★ 批 7c：65 → 67（REPORT_RANGES 两个区间档各带一个 key: '）；增量台账：59 → +6（7b CARD_TYPES）→ +2（7c 区间档）
  // ★ 批 8c（REQ-2308 / D-63）：67 → 68（REPORT_RANGES 改自然周后多一档 `lastweek`，共 3 档）。
  //   ★ 口径说明：`reportEmptyHint` 返回的 `nextKey: 'lastweek'` **不计入** —— 本钉的正则是小写
  //     `key: '`，`nextKey` 的 K 是大写，天然不命中（口径收紧不变：新增含小写 key 的对象必须同步本数）。
  // ★ 批 9a（REQ-2501~2509 / 裁决 B9-1~B9-3）：68 → 78（+10，纯新增，无一处已有 key 对象被合并或删除）。
  //   增量拆解：① CARD_TYPES 追加分镜 1（`{ key: 'storyboard', … }`）；
  //             ② V3_STORYBOARD 区四槽位表 SB_SLOT_DEFS 4（shot/motion/sound/ending）；
  //             ③ 适配器注册表 ADAPTERS 5（h3/sora/seedance/kling/image，每个对象一个 key）。
  //   ★ 口径说明：`sbSlotPlan` 里过滤用的是 `SB_SLOT_KEYS`（派生常量），不新增字面 `key: '`，故不计入。
  // ★ 批 10（REQ-3003 / D-59）：78 → **78**（零增量，不是「没量」）：
  //   自建场景区 V3_SCENE_CUSTOM 的条目一律**赋值式构造**（`def.key = key`），刻意不写 `key: '` 字面量
  //   —— 否则本钉分不清「内置表多了一条」还是「自建条目被写进了常量区」。`SCENE_KEY_FORBIDDEN`
  //   是字符串数组（无 `key: '` 前缀），不计入；四值计数钉仍 === 4（TYPE_DEFS 真源独占）。
  // ★ v3.1 批次二（REQ #12）：78 → **86**（+8 = STUDIO_PAGES 八个固定分页各一个 `key: '`）。
  //   增量台账：59 → 65（7b CARD_TYPES 6）→ 67（7c 区间档 2）→ 68（8c 上周 1）→ 78（9a 分镜 1 + 槽位 4 + 适配器 5）
  //   → 86（v3.1 #12 工作台分页 8）。批 10 仍是 78（零增量，理由见上）。
  // ★ v3.2 REQ #2：86 → **85**（-1）。来源：renderTypeChips 退役，其「全部」胶囊条目
  //   `{ key: '', label: '全部', count: items.length }` 一并删除 —— 该字面量与场景维度无关，
  //   属同形命中（本钉是全仓计数，不区分对象归属）。**不是**场景表少了一条（B 段枚举 / 字段键集钉仍全绿）。
  // ★ v3.2 REQ #6：85 → **88**（+3）。来源：新建文档弹窗模板三分档的分档表
  //   `{ key: 'scene' | 'content' | 'ai', title: … }` 三条 —— 三个「档」键，与场景维度无关，
  //   属同形命中（本钉是全仓计数，不区分对象归属）。**不是**场景表多了三条
  //   （B 段枚举数 / 字段键集 / 四值计数钉仍全绿）。四值钉仍 === 4，未被本批影响。
  // ★ v3.5 设置入口收敛：88 → **91**（+3）。来源：统一设置弹窗 SETTINGS_PAGES 三页
  //   `{ key: 'ai' | 'sync' | 'cloud', label: … }` —— 三个「页」键，与场景维度无关，属同形命中。
  // ★ v3.5 #4 自定义模板：94 → **95**（+1）。模板选择器 renderGroups 的分档表多一档
  //   `{ key: 'mine', title: '我的模板', … }`（与既有 scene/content/ai 三档同形）。
  //   仍是同形命中、与场景维度无关；收紧钉口径不变（多一处少一处都红）。
  // v3.10（迭代 #1）：设置中心新增「功能存储目录」页（SETTINGS_NAV 一项）→ 100 → 101
  // v3.12.6（BUG-13/14）：office/project 两场景退役 → SCENE_DEFS 少两处 key: ' → 101 → 99
  // v3.12.7（第三轮 #1）：SETTINGS_NAV「场景与模板」项退役 → 99 → 98
  // v3.15.1（若云老师第 4 条）：设置中心新增「关于」页（SETTINGS_NAV 项）→ 99 → 100
  // v3.76.0（若云老师：功能栏图标要能自定义显隐）：设置中心新增「侧栏图标」页（SETTINGS_NAV 一项，
  //   key: 'rail'）→ 101 → 102。仍是同形命中、与场景维度无关；B 段枚举/字段键集/四值钉不受影响。
  ok((RNC.match(/key: '/g) || []).length === 102,
    '★ 全文 key: \u0027 计数 === 102（批 6c 收口 59 + 7b CARD_TYPES 6 类 + 7c REPORT_RANGES 2 档 + 8c 上周 1 档'
    + ' + 9a 分镜 1 + 槽位表 4 + 适配器 5 + v3.1 #12 工作台分页 8；v3.2 REQ #2 -1（类型胶囊退役）'
    + ' + v3.2 REQ #6 +3（模板三分档的分档表）+ v3.5 设置壳 SETTINGS_NAV 六页 +6-3'
    + ' + v3.5 #4 模板选择器「我的模板」档 +1；v3.5 日记批 DIARY_TPL_PRESETS 三预设 +3；v3.6 R3 设置中心备份页 +1（SETTINGS_NAV「备份与恢复」项）；v3.9.5 设置中心诊断日志页 +1；v3.10 设置中心功能存储目录页 +1（SETTINGS_NAV「功能存储目录」项）；v3.15.1 设置中心关于页 +1（SETTINGS_NAV「关于」项）；v3.29.1 设置壳 TABS 增「图床」页 +1；v3.76.0 设置中心侧栏图标页 +1（SETTINGS_NAV「侧栏图标」项）；增量台账见上行注释，收紧钉）',
    'n=' + (RNC.match(/key: '/g) || []).length);
}

// ---------- B. 枚举与字段键集 ----------
section('B. 枚举数 === 4 + 字段键集精确 + key 禁用四值（v3.12.6 场景 6→4）');
{
  const X = evalScene(R);
  const S = X && X.SCENE_DEFS;
  ok(S && S.length === 4, '★ 枚举数 === 4（v3.12.6 砍 office/project）', S ? 'n=' + S.length : '区体缺失或语法坏');
  ok(S && S.map((s) => s.key).join(',') === 'daily,collect,conference,write',
    '★ 四键 = daily/collect/conference/write（v3.12.6 砍 office/project；禁用 meeting，改用 conference）');
  ok(S && S.every((s) => Object.keys(s).join(',') === FIELDS.join(',')),
    '★ 每场景字段键集精确 18 项且顺序一致');
  ok(S && S.every((s) => FOUR.indexOf(s.key) < 0), '★ 场景 key 不含 diary/note/meeting/todo 四值');
  ok((RNC.match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4,
    '★ 全文 key: \u0027(diary|note|meeting|todo) 计数仍 === 4（TYPE_DEFS 真源独占）');
  ok(S && S.map((s) => s.label).join(',') === '日常记录,素材收集,会议跟踪,长篇创作',
    '★ 四场景中文名与基线矩阵列头逐格一致（v3.12.6 砍通用办公/项目管理）');
}

// ---------- C. 值域（基线 §3.5.4 差异矩阵 + 批 1 拍板） ----------
section('C. 值域：workbenchView / theme / rail / officeOn / exportFormat / searchSort');
{
  const X = evalScene(R);
  const S = (X && X.SCENE_DEFS) || [];
  const have = S.length === 4;
  ok(have, '四场景可实例化（C 段前置；v3.12.6 前 6）');
  const byKey = {};
  for (const s of (S || [])) byKey[s.key] = s;
  // C1 工作台默认视图（P-5 裁决：时间线/看板砍掉 → 暂存 list；cardwall/outline 批 6 建成后接线）
  // v3.12.6（BUG-06/07）：值域扩入类型视图 diary/todo/meeting —— 场景进入即见工作台
  ok(have && S.every((s) => ['tree', 'list', 'cardwall', 'outline', 'diary', 'todo', 'meeting'].indexOf(s.workbenchView) >= 0),
    '★ workbenchView 值域 ⊆ tree/list/cardwall/outline/diary/todo/meeting（H5 裁决 + v3.12.6 扩入类型视图）');
  ok(have && byKey.daily.workbenchView === 'diary' && byKey.collect.workbenchView === 'cardwall'
    && byKey.conference.workbenchView === 'meeting' && byKey.write.workbenchView === 'outline',
    '★ 四场景 workbenchView 逐格对齐矩阵（v3.12.6：daily→diary / conference→meeting，BUG-06/12）');
  // C2 主题只从既有 18 套 THEMES 取值
  const th = (R.match(/const THEMES = \[([\s\S]*?)\n\];/) || ['', ''])[1];
  const THEME_IDS = [];
  let m; const reT = /id: '([^']+)'/g;
  while ((m = reT.exec(th))) THEME_IDS.push(m[1]);
  ok(THEME_IDS.length === 18, 'THEMES 提取自洽（18 套）', 'n=' + THEME_IDS.length);
  ok(have && S.every((s) => THEME_IDS.indexOf(s.theme) >= 0),
    '★ 每场景 theme ∈ 既有 18 套 THEMES（书卷→paper / 清晰→zhi / 墨迹→mo）');
  ok(have && ['daily', 'collect'].every((k) => byKey[k].theme === 'paper')
    && byKey.conference.theme === 'zhi' && byKey.write.theme === 'mo', '★ 四场景 theme 逐格对齐矩阵');
  // C3 rail 顺序 / 默认选中 / 隐藏（11 标签池提取自 RAIL_TABS 真源；批 7c：8 → 11）
  const rb = (R.match(/const RAIL_TABS = \[([\s\S]*?)\n\];/) || ['', ''])[1];
  const POOL = [];
  const reR = /id: '([^']+)'/g;
  while ((m = reR.exec(rb))) POOL.push(m[1]);
  // v3.1 批次六：池 11 → 12（追加创作工作台直选标签 studio）；v3.5 #3：12 → 13（摘书工作台 excerpt）
  // v3.10（迭代 #2）：note 退役（合并进 excerpt）→ 池 14 → 13
  ok(POOL.length === 13, 'RAIL_TABS 池提取自洽（12 标签；v3.1 批次六 12 → v3.5 #3 13 → v3.10 删 note 12）');
  ok(have && S.every((s) => s.railOrder.every((t) => POOL.indexOf(t) >= 0)),
    '★ 每场景 railOrder ⊆ rail 12 标签池（不引用不存在的标签）');
  ok(have && S.every((s) => s.railOrder.indexOf(s.defaultTab) >= 0),
    '★ 每场景 defaultTab ∈ 自身 railOrder（默认选中必可见）');
  ok(have && S.every((s) => s.railHidden.join(',') === POOL.filter((t) => s.railOrder.indexOf(t) < 0).join(',')),
    '★ railHidden === 标签池 − railOrder（精确补集，两字段不自相矛盾）');
  ok(have && byKey.daily.railOrder.join(',') === 'doclist,diary,excerpt,todo,meetings,studio,recent,search,ai'
    // v3.12.7（第三轮 #1/#2）：四场景统一平铺 —— 抽查两格同串即通过。
    && byKey.write.railOrder.join(',') === byKey.daily.railOrder.join(','),
    '★ rail 顺序抽查两格（日常 / 长篇创作）= 统一平铺集（工作台图标常驻）');
  // C4~C6 软差异三格逐场景
  // v3.12.6：conference 场景 officeOn 保留 true（officeOn 跟工具组走，与场景数量无关）
  ok(have && S.map((s) => s.officeOn).join(',') === 'false,false,true,false',
    '★ officeOn 逐格（会议跟踪开，其余关；v3.12.6 前 6 格）');
  ok(have && S.map((s) => s.exportFormat).join(',') === 'md,md,md,docx',
    '★ exportFormat 逐格对齐矩阵（v3.12.6 四场景）');
  ok(have && S.map((s) => s.searchSort).join(',') === 'mtime,mtime,meetingDate,chapterOrder',
    '★ searchSort 逐格（修改时间×2 / 会议日期 / 章节序）');
  ok(have && S.every((s) => s.collapse === null),
    'collapse 批 1 统一 null（初始折叠位未拍板 = 不接管，批 2/3 再填）');
}

// ---------- D. 白名单归一 ----------
section('D. 白名单归一 normalizeSceneKey / normalizeSceneValue');
{
  const X = evalScene(R);
  ok(X && typeof X.normalizeSceneKey === 'function' && typeof X.normalizeSceneValue === 'function',
    'normalizeSceneKey / normalizeSceneValue 均已定义');
  // v3.12.6：office/project 退役 → normalizeSceneKey 应回落 daily（白名单收窄的镜像断言）
  ok(X && X.normalizeSceneKey('conference') === 'conference', '★ 合法 key 原样通过（conference）');
  ok(X && X.normalizeSceneKey('office') === 'daily' && X.normalizeSceneKey('project') === 'daily',
    '★ v3.12.6：退役 key（office/project）→ 回落 daily（白名单收窄）');
  ok(X && X.normalizeSceneKey('meeting') === 'daily', '★ 四值撞名（meeting）→ 回落 daily（不进场景域）');
  ok(X && X.normalizeSceneKey(null) === 'daily' && X.normalizeSceneKey(undefined) === 'daily'
    && X.normalizeSceneKey('') === 'daily' && X.normalizeSceneKey('bogus') === 'daily',
    '★ 缺失/空/非法值 → daily（边界 8：库缺 scene 字段回落日常记录，不报错）');
  ok(X && X.normalizeSceneValue('workbenchView', 'cardwall') === 'cardwall',
    '★ 维度值合法（cardwall 在取值域）原样通过');
  ok(X && X.normalizeSceneValue('workbenchView', 'kanban') === null
    && X.normalizeSceneValue('theme', 'ghost') === null,
    '★ 维度值非法（kanban/ghost 不在取值域）→ null（调用方视同缺席回落）');
}

// ---------- E. 命名铁律（§3.9：family 仅展示字段、平铺无嵌套） ----------
section('E. 命名铁律：family 仅展示分组、六场景平铺无嵌套层级');
{
  const XE = evalScene(R);
  const S = (XE && XE.SCENE_DEFS) || [];
  const have = S.length === 4;
  ok(have && S.map((s) => s.family).join(',') === 'life,life,work,create',
    '★ family 分组逐格（生活族×2 / 工作族×1 / 创作族×1，仅展示字段）');
  const flat = have && S.every((s) => FIELDS.every((f) => {
    const v = s[f];
    if (v === null || typeof v === 'string' || typeof v === 'boolean') return true;
    if (Array.isArray(v)) return v.every((x) => typeof x === 'string');
    return false; // 对象等嵌套结构 → 违反命名铁律（family 不构成嵌套层级）
  }));
  ok(flat, '★ 每场景 18 字段全为 string/bool/null/字符串数组（零嵌套对象，无第二真源温床）');
}

// ---------- F. 有牙自证 ----------
section('F. 有牙自证（变异锚全部为本批新增字符串，无共锚）');
{
  // 1 枚举数（注入型：锚保留）。★ 谓词用**原始源码**定位标记区（标记本身是块注释，
  //   先 codeOnly 全文会把 BEGIN/END 一起剥掉 → 切片恒空）；区体剥注释由 region() 内部完成。
  hasTeeth('枚举数 === 4（注入第 5 场景即红）',
    (s) => (region(s, SB, SE).match(/key: '/g) || []).length === 4,
    R, R.replace('const SCENE_DEFS = [',
      "const SCENE_DEFS = [\n  { key: 'zzz', label: '注入', family: 'life', railOrder: [], railHidden: [], defaultTab: null, typeKeys: [], cardTypes: [], newDefault: null, workbenchView: 'list', templateSet: 'zzz', agent: '注入', theme: 'paper', tools: [], officeOn: false, exportFormat: 'md', searchSort: 'mtime', collapse: null },"));
  // 2 字段键集（替换型：把 tools 整段删掉 → 键集少一项即红）
  //   ★ REQ-S10 ① 口径迁移：原变异锚是 'newDefault' → 'newDefaultX'（改名即红），换成删 tools。
  //     为什么换：tools 是本批**新增字段**，它的真实回归风险不是「被改名」而是「被顺手删掉」
  //     （觉得「没几个地方用」就直接删 → 工具组维度静默消失、officeOn 派生链断）。
  //     ★ 锚 'tools: ' 在本仓唯一（只在 SCENE_DEFS 六条里出现），无共锚。
  hasTeeth('字段键集精确 18 项（删掉 tools 即红）',
    (s) => evalScene(s).SCENE_DEFS.every((x) => Object.keys(x).join(',') === FIELDS.join(',')),
    R, repAll(R, 'tools: ', 'toolsRemoved: '));
  // 3 四值禁用（替换型：把 daily 撞成 todo）
  hasTeeth('key 禁用四值（daily→todo 即红）',
    (s) => {
      const S = evalScene(s).SCENE_DEFS;
      return S.every((x) => FOUR.indexOf(x.key) < 0)
        && (codeOnly(s).match(/key: '(diary|note|meeting|todo)'/g) || []).length === 4;
    },
    R, repAll(R, "{ key: 'daily'", "{ key: 'todo'"));
  // 4 theme 值域（替换型：write 的 mo 换幽灵主题）
  hasTeeth('theme ∈ 18 套 THEMES（mo→ghost 即红）',
    (s) => {
      const th = (s.match(/const THEMES = \[([\s\S]*?)\n\];/) || ['', ''])[1];
      const ids = []; const re = /id: '([^']+)'/g; let mm;
      while ((mm = re.exec(th))) ids.push(mm[1]);
      return evalScene(s).SCENE_DEFS.every((x) => ids.indexOf(x.theme) >= 0);
    },
    R, repAll(R, "theme: 'mo'", "theme: 'ghost'"));
  // 5 白名单归一（替换型：白名单短路成直通）
  //   ★ 批 10（REQ-3003）迁移：白名单表从「内置 6」扩成「内置 ∪ 自建」合并表（allSceneDefs()），
  //     变异锚随之搬家 —— 断言意图一字不变（合法 key 原样过、禁用四值归 daily、非法归 daily）。
  hasTeeth('normalizeSceneKey 白名单归一（some 判定拆掉即红）',
    (s) => evalScene(s).normalizeSceneKey('meeting') === 'daily'
      && evalScene(s).normalizeSceneKey('write') === 'write',
    R, repAll(R, "allSceneDefs().some((s) => s.key === raw) ? raw : 'daily'", 'raw'));
  // 6 workbenchView 值域（替换型：cardwall 换已砍的 kanban）
  hasTeeth('workbenchView 值域（cardwall→kanban 即红）',
    (s) => evalScene(s).SCENE_DEFS.every((x) => ['tree', 'list', 'cardwall', 'outline', 'diary', 'todo', 'meeting'].indexOf(x.workbenchView) >= 0),
    R, repAll(R, "workbenchView: 'cardwall'", "workbenchView: 'kanban'"));
}

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
