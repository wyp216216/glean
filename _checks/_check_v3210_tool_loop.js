/**
 * _check_v3210_tool_loop.js —— v3.21.0 门禁：Tauri 版 AI 工具循环 + 内建 5 只读工具（迁移第三批·上）
 *
 * 断的是什么：
 *   A 静态：模块挂载 / ai_chat 分流 / wire 面共源 / 循环语义（分片拼接、assistant 先入队、
 *           降级、止损、截断）/ 安全（脱敏、越库防护）/ 事件载荷 / 文案对齐 / 诚实边界
 *   B 数据：wireRead 与 catalog tools 的只读子集互证（模型下发的 wire 面 = 目录声明只读 5 只）
 *   C 防漂移：重跑 tools/catalog-export.js 的 buildCatalogFull，与入库 JSON 的 wireRead 逐字节一致
 *   D 带牙：六组变异（摘降级 / 摘脱敏 / 白名单放宽 / 拼接改覆盖 / 篡改 JSON / 摘 assistant 入队）都得红
 */
const fs = require('fs');
const path = require('path');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0;
let fail = 0;
const fails = [];
function ok(cond, label, detail) {
  if (cond) { pass++; console.log('  \u2713 ' + label); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (detail ? '  [' + detail + ']' : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

function teeth(checkFn, src, from, to, label) {
  const mutated = String(src).split(from).join(to);
  if (mutated === src) { fail++; fails.push(label + '（牙未命中）'); console.log('  \u2717 ' + label + '  [牙未命中]'); return; }
  const held = fail;
  const heldFails = fails.length;
  checkFn(mutated);
  const delta = fail - held;
  if (delta > 0) { fail = held; fails.length = heldFails; pass++; console.log('  \u2713 ' + label + '  [变异后必红]'); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + '  [变异后仍绿——断言失效]'); }
}

const TL = read('tauri-poc/src-tauri/src/tools_loop.rs');
const AM = read('tauri-poc/src-tauri/src/ai_migrate.rs');
const TM = read('tauri-poc/src-tauri/src/tools_migrate.rs');
const LIB = read('tauri-poc/src-tauri/src/lib.rs');
const CE = read('tools/catalog-export.js');
const GT = read('tools/glean-tools.js');
const AIJS = read('ai/index.js');
const BR = read('tauri-poc/bridge.js');
const LOCKED = JSON.parse(read('ai/tools-catalog.json'));

// ==================================================================
section('A 静态（Rust 循环骨架）');
ok(/mod tools_loop;/.test(LIB), 'A1 lib.rs 已挂 tools_loop 模块');
ok(/if tools_on \{[\s\S]{0,400}select_wire_tools[\s\S]{0,400}run_tool_loop/.test(AM),
  'A2 ai_chat 工具开关分流进 run_tool_loop');
ok(/"code": "TAURI_PENDING"/.test(AM), 'A3 全是未迁移工具时维持诚实 TAURI_PENDING');
ok(/run_tool_loop\(\s*&app[\s\S]*?messages, &opts, wire,/.test(AM), 'A4 循环入参：messages/opts/wire');
ok(/let _ = app\.emit\("ai:stream"/.test(AM), 'A5 ai:stream 事件照旧（流式不回归）');

section('A wire 面共源（绝不手抄）');
ok(/include_str!\("\.\.\/\.\.\/\.\.\/ai\/tools-catalog\.json"\)/.test(TM) && /pub\(crate\) const TOOLS_CATALOG_JSON/.test(TM),
  'A6 catalog JSON 共源常量（tools_migrate 与 tools_loop 同一份）');
ok(/use crate::tools_migrate::TOOLS_CATALOG_JSON/.test(TL), 'A7 tools_loop 复用同一常量（不第二份 include_str）');
ok(/get\("wireRead"\)/.test(TL), 'A8 wire 面取自 JSON 的 wireRead 字段');
ok(/fn select_wire_tools/.test(TL), 'A9 select_wire_tools：请求面 ∩ 只读白名单');
ok(/"glean\.list_docs"[\s\S]*"glean\.search_notes"[\s\S]*"glean\.read_note"[\s\S]*"glean\.recent_notes"[\s\S]*"glean\.list_diary"/.test(TL),
  'A10 白名单恰为内建只读 5 只');
ok(/wire\.strip_prefix\("glean__"\)/.test(TL), 'A11 wire 名 ↔ id 映射（glean__<short> ↔ glean.<short>）');
ok(Array.isArray(LOCKED.wireRead) && LOCKED.wireRead.length === 5, 'A12 入库 JSON wireRead = 5 条', 'n=' + (LOCKED.wireRead || []).length);
ok(/buildCatalogFull/.test(CE) && /wireRead: full\.wireRead/.test(CE), 'A13 导出器把 wireRead 一并落盘');
ok(/toWireTools\(\)/.test(AIJS), 'A14 wireRead 来自真实注册表 toWireTools() 运行时真值（ai/index.js）');

section('A 循环语义（与 Electron runAgentLoop 对齐）');
ok(/slots\[i\]\.2\.push_str\(args\)/.test(AM), 'A15 tool_calls arguments 字符串分片**拼接**不覆盖（stream_sse 归并段）');
ok(TL.indexOf('"role": "assistant"') >= 0
  // v3.22.0：执行统一入口改名 exec_tool（闸门后按 id 分流只读/写），锚点跟随调用点
  && TL.indexOf('"role": "assistant"') < TL.indexOf('exec_tool(app, &call_name'),
  'A16 assistant(tool_calls) 先入队，再执行回填（顺序错下一轮 400）');
ok(/"role": "tool", "tool_call_id": call_id/.test(TL), 'A17 tool 消息回填带 tool_call_id');
ok(/body\["tool_choice"\] = json!\("auto"\)/.test(TL), 'A18 请求体带 tool_choice auto（与 Electron buildBody 同参）');
ok(/HTTP 400/.test(TL) && /degraded = true/.test(TL) && /o\.remove\("tools"\)/.test(TL),
  'A19 400 且带 tools → 摘工具重试，degraded 如实上报');
ok(/CONSEC_FAIL_STOP: u32 = 3/.test(TL), 'A20 连续 3 次工具失败止损');
ok(/DEFAULT_MAX_TURNS: i64 = 8/.test(TL) && /HARD_MAX_TURNS: i64 = 24/.test(TL), 'A21 maxTurns 8 / 硬上限 24');
ok(/WALL_MS: u128 = 300_000/.test(TL), 'A22 循环墙钟 5min（轮间检查）');
ok(/TOOL_RESULT_MAX_CHARS: usize = 32768/.test(TL) && /…\[已截断\]/.test(TL), 'A23 工具结果回填 32768 截断带尾注');
ok(/"phase": "aborted"/.test(TL) && /max-turns/.test(TL) && /tool-failures/.test(TL) && /wall-clock/.test(TL),
  'A24 aborted 事件唯一发射口 + 三种停止原因');
ok(/"parseError"/.test(TL) && /工具参数不是合法 JSON/.test(TL), 'A25 参数解析失败按工具错误回填，不炸轮');
ok(/if ok \{ consec_fail = 0; \} else \{ consec_fail \+= 1; \}/.test(TL), 'A26 失败计数复位/累加');

section('A 安全（脱敏 + 越库防护）');
ok(/token\|secret\|password\|passwd\|authorization\|cookie\|credential\|apikey/.test(TL)
  && /\^\|\[-_\]\)key\(\$\|\[-_\]/.test(TL), 'A27 敏感键名正则与 ai/index.js SENSITIVE_KEY_RE 同源');
ok(/Bearer\\s\|sk-\|ghp_\|xoxb-\|xoxp-\|AKIA\|-----BEGIN/.test(TL), 'A28 令牌形态值正则同源（case-sensitive）');
ok(/REDACTED_VALUE: &str = "\*\*\*"/.test(TL) && /"argsRedacted"/.test(TL), 'A29 脱敏值 *** + 事件标记 argsRedacted');
ok(/redact_args\(&args\)/.test(TL), 'A30 ai:tool 载荷发前脱敏（执行拿原文）');
ok(/crate::ai_migrate::safe_join/.test(TL), 'A31 读盘走 safe_join 单一越库防线');
ok(/SENSITIVE_KEY_RE/.test(AIJS) && /\^\|\[-_\]\)key\(\$\|\[-_\]/.test(AIJS), 'A32 Electron 侧正则原样在位（两端口径一致）');

section('A 5 只读工具实现（与 glean-tools.js 文案对齐）');
{
  const lits = [
    '（当前库没有文档或未选择文档库）',
    '没有匹配结果',
    '未找到文档：',
    '读取失败：',
    '（还没有日记；日记放在库内 日记/YYYY/YYYY-MM/ 目录）',
    '（空）',
  ];
  for (const s of lits) {
    ok(TL.includes(s) && GT.includes(s), 'A33 文案逐字对齐：' + s.slice(0, 18) + '…');
  }
}
ok(/SKIP_DIRS: \[&str; 4\]/.test(TL) && /"node_modules"/.test(TL) && /"\$RECYCLE\.BIN"/.test(TL),
  'A34 SKIP_DIRS 四项与 glean-tools.js 一致');
ok(/MAX_DEPTH: u32 = 8/.test(TL) && /DOC_CAP: usize = 5000/.test(TL) && /SEARCH_CAP: usize = 30/.test(TL),
  'A35 walk 深度 8 / 文档上限 5000 / 搜索上限 30');
ok(/\.md"|\.markdown"|\.txt"/.test(TL) || ( /\.ends_with\("\.md"\)/.test(TL) && /\.ends_with\("\.txt"\)/.test(TL) ),
  'A36 扩展名 md|markdown|txt（v2.10 D3 同认 txt）');
ok(/\^日记\/\(\\d\{4\}\)\/\(\\d\{4\}-\\d\{2\}\)\/\(\\d\{4\}-\\d\{2\}-\\d\{2\}\)/.test(TL),
  'A37 日记目录正则与 DIARY_RE 同源');

section('A 诚实边界（渲染层 / 桥零改动）');
// v3.22.0 加强（不删）：A38 断言翻转——两通道已随审批链路迁出 PENDING，映射到 Rust 命令
ok(/aiToolApprove:\s*'ai_tool_approve'/.test(BR) && /aiToolDetail:\s*'ai_tool_detail'/.test(BR)
  && !/'aiToolApprove',\s*'aiToolDetail'/.test(BR),
  'A38（v3.22.0 加强）审批两通道已迁出 PENDING 并映射 ai_tool_approve / ai_tool_detail');
ok(!/'aiTool',\s*'aiTools'/.test(BR), 'A39 宽前缀未回归（PENDING 清单里不得重新出现裸 aiTool/aiTools）');

// ==================================================================
section('B 数据互证（wire 面 = 目录声明的只读子集）');
{
  const readTools = LOCKED.tools.filter((t) => t.sideEffect === 'read' && t.source === 'builtin');
  const wireNames = LOCKED.wireRead.map((w) => w && w.function && w.function.name).sort();
  const expect = readTools.map((t) => t.wire).sort();
  ok(readTools.length === 5, 'B1 内建只读工具恰 5 只');
  ok(JSON.stringify(wireNames) === JSON.stringify(expect),
    'B2 wireRead 与目录只读子集一一对应', 'wire=' + wireNames.join(','));
  ok(LOCKED.wireRead.every((w) => w.type === 'function' && w.function && w.function.description
    && w.function.parameters && /【Glean·只读】/.test(w.function.description)),
    'B3 每条 wire 带 type/description(含只读前缀)/parameters');
}

// ==================================================================
section('C 防漂移（重跑导出逻辑 vs 入库 JSON）');
let live = null;
try {
  live = require(path.join(ROOT, 'tools/catalog-export.js')).buildCatalogFull();
} catch (e) {
  ok(false, 'C0 导出逻辑可执行', String(e && e.message));
}
if (live) {
  ok(JSON.stringify(live.wireRead) === JSON.stringify(LOCKED.wireRead),
    'C1 wireRead 与运行时注册表逐字节一致（不一致 → 重跑 node tools/catalog-export.js）');
  ok(JSON.stringify(live.tools) === JSON.stringify(LOCKED.tools),
    'C2 tools 部分与 v3.19.0 口径一致（16 工具声明不变）');
  ok(live.wireRead.every((w) => w && w.function && !w.function.execute && !w.function.handler),
    'C3 wireRead 只出声明不出 handler');
}

// ==================================================================
section('D 带牙（变异后必红）');
teeth((src) => {
  if (!(/HTTP 400/.test(src) && /degraded = true/.test(src))) { fail++; fails.push('T1'); }
}, TL, 'degraded = true;', '', 'T1 摘降级置位 → A19 必红');
teeth((src) => {
  if (!/redact_args\(&args\)/.test(src)) { fail++; fails.push('T2'); }
}, TL, 'let (red_args, did_redact) = redact_args(&args);', 'let (red_args, did_redact) = (args.clone(), false);',
  'T2 摘脱敏 → A30 必红');
// v3.22.0：白名单行随 select_wire_tools 重写（let pass = ... || id == WRITE_TOOL_ID），牙锚点跟随
// v3.23.0：写工具集三只 + append 家族闸口收进同一 filter 表达式，牙锚点再跟随
teeth((src) => {
  if (!/allowed\.contains\(&id\.as_str\(\)\)/.test(src)) { fail++; fails.push('T3'); }
}, TL,
  'let pass = allowed.contains(&id.as_str())\n                || (WRITE_TOOL_IDS.contains(&id.as_str())\n                    && (!WRITE_APPEND_IDS.contains(&id.as_str()) || allow_append));',
  'let pass = true;',
  'T3 摘白名单过滤 → A10 必红（写/联网工具会被下发）');
teeth((src) => {
  if (!/slots\[i\]\.2\.push_str\(args\)/.test(src)) { fail++; fails.push('T4'); }
}, AM, 'slots[i].2.push_str(args);', 'slots[i].2 = args.to_string();',
  'T4 拼接改覆盖 → A15 必红（多分片 arguments 必错）');
teeth((src) => {
  const mutated = JSON.parse(src);
  mutated.wireRead[0].function.name = 'glean__hijacked';
  if (live && JSON.stringify(live.wireRead) !== JSON.stringify(mutated.wireRead)) { fail++; fails.push('T5'); }
}, JSON.stringify(LOCKED, null, 2), '"name": "glean__list_docs"', '"name": "glean__hijacked"',
  'T5 篡改入库 JSON → C1 必红（防手改漂移）');
teeth((src) => {
  if (!(src.indexOf('"role": "assistant"') >= 0 && src.indexOf('"role": "assistant"') < src.indexOf('exec_read_tool(app'))) { fail++; fails.push('T6'); }
}, TL, 'working.push(json!({\n            "role": "assistant",', 'let _ = &working; // removed: json!({ "role": "assistant",',
  'T6 摘 assistant 入队 → A16 必红（下一轮 400）');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.21.0 工具循环门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
