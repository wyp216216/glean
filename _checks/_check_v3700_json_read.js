/* ============================================================================
 * _check_v3700_json_read.js —— v3.70.0 专项门禁：JSON 文档入库与读取（用户直接指令）
 *
 * 背景：库里此前只有 md/markdown/txt（可读文本）与 pdf/图片/Office（binary 只挂载）两类。
 *   用户要求「增加读取 json 文档的功能」。口径裁决：JSON 是文本格式 → 走 txt **同款可读口径**
 *   （不置 binary 位），与 pdf/图片「只挂载不解析」划清界限；消费点（excerpts:list / 全文搜索 /
 *   待办扫描 / 字数统计）本来就只滤 binary，JSON 自动获得与 txt 完全同权。
 *
 * 口径（本门禁钉住）：
 *   · scanTree 独立 else-if 分支（md 正则一个字节不动——_check_v210.js / _check_v3_office.js 逐字钉）。
 *   · file:read json 分支：合法 JSON 先 2 空格缩进美化，非法原样透出——绝不因「不是严格 JSON」拒显；
 *     escapeHtmlAll 全转义（txt 同款，防 </pre> 逃逸与脚本注入）；docKind 三态 json/txt/md。
 *   · 渲染层：renderPreview 编辑双栏预览 txt|json 同口径（JSON 不是 Markdown，不进 marked）；
 *     导入/拖入白名单加 .json。
 *   · 新建/改名后缀保留带 json（防「data.json.md」双后缀怪名——S7 对 txt 的同款裁决）。
 *   · 零新增 IPC 通道（handle 38 / invoke 185 不动）。
 *
 * 覆盖：
 *   §1 接线与口径（scanTree 分支不置 binary / file:read 三态 / 渲染层两处 / 后缀保留三处 / 零新通道）
 *   §2 ★ 真跑 jsonToHtml（合法美化 / 非法原样 / 全转义防注入 / class 钩子）
 *   §3 ★ 真跑后缀保留表达式（json / 大写 / txt / 无后缀 / rename 同口径）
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

// 从函数声明起点做括号配对，取完整函数体（含前缀注释之外的声明本身）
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
// 提取单行表达式（按行首锚定取一整行，供 vm eval 真跑）
function extractLine(src, anchor) {
  const i = src.indexOf(anchor);
  if (i < 0) return null;
  const lineStart = src.lastIndexOf('\n', i) + 1;
  const lineEnd = src.indexOf('\n', i);
  return src.slice(lineStart, lineEnd < 0 ? src.length : lineEnd).trim();
}

// ==========================================================================
section('§1 接线与口径（scanTree / file:read / 渲染层 / 后缀保留 / 零新通道）');
// ==========================================================================
{
  // ① scanTree 独立 else-if 分支，且分支段内**不置 binary**（= 可读文本，与 pdf/图片/Office 分家）
  const iJ = mainSrc.indexOf('else if (/\\.json$/i.test(e.name))');
  ok(iJ > 0, 'scanTree 有独立 .json else-if 分支（不塞进 md 串——md 正则被 v210/v3_office 逐字钉）');
  const iJend = mainSrc.indexOf('dirs.sort((a, b)', iJ);
  const jsonSeg = iJend > 0 ? mainSrc.slice(iJ, iJend) : '';
  ok(jsonSeg && !/binary:\s*true/.test(jsonSeg), 'json 分支段内不置 binary 位（= 与 txt 同权：可编辑/可搜索/可统计）',
    jsonSeg && /binary:\s*true/.test(jsonSeg) ? '段内混入 binary:true' : '');
  ok(/title: e\.name\.replace\(\/\\.json\$\/i, ''\)/.test(jsonSeg), 'json 节点 title = 去后缀基名');
  ok(/ctime: stat\.birthtimeMs \|\| 0/.test(jsonSeg), 'json 节点带 ctime（v3.12.15 创建时间口径不破）');

  // ② file:read：isJson 变量 + html / docKind 三态
  ok(/const isJson = \/\\.json\$\/i\.test\(rel\);/.test(mainSrc), 'file:read 有 isJson 判定');
  ok(/html: isJson \? jsonToHtml\(raw\) : \(isTxt \? txtToHtml\(raw\) : renderMarkdown\(raw, rel\)\)/.test(mainSrc),
    'file:read html 三态（json → jsonToHtml，合法美化/非法原样）');
  ok(/docKind: isJson \? 'json' : \(isTxt \? 'txt' : 'md'\)/.test(mainSrc),
    'file:read docKind 三态（json/txt/md）');

  // ③ jsonToHtml：美化 + 全转义 + class 钩子
  ok(/function jsonToHtml\(raw\)/.test(mainSrc), 'jsonToHtml 函数存在');
  ok(/class="txt-view json-view"/.test(mainSrc), '预览 class 复用 txt-view 样式 + json-view 钩子');
  const jfn = extractFn(mainSrc, 'jsonToHtml');
  ok(!!jfn && /escapeHtmlAll\(text\)/.test(jfn), 'jsonToHtml 输出走 escapeHtmlAll 全转义（防 </pre> 逃逸/注入）');

  // ④ 渲染层两处
  //    v3.71.0 重基线：json 从「与 txt 合并成一条纯文本分支」拆成独立分支（走主进程 jsonToHtml 着色），
  //    txt 仍留纯文本分支；口径不变——两者都不进 marked。分别钉两条分支的存在性。
  ok(/if \(\/\\\.json\$\/i\.test\(currentRel \|\| ''\)\) \{[\s\S]{0,400}?previewFile\(content, currentRel\)/.test(rd),
    'renderPreview json 分支走主进程着色（JSON 不进 marked）');
  ok(/if \(\/\\\.txt\$\/i\.test\(currentRel \|\| ''\)\) \{/.test(rd),
    'renderPreview txt 分支保留（纯文本不解析，回归不变）');
  ok(/\/\\\.\(md\|markdown\|txt\|pdf\|json\)\$\/i\.test\(p\)/.test(rd),
    '导入/拖入白名单加 .json');
  ok(!/只支持 \.md \/ \.markdown \/ \.txt \/ \.pdf'/.test(rd) || /只支持 \.md \/ \.markdown \/ \.txt \/ \.pdf \/ \.json/.test(rd),
    '导入拒绝文案与白名单同步（不出现漏列 json 的旧文案）');

  // ⑤ 新建/改名后缀保留三处
  ok((mainSrc.match(/\/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(v\.name\) \? v\.name : v\.name \+ '\.md'/g) || []).length >= 2,
    'file:create 与 file:createFromTemplate 双入口「带后缀原样保留」含 json');
  ok(/\/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(target\)/.test(mainSrc),
    '重命名 target 后缀保留含 json（防 data.json 改名变 data.json.md）');

  // ⑥ 零新增 IPC 通道
  const hCount = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
  const iCount = (readSrc('preload.js').match(/ipcRenderer\.invoke\(/g) || []).length;
  ok(hCount === 38, 'main.js ipcMain.handle 计数不变（零新增通道）', 'n=' + hCount);
  ok(iCount === 187, 'preload ipcRenderer.invoke 计数不变（零新增通道）', 'n=' + iCount);
}

// ==========================================================================
section('§2 ★ 真跑 jsonToHtml（vm 沙箱：提取 main.js 真函数体执行）');
// ==========================================================================
{
  const jfn = extractFn(mainSrc, 'jsonToHtml');
  const efn = extractFn(mainSrc, 'escapeHtmlAll');
  // v3.71.0 重基线：jsonToHtml 现在把合法分支交给 jsonHighlight 套 <span class="hljs-*">，
  //   沙箱必须一并注入该函数（否则 ReferenceError → 本节全红）；结构性断言一律先剥标签再比对可见文本。
  const hfn = extractFn(mainSrc, 'jsonHighlight');
  const sandbox = {};
  vm.createContext(sandbox);
  vm.runInContext(efn + '\n' + hfn + '\n' + jfn + '\nthis.jsonToHtml = jsonToHtml;', sandbox);
  const jsonToHtml = sandbox.jsonToHtml;
  const stripColor = (h) => String(h).replace(/<span class="hljs-[a-z]+">/g, '').replace(/<\/span>/g, '');

  // ① 合法 JSON → 2 空格缩进美化 + 键序保留（引号经 escapeHtmlAll 转义成 &quot;）
  const h1 = jsonToHtml('{"b":1,"a":2}');
  ok(stripColor(h1).includes('{\n  &quot;b&quot;: 1,\n  &quot;a&quot;: 2\n}'), '合法 JSON → 2 空格缩进美化（键序保留，引号转义）', JSON.stringify(h1.slice(5, 60)));
  ok(h1.startsWith('<pre class="txt-view json-view">') && h1.endsWith('</pre>'), '输出包裹 txt-view json-view 的 pre');

  // ② 嵌套 + 特殊字符 → 全转义（防 </pre> 逃逸与脚本注入）
  const evil = '{"x":"</pre><script>alert(1)<\/script>","arr":[1,2,{"deep":true}]}';
  const h2 = jsonToHtml(evil);
  ok(!h2.includes('<script>') && h2.includes('&lt;script&gt;'), '正文里的 <script> 被全转义（不逃逸 pre）');
  ok(!h2.includes('</pre><script'), '嵌入的 </pre> 被转义（不提前截断 pre 块）');
  ok(stripColor(h2).includes('&quot;deep&quot;: true'), '美化后的引号也走转义（&quot;）');

  // ③ 非法 JSON → 原样透出（绝不拒显；只做转义）
  const raw3 = '{ 非法：带注释 /* x */ }';
  const h3 = jsonToHtml(raw3);
  ok(h3.includes('{ 非法：带注释 /* x */ }'), '非法 JSON → 原样透出（不美化也不拒显）');
  ok(h3.includes('class="txt-view json-view"'), '非法 JSON 仍有统一 pre 包裹');

  // ④ 边界：空串 / 纯量 JSON
  ok(jsonToHtml('42').includes('42'), '纯量 JSON（42）合法 → 照样美化透出');
  ok(jsonToHtml('null').trim() !== '' && jsonToHtml('null').includes('null'), 'null 合法 → 透出');
}

// ==========================================================================
section('§3 ★ 真跑后缀保留表达式（提取 main.js 真行 vm eval）');
// ==========================================================================
{
  const createLine = extractLine(mainSrc, "const fileName = /\\.(md|markdown|txt|json)$/i.test(v.name)");
  ok(!!createLine, '提取到新建后缀保留行');
  const sb = {};
  vm.createContext(sb);
  // 取 `=` 之后的完整三元表达式（去掉行尾分号），包成箭头函数真跑
  const expr = createLine.slice(createLine.indexOf('=') + 1).replace(/;\s*$/, '').trim();
  vm.runInContext('this.pick = (v) => (' + expr + ');', sb);
  const pick = sb.pick;
  ok(pick({ name: 'data.json' }) === 'data.json', '新建 data.json → 原样保留（不产 data.json.md 双后缀）');
  ok(pick({ name: 'X.JSON' }) === 'X.JSON', '大写 .JSON 也命中（/i 标志）');
  ok(pick({ name: '笔记.txt' }) === '笔记.txt', 'txt 保留行为回归不变');
  ok(pick({ name: '无后缀' }) === '无后缀.md', '无后缀仍默认补 .md（不主动产 json）');
  ok(pick({ name: 'data.jsonx' }) === 'data.jsonx.md', '伪后缀 .jsonx 不命中（仍补 .md）');

  const renameLine = extractLine(mainSrc, "if (!isDir && !/\\.(md|markdown|txt|json)$/i.test(target))");
  ok(!!renameLine, '提取到改名后缀保留行');
  const sb2 = {};
  vm.createContext(sb2);
  // 整行 `if (cond) action;` 原样搬进箭头函数体，再补 return —— 不做任何字符串改写
  const body = renameLine.slice(renameLine.indexOf('if ('));
  vm.runInContext('this.ren = (isDir, target) => { ' + body + ' return target; };', sb2);
  const ren = sb2.ren;
  ok(ren(false, 'config') === 'config.md', '改名裸名仍补 .md（旧口径不变）');
  ok(ren(false, 'config.json') === 'config.json', '改名带 .json → 保持 json（不加 .md）');
  ok(ren(true, '任何名字') === '任何名字', '目录改名不动后缀');
}

// ==========================================================================
section('§4 ★ hasTeeth（变异 → 必须 FAIL）');
// ==========================================================================
{
  const efn = extractFn(mainSrc, 'escapeHtmlAll');
  const jfn = extractFn(mainSrc, 'jsonToHtml');
  const hfnX = extractFn(mainSrc, 'jsonHighlight'); // v3.71.0：着色函数进沙箱
  const stripX = (h) => String(h).replace(/<span class="hljs-[a-z]+">/g, '').replace(/<\/span>/g, '');

  // 牙1：去掉美化（jsonToHtml 变异成不 stringify——非法路径原样，输出无缩进换行）
  hasTeeth('jsonToHtml 美化（变异=不 stringify）',
    (src) => {
      const sb = {}; vm.createContext(sb);
      vm.runInContext(extractFn(src, 'escapeHtmlAll') + '\n' + extractFn(src, 'jsonHighlight') + '\n' + extractFn(src, 'jsonToHtml') + '\nthis.f = jsonToHtml;', sb);
      return stripX(sb.f('{"b":1,"a":2}')).includes('{\n  &quot;b&quot;: 1');
    },
    mainSrc,
    mainSrc.replace('try { text = JSON.stringify(JSON.parse(raw), null, 2); parsed = true; } catch (_) {}', ''));

  // 牙2：全转义（变异=escapeHtmlAll 的 < 转义被换成无效分支；判据=输出含 &lt; 转义）
  //   v3.71.0 调整探针输入：合法 JSON 现在走 jsonHighlight 自带的逐词元转义，拔掉 escapeHtmlAll 的
  //   `<` 分支已不再影响它（牙会假活）。改用**非法** JSON 探针——那条路才真吃 escapeHtmlAll。
  hasTeeth('jsonToHtml 全转义（变异=escapeHtmlAll 去 &lt; 分支）',
    (src) => {
      const sb = {}; vm.createContext(sb);
      vm.runInContext(extractFn(src, 'escapeHtmlAll') + '\n' + extractFn(src, 'jsonHighlight') + '\n' + extractFn(src, 'jsonToHtml') + '\nthis.f = jsonToHtml;', sb);
      return sb.f('{"x":"<script>').includes('&lt;script');
    },
    mainSrc,
    mainSrc.replace(efn, efn.replace("replace(/</g, '&lt;')", "replace(/zzz/g, 'zzz')")));

  // 牙3：scanTree 分支不置 binary（变异=加 binary:true）
  hasTeeth('json 分支可读口径（变异=加 binary:true）',
    (src) => {
      const i = src.indexOf('else if (/\\.json$/i.test(e.name))');
      const j = src.indexOf('dirs.sort((a, b)', i);
      const seg = src.slice(i, j);
      return seg && !/binary:\s*true/.test(seg);
    },
    mainSrc,
    mainSrc.replace("title: e.name.replace(/\\.json$/i, ''),", "title: e.name.replace(/\\.json$/i, ''), binary: true,"));

  // 牙4：docKind 三态（变异=回退旧两态）
  hasTeeth('docKind 三态（变异=回退 txt 两态）',
    (src) => /docKind: isJson \? 'json' : \(isTxt \? 'txt' : 'md'\)/.test(src),
    mainSrc,
    mainSrc.replace("docKind: isJson ? 'json' : (isTxt ? 'txt' : 'md')", "docKind: isTxt ? 'txt' : 'md'"));

  // 牙5：后缀保留含 json（变异=去掉 |json）
  hasTeeth('新建后缀保留含 json（变异=去掉 |json）',
    (src) => (src.match(/\/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(v\.name\) \? v\.name : v\.name \+ '\.md'/g) || []).length >= 2,
    mainSrc,
    mainSrc.replace(/\(md\|markdown\|txt\|json\)\$\/i\.test\(v\.name\)/g, '(md|markdown|txt)$/i.test(v.name)'));
}

// ==========================================================================
console.log('\n============================================');
console.log('v3.70.0 JSON 文档读取门禁：' + pass + ' 通过 / ' + fail + ' 失败（牙 ' + teeth + ' 组）');
if (fail) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
