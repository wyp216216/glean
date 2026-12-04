/* ============================================================================
 * _check_v3880_mermaid12_lib.js —— v3.88.0 专项门禁：mermaid 10.9.3 → 12.3.0 升级
 *
 * 覆盖（#9 升级轮，需求池 §二十五 U1–U4 + §三十一 U5 的静态面）：
 *   A 库产物：12.3.0 真身在库（版本字面 ×2 / esbuild IIFE 标记 / globalThis["mermaid"]
 *     挂载点保留——懒加载链读 window.mermaid，挂载丢了整个 mermaid 面全灭）
 *   B 渲染层：layout:'dagre' 钉子在 mermaidInitOptions 内（12.0 起 ELK 升默认、画风不同，
 *     不钉则老文档换画风）；startOnLoad:false / suppressErrorRendering:true / securityLevel
 *     三条既有红线不被升级顺手带走
 *   C 懒加载：MERMAID_LIB_SRC 仍指本地 lib/mermaid/mermaid.min.js（零 CDN）
 *   D 版本双源：package.json 与 tauri-poc/src-tauri/tauri.conf.json 同为 3.88.0
 *
 * 牙（5 颗，变异 → 必须 FAIL）：
 *   T1 layout:'dagre' 钉子被摘     T2 库内挂载点被改    T3 懒加载路径被换成 CDN
 *   T4 suppressErrorRendering 被摘  T5 库内版本字面被换回 10.9.3
 * 运行时验收（U1–U5 / 主题跟随）不在本文件：_probe_v3880_mermaid12.js + _probe_v3600。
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

const LIB = read('lib/mermaid/mermaid.min.js');
const R = read('renderer.js');

// ---------- A. 库产物 ----------
section('A. mermaid 12.3.0 库产物');
const VER_COUNT = (LIB.match(/"12\.3\.0"/g) || []).length;
ok(VER_COUNT === 3, 'A1 ★ 库内版本字面 "12.3.0" 恰 3 处（现场计数）',
  String(VER_COUNT));
ok(LIB.indexOf('__esbuild_esm_mermaid_nm') >= 0, 'A2 ★ esbuild IIFE 标记在库（12.x 产物形态，非 10.x UMD）');
ok(/globalThis\["mermaid"\]\s*=\s*globalThis\.__esbuild_esm_mermaid_nm\["mermaid"\]\.default/.test(LIB.slice(-600)),
  'A3 ★ 尾部 globalThis["mermaid"] 挂载点保留（懒加载链读 window.mermaid）');
ok(LIB.indexOf('registerLayoutLoaders') >= 0, 'A4 registerLayoutLoaders 在导出面（12.x 特征；dagre 为内置默认）');
ok(LIB.length > 4 * 1024 * 1024, 'A5 库体积与 12.x 量级一致（>4MB；10.9.3 约 3.3MB）',
  (LIB.length / 1048576).toFixed(1) + 'MB');

// ---------- B. 渲染层红线 ----------
section('B. 渲染层（renderer.js）');
const iInit = R.indexOf('function mermaidInitOptions');
const iRender = R.indexOf('function mermaidApplyTheme');
ok(iInit >= 0 && iRender > iInit, 'B0 mermaidInitOptions 函数定位');
const INIT_SEG = R.slice(iInit, iRender);
ok(/layout:\s*'dagre'/.test(INIT_SEG), "B1 ★ layout:'dagre' 钉子写在 mermaidInitOptions 内（ELK 默认化不改画风）");
ok(/startOnLoad:\s*false/.test(INIT_SEG), 'B2 startOnLoad:false 仍在（渲染时机自控）');
ok(/suppressErrorRendering:\s*true/.test(INIT_SEG), 'B3 suppressErrorRendering:true 仍在（错误图画不进 body）');
ok(/securityLevel:\s*'strict'/.test(INIT_SEG), 'B4 securityLevel:\'strict\' 仍在');
ok(/theme:\s*hasVars \? 'base' : 'neutral'/.test(INIT_SEG), 'B5 v3.60 主题跟随口径未被升级带走');

// ---------- C. 懒加载 ----------
section('C. 懒加载路径');
ok(/const MERMAID_LIB_SRC = 'lib\/mermaid\/mermaid\.min\.js'/.test(R), 'C1 ★ 仍走本地库（零 CDN）');

// ---------- D. 版本双源 ----------
section('D. 版本双源 3.99.1');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');
ok(/"version":\s*"3\.99\.1"/.test(PKG), 'D1 package.json 3.99.1');
ok(/"version":\s*"3\.99\.1"/.test(CONF), 'D2 tauri.conf.json 3.99.1（双真源一致）');
// v3.90.0 重基线：D 段版本钉 3.88.0 → 3.90.0（版本双真源检查随版本滚动，断言口径不变）
// v3.92.0 重基线：D 段版本钉 3.91.0 → 3.92.0（随版本滚动，断言口径不变）
// v3.93.0 重基线：D 段版本钉 3.92.0 → 3.93.0（随版本滚动，断言口径不变）
// v3.97.2 重基线：版本钉 3.93.0 → 3.99.1（随版本滚动，断言口径不变）

// ---------- E. 变异牙 ----------
section('E. ★ hasTeeth 5 组（变异 → 必须 FAIL）');
function tooth(label, mutate) {
  const pristineSrc = { lib: LIB, r: R, pkg: PKG, conf: CONF };
  let mutated;
  try { mutated = mutate(pristineSrc); } catch (e) { ok(false, label + '（变异构造抛异常）', String(e.message)); return; }
  const judge = (s) =>
    (s.lib.match(/"12\.3\.0"/g) || []).length === VER_COUNT
    && s.lib.indexOf('__esbuild_esm_mermaid_nm') >= 0
    && /globalThis\["mermaid"\]/.test(s.lib.slice(-600))
    && /layout:\s*'dagre'/.test(s.r.slice(s.r.indexOf('function mermaidInitOptions'), s.r.indexOf('function mermaidApplyTheme')))
    && /const MERMAID_LIB_SRC = 'lib\/mermaid\/mermaid\.min\.js'/.test(s.r)
    && /suppressErrorRendering:\s*true/.test(s.r.slice(s.r.indexOf('function mermaidInitOptions'), s.r.indexOf('function mermaidApplyTheme')));
  const pristine = judge(pristineSrc);
  const mut = judge(mutated);
  ok(pristine === true && mut === false, label, 'pristine=' + pristine + ' mutated=' + mut);
}
tooth('有牙自证：T1 layout:\'dagre\' 钉子被摘（ELK 接管画风）',
  (s) => ({ ...s, r: s.r.replace("layout: 'dagre',", '') }));
tooth('有牙自证：T2 库内挂载点被改（懒加载读不到 window.mermaid）',
  (s) => ({ ...s, lib: s.lib.replace('globalThis["mermaid"] = globalThis.__esbuild_esm_mermaid_nm["mermaid"].default;', '') }));
tooth('有牙自证：T3 懒加载路径被换成 CDN（离线即灭）',
  (s) => ({ ...s, r: s.r.replace("const MERMAID_LIB_SRC = 'lib/mermaid/mermaid.min.js';", "const MERMAID_LIB_SRC = 'https://cdn.example/mermaid.min.js';") }));
tooth('有牙自证：T4 suppressErrorRendering 被摘（错误图画进 body）',
  (s) => ({ ...s, r: s.r.replace('suppressErrorRendering: true,', '') }));
tooth('有牙自证：T5 库内版本字面被换回 10.9.3（回滚未走门禁）',
  (s) => ({ ...s, lib: s.lib.replace('"12.3.0"', '"10.9.3"') }));

console.log('\n============================================');
console.log('  v3.88.0 mermaid 12.3.0 升级专项门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
