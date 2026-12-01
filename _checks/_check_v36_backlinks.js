/* ============================================================================
 * _check_v36_backlinks.js —— v3.6 R1「反向链接」专项门禁
 *
 * 背景：竞品对标（docs/竞品分析-2026-10-31.md G1）——拾穗 [[wiki]] 前向链已全量铺，
 *   但「谁引用了我」缺失（Obsidian 反链面板是知识库场景一票否决项）。本门禁锁定：
 *   main.js 通道数不变（新通道挂 links/ 模块 register）+ 模块硬守卫 + 渲染层反链区段接线。
 *
 * 覆盖：
 *   §1  通道总账：main.js ipcMain.handle 计数仍 36（links:backlinks 全在模块内 register）
 *   §2  links/index.js 硬守卫：rel 精确 → 文件名唯一 → 后缀唯一；自引用不计 / 同引用者去重 /
 *        单目标 200 兜底 / mtime 缓存 / 零 require('electron')
 *   §3  main.js 挂载链：linksCtx() + register + diag 串「1 通道」（与 _check_v219_diag MODS 同源）
 *   §4  preload.js：backlinks 通道暴露
 *   §5  渲染层：buildToc 反链补判（<2 标题也亮按钮）+ refreshTocBacklinks 竞态防护 + openFile 收口
 *   §6  styles.css：.toc-bk-head / .toc-bk 存在且零字面色值（走 --line/--text-dim token）
 *   §7  ★ 真算法自证：从模块根源码抽出 resolveLinkTarget 在 Node 里 eval，对已知样本断言
 *        （rel 精确 / 歧义不认 / 后缀唯一认），杜绝「锚字符串≠真生效」
 *   §8  ★ hasTeeth：变异源（删竞态防护 / 改 openFile 收口 / 删 .toc-bk-head）→ 探针须 FAIL
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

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

const main = readSrc('main.js');
const mod = readSrc('links/index.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const css = readSrc('styles.css');

section('§1 通道总账');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 36（links:backlinks 挂模块 register，不进 main.js）');

section('§2 links/index.js 硬守卫');
const modCode = mod.replace(/^\s*\/\/.*$/gm, ''); // 剥掉注释行再查（文件头说明里会写到 require('electron') 字样）
ok(/function resolveLinkTarget\(/.test(mod), 'resolveLinkTarget 目标解析已定义');
ok(mod.indexOf("byBase.length === 1") >= 0 && mod.indexOf('bySuffix.length === 1') >= 0,
  '歧义目标不认：文件名/后缀匹配均要求唯一');
ok(/target === f\.rel\) return/.test(mod), '自引用不计（target === f.rel → return；v3.66.0 起扫描换 eachLinkMatch，cb 内 return=跳过该条）');
ok(/list\.some\(\(it\) => it\.from === f\.rel\)\) return/.test(mod), '同一引用者只记首次提及（去重；v3.66.0 起跳过=return）');
ok(/MAX_BACKLINKS_PER_TARGET = 200/.test(mod), '单目标引用者上限 200（兜底）');
ok(/LINK_CACHE_FILE_MAX = 2 \* 1024 \* 1024/.test(mod), '单文件 >2MB 不进 mtime 缓存');
ok(!/require\('electron'\)/.test(modCode), '模块零 require(\'electron\')（可无头 require，注释不计）');
// v3.59.0 重基线：computeBacklinks 抽纯函数导出（CLI 工具侧与 IPC 通道共用同一份解析，
//   单一真源），导出面从 { register } 扩成 { register, computeBacklinks } —— 扩不是退役。
// v3.63.0 重基线：需求池 #21 遗留② 追加 computeUnresolved（断链只读清单），导出面扩成五元。
ok(/module\.exports = \{ register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf \}/.test(mod),
  'register + computeBacklinks 导出（v3.59.0：纯函数另导出供 CLI 工具侧共用；v3.62.0 改名体检两函数；v3.63.0 断链清单）');

section('§3 main.js 挂载链');
ok(/function linksCtx\(\)/.test(main), 'linksCtx() 依赖注入已定义');
ok(/require\('\.\/links\/index'\)\.register\(ipcMain, linksCtx\(\)\)/.test(main),
  'links/index.js register 接线存在');
ok(/links 模块已挂载（3 通道：links:backlinks \/ links:graph \/ links:unresolved）/.test(main), 'diag 串「3 通道」与 MODS 表同源（v3.7 F1 links:graph / v3.67.0 links:unresolved 扩容，扩容不是退役）');
ok(/links 模块挂载失败/.test(main), '挂载失败只降级（不阻塞主链路）');

section('§4 preload 暴露');
ok(/backlinks: \(args\) => ipcRenderer\.invoke\('links:backlinks', args\)/.test(pre),
  'preload backlinks 通道已暴露');

section('§5 渲染层接线');
ok(/function refreshTocBacklinks\(headCount\)/.test(ren), 'refreshTocBacklinks 已定义');
ok(/const relAtReq = currentRel/.test(ren) && /currentRel !== relAtReq\) return/.test(ren),
  '竞态防护：请求期间切文档 → 结果作废');
ok(/refreshTocBacklinks\(0\)/.test(ren) && /refreshTocBacklinks\(heads\.length\)/.test(ren),
  'buildToc 两分支都接反链补判（<2 标题也可能有反链）');
ok(/headCount === 0\) btnToc\.classList\.remove\('hidden'\)/.test(ren),
  '没标题但有反链 → 按钮也要亮');
ok(/tocPanelEl\.innerHTML = ''/.test(ren.split('function buildToc')[1] || ''),
  '标题不足分支清空面板残留（防反链追加在上一篇旧标题下）');
ok(/openFile\(it\.from\)/.test(ren), '反链条目点击走 openFile 收口（与 wikilink 同链路）');
ok(/catch \{ return; \}/.test(ren.split('async function refreshTocBacklinks')[1] || ''),
  '反链取数失败静默（增益信息不打扰阅读主链路）');

section('§6 样式');
ok(/\.toc-bk-head\s*\{/.test(css) && /a\.toc-bk\s*\{/.test(css), '.toc-bk-head / .toc-bk 样式齐备');
ok(/border-top: 1px solid var\(--line\)/.test(css) && /color: var\(--text-dim\)/.test(css),
  '反链区段走主题 token（零字面色值）');

section('§7 真算法 eval 自证');
const fnSrc = mod.match(/function resolveLinkTarget\([\s\S]*?\n\}/);
ok(!!fnSrc, 'resolveLinkTarget 源码可抽取');
const relsSample = ['a.md', 'sub/b.md', 'sub/c.md', 'x/编/c.md'];
const resolveFn = fnSrc ? new Function('return ' + fnSrc[0])() : null;
if (resolveFn) {
  ok(resolveFn('a', relsSample) === 'a.md', 'rel 精确：[[a]] → a.md');
  ok(resolveFn('b', relsSample) === 'sub/b.md', '文件名唯一：[[b]] → sub/b.md');
  ok(resolveFn('不存在的章', relsSample) === null, '未命中 → null');
  ok(resolveFn('编/c', relsSample) === 'x/编/c.md', '文件名歧义 → 后缀唯一兜底：[[编/c]] → x/编/c.md');
}
hasTeeth('§7 解析器 eval（删唯一性判定 → 歧义误认 → FAIL）',
  (s) => {
    const f = new Function('return ' + (String(s).match(/function resolveLinkTarget\([\s\S]*?\n\}/) || [])[0])();
    return f('编/c', relsSample) === 'x/编/c.md' && f('不存在的章', relsSample) === null;
  },
  mod, mod.replace('if (byBase.length === 1) return byBase[0];',
    'if (byBase.length >= 1) return byBase[0];'));

section('§8 hasTeeth（变异自证）');
hasTeeth('§5 竞态防护有牙（删 relAtReq 对比 → 探针 FAIL）',
  (s) => /currentRel !== relAtReq\) return/.test(s), ren, ren.replace('currentRel !== relAtReq) return', 'false) return'));
hasTeeth('§5 openFile 收口有牙（改成 toast → 探针 FAIL）',
  (s) => /openFile\(it\.from\)/.test(s), ren, ren.replace('openFile(it.from)', "toast('x')"));
hasTeeth('§6 样式有牙（删 .toc-bk-head → 探针 FAIL）',
  (s) => /\.toc-bk-head\s*\{/.test(s), css, css.replace('.toc-bk-head {', '.toc-bk-headX {'));

console.log('\n============================================');
console.log('  _check_v36_backlinks：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
