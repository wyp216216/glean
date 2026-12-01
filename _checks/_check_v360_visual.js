/* ============================================================================
 * _check_v360_visual.js —— V3.6 苹果系视觉改版（R2 令牌层 + R1 列表字阶）专项门禁
 *
 * 对应：docs/design-2026-10/设计风格方案.md §2.2 令牌表 + §1.2 列表主次层级
 * 覆盖：
 *   A R2 静态语义令牌：--sp-1..6 / --r-s/m/l/full / --fs-meta..disp / --sep / --elev-1..3
 *     / --tl-close/min/max/glyph（红绿灯三色只进令牌——全仓字面色唯一合法落点）
 *   B R2 语义填充令牌：--fill-hover/--fill-active 亮暗成对（5%/10% ↔ 6%/14%），
 *     ★ 18 套主题覆盖完整性：light/paper 命中默认块 + 暗色 8 套覆盖组 + 其余亮色 9 套解析组
 *     （求值口径：color-mix 内 var() 在**声明元素**解析，非使用处 —— 不逐主题声明
 *       就会继承默认主题的解析结果，accent 色相不随主题走）
 *   C R1 列表主次层级：.item .t 15px/600/单行截断、.item .d 12px/mt2/tabular-nums、
 *     .snippet lh 1.6（.item 骨架/间距/悬停/选中态由 _check_v28/v29/v216_doccard 重基线后钉）
 *   D 档位管线：renderer init 归一 + dataset 挂载 + persist 落盘 + main.js defaults
 *     （:root 320 / body[data-sidebar-w='384'] / calc 变量化由 _check_v216_doccard A 组钉）
 *   G ★ 有牙自证（原样 PASS / 变异 FAIL）
 *
 * 纪律：纯 Node 可跑、不启 GUI、不联网；收尾显式 process.exit。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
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

const R = readSrc('renderer.js');
const M = readSrc('main.js');
const S = readSrc('styles.css');
const cssNC = (s) => String(s == null ? '' : s).replace(/\/\*[\s\S]*?\*\//g, '');

// ============================================================================
section('A. R2 静态语义令牌（:root 专属块，端别无亮暗之分）');
// ============================================================================
const TOK = sliceBetween(S, 'V3.6 R2：端别无亮暗之分的静态令牌', "body[data-theme='sepia']");
const TOKNC = cssNC(TOK);
ok(TOKNC.length > 400, 'A1 找到 R2 静态令牌块（哨兵起止齐备）', 'len=' + TOKNC.length);
ok(/--sp-1:\s*4px;/.test(TOKNC) && /--sp-2:\s*8px;/.test(TOKNC) && /--sp-3:\s*12px;/.test(TOKNC)
  && /--sp-4:\s*16px;/.test(TOKNC) && /--sp-5:\s*24px;/.test(TOKNC) && /--sp-6:\s*32px;/.test(TOKNC),
  'A2 ★ 间距阶 --sp-1..6 = 4/8/12/16/24/32px（8px 网格）');
ok(/--r-s:\s*6px;/.test(TOKNC) && /--r-m:\s*10px;/.test(TOKNC)
  && /--r-l:\s*14px;/.test(TOKNC) && /--r-full:\s*999px;/.test(TOKNC),
  'A3 ★ 圆角三档 + 胶囊 --r-s/m/l/full = 6/10/14/999px（与 --shell-radius 12px 同族，无 16px+）');
ok(/--fs-meta:\s*12px;/.test(TOKNC) && /--fs-body:\s*13px;/.test(TOKNC)
  && /--fs-title:\s*15px;/.test(TOKNC) && /--fs-head:\s*17px;/.test(TOKNC)
  && /--fs-disp:\s*20px;/.test(TOKNC),
  'A4 ★ 字阶五档 --fs-meta/body/title/head/disp = 12/13/15/17/20px（字体族不换）');
ok(/--sep:\s*var\(--line\);/.test(TOKNC), 'A5 ★ --sep = var(--line)（语义别名，未来独立调校收口点）');
ok(/--elev-1:\s*0 1px 2px var\(--shadow\);/.test(TOKNC)
  && /--elev-2:\s*0 4px 12px var\(--shadow\);/.test(TOKNC)
  && /--elev-3:\s*0 12px 32px var\(--shadow\);/.test(TOKNC),
  'A6 ★ 阴影三档 --elev-1/2/3 全走 var(--shadow)（随主题深浅自动适配，零字面）');
ok(/--tl-close:\s*#FF5F57;/.test(TOKNC) && /--tl-min:\s*#FEBC2E;/.test(TOKNC)
  && /--tl-max:\s*#28C840;/.test(TOKNC) && /--tl-glyph:\s*#5C1A00;/.test(TOKNC),
  'A7 ★ 红绿灯三色 + 悬停符号只进令牌（macOS 品牌色，亮暗同值）');
{
  // 令牌块内字面色只允许出现在 --tl-* 四行（红绿灯是全仓字面色唯一合法落点）
  const litLines = TOKNC.split('\n').filter((l) => /--[a-z0-9-]+\s*:[^;]*#[0-9a-fA-F]{3,8}/.test(l));
  ok(litLines.length > 0 && litLines.every((l) => /--tl-(close|min|max|glyph)\s*:/.test(l)),
    'A8 ★ 令牌块字面色仅限 --tl-* 四行（其余全走 var()）', 'n=' + litLines.length);
}
ok(/\.brand \{[^}]*font-size:\s*var\(--fs-title\)/.test(S) && !/\.brand \{[^}]*font-size:\s*13px/.test(S),
  'A9 ★ .brand 字号消费 --fs-title（设计 §2.3 声明；V3.6 批3 修3 起禁字面 13px，真机探针 _probe_v36_brand.sh 验过不溢出）');
hasTeeth('A9 brand 字阶', (src) => /\.brand \{[^}]*font-size:\s*var\(--fs-title\)/.test(cssNC(src)),
  S, S.replace('font-size: var(--fs-title);\n  font-weight: 600;', 'font-size: 13px;\n  font-weight: 600;'));
hasTeeth('A2 间距阶', (src) => /--sp-5:\s*24px;/.test(cssNC(src)),
  S, S.replace('--sp-5: 24px;', '--sp-5: 20px;'));
hasTeeth('A7 红绿灯令牌', (src) => {
  const z = sliceBetween(src, 'V3.6 R2：端别无亮暗之分的静态令牌', "body[data-theme='sepia']");
  return /--tl-close:\s*#FF5F57;/.test(cssNC(z)) && /--tl-glyph:\s*#5C1A00;/.test(cssNC(z));
}, S, S.replace('--tl-close: #FF5F57;', '--tl-close: #FF5F58;'));

// ============================================================================
section('B. R2 语义填充令牌：亮暗成对 + 18 套主题覆盖完整性');
// ============================================================================
const SN = cssNC(S);
const hoverLight = (SN.match(/--fill-hover:\s*color-mix\(in srgb, var\(--text\) 5%, transparent\)/g) || []).length;
const hoverDark = (SN.match(/--fill-hover:\s*color-mix\(in srgb, var\(--text\) 6%, transparent\)/g) || []).length;
const activeLight = (SN.match(/--fill-active:\s*color-mix\(in srgb, var\(--accent\) 10%, transparent\)/g) || []).length;
const activeDark = (SN.match(/--fill-active:\s*color-mix\(in srgb, var\(--accent\) 14%, transparent\)/g) || []).length;
ok(hoverLight === 2 && activeLight === 2,
  'B1 ★ 亮色 5%/10% 各出现 2 次（默认块 :root+light/paper 直接命中 + 其余亮色 9 套解析组）',
  'hover5=' + hoverLight + ' active10=' + activeLight);
ok(hoverDark === 1 && activeDark === 1,
  'B2 ★ 暗色 6%/14% 各出现 1 次（8 套暗色主题成组覆盖）',
  'hover6=' + hoverDark + ' active14=' + activeDark);
{
  const LIGHTG = sliceBetween(S, '语义填充令牌其余亮色组解析', '/* 羊皮纸');
  const DARKG = sliceBetween(S, '语义填充令牌暗色组覆盖', 'V3.6 R2：端别无亮暗之分');
  const lightIds = ['sepia', 'green', 'celadon', 'sujuan', 'yuguo', 'songci', 'taoyao', 'zhi', 'yan'];
  const darkIds = ['dark', 'night', 'ink', 'songyan', 'gongqiang', 'dunhuang', 'xinghan', 'mo'];
  ok(lightIds.every((id) => LIGHTG.indexOf("body[data-theme='" + id + "']") >= 0),
    'B3 ★ 亮色解析组覆盖 9 套（sepia/green/celadon/sujuan/yuguo/songci/taoyao/zhi/yan）');
  ok(darkIds.every((id) => DARKG.indexOf("body[data-theme='" + id + "']") >= 0),
    'B4 ★ 暗色覆盖组覆盖 8 套（dark/night/ink/songyan/gongqiang/dunhuang/xinghan/mo）');
  ok(!/--fill-(hover|active)/.test(cssNC(LIGHTG).replace(/color-mix\([^)]*\)/g, 'X'))
    || cssNC(LIGHTG).indexOf('var(--accent) 10%') >= 0,
    'B5 亮色解析组百分比 = 10%（与默认块同值，色相随本主题 accent）');
  hasTeeth('B 亮色组覆盖', (src) => {
    const g = sliceBetween(src, '语义填充令牌其余亮色组解析', '/* 羊皮纸');
    return ['sepia', 'green', 'celadon', 'sujuan', 'yuguo', 'songci', 'taoyao', 'zhi', 'yan']
      .every((id) => g.indexOf("body[data-theme='" + id + "']") >= 0);
  }, S, S.replace("body[data-theme='sepia'],\nbody[data-theme='green'],", "body[data-theme='green'],"));
}

// ============================================================================
section('C. R1 列表主次层级（D-1 裁决：主行加重加大 + 次行归位）');
// ============================================================================
ok(/\.item \.t \{[^}]*font-size:\s*var\(--fs-title\);[^}]*font-weight:\s*600;[^}]*overflow:\s*hidden;[^}]*text-overflow:\s*ellipsis;[^}]*white-space:\s*nowrap;/.test(S),
  'C1 ★ 主行 .item .t = 15px(--fs-title)/600 + 单行截断三件套（UI-5.1）');
ok(/\.item \.d \{[^}]*font-size:\s*var\(--fs-meta\);[^}]*margin-top:\s*2px;[^}]*font-variant-numeric:\s*tabular-nums;/.test(S),
  'C2 ★ 次行 .item .d = 12px(--fs-meta)/mt2/tabular-nums（UI-4.7；11px→12px 归位可读下限）');
ok(/\.item \.snippet \{[^}]*line-height:\s*1\.6;/.test(S),
  'C3 摘要行高随主行微调 1.65 → 1.6');
hasTeeth('C1 主行加重', (src) => /\.item \.t \{[^}]*font-weight:\s*600;/.test(src),
  S, S.replace('.item .t {', '.item .tx {'));
hasTeeth('C2 次行 tabular-nums', (src) => /\.item \.d \{[^}]*font-variant-numeric:\s*tabular-nums;/.test(src),
  S, S.replace('font-variant-numeric: tabular-nums; /* UI-4.7：字数/日期纵向对比数字 */',
    'font-variant-numeric: normal; /* UI-4.7：字数/日期纵向对比数字 */'));

// ============================================================================
section('D. 档位管线：settings.sidebarW 归一 / 挂载 / 落盘 / defaults');
// ============================================================================
ok(/if \(settings\.sidebarW !== 384\) settings\.sidebarW = 320;/.test(R),
  'D1 ★ renderer init 归一：非 384 → 320（白名单兜底）');
ok(/document\.body\.dataset\.sidebarW = String\(settings\.sidebarW\);/.test(R),
  'D2 ★ init 挂载 body[data-sidebar-w]（CSS --sidebar-w 覆盖真源）');
ok(/persist\(\{ sidebarW: it\.v \}\);/.test(R) && /document\.body\.dataset\.sidebarW = String\(it\.v\);/.test(R),
  'D3 ★ 外观面板档位切换：persist 落盘 + dataset 即时挂载');
ok(/sidebarW: 320,/.test(M), 'D4 ★ main.js defaults 下发 sidebarW: 320（与渲染层同键兜底）');
hasTeeth('D1 归一', (src) => /if \(settings\.sidebarW !== 384\) settings\.sidebarW = 320;/.test(src),
  R, R.replace('if (settings.sidebarW !== 384) settings.sidebarW = 320;',
    'if (settings.sidebarW !== 384) settings.sidebarW = 264;'));
hasTeeth('D4 defaults', (src) => /sidebarW: 320,/.test(src),
  M, M.replace('sidebarW: 320,', 'sidebarW: 264,'));

// ============================================================================
section('E. R3 满幅默认动线（设计风格方案 §3：reader-clean 上做默认值与动线，零推翻）');
// ============================================================================
ok(/function readerClean\(\) \{ return !isWritable\(\) && !!currentRel && previewCleanAutoOn\(\); \}/.test(R),
  'E1 ★ readerClean 判据收口 previewCleanAutoOn()（既有 currentRel 守卫保留，_check_v31_b8 W4 / v219_b3 S2-2 同锚）');
ok(/let readerCleanOff = false;/ .test(R) && !/persist\(\{[^}]*readerCleanOff/.test(R),
  'E2 ★ 会话降级旗标 readerCleanOff 存在且**零 persist**（设计裁决：降级不跨启动持久化）');
ok(/function exitReaderFull\(\) \{[\s\S]{0,120}?readerCleanOff = true;[\s\S]{0,120}?syncReaderChrome\(\);[\s\S]{0,80}?updateZenBar\(\);/.test(R),
  'E3 ★ exitReaderFull()：置会话旗标 + 复用既有摘除路径（syncReaderChrome/updateZenBar），不另造状态机');
ok(/if \(readerClean\(\)\) \{ exitReaderFull\(\); return; \}[\s\S]{0,120}?if \(isFullscreen\) toggleFullscreen\(\);/.test(R),
  'E4 ★ Esc 分支排在全屏退出**之前**（满幅优先于 F11；全屏+满幅一次 Esc 只退满幅）');
ok(/el\('zen-exit'\)\.addEventListener\('click', \(\) => \{[\s\S]{0,200}?if \(zenActive\(\)\) exitZen\(\);[\s\S]{0,80}?else if \(readerClean\(\)\) exitReaderFull\(\);/.test(R),
  'E5 ★ #zen-exit 双语义：zen 态退无干扰 / 阅读态退满幅（§3.2 出口 ≥2 条之浮现条按钮）');
ok(/chkControl\('预览默认满幅', settings\.previewCleanAuto !== false/.test(R),
  'E6 ★ 设置面板「预览默认满幅」勾选项在位（v3.77.0 默认改关：预览=顶栏常驻；勾选=满幅）');
ok(/if \(settings\.previewCleanAuto === undefined\) settings\.previewCleanAuto = false;/.test(R),
  'E7 ★ init 归一：previewCleanAuto 缺省 → false（v3.77.0 用户反馈：预览顶栏常驻、悬浮抬头退役）');
ok(/previewCleanAuto: false,/.test(M) && /modeLastWritable: 'edit',/.test(M),
  'E8 ★ main.js defaults 下发 previewCleanAuto/modeLastWritable（与渲染层同键兜底；v3.77.0 默认关）');
hasTeeth('E1 开关收口', (src) => /&& previewCleanAutoOn\(\); \}/.test(src),
  R, R.replace('&& !!currentRel && previewCleanAutoOn(); }', '&& !!currentRel; }'));
hasTeeth('E3 会话旗标', (src) => /function exitReaderFull\(\) \{[\s\S]{0,120}?readerCleanOff = true;/.test(src),
  R, R.replace('function exitReaderFull() {\n  readerCleanOff = true;', 'function exitReaderFull() {\n  readerCleanOff = false;'));

// ============================================================================
section('F. R4 Ctrl+E 二值往返（设计风格方案 §4.2 推荐案：记忆上次可写档）');
// ============================================================================
ok(/if \(isPreview\(\)\) \{[\s\S]{0,200}?settings\.modeLastWritable === 'markdown' \? 'markdown' : 'edit'/.test(R),
  'F1 ★ preview → 记忆的可写档（判据 isPreview 谓词，V3.6 批3 修2 收口；三元白名单：非法/无记忆回落 edit，与原首步一致）');
ok(/settings\.modeLastWritable = mode;[\s\S]{0,80}?persist\(\{ modeLastWritable: mode \}\);[\s\S]{0,80}?await requestMode\('preview'\);/.test(R),
  'F2 ★ 可写档 → 记忆本次档 + persist + 回 preview（读↔写二值往返闭环）');
ok(/const MODE_CYCLE = \{ preview: 'edit', edit: 'markdown', markdown: 'preview' \};/.test(R),
  'F3 MODE_CYCLE 表保留（V3.6 批3 整改：唯一消费方 = 命令面板「视图循环」项；三段钮与快捷键走二值往返，S4-7 同钉）');
ok(/btnModeEdit\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); requestMode\('edit'\); \}\);/.test(R)
  && /btnModeMarkdown\.addEventListener\('click', \(e\) => \{ e\.stopPropagation\(\); requestMode\('markdown'\); \}\);/.test(R),
  'F4 ★ 三段钮点选直达三档保留（PRD R4 硬要求；不经 MODE_CYCLE 也不经二值往返）');
hasTeeth('F1 往返回落档', (src) => /settings\.modeLastWritable === 'markdown' \? 'markdown' : 'edit'/.test(src),
  R, R.replace("settings.modeLastWritable === 'markdown' ? 'markdown' : 'edit'",
    "settings.modeLastWritable === 'markdown' ? 'markdown' : 'markdown'"));
hasTeeth('F2 记忆落盘', (src) => /persist\(\{ modeLastWritable: mode \}\);/.test(src),
  R, R.replace('persist({ modeLastWritable: mode });', ''));

// ============================================================================
console.log('\n============================================');
console.log('  V3.6 视觉改版门禁（R2 令牌 + R1 列表）：' + pass + ' 通过 / ' + fail + ' 失败（有牙自证 ' + teeth + ' 处）');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
console.log('============================================');
process.exit(fail === 0 ? 0 : 1);
