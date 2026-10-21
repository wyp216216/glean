#!/usr/bin/env node
/**
 * v3.2 批次四门禁：REQ-D01（#16 查询升级）
 *   ① 主进程 excerpts:search 扩展：入参向后兼容 + 正则模式 + 每文件多命中
 *   ② 非法正则两道闸（面板试构造 / 主进程 BAD_REGEX），面板永不因写错正则而崩
 *   ③ 渲染层多命中渲染（snippets[] / matchCount）+ <mark> 高亮且防注入
 *   ④ 面板结构：正则开关 + role=alert 错误行；rail 标签改名「查询」
 *   ⑤ 不加 IPC 通道（handle 计数不因本批变化）、preload 方法名与通道名不变
 *   ⑥ 本门禁自带 hasTeeth 有牙自证（5 处变异锚，均为本批新增字符串，无共锚）
 *
 * ★ 为什么 B 段要「真跑」而不是只做字符串断言：
 *   入参兼容是**向后兼容硬约束**（旧的两处调用零改动也必须继续工作），
 *   字符串匹配只能证明代码长这样，证明不了「传裸字符串真的还返回旧结构」。
 *   故把 handler 注册段切片出来，用 stub 的 fs/scanTree/flatten/safeJoin 真跑六组输入。
 *
 * EOL 约定：readSrc() 归一换行（_check_eol.js 的 E2 按 readSrc('renderer.js') 字面识别被测对象）
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const M = readSrc('main.js');
const R = readSrc('renderer.js'); // E2 锚：本门禁确实切 renderer.js
const H = readSrc('index.html');
const C = readSrc('styles.css');
const P = readSrc('preload.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); return; }
  fail++; fails.push(name);
  console.log('  \u2717 ' + name + (extra ? '  ' + extra : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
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
function repAll(s, from, to) { const m = s.split(from).join(to); return m === s ? null : m; }
function between(s, a, b) {
  const i = s.indexOf(a);
  if (i < 0) return '';
  const j = s.indexOf(b, i + a.length);
  return j < 0 ? s.slice(i) : s.slice(i, j + b.length);
}

// ==========================================================================
section('A. 主进程 excerpts:search 注册段：入参兼容 / flags / 长度闸 / 逐命中明细');
const SEG = between(M, "ipcMain.handle('excerpts:search'", '\n  });');
ok(SEG.length > 500, 'A0 切到 excerpts:search 注册段（切片非空才谈得上后面断言）', 'len=' + SEG.length);
ok(/const q = \(query && typeof query === 'object'\) \? query : \{ kw: query \};/.test(SEG),
  'A1 \u2605 入参向后兼容：裸字符串落成 { kw: query }（旧调用零改动继续工作）');
ok(/const useRe = q\.regex === true;/.test(SEG),
  'A2 正则模式按 regex === true 严格判定（不用 truthy，防 "0"/"" 之类误开正则）');
ok(/const extra = String\(q\.flags == null \? '' : q\.flags\)\.replace\(\/\[\^gimsuy\]\/g, ''\);/.test(SEG)
  && /const base = q\.flags == null \? 'gi' : extra;/.test(SEG)
  && /const flags = base\.indexOf\('g'\) >= 0 \? base : 'g' \+ base;/.test(SEG),
  'A3 \u2605 flags 由渲染层下发（REQ-D01④）：未下发沿用旧口径 gi；下发只收 gimsuy 子集并强制带 g');
ok(/if \(kw\.length > 200\) throw new Error\('BAD_QUERY/.test(SEG),
  'A4 长度闸：pattern > 200 字符抛 BAD_QUERY（防超长正则 + 全库扫描拖死主进程）');
ok(SEG.indexOf("kw.replace(/[.*+?^${}()|[\\]\\\\]/g") >= 0,
  'A5 普通模式走字面量转义，两种模式共用同一逐命中收集通道');
ok(/throw new Error\('BAD_REGEX: ' \+ \(\(err && err\.message\)/.test(SEG),
  'A6 \u2605 非法正则抛 BAD_REGEX（invoke 变 rejection；不返回半截结果、主进程不崩）');
ok(/const MAX_PER_FILE = 200;/.test(SEG) && /truncated = true;/.test(SEG),
  'A7 每文件明细上限 200 + truncated 标记（口径要「所有命中」，200 是防大文件打爆 IPC 的兜底）');
ok(/line: curLine,/.test(SEG) && /raw\.charCodeAt\(i\) === 10/.test(SEG),
  'A8 \u2605 行号走单向推进游标（O(n) 只扫一遍；不是每命中 slice 前缀数换行 = O(n\u00b2)）');
ok(/before: raw\.slice\(Math\.max\(0, m\.index - CTX\), m\.index\)/.test(SEG)
  && /after: raw\.slice\(m\.index \+ len, m\.index \+ len \+ CTX\)/.test(SEG),
  'A9 \u2605 逐命中带前后文（各 30 字，CTX 常量单点）');
ok(/mtime,\n/.test(SEG) && /mtime = fs\.statSync\(abs\)\.mtimeMs;/.test(SEG),
  'A10 \u2605 返回项带 mtime（替换流程的写前校验基准，与 file:write 的 expectMtime 配对）');
ok(/snippet: \(first\.before \+ first\.text \+ first\.after\)\.trim\(\)/.test(SEG),
  'A11 旧字段 snippet 保留（= 首个命中前后文合成串，旧渲染路径读它仍然正确）');

// ==========================================================================
section('B. 行为级：真跑 handler（stub fs/scanTree/flatten/safeJoin，逐组输入）');
{
  let Hd = null;
  try {
    const mk = new Function('fs', 'activeLib', 'scanTree', 'flatten', 'safeJoin',
      'let CAP = null;\n  const ipcMain = { handle: (name, fn) => { CAP = fn; } };\n'
      + SEG + '\n  return CAP;');
    const files = [
      { rel: 'a.md', title: '甲', date: '2026-01-02', binary: false },
      { rel: 'b.md', title: '乙', date: '2026-01-03', binary: false }, // 无命中（验跳过）
      { rel: 'c.pdf', title: '丙', date: '', binary: true },           // binary（验不进搜索）
    ];
    const CONTENT = { '/lib/a.md': 'foo bar foo\nfoo', '/lib/b.md': 'nothing here' };
    const stubFs = {
      existsSync: () => true,
      readFileSync: (p) => { if (!(p in CONTENT)) throw new Error('ENOENT'); return CONTENT[p]; },
      statSync: () => ({ mtimeMs: 1700000000000 }),
    };
    Hd = mk(stubFs, () => ({ id: 'L1', path: '/lib' }), () => files, (a) => a, (b, r) => b + '/' + r);
  } catch (e) {
    ok(false, 'B0 handler 切片可执行（拼装失败 = 门禁失去行为验证能力）', e.message);
  }
  if (Hd) {
    ok(typeof Hd === 'function', 'B0 handler 真取到（注册段可执行）');
    const legacy = Hd(null, 'foo');
    ok(Array.isArray(legacy) && legacy.length === 1,
      'B1 \u2605 旧口径：传裸字符串仍返回数组且 1 篇命中（向后兼容硬约束）', 'n=' + (legacy || []).length);
    ok(legacy[0] && legacy[0].snippet && legacy[0].matchCount === 3,
      'B2 旧口径也拿到完整命中数（口径升级：不再每文件一条，但 snippet 仍在）',
      'mc=' + ((legacy[0] || {}).matchCount));
    ok(legacy[0] && legacy[0].title === '甲' && legacy[0].date === '2026-01-02'
      && legacy[0].mtime === 1700000000000,
      'B3 旧字段 title/date 一字不变 + mtime 透传', legacy[0] ? String(legacy[0].mtime) : '-');
    const re1 = Hd(null, { kw: 'foo', regex: true });
    ok(re1.length === 1 && re1[0].matchCount === 3 && re1[0].snippets.length === 3,
      'B4 \u2605 正则模式返回全部命中：a.md 3 处 \u2192 snippets 3 条 + matchCount 3',
      'mc=' + ((re1[0] || {}).matchCount));
    const s3 = re1[0] ? re1[0].snippets[2] : {};
    ok(s3.line === 2 && s3.text === 'foo' && String(s3.before || '').trim() === 'foo bar foo',
      'B5 \u2605 行号 1-based 且前后文正确（第 3 个命中在第 2 行）',
      JSON.stringify({ line: s3.line, before: s3.before }));
    ok(re1[0] && re1[0].snippet === (re1[0].snippets[0].before + 'foo' + re1[0].snippets[0].after).trim(),
      'B6 snippet = 首个命中的 before+text+after（旧字段与新明细同源，不会两套口径）');
    const many = Hd(null, { kw: 'o', regex: true });
    ok(many[0] && many[0].matchCount === 6 && many[0].snippets.length === 6,
      'B7 \u2605 「所有命中」口径：o 出现 6 次 \u2192 明细 6 条（不再截到 5）',
      'mc=' + ((many[0] || {}).matchCount) + ' snips=' + ((many[0] || {}).snippets || []).length);
    let badMsg = null;
    try { Hd(null, { kw: '(', regex: true }); } catch (e) { badMsg = e.message; }
    ok(badMsg && /BAD_REGEX/.test(badMsg),
      'B8 \u2605 非法正则 \u2192 抛 BAD_REGEX（不返回半截结果、不崩）', String(badMsg).slice(0, 50));
    let longMsg = null;
    try { Hd(null, { kw: 'a'.repeat(201), regex: true }); } catch (e) { longMsg = e.message; }
    ok(longMsg && /BAD_QUERY/.test(longMsg), 'B9 超长 pattern \u2192 BAD_QUERY（长度闸真的在跑）');
    ok(Hd(null, '').length === 0 && Hd(null, { kw: '   ' }).length === 0,
      'B10 空串 / 纯空白 \u2192 []（不打全库）');
    ok(Hd(null, { kw: 'FOO', regex: true })[0].matchCount === 3,
      'B11 默认忽略大小写（FOO 命中 foo 三处）');
    ok(Hd(null, { kw: 'foo', regex: false, flags: 'g' })[0].matchCount === 3,
      "B12 flags 下发 'g' 也工作（强制带 g 的逻辑不破坏普通模式）");
    ok(Hd(null, { kw: 'a.md' }).length === 0,
      'B13 普通模式只搜正文不搜路径（与旧语义严格一致）');
    ok(Hd(null, { kw: 'foo', regex: true }).length === 1,
      'B14 binary 文件不进搜索（PDF 按 utf8 读只会命中噪声）');
  }
}

// ==========================================================================
section('C. 渲染层：两道闸 / 多命中渲染 / 高亮防注入');
ok(/function compileQuery\(kw, useRe\) \{/.test(R)
  && /return new RegExp\(useRe \? String\(kw\) : escapeRegExp\(kw\), 'i'\);/.test(R),
  'C1 \u2605 compileQuery 不带 g（带 g 的 test() 会记 lastIndex \u2192 连着测 title/rel 会漏命中）');
ok(/if \(q instanceof Error\) \{[\s\S]{0,120}?setSearchPaneErr\('正则无效：' \+ q\.message\);/.test(R),
  'C2 第一道闸：面板试构造失败 \u2192 就地红字，不发 IPC');
ok(/const isRe = raw\.indexOf\('BAD_REGEX'\) >= 0;/.test(R),
  'C3 第二道闸：主进程 rejection 按 BAD_REGEX 前缀分类提示（两道闸都过不去才轮到用户看错误）');
ok(/await window\.api\.searchFulltext\(\{ kw, regex: !!useRe \}\)/.test(R),
  'C4 取数传 { kw, regex }（与主进程新契约一致）');
ok(/const snips = \(h\.snippets && h\.snippets\.length\) \? h\.snippets : \(h\.snippet \? \[\{ snippet: h\.snippet \}\] : \[\]\);/.test(R),
  'C5 多命中优先 snippets[]，旧数据退回单 snippet（双口径共存不打架）');
ok(/const m = document\.createElement\('mark'\);/.test(R) && /el\.appendChild\(document\.createTextNode\(seg\.t\)\)/.test(R),
  'C6 \u2605 高亮用 <mark> + createTextNode 拼接（不用 innerHTML：snippet 来自用户文件，必须防注入）');
ok(/if \(!m\[0\]\) continue;/.test(R),
  'C7 零宽命中跳过（否则会切出无数空段 \u2192 渲染卡死）');
ok(/const reEl = searchPaneEl\.querySelector\('\.search-pane-re'\);/.test(R)
  && /if \(reEl\) reEl\.addEventListener\('change', \(\) => \{ searchPaneReq\+\+; renderSearchPane\(\); \}\);/.test(R),
  'C8 正则开关接线：切模式作废在途请求（防旧响应盖掉新结果）');
ok(/if \(h\.matchCount > 1\) \{/.test(R), 'C9 「共 n 处」只在真多命中时出现（单命中不刷冗余信息）');

// ==========================================================================
section('D. 面板结构与命名');
ok(/id="search-pane-regex"/.test(H) && /class="search-pane-re"/.test(H),
  'D1 index.html 有正则开关 #search-pane-regex');
ok(/id="search-pane-err"[^>]*role="alert"/.test(H),
  'D2 错误行 #search-pane-err 带 role=alert（读屏可播报，不是只有颜色变化）');
ok(/id="search-pane"[^>]*class="pane hidden"|class="pane hidden"[^>]*id="search-pane"/.test(H),
  'D3 #search-pane 仍带 hidden 初值（防 FOUC，v2.16 H1 口径不回退）');
ok(/title: '查询（点击展开 \/ 收起侧栏）'/.test(R),
  'D4 \u2605 rail 搜索标签改名「查询」（REQ-D01① 的命名要求）');
ok(/placeholder="查询文档名或正文…"/.test(H),
  'D5 面板输入框 placeholder 同步为中性措辞');
ok(/\.search-pane-err \{[\s\S]{0,300}?color: var\(--danger\);/.test(C)
  && /\.search-pane-bar \{ flex-wrap: wrap; \}/.test(C),
  'D6 错误行用 --danger/--danger-bg 变量（CSS 零字面色值）；窄侧栏 bar 允许换行');

// ==========================================================================
section('E. 不加通道 / 闭集不新增');
{
  const n = (M.match(/ipcMain\.handle\(/g) || []).length;
  ok(n === 33, 'E1 \u2605 ipcMain.handle 计数仍 33（本批复用 readFile/file:write，不新增通道）', 'n=' + n);
}
ok(/searchFulltext: \(q\) => ipcRenderer\.invoke\('excerpts:search', q\)/.test(P),
  'E2 preload 方法名与通道名均不变，仅入参变量改名（API_METHODS 闭集不新增条目）');
ok(/writeFile: \(rel, content, opts\) => ipcRenderer\.invoke\('file:write', rel, content, opts\)/.test(P)
  && /readFile: \(rel\) => ipcRenderer\.invoke\('file:read', rel\)/.test(P),
  'E3 替换复用既有读写通道（file:write 增可选 opts / file:read 不变），不新增通道');
ok(/const expect = opts && Number\(opts\.expectMtime\);/.test(M)
  && /error: 'MTIME_CHANGED'/.test(M) && /Math\.abs\(cur - expect\) > 1/.test(M),
  'E4 \u2605 写闸：file:write 支持 expectMtime，磁盘 mtime 不一致返回 MTIME_CHANGED（容差 1ms；不传则旧行为完全不变）');

// ==========================================================================
section('G. 入口合并：T1 #search / #fulltext 退役零残留（REQ-D01①）');
// 剥注释再计数：实现注释里写「原 #search 已退役」是规范留痕，不算引用（本仓 stripC/stripJs 同口径）
const htmlCodeOnly = (s) => String(s || '').replace(/<!--[\s\S]*?-->/g, '');
const jsCodeOnly = (s) => String(s || '')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
const HNC = htmlCodeOnly(H);
const RC = jsCodeOnly(R);
ok(HNC.indexOf('id="search"') < 0, 'G1 \u2605 index.html 无 #search 输入框（T1 标题过滤入口已退役）');
ok(HNC.indexOf('id="fulltext"') < 0, 'G2 \u2605 index.html 无 #fulltext 勾选（侧栏正文搜索已退役）');
ok(RC.indexOf("el('search')") < 0 && RC.indexOf("el('fulltext')") < 0,
  'G3 renderer 无 searchEl / fulltextEl 取值（常量与事件接线一并删除）');
ok(RC.indexOf('currentKw') < 0 && RC.indexOf('nodeMatches') < 0,
  'G4 \u2605 currentKw / nodeMatches 零引用（树与列表不再有文本过滤层，查询统一走面板）');
ok(RC.indexOf('renderFulltext') < 0,
  'G5 renderFulltext 零引用（原职责由 renderSearchHits 覆盖：正则 + 多命中 + 高亮，能力严格不丢）');
ok(!/function matchesFilters\(it,\s*\w+\)/.test(RC),
  'G6 matchesFilters 已去掉 kw 形参（不留恒空的幽灵参数）');
ok(/const shown = items\.filter\(\(it\) => matchesFilters\(it\)\);/.test(RC),
  'G7 列表 / 浮层显示集口径 = items + matchesFilters(it)（两处调用同一实现）');
ok(/id="side-tools"/.test(HNC),
  'G8 #side-tools 容器仍保留（只删搜索控件，不删工具区本体，v2.16 M6 R4 口径不回退）');
ok(/id="search-pane"/.test(HNC) && /id="search-pane-input"/.test(HNC),
  'G9 唯一入口 #search-pane 与 #search-pane-input 在位（合并后的承接方）');

// ==========================================================================
section('F. 有牙自证（变异锚均为本批新增字符串，无共锚）');
hasTeeth('A1 入参兼容判定（变异：object 判定失效 \u2192 旧字符串入参会被当对象）',
  (s) => /const q = \(query && typeof query === 'object'\) \? query : \{ kw: query \};/.test(s),
  M, repAll(M, 'const q = (query && typeof query === \'object\') ? query : { kw: query };',
    'const q = query || { kw: query };'));
hasTeeth('A5 非法正则抛出（变异：throw 改成 return [] \u2192 用户看到空结果而不是「正则无效」）',
  (s) => /throw new Error\('BAD_REGEX: '/.test(s),
  M, repAll(M, "throw new Error('BAD_REGEX: '", "return []; // 'BAD_REGEX: '"));
hasTeeth('A7 每文件明细上限（变异：200 \u2192 100000 \u2192 明细数组失控）',
  (s) => /const MAX_PER_FILE = 200;/.test(s),
  M, repAll(M, 'const MAX_PER_FILE = 200;', 'const MAX_PER_FILE = 100000;'));
hasTeeth('C2 面板第一道闸（变异：条件写成 false \u2192 非法正则照样发 IPC）',
  (s) => /if \(q instanceof Error\) \{/.test(s),
  R, repAll(R, 'if (q instanceof Error) {', 'if (false) {'));
hasTeeth('C6 高亮标记语义（变异：mark \u2192 span \u2192 高亮段落失去语义且样式选择器失配）',
  (s) => /const m = document\.createElement\('mark'\);/.test(s),
  R, repAll(R, "const m = document.createElement('mark');", "const m = document.createElement('span');"));
hasTeeth('G1 #search 零残留（变异：把输入框插回 #side-tools 即红）',
  (s) => htmlCodeOnly(s).indexOf('id="search"') < 0,
  H, repAll(H, '<div class="view-row">', '<input id="search" type="search" />\n          <div class="view-row">'));
hasTeeth('G5 renderFulltext 零残留（变异：把旧函数插回即红）',
  (s) => jsCodeOnly(s).indexOf('renderFulltext') < 0,
  R, repAll(R, 'function renderList(silent) {', 'function renderFulltext(kw) {}\nfunction renderList(silent) {'));

// ==========================================================================
console.log('\n============================================');
console.log('  v3.2 REQ-D01 查询升级门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
if (fail) {
  console.log('失败明细：');
  fails.forEach((f) => console.log('  - ' + f));
  process.exit(1);
}
console.log('结果：ALL PASS');
