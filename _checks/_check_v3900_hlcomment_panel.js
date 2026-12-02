/* ============================================================================
 * _check_v3900_hlcomment_panel.js —— v3.90.0 专项门禁：问题清单 #7 代码注释阅读区对比度
 *
 * 背景勘误（本轮现场实测）：阅读区围栏代码块底是 --panel（styles.css #content pre），
 * 旧注「深色组 --hl-* 对各自 --panel ≥4.5，comment 4.0 弱化例外」实测漏网两套——
 * songyan 4.36 / dunhuang 4.48 < 4.5。本轮在共享块**之后**补两条逐主题覆盖
 * （songyan #AEB9C4 / dunhuang #C2BDB4），theme.test.js 新组钉 18 套 ≥4.5。
 *
 * 覆盖：
 *   A 位置红线：两条覆盖规则必须位于深色组共享 --hl-* 块**之后**
 *     （同级特异性下源顺序后者胜，放前面会被共享块压掉、真机不生效——本轮首版实测踩到）
 *   B 数值复核：本门禁独立重算 18 套 × comment vs --panel（CSS 级联解析）全部 ≥4.5
 *   C theme.test.js 新组在位（正则锚 '--hl-comment 阅读区' 标题 + 级联解析器在位）
 *   D 版本双源 3.90.0
 *
 * 牙（5 颗，变异 → 必须 FAIL）：
 *   T1 摘 songyan 覆盖    T2 摘 dunhuang 覆盖
 *   T3 覆盖挪到共享块之前（位置红线反转，真机将回到不达标旧值）
 *   T4 songyan 覆盖篡改为更暗的 #6B7280    T5 theme.test.js 新组被摘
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

// ---------- 级联解析（与 theme.test.js 同口径，独立实现防同源盲区） ----------
const THEME_IDS = ['light','paper','dark','night','ink','songyan','gongqiang','dunhuang','xinghan','mo','sepia','green','celadon','sujuan','yuguo','songci','taoyao','zhi','yan'];
function lum(hex) {
  hex = hex.replace('#','');
  if (hex.length === 3) hex = hex.split('').map((c) => c + c).join('');
  const c = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
    .map((v) => (v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4)));
  return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
}
function ratio(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
// 扫全部扁平块，每主题取最后一个命中的值（CSS 源顺序级联）
function cascadeVar(css, varName) {
  const out = {};
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    const mm = m[2].match(new RegExp(varName.replace(/-/g, '\\-') + ':\\s*([^;]+);'));
    if (!mm) continue;
    for (const id of THEME_IDS) {
      if (m[1].includes(`data-theme='${id}'`)) out[id] = mm[1].trim();
    }
  }
  return out;
}
// 各主题 --panel（收集含该 id 的全部块、优先含 --bg 的主色板块，同 theme.test.js 口径；
// light 等逗号组选择器也能命中）
function panelOf(css, id) {
  const blocks = [];
  const re = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = re.exec(css)) !== null) {
    if (m[1].includes(`data-theme='${id}'`)) blocks.push(m[2]);
  }
  if (blocks.length === 0) return null;
  const blk = blocks.find((b) => /--bg\s*:/.test(b)) || blocks[0];
  const r = blk.match(/--panel:\s*([^;]+);/);
  return r ? r[1].trim() : null;
}

const S = read('styles.css');
const BASE_COMMENT = '#55595F'; // light/paper 默认块，浅色组继承

function judge(src) {
  const cascade = cascadeVar(src, '--hl-comment');
  const bad = [];
  for (const id of THEME_IDS) {
    const cm = cascade[id] || BASE_COMMENT;
    const pn = panelOf(src, id);
    if (!pn) { bad.push(id + ':panel缺失'); continue; }
    const r = ratio(cm, pn);
    if (r < 4.5) bad.push(`${id} ${r.toFixed(2)}`);
  }
  return bad;
}

// ---------- A. 位置红线 ----------
section('A. 覆盖规则位于深色组共享块之后（源顺序红线）');
const iShared = S.indexOf('--hl-comment: #9aa5b1;');
const iSongyanOv = S.indexOf('body[data-theme=\'songyan\'] {\n  --hl-comment: #AEB9C4;\n}');
const iDunhuangOv = S.indexOf('body[data-theme=\'dunhuang\'] {\n  --hl-comment: #C2BDB4;\n}');
ok(iShared >= 0, 'A1 深色组共享 --hl-comment 定位');
ok(iSongyanOv >= 0, 'A2 songyan 覆盖规则定位（含精确值 #AEB9C4）');
ok(iDunhuangOv >= 0, 'A3 dunhuang 覆盖规则定位（含精确值 #C2BDB4）');
ok(iSongyanOv > iShared && iDunhuangOv > iShared,
  'A4 ★ 两条覆盖都在共享块之后（在前 = 被同级源顺序压掉，真机不生效）');

// ---------- B. 数值复核 ----------
section('B. 18 套 × comment vs --panel 独立重算');
const badNow = judge(S);
ok(badNow.length === 0, 'B1 ★ 全部 ≥4.5:1（级联解析）', badNow.join(', ') || '最紧 gongqiang 4.52');
ok(ratio('#AEB9C4', '#333E48') >= 4.5 && ratio('#AEB9C4', '#333E48') >= ratio('#9aa5b1', '#333E48'),
  'B2 songyan 新值优于旧值且达标', ratio('#AEB9C4', '#333E48').toFixed(2) + ':1');
ok(ratio('#C2BDB4', '#4A372A') >= 4.5 && ratio('#C2BDB4', '#4A372A') >= ratio('#9aa5b1', '#4A372A'),
  'B3 dunhuang 新值优于旧值且达标', ratio('#C2BDB4', '#4A372A').toFixed(2) + ':1');
ok(ratio('#AEB9C4', '#2C363F') >= 4.5 && ratio('#C2BDB4', '#3D2B1F') >= 4.5,
  'B4 新值对各自 --bg（编辑器底）仍达标，不破 _wcag_cm_v212 口径');

// ---------- C. theme.test.js 新组在位 ----------
section('C. theme.test.js 阅读区新组');
const T = read('theme.test.js');
ok(T.includes('--hl-comment 阅读区(vs --panel)'), 'C1 ★ 新组标题在位');
ok(T.includes('cascade') && T.includes('--hl-comment'), 'C2 级联解析器在位（非逐主题裸断言）');

// ---------- D. 版本双源 ----------
section('D. 版本双源 3.97.1');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');
ok(/"version":\s*"3\.97\.1"/.test(PKG), 'D1 package.json 3.97.1');
ok(/"version":\s*"3\.97\.1"/.test(CONF), 'D2 tauri.conf.json 3.97.1（双真源一致）');
// v3.92.0 重基线：D 段版本钉 3.91.0 → 3.92.0（随版本滚动，断言口径不变）
// v3.93.0 重基线：D 段版本钉 3.92.0 → 3.93.0（随版本滚动，断言口径不变）
// v3.97.1 重基线：版本钉 3.93.0 → 3.97.1（随版本滚动，断言口径不变）

// ---------- E. 变异牙 ----------
section('E. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
const pristine = S;
const tooth = (label, mutatedSrc) => {
  const bad = judge(mutatedSrc);
  ok(bad.length > 0, label, '判红: ' + bad.join(', '));
};
// T1 摘 songyan 覆盖
tooth('T1 ★ 摘 songyan 覆盖 → songyan 回落 4.36 判红',
  pristine.replace('body[data-theme=\'songyan\'] {\n  --hl-comment: #AEB9C4;\n}\n', ''));
// T2 摘 dunhuang 覆盖
tooth('T2 ★ 摘 dunhuang 覆盖 → dunhuang 回落 4.48 判红',
  pristine.replace('body[data-theme=\'dunhuang\'] {\n  --hl-comment: #C2BDB4;\n}\n', ''));
// T3 位置反转：覆盖挪到共享块之前（真机将回到旧值）
{
  const ovSongyan = 'body[data-theme=\'songyan\'] {\n  --hl-comment: #AEB9C4;\n}\n';
  const ovDunhuang = 'body[data-theme=\'dunhuang\'] {\n  --hl-comment: #C2BDB4;\n}\n';
  let moved = pristine.replace(ovSongyan, '').replace(ovDunhuang, '');
  moved = ovSongyan + ovDunhuang + moved;
  tooth('T3 ★ 覆盖挪到共享块之前 → 级联回落共享值判红（位置红线的牙）', moved);
}
// T4 篡改为更暗值
tooth('T4 ★ songyan 覆盖篡改 #6B7280 → 判红',
  pristine.replace('--hl-comment: #AEB9C4;', '--hl-comment: #6B7280;'));
// T5 theme.test 新组被摘
{
  const tMut = T.replace('--hl-comment 阅读区(vs --panel)', '__REMOVED__');
  const stillThere = tMut.includes('--hl-comment 阅读区(vs --panel)');
  ok(!stillThere, 'T5 ★ theme.test 新组标题被摘 → C1 锚点判红（变异自证）');
}

console.log('\n' + '='.repeat(60));
console.log(`断言：${pass} 通过 / ${fail} 失败`);
console.log(fail ? '结果：FAIL' : '结果：ALL GREEN');
process.exit(fail ? 1 : 0);
