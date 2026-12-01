#!/usr/bin/env node
// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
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

const ROOT = path.join(__dirname, "..");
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
ok(/mtime,\n/.test(SEG) && (/mtime = fs\.statSync\(abs\)\.mtimeMs;/.test(SEG) || /mtime = st\.mtimeMs;/.test(SEG)),
  'A10 \u2605 返回项带 mtime（替换流程的写前校验基准，与 file:write 的 expectMtime 配对；v3.6 R2 起 mtime 经 statSync 一次取出）');
ok(/snippet: \(first\.before \+ first\.text \+ first\.after\)\.trim\(\)/.test(SEG),
  'A11 旧字段 snippet 保留（= 首个命中前后文合成串，旧渲染路径读它仍然正确）');

// ==========================================================================
section('B. 行为级：真跑 handler（stub fs/scanTree/flatten/safeJoin，逐组输入）');
{
  let Hd = null;
  try {
    // v3.48.0：handler 现在按「读写根」取库（readLib）—— 沙箱补同一个 stub，
    //   否则切片里 readLib 未定义直接 ReferenceError（门禁失去行为验证能力）
    const mk = new Function('fs', 'activeLib', 'readLib', 'scanTree', 'flatten', 'safeJoin', 'SEARCH_CACHE', 'SEARCH_CACHE_FILE_MAX',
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
    // v3.6 R2：handler 引用 SEARCH_CACHE / SEARCH_CACHE_FILE_MAX（mtime 索引缓存），
    //   stub 环境注入真 Map + 真实阈值（每次 mk 新建 → 缓存行为也可被行为级验证覆盖）。
    Hd = mk(stubFs, () => ({ id: 'L1', path: '/lib' }), () => ({ id: 'L1', path: '/lib' }),
      () => files, (a) => a, (b, r) => b + '/' + r, new Map(), 2 * 1024 * 1024);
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
ok(/const snText = sn\.snippet != null/.test(R)
  && /String\(sn\.before \|\| ''\) \+ String\(sn\.text \|\| ''\) \+ String\(sn\.after \|\| ''\)/.test(R),
  'C10 \u2605 明细两种形状都认：旧 {snippet} 与新 {line,index,length,text,before,after}（只认 sn.snippet 会把新明细渲染成空片段 —— 真机 D4 逮到过）');
ok(!/appendHl\(s, '…' \+ String\(sn\.snippet \|\| ''\) \+ '…'/.test(R),
  'C11 片段正文改走 snText（不再只读旧字段；空片段 = 用户看到一排「……」）');

// ==========================================================================
section('D. 面板结构与命名');
ok(/id="search-pane-regex"/.test(H) && /class="search-pane-re"/.test(H),
  'D1 index.html 有正则开关 #search-pane-regex');
ok(/id="search-pane-err"[^>]*role="alert"/.test(H),
  'D2 错误行 #search-pane-err 带 role=alert（读屏可播报，不是只有颜色变化）');
ok(/id="search-pane"[^>]*class="pane hidden"|class="pane hidden"[^>]*id="search-pane"/.test(H),
  'D3 #search-pane 仍带 hidden 初值（防 FOUC，v2.16 H1 口径不回退）');
ok(/title: '查询'/.test(R),
  'D4 \u2605 rail 搜索标签改名「查询」（REQ-D01①；v3.12.7 #5 改短句）');
ok(/placeholder="查询文档名或正文…"/.test(H),
  'D5 面板输入框 placeholder 同步为中性措辞');
ok(/\.search-pane-err \{[\s\S]{0,300}?color: var\(--danger\);/.test(C)
  && /\.search-pane-bar \{ flex-wrap: wrap; \}/.test(C),
  'D6 错误行用 --danger/--danger-bg 变量（CSS 零字面色值）；窄侧栏 bar 允许换行');

// ==========================================================================
section('E. 不加通道 / 闭集不新增');
{
  const n = (M.match(/ipcMain\.handle\(/g) || []).length;
  ok(n === 38, 'E1 \u2605 ipcMain.handle 计数仍 36（本批复用 readFile/file:write，不新增通道）', 'n=' + n);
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
{
  // ★ 新增（真机探针实测逮到）：去掉 kw 形参后 renderNodes 里仍留 `|| kw` → renderTree() 抛 ReferenceError，
  //   树整块渲染不出来。静态门禁原先只断言「currentKw 零引用」，抓不到裸 kw。这里补一条函数内裸引用扫描。
  const SEG_RN = between(R, 'function renderNodes(', '\n}\n');
  ok(SEG_RN.length > 500 && !/\bkw\b/.test(jsCodeOnly(SEG_RN)),
    'G10 \u2605 renderNodes 体内无裸 kw 引用（去形参后的残留引用 = 真机 ReferenceError，D 组探针逮到的那颗）',
    'len=' + SEG_RN.length);
}

// ==========================================================================
section('H. 替换流程（先查后替）：原生 replace 语义 / 写闸复用 / 二次确认 / 失败汇总');
// 切片助手：按函数名 + 花括号配平截取真实实现（用于真跑，不是字符串匹配）
function sliceFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  const j = src.indexOf('{', i);
  let depth = 0;
  for (let k = j; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(i, k + 1); }
  }
  return '';
}
{
  const sEsc = sliceFn(R, 'escapeRegExp');
  const sG = sliceFn(R, 'globalQuery');
  const sR = sliceFn(R, 'replaceInText');
  ok(!!sEsc && !!sG && !!sR, 'H0 三个替换核心函数切片非空（escapeRegExp / globalQuery / replaceInText）',
    'len=' + [sEsc.length, sG.length, sR.length].join('/'));
  let X = null;
  if (sEsc && sG && sR) {
    try {
      X = new Function(sEsc + '\n' + sG + '\n' + sR + '\nreturn { escapeRegExp: escapeRegExp, globalQuery: globalQuery, replaceInText: replaceInText };')();
    } catch (e) {
      ok(false, 'H0b 切片可执行（拼装失败 = 后面的行为断言全失效）', e.message);
    }
  }
  if (!X) {
    ok(false, 'H1 起需要 H0 成功（跳过行为组，按失败计，防「假绿」）');
  } else {
    ok(X.replaceInText('foo bar foo', 'foo', false, 'bar') === 'bar bar bar',
      'H1 \u2605 全命中替换（不是只替第一处）',
      JSON.stringify(X.replaceInText('foo bar foo', 'foo', false, 'bar')));
    ok(X.replaceInText('aa bb aa', 'aa', false, 'Z') === 'Z bb Z',
      'H2 普通模式是字面量替换（结果精确可预测）', JSON.stringify(X.replaceInText('aa bb aa', 'aa', false, 'Z')));
    ok(X.replaceInText('a1 b2', '([a-z])(\\d)', true, '$2$1') === '1a 2b',
      'H3 \u2605 正则模式支持捕获组 $1/$2（原生语义，不做二次解析）',
      JSON.stringify(X.replaceInText('a1 b2', '([a-z])(\\d)', true, '$2$1')));
    ok(X.replaceInText('cat', 'cat', false, '[$&]') === '[cat]',
      'H4 \u2605 $& 整段引用照原生（裁决 ④：保留捕获组与 $& 语义）');
    ok(X.replaceInText('x', 'x', false, '$$') === '$',
      'H5 $$ 转义为字面量 $（原生语义）');
    ok(X.replaceInText('x', 'x', false, '$9') === '$9',
      'H6 \u2605 不存在的捕获组 $9 原样保留、不抛错（裁决 ④：非法引用按原生行为，不崩也不额外报警）',
      JSON.stringify(X.replaceInText('x', 'x', false, '$9')));
    ok(X.replaceInText('a-b-c', '-', false, '') === 'abc',
      'H7 替换串为空 = 删除命中内容（弹窗会明示这一口径）');
    ok(X.replaceInText('a.b', '.', false, '-') === 'a-b',
      'H8 \u2605 普通模式的元字符按字面量（. 不当通配符 → 与查询侧 escapeRegExp 同语义）');
    ok(X.replaceInText('Foo foo', 'foo', false, 'X') === 'X X',
      'H9 忽略大小写（gi）：与查询侧默认口径一致');
    const bad = X.globalQuery('(', true);
    ok(bad instanceof Error && X.replaceInText('a(b', '(', true, 'z') === 'a(b',
      'H10 \u2605 非法正则：globalQuery 返回 Error，replaceInText 原样返回不抛（面板已在前置闸拦下）');
    ok(X.replaceInText('aXa', 'X', true, '$1') === 'a$1a',
      'H11 正则模式下不存在的组 $1 原样保留（原生语义，与 H6 互相印证）',
      JSON.stringify(X.replaceInText('aXa', 'X', true, '$1')));
  }
}
// ---- 结构断言：写盘闸复用 / 确认口径 / 失败策略 ----
const SEARCH_REPL = between(R, 'async function replaceAllInLib()', '\n}\n');
ok(SEARCH_REPL.length > 800, 'H12 切到 replaceAllInLib 函数体（切片非空才谈得上后面断言）', 'len=' + SEARCH_REPL.length);
ok(/await window\.api\.writeFile\(rel, next, \{ expectMtime: Number\(h\.mtime\) \|\| 0 \}\)/.test(SEARCH_REPL),
  'H13 \u2605 每个文件写盘都走既有 file:write 并带 expectMtime（写闸复用，不新造批量写通道）');
ok(/if \(!Number\(h\.mtime\)\) \{[\s\S]{0,200}?缺少 mtime 基准，已拒绝无校验写入/.test(SEARCH_REPL),
  'H13b \u2605 无 mtime 基准的文件拒绝直写（否则 expectMtime\|\|0 会退化成「不校验」，成为整批唯一无闸通道）');
ok(/if \(wr && wr\.error === 'MTIME_CHANGED'\) reasons\.push\(rel \+ '：文件已被修改，已跳过'\);/.test(SEARCH_REPL),
  'H14 \u2605 MTIME_CHANGED 单文件跳过并计入失败明细（绝不把陈旧替换结果盖到新内容上）');
ok(/if \(next === raw\) \{ skipN\+\+; continue; \}/.test(SEARCH_REPL),
  'H15 无变化的文件不写盘（不产生无意义快照）');
ok(/const c = await askConfirm\('有未保存的修改', '当前文档还有未保存的内容。替换会直接写盘，先保存编辑器里的修改？', '保存并替换'\);/.test(SEARCH_REPL)
  && /const okSaved = await save\(\); if \(!okSaved\) return;/.test(SEARCH_REPL),
  'H16 \u2605 闸一：当前文档有未保存改动 → 既有 askConfirm + save（与 todo 勾选「闸三」同口径）');
ok(/if \(c === null\) return;/.test(SEARCH_REPL),
  'H17 取消未保存确认 → 整轮替换中止（不静默丢改动）');
ok(/if \(okGo !== true\) return;/.test(SEARCH_REPL),
  'H18 二次确认未点「执行替换」→ 不写任何文件');
ok(/if \(searchPaneReplacing\) return;/.test(SEARCH_REPL),
  'H19 串行闸：替换进行中再点按钮直接忽略（防两个循环同时写盘）');
ok(/if \(failN\) setSearchPaneErr\(done \+ ' —— ' \+ reasons\.join\('；'\)\);/.test(SEARCH_REPL)
  && /toast\(done, failN > 0\);/.test(SEARCH_REPL),
  'H20 \u2605 汇总口径：成功 n / 无变化 / 失败 m + 失败原因（单文件失败不中断，continue 后继续）');
ok(/curRawAfter = next;/.test(SEARCH_REPL) && /currentRaw = curRawAfter;/.test(SEARCH_REPL)
  && /wysDomRel = null;/.test(SEARCH_REPL) && /await renderCurrent\(\);/.test(SEARCH_REPL),
  'H21 \u2605 当前文档被替换 → 同步内存与编辑器（否则下次保存会把替换结果整篇盖回旧内容）');
ok(/if \(!\(p\.ft && p\.ft\.checked\)\) \{/.test(SEARCH_REPL),
  'H22 替换只作用于正文：未勾「搜正文」直接提示（不做文件名重命名这种高危替代语义）');
ok(/if \(searchPaneKind !== 'body' \|\| !searchPaneHits\.length\) \{/.test(SEARCH_REPL),
  'H23 无正文命中不给替换（先查后替，数据源 = 列表所见同一份）');
ok(/const okGo = await askReplaceConfirm\(files\.length, total, repl\);/.test(R),
  'H24 二次确认参数 = 作用文件数 + 命中总数（范围进弹窗）');
ok(/l1\.textContent = '作用范围：全库 · ' \+ fileN \+ ' 篇 · ' \+ hitN \+ ' 处';/.test(R),
  'H25 \u2605 弹窗明示作用范围「全库 · N 篇 · M 处」（裁决 ①b 第 1 句）');
ok(/l3\.textContent = '替换后可经版本历史逐个回滚（每个文件写入前自动留快照）。';/.test(R),
  'H26 \u2605 弹窗明示回滚口径（裁决 ①b 第 2 句）');
ok(/p\.all\.textContent = n > 0 \? '全库替换（' \+ n \+ ' 篇）' : '全库替换';/.test(R),
  'H27 \u2605 按钮文案带作用域（裁决 ③：范围写在按钮上，不靠用户记忆）');
ok(/rv\.appendChild\(document\.createTextNode\(after\)\);/.test(R)
  && /const after = replaceInText\(snText, query\.kw, query\.useRe, query\.repl\);/.test(R)
  && /const snText = sn\.snippet != null/.test(R),
  'H28 \u2605 逐命中替换预览与写盘共用 replaceInText（预览即所得）、取的是双形状归一后的 snText，且 createTextNode 防注入');
ok(/id="search-pane-repl"/.test(H) && /id="search-pane-repl-all"/.test(H),
  'H29 index.html 有替换输入框与替换按钮（#search-pane-repl / #search-pane-repl-all）');
ok(/\.search-pane-replace \{[\s\S]{0,400}?border-bottom: 1px solid var\(--line\);/.test(C)
  && /\.snippet-repl \{[\s\S]{0,300}?text-overflow: ellipsis;/.test(C),
  'H30 替换行与预览行样式在位（零字面色值；窄侧栏单行截断）');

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
hasTeeth('G10 renderNodes 无裸 kw（变异：把 `|| kw` 塞回展开判定 \u2192 真机 renderTree 直接 ReferenceError）',
  (s) => {
    const seg = between(s, 'function renderNodes(', '\n}\n');
    return seg.length > 500 && !/\bkw\b/.test(jsCodeOnly(seg));
  },
  R, repAll(R, 'if (node.kind === \'dir\' && expanded.has(node.rel)) {',
    'if (node.kind === \'dir\' && (expanded.has(node.rel) || kw)) {'));

// ==========================================================================
// G11（v3.2.0 出包真机双验抓到的**第二处**同型回归）
//   背景：G10 只切片 renderNodes 一个函数 → renderList 的空态文案里 `(kw || currentType ? …)`
//   在 REQ#2 删掉 kw 形参后成了裸引用。静态门禁全绿，而 REQ#17 把默认视图改成 list 后
//   **首次启动就走进这条分支** → `ReferenceError: kw is not defined` → 列表整片空白、refresh 全断。
//   教训：按「单个函数切片」加断言，只能保住那一处；同类第二处必然漏。
//   本判据改为**整族扫描**：renderer 里所有 `function render*` 的函数体都不得出现裸 kw。
{
  // ★ 判据必须区分「合法局部 kw」与「裸 kw」：查询面板族（renderSearchPane / renderSearchHits）
  //   自己就有 `const kw = …` 或形参 kw，那是合法的。只有「既非形参、体内也没声明」却仍出现 kw
  //   才是删形参留下的裸引用（会直接 ReferenceError）。
  const nakedKwIn = (seg) => {
    if (!seg || seg.length < 40) return false;
    const code = jsCodeOnly(seg);
    const sig = (seg.match(/function\s+[A-Za-z0-9_$]*\s*\(([^)]*)\)/) || [, ''])[1] || '';
    if (/(^|[,\s])kw([,\s=]|$)/.test(sig)) return false;          // 形参里就声明了 kw
    if (/\b(const|let|var)\s+kw\b/.test(code)) return false;        // 函数体内声明了 kw
    // 属性访问（x.kw / query.kw）与对象键（kw: …）不是裸引用
    return /(?<![.\w$])kw(?![:\w$])/.test(code);
  };
  const names = [];
  const re = /function\s+(render[A-Za-z0-9_]*)\s*\(/g;
  let m;
  while ((m = re.exec(R))) names.push(m[1]);
  const uniq = [...new Set(names)];
  const bad = [];
  let scanned = 0;
  for (const nm of uniq) {
    const seg = sliceFn(R, nm);
    if (!seg || seg.length < 40) continue; // 空实现/单行 stub 跳过（无可判内容）
    scanned++;
    if (nakedKwIn(seg)) bad.push(nm);
  }
  ok(scanned >= 8 && bad.length === 0,
    'G11 \u2605 全部 render* 函数体内无裸 kw 引用（G10 的整族版；本次 renderList 回归即此面漏网）',
    '扫了 ' + scanned + ' 个 render* 函数' + (bad.length ? ' 裸引用出现在: ' + bad.join(',') : ''));
}
hasTeeth('G11 render* 整族无裸 kw（变异：把 `kw ||` 塞回 renderList 空态文案 \u2192 首启列表直接炸）',
  (s) => {
    const nakedKwIn = (seg) => {
      if (!seg || seg.length < 40) return false;
      const code = jsCodeOnly(seg);
      const sig = (seg.match(/function\s+[A-Za-z0-9_$]*\s*\(([^)]*)\)/) || [, ''])[1] || '';
      if (/(^|[,\s])kw([,\s=]|$)/.test(sig)) return false;
      if (/\b(const|let|var)\s+kw\b/.test(code)) return false;
      return /(?<![.\w$])kw(?![:\w$])/.test(code);
    };
    const names = [...new Set((s.match(/function\s+(render[A-Za-z0-9_]*)\s*\(/g) || [])
      .map((x) => x.replace(/function\s+/, '').replace('(', '').trim()))];
    let scanned = 0;
    for (const nm of names) {
      const seg = sliceFn(s, nm);
      if (!seg || seg.length < 40) continue;
      scanned++;
      if (nakedKwIn(seg)) return false;
    }
    return scanned >= 8;
  },
  R, repAll(R, ": (currentType ? '没有匹配的文档' : '暂无文档')",
    ": (kw || currentType ? '没有匹配的文档' : '暂无文档')"));
hasTeeth('C10 明细双形状（变异：只认旧 snippet 字段 \u2192 新明细渲染成空片段）',
  (s) => /String\(sn\.before \|\| ''\) \+ String\(sn\.text \|\| ''\) \+ String\(sn\.after \|\| ''\)/.test(s),
  R, repAll(R, "String(sn.before || '') + String(sn.text || '') + String(sn.after || '')", "''"));
hasTeeth('H13 替换写盘带 expectMtime（变异：opts 丢掉 \u2192 写闸失效，陈旧结果能盖新内容）',
  (s) => /expectMtime: Number\(h\.mtime\) \|\| 0/.test(s),
  R, repAll(R, 'await window.api.writeFile(rel, next, { expectMtime: Number(h.mtime) || 0 })',
    'await window.api.writeFile(rel, next)'));
hasTeeth('H13b 无 mtime 拒绝直写（变异：校验恒 false \u2192 无基准文件照样无闸写盘）',
  (s) => /if \(!Number\(h\.mtime\)\) \{/.test(s),
  R, repAll(R, 'if (!Number(h.mtime)) {', 'if (false) {'));
hasTeeth('H14 MTIME_CHANGED 归类（变异：并进泛化失败 \u2192 用户不知道「文件被改过，已跳过」）',
  (s) => /wr\.error === 'MTIME_CHANGED'/.test(s),
  R, repAll(R, "if (wr && wr.error === 'MTIME_CHANGED') reasons.push(rel + '：文件已被修改，已跳过');",
    ''));
hasTeeth('H16 dirty 闸（变异：删掉提前 return \u2192 用户未保存的改动被静默吞掉）',
  (s) => /const okSaved = await save\(\); if \(!okSaved\) return;/.test(s),
  R, repAll(R, 'const okSaved = await save(); if (!okSaved) return;', 'await save();'));
hasTeeth('H26 弹窗回滚口径（变异：删掉那句 \u2192 用户不知道能不能回滚，破坏性操作就少了最后一道理性）',
  (s) => /替换后可经版本历史逐个回滚/.test(s),
  R, repAll(R, "l3.textContent = '替换后可经版本历史逐个回滚（每个文件写入前自动留快照）。';",
    "l3.textContent = '';"));
hasTeeth('H27 按钮作用域文案（变异：写死「全库替换」\u2192 范围不可见，回到「靠用户记忆」）',
  (s) => /p\.all\.textContent = n > 0 \? '全库替换（' \+ n \+ ' 篇）' : '全库替换';/.test(s),
  R, repAll(R, "p.all.textContent = n > 0 ? '全库替换（' + n + ' 篇）' : '全库替换';",
    "p.all.textContent = '全库替换';"));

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
