'use strict';
/* ============================================================================
 * _check_v386_doclist_rail.js —— v3.8.6：记录场景恢复「文档列表」rail 首位 门禁
 *
 * 背景（若云老师第三次反馈，产品裁决）：「选择了日常场景以后，我选择了文档库（#rail-lib 切库入口）
 *   以后，下面没有一个让我可以点出文档的功能按钮。」场景化 V1.0 改动2 把 docs/doclist 全藏掉后，
 *   切完库没有任何可见入口点出文档；v3.8.5 的搜索面板回路钮不在用户心智路径上。
 * 修法：daily/collect 的 railOrder **首位**放 doclist（文档列表）——紧跟库入口之下，选完库
 *   下面第一个图标就是「点出文档」；docs(树)/recent 仍隐藏（极简不回胖）。
 *
 * 验证：
 *   A 档位：daily/collect railOrder 首位 doclist；railHidden 精确补集且不含 doclist
 *   B 接线：applySideTab case 'doclist' → setView('list')（列表视图单源）已存在
 *   C 预览：场景弹窗预览行含「文档列表」（RAIL_SHORT_LABELS.doclist）
 *   D 有牙自证（2 处变异）
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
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

// ---------- A 档位 ----------
section('A 记录场景档位（SCENE_DEFS）');
ok(/railOrder:\s*\['doclist',\s*'diary',\s*'note',\s*'excerpt',\s*'todo',\s*'search',\s*'ai'\]/.test(R),
  'A1 daily railOrder 首位 doclist（库入口正下方 = 点出文档）');
ok(/railOrder:\s*\['doclist',\s*'note',\s*'excerpt',\s*'search',\s*'ai'\]/.test(R),
  'A2 collect railOrder 首位 doclist（同口径）');
ok(/railHidden:\s*\['docs',\s*'recent',\s*'meeting',\s*'project',\s*'task',\s*'meetings',\s*'studio'\]/.test(R),
  'A3 daily railHidden = 池−railOrder（docs 树/recent 仍隐藏；不含 doclist）');
ok(/railHidden:\s*\['docs',\s*'recent',\s*'diary',\s*'meeting',\s*'todo',\s*'project',\s*'task',\s*'meetings',\s*'studio'\]/.test(R),
  'A4 collect railHidden = 池−railOrder（同口径）');

// ---------- B 接线 ----------
section('B 点 doclist → 文档列表（applySideTab 单源）');
ok(/case 'doclist':[\s\S]{0,400}?if \(TYPE_TAB_IDS\.indexOf\(view\) >= 0 \|\| view === 'tree'\) setView\('list'\);/.test(R),
  'B1 applySideTab case doclist → setView(\'list\')（列表视图唯一落点）');
ok(/title: '文档列表（点击展开 \/ 收起侧栏）'/.test(R), 'B2 RAIL_TABS 文档列表标签在池（title 可发现）');
ok(/doclist: '文档列表'/.test(R), 'B3 RAIL_SHORT_LABELS.doclist（场景弹窗预览行短名）');

// ---------- C 有牙自证 ----------
section('C 有牙自证（2 处变异，pristine=true / mutated=false）');
const M1 = R.replace("railOrder: ['doclist', 'diary', 'note', 'excerpt', 'todo', 'search', 'ai']", "railOrder: ['diary', 'note', 'excerpt', 'todo', 'search', 'ai']");
ok(/railOrder:\s*\['doclist',\s*'diary'/.test(R) && !/railOrder:\s*\['doclist',\s*'diary'/.test(M1),
  'C1 变异1：daily 摘掉首位 doclist → A1 必红（切完库又没有点出文档的按钮了）');
const M2 = R.replace("if (TYPE_TAB_IDS.indexOf(view) >= 0 || view === 'tree') setView('list');", "if (TYPE_TAB_IDS.indexOf(view) >= 0 || view === 'tree') setView('tree');");
ok(/view === 'tree'\) setView\('list'\);/.test(R) && !/view === 'tree'\) setView\('list'\);/.test(M2),
  'C2 变异2：case doclist 改落 tree → B1 必红（点文档列表出来的是目录树）');

console.log('\n----------------------------------------');
console.log('记录场景文档列表门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
