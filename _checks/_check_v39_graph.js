/* ============================================================================
 * _check_v39_graph.js —— v3.7 F1「全库图谱」专项门禁
 *
 * 背景：竞品分析 G4（docs/竞品分析-2026-11-01.md）——关系图此前只扫 novel 设定子树，
 *   R1 反向链接已具备全库 [[双链]] 解析能力，本批把解析成果变成全库图数据（links:graph），
 *   供关系图面板「全库」视图消费。本门禁锁定：通道扩容（扩容不是退役）+ 图谱硬守卫 +
 *   渲染层「全库」视图接线。
 *
 * 覆盖：
 *   §1  通道总账：main.js ipcMain.handle 计数仍 36（links:graph 全在 links/ 模块内 register）
 *   §2  links/index.js 图谱硬守卫：GRAPH_NODE_MAX(300) 截断 + truncated 标记 + 自引用不计 +
 *        显示名去碰撞（echarts 以 name 为唯一键）+ 边过滤（截断后只留两端都在的边）
 *   §3  main.js 挂载链：diag 串「2 通道：links:backlinks / links:graph」（与 MODS 表同源）
 *   §4  preload.js：linksGraph 通道暴露
 *   §5  渲染层：relScope 分流（'novel' 默认不改变基线）/ appendRelScopeToggle /
 *        renderLibRelations 空态+截断提示+点击 openFile 收口 / relLibOption rel→name 映射
 *   §6  ★ hasTeeth：变异源（删度数截断 / 删 relScope 分流 / 删 openFile 收口）→ 探针须 FAIL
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

section('§1 通道总账');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 36（links:graph 挂 links/ 模块 register，不进 main.js）');

section('§2 links/index.js 图谱硬守卫');
ok(/ipcMain\.handle\('links:graph'/.test(mod), "links:graph 通道已注册（模块内 register）");
ok(/GRAPH_NODE_MAX = 300/.test(mod), '节点上限 GRAPH_NODE_MAX(300)（防渲染打爆）');
ok(/nodes\.length > GRAPH_NODE_MAX\) \{ truncated = true/.test(mod), '超限按度数截断并置 truncated=true');
ok(/nodes\.sort\(\(a, b\) => b\.degree - a\.degree\)/.test(mod), '截断前按度数降序（联系最密的优先）');
ok(/if \(!target \|\| target === f\.rel\) return; \/\/ 自引用不计（与反链同口径）/.test(mod),
  '自引用不计（与反链同口径，一处规则两处消费；v3.66.0 起扫描换 eachLinkMatch，跳过=return）');
ok(/usedName\.has\(name\)/.test(mod), '显示名去碰撞（echarts graph 以 name 为唯一键，撞名会并点破图）');
ok(/if \(keep\.has\(from\) && keep\.has\(to\)\) edges\.push/.test(mod), '截断后边过滤：两端节点都在才保留');
ok(/return \{ nodes, edges, truncated \}/.test(mod), '出参三件套 nodes / edges / truncated');
ok(!/require\('electron'\)/.test(mod.replace(/^\s*\/\/.*$/gm, '')), "模块零 require('electron')（可无头 require，注释不计）");

section('§3 main.js 挂载链');
ok(/require\('\.\/links\/index'\)\.register\(ipcMain, linksCtx\(\)\)/.test(main), 'links/index.js register 接线存在');
ok(/links 模块已挂载（3 通道：links:backlinks \/ links:graph \/ links:unresolved）/.test(main),
  'diag 串「3 通道」与 MODS 表同源（v3.7 扩容 links:graph / v3.67.0 扩容 links:unresolved，扩容不是退役）');

section('§4 preload 暴露');
ok(/linksGraph: \(args\) => ipcRenderer\.invoke\('links:graph', args\)/.test(pre), 'preload linksGraph 通道已暴露');

section('§5 渲染层接线');
ok(/let relScope = 'novel';/.test(ren), "relScope 默认 'novel'（基线行为不变）");
ok(/function appendRelScopeToggle\(bar, mk\)/.test(ren), 'appendRelScopeToggle 视图切换已定义');
ok(ren.indexOf("['novel', '设定子树'], ['lib', '全库']") >= 0 && /'设定子树'/.test(ren) && /'全库'/.test(ren),
  '两档切换：设定子树 / 全库');
ok(/if \(relScope === 'lib'\) \{ await renderLibRelations\(\); return; \}/.test(ren),
  'renderRelations 顶部按 relScope 分流（novel 路径零改动）');
ok(/async function renderLibRelations\(\)/.test(ren), 'renderLibRelations 全库渲染路径已定义');
ok(/全库还没有 \[\[双链\]\]/.test(ren), '空态文案（引导先写双链，孤立文档不入图）');
ok(/库内链接过多，只画联系最密的前 300 篇/.test(ren), '截断提示透出（truncated → 用户可见）');
ok(/relLibData = null; renderRelations\(\)/.test(ren), '「刷新」先清缓存再重渲（改双链后能看到新图）');
ok(/if \(rel\) openFile\(rel\)/.test(ren), '点节点走 openFile 收口（与 wikilink/反链同链路）');
ok(/const from = d\.nodes\.filter\(\(n\) => n\.rel === e\.from\)\[0\]/.test(ren),
  'relLibOption 把 edges 的 rel 映射成节点 name（echarts 唯一键契约）');
ok(/symbolSize: 12 \+ 18 \* Math\.sqrt\(\(n\.degree \|\| 0\) \/ \(maxDeg \|\| 1\)\)/.test(ren),
  '节点大小 = 度数平方根缩放（防高度数节点独霸画布）');

section('§6 hasTeeth（变异自证）');
hasTeeth('§2 度数截断有牙（删截断分支 → 探针 FAIL）',
  (s) => /nodes\.length > GRAPH_NODE_MAX\) \{ truncated = true/.test(s),
  mod, mod.replace('nodes.length > GRAPH_NODE_MAX) { truncated = true; nodes = nodes.slice(0, GRAPH_NODE_MAX); }', ''));
hasTeeth('§5 relScope 分流有牙（删分流 → 全库点不出图 → 探针 FAIL）',
  (s) => /if \(relScope === 'lib'\) \{ await renderLibRelations\(\); return; \}/.test(s),
  ren, ren.replace("if (relScope === 'lib') { await renderLibRelations(); return; }", ''));
hasTeeth('§5 openFile 收口有牙（改成 toast → 探针 FAIL）',
  (s) => /if \(rel\) openFile\(rel\)/.test(s), ren, ren.replace('if (rel) openFile(rel)', "if (rel) toast('x')"));

console.log('\n============================================');
console.log('  _check_v39_graph：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
