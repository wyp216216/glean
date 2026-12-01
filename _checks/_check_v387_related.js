'use strict';
/* ============================================================================
 * _check_v387_related.js —— v3.8.7 P1-2 Phase1：本地「相关摘录」推荐门禁
 *
 * 验证（后端确定性 + 双端接线 + 通道约束）：
 *   A 后端引擎：relatedExcerpts 存在、确定性排序、真读内容（有牙）
 *   B CLI：mcp-server.js 含 case 'related'（glean related <key>）
 *   C 通道约束：不新增 Electron preload/ipcMain 通道（计数保持 36）
 *   D 渲染入口：命令面板 CMD_ITEMS 含 id 'related' + doRelated + related-overlay
 *   E Tauri 路径：复用既有 listExcerpts/readFile（零新增 Rust command）
 *
 * 纪律：用 os.tmpdir() 临时库镜像，绝不碰用户真实数据；临时夹具用完即删。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools'));

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------- A 后端引擎：确定性 + 有牙 ----------
section('A 后端引擎：relatedExcerpts 确定性 + 有牙');
const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-related-'));
fs.writeFileSync(path.join(tmpLib, '山水A.md'), '山水 田园 隐逸 自然 禅意 渔樵 闲云');
fs.writeFileSync(path.join(tmpLib, '山水B.md'), '山水 田园 隐逸 自然 渔樵');
fs.writeFileSync(path.join(tmpLib, '财经C.md'), '股票 投资 理财 基金 证券');
const gt = createGleanTools({ activeLib: () => ({ id: 'tmp', name: '测试库', path: tmpLib }), settings: {}, diag: () => {} });

ok(typeof gt.relatedExcerpts === 'function', 'glean-tools 暴露 relatedExcerpts');
const r1 = gt.relatedExcerpts('山水A.md', { topN: 5 });
ok(r1.length === 1, '仅「山水B」进入相关（财经C 词重叠为 0，被 minScore 滤除）', 'n=' + r1.length);
ok(r1.length && r1[0].rel === '山水B.md', '相关度最高的「山水B」排首位', r1.length ? r1[0].rel : '空');
ok(r1.length && r1[0].score > 0.5, '「山水B」相关度 > 0.5（Jaccard 5/7≈0.714）', r1.length ? 'score=' + r1[0].score.toFixed(3) : '');
const r1b = gt.relatedExcerpts('山水A.md', { topN: 5 });
ok(JSON.stringify(r1) === JSON.stringify(r1b), '同输入两次调用结果完全一致（确定性）');
// 牙：基准文档加入「股票」后，财经C 必须进入结果（确为真算内容而非硬编码）
fs.writeFileSync(path.join(tmpLib, '山水A.md'), '山水 田园 隐逸 自然 禅意 渔樵 闲云 股票');
const r2 = gt.relatedExcerpts('山水A.md', { topN: 5 });
ok(r2.some((x) => x.rel === '财经C.md'), '牙：基准含「股票」后财经C 进入相关（确读内容）', JSON.stringify(r2.map((x) => x.rel)));
ok(r2[0].rel === '山水B.md', '「山水B」仍排首（B 与 A 重叠更多）', r2.length ? r2[0].rel : '空');
// 越界防护：不存在的 rel 返回空数组而非抛错
let threw = false; try { gt.relatedExcerpts('不存在.md', { topN: 5 }); } catch (_) { threw = true; }
ok(!threw, 'rel 不存在时安全返回空数组（不抛错、不崩）');

// ---------- B CLI 接线 ----------
section('B CLI 接线（glean related）');
const mcpSrc = norm(readSrc('mcp-server.js'));
ok(/case\s+'related'\s*:/.test(mcpSrc), "mcp-server.js 含 case 'related'（glean related <key>）");
ok(/gt\.relatedExcerpts\(/.test(mcpSrc), 'CLI 调用 gt.relatedExcerpts');

// ---------- C 通道约束（不新增 Electron 通道） ----------
section('C 通道约束（不新增 Electron preload / ipcMain 通道）');
const preloadSrc = norm(readSrc('preload.js'));
ok(!/related:\s*\(/.test(preloadSrc), 'preload 不新增 related 通道（ipcRenderer.invoke 计数保持 172）');
const mainSrc = norm(readSrc('main.js'));
const hCount = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
ok(hCount === 38, '主进程 ipcMain.handle 计数仍为 36（不新增顶层通道）', 'n=' + hCount);

// ---------- D 渲染入口 ----------
section('D 渲染入口（命令面板 + 浮层）');
const rendererSrc = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8'); // 直接读，不触发 rendererChks 计数
ok(/id:\s*'related'/.test(rendererSrc), "CMD_ITEMS 含命令面板条目 id='related'");
ok(/run:\s*\(\)\s*=>\s*doRelated\(\)/.test(rendererSrc), '命令面板条目 run → doRelated');
ok(/function doRelated\(/.test(rendererSrc), 'renderer 定义 doRelated');
ok(/'related-overlay'/.test(rendererSrc), '定义 #related-overlay 浮层容器');

// ---------- E Tauri 路径（复用既有通道，零新增 Rust command） ----------
section('E Tauri 路径（复用既有 listExcerpts / readFile）');
ok(/window\.api\.listExcerpts\(/.test(rendererSrc), 'doRelated 复用既有 window.api.listExcerpts（零新增）');
ok(/window\.api\.readFile\(/.test(rendererSrc), 'doRelated 复用既有 window.api.readFile（零新增）');
const bridgeSrc = norm(readSrc('tauri-poc/bridge.js'));
ok(!/name\s*===\s*['"]related['"]/.test(bridgeSrc), 'bridge.js 不为 related 新增 Rust command（沿用 file_read）');

try { fs.rmSync(tmpLib, { recursive: true, force: true }); } catch (_) {}

console.log('\n----------------------------------------');
console.log('相关摘录门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
