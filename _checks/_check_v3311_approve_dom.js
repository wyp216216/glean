'use strict';
/* ============================================================================
 * _check_v3311_approve_dom.js —— v3.31.1「审批卡 DOM 入口断根修」专项门禁
 *
 * 背景（v3.31.0 真机探针 _probe_v3310_approve_dom.mjs 定谳，「入口断」第 7 例）：
 *   设置页手动发起的场景导出 / 导入**不在 AI 请求存活期**——aiToolHandler 为 null，
 *   闸门发的 ai:tool await 事件被 handleAiToolEvent 的「本轮索引未就绪 → 忽略」前置
 *   丢弃 → 审批卡永不弹、调用悬 120s 后被 fail-closed 超时拒绝。
 *   Electron 侧同根因（存量缺陷忠实平移，非迁移引入）；cloudSync / cloudEnable /
 *   storyboard 生成都走 runPageTool 接管，唯独 scene 两通道漏了。
 *
 * ★ 红线（本批钉死）：
 *   · runSceneExport / runSceneImport 必须经 runPageTool 发起（全页唯一接管入口）
 *   · 桥调用（sceneExport / sceneImport）必须落在 runPageTool 的 invoke 回调里
 *   · 拒绝 / 云端 fail-closed 话术原样保留（不许改成含糊的「导入失败」）
 *   · 不新增 aiToolResetRound / aiToolHandler 直碰（v213 A3 计数 4 / F4 接管只此一处不动）
 *
 * 口径：fs 直读 renderer.js（前端真源，Tauri 侧由 copy-frontend.js 同步）；
 * 静态断言 + 带牙变异自证。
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
/** 函数体粗切：签名起、下一处同级「\n}」止（4000 字符上限防吞段） */
function fnBody(src, sig) {
  const i = src.indexOf(sig);
  if (i < 0) return '';
  const end = src.indexOf('\n}', i);
  return src.slice(i, (end < 0 || end - i > 6000) ? i + 4000 : end + 1);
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

const EXPORT_FN = fnBody(REN, 'async function runSceneExport()');
const IMPORT_FN = fnBody(REN, 'async function runSceneImport(source, extra)');

section('A 导出通道走 runPageTool 接管');
ok(EXPORT_FN.includes('runPageTool('), 'A1 runSceneExport 调 runPageTool（全页唯一接管入口）');
ok(EXPORT_FN.includes("window.api.sceneExport({ scenes: customSceneDefs(), source: 'file' })"),
  'A2 桥调用在 invoke 回调内（签名零漂移）');
ok(!/await window\.api\.sceneExport/.test(EXPORT_FN), 'A3 不再裸 await（旧缺陷形态消失）');
ok(EXPORT_FN.includes("toast('已导出 ' + res.data.count + ' 条场景配置')"), 'A4 成功话术原样保留');

section('B 导入通道走 runPageTool 接管');
ok(IMPORT_FN.includes('runPageTool('), 'B1 runSceneImport 调 runPageTool');
ok(IMPORT_FN.includes('window.api.sceneImport(args)'), 'B2 桥调用在 invoke 回调内（args 组装保留）');
ok(!/await window\.api\.sceneImport/.test(IMPORT_FN), 'B3 不再裸 await（旧缺陷形态消失）');
ok(IMPORT_FN.includes("toast('来源未受信任，已拒绝下发云端场景', true)"), 'B4 CLOUD_UNTRUSTED 专门话术保留');
ok(IMPORT_FN.includes("toast('云端场景目录尚未上线（本版只支持本地文件导入/导出）', true)"), 'B5 CLOUD_SCENE_UNAVAILABLE 专门话术保留');
ok(IMPORT_FN.includes('settings.userScenes = Array.isArray(data.userScenes) ? data.userScenes : settings.userScenes;'),
  'B6 成功路径一次性覆盖内存态（不二次 persist）');
ok(IMPORT_FN.includes('applyScene(effectiveLibSceneKey(), { silent: true })'), 'B7 导入后场景重挂载保留');

section('C 纪律红线：不许出现第二套接管');
ok((REN.match(/aiToolResetRound\(\);/g) || []).length === 4, 'C1 aiToolResetRound 直碰计数仍为 4（v213 A3 口径）');
ok(!EXPORT_FN.includes('aiToolHandler') && !EXPORT_FN.includes('aiToolResetRound'),
  'C2 导出通道不自碰 aiToolHandler / 不自复位（接管只经 runPageTool）');
ok(!IMPORT_FN.includes('aiToolHandler') && !IMPORT_FN.includes('aiToolResetRound'),
  'C3 导入通道不自碰 aiToolHandler / 不自复位（接管只经 runPageTool）');

section('D 带牙变异自证');
teeth(
  (m) => {
    const e = fnBody(m, 'async function runSceneExport()');
    ok(!e.includes('runPageTool(') === false, 'A1（牙内）导出走 runPageTool');
  },
  'async function runSceneExport() {\n  runPageTool(',
  'async function runSceneExport() {\n  runPageToolX(',
  '牙1 摘掉导出的 runPageTool 接管 → A1 必红'
);
teeth(
  (m) => {
    const i = fnBody(m, 'async function runSceneImport(source, extra)');
    ok(!i.includes('runPageTool(') === false, 'B1（牙内）导入走 runPageTool');
  },
  'runPageTool(\n    () => window.api.sceneImport(args),',
  'runPageToolX(\n    () => window.api.sceneImport(args),',
  '牙2 摘掉导入的 runPageTool 接管 → B1 必红'
);
teeth(
  (m) => {
    const i = fnBody(m, 'async function runSceneImport(source, extra)');
    ok(i.includes("toast('来源未受信任，已拒绝下发云端场景', true)"), 'B4（牙内）话术保留');
  },
  "if (code === 'CLOUD_UNTRUSTED') { toast('来源未受信任，已拒绝下发云端场景', true); return; }",
  "if (code === 'CLOUD_UNTRUSTED') { toast('导入失败', true); return; }",
  '牙3 云端专门话术改成含糊话 → B4 必红'
);

console.log('');
console.log(`=== _check_v3311_approve_dom：pass=${pass} fail=${fail} ===`);
if (fails.length) { console.log('FAILS:\n  - ' + fails.join('\n  - ')); process.exit(1); }
process.exit(0);
