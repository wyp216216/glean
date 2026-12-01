/* ============================================================================
 * _check_v3600_mermaid_theme.js —— v3.60.0 mermaid 主题跟随专项门禁
 *
 * 背景（需求池 #1，来自竞品 Obsidian 1.15.0 Pele 渲染引擎）：
 *   v2.13 起 mermaid 的 initialize 写死 `theme:'neutral'`，且「切主题不重渲」——
 *   18 套主题里 8 套暗色主题下，图表始终是中性灰白底，是「18 套主题」这条红线的实际破口。
 *   v3.60.0 改为 `theme:'base'` + themeVariables（全部由 CSS 主题令牌派生），
 *   切主题后由 applyTheme() 收口重渲已挂载块。
 *
 * 覆盖：
 *   A initialize 单一真源（首渲与切主题共用 mermaidInitOptions()）
 *   B 零字面色值（映射表与 themeVariables 段内不许出现十六进制 / 颜色函数字面量）
 *   C 18 套主题令牌覆盖（映射到的 CSS 变量在每套主题块里都显式定义）
 *   D 切主题收口（applyTheme → mermaidRestyleAll：库就绪闸 / 串行 / 清旧 SVG / 解锁幂等）
 *   E 既有契约未破（startOnLoad / securityLevel / suppressErrorRendering / 视图偏好回放 / Android 镜像）
 *
 * 纪律（沿用 _check_v213_mmd.js）：
 *   · 纯 Node 可跑，不启 GUI；只读文件，不改盘
 *   · 关键否定断言配「有牙」自证（原样 PASS / 变异 FAIL）
 *   · 收尾显式 process.exit
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const readSrc = (p) => { try { return fs.readFileSync(path.join(ROOT, p), 'utf8'); } catch (_) { return ''; } };
const readBuf = (p) => { try { return fs.readFileSync(path.join(ROOT, p)); } catch (_) { return null; } };

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（原样 PASS / 变异 FAIL）', 'pristine=' + a + ' mutated=' + b);
}

const R = readSrc('renderer.js');
const SS = readSrc('styles.css');

// ---------- 公共切片 / 纯函数（供断言与变异共用） ----------
const SEG_START_MARK = 'v3.60.0 · mermaid 主题跟随';
const SEG_END_MARK = 'function mermaidRerenderBlock';
const iStart = R.indexOf(SEG_START_MARK);
const iEnd = R.indexOf(SEG_END_MARK);
const SEG = (iStart >= 0 && iEnd > iStart) ? R.slice(iStart, iEnd) : '';

// 剥注释再扫色值：头注释里会提到「十六进制」等字眼，不剥会假红
function stripComments(src) {
  return String(src || '')
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
// 字面色值判定（十六进制 / rgb / hsl / 常见命名色）
const COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(|\b(?:white|black|gray|grey|red|blue|green|silver)\b/;

function segHasNoHardColor(src) {
  const seg = sliceSeg(src);
  if (!seg) return false;
  return !COLOR_RE.test(stripComments(seg));
}
function sliceSeg(src) {
  const a = src.indexOf(SEG_START_MARK);
  const b = src.indexOf(SEG_END_MARK);
  return (a >= 0 && b > a) ? src.slice(a, b) : '';
}
// theme 是否走 base（主路径），且 neutral 只做「读不到令牌」的回落
function themeIsBaseDriven(src) {
  return /theme:\s*hasVars\s*\?\s*'base'\s*:\s*'neutral'/.test(src);
}
// 切主题是否收口到重渲（applyTheme 内既有 ovRestyle 之后必须跟着 mermaidRestyleAll）
function applyThemeCallsRestyle(src) {
  const i = src.indexOf('function applyTheme()');
  if (i < 0) return false;
  const body = src.slice(i, src.indexOf('\n}', i) + 2);
  return body.indexOf('ovRestyle()') >= 0 && body.indexOf('mermaidRestyleAll()') >= 0;
}
// 重渲是否串行（chain = chain.then(...)），并发 forEach 直调视为不合格
function restyleIsSerial(src) {
  const i = src.indexOf('function mermaidRestyleAll()');
  if (i < 0) return false;
  const body = src.slice(i, src.indexOf('\n}', i) + 2);
  return body.indexOf('chain = chain.then(') >= 0;
}

// ---------- styles.css：主题块解析 ----------
const THEME_RE = /body\[data-theme='([a-z0-9-]+)'\][^{]*\{([^}]*)\}/g;
function parseThemes(ss) {
  const map = {};
  let m;
  THEME_RE.lastIndex = 0;
  while ((m = THEME_RE.exec(ss))) {
    const t = m[1];
    const vars = m[2].match(/--[a-z0-9-]+(?=\s*:)/g) || [];
    if (!map[t]) map[t] = new Set();
    vars.forEach((v) => map[t].add(v));
  }
  return map;
}

// ============================================================
section('A. initialize 单一真源');
// ============================================================
ok(iStart >= 0, 'A0 定位到 v3.60.0 mermaid 主题跟随段');
ok(/function mermaidInitOptions\(\)/.test(R), 'A1 存在 mermaidInitOptions()');
ok(/function mermaidThemeVars\(\)/.test(R), 'A2 存在 mermaidThemeVars()');
ok(/M\.initialize\(mermaidInitOptions\(\)\)/.test(R), 'A3 ★ 首渲 initialize 入参 = mermaidInitOptions()');
ok(/M\.initialize\(mermaidInitOptions\(\)\)/.test(R.slice(R.indexOf('function mermaidApplyTheme')))
  , 'A4 ★ 切主题重设走同一个 mermaidInitOptions()（两处口径一致）');
const initCalls = (R.match(/\.initialize\(/g) || []).length;
ok(initCalls === 2, 'A5 ★ 全文件 initialize 调用恰好 2 处（首渲 + 切主题重设），无第三处绕开', 'count=' + initCalls);
ok(themeIsBaseDriven(R), "A6 theme 主路径为 'base'（neutral 仅作读不到令牌时的回落）");
ok(/opts\.themeVariables = tv;/.test(R), 'A7 有令牌时才挂 themeVariables（空对象不挂，避免 base 顶掉默认）');

hasTeeth('A theme 走 base', themeIsBaseDriven, R,
  R.replace("theme: hasVars ? 'base' : 'neutral',", "theme: 'neutral',"));
hasTeeth('A 单一真源', (src) => /M\.initialize\(mermaidInitOptions\(\)\)/.test(src), R,
  // ★ 必须全局替换：首渲与 applyTheme 两处都调同一个函数，只换一处会留下另一处 → 假牙
  R.split('M.initialize(mermaidInitOptions())').join("M.initialize({ theme: 'neutral' })"));

// ============================================================
section('B. 零字面色值（映射表 + themeVariables 段）');
// ============================================================
ok(/const MERMAID_THEME_VAR_MAP = \[/.test(R), 'B1 存在 MERMAID_THEME_VAR_MAP 映射表');
const pairRe = /\['([A-Za-z][A-Za-z0-9]*)',\s*'(--[a-z0-9-]+)'\]/g;
const pairs = [];
let pm;
while ((pm = pairRe.exec(SEG))) pairs.push([pm[1], pm[2]]);
ok(pairs.length >= 15, 'B2 映射项数 ≥ 15（节点/连线/cluster/边标签/备注/时序图）', 'count=' + pairs.length);
const keys = pairs.map((p) => p[0]);
['background', 'primaryColor', 'primaryTextColor', 'textColor', 'lineColor', 'clusterBkg', 'edgeLabelBackground']
  .forEach((k, i) => ok(keys.indexOf(k) >= 0, 'B' + (3 + i) + ' 必需键 ' + k + ' 已映射'));
ok(segHasNoHardColor(R), 'B10 ★ 主题跟随段零字面色值（剥注释后扫 #hex / rgb() / hsl() / 命名色）',
  (stripComments(SEG).match(COLOR_RE) || []).join(',') || '(none)');
hasTeeth('B 零字面色值', (src) => segHasNoHardColor(src), R,
  R.replace("['primaryColor', '--panel'],", "['primaryColor', '#ff0000'],"));

// ============================================================
section('C. 18 套主题令牌覆盖');
// ============================================================
const themes = parseThemes(SS);
const themeNames = Object.keys(themes);
ok(themeNames.length === 18, 'C1 styles.css 解析出 18 套主题块（红线：18 套）', 'count=' + themeNames.length);
ok(/body\[data-theme='paper'\]/.test(SS), 'C2 paper 别名仍在同一选择器组（effectiveTheme 会产出 paper）');
const mappedVars = [...new Set(pairs.map((p) => p[1]))];
const missingVars = mappedVars.filter((v) => themeNames.some((t) => !themes[t].has(v)));
ok(missingVars.length === 0, 'C3 ★ 被映射的每个 CSS 变量在**每套**主题块里都显式定义（无继承赌运气）',
  missingVars.join(',') || '(none)');
ok(mappedVars.length >= 7, 'C4 映射到的 CSS 变量 ≥ 7 个', mappedVars.join(','));
['--bg', '--panel', '--text', '--line', '--accent', '--text-dim', '--accent-soft']
  .forEach((v, i) => ok(mappedVars.indexOf(v) >= 0, 'C5.' + (i + 1) + ' 核心令牌 ' + v + ' 已参与映射'));
hasTeeth('C 逐套显式定义', (ss) => {
  const tm = parseThemes(ss);
  const names = Object.keys(tm);
  const vs = [...new Set(pairs.map((p) => p[1]))];
  return vs.every((v) => names.every((t) => tm[t].has(v)));
}, SS,
  // 变异：造两套主题、其中一套缺 --accent-soft（模拟「靠继承赌运气」的写法）
  "body[data-theme='a'] { --bg:#fff; --panel:#fff; --text:#000; --line:#000; --accent:#000; --text-dim:#000; --accent-soft:#fff; }\n" +
  "body[data-theme='b'] { --bg:#000; --panel:#000; --text:#fff; --line:#fff; --accent:#fff; --text-dim:#fff; }");

// ============================================================
section('D. 切主题收口（applyTheme → mermaidRestyleAll）');
// ============================================================
ok(/if \(typeof mermaidRestyleAll === 'function'\) mermaidRestyleAll\(\);/.test(R),
  'D1 ★ applyTheme() 收口调 mermaidRestyleAll()');
ok(applyThemeCallsRestyle(R), 'D2 ★ 调用点在 ovRestyle() 之后（与 ECharts 重绘同节流点，两图种一起换色）');
ok(restyleIsSerial(R), 'D3 ★ 批量重渲**串行**（chain = chain.then …），不并发抢 mermaid 临时节点');
ok(/if \(!mermaidLibReady\) return;/.test(R), 'D4 库未挂载则直接返回（首次那批块自己读当前主题，不做无谓动作）');
ok(/graph\.dataset\.done = '0';/.test(R), "D5 重渲前解锁幂等闸（done='0'）——否则已渲染块被 mermaidRenderBlock 直接跳过");
ok(!/graph\.innerHTML = '';/.test(R), 'D6 ★ 重渲不预清 SVG（清空会闪白；innerHTML=svg 本来就是整体替换）');
ok(/return mermaidRenderBlock\(wrap\);/.test(R), 'D7 重渲函数返回 promise（串行链可等待）');
ok(/return mermaidEnsureLib\(\)/.test(R), 'D8 ★ mermaidRenderBlock 返回渲染 promise（幂等分支返回 Promise.resolve）');
ok(/if \(!graph \|\| graph\.dataset\.done === '1'\) return Promise\.resolve\(\);/.test(R),
  'D9 幂等早返回分支返回已兑现 promise（调用方 .then 不断链）');
ok(/mermaidLibReady = true;/.test(R), 'D10 脚本 onload 后置 mermaidLibReady');
hasTeeth('D 切主题收口', applyThemeCallsRestyle, R,
  R.replace('  if (typeof mermaidRestyleAll === \'function\') mermaidRestyleAll();\n', ''));
hasTeeth('D 串行重渲', restyleIsSerial, R,
  R.replace('chain = chain.then(() => mermaidRerenderBlock(wrap)).catch(() => {});',
    'mermaidRerenderBlock(wrap);'));

// ============================================================
section('E. 既有契约未破');
// ============================================================
ok(/startOnLoad:\s*false/.test(R), 'E1 startOnLoad:false 仍在（渲染时机自控）');
ok(/securityLevel:\s*'strict'/.test(R), "E2 securityLevel:'strict' 仍在");
ok(/suppressErrorRendering:\s*true/.test(R), 'E3 suppressErrorRendering:true 仍在');
ok(/if \(mermaidViewPref\.get\(wrap\.dataset\.mmdSrc\) === 'code'\) mermaidSetView\(wrap, 'code'\)/.test(R),
  'E4 视图偏好回放未被改动（同源码重渲后仍停码视图）');
ok(/if \(wrap\.dataset\.mmdView !== 'code'\) mermaidSetView\(wrap, 'graph'\)/.test(R),
  'E5 成功分支仍为条件式（不顶掉用户已选码视图）');
ok(R.indexOf('MERMAID_LIB_SRC') >= 0 && /lib\/mermaid\/mermaid\.min\.js/.test(R), 'E6 仍走本地库（零 CDN）');
const bMain = readBuf('renderer.js');
const bMirror = readBuf('tauri-poc/frontend/renderer.js');
ok(!!bMain && !!bMirror && bMain.equals(bMirror), 'E7 ★ Android 镜像 renderer.js 与主工程逐位一致（改动未漏同步）');

// ============================================================
console.log('\n============================================');
console.log('  v3.60.0 mermaid 主题跟随门禁：' + pass + ' 通过 / ' + fail + ' 失败');
console.log('============================================');
if (fail) { console.log('失败项：'); fails.forEach((f) => console.log('  - ' + f)); }
process.exit(fail === 0 ? 0 : 1);
