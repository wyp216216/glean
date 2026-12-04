#!/usr/bin/env node
/**
 * v3.99.2 门禁：需求池 #18 第二小步 —— 检索归一化接相关度检索双端
 * 背景：v3.99.1 只接了 Ctrl+K（renderer.js normForMatch）；本轮把同一函数接到
 *   相关度检索 JS 侧（search/index.js：tokenize / readDoc 匹配键 / 标题路径）与
 *   Rust 侧（search_ranked.rs norm_for_match，unicode-normalization NFKD ≡ JS NFKC→NFD）。
 *   名称搜索（compileQuery 正则）与 CLI/MCP glean-tools.js 留第三小步（正则语义红线②）。
 * 红线：① 只作用于匹配键，回显 / 行号 / snippet 真源走原文（raw/norm 长度等时切原文，
 *        不等退回归一化串——JS 按 UTF-16 码元、Rust 按 chars().count()，BMP 内同口径）；
 *      ② 正则查询不走归一化（本轮未接）；
 *      ③ 双端同表同语义（本门禁钉 Rust 查表 10 键 + NFKD 链 + 牙）。
 * 牙：每条谓词做变异自证（pristine=true / mutated=false）。
 * 另：v3.99.1 门禁 D3/D4「双端未接」断言随本轮重基线（改判「已接、由本门禁钉」）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const SI = read('search/index.js');
const RS = read('tauri-poc/src-tauri/src/search_ranked.rs');
const CT = read('tauri-poc/src-tauri/Cargo.toml');
const CL = read('tauri-poc/src-tauri/Cargo.lock');
const R = read('renderer.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');
const BRIDGE = read('tauri-poc/frontend/bridge.js');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  \u2717 ' + label); }
}
function section(t) { console.log('\n== ' + t); }
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}

/* 抽 renderer.js cmdK 区块里的 normForMatch（GUI 真源，v3991 门禁同款切片） */
function cmdBlock(src) {
  const m = src.match(/\/\* V351_CMDK_CONTENT_BEGIN \*\/([\s\S]*?)\/\* V351_CMDK_CONTENT_END \*\//);
  return m ? m[1] : '';
}
const BLK = cmdBlock(R);
const mkApi = (code) => new Function(
  'flatFiles', 'recentList', 'openFile', 'activeLibId',
  code + '\n;return { normForMatch: normForMatch };'
);

section('A search/index.js 静态对表');
ok(/function normForMatch\(s\) \{/.test(SI), 'A1 normForMatch Node 侧副本在场');
ok(/const MATCH_FOLD_MAP = \{/.test(SI), 'A2 MATCH_FOLD_MAP 查表在场');
ok(/\.normalize\('NFKC'\)/.test(SI) && /\.normalize\('NFD'\)\.replace\(\/\[\\u0300-\\u036f\]\/g, ''\)\.normalize\('NFC'\)/.test(SI),
  'A3 NFKC→NFD→去组合记号→NFC 链在场');
ok(/    part = normForMatch\(part\);/.test(SI), 'A4 ★ tokenize 词项走 normForMatch（接线）');
ok(!/\.trim\(\)\.toLowerCase\(\);/.test(SI), 'A5 tokenize 旧裸 toLowerCase 已退役（负向断言）');
ok(/\{ mtime, size, raw, norm \}/.test(SI), 'A6 readDoc 缓存存 {raw, norm} 归一化匹配键');
ok(/const occ = occurrences\(norm, t, MAX_POS_PER_TERM\);/.test(SI), 'A7 ★ 正文匹配 occurrences(norm, …)');
ok(/const titleLower = normForMatch\(d\.title\);/.test(SI) && /const pathLower = normForMatch\(d\.rel\);/.test(SI),
  'A8 ★ 标题/路径匹配键走 normForMatch');
ok(/const sliceSrc = \(r\.raw && r\.raw\.length === r\.norm\.length\) \? r\.raw : r\.norm;/.test(SI),
  'A9 sliceSrc raw/norm 长度比较回退纪律在场');
ok(!/r\.lower/.test(SI), 'A10 旧 r.lower 全退役（负向断言）');
ok(/const synN = normForMatch\(syn\);/.test(SI) && /len: nearLen,/.test(SI),
  'A11 近义扩展命中长度用归一化 synN.length');

section('B 行为真跑：search/index.js normForMatch（require 真模块）');
{
  const SIR = require(path.join(ROOT, 'search', 'index.js'));
  const N = SIR.normForMatch;
  ok(N('ＡＢＣ１２３（测试）') === 'abc123(测试)', 'B1 全角字母数字括号折半', N('ＡＢＣ１２３（测试）'));
  ok(N('Café Ø ß Æ') === 'cafe o ss ae', 'B2 音标折叠 + 特殊字母查表', N('Café Ø ß Æ'));
  ok(N('hello') === 'hello', 'B3 ASCII 恒等不回退');
  ok(N('读书笔记') === '读书笔记', 'B4 中文原样保留');
  ok(Array.isArray(SIR.tokenize('ＡＢＣ café')) && SIR.tokenize('ＡＢＣ café').join('|') === 'abc|cafe',
    'B5 ★ tokenize 输出归一化词项', SIR.tokenize('ＡＢＣ café').join('|'));
}

section('C 相关度端到端：临时库真跑 ranked()');
{
  const os = require('os');
  const SIR = require(path.join(ROOT, 'search', 'index.js'));
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3992-'));
  fs.writeFileSync(path.join(root, '2026-12-01_全角测试.md'), '# ＡＢＣ 计划\n\n全文里有 ＸＹＺ 和 café 字样。\n');
  fs.writeFileSync(path.join(root, '2026-12-02_普通.md'), '# 普通\n\nabc 普通内容。\n');
  fs.writeFileSync(path.join(root, '2026-12-03_杂记.md'), '# 杂记\n\ntodo 记一条。\n');
  const clean = () => { try { fs.rmSync(root, { recursive: true, force: true }); } catch {} };

  try {
    const h1 = SIR.ranked(root, { kw: 'abc' });
    ok(h1.length === 2, 'C1 ★ 半角查询 abc 命中全角 ＡＢＣ 文档（归一化主场景）',
      JSON.stringify(h1.map((h) => h.file)));
    const h2 = SIR.ranked(root, { kw: 'cafe' });
    ok(h2.length === 1 && h2[0].file === '2026-12-01_全角测试.md', 'C2 ★ 无音标查询命中 café 文档',
      JSON.stringify(h2.map((h) => h.file)));
    const h3 = SIR.ranked(root, { kw: 'xyz' });
    ok(h3.length === 1 && String(h3[0].snippet).indexOf('ＸＹＺ') >= 0,
      'C3 ★★★ snippet 回显原文全角（红线①：归一化绝不改写回显）',
      JSON.stringify(h3[0] && h3[0].snippet));
    ok(h3.length === 1 && h3[0].snippets[0] && h3[0].snippets[0].line === 2,
      'C4 行号定位走原文坐标（ＸＹＺ 在第 2 行）',
      h3[0] && h3[0].snippets[0] && h3[0].snippets[0].line);
    const h4 = SIR.ranked(root, { kw: 'ＡＢＣ' });
    ok(h4.length === 2, 'C5 ★ 全角查询命中半角 abc 文档（双向）', JSON.stringify(h4.map((h) => h.file)));
    const h5 = SIR.ranked(root, { kw: '待办' });
    ok(h5.length === 1 && h5[0].termHits[0] && h5[0].termHits[0].near === true,
      'C6 近义扩展通路不回退（待办→todo near 命中）', JSON.stringify(h5.map((h) => h.file)));
    const keys = ['file', 'title', 'date', 'mtime', 'snippet', 'matchCount', 'snippets', 'truncated', 'score', 'matched', 'nearMatched', 'termTotal', 'termHits'];
    const got = h1[0] ? Object.keys(h1[0]).sort() : [];
    ok(JSON.stringify(got) === JSON.stringify(keys.slice().sort()),
      'C7 信封字段全集不变（契约红线）', JSON.stringify(got));
    const h6 = SIR.ranked(root, { kw: '普通' });
    ok(h6.length === 1 && h6[0].matchCount === 2, 'C8 纯 ASCII/中文旧行为不回退',
      h6[0] && h6[0].matchCount);
  } finally { clean(); }
}

section('D 双源行为对表：renderer.js 真源 ↔ search/index.js 副本');
{
  const SIR = require(path.join(ROOT, 'search', 'index.js'));
  const api = mkApi(BLK)([], () => [], () => {}, 'L1');
  const NGUI = api.normForMatch, NNODE = SIR.normForMatch;
  const vectors = ['ＡＢＣ１２３（测试）', 'Ｈｅｌｌｏ　Ｗｏｒｌｄ', 'Café Ø ß Æ Œ', 'naïve', 'STRASSE', 'hello', '读书笔记', 'co-op', 'ＸＹＺ'];
  let allEq = true; const bad = [];
  for (const v of vectors) {
    const a = NGUI(v), b = NNODE(v);
    if (a !== b) { allEq = false; bad.push(v + ':' + a + '!=' + b); }
  }
  ok(BLK.length > 2000 && allEq, 'D1 ★★ GUI 真源与 Node 副本 ' + vectors.length + ' 向量逐项相等', bad.join(' | '));
}

section('E Rust 端同表同语义（静态 + 对表）');
ok(/unicode-normalization = "0\.1"/.test(CT), 'E1 Cargo.toml unicode-normalization 依赖在场');
ok(/v3\.99\.2 检索归一化/.test(CT), 'E2 依赖注释带版本出处');
ok(CL.includes('unicode-normalization'), 'E3 Cargo.lock 已同步（lockfile 入库纪律）');
ok(/fn norm_for_match\(s: &str\) -> String \{/.test(RS), 'E4 norm_for_match 在场');
ok(/\.nfkd\(\)/.test(RS) && /\.nfc\(\)/.test(RS) && /\.to_lowercase\(\)/.test(RS),
  'E5 ★ NFKD→去组合→NFC→小写链在场（NFKD ≡ JS NFKC→NFD）');
ok(/\.filter\(\|c\| !\('\\u\{0300\}'\.\.='\\u\{036f\}'\)\.contains\(c\)\)/.test(RS),
  'E6 去 U+0300..=U+036F 组合记号过滤在场');
{
  const TABLE = ['ø', 'ł', 'đ', 'ð', 'ħ', 'ı', 'ß', 'æ', 'œ', 'þ'];
  const missing = TABLE.filter((k) => !RS.includes("'" + k + "' =>"));
  ok(missing.length === 0, 'E7 ★★ Rust 查表 10 键全中（与 JS MATCH_FOLD_MAP 同表）', missing.join(','));
}
ok(/let folded = norm_for_match\(/.test(RS), 'E8 ★ tokenize 词项走 norm_for_match');
ok(!/\.to_lowercase\(\);/.test(RS.split('fn tokenize')[1] ? RS.split('fn tokenize')[1].split('\n}\n')[0] : ''),
  'E9 tokenize 内旧裸 to_lowercase 已退役（负向断言）');
ok(/let norm = norm_for_match\(&raw\);/.test(RS), 'E10 正文匹配键 norm_for_match(&raw)');
ok(/let title_lower = norm_for_match\(&d\.title\);/.test(RS) && /let path_lower = norm_for_match\(&d\.rel\);/.test(RS),
  'E11 ★ 标题/路径匹配键走 norm_for_match');
ok(/occurrences\(&norm, t, MAX_POS_PER_TERM\)/.test(RS), 'E12 正文匹配 occurrences(&norm, …)');
ok(/r\.raw\.chars\(\)\.count\(\) == r\.norm\.chars\(\)\.count\(\)/.test(RS),
  'E13 ★ sliceSrc 按字符数比较（=JS UTF-16 码元口径；字节比较会让 Rust 永远退回 norm，双端体感分叉）');
ok(!/r\.raw\.len\(\) == r\.norm\.len\(\)/.test(RS), 'E14 旧字节长度比较已退役（负向断言）');
ok(/norm: String,/.test(RS), 'E15 Row 字段 norm 在场');
ok(!/let lower = raw\.to_lowercase\(\);/.test(RS), 'E16 旧 raw.to_lowercase() 匹配键已退役（负向断言）');

section('F 有牙变异自证');
{
  // 牙 1：tokenize 回退裸 toLowerCase → 全角查询词不再折半（'ＡＢＣ'.toLowerCase() = 'ａｂｃ' 仍全角）
  const m1 = SI.replace('part = normForMatch(part);', 'part = part.toLowerCase();');
  hasTeeth('JS tokenize 接线', (src) => {
    delete require.cache[require.resolve(path.join(ROOT, 'search', 'index.js'))];
    const tmp = path.join(ROOT, 'search', 'index.js');
    const orig = fs.readFileSync(tmp, 'utf8');
    try {
      fs.writeFileSync(tmp, src);
      delete require.cache[require.resolve(tmp)];
      return require(tmp).tokenize('ＡＢＣ').join('|') === 'abc';
    } finally { fs.writeFileSync(tmp, orig); delete require.cache[require.resolve(tmp)]; }
  }, SI, m1);
  // 牙 2：查表 ß 映射砍掉 → B2 翻红
  const m2 = SI.replace("'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'þ': 'th'", "'ß': 'ß', 'æ': 'ae', 'œ': 'oe', 'þ': 'th'");
  hasTeeth('JS 查表', (src) => {
    delete require.cache[require.resolve(path.join(ROOT, 'search', 'index.js'))];
    const tmp = path.join(ROOT, 'search', 'index.js');
    const orig = fs.readFileSync(tmp, 'utf8');
    try {
      fs.writeFileSync(tmp, src);
      delete require.cache[require.resolve(tmp)];
      return require(tmp).normForMatch('ß') === 'ss';
    } finally { fs.writeFileSync(tmp, orig); delete require.cache[require.resolve(tmp)]; }
  }, SI, m2);
  // 牙 3：sliceSrc 恒退回归一化串 → C3 原文回显翻红
  const m3 = SI.replace(
    'const sliceSrc = (r.raw && r.raw.length === r.norm.length) ? r.raw : r.norm;',
    'const sliceSrc = r.norm;');
  hasTeeth('JS sliceSrc 原文回显', (src) => {
    delete require.cache[require.resolve(path.join(ROOT, 'search', 'index.js'))];
    const tmp = path.join(ROOT, 'search', 'index.js');
    const orig = fs.readFileSync(tmp, 'utf8');
    try {
      fs.writeFileSync(tmp, src);
      delete require.cache[require.resolve(tmp)];
      const M = require(tmp);
      const os = require('os');
      const root = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3992s-'));
      fs.writeFileSync(path.join(root, 'a.md'), '全文里有 ＸＹＺ 字样\n');
      const h = M.ranked(root, { kw: 'xyz' });
      fs.rmSync(root, { recursive: true, force: true });
      return h.length === 1 && String(h[0].snippet).indexOf('ＸＹＺ') >= 0;
    } finally { fs.writeFileSync(tmp, orig); delete require.cache[require.resolve(tmp)]; }
  }, SI, m3);
  // 牙 4：Rust NFKD 链砍掉（静态谓词）
  const m4 = RS.replace('        .nfkd()\n', '');
  hasTeeth('Rust NFKD 链', (src) => /\.nfkd\(\)/.test(src), RS, m4);
  // 牙 5：Rust 查表砍 ß 映射（静态谓词）
  const m5 = RS.replace("            'ß' => out.push_str(\"ss\"),", "            'ß' => out.push('ß'),");
  hasTeeth('Rust 查表 ß', (src) => src.includes("'ß' => out.push_str(\"ss\"),"), RS, m5);
  // 牙 6：Rust 字符数比较退回字节比较（静态谓词，E13 翻红）
  const m6 = RS.replace('r.raw.chars().count() == r.norm.chars().count()', 'r.raw.len() == r.norm.len()');
  hasTeeth('Rust sliceSrc 字符数比较', (src) => /r\.raw\.chars\(\)\.count\(\) == r\.norm\.chars\(\)\.count\(\)/.test(src), RS, m6);
}

section('G 版本双源 3.99.2');
ok(/"version":\s*"3\.99\.2"/.test(PKG), 'G1 package.json 3.99.2');
ok(/"version":\s*"3\.99\.2"/.test(CONF), 'G2 tauri.conf.json 3.99.2（双真源一致）');
hasTeeth('G2 版本钉', (s) => /"version":\s*"3\.99\.2"/.test(s), CONF, CONF.replace('"version": "3.99.2"', '"version": "3.99.1"'));
ok(/3\.99\.2/.test(BRIDGE), 'G3 bridge.js 版本占位由 copy-frontend 注入 3.99.2');

console.log('\n============================================');
console.log('v3.99.2 检索归一化双端门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
