/* ============================================================================
 * _check_v3_writing.js —— v3.0.0 批 6c「T-20 写作台」专项门禁
 *                          （REQ-2210 章节侧栏 / REQ-2211 卡片速查 / REQ-2212 生成技能）
 *
 * 依据（基线 §5.5 / §5.6 / §5.7）：
 *   三层：① 章节侧栏（本章提到的人物 / 地点）② 卡片速查浮层（不打断正文）③ AI 注入
 *   · ① 和 ③ **都不关心卡片在哪个文件** —— 引用只写卡名（REQ-2203）
 *   · ① 的扫描面 = **当前文档正文**，不是全库卡片清单
 *     （卡片清单是关系图的输入；侧栏的输入是「这一章写了什么」）
 *   · 未建卡项与批 6b T-18 共用同一个契约字段 `placeholder: true`
 *     —— 正向钉「未建卡必须带」+ 反向钉「真卡绝不许带」，缺一条另一半就能悄悄退化
 *
 * ★ 本批唯一的取舍（写清楚，免得后人以为漏了）：
 *   ③ 「复用 ec76c1a 的上下文压缩与预算，不要重做 token 预算」——
 *   预算与折叠的**唯一实现**在 ai/compact.js（请求前统一折叠超长会话），写作台**不复制一份**。
 *   这里只算「这次要注入什么、几张、多少字」（R-09 的常驻数字），字数用仓里既有的 `charLen`，
 *   不新起计数器（反向钉 D9）。谁要改预算口径，改 charLen / ai/compact.js 一处。
 *
 * 覆盖：
 *   A 切片与常量（区标记 / 零 DOM / 零 IPC / 零 fs / 复用既有双链正则）
 *   B ① 章节侧栏（正文为源 / 只收人物地点 / placeholder 双向契约 / 顺序与计数 / 代码围栏）
 *   C ② 卡片速查（命中 / 未命中 / 截断）
 *   D ③ AI 注入（张数与字数是真的 / 未建卡标注 / 空态 / R-09 文案格式 / 不新起计数器）
 *   E 生成技能（名字净化 / frontmatter 精确 3 键 / 结构化进正文 / 路径 / 真 fs 不覆盖 / 越界拒绝 / 通道已挂）
 *   F 反向钉（零 fs / R-10 会话级不落盘 / 写作台不改正文 / 不新开扫库通道）
 *   G 有牙（5 处）
 *
 * 纪律：纯 Node 可跑，不起 Electron；执行面全部来自源码标记区（`new Function` + 真 fs 沙箱）。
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
const RNC = codeOnly(R);
function regionOf(B, E) {
  const i = R.indexOf(B), j = R.indexOf(E);
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
}
const CARD_REGION = regionOf('/* V3_CARD_BEGIN */', '/* V3_CARD_END */');
const REL_REGION = regionOf('/* V3_RELATIONS_BEGIN */', '/* V3_RELATIONS_END */');
const W_REGION = regionOf('/* V3_WRITING_BEGIN */', '/* V3_WRITING_END */');
const WUI_REGION = regionOf('/* V3_WRITING_UI_BEGIN */', '/* V3_WRITING_UI_END */');
// 关系图 UI 区：只为 F8 服务（「关系图那条调用不传 onCreated」需要读它，不能拿写作台区自证）
const RELUI_REGION = regionOf('/* V3_RELATIONS_UI_BEGIN */', '/* V3_RELATIONS_UI_END */');
// 既有字数计数器（SSOT）：本区**不复制**，直接取源码里那一行喂进沙箱
const CH_LINE = (/^const charLen = .*$/m.exec(R) || [''])[0];

const W_API = 'return { WRITING_SIDEBAR_TYPES, WRITING_SKILL_KEYS, WRITING_SKILL_DIR, WRITING_INJECT_HEAD,'
  + ' writingLinksOfDoc, writingChapterCards, writingPeekOf, writingInjectPlan, writingInjectNote,'
  + ' writingSkillName, writingSkillDoc, cardTypeDef };';

function buildSandbox(wSrc) {
  const src = [CARD_REGION, REL_REGION, wSrc, CH_LINE].join('\n');
  const api = new Function(src + '\n' + W_API)();
  api.__ok = true;
  return api;
}
let W = {};
try { W = buildSandbox(W_REGION); } catch (e) { W = { __ok: false, __err: String(e && e.message) }; }

// 红态护栏：某个函数缺了 → 当它是「返回 undefined 的空实现」，让每条断言各自红，而不是整段崩
function fnOf(name) {
  return (W && typeof W[name] === 'function') ? W[name] : () => undefined;
}

/* ---------------------------------------------------------------------------
 * fixture：一批卡（形态 = relationCardsOf 产出）+ 一章正文
 *   真卡 4 张：沈砚舟（人物）/ 林清越（人物）/ 青崖山（地点）/ 天枢阁（势力）
 *   正文提到 5 个名字：沈砚舟 ×2、青崖山、天枢阁、路人甲（未建卡）、代码块里的「假的」
 * 期望：items = 沈砚舟 / 青崖山 / 路人甲（天枢阁是势力，不进「人物地点」栏；「假的」是示例）
 * ------------------------------------------------------------------------- */
function cards() {
  return [
    { name: '沈砚舟', rel: '设定/人物/沈砚舟.md', type: 'character', line: 1, bodyLine: 6,
      oneLine: '剑修，冷静。', aliases: ['沈公'], tags: ['主角'],
      body: '剑修，话少，出手极快。\n\n他早年在青崖山练剑。' },
    { name: '林清越', rel: '设定/人物/林清越.md', type: 'character', line: 1, bodyLine: 4,
      oneLine: '药堂女修。', aliases: [], tags: [], body: '药堂出身，性子急。' },
    { name: '青崖山', rel: '设定/地点/青崖山.md', type: 'place', line: 1, bodyLine: 4,
      oneLine: '沈砚舟学剑之地。', aliases: [], tags: [], body: '终年云雾，山门在崖顶。' },
    { name: '天枢阁', rel: '设定/势力/天枢阁.md', type: 'faction', line: 1, bodyLine: 4,
      oneLine: '执掌天下剑修。', aliases: [], tags: [], body: '规矩森严。' },
  ];
}
function docText() {
  return [
    '# 第 3 章 试剑',              // 1
    '',                            // 2
    '[[沈砚舟]]站在崖边，风把他的袖子吹得笔直。',   // 3
    '他想起[[青崖山]]的雾。',      // 4
    '',                            // 5
    '```',                         // 6
    '写法示例：[[假的]] 这样引用',  // 7
    '```',                         // 8
    '',                            // 9
    '[[天枢阁]]的人来了，[[路人甲]]也在。',         // 10
    '[[沈砚舟]]没回头。',          // 11
    '',                            // 12
  ].join('\n');
}

// ==========================================================================
function aSection() {
  section('A. 切片与常量（区标记 / 零 DOM / 零 IPC / 零 fs / 复用既有双链正则）');
  ok(!!W_REGION, 'A1 renderer.js 有 `/* V3_WRITING_BEGIN */` … `END */` 标记区（纯函数区可沙箱单测）');
  ok(W.__ok === true, 'A2 V3_WRITING 区可求值（喂源码给 new Function 不抛）', W.__ok ? '' : String(W.__err || ''));
  ok(!!CH_LINE, 'A3 找到既有字数计数器 charLen（★ 写作台复用它，不自建第二套）');
  const w = codeOnly(W_REGION);
  ok(w.length > 0 && !/document\.|getElementById|querySelector/.test(w), 'A4 V3_WRITING 区零 DOM（执行面纯函数，沙箱不需要 stub 任何节点）');
  ok(w.length > 0 && !/window\.api|ipcRenderer/.test(w), 'A5 V3_WRITING 区零 IPC（读盘写盘全在调用方）');
  ok(w.length > 0 && !/require\s*\(/.test(w) && !/\bfs\./.test(w), 'A6 V3_WRITING 区零 fs');
  ok(w.length > 0 && w.indexOf('\\[\\[') < 0, 'A7 \u2605 反向钉：区里不自己再声明双链正则（复用 V3_RELATIONS 的 REL_LINK_RE，两个真源就会漂）');
  ok(JSON.stringify(W.WRITING_SIDEBAR_TYPES) === JSON.stringify(['character', 'place']),
    'A8 侧栏类型池恰为 character / place（人物 / 地点两族）', JSON.stringify(W.WRITING_SIDEBAR_TYPES));
}

// ==========================================================================
function bSection() {
  section('B. \u2460 章节侧栏（源 = 当前文档正文；未建卡与 T-18 共用 placeholder 契约）');
  const f = fnOf('writingChapterCards');
  const r = f(docText(), cards()) || {};
  const items = Array.isArray(r.items) ? r.items : [];
  const names = items.map((x) => String(x && x.name));
  ok(JSON.stringify(names) === JSON.stringify(['沈砚舟', '青崖山', '路人甲']),
    'B1 正文提到 5 个名字 → 侧栏 3 条（沈砚舟 / 青崖山 / 路人甲；天枢阁是势力、代码块里的是示例）',
    JSON.stringify(names));
  // ★ 前置 items.length === 3 不是重复断言：不加这条，空实现会让 B2/B3 假绿（没有条目当然「不含假的」）
  ok(items.length === 3 && !items.some((x) => x && x.name === '假的'),
    'B2 \u2605 代码围栏里的 `[[假的]]` 不算引用（示例不是设定）');
  ok(items.length === 3 && !items.some((x) => x && x.name === '天枢阁'),
    'B3 只收人物 / 地点：势力卡不进本章侧栏', '');

  // ★★ 反向钉：卡片清单不是侧栏的来源
  const many = [];
  for (let i = 0; i < 100; i++) {
    many.push({ name: '角色' + i, rel: '设定/人物/角色' + i + '.md', type: 'character', line: 1, bodyLine: 4, oneLine: '', aliases: [], tags: [], body: '背景' });
  }
  many.push(cards()[0]);
  const r2 = fnOf('writingChapterCards')('只有[[沈砚舟]]一个人。', many) || {};
  const n2 = Array.isArray(r2.items) ? r2.items : [];
  ok(n2.length === 1 && n2[0].name === '沈砚舟',
    'B4 \u2605\u2605 反向钉：全库 101 张人物卡、正文只提 1 张 → 只出 1 条（来源是正文，不是卡片清单）',
    'got=' + n2.length);

  const byName = {};
  for (const it of items) byName[it.name] = it;
  ok(byName['沈砚舟'] && byName['沈砚舟'].placeholder === false && byName['沈砚舟'].typeKey === 'character',
    'B5 真卡项 placeholder === false，且带上 typeKey（人物）');
  ok(byName['青崖山'] && byName['青崖山'].typeKey === 'place' && byName['青崖山'].typeLabel === '地点',
    'B6 地点卡归 place / 「地点」（类型标签走既有 cardTypeDef，不另建映射表）');
  ok(byName['路人甲'] && byName['路人甲'].placeholder === true && byName['路人甲'].typeKey === '',
    'B7 \u2605 未建卡项 placeholder === true 且不带类型（还不知道是人物还是地点，不许瞎猜）');
  ok(byName['沈砚舟'] && byName['沈砚舟'].mentions === 2, 'B8 重复引用只出一条、mentions 记次数',
    'mentions=' + (byName['沈砚舟'] && byName['沈砚舟'].mentions));
  ok(byName['沈砚舟'] && byName['沈砚舟'].line === 3 && byName['青崖山'] && byName['青崖山'].line === 4,
    'B9 每条带正文行号（点侧栏能跳回那一行）',
    'l1=' + (byName['沈砚舟'] && byName['沈砚舟'].line) + ' l2=' + (byName['青崖山'] && byName['青崖山'].line));
  const ph = Array.isArray(r.placeholders) ? r.placeholders : [];
  ok(ph.length === 1 && ph[0] && ph[0].name === '路人甲',
    'B10 placeholders 单独汇总（UI 一眼看出「哪些是要建的卡」）', JSON.stringify(ph.map((x) => x && x.name)));

  const r3 = fnOf('writingChapterCards')(null, null) || {};
  ok(Array.isArray(r3.items) && r3.items.length === 0, 'B11 空正文 / 空卡片清单 → 空数组，不抛');
  const r4 = fnOf('writingChapterCards')('[[A.md]] 与 [[A]] 指同一张卡。', []) || {};
  const n4 = (r4.items || []).map((x) => x && x.name);
  ok(n4.length === 1 && n4[0] === 'A', 'B12 `[[名.md]]` 与 `[[名]]` 归一（复用既有 relTargetOf，不另写规则）', JSON.stringify(n4));
}

// ==========================================================================
function cSection() {
  section('C. \u2461 卡片速查（浮层数据；不命中给可点的「去建卡」态）');
  const f = fnOf('writingPeekOf');
  const hit = f('沈砚舟', cards(), 2) || {};
  ok(hit.found === true && hit.placeholder === false && hit.typeLabel === '人物',
    'C1 命中真卡：found / typeLabel 都在', JSON.stringify({ found: hit.found, t: hit.typeLabel }));
  ok(Array.isArray(hit.lines) && hit.lines.length === 2 && hit.clipped === true,
    'C2 正文按行截断（浮层不打断正文，默认只看前几行；clipped 标记还有更多）', 'lines=' + ((hit.lines || []).length));
  ok(hit.oneLine === '剑修，冷静。', 'C3 一句话摘要带上（速查先看一句，再看正文）');
  const miss = f('路人甲', cards(), 5) || {};
  ok(miss.found === false && miss.placeholder === true && Array.isArray(miss.lines) && miss.lines.length === 0,
    'C4 未建卡：found === false 且 placeholder === true（UI 据此出「点一下就建卡」）');
  const bad = f(null, null, null) || {};
  ok(bad.found === false && bad.name === '', 'C5 空参不抛（侧栏渲染期任何时刻都可能被调用）');
}

// ==========================================================================
function dSection() {
  section('D. \u2462 AI 注入（张数 / 字数是真的；R-09 常驻文案；不新起计数器）');
  const f = fnOf('writingInjectPlan');
  const r0 = fnOf('writingChapterCards')(docText(), cards()) || {};
  const plan = f(r0.items || [], cards()) || {};
  ok(plan.count === 2, 'D1 count = 注入的**真卡**张数（2；未建卡不算「注入了一张卡」）', 'count=' + plan.count);
  const real = String(plan.text || '');
  ok(real.indexOf('=== 本章设定 ===') === 0, 'D2 注入块有固定抬头（AI 分得清哪段是设定、哪段是正文）', real.slice(0, 24));
  ok(real.indexOf('剑修，话少，出手极快。') >= 0 && real.indexOf('终年云雾，山门在崖顶。') >= 0,
    'D3 真卡正文进了注入块（沈砚舟 + 青崖山）');
  ok(real.indexOf('路人甲') >= 0 && real.indexOf('未建卡') >= 0,
    'D4 未建卡在注入块里标「未建卡」（AI 知道这个人是空的，不会替他编设定）');
  ok(plan.chars === Array.from(real).length && plan.chars > 0,
    'D5 \u2605 字数是**算出来的**，不是估的：chars === Array.from(text).length', 'chars=' + plan.chars);
  const empty = f([], cards()) || {};
  ok(empty.count === 0 && empty.chars === 0 && empty.text === '',
    'D6 空章节 → 0 张 0 字空串（AI 请求里不出现空抬头）');

  // R-09：常驻数字的文案格式（硬要求，不是「发完提示一下」）
  const note = fnOf('writingInjectNote');
  ok(note({ count: 7, chars: 3200 }, true) === '本章将注入 7 张卡片（约 3200 字）',
    'D7 \u2605 R-09 开启态文案逐字钉住：本章将注入 7 张卡片（约 3200 字）', String(note({ count: 7, chars: 3200 }, true)));
  const offTxt = String(note({ count: 7, chars: 3200 }, false));
  ok(offTxt.indexOf('7') >= 0 && offTxt.indexOf('3200') >= 0 && offTxt !== '本章将注入 7 张卡片（约 3200 字）',
    'D8 关闭态也常驻数字（关掉不等于看不见「本章本来能注入什么」）', offTxt);

  const w = codeOnly(W_REGION);
  ok(w.length > 0 && !/Array\.from\([^)]*\)\.length/.test(w),
    'D9 \u2605 反向钉：区里没有第二套字数计数器（字数口径只有 charLen 一份）');
  ok(!!CH_LINE && /charLen/.test(W_REGION), 'D10 字数走既有 charLen（复用而不是重写）');
}

// ==========================================================================
function eStaticSection() {
  section('E. 生成技能（frontmatter 精确 3 键 / 结构化内容进正文 / 同名不覆盖）');
  const sdoc = fnOf('writingSkillDoc');
  const d = sdoc(cards()[0]) || {};
  const text = String(d.text || '');
  const lines = text.split('\n');
  ok(lines[0] === '---' && lines[4] === '---', 'E1 SKILL.md 首块是 frontmatter 围栏（ai/agents.js 的解析入口）', JSON.stringify(lines.slice(0, 5)));
  const fmKeys = lines.slice(1, 4).map((l) => String(l).split(':')[0].trim());
  ok(JSON.stringify(fmKeys) === JSON.stringify(['name', 'description', 'displayName']),
    'E2 \u2605\u2605 frontmatter 精确 3 键（name / description / displayName，一个都不多）', JSON.stringify(fmKeys));
  ok(lines[4] === '---' && !lines.slice(1, 4).some((l) => /^(type|aliases|tags|skills|maxTurns)\s*:/.test(l)),
    'E3 \u2605 反向钉：结构化字段（类型 / 别名 / 标签）不进 frontmatter —— 多写不报错，但会让人以为写进去就生效');
  ok(text.indexOf('- 类型：人物') >= 0, 'E4 结构化内容渲染进**正文**（人读得到，WorkBuddy 也读得到）', '');
  ok(text.indexOf('剑修，话少，出手极快。') >= 0, 'E5 卡正文原样带进 SKILL.md（不截断、不改写）');
  ok(d.name === '沈砚舟' && d.rel === 'glean-ai/skills/沈砚舟/SKILL.md',
    'E6 落点 = glean-ai/skills/<名>/SKILL.md（ai/agents.js 既有扫描能发现）', String(d.rel));
  ok(/^[^:\n]+$/.test(String(lines[2] || '').slice('description: '.length)),
    'E7 description 单行（frontmatter 是逐行解析的，换行会截断）', String(lines[2]));
  const weird = sdoc({ name: 'a/b:c*d', type: 'character', body: 'x' }) || {};
  ok(typeof weird.name === 'string' && !/[\\/:*?"<>|]/.test(weird.name) && weird.name.length > 0,
    'E8 卡名净化成安全目录名（不净化 = 写到别的目录去）', String(weird.name));

  // ★ E9 走查实测出来的真缺陷：卡头没写 oneLine 时描述退化成「人物：张三」——
  //   description 是 AI 选技能的唯一依据，退化成类型名等于没写。有正文就该取正文首行。
  const descOf = (x) => String(String((sdoc(x) || {}).text || '').split('\n')[2] || '');
  const noOne = descOf({ name: '沈砚舟', type: 'character', body: '## 外貌\n瘦高，左眉有道旧疤。\n' });
  const withOne = descOf({ name: '沈砚舟', type: 'character', oneLine: '剑修，话少。', body: '## 外貌\n瘦高。\n' });
  ok(noOne.indexOf('瘦高') >= 0 && noOne.indexOf('#') < 0,
    'E9 \u2605\u2605 卡头没写 oneLine → description 取正文首行（剥掉 ## 标题符），不退化成「类型：卡名」', noOne);
  ok(withOne.indexOf('剑修') >= 0 && withOne.indexOf('瘦高') < 0,
    'E9b 卡头写了 oneLine → 以卡头为准（正文首行不抢）', withOne);
}

// ==========================================================================
let TMP = '';
async function eAsyncSection() {
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-writing-'));
  const lib = path.join(TMP, 'lib');
  fs.mkdirSync(lib, { recursive: true });

  // ① 通道是否真挂上（挂模块内 register → main.js 的 handle 计数不变）
  const AG = require(path.join(ROOT, 'ai', 'agents.js'));
  const handlers = {};
  const agentsObj = AG.createAgents({
    activeLib: () => ({ id: 'lib-w', name: '创作库', path: lib }),
    safeJoin: (root, rel) => path.join(root, rel || ''),
    shell: { openPath: async () => '' },
    diag: () => { },
  });
  agentsObj.register({ handle: (c, f) => { handlers[c] = f; } });
  ok(typeof handlers['ai:agents:skillWrite'] === 'function',
    'E9 新通道 `ai:agents:skillWrite` 挂在 ai/agents.js 的 register 内（main.js 的 ipcMain.handle 计数保持 33）');

  const AGNC = codeOnly(readSrc(path.join('ai', 'agents.js')));
  ok(!/require\(\s*['"]electron['"]\s*\)/.test(AGNC), 'E10 技能写模块零 require(\'electron\')（ctx 注入，无头可测）');

  const call = (n, t) => (typeof handlers['ai:agents:skillWrite'] === 'function'
    ? handlers['ai:agents:skillWrite'](null, n, t)
    : Promise.resolve({ ok: false, code: 'NO_CHANNEL', error: '通道未注册' }));

  const d = (W.__ok && typeof W.writingSkillDoc === 'function')
    ? W.writingSkillDoc(cards()[0])
    : { name: '沈砚舟', text: '' };
  const r1 = await call(d.name, d.text);
  const abs = path.join(lib, 'glean-ai', 'skills', '沈砚舟', 'SKILL.md');
  const body1 = (() => { try { return fs.readFileSync(abs, 'utf8'); } catch (_) { return ''; } })();
  ok(r1 && r1.ok === true && body1 === String(d.text || ''),
    'E11 真 fs：第一次写入落盘，内容与渲染层算出来的逐字节一致', String((r1 && (r1.rel || r1.error)) || ''));

  // ★ 同名不覆盖（R-05 同口径）—— 先改一次盘上内容，再写第二次，改过的那份不许被抹
  const marker = body1 + '\n<!-- 用户自己加的 -->\n';
  try { fs.writeFileSync(abs, marker, 'utf8'); } catch (_) { }
  const r2 = await call(d.name, '覆盖掉它');
  const body2 = (() => { try { return fs.readFileSync(abs, 'utf8'); } catch (_) { return ''; } })();
  ok(r2 && r2.ok === false && r2.exists === true && body2 === marker,
    'E12 \u2605\u2605 同名技能已存在 → 不覆盖（返回 exists:true，用户手改过的那份一个字不动）',
    JSON.stringify({ ok: r2 && r2.ok, exists: r2 && r2.exists }));

  const r3 = await call('../逃出去', 'x');
  const escaped = (() => { try { return fs.existsSync(path.join(lib, 'glean-ai', '逃出去', 'SKILL.md')); } catch (_) { return false; } })();
  ok(typeof handlers['ai:agents:skillWrite'] === 'function' && r3 && r3.ok === false && !escaped,
    'E13 名字带 `../` → 拒绝（技能名来自卡名，卡名是人手打的）', String((r3 && r3.error) || ''));
}

// ==========================================================================
function fSection() {
  section('F. 反向钉（零 fs / R-10 会话级 / 不改正文 / 不新开扫库通道）');
  const ui = codeOnly(WUI_REGION);
  ok(!!WUI_REGION, 'F1 renderer.js 有 `/* V3_WRITING_UI_BEGIN */` … `END */` 标记区');
  ok(ui.length > 0 && !/require\s*\(/.test(ui), 'F2 写作台 UI 区零 require（渲染层零 fs，一切 IO 走 window.api）');
  const noDecl = RNC.replace(/let writingInjectAuthorized[^\n]*/, '');
  ok(ui.length > 0 && !/persist\s*\(\s*\{\s*writingInject/.test(ui) && !/writingInjectAuthorized\s*:\s*true/.test(noDecl),
    'F3 \u2605 R-10 授权是**会话级**：不写 settings（重启要重新确认，不是「点过一次就永远同意」）');
  ok(ui.length > 0 && !/aiWriteEditor|cm\.setValue|window\.api\.writeFile|fileWrite/.test(ui),
    'F4 \u2605 写作台不改正文（侧栏 / 速查 / 注入全是只读呈现；改正文只能走既有链路）');
  ok(ui.length > 0 && /novelRelScan/.test(ui) && !/novelCards\s*\(/.test(ui),
    'F5 复用既有扫库通道 novel:relScan（不新开第二个扫库通道，也不改用 novel:cards）');
  // ★ 这条是**实测踩到的**：renderer.js 里的 `mk(tag,cls,text)` 是每个渲染函数各自声明的
  //   局部 const（renderCardwall / renderRelations 里各有一份），模块作用域**没有 mk**。
  //   照抄 .rel-* 的写法直接调 mk() → 运行期 ReferenceError，而所有静态门禁都绿。
  ok(ui.length > 0 && !/(^|[^A-Za-z0-9_$.])mk\(/.test(ui),
    'F6 \u2605 写作台 UI 区不调裸 `mk(`（它是各渲染函数的局部 const；模块作用域要用自己的助手）');

  // ★★ 建卡收尾（team-lead 批 6c 裁决 ①）：写作台建完卡必须**回到原章节**，不能被扔到新卡上。
  //   实现方式 = 同一个 openNewCardPanel / createCardFromPanel，只用第 2 参 onCreated 区分收尾。
  //   静态钉三条，缺一条就退化成「写作台又跳走」或「关系图也跟着跳回」：
  ok(ui.indexOf('openNewCardPanel(it.name, async () => {') >= 0,
    'F7 \u2605\u2605\u2605 写作台建卡传了 onCreated（不传 = 建完跳到新卡，边写边补设定会断流）');
  const relUi = codeOnly(RELUI_REGION);
  ok(relUi.indexOf('openNewCardPanel(it.name)') >= 0 && relUi.indexOf('openNewCardPanel(it.name,') < 0,
    'F8 \u2605 关系图那条调用**不传** onCreated（口径统一但收尾有别：图里建完就该停在卡上）');
  const all = codeOnly(readSrc('renderer.js'));
  ok(/async function createCardFromPanel\(typeKey, name, onCreated\)/.test(all)
    && /if \(typeof onCreated === 'function'\)/.test(all),
    'F9 建卡动作只有一份：createCardFromPanel 收第 3 参 onCreated，收尾二选一（回调 / 跳新卡）');
}

// ==========================================================================
function agWriteRegion() {
  const src = readSrc(path.join('ai', 'agents.js'));
  // ★ 标记是**行注释**（不是块注释）：ai/agents.js 的 README_BODY 里有 `agents/*.md` 这样的字面量，
  //   仓里的 stripJs / codeOnly 是朴素正则，插块注释会把中间整段吃掉（本批实测踩到）。
  const i = src.indexOf('// AI_SKILL_WRITE_BEGIN');
  const j = src.indexOf('// AI_SKILL_WRITE_END');
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}

function gSection() {
  section('G. 有牙（变异方向按实现语义推）');
  hasTeeth('G1 侧栏从「正文链接」改从「卡片清单」出发（侧栏变全库卡片目录，跟这一章没关系了）',
    (s) => {
      const f = buildSandbox(s);
      const many = [];
      for (let i = 0; i < 100; i++) many.push({ name: '角色' + i, type: 'character', body: 'x' });
      many.push({ name: '沈砚舟', type: 'character', body: 'x' });
      const r = f.writingChapterCards('只有[[沈砚舟]]一个人。', many) || {};
      return Array.isArray(r.items) && r.items.length === 1;
    },
    W_REGION, repAll(W_REGION, 'for (const l of writingLinksOfDoc(docText)) {',
      'for (const l of Object.keys(byName).map((n) => ({ target: n, line: 1 }))) {'));

  hasTeeth('G2 未建卡项丢了 placeholder 契约字段（UI 再也分不出「真卡」和「提到过」）',
    (s) => {
      const f = buildSandbox(s);
      const r = f.writingChapterCards(docText(), cards()) || {};
      const it = (r.items || []).find((x) => x && x.name === '路人甲');
      return !!(it && it.placeholder === true);
    },
    W_REGION, repAll(W_REGION, 'placeholder: true, line: l.line, mentions: 1', 'placeholder: false, line: l.line, mentions: 1'));

  hasTeeth('G3 侧栏类型池把「势力」也收进来（本章侧栏变成全类型清单）',
    (s) => {
      const f = buildSandbox(s);
      const r = f.writingChapterCards(docText(), cards()) || {};
      return !(r.items || []).some((x) => x && x.name === '天枢阁');
    },
    W_REGION, repAll(W_REGION, "const WRITING_SIDEBAR_TYPES = ['character', 'place'];",
      "const WRITING_SIDEBAR_TYPES = ['character', 'place', 'faction'];"));

  hasTeeth('G4 frontmatter 多塞一个 type 字段（写进去不等于生效，用户以为改了人设）',
    (s) => {
      const f = buildSandbox(s);
      const d = f.writingSkillDoc(cards()[0]) || {};
      const ls = String(d.text || '').split('\n');
      return ls[0] === '---' && ls[4] === '---';
    },
    W_REGION, repAll(W_REGION, "    'description: ' + oneLine,", "    'description: ' + oneLine,\n    'type: ' + td.label,"));

  hasTeeth('G5 同名不覆盖判断被砍掉（用户手改过的 SKILL.md 被一次生成覆盖，静默丢内容）',
    (s) => {
      const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-tooth-'));
      try {
        const fn = new Function('fs', 'path', s + '\nreturn { writeSkill };')(fs, path);
        const a = fn.writeSkill(tmp, '沈砚舟', 'first');
        const b = fn.writeSkill(tmp, '沈砚舟', 'second');
        return !!(a && a.ok === true) && !!(b && b.ok === false && b.exists === true);
      } finally { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch (_) { } }
    },
    agWriteRegion(), repAll(agWriteRegion(), 'if (fs.existsSync(abs))', 'if (false)'));
}

// ==========================================================================
function finish() {
  try { if (TMP) fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
(async () => {
  aSection();
  bSection();
  cSection();
  dSection();
  eStaticSection();
  await eAsyncSection();
  fSection();
  gSection();
  finish();
})().catch((e) => {
  fail++;
  fails.push('运行期异常：' + ((e && e.message) || String(e)));
  finish();
});
