/* ============================================================================
 * _check_v3930_theme_sub_level.js —— v3.93.0 专项门禁：问题清单 #3 分组标题层级提升
 *
 * 现场勘误（2026-11-30）：清单原文建议「标题上方加留白、字色从 dim 提到 --text、左侧加 3px accent 短色条」。
 *   现场核实——①「上方留白」现状已有（padding 12px 4px 8px + margin-top 10px + dashed border-top）；
 *   ②「字色提到 --text」会盖过父节标题 .sec-head（10.5px --text-dim）造成层级倒挂；
 *   ③「accent 短色条」违背 v3.56.0 #9「accent 只给交互态、分组标题用 --text-dim」语义。
 *   真缺口＝.theme-sub（10.5px/400/--text-dim）与紧邻色卡名（12px/400/--text）字重无差、层级弱。
 *   最小落地＝.theme-sub 加 font-weight 600（对齐 #9 同族 .tpl-group-title 的 600 字重语言），
 *   字色/字号/accent 全不动，零新色值、18 主题通用。
 *
 * 覆盖：
 *   A 主工程 CSS：.theme-sub 规则体 font-weight 600 / color --text-dim / font-size 10.5px / 留白口径保留
 *   B 层级不越界：父节 .sec-head 仍 --text-dim 无 600；色卡 .theme-card 仍 12px/400；.theme-sub 定义唯一
 *   C 前端镜像同步：tauri-poc/frontend/styles.css 同值 + bridge 版本 3.99.1
 *   D 零新色值：v3.93.0 段内无十六进制字面色值；10.5px 在既有字号档
 *   E 版本双源 3.99.1
 *
 * 牙（5 颗，变异 → 必须 FAIL）：
 *   T1 font-weight 600→400（层级回退）         T2 color --text-dim→--text（父节倒挂）
 *   T3 font-size 10.5px→12px（字号越界）       T4 父节 .sec-head 误加 600（层级污染）
 *   T5 镜像 font-weight 回退 400（同步丢失）
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const section = (t) => console.log('\n--- ' + t + ' ---');
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.error('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const cnt = (s, m) => s.split(m).length - 1;
// 取选择器规则体（含大括号），全文该选择器仅一处带 " {" → indexOf 安全
const ruleBody = (src, sel) => {
  const i = src.indexOf(sel + ' {');
  if (i < 0) return '';
  const j = src.indexOf('}', i);
  return j < 0 ? '' : src.slice(i, j + 1);
};

const S = read('styles.css');
const MIRROR = read('tauri-poc/frontend/styles.css');
const BRIDGE = read('tauri-poc/frontend/bridge.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

const SUB_SEL = '.theme-sub';
const SEC_SEL = '.sec-head';
const CARD_SEL = '.theme-card';
const SUB = ruleBody(S, SUB_SEL);
const SEC = ruleBody(S, SEC_SEL);
const CARD = ruleBody(S, CARD_SEL);

// ---------- A. 主工程 CSS：分区头字重分层 ----------
section('A. 分区头 .theme-sub 字重分层（600 / --text-dim / 10.5px）');
ok(!!SUB, 'A1 .theme-sub 规则体定位');
ok(/font-weight:\s*600\b/.test(SUB), 'A2 ★ .theme-sub font-weight 600（原 400，补层级）');
ok(/color:\s*var\(--text-dim\)/.test(SUB), 'A3 ★ .theme-sub 字色仍 --text-dim（不越级到 --text）');
ok(/font-size:\s*10\.5px\b/.test(SUB), 'A4 .theme-sub 字号仍 10.5px（与父节同档）');
ok(/letter-spacing:\s*1px/.test(SUB) && /padding:\s*12px 4px 8px/.test(SUB) && /border-top:\s*1px dashed var\(--line\)/.test(SUB),
  'A5 留白/字距/dashed 分隔线口径保留（清单「上方留白」现状已有）');
ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(SUB), 'A6 .theme-sub 规则体零 hex 字面色值');

// ---------- B. 层级不越界 + 唯一性 ----------
section('B. 层级不越界（父节不污染 / 色卡不动 / 定义唯一）');
ok(!!SEC && /color:\s*var\(--text-dim\)/.test(SEC) && !/font-weight:\s*600\b/.test(SEC),
  'B1 ★ 父节 .sec-head 仍 --text-dim 且无 600（防子标题盖过父节）');
ok(!!CARD && /font-size:\s*12px\b/.test(CARD) && !/font-weight:\s*600\b/.test(CARD),
  'B2 色卡 .theme-card 仍 12px/400（分层对象未变）');
ok(cnt(S, SUB_SEL + ' {') === 1, 'B3 ★ .theme-sub 规则全库唯一（防多定义覆盖）',
  'n=' + cnt(S, SUB_SEL + ' {'));

// ---------- C. 前端镜像同步 ----------
section('C. 前端镜像同步（进 APK 的真源）');
const MSUB = ruleBody(MIRROR, SUB_SEL);
ok(/font-weight:\s*600\b/.test(MSUB) && /color:\s*var\(--text-dim\)/.test(MSUB) && /font-size:\s*10\.5px\b/.test(MSUB),
  'C1 ★ 镜像 .theme-sub = 600 / --text-dim / 10.5px（与主工程一致）');
ok(/3\.99\.1/.test(BRIDGE), 'C2 bridge.js 版本 3.99.1（copy-frontend 注入）');

// ---------- D. 零新色值 + 字号档 ----------
section('D. 零新色值 + 字号档合规');
{
  const iStart = S.indexOf('/* v3.93.0（界面优化问题清单 #3');
  const iEnd = S.indexOf('*/', iStart);
  ok(iStart >= 0 && iEnd > iStart, 'D1 v3.93.0 注释段定位');
  const seg = iStart >= 0 ? S.slice(iStart, iEnd + 2) : '';
  ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(seg), 'D2 ★ v3.93.0 段内零十六进制字面色值');
  ok(/\b(10\.5|11|12|13|15)px\b/.test(SUB) && /10\.5px/.test(SUB),
    'D3 10.5px 在既有字号档（10.5/11/12/13/15）内，未引入新档');
}

// ---------- E. 版本双源 ----------
// v3.97.2 重基线：版本钉 3.93.0 → 3.99.1（随版本滚动，断言口径不变）
section('E. 版本双源 3.99.1');
ok(/"version":\s*"3\.99\.1"/.test(PKG), 'E1 package.json 3.99.1');
ok(/"version":\s*"3\.99\.1"/.test(CONF), 'E2 tauri.conf.json 3.99.1（双真源一致）');

// ---------- F. 变异牙 ----------
section('F. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
const checkMain = (css) => {
  const sub = ruleBody(css, SUB_SEL);
  const sec = ruleBody(css, SEC_SEL);
  const a2 = /font-weight:\s*600\b/.test(sub);
  const a3 = /color:\s*var\(--text-dim\)/.test(sub);
  const a4 = /font-size:\s*10\.5px\b/.test(sub);
  const b1 = /color:\s*var\(--text-dim\)/.test(sec) && !/font-weight:\s*600\b/.test(sec);
  return !(a2 && a3 && a4 && b1);
};
const SUB_FULL = SUB;
const SEC_FULL = SEC;
// T1 font-weight 600→400
ok(checkMain(S.replace(SUB_FULL, SUB_FULL.replace('font-weight: 600', 'font-weight: 400'))),
  'T1 ★ font-weight 600→400 → A2 判红（层级回退）');
// T2 color --text-dim→--text
ok(checkMain(S.replace(SUB_FULL, SUB_FULL.replace('color: var(--text-dim)', 'color: var(--text)'))),
  'T2 ★ --text-dim→--text → A3 判红（父节倒挂）');
// T3 font-size 10.5px→12px
ok(checkMain(S.replace(SUB_FULL, SUB_FULL.replace('font-size: 10.5px', 'font-size: 12px'))),
  'T3 ★ 10.5px→12px → A4 判红（字号越界）');
// T4 父节 .sec-head 误加 font-weight 600
ok(checkMain(S.replace(SEC_FULL, SEC_FULL.replace('font-size: 10.5px', 'font-size: 10.5px;\n  font-weight: 600'))),
  'T4 ★ 父节误加 600 → B1 判红（层级污染）');
// T5 镜像 font-weight 回退 400
{
  const mutated = MIRROR.replace(MSUB, MSUB.replace('font-weight: 600', 'font-weight: 400'));
  const m2 = ruleBody(mutated, SUB_SEL);
  ok(!(/font-weight:\s*600\b/.test(m2) && /color:\s*var\(--text-dim\)/.test(m2) && /font-size:\s*10\.5px\b/.test(m2)),
    'T5 ★ 镜像 font-weight 回退 400 → C1 判红（同步丢失）');
}

console.log('\n' + '='.repeat(60));
console.log(`断言：${pass} 通过 / ${fail} 失败`);
console.log(fail ? '结果：FAIL' : '结果：ALL GREEN');
process.exit(fail ? 1 : 0);
