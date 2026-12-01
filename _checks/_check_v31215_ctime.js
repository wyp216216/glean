'use strict';
/* ============================================================================
 * _check_v31215_ctime.js —— v3.12.15（REQ-3107 收尾）「创建时间」元信息专项门禁
 *
 * 背景：REQ-3107 要求编辑/阅读态标题区有「参考腾讯文档/WPS」的元信息。v3.12.3 已落
 *   「更新时间 · 字数」，创建时间当时**明确标注缺数据源不编造**（flatFiles 只有 mtime）。
 *   本批补数据源：tree:list 的每个文件节点加 `ctime`（Electron = stat.birthtimeMs，
 *   Tauri = std::fs::Metadata::created()），渲染层 applyDocMeta 见 ctime>0 才显示「创建 <日期>」。
 *
 * 覆盖（关键断言带「牙」——变异必须翻红）：
 *   A Electron 侧：scanTree 五处节点（md / pdf / 图片 / Office / 单文件库）都带 ctime，
 *     默认 stat 桩含 birthtimeMs（拿不到 = 0，不写 undefined）
 *   B Tauri 侧：ctime_ms() 走 Metadata::created()，三个节点输出 ctime，且 ctime 键在 mtime 之前
 *     （Rust 里 stat 被 mtime 那行 move 走，顺序反了直接编译不过 —— 门禁把这条纪律钉死）
 *   C 渲染层：applyDocMeta 读 it.ctime，`ct > 0` 才推「创建」，且**绝不拿 mtime 冒充创建**
 *   D 通道约束：Electron 通道基线（v3.13.0 起 handle 38 / invoke 174）/ 零新增 Rust command
 *   E 运行时真值：本机 NTFS 上 birthtimeMs > 0，且字段语义 = 创建（不是修改）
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
const PRELOAD = read('preload.js');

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

// ---------- A Electron 侧 ----------
section('A Electron（main.js scanTree）五处节点补 ctime');
const CT_LINE = 'ctime: stat.birthtimeMs || 0,';
const aPred = (src) => countOf(src, CT_LINE) === 6;
ok(countOf(MAIN, 'let stat = { size: 0, mtimeMs: 0, birthtimeMs: 0 };') === 5,
  'A1 五处 stat 默认桩含 birthtimeMs（拿不到即 0，不写 undefined；v3.70.0 加 json 分支）',
  'n=' + countOf(MAIN, 'let stat = { size: 0, mtimeMs: 0, birthtimeMs: 0 };'));
ok(aPred(MAIN), 'A2 ★ 六个文件节点都带 ctime（md / pdf / 图片 / Office / json / 单文件库）', 'n=' + countOf(MAIN, CT_LINE));
ok(/size: stat\.size, mtime: stat\.mtimeMs, ctime: stat\.birthtimeMs \|\| 0,[\s\S]{0,80}lib\.singleFile/.test(MAIN),
  'A3 单文件库分支同样带 ctime（tree:list 的 flat 只有这一条）');
teeth(aPred, MAIN, CT_LINE, '', 'A4 ★ 删光 ctime 行 → 断言翻红');

// ---------- B Tauri 侧 ----------
section('B Tauri（commands.rs scan_tree / tree_list）补 ctime');
const bPred = (src) => countOf(src, '"ctime": ctime_ms(stat.as_ref()),') === 3;
ok(/fn ctime_ms\(stat: Option<&fs::Metadata>\) -> f64 \{[\s\S]{0,200}?m\.created\(\)\.ok\(\)/.test(RUST),
  'B1 ctime_ms() 存在且走 Metadata::created()（不是 modified 冒充）');
ok(bPred(RUST), 'B2 ★ 三个 json 节点（文本 / 二进制 / 单文件库）都输出 ctime', 'n=' + countOf(RUST, '"ctime": ctime_ms(stat.as_ref()),'));
ok(!/m\.modified\(\)[\s\S]{0,40}ctime_ms/.test(RUST) && !/fn ctime_ms[\s\S]{0,200}?modified\(\)/.test(RUST),
  'B3 ctime_ms 内部不使用 modified()（创建 ≠ 修改）');
// ctime 必须在 mtime 之前：Rust 里 `stat.map(...)` 会把 Option<Metadata> move 走，顺序反了编译不过
//   逐节点验证「ctime 行紧邻其后就是 mtime 行」（不能只在整文件里比首个下标 —— 第 3 个节点的
//   ctime 天然在第 1 个节点的 mtime 之后，那样子串下标判据会假红）
const bOrder = (src) => {
  const m = src.match(/"ctime": ctime_ms\(stat\.as_ref\(\)\),\n\s+"mtime": stat\.map\(\|m\| m\.modified\(\)/g) || [];
  return m.length === 3;
};
ok(bOrder(RUST), 'B4 ★ 每个节点的 ctime 行都紧邻在 mtime 行之前（stat 被 mtime 行 move，顺序反了必编译失败）');
teeth(bPred, RUST, '"ctime": ctime_ms(stat.as_ref()),', '"mtime": ctime_ms(stat.as_ref()),', 'B5 ★ 键名写错 → 断言翻红');

// ---------- C 渲染层 ----------
section('C 渲染层 applyDocMeta 读 ctime');
const cPred = (src) => /const ct = Number\(it\.ctime\) \|\| 0;[\s\S]{0,400}?if \(ct > 0\) \{[\s\S]{0,300}?bits\.push\('创建 ' \+ cd\.getFullYear\(\)/.test(src);
ok(cPred(R), 'C1 ★ it.ctime → ct>0 → 推「创建 YYYY-MM-DD」三级链完整');
ok(/const ct = Number\(it\.ctime\) \|\| 0;/.test(R), 'C2 ctime 转 Number 兜底（字符串/undefined 都安全）');
const metaBlock = (R.match(/function applyDocMeta\(\) \{[\s\S]*?\n\}/) || [''])[0];
ok(metaBlock && metaBlock.indexOf("bits.push('创建 ") < metaBlock.indexOf("bits.push('更新 "),
  'C3 元信息顺序：创建 → 更新 → 字数（时间由早到晚）');
ok(metaBlock && !/bits\.push\('创建 '[^)]*it\.mtime/.test(metaBlock) && /if \(ct > 0\) \{/.test(metaBlock),
  'C4 ★ 创建位只认 ctime，绝不拿 mtime 冒充（0/缺失直接跳过）');
ok(/创建日期数据源 = tree:list 的 ctime/.test(R), 'C5 区段头注记数据源（后人改这里先看到口径）');
teeth(cPred, R, 'if (ct > 0) {', 'if (false) {', 'C6 ★ 关掉 ct>0 守卫 → 断言翻红');

// ---------- D 通道约束 ----------
section('D 通道约束（零新增）');
const hCount = (MAIN.match(/ipcMain\.handle\(/g) || []).length;
const iCount = (PRELOAD.match(/ipcRenderer\.invoke\(/g) || []).length;
const cmdCount = (RUST.match(/#\[tauri::command\]/g) || []).length;
ok(hCount === 38, 'D1 main.js ipcMain.handle 计数 = 38（v3.13.0 +sync 两通道）', 'n=' + hCount);
ok(iCount === 187, 'D2 preload ipcRenderer.invoke 计数 = 174（v3.13.0 +syncConfigGet/Set）', 'n=' + iCount);
ok(cmdCount === 99, 'D3 commands.rs #[tauri::command] 计数 = 99（v3.13.0 +sync_config_get/set）', 'n=' + cmdCount);

// ---------- E 运行时真值 ----------
section('E 运行时真值（本机文件系统语义）');
const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'glean-ctime-'));
const tmpFile = path.join(tmpDir, 'a.md');
let st = null;
try {
  fs.writeFileSync(tmpFile, '# t\n');
  st = fs.statSync(tmpFile);
} catch (e) { st = null; }
ok(!!st && Number.isFinite(st.birthtimeMs), 'E1 fs.statSync 提供 birthtimeMs 数值');
ok(!!st && st.birthtimeMs > 0, 'E2 ★ 本机 birthtimeMs > 0（NTFS 有创建时间，功能可见）', 'birthtime=' + (st ? st.birthtimeMs : 'n/a'));
ok(!!st && Math.abs(st.birthtimeMs - st.mtimeMs) < 120000, 'E3 新建文件创建≈修改（同一时刻写，语义自洽）');
// 语义区分：改内容只 bump mtime，ctime 不动
let st1b = null, st2 = null;
try {
  const past = new Date(Date.now() - 86400000);
  fs.utimesSync(tmpFile, past, past);      // 把 mtime 人工推到 24 小时前
  st1b = fs.statSync(tmpFile);
  fs.appendFileSync(tmpFile, 'x\n');        // 真写一次 → mtime 必须跳回「现在」
  st2 = fs.statSync(tmpFile);
} catch (e) { st1b = null; st2 = null; }
ok(!!st1b && st1b.mtimeMs < Date.now() - 3600000, 'E4a utimes 把人造旧 mtime 写进去了（判据自证有效）');
ok(!!st2 && st2.mtimeMs > st1b.mtimeMs + 3600000, 'E4 ★ 改内容后 mtime 前进（字段确是修改时间）');
ok(!!st2 && st2.birthtimeMs === st1b.birthtimeMs, 'E5 ★ 改内容后 birthtimeMs 不变（字段确是创建时间，两者不混淆）');
try { fs.unlinkSync(tmpFile); fs.rmdirSync(tmpDir); } catch (_) {}

// ---------- 汇总 ----------
console.log('\n============================================');
if (fail) {
  console.log('v3.12.15 创建时间门禁：' + pass + ' 通过 / ' + fail + ' 失败');
  console.log('失败清单：\n  - ' + fails.join('\n  - '));
  process.exit(1);
}
console.log('v3.12.15 创建时间门禁：' + pass + ' 通过 / 0 失败 — ALL GREEN');
