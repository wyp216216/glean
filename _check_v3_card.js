/* ============================================================================
 * _check_v3_card.js —— v3.0.0 批 6a「创作内核 · 设定卡」专项门禁（REQ-2201~2205）
 *
 * 依据（基线 §5.1 / §5.2 原文）：
 *   · 三层体量 L0 `设定.md` / L1 `设定/人物.md` / L2 `设定/人物/林清越.md`
 *   · 卡头双形态：册内卡（L0/L1）用**紧贴标题的 `>` 引用块**；独立卡（L2）用 frontmatter
 *     → **一份解析器**，同一张卡两种形态解析结果必须逐字段相等
 *   · 层级约定与大纲一致：`#` 册名 / `##` 一张卡 / `###` 卡内子段
 *   · CARD_TYPES 白名单 7 类 + R-01（未知归 custom、原值保留 cardRaw）+ R-02（读原值不读兜底）
 *   · R-03：关系不写进卡头，一律靠正文 `[[双链]]`
 *   · 引用只写卡名 + 同作品内唯一（重名**报错不静默**）
 *
 * 覆盖：
 *   A  CARD_TYPES 白名单与归一（R-01 / R-02 / 别名 / 批 7 扩展点）
 *   B  卡头双形态等价（沙箱实跑，逐字段 + body 相等）
 *   C  三层体量识别（classifyCardFile + splitCards，`###` 不切）
 *   D  卡名唯一性（重名检出，报错不静默）
 *   E  设定模板（走 templates 三层 + `scene: 'write'` 标记 + §5.2 骨架）
 *   F  有牙自证（≥4）
 *
 * 纪律：纯 Node 可跑，解析器全部沙箱 `new Function` 实跑（不起 Electron）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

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
const M = readSrc('main.js');
const RNC = codeOnly(R);

// 渲染层卡片区（原文喂 new Function；剥注释版只做文本断言）
function region(B, E) {
  const i = R.indexOf(B), j = R.indexOf(E);
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
}
const CARD_REGION = region('/* V3_CARD_BEGIN */', '/* V3_CARD_END */');
const CARD_TEXT = codeOnly(CARD_REGION);

let CARD = {};
function loadCard() {
  const fn = new Function(CARD_REGION + '\nreturn { CARD_TYPES, CARD_TYPE_ALIAS, cardTypeDef, parseCardHeader, classifyCardFile, splitCards, findCardDuplicates };');
  return fn();
}
try { CARD = loadCard(); } catch (e) { CARD = { err: String(e && e.message) }; }

// ==========================================================================
section('A. CARD_TYPES 白名单与归一（R-01 / R-02 / 别名 / 批 7 扩展点）');
// ==========================================================================
{
  const types = Array.isArray(CARD.CARD_TYPES) ? CARD.CARD_TYPES : [];
  const keys = types.map((t) => t.key);
  ok(keys.join(',') === 'character,faction,place,item,system,event,custom',
    'A1 §5.1 原文 7 类且顺序一致（character/faction/place/item/system/event/custom）', keys.join(','));
  ok(types.every((t) => t && t.key && t.label), 'A2 每类都有 key + label（渲染层直接取 label，不另建映射表）');

  const d1 = CARD.cardTypeDef ? CARD.cardTypeDef('character') : null;
  ok(d1 && d1.key === 'character' && d1.label === '人物' && d1.raw === 'character',
    'A3 已知类型归一：character → 人物（raw 保留原值）', JSON.stringify(d1));
  const d2 = CARD.cardTypeDef ? CARD.cardTypeDef('外星科技') : null;
  ok(d2 && d2.key === 'custom' && d2.label === '其他' && d2.raw === '外星科技',
    'A4 ★ R-01 未知类型归 custom 且**原值保留**到 raw（写错字不丢信息）', JSON.stringify(d2));
  const d3 = CARD.cardTypeDef ? CARD.cardTypeDef('location') : null;
  ok(d3 && d3.key === 'place' && d3.raw === 'location',
    'A5 ★ 别名归一：批 1 SCENE_DEFS 落的 location → place（否则场景卡片池里会出现未注册键）', JSON.stringify(d3));
  const d4 = CARD.cardTypeDef ? CARD.cardTypeDef('') : null;
  ok(d4 && d4.key === 'custom' && d4.raw === '',
    'A6 空值归 custom 且 raw 为空（不把 undefined 伪装成「其他」）', JSON.stringify(d4));
  ok(/R-02/.test(CARD_REGION) && /读原值/.test(CARD_REGION),
    'A7 ★ R-02 写进代码注释：归一读原值、不用 `map[k] \\|\\| 其他` 伪装缺 key');
  ok(/批 7/.test(CARD_REGION) && /client/.test(CARD_REGION) && /contract/.test(CARD_REGION),
    'A8 批 7 工作族 6 类扩展点已标注（client/project/colleague/supplier/term/contract），本批不加');
  ok(/R-03/.test(CARD_REGION) && /关系不写进卡头/.test(CARD_REGION.replace(/\s/g, '')),
    'A9 ★ R-03 写进代码注释：关系不写进卡头，一律靠正文 [[双链]]');
}

// ==========================================================================
section('B. 卡头双形态等价（一份解析器，逐字段相等）');
// ==========================================================================
{
  const FM = [
    '---',
    'name: 林清越',
    'type: character',
    'aliases: 小林、清越',
    'tags: 主角、剑修',
    'summary: 天枢阁首徒，剑意极冷',
    '---',
    '',
    '## 林清越',
    '',
    '### 外貌',
    '',
    '白衣，剑眉。与[[沈砚舟]]同出[[天枢阁]]。',
    '',
  ].join('\n');
  const QT = [
    '## 林清越',
    '> 类型：人物 ｜ 别名：小林、清越 ｜ 标签：主角、剑修 ｜ 一句话：天枢阁首徒，剑意极冷',
    '',
    '### 外貌',
    '',
    '白衣，剑眉。与[[沈砚舟]]同出[[天枢阁]]。',
    '',
  ].join('\n');

  const a = CARD.parseCardHeader ? CARD.parseCardHeader(FM) : {};
  const b = CARD.parseCardHeader ? CARD.parseCardHeader(QT) : {};
  ok(a.form === 'frontmatter', 'B1 frontmatter 形态识别为 form=frontmatter', a.form);
  ok(b.form === 'quote', 'B2 引用块形态识别为 form=quote', b.form);

  const f = (x) => (x && x.fields) || {};
  const keys = ['name', 'type', 'typeKey', 'typeLabel', 'oneLine'];
  ok(keys.every((k) => f(a)[k] === f(b)[k]),
    'B3 ★★ 五种标量字段逐项相等（双形态等价：同一张卡换个写法不能变另一个人）',
    JSON.stringify({ fm: keys.map((k) => f(a)[k]), qt: keys.map((k) => f(b)[k]) }));
  const al = f(a).aliases || [], bl = f(b).aliases || [];
  ok(JSON.stringify(al) === JSON.stringify(bl) && al.length === 2,
    'B4 ★ 别名数组相等（、/ , 两种分隔符都要吃下）', JSON.stringify({ fm: al, qt: bl }));
  const tg = f(a).tags || [], tg2 = f(b).tags || [];
  ok(JSON.stringify(tg) === JSON.stringify(tg2) && tg.length === 2,
    'B5 ★ 标签数组相等', JSON.stringify({ fm: tg, qt: tg2 }));
  ok(String(a.body).replace(/\s+/g, '') === String(b.body).replace(/\s+/g, ''),
    'B6 ★★ 正文相等（卡头改写不该动正文一字，升格/并入就靠这条）',
    JSON.stringify({ fm: String(a.body).slice(0, 24), qt: String(b.body).slice(0, 24) }));
  ok(String(a.body).indexOf('> 类型：') < 0 && String(a.body).indexOf('name: 林清越') < 0,
    'B7 正文里已剥掉卡头（否则每张卡的内容都自带一段元信息）');
  ok(f(a).typeKey === 'character' && f(a).typeLabel === '人物' && f(a).type === 'character',
    'B8 type 原始值 + typeKey 归一值 + typeLabel 展示名三件都在（三层各有用途）', JSON.stringify(f(a)));

  const none = CARD.parseCardHeader ? CARD.parseCardHeader('## 无卡头\n\n只有正文。\n') : {};
  ok(none.form === 'none' && none.fields && none.fields.name === '无卡头' && /只有正文/.test(none.body || ''),
    'B9 没有卡头也不崩：form=none，卡名回落标题，正文照旧（宽容解析）', JSON.stringify({ form: none.form, name: (none.fields || {}).name }));
  const l2 = CARD.parseCardHeader ? CARD.parseCardHeader('---\ntype: 未知种类\n---\n\n正文') : {};
  ok(f(l2).typeKey === 'custom' && f(l2).typeRaw === '未知种类',
    'B10 ★ R-01 在真解析链上生效：卡头写了未知类型 → custom + 原值保留', JSON.stringify(f(l2)));
}

// ==========================================================================
section('C. 三层体量识别（L0 / L1 / L2 + `###` 不切）');
// ==========================================================================
{
  const c = (rel) => (CARD.classifyCardFile ? CARD.classifyCardFile(rel) : null);
  const l0 = c('设定.md');
  ok(l0 && l0.level === 0 && l0.book === '设定', 'C1 设定.md → L0 单册', JSON.stringify(l0));
  const l1 = c('设定/人物.md');
  ok(l1 && l1.level === 1 && l1.category === '人物', 'C2 设定/人物.md → L1 分类册', JSON.stringify(l1));
  const l2 = c('设定/人物/林清越.md');
  ok(l2 && l2.level === 2 && l2.category === '人物' && l2.name === '林清越', 'C3 设定/人物/林清越.md → L2 独立卡', JSON.stringify(l2));
  ok(c('日记/2026-10-18.md') === null && c('设定/人物/外貌.md') !== null,
    'C4 非设定目录返回 null（不误判全库文档为卡）', JSON.stringify(c('日记/2026-10-18.md')));

  const BOOK = [
    '# 设定册',
    '',
    '## 林清越',
    '> 类型：人物 ｜ 一句话：天枢阁首徒',
    '',
    '### 外貌',
    '白衣。',
    '',
    '### 关系',
    '- [[沈砚舟]] 师门同袍',
    '',
    '## 沈砚舟',
    '> 类型：人物 ｜ 一句话：天枢阁主',
    '',
    '### 外貌',
    '青衫。',
    '',
  ].join('\n');
  const sp = CARD.splitCards ? CARD.splitCards(BOOK, '设定.md') : { cards: [] };
  ok(sp.cards && sp.cards.length === 2, 'C5 ★ 册内按 `##` 切片得 2 张卡', 'n=' + ((sp.cards || []).length));
  ok(sp.cards[0] && sp.cards[0].name === '林清越' && sp.cards[1] && sp.cards[1].name === '沈砚舟',
    'C6 卡名取自标题，按出现顺序（顺序即阅读顺序）', JSON.stringify((sp.cards || []).map((x) => x.name)));
  ok(sp.cards[0] && /### 外貌/.test(sp.cards[0].body) && /### 关系/.test(sp.cards[0].body),
    'C7 ★ `###` 是卡内子段**不切**（切了就变成一张卡拆成三张）');
  ok(sp.cards[0] && Number(sp.cards[0].line) > 0,
    'C8 每张卡带行号锚点（点卡跳原文要落到那一行）', String(sp.cards[0] && sp.cards[0].line));
  ok(sp.cards[0] && sp.cards[0].fields && sp.cards[0].fields.typeLabel === '人物',
    'C9 ★ 切片后每张卡自动带解析好的卡头（一次解析，下游不用再 parse）', JSON.stringify(sp.cards[0] && sp.cards[0].fields));

  const sp2 = CARD.splitCards ? CARD.splitCards(FM_L2(), '设定/人物/林清越.md') : { cards: [] };
  ok(sp2.cards && sp2.cards.length === 1 && sp2.cards[0].name === '林清越' && sp2.level === 2,
    'C10 ★ L2 独立卡：整篇就是一张卡（不再按 ## 切）', JSON.stringify({ n: (sp2.cards || []).length, level: sp2.level }));
}

// ==========================================================================
section('D. 卡名唯一性（同作品内，重名报错不静默）');
// ==========================================================================
{
  const cards = [
    { name: '林清越', rel: '设定/人物.md' },
    { name: '沈砚舟', rel: '设定/人物.md' },
    { name: '林清越', rel: '设定/人物/林清越.md' },
  ];
  const dup = CARD.findCardDuplicates ? CARD.findCardDuplicates(cards) : [];
  ok(Array.isArray(dup) && dup.length === 1 && dup[0].name === '林清越',
    'D1 ★ 重名检出 1 组（林清越在人物.md 与 人物/林清越.md 各一份）', JSON.stringify(dup));
  ok(!!dup[0] && dup[0].rels && dup[0].rels.length === 2,
    'D2 报错要指出**冲突卡位置**（两个 rel 都给，否则用户找不到）', JSON.stringify(dup[0] && dup[0].rels));
  const none = CARD.findCardDuplicates ? CARD.findCardDuplicates([{ name: '甲', rel: 'a.md' }, { name: '乙', rel: 'b.md' }]) : null;
  ok(Array.isArray(none) && none.length === 0, 'D3 无重名返回空数组（不误报）');
}

// ==========================================================================
section('E. 设定模板（走 templates 三层 + scene: write + §5.2 骨架）');
// ==========================================================================
{
  const iT = M.indexOf('const TEMPLATES = [');
  const iEnd = M.indexOf('\n];', iT);
  const block = iT >= 0 && iEnd > iT ? M.slice(iT, iEnd) : '';
  const idx = block.indexOf("id: 'setting-card'");
  const seg = idx >= 0 ? block.slice(idx, block.indexOf("\n  },", idx) + 4) : '';
  ok(idx >= 0, 'E1 main.js TEMPLATES 新增 id=setting-card（走既有三层模板，不新造引擎）');
  ok(/scene: 'write'/.test(seg), 'E2 ★ 带 scene: write 标记（批 3 的 H6 置顶解析直接复用，零新机制）');
  ok(/## \{\{名称\}\}/.test(seg) || /## \{\{title\}\}/.test(seg),
    'E3 骨架里有 `## 卡名` 位（一张卡的起点，复制该段即多一张卡）');
  ok(/> 类型：/.test(seg) && /别名：/.test(seg) && /一句话：/.test(seg),
    'E4 ★ 卡头模板就是 `>` 引用块形态（与 §5.2 原文一致，不挡在正文前）');
  ok(/### 外貌/.test(seg) && /### 性格/.test(seg) && /### 背景/.test(seg) && /### 关系/.test(seg),
    'E5 §5.2 四段骨架齐（约定靠模板下发，不靠文档教育）');
  ok(seg.indexOf('[[') < 0, 'E6 ★ 示例行不得带 `[[`（否则模板一生成就多出一条未解析虚线边）');
  ok(/# \{\{title\}\}/.test(seg), 'E7 首行保留 `# {{title}}`（册名位：与既有「标题已注入」冒烟约定一致）');
}

// ==========================================================================
section('F. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  hasTeeth('A1 白名单删掉 place（地点类卡全落 custom）',
    (s) => {
      const fn = new Function(s + '\nreturn CARD_TYPES;')();
      return fn.map((t) => t.key).indexOf('place') >= 0 && fn.length === 7;
    },
    CARD_REGION, repAll(CARD_REGION, "{ key: 'place', label: '地点' },", ''));

  hasTeeth('A5 别名表删掉 location（批 1 旧译变成未注册键）',
    (s) => {
      const fn = new Function(s + '\nreturn cardTypeDef;')();
      return fn('location').key === 'place';
    },
    CARD_REGION, repAll(CARD_REGION, "location: 'place'", "location: 'location'"));

  hasTeeth('B3 quote 形态不读 type（同一张卡换个写法就丢了类型）',
    (s) => {
      const fn = new Function(s + '\nreturn parseCardHeader;')();
      return fn('## 林清越\n> 类型：人物 ｜ 别名：小林 ｜ 标签：主角 ｜ 一句话：首徒\n').fields.typeKey === 'character';
    },
    CARD_REGION, repAll(CARD_REGION, "type: q('类型')", "type: ''"));

  hasTeeth('C7 `###` 也被当卡片切点（一张卡拆成三张）',
    (s) => {
      const fn = new Function(s + '\nreturn splitCards;')();
      const book = '# 册\n\n## 甲\n> 类型：人物\n\n### 外貌\n白衣。\n\n## 乙\n> 类型：人物\n\n### 外貌\n青衫。\n';
      return fn(book, '设定.md').cards.length === 2;
    },
    CARD_REGION, repAll(CARD_REGION, "'## '", "'## ', '### '"));

  hasTeeth('D1 重名检测被关掉（静默，链路指错卡）',
    (s) => {
      const fn = new Function(s + '\nreturn findCardDuplicates;')();
      return fn([{ name: 'A', rel: 'x.md' }, { name: 'A', rel: 'y.md' }]).length === 1;
    },
    CARD_REGION, repAll(CARD_REGION, 'if (m[name]) dup.push', 'if (false) dup.push'));
}

function FM_L2() {
  return ['---', 'name: 林清越', 'type: character', '---', '', '正文一句。', ''].join('\n');
}

// ==========================================================================
console.log('\n----------------------------------------');
if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
console.log('TOTAL pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
