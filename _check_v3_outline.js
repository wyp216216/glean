/* ============================================================================
 * _check_v3_outline.js —— v3.0.0 批 6a「创作内核 · 大纲四阶段 + 视图」专项门禁
 *                        （REQ-2208 / REQ-2209 / 基线 §5.4；F 段视图接线属 P-5 补建，无独立 REQ）
 *
 * ★ REQ 编号订正（批 6a 验收后由主理人核母表 1253-1271 行）：本批只做 §5.4 大纲 + §5.1 卷章文件规范，
 *   即 REQ-2208（大纲四阶段 + 落成：不覆盖 / 单向）+ REQ-2209（卷章文件规范：第1卷-X / 001-X.md，
 *   文件名前缀 = 顺序真源）。**REQ-2206 / 2207（关系图转换链 / 边分三层）与 REQ-2210（写作台三层）
 *   是批 6b 的 T-18 / T-20，本批一行未做** —— 旧注释写「2206~2210」会把这三条误记为已交付。
 *
 * 依据（基线 §5.4 原文）：
 *   · 四个阶段：① 一坨想法（什么都不管）② 开始分组（读出标题树）③ 落成（物化成文件）
 *     ④ 填充（显示字数与完稿态）
 *   · 不引入第二种语法：`#` 卷 / `##` 章 / `###` 小节（**不落成**）
 *   · 落成动作：读大纲 → 解析标题树 → 比对磁盘 → 已存在跳过并入清单 / 缺的建目录文件 / 写回大纲行尾追加
 *   · 三条铁律：R-05 绝不覆盖已有文件 / R-06 单向（改大纲不回头改正文）/ R-07 write 档走写侧模块
 *   · 大纲视图四态：计划 / 已落成 / 文件缺失 ⚠ / 未列入
 *   · 卷章文件规范：卷目录 `第1卷-少年游`（阿拉伯数字）· 章文件 `001-楔子.md`（三位零填充）
 *     ★ 顺序真源 = 文件名前缀；frontmatter order 只做冗余，冲突以文件名为准（R-08）
 *
 * 覆盖：
 *   A  解析（卷 / 章 / `###` 不落成 / 行号 / 无卷 loose / 空文本）
 *   B  文件规范（卷目录名 / 三位零填充 / 顺序真源 = 文件名前缀）
 *   C  落成计划（缺的建 / 已存在跳过并报数 / 写回追加标记 / 幂等）
 *   D  视图四态（planned / built / missing / 未列入）
 *   E  主进程写侧（register 范式 / 零 electron / 沙箱真 fs：真建真跳过真不覆盖 / 越界 403）
 *   F  视图接线（SCENE_VIEW_FALLBACK 不再回落 / renderOutline + renderCardwall / setView 显隐 / 卡片墙不新建索引）
 *   G  有牙自证（8 处）
 *
 * 纪律：纯 Node 可跑，解析器等纯函数全部沙箱 `new Function` 实跑（不起 Electron）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = __dirname;
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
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

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const RNC = codeOnly(R);

function region(B, E) {
  const i = R.indexOf(B), j = R.indexOf(E);
  return (i >= 0 && j > i) ? R.slice(i, j) : '';
}
const OL_REGION = region('/* V3_OUTLINE_BEGIN */', '/* V3_OUTLINE_END */');
const CW_REGION = region('/* V3_CARDWALL_BEGIN */', '/* V3_CARDWALL_END */');
const CW_TEXT = codeOnly(CW_REGION);

let OL = {};
try {
  OL = new Function(OL_REGION + '\nreturn { OUTLINE_FILE, OUTLINE_MARK, stripOutlineMark, outlineMarkOf,'
    + ' outlinePad3, volDirName, chapterFileName, chapterStem, chapterOrderOf, parseOutline,'
    + ' outlineStateOf, planOutline, unlistedInOutline };')();
} catch (e) { OL = { err: String(e && e.message) }; }

/* 通用 fixture：两卷四章 + 一节 + 若干自由行（§5.4 阶段② 的典型形态） */
function fx() {
  return [
    '# 第一卷 少年游',
    '',
    '一个少年从山里出来。',
    '',
    '## 楔子',
    '',
    '雪夜，他在山门跪了一夜。',
    '',
    '### 细节',
    '',
    '这段只是小节，不落成。',
    '',
    '## 入山',
    '',
    '他成了最末等的杂役。',
    '',
    '# 第二卷 江湖路',
    '',
    '## 出山',
    '',
    '第一次下山。',
    '',
    '## 遇袭',
    '',
    '半路被人截住。',
    '',
  ].join('\n');
}
const relsOf = (p) => ((p && Array.isArray(p.creates)) ? p.creates.map((c) => c.rel) : []);
const lineOf = (t, re) => String(t == null ? '' : t).split('\n').find((l) => re.test(l)) || '';

// ==========================================================================
section('A. 解析（`#` 卷 / `##` 章 / `###` 不落成 / 行号 / 无卷 loose）');
// ==========================================================================
{
  const o = (OL.parseOutline ? OL.parseOutline(fx()) : null) || {};
  const vols = Array.isArray(o.volumes) ? o.volumes : [];
  ok(vols.length === 2, 'A1 `#` 两级卷被解析出两卷（§5.4 不引入第二种语法）', 'n=' + vols.length);
  ok(vols[0] && vols[0].title === '第一卷 少年游' && vols[0].order === 1,
    'A2 卷 title 去标记取原文、order 按出现次序 1-based', JSON.stringify(vols[0] && { t: vols[0].title, o: vols[0].order }));
  ok(vols[0] && Array.isArray(vols[0].chapters) && vols[0].chapters.length === 2,
    'A3 第一卷下两章（`##` 才算章）', 'n=' + ((vols[0] && vols[0].chapters) || []).length);
  ok(vols[0] && vols[0].chapters && vols[0].chapters[0] && vols[0].chapters[0].order === 1
    && vols[1] && vols[1].chapters && vols[1].chapters[1] && vols[1].chapters[1].order === 2,
    'A4 章 order = **本卷内**次序（不跨卷累加，否则第二卷首章会变成 3）');
  const c0 = (vols[0] && vols[0].chapters && vols[0].chapters[0]) || {};
  ok(Array.isArray(c0.subheads) && c0.subheads.length === 1 && c0.subheads[0] && c0.subheads[0].title === '细节',
    'A5 ★ `###` 归小节（仅用于视图层级，**不落成**）', JSON.stringify(c0.subheads));
  ok(c0.line === 5, 'A6 章带 1-based 行号（写回要按行改，行号必须准）', 'line=' + c0.line);
  ok(/雪夜/.test(String(c0.body || '')),
    'A7 章 body = 标题之后到下一个标题之前的正文（落成时做「该章梗概」）',
    JSON.stringify(String(c0.body || '').slice(0, 20)));
  ok(!/细节/.test(String(c0.body || '')), 'A8 ★ body 不含小节标题行（小节是结构，不是梗概内容）');
  const e = (OL.parseOutline ? OL.parseOutline('') : null) || {};
  ok(Array.isArray(e.volumes) && e.volumes.length === 0, 'A9 空文本不崩、零卷（阶段①「一坨想法」就是零结构）');
  const l = (OL.parseOutline ? OL.parseOutline('# 卷甲\n\n## 甲\n\n## 乙\n') : null) || {};
  const lc = (l.volumes && l.volumes[0] && l.volumes[0].chapters) || [];
  ok(lc.length === 2 && lc.every((c) => String(c.body || '') === ''),
    'A10 只写标题不写梗概 → body 空串不崩（阶段② 常见形态）', JSON.stringify(lc.map((c) => String(c.body || ''))));
  const loose = (OL.parseOutline ? OL.parseOutline('## 游离章\n\n正文。\n') : null) || {};
  ok(Array.isArray(loose.loose) && loose.loose.length === 1 && Array.isArray(loose.volumes) && loose.volumes.length === 0,
    'A11 无卷的 `##` 归 loose 且**不冒充卷**（没有卷归属就不该往磁盘落目录）', 'loose=' + ((loose.loose || []).length));
}

// ==========================================================================
section('B. 卷章文件规范（顺序真源 = 文件名前缀）');
// ==========================================================================
{
  const vol = { order: 1, title: '少年游' };
  ok(OL.volDirName && OL.volDirName(vol) === '第1卷-少年游',
    'B1 卷目录 = `第1卷-少年游`（阿拉伯数字，排序稳）', String(OL.volDirName && OL.volDirName(vol)));
  ok(OL.chapterFileName && OL.chapterFileName({ order: 1, title: '楔子' }) === '001-楔子.md',
    'B2 章文件 = `001-楔子.md`（三位零填充）', String(OL.chapterFileName && OL.chapterFileName({ order: 1, title: '楔子' })));
  ok(OL.chapterFileName && OL.chapterFileName({ order: 12, title: '第十一章' }) === '012-第十一章.md',
    'B3 两位数也补齐三位（012），超过三位不截断',
    String(OL.chapterFileName && OL.chapterFileName({ order: 12, title: '第十一章' })));
  ok(OL.chapterOrderOf && OL.chapterOrderOf('001-楔子.md') === 1,
    'B4 ★ 顺序真源 = 文件名前缀（001- → 1）', String(OL.chapterOrderOf && OL.chapterOrderOf('001-楔子.md')));
  ok(OL.chapterOrderOf && OL.chapterOrderOf('010-某章.md') === 10,
    'B5 前缀两位数同样读出（010 → 10）', String(OL.chapterOrderOf && OL.chapterOrderOf('010-某章.md')));
  ok(OL.chapterOrderOf && OL.chapterOrderOf('散章.md') === Infinity,
    'B6 无前缀 → Infinity（排最后；R-08 顺序只能有一个真源，不猜 frontmatter order）',
    String(OL.chapterOrderOf && OL.chapterOrderOf('散章.md')));
  ok(/R-08/.test(OL_REGION) && /文件名前缀/.test(OL_REGION),
    'B7 ★ R-08 写进代码注释：顺序真源 = 文件名前缀，frontmatter order 只做冗余');
  const trio = ['010-c.md', '002-b.md', '001-a.md'].sort((x, y) => (OL.chapterOrderOf ? OL.chapterOrderOf(x) - OL.chapterOrderOf(y) : 0));
  ok(trio.join(',') === '001-a.md,002-b.md,010-c.md',
    'B8 按前缀排序 = 稳定卷内顺序（不依赖 mtime，不依赖 frontmatter）', trio.join(','));
}

// ==========================================================================
section('C. 落成计划（不覆盖 / 跳过报数 / 写回标记 / 幂等）');
// ==========================================================================
{
  const p1 = (OL.planOutline ? OL.planOutline(fx(), []) : null) || {};
  const rels1 = relsOf(p1);
  ok(rels1.length === 4, 'C1 两卷四章 → 四次 create（章才落成，卷只建目录，`###` 不落）', rels1.join(' | '));
  ok(rels1.indexOf('第1卷-少年游/001-楔子.md') >= 0 && rels1.indexOf('第2卷-江湖路/002-遇袭.md') >= 0,
    'C2 rel = 卷目录/章文件（章编号按本卷内次序）', rels1.join(' | '));
  const c = (p1.creates || []).find((x) => x.rel === '第1卷-少年游/001-楔子.md');
  ok(c && /^# 楔子/.test(String(c.content || '')),
    'C3 落成文件内容以 `# 章名` 开头（打开就是一章，不用再手写标题）', JSON.stringify(String(c && c.content).slice(0, 20)));
  ok(c && /雪夜/.test(String(c.content || '')), 'C4 章梗概被带进正文（内容 = 该章梗概）');
  ok(String(p1.writeBack || '').indexOf('## 楔子 → [[001-楔子]]') >= 0,
    'C5 ★ 写回大纲：标题行尾追加 `→ [[001-楔子]]`（§5.4 落成动作原文）', lineOf(p1.writeBack, /楔子/));
  ok(String(p1.writeBack || '').indexOf('### 细节') >= 0,
    'C6 ★ 写回只动章标题行，小节与自由行原样保留（不做整体重排）');

  const have = ['第1卷-少年游/001-楔子.md', '第1卷-少年游/002-入山.md'];
  const p2 = (OL.planOutline ? OL.planOutline(fx(), have) : null) || {};
  const rels2 = relsOf(p2);
  ok(rels2.length === 2, 'C7 ★★ R-05 已存在的章不再 create（四章只剩两章要建）', rels2.join(' | '));
  ok(Array.isArray(p2.skips) && p2.skips.length === 2,
    'C8 ★★ 跳过要**报数**（用户得知道「有 2 章早就在了」）', JSON.stringify(p2.skips));
  ok(String(p2.writeBack || '').indexOf('## 楔子 → [[001-楔子]]') >= 0,
    'C9 已落成的章在写回时也要补标记（老文件缺标记要能补齐）');
  const p3 = (OL.planOutline ? OL.planOutline(fx(), have.concat(rels2)) : null) || {};
  ok(relsOf(p3).length === 0 && (p3.skips || []).length === 4,
    'C10 ★★ 幂等：全落成后再点一次 → 零 create、四 skip（第二次点只报数不重复建）',
    'creates=' + relsOf(p3).length + ' skips=' + (p3.skips || []).length);
  const p4 = (OL.planOutline ? OL.planOutline(fx().replace('## 楔子', '## 楔子 → [[001-楔子]]'), []) : null) || {};
  ok(String(p4.writeBack || '').indexOf('→ [[001-楔子]] → [[') < 0,
    'C11 ★★ 已有标记不重复追加（幂等键就在标记本身）', lineOf(p4.writeBack, /楔子/));
}

// ==========================================================================
section('D. 大纲视图四态（计划 / 已落成 / 文件缺失 / 未列入）');
// ==========================================================================
{
  const o = (OL.parseOutline ? OL.parseOutline(fx()) : null) || { volumes: [] };
  const vols = o.volumes || [];
  const c0 = (vols[0] && vols[0].chapters && vols[0].chapters[0]) || {};
  const st = (ch, rels) => (OL.outlineStateOf ? OL.outlineStateOf(ch, vols, rels) : '(无实现)');

  ok(st(c0, ['第1卷-少年游/001-楔子.md']) === 'planned',
    'D1 态① 计划：有标题、**无落成标记** → 可落成（文件恰好在也不改判，落成时由 R-05 兜底跳过）',
    st(c0, ['第1卷-少年游/001-楔子.md']));

  const marked = fx().replace('## 楔子', '## 楔子 → [[001-楔子]]');
  const o2 = (OL.parseOutline ? OL.parseOutline(marked) : null) || { volumes: [] };
  const mch = (o2.volumes && o2.volumes[0] && o2.volumes[0].chapters && o2.volumes[0].chapters[0]) || {};
  const st2 = (rels) => (OL.outlineStateOf ? OL.outlineStateOf(mch, o2.volumes || [], rels) : '(无实现)');
  ok(st2(['第1卷-少年游/001-楔子.md']) === 'built',
    'D2 态② 已落成：有标记 + 文件在 → 可打开 / 取消', st2(['第1卷-少年游/001-楔子.md']));
  ok(st2([]) === 'missing',
    'D3 ★ 态③ 文件缺失 ⚠：有标记 + 文件不在（外部删了要接住，不能让用户以为「产品把我东西弄丢了」）', st2([]));
  ok(st2(['第1卷-少年游/001-楔子.md']) === 'built',
    'D4 同一张标记，文件回来后回到「已落成」（标记是记录、磁盘是事实）');

  const un = (OL.unlistedInOutline ? OL.unlistedInOutline(vols, ['第1卷-少年游/001-楔子.md', '第1卷-少年游/009-外传.md']) : []);
  ok(Array.isArray(un) && un.length === 1 && un[0] && un[0].rel === '第1卷-少年游/009-外传.md',
    'D5 ★ 态④ 未列入：文件在、大纲没提（外部新建的章要能被看见并「补写进大纲」）', JSON.stringify(un));
  ok(Array.isArray(un) && un.every((u) => String(u.rel).indexOf('大纲.md') < 0),
    'D6 未列入不把大纲自身算进去（自反误报）');
  ok(/missing/.test(OL_REGION) && /unlisted/.test(OL_REGION),
    'D7 四态字面落进代码（视图按值渲染，不在模板里堆 if 链）');
  ok(/⚠/.test(OL_REGION), 'D8 态③ 带 ⚠ 记号（§5.4 原文要求可见的警示）');
}

// ==========================================================================
section('E. 主进程写侧（novel:outlineBuild 真 fs 实跑）');
// ==========================================================================
let TMP = '';
async function eSection() {
  const NVSRC = readSrc(path.join('novel', 'index.js'));
  const NVNC = codeOnly(NVSRC);
  ok(/novel:outlineBuild/.test(NVNC), 'E1 写侧通道 novel:outlineBuild（R-07 write 档，落盘必经主进程）');
  ok(!/require\(\s*['"]electron['"]\s*\)/.test(NVNC), 'E2 模块内零 require(\'electron\')（ctx 注入，无头可测）');
  ok(/function register\(ipcMain, ctx\)/.test(NVNC), 'E3 register(ipcMain, ctx) 范式（与 cardMove 同模块同口径）');

  const handlers = {};
  TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-ol-'));
  const lib = { id: 'lib-ol', name: '创作库', path: path.join(TMP, 'lib') };
  fs.mkdirSync(lib.path, { recursive: true });
  fs.writeFileSync(path.join(lib.path, '大纲.md'), fx(), 'utf8');
  // 预置一章：已存在的章**绝不能被覆盖**（R-05 的对象）
  fs.mkdirSync(path.join(lib.path, '第1卷-少年游'), { recursive: true });
  fs.writeFileSync(path.join(lib.path, '第1卷-少年游', '001-楔子.md'), '用户自己写的楔子，不许动。\n', 'utf8');

  const ctx = {
    activeLib: () => lib,
    findLib: () => lib,
    safeJoin: (root, rel) => {
      const b = path.resolve(root);
      const f = path.resolve(b, rel || '');
      if (f !== b && !f.startsWith(b + path.sep)) throw new Error('路径越界，已拒绝');
      return f;
    },
    scheduleIndex: () => { },
    diag: () => { },
  };
  const NV = require(path.join(ROOT, 'novel', 'index.js'));
  NV.register({ handle: (c, f) => { handlers[c] = f; } }, ctx);
  ok(typeof handlers['novel:outlineBuild'] === 'function',
    'E4 novel:outlineBuild 已注册（通道在模块内，main.js handle 计数不变）');
  // 红态护栏：通道没注册时后续断言逐条失败而不是整段崩掉（红是「断言红」，不是「跑不起来」）
  const call = (a) => (typeof handlers['novel:outlineBuild'] === 'function'
    ? handlers['novel:outlineBuild'](null, a)
    : Promise.resolve({ ok: false, code: 'NO_CHANNEL', message: '通道未注册', data: null }));

  const p = (OL.planOutline ? OL.planOutline(fx(), ['第1卷-少年游/001-楔子.md']) : null) || { creates: [], skips: [], writeBack: '' };
  const r = await call({ outlineRel: '大纲.md', creates: p.creates, writeBack: p.writeBack });
  ok(r && r.ok === true, 'E5 落成通道返回成功',
    JSON.stringify(r && r.data && { c: (r.data.created || []).length, s: (r.data.skipped || []).length }));
  const created = (r && r.data && r.data.created) || [];
  const skipped = (r && r.data && r.data.skipped) || [];
  ok(created.length === 3 && skipped.length === 0,
    'E6 缺的三章真建了（预置那章在 plan 的 skips 里，不进 creates）', 'created=' + created.length);
  ok(fs.existsSync(path.join(lib.path, '第1卷-少年游', '002-入山.md'))
    && fs.existsSync(path.join(lib.path, '第2卷-江湖路', '001-出山.md')),
    'E7 ★ 真落盘且自动建卷目录（mkdir recursive，不要求用户先建目录）');
  ok(fs.readFileSync(path.join(lib.path, '第1卷-少年游', '001-楔子.md'), 'utf8') === '用户自己写的楔子，不许动。\n',
    'E8 ★★ R-05 已有文件一字未动（绝不覆盖）');
  const outlineNow = fs.readFileSync(path.join(lib.path, '大纲.md'), 'utf8');
  ok(outlineNow.indexOf('## 楔子 → [[001-楔子]]') >= 0 && outlineNow.indexOf('## 入山 → [[002-入山]]') >= 0,
    'E9 ★ 大纲被写回：标题行尾都带上了标记', outlineNow.split('\n').filter((l) => /\[\[/.test(l)).join(' / '));

  // 直接抛一条「已存在」的 create：必须走 skipped 而不是覆盖
  const before = fs.readFileSync(path.join(lib.path, '第1卷-少年游', '001-楔子.md'), 'utf8');
  const r2 = await call({
    outlineRel: '大纲.md', creates: [{ rel: '第1卷-少年游/001-楔子.md', content: '覆盖试试\n' }], writeBack: null,
  });
  ok(r2 && r2.ok === true && ((r2.data.skipped || []).length === 1) && (r2.data.created || []).length === 0,
    'E10 ★★ 已存在即跳过并计入 skipped（R-05 在通道层兜底，不靠调用方自觉）', JSON.stringify(r2 && r2.data));
  ok(fs.readFileSync(path.join(lib.path, '第1卷-少年游', '001-楔子.md'), 'utf8') === before,
    'E11 ★ 跳过时文件一字未动（不是"先写再报"）');
  ok(r2 && r2.data && Object.prototype.hasOwnProperty.call(r2.data, 'skipped'),
    'E12 响应带 skipped 报数字段（UI 要显示「跳过 N 章」）');

  const r3 = await call({ outlineRel: '../evil.md', creates: [], writeBack: 'x' });
  ok(r3 && r3.ok === false && Number(r3.code) === 403, 'E13 越界大纲路径 403', JSON.stringify({ code: r3 && r3.code }));
  const r4 = await call({
    outlineRel: '大纲.md', creates: [{ rel: '../../evil.md', content: 'x' }], writeBack: null,
  });
  ok(r4 && r4.ok === false && Number(r4.code) === 403,
    'E14 ★ 单条 create 的 rel 也逐个过 safeJoin（批量写不能成为越界后门）', JSON.stringify({ code: r4 && r4.code }));
}

// ==========================================================================
section('F. 视图接线（cardwall / outline 不再回落 list；卡片墙不新建索引）');
// ==========================================================================
{
  const fb = /const SCENE_VIEW_FALLBACK = \{([^}]*)\}/.exec(RNC);
  const fbStr = fb ? fb[1].replace(/\s/g, '') : '(未找到)';
  ok(fb && /cardwall:'cardwall'/.test(fbStr) && /outline:'outline'/.test(fbStr),
    'F1 ★ SCENE_VIEW_FALLBACK 四档直用（cardwall→cardwall / outline→outline，批 6 已建）', fbStr);
  ok(/function renderOutline\(/.test(RNC), 'F2 renderOutline() 已建（视图实渲染，不是只改映射）');
  ok(/function renderCardwall\(/.test(RNC), 'F3 renderCardwall() 已建');
  ok(/v === 'outline'/.test(RNC) && /v === 'cardwall'/.test(RNC),
    'F4 setView 里两档各有显隐分支（否则渲染进隐藏面板 = 白屏）');
  ok(/outline-pane/.test(H) && /cardwall-pane/.test(H),
    'F5 index.html 有 #outline-pane / #cardwall-pane（与 #tree/#list/#todo-pane 同级，.pane 显隐族）');
  ok(/outlinePaneEl|cardwallPaneEl/.test(RNC), 'F6 面板元素在渲染层有引用（显隐才有落点）');
  const bootLine = (/view = \[[^\]]*\]\.includes\(settings\.sidebarView\)/.exec(RNC) || [''])[0];
  ok(/'outline'/.test(bootLine) && /'cardwall'/.test(bootLine),
    'F7 启动恢复白名单含 outline / cardwall（重启回到该视图不被打回 tree）', bootLine);
  ok(/flatFiles/.test(CW_TEXT), 'F8 ★ 卡片墙数据源 = 现有索引（flatFiles），不新建索引不新起扫描');
  ok(!/listTree\(|searchFulltext\(/.test(CW_TEXT),
    'F9 ★★ 卡片墙不调 listTree / searchFulltext（不建第二数据源，否则每次切视图都全量扫盘）');
  ok(/renderOutline\(\)/.test(RNC), 'F10 大纲视图有渲染调用点（建了函数但没人调 = 死代码）');
  ok(/renderCardwall\(\)/.test(RNC), 'F11 卡片墙有渲染调用点');
  ok(/getSceneWorkbenchView/.test(RNC) && /setView\(getSceneWorkbenchView/.test(RNC.replace(/\s/g, '')),
    'F12 ★ 场景 workbenchView → setView 真接线（消费点，不是只留一个取值函数）');
}

// ==========================================================================
section('G. 有牙自证（变异必须翻红）');
// ==========================================================================
{
  const NVS = readSrc(path.join('novel', 'index.js'));

  hasTeeth('A5 `###` 也被当章落成（一章节变三文件）',
    (s) => {
      const fn = new Function(s + '\nreturn parseOutline;')();
      const o = fn('# 卷甲\n\n## 甲\n\n### 小节\n\n正文\n');
      const ch = (o.volumes[0] && o.volumes[0].chapters) || [];
      return ch.length === 1 && (ch[0].subheads || []).length === 1;
    },
    OL_REGION, repAll(OL_REGION, 'startsWith(OUTLINE_CHAP_HEAD)', "startsWith(OUTLINE_CHAP_HEAD) || ln.startsWith('### ')"));

  hasTeeth('B2 章文件不补三位（排序在 010 之后乱掉）',
    (s) => {
      const fn = new Function(s + '\nreturn chapterFileName;')();
      return fn({ order: 1, title: '楔子' }) === '001-楔子.md';
    },
    OL_REGION, repAll(OL_REGION, "padStart(3, '0')", "padStart(1, '0')"));

  hasTeeth('B4 顺序真源破（无前缀也给 0 排最前）',
    (s) => {
      const fn = new Function(s + '\nreturn chapterOrderOf;')();
      return fn('散章.md') === Infinity;
    },
    // ★ 锚必须落在真实表达式上：原文是 `return m ? Number(m[1]) : Infinity;`，
    //   只写 'return Infinity' 命不中（indexOf = -1）→ 变异体与原文逐字节相同 → 假牙。
    OL_REGION, repAll(OL_REGION, '? Number(m[1]) : Infinity', '? Number(m[1]) : 0'));

  hasTeeth('C7 已存在的章也 create（R-05 破，覆盖用户正文）',
    (s) => {
      const fn = new Function(s + '\nreturn planOutline;')();
      const p = fn('# 卷甲\n\n## 甲\n\n正文\n', ['第1卷-卷甲/001-甲.md']);
      return (p.creates || []).length === 0 && (p.skips || []).length === 1;
    },
    OL_REGION, repAll(OL_REGION, 'if (have[rel]) {', 'if (false) {'));

  hasTeeth('C5 写回不追加标记（落成完大纲还是原样，用户不知道落没落）',
    (s) => {
      const fn = new Function(s + '\nreturn planOutline;')();
      const p = fn('# 卷甲\n\n## 甲\n\n正文\n', []);
      return String(p.writeBack).indexOf('→ [[') >= 0;
    },
    OL_REGION, repAll(OL_REGION, "' → [['", "' [['"));

  // ★ 谓词里同时需要「解析器」和「判定函数」时，必须一次 new Function 把两个都 return 出来；
  //   分两次取必然漏一个 —— 上一版把 outlineStateOf 当 parseOutline 调，抛异常被 catch 成 pristine=false，
  //   牙就永远是红的（假牙的另一种死法：不是恒真，而是恒假）。
  hasTeeth('D3 文件缺失不区分（态③退化成已落成，用户看不见丢文件）',
    (s) => {
      const f = new Function(s + '\nreturn { parseOutline, outlineStateOf };')();
      const o = f.parseOutline('# 卷甲\n\n## 甲 → [[001-甲]]\n\n正文\n');
      const ch = (o.volumes[0] && o.volumes[0].chapters && o.volumes[0].chapters[0]) || {};
      return f.outlineStateOf(ch, o.volumes, []) === 'missing';
    },
    // ★ 锚落在三元表达式的分支上：原文是 `... ? 'built' : 'missing';`，写 `return 'missing'` 命不中。
    OL_REGION, repAll(OL_REGION, ": 'missing'", ": 'built'"));

  hasTeeth('D5 未列入不检测（外部新建的章永远看不见）',
    (s) => {
      const f = new Function(s + '\nreturn { parseOutline, unlistedInOutline };')();
      const o = f.parseOutline('# 卷甲\n\n## 甲\n\n正文\n');
      return f.unlistedInOutline(o.volumes, ['第1卷-卷甲/001-甲.md', '第1卷-卷甲/009-外传.md']).length === 1;
    },
    OL_REGION, repAll(OL_REGION, 'unlisted.push', 'void 0 && unlisted.push'));

  hasTeeth('E10 通道层不兜底覆盖（调用方忘了判就覆盖用户正文）',
    (s) => /fs\.existsSync\(abs\)\) \{[\s\S]{0,160}skipped\.push/.test(codeOnly(s)),
    NVS, repAll(NVS, 'if (fs.existsSync(abs)) {', 'if (false) {'));
}

// ==========================================================================
function finish() {
  try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (_) { }
  console.log('\n----------------------------------------');
  if (fail) console.log('FAILED(' + fail + '):\n  - ' + fails.join('\n  - '));
  console.log('TOTAL pass=' + pass + ' fail=' + fail);
  process.exit(fail ? 1 : 0);
}
eSection().then(finish).catch((e) => {
  fail++;
  fails.push('运行期异常：' + ((e && e.message) || String(e)));
  finish();
});
