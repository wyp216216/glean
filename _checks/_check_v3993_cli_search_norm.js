#!/usr/bin/env node
/**
 * v3.99.4 专项门禁：需求池 #18 第三小步 —— CLI/MCP searchDocs 检索归一化。
 * 只验证工具出口；名称搜索 compileQuery（正则语义）不在本轮范围。
 * 红线：匹配键复用 search/index.js normForMatch；rel/snippet/lineText 回显原文；
 *       文件名命中仍不带伪行号；工具面/参数/JSON 信封不扩。
 * 牙：query 接线 / rel 接线 / 原文边界表各一条真跑变异。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const Module = require('module');
const ROOT = path.join(__dirname, '..');
const TOOLS = path.join(ROOT, 'tools', 'glean-tools.js');
const SRC = fs.readFileSync(TOOLS, 'utf8').replace(/\r\n/g, '\n');
const PKG = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
const CONF = fs.readFileSync(path.join(ROOT, 'tauri-poc/src-tauri/tauri.conf.json'), 'utf8');
let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '（' + extra + '）' : '')); }
}
function section(t) { console.log('\n== ' + t); }
function loadTools(src, libPath) {
  const m = new Module(TOOLS, module);
  m.filename = TOOLS;
  m.paths = Module._nodeModulePaths(path.dirname(TOOLS));
  m._compile(src, TOOLS);
  return m.exports.createGleanTools({ activeLib: () => ({ path: libPath, id: 'v3993' }), settings: {}, diag: () => {} });
}
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）', 'pristine=' + a + ' mutated=' + b);
}

section('A 静态接线与边界');
ok(SRC.includes("const k = searchStore.normForMatch(String(kw || '').trim());"), 'A1 查询键复用 searchStore.normForMatch');
ok(SRC.includes('const nameHit = searchStore.normForMatch(d.rel).includes(k);'), 'A2 文件名匹配键复用同一真源');
ok(SRC.includes('const norm = searchStore.normForMatch(raw);'), 'A3 正文匹配键复用同一真源');
ok(/function normRawOffsets\(raw\)/.test(SRC) && /offsets\.length === searchStore\.normForMatch\(text\)\.length \+ 1/.test(SRC), 'A4 原文边界表带整串一致性守卫');
ok(!/const lower = raw\.toLowerCase\(\);/.test(SRC), 'A5 searchDocs 旧正文裸小写已退役（负向）');
ok(!/const k = String\(kw \|\| ''\)\.trim\(\)\.toLowerCase\(\);/.test(SRC), 'A6 searchDocs 旧查询裸小写已退役（负向）');
ok(SRC.includes('snippet = lineText;') && SRC.includes('lineText = raw.split'), 'A7 边界失效退回归栏原文，不回显归一化串');
ok(SRC.includes('if (lineNo) { hitItem.line = lineNo; hitItem.lineText = lineText; }'), 'A8 行号/行文本信封回填保持');
ok(SRC.includes("case 'search_notes':") && SRC.includes('searchDocs(args.query, !!args.fulltext)'), 'A9 MCP search_notes 仍走同一 searchDocs');

section('B 临时库端到端：GUI 同表 + 原文回显');
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3993-'));
try {
  fs.writeFileSync(path.join(root, 'ＡＢＣ笔记.md'), '# 标题\n\n第一行。\n正文有 ＸＹＺ 和 café。\n');
  fs.writeFileSync(path.join(root, '扩展名.md'), '前文 Straße 后文\n');
  fs.writeFileSync(path.join(root, '连字.md'), '前文 oﬃce 后文\n');
  fs.writeFileSync(path.join(root, '普通.md'), 'abc 普通内容。\n');
  const gt = loadTools(SRC, root);
  const name = gt.searchDocs('abc', false);
  const nameFull = name.find((h) => h.rel === 'ＡＢＣ笔记.md');
  ok(name.length === 2 && !!nameFull, 'B1 半角查询命中全角文件名，rel 回显原文', JSON.stringify(name));
  ok(!!nameFull && !nameFull.line && !nameFull.lineText, 'B2 纯文件名命中不带伪行号');
  const body = gt.searchDocs('xyz', true);
  ok(body.length === 1 && body[0].line === 4, 'B3 正文全角命中行号走原文坐标', JSON.stringify(body));
  ok(body[0] && body[0].lineText === '正文有 ＸＹＺ 和 café。', 'B4 lineText 精确回显原文', JSON.stringify(body[0] && body[0].lineText));
  ok(body[0] && body[0].snippet.includes('ＸＹＺ'), 'B5 snippet 含原文全角，不回写归一化文本');
  const cafe = gt.searchDocs('cafe', true);
  ok(cafe.length === 1 && cafe[0].lineText.includes('café'), 'B6 无音标查询命中 café，行文本保留 é');
  const sharp = gt.searchDocs('strasse', true);
  const sh = sharp.find((h) => h.rel === '扩展名.md');
  ok(!!sh && sh.lineText === '前文 Straße 后文' && sh.snippet.includes('Straße'), 'B7 ß→ss 长度变化仍切原文，不截错字', JSON.stringify(sh));
  const lig = gt.searchDocs('office', true);
  const li = lig.find((h) => h.rel === '连字.md');
  ok(!!li && li.lineText === '前文 oﬃce 后文' && li.snippet.includes('oﬃce'), 'B8 ﬃ→ffi 扩展仍切原文', JSON.stringify(li));
  const full = gt.searchDocs('ＡＢＣ', true).find((h) => h.rel === '普通.md');
  ok(!!full && full.lineText === 'abc 普通内容。', 'B9 全角查询命中半角正文（双向）');
  ok(gt.searchDocs('  ', true).length === 0, 'B10 空查询仍返回空表');
  ok(gt.searchDocs('读书', true).length === 0, 'B11 中文旧行为不回退');
  const mcp = gt.callTool('search_notes', { query: 'xyz', fulltext: true });
  const text = mcp.content && mcp.content[0] && mcp.content[0].text || '';
  ok(text.includes('ＡＢＣ笔记.md') && text.includes('ＸＹＺ'), 'B12 MCP 文本输出保留原文件名与原文');
  const keys = Object.keys(body[0]).sort();
  ok(JSON.stringify(keys) === JSON.stringify(['line', 'lineText', 'mtime', 'rel', 'snippet']), 'B13 JSON 信封字段全集不变', JSON.stringify(keys));
} finally { fs.rmSync(root, { recursive: true, force: true }); }

section('C 有牙变异（真实模块编译，不写生产文件）');
const fx = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3993-tooth-'));
try {
  fs.writeFileSync(path.join(fx, 'ＡＢＣ.md'), '正文 ＸＹＺ\n');
  const pred = (src) => {
    const g = loadTools(src, fx);
    const h = g.searchDocs('ＸＹＺ', true)[0];
    return !!h && h.lineText === '正文 ＸＹＺ';
  };
  hasTeeth('查询键接线', pred, SRC, SRC.replace("const k = searchStore.normForMatch(String(kw || '').trim());", "const k = String(kw || '').trim().toLowerCase();"));
  hasTeeth('文件名键接线', (src) => loadTools(src, fx).searchDocs('abc', false).length === 1, SRC,
    SRC.replace('const nameHit = searchStore.normForMatch(d.rel).includes(k);', 'const nameHit = d.rel.toLowerCase().includes(k);'));
  fs.writeFileSync(path.join(fx, 'ＡＢＣ.md'), '第一行\n正文 ＸＹＺ\n第三行\n');
  hasTeeth('原文边界表', (src) => {
    const g = loadTools(src, fx);
    const h = g.searchDocs('xyz', true)[0];
    return !!h && h.snippet === '第一行 正文 ＸＹＺ 第三行 ';
  }, SRC, SRC.replace('const offsets = normRawOffsets(raw);', 'const offsets = null;'));
} finally { fs.rmSync(fx, { recursive: true, force: true }); }

section('D 版本双源');
ok(/"version":\s*"3\.99\.4"/.test(PKG), 'D1 package.json 3.99.4');
ok(/"version":\s*"3\.99\.4"/.test(CONF), 'D2 tauri.conf.json 3.99.4');
console.log('\n============================================');
console.log('v3.99.4 CLI/MCP 检索归一化门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
