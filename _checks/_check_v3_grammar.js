/* ============================================================================
 * _check_v3_grammar.js —— v3.0.0 批 6b「T-21 零语法入口」专项门禁
 *                         （REQ-2213 四条入口 / REQ-2214 双链补全 / REQ-2215 宽容解析）
 *
 * 依据（基线 §5.6）：
 *   ★ 总纲：**不要让用户「插入模板」，让产品「生成语法」。** 用户只需说意图，`##` / `> ` / `[[ ]]`
 *     由产品落笔。**语法是产品的实现细节，不是用户的概念。**
 *   · 四条入口写的是**同一份 md**：① 新建表单 ② 卡片面板 ③ 斜杠命令 ④ 段内补段。
 *     不是「两种数据要同步」，是「同一个东西的两种看法」。
 *   · 双链补全（对非 md 用户最有效的一招）：打「沈」→ 提示「沈砚舟（人物）」→ 回车 → `[[沈砚舟]]`。
 *   · 宽容解析：`#` 当卡片标题（整册只有一级 → 就当卡片；与 `##` 混用 → 只提示不自动改）/
 *     忘写卡头（照常识别、类型归 custom、轻提示）/ 写名字没加 `[[]]`（不自动认作关系，只提议）。
 *   ★★★ 这套设计里**最重要的教学机制**：用户是在用的过程中被教会语法的，不是先读文档；
 *     且**只提议不擅自改文件**（守住「要动就点头」）。
 *
 * 覆盖：
 *   A 四条入口同构（四条各走一遍，产物用**同一个 parseCardHeader / splitCards** 解析，结构等价）
 *   B 双链补全（前缀优先 / 类型标签 / `]]` 自动闭合 / 已在 `[[…]]` 内不重复套 / 不在 `[[` 内不动手）
 *     ★ 闭合判据要连「光标停在两个 `]` 中间」一起判：只认 `]]` 的话，刚闭合完光标停在 `]|]`
 *       会返回一条 `沈砚舟]` 的垃圾 query，弹窗闪一下 —— 满屏乱弹正是这种。
 *   C 宽容解析（`#` 当卡片 / 忘卡头归 custom / 只提示 / 混用取宽容那一支）
 *   D 反向钉（「只提示」三条路径不产出可写内容；纯函数区零 fs；无自动改写通道）
 *   G 有牙（5 处，变异方向按实现语义推）
 *
 * 取区方式：本门禁把 `V3_GRAMMAR` 区与 `V3_CARD` 区**拼起来**求值 —— 因为 A 段要证明
 *   「四条入口的产物能被同一个解析器读出等价结构」。自己再写一个解析器去验，等于什么都没验。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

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
const RNC = codeOnly(R);
function region(B, E) {
  const i = R.indexOf(B), j = R.indexOf(E);
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
}
const G_REGION = region('/* V3_GRAMMAR_BEGIN */', '/* V3_GRAMMAR_END */');
const C_REGION = region('/* V3_CARD_BEGIN */', '/* V3_CARD_END */');

const EXPORTS = '\nreturn { GRAMMAR_CARD_HEAD, GRAMMAR_SECTION_HEAD, GRAMMAR_SECTION_RELATION, GRAMMAR_SECTIONS,'
  + ' grammarCardText, grammarAppendCard, grammarSectionRange, grammarAddRelation, grammarAddSection, grammarSetType,'
  + ' grammarSlashCardItems, wikiQueryAt, wikiSuggest, wikiApply, cardHeadPlan, toleranceNotes,'
  + ' CARD_TYPES, parseCardHeader, splitCards };';

let G = {};
try {
  G = new Function(G_REGION + '\n' + C_REGION + EXPORTS)();
} catch (e) { G = { err: String(e && e.message) }; }

/* --------------------------------------------------------------------------
 * 四条入口各走一遍，得到「一份 md」。产物必须能被同一个 parseCardHeader 读出等价结构。
 * ------------------------------------------------------------------------ */
const NAME = '沈砚舟';
const TYPE_LABEL = '人物';

/** ① 新建表单（主路径）：填表 → 生成完整卡片 → 追加到册末尾 */
function entryForm() {
  const card = G.grammarCardText ? G.grammarCardText(NAME, TYPE_LABEL, '') : '';
  return { text: G.grammarAppendCard ? G.grammarAppendCard('', card, '人物') : '', card: card };
}
/** ② 卡片面板：改卡头 / 「+ 添加关系」——在已有卡上只追加关系段一行 */
function entryPanel(base) {
  return { text: G.grammarAddRelation ? G.grammarAddRelation(base, '林清越', '师门同袍') : base };
}
/** ③ 斜杠命令：`/人物` → 插入骨架（类型名来自 CARD_TYPES，不是菜单表抄字面） */
function entrySlash() {
  const items = G.grammarSlashCardItems ? G.grammarSlashCardItems() : [];
  const it = items.filter((x) => x && x.label === TYPE_LABEL)[0] || null;
  return { items: items, item: it, text: it ? it.insert : '' };
}
/** ④ 段内补段：「+ 加一段」→ `### 段落名` */
function entrySection(base, title) {
  return { text: G.grammarAddSection ? G.grammarAddSection(base, title) : base };
}

const parseOne = (text) => {
  if (!G.parseCardHeader) return null;
  const p = G.parseCardHeader(text);
  return p;
};

// ==========================================================================
section('A. 四条入口同构（四条各走一遍 → 同一个解析器读出等价结构）');
// ==========================================================================
{
  const e1 = entryForm();
  const p1 = parseOne(e1.card) || {};

  ok(!!p1.fields && p1.fields.name === NAME && p1.fields.typeKey === 'character',
    'A1 ① 表单产物被 `parseCardHeader` 读出 卡名 + 类型（character）—— 同一个解析器，不是另写一个',
    JSON.stringify(p1.fields && { n: p1.fields.name, t: p1.fields.typeKey }));
  ok(p1.form === 'quote', 'A2 ① 生成的是**册内卡**形态（`## 卡名` + `> 类型：…` 引用块），不是让用户手写 frontmatter', String(p1.form));

  // ★ 同构的核心：①（表单）与 ③（斜杠）产出**逐字相同**的卡文本
  const e3 = entrySlash();
  const p3 = parseOne(e3.item ? e3.item.insert : '') || {};
  const norm = (s) => String(s == null ? '' : s).replace(/未命名/g, NAME);
  ok(!!e3.item && norm(e3.item.insert) === norm(e1.card),
    'A3 ★★ ①（表单）与 ③（斜杠）对同一卡名/类型产出**逐字相同**的卡文本（册内卡形态下逐字相等；① 真机走主进程 setting-card 模板，两边卡头键集由 A11 钉住）',
    e3.item ? JSON.stringify(norm(e3.item.insert).slice(0, 18)) : 'no-item');
  ok(!!e3.items && e3.items.length === (G.CARD_TYPES || []).length
    && e3.items.every((it) => (G.CARD_TYPES || []).some((d) => d.label === it.label)),
    'A4 ★ 斜杠卡片项的类型名**全部来自 CARD_TYPES**（菜单表不抄字面；加一种卡不用改两处）',
    (e3.items || []).map((x) => x.label).join('/'));

  // ① 追加到册末尾：册内卡形态 → splitCards 读出 1 张
  const sc = (G.splitCards ? G.splitCards(e1.text, '设定/人物.md') : null) || { cards: [] };
  ok((sc.cards || []).length === 1 && (sc.cards[0] || {}).name === NAME,
    'A5 ① 追加到册末尾后，`splitCards` 从**册文件**里读出 1 张卡（写的是同一份 md，不是旁路数据）',
    'n=' + (sc.cards || []).length);

  // ② 加关系：只动关系段
  const e2 = entryPanel(e1.card);
  const p2 = parseOne(e2.text) || {};
  const body2 = String(p2.body || '');
  ok(body2.indexOf('- [[林清越]] 师门同袍') >= 0,
    'A6 ★★ ② 「+ 添加关系」→ 关系段里出现 `- [[林清越]] 师门同袍`（labeled 层的生成器）',
    (body2.split('\n').filter((l) => l.indexOf('[[林清越]]') >= 0)[0] || ''));
  const secsLeft = (G.GRAMMAR_SECTIONS || []).filter((s) => body2.indexOf('### ' + s) >= 0);
  ok(secsLeft.length === (G.GRAMMAR_SECTIONS || []).length,
    'A7 ★ ② 加关系不破坏其它段（四段全在；改一段不回头改别处 = R-06 单向）', secsLeft.join('/'));

  // ④ 加一段
  const e4 = entrySection(e1.card, '口癖');
  const p4 = parseOne(e4.text) || {};
  ok(String(p4.body || '').indexOf('### 口癖') >= 0,
    'A8 ★★ ④ 「+ 加一段」→ 正文出现 `### 口癖`（用户不用记几个 `#`）',
    (String(p4.body || '').split('\n').filter((l) => l.indexOf('### 口癖') >= 0)[0] || ''));
  const secsBefore = String(p1.body || '').split('\n').filter((l) => l.indexOf('### ') === 0).length;
  const secsAfter = String(p4.body || '').split('\n').filter((l) => l.indexOf('### ') === 0).length;
  ok(secsAfter === secsBefore + 1,
    'A9 ④ 段数 +1（只加一段，不重排、不动原有序）', secsBefore + ' -> ' + secsAfter);

  // ② 改类型：换卡头那一行的**值**，不是多加一行
  const retyped = G.grammarSetType ? G.grammarSetType(e1.card, '势力') : '';
  const p5 = parseOne(retyped) || {};
  const typeLines = String(retyped).split('\n').filter((l) => l.indexOf('> 类型：') === 0).length;
  const secsKept = (G.GRAMMAR_SECTIONS || []).filter((s) => String(retyped).indexOf('### ' + s) >= 0).length;
  // ★ 判 typeRaw（用户写的原值）与归一后的 typeKey 一起看：只判 typeKey 的话，
  //   万一类型表里将来加个别名（如 location→place），改错值也可能撞出同一个 key。
  const f5 = (p5.fields || {});
  ok(f5.typeRaw === '势力' && f5.typeKey === 'faction' && typeLines === 1
    && secsKept === (G.GRAMMAR_SECTIONS || []).length,
    'A10 ★★ ② 改类型 = 换卡头那一行的值（不是多长出一行卡头；四段一个不少）',
    'raw=' + String(f5.typeRaw) + ' key=' + String(f5.typeKey) + ' 类型行=' + typeLines + ' 段=' + secsKept);

  // ★★ 卡头形态不许分叉：语法生成器与主进程 `setting-card` 模板必须是**同一套键**
  //   （两种卡头 = parseCardHeader 得兼容两套写法，早晚漏一处）。比键集，不比整行字面：
  //   模板里是「人物」写死的示例值，往后改示例值不该让这条断言假红。
  const headKeys = (line) => String(line).replace(/^>\s?/, '').split('｜')
    .map((p) => p.split('：')[0].trim()).filter(Boolean).join('/');
  const tplHeadLine = String((readSrc('main.js').match(/'>\s*类型：[^']*'/) || [''])[0]).replace(/'/g, '');
  const genHeadLine = String(e1.card || '').split('\n').filter((l) => l.indexOf('>') === 0)[0] || '';
  ok(headKeys(tplHeadLine) === '类型/别名/标签/一句话' && headKeys(genHeadLine) === headKeys(tplHeadLine),
    'A11 ★★ 语法生成的卡头与主进程 `setting-card` 模板**键集全等**（不长出第二套卡头）',
    '模板 ' + headKeys(tplHeadLine) + ' ｜ 生成 ' + headKeys(genHeadLine));
}

// ==========================================================================
section('B. 双链补全（REQ-2214：打「沈」→「沈砚舟（人物）」→ 回车 → `[[沈砚舟]]`）');
// ==========================================================================
{
  const ENTRIES = [
    { name: '沈砚舟', category: '人物' },
    { name: '沈家', category: '势力' },
    { name: '林清越', category: '人物' },
    { name: '天枢阁', category: '势力' },
  ];

  const w = (G.wikiQueryAt ? G.wikiQueryAt('他说[[沈', 5) : null) || {};
  ok(w.from === 2 && w.query === '沈' && w.to === 5, 'B1 ★ 触发判据：`[[` 之后到光标之间就是 query', JSON.stringify(w));
  // ★ 三个游标都要判：8 = 停在 `]` 与 `]` **中间**（最容易漏的一种，光标在这里弹窗＝闪一下），
  //   9 = 紧跟 `]]` 之后（回车补全后的自然落点），12 = 更后面的正文。
  const wClosed = (c) => (G.wikiQueryAt ? G.wikiQueryAt('他说[[沈砚舟]]走了', c) : 'skip');
  ok(!wClosed(8) && !wClosed(9) && !wClosed(12),
    'B2 ★ 已有 `]]` 闭合后再打不算（含光标停在两个 `]` 中间）—— 否则满屏乱弹',
    [8, 9, 12].map((c) => c + ':' + JSON.stringify(wClosed(c))).join(' '));
  ok(!(G.wikiQueryAt ? G.wikiQueryAt('普通一句话', 3) : null), 'B3 没有 `[[` 不触发');

  // ★ B4 只钉「都在」+「按名字单调」，**不钉谁排前面**：
  //   沈家 U+5BB6 < 沈砚舟 U+7825，写死顺序等于把断言的正确性押在码点上（批 6a 踩过这个坑）。
  const sug = (G.wikiSuggest ? G.wikiSuggest(ENTRIES, '沈') : []) || [];
  const sugNames = sug.map((s) => s.name);
  const bothThere = sugNames.length === 2 && sugNames.indexOf('沈砚舟') >= 0 && sugNames.indexOf('沈家') >= 0;
  const monoByName = sugNames.length >= 2 && sugNames.slice(1).every((n, i) => sugNames[i] <= n);
  ok(bothThere && monoByName,
    'B4 ★★ 前缀匹配：「沈」→ 沈砚舟 / 沈家 都在（同前缀全给，且按名字稳定排序）', sugNames.join('/'));
  const shen = sug.filter((s) => s && s.name === '沈砚舟')[0] || null;
  ok(shen && shen.label === '沈砚舟（人物）',
    'B5 ★★ 提示项带**类型标签**（`沈砚舟（人物）`），不是裸名字 —— 图上分色/防重名都靠它', String(shen && shen.label));
  const sugAll = (G.wikiSuggest ? G.wikiSuggest(ENTRIES, '') : []) || [];
  ok(sugAll.length === 4, 'B6 空 query → 全列（刚打 `[[` 时先给全库卡名）', 'n=' + sugAll.length);
  const mid = (G.wikiSuggest ? G.wikiSuggest(ENTRIES, '清') : []) || [];
  ok(mid.length === 1 && mid[0].name === '林清越',
    'B7 包含匹配也认（「清」→ 林清越），但排在**前缀匹配之后**', mid.map((s) => s.name).join('/'));

  const ap = (G.wikiApply ? G.wikiApply('他说[[沈', 5, '沈砚舟') : null) || {};
  // ★ 期望值不是魔法数字 8 或 9，而是「光标落在 `]]` 之后」这个**语义**：
  //   cursor === text.length 且 text 的末两位是 `]]`。顺带把「落点在两个 `]` 中间」这种差一错误挡掉。
  const apText = String(ap.text == null ? '' : ap.text);
  ok(apText === '他说[[沈砚舟]]' && ap.cursor === apText.length && apText.slice(ap.cursor - 2, ap.cursor) === ']]',
    'B8 ★★ 回车补成 `[[沈砚舟]]`（`]]` 自动闭合，光标落到 `]]` 之后可继续写）', JSON.stringify(ap));
  const ap2 = (G.wikiApply ? G.wikiApply('他说[[沈]]走了', 5, '沈砚舟') : null) || {};
  ok(ap2.text === '他说[[沈砚舟]]走了',
    'B9 ★★ 光标后已有 `]]` → **不重复套**（只换名字，不会变成 `[[沈砚舟]]]]`）', JSON.stringify(ap2.text));
  ok(!(G.wikiApply ? G.wikiApply('他说沈', 3, '沈砚舟') : null),
    'B10 不在 `[[…]]` 内 → 补全不动手（交给「检测到提到…」那条提议机制，绝不擅自插语法）');

  // ★★ 拼语法的地方**只能有一处**：wikiApply 把替换区间一起交出来，
  //    UI 层（V3_GRAMMAR_UI 区）才不用自己拼 `[[` / `]]`。
  const ap3 = (G.wikiApply ? G.wikiApply('他说[[沈', 5, '沈砚舟') : null) || {};
  ok(ap3.from === 4 && ap3.to === 5 && ap3.insert === '沈砚舟]]',
    'B11 ★★ `wikiApply` 带回替换区间（from / to / insert）—— UI 只做区间替换，不拼方括号',
    JSON.stringify({ from: ap3.from, to: ap3.to, insert: ap3.insert }));
  const UI_REGION = region('/* V3_GRAMMAR_UI_BEGIN */', '/* V3_GRAMMAR_UI_END */');
  const UINC = codeOnly(UI_REGION);
  ok(!!UINC && UINC.indexOf("'[['") < 0 && UINC.indexOf("']]'") < 0,
    'B12 ★★ UI 接线区**一个双链字面都没有**（`[[` / `]]` 只在纯函数区拼，接线层无从拼错）',
    'UI 区 ' + UINC.length + ' 字符');
}

// ==========================================================================
section('C. 宽容解析（REQ-2215：`#` 当卡片 / 忘卡头归 custom / 只提示不自动改）');
// ==========================================================================
{
  const planH1 = (G.cardHeadPlan ? G.cardHeadPlan('# 沈砚舟\n\n剑修。\n\n# 林清越\n\n刀客。\n') : null) || {};
  ok(planH1.head === '# ' && planH1.mixed === false,
    'C1 ★★ 整册只有一级标题 → 就当卡片（`head = "# "`；用户写了一层就够，产品跟着他走）', JSON.stringify(planH1));
  const planMix = (G.cardHeadPlan ? G.cardHeadPlan('# 人物册\n\n## 沈砚舟\n\n剑修。\n') : null) || {};
  ok(planMix.head === '## ' && planMix.mixed === true,
    'C2 ★★ 一级 + 二级混用 → **保持 `##`**（head 不跟着变成 `#`）且标记 mixed（只提示，不自动改）', JSON.stringify(planMix));
  const planH2 = (G.cardHeadPlan ? G.cardHeadPlan('## 沈砚舟\n\n剑修。\n') : null) || {};
  ok(planH2.head === '## ' && planH2.mixed === false, 'C3 正常 `##` 册不误判成 `#`', JSON.stringify(planH2));

  const noHeader = '## 沈砚舟\n\n剑修，出身寒门。\n';
  const pH = parseOne(noHeader) || {};
  ok(pH.form === 'none' && pH.fields && pH.fields.typeKey === 'custom',
    'C4 ★ 忘写卡头 → 照常识别，类型归 `custom`（不报错、不拒绝；宁可认成「其他」也别挡人）',
    JSON.stringify({ f: pH.form, t: pH.fields && pH.fields.typeKey }));

  const notes = (G.toleranceNotes ? G.toleranceNotes([
    { name: '沈砚舟', form: 'none', body: '他认识林清越。' },
    { name: '林清越', form: 'quote', body: '他认识[[沈砚舟]]。' },
  ], ['沈砚舟', '林清越']) : []) || [];
  const kinds = notes.map((n) => n.kind).join(',');
  ok(kinds.indexOf('no-header') >= 0, 'C5 ★ 忘卡头 → 轻提示（kind = no-header）', kinds);
  const plain = notes.filter((n) => n.kind === 'plain-mention') || [];
  ok(plain.length === 1 && plain[0].name === '沈砚舟' && plain[0].target === '林清越',
    'C6 ★★ 写「林清越」没加 `[[]]` → **不自动认作关系**，只提议「检测到提到『林清越』，加为关系？」',
    JSON.stringify(plain.map((p) => p.name + '→' + p.target)));
  ok(notes.filter((n) => n.kind === 'plain-mention' && n.name === '林清越').length === 0,
    'C7 ★★ 已经是 `[[沈砚舟]]` 的不再提示（不然用户会被自己的正确写法反复打扰）');
  ok(notes.every((n) => Object.prototype.hasOwnProperty.call(n, 'hint')),
    'C8 每条提示都带人话 hint（提示的作用是**教会语法**，不是报错）', String(notes.length));
}

// ==========================================================================
section('D. 反向钉（「只提议不擅自改文件」—— 本节比任何正向断言都重要）');
// ==========================================================================
{
  const GNC = codeOnly(G_REGION);
  ok(!/\bfs\.|writeFileSync|writeFile\(|readFileSync/.test(GNC),
    'D1 ★★ 语法纯函数区零 fs / 零 writeFile（从能力上就写不了文件）');

  const ALLNC = RNC + codeOnly(readSrc('preload.js')) + codeOnly(readSrc(path.join('novel', 'index.js')));
  ok(!/autoFix|autofix|auto_?fix|grammarApply|mdFix|autoRepair/i.test(ALLNC),
    'D2 ★★ 全仓没有「自动修正」通道（`autoFix` / `grammarApply` / `mdFix` 一类一个都没有）—— 不必靠自觉，接口不存在');

  const notes = (G.toleranceNotes ? G.toleranceNotes([{ name: '沈砚舟', form: 'none', body: '他认识林清越。' }], ['林清越']) : []) || [];
  ok(notes.length > 0 && notes.every((n) => !('content' in n) && !('text' in n) && !('patch' in n)),
    'D3 ★★ 提示项**不带** `content` / `text` / `patch` 字段（没有「改成什么」，自动改写这条路在数据形态上不存在）',
    JSON.stringify(Object.keys(notes[0] || {})));

  // ★ 三条「只提示」路径产物必须都是「可判定的状态」，不是「已改好的文本」
  const planMix = (G.cardHeadPlan ? G.cardHeadPlan('# 册\n\n## 甲\n') : null) || {};
  const plainNotes = (G.toleranceNotes ? G.toleranceNotes([{ name: '甲', form: 'none', body: '乙在这。' }], ['乙']) : []) || [];
  const ap = (G.wikiApply ? G.wikiApply('他说甲', 3, '乙') : null);
  ok(planMix.mixed === true && plainNotes.length >= 1 && ap === null,
    'D4 ★★ 三条「只提示」路径的产物分别是 {mixed:true} / notes[] / null —— 全是**状态**，没有一条吐出「改好的文件」',
    JSON.stringify({ mixed: planMix.mixed, notes: plainNotes.length, apply: ap }));
}

// ==========================================================================
section('G. 有牙自证（变异必须翻红；方向按实现语义推）');
// ==========================================================================
{
  const comp = (g, c) => new Function(g + '\n' + c + EXPORTS)();

  hasTeeth('C1 `#` 宽容被删（整册只有一级标题 → 认不出卡片）',
    (g) => {
      const f = new Function(g + '\nreturn { cardHeadPlan };')();
      return (f.cardHeadPlan('# 甲\n\n乙。\n') || {}).head === '# ';
    },
    G_REGION, repAll(G_REGION, "if (h2 === 0 && h1 > 0) return { head: '# ', mixed: false };", ''));

  hasTeeth('B5 提示项丢类型标签（`沈砚舟` 而不是 `沈砚舟（人物）`）',
    (g) => {
      const f = new Function(g + '\nreturn { wikiSuggest };')();
      const s = f.wikiSuggest([{ name: '沈砚舟', category: '人物' }], '沈') || [];
      return s[0] && s[0].label === '沈砚舟（人物）';
    },
    G_REGION, repAll(G_REGION, "label: x.e.name + (x.e.category ? '（' + x.e.category + '）' : ''),", 'label: x.e.name,'));

  hasTeeth('B9 无条件补 `]]`（光标后已有 → 变成 `]]]]`）',
    (g) => {
      const f = new Function(g + '\nreturn { wikiApply };')();
      const r = f.wikiApply('他说[[沈]]走了', 5, '沈砚舟') || {};
      return r.text === '他说[[沈砚舟]]走了';
    },
    G_REGION, repAll(G_REGION, 'const insert = w.endClosed ? nm : nm + \']]\';', 'const insert = nm + \']]\';'));

  // ★ 这条牙咬的是「判据宽度」，不是「补全逻辑」：只认 `]]` 时，光标停在两个 `]` 中间会返回一条
  //   `沈砚舟]` 的垃圾 query（弹窗闪一下）。变异方向按实现分支语义 —— 把宽度从 `]` 收回 `]]`。
  hasTeeth('B2 闭合判据只认 `]]`（光标停在两个 `]` 中间就弹窗 → 刚闭合完闪一下）',
    (g) => {
      const f = new Function(g + '\nreturn { wikiQueryAt };')();
      return !f.wikiQueryAt('他说[[沈砚舟]]走了', 8) && !f.wikiQueryAt('他说[[沈砚舟]]走了', 9);
    },
    G_REGION, repAll(G_REGION, "if (seg.indexOf(']') >= 0 || seg.indexOf('\\n') >= 0) return null;",
      "if (seg.indexOf(']]') >= 0 || seg.indexOf('\\n') >= 0) return null;"));

  // ★ 变异方向按分支语义推：本函数有两条分支 —— 「有卡头就换值」/「没卡头才加行」。
  //   把「换值」那条关掉，就会掉进加行分支 → 卡头里长出两个「类型：」（用户看到两行类型）。
  hasTeeth('A10 改类型退化成「多加一行」（卡头里长出两个「类型：」）',
    (g) => {
      const f = new Function(g + '\nreturn { grammarCardText, grammarSetType };')();
      const out = String(f.grammarSetType(f.grammarCardText('甲', '人物', ''), '势力'));
      return (out.match(/类型：/g) || []).length === 1 && out.indexOf('类型：势力') >= 0;
    },
    G_REGION, repAll(G_REGION, 'if (/类型\\s*：/.test(lines[q]))', 'if (false)'));

  hasTeeth('A6 加关系追加到卡尾（不在关系段里 → 那条边变 weak，用户白写）',
    (g) => {
      const f = comp(g, C_REGION);
      const card = f.grammarCardText('沈砚舟', '人物', '');
      const after = f.grammarAddRelation(card, '林清越', '师门同袍');
      const r = f.grammarSectionRange(after, '关系');
      const inRel = r ? r.lines.slice(r.from, r.to).join('\n') : '';
      return inRel.indexOf('[[林清越]]') >= 0;
    },
    G_REGION, repAll(G_REGION, 'const r = grammarSectionRange(cardText, GRAMMAR_SECTION_RELATION);', 'const r = null;'));
}

// ==========================================================================
console.log('\n----------------------------------------');
if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
console.log('TOTAL pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
