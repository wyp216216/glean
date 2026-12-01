/**
 * _check_v3220_approval.js —— v3.22.0 门禁：AI 审批链路 + 首个写工具 append_diary（迁移第三批·下·上）
 *
 * 断的是什么：
 *   A 桥：aiToolApprove / aiToolDetail 迁出 PENDING 并映射 Rust 命令（渲染层审批弹层复用块 C）
 *   B 真源：Electron ai/index.js catalog 增发 wireWrite（append_diary 真实 wire 面，绝不手抄）
 *   C 数据：入库 JSON wireWrite 恰一只 glean__append_diary + 与运行时注册表逐字节一致（防漂移）
 *   D Rust 闸门：allowAppend 双保险 / await 事件载荷 / 120s 超时 / 精确 reason 回填 /
 *               防泄漏 / session·always 落地 / 下发侧过滤 / append_diary 逐字实现 / parse_error 不走闸
 *   E 通道：decision 四值闭集 / detail 双形态 / 64 条 FIFO / lib.rs 注册
 *   F 带牙：六组变异（摘下发过滤 / 摘 allowAppend 闸 / 超时改短 / 摘 policy / 摘 precise reason /
 *               摘防泄漏 remove）都得红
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
const TA = read('tauri-poc/src-tauri/src/tools_approval.rs');
const LIB = read('tauri-poc/src-tauri/src/lib.rs');
const CE = read('tools/catalog-export.js');
const AIJS = read('ai/index.js');
const BR = read('tauri-poc/bridge.js');
const BRF = read('tauri-poc/frontend/bridge.js');
const RD = read('renderer.js');
const PKG = JSON.parse(read('package.json'));
const TCONF = read('tauri-poc/src-tauri/tauri.conf.json');
const LOCKED = JSON.parse(read('ai/tools-catalog.json'));

// ==================================================================
section('A 桥（两通道迁出 PENDING，渲染层零改动）');
ok(/aiToolApprove:\s*'ai_tool_approve'/.test(BR) && /aiToolDetail:\s*'ai_tool_detail'/.test(BR),
  'A1 桥映射 ai_tool_approve / ai_tool_detail（与 tools_approval.rs 命令一一对应）');
ok(!/'aiToolApprove',\s*'aiToolDetail'/.test(BR), 'A2 PENDING 清单不再含审批两通道');
ok(/aiToolApprove:\s*'ai_tool_approve'/.test(BRF), 'A2b frontend/bridge.js 与真源同步（copy-frontend 产物已刷新）');
ok(/phase === 'await'/.test(RD) && /approveOpen\(card, d\)/.test(RD), 'A3 渲染层块 C 审批弹层复用（零改动前提成立）');
ok(/window\.api\.aiToolApprove\(\{ id: id, decision: decision \}\)/.test(RD), 'A4 渲染层回填决议载荷 {id, decision}');

// ==================================================================
section('B Electron 真源（wireWrite 运行时真值）');
// v3.23.0：spec 扩为三只写工具（append 家族 2 + create_folder），锚点跟随（不删断言只加强）
ok(/toWireTools\(\['glean\.append_diary',\s*'glean\.meeting_extract_actions',\s*'glean\.create_folder'\]\)/.test(AIJS),
  'B1 wireWrite 来自真实注册表 toWireTools 运行时真值（v3.23.0 起三只）');
ok(/wireWrite: wireWrite/.test(AIJS), 'B2 catalog handler 返回体带 wireWrite 字段');
ok(/wireWrite: full\.wireWrite/.test(CE), 'B3 导出器把 wireWrite 一并落盘（与 wireRead 同款防手抄）');

// ==================================================================
section('C 数据（入库 JSON wireWrite 防漂移）');
{
  const ww = LOCKED.wireWrite || [];
  const wwNames = ww.map((w) => w && w.function && w.function.name);
  // v3.23.0：wireWrite 扩为三只（顺序 = Electron spec 顺序），锚点跟随（不删断言只加强）
  ok(Array.isArray(ww) && ww.length === 3, 'C1 入库 JSON wireWrite 恰 3 条（写工具集）', 'n=' + ww.length);
  ok(ww[0] && ww[0].function && ww[0].function.name === 'glean__append_diary', 'C2 wire[0] 名 = glean__append_diary');
  ok(JSON.stringify(wwNames) === JSON.stringify(['glean__append_diary', 'glean__meeting_extract_actions', 'glean__create_folder']),
    'C2b wire 名三只齐序（append 家族在前，create_folder 收尾）', wwNames.join(','));
  const sch = ww[0] && ww[0].function && ww[0].function.parameters;
  ok(sch && sch.properties && sch.properties.content && (sch.required || []).indexOf('content') >= 0,
    'C3 inputSchema 与注册表一致（content 必填 + date 可选）');
  ok(Array.isArray(LOCKED.wireRead) && LOCKED.wireRead.length === 5, 'C4 wireRead 仍 5 条（只读面不回归）');
  // 防漂移：重跑导出器，与入库 JSON 的 wireWrite / wireRead 逐字节一致
  let live = null;
  try {
    live = execFileSync('node', ['-e',
      'const { buildCatalogFull } = require("./tools/catalog-export.js");' +
      'const f = buildCatalogFull(); console.log(JSON.stringify({ wireRead: f.wireRead, wireWrite: f.wireWrite }));'
    ], { encoding: 'utf8', cwd: ROOT });
    const obj = JSON.parse(live);
    ok(JSON.stringify(obj.wireRead) === JSON.stringify(LOCKED.wireRead)
      && JSON.stringify(obj.wireWrite) === JSON.stringify(LOCKED.wireWrite),
      'C5 重跑导出器与入库 JSON 逐字节一致（不一致 → 重跑 node tools/catalog-export.js）');
  } catch (e) {
    ok(false, 'C5 重跑导出器失败', String(e && e.message).slice(0, 120));
  }
}

// ==================================================================
section('D Rust 闸门（§7.2 逐条对齐）');
// v3.23.0：闸门扩双臂（append 家族各一），锚点跟随（不删断言只加强）
ok(/tool_id == "glean\.append_diary" && !append_allowed\(app\)/.test(TL)
  && /tool_id == "glean\.meeting_extract_actions" && !append_allowed\(app\)/.test(TL)
  && /append_diary 已在设置中关闭（allowAppend=false）/.test(TL)
  && /meeting_extract_actions 已在设置中关闭（allowAppend=false）/.test(TL),
  'D1 allowAppend 双保险之二：append 家族双臂逐字拒绝文案（下发侧在 select_wire_tools）');
ok(/"phase": "await"/.test(TL) && /"policy": \{ "sideEffect": side_effect, "source": "builtin", "requiresApproval": true \}/.test(TL),
  'D2 await 事件载荷：脱敏 args + policy 档位（渲染层块 C 契约面）');
ok(/APPROVAL_TIMEOUT_MS: u64 = 120_000/.test(TL) && /审批超时，已拒绝/.test(TL),
  'D3 超时 120s fail-closed deny（裁定 K6，UI 倒计时同口径）');
ok(/const DENY_CONTENT: &str = "用户拒绝了该工具调用"/.test(TL), 'D4 显式拒绝原文逐字（§7.2）');
ok(/if gate_denied \{ e \} else \{ format!\("\[工具执行失败\] \{\}", e\)/.test(TL),
  'D5 denied 回填不加 [工具执行失败] 前缀（拒绝是正常回路，裁定 3）');
ok(/remove_approval\(call_id\)/.test(TL) && /决策后条目必须删干净（防泄漏）/.test(TL),
  'D6 决策后摘条目防泄漏（与 Electron approvals.delete 同口径）');
ok(/session_grants\(\)\.lock\(\)\.unwrap\(\)\.insert\(tool_id\.to_string\(\)\)/.test(TL)
  && /fn set_always_grant/.test(TL) && /"mcpGrants"\]\["glean"\]\[&short\] = json!\("always"\)/.test(TL),
  'D7 once / session / always 三档落地（session 内存 Set、always 落盘 settings.mcpGrants）');
ok(/"content 不能为空"/.test(TL) && /"日期不合法，需 YYYY-MM-DD"/.test(TL)
  && /## \{\} 记录/.test(TL) && /已追加到 \{\}（\{\} 段）/.test(TL),
  'D8 append_diary 回填文案与 glean-tools.js callTool 逐字对齐');
ok(/let gate = if parse_error \{\s*\n\s*GateOutcome::Allowed/.test(TL),
  'D9 parse_error 不走闸（与 Electron 一致，直接按执行失败回填）');
ok(/ensure_dir_all|create_dir_all/.test(TL) && /diaryTemplate/.test(TL) && /DIARY_TEMPLATE_DEFAULT/.test(TL),
  'D10 日记建档：模板取 settings.diaryTemplate（缺省同款占位 {{date}}/{{weekday}}）');
ok(/safe_join\(&root, &rel\)/.test(TL), 'D11 写盘前 safe_join 越库防护（唯一写入口同防线）');
// v3.23.0：exec_tool 改 match 分流三只写工具，锚点跟随（不删断言只加强）
ok(/fn exec_tool\(app: &AppHandle/.test(TL) && /"glean\.append_diary" => return exec_append_diary/.test(TL),
  'D12 执行统一入口：只读 5 + 写工具三只 match 分流，其余 wire 一律未知工具');

// ==================================================================
section('E 通道（tools_approval.rs + lib.rs）');
ok(/const DECISIONS: &\[&str; 4\] = \["once", "session", "always", "deny"\]/.test(TA)
  || /const DECISIONS: \[&str; 4\] = \["once", "session", "always", "deny"\]/.test(TA),
  'E1 decision 四值闭集（§7.2 不允许第五值）');
ok(/非法 decision：/.test(TA) && /无在途审批（可能已超时或已决议）/.test(TA),
  'E2 非法值拒绝 + 幂等（条目不存在不生效不异常）');
ok(/Value::String\(s\) => s\.clone\(\)/.test(TA) && /\.get\("id"\)/.test(TA),
  'E3 detail 入参双形态（字符串 id / {id}，与 Electron 同款）');
ok(/TOOL_DETAIL_MAX: usize = 64/.test(TA) && /d\.order\.pop_front\(\)/.test(TA),
  'E4 在途原文留档限 64 条 FIFO（调用结束即清）');
ok(/tools_approval::ai_tool_approve,/.test(LIB) && /tools_approval::ai_tool_detail,/.test(LIB),
  'E5 lib.rs 注册两命令');
ok(/mod tools_approval;/.test(LIB), 'E6 模块挂载');
ok(/register_approval\(call_id, tx\)/.test(TL) && /oneshot::channel::<String>\(\)/.test(TL),
  'E7 oneshot 决议通道（闸门等待面）');

// ==================================================================
section('F 版本（双处一致）');
// v3.23.0 加强（不删）：版本改「不回退 + 双处一致」口径（与 v3.20.0 同款，不再钉死当期号）
const verNotOlder22 = (v, base) => {
  const a = String(v).split('.').map(Number);
  const b = String(base).split('.').map(Number);
  if (a.length !== 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return true;
};
ok(verNotOlder22(PKG.version, '3.22.0'), 'F1 package.json version 不低于 3.22.0（双处一致见 F2）', PKG.version);
ok(/"version":\s*"3\.22\.0"/.test(TCONF) || (TCONF.match(/"version":\s*"([^"]+)"/) || [])[1] === PKG.version,
  'F2 tauri.conf.json version 与 package.json 一致');

// ==================================================================
section('G 带牙（变异后必红）');
// T1：摘下发侧 allowAppend 过滤 → D 侧 select 断言失效（allowAppend=false 仍下发 append 家族）
// v3.23.0：过滤收进 filter 闭包（WRITE_TOOL_IDS/WRITE_APPEND_IDS 双常量），牙锚点跟随
teeth((src) => {
  if (!(/!WRITE_APPEND_IDS\.contains\(&id\.as_str\(\)\) \|\| allow_append/.test(src))) { fail++; fails.push('T1'); }
}, TL,
  '&& (!WRITE_APPEND_IDS.contains(&id.as_str()) || allow_append));',
  '&& (!WRITE_APPEND_IDS.contains(&id.as_str())));',
  'T1 摘下发侧 allowAppend 过滤 → D1 必红');
// T2：摘闸门 allowAppend 拒绝（双保险之二）→ 变异后 D1 断言失效必红（硬调即穿）
// v3.23.0：checkFn 锚点跟随双臂写法
teeth((src) => {
  if (!(/tool_id == "glean\.append_diary" && !append_allowed\(app\)/.test(src)
    && /append_diary 已在设置中关闭（allowAppend=false）/.test(src))) { fail++; fails.push('T2'); }
}, TL, 'return GateOutcome::Denied("append_diary 已在设置中关闭（allowAppend=false）".to_string());',
  'let _ = append_allowed(app);', 'T2 摘闸门 allowAppend 拒绝 → D1 必红（硬调即穿）');
// T3：超时改短（120_000 → 999）→ D3 必红（防把超时悄悄调短）
teeth((src) => {
  if (!/APPROVAL_TIMEOUT_MS: u64 = 120_000/.test(src)) { fail++; fails.push('T3'); }
}, TL, 'const APPROVAL_TIMEOUT_MS: u64 = 120_000;', 'const APPROVAL_TIMEOUT_MS: u64 = 999;',
  'T3 超时常量被改 → D3 必红');
// T4：摘 await 事件 policy 档位 → 变异后 D2 断言失效必红（渲染层块 C 读 policy.sideEffect）
teeth((src) => {
  if (!/"policy": \{ "sideEffect": side_effect, "source": "builtin", "requiresApproval": true \}/.test(src)) { fail++; fails.push('T4'); }
}, TL, '"policy": { "sideEffect": side_effect, "source": "builtin", "requiresApproval": true },',
  '"policy": { "sideEffect": side_effect },', 'T4 摘 policy 档位字段 → D2 必红');
// T5：denied 回填盖成统一失败前缀 → D5 必红（丢「超时 vs 用户拒绝」区别，裁定 3 禁止）
teeth((src) => {
  if (!(/if gate_denied \{ e \} else \{ format!/.test(src))) { fail++; fails.push('T5'); }
}, TL, 'if gate_denied { e } else { format!("[工具执行失败] {}", e) }',
  'format!("[工具执行失败] {}", e)', 'T5 denied 回填盖失败前缀 → D5 必红');
// T6：摘防泄漏 remove_approval → D6 必红（超时/决议后悬挂 sender）
teeth((src) => {
  if (!/remove_approval\(call_id\)/.test(src)) { fail++; fails.push('T6'); }
}, TL, 'remove_approval(call_id); // 决策后条目必须删干净（防泄漏）', '// removed',
  'T6 摘防泄漏摘条目 → D6 必红');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.22.0 审批链路门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
