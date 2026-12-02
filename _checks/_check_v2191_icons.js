/* ============================================================================
 * _check_v2191_icons.js —— v2.19.1 图标体系（icons.js）专项门禁
 *
 * 背景（用户反馈原文）：
 *   ① 「散开的按钮能用icon的吗，你这个文字都超出按钮范围了」
 *      → 悬浮球动作环 6 个 38×38 小圆里塞的是中文 label（「打开今天日记」），文字严重溢出。
 *   ② 「这些icon有的辨识度不是很高啊」「这几个icon也不咋地」
 *      → 左侧 rail 用 Unicode 符号拼凑（▤ ⌕ ☀ ❝ ☰ ☑ ↻ ⚙），视觉不同族、辨识度差。
 *
 * 本门禁钉的是「图标体系」本身，而不是某一次改动的形状：
 *   A. icons.js 作为**唯一真源**的规格合规（24 栅格 / stroke 1.6 / currentColor / 零字面色值 /
 *      零外链 / 零依赖 / 呼吸留白 / 每个图标真有图形元素）
 *   B. iconSvg() 的行为契约（未知名字兜底、非字符串兜底、原型链名字不穿透、size 三态）
 *   C. 接线：index.html 加载顺序 / package.json 打包白名单相邻性 / renderer 环内注入点 /
 *      styles.css 图标尺寸规则（★ 几何值反向钉：改图标不许动环几何）
 *   D. rail 八标签同一套图标（RAIL_TABS.icon → iconSvg 注入）
 *   E. 有牙自证（每条否定断言的变异体必须翻红）
 *
 * 纪律：
 *   · 纯 Node 可跑（`env -u ELECTRON_RUN_AS_NODE -u NODE_OPTIONS node _check_v2191_icons.js`）；
 *     不启 GUI、不联网、不读 asar。
 *   · 图标集求值方式与真机一致：读文件 → new Function 求值（icons.js 是普通 script，
 *     **不是** CJS/ESM 模块；写 require/module.exports 会污染渲染层零依赖红线）。
 *   · 每条挂红断言配一条**正向能力替身**（防止「钉了个不存在的名字」这种假绿）。
 * ========================================================================== */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, "..");
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');

let pass = 0, fail = 0;
const fails = [];
function ok(cond, label, extra) {
  if (cond) { pass++; console.log('  \u2713 ' + label + (extra ? '  ' + extra : '')); }
  else { fail++; fails.push(label); console.log('  \u2717 ' + label + (extra ? '  ' + extra : '')); }
}
function section(t) { console.log('\n========== ' + t + ' =========='); }
function sk(label, why) { console.log('  - SKIP ' + label + '  (' + why + ')'); }
function hasTeeth(name, pred, pristine, mutated) {
  let a = false, b = true;
  try { a = pred(pristine); } catch (_) { a = false; }
  try { b = pred(mutated); } catch (_) { b = false; }
  ok(a && !b, '有牙自证：' + name + '（pristine PASS / mutated FAIL）',
    'pristine=' + a + ' mutated=' + b);
}

/* ------------------------------------------------------------------ *
 * 0. 素材
 * ------------------------------------------------------------------ */
const ICON_SRC = (() => { try { return read('icons.js'); } catch (_) { return ''; } })();
const IDX = read('index.html');
const PKG = read('package.json');
const R = read('renderer.js');
const S = read('styles.css');

/* 与真机同口径求值：普通 script，顶层 var/function 直接暴露 */
function evalIcons(src) {
  return new Function(src + '\nreturn { iconSvg: iconSvg, iconNames: iconNames, ICON_PATHS: ICON_PATHS };')();
}

/* renderer.js 的环渲染段（整行标记区，禁相邻函数名） */
function ringSlice(src) {
  const a = src.indexOf('/* v2.18 M9_BUBBLE_BEGIN */');
  const b = src.indexOf('/* v2.18 M9_BUBBLE_END */');
  return (a >= 0 && b > a) ? src.slice(a, b) : '';
}
/* RAIL_TABS 标记区 */
function railSlice(src) {
  const a = src.indexOf('/* V219_B1B_RAILTABS_BEGIN */');
  const b = src.indexOf('/* V219_B1B_RAILTABS_END */');
  return (a >= 0 && b > a) ? src.slice(a, b) : '';
}
/* package.json build.files */
const PKGJ = (() => { try { return JSON.parse(PKG); } catch (_) { return null; } })();
const FILES = (PKGJ && PKGJ.build && PKGJ.build.files) || [];

/* 用户两处反馈对应的图标取值域（团队约定：新增图标先在这里登记）
   v2.19.1 #6：rail「最近」标签 icon 由 clock 改 history（辨识度）→ history 入列；clock 仍是合法图标名，保留登记不放松 */
const BUBBLE_REQUIRED = ['search', 'save', 'sun', 'shuffle', 'palette', 'arrow-up',
  // v3.65.0（#25）：悬浮球「返回上一处」格用 arrow-left（arrow-up 的左向镜像）
  'arrow-left',
  // v3.97.1（#14）：悬浮球「窗口置顶」格用 pin（图钉）
  'pin'];
// ★ 批 7c（REQ-2307）：三新标签图标登记 —— progress（项目/进度）/ check-list（任务清单）/ calendar-stack（会议聚合）
const RAIL_REQUIRED = ['docs', 'search', 'quote', 'calendar', 'check-box', 'check-clock', 'clock', 'history', 'spark',
  'progress', 'check-list', 'calendar-stack',
  // v3.5 #3：摘书工作台标签（rail 池 12 → 13）—— 翻开的书，与 library / docs 不同族
  'book-open'];
const SHARED_REQUIRED = ['folder', 'file', 'dot',
  // ★ v3.2 REQ #4：#rail-lib 库入口改用图标（原为「当前库首字」）
  'library',
  // v3.84.0 R9：AI 活动栏弃 emoji 换同族 SVG —— paperclip（引用）/ trash（删除）/ cloud（云端目录）
  'paperclip', 'trash', 'cloud',
  // v3.84.0 返工：AI 折叠 rail + 云端目录分组头弃 emoji 换同族 SVG
  'message', 'zap', 'chevrons-right', 'award', 'toolbox', 'plug'];
const ALL_REQUIRED = [...new Set([...BUBBLE_REQUIRED, ...RAIL_REQUIRED, ...SHARED_REQUIRED])];
/* ★ 图标总数口径（唯一真源 = icons.js ICON_PATHS 键数）：
     v2.19.1 起批前基线 16（search/save/sun/shuffle/palette/arrow-up + docs/quote/calendar/
     check-box/check-clock/clock/spark + folder/file/dot）→ 新增 history = 17。
     批 7c（REQ-2307）rail 8 → 11 → 新增 progress / check-list / calendar-stack = **20**。
     口径变了 → 收紧计数（一律不删断言）；再新增图标须同步本条。 */
// v3.1 批次六：21（新增 studio —— 创作工作台 rail 标签的卡片墙四方块）
// v3.2 REQ #4：22（新增 library —— #rail-lib 库入口图标，替代原「当前库首字」）
// v3.65.0（#25）：25（新增 arrow-left —— 悬浮球「返回上一处」格；= arrow-up 的左向镜像）
// v3.84.0 R9：28（新增 paperclip / trash / cloud —— AI 活动栏弃 emoji 换同族 SVG）
// v3.84.0 返工：34（新增 message / zap / chevrons-right / award / toolbox / plug —— AI 折叠 rail 与云端目录分组头弃 emoji）
// v3.97.1（#14）：35（新增 pin —— 悬浮球「窗口置顶」格）
const EXPECT_ICON_TOTAL = 35;

/* ------------------------------------------------------------------ *
 * A. icons.js 本体规格（唯一真源）
 * ------------------------------------------------------------------ */
section('A. icons.js：唯一真源 + 视觉同族规格');
let ICONS = null;
{
  ok(ICON_SRC.length > 800, 'A0 ★ icons.js 存在且非空（后续断言的前提，防「文件缺 → 恒真假绿」）',
    'len=' + ICON_SRC.length);
  let evalErr = null;
  try { ICONS = evalIcons(ICON_SRC); } catch (e) { evalErr = e; ICONS = null; }
  ok(!!ICONS && typeof ICONS.iconSvg === 'function',
    'A1 ★ icons.js 可在普通 script 语义下求值（无 require / 无 ESM 语法）',
    evalErr ? 'err=' + evalErr.message : 'ok');

  if (!ICONS) {
    sk('A2–A8', 'icons.js 求值失败');
  } else {
    const NAMES = ICONS.iconNames();
    ok(NAMES.length >= ALL_REQUIRED.length, 'A2 图标数量 ≥ 需求清单（' + ALL_REQUIRED.length + ' 项）',
      'n=' + NAMES.length);

    const missReq = ALL_REQUIRED.filter((n) => NAMES.indexOf(n) < 0);
    ok(missReq.length === 0, 'A3 ★ 需求清单逐名在册（悬浮环 6 + rail 12（含 v2.19.1 #6 新增 history）+ 通用 4（含 v3.2 library））',
      '缺=' + (missReq.join(',') || '无'));

    /* v2.19.1 #6：数量断言随口径收紧 16 → 17（新增 history）。再新增图标须同步本条与 EXPECT_ICON_TOTAL。 */
    ok(NAMES.length === EXPECT_ICON_TOTAL, 'A3b ★★ 图标总数恰 ' + EXPECT_ICON_TOTAL + '（16 → 17 history → 20 progress/check-list/calendar-stack → 21 studio → 22 v3.2 library → 23 v3.5 book-open → 25 v3.65 arrow-left[与 arrow-up 成镜像对] → 28 v3.84 paperclip/trash/cloud[AI 活动栏弃 emoji] → 34 v3.84 返工 → 35 v3.97.1 pin[窗口置顶]）',
      'n=' + NAMES.length);

    /* v3.2 REQ #4 正向钉：library 真有非空图形（防「只改了 rail-lib 渲染、图标没加」→ 静默兜底小圆） */
    {
      const lbSvg = ICONS.iconSvg('library');
      const lbBody = ICONS.ICON_PATHS['library'] || '';
      ok(lbSvg.indexOf('<svg viewBox="0 0 24 24"') === 0 && lbBody.length > 80
        && /<(path|rect)\b/.test(lbBody),
        'A14 ★ v3.2 REQ #4：library 图标在册且产出非空 <svg>（书架 = 两本直立 + 一本斜倚 + 底板）',
        'svgLen=' + lbSvg.length + ' bodyLen=' + lbBody.length);
      ok(ICONS.iconSvg('library') !== ICONS.iconSvg('docs') && ICONS.iconSvg('library') !== ICONS.iconSvg('dot'),
        'A15 ★ 反向钉：library 不得与 docs / dot 同形（防「复制粘贴忘了改」→ 库入口与「文档」标签撞脸）');
    }

    /* v2.19.1 #6 正向钉：history 真有非空图形且可产出合规 <svg>（防「只改了映射没加图标」→ 静默兜底小圆） */
    {
      const hSvg = ICONS.iconSvg('history');
      const hBody = ICONS.ICON_PATHS['history'] || '';
      ok(hSvg.indexOf('<svg viewBox="0 0 24 24"') === 0 && hBody.length > 60
        && /<(path|circle|rect|line)\b/.test(hBody),
        'A12 ★ v2.19.1 #6：history 图标在册且产出非空 <svg>（含 viewBox 0 0 24 24 + 图形元素）',
        'svgLen=' + hSvg.length + ' bodyLen=' + hBody.length);
      /* 反向钉：与 clock 的区分面 = 「环开不开」——history 必须是断环（A 弧命令画缺口），不许照抄 clock 的完整圆 */
      ok(/A[0-9.]+ [0-9.]+ 0 1 1/.test(hBody) && !/<circle\b/.test(hBody),
        'A13 ★ v2.19.1 #6 反向钉：history 用弧命令画断环（不得用完整 <circle>，否则与 clock 无异）');
    }

    /* 外壳规格：一条正则钉死视觉同族参数（改参数必须同步改本门禁 = 有意识变更） */
    const SHELL = /^<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1\.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"(?: width="\d+" height="\d+")?>[\s\S]+<\/svg>$/;
    const badShell = NAMES.filter((n) => !SHELL.test(ICONS.iconSvg(n)));
    ok(badShell.length === 0,
      'A4 ★★ 外壳同族参数齐备（24 栅格 / fill:none / stroke:currentColor / 1.6 / 圆头圆角 / aria-hidden）',
      'bad=' + (badShell.join(',') || '无'));

    const SHAPE = /<(path|circle|rect|line|polyline|polygon|ellipse)\b/;
    const noShape = NAMES.filter((n) => !SHAPE.test(ICONS.ICON_PATHS[n] || ''));
    ok(noShape.length === 0, 'A5 ★ 每个图标至少一个图形元素（防空壳条目）',
      '空=' + (noShape.join(',') || '无'));

    /* CSP / 主题红线：零外链、零 base64、零字面色值、零 <img>。
       ★ 一律在**剥注释后的代码区**判定 —— 文件头注释里正解释着「禁 <img src>」，
         不剥注释就会把自己的注释判成违规（门禁把自己说死 = 假红）。 */
    const ICON_CODE = ICON_SRC.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
    ok(!/https?:\/\//.test(ICON_CODE) && !/base64,/.test(ICON_CODE),
      'A6 ★ 零外链 / 零 base64（CSP default-src self 本来也不允许）');
    ok(!/<img\b/i.test(ICON_CODE) && !/url\(/.test(ICON_CODE),
      'A7 ★ 零 <img src> / 零 url()（图标只能内联成 <svg> 元素，才能继承 currentColor 走 18 主题）');
    const litColor = ICON_CODE.match(/#[0-9a-fA-F]{3,8}\b/g) || [];
    ok(litColor.length === 0, 'A8 ★★ 零字面色值（18 主题红线：颜色只许 currentColor）',
      litColor.length ? '命中=' + litColor.join(',') : 'clean');

    /* 纯函数 + 常量：不许任何 IO / 网络 / DOM（渲染层零 fs、零 npm require） */
    ok(!/\brequire\s*\(/.test(ICON_CODE), 'A9 ★ 零 require（无打包器 + 渲染层零 npm 依赖）');
    ok(!/\bfetch\s*\(|XMLHttpRequest|fs\.(readFileSync|readFile|writeFileSync)/.test(ICON_CODE),
      'A10 ★ 零网络请求 / 零 fs 调用（icons.js 只许纯函数 + 字符串常量）');

    /* 呼吸留白：几何类属性（circle/rect/line 的绝对坐标）必须落在 2–22 内，笔画不贴画布边。
       ★ path 的 d 里含大量相对位移小数字（.6 / 2.1 …），不能按「所有数字」扫 —— 故只钉
         绝对坐标型属性，宁窄不假。 */
    const outOfBox = [];
    for (const n of NAMES) {
      const body = ICONS.ICON_PATHS[n] || '';
      let min = Infinity, max = -Infinity;
      const push = (v) => { if (v < min) min = v; if (v > max) max = v; };
      let m;
      const RE_C = /<circle\b([^>]*)\/?>/g;
      while ((m = RE_C.exec(body)) !== null) {
        const cx = parseFloat((m[1].match(/cx="([-\d.]+)"/) || [])[1]);
        const cy = parseFloat((m[1].match(/cy="([-\d.]+)"/) || [])[1]);
        const r = parseFloat((m[1].match(/r="([-\d.]+)"/) || [])[1]);
        if ([cx, cy, r].every((v) => !isNaN(v))) { push(cx - r); push(cx + r); push(cy - r); push(cy + r); }
      }
      const RE_RECT = /<rect\b([^>]*)\/?>/g;
      while ((m = RE_RECT.exec(body)) !== null) {
        const x = parseFloat((m[1].match(/\bx="([-\d.]+)"/) || [])[1]);
        const y = parseFloat((m[1].match(/\by="([-\d.]+)"/) || [])[1]);
        const w = parseFloat((m[1].match(/\bwidth="([-\d.]+)"/) || [])[1]);
        const h = parseFloat((m[1].match(/\bheight="([-\d.]+)"/) || [])[1]);
        if ([x, y, w, h].every((v) => !isNaN(v))) { push(x); push(x + w); push(y); push(y + h); }
      }
      const RE_LINE = /<line\b([^>]*)\/?>/g;
      while ((m = RE_LINE.exec(body)) !== null) {
        const vals = ['x1', 'y1', 'x2', 'y2'].map((a) => parseFloat((m[1].match(new RegExp(a + '="([-\\d.]+)"')) || [])[1]));
        if (vals.every((v) => !isNaN(v))) vals.forEach(push);
      }
      if (isFinite(min) && (min < 2 || max > 22)) outOfBox.push(n + '[' + min + ',' + max + ']');
    }
    ok(outOfBox.length === 0,
      'A11 ★ 呼吸留白：circle/rect/line 的绝对坐标落在 2–22（笔画不贴边、20px 下不糊）',
      outOfBox.length ? '越界=' + outOfBox.join(' ') : 'clean');
  }
}

/* ------------------------------------------------------------------ *
 * B. iconSvg() 行为契约
 * ------------------------------------------------------------------ */
section('B. iconSvg() 行为契约（兜底 / 尺寸三态 / 原型链免疫）');
if (!ICONS) {
  sk('B1–B7', 'icons.js 求值失败');
} else {
  const { iconSvg, ICON_PATHS } = ICONS;
  const DOT = ICON_PATHS['dot'];

  const unk = iconSvg('no-such-icon');
  ok(typeof unk === 'string' && unk.indexOf('<svg') === 0 && unk.indexOf(DOT) >= 0,
    'B1 ★ 未知名字 → 兜底 dot（不是 undefined、不是空串、不抛）', 'len=' + unk.length);
  const weird = [undefined, null, 0, 42, {}, [], true, ''];
  const badWeird = weird.filter((w) => {
    const s = iconSvg(w);
    return !(typeof s === 'string' && s.indexOf(DOT) >= 0);
  });
  ok(badWeird.length === 0, 'B2 ★ 非字符串入参一律兜底 dot（8 种脏值）', 'bad=' + badWeird.length);

  /* 原型链穿透：ICON_PATHS 是普通对象，'__proto__' / 'constructor' / 'toString' 必须走兜底 */
  const proto = ['__proto__', 'constructor', 'toString', 'hasOwnProperty'];
  const protoBad = proto.filter((k) => {
    const s = iconSvg(k);
    return !(typeof s === 'string' && s.indexOf(DOT) >= 0);
  });
  ok(protoBad.length === 0, 'B3 ★★ 原型链名字不穿透（hasOwnProperty 守卫）',
    'bad=' + (protoBad.join(',') || '无'));

  /* ★ 尺寸属性只许出现在**开标签**里：图形元素自身的 width/height（rect 的 width 等）不算。
     （直接全串搜 ' width=' 会被 <rect width="16.8"> 误判成「写了尺寸」—— 门禁假红。） */
  const openTagOf = (s) => s.slice(0, s.indexOf('>') + 1);
  const dimLeak = ICONS.iconNames().filter((n) => {
    const open = openTagOf(iconSvg(n));
    return open.indexOf(' width=') >= 0 || open.indexOf(' height=') >= 0;
  });
  ok(dimLeak.length === 0,
    'B4 ★ size 省略 → 开标签内不写 width/height（尺寸交给 CSS，单源）',
    '泄漏=' + (dimLeak.join(',') || '无'));
  const s20 = iconSvg('search', 20);
  ok(openTagOf(s20).indexOf('width="20"') > 0 && openTagOf(s20).indexOf('height="20"') > 0,
    'B5 size=20 → width/height 落 20px（显式尺寸通路可用）');
  const badSize = [0, -3, NaN, Infinity, '20', null, {}];
  const badSizeHit = badSize.filter((v) => / width="/.test(openTagOf(iconSvg('search', v))));
  ok(badSizeHit.length === 0, 'B6 ★ 非法 size 当省略处理（不写半截尺寸 → 不出现 NaN 属性）',
    'bad=' + badSizeHit.length);
  const allWellFormed = ICONS.iconNames().every((n) => {
    const s = iconSvg(n);
    return s.indexOf('<svg') === 0 && s.slice(-6) === '</svg>';
  });
  ok(allWellFormed, 'B7 每个图标输出都是完整闭合的 <svg>…</svg>（可整串赋给 innerHTML）');
}

/* ------------------------------------------------------------------ *
 * C. 接线：加载顺序 / 打包白名单 / 环注入点 / 尺寸规则（+ 几何反向钉）
 * ------------------------------------------------------------------ */
section('C. 接线：index.html 顺序 + build.files 白名单 + 环注入点 + 尺寸规则');
{
  const iIcons = IDX.indexOf('<script src="icons.js"></script>');
  const iRender = IDX.indexOf('<script src="renderer.js"></script>');
  ok(iIcons > 0 && iRender > 0 && iIcons < iRender,
    'C1 ★★ icons.js 先于 renderer.js 加载（顺序反了 → 图标全缺，只剩空壳按钮）',
    'icons@' + iIcons + ' renderer@' + iRender);

  const srcs = (IDX.match(/<script[^>]+src="([^"]+)"/g) || []).map((s) => (s.match(/src="([^"]+)"/) || [])[1]);
  ok(srcs.every((s) => !/^https?:\/\//.test(s)),
    'C2 ★ 全部脚本本地（零 CDN；CSP default-src self）', 'scripts=' + srcs.length);

  const iRenderer = FILES.indexOf('renderer.js');
  const iIconsF = FILES.indexOf('icons.js');
  const iStyles = FILES.indexOf('styles.css');
  ok(iIconsF >= 0, 'C3 ★★ package.json build.files 含 "icons.js"（白名单无兜底通配，漏了 = 打包后 404 静默）');
  ok(iRenderer >= 0 && iStyles >= 0 && iIconsF === iRenderer + 1 && iStyles === iIconsF + 2,
    'C4 ★ 白名单相邻性契约：renderer.js → icons.js → wysiwyg.js(v3.1) → styles.css（顺序即契约，别插队）',
    'renderer=' + iRenderer + ' icons=' + iIconsF + ' styles=' + iStyles);

  const RS = ringSlice(R);
  ok(RS.length > 1200, 'C5 环渲染段可定位（M9 标记区非空）', 'len=' + RS.length);

  /* 单一真源：BUBBLE_ICONS 只做 id → 图标名映射 */
  const mIconsMap = /const BUBBLE_ICONS = \{([^}]*)\};/.exec(R);
  ok(!!mIconsMap, 'C6 ★ BUBBLE_ICONS 映射表存在（id → 图标名，纯展示层）');
  let ICON_MAP = null;
  if (mIconsMap) {
    try { ICON_MAP = new Function('return ({' + mIconsMap[1] + '});')(); } catch (_) { ICON_MAP = null; }
  }
  ok(!!ICON_MAP && Object.keys(ICON_MAP).length >= 6,
    'C7 BUBBLE_ICONS 可求值且条目 ≥ 6', ICON_MAP ? 'n=' + Object.keys(ICON_MAP).length : '解析失败');

  const mCaps = /const BUBBLE_CAPS = \[([^\]]*)\];/.exec(R);
  const CAP_IDS = mCaps ? (mCaps[1].match(/'([a-z-]+)'/g) || []).map((s) => s.replace(/'/g, '')) : [];
  ok(CAP_IDS.length >= 4, 'C8 BUBBLE_CAPS 仍为纯 id 数组（单一真源契约不变）', 'n=' + CAP_IDS.length);
  ok(!!ICON_MAP && CAP_IDS.every((id) => Object.prototype.hasOwnProperty.call(ICON_MAP, id)),
    'C9 ★★ 能力替身：BUBBLE_CAPS 逐 id 在 BUBBLE_ICONS 里都有映射（零漏项 → 不会退化成兜底小圆）',
    '缺=' + (ICON_MAP ? CAP_IDS.filter((id) => !Object.prototype.hasOwnProperty.call(ICON_MAP, id)).join(',') || '无' : 'n/a'));

  /* ★ 这条是「钉了个不存在的名字」解药：映射的取值必须是 icons.js 里真有的图标名 */
  let iconNameSet = null;
  if (ICONS) iconNameSet = ICONS.iconNames();
  const ghost = (ICON_MAP && iconNameSet)
    ? Object.keys(ICON_MAP).filter((k) => iconNameSet.indexOf(ICON_MAP[k]) < 0)
    : [];
  ok(!!iconNameSet && ghost.length === 0,
    'C10 ★★ 映射的每个取值都在 icons.js 图标集里真有（防「映射到不存在的图标名」→ 静默兜底小圆）',
    iconNameSet ? '幽灵=' + (ghost.map((k) => k + '→' + ICON_MAP[k]).join(',') || '无') : 'n/a');

  ok(/b\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\(BUBBLE_ICONS\[it\.id\] \|\| 'dot'\) : '';/.test(RS),
    'C11 ★★ 环内条目注入 SVG 图标（含 typeof 守卫 → 老包 / vm stub 静默降级不抛）');
  ok(!/b\.textContent = it\.label;/.test(RS),
    'C12 ★★ 反向钉：环内条目不再写中文 label（这就是 38×38 溢出的根因，不许回流）');
  ok(/b\.title = it\.label \+ \(it\.hint/.test(RS) && /b\.setAttribute\('aria-label', it\.label\)/.test(RS),
    'C13 ★ 可访问性替身：title / aria-label 仍取 CMD_ITEMS 的 label（图形化不夺语义）');
  /* ★ 反向钉：不往 CMD_ITEMS 里加 icon 字段（展示细节不许污染行为表） */
  {
    const iC = R.indexOf('const CMD_ITEMS = [');
    const iEnd = iC >= 0 ? R.indexOf('\n];', iC) : -1;
    const CMD_BLOCK = (iC >= 0 && iEnd > iC) ? R.slice(iC, iEnd) : '';
    ok(CMD_BLOCK.length > 500 && !/\bicon\s*:/.test(CMD_BLOCK),
      'C14 ★ 反向钉：CMD_ITEMS 区块内零 icon 字段（展示细节不许污染行为表）',
      'blockLen=' + CMD_BLOCK.length);
  }
}

/* 样式：图标尺寸规则 + 几何反向钉（改图标不许动环几何） */
{
  function ruleBody(css, sel) {
    const i = css.indexOf('\n' + sel + ' {');
    if (i < 0) return '';
    const b = css.indexOf('{', i + 1);
    const e = css.indexOf('}', b);
    return (b > 0 && e > b) ? css.slice(b + 1, e) : '';
  }
  const item = ruleBody(S, '.bubble-item');
  ok(/display:\s*grid/.test(item) && /place-items:\s*center/.test(item),
    'C15 ★ .bubble-item 用 grid + place-items:center 让图标在 38 圆内居中');
  const svgRule = ruleBody(S, '.bubble-item svg');
  ok(/width:\s*20px/.test(svgRule) && /height:\s*20px/.test(svgRule) && /display:\s*block/.test(svgRule),
    'C16 ★ .bubble-item svg 尺寸真源（20×20 + display:block，避免基线空隙）', svgRule.trim().slice(0, 60));
  ok(/pointer-events:\s*none/.test(svgRule),
    'C17 ★ svg pointer-events:none（点击始终命中 button，不被图形吃掉）');

  /* ★ 几何反向钉：v2.19 B2 族门禁与真机探针钉着这些值。v2.19.1 意见①半径收紧（132→92）为
     用户裁决的独立批次，钉值已随实现搬家（迁移不删除断言，重基线四原则③口径变化→改锚）。 */
  ok(/--r:\s*92px/.test(item), 'C18 ★ 反向钉：.bubble-item --r 仍 92px（v2.19.1 收紧后防回弹）');
  ok(/width:\s*38px/.test(item) && /height:\s*38px/.test(item),
    'C19 ★ 反向钉：条目仍 38×38（改尺寸会连带 --bubble-item-half / step 全盘失衡）');
  ok(/margin:\s*-19px 0 0 -19px/.test(item),
    'C20 ★ 反向钉：条目居中负 margin 不动（圆心回球心的前提）');
  ok(/transform:\s*rotate\(var\(--a, 180deg\)\) translateX\(var\(--r\)\) rotate\(calc\(-1 \* var\(--a, 180deg\)\)\)/.test(item),
    'C21 ★ 反向钉：条目 transform 三段式不动（--a / --r 语义）');
  const ring = ruleBody(S, '.bubble-ring');
  ok(/--bubble-step-min:\s*29\.92deg/.test(ring) && /--bubble-item-half:\s*19px/.test(ring),
    'C22 ★ 反向钉：--bubble-step-min / --bubble-item-half 两个几何真源不动（29.92=2·asin(23.75/92)）');
  ok(/width:\s*260px/.test(ring) && /height:\s*260px/.test(ring) && /margin:\s*-130px 0 0 -130px/.test(ring),
    'C23 ★ 反向钉：环容器 260×260 + 负 margin 130（圆心 = 球心的唯一实现；= 2×(92+19+19)）');
}

/* ------------------------------------------------------------------ *
 * D. 左侧 rail 八标签改用同一套图标
 * ------------------------------------------------------------------ */
section('D. rail 八标签：RAIL_TABS.icon → iconSvg 注入');
{
  const RA = railSlice(R);
  ok(RA.length > 300, 'D1 RAIL_TABS 标记区可定位', 'len=' + RA.length);

  /* 能力替身：8 个 id 逐个在册 + 每个都有约定的 icon 字段
     （v2.19.1 #6：recent 的 icon 由 clock 改 history —— 「最近」与「待办」的图形必须一眼分得开） */
  // ★ 批 7c（REQ-2307）：11 项（新三标签紧跟 todo、ai 收尾；顺序精确归 _check_v3_rail11.js）
  const EXPECT_RAIL = [
    ['docs', 'docs'], ['doclist', 'doclist'], ['search', 'search'], ['diary', 'sun'],
    ['meeting', 'calendar'], ['todo', 'check-box'], ['recent', 'history'],
    ['project', 'progress'], ['task', 'check-list'], ['meetings', 'calendar-stack'], ['ai', 'spark'],
    // v3.1 批次六（走查 #4）：场景专属标签 studio（创作工作台）
    ['studio', 'studio'],
    // v3.5 #3：摘书工作台（按书名聚合摘抄）
    ['excerpt', 'book-open'],
  ];
  const missId = EXPECT_RAIL.filter(([id]) => RA.indexOf("id: '" + id + "'") < 0).map(([id]) => id);
  // v3.10（迭代 #2）：note 标签退役（合并进 excerpt 摘书工作台）→ 池 13 → 12，期望表同步删 note 行。
  ok(missId.length === 0, 'D2 ★ rail 12 标签 id 齐备（既有八项 + 工作族三 + studio + excerpt；v3.10 删 note）',
    '缺=' + (missId.join(',') || '无'));

  const RE_RAIL_ITEM = /\{ id: '([a-z-]+)', glyph: '(?:\\u[0-9A-Fa-f]{4}|[^']*)', icon: '([a-z-]+)'/g;
  const pairs = {};
  let mm;
  RE_RAIL_ITEM.lastIndex = 0;
  while ((mm = RE_RAIL_ITEM.exec(RA)) !== null) pairs[mm[1]] = mm[2];
  ok(Object.keys(pairs).length === 13,
    'D3 ★★ 12 标签逐项带 icon 字段（glyph 保留在第二字段：既有门禁按 { id: \'x\', glyph: 定位，删不得；v3.10 池 12）',
    'n=' + Object.keys(pairs).length);

  const wrongMap = EXPECT_RAIL.filter(([id, want]) => pairs[id] !== want)
    .map(([id, want]) => id + ':期望' + want + '实际' + (pairs[id] || '缺'));
  ok(wrongMap.length === 0, 'D4 ★★ rail 图标映射逐项符合约定（同一套图标，语义对齐）',
    wrongMap.join(' ') || 'ok');

  const iconNameSet = ICONS ? ICONS.iconNames() : null;
  const ghostRail = iconNameSet
    ? Object.keys(pairs).filter((id) => iconNameSet.indexOf(pairs[id]) < 0).map((id) => id + '→' + pairs[id])
    : [];
  ok(!!iconNameSet && ghostRail.length === 0,
    'D5 ★★ rail 每个 icon 取值都在 icons.js 里真有（防「钉了个不存在的名字」→ 静默兜底小圆）',
    iconNameSet ? '幽灵=' + (ghostRail.join(',') || '无') : 'n/a');

  ok(/b\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\(t\.icon \|\| 'dot'\) : String\(t\.glyph \|\| ''\);/.test(R),
    'D6 ★★ rail 标签注入 SVG（typeof 守卫 + 无 icons.js 时回退 glyph 纯文本，静默降级）');
  ok(!/b\.appendChild\(document\.createTextNode\(t\.glyph\)\);/.test(R),
    'D7 ★★ 反向钉：rail 不再用 Unicode glyph 拼图标（辨识度差的根因，不许回流）');

  /* 反向钉：rail 的语义 / 交互面一个都没动（只换图形） */
  ok(/b\.dataset\.tab = t\.id;/.test(R) && /b\.title = t\.title;/.test(R)
    && /b\.setAttribute\('aria-label', t\.title\);/.test(R),
    'D8 ★ 反向钉：data-tab / title / aria-label 语义面不动');
  ok(/b\.tabIndex = \(t\.id === active\) \? 0 : -1;/.test(R),
    'D9 ★ 反向钉：roving tabindex 逻辑不动');
  ok(/b\.addEventListener\('click', \(e\) => \{/.test(R) && /onRailTabClick\(t\.id\);/.test(R),
    'D10 ★ 反向钉：点击逻辑不动（只换图形，不碰行为）');

  /* 尺寸规则：按 .rail-tab 现有 flex 布局补 svg 规则，不推翻布局 */
  function ruleBody2(css, sel) {
    const i = css.indexOf('\n' + sel + ' {');
    if (i < 0) return '';
    const b = css.indexOf('{', i + 1);
    const e = css.indexOf('}', b);
    return (b > 0 && e > b) ? css.slice(b + 1, e) : '';
  }
  const tab = ruleBody2(S, '.rail-tab');
  ok(/display:\s*flex/.test(tab) && /justify-content:\s*center/.test(tab),
    'D11 ★ 反向钉：.rail-tab 仍是 flex 居中布局（未被图标改造推翻）');
  ok(/width:\s*34px/.test(tab) && /height:\s*34px/.test(tab),
    'D12 ★ 反向钉：标签仍 34×34（尺寸不动，只换图形）');
  const tabSvg = ruleBody2(S, '.rail-tab svg');
  ok(/width:\s*20px/.test(tabSvg) && /height:\s*20px/.test(tabSvg) && /display:\s*block/.test(tabSvg),
    'D13 ★ .rail-tab svg 尺寸规则（20×20 + display:block）', tabSvg.trim().slice(0, 48));
  ok(/pointer-events:\s*none/.test(tabSvg),
    'D14 ★ svg pointer-events:none（点击与 keyboard 都落在 button 上）');
}

/* ------------------------------------------------------------------ *
 * D2. #rail-lib 库入口：图标注入（v3.2 REQ #4）
 *   原形态 = 「当前库首字」（中文库里是「书」「工」这类无信息量的字，且切库就变）；
 *   新形态 = icons.js 'library' 图标。此处钉「换成图标」的方向 + 「不许回流首字」的反向。
 * ------------------------------------------------------------------ */
section('D2. #rail-lib 库入口改用 library 图标（原「当前库首字」）');
{
  ok(/if \(typeof iconSvg === 'function'\) libBtn\.innerHTML = iconSvg\('library', 18\);/.test(R),
    'D15 ★★ #rail-lib 内容 = iconSvg(\'library\', 18)（typeof 守卫保留：vm stub 无 icons.js 时不抛）');
  ok(!/libBtn\.appendChild\(document\.createTextNode/.test(R),
    'D16 ★★ 反向钉：#rail-lib 不再写「当前库首字」（辨识度差 + 随切库变化，不许回流）');
  ok(/libBtn\.title = '切换文档库';/.test(R) && /libBtn\.setAttribute\('aria-label', '切换文档库'\);/.test(R),
    'D17 ★ 反向钉：title / aria-label 语义面不动（图标化不得减少可访问名）');
  // .rail-lib svg 尺寸规则（34px 容器放 18px 图标）
  const iSel = S.indexOf('\n.rail-lib svg {');
  const body = iSel < 0 ? '' : S.slice(S.indexOf('{', iSel) + 1, S.indexOf('}', iSel));
  ok(/width:\s*18px/.test(body) && /height:\s*18px/.test(body) && /display:\s*block/.test(body),
    'D18 ★ .rail-lib svg 尺寸规则（18×18 + display:block）', body.trim().slice(0, 48));
}

/* ------------------------------------------------------------------ *
 * E. 有牙自证（每条变异锚唯一；见 _check_audit_coanchor.js）
 * ------------------------------------------------------------------ */
section('E. 有牙自证（pristine PASS / mutated FAIL）');
{
  function repAll(src, a, b) { return src.split(a).join(b); }

  /* E1：外壳规格有牙 —— stroke-width 被改成 2.4 必须翻红 */
  {
    const pred = (src) => {
      let M = null;
      try { M = evalIcons(src); } catch (_) { return false; }
      const SHELL = /^<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1\.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"(?: width="\d+" height="\d+")?>[\s\S]+<\/svg>$/;
      return M.iconNames().every((n) => SHELL.test(M.iconSvg(n)));
    };
    hasTeeth('E1 外壳 stroke-width 1.6 同族',
      pred, ICON_SRC, repAll(ICON_SRC, 'stroke-width="1.6"', 'stroke-width="2.4"'));
  }

  /* E2：零字面色值有牙 —— 给 dot 塞 stroke="#ff0000" 必须翻红 */
  {
    const pred = (src) => (src.match(/#[0-9a-fA-F]{3,8}\b/g) || []).length === 0;
    hasTeeth('E2 icons.js 零字面色值',
      pred, ICON_SRC, repAll(ICON_SRC, "'<circle cx=\"12\" cy=\"12\" r=\"3.1\"/>'", "'<circle cx=\"12\" cy=\"12\" r=\"3.1\" stroke=\"#ff0000\"/>'"));
  }

  /* E3：图形元素非空有牙 —— 把 dot 抽空必须翻红 */
  {
    const pred = (src) => {
      let M = null;
      try { M = evalIcons(src); } catch (_) { return false; }
      const SHAPE = /<(path|circle|rect|line|polyline|polygon|ellipse)\b/;
      return M.iconNames().every((n) => SHAPE.test(M.ICON_PATHS[n] || ''));
    };
    hasTeeth('E3 每图标至少一个图形元素',
      pred, ICON_SRC,
      repAll(ICON_SRC, "'dot':\n    '<circle cx=\"12\" cy=\"12\" r=\"3.1\"/>'", "'dot':\n    ''"));
  }

  /* E4：未知名字兜底有牙 —— 去掉 hasOwnProperty 守卫后 'no-such-icon' 不再兜底 */
  {
    const pred = (src) => {
      let M = null;
      try { M = evalIcons(src); } catch (_) { return false; }
      const s = M.iconSvg('no-such-icon');
      return typeof s === 'string' && s.indexOf(M.ICON_PATHS['dot']) >= 0;
    };
    hasTeeth('E4 未知名字 → 兜底 dot',
      pred, ICON_SRC,
      repAll(ICON_SRC,
        "var key = (typeof name === 'string' && Object.prototype.hasOwnProperty.call(ICON_PATHS, name)) ? name : 'dot';",
        "var key = (typeof name === 'string') ? name : 'dot';"));
  }

  /* E5：环内注入点有牙 —— 改回 textContent 必须翻红（team-lead 指定的变异 1） */
  {
    const pred = (src) => {
      const s = ringSlice(src);
      return /b\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\(BUBBLE_ICONS\[it\.id\] \|\| 'dot'\) : '';/.test(s)
        && !/b\.textContent = it\.label;/.test(s);
    };
    hasTeeth('E5 环内条目 = 图标注入（不是中文 label）',
      pred, R,
      repAll(R,
        "b.innerHTML = (typeof iconSvg === 'function') ? iconSvg(BUBBLE_ICONS[it.id] || 'dot') : '';",
        "b.textContent = it.label;"));
  }

  /* E6：rail 图标映射有牙 —— 把 search 改成不存在的 'nope' 必须翻红（team-lead 指定的变异 2） */
  {
    const pred = (src) => {
      if (!ICONS) return false;
      const names = ICONS.iconNames();
      const ra = railSlice(src);
      const re = /\{ id: '([a-z-]+)', glyph: '(?:\\u[0-9A-Fa-f]{4}|[^']*)', icon: '([a-z-]+)'/g;
      const got = {};
      let m;
      while ((m = re.exec(ra)) !== null) got[m[1]] = m[2];
      // v3.10（迭代 #2）：池 14 → 13（note 合并进 excerpt 摘书工作台，rail 图标退役）
      if (Object.keys(got).length !== 13) return false; // 批 7c：11；v3.1 批次六：12；v3.5 #3：13；v3.8.1 #3 拆 doclist：14；v3.10 删 note：13
      return Object.keys(got).every((id) => names.indexOf(got[id]) >= 0);
    };
    hasTeeth('E6 rail icon 取值必须是既有图标名',
      pred, R, repAll(R, "{ id: 'search', glyph: '\\u2315', icon: 'search'", "{ id: 'search', glyph: '\\u2315', icon: 'nope'"));
  }

  /* E7：build.files 白名单有牙 —— 抽掉 icons.js 必须翻红 */
  {
    const pred = (src) => {
      let j = null;
      try { j = JSON.parse(src); } catch (_) { return false; }
      const f = (j.build && j.build.files) || [];
      return f.indexOf('icons.js') >= 0;
    };
    hasTeeth('E7 build.files 含 icons.js',
      pred, PKG, repAll(PKG, '      "icons.js",\n', ''));
  }

  /* E8：加载顺序有牙 —— 把 icons.js 挪到 renderer.js 之后必须翻红 */
  {
    const pred = (src) => {
      const a = src.indexOf('<script src="icons.js"></script>');
      const b = src.indexOf('<script src="renderer.js"></script>');
      return a > 0 && b > 0 && a < b;
    };
    const swapped = repAll(
      repAll(IDX, '<script src="icons.js"></script>', '<script src="__ICONS_TMP__"></script>'),
      '<script src="renderer.js"></script>',
      '<script src="renderer.js"></script>\n  <script src="icons.js"></script>'
    ).split('<script src="__ICONS_TMP__"></script>').join('');
    hasTeeth('E8 icons.js 先于 renderer.js',
      pred, IDX, swapped);
  }

  /* E9：rail 注入点有牙 —— 退回 createTextNode(t.glyph) 必须翻红 */
  {
    const pred = (src) => {
      return /b\.innerHTML = \(typeof iconSvg === 'function'\) \? iconSvg\(t\.icon \|\| 'dot'\) : String\(t\.glyph \|\| ''\);/.test(src)
        && !/b\.appendChild\(document\.createTextNode\(t\.glyph\)\);/.test(src);
    };
    hasTeeth('E9 rail 注入 SVG（不是 Unicode glyph 文本）',
      pred, R,
      repAll(R,
        "b.innerHTML = (typeof iconSvg === 'function') ? iconSvg(t.icon || 'dot') : String(t.glyph || '');",
        "b.appendChild(document.createTextNode(t.glyph));"));
  }

  /* E10：v2.19.1 #6 history 正向钉有牙 —— 图标名被改名（映射落空 → 静默兜底 dot）必须翻红 */
  {
    const pred = (src) => {
      let M2 = null;
      try { M2 = evalIcons(src); } catch (_) { return false; }
      const b = M2.ICON_PATHS['history'] || '';
      return M2.iconSvg('history').indexOf('<svg viewBox="0 0 24 24"') === 0
        && b.length > 60 && /<(path|circle|rect|line)\b/.test(b);
    };
    hasTeeth('E10 history 在册且非空（改名即翻红 → 兜底 dot）',
      pred, ICON_SRC, repAll(ICON_SRC, "'history':", "'historyX':"));
  }

  /* E11：v2.19.1 #6 反向钉有牙 —— history 的断环（A 弧）被换成完整圆 / 缺口消失必须翻红 */
  {
    const pred = (src) => {
      const m2 = (String(src).match(/'history':\s*'([\s\S]*?)',/) || []);
      const b = m2[1] || '';
      return /A[0-9.]+ [0-9.]+ 0 1 1/.test(b) && !/<circle\b/.test(b);
    };
    hasTeeth('E11 history 必须是断环（A 弧改成完整圆即翻红）',
      pred, ICON_SRC, repAll(ICON_SRC, 'A7.4 7.4 0 1 1', 'A7.4 7.4 0 1 0'));
  }

  /* E12：数量口径有牙 —— 图标总数少一枚必须翻红（批 7c：17 → 20；v3.2：22）
     ★ 口径改为直接吃 EXPECT_ICON_TOTAL（单源）：此前这里另写死一个数字，
       A3b 改了而 E12 忘了改就会「断言对了但牙钝了」—— 两处数字必须同源。 */
  {
    const pred = (src) => {
      let M2 = null;
      try { M2 = evalIcons(src); } catch (_) { return false; }
      return M2.iconNames().length === EXPECT_ICON_TOTAL;
    };
    hasTeeth('E12 图标总数 ' + EXPECT_ICON_TOTAL + '（少一枚即翻红）',
      pred, ICON_SRC, repAll(ICON_SRC, "  'progress':", "  'docs':"));
  }

  /* E13：v3.2 REQ #4 反向钉有牙 —— #rail-lib 退回「当前库首字」必须翻红
     变异：把图标注入行换回 createTextNode 首字写法（正是本批删掉的旧实现）。 */
  {
    const pred = (src) => !/libBtn\.appendChild\(document\.createTextNode/.test(src)
      && /libBtn\.innerHTML = iconSvg\('library', 18\);/.test(src);
    hasTeeth('E13 #rail-lib 不回退「当前库首字」',
      pred, R,
      repAll(R, "if (typeof iconSvg === 'function') libBtn.innerHTML = iconSvg('library', 18);",
        "libBtn.appendChild(document.createTextNode('L'));"));
  }
}

/* ------------------------------------------------------------------ *
 * 汇总
 * ------------------------------------------------------------------ */
console.log('\n===== ' + pass + ' pass / ' + fail + ' fail =====');
if (fail) { console.log('FAILED:\n  - ' + fails.join('\n  - ')); process.exit(1); }
process.exit(0);
