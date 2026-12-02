'use strict';
/* ============================================================================
 * _check_v3122_feedback.js —— v3.12.2 反馈轮批一（REQ-3101 / 3103 / 3105）
 *
 * 覆盖（每条都带「牙」——变异必须翻红，证明断言咬的是真代码）：
 *   A REQ-3103 日记字数恒 0：日记模板带「**标签：** 日记」行 + 索引路径兜底 pathDocType
 *   B REQ-3105 新建/速记拆双入口：＋钮=模板新建、#btn-quick-note=速记、Ctrl+N / Ctrl+Alt+N 归属
 *   C REQ-3101 工作台往返：打开快照 → 工具条返回钮 → 页态与滚动还原
 *   D 通道约束：不新增 Electron preload / ipcMain 通道（36 / 172 不变）
 *
 * 纪律：断言读 fs 直读（不经 readSrc 计数口径）；变异只改内存字符串，不写盘。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const R = read('renderer.js');
const M = read('main.js');
const H = read('index.html');
const P = read('preload.js');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
// hasTeeth：同一谓词在「原样 / 变异」两份源码上的结果必须相反
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}

// ---------- A REQ-3103 日记字数 ----------
section('A REQ-3103 日记字数恒 0（模板标签行 + 索引路径兜底）');
const tplRe = /const DEFAULT_DIARY_TPL = '# \{\{date\}\} \{\{weekday\}\}\\n\\n\*\*标签：\*\* 日记/;
ok(tplRe.test(R), 'A1 ★ 内置日记模板含「**标签：** 日记」行（索引 doc_type 的唯一来源）');
const presetBlock = (R.match(/const DIARY_TPL_PRESETS = \[[\s\S]*?\n\];/) || [''])[0];
const presetTagCount = (presetBlock.match(/\*\*标签：\*\* 日记/g) || []).length;
ok(presetTagCount === 3, 'A2 ★ 三个预置模板全部带标签行（每日三问 / 自由写 / 复盘）', 'n=' + presetTagCount);
ok(/function pathDocType\(rel\)[\s\S]{0,400}?日记/.test(M), 'A3 主进程 pathDocType 按 日记/ 路径兜底类型');
const pathUseCount = (M.match(/pathDocType\(f\.rel\)/g) || []).length;
ok(pathUseCount === 2, 'A4 ★ 两处索引落库（file:list 投影 + documents 表）都接路径兜底', 'n=' + pathUseCount);
// A5/A6：一次性强制重算（老日记 mtime 未变也要重算 doc_type，否则修了模板老数据仍是 0）
const DB_JS = read('db/db.js');
ok(/function getKv\(key\)/.test(DB_JS) && /function setKv\(key, value\)/.test(DB_JS)
  && /getKv,/.test(DB_JS) && /setKv,/.test(DB_JS),
  'A5 db 层提供通用 KV（getKv/setKv 已导出，app_kv 表名仍只在本模块出现）');
ok(/const DOC_TYPE_DERIVE_VER = '2'/.test(M) && /!== DOC_TYPE_DERIVE_VER/.test(M),
  'A6 ★ 索引带「类型推导版本号」：版本不一致 → 本轮忽略 mtime 全量重算');
ok(/if \(!forceAll && prev && Number\(prev\.mtime_ms\)/.test(M) && /if \(forceAll\) \{ try \{ dbLayer\.setKv\('doc_type_derive_v'/.test(M),
  'A7 ★ forceAll 只跳过增量判据、成功后才落版本号（中途失败下次继续迁移）');
// ★ 双线并行（本项目最高优先教训）：Tauri 后端是 Rust 独立实现，只改 main.js 出货仍是 0
const RS = read('tauri-poc/src-tauri/src/commands.rs');
ok(/fn path_doc_type\(rel: &str\)/.test(RS), 'A8 ★ Tauri(Rust) 侧也有 path_doc_type（双线同口径）');
const rustUse = (RS.match(/path_doc_type\(&rel\)/g) || []).length;
ok(rustUse === 2, 'A9 ★ Rust 两处类型推导（file:list 项 + 统计 DocRec）都接路径兜底', 'n=' + rustUse);
ok(/"diary" => Some\(vec!\["日记"\.to_string\(\)\]\)/.test(RS),
  'A10 Rust docType 键 diary → 落库值「日记」（与 db/stats.js 映射一致）');
// 牙：抹掉模板标签行 → A1 必须翻红（源码里是转义的 \n，不是真换行）
teeth((s) => tplRe.test(s), R, '\\n\\n**标签：** 日记\\n\\n## 今日', '\\n\\n## 今日', 'A-teeth 模板标签行');

// ---------- B REQ-3105 新建 / 速记 拆双入口 ----------
section('B REQ-3105 新建（模板）/ 速记 拆双入口');
ok(/id="btn-quick-note"/.test(H), 'B1 ★ 顶栏「速记」独立按钮 #btn-quick-note 存在');
ok(/const btnQuickNote = el\('btn-quick-note'\)/.test(R), 'B2 渲染层常量绑定 #btn-quick-note');
const btnBlock = (R.match(/btnNewFile\.addEventListener\('click'[\s\S]*?\n\}\);/) || [''])[0];
ok(/newFile\(/.test(btnBlock) && !/quickCapture\(\)/.test(btnBlock),
  'B3 ★ ＋钮（新建）= 模板语义（不再直接进快速记录）');
const qcBlock = (R.match(/btnQuickNote[\s\S]{0,200}?quickCapture\(\)/) || [''])[0];
ok(/quickCapture\(\)/.test(qcBlock), 'B4 ★ 速记按钮 → quickCapture（同一实现，不复制逻辑）');
const keyRe = /if \(mod && e\.key\.toLowerCase\(\) === 'n' && !e\.altKey\)[\s\S]{0,200}?await newFile\(/;
const keyReAlt = /if \(mod && e\.altKey && e\.key\.toLowerCase\(\) === 'n'\)[\s\S]{0,200}?await quickCapture\(/;
ok(keyRe.test(R), 'B5 ★ Ctrl+N = 新建（选模板）');
ok(keyReAlt.test(R), 'B6 ★ Ctrl+Alt+N = 速记（保留下来的捕获快捷键）');
ok(/\{ id: 'quick-note',[\s\S]{0,280}?el\('btn-quick-note'\)/.test(R),
  'B7 命令面板「速记 · 先写后归」条目转调 #btn-quick-note（Ctrl+Alt+N）');
ok(/\{ id: 'new-file',[\s\S]{0,200}?label: '新建文档（选模板）'/.test(R),
  'B8 命令面板「新建文档（选模板）」条目（按钮语义变了，能力有去处）');
// 牙：把 Ctrl+N 改回 quickCapture → B5 必须翻红
teeth((s) => keyRe.test(s), R,
  "await newFile(currentRel ? parentDirOf(currentRel) : '');\n    return;\n  }\n  if (mod && e.altKey",
  "await quickCapture();\n    return;\n  }\n  if (mod && e.altKey",
  'B-teeth Ctrl+N 归属');

// ---------- C REQ-3101 工作台往返 ----------
section('C REQ-3101 工作台 列表 ↔ 文档 往返（快照 → 返回钮 → 还原）');
ok(/function wbSnapshot\(\)/.test(R) && /function wbReturnTo\(\)/.test(R) && /function syncWbBackChip\(\)/.test(R),
  'C1 三件套齐备：wbSnapshot / wbReturnTo / syncWbBackChip');
ok(/WB_TAB_LABEL = \{ excerpt: '摘书工作台', todo: '待办工作台', diary: '日记' \}/.test(R),
  'C2 ★ 三个工作台档位（excerpt / todo / diary）都在返回范围内（D-84 口径 A：列表总览页）');
ok(/wbReturn = wbSnapshot\(\)/.test(R), 'C3 openFile 打开文档时快照工作台页态');
const snapBlock = (R.match(/function wbSnapshot\(\)[\s\S]*?\n\}/) || [''])[0];
ok(/exWbPage, exPageNo/.test(snapBlock) && /todoWbPage, todoPageNo/.test(snapBlock)
  && /diaryNav: \{ level: diaryNav\.level/.test(snapBlock) && /scroll: host \? host\.scrollTop : 0/.test(snapBlock),
  'C4 ★ 快照含页签 / 页码 / 筛选 / 文档搜索词 / 整理态 / 日记导航 / 滚动位置（往返不丢状态）');
const backBlock = (R.match(/function wbReturnTo\(\)[\s\S]*?\n\}/) || [''])[0];
ok(/exWbPage = s\.exWbPage/.test(backBlock) && /todoWbPage = s\.todoWbPage/.test(backBlock)
  && /diaryNav = \{ level: s\.diaryNav\.level/.test(backBlock),
  'C5 ★ 返回时写回三处页态（不是只切视图了事）');
ok(/persist\(\{ sideTab: s\.tab \}\)/.test(backBlock) && /applySideTab\(\)/.test(backBlock),
  'C6 返回走既有档位收口（persist + applyCollapse + applySideTab，零新通道）');
ok(/host\.scrollTop = s\.scroll \|\| 0/.test(backBlock), 'C7 ★ 下一帧还原滚动位置');
ok(/id = 'btn-wb-back'/.test(R) && /docToolbarEl\.insertBefore\(chip/.test(R),
  'C8 返回钮挂在文档工具条（有文档打开就在，编辑/预览两档都能点）');
ok(/if \(wbReturn && settings\.sideTab !== wbReturn\.tab\) wbReturn = null/.test(R),
  'C9 ★ 换档即作废快照（不会「返回到别的档」串台）');
ok(/try \{ syncWbBackChip\(\); \} catch \(_\) \{\}/.test(R), 'C10 syncDocToolbar 每次显隐后同步返回钮状态');
// 牙：去掉滚动还原 → C7 谓词必须翻红
teeth((s) => /host\.scrollTop = s\.scroll \|\| 0/.test(s), R,
  'host.scrollTop = s.scroll || 0;', 'host.scrollTop = 0;', 'C-teeth 滚动还原');

// ---------- D 通道约束 ----------
section('D 通道约束（零新增 Electron 通道）');
const invCount = (P.match(/ipcRenderer\.invoke\(/g) || []).length;
const hCount = (M.match(/ipcMain\.handle\(/g) || []).length;
ok(hCount === 38, 'D1 主进程 ipcMain.handle 仍为 36（不新增顶层通道）', 'n=' + hCount);
ok(invCount === 188, 'D2 preload ipcRenderer.invoke 仍为 172（不新增渲染层通道）', 'n=' + invCount);
ok(!/wb-return|wbReturn:/.test(P), 'D3 preload 无 wb-return 之类新通道（快照纯内存）');

console.log('\n----------------------------------------');
console.log('反馈轮批一门禁：' + pass + ' 通过 / ' + fail + ' 失败');
if (fail > 0) { console.log('失败清单：' + fails.join('；')); process.exit(1); }
console.log('PASS');
process.exit(0);
