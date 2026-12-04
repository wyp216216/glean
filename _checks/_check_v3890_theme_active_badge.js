/* ============================================================================
 * _check_v3890_theme_active_badge.js —— v3.90.0 专项门禁：问题清单 #2 当前主题选中态强化
 *
 * 覆盖（✓ → 「使用中」文字徽标 + 选中名称加粗）：
 *   A 渲染层：themeCard / fontCard / autoCard 三处 ck 文案均改「使用中」（✓ 清零——
 *     漏一处就是同一面板两种选中语言）；三处 ck 空串兜底仍在（非选中不渲染）
 *   B 样式层：.ck 徽标化（accent-soft 底 + 600 字重 + padding 胶囊）零字面色值；
 *     :empty display:none 兜底（空串不出空胶囊）；.active .nm 600 加粗
 *   C 版本双源：package.json 与 tauri.conf.json 同为 3.90.0
 *
 * 牙（5 颗，变异 → 必须 FAIL）：
 *   T1 themeCard 文案回退 ✓    T2 fontCard 文案回退 ✓    T3 autoCard 文案回退 ✓
 *   T4 :empty 兜底被摘（非选中卡出空胶囊）    T5 .active .nm 加粗被摘
 * 运行时验收（两态视觉 / 令牌同源 / 零占位）不在本文件：_probe_v3890_theme_badge.py。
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
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

const R = read('renderer.js');
const S = read('styles.css');

// ---------- A. 渲染层三处徽标 ----------
section('A. renderer.js 三处 ck 徽标（themeCard / fontCard / autoCard）');
ok(/ck\.textContent = settings\.theme === t\.id \? '使用中' : ''/.test(R),
  'A1 ★ themeCard ck =「使用中」/ 空串两态');
ok(/ck\.textContent = active \? '使用中' : ''/.test(R),
  'A2 ★ fontCard ck =「使用中」/ 空串两态（字体卡同款语言）');
ok(/class="ck">' \+ \(settings\.theme === 'auto' \? '使用中' : ''\)/.test(R),
  'A3 ★ autoCard（跟随系统）ck =「使用中」/ 空串两态');
const CK_TOTAL = (R.match(/'使用中' : ''/g) || []).length;
ok(CK_TOTAL === 3, 'A4 「使用中」两态文案恰 3 处（多/少都是漏改或误伤）', String(CK_TOTAL));
// A5 作用域收窄：✓ 残留只许出现在待办勾选框段（todo 视图，与主题卡无关的合法组件）；
// 主题卡三段函数内 ✓ 必须清零（同一面板不许两种选中语言）。
const SEG_CARD = R.slice(R.indexOf('function themeCard'), R.indexOf('// ===== 外观面板'));
const SEG_FONT = R.slice(R.indexOf('function fontCard'), R.indexOf('function renderThemePanel'));
const SEG_PANEL = R.slice(R.indexOf('function renderThemePanel'), R.indexOf('function renderThemePanel') + 4000);
ok(!SEG_CARD.includes("'✓'") && !SEG_FONT.includes("'✓'") && !SEG_PANEL.includes("'✓'"),
  'A5 ✓ 选中标在主题卡三段（themeCard/fontCard/renderThemePanel）内清零');

// ---------- B. 样式层 ----------
section('B. styles.css 徽标化 + 加粗');
const iCk = S.indexOf('.theme-card .ck {');
const iCkEnd = S.indexOf('}', iCk);
const CK_SEG = S.slice(iCk, iCkEnd);
ok(iCk >= 0, 'B0 .theme-card .ck 规则块定位');
ok(/background:\s*var\(--accent-soft\)/.test(CK_SEG), 'B1 ★ 徽标底色走 --accent-soft 令牌（零字面色值）');
ok(/font-weight:\s*600/.test(CK_SEG), 'B2 徽标字重 600');
ok(/padding:\s*3px 6px/.test(CK_SEG) && /border-radius:\s*8px/.test(CK_SEG),
  'B3 胶囊形态（padding + radius）');
ok(/\.theme-card \.ck:empty \{ display: none; \}/.test(S),
  'B4 ★ :empty 兜底（非选中空串不出空胶囊）');
ok(/\.theme-card\.active \.nm \{ font-weight: 600; \}/.test(S),
  'B5 ★ 选中卡名称加粗 600');

// ---------- C. 版本双源 ----------
section('C. 版本双源 3.99.0');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');
ok(/"version":\s*"3\.99\.0"/.test(PKG), 'C1 package.json 3.99.0');
ok(/"version":\s*"3\.99\.0"/.test(CONF), 'C2 tauri.conf.json 3.99.0（双真源一致）');
// v3.92.0 重基线：C 段版本钉 3.91.0 → 3.92.0（随版本滚动，断言口径不变）
// v3.93.0 重基线：C 段版本钉 3.92.0 → 3.93.0（随版本滚动，断言口径不变）
// v3.97.2 重基线：版本钉 3.93.0 → 3.99.0（随版本滚动，断言口径不变）

// ---------- D. 变异牙 ----------
section('D. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
function tooth(label, mutate) {
  const pristineSrc = { r: R, s: S };
  let mutated;
  try { mutated = mutate(pristineSrc); } catch (e) { ok(false, label + '（变异构造抛异常）', String(e.message)); return; }
  const judge = (x) => {
    const r = x.r, s = x.s;
    const segCard = r.slice(r.indexOf('function themeCard'), r.indexOf('// ===== 外观面板'));
    const segFont = r.slice(r.indexOf('function fontCard'), r.indexOf('function renderThemePanel'));
    const segPanel = r.slice(r.indexOf('function renderThemePanel'), r.indexOf('function renderThemePanel') + 4000);
    const ckSeg = s.slice(s.indexOf('.theme-card .ck {'), s.indexOf('}', s.indexOf('.theme-card .ck {')));
    return (r.match(/'使用中' : ''/g) || []).length === 3
      && !segCard.includes("'✓'") && !segFont.includes("'✓'") && !segPanel.includes("'✓'")
      && /background:\s*var\(--accent-soft\)/.test(ckSeg)
      && /\.theme-card \.ck:empty \{ display: none; \}/.test(s)
      && /\.theme-card\.active \.nm \{ font-weight: 600; \}/.test(s);
  };
  const pristine = judge(pristineSrc);
  const mut = judge(mutated);
  ok(pristine === true && mut === false, label, 'pristine=' + pristine + ' mutated=' + mut);
}
tooth('有牙自证：T1 themeCard 文案回退 ✓（主路径漏改）',
  (x) => ({ ...x, r: x.r.replace("ck.textContent = settings.theme === t.id ? '使用中' : ''", "ck.textContent = settings.theme === t.id ? '✓' : ''") }));
tooth('有牙自证：T2 fontCard 文案回退 ✓（字体卡两种选中语言）',
  (x) => ({ ...x, r: x.r.replace("ck.textContent = active ? '使用中' : ''", "ck.textContent = active ? '✓' : ''") }));
tooth('有牙自证：T3 autoCard 文案回退 ✓（跟随系统卡漏改）',
  (x) => ({ ...x, r: x.r.replace("(settings.theme === 'auto' ? '使用中' : '')", "(settings.theme === 'auto' ? '✓' : '')") }));
tooth('有牙自证：T4 :empty 兜底被摘（非选中卡渲染空胶囊）',
  (x) => ({ ...x, s: x.s.replace('.theme-card .ck:empty { display: none; }', '') }));
tooth('有牙自证：T5 .active .nm 加粗被摘（选中名退回常规字重）',
  (x) => ({ ...x, s: x.s.replace('.theme-card.active .nm { font-weight: 600; }', '') }));

console.log('\n============================================');
console.log('  v3.90.0 主题选中态强化专项门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
