/* ============================================================================
 * _check_v3_toolrisk.js —— v3.0 批 9c「danger 徽标按工具 id 覆盖」专项门禁
 *
 * 为什么有这个文件（上一批 9b-2 的产品诚实问题）：
 *   `glean.storyboard_generate` 的 sideEffect 是 danger（联网 + 计费比普通 network 更重，裁决 B9-6），
 *   而 danger 档的**通用**徽标是「危险操作 · 可能删除文件或执行系统命令」—— 可这只工具**只编译文本**：
 *   既不删文件、也不执行命令（真实平台调用本版未实现）。让人看到「可能删除文件」有两处坏处：
 *     ① 用户被吓住不敢用；② 以后真出现删文件的工具时，这句话已经贬值。
 *
 * 修法与边界（**通用兜底一个字节都不许动**）：
 *   · 新增 `TOOL_RISK_BADGE_OVERRIDE`（按**工具 id** 覆盖），取文案时**先查覆盖表、再走通用兜底**；
 *   · 覆盖表**只登记 glean.storyboard_generate 一条** —— 不许顺手替别的工具编文案；
 *   · 取用点（approveOpen）把工具 id 传下来；取不到元数据 → toolId 为空 → 走通用兜底（不按 wire 名反猜 id）。
 *
 * 覆盖：
 *   A 覆盖命中：徽标逐字 = 「计费操作 · 会联网，可能产生费用」；level / icon / impact 不变
 *   B 未命中 → **原通用文案逐字**（两参老调用点 / 空 toolId / 未知 id / 原型链键 'constructor' 四种都不许串）
 *   C 覆盖表只有一条（登记面 = 白名单，不是「先给所有工具编一遍」）
 *   D 取用点接线（approveOpen 真把 id 传下来）+ 三档（read/write/network）行为零变化
 *   E 回归证据：通用文案仍在且**只有一处**；_check_v213_toolui.js / _probe_v213_toolui.js 的逐字锚未被改动
 *   F 有牙自证（6 颗，变异锚本文件内互不共用；变异一律全局替换且锚为本处独有整串）
 *   G 自述计数自洽
 *
 * 纪律：纯 Node 可跑；纯逻辑经标记抽取 + new Function 真跑（不起 Electron、不联网）。
 * ========================================================================== */
'use strict';
/* TEETH_COUNT: 6 —— 本文件 F 段 hasTeeth 调用数（G 段自校验；改牙必改这里，机器会咬）。 */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8'); } catch (_) { return ''; } };
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const countOf = (hay, needle) => String(hay || '').split(needle).length - 1;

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
const CHECK_TOOLUI = readSrc('_check_v213_toolui.js');
const PROBE_TOOLUI = readSrc('_probe_v213_toolui.js');

/* ---------------- 夹具常量（逐字，一个字都不许含糊） ---------------- */
const TOOL_ID = 'glean.storyboard_generate';
const OVERRIDE_TEXT = '计费操作 · 会联网，可能产生费用';
const GENERIC_TEXT = '危险操作 · 可能删除文件或执行系统命令';

/* ---------------- 纯逻辑区抽取（标记区内不得引用外部变量） ---------------- */
const PURE_BEGIN = '/* v2.13_M2.3b_PURE_BEGIN */';
const PURE_END = '/* v2.13_M2.3b_PURE_END */';
const PURE_NAMES = [
  'aiToolImpactFiles', 'aiToolImpactText', 'aiToolDomainOf',
  'AI_TOOL_RISK_LEVELS', 'aiToolRiskLevel',
  'TOOL_RISK_BADGE_OVERRIDE', 'aiToolBadgeOverride', 'aiToolRiskMeta',
];
function pureOf(src) {
  const s = String(src || '');
  const a = s.indexOf(PURE_BEGIN);
  const b = s.indexOf(PURE_END);
  if (a < 0 || b <= a) return null;
  try {
    return new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn {' + PURE_NAMES.join(', ') + '};')();
  } catch (_) { return null; }
}
const PURE = pureOf(R);

/* ---------------- 取用点切片（approveOpen 内） ---------------- */
function approveOpenBlock(src) {
  const s = String(src || '');
  const i = s.indexOf('function approveOpen(card, d) {');
  const j = s.indexOf('function approveClose() {', i);
  return (i >= 0 && j > i) ? s.slice(i, j) : '';
}

(async () => {
  console.log('===== v3.0 批 9c 门禁：danger 徽标按工具 id 覆盖（reputation 诚实，兜底不动）=====');
  ok(!!PURE, 'P0 纯逻辑区可抽取并求值（含覆盖表 + 覆盖查询 + 风险级展示）');

  /* ==========================================================================
   * A. 覆盖命中
   * ========================================================================== */
  section('A. 覆盖命中：glean.storyboard_generate 的徽标说的是它自己干的事');
  const rOv = PURE ? PURE.aiToolRiskMeta('danger', { rel: 'S01-山巅月下', adapter: 'h3' }, TOOL_ID) : null;
  ok(!!rOv && rOv.badge === OVERRIDE_TEXT,
    'A1 \u2605\u2605\u2605 命中覆盖表 → 徽标逐字 =「' + OVERRIDE_TEXT + '」', rOv ? rOv.badge : '(null)');
  ok(!!rOv && rOv.level === 'danger' && rOv.icon === '⛔',
    'A2 \u2605\u2605\u2605 档位与图标**不变**（仍是 danger / ⛔ —— 本修只改措辞，不动风险等级）',
    rOv ? JSON.stringify({ level: rOv.level, icon: rOv.icon }) : '');
  // ★ v3.4 旧账重基线（原 A3「影响行逐字不变」）：
  //   本轮**刻意**把 danger 的影响行也修了 —— 原文「命令 / 目标路径 / 外发域名见下方参数」
  //   对 storyboard_generate 是**谎报**（它不执行命令、不碰路径），只修徽标等于把谎报从
  //   徽标挪到了影响行，用户看到的还是同一句假话。
  //   判据**改强不减弱**：① 影响行也必须消掉谎报；② 「不顺手改别的行」这条原意改由 A3b 守住
  //   —— 未登记工具（两参老调用点）的 impact 仍逐字通用。
  ok(!!rOv && rOv.impact.indexOf('命令') < 0 && rOv.impact.indexOf('目标路径') < 0
    && /不改库内任何文档/.test(rOv.impact),
    'A3 \u2605\u2605\u2605 「影响」行同样不再谎报（不含「命令 / 目标路径」，明说不动文档）',
    rOv ? rOv.impact : '');
  const rGen = PURE ? PURE.aiToolRiskMeta('danger', { cmd: 'rm -rf /' }) : null;
  ok(!!rGen && rGen.impact === '高危：命令 / 目标路径 / 外发域名见下方参数',
    'A3b \u2605\u2605\u2605 未登记工具（两参老调用点）的「影响」行仍逐字通用 —— 覆盖不波及别家',
    rGen ? rGen.impact : '');
  ok(!!rOv && rOv.badge.indexOf('可能删除文件') < 0 && rOv.badge.indexOf('执行系统命令') < 0,
    'A4 \u2605\u2605\u2605 覆盖文案里**不再**出现「可能删除文件 / 执行系统命令」（这正是要消掉的谎报）',
    rOv ? rOv.badge : '');
  ok(!!rOv && /计费|费用/.test(rOv.badge) && /联网/.test(rOv.badge),
    'A5 \u2605\u2605 覆盖文案如实说清真正的风险面（联网 + 可能产生费用）', rOv ? rOv.badge : '');

  /* ==========================================================================
   * B. 未命中 → 原通用文案逐字
   * ========================================================================== */
  section('B. 未命中 → **原通用文案逐字**（老调用点两参 / 空 toolId / 未知 id / 原型链键）');
  const cases = [
    ['两参老调用点（v2.13 起的所有既有调用形态）', PURE ? PURE.aiToolRiskMeta('danger', { cmd: 'rm -rf /' }) : null],
    ['第三参给空串', PURE ? PURE.aiToolRiskMeta('danger', {}, '') : null],
    ['第三参给未登记的工具 id', PURE ? PURE.aiToolRiskMeta('danger', {}, 'net.fetch_url') : null],
    ['第三参给原型链键 constructor', PURE ? PURE.aiToolRiskMeta('danger', {}, 'constructor') : null],
  ];
  const bad = cases.filter((c) => !c[1] || c[1].badge !== GENERIC_TEXT).map((c) => c[0]);
  ok(bad.length === 0,
    'B1 \u2605\u2605\u2605 四种未命中形态都返回**通用文案原样**「' + GENERIC_TEXT + '」', bad.join(' / ') || 'all generic');
  ok(PURE ? PURE.aiToolRiskMeta(undefined, {}).badge === GENERIC_TEXT : false,
    'B2 \u2605\u2605\u2605 未知档兜底 danger 时也是通用文案（D9 那条既有行为的回归）');

  /* ==========================================================================
   * C. 覆盖表只有一条
   * ========================================================================== */
  section('C. 覆盖表只有一条（登记面 = 白名单，不是「先给所有工具编一遍」）');
  const keys = PURE ? Object.keys(PURE.TOOL_RISK_BADGE_OVERRIDE) : [];
  ok(keys.length === 1 && keys[0] === TOOL_ID,
    'C1 \u2605\u2605\u2605 覆盖表键集恰 = [' + TOOL_ID + ']（本批只登记这一条，别人要覆盖请自己带证据来）',
    JSON.stringify(keys));
  ok(PURE ? PURE.TOOL_RISK_BADGE_OVERRIDE[TOOL_ID] === OVERRIDE_TEXT : false,
    'C2 \u2605\u2605 表里的值与徽标断言同一份（不是两处各写一遍文案）');

  /* ==========================================================================
   * D. 取用点接线 + 三档零变化
   * ========================================================================== */
  section('D. 取用点接线（approveOpen 真把工具 id 传下来）+ read/write/network 三档零变化');
  const blk = approveOpenBlock(R);
  ok(/const tmeta = aiToolMetaLookup\(card\.name, card\.parts\);/.test(blk)
    && /const toolId = \(tmeta && typeof tmeta\.id === 'string'\) \? tmeta\.id : '';/.test(blk),
    'D1 \u2605\u2605\u2605 approveOpen 先按元数据表取工具 id（wire 在事件里、id 在表里）');
  ok(/const risk = aiToolRiskMeta\(policy\.sideEffect, args, toolId\);/.test(blk),
    'D2 \u2605\u2605\u2605 风险展示调用把 toolId 传进去了（不传 = 覆盖表永远命中不了）');
  ok(/取不到元数据[\s\S]{0,120}?走通用兜底/.test(blk) && !/split\('__'\)|replace\(\/__\//.test(blk),
    'D3 \u2605\u2605\u2605 取不到元数据 → toolId 为空 → 通用兜底；**不按 wire 名反猜 id**（不把 __ 换回 .）');
  const rRead = PURE ? PURE.aiToolRiskMeta('read', { path: 'a.md' }, TOOL_ID) : null;
  const rWrite = PURE ? PURE.aiToolRiskMeta('write', { path: 'a.md' }, TOOL_ID) : null;
  const rNet = PURE ? PURE.aiToolRiskMeta('network', { path: 'a.md', url: 'https://api.example.com/v1/x' }, TOOL_ID) : null;
  ok(!!rRead && rRead.badge === '只读操作 · 不会修改任何文件'
    && !!rWrite && rWrite.badge === '写入操作 · 将修改 1 个文件'
    && !!rNet && rNet.badge.indexOf('会联网') >= 0,
    'D4 \u2605\u2605\u2605 覆盖表**只作用于 danger 档**：read / write / network 三档徽标逐字不变（传了 toolId 也不串档）',
    JSON.stringify([rRead && rRead.badge, rWrite && rWrite.badge]));

  /* ==========================================================================
   * E. 回归证据（通用文案未被改坏）
   * ========================================================================== */
  section('E. 回归证据：通用文案仍在且只有一处；两个既有门禁/探针的逐字锚未被改动');
  ok(countOf(R, "'" + GENERIC_TEXT + "'") === 1,
    'E1 \u2605\u2605\u2605 renderer.js 里通用文案字面量恰 **1 处**（没被抄第二份、也没被删）',
    'count=' + countOf(R, "'" + GENERIC_TEXT + "'"));
  ok(R.indexOf("badge: override || '" + GENERIC_TEXT + "',") >= 0,
    'E2 \u2605\u2605\u2605 兜底那行的写法是 `override || 通用文案`（先查覆盖、再兜底 —— 顺序反了就等于没覆盖）');
  ok(countOf(CHECK_TOOLUI, GENERIC_TEXT) >= 1 && countOf(PROBE_TOOLUI, GENERIC_TEXT) >= 1,
    'E3 \u2605\u2605\u2605 两个既有钉子的逐字锚都还在（_check_v213_toolui.js / _probe_v213_toolui.js 未被我改动）',
    'check=' + countOf(CHECK_TOOLUI, GENERIC_TEXT) + ' probe=' + countOf(PROBE_TOOLUI, GENERIC_TEXT));

  /* ==========================================================================
   * F. 有牙自证
   * ========================================================================== */
  section('F. 有牙自证（6 颗）');
  {
    // F1 A1：覆盖命中
    hasTeeth('A1 覆盖命中（把表里的文案改一个字，A1 立刻翻红）',
      (src) => { const p = pureOf(src); return !!p && p.aiToolRiskMeta('danger', {}, TOOL_ID).badge === OVERRIDE_TEXT; },
      R, repAll(R, "'" + TOOL_ID + "': '" + OVERRIDE_TEXT + "',", "'" + TOOL_ID + "': '计费操作',"));

    // F2 B1：未命中必须原样返回通用文案
    hasTeeth('B1 未命中走通用兜底（把兜底换成覆盖文案，两参调用就串成计费操作了）',
      (src) => { const p = pureOf(src); return !!p && p.aiToolRiskMeta('danger', { cmd: 'rm -rf /' }).badge === GENERIC_TEXT; },
      R, repAll(R, "badge: override || '" + GENERIC_TEXT + "',", "badge: '" + OVERRIDE_TEXT + "',"));

    // F3 C1：登记面白名单
    hasTeeth('C1 覆盖表只一条（顺手给别的工具编一条文案就翻红）',
      (src) => { const p = pureOf(src); return !!p && Object.keys(p.TOOL_RISK_BADGE_OVERRIDE).length === 1; },
      R, repAll(R, "  '" + TOOL_ID + "': '" + OVERRIDE_TEXT + "',",
        "  '" + TOOL_ID + "': '" + OVERRIDE_TEXT + "',\n  'net.fetch_url': '联网读取',"));

    // F4 D2：取用点传 id
    hasTeeth('D2 取用点把 toolId 传下去（摘掉第三个实参，真机上覆盖永远不生效）',
      (src) => /const risk = aiToolRiskMeta\(policy\.sideEffect, args, toolId\);/.test(approveOpenBlock(src)),
      R, repAll(R, 'const risk = aiToolRiskMeta(policy.sideEffect, args, toolId);',
        'const risk = aiToolRiskMeta(policy.sideEffect, args);'));

    // F5 B1 原型链键：hasOwnProperty 防护
    hasTeeth('B1 原链键不冒充工具 id（改成裸索引取值，constructor 就会被当成一条覆盖）',
      (src) => { const p = pureOf(src); return !!p && p.aiToolRiskMeta('danger', {}, 'constructor').badge === GENERIC_TEXT; },
      R, repAll(R, 'return Object.prototype.hasOwnProperty.call(TOOL_RISK_BADGE_OVERRIDE, k)\n    ? TOOL_RISK_BADGE_OVERRIDE[k] : \'\';',
        'return TOOL_RISK_BADGE_OVERRIDE[k] || \'\';'));

    // F6 E1：通用文案只有一份
    hasTeeth('E1 通用文案唯一（再抄一份就翻红：两份迟早漂移）',
      (src) => countOf(src, "'" + GENERIC_TEXT + "'") === 1,
      R, repAll(R, 'function aiToolRiskMeta(sideEffect, args, toolId) {',
        "const TOOL_RISK_GENERIC_ECHO = '" + GENERIC_TEXT + "';\nfunction aiToolRiskMeta(sideEffect, args, toolId) {"));
  }

  /* ==========================================================================
   * G. 自述计数自洽
   * ========================================================================== */
  section('G. 自述计数自洽：TEETH_COUNT 声明 == F 段实际 hasTeeth 调用数 == 段标题颗数');
  {
    const SELF = readSrc('_check_v3_toolrisk.js');
    const CUT = "section('G. 自述计数自洽";
    const declaredOf = (src) => { const m = /TEETH_COUNT:\s*(\d+)/.exec(src); return m ? Number(m[1]) : -1; };
    const actualOf = (src) => {
      const i = src.indexOf(CUT);
      const head = i >= 0 ? src.slice(0, i) : src;
      return (head.match(/^\s*hasTeeth\(/gm) || []).length;
    };
    ok(declaredOf(SELF) > 0 && declaredOf(SELF) === actualOf(SELF),
      'G1 \u2605\u2605 自述牙数 == 实际 hasTeeth 调用数（加牙忘改头注释 → 这里红）',
      '声明=' + declaredOf(SELF) + ' 实际=' + actualOf(SELF));
    ok(new RegExp('F\\. 有牙自证（' + declaredOf(SELF) + ' 颗）').test(SELF),
      'G2 \u2605 段标题「N 颗」与声明一致', 'declared=' + declaredOf(SELF));
    hasTeeth('G1 头注释牙数与实现漂移（声明少一颗）',
      (src) => declaredOf(src) > 0 && declaredOf(src) === actualOf(src),
      SELF, repAll(SELF, 'TEETH_COUNT: 6', 'TEETH_COUNT: 5'));
  }

  // ---------- 收尾 ----------
  console.log('\n============================================');
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
})().catch((e) => {
  console.error('门禁自身异常:', (e && e.stack) || e);
  process.exit(1);
});
