/* ============================================================================
 * _check_v216_reader.js —— v2.16 M4-1b「阅读态零 chrome + 悬停浮现条 + 幽灵品牌」专项门禁
 *
 * 覆盖（派单稿 §4.1）：
 *   A index.html：★ #ghost-brand 存在、且在 #reader 区间内、文案非空（品牌兜底）；#zen-* 承接方不丢；
 *     v2.16 M4-1b1：★ #zen-edit 在 #zen-bar 区间内（阅读态切回编辑态的鼠标出口）
 *   B renderer.js：readerClean() 含 mode==='preview'（v2.19 B7 改名 read→preview）；syncReaderChrome() 存在且切 body.reader-clean / 热区；
 *     showZenBar() 守卫放宽到 readerClean()；setMode()/init 调 syncReaderChrome()；
 *     updateZenBar() 按态隐藏 #zen-exit；scheduleZenHide()/showZenBar() 收放 .reader-peek；Alt 唤出分支在位；
 *     v2.16 M4-1b1：★ #zen-edit 的 click 走 requestMode('edit')（不直调 setMode）；updateZenBar() 按态显隐它
 *   C ★ R2：syncReaderChrome() / readerClean() 函数体内**不出现** settings.zen（限定范围判据，非全文件裸搜）
 *   D styles.css：★ body.reader-clean #topbar 折叠（含 max-height:0）；顶栏热区禁用；zen 热区承接；
 *     #ghost-brand 段在位；★ 本批段**零字面色值**；字号仅用 10/11/12/13/15 档
 *   E exitZen() 内不再直接隐藏热区（改 syncReaderChrome 裁决）；配正向：syncReaderChrome 内确有该 toggle
 *   G ★ 有牙自证（10 处，原样 PASS / 变异 FAIL）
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
const jsNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');
const htmlNC = (s) => String(s == null ? '' : s).replace(/<!--[\s\S]*?-->/g, '');

const HNC = htmlNC(H);
const RNC = jsNC(R);
const READER_HTML = sliceBetween(H, '<main id="reader">', '</main>');
// v2.16 M4-1b1：#zen-bar 区间（浮现条；与 #reader 同级，不在 #reader 内）
const ZEN_BAR = sliceBetween(H, '<div id="zen-bar"', 'id="zen-exit"'); // V3.6 R5：哨兵改 zen-exit（首元素红绿灯组含内嵌 </div>，原哨兵会截断）
// 本批 CSS 段（begin/end 标记之间）
const CSS_BLK = sliceBetween(S, 'v2.16 M4-1b：阅读态零 chrome（顶栏整条收起', '/v2.16 M4-1b');
const CSS_BLK_NC = cssNC(CSS_BLK);

// ============================================================================
section('A. index.html：幽灵品牌在位 + 承接方不丢');
// ============================================================================
ok(HNC.indexOf('id="ghost-brand"') >= 0, 'A1 ★ index.html 含 #ghost-brand（幽灵品牌兜底）');
ok(READER_HTML.indexOf('id="ghost-brand"') >= 0, 'A2 ★ #ghost-brand 在 #reader 区间内（绝对定位锚 = #reader）', 'readerLen=' + READER_HTML.length);
ok(/id="ghost-brand"[^>]*>\s*[^<\s]/.test(HNC), 'A3 ★ #ghost-brand 文案非空（真品牌字标，非空壳）');
ok(HNC.indexOf('id="zen-hotzone"') >= 0 && HNC.indexOf('id="zen-bar"') >= 0,
  'A4 正向：#zen-hotzone / #zen-bar 仍在（复用既有悬浮机制，M4-1b 未新造元素）');
// v2.16 M4-1b1：阅读态零 chrome 下顶栏不可鼠标点达 → 浮现条须有「切回编辑态」出口 #zen-edit
ok(ZEN_BAR.indexOf('id="zen-edit"') >= 0, 'A5 ★ #zen-edit 在 #zen-bar 区间内（阅读态切回编辑态的鼠标出口）', 'barLen=' + ZEN_BAR.length);
// V3.6 R5 重基线（2026-10-23）：ZEN_BAR 切片哨兵改「id="zen-exit"」（红绿灯组含内嵌 </div>）→
//   切片内 indexOf('id="zen-exit"') 恒 -1，次序断言改在**全篇 HTML** 上定位（三者 id 全仓唯一，语义等价）。
ok(HNC.indexOf('id="zen-save"') < HNC.indexOf('id="zen-edit"') && HNC.indexOf('id="zen-edit"') < HNC.indexOf('id="zen-exit"'),
  'A6 ★ #zen-edit 位置在 #zen-save 之后、#zen-exit 之前（次序符合派单稿；V3.6 R5 改全篇定位）');
ok(/id="zen-edit"[^>]*>\s*[^<\s]/.test(HNC), 'A7 #zen-edit 文案非空（可见按钮，非空壳）');
hasTeeth('A1 #ghost-brand 存在',
  (src) => htmlNC(src).indexOf('id="ghost-brand"') >= 0,
  H, H.replace('id="ghost-brand"', 'id="ghost-brand-x"'));
hasTeeth('A5 #zen-edit 在 #zen-bar 内',
  (src) => sliceBetween(src, '<div id="zen-bar"', 'id="zen-exit"').indexOf('id="zen-edit"') >= 0,
  H, H.replace('<button id="zen-edit" class="hidden" title="切到编辑模式（Ctrl+E）">编辑</button>', ''));

// ============================================================================
section('B. renderer.js：阅读态同步器 + 守卫放宽 + 接线');
// ============================================================================
const RC = fnBody(R, 'readerClean');
const SYNC = fnBody(R, 'syncReaderChrome');
const SHOW = fnBody(R, 'showZenBar');
const SCHED = fnBody(R, 'scheduleZenHide');
const UPD = fnBody(R, 'updateZenBar');
const SETM = fnBody(R, 'setMode');
ok(RC.length > 0 && RC.indexOf("!isWritable()") >= 0, 'B1 ★ readerClean() 存在且判定 !isWritable()（v2.19 B7 改名 + step3 谓词化）');
ok(SYNC.length > 0, 'B2 syncReaderChrome() 存在', 'len=' + SYNC.length);
ok(SYNC.indexOf("classList.toggle('reader-clean', on)") >= 0, 'B3 ★ syncReaderChrome() 按态切 body.reader-clean');
ok(SYNC.indexOf('zenHotzoneEl.classList.toggle(\'hidden\'') >= 0, 'B4 ★ syncReaderChrome() 按态收放 #zen-hotzone');
ok(SHOW.indexOf('if (!zenActive() && !readerClean()) return;') >= 0, 'B5 ★ showZenBar() 守卫已放宽到 readerClean()（阅读态也浮现）');
ok(SHOW.indexOf("classList.add('reader-peek')") >= 0, 'B6 showZenBar() 置 .reader-peek（幽灵品牌让位）');
ok(SCHED.indexOf("classList.remove('reader-peek')") >= 0, 'B7 scheduleZenHide() 收回时复位 .reader-peek');
// V3.6 R3（2026-10-23）对账：#zen-exit 语义扩展为「zen 态退无干扰 / 阅读态退满幅」，
//   显示条件从「zen 才显示、阅读态隐藏」改为「zen 或阅读态都显示」。
ok(UPD.indexOf("el('zen-exit')") >= 0 && UPD.indexOf('zenActive() || readerClean()') >= 0,
  'B8 ★ updateZenBar() 按态显示 #zen-exit（zen 态退无干扰 / 阅读态退满幅，V3.6 R3）');
ok(SETM.indexOf('syncReaderChrome();') >= 0, 'B9 ★ setMode() 末尾调 syncReaderChrome()（模式切换收口）');
// v2.16 M4-4：applySyntaxBar() 已随 #syntax-bar 取消，init 处相邻形态变为 editorEl 显隐 → syncReaderChrome()。
// 原断言（留痕）：ok(RNC.indexOf('applySyntaxBar();\n  syncReaderChrome();') >= 0, 'B10 启动 init 处调 syncReaderChrome()（落初态）');
// v3.1 批次三：编辑档改 WYSIWYG 后，启动链里 editorEl / contentEl 两句显隐连排，中间插了说明注释，
// 相邻性断言（钉死「syncReaderChrome() 紧跟在 editorEl 显隐下一行」）随实现搬家 → 改为钉**性质**：
// 启动 init 段（RNC）内必须调 syncReaderChrome()，且位置在 mode 恢复之后（否则落的是旧态）。
{
  // ★ 切片必须锚到**启动那一段**（syncModeSeg(mode) 全仓唯一），不能在全仓里比序号 ——
  //   全仓第一处 syncReaderChrome() 在 setMode()（325018）里，比启动段（780344）靠前，直接比会恒假红。
  const iMode = RNC.indexOf('syncModeSeg(mode);');
  const initSeg = iMode >= 0 ? RNC.slice(iMode, iMode + 4000) : '';
  const iSync = initSeg.indexOf('syncReaderChrome();');
  ok(iMode >= 0 && iSync >= 0 && iSync > initSeg.indexOf('contentEl.classList.toggle'),
    'B10 启动 init 处调 syncReaderChrome()（落初态，且晚于显隐落位）',
    JSON.stringify({ iMode: iMode, iSync: iSync, hasContentEl: initSeg.indexOf('contentEl.classList.toggle') }));
}
ok(/if \(e\.key === 'Alt' && readerClean\(\) && !zenActive\(\)/.test(RNC) && RNC.indexOf('showZenBar();') >= 0,
  'B11 ★ Alt 唤出分支在位（阅读态 + 非 zen + 无修饰键 → showZenBar）');
// v2.16 M4-1b1：#zen-edit 出口
const ZENEDIT_LINE = "el('zen-edit').addEventListener('click', () => requestMode('edit'))";
ok(R.indexOf(ZENEDIT_LINE) >= 0, 'B12 ★ #zen-edit 的 click 走 requestMode(\'edit\')（不直调 setMode，保住 modeInFlight 互斥）');
ok(!/el\('zen-edit'\)\.addEventListener\('click', \(\) => setMode\(/.test(RNC),
  'B13 ★ #zen-edit 未直调 setMode（绕过 modeInFlight 会破坏模式互斥）');
ok(UPD.indexOf("el('zen-edit')") >= 0 && /toggle\('hidden', !\(readerClean\(\) && !zenActive\(\)\)\)/.test(UPD),
  'B14 ★ updateZenBar() 按态显隐 #zen-edit（仅在阅读态零 chrome 显示）');
// v3.1 走查批次九重基线：判据从「仅 !isWritable()」强化为「!isWritable() && 真的在阅读一篇文档」——
//   原实现把「空库 / 未打开文档」也当阅读态，顶栏连「＋库」一起收起（新用户锁死，实测踩到）。
// V3.6 R3 重基线（2026-10-23）：函数体追加 && previewCleanAutoOn()（满幅自动挂载开关收口）——
//   谓词语义仍含 currentRel 守卫（本牙钉的正是它），锚同步到新函数体，判定强度不变。
hasTeeth('B1 readerClean 派生自谓词（含 currentRel 守卫）',
  (src) => {
    const rc = fnBody(src, 'readerClean');
    return rc.indexOf('!isWritable()') >= 0 && rc.indexOf('!currentRel') >= 0;
  },
  R, R.replace("function readerClean() { return !isWritable() && !!currentRel && previewCleanAutoOn(); }", 'function readerClean() { return true; }'));
hasTeeth('B5 showZenBar 守卫放宽',
  (src) => fnBody(src, 'showZenBar').indexOf('if (!zenActive() && !readerClean()) return;') >= 0,
  R, R.replace('if (!zenActive() && !readerClean()) return;', 'if (!zenActive()) return;'));
hasTeeth('B12 #zen-edit 走 requestMode',
  (src) => src.indexOf("el('zen-edit').addEventListener('click', () => requestMode('edit'))") >= 0,
  R, R.replace("el('zen-edit').addEventListener('click', () => requestMode('edit'))", "el('zen-edit').addEventListener('click', () => setMode('edit'))"));
hasTeeth('B14 updateZenBar 显隐 #zen-edit',
  (src) => { const b = fnBody(src, 'updateZenBar'); return b.indexOf("el('zen-edit')") >= 0 && /toggle\('hidden', !\(readerClean\(\) && !zenActive\(\)\)\)/.test(b); },
  R, R.replace("  const ze = el('zen-edit');\n  if (ze) ze.classList.toggle('hidden', !(readerClean() && !zenActive()));", ''));

// ============================================================================
section('C. ★ R2：新增函数体内不得写 settings.zen（限定范围判据）');
// ============================================================================
ok(SYNC.indexOf('settings.zen') < 0 && RC.indexOf('settings.zen') < 0,
  'C1 ★ syncReaderChrome() / readerClean() 函数体均无 settings.zen（零 chrome 不污染 zen 用户偏好）');
ok(/readerClean\(\)/.test(RNC) && cnt(RNC, 'function readerClean(') === 1, 'C2 readerClean() 定义唯一（无重名覆盖）');
hasTeeth('C1 同步器不写 settings.zen',
  (src) => { const b = fnBody(src, 'syncReaderChrome'); return b.indexOf('settings.zen') < 0; },
  R, R.replace('  document.body.classList.toggle(\'reader-clean\', on);', "  settings.zen = true;\n  document.body.classList.toggle('reader-clean', on);"));

// ============================================================================
section('D. styles.css：顶栏折叠 + 热区 + 幽灵品牌（零字面色值 / 字号档）');
// ============================================================================
ok(CSS_BLK.indexOf('body.reader-clean #topbar {') >= 0 && /max-height: 0/.test(CSS_BLK),
  'D1 ★ body.reader-clean #topbar 折叠且含 max-height: 0', 'blkLen=' + CSS_BLK.length);
ok(CSS_BLK.indexOf('body.reader-clean #topbar-hotzone') >= 0, 'D2 ★ 阅读态禁用 #topbar-hotzone（与 #zen-hotzone 不打架）');
ok(CSS_BLK.indexOf('body.reader-clean #zen-hotzone') >= 0, 'D3 阅读态 #zen-hotzone 承接拖拽/浮现');
ok(/#ghost-brand \{/.test(CSS_BLK), 'D4 ★ #ghost-brand 样式段在位');
ok(!/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(CSS_BLK_NC),
  'D5 ★ 本批 CSS 段零字面色值（全走 var()）',
  (CSS_BLK_NC.match(/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/g) || []).join(','));
const fsVals = (CSS_BLK_NC.match(/font-size:\s*([\d.]+)px/g) || []).map((x) => parseFloat(x.replace(/[^\d.]/g, '')));
ok(fsVals.length > 0 && fsVals.every((v) => [10, 11, 12, 13, 15].includes(v)),
  'D6 本批 CSS 字号仅用 10/11/12/13/15 档', 'vals=' + JSON.stringify(fsVals));
hasTeeth('D1 顶栏折叠 max-height:0',
  (src) => { const b = sliceBetween(src, 'v2.16 M4-1b：阅读态零 chrome（顶栏整条收起', '/v2.16 M4-1b'); return b.indexOf('body.reader-clean #topbar {') >= 0 && /max-height: 0/.test(b); },
  S, S.replace('body.reader-clean #topbar {\n  max-height: 0;', 'body.reader-clean #topbar {\n  max-height: 80px;'));
hasTeeth('D5 零字面色值',
  (src) => !/#[0-9a-fA-F]{3,8}\b|\brgba?\(|\bhsla?\(/.test(cssNC(sliceBetween(src, 'v2.16 M4-1b：阅读态零 chrome（顶栏整条收起', '/v2.16 M4-1b'))),
  S, S.replace('/* ===== /v2.16 M4-1b ===== */', '  border-color: #123;\n/* ===== /v2.16 M4-1b ===== */'));

// ============================================================================
section('E. exitZen() 不再直接关热区（改 syncReaderChrome 裁决）');
// ============================================================================
const EXIT = fnBody(R, 'exitZen');
ok(EXIT.indexOf("zenHotzoneEl.classList.add('hidden')") < 0, 'E1 ★ exitZen() 内不再直接隐藏 #zen-hotzone（改按态裁决）');
ok(SYNC.indexOf("zenHotzoneEl.classList.toggle('hidden', !(on || zenActive()))") >= 0,
  'E2 正向：syncReaderChrome() 内确有该 toggle（热区未变孤儿）');
hasTeeth('E1 exitZen 不直接关热区',
  (src) => fnBody(src, 'exitZen').indexOf("zenHotzoneEl.classList.add('hidden')") < 0,
  R, R.replace('  syncReaderChrome();\n  clearTimeout(zenHideTimer);', "  zenHotzoneEl.classList.add('hidden');\n  syncReaderChrome();\n  clearTimeout(zenHideTimer);"));

// ============================================================================
console.log('\n============================================');
console.log('  v2.16 M4-1b 阅读态零 chrome 门禁：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处，skip ' + skip + '）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
