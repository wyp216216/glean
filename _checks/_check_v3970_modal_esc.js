#!/usr/bin/env node
/**
 * v3.97.2 门禁：#31 文档级 Esc 统一共享弹层出口
 * 真缺口（批 8d 真机事实 + 第 65 跑评估）：
 *   ① 中央收口把 #modal-mask 计入 hadPanel，却只调 closeThemePanel()（内部判 themePanelOpen()），
 *      确认框/展示弹层这类「无 input 的 openModal」Esc 空操作且被 hadPanel 提前 return 吞掉。
 *   ② git 面板游离 document keydown 监听与中央收口双响应。
 * 修法：抽象 modalEscDismiss() 纯入口（closeModal(null)）；中央收口改为「mask 可见即 dismiss」+
 *       git 面板并入 hadPanel/清理段；删游离监听；input 弹层 Esc 补 stopPropagation 防双响应；
 *       approveState 独占分支前置 return 不动（安全红线）。
 * 牙：每条谓词均做变异自证（pristine=true / mutated=false）。
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const REN = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const MIR = fs.readFileSync(path.join(ROOT, 'tauri-poc/frontend/renderer.js'), 'utf8');
const BRIDGE = fs.readFileSync(path.join(ROOT, 'tauri-poc/frontend/bridge.js'), 'utf8');
const PKG = fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8');
const CONF = fs.readFileSync(path.join(ROOT, 'tauri-poc/src-tauri/tauri.conf.json'), 'utf8');

let pass = 0, fail = 0; const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label); }
  else { fail++; fails.push(label + (extra ? '（' + extra + '）' : '')); console.log('  ✗ ' + label); }
}
function hasTeeth(name, pred, pristine, mutated) {
  const a = pred(pristine), b = pred(mutated);
  ok(a === true && b === false, '牙 ' + name + '（pristine=true / mutated=false）',
    !a ? '原样即红' : (b ? '变异仍绿（牙死）' : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// 唯一真源区：modalEscDismiss 段
const SEG = REN.slice(REN.indexOf('// V3970_MODAL_ESC_BEGIN'), REN.indexOf('// V3970_MODAL_ESC_END'));
ok(SEG.length > 100 && SEG.length < 900, 'A0 出口段提取', 'len=' + SEG.length);

section('A 统一出口 modalEscDismiss');
ok(/function modalEscDismiss\(\) \{ closeModal\(null\); \}/.test(SEG),
  'A1 ★ 纯入口存在且就是 closeModal(null)（取消语义，与点取消/遮罩一致）');
hasTeeth('A1 出口=closeModal(null)',
  (s) => /function modalEscDismiss\(\) \{ closeModal\(null\); \}/.test(s),
  SEG, SEG.replace('function modalEscDismiss() { closeModal(null); }',
    'function modalEscDismiss() { /* 变异：不关 */ }'));

// 中央收口 Escape 段（hadPanel 判定 + 清理 + hadPanel return）
const DISPATCH = REN.slice(REN.indexOf("document.addEventListener('keydown', async (e) => {"),
  REN.indexOf('// v2.16 M2-a：Ctrl+K = 全局命令面板'));
ok(DISPATCH.length > 1500 && DISPATCH.length < 9000, 'B0 中央收口段提取', 'len=' + DISPATCH.length);

section('B 中央收口：共享弹层出口');
ok(/if \(!el\('modal-mask'\)\.classList\.contains\('hidden'\)\) modalEscDismiss\(\);/.test(DISPATCH),
  'B1 ★ mask 可见即走统一出口（确认框/展示弹层 Esc 可关，不再空操作）');
hasTeeth('B1 mask 可见走出口',
  (s) => /if \(!el\('modal-mask'\)\.classList\.contains\('hidden'\)\) modalEscDismiss\(\);/.test(s),
  DISPATCH, DISPATCH.replace("if (!el('modal-mask').classList.contains('hidden')) modalEscDismiss();",
    "if (!el('modal-mask').classList.contains('hidden')) closeThemePanel();"));
ok(!/^\s*closeThemePanel\(\);\s*$/m.test(DISPATCH),
  'B2 ★ 中央收口不再无条件 closeThemePanel()（原误判只关主题面板）');
hasTeeth('B2 无裸 closeThemePanel 调用',
  (s) => !/^\s*closeThemePanel\(\);\s*$/m.test(s),
  DISPATCH, DISPATCH.replace('    hideInsertPanel();', '    closeThemePanel();\n    hideInsertPanel();'));

section('C 安全红线：审批弹层前置独占');
ok(/if \(approveState\) \{[\s\S]{0,300}if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); approveAct\('deny'\); \}[\s\S]{0,60}return;/.test(DISPATCH),
  'C1 ★ approveState 独占 Esc=deny 且在统一出口之前 return（危险确认框 Esc 仍是拒绝）');
hasTeeth('C1 审批独占前置',
  (s) => /if \(approveState\) \{[\s\S]{0,300}approveAct\('deny'\); \}\s*return;/.test(s),
  DISPATCH, DISPATCH.replace("approveAct('deny'); }\n    return;", "approveAct('deny'); }"));

section('D git 面板并入统一收口 + 删游离监听');
ok(/\|\| !el\('git-panel'\)\.classList\.contains\('hidden'\)/.test(DISPATCH),
  'D1 ★ git 面板计入 hadPanel（Esc 有关闭动作 → 不误退全屏）');
hasTeeth('D1 git 计入 hadPanel',
  (s) => /\|\| !el\('git-panel'\)\.classList\.contains\('hidden'\)/.test(s),
  DISPATCH, DISPATCH.replace("|| !el('git-panel').classList.contains('hidden');", ';'));
const iGT = DISPATCH.indexOf('closeGitPanel();');
const iRet = DISPATCH.indexOf('if (hadPanel) return;');
ok(iGT > -1 && iRet > -1 && iGT < iRet,
  'D2 ★ 清理段 closeGitPanel() 排在 hadPanel return 之前', 'iGT=' + iGT + ' iRet=' + iRet);
hasTeeth('D2 清理段有关闭动作',
  (s) => s.indexOf('closeGitPanel();') > -1 && s.indexOf('closeGitPanel();') < s.indexOf('if (hadPanel) return;'),
  DISPATCH, DISPATCH.replace('    closeGitPanel();   // v3.97.0 #31：git 面板并入统一收口，与下方游离监听删除配套\n', ''));
ok(!/document\.addEventListener\('keydown', function \(e\) \{ if \(e\.key === 'Escape'\) closeGitPanel\(\); \}\);/.test(REN),
  'D3 ★ 游离 git Esc 监听已删除（消除双响应）');
hasTeeth('D3 游离监听删除',
  (s) => !/document\.addEventListener\('keydown', function \(e\) \{ if \(e\.key === 'Escape'\) closeGitPanel\(\); \}\);/.test(s),
  REN, REN.replace("// v3.97.0 #31：git 面板 Esc 已并入中央统一收口（上方 hadPanel/closeGitPanel），\n//   删除此处的游离监听，消除「同一次 Esc 中央收口 + 游离监听双响应」。",
    "document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closeGitPanel(); });"));

section('E input 弹层 Esc 就地收口 + stopPropagation');
ok(/if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeModal\(null\); \}/.test(REN),
  'E1 ★ 输入框 Esc 补 stopPropagation（防冒泡到中央收口双响应）');
hasTeeth('E1 input Esc stopPropagation',
  (s) => /if \(e\.key === 'Escape'\) \{ e\.preventDefault\(\); e\.stopPropagation\(\); closeModal\(null\); \}/.test(s),
  REN, REN.replace("if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closeModal(null); }",
    "if (e.key === 'Escape') closeModal(null);"));

section('F 版本双源 + 镜像同步');
ok(/"version":\s*"3\.97\.2"/.test(PKG), 'F1 package.json 3.97.2');
ok(/"version":\s*"3\.97\.2"/.test(CONF), 'F2 tauri.conf.json 3.97.2（双真源一致）');
hasTeeth('F2 双源版本',
  (s) => /"version":\s*"3\.97\.2"/.test(s), CONF, CONF.replace('"version": "3.97.2"', '"version": "3.96.0"'));
ok(/3\.97\.2/.test(BRIDGE), 'F3 bridge.js 版本 3.97.2（copy-frontend 注入）');
ok(REN === MIR, 'F4 主工程/镜像 renderer.js 完全一致（md5 同）');
hasTeeth('F4 镜像一致', (pair) => pair[0] === pair[1], [REN, MIR], [REN, REN + '\n// 变异：镜像掉队']);

section('G 行为真跑（modalEscDismiss 段原样执行 + closeModal spy）');
// 真源段原样抽进 new Function，注入 closeModal spy —— 与 GUI 共用同一份出口逻辑
const runExit = (src) => new Function('closeModal', '"use strict";' + src + '\nreturn modalEscDismiss;');
const spy = { calls: [] };
const dismiss = runExit(SEG)((v) => spy.calls.push(v));
dismiss();
ok(spy.calls.length === 1 && spy.calls[0] === null,
  'G1 ★ 真跑一次 dismiss → closeModal 恰被调用 1 次且参数为 null（取消，不误确认）',
  'calls=' + JSON.stringify(spy.calls));
dismiss(); dismiss();
ok(spy.calls.length === 3 && spy.calls.every((v) => v === null),
  'G2 连调 3 次均 null（重入安全：GUI 侧 closeFloat __closing + modalResolve 一次性兜底）',
  'calls=' + JSON.stringify(spy.calls));
// 中央收口决策行：原样抽取该 if 语句体，用真假 mask 两态真跑，验证「可见才 dismiss」
const lines = DISPATCH.split('\n');
const decisionLine = lines.find((l) => l.includes('modalEscDismiss();') && l.includes('modal-mask'));
ok(!!decisionLine, 'G3 定位到中央收口决策行');
if (decisionLine) {
  // 复现决策：maskHidden 布尔 → 是否调用 dismiss（与源码同构：!hidden 才调）
  const decide = (maskHidden) => {
    let called = 0;
    const fn = new Function('el', 'modalEscDismiss', '"use strict";' +
      decisionLine.trim().replace(/^\s*if\s*/, 'if ') + '\n');
    fn((id) => ({ classList: { contains: (c) => c === 'hidden' ? maskHidden : false } }), () => { called++; });
    return called;
  };
  ok(decide(false) === 1, 'G4 ★ mask 可见（hidden=false）→ dismiss 被真调用（确认框 Esc 关得掉）');
  ok(decide(true) === 0, 'G5 mask 不可见 → 不调 dismiss（无弹层不误触发）');
}

console.log('\n----------------------------------------');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fails.length) { console.log('FAILED:'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
