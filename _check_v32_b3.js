/* ============================================================================
 * _check_v32_b3.js —— v3.2.0 批次三「布局与交互」专项门禁（REQ-C01~C07）
 *
 * 对应需求 #7 / #8 / #9 / #10 / #13 / #18 / #19(+#14)，验收标准真源：
 *   outputs/2026-10-21_Glean V3.2.0需求基线（19条·本轮开发入口）.md §2 批次三表
 *
 * 分段（与 commit 一一对应，逐条追加）：
 *   A  REQ-C01（#7）  日记视图不出「目录树 / 列表」两档
 *   B  REQ-C02（#8）  预览态 AI 栏会话级自动折叠（进 preview 记录 → 退出恢复，禁 persist）
 *   C  REQ-C03（#9）  mode-seg 物理迁入 md 主面板（DOM 唯一一份 + 工作台/空态隐藏 + 预览态可达）
 *   D  REQ-C04（#10） 顶栏 ☰ 退役（能力等价入口仍在：Ctrl+\ / 命令面板）
 *   E  REQ-C05（#13） AI 栏折叠钮改 expanded ↔ rail toggle
 *   F  REQ-C06（#18） 文档模式路径展示（库名/相对路径 + title 绝对路径）
 *   G  REQ-C07（#19+#14） rail 兜底不含 studio + syncStudioMain 切主区
 *   H  有牙自证（每条断言都能回答「篡改哪个表达式会让它 FAIL」）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v32_b3.js），零依赖、零副作用。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
// ★ 换行归一：renderer.js / index.html 为 CRLF，切片锚一律按 LF 写（否则 indexOf 找不到 → 兜底切到文件尾）。
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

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
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const codeOnly = (s) => String(s == null ? '' : s)
  .replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
function regionRaw(src, begin, end) {
  const i = src.indexOf(begin);
  if (i < 0) return '';
  const j = src.indexOf(end, i + begin.length);
  return src.slice(i + begin.length, j < 0 ? src.length : j);
}
function region(src, begin, end) { return codeOnly(regionRaw(src, begin, end)); }

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const RNC = codeOnly(R); // 剥注释求值：否定断言必须对剥注释文本生效（防「注释毒化」假绿）

// ===========================================================================
section('A. REQ-C01（#7）日记视图不出「目录树 / 列表」两档');
// ---- 原状（真源 S7）：#side-tools 只在 outline/cardwall/rel/writing/studio 隐藏，diary 不在其中，
//      于是日记视图里仍摆着两档结构视图排列钮 —— 点了既不代表当前排列，还会把用户拽走。
// ---- 新契约：只隐藏 .view-toggle 容器本身，判据恰为 v === 'diary'（其余视图一个不受影响）。
// ===========================================================================
{
  // A1 容器可被 JS 定位（无 id 就只能 querySelector，且门禁无法在静态层核）
  ok(/<div class="view-toggle" id="view-toggle">/.test(H),
    '★ .view-toggle 容器带 id（单点显隐的前提；class 书写顺序不动，_check_v29.js 的 A-P2-2 切片锚依赖 class="view-toggle" 在前）');
  // A2 容器仍只两档（不因加 id 顺手塞回入口）
  const vtStart = H.indexOf('class="view-toggle"');
  const vtBlock = vtStart < 0 ? '' : H.slice(vtStart, H.indexOf('</div>', vtStart));
  ok((vtBlock.match(/<button/g) || []).length === 2,
    '★ .view-toggle 仍只有 2 段（目录树 / 列表）—— 本条只改显隐，不新增入口',
    'n=' + (vtBlock.match(/<button/g) || []).length);
  // A3 常量就位
  ok(/const viewToggleEl = el\('view-toggle'\);/.test(R),
    'renderer 有 viewToggleEl 常量（el(\'view-toggle\') 单点定位）');
  // A4 判据恰为 diary（写成 v !== 'tree' 会把列表视图也一起藏掉 → 结构性错误）
  const sv = region(R, 'function setView(v)', 'function enterTypeView');
  ok(/if \(viewToggleEl\) viewToggleEl\.classList\.toggle\('hidden', v === 'diary'\);/.test(sv),
    '★ setView 里判据恰为 v === \'diary\'（不是 v !== \'tree\'：那样列表视图会一起消失）');
  // A5 只隐藏容器、不碰同排「搜正文」勾选与 #list 宿主（日记内容渲染进 #list，藏了就是白屏）
  ok(/listEl\.classList\.toggle\('hidden', !inListPane\)/.test(sv)
    && /const inListPane = v === 'list' \|\| v === 'diary' \|\| v === 'note' \|\| v === 'meeting';/.test(sv),
    '★ 日记仍渲染进 #list（inListPane 含 diary）—— 只藏切换钮，不动内容面板');
  ok(!/fulltext/.test(sv),
    '「搜正文」勾选不随日记视图隐藏（同排但作用域不同，不在本条范围）');

  // ---- 有牙自证（变异锚为本条新增字符串，无共锚） ----
  hasTeeth('日记视图隐藏切换钮（判据 diary → list 即红）',
    (src) => /viewToggleEl\.classList\.toggle\('hidden', v === 'diary'\)/.test(src),
    sv, repAll(sv, "v === 'diary'", "v === 'list'"));
  hasTeeth('切换钮显隐行不可缺（整行删掉即红）',
    (src) => /viewToggleEl\.classList\.toggle\('hidden'/.test(src),
    sv, repAll(sv, "if (viewToggleEl) viewToggleEl.classList.toggle('hidden', v === 'diary');", ''));
}

console.log('\n========================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('\n失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
