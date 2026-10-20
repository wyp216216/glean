/* ============================================================================
 * _check_v31_wysiwyg.js —— v3.1 REQ #7「预览即编辑（WYSIWYG）」专项门禁
 *
 * 覆盖：
 *   A 依赖在位：lib/turndown 随包（白名单 + index.html 引入 + pack 点名）+ KaTeX output 改造
 *   B 数据流锚点：DOM→md→CM 镜像→input 事件链（wysWriteBack）+ flush 三处（save/setMode/防抖）
 *   C ★ 数据安全：9 个源码级写入口 wysGuard 逐个钉（漏一个 = DOM 回写覆盖用户改动）
 *   D 档位语义：edit=WYSIWYG / markdown=CM 源码 / preview 只读；isRichEdit 改判 markdown
 *   E 有牙自证 ≥ 6 处（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI；锚全部从源码原文复制（含转义形态）；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
// ★★ EOL 归一：本门禁大量按整段切片（between / split 标记区）断言。文件一旦是 CRLF，
//    同一条切片串就再也匹配不上 → 每条断言都"通过"但什么都没验（集体假绿）。
//    _check_eol.js 的 E2/E2b 就是盯这件事的，新门禁一律必须做。
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0; const fails = []; let teeth = 0;
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
const HAS = (src, s) => src.indexOf(s) >= 0;

const REN = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const HTML = readSrc('index.html');
const PKG = JSON.parse(readSrc('package.json'));
const CSS = readSrc('styles.css');
const WYS = readSrc('wysiwyg.js');

console.log('===== v3.1 REQ #7 WYSIWYG 门禁 =====');

// ============================================================
section('A. 依赖在位');
// ============================================================
ok(fs.existsSync(path.join(ROOT, 'lib/turndown/turndown.js')), 'A1 lib/turndown/turndown.js 在盘上');
ok(Array.isArray(PKG.build.files) && PKG.build.files.includes('lib/turndown/**'),
  'A2 build.files 白名单含 lib/turndown/**');
ok(Array.isArray(PKG.build.files) && PKG.build.files.includes('wysiwyg.js'),
  'A3 build.files 白名单含 wysiwyg.js');
ok(HAS(HTML, '<script src="lib/turndown/turndown.js"></script>'),
  'A4 index.html 引入 turndown（本地 script，CSP self）');
ok(HAS(HTML, '<script src="wysiwyg.js"></script>'),
  'A5 index.html 引入 wysiwyg.js，且先于 renderer.js',
  'wysiwyg@' + HTML.indexOf('wysiwyg.js') + ' < renderer@' + HTML.indexOf('renderer.js'));
ok(HTML.indexOf('wysiwyg.js') < HTML.indexOf('"renderer.js"'),
  'A6 加载顺序：wysiwyg.js 在 renderer.js 之前（renderer 初始化读 WYSIWYG.available）');
ok(HAS(MAIN, "output: 'htmlAndMathml'"),
  'A7 ★ KaTeX output=htmlAndMathml（否则公式进 WYSIWYG 后摘不回 TeX 源，保存即毁）');
ok(!HAS(MAIN, "output: 'html'") || MAIN.indexOf("output: 'html'") > MAIN.indexOf('htmlAndMathml'),
  'A8 无残留 output:\'html\' 旧配置');
hasTeeth('A7 KaTeX output 改造',
  (src) => HAS(src, "output: 'htmlAndMathml'"),
  MAIN, MAIN.replace("output: 'htmlAndMathml'", "output: 'html'"));

// pack/包链点名（包体核验是 _check_pkg300 的事，这里钉「点名条目在位」）
const PKG300 = readSrc('_check_pkg300.js');
ok(HAS(PKG300, 'lib/turndown/turndown.js'), 'A9 _check_pkg300.js 点名 lib/turndown/turndown.js');
const PACK300 = readSrc(path.join('scripts/build/_pack300.js'));
ok(HAS(PACK300, 'lib/turndown/turndown.js'), 'A10 _pack300.js 多级点名 lib/turndown/turndown.js');

// ============================================================
section('B. 数据流锚点：DOM→md→CM→input 全链');
// ============================================================
ok(HAS(REN, 'function wysWriteBack()'), 'B1 wysWriteBack 存在');
ok(HAS(REN, 'function flushWys()'), 'B2 flushWys 存在');
ok(/contentEl\.addEventListener\('input'[\s\S]{0,200}wysFlushTimer = setTimeout/.test(REN),
  'B3 contentEl input → 防抖回写（300ms）');
hasTeeth('B3 防抖回写接线',
  (src) => /contentEl\.addEventListener\('input'[\s\S]{0,200}wysFlushTimer = setTimeout/.test(src),
  REN, REN.replace("contentEl.addEventListener('input', () => {", "contentEl.addEventListener('inputx', () => {"));
ok(HAS(REN, 'const md = WYSIWYG.toMarkdown(contentEl);'), 'B4 回写调 WYSIWYG.toMarkdown');
ok(HAS(REN, 'editorEl.value = md;'), 'B5 回写落 editorEl.value（CM 代理 = 唯一真源）');
ok(/editorEl\.value = md;[\s\S]{0,120}dispatchEvent\(new Event\('input'/.test(REN),
  'B6 回写后 dispatch input（脏标记/字数/预览全链复用）');
// flush 三处：save / setMode / 防抖
ok(/async function save\(\) \{[\s\S]{0,400}if \(isWys\(\)\) flushWys\(\);/.test(REN),
  'B7 ★ save() 先 flushWys（否则存的是 300ms 前的旧内容）');
hasTeeth('B7 save 前 flush',
  (src) => /async function save\(\) \{[\s\S]{0,400}if \(isWys\(\)\) flushWys\(\);/.test(src),
  REN, REN.replace('if (isWys()) flushWys(); // v3.1：WYSIWYG 档先把 DOM 改动落到 md，否则存的是旧内容', ''));
ok(/if \(isWys\(\) && m !== 'edit'\) \{ flushWys\(\); WYSIWYG\.exit\(contentEl\);/.test(REN),
  'B8 ★ setMode 离开 WYSIWYG 前 flush + exit（mode 赋值前执行）');
ok(/contentEl\.addEventListener\('paste'[\s\S]{0,200}getData\('text\/plain'\)/.test(REN),
  'B9 粘贴转纯文本（防外部 HTML 连样式灌进 contenteditable）');
ok(/k === 'b' \|\| k === 'i'/.test(REN), 'B10 Ctrl+B / Ctrl+I 格式化快捷键（WYSIWYG 档）');

// ============================================================
section('C. ★ 数据安全：9 个源码级写入口 wysGuard 逐个钉');
// ============================================================
// 每个入口 = 「具名函数第一行有 wysGuard」。锚 = 函数签名 + 紧随的守卫行（原文复制）。
const GUARDS = [
  ['insertText', "function insertText(text, opts) {\n  if (!cm) return;\n  if (!wysGuard('插入文本')) return;"],
  ['aiWriteEditor', "function aiWriteEditor(text, how, wasSelected) {\n  if (!cm) return;\n  if (!wysGuard('AI 写入文档')) return;"],
  ['reviewEnter', "if (!wysGuard('AI 修改审阅')) return false;"],
  ['v215ToggleWrap', "function v215ToggleWrap(token) {\n  if (!cm) return;\n  if (!wysGuard('格式化')) return;"],
  ['v215BlockTransform', "function v215BlockTransform(kind, level) {\n  if (!cm) return;\n  if (!wysGuard('格式化')) return;"],
  ['v215InsertLink', "function v215InsertLink() {\n  if (!cm) return;\n  if (!wysGuard('插入链接')) return;"],
  ['findReplaceCurrent', "function findReplaceCurrent() {\n  if (!cm || !findBarEl || !findInputEl) return;\n  if (!wysGuard('替换')) return;"],
  ['findReplaceAll', "function findReplaceAll() {\n  if (!cm || !findBarEl || !findInputEl) return;\n  if (!wysGuard('全部替换')) return;"],
  ['openTablePanel', "if (!wysGuard('表格编辑')) return;"],
  ['uploadAndReplace', "if (!wysGuard('图床上传回填')) return;"],
  ['saveToAssets', "if (!wysGuard('图片规范到 assets')) return;"],
];
GUARDS.forEach(([name, anchor]) => {
  ok(HAS(REN, anchor), 'C ★ 守卫：' + name + ' 入口有 wysGuard');
});
ok(GUARDS.every(([n, a]) => HAS(REN, a)), 'C 汇总：' + GUARDS.length + ' 个写入口守卫全在位');
hasTeeth('C 守卫存在性（拿 aiWriteEditor 试金）',
  (src) => HAS(src, "if (!wysGuard('AI 写入文档')) return;"),
  REN, REN.replace("if (!wysGuard('AI 写入文档')) return;", ''));
// wysGuard 本体：WYSIWYG 档返回 false + toast 指引
ok(/function wysGuard\(actionLabel\) \{[\s\S]{0,300}toast\(/.test(REN),
  'C+ wysGuard 本体：命中即 toast 指引（不静默）');

// ============================================================
section('D. 档位语义');
// ============================================================
ok(HAS(REN, 'function isWys() { return mode === \'edit\'; }'),
  'D1 isWys() = mode==="edit"（edit 档即 WYSIWYG）');
ok(HAS(REN, 'function isRichEdit() { return mode === \'markdown\'; }'),
  'D2 ★ isRichEdit 改判 markdown 档（CM 系增强只在源码档）');
hasTeeth('D2 isRichEdit 语义',
  (src) => HAS(src, "function isRichEdit() { return mode === 'markdown'; }"),
  REN, REN.replace("function isRichEdit() { return mode === 'markdown'; }",
    "function isRichEdit() { return mode === 'edit'; }"));
ok(/editorEl\.classList\.toggle\('hidden', !isWritable\(\) \|\| isWys\(\)\)/.test(REN),
  'D3 ★ WYSIWYG 档 CM 容器隐藏（否则渲染 DOM 和 CM 同屏 = 精神分裂）');
ok(/contentEl\.classList\.toggle\('hidden', isWritable\(\) && !isWys\(\)\)/.test(REN),
  'D4 WYSIWYG 档渲染容器显示 / 其他档隐藏');
ok(/WYSIWYG\.enter\(contentEl\)/.test(REN) && /WYSIWYG\.exit\(contentEl\)/.test(REN),
  'D5 enter/exit 接线成对出现');
// renderCurrent 三档分支
//   ★ 第一版窗口 {0,300} 太短（exit→灌 HTML→三件 enhance→enter 超 300 字符）→ 假红。
ok(/if \(isWys\(\)\) \{[\s\S]{0,700}const res = await window\.api\.readFile\(currentRel\);[\s\S]{0,700}WYSIWYG\.enter\(contentEl\);/.test(REN),
  'D6 renderCurrent WYSIWYG 分支：读文件→灌 HTML→enter');
ok(HAS(WYS, 'available: turndownAvailable'), 'D7 wysiwyg.js 暴露 available()（降级判定）');
ok(/turndownAvailable/.test(WYS) && /typeof window\.TurndownService === 'function'/.test(WYS),
  'D8 turndown 缺失降级判定（不炸启动）');

// ============================================================
section('E. wysiwyg.js 白名单摘取器');
// ============================================================
ok(HAS(WYS, "annotation[encoding=\"application/x-tex\"]"), 'E1 KaTeX 摘取锚 annotation[x-tex]');
ok(HAS(WYS, '$$'), 'E2 块级公式回 $$ 定界');
ok(HAS(WYS, 'data-mmd-src'), 'E3 mermaid 从 data-mmd-src 取源码');
ok(HAS(WYS, '```mermaid'), 'E4 mermaid 围栏回写');
ok(HAS(WYS, 'data-md-video-src'), 'E5 素材视频从 data-md-video-src 取路径');
ok(HAS(WYS, 'language-'), 'E6 代码块语言标注 → ```lang');
ok(HAS(WYS, "node.type === 'checkbox'") || /type === 'checkbox'/.test(WYS), 'E7 task list checkbox 回写');
ok(HAS(WYS, 'cloneNode'), 'E8 摘取在 clone 上做（永不动真 DOM）');

// ============================================================
section('F. CSS 编辑态（零字面色值）');
// ============================================================
// ★ F2 第一版把「本文件后续全部 CSS」都切进了 wysCss（结尾标记 '===== /' 在本块不存在）
//   → 别段的字面色值被误算。改按注释块真实边界切：起点注释到「.wysiwyg-editing ::selection」行尾。
const wysStart = CSS.indexOf('v3.1（REQ #7）WYSIWYG');
const wysEnd = CSS.indexOf('::selection', wysStart);
const wysCss = wysStart >= 0 && wysEnd > wysStart ? CSS.slice(wysStart, wysEnd + 40) : '';
ok(/wysiwyg-editing/.test(CSS), 'F1 .wysiwyg-editing 样式块存在');
ok(wysCss.length > 0 && !/#[0-9a-fA-F]{3,6}\b/.test(wysCss.replace(/#content\.wysiwyg-editing/g, '')),
  'F2 编辑态样式块零字面色值（走 --accent/--line；#content 选择器名不算色值）');
ok(/caret-color: var\(--accent\)/.test(CSS), 'F3 caret-color 走变量');

console.log('\n============================================');
console.log('  v3.1 REQ #7 WYSIWYG 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
