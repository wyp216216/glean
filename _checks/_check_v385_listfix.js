'use strict';
/* ============================================================================
 * _check_v385_listfix.js —— v3.8.5：结构视图档位对齐根修 门禁
 *
 * 背景：v3.8.4 真机复测「点了浏览全部文档还是没反应」。根因不在数据/渲染（renderList 正常
 *   出条目），在 setView 的「视图 ↔ 标签对齐」缺口：原判据只处理类型档（TYPE_TAB_IDS），
 *   sideTab 停在 search/recent/ai/工作族/摘书 等「覆盖面板档」时 body.side-tab-* 把 T1 整片
 *   藏掉 → #list 渲进了 display:none 的隐藏面板。命令面板「列表视图」从这些档发起同病。
 *
 * 修法（双处）：
 *   A setView 根修：tree 只属 docs；list 属 docs/doclist；其余档位 → persist docs + applyCollapse()
 *     （persist 只落盘不触发显隐，必须手动收口；递归安全：case docs 只在 view ∈ TYPE_TAB_IDS 时回拉）。
 *   B 入口换标签语义：searchBrowseAllBtn 走 onRailTabClick('doclist')（真点「文档列表」标签的等价路径）。
 *
 * 验证：
 *   A setView 档位对齐：STRUCT_TABS_OK 判据 / persist docs / applyCollapse 收口 / doclist 停留不跳档
 *   B 入口：onRailTabClick('doclist') 且不再 flushThenView('list')
 *   C 有牙自证（3 处变异，逐一 pristine=true / mutated=false）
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

// ---------- A setView 档位对齐根修 ----------
section('A setView 结构视图档位对齐（renderer.js）');
// 取 setView 函数体内「结构视图档位对齐」块（从 if (v === 'tree' || v === 'list') 到配对 else if 结束）
const setViewHead = R.split('function setView(v')[1] || ''; // v3.12.7：签名 (v, opts) 前缀匹配
const alignBlock = (setViewHead.split('if (v === \'tree\' || v === \'list\') {')[1] || '').split('} else if (TYPE_TAB_IDS')[0];
ok(alignBlock.length > 0, 'A1 setView 内存在结构视图档位对齐块');
ok(/STRUCT_TABS_OK/.test(alignBlock), 'A2 档位合法表 STRUCT_TABS_OK（tree→docs；list→docs/doclist）');
ok(/v === 'tree' \? \['docs'\] : \['docs', 'doclist'\]/.test(alignBlock),
  'A3 list 允许停在 doclist（文档列表标签不跳档；tree 只属 docs）');
ok(/persist\(\{ sideTab: 'docs' \}\)/.test(alignBlock), 'A4 覆盖面板档（search/recent/ai/工作族/摘书/类型档）一律落回 docs');
ok(/^\s*applyCollapse\(\);/m.test(alignBlock), 'A5 档位变化后手动 applyCollapse()（persist 只落盘不触发显隐；行首锚定，排除注释文字干扰）');
ok(/解除 body\.side-tab-\*|隐藏面板/.test(alignBlock), 'A6 注释说清「为何必须手动收口」（隐藏面板根因在案）');

// ---------- B 入口 ----------
section('B 浏览回路入口（searchBrowseAllBtn）');
const fnBody = (R.split('function searchBrowseAllBtn()')[1] || '').split('\n}')[0];
ok(/onRailTabClick\('doclist'\)/.test(fnBody), 'B1 浏览钮走 onRailTabClick(\'doclist\')（标签语义单源）');
ok(!/flushThenView\('list'\)/.test(fnBody), 'B2 不再走 flushThenView(\'list\')（会渲进隐藏面板，v3.8.5 退役）');

// ---------- C 有牙自证 ----------
section('C 有牙自证（3 处变异，pristine=true / mutated=false）');
// 变异1：list 合法档去掉 doclist → A3 断言必红
const M1 = R.replace("v === 'tree' ? ['docs'] : ['docs', 'doclist']", "v === 'tree' ? ['docs'] : ['docs']");
ok(/v === 'tree' \? \['docs'\] : \['docs', 'doclist'\]/.test(R) && !/v === 'tree' \? \['docs'\] : \['docs', 'doclist'\]/.test(M1),
  'C1 变异1：删 doclist 合法档 → A3 必红（文档列表标签会被错误拽回 docs）');
// 变异2：删掉 applyCollapse 收口 → A5 必红（行尾有注释，用锚定子串替换而非正则）
const M2 = R.replace("persist({ sideTab: 'docs' });\n      applyCollapse();", "persist({ sideTab: 'docs' });");
const M2head = M2.split('function setView(v')[1] || '';
const M2block = (M2head.split("if (v === 'tree' || v === 'list') {")[1] || '').split('} else if (TYPE_TAB_IDS')[0];
ok(/^\s*applyCollapse\(\);/m.test(alignBlock) && !/^\s*applyCollapse\(\);/m.test(M2block),
  'C2 变异2：删 applyCollapse 收口 → A5 必红（列表再次渲进隐藏面板）');
// 变异3：浏览钮退回 flushThenView('list') → B1 必红
const M3 = R.replace("btn.addEventListener('click', function () { onRailTabClick('doclist'); });", "btn.addEventListener('click', function () { flushThenView('list'); });");
const fnBodyMut3 = (M3.split('function searchBrowseAllBtn()')[1] || '').split('\n}')[0];
ok(/onRailTabClick\('doclist'\)/.test(fnBody) && !/onRailTabClick\('doclist'\)/.test(fnBodyMut3),
  'C3 变异3：浏览钮退回 flushThenView → B1 必红（hasTeeth）');

console.log('\n----------------------------------------');
console.log('结构视图档位对齐门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
