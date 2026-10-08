/* ============================================================================
 * _check_v213_mmd.js —— v2.13 mermaid「图/码切换」专项静态门禁
 *
 * 覆盖（团队派单：mermaid 图/码切换）：
 *   A 主进程 renderMarkdown：mermaid 分支存在，且**早于** hlBlockCount 上限闸与 hljs 高亮
 *     （含 highlightAuto 自动语言判定）——否则 >80 字符的 mermaid 会被猜成别的语言、lang 丢失
 *   B index.html：脚本/样式全相对路径、**零 CDN**；CSP **未改**（无 unsafe-eval）
 *   C package.json build.files 收 lib/mermaid/**
 *   D 渲染层 enhanceMermaid：懒加载 / 幂等(data-mmd) / startOnLoad:false / 失败回退 / 两处挂钩
 *   E 样式：.md-mermaid-* 全套类 + svg max-width:100% + aria-pressed 态 + **新段零硬编码色**
 *
 * 纪律（沿用 _check_v213_toolui.js）：
 *   · 纯 Node 可跑，不启 GUI
 *   · 关键否定断言配「有牙」自证（原样 PASS / 变异 FAIL）
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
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

const MAIN = readSrc('main.js');
const R = readSrc('renderer.js');
const SS = readSrc('styles.css');
const IDX = readSrc('index.html');
const PKG = readSrc('package.json');

// ============================================================
section('A. 主进程 renderMarkdown：mermaid 分支 + 顺序');
// ============================================================
const A_MMD_RET = "if (lang === 'mermaid') return '<pre class=\"md-mermaid\"><code class=\"language-mermaid\">'";
const iMmd = MAIN.indexOf(A_MMD_RET);
const iCap = MAIN.indexOf('hlBlockCount++');
const iGetLang = MAIN.indexOf('hljs.getLanguage(lang)');
// ★ 用带括号的 `highlightAuto(` 精确定位**代码**，避免注释里的字样抢先（缩进注释中提及了 highlightAuto）
const iAuto = MAIN.indexOf('highlightAuto(');
ok(iMmd >= 0, 'A1 mermaid 分支存在（输出 <pre class="md-mermaid"><code class="language-mermaid">）');
ok(iCap >= 0 && iGetLang >= 0 && iAuto >= 0, 'A2 定位到对照锚点（hlBlockCount++ / hljs.getLanguage / highlightAuto()）');
ok(iMmd >= 0 && iMmd < iCap, 'A3 ★ mermaid 分支 **早于** hlBlockCount 上限闸（>80 块回落不影响 mermaid）');
ok(iMmd >= 0 && iMmd < iGetLang, 'A4 ★ mermaid 分支 **早于** hljs.getLanguage 高亮分支');
ok(iMmd >= 0 && iMmd < iAuto, 'A5 ★ mermaid 分支 **早于** highlightAuto 自动语言判定（防 lang 丢失）');
ok(MAIN.indexOf('language-mermaid') >= 0, 'A6 输出 code 类携带 language-mermaid（供样式/探针识别）');

hasTeeth('A 顺序契约', (src) => {
  const m = src.indexOf(A_MMD_RET);
  const a = src.indexOf('highlightAuto(');
  return m >= 0 && a >= 0 && m < a;
}, MAIN,
  // 变异：把 mermaid 分支整段移除（模拟「不加分支」）→ 顺序断言必 FAIL
  MAIN.replace(A_MMD_RET, "if (false) return '"));

// ============================================================
section('B. index.html：零 CDN + CSP 未改');
// ============================================================
const cspLine = 'default-src \'self\'; style-src \'self\' \'unsafe-inline\'; img-src \'self\' data:';
ok(IDX.indexOf(cspLine) >= 0, 'B1 CSP 与基线逐字一致（未改）');
ok(IDX.indexOf('unsafe-eval') < 0, 'B2 CSP 无 unsafe-eval（红线：不许自行放宽）');
ok(IDX.indexOf('wasm-unsafe-eval') < 0, 'B3 CSP 无 wasm-unsafe-eval');
const srcAttrs = IDX.match(/(?:src|href)\s*=\s*"([^"]*)"/g) || [];
const urls = srcAttrs.map((s) => (s.match(/"([^"]*)"/) || [])[1] || '');
const cdn = urls.filter((u) => /:\/\//.test(u) || /^\/\//.test(u));
ok(cdn.length === 0, 'B4 ★ 全部 src/href 为相对路径、零 CDN', cdn.join(',') || '(none)');
ok(urls.filter((u) => /mermaid/i.test(u)).length === 0, 'B5 mermaid 不进 index.html 头部（走懒加载）');
ok(urls.indexOf('renderer.js') >= 0, 'B6 renderer.js 仍正常引入（相对路径）');

hasTeeth('B 零 CDN', (src) => {
  const list = (src.match(/(?:src|href)\s*=\s*"([^"]*)"/g) || []).map((s) => (s.match(/"([^"]*)"/) || [])[1] || '');
  return list.filter((u) => /:\/\//.test(u) || /^\/\//.test(u)).length === 0;
}, IDX, IDX.replace('href="styles.css"', 'href="https://cdn.example.com/x.css"'));

// ============================================================
section('C. package.json build.files');
// ============================================================
let pkg = null;
try { pkg = JSON.parse(PKG); } catch (_) {}
const files = (pkg && pkg.build && pkg.build.files) || [];
ok(files.indexOf('lib/mermaid/**') >= 0, 'C1 build.files 含 lib/mermaid/**');
ok(files.indexOf('lib/codemirror/**') >= 0, 'C2 lib/codemirror/** 仍在（未误删）');

// ============================================================
section('D. renderer.enhanceMermaid：懒加载 / 幂等 / 回退 / 两挂钩');
// ============================================================
ok(/const MERMAID_LIB_SRC = 'lib\/mermaid\/mermaid\.min\.js'/.test(R), 'D1 懒加载路径为本地 lib/mermaid/mermaid.min.js');
ok(R.indexOf("document.createElement('script')") >= 0 && R.indexOf('document.head.appendChild(s)') >= 0,
  'D2 动态注入 <script> 到 head（非 index.html 头部）');
ok(/startOnLoad:\s*false/.test(R), 'D3 ★ mermaid.initialize 带 startOnLoad:false（渲染时机自控）');
ok(/securityLevel:\s*'strict'/.test(R), 'D4 initialize securityLevel:strict');
ok(/if \(mermaidLoadPromise\) return mermaidLoadPromise;/.test(R), 'D5 懒加载单例（并发共享同一次注入）');
ok(R.indexOf("pre.dataset.mmd === '1'") >= 0, 'D6 ★ 幂等：data-mmd 已处理则跳过（防重复增强）');
ok(/err\.hidden = false/.test(R) && /mermaidSetView\(wrap, 'code'\)/.test(R), 'D7 ★ 失败回退：停在「码」视图 + 显示错误行');
ok(/\.catch\(\(e\)/.test(R), 'D8 渲染链有 catch（无未捕获异常）');
ok(R.indexOf('enhanceMermaid(previewPaneEl)') >= 0, 'D9 挂钩①预览态：renderPreview 内 enhanceMermaid(previewPaneEl)');
ok(R.indexOf('enhanceMermaid(contentEl)') >= 0, 'D10 挂钩②阅读态：#content 注入后 enhanceMermaid(contentEl)');
ok(/aria-pressed/.test(R), 'D11 按钮带 aria-pressed 标当前视图');
ok(/data-mm?d/.test(R) && /dataset\.mmd/.test(R), 'D12 幂等标记落 dataset.mmd');
ok(/theme:\s*'neutral'/.test(R), 'D13 mermaid 主题 neutral');
ok(/suppressErrorRendering:\s*true/.test(R), 'D14 suppressErrorRendering:true（防 mermaid 往 body 塞错误图）');

hasTeeth('D 两处挂钩', (src) => src.indexOf('enhanceMermaid(previewPaneEl)') >= 0 && src.indexOf('enhanceMermaid(contentEl)') >= 0,
  R, R.replace('enhanceMermaid(contentEl)', 'void 0'));
hasTeeth('D 失败回退', (src) => /err\.hidden = false/.test(src), R, R.replace('err.hidden = false', 'err.hidden = true'));

// ============================================================
section('E. 样式：类全套 + svg 约束 + aria-pressed 态 + 零硬编码色');
// ============================================================
const segStart = SS.indexOf('v2.13 · mermaid 图/码切换');
const SEG = segStart >= 0 ? SS.slice(segStart) : '';
ok(segStart >= 0, 'E0 定位到 mermaid 样式段');
['.md-mermaid-wrap', '.md-mermaid-bar', '.md-mermaid-btn', '.md-mermaid-graph', '.md-mermaid-err', 'pre.md-mermaid']
  .forEach((cls, i) => ok(SEG.indexOf(cls) >= 0, 'E' + (i + 1) + ' 含选择器 ' + cls));
ok(/\.md-mermaid-btn\[aria-pressed='true'\]/.test(SEG), 'E7 aria-pressed=true 态有独立样式');
ok(/\.md-mermaid-graph svg\s*\{[^}]*max-width:\s*100%/.test(SEG), 'E8 svg max-width:100%（不超高宽）');
ok(/overflow:\s*auto/.test(SEG), 'E9 graph 容器 overflow:auto');
ok(/\.md-mermaid-wrap\.is-code\s+\.md-mermaid-graph\s*\{\s*display:\s*none/.test(SEG), 'E10 .is-code 隐藏图视图');
ok(/\.md-mermaid-wrap:not\(\.is-code\)\s+pre\.md-mermaid\s*\{\s*display:\s*none/.test(SEG), 'E11 默认隐藏码视图');
ok(SEG.indexOf('#content .md-mermaid-wrap pre.md-mermaid') >= 0, 'E12 码视图含 #content 前缀（盖过 #content pre 特异性）');

const hard = SEG.match(/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/g) || [];
ok(hard.length === 0, 'E13 ★ 新 CSS 段零硬编码色值（全走主题令牌）', hard.join(',') || '(none)');
hasTeeth('E 零硬编码色', (seg) => !/#[0-9a-fA-F]{3,8}\b|rgba?\(|hsla?\(/.test(seg),
  SEG, SEG + '\n.md-x { color: #ff0000; }');

// ============================================================
console.log('\n============================================');
console.log('  v2.13 mermaid 图/码切换门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
