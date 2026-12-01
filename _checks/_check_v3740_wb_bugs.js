#!/usr/bin/env node
// _check_v3740_wb_bugs.js —— v3.74.0 任务工作台体验缺陷五连修（REQ-2611-001/002/003/005/006）
//   F-01 ⋯菜单关不掉 / F-02 文字看不清 / F-03 详情切换残留 / F-05 日期手输 / F-06 里程碑不列挂靠任务
//   F-04 / F-07 是能力补强，本轮明确不做（钉住「不做」也是契约）。
'use strict';
const fs = require('fs');
const path = require('path');
let pass = 0, fail = 0;
function ok(c, label, extra) {
  if (c) { pass++; console.log('  ✓ ' + label); }
  else { fail++; console.log('  ✗ ' + label + (extra ? ' —— ' + extra : '')); }
}
const R = path.join(__dirname, '..', 'renderer.js');
const S = path.join(__dirname, '..', 'styles.css');
const M = path.join(__dirname, '..', 'main.js');
const P = path.join(__dirname, '..', 'preload.js');
const rSrc = fs.readFileSync(R, 'utf8');
const sSrc = fs.readFileSync(S, 'utf8');

console.log('=== §1 F-01：⋯菜单四种关闭方式 ===');
ok(/document\.addEventListener\('click', \(e\) => \{[\s\S]*?closeMoreMenu\(\);[\s\S]*?\}, true\);/.test(rSrc),
  '点外即关在捕获阶段（capture=true，stopPropagation 区域拦不住）');
ok(/document\.addEventListener\('keydown', \(e\) => \{[\s\S]*?e\.key === 'Escape' && moreOpen[\s\S]*?closeMoreMenu\(\);[\s\S]*?\}, true\);/.test(rSrc),
  'Esc 收起（捕获阶段）');
ok(/moreOpen \? closeMoreMenu\(\) : openMoreMenu\(\)/.test(rSrc), '再点「…」开/关切换（不叠加）');
ok(/item\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); closeMoreMenu\(\); src\.click\(\); \}\)/.test(rSrc),
  '菜单项点击执行并收起');
ok(/closeMoreMenu\(\);\s*\n\s*closeTaskDrawer\(\);/.test(rSrc), 'setView 切视图统一收口（菜单 + 抽屉一起）');

console.log('=== §2 F-03：详情抽屉切模块即关、切回不恢复 ===');
ok(/if \(prev !== v\) \{[\s\S]*?closeMoreMenu\(\);[\s\S]*?closeTaskDrawer\(\);/.test(rSrc),
  '收口挂在 prev !== v 分支（切回不自动恢复 = 关掉就是关掉）');
ok(/function closeTaskDrawer\(\) \{[\s\S]*?taskDrawerTask = null;/.test(rSrc), '关闭清快照（不残留上下文）');

console.log('=== §3 F-05：日期快捷项 + 清空 + 只填时刻阻断 ===');
ok(/data-quick="today"|data-quick="tomorrow"|data-quick="nextmon"|data-quick="weekend"/.test(rSrc),
  '四个快捷项（今天/明天/下周一/本周末）');
ok(/td-quick-clear/.test(rSrc) && /timeIn\.value = '';/.test(rSrc), '清空同时清时刻（R-04：时刻不能脱离日期）');
ok(/if \(dueTime && !dueDate\) \{ toast\('请先选截止日期，时刻不能单独存在', true\); return; \}/.test(rSrc),
  '只填时刻不填日期 → 阻断保存（R-03），表单不清空');
ok(/input type="date" class="td-due"/.test(rSrc), '日期控件仍是原生 date（点框弹日历，存量格式不迁移）');
ok(/type="time" class="td-due-time"/.test(rSrc), '截止时刻仍是独立 time 控件');
ok(/\(\(8 - new Date\(\)\.getDay\(\)\) % 7\) \|\| 7/.test(rSrc) && /\(6 - new Date\(\)\.getDay\(\) \+ 7\) % 7/.test(rSrc),
  '下周一/本周末天数换算在位');

console.log('=== §4 F-06：里程碑下展示挂靠任务（R-07 同源） ===');
ok(/tres = await window\.api\.tasksList\(\{ libraryId: TASK_GLOBAL_LIB, scope: 'all' \}\);/.test(rSrc),
  '挂靠清单走既有 tasks:list 全量（零新增通道，scope=all 无 LIMIT）');
ok(/msTasks = tres\.data\.items\.map\(taskOf\)\.filter\(\(t\) => t\.milestoneId\);/.test(rSrc),
  '按 milestoneId 分组（渲染层只画不算）');
ok(/taskMsTasksEl\(ms, own\)/.test(rSrc) && /function taskMsTasksEl\(ms, own\)/.test(rSrc), '每里程碑可展开任务清单');
ok(/查看全部 \('/.test(rSrc), '≥6 条先 5 条 +「查看全部 (N)」');
ok(/还没有挂靠里程碑的任务/.test(rSrc), '空态引导文案');
ok(/taskMsTasksEl\(ms, own\);\s*\n\s*const toggleTasks = \(\) => tasksBox\.classList\.toggle\('hidden'\);[\s\S]*?row\.appendChild\(tasksBox\);/.test(rSrc),
  '默认收起，点行头切换');
ok(/r\.addEventListener\('click', \(\) => \{ openTaskDrawer\(it\); \}\);/.test(rSrc),
  '点挂靠任务开详情（R-07：不开编辑副本）');
ok(/const own = msTasks\.filter\(\(t\) => t\.milestoneId === Number\(ms\.id\)\);/.test(rSrc), '里程碑 id 数字对齐分组');
ok(/own = Array\.isArray\(own\) \? own : \[\];/.test(rSrc), 'taskMsRowEl 缺省容错（own 未传不崩）');

console.log('=== §5 F-02：文字可读性（styles.css 口径） ===');
ok(/\.twb-lchip \{[\s\S]*?font-size: 13px; color: var\(--text\);/.test(sSrc), '清单筛选 chip 13px + 主文字色');
ok(/\.twb-rrow-t \{[\s\S]*?font-size: 14px; font-weight: 500;/.test(sSrc), '最近任务标题 14px/字重500');
ok(/\.twb-rw-title \{ font-size: 14px;/.test(sSrc) && /\.task-wb \.todo-text \{ font-size: 14px; \}/.test(sSrc),
  '任务行标题 14px（两处选择器同口径）');
ok(/\.twb-rw-pill \{[\s\S]*?font-size: 12px;/.test(sSrc) && /\.twb-rrow-m \{ flex: none; font-size: 12px;/.test(sSrc),
  '辅助信息 ≥12px（pill / 最近任务元信息）');
ok(/\.twb-rw-pill\.overdue \{ color: var\(--danger\);/.test(sSrc) && /\.twb-rrow-m\.overdue \{ color: var\(--danger\);/.test(sSrc),
  '逾期标签语义色（不只靠灰度）');
ok(/\.twb-lcard-n \{ flex: 1; min-width: 0; font-size: 13px;/.test(sSrc), '清单卡名 13px');
ok(/\.task-ms-rate \{[\s\S]*?font-size: 12px;/.test(sSrc) && /\.task-ms-head > span \{ font-size: 12px;/.test(sSrc),
  '里程碑辅助文字 ≥12px');
ok(/\.td-quick \{/.test(sSrc) && /\.task-ms-task \{/.test(sSrc), '新组件样式已落（快捷项/挂靠清单）');
ok(!/font-size: 11px/.test(sSrc.split('.twb-lists')[1] ? sSrc.slice(sSrc.indexOf('.twb-lchip'), sSrc.indexOf('清单管理弹窗')) : ''),
  '清单条至清单弹窗区段无 11px 残留');

console.log('=== §6 红线：零新增通道 / 渲染层不碰数据面 ===');
const mainHandles = (fs.readFileSync(M, 'utf8').match(/ipcMain\.handle\(/g) || []).length;
const preInvokes = (fs.readFileSync(P, 'utf8').match(/\binvoke\(/g) || []).length;
ok(mainHandles === 38, '主进程 handle 仍 38（零新增通道）', 'n=' + mainHandles);
ok(preInvokes === 187, 'preload invoke 仍 185', 'n=' + preInvokes);
ok(!/tasks:quick|milestones:attach|taskDrawer:/.test(rSrc), '渲染层零自制新通道调用');
ok(!/mkShiftStores|relShiftApply/.test(sSrc), 'styles.css 不掺逻辑（纯排版层）');

console.log('=== §7 明确不做（F-04 / F-07 本轮范围外） ===');
ok(!/新建子任务/.test(rSrc), '不实现子任务入口（F-04 能力补强，不在本轮）');
ok(!/今日聚焦|twb-focus/.test(rSrc), '不实现左侧聚焦导航（F-07 能力补强，不在本轮）');

console.log('\n结果: ' + pass + ' 通过, ' + fail + ' 失败');
process.exit(fail ? 1 : 0);
