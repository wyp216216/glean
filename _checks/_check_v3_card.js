/* ============================================================================
 * _check_v3_card.js —— v3.0.0 批 6a「创作内核 · 设定卡」专项门禁（REQ-2201~2205）
 *
 * 依据（基线 §5.1 / §5.2 原文）：
 *   · 三层体量 L0 `设定.md` / L1 `设定/人物.md` / L2 `设定/人物/林清越.md`
 *   · 卡头双形态：册内卡（L0/L1）用**紧贴标题的 `>` 引用块**；独立卡（L2）用 frontmatter
 *     → **一份解析器**，同一张卡两种形态解析结果必须逐字段相等
 *   · 层级约定与大纲一致：`#` 册名 / `##` 一张卡 / `###` 卡内子段
 *   · CARD_TYPES 白名单 13 类（批 6a 原 7 类 + 批 7b 工作族 6 类）+ R-01（未知归 custom、原值保留 cardRaw）+ R-02（读原值不读兜底）
 *   · R-03：关系不写进卡头，一律靠正文 `[[双链]]`
 *   · 引用只写卡名 + 同作品内唯一（重名**报错不静默**）
 *
 * 覆盖：
 *   A  CARD_TYPES 白名单与归一（R-01 / R-02 / 别名 / 批 7b 工作族 6 类已落）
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
const os = require('os');

const ROOT = path.join(__dirname, "..");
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
  const fn = new Function(CARD_REGION + '\nreturn { CARD_TYPES, CARD_TYPE_ALIAS, cardTypeDef, parseCardHeader, classifyCardFile, splitCards, findCardDuplicates, cardHeaderText, rewriteCardAs };');
  return fn();
}
try { CARD = loadCard(); } catch (e) { CARD = { err: String(e && e.message) }; }

// ==========================================================================
section('A. CARD_TYPES 白名单与归一（R-01 / R-02 / 别名 / 批 7b 工作族 6 类已落）');
// ==========================================================================
{
  const types = Array.isArray(CARD.CARD_TYPES) ? CARD.CARD_TYPES : [];
  const keys = types.map((t) => t.key);
  // v3.0 批 7b（REQ-2303）：7 → 13 —— 6 个工作族类（client/project/colleague/supplier/term/contract）
  //   追加在 custom **之前**（custom 永远是兜底，必须在最后；顺序即契约，牙 F1 钉住）。
  // v3.0 批 9a（REQ-2501 / 裁决 B9-1）：13 → 14 —— 追加 `storyboard`（分镜，AI 素材生成的蓝图卡），
  //   位置同样在 custom **之前**（custom 的「兜底必须最后」是唯一顺序红线，分镜不是兜底也不是工作族，
  //   所以插在工作族之后、custom 之前）。增量台账：13 + 1 = 14，无一处已有 key 被合并或删除。
  ok(keys.join(',') === 'character,faction,place,item,system,event,client,project,colleague,supplier,term,contract,storyboard,custom',
    'A1 §5.1 原文 7 类 + 批 7b 工作族 6 类 + 批 9a 分镜，顺序一致'
    + '（原 6 类不动 → 工作族 6 类 → 分镜 → custom 收尾）', keys.join(','));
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
  // v3.0 批 7b：占位断言按约翻转（批 7 只标注「本批不加」→ 批 7b 已加）。
  //   做法照批 5 的先例（0c0f486）：判据从「注释里有预留字样」改成「白名单里真有这 6 个键」。
  const workKeys = ['client', 'project', 'colleague', 'supplier', 'term', 'contract'];
  ok(workKeys.every((k) => keys.indexOf(k) >= 0) && /批 7b/.test(CARD_REGION) && /已加/.test(CARD_REGION),
    'A8 批 7 工作族 6 类已落进白名单（client/project/colleague/supplier/term/contract），注释按约翻转为「批 7b 已加」',
    workKeys.filter((k) => keys.indexOf(k) < 0).join(',') || '6 类齐备');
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
section('F. 卡头自动改写（升格 / 并入时字段一个不丢，正文一字不动）');
// ==========================================================================
{
  const QT = [
    '## 林清越',
    '> 类型：人物 ｜ 别名：小林、清越 ｜ 标签：主角、剑修 ｜ 一句话：天枢阁首徒',
    '',
    '### 外貌',
    '',
    '白衣。与[[沈砚舟]]同出[[天枢阁]]。',
    '',
  ].join('\n');

  const up = CARD.rewriteCardAs ? CARD.rewriteCardAs(QT, 'frontmatter') : '';
  const back = CARD.parseCardHeader ? CARD.parseCardHeader(up) : { fields: {} };
  ok(back.form === 'frontmatter' && back.fields.name === '林清越',
    'F1 ★ L1→L2 升格：卡头改写成 frontmatter 且卡名保留', JSON.stringify({ form: back.form, name: back.fields.name }));
  ok(JSON.stringify(back.fields.aliases) === JSON.stringify(['小林', '清越'])
    && JSON.stringify(back.fields.tags) === JSON.stringify(['主角', '剑修'])
    && back.fields.oneLine === '天枢阁首徒' && back.fields.typeKey === 'character',
    'F2 ★★ 升格后**全部字段保留**（别名/标签/一句话/类型一个不丢）', JSON.stringify(back.fields));
  ok(String(back.body).replace(/\s+/g, '') === '### 外貌白衣。与[[沈砚舟]]同出[[天枢阁]]。'.replace(/\s+/g, ''),
    'F3 ★★ 正文一字不动（升格只改卡头，不碰内容）', JSON.stringify(String(back.body).slice(0, 30)));

  const down = CARD.rewriteCardAs ? CARD.rewriteCardAs(up, 'quote') : '';
  const back2 = CARD.parseCardHeader ? CARD.parseCardHeader(down) : { fields: {} };
  ok(back2.form === 'quote' && back2.fields.name === '林清越'
    && JSON.stringify(back2.fields.aliases) === JSON.stringify(['小林', '清越']),
    'F4 ★ L2→L1 并入：卡头改回 `>` 引用块且字段保留（双向往返不衰减）', JSON.stringify({ form: back2.form, name: back2.fields.name }));
  ok(String(back2.body).replace(/\s+/g, '') === String(back.body).replace(/\s+/g, ''),
    'F5 ★★ 往返（quote→frontmatter→quote）正文仍一字不动');
  ok((down.match(/^## 林清越$/m) || []).length === 1 && down.indexOf('> 类型：') > 0,
    'F6 改写后的册内卡：标题行在上、`>` 卡头紧贴其下（层级约定与 §5.1 一致）');
}

// ==========================================================================
section('G. novel 模块（升格/并入写侧：单点移动 + 不覆盖 + 重名报错 + 越界）');
// ==========================================================================
let TMP = '';
let NV = null;
async function gSection() {
  const NVSRC = readSrc(path.join('novel', 'index.js'));
  const NVNC = codeOnly(NVSRC);
  ok(!!NVSRC, 'G1 novel/index.js 存在（写侧单点模块）');
  ok(/function register\(ipcMain, ctx\)/.test(NVNC), 'G2 register(ipcMain, ctx) 范式（与 office/history 同口径）');
  ok(!/require\(\s*['"]electron['"]\s*\)/.test(NVNC), 'G3 模块内零 require(\'electron\')（无头可测）');
  // ★ 批 7a 修口径：原判据用 `!/^\.\//` 认「包内」，只认同级 `./xxx`，把兄弟模块的
  //   `../office/ooxml` 当成了第三方包 —— 一旦本模块复用 office 的 docx 生成（批 7a 出包就要用）
  //   这条就会误报。改判「以 . 开头即仓内」，并补一条**正向白名单**：仓内跨模块复用必须显式登记，
  //   以后悄悄 require 一个不认识的兄弟模块仍然会红。
  const relReqs = [...NVNC.matchAll(/require\(\s*['"]([^'"]+)['"]\s*\)/g)].map((m) => m[1]);
  const pkgReqs = relReqs.filter((n) => n.charAt(0) !== '.');
  ok(pkgReqs.every((n) => ['fs', 'path', 'crypto'].indexOf(n) >= 0), 'G4 包外 require 只有 fs/path/crypto（零新增依赖）', pkgReqs.join(','));
  const INNER_OK = ['./cardname', '../office/ooxml', '../office/mdblocks'];
  const innerReqs = relReqs.filter((n) => n.charAt(0) === '.');
  ok(innerReqs.every((n) => INNER_OK.indexOf(n) >= 0),
    'G4b 仓内 require 白名单（./cardname 取卡名 / ../office/* 复用 docx 与 md→blocks，不另起一套）',
    innerReqs.join(','));
  ok(/novel:cardMove/.test(NVNC), 'G5 单通道 novel:cardMove（升格/并入共用一处实现）');
  const modes = (NVNC.match(/mode === 'merge'/g) || []).length + (NVNC.match(/mode === 'promote'/g) || []).length;
  ok(modes >= 2, 'G6 两种 mode 在同一实现里分支（不写两套移动逻辑）', 'n=' + modes);
  ok(/CARD_EXISTS/.test(NVNC), 'G7 目标已存在 → CARD_EXISTS（不覆盖）');
  ok(/CARD_DUP/.test(NVNC), 'G8 重名 → CARD_DUP（报错不静默）');

  // 主进程侧卡名提取器要与渲染层同规则：同一批 fixture 上两边卡名必须逐个相等（漂移钉）
  const CN = require(path.join(ROOT, 'novel', 'cardname.js'));
  const fix = [
    ['设定.md', '## 甲\n> 类型：人物\n\n### 外貌\nx\n\n## 乙\n> 类型：势力\n'],
    ['设定/人物/林清越.md', '---\nname: 林清越\ntype: character\n---\n\n正文'],
    ['设定/人物.md', '## 沈砚舟\n> 类型：人物\n'],
  ];
  let same = true;
  const detail = [];
  for (const [rel, text] of fix) {
    const a = CN.cardNamesIn(text, rel);
    const b = (CARD.splitCards ? CARD.splitCards(text, rel).cards : []).map((c) => c.name);
    detail.push({ rel: rel, main: a, renderer: b });
    if (JSON.stringify(a) !== JSON.stringify(b)) same = false;
  }
  ok(same, 'G9 ★ 两侧卡名提取同规则（主进程 cardname.js × 渲染层 splitCards，漂移即红）', JSON.stringify(detail));

  // ---- 沙箱真 fs：真移动、真不覆盖、真报重名 ----
  const handlers = {};
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-card-'));
  const lib = { id: 'lib-card', name: '创作库', path: path.join(TMP, 'lib') };
  fs.mkdirSync(path.join(lib.path, '设定', '人物'), { recursive: true });
  fs.writeFileSync(path.join(lib.path, '设定.md'),
    '# 设定册\n\n## 林清越\n> 类型：人物 ｜ 一句话：首徒\n\n### 外貌\n\n白衣。\n\n## 沈砚舟\n> 类型：势力 ｜ 一句话：阁主\n\n### 外貌\n\n青衫。\n', 'utf8');
  fs.writeFileSync(path.join(lib.path, '设定', '人物.md'), '# 人物\n\n## 苏молч\n> 类型：人物\n\n### 外貌\n\n红衣。\n', 'utf8');

  const ctx = {
    activeLib: () => lib,
    findLib: () => lib,
    safeJoin: (root, rel) => {
      const b = path.resolve(root);
      const f = path.resolve(b, rel || '');
      if (f !== b && !f.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
      return f;
    },
    scheduleIndex: () => {},
    diag: () => {},
  };
  const CN2 = require(path.join(ROOT, 'novel', 'cardname.js'));
  NV = require(path.join(ROOT, 'novel', 'index.js'));
  NV.register({ handle: (c, f) => { handlers[c] = f; } }, ctx);

  // ① 升格：设定.md 里的「林清越」→ 设定/人物/林清越.md（frontmatter 形态）
  const srcText = fs.readFileSync(path.join(lib.path, '设定.md'), 'utf8');
  const chunk = (CARD.splitCards ? CARD.splitCards(srcText, '设定.md').cards : []).find((c) => c.name === '林清越');
  const newCard = CARD.rewriteCardAs ? CARD.rewriteCardAs('## 林清越\n' + (chunk && chunk.fields && chunk.fields.typeRaw ? '' : ''), 'frontmatter') : '';
  const cardText = CARD.rewriteCardAs
    ? CARD.rewriteCardAs('## 林清越\n> 类型：人物 ｜ 一句话：首徒\n\n### 外貌\n\n白衣。\n', 'frontmatter')
    : '';
  const restText = srcText.replace(/## 林清越[\s\S]*?(?=## 沈砚舟)/, '');
  const r1 = await handlers['novel:cardMove'](null, {
    mode: 'promote', fromRel: '设定.md', toRel: '设定/人物/林清越.md',
    name: '林清越', content: cardText, fromContent: restText,
  });
  ok(r1 && r1.ok === true, 'G10 升格通道返回成功', JSON.stringify(r1 && r1.data));
  const l2Abs = path.join(lib.path, '设定', '人物', '林清越.md');
  ok(fs.existsSync(l2Abs) && /^---\n[\s\S]*name: 林清越/.test(fs.readFileSync(l2Abs, 'utf8')),
    'G11 ★ 新文件真落盘且卡头已改写成 frontmatter');
  const afterSrc = fs.readFileSync(path.join(lib.path, '设定.md'), 'utf8');
  ok(afterSrc.indexOf('## 林清越') < 0 && afterSrc.indexOf('## 沈砚舟') >= 0,
    'G12 ★ 源册里该卡段已移除、别的卡不动（只搬这一张）');

  // ② 不覆盖：目标已存在 → CARD_EXISTS，且目标 md5 不变
  const before = fs.readFileSync(l2Abs, 'utf8');
  const r2 = await handlers['novel:cardMove'](null, {
    mode: 'promote', fromRel: '设定.md', toRel: '设定/人物/林清越.md', name: '林清越', content: '新内容', fromContent: 'x',
  });
  ok(r2 && r2.ok === false && String(r2.code).indexOf('CARD_EXISTS') >= 0,
    'G13 ★ 目标已存在 → CARD_EXISTS（绝不覆盖，R-05 同口径）', JSON.stringify({ code: r2 && r2.code }));
  ok(fs.readFileSync(l2Abs, 'utf8') === before, 'G14 ★ 拒绝后目标文件一字未动（不是"先写再报错"）');

  // ③ 重名：并入到已有同名卡的册 → CARD_DUP，且给冲突位置
  //   ★ 源卡文件要真实存在（重名判据排在存在性之后，否则测的是另一条分支）
  fs.writeFileSync(path.join(lib.path, '设定', '人物', '苏молч.md'), '---\nname: 苏молч\ntype: character\n---\n\n### 外貌\n\n红衣。\n', 'utf8');
  const r3 = await handlers['novel:cardMove'](null, {
    mode: 'merge', fromRel: '设定/人物/苏молч.md', toRel: '设定/人物.md',
    name: '苏молч', content: '## 苏молч\n> 类型：人物\n', fromContent: '',
  });
  ok(r3 && r3.ok === false && String(r3.code).indexOf('CARD_DUP') >= 0,
    'G15 ★★ 重名 → CARD_DUP（同作品内卡名唯一，静默合并等于链路指错卡）', JSON.stringify({ code: r3 && r3.code, msg: r3 && r3.message }));
  ok(r3 && r3.data && r3.data.rels && r3.data.rels.length >= 1,
    'G16 冲突位置随错误一起返回（用户才知道去哪改）', JSON.stringify(r3 && r3.data));

  // ④ 并入（无冲突）：L2 卡并进 L1 册尾，源文件删除
  fs.writeFileSync(path.join(lib.path, '设定', '人物', '顾清.md'), '---\nname: 顾清\ntype: character\n---\n\n### 外貌\n\n玄衣。\n', 'utf8');
  const r4 = await handlers['novel:cardMove'](null, {
    mode: 'merge', fromRel: '设定/人物/顾清.md', toRel: '设定/人物.md',
    name: '顾清', content: '## 顾清\n> 类型：人物 ｜ 一句话：\n\n### 外貌\n\n玄衣。\n', fromContent: '',
  });
  ok(r4 && r4.ok === true, 'G17 并入通道返回成功', JSON.stringify(r4 && r4.data));
  const merged = fs.readFileSync(path.join(lib.path, '设定', '人物.md'), 'utf8');
  ok(merged.indexOf('## 顾清') > merged.indexOf('## 苏молч'),
    'G18 ★ 并入 = 追加到册尾（不打乱已有卡的顺序）');
  ok(!fs.existsSync(path.join(lib.path, '设定', '人物', '顾清.md')), 'G19 并入后源文件已删（不留孤本）');

  // ⑤ 越界
  const r5 = await handlers['novel:cardMove'](null, {
    mode: 'promote', fromRel: '../../evil.md', toRel: '设定/x.md', name: 'x', content: 'x', fromContent: 'x',
  });
  ok(r5 && r5.ok === false && Number(r5.code) === 403, 'G20 越界路径 403', JSON.stringify({ code: r5 && r5.code }));

  // ---- 有牙：拆掉重名判据 / 覆盖判据必须翻红 ----
  // 变异锚用「代码里的 E.CARD_DUP / E.CARD_EXISTS 使用点」：把错误码换成 LOCAL_IO，
  //   等价于「判据还在但不再以重名/覆盖码报错」→ 用户侧再也区分不出是冲突还是 IO 失败。
  hasTeeth('G15 重名判据被删（静默合并）',
    (s) => /return fail\(E\.CARD_DUP/.test(codeOnly(s)),
    NVSRC, repAll(NVSRC, 'return fail(E.CARD_DUP', 'return fail(E.LOCAL_IO'));
  hasTeeth('G13 覆盖判据被删（直接覆盖已有卡）',
    (s) => /return fail\(E\.CARD_EXISTS/.test(codeOnly(s)),
    NVSRC, repAll(NVSRC, 'return fail(E.CARD_EXISTS', 'return fail(E.LOCAL_IO'));
}

// ==========================================================================
section('H. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  hasTeeth('A1 白名单删掉 place（地点类卡全落 custom）',
    (s) => {
      const fn = new Function(s + '\nreturn CARD_TYPES;')();
      // 批 9a：13 → 14（storyboard）。删掉 place 后条数掉到 13 → 本条翻红（牙仍然咬得住）
      return fn.map((t) => t.key).indexOf('place') >= 0 && fn.length === 14;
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
function finish() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
gSection().then(finish).catch((e) => {
  fail++;
  fails.push('运行期异常：' + ((e && e.message) || String(e)));
  finish();
});
