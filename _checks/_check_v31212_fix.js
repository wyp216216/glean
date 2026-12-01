#!/usr/bin/env node
'use strict';
// =============================================================================
// _check_v31212_fix.js — v3.12.12 围栏代码块 → 卡片式代码块（第七批真机反馈）
// -----------------------------------------------------------------------------
// 背景：v3.12.11 悬浮工具条落地当晚用户追加（附腾讯文档截图）：要做成「卡片式代码块」
//   ——常驻头栏（折叠箭头 + 语言标签 + 全选/自动换行开关/复制）+ 正文按逻辑行编号。
// 实现：enhancePreCopy 重建每块为 div.pre-card：
//   head = bFold(▼ 折叠)/.pre-card-lang/bSel/bWrap/bCopy；
//   body = .pre-lines（.pre-row = .pre-ln 行号 + .pre-lc 内容）+ 原码 pre.pre-src（隐藏）。
//   preSplitLineHtml 按 '\n' 拆文本节点，跨行元素（hljs 多行 span）用开标签栈续行重开、
//   行尾补闭合——高亮不丢；文本节点一律转义；行号 user-select:none 不混入选区。
//   默认自动换行 ON；bWrap 切 --nowrap（body 横滚）；bFold 切 --folded（body 隐藏）。
// 本门禁钉：
//   A 拆行器契约：打开链快照分段、共同前缀回退/重开、行尾闭合、转义、尾空行弹出
//   B 卡片装配：pre-ln/pre-lc 行结构、原码 pre.pre-src 保留、bFold/bWrap/bCopy 接线
//   C 语言标签：language- 解析 + MAP + Plain Text 兜底
//   D CSS 契约：卡片描边圆角 token、行号 user-select:none、默认 pre-wrap、--nowrap 横滚、
//     .pre-src 隐藏、--folded body 隐藏
//   E 拆行器**真跑**（最小 DOM 桩 + vm）：跨行元素从行中间开始时不左溢色、往返逐字、
//     每行标签自洽、出栈续写不回包、嵌套跨行、转义、空块
//   F 折叠态「全选」自愈（display:none 的选区取不到文本 → 先展开）
// ★ v3.12.13 教训：本门禁首版只有 A~D 静态锚，全绿却漏了「左溢色」——静态锚只能钉
//   「代码长什么样」，钉不住「拆出来的东西对不对」。E 组起改为行为判据（变异可证）。
// 变异自证（牙）：锚点逐字钉，变异后必红。
// =============================================================================
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");

let passCount = 0;
let failCount = 0;
const failures = [];
function ok(cond, label, detail) {
  if (cond) { passCount++; console.log('  \u2713 ' + label + (detail ? '  [' + detail + ']' : '')); }
  else { failCount++; failures.push(label); console.error('  \u2717 ' + label + (detail ? '  [' + detail + ']' : '')); }
}
function readSrc(rel) { return fs.readFileSync(path.join(ROOT, rel), 'utf8').replace(/\r\n/g, '\n'); }
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let depth = 0, j = src.indexOf('{', i);
  for (let k = j; k < src.length; k++) {
    if (src[k] === '{') depth++;
    else if (src[k] === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  return '';
}

const R = readSrc('renderer.js');
const CS = readSrc('styles.css');

console.log('\n[A] 拆行器 preSplitLineHtml 契约');
const fnSplit = extractFn(R, 'preSplitLineHtml');
ok(fnSplit.length > 300, 'A1 ★ preSplitLineHtml 已定义且非空壳');
ok(/while \(i < prev\.length && i < op\.length && prev\[i\] === op\[i\]\) i\+\+;/.test(fnSplit)
  && /for \(let k = prev\.length - 1; k >= i; k--\) s \+= prev\[k\]\.c;/.test(fnSplit)
  && /for \(let k = i; k < op\.length; k\+\+\) s \+= op\[k\]\.o;/.test(fnSplit)
  && /if \(last && last\.opens === curOpens\) \{ last\.h \+= h; return; \}/.test(fnSplit),
  'A2 ★ 打开链快照分段 + 共同前缀回退/重开 + 行尾补闭合（跨行元素从行中间开始时，之前内容不被裹进去）');
ok(fnSplit.indexOf(".replace(/&/g, '&amp;')") >= 0
  && fnSplit.indexOf("'&lt;'") >= 0 && fnSplit.indexOf("'&gt;'") >= 0,
  'A3 ★ 文本节点一律转义（& < >），元素 outerHTML 原样复用');
ok(fnSplit.indexOf("split('\\n')") >= 0 && fnSplit.indexOf("node.outerHTML") >= 0,
  'A4 文本节点按 \\n 切行；单行元素整段 outerHTML 复用');
const fnEnh = extractFn(R, 'enhancePreCopy');
ok(/while \(lines\.length && lines\[lines\.length - 1\] === ''\) lines\.pop\(\);/.test(fnEnh),
  'A5 ★ 围栏尾换行不渲染空行号（尾空行弹出）');

console.log('\n[B] 卡片装配契约');
ok(fnEnh.indexOf("card.className = 'pre-card'") >= 0
  && fnEnh.indexOf("'pre-card-head'") >= 0 && fnEnh.indexOf("'pre-card-body'") >= 0
  && fnEnh.indexOf("'pre-lines'") >= 0,
  'B1 ★ pre-card / head / body / lines 四层结构');
ok(/'<div class="pre-row"><span class="pre-ln">' \+ \(li \+ 1\) \+ '<\/span><span class="pre-lc">' \+ lines\[li\] \+ '<\/span><\/div>'/.test(fnEnh),
  'B2 ★ 行结构 = .pre-row(.pre-ln 行号 + .pre-lc 内容)，行号从 1 起');
ok(fnEnh.indexOf('body.appendChild(pre)') >= 0 && fnEnh.indexOf("pre.classList.add('pre-src')") >= 0,
  'B3 ★ 原码 pre.pre-src 保留在 body 内（复制/全选文本源，不丢字）');
ok(fnEnh.indexOf("card.classList.toggle('pre-card--folded')") >= 0,
  'B4 折叠钮切 pre-card--folded（▼ 收起/展开本块）');
ok(fnEnh.indexOf("card.classList.toggle('pre-card--nowrap')") >= 0
  && fnEnh.indexOf("nowWrap ? '自动换行' : '取消自动换行'") >= 0,
  'B5 ★ 换行钮切 pre-card--nowrap + 文案随态翻转（默认自动换行 ON）');
ok(fnEnh.indexOf("if (!pre.dataset || pre.dataset.preCopy === '1') continue;") >= 0
  && fnEnh.indexOf("pre.classList.contains('md-mermaid')") >= 0,
  'B6 幂等 dataset + mermaid 排除（v3.12.11 契约延续）');

console.log('\n[C] 语言标签 preLangLabel');
const fnLang = extractFn(R, 'preLangLabel');
ok(/language-\(\[A-Za-z0-9\+#_-\]\+\)/.test(fnLang), 'C1 ★ code.language-xxx 解析');
ok(fnLang.indexOf("if (!m) return 'Plain Text';") >= 0
  && fnLang.indexOf("javascript: 'JavaScript'") >= 0 && fnLang.indexOf("typescript: 'TypeScript'") >= 0,
  'C2 无 lang 兜底 Plain Text + 常见语言 MAP');
ok(fnLang.indexOf("m[1].charAt(0).toUpperCase() + m[1].slice(1)") >= 0,
  'C3 未知语言首字母大写回落');

console.log('\n[D] CSS 契约（styles.css）');
ok(/\.pre-card \{[\s\S]*?border: 1px solid var\(--line\);[\s\S]*?border-radius: 8px;[\s\S]*?background: var\(--panel\);/.test(CS),
  'D1 ★ 卡片描边/圆角/底色全 token（零字面色值）');
ok(/\.pre-ln \{[\s\S]*?user-select: none;/.test(CS) && /\.pre-ln \{[\s\S]*?text-align: right;/.test(CS),
  'D2 ★ 行号 user-select:none（拖选/复制不带行号）+ 右对齐');
ok(/\.pre-lc \{[\s\S]*?white-space: pre-wrap;[\s\S]*?word-break: break-word;/.test(CS),
  'D3 ★ 默认自动换行（pre-wrap + break-word，提示词场景横滚是痛点本源）');
ok(/\.pre-card--nowrap \.pre-lc \{ white-space: pre; \}/.test(CS)
  && /\.pre-card--nowrap \.pre-lines \{ overflow-x: auto; \}/.test(CS),
  'D4 --nowrap：内容不折行 + body 横向滚动');
ok(/\.pre-src \{ display: none !important; \}/.test(CS),
  'D5 ★ 原码 pre 隐藏（!important 压过 #content pre 等更高特异性规则）');
ok(/\.pre-card--folded \.pre-card-body \{ display: none; \}/.test(CS),
  'D6 折叠态 body 隐藏');
ok(/\.pre-card--folded \.pre-card-fold \{ transform: rotate\(-90deg\); \}/.test(CS),
  'D7 折叠箭头随态旋转（无 JS 内联样式）');

console.log('\n[E] 拆行器真跑（最小 DOM 桩 + vm：行为判据）');
// 静态锚钉不住「拆出来的东西对不对」：v3.12.12 首版 A~D 全绿，真机却左溢色
//   （hljs 跨行 span 从行中间开始时，行内容器里的前缀被一起裹进 span）。本组真跑。
function mkDom() {
  function esctext(s) { return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function txt(t) { return { nodeType: 3, textContent: String(t) }; }
  function el(tag, attrs, kids) {
    const n = { nodeType: 1, tagName: tag.toUpperCase(), attributes: [], childNodes: kids || [] };
    Object.keys(attrs || {}).forEach((k) => n.attributes.push({ name: k, value: attrs[k] }));
    Object.defineProperty(n, 'textContent', { get() { return n.childNodes.map((c) => c.textContent).join(''); } });
    Object.defineProperty(n, 'outerHTML', {
      get() {
        let a = '';
        n.attributes.forEach((at) => { a += ' ' + at.name + '="' + String(at.value).replace(/"/g, '&quot;') + '"'; });
        return '<' + tag + a + '>' + n.childNodes.map((c) => (c.nodeType === 3 ? esctext(c.textContent) : c.outerHTML)).join('') + '</' + tag + '>';
      }
    });
    return n;
  }
  return { txt: txt, el: el };
}
function loadSplit(fnSource) {
  const vm = require('vm');
  const ctx = { String: String, Array: Array };
  vm.createContext(ctx);
  vm.runInContext(fnSource + '\nthis.__split = preSplitLineHtml;', ctx);
  return ctx.__split;
}
const plainOf = (h) => h.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
const balanced = (h) => (h.match(/<span/g) || []).length === (h.match(/<\/span>/g) || []).length;
const D = mkDom();
// hljs 对 `const s = \`line1\nline2\`` 的真实输出结构：跨行 span 从**行中间**开始
function hljsCase(txt, el) {
  return el('code', { class: 'language-js' }, [
    el('span', { class: 'hljs-keyword' }, [txt('const')]),
    txt(' s = '),
    el('span', { class: 'hljs-string' }, [txt('`line1\nline2`')]),
    txt(';')
  ]);
}
let splitP = null;
try { splitP = loadSplit(fnSplit); } catch (e) { splitP = null; }
ok(typeof splitP === 'function', 'E1 ★ 拆行器可真实执行（vm + 最小 DOM 桩）');
const s1 = splitP ? splitP(hljsCase(D.txt, D.el)) : [];
ok(s1.length === 2 && s1[0].indexOf(' s = ') >= 0
  && s1[0].indexOf(' s = ') < s1[0].indexOf('hljs-string'),
  'E2 ★★ 跨行 span 从行中间开始时，元素前的内容留在 span 之外（不再颜色左溢）', s1[0]);
ok(s1[0] === '<span class="hljs-keyword">const</span> s = <span class="hljs-string">`line1</span>'
  && s1[1] === '<span class="hljs-string">line2`</span>;',
  'E3 ★ 行内容逐字符合预期（前缀 + 开标签 + 行内内容 + 行尾闭合）', JSON.stringify(s1));
ok(s1.map(plainOf).join('\n') === 'const s = `line1\nline2`;',
  'E4 ★ 往返逐字一致（不丢字 / 不多字 / 不乱序）', JSON.stringify(s1.map(plainOf)));
ok(s1.length > 0 && s1.every(balanced),
  'E5 ★ 每行标签自洽（span 开闭配平，插进 innerHTML 不会把下一行吃掉）');
const s2 = splitP ? splitP(D.el('code', {}, [D.txt('X'), D.el('span', {}, [D.txt('a\nb')]), D.txt('tail')])) : [];
ok(JSON.stringify(s2) === JSON.stringify(['X<span>a</span>', '<span>b</span>tail']),
  'E6 ★ 跨行元素出栈后同行续写不被回包（不吞字也不多包一层）', JSON.stringify(s2));
const s3 = splitP ? splitP(D.el('code', {}, [D.txt('if (a < b && c > d) {}\n<div>')])) : [];
ok(s3.length === 2 && s3[0] === 'if (a &lt; b &amp;&amp; c &gt; d) {}' && s3[1] === '&lt;div&gt;',
  'E7 ★ 文本节点转义 < & >', JSON.stringify(s3));
const s4 = splitP ? splitP(D.el('code', {}, [D.txt('')])) : null;
ok(JSON.stringify(s4) === '[""]', 'E8 空块 → 单空行（不抛异常）', JSON.stringify(s4));
const s5 = splitP ? splitP(D.el('code', {}, [
  D.el('span', { class: 'hljs-comment' }, [D.txt('a\n'), D.el('em', {}, [D.txt('b\nc')])])
])) : [];
ok(s5.map(plainOf).join('\n') === 'a\nb\nc' && s5.length > 0 && s5.every((x) => x.indexOf('<span') >= 0),
  'E9 ★ 嵌套跨行元素：往返一致且每行都保留高亮上下文', JSON.stringify(s5.map(plainOf)));

console.log('\n[F] 折叠态「全选」自愈');
const fnSel = extractFn(R, 'preSelectAll');
ok(fnSel.indexOf("card.classList.contains('pre-card--folded')") >= 0
  && fnSel.indexOf("card.classList.remove('pre-card--folded')") >= 0,
  'F1 ★ 折叠态点「全选」先展开（display:none 的选区取不到文本，点了像没反应）');
ok(fnSel.indexOf("card.querySelector('.pre-lines')") >= 0,
  'F2 全选仍以 .pre-lines 为源（行号 user-select:none 不进选区，v3.12.12 契约延续）');

console.log('\n[变异自证：牙]');
// 牙1：共同前缀回退/重开拆除（每行无脑全开全关 = 左溢色复现）→ A2 必红
const mT1 = fnSplit.replace('while (i < prev.length && i < op.length && prev[i] === op[i]) i++;', '')
  .replace('for (let k = i; k < op.length; k++) s += op[k].o;', '');
ok(fnSplit.indexOf('op[k].o') >= 0 && !/while \(i < prev\.length/.test(mT1) && !mT1.includes('op[k].o'),
  '牙1：共同前缀回退/重开拆除 → A2 必红');
// 牙6：行为级牙 —— 把「按深度分段」退化成「整行一段、按最内层包」（= v3.12.12 首版
//     左溢色的等价行为），喂给真跑用例，E2 判据必须翻红
const mutBleed = fnSplit.replace('const last = chunks[chunks.length - 1];',
  'const last = chunks[chunks.length - 1]; if (last) { last.opens = stack.slice(); last.h += h; return; }');
let mutS1 = [];
try { mutS1 = loadSplit(mutBleed)(hljsCase(D.txt, D.el)); } catch (e) { mutS1 = []; }
ok(mutBleed !== fnSplit && mutS1.length > 0
  && !(mutS1[0].indexOf(' s = ') >= 0 && mutS1[0].indexOf(' s = ') < mutS1[0].indexOf('hljs-string')),
  '牙6：分段退化成整行一包 → E2 必红（左溢色在真跑里复现）', mutS1[0]);
// 牙2：尾空行弹出拆除 → A5 必红
const mT2 = R.replace("while (lines.length && lines[lines.length - 1] === '') lines.pop(); // 围栏尾换行不渲染空行号", '');
ok(!/while \(lines\.length && lines\[lines\.length - 1\] === ''\) lines\.pop\(\)/.test(mT2), '牙2：尾空行弹出拆除 → A5 必红');
// 牙3：原码 pre 保留拆除（复制源丢失 → 不丢字契约破坏）→ B3 必红
const mT3 = R.replace("body.appendChild(pre); // 原码 pre 保留在 body 内（.pre-src 隐藏）：复制/全选文本源，不丢字", 'void 0;')
  .replace("pre.classList.add('pre-src');", 'void 0;');
ok(!mT3.includes("pre.classList.add('pre-src')"), '牙3：原码 pre 保留拆除 → B3 必红');
// 牙4：换行开关拆除（标签翻转 + class 切换一起拆）→ B5 必红
const mT4 = R.replace("const nowWrap = card.classList.toggle('pre-card--nowrap');\n      bWrap.textContent = nowWrap ? '自动换行' : '取消自动换行';", 'void 0;');
ok(!mT4.includes("nowWrap ? '自动换行' : '取消自动换行'"), '牙4：换行开关拆除 → B5 必红');
// 牙5：行号 user-select:none 拆除（行号混入选区）→ D2 必红
const mT5 = CS.replace(/\.pre-ln \{([\s\S]*?)user-select: none;/, '.pre-ln {$1');
ok(!/\.pre-ln \{[^}]*user-select: none;/.test(mT5), '牙5：行号 user-select:none 拆除 → D2 必红');

console.log('\n========================================');
console.log('pass=' + passCount + ' fail=' + failCount);
if (failCount) { console.log('FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('ALL GREEN');
