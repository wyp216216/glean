/**
 * _check_v3230_write2.js —— v3.23.0 门禁：迁移第三批收尾（meeting_extract_actions + create_folder）
 *
 * 断的是什么：
 *   A Electron 真源：ai/index.js wireWrite spec 三只；GleanTools createFolder 不进 MCP toolDefs（防外部写盘）
 *   B 数据：入库 JSON wireWrite 三只 + 与运行时注册表逐字节一致（防漂移）
 *   C Rust 执行面：exec_tool match 三只分流 / meeting 纯函数区（行动项行 / 小节定位 / 只追加 /
 *       纪要判定三签名 / char 空间头窗）/ create_folder（名称校验 / 父路径 / 越库 / recursive / 文案逐字）
 *   D Rust 闸门与下发：append 家族总闸双臂（create_folder 不挂闸）/ filter 白名单 / runnable 8 只
 *   E 版本：package.json = tauri.conf.json = 3.23.0
 *   F 带牙：六组变异（串工具 / 摘纪要判定 / 摘空清单守卫 / 摘越库防护 / create_folder 误挂总闸 /
 *       摘 meeting 总闸臂）都得红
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
const TM = read('tauri-poc/src-tauri/src/tools_migrate.rs');
const AIJS = read('ai/index.js');
const GT = read('tools/glean-tools.js');
const PKG = JSON.parse(read('package.json'));
const TCONF = read('tauri-poc/src-tauri/tauri.conf.json');
const LOCKED = JSON.parse(read('ai/tools-catalog.json'));

// ==================================================================
section('A Electron 真源（wireWrite spec 三只 + MCP 暴露面不回归）');
ok(/toWireTools\(\['glean\.append_diary',\s*'glean\.meeting_extract_actions',\s*'glean\.create_folder'\]\)/.test(AIJS),
  'A1 wireWrite spec 三只（运行时真值，绝不手抄）');
ok(/tool\.id === 'glean\.append_diary' \|\| tool\.id === 'glean\.meeting_extract_actions'/.test(AIJS),
  'A2 审批闸：meeting_extract_actions 纳入 allowAppend 总闸（与 append_diary 同口径）');
ok(/glean\.create_folder[\s\S]{0,1600}?sideEffect: 'write'/.test(AIJS),
  'A3 create_folder 注册为 write 档（走常规审批，不挂 allowAppend）');
ok(/★ 有意不进 toolDefs\(\)/.test(GT) && !/"?name: 'create_folder'/.test(GT),
  'A4 create_folder 刻意不进 MCP toolDefs（写文件夹不对外暴露）');

// ==================================================================
section('B 数据（入库 JSON wireWrite 防漂移）');
{
  const ww = LOCKED.wireWrite || [];
  const names = ww.map((w) => w && w.function && w.function.name);
  ok(Array.isArray(ww) && ww.length === 3, 'B1 wireWrite 恰 3 条', 'n=' + ww.length);
  ok(JSON.stringify(names) === JSON.stringify(['glean__append_diary', 'glean__meeting_extract_actions', 'glean__create_folder']),
    'B2 三只齐序', names.join(','));
  const meSch = ww[1] && ww[1].function && ww[1].function.parameters;
  ok(meSch && meSch.properties && meSch.properties.rel && meSch.properties.items
    && (meSch.required || []).indexOf('rel') >= 0 && (meSch.required || []).indexOf('items') >= 0,
    'B3 meeting_extract_actions schema（rel + items 必填）');
  const cfSch = ww[2] && ww[2].function && ww[2].function.parameters;
  ok(cfSch && cfSch.properties && cfSch.properties.name && (cfSch.required || []).indexOf('name') >= 0,
    'B4 create_folder schema（name 必填 + parent 可选）');
  ok(Array.isArray(LOCKED.wireRead) && LOCKED.wireRead.length === 5, 'B5 wireRead 仍 5 条（只读面不回归）');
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
      'B6 重跑导出器与入库 JSON 逐字节一致（不一致 → 重跑 node tools/catalog-export.js）');
  } catch (e) {
    ok(false, 'B6 重跑导出器失败', String(e && e.message).slice(0, 120));
  }
}

// ==================================================================
section('C Rust 执行面（exec_tool 分流 + 两工具逐字实现）');
ok(/fn exec_tool\(app: &AppHandle/.test(TL) && /"glean\.append_diary" => return exec_append_diary/.test(TL)
  && /"glean\.meeting_extract_actions" => return exec_meeting_extract_actions/.test(TL)
  && /"glean\.create_folder" => return exec_create_folder/.test(TL),
  'C1 exec_tool match 三只写工具分流（其余 wire 仍走只读 5）');
ok(/fn meeting_action_line/.test(TL) && /fn meeting_section_range/.test(TL)
  && /fn meeting_append_actions/.test(TL) && /fn meeting_is_minutes/.test(TL),
  'C2 meeting 纯函数四件套齐');
ok(/"- \[ \] \{\}"/.test(TL) && /trim_start_matches\('@'\)/.test(TL) && / 截止 \{\}/.test(TL),
  'C3 行动项行格式：`- [ ] text @owner 截止 YYYY-MM-DD`（owner 去 @ / 非法 due 不带截止）');
ok(/"rel 不能为空"/.test(TL) && /未找到文档：\{\}/.test(TL) && /读取失败：\{\}/.test(TL),
  'C4 meeting 执行面拒绝文案与 glean-tools.js callTool 逐字对齐');
ok(/MEET_MIN_CRITERIA: &str/.test(TL) && /「\| 参与人 \| 姓名 \|」表格行/.test(TL)
  && /「\*\*标签：\*\* 会议…」标签行/.test(TL) && /「## 议题」与「## 结论与决议」小节/.test(TL),
  'C5 MEET_MIN_CRITERIA 判定依据逐字节同源（用户被拒后知道补什么）');
ok(/不像会议纪要，未改动文件。/.test(TL) && /没抽到行动项（正文里没有可执行的决议）—— 未改动文件/.test(TL)
  && /已追加 \{\} 条行动项到 \{\}\{\}/.test(TL)
  && /（文末新建了「## 待办」小节）/.test(TL) && / 的「## 待办」小节末尾/.test(TL),
  'C6 meeting 成功 / 拒绝 / 空抽回填文案逐字对齐');
ok(/raw\.chars\(\)\.take\(1200\)/.test(TL),
  'C7 纪要判定头窗 = 前 1200 字符（char 空间切片，绝不切进 UTF-8 边界）');
ok(/meeting_is_minutes/.test(TL) && /\\\|\\s\*参与人\\s\*\\\|/.test(TL)
  && /\\\*\\\*标签：\\\*\\\*\\s\*会议/.test(TL) && /结论与决议\|结论\|决议/.test(TL),
  'C8 纪要三签名：参与人表 / 会议标签 / 议题+结论双段（任一命中即认）');
ok(/if list\.is_empty\(\) \{\s*\n\s*return None;/.test(TL),
  'C9 空清单守卫：抽不出 → None（绝不写空行 / 不改原文）');
ok(/"失败：未选择文档库"/.test(TL) && /"失败：文件夹名称不能为空"/.test(TL)
  && /名称不能包含/.test(TL) && /"失败：父路径不合法"/.test(TL)
  && /"失败：路径越出文档库范围"/.test(TL) && /同名文件夹已存在：\{\}/.test(TL)
  && /已新建文件夹：\{\}/.test(TL),
  'C10 create_folder 校验链与回填文案逐字对齐（含「失败：」前缀同 handler 口径）');
ok(TL.indexOf(".replace('\\\\', \"/\")") >= 0,
  'C11 parent 反斜杠统一成正斜杠（JS replace(/\\\\/g,"/") 同口径）');
ok(/trim_matches\('\/'\)/.test(TL) && /seg == "\." \|\| seg == "\.\."/.test(TL),
  'C12 parent 去首尾斜杠 + 逐段拒 . / ..（父路径不合法）');
ok(/create_dir_all\(&abs\)/.test(TL) && /recursive/.test(TL),
  'C13 recursive 建齐父级（AI 场景比 UI 单级更友好，mkdirSync recursive 同口径）');
ok(/match crate::ai_migrate::safe_join\(&root, &rel\) \{[\s\S]{0,120}失败：路径越出文档库范围/.test(TL),
  'C14 create_folder 越库防护走 safe_join 单一防线（锚 create_folder 的 match 形态，与 append_diary 区分）');
ok(/std::fs::write\(&abs, text\)/.test(TL) && /safe_join\(&root, &hit\)/.test(TL),
  'C15 meeting 写盘前 safe_join 越库防护（与 append_diary 同防线）');

// ==================================================================
section('D Rust 闸门与下发（append 家族总闸 / create_folder 常规审批 / runnable 8）');
ok(/const WRITE_APPEND_IDS: \[&str; 2\] = \["glean\.append_diary", "glean\.meeting_extract_actions"\]/.test(TL),
  'D1 append 家族常量恰 2 只');
ok(/const WRITE_TOOL_IDS: \[&str; 4\] = \[/.test(TL) && /"glean\.create_folder"/.test(TL)
  && /"glean\.reading_progress_set"/.test(TL),
  'D2 写工具集常量含 create_folder（v3.38.0 起共 4 只，+reading_progress_set）');
ok(/tool_id == "glean\.append_diary" && !append_allowed\(app\)/.test(TL)
  && /tool_id == "glean\.meeting_extract_actions" && !append_allowed\(app\)/.test(TL)
  && /meeting_extract_actions 已在设置中关闭（allowAppend=false）/.test(TL),
  'D3 闸门 append 家族双臂（create_folder 不挂总闸、走常规审批）');
ok(/requested\.iter\(\)\.any\(\|r\| WRITE_TOOL_IDS\.contains\(&r\.as_str\(\)\)\)/.test(TL)
  && /!WRITE_APPEND_IDS\.contains\(&id\.as_str\(\)\) \|\| allow_append/.test(TL),
  'D4 下发侧：请求面放行写工具集 + filter 内 append 家族受 allow_append（双保险之一）');
ok(/let side_effect = if WRITE_TOOL_IDS\.contains\(&tool_id\) \{ "write" \} else \{ "read" \}/.test(TL),
  'D5 三只写工具均按 write 档走审批弹层（渲染层块 C 契约面）');
{
  const m = TM.match(/const RUNNABLE_IDS: &\[&str\] = &\[([\s\S]*?)\];/);
  const ids = m ? (m[1].match(/"glean\.[a-z_]+"/g) || []) : [];
  ok(m && ids.length === 8 && ids.indexOf('"glean.meeting_extract_actions"') >= 0 && ids.indexOf('"glean.create_folder"') >= 0,
    'D6 runnable 集 = 8 只（工具卡不再谎报不可用）', 'ids=' + ids.join(','));
}

// ==================================================================
section('E 版本（双处一致 + 不回退）');
// v3.24.0 加强（不删）：钉死当期号 → 「不低于基线 + 双处一致」口径（v3.18.0 起的同款做法）
const verNotOlder = (v, base) => {
  const a = String(v).split('.').map(Number);
  const b = String(base).split('.').map(Number);
  if (a.length !== 3 || a.some(Number.isNaN)) return false;
  for (let i = 0; i < 3; i++) {
    if ((a[i] || 0) > (b[i] || 0)) return true;
    if ((a[i] || 0) < (b[i] || 0)) return false;
  }
  return true;
};
ok(verNotOlder(PKG.version, '3.23.0'), 'E1 package.json version 不低于 3.23.0（不回退）', PKG.version);
const tcVer = (TCONF.match(/"version":\s*"([^"]+)"/) || [])[1];
ok(tcVer === PKG.version, 'E2 tauri.conf.json version 与 package.json 双处一致', tcVer);

// ==================================================================
section('F 带牙（变异后必红）');
// T1：exec_tool 分流串工具（create_folder 错派 append_diary 实现）→ C1 必红（行为整串）
teeth((src) => {
  if (!(/"glean\.create_folder" => return exec_create_folder/.test(src))) { fail++; fails.push('T1'); }
}, TL, '"glean.create_folder" => return exec_create_folder(app, args),',
  '"glean.create_folder" => return exec_append_diary(app, args),',
  'T1 create_folder 串派 append 实现 → C1 必红');
// T2：摘纪要判定（meeting_is_minutes 恒真）→ C8 必红（任何文档都会被写行动项）
teeth((src) => {
  if (!(/if !meeting_is_minutes\(&raw\)/.test(src) && /不像会议纪要，未改动文件。/.test(src))) { fail++; fails.push('T2'); }
}, TL, 'if !meeting_is_minutes(&raw) {', 'if false {',
  'T2 摘纪要判定 → C8 必红（非纪要文档被写）');
// T3：摘空清单守卫 → C9 必红（空 items 也会写「## 待办」小节）
teeth((src) => {
  if (!(/if list\.is_empty\(\) \{\s*\n\s*return None;/.test(src))) { fail++; fails.push('T3'); }
}, TL, 'if list.is_empty() {\n        return None;\n    }', 'if false {',
  'T3 摘空清单守卫 → C9 必红（空抽也写盘）');
// T4：摘 create_folder 越库防护 → C14 必红（safe_join 换直拼；牙的 checkFn 必须复跑 C14 的组合断言）
teeth((src) => {
  if (!(/match crate::ai_migrate::safe_join\(&root, &rel\) \{[\s\S]{0,120}失败：路径越出文档库范围/.test(src))) { fail++; fails.push('T4'); }
}, TL, 'let abs = match crate::ai_migrate::safe_join(&root, &rel) {',
  'let abs = match Some(root.join(&rel)) {',
  'T4 create_folder 摘 safe_join → C14 必红（越库直写）');
// T5：create_folder 误挂 allowAppend 总闸 → D3/D4 断言失效必红（口径漂移）
teeth((src) => {
  if (!(/!WRITE_APPEND_IDS\.contains\(&id\.as_str\(\)\) \|\| allow_append/.test(src))) { fail++; fails.push('T5'); }
}, TL, '&& (!WRITE_APPEND_IDS.contains(&id.as_str()) || allow_append));',
  '&& allow_append));',
  'T5 create_folder 误挂总闸 → D4 必红（口径漂移）');
// T6：摘 meeting 总闸臂 → D3 必红（allowAppend=false 时硬调即穿）
teeth((src) => {
  if (!(/tool_id == "glean\.meeting_extract_actions" && !append_allowed\(app\)/.test(src)
    && /meeting_extract_actions 已在设置中关闭（allowAppend=false）/.test(src))) { fail++; fails.push('T6'); }
}, TL, 'return GateOutcome::Denied(\n            "meeting_extract_actions 已在设置中关闭（allowAppend=false）".to_string(),\n        );',
  'let _ = append_allowed(app);',
  'T6 摘 meeting 总闸臂 → D3 必红（硬调即穿）');

// ==================================================================
console.log('\n----------------------------------------');
console.log('v3.23.0 写工具集门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
