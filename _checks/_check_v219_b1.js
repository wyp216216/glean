/* ============================================================================
 * _check_v219_b1.js —— v2.19 B-批1「B3 阅读态遮挡 + B2 球几何 + B4 退役顶栏 AI」专项门禁
 *
 * 覆盖（逐条对应需求 B3 / B2 / B4）：
 *   B3  阅读态浮现条 #zen-bar 过渡同源化（0.2s 字面量 → var(--motion-normal)）
 *       + z-index==22 反向钉（层级表是既有契约，防误改）
 *   B2  悬浮球动作环几何：step 公式含 MIN_STEP(29.92°) 且旧 90/(N-1) 已退役
 *       + --r:92px 反向钉（v2.19.1 半径收紧，钉随实现搬家）
 *   B4  退役 #btn-ai-topbar：三文件零残留（唯一形态锚）+ 三重承接替身正向钉
 *   Z   有牙自证（原样 PASS / 变异 FAIL，repAll 全局替换）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_b1.js）。
 *   切片一律用 X_BEGIN / X_END 块注释标记区（标记独立整行、说明移下一行）。
 *   扫描类断言先 codeOnly；反向下钉锚具名常量 / 带引号字面量 / 唯一形态正则。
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
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// ★ 变异全局替换（String.replace 只替首处，新增同款字符串会让旧牙静默失效）
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
// ★ v2.19 gates-hygiene：注释剥离统一为「语言分派」——
//   · JS（renderer.js）→ 状态机版 codeOnly，与 _check_v219_b8f.js **逐字节同源**，保留字符串/模板
//     字面量内容。原朴素双正则会误吃字面量里的 `//`（如 'http://…' 被截成 'http: ）；实测同一
//     renderer.js 上两种实现差 25,737 字符。
//   · HTML → htmlNC（只去 <!-- -->）；CSS → cssNC（只去 /* */）。JS 状态机不可跨语言复用：
//     对 index.html 会把整份塌成 1,121 字符（把 HTML 注释/属性引号当 JS 串处理而失配）。
// ⚠ 【已知限制 · v2.19 gates-hygiene 立案 / v2.19.1 待根治】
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
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
// 取 [a, b) 之间的切片：a 起点（不含）、b 终点（不含）皆不入 slice；缺 a → 空串，缺 b → 到末尾。
// （v2.19 gates-hygiene：B4-7 由「全文件子串存在性」收窄为「分发区切片」判据时引入。）
function sliceBetween(src, a, b) {
  const s = String(src == null ? '' : src);
  const i = s.indexOf(a);
  if (i < 0) return '';
  const j = s.indexOf(b, i + a.length);
  return s.slice(i, j < 0 ? s.length : j);
}
// 取某选择器的规则体（CSS）：从 `sel {` 到其后第一个 `}`（简易，够用）
function ruleIn(css, sel) {
  const i = css.indexOf(sel + ' {');
  if (i < 0) return '';
  const j = css.indexOf('}', i);
  return j < 0 ? '' : css.slice(i + sel.length, j);
}
// 取 CSS 源里「选择器行 + 其规则体」的原文（含选择器，不含其它规则）
function ruleRaw(css, sel) {
  const i = css.indexOf(sel + ' {');
  if (i < 0) return '';
  const j = css.indexOf('}', i);
  return j < 0 ? '' : css.slice(i, j + 1);
}

const H = readSrc('index.html');
const R = readSrc('renderer.js');
const S = readSrc('styles.css');
const HNC = htmlNC(H);
const RNC = codeOnly(R);
const SNC = cssNC(S);

console.log('===== v2.19 B批1 门禁：B3 阅读态遮挡 + B2 球几何 + B4 退役顶栏 AI =====');

/* ==========================================================================
 * B3. #zen-bar 过渡同源化
 * ========================================================================== */
section('B3. 阅读态浮现条 #zen-bar 过渡同源化 + z-index 反向钉');
{
  const zenRaw = ruleRaw(S, '#zen-bar');
  ok(zenRaw.length > 0, 'B3-0 #zen-bar 规则存在');
  const zenBody = ruleIn(S, '#zen-bar');
  // 正向：transition 含 var(--motion-normal) 与 var(--ease-inout)
  ok(/transition:[\s\S]*var\(--motion-normal\)/.test(zenBody),
    'B3-1 ★ #zen-bar transition 含 var(--motion-normal)（与 #topbar 收起同源）');
  ok(/transition:[\s\S]*var\(--ease-inout\)/.test(zenBody),
    'B3-2 #zen-bar transition 含 var(--ease-inout)');
  // ★ 反向：transition 内零字面量时长（\d+\.?\d*s）
  const transLine = (zenBody.match(/transition\s*:[^;]*;?/) || [''])[0];
  ok(transLine.length > 0 && !/\d+\.?\d*m?s/.test(transLine),
    'B3-3 ★ #zen-bar transition 零字面量时长（不再出现 0.2s）', transLine.trim());
  // 反向钉：z-index 仍为 22（层级表既有契约，不得插值）
  ok(/z-index:\s*22\s*;/.test(zenBody), 'B3-4 ★ 反向钉：#zen-bar z-index 仍为 22（未被误改）');
}

/* ==========================================================================
 * B2. 悬浮球动作环几何
 * ========================================================================== */
section('B2. 悬浮球动作环几何：step 公式扩角 + 半径反向钉');
{
  const RB = '/* V219_B1_B2_GEO_BEGIN */';
  const RE = '/* V219_B1_B2_GEO_END */';
  ok(R.indexOf(RB) >= 0 && R.indexOf(RE) > R.indexOf(RB), 'B2-0 几何标记区存在（V219_B1_B2_GEO_BEGIN/END）');
  const raw = R.slice(R.indexOf(RB), R.indexOf(RE) + RE.length);
  const reg = codeOnly(raw);
  ok(reg.length > 0, 'B2-0b 几何区体非空（codeOnly 后）', 'len=' + reg.length);
  // 反向：旧 90/(N-1) 形态已退役
  ok(!/90\s*\/\s*\(list\.length\s*-\s*1\)/.test(RNC),
    'B2-1 ★ 反向:旧 90/(list.length-1) 形态已退役');
  // 正向：最小不重叠角距 + 「较小者」公式
  ok(/readBubbleStepMin|minStep/.test(reg) && /Math\.max\(\s*minStep/.test(reg),
    'B2-2 ★ step = Math.max(minStep, 180/(N-1))（含最小角距读入 + 较大者取法）');
  ok(/readBubbleStepMin\(\)/.test(reg), 'B2-2b 最小角距来自 readBubbleStepMin()（读 CSS 变量，JS 不写死 132/38）');
  ok(!/132/.test(reg) && !/\b38\b/.test(reg), 'B2-2c ★ 几何区内不出现字面量 132/38（单源：常量只在 CSS）');
  ok(/step\s*=\s*list\.length/.test(reg), 'B2-3 step 赋值在标记区内（单元1 落地）');
  ok(/startA/.test(reg) && /rawAxis/.test(reg) && /fanA/.test(reg) && /startA\s*=\s*fanA/.test(reg),
    'B2-3b 起点角 = 夹取后扇心 − span/2（半圆以扇心居中；v2.19 环几何修正后扇心可被视口夹取）');
  // CSS 侧最小角距变量
  ok(/--bubble-step-min:\s*29\.92deg/.test(S), 'B2-3c ★ styles.css .bubble-ring 定义 --bubble-step-min: 29.92deg（几何真源在 CSS；v2.19.1 随半径 92 按公式重算）');
  // 单元2：方位自适应
  ok(/function\s+bubbleAxisAngle\s*\(/.test(RNC), 'B2-5 ★ 单元2:bubbleAxisAngle() 存在（轴心随球位）');
  ok(/Math\.atan2\(\s*dy\s*,\s*dx\s*\)/.test(RNC), 'B2-5b ★ 轴心角 = atan2(球心→视口中心)（非恒定 225°）');
  ok(!/startA\s*=\s*225\s*-/.test(RNC), 'B2-5c ★ 反向:起点角不再硬写 225（方位自适应已接管）');
  // 半径反向钉：--r : 92px（v2.19.1 由 132 收紧，钉值随实现搬家，防回弹）
  const itemBody = ruleIn(S, '.bubble-item');
  ok(/--r:\s*92px\s*;/.test(itemBody), 'B2-4 ★ 反向钉:--r:92px 仍不动（v2.19.1 收紧后防回弹；半径不应再增大）');
  // ★ v2.19 环几何修正：扇心角视口夹取（step=180/(N-1) / span=180 / 半径公式**全部不动**）
  ok(/function clampBubbleFanAxis\(/.test(RNC),
    'B2-6 ★ 扇心角视口夹取函数存在（B2 单元2「扇向自适应」的延伸：别把自己甩出视口）');
  ok(/Math\.acos\(/.test(RNC) && /Math\.asin\(/.test(RNC) && /FAN_SAFE/.test(RNC),
    'B2-6b ★ 夹取走解析式（acos/asin 反解违规弧 + FAN_SAFE 安全边），非角度搜索');
  ok(!/for\s*\(\s*(?:let|var)\s+\w+\s*=\s*0\s*;\s*\w+\s*<\s*(?:3[0-9]0|360)/.test(RNC),
    'B2-6c ★ 反向钉：夹取内无「逐度试角」循环（那种实现会随窗口尺寸抖动、断言无法锚）');
  ok(/dataset\.fanAxis\s*=\s*String\(fanA\)/.test(reg) && /dataset\.fanFit\s*=\s*fit\.status/.test(reg),
    'B2-6d ★ 夹取结果（fanAxis）与状态（fanFit）落 dataset → 探针可锚定');
  ok(/status:\s*'infeasible'/.test(RNC) && /return miss;/.test(RNC),
    'B2-6e ★ 不可行兜底 = 原样返回 rawAxis（status=infeasible；不崩、不缩半径、不改 step）');
  // CSS 侧夹取读入的半宽真源（与 --bubble-step-min / --r 同处）
  ok(/--bubble-item-half:\s*19px/.test(S),
    'B2-6f ★ styles.css .bubble-ring 定义 --bubble-item-half: 19px（夹取读入的几何真源）');
}

/* ==========================================================================
 * B4. 退役 #btn-ai-topbar
 * ========================================================================== */
section('B4. 退役 #btn-ai-topbar：零残留 + 三重承接替身');
{
  // 反向（唯一形态锚，禁裸词）
  ok(!/id="btn-ai-topbar"/.test(HNC), 'B4-1 ★ 反向:index.html 零 id="btn-ai-topbar"');
  ok(!/el\('btn-ai-topbar'\)/.test(RNC), 'B4-2 ★ 反向:renderer.js 零 el(\'btn-ai-topbar\')');
  ok(!/#btn-ai-topbar/.test(SNC), 'B4-3 ★ 反向:styles.css 零 #btn-ai-topbar 规则');
  // 正向替身（三重承接，team-lead 裁定必须真写）
  ok(/id="ai-rail-ai"/.test(HNC), 'B4-4 ★ 正向替身:index.html 有 #ai-rail-ai（折叠态承接）');
  ok(/id="ai-pane"/.test(HNC), 'B4-5 ★ 正向替身:index.html 有 #ai-pane（面板本体仍在）');
  ok(/id:\s*'ai'[\s\S]{0,200}toggleAiPane\(\)/.test(RNC) || /\{\s*id:\s*'ai'[\s\S]*?toggleAiPane/.test(RNC),
    'B4-6 ★ 正向替身:CMD_ITEMS 含 {id:\'ai\', … run:()=>toggleAiPane()}');
  // ★ v2.19 gates-hygiene：原断言是跨全文件子串存在性（/Ctrl\+Shift\+A/ + /toggleAiPane/）——
  //   把 document keydown 里真绑定整行改成 `if (false)` 后仍 PASS（reviewer 变异实证，B4-7 假绿）。
  //   收窄到「a 绑定区」切片（前一支 z、后一支 s 为稳定界，与目标行解耦），
  //   要求「shiftKey + 'a' 比较 + toggleAiPane()」三者同切片。
  {
    const KDA = sliceBetween(R,
      "if (mod && e.shiftKey && e.key.toLowerCase() === 'z') {",
      "if (mod && e.key.toLowerCase() === 's') {");
    ok(KDA.length > 0
      && /if\s*\(\s*mod\s*&&\s*e\.shiftKey\s*&&\s*e\.key\.toLowerCase\(\)\s*===\s*'a'\s*\)/.test(KDA)
      && /toggleAiPane\(\)/.test(KDA),
      'B4-7 ★ 正向替身:document keydown 分发含 Ctrl+Shift+A → toggleAiPane()（同切片，非全文件子串）',
      'sliceLen=' + KDA.length);
  }
}

/* ==========================================================================
 * Z. 有牙自证
 * ========================================================================== */
section('Z. 有牙自证（原样 PASS / 变异 FAIL）');
{
  // B3-3 牙：把 #zen-bar 规则内的 transition 换回 0.2s → 字面量检测翻红（变异按规则体定位，跨行安全）
  const mutateZenTrans = (src) => {
    const i = src.indexOf('#zen-bar {');
    if (i < 0) return src;
    const j = src.indexOf('}', i);
    const body = src.slice(i, j);
    const bodyMut = repAll(body, 'var(--motion-normal) var(--ease-inout)', '0.2s ease-out');
    return src.slice(0, i) + bodyMut + src.slice(j);
  };
  hasTeeth('B3 #zen-bar 过渡零字面量时长',
    (src) => {
      const b = ruleIn(src, '#zen-bar');
      const t = (b.match(/transition\s*:[^;]*;?/) || [''])[0];
      return t.length > 0 && !/\d+\.?\d*m?s/.test(t);
    },
    S, mutateZenTrans(S));
  // B3-1 牙：把 #zen-bar 规则内 var(--motion-normal) 换掉 → 正向钉翻红
  hasTeeth('B3 #zen-bar transition 含 var(--motion-normal)',
    (src) => /transition:[\s\S]*var\(--motion-normal\)/.test(ruleIn(src, '#zen-bar')),
    S, (src) => {
      const i = src.indexOf('#zen-bar {');
      const j = src.indexOf('}', i);
      return src.slice(0, i) + repAll(src.slice(i, j), 'var(--motion-normal)', 'var(--motion-slow)') + src.slice(j);
    });
  // B2-1 牙：把新公式还原成 90/(list.length-1) → 反向钉翻红
  hasTeeth('B2 旧 90/(list.length-1) 已退役',
    (src) => !/90\s*\/\s*\(list\.length\s*-\s*1\)/.test(codeOnly(src)),
    R, repAll(R, 'Math.max(minStep, span / (list.length - 1))', '(list.length > 1 ? 90 / (list.length - 1) : 0)'));
  // B2-2 牙：把 minStep 读入删除 → 正向钉翻红（锚与上牙区分：只改 minStep 参数，不动整体公式）
  hasTeeth('B2 step 用 minStep（较大者取法）',
    (src) => /minStep/.test(codeOnly(src)) && /Math\.max\(\s*minStep/.test(codeOnly(src)),
    R, repAll(R, 'Math.max(minStep, span', 'Math.max(0 * minStep, span'));
  // B2-3c 牙：CSS 最小角距变量改写 → 正向钉翻红
  hasTeeth('B2 styles.css --bubble-step-min 仍 29.92deg',
    (src) => /--bubble-step-min:\s*29\.92deg/.test(src),
    S, repAll(S, '--bubble-step-min: 29.92deg', '--bubble-step-min: 12deg'));
  // B2-5 牙：把轴心退回恒定 225 → 单元2 正向钉翻红
  hasTeeth('B2 轴心角随球位（at2 非恒定 225）',
    (src) => /Math\.atan2\(\s*dy\s*,\s*dx\s*\)/.test(codeOnly(src)),
    R, repAll(R, 'Math.atan2(dy, dx) * 180 / Math.PI', 'FALLBACK'));
  // B4-1 牙：把 id="btn-ai-topbar" 加回 → 反向钉翻红（与断言同源：HTML 用 htmlNC）
  hasTeeth('B4 index.html 零 id="btn-ai-topbar"',
    (src) => !/id="btn-ai-topbar"/.test(htmlNC(src)),
    H, repAll(H, '<button id="btn-theme"', '<button id="btn-ai-topbar">&#10022; AI</button>\n      <button id="btn-theme"'));
  // B4-7 牙：把 document keydown 里 Ctrl+Shift+A 真绑定整行改成 `if (false)` → 切片判据翻红
  //   （reviewer 已验证此为有效翻红方式；切片尚在、toggleAiPane() 尚在，唯独 `'a'` 比较消失 → FAIL）
  hasTeeth('B4 Ctrl+Shift+A 分发绑定在（切片判据）',
    (src) => {
      const kd = sliceBetween(src,
        "if (mod && e.shiftKey && e.key.toLowerCase() === 'z') {",
        "if (mod && e.key.toLowerCase() === 's') {");
      return kd.length > 0
        && /if\s*\(\s*mod\s*&&\s*e\.shiftKey\s*&&\s*e\.key\.toLowerCase\(\)\s*===\s*'a'\s*\)/.test(kd)
        && /toggleAiPane\(\)/.test(kd);
    },
    R, repAll(R, "if (mod && e.shiftKey && e.key.toLowerCase() === 'a') {", "if (false) {"));
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
