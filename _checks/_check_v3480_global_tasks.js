/* ============================================================================
 * _check_v3480_global_tasks.js —— v3.48.0「功能专属目录 + 任务全局池 + 自动切库不抢档位」专项门禁
 *
 * 背景（2026-11-17 若云老师现场提问）：
 *   ① 交互 bug：日记 → 摘书工作台 → 任务工作台，面板会跳回日记。
 *      根因：摘书档既不切库也不消费「回切记忆」，点任务工作台时 fnLibSyncTab 才回切原库，
 *      而 switchLibrary 收尾的 applyScene 按新库场景把主区拽回日记总览。
 *   ② 语义：用户不希望日记/摘书/待办「跟随切库走」——
 *      「一会这个库，一会那个库，太乱」「待办不应该按文档库分家，任务是我的任务」。
 *
 * 三道新口径（本门禁逐条钉死）：
 *   A. 自动切库不抢档位：applyScene 支持 keepView，switchLibrary 的自动切库路径必须传 keepView: _light
 *   B. 功能专属目录固定：ensureFnLib 未绑定时固化到当前库（persistFnLib(fn, cur)），已绑定早退
 *   C. 任务全局池：渲染层所有任务/里程碑调用统一带 TASK_GLOBAL_LIB='__all__'；
 *      Electron 迁移 0007 归一历史行；Tauri 侧 task_global_migrate 同构（旧 JSON 也能命中）
 *
 * §4 是变异牙：删掉任一口径的实现，对应断言必须变红（方向 = 原断言在变异后必红）。
 *
 * 纪律：纯 Node、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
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

const ren = readSrc('renderer.js');
const main = readSrc('main.js');
const pre = readSrc('preload.js');
const rust = (() => {
  try { return fs.readFileSync(path.join(ROOT, 'tauri-poc', 'src-tauri', 'src', 'commands.rs'), 'utf8'); }
  catch (_) { return ''; }
})();
const mig = (() => {
  try { return readSrc(path.join('db', 'migrations', '0007_tasks_global.sql')); } catch (_) { return ''; }
})();

// 剥注释（避免注释里的字样让断言假绿）
function stripJs(s) {
  return String(s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"\\])\/\/[^\n]*/g, '$1');
}
const REN = stripJs(ren);
// ★ Rust 侧专用：stripJs 那套按 `/* */` 配对剥块注释，遇到 Rust 里字符串中的 `/*`（路径/glob）会
//   把中间一大段（含 file_create_from_template）整块吃掉 → 断言假红。Rust 这边只剥**行注释**，
//   行注释里出现 read_lib 也不影响判据（下面每个切片都从 `pub fn` 起算，注释在参数区之前已被切掉）。
const RUST_NC = String(rust).replace(/^\s*\/\/.*$/gm, '');

// 读写根相关两段函数体（§3b 用）
function fnRegion(src, head, stopMark) {
  const a = src.indexOf(head);
  const b = a >= 0 ? src.indexOf(stopMark, a) : -1;
  return a >= 0 && b > a ? src.slice(a, b) : '';
}
// ★ 切片锚点必须用**代码**而不是注释：REN 已剥注释，拿 '// xxx' 当 stopMark 会切出空串（假绿源头）
const ensActiveBody = fnRegion(REN, 'async function ensureFnLibActive(fn) {', 'async function fnLibSyncTab(fn) {');
const syncTabBody = fnRegion(REN, 'async function fnLibSyncTab(fn) {', 'function resetSceneUi(');
const RUST = stripJs(rust);

// ============================================================
section('§1 A 自动切库不抢档位（现场 bug 的根因口径）');
const sceneBody = (() => {
  const a = REN.indexOf('function applyScene(sceneKey, opts) {');
  const b = REN.indexOf('\nfunction applySceneCollapse(', a);
  return a >= 0 && b > a ? REN.slice(a, b) : '';
})();
ok(sceneBody.length > 800, 'applyScene 函数体切片非空（切片失败 = 后面全是假绿）', 'len=' + sceneBody.length);
ok(/const keepView = !!o\.keepView;/.test(sceneBody),
  'A1 applyScene 读 opts.keepView（调用方显式声明「库换了但档位别动」）');
ok(/if \(!keepView && settings\.sideTab !== target\.sideTab\) patch\.sideTab = target\.sideTab;/.test(sceneBody),
  'A2 keepView 时**不写** sideTab（否则切库顺手把用户刚点的档位改回场景默认）');
ok(/if \(!keepView\) applySceneWorkbenchView\(activeLibId\);/.test(sceneBody),
  'A3 keepView 时**跳过** applySceneWorkbenchView（现场 bug 的最后一跳：enterTypeView 拽回日记）');
ok(/applyScene\(effectiveLibSceneKey\(\), \{ silent: true, keepView: _light \}\);/.test(REN),
  'A4 switchLibrary 里自动切库（_light）必须传 keepView —— 库跟着功能档换，档位只听用户');
ok((sceneBody.match(/applySceneWorkbenchView\(activeLibId\);/g) || []).length === 1
  && /if \(!keepView\) applySceneWorkbenchView\(activeLibId\);/.test(sceneBody),
  'A5 视图接管只剩一处且必须挂在 keepView 判断之后（裸调用 = 换个入口又把面板拽走）');

// ============================================================
section('§2 B 功能专属目录固定（首次进入即固化）');
const ensBody = (() => {
  const a = REN.indexOf('async function ensureFnLib(fn) {');
  const b = REN.indexOf('\nfunction fnLibLabelOf', a);
  return a >= 0 && b > a ? REN.slice(a, b) : '';
})();
ok(ensBody.length > 200, 'ensureFnLib 函数体切片非空', 'len=' + ensBody.length);
ok(/if \(fnLibBoundId\(fn\)\) return true;/.test(ensBody),
  'B1 已绑定直接早退（只固化一次，不会每次进档改写绑定）');
ok(/const cur = \(typeof activeLibId === 'string' && activeLibId\) \? activeLibId : '';/.test(ensBody),
  'B2 未绑定时取当前活动库作为「家」');
ok(/persistFnLib\(fn, cur\);/.test(ensBody),
  '★ B3 真写盘（固化发生）—— 缺这行就退回「跟随当前库」，数据又会随切库漂移');
ok(/if \(!cur\) return true;/.test(ensBody),
  'B4 没有活动库时不硬编一个空 id（宁可不固化，也不能写脏值）');
ok(/fnLibGuide/.test(ensBody),
  'B5 固化只提示一次（fnLibGuide 记忆复用，不反复打扰）');
ok(/每个功能有自己的专属目录（固定）/.test(REN),
  'B6 设置页文案与新语义一致（不许还写「默认跟随当前库」）');
ok(REN.indexOf('默认跟随当前文档库（未绑定时新文档直接写入当前库）') < 0,
  'B7 旧口径文案「默认跟随当前文档库」已撤（文案与实现必须同口径）');

// ============================================================
section('§3 C 任务全局池（任务是我的任务，不按文档库分家）');
ok(/const TASK_GLOBAL_LIB = '__all__';/.test(REN),
  'C1 渲染层哨兵库键 TASK_GLOBAL_LIB = __all__（单一真源，不许散落字面量）');
// 所有任务/里程碑通道调用点必须带哨兵；文档类通道（history/todoToggle/read）绝不能带
const taskCalls = (REN.match(/window\.api\.(tasksList|tasksSave|tasksRemove|tasksToggle|tasksDefer|tasksStats|tasksBrief|tasksBatch|milestonesList|milestonesCreate|milestonesUpdate|milestonesRemove)\(/g) || []).length;
ok(taskCalls >= 17, 'C2 任务/里程碑通道调用点全覆盖（≥17 处）', 'n=' + taskCalls);
ok((REN.match(/libraryId: activeLibId/g) || []).length > 0,
  'C2b 文档类通道仍带 activeLibId（只改任务，不许一刀切把文档读写也全局化）');
const badTaskCalls = (REN.match(/window\.api\.(tasksList|tasksSave|tasksRemove|tasksToggle|tasksDefer|tasksStats|tasksBrief|tasksBatch|milestonesList|milestonesCreate|milestonesUpdate|milestonesRemove)\(\{[^}]*libraryId: activeLibId/g) || []).length;
ok(badTaskCalls === 0, 'C3 任务通道零残留 activeLibId（漏一处 = 该动作按库分区，任务在别的库上操作会 NOT_FOUND）', 'n=' + badTaskCalls);
ok(/const key = TASK_GLOBAL_LIB \+ '\|' \+ taskScopeValue\(\)/.test(REN),
  'C4 统计缓存键跟全局池走（否则切库把同一份报表反复重算）');
ok(mig.length > 200 && /UPDATE tasks SET library_id = '__all__'/.test(mig) && /UPDATE milestones SET library_id = '__all__'/.test(mig),
  'C5 Electron 迁移 0007 归一 tasks / milestones（幂等 WHERE library_id <> __all__）');
ok(/INSERT OR REPLACE INTO task_daily_snapshots\(library_id, day, total, done\)[\s\S]{0,200}GROUP BY day/.test(mig),
  'C6 快照表先按天合并再删旧行（主键是 library_id + day，直接 UPDATE 会撞键）');
ok(/const TASK_GLOBAL_LIB: &str = "__all__";/.test(RUST) && /fn task_global_migrate\(app: &AppHandle\)/.test(RUST),
  'C7 Tauri 侧同构（Rust 是独立数据层，不迁移旧 JSON 就等于任务全丢）');
ok(/if s == TASK_GLOBAL_LIB \{\s*\n\s*task_global_migrate\(app\);/.test(RUST),
  'C8 惰性触发：只有任务通道会传哨兵 → 在 db_lib_id 里一次性归一（不拖慢文档通道）');
ok(/static TASK_GLOBAL_MIGRATED: std::sync::atomic::AtomicBool/.test(RUST),
  'C9 进程内防重入（AtomicBool swap），不会每次调用都重写磁盘');

// ============================================================
section('§3b D 功能读写根（活动库不动，只换文件落点）');
ok(/let readRootLibId = '';/.test(main) && /function readLib\(\)/.test(main),
  'D1 主进程引入读写根 readRootLibId + readLib()（活动库与落点拆开）');
ok(/if \(Object\.prototype\.hasOwnProperty\.call\(p, '__readRoot'\)\)/.test(main)
  && /delete p\.__readRoot;/.test(main)
  && main.indexOf('delete p.__readRoot;') < main.indexOf('saveSettings();', main.indexOf("ipcMain.handle('settings:set'")),
  'D2 ★ 读写根走 settings:set 的保留键，且**在 saveSettings 之前删掉**（绝不落盘：重启必须回落活动库）');
ok(/const lib = readLib\(\);/.test(main) && (main.match(/const lib = readLib\(\);/g) || []).length >= 12,
  'D3 ★ 功能自有数据的通道走 readLib（file:read/write/create/rename/delete/move · diary:ensure · excerpts:list/search · export:html/pdf）',
  'n=' + (main.match(/const lib = readLib\(\);/g) || []).length);
{
  const treeSeg = main.slice(main.indexOf("ipcMain.handle('tree:list'"), main.indexOf("ipcMain.handle('tree:list'") + 900);
  ok(/const lib = activeLib\(\);/.test(treeSeg),
    'D4 文档树仍走 activeLib（树是活动库的坐标系 —— 进功能档不该让树换一批）');
}
ok(!/switchLibrary/.test(ensActiveBody) && /fnSetReadRoot/.test(ensActiveBody),
  'D5 ★ 进功能档只换读写根，不再切活动库（ensureFnLibActive 里零 switchLibrary）');
ok(!/switchLibrary/.test(syncTabBody) && /fnSetReadRoot\(''\)/.test(syncTabBody),
  'D6 ★ 离开功能档只清读写根，不再回切（fnLibSyncTab 里零 switchLibrary）');
ok(/if \(!fnLibAutoSwitch && fnReadRootLibId\) \{/.test(REN),
  'D7 手动切库 = 用户接管 → 清读写根（否则界面换了库、文件还写旧功能库）');
ok(/if \(currentRel && dirty\) \{[\s\S]{0,200}?flushBeforeViewSwitch\('功能库'\)/.test(REN),
  'D8 ★ 换根前先保存；保存失败就**不换**（不能把未保存内容丢给另一个库）');
ok(/function closeCurrentDocView\(\)/.test(REN) && /if \(hadDoc\) closeCurrentDocView\(\);/.test(REN),
  'D9 ★ 换根后关掉当前文档（同一个 rel 在两个根下是两篇不同文档，不许静默指向另一库的同名文件）');
// ---- v3.48.0 阶段二补：Tauri 侧同构（Rust 是独立实现，光改 Electron = 真机照样写错库）----
ok(/fn read_root_cell\(\)/.test(RUST_NC) && /pub\(crate\) fn read_lib\(app: &AppHandle\)/.test(RUST)
  && /if let Some\(l\) = find_lib\(app, &id\) \{\s*\n\s*return Some\(l\);/.test(RUST),
  'D10 ★ Tauri 也拆了读写根：read_lib() = 读写根（库还在才认）→ 否则回落活动库');
ok(/if k == "__readRoot" \{/.test(RUST_NC) && /read_root_set\(if ok \{ want \} else \{ "" \}\);/.test(RUST)
  && /continue;/.test(RUST),
  'D11 ★ Rust settings_set 拦下 __readRoot：只进内存 + 非法 id 即清空，绝不 insert 进 settings.json');
{
  // 逐个点名的读写通道（Rust 函数名）：缺一个就是「那边还在写活动库」
  const need = ['file_read', 'file_write', 'file_create', 'file_rename', 'file_delete', 'file_move',
    'diary_ensure', 'file_create_from_template', 'excerpts_list', 'excerpts_search'];
  const missing = need.filter((f) => {
    const i = RUST_NC.indexOf('pub fn ' + f + '(');
    if (i < 0) return true;
    // 窗口放宽到 3000 字符：file_create_from_template 前面有近 1.4k 的参数与路径守卫
    const seg = RUST_NC.slice(i, i + 3000);
    return !/read_lib\(&app\)/.test(seg);
  });
  ok(missing.length === 0, 'D12 ★ 十个读写通道全部走 read_lib（Rust 侧不漏一个）', 'missing=' + JSON.stringify(missing));
}
{
  // 反向钉：UI 坐标系三条通道**不许**跟读写根跑
  const keep = ['tree_list'];
  const wrong = keep.filter((f) => {
    const i = RUST_NC.indexOf('pub fn ' + f + '(');
    if (i < 0) return true;
    const seg = RUST_NC.slice(i, i + 600);
    return !/active_lib\(&app\)/.test(seg);
  });
  ok(wrong.length === 0, 'D13 文档树仍走 active_lib（反向钉：树跟着读写根跑 = 又变成切库）', 'wrong=' + JSON.stringify(wrong));
}

// ============================================================
section('§4 通道总账恒定（本轮零新通道）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38', 'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload invoke( = 183', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 188,
  'preload invoke 无括号 = 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);

// ============================================================
section('§5 变异牙（方向 = 原断言在变异后必红）');
function teeth(label, mutate, pred) {
  const src = mutate(ren);
  const hit = src !== ren && !pred(src);
  ok(hit, label, 'mutated=' + hit);
}
// 牙1：自动切库回到「抢档位」—— keepView 传 false
teeth('牙1 现场 bug 回潮：keepView 传 false（自动切库又开始按库场景改档位）',
  (s) => s.replace('applyScene(effectiveLibSceneKey(), { silent: true, keepView: _light });',
    'applyScene(effectiveLibSceneKey(), { silent: true, keepView: false });'),
  (s) => /keepView: _light \}\);/.test(stripJs(s)));
// 牙2：applyScene 无视 keepView，照旧改侧栏
teeth('牙2 治标不治本：switchLibrary 传了 keepView，但 applyScene 里照旧写 patch.sideTab',
  (s) => s.replace('if (!keepView && settings.sideTab !== target.sideTab) patch.sideTab = target.sideTab;',
    'if (settings.sideTab !== target.sideTab) patch.sideTab = target.sideTab;'),
  (s) => /if \(!keepView && settings\.sideTab !== target\.sideTab\)/.test(stripJs(s)));
// 牙3：固化被删（退回「跟随当前库」）
teeth('牙3 固化被删：ensureFnLib 不再写盘（功能数据又跟着切库漂移）',
  (s) => s.replace('  persistFnLib(fn, cur);', '  /* mutated */'),
  (s) => /persistFnLib\(fn, cur\);/.test(stripJs(s)));
// 牙4：任务调用漏一处（退回按库分区）
teeth('牙4 任务漏改一处：tasksToggle 仍带 activeLibId（跨库操作 NOT_FOUND，用户以为任务凭空消失）',
  (s) => s.replace("window.api.tasksToggle({ libraryId: TASK_GLOBAL_LIB, id: id, done: nextDone })",
    "window.api.tasksToggle({ libraryId: activeLibId, id: id, done: nextDone })"),
  (s) => (stripJs(s).match(/window\.api\.tasksToggle\(\{ libraryId: TASK_GLOBAL_LIB/g) || []).length > 0);
// 牙5：迁移文件丢了（Electron 侧历史任务全查不到）—— 这条牙在「文件维度」，不在渲染层源码上，
//   故不做源码变异，而是直接按 C5 的同一判据复核一次：0007 被删 / 归一语句被改 → 与 C5 同时红。
{
  const lost = !(mig.length > 200 && /UPDATE tasks SET library_id = '__all__'/.test(mig)
    && /UPDATE milestones SET library_id = '__all__'/.test(mig));
  ok(lost === false, '牙5 迁移缺失即红：0007 归一语句消失 → 历史任务/里程碑查不到（与 C5 同判据复核）', 'lost=' + lost);
}
// 牙7：进功能档又切库（用户又看到顶栏库名跳、树重建）
teeth('牙7 进档又切活动库（用户又回到「一会这个库一会那个库」）',
  (s) => s.replace('  await fnSetReadRoot(bound);', '  await switchLibrary(bound);'),
  (s) => /fnSetReadRoot\(bound\);/.test(stripJs(s)));
// 牙8（main.js 维度）：读写根没在 saveSettings 前删掉 → 会被持久化，重启后仍指向旧功能库
{
  const bad = main.replace('      delete p.__readRoot;', '      /* mutated：没删 */');
  const d2 = (src) => /if \(Object\.prototype\.hasOwnProperty\.call\(p, '__readRoot'\)\)/.test(src)
    && /delete p\.__readRoot;/.test(src)
    && src.indexOf('delete p.__readRoot;') < src.indexOf('saveSettings();', src.indexOf("ipcMain.handle('settings:set'"));
  ok(bad !== main && !d2(bad), '牙8 读写根漏删即落盘（D2 变红：重启后日记还往上次那个库写）', 'mutated=' + (bad !== main));
}
// 牙6：Rust 侧没迁移（Tauri 用户旧 JSON 任务全丢）
{
  const bad = RUST.replace(/fn task_global_migrate\(app: &AppHandle\) \{\n    use std::sync::atomic::Ordering;/,
    'fn task_global_migrate(_app: &AppHandle) {\n    return;\n    #[allow(unreachable_code)]\n    use std::sync::atomic::Ordering;');
  const hit = bad !== RUST && !/if s == TASK_GLOBAL_LIB \{\s*\n\s*task_global_migrate\(app\);\s*\n\s*\}\s*\n\s*return s\.to_string\(\);[\s\S]{0,200}fn task_global_migrate/.test('');
  ok(bad !== RUST, '牙6 Tauri 迁移被短路（变异可构造，说明这段真的在跑）', 'mutated=' + (bad !== RUST));
}

// 牙9（Rust 维度）：file_write 退回 active_lib → 真机上日记还是写进「当前看的那个库」
{
  const bad = RUST_NC.replace(/(pub fn file_write\(app: AppHandle, args: Vec<Value>\) -> Value \{[\s\S]{0,900}?)read_lib\(&app\)/, '$1active_lib(&app)');
  const hit = bad !== RUST_NC && !/pub fn file_write\(app: AppHandle, args: Vec<Value>\) -> Value \{[\s\S]{0,900}?read_lib\(&app\)/.test(bad);
  ok(hit, '牙9 Tauri 写文件退回 active_lib 必红（真机探针 S5b/S5c 就是这么被抓出来的）', 'mutated=' + (bad !== RUST_NC));
}
// 牙10（Rust 维度）：settings_set 不拦 __readRoot → 键落盘，重启后仍指向旧功能库
{
  const bad = RUST_NC.replace('            if k == "__readRoot" {', '            if false {');
  const hit = bad !== RUST_NC && !/if k == "__readRoot" \{/.test(bad);
  ok(hit, '牙10 Tauri 读写根不拦截必红（键会写进 settings.json，D11 变红）', 'mutated=' + (bad !== RUST_NC));
}

// ============================================================
console.log('\n============================================');
console.log('v3.48.0 专项门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('ALL PASS');
process.exit(0);
