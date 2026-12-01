/* ============================================================================
 * _check_v3630_unresolved_links.js —— v3.63.0 专项门禁：断链只读清单出口（需求池 #21 遗留②）
 *
 * 背景：#21 方案 1 的「检测 + 提示」层已在 v3.62.0 落地（改名弹窗体检 + 用户确认后改链），
 *   遗留两块：① 路径式引用口径（`[[子/旧名]]`，本轮不动）；② **MCP/CLI 的 unresolved 只读出口**。
 *   ② 是 agent 场景的硬需求（2026-11-21 第 8 轮竞品结论：思源以块 ID 为真源、agent 拿不到断链
 *   就会静默漏数据），且「能不能解析」本就有唯一判据（resolveLinkTarget），出口只是把结果交出来。
 *
 * 本轮三处同源：
 *   ① links/index.js::computeUnresolved（***** 判定唯一真源 *****，与反链/图谱同一解析器/同一缓存）
 *   ② tools/glean-tools.js 工具面 unresolved_links（MCP）+ mcp-server.js `glean unresolved`（CLI）
 *   ③ tauri-poc Rust：MCP_TOOLS_JSON 一只 + tools_loop.rs short_of_id/分发/实现/文案（Android 线同源）
 *
 * 红线（本门禁逐条咬住）：
 *   · 只读：零写盘（MCP 面不许出现「顺手批量改链」——改链只有改名弹窗那条用户确认路径）；
 *   · 判定不另写：一律走 resolveLinkTarget（精确 rel → 文件名唯一 → 后缀唯一，歧义=断链）；
 *   · 双端文案逐字同口径（JS unresolvedText ↔ Rust unresolved_text，fixture 双端同一份期望）；
 *   · token 纪律：默认 40、上限 200、清单侧 200 截断，末尾如实交代条数。
 *
 * 覆盖：
 *   §1  单一真源：函数定义/导出/上限常量/零新增 IPC 通道
 *   §2  ★ 真跑 computeUnresolved（临时库 fixture）：断链才报 / 解析成功不报 / 歧义算断链 /
 *       后缀唯一不报 / 自链不报 / txt 不进面 / 行号 / 排序 / 零写盘（md5 前后一致）
 *   §3  ★ 真跑 200 上限截断（205 处断链 → count=200 + truncated=true）
 *   §4  ★ 真跑 unresolvedText（fixture 与 Rust 单测同一份期望）：全文/limit/截断/空态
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
// 覆盖：断链两种形态（不存在 / .md 后缀）· 别名形态 · 解析成功（文件名唯一/精确路径/别名）·
//       同名歧义（两个 同名.md → 反链也不认）· 自链 · txt 文档（不进双链解析面）
function makeLib() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3630-'));
  fs.mkdirSync(path.join(tmp, 'dup1'));
  fs.mkdirSync(path.join(tmp, 'dup2'));
  fs.writeFileSync(path.join(tmp, 'dup1', '同名.md'), '# 同名一\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'dup2', '同名.md'), '# 同名二\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'a.md'),
    '# A\n\n看 [[b]] 与 [[不存在]]。\n别名 [[不存在|别名]] 与后缀 [[不存在.md]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'b.md'), '# B\n\n自链 [[b]] 与指向 [[a|别名]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'c.md'), '同名歧义 [[同名]] 与精确路径 [[dup1/同名]]。\n', 'utf8');
  fs.writeFileSync(path.join(tmp, 'd.txt'), 'txt 里的 [[不存在2]] 不算双链。\n', 'utf8');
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
ok(/function computeUnresolved\(libPath, libId\)/.test(mod), 'computeUnresolved 纯函数已定义（libPath/libId 注入式，可无头 require）');
ok(/const UNRESOLVED_MAX = 200;/.test(mod), '清单上限 200 兜底（防打爆 IPC / 防刷爆 agent 上下文）');
ok(/module\.exports = \{ register, computeBacklinks, computeUnresolved, computeOrphans, findRefsToRel, rewriteRefsToRel, findRefsToMove, rewriteRefsToMove, shiftRels, fenceRangesOf \}/.test(mod),
  '导出面含 computeUnresolved（v3.63.0 追加；v3.68.0 追加 findRefsToMove/rewriteRefsToMove，v3.75.0 追加 computeOrphans，同模块单一真源）');
ok(/if \(resolveLinkTarget\(m\[1\], rels\)\) return;/.test(mod),
  '★ 判定不另写：直接复用 resolveLinkTarget（与反链/图谱同一解析器，歧义目标同判为断链；'
  + 'v3.66.0 起扫描换 eachLinkMatch，跳过某条用 return，终止才 return false）');
ok((mod.match(/^\s*ipcMain\.handle\(/gm) || []).length === 3,
  'links/index.js 通道恒 3（backlinks / graph / v3.67.0 起的 unresolved；三条都在模块内 register，'
  + 'main.js 的 38 计数不变，v3.67.0 GUI 入口即复用第三条）');

section('§2 真跑 computeUnresolved（临时库 fixture）');
let libPath = '';
try { libPath = makeLib(); } catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }
if (libPath) {
  const before = md5Tree(libPath);
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.computeUnresolved(libPath, 'v3630');
  const keys = r.items.map((x) => x.from + ':' + x.line + ':' + x.target);
  ok(r.count === 4, '断链 4 处（a.md×3 不存在/别名/后缀 + c.md×1 同名歧义）', JSON.stringify(keys));
  ok(r.items.filter((x) => x.from === 'a.md').length === 3,
    'a.md 三形态全报：[[不存在]] / [[不存在|别名]]（只取目标名）/ [[不存在.md]]');
  ok(!r.items.some((x) => x.from === 'b.md'), '★ 解析得成功的引用零误报（[[b]] 自链 / [[a|别名]]）');
  ok(r.items.some((x) => x.from === 'a.md' && x.line === 3 && x.target === '不存在'), '行号 1 基（a.md 第 3 行）');
  ok(r.items.some((x) => x.from === 'c.md' && x.target === '同名' && x.line === 1),
    '★ 同名歧义算断链（两个 同名.md → 反链也不认，这里必须同样认作「解析不到」）');
  ok(!r.items.some((x) => x.target === 'dup1/同名'),
    '精确路径引用 [[dup1/同名]] 解析成功（不是断链——路径式解析面照旧，改写口径才是遗留①）');
  ok(!r.items.some((x) => x.target === '不存在2'), 'txt 不进双链解析面（与 scanMd / 反链同集）');
  ok(r.items.every((x) => !!x.from && !!x.fromName && !!x.target && x.line > 0),
    'items 字段齐 from / fromName / target / line');
  const sorted = r.items.slice().sort((a, b) => (a.from === b.from ? a.line - b.line : (a.from < b.from ? -1 : 1)));
  ok(JSON.stringify(sorted) === JSON.stringify(r.items), '★ 输出已按「引用者 → 行号」排序（确定性，双端可逐字段比）');
  ok(r.truncated === false, '未触上限 truncated=false');
  ok(links.computeUnresolved('', 'v3630').count === 0 && links.computeUnresolved(path.join(libPath, '没有'), 'x').count === 0,
    '空 libPath / 不存在目录 → 空表不抛');
  const after = md5Tree(libPath);
  ok(JSON.stringify(before) === JSON.stringify(after), '★ 零写盘：fixture 全树 md5 前后逐位一致');
}

section('§3 真跑 200 上限截断');
const capDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3630cap-'));
{
  const lines = [];
  for (let i = 0; i < 205; i++) lines.push('缺 ' + i + ' [[没' + i + ']]');
  fs.writeFileSync(path.join(capDir, 'big.md'), lines.join('\n') + '\n', 'utf8');
  const links = require(path.join(__dirname, '..', 'links/index.js'));
  const r = links.computeUnresolved(capDir, 'v3630cap');
  ok(r.count === 200 && r.truncated === true, '205 处断链 → 清单 200 + truncated=true（防打爆）',
    'count=' + r.count + ' truncated=' + r.truncated);
}

section('§4 真跑 unresolvedText（与 Rust 单测同一份 fixture 期望）');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const items = [
    { from: 'a.md', fromName: 'a', target: '不存在', line: 2 },
    { from: 'b.md', fromName: 'b', target: '同名', line: 5 },
  ];
  ok(gt.unresolvedText({ count: 2, items: items, truncated: false }, 40)
    === '共 2 处断链（2 篇文档）：\n- a.md\n  第 2 行 → [[不存在]]\n- b.md\n  第 5 行 → [[同名]]\n只读清单，未改动任何文件。',
    '★ 整段文案与 Rust unresolved_text 单测逐字一致（改一处即双端红）');
  ok(gt.unresolvedText({ count: 2, items: items, truncated: false }, 1)
    === '共 2 处断链（1 篇文档）：\n- a.md\n  第 2 行 → [[不存在]]\n（只列前 1 处，共 2 处）\n只读清单，未改动任何文件。',
    'limit 生效：只列前 1 处 + 交代总数');
  ok(gt.unresolvedText({ count: 2, items: items, truncated: true }, 40).indexOf('（清单上限 200 处，已截断）') >= 0,
    '清单截断 footer（200 上限如实交代）');
  ok(gt.unresolvedText({ count: 0, items: [], truncated: false }, 40)
    === '（没有断链：库里所有 [[双链]] 都能解析到文档）', '空态文案（不是「暂无数据」这种废话）');
  ok(gt.unresolvedText(null, 40) === '（没有断链：库里所有 [[双链]] 都能解析到文档）', 'null 入参不抛');
  ok(gt.unresolvedLimit(undefined) === 40 && gt.unresolvedLimit(0) === 40 && gt.unresolvedLimit(-9) === 40
    && gt.unresolvedLimit(99999) === 200 && gt.unresolvedLimit(5.5) === 6,
    'unresolvedLimit 口径与 Rust unresolved_limit 同（缺省 40 / 上限 200 / half-up）');
  ok(gt.UNRESOLVED_LIMIT_DEFAULT === 40 && gt.UNRESOLVED_LIMIT_MAX === 200 && gt.UNRESOLVED_LIST_MAX === 200,
    '三个常量导出（与 links UNRESOLVED_MAX 同值 200）');
}

section('§5 出口接线（MCP + CLI + Rust 同源）');
{
  ok(/name: 'unresolved_links'/.test(tools), 'MCP 工具 unresolved_links 在册');
  ok(/case 'unresolved_links': \{[\s\S]*?linksStore\.computeUnresolved\(lib\.path, lib\.id\)/.test(tools),
    '★ callTool → linksStore.computeUnresolved（判定零第二份）');
  ok(/unresolvedOf\(\)/.test(tools) && /linksStore\.computeUnresolved\(lib\.path, lib\.id\)/.test(tools),
    'CLI 侧 unresolvedOf 走同一真源');
  ok(/case 'unresolved': \{[\s\S]*?gt\.unresolvedOf\(\)[\s\S]*?unresolvedText\(r, limit\)/.test(server),
    'CLI 子命令 glean unresolved（文本走同一份 unresolvedText）');
  ok(server.indexOf('glean unresolved [--limit N] [--json]') >= 0, 'CLI 帮助已列 unresolved');

  // 跨源工具面逐字段（A8 同口径：Rust 面对 = JS 面 - storyboard_generate）
  const { createGleanTools } = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const gt = createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  const jsTools = gt.toolDefs();
  const m = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rustMcp);
  let rustTools = null;
  try { rustTools = m ? JSON.parse('[' + m[1] + ']') : null; } catch (_) { rustTools = null; }
  const expected = jsTools.filter((t) => t.name !== 'storyboard_generate');
  ok(jsTools.length === 15, 'Electron toolDefs 15 只（v3.63.0 +unresolved_links / v3.75.0 +orphan_docs / v3.81.0 +backlinks / v3.86.0 +append_section）', jsTools.length + ' 只');
  ok(!!rustTools && rustTools.length === 14, 'Rust MCP 面 14 只（恰缺 storyboard_generate）',
    rustTools ? rustTools.length + ' 只' : '解析失败');
  ok(!!rustTools && JSON.stringify(rustTools) === JSON.stringify(expected),
    '★ 跨源 toolDefs 逐字段全等（name/description/inputSchema 逐字节）');
  ok(rustLoop.indexOf('"glean.unresolved_links" => Some("unresolved_links")') >= 0,
    'Rust short_of_id 认 glean.unresolved_links（只读面）');
  ok(/"unresolved_links" => exec_unresolved_links\(app, args\)/.test(rustLoop), 'Rust 只读分发接上实现');
  ok(/fn exec_unresolved_links\(app: &AppHandle, args: &Value\) -> Result<String, String>/.test(rustLoop),
    'Rust exec_unresolved_links 已实现');
  ok(/const UNRESOLVED_MAX: usize = 200;/.test(rustLoop) && /const UNRESOLVED_READONLY_TAIL: &str = "只读清单，未改动任何文件。";/.test(rustLoop),
    'Rust 上限 200 + 只读尾句与 JS 同字面');
  const rsBody = (/fn exec_unresolved_links[\s\S]*?\n\}/.exec(rustLoop) || [''])[0];
  ok(rsBody.length > 100 && !/fs::write|write_all|OpenOptions/.test(rsBody),
    '★ Rust 实现零写盘（只 std::fs::read；MCP 面不许改用户文件）');
  ok(/assert_eq!\(tools\.len\(\), 14,/.test(rustMcp) && /assert_eq!\(mcp_known_names\(\)\.len\(\), 14\);/.test(rustMcp),
    'Rust 单测口径同步到 14 只');
}

section('§6 ★ hasTeeth（变异 → 必须 FAIL）');
{
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js'));
  const gtInst = gt.createGleanTools({ activeLib: () => null, settings: {}, diag: () => {} });
  hasTeeth('工具在册（删掉 unresolved_links 定义）',
    (src) => /name: 'unresolved_links'/.test(src),
    tools,
    tools.replace("name: 'unresolved_links'", "name: 'x_removed'"));

  hasTeeth('跨源逐字段（改 Rust 侧描述一个字）',
    (rs) => {
      const m2 = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(rs);
      const list = m2 ? JSON.parse('[' + m2[1] + ']') : null;
      return JSON.stringify(list) === JSON.stringify(gtInst.toolDefs().filter((t) => t.name !== 'storyboard_generate'));
    },
    rustMcp,
    rustMcp.replace('按引用文档分组给出行号与原目标', '按引用文档分组给出行号'));

  // 行为级：把判据改成「全都算断链」→ 结果必然多报
  const linksMod = require.resolve(path.join(__dirname, '..', 'links/index.js'));
  const mutateCompute = (src) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3630mut-'));
    const f = path.join(dir, 'links-mut.js');
    fs.writeFileSync(f, src, 'utf8');
    try { delete require.cache[f]; return require(f); } finally { /* 缓存留着，进程即退 */ }
  };
  const pristineCompute = (src) => {
    try {
      const L = mutateCompute(src);
      const r = L.computeUnresolved(libPath, 'v3630mut');
      return r.count === 4 && r.items.filter((x) => x.from === 'a.md').length === 3;
    } catch (_) { return false; }
  };
  hasTeeth('判定真跑（去掉 resolveLinkTarget 判据 → 全报）',
    pristineCompute,
    mod,
    mod.replace('if (resolveLinkTarget(m[1], rels)) return; // 能解析 → 不是断链',
      'if (false) return; // 变异：全报'));

  hasTeeth('上限 200 真跑（把上限改大 → 205 处不再截断）',
    (src) => {
      try {
        const L = mutateCompute(src);
        const r = L.computeUnresolved(capDir, 'v3630cap');
        return r.count === 200 && r.truncated === true;
      } catch (_) { return false; }
    },
    mod,
    mod.replace('const UNRESOLVED_MAX = 200;', 'const UNRESOLVED_MAX = 999;'));

  hasTeeth('Rust 只读尾句同字面（改 Rust 尾句 → 双端文案分叉）',
    (rs) => /const UNRESOLVED_READONLY_TAIL: &str = "只读清单，未改动任何文件。";/.test(rs)
      && gt.unresolvedText({ count: 1, items: [{ from: 'a', target: 't', line: 1 }], truncated: false }, 40)
        .indexOf('只读清单，未改动任何文件。') >= 0,
    rustLoop,
    rustLoop.replace('const UNRESOLVED_READONLY_TAIL: &str = "只读清单，未改动任何文件。";',
      'const UNRESOLVED_READONLY_TAIL: &str = "清单结束。";'));
}

if (libPath) { try { fs.rmSync(libPath, { recursive: true, force: true }); } catch (_) {} }
try { fs.rmSync(capDir, { recursive: true, force: true }); } catch (_) {}

console.log('\n============================================');
console.log('v3.63.0 断链只读清单门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 组）');
if (fail > 0) { console.log('失败清单：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log(fail === 0 ? 'ALL GREEN' : 'FAILED');
process.exit(fail === 0 ? 0 : 1);
