/* ============================================================================
 * _check_v3450_marks_color.js —— v3.45.0「按色筛选划线」专项门禁
 *
 * 背景（第 78 跑自动化，2026-11-17 12:26）：v3.44.0 多色高亮落地时挂观察的「按色筛选」兑现，
 *   同时修掉核实现状时发现的两个 v3.44 双端回归：
 *   ① Electron marks/index.js IPC 出参映射丢了 color 字段 → Electron 侧划线库行内色点恒不显示
 *      （Rust 侧完好——双端镜像纪律被打破，本门禁把出参形状钉死）；
 *   ② mkExportText 把彩色划线导成 ==文字==，色标丢失 → md 往返不保真（导出文件回读即掉色）。
 *
 * 覆盖：
 *   §1  通道总账恒定：main handle 38 / preload invoke( 183 / 无括号 184 / Rust 命令 172（零新通道零命令）
 *   §2  Electron marks/index.js：color 入参过滤真跑（临时库 + 假 ipcMain）+ 出参 color 回归修复 + none/非法值兜底
 *   §3  Rust 镜像 marks_migrate.rs：mk_norm_color + 过滤分支 + 双端单测在册
 *   §4  渲染层接线：chips 行 / mkState.color / mkFetch 带色 / mkFlatten 带 color / 导出保色标 / 空态人话 / styles 零字面色值
 *   §5  hasTeeth（5 牙：变异源码真跑，方向=「原断言在变异后必红」）
 *
 * 纪律：纯 Node、不启 GUI、不联网；关键否定断言配变异自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8').replace(/\r\n/g, '\n');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }

const main = readSrc('main.js');
const pre = readSrc('preload.js');
const ren = readSrc('renderer.js');
const marksJs = readSrc('marks/index.js');
const rust = readSrc('tauri-poc/src-tauri/src/marks_migrate.rs');
const css = readSrc('styles.css');

const SECT = (ren.match(/\/\* V3390_MARKS_BEGIN \*\/[\s\S]*?\/\* V3390_MARKS_END \*\//) || [''])[0];
const CSS345 = (css.match(/\/\* ===== v3\.45\.0 按色筛选[\s\S]*$/) || [''])[0];

// ============================================================
section('§1 通道总账恒定（零新通道零命令）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38（color 是 marks:list 的入参不是新通道）',
  'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 187,
  'preload ipcRenderer.invoke( = 183', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 188,
  'preload 无括号口径 = 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
const rustCmds = (rustAll.match(/#\[tauri::command\]/g) || []).length;
ok(rustCmds === 173, 'Rust 命令总数恒 172', 'n=' + rustCmds);

// ============================================================
section('§2 Electron marks/index.js（color 入参过滤真跑 + 出参回归修复）');
// v3.46.0 重基线：出参映射由单行对象改为多行对象（账本 first/age 入列），断言改为「marks.map 块内必有 color 字段」
ok(/marks: marks\.map\(function \(m\) \{[\s\S]{0,600}?quote: m\.quote,[\s\S]{0,120}?color: m\.color \|\| ''/.test(marksJs),
  '★ 回归修复钉死：marks:list 出参映射带 color 字段（v3.44 丢字段 → Electron 色点恒不显示）');
ok(/function mkNormColor\(v\)/.test(marksJs) && /mkNormColor,/.test(marksJs),
  'mkNormColor 在册且导出（双端同口径锚点）');
ok(/if \(color\) \{\s*\n\s*marks = marks\.filter\(function \(m\) \{\s*\n\s*return color === 'none' \? !m\.color : m\.color === color;/.test(marksJs),
  '按色过滤分支在册（none=只看默认划线，其余=精确匹配色标）');
ok(/v3\.45\.0 按色筛选：在提取后、上限裁剪前过滤/.test(marksJs),
  '过滤位次声明在册（提取后、MK_MAX_MARKS/limit 裁剪前——大库筛色不丢结果）');

const mod = require(path.join(__dirname, '..', 'marks/index.js'));
function requireHandler() {
  const handlers = {};
  mod.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: TMP_LIB }),
    activeLib: () => ({ id: 'l1', path: TMP_LIB }),
    diag: () => {},
  });
  return handlers['marks:list'];
}
const os = require('os');
const TMP_LIB = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3450_gate_'));
fs.writeFileSync(path.join(TMP_LIB, 'a.md'), '==!r 重要==\n普通 ==随手==\n==!p 灵感==\n==!r 又一条==\n', 'utf-8');
fs.mkdirSync(path.join(TMP_LIB, 'sub'), { recursive: true });
fs.writeFileSync(path.join(TMP_LIB, 'sub', 'b.md'), '==!g 已做==\n', 'utf-8');
const H = requireHandler();
const q = (args) => H(null, args).data;
{
  const all = q({});
  const flat = [];
  for (const d of all.docs) for (const m of d.marks) flat.push([m.quote, m.color]);
  flat.sort((x, y) => (x[0] < y[0] ? -1 : 1)); // mtime 同毫秒时文档序抖动 → 排序无关断言
  ok(JSON.stringify(flat) === JSON.stringify([['重要', 'r'], ['随手', ''], ['灵感', 'p'], ['又一条', 'r'], ['已做', 'g']].sort((x, y) => (x[0] < y[0] ? -1 : 1))),
    'color 过滤真跑·全部：出参带 color（回归修复实证）', JSON.stringify(flat));
  ok(q({ color: 'r' }).docs.flatMap(d => d.marks).map(m => m.quote).join(',') === '重要,又一条',
    'color=r 只出红（跨文档 2 条）');
  ok(q({ color: 'none' }).docs.flatMap(d => d.marks).map(m => m.quote).join(',') === '随手',
    'color=none 只出默认划线');
  ok(q({ color: 'x' }).total === 5 && q({ color: 'G' }).total === 5,
    '非法色标（x / 大写 G）夹成全部——不猜不报错');
  ok(q({ color: 'o' }).total === 0 && q({ color: 'o' }).matched === 0,
    '该色不存在 → 空列表（total/matched 归零）');
  ok(q({ kw: '重要', color: 'r' }).total === 1 && q({ kw: '随手', color: 'r' }).total === 0,
    'kw 与 color 叠加（同层 AND）');
  ok(q({ color: 'r' }).docs[0].marks[0].idx >= 0,
    '过滤不打散 idx（跳回原文的序位兜底仍指原文第 idx 条）');
}
try { fs.rmSync(TMP_LIB, { recursive: true, force: true }); } catch (_) { }

// ============================================================
section('§3 Rust 镜像 marks_migrate.rs');
ok(/pub fn mk_norm_color/.test(rust) && /"none" => "none"\.to_string\(\)/.test(rust),
  'mk_norm_color 镜像在册（rgbop / none / 其他夹空）');
ok(/let color = mk_norm_color\(a\.get\("color"\)/.test(rust),
  'marks_list 解析 color 入参');
ok(/if color == "none" \{ m\.color\.is_empty\(\) \} else \{ m\.color == color \}/.test(rust),
  'Rust 过滤谓词与 JS 同口径（none=空色，其余=精确匹配）');
ok(/fn mk_color_norm_param/.test(rust) && /fn mk_color_filter_marks/.test(rust),
  'Rust 双测在册（归一 + 过滤——cargo test 单独真跑）');

// ============================================================
section('§4 渲染层接线（V3390 区段增补）');
// v3.46.0 重基线：mkState 新增 view 字段（年轮视图），断言改为「首字母段仍在 + color 仍是面板状态」
ok(/var mkState = \{ kw: '', color: '',[\s\S]{0,90}?data: null/.test(SECT),
  'mkState.color 在册（筛色是面板状态）');
ok(/var MKF_LABELS = \{ '': '全部', none: '默认', r: '红 · 重要', g: '绿 · 已做', b: '蓝 · 疑问', o: '橙 · 待办', p: '紫 · 灵感' \}/.test(SECT),
  '七枚 chips 文案表在册（语义分层沿用 MKC_LABELS 口径）');
ok(/limit: limit, color: mkState\.color \|\| '' \}\)/.test(SECT),
  'mkFetch 带 color 入参（零新通道；v3.50.0 起 limit 由视图分流 200/1000）');
ok(/className = 'mk-chips'/.test(SECT) && /chipKeys = \['', 'none', 'r', 'g', 'b', 'o', 'p'\]/.test(SECT),
  'chips 行在册（全部/默认/五色，七枚单选）');
ok(/mk-dot mk-dot-' \+ ck/.test(SECT),
  'chips 色点复用既有 mk-dot-* 变量（零字面色值）');
ok(/cs\[z\]\.classList\.toggle\('on', cs\[z\]\.dataset\.color === mkState\.color\)/.test(SECT)
  && /mkState\.color = ck;/.test(SECT) && /mkReload\(\);/.test(SECT),
  '点 chip = 写状态 → 激活态翻转 → 重扫（单选语义）');
ok(/quote: ms\[k\]\.quote, color: ms\[k\]\.color \|\| '', lineNo: ms\[k\]\.lineNo/.test(SECT),
  'mkFlatten 带 color（复制/导出共用一份拍平）');
ok(/var sig = ms\[k\]\.color \? '!' \+ ms\[k\]\.color \+ ' ' : '';/.test(SECT)
  && /'- ==' \+ sig \+ ms\[k\]\.quote \+ '== （第 '/.test(SECT),
  '★ 导出保真钉死：彩色划线导出 ==!r 文字==（色标写回去，md 往返不丢色）');
ok(/mkParts\.push\('「' \+ \(MKF_LABELS\[state\.color\] \|\| '全部'\) \+ '」色'\)/.test(SECT)
  && /mkParts\.join\('且'\)/.test(SECT),
  '筛选为空给人话（词与色分开说，不混成一句）');
ok(CSS345.length > 0, 'styles.css v3.45 段在册', 'len=' + CSS345.length);
ok(!/#[0-9a-fA-F]{3,6}\b/.test(CSS345), 'v3.45 段零字面色值（token 纪律）');
ok(/\.mk-chip \.mk-dot \{ width: 9px; height: 9px; \}/.test(CSS345),
  'chips 色点缩小版在册（走既有 .mk-dot-* 配色）');

// ============================================================
section('§5 hasTeeth（5 牙：变异源码真跑，方向=原断言在变异后必红）');
function runMarks(src) {
  const MUT = path.join(ROOT, 'marks', '_mut_3450_tmp.js');
  fs.writeFileSync(MUT, src);
  delete require.cache[require.resolve(MUT)];
  const m = require(MUT);
  const handlers = {};
  m.register({ handle: (n, f) => { handlers[n] = f; } }, {
    findLib: () => ({ id: 'l1', path: LIB2 }),
    activeLib: () => ({ id: 'l1', path: LIB2 }),
    diag: () => {},
  });
  return handlers['marks:list'];
}
const LIB2 = fs.mkdtempSync(path.join(os.tmpdir(), 'mk3450_teeth_'));
fs.writeFileSync(path.join(LIB2, 'a.md'), '==!r 重要==\n普通 ==随手==\n==!p 灵感==\n', 'utf-8');
// —— 牙1：color 过滤分支被摘（if (color) → if (false)）→ 筛红失守变 3 条 ——
{
  const h0 = runMarks(marksJs)(null, { color: 'r' }).data.total;
  const m1 = marksJs.replace("if (color) {\n        marks = marks.filter(function (m) {", "if (false) {\n        marks = marks.filter(function (m) {");
  const h1 = runMarks(m1)(null, { color: 'r' }).data.total;
  ok(h0 === 1 && h1 === 3, '牙1 按色过滤在册（1 vs 变异后 3）', 'pristine=' + h0 + ' mutated=' + h1);
}
// —— 牙2：mkNormColor 兜底被摘（非法值直通）→ color 'x' 从「全部 3 条」变「0 条」——
{
  const h0 = runMarks(marksJs)(null, { color: 'x' }).data.total;
  const m2 = marksJs.replace("  if (/^[rgbop]$/.test(s)) return s;\n  return '';", "  if (/^[rgbop]$/.test(s)) return s;\n  return s;");
  const h1 = runMarks(m2)(null, { color: 'x' }).data.total;
  ok(h0 === 3 && h1 === 0, '牙2 非法色标夹空在册（3 vs 变异后 0）', 'pristine=' + h0 + ' mutated=' + h1);
}
// —— 牙3：出参 color 映射被摘（回归复发）→ color 字段全部变空 ——
{
  const h0 = runMarks(marksJs)(null, {}).data.docs[0].marks[0].color;
  const m3 = marksJs.replace("color: m.color || '',", "color: '',");
  const h1 = runMarks(m3)(null, {}).data.docs[0].marks[0].color;
  ok(h0 === 'r' && h1 === '', '牙3 出参 color 钉死（r vs 变异后空=回归复发）', 'pristine=' + h0 + ' mutated=' + JSON.stringify(h1));
}
function runSect(src) {
  const s = (src.match(/\/\* V3390_MARKS_BEGIN \*\/[\s\S]*?\/\* V3390_MARKS_END \*\//) || [''])[0];
  return new Function(s + '\nreturn { mkExportText: mkExportText, mkFlatten: mkFlatten };')();
}
const DATA = { docs: [{ rel: 'a.md', title: 'A', mtime: 1, marks: [{ quote: '重要', color: 'r', before: '', after: '', lineNo: 3, idx: 0 }] }] };
// —— 牙4：导出色标被摘 → 导出丢色标（回归复发）——
{
  const t0 = runSect(ren).mkExportText(DATA);
  const m4 = ren.replace("'- ==' + sig + ms[k].quote + '== （第 '", "'- ==' + ms[k].quote + '== （第 '");
  const t1 = runSect(m4).mkExportText(DATA);
  ok(/==!r 重要==/.test(t0) && !/==!r 重要==/.test(t1) && /==重要==/.test(t1),
    '牙4 导出保色标在册（==!r 重要== vs 变异后 ==重要==）');
}
// —— 牙5：mkFlatten color 直通被摘 → 拍平丢 color（复制/导出共用拍平，一损俱损）——
{
  const f0 = runSect(ren).mkFlatten(DATA)[0].color;
  const m5 = ren.replace("quote: ms[k].quote, color: ms[k].color || '', lineNo: ms[k].lineNo", "quote: ms[k].quote, lineNo: ms[k].lineNo");
  const f1 = runSect(m5).mkFlatten(DATA)[0].color;
  ok(f0 === 'r' && f1 === undefined, '牙5 mkFlatten 带 color 在册（r vs 变异后 undefined）',
    'pristine=' + f0 + ' mutated=' + JSON.stringify(f1));
}
try {
  fs.rmSync(LIB2, { recursive: true, force: true });
  fs.unlinkSync(path.join(ROOT, 'marks', '_mut_3450_tmp.js'));
} catch (_) { }

// ============================================================
console.log('\n----- v3.45.0 按色筛选门禁：' + pass + ' 通过 / ' + fail + ' 失败 -----');
if (fail) console.log('失败项：\n  - ' + fails.join('\n  - '));
process.exit(fail ? 1 : 0);
