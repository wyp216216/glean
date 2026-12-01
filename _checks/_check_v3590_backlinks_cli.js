/* ============================================================================
 * _check_v3590_backlinks_cli.js —— v3.59.0 专项门禁：CLI 出口对齐（需求池 #3 CLI 部分 + #4）
 *
 * 背景：竞品 Obsidian CLI 有 backlinks / search:context（rel:line: 文本可直接管道）。
 *   拾穗反链**能力**自 v3.6 R1 已在 links/index.js（GUI 大纲浮层 links:backlinks 通道，
 *   mtime 缓存），但 CLI 没有出口；CLI search 纯文本输出无行号。本轮：
 *   ① links/index.js 核心计算抽纯函数 computeBacklinks 导出（IPC 通道与 CLI 工具侧共用
 *      同一份解析/缓存，单一真源）；
 *   ② tools/glean-tools.js 加 backlinksOf（复用真源，不重写第二套 [[wiki]] 反解）；
 *   ③ mcp-server.js CLI 加 backlinks 子命令；search 加 --lines（rel:line: 文本），
 *      --json 命中项补 line/lineText；默认输出不变。
 *
 * 诚实边界（钉住，防后人误以为 MCP 面也扩了）：Electron toolDefs **仍 11 只**，未加
 *   links_backlinks —— MCP 工具面要跨源同步 Rust MCP_TOOLS_JSON（_check_v3310 A8 逐字段
 *   全等）+ Rust runnable 实现（mcp_server.rs「不可执行不谎报可调用」原则），留下轮独立单元。
 *
 * 覆盖：
 *   §1  单一真源：computeBacklinks 导出 / _check_v36 重基线注释 / main.js handle 计数与 diag 串不动
 *   §2  ★ 真跑 computeBacklinks（临时库 fixture）：命中/行号/去重/自引用不计/歧义目标不认
 *   §3  ★ 真跑工具侧：resolveDoc → backlinksOf 链路 / toolDefs 仍 11（MCP 面未扩）
 *   §4  ★ 真跑 searchDocs：line/lineText 字段 / 文件名命中不带行号
 *   §5  mcp-server 接线：backlinks 子命令 / --lines 分支 / help 两行 / search 用法更新
 *   §6  ★ hasTeeth：删自引用排除 / 删 line 字段回填 / 删 --lines 分支 → 探针须 FAIL
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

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

const mod = readSrc('links/index.js');
const tools = readSrc('tools/glean-tools.js');
const mcp = readSrc('mcp-server.js');
const main = readSrc('main.js');

// ---------- fixture 库（每次真跑新建，收尾清理） ----------
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3590-'));
  fs.writeFileSync(path.join(tmp, 'a.md'),
    '# A\n\n看 [[b]] 和 [[c]]。\n第二行又提 [[b]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'b.md'),
    '# B\n\n被引用的目标。这里有关键词摘抄。\n链到 [[a]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'c.md'), '# C\n\n也引 [[b]]。\n', 'utf8');
  fs.mkdirSync(path.join(tmp, 'sub'));
  fs.writeFileSync(path.join(tmp, 'sub', 'd.md'), '[[b]] from sub\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'sub', 'e.md'), '歧义同名之一\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'e.md'), '歧义同名之二\n', 'utf8');
  return tmp;
}

section('§1 单一真源（纯函数导出 + 既有通道不动）');
ok(/function computeBacklinks\(libPath, rel, libId\)/.test(mod), 'computeBacklinks 纯函数已定义（libPath/rel/libId 注入式）');
ok(/module\.exports = \{ register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf \}/.test(mod),
  'computeBacklinks 已导出（与 register 同面；v3.62.0 追加改名体检两函数 / v3.63.0 追加 computeUnresolved）');
ok(/ipcMain\.handle\('links:backlinks'[\s\S]*?computeBacklinks\(lib\.path, String\(\(args && args\.rel\) \|\| ''\), lib\.id\)/.test(mod),
  'links:backlinks 通道改为转发 computeBacklinks（GUI 与 CLI 同一份解析，不是两套实现）');
ok(/const linksStore = require\('\.\.\/links\/index'\);/.test(tools), 'glean-tools 复用 links 真源（不重写第二套反解）');
ok(/function backlinksOf\(rel\)/.test(tools) && /linksStore\.computeBacklinks\(lib\.path, String\(rel \|\| ''\), lib\.id\)/.test(tools),
  'backlinksOf 走 linksStore.computeBacklinks（lib.id 进缓存键）');
ok(/relatedExcerpts, backlinksOf, unresolvedOf \};/.test(tools) || /backlinksOf[,}]/.test(tools), 'backlinksOf 已外露（CLI 消费；v3.63.0 同面追加 unresolvedOf）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38, 'main.js ipcMain.handle 恒 38（本轮零新通道，纯出口）');
ok(/links 模块已挂载（3 通道：links:backlinks \/ links:graph \/ links:unresolved）/.test(main), 'diag 串「3 通道」（v3.6/v3.7 口径延续；v3.67.0 模块内加 links:unresolved，main.js 计数仍 38）');

section('§2 真跑 computeBacklinks（临时库）');
let libPath = '';
try { libPath = makeLib(); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const rB = links.computeBacklinks(libPath, 'b.md', 'v3590');
  ok(rB.items.length === 3, '反链命中 3 篇（a.md / c.md / sub/d.md）',
    rB.items.map((i) => i.from).join(','));
  const fromA = rB.items.find((i) => i.from === 'a.md');
  ok(!!fromA && fromA.line === 3, 'a.md 首次提及行号 = 3（同一引用者只记首次，第二行第 4 行不重复计）');
  ok(!!fromA && fromA.snippet.indexOf('[[b]]') >= 0, 'snippet 含 [[b]] 原文（±30 字上下文窗口）');
  ok(rB.items.some((i) => i.from === 'sub/d.md' && i.line === 1), '子目录引用者命中且行号 = 1');
  ok(links.computeBacklinks(libPath, 'e.md', 'v3590').items.length === 0,
    '歧义目标不认（sub/e.md 与 e.md 同名 → [[e]] 谁都解析不到 → 反链为空）');
  ok(links.computeBacklinks(libPath, 'a.md', 'v3590').items.some((i) => i.from === 'b.md'),
    '反向引用者命中（b.md 链 [[a]]）');
  ok(!links.computeBacklinks('', 'b.md').items.length && !links.computeBacklinks(libPath, '').items.length,
    '空 libPath / 空 rel → 空表（不抛异常）');
  // T1 牙：c.md 命中「a.md 也链 [[c]]」——c 引 b、a 引 c，c 自身不引 c。自引用用 fixture 内无样本，
  // 交 §6 T1 变异自证（删自引用排除 → b.md 链 [[a]] 会把自己算成 a 的引用者）。
}

section('§3 真跑工具侧（resolveDoc → backlinksOf 链路 + MCP 面诚实边界）');
if (libPath) {
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js')).createGleanTools({
    activeLib: () => ({ path: libPath, id: 'v3590' }), settings: {}, diag: () => {},
  });
  const hit = gt.resolveDoc('b');
  ok(!!hit && hit.rel === 'b.md', 'resolveDoc 标题寻址：b → b.md');
  const items = gt.backlinksOf(hit.rel).items;
  ok(items.length === 3 && items.every((i) => !!i.from && i.line > 0 && typeof i.snippet === 'string'),
    'backlinksOf 与 IPC 通道同源（3 条，字段齐 from/line/snippet）');
  ok(gt.backlinksOf('不存在.md').items.length === 0, '不存在的 rel → 空表不抛');
  ok(gt.toolDefs().length === 15, '★ toolDefs 15（v3.59 反链只走 CLI；v3.63.0 +unresolved_links / v3.75.0 +orphan_docs / v3.81.0 +backlinks / v3.86.0 +append_section 是另四只工具，本 CLI 出口口径不变）');
  ok(!gt.toolDefs().some((t) => t.name === 'links_backlinks'), 'toolDefs 无 links_backlinks（诚实边界钉住）');
}

section('§4 真跑 searchDocs（行号 + 行文本）');
if (libPath) {
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js')).createGleanTools({
    activeLib: () => ({ path: libPath, id: 'v3590' }), settings: {}, diag: () => {},
  });
  const hits = gt.searchDocs('摘抄', true);
  const h = hits.find((x) => x.rel === 'b.md');
  ok(!!h && h.line === 3, '正文命中行号 = 3（b.md 第 3 行）');
  ok(!!h && h.lineText === '被引用的目标。这里有关键词摘抄。', 'lineText = 命中行原文（非空白压缩的 snippet）',
    JSON.stringify(h && h.lineText));
  ok(!!h && typeof h.snippet === 'string' && h.snippet.indexOf('摘抄') >= 0, 'snippet 照旧（默认口径不破坏）');
  const nameHit = gt.searchDocs('b.md', false).find((x) => x.rel === 'b.md');
  ok(!!nameHit && !nameHit.line, '文件名命中（无正文匹配）不带 line 字段（--lines 输出只出 rel）');
}

section('§5 mcp-server 接线');
ok(/case 'backlinks': \{/.test(mcp), 'CLI backlinks 子命令已接');
ok(/const hit = gt\.resolveDoc\(key\);[\s\S]*?gt\.backlinksOf\(hit\.rel\)/.test(mcp.split("case 'backlinks'")[1] || ''),
  'backlinks 先 resolveDoc 再传 hit.rel（不传原始 key）');
ok(/（孤岛文档）/.test(mcp), '零反链输出「孤岛文档」人话（不静默空串）');
ok(/argv\.includes\('--lines'\)/.test(mcp) && /h\.rel \+ ':' \+ h\.line \+ ': ' \+ h\.lineText/.test(mcp),
  'search --lines 分支：grep 式 rel:行号: 文本');
ok(/h\.line \? \(h\.rel \+ ':' \+ h\.line \+ ': ' \+ h\.lineText\) : h\.rel/.test(mcp),
  '文件名命中无行号 → --lines 只出 rel（不输出伪行号 0）');
ok(/glean search <关键词> \[--lines\]/.test(mcp), 'search 用法串含 --lines');
ok(/glean backlinks <路径\|标题>/.test(mcp), 'help 含 backlinks 用法行');
ok(/if \(asJson\) \{ j\(hits\); break; \}/.test(mcp), '--json 走 j() 助手序列化 hits（line/lineText 随结构体透出）');

section('§6 hasTeeth（变异自证）');
// T1 自引用排除有牙：fixture 里 b.md 链 [[a]]。删掉自引用排除后 computeBacklinks('a.md') 会把
// b.md 之外……不对——删掉排除后 a.md 自己链 [[c]]（不是 [[a]]），自引用样本得单独造：
// 直接用变异版模块 + 专用 fixture（x.md 链 [[x]]）真跑验证牙咬得住。
const selfRefPred = (src, tmpDir) => {
  // ★ 变异体写**唯一文件名**并清 require.cache：同路径复用会被 require 缓存命中，
  //   变异根本不进内存（pristine=true mutated=true 的假牙就是这么来的）。
  const modPath = path.join(tmpDir, 'links-mutated-' + (selfRefPred._n = (selfRefPred._n || 0) + 1) + '.js');
  fs.writeFileSync(modPath, src, 'utf8');
  try {
    delete require.cache[require.resolve(modPath)];
    const links = require(modPath);
    return links.computeBacklinks(tmpDir, 'x.md', 'tooth1').items.length === 0; // 正确实现：自链不算
  } catch (_) { return false; } finally { try { fs.unlinkSync(modPath); } catch (_) {} }
};
{
  const fx = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3590-t1-'));
  fs.writeFileSync(path.join(fx, 'x.md'), '[[x]] 自己链自己\n', 'utf8');
  hasTeeth('T1 自引用不计有牙（删 target === f.rel 排除 → 真跑变异版 x 链自己被计为反链 → FAIL）',
    (s) => selfRefPred(s, fx),
    mod, mod.replace('if (!target || target === f.rel) return; // 自引用不计', 'if (!target) return;'));
  fs.rmSync(fx, { recursive: true, force: true });
}
hasTeeth('T2 searchDocs 行号回填有牙（删 hitItem.line 回填 → line 字段消失 → 探针 FAIL）',
  (s) => /if \(lineNo\) \{ hitItem\.line = lineNo; hitItem\.lineText = lineText; \}/.test(s),
  tools, tools.replace('if (lineNo) { hitItem.line = lineNo; hitItem.lineText = lineText; }', ''));
hasTeeth('T3 --lines 分支有牙（删 argv.includes 检查 → 探针 FAIL）',
  (s) => /argv\.includes\('--lines'\)/.test(s),
  mcp, mcp.replace("argv.includes('--lines')", 'false'));

// ---------- 收尾 ----------
if (libPath) { try { fs.rmSync(libPath, { recursive: true, force: true }); } catch (_) {} }
{
  const junk = [];
  try { for (const f of fs.readdirSync(ROOT)) if (/^glean-v3590-/.test(f)) junk.push(f); } catch (_) {}
  ok(junk.length === 0, '仓库根无门禁残留（fixture 只写 os.tmpdir）', junk.join(',') || 'none');
}

console.log('\n============================================');
console.log('  _check_v3590_backlinks_cli：' + pass + ' 通过 / ' + fail + ' 失败（hasTeeth ' + teeth + ' 组）');
if (fails.length) { console.log('  失败清单：\n    - ' + fails.join('\n    - ')); process.exit(1); }
console.log('  ALL GREEN');
process.exit(0);
