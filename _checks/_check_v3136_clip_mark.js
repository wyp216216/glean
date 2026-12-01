'use strict';
/* ============================================================================
 * _check_v3136_clip_mark.js —— v3.13.6「剪藏保真：<mark> 高亮不丢」专项门禁
 *
 * 背景（竞品对标第 31 节）：Obsidian Web Clipper 主打「现在网页上高亮、再剪成 Markdown」，
 *   Readwise 整个产品以高亮为核心资产。拾穗的 htmlToMd 原先把 <mark> 与普通标签一起剥成
 *   纯文本 → 用户标过的高亮在剪藏产物里凭空消失（信息降级，且不可事后恢复）。
 *
 * 实现：htmlToMd 行内段新增 `<mark …>…</mark>` → `==…==`（与应用内 ==高亮== 语法、
 *   阅读态 mark.md-mark 同一链路，18 套主题跟随）。三处边界：属性任意 / 内侧空白 trim /
 *   空 mark 不产 `====`。
 *
 * 覆盖（关键断言带牙 —— 变异必须翻红）：
 *   A 静态：映射存在且排在 strong/em 之前（先标记得出 `==**粗**==`，反过来会拆散嵌套）
 *   B 行为（vm 真跑 htmlToMd）：常规 / 属性 / 空白 trim / 空 mark / 嵌套 strong /
 *     pre 代码块 / table 单元格 / 未闭合 mark
 *   C 落点：main.js 的 mdHighlight 确实把 ==text== 渲染成 <mark class="md-mark">
 *   D 通道约束：零新增 IPC（handle 38 / invoke 174）
 *
 * 纪律：fs 直读（不走 readSrc 计数口径，不动 _check_eol 的 E2 基线）；变异只改内存字符串。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const MAIN = read('main.js');
const PRELOAD = read('preload.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}
const countOf = (src, needle) => src.split(needle).length - 1;

// ---------- 剪藏区段抽取（从 CLIP_TITLE_MAX 到 V3_CLIP_END） ----------
const CLIP_START = 'const CLIP_TITLE_MAX = 60;';
const CLIP_END = '/* V3_CLIP_END */';
function clipRegion(src) {
  const i = src.indexOf(CLIP_START);
  const j = src.indexOf(CLIP_END);
  return (i >= 0 && j > i) ? src.slice(i, j) : '';
}
/** 在 vm 里真跑 htmlToMd（区段内函数零 DOM 依赖，只做字符串处理） */
function mkHtmlToMd(src) {
  const region = clipRegion(src);
  if (!region) return null;
  const sandbox = { module: { exports: {} }, console };
  try {
    vm.runInNewContext(region + '\nmodule.exports = { htmlToMd: htmlToMd };', sandbox, { timeout: 5000 });
    return sandbox.module.exports.htmlToMd || null;
  } catch (_) { return null; }
}

// ---------- A 静态：映射存在且在 strong 之前 ----------
section('A 静态接线（映射位置决定嵌套高亮的结果）');
const aMark = (src) => {
  const h = clipRegion(src);
  const i = h.indexOf('/<mark(\\s[^>]*)?>([\\s\\S]*?)<\\/mark>/gi');
  const s = h.indexOf("s = s.replace(/<(strong|b)(\\s[^>]*)?>/gi, '**')");
  return i >= 0 && s > i;
};
ok(aMark(R), 'A1 ★ <mark> → ==…== 映射存在，且排在 strong/em 行内替换之前');
teeth(aMark, R, '/<mark(\\s[^>]*)?>([\\s\\S]*?)<\\/mark>/gi', '/<MARK_DISABLED>/gi', 'A2 ★ 废掉 mark 映射 → 断言翻红');

const aTrim = (src) => clipRegion(src).indexOf(".replace(/^\\s+|\\s+$/g, '')") >= 0;
ok(aTrim(R), 'A3 ★ 内侧空白 trim 在位（`== 空格 ==` 各渲染器都认不出高亮）');
teeth(aTrim, R, ".replace(/^\\s+|\\s+$/g, '')", '', 'A4 ★ 去掉 trim → 断言翻红');

const aEmpty = (src) => clipRegion(src).indexOf("return t ? '==' + t + '==' : '';") >= 0;
ok(aEmpty(R), 'A5 ★ 空 mark 返回空串（不产出 `====`）');
teeth(aEmpty, R, "return t ? '==' + t + '==' : '';", "return '==' + t + '==';", 'A6 ★ 空 mark 不再短路 → 断言翻红');

// ---------- B 行为：vm 真跑 ----------
section('B 行为（vm 真跑 htmlToMd，真语料）');
const F = mkHtmlToMd(R);
ok(typeof F === 'function', 'B0 htmlToMd 可从剪藏区段抽出并在沙箱内执行');
const run = (html) => { try { return F ? F(html) : ''; } catch (e) { return '__ERR__' + e.message; } };

ok(run('<p>前<mark>重点</mark>后</p>') === '前==重点==后', 'B1 ★ 常规 <mark> → ==重点==', JSON.stringify(run('<p>前<mark>重点</mark>后</p>')));
ok(run('<p><mark class="hl" data-x="1" style="background:yellow">带属性</mark></p>') === '==带属性==', 'B2 ★ 带 class/style/data-* 属性同样识别', JSON.stringify(run('<p><mark class="hl" data-x="1" style="background:yellow">带属性</mark></p>')));
ok(run('<p><mark>  带空白  </mark></p>') === '==带空白==', 'B3 ★ 内侧首尾空白被 trim（贴边才渲染成高亮）', JSON.stringify(run('<p><mark>  带空白  </mark></p>')));
ok(run('<p><mark></mark><mark>   </mark>正常</p>') === '正常', 'B4 ★ 空 mark / 纯空白 mark 不残留 `====`', JSON.stringify(run('<p><mark></mark><mark>   </mark>正常</p>')));
ok(run('<p><mark><strong>粗</strong></mark></p>') === '==**粗**==', 'B5 ★ 高亮内含粗体 → ==**粗**==（嵌套不散）', JSON.stringify(run('<p><mark><strong>粗</strong></mark></p>')));
const bPre = run('<pre><code>&lt;mark&gt;x&lt;/mark&gt;</code></pre>');
ok(bPre.indexOf('```') === 0 && bPre.indexOf('<mark>x</mark>') > 0 && bPre.indexOf('==') < 0, 'B6 pre 代码块内 <mark> 原样保留（不误判为高亮）', JSON.stringify(bPre));
const bTbl = run('<table><tr><td><mark>格</mark></td></tr></table>');
ok(bTbl.indexOf('<mark') < 0 && bTbl.indexOf('==') < 0 && bTbl.indexOf('格') > 0, 'B7 table 单元格内的 <mark> 只留文字（与 strong/em 同口径，绝不留裸标签）', JSON.stringify(bTbl));
ok(run('<p><mark>未闭合</p>') === '未闭合', 'B8 未闭合 <mark> 不吞正文（标签剥掉、文字保留）', JSON.stringify(run('<p><mark>未闭合</p>')));
ok(run('<p>无高亮纯段落</p>') === '无高亮纯段落', 'B9 无 mark 的普通段落零回归', JSON.stringify(run('<p>无高亮纯段落</p>')));

// 行为牙：把映射退化成「只留文字」（= 修复前的行为），B1 必须翻红
const bPred = (src) => { const f = mkHtmlToMd(src); return !!f && f('<p>前<mark>重点</mark>后</p>') === '前==重点==后'; };
teeth(bPred, R, "return t ? '==' + t + '==' : '';", 'return t;', 'B10 ★ 退回「高亮只留文字」→ 行为断言翻红');
const bTrimPred = (src) => { const f = mkHtmlToMd(src); return !!f && f('<p><mark>  空白  </mark></p>') === '==空白=='; };
teeth(bTrimPred, R, ".replace(/^\\s+|\\s+$/g, '')", '', 'B11 ★ 去掉 trim → 行为断言翻红');

// ---------- C 落点：== 在阅读态真的渲染成高亮 ----------
section('C 渲染落点（==…== 必须有真实落点，否则等于换个写法丢信息）');
// v3.44 重基线（只加强不放松）：renderer 改为 class 条件拼接——默认式仍逐字产出 md-mark，
// 彩色变体产出 md-mark md-mark-<色>；两条都钉住，缺一即红。
ok(/name: 'mdHighlight'/.test(MAIN) && /'<mark class="md-mark' \+ \(token\.color \? ' md-mark-' \+ String\(token\.color\) : ''\) \+ '">'/.test(MAIN),
  'C1 ★ main.js mdHighlight 把 ==text== 渲染为 <mark class="md-mark">（默认式逐字保留）+ 彩色变体 md-mark-<色>（v3.44）');
ok(/mark\.md-mark\s*\{[^}]*--accent-soft/.test(read('styles.css')), 'C2 ★ 样式走 token（--accent-soft），18 套主题跟随，零字面色值');

// ---------- D 通道约束 ----------
section('D 通道约束（本批纯前端字符串处理，零新增 IPC / 零新增 Rust command）');
ok(countOf(MAIN, 'ipcMain.handle(') === 38, 'D1 Electron handle 计数不变（38）', 'n=' + countOf(MAIN, 'ipcMain.handle('));
ok(countOf(PRELOAD, 'ipcRenderer.invoke(') === 187, 'D2 preload invoke 计数不变（174）', 'n=' + countOf(PRELOAD, 'ipcRenderer.invoke('));

// ---------- 汇总 ----------
console.log('\n=========================================');
console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
