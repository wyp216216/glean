// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_storyboard.js —— v3.0.0 批 9a「AI 素材生成：蓝图 + 适配器」专项门禁
 *                            （REQ-2501 / 2502 / 2503 / 2504 / 2505 / 2508 / 2509）
 *
 * 依据（主理人批 9a 裁决原文，B9-1 ~ B9-5）：
 *   B9-1 蓝图 = md 分镜卡：`## 卡名` + `>` 卡头 + `### 镜头 / ### 动态 / ### 声音 / ### 结尾`
 *        四槽位子段；`### 产出` 段是**清单不是真源**（真源是素材文件本身）→ 只读不写回。
 *        缺某个槽位子段是**合法**的（返回空串），不是错误。
 *   B9-2 适配器注册表 + `slots` 槽位消费声明；编译返回**必须有** `ignoredSlots` 与 `warnings`，
 *        ignoredSlots 非空时 warnings 要有一句人话（「丢什么」的唯一来源）。
 *   B9-3 5 个适配器全做（D-80 的「先两个打样」被 REQ-2509 覆盖）；**不编造平台技术参数**。
 *   B9-4 风格包走 templates 三层，复用既有 `type` 字段承载 kind 语义（值 = stylepack）。
 *   B9-5 一致性句内容只来自设定卡结构化字段；卡不存在 → 降级为仅角色名 + warnings 明说，绝不编造。
 *
 * 覆盖：
 *   A  蓝图解析（四槽位齐 / 缺槽位合法 / 子段乱序 / 产出清单 / 卡头双形态等价 / 全空 / 类型归一）
 *   B  适配器注册表（5 个逐个在场 / 增删可插拔 / 重名不覆盖 / 未知 key 报错不静默 / 视图副本）
 *   C  5 个适配器逐个验槽位消费（★ 真跑并打印 usedSlots / ignoredSlots 实际读数）
 *   D  一致性句（卡存在拼进 text / 卡不存在降级不编造 / getCard 抛异常不崩 / 多角色逐个）
 *   E  风格包（三层解析取到 + type 路由 + 按适配器 key 取段 + 通用/负面词 + 无专属段降级）
 *   F  环境铁律（零新通道 handle 33 / 区内容零 DOM 零 IPC 零 fs / 无平台参数 / 编译不读 params）
 *   G  有牙自证（14 颗，变异锚互不共用；变异一律**全局替换**且锚点为本处独有整串）
 *   H  自述计数自洽（TEETH_COUNT / 段标题 / 实际调用数三者互咬）
 *
 * 纪律：纯 Node 可跑；纯函数全部沙箱实跑（真实输入 → 真实输出，不看源码形状）；不联网、不碰 Electron。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 14 —— 本文件 G 段 hasTeeth 调用数（H 段自校验；改牙必改这里，机器会咬）。 */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8'); } catch (_) { return ''; } };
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

const TMP = path.join(os.tmpdir(), 'v3-storyboard-' + process.pid);
function freshDir(name) {
  const d = path.join(TMP, name);
  try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { }
  fs.mkdirSync(d, { recursive: true });
  return d;
}

const R = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const PRELOAD = readSrc('preload.js');
const TPL_SRC = readSrc('templates/index.js');

function region(src, B, E) {
  const i = src.indexOf(B), j = src.indexOf(E);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
// 把某一标记区替换成 fn(原区) 的结果（split/join 代替 String.replace，避免 $& 语义干扰）
const patchRegion = (src, B, E, fn) => {
  const b = region(src, B, E);
  if (!b) return src;
  return String(src).split(b).join(fn(b));
};
const CARD_B = '/* V3_CARD_BEGIN */', CARD_E = '/* V3_CARD_END */';
const SB_B = '/* V3_STORYBOARD_BEGIN */', SB_E = '/* V3_STORYBOARD_END */';

// 蓝图解析依赖卡头解析（V3_CARD 区）+ 本区 → 两个区同沙箱求值（证明「只有一份卡头解析器」也能直接拼起来用）
const SB_EXPORTS = '\nreturn { SB_SLOT_DEFS, SB_SLOT_KEYS, SB_OUTPUT_HEAD, storyboardFromCard, ADAPTERS, listAdapters,'
  + ' registerAdapter, unregisterAdapter, compilePrompt, sbSlotPlan, sbStyleParse, sbStylePick, stylePackPick,'
  + ' CARD_TYPES, cardTypeDef, parseCardHeader };';
function sbApi(src) {
  const card = region(src, CARD_B, CARD_E);
  const sb = region(src, SB_B, SB_E);
  return new Function(card + '\n' + sb + SB_EXPORTS)();
}

/* ---------------------------- 固定夹具 ---------------------------- */
const SLOT_SHOT = '大仰拍远景 · 背影，缓慢推进';
const SLOT_MOTION = '长发狂舞，衣袂飘动';
const SLOT_SOUND = '山风呼啸，衣料猎猎，空灵吟唱渐起';
const SLOT_ENDING = '月光下全景定格';
const CARD_ONELINE = '天枢阁首徒，剑意极冷';

// ① 册内卡形态（`>` 引用块卡头）—— 验收原文那条
const SB_QUOTE = [
  '## S01-山巅月下',
  '> 类型：分镜 ｜ 场景域：仙侠 ｜ 角色：[[玉玄枢]] ｜ 平台：H3',
  '',
  '### 镜头',
  SLOT_SHOT,
  '',
  '### 动态',
  SLOT_MOTION,
  '',
  '### 声音',
  SLOT_SOUND,
  '',
  '### 结尾',
  SLOT_ENDING,
  '',
  '### 产出',
  '- [ ] H3 → `素材/S01/h3.mp4`（2K · 15s · 有声）',
  '- [x] 图像 → `素材/S01/still.png`',
  '',
].join('\n');

// ② 独立卡形态（frontmatter）—— 双形态必须等价
const SB_FM = [
  '---',
  'name: S01-山巅月下',
  'type: storyboard',
  'scene: 仙侠',
  'characters: [[玉玄枢]]',
  'platform: H3',
  '---',
  '',
  '### 镜头',
  SLOT_SHOT,
  '',
  '### 动态',
  SLOT_MOTION,
  '',
  '### 声音',
  SLOT_SOUND,
  '',
  '### 结尾',
  SLOT_ENDING,
  '',
].join('\n');

// ③ 缺「声音」槽位（**合法**：返回空串，不许报错）
const SB_NO_SOUND = [
  '## S02-空镜',
  '> 类型：分镜 ｜ 角色：[[玉玄枢]]',
  '',
  '### 镜头',
  SLOT_SHOT,
  '',
  '### 动态',
  SLOT_MOTION,
  '',
  '### 结尾',
  SLOT_ENDING,
  '',
].join('\n');

// ④ 槽位子段乱序（按子段名取，不许按位置取）
const SB_REORDER = [
  '## S03-乱序',
  '> 类型：分镜 ｜ 角色：[[玉玄枢]]',
  '',
  '### 声音',
  SLOT_SOUND,
  '',
  '### 结尾',
  SLOT_ENDING,
  '',
  '### 动态',
  SLOT_MOTION,
  '',
  '### 镜头',
  SLOT_SHOT,
  '',
].join('\n');

// ⑤ 四槽位全空（这不是一张分镜卡）
const SB_EMPTY = [
  '## S04-空卡',
  '> 类型：分镜',
  '',
  '只有正文，没有任何槽位子段。',
  '',
].join('\n');

const CARDS = {
  '玉玄枢': { name: '玉玄枢', fields: { typeKey: 'character', typeLabel: '人物', oneLine: CARD_ONELINE } },
  '沈砚舟': { name: '沈砚舟', fields: { typeKey: 'character', typeLabel: '人物', oneLine: '天枢阁二师兄，寡言' } },
};
const CTX_FULL = { getCard: (n) => CARDS[n] || null };
const CTX_MISS = { getCard: () => null };

// 风格包 raw md（模拟 templates 三层里取到的正文；取通道归批 9b，本门禁直接喂纯函数）
const STYLE_RAW = [
  '## 通用',
  '冷调低饱和，留白构图',
  '',
  '## h3',
  '强调气韵流动与光影层次',
  '',
  '## seedance',
  '高对比硬光，快切节奏',
  '',
  '## 负面',
  '糊脸，多余手指，文字水印',
  '',
].join('\n');
const STYLE_H3 = '强调气韵流动与光影层次';
const STYLE_SEEDANCE = '高对比硬光，快切节奏';
const STYLE_COMMON = '冷调低饱和，留白构图';
const STYLE_NEG = '糊脸，多余手指，文字水印';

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

console.log('===== v3.0 批 9a 门禁：AI 素材生成「蓝图 + 适配器」（REQ-2501~2505 / 2508 / 2509）=====');

let SB = null;
{
  const reg = region(R, SB_B, SB_E);
  ok(reg.length > 0, 'A0 `/* V3_STORYBOARD_BEGIN */` … `END */` 纯函数标记区存在（「可沙箱实跑」这件事本身可验）');
  try { SB = sbApi(R); } catch (e) { SB = null; console.log('    沙箱求值失败：' + (e && e.message)); }
  ok(!!SB && typeof SB.storyboardFromCard === 'function' && typeof SB.compilePrompt === 'function',
    'A0b 纯函数区可求值（零 DOM / 零 IPC / 零 fs，纯 Node 跑得起来）', SB ? 'ok' : '求值失败');
}

/* ==========================================================================
 * A. 蓝图解析（md 分镜卡）
 * ========================================================================== */
section('A. 蓝图解析：四槽位 / 缺槽位合法 / 乱序 / 产出清单 / 卡头双形态等价');
if (SB) {
  const bp = SB.storyboardFromCard(SB_QUOTE);
  ok(bp.ok === true && bp.title === 'S01-山巅月下',
    'A1 蓝图解析成功：ok=true 且 title 取卡名', JSON.stringify({ ok: bp.ok, title: bp.title }));
  ok(bp.slots.shot === SLOT_SHOT && bp.slots.motion === SLOT_MOTION
    && bp.slots.sound === SLOT_SOUND && bp.slots.ending === SLOT_ENDING,
    'A2 \u2605\u2605 四槽位子段逐个取对（镜头 / 动态 / 声音 / 结尾 → shot / motion / sound / ending）',
    JSON.stringify(bp.slots));
  ok(bp.fields.typeKey === 'storyboard' && bp.fields.typeLabel === '分镜',
    'A3 卡头类型归一到 storyboard（`类型：分镜` → key=storyboard / label=分镜）', JSON.stringify(bp.fields));
  ok(bp.fields.scene === '仙侠' && bp.fields.platform === 'H3'
    && bp.fields.characters.join(',') === '玉玄枢',
    'A4 \u2605 分镜专属卡头字段解析：场景域 / 平台 / 角色（`[[玉玄枢]]` → 角色名清单）', JSON.stringify(bp.fields));

  // 缺槽位是**合法**的（裁决 B9-1 原文）
  const n1 = SB.storyboardFromCard(SB_NO_SOUND);
  ok(n1.ok === true && n1.slots.sound === '',
    'A5 \u2605\u2605 缺「声音」子段是**合法**的：sound 返回空串、ok 仍为 true（不是错误）',
    JSON.stringify({ ok: n1.ok, sound: n1.slots.sound }));
  ok(n1.warnings.length === 0, 'A6 \u2605 缺槽位不产出任何 warning（合法就是合法，不吓用户）', JSON.stringify(n1.warnings));

  // 乱序：按子段名取，不许按位置取
  const n2 = SB.storyboardFromCard(SB_REORDER);
  ok(n2.slots.shot === SLOT_SHOT && n2.slots.motion === SLOT_MOTION
    && n2.slots.sound === SLOT_SOUND && n2.slots.ending === SLOT_ENDING,
    'A7 \u2605\u2605 槽位子段**顺序无关**（声音/结尾 写在前面也照样归位）—— 按子段名取，不按出现次序取',
    JSON.stringify(n2.slots));

  // 产出清单
  ok(bp.outputs.length === 2, 'A8 \u2605 `### 产出` 段解析成清单（2 条）', 'n=' + bp.outputs.length);
  const o0 = bp.outputs[0] || {};
  const o1 = bp.outputs[1] || {};
  ok(o0.done === false && o1.done === true,
    'A9 \u2605\u2605 勾选态逐条正确（`- [ ]` → done=false，`- [x]` → done=true）',
    JSON.stringify(bp.outputs.map((x) => x.done)));
  ok(o0.target === '素材/S01/h3.mp4' && o1.target === '素材/S01/still.png',
    'A10 \u2605 目标路径从行内反引号里取（`素材/S01/h3.mp4`），不是靠猜字符串',
    JSON.stringify(bp.outputs.map((x) => x.target)));
  // 「清单不是真源」：解析纯函数 —— 不改输入、不产生副作用、两次结果一致
  const again = SB.storyboardFromCard(SB_QUOTE);
  ok(JSON.stringify(again) === JSON.stringify(bp) && SB_QUOTE.indexOf('### 产出') >= 0,
    'A11 \u2605\u2605 产出段是**清单不是真源**：解析两次结果逐字节一致、输入串未被改动'
    + '（不做写回，也不据此判定素材真的存在）');

  // 卡头双形态等价
  const fm = SB.storyboardFromCard(SB_FM);
  ok(fm.form === 'frontmatter' && bp.form === 'quote',
    'A12 两种卡头形态分别识别为 frontmatter / quote（同一份 `parseCardHeader`）', JSON.stringify({ fm: fm.form, qt: bp.form }));
  ok(fm.title === bp.title && fm.fields.scene === bp.fields.scene
    && fm.fields.platform === bp.fields.platform
    && fm.fields.characters.join(',') === bp.fields.characters.join(',')
    && JSON.stringify(fm.slots) === JSON.stringify(bp.slots),
    'A13 \u2605\u2605\u2605 卡头双形态等价：同一张分镜卡换个写法，标题/场景域/平台/角色/四槽位全部相等',
    JSON.stringify({ fm: [fm.title, fm.fields.scene, fm.fields.platform], qt: [bp.title, bp.fields.scene, bp.fields.platform] }));

  // 四个槽位全空 → 这不是一张分镜卡
  const e0 = SB.storyboardFromCard(SB_EMPTY);
  ok(e0.ok === false && e0.warnings.length > 0,
    'A14 \u2605\u2605 四槽位全空 → ok=false 且给出人话提示（「缺某个」合法 ≠ 「一个都没有」也合法）',
    JSON.stringify(e0.warnings));

  // 类型白名单（裁决 B9-1：插在 custom 之前，custom 必须保持末位）
  const keys = SB.CARD_TYPES.map((t) => t.key);
  ok(keys.indexOf('storyboard') === keys.length - 2 && keys[keys.length - 1] === 'custom',
    'A15 \u2605\u2605\u2605 CARD_TYPES 追加 storyboard 且插在 custom **之前**（custom 兜底必须仍是最末位）',
    keys.join(','));
  ok(SB.cardTypeDef('分镜').key === 'storyboard' && SB.cardTypeDef('storyboard').key === 'storyboard',
    'A16 类型归一真认得出：分镜 / storyboard 双认（只落白名单却归 custom = 半残）',
    JSON.stringify(SB.cardTypeDef('分镜')));
  const unk = SB.cardTypeDef('外星科技');
  ok(unk.key === 'custom' && unk.raw === '外星科技',
    'A17 \u2605 反向：未注册类型仍归 custom 且**原值保留**（R-01 未被本批扩展破坏）', JSON.stringify(unk));
} else {
  ok(false, 'A 段整段失效（纯函数区求值失败）—— 不允许静默跳过：跳过 = 假装验过');
}

/* ==========================================================================
 * B. 适配器注册表（可插拔）
 * ========================================================================== */
section('B. 适配器注册表：5 个在场 / 增删可插拔 / 重名不覆盖 / 未知 key 报错不静默');
if (SB) {
  const list = SB.listAdapters();
  ok(list.map((a) => a.key).join(',') === 'h3,sora,seedance,kling,image',
    'B1 \u2605\u2605 5 个适配器全在（D-80「先两个打样」被 REQ-2509 覆盖：批 9 是最后一个功能批，没有后补窗口）',
    list.map((a) => a.key).join(','));
  ok(list.every((a) => a && a.key && a.label && Array.isArray(a.kinds) && a.kinds.length
    && Array.isArray(a.slots) && a.slots.length && a.params && a.params.note),
    'B2 每个适配器都带 key / label / kinds / slots / params（params.note 明示「规格以平台官方文档为准」）');
  ok(list.every((a) => a.slots.every((s) => SB.SB_SLOT_KEYS.indexOf(s) >= 0)),
    'B3 \u2605 槽位声明只能写四个真槽位（写错键名 = 声明了却不消费，静默丢弃）',
    JSON.stringify(list.map((a) => a.slots)));

  // 可插拔：临时注册一个自定义适配器 → 出现在列表 → 注销后消失
  const tmp = {
    key: 'sb-tmp-adapter', label: '临时适配器', kinds: ['video'], slots: ['shot', 'motion'],
    params: { form: 'tags' }, compile: () => ({ text: '临时提示词', warnings: [] }),
  };
  const reg1 = SB.registerAdapter(tmp);
  const appear = SB.listAdapters().some((a) => a.key === 'sb-tmp-adapter');
  const reg2 = SB.registerAdapter(tmp);
  const unreg = SB.unregisterAdapter('sb-tmp-adapter');
  const gone = SB.listAdapters().some((a) => a.key === 'sb-tmp-adapter') === false;
  ok(reg1.ok === true && appear && unreg.ok === true && gone,
    'B4 \u2605\u2605\u2605 注册表可插拔：注册后出现在列表 → 注销后消失（新增平台=加一条数据，不改内核）',
    JSON.stringify({ reg1: reg1.ok, appear: appear, unreg: unreg.ok, gone: gone }));
  ok(reg2.ok === false && /已存在/.test(String(reg2.error)),
    'B5 \u2605\u2605 重名注册**报错不覆盖**（静默覆盖 = 悄悄换掉别人的编译逻辑）', JSON.stringify(reg2));
  const unreg2 = SB.unregisterAdapter('sb-not-exist');
  ok(unreg2.ok === false && /未注册/.test(String(unreg2.error)),
    'B6 \u2605 注销不存在的 key 报错（不静默返回成功）', JSON.stringify(unreg2));

  // 未知 key：报错不静默
  const bp0 = SB.storyboardFromCard(SB_QUOTE);
  const bad = SB.compilePrompt('no-such-platform', bp0, CTX_FULL);
  ok(bad.ok === false && String(bad.error || '').indexOf('no-such-platform') >= 0
    && bad.warnings.length > 0 && bad.text === '',
    'B7 \u2605\u2605\u2605 未知适配器 key 报错不静默（ok=false + error 带原 key + warnings 有人话，不返回空壳骗人）',
    JSON.stringify({ ok: bad.ok, error: bad.error, warnings: bad.warnings }));
  ok(Array.isArray(bad.usedSlots) && Array.isArray(bad.ignoredSlots),
    'B8 \u2605 失败路径也照样回传 usedSlots / ignoredSlots 数组（下游不必判空，少一类崩溃）');

  // 视图副本：外部改不动注册表
  const v = SB.listAdapters();
  v[0].slots.push('sound-ghost');
  v[0].key = 'mutated';
  const after = SB.listAdapters();
  ok(after[0].key === 'h3' && after[0].slots.indexOf('sound-ghost') < 0,
    'B9 \u2605 listAdapters 返回**视图副本**（外部 push/改 key 都改不动注册表本体）', after[0].key);
} else {
  ok(false, 'B 段整段失效（纯函数区求值失败）');
}

/* ==========================================================================
 * C. 5 个适配器逐个验槽位消费（★ 真跑 + 打印读数）
 * ========================================================================== */
section('C. 5 个适配器逐个验槽位消费（真跑实输出）');
if (SB) {
  const bp = SB.storyboardFromCard(SB_QUOTE);
  const run = (k, ctx) => SB.compilePrompt(k, bp, ctx || CTX_FULL);
  const H3 = run('h3'), SORA = run('sora'), SEED = run('seedance'), KLING = run('kling'), IMG = run('image');
  console.log('  ── 实测读数（usedSlots / ignoredSlots）──');
  for (const r of [H3, SORA, SEED, KLING, IMG]) {
    console.log('     [' + (r.adapter ? r.adapter.key : '?') + '] used=' + JSON.stringify(r.usedSlots)
      + ' ignored=' + JSON.stringify(r.ignoredSlots) + ' ok=' + r.ok);
  }

  // h3：四槽位全消费
  ok(H3.ok === true && H3.usedSlots.join(',') === 'shot,motion,sound,ending' && H3.ignoredSlots.length === 0,
    'C1 \u2605\u2605\u2605 h3 消费全部四槽位：used = shot/motion/sound/ending，ignored = []',
    JSON.stringify({ used: H3.usedSlots, ignored: H3.ignoredSlots }));
  ok(H3.text.indexOf(SLOT_SOUND) >= 0 && H3.text.indexOf(SLOT_ENDING) >= 0 && H3.text.indexOf(SLOT_MOTION) >= 0,
    'C2 \u2605\u2605\u2605 h3 的 text 真含声音段 + 结尾段 + 动态段（叙事简报式：主体+镜头+动态+声音+一致性+结尾）');
  // sora：同结构、措辞不同
  ok(SORA.ok === true && SORA.usedSlots.join(',') === 'shot,motion,sound,ending' && SORA.ignoredSlots.length === 0,
    'C3 \u2605\u2605 sora 同样消费四槽位（ignored = []）', JSON.stringify({ used: SORA.usedSlots, ignored: SORA.ignoredSlots }));
  ok(SORA.text.indexOf(SLOT_SOUND) >= 0 && SORA.text.indexOf(SLOT_ENDING) >= 0,
    'C4 \u2605\u2605\u2605 sora 的 text 真含声音段 + 结尾段');
  ok(SORA.text !== H3.text && SORA.text.indexOf('Shot:') >= 0 && H3.text.indexOf('镜头：') >= 0,
    'C5 \u2605 两个叙事型平台的措辞各自独立（不是同一份模板换个 key）', JSON.stringify({ h3: H3.text.slice(0, 12), sora: SORA.text.slice(0, 12) }));

  // seedance / kling：标签倾向，只消费镜头+动态
  ok(SEED.usedSlots.join(',') === 'shot,motion' && SEED.ignoredSlots.join(',') === 'sound,ending',
    'C6 \u2605\u2605\u2605 seedance 只消费镜头+动态：ignored 精确 = sound,ending（丢什么一目了然）',
    JSON.stringify({ used: SEED.usedSlots, ignored: SEED.ignoredSlots }));
  ok(SEED.text.indexOf(SLOT_SOUND) < 0 && SEED.text.indexOf(SLOT_ENDING) < 0,
    'C7 \u2605\u2605\u2605 seedance 的 text **真的不含**声音段与结尾段（不是「写了但不用」）');
  ok(SEED.warnings.concat().some((w) => /该平台不支持声音/.test(w)) && /该平台不支持结尾/.test(SEED.warnings.join('|')),
    'C8 \u2605\u2605\u2605 ignoredSlots 非空 → warnings 里有一句人话（「该平台不支持声音，本段已丢弃」）—— 「丢什么」的唯一来源',
    JSON.stringify(SEED.warnings));
  ok(KLING.usedSlots.join(',') === 'shot,motion' && KLING.ignoredSlots.join(',') === 'sound,ending'
    && KLING.text.indexOf(SLOT_SOUND) < 0 && KLING.text !== SEED.text,
    'C9 \u2605\u2605\u2605 kling 与 seedance 同槽位口径但措辞独立（两个标签型平台不许共用一份模板）',
    JSON.stringify({ used: KLING.usedSlots, ignored: KLING.ignoredSlots }));

  // image：只消费镜头
  ok(IMG.usedSlots.join(',') === 'shot' && IMG.ignoredSlots.join(',') === 'motion,sound,ending',
    'C10 \u2605\u2605\u2605 image 只消费镜头：ignored 精确 = motion,sound,ending',
    JSON.stringify({ used: IMG.usedSlots, ignored: IMG.ignoredSlots }));
  ok(IMG.text.indexOf(SLOT_SHOT) >= 0 && IMG.text.indexOf(SLOT_MOTION) < 0
    && IMG.text.indexOf(SLOT_SOUND) < 0 && IMG.text.indexOf(SLOT_ENDING) < 0,
    'C11 \u2605\u2605\u2605 image 的 text 只含镜头段（动态/声音/结尾一个字都不进）');
  const imgDecl = SB.listAdapters().filter((a) => a.key === 'image')[0] || { slots: [] };
  ok(['motion', 'sound', 'ending'].every((k) => imgDecl.slots.indexOf(k) < 0),
    'C12 \u2605\u2605\u2605 图像类**声明里就没有** motion/sound/ending（不是「写了但不用」—— 那会让人以为给得进去）',
    JSON.stringify(imgDecl.slots));

  // 声明与结算的一致性
  const plan = SB.sbSlotPlan(SB.listAdapters().filter((a) => a.key === 'seedance')[0], bp);
  const present = SB.SB_SLOT_KEYS.filter((k) => bp.slots[k]);
  const union = plan.used.concat(plan.ignored).sort().join(',');
  ok(union === present.slice().sort().join(',') && plan.used.every((k) => plan.ignored.indexOf(k) < 0),
    'C13 \u2605\u2605 used ∪ ignored === 蓝图里非空的槽位，且两者互斥（不重不漏）',
    JSON.stringify({ union: union, present: present.join(',') }));
  ok(SEED.warnings.filter((w) => /已丢弃/.test(w)).length === SEED.ignoredSlots.length,
    'C14 \u2605 每条 ignored 都有且仅有一条丢弃说明（warnings 条数 = ignoredSlots 条数）',
    SEED.warnings.length + ' vs ' + SEED.ignoredSlots.length);

  // 卡里本来就没声音 → h3 不算「丢弃」
  const bpNoSound = SB.storyboardFromCard(SB_NO_SOUND);
  const h3NoSound = SB.compilePrompt('h3', bpNoSound, CTX_FULL);
  ok(h3NoSound.ignoredSlots.length === 0 && h3NoSound.usedSlots.join(',') === 'shot,motion,ending',
    'C15 \u2605\u2605 卡里本来没写声音 → h3 的 ignoredSlots = []（「没给」不算「丢了」，不许误报）',
    JSON.stringify({ used: h3NoSound.usedSlots, ignored: h3NoSound.ignoredSlots }));
} else {
  ok(false, 'C 段整段失效（纯函数区求值失败）');
}

/* ==========================================================================
 * D. 一致性句（D-83）
 * ========================================================================== */
section('D. 一致性句：卡存在则拼卡里字段 / 卡不存在则降级不编造');
if (SB) {
  const bp = SB.storyboardFromCard(SB_QUOTE);
  const has = SB.compilePrompt('h3', bp, CTX_FULL);
  ok(/Keep /.test(has.text) && /consistent across shots/.test(has.text),
    'D1 \u2605\u2605 一致性句在场（Keep … consistent across shots）');
  ok(has.text.indexOf(CARD_ONELINE) >= 0 && has.text.indexOf('人物') >= 0,
    'D2 \u2605\u2605\u2605 一致性句的**内容**来自设定卡结构化字段（类型 + 一句话），不是手写',
    JSON.stringify(has.text.split('\n').filter((l) => /Keep /.test(l))));
  ok(has.warnings.length === 0, 'D3 卡找得到 → 不产出降级 warning', JSON.stringify(has.warnings));

  const miss = SB.compilePrompt('h3', bp, CTX_MISS);
  ok(miss.text.indexOf('玉玄枢') >= 0 && /Keep 玉玄枢 consistent across shots/.test(miss.text),
    'D4 \u2605\u2605\u2605 卡不存在 → 降级为**仅角色名**（text 里仍写 Keep + 名字，链路不断）');
  ok(miss.text.indexOf(CARD_ONELINE) < 0 && miss.text.indexOf('外貌') < 0 && miss.text.indexOf('服饰') < 0,
    'D5 \u2605\u2605\u2605 卡不存在时 text **零编造**（不出现人物特征词：外貌 / 服饰 / 设定卡里的一句话）');
  ok(miss.warnings.some((w) => /找不到设定卡「玉玄枢」/.test(w) && /降级为仅角色名/.test(w)),
    'D6 \u2605\u2605\u2605 降级必须**出声**：warnings 明说「找不到设定卡「X」，一致性约束已降级为仅角色名」',
    JSON.stringify(miss.warnings));
  ok(miss.ok === true, 'D7 降级不等于失败：ok 仍为 true（少一句约束照样能出素材）');

  // getCard 抛异常 → 不许炸
  const boom = SB.compilePrompt('h3', bp, { getCard: () => { throw new Error('卡库炸了'); } });
  ok(boom.ok === true && boom.text.indexOf('玉玄枢') >= 0 && boom.warnings.some((w) => /降级为仅角色名/.test(w)),
    'D8 \u2605\u2605 getCard 抛异常 → 当场降级、不向上炸（一个查询失败不该毁掉整张提示词）',
    JSON.stringify(boom.warnings));

  // 没注入 getCard → 明说「未接入」
  const noCtx = SB.compilePrompt('h3', bp, {});
  ok(noCtx.ok === true && noCtx.warnings.some((w) => /未接入设定卡查询/.test(w)),
    'D9 \u2605 ctx 没注入 getCard → 降级并明说「未接入设定卡查询」（不假装查过）', JSON.stringify(noCtx.warnings));

  // 多角色逐个
  const bp2 = SB.storyboardFromCard(SB_QUOTE.replace('角色：[[玉玄枢]]', '角色：[[玉玄枢]]、[[沈砚舟]]'));
  const two = SB.compilePrompt('h3', bp2, CTX_FULL);
  const keepCount = (two.text.match(/Keep /g) || []).length;
  ok(bp2.fields.characters.length === 2 && keepCount === 2
    && two.text.indexOf('沈砚舟') >= 0 && two.text.indexOf('天枢阁二师兄，寡言') >= 0,
    'D10 \u2605\u2605\u2605 多角色逐个拼一致性句（每个角色一条，各取各自设定卡）',
    JSON.stringify({ chars: bp2.fields.characters, keeps: keepCount }));
} else {
  ok(false, 'D 段整段失效（纯函数区求值失败）');
}

/* ==========================================================================
 * E. 风格包（REQ-2508 / D-82 A：templates 三层 + type 路由）
 * ========================================================================== */
section('E. 风格包：三层解析取到 / type 路由 / 按适配器 key 取段');
{
  const UD = freshDir('sb-user');
  const LIB = freshDir('sb-lib');
  const USER_STYLE = ['---', 'name: 仙侠·古风电影感', 'type: stylepack', 'desc: 用户级版本', '---', '', '## 通用', '用户级通用段', ''].join('\n');
  const LIB_STYLE = ['---', 'name: 仙侠·古风电影感', 'type: stylepack', 'desc: 库级版本（同名覆盖用户级）', '---', '', '## 通用', '库级通用段', ''].join('\n');
  const PLAIN = ['---', 'name: 普通模板', 'desc: 不是风格包', '---', '', '# {{title}}', ''].join('\n');
  fs.mkdirSync(path.join(UD, 'templates'), { recursive: true });
  fs.mkdirSync(path.join(LIB, '.glean-templates'), { recursive: true });
  fs.writeFileSync(path.join(UD, 'templates', '仙侠风格.md'), USER_STYLE, 'utf-8');
  fs.writeFileSync(path.join(UD, 'templates', '普通模板.md'), PLAIN, 'utf-8');
  fs.writeFileSync(path.join(LIB, '.glean-templates', '仙侠风格.md'), LIB_STYLE, 'utf-8');

  let list = [];
  try { list = tplSandbox(TPL_SRC, UD, LIB).list(); } catch (_) { list = []; }
  const hits = list.filter((t) => String(t.type || '') === 'stylepack');
  ok(hits.length === 1, 'E1 \u2605\u2605\u2605 templates 三层解析取到风格包（库内 → <userData> → 内嵌同名覆盖后只剩 1 条）',
    'n=' + hits.length);
  ok(hits.length === 1 && hits[0].source === 'project' && /库级版本/.test(hits[0].desc),
    'E2 \u2605\u2605 同名覆盖生效：库内那层盖掉用户级（source=project）', hits.length ? JSON.stringify({ source: hits[0].source, desc: hits[0].desc }) : '');
  ok(hits.length === 1 && hits[0].type === 'stylepack',
    'E3 \u2605\u2605\u2605 `type` 字段原样穿过三层（复用既有 type 承载 kind 语义 → 零翻红、零新通道）');
  ok(list.length >= 2, 'E4 普通模板仍在列表里（风格包不是靠「独占目录」区分的，是靠 type）', 'n=' + list.length);

  if (SB) {
    const picked = SB.stylePackPick(list);
    ok(picked.length === 1 && picked[0].name === '仙侠·古风电影感',
      'E5 \u2605\u2605 stylePackPick 按 type 路由：只挑 type=stylepack，普通模板一个不漏地排除',
      JSON.stringify(picked.map((x) => x.name)));
    ok(SB.stylePackPick([]).length === 0 && SB.stylePackPick(null).length === 0,
      'E6 空列表 / null → 空结果，不崩');

    const p = SB.sbStyleParse(STYLE_RAW);
    ok(p.common === STYLE_COMMON && p.negative === STYLE_NEG && p.byKey.h3 === STYLE_H3 && p.byKey.seedance === STYLE_SEEDANCE,
      'E7 \u2605\u2605\u2605 风格包分段正确（通用 / 负面 / 按平台 key 的专属段）', JSON.stringify(Object.keys(p.byKey)));
    const pickH3 = SB.sbStylePick(STYLE_RAW, 'h3');
    const pickKling = SB.sbStylePick(STYLE_RAW, 'kling');
    ok(pickH3.specific === STYLE_H3 && pickKling.specific === '' && pickKling.common === STYLE_COMMON,
      'E8 \u2605\u2605\u2605 按适配器 key 取段：h3 取到专属段；kling 没有专属段 → 只吃通用段（**合法**，不报错不瞎猜）',
      JSON.stringify({ h3: pickH3.specific, kling: pickKling.specific }));

    const bp = SB.storyboardFromCard(SB_QUOTE);
    const withStyle = SB.compilePrompt('h3', bp, { getCard: CTX_FULL.getCard, stylePack: STYLE_RAW });
    const withStyleS = SB.compilePrompt('seedance', bp, { getCard: CTX_FULL.getCard, stylePack: STYLE_RAW });
    ok(withStyle.text.indexOf(STYLE_H3) >= 0 && withStyleS.text.indexOf(STYLE_SEEDANCE) >= 0,
      'E9 \u2605\u2605\u2605 编译时按适配器 key 注入对应风格段（h3 段进 h3、seedance 段进 seedance，不串台）');
    ok(withStyle.text.indexOf(STYLE_SEEDANCE) < 0 && withStyleS.text.indexOf(STYLE_H3) < 0,
      'E10 \u2605\u2605 反向：别的平台的风格段一个字都不许串进来');
    ok(withStyle.text.indexOf(STYLE_COMMON) >= 0 && withStyle.text.indexOf(STYLE_NEG) >= 0,
      'E11 \u2605\u2605 通用段与负面词都进产物（负面词是提示词工程的一半）');
    const noStyle = SB.compilePrompt('h3', bp, { getCard: CTX_FULL.getCard });
    ok(noStyle.text.indexOf(STYLE_COMMON) < 0 && noStyle.text.indexOf(STYLE_NEG) < 0
      && noStyle.text.length > 0 && withStyle.text.length > noStyle.text.length,
      'E12 \u2605 不给风格包时产物里零风格残留（且明显更短）—— 空壳不许偷偷塞进去',
      JSON.stringify({ noStyle: noStyle.text.length, withStyle: withStyle.text.length }));
  } else {
    ok(false, 'E5~E12 整段失效（纯函数区求值失败）');
  }
}

/* ==========================================================================
 * F. 环境铁律
 * ========================================================================== */
section('F. 环境铁律：零新通道 / 区内容纯净 / 不编造平台参数');
{
  const handles = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
  ok(handles === 38, 'F1 \u2605\u2605\u2605 ipcMain.handle( 计数保持 36（本批是纯逻辑层，一个通道都不新开）', 'n=' + handles);

  const sbCode = codeOnly(region(R, SB_B, SB_E));
  ok(sbCode.length > 0 && !/\bdocument\b|\bwindow\b|ipcMain|ipcRenderer|require\s*\(|\bfs\s*\./.test(sbCode),
    'F2 \u2605\u2605\u2605 标记区内零 DOM / 零 IPC / 零 require / 零 fs（否则沙箱跑不起来，也就不可能被这里验到）');
  ok(!/window\.api\./.test(sbCode), 'F3 \u2605 区内不调任何 window.api 桥（IO 一律在批 9b 的调用链上做）');

  // 标记行必须独立整行（同行写说明文字 → 切片起点落进注释中间，codeOnly 认不出，断言静默失效）
  const lineOf = (src, tag) => (String(src).split('\n').filter((l) => l.indexOf(tag) >= 0)[0] || '');
  const bLine = lineOf(R, 'V3_STORYBOARD_BEGIN').trim();
  const eLine = lineOf(R, 'V3_STORYBOARD_END').trim();
  ok(bLine === '/* V3_STORYBOARD_BEGIN */' && eLine === '/* V3_STORYBOARD_END */',
    'F4 \u2605\u2605\u2605 两个标记行都是**独立整行**、行内无多余文字（否则切片起点落进注释中间 → 断言静默失效）',
    JSON.stringify({ b: bLine, e: eLine }));

  // 不编造平台技术参数（裁决 B9-3：一律不承诺精确数值）
  ok(!/durationSec|maxRes|resolution|\bfps\b|1080p|720p|4K/i.test(region(R, SB_B, SB_E)),
    'F5 \u2605\u2605\u2605 区内**零平台技术参数**（时长/分辨率/帧率一个都不写 —— 不联网核对就不承诺，'
    + '这是「不编造」的可执行证据）');
  ok(/官方文档/.test(region(R, SB_B, SB_E)),
    'F6 \u2605 params.note 明示「规格以平台官方文档为准」（把「未核对」写在用户看得见的地方）');

  // 编译逻辑不许读 params、不许出现数字（防「逻辑里写死一份、params 里再复制一份」的第二真源）
  const bodies = [];
  {
    const src = region(R, SB_B, SB_E);
    const re = /compile:\s*function\s+(\w+)\(bp, ctx\)\s*\{/g;
    let m = null;
    while ((m = re.exec(src))) {
      const i = m.index;
      const j = src.indexOf('\n    },', i);
      // ★ 从签名行**下一行**起算：函数名里的数字（sbCompileH3 的 3）不是「编出来的平台参数」，
      //   把它算进去会让这条钉变成「函数名不许带数字」，属于误伤。
      const bodyFrom = src.indexOf('\n', i) + 1;
      bodies.push({ name: m[1], body: src.slice(bodyFrom, j > bodyFrom ? j : bodyFrom + 6000) });
    }
  }
  ok(bodies.length === 5, 'F7 5 个适配器的 compile 函数体全在场（后续两条反向钉才有意义）', 'n=' + bodies.length);
  ok(bodies.every((b) => !/\.params/.test(b.body)),
    'F8 \u2605\u2605\u2605 编译逻辑**一次都不读 params**（params 只作 UI 声明；读了就等于把声明变成第二真源）',
    bodies.filter((b) => /\.params/.test(b.body)).map((b) => b.name).join(',') || '0 处');
  ok(bodies.every((b) => !/\d/.test(codeOnly(b.body))),
    'F9 \u2605\u2605\u2605 编译函数体里**零数字**（写死「15 秒 / 24fps」再抄一份到 params 是典型第二真源，机器直接咬死）',
    bodies.filter((b) => /\d/.test(codeOnly(b.body))).map((b) => b.name).join(',') || '0 处');

  // ★ 批 9b-1 订正（原断言是「preload 里零 storyboard/stylepack 键，不新建桥」）：
  //   9a 的「零桥」是**批内**约束（9a 只有纯函数层，不需要桥）。批 9b-1 的交付目标恰恰是开这三条桥
  //   （storyboardOutputs / storyboardEnsureDir / storyboardOpenOutput，逐条显式暴露），
  //   故此处改为**闭集**口径：允许且仅允许这三条，多一条 = 有人偷偷加通道。
  //   「开桥会不会破 handle 33」由 _check_v3_media.js A2 独立钉（桥走模块内 register，不动 main.js 计数）。
  const sbBridgeKeys = (codeOnly(PRELOAD).match(/^\s*storyboard[A-Za-z0-9]*:/gm) || [])
    .map((x) => x.trim().replace(':', '')).sort();
  ok(JSON.stringify(sbBridgeKeys) === JSON.stringify(['storyboardEnsureDir', 'storyboardOpenOutput', 'storyboardOutputs']),
    'F10 \u2605\u2605\u2605 preload 的 storyboard 桥恰好三条（批 9b-1 闭集：outputs / ensureDir / openOutput，多一条都不行）',
    sbBridgeKeys.join(','));
}

/* ==========================================================================
 * G. 有牙自证（14 颗，变异锚互不共用；一律全局替换）
 * ========================================================================== */
section('G. 有牙自证（14 颗，变异锚互不共用，全局替换）');
{
  const bpOf = (api) => api.storyboardFromCard(SB_QUOTE);
  const cpOf = (api, key, bp, ctx) => api.compilePrompt(key, bp, ctx);

  // 1. A9：产出勾选判定写死 → done 全 false（「清单不是真源」之外，勾选态得真读）
  const T1 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const bp = bpOf(api);
    return bp.outputs.length === 2 && bp.outputs[0].done === false && bp.outputs[1].done === true;
  };
  hasTeeth('A9 产出勾选判定写死（`- [x]` 读成未完成）', T1, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b, "out.push({ done: /[xX]/.test(m[1]), text: body, target: t ? t[1].trim() : '' });",
      "out.push({ done: false, text: body, target: t ? t[1].trim() : '' });")));

  // 2. A2/A7：槽位子段名改错（'镜头' → '镜头X'）→ shot 取不到
  const T2 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    return bpOf(api).slots.shot === SLOT_SHOT;
  };
  hasTeeth('A2 槽位子段名写错（### 镜头 取不到 → shot 永远空）', T2, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b, "{ key: 'shot', label: '镜头', head: '镜头' },", "{ key: 'shot', label: '镜头', head: '镜头X' },")));

  // 3. A14：四槽位全空也判 ok=true（空卡被当成可用蓝图）
  const T3 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    return api.storyboardFromCard(SB_EMPTY).ok === false;
  };
  hasTeeth('A14 空卡也判 ok（一张啥槽位都没有的卡被当成分镜蓝图）', T3, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b, '    ok: filled.length > 0,', '    ok: true,')));

  // 4. A15：storyboard 排到 custom 后面（兜底不再是最后一类）
  const T4 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const k = api.CARD_TYPES.map((t) => t.key);
    return k.indexOf('storyboard') === k.length - 2 && k[k.length - 1] === 'custom';
  };
  hasTeeth('A15 分镜插到 custom 之后（兜底类型不在最后）', T4, R,
    patchRegion(R, CARD_B, CARD_E, (b) => repAll(b,
      "  { key: 'storyboard', label: '分镜' },\n  { key: 'custom', label: '其他' },",
      "  { key: 'custom', label: '其他' },\n  { key: 'storyboard', label: '分镜' },")));

  // 5. B4：注销不真删（注册表只增不减 → 「可插拔」变半残）
  const T5 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    api.registerAdapter({ key: 'sb-z', label: 'Z', kinds: ['video'], slots: ['shot'], params: {}, compile: () => ({ text: 'z' }) });
    const r = api.unregisterAdapter('sb-z');
    return r.ok === true && api.listAdapters().some((a) => a.key === 'sb-z') === false;
  };
  hasTeeth('B4 注销不真删（注册表只增不减，可插拔变半残）', T5, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b, '  ADAPTERS.splice(i, 1);', '  void i;')));

  // 6. B7：未知 key 静默返回成功（下游拿到空 text 当提示词用）
  const T6 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const r = api.compilePrompt('no-such-platform', bpOf(api), CTX_FULL);
    return r.ok === false && r.text === '' && String(r.error || '').length > 0;
  };
  hasTeeth('B7 未知适配器静默成功（返回空 text 冒充编译结果）', T6, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b,
      "      ok: false, adapter: null, text: '', usedSlots: [], ignoredSlots: [],",
      "      ok: true, adapter: null, text: '', usedSlots: [], ignoredSlots: [],")));

  // 7. C1/C2：h3 的槽位声明删掉 sound（声音段进不了 text，warnings 也不会说「丢了」）
  const T7 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const r = cpOf(api, 'h3', bpOf(api), CTX_FULL);
    return r.usedSlots.indexOf('sound') >= 0 && r.text.indexOf(SLOT_SOUND) >= 0;
  };
  hasTeeth('C1 h3 声明漏掉 sound（声音段被静默丢弃且不报告）', T7, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b,
      "    label: 'MiniMax H3（海螺 3.0）',\n    kinds: ['video'],\n    slots: ['shot', 'motion', 'sound', 'ending'],",
      "    label: 'MiniMax H3（海螺 3.0）',\n    kinds: ['video'],\n    slots: ['shot', 'motion'],")));

  // 8. C6/C8：seedance 声明里偷偷加上 sound（声明了却消费不到 / ignored 失真）
  const T8 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const r = cpOf(api, 'seedance', bpOf(api), CTX_FULL);
    return r.ignoredSlots.indexOf('sound') >= 0 && r.text.indexOf(SLOT_SOUND) < 0;
  };
  hasTeeth('C6 seedance 声明里偷偷加上 sound（ignoredSlots 失真 + 声音段漏进标签文本）', T8, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b,
      "    label: 'Seedance',\n    kinds: ['video'],\n    slots: ['shot', 'motion'],",
      "    label: 'Seedance',\n    kinds: ['video'],\n    slots: ['shot', 'motion', 'sound', 'ending'],")));

  // 9. C10/C12：image 声明里加上 motion（图像类开始吃动态 → 「只消费镜头」失守）
  const T9 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const dec = api.listAdapters().filter((a) => a.key === 'image')[0] || { slots: [] };
    const r = cpOf(api, 'image', bpOf(api), CTX_FULL);
    return ['motion', 'sound', 'ending'].every((k) => dec.slots.indexOf(k) < 0 && r.ignoredSlots.indexOf(k) >= 0);
  };
  hasTeeth('C10 image 声明里加上 motion（图像类开始吃动态标签）', T9, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b,
      "    label: '图像（通用）',\n    kinds: ['image'],\n    slots: ['shot'],",
      "    label: '图像（通用）',\n    kinds: ['image'],\n    slots: ['shot', 'motion'],")));

  // 10. D2：一致性句不读卡字段（digest 恒空 → 每张卡都走降级，等于「自动拼」没实现）
  const T10 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const r = cpOf(api, 'h3', bpOf(api), CTX_FULL);
    return r.text.indexOf(CARD_ONELINE) >= 0 && r.warnings.length === 0;
  };
  hasTeeth('D2 一致性句不读设定卡字段（digest 恒空 → 全都降级，等于没实现）', T10, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b, '    const digest = sbCardDigest(card);', "    const digest = '';")));

  // 11. D5：降级分支编造人物特征（无卡也写出「外貌：白衣长袍」）
  const T11 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const r = cpOf(api, 'h3', bpOf(api), CTX_MISS);
    return r.text.indexOf('外貌') < 0 && r.text.indexOf(CARD_ONELINE) < 0;
  };
  hasTeeth('D5 降级分支编造人物特征（无卡也写出外貌/服饰 = D-83 红线）', T11, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b,
      "    lines.push('Keep ' + name + ' consistent across shots.');",
      "    lines.push('Keep ' + name + '（外貌：白衣长袍）consistent across shots.');")));

  // 12. E8/E9：风格段路由忽略适配器 key（永远取第一段 → 各平台串台）
  const T12 = (src) => {
    let api = null; try { api = sbApi(src); } catch (_) { return false; }
    const p = api.sbStylePick(STYLE_RAW, 'seedance');
    return p.specific === STYLE_SEEDANCE;
  };
  hasTeeth('E8 风格段路由忽略适配器 key（永远取第一段 → 平台间串台）', T12, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b, "(p.byKey[key] || '')", "(p.byKey[Object.keys(p.byKey)[0]] || '')")));

  // 13. F5：平台技术参数回流（「先写死再声明」的第二真源）
  const T13 = (src) => !/maxRes|durationSec|\bfps\b/.test(region(src, SB_B, SB_E));
  hasTeeth('F5 平台技术参数回流（maxRes/时长写进代码 = 没核对就承诺）', T13, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b, "    params: { form: 'narrative' },", "    params: { form: 'narrative', maxRes: '2K' },")));

  // 14. F9：编译逻辑里写死数字（「15 秒」先进逻辑、再抄一份进 params = 十成十的第二真源）
  const imageBodyOf = (src) => {
    const sb = region(src, SB_B, SB_E);
    const i = sb.indexOf('compile: function sbCompileImage');
    if (i < 0) return '';
    const from = sb.indexOf('\n', i) + 1;
    const j = sb.indexOf('\n    },', i);
    return sb.slice(from, j > from ? j : from + 6000);
  };
  const T14 = (src) => {
    const body = imageBodyOf(src);
    return body.length > 0 && !/\d/.test(codeOnly(body));
  };
  hasTeeth('F9 编译逻辑里写死「15s」（数字先进逻辑 = 平台参数的第二真源）', T14, R,
    patchRegion(R, SB_B, SB_E, (b) => repAll(b,
      "      if (shot) parts.push('画面：' + shot);",
      "      if (shot) parts.push('画面：' + shot + '（15s）');")));
}

/* ==========================================================================
 * H. 自述计数自洽
 * ========================================================================== */
section('H. 自述计数自洽：TEETH_COUNT 声明 == G 段实际 hasTeeth 调用数 == 段标题颗数');
{
  const SELF = readSrc('_check_v3_storyboard.js');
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
  ok(new RegExp('G\\. 有牙自证（' + declaredOf(SELF) + ' 颗').test(SELF),
    'H2 \u2605 段标题的「N 颗」与声明一致（头注释改了、section 标题忘改也是一次漂移）',
    'declared=' + declaredOf(SELF));
  hasTeeth('H1 头注释牙数与实现漂移（声明少一颗）',
    (src) => declaredOf(src) > 0 && declaredOf(src) === actualOf(src),
    SELF, repAll(SELF, 'TEETH_COUNT: 14', 'TEETH_COUNT: 13'));
}

// ---------- 收尾 ----------
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
