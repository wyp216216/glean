'use strict';
/* ============================================================================
 * _check_v3128_wbguard.js —— v3.12.8 巡检修复：工作台视图族「残留视图」守卫 门禁
 *
 * 背景（真机可复现路径，2 步）：
 *   创作工作台（rail studio）→ 点面板里「去写作台」(setView('writing')) → 点「查询」rail 图标。
 *   v3.12.7 的残留守卫只认 TYPE_TAB_IDS + studio，view=writing 不在判据里 →
 *   #writing-pane 不 hidden、body 又没有把它盖掉的 side-tab-* 规则（那份名单只盖
 *   .sidebar-head / #tree / #list / #todo-pane / #recent-pane / #ai-res-pane）→
 *   写作台与查询面板两条 .pane 同屏堆叠（各占侧栏一半高度）。
 *
 * 修法：把「工作台视图族」（studio/outline/cardwall/rel/writing）纳入同一个残留判据
 *   isResidualWorkbenchView()，四个覆盖面板档（search/recent/ai/excerpt）统一用它；
 *   全局 studio 守卫同步扩到整族，但「场景默认视图」让行（applySceneWorkbenchView 进库时
 *   按库场景下发的那一档 —— 写作用库 = outline，不许被立刻拉回列表）。
 *
 * 验证：
 *   A 判据本体：WORKBENCH_VIEWS 五值 / isResidualWorkbenchView 合成 / sceneDefaultView 兜底
 *   B 接线：全局守卫一行 + 四个覆盖面板档恰四处引用
 *   C 有牙自证（3 处变异）
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const norm = (s) => String(s == null ? '' : s).replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const R = norm(readSrc('renderer.js'));

// —— 判据（纯函数：同一套判据既跑原样也跑变异体，有牙自证才成立）——
const A1 = (s) => /const WORKBENCH_VIEWS = \['studio', 'outline', 'cardwall', 'rel', 'writing'\];/.test(s);
const A2 = (s) => /function isResidualWorkbenchView\(v\) \{ return TYPE_TAB_IDS\.indexOf\(v\) >= 0 \|\| WORKBENCH_VIEWS\.indexOf\(v\) >= 0; \}/.test(s);
const A3 = (s) => /function sceneDefaultView\(\) \{[\s\S]{0,220}?getSceneWorkbenchView\(activeLibId\)[\s\S]{0,120}?catch \(_\) \{ return ''; \}/.test(s);
const B1 = (s) => /if \(!isStudio && WORKBENCH_VIEWS\.indexOf\(view\) >= 0 && view !== sceneDefaultView\(\)\) setView\('tree', \{ keepSideTab: true \}\);/.test(s);
const GUARD4 = "if (isResidualWorkbenchView(view)) setView('list', { keepSideTab: true });";
const B2 = (s) => s.split(GUARD4).length - 1 === 4;
const B3 = (s) => !/TYPE_TAB_IDS\.indexOf\(view\) >= 0 \|\| view === 'studio'\) setView\('list'/.test(s);

console.log('===== v3.12.8：工作台视图族残留守卫 门禁 =====');

section('A 判据本体');
ok(A1(R), 'A1 WORKBENCH_VIEWS 精确五值（studio/outline/cardwall/rel/writing）');
ok(A2(R), 'A2 isResidualWorkbenchView = 四类内容视图 ∪ 工作台视图族（单一判据，四处共用）');
ok(A3(R), 'A3 sceneDefaultView 走 getSceneWorkbenchView(activeLibId) 且异常兜空串（不抛）');

section('B 接线');
ok(B1(R), 'B1 全局守卫：非 studio 档 + 工作台视图族 + 非场景默认视图 → 拉回 tree（keepSideTab）');
ok(B2(R), 'B2 四个覆盖面板档（search/recent/ai/excerpt）统一走 isResidualWorkbenchView', 'count=' + (R.split(GUARD4).length - 1));
ok(B3(R), 'B3 反向钉：旧判据（只认 TYPE_TAB_IDS + studio）已无残留', '（保住 v3.12.7 已修的档，同时扩到整族）');

section('C 有牙自证（3 处变异：原样 PASS / 变异 FAIL）');
{
  // 变异1：四个覆盖面板档退回 v3.12.7 判据（= 本次修的 bug 原状）
  const M1 = R.split(GUARD4).join("if (TYPE_TAB_IDS.indexOf(view) >= 0 || view === 'studio') setView('list', { keepSideTab: true });");
  ok(B2(R) && !B2(M1), 'C1 变异1：四处退回旧判据 → B2 必红（去写作台后切查询又会同屏堆叠）');

  // 变异2：全局守卫去掉「场景默认视图让行」
  const M2 = R.replace(' && view !== sceneDefaultView()', '');
  ok(B1(R) && !B1(M2), 'C2 变异2：删掉 view !== sceneDefaultView() → B1 必红（写作用库默认大纲每次进库被拉回列表）');

  // 变异3：判据漏掉写作台（最常命中的那一档）
  const M3 = R.replace("['studio', 'outline', 'cardwall', 'rel', 'writing']", "['studio', 'outline', 'cardwall', 'rel']");
  ok(A1(R) && !A1(M3), 'C3 变异3：WORKBENCH_VIEWS 摘掉 writing → A1 必红（原 bug 那一路失守）');
}

console.log('\n----------------------------------------');
console.log('工作台视图族残留守卫门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
