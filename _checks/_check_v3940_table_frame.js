/* ============================================================================
 * _check_v3940_table_frame.js —— v3.97.1 专项门禁：问题清单 #6 表格外框提亮
 *
 * 现场勘误（2026-11-30）：清单原文建议「th 加 --panel 底 + 600 字重；表格外框略提亮、内行线维持 --line」。
 *   逐条现场核实——①「th 底色 + 字重」v2.x 已实现（styles.css #content th { background: var(--panel); font-weight: 600 }）；
 *   ②「内行线维持 --line」现状已是；③真缺口唯一＝表格外框未提亮——内外线全用 --line，
 *   实测 18 套主题 line/bg 仅 1.26~1.57，两张表连排时边界糊成一片。
 *   方案实测：border-collapse 下 border 会被 cell 边框盖住、box-shadow 是外扩一圈，
 *   唯 outline + outline-offset:-1px 能盖过 cell 内线形成提亮外框；色走 color-mix(text 18%, line) 从既有 token 派生，
 *   零新色值、18 主题通用。阅读区 + 预览区双处同步（对齐 v3.82 行内代码惯例）。
 *
 * 覆盖：
 *   A 阅读区 CSS：#content table outline 1px / color-mix(--text 18%, --line) / outline-offset:-1px
 *                  + 内线 th/td 仍 var(--line) + th 底 --panel/600 保留 + 定义唯一
 *   B 预览区 CSS：.preview-pane table 同款 outline 声明 + 内线未动 + 定义唯一
 *   C 镜像同步：主工程/镜像 md5 一致 + bridge 3.97.1
 *   D 零新色值：v3.95.0 段内无 hex；color-mix 只消费既有 token（--text/--line）
 *   E 版本双源 3.97.1
 *
 * 牙（5 颗，变异 → 必须 FAIL）：
 *   T1 阅读区 outline 移除（外框提亮丢失）        T2 color-mix 比例 18%→50%（派生色越界）
 *   T3 outline-offset -1px→0（内线不盖、双线）    T4 内线 th/td 改色（清单要求内线维持 --line）
 *   T5 镜像 outline 移除（同步丢失）
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const ROOT = path.join(__dirname, "..");
let pass = 0, fail = 0;
const section = (t) => console.log('\n--- ' + t + ' ---');
const ok = (cond, label, extra) => {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; console.error('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
};
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');
const cnt = (s, m) => s.split(m).length - 1;
const md5 = (s) => crypto.createHash('md5').update(s).digest('hex');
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

const CONTENT_SEL = '#content table';
const PREVIEW_SEL = '.preview-pane table';
const TH_SEL = '#content th, #content td';
const PTH_SEL = '.preview-pane th, .preview-pane td';
const C = ruleBody(S, CONTENT_SEL);
const P = ruleBody(S, PREVIEW_SEL);
const TH = ruleBody(S, TH_SEL);
const PTH = ruleBody(S, PTH_SEL);
const MIX = 'color-mix(in srgb, var(--text) 18%, var(--line))';

// ---------- A. 阅读区表格外框 ----------
section('A. 阅读区 #content table 提亮外框');
ok(!!C, 'A1 #content table 规则体定位');
ok(/outline:\s*1px solid/.test(C), 'A2 ★ table outline 1px solid（外框宽度）');
ok(C.includes(MIX), 'A3 ★ 外框色 = color-mix(--text 18%, --line)（既有 token 派生）');
ok(/outline-offset:\s*-1px/.test(C), 'A4 ★ outline-offset:-1px（盖过 cell 内线，非外扩）');
ok(!/border:\s*1px solid/.test(C), 'A5 ★ 不用 border（border-collapse 下会被 cell 边框盖住）');
ok(/border-collapse:\s*collapse/.test(C) && /margin:\s*16px 0/.test(C), 'A6 既有 collapse/margin 口径保留');
ok(/border:\s*1px solid var\(--line\)/.test(TH), 'A7 ★ 内线 th/td 仍 1px solid var(--line)（清单要求维持）');
ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(TH), 'A8 内线规则零 hex 字面色值');
ok(cnt(S, CONTENT_SEL + ' {') === 1, 'B9 ★ #content table 定义全库唯一', 'n=' + cnt(S, CONTENT_SEL + ' {'));

// ---------- B. 表头底色/字重保留 + 预览区同步 ----------
section('B. 表头既有强化保留 + 预览区双处同步');
{
  const thHead = ruleBody(S, '#content th');
  ok(/background:\s*var\(--panel\)/.test(thHead) && /font-weight:\s*600/.test(thHead),
    'B1 ★ th 底 --panel + 600 字重保留（清单建议 v2.x 已实现，未被本轮破坏）');
}
ok(!!P, 'B2 .preview-pane table 规则体定位');
ok(/outline:\s*1px solid/.test(P) && P.includes(MIX) && /outline-offset:\s*-1px/.test(P),
  'B3 ★ 预览区同款 outline 1px / 18% color-mix / offset -1px（与阅读区一致）');
ok(/border:\s*1px solid var\(--line\)/.test(PTH), 'B4 预览区内线仍 var(--line)');
ok(cnt(S, PREVIEW_SEL + ' {') === 1, 'B5 ★ .preview-pane table 定义唯一', 'n=' + cnt(S, PREVIEW_SEL + ' {'));

// ---------- C. 前端镜像同步 ----------
section('C. 前端镜像同步（进 APK 的真源）');
ok(md5(S) === md5(MIRROR), 'C1 ★ 主工程/镜像 styles.css 逐位一致（md5 对表）');
ok(/3\.97\.1/.test(BRIDGE), 'C2 bridge.js 版本 3.97.1（copy-frontend 注入）');
{
  const MP = ruleBody(MIRROR, PREVIEW_SEL);
  ok(MP.includes(MIX) && /outline-offset:\s*-1px/.test(MP), 'C3 ★ 镜像预览区同款 outline 声明');
}

// ---------- D. 零新色值 ----------
section('D. 零新色值（派生色只消费既有 token）');
{
  const iStart = S.indexOf('/* v3.94.0（界面优化问题清单 #6');
  const iEnd = S.indexOf('*/', iStart);
  ok(iStart >= 0 && iEnd > iStart, 'D1 v3.94.0 注释段定位（styles.css 自身历史段锚，不随版本滚动）');
  const seg = iStart >= 0 ? S.slice(iStart, iEnd + 2) : '';
  ok(!/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(seg), 'D2 ★ v3.95.0 段内零十六进制字面色值');
  ok(!(/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(C)) && !/(?<![-\w])#[0-9a-fA-F]{3,8}\b/.test(P),
    'D3 ★ 两处 table 规则零 hex（色值全走 token 派生）');
  ok(/var\(--text\)/.test(C) && /var\(--line\)/.test(C), 'D4 color-mix 只消费既有 --text/--line token');
}

// ---------- E. 版本双源 ----------
section('E. 版本双源 3.97.1');
ok(/"version":\s*"3\.97\.1"/.test(PKG), 'E1 package.json 3.97.1');
ok(/"version":\s*"3\.97\.1"/.test(CONF), 'E2 tauri.conf.json 3.97.1（双真源一致）');

// ---------- F. 变异牙 ----------
section('F. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
const checkMain = (css) => {
  const c = ruleBody(css, CONTENT_SEL);
  const p = ruleBody(css, PREVIEW_SEL);
  const th = ruleBody(css, TH_SEL);
  const a2 = /outline:\s*1px solid/.test(c);
  const a3 = c.includes(MIX);
  const a4 = /outline-offset:\s*-1px/.test(c);
  const b3 = /outline:\s*1px solid/.test(p) && p.includes(MIX) && /outline-offset:\s*-1px/.test(p);
  const a7 = /border:\s*1px solid var\(--line\)/.test(th);
  return !(a2 && a3 && a4 && b3 && a7);
};
// T1 阅读区 outline 移除
ok(checkMain(S.replace(C, C.replace(/outline:\s*1px solid[^;]*;/, ''))),
  'T1 ★ 阅读区 outline 移除 → A2 判红（外框提亮丢失）');
// T2 color-mix 比例 18%→50%
ok(checkMain(S.replace(C, C.replace('var(--text) 18%', 'var(--text) 50%'))),
  'T2 ★ 18%→50% → A3 判红（派生色越界）');
// T3 outline-offset -1px→0
ok(checkMain(S.replace(C, C.replace('outline-offset: -1px', 'outline-offset: 0'))),
  'T3 ★ offset -1px→0 → A4 判红（内线不盖）');
// T4 内线 th/td 改色
ok(checkMain(S.replace(TH, TH.replace('var(--line)', 'var(--panel)'))),
  'T4 ★ 内线改色 → A7 判红（清单要求内线维持 --line）');
// T5 镜像 outline 移除
{
  const MP = ruleBody(MIRROR, PREVIEW_SEL);
  const mutated = MIRROR.replace(MP, MP.replace(/outline:\s*1px solid[^;]*;/, ''));
  const m2 = ruleBody(mutated, PREVIEW_SEL);
  ok(!(m2.includes(MIX) && /outline-offset:\s*-1px/.test(m2)),
    'T5 ★ 镜像 outline 移除 → C3 判红（同步丢失）');
}

console.log('\n' + '='.repeat(60));
console.log(`断言：${pass} 通过 / ${fail} 失败`);
console.log(fail ? '结果：FAIL' : '结果：ALL GREEN');
process.exit(fail ? 1 : 0);
