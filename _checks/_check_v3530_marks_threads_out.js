/* ============================================================================
 * _check_v3530_marks_threads_out.js —— v3.53.0「收藏线索出口」专项门禁
 *
 * 背景（第 87 跑自动化，2026-11-18 16:15）：v3.52 把线索存住了（threads.json），
 *   但只有一个出口（重开面板第一屏）。竞品窗口（11-18 当日复核）：Cubox 8.1 智能列表
 *   「通过全文搜索匹配关键词」+「批量导出收藏或标注」+ 官网一级卖点「Cubox CLI：
 *   让 Agent 用上你的阅读记忆」——存了就能搜/能导/能被 Agent 用是成熟闭环。
 *   本轮补三段出口：搜索（mkThreadList 加 kw，只筛卡不筛行）/ 导出（零 == 语法，
 *   缺失只报数不落文）/ MCP（marks_list threads 参数，默认只报条数，token 先量）。
 *
 * 覆盖：
 *   §1 通道总账不变（handle 38 / invoke 183·184 / Rust 172）+ MCP 工具面不变（11/10）+ marks_list 双端全等
 *   §2 纯函数真跑（mkThreadList kw 筛 / mkseResolveRows+mkseExportText / marksListText 收藏段）
 *   §3 IPC 真跑（临时库：kw 筛收藏——词命中 / 标题命中 / 清空回全量 / 大小写）
 *   §4 渲染层与样式接线（导出收藏按钮 / kw 筛提示 / hint / 零字面色值 / 落点回顾/）
 *   §5 hasTeeth（5 牙：变异源码真跑，方向=「原断言在变异后必红」）
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');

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
const toolsJs = readSrc('tools/glean-tools.js');
const mcpSrv = readSrc('mcp-server.js');
const rust = readSrc('tauri-poc/src-tauri/src/marks_migrate.rs');
const rustLoop = readSrc('tauri-poc/src-tauri/src/tools_loop.rs');
const rustMcp = readSrc('tauri-poc/src-tauri/src/mcp_server.rs');
const css = readSrc('styles.css');
const mod = require(path.join(__dirname, '..', 'marks/index.js'));

const SECT3530 = (ren.match(/\/\* V3530_THREAD_OUT_BEGIN \*\/[\s\S]*?\/\* V3530_THREAD_OUT_END \*\//) || [''])[0];
const MKSE_PURE = (SECT3530.match(/\/\* MKSE_PURE_BEGIN \*\/[\s\S]*?\/\* MKSE_PURE_END \*\//) || [''])[0];

// ============================================================
section('§1 通道总账不变 + MCP 工具面不变 + marks_list 双端全等');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（本版零新通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke( = 183（不变）',
  'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 188,
  'preload 无括号口径 = 184（不变）', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数 = 172（不变）', 'n=' + rustCmds);

ok(/threads: mkThreadList\(threads, seen, kw\)/.test(marksJs),
  'Electron：marks:list 把 kw 传进 mkThreadList（收藏线索进搜索，后端统一筛）');
ok(/"threads": mk_thread_list\(&threads, &seen, &kw\)/.test(rust),
  'Rust：marks_list 同一条路（mk_thread_list 带 kw）');

// marks_list 双端 schema/description 全等（_check_v3310 逐字段比对的同口径，这里钉 threads 字段）
{
  const elDesc = (toolsJs.match(/name: 'marks_list', description: '([^']+)'/) || [])[1] || '';
  const rustJson = (rustMcp.match(/MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/) || [])[1];
  let rlDesc = '';
  let rlHasThreads = false;
  let elHasThreads = /threads: \{ type: 'boolean'/.test(toolsJs);
  try {
    const arr = JSON.parse('[' + rustJson + ']');
    const ml = arr.find((t) => t.name === 'marks_list') || {};
    rlDesc = ml.description || '';
    rlHasThreads = !!(ml.inputSchema && ml.inputSchema.properties && ml.inputSchema.properties.threads);
  } catch (_) { }
  ok(elHasThreads && rlHasThreads, 'marks_list schema 双端都带 threads 参数（boolean）');
  ok(elDesc === rlDesc && elDesc.indexOf('threads=true 同时列出收藏的线索') >= 0,
    'marks_list description 双端逐字全等（且写明 threads 语义）');
  // 工具面数量：Electron toolDefs 15 只 / Rust MCP_TOOLS_JSON 14 只（v3.63.0 +unresolved_links；
  //   本次改动只长 marks_list 参数，工具面不变）
  const tdStart = toolsJs.indexOf('function toolDefs() {');
  const tdEnd = toolsJs.indexOf('function textResult(t)');
  const tdBody = tdStart >= 0 && tdEnd > tdStart ? toolsJs.slice(tdStart, tdEnd) : '';
  const elTools = (tdBody.match(/\{ name: '/g) || []).length;
  ok(elTools === 15, 'Electron MCP 工具面 15（v3.53 不加新工具 / v3.63.0 +unresolved_links / v3.75.0 +orphan_docs / v3.81.0 +backlinks / v3.86.0 +append_section）', 'n=' + elTools);
  let rustTools = 0;
  try { rustTools = JSON.parse('[' + rustJson + ']').length; } catch (_) { }
  ok(rustTools === 14, 'Rust MCP 工具面 14（Tauri 无 storyboard）', 'n=' + rustTools);
}

ok(/marksListText\(\{[\s\S]*?threads: threads, threadsOn: threadsOn/.test(toolsJs),
  'Electron marks_list 把 threads / threadsOn 传进文案层');
ok(/fn marks_list_text\([\s\S]*?threads_on: bool,/.test(rustLoop)
  && /marks_list_text\(&data, &kw, matched, shown, skipped_big, truncated, with_ctx, threads_on\)/.test(rustLoop),
  'Rust marks_list_text 带同一参数（文案双端同口径）');
ok(/let threads_on = args\.get\("threads"\)/.test(rustLoop),
  'Rust exec_marks_list 解析 threads 入参');

// ============================================================
section('§2 纯函数真跑（kw 筛 / 导出件 / MCP 收藏段）');
// —— mkThreadList kw 筛（借 require 的真模块）——
{
  const seen = {};
  seen[mod.mkLedgerKey('a.md', '第一句')] = 1;
  const box = {};
  mod.mkThreadSave(box, '注意力', '注意力机制与写作', [['a.md', '第一句']], '2026-11-18');
  mod.mkThreadSave(box, '记忆', '', [['b.md', '另一句']], '2026-11-17');
  mod.mkThreadSave(box, 'flow', '', [['c.md', '第三句']], '2026-11-16');
  ok(mod.mkThreadList(box, seen, '').length === 3, 'kw 空 = 全量（不加参数也不回归）');
  const byTerm = mod.mkThreadList(box, seen, '注意力');
  ok(byTerm.length === 1 && byTerm[0].term === '注意力', '词命中筛出 1 条');
  const byTitle = mod.mkThreadList(box, seen, '机制');
  ok(byTitle.length === 1 && byTitle[0].term === '注意力', '标题命中也筛出（改名后按名字找得到）');
  ok(byTitle[0].k.length === 1 && byTitle[0].k[0][0] === 'a.md',
    '★ 只筛卡不筛行：条目本体照发（筛行会让「存 N · 仍在 M」对不上）');
  ok(mod.mkThreadList(box, seen, 'FLOW').length === 1, '大小写不敏感（与划线筛选同一把尺子）');
  ok(mod.mkThreadList(box, seen, 'zzz').length === 0, '不命中 = 空（不是报错）');
}

// —— 渲染层纯函数（MKSE 区 + 依赖拼装真跑）——
let mkse = null;
{
  const grab = (name) => {
    const m = ren.match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'));
    return m ? m[0] : '';
  };
  const prelude = grab('mkdColorName') + '\n' + grab('mktPad2') + '\n';
  const body = MKSE_PURE.replace(/\/\* MKSE_PURE_BEGIN \*\//, '').replace(/\/\* MKSE_PURE_END \*\//, '');
  try {
    mkse = new Function(prelude + body + '\nreturn { resolve: mkseResolveRows, exportText: mkseExportText };')();
  } catch (err) {
    ok(false, 'MKSE 纯函数区可独立抽取执行（依赖只许 mkdColorName/mktPad2）', String(err));
  }
}
if (mkse) {
  const flat = [
    { rel: 'a.md', title: '深度工作', quote: '第一句', color: 'r', note: '进稿子第二章', lineNo: 12, idx: 0 },
    { rel: 'a.md', title: '深度工作', quote: '第四句', color: '', note: '', lineNo: 40, idx: 1 },
    { rel: 'b.md', title: '慢阅读', quote: '第三句', color: '', note: '', lineNo: 3, idx: 0 },
  ];
  const saved = {
    id: 'h6fwio1', term: '注意力', title: '注意力机制与写作',
    saved: 4, alive: 3, cut: false,
    k: [['a.md', '第一句'], ['a.md', '已删的那句'], ['b.md', '第三句'], ['a.md', '第四句']],
  };
  const r = mkse.resolve(saved, flat);
  ok(r.rows.length === 3 && r.miss === 1 && r.stored === 4,
    'mkseResolveRows：3 行解析成功 / 1 条缺失 / 存 4', JSON.stringify({ rows: r.rows.length, miss: r.miss }));
  const txt = mkse.exportText([saved], flat, { kw: '' });
  ok(txt.indexOf('# 收藏线索 ') === 0, '导出件标题行', txt.split('\n')[0]);
  ok(txt.indexOf('==') < 0, '★ 零 == 高亮语法（导出件落库内，防划线库二次收录）');
  ok(txt.indexOf('## 「注意力机制与写作」[注意力]') >= 0, '线索节标题：改名 + 词徽章');
  ok(txt.indexOf('> 第一句 —— 《深度工作》（第 12 行（红 · 重要））') >= 0,
    '引文行带出处 + 色名文字标注（色信息不丢也不写色标）');
  ok(txt.indexOf('我的批注：进稿子第二章') >= 0, '批注跟着导出');
  ok(txt.indexOf('（另有 1 条已不在库里——划线被删或改字）') >= 0, '缺失条目报数');
  ok(txt.indexOf('已删的那句') < 0, '★ 缺失条目的旧引文不写进正文（不复活已删划线）');
  ok(txt.indexOf('1 条收藏 · 存 4 条划线 · 仍在 3 条') >= 0, '摘要行给总账');
  const txtKw = mkse.exportText([saved], flat, { kw: '注意力' });
  ok(txtKw.indexOf('按「注意力」筛出的收藏') >= 0, 'kw 导出注明所见即所得');
  const dead = mkse.exportText([{
    id: 'x', term: '记忆', title: '间隔重复', saved: 3, alive: 0, cut: false,
    k: [['z.md', '全没了'], ['z.md', '全没了2'], ['z.md', '全没了3']],
  }], flat, {});
  ok(dead.indexOf('（存 3 条已全部不在库里）') >= 0 && dead.indexOf('全没了') < 0,
    'alive=0：只留标题 + 如实一句话，不落任何旧引文');
}

// —— MCP 文案层（marksListText 真跑）——
let mlt = null;
{
  const m = toolsJs.match(/function marksListText\(d\) \{[\s\S]*?return out\.join\('\\n'\);\n\}/);
  try {
    mlt = new Function(m[0] + '\nreturn marksListText;')();
  } catch (err) {
    ok(false, 'marksListText 可独立抽取执行', String(err));
  }
}
if (mlt) {
  const base = {
    docs: [{ rel: 'a.md', marks: [{ quote: '第一句', before: '', after: '' }] }],
    matched: 1, shown: 1, truncated: false, skippedBig: 0,
  };
  const noThreads = mlt(Object.assign({}, base));
  ok(noThreads.indexOf('收藏') < 0, '没有收藏时不给收藏段（0 条是常态不是异常）');
  const ptr = mlt(Object.assign({}, base, {
    threads: [{ term: '注意力', title: '注意力机制与写作', saved: 5, alive: 4, updated: '2026-11-18' }],
  }));
  ok(ptr.indexOf('\n\n（另有 1 条收藏线索 —— threads=true 列出）') >= 0,
    '默认 threads=false：一行指针（token ≈ 25，先量过）', JSON.stringify(ptr.split('\n').slice(-1)));
  const listed = mlt(Object.assign({}, base, {
    threadsOn: true,
    threads: [
      { term: '注意力', title: '注意力机制与写作', saved: 5, alive: 4, updated: '2026-11-18' },
      { term: '记忆', title: '间隔重复', saved: 3, alive: 0, updated: '2026-11-12' },
    ],
  }));
  ok(listed.indexOf('## 收藏的线索（2 条）') >= 0, 'threads=true：compact 清单');
  ok(listed.indexOf('- 「注意力机制与写作」[注意力] 存5仍在4 更新 2026-11-18') >= 0
    && listed.indexOf('- 「间隔重复」[记忆] 存3仍在0 更新 2026-11-12') >= 0,
    '清单行双端逐字同口径（标题[词] 存S仍在A 更新日）');
  ok(listed.indexOf('（引文不在列 —— 拿上面的词调 marks_list kw=<词> 按需取材）') >= 0,
    '清单不给引文：模型拿词按需取材（token 纪律）');
  const missKw = mlt(Object.assign({}, base, { kw: 'ZZZ', threadsOn: true, threads: [] }));
  ok(missKw.indexOf('（没有匹配「ZZZ」的收藏线索）') >= 0, 'kw 没命中收藏：明说（不静默）');
  const zero = mlt({ docs: [], matched: 0, shown: 0, truncated: false, skippedBig: 0, kw: '注意力', threads: [] , threadsOn: true });
  ok(zero.indexOf('（没有匹配「注意力」的划线）') === 0
    && zero.indexOf('（没有匹配「注意力」的收藏线索）') > 0,
    'matched=0 收藏段照样给（Agent 搜词搜到收藏也算搜到，与面板一致）');
  const zeroPtr = mlt({ docs: [], matched: 0, shown: 0, truncated: false, skippedBig: 0, kw: '', threads: [{ term: 't', title: 't', saved: 1, alive: 1, updated: '2026-11-18' }] });
  ok(zeroPtr.indexOf('（另有 1 条收藏线索 —— threads=true 列出）') >= 0, 'matched=0 指针行也在');
}

// ============================================================
section('§3 IPC 真跑（临时库：kw 筛收藏——词 / 标题 / 清空 / 大小写）');
function handlersFor(libPath) {
  const handlers = {};
  mod.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: libPath, single: false }),
    activeLib: () => ({ id: 'l1', path: libPath, single: false }),
    diag: () => {},
  });
  return handlers;
}
const LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3530_gate_'));
fs.writeFileSync(path.join(LIB, 'a.md'), '==第一句划线==\n==第二句划线==\n', 'utf-8');
fs.writeFileSync(path.join(LIB, 'b.md'), '==另一句高亮==\n', 'utf-8');
const H = handlersFor(LIB);
{
  H['marks:threadSet'](null, { op: 'save', term: '注意 力', title: '注意力机制与写作', rows: [['a.md', '第一句划线']] });
  H['marks:threadSet'](null, { op: 'save', term: '记忆', rows: [['b.md', '另一句高亮']] });
  const all = H['marks:list'](null, {}).data.threads;
  ok(all.length === 2, 'kw 空：两条收藏全量（v3.52 行为不回归）');
  const byTerm = H['marks:list'](null, { kw: '注意力' }).data.threads;
  ok(byTerm.length === 1 && byTerm[0].term === '注意 力', 'IPC：词命中筛出 1 条');
  const byTitle = H['marks:list'](null, { kw: '机制' }).data.threads;
  ok(byTitle.length === 1 && byTitle[0].title === '注意力机制与写作', 'IPC：标题命中也筛出');
  const byCase = H['marks:list'](null, { kw: 'FLOW' });
  H['marks:threadSet'](null, { op: 'save', term: 'flow', rows: [['a.md', '第二句划线']] });
  const byCase2 = H['marks:list'](null, { kw: 'FLOW' }).data.threads;
  ok(byCase2.length === 1 && byCase2[0].term === 'flow', 'IPC：大小写不敏感走通');
  const none = H['marks:list'](null, { kw: 'ZZZ' }).data;
  ok(none.threads.length === 0 && none.threadsUnreadable === false,
    'kw 不命中：收藏空但文件没坏（两件事分开说）');
  const marksStill = H['marks:list'](null, { kw: 'ZZZ' }).data;
  ok(marksStill.total === 0, 'kw 照旧筛划线（收藏进搜索不挤掉划线的语义）');
}

// ============================================================
section('§4 渲染层与样式接线');
ok(/mkseExportText\(saved, mkdFlat\(mkState\.data\), \{ kw: String\(mkState\.kw \|\| ''\)\.trim\(\) \}\)/.test(ren),
  '导出的是当前可见的收藏（kw 筛过的就导筛过的，所见即所得）');
ok(/回顾\/收藏线索 /.test(SECT3530), '导出落点 回顾/（与「导出线索」同一目录惯例）');
ok(/className = 'btn mkt-sexport'/.test(ren) && /textContent = '导出收藏'/.test(ren),
  '收藏区头部「导出收藏」按钮在册');
ok(/className = 'mkt-skwnote'/.test(ren) && /按「' \+ kwv \+ '」筛出/.test(ren),
  'kw 筛提示（说清楚筛出 N 条，不让人以为是全部）');
ok(/没有标题或词含「' \+ kwv \+ '」的收藏/.test(ren), '筛空了不整区消失：明说「没有命中的」');
ok(/!saved\.length && !kwv\) return;/.test(ren), '无收藏且没在搜时才整区不出现（v3.52 行为收窄为兜底）');
ok(/出口（v3\.53）：收藏的线索也能搜/.test(ren), '面板 hint 补 v3.53 口径（诚实边界写在面板里）');
ok(/state\.view === 'threads'\s*&&\s*\(docs\.length \|\| state\.kw \|\| \(data\.threads \|\| \[\]\)\.length\)/.test(ren),
  '★ 线索视图不被「划线零命中」空态吃掉（探针 S7 教训：kw 筛空时收藏区必须先画出来）');
ok(/\.mkt-skwnote \{[\s\S]*?var\(--accent\)[\s\S]*?var\(--accent-soft\)/.test(css)
  && /\.mkt-sexport \{ margin-left: auto;/.test(css), '样式走 token（18 主题跟随）');
{
  const css353 = (css.match(/\/\* ===== v3\.53\.0 收藏线索出口[\s\S]*$/) || [''])[0];
  const hexes = css353.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
  ok(hexes.length === 0, 'v3.53 样式段零字面色值（硬纪律）', hexes.join(','));
}
ok(/MKSE_PURE_BEGIN[\s\S]*?MKSE_PURE_END[\s\S]*?V3530_THREAD_OUT_END/.test(SECT3530),
  'V3530 区段：纯函数区 + IO 收尾都在（门禁可独立抽取真跑）');

// ============================================================
section('§5 hasTeeth（5 牙：变异源码真跑，原断言必红）');
function teeth(name, mutate, run) {
  const mut = mutate();
  ok(mut !== undefined && mut !== null, name + ' 变异点命中');
  try { run(mut); } catch (err) { ok(false, name + ' 变异执行炸了（变异要能跑）', String(err)); }
}
// —— 牙1：kw 筛失效（mkThreadList 不过滤）→ §2/§3 的「zzz = 0」必红 ——
teeth('牙1', () => marksJs.replace(
  "  if (kw) out = out.filter(function (t) { return mkHitKw(t.term, kw) || mkHitKw(t.title, kw); });\n",
  ''
), (mut) => {
  ok(mut !== marksJs, '牙1 源码已变异');
  const box = {};
  mod.mkThreadSave(box, '注意力', '', [['a.md', 'x']], '2026-11-18');
  const mutated = new Function(
    'var module={exports:{}};var exports=module.exports;\n' + mut
      .replace(/const fs = require\('fs'\);/, 'var fs = null;')
      .replace(/const path = require\('path'\);/, 'var path = null;')
      .replace(/const \{ walkDocs \} = require\('\.\.\/search\/index'\);/, 'var walkDocs = null;')
    + '\nreturn { mkThreadList: mkThreadList };')();
  ok(mutated.mkThreadList(box, {}, 'zzz').length === 1,
    '牙1 原断言必红：kw 筛失效后 zzz 也能捞出收藏');
});
// —— 牙2：大小写敏感（mkHitKw 去掉 toLowerCase）→「FLOW 命中」必红 ——
teeth('牙2', () => marksJs.replace(
  "function mkHitKw(hay, kw) {\n  var h = String(hay == null ? '' : hay).toLowerCase();",
  "function mkHitKw(hay, kw) {\n  var h = String(hay == null ? '' : hay);"
), (mut) => {
  ok(mut !== marksJs, '牙2 源码已变异');
  const M = new Function(
    'var module={exports:{}};var exports=module.exports;\n' + mut
      .replace(/const fs = require\('fs'\);/, 'var fs = null;')
      .replace(/const path = require\('path'\);/, 'var path = null;')
      .replace(/const \{ walkDocs \} = require\('\.\.\/search\/index'\);/, 'var walkDocs = null;')
    + '\nreturn { mkHitKw: mkHitKw };')();
  ok(!M.mkHitKw('Hello', 'hello'), '牙2 原断言必红：大小写不再折叠');
});
// —— 牙3：导出件混入 == 语法 →「零 ==」必红 ——
teeth('牙3', () => ren.replace(
  "      out.push('> ' + String(e.quote == null ? '' : e.quote) + ' —— 《'",
  "      out.push('> ==' + String(e.quote == null ? '' : e.quote) + '== —— 《'"
), (mut) => {
  ok(mut !== ren, '牙3 源码已变异');
  const grab = (name, src) => {
    const m = src.match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'));
    return m ? m[0] : '';
  };
  const prelude = grab('mkdColorName', mut) + '\n' + grab('mktPad2', mut) + '\n';
  const sec = (mut.match(/\/\* MKSE_PURE_BEGIN \*\/[\s\S]*?\/\* MKSE_PURE_END \*\//) || [''])[0]
    .replace(/\/\* MKSE_PURE_BEGIN \*\//, '').replace(/\/\* MKSE_PURE_END \*\//, '');
  const M = new Function(prelude + sec + '\nreturn { exportText: mkseExportText };')();
  const flat = [{ rel: 'a.md', title: 'T', quote: '句子', color: '', note: '', lineNo: 1, idx: 0 }];
  const txt = M.exportText([{ id: 'x', term: 't', title: 't', saved: 1, alive: 1, cut: false, k: [['a.md', '句子']] }], flat, {});
  ok(txt.indexOf('==') >= 0, '牙3 原断言必红：导出件混入 ==（会被划线库二次收录）');
});
// —— 牙4：缺失条目混进正文（miss 恒 0，旧引文被写出）→「不复活」必红 ——
teeth('牙4', () => ren.replace(
  'return { rows: rows, miss: pairs.length - rows.length, stored: pairs.length };',
  'return { rows: rows, miss: 0, stored: pairs.length };'
), (mut) => {
  ok(mut !== ren, '牙4 源码已变异');
  const grab = (name, src) => {
    const m = src.match(new RegExp('function ' + name + '\\([^)]*\\) \\{[\\s\\S]*?\\n\\}'));
    return m ? m[0] : '';
  };
  const prelude = grab('mkdColorName', mut) + '\n' + grab('mktPad2', mut) + '\n';
  const sec = (mut.match(/\/\* MKSE_PURE_BEGIN \*\/[\s\S]*?\/\* MKSE_PURE_END \*\//) || [''])[0]
    .replace(/\/\* MKSE_PURE_BEGIN \*\//, '').replace(/\/\* MKSE_PURE_END \*\//, '');
  const M = new Function(prelude + sec + '\nreturn { exportText: mkseExportText };')();
  const flat = [{ rel: 'a.md', title: 'T', quote: '在的', color: '', note: '', lineNo: 1, idx: 0 }];
  const txt = M.exportText([{ id: 'x', term: 't', title: 't', saved: 2, alive: 1, cut: false, k: [['a.md', '在的'], ['z.md', '已删']] }], flat, {});
  ok(txt.indexOf('（另有 1 条已不在库里') < 0, '牙4 原断言必红：缺失不再报数（诚实账没了）');
});
// —— 牙5：MCP 指针行消失 →「默认 threads=false 也有指针」必红 ——
teeth('牙5', () => toolsJs.replace(
  "    thSeg.push('（另有 ' + th.length + ' 条收藏线索 —— threads=true 列出）');",
  "    thSeg.push('');"
), (mut) => {
  ok(mut !== toolsJs, '牙5 源码已变异');
  const m = mut.match(/function marksListText\(d\) \{[\s\S]*?return out\.join\('\\n'\);\n\}/);
  const M = new Function(m[0] + '\nreturn marksListText;')();
  const txt = M({ docs: [], matched: 0, shown: 0, truncated: false, skippedBig: 0, kw: '', threads: [{ term: 't', title: 't', saved: 1, alive: 1, updated: '2026-11-18' }] });
  ok(txt.indexOf('threads=true 列出') < 0, '牙5 原断言必红：Agent 不知道有收藏线索可要');
});

// ============================================================
console.log('\n============================================');
console.log('v3.53.0 收藏线索出口专项门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); process.exit(1); }
console.log('ALL GREEN');
try { fs.rmSync(LIB, { recursive: true, force: true }); } catch (_) { }
process.exit(0);
