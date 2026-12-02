// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_getcard.js —— v3.0 批 9c「工具侧设定卡查询（getCard）」专项门禁
 *
 * 为什么有这个文件（上一批 9b-2 的功能缺陷的机器证据）：
 *   9b-2 的工具侧 `sbToolCompile` / `sbGeneratePlan` 的 ctx **没给 getCard**，于是
 *   `sbConsistency` 走「未接入设定卡查询」分支，一致性句降级成 `Keep 玉玄枢 consistent across shots.`。
 *   而基线 §5.8.1 第 2 条原文：「**一致性的真源 = 设定卡** …… 拾穗是整条链里唯一有结构化设定库的环节，
 *   拆出去就没这个优势」；D-83 结论「设定卡自动拼，不留手写口」。
 *   → 「降级成仅角色名」不是合理降级，是**把别人没有的那件东西弄丢了**。本门禁钉住它不再发生。
 *
 * 覆盖：
 *   A 工具侧 getCard 真读库：册内卡（L1）/ 独立卡（L2 frontmatter）/ 不存在 → null / 空名 → null /
 *     别名不当卡名（引用只写卡名，§5.1）
 *   B 正向：一致性句真含卡里的「类型 + 一句话」；warnings 里零「已降级」
 *   C 两副本同判（新前提）：工具侧**真读盘**取卡 vs 渲染层沙箱从**同一段原文**切卡，5 个适配器逐字节对表
 *   D 反向：卡不存在 → 零人物特征词 + 明说「找不到设定卡 X」；不注入 getCard → 另一句（三条降级路径不混）
 *   E 反向：工具侧**零第二份卡头解析**（锚 `parseCardHeader(` 在 tools 里 0 次）；唯一真源仍在 renderer
 *   F 端到端：`callTool('storyboard_generate')` 真跑（含卡库）→ prompt 与 content 文本都带卡字段 + 通道计数不变
 *   G 有牙自证（8 颗，变异锚本文件内互不共用；变异一律**全局替换**且锚为本处独有整串）
 *   H 自述计数自洽（TEETH_COUNT / 段标题 / 实际调用数三者互咬）
 *
 * 纪律：纯 Node 可跑；工具用真 require 打真行为；需要变异的牙把源码写到临时目录再 require
 *       （连 renderer.js 一起拷到同级，保证工具侧 ../renderer.js 解析得到）；不联网、不启 Electron。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 8 —— 本文件 G 段 hasTeeth 调用数（H 段自校验；改牙必改这里，机器会咬）。 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8'); } catch (_) { return ''; } };
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const grepCount = (src, needle) => String(src || '').split('\n').filter((l) => l.indexOf(needle) >= 0).length;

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

const TMP = path.join(os.tmpdir(), 'v3-getcard-' + process.pid);
function freshDir(name) {
  const d = path.join(TMP, name);
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const R = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');
const GT_SRC = readSrc('tools/glean-tools.js');
const GT = require(path.join(__dirname, '..', 'tools/glean-tools.js'));

const CARD_B = '/* V3_CARD_BEGIN */', CARD_E = '/* V3_CARD_END */';
const SB_B = '/* V3_STORYBOARD_BEGIN */', SB_E = '/* V3_STORYBOARD_END */';
function region(src, B, E) {
  const s = String(src || '');
  const i = s.indexOf(B), j = s.indexOf(E);
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}
const SANDBOX_EXPORTS = '\nreturn { storyboardFromCard, compilePrompt, splitCards, listAdapters, SB_SPEC_NOTE };';
function sbSandbox(src) {
  const card = region(src, CARD_B, CARD_E);
  const sb = region(src, SB_B, SB_E);
  if (!card || !sb) return null;
  return new Function(card + '\n' + sb + SANDBOX_EXPORTS)();
}

/* ---------------------------- 夹具 ---------------------------- */
const CHAR_ONE = '白衣银发，眉心一点朱砂';
const CHAR_NAME = '玉玄枢';
// 册内卡（L1：`## 卡名` + 紧贴标题的 `>` 引用块卡头）
const CHAR_QUOTE_CARD = [
  '## ' + CHAR_NAME,
  '> 类型：人物 ｜ 别名：小玉 ｜ 标签：主角 ｜ 一句话：' + CHAR_ONE,
  '',
  '### 外貌',
  '身量清瘦，常年一身素白广袖。',
  '',
].join('\n');
const CHAR_BOOK_REL = '设定/人物册.md';
// 独立卡（L2：frontmatter 卡头）
const CHAR_FM_ONE = '青衫书生，指节泛白，随身一柄折扇';
const CHAR_FM_CARD = [
  '---',
  'name: 沈砚',
  'type: character',
  'summary: ' + CHAR_FM_ONE,
  '---',
  '',
  '### 外貌',
  '瘦，袖口总沾着墨。',
  '',
].join('\n');
const CHAR_FM_REL = '设定/人物/沈砚.md';

const CARD_NAME = 'S01-山巅月下';
const SLOT_SHOT = '大仰拍远景 · 背影，缓慢推进';
const CARD_SB = [
  '## ' + CARD_NAME,
  '> 类型：分镜 ｜ 场景域：仙侠 ｜ 角色：[[' + CHAR_NAME + ']] ｜ 平台：H3',
  '',
  '### 镜头', SLOT_SHOT,
  '',
  '### 动态', '长发狂舞，衣袂飘动',
  '',
  '### 声音', '山风呼啸，空灵吟唱渐起',
  '',
  '### 结尾', '月光下全景定格',
  '',
].join('\n');
const SB_BOOK_REL = '设定/分镜册.md';
const CHAR_LINE = 'Keep ' + CHAR_NAME + '（人物｜' + CHAR_ONE + '）的外貌、服饰与气质 consistent across shots.';
const PLAIN_LINE = 'Keep ' + CHAR_NAME + ' consistent across shots.';

/** 建库：withChar=true 时写入人物卡（册内卡 + 独立卡各一份） */
function makeLib(tag, withChar) {
  const lib = freshDir(tag);
  fs.mkdirSync(path.join(lib, '设定'), { recursive: true });
  fs.writeFileSync(path.join(lib, SB_BOOK_REL), '# 分镜册\n\n' + CARD_SB, 'utf8');
  if (withChar) {
    fs.writeFileSync(path.join(lib, CHAR_BOOK_REL), '# 人物册\n\n' + CHAR_QUOTE_CARD, 'utf8');
    fs.mkdirSync(path.join(lib, '设定', '人物'), { recursive: true });
    fs.writeFileSync(path.join(lib, CHAR_FM_REL), CHAR_FM_CARD, 'utf8');
  }
  return lib;
}
const LIB_HAS = makeLib('lib-has-card', true);
const LIB_NO = makeLib('lib-no-card', false);
function toolsOf(lib, mod) {
  const M = mod || GT;
  return M.createGleanTools({ activeLib: () => ({ id: 't', name: 'lib', path: lib }), settings: null, diag: () => { } });
}
const TOOLS_HAS = toolsOf(LIB_HAS);

// 渲染层侧取卡：**同一段原文**在内存切卡（来源不同，输入逐字相同）
function renderGetCard(name, src) {
  const api = sbSandbox(src || R);
  const want = String(name == null ? '' : name).trim();
  if (!api || !want) return null;
  let list = [];
  try { list = (api.splitCards(CHAR_QUOTE_CARD, CHAR_BOOK_REL) || {}).cards || []; } catch (_) { list = []; }
  for (const c of list) if (String((c && c.name) || '').trim() === want) return { fields: c.fields, form: c.form };
  return null;
}

// 变异模块加载器（renderer.js 拷到 MODS/，工具侧 ../renderer.js 才解析得到）
const MODS = path.join(TMP, 'mods');
fs.mkdirSync(path.join(MODS, 'tools'), { recursive: true });
fs.writeFileSync(path.join(MODS, 'renderer.js'), R, 'utf8');
// v3.38.0：glean-tools 新增依赖 ../reading/index —— 重组目录同步拷贝（否则变异加载必断）
fs.mkdirSync(path.join(MODS, 'reading'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'reading', 'index.js'), path.join(MODS, 'reading', 'index.js'));
// v3.42.0：glean-tools 新增依赖 ../marks/index 与 ../search/index（MCP 划线库复用真源）
fs.mkdirSync(path.join(MODS, 'marks'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'marks', 'index.js'), path.join(MODS, 'marks', 'index.js'));
fs.mkdirSync(path.join(MODS, 'search'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'search', 'index.js'), path.join(MODS, 'search', 'index.js'));
// v3.59.0：glean-tools 新增依赖 ../links/index（反链出口复用真源）—— 重组目录同步拷贝
fs.mkdirSync(path.join(MODS, 'links'), { recursive: true });
fs.copyFileSync(path.join(ROOT, 'links', 'index.js'), path.join(MODS, 'links', 'index.js'));
let gtSeq = 0;
function loadGt(src) {
  const f = path.join(MODS, 'tools', 'gt_' + (++gtSeq) + '.js');
  fs.writeFileSync(f, src, 'utf8');
  delete require.cache[require.resolve(f)];
  return require(f);
}

const API = GT.sbToolApi();          // 工具侧真源（读 renderer.js 标记区求值）
const API_RENDER = sbSandbox(R);     // 渲染层同源沙箱

(async () => {
  console.log('===== v3.0 批 9c 门禁：工具侧设定卡查询 getCard（一致性真源 = 设定卡）=====');

  /* ==========================================================================
   * A. 工具侧 getCard 真读库
   * ========================================================================== */
  section('A. 工具侧 getCard 真读库：册内卡（L1）/ 独立卡（L2）/ 不存在 / 空名 / 别名不当卡名');
  const c1 = TOOLS_HAS.getCard(CHAR_NAME);
  ok(!!c1 && !!c1.fields && c1.fields.typeLabel === '人物' && c1.fields.oneLine === CHAR_ONE
    && c1.form === 'quote',
    'A1 \u2605\u2605\u2605 册内卡（`## 玉玄枢` + `>` 卡头）：类型 / 一句话真读到（form=quote）',
    c1 ? JSON.stringify({ type: c1.fields.typeLabel, oneLine: c1.fields.oneLine, form: c1.form }) : '(null)');
  const c2 = TOOLS_HAS.getCard('沈砚');
  ok(!!c2 && !!c2.fields && c2.fields.typeLabel === '人物' && c2.fields.oneLine === CHAR_FM_ONE
    && c2.form === 'frontmatter',
    'A2 \u2605\u2605\u2605 独立卡（L2 frontmatter：type/summary）：同一份解析器同样吃得下（form=frontmatter）',
    c2 ? JSON.stringify({ type: c2.fields.typeLabel, oneLine: c2.fields.oneLine, form: c2.form }) : '(null)');
  ok(TOOLS_HAS.getCard('无此人物') === null,
    'A3 \u2605\u2605\u2605 库里没有这张卡 → null（**绝不拿库内随便一张卡凑数**）',
    JSON.stringify(TOOLS_HAS.getCard('无此人物')));
  ok(TOOLS_HAS.getCard('') === null && TOOLS_HAS.getCard('   ') === null && TOOLS_HAS.getCard(null) === null,
    'A4 \u2605\u2605 空名 / 纯空白 / null → null（不拿第一篇文档顶账）');
  ok(TOOLS_HAS.getCard('小玉') === null,
    'A5 \u2605\u2605\u2605 别名「小玉」不当卡名（基线 §5.1「引用只写卡名」—— 别名命中等于让链路指错卡）');

  /* ==========================================================================
   * B. 正向：一致性句真含卡里的「类型 + 一句话」
   * ========================================================================== */
  section('B. 正向：一致性句从「仅角色名」变回「真读卡字段」');
  const planHas = GT.sbGeneratePlan(API, {
    cardText: CARD_SB, adapterKey: 'h3', styleRaw: '', entryName: CARD_NAME, getCard: TOOLS_HAS.getCard,
  });
  ok(planHas.ok === true && String(planHas.prompt).indexOf(CHAR_LINE) >= 0,
    'B1 \u2605\u2605\u2605 卡存在时一致性句含「（人物｜' + CHAR_ONE + '）」整行（逐字节）',
    (String(planHas.prompt).split('\n').filter((l) => /^Keep /.test(l))[0] || '(无)'));
  ok(!(planHas.warnings || []).some((w) => /已降级/.test(String(w))),
    'B2 \u2605\u2605\u2605 卡找到了就**不再**报「已降级」（不许嘴上说降级、正文又带卡字段）',
    JSON.stringify(planHas.warnings || []));
  const toolHas = GT.sbToolCompile(CARD_SB, 'h3', '', TOOLS_HAS.getCard);
  ok(String(toolHas.text).indexOf(CHAR_LINE) >= 0,
    'B3 \u2605\u2605 工具侧另一个入口（sbToolCompile）同样真读卡（两条入口不许一个读卡一个不读）');

  /* ==========================================================================
   * C. 两副本同判（新前提）：真读盘取卡 vs 沙箱切卡，逐字节
   * ========================================================================== */
  section('C. ★ 两副本同判（新前提）：工具侧真读盘取卡 vs 渲染层沙箱同源切卡，5 个适配器逐字节对表');
  const rows = [];
  for (const a of API_RENDER.listAdapters()) {
    const toolSide = GT.sbToolCompile(CARD_SB, a.key, '', TOOLS_HAS.getCard);
    const bp = API_RENDER.storyboardFromCard(CARD_SB);
    const renderSide = API_RENDER.compilePrompt(a.key, bp, { stylePack: '', getCard: (n) => renderGetCard(n) });
    rows.push({ key: a.key, same: String(toolSide.text) === String(renderSide.text), len: String(renderSide.text).length });
  }
  console.log('  ── 实测对表（同一张 S01 卡 + 同一张玉玄枢设定卡；卡来源：盘 vs 内存）──');
  for (const r of rows) console.log('     [' + r.key + '] 逐字节相同=' + r.same + '  长度=' + r.len);
  ok(rows.length === 5 && rows.every((r) => r.same && r.len > 0),
    'C1 \u2605\u2605\u2605 5 个适配器两侧**逐字节相同**（新前提下同判仍成立：同输入同输出）',
    rows.filter((r) => !r.same).map((r) => r.key).join(',') || 'all same');
  ok(rows.every((r) => r.len > PLAIN_LINE.length + 10),
    'C2 \u2605\u2605\u2605 每条都比「仅角色名」版本明显更长（长度是「卡字段真进来了」的旁证，不是靠一条断言自说）',
    rows.map((r) => r.key + '=' + r.len).join(' '));

  /* ==========================================================================
   * D. 反向：卡不存在 / 没注入 getCard —— 三条降级路径各说各话
   * ========================================================================== */
  section('D. 反向：卡不存在 → 零人物特征词 + 明说找不到；不注入 getCard → 另一句（三路不混）');
  const planNo = GT.sbGeneratePlan(API, {
    cardText: CARD_SB, adapterKey: 'h3', styleRaw: '', getCard: toolsOf(LIB_NO).getCard,
  });
  const planNoText = String(planNo.prompt);
  ok(planNoText.indexOf(CHAR_ONE) < 0 && planNoText.indexOf('人物｜') < 0 && planNoText.indexOf(PLAIN_LINE) >= 0,
    'D1 \u2605\u2605\u2605 找不到卡时正文**零人物特征词**（不「顺手补一份卡摘要」）+ 仍是仅角色名的降级句',
    (planNoText.split('\n').filter((l) => /^Keep /.test(l))[0] || '(无)'));
  ok((planNo.warnings || []).some((w) => String(w).indexOf('找不到设定卡「' + CHAR_NAME + '」') >= 0)
    && (planNo.warnings || []).some((w) => /已降级为仅角色名/.test(String(w))),
    'D2 \u2605\u2605\u2605 warnings 明说「找不到设定卡 X」+「已降级为仅角色名」（用户得知道丢了什么）',
    JSON.stringify((planNo.warnings || []).filter((w) => /设定卡|降级/.test(String(w)))));
  const planNoInj = GT.sbGeneratePlan(API, { cardText: CARD_SB, adapterKey: 'h3', styleRaw: '' });
  ok((planNoInj.warnings || []).some((w) => /未接入设定卡查询/.test(String(w)))
    && !(planNoInj.warnings || []).some((w) => /找不到设定卡/.test(String(w))),
    'D3 \u2605\u2605\u2605 没注入 getCard → 「未接入设定卡查询」（与「找不到卡」**区分得清**：一个是没接、一个是没这张）',
    JSON.stringify((planNoInj.warnings || []).filter((w) => /设定卡|降级/.test(String(w)))));
  const outNo = toolsOf(LIB_NO).callTool('storyboard_generate', { rel: CARD_NAME, adapter: 'h3' });
  ok(outNo.ok === true && String(outNo.prompt).indexOf(CHAR_ONE) < 0
    && (outNo.warnings || []).some((w) => /找不到设定卡/.test(String(w))),
    'D4 \u2605\u2605\u2605 端到端（库内无这张卡）同样如实降级：prompt 零卡字段 + warnings 说找不到（不编造）',
    JSON.stringify({ ok: outNo.ok, warn: (outNo.warnings || []).filter((w) => /设定卡/.test(String(w))) }));

  /* ==========================================================================
   * E. 反向：工具侧零第二份卡头解析
   * ========================================================================== */
  section('E. 反向：工具侧**零第二份卡头解析**（卡头解析只有一份，在 renderer 的 V3_CARD 区）');
  ok(GT_SRC.indexOf('parseCardHeader(') < 0,
    'E1 \u2605\u2605\u2605 tools/glean-tools.js 里 `parseCardHeader(` 出现 **0 次**（连注释都不许留这个锚）',
    'count=' + (GT_SRC.split('parseCardHeader(').length - 1));
  ok((R.match(/function parseCardHeader\(/g) || []).length === 1,
    'E2 \u2605\u2605\u2605 唯一真源仍在：renderer.js 里 `function parseCardHeader(` 恰 1 处',
    'count=' + (R.match(/function parseCardHeader\(/g) || []).length);
  ok(/api\.splitCards\(/.test(GT_SRC) && /typeof api\.splitCards !== 'function'/.test(GT_SRC),
    'E3 \u2605\u2605\u2605 工具侧取字段走的是既有 `api.splitCards`（那份解析器的唯一消费者）——复用而非另写');

  /* ==========================================================================
   * F. 端到端 + 通道计数不变
   * ========================================================================== */
  section('F. 端到端：callTool(\'storyboard_generate\') 真跑（含卡库）+ 通道计数不变');
  const outHas = TOOLS_HAS.callTool('storyboard_generate', { rel: CARD_NAME, adapter: 'h3' });
  ok(outHas.ok === true && String(outHas.prompt).indexOf(CHAR_LINE) >= 0,
    'F1 \u2605\u2605\u2605 走真工具入口就拿到带卡字段的提示词（不是只有门禁里那条路才对）',
    'len=' + String(outHas.prompt || '').length);
  ok(String((outHas.content && outHas.content[0] && outHas.content[0].text) || '').indexOf(CHAR_LINE) >= 0,
    'F2 \u2605\u2605\u2605 交给模型 / MCP 客户端的那份文本（content[0].text）里也有卡字段（结构体对了不算，正文也得对）');
  // ★ v3.3 批次二（V3.2 遗留 #15 / B1-1）：invoke 138 → 143（tasks 五桥）。handle 仍 36 ——
  //   tasks 走模块内注册，本钉同时防「顺手在 main.js 里加一条 handle」。
  // ★ v3.3 REQ #2：invoke 143 → 144（office:preview 只读预览桥）。同理。
  // ★ v3.5 #4：invoke 144 → 147（自定义模板创建三条桥）；handle 仍 36（新通道挂模块内 register）。
  ok(grepCount(MAIN, 'ipcMain.handle(') === 38 && grepCount(PRELOAD, 'ipcRenderer.invoke') === 189,
    'F3 \u2605\u2605\u2605 本修复不动通道：ipcMain.handle 仍 36、ipcRenderer.invoke 仍 164（批 10 起 +2；v3.1 批二 cards +8；v3.3 批二 tasks +5；v3.3 REQ #2 officePreview +1；v3.5 #4 自定义模板 +3；v3.5 #7 defer +1；计划批 +5；自动化批 +1）',
    'handle=' + grepCount(MAIN, 'ipcMain.handle(') + ' invoke=' + grepCount(PRELOAD, 'ipcRenderer.invoke'));

  /* ==========================================================================
   * G. 有牙自证
   * ========================================================================== */
  section('G. 有牙自证（8 颗）');
  {
    // G1 A 段：卡名匹配
    hasTeeth('A1 卡名匹配（把 `!== want` 反过来，册内卡就再也找不到）',
      (mod) => {
        const t = toolsOf(LIB_HAS, mod);
        const c = t.getCard(CHAR_NAME);
        return !!c && !!c.fields && c.fields.oneLine === CHAR_ONE;
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, "        if (String((c && c.name) || '').trim() !== want) continue;",
        "        if (String((c && c.name) || '').trim() === want) continue;")));

    // G2 B1：ctx 注入 getCard（sbGeneratePlan 那条）
    hasTeeth('B1 sbGeneratePlan 真把 getCard 传进 ctx（摘掉透传，卡字段立刻回不到正文）',
      (mod) => {
        const plan = mod.sbGeneratePlan(mod.sbToolApi(), {
          cardText: CARD_SB, adapterKey: 'h3', styleRaw: '', getCard: toolsOf(LIB_HAS, mod).getCard,
        });
        return String(plan.prompt).indexOf(CHAR_LINE) >= 0;
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, "    getCard: (typeof opts.getCard === 'function') ? opts.getCard : undefined,",
        "    getCard: undefined,")));

    // G3 F1：真工具入口的注入
    hasTeeth('F1 callTool 的 storyboard_generate 真把 getCard 交给纯函数区（改成 null 就断在入口）',
      (mod) => {
        const out = toolsOf(LIB_HAS, mod).callTool('storyboard_generate', { rel: CARD_NAME, adapter: 'h3' });
        return out.ok === true && String(out.prompt).indexOf(CHAR_LINE) >= 0;
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, '              getCard: getCard,', '              getCard: null,')));

    // G4 D2：找不到卡时的降级文案
    hasTeeth('D2 「找不到设定卡 X」这句人话（删掉它，用户就不知道为什么降级了）',
      (src) => {
        const api = sbSandbox(src);
        if (!api) return false;
        const plan = GT.sbGeneratePlan(api, { cardText: CARD_SB, adapterKey: 'h3', getCard: () => null });
        return (plan.warnings || []).some((w) => String(w).indexOf('找不到设定卡「' + CHAR_NAME + '」') >= 0);
      },
      R, repAll(R, "'找不到设定卡「' + name + '」，一致性约束已降级为仅角色名'", "'一致性约束已降级'"));

    // G5 E1：工具侧零第二份卡头解析
    hasTeeth('E1 工具侧零第二份卡头解析（有人往 tools 里贴一份解析器就翻红）',
      (src) => src.indexOf('parseCardHeader(') < 0,
      GT_SRC, repAll(GT_SRC, 'function sbToolApi() {', 'function parseCardHeader(text) { return text; }\nfunction sbToolApi() {'));

    // G6 E2：唯一真源仍在 renderer
    hasTeeth('E2 唯一真源计数（把 renderer 那处改名，E2 立刻掉到 0）',
      (src) => (src.match(/function parseCardHeader\(/g) || []).length === 1,
      R, repAll(R, 'function parseCardHeader(text) {', 'function parseCardHeaderX(text) {'));

    // G7 C1：两副本同判（改标记锚，工具侧就读不到纯函数区）
    hasTeeth('C1 两副本同判（标记锚错一个字 → 工具侧编译不可用，对表立刻断）',
      (mod) => {
        const toolSide = mod.sbToolCompile(CARD_SB, 'h3', '', toolsOf(LIB_HAS, mod).getCard);
        return toolSide.ok === true && String(toolSide.text).indexOf(CHAR_LINE) >= 0;
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, "const SB_TOOL_CARD_B = '/* V3_CARD_BEGIN */';", "const SB_TOOL_CARD_B = '/* V3_CARD_BEGIN_X */';")));

    // G8 D3：没注入时的第三句话
    hasTeeth('D3 「未接入设定卡查询」与「找不到」不混（改掉这句，三种降级就只剩两种说法）',
      (src) => {
        const api = sbSandbox(src);
        if (!api) return false;
        const plan = GT.sbGeneratePlan(api, { cardText: CARD_SB, adapterKey: 'h3' });
        return (plan.warnings || []).some((w) => /未接入设定卡查询/.test(String(w)));
      },
      R, repAll(R, "'未接入设定卡查询，一致性约束「' + name + '」已降级为仅角色名'",
        "'一致性约束「' + name + '」已降级为仅角色名'"));
  }

  /* ==========================================================================
   * H. 自述计数自洽
   * ========================================================================== */
  section('H. 自述计数自洽：TEETH_COUNT 声明 == G 段实际 hasTeeth 调用数 == 段标题颗数');
  {
    const SELF = readSrc('_check_v3_getcard.js');
    const CUT = "section('H. 自述计数自洽";
    const declaredOf = (src) => { const m = /TEETH_COUNT:\s*(\d+)/.exec(src); return m ? Number(m[1]) : -1; };
    const actualOf = (src) => {
      const i = src.indexOf(CUT);
      const head = i >= 0 ? src.slice(0, i) : src;
      return (head.match(/^\s*hasTeeth\(/gm) || []).length;
    };
    ok(declaredOf(SELF) > 0 && declaredOf(SELF) === actualOf(SELF),
      'H1 \u2605\u2605 自述牙数 == 实际 hasTeeth 调用数（加牙忘改头注释 → 这里红）',
      '声明=' + declaredOf(SELF) + ' 实际=' + actualOf(SELF));
    ok(new RegExp('G\\. 有牙自证（' + declaredOf(SELF) + ' 颗）').test(SELF),
      'H2 \u2605 段标题「N 颗」与声明一致', 'declared=' + declaredOf(SELF));
    hasTeeth('H1 头注释牙数与实现漂移（声明少一颗）',
      (src) => declaredOf(src) > 0 && declaredOf(src) === actualOf(src),
      SELF, repAll(SELF, 'TEETH_COUNT: 8', 'TEETH_COUNT: 7'));
  }

  // ---------- 收尾 ----------
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n============================================');
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('门禁自身异常:', (e && e.stack) || e);
  process.exit(1);
});
