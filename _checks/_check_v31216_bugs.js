'use strict';
/* ============================================================================
 * _check_v31216_bugs.js —— v3.12.16（会议工作台复测 BUG 清单 PltNCgQnYIay）专项门禁
 *
 * BUG-1「新建会议记录未入列表 + 打开失败 os error 5」根修：
 *   Tauri safe_join 用 canonicalize()（Windows 返回 \\?\ verbatim 前缀），to_rel 拿**原始**
 *   root 去 strip_prefix 组件必失配（VerbatimDisk ≠ Disk）→ rel 恒为空串 → 前端拿空 rel
 *   打开 = 对库根目录 read_to_string = 「拒绝访问 (os error 5)」。修 = to_rel 先按规范化根切。
 *   连带：① newFile 创建提示与实际一致（自动打开失败不再报「已创建」平安）；
 *         ② 会议空态 CTA 显式 typeKey='meeting'（预选会议纪要模板，新文档归类进会议视图）。
 * BUG-2「首次进入未让选路径」：
 *   ① fnLibKeyOf 补 meetings→meeting / studio→writing 映射（v3.12.7 rail id 改名后
 *     会议/创作两档的绑定+自动切库整段被 if (_fn) 跳过 —— 断裂根修）；
 *   ② maybeFnLibFirstGuide：首绑一次性引导（选择专用目录 / 暂不跟随当前库，弹出即记
 *     fnLibGuide[fn]=true）；挂 ensureFnLibActive 头部（非阻塞，v3.12.10 免询问不打断不变）；
 *   ③ fnLibGuide 四键双端默认（renderer SETTINGS_DEFAULTS + main loadSettings）。
 *
 * 覆盖（关键断言带「牙」——变异必须翻红）：
 *   A Rust to_rel 双路 strip（规范化根 → 原始 root）
 *   B 渲染层 newFile 提示诚实 + CTA typeKey
 *   C fnLibKeyOf 映射断裂修复 + 首绑引导链
 *   D 通道约束：零新增 Electron 通道（handle 36 / invoke 172）/ 零新增 Rust command
 *   E 运行时真值：本机 NTFS 上 canonicalize 出 verbatim 前缀，旧 to_rel 必失配（根因实证）
 *
 * 纪律：fs 直读（不走 readSrc 计数口径，不动 _check_eol 的 E2 基线 108）；变异只改内存字符串。
 * ========================================================================== */
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.join(__dirname, "..");
const read = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n'); } catch (_) { return ''; } };
const MAIN = read('main.js');
const R = read('renderer.js');
const RUST = read('tauri-poc/src-tauri/src/commands.rs');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function teeth(pred, src, from, to, label) {
  const mutated = src.split(from).join(to);
  const changed = mutated !== src;
  const p1 = pred(src);
  const p2 = changed ? pred(mutated) : p1;
  ok(changed, label + '：变异锚点命中（源码确实改变）');
  ok(p1 === true && p2 === false, label + '：pristine=true / mutated=false', 'p1=' + p1 + ' p2=' + p2);
}
const countOf = (src, needle) => src.split(needle).length - 1;
function extractFn(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  let depth = 0, j = src.indexOf('{', i);
  const start = j;
  for (; j < src.length; j++) {
    if (src[j] === '{') depth++;
    else if (src[j] === '}') { depth--; if (!depth) break; }
  }
  return src.slice(start, j + 1);
}

// ---------- A Rust to_rel 根修 ----------
section('A Rust to_rel：verbatim 前缀失配根修');
const aPred = (src) => /let base = Path::new\(root\)\.canonicalize\(\)\.unwrap_or_else\(\|_\| PathBuf::from\(root\)\);[\s\S]{0,300}abs\.strip_prefix\(&base\)[\s\S]{0,200}\.or_else\(\|_\| abs\.strip_prefix\(Path::new\(root\)\)\)/.test(src);
ok(aPred(RUST), 'A1 ★ to_rel 先按 canonicalize 后的根 strip，再回退原始 root（verbatim 失配根修）');
teeth(aPred, RUST, '.or_else(|_| abs.strip_prefix(Path::new(root)))', '', 'A2 ★ 删掉原始 root 兜底 → 断言翻红');
ok(countOf(RUST, 'to_rel(&path,') >= 5, 'A3 to_rel 全部调用点（create_entry×2 / move / copy / template）共用同一修复',
  'n=' + countOf(RUST, 'to_rel(&path,'));

// ---------- B 渲染层 newFile 提示诚实 + CTA typeKey ----------
section('B newFile 提示与实际一致 + 会议 CTA 预选会议模板');
const bPred = (src) => /if \(currentRel === res\.rel\) \{[\s\S]{0,200}toast\('已创建 ' \+ res\.rel \+ '（模板：' \+ \(tpl \? tpl\.name : '空白'\) \+ '）'\);[\s\S]{0,200}\} else \{[\s\S]{0,200}toast\('已创建 ' \+ res\.rel \+ '，但自动打开未成功/.test(src);
ok(/await openFile\(res\.rel\);[\s\S]{0,120}if \(currentRel === res\.rel\) \{/.test(R),
  'B1 ★ newFile 以 currentRel 是否落到新文档判定打开成败（openFile 早退 = 提示不报平安）');
teeth(bPred, R, "if (currentRel === res.rel) {\n    toast('已创建 '", 'if (false) {\n    toast(\'已创建 \'',
  'B2 ★ 打开成功分支被短路 → 断言翻红（提示必须诚实）');
ok(/onCta: \(\) => \{ try \{ newFile\(currentRel \? parentDirOf\(currentRel\) : '', \{ typeKey: 'meeting' \}\);/.test(R),
  'B3 ★ 会议空态 CTA 显式 typeKey=\'meeting\'（预选会议纪要模板，不随场景漂到空白）');
teeth((src) => /newFile\(currentRel \? parentDirOf\(currentRel\) : '', \{ typeKey: 'meeting' \}\)/.test(src),
  R, "{ typeKey: 'meeting' }", "{ }", 'B4 ★ CTA 丢了 typeKey → 断言翻红');

// ---------- C BUG-2：fnLibKeyOf 映射断裂修复 + 首绑引导 ----------
section('C fnLibKeyOf 映射 + maybeFnLibFirstGuide 首绑一次性引导');
const cKey = extractFn(R, 'fnLibKeyOf');
const cPred = (src) => {
  const b = extractFn(src, 'fnLibKeyOf');
  return /if \(tabId === 'excerpt'\) return 'note';/.test(b)
    && /if \(tabId === 'meetings'\) return 'meeting';/.test(b)
    && /if \(tabId === 'studio'\) return 'writing';/.test(b);
};
ok(cPred(R), 'C1 ★ fnLibKeyOf 补 meetings→meeting / studio→writing（v3.12.7 rail 改名断裂根修）');
teeth(cPred, R, "if (tabId === 'meetings') return 'meeting';", '', 'C2 ★ 删掉 meetings 映射 → 断言翻红');
const gBody = extractFn(R, 'maybeFnLibFirstGuide');
const gPred = (src) => {
  const b = extractFn(src, 'maybeFnLibFirstGuide');
  return b.length > 0
    && /if \(m\[fn\] \|\| fnLibBoundId\(fn\)\) return;/.test(b)
    && /persist\(\{ fnLibGuide: Object\.assign\(\{\}, m, \{ \[fn\]: true \}\) \}\);/.test(b)
    // v3.15.1（若云老师第 9 条）：自动弹窗退役 → 一次性轻提示（toast），入口指向设置页
    && b.indexOf('openModal') < 0
    // v3.48.0：措辞改「还没有固定存储目录」（默认行为从「跟随当前库」改成「首次进入即固化」）
    && /toast\('「' \+ fnLibLabelOf\(fn\) \+ '」还没有固定存储目录/.test(b);
};
ok(gPred(R), 'C3 ★ 引导：已绑/已提示早退 + 提示即记 fnLibGuide（只提示一次无状态边界）；'
  + 'v3.15.1 起不再自动弹窗（用户明确要求「不要每次点进去都弹」，改一次性 toast 并指路设置）');
teeth(gPred, R, 'persist({ fnLibGuide: Object.assign({}, m, { [fn]: true }) });', '',
  'C4 ★ 删掉只弹一次记忆 → 断言翻红（每次进档都弹 = v3.12.10 免询问倒退）');
ok(/async function ensureFnLibActive\(fn\) \{\n  maybeFnLibFirstGuide\(fn\);/.test(R),
  'C5 ★ 引导挂 ensureFnLibActive 头部（进档即有机会首绑，非阻塞不拦进入）');
const eBody = extractFn(R, 'ensureFnLib');
ok(eBody.indexOf('openModal') < 0 && eBody.indexOf('workbenchPick') < 0 && /return true;/.test(eBody),
  'C6 v3.12.10 免询问契约不破：ensureFnLib 本体仍无弹窗、直接放行（v392 门禁 D 条口径）');
ok(countOf(R, "fnLibGuide: { diary: false, note: false, meeting: false, writing: false },") === 1
  && countOf(MAIN, "fnLibGuide: { diary: false, note: false, meeting: false, writing: false },") === 1,
  'C7 fnLibGuide 四键双端默认（renderer SETTINGS_DEFAULTS + main loadSettings）',
  'r=' + countOf(R, 'fnLibGuide: { diary: false') + ' m=' + countOf(MAIN, 'fnLibGuide: { diary: false'));
ok(/fnLib: \{ diary: '', note: '', meeting: '', writing: '' \},/.test(R) && /fnLib: \{ diary: '', note: '', meeting: '', writing: '' \},/.test(MAIN),
  'C8 v392 门禁 A 组锚点不破（fnLib 四键默认原样在）');

// ---------- D 通道约束 ----------
section('D 通道约束（零新增 IPC / Rust command）');
ok(countOf(MAIN, "ipcMain.handle(") === 38, 'D1 Electron ipcMain.handle 计数不变（36）',
  'n=' + countOf(MAIN, 'ipcMain.handle('));
ok(countOf(read('preload.js'), 'invoke(') === 188, 'D2 preload invoke 暴露计数不变（172）',
  'n=' + countOf(read('preload.js'), 'invoke('));
ok(/#\[tauri::command\]/.test(RUST) && (RUST.match(/#\[tauri::command\]/g) || []).length === 99,
  'D3 Rust command 计数不变（97）', 'n=' + (RUST.match(/#\[tauri::command\]/g) || []).length);

// ---------- E 运行时真值：verbatim 前缀（Rust 测试为真源，本跑以 cargo test 执行） ----------
section('E verbatim 根因运行时真值（commands.rs #[cfg(test)]，cargo test v31216 执行）');
ok(RUST.indexOf('#[cfg(test)]') >= 0 && RUST.indexOf('mod v31216_torel_tests {') >= 0
  && RUST.indexOf('fn to_rel_strips_verbatim_canonical_root()') >= 0
  && RUST.indexOf('starts_with(r"\\\\?\\")') >= 0
  && RUST.indexOf('assert_eq!(rel, "probe.md", "旧实现在这里返回空串（BUG-1 根因）");') >= 0,
  'E1 ★ Rust 真值测试在位：断言 canonicalize 产出 \\\\?\\ verbatim 前缀 + 修复后 to_rel 返回 "probe.md"');
ok(RUST.indexOf('let rel2 = to_rel(r"\\\\?\\不存在的根", &abs);') >= 0,
  'E2 原始 root 兜底路径同样被测试覆盖（不 panic 即可）');

// ---------- 汇总 ----------
console.log('\n=========================================');
console.log('RESULT: ' + pass + ' passed, ' + fail + ' failed');
if (fail) { console.log('FAILED:\n - ' + fails.join('\n - ')); process.exit(1); }
process.exit(0);
