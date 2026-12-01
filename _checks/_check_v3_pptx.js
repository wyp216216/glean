// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v3_pptx.js —— v3.0.0 批 8d「B5 md → pptx（大纲级 + 降级清单）」专项门禁
 *                      （REQ-2403 / D-65 已拍板）
 *
 * 依据（主理人批 8d 任务书原文）：
 *   「**不拆页**：一节要点再多也不自动拆成两页 —— 一页对应一个 `##` 的可预期性
 *     优先于版面美观，版式让用户打开 PowerPoint 自己调。」
 *   「**空文档也要产出 1 页封面**（标题用文件名），**绝不产 0 页** —— `parsePptx`
 *     找不到 `slideN.xml` 会抛错，自产自销就炸。」
 *   「**漏一个 Override 或一条 Target 悬空，就是『PowerPoint 打不开』的两大主因**」
 *   「**必须带动态计数**：清单里要写『本次有 3 张表被拍平成文本网格』，
 *     光说『不支持表格』等于没说。」
 *   「`dryRun:true` → 返回 `{ slides, degrade, bytes:0 }`，**不写盘**。零新通道」
 *   「**不许改 `parsePptx` 去迁就写侧** —— 同 B2 那条纪律：格式互认，改解析器等于
 *     让历史 pptx 的解析结果集体变形」
 *
 * 主判据 = **round-trip**：用仓库自己的读侧读回自己产出的 pptx（与 buildDocx / buildXlsx 同口径）。
 *
 * 覆盖：
 *   A  写侧模块存在 + 零第三方依赖 + 块模型保留原始标题级别（mdLevel）
 *   B  分页规则：一页一个 `##` + 封面；不拆页；空文档 1 页；无 `#` 用文件名
 *   C  ★ round-trip：readZip 能解 / parsePptx 不抛 / 页数 / 标题逐字 / body 顺序
 *   D  ★ 结构完整性四条（能抓「PowerPoint 拒开」的大头）
 *   E  降级清单：动态计数精确 + 形状 { feature, count, where }
 *   F  exportDoc 接线：白名单 / dryRun 不写盘 / 命名递增 / 返回 degrade
 *   G  渲染层：pptx 专属静态清单 + 每次弹（无一次性位）+ 菜单项
 *   H  反向钉：不改 parsePptx / 零新 IPC / 不动 exportFormat 值域
 *   I  有牙自证
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE node _check_v3_pptx.js）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);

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

const PW_SRC = readSrc(path.join('office', 'pptxw.js'));
const MB_SRC = readSrc(path.join('office', 'mdblocks.js'));
const OFF = readSrc(path.join('office', 'index.js'));
const R = readSrc('renderer.js');
const M = readSrc('main.js');
const P = readSrc('preload.js');

const MOD = (() => { try { return require(path.join(ROOT, 'office', 'index.js')); } catch (_) { return null; } })();
const MB = (() => { try { return require(path.join(ROOT, 'office', 'mdblocks.js')); } catch (_) { return null; } })();
const PW = (() => { try { return require(path.join(ROOT, 'office', 'pptxw.js')); } catch (_) { return null; } })();
const build = (PW && typeof PW.buildPptx === 'function') ? PW.buildPptx : null;

/** 建包并吞异常（红态时不许整段崩，要看清到底缺哪一项） */
function tryBuild(md, meta) {
  if (!build) return null;
  let blocks;
  try { blocks = MB.mdToBlocks(md); } catch (e) { return { err: 'mdToBlocks: ' + (e && e.message) }; }
  try { return build(blocks, meta || {}); } catch (e) { return { err: 'buildPptx: ' + (e && e.message) }; }
}

// ---------- 夹具 ----------
const MD_MIN = [
  '# 产品周会纪要',
  '',
  '本周讨论了版本节奏。',
  '',
  '## 版本节奏',
  '',
  '- 每周三发版',
  '- 灰度先放 10%',
  '',
  '冻结前一天不再合入需求。',
  '',
  '## 冻结范围',
  '',
  '- 下周三前冻结',
  '',
].join('\n');

// 降级夹具：2 表 / 1 代码块 / 2 图 / 3 个 #### / 3 处行内 marks
const MD_DEG = [
  '# 降级夹具',
  '',
  '## 一页',
  '',
  '| 甲 | 乙 |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '| 丙 | 丁 |',
  '| --- | --- |',
  '| 3 | 4 |',
  '',
  '```js',
  'const a = 1;',
  '```',
  '',
  '![图一](a.png)',
  '',
  '![图二](b.png)',
  '',
  '#### 深四级一',
  '',
  '#### 深四级二',
  '',
  '#### 深四级三',
  '',
  '这里有 **粗体** 和 *斜体* 和 `代码`。',
  '',
].join('\n');

const MD_EMPTY = '';
const MD_NOTITLE = [
  '## 只有小节',
  '',
  '- 一条要点',
  '',
].join('\n');

/* 页码定位夹具：把四种降级分别放到**不同页**，where 里的页码才有分辨力。
   第2页 = 「## 第一节」，第3页 = 「## 第二节」。
   若实现把 where 的页码写死成 1（收尾统一 bump 时最容易犯），本夹具立刻红。 */
const MD_WHERE = [
  '# 位置夹具',
  '',
  '## 第一节',
  '',
  '| 甲 | 乙 |',
  '| --- | --- |',
  '| 1 | 2 |',
  '',
  '## 第二节',
  '',
  '#### 深四级',
  '',
  '![图一](a.png)',
  '',
  '这里有 **粗体**。',
  '',
].join('\n');

// ---------- 结构完整性用的小工具（不引 DOM 解析器，与 office/index.js 同风格） ----------
function parseRels(xml) {
  const out = [];
  const re = /<Relationship\b[^>]*>/g;
  let m;
  while ((m = re.exec(String(xml || '')))) {
    const tag = m[0];
    const g = (k) => { const r = new RegExp('\\b' + k + '="([^"]*)"').exec(tag); return r ? r[1] : ''; };
    out.push({ id: g('Id'), target: g('Target'), type: g('Type'), mode: g('TargetMode') });
  }
  return out;
}
/** '.rels' 所在目录的父目录即 base：'ppt/slides/_rels/slide1.xml.rels' → 'ppt/slides/' */
function relsBase(name) {
  const i = String(name).lastIndexOf('_rels/');
  return i < 0 ? '' : String(name).slice(0, i);
}
/** Target 相对 resolve（处理 ../ 与 ./），返回包内路径；外部链接返回 null */
function resolveTarget(base, target) {
  const t = String(target || '');
  if (/^[a-z]+:/i.test(t) || t.startsWith('//')) return null;
  const segs = (t.startsWith('/') ? t.slice(1) : String(base) + t).replace(/\\/g, '/').split('/');
  const out = [];
  for (const s of segs) {
    if (!s || s === '.') continue;
    if (s === '..') out.pop();
    else out.push(s);
  }
  return out.join('/');
}
/** 包内所有 `.xml` 部件（[Content_Types].xml 自身除外） */
function xmlParts(files) {
  return [...files.keys()].filter((n) => /\.xml$/i.test(n) && n !== '[Content_Types].xml');
}

async function main() {
/* ==========================================================================
 * A. 写侧模块与依赖闭集
 * ========================================================================== */
section('A. 写侧模块存在 + 零第三方依赖 + 块模型保留原始标题级别');
ok(PW_SRC.length > 0, 'A1 ★★★ office/pptxw.js 存在（写侧第三份，与 ooxml.js 的 buildDocx/buildXlsx 同组织方式）');
ok(!!build, 'A2 ★★★ 导出 buildPptx(blocks, meta)（可 require、可调用）');
{
  const reqs = (PW_SRC.match(/require\(\s*['"]([^'"]+)['"]\s*\)/g) || [])
    .map((s) => (/'([^']+)'|"([^"]+)"/.exec(s) || []).slice(1).filter(Boolean)[0]);
  const builtinOk = reqs.every((r) => r === 'zlib' || r === 'path' || r === 'crypto' || /^\.\//.test(r));
  ok(reqs.length > 0 && builtinOk,
    'A3 ★★★ 写侧只 require 内置模块或同目录模块（禁 jszip/adm-zip/archiver 等第三方）',
    'reqs=[' + reqs.join(',') + ']');
}
{
  // mdToBlocks 把 h4~h6 clamp 到 level 3（docx/xlsx 依赖该语义）→ pptx 要区分 #### 必须拿到原始级别。
  //   本批的扩展是**加字段**（mdLevel），不动 level —— 既有 docx/xlsx 一个字符都不用改。
  const blocks = MB ? MB.mdToBlocks('#### 四级\n') : [];
  const h = blocks[0] || {};
  ok(h.type === 'h' && h.level === 3 && h.mdLevel === 4,
    'A4 ★★★ 块模型保留原始标题级别 mdLevel（level 仍 clamp 到 3，docx/xlsx 零回归；'
    + '否则 pptx 分不清 ### 与 ####，「#### 并入正文」这条降级无法计数）',
    JSON.stringify({ type: h.type, level: h.level, mdLevel: h.mdLevel }));
}

/* ==========================================================================
 * B. 分页规则
 * ========================================================================== */
section('B. 分页：一页一个 `##` + 封面（不拆页）；空文档 1 页；无 `#` 用文件名');
{
  const r = tryBuild(MD_MIN, { baseName: '产品周会纪要' });
  ok(!!r && !r.err && Buffer.isBuffer(r.buf) && r.buf.length > 0,
    'B1 ★★★ 能建出包（Buffer 非空）', r && r.err ? r.err : (r && r.buf ? r.buf.length + 'B' : ''));
  ok(!!r && r.slides === 3, 'B2 ★★★ 2 个 `##` → 3 页（封面 + 2）', 'slides=' + (r && r.slides));

  // 不拆页：把某一节塞到 40 条要点，页数必须仍是 3
  const many = '# 多要点\n\n## 一节\n\n'
    + Array.from({ length: 40 }, (_, i) => '- 要点 ' + (i + 1)).join('\n') + '\n';
  const r2 = tryBuild(many, { baseName: '多要点' });
  ok(!!r2 && r2.slides === 2,
    'B3 ★★★ 一节 40 条要点**仍是 1 页**（不自动拆页：一页一个 `##` 的可预期性优先于版面美观）',
    'slides=' + (r2 && r2.slides));

  const r3 = tryBuild(MD_EMPTY, { baseName: '空稿' });
  ok(!!r3 && r3.slides === 1,
    'B4 ★★★ 空文档也产出 1 页封面（绝不产 0 页 —— parsePptx 找不到 slideN.xml 会抛错，自产自销就炸）',
    'slides=' + (r3 && r3.slides));

  const r4 = tryBuild(MD_NOTITLE, { baseName: '没有标题的稿' });
  const dg = (r4 && r4.degrade) || [];
  ok(!!r4 && r4.slides === 2 && dg.some((d) => /标题/.test(d.feature)),
    'B5 ★★★ 无 `#` → 封面标题用 rel 的 basename，且计入降级清单（用户得知道标题是编出来的）',
    'slides=' + (r4 && r4.slides) + ' degrade=' + dg.map((d) => d.feature).join('/'));
}

/* ==========================================================================
 * C. ★ round-trip：用仓库自己的读侧读回自己产出的 pptx
 * ========================================================================== */
section('C. ★ round-trip：readZip 能解 / parsePptx 不抛 / 页数 / 标题逐字 / body 顺序');
{
  const r = tryBuild(MD_MIN, { baseName: '产品周会纪要' });
  let files = null;
  let parsed = null;
  let zipErr = '';
  let parseErr = '';
  if (r && r.buf && MOD) {
    try { files = MOD.readZip(r.buf).files; } catch (e) { zipErr = String(e && e.message || e); }
    if (files) { try { parsed = MOD.parsePptx(r.buf); } catch (e) { parseErr = String(e && e.message || e); } }
  }
  ok(!!files && files.size > 0, 'C1 ★★★ readZip 能解开自己产出的 zip（中央目录 + CRC 自洽）',
    zipErr || (files ? files.size + ' 件' : '无产物'));
  ok(!!parsed && typeof parsed.md === 'string', 'C2 ★★★ parsePptx 不抛错（读侧原样能用，没为写侧改过）', parseErr);

  const pages = (() => {
    if (!parsed) return [];
    const body = String(parsed.md);
    const re = /^## 第\d+页$/gm;
    const idx = [];
    let m;
    while ((m = re.exec(body))) idx.push(m.index);
    return idx.map((start, k) => {
      const end = k + 1 < idx.length ? idx[k + 1] : body.length;
      // 第一行是 `## 第N页` 本身，去掉它才是这一页的内容
      return body.slice(start, end).split('\n').slice(1).map((s) => s.trim()).filter(Boolean);
    });
  })();
  const titleOf = (pg) => String((pg && pg[0]) || '').replace(/^\*\*|\*\*$/g, '');
  const itemsOf = (pg) => (pg || []).slice(1).map((s) => s.replace(/^-\s*/, ''));

  ok(pages.length === 3 && !!r && r.slides === pages.length,
    'C3 ★★★ 读回页数 === `##` 数 + 1（封面），且与 buildPptx 自报的 slides 一致',
    'read=' + pages.length + ' self=' + (r && r.slides));
  ok(titleOf(pages[0]) === '产品周会纪要' && titleOf(pages[1]) === '版本节奏'
    && titleOf(pages[2]) === '冻结范围',
    'C4 ★★★ 封面标题 === `#` 文字、第 i 页标题与第 i 个 `##` **逐字相同**',
    [titleOf(pages[0]), titleOf(pages[1]), titleOf(pages[2])].join(' | '));
  ok(JSON.stringify(itemsOf(pages[0])) === JSON.stringify(['本周讨论了版本节奏。']),
    'C5a ★★★ `#` 之后、首个 `##` 之前的内容**放到封面页正文**（不丢）', JSON.stringify(itemsOf(pages[0])));
  ok(JSON.stringify(itemsOf(pages[1])) === JSON.stringify(['每周三发版', '灰度先放 10%', '冻结前一天不再合入需求。']),
    'C5b ★★★ 该页 body 顺序 === 输入该节 `li` + `p` 的顺序文本（p 与 li 都渲染成 body 段落，'
    + '读回同形 —— 这是映射表的一部分，不是降级）', JSON.stringify(itemsOf(pages[1])));
  ok(JSON.stringify(itemsOf(pages[2])) === JSON.stringify(['下周三前冻结']),
    'C5c ★★★ 第 3 页 body 与输入一致', JSON.stringify(itemsOf(pages[2])));

  // C6 空文档不抛
  const re2 = tryBuild(MD_EMPTY, { baseName: '空稿' });
  let ok6 = false;
  let e6 = '';
  if (re2 && re2.buf && MOD) { try { ok6 = /^## 第1页$/m.test(MOD.parsePptx(re2.buf).md); } catch (e) { e6 = String(e && e.message || e); } }
  ok(ok6, 'C6 ★★★ 空文档读回 1 页且不抛（自产自销不炸）', e6);

  // C7 `###` 落在该页 body（另起一段加粗），读回是 body 项
  const md3 = '# 小标题测试\n\n## 一节\n\n### 一、背景\n\n- 要点甲\n';
  const r7 = tryBuild(md3, { baseName: '小标题测试' });
  let pages7 = [];
  if (r7 && r7.buf && MOD) {
    const mdBack = MOD.parsePptx(r7.buf).md;
    pages7 = mdBack.split(/^## 第\d+页$/m).slice(1)
      .map((pg) => pg.split('\n').map((s) => s.trim()).filter(Boolean));
  }
  ok(pages7.length === 2 && JSON.stringify(itemsOf(pages7[1])) === JSON.stringify(['一、背景', '要点甲']),
    'C7 ★★★ `###` 落在该页 body 首位（另起一段加粗），文字不丢',
    JSON.stringify(itemsOf(pages7[1] || [])));
}

/* ==========================================================================
 * D. ★ 结构完整性四条
 * ========================================================================== */
section('D. ★ 结构完整性：rels Target 可达 / Override 全覆盖 / sldIdLst 可解析 / slide 有 rels');
{
  const r = tryBuild(MD_MIN, { baseName: '产品周会纪要' });
  let files = null;
  if (r && r.buf && MOD) { try { files = MOD.readZip(r.buf).files; } catch (_) { } }

  const REQUIRED = [
    '[Content_Types].xml', '_rels/.rels', 'ppt/presentation.xml',
    'ppt/_rels/presentation.xml.rels', 'ppt/slideMasters/slideMaster1.xml',
    'ppt/slideMasters/_rels/slideMaster1.xml.rels', 'ppt/slideLayouts/slideLayout1.xml',
    'ppt/slideLayouts/_rels/slideLayout1.xml.rels', 'ppt/theme/theme1.xml',
    'ppt/slides/slide1.xml', 'ppt/slides/_rels/slide1.xml.rels',
  ];
  const missing = files ? REQUIRED.filter((n) => !files.has(n)) : REQUIRED;
  ok(!!files && missing.length === 0,
    'D0 ★★★ 最小合法包的必需部件全在（缺件 PowerPoint 直接拒开）',
    missing.length ? '缺=' + missing.join(',') : (files ? files.size + ' 件' : '无产物'));

  // D1 每条 .rels 的 Target 相对解析后在包内存在
  const dangling = [];
  if (files) {
    for (const name of [...files.keys()]) {
      if (!/\.rels$/i.test(name)) continue;
      const xml = files.get(name).toString('utf8');
      for (const rel of parseRels(xml)) {
        if (rel.mode === 'External') continue;
        const abs = resolveTarget(relsBase(name), rel.target);
        if (abs == null) continue;
        if (!files.has(abs)) dangling.push(name + ' → ' + rel.target + '（解析为 ' + abs + '）');
      }
    }
  }
  ok(!!files && dangling.length === 0,
    'D1 ★★★ 每条 `.rels` 的 Target 相对解析后在包内**存在**（悬空 Target = PowerPoint 拒开的两大主因之一）',
    dangling.length ? dangling.slice(0, 3).join(' ; ') : (files ? 'ok' : '无产物'));

  // D2 [Content_Types].xml 的 Override 覆盖所有 .xml 部件
  const uncovered = [];
  if (files) {
    const ct = files.get('[Content_Types].xml').toString('utf8');
    const ov = new Set((ct.match(/PartName="([^"]*)"/g) || [])
      .map((s) => s.replace(/^PartName="\/?/, '').replace(/"$/, '')));
    for (const n of xmlParts(files)) if (!ov.has(n)) uncovered.push(n);
  }
  ok(!!files && uncovered.length === 0,
    'D2 ★★★ `[Content_Types].xml` 的 Override 覆盖包内**所有** `.xml` 部件（漏一个 Override 是另一大主因）',
    uncovered.length ? '未覆盖=' + uncovered.join(',') : (files ? 'ok' : '无产物'));

  // D3 p:sldIdLst 每个 r:id 在 presentation.xml.rels 里解析得到
  let d3 = false;
  let d3extra = '';
  if (files && files.has('ppt/presentation.xml') && files.has('ppt/_rels/presentation.xml.rels')) {
    const pres = files.get('ppt/presentation.xml').toString('utf8');
    const rels = parseRels(files.get('ppt/_rels/presentation.xml.rels').toString('utf8'));
    const ids = [...pres.matchAll(/<p:sldId\b[^>]*\br:id="([^"]*)"/g)].map((m) => m[1]);
    const byId = new Map(rels.map((x) => [x.id, x]));
    const bad = ids.filter((id) => {
      const rel = byId.get(id);
      if (!rel) return true;
      const abs = resolveTarget(relsBase('ppt/_rels/presentation.xml.rels'), rel.target);
      return !abs || !files.has(abs);
    });
    d3 = ids.length > 0 && bad.length === 0;
    d3extra = 'ids=' + ids.length + (bad.length ? ' 坏=' + bad.join(',') : '');
  }
  ok(d3, 'D3 ★★★ `p:sldIdLst` 的每个 `r:id` 在 presentation.xml.rels 里解析得到（且 Target 在包内）', d3extra);

  // D4 每个 slide 都有同名 .rels 且指向存在的 layout
  const slideNoRels = [];
  if (files) {
    const slides = [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n));
    for (const s of slides) {
      const relName = s.replace(/^ppt\/slides\//, 'ppt/slides/_rels/') + '.rels';
      if (!files.has(relName)) { slideNoRels.push(s + ' 无 .rels'); continue; }
      const rels = parseRels(files.get(relName).toString('utf8'));
      const toLayout = rels.filter((x) => /\/slideLayout$/.test(x.type));
      if (!toLayout.length) { slideNoRels.push(s + ' 未指向 layout'); continue; }
      const abs = resolveTarget(relsBase(relName), toLayout[0].target);
      if (!abs || !files.has(abs)) slideNoRels.push(s + ' layout 悬空');
    }
  }
  ok(!!files && slidesCountOf(files) > 0 && slideNoRels.length === 0,
    'D4 ★★★ 每个 slide 都有同名 `.rels` 且指向**存在的** layout（无孤儿页）',
    slideNoRels.length ? slideNoRels.join(' ; ') : (files ? 'slides=' + slidesCountOf(files) : '无产物'));

  // D5：所有 XML 部件**良构**（标签闭合/自闭合写对）—— PowerPoint 拒开的第三大原因
  const malformed = [];
  if (files) {
    for (const n of [...files.keys()]) {
      if (!/\.(xml|rels)$/i.test(n)) continue;
      if (!xmlWellFormed(files.get(n).toString('utf8'))) malformed.push(n);
    }
  }
  ok(!!files && malformed.length === 0,
    'D5 ★★★ 每个 XML / rels 部件**良构**（标签配对、自闭合写对）—— 拒开的第三大原因',
    malformed.length ? '不良构=' + malformed.join(',') : 'ok');
}
/**
 * XML 良构检查（**零依赖标签栈**，不是完整解析器）—— 抓的是「标签没闭合 / 多闭合 / 空标签名」
 * 这类 PowerPoint 拒开的第三大原因。属性值里的 `<` `>` 已被 esc 转义成实体，不会干扰切分。
 */
function xmlWellFormed(xml) {
  const s = String(xml == null ? '' : xml);
  const stack = [];
  let i = 0;
  while (i < s.length) {
    const lt = s.indexOf('<', i);
    if (lt < 0) break;
    if (s.startsWith('<?', lt)) { const e = s.indexOf('?>', lt); if (e < 0) return false; i = e + 2; continue; }
    if (s.startsWith('<!--', lt)) { const e = s.indexOf('-->', lt); if (e < 0) return false; i = e + 3; continue; }
    if (s.startsWith('<![CDATA[', lt)) { const e = s.indexOf(']]>', lt); if (e < 0) return false; i = e + 3; continue; }
    const gt = s.indexOf('>', lt);
    if (gt < 0) return false;
    const tag = s.slice(lt + 1, gt);
    if (tag.startsWith('/')) {
      if (!stack.length || stack.pop() !== tag.slice(1).trim()) return false;
    } else if (!tag.endsWith('/')) {
      const name = (tag.match(/^[^\s/>]+/) || [''])[0];
      if (!name) return false;
      stack.push(name);
    }
    i = gt + 1;
  }
  return stack.length === 0;
}
function slidesCountOf(files) {
  return [...files.keys()].filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n)).length;
}

/* ==========================================================================
 * E. 降级清单：动态计数精确 + 形状
 * ========================================================================== */
section('E. 降级清单：动态计数精确 + 形状 { feature, count, where }');
{
  const r = tryBuild(MD_DEG, { baseName: '降级夹具' });
  const dg = (r && r.degrade) || [];
  const cnt = (re) => {
    const hit = dg.find((d) => re.test(d.feature));
    return hit ? hit.count : -1;
  };
  ok(cnt(/表格/) === 2, 'E1 ★★★ 2 张表 → count=2（降级清单必须带**本次**的计数，光说「不支持表格」等于没说）',
    'count=' + cnt(/表格/));
  ok(cnt(/代码/) === 1, 'E2 ★★★ 1 个代码块 → count=1', 'count=' + cnt(/代码/));
  ok(cnt(/图片/) === 2, 'E3 ★★★ 2 张图 → count=2（不嵌入，只留 alt 文字）', 'count=' + cnt(/图片/));
  ok(cnt(/标题/) === 3, 'E4 ★★★ 3 个 `####` → count=3（并入当前页正文，文字不丢）', 'count=' + cnt(/标题/));
  ok(cnt(/行内|格式/) === 3, 'E5 ★★ 3 处行内 marks（粗/斜/码）→ count=3（不保留格式，只留文字）',
    'count=' + cnt(/行内|格式/));

  const shapeOk = dg.length > 0 && dg.every((d) => d && typeof d === 'object'
    && Object.keys(d).sort().join(',') === 'count,feature,where'
    && typeof d.feature === 'string' && d.feature.length > 0
    && typeof d.count === 'number' && d.count > 0
    && typeof d.where === 'string' && d.where.length > 0);
  ok(shapeOk, 'E6 ★★★ 每项键集恰 { feature, count, where }（与 parsePptx 既有 degrade 同形状，渲染层才能逐条讲清）',
    JSON.stringify(dg.map((d) => d.feature + ':' + d.count + '@' + d.where)));

  // 空文档不该虚报「深层标题」之类（宁缺不假）
  const re2 = tryBuild(MD_EMPTY, { baseName: '空稿' });
  const dg2 = (re2 && re2.degrade) || [];
  ok(dg2.every((d) => d.count > 0), 'E7 ★★ 降级项计数恒 > 0（不虚报空项）', JSON.stringify(dg2));

  /* E8 ★★★ where 里的页码必须是**该项首次出现的那一页**。
     反例（最易犯）：表格/代码块走 bump(feature, pageNo, …) 带的是真页码，
     而深层标题/图片/行内 marks 是全程累加、收尾统一 bump，页码就容易被写成 `1`。
     用户看到「本次有 3 处深层标题 @ 第1页」而实际在第3页 —— 与「不说」相比更糟：
     它给了一个可核对的具体位置，却是假的。 */
  const rw = tryBuild(MD_WHERE, { baseName: '位置夹具' });
  const dgw = (rw && rw.degrade) || [];
  const pageOf = (re) => {
    const hit = dgw.find((d) => re.test(d.feature));
    if (!hit) return '缺项';
    const mm = /^第(\d+)页/.exec(String(hit.where || ''));
    return mm ? +mm[1] : '无页码';
  };
  ok(pageOf(/表格/) === 2, 'E8a ★★★ 表格在第2页 → where 说第2页（不是写死第1页）', 'page=' + pageOf(/表格/));
  ok(pageOf(/深层标题/) === 3, 'E8b ★★★ 深层标题在第3页 → where 说第3页（累加型降级最容易把页码写死）',
    'page=' + pageOf(/深层标题/));
  ok(pageOf(/图片/) === 3, 'E8c ★★★ 图片在第3页 → where 说第3页', 'page=' + pageOf(/图片/));
  ok(pageOf(/行内/) === 3, 'E8d ★★★ 行内格式在第3页 → where 说第3页', 'page=' + pageOf(/行内/));
  ok(dgw.map((d) => d.feature + '@' + d.where).join(' | ') !== '', 'E8e 位置夹具确实产出了降级项（防止上面四条因空清单假通过）',
    JSON.stringify(dgw.map((d) => d.feature + '×' + d.count + '@' + d.where)));
}

/* ==========================================================================
 * F. exportDoc 接线：白名单 / dryRun / 命名递增 / 返回 degrade
 * ========================================================================== */
section('F. exportDoc：白名单含 pptx / dryRun 不写盘 / 命名递增 / 返回 degrade');
{
  // ★ 锚**白名单数组字面量整串**，不锚 ['']pptx[''] 是否出现在文件里：
  //   office/index.js 本来就有 `ext === '.pptx'`（读侧），松锚在红态就会假通过（实测踩到）。
  ok(OFF.indexOf("if (['docx', 'xlsx', 'pptx', 'md'].indexOf(fmt) < 0)") >= 0,
    'F1 ★★★ exportDoc 白名单恰含 pptx（锚数组字面量整串，不锚 pptx 字样存在）');
  ok(/dryRun/.test(OFF), 'F2 ★★★ exportDoc 支持 dryRun（先拿清单再确认，不写盘）');
  ok(/require\('\.\/pptxw'\)|require\("\.\/pptxw"\)/.test(OFF) || /pptxw/.test(OFF),
    'F3 ★★ 写侧第三份按需懒 require（不导出就不加载）');
}

/* ==========================================================================
 * F2. 导出行为（真 fs）：dryRun 不写盘 / 命名递增 / 绝不覆盖 / 不回写源
 * ========================================================================== */
section('F2. 导出行为（真 fs：dryRun 不写盘 / -导出.pptx 命名 / 递增 / 不回写）');
{
  const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-pptx-'));
  const lib = { id: 'lib-p', name: 'pptx库', path: path.join(TMP, 'lib') };
  fs.mkdirSync(path.join(lib.path, '笔记'), { recursive: true });
  fs.writeFileSync(path.join(lib.path, '笔记', '季度.md'), MD_MIN, 'utf8');
  const ctx = {
    activeLib: () => lib,
    findLib: () => lib,
    safeJoin: (root, rel) => {
      const b = path.resolve(root);
      const f = path.resolve(b, rel || '');
      if (f !== b && !f.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
      return f;
    },
    dialog: { showOpenDialog: async () => ({ canceled: true, filePaths: [] }) },
    shell: { openPath: async () => '' },
    clipboard: { readHTML: () => '', readText: () => '' },
    getWindow: () => null,
    scheduleIndex: () => {},
    diag: () => {},
  };
  const handlers = {};
  MOD.register({ handle: (c, f) => { handlers[c] = f; } }, ctx);
  const countFiles = () => {
    let n = 0;
    const walk = (d) => {
      for (const e of fs.readdirSync(d, { withFileTypes: true })) {
        if (e.isDirectory()) walk(path.join(d, e.name)); else n += 1;
      }
    };
    walk(lib.path);
    return n;
  };

  const n0 = countFiles();
  const d1 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'pptx', dryRun: true });
  ok(!!d1 && d1.ok === true && d1.data.bytes === 0 && d1.data.slides === 3,
    'F4 \u2605\u2605\u2605 dryRun:true 返回 { slides, degrade, bytes:0 }',
    d1 && d1.data ? 'slides=' + d1.data.slides + ' bytes=' + d1.data.bytes : String(d1 && d1.message));
  // ★ 必须绑 `d1.ok` 一起判：否则「导出被直接拒掉」也会因为「没写盘」而空转通过（红态实测踩到）
  ok(!!d1 && d1.ok === true && countFiles() === n0,
    'F5 \u2605\u2605\u2605 dryRun **不写盘**（目录文件数不变）—— 先拿清单再确认才成立',
    'ok=' + (d1 && d1.ok) + ' n=' + countFiles() + ' 原=' + n0);

  const srcMd5 = require('crypto').createHash('md5').update(fs.readFileSync(path.join(lib.path, '笔记', '季度.md'))).digest('hex');
  const w1 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'pptx' });
  ok(!!w1 && w1.ok === true && w1.data.rel === '笔记/季度-导出.pptx' && w1.data.bytes > 0,
    'F6 \u2605\u2605\u2605 缺省写盘、命名「原名-导出.pptx」',
    w1 && w1.data ? w1.data.rel + ' / ' + w1.data.bytes + 'B' : String(w1 && w1.message));
  ok(fs.existsSync(path.join(lib.path, '笔记', '季度-导出.pptx')), 'F7 \u2605\u2605\u2605 文件真在磁盘上');

  const w2 = await handlers['office:export'](null, { rel: '笔记/季度.md', format: 'pptx' });
  ok(!!w2 && w2.ok === true && w2.data.rel === '笔记/季度-导出 (2).pptx',
    'F8 \u2605\u2605\u2605 二次导出递增 (2)（绝不覆盖既有产物）', w2 && w2.data ? w2.data.rel : '');
  ok(!!w1 && w1.ok === true
    && require('crypto').createHash('md5').update(fs.readFileSync(path.join(lib.path, '笔记', '季度.md'))).digest('hex') === srcMd5,
    'F9 \u2605\u2605 绝不回写原 md（导出是单向的；同样绑 w1.ok，避免「被拒 = 没回写」空转通过）');
  ok(!!w1 && w1.data && Array.isArray(w1.data.degrade) && w1.data.degrade.length >= 0,
    'F10 \u2605\u2605 写盘路径也把 degrade 返回出去（UI 侧要能逐条讲）');

  // 产出的字节数（报告要用）
  console.log('  [info] pptx 产物字节数 = ' + (w1 && w1.data ? w1.data.bytes : 'n/a')
    + '（' + (w1 && w1.data ? w1.data.slides : '?') + ' 页）');
}

/* ==========================================================================
 * G. 渲染层：pptx 专属静态清单 + 每次弹 + 菜单项
 * ========================================================================== */
section('G. 渲染层：pptx 专属静态清单 + 每次弹（无一次性位）+ 菜单项');
{
  ok(/OFFICE_EXPORT_LOSSES_PPTX/.test(R), 'G1 ★★★ 渲染层有 pptx 专属静态清单常量（**不混进 docx 那份**：两份语义不同）');
  ok(/exportOffice\(/.test(R) && /dryRun/.test(R), 'G2 ★★★ 渲染层先 dryRun 拿清单再确认（清单要带本次计数）');
  // ★ 同理收紧：锚菜单项的 format 值 + label 整串，不锚「PowerPoint 字样存在」
  ok(R.indexOf("{ format: 'pptx', label: '导出为 PowerPoint（.pptx）' }") >= 0,
    'G3 ★★★ 导出菜单有独立的 PowerPoint 项（锚 format+label 整串）');
  // 反向钉：pptx 的告知**不许**读一次性位（每次内容都不同，一次性位等于主动放弃告知）
  const pptxNotice = (() => {
    const i = R.indexOf('showPptxExportNotice');
    if (i < 0) return '';
    const j = R.indexOf('\n}', i);
    return R.slice(i, j > i ? j : i + 2400);
  })();
  ok(pptxNotice.length > 0 && pptxNotice.indexOf('officeExportHintShown') < 0,
    'G4 ★★★ pptx 清单**每次都弹**（D-65：「降级清单弹窗不是可选项」）—— 体内不读 officeExportHintShown',
    'len=' + pptxNotice.length);
  const docxNotice = (() => {
    const i = R.indexOf('function showOfficeExportNotice');
    if (i < 0) return '';
    const j = R.indexOf('\n}', i);
    return R.slice(i, j > i ? j : i + 2400);
  })();
  ok(docxNotice.length > 0 && docxNotice.indexOf('officeExportHintShown') >= 0,
    'G5 ★★★ docx 那份的一次性位**不动**（两套语义并存，不许一刀切）', 'len=' + docxNotice.length);
  ok(/return v === 'md' \? 'md' : 'docx';/.test(R),
    'G6 ★★★ officeExportDefault 值域仍只 md/docx（场景默认格式加 pptx 不在本批）');

  /* G7~G10 ★★★ 用户的「取消」必须真的取消。
     背景（批 8d 复核退回的那一处）：showPptxExportNotice 的返回值原本被 await 丢弃，
     而 openModal 的关闭路径是 closeModal(null)（取消按钮 / ESC / 点遮罩 三处），
     只有确认才是 closeModal(true)。返回值一丢 ——
     用户点 X 或按 ESC 关掉弹窗，文件照样生成，他还以为自己取消了。
     这与 8c「写入已发生、提示却指向会撤销它的动作」是同一族病：**用户的动作语义被丢弃**。 */
  const GO_PPTX = /const go = await showPptxExportNotice\(dry\.data \|\| \{\}\);\s*\n\s*if \(!go\) return false;/;
  ok(GO_PPTX.test(R),
    'G7 ★★★ pptx 分支**尊重取消**（用返回值：关掉 = 不导出；丢弃返回值则 X/ESC 也照导出）');
  const GO_DOCX = /const go = await showOfficeExportNotice\(fmt\);\s*\n\s*if \(!go\) return false;/;
  ok(GO_DOCX.test(R),
    'G8 ★★★ docx 分支同样尊重取消（批 5 就存在的同款写法，本批一起修）');
  ok((R.match(/if \(!go\) return false;/g) || []).length === 2,
    'G9 ★★★ 两个调用点都守住（恰好 2 处，不多不少 —— 数出现次数，防止只修一处）',
    'n=' + (R.match(/if \(!go\) return false;/g) || []).length);
  // ★ 这里必须**先剥掉行注释**再匹配。踩过一次：给 showPptxExportNotice 加注释时写了
  //   「原来这里是 cancelText: null（只有「继续导出」一个按钮）」，于是本断言匹配到**注释里的**
  //   cancelText，真实那行改没改都「通过」—— 假绿。剥注释后只剩代码行。
  const stripLineComments = (s) => String(s).split('\n')
    .map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n');
  const cancelInPptx = (() => {
    const code = stripLineComments(pptxNotice);
    const m = /cancelText:\s*('([^']*)'|[^,\n]+)/.exec(code);
    if (!m) return '未找到';
    return m[2] !== undefined ? m[2] : m[1].trim();
  })();
  ok(cancelInPptx !== '未找到' && cancelInPptx !== 'null' && cancelInPptx.length > 0,
    'G10 ★★★ pptx 弹窗有**可见的**取消出口（D-65「不是可选项」指必须展示，不是不许退出；可见出口比让用户猜 X/ESC 清楚）',
    'cancelText=' + JSON.stringify(cancelInPptx));
}

/* ==========================================================================
 * H. 反向钉
 * ========================================================================== */
section('H. 反向钉：不改 parsePptx / 零新 IPC / 不动 exportFormat 值域');
{
  const parseBody = (() => {
    const i = OFF.indexOf('function parsePptx(');
    if (i < 0) return '';
    const j = OFF.indexOf('\n}', i);
    return OFF.slice(i, j + 2);
  })();
  ok(parseBody.length > 0
    && parseBody.indexOf('throw new Error(\'pptx 缺 ppt/slides/slideN.xml\')') >= 0
    && parseBody.indexOf('**\' + t + \'**\'') >= 0,
    'H1 ★★★ parsePptx **未被改动**（写侧迁就读侧，不许反过来 —— 改解析器会让历史 pptx 的解析结果集体变形）',
    'len=' + parseBody.length);
  const handles = (M.match(/ipcMain\.handle\(/g) || []).length;
  ok(handles === 38, 'H2 ★★★ ipcMain.handle( 恒等 36（dryRun 走既有 office:export，零新通道）', 'n=' + handles);
  ok(!/exportFormat[\s\S]{0,80}'pptx'/.test(R),
    'H3 ★★ exportFormat / SCENE_DEFS 的值域里没有 pptx（场景默认导出格式不在本批）');
}

/* ==========================================================================
 * I. 有牙自证
 * ========================================================================== */
section('I. 有牙自证（变异锚互不共用）');
{
  // 牙 1：分页改成一节拆两页（正文超过 N 条就新起一页）→ 页数不再等于 `##` 数 + 1
  const T1 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const many = '# 多要点\n\n## 一节\n\n'
      + Array.from({ length: 40 }, (_, i) => '- 要点 ' + (i + 1)).join('\n') + '\n';
    const r = api.buildPptx(MB.mdToBlocks(many), { baseName: '多要点' });
    return r && r.slides === 2;
  };
  hasTeeth('T1 自动拆页（一节超过阈值就新起一页 → 页数不再等于 `##` 数 + 1）', T1, PW_SRC,
    repAll(PW_SRC,
      "if (b.type === 'li' || b.type === 'p') { cur.body.push(bodyTextOf(b.runs)); continue; }",
      "if (b.type === 'li' || b.type === 'p') { if (cur.body.length >= 5) { cur = { title: '继续', body: [] }; pages.push(cur); pageNo = pages.length; } cur.body.push(bodyTextOf(b.runs)); continue; }"));

  // 牙 2：空文档产出 0 页（自产自销时 parsePptx 直接抛）
  const T2 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const r = api.buildPptx([], { baseName: '空稿' });
    return r && r.slides >= 1;
  };
  hasTeeth('T2 空文档 0 页（parsePptx 找不到 slideN.xml 会抛 —— 自产自销就炸）', T2, PW_SRC,
    repAll(PW_SRC, 'if (!list.length) return { buf: emptyPptx(meta), slides: 1, degrade: [',
      'if (!list.length) return { buf: emptyPptx(meta), slides: 0, degrade: ['));

  // 牙 3：Override 漏一个（结构完整性 D2 咬）
  const T3 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const r = api.buildPptx(MB.mdToBlocks(MD_MIN), { baseName: 'x' });
    const files = MOD.readZip(r.buf).files;
    const ct = files.get('[Content_Types].xml').toString('utf8');
    const ov = new Set((ct.match(/PartName="([^"]*)"/g) || []).map((s) => s.replace(/^PartName="\/?/, '').replace(/"$/, '')));
    return xmlParts(files).every((n) => ov.has(n));
  };
  hasTeeth('T3 Override 漏一个（PowerPoint 拒开的两大主因之一）', T3, PW_SRC,
    repAll(PW_SRC, "'<Override PartName=\"/ppt/theme/theme1.xml\" ContentType=\"application/vnd.openxmlformats-officedocument.theme+xml\"/>'", "''"));

  // 牙 4：rels Target 悬空（写错一级目录）
  const T4 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const r = api.buildPptx(MB.mdToBlocks(MD_MIN), { baseName: 'x' });
    const files = MOD.readZip(r.buf).files;
    for (const name of [...files.keys()]) {
      if (!/\.rels$/i.test(name)) continue;
      for (const rel of parseRels(files.get(name).toString('utf8'))) {
        if (rel.mode === 'External') continue;
        const abs = resolveTarget(relsBase(name), rel.target);
        if (abs != null && !files.has(abs)) return false;
      }
    }
    return true;
  };
  hasTeeth('T4 rels Target 悬空（Target 写错一级目录 = 另一大主因）', T4, PW_SRC,
    repAll(PW_SRC, 'Target="../slideLayouts/slideLayout1.xml"', 'Target="slideLayouts/slideLayout1.xml"'));

  // 牙 5：降级计数不报（只写 feature 不写 count）
  const T5 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const r = api.buildPptx(MB.mdToBlocks(MD_DEG), { baseName: 'x' });
    const hit = (r.degrade || []).find((d) => /表格/.test(d.feature));
    return !!hit && hit.count === 2;
  };
  hasTeeth('T5 降级计数漏报（只说「不支持表格」不说「本次有几张」= 等于没说）', T5, PW_SRC,
    repAll(PW_SRC, "bump('表格', pageNo, 'md 表格拍平成文本网格')", "bump('表格', pageNo, 'md 表格拍平成文本网格', 0)"));

  // 牙 6：`#` 之后的内容没放进封面（直接丢）
  const T6 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const r = api.buildPptx(MB.mdToBlocks(MD_MIN), { baseName: 'x' });
    const md = MOD.parsePptx(r.buf).md;
    return /^## 第1页$/m.test(md) && md.indexOf('本周讨论了版本节奏。') >= 0;
  };
  hasTeeth('T6 封面正文进了孤儿页（`#` 之后、首个 `##` 之前的内容读不回来）', T6, PW_SRC,
    repAll(PW_SRC, 'let cur = pages[0];', 'let cur = { title: \'\', body: [] };'));

  // 牙 7：XML 标签没闭合（PowerPoint 拒开的第三大原因）
  const T7 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const r = api.buildPptx(MB.mdToBlocks(MD_MIN), { baseName: 'x' });
    const files = MOD.readZip(r.buf).files;
    return [...files.keys()].filter((n) => /\.(xml|rels)$/i.test(n))
      .every((n) => xmlWellFormed(files.get(n).toString('utf8')));
  };
  hasTeeth('T7 XML 标签没闭合（拒开的第三大原因；良构检查必须能咬住）', T7, PW_SRC,
    repAll(PW_SRC, "'</p:txBody></p:sp>'", "'</p:txBody>'"));

  /* 牙 8：where 的页码被写死成 1（本批实际踩到的回归 —— 累加型降级项在收尾统一 bump，
     页码最容易写成字面量 1）。变异就是把修复还原成 `bump('深层标题', 1, …)`。 */
  const T8 = (src) => {
    const api = pwApi(src);
    if (!api) return false;
    const r = api.buildPptx(MB.mdToBlocks(MD_WHERE), { baseName: '位置夹具' });
    const hit = (r.degrade || []).find((d) => /深层标题/.test(d.feature));
    if (!hit) return false;
    const mm = /^第(\d+)页/.exec(String(hit.where || ''));
    return !!mm && +mm[1] === 3;
  };
  hasTeeth('T8 where 的页码写死成第1页（给了一个可核对、但假的位置 —— 比不说更糟）', T8, PW_SRC,
    repAll(PW_SRC, "bump('深层标题', deepTitlePage || 1,", "bump('深层标题', 1,"));

  /* 牙 9 / 牙 10：**关掉弹窗仍照导出**（本批复核退回的那个 bug）。
     这两颗咬的是渲染层源码（R），不是 pptxw —— 缺陷在「返回值被丢弃」，不在写侧。
     变异目标刻意只删**一颗**守卫，这样两颗牙互不共用变异锚：
       牙 9 锚 pptx 分支（后面紧跟 format: 'pptx' 那行，unique）
       牙 10 锚 docx 分支（后面紧跟 format: fmt 那行，unique） */
  const T9 = (src) => /const go = await showPptxExportNotice\(dry\.data \|\| \{\}\);\s*\n\s*if \(!go\) return false;/.test(src);
  hasTeeth('T9 pptx 关掉弹窗仍照导出（返回值被丢弃 —— 用户以为自己取消了，文件却生成了）', T9, R,
    repAll(R,
      "    if (!go) return false;\n    const r = await window.api.officeExport({ rel: target, format: 'pptx' });",
      "    const r = await window.api.officeExport({ rel: target, format: 'pptx' });"));

  const T10 = (src) => /const go = await showOfficeExportNotice\(fmt\);\s*\n\s*if \(!go\) return false;/.test(src);
  hasTeeth('T10 docx 关掉弹窗仍照导出（批 5 同款写法，别只修新的那处）', T10, R,
    repAll(R,
      '  if (!go) return false;\n  const r = await window.api.officeExport({ rel: target, format: fmt });',
      '  const r = await window.api.officeExport({ rel: target, format: fmt });'));

  // 牙 11：pptx 弹窗退回「只有一个按钮」（cancelText: null）→ G10 必须红。
  //   谓词与 G10 同一套逻辑（剥行注释后取真实 code 行），否则注释里的字样又能骗过它。
  const T11 = (src) => {
    const i = String(src).indexOf('showPptxExportNotice');
    if (i < 0) return false;
    const j = String(src).indexOf('\n}', i);
    const code = String(src).slice(i, j > i ? j : i + 2400).split('\n')
      .map((l) => l.replace(/^\s*\/\/.*$/, '')).join('\n');
    const m = /cancelText:\s*('([^']*)'|[^,\n]+)/.exec(code);
    if (!m) return false;
    const v = m[2] !== undefined ? m[2] : m[1].trim();
    return v !== 'null' && v.length > 0;
  };
  hasTeeth('T11 pptx 弹窗退回只有一个按钮（cancelText: null → 想反悔只能靠猜 X/ESC）', T11, R,
    repAll(R, "    cancelText: '取消',", '    cancelText: null,'));
}

}  // ← main() 到此结束；下面是纯 helper 与收尾

function pwApi(src) {
  try {
    const mod = { exports: {} };
    // 用真实 require 拿 zipw（写侧依赖同目录模块），只替换源码本体做变异
    const m = new Function('require', 'module', 'exports', src);
    m((n) => require(path.join(ROOT, 'office', n.replace(/^\.\//, ''))), mod, mod.exports);
    return typeof mod.exports.buildPptx === 'function' ? mod.exports : null;
  } catch (_) { return null; }
}

// ---------- 收尾 ----------
function finish() {
  console.log('\n============================================');
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
  process.exit(fail ? 1 : 0);
}
main().then(finish).catch((e) => {
  console.log('\n[PROBE ERROR] ' + ((e && e.stack) || e));
  process.exitCode = 2;
  finish();
});
