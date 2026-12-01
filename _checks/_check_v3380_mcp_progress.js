'use strict';
/* ============================================================================
 * _check_v3380_mcp_progress.js —— v3.38.0「MCP 阅读进度读/置」专项门禁（M5.59）
 *
 * 背景（对标 Readwise Vol.92）：Reader API 的 reading_progress 开放**写入**（update /
 *   bulk update），Books API/MCP 同步开放「update your reading position」——第三方
 *   客户端 / agent 不再需要自建服务器保存阅读位置。拾穗缺口 = 无头 MCP 对外工具集
 *   没有进度读写。本批新增 reading_progress_get / reading_progress_set 两只：
 *   · 存储复用 v3.37.0 库内 .glean-reading/positions.json（单一真源，绝不在工具侧重写）
 *   · get = read 档免审批；set = write 档（GUI 幻觉调用进审批闸；WRITE_TOOL_IDS 4 只）
 *   · GUI 工具注册表不注册（create_folder 反向先例：暴露面允许不对称）
 *   · Electron toolDefs 10 只 / Tauri MCP 面 9 只（恰缺 storyboard_generate）
 *
 * 覆盖：
 *   A 静态：toolDefs 两只在册 / Rust MCP_TOOLS_JSON 同步 / short_of_id + WRITE_TOOL_IDS +
 *     exec 分派 / 存储复用（工具侧零第二实现）/ sideEffect 诚实标注（JS+Rust）/ 单测在册
 *   B 真跑（临时库直驱 callTool）：未读空态 / set→落盘字节 / get 文案 / clamp / 非法 pct /
 *     未找到文档 / 未选库 / 单文件库不落盘 / LRU 复用语义
 *   C 带牙（5 组）：摘 get 分支 / 摘 set 分支 / 摘 Rust 映射 / 摘写档归类 / 摘存储复用
 * ========================================================================== */
const fs = require('fs');
const os = require('os');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };

const GT = read('tools/glean-tools.js');
const AIJS = read('ai/index.js');
const TL = read('tauri-poc/src-tauri/src/tools_loop.rs');
const MS = read('tauri-poc/src-tauri/src/mcp_server.rs');
const AMM = read('tauri-poc/src-tauri/src/ai_mcp_migrate.rs');
const RD = read('reading/index.js');
const RDR = read('tauri-poc/src-tauri/src/reading_migrate.rs');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(checkFn, src, from, to, label) {
  const mutated = String(src).split(from).join(to);
  if (mutated === src) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail; const heldFails = fails.length;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

// ==================================================================
section('A 静态：工具集在册 + 分派接线 + 存储复用 + 诚实标注');

// A1：Electron toolDefs 两只在册（schema 逐字段）
(function a1() {
  let defs = null;
  try { defs = require(path.join(ROOT, 'tools', 'glean-tools.js'))
    .createGleanTools({ activeLib: () => null, settings: null, diag: () => {} }).toolDefs(); } catch (_) {}
  if (!defs) { ok(false, 'A1 toolDefs 装载失败'); return; }
  const g = defs.find((t) => t.name === 'reading_progress_get');
  const s = defs.find((t) => t.name === 'reading_progress_set');
  const mk1 = defs.find((t) => t.name === 'marks_list');
  ok(defs.length === 15 && !!g && !!s && !!mk1
    && g.inputSchema.required.length === 1 && g.inputSchema.required[0] === 'path'
    && s.inputSchema.required.length === 2 && s.inputSchema.required.join(',') === 'path,pct'
    && s.inputSchema.properties.pct.type === 'number',
    'A1 toolDefs 15 只：reading_progress_get/set 在册（v3.42.0 +marks_list / v3.63.0 +unresolved_links / v3.75.0 +orphan_docs / v3.81.0 +backlinks / v3.86.0 +append_section）', defs.length + ' 只');
})();

// A2：Rust MCP_TOOLS_JSON 同步（顺序 = Electron 序去掉 storyboard）
(function a2() {
  const m = /MCP_TOOLS_JSON: &str = r#"\[([\s\S]*?)\]"#;/.exec(MS);
  if (!m) { ok(false, 'A2 MCP_TOOLS_JSON 提取失败'); return; }
  let rustTools;
  try { rustTools = JSON.parse('[' + m[1] + ']'); } catch (e) { ok(false, 'A2 解析失败: ' + e.message); return; }
  const names = rustTools.map((t) => t.name);
  ok(names.length === 14 && names[6] === 'meeting_extract_actions'
    && names[7] === 'reading_progress_get' && names[8] === 'reading_progress_set'
    && rustTools[8].inputSchema.required.join(',') === 'path,pct'
    && names[9] === 'marks_list' && names[10] === 'unresolved_links' && names[11] === 'orphan_docs'
    && names[12] === 'backlinks' && names[13] === 'append_section',
    'A2 Rust MCP 面 14 只（reading_progress 两只 + v3.42.0 marks_list + v3.63.0 unresolved_links + v3.75.0 orphan_docs + v3.81.0 backlinks + v3.86.0 append_section；storyboard 诚实缺席）', names.slice(7).join(','));
})();

// A3：tools_loop 接线（short_of_id 映射 / WRITE_TOOL_IDS 4 只含 set / exec 分派 / get 进 read 面）
ok(TL.includes('"glean.reading_progress_get" => Some("reading_progress_get")')
  && TL.includes('"glean.reading_progress_set" => Some("reading_progress_set")')
  && /const WRITE_TOOL_IDS: \[&str; 4\]/.test(TL)
  && /"glean\.reading_progress_set",/.test(TL)
  && TL.includes('"glean.reading_progress_set" => return exec_reading_progress_set(app, args),')
  && TL.includes('fn exec_reading_progress_set'),
  'A3 tools_loop 接线：映射两只 / WRITE_TOOL_IDS 4 只 / set 走写分派 / get 进 read 面');

// A4：存储复用（工具侧零第二实现；读写全走 reading_migrate 同一份真源）
ok(TL.includes('crate::reading_migrate::rd_read_positions')
  && TL.includes('crate::reading_migrate::rd_merge') && TL.includes('crate::reading_migrate::rd_prune')
  && TL.includes('crate::reading_migrate::rd_file_of') && TL.includes('crate::reading_migrate::rd_clamp_pct')
  && TL.includes('crate::reading_migrate::RD_MAX_ENTRIES')
  && !/fn rd_(clamp_pct|merge|prune|read_positions|file_of)/.test(TL)
  && /pub\(crate\) const RD_MAX_ENTRIES/.test(RDR)
  && /pub\(crate\) fn rd_file_of/.test(RDR) && /pub\(crate\) fn rd_read_positions/.test(RDR)
  && GT.includes("require('../reading/index')") && GT.includes('readingStore.rdMerge')
  && !/function rd(ClampPct|Merge|Prune|ReadPositions|FileOf)/.test(GT),
  'A4 存储复用：JS/Rust 工具侧零第二份 clamp/merge/prune（全走 reading 真源）');

// A5：sideEffect 诚实标注（JS MCP_TOOL_SIDE_EFFECT + Rust mcp_view 映射）
ok(/reading_progress_set:\s*'write'/.test(AIJS)
  && /name == "append_diary" \|\| name == "reading_progress_set"/.test(AMM),
  'A5 sideEffect 诚实标注：reading_progress_set = write（JS + Rust 同口径）');

// A6：审批闸兜底（GUI 幻觉调用 set 进 write 审批闸；get 免审批）
ok(/let side_effect = if WRITE_TOOL_IDS\.contains\(&tool_id\) \{ "write" \} else \{ "read" \};/.test(TL),
  'A6 审批闸兜底：set 在 WRITE_TOOL_IDS → GUI 幻觉调用必过审批（get 免审批）');

// A7：文案双端同口径（rp_percent / rp_stamp 两侧都在册）
ok(TL.includes('fn rp_percent') && TL.includes('fn rp_stamp') && GT.includes('rpPercentText')
  && GT.includes('rpStampText'),
  'A7 文案助手双端在册（rp_percent×100 四舍五入 / YYYY-MM-DD HH:mm）');

// A8：cargo 单测在册（v3380_tests 两只）
ok(TL.includes('fn rp_percent_matches_js_round') && TL.includes('fn rp_stamp_shape'),
  'A8 cargo 单测在册（rp_percent / rp_stamp）');

// ==================================================================
section('B 真跑（临时库直驱 callTool 全链）');

let mutSeq = 0;
const mutFiles = [];
function loadGt(src, libValue) {
  // ★ 变异源码必须写进仓库 tools/ 内（glean-tools 在 tools/，其相对 require
  //   '../reading/index' 只有同目录层级才能解析到真源）
  const tmp = path.join(ROOT, 'tools', '_mut_tmp_v3380_' + (++mutSeq) + '.js');
  fs.writeFileSync(tmp, src);
  mutFiles.push(tmp);
  try {
    const { createGleanTools } = require(tmp);
    return createGleanTools({ activeLib: () => libValue, settings: null, diag: () => {} });
  } catch (e) {
    return { __loadErr: e };
  }
}
function tmpLib() {
  const lib = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3380-lib-'));
  fs.mkdirSync(path.join(lib, '书'), { recursive: true });
  fs.writeFileSync(path.join(lib, '书', '第一章.md'), '# 第一章\n正文', 'utf8');
  fs.writeFileSync(path.join(lib, 'a.md'), '# A\n正文', 'utf8');
  return lib;
}

(function bGroup() {
  const lib = tmpLib();
  const gt = loadGt(GT, { path: lib, id: 'gate-lib' });
  if (gt.__loadErr) { ok(false, 'B0 真跑装载失败: ' + gt.__loadErr.message); return; }
  const text = (r) => (r && r.content && r.content[0] && r.content[0].text) || '';

  // B1 未读空态（寻址走标题：'第一章' → 书/第一章.md）
  const r1 = text(gt.callTool('reading_progress_get', { path: '第一章' }));
  ok(r1 === '《书/第一章.md》还没有阅读位置记录', 'B1 未读空态（标题寻址）', r1);

  // B2 set → 文件字节
  const r2 = text(gt.callTool('reading_progress_set', { path: 'a.md', pct: 0.62 }));
  let pos = null;
  try { pos = JSON.parse(fs.readFileSync(path.join(lib, '.glean-reading', 'positions.json'), 'utf8')); } catch (_) {}
  ok(r2 === '已置到 62%：a.md' && pos && pos.positions['a.md'] && pos.positions['a.md'].pct === 0.62,
    'B2 ★ set 落盘（文案 + positions.json 字节 pct=0.62）', r2);

  // B3 get 文案（相对路径寻址 + 百分比 + 时间戳形态）
  const r3 = text(gt.callTool('reading_progress_get', { path: 'a.md' }));
  ok(/^《a\.md》读到 62%（\d{4}-\d{2}-\d{2} \d{2}:\d{2} 更新）$/.test(r3), 'B3 ★ get 文案（62% + 本地时间戳）', r3);

  // B4 clamp：1.5 → 100%；-0.2 → 0%
  const r4 = text(gt.callTool('reading_progress_set', { path: 'a.md', pct: 1.5 }));
  let pos4 = null;
  try { pos4 = JSON.parse(fs.readFileSync(path.join(lib, '.glean-reading', 'positions.json'), 'utf8')); } catch (_) {}
  ok(r4 === '已置到 100%：a.md' && pos4 && pos4.positions['a.md'].pct === 1, 'B4 clamp 上界（1.5 → 100%，落盘 1）', r4);
  const r4b = text(gt.callTool('reading_progress_set', { path: 'a.md', pct: -0.2 }));
  let pos4b = null;
  try { pos4b = JSON.parse(fs.readFileSync(path.join(lib, '.glean-reading', 'positions.json'), 'utf8')); } catch (_) {}
  ok(r4b === '已置到 0%：a.md' && pos4b && pos4b.positions['a.md'].pct === 0, 'B4b clamp 下界（-0.2 → 0%）', r4b);

  // B5 非法 pct：报错文本 + 文件不动（字节不变）
  const before = fs.readFileSync(path.join(lib, '.glean-reading', 'positions.json'), 'utf8');
  const r5 = text(gt.callTool('reading_progress_set', { path: 'a.md', pct: 'x' }));
  const after = fs.readFileSync(path.join(lib, '.glean-reading', 'positions.json'), 'utf8');
  ok(r5 === 'pct 必须是 0..1 之间的数字（如 0.62 表示 62%）' && before === after, 'B5 非法 pct 拒绝且零副作用', r5);

  // B6 未找到文档 / 未选库 / 单文件库
  const r6 = text(gt.callTool('reading_progress_get', { path: '不存在' }));
  ok(r6 === '未找到文档：不存在', 'B6a 未找到文档', r6);
  const gtNoLib = loadGt(GT, null);
  const r6b = text(gtNoLib.callTool('reading_progress_get', { path: 'a.md' }));
  const r6c = text(gtNoLib.callTool('reading_progress_set', { path: 'a.md', pct: 0.5 }));
  ok(r6b === '未选择文档库' && r6c === '未选择文档库', 'B6b 未选库（get/set 同文案）', r6b + ' / ' + r6c);
  const singleDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-v3380-single-'));
  fs.writeFileSync(path.join(singleDir, 's.md'), '# S', 'utf8');
  const gtSingle = loadGt(GT, { path: singleDir, id: 'single', single: true });
  const r6d = text(gtSingle.callTool('reading_progress_set', { path: 's.md', pct: 0.5 }));
  const noFile = !fs.existsSync(path.join(singleDir, '.glean-reading'));
  ok(r6d === '单文件库不记录阅读位置：s.md' && noFile, 'B6c 单文件库 no-op（绝不写 .glean-reading）', r6d);

  // B7 LRU 语义沿用：写 3 条后读回最早一条仍在（500 上限行为归 reading 门禁，这里验接线）
  gt.callTool('reading_progress_set', { path: 'a.md', pct: 0.3 });
  const pos7 = JSON.parse(fs.readFileSync(path.join(lib, '.glean-reading', 'positions.json'), 'utf8'));
  ok(pos7.positions['a.md'] && pos7.positions['a.md'].pct === 0.3,
    'B7 重复 set 覆盖同键（merge 语义随真源）', JSON.stringify(pos7.positions['a.md']));

  try { fs.rmSync(lib, { recursive: true, force: true }); } catch (_) {}
  try { fs.rmSync(singleDir, { recursive: true, force: true }); } catch (_) {}
})();

// ==================================================================
section('C 带牙（5 组，变异自证）');

teeth((src) => {
  const gt = loadGt(src, null);
  const r = gt.__loadErr ? 'LOAD_ERR' : String((gt.callTool('reading_progress_get', { path: 'x' }) || {}).content
    && gt.callTool('reading_progress_get', { path: 'x' }).content[0].text);
  ok(r === '未选择文档库', '牙内 B1');
}, GT, "case 'reading_progress_get':", "case 'reading_progress_get_x':",
  '牙1 摘 get 分支（get 调用落空）→ B 红');

teeth((src) => {
  const lib = tmpLib();
  try {
    const gt = loadGt(src, { path: lib, id: 'tooth' });
    if (gt.__loadErr) { ok(false, '牙内 B2'); return; }
    gt.callTool('reading_progress_set', { path: 'a.md', pct: 0.5 });
    ok(fs.existsSync(path.join(lib, '.glean-reading', 'positions.json')), '牙内 B2');
  } finally { try { fs.rmSync(lib, { recursive: true, force: true }); } catch (_) {} }
}, GT, "case 'reading_progress_set':", "case 'reading_progress_set_x':",
  '牙2 摘 set 分支（set 调用落空，位置文件不落盘）→ B 红');

teeth((src) => ok(/"glean\.reading_progress_get" => Some\("reading_progress_get"\)/.test(src)
  && /"glean\.reading_progress_set" => Some\("reading_progress_set"\)/.test(src), '牙内 A3'),
  TL, '"glean.reading_progress_get" => Some("reading_progress_get"),',
  '"glean.reading_progress_get" => Some("reading_progress_get_x"),',
  '牙3 摘 Rust short_of_id 映射（MCP 面调不到 get）→ A3 红');

teeth((src) => ok(/const WRITE_TOOL_IDS: \[&str; 4\]/.test(src)
  && /"glean\.reading_progress_set",/.test(src), '牙内 A3/A6'),
  TL, 'const WRITE_TOOL_IDS: [&str; 4] = [', 'const WRITE_TOOL_IDS: [&str; 3] = [',
  '牙4 摘写档归类（set 退出写集 → GUI 幻觉调用免审批）→ A3/A6 红');

teeth((src) => ok(/crate::reading_migrate::rd_prune\(/.test(src), '牙内 A4'),
  TL, 'let next = crate::reading_migrate::rd_prune(', 'let next = crate::reading_migrate::rd_prune_x(',
  '牙5 摘存储复用（工具侧不再走真源收口）→ A4 红');

// 清理牙测临时文件
try { mutFiles.forEach((f) => { try { fs.unlinkSync(f); } catch (_) {} }); } catch (_) {}

// ==================================================================
(function finish() {
  console.log('\n========== 结果 ==========');
  console.log(`通过 ${pass} / 失败 ${fail}`);
  if (fails.length) { console.log('失败项：\n  - ' + fails.join('\n  - ')); process.exit(1); }
  process.exit(0);
})();
