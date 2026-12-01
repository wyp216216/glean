/* ============================================================================
 * _check_v219_diag.js —— v2.19 跨源一致性钉：main.js「N 通道」diag 摘要 ⟷ 模块内活代码计数 ⟷ 启动脚本期望
 *
 * 立此钉的由来（本批实测踩到）：
 *   v2.19 A 批B 把 ai 通道从 16 加到 26，只改了 ai/index.js 自己的 log，**漏改 main.js:2742 的
 *   diag 摘要**（仍写 16）。而 _launch_check2180.sh 读的正是 main.js 这行 → 会把陈旧值固化进验收。
 *   根因不是「改漏了」，是**没有任何机制在「加通道」这件事上提醒同步 diag**。
 *
 * 本钉的口径（★ 不写死数字）：
 *   对每个「diag 摘要 ⟷ 单一模块文件」的配对，断言
 *       main.js 里 `X 模块已挂载（N 通道` 的 N
 *     == 该模块文件里 **活代码** 的 `ipcMain.handle(` 计数。
 *   将来再加/删通道而忘了同步 main.js 的 diag → 本钉自动翻红，不需要人记得回来改数字。
 *
 * ★★ 必须 codeOnly 去注释后再数（本仓已踩过「自我说明注释被 grep 误判」的坑）：
 *    各模块文件头/注释里都出现过 `ipcMain.handle(` 字样（例如说明「本模块不直接 ipcMain.handle」）。
 *    直接 match 原始源码会把注释算进去 —— 实测 workbench raw=9 / code=8、history raw=5 / code=4、
 *    prompts raw=4 / code=3、git raw=5 / code=4、ai-ext raw=3 / code=2、cloud raw=9 / code=8、
 *    desktop-bubble raw=5 / code=4，全都因注释多算 1 条 → 断言会恒假。
 *
 * ★ 启动脚本（_launch_check300.sh）写死的期望值也必须与同一计数一致：
 *    启动脚本是**独立证据链**，不该从被测源码派生期望值（派生 = 两条证据链退化成一条）；
 *    故保持写死 + 由本钉钉住「写死的数 == 模块计数」，三处（ai 源 / main.js diag / 启动脚本）漏改任一处都翻红。
 *
 * 未纳入的模块（无法可靠计数，故不为泛化引入脆弱映射）：
 *   · db  ：4 条 stats:* 通道注册在 **main.js 本体**（:2216-2234 statsShell(...)），不在 db/ 模块文件里
 *           → 「diag ⟷ 模块文件」的映射不成立，不纳入。
 *
 *   ★ sync 已于本批纳入（原先不纳入的由来 + 现状）：
 *     v2.19 出包前核到 sync/index.js 有 16 条 handle（sync:* 11 / image:* 3 / assets:* 2），
 *     而 main.js 却写「12 通道」。git log -S 追到该串 **v2.7.0（9c36cc7）引入时 sync 已是 14** →
 *     **引入即错、从未对过**（历史遗留错误首次被机制暴露，非 v2.19 回归）。本批已订正为 16
 *     （main.js + 启动脚本 + 本钉三处同源），故 sync 现纳入 MODS。
 *
 *   · desktop-bubble：✓ 在 §A（main.js diag ⟷ 模块文件）里钉住；但 _launch_check300.sh 本就不含它的
 *     chk（非本批范围），故 §B（启动脚本独立证据链）不纳入，靠 NOT_IN_LAUNCH 显式排除（见下）。
 *
 * 纪律：纯 Node 可跑（env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v219_diag.js）。
 *   有牙自证必传 boolean（pred 返回 boolean；传对象会因 '[object Object]' 相同而误判牙失效）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
// ★ 有牙自证：pred 必须返回 boolean
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a === true && b === false, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
// ★ 变异全局替换（String.replace 只替首处）
const repAll = (s, a, b) => String(s == null ? '' : s).split(a).join(b);
// ★ 扫描类断言先剥注释（模块文件注释里出现 ipcMain.handle( 会被误算）
const codeOnly = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');

// —— diag 摘要 ⟷ 单一模块文件 的配对表（能可靠计数的；db 见文件头说明，不纳入）——
const MODS = [
  ['ai', 'ai/index.js'],
  ['workbench', 'workbench/index.js'],
  ['history', 'history/index.js'],
  ['prompts', 'prompts/index.js'],
  ['git', 'git/index.js'],
  ['ai-ext', 'ai-ext/index.js'],
  ['cloud', 'cloud/index.js'],
  ['desktop-bubble', 'desktop-bubble/index.js'],
  // v2.19 出包前纳入（见文件头 sync 说明）：sync 已订正为 16，等式成立
  ['sync', 'sync/index.js'],
  // ai-agents 的 5 条通道注册在 ai/agents.js（createAgents(...).register），非 ai/index.js
  //   （第 5 条 = v3.0 批 6c 的 ai:agents:skillWrite：设定卡「生成技能」写侧）
  ['ai-agents', 'ai/agents.js'],
  // ★ v3.0 批 7a 纳入：novel 长期是「diag 串写了 3、模块里实际 4~5 条」的漏网户 ——
  //   根因就是这张表里从来没有 novel（批 6b 加 relScan 时全靠人肉记得改 main.js，批 7a 又加第 5 条）。
  //   纳入后：模块里加/删一条 handle 而漏改 main.js → §A 直接翻红，不靠记性。
  ['novel', 'novel/index.js'],
  // ★ v3.0 批 8d 纳入：office 与 novel 是**同一类漏网户** —— 批 5 给 office/index.js 加了
  //   office:export / office:clipboardHtml 两条（3 → 5），main.js 的串还停在「3 通道：导入/转换/外部打开」。
  //   novel 当时补进了本表，office 没补，于是「diag 数 ⟷ 模块活代码数」对 office 从未生效，
  //   三个批次都没人发现。纳入后由 §A 自动对账，不再靠记性。
  ['office', 'office/index.js'],
  // ★ v3.0 批 9b-1 纳入：storyboard（素材产出目录，3 通道 outputs / ensureDir / openOutput）。
  //   新模块一律进本表 —— novel/office 两次「模块加了通道、main.js 的 diag 串没跟、没人发现」
  //   都是因为表里没它。纳入后由 §A 自动对账。
  //   启动脚本 _launch_check300.sh 里没有 storyboard 的 chk（不伪造）→ 见 NOT_IN_LAUNCH。
  ['storyboard', 'storyboard/index.js'],
  // ★ v3.0 批 10 纳入：scene（场景导出 / 导入，2 通道）。新模块一律进本表，理由同 novel/office/storyboard。
  //   启动脚本 _launch_check300.sh 里同样没有 scene 的 chk（不伪造）→ 见 NOT_IN_LAUNCH。
  ['scene', 'scene/index.js'],
  // ★ v3.3 批二纳入：tasks（任务工作台数据层；v3.5 #12 #13 #15 起 12 通道 list / save / remove / toggle / defer / stats / batch + milestones 4 条 + brief）。
  //   新模块一律进本表，理由同 novel/office/storyboard/scene：模块加了通道而 main.js 的 diag 串没跟，
  //   这类「数不对但没人发现」的事故已经发生过三次。
  //   启动脚本 _launch_check300.sh 里没有 tasks 的 chk（不伪造）→ 见 NOT_IN_LAUNCH。
  ['tasks', 'tasks/index.js'],
  // ★ v3.6 R1 纳入：links（反向链接，1 通道 backlinks）。竞品对标 Obsidian 反链；新模块一律进本表。
  //   启动脚本 _launch_check300.sh 里没有 links 的 chk（不伪造）→ 见 NOT_IN_LAUNCH。
  ['links', 'links/index.js'],
  // ★ v3.6 R3 纳入：backup（定时全库备份，3 通道 now / list / openDir）。竞品对标 Joplin/思源备份恢复。
  //   启动脚本 _launch_check300.sh 里没有 backup 的 chk（不伪造）→ 见 NOT_IN_LAUNCH。
  ['backup', 'backup/index.js'],
  // ★ v3.7 F2 纳入：writeTrend（写作产出趋势，1 通道 daily）。竞品分析 G7；新模块一律进本表。
  //   启动脚本 _launch_check300.sh 里没有 writeTrend 的 chk（不伪造）→ 见 NOT_IN_LAUNCH。
  ['writeTrend', 'writeTrend/index.js'],
];

// —— 启动脚本（_launch_check300.sh）本就不含 chk 的模块：§B 的独立证据链不覆盖它们 ——
// ★ novel 走**反向钉**（§B3）：启动脚本里确实没有 novel 的 chk，就不该伪造一条；
//   但「白名单跳过了却其实已经补了 chk」也要红 —— 否则是「该查却跳过」。
// ★ office 同理（批 8d 纳入）：`_launch_check300.sh` 里本来就没有 office 的 chk，
//   按既有判据走反向钉，**不伪造**一条 chk 出来。
const NOT_IN_LAUNCH = ['desktop-bubble', 'novel', 'office', 'storyboard', 'scene', 'tasks', 'links', 'backup', 'writeTrend'];

const MAIN = readSrc('main.js');
const LAUNCH = readSrc('_launch_check300.sh');

// 模块文件里「活代码」的 ipcMain.handle( 计数
function liveCount(modSrc) {
  return (codeOnly(modSrc).match(/ipcMain\.handle\(/g) || []).length;
}
// main.js 里 `X 模块已挂载（N 通道` 的 N（取不到返回 null）
function diagCount(mainSrc, label) {
  const rx = new RegExp(label.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&') + ' 模块已挂载（(\\d+) 通道');
  const m = String(mainSrc).match(rx);
  return m ? Number(m[1]) : null;
}
// 启动脚本里 `ai 模块已挂载（N 通道` 的 N（chk 期望串）
function launchCount(shSrc, label) {
  const rx = new RegExp(label.replace(/[.*+?^${}()|[\]\\-]/g, '\\$&') + ' 模块已挂载（(\\d+) 通道');
  const m = String(shSrc).match(rx);
  return m ? Number(m[1]) : null;
}

console.log('===== v2.19 跨源一致性钉：main.js diag 摘要 ⟷ 模块活代码计数 ⟷ 启动脚本 =====');

/* ==========================================================================
 * A. 逐模块：main.js 的「N 通道」== 该模块文件活代码 ipcMain.handle( 计数
 * ========================================================================== */
section('A. main.js diag 摘要 == 模块活代码 ipcMain.handle( 计数（不写死数字）');
for (const [label, file] of MODS) {
  const modSrc = readSrc(file);
  const live = liveCount(modSrc);
  const diag = diagCount(MAIN, label);
  ok(diag !== null && diag === live,
    `A ${label}：main.js「${diag} 通道」== ${file} 活代码计数 ${live}`,
    `diag=${diag} live=${live}`);
}

/* ==========================================================================
 * B. 启动脚本（独立证据链）写死的期望值 == 同一计数
 * ========================================================================== */
section('B. 启动脚本写死的期望值 == 模块计数（防漏改启动脚本）');
for (const [label, file] of MODS) {
  if (NOT_IN_LAUNCH.includes(label)) continue; // 启动脚本本就不含其 chk（见文件头说明）
  const live = liveCount(readSrc(file));
  const sh = launchCount(LAUNCH, label);
  ok(sh !== null && sh === live,
    `B ${label}：_launch_check300.sh「${sh} 通道」== ${file} 活代码计数 ${live}`,
    `sh=${sh} live=${live}`);
}
// 反向：main.js 的 diag 摘要与启动脚本期望必须一致（两处独立来源，值必须相同）
section('B2. main.js diag 摘要 == 启动脚本期望（两处独立来源值必须一致）');
for (const [label] of MODS) {
  if (NOT_IN_LAUNCH.includes(label)) continue;
  const mainN = diagCount(MAIN, label);
  const shN = launchCount(LAUNCH, label);
  ok(mainN !== null && mainN === shN,
    `B2 ${label}：main.js「${mainN} 通道」== 启动脚本「${shN} 通道」`,
    `main=${mainN} sh=${shN}`);
}

/* ==========================================================================
 * B3. 白名单反向钉：被 §B 跳过的模块，**必须确实没有** chk
 *   否则「已经补了 chk、白名单没删」= 该查却跳过（§B 静默不覆盖，最难发现）
 *   ★ 这条是 v3.0 批 6c 真实踩到的同源事故：通道数改了、启动脚本漏改，
 *     而当时 §B 覆盖 ai-agents 之后才把洞补上 —— 白名单也得钉住。
 * ========================================================================== */
section('B3. 反向钉：§B 跳过的模块在启动脚本里确实没有 chk（防「该查却跳过」）');
for (const label of NOT_IN_LAUNCH) {
  const shN = launchCount(LAUNCH, label);
  ok(shN === null,
    `B3 ${label}：启动脚本里确实没有该模块的 chk（有 chk 却没被 §B 查 = 漏网）`,
    'sh=' + shN);
}

/* ==========================================================================
 * Z. 有牙自证
 * ========================================================================== */
section('Z. 有牙自证（原样 PASS / 变异 FAIL）');
{
  const liveAi = liveCount(readSrc('ai/index.js'));
  // 主牙（team-lead 指定）：变异 main.js 的「（26 通道」→「（27 通道」须 pristine=true mutated=false
  hasTeeth('A ai diag 数 == ai/index.js 活代码计数',
    (mainSrc) => diagCount(mainSrc, 'ai') === liveAi,
    MAIN, repAll(MAIN, '（26 通道', '（27 通道'));
  // workbench 同款牙（v2.19 B6 刚动过它，防下一批再漏）
  const liveWb = liveCount(readSrc('workbench/index.js'));
  hasTeeth('A workbench diag 数 == workbench/index.js 活代码计数',
    (mainSrc) => diagCount(mainSrc, 'workbench') === liveWb,
    MAIN, repAll(MAIN, '（8 通道）', '（9 通道）'));
  // sync 牙（v2.19 出包前刚订正 12→16，历史遗留错误首次被机制暴露，防下一批再陈旧）
  const liveSync = liveCount(readSrc('sync/index.js'));
  //   ★ 锚带命名空间后缀 → 与下方「启动脚本 sync 牙」的锚**刻意不同**
  //     （_check_audit_coanchor.js：替换型变异锚在同一文件内必须唯一，否则共锚有害）。
  hasTeeth('A sync diag 数 == sync/index.js 活代码计数',
    (mainSrc) => diagCount(mainSrc, 'sync') === liveSync,
    MAIN, repAll(MAIN, 'sync 模块已挂载（16 通道：sync:* 11', 'sync 模块已挂载（17 通道：sync:* 11'));
  // ai-agents 牙（5 条在 ai/agents.js，非 ai/index.js；防误挂到 ai 的计数上）
  const liveAgents = liveCount(readSrc('ai/agents.js'));
  hasTeeth('A ai-agents diag 数 == ai/agents.js 活代码计数',
    (mainSrc) => diagCount(mainSrc, 'ai-agents') === liveAgents,
    MAIN, repAll(MAIN, 'ai-agents 模块已挂载（5 通道', 'ai-agents 模块已挂载（6 通道'));
  // office 牙（批 8d 新增；v3.3 REQ #2 起基线 6）：把串从 6 改回 3 → 必须红。
  //   ★ 这条补的是**真实事故**：批 5 给 office/index.js 加了 export / clipboardHtml（3 → 5），
  //     main.js 的串没跟，而 MODS 表里从来没有 office → 三个批次全绿。
  //     与 novel 那条同源（diag 串写小、模块实际更多），故本表纳入 office 后立刻补牙。
  const liveOffice = liveCount(readSrc('office/index.js'));
  hasTeeth('A office diag 数 == office/index.js 活代码计数',
    (mainSrc) => diagCount(mainSrc, 'office') === liveOffice,
    MAIN, repAll(MAIN, 'office 模块已挂载（6 通道：', 'office 模块已挂载（3 通道：'));
  // 启动脚本牙：把启动脚本里的 26 改成 27 → 翻红
  hasTeeth('B 启动脚本 ai 期望数 == ai/index.js 活代码计数',
    (shSrc) => launchCount(shSrc, 'ai') === liveAi,
    LAUNCH, repAll(LAUNCH, 'ai 模块已挂载（26 通道', 'ai 模块已挂载（27 通道'));
  // 启动脚本 sync 牙：16 改 17 → 翻红（锚含 chk 参数的引号 → 与上面 main.js 锚不同，避免共锚）
  hasTeeth('B 启动脚本 sync 期望数 == sync/index.js 活代码计数',
    (shSrc) => launchCount(shSrc, 'sync') === liveSync,
    LAUNCH, repAll(LAUNCH, '"sync 模块已挂载（16 通道"', '"sync 模块已挂载（17 通道"'));
  // 启动脚本 ai-agents 牙：5 改 6 → 翻红。
  //   ★ 这条补的是**真实事故**：v3.0 批 6c 把 ai:agents:skillWrite 挂进 ai/agents.js（4 → 5 通道），
  //     main.js 的 diag 改了、启动脚本漏改。§A 当时只比 main.js ⟷ 模块代码，抓不到启动脚本那一路；
  //     §B 覆盖 ai-agents 之后才补上。没有这条牙就只是「碰巧写了断言」，证明不了它会红。
  hasTeeth('B 启动脚本 ai-agents 期望数 == ai/agents.js 活代码计数',
    (shSrc) => launchCount(shSrc, 'ai-agents') === liveAgents,
    LAUNCH, repAll(LAUNCH, '"ai-agents 模块已挂载（5 通道"', '"ai-agents 模块已挂载（6 通道"'));
  // ★ v3.0 批 7a：novel 是本钉**新纳入**的模块，也是这条钉最典型的受益者 ——
  //   批 6b 加 novel:relScan（3→4）时没有任何机制提醒改 main.js 的 diag 串，批 7a 再加第 5 条。
  //   没有这条牙就只是「碰巧写了断言」，证明不了它会红。
  const liveNovel = liveCount(readSrc('novel/index.js'));
  hasTeeth('A novel diag 数 == novel/index.js 活代码计数',
    (mainSrc) => diagCount(mainSrc, 'novel') === liveNovel,
    MAIN, repAll(MAIN, 'novel 模块已挂载（5 通道', 'novel 模块已挂载（6 通道'));
  // ★ codeOnly 正向断言（非翻转型）：往模块源码尾部追加一行「含 ipcMain.handle( 的注释」，
  //    raw 计数会 +1，而 codeOnly 计数必须不变 —— 证明去注释生效（这正是本钉不得不过 codeOnly 的原因）。
  {
    const wbSrc = readSrc('workbench/index.js');
    const withComment = wbSrc + '\n// 说明：本模块不直接 ipcMain.handle(，一律经 register()\n';
    const rawBefore = (wbSrc.match(/ipcMain\.handle\(/g) || []).length;
    const rawAfter = (withComment.match(/ipcMain\.handle\(/g) || []).length;
    ok(rawAfter === rawBefore + 1 && liveCount(withComment) === liveWb,
      '★ codeOnly 生效：注释里的 ipcMain.handle( 使 raw 计数 +1，但 codeOnly 计数不变',
      `raw ${rawBefore}→${rawAfter} / codeOnly 恒 ${liveWb}`);
  }
}

// ---------- 收尾 ----------
console.log('\n============================================');
console.log('TOTAL pass=' + pass + ' fail=' + fail);
if (fail) { console.log('FAILS:'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail ? 1 : 0);
