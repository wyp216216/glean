/* ============================================================================
 * _check_v215_mm.js —— v2.15 第 5.4 件专项门禁：OCR 图片识别 + 文生图 `/img`
 *
 * 覆盖（renderer.js / index.html / styles.css）：
 *   A 文生图 `/img`：数据源 ai:image + 失败分支 + 落盘走既有 assets:save + 插入 ![](relFromDoc) + 无空 catch + 零弹层
 *   B OCR：ai:ocr 调用（{libraryId,rel} / {dataUrl} 双口径）+ 失败分支（后端中文文案 + 引导 openAiConfig）
 *   C 右键「识别文字」：落在 AI 分组内、与图床项同组不顶掉；未配置灰置（aria-disabled）+ 可执行引导
 *   D sync-image 分支：AI 分组**恒接**（4 条路径都 afterImgBed，无早退吞掉）+ 图床项仍在
 *   E `/img` 行内提示：v2.16 M4-4 起宿主 = AI 面板（不新造浮层）+ 未配置转灰 + 去 AI 设置可点
 *   F 纯逻辑 v215ParseImgCmd / v215LibRelFromDoc（实跑）
 *   G index.html + CSS（仅变量、不新增字号）
 *   H 有牙自证（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v215_mm.js）；收尾显式 process.exit。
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
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return j < 0 ? src.slice(i) : src.slice(i, j);
}
function emptyCatches(src) {
  const out = [];
  const re = /catch\s*(?:\([^)]*\))?\s*\{/g;
  let m;
  while ((m = re.exec(src))) {
    let i = m.index + m[0].length, depth = 1, body = '';
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '{') depth++;
      else if (c === '}') { depth--; if (depth === 0) break; }
      body += c; i++;
    }
    if (!body.trim()) out.push('@' + m.index);
  }
  return out;
}
const J = (x) => JSON.stringify(x);

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const CSS = readSrc('styles.css');
const PURE_BEGIN = '/* v2.15_M4_PURE_BEGIN */';
const PURE_END = '/* v2.15_M4_PURE_END */';
function pureOf(src) {
  const a = src.indexOf(PURE_BEGIN), b = src.indexOf(PURE_END);
  if (a < 0 || b <= a) throw new Error('pure region not found');
  return new Function(src.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215ParseImgCmd, v215LibRelFromDoc };')();
}
const MM_A = '// v2.15 M4：OCR 图片识别 + 文生图';
const MM_B = '// v2.10 四块（A Agent/Skill 库';
const CTX_A = '// v2.15 第 5 件：可灰置但保留「可点引导」的菜单项';
const CTX_B = 'function showCtxMenu(x, y, node) {';
const SI_A = "} else if (node.kind === 'sync-image') {";
const SI_B = "} else if (node.kind === 'dir') {";
const mmRegion = sliceBetween(R, MM_A, MM_B);
const ctxRegion = sliceBetween(R, CTX_A, CTX_B);
const syncImg = sliceBetween(R, SI_A, SI_B);
const mmOf = (s) => sliceBetween(s, MM_A, MM_B);
const ctxOf = (s) => sliceBetween(s, CTX_A, CTX_B);
const syncImgOf = (s) => sliceBetween(s, SI_A, SI_B);

console.log('===== v2.15 第 5.4 件门禁：OCR 识别 + 文生图 `/img` =====');

// ---------- A ----------
section('A. 文生图 `/img`（ai:image → assets:save → 插入 ![](rel)）');
ok(mmRegion.length > 2000, 'M4 渲染区已定位', 'len=' + mmRegion.length);
ok(mmRegion.includes('await window.api.aiImage({ prompt: p })'), '调用点：ai:image（prompt）', '');
ok(mmRegion.includes('await window.api.assetsSave({ libraryId: activeLibId, dataUrl: r.dataUrl, origName: origName })'), '落盘走既有 assets:save（主进程不写盘）', '');
ok(mmRegion.includes('const rel = relFromDoc(currentRel, s.data.rel);'), '入库路径走既有 relFromDoc 口径', '');
ok(mmRegion.includes("const md = '![' + p.slice(0, 40) + '](' + rel + ')';"), '插入 ![](相对路径)', '');
ok(mmRegion.includes('insertMarkdownOrCopy(md,'), '复用统一落点（编辑态 insertText）', '');
ok(mmRegion.includes('if (!r || !r.ok)') && mmRegion.includes('文生图失败：'), '生成失败分支给可读文案', '');
ok(mmRegion.includes("!s.ok || !s.data || !s.data.rel") && mmRegion.includes('保存到库内 assets 失败'), '保存失败分支给可读文案', '');
ok(mmRegion.includes('catch (e)') && mmRegion.includes('文生图出错：'), '异常分支给可读文案', '');
ok(mmRegion.includes('if (!aiReady())') && mmRegion.includes('openAiConfig();'), '关键守卫：未配置 → 引导 AI 设置', '');
ok(mmRegion.includes('let aiImgBusy = false;') && mmRegion.includes('if (aiImgBusy)'), '重入守卫存在', '');
ok(emptyCatches(mmRegion).length === 0, 'M4 渲染区无空 catch', emptyCatches(mmRegion).join(','));
ok(!/openModal/.test(mmRegion), 'M4 渲染区零 openModal（不占用唯一弹层）', '');

// ---------- B ----------
section('B. OCR（ai:ocr 双口径 + 失败引导）');
ok(mmRegion.includes('async function ocrInlineImage(libRel, dataUrl)'), 'ocrInlineImage 存在', '');
ok(mmRegion.includes('await window.api.aiOcr(args)'), '调用点：ai:ocr', '');
ok(mmRegion.includes('const args = dataUrl ? { dataUrl: dataUrl } : { libraryId: activeLibId, rel: libRel };'), '入参双口径（{dataUrl} / {libraryId,rel}）', '');
ok(mmRegion.includes("toast('识别中…')"), '等待态「识别中…」', '');
ok(mmRegion.includes('toast(aiErrText(r), true)') && mmRegion.includes('openAiConfig();'), '失败：用后端中文文案 + 引导 openAiConfig', '');
ok(mmRegion.includes('未识别到文字'), '空结果分支', '');
ok(mmRegion.includes('识别失败：'), '异常分支给可读文案', '');
ok(mmRegion.includes('if (!aiReady())'), '关键守卫：未配置 → 引导', '');
ok(mmRegion.includes('if (!libRel && !dataUrl)'), '空入参守卫', '');

// ---------- C ----------
section('C. 右键「识别文字」（AI 分组内 · 灰置不隐藏）');
ok(ctxRegion.includes('function addCtxOcrItem(docSrc)'), 'addCtxOcrItem 存在', '');
ok(ctxRegion.includes("addCtxItem('识别文字', () => ocrInlineImage(libRel));"), '配置就绪 → 可点「识别文字」', '');
ok(ctxRegion.includes("addCtxItemSoft('识别文字（需配置支持看图的模型）'"), '未配置 → 灰置项文案（缺什么 + 配什么）', '');
ok(ctxRegion.includes("item.setAttribute('aria-disabled', 'true')"), '未配置项 aria-disabled（可聚焦可读屏）', '');
ok(ctxRegion.includes('openAiConfig();'), '未配置点击 → 直达设置（去哪配）', '');
ok(ctxRegion.includes('function addCtxItemSoft(label, handler, disabled)'), '灰置项工厂存在', '');
ok(ctxRegion.includes('v215LibRelFromDoc(currentRel, docSrc)'), 'doc 相对路径 → 库内相对路径（ai:ocr rel 口径）', '');
ok(emptyCatches(ctxRegion).length === 0, '菜单项区无空 catch', emptyCatches(ctxRegion).join(','));
ok(!/openModal/.test(ctxRegion), '菜单项区零 openModal', '');

// ---------- D ----------
section('D. sync-image 分支：AI 分组恒接 + 图床项未顶掉');
ok(syncImg.includes("addCtxItem('保存到库内 assets', () => saveToAssets(node.path));"), '图片组项仍在（保存到库内 assets）', '');
ok(syncImg.includes("addCtxItem('上传此图到图床', () => uploadAndReplace(node.path));"), '图片组项仍在（上传此图到图床）', '');
ok(syncImg.includes("addCtxGroupLabel('AI');"), 'AI 分组标题在场', '');
ok(syncImg.includes('addCtxOcrItem(node.path);'), 'AI 分组含「识别文字」', '');
{
  const n = (syncImg.match(/afterImgBed\(\);/g) || []).length;
  ok(n === 4, 'AI 分组在 4 条路径都追加（图床各守卫不再早退吞掉）', 'count=' + n);
  const iAssets = syncImg.indexOf("'保存到库内 assets'");
  const iLabel = syncImg.indexOf("addCtxGroupLabel('AI')");
  const iUpload = syncImg.indexOf("'上传此图到图床'");
  ok(iAssets >= 0 && iAssets < iLabel, '顺序：图片组在前', '');
  ok(iUpload >= 0 && iLabel < iUpload, 'AI 分组在图片组收尾处（不含最后一图床项之后）', 'label=' + iLabel + ' up=' + iUpload);
}
ok((syncImg.match(/return finishCtxMenu\(x, y\);/g) || []).length === 3, '早退路径均为 3 条（与既有守卫一一对应）', '');

// ---------- E ----------
section('E. `/img` 行内提示（宿主迁到 AI 面板 · 未配置转灰）');
ok(mmRegion.includes('function updateImgSyntaxHint()'), 'updateImgSyntaxHint 存在', '');
// v2.16 M4-4：`syntaxBarEl.classList.toggle('img-mode', g.isImg)` 让位行已随 #syntax-bar 删除（宿主迁到 #ai-pane）。
ok(!mmRegion.includes('syntaxBarEl'),
  'v2.16 M4-4：updateImgSyntaxHint() 不再引用已删的 syntaxBarEl（img-mode 让位行已移除）', '');
ok(mmRegion.includes("imgSyntaxHintEl.classList.toggle('is-warn', !ready)"), '未配置 → 整条转灰（.is-warn）', '');
ok(mmRegion.includes("code.textContent = '/img'"), '命令词走 code 口径', '');
ok(mmRegion.includes("txt.textContent = ready ? '生成配图：描述你要的画面，Enter 生成' : '未配置图像生成端点'"), '文案：已配置提示 / 未配置原因', '');
ok(mmRegion.includes("btn.textContent = '去 AI 设置'") && mmRegion.includes('openAiConfig();'), '「去 AI 设置」保留可点', '');
ok(R.includes('const g = v215ParseImgCmd(raw);') && R.includes('if (g.isImg) {') && R.includes('runAiGenImage(g.prompt);'), '发送入口拦 `/img`（不走普通对话）', '');
ok(R.includes('updateImgSyntaxHint(); // v2.15 第 5 件：`/img` 行内提示'), '#ai-input input → 联动提示', '');

// ---------- F ----------
section('F. 纯逻辑 v215ParseImgCmd / v215LibRelFromDoc（实跑）');
let P = null;
try { P = pureOf(R); } catch (e) { ok(false, '纯逻辑区抽取', e.message); }
if (P) {
  const g1 = P.v215ParseImgCmd('/img 一只戴帽子的猫');
  ok(g1.isImg === true && g1.prompt === '一只戴帽子的猫', '[纯逻辑] `/img 描述` → prompt 取前缀后全部', J(g1));
  const g2 = P.v215ParseImgCmd('/img');
  ok(g2.isImg === true && g2.prompt === '', '[纯逻辑] 裸 `/img` → 命中但 prompt 空（交给调用方提示）', J(g2));
  ok(P.v215ParseImgCmd('/imgfoo').isImg === false, '[纯逻辑] `/imgfoo` 不误命中（须空白或结尾）', '');
  ok(P.v215ParseImgCmd('/IMG 猫').isImg === true, '[纯逻辑] 大小写不敏感', '');
  const g3 = P.v215ParseImgCmd('  /img   猫  ');
  ok(g3.isImg === true && g3.prompt === '猫', '[纯逻辑] 首尾空白归一', J(g3));
  ok(P.v215ParseImgCmd('普通指令 /img 猫').isImg === false, '[纯逻辑] 非行首 → 不命中（走普通对话）', '');

  ok(P.v215LibRelFromDoc('notes/a.md', '../assets/x.png') === 'assets/x.png', '[纯逻辑] `..` 回退到库根（子目录文档）', '');
  ok(P.v215LibRelFromDoc('notes/sub/a.md', 'assets/x.png') === 'notes/sub/assets/x.png', '[纯逻辑] 文档相对 → 库内相对', '');
  ok(P.v215LibRelFromDoc('a.md', 'assets/x.png') === 'assets/x.png', '[纯逻辑] 库根文档不变', '');
  ok(P.v215LibRelFromDoc('a.md', '../../x.png') === 'x.png', '[纯逻辑] 越出库根的多余 `..` 丢弃（不产 `../`）', '');
  ok(P.v215LibRelFromDoc('notes\\a.md', '..\\assets\\x.png') === 'assets/x.png', '[纯逻辑] 反斜杠路径归一', '');
}

// ---------- G ----------
section('G. index.html + CSS（仅变量）');
ok(H.includes('id="syntax-img-hint"'), 'index.html：#syntax-img-hint 仍在（M4-4 已迁宿主到 AI 面板 #ai-input 上方）', '');
for (const cls of ['.ctx-item.is-disabled', '#syntax-img-hint', '#syntax-img-hint .img-hint-text', '#syntax-img-hint.is-warn']) {
  ok(CSS.includes(cls), 'CSS：' + cls, '');
}
{
  const blk = sliceBetween(CSS, '/* ---------- v2.15 M4：', '/* ---------- v2.15 M3：');
  ok(blk.length > 100, 'M4 新增 CSS 块已定位', 'len=' + blk.length);
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(blk), 'M4 新增 CSS 无硬编码色值', '');
  ok(/var\(--(text-dim|accent)\)/.test(blk), 'M4 新增 CSS 走变量', '');
  const fsizes = (blk.match(/font-size:\s*([\d.]+px)/g) || []).map((s) => s.replace(/font-size:\s*/, ''));
  ok(fsizes.every((s) => ['15px', '13px', '12px', '11px', '10px'].indexOf(s) >= 0), '不新增字号（只 15/13/12/11/10px）', fsizes.join(',') || '(none)');
  ok(/cursor:\s*default/.test(blk), '灰置项 cursor:default（无 hover 高亮）', '');
}

// ---------- H ----------
section('H. 有牙自证（原样 PASS / 变异 FAIL）');
hasTeeth('`/img` 前缀解析（不是空壳）', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215ParseImgCmd };')();
  return p.v215ParseImgCmd('/img 猫').isImg === true;
}, R, R.replace("return { isImg: true, prompt: (m[1] || '').trim() };", "return { isImg: false, prompt: (m[1] || '').trim() };"));

hasTeeth('库内相对路径还原（`..` 回退）', (s) => {
  const a = s.indexOf(PURE_BEGIN), b = s.indexOf(PURE_END);
  const p = new Function(s.slice(a + PURE_BEGIN.length, b) + '\nreturn { v215LibRelFromDoc };')();
  return p.v215LibRelFromDoc('notes/a.md', '../assets/x.png') === 'assets/x.png';
}, R, R.replace("if (p === '..') { if (out.length) out.pop(); }", "if (p === '..') { out.push(p); }"));

hasTeeth('AI 分组 4 条路径恒接', (s) => (syncImgOf(s).match(/afterImgBed\(\);/g) || []).length === 4,
  R, R.replace("    afterImgBed();\n  } else if (node.kind === 'dir') {", "  } else if (node.kind === 'dir') {"));

hasTeeth('未配置项 aria-disabled（灰置可读屏）', (s) => {
  const c = ctxOf(s);
  return c.includes("item.setAttribute('aria-disabled', 'true')") && c.includes('（需配置支持看图的模型）');
}, R, R.replace("  if (disabled) { item.setAttribute('aria-disabled', 'true'); item.title = label; }", '  if (disabled) { item.title = label; }'));

hasTeeth('文生图落盘走既有 assets:save', (s) => mmOf(s).includes('await window.api.assetsSave({ libraryId: activeLibId, dataUrl: r.dataUrl, origName: origName });'),
  R, R.replace('await window.api.assetsSave({ libraryId: activeLibId, dataUrl: r.dataUrl, origName: origName });', 'await window.api.writeFile(r.dataUrl);'));

// ---------- 收口 ----------
console.log('\n===== 结果：' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('失败项：'); for (const f of fails) console.log('  - ' + f); }
process.exit(fail ? 1 : 0);
