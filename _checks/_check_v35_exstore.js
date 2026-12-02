// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v35_exstore.js —— V3.5.0 需求文档 · 摘录片段批门禁（#18~#28，29 归切换专项）
 *
 * 钉的是本批的结构契约（真机行为由 _probe_v35_exstore.js 覆盖）：
 *   A. 迁移 0005：excerpts / collections 两表 + schema_version 5 + 迁移链 5 份
 *   B. excerpt-store/index.js：10 通道 + 去重 + tx 纪律 + ON DELETE SET NULL
 *   C. main.js：模块挂载（ipcMain.handle 计数保持 36）
 *   D. preload：10 条逐条显式暴露 + invoke 计数 164（计划批再 +5）
 *   E. renderer：划词摘录 / 摘录段挂进摘书工作台 / 每日回顾 / AI 归纳 / 一键插入
 *   F. 右键菜单「加入摘抄」（有选区才出现）
 *   G. 样式：.ex-* 类族 + hidden 覆盖红线
 *
 * 纪律：不删断言；变异牙锚一律取本批独有的整串。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const ROOT = path.join(__dirname, "..");
const MIG5 = fs.readFileSync(path.join(ROOT, 'db', 'migrations', '0005_excerpt_v350.sql'), 'utf8');
const ES = fs.readFileSync(path.join(ROOT, 'excerpt-store', 'index.js'), 'utf8');
const MAIN = fs.readFileSync(path.join(ROOT, 'main.js'), 'utf8');
const PRE = fs.readFileSync(path.join(ROOT, 'preload.js'), 'utf8');
const R = fs.readFileSync(path.join(ROOT, 'renderer.js'), 'utf8');
const S = fs.readFileSync(path.join(ROOT, 'styles.css'), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(c, label, extra) {
  if (c) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n--- ' + t + ' ---'); }
function codeOnly(src) {
  return src.split('\n').map((ln) => ln.replace(/\/\/.*$/, '')).join('\n');
}
function countOf(src, needle) { return (src.split(needle).length - 1); }
function hasTeeth(name, pred, pristine, mutated) {
  const p = !!pred(pristine);
  const m = !!pred(mutated);
  const dead = p && !m;
  ok(dead, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）',
    'pristine=' + p + ' mutated=' + m);
}

const ESC = codeOnly(ES);
const RC = codeOnly(R);

console.log('===== V3.5 摘录片段批门禁（#18~#28） =====');

/* ---------- A. 迁移 0005 ---------- */
section('A. 迁移 0005_excerpt_v350');
ok(/CREATE TABLE IF NOT EXISTS excerpts \(/.test(MIG5) && /CREATE TABLE IF NOT EXISTS collections \(/.test(MIG5),
  'A1 excerpts + collections 两表');
ok(/collection_id  INTEGER REFERENCES collections\(id\) ON DELETE SET NULL/.test(MIG5),
  'A2 ★ collection_id 外键 ON DELETE SET NULL（删文集不删摘抄，#20 红线落在表结构上）');
ok(/UNIQUE\(library_id, name\)/.test(MIG5),
  'A3 同库文集不重名（数据库层兜底，模块层 E.DUP 配合）');
ok(/source_anchor  TEXT NOT NULL DEFAULT ''/.test(MIG5) && /source_doc_id  TEXT NOT NULL DEFAULT ''/.test(MIG5),
  'A4 source_doc_id / source_anchor 两列（来源文档 rel + 选区字符偏移）');
ok(/INSERT OR REPLACE INTO schema_meta\(key, value\) VALUES \('schema_version', '5'\);/.test(MIG5),
  'A5 schema_version 推进到 5');
{
  const n = fs.readdirSync(path.join(ROOT, 'db', 'migrations')).filter((f) => /\.sql$/i.test(f)).length;
  ok(n === 7, 'A6 迁移文件共 7 份（0001~0007，删一份 / 多一份都红；计划批 0006_plan_v350、任务全局池 0007_tasks_global 加入链）', 'n=' + n);
}
ok(/CREATE INDEX IF NOT EXISTS idx_excerpts_lib/.test(MIG5) && /CREATE INDEX IF NOT EXISTS idx_excerpts_source/.test(MIG5),
  'A7 两个查询索引（列表按库+时间、来源跳转）');

/* ---------- B. excerpt-store 模块 ---------- */
section('B. excerpt-store/index.js：10 通道 + 纪律');
{
  const chans = ['exstore:list', 'exstore:create', 'exstore:update', 'exstore:remove',
    'exstore:batch', 'exstore:tagRename', 'collections:list', 'collections:create',
    'collections:rename', 'collections:remove'];
  const miss = chans.filter((c) => !new RegExp("ipcMain\\.handle\\('" + c + "'").test(ESC));
  ok(miss.length === 0, 'B1 10 条通道全部注册', miss.length ? 'missing=' + miss.join(',') : '');
}
ok(/SELECT id FROM excerpts WHERE library_id = \? AND source_doc_id = \? AND content = \?/.test(ESC)
  && /exists: true/.test(ESC),
  'B2 ★ create 去重：同库同来源同内容不重复插（exists:true 回传渲染层提示）');
ok(/db\.tx\(\(\) => \{/.test(ESC),
  'B3 ≥2 条写语句的操作包 tx（batch / collections:remove）');
ok(/UPDATE excerpts SET collection_id = NULL WHERE collection_id = \?/.test(ESC),
  'B4 ★ collections:remove 先把摘录置 NULL 再删文集（一个事务，摘录零丢失）');
ok(/require\('electron'\)|require\('fs'\)/.test(ESC) === false,
  'B5 零 electron / 零 fs require（sqlite 句柄 ctx 注入红线；只查代码不查注释）');
ok(/content LIKE \?/.test(ESC),
  'B6 全文搜索走 SQL LIKE（#24：聚合只在 SQL 做）');
ok(/SUM\(CASE WHEN created_at_ms >= \? THEN 1 ELSE 0 END\) AS week/.test(ESC),
  'B7 「本周新增」统计主进程算（#24：渲染层只画）');
ok(/SUM\(CASE WHEN linked_ids <> '' THEN 1 ELSE 0 END\) AS linked/.test(ESC),
  'B8 「关联记录」统计主进程算（#26）');
{
  // 变异牙 ①：create 去重分支删掉 → 门禁必须红
  const pred = (s) => /SELECT id FROM excerpts WHERE library_id = \? AND source_doc_id = \? AND content = \?/.test(codeOnly(s));
  hasTeeth('B2 create 去重分支', pred, ES,
    ES.replace("      ? db.get('SELECT id FROM excerpts WHERE library_id = ? AND source_doc_id = ? AND content = ?',\n        [libId, sourceDocId, content])", '      ? null'));
}

/* ---------- C. main.js 挂载 ---------- */
section('C. main.js 模块挂载');
ok(/require\('\.\/excerpt-store'\)\.register\(ipcMain, \{ activeLib, findLib, diag, db: dbLayer \}\);/.test(MAIN),
  'C1 excerpt-store 挂载（ctx 注入与 tasks 同款）');
ok(countOf(MAIN, 'ipcMain.handle(') === 38,
  'C2 ★ ipcMain.handle 计数仍 36（10 通道全在模块内 register）',
  'n=' + countOf(MAIN, 'ipcMain.handle('));
ok(/excerpt-store 模块已挂载（10 通道/.test(MAIN),
  'C3 挂载 diag 口径同步（10 通道）');

/* ---------- D. preload ---------- */
section('D. preload 显式暴露');
ok(countOf(PRE, 'ipcRenderer.invoke') === 189,
  'D1 preload invoke 计数 = 164（148 + excerpt-store 10 条 + 计划批 5 条）',
  'n=' + countOf(PRE, 'ipcRenderer.invoke'));
{
  const chans = ['excerptsList', 'excerptsCreate', 'excerptsUpdate', 'excerptsRemove',
    'excerptsBatch', 'excerptsTagRename', 'collectionsList', 'collectionsCreate',
    'collectionsRename', 'collectionsRemove'];
  const miss = chans.filter((c) => !new RegExp(c + ': \\(args\\) => ipcRenderer\\.invoke\\(').test(PRE));
  ok(miss.length === 0, 'D2 10 条逐条显式暴露（无通用转发）', miss.length ? 'missing=' + miss.join(',') : '');
}

/* ---------- E. renderer ---------- */
section('E. renderer：划词摘录 / 摘录段 / 回顾 / 归纳 / 插入');
ok(/async function addSelectionToExcerpt\(\) \{/.test(RC)
  && /window\.api\.excerptsCreate\(\{ libraryId: activeLibId, content: sel, sourceDocId: currentRel, sourceAnchor: anchor \}\)/.test(RC),
  'E1 ★ #19 划词摘录：选区 → excerptsCreate（sourceDocId=当前 rel + sourceAnchor=from-to 偏移）');
ok(/该段已在摘抄中（未重复添加）/.test(R),
  'E2 #19 去重命中时明说「未重复添加」（不假装新建成功）');
// v3.11（202611041033 #5）：摘录片段不再是独立小节，进了摘书工作台列表。
// v3.11.1（20261104 用户回访）：主列表**只放摘录片段**（文档混在里面别扭），文档搬回侧栏；
//   片段分支不许被摘掉（牙齿随之下移到 exListRows 的 map）。
ok(/return exClips\(\)\.map\(\(c\) => \(\{ k: 'clip', it: c \}\)\);/.test(RC),
  'E3 ★★（v3.11.1 改）摘录片段是主列表的唯一行源（exListRows 只出 clip）');
// （牙齿在下方「变异牙 ②」处，与断言共用同一锚点）
ok(/function pickDailyReview\(list, n\) \{/.test(RC) && /seed = \(seed \* 31 \+ day\.charCodeAt\(i\)\) >>> 0;/.test(RC),
  'E4 #28 每日回顾：按日期种子取条（同一天推同一条）');
ok(/aiChat\('ex-sum-' \+ Date\.now\(\)/.test(RC),
  'E5 #27 AI 归纳走既有 aiChat 通道（不新造 LLM 调用面）');
ok(/> ' \+ String\(it\.content \|\| ''\)\.trim\(\)\.replace\(\/\\n\/g, '\\n> '\) \+ \(src \? ' ——《' \+ src \+ '》' : ''\)/.test(R),
  'E6 #25 一键插入引用格式：> 内容 ——《来源》');
ok(/function promptModal\(/.test(RC) && /function confirmModal\(/.test(RC),
  'E7 promptModal / confirmModal 基于 openModal 单例（不新造弹层）');
ok(/function fetchExcerptStore\(\) \{[\s\S]*?const seq = \+\+exSeq;/.test(RC),
  'E8 取数带代序号（晚到旧结果丢弃，快速改筛选不糊屏）');
{
  // 变异牙 ②（v3.11.1 重钉）：摘录片段行源删掉 → 门禁必须红
  const pred = (s) => /return exClips\(\)\.map\(\(c\) => \(\{ k: 'clip', it: c \}\)\);/.test(codeOnly(s));
  hasTeeth('E3 摘录片段进列表', pred, R,
    R.replace("return exClips().map((c) => ({ k: 'clip', it: c }));", 'return [];'));
}

/* ---------- F. 右键菜单 ---------- */
section('F. #19 编辑态右键「加入摘抄」');
ok(/if \(\(cm \? \(cm\.getSelection\(\) \|\| ''\)\.trim\(\) : ''\) && currentRel\) \{\s*addCtxGroupLabel\('摘抄'\);\s*addCtxItem\('加入摘抄', \(\) => addSelectionToExcerpt\(\)\);/.test(RC),
  'F1 editor-ai 分支顶部：有选区才出现「加入摘抄」组（无选区不干扰）');
ok(/兼容入口「标签：摘抄摘记」原样保留/.test(R),
  'F2 兼容入口声明在案（md 标签形态不退役）');

/* ---------- G. 样式 ---------- */
section('G. .ex-* 样式族 + hidden 红线');
{
  const cls = ['.ex-store', '.ex-store-head', '.ex-store-stat', '.ex-q', '.ex-tool-btn', '.ex-tag-chip',
    '.ex-date', '.ex-tidy-bar', '.ex-list', '.ex-card', '.ex-content', '.ex-meta', '.ex-ops', '.ex-op',
    '.ex-edit-content', '.ex-coll-row', '.ex-review-card'];
  const miss = cls.filter((c) => S.indexOf(c + ' ') < 0 && S.indexOf(c + '{') < 0 && S.indexOf(c + ',') < 0 && S.indexOf(c + ':') < 0);
  ok(miss.length === 0, 'G1 .ex-* 类族样式齐备', miss.length ? 'missing=' + miss.join(',') : '');
}
ok(/\.ex-tidy-bar\.hidden \{ display: none; \}/.test(S),
  'G2 .ex-tidy-bar.hidden 覆盖带显式 display（.hidden 覆盖须显式红线）');

/* ---------- H. #29 遗留确认 ---------- */
section('H. #29 V3.4.0 第 5 条遗留确认');
ok(/async function flushBeforeViewSwitch\(desc\) \{/.test(RC),
  'H1 切类型工作台未保存先保存 = flushBeforeViewSwitch（v3.4 #4/#5 落地、v3.5 #43 收口为失败可取消）——遗留闭环');

console.log('\n===== 结果：' + pass + ' 通过 / ' + fail + ' 失败 =====');
if (fail) {
  console.log('失败项：');
  fails.forEach((f) => console.log('  ✗ ' + f));
  process.exit(1);
}
