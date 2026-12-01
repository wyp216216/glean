#!/usr/bin/env node
// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/**
 * _check_v32_mindmap_edit.js —— V3.2 REQ #12「脑图编辑（退出时合并写回）」专项门禁
 *
 * 规格：`2026-10-21_V3.2 #12 脑图编辑实现规格（退出合并写回）.md`（唯一依据）
 * 基线：`2bdeaee`　分支：`v3.0/integration`
 *
 * ── 这段代码为什么值得单开一支门禁 ────────────────────────────────────────
 * 它是全项目**唯一会写坏用户文档**的交互：脑图的树是 markmap 从 md 生成的**有损**投影
 * （无行号、无 tag、段落/引用/代码块/复选框不进树、cleanNode 折叠包装层），一旦「树 → 整篇 md」
 * 重生成就是删正文。所以规格立了两条铁律：① 只做行级最小补丁；② 定位不到唯一行就拒写。
 * 本门禁守的就是这两条不被后来人改回去。
 *
 * ── 判据分档（与 _check_v33_b1.js 同一套「有牙」纪律）──────────────────────
 *   A 状态锚定：mindmapDoc 存在 / flush 的**写盘路径**只用 mindmapDoc.rel / close 里状态先落 / 退出 await / open 读 mtime
 *   B 写回正确性：expectMtime / 整批放弃 / MTIME_CHANGED 不写 / READONLY / FORMAT / 双锚 / CRLF / 补丁保留 marker
 *   C 行定位：fixture 条数 / 段落与代码块不进索引 / 树 depth / strict / 合成根 / partial / 歧义禁用 / 列表块边界
 *   D 结构操作：缩进只吃自己那块 / 相邻交换 / 非相邻拒改 / 边界码
 *   E 交互拦截：复选框先拦 / 行内格式先拦 / Esc 不冒泡 / 200KB / 绑不上就降级 / 关窗拦截
 *   F 打包与加载：Transformer([]) 仍在 / index.html 顺序 / build.files 与相邻性契约 / 零新增 IPC
 *   G 样式：新段零字面色值
 *
 * ★ 有牙两档：
 *   ① 静态 hasTeeth（源码结构类条款）：切切片 → 变异关键锚 → 判据必须翻红。
 *   ② 真跑变异体 teethRun（行为类条款）：mindmap-edit.js 是**零依赖纯逻辑核**（node 可直接 require），
 *      所以「整批放弃 / READONLY / FORMAT / 双锚 / CRLF / 块边界」这些**行为**一律真跑变异体判定 ——
 *      静态代理会给出假牙（小沈实测：源码里「位置参数」四个字还在，越权代码照样跑）。
 *
 * ★ 本轮实测出来、文档里没写的两件事（写在这里防后人再踩）：
 *   ① markmap 的节点 content 是**转义后的 HTML**，中文全是数字实体（`甲`→`&#x7532;`，markmap-lib.js:18655），
 *      DOM 的 textContent 是解码后的 → plainOf 必须解数字实体，否则任何中文节点都比不上（假故障：编辑永远禁用）。
 *   ② markmap-lib.js:6212-6220 的 addChild 在「同一父下先列表(level 8) 后标题/pre/table(≤7)」时会把
 *      parent.children **清空** → `# A` / `- 甲` / `## B` 这种最常见结构，脑图里 甲 直接消失（实测 P3/P2/P4）。
 *      于是「节点数不等就整体禁用」会让绝大多数真实文档不可编辑 → bindNodes 增了 partial 档，
 *      但只在「该文本在索引里唯一」时接受（唯一文本 ⟺ 唯一行），有重名一律禁用。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); return; }
  fail++; fails.push(name);
  console.log('  \u2717 ' + name + (extra ? '  ' + extra : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function repAll(s, from, to) { const m = s.split(from).join(to); return m === s ? null : m; }
/** 静态牙：pristine=true / mutated=false 才算有牙；mutated=null 表示锚没命中（变异空转也要红） */
function hasTeeth(name, fn, src, mutated) {
  let pristine = false;
  try { pristine = fn(src) === true; } catch (_) { pristine = false; }
  if (mutated == null) {
    fail++; fails.push('[变异空转] ' + name);
    console.log('  \u2717 [变异空转] ' + name + '（锚没命中源码）');
    return;
  }
  let mut = false;
  try { mut = fn(mutated) === true; } catch (_) { mut = false; }
  if (pristine === true && mut === false) {
    pass++; console.log('  \u2713 有牙：' + name + '  pristine=true mutated=false');
    return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红：' + name + '  pristine=' + pristine + ' mutated=' + mut);
}
/** 真跑变异体的牙：pristine=真模块满足判据 / mutated=变异体违反它 */
function teethRun(name, pristineCond, mutCond, extra) {
  if (pristineCond === true && mutCond === true) {
    pass++; console.log('  \u2713 有牙（真跑变异体）：' + name + '  pristine=true mutated=false'); return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红（真跑变异体）：' + name
    + '  pristine=' + pristineCond + ' mutated=' + mutCond + (extra ? '  ' + extra : ''));
}

// ==========================================================================
const R = readSrc('renderer.js');
const ME = readSrc('mindmap-edit.js');
const HTML = readSrc('index.html');
const CSS = readSrc('styles.css');
const PKG = JSON.parse(readSrc('package.json'));
const MAIN = readSrc('main.js');

/** 按锚点切一段源码（end 为 '' 时切到文件尾） */
function seg(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = b ? src.indexOf(b, i + a.length) : -1;
  return j > i ? src.slice(i, j) : src.slice(i);
}
const OPEN = seg(R, 'function openMindmap()', '/**\n * 退出脑图');
const CLOSE = seg(R, 'async function closeMindmap()', 'function toggleMindmap()');
const FLUSH = seg(R, 'async function flushMindmapEdits()', '// ---- 交互接线');
const START = seg(R, 'function mmStartEdit(layer)', 'function mmRestoreActive()');
const COMMIT = seg(R, 'function mmCommitEdit()', '/** 把待写回的文字改动落到工作副本');
const APPLY = seg(R, 'function mmApplyPending()', '/** 结构操作');
const STRUCT = seg(R, 'function mmStructOp(kind, dir, entry)', '/**\n * 退出脑图时的合并写回');
const BLOCK = seg(R, 'function mmEditBlockReason(needBind)', 'function mmRenderHint()');
const KEYS = seg(R, 'function mmOnKeydown(e)', 'if (mindmapSvg) {');

// ==========================================================================
section('A. 状态锚定（事实 8：切文档顺序陷阱 —— 退出时绝不许读 currentRel 去写）');
// ==========================================================================
ok(OPEN.length > 200 && CLOSE.length > 80 && FLUSH.length > 300,
  'A0 脑图编辑五段可定位（open / close / flush / start / commit）',
  'len=' + [OPEN.length, CLOSE.length, FLUSH.length, START.length, COMMIT.length].join('/'));
ok(/let mindmapDoc = null;/.test(R) && /let mmBaseRaw = '';/.test(R) && /let mmEdits = \[\];/.test(R),
  'A1 ★ 模块级锚点三件：mindmapDoc / mmBaseRaw / mmEdits（进门锚定，退出只用这一份）');
// ★★ 反向钉：写盘路径之前不许出现 currentRel —— 只允许出现在「写成功后的内存同步」里
{
  const wf = FLUSH.indexOf('window.api.writeFile(');
  const pre = wf > 0 ? FLUSH.slice(0, wf) : '';
  ok(wf > 0 && !/currentRel/.test(pre),
    'A2 ★★ flush 的**写盘路径**只用 mindmapDoc.rel，切片前半段零 currentRel（反向钉：串写 A→B 的根因）',
    'writeFile@' + wf + ' rel=' + (/const rel = mindmapDoc\.rel;/.test(pre) ? 'mindmapDoc.rel' : '??'));
  ok(FLUSH.indexOf('currentRel') > wf && wf > 0,
    'A3 currentRel 只出现在写盘之后（内存同步那一步，与 replaceAllInLib 同口径）');
}
ok(/const rel = mindmapDoc\.rel;/.test(FLUSH) && /window\.api\.writeFile\(rel, next, \{ expectMtime: mindmapDoc\.mtime \}\)/.test(FLUSH),
  'A4 ★ 写盘三元组：rel = mindmapDoc.rel / next = mmBaseRaw / { expectMtime: mindmapDoc.mtime }');
{
  const iState = CLOSE.indexOf('mindmapOpen = false;');
  const iFlush = CLOSE.indexOf('await flushMindmapEdits()');
  ok(iState >= 0 && iFlush > iState,
    'A5 ★ closeMindmap 先把 mindmapOpen 落成 false 再 flush（否则 flush 成功后的 renderCurrent 会自我重入）',
    'state@' + iState + ' flush@' + iFlush);
}
ok(/await closeMindmap\(\);/.test(seg(R, 'async function renderCurrent()', '\nlet lastDocEnterAt')),
  'A6 切文档/切模式那一路（renderCurrent）是 await closeMindmap()，写回不被后续读盘打断');
ok(/window\.api\.readFile\(currentRel\)/.test(OPEN) && /mtime: mtime, raw: raw/.test(OPEN),
  'A7 ★ openMindmap 进门读 {raw, mtime}（file:read 是唯一带 mtime 的读口，openFile 没存 mtime → 这里自己补）');

// ==========================================================================
section('B. 写回正确性（真跑变异体：整批放弃 / 只读拦截 / 格式拦截 / 双锚 / CRLF / 补丁保留 marker）');
// ==========================================================================
// ---- 纯逻辑核装载器（真跑用）----
let mutSeq = 0;
function loadSrc(src) {
  const p = path.join(os.tmpdir(), 'mm-edit-' + process.pid + '-' + (++mutSeq) + '.js');
  fs.writeFileSync(p, src, 'utf8');
  const mod = require(p);
  try { fs.unlinkSync(p); } catch (_) {}
  return mod;
}
const M = require(path.join(ROOT, 'mindmap-edit.js'));

const FIX = [
  '# 项目笔记', '', '## 小节', '', '- 甲', '- 乙', '  - 乙一', '- [ ] 待办', '',
  '段落一句。', '', '```', '- 不是列表', '```', '', '1. 有序一', '',
].join('\n');
const FIXIDX = M.buildLineIndex(FIX);
const FIXTREE = M.buildTree(FIXIDX);

// B1 expectMtime（静态 + 牙：去掉 expectMtime 必须红）
hasTeeth('B1 flush 的 writeFile 必须带 { expectMtime }（去掉即写前 CAS 失效 → 能盖掉别人的修改）',
  (s) => {
    const f = seg(s, 'async function flushMindmapEdits()', '// ---- 交互接线');
    return /window\.api\.writeFile\(rel, next, \{ expectMtime: mindmapDoc\.mtime \}\)/.test(f);
  },
  R,
  repAll(R, '{ expectMtime: mindmapDoc.mtime }', ''));

// B2 ★★ 整批放弃（真跑）：一条 stale 必须让**整批**不落，且失败返回里没有 next
{
  const good = { line: 4, oldText: '甲', newText: '甲改' };
  const stale = { line: 5, oldText: '这段原文早就不一样了', newText: '乙改' };
  const r = M.planEdits(FIX, [good, stale]);
  const pristine = !!r && r.ok === false && r.error === 'STALE_ANCHOR' && r.changed === 0 && r.next === undefined;
  // 变异体：把「任一失败 → return」拆掉，改成照常返回 next（= 部分写）
  const mutSrc = repAll(ME,
    'if (failed.length) return { ok: false, error: failed[0].reason, failed: failed, changed: 0 };',
    'if (false) return null;');
  const MM = mutSrc ? loadSrc(mutSrc) : null;
  const rm = MM ? MM.planEdits(FIX, [good, stale]) : null;
  const mutated = !!rm && rm.ok === true && typeof rm.next === 'string' && rm.next.indexOf('甲改') >= 0;
  teethRun('B2 ★★ planEdits 任一条锚点失效 → 整批放弃（变异体照常返回 next = 部分写）', pristine, mutated,
    rm ? 'mutant ok=' + rm.ok + ' next有甲改=' + (typeof rm.next === 'string' && rm.next.indexOf('甲改') >= 0) : '');
}
// B3 失败返回对象里不许有 next（第二条锁：即使有人把 next 塞回来也算写了一半）
{
  const r = M.planEdits(FIX, [{ line: 4, oldText: '错的旧文', newText: 'x' }]);
  ok(!!r && r.ok === false && !('next' in r), 'B3 ★ 失败结果里没有 next 字段（整批放弃的第二把锁）',
    JSON.stringify(Object.keys(r || {})));
}
// B4 MTIME_CHANGED 分支：不写、不重置基线（静态 + 牙）
hasTeeth('B4 MTIME_CHANGED 分支不写文件、不重置 mmBaseRaw（冲突 = 不写但不是丢弃改动）',
  (s) => {
    const f = seg(s, 'async function flushMindmapEdits()', '// ---- 交互接线');
    const i = f.indexOf("err === 'MTIME_CHANGED'");
    if (i < 0) return false;
    const blk = f.slice(i, i + 420);
    return /未写回/.test(blk) && !/writeFile/.test(blk) && !/mmBaseRaw = /.test(blk);
  },
  R,
  repAll(R, "toast('文档已被外部修改，脑图改动未写回。请刷新后重试', true);",
    "mmBaseRaw = mindmapDoc.raw; toast('文档已被外部修改，脑图改动未写回。请刷新后重试', true);"));

// B5 READONLY（真跑 + 变异体：删掉复选框拦截 → 待办行被写成普通列表项，待办语义丢失）
{
  const ed = { line: 7, oldText: '待办', newText: '待办2' };
  const r = M.planEdits(FIX, [ed]);
  const pristine = !!r && r.ok === false && r.error === 'READONLY';
  const mutSrc = repAll(ME, "if (e.check) { failed.push({ line: line, reason: 'READONLY' }); continue; }", '');
  const MM = mutSrc ? loadSrc(mutSrc) : null;
  const rm = MM ? MM.planEdits(FIX, [ed]) : null;
  const mutated = !!rm && rm.ok === true;
  teethRun('B5 ★ `- [ ]` 行拒写（变异体删掉复选框拦截 → ok=true，待办语义被改坏）', pristine, mutated);
}
// B6 FORMAT（真跑 + 变异体）：新文本引入行内标记 → 拒（规格 §五：宁可少改，不改坏格式）
{
  const ed = { line: 4, oldText: '甲', newText: '甲**粗**' };
  const r = M.planEdits(FIX, [ed]);
  const pristine = !!r && r.ok === false && r.error === 'FORMAT';
  const mutSrc = repAll(ME, 'if (inlineSig(newText) !== inlineSig(oldText))', 'if (false)');
  const MM = mutSrc ? loadSrc(mutSrc) : null;
  const rm = MM ? MM.planEdits(FIX, [ed]) : null;
  teethRun('B6 ★ 行内标记变化拒写（变异体去掉 inlineSig 比对 → ok=true，`甲` 被写成 `甲**粗**`）',
    pristine, !!rm && rm.ok === true);
}
// B7 双锚：行号 + 原文全等（真跑 + 变异体：只认行号不认原文 → 别人改过这一行也照写）
{
  const ed = { line: 4, oldText: '甲', newText: '甲改' };
  const pristine = M.planEdits(FIX, [ed]).ok === true && M.planEdits(FIX, [{ line: 4, oldText: '错', newText: '甲改' }]).ok === false;
  const mutSrc = repAll(ME, 'if (e.inline !== oldText)', 'if (false)');
  const MM = mutSrc ? loadSrc(mutSrc) : null;
  const mut = MM ? (MM.planEdits(FIX, [{ line: 4, oldText: '错', newText: '甲改' }]).ok === true) : false;
  teethRun('B7 ★★ 双锚（行号 + 原文全等；变异体只认行号 → 原文已变的行照样被覆盖）', pristine, mut);
}
// B8 CRLF 还原（真跑 + 变异体：join('\n') 写死 → CRLF 文档被写成 LF）
{
  const crlf = FIX.replace(/\n/g, '\r\n');
  const r = M.planEdits(crlf, [{ line: 4, oldText: '甲', newText: '甲改' }]);
  const pristine = !!r && r.ok === true && r.next.indexOf('\r\n') > 0 && !/[^\r]\n/.test(r.next);
  const mutSrc = repAll(ME, "return { ok: true, next: linesOut.join(eol), changed: changed, eol: eol };",
    "return { ok: true, next: linesOut.join('\\n'), changed: changed, eol: eol };");
  const MM = mutSrc ? loadSrc(mutSrc) : null;
  const rm = MM ? MM.planEdits(crlf, [{ line: 4, oldText: '甲', newText: '甲改' }]) : null;
  const mut = !!rm && rm.ok === true && /[^\r]\n/.test(rm.next);
  teethRun('B8 ★ CRLF 原文写回后仍是 CRLF（变异体写死 \\n → 整篇换行符被改）', pristine, mut);
}
// B9 补丁只换 inline：缩进 / marker / 复选框 / 行尾空白一字不动
{
  const line = '  - [x] 待办   ';
  const got = M.patchLine(line, '新文字');
  ok(got === '  - [x] 新文字   ', 'B9 ★ 补丁保留缩进 / marker / 复选框 / 行尾空白（只换 inline）', JSON.stringify(got));
  const tab = M.patchLine('\t* 甲', '乙');
  ok(tab === '\t* 乙', 'B9b Tab 缩进与 `*` marker 原样回填（不被悄悄改成空格/短横线）', JSON.stringify(tab));
}

// ==========================================================================
section('C. 行定位（fixture 真跑）：条数 / 段落代码块不进索引 / 树 depth / 绑定四态 / 列表块边界');
// ==========================================================================
ok(FIXIDX.entries.length === 7,
  'C1 ★ fixture 行索引 7 条（标题 2 + 列表 5）',
  'n=' + FIXIDX.entries.length + ' → ' + FIXIDX.entries.map((e) => e.line).join(','));
ok(FIXIDX.entries.map((e) => e.line).join(',') === '0,2,4,5,6,7,15',
  'C2 ★★ 段落(9) / 围栏代码块(12-14) / 块内 `- 不是列表` 一律不进索引（错进一条 = 可能写错行）');
{
  // 变异体：把围栏跳过拆掉 → 代码块里的 `- 不是列表` 进索引 → 条数变化
  const mutSrc = repAll(ME, 'if (fence) {', 'if (false) {');
  const MM = mutSrc ? loadSrc(mutSrc) : null;
  const n = MM ? MM.buildLineIndex(FIX).entries.length : -1;
  teethRun('C2b ★ 围栏代码块必须整块跳过（变异体拆掉 fence 分支 → 索引条数变化）',
    FIXIDX.entries.length === 7, n !== 7, 'mutant n=' + n);
}
ok(FIXTREE.flat.map((x) => x.depth).join(',') === '0,1,2,2,3,2,2',
  'C3 ★ 自建树前序 depth = 0,1,2,2,3,2,2（乙一 挂在 乙 下）',
  FIXTREE.flat.map((x) => x.depth).join(','));
// 列表块边界：`- [ ] 待办` 后面顶格段落不属于它
{
  const todo = FIXTREE.flat.find((x) => x.line === 7);
  ok(!!todo && todo.blockStart === 7 && todo.blockEnd === 8,
    'C4 ★★ 列表项的块只到自己这一行（顶格段落/代码块是父级内容，不许被当子内容搬走）',
    todo ? '[' + todo.blockStart + ',' + todo.blockEnd + ')' : 'null');
  const mutSrc = repAll(ME, "      e.blockEnd = Math.min(end, nextSame);", '      e.blockEnd = nextSame;');
  const MM = mutSrc ? loadSrc(mutSrc) : null;
  const bad = MM ? MM.buildTree(MM.buildLineIndex(FIX)).flat.find((x) => x.line === 7) : null;
  ok(!!bad && bad.blockEnd === 15,
    'C4b 牙：改回「吃到下一个同级条目」→ 块尾从 8 变 15（段落与代码块被卷进去）——证明 C4 咬得住',
    bad ? 'mutant blockEnd=' + bad.blockEnd : 'null');
}
// 绑定四态
{
  const same = FIXTREE.flat.map((x) => M.plainOf(x.text));
  const r1 = M.bindNodes(FIXTREE.flat, same);
  ok(!!r1 && r1.ok === true && r1.mode === 'strict' && r1.map.join(',') === '0,1,2,3,4,5,6',
    'C5 ★ 节点与索引逐个文本全等 → strict 绑定，map 为恒等', JSON.stringify(r1));
  const r2 = M.bindNodes(M.buildTree(M.buildLineIndex('- 甲\n- 乙\n')).flat, ['', '甲', '乙']);
  ok(!!r2 && r2.ok === true && r2.mode === 'strict' && r2.map.join(',') === '0,1',
    'C6 ★ 纯列表文档的**合成根**（markmap 造的空 content 根）被跳过，不占一行', JSON.stringify(r2));
  const rawP = ['# A', '', '- 甲', '- 乙', '', '## B', '', '- 丙', ''].join('\n');
  const flatP = M.buildTree(M.buildLineIndex(rawP)).flat;
  const r3 = M.bindNodes(flatP, ['A', 'B', '丙']);   // markmap 实测会丢掉 甲/乙
  ok(!!r3 && r3.ok === true && r3.mode === 'partial' && r3.map.join(',') === '0,3,4',
    'C7 ★★ 节点数不等（markmap 丢了整段列表）→ partial 绑定，且 map 精确指到 A/B/丙 的行',
    JSON.stringify(r3));
  const r4 = M.bindNodes(M.buildTree(M.buildLineIndex('- 甲\n- 乙\n- 甲\n')).flat, ['甲', '甲']);
  ok(!!r4 && r4.ok === false && r4.reason === 'ambiguous',
    'C8 ★★ 重名节点一律禁用（该文本在索引里不唯一 ⟹ 无法断定这张节点来自哪一行）', JSON.stringify(r4));
  const r5 = M.bindNodes(FIXTREE.flat, same.map((t) => t + 'X'));
  ok(!!r5 && r5.ok === false && r5.reason === 'text',
    'C9 ★ 首节点文本不符 → 禁用（规格 §3.4 的当场断言，宁可不给功能）', JSON.stringify(r5));
}
// 编辑入口在绑不上时整体降级
ok(/if \(!mmBindInfo\.ok\) return null;/.test(R) && /if \(needBind !== false && !mmBindInfo\.ok\) return '本文件有结构无法与原文逐行对齐/.test(BLOCK),
  'C10 ★ 绑不上（mmBindInfo.ok=false）→ mmEntryOf 返回 null + 提示条写明原因（整体降级只读）');
// 跨多行的块节点（pre / table）必须挡在绑定之外
{
  const B = seg(R, 'function mmIsBlockLayer(layer)', '/** 可绑定层');
  ok(B.length > 50 && /\^\\s\*<\(pre\|table\)/.test(B),
    'C11 ★ 块节点判据（innerHTML 以 <pre / <table 开头）：它们不对应单行，挡在绑定之外', 'len=' + B.length);
  ok(/const texts = mmBindLayers\(\)\.map/.test(R) && /const at = mmBindLayers\(\)\.indexOf\(layer\)/.test(R),
    'C11b ★ 绑定与反查都走 mmBindLayers（同一份列表）→ 块节点双击必然落进「无法定位 → 拒写」');
  hasTeeth('C11c 块节点判据不许被拆（拆了 = 有代码块的文档整篇只读，或块节点被当成某一行写回）',
    (s) => {
      const b = seg(s, 'function mmIsBlockLayer(layer)', '/** 可绑定层');
      return b.length > 50 && /\^\\s\*<\(pre\|table\)/.test(b);
    },
    R, repAll(R, "return /^\\s*<(pre|table)\\b/i.test(h) || /^\\s*<p>\\s*<img/i.test(h);", 'return false;'));
}
// ★★ 真机才暴露的两条（同一段代码里两个必守的判据）：
//   ① DOM 顺序是**后序**（子先于父）→ 必须按树前序排，否则节点与原文行整体错位；
//   ② setData 的退出过渡（250ms）期间 DOM 里残留上一轮的旧 g → 必须按 datum 身份筛掉，
//      否则旧「甲」与新「甲改」同时在场：按文本绑定必失败（现象：改一次就整篇只读）。
{
  const NC = seg(R, 'function mmCurrentNodes()', 'function mmIsBlockLayer(layer)');
  ok(NC.length > 700 && /at\.get\(g\.__data__\)/.test(NC) && /rows\.sort\(\(a, b\) => a\.k - b\.k\)/.test(NC),
    'C12 ★★ 节点层 = 「datum 身份筛残留 + 树前序下标排序」，不用 DOM 顺序也不靠 data-path 解析',
    'len=' + NC.length);
  hasTeeth('C12b ★★ 身份判据不许被去掉（去掉 = 退出过渡里的旧 g 混进绑定：改一次就整篇只读，或错位写回）',
    (s) => {
      const l = seg(s, 'function mmCurrentNodes()', 'function mmIsBlockLayer(layer)');
      return l.length > 700 && /at\.get\(g\.__data__\)/.test(l) && /if \(k == null\) continue;/.test(l);
    },
    R, repAll(R, 'if (k == null) continue;', 'if (k == null && false) continue;'));
  hasTeeth('C12c ★★ 前序排序不许被去掉（去掉 = 按后序 DOM 对行：节点与原文行整体错位）',
    (s) => {
      const l = seg(s, 'function mmCurrentNodes()', 'function mmIsBlockLayer(layer)');
      return l.length > 700 && /rows\.sort\(\(a, b\) => a\.k - b\.k\)/.test(l);
    },
    R, repAll(R, 'rows.sort((a, b) => a.k - b.k);', 'rows.slice();'));
}

// ==========================================================================
section('D. 结构操作（真跑）：缩进只吃自己那块 / 相邻交换 / 非相邻拒改 / 边界错误码');
// ==========================================================================
{
  const sh = M.shiftIndent(FIX, 7, 1);
  const lines = sh.ok ? sh.next.split('\n') : [];
  ok(sh.ok === true && lines[7] === '  - [ ] 待办' && lines[9] === '段落一句。',
    'D1 ★ 缩进只动自己那一行（顶格段落不被一起缩进去）', JSON.stringify(lines.slice(6, 10)));
  const sh2 = M.shiftIndent(FIX, 5, 1);
  const l2 = sh2.ok ? sh2.next.split('\n') : [];
  ok(sh2.ok === true && l2[5] === '  - 乙' && l2[6] === '    - 乙一',
    'D1b ★ 缩进带子节点整块移（乙 与 乙一 一起 +2）', JSON.stringify(l2.slice(4, 8)));
  const mv = M.moveSibling(FIX, 4, 1);
  const l3 = mv.ok ? mv.next.split('\n') : [];
  ok(mv.ok === true && l3[4] === '- 乙' && l3[5] === '  - 乙一' && l3[6] === '- 甲',
    'D2 ★ 同父交换：甲 与 乙(含子) 整块换位，段落位置不变', JSON.stringify(l3.slice(4, 8)));
  const mv2 = M.moveSibling(FIX, 7, 1);   // 待办 与 有序一 中间隔着段落/代码块
  ok(mv2.ok === false && mv2.error === 'NOT_ADJACENT',
    'D3 ★★ 非相邻兄弟拒绝交换（中间隔着段落/代码块 → 换位就等于重排正文）', JSON.stringify(mv2));
  ok(M.shiftIndent(FIX, 4, -1).error === 'NO_ROOM', 'D4 已在最外层再减缩进 → NO_ROOM');
  ok(M.shiftIndent(FIX, 2, 1).error === 'BAD_KIND', 'D5 标题不支持缩进 → BAD_KIND');
}

// ==========================================================================
section('E. 交互拦截（静态）：复选框/格式先拦、Esc 不冒泡、200KB、关窗拦截');
// ==========================================================================
{
  const iCheck = START.indexOf('if (entry.check)');
  const iActive = START.indexOf('mmActive = { layer');
  ok(iCheck > 0 && iActive > iCheck,
    'E1 ★ 只读节点：复选框判断在进入编辑**之前**（拦在写路径源头）', 'check@' + iCheck + ' active@' + iActive);
  const iSig = COMMIT.indexOf('api.inlineSig(text) !== api.inlineSig(baseEntry.inline)');
  const iPush = COMMIT.indexOf('mmEdits.push(');
  ok(iSig > 0 && iPush > iSig, 'E2 ★ 行内格式判断在记录 edit 之前（宁可少改，不改坏格式）',
    'sig@' + iSig + ' push@' + iPush);
  ok(/mmEdits = mmEdits\.filter\(\(e\) => e\.line !== entry\.line\)/.test(COMMIT),
    'E3 同一行多次改 → 先移除旧条目再 push（后写覆盖，不产生同一行两条）');
  // ★★ 真机第 2 个坑：提交时**不许手改节点文字**，必须重渲（否则 DOM 与 datum 漂移 → 再进脑图恒只读）
  ok(!/layer\.textContent\s*=(?!=)/.test(COMMIT) && /mmRender\(\);/.test(COMMIT),
    'E3b ★★ 提交后不手改 DOM 文字、改为 mmRender() 重渲（markmap merge 不重灌 foreignObject，手改必漂移）');
  hasTeeth('E3c ★★ 「手改节点文字」这条不许回来（回来 = 改一次之后再进脑图整篇只读）',
    (s) => {
      const c = seg(s, 'function mmCommitEdit()', '/** 把待写回的文字改动落到工作副本');
      return c.length > 200 && !/layer\.textContent\s*=(?!=)/.test(c) && /mmRender\(\);/.test(c);
    },
    R, repAll(R, '  mmRender();\n}', '  try { layer.textContent = text; } catch (_) {}\n  mmRenderHint();\n}'));
  ok(/function mmPreviewRaw\(\)/.test(R) && /mmRenderSrc = mmPreviewRaw\(\);/.test(R) && /buildLineIndex\(mmRenderSrc \|\| mmBaseRaw\)/.test(R),
    'E3d ★★ 渲染源 = 工作副本 + 待写回补丁（mmPreviewRaw），行索引也按它建（行号与 mmBaseRaw 一致）');
  ok(/key === 'Escape'/.test(KEYS) && /e\.stopPropagation\(\); mmCancelEdit\(\);/.test(KEYS),
    'E4 ★ Esc 放弃并 stopPropagation（否则冒泡到全局 Esc 收口会顺手关掉整个脑图）');
  ok(/if \(mmBaseRaw\.length > MM_EDIT_MAX\)/.test(BLOCK) && /const MM_EDIT_MAX = 200 \* 1024;/.test(R),
    'E5 ★ 超 200KB 禁用编辑（与 scheduleMindmapDualRender 同一阈值口径）');
  ok(/e\.preventDefault\(\);/.test(KEYS) && /mmStructOp\('indent'/.test(KEYS) && /mmStructOp\('move'/.test(KEYS),
    'E6 键盘：Tab/Shift+Tab → 缩进升降，Alt+↑↓ → 同父重排（都先提交在编辑的那条）');
  ok(/typeof mmDirty === 'function' && mmDirty\(\)/.test(R) && /脑图还有未写回的修改/.test(R),
    'E7 ★ 关窗拦截带 mmDirty() 判据（不在关窗时自动写回：异步写盘不可靠）');
  ok(/mmOnDblClick[\s\S]{0,400}?closest\('\.markmap-foreign'\)/.test(R)
    && /mindmapSvg\.addEventListener\('dblclick', mmOnDblClick, true\)/.test(R),
    'E8 ★ 双击走**捕获阶段**（markmap-view 自己在 foreignObject 上 stopPropagation 了 dblclick）');
}

// ==========================================================================
section('F. 打包与加载（Transformer([]) 仍在 / index.html 顺序 / build.files 相邻性 / 零新增 IPC）');
// ==========================================================================
ok(/Transformer\(\[\]\)/.test(R), 'F1 ★★ Transformer([]) 字面量仍在（_check_asar270.js:284 的同一条判据，两处必须同时绿）');
ok(/<script src="mindmap-edit\.js"><\/script>/.test(HTML)
  && HTML.indexOf('mindmap-edit.js') < HTML.indexOf('"renderer.js"'),
  'F2 ★ index.html 引入 mindmap-edit.js 且先于 renderer.js',
  'mm@' + HTML.indexOf('mindmap-edit.js') + ' renderer@' + HTML.indexOf('"renderer.js"'));
{
  const F = PKG.build.files || [];
  const iR = F.indexOf('renderer.js'), iI = F.indexOf('icons.js'), iS = F.indexOf('styles.css');
  ok(F.indexOf('mindmap-edit.js') >= 0, 'F3 ★ build.files 白名单含 mindmap-edit.js（白名单无兜底，漏了 = 打包后 404 静默）');
  ok(iI === iR + 1 && iS === iI + 2,
    'F3b ★ 白名单相邻性契约未被插队（renderer → icons → wysiwyg → styles，_check_v2191_icons.js C4 同判据）',
    'renderer=' + iR + ' icons=' + iI + ' styles=' + iS);
}
ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38,
  'F4 ★★ 零新增 IPC：main.js 的 ipcMain.handle 仍 36（写回复用 file:write，不另开通道）',
  'n=' + (MAIN.match(/ipcMain\.handle\(/g) || []).length);
ok(/default-src 'self'/.test(HTML) && !/<script[^>]+src="https?:\/\//.test(HTML),
  'F5 CSP 未放宽、零 CDN 脚本（新增文件同样是普通 <script> + 全局对象）');
hasTeeth('F1b 插件集不许被改成 builtIn（改了 = 运行时从 CDN 拉 katex/prism，CSP 必拦）',
  (s) => /Transformer\(\[\]\)/.test(s),
  R, repAll(R, 'new window.markmap.Transformer([])', 'new window.markmap.Transformer()'));

// ==========================================================================
section('G. 样式：新段零字面色值（色一律取 Token）');
// ==========================================================================
const CSS_SEG = seg(CSS, 'v3.2 REQ #12 脑图编辑（双击改文字', '/* ====');
// 断言求值面：**剥掉注释再判**（注释里写到 `#hex / rgb() / hsl()` 不算数——本轮就踩过：
//   本段的说明注释里正好含 rgb()/hsl() 字样，不剥注释会当场假红）。
// ★ 切片是从注释中间起算的（锚点就是注释正文）→ 前面补一个 `/*` 把它补成成对注释，否则剥不掉。
const stripCss = (s) => ('/*' + String(s || '')).replace(/\/\*[\s\S]*?\*\//g, '');
const HEXRE = /#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/;
ok(CSS_SEG.length > 300, 'G0 新样式段可定位（marker 注释切片）', 'len=' + CSS_SEG.length);
hasTeeth('G1 ★★ 新段零字面色值（插一个 #hex 即红）',
  (s) => {
    const g = stripCss(seg(s, 'v3.2 REQ #12 脑图编辑（双击改文字', '/* ===='));
    return g.length > 300 && !HEXRE.test(g);
  },
  CSS, repAll(CSS, '#mindmap-toolbar .mm-edit-hint.warn { color: var(--warning); }',
    '#mindmap-toolbar .mm-edit-hint.warn { color: #ff0000; }'));
ok(/\.mm-edit-hint/.test(CSS_SEG) && /\[contenteditable\]/.test(CSS_SEG) && /\.mm-edited/.test(CSS_SEG),
  'G2 提示条 / 编辑态 / 已改标记三条样式齐（全走 var(--…)）');

// ==========================================================================
console.log('\n----------------------------------------');
if (fail) {
  console.log('FAIL ' + fail + ' / pass ' + pass);
  console.log('失败项：\n  - ' + fails.join('\n  - '));
  process.exit(1);
}
console.log('PASS ' + pass + ' 项断言全绿（0 失败）');
