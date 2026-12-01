'use strict';
/* ============================================================================
 * _check_v3291_settings_ui.js —— v3.29.1「设置壳：图床独立 Tab + 平台偏好」专项门禁
 *
 * 背景（用户真机反馈两问）：
 *   ① 云同步页「平台 GitHub/Gitee」钮：绑定未成型（owner/repo 未凑齐）时切平台被
 *      saveBinding 补全校验拦死（toast「请先填写用户名与仓库名」）→ 选不了。
 *      修法：未绑定时平台/认证选择落到本地偏好（settings.syncBindPlatform /
 *      syncBindAuthMode），凑齐建绑定时（wireBinding collect）采用偏好落地。
 *   ② 图床区按 v2.5 R8 混挂 GitHub/Gitee 页，用户反馈「放在 github 下不太好」
 *      → 抽离成独立「图床」Tab（TABS 增 image 页，reHomeSections 图床区常驻
 *      panes.image；同步区仍按绑定平台重挂载）。
 *
 * ★ 红线（本批钉死）：
 *   · 平台钮未绑定分支必须 persist 偏好并重渲染（不许静默吞点击）
 *   · §10.2 认证矩阵防线偏好版：平台偏好切 github 时 password 偏好重置为 token
 *   · 建绑定时 platform/authMode 双回落偏好（cur.platform || settings.* || 'github'/'token'）
 *   · 图床区常驻 panes.image（不许再回平台页混挂）
 *   · tabReadiness 增 image 就绪项（启用+仓库齐+平台凭据）
 *   · ERR_ROUTE 1002 未绑定时按平台偏好指路
 *
 * 口径：fs 直读 renderer.js；只做静态 + 带牙变异自证（不跑 vm——设置壳依赖
 * DOM/设置上下文，E2 基线不动，真机走人工验收轮）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const read = (p) => { try { return fs.readFileSync(path.join(__dirname, '..', p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const REN = read('renderer.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function fnBody(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return '';
  const j = src.indexOf('\n  }', i);
  const j2 = src.indexOf('\n    }', i);
  // 取两层候选里更近的（fnBody 粗切，牙变异用整段 src 更稳）
  return src.slice(i, Math.min(i + 4000));
}
function teeth(checkFn, from, to, label) {
  const mutated = REN.split(from).join(to);
  if (mutated === REN) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail, heldFails = fails.length;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

const TABS = fnBody(REN, "const TABS = [");
const READY = fnBody(REN, 'function tabReadiness()');
const BINDPLAT = fnBody(REN, 'function renderBindPlat()');
const BINDMODE = fnBody(REN, 'function renderBindMode()');
const REHOME = fnBody(REN, 'function reHomeSections()');
const ERR1002 = fnBody(REN, '1002: () => {');
const COLLECT = (function () {
  const i = REN.indexOf('collect: (v) => {\n          // 四字段联动');
  return i >= 0 ? REN.slice(i, i + 900) : '';
})();

section('A 静态（v3.29.1 设置壳）');

// A1：TABS 恰等四页且顺序钉死（GitHub / Gitee / 图床 / 通用）
ok(/key: 'github'[\s\S]*?key: 'gitee'[\s\S]*?key: 'image', label: '图床'[\s\S]*?key: 'common'/.test(TABS),
  'A1 TABS 四页顺序钉死（GitHub→Gitee→图床→通用，图床独立页）');

// A2：tabReadiness 增 image 就绪项（启用 + 仓库齐 + 平台凭据）
ok(/image: !!\(ir\.enabled && ir\.owner && ir\.repo && credAvailable\(ir\.platform \|\| 'github'\)\)/.test(READY),
  'A2 tabReadiness.image = 启用+owner+repo+平台凭据（四条件与）');

// A3：renderBindPlat 平台钮高亮回落偏好（未绑定时反映 syncBindPlatform；锚高亮行防撞 pNow 同类串）
ok(/const p = b\.platform \|\| settings\.syncBindPlatform \|\| 'github';/.test(BINDPLAT),
  'A3 平台钮高亮：绑定平台 → 本地偏好 → github 三级回落');

// A4：平台钮未绑定分支 persist 偏好 + §10.2 password 重置 + 重渲染
ok(BINDPLAT.includes("if (!bNow.owner || !bNow.repo) {")
  && BINDPLAT.includes('persist(prefPatch)')
  && /prefPatch\.syncBindAuthMode = 'token'/.test(BINDPLAT)
  && BINDPLAT.includes('renderBindPlat();') && BINDPLAT.includes('renderBindMode();'),
  'A4 未绑定切平台 → persist 偏好（含 §10.2 password 重置）+ 双重渲染（不吞点击）');

// A5：认证钮未绑定分支 persist 偏好（syncBindAuthMode）
ok(BINDMODE.includes('persist({ syncBindAuthMode: m })')
  && BINDMODE.includes("b.authMode || settings.syncBindAuthMode || 'token'")
  && BINDMODE.includes("renderBindPlat(); // password 模式仅 Gitee"),
  'A5 认证钮未绑定 → persist 认证偏好 + 平台钮联动复核');

// A6：wireBinding collect 建绑定时双回落偏好
ok(/platform: cur\.platform \|\| settings\.syncBindPlatform \|\| 'github'/.test(COLLECT)
  && /authMode: cur\.authMode \|\| settings\.syncBindAuthMode \|\| 'token'/.test(COLLECT),
  'A6 建绑定时 platform/authMode 双回落本地偏好（凑齐即落地）');

// A7：reHomeSections 图床区常驻图床页
ok(REHOME.includes("panes.image.appendChild(imgSection)")
  && !/ip === 'gitee'/.test(REHOME),
  'A7 图床区常驻 panes.image（不再按图床平台混挂 GitHub/Gitee 页）');

// A8：ERR_ROUTE 1002 未绑定按偏好指路
ok(ERR1002.includes("settings.syncBindPlatform || 'github'"),
  'A8 1002 指路：绑定平台 → 偏好 → github（选了 Gitee 不再被指去 GitHub 页）');

section('C 带牙（6 组变异自证）');

teeth((s) => {
  const t = fnBody(s, "const TABS = [");
  ok(/key: 'image', label: '图床'/.test(t), '牙内 A1');
}, "      { key: 'image', label: '图床' },\n", '',
  '牙1 摘「图床」Tab 行 → A1 红');

teeth((s) => {
  const b = fnBody(s, 'function renderBindPlat()');
  ok(/const p = b\.platform \|\| settings\.syncBindPlatform \|\| 'github';/.test(b), '牙内 A3');
}, "b.platform || settings.syncBindPlatform || 'github'", "b.platform || 'github'",
  '牙2 摘平台钮偏好回落 → A3 红');

teeth((s) => {
  const b = fnBody(s, 'function renderBindPlat()');
  ok(b.includes('persist(prefPatch)'), '牙内 A4');
}, "persist(prefPatch);", "void prefPatch;",
  '牙3 平台偏好不落 persist → A4 红');

teeth((s) => {
  const r = fnBody(s, 'function reHomeSections()');
  ok(r.includes("panes.image.appendChild(imgSection)"), '牙内 A7');
}, "panes.image.appendChild(imgSection);", "panes.github.appendChild(imgSection);",
  '牙4 图床区塞回 GitHub 页 → A7 红');

teeth((s) => {
  ok(/platform: cur\.platform \|\| settings\.syncBindPlatform/.test(s.slice(s.indexOf('collect: (v) => {\n          // 四字段联动'), s.indexOf('collect: (v) => {\n          // 四字段联动') + 900)), '牙内 A6');
}, "platform: cur.platform || settings.syncBindPlatform || 'github'", "platform: cur.platform || 'github'",
  '牙5 建绑定摘平台偏好回落 → A6 红');

teeth((s) => {
  const r = fnBody(s, 'function tabReadiness()');
  ok(/image: !!\(ir\.enabled/.test(r), '牙内 A2');
}, "image: !!(ir.enabled && ir.owner && ir.repo && credAvailable(ir.platform || 'github')),", '',
  '牙6 摘 image 就绪项 → A2 红');

console.log('\n============================================');
console.log('v3.29.1 设置壳门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fails.length) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); process.exit(1); }
