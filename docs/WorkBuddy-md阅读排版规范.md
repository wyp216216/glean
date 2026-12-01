# WorkBuddy md 阅读排版规范（抽取稿）

> 抽取日期：2026-09-20
> 证据来源：`C:\Users\71941\AppData\Local\Programs\WorkBuddy\resources\app.asar` 内 89 个 CSS chunk（合计 9987 KB），逐条规则还原。
> 用途：作为 Glean 阅读区排版优化的对标参考。中间产物在 `build-tmp/wb-md-*.txt`，可复查。

---

## 一、抽取方法

1. 写脚本从 app.asar 抽出全部 89 个 CSS 文件（`_extract_wb_css.js`）
2. 按 `markdown-body | cb-markdown | markdown-content | markdown-viewer | prose` 定位 md 渲染体系（`_extract_md_css3.js`）
3. 反解体系引用的 CSS 变量，在 `:root` / `.light` / dark 选择器下取实际值（`_extract_md_vars.js`、`_extract_wb_palette.js`）

## 二、五套 md 渲染体系总览

WorkBuddy 内部不是一套 md 样式，而是**按场景分五套**：

| 体系 | 所在文件 | 使用场景 | 对 Glean 的参考价值 |
|---|---|---|---|
| `.cb-markdown` | lib-chat-ui（1357KB，最大） | 主应用聊天消息 / AI 回答 / 推理过程 | ★★★ 最完整，token 化 + 邻接间距修正 |
| `.file-preview-markdown-content` | CLI web-ui | 文档预览面板（读文件） | ★★★ 与 Glean「读文档」场景最接近 |
| `.markdown-body` | CLI web-ui | CLI 会话消息 | ★★ 结构简单，可作交叉验证 |
| `.markdown-viewer` | ui-docs-viewer | 富文本文档查看器（Lexical） | ★ 行级结构不同，仅参考表格/标题 |
| `.preview-modal__markdown-content` | knowledge-base-panel | 知识库弹窗预览 | ★ 仅 1 条容器规则 |

**结论：Glean 对标主力取 A（`.cb-markdown`）的节奏感 + B（`.file-preview-markdown-content`）的阅读宽度，两者互补。**

---

## 三、体系 A：`.cb-markdown`（主应用，最新最完整）

### 3.1 三档主题（`data-md-theme`）

| 档位 | 字号 | 行高 | 定位 |
|---|---|---|---|
| 默认（无属性） | 13px | 21px (1.615) | 聊天紧凑态，标题与正文同号 13px，仅靠 600 字重区分 |
| `loose` | 以 `--cb-md-root`（兜底 17.143px）为基准 | 见下 | **宽松阅读态** ← Glean 应对标的档 |
| `reasoning` | 同 loose 阶梯，但 h1–h4 全部压到 0.875em、标题字重 400 | — | 思考过程弱化态 |

### 3.2 loose 档字号阶梯（em 相对 root，root=17.143px 时的实算值）

| 元素 | em | 实算字号 | 实算行高 | 备注 |
|---|---|---|---|---|
| h1 | 1.25em | 21.4px | 1.75 | |
| h2 | 1.125em | 19.3px | 1.778 | |
| h3 | 1em | 17.1px | 1.75 | 与正文差一整级 |
| h4 | 0.875em | 15.0px | 1.786 | 与正文同号 |
| 正文 p1 | 0.875em | 15.0px | 1.786 | 基准 |
| 代码 p2 | 0.75em | 12.9px | 1.75 | |
| 极小 p3 | 0.625em | 10.7px | 1.8 | |

**字重三档**：标题 600 / 正文 400 / 加粗 600。**正文与标题只差 400↔600，不出现 700。**

### 3.3 间距节奏（loose 档令牌）

| 元素 | padding-top | padding-bottom |
|---|---|---|
| h1 | 20px | 16px |
| h2 | 16px | 16px |
| h3 | 16px | **4px**（标题与其后正文贴紧） |
| h4 | 8px | 4px |
| p | 0 | 12px |
| ul / ol | 0 | 16px |
| li 相邻间隙 | — | 4px |
| table | 12px | 12px |
| pre（代码块） | 12px | 12px |
| blockquote | 12px | 12px |
| hr | 20px | 20px |

**设计逻辑：标题下间距极小（4px）= 标题「属于」下面的内容；标题上间距大（16–20px）= 与上一段拉开。**

### 3.4 邻接间距修正（`:has()` 手法，WorkBuddy 的精华）

纯「每个元素各自 margin」会产生双倍间距。WorkBuddy 用 `:has()` 做邻接感知：

```css
/* 块级元素后紧跟标题/hr → 取消自身下间距 */
:is(p,ul,ol,blockquote,pre):has(+ :is(h1..h6,hr)) { padding-bottom: 0; }
/* 标题后紧跟 pre/blockquote/img/hr → 取消自身下间距 */
:is(h3..h6):has(+ :is(pre,blockquote,img,hr)) { padding-bottom: 0; }
/* 标题连标题 → 取消下间距 */
:is(h1..h6):has(+ :is(h1..h6)) { padding-bottom: 0; }
/* hr 后跟标题 → margin-bottom: 0 */
hr:has(+ :is(h1..h6)) { margin-bottom: 0; }
/* 表格同理：前块取消下间距 / 后块取消上间距 */
table:has(+ :is(h1..h6,hr)) { margin-bottom: 0; }
:is(p,ul,ol,h3..h6,blockquote,pre):has(+ table) { padding-bottom: 0; }
```

**段落衔接细节**：
- `p:has(+ ul/ol) { padding-bottom: 4px }` —— 列表前留 4px 小缝，不是整段间距
- `li > p, li > ul, li > ol { padding: 0 }` —— 嵌套列表内不再叠间距
- `li:empty { display: none }` —— 空列表项隐藏
- `> :last-child:is(hr, table) { margin-bottom: 0 !important }` —— 文末不留白

### 3.5 表格（WorkBuddy 是「圆角外框 + 分隔线」，不是传统全网格）

```css
.cb-markdown table {
  width: 100%;
  border-collapse: separate;      /* ← 不是 collapse，为了圆角 */
  border-spacing: 0;
  border: 1px solid var(--cb-markdown-table-border-color);  /* 外框 #EBEBEB */
  border-radius: 16px;            /* ← 大圆角 */
  overflow: hidden;               /* 裁掉内部直角 */
  background: #ffffff;            /* 表体白底 */
}
thead th { background: #f7f7f7; font-weight: 600; text-align: left; padding: 8px 16px; }
tbody td { padding: 8px 16px; }
th, td { border-right: 1px solid #EBEBEB; border-bottom: 1px solid #EBEBEB; }
th:last-child, td:last-child { border-right: none; }        /* 末列去右线 */
tbody tr:last-child td { border-bottom: none; }             /* 末行去下线 */
```

包裹层 `.cb-markdown-table-wrapper { overflow-x: auto; scrollbar-width: thin; min-width: 100% }` 实现窄屏横向滚动。

### 3.6 代码块（带语言标签栏的卡片）

```css
.cb-markdown-pre-container { border: 1px solid #ebebeb; border-radius: 16px; overflow: hidden; }
.cb-markdown-pre__header {
  height: 36px; padding: 6px 8px 6px 16px;
  background: #f7f7f7;            /* 与表头同一灰 */
  display: flex; align-items: center; justify-content: space-between;
}
.cb-markdown-pre__title  { font-size: 14px; font-weight: 400; color: rgba(0,0,0,.9); white-space: nowrap; text-overflow: ellipsis; }
.cb-markdown-pre__action { height: 24px; padding: 0 6px; border-radius: 6px; }   /* 复制按钮 */
.cb-markdown-pre__action:hover { background: rgba(0,0,0,.04); }
.cb-markdown-pre { padding: 12px 16px; max-height: 60vh; overflow: auto; }
pre > code { display: block; font-size: 0.75em; line-height: 1.75; }
```

### 3.7 引用块（先重置再重建）

```css
.cb-markdown blockquote { all: unset; }   /* 先清浏览器/主题默认 */
blockquote {
  display: block; margin: 0; padding-left: 16px;
  border-left: 4px solid <分隔色>;
  background: <浅底>;
}
blockquote > :first-child { padding-top: 0; }
blockquote > :last-child  { padding-bottom: 0; }
```

### 3.8 行内代码

```css
code:not(pre > code) { padding: 0 4px; border-radius: 3px; background: rgba(0,0,0,.05); }
```

**不做偏色**（不染红不染蓝），纯中性灰底。

---

## 四、体系 B：`.file-preview-markdown-content`（文件预览，读文档场景）

与 Glean 场景最像的一套，规格极简：

| 项 | 值 |
|---|---|
| 内容宽 | `max-width: 800px; margin: 0 auto` |
| 正文字号 | 14px |
| 行高 | **1.7** |
| h1 | 1.75em + `border-bottom: 1px solid` + `padding-bottom: .3em` |
| h2 | 1.4em + `border-bottom: 1px solid` + `padding-bottom: .2em` |
| h3 | 1.15em（无下划线） |
| 标题间距 | `margin-top: 1.5em; margin-bottom: .5em`（全部统一） |
| p | `margin: .8em 0` |
| ul/ol | `padding-left: 1.5em; margin: .5em 0` |
| li | `margin: .25em 0` |
| blockquote | 左线 3px + `padding-left: 1em` + 次要色文字（**无底色**） |
| th/td | 1px 边框 + `padding: 6px 12px` |
| **th** | **`background: 次级底; font-weight: 600`** |
| img | `max-width: 100%; border-radius: 8px` |
| hr | `margin: 1.5em 0` |

---

## 五、体系 C：`.markdown-body`（CLI，交叉验证用）

| 项 | 值 |
|---|---|
| h1–h4 | `margin: 24px 0 12px; font-weight: 600; line-height: 1.4`；字号 1.6 / 1.4 / 1.2 / 1.1rem |
| p | `margin: 12px 0`；首尾段落 margin 归零 |
| ul/ol | `padding-left: 1.5rem; margin: 12px 0`；li `margin: 6px 0` |
| table | collapse、width 100%、min-width 320px、字号 13px |
| th/td | `padding: 10px 16px`（**四套里最宽松**） |
| th | 底色 + 600 字重（与 A、B 一致） |
| blockquote | 左线 4px + **底色** + `padding: 8px 16px` + **`border-radius: 0 8px 8px 0`** + 次要色 |
| strong | 600 + 提升到主文字色 |
| img | `max-width: 240px; max-height: 160px; border-radius: 8px`（聊天缩略图形态） |
| hr | `margin: 24px 0` |

---

## 六、横向一致性：四套体系都遵守的规则

不管哪套场景，以下规则**四套全部一致**，可视为 WorkBuddy 的 md 排版铁律：

1. **表头必须有底色 + 600 字重**（A: `#f7f7f7`；B: 次级底；C: 次级底；D: 主底）
2. **strong = 600**，从不上 700
3. **标题字重 600**，与 strong 同级 —— 用字号与间距区分层级，不堆字重
4. **行内代码中性灰底**，无偏色
5. **引用块 = 左侧竖线 + 左内边距**，底色可选（A/C 有，B 无），且文字降为次要色
6. **列表缩进 1.5em–2em**，列表项间距远小于段落间距（4–6px vs 12px）
7. **hr = 1px 实线**，无渐变无阴影
8. **图片圆角 8px**

---

## 七、浅色主题真实色值（WorkBuddy 实测）

| 变量 | 浅色值 | 用途 |
|---|---|---|
| 正文主色 | `#000000`（主应用）/ `#1a1a1a`（CLI） | text-primary |
| 正文次色 | `rgba(0,0,0,.7)` / `#5c5c5c` | 引用块、表格内容、h3 |
| 正文三色 | `rgba(0,0,0,.5)` / `#a3a3a3` | 弱化说明 |
| 分隔线/边框 | `#EBEBEB`（8% 黑） | hr、表格线、代码块框 |
| 次级底 | `#f7f7f7`（gray-2） | **表头、代码块头部** |
| 三级底 | `#f2f2f2`（gray-3） | hover、深一层 |
| 行内代码底 | `rgba(0,0,0,.05)` | 纯 alpha，不挑主题 |
| 链接 | `#006ab1` | 单一链接色 |
| 界面字体 | `-apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, ...` | 系统栈，无衬线 |
| 等宽字体 | `'Menlo', 'Monaco', 'Courier New', monospace` | 代码 |

**注意：WorkBuddy 浅色的「次级底」是 `#f7f7f7`（冷灰），而 Glean 米白主题是 `#f7f5f0`（暖纸）。迁移时应映射为 Glean 自己的 `--panel` 系变量，不能照抄 hex。**

---

## 八、与 Glean 现状的差距（已逐条核实 styles.css）

Glean 阅读区 `:579-615`，对照 WorkBuddy 铁律逐条比对：

| # | WorkBuddy 做法 | Glean 现状（行号） | 差距 |
|---|---|---|---|
| 1 | 表头有底色 + 600 字重 | `:613` th 只有 1px 边框，**无底色、无字重** | **最刺眼**。表格像纯网格，扫读时找不到头 |
| 2 | th/td padding 8–10px × 12–16px | `:613` `6px 10px` | 偏挤，单元格内容贴边 |
| 3 | 代码块有容器（描边 + 圆角 + 语言栏 + 底色） | **全 styles.css 无 `#content pre` 规则**，仅 `:963` 双栏分页 | **缺失**。`*` reset（`:376`）清掉 margin/padding 后，`<pre>` 是裸等宽文本，无背景无边界，长行还会撑破内容宽 |
| 4 | 列表 `padding-left: 1.5em–2em` | **无 `#content ul/ol` 规则**，被 `*` reset 清零 | **缺失**。列表标记悬挂在内容列左缘，缩进层级感丢失 |
| 5 | h2 有 `border-bottom` 分隔 | `:582-589` **已有**（8px padding-bottom + 1px line） | ✅ 已对齐 |
| 6 | blockquote 左线 + 底色 + 圆角 + 次要色 | `:600-606` 已有（accent 左线 + quote-bg + 圆角） | ✅ 基本对齐；WorkBuddy 文字降次要色，Glean 未降（差异点） |
| 7 | strong = 600 中性色 | `:608` `color: var(--accent)` | **理念冲突**：WorkBuddy 用字重不用颜色。Glean 染 accent 色会让「加粗」与「强调语义」混淆，且破坏阅读沉浸。建议改 600 + 主文字色 |
| 8 | 内容宽 800px / 行高 1.7 | `:579` `min(720px, 100%-64px)`；行高 `--reader-lh` 用户可调 | Glean 有四档行宽 + 用户级行距设置，**不必改**；720px 略窄于 800px 但属设计选择 |
| 9 | 邻接间距修正（`:has()`） | 无 | Glean 标题用 `margin: 36px 0 14px` 固定值，无邻接感知。Electron 33 支持 `:has()`，可加 |
| 10 | hr `margin: 24px 0`（1.5–2em） | `:609` `32px 0` | 偏大，可收到 24px |
| 11 | 图片圆角 8px | `:614` `max-width: 100%`，**无圆角** | 小项，补 `border-radius: 8px` |

## 九、建议的迁移策略（待确认后实施）

**核心原则：借「节奏与层级」，不抄「色值与宽度」。**

1. **必做**（观感提升最大）：
   - 表格：th 加 `background: var(--panel)` + `font-weight: 600`；padding 提到 `8px 14px`；可选改圆角外框式（影响大，单独确认）
   - 代码块：补 `#content pre` 完整容器（描边 + 圆角 + 底色 + `overflow-x: auto`）
   - 列表：补 `#content ul/ol { padding-left: 1.6em; margin: 12px 0 }` + li 间距 4px
2. **建议做**：
   - `strong` 改 `font-weight: 600; color: var(--text)`（去 accent 染色）
   - blockquote 文字降 `--text-dim`
   - img 加 `border-radius: 8px`
   - hr 收到 24px
3. **可选做**（Electron 33 支持 `:has()`）：
   - 邻接间距修正（标题连标题、块后接标题去双倍间距）
4. **不做**：
   - 行宽/行高/字号阶梯 —— Glean 已有用户级设置体系，WorkBuddy 的固定值反而不适用
   - 界面字体栈 —— Glean 是阅读器，标题/正文走主题字体族是产品特性

---

## 附录：证据索引

| 文件 | 内容 |
|---|---|
| `build-tmp/wb-css/`（89 个） | WorkBuddy app.asar 抽出的全部 CSS |
| `build-tmp/wb-md-rules.txt` | 第一轮：`markdown-body` 等关键词命中规则 |
| `build-tmp/wb-md-selectors.txt` | 第二轮：四个 renderer chunk 的 md 相关选择器定位 |
| `build-tmp/wb-md-full.txt` | 第三轮：五套体系完整规则体（32KB） |
| `build-tmp/wb-md-vars.txt` | 第四轮：md 体系变量实取值解析 |
| `build-tmp/wb-palette.txt` | 第五轮：调色板 + `:root` 字体族 |
