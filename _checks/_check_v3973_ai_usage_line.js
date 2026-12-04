#!/usr/bin/env node
/**
 * v3.97.3 专项门禁：需求池 #16 · 方案 2「本会话累计 tokens 状态行」
 * 真缺口：方案 1 只在单条气泡尾缀显示本轮用量，看不到本会话体量；超长会话无任何提示。
 * 修法：AI 面板底部 #ai-usage-line 常驻状态行（与 #ai-scope 同族 10px dim），
 *       每轮成功返回的 usage.total_tokens 累加；累计 0 / provider 无 usage 时整行 hidden（不写 0）；
 *       累计 ≥ AI_USAGE_WARN_TOKENS 转 --warning + tooltip 建议开新会话。
 * 复位：新会话（aiHistoryClear）与载入历史会话（过往用量未入账）两处清零。
 * 牙：每条谓词做变异自证（pristine=true / mutated=false）；行为断言用 new Function 原样抽函数真跑。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
const H = read('index.html');
const REN = read('renderer.js');
const CSS = read('styles.css');
const MIR_H = read('tauri-poc/frontend/index.html');
const MIR_REN = read('tauri-poc/frontend/renderer.js');
const MIR_CSS = read('tauri-poc/frontend/styles.css');
const BRIDGE = read('tauri-poc/frontend/bridge.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');

// ---------- A 结构（index.html） ----------
section('A 状态行节点结构');
const A1PRED = (s) => /<div id="ai-usage-line" class="ai-usage-line hidden" role="status" aria-live="polite"><\/div>/.test(s);
ok(A1PRED(H), 'A1 ★ #ai-usage-line 在册（class 含 hidden 起步 + role=status）');
hasTeeth('A1 节点形态', A1PRED, H, H.replace('class="ai-usage-line hidden"', 'class="ai-usage-line"'));

ok((H.match(/id="ai-usage-line"/g) || []).length === 1, 'A2 ★ id 唯一（恰 1 处）');
const A3PRED = (s) => s.indexOf('id="ai-scope"') < s.indexOf('id="ai-usage-line"')
  && s.indexOf('id="ai-usage-line"') < s.indexOf('id="ai-direct-write"');
ok(A3PRED(H), 'A3 ★ 位置：在 #ai-scope 之后、#ai-direct-write 之前（v217 D 段次序不破）');
hasTeeth('A3 次序', A3PRED, H, H.replace('<div id="ai-usage-line"', '<div id="ai-usage-line-x"'));

// ---------- B 渲染层逻辑（静态锚） ----------
section('B 渲染层累计逻辑');
ok(REN.includes("const aiUsageLineEl = el('ai-usage-line');"), 'B1 ★ 元素常量声明');
const B2PRED = (s) => /const AI_USAGE_WARN_TOKENS = 48000;/.test(s) && /DEFAULT_BUDGET_CHARS（24000/.test(s);
ok(B2PRED(REN), 'B2 ★ 阈值常量 48000 且注释锚 compact 预算口径（2 × 24000）');
hasTeeth('B2 阈值常量', B2PRED, REN, REN.replace('const AI_USAGE_WARN_TOKENS = 48000;', 'const AI_USAGE_WARN_TOKENS = 0;'));

const B3PRED = (s) => s.includes('function aiHistoryClear() { aiHistory = []; aiUsageReset(); }');
ok(B3PRED(REN), 'B3 ★ 新会话清零（aiHistoryClear 内调 aiUsageReset）');
hasTeeth('B3 新会话复位', B3PRED, REN, REN.replace('aiHistory = []; aiUsageReset(); }', 'aiHistory = []; }'));

const B4PRED = (s) => {
  const i = s.indexOf('// v3.97.3 #16 方案 2：历史会话的过往用量未入账');
  return i > 0 && s.slice(i, i + 200).indexOf('aiUsageReset();') > 0;
};
ok(B4PRED(REN), 'B4 ★ 载入历史会话后清零（过往用量不入账，不伪造历史数字）');
hasTeeth('B4 历史会话复位', B4PRED, REN,
  REN.replace('（不伪造历史数字）\n        aiUsageReset();', '（不伪造历史数字）\n        // dropped'));

const B5PRED = (s) => /aiUsageAccrue\(res\.usage\);/.test(s);
ok(B5PRED(REN), 'B5 ★ 成功路径累加本轮 usage（失败 / 中止不入账）');
hasTeeth('B5 累加调用', B5PRED, REN, REN.replace('    aiUsageAccrue(res.usage);', '    // dropped'));

const B6PRED = (s) => /aiUsageLineEl\.textContent = '本会话累计 ' \+ n\.toLocaleString\(\) \+ ' tokens';/.test(s);
ok(B6PRED(REN), 'B6 ★ 文案 = 本会话累计 + 千分位 + tokens（精确值，不加 ≈）');
hasTeeth('B6 文案', B6PRED, REN, REN.replace("'本会话累计 ' + n.toLocaleString() + ' tokens'", "'约 ' + n + ' tokens'"));

const B7PRED = (s) => /const warn = n >= AI_USAGE_WARN_TOKENS;/.test(s);
ok(B7PRED(REN), 'B7 ★ 提示色条件 = 累计 ≥ 阈值（不提前不滞后）');
hasTeeth('B7 阈值比较', B7PRED, REN, REN.replace('const warn = n >= AI_USAGE_WARN_TOKENS;', 'const warn = n > 0;'));

// ---------- C 行为真跑 ----------
section('C 行为真跑（原样抽函数进 new Function）');
function extractFn(src, head) {
  const i = src.indexOf(head);
  if (i < 0) return '';
  let depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(i, j + 1); }
  }
  return '';
}
function mkStub() {
  const cls = new Set(['hidden']);
  const el = {
    textContent: '', title: '',
    classList: {
      add: (c) => cls.add(c), remove: (c) => cls.delete(c),
      toggle: (c, v) => { if (v) cls.add(c); else cls.delete(c); },
      contains: (c) => cls.has(c),
      _set: cls,
    },
    removeAttribute: (a) => { if (a === 'title') el.title = ''; },
  };
  return el;
}
let api = null;
try {
  const warnVal = (REN.match(/const AI_USAGE_WARN_TOKENS = (\d+);/) || [])[1];
  const src = 'let aiUsageSessionTotal = 0; const AI_USAGE_WARN_TOKENS = ' + warnVal + '; let aiUsageLineEl = null;'
    + extractFn(REN, 'function renderAiUsageLine()')
    + extractFn(REN, 'function aiUsageAccrue(usage)')
    + extractFn(REN, 'function aiUsageReset()')
    + '\nreturn { add: aiUsageAccrue, reset: aiUsageReset, total: () => aiUsageSessionTotal,'
    + ' setEl: (e) => { aiUsageLineEl = e; } };';
  api = new Function(src)();
} catch (e) {
  ok(false, 'C0 抽函数失败：' + e.message);
}

if (api) {
  const el = mkStub();
  api.setEl(el);
  api.reset();
  ok(el.classList.contains('hidden') && el.textContent === '', 'C1 初始：累计 0 → 整行 hidden 且文本为空（不写 0）');

  api.add({ total_tokens: 1200 });
  ok(!el.classList.contains('hidden') && el.textContent === '本会话累计 1,200 tokens',
    'C2 单轮 1200 → 文案「本会话累计 1,200 tokens」且显形', el.textContent);
  ok(api.total() === 1200, 'C3 累计值 = 1200');

  api.add({ total_tokens: 800 });
  ok(api.total() === 2000 && el.textContent === '本会话累计 2,000 tokens', 'C4 两轮累加 1200 + 800 = 2,000');

  const before = api.total();
  api.add(undefined); api.add({}); api.add({ total_tokens: 0 }); api.add({ total_tokens: -5 }); api.add({ total_tokens: 'abc' });
  ok(api.total() === before, 'C5 无 usage / 0 / 负数 / 非数值一律不累加（不写 0 不污染）', 'total=' + api.total());
  ok(!el.classList.contains('is-warn'), 'C6 未达阈值：无 is-warn');

  api.add({ total_tokens: 46000 });
  ok(api.total() === 48000 && el.classList.contains('is-warn'),
    'C7 恰好到阈值 48000 → is-warn（>= 边界含等号）', 'total=' + api.total());
  ok(/开新会话/.test(el.title), 'C8 超阈值 tooltip 附带「可开新会话」建议');

  api.reset();
  ok(api.total() === 0 && el.classList.contains('hidden') && el.textContent === '' && !el.classList.contains('is-warn') && el.title === '',
    'C9 reset：累计归零 + 隐藏 + 清文案 + 去提示色 + 清 tooltip');
} else {
  ok(false, 'C1-C9 行为真跑未执行');
}

// ---------- D 样式（零新色值） ----------
section('D 样式');
const D1PRED = (s) => /\.ai-usage-line \{ font-size: 10px; color: var\(--text-dim\); margin: -2px 0 6px; \}/.test(s);
ok(D1PRED(CSS), 'D1 ★ .ai-usage-line 走既有 --text-dim（零新色值，18 主题自动跟随）');
hasTeeth('D1 变量色', D1PRED, CSS,
  CSS.replace('.ai-usage-line { font-size: 10px; color: var(--text-dim); margin: -2px 0 6px; }',
    '.ai-usage-line { font-size: 10px; color: #888888; margin: -2px 0 6px; }'));

const D2PRED = (s) => /\.ai-usage-line\.is-warn \{ color: var\(--warning\); \}/.test(s);
ok(D2PRED(CSS), 'D2 ★ is-warn 走主题 --warning（与 --danger 阻断语义区分）');
hasTeeth('D2 提示色', D2PRED, CSS,
  CSS.replace('.ai-usage-line.is-warn { color: var(--warning); }', '.ai-usage-line.is-warn { color: #ff0000; }'));

ok((CSS.match(/\.ai-usage-line \{/g) || []).length === 1 && (CSS.match(/\.ai-usage-line\.is-warn \{/g) || []).length === 1,
  'D3 ★ 规则各恰 1 条（精确选择器计数）');
const seg = (CSS.slice(CSS.indexOf('v3.97.3 #16 方案 2'), CSS.indexOf('.ai-usage-line.is-warn { color: var(--warning); }') + 60));
ok(!/#[0-9a-fA-F]{3,6}\b/.test(seg) && !/rgba?\(/.test(seg), 'D4 ★ 新增段零裸色值（无 #hex / rgb()）');

// ---------- E 镜像 + 版本钉 ----------
section('E 镜像同步与版本钉');
// index.html 镜像会注入 bridge/tauri-render 的 <script>（copy-frontend 设计如此），不能逐字节比对；
// 只断言节点随镜像同步过去，防「主工程改了、Tauri/Android 包里没有」
const E1PRED = (s) => /<div id="ai-usage-line" class="ai-usage-line hidden" role="status" aria-live="polite"><\/div>/.test(s);
ok(E1PRED(MIR_H), 'E1 ★ index.html 镜像含状态行节点（镜像注入 script，非逐字节）');
hasTeeth('E1 镜像节点', E1PRED, MIR_H, MIR_H.replace('id="ai-usage-line"', 'id="ai-usage-line-x"'));
ok(md5(REN) === md5(MIR_REN), 'E2 ★ renderer.js 镜像 md5 SAME');
ok(md5(CSS) === md5(MIR_CSS), 'E3 ★ styles.css 镜像 md5 SAME');
const E4PRED = (s) => /"version":\s*"3\.99\.2"/.test(s);
ok(E4PRED(PKG) && E4PRED(CONF), 'E4 ★ 版本双真源 = 3.99.2');
hasTeeth('E4 版本双源', E4PRED, PKG, PKG.replace('"version": "3.99.2"', '"version": "0.0.0"'));
ok(/3\.99\.2/.test(BRIDGE), 'E5 ★ bridge.js 版本占位由 copy-frontend 注入 3.99.2');

console.log('\n========== 汇总 ==========');
console.log('pass=' + pass + ' fail=' + fail + (fail ? '\nFAIL:\n' + fails.map((f) => '  - ' + f).join('\n') : '  ALL GREEN'));
process.exit(fail ? 1 : 0);
