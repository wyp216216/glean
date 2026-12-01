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

const ROOT = path.join(__dirname, "..");
// ★★ EOL 归一：本门禁大量按整段切片（between / split 标记区）断言。文件一旦是 CRLF，
//    同一条切片串就再也匹配不上 → 每条断言都"通过"但什么都没验（集体假绿）。
//    _check_eol.js 的 E2/E2b 就是盯这件事的，新门禁一律必须做。
const readSrc = (p) => fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8').replace(/\r\n/g, '\n');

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
ok(/contentEl\.addEventListener\('input'[\s\S]{0,260}wysFlushTimer = setTimeout/.test(REN),
  'B3 contentEl input → 防抖回写（300ms）');
// ★ v3.5.4 重基线（加强）：input 回调改签名为 (e)，且新增 isTrusted → wysUserEdited 置位
//   （假 dirty 修复：没编辑过的文档切档不被「已修改」追问）。牙锚从回调签名改为整链判定。
const B3_CHAIN = /contentEl\.addEventListener\('input', \(e\) => \{[\s\S]{0,120}e\.isTrusted\) wysUserEdited = true[\s\S]{0,160}wysFlushTimer = setTimeout/;
ok(B3_CHAIN.test(REN),
  'B3+ ★ v3.5.4 isTrusted 置位 wysUserEdited（真实用户输入才标脏）');
hasTeeth('B3 防抖回写接线',
  (src) => B3_CHAIN.test(src),
  REN, REN.replace('wysFlushTimer = setTimeout(() => { wysFlushTimer = 0; wysWriteBack(); }, 300);', 'wysFlushTimer = 0;'));
hasTeeth('B3+ isTrusted 置位',
  (src) => /e\.isTrusted\) wysUserEdited = true/.test(src),
  REN, REN.replace('if (e && e.isTrusted) wysUserEdited = true;', ''));
ok(HAS(REN, 'const md = WYSIWYG.toMarkdown(contentEl);'), 'B4 回写调 WYSIWYG.toMarkdown');
ok(HAS(REN, 'editorEl.value = md;'), 'B5 回写落 editorEl.value（CM 代理 = 唯一真源）');
// ★ 用「三处都在、且顺序正确」判，不用固定字符窗口（注释一长窗口就不够 → 假红）
const wynStr = (o) => o.iVal + '/' + o.iRaw + '/' + o.iEvt;
const wysFlow = (() => {
  const iVal = REN.indexOf('editorEl.value = md;');
  const iRaw = REN.indexOf('currentRaw = md;');
  const iEvt = REN.indexOf("dispatchEvent(new Event('input'", iVal);
  return { iVal, iRaw, iEvt };
})();
ok(wysFlow.iVal > 0 && wysFlow.iRaw > wysFlow.iVal && wysFlow.iEvt > wysFlow.iRaw,
  'B6 回写三步顺序正确：editorEl.value = md → currentRaw = md → dispatch input（脏标记/字数/预览全链复用）',
  'idx=' + wynStr(wysFlow));
// flush 三处：save / setMode / 防抖
// ★ v3.1 批次二：save() 里在 flushWys 之前插了「预览档不静默 + 顺手切档」的守卫块（REQ #9），
//   固定 400 字符窗被撑破 → 旧判据假红。改成「按顺序取位置」，不依赖中间隔多少字。
const saveFlushIdx = (() => {
  const iFn = REN.indexOf('async function save() {');
  const iFlush = REN.indexOf('if (isWys()) flushWys();', iFn);
  const iWrite = REN.indexOf('window.api.writeFile(', iFn);
  return { iFn, iFlush, iWrite };
})();
const saveFlushOk = (src) => {
  const iFn = src.indexOf('async function save() {');
  const iFlush = src.indexOf('if (isWys()) flushWys();', iFn);
  // v3.80.0（需求池 #48）重基线：save() 的落盘调用从 `const res = await window.api.writeFile(currentRel, value)`
  //   改成 `let res = await window.api.writeFile(rel, value, { expectMtime: saveBaseMtime })` ——
  //   旧锚钉死了「const res = await 」前缀 → 假红。改钉「函数体内第一次 writeFile 出现」，不绑声明关键字与入参形状。
  //   ★ 牙不变：flush 必须仍排在落盘之前（flush 被删 → iFlush=-1 → 红）。
  const iWrite = src.indexOf('window.api.writeFile(', iFn);
  // 三者在同一函数体内且顺序为 flush → write（flush 必须在落盘之前）
  return iFn >= 0 && iFlush > iFn && iWrite > iFlush;
};
ok(saveFlushOk(REN),
  'B7 ★ save() 先 flushWys（否则存的是 300ms 前的旧内容）',
  'idx=' + JSON.stringify(saveFlushIdx));
hasTeeth('B7 save 前 flush',
  saveFlushOk,
  REN, REN.replace('if (isWys()) flushWys(); // v3.1：WYSIWYG 档先把 DOM 改动落到 md，否则存的是旧内容', ''));
// ★ 已扩充为多行块：flush → exit → 摘 class → 作废 wysDomRel（四件事缺一不可）
ok(/if \(isWys\(\) && m !== 'edit'\) \{[\s\S]{0,300}flushWys\(\);[\s\S]{0,300}WYSIWYG\.exit\(contentEl\);[\s\S]{0,400}wysDomRel = null;/.test(REN),
  'B8 ★ setMode 离开 WYSIWYG：flush → exit → 摘 class → 作废 wysDomRel（mode 赋值前执行）');
hasTeeth('B8 离开档位四件事',
  (src) => /if \(isWys\(\) && m !== 'edit'\) \{[\s\S]{0,300}flushWys\(\)[\s\S]{0,400}wysDomRel = null;/.test(src),
  REN, REN.replace('    wysDomRel = null;                    // 离开编辑档 → DOM 与磁盘内容不再对应，标记作废', ''));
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
// ★ 真机改判：mermaid 源码改从 wrap 内 pre.md-mermaid>code 取（data-mmd-src 在某些时序下读不到）
ok(HAS(WYS, 'pre.md-mermaid code'), 'E3 ★ mermaid 从 pre.md-mermaid>code 取源码（不依赖 data-mmd-src 时序）');
ok(HAS(WYS, '```mermaid'), 'E4 mermaid 围栏回写');
ok(HAS(WYS, 'data-md-video-src'), 'E5 素材视频从 data-md-video-src 取路径');
ok(HAS(WYS, 'language-'), 'E6 代码块语言标注 → ```lang');
ok(HAS(WYS, "node.type === 'checkbox'") || /type === 'checkbox'/.test(WYS), 'E7 task list checkbox 回写');
ok(HAS(WYS, 'cloneNode'), 'E8 摘取在 clone 上做（永不动真 DOM）');

// ---- E9~E12：真机走查逮到的 4 个「静态看不出来、真机必炸」的点，逐条钉住防回潮 ----
//   ★ 这四条是 v3.1 真机走查（_probe_v31_wysiwyg.js）用血换来的，全部是「门禁全绿但功能全废」的形态。
ok(!/createElement\('template'\)/.test(WYS),
  'E9 ★★★ 占位载体不用 <template>（子节点在 .content、childNodes 恒空 → turndown 整块丢弃）');
ok(/s\.textContent = HOLDER_TEXT/.test(WYS),
  'E10 ★★★ 占位必须含非空文本（turndown 先 isBlank，空元素属性再全也被判空白丢掉）');
ok(/function cleanFence/.test(WYS) && /function \(\) \{ return '\\n\$\$'; \}/.test(WYS),
  'E11 ★★★ cleanFence 用函数式替换（替换串里 $$ 会被解释成字面 $ → 块公式被削成单个 $）');
ok(/wysDomRel === currentRel/.test(REN) && /wysDomRel = currentRel/.test(REN),
  'E12 ★★★ renderCurrent 在 WYSIWYG 档同篇不重渲（否则磁盘内容整块覆盖用户现场）');
// E12 配套：flush 必须同时更新 currentRaw，否则切档链路 renderCurrent 会把它盖回去
ok(/currentRaw = md;/.test(REN) && /if \(md === editorEl\.value && md === currentRaw\) return;/.test(REN),
  'E13 ★★★ wysWriteBack 同步 currentRaw（只写 CM 会被 renderCurrent 的 editorEl.value=currentRaw 覆盖）');

hasTeeth('E10 占位非空', (src) => /s\.textContent = HOLDER_TEXT/.test(src),
  WYS, WYS.replace('s.textContent = HOLDER_TEXT;', ''));
hasTeeth('E13 currentRaw 同步', (src) => /currentRaw = md;/.test(src),
  REN, REN.replace('  currentRaw = md;', ''));

// ============================================================
section('E2. 显隐判据两处同口径（批次三真机逮到的真事故）');
// ============================================================
// ★★★ 事故复盘：REQ #7 把「编辑档」改成 WYSIWYG 后，setMode() 的显隐判据改成了
//   `!isWritable() || isWys()`，但**启动恢复那一处漏改**，仍写 `!isWritable()`。
//   后果：用编辑档（默认档）重开 app → #editor 仍带 hidden、contentEl 也没被显式显示 →
//     正文区空白、CM 拿不到焦点、#selbar 永不出现。全量门禁 106/0 当时全绿，
//     因为**没有任何一条钉住「启动链的判据要与 setMode 一致」**。
//   本条就是补这个洞：两处必须同串，改一处不改另一处立刻红。
const SHOW_EDITOR_RE = /editorEl\.classList\.toggle\('hidden', !isWritable\(\) \|\| isWys\(\)\);/g;
const showEditorHits = (REN.match(SHOW_EDITOR_RE) || []).length;
ok(showEditorHits === 2,
  'E2-1 ★★★ 编辑器显隐判据在 setMode 与启动恢复两处同口径（!isWritable() || isWys()）',
  '命中 ' + showEditorHits + ' 处（必须 2：setMode + 启动恢复）');
ok((REN.match(/contentEl\.classList\.toggle\('hidden', isWritable\(\) && !isWys\(\)\);/g) || []).length === 2,
  'E2-2 ★★★ 渲染容器显隐同样两处同口径（WYSIWYG 档要显示 contentEl）',
  '命中 ' + (REN.match(/contentEl\.classList\.toggle\('hidden', isWritable\(\) && !isWys\(\)\);/g) || []).length + ' 处');
// 反向钉：旧写法 `!isWritable());`（不带 isWys）不许残留任何一处
ok(!/editorEl\.classList\.toggle\('hidden', !isWritable\(\)\);/.test(REN),
  'E2-3 ★★ 旧判据（只判 !isWritable）零残留 —— 它是启动白屏的直接成因');
hasTeeth('E2-1 两处同口径', (src) => (src.match(SHOW_EDITOR_RE) || []).length === 2,
  REN, REN.replace(/editorEl\.classList\.toggle\('hidden', !isWritable\(\) \|\| isWys\(\)\);/, "editorEl.classList.toggle('hidden', !isWritable());"));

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
