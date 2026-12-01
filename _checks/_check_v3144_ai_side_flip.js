'use strict';
/* ============================================================================
 * _check_v3144_ai_side_flip.js —— v3.14.4「AI 面板一键换位」专项门禁
 *
 * 背景（用户实测翻车）：
 *   v3.1 换位的唯一入口是「拖分隔条朝面板**反方向**拖过半宽」——方向与「把面板拖回另一边」
 *   的直觉相反（面板在左侧时往右拖只会变宽，往左拖过 ~190px 才换边）。用户把面板拖到左侧后
 *   认定「拖不回去了」。修法 = 补显式入口：头部 ⇄ 钮 + 命令面板项，写入口仍是 setAiPaneSide
 *   （不新增持久化路径）；分隔条拖拽翻面保留不动。
 *
 * 覆盖（带牙断言必须翻红）：
 *   A 静态：index.html ⇄ 钮存在且在 ai-head 内 / renderer 绑定存在 / 命令面板项存在 /
 *           handler 写入口是 setAiPaneSide（零 settings 直写、零 persist 绕道、零 IPC、零 innerHTML）
 *   B 行为 vm 真跑：⇄ 点击 left→right / right→left / toast 口径 / persist 落 {aiPaneSide} /
 *           body[data-ai-side] 跟随 / 命令面板 run 与 ⇄ 同语义
 *   C 带牙：绑定目标改名（T1，点击无入口）/ 摘 persist（T2，换位不落盘）/ 摘 toast（T3，无反馈）
 *
 * 口径：fs 直读（read 助手），**不含** readSrc+renderer.js 字面（E2 touchesRenderer 不计入，基线 109 不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('vm') && require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const H = read('index.html');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------- 抽取：v3.1 换位函数区（AI_SIDE_SET ~ AI_W_MIN 之间，自含 aiPaneSideOf/paint/set/apply） ----------
function sideRegion(src) {
  const i = src.indexOf('const AI_SIDE_SET');
  const j = src.indexOf('const AI_W_MIN');
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
// ---------- 抽取：⇄ 点击绑定（含 handler 箭头函数整段） ----------
function flipHandler(src) {
  const m = src.match(/el\('ai-side-flip'\)\.addEventListener\('click', \(\) => \{[\s\S]*?\n\}\);/);
  return m ? m[0] : '';
}
// ---------- 抽取：命令面板 ai-side 项 ----------
function paletteEntry(src) {
  const m = src.match(/\{ id: 'ai-side',[\s\S]*?\},\n/);
  return m ? m[0] : '';
}

// ---------- DOM/环境桩 ----------
function mkDoc() {
  const attrs = {};
  return {
    body: { setAttribute: (k, v) => { attrs[k] = String(v); }, getAttribute: (k) => attrs[k] },
    _attrs: attrs,
    // v3.15.1：paintAiPaneSide 会同步折叠钮朝向（左 « / 右 »）→ 沙箱给空查询，走「无该节点」分支
    getElementById: () => null,
  };
}
function mkSandbox(src, opts) {
  const o = opts || {};
  const doc = mkDoc();
  const calls = { toasts: [], persists: [], charts: 0, listeners: [], widths: [] };
  const sb = {
    console,
    document: doc,
    aiPaneEl: null, // paintAiPaneSide 有 aiPaneEl && 守卫，null 走 body 属性路径即可
    settings: o.settings || { aiPaneSide: 'right' },
    persist: (patch) => calls.persists.push(patch),
    ovResizeCharts: () => { calls.charts++; },
    toast: (m, isErr) => calls.toasts.push([String(m), !!isErr]),
    // v3.15.1：换位同时恢复该侧宽度记忆（setAiPaneSide 内调 paintAiPaneW(aiPaneWOf(s))）
    //   —— 两个函数不在 sideRegion 切片内，沙箱补桩，语义与真实实现一致（左 340 / 右 380）。
    paintAiPaneW: (w) => { calls.widths.push(w); return w; },
    aiPaneWOf: (side) => (side === 'left' ? 340 : 380),
    el: (id) => ({
      addEventListener: (t, fn) => calls.listeners.push([id, t, fn]),
    }),
    module: { exports: {} },
  };
  try {
    vm.runInNewContext(sideRegion(src) + '\n' + (o.extra || '') + '\n' + flipHandler(src)
      + '\nmodule.exports = { callsRef: typeof setAiPaneSide === "function" };', sb, { timeout: 5000 });
    sb.__calls = calls;
    return sb;
  } catch (e) { if (o.verbose) console.log('sandbox error:', e && e.message); return null; }
}

// ==================================================================
section('A 静态（fs 直读）');
// ---------- A1 index.html：⇄ 钮存在、在 ai-head 内、位于 ⚙ 与 » 之间 ----------
ok(/<button id="ai-side-flip" class="icon-btn" title="[^"]*">⇄<\/button>/.test(H),
  'A1 index.html 有 #ai-side-flip 钮（class=icon-btn，带标题）');
ok(H.indexOf('id="ai-cfg"') >= 0 && H.indexOf('id="ai-side-flip"') > H.indexOf('id="ai-cfg"')
  && H.indexOf('id="ai-collapse"') > H.indexOf('id="ai-side-flip"'),
  'A2 ⇄ 钮位于 ai-head 内 ⚙ 与 » 之间（顺序：⚙ ⇄ »）');
ok(H.indexOf('<!-- v3.14.4：一键换位') < H.indexOf('id="ai-side-flip"') && H.indexOf('<!-- v3.14.4：一键换位') >= 0,
  'A3 ⇄ 钮带 v3.14.4 注释说明（为何补显式入口）');
// ---------- A4/A5 renderer 绑定与命令面板项 ----------
const fh = flipHandler(R);
ok(!!fh, 'A4 renderer.js 有 el(ai-side-flip) click 绑定（整段可抽）');
const pe = paletteEntry(R);
ok(!!pe, 'A5 命令面板有 id=ai-side 项');
ok(/label: 'AI 面板 移到另一侧'/.test(pe || ''), 'A6 命令面板项 label=「AI 面板 移到另一侧」');
// ---------- A7 handler 写入口纪律：setAiPaneSide，零 settings 直写 / persist 绕道 / IPC / innerHTML ----------
ok(/setAiPaneSide\(aiPaneSideOf\(\) === 'left' \? 'right' : 'left'\)/.test(fh),
  'A7 handler 写入口是 setAiPaneSide（目标侧由 aiPaneSideOf 取反）');
ok(!/settings\./.test(fh), 'A8 handler 零 settings 直写（不走第二持久化路径）');
ok(!/persist\(/.test(fh), 'A9 handler 零 persist 绕道（落盘只归 setAiPaneSide）');
ok(!/api\.|invoke|innerHTML/.test(fh), 'A10 handler 零 IPC / 零 innerHTML');
ok(/toast\('AI 面板已移到' \+/.test(fh), 'A11 handler 有 toast 反馈');
// ---------- A12 分隔条翻面路径保留（回归不删） ----------
ok(/function setAiPaneSide\(side\) \{/.test(R) && R.indexOf("setAiPaneSide(side === 'left' ? 'right' : 'left')") >= 0,
  'A12 分隔条拖拽翻面路径保留（v3.1 原入口不删）');
ok(/拖动调整宽度（300–560）；朝反方向拖过一半宽 = 换到另一边/.test(H),
  'A13 分隔条 title 提示语保留（换边手势仍有文字出口）');

// ==================================================================
section('B 行为 vm 真跑');
// ---------- B1 ⇄ 点击：right → left ----------
{
  const sb = mkSandbox(R);
  ok(!!sb, 'B0 沙箱装载成功（side 区 + handler 可执行）');
  const fn = sb && sb.__calls.listeners.find((l) => l[0] === 'ai-side-flip' && l[1] === 'click');
  ok(!!fn, 'B1 绑定被注册（id=ai-side-flip / click）');
  if (fn) {
    fn[2]();
    ok(sb.settings.aiPaneSide === 'left', 'B2 点击后 settings.aiPaneSide right→left');
    ok(sb.document.body.getAttribute('data-ai-side') === 'left', 'B3 body[data-ai-side] 跟随为 left');
    ok(sb.__calls.persists.length === 1 && sb.__calls.persists[0] && sb.__calls.persists[0].aiPaneSide === 'left',
      'B4 persist 恰一次且 payload={aiPaneSide:left}');
    ok(sb.__calls.toasts.length === 1 && /已移到左侧/.test(sb.__calls.toasts[0][0]), 'B5 toast=「AI 面板已移到左侧」');
    ok(sb.__calls.charts >= 1, 'B6 换位后触发图表重排（ovResizeCharts）');
    // ---------- B7 再点一次：left → right（往返闭环） ----------
    sb.__calls.persists.length = 0; sb.__calls.toasts.length = 0;
    fn[2]();
    ok(sb.settings.aiPaneSide === 'right' && sb.document.body.getAttribute('data-ai-side') === 'right',
      'B7 再点一次 left→right（往返闭环）');
    ok(/已移到右侧/.test(sb.__calls.toasts[0] && sb.__calls.toasts[0][0] || ''), 'B8 toast=「AI 面板已移到右侧」');
  }
}
// ---------- B9 命令面板 run 与 ⇄ 同语义（同一段 handler 代码体的 run 真跑） ----------
{
  const pe2 = paletteEntry(R);
  // 面板项是单行：run: () => { ... } }, → 去头（run: () => ）去尾（},）得函数体
  const runBody = pe2 ? pe2.replace(/^.*?run: \(\) => /, '').replace(/\},?\s*$/, '') : '';
  ok(!!runBody, 'B9 命令面板项 run 函数体可抽');
  if (runBody) {
    const doc = mkDoc();
    const calls = { toasts: [], persists: [] };
    const sb2 = {
      console, document: doc, aiPaneEl: null, settings: { aiPaneSide: 'left' },
      persist: (p) => calls.persists.push(p), ovResizeCharts: () => {},
      toast: (msg) => calls.toasts.push(String(msg)),
      // v3.15.1：与 mkSandbox 同口径补桩（setAiPaneSide 换位后按侧恢复宽度记忆）
      paintAiPaneW: (w) => w, aiPaneWOf: (side) => (side === 'left' ? 340 : 380),
    };
    try {
      vm.runInNewContext(sideRegion(R) + '\nconst run = () => ' + runBody + '\nrun();', sb2, { timeout: 5000 });
      ok(sb2.settings.aiPaneSide === 'right', 'B10 面板 run：left→right（与 ⇄ 同写入口）');
      ok(calls.persists.length === 1 && calls.persists[0].aiPaneSide === 'right', 'B11 面板 run：persist 恰一次');
      ok(/已移到右侧/.test(calls.toasts[0] || ''), 'B12 面板 run：toast 反馈');
    } catch (e) { ok(false, 'B10 面板 run 真跑抛异常: ' + (e && e.message)); }
  }
}
// ---------- B13 非法脏值回落：aiPaneSideOf 对脏 settings 回落 right（换位读真源口径不变） ----------
{
  const doc = mkDoc();
  const sb3 = { console, document: doc, module: { exports: {} }, settings: { aiPaneSide: 'bogus' }, persist: () => {}, ovResizeCharts: () => {}, toast: () => {} };
  try {
    vm.runInNewContext(sideRegion(R) + '\nmodule.exports = { s: aiPaneSideOf() };', sb3, { timeout: 5000 });
    ok(sb3.module.exports.s === 'right', 'B13 脏 settings.aiPaneSide 回落 right（口径不变）');
  } catch (e) { ok(false, 'B13 沙箱异常: ' + (e && e.message)); }
}

// ==================================================================
section('C 带牙（变异必须翻红）');
function teeth(mutName, mutate, assertFn) {
  const mutated = mutate(R);
  ok(mutated !== R, 'C0(' + mutName + ') 变异确实改了源');
  const sb = mkSandbox(mutated);
  let red = false;
  try { red = !assertFn(sb, mutated); } catch (_) { red = true; }
  ok(red, 'C(' + mutName + ') 摘除后判据翻红');
}
// T1 绑定目标改名 → 点击无入口（listener 不再注册）
teeth('T1 摘绑定', (s) => s.replace("el('ai-side-flip').addEventListener", "el('ai-side-flip-gone').addEventListener"),
  (sb) => {
    if (!sb) return false;
    return !!sb.__calls.listeners.find((l) => l[0] === 'ai-side-flip' && l[1] === 'click');
  });
// T2 摘 persist → 换位不落盘（重启即丢，可观测行为）
teeth('T2 摘 persist', (s) => s.replace("persist({ aiPaneSide: s });", ";"),
  (sb) => {
    const fn = sb && sb.__calls.listeners.find((l) => l[0] === 'ai-side-flip' && l[1] === 'click');
    if (!fn) return false;
    fn[2]();
    return sb.__calls.persists.length === 1;
  });
// T3 摘 toast → 点击无反馈（可观测行为）。★ /g：R 里同字面 toast 出现两处（面板项行 + handler 行），
//    不带 /g 只摘先出现的面板项行，handler 的 toast 原样留着 → 牙打不中，测出假绿。
teeth('T3 摘 toast', (s) => s.replace(/toast\('AI 面板已移到' \+ \(r === 'left' \? '左侧' : '右侧'\)\);/g, ";"),
  (sb) => {
    const fn = sb && sb.__calls.listeners.find((l) => l[0] === 'ai-side-flip' && l[1] === 'click');
    if (!fn) return false;
    fn[2]();
    return sb.__calls.toasts.length === 1;
  });
// T4 命令面板项被删 → 静态判据翻红
{
  const mutated = R.replace(/\n  \{ id: 'ai-side',[\s\S]*?\},\n/, '\n');
  ok(mutated !== R, 'C0(T4) 变异确实改了源');
  ok(!paletteEntry(mutated), 'C(T4) 删命令面板项后 A5 判据翻红');
}

console.log('\n==========================================');
console.log((fail === 0 ? 'ALL GREEN' : 'FAILED') + '  ' + pass + ' pass / ' + fail + ' fail');
if (fail) { console.log('failures:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
