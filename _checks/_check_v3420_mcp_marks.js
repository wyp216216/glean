/* ============================================================================
 * _check_v3420_mcp_marks.js —— v3.42.0「MCP 划线库」专项门禁
 *
 * 背景（第 74 跑自动化，2026-11-16 16:15）：v3.39.0 把全库 ==高亮== 聚成一张总表，
 *   v3.40.0 补随机回看、v3.41.0 补复习混排 —— 但这些能力**只在 GUI 里**。对外无头 MCP
 *   的 10 个工具里一条划线都拿不到（只能按文档读全文）。同时 Readwise WiseUp Vol.93 自曝
 *   了 MCP 面的真实工程问题：「listing a big library through MCP could return more text
 *   than an AI assistant could take in」——所以本轮不只是「把工具挂出去」，还要**限流**。
 *
 * 覆盖：
 *   §A 静态：双端工具集在册且逐字段同口径 / 分派接线 / 聚合零第二份实现 / token 纪律常量
 *   §B 真跑：临时库直驱 callTool（围栏与行内代码不算 / 关键词 / limit 截断 / 上下文开关 /
 *          单文件库与空库空态 / 超 2MB 跳过如实报）
 *   §C 纯函数逐字：marksListText 整段期望（与 tools_loop.rs 单测同一份 fixture）/ mkMcpLimit
 *   §D hasTeeth：5 牙（变异源码写临时文件重新 require 真跑，不是读源码断言）
 *
 * 纪律：纯 Node、不启 GUI、不联网；临时文件收尾清理；显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const os = require('os');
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

const GT = readSrc('tools/glean-tools.js');
const MS = readSrc('tauri-poc/src-tauri/src/mcp_server.rs');
const TL = readSrc('tauri-poc/src-tauri/src/tools_loop.rs');
const AIJS = readSrc('ai/index.js');
const main = readSrc('main.js');
const pre = readSrc('preload.js');
const MKS = readSrc('marks/index.js');

const gtMod = require(path.join(ROOT, 'tools', 'glean-tools.js'));

// ============================================================
section('§A 静态：双端工具集在册 + 分派接线 + 聚合零第二份 + token 纪律');

// A1：Electron toolDefs 11 只，marks_list schema 三参数（全可选）
(function a1() {
  let defs = null;
  try {
    defs = gtMod.createGleanTools({ activeLib: () => null, settings: null, diag: () => {} }).toolDefs();
  } catch (_) {}
  if (!defs) { ok(false, 'A1 toolDefs 装载失败'); return; }
  const m = defs.find((t) => t.name === 'marks_list');
  const props = (m && m.inputSchema && m.inputSchema.properties) || {};
  // v3.53 重基线：marks_list 原地长出 threads 参数（收藏线索出口，默认 false 只报条数）
  // v3.63.0 重基线：工具面 11 → 12（+unresolved_links）；marks_list 自身 schema 未变
  // v3.75.0 重基线：工具面 12 → 13（+orphan_docs）；marks_list 自身 schema 未变
  // v3.81.0 重基线：工具面 13 → 14（+backlinks）；marks_list 自身 schema 未变
  // v3.86.0 重基线：工具面 14 → 15（+append_section）；marks_list 自身 schema 未变
  ok(defs.length === 15 && !!m
    && Object.keys(props).join(',') === 'kw,limit,withContext,threads'
    && props.limit.type === 'number' && props.withContext.type === 'boolean'
    && props.threads.type === 'boolean'
    && !m.inputSchema.required,
    'A1 Electron toolDefs 15 只：marks_list 在册（kw/limit/withContext/threads 全可选）',
    defs.length + ' 只');
})();

// A2：Rust MCP_TOOLS_JSON 13 只，marks_list 不在末位（v3.63/v3.75/v3.81 依次后接），且与 Electron 逐字节同口径
(function a2() {
  const m = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(MS);
  if (!m) { ok(false, 'A2 MCP_TOOLS_JSON 提取失败'); return; }
  let rustTools;
  try { rustTools = JSON.parse('[' + m[1] + ']'); } catch (e) { ok(false, 'A2 解析失败: ' + e.message); return; }
  const names = rustTools.map((t) => t.name);
  const rm = rustTools.find((t) => t.name === 'marks_list');
  const em = gtMod.createGleanTools({ activeLib: () => null, settings: null, diag: () => {} })
    .toolDefs().find((t) => t.name === 'marks_list');
  ok(names.length === 14 && names[9] === 'marks_list' && names[10] === 'unresolved_links'
    && names[11] === 'orphan_docs' && names[12] === 'backlinks' && names[13] === 'append_section'
    && rm.description === em.description
    && JSON.stringify(rm.inputSchema) === JSON.stringify(em.inputSchema),
    'A2 Rust MCP 面 14 只：marks_list 描述与 inputSchema 与 Electron 逐字节相等（v3.63.0 unresolved_links / v3.75.0 orphan_docs / v3.81.0 backlinks / v3.86.0 append_section 依次后接）',
    names.length + ' 只');
})();

// A3：tools_loop 接线（映射 / 只读分派 / exec 复用聚合层，不做第二份扫描）
ok(TL.includes('"glean.marks_list" => Some("marks_list")')
  && TL.includes('"marks_list" => exec_marks_list(app, args),')
  && TL.includes('fn exec_marks_list')
  && TL.includes('crate::marks_migrate::marks_list(app.clone()')
  && !/fn mk_(collect|marks_in_line|strip_quote|mask_chars)\b/.test(TL.slice(TL.indexOf('fn exec_marks_list'), TL.indexOf('fn exec_marks_list') + 6000)),
  'A3 tools_loop 接线：映射 + 只读分派 + 聚合复用 marks_migrate（无第二套提取）');

// A4：Electron 侧同样零第二份 —— 正则/上限/过滤全走 marks 与 search 真源
ok(GT.includes("require('../marks/index')") && GT.includes('marksStore.mkCollect')
  && GT.includes('marksStore.mkSortDocs') && GT.includes('marksStore.mkTrimDocs')
  && GT.includes('marksStore.mkHitKw') && GT.includes('marksStore.CONST')
  && GT.includes("require('../search/index')") && GT.includes('searchStore.walkDocs')
  && !/\(\?<=\\S\)==/.test(GT)
  && /MK_MAX_DOC_BYTES = 2 \* 1024 \* 1024/.test(MKS),
  'A4 Electron 侧零第二份：提取/排序/裁剪/过滤全复用 marks/index.js（自造正则 = 假绿）');

// A5：token 纪律常量双端在册且同值
ok(/MK_MCP_LIMIT_DEFAULT = 40/.test(GT) && /MK_MCP_LIMIT_MAX = 200/.test(GT)
  && /const MK_MCP_LIMIT_DEFAULT: usize = 40;/.test(TL) && /const MK_MCP_LIMIT_MAX: usize = 200;/.test(TL),
  'A5 token 纪律常量：双端 默认 40 条 / 上限 200（GUI 面板是 200，MCP 面更紧）');

// A6：零新通道（marks_list 复用 marks:list 的聚合能力；本轮不碰 IPC / 不碰渲染层）
(function a6() {
  const handle = (main.match(/ipcMain\.handle\(/g) || []).length;
  const inv = (pre.match(/ipcRenderer\.invoke\(/g) || []).length;
  const invAll = (pre.match(/ipcRenderer\.invoke/g) || []).length;
  let rustAll = '';
  try {
    const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
    for (const f of fs.readdirSync(dir)) {
      if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
    }
  } catch (_) { rustAll = ''; }
  const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
  ok(handle === 38 && inv === 188 && invAll === 189 && rustCmds === 173,
    'A6 通道总账零漂移（handle 38 / invoke 188·189 / Rust 173）',
    'handle=' + handle + ' invoke=' + inv + '/' + invAll + ' rust=' + rustCmds);
})();

// A7：sideEffect 诚实（只读工具不进写档；不含 marks_list = 默认 read）
ok(/MCP_TOOL_SIDE_EFFECT\[t\.name\] \|\| 'read'/.test(AIJS)
  && !/marks_list:\s*'(write|danger)'/.test(AIJS),
  'A7 sideEffect 诚实：marks_list 未标 write/danger（只读工具不得进审批写档）');

// ============================================================
section('§B 真跑：临时库直驱 callTool 全链');

const tmpDirs = [];
function tmpLib(files) {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3420-lib-'));
  tmpDirs.push(lib);
  for (const f of files) {
    const abs = path.join(lib, f.rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, f.text, 'utf8');
    if (f.mtime) { try { fs.utimesSync(abs, f.mtime, f.mtime); } catch (_) {} }
  }
  return lib;
}
const gtFor = (lib) => gtMod.createGleanTools({ activeLib: () => lib, settings: null, diag: () => {} });
const text = (r) => (r && r.content && r.content[0] && r.content[0].text) || '';

const CH1 = '# 第一章\n正文有 ==第一处划线== 和 ==第二处==。\n'
  + '普通 a == b 不算\n```\n==围栏里不算==\n```\n行内 `==不该算==` 之后 ==该算==\n';

(function bGroup() {
  const lib = tmpLib([
    { rel: '书/第一章.md', text: CH1, mtime: new Date('2026-11-10T10:00:00') },
    { rel: 'b.md', text: '# B\n==另一句高亮==\n', mtime: new Date('2026-11-12T10:00:00') },
  ]);
  const gt = gtFor({ path: lib, id: 'gate-lib' });

  // B1 默认：4 条 / 2 篇 / 最近修改在前
  const t1 = text(gt.callTool('marks_list', {}));
  const iB = t1.indexOf('## b.md（1 条）');
  const iC = t1.indexOf('## 书/第一章.md（3 条）');
  ok(t1.indexOf('共 4 条划线') === 0 && iB > 0 && iC > iB,
    'B1 默认输出：4 条 / 两篇分组 / mtime 新的在前', JSON.stringify(t1.slice(0, 24)));
  ok(!/还有 \d+ 条未列出/.test(t1), 'B1b 默认（未超 limit）不得出现截断提示');

  // B2 围栏 / 行内代码 / `a == b` 不算（继承 marks 真源）
  ok(!t1.includes('围栏里不算') && !t1.includes('不该算') && t1.includes('- 该算')
    && !t1.includes('不算\n- 不算') && t1.indexOf('- 不算') < 0,
    'B2 围栏 / 行内代码 / 普通比较不算（与正文渲染同一条正则）');

  // B3 关键词过滤
  const t3 = text(gt.callTool('marks_list', { kw: '另一句' }));
  ok(t3.indexOf('共 1 条划线（关键词「另一句」）') === 0 && t3.includes('- 另一句高亮')
    && !t3.includes('第一处划线'), 'B3 关键词过滤（kw 只留命中的划线）', JSON.stringify(t3.slice(0, 20)));

  // B4 limit 截断必须如实交代
  const t4 = text(gt.callTool('marks_list', { limit: 1 }));
  ok(/（还有 3 条未列出 —— 用 kw 缩小范围，或调大 limit（上限 200））/.test(t4),
    'B4 limit 截断：如实给「还有几条未列出」+ 下一步（不许静默截断）');

  // B5 上下文开关（默认不带；整行就是这一句时不给空上下文行）
  ok(!t1.includes('↳') && !t1.includes('▸'), 'B5a 默认不带上下文（token 纪律）');
  const t5 = text(gt.callTool('marks_list', { withContext: true }));
  ok(t5.includes('  ↳ 正文有 ▸ 和 ') && !/↳ ▸/.test(t5),
    'B5b withContext=true 带前后文；前后皆空则不吐空上下文行');

  // B6 空态两态（单文件库 / 未选库）
  const gtSingle = gtFor({ path: lib, id: 'gate-lib', single: true });
  ok(text(gtSingle.callTool('marks_list', {})) === '单文件库不做跨文档划线聚合',
    'B6a 单文件库空态（不假装聚合）');
  const gtNone = gtMod.createGleanTools({ activeLib: () => null, settings: null, diag: () => {} });
  ok(text(gtNone.callTool('marks_list', {})) === '未选择文档库', 'B6b 未选库空态');

  // B7 空库人话
  const emptyLib = tmpLib([{ rel: 'a.md', text: '# 一片空白\n没有划线\n' }]);
  ok(text(gtFor({ path: emptyLib, id: 'e' }).callTool('marks_list', {}))
    === '（这个库里还没有划线 —— 正文里用 ==这样== 标出的句子会进划线库）',
    'B7 空库人话（告诉用户划线怎么写才会进库）');
})();

// B8 超 2MB 的文件不读，且如实计入
(function b8() {
  const big = '# 大文件\n' + ('填充文字'.repeat(200000)) + '\n==大文件里的划线==\n';
  const lib = tmpLib([
    { rel: 'a.md', text: '# A\n==小文件划线==\n' },
    { rel: 'big.md', text: big },
  ]);
  const t = text(gtFor({ path: lib, id: 'b8' }).callTool('marks_list', {}));
  ok(t.includes('- 小文件划线') && !t.includes('大文件里的划线')
    && t.includes('（1 个超过 2MB 的文件未扫描）'),
    'B8 超 2MB 跳过 + skippedBig 如实上报（不假装没划）');
})();

// ============================================================
section('§C 纯函数逐字：文案与限流（Rust 单测同一份 fixture）');

const FIX = {
  docs: [
    { rel: 'a.md', marks: [
      { quote: '第一处划线', before: '正文有 ', after: ' 和 ' },
      { quote: '第二处', before: ' 和 ', after: '。' },
    ] },
    { rel: 'b.md', marks: [{ quote: '另一句高亮', before: '', after: '' }] },
  ],
  matched: 3, shown: 3, truncated: false, skippedBig: 0, kw: '', withContext: false,
};
ok(gtMod.marksListText(FIX)
  === '共 3 条划线\n\n## a.md（2 条）\n- 第一处划线\n- 第二处\n\n## b.md（1 条）\n- 另一句高亮',
  'C1a 整段期望（plain）与 tools_loop.rs 单测同一份 fixture');
ok(gtMod.marksListText(Object.assign({}, FIX, { withContext: true }))
  === '共 3 条划线\n\n## a.md（2 条）\n- 第一处划线\n  ↳ 正文有 ▸ 和 \n- 第二处\n  ↳  和 ▸。\n\n## b.md（1 条）\n- 另一句高亮',
  'C1b 整段期望（withContext，空上下文行不出现）');
ok(gtMod.marksListText(Object.assign({}, FIX, { matched: 5, shown: 2, truncated: true, skippedBig: 1, kw: '第二' }))
  .indexOf('共 5 条划线（关键词「第二」）') === 0,
  'C1c 关键词头行');
ok(gtMod.mkMcpLimit(undefined) === 40 && gtMod.mkMcpLimit(0) === 40 && gtMod.mkMcpLimit(-3) === 40
  && gtMod.mkMcpLimit(99999) === 200 && gtMod.mkMcpLimit(5.5) === 6 && gtMod.mkMcpLimit(5.4) === 5,
  'C2 限流口径：缺省/非法 40 / 硬上限 200 / half-up 取整（与 Rust mk_mcp_limit 同语义）');

// ============================================================
section('§D hasTeeth（变异源码写临时文件重新 require 真跑）');

let mutSeq = 0;
const mutFiles = [];
function loadMut(src, lib) {
  const tmp = path.join(ROOT, 'tools', '_mut_tmp_v3420_' + (++mutSeq) + '.js');
  fs.writeFileSync(tmp, src);
  mutFiles.push(tmp);
  try {
    const mod = require(tmp);
    return { mod, gt: mod.createGleanTools({ activeLib: () => lib, settings: null, diag: () => {} }) };
  } catch (e) {
    return { err: e };
  }
}
function teeth(from, to, label, fn) {
  const mutated = GT.split(from).join(to);
  if (mutated === GT) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const before = fail; const heldFails = fails.length;
  try { fn(mutated); } catch (e) { ok(false, label + '：变异后装载抛错 ' + e.message); return; }
  if (fail > before) { fail = before; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

try {
  const lib = tmpLib([
    { rel: 'a.md', text: '# A\n==甲== 与 ==乙== 与 ==丙==\n', mtime: new Date('2026-11-12T10:00:00') },
    { rel: 'b.md', text: '# B\n==整行就是这一句==\n', mtime: new Date('2026-11-10T10:00:00') },
  ]);

  // 牙1：默认 limit 40 被改成 2 → 默认运行必须出现截断提示
  teeth('const MK_MCP_LIMIT_DEFAULT = 40;', 'const MK_MCP_LIMIT_DEFAULT = 2;',
    '牙1 默认 40 条限流在册（变异成 2 → 默认输出被截断）', (src) => {
      const L = loadMut(src, { path: lib, id: 'm1' });
      if (L.err) throw L.err;
      const t = text(L.gt.callTool('marks_list', {}));
      ok(!/还有 \d+ 条未列出/.test(t), '牙1-原断言：默认（未超 limit）不得出现截断提示');
    });

  // 牙2：上下文默认关 → 改成恒开
  teeth('const withContext = args.withContext === true;', 'const withContext = true;',
    '牙2 上下文默认关在册（变异恒开 → 默认输出出现 ↳）', (src) => {
      const L = loadMut(src, { path: lib, id: 'm2' });
      if (L.err) throw L.err;
      const t = text(L.gt.callTool('marks_list', {}));
      ok(!t.includes('↳') && !t.includes('▸'), '牙2-原断言：默认不带上下文（token 纪律）');
    });

  // 牙3：截断提示被短路
  teeth('if (matched > shown) {', 'if (matched > shown && false) {',
    '牙3 「还有几条未列出」在册（变异短路 → 静默截断）', (src) => {
      const L = loadMut(src, { path: lib, id: 'm3' });
      if (L.err) throw L.err;
      const t = text(L.gt.callTool('marks_list', { limit: 1 }));
      ok(/（还有 3 条未列出 —— 用 kw 缩小范围，或调大 limit（上限 200））/.test(t), '牙3-原断言：limit 截断必须如实交代未列条数');
    });

  // 牙4：单文件库守卫被摘掉
  teeth("if (lib.single === true) return textResult('单文件库不做跨文档划线聚合');",
    "if (false) return textResult('单文件库不做跨文档划线聚合');",
    '牙4 单文件库守卫在册（变异后单文件库也聚合）', (src) => {
      const L = loadMut(src, { path: lib, id: 'm4', single: true });
      if (L.err) throw L.err;
      const t = text(L.gt.callTool('marks_list', {}));
      ok(t === '单文件库不做跨文档划线聚合', '牙4-原断言：单文件库空态不假装聚合');
    });

  // 牙5：空上下文行守卫（前后皆空也会吐 `↳ ▸`）
  teeth('if (o.withContext && (before || after))', 'if (o.withContext)',
    '牙5 空上下文行不吐在册（变异后 b.md 出现 ↳ ▸）', (src) => {
      const L = loadMut(src, { path: lib, id: 'm5' });
      if (L.err) throw L.err;
      const t = text(L.gt.callTool('marks_list', { withContext: true }));
      ok(!/↳ ▸/.test(t), '牙5-原断言：前后皆空不吐空上下文行');
    });
} finally {
  for (const f of mutFiles) { try { fs.rmSync(f, { force: true }); } catch (_) {} }
  for (const d of tmpDirs) { try { fs.rmSync(d, { recursive: true, force: true }); } catch (_) {} }
}

// ============================================================
console.log('\n----- v3.42.0 MCP 划线库门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);
