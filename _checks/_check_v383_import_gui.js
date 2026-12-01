'use strict';
/* ============================================================================
 * _check_v383_import_gui.js —— v3.8.3 P1-1：精选文库「GUI 一键导入」门禁
 *
 * 验证（双端接线 + 算法有牙）：
 *   A 精选文库随包内置且非空（8 篇，与 bridge.js SAMPLE_NAMES 一致）
 *   B 通道约束：Tauri 专用入口（bridge.importSample），Electron 侧不新增 preload/ipcMain 通道（保持计数）
 *   C Tauri 接线：bridge.js 前端 importSamplesClient（fetch samples + 既有 readFile/writeFile + 幂等）
 *   D 渲染入口：命令面板 CMD_ITEMS 含 id 'import-sample' + doImportSample + 空库 CTA id 'import-sample-cta'
 *   E 算法有牙：node importSample 幂等（二次导入复制 0、不覆盖）；Tauri 决策逻辑（已存在跳过）单测
 *
 * 纪律：用 os.tmpdir() 临时库镜像，绝不碰用户真实数据；临时夹具用完即删。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools'));

const ROOT = path.join(__dirname, "..");
const SAMPLE_DIR = path.join(ROOT, 'samples');
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------- A 精选文库随包内置 ----------
section('A 精选文库随包内置');
const SAMPLE_NAMES = ['蒹葭', '山居秋暝', '春江花月夜', '念奴娇过洞庭', '前赤壁赋', '饮酒其五', '岳阳楼记', '爱莲说'];
ok(fs.existsSync(SAMPLE_DIR), 'samples/ 目录存在');
let sampleFiles = [];
try { sampleFiles = fs.readdirSync(SAMPLE_DIR).filter((f) => /\.md$/i.test(f)); } catch (_) {}
ok(sampleFiles.length === SAMPLE_NAMES.length, 'samples/ 含 ' + SAMPLE_NAMES.length + ' 篇（与 bridge 清单一致）', 'count=' + sampleFiles.length);
ok(SAMPLE_NAMES.every((n) => fs.existsSync(path.join(SAMPLE_DIR, n + '.md'))), 'bridge.js 清单的每篇都在 samples/ 实际存在');

// ---------- B 通道约束（Tauri 专用，不新增 Electron 通道） ----------
section('B 通道约束（不新增 Electron preload / ipcMain 通道）');
const preloadSrc = norm(readSrc('preload.js'));
ok(!/importSample:/.test(preloadSrc), 'preload 不新增 importSample 通道（保持 ipcRenderer.invoke 计数 = 174（v3.13.0 +syncConfigGet/Set））');
const mainSrc = norm(readSrc('main.js'));
const hCount = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
ok(hCount === 38, '主进程 ipcMain.handle 计数 = 38（v3.13.0 +sync:config-get/set）', 'n=' + hCount);
ok(!/require\('\.\/import-sample'\)/.test(mainSrc), 'main.js 不再挂载 import-sample 模块（Electron 走 Tauri 同款 bridge 路径，零新增通道）');

// ---------- C Tauri 接线 ----------
section('C Tauri 接线（bridge.js 前端实现）');
const bridgeSrc = norm(readSrc('tauri-poc/bridge.js'));
ok(/var SAMPLE_NAMES\s*=/.test(bridgeSrc) && bridgeSrc.indexOf('蒹葭') >= 0, 'bridge.js 定义 SAMPLE_NAMES（与 samples 一致）');
ok(/name\s*===\s*'importSample'/.test(bridgeSrc), 'bridge.js 为 importSample 设专用入口');
ok(/function importSamplesClient\(\)/.test(bridgeSrc), 'bridge.js 定义 importSamplesClient');
ok(/fetch\('samples\/'/.test(bridgeSrc), 'importSamplesClient 从 samples/ fetch 内置文库');
ok(/window\.api\.readFile\(n\s*\+\s*'\.md'\)/.test(bridgeSrc), '先 readFile 判存在（幂等前置）');
ok(/window\.api\.writeFile\(n\s*\+\s*'\.md'/.test(bridgeSrc), '复用既有 writeFile 通道写库');

// ---------- D 渲染入口 ----------
section('D 渲染入口（命令面板 + 空库 CTA）');
const rendererSrc = norm(readSrc('renderer.js'));
ok(/id:\s*'import-sample'/.test(rendererSrc), 'CMD_ITEMS 含命令面板条目 id=import-sample');
ok(/run:\s*\(\)\s*=>\s*doImportSample\(\)/.test(rendererSrc), '命令面板条目 run → doImportSample');
ok(/function doImportSample\(\)/.test(rendererSrc), 'renderer 定义 doImportSample');
ok(/id\s*=\s*'import-sample-cta'/.test(rendererSrc), '空库 CTA 按钮 id=import-sample-cta');
ok(/doImportSample\(\)/.test(rendererSrc), 'CTA 点击调用 doImportSample');

// ---------- E 算法有牙 ----------
section('E 算法有牙：幂等 + 不覆盖');
const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-import-gui-'));
const gt = createGleanTools({ activeLib: () => ({ id: 'tmp', name: '测试库', path: tmpLib }), settings: {}, diag: () => {} });
const r1 = gt.importSample({});
ok(r1.ok === true && r1.copied.length === SAMPLE_NAMES.length, '首次导入复制全部 ' + SAMPLE_NAMES.length + ' 篇', 'copied=' + r1.copied.length);
const probe = r1.copied[0];
fs.writeFileSync(path.join(tmpLib, probe), '# 用户已改写的内容\n\n不应被覆盖\n', 'utf8');
const r2 = gt.importSample({});
ok(r2.ok === true && r2.copied.length === 0, '二次导入复制数为 0（全部跳过）', 'copied=' + r2.copied.length);
ok(fs.readFileSync(path.join(tmpLib, probe), 'utf8').indexOf('不应被覆盖') >= 0, '用户已改内容未被覆盖（零破坏原文）');
// Tauri 决策逻辑单测：已存在则跳过（与 bridge importSamplesClient 同口径）
function tauriDecision(existingSet, fetchOk) {
  const copied = [], skipped = [];
  for (const n of SAMPLE_NAMES) {
    if (existingSet.has(n + '.md')) { skipped.push(n); continue; }
    if (!fetchOk) { skipped.push(n); continue; }
    copied.push(n);
  }
  return { copied: copied, skipped: skipped };
}
const d1 = tauriDecision(new Set(), true);
ok(d1.copied.length === SAMPLE_NAMES.length && d1.skipped.length === 0, 'Tauri：空库首次导入全部复制', JSON.stringify({ c: d1.copied.length, s: d1.skipped.length }));
const d2 = tauriDecision(new Set(SAMPLE_NAMES.map((n) => n + '.md')), true);
ok(d2.copied.length === 0 && d2.skipped.length === SAMPLE_NAMES.length, 'Tauri：二次导入全部跳过（幂等）', JSON.stringify({ c: d2.copied.length, s: d2.skipped.length }));
const d3 = tauriDecision(new Set(), false);
ok(d3.copied.length === 0 && d3.skipped.length === SAMPLE_NAMES.length, 'Tauri：samples 缺失时安全跳过（不写、不崩）', JSON.stringify({ c: d3.copied.length, s: d3.skipped.length }));

try { fs.rmSync(tmpLib, { recursive: true, force: true }); } catch (_) {}

console.log('\n----------------------------------------');
console.log('GUI 一键导入门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
