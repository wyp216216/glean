'use strict';
/* ============================================================================
 * _check_v384_browse.js —— v3.8.4：搜索面板「浏览全部文档」回路钮 门禁
 *
 * 背景：若云老师真机反馈「记录场景没有文档列表」。根因 = 场景化 V1.0 改动2 把 rail 的
 *   docs/doclist/recent 从记录型场景（daily/collect）整体隐藏，且无任何可见回路（逃生门
 *   只有 Ctrl+K「列表视图」这条隐藏知识）。本跑按方案 B 落地：浏览收进搜索面板——
 *   空态/零命中态挂「浏览全部文档 →」钮，走 flushThenView('list')（与 rail / 命令面板同真源）。
 *
 * 验证：
 *   A 源码接线（renderer.js）：helper 定义 / 单一真源切换 / 两处挂载点（空态 + 零命中态）
 *   B 场景极简不回胖：daily/collect 的 railHidden 仍含 doclist（方案 B 不恢复 rail 图标）
 *   C CSS（styles.css）：.search-pane-browse 块存在、全 token 零字面色值、不带 will-change
 *   D 算法有牙：删掉 flushThenView('list') 接线 → 断言必须转红（mutated=false）
 *
 * 纪律：纯静态断言 + 字符串变异，零 IO 零临时目录。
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

// ---------- A 源码接线 ----------
section('A 源码接线（renderer.js）');
const R = norm(readSrc('renderer.js'));
ok(/function searchBrowseAllBtn\(\)/.test(R), '定义 searchBrowseAllBtn（搜索面板浏览回路钮）');
ok(/className\s*=\s*'search-pane-browse'/.test(R), '按钮挂 .search-pane-browse 样式类');
ok(/textContent\s*=\s*'浏览全部文档 →'/.test(R), '按钮文案「浏览全部文档 →」可见可发现');
// 单一真源：切换必须走 onRailTabClick('doclist')（v3.8.5 重基线：等价真点「文档列表」标签——
//   落 doclist 档 + applyCollapse 收口显隐 + setView('list') 由 case doclist 单源触发。
//   原 flushThenView('list') 不动 sideTab → 列表渲进 body.side-tab-search 藏掉的隐藏面板，真机「点了没反应」）
const fnBody = (R.split('function searchBrowseAllBtn()')[1] || '').split('\n}')[0];
ok(/onRailTabClick\('doclist'\)/.test(fnBody), 'helper 内走 onRailTabClick(\'doclist\')（标签语义单源，档位+显隐一起收口）');
ok(!/flushThenView\('list'\)/.test(fnBody), '不再走 flushThenView(\'list\')（v3.8.4 版本会渲染进隐藏面板，已退役）');
ok(/p\.out\.appendChild\(searchBrowseAllBtn\(\)\)/.test(R), '挂载点①：renderSearchPane 空态（无关键词即见）');
ok(/out\.appendChild\(searchBrowseAllBtn\(\)\)/.test(R), '挂载点②：renderSearchHits 零命中态（找不到即见）');
// v3.34.0 显式重基线：2 → 3 —— 相关度模式零命中态（renderRankedHits）同样给浏览回路，
//   与空态/零命中同口径（多词查询更容易零命中，恰恰最需要「随手翻全库」的出口）。
ok((R.match(/appendChild\(searchBrowseAllBtn\(\)\)/g) || []).length === 3,
  '挂载点恰三处（空态 + 字面零命中 + 相关度零命中），不重复挂', 'n=' + (R.match(/appendChild\(searchBrowseAllBtn\(\)\)/g) || []).length);

// ---------- B 场景档位（v3.8.6 重基线：记录场景恢复 doclist 首位；v3.10 note 退役） ----------
section('B 记录场景档位（v3.8.6：doclist 恢复到库入口正下方）');
ok(/railOrder:\s*\['doclist',\s*'diary',\s*'excerpt',\s*'todo',\s*'meetings',\s*'studio',\s*'recent',\s*'search',\s*'ai'\]/.test(R), 'v3.12.7 平铺 railOrder 首位 doclist（选完文档库，下面第一个就是点出文档；四场景同一份）');
ok(/railHidden:\s*\['docs',\s*'meeting',\s*'project',\s*'task'\]/.test(R), 'railHidden 精确补集（docs 树/meeting/project/task 隐藏）');

// ---------- C CSS ----------
section('C CSS（styles.css，全 token 零字面色值）');
const CSS = norm(readSrc('styles.css'));
const m = CSS.match(/\.search-pane-browse\s*\{([\s\S]*?)\n\}/);
ok(!!m, '.search-pane-browse 样式块存在');
if (m) {
  const block = m[1];
  ok(!/#[0-9a-fA-F]{3,8}\b/.test(block), '块内零字面色值（全走 var(--*) token）');
  ok(/var\(--/.test(block), '块内消费主题 token（18 主题自适应）');
  ok(!/will-change/.test(block), '不带 will-change（骨架硬约束）');
  ok(!/transition:[^;]*box-shadow/.test(block), 'transition 不含 box-shadow（骨架硬约束）');
}

// ---------- D 算法有牙 ----------
section('D 有牙自证（删切换接线 → 必须转红）');
const R_MUT = R.replace("btn.addEventListener('click', function () { onRailTabClick('doclist'); });", "btn.addEventListener('click', function () {});");
const fnBodyMut = (R_MUT.split('function searchBrowseAllBtn()')[1] || '').split('\n}')[0];
ok(/onRailTabClick\('doclist'\)/.test(fnBody) && !/onRailTabClick\('doclist'\)/.test(fnBodyMut),
  '变异自证：删掉 onRailTabClick(\'doclist\') 接线后 A 组断言必红（pristine=true / mutated=false）');

console.log('\n----------------------------------------');
console.log('浏览回路钮门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
