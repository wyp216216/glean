#!/usr/bin/env node
/**
 * v3.99.4 门禁：需求池 #18 第四小步 —— 名称搜索字面模式归一化（compileQuery 路径收尾）
 * 背景：#18 前三小步已接 Ctrl+K（v3.99.1）/ 相关度双端（v3.99.2）/ CLI/MCP（v3.99.3），
 *   只剩 GUI 搜索面板「文档名/路径查询」仍走 escapeRegExp(kw) + 'i' 正则原文匹配。
 * 修法：renderer.js 新增纯入口 nameSearchFilter(q, kw, useRe, files)——字面模式双侧 normForMatch
 *   后 includes（与 CLI searchDocs 同表同口径，normForMatch 含 toLowerCase，子串语义 ≡ 原 'i' 正则）；
 *   正则模式不接（归一化会改写正则源文本，字符类/量词意图被破坏，红线②）。
 * 红线：① 空归一化查询（纯组合音标被去记号后为空）不命中——对齐 CLI `if (!k) return []` 守卫；
 *      ② 高亮仍走原文正则 appendHl（归一化命中但原文不命中时无色块，列表照常显示，诚实边界）；
 *      ③ 复用 normForMatch 真源，不在名称过滤里复制折叠表。
 * 牙：每条谓词变异自证（pristine=true / mutated=false）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const R = read('renderer.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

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

/* 抽名称过滤区块：从 v3.99.4 注释头到 renderSearchPane 定义前，new Function 真跑生产代码本身 */
function nameBlock(src) {
  const a = src.indexOf('// v3.99.4（需求池 #18 第四小步）');
  const b = src.indexOf('function renderSearchPane()');
  return (a >= 0 && b > a) ? src.slice(a, b) : '';
}
const BLK = nameBlock(R);
ok(BLK.length > 400, 'A0 nameSearchFilter 区块可切片', 'len=' + BLK.length);
/* normForMatch 真源从 18087 注释块切（v3991 门禁 D5 已钉其存在） */
function normBlock(src) {
  const a = src.indexOf('const MATCH_FOLD_MAP = {');
  const b = src.indexOf('function cmdFuzzyScore');
  return (a >= 0 && b > a) ? src.slice(a, b) : '';
}
const NBLK = normBlock(R);
ok(NBLK.indexOf('function normForMatch') >= 0, 'A0b normForMatch 真源可切片');

const mkApi = () => new Function(
  NBLK + '\n' + BLK + '\n;return { nameSearchFilter: nameSearchFilter, normForMatch: normForMatch };'
)();
const FILES = [
  { title: 'Alpha Report', rel: 'alpha-report.md', mtime: 1 },
  { title: 'Café Notes', rel: 'notes/cafe-notes.md', mtime: 2 },
  { title: 'Straße Plan', rel: 'straße-plan.md', mtime: 3 },
  { title: 'Ｒｅｐｏｒｔ 卡', rel: 'rep-card.md', mtime: 5 },
  { title: '读书笔记', rel: 'dailies/读书笔记.md', mtime: 4 },
];

section('A 现场对表（静态）');
ok(/function nameSearchFilter\(q, kw, useRe, files\) \{/.test(R), 'A1 nameSearchFilter 纯入口在场');
ok(/nameSearchFilter\(q, kw, useRe, flatFiles\)/.test(R), 'A2 ★ renderSearchPane 接线（q/kw/useRe/flatFiles 四参原样）');
ok(!/flatFiles\.filter\(\(f\) => q\.test\(String\(f\.title/.test(R), 'A3 旧内联 q.test(title||rel) 过滤已退役（负向）');
ok(/appendHl\(t, h\.title \|\| h\.file, query\.kw, query\.useRe\)/.test(R), 'A4 高亮仍走原文 appendHl（红线② 诚实边界不动）');
ok(!/MATCH_FOLD_MAP = \{/.test(BLK), 'A5 过滤块内不复制折叠表（复用 normForMatch 真源）');
ok(/!!nq && \(normForMatch\(t\)\.includes\(nq\) \|\| normForMatch\(r\)\.includes\(nq\)\)/.test(R),
  'A6 ★ 字面模式双侧归一化 + 空查询守卫在场');
ok(/return q\.test\(t\) \|\| q\.test\(r\);/.test(R), 'A7 正则分支原文 q.test 原样保留');
{
  const S = read('tools/glean-tools.js');
  ok(/normForMatch\(d\.rel\)\.includes\(k\)/.test(S), 'A8 CLI searchDocs 名称命中同口径在场（对表锚）');
}

section('B 行为真跑：字面模式归一化命中');
{
  const api = mkApi();
  const F = api.nameSearchFilter;
  const N = api.normForMatch;
  const lit = (kw) => F(null, kw, false, FILES).map((f) => f.title);
  ok(lit('Ａｌｐｈａ').join(',') === 'Alpha Report', 'B1 ★ 全角查询命中半角标题（旧版 escapeRegExp+i 必不命中）', JSON.stringify(lit('Ａｌｐｈａ')));
  ok(lit('cafe').join(',') === 'Café Notes', 'B2 ★ 无音标查询命中带音标标题（title 与 rel 双侧）');
  ok(lit('café').join(',') === 'Café Notes', 'B3 反向：带音标查询命中（双侧同表对称）');
  ok(lit('strasse').join(',') === 'Straße Plan', 'B4 ★ ß→ss 查表命中标题');
  ok(lit('cafe-notes').join(',') === 'Café Notes', 'B5 rel 路径侧归一化命中（rel 侧 includes）');
  ok(lit('读书').join(',') === '读书笔记', 'B6 中文原样不误伤');
  ok(lit('REPORT').includes('Alpha Report'), 'B7 大小写不敏感语义保留（≡ 原 i 标志）');
  ok(lit('\u0301').length === 0, 'B8 ★ 空归一化查询（纯组合音标去记号后为空）不命中——空守卫');
  ok(lit('zzzqqq').length === 0, 'B9 不相关词零命中');
}

section('C 行为真跑：正则模式原文语义（红线② 不接归一化）');
{
  const api = mkApi();
  const F = api.nameSearchFilter;
  const re = (kw) => { try { return new RegExp(kw, 'i'); } catch (e) { return e; } };
  ok(F(re('Al.ha'), 'Al.ha', true, FILES).map((f) => f.title).join(',') === 'Alpha Report',
    'C1 正则模式点号通配语义保留（Al.ha 命中 Alpha）');
  ok(F(re('ｆｕｌｌ'), 'ｆｕｌｌ', true, FILES).length === 0,
    'C2 ★ 正则模式全角不折（未接归一化——归一化会改写正则源文本，诚实边界）');
  ok(F(re('Alpha'), 'Alpha', true, FILES).length === 1,
    'C3 正则模式 ASCII 命中正常');
}

section('D 红线：渲染/信封/双端不扩散');
ok(/const hits = nameSearchFilter\(q, kw, useRe, flatFiles\)\n    \.map\(\(f\) => \(\{ file: f\.rel, title: f\.title, snippet: '', mtime: f\.mtime \|\| 0 \}\)\);/.test(R),
  'D1 结果形状逐字段原样（file/title/snippet/mtime）');
ok(R.indexOf('excerpts:search') > 0 && /window\.api\.searchFulltext\(\{ kw, regex: !!useRe \}\)/.test(R),
  'D2 正文查询 IPC 通道与入参零改动');
ok(!/normForMatch/.test(read('tauri-poc/src-tauri/src/main.rs')), 'D3 Rust 侧本轮零改动（名称搜索为渲染层，无 Rust 对应面）');

section('E 有牙变异自证');
{
  // 牙 1：砍空守卫 → 纯组合音标查询全命中翻红
  const m1 = BLK.replace('return !!nq && (normForMatch(t).includes(nq) || normForMatch(r).includes(nq));',
    'return normForMatch(t).includes(nq) || normForMatch(r).includes(nq);');
  hasTeeth('空查询守卫', (code) => {
    const api = new Function(NBLK + '\n' + code + '\n;return { nameSearchFilter: nameSearchFilter };')();
    return api.nameSearchFilter(null, '\u0301', false, FILES).length === 0;
  }, BLK, m1);
  // 牙 2：字面分支退回原文 includes → 全角标题（rel 原文不含归一化结果）用例翻红
  const m2 = BLK.replace('normForMatch(t).includes(nq) || normForMatch(r).includes(nq)', 't.includes(nq) || r.includes(nq)');
  hasTeeth('归一化接线', (code) => {
    const api = new Function(NBLK + '\n' + code + '\n;return { nameSearchFilter: nameSearchFilter };')();
    return api.nameSearchFilter(null, 'Ｒｅｐｏｒｔ', false, FILES).some((f) => f.title === 'Ｒｅｐｏｒｔ 卡') === true;
  }, BLK, m2);
  // 牙 3：正则分支被砍 → 正则用例翻红
  const m3 = BLK.replace('return q.test(t) || q.test(r);', 'return false;');
  hasTeeth('正则分支', (code) => {
    const api = new Function(NBLK + '\n' + code + '\n;return { nameSearchFilter: nameSearchFilter };')();
    return api.nameSearchFilter(new RegExp('Al.ha', 'i'), 'Al.ha', true, FILES).length === 1;
  }, BLK, m3);
  // 牙 4：normForMatch 退化 toLowerCase → ß 查表用例翻红
  const m4 = NBLK.replace('const MATCH_FOLD_MAP = {\n  \'ø\': \'o\', \'ł\': \'l\', \'đ\': \'d\', \'ð\': \'d\', \'ħ\': \'h\', \'ı\': \'i\',\n  \'ß\': \'ss\', \'æ\': \'ae\', \'œ\': \'oe\', \'þ\': \'th\'\n};', 'const MATCH_FOLD_MAP = {};');
  hasTeeth('查表真源', (code) => {
    const api = new Function(code + '\n' + BLK + '\n;return { nameSearchFilter: nameSearchFilter };')();
    return api.nameSearchFilter(null, 'strasse', false, FILES).length === 1;
  }, NBLK, m4);
}

section('F 版本双源 3.99.4');
ok(/"version":\s*"3\.99\.4"/.test(PKG), 'F1 package.json 3.99.4');
ok(/"version":\s*"3\.99\.4"/.test(CONF), 'F2 tauri.conf.json 3.99.4（双真源一致）');
hasTeeth('F2 版本钉', (s) => /"version":\s*"3\.99\.4"/.test(s), CONF, CONF.replace('"version": "3.99.4"', '"version": "3.99.3"'));

console.log('\n============================================');
console.log('v3.99.4 名称搜索归一化门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
