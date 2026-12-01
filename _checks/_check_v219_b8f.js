/* ============================================================================
 * _check_v219_b8f.js —— v2.19「本批顺手修复的既有缺陷」门禁（**两处，均非本批引入**）
 *
 * ① closeFloat「重入关闭」缺陷（引入点 26b0003）：
 *   基线 54f2420 的 closeFloat（renderer.js）在「关闭动画进行中再次 close」时，无条件**先自增
 *   __closeGen**、再命中 `__closing` 早返回 → 在飞的 finish 因 gen 失配而 `return`，永不 `.hidden`
 *   → 遮罩卡留。触发链：openModal OK 分支内部 closeModal() + 调用点（如 openAiChatHistory
 *   「继续此会话」:6179）再 closeModal()。修法：把 `__closing` 早返回与「已 hidden」幂等分支
 *   **挪到 __closeGen 自增之前**。
 *
 * ② 插入面板 opener 空引用（v2.16 M4-4 遗留）：
 *   showInsertPanel() 末尾锚在 `el('btn-insert')`，该钮已在 v2.16 M4-4 摘除 → 恒为 null，
 *   `getBoundingClientRect()` 抛 TypeError（每次调用都抛，定位/origin 整段被跳过）。
 *   修法：改「可判定的回退锚」（activeElement → 其次不锚定），不用兜底空对象。
 *
 * 覆盖：
 *   A ① 标记区存在且唯一、标记独立整行
 *   B ① ★ 顺序不变量：`__closing` 早返回出现在 `__closeGen` 自增之前（+ 变异自证）
 *   C ① 免于回归：cancelClose 的 gen 自增保留（真·新开接管旧关闭）
 *   D ① 「已 hidden」幂等分支仍在早返回/自增之前，且含 onDone（不可漏）
 *   E ① 功能级：双关闭重入后遮罩 hidden（+ 变异自证）、单关闭、开取消关、已 hidden 幂等
 *   F ② 标记区存在、修复块内不再引用 el('btn-insert')、showInsertPanel() 直跑不抛
 *        （+ 变异自证：坏锚 → 抛）、面板仍先 remove('hidden')
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v219_b8f.js）；收尾显式 process.exit。
 * ★ 红线口径：红 = 把修复块回退到坏序/坏锚（本文件以「变异体」内置该回退），**不是**「切到没有
 *   标记的旧基线」——后者会让本门禁崩在 new Function 而非判红。故各场景一律 try/catch 降级为断言 FAIL。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  if (String(pristine) === String(mutated)) { ok(false, '有牙自证：' + name, '\u2605 牙失效（原样与变异结果相同，变异 no-op）'); return; }
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function between(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return (j < 0) ? src.slice(i + a.length) : src.slice(i + a.length, j);
}
// ⚠ 【已知限制 · v2.19 gates-hygiene 立案 / v2.19.1 待根治】（本文件为 codeOnly 基准版，b1 / b3 同源）
//   本状态机**不识别正则字面量**：renderer.js:1944 正则字符类内嵌反引号、:1945 内嵌单引号，
//   三引号状态机在此 desync → 此后 `//` 注释**不再剥离**（实测泄漏 393 行）。
//   ★ 受影响断言族 = `cnt(src, X) === N`：cnt 是裸计数，注释里出现同名词即虚增 N → 有**假绿**风险。
//   根治方向：codeOnly 增加「正则字面量感知」（第二真源）；b1 / b3 / b8f 三份须同步替换。
/** 剥掉注释（保留字符串字面量内容）——扫源码前必做，否则自己的注释会假命中
 *  ★ v3.12.11 根治【已知限制】：补「正则字面量感知」——st=0 遇 `/`（非 //、非 /*）时按
 *    前一有效字符判定 除法 vs 正则：标识符/数字/右括号/串尾后 = 除法；运算符/左括号/
 *    return 等关键字后 = 正则。正则体整段消费（含 [char-class]、\\ 转义、gimsuyvd 标志），
 *    不进输出流——正则内嵌的反引号/单引号不再把三态机带偏（renderer.js:1944/1945 案发点失效）。
 *    ★ 副作用 = cnt 口径变准：既往被泄漏注释虚增的计数回落，受影响断言已随之显式重基线。 */
function codeOnly(src) {
  let out = ''; let st = 0; let i = 0;
  const s = String(src);
  const RE_KEYWORDS = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'do', 'else', 'case', 'yield', 'await']);
  const rePrecedes = (o) => {
    let k = o.length - 1;
    while (k >= 0 && /\s/.test(o[k])) k--;
    if (k < 0) return true;
    const c = o[k];
    if (/[A-Za-z0-9_$)\]`"]/.test(c)) {
      // 标识符结尾：return /re/ 这类关键字后仍是正则
      let e = k;
      while (e >= 0 && /[A-Za-z0-9_$]/.test(o[e])) e--;
      const word = o.slice(e + 1, k + 1);
      return RE_KEYWORDS.has(word);
    }
    return true; // 运算符 / 左括号后 → 正则字面量
  };
  while (i < s.length) {
    const c = s[i]; const d = s[i + 1];
    if (st === 0) {
      if (c === '/' && d === '/') { st = 1; i += 2; continue; }
      if (c === '/' && d === '*') { st = 2; i += 2; continue; }
      if (c === "'") { st = 3; out += c; i++; continue; }
      if (c === '"') { st = 4; out += c; i++; continue; }
      if (c === '`') { st = 5; out += c; i++; continue; }
      if (c === '/' && rePrecedes(out)) {
        // 正则字面量：整段消费不进输出（[char-class] 内的 / 不收口；\\ 转义跳双字）
        let j = i + 1; let inCls = false;
        while (j < s.length) {
          const cj = s[j];
          if (cj === '\\') { j += 2; continue; }
          if (cj === '[') inCls = true;
          else if (cj === ']') inCls = false;
          else if (cj === '/' && !inCls) break;
          j++;
        }
        let e = j + 1;
        while (e < s.length && /[gimsuyvd]/.test(s[e])) e++;
        i = e; continue;
      }
      out += c; i++; continue;
    }
    if (st === 1) { if (c === '\n') { st = 0; out += c; } i++; continue; }
    if (st === 2) { if (c === '*' && d === '/') { st = 0; i += 2; continue; } i++; continue; }
    if (c === '\\') { out += c + (d === undefined ? '' : d); i += 2; continue; }
    if (st === 3 && c === "'") { st = 0; out += c; i++; continue; }
    if (st === 4 && c === '"') { st = 0; out += c; i++; continue; }
    if (st === 5 && c === '`') { st = 0; out += c; i++; continue; }
    out += c; i++; continue;
  }
  return out;
}
const cnt = (s, sub) => String(s).split(sub).length - 1;

const R = readSrc('renderer.js');

// 标记区（唯一化锚；函数一挪会静默空串，故 A 段先断言标记存在）
const B8F_B = '/* v2.19_B8F_CLOSEFLOAT_BEGIN */';
const B8F_E = '/* v2.19_B8F_CLOSEFLOAT_END */';
const REGION = between(R, B8F_B, B8F_E);
const CODE = codeOnly(REGION);

const GUARD = 'if (elm.__closing) return;';      // 重入早返回
const BUMP = 'elm.__closeGen = gen;';            // 「接管凭据」自增
const HIDDEN_CHK = "classList.contains('hidden')";

// ② 插入面板 opener 标记区
const B8I_B = '/* v2.19_B8I_INSERTANCHOR_BEGIN */';
const B8I_E = '/* v2.19_B8I_INSERTANCHOR_END */';
const REGION2 = between(R, B8I_B, B8I_E);
const CODE2 = codeOnly(REGION2);
// 坏锚（修复前的原始尾巴）——变异体用它整段替换修复块
const BUGGY_TAIL = [
  "  const r = el('btn-insert').getBoundingClientRect();",
  '  const maxY = window.innerHeight - insertPanelEl.offsetHeight - 10;',
  "  insertPanelEl.style.left = Math.max(10, Math.min(r.left, window.innerWidth - insertPanelEl.offsetWidth - 10)) + 'px';",
  "  insertPanelEl.style.top = Math.max(10, Math.min(r.bottom + 6, maxY)) + 'px';",
  '  playOpen(insertPanelEl);',
  "  setOrigin(insertPanelEl, el('btn-insert'));",
].join('\n');
const buggyInsertSrc = () => (REGION2 ? R.replace(REGION2, BUGGY_TAIL) : R);

// ★ 顺序不变量：早返回必须出现在 gen 自增之前
const orderOK = (code) => {
  const g = String(code).indexOf(GUARD);
  const b = String(code).indexOf(BUMP);
  return g >= 0 && b >= 0 && g < b;
};
// 变异：把早返回挪到自增**之后**（复现修复前的 bug 序）
const reordered = (src) => String(src).replace(GUARD, '').replace(BUMP, BUMP + ' ' + GUARD);

// ---------------- 功能级 harness：抽 closeFloat 真源码 + stub DOM 直跑 ----------------
function mkElm(hidden) {
  const classes = new Set(hidden ? ['hidden'] : []);
  return {
    __closing: false, __closeGen: 0, __classes: classes,
    classList: {
      contains: (c) => classes.has(c),
      add: (c) => { classes.add(c); },
      remove: (c) => { classes.delete(c); },
    },
    addEventListener: () => {}, removeEventListener: () => {},
  };
}
function extractFn(src, name) {
  const m = String(src).match(new RegExp('function ' + name + '\\s*\\([^)]*\\)\\s*\\{[\\s\\S]*?\\n\\}'));
  return m ? m[0] : '';
}
function loadFns(regionText) {
  const fnSrc = extractFn(regionText, 'closeFloat');
  if (!fnSrc) throw new Error('标记区内未抽到 closeFloat（区缺失 / 函数签名变了）');
  const body = fnSrc + '\n' + extractFn(R, 'cancelClose') +
    '\nreturn { closeFloat, cancelClose };';
  return new Function('window', 'motionReduce', 'setTimeout', 'clearTimeout', body)(
    { AnimationEvent: function AnimationEvent() {} }, function () { return false; }, setTimeout, clearTimeout);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// 场景统一容错：抽源码失败 / 直跑异常 → 记 false（**红**），不抛未捕获异常（避免红证据变成堆栈噪声）
async function scen(run) { try { return await run(); } catch (_) { return false; } }
async function scenDouble(regionText) {          // 双关闭重入 → 期望 hidden
  return scen(async () => {
    const F = loadFns(regionText); const elm = mkElm(false);
    F.closeFloat(elm, () => {});
    F.closeFloat(elm, () => {});                    // 重入（模拟调用点再 closeModal）
    await sleep(340);
    return elm.__classes.has('hidden');
  });
}
async function scenSingle(regionText) {          // 单关闭 → 期望 hidden
  return scen(async () => {
    const F = loadFns(regionText); const elm = mkElm(false);
    F.closeFloat(elm, () => {});
    await sleep(340);
    return elm.__classes.has('hidden');
  });
}
async function scenCancel(regionText) {          // 关闭中「新开」取消 → 期望不 hidden 且态干净
  return scen(async () => {
    const F = loadFns(regionText); const elm = mkElm(false);
    F.closeFloat(elm, () => {});
    F.cancelClose(elm);
    await sleep(340);
    return !elm.__classes.has('hidden') && elm.__closing === false && !elm.__classes.has('is-closing');
  });
}
function scenIdem(regionText) {                  // 已 hidden → 幂等收尾（onDone 必被调）
  try {
    const F = loadFns(regionText); const elm = mkElm(true);
    let done = 0;
    F.closeFloat(elm, () => { done++; });
    return done === 1 && elm.__classes.has('hidden') && elm.__closing === false;
  } catch (_) { return false; }
}

// ---------------- ② 功能级 harness：抽 showInsertPanel 真源码 + stub DOM 直跑 ----------------
function mkInsertPanel() {
  const classes = new Set(['hidden']);
  return {
    innerHTML: '', style: { left: '', top: '', setProperty() {} },
    offsetWidth: 300, offsetHeight: 560,
    classList: { contains: (c) => classes.has(c), add: (c) => classes.add(c), remove: (c) => classes.delete(c) },
    appendChild() {},
    getBoundingClientRect: () => ({ left: 0, top: 0, right: 300, bottom: 560, width: 300, height: 560 }),
    __classes: classes,
  };
}
function mkStubDoc(activeEl) {
  return {
    activeElement: activeEl === undefined ? null : activeEl,
    body: {}, documentElement: {},
    createElement: () => ({ className: '', textContent: '', title: '', style: {}, appendChild() {}, addEventListener() {} }),
  };
}
const MD_SYNTAX_STUB = [{ group: 'G', items: [{ tk: '**', label: '粗体', insert: '****', memo: '' }] }];
function loadShowInsertPanel(src, activeEl) {
  const fn = extractFn(src, 'showInsertPanel');
  if (!fn) throw new Error('未抽到 showInsertPanel');
  const panel = mkInsertPanel();
  const doc = mkStubDoc(activeEl);
  // ★ el('btn-insert') 恒 null —— 复刻真实 DOM（该钮已在 v2.16 M4-4 摘除）
  const elStub = (id) => (id === 'btn-insert'
    ? null
    : { getBoundingClientRect: () => ({ left: 10, top: 10, right: 60, bottom: 40, width: 50, height: 30 }) });
  const run = new Function(
    'MD_SYNTAX', 'insertPanelEl', 'window', 'document', 'el', 'playOpen', 'setOrigin', 'insertText', 'hideInsertPanel',
    fn + '\nreturn showInsertPanel;'
  )(MD_SYNTAX_STUB, panel, { innerHeight: 800 }, doc, elStub, () => {}, () => {}, () => {}, () => {});
  return { run, panel };
}
function scenInsertNoThrow(src, activeEl) {
  try { loadShowInsertPanel(src, activeEl).run(); return true; } catch (_) { return false; }
}
function scenInsertShows(src) {
  try { const { run, panel } = loadShowInsertPanel(src); run(); return !panel.__classes.has('hidden'); } catch (_) { return false; }
}

console.log('===== v2.19 B8F 门禁：closeFloat 重入关闭缺陷修复 =====');

// ---------- A ----------
section('A. 标记区（存在 / 唯一 / 独立整行）');
{
  const onOwnLine = (src, mk) => new RegExp('^' + mk.replace(/[.*+?^${}()|[\]\\]/g, '\\$&') + '$', 'm').test(src);
  ok(cnt(R, B8F_B) === 1 && cnt(R, B8F_E) === 1, '标记 BEGIN / END 各出现 1 次', 'B=' + cnt(R, B8F_B) + ' E=' + cnt(R, B8F_E));
  ok(onOwnLine(R, B8F_B) && onOwnLine(R, B8F_E), '标记均独立整行（不带说明文字）', '');
  ok(REGION.length > 0 && /function closeFloat\s*\(/.test(REGION), '标记区内含 closeFloat 定义', 'len=' + REGION.length);
}

// ---------- B ----------
section('B. ★ 顺序不变量：__closing 早返回 早于 __closeGen 自增');
ok(orderOK(CODE), 'codeOnly(区) 中「早返回」位置 < 「gen 自增」位置',
  'guard@' + CODE.indexOf(GUARD) + ' bump@' + CODE.indexOf(BUMP));
hasTeeth('closeFloat 早返回早于 gen 自增（顺序不变量）', orderOK, CODE, codeOnly(reordered(REGION)));

// ---------- C ----------
section('C. 免于回归：cancelClose 的 gen 自增保留');
{
  const cancelSrc = extractFn(R, 'cancelClose');
  ok(/__closeGen\s*=\s*\(elm\.__closeGen \|\| 0\) \+ 1;/.test(codeOnly(cancelSrc)),
    'cancelClose 仍自增 __closeGen（真·新开接管旧关闭，唯一正确自增理由）', '');
}

// ---------- D ----------
section('D. 「已 hidden」幂等分支：位置正确且 onDone 不漏');
ok(CODE.includes('if (onDone) onDone();'), '区内含 onDone() 调用（幂等收尾不可漏）', '');
ok(CODE.indexOf(HIDDEN_CHK) >= 0 && CODE.indexOf(HIDDEN_CHK) < CODE.indexOf(GUARD),
  '「已 hidden」分支也在早返回/自增之前（先收尾再判重入）', 'hidden@' + CODE.indexOf(HIDDEN_CHK) + ' guard@' + CODE.indexOf(GUARD));

// ---------- E ----------
section('E. 功能级：真源码 + stub DOM 直跑');
(async () => {
  const dblPristine = await scenDouble(REGION);
  const dblMutated = await scenDouble(reordered(REGION));
  ok(dblPristine, '双关闭重入 → 遮罩 hidden（本缺陷的复现用例，修复后必须 PASS）', '');
  hasTeeth('双关闭重入后 hidden（功能级）', (b) => b === true, dblPristine, dblMutated);
  ok(await scenSingle(REGION), '单关闭 → 遮罩 hidden（未弄坏常规路径）', '');
  ok(await scenCancel(REGION), '关闭中「新开」取消 → 不 hidden 且 __closing/is-closing 已清（未弄坏接管路径）', '');
  ok(scenIdem(REGION), '已 hidden → 幂等收尾且 onDone 被调 1 次', '');

  // ---------- F ----------
  section('F. 插入面板 opener 空引用修复（v2.16 M4-4 遗留）');
  ok(cnt(R, B8I_B) === 1 && cnt(R, B8I_E) === 1, '② 标记 BEGIN / END 各出现 1 次', 'B=' + cnt(R, B8I_B) + ' E=' + cnt(R, B8I_E));
  ok(REGION2.length > 0, '② 标记区非空', 'len=' + REGION2.length);
  ok(CODE2.indexOf("el('btn-insert')") < 0, '② 修复块内不再引用 el(\'btn-insert\')（坏锚已除）', '');
  {
    const fnSrc = codeOnly(extractFn(R, 'showInsertPanel'));
    ok(fnSrc.length > 0 && fnSrc.indexOf("el('btn-insert')") < 0,
      '② showInsertPanel 全文（去注释）不再引用 el(\'btn-insert\')', '');
    ok(/classList\.remove\('hidden'\)/.test(fnSrc), '② 面板仍先 remove(\'hidden\') 再定位（未丢显隐）', '');
  }
  const insPristine = scenInsertNoThrow(R);
  const insMutated = scenInsertNoThrow(buggyInsertSrc());
  ok(insPristine === true, '② ★ showInsertPanel() 直跑不再抛（真源码 + stub DOM，el(\'btn-insert\') 恒 null）', '');
  hasTeeth('坏锚 el(\'btn-insert\') → 抛异常（修前必能测到抛）', (b) => b === true, insPristine, insMutated);
  ok(scenInsertShows(R) === true, '② 修复后面板仍能显示（remove(\'hidden\') 生效）', '');
  ok(scenInsertNoThrow(R, { getBoundingClientRect: () => ({ left: 5, top: 5, right: 55, bottom: 35, width: 50, height: 30 }) }) === true,
    '② 有可见 activeElement 时仍不抛（走回退锚分支）', '');
  ok(scenInsertNoThrow(R, null) === true, '② 无 activeElement（body 情形）时仍不抛（走不锚定分支）', '');

  console.log('\n================ 汇总 ================');
  console.log('v2.19 B8F「本批顺手修的既有缺陷」门禁：pass=' + pass + ' fail=' + fail + '  (有牙自证 ' + teeth + ' 条)');
  console.log('  ① closeFloat 重入关闭（A–E）  ② 插入面板 opener 空引用（F）');
  if (fails.length) console.log('FAILED: ' + fails.join(' | '));
  process.exit(fail ? 1 : 0);
})();
