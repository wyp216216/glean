/* ============================================================================
 * _check_v3920_ctrl_label_level.js —— v3.92.0 专项门禁：界面优化问题清单 #10 外观面板控件标签层次
 *
 * 现场勘误（2026-11-30）：清单原文「标签与当前值字号接近、分不清名字/值」，
 *   现场核实——标签 .lb 已是 11px --text-dim（符合清单建议），
 *   真缺口＝当前值 .val 也是 11px --text-dim（与标签同级）。
 *   外观面板里唯一有「值文本」的控件就是滑杆行 rangeRow（.val），
 *   分段按钮/复选框各有独立体系，不属本条。
 *   最小落地＝.val 从 11px --text-dim → 13px --text（清单建议值 13px text），零新色值。
 *
 * 覆盖：
 *   A 主工程 CSS：.val 规则体 font-size 13px / color var(--text) / 数值对齐口径保留
 *   B 标签侧保持：.lb 仍 11px --text-dim；.val 定义全库唯一（防多定义覆盖）
 *   C 前端镜像同步：tauri-poc/frontend/styles.css 同值 + bridge 版本 3.96.0（随版本滚动）
 *   D 零新色值：v3.92.0 段内无十六进制字面色值；13px 在既有字号档（本门禁自身历史段，保留）
 *   E 版本双源 3.96.0
 *
 * 牙（5 颗，变异 → 必须 FAIL）：
 *   T1 .val font-size 13px→11px（值层级回退）   T2 .val color --text→--text-dim
 *   T3 .lb font-size 11px→13px（标签误放大）     T4 .lb color --text-dim→--text
 *   T5 镜像 .val 回退 11px（同步丢失）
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

const VAL_SEL = '.bg-slider-row .val';
const LB_SEL = '.bg-slider-row .lb';
const VAL = ruleBody(S, VAL_SEL);
const LB = ruleBody(S, LB_SEL);

// ---------- A. 主工程 CSS：值侧层级 ----------
section('A. 值侧 .val 层级（13px / --text，清单 #10 建议值 13px text）');
ok(!!VAL, 'A1 .val 规则体定位');
ok(/font-size:\s*13px\b/.test(VAL), 'A2 ★ .val font-size 13px（原 11px，提一级）');
ok(/color:\s*var\(--text\)/.test(VAL), 'A3 ★ .val color var(--text)（原 --text-dim）');
ok(/width:\s*38px/.test(VAL) && /text-align:\s*right/.test(VAL) && /font-variant-numeric:\s*tabular-nums/.test(VAL),
  'A4 数值右对齐口径保留（width 38px + text-align right + tabular-nums）');
ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(VAL), 'A5 .val 规则体零 hex 字面色值');

// ---------- B. 标签侧保持 + 唯一性 ----------
section('B. 标签侧保持 11px --text-dim + .val 定义唯一');
ok(!!LB, 'B1 .lb 规则体定位');
ok(/font-size:\s*11px\b/.test(LB), 'B2 ★ .lb 标签保持 11px（清单建议标签 11px dim）');
ok(/color:\s*var\(--text-dim\)/.test(LB), 'B3 ★ .lb 标签保持 --text-dim');
ok(cnt(S, VAL_SEL + ' {') === 1, 'B4 ★ .val 规则全库唯一（防多定义覆盖）',
  'n=' + cnt(S, VAL_SEL + ' {'));

// ---------- C. 前端镜像同步 ----------
section('C. Tauri 前端镜像同步（进 APK 的真源）');
const MVAL = ruleBody(MIRROR, VAL_SEL);
ok(/font-size:\s*13px\b/.test(MVAL) && /color:\s*var\(--text\)/.test(MVAL),
  'C1 ★ 镜像 .val = 13px / --text（与主工程一致）');
ok(/3\.96\.0/.test(BRIDGE), 'C2 bridge.js 版本 3.96.0（copy-frontend 注入，v3.96.0 滚动）');

// ---------- D. 零新色值 + 字号档 ----------
section('D. 零新色值 + 字号档合规');
{
  const iStart = S.indexOf('/* v3.92.0（界面优化问题清单 #10');
  const iEnd = S.indexOf('*/', iStart);
  ok(iStart >= 0 && iEnd > iStart, 'D1 v3.92.0 注释段定位');
  const seg = iStart >= 0 ? S.slice(iStart, iEnd + 2) : '';
  ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(seg), 'D2 ★ v3.92.0 段内零十六进制字面色值');
  ok(/\b(10|11|12|13|15)px\b/.test(VAL) && /13px/.test(VAL),
    'D3 13px 在既有字号档（10/11/12/13/15）内，未引入新档');
}

// ---------- E. 版本双源 ----------
// v3.96.0 重基线：版本钉 3.93.0 → 3.96.0（随版本滚动，断言口径不变）
section('E. 版本双源 3.96.0');
ok(/"version":\s*"3\.96\.0"/.test(PKG), 'E1 package.json 3.96.0');
ok(/"version":\s*"3\.96\.0"/.test(CONF), 'E2 tauri.conf.json 3.96.0（双真源一致）');

// ---------- F. 变异牙 ----------
section('F. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
const checkMain = (css) => {
  const val = ruleBody(css, VAL_SEL);
  const lb = ruleBody(css, LB_SEL);
  const a2 = /font-size:\s*13px\b/.test(val);
  const a3 = /color:\s*var\(--text\)/.test(val);
  const b1 = /font-size:\s*11px\b/.test(lb);
  const b2 = /color:\s*var\(--text-dim\)/.test(lb);
  return { a2, a3, b1, b2, bad: !(a2 && a3 && b1 && b2) };
};
const VAL_FULL = VAL;
const LB_FULL = LB;
// T1 .val font-size 13px→11px
ok(checkMain(S.replace(VAL_FULL, VAL_FULL.replace('font-size: 13px', 'font-size: 11px'))).bad,
  'T1 ★ .val 13px→11px → A2 判红（值层级回退）');
// T2 .val color --text→--text-dim
ok(checkMain(S.replace(VAL_FULL, VAL_FULL.replace('color: var(--text)', 'color: var(--text-dim)'))).bad,
  'T2 ★ .val --text→--text-dim → A3 判红');
// T3 .lb font-size 11px→13px（标签误放大）
ok(checkMain(S.replace(LB_FULL, LB_FULL.replace('font-size: 11px', 'font-size: 13px'))).bad,
  'T3 ★ .lb 11px→13px → B2 判红（标签误放大的牙）');
// T4 .lb color --text-dim→--text
ok(checkMain(S.replace(LB_FULL, LB_FULL.replace('color: var(--text-dim)', 'color: var(--text)'))).bad,
  'T4 ★ .lb --text-dim→--text → B3 判红');
// T5 镜像 .val 回退 11px（同步丢失）
{
  const mutated = MIRROR.replace(MVAL, MVAL.replace('font-size: 13px', 'font-size: 11px'));
  const m2 = ruleBody(mutated, VAL_SEL);
  ok(!(/font-size:\s*13px\b/.test(m2) && /color:\s*var\(--text\)/.test(m2)),
    'T5 ★ 镜像 .val 回退 11px → C1 判红（同步丢失）');
}

console.log('\n' + '='.repeat(60));
console.log(`断言：${pass} 通过 / ${fail} 失败`);
console.log(fail ? '结果：FAIL' : '结果：ALL GREEN');
process.exit(fail ? 1 : 0);
