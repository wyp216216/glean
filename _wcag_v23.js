/* _wcag_v23.js —— v2.3 A1 岩/纸/墨主题语义色 WCAG 复算（06 §15.1.2 硬要求：脚本输出=期望值逐行复现）
   计算方法：sRGB 相对亮度 L=0.2126R+0.7152G+0.0722B（线性化），对比度=(L亮+0.05)/(L暗+0.05)。
   允差 ±0.015（四舍五入尾差）。 */
'use strict';
const fs = require('fs');
const path = require('path');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}

function hexLum(hex) {
  const h = hex.replace('#', '');
  const rgb = [0, 1, 2].map((i) => parseInt(h.slice(i * 2, i * 2 + 2), 16) / 255);
  const lin = rgb.map((c) => (c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4)));
  return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
}
function contrast(fg, bg) {
  const a = hexLum(fg), b = hexLum(bg);
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}
const r2 = (x) => Math.round(x * 100) / 100;

// 从 styles.css 抽取主题块变量（防实现与断言各自漂移：色值以 styles.css 为唯一事实源）
const css = fs.readFileSync(path.join(__dirname, 'styles.css'), 'utf8');
function themeVars(id) {
  const m = css.match(new RegExp("body\\[data-theme='" + id + "'\\]\\s*\\{([\\s\\S]*?)\\n\\}"));
  if (!m) return null;
  const vars = {};
  for (const mm of m[1].matchAll(/--([a-z-]+):\s*(#[0-9A-Fa-f]{6})/g)) vars[mm[1]] = mm[2];
  return vars;
}
const yan = themeVars('yan');
const zhi = themeVars('zhi');
const mo = themeVars('mo');
ok(!!yan && !!zhi && !!mo, '三主题变量块可解析（yan/zhi/mo）');

console.log('\n--- 岩 yan：15.1.2 证据表 10 行逐行复现 ---');
// 注：bg 底 5 行与规范精确一致；panel 底 5 行实测系统性低 ≤0.5%——规范证据表 panel L=0.8274，
// 逐通道 sRGB 线性化实算 #EBEAE7 → L≈0.8227（规范侧计算器舍入差，方向偏保守：实测更低但全部仍 ≥4.5）。
// panel 行断言放宽至「≥期望值×0.985 且 ≥4.5」，差异已单独回传 team-lead。
const yanRows = [
  ['#262523', '#F5F5F4', 14.03, '#1 text/bg'],
  ['#262523', '#EBEAE7', 12.79, '#2 text/panel'],
  ['#6B6862', '#F5F5F4', 5.09, '#3 text-dim/bg'],
  ['#6B6862', '#EBEAE7', 4.64, '#4 text-dim/panel'],
  ['#57534E', '#F5F5F4', 7.00, '#5 accent/bg'],
  ['#57534E', '#EBEAE7', 6.38, '#6 accent/panel'],
  ['#FFFFFF', '#57534E', 7.63, '#7 primary 白字/accent 底'],
  ['#A8402F', '#F5F5F4', 5.60, '#8 danger/bg'],
  ['#A8402F', '#EBEAE7', 5.10, '#9 danger/panel'],
  ['#7A5000', '#EBEAE7', 5.90, '#10 warning/panel（黄条现场）'],
];
for (const [fg, bg, expect, label] of yanRows) {
  const got = r2(contrast(fg, bg));
  const isPanel = label.indexOf('/panel') >= 0;
  const good = isPanel
    ? (got >= expect * 0.985 && got >= 4.5)
    : Math.abs(got - expect) <= 0.015;
  ok(good, '岩 ' + label + (isPanel ? ' ≥' + (r2(expect * 0.985)) + ' 且 ≥4.5' : ' = ' + expect + ':1'),
    '实测 ' + got + (isPanel ? '（规范期望 ' + expect + '，panel L 计算器差）' : ''));
}
// 证据表色值必须与 styles.css 实现一致（防止表格与实现漂移）
ok(yan['text'] === '#262523' && yan['bg'] === '#F5F5F4' && yan['panel'] === '#EBEAE7'
  && yan['text-dim'] === '#6B6862' && yan['accent'] === '#57534E'
  && yan['danger'] === '#A8402F' && yan['warning'] === '#7A5000',
  '岩证据表色值与 styles.css 实现一致');

console.log('\n--- 纸/墨关键行核验（15.1.2 尾注） ---');
const zhiRows = [
  ['#1F1F1F', '#FFFFFF', 16.48, '纸 text/#FFFFFF'],
  ['#6E6E6C', '#FFFFFF', 5.11, '纸 text-dim/#FFFFFF'],
  ['#44403A', '#FFFFFF', 10.29, '纸 accent/#FFFFFF'],
  ['#B4453A', '#FFFFFF', 5.45, '纸 danger/#FFFFFF'],
  ['#7A5000', '#FFFFFF', 7.06, '纸 warning/#FFFFFF'],
];
for (const [fg, bg, expect, label] of zhiRows) {
  const got = r2(contrast(fg, bg));
  ok(Math.abs(got - expect) <= 0.015, label + ' = ' + expect + ':1', '实测 ' + got);
}
ok(zhi['text'] === '#1F1F1F' && zhi['bg'] === '#FFFFFF' && zhi['danger'] === '#B4453A',
  '纸关键行色值与 styles.css 实现一致');

const moRows = [
  ['#EDEDED', '#0A0A0A', 16.92, '墨 text/#0A0A0A'],
  ['#8A8A8A', '#0A0A0A', 5.74, '墨 text-dim/#0A0A0A'],
  ['#E8756A', '#0A0A0A', 6.77, '墨 danger/#0A0A0A'],
  ['#E0A93E', '#0A0A0A', 9.36, '墨 warning/#0A0A0A'],
  ['#0A0A0A', '#D8D2C4', 13.15, '墨 primary 深字(accent 底)'],
];
for (const [fg, bg, expect, label] of moRows) {
  const got = r2(contrast(fg, bg));
  ok(Math.abs(got - expect) <= 0.015, label + ' = ' + expect + ':1', '实测 ' + got);
}
ok(mo['bg'] === '#0A0A0A' && mo['text'] === '#EDEDED' && mo['accent'] === '#D8D2C4'
  && mo['danger'] === '#E8756A',
  '墨关键行色值与 styles.css 实现一致');

// 硬门槛：全部 ≥4.5
const allRows = [...yanRows, ...zhiRows, ...moRows];
ok(allRows.every(([fg, bg]) => contrast(fg, bg) >= 4.5), '全部核验行 ≥4.5:1 正文门槛');

console.log('\n--- v2.3.1 M1：18 套主题 on-accent 前景 vs accent 底（--on-accent 变量化根治，门槛 ≥4.5:1） ---');
// on-accent = 压在 --accent 底上的前景色（primary/active 按钮、选中列表项/树节点、激活 chip、
// 日历 today、toast）。期望色值事实源 = styles.css 各主题块 --on-accent（防断言与实现漂移）。
// 禁止全局 var(--bg) 一把梭：浅 accent 主题必须单独取深色，否则踩线（该套 var(--bg) 组合仅 4.54）。
// 断言层补洞 ②：主题清单不再硬编码，从 renderer.js THEMES 动态解析 id（单一事实源），
//   并自检「THEMES 套数 = styles.css 实测套数」，防两侧新增主题时清单漂移。
const rendererSrc = fs.readFileSync(path.join(__dirname, 'renderer.js'), 'utf8');
const themesArr = rendererSrc.match(/const THEMES = \[([\s\S]*?)\n\];/);
ok(!!themesArr, 'renderer.js THEMES 数组可解析');
const ON_ACCENT_THEMES = themesArr
  ? [...themesArr[1].matchAll(/id:\s*'([a-z]+)'/g)].map((m) => m[1])
  : [];
ok(ON_ACCENT_THEMES.length === 18, `THEMES 主题清单套数自检（期望 18 套）`, `实际解析 ${ON_ACCENT_THEMES.length} 套`);
let oaMin = 99, oaWhere = '', oaResolved = 0;
for (const id of ON_ACCENT_THEMES) {
  const v = themeVars(id) || {};
  const oa = v['on-accent'], acc = v['accent'];
  if (!oa || !acc) {
    ok(false, `[${id}] --on-accent / --accent 可解析`, `on-accent=${oa || '缺失'} accent=${acc || '缺失'}`);
    continue;
  }
  oaResolved++;
  const got = r2(contrast(oa, acc));
  if (got < oaMin) { oaMin = got; oaWhere = id; }
  ok(got >= 4.5, `[${id}] on-accent ${oa} vs accent ${acc} = ${got}:1 ≥ 4.5`, `实测 ${got}`);
}
ok(oaResolved === ON_ACCENT_THEMES.length, `套数一致性：renderer.js THEMES ${ON_ACCENT_THEMES.length} 套 = styles.css 实测 ${oaResolved} 套`);
ok(oaMin >= 4.5, `${oaResolved} 套 on-accent 前景全部 ≥4.5:1（最低 ${oaMin}:1 @${oaWhere}）`);
// ---------------------------------------------------------------------------
// v3.2 REQ #1：目录树选中行改「12% accent 柔和底 + 左侧 2px 竖条 + accent 混合字」
//   原断言（`on-accent 70% 合成`，登记 10 套已知降级）随实现一起退役 —— 新方案不再把
//   --on-accent 压在 --accent 实底上，改成在柔和底上算混合前景。
//   ★ 断言强度不降反升：从「实测值须与登记数字一致（承认 10 套不达标）」升级为
//     「18 套全部 ≥4.5:1，且色值比例必须与 styles.css 实现逐字一致（防门禁与实现漂移）」。
//   ★ 为什么名字不是纯 accent：12% tint 底上纯 accent 实测最差 3.53:1（sepia），
//     8 套浅色主题跌破正文门槛 → 必须 50% 混合（最差 4.86:1）。本段把这个结论钉成断言。
// ---------------------------------------------------------------------------
const NODE_TINT = 0.12, NODE_NAME_MIX = 0.5, NODE_CARET_MIX = 0.4;
{
  const na = (css.match(/\.node\.active \{([\s\S]*?)\n\}/) || [])[1] || '';
  ok(/background: color-mix\(in srgb, var\(--accent\) 12%, transparent\);/.test(na),
    '★ REQ #1 实现口径：.node.active 底色 = accent 12% 透明混合（与本节复算比例同源）');
  ok(/color: color-mix\(in srgb, var\(--accent\) 50%, var\(--text\)\);/.test(na),
    '★ REQ #1 实现口径：.node.active 文字 = accent 50% + text 50%（纯 accent 会跌破 4.5:1）');
  ok(/box-shadow: inset 2px 0 0 var\(--accent\);/.test(na),
    '★ REQ #1 实现口径：左侧 2px accent 竖条（box-shadow inset，不占布局宽）');
  ok(!/(^|\n)\s*color: var\(--accent\);/.test(na),
    '★ REQ #1 反向钉：.node.active 里不得出现裸 `color: var(--accent)`（那正是 3.53:1 的写法）');

  const mixUnder = (base, over, p) => {
    const b = base.replace('#', '').match(/../g).map((x) => parseInt(x, 16));
    const o = over.replace('#', '').match(/../g).map((x) => parseInt(x, 16));
    const out = b.map((c, i) => Math.round(c * (1 - p) + o[i] * p));
    return '#' + out.map((c) => c.toString(16).padStart(2, '0')).join('');
  };
  let minName = 99, nameWhere = '', minCaret = 99, caretWhere = '', minBar = 99, barWhere = '';
  for (const id of ON_ACCENT_THEMES) {
    const v = themeVars(id) || {};
    if (!v['accent'] || !v['text'] || !v['panel']) continue;
    // 树在侧栏 --panel 上；同时复算 --bg（若某主题将来把树挪到 --bg 上，本断言仍然守得住）
    const tintPanel = mixUnder(v['panel'], v['accent'], NODE_TINT);
    const tintBg = mixUnder(v['bg'] || v['panel'], v['accent'], NODE_TINT);
    const cName = Math.min(
      r2(contrast(mixUnder(v['text'], v['accent'], NODE_NAME_MIX), tintPanel)),
      r2(contrast(mixUnder(v['text'], v['accent'], NODE_NAME_MIX), tintBg)));
    const cCaret = Math.min(
      r2(contrast(mixUnder(v['text'], v['accent'], NODE_CARET_MIX), tintPanel)),
      r2(contrast(mixUnder(v['text'], v['accent'], NODE_CARET_MIX), tintBg)));
    // 左侧竖条 = 纯 accent，属「图形元素」→ WCAG 1.4.11 门槛 3:1
    const cBar = Math.min(r2(contrast(v['accent'], tintPanel)), r2(contrast(v['accent'], tintBg)));
    if (cName < minName) { minName = cName; nameWhere = id; }
    if (cCaret < minCaret) { minCaret = cCaret; caretWhere = id; }
    if (cBar < minBar) { minBar = cBar; barWhere = id; }
    ok(cName >= 4.5, `[${id}] .node.active 名字（accent 50% 合成）on 12% 底 = ${cName}:1 ≥ 4.5`, `实测 ${cName}`);
    ok(cCaret >= 4.5, `[${id}] .node.active .caret（accent 40% 合成）on 12% 底 = ${cCaret}:1 ≥ 4.5`, `实测 ${cCaret}`);
    ok(cBar >= 3.0, `[${id}] .node.active 左侧竖条（纯 accent）on 12% 底 = ${cBar}:1 ≥ 3.0`, `实测 ${cBar}`);
  }
  ok(minName >= 4.5 && minCaret >= 4.5,
    `★ v3.2 REQ #1：18 套选中态正文级前景全部 ≥4.5:1（名字最低 ${minName}@${nameWhere}、caret 最低 ${minCaret}@${caretWhere}）`);
  ok(minBar >= 3.0, `★ v3.2 REQ #1：18 套选中竖条（图形元素）全部 ≥3:1（最低 ${minBar}@${barWhere}）`);
}

// 半透明派生前景（.item.active .d 80%）必须 alpha 混到底色再算（项目既有教训）。
// 已知降级（如实登记，不谎报达标）：80% 合成 6 套低于 4.5:1 —— 系历史半透明用法遗留，
//   主理人裁决不在本轮治理。断言 = 实测值须与登记数字一致（±0.015）。
const MIX_UNDER_80 = { paper: 3.85, celadon: 3.96, sepia: 4.04, green: 4.05, sujuan: 4.43, yuguo: 4.45 };
{
  const mix = (fg, bg, p) => {
    const f = fg.replace('#', '').match(/../g).map((x) => parseInt(x, 16));
    const b = bg.replace('#', '').match(/../g).map((x) => parseInt(x, 16));
    const out = f.map((c, i) => Math.round(c * p + b[i] * (1 - p)));
    return '#' + out.map((c) => c.toString(16).padStart(2, '0')).join('');
  };
  let bad80 = 0;
  for (const id of ON_ACCENT_THEMES) {
    const v = themeVars(id) || {};
    if (!v['on-accent'] || !v['accent']) continue;
    const c80 = r2(contrast(mix(v['on-accent'], v['accent'], 0.8), v['accent']));
    const e80 = MIX_UNDER_80[id];
    if (e80 !== undefined) {
      ok(Math.abs(c80 - e80) <= 0.015, `[${id}] .item.active .d 80% 合成 = ${c80}:1 —— 已知降级（登记 ${e80}，非本轮引入，下轮治理）`);
      if (c80 < 4.5) bad80++;
    } else {
      ok(c80 >= 4.5, `[${id}] .item.active .d 80% 合成 = ${c80}:1 ≥ 4.5`, `实测 ${c80}`);
    }
  }
  ok(bad80 === 6, `已知降级台账核验：80% 合成 ${bad80}/6 套低于 4.5:1（与登记一致）`);
}

console.log('\n' + '='.repeat(60));
console.log(`断言：${pass} 通过 / ${fail} 失败`);
if (fail) { console.log('\n失败明细：'); for (const f of fails) console.log('  - ' + f); }
console.log(fail ? '\n结果：FAIL' : '\n结果：ALL PASS');
process.exit(fail ? 1 : 0);
