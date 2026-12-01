'use strict';
/* ============================================================================
 * _check_v393_fix.js —— v3.9.3 若云老师反馈三条之 #1/#2 静态门禁（#3 选择器语义在 _check_v392_fnlib D 组）
 *
 * 验证：
 *   A 悬浮球环按键失灵根因修复：styles.css 末尾存在 button.bubble-item:active:not(:disabled)
 *     压回规则，transform 保留 rotate→translateX(var(--r))→anti-rotate 径向定位链（特异性 (0,3,1)
 *     压过全局 button:active:not(:disabled) 的 (0,2,1)——真机探针实测：无此规则时按下瞬间
 *     transform 被整体替换成纯 scale(0.97)，条目飞回球心，click 落在 BODY，「点了没反应」）。
 *   B rail 选中态圆润化：v3.9.3 追加块 padding 4px + border-radius 12px（内贴 8px 圆角胶囊）。
 *   C 根因源仍在：全局 button:active:not(:disabled) 规则不许被顺手删掉（其它按钮的按压反馈依赖它）。
 *   D 变异有牙：删掉压回规则 → A 组必须变红（pristine PASS / mutated FAIL）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const css = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const RULE_RE = /button\.bubble-item:active:not\(:disabled\)\s*\{[^}]*transform:[^;}]*translateX\(var\(--r[^)]*\)\)[^;}]*rotate\(calc\(-1 \* var\(--a[^)]*\)\)\)[^;}]*scale\(0\.96\)[^}]*\}/;

function runChecks(src) {
  const res = [];
  res.push(['A 压回规则存在且保留径向链（rotate→translateX→anti-rotate→scale0.96）', RULE_RE.test(src)]);
  res.push(['B rail 选中态胶囊化（padding 4px + border-radius 12px）',
    /\.rail-tab\.on[\s\S]{0,200}?padding: 4px;[\s\S]{0,200}?border-radius: 12px;/.test(src.split('v3.9.3 #1')[1] || '')]);
  res.push(['C 根因源全局 button:active 规则仍在（其它按钮按压反馈依赖它）',
    /button:active:not\(:disabled\)\s*\{\s*transform: scale\(0\.97\);/.test(src)]);
  return res;
}

section('A~C pristine');
for (const [label, cond] of runChecks(css)) ok(cond, label);

section('D 变异自证（删掉压回规则必须变红）');
const mutated = css.replace(RULE_RE, '/* mutated */');
const pristineAll = runChecks(css).every(([, c]) => c);
const mutatedFail = runChecks(mutated).some(([label, c]) => !c && label.indexOf('A ') === 0);
ok(pristineAll, '原样全绿（pristine=true）');
ok(mutatedFail, '牙：压回规则被删 → A 组变红（mutated=false）', pristineAll && mutatedFail ? '' : '需人工复核');

console.log('\n----------------------------------------');
console.log('v3.9.3 修复门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
