/* ============================================================================
 * _check_v3_rel.js —— v3.0.0 批 6b「T-18 关系图」专项门禁
 *                     （REQ-2206 转换链六步 / REQ-2207 边分三层）
 *
 * 依据（基线 §5.3）：
 *   · 六步转换：① 扫库 → ② 按 `##` 切片 → ③ 建节点（含 rel + anchorLine）
 *               → ④ 建边（src/dst/weight/label/line）→ ⑤ 产出 {nodes, links} → ⑥ echarts.setOption
 *   · 边**分三层**（这是本节核心，不是三种样式）：
 *       weak    = 卡片正文**任意位置**的 `[[X]]`            —— 用户什么都不用写
 *       strong  = `### 关系` 段里的 `[[X]]`                 —— 用户写一个段名
 *       labeled = `- [[X]] 一句话`                          —— 用户行内加一句话
 *     分层的目的**不是好看，是责任归位**：全篇都算强边 → 随口提一句也成边 → 图变毛球；
 *     分层后「图太乱」的正确归因是「你还没写关系段」，不是产品缺陷。
 *   · 建边范围 = **卡片正文**（`设定/` 子树）。大纲、正文章节里的双链是「引用」，不进图。
 *   · 边存有向 + 存 line（点边跳回原文那一行）；不引入 frontmatter 关系数组、不建 DB 表。
 *
 * 架构决策（与任务书不同，理由写清楚）：
 *   任务书说「①–⑤ 进 novel/index.js 纯逻辑区」。②–⑤ 确实纯，但**卡片解析器的主实现在渲染层**
 *   （splitCards / parseCardHeader / cardTypeDef，沙箱可测、批 6a 已被门禁钉住）。主进程再实现
 *   一套 = 第二真源，正是 novel/cardname.js 头注释里明确避免的事（那里只留「取卡名」最小规则）。
 *   故最终分工：
 *     ① 扫库（唯一需要 IO 的一步）→ 主进程通道 `novel:relScan`，只读 `设定/` 子树，返回 [{rel,text}]
 *     ②–⑤ 纯函数 → 渲染层 `/* V3_RELATIONS_BEGIN *\/` 标记区（本门禁 new Function 直接单测）
 *     ⑥ echarts.setOption → 渲染层（F 段用 SSR 真渲染证明「纯函数产出 → echarts 吃得下」）
 *   卡片 type 由调用方用既有 `splitCards` 解出后随 cards 传入，本区不重复实现解析。
 *
 * 覆盖：
 *   A 切片（`### 关系` 段识别 / 其它 `###` 不当关系段 / 段内行号）
 *   B 三层边（weak / strong / labeled 三分 + weak 默认不可见 + 可见性过滤）
 *   C 建边范围（真 fs 沙箱：`设定/` 内进图、`设定/` 外正文不进图 —— 反向钉）
 *   D 字段与行号（nodes 的 rel/anchorLine/type、links 的 line 对上原文真实行号、无自环）
 *   E 局部重算（同一批 cards 二次调用稳定；改一张卡只影响它自己出的边）
 *   F 端到端真渲染（echarts SSR：纯函数产出直接喂 setOption → SVG 有图形元素且不抛错）
 *   G 有牙（3 处）
 *
 * 纪律：纯 Node 可跑，不起 Electron；关系构建全区纯函数（零 DOM、零 IPC、零 fs）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = __dirname;
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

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

const R = readSrc('renderer.js');
const RNC = codeOnly(R);
function region(B, E) {
  const i = R.indexOf(B), j = R.indexOf(E);
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
}
const REL_REGION = region('/* V3_RELATIONS_BEGIN */', '/* V3_RELATIONS_END */');

let REL = {};
try {
  REL = new Function(REL_REGION + '\nreturn { REL_LAYERS, REL_LAYER_LABEL, REL_VISIBILITY,'
    + ' relHeadOf, splitCardSections, linksOfBody, buildRelations, relVisibleLinks };')();
} catch (e) { REL = { err: String(e && e.message) }; }

/* ---------------------------------------------------------------------------
 * fixture：一张 L2 单卡，正文同时含三种写法（B 段的对象）
 *   6 一句话：剑修。
 *   7
 *   8 ### 关系
 *   9
 *  10 - [[林清越]] 师门同袍      → labeled
 *  11 - [[天枢阁]]               → strong
 *  12
 *  13 ### 其它
 *  14
 *  15 他曾在[[青崖山]]练剑。      → weak
 * ------------------------------------------------------------------------- */
function bodyOfA() {
  return [
    '一句话：剑修。',          // bodyLine + 0  → 6
    '',                        // 7
    '### 关系',                // 8
    '',                        // 9
    '- [[林清越]] 师门同袍',   // 10
    '- [[天枢阁]]',            // 11
    '',                        // 12
    '### 其它',                // 13
    '',                        // 14
    '他曾在[[青崖山]]练剑。',  // 15
  ].join('\n');
}
function cardA() {
  return { name: '沈砚舟', rel: '设定/人物/沈砚舟.md', type: 'character', line: 1, bodyLine: 6, body: bodyOfA() };
}
const linksOf = (cards) => {
  const r = (REL.buildRelations ? REL.buildRelations(cards) : null) || {};
  return Array.isArray(r.links) ? r.links : [];
};
const pick = (links, target) => links.filter((l) => l && l.target === target)[0] || null;

// ==========================================================================
section('A. 切片（`### 关系` 段识别 / 其它 `###` 不当关系段 / 段内行号）');
// ==========================================================================
{
  const secs = (REL.splitCardSections ? REL.splitCardSections(bodyOfA(), 6) : null) || [];
  const relSec = secs.filter((s) => s && s.isRelation)[0] || null;
  const otherSec = secs.filter((s) => s && s.title === '其它')[0] || null;

  ok(secs.length === 3, 'A1 正文切三段（首个 `###` 之前的自由行 + `### 关系` + `### 其它`）', 'n=' + secs.length);
  ok(!!relSec && relSec.title === '关系' && relSec.line === 8,
    'A2 ★ `### 关系` 被识别为关系段，段标题带 1-based 行号', JSON.stringify(relSec && { t: relSec.title, l: relSec.line }));
  ok(!!otherSec && otherSec.isRelation === false,
    'A3 ★★ 其它 `###` 段（`### 其它`）**不是**关系段（判据是段名 = 关系，不是「任何 ###」）',
    JSON.stringify(otherSec && { t: otherSec.title, r: otherSec.isRelation }));
  ok(REL.relHeadOf && REL.relHeadOf('#### 细节') === null,
    'A4 `####` 不是段（三级就是最深一层；deep 标题归正文，不切段）',
    JSON.stringify(REL.relHeadOf && REL.relHeadOf('#### 细节')));
  ok(!!REL.relHeadOf && REL.relHeadOf('## 沈砚舟') && REL.relHeadOf('## 沈砚舟').level === 2,
    'A5 `##` 是卡边界不是段（level=2 交给切片器，不进段列表）',
    JSON.stringify(REL.relHeadOf && REL.relHeadOf('## 沈砚舟')));
}

// ==========================================================================
section('B. 三层边（weak / strong / labeled 三分 + weak 默认不可见）');
// ==========================================================================
{
  const ls = linksOf([cardA()]);
  const lab = pick(ls, '林清越');
  const str = pick(ls, '天枢阁');
  const wk = pick(ls, '青崖山');

  ok(ls.length === 3, 'B1 一张卡三种写法 → 三条边（三类**全部产出**，不提前把 weak 过滤掉）', 'n=' + ls.length);
  ok(!!lab && lab.layer === 'labeled' && lab.label === '师门同袍',
    'B2 ★★ labeled：`- [[X]] 一句话` → layer=labeled 且 label = 行内那句话',
    JSON.stringify(lab && { l: lab.layer, t: lab.label }));
  ok(!!str && str.layer === 'strong' && str.label === '',
    'B3 ★★ strong：`### 关系` 段里的裸双链 → layer=strong 且无 label（用户写了个段名）',
    JSON.stringify(str && { l: str.layer, t: str.label }));
  ok(!!wk && wk.layer === 'weak' && wk.label === '',
    'B4 ★★ weak：正文任意位置的双链 → layer=weak（用户什么都不用写）',
    JSON.stringify(wk && { l: wk.layer, t: wk.label }));
  ok(REL.REL_VISIBILITY && REL.REL_VISIBILITY.weak === false
    && REL.REL_VISIBILITY.strong === true && REL.REL_VISIBILITY.labeled === true,
    'B5 ★★ weak **默认不可见**、strong/labeled 可见（分层的第一层是「默认不显示」，否则图还是毛球）',
    JSON.stringify(REL.REL_VISIBILITY));
  const vis = (REL.relVisibleLinks ? REL.relVisibleLinks(ls, REL.REL_VISIBILITY) : []) || [];
  const visLayers = vis.map((l) => l && l.layer).sort().join(',');
  ok(vis.length === 2 && visLayers === 'labeled,strong',
    'B6 ★ 按可见性过滤后只剩 strong + labeled（渲染层直接用这个函数，不在模板里堆 if）', visLayers);
  const all = (REL.relVisibleLinks ? REL.relVisibleLinks(ls, { weak: true, strong: true, labeled: true }) : []) || [];
  ok(all.length === 3, 'B7 用户一键打开 weak → 三层全在（「可切换」不是把 weak 丢掉）', 'n=' + all.length);
  ok(REL.REL_LAYERS && REL.REL_LAYERS.join(',') === 'weak,strong,labeled',
    'B8 三层字面落进代码（层名是数据，不是散落的字符串）', String(REL.REL_LAYERS));
  ok(REL.REL_LAYER_LABEL && REL.REL_LAYER_LABEL.weak && REL.REL_LAYER_LABEL.strong && REL.REL_LAYER_LABEL.labeled,
    'B9 三层各有人话标签（图层开关要显示中文，不能显示 weak/strong）', JSON.stringify(REL.REL_LAYER_LABEL));
}

// ==========================================================================
section('C. 建边范围（`设定/` 内进图、`设定/` 外正文不进图 —— 反向钉）');
// ==========================================================================
let TMP = '';
async function cSection() {
  const NVSRC = readSrc(path.join('novel', 'index.js'));
  const NVNC = codeOnly(NVSRC);
  ok(/novel:relScan/.test(NVNC), 'C1 主进程通道 novel:relScan（扫库这一步需要 IO，只能主进程做）');
  ok(!/require\(\s*['"]electron['"]\s*\)/.test(NVNC), 'C2 模块内零 require(\'electron\')（ctx 注入，无头可测）');

  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-rel-'));
  const lib = { id: 'lib-rel', name: '创作库', path: path.join(TMP, 'lib') };
  fs.mkdirSync(path.join(lib.path, '设定', '人物'), { recursive: true });
  fs.mkdirSync(path.join(lib.path, '正文'), { recursive: true });
  fs.writeFileSync(path.join(lib.path, '设定', '人物', '沈砚舟.md'),
    '---\nname: 沈砚舟\ntype: character\n---\n\n### 关系\n\n- [[林清越]] 师门同袍\n', 'utf8');
  // ★ 反向钉对象：`设定/` 外的正文文件里写双链 —— 它是「引用」，绝不能进图
  fs.writeFileSync(path.join(lib.path, '正文', '第1章.md'),
    '# 第1章\n\n他想起[[沈砚舟]]说过的话。\n', 'utf8');
  fs.writeFileSync(path.join(lib.path, '大纲.md'), '# 第一卷\n\n## 楔子\n\n[[沈砚舟]]登场。\n', 'utf8');

  const handlers = {};
  const ctx = {
    activeLib: () => lib,
    findLib: () => lib,
    safeJoin: (root, rel) => {
      const b = path.resolve(root);
      const f = path.resolve(b, rel || '');
      if (f !== b && !f.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
      return f;
    },
    scheduleIndex: () => { },
    diag: () => { },
  };
  const NV = require(path.join(ROOT, 'novel', 'index.js'));
  NV.register({ handle: (c, f) => { handlers[c] = f; } }, ctx);
  ok(typeof handlers['novel:relScan'] === 'function', 'C3 novel:relScan 已注册（通道在模块内，main.js handle 计数不变）');
  // 红态护栏：通道没注册 → 后续断言逐条红，而不是整段崩
  const call = (a) => (typeof handlers['novel:relScan'] === 'function'
    ? handlers['novel:relScan'](null, a)
    : Promise.resolve({ ok: false, code: 'NO_CHANNEL', message: '通道未注册', data: null }));

  const r = await call({});
  const src = (r && r.data && Array.isArray(r.data.sources)) ? r.data.sources : [];
  const rels = src.map((s) => String(s && s.rel));
  ok(r && r.ok === true && rels.length === 1 && rels[0] === '设定/人物/沈砚舟.md',
    'C4 ★★ 只扫 `设定/` 子树：正文/大纲/设定册根之外的 .md 一条都不返回（范围 = 卡片正文，不是全库）',
    JSON.stringify(rels));
  ok(rels.indexOf('正文/第1章.md') < 0 && rels.indexOf('大纲.md') < 0,
    'C5 ★★ 反向钉：`正文/第1章.md` 里的 `[[沈砚舟]]` 不进货（大纲/正文的双链是引用，是写作台侧栏的活）');
  ok(src.length === 1 && typeof src[0].text === 'string' && src[0].text.indexOf('林清越') >= 0,
    'C6 每条 source 带原文（构建纯函数只需要文本 + rel，不需要再回读磁盘）');
}

// ==========================================================================
section('D. 字段与行号（nodes 的 rel/anchorLine/type、links 的 line 对上原文、无自环）');
// ==========================================================================
{
  const cards = [cardA()];
  const res = (REL.buildRelations ? REL.buildRelations(cards) : null) || {};
  const nodes = Array.isArray(res.nodes) ? res.nodes : [];
  const ls = Array.isArray(res.links) ? res.links : [];

  ok(nodes.length === 1 && nodes[0] && nodes[0].name === '沈砚舟',
    'D1 一张卡一个节点（节点名 = 卡名，图上的点就是卡）', JSON.stringify(nodes[0] && nodes[0].name));
  ok(nodes[0] && nodes[0].rel === '设定/人物/沈砚舟.md' && nodes[0].anchorLine === 1,
    'D2 ★ 节点带 rel + anchorLine（点节点要能跳回源文件那一行）',
    JSON.stringify(nodes[0] && { r: nodes[0].rel, a: nodes[0].anchorLine }));
  ok(nodes[0] && nodes[0].type === 'character', 'D3 节点带 type（用于图上分色）', String(nodes[0] && nodes[0].type));

  const lab = pick(ls, '林清越');
  ok(!!lab && lab.source === '沈砚舟', 'D4 ★ 边存**有向**（source = 当前卡，target = 被提到的人；不合并成一坨）',
    JSON.stringify(lab && { s: lab.source, t: lab.target }));
  // 红态护栏：边还没产出时 lineOf 返回 null，断言红但不崩（红是「断言红」，不是「跑不起来」）
  const lineOfTarget = (t) => { const x = pick(ls, t); return x ? x.line : null; };
  const lines3 = [lineOfTarget('林清越'), lineOfTarget('天枢阁'), lineOfTarget('青崖山')];
  ok(lines3[0] === 10 && lines3[1] === 11 && lines3[2] === 15,
    'D5 ★★ 每条边的 line = 原文**真实行号**（点边跳回那一行；行号算错等于跳错位置）',
    JSON.stringify(lines3));
  ok(!ls.some((l) => l && l.source === l.target),
    'D6 自环被滤掉（卡里写自己的名字不该连一条自己到自己）',
    JSON.stringify(ls.filter((l) => l && l.source === l.target).map((l) => l.target)));
  const selfCard = { name: '沈砚舟', rel: '设定/人物/沈砚舟.md', type: 'character', line: 1, bodyLine: 2, body: '[[沈砚舟]] 是我。' };
  ok(linksOf([selfCard]).length === 0, 'D7 直接构造自引用 → 零边（不是靠调用方过滤）');
  ok(typeof res.nodes === 'object' && typeof res.links === 'object',
    'D8 产出就是 {nodes, links}（echarts graph 的直接入参形态，中间不再转一手）');
}

// ==========================================================================
section('E. 局部重算（二次调用稳定 / 改一张卡只影响它自己出的边）');
// ==========================================================================
{
  const a = cardA();
  const b = { name: '林清越', rel: '设定/人物/林清越.md', type: 'character', line: 1, bodyLine: 2, body: '### 关系\n\n- [[沈砚舟]] 师门同袍' };
  const r1 = (REL.buildRelations ? REL.buildRelations([a, b]) : null) || {};
  const r2 = (REL.buildRelations ? REL.buildRelations([a, b]) : null) || {};
  ok(JSON.stringify(r1) === JSON.stringify(r2),
    'E1 ★ 同一批输入二次调用结果逐字相等（幂等：刷新不该抖，抖了就说明掺了随机/时间）');

  // 只改 b 的正文：a 出来的边必须不变（这是「局部重算」能成立的判据）
  const b2 = { name: '林清越', rel: '设定/人物/林清越.md', type: 'character', line: 1, bodyLine: 2, body: '### 关系\n\n- [[天枢阁]] 旧识' };
  const r3 = (REL.buildRelations ? REL.buildRelations([a, b2]) : null) || {};
  const fromA = (r) => JSON.stringify((r.links || []).filter((l) => l.source === '沈砚舟'));
  ok(fromA(r1) === fromA(r3),
    'E2 ★★ 改一张卡 → 另一张卡出的边**逐字不变**（局部重算的前提；变了就说明构建器串了上下文）',
    fromA(r1) === fromA(r3) ? 'stable' : 'CHANGED');
  const fromB1 = (r1.links || []).filter((l) => l.source === '林清越').map((l) => l.target).join(',');
  const fromB3 = (r3.links || []).filter((l) => l.source === '林清越').map((l) => l.target).join(',');
  ok(fromB1 === '沈砚舟' && fromB3 === '天枢阁',
    'E3 改的那张卡自己的边确实换了（否则 E2 的「不变」没意义：全都不变 = 构建器根本没读）',
    fromB1 + ' -> ' + fromB3);
}

// ==========================================================================
section('F. 端到端真渲染（echarts SSR：纯函数产出直接喂 setOption）');
// ==========================================================================
async function fSection() {
  let ec = null, ver = '';
  try { ec = require(path.join(ROOT, 'lib', 'echarts', 'echarts.min.js')); ver = String(ec && ec.version); } catch (_) { ec = null; }
  ok(!!ec && typeof ec.init === 'function', 'F1 随包 echarts 可加载（零打包器工程里 require 的是 lib/ 下那份单文件）', 'version=' + ver);

  const cards = [cardA(),
    { name: '林清越', rel: '设定/人物/林清越.md', type: 'character', line: 1, bodyLine: 2, body: '### 关系\n\n- [[沈砚舟]] 师门同袍' }];
  const res = (REL.buildRelations ? REL.buildRelations(cards) : null) || { nodes: [], links: [] };
  let svg = '', errMsg = '';
  try {
    const chart = ec.init(null, null, { renderer: 'svg', ssr: true, width: 480, height: 360 });
    chart.setOption({
      animation: false,
      series: [{
        type: 'graph', layout: 'force', roam: false,
        data: (res.nodes || []).map((n) => ({ name: n.name })),
        links: (res.links || []).map((l) => ({ source: l.source, target: l.target })),
      }],
    });
    svg = String(chart.renderToSVGString() || '');
    chart.dispose();
  } catch (e) { errMsg = String((e && e.message) || e); }

  const shapes = (svg.match(/<path/g) || []).length;
  ok(!errMsg && svg.length > 0,
    'F2 ★★ 纯函数产出**直接**喂 setOption 不抛错（graph + force 在 SSR 下可用；必须 renderer:\'svg\'，漏了会报 nodeName of null）',
    errMsg ? ('ERR: ' + errMsg) : ('bytes=' + Buffer.byteLength(svg)));
  ok(shapes >= (res.nodes || []).length,
    'F3 ★★ SVG 里图形元素数 ≥ 节点数（力导向有边线，取宽松判据；关键是**真画了东西**而不是空 svg）',
    'shapes=' + shapes + ' nodes=' + (res.nodes || []).length);
  ok(String(RNC).indexOf("'graph'") >= 0 || String(RNC).indexOf('"graph"') >= 0,
    'F4 ⑥ 渲染层真的用 series.type = graph（不是只把数据算出来没人画）');
  ok(/echarts\.init\(/.test(RNC), 'F5 ⑥ 渲染层调 echarts.init（全局 echarts 由 index.html 在 renderer.js 之前加载）');
}

// ==========================================================================
section('G. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  hasTeeth('A3 `### 关系` 判据放宽成「任何 ###」→ 三层塌成两层',
    (s) => {
      const f = new Function(s + '\nreturn { splitCardSections };')();
      const secs = f.splitCardSections(bodyOfA(), 6) || [];
      const relSecs = secs.filter((x) => x && x.isRelation);
      return relSecs.length === 1;
    },
    REL_REGION, repAll(REL_REGION, "indexOf(REL_STRONG_TITLE) === 0", 'indexOf(REL_STRONG_TITLE) >= 0 || true'));

  hasTeeth('B4 层判定把 labeled 压成 strong（用户写的那句话白写）',
    (s) => {
      const f = new Function(s + '\nreturn { linksOfBody };')();
      const ls = f.linksOfBody(bodyOfA(), 6) || [];
      const lab = ls.filter((l) => l.target === '林清越')[0] || {};
      return lab.layer === 'labeled' && lab.label === '师门同袍';
    },
    // ★ 锚必须落在真实表达式上：原文是 `const layer = labeled ? 'labeled' : (...)`，
    //   写 `layer: 'labeled'` 命不中（对象字面量才有这种写法）→ 变异体逐字等于原文 → 假牙。
    REL_REGION, repAll(REL_REGION, "? 'labeled' :", "? 'strong' :"));

  hasTeeth('B5 weak 默认可见（图立刻变毛球，用户以为产品做坏了）',
    (s) => {
      const f = new Function(s + '\nreturn { REL_VISIBILITY, relVisibleLinks, linksOfBody };')();
      const ls = f.linksOfBody(bodyOfA(), 6) || [];
      return f.REL_VISIBILITY.weak === false && f.relVisibleLinks(ls, f.REL_VISIBILITY).length === 2;
    },
    REL_REGION, repAll(REL_REGION, 'weak: false', 'weak: true'));
}

// ==========================================================================
function finish() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
fSection()
  .then(() => cSection())
  .then(finish)
  .catch((e) => {
    fail++;
    fails.push('运行期异常：' + ((e && e.message) || String(e)));
    finish();
  });
