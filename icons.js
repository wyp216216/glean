/* ============================================================================
 * icons.js —— Glean 拾穗图标集（v2.19.1 新增·唯一真源）
 *
 * 定位：**唯一真源的内联 SVG 图标库**。渲染层任何需要图标的地方都调 `iconSvg(name)`，
 *       不允许在别处复制 path 数据、不允许引图标字体、不允许用 Unicode 符号拼图标。
 *
 * 使用方式（唯一允许的用法 = 内联进 DOM）：
 *   el.innerHTML = iconSvg('search');          // 尺寸交给 CSS（推荐）
 *   el.innerHTML = iconSvg('search', 20);      // 或显式 20×20
 *
 * ★★ 硬约束（违反即被打回）★★
 *   1. **禁 CDN / 禁外链**：index.html 的 CSP 是 `default-src 'self'`（无 script-src，回落到
 *      default-src）→ 任何 https 图标库/字体都会被拦。故本文件只有本地字符串常量。
 *      （`<script src="icons.js">` 属 'self'，允许；**内联 `<svg>` 元素本身也允许**，
 *        被拦的只有内联 `<script>` 与外部源。）
 *   2. **禁 `<img src="x.svg">`**：外部 svg 文件同样受 default-src 管辖且无法继承 currentColor
 *      （主题切换会失效），故一律内联元素。
 *   3. **零依赖**：本文件不 require 任何模块、不发网络请求、不读 fs、不碰 DOM ——
 *      纯函数 + 字符串常量，可在 Node 门禁里直接求值（见 _check_v2191_icons.js）。
 *   4. **随主题走色**：所有图形一律 `stroke="currentColor"`（要点实心处用 `fill="currentColor"`），
 *      18 套主题零改动即自适应；文件内**零字面色值**。
 *
 * 视觉同族规格（新增图标必须逐条对齐，否则一眼就「不是一套」）：
 *   · 画布 24×24（viewBox="0 0 24 24"），笔画网格整数对齐
 *   · stroke-width 1.6 / stroke-linecap round / stroke-linejoin round（圆头圆角）
 *   · fill="none"（个别「实心点/引号」用 fill="currentColor" + stroke="none"）
 *   · 留呼吸：图形一律落在 2.6–21.4 之间，笔画不贴画布边
 *   · 复杂度克制：单图标 ≤ 5 个图形元素，20px 下仍可辨认（rail 与悬浮环的显示尺寸）
 *
 * 尺寸策略：`size` 省略 → **不写 width/height**（交给 CSS，便于统一管控与避免拉伸）；
 *           `size` 给数字 → 写死 width/height（像素），供不便走 CSS 的场景用。
 * ========================================================================== */

/* 图标路径表：name → SVG 子元素串（只含图形元素，外壳由 iconSvg() 统一拼）。
   ★ 每个新增图标都要在 _check_v2191_icons.js 的 EXPECT_ICONS 里登记（否则门禁不认）。 */
var ICON_PATHS = {
  /* ---- 悬浮球动作环 6 项（BUBBLE_ICONS 的取值域）---- */
  // 搜索：放大镜
  'search':
    '<circle cx="10.6" cy="10.6" r="6.4"/>' +
    '<line x1="15.3" y1="15.3" x2="20.2" y2="20.2"/>',
  // 保存：软盘（最不易误认的「保存」隐喻）
  'save':
    '<rect x="3.6" y="3.6" width="16.8" height="16.8" rx="2.6"/>' +
    '<path d="M8.2 3.6v5.2h6.4V3.6"/>' +
    '<rect x="7.8" y="13.2" width="8.4" height="7.2" rx="1.1"/>',
  // 太阳：今日日记 / 日记标签
  'sun':
    '<circle cx="12" cy="12" r="4.1"/>' +
    '<path d="M12 2.7v2.1M12 19.2v2.1M2.7 12h2.1M19.2 12h2.1"/>' +
    '<path d="M5.5 5.5l1.5 1.5M17 17l1.5 1.5M18.5 5.5L17 7M7 17l-1.5 1.5"/>',
  // 随机：双向交叉箭头（洗牌）
  'shuffle':
    '<path d="M3.6 7.6h3.3c.9 0 1.8.4 2.4 1.1l5.4 6.6c.6.7 1.5 1.1 2.4 1.1h3.3"/>' +
    '<path d="M3.6 16.4h3.3c.9 0 1.8-.4 2.4-1.1l5.4-6.6c.6-.7 1.5-1.1 2.4-1.1h3.3"/>' +
    '<path d="M18.7 14.3 21 16.4l-2.3 2.1M18.7 5.5 21 7.6l-2.3 2.1"/>',
  // 调色盘：主题（椭圆调色板 + 拇指孔 + 两粒颜料点）
  'palette':
    '<ellipse cx="12" cy="12.6" rx="8.4" ry="7" transform="rotate(-18 12 12.6)"/>' +
    '<circle cx="16.4" cy="15.8" r="1.6"/>' +
    '<circle cx="8.4" cy="9.8" r="1.25" fill="currentColor" stroke="none"/>' +
    '<circle cx="12.2" cy="7.6" r="1.25" fill="currentColor" stroke="none"/>',
  // 回到顶部
  'arrow-up':
    '<path d="M12 20V4.6"/>' +
    '<path d="M5.7 10.9 12 4.6l6.3 6.3"/>',

  /* ---- 左侧 rail 8 项（RAIL_TABS.icon 的取值域）---- */
  // 文档：带折角与文本行的页
  'docs':
    '<path d="M6.1 3.6h7L19 9.5v9.4a1.6 1.6 0 0 1-1.6 1.6H6.1a1.6 1.6 0 0 1-1.6-1.6V5.2a1.6 1.6 0 0 1 1.6-1.6Z"/>' +
    '<path d="M13 3.7v5.9h5.8"/>' +
    '<path d="M7.8 13.2h7.2M7.8 16.5h4.9"/>',
  // v3.8.1（若云老师 #3）：文档列表 —— 单页（无折角）+ 四行等距横线（列表视图），
  //   与 docs（单页带折角 + 两行）靠「无折角 + 四行」区分，明确指向「文档列表」而非「库首页」。
  'doclist':
    '<rect x="5.4" y="3.8" width="13.2" height="16.4" rx="1.8"/>' +
    '<path d="M8.2 7.6h8M8.2 11h8M8.2 14.4h8M8.2 17.8h5"/>',
  // v3.1 批次六（走查 #4）：创作工作台 —— 卡片墙四方块（2×2，右下块留口示「待建」）
  'studio':
    '<rect x="4.2" y="4.2" width="7" height="7" rx="1.4"/>' +
    '<rect x="13.2" y="4.2" width="7" height="7" rx="1.4"/>' +
    '<rect x="4.2" y="13.2" width="7" height="7" rx="1.4"/>' +
    '<path d="M16.7 13.6v6.2M13.6 16.7h6.2"/>',
  // 摘抄笔记：成对引号（左侧实心圆点 + 下垂尾）
  'quote':    '<circle cx="8.5" cy="9.4" r="2.3" fill="currentColor" stroke="none"/>' +
    '<path d="M10.7 9.7c0 3.2-1.5 5.6-4 7.2"/>' +
    '<circle cx="16.3" cy="9.4" r="2.3" fill="currentColor" stroke="none"/>' +
    '<path d="M18.5 9.7c0 3.2-1.5 5.6-4 7.2"/>',
  // 会议周报：日历
  'calendar':
    '<rect x="3.6" y="5.6" width="16.8" height="14.8" rx="2.4"/>' +
    '<path d="M3.6 10.6h16.8"/>' +
    '<path d="M8.3 3.6v3.6M15.7 3.6v3.6"/>',
  // 待办事项：勾选方框
  'check-box':
    '<rect x="3.6" y="3.6" width="16.8" height="16.8" rx="3.4"/>' +
    '<path d="M7.9 12.2 10.7 15l5.4-5.8"/>',
  // 已完成（带对勾的圆钟，供后续批次复用）
  'check-clock':
    '<circle cx="12" cy="12" r="8.4"/>' +
    '<path d="M8.3 12.2 10.9 14.8l4.8-5.4"/>',
  // 最近：钟表
  'clock':
    '<circle cx="12" cy="12" r="8.4"/>' +
    '<path d="M12 7.3V12l3.2 2"/>',
  // 最近（v2.19.1 #6 起 rail「最近」标签用本图标）：断环 + 逆时针回环箭头 + 指针
  //   ★ 与 clock / check-clock 的区分（20px 下必须一眼分开，用户原话「有的icon辨识度不是很高」）：
  //       clock       = **完整**圆环 + 指针（纯时钟，语义偏「现在/时间」）
  //       check-clock = 完整圆环 + 对勾（语义「已完成」）
  //       history     = **断开**的圆环 + 缺口处的逆时针箭头 + 指针（语义「回溯/最近」）
  //     关键差异是「环开不开」+「箭头指向」——即使 20px 缩小，断口与箭头仍形成明显负空间。
  //   ★ 几何：圆心 (12.5,12.5)、r 7.4（落在 5.1–19.9，留呼吸）；缺口 θ∈[170°,260°] 共 90° 在左上
  //     （缺口够大，20px 下断口仍看得出）；弧自 θ=260° 顺时针 270° 画到 θ=170°；
  //     箭头顶点即弧起点 (11.2,5.2)，两翼 (13.3,3.4)/(13.3,7.0) 指逆时针方向（向左）。
  'history':
    '<path d="M11.2 5.2A7.4 7.4 0 1 1 5.2 13.8"/>' +
    '<path d="M13.3 3.4 11.2 5.2l2.1 1.8"/>' +
    '<path d="M12.5 8.6v3.9l2.7 1.6"/>',
  // AI 资源：四角星芒（主星 + 伴星）
  'spark':
    '<path d="M10.6 3.9c.6 3.4 2 4.8 5.4 5.4-3.4.6-4.8 2-5.4 5.4-.6-3.4-2-4.8-5.4-5.4 3.4-.6 4.8-2 5.4-5.4Z"/>' +
    '<path d="M17.6 14.6c.3 1.7 1 2.4 2.7 2.7-1.7.3-2.4 1-2.7 2.7-.3-1.7-1-2.4-2.7-2.7 1.7-.3 2.4-1 2.7-2.7Z"/>',

  /* ---- 文件 / 文件夹（后续「打开文件夹」「附件」等批次要用）---- */
  'folder':
    '<path d="M3.6 7.3a1.7 1.7 0 0 1 1.7-1.7h3.4l2.1 2.4h6.9a1.7 1.7 0 0 1 1.7 1.7v7.6a1.7 1.7 0 0 1-1.7 1.7H5.3a1.7 1.7 0 0 1-1.7-1.7Z"/>',
  // 单页文件（无文本行，与 docs 区分：docs 有折角+两行文本）
  'file':
    '<path d="M6.1 3.6h7L19 9.5v9.4a1.6 1.6 0 0 1-1.6 1.6H6.1a1.6 1.6 0 0 1-1.6-1.6V5.2a1.6 1.6 0 0 1 1.6-1.6Z"/>' +
    '<path d="M13 3.7v5.9h5.8"/>',

  /* ---- v3.2 REQ #4：库入口（#rail-lib）——「一摞书 + 底板」----
     语义：文档**库**（一整架书的集合），与 docs（单页带折角）/ file（单页无文本行）区分开：
     书架是「多本书并排」的轮廓，20px 下靠「两条竖直矩形 + 一本斜倚 + 底部横线」辨识。
     ★ 第三本刻意斜倚：三本全直立时 18px 下会糊成一块方砖（与 studio 的四方块撞脸）。
     ★ 几何：两台直立书 rect 落在 x∈[3.9,13.7] y∈[4.4,17.4]；斜书从 (15.6,6.0) 起；底板线 y=20.0。 */
  'library':
    '<rect x="3.9" y="4.4" width="4.2" height="13" rx="1.1"/>' +
    '<rect x="9.3" y="4.4" width="4.2" height="13" rx="1.1"/>' +
    '<path d="M15.7 6.1 19.4 5.2 21.6 16.5 17.9 17.4Z"/>' +
    '<path d="M3.2 20h17.6"/>',

  /* ---- v3.5 #3：摘书工作台（rail 12 → 13）——「翻开的书」----
     语义：一本书摊开（左页 + 右页 + 中缝），指向「打开一本书读它的摘抄」；
     与 library（一摞直立书 + 底板 = 文档**库**）、docs（单页带折角）都不同族：
     20px 下靠「左右对称双页 + 中缝竖线」这组负空间辨识（library 是竖条堆叠，docs 是单页）。
     ★ 几何：外轮廓 x∈[4.4,19.6] y∈[5.4,19.4]（含 1.6 笔画的呼吸余量）；中缝 x=12 自 7.2 垂到 19.4。 */
  'book-open':
    '<path d="M12 7.3C10.6 6.1 8.8 5.5 6.8 5.5H4.5v11.8h2.3c2 0 3.8.6 5.2 1.8 1.4-1.2 3.2-1.8 5.2-1.8h2.3V5.5h-2.3c-2 0-3.8.6-5.2 1.8Z"/>' +
    '<path d="M12 7.3v11.8"/>',

  /* ---- 左侧 rail 工作族三项（批 7c / REQ-2307：rail 8 → 11）---- */
  // 项目工作台：里程碑路线图（竖线三点 + 任务行）—— 语义「计划层的里程碑→任务→交付物」，
  //   与 todo 的 check-box（单个勾选方框）、task 的 check-list（清单）都不同族，20px 下靠
  //   「左列三个圆点 + 右侧长短不一的横线」辨识。
  'progress':
    '<circle cx="6.2" cy="6.4" r="2.1"/>' +
    '<circle cx="6.2" cy="12" r="2.1"/>' +
    '<circle cx="6.2" cy="17.6" r="2.1"/>' +
    '<path d="M8.6 6.4h11M8.6 12h7.2M8.6 17.6h10"/>',
  // 任务视图：双勾清单（两行「勾 + 文本行」）—— 与 check-box（单框单勾）的区别是「多行」，
  //   与 check-clock（圆环 + 勾）的区别是「方头 + 文本行」。语义：跨计划文件的待办清单。
  'check-list':
    '<path d="M3.9 6.5l1.7 1.7 2.8-3"/>' +
    '<path d="M3.9 14.9l1.7 1.7 2.8-3"/>' +
    '<path d="M11 6.9h9.2M11 15.3h9.2"/>' +
    '<path d="M11 20h5.6"/>',
  // 会议（工作台）：**两张叠起来的日历**（后板露右上角 + 前板表头线）——
  //   与 meeting 的 calendar（单张日历）靠「层叠轮廓 + 左上角缺口」区分，语义「多个会议聚合」。
  'calendar-stack':
    '<rect x="7.2" y="3.8" width="13" height="12.6" rx="2.2"/>' +
    '<rect x="3.8" y="7.6" width="13" height="12.6" rx="2.2"/>' +
    '<path d="M3.8 11.8h13"/>' +
    '<path d="M7.3 9.9v-2.3"/>',

  /* ---- 兜底 ---- */
  // 未知名字 / 映射缺失时的占位：一个小圆环（看得见、不误导、不报错）
  'dot':
    '<circle cx="12" cy="12" r="3.1"/>'
};

/**
 * 生成一个内联 SVG 图标字符串。
 * @param {string} name 图标名（见 ICON_PATHS）；未知/非法名字 → 兜底 'dot'
 * @param {number} [size] 可选像素尺寸；省略则不写 width/height（交给 CSS）
 * @returns {string} 可直接赋给 innerHTML 的 `<svg …>…</svg>` 字符串；永不返回 undefined
 */
function iconSvg(name, size) {
  var key = (typeof name === 'string' && Object.prototype.hasOwnProperty.call(ICON_PATHS, name)) ? name : 'dot';
  var px = (typeof size === 'number' && isFinite(size) && size > 0) ? Math.round(size) : 0;
  var dim = px ? ' width="' + px + '" height="' + px + '"' : '';
  return '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"' +
    ' stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false"' + dim + '>' +
    ICON_PATHS[key] + '</svg>';
}

/** 图标名清单（供门禁与调试面板核对；与 ICON_PATHS 同一份真源，不另维护） */
function iconNames() {
  return Object.keys(ICON_PATHS);
}

/* 渲染层内联脚本之外的加载方（Node 门禁 / 未来可能的 preload 侧）
   一律走「读本文件 + new Function」求值，不引 module.exports —— 本文件在浏览器侧是普通 script，
   写 ESM/CJS 语法会在 CSP 与无打包器环境下失效。 */
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { iconSvg: iconSvg, iconNames: iconNames, ICON_PATHS: ICON_PATHS };
}
