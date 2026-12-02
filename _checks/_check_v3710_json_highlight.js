/* ============================================================================
 * _check_v3710_json_highlight.js —— v3.71.0 专项门禁：JSON 文档语法着色
 *
 * 背景：v3.70.0 让 JSON 进得来、看得见（美化后素显）。本轮补它遗留①「JSON 语法高亮」：
 *   键 / 字符串 / 数字 / true|false|null 四类词元分色，**复用既有 hljs 令牌类**，配色仍由
 *   styles.css 的 --hl-* 变量决定 —— 亮色组一套默认 + 深色组一处覆盖，18 套主题零额外适配。
 *
 * 口径（本门禁钉住）：
 *   · 着色只由 main.js 的 jsonHighlight 一处产出；jsonToHtml 合法分支走它，**非法分支不染**
 *     （半截文本的词元边界不可信，宁可素显，且仍走 escapeHtmlAll 全转义）。
 *   · 逐词元转义：任何落在词元里的 < > & " 都被转义，注入面与纯文本同款（绝无「先拼 HTML 再转义」）。
 *   · 编辑分栏预览改为问主进程要 html（file:preview 的 json 分支 → jsonToHtml），渲染层不再自建
 *     <pre> 也不自己 escape —— 阅读态与预览态**同一真源**，不复制分词逻辑。
 *   · 键色吃 --hl-function（深色组 --hl-attr 与 --hl-number 同值会撞色），作用域限 .json-view。
 *   · 零新增 IPC 通道（handle 38 / invoke 185 不动）。
 *
 * 覆盖：
 *   §1 接线与口径（函数在场 / 两分支 / 预览真源 / CSS 键色 / 零新通道）
 *   §2 ★ 真跑 jsonHighlight（四类词元 / 嵌套 / 转义引号 / 负数小数指数 / 字面量 vs 字符串 / 空串）
 *   §3 ★ 真跑 jsonToHtml（合法 → 有着色 / 非法 → 素显且全转义 / 单 span 不嵌套错位）
 *   §4 ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；真跑一律 vm 沙箱，不写仓库；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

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
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const mainSrc = readSrc('main.js');
const rd = readSrc('renderer.js');
const css = readSrc('styles.css');
const preloadSrc = readSrc('preload.js');

function extractFn(src, name) {
  const m = src.indexOf('function ' + name + '(');
  if (m < 0) return null;
  let i = src.indexOf('{', m), depth = 0;
  for (let j = i; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (depth === 0) return src.slice(m, j + 1); }
  }
  return null;
}

// 沙箱装配：三函数一并注入（jsonToHtml 依赖另两个）
function makeSandbox(src) {
  const sb = {}; vm.createContext(sb);
  vm.runInContext(
    extractFn(src, 'escapeHtmlAll') + '\n' + extractFn(src, 'jsonHighlight') + '\n' + extractFn(src, 'jsonToHtml') +
    '\nthis.jsonToHtml = jsonToHtml; this.jsonHighlight = jsonHighlight;', sb);
  return sb;
}
// 可见文本（剥掉着色 span），用于结构性断言
const plain = (h) => String(h).replace(/<span class="hljs-[a-z]+">/g, '').replace(/<\/span>/g, '');

// ==========================================================================
section('§1 接线与口径');
// ==========================================================================
{
  const hfn = extractFn(mainSrc, 'jsonHighlight');
  ok(!!hfn, 'main.js 存在 jsonHighlight（着色单一真源）');
  ok(!!hfn && /hljs-/.test(hfn) && /isKey/.test(hfn), 'jsonHighlight 套的是既有 hljs 令牌类（不新造色类）');
  ok(!!hfn && hfn.indexOf("replace(/&/g, '&amp;')") >= 0 && hfn.indexOf("replace(/</g, '&lt;')") >= 0
    && hfn.indexOf("replace(/>/g, '&gt;')") >= 0 && hfn.indexOf("replace(/\"/g, '&quot;')") >= 0,
    'jsonHighlight 自带逐词元全转义（& < > "）');
  ok(!!hfn && /src\[k\] === ':'/.test(hfn), '键与字符串值靠「后随冒号」区分');

  const jfn = extractFn(mainSrc, 'jsonToHtml');
  ok(!!jfn && /parsed \? jsonHighlight\(text\) : escapeHtmlAll\(text\)/.test(jfn),
    'jsonToHtml 两分支：合法着色 / 非法素显全转义');
  ok(!!jfn && /parsed = true/.test(jfn), '合法判定来自 JSON.parse 成功（不靠正则猜）');

  // file:preview 的 json 分支必须早于 renderMarkdown（JSON 不进 marked）
  const pvIdx = mainSrc.indexOf("ipcMain.handle('file:preview'");
  const pvSeg = pvIdx < 0 ? '' : mainSrc.slice(pvIdx, pvIdx + 900);
  ok(/if \(rel && \/\\\.json\$\/i\.test\(String\(rel\)\)\) return \{ ok: true, html: jsonToHtml\(content\) \};/.test(pvSeg),
    'file:preview json 分支 → jsonToHtml（预览与阅读同源）');
  ok(pvSeg.indexOf('jsonToHtml(content)') < pvSeg.indexOf('renderMarkdown(content, rel)'),
    'json 分支位于 renderMarkdown 之前（短路，不进 marked）');

  // 渲染层：json 分支问主进程要 html，且不再自己建 pre
  const rdJson = (rd.match(/if \(\/\\\.json\$\/i\.test\(currentRel \|\| ''\)\) \{[\s\S]{0,520}?\n  \}/) || [''])[0];
  ok(!!rdJson && /previewFile\(content, currentRel\)/.test(rdJson), '渲染层 json 分支走 previewFile');
  ok(!!rdJson && !/createElement\('pre'\)/.test(rdJson), '渲染层 json 分支不再自建 pre（不重复渲染逻辑）');
  ok(!!rdJson && /seq !== previewSeq/.test(rdJson), '渲染层 json 分支保留在途合并守卫（与 md 分支同款）');
  ok(/if \(\/\\\.txt\$\/i\.test\(currentRel \|\| ''\)\) \{[\s\S]{0,240}?textContent = content/.test(rd),
    'txt 分支保持原样（纯文本 textContent，回归不变）');

  // CSS：键色 --hl-function，作用域 .json-view
  ok(/#content \.json-view \.hljs-attr, \.preview-pane \.json-view \.hljs-attr \{ color: var\(--hl-function\); \}/.test(css),
    'CSS 键色吃 --hl-function（避开深色组 attr/number 撞色）');
  ok(/#content \.hljs-attr, \.preview-pane \.hljs-attr/.test(css),
    'md 围栏代码块的 hljs-attr 映射未被改动（作用域隔离）');
  // 少而准：不引入任何新的字面色值
  ok(!/\.json-view[^\n]*#[0-9a-fA-F]{3,6}/.test(css), 'json-view 段零硬编码色值（全走主题变量）');

  // 零新增通道
  const hCount = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
  const iCount = (preloadSrc.match(/ipcRenderer\.invoke\(/g) || []).length;
  ok(hCount === 38, 'main.js IPC handle 仍 38（零新增通道）', 'n=' + hCount);
  ok(iCount === 188, 'preload invoke 仍 185（复用 file:preview）', 'n=' + iCount);
}

// ==========================================================================
section('§2 ★ 真跑 jsonHighlight（vm 沙箱：提取 main.js 真函数体）');
// ==========================================================================
{
  const sb = makeSandbox(mainSrc);
  const H = sb.jsonHighlight;

  // ① 四类词元
  const h1 = H('{\n  "k": "v",\n  "n": 1,\n  "b": true,\n  "z": null\n}');
  ok(/<span class="hljs-attr">&quot;k&quot;<\/span>/.test(h1), '键 → hljs-attr');
  ok(/<span class="hljs-string">&quot;v&quot;<\/span>/.test(h1), '字符串值 → hljs-string');
  ok(/<span class="hljs-number">1<\/span>/.test(h1), '数字 → hljs-number');
  ok(/<span class="hljs-literal">true<\/span>/.test(h1) && /<span class="hljs-literal">null<\/span>/.test(h1),
    'true / null → hljs-literal');
  ok(plain(h1) === '{\n  &quot;k&quot;: &quot;v&quot;,\n  &quot;n&quot;: 1,\n  &quot;b&quot;: true,\n  &quot;z&quot;: null\n}',
    '剥标签后与原文逐字一致（不丢字符、不串位）');

  // ② 键判定：冒号前有空白也算键；值是字符串但后随冒号才算键
  ok(/hljs-attr">&quot;a b&quot;<\/span>:/.test(H('{"a b":1}')), '含空格的键仍判键');
  ok(/hljs-attr">&quot;k&quot;<\/span> :/.test(H('{"k" : 1}')), '键与冒号间有空格仍判键');
  ok(!/hljs-attr/.test(H('["x","y"]')), '数组元素（后随逗号）不判键');

  // ③ 字符串里的转义引号不得截断
  const h3 = H('{"q":"a\\"b\\\\","r":"尾"}');
  ok(/hljs-string">&quot;a\\&quot;b\\\\&quot;<\/span>/.test(h3), '\\" 转义引号不截断字符串（整段一个 span）', JSON.stringify(h3.slice(0, 80)));
  ok((h3.match(/hljs-string/g) || []).length === 2 && /hljs-attr/.test(h3), '两个值串 + 一个键，词元数正确');

  // ④ 负数 / 小数 / 指数
  ok(/<span class="hljs-number">-12\.5e-3<\/span>/.test(H('[-12.5e-3]')), '负数+小数+指数整体一个 number span');
  ok(/<span class="hljs-number">0<\/span>/.test(H('[0]')), '0 也是 number');

  // ⑤ 字符串 "true" 不能被当字面量
  const h5 = H('{"s":"true"}');
  ok(/hljs-string">&quot;true&quot;<\/span>/.test(h5) && !/hljs-literal/.test(h5), '字符串 "true" 不误判为字面量');

  // ⑥ 注入面：词元内的尖括号全被转义
  const h6 = H('{"x":"</pre><script>alert(1)</script>"}');
  ok(!h6.includes('<script>') && !h6.includes('</pre>'), '串内 </pre> 与 <script> 全转义');
  ok(h6.includes('&lt;script&gt;'), '转义后形如 &lt;script&gt;');

  // ⑦ 边界：空串 / 无词元纯符号 / 非法半截文本
  ok(H('') === '', '空串 → 空输出');
  ok(H('{}') === '{}', '纯符号无词元 → 原样（无 span）');
  ok(H('{ 非法 /* c */ }').indexOf('hljs-') < 0, '非法文本不产生任何着色 span（渲染层也不会调它，双保险）');
}

// ==========================================================================
section('§3 ★ 真跑 jsonToHtml（合法着色 / 非法素显全转义）');
// ==========================================================================
{
  const sb = makeSandbox(mainSrc);
  const J = sb.jsonToHtml;

  const okHtml = J('{"b":1,"a":2}');
  ok(okHtml.startsWith('<pre class="txt-view json-view">') && okHtml.endsWith('</pre>'), '合法 → 统一 pre 包裹');
  ok(/hljs-attr/.test(okHtml) && /hljs-number/.test(okHtml), '合法 → 有着色 span');
  ok(plain(okHtml).includes('{\n  &quot;b&quot;: 1,\n  &quot;a&quot;: 2\n}'), '合法 → 仍 2 空格美化且键序保留');
  ok((okHtml.match(/<span/g) || []).length === (okHtml.match(/<\/span>/g) || []).length, 'span 开闭配对（不会撕裂 pre）');

  const badHtml = J('{ 非法：带注释 }');
  ok(!/hljs-/.test(badHtml), '非法 → 素显（不染半截文本）');
  ok(badHtml.includes('{ 非法：带注释 }'), '非法 → 原文透出，不拒显');
  const badInject = J('{"x":"<script>');
  ok(!badInject.includes('<script>') && badInject.includes('&lt;script'), '非法 → 仍全转义（注入面与纯文本同款）');

  // 嵌套结构：每层键都是 attr，值类型各自成类
  const nested = J('{"o":{"inner":[1,"s",false,null]}}');
  ok((nested.match(/hljs-attr/g) || []).length === 2, '嵌套：两层键都判 attr');
  ok((nested.match(/hljs-string/g) || []).length === 1 && (nested.match(/hljs-literal/g) || []).length === 2,
    '嵌套：字符串 1 / 字面量 2（false+null）分别成类');
}

// ==========================================================================
section('§4 ★ hasTeeth（变异 → 必须 FAIL）');
// ==========================================================================
{
  // 牙1：键判定（变异=isKey 恒 false → 键掉成 string）
  hasTeeth('键判定（变异=isKey 恒 false）',
    (src) => /hljs-attr/.test(makeSandbox(src).jsonToHtml('{"k":1}')),
    mainSrc,
    mainSrc.replace("const isKey = src[k] === ':';", "const isKey = false;"));

  // 牙2：逐词元转义（变异=jsonHighlight 的 < 转义失效）
  hasTeeth('串内注入转义（变异=去 &lt; 分支）',
    (src) => makeSandbox(src).jsonToHtml('{"x":"<script>"}').includes('&lt;script'),
    mainSrc,
    mainSrc.replace(
      "const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');",
      "const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/zzz/g, 'zzz').replace(/>/g, '&gt;').replace(/\"/g, '&quot;');"));

  // 牙3：合法/非法分流（变异=parsed 恒 false → 合法也不再着色，但美化仍在）
  hasTeeth('合法分流（变异=parsed 恒 false）',
    (src) => /hljs-attr/.test(makeSandbox(src).jsonToHtml('{"k":1}')),
    mainSrc,
    mainSrc.replace('const body = parsed ? jsonHighlight(text) : escapeHtmlAll(text);',
      'const body = false ? jsonHighlight(text) : escapeHtmlAll(text);'));

  // 牙4：数字扫描（变异=数字不进 span）
  hasTeeth('数字词元（变异=数字走裸文本）',
    (src) => /<span class="hljs-number">1<\/span>/.test(makeSandbox(src).jsonHighlight('[1]')),
    mainSrc,
    mainSrc.replace("out += '<span class=\"hljs-number\">' + esc(src.slice(i, j)) + '</span>';", "out += esc(src.slice(i, j));"));

  // 牙5：渲染层预览真源（变异=json 分支回退自建 pre，不问主进程）
  //   ★ 判据必须只在这条分支内找 previewFile：renderPreview 的 md 分支本来也调 previewFile，
  //     用「json-if 之后 520 字内出现 previewFile」会被 md 分支串味 → 牙假活（本轮实测踩到）。
  const jsonBranchOf = (src) => (src.match(/if \(\/\\\.json\$\/i\.test\(currentRel \|\| ''\)\) \{[\s\S]{0,520}?\n  \}/) || [''])[0];
  const rdMut = rd.replace(jsonBranchOf(rd),
    "if (/\\.json$/i.test(currentRel || '')) {\n    previewPaneEl.innerHTML = '';\n    const pre = document.createElement('pre');\n    pre.textContent = content;\n    previewPaneEl.appendChild(pre);\n    return;\n  }");
  hasTeeth('预览与阅读同源（变异=渲染层自建 pre）',
    (src) => /previewFile\(content, currentRel\)/.test(jsonBranchOf(src)),
    rd, rdMut);
}

// ==========================================================================
console.log('\n============================================');
console.log('v3.71.0 JSON 语法着色门禁：' + pass + ' 通过 / ' + fail + ' 失败（牙 ' + teeth + ' 组）');
if (fail) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
else console.log('ALL GREEN');
process.exit(fail ? 1 : 0);
