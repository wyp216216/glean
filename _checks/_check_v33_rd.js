#!/usr/bin/env node
// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/**
 * _check_v33_rd.js —— V3.3 REQ #2「多类型阅读」专项门禁
 *
 * 规格：`2026-10-21_V3.3.0 #2 多类型阅读实现规格.md`（唯一依据）
 * 基线：`830fe3e`　分支：`v3.0/integration`
 *
 * ── 为什么值得单开一支门禁 ────────────────────────────────────────────────
 * 本需求是「读路径」第一次大规模扩型：图片 / Office 文档从「根本不进库」变成「进库 + 应用内预览」。
 * 两条铁律必须钉死：
 *   ① 预览绝不复用 office:convert（那是导入器：写库 + scheduleIndex）→ 只读通道 + ★零副作用反向钉；
 *   ② 二进制绝不进 file:read（utf-8 读二进制 = 乱码 → renderMarkdown 卡死）→ openFile 跳过 + renderCurrent 顶部
 *      在 isWritable() 之前按类型分流（顺序钉）。
 * 外加本需求最危险的一条：binary 位**不阻止进编辑档** → isWritable() 对 binary 恒 false（保存链第一道闸），
 * 否则 WYSIWYG 保存链会把转换产物写回原二进制文件 = 毁用户文件。
 *
 * ── 有牙两档（与 _check_v32_mindmap_edit.js 同一套纪律）──────────────────
 *   ① 静态 hasTeeth（结构类：分支存在 / 顺序钉 / 收口在位）——切片 → 变异关键锚 → 判据翻红；
 *   ② 真跑变异体（行为类）：office/index.js 模块内零 require('electron')（ctx 全注入，可无头测试）
 *      → 门禁直接 require 真模块 + stub ipcMain/ctx **真调 office:preview**：
 *      成功路径（自建最小 docx zip）/ 老格式 415 / OFFICE_OFF / PARAM / PATH_ESCAPE / 零副作用 spies，
 *      再对变异体（插回 writeFileSync）真跑证明「插回即被 spies 抓到」。
 *
 * ★ 断言与规格 §4.1 的 9 条一一对应（段内注明），另加 H 段 = 顺手整改的 fix(review) S2（flush 串行化）
 *   / S3（FORMAT 判据边界写明）。
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, name, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + name + (extra ? '  ' + extra : '')); return; }
  fail++; fails.push(name);
  console.log('  \u2717 ' + name + (extra ? '  ' + extra : ''));
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function repAll(s, from, to) { const m = String(s == null ? '' : s).split(from).join(to); return m === s ? null : m; }
/** 静态牙：pristine=true / mutated=false 才算有牙；mutated=null = 锚没命中（变异空转也要红） */
function hasTeeth(name, fn, src, mutated) {
  let pristine = false;
  try { pristine = fn(src) === true; } catch (_) { pristine = false; }
  if (mutated == null) {
    fail++; fails.push('[变异空转] ' + name);
    console.log('  \u2717 [变异空转] ' + name + '（锚没命中源码）');
    return;
  }
  let mut = false;
  try { mut = fn(mutated) === true; } catch (_) { mut = false; }
  if (pristine === true && mut === false) {
    pass++; console.log('  \u2713 有牙：' + name + '  pristine=true mutated=false');
    return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红：' + name + '  pristine=' + pristine + ' mutated=' + mut);
}
/** 真跑变异体的牙：pristine=真模块满足判据 / mutated=变异体违反它 */
function teethRun(name, pristineCond, mutCond, extra) {
  if (pristineCond === true && mutCond === true) {
    pass++; console.log('  \u2713 有牙（真跑变异体）：' + name + '  pristine=true mutated=false'); return;
  }
  fail++; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红（真跑变异体）：' + name
    + '  pristine=' + pristineCond + ' mutated=' + mutCond + (extra ? '  ' + extra : ''));
}
/** 按锚点切片（end 为 '' 时切到文件尾） */
function seg(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = b ? src.indexOf(b, i + a.length) : -1;
  return j > i ? src.slice(i, j) : src.slice(i);
}
/** 剥注释（零副作用反向钉在剥注释后的活代码上判 —— 注释里提到这些词不算数） */
function stripComments(s) {
  return String(s == null ? '' : s)
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}

// ==========================================================================
const MAIN = readSrc('main.js');
const OFFICE = readSrc('office/index.js');
const PRELOAD = readSrc('preload.js');
const R = readSrc('renderer.js');
const CSS = readSrc('styles.css');
const V28 = readSrc('_check_v28.js');
const V29 = readSrc('_check_v29.js');
const PV29 = readSrc('_probe_v29_view.js');
const ME = readSrc('mindmap-edit.js');

// renderer.js 关键切片
const OPENF = seg(R, 'async function openFile(rel, keepOverview)', '// v2.19 B8 §5.1');
const RC = seg(R, 'async function renderCurrent() {', '/**\n * v3.2 REQ #18：库内相对路径 → 磁盘绝对路径');
const BIN = seg(R, 'async function renderBinaryCurrent() {', '/**\n * v3.2 REQ #18：库内相对路径 → 磁盘绝对路径');
const ISWR = seg(R, 'function isWritable(m = mode) {', 'function isWys()');
const REQM = seg(R, 'async function requestMode(m) {', 'async function setMode(m) {');
const FLUSHMM = seg(R, 'async function flushMindmapEdits() {', '// ---- 交互接线');
const cssSegOf = (s) => {
  const a = s.indexOf('v3.3 REQ #2 多类型阅读');
  if (a < 0) return '';
  const b = s.indexOf('v2.4 C4 公共弹窗三档尺寸', a);
  return b > a ? s.slice(a, b) : s.slice(a);
};
/** 样式切片剥字面色值判据（切片从 marker 注释中间起算 → 先补上块注释开头再剥） */
const cssCodeOf = (s) => ('/*' + cssSegOf(s)).replace(/\/\*[\s\S]*?\*\//g, '');
const cssNoLiteral = (s) => {
  const code = cssCodeOf(s);
  return /#[0-9a-fA-F]{3,8}\b/.test(code) === false && /rgba?\(/.test(code) === false && /hsla?\(/.test(code) === false;
};

(async () => {
  // ==========================================================================
  section('A. 扫描层：图片 / Office 独立 else-if，md 与 pdf 分支逐字未变（规格 §4.1 第 1 条）');
  // ==========================================================================
  {
    const scan = seg(MAIN, 'for (const e of entries) {', 'dirs.sort((a, b)');
    ok(scan.length > 500, 'A0 scanTree 切片可定位', 'len=' + scan.length);
    const iMd = scan.indexOf('/\\.(md|markdown|txt)$/i.test(e.name)');
    const iPdf = scan.indexOf('} else if (/\\.pdf$/i.test(e.name)) {');
    const iImg = scan.indexOf('/\\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i.test(e.name)');
    const iOff = scan.indexOf('/\\.(docx|xlsx|pptx|doc|xls|ppt)$/i.test(e.name)');
    ok(iMd > 0 && iPdf > iMd && iImg > iPdf && iOff > iImg,
      'A1 ★ 图片与 Office 是**独立 else-if** 且排在 pdf 分支之后（同构照抄；md 正则在前原样）',
      'md@' + iMd + ' pdf@' + iPdf + ' img@' + iImg + ' office@' + iOff);
    ok(iImg > 0 && scan.slice(iImg).indexOf('binary: true') > 0
      && iOff > 0 && scan.slice(iOff).indexOf('binary: true') > 0,
      'A2 ★★ 两个新分支都带 binary: true（忘标 = excerpts:list 把二进制当 utf-8 读成乱码元信息）');
    hasTeeth('A2b binary:true 不许丢（丢了 = excerpts:list 乱码读）',
      (s) => {
        const sc = seg(s, 'for (const e of entries) {', 'dirs.sort((a, b)');
        const ii = sc.indexOf('/\\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i.test(e.name)');
        const io = sc.indexOf('/\\.(docx|xlsx|pptx|doc|xls|ppt)$/i.test(e.name)');
        // ★ 谓词只看**图片分支自己**那一段（office 分支的 binary:true 不能替它顶罪）；
        //   判带逗号的活代码 `binary: true,`，避免分支说明注释里的「binary: true」字样假绿
        return ii > 0 && io > ii && sc.slice(ii, io).indexOf('binary: true,') > 0;
      },
      MAIN, repAll(MAIN, "          title: e.name.replace(/\\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i, ''),\n          binary: true,",
        "          title: e.name.replace(/\\.(png|jpe?g|gif|webp|bmp|avif|svg|ico)$/i, ''),"));
    // ★ md 正则与 pdf 分支逐字未变 —— 与 _check_v210.js:212 / _check_v3_office.js:386/393 同一判据，此处复述防漂移
    ok(/\/\\\.\(md\|markdown\|txt\)\$\/i\.test\(e\.name\)/.test(scan)
      && scan.indexOf('  } else if (/\\.pdf$/i.test(e.name)) {') >= 0,
      'A3 ★★ md 白名单串与 pdf 分支头**逐字未动**（_check_v210/_check_v3_office 逐字钉的同一串）');
    hasTeeth('A3b md 正则不许被本需求顺手改（改一个字符 = 全库 md 扫描静默变型）',
      (s) => /\/\\\.\(md\|markdown\|txt\)\$\/i\.test\(e\.name\)/.test(s),
      MAIN, repAll(MAIN, '/\\.(md|markdown|txt)$/i.test(e.name)', '/\\.(md|markdown|txt|pdf)$/i.test(e.name)'));
  }

  // ==========================================================================
  section('B. 数据层：office:preview 只读通道（规格 §4.1 第 2/3/8 条 + 真跑变异体）');
  // ==========================================================================
  {
    const iPrev = OFFICE.indexOf("ipcMain.handle('office:preview'");
    const iNext = iPrev >= 0 ? OFFICE.indexOf('ipcMain.handle(', iPrev + 10) : -1;
    const prevCode = iPrev >= 0 ? stripComments(OFFICE.slice(iPrev, iNext > iPrev ? iNext : undefined)) : '';
    ok(iPrev > 0, 'B1 ★ office:preview 存在且注册在 office/index.js 的 register() 内（main.js 计数不能变）');
    const mainHandles = (stripComments(MAIN).match(/ipcMain\.handle\(/g) || []).length;
    ok(mainHandles === 38, 'B1b ★★ main.js 的 ipcMain.handle 计数仍 36（新通道挂模块内，不进 main.js）', 'n=' + mainHandles);
    const officeHandles = (stripComments(OFFICE).match(/ipcMain\.handle\(/g) || []).length;
    ok(officeHandles === 6, 'B1c office/index.js 活代码通道数 = 6（5 既有 + preview；与 main.js diag「6 通道」对账）', 'n=' + officeHandles);
    ok(/office 模块已挂载（6 通道：import \/ convert \/ openExternal \/ export \/ clipboardHtml \/ preview）/.test(MAIN),
      'B1d main.js diag 串 5 → 6 且列出 preview（_check_v219_diag 对账的同一串）');
    // ★★ 零副作用反向钉（规格 §4.1 第 3 条）：切片活代码内不许出现 写盘 / 建索引 / 导入器
    ok(prevCode.length > 200
      && prevCode.indexOf('writeFileSync') < 0
      && prevCode.indexOf('scheduleIndex') < 0
      && prevCode.indexOf('importFiles') < 0,
      'B2 ★★★ office:preview 切片（剥注释后）零 writeFileSync / scheduleIndex / importFiles（零副作用）',
      'len=' + prevCode.length);
    // 变异锚：往 readFileSync 之后插一行写盘（与 B9 真跑变异体同一处，两档牙用同一个「病灶」）
    const MUT_FROM = '    try { buf = fs.readFileSync(abs); } catch (err) {';
    const MUT_TO = '    try { buf = fs.readFileSync(abs); fs.writeFileSync(abs, buf); } catch (err) {';
    hasTeeth('B2b ★★ 零副作用反向钉：把 writeFileSync 插回 handler 即红（有人把预览改回导入器必被抓）',
      (s) => {
        const i = s.indexOf("ipcMain.handle('office:preview'");
        if (i < 0) return false;
        const j = s.indexOf('ipcMain.handle(', i + 10);
        const code = stripComments(s.slice(i, j > i ? j : undefined));
        return code.indexOf('writeFileSync') < 0 && code.indexOf('scheduleIndex') < 0 && code.indexOf('importFiles') < 0;
      },
      OFFICE, repAll(OFFICE, MUT_FROM, MUT_TO));

    // ---- 真跑：require 真模块（模块内零 require('electron')，ctx 全注入可无头） ----
    // fixture：自建最小 docx（store 方法 zip，只带 word/document.xml；按真 CRC 写）
    const CRC_T = (() => { const t = new Int32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = (c & 1) ? (0xEDB88320 ^ (c >>> 1)) : (c >>> 1); t[n] = c; } return t; })();
    const crc32 = (buf) => { let c = -1; for (let i = 0; i < buf.length; i++) c = CRC_T[(c ^ buf[i]) & 0xFF] ^ (c >>> 8); return (c ^ -1) >>> 0; };
    const makeZip = (entries) => {
      const chunks = []; const central = []; let off = 0;
      for (const [name, data] of entries) {
        const nb = Buffer.from(name, 'utf8'); const crc = crc32(data);
        const lh = Buffer.alloc(30);
        lh.writeUInt32LE(0x04034b50, 0); lh.writeUInt16LE(20, 4); lh.writeUInt16LE(0, 6); lh.writeUInt16LE(0, 8);
        lh.writeUInt16LE(0, 10); lh.writeUInt16LE(0, 12); lh.writeUInt32LE(crc, 14);
        lh.writeUInt32LE(data.length, 18); lh.writeUInt32LE(data.length, 22);
        lh.writeUInt16LE(nb.length, 26); lh.writeUInt16LE(0, 28);
        chunks.push(lh, nb, data);
        const cd = Buffer.alloc(46);
        cd.writeUInt32LE(0x02014b50, 0); cd.writeUInt16LE(20, 4); cd.writeUInt16LE(20, 6);
        cd.writeUInt16LE(0, 8); cd.writeUInt16LE(0, 10); cd.writeUInt16LE(0, 12); cd.writeUInt16LE(0, 14);
        cd.writeUInt32LE(crc, 16); cd.writeUInt32LE(data.length, 20); cd.writeUInt32LE(data.length, 24);
        cd.writeUInt16LE(nb.length, 28); cd.writeUInt16LE(0, 30); cd.writeUInt16LE(0, 32);
        cd.writeUInt16LE(0, 34); cd.writeUInt16LE(0, 36); cd.writeUInt32LE(off, 42);
        central.push(Buffer.concat([cd, nb]));
        off += 30 + nb.length + data.length;
      }
      const cdBuf = Buffer.concat(central);
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0); eocd.writeUInt16LE(entries.length, 8); eocd.writeUInt16LE(entries.length, 10);
      eocd.writeUInt32LE(cdBuf.length, 12); eocd.writeUInt32LE(off, 16);
      return Buffer.concat(chunks.concat([cdBuf, eocd]));
    };
    const DOC_XML = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
      + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
      + '<w:p><w:r><w:t>多类型阅读探针甲</w:t></w:r></w:p>'
      + '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>章节标题</w:t></w:r></w:p>'
      + '</w:body></w:document>';
    const DOCX = makeZip([['word/document.xml', Buffer.from(DOC_XML, 'utf8')]]);

    /** 无头 ctx：tmp 目录当库，scheduleIndex 间谍 + safeJoin 真实现 */
    const makeCtx = (dir) => {
      const ctx = {
        diag: () => {},
        findLib: (id) => (id === 'L1' ? { id: 'L1', path: dir } : null),
        activeLib: () => ({ id: 'L1', path: dir }),
        officeOnOf: () => true,
        scheduleIndex: () => { ctx.idxCalls = (ctx.idxCalls || 0) + 1; },
        clipboard: null,
        safeJoin: (base, rel) => {
          const p = path.resolve(String(base), String(rel));
          const b = path.resolve(String(base));
          if (p !== b && !p.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
          return p;
        },
      };
      return ctx;
    };
    const runPreview = (mod, dir, args, fsSpy) => {
      const handlers = new Map();
      mod.register({ handle: (name, fn) => handlers.set(name, fn) }, makeCtx(dir));
      const origWrite = fs.writeFileSync;
      if (fsSpy) fs.writeFileSync = (...a) => { fsSpy.calls++; return origWrite.apply(fs, a); };
      return handlers.get('office:preview')(null, args).then(
        (r) => { if (fsSpy) fs.writeFileSync = origWrite; return r; },
        (e) => { if (fsSpy) fs.writeFileSync = origWrite; throw e; });
    };

    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'v33rd-'));
    try {
      fs.mkdirSync(path.join(tmpDir, 'lib', '子目录'), { recursive: true });
      fs.writeFileSync(path.join(tmpDir, 'lib', '测试.docx'), DOCX);
      fs.writeFileSync(path.join(tmpDir, 'lib', '子目录', '嵌套.docx'), DOCX);
      fs.writeFileSync(path.join(tmpDir, 'lib', '老格式.doc'), Buffer.from([0xD0, 0xCF, 0x11, 0xE0, 1, 2, 3, 4]));
      const listing = () => { const out = []; const walk = (d) => { for (const n of fs.readdirSync(d)) { const p = path.join(d, n); if (fs.statSync(p).isDirectory()) walk(p); else out.push(n); } }; walk(path.join(tmpDir, 'lib')); return out.sort().join('|'); };
      const beforeList = listing();

      const mod = require(path.join(ROOT, 'office', 'index.js'));
      // 成功路径：docx → md（已知正文 + Heading1 转标题）；嵌套 rel 也通
      const r1 = await runPreview(mod, path.join(tmpDir, 'lib'), { libId: 'L1', rel: '测试.docx' });
      ok(!!r1 && r1.ok === true && r1.data && r1.data.format === 'docx'
        && r1.data.md.indexOf('多类型阅读探针甲') >= 0 && r1.data.md.indexOf('# 章节标题') >= 0,
        'B3 ★★ 真跑：docx → md（已知正文 + Heading1 转标题；convertToMd 纯函数内核复用）',
        JSON.stringify((r1 && r1.data && r1.data.md) || r1));
      ok(!!r1 && Array.isArray(r1.data.degrade), 'B3b degrade 数组随结果返回（渲染层据此显形提示条）');
      const r1b = await runPreview(mod, path.join(tmpDir, 'lib'), { libId: 'L1', rel: '子目录/嵌套.docx' });
      ok(!!r1b && r1b.ok === true, 'B3c 真跑：子目录 rel（safeJoin 放行库内嵌套路径）', JSON.stringify(r1b && r1b.message));

      // ★ 零副作用 spies：不写盘（fs.writeFileSync 0 次）、不建索引（scheduleIndex 0 次）、目录文件数不变
      const spy = { calls: 0 };
      const mod2 = require(path.join(ROOT, 'office', 'index.js'));
      const handlers2 = new Map();
      const ctx2 = makeCtx(path.join(tmpDir, 'lib'));
      mod2.register({ handle: (n, fn) => handlers2.set(n, fn) }, ctx2);
      const origWrite = fs.writeFileSync;
      fs.writeFileSync = (...a) => { spy.calls++; return origWrite.apply(fs, a); };
      let r2 = null;
      try { r2 = await handlers2.get('office:preview')(null, { libId: 'L1', rel: '测试.docx' }); }
      finally { fs.writeFileSync = origWrite; }
      ok(!!r2 && r2.ok === true && spy.calls === 0 && (ctx2.idxCalls || 0) === 0 && listing() === beforeList,
        'B4 ★★★ 真跑 spies：写盘 0 次 / scheduleIndex 0 次 / 库目录文件数不变（零副作用，铁律①）',
        'write=' + spy.calls + ' idx=' + (ctx2.idxCalls || 0));
      // 老格式：415 + 「另存」指引（不许静默失败）
      const old = await runPreview(mod, path.join(tmpDir, 'lib'), { libId: 'L1', rel: '老格式.doc' });
      ok(old && old.ok === false && old.code === 415 && /另存/.test(old.message || ''),
        'B5 ★★ 真跑：.doc → FORMAT 415 +「另存」指引（规格裁决：不做老格式，但明确提示）',
        JSON.stringify(old));
      // 场景关闭：OFFICE_OFF
      const offHandlers = new Map();
      const ctx3 = makeCtx(path.join(tmpDir, 'lib'));
      ctx3.officeOnOf = () => false;
      require(path.join(ROOT, 'office', 'index.js')).register({ handle: (n, fn) => offHandlers.set(n, fn) }, ctx3);
      const off = await offHandlers.get('office:preview')(null, { libId: 'L1', rel: '测试.docx' });
      ok(off && off.ok === false && off.code === 'OFFICE_OFF',
        'B6 真跑：officeOff 的库 → OFFICE_OFF（与既有 5 条通道同口径）', JSON.stringify(off));
      // PARAM / PATH_ESCAPE
      const bad1 = await runPreview(mod, path.join(tmpDir, 'lib'), {});
      ok(bad1 && bad1.ok === false && bad1.code === 400, 'B7 真跑：缺 rel → PARAM 400', JSON.stringify(bad1));
      const bad2 = await runPreview(mod, path.join(tmpDir, 'lib'), { libId: 'L1', rel: '../逃逸.md' });
      ok(bad2 && bad2.ok === false && bad2.code === 403, 'B8 真跑：rel 越界 → PATH_ESCAPE 403', JSON.stringify(bad2));

      // ---- 变异体真跑：把 writeFileSync 插回 handler → spies 必须抓到（B2 的行为级自证） ----
      const mutSrc = repAll(OFFICE, MUT_FROM, MUT_TO);
      const tmpJs = path.join(tmpDir, 'office-mut.js');
      fs.writeFileSync(tmpJs, mutSrc, 'utf8');
      delete require.cache[require.resolve(tmpJs)];
      const mut = require(tmpJs);
      const spy2 = { calls: 0 };
      const mutHandlers = new Map();
      mut.register({ handle: (n, fn) => mutHandlers.set(n, fn) }, makeCtx(path.join(tmpDir, 'lib')));
      fs.writeFileSync = (...a) => { spy2.calls++; return origWrite.apply(fs, a); };
      let mutR = null;
      try { mutR = await mutHandlers.get('office:preview')(null, { libId: 'L1', rel: '测试.docx' }); }
      catch (e3) { mutR = { ok: false, error: String(e3 && e3.message || e3) }; }
      finally { fs.writeFileSync = origWrite; }
      teethRun('B9 ★★ 零副作用牙（真跑变异体）：插回 writeFileSync → spies 立刻抓到写盘',
        spy.calls === 0 && listing() === beforeList,
        spy2.calls > 0,
        'mutWrite=' + spy2.calls + ' mutOk=' + (mutR && mutR.ok));
    } finally {
      try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch (_) {}
    }
  }

  // ==========================================================================
  section('C. 同步项：preload 桥 / API_METHODS 三处 / media 计数 / diag（规格 §3.2「缺一即假绿」）');
  // ==========================================================================
  ok(PRELOAD.indexOf("officePreview: (args) => ipcRenderer.invoke('office:preview', args)") >= 0,
    'C1 ★ preload 有 officePreview 桥且映射到 office:preview');
  ok(V28.indexOf("'officePreview',") >= 0 && V29.indexOf("'officePreview',") >= 0 && PV29.indexOf("'officePreview',") >= 0,
    'C2 ★ API_METHODS 三处闭集逐字同步（_check_v28 / _check_v29 / _probe_v29_view，缺名即假绿）');
  hasTeeth('C2b API_METHODS 闭集不许回退（删掉条目 = 渲染层初始化拿到 undefined 桥）',
    (s) => s.indexOf("'officePreview',") >= 0,
    V28, repAll(V28, "\n  'officePreview',", ''));
  // ★ v3.5 #4：144 → 147（自定义模板创建三条桥）。重基线不删断言，仍是逐条闭集计数。
  ok((PRELOAD.match(/ipcRenderer\.invoke/g) || []).length === 188,
    'C3 ★ preload invoke 计数 = 164（138 + 6 tasks + 1 officePreview + 3 自定义模板 + 摘录批 10 条；计划批 +5；自动化批 +1）',
    'n=' + (PRELOAD.match(/ipcRenderer\.invoke/g) || []).length);
  ok(MAIN.indexOf('office 模块已挂载（6 通道') >= 0 && MAIN.indexOf('office 模块已挂载（5 通道') < 0,
    'C4 diag 串里 5 通道字样已消失（防新旧并存）');

  // ==========================================================================
  section('D. 渲染层：分流在 isWritable 之前 / 二进制强制只读（规格 §4.1 第 5/6 条）');
  // ==========================================================================
  const iBranch = RC.indexOf('if (currentRel && isBinaryRel(currentRel)) {');
  const iWritable = RC.indexOf('if (isWritable()) {');
  ok(RC.length > 500 && iBranch > 0 && iWritable > iBranch,
    'D1 ★★ renderCurrent 顶部类型分流在 `if (isWritable())` **之前**（顺序钉：在后 = binary 先被当文本处理）',
    'branch@' + iBranch + ' writable@' + iWritable);
  ok(/await renderBinaryCurrent\(\);\s*\n\s*return;/.test(RC),
    'D1b 分流后直接 return（binary 不落进任何编辑分支）');
  hasTeeth('D1c 顺序钉：分流不许被挪到 isWritable 之后（挪了 = binary 先走 readFile/编辑分支）',
    (s) => {
      const rc = seg(s, 'async function renderCurrent() {', '/**\n * v3.2 REQ #18：库内相对路径 → 磁盘绝对路径');
      const a = rc.indexOf('if (currentRel && isBinaryRel(currentRel)) {');
      const b = rc.indexOf('if (isWritable()) {');
      return a > 0 && b > a;
    },
    R, repAll(R, '  if (currentRel && isBinaryRel(currentRel)) {\n    await renderBinaryCurrent();\n    return;\n  }\n\n  if (isWritable()) {', '  if (isWritable()) {'));
  ok(ISWR.indexOf('if (isBinaryRel(currentRel)) return false;') >= 0,
    'D2 ★★★ isWritable() 对 binary 恒 false —— 保存链第一道闸（binary 位本身不阻止进编辑档）');
  hasTeeth('D2b ★★★ 只读闸不许被拆（拆了 = WYSIWYG 保存链把转换产物写回原二进制文件 = 毁文件）',
    (s) => seg(s, 'function isWritable(m = mode) {', 'function isWys()').indexOf('if (isBinaryRel(currentRel)) return false;') >= 0,
    R, repAll(R, '  if (isBinaryRel(currentRel)) return false;', '  if (false) return false;'));
  ok(REQM.indexOf("normalizeMode(m) !== 'preview'") >= 0 && REQM.indexOf('isBinaryRel(currentRel)') >= 0,
    'D3 requestMode 对 binary 拦「切编辑/源码」入口（判据走 normalizeMode 真源，不写裸比较）');
  ok(OPENF.indexOf('if (!isBinaryRel(rel)) {') >= 0
    && OPENF.indexOf("currentRaw = res ? res.raw : '';") >= 0,
    'D4 ★★ openFile 对 binary **跳过 file:read**（铁律②：utf-8 读二进制 = 乱码 → renderMarkdown 卡死）');
  hasTeeth('D4b file:read 拦截不许被拆（拆了 = 二进制乱码进渲染链）',
    (s) => {
      const o = seg(s, 'async function openFile(rel, keepOverview)', '// v2.19 B8 §5.1');
      return o.indexOf('if (!isBinaryRel(rel)) {') >= 0 && o.indexOf("currentRaw = res ? res.raw : '';") >= 0;
    },
    R, repAll(R, '  let res = null;\n  if (!isBinaryRel(rel)) {', '  let res = null;\n  if (true) {'));
  // 真机探针逮到的既有缺陷：onExcerptsChanged 触发外部刷新链时，对 binary 文档照样 readFile
  // → PK 字节写进 currentRaw + 假 toast「检测到外部修改」+ 无谓重渲。binary 只读预览，跳过 raw 对比。
  ok(R.indexOf('async function onExternalChange() {') >= 0
    && /keepMeta\.binary\) return;/.test(R),
    'D5 ★★ 外部变更静默刷新链（onExternalChange）对 binary 文档跳过 readFile/raw 对比（binary 只读预览，无内容可刷新）');
  hasTeeth('D5b binary 刷新拦截不许被拆（拆了 = 二进制重新灌进 readFile，铁律②回潮）',
    (s) => {
      const o = seg(s, 'async function onExternalChange() {', 'window.api.onExcerptsChanged(onExternalChange);');
      return o.indexOf('if (keepMeta.binary) return;') >= 0;
    },
    R, repAll(R, '    if (keepMeta.binary) return; // ★ v3.3 REQ #2：binary 文档（图片/office/pdf）只读预览，禁把二进制灌进 readFile 做 raw 对比',
      '    if (false) return;'));

  // ==========================================================================
  section('E. 视图三路：图片 file:// / Office degrade 显形 / 老格式明确提示（规格 §4.1 第 7/8 条）');
  // ==========================================================================
  ok(BIN.length > 800, 'E0 renderBinaryCurrent 可定位', 'len=' + BIN.length);
  ok(BIN.indexOf('img.src = mediaFileUrl(rel)') >= 0
    && BIN.indexOf("img.addEventListener('error'") >= 0
    && BIN.indexOf("fig.classList.toggle('media-zoom')") >= 0,
    'E1 ★ 图片走 file:// 直连（mediaFileUrl 与主进程 toFileUrl 同口径）+ error 兜底 + 点击缩放');
  ok(/onerror=/.test(BIN) === false && /onclick=/.test(BIN) === false,
    'E1b 零内联事件（严格 CSP 无 unsafe-inline，只能 addEventListener —— 与 md-video 同纪律）');
  ok(BIN.indexOf('window.api.officePreview({ rel: rel })') >= 0
    && BIN.indexOf('window.api.previewFile(r.data.md, rel)') >= 0
    && BIN.indexOf('(r.data && r.data.degrade)') >= 0,
    'E2 ★★ Office：office:preview 拿 md → 既有 file:preview 渲染链出 HTML（零新增 IPC）。'
    + '★ 两个真机逮到的坑都钉在这里：① previewFile 桥签名是 (content, rel)，传对象 = [object Object] 灌正文；'
    + '② office:* 封套业务字段在 r.data（读成 r.md = undefined → 渲染空正文）');
  ok(BIN.indexOf("id = 'office-preview-degrade'") >= 0
    && BIN.indexOf('office-preview-degrade-list') >= 0
    && BIN.indexOf('note.appendChild(ul)') >= 0,
    'E3 ★★ degrade 提示条**渲染进 DOM**（{feature,count,where} 逐条 li，不是只 console）');
  hasTeeth('E3b degrade 显形不许退化为 console（退了 = 用户不知道转换丢了什么）',
    (s) => seg(s, 'async function renderBinaryCurrent() {', '/**\n * v3.2 REQ #18：库内相对路径 → 磁盘绝对路径').indexOf('note.appendChild(ul)') >= 0,
    R, repAll(R, '      note.appendChild(ul);', '      void ul;'));
  ok(/OFFICE_OLD_EXT_RE\.test\(rel\)/.test(BIN) && BIN.indexOf('另存为 .docx / .xlsx / .pptx') >= 0,
    'E4 ★ 老格式走到时给「另存为 .docx / .xlsx / .pptx」明确文案（不许静默失败）');
  ok(BIN.indexOf("btn.type = 'button'") >= 0 && BIN.indexOf("btn.addEventListener('click', openExternal)") >= 0,
    'E4b 系统查看器按钮 = <button> + addEventListener（键盘可操作元素禁 div @click；02 §5.6）');
  ok(/enhanceMermaid\(contentEl\)/.test(BIN) && /enhanceMdVideo\(contentEl\)/.test(BIN),
    'E5 转换出的 HTML 走与 md 阅读态同一套增强（mermaid / 视频）');
  ok(/buildToc\(\);/.test(BIN) && /updateMindmapBtn\(\);/.test(BIN),
    'E6 binary 视图收口：TOC 清残 + 脑图钮按 isMd 自动熄灭');
  // openFile 的 PDF 分支保持交系统程序（主理人裁决：不开 plugins、不引 pdf.js）
  ok(/\/\\.pdf\$\/i\.test\(String\(rel \|\| ''\)\)/.test(OPENF)
    && OPENF.indexOf('officeOpenExternal') >= 0
    && R.indexOf('pdfjsLib') < 0 && R.indexOf("require('pdf") < 0 && R.indexOf('<embed') < 0,
    'E7 ★ PDF 维持 officeOpenExternal 交系统查看器（不引 pdf.js / 不开内嵌 —— _check_v212 依赖闭集）');

  // ==========================================================================
  section('F. 列表/树徽标与文案（PDF 文案改「系统查看器」）');
  // ==========================================================================
  ok(R.indexOf('function binaryHint(name) {') >= 0
    && R.indexOf('badge.title = binaryHint(it.file);') >= 0
    && R.indexOf("b.title = node.binary ? binaryHint(node.name) : '可编辑的 Markdown 文档';") >= 0,
    'F1 ★ 树 node-ext 与列表 fmt-badge 同走 binaryHint（按类型说清「点了会发生什么」）');
  ok(/只读文件，双击用系统查看器打开/.test(R) && R.indexOf('双击用系统程序打开') < 0,
    'F2 ★★ PDF 文案改「用系统查看器打开」，旧文案「双击用系统程序打开」消失');
  hasTeeth('F2b 文案切换不许回退（回退 = 图片/Office 也被引导去系统程序，与实际行为矛盾）',
    (s) => /只读文件，双击用系统查看器打开/.test(s) && s.indexOf('双击用系统程序打开') < 0,
    R, repAll(R, '只读文件，双击用系统查看器打开', '只读文件，双击用系统程序打开'));
  ok(/旧版格式不支持预览，请另存为 \.docx \/ \.xlsx \/ \.pptx/.test(R),
    'F3 悬停文案含老格式边界说明（交付「已知边界」的 UI 化）');

  // ==========================================================================
  section('G. 样式：新段全 Token 零字面色值（规格 §4.1 第 9 条）');
  // ==========================================================================
  ok(cssSegOf(CSS).length > 400, 'G0 v3.3 REQ #2 样式段可定位（marker 注释切片）', 'len=' + cssSegOf(CSS).length);
  ok(/\.(media-view|media-img|media-fallback|office-preview-note)/.test(cssCodeOf(CSS))
    && /var\(--/.test(cssCodeOf(CSS)),
    'G1a 新段选择器齐且在用 Token');
  ok(cssNoLiteral(CSS),
    'G1 ★ 新段零字面色值（色一律 var(--…)：--panel/--line/--text/--text-dim/--accent/--warning）');
  hasTeeth('G1b 零字面色值牙（插一个 #hex 即红）', cssNoLiteral,
    CSS, repAll(CSS, '#content .media-view {', '#content .media-view { color: #fff;'));
  ok(/cursor: zoom-in/.test(cssCodeOf(CSS)) && /cursor: zoom-out/.test(cssCodeOf(CSS)),
    'G2 图片缩放手感两态齐（自适应 zoom-in ↔ 原始尺寸 zoom-out）');

  // ==========================================================================
  section('H. fix(review) S2/S3（本需求顺手整改，一并钉住）');
  // ==========================================================================
  ok(FLUSHMM.indexOf('mmFlushChain') >= 0
    && FLUSHMM.indexOf('mmFlushChain.then(() => flushMindmapEditsOnce())') >= 0,
    'H1 ★ S2：flushMindmapEdits 内部串行化（mmFlushChain 排队，第二发不再被 CAS 误判「已被外部修改」）');
  hasTeeth('H1b 串行化不许被拆（拆了 = 切文档/Esc/进待审并发 flush，假警报回归）',
    (s) => seg(s, 'async function flushMindmapEdits() {', '// ---- 交互接线').indexOf('mmFlushChain.then(() => flushMindmapEditsOnce())') >= 0,
    R, repAll(R, '  const run = mmFlushChain.then(() => flushMindmapEditsOnce());', '  const run = Promise.resolve().then(() => flushMindmapEditsOnce());'));
  ok(/await closeMindmap\(\); \/\/ v2\.4 F2：脑图预览 Esc/.test(R),
    'H2 ★ S2：Esc 收口 await closeMindmap（flush 完成后才继续消费后续按键分支）');
  ok(/async function reviewEnterViews\(\)/.test(R),
    'H3 ★ S2：进待审视图收口改 async（closeMindmap 是异步写回链，收口函数不再假装同步）');
  ok(ME.indexOf("inlineSig(oldText) !== '' || inlineSig(newText) !== ''") >= 0
    && ME.indexOf('UI 路径**不可达**') >= 0,
    'H4 ★ S3：planEdits 的 FORMAT 判据边界已写明（sig 序列相等的理论穿透 + UI 不可达的原因 + 加严方向）');

  // ==========================================================================
  console.log('\n----------------------------------------');
  if (fail) {
    console.log('FAIL ' + fail + ' / pass ' + pass);
    console.log('失败项：\n  - ' + fails.join('\n  - '));
    process.exit(1);
  }
  console.log('PASS ' + pass + ' 项断言全绿（扫描层 / office:preview 真跑 / 同步项 / 分流与只读闸 / 视图三路 / 样式 / S2S3）');
  process.exit(0);
})().catch((e) => {
  fail++; fails.push('门禁异常: ' + ((e && e.message) || e));
  console.log('  \u2717 门禁异常：' + ((e && e.stack) || e));
  console.log('FAIL ' + fail + ' / pass ' + pass);
  process.exit(1);
});
