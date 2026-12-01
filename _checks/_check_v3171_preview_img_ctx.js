'use strict';
/* ============================================================================
 * _check_v3171_preview_img_ctx.js —— v3.17.1「分栏预览窗格图片右键菜单」专项门禁
 *
 * 背景（能力有、入口断 第 3 例，接 v3.15.4 勾待办 / v3.15.5 选区浮条）：
 *   阅读态图片右键菜单（保存到库内 assets / 上传图床 / 识别文字）的 contextmenu
 *   监听只挂在 #content（预览档阅读根）；编辑+分栏预览（body[data-preview='on']）
 *   时右键 #preview-pane 里的图掉回系统菜单 —— 菜单与全部执行体早就在，纯入口断。
 *   竞品口径：Obsidian 阅读视图图片右键有「复制图像/在新标签页打开」；Typora 分栏
 *   预览与正文同一右键菜单 —— 阅读面（含分栏窗格）的图片右键行为应当一致。
 *
 * 覆盖：
 *   A 静态：V3171 区段成对 / onReadingImgContext 单一入口四步（IMG 过滤 → stripFileUrl →
 *           isLocalImgPath → showCtxMenu sync-image）/ 双根注册 / 零新增 IPC /
 *           零 innerHTML / 版本号 3.17.1 双处
 *   B vm 真跑：预览档图 / 分栏窗格图（本跑主目标）/ 非 IMG / 外链 http /
 *           file:// 剥前缀 / 无 target / 无 src 属性
 *   C 带牙（4 组）：摘分栏注册 / 摘 isLocalImgPath 守卫 / 摘 preventDefault /
 *           摘 IMG 过滤（非图也弹必红）
 *
 * 口径：fs 直读，不含 readSrc+renderer.js 字面（E2 touchesRenderer 基线不动）。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const vm = require('vm');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const R = read('renderer.js');
const PKG = read('package.json');
const CONF = read('tauri-poc/src-tauri/tauri.conf.json');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const S_START = '/* V3171_PREVIEW_IMGCTX_BEGIN */';
const S_END = '/* V3171_PREVIEW_IMGCTX_END */';
function region(src) {
  const s = src == null ? R : src;
  const i = s.indexOf(S_START);
  const j = s.indexOf(S_END);
  return (i >= 0 && j > i) ? s.slice(i, j + S_END.length) : '';
}
/** 依赖真源：isLocalImgPath / stripFileUrl（从 renderer.js 原样切片，防门禁自造假实现） */
function helpersSrc() {
  const i = R.indexOf('function isLocalImgPath(p) {');
  const j = R.indexOf('// 编辑态：光标所在行的图片路径');
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
}

// ---------- vm 沙箱：真跑 onReadingImgContext ----------
function runHandler(src, ev, calls) {
  const env = {
    console,
    stripFileUrl: null, isLocalImgPath: null,
    showCtxMenu: (x, y, node) => { (calls || []).push({ x, y, node }); },
    __ev: ev,
  };
  const code = helpersSrc() + '\n' + String(src == null ? region() : src)
    + '\n;globalThis.__x = { run: onReadingImgContext };';
  try { vm.runInNewContext(code, env, { timeout: 5000 }); }
  catch (e) { return null; }
  return env.__x && env.__x.run ? env.__x.run : null;
}
function mkImgEvent(opts) {
  const o = opts || {};
  const target = o.target === undefined
    ? { tagName: 'IMG', getAttribute: (k) => (k === 'src' ? (o.src === undefined ? 'assets/pic.png' : o.src) : null) }
    : o.target;
  return {
    target: target,
    clientX: o.x === undefined ? 100 : o.x,
    clientY: o.y === undefined ? 80 : o.y,
    prevented: false,
    preventDefault() { this.prevented = true; },
  };
}

// ---------- 带牙 ----------
function teeth(checkFn, src, from, to, label) {
  const mutated = String(src).split(from).join(to);
  if (mutated === src) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail;
  const heldFails = fails.length;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

// ==================================================================
section('A 静态（fs 直读）');
const REG = region();
ok(!!REG, 'A1 renderer.js 有 v3.17.1 区段（V3171_PREVIEW_IMGCTX_START/END 成对）');
ok(/function onReadingImgContext\(e\) \{/.test(REG),
  'A2 单一入口 onReadingImgContext（双根共用一份逻辑，不复制实现）');
ok(/if \(!t \|\| t\.tagName !== 'IMG'\) return;/.test(REG)
  && /const src = stripFileUrl\(t\.getAttribute\('src'\) \|\| ''\);/.test(REG)
  && /if \(!isLocalImgPath\(src\)\) return;/.test(REG)
  && /showCtxMenu\(e\.clientX, e\.clientY, \{ kind: 'sync-image', path: src \}\);/.test(REG),
  'A3 四步链完整：IMG 过滤 → stripFileUrl → isLocalImgPath → showCtxMenu(sync-image)');
ok(/contentEl\.addEventListener\('contextmenu', onReadingImgContext\);/.test(R)
  && /previewPaneEl\.addEventListener\('contextmenu', onReadingImgContext\);/.test(R),
  'A4 双根注册：#content（预览档）与 #preview-pane（分栏）同走 onReadingImgContext');
ok((R.match(/addEventListener\('contextmenu', onReadingImgContext\)/g) || []).length === 2,
  'A5 注册恰好两处（无第三处 / 无残留匿名箭头重复挂）');
ok(!/window\.api\./.test(REG), 'A6 零新增 IPC（区段内无 window.api 直调）');
ok(!/innerHTML/.test(REG), 'A7 零 innerHTML（纪律）');
// v3.18.0 加强：不再钉死当期版本号（每跑升版都必假红），改为「两处一致 + 不低于 3.17.1」——
//   语义更强：既抓版本漂移（PKG/CONF 不一致），也抓回退。
const vPkg = (PKG.match(/"version": "([\d.]+)"/) || [])[1] || '';
const vConf = (CONF.match(/"version": "([\d.]+)"/) || [])[1] || '';
const versionNotOlder = (v) => {
  const a = v.split('.').map(Number);
  if (a.some((n) => Number.isNaN(n))) return false;
  if (a[0] !== 3) return a[0] > 3;
  if (a[1] !== 17) return a[1] > 17;
  return a[2] >= 1;
};
ok(vPkg !== '' && vPkg === vConf && versionNotOlder(vPkg),
  'A8 版本号双处一致且不低于 3.17.1（package.json=' + vPkg + ' / tauri.conf.json=' + vConf + '）');

// ==================================================================
section('B vm 真跑');
(function bMatrix() {
  // B1 预览档：#content 里的库内图 → 弹 sync-image 菜单（v2.14 行为等价回归）
  let calls = []; let ev = mkImgEvent({});
  let fn = runHandler(null, ev, calls);
  if (fn) fn(ev);
  ok(!!fn && calls.length === 1 && calls[0].node && calls[0].node.kind === 'sync-image'
    && calls[0].node.path === 'assets/pic.png' && ev.prevented === true,
    'B1 预览档库内图 → 弹 sync-image（v2.14 行为等价）');

  // B2 本跑主目标：分栏窗格里的图 → 同样弹菜单（同一函数，vm 层双根同源已由 A4/A5 钉）
  calls = []; ev = mkImgEvent({ src: 'imgs/photo.jpg', x: 220, y: 160 });
  fn = runHandler(null, ev, calls);
  if (fn) fn(ev);
  ok(!!fn && calls.length === 1 && calls[0].node.kind === 'sync-image'
    && calls[0].node.path === 'imgs/photo.jpg' && calls[0].x === 220 && ev.prevented === true,
    'B2 分栏窗格图 → 弹 sync-image（本跑主目标，与预览档同一入口）');

  // B3 非 IMG 目标 → 不拦截、不弹（保留系统菜单）
  calls = []; ev = mkImgEvent({ target: { tagName: 'P', getAttribute: () => null } });
  fn = runHandler(null, ev, calls);
  if (fn) fn(ev);
  ok(!!fn && calls.length === 0 && ev.prevented === false, 'B3 非 IMG → 不弹不拦（系统菜单让位）');

  // B4 外链 http 图 → 不弹（外链图非库内资产，v3.14.1 兜底口径不接管）
  calls = []; ev = mkImgEvent({ src: 'https://example.com/a.png' });
  fn = runHandler(null, ev, calls);
  if (fn) fn(ev);
  ok(!!fn && calls.length === 0 && ev.prevented === false, 'B4 外链 http 图 → 不弹不拦');

  // B5 file:// 前缀 → 剥成库内路径再判（Tauri 下 convertFileSrc 形态兼容）
  calls = []; ev = mkImgEvent({ src: 'file:///D:/lib/assets/shot.webp' });
  fn = runHandler(null, ev, calls);
  if (fn) fn(ev);
  ok(!!fn && calls.length === 1 && calls[0].node.path === '/D:/lib/assets/shot.webp',
    'B5 file:// 前缀 → 剥前缀后命中库内图');

  // B6 无 target → 静默不炸
  let crashed = false;
  try { fn = runHandler(null, mkImgEvent({ target: null }), []); if (fn) fn(mkImgEvent({ target: null })); }
  catch (e) { crashed = true; }
  ok(!crashed, 'B6 无 target → 静默不炸');

  // B7 IMG 但无 src 属性 → 不弹
  calls = []; ev = mkImgEvent({ target: { tagName: 'IMG', getAttribute: () => null } });
  fn = runHandler(null, ev, calls);
  if (fn) fn(ev);
  ok(!!fn && calls.length === 0 && ev.prevented === false, 'B7 无 src 属性 → 不弹不拦');
})();

// ==================================================================
section('C 带牙（变异后必红）');
teeth((src) => {
  if (!/previewPaneEl\.addEventListener\('contextmenu', onReadingImgContext\);/.test(src)) {
    fail++; fails.push('T1');
  }
}, R, "previewPaneEl.addEventListener('contextmenu', onReadingImgContext);", ';',
  'T1 ★ 摘分栏注册 → 分栏图片右键必断（本跑根因）');
teeth((src) => {
  let calls = []; const ev = mkImgEvent({ src: 'https://example.com/a.png' });
  const fn = runHandler(src, ev, calls);
  if (fn) fn(ev);
  if (calls.length !== 0 || ev.prevented) { fail++; fails.push('T2'); }
}, region(), "if (!isLocalImgPath(src)) return;", '',
  'T2 摘 isLocalImgPath 守卫 → 外链图误弹必红');
teeth((src) => {
  const ev = mkImgEvent({});
  const fn = runHandler(src, ev, []);
  if (fn) fn(ev);
  if (ev.prevented !== true) { fail++; fails.push('T3'); }
}, region(), 'e.preventDefault();', '',
  'T3 摘 preventDefault → webview 默认菜单/拖拽旁路必红');
teeth((src) => {
  // 旁路形态：非 IMG 元素（如 <div src="assets/pic.png">）带本地图路径 —— 摘掉 IMG 过滤就会被误弹
  let calls = []; const ev = mkImgEvent({ target: { tagName: 'DIV', getAttribute: (k) => (k === 'src' ? 'assets/pic.png' : null) } });
  const fn = runHandler(src, ev, calls);
  if (fn) fn(ev);
  if (calls.length !== 0) { fail++; fails.push('T4'); }
}, region(), "if (!t || t.tagName !== 'IMG') return;", '',
  'T4 摘 IMG 过滤 → 非 IMG 目标误弹必红');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.17.1 分栏预览图片右键门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
