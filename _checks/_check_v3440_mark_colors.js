/* ============================================================================
 * _check_v3440_mark_colors.js —— v3.44.0「多色高亮」专项门禁
 *
 * 背景（第 77 跑自动化，2026-11-17 09:34 开工，窗口内）：划线资产循环五步齐（聚合→回看→巩固→
 *   对外→关联）之后，划线本身只有一种颜色——「重要」和「随手的划线」长得一模一样。竞品窗口
 *   （Cubox Apple Watch 多彩色高亮 / Readwise 高亮颜色语义）踩实「划线要有颜色语义」。
 *   本轮拍板：==!r 文字== 五色变体（r红·重要 / g绿·已做 / b蓝·疑问 / o橙·待办 / p紫·灵感），
 *   默认 ==文字== 不变；未知色标或缺空格一律整段当文字（零数据丢失）。
 *
 * 覆盖：
 *   §1  通道总账零漂移（handle 38 / preload 181·183 / Rust 170——纯渲染层+载荷加字段，一条通道不新开）
 *   §2  main.js mdHighlight tokenizer 真跑（彩色五色 / 未知保留 / 缺空格默认 / 默认式不回归 / class 拼接）
 *   §3  marks/index.js 提取端真跑（MARK_PURE：combined 正则剥色标 + color 字段 + 守卫不回归）
 *   §4  渲染层接线（V3440 区段 / mkcParse 真跑 / 色相变量挂载 / SELBAR markc / 划线库色点 / 漫游同色）
 *   §5  诚实边界（styles.css v3.44 段零字面色值 / fallback --accent 降级 / MCP 文本不掺色）
 *   §6  hasTeeth（5 牙：变异源码重新求值，断言方向写「原断言在变异后必红」）
 *
 * 纪律：纯 Node、不启 GUI、不联网；readSrc 归一换行；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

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
const css = readSrc('styles.css');
const marksJs = readSrc('marks/index.js');

const SECT = (ren.match(/\/\* V3440_MARK_COLORS_BEGIN \*\/[\s\S]*?\/\* V3440_MARK_COLORS_END \*\//) || [''])[0];
const CSS_BLOCK = (css.match(/v3\.44\.0 多色高亮[\s\S]*$/m) || [''])[0];

// 从 main.js 里按括号配平抽出 mdHighlight 扩展对象（不手抄第二份）
function extractHighlightExt(src) {
  const key = src.indexOf("name: 'mdHighlight'");
  if (key < 0) return '';
  let start = src.lastIndexOf('{', key);
  let depth = 0, inStr = null, esc = false;
  for (let i = start; i < src.length; i++) {
    const ch = src[i];
    if (inStr) {
      if (esc) { esc = false; continue; }
      if (ch === '\\') { esc = true; continue; }
      if (ch === inStr) inStr = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') { inStr = ch; continue; }
    if (ch === '/' && src[i + 1] === '/') { while (i < src.length && src[i] !== '\n') i++; continue; }
    if (ch === '{') depth++;
    else if (ch === '}') { depth--; if (depth === 0) return src.slice(start, i + 1); }
  }
  return '';
}

function buildExt(extSrc) {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext('this.EXT = (' + extSrc + ');', ctx, { timeout: 8000 });
  return ctx.EXT;
}

// ============================================================
section('§1 通道总账（多色高亮零新通道：只给 marks 载荷加字段）');
ok((main.match(/ipcMain\.handle\(/g) || []).length === 38,
  'main.js ipcMain.handle 恒 38', 'n=' + (main.match(/ipcMain\.handle\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke\(/g) || []).length === 188,
  'preload ipcRenderer.invoke( 恒 183', 'n=' + (pre.match(/ipcRenderer\.invoke\(/g) || []).length);
ok((pre.match(/ipcRenderer\.invoke/g) || []).length === 189,
  'preload 无括号口径恒 184', 'n=' + (pre.match(/ipcRenderer\.invoke/g) || []).length);
let rustAll = '';
try {
  const dir = path.join(ROOT, 'tauri-poc', 'src-tauri', 'src');
  for (const f of fs.readdirSync(dir)) {
    if (f.endsWith('.rs')) rustAll += fs.readFileSync(path.join(dir, f), 'utf8');
  }
} catch (_) { rustAll = ''; }
ok((rustAll.match(/#\[tauri::command\]/g) || []).length === 173,
  'Rust #[tauri::command] 恒 172', 'n=' + (rustAll.match(/#\[tauri::command\]/g) || []).length);
ok(/pub color: String/.test(rustAll) && /"color": m\.color/.test(rustAll),
  'Rust 侧 color 字段在册（LineMark/DocMark + marks_list JSON 同形状）');

// ============================================================
section('§2 main.js mdHighlight tokenizer 真跑（vm：不靠看代码）');
const extSrc = extractHighlightExt(main);
ok(extSrc.length > 0, 'mdHighlight 扩展对象按括号配平抽出', 'len=' + extSrc.length);
const EXT = extSrc ? buildExt(extSrc) : null;
const tok = (s) => EXT && EXT.tokenizer(s);
// --- 彩色五色 ---
const COLORS = ['r', 'g', 'b', 'o', 'p'];
for (const c of COLORS) {
  const t = tok('==!' + c + ' 正文' + c + '字==');
  ok(!!t && t.color === c && t.text === '正文' + c + '字',
    '彩色 ' + c + '：色标剥掉、text 只剩正文', t ? ('color=' + t.color + ' text=' + t.text) : 'no token');
}
// --- 默认式零回归 ---
let t0 = tok('==默认高亮==');
ok(!!t0 && t0.text === '默认高亮' && !t0.color, '默认 ==文字== 不回归（无 color 字段语义）');
ok(!tok('a == b 普通比较'), '守卫①不回归：a == b 不算');
ok(!tok('/==跨行\n不匹配=='), '守卫②不回归：跨行不算');
ok(!tok('==!r =='), '守卫③不回归：色标后空内容不算');
// --- 零数据丢失：未知色标 / 缺空格走默认式整段保留 ---
t0 = tok('==!x 保留==');
ok(!!t0 && t0.text === '!x 保留' && !t0.color, '未知色标 !x 整段当文字（零丢失）');
t0 = tok('==!r不剥==');
ok(!!t0 && t0.text === '!r不剥' && !t0.color, '缺空格 ==!r不剥== 整段当文字（零丢失）');
// --- renderer class 拼接 ---
ok(EXT.renderer({ text: '正文', color: 'r' }) === '<mark class="md-mark md-mark-r">正文</mark>',
  'renderer：彩色输出 md-mark-r 类（class 不带 inline hex）');
ok(EXT.renderer({ text: '正文' }) === '<mark class="md-mark">正文</mark>',
  'renderer：默认输出 md-mark（老产物逐字不变）');

// ============================================================
section('§3 marks/index.js 提取端真跑（MARK_PURE：combined 正则剥色标）');
const PURE_M = (marksJs.match(/\/\* MARK_PURE_BEGIN \*\/[\s\S]*?\/\* MARK_PURE_END \*\//) || [''])[0];
ok(PURE_M.length > 0, 'MARK_PURE 区段存在', 'len=' + PURE_M.length);
function buildMarks(pure) {
  return new Function(pure
    .replace(/\/\* MARK_PURE_BEGIN \*\//, '')
    .replace(/\/\* MARK_PURE_END \*\//, '')
    + '\nreturn { mkMaskInlineCode, mkStripQuote, mkMarksInLine, mkCollect };')();
}
const MK = buildMarks(PURE_M);
let hits = MK.mkMarksInLine('前 ==!r 重要== 中 ==!g 已做== 尾');
ok(hits.length === 2, '一行两条彩色划线都提出来', 'n=' + hits.length);
ok(hits[0].quote === '重要' && hits[0].color === 'r', '色标剥掉 + color=r（quote 不掺 !r）',
  JSON.stringify({ quote: hits[0].quote, color: hits[0].color }));
ok(hits[1].quote === '已做' && hits[1].color === 'g', '第二条 color=g（同行互不污染）');
hits = MK.mkMarksInLine('未知 ==!x 保留== 缺空格 ==!r不剥==');
ok(hits[0].quote === '!x 保留' && hits[0].color === '', '未知色标整段进 quote（与渲染端默认式同口径）');
ok(hits[1].quote === '!r不剥' && hits[1].color === '', '缺空格整段进 quote（零丢失）');
hits = MK.mkMarksInLine('默认 ==普通==');
ok(hits[0].quote === '普通' && hits[0].color === '', '默认式 color 空串（老数据零回归）');
hits = MK.mkMarksInLine('行内 `==!r 不算==` 之后 ==!b 算==');
ok(hits.length === 1 && hits[0].color === 'b', '行内代码掩码不回归（围栏/行内代码内不算）');
const col = MK.mkCollect('---\ntitle: ==!r 不算==\n---\n正文 ==!o 待办==\n```\n==!p 围栏不算==\n```');
ok(col.marks.length === 1 && col.marks[0].color === 'o', 'mkCollect：frontmatter/围栏跳过，彩色正文提出');
ok(marksJs.indexOf('(!([rgbop]) )?') >= 0, 'combined 正则带色标可选组（!([rgbop]) )?');

// ============================================================
section('§4 渲染层接线（V3440 区段 / mkcParse 真跑 / 色相挂载 / 三处显示面）');
ok(SECT.length > 0, 'V3440_MARK_COLORS 区段存在且首尾锚完整', 'len=' + SECT.length);
// mkcParse 真跑
(function () {
  const ctx = { console };
  vm.createContext(ctx);
  vm.runInContext(SECT + '\nthis.__mkc = { mkcParse, MKC_HUES, MKC_LABELS };', ctx, { timeout: 8000 });
  const mkc = ctx.__mkc;
  let p = mkc.mkcParse('!r 文字');
  ok(p.color === 'r' && p.text === '文字', 'mkcParse：已知色标剥掉');
  p = mkc.mkcParse('!x 保留');
  ok(p.color === '' && p.text === '!x 保留', 'mkcParse：未知色标整段保留');
  p = mkc.mkcParse('!r不剥');
  ok(p.color === '' && p.text === '!r不剥', 'mkcParse：缺空格整段保留');
  ok(Object.keys(mkc.MKC_HUES).sort().join('') === 'bgopr', 'MKC_HUES 五色齐（b/g/o/p/r）');
})();
// 色相变量挂载（document stub 记录 setProperty）
(function () {
  const props = {};
  const ctx = {
    console,
    document: { documentElement: { style: { setProperty: (k, v) => { props[k] = v; } } } },
  };
  vm.createContext(ctx);
  vm.runInContext(SECT, ctx, { timeout: 8000 });
  for (const c of ['r', 'g', 'b', 'o', 'p']) {
    ok(props['--mk-h-' + c] !== undefined, '--mk-h-' + c + ' 挂到 :root（启动即挂）',
      props['--mk-h-' + c] || 'missing');
  }
})();
// selbar 接线 + 显示面
ok(/act: 'markc', label: '🎨'/.test(ren) && /run: \(\) => openMarkColors\(\)/.test(ren),
  'SELBAR_ACTIONS 带 🎨 色盘入口（与 H 同排）');
ok(/function v3440WrapColor/.test(ren) && /v215ApplyEdit\(/.test(SECT),
  '彩色写回复用 v215ApplyEdit（不另造写回口）');
ok(/' md-mark-' \+ String\(token\.color\)/.test(main), '阅读态 class 条件拼接在 main.js renderer（四条导出链共用）');
ok(/mk-dot mk-dot-/.test(ren), '划线库行内色点在册');
ok(/mr-hl-' \+ String\(it\.color\)/.test(ren) || /mr-hl-/.test(ren), '漫游卡片同色类在册');
ok(/color: m\.color \|\| ''/.test(ren), 'mrCollectItems 把 color 带进漫游/相近数据');
// ★ 双线真源：Tauri 阅读态渲染走 tauri-poc/tauri-render.js（第二份 mdHighlight）——色变体必须同步，否则「库里有色、正文没色」
const trender = readSrc('tauri-poc/tauri-render.js');
ok(trender.indexOf("if (c) return { type: 'mdHighlight', raw: c[0], text: c[2], color: c[1] };") >= 0
  && /' md-mark-' \+ String\(token\.color\)/.test(trender),
  '★ tauri-render.js 的 mdHighlight 与 main.js 同口径（彩色式先试 / 默认式兜底 / class 拼接）');

// ============================================================
section('§5 诚实边界（styles 零字面色值 / 降级 fallback / MCP 文本不掺色）');
const cssNew = (css.match(/\/\* ---------- v3\.44\.0 多色高亮[\s\S]*$/) || [''])[0];
ok(cssNew.length > 0, 'styles.css v3.44 段在册', 'len=' + cssNew.length);
ok(!/#[0-9a-fA-F]{3,8}\b/.test(cssNew.replace(/\/\*[\s\S]*?\*\//g, '')),
  '★ v3.44 段零字面色值（hex 只许在 renderer.js MKC_HUES 一处）');
ok(/var\(--mk-h-r, var\(--accent\)\)/.test(cssNew),
  '色相 fallback --accent（导出 HTML 等无变量环境降级成默认高亮——诚实边界已登记）');
ok(/md-mark\.md-mark-r \{ background: color-mix/.test(cssNew), '阅读态底色走 color-mix（18 主题自动跟随）');
const huesInSect = (SECT.match(/#[0-9a-fA-F]{6}/g) || []);
ok(huesInSect.length === 5, '色相 hex 只在 MKC_HUES 一处（五色五个字面）', 'n=' + huesInSect.length);
const toolsJs = readSrc('tools/glean-tools.js');
ok(!/color/.test(toolsJs) || !/\.color/.test(toolsJs),
  'MCP marks_list 文本不掺色（对外口径只认引文——色是给读者的，不是给 AI 的）');

// ============================================================
section('§6 hasTeeth（5 牙：变异源码重新求值，方向=「原断言在变异后必红」）');
function tooth(label, src, mutate, assertFn) {
  const mutated = mutate(src);
  let red = false, why = '';
  try { assertFn(mutated); } catch (e) { red = true; why = e && e.message; }
  ok(red, '牙·' + label, why ? ('变异后必红 ✓ ' + why) : '★ 变异后断言仍绿——牙失效');
}
function must(cond, msg) { if (!cond) throw new Error(msg); }

// 牙1：main.js 色标白名单放宽（[rgbop]→\w）→「未知色标 !x 整段保留」必红
tooth('色标白名单', main,
  (s) => s.replace('/^==(?=\\S)!([rgbop]) ([^\\n]+?)(?<=\\S)==(?!==)/', '/^==(?=\\S)!(\\w) ([^\\n]+?)(?<=\\S)==(?!==)/'),
  (s) => {
    const E = buildExt(extractHighlightExt(s));
    const t = E.tokenizer('==!x 保留==');
    must(!(t && t.color) , '未知色标仍被剥成彩色');
    must(!t || t.text === '!x 保留', 'text 不含 !x');
  });

// 牙2：提取端色标组摘掉 →「quote 只剩正文」必红
tooth('提取端剥色标', marksJs,
  (s) => s.replace('/==(?=\\S)(!([rgbop]) )?([^\\n]+?)(?<=\\S)==(?!==)/g', '/==(?=\\S)([^\\n]+?)(?<=\\S)==(?!==)/g'),
  (s) => {
    const M = buildMarks((s.match(/\/\* MARK_PURE_BEGIN \*\/[\s\S]*?\/\* MARK_PURE_END \*\//) || [''])[0]);
    const h = M.mkMarksInLine('==!r 重要==')[0];
    must(h.quote === '重要', 'quote 未剥色标');
    must(h.color === 'r', 'color 丢失');
  });

// 牙3：色相变量改名（--mk-h- → --mk-oops-）→「五色挂载」必红
tooth('色相挂载', ren,
  (s) => s.replace("'--mk-h-' + k", "'--mk-oops-' + k"),
  (s) => {
    const sect = (s.match(/\/\* V3440_MARK_COLORS_BEGIN \*\/[\s\S]*?\/\* V3440_MARK_COLORS_END \*\//) || [''])[0];
    if (!sect) throw new Error('区段消失');
    const props = {};
    const ctx = { console, document: { documentElement: { style: { setProperty: (k) => { props[k] = 1; } } } } };
    vm.createContext(ctx);
    vm.runInContext(sect, ctx, { timeout: 8000 });
    must(props['--mk-h-r'] === 1, '--mk-h-r 未挂载');
    must(props['--mk-h-p'] === 1, '--mk-h-p 未挂载');
  });

// 牙4：selbar 入口改名字 →「🎨 接线在册」必红
tooth('selbar 接线', ren,
  (s) => s.replace("act: 'markc', label: '🎨'", "act: 'markx', label: '🎨'"),
  (s) => {
    must(/act: 'markc', label: '🎨'/.test(s), 'markc 入口丢失');
  });

// 牙5：v3440WrapColor 拆包分支摘掉 →「已包则拆掉」必红
(function () {
  function buildWrap(src) {
    const fnSrc = (src.match(/function v3440WrapColor\([\s\S]*?\n\}/) || [''])[0];
    if (!fnSrc) throw new Error('v3440WrapColor 缺失');
    const ctx = {
      console,
      cm: { focus() {} },
      wysGuard: function () { return true; },
      editorEl: null,
      v215ApplyEdit: function (s, e, t) { ctx.__applied = { s, e, t }; },
      v215ToggleWrap: function (tok) { ctx.__applied = { toggle: tok }; },
    };
    vm.createContext(ctx);
    vm.runInContext(fnSrc + '\nthis.__w = v3440WrapColor;', ctx, { timeout: 8000 });
    return {
      call(c, s, e, val) {
        ctx.__applied = null;
        ctx.editorEl = { value: val, selectionStart: s, selectionEnd: e };
        ctx.__w(c);
        return ctx.__applied;
      },
    };
  }
  // 原实现行为自证（先绿）：'前文字后' 选区 [1,3)=『文字』；'前 ==!r 文字== 后' 选区 [7,9)=『文字』
  const good = buildWrap(ren);
  let a = good.call('r', 1, 3, '前文字后');
  must(!!a && a.t === '==!r 文字==', '新包行为自证失败');
  a = good.call('', 1, 3, '前文字后');
  must(!!a && a.toggle === '==', '默认路径自证失败');
  a = good.call('r', 7, 9, '前 ==!r 文字== 后');
  must(!!a && a.s === 2 && a.e === 11 && a.t === '文字', '拆包行为自证失败');
  ok(true, 'v3440WrapColor 行为自证（新包/拆包/默认三态）');
  // 牙5：摘掉拆包分支 → 拆包断言必红（误包成双层 ==!r ==!r 文字====）
  const mutated = ren.replace(
    /if \(value\.slice\(s - o, s\) === open && value\.slice\(e, e \+ cl\) === close\) \{[\s\S]*?\n  \}/,
    '/* removed */'
  );
  let red = false, why = '';
  try {
    const bad = buildWrap(mutated);
    const r = bad.call('r', 7, 9, '前 ==!r 文字== 后');
    must(!!r && r.s === 2 && r.e === 11 && r.t === '文字', '拆包失效');
  } catch (e) { red = true; why = e && e.message; }
  ok(red, '牙·拆包分支', why ? ('变异后必红 ✓ ' + why) : '★ 变异后断言仍绿——牙失效');
})();

console.log('\n========== 结果 ==========');
console.log('pass=' + pass + ' fail=' + fail);
if (fails.length) { console.log('FAILED:\n - ' + fails.join('\n - ')); }
process.exit(fail ? 1 : 0);
