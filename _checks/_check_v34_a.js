'use strict';
// _check_v34_a.js —— v3.4.0 需求八条的门禁（A 批：静态锚 + 关键变异牙）
//   #1 预览态工具条让位系统钮  #2 AI 新建文件夹  #3 列表不展示图片
//   #4/#5 工作台切换先保存再回首页  #6 任务定时到期系统提醒  #7 内置 agent/skill/MCP 指南预置包
//   #8 待办全部用数据库（总览三图 / 徽标计数 / 模板 / 空态文案）
// 判据一律锚「独有整串」；变异走全局替换（split/join），锚不命中 → 变异空转显形为红，不许假绿。

const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond === true) { pass += 1; console.log('  \u2713 ' + label); return; }
  fail += 1; fails.push(label);
  console.log('  \u2717 ' + label + (extra ? '  [' + extra + ']' : ''));
}
function repAll(s, from, to) { const m = s.split(from).join(to); return m === s ? null : m; }
function hasTeeth(name, fn, src, mutated) {
  let pristine = false;
  try { pristine = fn(src) === true; } catch (_) { pristine = false; }
  if (mutated == null) { fail += 1; fails.push('[变异空转] ' + name); console.log('  \u2717 [变异空转] ' + name); return; }
  let mut = false;
  try { mut = fn(mutated) === true; } catch (_) { mut = false; }
  if (pristine === true && mut === false) { pass += 1; console.log('  \u2713 有牙：' + name + '  pristine=true mutated=false'); return; }
  fail += 1; fails.push('有牙红: ' + name);
  console.log('  \u2717 有牙红：' + name + '  pristine=' + pristine + ' mutated=' + mut);
}
function section(t) { console.log('\n---- ' + t + ' ----'); }

const RENC = readSrc('renderer.js');
const MAIN = readSrc('main.js');
const CSS = readSrc('styles.css');
const AIDX = readSrc('ai/index.js');
const GT = readSrc('tools/glean-tools.js');
const AG = readSrc('ai/agents.js');
// v3.16.0：内置预置包共源 JSON（Rust include_str 同一文件）
let PACK = null; try { PACK = JSON.parse(readSrc('ai/builtin-pack.json')); } catch (_) {}
const TASKS = readSrc('tasks/index.js');
const WB = readSrc('workbench/index.js');
const ST = readSrc('db/stats.js');
const IDXHTML = readSrc('index.html');
const stripJs = (s) => s; // 本门禁锚全在字符串/正则上，直接原文匹配（与 _check_v219_diag 的 stripJs 语义此处等价）

// ==================================================================
section('REQ#1 预览态工具条让位（V3.6 R5 对账：env() 让位退役 → 8px 呼吸边）');
// ==================================================================
// V3.6 R5（2026-10-23，差异表 D-3 裁决）：titleBarOverlay 退役 → 系统钮带不复存在，
// env() 让位锚消失，三处让位（#topbar/#zen-bar/.doc-toolbar）统一改 8px 呼吸边常量。
ok(/body\.reader-clean \.doc-toolbar \{[\s\S]{0,200}?padding-right:\s*8px;/.test(CSS),
  'A1 ★ reader-clean 态 .doc-toolbar 右端 8px 呼吸边（V3.6 R5：env() 让位退役）');
ok((CSS.match(/env\(titlebar-area-width/g) || []).length === 0,
  'A1b ★ 全仓 env(titlebar-area-width) 清零（系统钮带不复存在，锚失效）');
hasTeeth('A1 变异：env 让位塞回 → 应翻红（R5 后不再合法）',
  (s) => !/env\(titlebar-area-width/.test(s),
  CSS, repAll(CSS, 'body.reader-clean .doc-toolbar {\n  padding-right: 8px;\n}',
    'body.reader-clean .doc-toolbar {\n  padding-right: max(14px, calc(100vw - env(titlebar-area-width, 100vw) - env(titlebar-area-x, 0px)));\n}'));

// ==================================================================
section('REQ#2 AI 新建文件夹（create_folder）');
// ==================================================================
ok(/function createFolder\(parentRel, name\) \{/.test(GT), 'B1 glean-tools.createFolder 实现存在');
ok(/★ 有意不进 toolDefs\(\)/.test(GT) && !/"?name: 'create_folder'/.test(GT),
  'B2 ★ create_folder 刻意不进 toolDefs（MCP 暴露面不含写文件夹）');
ok(/fs\.mkdirSync\(abs, \{ recursive: true \}\)/.test(GT), 'B3 recursive 建齐父级');
ok(/path\.resolve\(root, parent, v\)/.test(GT) && /!abs\.startsWith\(root \+ path\.sep\)/.test(GT),
  'B4 越库防护（absOf 同款 root+sep 判据）');
ok(/id: 'glean\.create_folder'/.test(AIDX) && /summary: '在当前文档库内新建一个文件夹（会写盘，需你确认）'/.test(AIDX),
  'B5 ai/index.js 显式注册（GUI 工具注册表）');
ok(/id: 'glean\.create_folder'[\s\S]{0,1800}?sideEffect: 'write'/.test(AIDX),
  'B6 ★ sideEffect=write（每次调用过审批闸门；注册段含双 schema，窗口放宽到 1800）');
ok(/'glean\.create_folder',/.test(RENC), 'B7 渲染层 AI_CHAT_TOOL_IDS 已下发');
ok(/const AI_NET_TOOL_IDS = \['net\.hot_news', 'net\.fetch_url'\];/.test(RENC),
  'B8 net 工具拆到独立清单（文件工具与联网开关解耦）');
hasTeeth('B6 变异：id 改名 → 注册缺失（写工具必须经显式注册 + 审批闸门）',
  (s) => /id: 'glean\.create_folder'[\s\S]{0,1800}?sideEffect: 'write'/.test(s),
  AIDX, repAll(AIDX, "id: 'glean.create_folder',", "id: 'glean.create_folder_x',"));

// ==================================================================
section('REQ#3 列表不展示图片');
// ==================================================================
ok(/const shown = items\.filter\(\(it\) => matchesFilters\(it\) && !IMG_EXT_RE\.test\(String\(it\.file \|\| ''\)\)\);/.test(RENC),
  'C1 ★ renderList shown 过滤 IMG_EXT_RE（列表只出文档）');
hasTeeth('C1 变异：过滤条件删掉 → 图片回到列表',
  (s) => /const shown = items\.filter\(\(it\) => matchesFilters\(it\) && !IMG_EXT_RE\.test\(String\(it\.file \|\| ''\)\)\);/.test(s),
  RENC, repAll(RENC, 'matchesFilters(it) && !IMG_EXT_RE.test(String(it.file || \'\'))', 'matchesFilters(it)'));

// ==================================================================
section('REQ#4/#5 工作台切换：先保存再回首页');
// ==================================================================
ok(/v3\.5 #43：切换前 flush 收口（原 v3\.4 REQ#4\/#5 的「切类型台先保存」扩为\*\*所有标签切换\*\*/.test(RENC)
  && /if \(!\(await flushBeforeViewSwitch\(id\)\)\) return;/.test(RENC),
  'D1 ★ rail 切换前脏文档静默保存（v3.5 #43 收口为 flushBeforeViewSwitch：所有标签切换 + 失败取消，比旧实现更强）');
ok(/else if \(!overviewWant\) \{[\s\S]{0,200}?overviewWant = true;[\s\S]{0,200}?if \(isWritable\(\)\) setMode\('preview'\);/.test(RENC),
  'D2 ★ 残留态拉回工作台首页（总览接管 + 退可写档）');
ok(/if \(isWys\(\)\) flushWys\(\);/.test(RENC), 'D3 save 内 flushWys 仍在（防抖窗口不丢键）');
hasTeeth('D1 变异：切台保存删掉 → 脏文档直接被总览盖掉（用户以为存了）',
  (s) => /if \(!\(await flushBeforeViewSwitch\(id\)\)\) return;/.test(s),
  RENC, repAll(RENC, 'if (!(await flushBeforeViewSwitch(id))) return;', 'if (false) return;'));

// ==================================================================
section('REQ#6 任务定时到期系统提醒');
// ==================================================================
ok(/function scheduleReminders\(\) \{/.test(TASKS), 'E1 tasks 模块内调度器存在');
ok(/"SELECT id, title, plan_at_ms FROM tasks WHERE state = 'open' AND plan_at_ms IS NOT NULL"/.test(TASKS),
  'E2 只扫未完成 + 有计划时间的任务');
ok(/if \(typeof t\.unref === 'function'\) t\.unref\(\);/.test(TASKS), 'E3 timer unref（不阻塞进程退出）');
ok((TASKS.match(/scheduleReminders\(\);/g) || []).length === 7,
  'E4 ★ 调用恰 7 处（save 更新/新建 + remove + toggle + defer + 挂载首扫 + batch；v3.5 #7 + #13）', 'n=' + (TASKS.match(/scheduleReminders\(\);/g) || []).length);
ok(/notify: \(title, body\) => \{/.test(MAIN) && /Notification\.isSupported\(\)/.test(MAIN),
  'E5 main.js 注入 notify（系统 Notification + app:notice 双出口）');
hasTeeth('E4 变异：toggle 后不重排 → 完成任务到点仍弹提醒（幽灵提醒；v3.5 计划批起基线 7 处）',
  (s) => (s.match(/scheduleReminders\(\);/g) || []).length === 7,
  TASKS, repAll(TASKS, '    scheduleReminders(); // v3.4 REQ#6：完成任务 → 清其提醒；恢复 → 补排', ''));

// ==================================================================
section('REQ#7 内置 agent / skill / MCP 指南预置包');
// ==================================================================
// v3.16.0 加强：内置预置包抽为 ai/builtin-pack.json 双端共源（Electron require / Rust include_str 同一文件），
//   断言随迁不改语义：单源加载 + 键数/内容从 JSON 钉。
ok(/const BUILTIN_PACK = require\('\.\/builtin-pack\.json'\)\.files/.test(AG), 'F1 BUILTIN_PACK 单源加载（builtin-pack.json.files）');
ok(((PACK && PACK.files && Object.keys(PACK.files)) || []).filter((k) => k.indexOf('agents/') === 0).length === 4, 'F2 预置 4 个专家');
ok(((PACK && PACK.files && Object.keys(PACK.files)) || []).filter((k) => k.indexOf('skills/') === 0).length === 3, 'F3 预置 3 个技能');
const _guide = (PACK && PACK.files && PACK.files['skills/glean-tools-guide/SKILL.md']) || '';
ok(_guide.indexOf('Glean 工具与 MCP 接入指南') >= 0 && _guide.indexOf('mcp-server.js') >= 0,
  'F4 MCP 接入指南内置（含 mcp-server 接法）');
ok(/if \(fs\.existsSync\(abs\)\) continue;/.test(AG) && /seeded \+= 1;/.test(AG),
  'F5 scaffold 播种幂等（已存在即跳过，不覆盖用户改动）');
ok(/return \{ ok: true, exists: true, seeded: seeded \};/.test(AG), 'F6 播种数回传渲染层');
hasTeeth('F5 变异：播种改成无条件覆盖 → 用户改过的专家被抹掉',
  (s) => /if \(fs\.existsSync\(abs\)\) continue;/.test(s),
  AG, repAll(AG, 'if (fs.existsSync(abs)) continue;', 'void 0;'));

// ==================================================================
section('REQ#8 待办全部用数据库');
// ==================================================================
ok(/function todoTaskStats\(dbh, libraryId, opts\) \{/.test(ST), 'G1 db/stats.js todoTaskStats（聚合单一真源）');
ok(/todoTaskStats,/.test(ST), 'G2 已导出');
ok(/const ts = statsAgg\.todoTaskStats\(null, libId, \{ days: 30 \}\);/.test(MAIN),
  'G3 ★ overviewTodo 只编排（聚合经 statsAgg，main 零内联 SQL）');
ok(/function taskCountViaDb\(\) \{/.test(WB) && /FROM tasks WHERE library_id = \?"/.test(WB),
  'G4 workbench 待办徽标计数改查 tasks 表');
ok(/"SELECT SUM\(CASE WHEN state = 'done' THEN 1 ELSE 0 END\) AS done, "/.test(WB),
  'G5 徽标 SQL 口径（open/done 同源）');
ok(/key: 'byPriority', title: '按优先级分布'/.test(RENC),
  'G6 渲染层第三张图换 byPriority（来源文档分布随 md 口径退役）');
ok(/到「任务工作台」（＋ 新建任务）添加第一条任务/.test(RENC), 'G7 空态文案指到任务工作台');
{
  const tplBlock = MAIN.slice(MAIN.indexOf("id: 'todo'"), MAIN.indexOf("id: 'setting-card'"));
  // 判据钉「预置空 checkbox 行」的数组字面量（'- [ ] ',），引导文案里的「写 `- [ ]` 不会…」是说明文字，不算预置
  ok(tplBlock.length > 0 && !/'- \[ \] ',/.test(tplBlock) && /任务已全部迁移到数据库/.test(tplBlock),
    'G8 ★ 待办清单模板不再预置 checkbox（body 改引导页）');
}
ok(/任务提醒排程：/.test(TASKS), 'G9 提醒排程有 diag 留痕');
hasTeeth('G3 变异：overviewTodo 回退成内联聚合 → 聚合单一真源破防',
  (s) => /const ts = statsAgg\.todoTaskStats\(null, libId, \{ days: 30 \}\);/.test(s),
  MAIN, repAll(MAIN, 'const ts = statsAgg.todoTaskStats(null, libId, { days: 30 });', 'const ts = null;'));

// ==================================================================
section('旧账 · 审批卡「影响」行按工具给实话（TOOL_IMPACT_OVERRIDE）');
// ==================================================================
// 纯逻辑区抽取：与 _check_v213_toolui.js 同一对标记；标记区内不得引用外部变量。
//   ★ 变异牙不钉字面量、钉**行为** —— 对变异后的源码重新抽一次 PURE 再跑用例，
//     防止「改注释 / 改同义实现」把牙弄死（本仓高频自伤源之一）。
const PB = '/* v2.13_M2.3b_PURE_BEGIN */';
const PE = '/* v2.13_M2.3b_PURE_END */';
const PURE_NAMES = ['aiToolRiskMeta', 'aiToolImpactOverride', 'TOOL_IMPACT_OVERRIDE', 'aiToolLibPath', 'aiToolMatchText'];
function pureOf(src) {
  const a = src.indexOf(PB);
  const b = src.indexOf(PE);
  if (a < 0 || b <= a) return null;
  try { return new Function(src.slice(a + PB.length, b) + '\nreturn {' + PURE_NAMES.join(', ') + '};')(); }
  catch (_) { return null; }
}
const PURE = pureOf(RENC);
ok(!!PURE, 'I0 纯逻辑区完整可取（renderer.js 的 v2.13_M2.3b 标记块）');
if (PURE) {
  const w = (id, args) => PURE.aiToolRiskMeta('write', args || {}, id);
  const GEN_W = '会写入本地数据（范围见下方参数）';
  const GEN_D = '高危：命令 / 目标路径 / 外发域名见下方参数';
  // ① 本版新工具：说清「建在哪」
  const cf1 = w('glean.create_folder', { parent: '日记', name: '项目资料' });
  ok(cf1.impact === '会在库内新建文件夹「日记/项目资料」',
    'I1 ★ create_folder：影响行说清「建在哪」，不再是含糊的「会写入本地数据」', cf1.impact);
  ok(w('glean.create_folder', { name: '临时' }).impact === '会在库内新建文件夹「临时」',
    'I2 parent 缺省 → 只报文件夹名（不拼出「/临时」）');
  ok(w('glean.create_folder', { parent: '/日记/', name: 'a\\b' }).impact === '会在库内新建文件夹「日记/a/b」',
    'I3 路径归一：首尾斜杠去掉、反斜杠转正斜杠');
  ok(w('glean.create_folder', {}).impact === GEN_W,
    'I4 ★ 拿不到 name → 回落通用文案（绝不编一个空文件夹名）', w('glean.create_folder', {}).impact);
  // ② 追加日记 / 抽行动项
  ok(/今天的日记/.test(w('glean.append_diary', { content: 'x' }).impact),
    'I5 append_diary 未给日期 → 说「今天的日记」');
  ok(/「2026-10-01」的日记/.test(w('glean.append_diary', { content: 'x', date: '2026-10-01' }).impact),
    'I6 append_diary 带日期 → 说清是哪一天');
  ok(/追加 3 条行动项/.test(w('glean.meeting_extract_actions', { rel: 'a.md', items: [1, 2, 3] }).impact),
    'I7 meeting_extract_actions：条数取自 items 实长（不写死 1 条）');
  ok(w('glean.meeting_extract_actions', { rel: 'a.md' }).impact === GEN_W,
    'I8 items 缺失 → 回落通用文案（不编条数）');
  // ③ danger 档的谎报修正
  const sb = PURE.aiToolRiskMeta('danger', {}, 'glean.storyboard_generate');
  ok(sb.impact.indexOf('命令') < 0 && /不改库内任何文档/.test(sb.impact),
    'I9 ★ danger 通用行「命令 / 目标路径」对 storyboard_generate 是谎报 → 已换成实话', sb.impact);
  // ④ 未登记的一律原样兜底（防「顺手替别的工具编文案」）
  ok(w('some.unknown_tool', { kind: 'k' }).impact === GEN_W, 'I10 未登记工具：write 影响行逐字走通用兜底');
  ok(PURE.aiToolRiskMeta('danger', {}, 'some.unknown_tool').impact === GEN_D,
    'I11 未登记工具：danger 影响行逐字走通用兜底');
  ok(PURE.aiToolImpactOverride('', {}) === '' && PURE.aiToolImpactOverride(null, null) === '',
    'I12 无 toolId（元数据表未落地）→ 空串，绝不按 wire 名反猜');
  // ⑤ 徽标不被本表污染（纪律①：通用兜底逐字不动）
  ok(cf1.badge === '写入操作 · 会写入本地数据（范围见下方参数）',
    'I13 ★ 徽标仍走通用口径（本表只碰「影响」行，字段各管各的）', cf1.badge);
  // ⑥ 有牙（行为级：对变异源码重抽 PURE 再跑同一用例）
  const caseCf = (s) => {
    const p = pureOf(s);
    return !!p && p.aiToolRiskMeta('write', { parent: '日记', name: '项目资料' }, 'glean.create_folder').impact
      === '会在库内新建文件夹「日记/项目资料」';
  };
  hasTeeth('I1 有牙：write 分支不吃覆盖表 → create_folder 回到含糊文案',
    caseCf, RENC, repAll(RENC,
      "impact: aiToolImpactOverride(toolId, args) || '会写入本地数据（范围见下方参数）',",
      "impact: '会写入本地数据（范围见下方参数）',"));
  const caseDanger = (s) => {
    const p = pureOf(s);
    return !!p && p.aiToolRiskMeta('danger', {}, 'glean.storyboard_generate').impact.indexOf('命令') < 0;
  };
  hasTeeth('I9 有牙：danger 分支不吃覆盖表 → storyboard 回到「命令 / 目标路径」',
    caseDanger, RENC, repAll(RENC,
      "impact: aiToolImpactOverride(toolId, args) || '高危：命令 / 目标路径 / 外发域名见下方参数',",
      "impact: '高危：命令 / 目标路径 / 外发域名见下方参数',"));
  const caseNoName = (s) => {
    const p = pureOf(s);
    return !!p && p.aiToolRiskMeta('write', {}, 'glean.create_folder').impact === GEN_W;
  };
  hasTeeth('I4 有牙：路径帮手不再判空 → 无 name 也硬编出「（未命名）」',
    caseNoName, RENC, repAll(RENC,
      "  if (!n) return '';\n  return p ? (p + '/' + n) : n;",
      "  if (!n) return '（未命名）';\n  return p ? (p + '/' + n) : n;"));
}

// ==================================================================
section('横切红线');
// ==================================================================
ok((MAIN.match(/ipcMain\.handle\(/g) || []).length === 38,
  'H1 main.js ipcMain.handle 计数 36（V3.6 R5：+3 红绿灯窗控通道 win:*，其余仍走模块内 register）');
// 判据钉**代码行**（行首 const/let/var + require），头注释里的「不 require('electron')」字样不参与
//   （裸字符串判据会被注释救活 —— 与 _check_v219_diag 同款教训）
ok((TASKS.match(/(?:^|\n)\s*(?:const|let|var)\s[^\n]*require\('(?:electron|fs)'\)/g) || []).length === 0,
  'H2 tasks 模块代码零 electron / 零 fs require（ctx 注入红线未破）');
ok((WB.match(/(?:^|\n)\s*(?:const|let|var)\s[^\n]*require\('electron'\)/g) || []).length === 0,
  'H3 workbench 模块零 electron require（fs 是本模块既有读写面，不在红线内）');

console.log('\n==================================================');
console.log('  v3.4.0 A 批门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败明细：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('==================================================');
process.exit(fail ? 1 : 0);
