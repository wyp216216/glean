/* ============================================================================
 * _check_v3_workscene.js —— v3.0.0 批 7b「工作场景 A 组四件」专项门禁（REQ-2303~2306）
 *
 * 依据（基线 §4.3 原文）：
 *   ★★★「工作场景不是再建一套，而是创作场景的**参数化复用**。§5 那套内核机制一行不改，
 *        换的是配置。」—— 本门禁的**唯一主题**就是验这句话。
 *        凡是「必须改内核才能成立」的，都是设计没想清楚，要交裁决而不是硬改。
 *
 * 覆盖（A 组四件）：
 *   A  A1 信息卡体系（REQ-2303）：CARD_TYPES 7 → 13，6 个工作族类追加在 custom **之前**
 *   B  A1 ★ 跨区一致性：SCENE_DEFS.*.cardTypes ⊆ CARD_TYPES 的 key 集合
 *      （悬空键 → cardTypeDef 归 custom → sceneCardPool 按 key 去重 → **整池塌成一项「其他」**）
 *   C  A2 计划层（REQ-2304）：模板 `scene: project` 三层结构（里程碑→任务→交付物）+ 置顶机制
 *   D  A3 干系人关系网（REQ-2305）：客户/同事 **md 文本**走进同一条转换链（splitCards → buildRelations）
 *   E  A4 交付规格卡（REQ-2306）：kind='delivery' 三层解析 / 数据源剔除 / 不传 kind 零变化
 *   F  有牙自证（7 颗，变异锚互不共用；第 7 颗 = CHG-18 裁决 1 的 B7 工作场景非空）
 *
 * 纪律：纯 Node 可跑；解析器/引擎全部沙箱实跑（不起 Electron，不污染仓库）。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 7 —— 本文件 F 段 hasTeeth 调用数（G 段自校验；改牙必改这里，机器会咬）。
   批 7c 立项理由：批 7b 加第 7 颗牙时头注释的「6 颗」漏改，靠人工发现 —— 文档漂移该由机器咬。 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
// ★ 换行归一（v3.0 外壳批次统一修）：renderer.js 是 **CRLF**，而本仓所有跨行切片锚都写成 '\n}\n' 这种 LF 形式。
//   indexOf 在 CRLF 里永远找不到 → region() 的「找不到 end 就切到文件尾」兜底会把**后面的函数**整片框进来，
//   谓词就判到邻居代码上。实测代价：新增一个排在后面的函数，就会让前面已有的牙集体失效
//   （pristine=true/mutated=true 假绿）。统一成 LF 后切片才真的只切目标函数。
const readSrc = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const repFirst = (s, a, b) => {
  const src = String(s == null ? '' : s);
  const i = src.indexOf(a);
  return i < 0 ? src : src.slice(0, i) + b + src.slice(i + a.length);
};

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

const TMP = path.join(os.tmpdir(), 'v3-workscene-' + process.pid);
function freshDir(name) {
  const d = path.join(TMP, name);
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const R = readSrc('renderer.js');
const TPL_SRC = readSrc('templates/index.js');
const TPL_CODE = codeOnly(TPL_SRC);
const MAIN_SRC = readSrc('main.js');
const PRELOAD_SRC = readSrc('preload.js');

function region(src, B, E) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
const CARD_REGION = region(R, '/* V3_CARD_BEGIN */', '/* V3_CARD_END */');
const SCENE_REGION = region(R, '/* V3_SCENE_DEFS_BEGIN */', '/* V3_SCENE_DEFS_END */');
const REL_REGION = region(R, '/* V3_RELATIONS_BEGIN */', '/* V3_RELATIONS_END */');
// 卡片文本生成器 grammarCardText 在语法区（不在卡内核区）—— 同形钉必须读它所在的那一段
const GRAMMAR_REGION = region(R, '/* V3_GRAMMAR_BEGIN */', '/* V3_GRAMMAR_END */');

// ---------- 沙箱 ----------
function cardApi(src) {
  return new Function(src + '\nreturn { CARD_TYPES, CARD_TYPE_ALIAS, CARD_TYPE_CUSTOM, cardTypeDef, splitCards, parseCardHeader };')();
}
function sceneApi(src) {
  return new Function(src + '\nreturn { SCENE_DEFS, normalizeSceneKey, normalizeSceneValue };')();
}
function relApi(src) {
  return new Function(src +
    '\nreturn { buildRelations, linksOfBody, relVisibleLinks, REL_VISIBILITY, REL_PLACEHOLDER_TYPE, REL_LAYERS };')();
}
// 端到端：卡区分片器 + 关系区构建器**同一沙箱**（两区本就无同名符号；证明它们能直接拼起来用）
const CHAIN_EXPORTS = '\nreturn { splitCards, cardTypeDef, buildRelations, relVisibleLinks, REL_VISIBILITY };';
function chainApi(cardSrc, relSrc) {
  return new Function(cardSrc + '\n' + relSrc + '\n' + CHAIN_EXPORTS)();
}
// 计划层置顶机制：单函数切片（函数体自包含，只依赖两个取值函数 → 注入）
function orderFn(src) {
  const i = src.indexOf('function orderTemplatesForScene');
  if (i < 0) return null;
  const j = src.indexOf('\n}\n', i);
  if (j < 0) return null;
  try {
    return new Function('getSceneTemplateSet', 'sceneTakesOver',
      src.slice(i, j + 2) + '\nreturn orderTemplatesForScene;')(() => 'project', () => true);
  } catch (_) { return null; }
}
// 模板引擎沙箱（与 _check_v3_submission.js 的 tplSandbox 同范式：相对 require 改指仓库 templates/）
function tplSandbox(src, userData, libPath) {
  const mod = { exports: {} };
  const req = (p) => require(p.charAt(0) === '.' ? path.join(ROOT, 'templates', p) : p);
  new Function('module', 'exports', 'require', '__dirname', src)(mod, mod.exports, req, path.join(ROOT, 'templates'));
  return mod.exports.createTemplates({
    legacyTemplates: [],
    activeLib: () => (libPath ? ({ id: 'lib-x', name: 'X', path: libPath }) : null),
    userDataDir: () => userData,
    diag: () => { },
  });
}

let CARD = {}, SC = {}, CHAIN = {};
try { CARD = cardApi(CARD_REGION); } catch (e) { CARD = { err: String(e && e.message) }; }
try { SC = sceneApi(SCENE_REGION); } catch (e) { SC = { err: String(e && e.message) }; }
try { CHAIN = chainApi(CARD_REGION, REL_REGION); } catch (e) { CHAIN = { err: String(e && e.message) }; }

// 6 个工作族类（顺序即契约：追加在既有 6 类之后、custom 之前）
const WORK_TYPES = [
  ['client', '客户'],
  ['project', '项目'],
  ['colleague', '同事'],
  ['supplier', '供应商'],
  ['term', '术语'],
  ['contract', '合同'],
];
const BASE_TYPES = ['character', 'faction', 'place', 'item', 'system', 'event'];
// v3.0 批 9a（REQ-2501）：分镜（storyboard）追加在工作族之后、custom 之前 —— 增量 +1，13 → 14
const SB_TYPES = ['storyboard'];
const EXPECT_KEYS = BASE_TYPES.concat(WORK_TYPES.map((x) => x[0])).concat(SB_TYPES).concat(['custom']);
// 场景 cardTypes 里**已裁决移除**的三个悬空键（A2 的任务是文件结构不是卡；meeting 已是文档类型；action 归 B2）
const DROPPED = ['task', 'meeting', 'action'];

console.log('===== v3.0 批 7b 门禁：工作场景 A 组四件（REQ-2303~2306）=====');

// ==========================================================================
section('A. A1 信息卡体系：CARD_TYPES 14 类（顺序即契约，custom 兜底必须最后）');
// ==========================================================================
{
  const types = Array.isArray(CARD.CARD_TYPES) ? CARD.CARD_TYPES : [];
  const keys = types.map((t) => t.key);
  ok(keys.length === 14, 'A1 CARD_TYPES 条数 === 14（§5.1 原 7 类 + 批 7b 工作族 6 类 + 批 9a 分镜）', 'n=' + keys.length);
  ok(keys.join(',') === EXPECT_KEYS.join(','),
    'A2 \u2605\u2605 顺序契约：既有 6 类不动 → 6 个工作族类追加 → 分镜 → custom 最后'
    + '（character/faction/place/item/system/event/client/project/colleague/supplier/term/contract/storyboard/custom）',
    keys.join(','));
  // ★ 兜底类型不在最后 = 兜底会被当成普通类型参与「去重 / 回落」判断 —— A1 唯一的顺序红线
  ok(keys[keys.length - 1] === 'custom' && keys.indexOf('custom') === keys.length - 1,
    'A3 \u2605 custom 是**最后一类**且唯一出现（兜底挪到中间 = 违约定）', 'last=' + keys[keys.length - 1]);
  const labels = types.map((t) => t.label);
  ok(types.every((t) => t && t.key && t.label), 'A4 每类都有 key + label（渲染层直接取 label，不另建映射表）');
  ok(new Set(keys).size === keys.length && new Set(labels).size === labels.length,
    'A5 key 与 label 各自唯一（重名会让 cardTypeDef 的 key/label 双认命中错一类）');
  const badWork = WORK_TYPES.filter(([k, l]) => {
    const d = types.filter((t) => t.key === k)[0];
    return !d || d.label !== l;
  }).map((x) => x[0]);
  ok(badWork.length === 0,
    'A6 6 个工作族类逐格：client 客户 / project 项目 / colleague 同事 / supplier 供应商 / term 术语 / contract 合同',
    badWork.length ? '缺或错=' + badWork.join(',') : '');
  // 白名单不只是「加一行数组项」—— 归一函数必须真认得出新键（含中文 label）
  const n1 = CARD.cardTypeDef ? CARD.cardTypeDef('client') : null;
  const n2 = CARD.cardTypeDef ? CARD.cardTypeDef('客户') : null;
  const n3 = CARD.cardTypeDef ? CARD.cardTypeDef('合同') : null;
  ok(n1 && n1.key === 'client' && n1.raw === 'client' && n2 && n2.key === 'client',
    'A7 新键真能归一：client / 客户 → key=client（key 与 label 双认，引用块里人写中文也认）', JSON.stringify(n1));
  ok(n3 && n3.key === 'contract', 'A8 新键真能归一：合同 → contract（不是只落白名单却仍归 custom）', JSON.stringify(n3));
  const stillCustom = CARD.cardTypeDef ? CARD.cardTypeDef('里程碑') : null;
  ok(stillCustom && stillCustom.key === 'custom' && stillCustom.raw === '里程碑',
    'A9 \u2605 未注册键仍归 custom 且原值保留（R-01 未被本次扩展破坏；「里程碑」是文件结构不是卡）', JSON.stringify(stillCustom));
  ok(/批 7b/.test(CARD_REGION) && /已加/.test(CARD_REGION),
    'A10 扩展点注释按约翻转：批 7 预留 → 批 7b 已加（不留「本批不加」的占位话术）');

  // ★★ A11~A13 建卡路径的类型贯通（写走查时发现）：新建卡片面板选「客户」→ 建出来的卡
  //   卡头却写「人物」—— 类型只落进了目录名，卡头是模板里硬编码的。13 类白名单因此
  //   在**创建路径上半残**：选客户得到一张读起来是人物、放在 设定/客户/ 下的卡。
  //   （这类「白名单加了但入口不通」正是「加一行数组项 ≠ 支持一种类型」的典型。）
  ok(/'> 类型：\{\{type\}\} ｜ 别名： ｜ 标签： ｜ 一句话：'/.test(MAIN_SRC)
    && MAIN_SRC.indexOf("> 类型：人物 ｜ 别名：") < 0,
    'A11 ★★ setting-card 模板的卡头改用 `{{type}}` 占位，不再硬编码「人物」（否则选客户会建出人物卡）');
  ok(/createFromTemplate\(CARD_ROOT \+ '\/' \+ label, cardName, 'setting-card', true, \{ type: label \}\)/.test(R),
    'A12 ★★ createCardFromPanel 把选中的类型 label 作为 vars 传给模板（类型只落目录名 = 半残）');
  // ② 与 ③ 同形的前提：模板卡头行去掉占位符后，必须与 grammarCardText 拼出来的那行逐字同形，
  //   否则「表单建的卡」和「斜杠建的卡」会长出两种卡头（parseCardHeader 早晚漏一种）。
  ok(/const head = '> 类型：' \+ t \+ ' ｜ 别名： ｜ 标签： ｜ 一句话：' \+ one;/.test(GRAMMAR_REGION),
    'A13 同形钉：grammarCardText 的卡头与该模板行同形（五项 + 全角 ｜，不许分叉出第二套卡头）');

  // ★★ A14 一般化反向钉（走查发现）：render() 只替换「自动变量 ∪ 该模板 variables 里声明过的键」，
  //   所以 body 里写一个没声明的 {{x}}，生成出来的文件里就**留着 {{x}} 字面量**。
  //   setting-card 改成 {{type}} 却没声明 type 时，走查真建出来的卡头就是 `> 类型：{{type}}`。
  //   这条覆盖**全部** legacy 模板，以后谁再手写一个未声明占位符都会当场红。
  const AUTO_VARS = ['title', 'date', 'time'];
  const LEGACY_ARR = (function () {
    try {
      const i = MAIN_SRC.indexOf('const TEMPLATES');
      const j = MAIN_SRC.indexOf('\n];', i);
      return new Function(MAIN_SRC.slice(i, j + 3) + '\nreturn TEMPLATES;')();
    } catch (_) { return []; }
  })();
  const undeclared = [];
  for (const t of LEGACY_ARR) {
    const declared = new Set((Array.isArray(t.variables) ? t.variables : []).map((v) => String((v && v.key) || '')));
    const seen = String(t.body || '').match(/\{\{([A-Za-z0-9_]+)\}\}/g) || [];
    for (const ph of seen) {
      const k = ph.slice(2, -2);
      if (AUTO_VARS.indexOf(k) < 0 && !declared.has(k)) undeclared.push(String(t.id) + ':' + k);
    }
  }
  ok(LEGACY_ARR.length === 8 && undeclared.length === 0,
    'A14 \u2605\u2605 内嵌模板 body 里每个 {{x}} 要么是自动变量、要么在 variables 里声明过'
    + '（没声明 → render 不替换 → 生成的文件里留着 {{x}} 字面量）',
    undeclared.length ? '未声明=' + undeclared.join(',') : '8 套全通过');
}

// ==========================================================================
section('B. A1 跨区一致性：SCENE_DEFS.*.cardTypes ⊆ CARD_TYPES（悬空键会整池塌成一类）');
// ==========================================================================
{
  const SCENE_DEFS = Array.isArray(SC.SCENE_DEFS) ? SC.SCENE_DEFS : [];
  // ★ v3.12.6（BUG-13/14）：office/project 退役 → 现役四场景。
  ok(SCENE_DEFS.length === 4, 'B0 四场景可实例化（前置：SCENE_DEFS 区体语法完好）', 'n=' + SCENE_DEFS.length);

  // ★★ 本批最该红的那条：每个场景声明的卡型键都必须是白名单里的真键
  const dangling = [];
  for (const s of SCENE_DEFS) {
    for (const raw of (Array.isArray(s.cardTypes) ? s.cardTypes : [])) {
      const d = CARD.cardTypeDef ? CARD.cardTypeDef(raw) : null;
      // 合法 = 归一出真键（custom 只有当它本身就是 raw 'custom' 时才算合法声明）
      if (!d || (d.key === 'custom' && String(raw).trim() !== 'custom')) dangling.push(s.key + ':' + raw);
    }
  }
  ok(dangling.length === 0,
    'B1 \u2605\u2605 SCENE_DEFS 每个场景的 cardTypes \u2286 CARD_TYPES 的 key 集合（未注册键 = 悬空键）',
    dangling.length ? '悬空=' + dangling.join(',') : '0 个悬空键');

  const decl = SCENE_DEFS.map((s) => s.key + '=[' + (s.cardTypes || []).join(',') + ']').join(' ');
  ok(decl.length > 0, 'B2 四场景 cardTypes 声明面（口径记录，报告直接引这一行）', decl);

  // ★ 塌成一类的机理反向钉：非空 cardTypes 归一后的去重条数必须 === 声明条数
  const collapse = [];
  for (const s of SCENE_DEFS) {
    const arr = Array.isArray(s.cardTypes) ? s.cardTypes : [];
    if (!arr.length) continue;   // 空 = 回落全集，属既有设计（不是塌陷）
    const seen = new Set();
    for (const raw of arr) {
      const d = CARD.cardTypeDef ? CARD.cardTypeDef(raw) : null;
      if (d) seen.add(d.key);
    }
    if (seen.size !== arr.length) collapse.push(s.key + ' ' + seen.size + '/' + arr.length);
  }
  ok(collapse.length === 0,
    'B3 \u2605\u2605 归一后去重条数 === 声明条数（不等 = sceneCardPool 把多类塌成一项「其他」，批 7b 前的真实缺陷）',
    collapse.length ? '塌陷=' + collapse.join(';') : '四场景全等');

  // 三个已裁决移除的悬空键：不许再出现在任何场景的 cardTypes（写进 typeKeys 不算）
  const back = [];
  for (const s of SCENE_DEFS) {
    for (const k of DROPPED) if ((s.cardTypes || []).indexOf(k) >= 0) back.push(s.key + ':' + k);
  }
  ok(back.length === 0,
    'B4 \u2605 task / meeting / action 三键已从 cardTypes 移除（task → A2 是文件结构；meeting 已是文档类型；action 归 B2 任务卡）',
    back.length ? '残留=' + back.join(',') : '');
  ok(/批 7b/.test(SCENE_REGION) && /(task|meeting|action)/.test(SCENE_REGION),
    'B5 移除理由写进 SCENE_DEFS 区注释（不写理由 = 下一个人会把它加回来）');

  // ★★ B7（CHG-18 裁决 1）：**工作族（family==='work'）三场景的 cardTypes 不允许留空**。
  //   空的后果不是「没有卡」而是 `sceneCardPool` 的 `if (!pool.length)` 回落 **CARD_TYPES 全集** ——
  //   等于把这个场景的 H3 格子交还给全局默认，差异矩阵在这一格上就失效了。
  //   ★ 口径说明（别扩大成「六场景全非空」）：daily / collect 的 H3 格子**本来就是空串**
  //     （生活场景不收设定卡，矩阵原文），write 本来就非空。只有 work 三场景存在「留空 = 交还默认」这个坑。
  const workEmpty = [];
  for (const s2 of SCENE_DEFS) {
    if (s2.family !== 'work') continue;
    const arr = Array.isArray(s2.cardTypes) ? s2.cardTypes : [];
    const keys = arr.map((raw) => (CARD.cardTypeDef ? CARD.cardTypeDef(raw).key : ''));
    if (!arr.length) workEmpty.push(s2.key + '=空(回落全集)');
    else if (keys.some((k) => k === 'custom')) workEmpty.push(s2.key + '=含未注册键');
  }
  ok(workEmpty.length === 0,
    'B7 \u2605\u2605 工作族场景（v3.12.6 起只剩 conference）cardTypes 非空 —— 留空就会回落 CARD_TYPES 全集，'
    + '等于把该场景的 H3 格子交还全局默认（daily/collect 的空是矩阵原文，不在本条范围）',
    workEmpty.length ? '违规=' + workEmpty.join(',') : 'conference 非空');

  // 消费点仍在：sceneCardPool 用 cardTypeDef 归一（口径只有一份，本次只动配置）
  const iPool = R.indexOf('function sceneCardPool');
  const poolBody = iPool >= 0 ? R.slice(iPool, iPool + 900) : '';
  ok(iPool >= 0 && /cardTypeDef\(raw\)/.test(poolBody) && /if \(!pool\.length\)/.test(poolBody),
    'B6 消费点 sceneCardPool 口径未变：仍走 cardTypeDef 归一 + 空池回落全集（机制零改动）');
}

// ==========================================================================
section('C. A2 计划层：模板 scene: project 三层结构 + 置顶机制零改动');
// ==========================================================================
const UD_C = freshDir('c-user');
const LIB_C = freshDir('c-lib');
let engineC = null;
try { engineC = tplSandbox(TPL_SRC, UD_C, LIB_C); } catch (e) { engineC = { __err: String(e && e.message) }; }
{
  let planList = [];
  try { planList = engineC.list ? engineC.list() : []; } catch (_) { planList = []; }
  const planHits = planList.filter((t) => t && t.scene === 'project');
  ok(planHits.length >= 2,
    'C1 计划层模板已进普通模板池且带 scene: project（≥2 套，供「置顶后仍按原序」取证）', 'n=' + planHits.length);

  // 磁盘侧：仓库 templates/plans/*.md 是**数据不是代码**（与 submissions 同口径）
  const plansDir = path.join(ROOT, 'templates', 'plans');
  let files = [];
  try { files = fs.readdirSync(plansDir).filter((n) => /\.(md|markdown)$/i.test(n) && !n.startsWith('_')); } catch (_) { }
  ok(files.length === planHits.length && files.length >= 2,
    'C2 内嵌计划模板条数 == 磁盘 templates/plans/*.md 条数（内嵌兜底层真读盘，不是代码里塞字面）',
    'files=' + files.length + ' listed=' + planHits.length);

  // 每个计划模板 body 必须**三层俱全且顺序正确**：里程碑(#) → 任务(##) → 交付物(###)
  const layerBad = [];
  for (const t of planHits) {
    let body = '';
    try { const one = engineC.resolveOne ? engineC.resolveOne(t.id) : null; body = String((one && one.body) || ''); } catch (_) { }
    const i1 = body.search(/^#\s+\S*里程碑/m);
    const i2 = body.search(/^##\s+\S*任务/m);
    const i3 = body.search(/^###\s+\S*交付物/m);
    if (!(i1 >= 0 && i2 > i1 && i3 > i2)) layerBad.push(t.id + '(' + i1 + ',' + i2 + ',' + i3 + ')');
  }
  ok(layerBad.length === 0,
    'C3 \u2605\u2605 计划模板三层结构：`#` 里程碑 → `##` 任务 → `###` 交付物（位置严格递增，对位 卷→章→正文）',
    layerBad.length ? '缺层=' + layerBad.join(';') : '全 ' + planHits.length + ' 套三层俱全');

  // 置顶机制：orderTemplatesForScene 真把这批模板提到最前（★ 机制一行不改，换的是配置）
  const order = orderFn(R);
  ok(typeof order === 'function', 'C4 orderTemplatesForScene 可独立沙箱化（机制函数未与 UI 耦合）');
  const ordered = typeof order === 'function' ? order(planList, 'L1') : [];
  const frontIds = ordered.slice(0, planHits.length).map((t) => t.id).sort().join(',');
  const planIds = planHits.map((t) => t.id).sort().join(',');
  ok(frontIds === planIds && ordered.length === planList.length,
    'C5 \u2605\u2605 置顶实跑：scene===project 的模板全部排在**最前**，其余原序不动、一条不丢',
    'front=' + frontIds);
  const other = [{ id: 'a', scene: 'daily' }, { id: 'b', scene: '' }, { id: 'c', scene: 'write' }];
  const same = typeof order === 'function' ? order(other, 'L1') : [];
  ok(same.map((t) => t.id).join(',') === 'a,b,c',
    'C6 无同场景模板时原序逐条不动（不空转、不隐藏任何模板）');
  // 计划层不吃 CARD_TYPES 语义：「任务」是标题层级/文件名，不是卡片类型
  const cardish = planHits.filter((t) => ['task', 'milestone', 'stakeholder'].indexOf(String(t.type || '')) >= 0);
  ok(cardish.length === 0,
    'C7 \u2605 计划模板不在 front-matter 塞 CARD_TYPES 之外的语义（type 保持空：任务/里程碑是文件结构）',
    cardish.map((t) => t.id).join(','));
}

// ==========================================================================
section('D. A3 干系人关系网：客户/同事 **md 文本**走进同一条转换链（零内核改动）');
// ==========================================================================
{
  const relCode = codeOnly(REL_REGION);
  ok(relCode.length > 0 && relCode.indexOf('character') < 0 && relCode.indexOf('CARD_TYPES') < 0,
    'D1 \u2605\u2605 转换链源码零 `character` 字面、零 CARD_TYPES 引用（建边只认 `[[双链]]`，与卡类型无关）',
    'character@' + relCode.indexOf('character') + ' CARD_TYPES@' + relCode.indexOf('CARD_TYPES'));

  // 真 chain：册文件文本 → splitCards → (relationCardsOf 同口径映射) → buildRelations
  const mdClient = [
    '# 客户册',
    '',
    '## 张总',
    '> 类型：客户 ｜ 别名：张 ｜ 标签：甲方 ｜ 一句话：甲方项目负责人',
    '',
    '### 关系',
    '- [[李工]] 项目对接人',
    '',
    '另见[[王供]]（供应商待建卡）。',
    '',
    '## 李工',
    '> 类型：同事 ｜ 别名：工程师小李 ｜ 标签：实施 ｜ 一句话：我方实施负责人',
    '',
    '负责实施。见[[张总]]。',
    '',
  ].join('\n');
  const mdChar = mdClient.split('类型：客户').join('类型：人物').split('类型：同事').join('类型：势力');

  function chain(src) {
    const api = chainApi(CARD_REGION, REL_REGION);
    const sc = api.splitCards(src, '设定/客户.md');
    const cards = ((sc && sc.cards) || []).map((c) => ({
      name: c.name,
      rel: '设定/客户.md',
      type: (c.fields && c.fields.typeKey) || '',
      line: c.line,
      bodyLine: c.bodyLine || ((c.line || 1) + 1),
      body: c.body || '',
    }));
    const built = api.buildRelations(cards);
    return { cards: cards, nodes: built.nodes || [], links: built.links || [], cardTypeDef: api.cardTypeDef };
  }
  const A = chain(mdClient);
  const realNodes = A.nodes.filter((n) => !n.placeholder);
  ok(A.cards.length === 2 && realNodes.length === 2,
    'D2 \u2605\u2605 客户/同事卡从**册文件文本**切片后真出 2 个节点（一张没被吞）',
    realNodes.map((n) => n.name + ':' + n.type).join(','));
  ok(realNodes.every((n) => n.type === 'client' || n.type === 'colleague'),
    'D3 \u2605\u2605 节点 type 逐张 = client / colleague（走 cardTypeDef 归一，A1 的白名单在这里生效）',
    realNodes.map((n) => n.type).join(','));
  ok(A.links.length === 3
    && A.links.some((l) => l.source === '张总' && l.target === '李工' && l.layer === 'labeled' && l.label === '项目对接人')
    && A.links.some((l) => l.source === '李工' && l.target === '张总' && l.layer === 'weak'),
    'D4 \u2605\u2605 客户卡里的 [[双链]] 真出边：labeled（关系段列表行 + 说明）/ weak 两层都成立',
    A.links.map((l) => l.source + '->' + l.target + ':' + l.layer).join(','));
  ok(A.nodes.some((n) => n.name === '王供' && n.placeholder === true),
    'D5 客户卡提到未建的供应商 → 占位节点（契约字段 placeholder 沿用批 6b，未因新类型另立一套）');

  // ★★ 反向钉：同一份正文换卡类型，产出的边**逐字段相同** —— 类型只进节点字段，不进建边逻辑
  const B = chain(mdChar);
  const sameLinks = JSON.stringify(B.links) === JSON.stringify(A.links);
  const typesB = B.nodes.filter((n) => !n.placeholder).map((n) => n.type).join(',');
  ok(sameLinks && typesB === 'character,faction',
    'D6 \u2605\u2605 同一份正文换 type（人物/势力）→ 边**逐字段相同**，只有节点 type 变'
    + '（这就是「干系人网零新代码」的可证形式：换的是配置，不是机制）',
    'eq=' + sameLinks + ' types=' + typesB);

  const shown = CHAIN.relVisibleLinks ? CHAIN.relVisibleLinks(A.links, { weak: true, strong: true, labeled: true }) : [];
  ok(shown.length === A.links.length, 'D7 三层可见性只按 layer 过滤，与卡类型无关（全开 = 一条不少）', 'n=' + shown.length);
}

// ==========================================================================
section('E. A4 交付规格卡：kind=delivery 三层解析 / 数据源剔除 / 不传 kind 零变化');
// ==========================================================================
{
  // ★ 盲区自证：codeOnly 是「朴素正则剥注释」，一旦注释里出现 `/*` 字面量（比如 `templates/submissions/*.md`），
  //   它会与后面的 `*/` 配对吞掉整段 —— 断言就成了**看不见那块代码的假绿**。
  //   这里直接量比例：剥注释后不该比源码短一大截（真实教训：本项目 ai/agents.js 踩过同款）。
  ok(TPL_CODE.length > TPL_SRC.length * 0.7,
    'E0 codeOnly 未吞段（剥注释后仍 > 源码 70%，否则本段 E4/E5 全是盲区假绿）',
    'code=' + TPL_CODE.length + ' src=' + TPL_SRC.length);
  // 结构面：三个目录常量与 KIND 常量（与 SUBMISSIONS_* 同构）
  ok(/const KIND_DELIVERY = 'delivery';/.test(TPL_SRC),
    'E1 KIND_DELIVERY 常量 === \'delivery\'（走 list(kind) 的同一扩展位，不新增通道）');
  ok(/const DELIVERIES_USER_DIR = 'deliveries';/.test(TPL_SRC)
    && /const DELIVERIES_PROJ_DIR = '\.glean-templates\/deliveries';/.test(TPL_SRC)
    && /DELIVERIES_BUILTIN_DIR/.test(TPL_SRC),
    'E2 三层目录常量齐备：用户级 deliveries / 库级 .glean-templates/deliveries / 内嵌兜底 templates/deliveries（与 SUBMISSIONS_* 同构）');
  ok(/function listDeliveries\(/.test(TPL_SRC), 'E3 listDeliveries() 存在（三层合并，同名覆盖）');
  ok(/const pool = r\.list\.filter\(/.test(TPL_SRC) && /if \(k === KIND_DELIVERY\) return false;/.test(TPL_CODE),
    'E4 \u2605 数据源剔除：普通模板池 filter 里显式剔 KIND_DELIVERY（与 KIND_SUBMISSION 同处，不在渲染层筛）');
  const exportsBlock = TPL_SRC.slice(TPL_SRC.lastIndexOf('module.exports'));
  ok(/KIND_DELIVERY/.test(exportsBlock) && /DELIVERIES_USER_DIR/.test(exportsBlock) && /DELIVERIES_PROJ_DIR/.test(exportsBlock),
    'E5 导出面：KIND_DELIVERY / DELIVERIES_* 出现在 module.exports（main.js 与门禁共用一份口径）');
  ok(/listTemplates: \(kind\) => ipcRenderer\.invoke\('templates:list', kind\)/.test(PRELOAD_SRC),
    'E6 零新增通道：preload 的 listTemplates 已带 kind 透传（A4 不碰 main.js）',
    'handles=' + (MAIN_SRC.match(/ipcMain\.handle\(/g) || []).length);
  ok((MAIN_SRC.match(/ipcMain\.handle\('templates:list'/g) || []).length === 1,
    'E7 main.js 的 templates:list 句柄仍只有一处（kind 走参数，不开第二条通道）');

  // 行为面：三层解析（内嵌 < 用户级 < 库级，同名覆盖）
  const UD = freshDir('e-user');
  const LIB = freshDir('e-lib');
  fs.mkdirSync(path.join(UD, 'deliveries'), { recursive: true });
  fs.mkdirSync(path.join(UD, 'templates'), { recursive: true });
  fs.mkdirSync(path.join(LIB, '.glean-templates', 'deliveries'), { recursive: true });
  const delDoc = (name, kind) => [
    '---', 'name: ' + name, 'type: 交付规格', 'kind: ' + kind,
    'reportTo: [直属上级, 项目干系人]', 'formats: [docx, md]', 'cycle: 每周五 18:00 前', 'status: 在用', '---',
    '', '## 汇报对象偏好', '', '- 结论先行，一页纸', '',
    '## 交付格式', '', '- 文件格式：docx', '- 文件命名：{project}-周报-{date}', '',
    '## 提交周期', '', '- 周期：每周五 18:00 前', '',
  ].join('\n');
  // 用户级：覆盖内嵌的「项目周报」+ 新增一张
  fs.writeFileSync(path.join(UD, 'deliveries', '项目周报.md'), delDoc('项目周报（用户改）', 'weekly'), 'utf-8');
  fs.writeFileSync(path.join(UD, 'deliveries', '用户新增交付.md'), delDoc('用户新增交付', 'adhoc'), 'utf-8');
  // 库级：覆盖内嵌的「里程碑交付」+ 一张普通模板（证明普通池三层仍在工作）
  fs.writeFileSync(path.join(LIB, '.glean-templates', 'deliveries', '里程碑交付.md'), delDoc('里程碑交付（库改）', 'milestone'), 'utf-8');
  fs.writeFileSync(path.join(LIB, '.glean-templates', '库级模板.md'), '---\nid: lib-tpl\nname: 库级模板\n---\n# {{title}}\n', 'utf-8');
  // ★ 误放：把交付卡丢进普通模板目录（用户常犯）→ 绝不能变成「新建文档」模板。
  //   注意声明的是**资源类别** kind: delivery（卡片自己的周期分类走 cardKind）——
  //   与投稿卡夹具 D12 的 `kind: submission` 完全同口径，别在这里换一套写法。
  fs.writeFileSync(path.join(UD, 'templates', '误放的交付卡.md'),
    '---\nname: 误放的交付卡\nkind: delivery\n---\n\n## 汇报对象偏好\n\n- 结论先行\n', 'utf-8');
  fs.writeFileSync(path.join(UD, 'templates', '普通模板.md'), '---\nid: plain-tpl\nname: 普通模板\n---\n# {{title}}\n', 'utf-8');

  let E = null;
  try { E = tplSandbox(TPL_SRC, UD, LIB); } catch (e) { E = { __err: String(e && e.message) }; }
  let dl = [], plain = [];
  try { dl = E.list ? E.list('delivery') : []; } catch (_) { dl = []; }
  try { plain = E.list ? E.list() : []; } catch (_) { plain = []; }
  const dById = {};
  for (const t of dl) dById[t.id] = t;
  const names = dl.map((t) => t.name);

  ok(dl.length === 3,
    'E8 list(\'delivery\') 三层合并条数 === 3（内嵌 2 张，其一被用户级覆盖；+ 用户新增 1）', 'n=' + dl.length + ' ' + names.join('/'));
  ok(dById['项目周报'] && dById['项目周报'].name === '项目周报（用户改）' && dById['项目周报'].source === 'user',
    'E9 层序：用户级覆盖内嵌同名（项目周报 → source=user）', dById['项目周报'] && dById['项目周报'].source);
  ok(dById['里程碑交付'] && dById['里程碑交付'].name === '里程碑交付（库改）' && dById['里程碑交付'].source === 'project',
    'E10 \u2605 层序：库级覆盖内嵌（里程碑交付 → source=project）', dById['里程碑交付'] && dById['里程碑交付'].source);
  // ★ 空数组 every 恒真 → 三条一律先钉非空（否则「一张都没解析出来」会被算成通过）
  ok(dl.length === 3 && dl.every((t) => t.kind === 'delivery'),
    'E11 list(\'delivery\') 每条 kind === \'delivery\'（资源类别由参数表达；空集不算通过）');
  ok(dl.length === 3 && dl.every((t) => typeof t.body === 'string' && t.body.length > 0 && typeof t.raw === 'string'),
    'E12 交付卡返回 body + raw（规则解析在渲染层做，主进程不解析 = 不造第二真源；空集不算通过）');
  // 字段组：汇报对象偏好 / 交付格式 / 提交周期（对位投稿目标的 genres / 导出规则 / status）
  const secBad = [];
  for (const t of dl) {
    const heads = (String(t.body).match(/^##\s+(.+?)\s*$/gm) || []).map((s) => s.replace(/^##\s+/, '').trim());
    const want = ['汇报对象偏好', '交付格式', '提交周期'];
    if (heads.join('|') !== want.join('|')) secBad.push(t.id + '[' + heads.join(',') + ']');
  }
  ok(dl.length === 3 && secBad.length === 0,
    'E13 \u2605 字段组逐张 === 汇报对象偏好 / 交付格式 / 提交周期（顺序即契约；对位投稿目标的 genres / 导出规则 / status）',
    dl.length !== 3 ? '条目数不符，字段组无从判定 n=' + dl.length : (secBad.length ? '不符=' + secBad.join(';') : '全 ' + dl.length + ' 张齐备'));

  // 普通池：零 delivery 漏出（数据源剔除，含「误放进 templates/」的那张）
  const deliveredIds = dl.map((t) => t.id).concat(['误放的交付卡']);
  const leak = plain.filter((t) => deliveredIds.indexOf(t.id) >= 0).map((t) => t.id);
  ok(leak.length === 0,
    'E14 \u2605\u2605 普通模板池零 delivery 漏出（含「误放进 <userData>/templates/」的交付卡）',
    leak.length ? '漏=' + leak.join(',') : '0 漏出');
  // 口径（**既有口径钉**，CHG-18 裁决 2 已定：不做 `resource:` 键改造）：
  //   剔除只认 front-matter 的 `kind` = **资源类别**（submission / delivery）。
  //   一张只带周期分类（kind: weekly）的交付卡被丢进 templates/ 时认不出来 ——
  //   与投稿卡现状完全一致（既有 D12 夹具也只咬了 kind: submission 这一条窄路径）。
  //   代价与收益已权衡：用户把资源卡放错目录是边角场景，行为退化成「当普通模板」不丢数据；
  //   而改造要动 10 张投稿卡 + 三层解析 + 门禁，不成比例。
  //   ★ 替代手段 = **把目录约定写显性**（见 templates/submissions 与 templates/deliveries
  //     各自 md 的头注释）。本条断言的作用是让「认不出来」这件事永远可见，不许悄悄漂。
  const UD2 = freshDir('e-user2');
  fs.mkdirSync(path.join(UD2, 'templates'), { recursive: true });
  fs.writeFileSync(path.join(UD2, 'templates', '只带周期分类的交付卡.md'),
    '---\nname: 只带周期分类的交付卡\nkind: weekly\n---\n\n## 汇报对象偏好\n', 'utf-8');
  let plain2 = [];
  try { plain2 = tplSandbox(TPL_SRC, UD2, null).list() || []; } catch (_) { plain2 = []; }
  ok(plain2.some((t) => t.name === '只带周期分类的交付卡'),
    'E14b 既有口径（CHG-18）：资源类剔除只认 kind=资源类别 —— 只带 kind=weekly 的卡认不出是交付卡，'
    + '仍会进普通池（与投稿卡同口径；目录约定见 templates/submissions 与 deliveries 的 md 头注释）',
    'n=' + plain2.length);

  ok(plain.filter((t) => t.scene === 'project').length >= 2 && plain.some((t) => t.id === 'plain-tpl')
    && plain.some((t) => t.id === 'lib-tpl'),
    'E15 反向钉：普通池本身正常（计划层模板 + 用户级 + 库级都在，剔除没误伤）', 'n=' + plain.length);

  // 不传 kind 时行为不变：字段集精确、无 body、整包无 delivery 字样
  const KEYS = ['id', 'name', 'desc', 'icon', 'type', 'category', 'scene', 'source', 'variables', 'preview', 'degraded'];
  ok(plain.length > 0 && plain.every((t) => Object.keys(t).join(',') === KEYS.join(',')),
    'E16 \u2605 list() 不传 kind：字段集精确 11 项且顺序一致（老调用点零改动）', 'n=' + plain.length);
  ok(plain.every((t) => !('body' in t) && !('raw' in t) && !('kind' in t)),
    'E17 list() 不传 kind：载荷不含 body/raw/kind（IPC 轻量，与升级前逐字段一致）');
  // 条数口径：内置（AI 8 + 计划层 N）+ 用户级普通模板 1 + 库级普通模板 1（误放的交付卡被剔，不计）
  const planN = plain.filter((t) => t.scene === 'project').length;
  ok(plain.length === 8 + planN + 2,
    'E18 list() 不传 kind 条数 === 内置(8 AI + ' + planN + ' 计划层) + 用户级 1 + 库级 1 = ' + (8 + planN + 2)
    + '（口径迁移：随计划层新增 +' + planN + '）',
    'n=' + plain.length + ' ids=' + plain.map((t) => t.id).join(','));
  ok(JSON.stringify(plain).indexOf('"delivery"') < 0 && JSON.stringify(plain).indexOf('交付卡') < 0,
    'E19 \u2605 list() 不传 kind：整包序列化里不出现 delivery / 交付卡（反向钉，比数字更难绕过）');
}

// ==========================================================================
section('F. 有牙自证（7 颗，变异锚互不共用）');
// ==========================================================================
{
  // 牙 1：custom 兜底挪到中间 —— A 段顺序红线
  hasTeeth('A1 custom 挪到中间（兜底类型不在最后）',
    (s) => {
      const api = cardApi(s);
      const k = api.CARD_TYPES.map((t) => t.key);
      // 批 9a：13 → 14（storyboard 也进白名单，牙的条数口径同步）
      return k[k.length - 1] === 'custom' && k.length === 14;
    },
    CARD_REGION,
    repFirst(repAll(CARD_REGION, "  { key: 'custom', label: '其他' },\n", ''),
      "  { key: 'client', label: '客户' },", "  { key: 'custom', label: '其他' },\n  { key: 'client', label: '客户' },"));

  // 牙 2：某场景塞一个未注册键 —— B 段一致性
  hasTeeth('A2 场景 cardTypes 塞未注册键（milestone 不是卡类型）',
    (s) => {
      const api = sceneApi(s);
      const card = cardApi(CARD_REGION);
      if (api.SCENE_DEFS.length !== 4) return false;
      for (const sc of api.SCENE_DEFS) {
        for (const raw of (sc.cardTypes || [])) {
          const d = card.cardTypeDef(raw);
          if (!d || (d.key === 'custom' && String(raw).trim() !== 'custom')) return false;
        }
      }
      return true;
    },
    SCENE_REGION,
    repAll(SCENE_REGION, "cardTypes: ['character', 'faction', 'location', 'item']", "cardTypes: ['character', 'faction', 'location', 'item', 'milestone']"));

  // 牙 7（CHG-18 裁决 1）：把 work 场景的 cardTypes 清空 —— B7「非空」判据必须红
  hasTeeth('B7 工作场景 cardTypes 被清空（回落 CARD_TYPES 全集 = H3 格子交还默认）',
    (s) => {
      const api = sceneApi(s);
      for (const sc of api.SCENE_DEFS) {
        if (sc.family !== 'work') continue;
        if (!Array.isArray(sc.cardTypes) || !sc.cardTypes.length) return false;
      }
      return api.SCENE_DEFS.length === 4;
    },
    SCENE_REGION,
    repAll(SCENE_REGION, "cardTypes: ['client', 'colleague', 'term']", 'cardTypes: []'));

  // 牙 3：删掉数据源剔除行 —— 误放进 templates/ 的交付卡漏进普通池
  hasTeeth('A4 数据源剔除被删（误放的交付卡变成新建文档模板）',
    (s) => {
      const ud = freshDir('f3-user');
      fs.mkdirSync(path.join(ud, 'templates'), { recursive: true });
      fs.writeFileSync(path.join(ud, 'templates', '误放的交付卡.md'),
        '---\nname: 误放的交付卡\nkind: delivery\n---\n## 汇报对象偏好\n', 'utf-8');
      fs.writeFileSync(path.join(ud, 'templates', '普通模板.md'),
        '---\nid: plain-tpl\nname: 普通模板\n---\n# {{title}}\n', 'utf-8');
      const e = tplSandbox(s, ud, null);
      const nm = (e.list() || []).map((t) => t.name);
      return nm.indexOf('误放的交付卡') < 0 && nm.indexOf('普通模板') >= 0;
    },
    TPL_SRC,
    repAll(TPL_SRC, 'if (k === KIND_DELIVERY) return false;', 'if (false) return false;'));

  // 牙 4：不传 kind 时默认翻成 delivery（反向钉：老调用点行为被改）
  hasTeeth('A4 list() 不传 kind 时默认返回 delivery',
    (s) => {
      const ud = freshDir('f4-user');
      const e = tplSandbox(s, ud, null);
      const l = e.list() || [];
      const KEYS = ['id', 'name', 'desc', 'icon', 'type', 'category', 'scene', 'source', 'variables', 'preview', 'degraded'];
      return l.length > 0 && l.every((t) => Object.keys(t).join(',') === KEYS.join(','))
        && JSON.stringify(l).indexOf('"delivery"') < 0;
    },
    TPL_SRC,
    repAll(TPL_SRC, 'if (want === KIND_SUBMISSION) return listSubmissions();',
      'if (want === KIND_SUBMISSION || !want) return listDeliveries();'));

  // 牙 5：转换链硬编码只认 character —— A3「零新代码」被破坏
  hasTeeth('A3 转换链硬编码只认 character（干系人卡全被过滤）',
    (s) => {
      const api = chainApi(CARD_REGION, s);
      const r = api.buildRelations([
        { name: '张总', rel: 'x', type: 'client', line: 1, bodyLine: 1, body: '### 关系\n- [[李工]] 对接\n' },
        { name: '李工', rel: 'x', type: 'colleague', line: 5, bodyLine: 5, body: '见[[张总]]。\n' },
      ]);
      return (r.nodes || []).filter((n) => !n.placeholder).length === 2 && (r.links || []).length === 2;
    },
    REL_REGION,
    repFirst(REL_REGION, 'if (!name) continue;\n    const n = {',
      "if (!name || String(c.type || '') !== 'character') continue;\n    const n = {"));

  // 牙 6：计划层模板丢失 scene: project —— 置顶断言（数据侧变异，不靠改代码）
  hasTeeth('A2 计划模板丢失 scene: project（置顶失效）',
    (list) => {
      const order = orderFn(R);
      if (typeof order !== 'function' || !Array.isArray(list)) return false;
      const hits = list.filter((t) => t.scene === 'project');
      if (hits.length < 2) return false;
      const front = order(list, 'L1').slice(0, hits.length).map((t) => t.id).sort().join(',');
      return front === hits.map((t) => t.id).sort().join(',');
    },
    (() => { try { return tplSandbox(TPL_SRC, freshDir('f6-user'), null).list(); } catch (_) { return []; } })(),
    (() => {
      try {
        return tplSandbox(TPL_SRC, freshDir('f6-user2'), null).list()
          .map((t) => (t.scene === 'project' ? Object.assign({}, t, { scene: '' }) : t));
      } catch (_) { return []; }
    })());
}

// ==========================================================================
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
/* ==========================================================================
 * G. 自述计数自洽（批 7c 立项：机器咬「文档漂移」）
 * ========================================================================== */
section('G. 自述计数自洽：TEETH_COUNT 声明 == F 段实际 hasTeeth 调用数 == 段标题颗数');
{
  const SELF = readSrc('_check_v3_workscene.js');
  const CUT = "section('G. 自述计数自洽";
  const declaredOf = (src) => { const m = /TEETH_COUNT:\s*(\d+)/.exec(src); return m ? Number(m[1]) : -1; };
  const actualOf = (src) => {
    const i = src.indexOf(CUT);
    const head = i >= 0 ? src.slice(0, i) : src;
    return (head.match(/^\s*hasTeeth\(/gm) || []).length;
  };
  ok(declaredOf(SELF) > 0 && declaredOf(SELF) === actualOf(SELF),
    'G1 ★★ 自述牙数 == 实际 hasTeeth 调用数（加牙忘改头注释 → 这里红）',
    '声明=' + declaredOf(SELF) + ' 实际=' + actualOf(SELF));
  ok(new RegExp('F\\. 有牙自证（' + declaredOf(SELF) + ' 颗').test(SELF),
    'G2 ★ 段标题的「N 颗」与声明一致（头注释改了、section 标题忘改也是一次漂移）',
    'declared=' + declaredOf(SELF));
  hasTeeth('G1 头注释牙数与实现漂移（声明少一颗）',
    (src) => declaredOf(src) > 0 && declaredOf(src) === actualOf(src),
    SELF, repAll(SELF, 'TEETH_COUNT: 7', 'TEETH_COUNT: 6'));
}

console.log('\n----------------------------------------');
if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
console.log('TOTAL pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
