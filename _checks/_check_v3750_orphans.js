/* ============================================================================
 * _check_v3750_orphans.js —— v3.75.0 专项门禁：孤岛文档只读出口（需求池 #3 剩余①）
 *
 * 背景：#3「MCP/CLI lint（孤岛/断链）」剩余三块里最小的一块 —— 孤岛（零入链文档）出口。
 *   断链半边已由 v3.63.0（MCP/CLI）与 v3.67.0（GUI）落地；孤岛是反链的补集视角：
 *   computeBacklinks 已有全部入链判定，孤岛 = 入链集合为空的 md 文档，判定零第二份。
 *
 * 本轮三处同源（与 v3.63.0 同款结构）：
 *   ① links/index.js::computeOrphans（***** 判定唯一真源 *****，与反链同一解析器/同一缓存）
 *   ② tools/glean-tools.js 工具面 orphan_docs（MCP）+ mcp-server.js `glean orphans`（CLI）
 *   ③ tauri-poc Rust：MCP_TOOLS_JSON 一只 + tools_loop.rs short_of_id/分发/实现/文案（Android 线同源）
 *
 * 红线（本门禁逐条咬住）：
 *   · 只读：零写盘（MCP 面不许「顺手删/顺手链」）；
 *   · 判定不另写：与反链同一份入链口径 —— resolveLinkTarget 能解析且非自引用才算入链；
 *     同名歧义不救孤岛（反链也不认歧义，同一答案）；
 *   · 围栏代码块内的 [[示例]] 不算入链（v3.66.0 同款，eachLinkMatch 收口）；
 *   · 双端文案逐字同口径（JS orphanText ↔ Rust orphan_text，fixture 双端同一份期望）；
 *   · token 纪律：默认 40、上限 200、清单侧 200 截断，末尾如实交代条数。
 *
 * 覆盖：
 *   §1  单一真源：函数定义/导出/上限常量/零新增 IPC 通道
 *   §2  ★ 真跑 computeOrphans（临时库 fixture）：孤岛才报 / 被引用不报 / 自引用不救 /
 *       歧义不救 / 围栏内不算入链 / txt 不进面 / 排序 / 零写盘（md5 前后一致）
 *   §3  ★ 真跑 200 上限截断（205 篇孤岛 → count=200 + truncated=true）
 *   §4  ★ 真跑 orphanText（fixture 与 Rust 单测同一份期望）：全文/limit/截断/空态
 *   §5  出口接线：MCP 工具在册 + 跨源 toolDefs 逐字段（JS ↔ Rust） + CLI 子命令/帮助 + Rust 实现
 *   §6  ★ hasTeeth 5 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const mod = readSrc('links/index.js');
const tools = readSrc('tools/glean-tools.js');
const server = readSrc('mcp-server.js');
const rustMcp = readSrc('tauri-poc/src-tauri/src/mcp_server.rs');
const rustLoop = readSrc('tauri-poc/src-tauri/src/tools_loop.rs');

// ---------- fixture 库（真跑用；收尾清理） ----------
// 入链关系：
//   b.md   → a.md（[[a|别名]]）与自链 [[b]]（自引用不计 → b 是孤岛；a 的入链只来自 b）
//   a.md   → linked.md（a 有入链）
//   c.md   → [[同名]]（歧义，不救 dup1/dup2）+ [[dup1/同名]]（精确 → 救 dup1）
//   fence.md → 围栏代码块里 [[c]] 与 [[linked]]（不算入链——c 唯一的潜在入链在围栏里）
//   dup1/同名.md 被精确路径引用 → 非孤岛；dup2/同名.md 歧义不救 → 孤岛
//   d.txt   不进双链解析面
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3750-'));
  fs.mkdirSync(path.join(tmp, 'dup1'));
  fs.mkdirSync(path.join(tmp, 'dup2'));
  fs.writeFileSync(path.join(tmp, 'dup1', '同名.md'), '# 同名一\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'dup2', '同名.md'), '# 同名二\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'a.md'), '# A\n\n看 [[linked]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'b.md'), '# B\n\n自链 [[b]] 与指向 [[a|别名]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'c.md'), '同名歧义 [[同名]] 与精确路径 [[dup1/同名]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'fence.md'),
    '# 围栏\n\n```md\n正文示例 [[c]] 与 [[linked]]\n```\n\n围栏外没有链接。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'linked.md'), '# L\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'd.txt'), 'txt 里的 [[fence]] 不算入链。\n', 'utf8');
  return tmp;
}

function md5Tree(dir) {
  const out = {};
  for (const name of fs.readdirSync(dir).sort()) {
    const abs = path.join(dir, name);
    const st = fs.statSync(abs);
    out[name] = st.isDirectory() ? '(dir)' : crypto.createHash('md5').update(fs.readFileSync(abs)).digest('hex');
  }
  return out;
}

section('§1 单一真源（函数/导出/上限/零新增通道）');
ok(/function computeOrphans\(libPath, libId\)/.test(mod), 'computeOrphans 纯函数已定义（libPath/libId 注入式，可无头 require）');
ok(/const ORPHANS_MAX = 200;/.test(mod), '清单上限 200 兜底（防打爆 IPC / 防刷爆 agent 上下文）');
ok(/module\.exports = \{ register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf \}/.test(mod),
  '导出面含 computeOrphans（v3.75.0 追加；既有导出一字不动）');
ok(/eachLinkMatch\(raw, \(m\) => \{\s*const target = resolveLinkTarget\(m\[1\], rels\);/.test(mod),
  '★ 判定不另写：走 resolveLinkTarget + eachLinkMatch（与反链同一解析器，围栏跳过同款收口）');
ok(/if \(!target \|\| target === f\.rel\) return; \/\/ 歧义不救孤岛；自引用不计（与反链同口径）/.test(mod),
  '★ 自引用不计 + 歧义不救（与 computeBacklinks 同口径，同一答案）');
ok((mod.match(/^\s*ipcMain\.handle\(/gm) || []).length === 3,
  'links/index.js 通道恒 3（backlinks / graph / unresolved；本轮零新增通道，main.js 38 计数不变）');

section('§2 真跑 computeOrphans（临时库 fixture）');
let libPath = '';
try { libPath = makeLib(); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const before = md5Tree(libPath);
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.computeOrphans(libPath, 'v3750');
  const rels = r.items.map((x) => x.rel);
  ok(JSON.stringify(rels) === JSON.stringify(['b.md', 'c.md', 'dup2/同名.md', 'fence.md']),
    '孤岛恰 4 篇且按 rel 排序：b（只自链）/ c（无人引用）/ dup2（歧义不救）/ fence（围栏不算入链）',
    JSON.stringify(rels));
  ok(!rels.includes('a.md') && !rels.includes('linked.md'), '被引用的 a / linked 不报');
  ok(!rels.includes('dup1/同名.md'), '★ 精确路径引用救 dup1（[[dup1/同名]] 能解析 → 有入链）');
  ok(r.items.every((x) => !!x.rel && !!x.title), 'items 字段齐 rel / title');
  ok(r.count === 4 && r.truncated === false, 'count=4，未触上限 truncated=false');
  ok(links.computeOrphans('', 'v3750').count === 0 && links.computeOrphans(path.join(libPath, '没有'), 'x').count === 0,
    '空 libPath / 不存在目录 → 空表不抛');
  const after = md5Tree(libPath);
  ok(JSON.stringify(before) === JSON.stringify(after), '★ 零写盘：fixture 全树 md5 前后逐位一致');
}

section('§3 真跑 200 上限截断');
const capDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3750cap-'));
{
  for (let i = 0; i < 205; i++) fs.writeFileSync(path.join(capDir, 'o' + String(i).padStart(3, '0') + '.md'), '# 空\n', 'utf8');
  fs.writeFileSync(path.join(capDir, 'hub.md'), '枢纽 [[o000]]。\n', 'utf8');
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.computeOrphans(capDir, 'v3750cap');
  ok(r.count === 200 && r.truncated === true, '206 篇里 1 篇有入链 → 清单 200 + truncated=true（防打爆）',
    'count=' + r.count + ' truncated=' + r.truncated);
}

section('§4 真跑 orphanText（与 Rust 单测同一份 fixture 期望）');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const items = [
    { rel: 'a/子.md', title: '子' },
    { rel: 'b.md', title: 'b' },
  ];
  ok(gt.orphanText({ count: 2, items: items, truncated: false }, 40)
    === '共 2 篇孤岛文档（没有任何其他文档的双链指向它们）：\n- a/子.md\n- b.md\n只读清单，未改动任何文件。',
    '★ 整段文案与 Rust orphan_text 单测逐字一致（改一处即双端红）');
  ok(gt.orphanText({ count: 2, items: items, truncated: false }, 1)
    === '共 2 篇孤岛文档（没有任何其他文档的双链指向它们）：\n- a/子.md\n（只列前 1 篇，共 2 篇）\n只读清单，未改动任何文件。',
    'limit 生效：只列前 1 篇 + 交代总数');
  ok(gt.orphanText({ count: 2, items: items, truncated: true }, 40).indexOf('（清单上限 200 篇，已截断）') >= 0,
    '清单截断 footer（200 上限如实交代）');
  ok(gt.orphanText({ count: 0, items: [], truncated: false }, 40)
    === '（没有孤岛：库里每篇文档都至少有一条入链）', '空态文案（不是「暂无数据」这种废话）');
  ok(gt.orphanText(null, 40) === '（没有孤岛：库里每篇文档都至少有一条入链）', 'null 入参不抛');
  ok(gt.ORPHANS_LIST_MAX === 200, 'ORPHANS_LIST_MAX 导出（与 links ORPHANS_MAX 同值 200）');
  const gtInst4 = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  ok(typeof gtInst4.orphanOf === 'function', 'orphanOf 出口在册（CLI/MCP 共用，createGleanTools 实例面）');
}

section('§5 出口接线（MCP + CLI + Rust 同源）');
{
  ok(/name: 'orphan_docs'/.test(tools), 'MCP 工具 orphan_docs 在册');
  ok(/case 'orphan_docs': \{[\s\S]*?linksStore\.computeOrphans\(lib\.path, lib\.id\)/.test(tools),
    '★ callTool → linksStore.computeOrphans（判定零第二份）');
  ok(/case 'orphans': \{[\s\S]*?gt\.orphanOf\(\)[\s\S]*?orphanText\(r, limit\)/.test(server),
    'CLI 子命令 glean orphans（文本走同一份 orphanText）');
  ok(server.indexOf('glean orphans [--limit N] [--json]') >= 0, 'CLI 帮助已列 orphans');
  ok(/orphanText, ORPHANS_LIST_MAX,/.test(tools), 'orphanText 已导出（mcp-server.js require 面）');

  // 跨源工具面逐字段（A8 同口径：Rust 面对 = JS 面 - storyboard_generate）
  const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const gt = createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  const jsTools = gt.toolDefs();
  const m = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rustMcp);
  let rustTools = null;
  try { rustTools = m ? JSON.parse('[' + m[1] + ']') : null; } catch (_) { rustTools = null; }
  const expected = jsTools.filter((t) => t.name !== 'storyboard_generate');
  ok(jsTools.length === 15, 'Electron toolDefs 15 只（v3.75.0 +orphan_docs / v3.81.0 +backlinks / v3.86.0 +append_section）', jsTools.length + ' 只');
  ok(!!rustTools && rustTools.length === 14, 'Rust MCP 面 14 只（恰缺 storyboard_generate）',
    rustTools ? rustTools.length + ' 只' : '解析失败');
  ok(!!rustTools && JSON.stringify(rustTools) === JSON.stringify(expected),
    '★ 跨源 toolDefs 逐字段全等（name/description/inputSchema 逐字节）');
  ok(rustLoop.indexOf('"glean.orphan_docs" => Some("orphan_docs")') >= 0,
    'Rust short_of_id 认 glean.orphan_docs（只读面）');
  ok(/"orphan_docs" => exec_orphan_docs\(app, args\)/.test(rustLoop), 'Rust 只读分发接上实现');
  ok(/fn exec_orphan_docs\(app: &AppHandle, args: &Value\) -> Result<String, String>/.test(rustLoop),
    'Rust exec_orphan_docs 已实现');
  ok(/if t != \*rel \{/.test(rustLoop), '★ Rust 自引用不计（与 JS 同口径）');
  ok(/const ORPHANS_MAX: usize = 200;/.test(rustLoop) && /const ORPHANS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";/.test(rustLoop),
    'Rust 上限 200 + 只读尾句与 JS 同字面');
  const rsBody = (/fn exec_orphan_docs[\s\S]*?\n\}/.exec(rustLoop) || [''])[0];
  ok(rsBody.length > 100 && !/fs::write|write_all|OpenOptions|remove_file/.test(rsBody),
    '★ Rust 实现零写盘（只 std::fs::read；MCP 面不许改用户文件）');
  ok(/assert_eq!\(tools\.len\(\), 14,/.test(rustMcp) && /assert_eq!\(mcp_known_names\(\)\.len\(\), 14\);/.test(rustMcp),
    'Rust 单测口径同步到 14 只');
  ok(/fn orphan_text_parity_with_electron_fixture/.test(rustLoop) && /fn orphan_text_parity_with_electron_fixture/.test(readSrc('tauri-poc/src-tauri/src/tools_loop.rs')),
    'Rust 单测与 JS §4 同一份 fixture 期望（改一处即双端红）');
}

section('§6 ★ hasTeeth（变异 → 必须 FAIL）');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const gtInst = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  hasTeeth('工具在册（删掉 orphan_docs 定义）',
    (src) => /name: 'orphan_docs'/.test(src),
    tools,
    tools.replace("name: 'orphan_docs'", "name: 'x_removed'"));

  hasTeeth('跨源逐字段（改 Rust 侧描述一个字）',
    (rs) => {
      const m2 = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rs);
      const list = m2 ? JSON.parse('[' + m2[1] + ']') : null;
      return JSON.stringify(list) === JSON.stringify(gtInst.toolDefs().filter((t) => t.name !== 'storyboard_generate'));
    },
    rustMcp,
    rustMcp.replace('按路径排序。只读清单', '按路径排序。只读'));

  // 行为级牙：临时目录落变异副本真跑（links/index.js 只 require fs/path，可无头跑）
  const mutateCompute = (src) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3750mut-'));
    const f = path.join(dir, 'links-mut.js');
    fs.writeFileSync(f, src, 'utf8');
    try { delete require.cache[f]; return require(f); } finally { /* 缓存留着，进程即退 */ }
  };
  hasTeeth('自引用守卫真跑（去掉自引用不计 → b 被自己的 [[b]] 救走，孤岛少报）',
    (src) => {
      try {
        const L = mutateCompute(src);
        const r = L.computeOrphans(libPath, 'v3750mut1');
        return r.items.map((x) => x.rel).includes('b.md');
      } catch (_) { return false; }
    },
    mod,
    mod.replace('if (!target || target === f.rel) return; // 歧义不救孤岛；自引用不计（与反链同口径）',
      'if (!target) return; // 变异：自引用也算入链'));

  hasTeeth('上限 200 真跑（把上限改大 → 205 篇不再截断）',
    (src) => {
      try {
        const L = mutateCompute(src);
        const r = L.computeOrphans(capDir, 'v3750mut2');
        return r.count === 200 && r.truncated === true;
      } catch (_) { return false; }
    },
    mod,
    mod.replace('const ORPHANS_MAX = 200;', 'const ORPHANS_MAX = 999;'));

  hasTeeth('Rust 只读尾句同字面（改 Rust 尾句 → 双端文案分叉）',
    (rs) => /const ORPHANS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";/.test(rs)
      && gt.orphanText({ count: 1, items: [{ rel: 'a' }], truncated: false }, 40)
        .indexOf('只读清单，未改动任何文件。') >= 0,
    rustLoop,
    rustLoop.replace('const ORPHANS_READONLY_TAIL: &str = "只读清单，未改动任何文件。";',
      'const ORPHANS_READONLY_TAIL: &str = "只读。";'));
}

// ---------- 收尾 ----------
try { fs.rmSync(libPath, { recursive: true, force: true }); } catch {}
try { fs.rmSync(capDir, { recursive: true, force: true }); } catch {}
console.log('\n============================================');
console.log('v3.75.0 孤岛文档专项门禁：' + pass + ' 通过 / ' + fail + ' 失败（牙 ' + teeth + ' 组）');
if (fail > 0) { console.log('FAIL: ' + fails.join(' | ')); process.exit(1); }
process.exit(0);
