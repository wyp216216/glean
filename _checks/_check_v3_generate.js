// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_generate.js —— v3.0.0 批 9b-2「生成调用链 + 审批 + 成本明示」专项门禁
 *                            （REQ-2507）
 *
 * 依据（主理人批 9b-2 开工包的两条裁决原文）：
 *   B9-6 走注册表工具，**不开新 IPC 通道**：生成动作 = `tools/glean-tools.js` 的 `storyboard_generate`，
 *        `sideEffect: 'danger'`（联网 + 计费比普通 network 更重）→ `effectiveDecision` 强制把
 *        always / session 回退成 once（既有硬规则，不许绕过）。故 `ipcMain.handle(` 仍 36、
 *        `ipcRenderer.invoke` 仍 130（批 10 起 +2：sceneExport / sceneImport），preload 的 storyboard 桥仍是闭集三条。
 *   B9-7 能力边界：本版**不实现**真实平台 API 调用，只做「编译 + 审批 + 交付提示词」。
 *        适配器 `gen.mode === 'api'` → `ok:false / NOT_IMPLEMENTED`，**绝不伪造成功**；
 *        `gen.mode === 'copy'`（默认）→ 编译出提示词 + 下一步指令。
 *   成本明示（本批验收项）：工具卡文案与工具返回里都要有成本说明，且如实 —— 本步不发计费调用，
 *        所以写「不产生费用」，**不写金额、不编时长/分辨率**（后者一律取自适配器 params 声明）。
 *
 * 覆盖：
 *   A  工具在注册表里（真值：knownToolIds）/ 声明形状 / sideEffect=danger / 工具卡文案 / 通道计数不变
 *   B  danger 档真值（effectiveDecision 切片实跑 + runToolViaGate 端到端两次审批）
 *   C  copy 分支真跑：ok + prompt + costNote 事实 + next + 两类拒绝不假装成功
 *   D  能力边界：mode:'api' → NOT_IMPLEMENTED（真注册一个 api 适配器跑出来的）
 *   E  ★ 两副本同判：工具侧编译 vs 渲染层沙箱编译，5 个适配器逐个**逐字节**对表
 *   F  渲染层入口三处（phase:'call' / 接管复位 / 终态两枚举）+ 生成入口 + 通道闭集
 *   G  有牙自证（TEETH_COUNT 颗，变异锚本文件内互不共用；变异一律**全局替换**且锚为本处独有整串）
 *   H  自述计数自洽（TEETH_COUNT / 段标题 / 实际调用数三者互咬）
 *
 * 纪律：纯 Node 可跑；工具用**真 require** 打真行为（不看源码形状）；需要变异的牙把源码写到
 *       临时目录再 require（连 renderer.js 一起拷到同级，保证工具侧 ../renderer.js 解析得到）；
 *       不联网、不启动 Electron、不碰真实用户库。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 18 —— 本文件 G 段 hasTeeth 调用数（H 段自校验；改牙必改这里，机器会咬）。 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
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

const TMP = path.join(os.tmpdir(), 'v3-generate-' + process.pid);
function freshDir(name) {
  const d = path.join(TMP, name);
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');
const R = readSrc('renderer.js');
const AIX = readSrc('ai/index.js');
const GT_SRC = readSrc('tools/glean-tools.js');
const SB_SRC = readSrc('storyboard/index.js');
const GT = require(path.join(__dirname, '..', 'tools/glean-tools.js'));

const CARD_B = '/* V3_CARD_BEGIN */', CARD_E = '/* V3_CARD_END */';
const SB_B = '/* V3_STORYBOARD_BEGIN */', SB_E = '/* V3_STORYBOARD_END */';
function region(src, B, E) {
  const s = String(src || '');
  const i = s.indexOf(B), j = s.indexOf(E);
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}

/* ---------------------------- 夹具 ---------------------------- */
// 与批 9a 门禁同一张卡（同一输入才有「逐字节对表」的意义）
const SLOT_SHOT = '大仰拍远景 · 背影，缓慢推进';
const SLOT_MOTION = '长发狂舞，衣袂飘动';
const SLOT_SOUND = '山风呼啸，衣料猎猎，空灵吟唱渐起';
const SLOT_ENDING = '月光下全景定格';
const CARD_NAME = 'S01-山巅月下';
const CARD_QUOTE = [
  '## ' + CARD_NAME,
  '> 类型：分镜 ｜ 场景域：仙侠 ｜ 角色：[[玉玄枢]] ｜ 平台：H3',
  '',
  '### 镜头', SLOT_SHOT,
  '',
  '### 动态', SLOT_MOTION,
  '',
  '### 声音', SLOT_SOUND,
  '',
  '### 结尾', SLOT_ENDING,
  '',
  '### 产出',
  '- [ ] H3 → `素材/S01/h3.mp4`',
  '',
].join('\n');
const STYLE_RAW = ['## 通用', '冷调低饱和，留白构图', '', '## h3', '强调气韵流动与光影层次', '', '## 负面', '糊脸，多余手指', ''].join('\n');

// 渲染层沙箱（真跑同一份源码；导出面比工具侧宽，是为了能注册一个 api 模式的适配器）
const SB_SANDBOX_EXPORTS = '\nreturn { storyboardFromCard, compilePrompt, splitCards, listAdapters, registerAdapter,'
  + ' unregisterAdapter, sbStylePick, SB_SPEC_NOTE };';
function sbSandbox(src) {
  const card = region(src, CARD_B, CARD_E);
  const sb = region(src, SB_B, SB_E);
  if (!card || !sb) return null;
  return new Function(card + '\n' + sb + SB_SANDBOX_EXPORTS)();
}
function renderSideCompile(api, key, getCard) {
  const bp = api.storyboardFromCard(CARD_QUOTE);
  return api.compilePrompt(key, bp, {
    stylePack: STYLE_RAW,
    getCard: (typeof getCard === 'function') ? getCard : undefined,
  });
}
// 批 9c：设定卡 fixture（与工具侧读盘的那张**同一段原文**）—— 两侧 getCard 来源不同，输入必须逐字相同
const CHAR_RAW = ['## 玉玄枢', '> 类型：人物 ｜ 一句话：白衣银发，眉心一点朱砂', '', '### 外貌', '身量清瘦。', ''].join('\n');
const CHAR_REL = '设定/人物册.md';

// 变异模块加载器：把源码写到 TMP/mods/tools/ 下（renderer.js 拷到 TMP/mods/，工具侧 ../renderer.js 才解析得到）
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

// runToolViaGate 段（phase 事件三处断言的判据域：只在这个函数里找，避免与 chat loop 的同名事件共锚）
function rtvBlock(src) {
  const s = String(src || '');
  const i = s.indexOf('async function runToolViaGate(id, args) {');
  const j = s.indexOf('function knownToolIds()', i);
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}
// 注册块（sideEffect / summary 的判据域）
function regBlock(src) {
  const s = String(src || '');
  const i = s.indexOf("id: 'glean.storyboard_generate'");
  return i < 0 ? '' : s.slice(i, i + 1600);
}
// effectiveDecision 切片实跑（ai/index.js 刻意不导出它：导出会扩大生产模块的面，所以门禁切片）
const EFF_RE = /function effectiveDecision\(sideEffect, decision\) \{[\s\S]*?\n\}/;
function extractEffective(src) {
  const m = EFF_RE.exec(String(src || ''));
  if (!m) return null;
  try { return new Function(m[0] + '\nreturn effectiveDecision;')(); } catch (_) { return null; }
}
async function waitFor(fn, ms) {
  const t0 = Date.now();
  while (Date.now() - t0 < (ms || 4000)) {
    let v = null;
    try { v = fn(); } catch (_) { v = null; }
    if (v) return v;
    await new Promise((r) => setTimeout(r, 10));
  }
  return null;
}

(async () => {
  console.log('===== v3.0 批 9b-2 门禁：生成调用链 + 审批 + 成本明示（REQ-2507）=====');

  const API_TOOL = GT.sbToolApi();          // 工具侧真源（读 renderer.js 标记区求值）
  const API_RENDER = sbSandbox(R);          // 渲染层同源沙箱

  /* ==========================================================================
   * A. 工具在注册表里（真值）/ 声明形状 / danger / 工具卡文案 / 通道计数
   * ========================================================================== */
  section('A. 工具在注册表里（knownToolIds 真值）/ toolDefs 声明 / danger / 工具卡文案 / 计数不变');
  const defs = GT.createGleanTools({ activeLib: () => null, settings: null, diag: () => { } }).toolDefs();
  const def = defs.find((d) => d.name === 'storyboard_generate') || null;
  ok(!!def, 'A1 \u2605\u2605\u2605 toolDefs 含 storyboard_generate（工具真源在 tools/glean-tools.js）',
    'tools=' + defs.map((d) => d.name).join(','));
  const props = (def && def.inputSchema && def.inputSchema.properties) || {};
  const req = (def && def.inputSchema && def.inputSchema.required) || [];
  ok(!!props.rel && !!props.adapter && !!props.styleId && req.indexOf('rel') >= 0 && req.indexOf('adapter') >= 0,
    'A2 \u2605\u2605\u2605 入参三键齐（rel 分镜名 / adapter 适配器 / styleId 可选）且 rel·adapter 必填',
    JSON.stringify({ keys: Object.keys(props), required: req }));
  const rb = regBlock(AIX);
  ok(rb.length > 0, 'A3 \u2605\u2605\u2605 ai/index.js 注册 glean.storyboard_generate（走注册表，不开新通道）');
  ok(/sideEffect: 'danger'/.test(rb), 'A4 \u2605\u2605\u2605 注册声明 sideEffect = danger（联网 + 计费比 network 更重）',
    (rb.match(/sideEffect: '[a-z]+'/) || [''])[0]);
  ok(/summary: '[^']*审批卡[^']*'/.test(rb) && /summary: '[^']*不产生费用[^']*'/.test(rb),
    'A5 \u2605\u2605\u2605 工具卡文案（summary）明说「会先弹审批卡」+「本步只编译提示词，不产生费用」',
    (rb.match(/summary: '([^']*)'/) || ['', ''])[1]);
  ok(grepCount(MAIN, 'ipcMain.handle(') === 38,
    'A6 \u2605\u2605\u2605 main.js 的 ipcMain.handle( 仍 36（本批一条通道都不新开）', '实测=' + grepCount(MAIN, 'ipcMain.handle('));
  // ★ v3.3 批次二（V3.2 遗留 #15 / B1-1）：138 → **143**（tasks/index.js 五条桥逐条显式暴露）。
  //   意图不变：preload 只做逐条显式转发、不许通用转发，故计数必须与「已登记的桥」逐条对齐。
  // ★ v3.3 REQ #2：143 → **144**（office:preview 只读预览桥一条）。同理。
  // ★ v3.5 摘录批：148 → **158**（excerpt-store 10 条：excerpts 6 + collections 4）。
  ok(grepCount(PRELOAD, 'ipcRenderer.invoke') === 189,
    'A7 \u2605\u2605\u2605 preload 的 ipcRenderer.invoke 仍 164（批 10 起 +2；v3.1 批二 cards +8；v3.3 批二 tasks +5；v3.3 REQ #2 officePreview +1；v3.5 #4 自定义模板 +3；v3.5 #7 defer +1；摘录批 +10；计划批 +5；自动化批 +1）', '实测=' + grepCount(PRELOAD, 'ipcRenderer.invoke'));

  /* ==========================================================================
   * B. danger 档真值（切片实跑 + 端到端两次审批）
   * ========================================================================== */
  section('B. danger 档真值：effectiveDecision 切片实跑 + runToolViaGate 端到端（传 always 也要再问一次）');
  const eff = extractEffective(AIX);
  ok(!!eff, 'B0 effectiveDecision 切片可求值（ai/index.js 刻意不导出它，门禁切片实跑）');
  ok(!!eff && eff('danger', 'always') === 'once' && eff('danger', 'session') === 'once',
    'B1 \u2605\u2605\u2605 danger + always / session 一律回退成 once（§7.2 硬规则真值）',
    eff ? JSON.stringify({ always: eff('danger', 'always'), session: eff('danger', 'session') }) : '');
  ok(!!eff && eff('network', 'always') === 'always' && eff('write', 'session') === 'session',
    'B2 \u2605\u2605 反面对照：network / write 的 always · session 原样保留（不是把授权粒度整个掐掉）',
    eff ? JSON.stringify({ net: eff('network', 'always'), write: eff('write', 'session') }) : '');

  // ---- 端到端：真 createAi 实例 + 真注册表 + 真闸门 + 假窗口（收 ai:tool 五相事件）----
  const LIB = freshDir('lib');
  fs.mkdirSync(path.join(LIB, '设定'), { recursive: true });
  fs.writeFileSync(path.join(LIB, '设定', '分镜册.md'),
    ['# 分镜册', '', CARD_QUOTE, '## S02-空镜', '> 类型：分镜', '', '### 镜头', '雪后空镜', ''].join('\n'), 'utf8');
  fs.mkdirSync(path.join(LIB, '.glean-templates'), { recursive: true });
  fs.writeFileSync(path.join(LIB, '.glean-templates', '仙侠古风.md'), STYLE_RAW, 'utf8');

  const { createAi } = require(path.join(__dirname, '..', 'ai/index.js'));
  const USER = freshDir('user');
  const EV = [];
  const handlers = {};
  const inst = createAi({
    userDataDir: () => USER,
    safeStorage: { isEncryptionAvailable: () => true, decryptString: () => 'k', encryptString: () => Buffer.from('x') },
    getWindow: () => ({ isDestroyed: () => false, webContents: { send: (ch, d) => EV.push({ ch, d }) } }),
    diag: () => { },
    activeLib: () => ({ id: 't', name: 'lib', path: LIB }),
    safeJoin: (a, b) => {
      const base = path.resolve(a);
      const full = path.resolve(base, b || '');
      if (full !== base && !full.startsWith(base + path.sep)) throw new Error('路径越界，已拒绝');
      return full;
    },
    dialog: {},
    settings: {},
    saveSettings: () => { },
    ensureMcpShim: () => ({ ok: false, code: 'dev-mode' }),
    mcpShimPath: () => path.join(TMP, 'glean-mcp.cmd'),
    approvalTimeoutMs: 4000,
  });
  inst.register({ handle: (ch, fn) => { handlers[ch] = fn; } });
  const ev = (phase) => EV.filter((e) => e.ch === 'ai:tool' && e.d.phase === phase);
  const approve = handlers['ai:tool:approve'];

  const ids = inst.knownToolIds();
  ok(ids.indexOf('glean.storyboard_generate') >= 0,
    'B3 \u2605\u2605\u2605 注册表真值：knownToolIds() 含 glean.storyboard_generate（真 catalog，不是查源字符串）',
    'catalog=' + ids.length + ' 项');

  const p1 = inst.runToolViaGate('glean.storyboard_generate', { rel: CARD_NAME, adapter: 'h3', styleId: '仙侠古风' });
  const aw1 = await waitFor(() => ev('await')[0]);
  ok(!!aw1 && aw1.d.policy && aw1.d.policy.sideEffect === 'danger' && aw1.d.policy.requiresApproval === true,
    'B4 \u2605\u2605\u2605 审批卡载荷 policy.sideEffect = danger 且 requiresApproval（渲染层据此显示「危险操作」）',
    aw1 ? JSON.stringify(aw1.d.policy) : '(未收到 await)');
  ok(!!ev('call')[0] && !!aw1 && EV.indexOf(ev('call')[0]) < EV.indexOf(aw1),
    'B5 \u2605\u2605\u2605 先发 phase:\'call\' 再发 await（页面发起路径必须补 call，否则审批卡根本不弹）');
  if (aw1) approve(null, { id: aw1.d.id, decision: 'always' });   // danger 传 always → 必须回退 once
  const res1 = await p1;
  ok(res1 && res1.ok === true && ev('result').length === 1,
    'B6 \u2605\u2605\u2605 批准后真执行成功且补发 phase:\'result\'（成功路也必须补终态，否则卡永久停在「等待审批」）',
    res1 ? 'ok=' + res1.ok : '(无返回)');

  // 第二次：always 不许被持久化 → 仍然弹 await
  const p2 = inst.runToolViaGate('glean.storyboard_generate', { rel: CARD_NAME, adapter: 'h3' });
  const aw2 = await waitFor(() => ev('await')[1]);
  ok(!!aw2, 'B7 \u2605\u2605\u2605 danger + always → 第二次仍弹审批（未写 always 授权、未进会话授权）',
    'await 次数=' + ev('await').length);
  if (aw2) approve(null, { id: aw2.d.id, decision: 'deny' });
  const res2 = await p2;
  ok(res2 && res2.denied === true && ev('denied').length === 1,
    'B8 \u2605\u2605\u2605 拒绝路：denied:true + 补发 phase:\'denied\'（终态两个枚举都要有生产者）',
    res2 ? 'denied=' + res2.denied : '(无返回)');

  /* ==========================================================================
   * C. copy 分支真跑：ok / prompt / costNote 事实 / next / 两类拒绝
   * ========================================================================== */
  section('C. copy 分支真跑（页面发起路径的返回就是这一份）：prompt / costNote / next / 拒绝不假装成功');
  const ex = (res1 && res1.extra) || {};
  ok(res1 && res1.ok === true && String(ex.prompt || '').indexOf(SLOT_SHOT) >= 0,
    'C1 \u2605\u2605\u2605 返回体 extra.prompt 真含镜头内容（编译产物到得了渲染层，弹层才有东西可复制）',
    'len=' + String(ex.prompt || '').length);
  ok(/不产生费用/.test(String(ex.costNote || '')) && /未调用平台/.test(String(ex.costNote || '')),
    'C2 \u2605\u2605\u2605 costNote 含「不产生费用」事实（非空、可核对：本步只编译提示词）', String(ex.costNote || '').slice(0, 60));
  ok(!/[¥$]|\d+\s*元|价格|计费标准/.test(String(ex.costNote || '')),
    'C3 \u2605\u2605\u2605 costNote 里零金额 / 零价格表述（本版没有计费调用，写钱就是编）');
  ok(/素材\/S01-山巅月下\//.test(String(ex.next || '')),
    'C4 \u2605\u2605 next 给出可执行的下一步（提示词复制到平台 → 产出放回 素材/<分镜名>/）', String(ex.next || '').slice(0, 48));
  ok(/叙事简报|标签堆叠/.test(String(ex.costNote || '')) && /官方文档/.test(String(ex.costNote || '')),
    'C5 \u2605\u2605 到平台生成时的规格提示取自适配器 params 声明（form + note），不写死时长 / 分辨率');

  const apiP = sbSandbox(R);
  const badAdapter = GT.sbGeneratePlan(apiP, { cardText: CARD_QUOTE, adapterKey: 'no-such-platform', styleRaw: '' });
  const noCard = GT.sbGeneratePlan(apiP, { cardText: '## 空卡\n\n只有正文，没有槽位。', adapterKey: 'h3', styleRaw: '' });
  ok(badAdapter.ok === false && badAdapter.code === 'COMPILE_FAILED' && badAdapter.prompt === '',
    'C6 \u2605\u2605\u2605 未知适配器 → ok:false + COMPILE_FAILED + 空 prompt（报错不静默、不返回空壳提示词）',
    JSON.stringify(badAdapter.code));
  ok(noCard.ok === false && noCard.code === 'NOT_A_CARD',
    'C7 \u2605\u2605 四个槽位全空的卡 → NOT_A_CARD（不拿「只有风格段」的字符串当素材指令）', JSON.stringify(noCard.code));
  const noApi = GT.sbGeneratePlan(null, { cardText: CARD_QUOTE, adapterKey: 'h3' });
  ok(noApi.ok === false && noApi.code === 'NO_COMPILER',
    'C8 \u2605\u2605 编译能力缺失 → NO_COMPILER（标记区读不到就明说，不静默降级成空提示词）');

  /* ==========================================================================
   * D. 能力边界：mode:'api' → NOT_IMPLEMENTED（真注册一个 api 适配器跑出来）
   * ========================================================================== */
  section('D. 能力边界（裁决 B9-7）：gen.mode=\'api\' → NOT_IMPLEMENTED，绝不伪造成功');
  const apiA = sbSandbox(R);
  const regR = apiA.registerAdapter({
    key: 'sb-future-api', label: '未来平台（api 模式）', kinds: ['video'], slots: ['shot', 'motion'],
    params: { form: 'tags' }, gen: { mode: 'api' },
    compile: function sbCompileFutureApi(bp) { return { text: 'FUTURE-PROMPT', warnings: [] }; },
  });
  const planApi = GT.sbGeneratePlan(apiA, { cardText: CARD_QUOTE, adapterKey: 'sb-future-api', styleRaw: '', entryName: CARD_NAME });
  apiA.unregisterAdapter('sb-future-api');
  ok(regR.ok === true && planApi.ok === false,
    'D1 \u2605\u2605\u2605 mode:\'api\' 的适配器 → ok:false（注册成功但**生成一定不成功**，绝不 ok:true）',
    'ok=' + planApi.ok);
  ok(planApi.code === 'NOT_IMPLEMENTED' && /只提供提示词编译/.test(planApi.message),
    'D2 \u2605\u2605\u2605 code = NOT_IMPLEMENTED 且 message 说清边界（「该平台的 API 接入尚未实现（本版只提供提示词编译）」）',
    planApi.code);
  ok(planApi.prompt === '' && planApi.adapter && planApi.adapter.gen.mode === 'api',
    'D3 \u2605\u2605\u2605 api 模式下 prompt 必须为空（编好的提示词不许借「失败」的名义混出去当成功）',
    JSON.stringify({ prompt: planApi.prompt, mode: planApi.adapter && planApi.adapter.gen.mode }));
  const copyOk = GT.sbGeneratePlan(apiA, { cardText: CARD_QUOTE, adapterKey: 'h3', styleRaw: '' });
  ok(copyOk.ok === true && copyOk.adapter && copyOk.adapter.gen.mode === 'copy',
    'D4 \u2605 同一入口下 copy 模式照常成功（api 分支是**白名单式**拒绝，不是把整条链关掉）',
    JSON.stringify({ ok: copyOk.ok, mode: copyOk.adapter && copyOk.adapter.gen.mode }));

  /* ==========================================================================
   * E. ★ 两副本同判：工具侧编译 vs 渲染层编译，逐字节对表
   * ========================================================================== */
  section('E. ★ 两副本同判：工具侧（tools 复用 renderer 标记区）vs 渲染层沙箱，5 个适配器逐字节对表');
  // ★ 批 9c 前提变更：两侧都注入 getCard（一致性句读到卡里的结构化字段）。
  //   工具侧的卡**真从盘上读**（createGleanTools 闭包里的 getCard），渲染层侧的卡从**同一段原文**在内存切 ——
  //   来源不同、输入同一段原文，产出必须逐字节相同；这样「同判」才有意义（不是两边一起降级）。
  fs.writeFileSync(path.join(LIB, '设定', '人物册.md'), '# 人物册\n\n' + CHAR_RAW, 'utf8');
  const LIB_TOOLS = GT.createGleanTools({
    activeLib: () => ({ id: 't', name: 'lib', path: LIB }), settings: null, diag: () => { },
  });
  const renderGetCard = (name) => {
    const want = String(name == null ? '' : name).trim();
    let list = [];
    try { list = (API_RENDER.splitCards(CHAR_RAW, CHAR_REL) || {}).cards || []; } catch (_) { list = []; }
    for (const c of list) if (String((c && c.name) || '').trim() === want) return { fields: c.fields, form: c.form };
    return null;
  };
  const rows = [];
  for (const a of API_RENDER.listAdapters()) {
    const toolSide = GT.sbToolCompile(CARD_QUOTE, a.key, STYLE_RAW, LIB_TOOLS.getCard);
    const renderSide = renderSideCompile(API_RENDER, a.key, renderGetCard);
    rows.push({ key: a.key, same: String(toolSide.text) === String(renderSide.text), len: String(renderSide.text).length });
  }
  console.log('  ── 实测对表（同一张卡 S01-山巅月下 + 同一份风格包 + 同一张玉玄枢设定卡）──');
  for (const r of rows) console.log('     [' + r.key + '] 逐字节相同=' + r.same + '  长度=' + r.len);
  ok(rows.length === 5 && rows.every((r) => r.same),
    'E1 \u2605\u2605\u2605 5 个适配器两侧编译产物**逐字节相同**（工具侧不是第二真源，是把同一段源码求值了两遍）',
    rows.filter((r) => !r.same).map((r) => r.key).join(',') || 'all same');
  const toolH3 = GT.sbToolCompile(CARD_QUOTE, 'h3', STYLE_RAW);
  ok(toolH3.ok === true && toolH3.usedSlots.join(',') === 'shot,motion,sound,ending' && toolH3.ignoredSlots.length === 0,
    'E2 \u2605\u2605 工具侧编译的槽位结算同样真跑（used = 四槽位、ignored = []）',
    JSON.stringify({ used: toolH3.usedSlots, ignored: toolH3.ignoredSlots }));
  const toolSeed = GT.sbToolCompile(CARD_QUOTE, 'seedance', STYLE_RAW);
  ok(toolSeed.ignoredSlots.join(',') === 'sound,ending'
    && toolSeed.warnings.some((w) => /该平台不支持声音/.test(w)),
    'E3 \u2605\u2605\u2605 丢弃段的人话在工具侧也照原样传下来（ignoredSlots + warnings 同步，不许在工具侧吞掉）',
    JSON.stringify(toolSeed.ignoredSlots));
  ok(!/compile:\s*function sbCompile/.test(GT_SRC),
    'E4 \u2605\u2605\u2605 tools/glean-tools.js 里**没有第二份适配器实现**（没重写那 5 个 compile 函数）');
  ok(/new Function\(card \+ '\\n' \+ pure \+ SB_TOOL_EXPORTS\)\(\)/.test(GT_SRC)
    && /SB_TOOL_RENDERER/.test(GT_SRC),
    'E5 \u2605\u2605\u2605 工具侧取法的实现锚：读 renderer.js → 按标记切片 → new Function 求值（同一份源码）');
  // 批 9c：新前提下的一致性句 —— 两侧都必须**真读到卡里的字段**（不是两边一起降级后「碰巧相等」）
  const cardLine = 'Keep 玉玄枢（人物｜白衣银发，眉心一点朱砂）的外貌、服饰与气质 consistent across shots.';
  const toolCard = GT.sbToolCompile(CARD_QUOTE, 'h3', STYLE_RAW, LIB_TOOLS.getCard);
  const renderCard = renderSideCompile(API_RENDER, 'h3', renderGetCard);
  ok(String(toolCard.text).indexOf(cardLine) >= 0 && String(renderCard.text).indexOf(cardLine) >= 0,
    'E6 \u2605\u2605\u2605 两侧的设定卡都真读到了（一致性句含「人物｜白衣银发，眉心一点朱砂」原文，不是降级成仅角色名）',
    'tool=' + (String(toolCard.text).indexOf(cardLine) >= 0) + ' render=' + (String(renderCard.text).indexOf(cardLine) >= 0));

  /* ==========================================================================
   * F. 渲染层入口三处 + 生成入口 + 通道闭集
   * ========================================================================== */
  section('F. 渲染层入口三处（phase:call / 接管复位 / 终态两枚举）+ 生成入口 + 通道闭集');
  const rb2 = rtvBlock(AIX);
  ok(rb2.length > 0 && /phase: 'call', id: rid, name: tool\.wire/.test(rb2),
    'F1 \u2605\u2605\u2605 ① execute 前补 phase:\'call\'（页面发起没有 loop，缺它就丢整条审批卡）');
  ok(/phase: 'denied', id: rid/.test(rb2) && /phase: 'result', id: rid/.test(rb2),
    'F2 \u2605\u2605\u2605 ③ 终态两枚举都补（只补 denied 不补 result → 成功的卡永久停在「等待审批」）');
  const page = (() => {
    const s = R;
    const i = s.indexOf('function runPageTool(invoke, after, fail) {');
    const j = s.indexOf('function cloudLoadTrust()', i);
    return (i >= 0 && j > i) ? s.slice(i, j) : '';
  })();
  ok(/aiToolResetRound\(\);/.test(page) && /aiToolHandler = \(d\) => handleAiToolEvent\(d\);/.test(page)
    && /aiToolHandler = null;/.test(page),
    'F3 \u2605\u2605\u2605 ② runPageTool 临时接管 aiToolHandler 并复位（初始化本轮索引 + 装上路由 + 原样还原）');
  ok(grepCount(R, 'aiToolHandler = (d) => handleAiToolEvent(d);') === 1,
    'F4 \u2605\u2605\u2605 全页只有**一处**接管代码（生成入口复用 runPageTool，没有第二份接管）',
    '实测=' + grepCount(R, 'aiToolHandler = (d) => handleAiToolEvent(d);'));
  ok(/window\.api\.storyboardEnsureDir\(\{ libId: activeLibId, rel: name, adapter: sel\.value \}\)/.test(R)
    && /function sbGenerateBar\(name\) \{/.test(R) && /runPageTool\(/.test(R),
    'F5 \u2605\u2605\u2605 生成入口走「既有桥 + runPageTool」：storyboardEnsureDir 带 adapter，不新开通道');
  ok(/function enhanceSbGenerate\(root\)/.test(R) && /text === SB_OUTPUT_HEAD/.test(R),
    'F6 \u2605\u2605 入口挂在 `### 产出` 子段（按标题文本定位，不靠 HTML 结构硬编码）');
  ok(/cost\.textContent = '成本：' \+ String\(\(gen && gen\.costNote\) \|\| '（工具未返回成本说明）'\)/.test(R)
    && /sb-prompt-note/.test(R),
    'F7 \u2605\u2605\u2605 弹层里把 costNote 原样呈现（成本明示是验收项，渲染层不许省略或改写）');
  const sbBridge = (codeOnly(PRELOAD).match(/^\s*storyboard[A-Za-z0-9]*:/gm) || [])
    .map((x) => x.trim().replace(':', '')).sort();
  ok(JSON.stringify(sbBridge) === JSON.stringify(['storyboardEnsureDir', 'storyboardOpenOutput', 'storyboardOutputs']),
    'F8 \u2605\u2605\u2605 preload 的 storyboard 桥仍是闭集三条（生成动作没偷偷加第四条桥）', sbBridge.join(','));
  ok(/const gateInvoke = \(typeof ctx\.gateInvoke === 'function'\) \? ctx\.gateInvoke : null;/.test(SB_SRC)
    && /gateInvoke\(GATE_TOOL_ID, payload\)/.test(SB_SRC) && /glean\.storyboard_generate/.test(SB_SRC),
    'F9 \u2605\u2605\u2605 storyboard 模块只**转交**不执行（ctx.gateInvoke + GATE_TOOL_ID，未注入即 fail-closed）');
  ok(/gateInvoke: \(id, args\) => \(aiMod && typeof aiMod\.runToolViaGate === 'function'\)/.test(MAIN),
    'F10 \u2605\u2605\u2605 main.js 惰性注入 gateInvoke（storyboard 先挂载、ai 后挂载，即时求值会永远 undefined）');
  ok(/const code = generate\.denied \? E\.FORBIDDEN/.test(SB_SRC) && /未创建素材目录/.test(SB_SRC),
    'F11 \u2605\u2605\u2605 先闸门、后落盘：拒绝 → 连素材目录都不建（用户点「拒绝」不该发现自己库里多了个目录）');

  /* ==========================================================================
   * G. 有牙自证
   * ========================================================================== */
  section('G. 有牙自证（18 颗）');
  {
    // G1 toolDefs 声明
    hasTeeth('A1 toolDefs 里的 storyboard_generate（改一个字符就查不到这只工具）',
      (s) => /name: 'storyboard_generate'/.test(s),
      GT_SRC, repAll(GT_SRC, "name: 'storyboard_generate', description:", "name: 'storyboard_generateX', description:"));

    // G2 danger 档声明
    hasTeeth('A4 注册 sideEffect=danger（改成 write 就不再强制每次点头）',
      (s) => /sideEffect: 'danger'/.test(regBlock(s)),
      AIX, repAll(AIX, "sideEffect: 'danger',", "sideEffect: 'write',"));

    // G3 工具卡文案
    hasTeeth('A5 工具卡文案明说审批 + 不产生费用（换成一句空话就翻红）',
      (s) => /summary: '[^']*审批卡[^']*'/.test(regBlock(s)) && /summary: '[^']*不产生费用[^']*'/.test(regBlock(s)),
      AIX, repAll(AIX, "summary: '把这张分镜卡编译成平台提示词（会先弹审批卡；本步只编译提示词，不产生费用）',",
        "summary: '编译提示词',"));

    // G4 effectiveDecision 真值
    hasTeeth('B1 danger 禁 always/session（摘掉那条回退，danger 就能被长期授权）',
      (s) => { const f = extractEffective(s); return !!f && f('danger', 'always') === 'once' && f('danger', 'session') === 'once'; },
      AIX, repAll(AIX, "if (sideEffect === 'danger' && (decision === 'always' || decision === 'session')) return 'once';",
        "if (sideEffect === 'xx-none') return 'once';"));

    // G5 copy 分支 ok
    hasTeeth('C1 copy 分支 ok:true + prompt（把 ok 写死 false 就永远生成不出来）',
      (mod) => {
        const plan = mod.sbGeneratePlan(mod.sbToolApi(), { cardText: CARD_QUOTE, adapterKey: 'h3', styleRaw: STYLE_RAW });
        return plan.ok === true && String(plan.prompt).indexOf(SLOT_SHOT) >= 0;
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, '  out.ok = true;\n  out.prompt = String(r.text', '  out.ok = false;\n  out.prompt = String(r.text')));

    // G6 成本事实
    hasTeeth('C2 costNote 的「不产生费用」事实（把成本头改成空串，钱的事就没人说了）',
      (mod) => {
        const plan = mod.sbGeneratePlan(mod.sbToolApi(), { cardText: CARD_QUOTE, adapterKey: 'h3', styleRaw: '' });
        return /不产生费用/.test(String(plan.costNote)) && /未调用平台/.test(String(plan.costNote));
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, "const SB_COST_HEAD = '本步不产生费用（仅编译提示词，未调用平台）';", "const SB_COST_HEAD = '';")));

    // G7 api 模式拒绝
    hasTeeth('D1/D2 mode:api 拒绝（把判定短路掉，api 平台就「假装成功」了）',
      (mod) => {
        const api = sbSandbox(R);
        api.registerAdapter({
          key: 'sb-future-api', label: '未来平台', kinds: ['video'], slots: ['shot'], params: { form: 'tags' },
          gen: { mode: 'api' }, compile: function sbCompileFutureApi() { return { text: 'FUTURE-PROMPT', warnings: [] }; },
        });
        const plan = mod.sbGeneratePlan(api, { cardText: CARD_QUOTE, adapterKey: 'sb-future-api', styleRaw: '' });
        return plan.ok === false && plan.code === 'NOT_IMPLEMENTED' && plan.prompt === '';
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, "  if (mode !== 'copy') {", '  if (false) {')));

    // G8 两副本同判（把标记锚改一个字符，工具侧就读不到纯函数区）
    hasTeeth('E1 两副本同判（标记锚错一个字 → 工具侧编译不可用，对表立刻断）',
      (mod) => {
        const side = mod.sbToolCompile(CARD_QUOTE, 'h3', STYLE_RAW);
        return side.ok === true && String(side.text) === String(renderSideCompile(API_RENDER, 'h3').text);
      },
      loadGt(GT_SRC),
      loadGt(repAll(GT_SRC, "const SB_TOOL_PURE_B = '/* V3_STORYBOARD_BEGIN */';", "const SB_TOOL_PURE_B = '/* V3_STORYBOARD_BEGIN_X */';")));

    // G9 零第二份适配器实现
    hasTeeth('E4 工具侧零第二份适配器实现（有人往 tools 里贴一份 compile 就翻红）',
      (s) => !/compile:\s*function sbCompile/.test(s),
      GT_SRC, repAll(GT_SRC, 'function sbToolCompile(cardText, adapterKey, styleRaw, getCard) {',
        '// 贴回来的第二份实现 compile: function sbCompileH3(bp, ctx) { ... }\nfunction sbToolCompile(cardText, adapterKey, styleRaw, getCard) {'));

    // G10 phase call
    hasTeeth('F1 页面发起路径的 phase:\'call\'（改成别的相位名，审批卡就永远不弹）',
      (s) => /phase: 'call', id: rid, name: tool\.wire/.test(rtvBlock(s)),
      AIX, repAll(AIX, "phase: 'call', id: rid, name: tool.wire", "phase: 'calling', id: rid, name: tool.wire"));

    // G11 接管复位
    hasTeeth('F3 runPageTool 的接管 + 复位（摘掉复位那一行，路由就永久被页面动作占着）',
      (s) => {
        const i = s.indexOf('function runPageTool(invoke, after, fail) {');
        const j = s.indexOf('function cloudLoadTrust()', i);
        const blk = (i >= 0 && j > i) ? s.slice(i, j) : '';
        return /aiToolResetRound\(\);/.test(blk) && /aiToolHandler = \(d\) => handleAiToolEvent\(d\);/.test(blk)
          && /aiToolHandler = null;/.test(blk);
      },
      R, repAll(R, '  const release = () => { if (tookOver) aiToolHandler = null; };',
        '  const release = () => { };'));

    // G12 终态两枚举
    hasTeeth('F2 终态两枚举（删掉 result 那一支，成功的工具卡就永远转圈）',
      (s) => {
        const blk = rtvBlock(s);
        return /phase: 'denied', id: rid/.test(blk) && /phase: 'result', id: rid/.test(blk);
      },
      AIX, repAll(AIX, "reqId: rid, phase: 'result', id: rid, ok: !!res.ok,", "reqId: rid, phase: 'done', id: rid, ok: !!res.ok,"));

    // G13 只此一处接管
    hasTeeth('F4 全页唯一接管点（再抄一份接管代码就翻红：那正是踩过的坑）',
      (s) => grepCount(s, 'aiToolHandler = (d) => handleAiToolEvent(d);') === 1,
      R, repAll(R, '    aiToolHandler = (d) => handleAiToolEvent(d);',
        '    aiToolHandler = (d) => handleAiToolEvent(d);\n    aiToolHandler = (d) => handleAiToolEvent(d);'));

    // G14 生成入口走既有桥
    hasTeeth('F5 生成入口走既有桥 + runPageTool（换成新桥名就翻红：那意味着多了一条通道）',
      (s) => /window\.api\.storyboardEnsureDir\(\{ libId: activeLibId, rel: name, adapter: sel\.value \}\)/.test(s),
      R, repAll(R, '? window.api.storyboardEnsureDir({ libId: activeLibId, rel: name, adapter: sel.value })',
        '? window.api.storyboardGenerate({ libId: activeLibId, rel: name, adapter: sel.value })'));

    // G15 成本明示进弹层
    hasTeeth('F7 弹层里呈现 costNote（把成本行写死成空串，用户在界面上就看不到成本说明）',
      (s) => /cost\.textContent = '成本：' \+ String\(\(gen && gen\.costNote\)/.test(s),
      R, repAll(R, "cost.textContent = '成本：' + String((gen && gen.costNote) || '（工具未返回成本说明）');",
        "cost.textContent = '成本：';"));

    // G16 preload 闭集 + 计数（v3.3 REQ #2：143 → 144；v3.5 #4：→ 147；v3.5 需求批：→ 148；摘录批：→ 158）
    hasTeeth('F8/A7 preload 桥闭集三条 + invoke 163（偷偷加一条 bridge 就翻红）',
      (s) => {
        const keys = (codeOnly(s).match(/^\s*storyboard[A-Za-z0-9]*:/gm) || []).map((x) => x.trim().replace(':', '')).sort();
        return grepCount(s, 'ipcRenderer.invoke') === 189
          && JSON.stringify(keys) === JSON.stringify(['storyboardEnsureDir', 'storyboardOpenOutput', 'storyboardOutputs']);
      },
      PRELOAD, repAll(PRELOAD, "storyboardEnsureDir: (args) => ipcRenderer.invoke('storyboard:ensureDir', args),", ''));

    // G17 handle 33
    hasTeeth('A6 main.js handle 计数（改名一条就掉到 32）',
      (s) => grepCount(s, 'ipcMain.handle(') === 38,
      MAIN, repAll(MAIN, "ipcMain.handle('excerpts:list'", "ipcMain.handleX('excerpts:list'"));

    // G18 注册表真值不空转
    hasTeeth('B3 knownToolIds 真值断言不是空转（把它从目录里摘掉就该 FAIL）',
      (arr) => Array.isArray(arr) && arr.indexOf('glean.storyboard_generate') >= 0,
      ids, ids.filter((x) => x !== 'glean.storyboard_generate'));
  }

  /* ==========================================================================
   * H. 自述计数自洽
   * ========================================================================== */
  section('H. 自述计数自洽：TEETH_COUNT 声明 == G 段实际 hasTeeth 调用数 == 段标题颗数');
  {
    const SELF = readSrc('_check_v3_generate.js');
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
      SELF, repAll(SELF, 'TEETH_COUNT: 18', 'TEETH_COUNT: 17'));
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
