#!/usr/bin/env node
'use strict';
// =============================================================================
// _check_v31211_fix.js — v3.12.11 围栏代码块「全选 / 复制」悬浮工具条（第六批真机反馈）
// -----------------------------------------------------------------------------
// 背景：提示词类文档大量用 ``` 围栏块承载整段提示词（真机截图 2026-11-07：
//   「01 沙谷九户」整段提示词块横向滚动，手动拖选极易漏字），要求加全选 + 整块复制。
// 实现范式：与 enhanceMermaid 同款「原位包裹 + 工具条」——
//   enhancePreCopy(root)：给 root 内每个 <pre>（mermaid 块除外）包 .pre-copy-wrap，
//   挂兄弟节点 .pre-copy-bar（全选/复制两钮）；幂等 dataset.preCopy === '1'。
// 本门禁钉：
//   A 函数契约：定义在 renderer.js / 幂等 / mermaid 排除 / 工具条为兄弟节点
//   B 挂钩：预览态 + 阅读态（含 if (res.ok) 形态）+ WYSIWYG + office 预览，共 4 处；
//     且预览态挂在 buildPreviewMap **之前**（包裹改变顶层块结构，映射必须后跑）
//   C 文本源：<code> 优先，裸 pre 逐子节点拼接并剔除 .pre-copy-bar（工具条文字不混入）
//   D 复制通道：navigator.clipboard.writeText + toast 反馈；全选走 Range + addRange
//   E CSS：wrap 相对定位 / bar absolute 右上 + opacity:0 悬停显 / 按钮现役 token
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

console.log('\n[A] enhancePreCopy 函数契约');
const fn = extractFn(R, 'enhancePreCopy');
ok(fn.length > 200, 'A1 ★ enhancePreCopy 已定义且非空壳');
ok(fn.indexOf("pre.dataset.preCopy === '1'") >= 0 && fn.indexOf("pre.dataset.preCopy = '1'") >= 0,
  'A2 ★ 幂等：dataset.preCopy 读/写双在（重渲整块重建后再增强）');
ok(fn.indexOf("pre.classList.contains('md-mermaid')") >= 0 && fn.indexOf("pre.closest('.md-mermaid-wrap')") >= 0,
  'A3 ★ mermaid 块排除（它有自己的图/码工具条，不重复挂）');
ok(fn.indexOf("card.className = 'pre-card'") >= 0
  && fn.indexOf('body.appendChild(pre)') >= 0
  && /原码 pre 挪进卡片 body/.test(fn) && /先把卡片插到 pre 原位/.test(fn),
  'A4 ★ 原码 pre 挪进卡片 body（display:none 文本源）+ 先插卡片后挪 pre（倒序 HierarchyRequestError）');
ok(fn.indexOf("bSel.addEventListener('click'") >= 0 && fn.indexOf("bCopy.addEventListener('click'") >= 0
  && fn.indexOf('e.stopPropagation()') >= 0,
  'A5 两钮 click 接线 + stopPropagation（不触发块内既有点击链）');

console.log('\n[B] 四处挂钩 + 预览态先于 buildPreviewMap');
ok(R.indexOf('enhancePreCopy(previewPaneEl)') >= 0, 'B1 ★ 挂钩①预览态');
ok(R.indexOf('if (res.ok) enhancePreCopy(contentEl)') >= 0, 'B2 ★ 挂钩②阅读态（if (res.ok) 形态）');
ok(R.indexOf('enhancePreCopy(contentEl); // v3.12.11：WYSIWYG 分支同款') >= 0, 'B3 挂钩③WYSIWYG 分支');
ok(R.indexOf('enhancePreCopy(contentEl); // v3.12.11：office 预览分支同款') >= 0, 'B4 挂钩④office 预览分支');
const iEnh = R.indexOf('enhancePreCopy(previewPaneEl)');
const iMap = R.indexOf('buildPreviewMap();');
ok(iEnh >= 0 && iMap > iEnh, 'B5 ★ 预览态增强在 buildPreviewMap 之前（包裹改变顶层块结构）');

console.log('\n[C] 文本源与全选');
ok(/function preTextOf\(pre\)/.test(R) && /pre\.querySelector\('code'\)/.test(extractFn(R, 'preTextOf')),
  'C1 ★ 取文本以 <code> 为源（围栏块正文载体）');
ok(/contains\('pre-copy-bar'\)\) continue;/.test(extractFn(R, 'preTextOf')),
  'C2 ★ 裸 pre 拼接剔除工具条（工具条文字绝不混入块内容）');
ok(/r\.selectNodeContents\(linesEl\)/.test(extractFn(R, 'preSelectAll'))
  && /sel\.addRange\(r\)/.test(extractFn(R, 'preSelectAll')),
  'C3 全选 = Range selectNodeContents(.pre-lines) + addRange（行号 user-select:none 不混入选区）');

console.log('\n[D] 复制通道');
const fnCopy = extractFn(R, 'preCopyAll');
ok(/await navigator\.clipboard\.writeText\(text\)/.test(fnCopy),
  'D1 ★ 复制走 navigator.clipboard.writeText（项目既有通道，双端可用）');
ok(/toast\('已复制整块（' \+ text\.length \+ ' 字）'\)/.test(R),
  'D2 复制成功 toast 带字数反馈');
ok(/复制失败，请用「全选」后 Ctrl\+C/.test(R), 'D3 复制失败有可见回退提示');

console.log('\n[E] CSS 契约（styles.css）');
ok(/\.pre-copy-wrap \{ position: relative; \}/.test(CS), 'E1 ★ wrap 相对定位（工具条定位载体）');
ok(/\.pre-copy-bar \{[\s\S]*?position: absolute;[\s\S]*?opacity: 0;/.test(CS),
  'E2 ★ bar absolute 右上 + 默认隐（悬停显）');
ok(/\.pre-copy-wrap:hover \.pre-copy-bar,/.test(CS) && /\.pre-copy-wrap:focus-within \.pre-copy-bar \{ opacity: 1; \}/.test(CS),
  'E3 悬停 / focus-within 显钮（键盘可达兜底）');
ok(/\.pre-copy-btn \{[\s\S]*?background: var\(--panel\);[\s\S]*?border: 1px solid var\(--line\);/.test(CS),
  'E4 按钮零字面色值（现役 token）');

console.log('\n[变异自证：牙]');
// 牙1：挂钩拆除（4 处全拆才红→ 用全文 replace 拆阅读态一处，B2 必红）
const mT1 = R.replace('if (res.ok) enhancePreCopy(contentEl);', 'void 0;');
ok(R.indexOf('if (res.ok) enhancePreCopy(contentEl)') >= 0
  && !/if \(res\.ok\) enhancePreCopy\(contentEl\)/.test(mT1), '牙1：阅读态挂钩拆除 → B2 必红');
// 牙2：幂等拆（读判据删掉 → A2 必红）
const mT2 = R.replace("if (!pre.dataset || pre.dataset.preCopy === '1') continue;", 'if (!pre.dataset) continue;');
ok(!mT2.includes("pre.dataset.preCopy === '1'"), '牙2：幂等读判据拆除 → A2 必红');
// 牙3：文本源换 pre.textContent（工具条文字混入 → C1 契约破坏必红）
const mT3 = R.replace("const code = pre.querySelector('code');\n  if (code) return String(code.textContent || '');", 'const code = null;');
ok(!/function preTextOf\(pre\) \{\n  const code = pre\.querySelector\('code'\);/.test(mT3), '牙3：文本源改裸 pre → C1 必红');
// 牙4：复制通道换成空操作（preCopyAll 函数体内锚——全文锚不唯一，别处有同款通道）→ D1 必红
const mT4fn = extractFn(R, 'preCopyAll').replace('await navigator.clipboard.writeText(text);', 'void 0;');
ok(/await navigator\.clipboard\.writeText\(text\)/.test(extractFn(R, 'preCopyAll'))
  && !/await navigator\.clipboard\.writeText\(text\)/.test(mT4fn), '牙4：复制通道拆除 → D1 必红');
// 牙5：CSS hover 显钮拆除 → E3 必红
const mT5 = CS.replace('.pre-copy-wrap:focus-within .pre-copy-bar { opacity: 1; }', '.pre-copy-wrap:focus-within .pre-copy-bar { }');
ok(!/\{ opacity: 1; \}/.test(mT5.split('.pre-copy-wrap:hover .pre-copy-bar,')[1] || ''), '牙5：CSS 显钮拆除 → E3 必红');

console.log('\n========================================');
console.log('pass=' + passCount + ' fail=' + failCount);
if (failCount) { console.log('FAILED:\n - ' + failures.join('\n - ')); process.exit(1); }
console.log('ALL GREEN');
