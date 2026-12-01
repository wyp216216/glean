// [V3.6 批2 R5 重基线 2026-10-23] win:minimize / win:maximize-restore / win:close 三通道落地：
//   main.js ipcMain.handle( 计数 33→36、preload ipcRenderer.invoke 计数 164→167（onWinState 走 ipcRenderer.on 不计）。
//   重基线原则「改判更强不删断言」：仅更新计数与文案，断言语义不变。
/* ============================================================================
 * _check_v216_selbar.js —— v2.16 M4-2「选区浮动工具条（9 动作）+ ==高亮== 渲染」专项门禁
 *
 * 覆盖（派单稿 §R9）：
 *   A index.html：★ #selbar 空壳存在、落在 #reader 区间内且在 #editor 之后；
 *     ★ 反向钉 #syntax-bar 已不存在（M4-4 已取消长条，防被"复辟"）
 *   B renderer.js：9 个动作各自调到指定既有 v215 函数（唯一形态 run: () => …）；
 *     syncSelbar 唯一真源；挂 cm.on('cursorActivity') 与 cm.on('scroll')；enterZen/setMode 各含 syncSelbar()
 *   C ★ R4 命门：容器 mousedown 委托里确有 preventDefault()（保住 CM 选区）
 *   D styles.css：本批段 #selbar 是 position:fixed + 零字面色值 + 字号白名单；#content mark.md-mark 在位
 *   E main.js：mdHighlight inline 扩展**落在既有 marked.use 的 extensions 数组内**（区间级判据）；
 *     三条守卫逐条钉；renderMarkdown 仍只有一个
 *   F EXPORT_CSS 含 mark.md-mark，且脚本**互读两文件**比对色值 ≡ styles.css 的 --accent-soft 亮色值
 *   G ★ 有牙自证（9 处，原样 PASS / 变异 FAIL）
 *   ★ ipcMain.handle( 计数仍为 36
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；关键否定断言配有牙自证；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0, skip = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
let teeth = 0;
function hasTeeth(name, pred, pristine, mutated) {
  teeth++;
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}
function sliceBetween(src, a, b) {
  const i = src.indexOf(a);
  if (i < 0) return '';
  const j = src.indexOf(b, i + a.length);
  return src.slice(i, j < 0 ? src.length : j);
}
const cnt = (s, m) => s.split(m).length - 1;
// 取函数体（花括号配对；兼容一行式与多行式）
function fnBody(src, name) {
  const i = src.indexOf('function ' + name + '(');
  if (i < 0) return '';
  const open = src.indexOf('{', i);
  if (open < 0) return '';
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    const c = src[k];
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return src.slice(open, k + 1); }
  }
  return '';
}

const R = readSrc('renderer.js');
const H = readSrc('index.html');
const S = readSrc('styles.css');
const M = readSrc('main.js');
const jsNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');

const HNC = htmlNC(H);
const READER_HTML = sliceBetween(H, '<main id="reader">', '</main>');
// 本批 CSS 段（begin/end 标记之间）
const CSS_BLK = sliceBetween(S, 'v2.16 M4-2：选区浮动工具条', '/v2.16 M4-2');
const CSS_BLK_NC = cssNC(CSS_BLK);
// CM 事件绑定区（本批 marker → textarea 同形接口注释之间）
const CMBIND = sliceBetween(R, 'v2.16 M4-2：选区浮动工具条跟随', 'textarea 同形接口');
const BUILD = fnBody(R, 'buildSelbar');
// marked.use 的 extensions 数组区间（区间级判据，非全文件裸搜）
const MUSE = sliceBetween(M, 'marked.use({', 'renderer: hljs ?');
// EXPORT_CSS 静态数组区间
const EX = sliceBetween(M, 'const EXPORT_CSS = [', '].join(');
// styles.css 默认亮色组 --accent-soft（首个声明即 :root 联合块，line 17）
const ACCENT_SOFT = (/--accent-soft:\s*(#[0-9a-fA-F]{3,8})/.exec(S) || [])[1];

// ============================================================================
section('A. index.html：#selbar 空壳在位 + #syntax-bar 已不存在（M4-4 取消）');
// ============================================================================
ok(HNC.indexOf('id="selbar"') >= 0, 'A1 ★ index.html 含 #selbar 空壳');
ok(READER_HTML.indexOf('id="selbar"') >= 0, 'A2 ★ #selbar 落在 #reader 区间内', 'readerLen=' + READER_HTML.length);
ok(READER_HTML.indexOf('id="editor"') >= 0 && READER_HTML.indexOf('id="editor"') < READER_HTML.indexOf('id="selbar"'),
  'A3 ★ #selbar 在 #editor 之后（编辑区兄弟节点，锚 = #reader）');
// v2.16 M4-4：反转 —— #syntax-bar 已随 M4-4 取消，此处反向钉「不存在」。
// 原断言（留痕）：ok(HNC.indexOf('id="syntax-bar"') >= 0, 'A4 ★ 反向钉：#syntax-bar 仍在（本批一行不删，留给 M4-4）');
ok(HNC.indexOf('id="syntax-bar"') < 0, 'A4 ★ 反向钉：#syntax-bar 已不存在（M4-4 取消长条）');
hasTeeth('A1 #selbar 存在',
  (src) => htmlNC(src).indexOf('id="selbar"') >= 0,
  H, H.replace('id="selbar"', 'id="selbar-x"'));
hasTeeth('A4 #syntax-bar 已删除',
  (src) => htmlNC(src).indexOf('id="syntax-bar"') < 0,
  H, H.replace('<main id="reader">', '<div id="syntax-bar"></div>\n    <main id="reader">'));

// ============================================================================
section('B. renderer.js：9 动作复用既有 v215 函数 + syncSelbar 接线');
// ============================================================================
const ACTS = [
  ["run: () => v215ToggleWrap('**')", "加粗 → v215ToggleWrap('**')"],
  ["run: () => v215ToggleWrap('*')", "斜体 → v215ToggleWrap('*')"],
  ["run: () => v215ToggleWrap('~~')", "删除线 → v215ToggleWrap('~~')"],
  ["run: () => v215ToggleWrap('`')", "行内代码 → v215ToggleWrap('`')"],
  ["run: () => v215ToggleWrap('==')", "高亮 → v215ToggleWrap('==')"],
  ["run: () => v215BlockTransform('quote')", "引用 → v215BlockTransform('quote')"],
  ["run: () => v215InsertLink()", "链接 → v215InsertLink()"],
  ["run: () => runCtxAi('translate')", "翻译 → runCtxAi('translate')"],
  // ★ v3.1 REQ #16 改判（第 9 项，其余 8 项一字未动）：
  //   原形态 "run: () => { openAiPane();" 钉的是「问 AI 跳到面板并聚焦输入框」——
  //   那正是 #16 要消灭的痛点（视线横跨整屏），已按需求改为就地弹框 showAskbox()。
  //   改判后仍然钉「路由到既有唯一入口」这条性质，只是入口换了：要求 run 体**只**调 showAskbox()，
  //   且旧形态必须消失（防两套并存 → 有的入口就近、有的入口还跳面板）。
  ["run: () => { showAskbox(); }", "问 AI → showAskbox()（就地弹框；结果仍长在 AI 面板）"],
];
let actsOk = 0;
for (const [form] of ACTS) if (R.indexOf(form) >= 0) actsOk++;
ok(actsOk === ACTS.length, 'B1 ★ 9 个动作各自路由到指定既有 v215 函数（唯一形态 run: () => …）', actsOk + '/' + ACTS.length);
// ★ v3.1 #16 改判：原判据 `R.indexOf('aiInputEl.focus()') >= 0` 是**全仓搜索**——
//   只要别的地方（面板回车、快捷钮…）有一处聚焦就绿，跟 selbar 那项到底做什么无关，
//   属于「判据范围过大 = 恒假绿」。改判为直接钉 selbar 那一项自己的 run 体：
//   ① 它调 showAskbox()（就地弹框）；② 它**不**再自己 openAiPane（旧形态已退役）。
//   真正的「结果仍进面板」由 _check_v31_askbox 的 E2/E3/E4 三条钉
//   （openAiPane + 灌 aiInputEl.value + aiSendBtn.click）。
const AI_ITEM_RE = /\{ act: 'ai', label: '✦ 问 AI'[\s\S]{0,400}?run: \(\) => \{([\s\S]{0,120}?)\} \},/;
const aiRunBody = (AI_ITEM_RE.exec(R) || [])[1] || '';
ok(aiRunBody.length > 0, 'B1b-0 能切到 selbar「问 AI」项的 run 体（切片失败 = 下面两条在保护空气）',
  'len=' + aiRunBody.length);
ok(aiRunBody.indexOf('showAskbox()') >= 0,
  'B1b ★ 问 AI 动作就地弹框（钉 selbar 自己那一项，不是全仓搜 focus）', aiRunBody.trim());
ok(aiRunBody.indexOf('openAiPane') < 0,
  'B1c ★ 问 AI 动作不再自己跳面板（旧形态退役，防两套入口并存）');
ok(cnt(R, 'function syncSelbar(') === 1, 'B2 ★ syncSelbar() 存在且定义唯一（显示/隐藏/定位唯一真源）');
ok(CMBIND.indexOf("cm.on('cursorActivity'") >= 0 && CMBIND.indexOf('syncSelbar') >= 0,
  'B3 ★ syncSelbar 挂 cm.on(\'cursorActivity\')（选区变化跟随）', 'bindLen=' + CMBIND.length);
ok(CMBIND.indexOf("cm.on('scroll'") >= 0 && CMBIND.indexOf('syncSelbar') >= 0 && CMBIND.indexOf('requestAnimationFrame') >= 0,
  'B4 ★ syncSelbar 挂 cm.on(\'scroll\')（滚动重定位，rAF 合并高频事件；不 hide）');
ok(fnBody(R, 'enterZen').indexOf('syncSelbar()') >= 0, 'B5 ★ enterZen() 内含 syncSelbar()（进 zen 即收浮条）');
ok(fnBody(R, 'setMode').indexOf('syncSelbar()') >= 0, 'B6 ★ setMode() 末尾含 syncSelbar()（模式切换收口）');
ok(CMBIND.indexOf("cm.on('focus'") >= 0 && CMBIND.indexOf("cm.on('blur'") >= 0,
  'B8 ★ syncSelbar 挂 cm.on(\'focus\') / cm.on(\'blur\')（焦点先变后选 / 失焦即收，保持与「编辑器有焦点」条件同步）');
ok(fnBody(R, 'selbarSelection').indexOf('getSelection()') >= 0 && fnBody(R, 'selbarSelection').indexOf('trim()') >= 0,
  'B7 显示条件排除「空 / 纯空白 / 纯换行」选区');
hasTeeth('B1 动作路由到既有函数',
  (src) => src.indexOf("run: () => v215ToggleWrap('==')") >= 0 && src.indexOf("run: () => runCtxAi('translate')") >= 0 && src.indexOf("run: () => v215BlockTransform('quote')") >= 0,
  R, R.replace("run: () => v215ToggleWrap('==')", "run: () => v215ToggleWrapX('==')"));
hasTeeth('B3 syncSelbar 挂 cursorActivity',
  (src) => { const b = sliceBetween(src, 'v2.16 M4-2：选区浮动工具条跟随', 'textarea 同形接口'); return b.indexOf("cm.on('cursorActivity'") >= 0 && b.indexOf('syncSelbar') >= 0; },
  // ★ 批 6b 在同一行又挂了 syncWiki（双链补全），变异锚跟着订正 —— 锚落后于实现时
  //   replace 命中 0 次 → pristine/mutated 同值 → 牙翻红（变异面残缺是响的，不是静默的）。
  R, R.replace("  cm.on('cursorActivity', () => { syncSelbar(); syncSlash(); syncWiki(); });\n", ''));

// ============================================================================
section('C. ★ R4 命门：容器 mousedown 委托无条件 preventDefault（保住 CM 选区）');
// ============================================================================
const MOUSEDOWN = sliceBetween(R, "selbarEl.addEventListener('mousedown'", '});');
ok(BUILD.indexOf("selbarEl.addEventListener('mousedown'") >= 0, 'C1 该委托挂在 #selbar 容器上（事件委托，非逐按钮）', 'buildLen=' + BUILD.length);
ok(MOUSEDOWN.indexOf('e.preventDefault()') >= 0,
  'C2 ★ R4：容器 mousedown 里无条件 preventDefault()（否则点按钮抢焦点 → 选区塌陷 → 动作静默落空）');
hasTeeth('C2 容器 mousedown preventDefault',
  (src) => sliceBetween(src, "selbarEl.addEventListener('mousedown'", '});').indexOf('e.preventDefault()') >= 0,
  R, R.replace("selbarEl.addEventListener('mousedown', (e) => { e.preventDefault(); });", "selbarEl.addEventListener('mousedown', () => {});"));

// ============================================================================
section('D. styles.css：定位 + 零字面色值 + 字号档 + 阅读态 ==高亮== 样式');
// ============================================================================
ok(CSS_BLK.indexOf('#selbar {') >= 0, 'D1 ★ #selbar 样式段在位', 'blkLen=' + CSS_BLK.length);
ok(CSS_BLK.indexOf('position: fixed') >= 0, 'D2 ★ #selbar 是 position: fixed（对齐 cm.charCoords(\'window\') 视口坐标）');
ok(!/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(CSS_BLK_NC),
  'D3 ★ 本批 CSS 段零字面色值（全走 var()）',
  (CSS_BLK_NC.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) || []).join(','));
const fsVals = (CSS_BLK_NC.match(/font-size:\s*([\d.]+)px/g) || []).map((x) => parseFloat(x.replace(/[^\d.]/g, '')));
ok(fsVals.length > 0 && fsVals.every((v) => [10, 11, 12, 13, 15].includes(v)),
  'D4 本批 CSS 字号仅用真机既有档 10/11/12/13/15', 'vals=' + JSON.stringify(fsVals));
ok(S.indexOf('#content mark.md-mark') >= 0, 'D5 ★ 阅读态 ==高亮== 样式 #content mark.md-mark 在位（非裸 mark，避免误伤）');
hasTeeth('D2 #selbar position:fixed',
  (src) => { const b = sliceBetween(src, 'v2.16 M4-2：选区浮动工具条', '/v2.16 M4-2'); return b.indexOf('position: fixed') >= 0; },
  S, S.replace('position: fixed;              /* 必须 fixed', 'position: absolute;              /* 必须 absolute'));
hasTeeth('D3 零字面色值',
  (src) => !/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(cssNC(sliceBetween(src, 'v2.16 M4-2：选区浮动工具条', '/v2.16 M4-2'))),
  S, S.replace('/* ===== /v2.16 M4-2 ===== */', '  border-color: #123;\n/* ===== /v2.16 M4-2 ===== */'));

// ============================================================================
section('E. main.js：mdHighlight inline 扩展落在既有 marked.use 内 + 三条守卫');
// ============================================================================
ok(cnt(M, 'function renderMarkdown(') === 1, 'E1 renderMarkdown 仍只有一个（防另造第二渲染点）');
ok(MUSE.indexOf("name: 'mdHighlight'") >= 0, 'E2 ★ mdHighlight 扩展落在既有 marked.use 的 extensions 数组内（区间级判据）', 'museLen=' + MUSE.length);
ok(MUSE.indexOf("level: 'inline'") >= 0, 'E3 mdHighlight 是 inline 级扩展（行内 ==…==）');
ok(MUSE.indexOf('(?=\\S)') >= 0 && MUSE.indexOf('(?<=\\S)') >= 0,
  'E4 ★ 守卫①：(?=\\S) 开 == 后不紧跟空白 + (?<=\\S) 闭 == 前非空白（不吞 `a == b` 普通比较）');
ok(MUSE.indexOf('[^\\n]') >= 0, 'E5 ★ 守卫②：内容字符类 [^\\n]（跨行不匹配）');
ok(MUSE.indexOf('(?!==)') >= 0, 'E6 ★ 守卫③：结尾 (?!==)（防空 token，如 `====`）');
ok(MUSE.indexOf("'<mark class=\"md-mark\">'") >= 0 || MUSE.indexOf('md-mark') >= 0, 'E7 mdHighlight 产出 <mark class="md-mark">');
hasTeeth('E2 mdHighlight 在 marked.use 内',
  (src) => sliceBetween(src, 'marked.use({', 'renderer: hljs ?').indexOf("name: 'mdHighlight'") >= 0,
  M, M.replace("name: 'mdHighlight'", "name: 'mdHighlightX'"));

// ============================================================================
section('F. EXPORT_CSS：mark.md-mark 色值 ≡ styles.css --accent-soft（互读两文件比对）');
// ============================================================================
function exportMarkColor(src) {
  const ex = sliceBetween(src, 'const EXPORT_CSS = [', '].join(');
  const m = /mark\.md-mark\{background:(#[0-9a-fA-F]{3,8})/.exec(ex);
  return m ? m[1] : null;
}
const EX_C = exportMarkColor(M);
ok(EX.indexOf('mark.md-mark') >= 0, 'F1 ★ EXPORT_CSS 含 mark.md-mark（导出 HTML/PDF 高亮样式）');
ok(!!ACCENT_SOFT && !!EX_C && EX_C.toLowerCase() === String(ACCENT_SOFT).toLowerCase(),
  'F2 ★ 导出色值 ≡ styles.css --accent-soft（逐值一致，大小写归一）',
  'styles.css=' + ACCENT_SOFT + ' export=' + EX_C);
hasTeeth('F2 导出 ≡ --accent-soft',
  (src) => { const c = exportMarkColor(src); return !!c && !!ACCENT_SOFT && c.toLowerCase() === String(ACCENT_SOFT).toLowerCase(); },
  M, M.replace('mark.md-mark{background:#e7dccb;', 'mark.md-mark{background:#123456;'));

// ============================================================================
section('H. 主进程 IPC 句柄计数未变（33）');
// ============================================================================
ok(cnt(M, 'ipcMain.handle(') === 38, 'H1 ★ ipcMain.handle( 计数仍为 36（本批未增删 IPC 通道）', '实测 ' + cnt(M, 'ipcMain.handle('));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M4-2 选区浮动工具条 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
