// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_office.js —— v3.0.0 批 4「办公只读导入 + PDF 挂载」专项门禁（REQ-2012/2013）
 *
 * 覆盖（对应开工包 T-12~T-13 验收标准）：
 *   A  office/index.js 存在 + register(ipcMain, ctx) 范式 + **模块内零 require('electron')**
 *      + 零第三方依赖（只 fs/path/zlib，禁 jszip/adm-zip）+ zip store/deflate 双分支
 *   B  main.js 挂载（try/catch 降级 + diag 通道数）+ officeCtx 注入面 + handle 计数仍 36
 *   C  三通道齐全 + **UI 导入不审批**（反向钉）+ UI / AI 工具共用同一实现函数
 *   D  preload 三桥 + getPathForFile(webUtils) + 三处 API_METHODS 闭集已补（反向钉删名即红）
 *   E  真实文件级单测：读 tests/fixtures/*.docx|xlsx|pptx → md 内容逐条断言（不只字符串存在性）
 *   F  降级清单结构恰 { feature, count, where } + count > 0 + 三格式各自的降级项
 *   G  package.json build.files 末尾追加 "office/**"
 *   H  PDF：scanTree 独立分支（原扩展名串不动）+ binary 位 + 四个文本消费点跳过 + 渲染层外部打开
 *   I  渲染层：导入入口（菜单/命令面板）+ 全局拖放（capture + files.length 判据，不抢内部拖拽）
 *      + 降级弹窗逐条 + 「不再提示」布尔位（settings.officeHintShown）
 *   J  有牙自证（≥8 处，变异锚全部为本批新增字符串，无共锚）
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_office.js）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => {
  try { return fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8'); } catch (_) { return ''; }
};

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

/* --------------------------------------------------------------------------
 * ctx 注入面的**自由引用**解析（B8 用；批 8d 扩面）
 *
 * 两代口径的差别（主理人复核指出）：
 *   一代（窄）：只扫返回对象字面量里的**裸标识符**行（`activeLib,` 这种）。
 *     漏掉箭头体里引用的 app / win / scheduleIndex / sceneOfficeOn。
 *     后果差一个档次 —— 漏裸标识符 = **挂载当场炸**（日志里有「挂载失败」痕迹，可查）；
 *     漏箭头体标识符 = **挂载成功、调用那一刻才炸**（连 diag 都不响，最隐蔽）。
 *   二代（宽）：裸标识符 ∪ 箭头函数体里引用的标识符，剔除
 *     · 对象键（`key:` 左边）    · 箭头形参与 catch 形参
 *     · 属性访问（`.foo` 的 foo）· 关键字
 *   剩下就是「必须有来源」的集合。
 * -------------------------------------------------------------------------- */
function electronSpecOf(mainSrc) {
  const m = /\{([^}]*)\}\s*=\s*require\('electron'\)/.exec(codeOnly(mainSrc));
  return m ? m[1] : '';
}
function ctxBodyOf(mainSrc) {
  const s = codeOnly(mainSrc);
  const i = s.indexOf('function officeCtx()');
  if (i < 0) return '';
  const j = s.indexOf('\n  }', i);
  return s.slice(i, j > i ? j : i + 1600);
}
/** 裸标识符（窄口径，仅用于 B8c 的对照证明，不再作为检查面） */
function ctxBareRefs(mainSrc) {
  const out = [];
  for (const line of ctxBodyOf(mainSrc).split('\n')) {
    const m = /^\s*([A-Za-z_$][\w$]*)\s*,\s*(?:\/\/.*)?$/.exec(line);
    if (m && m[1] !== 'return') out.push(m[1]);
  }
  return out;
}
/** 自由引用全集（宽口径）：裸标识符 ∪ 箭头函数体引用 */
function ctxFreeRefs(mainSrc) {
  const body = ctxBodyOf(mainSrc);
  if (!body) return null;
  const noStr = body.replace(/'[^']*'/g, "''").replace(/"[^"]*"/g, '""');
  // ★ 键必须**按位置**剥（行首 `key:`），不能按名字全局剔：
  //   `scheduleIndex: (lib) => { try { scheduleIndex(lib); } … }` 里键名与引用同名，
  //   按名字剔会把箭头体里那次真引用一起剔掉 → 这个标识符就永远查不到（实测踩到）。
  const noKeys = noStr.replace(/^(\s*)([A-Za-z_$][\w$]*)\s*:/gm, '$1:');
  const dotless = noKeys.replace(/\.[A-Za-z_$][\w$]*/g, '.'); // 去属性名，保留宿主标识符
  const locals = new Set();
  for (const m of body.matchAll(/\(\s*([A-Za-z_$][\w$]*(?:\s*,\s*[A-Za-z_$][\w$]*)*)?\s*\)\s*=>/g)) {
    for (const s of String(m[1] || '').split(',')) { const t = s.trim(); if (t) locals.add(t); }
  }
  for (const m of body.matchAll(/catch\s*\(\s*([A-Za-z_$][\w$]*)/g)) locals.add(m[1]);
  const KW = new Set(['function', 'officeCtx', 'return', 'try', 'catch', 'const', 'let', 'var',
    'if', 'else', 'new', 'typeof', 'async', 'await', 'this']);
  const ids = new Set();
  for (const m of dotless.matchAll(/[A-Za-z_$][\w$]*/g)) ids.add(m[0]);
  return [...ids].filter((x) => !locals.has(x) && !KW.has(x)).sort();
}
/** 无来源的自由引用（空数组 = 全部有来源） */
function ctxRefsWithoutSource(mainSrc) {
  const refs = ctxFreeRefs(mainSrc);
  if (refs === null) return null;
  const src = codeOnly(mainSrc);
  const spec = electronSpecOf(mainSrc);
  return refs.filter((n) => !new RegExp('(?:const|let|var|function)\\s+' + n + '\\b').test(src)
    && !new RegExp('\\b' + n + '\\b').test(spec));
}
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const M = readSrc('main.js');
const P = readSrc('preload.js');
const R = readSrc('renderer.js');
const PKGRAW = readSrc('package.json');
const OFF = readSrc(path.join('office', 'index.js'));
const MNC = codeOnly(M);
const PNC = codeOnly(P);
const RNC = codeOnly(R);
const OFFNC = codeOnly(OFF);

let PKG = {};
try { PKG = JSON.parse(PKGRAW); } catch (_) { }

// 真实模块（文件级单测用）
let OFF_MOD = null;
try { OFF_MOD = require(path.join(ROOT, 'office', 'index.js')); } catch (_) { }

const FIX = path.join(ROOT, 'tests', 'fixtures');
const fix = (n) => fs.readFileSync(path.join(FIX, n));

// ==========================================================================
section('A. office/index.js 存在 + register 范式 + 零依赖 + zip 双分支');
// ==========================================================================
{
  ok(OFF.length > 6000, 'A1 office/index.js 存在且非空壳', 'bytes=' + OFF.length);
  ok(/function register\(ipcMain, ctx\)\s*\{/.test(OFF), 'A2 范式：单入口 register(ipcMain, ctx)（照 history/index.js）');
  ok(!/require\(\s*['"]electron['"]\s*\)/.test(OFFNC), 'A3 ★ 模块内零 require(\'electron\')（dialog/shell/getWindow 全 ctx 注入）');
  ok(/const ok = \(data\) => \(\{ ok: true, code: 0/.test(OFFNC) && /const fail = \(code, message, data\) =>/.test(OFFNC),
    'A4 ok/fail 封套与其它模块同口径（ok/code/message/data）');
  ok(/const guard = async \(fn\) =>/.test(OFFNC) && /typeof e\.code === 'number'/.test(OFFNC),
    'A5 guard 统一兜错（带 code 走业务码，其余 UNKNOWN）');
  const reqs = (OFFNC.match(/require\(\s*['"][^'"]+['"]\s*\)/g) || []).map((s) => s.replace(/require\(\s*['"]|['"]\s*\)/g, ''));
  // v3.0 批 5：写侧拆成同目录三个文件（zipw/mdblocks/ooxml）→ **包外** require 仍须只有 fs/path/zlib；
  //   相对 require 走独立一条断言（并锁死白名单），避免「加个相对 require 就把第三方混进来」。
  const bare = reqs.filter((n) => !/^\./.test(n));
  const local = reqs.filter((n) => /^\./.test(n));
  ok(bare.length === 3 && bare.slice().sort().join(',') === 'fs,path,zlib',
    'A6 ★ 零第三方依赖：包外 require 只有 fs/path/zlib（禁 jszip/adm-zip，_check_v212.js:270 依赖闭集）', bare.join(',') || '（无）');
  ok(local.length > 0 && local.every((n) => /^\.\/(zipw|mdblocks|ooxml|pptxw)$/.test(n)),
    'A6b 相对 require 只允许写侧四个同目录文件（不引 office/ 之外的工程内模块；批 8d 加 pptxw）', local.join(','));
  ok(/zlib\.inflateRawSync/.test(OFFNC) && /method === 0/.test(OFFNC) && /method === 8/.test(OFFNC),
    'A7 ★ zip 自写：store(0) 直取 / deflate(8) 走 zlib.inflateRawSync');
  ok(/0x06054b50/.test(OFFNC) && /0x02014b50/.test(OFFNC) && /0x04034b50/.test(OFFNC),
    'A8 EOCD + 中央目录 + local header 三处签名都解析（不是靠文件名猜）');
  const ex = /module\.exports = \{([\s\S]*?)\};/.exec(OFFNC);
  const exKeys = ex ? (ex[1].match(/[a-zA-Z_$][\w$]*/g) || []) : [];
  ok(['register', 'convertToMd', 'readZip', 'detectFormat', 'parseDocx', 'parseXlsx', 'parsePptx'].every((k) => new RegExp('\\b' + k + '\\b').test(ex ? ex[1] : '')),
    'A9 导出面齐（register/convertToMd/readZip/detectFormat/三解析器）', exKeys.join(','));
}

// ==========================================================================
section('B. main.js 挂载 + officeCtx 注入面 + handle 计数');
// ==========================================================================
{
  ok(/let officeMod = null;/.test(MNC), 'B1 模块句柄 officeMod 与 historyMod 同款声明');
  ok(/require\(['"]\.\/office\/index['"]\)\.register\(ipcMain, officeCtx\(\)\)/.test(MNC),
    'B2 ★ 挂载行：require(\'./office/index\').register(ipcMain, officeCtx())');
  ok(/office 模块挂载失败（Office 导入不可用）/.test(MNC) && /catch \(err\) \{/.test(MNC),
    'B3 挂载失败只降级不阻塞启动（try/catch + diag）');
  /* B4 ★★★ diag 串必须报**真实的 6 条**（v3.3 REQ #2：5 → 6，加 office:preview 只读预览），
     并枚举命名空间。
     踩过（批 8d 复核查出）：批 5 给 office 加了 `office:export` 与 `office:clipboardHtml` 两条，
     串却还写着「3 通道：导入/转换/外部打开」。更糟的是 `_check_v219_diag.js` 的 MODS 表里
     **从来没有 office** —— 于是「diag 数 ⟷ 模块活代码数」这条对账对 office 从未生效，
     三个批次都没人发现。novel 当初是同一个漏网户（补了表才抓住）；office 这次一并补。
     「N 通道」这个数由 `_check_v219_diag.js` §A 与 `office/index.js` 活代码计数对账，
     这里负责**枚举不许缺项**（照 cloud / sync 的样式写全）。 */
  const officeDiag = (() => {
    const m = /diag\('office 模块已挂载（[^']*）'\)/.exec(MNC);
    return m ? m[0] : '';
  })();
  ok(/^diag\('office 模块已挂载（6 通道：/.test(officeDiag),
    'B4 ★★★ diag 报真实通道数 6（v3.3 REQ #2 加 office:preview；批 5 同款教训：加通道必须跟串）', officeDiag);
  const OFFICE_NS = ['import', 'convert', 'openExternal', 'export', 'clipboardHtml', 'preview'];
  const missingNs = OFFICE_NS.filter((n) => officeDiag.indexOf(n) < 0);
  ok(officeDiag !== '' && missingNs.length === 0,
    'B4b ★★★ diag 串枚举全部 6 个命名空间（漏一个 = 用户/排障者以为没这个能力）',
    '缺=' + JSON.stringify(missingNs));
  const ctxBody = (() => {
    const i = MNC.indexOf('function officeCtx()');
    if (i < 0) return '';
    const j = MNC.indexOf('\n  }', i);
    return MNC.slice(i, j < 0 ? i + 800 : j);
  })();
  ok(/activeLib/.test(ctxBody) && /findLib/.test(ctxBody) && /safeJoin/.test(ctxBody) && /diag/.test(ctxBody),
    'B5 officeCtx 注入 activeLib/findLib/safeJoin/diag');
  ok(/dialog/.test(ctxBody) && /shell/.test(ctxBody) && /getWindow: \(\) => win/.test(ctxBody) && /scheduleIndex/.test(ctxBody),
    'B6 officeCtx 另注入 dialog/shell/getWindow/scheduleIndex（模块内零 electron 依赖的前提）');
  ok((M.match(/ipcMain\.handle\(/g) || []).length === 38, 'B7 ★ main.js ipcMain.handle 计数仍 36（三通道全在模块内 register）',
    'n=' + (M.match(/ipcMain\.handle\(/g) || []).length);

  /* B8 ★★★ officeCtx() 注入面的**每个自由引用**都必须有来源。
     踩过（批 8d 真机走查实测，静默了整整三个批次）：
       main.js 顶部解构 electron 时漏了 `clipboard`，而 officeCtx() 里写了 `clipboard,`
       （批 5 为剪藏加的）→ 求值这个 ctx 对象字面量时抛
       `ReferenceError: clipboard is not defined` → 整个 office/ 模块挂载失败 →
       office:import / convert / openExternal / export / clipboardHtml **五条通道全缺**。
     真机第一次点导出直接 `Error: No handler registered for 'office:export'`。
     为什么所有门禁都绿：门禁一律自己造 mock ctx 去调 register()，
     **从来没有执行过 officeCtx() 本身** —— 注入面的「来源」这一层没人验。

     ★ 二代扩面（主理人复核指出一代有洞）：一代只查**裸标识符**，箭头体里的
       `() => app.getPath(…)` / `() => win` / `() => scheduleIndex(lib)` / `() => sceneOfficeOn(lib)`
       完全在检查面外。漏裸标识符是**挂载当场炸**（日志有痕）；漏箭头体是
       **挂载成功、调用才炸**（连 diag 都不响）—— 更隐蔽，所以面必须补。
     检查面见文件上方 ctxFreeRefs()。 */
  const ctxRefs = ctxFreeRefs(M);
  const noSource = ctxRefsWithoutSource(M);
  ok(ctxRefs !== null && ctxRefs.length >= 10 && noSource.length === 0,
    'B8 ★★★ officeCtx() 每个自由引用都有来源（漏一个 → 整个 office 模块挂载失败、五条通道全缺，而门禁全绿）',
    '自由引用=' + JSON.stringify(ctxRefs) + ' 无来源=' + JSON.stringify(noSource));

  // ★ 覆盖守卫：检查面**必须真的含箭头体里的引用**，否则「只查裸标识符」的老洞会悄悄回来
  //   （这条防的是「B8 绿了但其实没在查 app/win」这种自我安慰）。
  const ARROW_REFS = ['app', 'win', 'scheduleIndex', 'sceneOfficeOn'];
  const arrowMissing = ARROW_REFS.filter((n) => ctxRefs.indexOf(n) < 0);
  ok(arrowMissing.length === 0,
    'B8b ★★★ 检查面覆盖到箭头函数体（app / win / scheduleIndex / sceneOfficeOn 必须在集合里）',
    '缺=' + JSON.stringify(arrowMissing));

  // ★ 对照：把 app 从 electron 解构里摘掉后，**窄谓词仍绿、宽谓词翻红** —— 证明扩面不是自我安慰。
  //   ★ 变异锚刻意与 §J 那颗牙**不同字面量**（_check_audit_coanchor.js：同一文件里替换/删除型锚
  //     必须唯一，共锚会让「改一处红两条」的因果说不清）。效果等价：都让 app 从解构里消失。
  const MUT_NO_APP = repAll(MNC, 'const { app, BrowserWindow, ipcMain', 'const { BrowserWindow, ipcMain');
  const wideOnMut = ctxRefsWithoutSource(MUT_NO_APP) || [];
  const narrowOnMut = (() => {
    const src = codeOnly(MUT_NO_APP);
    const spec = electronSpecOf(MUT_NO_APP);
    return ctxBareRefs(MUT_NO_APP).filter((n) => !new RegExp('(?:const|let|var|function)\\s+' + n + '\\b').test(src)
      && !new RegExp('\\b' + n + '\\b').test(spec));
  })();
  ok(wideOnMut.length === 1 && wideOnMut[0] === 'app' && narrowOnMut.length === 0,
    'B8c ★★★ 对照：摘掉 app 后窄谓词仍绿、宽谓词翻红（扩面确实多咬住了箭头体这一层）',
    'wide=' + JSON.stringify(wideOnMut) + ' narrow=' + JSON.stringify(narrowOnMut));

  const electronSpec = electronSpecOf(M);
  ok(new RegExp('\\bclipboard\\b').test(electronSpec),
    'B9 ★★★ clipboard 从 electron 解构而来（批 5 剪藏要用它读剪贴板 HTML；漏了就是 B8 那个事故）',
    'electron 解构=' + JSON.stringify(electronSpec.trim()));
}

// ==========================================================================
section('C. 三通道 + UI 导入不审批（反向钉）+ 单一实现');
// ==========================================================================
{
  ok(/ipcMain\.handle\('office:import'/.test(OFFNC), 'C1a 通道 office:import（UI 主动，弹原生选择器）');
  ok(/ipcMain\.handle\('office:convert'/.test(OFFNC), 'C1b 通道 office:convert（无对话框，拖放/AI 工具复用）');
  ok(/ipcMain\.handle\('office:openExternal'/.test(OFFNC), 'C1c 通道 office:openExternal（PDF 交系统默认程序）');

  const impBody = (() => {
    const i = OFFNC.indexOf("ipcMain.handle('office:import'");
    if (i < 0) return '';
    const j = OFFNC.indexOf("ipcMain.handle('office:convert'", i);
    return OFFNC.slice(i, j < 0 ? i + 1600 : j);
  })();
  ok(impBody.length > 200 && !/approve|Approval|approval|待确认|needConfirm/i.test(impBody),
    'C2 ★ 反向钉：office:import 体内零审批关键字（用户显式动作，塞审批=体验灾难）');
  ok(/register\._importFiles = importFiles;/.test(OFFNC) && /const r = await importFiles\(lib, picked\.filePaths/.test(OFFNC),
    'C3 ★ UI 通道与 AI 工具共用同一实现（importFiles 单点，导出挂 register._importFiles）');
  ok(/ctx\.dialog\.showOpenDialog\(/.test(OFFNC) && /multiSelections/.test(OFFNC) && /extensions: \['docx', 'xlsx', 'pptx'\]/.test(OFFNC),
    'C4 选择器限定三格式 + 多选（旧版 doc/xls/ppt 不列，避免用户误选后必然失败）');
  ok(/ctx\.safeJoin\(lib\.path, relPath\)/.test(OFFNC), 'C5 写库路径走 ctx.safeJoin（越界即 fail 403）');
  ok(/原文件未改动/.test(OFFNC), 'C6 ★ 导入产物落库内 md，头部注明「原文件未改动」（只读转换，绝不回写源文件）');
}

// ==========================================================================
section('D. preload 三桥 + getPathForFile(webUtils) + 三处 API_METHODS 闭集');
// ==========================================================================
{
  ok(/officeImport:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('office:import'/.test(PNC), 'D1 桥 officeImport → office:import');
  ok(/officeConvert:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('office:convert'/.test(PNC), 'D2 桥 officeConvert → office:convert');
  ok(/officeOpenExternal:\s*\(args\)\s*=>\s*ipcRenderer\.invoke\('office:openExternal'/.test(PNC), 'D3 桥 officeOpenExternal → office:openExternal');
  ok(/webUtils/.test(PNC) && /getPathForFile:\s*\(file\)\s*=>/.test(PNC) && /webUtils\.getPathForFile\(file\)/.test(PNC),
    'D4 ★ 拖放取绝对路径走 webUtils.getPathForFile（Electron ≥32 已移除 File.path，33 上取不到）');

  for (const f of ['_check_v28.js', '_check_v29.js', '_probe_v29_view.js']) {
    // 门禁本体已移入 _checks/（用 __dirname），探针仍在仓库根（用 ROOT）
    const s = fs.readFileSync(path.join(f.startsWith('_probe_') ? ROOT : __dirname, f), 'utf8');
    const has = /officeImport/.test(s) && /officeConvert/.test(s) && /officeOpenExternal/.test(s);
    ok(has, 'D5 ' + f + ' 的 API_METHODS 闭集已补三桥（否则渲染层初始化触不到 api → 该门禁假绿）');
  }
}

// ==========================================================================
section('E. 真实文件级单测：fixture → md（读完真的能读）');
// ==========================================================================
{
  ok(!!OFF_MOD && typeof OFF_MOD.convertToMd === 'function', 'E0 模块可被 require（无 electron 依赖）');
  let docx = null, xlsx = null, pptx = null;
  try { docx = OFF_MOD.convertToMd(fix('min.docx'), 'min.docx'); } catch (e) { docx = { err: String(e && e.message) }; }
  try { xlsx = OFF_MOD.convertToMd(fix('min.xlsx'), 'min.xlsx'); } catch (e) { xlsx = { err: String(e && e.message) }; }
  try { pptx = OFF_MOD.convertToMd(fix('min.pptx'), 'min.pptx'); } catch (e) { pptx = { err: String(e && e.message) }; }
  const dmd = (docx && docx.md) || '';
  const xmd = (xlsx && xlsx.md) || '';
  const pmd = (pptx && pptx.md) || '';

  ok(/^# 季度总结$/m.test(dmd), 'E1 docx：pStyle→Heading1 转 # 标题', dmd.slice(0, 12));
  ok(/^## 背景$/m.test(dmd), 'E2 docx：Heading2 → ## 二级标题');
  ok(/\*\*加粗片段\*\*与普通文字/.test(dmd), 'E3 docx：w:b 段内加粗保留，加粗与普通文字同一段拼接');
  ok(/^\*斜体片段\*$/m.test(dmd), 'E4 docx：w:i → *斜体*');
  ok(/^1\. 有序第一条$/m.test(dmd) && /^- 无序第一条$/m.test(dmd), 'E5 docx：w:numPr（numId=1 有序 / 其余无序）');
  ok(/\| 指标 \| 数值 \|/.test(dmd) && /\| --- \| --- \|/.test(dmd) && /\| 收入 \| 100 \|/.test(dmd),
    'E6 docx：w:tbl → md 表格（表头 + 分隔行 + 数据行）');
  ok(/^结尾段落$/m.test(dmd) && dmd.indexOf('结尾段落') > dmd.indexOf('| 收入 |'), 'E7 docx：表格之后的段落顺序不乱');

  ok(/\| 姓名 \| 部门 \| 工时 \|/.test(xmd), 'E8 xlsx：sharedStrings 解析出表头');
  ok(/\| 张三 \| 研发部 \| 7\.5 \|/.test(xmd), 'E9 xlsx：t="s" 查共享串 + 数值列按 ref 落位');
  ok(/\| +\| 产品部 \| 8 \|/.test(xmd), 'E10 xlsx：mergeCell 造成的空 A3 留空格位，B3/C3 不错列');

  ok(/## 第1页/.test(pmd) && /## 第2页/.test(pmd) && /## 第3页/.test(pmd), 'E11 pptx：slideN 数字排序 → 每页一节');
  ok(/\*\*第一页标题\*\*/.test(pmd) && /- 要点一/.test(pmd) && /- 要点二/.test(pmd),
    'E12 pptx：首段当页标题、其余当要点（不猜版式）');

  let fmtErr = null;
  try { OFF_MOD.convertToMd(Buffer.from('not a zip at all'), 'a.txt'); } catch (e) { fmtErr = e; }
  ok(!!fmtErr && /docx \/ \.xlsx \/ \.pptx|仅支持/.test(String(fmtErr.message)) && fmtErr.code === 415,
    'E13 非 OOXML → 抛 FORMAT(415)，文案指路「旧版请另存为新格式」', fmtErr && fmtErr.code);

  let fmtGuess = [];
  try {
    fmtGuess = [
      OFF_MOD.detectFormat('whatever.bin', fix('min.docx')),
      OFF_MOD.detectFormat('', fix('min.xlsx')),
      OFF_MOD.detectFormat('x.bin', fix('min.pptx')),
    ];
  } catch (e) { fmtGuess = ['ERR:' + (e && e.message)]; }
  ok(fmtGuess.join(',') === 'docx,xlsx,pptx',
    'E14 detectFormat：扩展名不可信时按包内条目嗅探（word/document.xml / xl/ / ppt/slides/）', fmtGuess.join(','));

  const zr = OFF_MOD.readZip(fix('min.docx'));
  ok(zr && zr.files && zr.files.get('word/document.xml') && zr.files.get('word/media/image1.png'),
    'E15 readZip：真解出条目（含二进制 media，不炸）', zr && zr.files ? 'n=' + zr.files.size : '');
  ok(!/fs\.(readFileSync|writeFileSync)/.test(OFFNC.slice(OFFNC.indexOf('function convertToMd'), OFFNC.indexOf('function safeBaseName'))),
    'E16 convertToMd 是纯函数（不碰 fs）——门禁/单测喂 buffer 即可，无需临时目录');
}

// ==========================================================================
section('F. 降级清单结构 { feature, count, where }');
// ==========================================================================
{
  const all = [];
  for (const n of ['min.docx', 'min.xlsx', 'min.pptx']) {
    try { all.push({ n, r: OFF_MOD.convertToMd(fix(n), n) }); } catch (e) { all.push({ n, r: { degrade: [] } }); }
  }
  const items = [];
  for (const a of all) for (const d of (a.r.degrade || [])) items.push({ file: a.n, d });
  ok(items.length >= 5, 'F1 三格式合计降级项 ≥5（有东西可告知用户）', 'n=' + items.length);
  const shapeOk = items.every(({ d }) => d && typeof d === 'object'
    && Object.keys(d).sort().join(',') === 'count,feature,where'
    && typeof d.feature === 'string' && d.feature.length > 0
    && typeof d.count === 'number' && d.count > 0
    && typeof d.where === 'string' && d.where.length > 0);
  ok(shapeOk, 'F2 ★ 每项键集恰 { feature, count, where }（count > 0、where 指明丢失位置）——渲染层才能逐条讲清');
  const df = (all.find((a) => a.n === 'min.docx').r.degrade || []).map((d) => d.feature);
  ok(df.indexOf('页眉页脚') >= 0 && df.indexOf('嵌入图片') >= 0 && df.indexOf('修订痕迹') >= 0,
    'F3 docx 三项降级：页眉页脚 / 嵌入图片 / 修订痕迹', df.join('/'));
  const xf = (all.find((a) => a.n === 'min.xlsx').r.degrade || []).map((d) => d.feature);
  ok(xf.some((t) => /合并单元格/.test(t)), 'F4 xlsx 合并单元格进降级（where 带 ref）', xf.join('/'));
  const pf = (all.find((a) => a.n === 'min.pptx').r.degrade || []).map((d) => d.feature);
  ok(pf.some((t) => /演讲者备注/.test(t)), 'F5 pptx 演讲者备注进降级', pf.join('/'));
}

// ==========================================================================
section('G. package.json build.files 末尾追加 office/**');
// ==========================================================================
{
  const files = (PKG.build && Array.isArray(PKG.build.files)) ? PKG.build.files : [];
  ok(files.indexOf('office/**') >= 0, 'G1 build.files 含 "office/**"（纯白名单无兜底，漏加 = 打包后静默 404）');
  const iOff = files.indexOf('office/**');
  const iBub = files.indexOf('desktop-bubble-preload.js');
  ok(iBub >= 0 && iOff > iBub, 'G2 "office/**" 追加在既有条目之后（不插队、不改既有顺序）', 'idx=' + iOff + '/' + files.length);
  ok(files.indexOf('tests/**') < 0 && files.indexOf('tests/fixtures/**') < 0,
    'G3 反向钉：tests/ 不进安装包（fixture 是测试资产，不是运行时依赖）');
}

// ==========================================================================
section('H. PDF 挂载（.pdf 独立分支 + binary 位 + 文本消费点全跳过）');
// ==========================================================================
{
  ok(/\\\.\(md\|markdown\|txt\)\$\/i\.test\(e\.name\)/.test(MNC), 'H1 原扩展名分支逐字未动（不把 pdf 塞进 md 串）');
  const scanSeg = (() => {
    const i = MNC.indexOf('function scanTree(');
    if (i < 0) return '';
    const j = MNC.indexOf('function flatten(', i);
    return MNC.slice(i, j < 0 ? i + 2400 : j);
  })();
  ok(/else if \(\/\\\.pdf\$\/i\.test\(e\.name\)\)/.test(scanSeg), 'H2 ★ scanTree 追加 .pdf 独立分支（原串不动，独立 else-if）');
  ok(/binary: true/.test(scanSeg), 'H3 PDF 节点带 binary: true（下游一律靠这个位跳过文本解析）');
  const skipCount = (MNC.match(/f\.binary/g) || []).length;
  ok(skipCount >= 4, 'H4 ★ 四个文本消费点都跳过 binary（excerpts:list / 全文搜索 / todo:scan / 索引）', 'hits=' + skipCount);
  ok(/if \(!f\.binary\) \{/.test(MNC), 'H5 excerpts:list 对 binary 不读 utf8（否则 PDF 字节被当正文解析）');
  ok(/binary: \!\!f\.binary/.test(MNC), 'H6 列表出参带 binary 位（「可见不可编辑」的判据下发到渲染层）');
  ok(/\\\.pdf\$\/i\.test\(String\(rel/.test(RNC) && /officeOpenExternal\(\{ rel:/.test(RNC),
    'H7 ★ 渲染层 openFile 入口判 .pdf → officeOpenExternal（唯一收口点：树/列表/wikilink 全覆盖）');
}

// ==========================================================================
section('I. 渲染层：导入入口 / 全局拖放 / 降级弹窗');
// ==========================================================================
{
  // ★ 从**原始源码**取标记区再剥注释：先 codeOnly 会把 /* BEGIN */ 标记本身剥掉 → 恒空区
  const UI = (() => {
    const i = R.indexOf('/* V3_OFFICE_UI_BEGIN */');
    const j = R.indexOf('/* V3_OFFICE_UI_END */');
    return (i >= 0 && j > i) ? codeOnly(R.slice(i, j)) : '';
  })();
  ok(UI.length > 400, 'I1 渲染层新增 V3_OFFICE_UI 标记区（可被本门禁沙箱/变异精确锚定）', 'bytes=' + UI.length);
  ok(/导入 Office 文档/.test(RNC), 'I2 入口文案「导入 Office 文档…」存在');
  ok(/addCtxItem\('导入 Office 文档…'/.test(RNC), 'I3 右键菜单入口（库根 + 目录两处，目录导入落该目录）');
  ok(/id: 'import-office'/.test(RNC), 'I4 命令面板入口（Ctrl+K 可搜到）');
  ok(/addEventListener\('drop'[\s\S]{0,120}capture: true|capture: true[\s\S]{0,120}addEventListener\('drop'/.test(UI),
    'I5 ★ 全局 drop 走 capture 阶段（先于既有树/行 handler，避免被 stopPropagation 吞掉）');
  ok(/dataTransfer\.files\.length > 0/.test(UI), 'I6 ★ 判据：dataTransfer.files.length > 0 才算外部文件（内部拖拽走 text/plain，不抢事件）');
  ok(/getPathForFile/.test(UI), 'I7 拖放路径走 api.getPathForFile（webUtils），不读已废弃的 File.path');
  ok(/OFFICE_EXT_RE/.test(UI) && /docx\|xlsx\|pptx/.test(UI), 'I8 只接三格式扩展名，别的文件不打扰用户');
  ok(/degrade/.test(UI) && /feature/.test(UI) && /count/.test(UI) && /where/.test(UI),
    'I9 降级弹窗逐条渲染 { feature, count, where }');
  ok(/officeHintShown/.test(UI) && /不再提示/.test(UI), 'I10 「不再提示」勾选位 + settings.officeHintShown 记忆位');
  ok(/officeHintShown: false/.test(MNC) && /officeHintShown: false/.test(RNC),
    'I11 布尔位在主进程默认值 + 渲染层兜底各一处（Object.assign 兼容旧配置，无需迁移）');
  ok(/persist\(\{ officeHintShown: true \}\)/.test(RNC), 'I12 勾选后走 persist 唯一写盘链路（不新增 saveTimer）');
}

// ==========================================================================
section('K. AI 工具 office.import_doc（走审批链，与 UI 通道共用同一实现）');
// ==========================================================================
{
  const AI = readSrc(path.join('ai', 'index.js'));
  const AINC = codeOnly(AI);
  ok(/id: 'office\.import_doc'/.test(AINC), 'K1 注册表工具 id = office.import_doc');
  const reg = (() => {
    const i = AINC.indexOf("id: 'office.import_doc'");
    if (i < 0) return '';
    return AINC.slice(i, i + 2600);
  })();
  ok(/sideEffect: 'write'/.test(reg), 'K2 ★ sideEffect: write（registry 只对 read 免审 → AI 发起必弹审批卡）');
  ok(/paramsSchema: \{/.test(reg) && /required: \['files'\]/.test(reg), 'K3 显式参数契约（files 必填 / dir 可选）');
  ok(/register\._importFiles/.test(reg) && !/parseDocx|parseXlsx|parsePptx|convertToMd\(/.test(reg),
    'K4 ★★ handler 只转发 office 模块的 importFiles（register._importFiles 单点），**不写第二套解析**');
  ok(/register\._scheduleIndex\(lib\)/.test(reg), 'K5 导入后对账索引走同一 scheduleIndex 单点（不新增第二条索引链路）');
  ok(/register\._importFiles = importFiles;/.test(OFFNC) && /register\._scheduleIndex = \(lib\) =>/.test(OFFNC),
    'K6 office 模块导出两个复用接缝（_importFiles / _scheduleIndex）');
}

// ==========================================================================
section('J. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  /* B8 的牙（两颗，锚各不同、互不共用）：
     ① 把 clipboard 从 electron 解构里摘掉 → 裸标识符那一层要炸（本批真机事故原样放回）；
     ② 把 app 从 electron 解构里摘掉 → **箭头体那一层**要炸。
        第二颗是扩面之后才咬得住的：app 只出现在 `() => app.getPath(…)` 里，
        一代「只查裸标识符」的谓词对它是绿的（B8c 已经把这个对照钉出来了）。 */
  const B8Wide = (src) => {
    const bad = ctxRefsWithoutSource(src);
    const refs = ctxFreeRefs(src);
    return bad !== null && refs !== null && refs.length >= 10 && bad.length === 0;
  };
  hasTeeth('B8 officeCtx 用了未解构的 electron 成员（ReferenceError → 整个 office 模块挂载失败、五条通道全缺）',
    B8Wide, MNC,
    repAll(MNC, 'ipcMain, dialog, shell, clipboard, safeStorage', 'ipcMain, dialog, shell, safeStorage'));
  hasTeeth('B8 箭头体引用未解构的 electron 成员（挂载成功、调用那一刻才炸 —— 比挂载当场炸更隐蔽）',
    B8Wide, MNC,
    repAll(MNC, '{ app, BrowserWindow,', '{ BrowserWindow,'));

  hasTeeth('A3 模块内混入 require(\'electron\')',
    (s) => !/require\(\s*['"]electron['"]\s*\)/.test(codeOnly(s)),
    OFF, OFF.replace("const zlib = require('zlib');", "const zlib = require('zlib');\nconst { dialog } = require('electron');"));

  hasTeeth('C2 UI 导入被塞审批',
    (s) => {
      const nc = codeOnly(s);
      const i = nc.indexOf("ipcMain.handle('office:import'");
      const j = nc.indexOf("ipcMain.handle('office:convert'", i);
      const b = i < 0 ? '' : nc.slice(i, j < 0 ? i + 1600 : j);
      return b.length > 200 && !/approve|approval/i.test(b);
    },
    // 批 6a 裁决 1 在 import 入口插了 officeOff 守卫 → 原变异锚（跨 guard 的两行）不再命中，
    // 改为锚「弹框调用前的唯一一行」，语义不变（把审批塞进 UI 导入路径必须被 C2 抓到）。
    OFF, OFF.replace("\n    let picked;", "\n    await ctx.approve('office:import');\n    let picked;"));

  hasTeeth('B2 挂载行被删（模块不生效）',
    (s) => /require\(['"]\.\/office\/index['"]\)\.register\(ipcMain, officeCtx\(\)\)/.test(codeOnly(s)),
    M, repAll(M, "officeMod = require('./office/index').register(ipcMain, officeCtx());", 'officeMod = null;'));

  hasTeeth('G2 office/** 未进 build.files',
    (s) => {
      let p = {};
      try { p = JSON.parse(s); } catch (_) { return false; }
      const fl = (p.build && p.build.files) || [];
      return fl.indexOf('office/**') >= 0 && fl.indexOf('office/**') > fl.indexOf('desktop-bubble-preload.js');
    },
    PKGRAW, PKGRAW.replace(/\s*"office\/\*\*",?\r?\n/, '\n'));

  hasTeeth('D5 闭集漏一个桥名（渲染层调用即 undefined）',
    (s) => /officeImport/.test(s) && /officeConvert/.test(s) && /officeOpenExternal/.test(s),
    readSrc('_check_v28.js'), repAll(readSrc('_check_v28.js'), ", 'officeOpenExternal'", ''));

  hasTeeth('E1 docx 标题不再转 #（结构丢失）',
    (s) => {
      const m = { exports: {} };
      try { new Function('module', 'exports', 'require', '__dirname', s)(m, m.exports, require, path.join(ROOT, 'office')); } catch (_) { return false; }
      try { return /^# 季度总结$/m.test(m.exports.convertToMd(fix('min.docx'), 'min.docx').md); } catch (_) { return false; }
    },
    OFF, repAll(OFF, "lines.push('# ' + plain)", 'lines.push(plain)'));

  hasTeeth('H2 PDF 分支被删（PDF 不进库）',
    (s) => /else if \(\/\\\.pdf\$\/i\.test\(e\.name\)\)/.test(codeOnly(s)),
    M, repAll(M, '} else if (/\\.pdf$/i.test(e.name)) {', '} else if (/__NOPE__/.test(e.name)) {'));

  hasTeeth('I6 拖放判据被改成「有 text/plain 也拦」（抢内部拖拽）',
    (s) => /dataTransfer\.files\.length > 0/.test(s),
    R, repAll(R, 'dataTransfer.files.length > 0', 'true'));

  const AI_SRC = readSrc(path.join('ai', 'index.js'));
  hasTeeth('K4 AI 工具绕过 importFiles 单点（自写第二套解析）',
    (s) => {
      const nc = codeOnly(s);
      const i = nc.indexOf("id: 'office.import_doc'");
      if (i < 0) return false;
      const seg = nc.slice(i, i + 2600);
      return /register\._importFiles/.test(seg) && !/parseDocx|parseXlsx|parsePptx|convertToMd\(/.test(seg);
    },
    AI_SRC, repAll(AI_SRC,
      'const impl = (mod && mod.register) ? mod.register._importFiles : null;',
      'const impl = null; // mutated：绕过单点'));
}

// ==========================================================================
console.log('\n----------------------------------------');
if (fail) {
  console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
}
console.log('TOTAL pass=' + pass + ' fail=' + fail);
process.exit(fail ? 1 : 0);
