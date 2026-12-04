#!/usr/bin/env node
/**
 * v3.99.0 门禁：需求池 #19 相关度检索被上限截断时如实告知（方案 1 渲染层启发式）
 * 背景：search/index.js ranked() 收尾 out.slice(0, limit) 直接返数组、无总数（信封纪律不破），
 *   渲染层 hits.length 达到上限（120）时用户无从知道还有更多。
 * 修法：renderer.js 新增纯入口 rankedLabelText(n, terms) 为标签行文案唯一真源，
 *   命中数 >= RANKED_LIMIT_HINT（120，与 Electron search/index.js / Tauri search_ranked.rs
 *   两端 DEFAULT_LIMIT 三处对表）时追加「可能还有更多（已达 120 条上限，缩小关键词更准）」。
 * 红线：excerpts:search 信封零改动（A8 逐字段全等门禁挂在这条契约上）；
 *   提示只在相关度模式出现，字面 / 正则模式文案不动。
 * 牙：每条谓词做变异自证（pristine=true / mutated=false）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const R = read('renderer.js');
const S = read('search/index.js');
const RS = read('tauri-poc/src-tauri/src/search_ranked.rs');
const M = read('main.js');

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

/* 提取 #19 区段（常量 + 纯入口），供行为真跑 */
const C0 = R.indexOf('const RANKED_LIMIT_HINT');
const C1 = R.indexOf('\nfunction termsOfQuery', C0);
const SEG = R.slice(C0, C1);
ok(C0 > 0 && C1 > C0, 'A0 #19 区段提取（常量 + rankedLabelText）', 'len=' + SEG.length);
const mkLabel = (seg) => new Function(seg + '\nreturn rankedLabelText;')();

section('A 渲染层：常量对表 + 纯入口 + 调用点接线');
ok(/const RANKED_LIMIT_HINT = 120;/.test(R), 'A1 RANKED_LIMIT_HINT = 120 在场');
ok(/function rankedLabelText\(n, terms\) \{/.test(R), 'A2 rankedLabelText 纯入口在场');
ok(/n >= RANKED_LIMIT_HINT \? ' · 可能还有更多（已达 ' \+ RANKED_LIMIT_HINT \+ ' 条上限，缩小关键词更准）' : ''/.test(R),
  'A3 截断提示三元（含等号 >=，文案引常量不写死字面）');
ok(/label\.textContent = rankedLabelText\(hits\.length, terms\);/.test(R),
  'A4 renderRankedHits 标签行接线到纯入口');
ok(!/相关度排序 · ' \+ hits\.length \+ ' 篇' \+ \(terms\.length > 1/.test(R),
  'A5 旧内联标签拼接已退役（负向断言）');

section('B 行为真跑：三态文案（原样抽生产代码）');
const lbl = mkLabel(SEG);
ok(lbl(80, ['kw']) === '相关度排序 · 80 篇', 'B1 n<120：无提示，词项段不出现');
ok(lbl(120, ['kw']) === '相关度排序 · 120 篇 · 可能还有更多（已达 120 条上限，缩小关键词更准）',
  'B2 n=120（含等号）：整句提示逐字命中');
ok(lbl(135, ['读书', '笔记']) === '相关度排序 · 135 篇 · 词项 2 个 · 可能还有更多（已达 120 条上限，缩小关键词更准）',
  'B3 n>120 多词：词项段与提示共存、顺序不变');
ok(lbl(119, ['kw']).indexOf('可能还有更多') < 0, 'B4 n=119（边界下侧）：不误报');

section('C 双端对表 + 主进程收尾原样');
ok(/const DEFAULT_LIMIT = 120;/.test(S), 'C1 Electron search/index.js DEFAULT_LIMIT=120 对表');
ok(/const DEFAULT_LIMIT: usize = 120;/.test(RS), 'C2 Tauri search_ranked.rs DEFAULT_LIMIT=120 对表');
ok(/return out\.slice\(0, limit\);/.test(S), 'C3 ranked() 收尾 slice 原样（不换信封）');
ok(/return require\('\.\/search\/index'\)\.ranked\(lib\.path, \{ kw, limit: q\.limit \}\);/.test(M),
  'C4 excerpts:search ranked 分支原样（通道/信封零改动）');

section('D 红线：提示只在相关度模式，字面 / 正则文案不动');
ok(/label\.textContent = \(kind === 'body' \? '正文命中 ' : '文档名命中 '\) \+ hits\.length \+ ' 篇';/.test(R),
  'D1 字面 / 正则模式标签行原样（无提示扩散）');
ok(/label\.textContent = '文档 ' \+ hits\.length \+ ' 篇';/.test(R),
  'D2 悬停气泡「文档 N 篇」原样');

section('E 牙自证（变异 → 谓词必须 false → 还原）');
hasTeeth('E1 常量阈值（120→121 后 n=120 不再提示）', (seg) => {
  try { return mkLabel(seg)(120, ['kw']).indexOf('可能还有更多') >= 0; } catch (_) { return false; }
}, SEG, SEG.replace('const RANKED_LIMIT_HINT = 120;', 'const RANKED_LIMIT_HINT = 121;'));
hasTeeth('E2 提示三元被砍', (seg) => {
  try { return mkLabel(seg)(120, ['kw']).indexOf('可能还有更多') >= 0; } catch (_) { return false; }
}, SEG, SEG.replace(/n >= RANKED_LIMIT_HINT \? '[^']*' \+ RANKED_LIMIT_HINT \+ '[^']*' : ''/, "''"));
hasTeeth('E3 调用点接线', (s) => /label\.textContent = rankedLabelText\(hits\.length, terms\);/.test(s),
  R, R.replace('label.textContent = rankedLabelText(hits.length, terms);',
    "label.textContent = '相关度排序 · ' + hits.length + ' 篇';"));
hasTeeth('E4 Electron 端对表', (s) => /const DEFAULT_LIMIT = 120;/.test(s),
  S, S.replace('const DEFAULT_LIMIT = 120;', 'const DEFAULT_LIMIT = 119;'));
hasTeeth('E5 Tauri 端对表', (s) => /const DEFAULT_LIMIT: usize = 120;/.test(s),
  RS, RS.replace('const DEFAULT_LIMIT: usize = 120;', 'const DEFAULT_LIMIT: usize = 119;'));
hasTeeth('E6 主进程信封行', (s) => /return require\('\.\/search\/index'\)\.ranked\(lib\.path, \{ kw, limit: q\.limit \}\);/.test(s),
  M, M.replace("return require('./search/index').ranked(lib.path, { kw, limit: q.limit });",
    "return require('./search/index').ranked(lib.path, { kw, limit: 500 });"));

section('F 版本双源 3.99.3');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');
const BRIDGE = read('tauri-poc/frontend/bridge.js');
ok(/"version":\s*"3\.99\.3"/.test(PKG) && /"version":\s*"3\.99\.3"/.test(CONF),
  'F1 版本双真源 = 3.99.3');
ok(/3\.99\.3/.test(BRIDGE), 'F2 bridge.js 版本占位由 copy-frontend 注入 3.99.3');
hasTeeth('F3 版本双源', (s) => /"version":\s*"3\.99\.3"/.test(s),
  PKG, PKG.replace('"version": "3.99.3"', '"version": "0.0.0"'));

console.log('\n============================================');
console.log('v3.99.0 相关度截断提示门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：\n' + fails.map((f) => '  - ' + f).join('\n')); process.exit(1); }
console.log('ALL GREEN');
process.exit(0);
