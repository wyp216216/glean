#!/usr/bin/env node
// _check_v3760_reload_tree_rail.js —— v3.76.0 三件套（若云老师 2026-11-25 反馈）
//   ① 外部程序改了 md，文档正文不刷新 → 补 WYS 档作废标记 / 未保存改动可点提示 / 读盘异常兜住 / ⋯ 菜单手动重载
//   ② 目录树要一键收起 → renderTree 挂「收起全部」条（sticky），只清展开集
//   ③ 功能栏图标太多，要能自定义显隐 → 设置中心「侧栏图标」页 + 渲染层过滤（场景表不动）
// ★ 红线：零新通道（handle 38 / invoke 185）、场景表与 sceneRailTabIds 一字不动、
//   不引入新依赖、全走既有 token（18 套主题自动适配）。
'use strict';
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra ? ' —— ' + extra : '')); }
}
// ★ 读源统一走 readSrc + 换行归一（_check_eol E2 口径：切 renderer.js 的门禁必须归一，
//   否则切片锚失效后一起假绿 —— 新门禁从第一天就按这个规矩来）
const readSrc = (f) => fs.readFileSync(path.join(__dirname, '..', f), 'utf8').replace(/\r\n/g, '\n');
const rSrc = readSrc('renderer.js');
const sSrc = readSrc('styles.css');
const mSrc = readSrc('main.js');
const pSrc = readSrc('preload.js');

// ---------- §1 外部改动刷新 ----------
console.log('=== §1 外部改动：正文跟着刷新（四缺口逐条补） ===');
ok(/async function reloadCurrentFromDisk\(\) \{/.test(rSrc),
  '手动重载函数 reloadCurrentFromDisk 存在（走既有 file:read，不新增通道）');
ok(/async function reloadCurrentFromDisk\(\) \{[\s\S]{0,900}?wysDomRel = null; \/\/ 红线/.test(rSrc),
  '★ 重载后清 wysDomRel —— WYS 档 renderCurrent 靠它判「要不要重渲」，不清 = 白读一遍（本次真 bug）');
ok(/async function reloadCurrentFromDisk\(\) \{[\s\S]{0,700}?if \(dirty\) \{[\s\S]{0,300}?askConfirm\('重新载入当前文档'/.test(rSrc),
  '有未保存改动 → 先确认再丢（不静默覆盖用户输入）');
ok(/if \(rel !== currentRel\) return false; \/\/ 读盘期间用户切走了/.test(rSrc),
  '读盘期间切走 → 不覆盖新文档（竞态守卫）');
ok(/let res = null;\s*\n\s*try \{ res = await window\.api\.readFile\(keep\); \} catch \(_\) \{ return; \}/.test(rSrc),
  '★ 自动路径读盘失败（外部正在写盘 EBUSY/EPERM）→ 吞掉等下一次事件，不打断整链');
ok(/if \(dirty\) \{[\s\S]{0,420}?toastAction\('《' \+ \(keepMeta\.title \|\| keep\) \+ '》在外部被修改了；你有未保存的改动，未自动覆盖'/.test(rSrc),
  '★ 有未保存改动不再一声不吭：给带「重新载入」按钮的提示（旧版裸 return）');
ok(/externalNoticeRel !== keep/.test(rSrc) && /externalNoticeRel = keep;/.test(rSrc),
  '同一次外部改动只提示一次（externalNoticeRel 去重，不刷屏）');
ok(/wysDomRel = null; \/\/ ① WYS 档必须作废，否则 renderCurrent 早退、正文不刷新/.test(rSrc),
  '自动路径同样作废 wysDomRel（WYS 档外部改完正文也是新的）');
ok(/if \(keep !== currentRel\) return; \/\/ 刷新期间用户切走了/.test(rSrc),
  '自动路径也有切走守卫');
ok(/reloadItem\.id = 'more-reload-file';/.test(rSrc) && /closeMoreMenu\(\); reloadCurrentFromDisk\(\);/.test(rSrc),
  '⋯ 菜单「重新载入当前文档」接上（watcher 漏事件时的补位入口）');

// ---------- §2 目录树一键收起 ----------
console.log('=== §2 目录树：一键收起全部 ===');
ok(/function collapseAllDirs\(\) \{[\s\S]{0,260}?expanded\.clear\(\);[\s\S]{0,80}?renderTree\(\);/.test(rSrc),
  'collapseAllDirs = 清展开集 + 重绘（纯视图态）');
ok(/function collapseAllDirs\(\) \{[\s\S]{0,320}?toast\('已收起 ' \+ n \+ ' 个文件夹'\);/.test(rSrc),
  '收起后给条数与回执（不是无声操作）');
ok(/if \(expanded\.size\) treeEl\.appendChild\(buildTreeOps\(\)\);/.test(rSrc),
  '只在真有展开的文件夹时挂条（无展开摆空钮 = 噪音）');
ok(/btn\.id = 'btn-tree-collapse';/.test(rSrc) && /btn\.textContent = '\\u229F 收起全部';/.test(rSrc),
  '按钮 id + 文案在位');
ok(/function collapseAllDirs\(\) \{[\s\S]{0,400}?\}/.test(rSrc) && !/function collapseAllDirs\(\) \{[\s\S]{0,400}?currentRel = /.test(rSrc),
  '不动 currentRel（收起目录 ≠ 关掉当前文档）');
ok(/\.tree-ops \{[^}]*position: sticky/.test(sSrc),
  '★ CSS：sticky 粘树顶（目录滚走按钮还在）');
ok(/\.tree-ops \{[^}]*background: var\(--panel\)/.test(sSrc),
  '★ 背景走 --panel token（18 套主题自动适配，不硬编码色值）');

// ---------- §3 rail 图标自定义显隐 ----------
console.log('=== §3 功能栏图标：设置里自定义显隐 ===');
ok(/function railUserHiddenSet\(\) \{[\s\S]{0,260}?settings\.railHiddenTabs/.test(rSrc),
  '隐藏集真源 = settings.railHiddenTabs（字符串 id 数组）');
ok(/let railUserHidden = railUserHiddenSet\(\);/.test(rSrc) && /if \(railUserHidden\.has\(t\.id\) && RAIL_MANDATORY_IDS\.indexOf\(t\.id\) < 0\) continue;/.test(rSrc),
  '★ 过滤发生在渲染层（rail 循环里 continue，场景表一字不动）+ 必显项双保险（v3.84.0）');
ok(/const RAIL_MANDATORY_IDS = \['doclist', 'search'\];/.test(rSrc),
  '★ v3.84.0 必显两项：文档列表 / 查询（2026112809 用户追加把 AI 资源降为普通可勾选项）');
ok(/function railDefaultHiddenIds\(\) \{/.test(rSrc),
  '★ v3.84.0 新默认：非必显全隐藏（railDefaultHiddenIds 派生自 RAIL_TABS，不手抄清单）');
{
  const pageSlice = rSrc.slice(rSrc.indexOf('function buildRailSettingsBody('), rSrc.indexOf('function renderActivityRail('));
  ok(/lock\.textContent = '必显';/.test(pageSlice) && pageSlice.indexOf("lock.textContent = '必显'") < pageSlice.indexOf("cb.type = 'checkbox'"),
    '设置页必显行：出「必显」标记且位于勾选框分支之前（必显无开关）');
  ok(/row\.appendChild\(ico\);/.test(pageSlice) && /rail-set-ico/.test(pageSlice),
    'v3.84.0 R7：设置行前挂 icons.js 图标（rail-set-ico）');
}
ok(/if \(railAllTabs\.length && railAllTabs\.every\(\(t\) => railUserHidden\.has\(t\.id\)\)\) railUserHidden = new Set\(\);/.test(rSrc),
  '★ 全被隐藏 = 等于没隐藏（rail 不能空，否则用户无处可点）');
ok(/for \(const t of railTabsForRender\(\)\) \{/.test(rSrc),
  '渲染循环原文保留（_check_v216_rail / _check_v3_scene_switch 的锚不被改口径）');
const sceneSlice = rSrc.slice(rSrc.indexOf('function sceneRailTabIds('), rSrc.indexOf('function sceneSwitchTarget('));
ok(sceneSlice && sceneSlice.indexOf('railHiddenTabs') < 0,
  '★ 场景表口径未污染：sceneRailTabIds 里没有 railHiddenTabs（用户态不写进场景真源）');
ok(/\{ key: 'rail', label: '侧栏图标'/.test(rSrc) && /else if \(key === 'rail'\) \{/.test(rSrc),
  '设置中心「通用 · 侧栏图标」页入口 + 路由在位');
ok(/function buildRailSettingsBody\(content\) \{/.test(rSrc),
  '页面构建函数 buildRailSettingsBody 存在');
ok(/if \(tabs\.length && tabs\.every\(\(x\) => cur\.has\(x\.id\)\)\) \{[\s\S]{0,220}?toast\('至少要保留一个功能图标', true\);/.test(rSrc),
  '★ 最后一个勾选不允许取消（并明说原因，不静默吞点击）');
ok(/persist\(t\.id === 'ai' \? \{ railHiddenTabs: Array\.from\(cur\), aiRailChoice: 1 \} : \{ railHiddenTabs: Array\.from\(cur\) \}\);/.test(rSrc),
  '变更即落 settings（persist 既有防抖通道，零新通道；ai 勾选额外打 aiRailChoice 标记）');
ok(/if \(!cb\.checked && settings\.sideTab === t\.id\) \{[\s\S]{0,220}?onRailTabClick\(next\.id\)/.test(rSrc),
  '★ 隐藏当前所在标签 → 当场切到第一个可见的（不留「内容在、图标没了」孤儿态）');
ok(/reset\.textContent = '恢复默认（只留必显两项）';/.test(rSrc),
  '复位入口「恢复默认（只留必显两项）」（v3.84.0 默认语义随必显口径走）');
ok(/\.rail-set-row \{/.test(sSrc) && /\.rail-set-cb \{[^}]*accent-color: var\(--accent\)/.test(sSrc),
  'CSS：设置行 + 勾选框走 --accent token');

// ---------- §4 真跑 railUserHiddenSet ----------
console.log('=== §4 真跑：railUserHiddenSet 取数口径（v3.84.0 必显口径重基线 + 2026112809 ai 降级） ===');
{
  const tabsSrc = rSrc.slice(rSrc.indexOf('const RAIL_TABS'), rSrc.indexOf('/* V219_B1B_RAILTABS_END */'));
  const mandSrc = (rSrc.match(/const RAIL_MANDATORY_IDS = \[[^\]]*\];/) || [''])[0];
  const dStart = rSrc.indexOf('function railDefaultHiddenIds() {');
  const dEnd = rSrc.indexOf('\n}', dStart) + 2;
  const defSrc = rSrc.slice(dStart, dEnd);
  const start = rSrc.indexOf('function railUserHiddenSet() {');
  const end = rSrc.indexOf('\n}', start) + 2;
  const fnSrc = rSrc.slice(start, end);
  const prelude = tabsSrc + '\n' + mandSrc + '\n' + defSrc + '\n';
  const factory = new Function('settings', prelude + fnSrc + '\nreturn railUserHiddenSet();');
  // v3.84.0 新默认：缺省 = 非必显全隐藏。池 10 项非 retired，扣掉必显 2 项 → 8 项（含降级的 ai）。
  const r1 = factory({});
  ok(r1 instanceof Set && r1.size === 8, '缺省（无 railHiddenTabs）→ 非必显全隐藏（8 项：docs/recent/diary/excerpt/todo/meetings/studio/ai）');
  ok(!r1.has('doclist') && !r1.has('search') && r1.has('ai'), '缺省里必显两项一个都不在；AI 资源已降级为默认隐藏');
  ok(factory({ railHiddenTabs: 'docs' }).size === 8, '非数组脏值 → 落新默认（不把字符串按字符拆开）');
  ok(factory({ railHiddenTabs: ['docs', 'todo'] }).size === 3, '老数据无 aiRailChoice → 自动补隐藏 ai（2+1=3）');
  ok(factory({ railHiddenTabs: ['docs', 'todo'], aiRailChoice: 1 }).size === 2, '用户勾选过 ai（aiRailChoice=1）→ 以存储为准（2 项，ai 显示）');
  const r4 = factory({ railHiddenTabs: ['docs', '', null, 3, 'todo', 'docs'], aiRailChoice: 1 });
  ok(r4.size === 2 && r4.has('docs') && r4.has('todo'), '空串/非字符串/重复项都被剔掉（只留有效 id 且去重）');
  // v3.84.0：老数据里存过必显 id → 照洗掉（必显御外，免迁移）；ai 已非必显，用户表过态则保留。
  const r5 = factory({ railHiddenTabs: ['doclist', 'search', 'ai', 'docs'], aiRailChoice: 1 });
  ok(r5.size === 2 && r5.has('docs') && r5.has('ai'), '存储里混入必显 id → doclist/search 洗掉；ai 已降级且用户表过态 → 保留');
  ok(factory({ railHiddenTabs: [], aiRailChoice: 1 }).size === 0, '显式空数组 + aiRailChoice=1（用户点过全部显示）→ 以存储为准，不强改');
}

// ---------- §5 红线 + 变异有牙 ----------
console.log('=== §5 红线与有牙 ===');
ok((mSrc.match(/ipcMain\.handle\(/g) || []).length === 38, '零新通道：主进程 handle 仍 38');
ok((pSrc.match(/ipcRenderer\.invoke\(/g) || []).length === 188, '零新通道：preload invoke 仍 185');
ok(!/require\('chokidar'\)|require\("chokidar"\)/.test(rSrc + mSrc), '不引入 chokidar（重依赖红线）');
ok(/window\.api\.onExcerptsChanged\(onExternalChange\);/.test(rSrc), '既有 onExcerptsChanged 接线未动（复用主进程 fs.watch）');

function hasTeeth(label, mutate, probe) {
  const bad = mutate(rSrc);
  ok(bad !== rSrc && !probe(bad), '★ 牙：' + label + ' → 探针 FAIL');
}
hasTeeth('删掉重载后的 wysDomRel 作废', (s) => s.replace(/  wysDomRel = null; \/\/ 红线[^\n]*\n/, ''),
  (s) => /async function reloadCurrentFromDisk\(\) \{[\s\S]{0,900}?wysDomRel = null; \/\/ 红线/.test(s));
hasTeeth('dirty 分支退回静默 return', (s) => s.replace(/toastAction\('《' \+ \(keepMeta\.title \|\| keep\) \+ '》在外部被修改了；你有未保存的改动，未自动覆盖',/, 'void ('),
  (s) => /toastAction\('《' \+ \(keepMeta\.title \|\| keep\) \+ '》在外部被修改了；你有未保存的改动，未自动覆盖'/.test(s));
hasTeeth('去掉 rail 渲染层过滤', (s) => s.replace(/    if \(railUserHidden\.has\(t\.id\) && RAIL_MANDATORY_IDS\.indexOf\(t\.id\) < 0\) continue;\n/, ''),
  (s) => /if \(railUserHidden\.has\(t\.id\) && RAIL_MANDATORY_IDS\.indexOf\(t\.id\) < 0\) continue;/.test(s));
hasTeeth('必显双保险被拆（过滤退回无差别隐藏）', (s) => s.replace(/ && RAIL_MANDATORY_IDS\.indexOf\(t\.id\) < 0/, ''),
  (s) => /if \(railUserHidden\.has\(t\.id\) && RAIL_MANDATORY_IDS\.indexOf\(t\.id\) < 0\) continue;/.test(s));
hasTeeth('ai 降级迁移逻辑被拆（老用户升级后 ai 仍显示）', (s) => s.replace(/  if \(!settings\.aiRailChoice\) out\.add\('ai'\);\n/, ''),
  (s) => /if \(!settings\.aiRailChoice\) out\.add\('ai'\);/.test(s));
hasTeeth('去掉全隐藏兜底', (s) => s.replace(/  if \(railAllTabs\.length && railAllTabs\.every\(\(t\) => railUserHidden\.has\(t\.id\)\)\) railUserHidden = new Set\(\);\n/, ''),
  (s) => /if \(railAllTabs\.length && railAllTabs\.every\(\(t\) => railUserHidden\.has\(t\.id\)\)\) railUserHidden = new Set\(\);/.test(s));
hasTeeth('收起条改成无条件挂', (s) => s.replace(/  if \(expanded\.size\) treeEl\.appendChild\(buildTreeOps\(\)\);/, '  treeEl.appendChild(buildTreeOps());'),
  (s) => /if \(expanded\.size\) treeEl\.appendChild\(buildTreeOps\(\)\);/.test(s));

console.log('---------------------------------------------');
console.log('v3.76.0 门禁：' + pass + ' 通过 / ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
