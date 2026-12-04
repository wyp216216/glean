#!/usr/bin/env node
/**
 * v3.99.1 门禁：需求池 #18 第一小步 —— 检索归一化（全角折半 + 拉丁音标折叠）接 Ctrl+K 文档直达
 * 背景：四处匹配入口只做 toLowerCase()，全角字母数字（ＡＢＣ/１２３，拼音输入法/微信粘贴高频）
 *   与拉丁音标（café / Ø / ß）在 Ctrl+K、名称搜索、相关度、CLI 全搜不到。
 * 本轮只接一个入口：cmdFuzzyScore 的 Q/S 改走 normForMatch 纯函数；其余入口 + Rust 双端留第二小步。
 * 修法：renderer.js 的 V351_CMDK_CONTENT 块内新增纯函数 normForMatch(s) =
 *   NFKC（折全角）→ NFD + 去组合音标 + NFC → toLowerCase → 特殊字母查表（Obsidian 13 映射口径）。
 * 红线：① 只作用于匹配键，不回写原文/回显文本/行号/snippet；
 *      ② 正则查询不走归一化（本轮未接正则入口，保持原样）；
 *      ③ 双端同表留第二小步，本轮不碰 search/index.js 与 search_ranked.rs。
 * 牙：每条谓词做变异自证（pristine=true / mutated=false）。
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

/* 抽 cmdK 区块（门禁 v3580 同款切片），new Function 真跑生产代码本身 */
function cmdBlock(src) {
  const m = src.match(/\/\* V351_CMDK_CONTENT_BEGIN \*\/([\s\S]*?)\/\* V351_CMDK_CONTENT_END \*\//);
  return m ? m[1] : '';
}
const BLK = cmdBlock(R);
ok(BLK.length > 2000, 'A0 cmdK 区块可切片', 'len=' + BLK.length);
const mkApi = (code) => new Function(
  'flatFiles', 'recentList', 'openFile', 'activeLibId',
  code + '\n;return { normForMatch: normForMatch, cmdFuzzyScore: cmdFuzzyScore,'
    + ' cmdContentItems: cmdContentItems, MATCH_FOLD_MAP: MATCH_FOLD_MAP };'
);

section('A 现场对表（静态）');
ok(/const MATCH_FOLD_MAP = \{/.test(BLK), 'A1 MATCH_FOLD_MAP 查表在场');
ok(/function normForMatch\(s\) \{/.test(BLK), 'A2 normForMatch 独立纯函数在场');
ok(/\.normalize\('NFKC'\)/.test(BLK), 'A3 NFKC 折全角在场');
ok(/\.normalize\('NFD'\)\.replace\(\/\[\\u0300-\\u036f\]\/g, ''\)\.normalize\('NFC'\)/.test(BLK),
  'A4 NFD 拆音标 + 去组合记号 + NFC 回拼在场');
ok(/const Q = normForMatch\(q\);\s*const S = normForMatch\(s\);/.test(BLK),
  'A5 ★★★ cmdFuzzyScore 的 Q/S 走 normForMatch（接线）');
ok(!/const Q = String\(q == null \? '' : q\)\.toLowerCase\(\);/.test(BLK),
  'A6 旧 toLowerCase() 直取已退役（负向断言）');

section('B 行为真跑：normForMatch 纯函数（原样抽生产代码）');
{
  const api = mkApi(BLK)([], () => [], () => {}, 'L1');
  const N = api.normForMatch;
  // 全角折半
  ok(N('ＡＢＣ１２３') === 'abc123', 'B1 全角字母数字折半（ＡＢＣ１２３→abc123）', N('ＡＢＣ１２３'));
  ok(N('（）') === '()', 'B2 全角括号折半');
  ok(N('Ｈｅｌｌｏ　Ｗｏｒｌｄ') === 'hello world', 'B3 全角空格 + 混合全角折半');
  // 拉丁音标
  ok(N('café') === 'cafe', 'B4 组合/预组音标折叠（café→cafe）', N('café'));
  ok(N('CAFÉ') === 'cafe', 'B5 大写音标先折后归一（CAFÉ→cafe）', N('CAFÉ'));
  ok(N('naïve') === 'naive', 'B6 分音符折叠（naïve→naive）');
  // 特殊字母查表
  const TABLE = { 'ø': 'o', 'ł': 'l', 'đ': 'd', 'ð': 'd', 'ħ': 'h', 'ı': 'i', 'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'þ': 'th' };
  let allTable = true; const bad = [];
  for (const k of Object.keys(TABLE)) { if (N(k) !== TABLE[k]) { allTable = false; bad.push(k + '→' + N(k)); } }
  ok(allTable, 'B7 ★ 10 个特殊字母查表全中（Obsidian 口径）', bad.join(','));
  ok(Object.keys(api.MATCH_FOLD_MAP).length === 10, 'B8 查表恰好 10 键（无多余映射）');
  // 大小写 + 中文不误伤
  ok(N('Alpha Report') === 'alpha report', 'B9 ASCII 大小写归一不回退');
  ok(N('读书笔记') === '读书笔记', 'B10 中文原样保留（不误伤）');
  ok(N('co-op') === 'co-op', 'B11 普通连字符不动');
}

section('C 接线行为：cmdFuzzyScore 全角/音标查询命中');
{
  const mk = (code) => mkApi(code)([], () => [], () => {}, 'L1');
  const pristine = mk(BLK);
  // 全角查询 "Ａｌｐｈａ" 应命中 "Alpha Report"（旧版 toLowerCase 不折全角 → -1）
  ok(pristine.cmdFuzzyScore('Ａｌｐｈａ', 'Alpha Report') > 0,
    'C1 ★ 全角查询命中半角标题（旧版必然 -1）',
    'score=' + pristine.cmdFuzzyScore('Ａｌｐｈａ', 'Alpha Report'));
  ok(pristine.cmdFuzzyScore('cafe', 'Café Notes') > 0,
    'C2 ★ 无音标查询命中带音标标题',
    'score=' + pristine.cmdFuzzyScore('cafe', 'Café Notes'));
  ok(pristine.cmdFuzzyScore('strasse', 'Straße') > 0,
    'C3 ★ ß→ss 查询命中',
    'score=' + pristine.cmdFuzzyScore('strasse', 'Straße'));
  ok(pristine.cmdFuzzyScore('al', 'Alpha Report') > pristine.cmdFuzzyScore('al', 'Aurora Lamp'),
    'C4 ASCII 子串>散落打分序不回退（v3580 R1 同款）');
  ok(pristine.cmdFuzzyScore('axq', 'Alpha Report') === -1,
    'C5 全不命中仍 -1（v3580 T1 同款）');
}

section('D 红线：回显/正则/双端不改');
ok(/const label = String\(f\.title \|\| f\.name \|\| rel\);/.test(BLK) || /const title = String\(f\.title \|\| f\.name \|\| rel\);/.test(BLK),
  'D1 回显取原文 f.title（不经 normForMatch）');
ok(/out\.push\(\{[\s\S]*?label: h\.title,[\s\S]*?alias: rel,/.test(BLK),
  'D2 结果 label/alias 用原文 title/rel（归一化只入匹配键）');
{
  const S = read('search/index.js');
  const RS = read('tauri-poc/src-tauri/src/search_ranked.rs');
  // v3.99.3 重基线：第一小步时「双端未接」的负向断言随第二小步落地翻转，
  //   改判「已接、双端同表由 _check_v3992_search_norm.js 钉」。
  ok(/function normForMatch\(s\) \{/.test(S), 'D3 search/index.js 已接 Node 侧副本（第二小步，_check_v3992 钉双端）');
  ok(/norm_for_match/.test(RS), 'D4 search_ranked.rs 已接 norm_for_match（Rust 同表，_check_v3992 钉）');
  ok(/function compileQuery|new RegExp|\.test\(/.test(R), 'D5 正则匹配入口在场且未接归一化（红线②）');
}

section('E 有牙变异自证');
{
  // 牙 1：把 cmdFuzzyScore 的 Q/S 改回 toLowerCase → C1 全角查询必须翻红
  const m1 = BLK.replace('const Q = normForMatch(q);', "const Q = String(q == null ? '' : q).toLowerCase();");
  hasTeeth('接线', (code) => {
    const api = mkApi(code)([], () => [], () => {}, 'L1');
    return api.cmdFuzzyScore('Ａｌｐｈａ', 'Alpha Report') > 0;
  }, BLK, m1);
  // 牙 2：去掉查表折叠 → B7 特殊字母必须翻红（ß 折叠缺失）
  const m2 = BLK.replace("'ß': 'ss', 'æ': 'ae', 'œ': 'oe', 'þ': 'th'", "'ß': 'ß', 'æ': 'æ', 'œ': 'œ', 'þ': 'þ'");
  hasTeeth('查表', (code) => {
    const api = mkApi(code)([], () => [], () => {}, 'L1');
    return api.normForMatch('ß') === 'ss';
  }, BLK, m2);
  // 牙 3：去掉 NFKC → B1 全角必须翻红
  const m3 = BLK.replace("\n    .normalize('NFKC')", '');
  hasTeeth('NFKC', (code) => {
    const api = mkApi(code)([], () => [], () => {}, 'L1');
    return api.normForMatch('ＡＢＣ１２３') === 'abc123';
  }, BLK, m3);
}

section('F 版本双源 3.99.3');
ok(/"version":\s*"3\.99\.3"/.test(PKG), 'F1 package.json 3.99.3');
ok(/"version":\s*"3\.99\.3"/.test(CONF), 'F2 tauri.conf.json 3.99.3（双真源一致）');
hasTeeth('F2 版本钉', (s) => /"version":\s*"3\.99\.3"/.test(s), CONF, CONF.replace('"version": "3.99.3"', '"version": "3.96.0"'));

console.log('\n============================================');
console.log('v3.99.1 检索归一化门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
