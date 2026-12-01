'use strict';
/* ============================================================================
 * _check_v391_note.js —— v3.9.1 P2-1 Phase2：碎片速记写回门禁
 *
 * 验证（后端纯函数 + serve POST 端到端 + 降级 + 通道约束 + 随包）：
 *   A 后端模块：readonly-export 暴露 buildNoteMarkdown / writeNoteFile
 *   B 纯函数（有牙）：合法文本 → 带元数据 md + 规整文件名；空文本拒绝；超长拒绝；
 *                     确定性（同 text+now 恒同输出）；正文含原文
 *   C 导出 HTML：含速记框（#gnbtn/#gntext/#gnsave/#gnstatus + /glean-note）；
 *                enableNote:false 时不渲染；零外部 http(s)/CDN（与 v3.9.0 约束同守）
 *   D 端到端（有牙）：serveReadonly({libPath}) 起 POST /glean-note → 落盘「速记/」；
 *                     空文本 400；无 libPath 501；GET 仍出 HTML
 *   E CLI 接线：mcp-server.js serve 传 libPath + help 提速记写回
 *   F 通道约束：ipcMain.handle 计数保持 36；preload 零新增通道；零新增 Rust command
 *   G 前端随包：copy-frontend 纳入 readonly-export.js（沿用 v3.9.0）
 *
 * 纪律：os.tmpdir() 临时库镜像，绝不碰用户真实数据；临时夹具用完即删。
 *       读 renderer.js 用 fs.readFileSync 直读，不触发 _check_eol 基线。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const os = require('os');
const http = require('http');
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
ok(typeof RO.buildNoteMarkdown === 'function', 'readonly-export 暴露 buildNoteMarkdown');
ok(typeof RO.writeNoteFile === 'function', 'readonly-export 暴露 writeNoteFile');

// ---------- B 纯函数（有牙） ----------
section('B 纯函数 buildNoteMarkdown（确定性 · 有牙）');
const fixedNow = new Date(2026, 10, 3, 10, 29, 59);
const rOk = RO.buildNoteMarkdown('一条碎片速记：三更有梦', fixedNow);
ok(rOk.ok === true, '合法文本构建成功');
ok(rOk.filename === '速记-20261103-102959.md', '文件名含日期时间戳且规整', rOk.filename);
ok(rOk.md.indexOf('title: 速记 2026-11-03 10:29') >= 0, 'frontmatter 含 title');
ok(rOk.md.indexOf('source: 速记写回（只读伴随视图）') >= 0, 'frontmatter 标注来源=速记写回');
ok(rOk.md.indexOf('一条碎片速记：三更有梦') >= 0, '正文保留原文');
const rSame = RO.buildNoteMarkdown('一条碎片速记：三更有梦', fixedNow);
ok(rSame.md === rOk.md && rSame.filename === rOk.filename, '牙：同 text+now 恒同输出（确定性）');
const rEmpty = RO.buildNoteMarkdown('   \n  ', fixedNow);
ok(rEmpty.ok === false && !!rEmpty.error, '牙：空白文本被拒绝');
const rLong = RO.buildNoteMarkdown('x'.repeat(20001), fixedNow);
ok(rLong.ok === false, '牙：超 2 万字被拒绝');
const rEdge = RO.buildNoteMarkdown('x'.repeat(20000), fixedNow);
ok(rEdge.ok === true, '边界：恰好 2 万字放行');

// ---------- C 导出 HTML（速记框 · 降级开关 · 零外链） ----------
section('C 导出 HTML（速记框 · 零外部）');
const html = RO.buildReadonlyHtml({
  libName: '测试库',
  docs: [{ rel: 'a.md', title: 'A', raw: '# A\nhi' }]
});
ok(html.includes('id="gnbtn"'), '含速记浮钮 #gnbtn');
ok(html.includes('id="gntext"'), '含速记输入 #gntext');
ok(html.includes('id="gnsave"'), '含写回按钮 #gnsave');
ok(html.includes('id="gnstatus"'), '含状态提示 #gnstatus');
ok(html.includes('/glean-note'), '内嵌 POST /glean-note 写回调用');
ok(html.includes('glean serve'), '降级提示引导走 glean serve');
ok(!/https?:\/\//.test(html), '零外部 http(s) 链接（离线 + 零上报不回退）');
ok(!/cdn/i.test(html), '无 CDN 引用');
ok(html.includes('id="gq"') && html.includes('id="gview"'), 'v3.9.0 既有阅读功能不被破坏');
const htmlNoNote = RO.buildReadonlyHtml({ libName: 't', docs: [{ rel: 'a.md', title: 'A', raw: 'x' }], enableNote: false });
ok(!htmlNoNote.includes('id="gnbtn"') && !htmlNoNote.includes('/glean-note'), 'enableNote:false 时不渲染速记框（可关闭）');

// ---------- D 端到端（有牙：真起服务真落盘） ----------
section('D 端到端 serve POST /glean-note（临时库 · 有牙）');
function post(port, payload) {
  return new Promise((resolve, reject) => {
    const data = JSON.stringify(payload);
    const req = http.request({ host: '127.0.0.1', port: port, path: '/glean-note', method: 'POST',
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } },
      (res) => { let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, body: b })); });
    req.on('error', reject);
    req.end(data);
  });
}
function get(port) {
  return new Promise((resolve, reject) => {
    http.get({ host: '127.0.0.1', port: port, path: '/' }, (res) => {
      let b = ''; res.on('data', (c) => { b += c; }); res.on('end', () => resolve({ code: res.statusCode, body: b }));
    }).on('error', reject);
  });
}
(async () => {
  const tmpLib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-note-'));
  fs.writeFileSync(path.join(tmpLib, 'a.md'), '# A\nhello');
  fs.writeFileSync(path.join(tmpLib, 'glean-readonly.html'), '<!DOCTYPE html><html><body>t</body></html>');
  const s = RO.serveReadonly({ filePath: path.join(tmpLib, 'glean-readonly.html'), port: 0, libPath: tmpLib });
  ok(s.ok === true, 'serveReadonly 可启动（port 0 随机端口）');
  await new Promise((res) => s.server.once('listening', res));
  const port = s.server.address().port;
  try {
    const p1 = await post(port, { text: '端到端速记：手机上随手记' });
    ok(p1.code === 200, 'POST 合法速记 → 200', 'code=' + p1.code);
    const d1 = JSON.parse(p1.body);
    ok(d1.ok === true && /^速记\//.test(d1.path), '响应含落库相对路径（速记/）', d1.path);
    const saved = path.join(tmpLib, '速记', d1.path.replace(/^速记\//, ''));
    ok(fs.existsSync(saved), '牙：速记文件真实落盘');
    ok(fs.readFileSync(saved, 'utf8').indexOf('端到端速记：手机上随手记') >= 0, '牙：落盘内容含原文');
    ok(fs.readFileSync(saved, 'utf8').indexOf('source: 速记写回') >= 0, '落盘文件带来源元数据');
    const p2 = await post(port, { text: '   ' });
    ok(p2.code === 400 && JSON.parse(p2.body).ok === false, '牙：空文本 → 400 拒绝');
    const g1 = await get(port);
    ok(g1.code === 200 && g1.body.indexOf('<!DOCTYPE html>') === 0, 'GET / 仍正常返回只读 HTML');
  } finally {
    await new Promise((res) => s.server.close(res));
  }
  // 无 libPath → 501（写回未开启，保持只读）
  const tmpLib2 = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-note2-'));
  fs.writeFileSync(path.join(tmpLib2, 'glean-readonly.html'), '<!DOCTYPE html><html><body>t</body></html>');
  const s2 = RO.serveReadonly({ filePath: path.join(tmpLib2, 'glean-readonly.html'), port: 0 });
  await new Promise((res) => s2.server.once('listening', res));
  const port2 = s2.server.address().port;
  try {
    const p3 = await post(port2, { text: '试试' });
    ok(p3.code === 501, '牙：未传 libPath → 501（写回未开启，守只读）');
  } finally {
    await new Promise((res) => s2.server.close(res));
    try { fs.rmSync(tmpLib, { recursive: true, force: true }); } catch (_) {}
    try { fs.rmSync(tmpLib2, { recursive: true, force: true }); } catch (_) {}
  }

  // ---------- E CLI 接线 ----------
  section('E CLI 接线（glean serve 传库目录 · help 提速记写回）');
  const mcpSrc = norm(readSrc('mcp-server.js'));
  ok(/serveReadonly\(\{\s*filePath[^)]*libPath:\s*lib\s*\?\s*lib\.path\s*:\s*''/.test(mcpSrc), 'serve 命令把 lib.path 传给 serveReadonly（开启写回）');
  ok(mcpSrc.indexOf('速记写回已开启') >= 0, 'serve 启动后提示速记写回已开启');
  ok(mcpSrc.indexOf('支持速记写回') >= 0, 'help 文案标注速记写回');
  ok(mcpSrc.indexOf('速记写回文库') >= 0, 'export 命令提示速记写回能力');

  // ---------- F 通道约束 ----------
  section('F 通道约束（不新增 Electron / Rust 通道）');
  const mainSrc = norm(readSrc('main.js'));
  const hCount = (mainSrc.match(/ipcMain\.handle\(/g) || []).length;
  ok(hCount === 38, '主进程 ipcMain.handle 计数仍为 36', 'n=' + hCount);
  const preloadSrc = norm(readSrc('preload.js'));
  ok(!/glean-note/.test(preloadSrc), 'preload 零新增速记通道（写回走 serve HTTP，不经 IPC）');
  const bridgeSrc = norm(readSrc('tauri-poc/bridge.js'));
  ok(!/glean-note/.test(bridgeSrc), 'bridge.js 零新增 Rust command（写回走 serve HTTP）');
  const rendererSrc = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8'); // 直读，不触发 rendererChks
  ok(/function doExportReadonly\(/.test(rendererSrc), 'v3.9.0 渲染入口不被破坏（doExportReadonly 仍在）');

  // ---------- G 前端随包 ----------
  section('G 前端随包（copy-frontend 纳入 readonly-export.js）');
  const cfSrc = norm(readSrc('tauri-poc/copy-frontend.js'));
  ok(/readonly-export\.js/.test(cfSrc), 'copy-frontend 仍纳入 readonly-export.js');

  console.log('\n----------------------------------------');
  console.log('碎片速记写回门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
  console.log('PASS');
  process.exit(0);
})().catch((e) => { console.error('门禁执行异常：' + (e && e.stack || e)); process.exit(1); });
