// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v214_assets.js —— v2.14 M1「库内本地图（assets/）」专项静态门禁
 *
 * 覆盖：
 *   A main.js `ipcMain.handle(` 计数仍 === 38（新通道必须挂 sync/index.js）
 *   B sync/index.js：assets:save / assets:import 存在；文件名与目标路径**主进程生成**；
 *     safeJoin 限定 assets/；sha256 去重；dataUrl 白名单与 image:uploadData 同套
 *   C preload.js 暴露 assetsSave / assetsImport
 *   D main.js image renderer：库内相对路径 → 绝对 file://；其余原样（**行为级抽取断言**）
 *   E renderer.js paste 默认走 assets:save（不再是 uploadImageFromDataUrl）
 *   F index.html CSP 逐字等于 v2.14 新基线
 *   G 右键菜单「保存到库内 assets」为第一条
 *   H main.js 相对图基准 = **文档所在目录**（renderMarkdown 2 参 docRel）+ `..` 越界拒绝（v2.14 修）
 *   I renderer.js 纯函数 relFromDoc（四段真值 new Function 单测）+ paste/saveToAssets 回填走它
 *   J preload.previewFile 转发第 2 参 rel
 *
 * 纪律（沿用 _check_v213_*.js）：纯 Node 可跑；关键否定断言配「有牙」自证；收尾显式 exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
const countOf = (hay, needle) => hay.split(needle).length - 1;

const MAIN = readSrc('main.js');
const SYNC = readSrc('sync/index.js');
const PRE = readSrc('preload.js');
const R = readSrc('renderer.js');
const IDX = readSrc('index.html');

// ============================================================
section('A. main.js ipcMain.handle 计数仍 === 38');
// ============================================================
const HANDLE_RE = /ipcMain\.handle\(/g;
const handleCount = (MAIN.match(HANDLE_RE) || []).length;
ok(handleCount === 38, 'A1 ★ main.js `ipcMain.handle(` 计数 === 38', 'count=' + handleCount);
hasTeeth('A handle 计数', (src) => (src.match(HANDLE_RE) || []).length === 38,
  MAIN, MAIN + '\nipcMain.handle(\'evil:new\', () => {});\n');

// ============================================================
section('B. sync/index.js：assets:save / assets:import');
// ============================================================
const iSave = SYNC.indexOf("ipcMain.handle('assets:save'");
const iImport = SYNC.indexOf("ipcMain.handle('assets:import'");
const saveBody = (iSave >= 0 && iImport > iSave) ? SYNC.slice(iSave, iImport) : '';
const importBody = iImport >= 0 ? SYNC.slice(iImport, SYNC.indexOf('return { ok, fail }', iImport)) : '';
ok(iSave >= 0, 'B1 assets:save 通道存在（挂 sync/index.js）');
ok(iImport >= 0, 'B2 assets:import 通道存在（渲染层零 fs，读盘在主进程）');
ok(iSave >= 0 && MAIN.indexOf("assets:save") < 0, 'B3 B1 反向：main.js 内无 assets:save（未污染 main.js）');
ok(/crypto\.randomBytes\(3\)/.test(saveBody), 'B4 ★ 文件名含主进程随机段 crypto.randomBytes(3)（不取渲染层入参）');
ok(/'img-' \+ timestampStamp\(\)/.test(saveBody), 'B5 ★ 文件名前缀由主进程拼 img-<时间戳>');
ok(/ctx\.safeJoin\(assetsDir, fileName\)/.test(saveBody), 'B6 ★ 目标路径 = safeJoin(assets 目录, 主进程文件名)');
ok(/ctx\.safeJoin\(lib\.path, 'assets'\)/.test(saveBody), 'B7 assets 目录固定 safeJoin(lib.path, "assets")');
ok(/createHash\('sha256'\)/.test(saveBody) && /dedup: true/.test(saveBody), 'B8 ★ sha256 去重（命中复用 → dedup:true）');
// ★ 绝不接受渲染层传路径/文件名：saveBody 里不得出现 args.rel / args.fileName / args.path / args.name 参与拼接
const badArg = /\bargs\.(rel|fileName|filename|path|name)\b/.exec(saveBody);
ok(!badArg, 'B9 ★ assets:save 体内**不引用** args.rel/fileName/path/name（防目录穿越）', badArg ? badArg[0] : '(none)');
ok(/assetExtFromOrigName\(args\.origName\)/.test(saveBody), 'B10 origName **仅**用于扩展名兜底（ext-only）');
ok(/ASSET_DATAURL_RE/.test(SYNC) && /png\|jpeg\|jpg\|gif\|webp\|bmp\|avif\|x-icon\|vnd\\?\.microsoft\\?\.icon/.test(SYNC),
  'B11 dataUrl 白名单与 image:uploadData 同套（9 种图片 MIME）');
ok(/i === 0|i < 0/.test('') || /if \(!m\) return fail\(E\.PARAM/.test(saveBody), 'B12 非法 dataUrl → E.PARAM');
ok(/E\.PATH_ESCAPE/.test(importBody), 'B13 assets:import 含 PATH_ESCAPE 分支（拒库外绝对路径）');
ok(/toRel\(lib\.path, rel\)/.test(importBody), 'B14 assets:import 绝对路径先归一为库内相对（relToLib）');
ok(/'\.\.'/.test(importBody) || /split\(\/\[\\\\\/\]\/\)\[0\] === '\.\.'/.test(importBody) || /=== '\.\.'/.test(importBody),
  'B15 assets:import 拒绝 .. 逃逸');

hasTeeth('B 文件名主进程生成', (src) => {
  const a = src.indexOf("ipcMain.handle('assets:save'");
  const b = src.indexOf("ipcMain.handle('assets:import'");
  return a >= 0 && b > a && /crypto\.randomBytes\(3\)/.test(src.slice(a, b));
}, SYNC, SYNC.replace('crypto.randomBytes(3)', 'args.fileName'));
hasTeeth('B 不引用入参路径', (src) => {
  const a = src.indexOf("ipcMain.handle('assets:save'");
  const b = src.indexOf("ipcMain.handle('assets:import'");
  return a >= 0 && b > a && !/\bargs\.(rel|fileName|filename|path|name)\b/.test(src.slice(a, b));
}, SYNC,
  // 变异：把主进程文件名换成渲染层入参 fileName（正是要防的目录穿越写法）
  SYNC.replace('ctx.safeJoin(assetsDir, fileName)', 'ctx.safeJoin(assetsDir, args.fileName || fileName)'));

// ============================================================
section('C. preload.js 暴露 assetsSave / assetsImport');
// ============================================================
ok(/assetsSave:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('assets:save'/.test(PRE), 'C1 preload 暴露 assetsSave → assets:save');
ok(/assetsImport:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('assets:import'/.test(PRE), 'C2 preload 暴露 assetsImport → assets:import');
hasTeeth('C preload assetsSave', (src) => /assetsSave:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('assets:save'/.test(src),
  PRE, PRE.replace("assetsSave: (args) => ipcRenderer.invoke('assets:save'", "assetsSaveX: (args) => ipcRenderer.invoke('assets:save'"));

// ============================================================
section('D. main.js image renderer：库内相对 → 绝对 file://（行为级）');
// ============================================================
ok(/image\(token\)\s*\{/.test(MAIN), 'D1 renderer.image(token) 存在');
ok(MAIN.indexOf('file:///') >= 0, 'D2 含 file:/// 前缀拼接');
// 行为级抽取：把 isLibRelImg / toFileUrl 两个纯函数源码摘出来真跑
const helperSrc = MAIN.slice(MAIN.indexOf('const isLibRelImg'), MAIN.indexOf('// v2.4 F1'));
let HELPERS = null;
try { HELPERS = new Function(helperSrc + '\nreturn { isLibRelImg, toFileUrl };')(); } catch (e) { HELPERS = null; }
ok(!!HELPERS, 'D3 成功抽取 isLibRelImg / toFileUrl（纯函数，可行为级断言）');
if (HELPERS) {
  const { isLibRelImg, toFileUrl } = HELPERS;
  ok(isLibRelImg('assets/x.png') === true, 'D4 assets/x.png → 视为库内相对路径');
  ok(isLibRelImg('sub/dir/x.png') === true, 'D5 sub/dir/x.png → 库内相对路径');
  ok(isLibRelImg('http://a/b.png') === false, 'D6 ★ http:// 原样（非库内）');
  ok(isLibRelImg('https://a/b.png') === false, 'D7 ★ https:// 原样（非库内）');
  ok(isLibRelImg('data:image/png;base64,AA') === false, 'D8 ★ data: 原样');
  ok(isLibRelImg('file:///D:/x.png') === false, 'D9 ★ file:// 原样（绝对不再改写）');
  ok(isLibRelImg('/abs/x.png') === false, 'D10 ★ 以 / 开头 → 原样');
  ok(isLibRelImg('//cdn/x.png') === false, 'D11 ★ // 协议相对 → 原样');
  ok(isLibRelImg('#frag') === false, 'D12 # 锚点 → 原样');
  ok(toFileUrl('D:\\lib', 'assets/a b.png') === 'file:///D:/lib/assets/a%20b.png', 'D13 ★ 逐段 encodeURIComponent + 盘符规范',
    toFileUrl('D:\\lib', 'assets/a b.png'));
  ok(toFileUrl('/home/u/lib', 'a/b.png') === 'file:///home/u/lib/a/b.png', 'D14 POSIX 库根 → file:///home/u/lib/a/b.png',
    toFileUrl('/home/u/lib', 'a/b.png'));
  ok(toFileUrl('D:/lib', '中文/x.png') === 'file:///D:/lib/' + encodeURIComponent('中文') + '/x.png', 'D15 中文段逐段编码');
}
hasTeeth('D scheme 排除', (src) => {
  const hs = src.slice(src.indexOf('const isLibRelImg'), src.indexOf('// v2.4 F1'));
  const H = new Function(hs + '\nreturn { isLibRelImg };')();
  return H.isLibRelImg('https://a/b.png') === false;
}, MAIN, MAIN.replace("if (/^[a-zA-Z][a-zA-Z0-9+.\\-]*:/.test(s)) return false;", ''));

// ============================================================
section('E. renderer.js paste 默认走 assets:save');
// ============================================================
const iPaste = R.indexOf("editorEl.addEventListener('paste'");
const pasteBody = iPaste >= 0 ? R.slice(iPaste, R.indexOf('\n});', iPaste) + 4) : '';
ok(iPaste >= 0, 'E0 定位到 paste 处理器');
ok(/assetsSave\(/.test(pasteBody), 'E1 ★ paste 处理器调用 window.api.assetsSave');
ok(pasteBody.indexOf('uploadImageFromDataUrl') < 0, 'E2 ★ paste 处理器**不再**调 uploadImageFromDataUrl（图床降级为右键显式）');
ok(/!\[\u4fdd\u5b58\u4e2d\u2026\]\(\)/.test(pasteBody) || pasteBody.indexOf('保存中') >= 0, 'E3 占位符文案 = ![保存中…]()');
ok(/cmReplaceFirst\(placeholder, ''\)/.test(pasteBody), 'E4 失败清占位符（不静默）');
ok(/cmReplaceFirst\(placeholder, '!\[\]\('\s*\+ relFromDoc\(currentRel, r\.data\.rel\)/.test(pasteBody)
  || pasteBody.indexOf("'![](' + relFromDoc(currentRel, r.data.rel) + ')'") >= 0,
  'E5 ★ 成功回填 ![](…)，路径经 relFromDoc 转「文档目录基准」（v2.14 修：不再用库根基准）');
ok(/toast\(/.test(pasteBody), 'E6 失败有明确 toast（不静默）');
hasTeeth('E paste 走 assetsSave', (src) => {
  const i = src.indexOf("editorEl.addEventListener('paste'");
  const body = i >= 0 ? src.slice(i, src.indexOf('\n});', i) + 4) : '';
  return /assetsSave\(/.test(body) && body.indexOf('uploadImageFromDataUrl') < 0;
}, R, R.replace('window.api.assetsSave({ libraryId: activeLibId, dataUrl, origName: imgFile.name || \'\' })',
  'window.api.uploadImageFromDataUrl({ dataUrl, libraryId: activeLibId })'));

// ============================================================
section('F. index.html CSP 逐字等于 v2.14 新基线');
// ============================================================
const CSP = "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https://*.githubusercontent.com https://gitee.com";
ok(IDX.indexOf(CSP) >= 0, 'F1 ★ CSP 与新基线逐字一致');
ok(IDX.indexOf('unsafe-eval') < 0 && IDX.indexOf('wasm-unsafe-eval') < 0, 'F2 CSP 无 unsafe-eval / wasm-unsafe-eval');
// img-src 的**源表达式**集合里不得出现裸 `https:` / `http:`（`https://x` 是另一回事，勿用前缀误判）
// ★ 必须从 CSP 常量内解析（文件注释里也提到 `https:` 字样，全局 match 会误命中注释）
const imgDir = ((CSP.match(/img-src ([^;]+)/) || [])[1] || '').trim();
const imgToks = imgDir.split(/\s+/).filter(Boolean);
ok(imgToks.indexOf('https:') < 0 && imgToks.indexOf('http:') < 0, 'F3 img-src 未放全域 https:/http:', imgDir);
hasTeeth('F CSP 基线', (src) => src.indexOf(CSP) >= 0, IDX, IDX.replace(CSP, CSP.replace('https://gitee.com', 'https://evil.example.com')));

// ============================================================
section('G. 右键菜单：保存到库内 assets 为第一条');
// ============================================================
const iSyncImg = R.indexOf("node.kind === 'sync-image'");
const syncImgBody = iSyncImg >= 0 ? R.slice(iSyncImg, R.indexOf("} else if (node.kind === 'dir')", iSyncImg)) : '';
ok(syncImgBody.indexOf('保存到库内 assets') >= 0, 'G1 菜单含「保存到库内 assets」');
ok(syncImgBody.indexOf('保存到库内 assets') < syncImgBody.indexOf('上传此图到图床'), 'G2 ★ 「保存到库内 assets」排在「上传此图到图床」之前（默认路径）');
ok(/saveToAssets\(node\.path\)/.test(syncImgBody), 'G3 菜单项绑定 saveToAssets(node.path)');
hasTeeth('G 菜单顺序', (src) => {
  const i = src.indexOf("node.kind === 'sync-image'");
  const b = i >= 0 ? src.slice(i, src.indexOf("} else if (node.kind === 'dir')", i)) : '';
  return b.indexOf('保存到库内 assets') >= 0 && b.indexOf('保存到库内 assets') < b.indexOf('上传此图到图床');
}, R, R.replace("addCtxItem('保存到库内 assets', () => saveToAssets(node.path));\n    ", ''));

// ============================================================
section('H. main.js 相对路径基准 = 文档目录 + .. 越界拒绝（v2.14 M1 修）');
// ============================================================
ok(/function renderMarkdown\(raw,\s*docRel\)/.test(MAIN), 'H1 ★ renderMarkdown 有第 2 参 docRel');
const iImg = MAIN.indexOf('image(token) {');
const imgBody = iImg >= 0 ? MAIN.slice(iImg, MAIN.indexOf('const t = title == null', iImg)) : '';
ok(iImg >= 0, 'H2 定位到 renderer.image 分支体');
ok(/path\.posix\.dirname/.test(imgBody), 'H3 ★ image 分支用 path.posix.dirname(docRel) 求文档目录');
ok(/path\.posix\.normalize/.test(imgBody), 'H4 ★ image 分支用 path.posix.normalize 折叠 ./ 与 ../');
ok(/startsWith\('\.\.'\)/.test(imgBody), "H5 ★ image 分支含 startsWith('..') 越界拒绝分支（逃出库根 → 原样返回）");
ok(/renderMarkdown\(raw, rel\)/.test(MAIN), 'H6 ★ file:read 把 rel 透传给 renderMarkdown');
ok(/renderMarkdown\(content, rel\)/.test(MAIN), 'H7 ★ file:preview 把 rel 透传给 renderMarkdown（预览态同口径）');
// H8 ★ 语义核心（team-lead 真机裁定的固化）：**先归一、后判逃逸**。
//   归一在前 → 库内 `../` 回退（如 `_v214probe/esc.md` 写 `../x.png` → 落回库根 `<lib>/x.png`）判为合法；
//   只有归一后仍以 `..` 起头（真逃出库根）才拒。真机实证：`../../` 被拒（src 原样、nw=0），
//   `../` 归一后落库根下（file:// 前缀 + 落在库根之下），且库外同名文件**正对照 nw=1** 证明未被读到。
ok(/path\.posix\.normalize\(relFromRoot\)[\s\S]{0,80}startsWith\('\.\.'\)/.test(imgBody),
  'H8 ★ 归一在判逃逸之前（先折叠 ../ 再判出界）→ 库内 `../` 回退仍合法，仅真逃出库根才拒');
ok(!/function renderMarkdown\(raw, docRel\)[\s\S]{0,3000}throw/.test(MAIN.slice(MAIN.indexOf('function renderMarkdown(raw, docRel)'), MAIN.indexOf('function renderMarkdown(raw, docRel)') + 3000)),
  'H9 ★ 越界/无库/异常一律「原样返回 raw」，不抛异常（坏路径不会打断整篇渲染）');
hasTeeth('H8 归一先于判逃逸', (src) => {
  const i = src.indexOf('image(token) {');
  const b = i >= 0 ? src.slice(i, src.indexOf('const t = title == null', i)) : '';
  const a1 = b.indexOf('path.posix.normalize'), a2 = b.indexOf("startsWith('..')");
  return a1 >= 0 && a2 >= 0 && a1 < a2;
}, MAIN, MAIN.replace(
  "relFromRoot = path.posix.normalize(relFromRoot); // 折叠 ./ 与 ../\n                  if (!relFromRoot.startsWith('..')) src = toFileUrl(lib.path, relFromRoot);",
  "if (!relFromRoot.startsWith('..')) src = toFileUrl(lib.path, relFromRoot);\n                  relFromRoot = path.posix.normalize(relFromRoot);"));
hasTeeth('H 越界拒绝分支', (src) => {
  const i = src.indexOf('image(token) {');
  const b = i >= 0 ? src.slice(i, src.indexOf('const t = title == null', i)) : '';
  return /startsWith\('\.\.'\)/.test(b);
}, MAIN, MAIN.replace("if (!relFromRoot.startsWith('..')) src = toFileUrl(lib.path, relFromRoot);",
  'src = toFileUrl(lib.path, relFromRoot);'));

// ============================================================
section('I. renderer.js relFromDoc 纯函数 + paste/saveToAssets 回填走它');
// ============================================================
const PB = '/* v2.13_M2.3b_PURE_BEGIN */';
const PE = '/* v2.13_M2.3b_PURE_END */';
ok(R.indexOf('function relFromDoc(') >= 0, 'I1 ★ renderer.js 定义纯函数 relFromDoc');
ok(/previewFile\(content, currentRel\)/.test(R), 'I2 ★ renderPreview 透传 currentRel → previewFile');
{
  const pa = R.indexOf(PB), pb = R.indexOf(PE);
  const pureSrc = (pa >= 0 && pb > pa) ? R.slice(pa + PB.length, pb) : '';
  let REL = null;
  try { REL = new Function(pureSrc + '\nreturn { relFromDoc };')(); } catch (_) { REL = null; }
  ok(!!REL, 'I3 成功从纯逻辑区抽取 relFromDoc（new Function 真跑）');
  if (REL) {
    const f = REL.relFromDoc;
    ok(f('notes/a.md', 'assets/x.png') === '../assets/x.png', "I3a ('notes/a.md','assets/x.png') → ../assets/x.png", f('notes/a.md', 'assets/x.png'));
    ok(f('a.md', 'assets/x.png') === 'assets/x.png', "I3b ('a.md','assets/x.png') → assets/x.png", f('a.md', 'assets/x.png'));
    ok(f('notes/deep/a.md', 'assets/x.png') === '../../assets/x.png', "I3c ('notes/deep/a.md','assets/x.png') → ../../assets/x.png", f('notes/deep/a.md', 'assets/x.png'));
    ok(f('notes/a.md', 'notes/assets/x.png') === 'assets/x.png', "I3d ('notes/a.md','notes/assets/x.png') → assets/x.png（同前缀）", f('notes/a.md', 'notes/assets/x.png'));
  }
}
ok(/relFromDoc\(currentRel, r\.data\.rel\)/.test(pasteBody), 'I4 ★ paste 回填走 relFromDoc(currentRel, rel)');
ok(/relFromDoc\(currentRel, oldRel\)/.test(R) && /relFromDoc\(currentRel, r\.data\.rel\)/.test(R), 'I5 ★ saveToAssets 双基准（新 doc 基准 + 兼容旧库根基准）');
hasTeeth('I paste 回填走 relFromDoc', (src) => {
  const i = src.indexOf("editorEl.addEventListener('paste'");
  const body = i >= 0 ? src.slice(i, src.indexOf('\n});', i) + 4) : '';
  return /relFromDoc\(currentRel, r\.data\.rel\)/.test(body);
}, R, R.replace("cmReplaceFirst(placeholder, '![](' + relFromDoc(currentRel, r.data.rel) + ')');",
  "cmReplaceFirst(placeholder, '![](' + r.data.rel + ')');"));
hasTeeth('I relFromDoc 真值', (src) => {
  const a = src.indexOf(PB), b = src.indexOf(PE);
  if (a < 0 || b <= a) return false;
  let M2; try { M2 = new Function(src.slice(a + PB.length, b) + '\nreturn { relFromDoc };')(); } catch (_) { return false; }
  const f = M2.relFromDoc;
  return f('notes/a.md', 'assets/x.png') === '../assets/x.png'
    && f('a.md', 'assets/x.png') === 'assets/x.png'
    && f('notes/deep/a.md', 'assets/x.png') === '../../assets/x.png'
    && f('notes/a.md', 'notes/assets/x.png') === 'assets/x.png';
}, R, R.replace("new Array(docSegs.length - i).fill('..')", "new Array(docSegs.length - i).fill('.')"));

// ============================================================
section('J. preload.previewFile 转发第 2 参 rel');
// ============================================================
ok(/previewFile:\s*\(content, rel\)\s*=>\s*ipcRenderer\.invoke\('file:preview',\s*\{\s*content,\s*rel\s*\}\)/.test(PRE),
  'J1 ★ preload.previewFile(content, rel) → { content, rel }');
hasTeeth('J previewFile 转发 rel', (src) => /previewFile:\s*\(content, rel\)\s*=>/.test(src),
  PRE, PRE.replace("previewFile: (content, rel) => ipcRenderer.invoke('file:preview', { content, rel })",
    "previewFile: (content) => ipcRenderer.invoke('file:preview', { content })"));

// ============================================================
console.log('\n============================================');
console.log('  v2.14 M1 库内本地图门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
