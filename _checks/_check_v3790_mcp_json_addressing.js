/* ============================================================================
 * _check_v3790_mcp_json_addressing.js —— v3.79.0 专项门禁：MCP/CLI 寻址闸纳入 json
 *   （需求池 #29 剩余③，v3.70「JSON 入库」遗留面收窄）
 *
 * 背景：GUI 侧 json 已于 v3.70.0 按「txt 同款可读口径」入库（全文搜索/待办/字数同权），
 *   但 MCP/CLI 三态寻址（rel / 文件名 / 标题）与 walk 收集闸仍只认 md|markdown|txt ——
 *   agent 看不见 json、读不了 json，双端口径比 GUI 少一只眼。本单元把 json 补进
 *   MCP/CLI 文档口径，**零新增工具、零新增 IPC 通道、零新依赖**。
 *
 * 两处同源（双端必须同步改，漏一侧 = 口径分叉）：
 *   ① tools/glean-tools.js：walk 收集闸 + resolveDoc 三态寻址（key 剥后缀/精确命中/base 剥后缀）
 *      + list_docs 工具描述文案；
 *   ② tauri-poc Rust tools_loop.rs：is_doc_name + resolve_doc + strip_doc_ext（Android 线同源）
 *      + mcp_server.rs MCP_TOOLS_JSON 描述文案（与 JS 逐字全等，v3310 A8 契约）。
 *
 * 红线（本门禁逐条咬住）：
 *   · 孤岛/断链面不受牵动：computeOrphans / computeUnresolved 与 Rust exec_* 已显式
 *     「只认 .md」，json 进 walk 不得把 json 灌进双链解析面（否则库里有几个 json 就多几只假孤岛）；
 *   · md/txt 原口径零回归：resolveDoc('a') 仍 → a.md，resolveDoc('c') 仍 → c.txt；
 *   · json 全文搜索同权（与 GUI v3.70 口径一致）：searchDocs(fulltext) 能命中 json 内容；
 *   · 描述文案双端 + 导出目录三处同文（agent 看到的口径必须真实）；
 *   · 只读：真跑前后全树 md5 一致。
 *
 * 覆盖：
 *   §1  静态钉：JS 闸口/寻址三处 + 文案三处同文 + Rust 三函数 + v210 M1 重基线在位
 *   §2  ★ 真跑 fixture（临时库）：listDocs/resolveDoc 三态/readDoc/searchDocs/orphan 面不牵动
 *       + 零写盘（md5 前后一致）
 *   §3  Rust 单测在场 + cargo 面钉（is_doc_name_and_strip_ext_json_parity）
 *   §4  ★ hasTeeth 4 组（变异 → 必须 FAIL）
 *
 * 纪律：纯 Node、不启 GUI、不联网；fixture 一律写 os.tmpdir()，收尾清理；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const crypto = require('crypto');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(p.startsWith('_check_') ? __dirname : ROOT, p), 'utf8').replace(/\r\n/g, '\n');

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

const tools = readSrc('tools/glean-tools.js');
const rustLoop = readSrc('tauri-poc/src-tauri/src/tools_loop.rs');
const rustMcp = readSrc('tauri-poc/src-tauri/src/mcp_server.rs');
const v210 = readSrc('_check_v210.js');
const catalog = JSON.parse(readSrc('ai/tools-catalog.json'));

// ==========================================================================
section('§1 静态钉：JS 闸口/寻址三处 + 文案三处同文 + Rust 三函数 + v210 重基线在位');
// ==========================================================================
{
  // JS walk 收集闸（锚定表达式本身，非字样 —— v210 M1 教训沿用）
  ok(/else if \(e\.isFile\(\) && \/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(e\.name\)\) \{/.test(tools),
    'JS walk 收集闸纳入 json（锚定闸口表达式）');
  // resolveDoc 三处
}
{
  // resolveDoc key 剥后缀
  ok(/const k = String\(key \|\| ''\)\.trim\(\)\.replace\(\/\\\\\/g, '\/'\)\.replace\(\/\\\.\(md\|markdown\|txt\|json\)\$\/i, ''\)/.test(tools),
    'resolveDoc key 剥后缀认 json');
  // resolveDoc 精确命中三分支 + json
  ok(/d\.rel === k \|\| d\.rel === k \+ '\.md' \|\| d\.rel === k \+ '\.txt' \|\| d\.rel === k \+ '\.json'/.test(tools),
    'resolveDoc 精确命中分支含 .json');
  // resolveDoc base 剥后缀
  ok(/d\.rel\.split\('\/'\)\.pop\(\)\.replace\(\/\\\.\(md\|markdown\|txt\|json\)\$\/i, ''\) === base/.test(tools),
    'resolveDoc 标题回落剥后缀认 json');
  // 文案三处同文（JS toolDef ↔ Rust MCP_TOOLS_JSON 逐字全等 + 导出目录含同文）
  const jsDesc = /name: 'list_docs', description: '([^']+)'/.exec(tools);
  const rustSeg = rustMcp.slice(rustMcp.indexOf('"name": "list_docs"'));
  const rustDesc = /"description": "([^"]+)"/.exec(rustSeg);
  const DESC_TAIL = '（md / txt / json，相对路径 + 修改时间）';
  ok(!!jsDesc && jsDesc[1].indexOf(DESC_TAIL) > 0, 'JS list_docs 描述含 json 口径');
  ok(!!rustDesc && !!jsDesc && rustDesc[1] === jsDesc[1],
    '描述文案双端逐字全等（v3310 A8 契约面）', (rustDesc || [])[1]);
  ok(JSON.stringify(catalog).indexOf(DESC_TAIL) > 0, '导出目录 tools-catalog.json 已随导出脚本同步');
  // Rust 三函数
  ok(/fn is_doc_name\(name: &str\) -> bool \{[\s\S]*?ends_with\("\.json"\)/.test(rustLoop),
    'Rust is_doc_name 认 .json');
  ok(/rel == &format!\("\{\}\.json", k\)/.test(rustLoop), 'Rust resolve_doc 精确命中含 .json');
  ok(/for ext in \["\.md", "\.markdown", "\.txt", "\.json"\]/.test(rustLoop),
    'Rust strip_doc_ext 剥后缀含 .json');
  // v210 M1/S2 重基线在位（json 进钉，防有人改回）—— indexOf 直钉字面，绕开正则双重转义坑
  const M1PIN = "d\\.rel === k \\+ '\\.md' \\|\\| d\\.rel === k \\+ '\\.txt' \\|\\| d\\.rel === k \\+ '\\.json'";
  ok(v210.indexOf('mcp-server walk() 扫描闸口本身纳入 .txt/.json') >= 0 && v210.indexOf(M1PIN) >= 0,
    '_check_v210 M1/S2 已重基线到 json 口径（改回即两门同红）');
  // 零新增工具面（本轮只扩寻址口径不加工具；v3.81 轮口径 Rust 13 / Electron toolDefs 14）
  ok((rustMcp.match(/"name": "/g) || []).length === 14, 'Rust MCP_TOOLS_JSON 工具数 14（v3.86.0 +append_section 后）');
}

// ==========================================================================
section('§2 ★ 真跑 fixture：listDocs / resolveDoc 三态 / readDoc / searchDocs / 孤岛面不牵动 + 零写盘');
// ==========================================================================
let libPath = '';
try {
  libPath = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3790-'));
  fs.writeFileSync(path.join(libPath, 'a.md'), '# A\n\n看 [[b]] 这篇。\n');
  fs.writeFileSync(path.join(libPath, 'b.md'), '# B\n\n正文，没有出链。\n');
  fs.writeFileSync(path.join(libPath, 'c.txt'), '纯文本 c\n');
  fs.mkdirSync(path.join(libPath, 'notes'));
  fs.writeFileSync(path.join(libPath, 'notes', 'config.json'), '{ "hello": "world", "n": 1 }');
} catch (e) { ok(false, 'fixture 建库失败：' + (e && e.message)); }

function treeHash(root) {
  const out = [];
  (function walkDir(dir) {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, e.name);
      if (e.isDirectory()) walkDir(p);
      else out.push(e.name + ':' + crypto.createHash('md5').update(fs.readFileSync(p)).digest('hex'));
    }
  })(root);
  return out.sort().join('\n');
}

if (libPath) {
  const before = treeHash(libPath);
  const gt = require(path.join(__dirname, '..', 'tools/glean-tools.js')).createGleanTools({
    activeLib: () => ({ path: libPath, id: 'v3790' }), settings: {}, diag: () => {},
  });
  const links = require(path.join(__dirname, '..', 'links/index.js'));

  // listDocs：4 个文件全在（json 入收集闸）
  const rels = gt.listDocs().map((d) => d.rel).sort();
  ok(rels.length === 4 && rels.join(',') === 'a.md,b.md,c.txt,notes/config.json',
    'listDocs 收齐 4 文件（json 入闸，md/txt 不回归）', rels.join(','));

  // resolveDoc 三态 × json
  ok(gt.resolveDoc('notes/config.json') && gt.resolveDoc('notes/config.json').rel === 'notes/config.json',
    'resolveDoc 精确 rel：notes/config.json → 本尊');
  const byBase = gt.resolveDoc('config');
  ok(!!byBase && byBase.rel === 'notes/config.json', 'resolveDoc 标题/文件名回落：config → notes/config.json（全库唯一）');
  ok(gt.resolveDoc('a') && gt.resolveDoc('a').rel === 'a.md', 'md 原口径零回归：a → a.md');
  ok(gt.resolveDoc('c') && gt.resolveDoc('c').rel === 'c.txt', 'txt 原口径零回归：c → c.txt');

  // readDoc：json 内容可读（utf-8 原文）
  const raw = gt.readDoc('notes/config.json');
  ok(typeof raw === 'string' && raw.indexOf('"hello"') >= 0, 'readDoc 读 json 原文（可读纯文本口径）');

  // 全文搜索同权（GUI v3.70 口径在 MCP 面兑现）
  const hits = gt.searchDocs('hello', true);
  ok(hits.some((h) => h.rel === 'notes/config.json'), 'searchDocs(fulltext) 命中 json 内容');

  // ★ 孤岛/断链面不受牵动：computeOrphans 只认 md（json 不灌进双链解析面）
  const orphans = links.computeOrphans(libPath, 'v3790');
  ok(orphans.items.length === 1 && orphans.items[0].rel === 'a.md',
    '孤岛面仍 md-only：只 a.md（json/txt 不进面，b.md 被引用不报）',
    orphans.items.map((i) => i.rel).join(','));
  const unres = links.computeUnresolved(libPath, 'v3790');
  ok(unres.count === 0, '断链面不受牵动（fixture 无断链）');

  // 零写盘
  ok(treeHash(libPath) === before, '真跑前后全树 md5 一致（零写盘）');
}

// ==========================================================================
section('§3 Rust 单测在场 + cargo 面钉');
// ==========================================================================
{
  ok(/fn is_doc_name_and_strip_ext_json_parity\(\)/.test(rustLoop),
    'Rust 单测 is_doc_name_and_strip_ext_json_parity 在场');
  ok(/json 进文档口径（与 JS walk\/resolveDoc 同权/.test(rustLoop)
    || /v3\.79\.0：与 GUI v3\.70 口径同权/.test(rustLoop), 'Rust 侧版本注释在位（防漂移标注）');
  ok(/ends_with\("\.json"\)/.test(rustLoop) && !/ends_with\("\.jsonl"\)/.test(rustLoop),
    'Rust 只认 .json 精确后缀（不误吞 .jsonl）');
}

// ==========================================================================
section('§4 ★ hasTeeth 4 组（变异 → 必须 FAIL）');
// ==========================================================================
{
  // T1：JS walk 闸口退回 md|markdown|txt（漏 json）
  hasTeeth('T1 JS walk 闸口含 json',
    (s) => /else if \(e\.isFile\(\) && \/\\\.\(md\|markdown\|txt\|json\)\$\/i\.test\(e\.name\)\) \{/.test(s),
    tools,
    tools.replace("else if (e.isFile() && /\\.(md|markdown|txt|json)$/i.test(e.name)) {",
                  "else if (e.isFile() && /\\.(md|markdown|txt)$/i.test(e.name)) {"));
  // T2：resolveDoc 精确命中丢 json 分支
  hasTeeth('T2 resolveDoc 精确命中含 .json',
    (s) => /d\.rel === k \+ '\.md' \|\| d\.rel === k \+ '\.txt' \|\| d\.rel === k \+ '\.json'/.test(s),
    tools,
    tools.replace(".txt' || d.rel === k + '.json'", ".txt'"));
  // T3：Rust is_doc_name 丢 json
  hasTeeth('T3 Rust is_doc_name 含 .json',
    (s) => /fn is_doc_name\(name: &str\) -> bool \{[\s\S]*?ends_with\("\.json"\)/.test(s),
    rustLoop,
    rustLoop.replace('        || lower.ends_with(".json") // v3.79.0：与 GUI v3.70 口径同权，json 是可读纯文本\n', ''));
  // T4：双端描述文案漂移（Rust 侧改回 md / txt）
  hasTeeth('T4 描述文案双端逐字全等',
    (s) => {
      const js = /name: 'list_docs', description: '([^']+)'/.exec(tools);
      const seg = s.slice(s.indexOf('"name": "list_docs"'));
      const ru = /"description": "([^"]+)"/.exec(seg);
      return !!js && !!ru && ru[1] === js[1];
    },
    rustMcp,
    rustMcp.replace('（md / txt / json，相对路径 + 修改时间）', '（md / txt，相对路径 + 修改时间）'));
}

// ==========================================================================
console.log('\n==== v3790 结果：' + pass + ' 通过 / ' + fail + ' 失败 / ' + teeth + ' 牙 ====');
if (fails.length) { console.log('失败清单：\n  - ' + fails.join('\n  - ')); }
try { if (libPath) fs.rmSync(libPath, { recursive: true, force: true }); } catch (_) {}
process.exit(fail ? 1 : 0);
