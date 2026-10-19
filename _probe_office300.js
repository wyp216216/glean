/* ============================================================================
 * _probe_office300.js —— 批 8 收口 §5：**打包产物** Office 全链路验收（CDP）
 *
 * 判绿依据一律是**自身产物文件**（库内 md / 磁盘上的 docx/xlsx/pptx / diag.log 段），
 * 不看 stdout 字节数、不看 IPC 回包的 message 文案。
 *
 * 七段：
 *   D  diag 段归属 + 模块挂载（12 模块 + db 记账行 = 13 行）+ office 5 通道
 *   I  导入 docx / xlsx / pptx 各一次 → 入库、产物 md 有内容
 *   E  导出 docx / xlsx / pptx 各一次 → 文件真在磁盘；pptx 用 parsePptx 读回
 *   C  office:clipboardHtml 两态（无 HTML 返回空且不报错 / 有 HTML 返回非空）
 *   P  office:openExternal（PDF）**只断言通道返回 ok 或明确失败原因，不真起外部程序**
 *
 * ★ 为什么 diag 与库都是**本进程**直接读 fs：批 8c/8d 反复实测，同一 bash 命令里
 *   「起 app → 立刻读」会拿到旧快照（文件视图竞态）；独立进程读才准。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');
const kit = require('./tests/walkthrough/_probe-kit');

function argOf(name, def) {
  const i = process.argv.indexOf('--' + name);
  return i > 0 ? process.argv[i + 1] : def;
}

const PORT = Number(argOf('port', 9461));
const LIB = argOf('lib', 'D:/tmp/o300-lib-1');
const EXE = argOf('exe', '');
const PROF = argOf('userdata', 'D:/tmp/o300-prof-1');
const LIBID = argOf('libid', 'lib-o300');
const ROOT = __dirname;
const FIX = path.join(ROOT, 'tests', 'fixtures');
const OFFICE = require('./office/index.js');   // 与 asar 内逐字节一致（已由 _pack3000a7.js 断言）

const DIAG = path.join(process.env.LOCALAPPDATA || 'C:/Users/71941/AppData/Local', 'Temp', 'excerpt-reader-diag.log');

// 「diag 摘要 ⟷ 模块文件」配对（_check_v219_diag.js 的 MODS 口径 + v3.0 批 9/10 新增三模块）+ db 记账行
// ★ 3.0.0 交付口径（实测重取，不是拿 alpha.7 的 12 个照抄）：
//   alpha.7 时是 12 模块 + db = 13 个标签；3.0 正式版把批 9/10 的 storyboard / novel / scene
//   也挂进了 main.js，故 **15 模块 + db = 15 个唯一标签**（db 与模块名不重合，故标签数=15）。
const MODS300 = ['ai', 'workbench', 'history', 'prompts', 'git', 'ai-ext', 'cloud',
  'desktop-bubble', 'sync', 'ai-agents', 'novel', 'office', 'storyboard', 'scene'];
// ★ 行数 ≠ 标签数：desktop-bubble 这行在**模块自身**（desktop-bubble/index.js:256）与
//   **main.js:3047** 各写一次，真机必然出现两行。故「行 16 / 唯一标签 15 / 唯一重复项就是
//   desktop-bubble」三条分开断，既有牙又不撒谎。
const EXP_LINES = 16;
const EXP_LABELS = 15;

const psRun = (cmd) => execFileSync('powershell',
  ['-NoProfile', '-NonInteractive', '-Command', cmd],
  { stdio: ['ignore', 'pipe', 'pipe'], encoding: 'utf8', timeout: 20000 });

(async () => {
  const T = kit.reporter();
  const P = await kit.connect({ port: PORT });
  const L = kit.library(LIB);
  const J = (v) => JSON.stringify(v);

  /* ======================================================================
   * D. diag：段归属 + 模块挂载 + office 通道数
   * ==================================================================== */
  console.log('\n---------- D. diag 段归属与模块挂载 ----------');
  let seg = [];
  try {
    const lines = fs.readFileSync(DIAG, 'utf8').split('\n');
    let start = -1;
    for (let i = lines.length - 1; i >= 0; i--) if (lines[i].includes('bootstrap 进入')) { start = i; break; }
    seg = start < 0 ? [] : lines.slice(start);
  } catch (e) { seg = []; }
  const exeLine = seg.find((l) => l.includes('路径: exe=')) || '';
  T.ok(!!EXE && exeLine.replace(/\\/g, '/').includes('pkg300'), 'D1 diag 段归属 = 本次打包产物', exeLine.trim().slice(0, 120));

  const mountedLines = seg.filter((l) => /模块已挂载/.test(l));
  const labels = mountedLines.map((l) => (l.match(/([A-Za-z][\w-]*) 模块已挂载/) || [])[1] || '?');
  const uniqLabels = Array.from(new Set(labels));
  const dupLabels = labels.filter((l, i) => labels.indexOf(l) !== i);
  T.ok(mountedLines.length === EXP_LINES, `D2a 末次启动段「模块已挂载」${EXP_LINES} 行`, '实测 ' + mountedLines.length + '：' + labels.join(' / '));
  T.ok(uniqLabels.length === EXP_LABELS && uniqLabels.indexOf('db') >= 0,
    `D2b 去重后 ${EXP_LABELS} 个模块标签齐备（14 MODS + db 记账行）`, uniqLabels.join(' / '));
  T.ok(dupLabels.length === 1 && dupLabels[0] === 'desktop-bubble',
    'D2c 唯一重复行是 desktop-bubble（模块自身 + main.js 各记一次，已知双记非缺陷）', dupLabels.join(','));
  const missMod = MODS300.filter((m) => labels.indexOf(m) < 0);
  T.ok(missMod.length === 0, `D3 ${MODS300.length} 个模块逐一点名都在（含批 9/10 的 storyboard / novel / scene）`, missMod.join(','));
  const officeLine = mountedLines.find((l) => /office 模块已挂载/.test(l)) || '';
  T.ok(officeLine.includes('office 模块已挂载（5 通道：import / convert / openExternal / export / clipboardHtml）'),
    'D4 office 报「5 通道」且五条逐一点名（批 8d 缺陷的回归钉）', officeLine.trim().slice(0, 140));
  const offIdx = labels.indexOf('office');
  T.ok(offIdx >= 0 && officeLine.length > 0, 'D5 office 是活体挂载（不是只出现在源码里）');

  /* ======================================================================
   * I. 导入三格式
   * ==================================================================== */
  console.log('\n---------- I. 导入 docx / xlsx / pptx ----------');
  const IMP = [
    ['docx', 'min.docx', '由 Office 文档导入：min.docx'],
    ['xlsx', 'min.xlsx', '由 Office 文档导入：min.xlsx'],
    ['pptx', 'min.pptx', '## 第1页'],
  ];
  const imported = [];
  for (const [fmt, file, must] of IMP) {
    const abs = path.join(FIX, file).replace(/\\/g, '/');
    const srcSize = fs.existsSync(abs) ? fs.statSync(abs).size : -1;
    T.ok(srcSize > 0, `I-${fmt}1 夹具在盘上且非空`, file + ' ' + srcSize + ' 字节');
    let r = null;
    try { r = await P.ev('window.api.officeConvert(' + J({ libId: LIBID, filePaths: [abs], relDir: '导入' }) + ')'); }
    catch (e) { r = { ok: false, message: String(e && e.message) }; }
    T.ok(!!r && r.ok === true, `I-${fmt}2 通道返回 ok`, r && r.message);
    const f = (r && r.data && r.data.files && r.data.files[0]) || null;
    T.ok(!!f && f.format === fmt, `I-${fmt}3 识别格式 = ${fmt}`, f && f.format);
    const docRel = f && f.docPath;
    T.ok(!!docRel && L.exists(docRel), `I-${fmt}4 产物 md 真落进库`, docRel);
    const body = docRel ? L.read(docRel) : '';
    T.ok(body.length > 40, `I-${fmt}5 产物 md 有内容`, (docRel || '') + ' ' + body.length + ' 字符');
    T.ok(body.indexOf(must) >= 0, `I-${fmt}6 产物 md 含预期内容`, must);
    imported.push({ fmt, rel: docRel, body });
  }
  // 三份产物互不覆盖（同名加序号那条逻辑的反向钉）
  const rels = imported.map((x) => x.rel).filter(Boolean);
  T.ok(new Set(rels).size === rels.length, 'I7 三份导入产物互不覆盖', rels.join(' | '));

  /* ======================================================================
   * E. 导出三格式（含 pptx 用 parsePptx 读回）
   * ==================================================================== */
  console.log('\n---------- E. 导出 docx / xlsx / pptx ----------');
  const SRC_REL = '笔记/验收.md';
  const srcMd = L.read(SRC_REL);
  T.ok(srcMd.indexOf('## 导入链路') >= 0 && srcMd.indexOf('## 导出链路') >= 0,
    'E0 待导出文档在库内且含两个二级标题', SRC_REL + ' ' + srcMd.length + ' 字符');
  const md5Before = L.md5(SRC_REL);

  const exported = {};
  for (const fmt of ['docx', 'xlsx', 'pptx']) {
    let r = null;
    try { r = await P.ev('window.api.officeExport(' + J({ libId: LIBID, rel: SRC_REL, format: fmt }) + ')'); }
    catch (e) { r = { ok: false, message: String(e && e.message) }; }
    T.ok(!!r && r.ok === true, `E-${fmt}1 通道返回 ok`, r && r.message);
    const outRel = r && r.data && r.data.rel;
    const bytes = (r && r.data && r.data.bytes) || 0;
    const outAbs = outRel ? path.join(LIB, outRel) : '';
    const onDisk = outAbs && fs.existsSync(outAbs);
    T.ok(onDisk, `E-${fmt}2 产物文件真在磁盘上`, outRel);
    const realSize = onDisk ? fs.statSync(outAbs).size : -1;
    T.ok(realSize > 0 && realSize === bytes, `E-${fmt}3 磁盘字节数 == 回包 bytes`, realSize + ' / ' + bytes);
    if (fmt === 'pptx') {
      T.ok(Number(r && r.data && r.data.slides) === 3, 'E-pptx4 页数 = 3（1 个 # + 2 个 ##）', 'slides=' + (r && r.data && r.data.slides));
    }
    exported[fmt] = { rel: outRel, abs: outAbs, size: realSize };
  }
  // 三种格式都是 OOXML zip：首 4 字节 PK\x03\x04
  for (const fmt of ['docx', 'xlsx', 'pptx']) {
    const b = exported[fmt].abs && fs.existsSync(exported[fmt].abs) ? fs.readFileSync(exported[fmt].abs) : Buffer.alloc(0);
    T.ok(b.length > 4 && b.readUInt32LE(0) === 0x04034b50, `E-${fmt}5 产物是合法 OOXML zip（PK\\x03\\x04）`, 'magic=' + (b.length ? b.readUInt32LE(0).toString(16) : '空'));
  }
  // pptx 能被 parsePptx 读回（读侧判据：`## 第N页` + 首段当标题）
  let back = null;
  try { back = OFFICE.parsePptx(fs.readFileSync(exported.pptx.abs)); } catch (e) { back = { err: String(e && e.message) }; }
  T.ok(!!back && typeof back.md === 'string' && back.md.indexOf('## 第1页') >= 0,
    'E-pptx6 parsePptx 能把产物读回（第1页在）', back && back.md ? back.md.split('\n')[0] : (back && back.err));
  T.ok(!!back && back.md && back.md.indexOf('## 第2页') >= 0 && back.md.indexOf('## 第3页') >= 0,
    'E-pptx7 三页都在（第2/3页）', back && back.md ? '共 ' + (back.md.match(/## 第\d+页/g) || []).length + ' 页' : '');
  T.ok(!!back && back.md && back.md.indexOf('导入链路') >= 0 && back.md.indexOf('导出链路') >= 0,
    'E-pptx8 页内文字真的写进去了（不是空页壳）');
  T.ok(L.md5(SRC_REL) === md5Before, 'E9 导出不回写源 md（md5 未变）');

  /* ======================================================================
   * C. office:clipboardHtml 两态
   * ==================================================================== */
  console.log('\n---------- C. office:clipboardHtml 两态 ----------');
  let savedClip = '';
  try { savedClip = psRun("try { Get-Clipboard -Raw } catch { '' }") || ''; } catch (_) { savedClip = ''; }

  // C1：剪贴板里**只有纯文本**（PowerShell Set-Clipboard 只写 CF_UNICODETEXT，不带 HTML）→
  //     通道必须 ok，html 为空字符串，且**不报错**
  let plainSet = false;
  try { psRun("Set-Clipboard -Value 'GLEAN_PLAIN_ONLY_300'"); plainSet = true; } catch (_) { plainSet = false; }
  T.ok(plainSet, 'C1 前置：剪贴板置为纯文本（无 HTML 格式）');
  let c1 = null;
  try { c1 = await P.ev('window.api.officeClipboardHtml()'); } catch (e) { c1 = { ok: false, message: String(e && e.message) }; }
  T.ok(!!c1 && c1.ok === true, 'C2 无 HTML 时通道不报错（ok=true）', c1 && c1.message);
  T.ok(!!c1 && c1.data && c1.data.html === '', 'C3 无 HTML 时 html 为空字符串', 'html=' + J(c1 && c1.data && c1.data.html));
  T.ok(!!c1 && c1.data && String(c1.data.text || '').indexOf('GLEAN_PLAIN_ONLY_300') >= 0,
    'C4 纯文本仍能读到（html 空不等于整条通道空）', 'text=' + String((c1 && c1.data && c1.data.text) || '').slice(0, 30));

  // C5：在渲染层真复制一段富文本（Chromium 会写正确的 CF_HTML）→ html 非空
  let copyRes = null;
  try {
    copyRes = await P.ev(`(function(){
      var d=document.createElement('div');
      d.setAttribute('style','position:fixed;left:-9999px;top:0');
      d.innerHTML='<b>加粗片段3000A7</b>普通文字';
      document.body.appendChild(d);
      var r=document.createRange(); r.selectNodeContents(d);
      var s=window.getSelection(); s.removeAllRanges(); s.addRange(r);
      var okc=false; try{ okc=document.execCommand('copy'); }catch(e){ okc=false; }
      s.removeAllRanges(); d.parentNode.removeChild(d);
      return {okc:okc};
    })()`);
  } catch (e) { copyRes = { okc: false, err: String(e && e.message) }; }
  T.ok(!!copyRes && copyRes.okc === true, 'C5 前置：渲染层富文本复制成功（execCommand copy）', J(copyRes));
  let c6 = null;
  try { c6 = await P.ev('window.api.officeClipboardHtml()'); } catch (e) { c6 = { ok: false, message: String(e && e.message) }; }
  T.ok(!!c6 && c6.ok === true, 'C6 有 HTML 时通道返回 ok', c6 && c6.message);
  const html6 = String((c6 && c6.data && c6.data.html) || '');
  T.ok(html6.length > 0, 'C7 有 HTML 时 html 非空', '长度 ' + html6.length);
  T.ok(html6.indexOf('加粗片段3000A7') >= 0, 'C8 剪贴板 HTML 里确实是刚才那段内容');
  // 还原用户剪贴板（只还原纯文本，够用且无副作用）
  try { if (savedClip) psRun('Set-Clipboard -Value ' + JSON.stringify(savedClip.slice(0, 4000))); } catch (_) { }

  /* ======================================================================
   * P. office:openExternal（PDF）—— 只断言 ok 或明确失败原因，不真起外部程序
   * ==================================================================== */
  console.log('\n---------- P. office:openExternal（PDF 通道） ----------');
  const apiKinds = await P.ev(`(function(){
    var a=window.api||{};
    return JSON.stringify({open:typeof a.officeOpenExternal, exp:typeof a.officeExport, con:typeof a.officeConvert, clip:typeof a.officeClipboardHtml});
  })()`);
  let kinds = {};
  try { kinds = JSON.parse(String(apiKinds)); } catch (_) { kinds = {}; }
  T.ok(kinds.open === 'function' && kinds.con === 'function' && kinds.exp === 'function' && kinds.clip === 'function',
    'P1 preload 四桥都在（openExternal / convert / export / clipboardHtml）', J(kinds));
  T.ok(L.exists('笔记/样张.pdf'), 'P2 库内有一份 .pdf（挂载前提：只读二进制，不进编辑器）');

  let p3 = null;
  try { p3 = await P.ev('window.api.officeOpenExternal(' + J({ libId: LIBID, rel: '../越界.pdf' }) + ')'); }
  catch (e) { p3 = { ok: false, message: String(e && e.message) }; }
  T.ok(!!p3 && p3.ok === false && Number(p3.code) === 403, 'P3 路径越界被拒（明确失败原因，403）', p3 && (p3.code + ' ' + p3.message));

  let p4 = null;
  try { p4 = await P.ev('window.api.officeOpenExternal(' + J({ libId: LIBID, rel: '笔记/没有这个.pdf' }) + ')'); }
  catch (e) { p4 = { ok: false, message: String(e && e.message) }; }
  T.ok(!!p4 && p4.ok === false && /文件不存在/.test(String(p4.message || '')), 'P4 不存在的文件被拒（明确失败原因：文件不存在）', p4 && p4.message);
  // ★ 不调用 openPath：按主理人禁令「不要真起外部程序」。ok 分支的实测留给人工点一次。

  T.done(P);
})().catch((e) => {
  console.error('探针异常：' + (e && e.stack || e));
  process.exitCode = 2;
});
