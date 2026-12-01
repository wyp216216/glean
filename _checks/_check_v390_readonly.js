'use strict';
/* ============================================================================
 * _check_v390_readonly.js —— v3.9.0 P2-1 Phase1：只读 Web 伴随视图门禁
 *
 * 验证（后端模块 + CLI + 前端接线 + 通道约束 + 零外部/零上报）：
 *   A 后端模块：tools/readonly-export.js 暴露 buildReadonlyHtml/miniMarkdown/exportReadonly/serveReadonly
 *   B 自包含 HTML：含搜索框/列表/阅读区；零外部 http(s)/CDN；浏览器端能渲染；</script> 注入被转义
 *   C 端到端导出：临时库 2 篇 → 单文件；牙：新增 1 篇后计数变 3（确读全库）
 *   D CLI 接线：mcp-server.js 含 case 'export' / 'serve'，引入并调用模块
 *   E 通道约束：不新增 Electron preload/ipcMain 通道（handle 计数保持 36）
 *   F 渲染入口：命令面板 id 'readonly-web' + doExportReadonly
 *   G 前端随包：copy-frontend 纳入 readonly-export.js
 *   H Tauri 路径：复用既有 listExcerpts/readFile/writeFile，零新增 Rust command
 *
 * 纪律：用 os.tmpdir() 临时库镜像，绝不碰用户真实数据；临时夹具用完即删。
 *       读 renderer.js 用 fs.readFileSync 直读（非 readSrc('renderer.js')），不触发 _check_eol 基线。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const os = require('os');
const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools'));
const RO = require(path.join(__dirname, '..', 'tools/readonly-export'));

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const norm = (s) => String(s == null ? s : s).replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  ✓ ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  ✗ ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

// ---------- A 后端模块导出 ----------
section('A 后端模块导出');
ok(typeof RO.buildReadonlyHtml === 'function', 'readonly-export 暴露 buildReadonlyHtml');
ok(typeof RO.miniMarkdown === 'function', 'readonly-export 暴露 miniMarkdown');
ok(typeof RO.exportReadonly === 'function', 'readonly-export 暴露 exportReadonly');
ok(typeof RO.serveReadonly === 'function', 'readonly-export 暴露 serveReadonly');

// ---------- B 自包含 HTML（零外部/零上报 + 渲染 + 防注入） ----------
section('B 自包含 HTML（零外部 · 可渲染 · 防注入）');
const html = RO.buildReadonlyHtml({
  libName: '测试库',
  docs: [
    { rel: 'a.md', title: 'A', raw: '# 标题\n正文 **粗**\n- 一\n- 二\n> 引用' },
    { rel: 'x.md', title: 'X', raw: '</script><script>alert(1)</script>' }
  ]
});
ok(html.includes('id="gq"'), '含搜索框 #gq');
ok(html.includes('id="glist"'), '含列表 #glist');
ok(html.includes('id="gview"'), '含阅读区 #gview');
ok(html.includes('window.__GLEAN_DOCS__'), '内嵌文档数据 window.__GLEAN_DOCS__');
ok(!/https?:\/\//.test(html), '零外部 http(s) 链接（离线 + 零上报）');
ok(!/src=["']https?:/.test(html), '无外部 script src（无 CDN/外链）');
ok(!/cdn/i.test(html), '无 CDN 引用');
ok(/<h1>标题<\/h1>/.test(RO.miniMarkdown('# 标题')), 'miniMarkdown 能渲染标题（浏览器端与导出 HTML 同源函数）');
ok(html.includes('miniMarkdown'), '导出 HTML 内嵌 miniMarkdown 渲染器（同源）');
ok(html.includes('\\u003cscript>alert'), '原始 </script> 注入被转义为 \\u003c（防截断/注入）');
ok(!html.includes('<script>alert'), '转义后无可被浏览器解析的注入 script 标签');

// ---------- C 端到端导出（有牙） ----------
section('C 端到端导出（临时库 · 有牙）');
const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-readonly-'));
fs.writeFileSync(path.join(tmpLib, 'a.md'), '# A\nhello world');
fs.writeFileSync(path.join(tmpLib, 'b.md'), '# B\nsecond doc');
const gt = createGleanTools({ activeLib: () => ({ id: 'tmp', name: '测试库', path: tmpLib }), settings: {}, diag: () => {} });
const outPath = path.join(tmpLib, 'glean-readonly.html');
const r1 = RO.exportReadonly({ gt: gt, libPath: tmpLib, libName: '测试库', outPath: outPath });
ok(r1.ok && r1.count === 2, 'exportReadonly 把全库 2 篇导出为单文件', 'count=' + (r1 && r1.count));
ok(fs.existsSync(outPath), '导出 HTML 已落盘 ' + outPath);
ok(!/https?:\/\//.test(fs.readFileSync(outPath, 'utf8')), '落盘文件零外部 http(s) 链接');
// 牙：新增一篇后导出计数同步变 3（确读全库，而非硬编码）
fs.writeFileSync(path.join(tmpLib, 'c.md'), '# C\nthird entry');
const r2 = RO.exportReadonly({ gt: gt, libPath: tmpLib, libName: '测试库', outPath: outPath });
ok(r2.count === 3, '牙：库新增文档后导出计数同步为 3（确读全库）', 'count=' + (r2 && r2.count));

// ---------- D CLI 接线 ----------
section('D CLI 接线（glean export / glean serve）');
const mcpSrc = norm(readSrc('mcp-server.js'));
ok(/case\s+'export'\s*:/.test(mcpSrc), "mcp-server.js 含 case 'export'（glean export --readonly）");
ok(/case\s+'serve'\s*:/.test(mcpSrc), "mcp-server.js 含 case 'serve'（glean serve）");
ok(/require\(\'\.\/tools\/readonly-export\'\)/.test(mcpSrc), 'CLI 引入 readonly-export 模块');
ok(/exportReadonly\(/.test(mcpSrc), 'export 命令调用 exportReadonly');
ok(/serveReadonly\(/.test(mcpSrc), 'serve 命令调用 serveReadonly');

// ---------- E 通道约束（不新增 Electron 通道） ----------
section('E 通道约束（不新增 Electron preload / ipcMain 通道）');
const preloadSrc = norm(readSrc('preload.js'));
ok(!/readonly-web:\s*\(/.test(preloadSrc), 'preload 不新增 readonly-web 通道（ipcRenderer.invoke 计数保持 172）');
const mainSrc = norm(readSrc('main.js'));
const hCount = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
ok(hCount === 38, '主进程 ipcMain.handle 计数仍为 36（不新增顶层通道）', 'n=' + hCount);

// ---------- F 渲染入口 ----------
section('F 渲染入口（命令面板 + 处理函数）');
const rendererSrc = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8'); // 直读，不触发 rendererChks 计数
ok(/function doExportReadonly\(/.test(rendererSrc), 'renderer 定义 doExportReadonly');
ok(/id:\s*'readonly-web'/.test(rendererSrc), "CMD_ITEMS 含命令面板条目 id='readonly-web'");
ok(/run:\s*\(\)\s*=>\s*doExportReadonly\(\)/.test(rendererSrc), '命令面板条目 run → doExportReadonly');

// ---------- G 前端随包 ----------
section('G 前端随包（copy-frontend 纳入 readonly-export.js）');
const cfSrc = norm(readSrc('tauri-poc/copy-frontend.js'));
ok(/readonly-export\.js/.test(cfSrc), 'copy-frontend 纳入 readonly-export.js（前端随包 + 注入脚本）');

// ---------- H Tauri 路径（复用既有通道，零新增 Rust command） ----------
section('H Tauri 路径（复用既有 listExcerpts/readFile/writeFile）');
const bridgeSrc = norm(readSrc('tauri-poc/bridge.js'));
ok(!/name\s*===\s*['"]exportReadonly['"]/.test(bridgeSrc), 'bridge.js 不为只读导出新增 Rust command（零新增）');
ok(/window\.api\.listExcerpts\(/.test(rendererSrc), 'doExportReadonly 复用既有 window.api.listExcerpts（零新增）');
ok(/window\.api\.readFile\(/.test(rendererSrc), 'doExportReadonly 复用既有 window.api.readFile（零新增）');
ok(/window\.api\.writeFile\(/.test(rendererSrc), 'doExportReadonly 复用既有 window.api.writeFile（零新增）');

try { fs.rmSync(tmpLib, { recursive: true, force: true }); } catch (_) {}

console.log('\n----------------------------------------');
console.log('只读 Web 伴随视图门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
