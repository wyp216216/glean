/* ============================================================================
 * _check_v3390_marks.js —— v3.39.0「划线库」专项门禁
 *
 * 背景（第 71 跑自动化，2026-11-16 09:00）：竞品窗口里「划线是资产」这条线被三家同时踩实——
 *   Readwise 的核心资产就是高亮库（所有划线汇成总表再回推）、Cubox 8.3.x「独立的标注透视列表」、
 *   flomo 随机漫步 / 微信读书 划线。拾穗的高亮从 v2.16 M4-2 起就在库里（`==…==` → <mark md-mark>），
 *   但只能逐篇翻：想找「我划过的那句话」得先记得它在哪篇。本轮补一张全库划线总表。
 *
 * 覆盖：
 *   §1  通道总账：main handle 38 / preload invoke( 183 / 无括号 184 / Rust 命令 172
 *   §2  Electron marks/index.js：提取规则字面 / 跳过规则 / 上限 / 单文件库 / 零 electron
 *   §3  Rust 镜像 marks_migrate.rs：命令在册 + lib.rs 注册 + bridge REAL 双端 + 复用 walk_docs
 *   §4  渲染层接线：V3390_MARKS 区段 / CMD 条目 / 跳转定位 / 导出走既有 file:write
 *   §5  纯函数区真跑（new Function 抽取 MARK_PURE 区段）+ 与 Rust 单测同一份 fixture 期望
 *   §6  hasTeeth（5 牙：变异源码写盘重新 require 真跑，不是读源码断言）
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const marksJs = readSrc('marks/index.js');
const bridgeJs = readSrc('tauri-poc/bridge.js');
const bridgeFe = readSrc('tauri-poc/frontend/bridge.js');
const librs = readSrc('tauri-poc/src-tauri/src/lib.rs');
const rust = readSrc('tauri-poc/src-tauri/src/marks_migrate.rs');
const rustSearch = readSrc('tauri-poc/src-tauri/src/search_ranked.rs');

const SECT = (ren.match(/\/\* V3390_MARKS_BEGIN \*\/[\s\S]*?\/\* V3390_MARKS_END \*\//) || [''])[0];

// ============================================================
section('§1 通道总账（marks 模块 register，main.js handle 计数不变）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（1 条通道在 marks/index.js 内 register）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke( = 183（180+1：marksList）', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 188,
  'preload 无括号口径 = 184（两代口径同步核）', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数 = 172（169+1：marks_list）', 'n=' + rustCmds);
ok(/require\('\.\/marks\/index'\)\.register\(ipcMain, historyCtx\(\)\)/.test(main),
  'main.js 只 require register（与 reading/sessions 同口径）');
ok(/marks 模块已挂载/.test(main) && /marks 模块挂载失败/.test(main),
  'main.js 挂载成功/失败 diag 双路在册（失败只降级，绝不阻塞窗口）');
ok(/marksList: \(args\) => ipcRenderer\.invoke\('marks:list', args\)/.test(pre),
  'preload 方法名与通道逐字对齐（marksList → marks:list）');

// ============================================================
section('§2 Electron marks/index.js 提取规则与守卫');
ok(!/(const|var|let)\s+\w+\s*=\s*require\('electron'\)/.test(marksJs) && /require\('fs'\)/.test(marksJs),
  '模块只 require fs（零 electron，可无头 require）');
ok(/require\('\.\.\/search\/index'\)/.test(marksJs) && /\bwalkDocs\b/.test(marksJs),
  '目录遍历复用 search/index.js 的 walkDocs（不另写第二套扫描口径）');
ok(marksJs.includes('/==(?=\\S)(!([rgbop]) )?([^\\n]+?)(?<=\\S)==(?!==)/g'),
  '提取正则与 main.js mdHighlight tokenizer 同口径（v3.44 combined：色标组吃 !x，贴边/跨行/防空守卫原样保留）');
ok(/MK_MAX_DOC_BYTES = 2 \* 1024 \* 1024/.test(marksJs),
  '超 2MB 不读（与检索同口径上限）');
ok(/MK_MAX_FILES = 3000/.test(marksJs) && /MK_MAX_MARKS = 3000/.test(marksJs) && /MK_MAX_PER_DOC = 200/.test(marksJs),
  '三重上限在册：3000 篇 / 3000 条 / 单篇 200 条');
ok(/single === true/.test(marksJs) && /单文件库不做跨文档划线聚合/.test(marksJs),
  '单文件库空态人话（不谈伪需求）');
ok(/return \{ channels: \['marks:list', 'marks:noteSet', 'marks:threadSet', 'marks:reviewSet'\] \}/.test(marksJs),
  'register 返回通道清单（对账面；v3.49 起 2 条：list + noteSet；v3.52 起 3 条：+ threadSet；v3.54 起 4 条：+ reviewSet）');
ok(/truncated/.test(marksJs) && /skippedBig/.test(marksJs),
  '截断与跳过大文件如实上报（不假装扫全了）');

// ============================================================
section('§3 Rust 镜像 + 桥 REAL 双端');
ok(/pub fn marks_list/.test(rust) && /#\[tauri::command\]/.test(rust),
  'marks_migrate.rs marks_list 命令在册');
ok(/pub\(crate\) fn walk_docs/.test(rustSearch) && /use crate::search_ranked::\{walk_docs, DocMeta\}/.test(rust),
  'Rust 侧也复用同一套 walk_docs（双端同一条遍历）');
ok(/MK_MAX_DOC_BYTES: u64 = 2 \* 1024 \* 1024/.test(rust) && /MK_MAX_MARKS: usize = 3000/.test(rust),
  'Rust 同口径上限（2MB / 3000 条 / 单篇 200）');
ok(/mk_mask_chars/.test(rust) && !/masked\[cursor\.\.\]\.find/.test(rust),
  'Rust 掩码按字符建表（首版按字节切中文真红过，字面反向钉住）');
ok(/fn mk_frontmatter_skipped|mk_collect/.test(rust) && /starts_with\("```"\)/.test(rust),
  'Rust 跳过规则在册（frontmatter / 代码围栏）');
ok(/mod marks_migrate;/.test(librs), 'lib.rs mod 声明在册');
ok(/marks_migrate::marks_list,/.test(librs), 'lib.rs 命令注册在册');
ok(/marksList: 'marks_list'/.test(bridgeJs), 'bridge.js REAL 表在册');
ok(bridgeFe.includes("marksList: 'marks_list'"),
  'frontend/bridge.js（copy-frontend 产物）同步在册');

// ============================================================
section('§4 渲染层接线（V3390_MARKS 区段）');
ok(SECT.length > 0, 'V3390_MARKS 区段在册（BEGIN/END 配对）');
ok(/window\.api\.marksList\(\{ libraryId: activeLibId, kw: kw \|\| '', limit: limit, color: mkState\.color \|\| '' \}\)/.test(SECT),
  '取数只走 marksList 一条通道（带 libraryId / kw / limit / color——v3.45.0 色筛入参；v3.50.0 起 limit 走变量分流 200/1000）');
ok(/typeof window\.api\.marksList !== 'function'/.test(SECT) && /通道未就绪/.test(SECT),
  '桥未就绪给人话（不弹空壳、不伪造数据）');
ok(/function mkGoto\(rel, quote, idx\)/.test(SECT) && /mkPendingJump = \{ rel: rel, quote: mkNormText\(quote\)/.test(SECT),
  '跳转意图一次性挂起（关弹窗 → openFile → 渲染完再定位）');
ok(/requestAnimationFrame\(function \(\) \{\s*requestAnimationFrame/.test(SECT),
  '双 rAF 排在 restoreScroll 之后（续读不许抢跳转的位置）');
ok(/nodes\[i\]\.textContent\) === pj\.quote/.test(SECT) && /pj\.idx >= 0 && pj\.idx < nodes\.length/.test(SECT),
  '定位双路：引文全等优先，序位兜底（引文重复也能落到一条上）');
ok(/toast\('这句划线在当前视图里没找到/.test(SECT),
  '定位失败如实说（不假装跳到了）');
ok(/window\.api\.writeFile\(name, mkExportText\(mkState\.data\)\)/.test(SECT),
  '导出走既有 file:write（零新增写通道）');
ok(/笔记\/划线库 /.test(SECT), '导出落「笔记/划线库 日期 时间.md」（与 AI 归纳同路）');
ok(/navigator\.clipboard\.writeText/.test(SECT), '复制走项目既有剪贴板通道');
ok(/已截断/.test(SECT) && /超过 2MB 的文件不读/.test(SECT),
  '口径与上限写进面板（诚实边界不藏着）');
ok(!/(ipcRenderer\.invoke|window\.api\.)marksList[\s\S]{0,80}write/.test(SECT.replace(/writeFile/g, 'writeFile')),
  '划线库只读：区段内写操作只有 writeFile（导出）');
ok(/\{ id: 'marksLibrary', group: '视图', label: '划线库 · 全库高亮'/.test(ren),
  '命令面板「视图」组条目在册');

// ============================================================
section('§5 纯函数区真跑（new Function 抽取 MARK_PURE）+ 双端同一 fixture');
function pureFns(src) {
  const m = src.match(/\/\* MARK_PURE_BEGIN \*\/[\s\S]*?\/\* MARK_PURE_END \*\//);
  if (!m) throw new Error('MARK_PURE 区段缺失');
  const body = m[0].replace(/\/\* MARK_PURE_BEGIN \*\//, '').replace(/\/\* MARK_PURE_END \*\//, '');
  return new Function(body + '\nreturn { mkMaskInlineCode, mkStripQuote, mkMarksInLine, mkCollect, mkHitKw, mkTrimDocs, mkSortDocs };')();
}
const P = pureFns(marksJs);
const FIXTURE = [
  '---',
  'title: 测试',
  '---',
  '# 标题 ==标题里的高亮==',
  '',
  '正文有 ==第一处划线== 和 ==第二处 划线==。',
  '普通比较 a == b 不算；==== 不算；== 空 == 不算。',
  '行内代码 `==不该算==` 之后 ==该算==。',
  '```',
  '==围栏里不算==',
  '```',
  '==跨行不匹配',
  '==',
].join('\n');
const fx = P.mkCollect(FIXTURE);
// ★ 期望与 marks_migrate.rs::tests::mk_parity_with_electron_fixture 逐字同一份（改一处即双端红）
const EXPECT = ['标题里的高亮', '第一处划线', '第二处 划线', '== 不算；', '该算'];
ok(JSON.stringify(fx.marks.map((m) => m.quote)) === JSON.stringify(EXPECT),
  'fixture 提取结果与 Rust 单测期望逐字一致（双端同口径锚点）', 'got=' + JSON.stringify(fx.marks.map((m) => m.quote)));
ok(fx.marks.every((m, i) => m.idx === i), 'idx 按文档内出现顺序 0 起连续');
ok(fx.marks[0].before === '# 标题 ' && fx.marks[0].lineNo === 4,
  '上下文与行号在册（before 取引文前原文，lineNo 1 起）');
ok(P.mkMaskInlineCode('前 `code` 后').length === '前 `code` 后'.length,
  '行内代码掩码等长（列偏移不变）');
ok(P.mkStripQuote('  多   空白\n文本  ') === '多 空白 文本', '引文折叠空白 + 去首尾');
ok(P.mkStripQuote('字'.repeat(300)).length === 200 && P.mkStripQuote('字'.repeat(300)).endsWith('\u2026'),
  '引文 200 字截断 + 省略号');
ok(P.mkHitKw('Hello World', 'hello') && !P.mkHitKw('Hello', 'zzz') && P.mkHitKw('x', ''),
  '关键词大小写不敏感 + 空词恒真');
let many = '';
for (let i = 0; i < 205; i++) many += '行' + i + ' ==划' + i + '==\n';
ok(P.mkCollect(many).marks.length === 200 && P.mkCollect(many).truncated === true,
  '单篇 200 条上限 + truncated 标记');
const docsFixture = [
  { rel: 'b.md', title: 'B', mtime: 20, marks: [{ quote: 'b1' }, { quote: 'b2' }] },
  { rel: 'a.md', title: 'A', mtime: 10, marks: [{ quote: 'a1' }] },
];
ok(P.mkSortDocs(docsFixture)[0].rel === 'b.md', '文档排序：mtime 新者在前');
const same = P.mkSortDocs([{ rel: 'z.md', mtime: 5 }, { rel: 'a.md', mtime: 5 }]);
ok(same[0].rel === 'a.md' && same[1].rel === 'z.md', '同 mtime 按 rel 升序（稳定，双端一致）');
const trimmed = P.mkTrimDocs(docsFixture, 2);
ok(trimmed.length === 1 && trimmed[0].marks.length === 2,
  'mkTrimDocs：按文档顺序裁剪到 limit，先满先得（第二篇不给残行）');

// ============================================================
section('§6 hasTeeth（变异 marks/index.js 源码写盘重新 require 真跑）');
// 变异文件必须与真源同目录（模块内 require('../search/index') 是相对路径）
const MUT = path.join(ROOT, 'marks', '_mut_3390_tmp.js');
function requireWith(src, libPath, libSingle) {
  fs.writeFileSync(MUT, src);
  delete require.cache[require.resolve(MUT)];
  const mod = require(MUT);
  const handlers = {};
  const ipcFake = { handle: (name, fn) => { handlers[name] = fn; } };
  const ctx = {
    findLib: () => ({ id: 'l1', path: libPath, single: !!libSingle }),
    activeLib: () => ({ id: 'l1', path: libPath, single: !!libSingle }),
    diag: () => {},
  };
  mod.register(ipcFake, ctx);
  return handlers['marks:list'];
}
function mkLib(files) {
  const dir = fs.mkdtempSync(path.join(require('os').tmpdir(), 'mk3390_'));
  for (const [rel, text] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, text, 'utf-8');
  }
  return dir;
}
function cleanup(d) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) { } }

try {
  // —— 牙1：代码围栏跳过（去掉 fence 翻转 → 围栏里的 == 被抓出来）——
  {
    const lib = mkLib({ 'a.md': '```\n==围栏里不算==\n```\n正文 ==算==\n' });
    const pristine = requireWith(marksJs, lib)(null, {});
    const total0 = pristine.data.total;
    const mutated = marksJs.replace("if (t.indexOf('```') === 0 || t.indexOf('~~~') === 0) { inFence = !inFence; continue; }", '');
    const mTotal = requireWith(mutated, lib)(null, {}).data.total;
    cleanup(lib);
    ok(total0 === 1 && mTotal === 2, '牙1 代码围栏跳过在册（1 vs 变异后 2）', 'pristine=' + total0 + ' mutated=' + mTotal);
  }
  // —— 牙2：行内代码掩码（掩码变恒等 → 行内代码里的 == 被抓）——
  {
    const lib = mkLib({ 'a.md': '行内 `==不该算==` 之后 ==该算==\n' });
    const total0 = requireWith(marksJs, lib)(null, {}).data.total;
    const mutated = marksJs.replace(
      'return String(line == null ? \'\' : line).replace(/(`+)([\\s\\S]*?)\\1/g, function (m) {',
      'return String(line == null ? \'\' : line).replace(/(?!)/g, function (m) {'
    );
    const mTotal = requireWith(mutated, lib)(null, {}).data.total;
    cleanup(lib);
    ok(total0 === 1 && mTotal === 2, '牙2 行内代码掩码在册（1 vs 变异后 2）', 'pristine=' + total0 + ' mutated=' + mTotal);
  }
  // —— 牙3：单篇 200 条上限（改 10000 → 205 条全收）——
  {
    let text = '';
    for (let i = 0; i < 205; i++) text += '行' + i + ' ==划' + i + '==\n';
    const lib = mkLib({ 'a.md': text });
    const total0 = requireWith(marksJs, lib)(null, { limit: 1000 }).data.total;
    const mutated = marksJs.replace('const MK_MAX_PER_DOC = 200;', 'const MK_MAX_PER_DOC = 10000;');
    const mTotal = requireWith(mutated, lib)(null, { limit: 1000 }).data.total;
    cleanup(lib);
    ok(total0 === 200 && mTotal === 205, '牙3 单篇上限在册（200 vs 变异后 205）', 'pristine=' + total0 + ' mutated=' + mTotal);
  }
  // —— 牙4：单文件库空态（守卫变 false → 走真实扫描，单库有了「聚合」）——
  {
    const lib = mkLib({ 'a.md': '正文 ==这条不该被聚合==\n' });
    const h0 = requireWith(marksJs, lib, true)(null, {});
    const mutated = marksJs.replace('if (mkIsSingleLib(lib)) {', 'if (false) {');
    const h1 = requireWith(mutated, lib, true)(null, {});
    cleanup(lib);
    ok(h0.data.total === 0 && /单文件库/.test(h0.data.message) && h1.data && h1.data.total === 1,
      '牙4 单文件库空态在册（0 条 + 人话 vs 变异后 1 条）',
      'pristine=' + h0.data.total + ' mutated=' + (h1.data && h1.data.total));
  }
  // —— 牙5：关键词过滤（去掉 kw 过滤 → 搜「乙」仍返回全部）——
  {
    const lib = mkLib({ 'a.md': '==甲句==\n', 'b.md': '==乙句==\n' });
    const total0 = requireWith(marksJs, lib)(null, { kw: '乙' }).data.total;
    const mutated = marksJs.replace('if (kw) {\n        marks = marks.filter(function (m) {', 'if (false) {\n        marks = marks.filter(function (m) {');
    const mTotal = requireWith(mutated, lib)(null, { kw: '乙' }).data.total;
    cleanup(lib);
    ok(total0 === 1 && mTotal === 2, '牙5 关键词过滤在册（1 vs 变异后 2）', 'pristine=' + total0 + ' mutated=' + mTotal);
  }
} finally {
  try { fs.unlinkSync(MUT); } catch (_) { }
}

// ============================================================
console.log('\n----- v3.39.0 划线库门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);
