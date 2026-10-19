# 批 8d 真机走查 DOM 事实记录（C5：降级清单弹窗的「取消」必须真的取消）

- 分支：`v3.0/integration`（沿用，未切新分支）
- 启动器：`_launch_b8d.sh`（**PORT 9451**，profile `/d/tmp/b8d-walk-<RUN>`，库 `/d/tmp/b8d-lib-<RUN>`）
- 探针：`_probe_b8d_walkthrough.js`（7 段 / **48 条断言**；RUN=4 全绿 48/0，rc=0）
- 复跑：`RUN=5 PORT=9451 bash _launch_b8d.sh`（**RUN 换新号**：脚本撞目录就 abort，不删旧目录）
- 工具链：断言计数 / CDP 连接 / 库基线（list·exists·read）均走 `tests/walkthrough/_probe-kit.js`
- 产物：`build-tmp/_b8d_run4.log`（判绿依据是这份日志里的 `TOTAL pass=48 fail=0`，不是 stdout 字节数）
- **修订记录**：RUN=1 **全红（5/9）**，根因不在本批代码 —— 见第一节，那是一个从批 5 起就存在的真机缺陷。
  RUN=2 修完后 C5b 之后崩在探针自身的取值 bug（`returnByValue` 已还原数组却又 `JSON.parse`），
  RUN=3 修探针后 48/0，RUN=4 复跑留档 48/0。

---

## 一、★ 走查逮到的第一个缺陷：`office` 模块在真机上**从未挂载成功**（批 5 起）

这是本轮最大的发现，而且**所有门禁都是绿的**。

### 现象

RUN=1 时 C5a 整段红：**清单弹窗根本没有出现**。翻 app 日志 `build-tmp/_b8d_app.out`：

```
Error occurred in handler for 'office:export':
  Error: No handler registered for 'office:export'
```

再翻 diag 日志（`%TEMP%/excerpt-reader-diag.log`），**每次启动**都有同一行：

```
office 模块挂载失败（Office 导入不可用）: clipboard is not defined
```

### 根因

`main.js:14` 解构 electron 时漏了 `clipboard`：

```js
const { app, BrowserWindow, ipcMain, dialog, shell, safeStorage, nativeTheme } = require('electron');
//                                                           ↑ 这里没有 clipboard
```

而 `officeCtx()` 里写着（批 5 为剪藏加的）：

```js
clipboard,     // v3.0 批 5（REQ-2105）：剪藏读剪贴板 HTML（readHTML/readText，只读不写）
```

求值这个对象字面量时直接 `ReferenceError` → `require('./office/index').register(...)` 那一句整个抛掉 →
`office:import` / `office:convert` / `office:openExternal` / `office:export` / `office:clipboardHtml`
**五条通道全缺**。

**结论：从批 5 起，真机上的 Office 导入 / 导出 / 剪藏一次都没成功过。** 点导出就是
`No handler registered for 'office:export'`（catch 里那句 `diag` 只是记了一行，不弹给用户）。

### 为什么三个批次的门禁全绿

所有 `_check_v3_office*.js` 都是**自己造一个 mock ctx** 去调 `register(ipcMain, ctx)`，
**从来没有执行过 `officeCtx()` 本身**。「注入面里每个标识符有没有来源」这一层没人验 ——
mock 得太好，反而验不到真接线。

### 修法与门禁

- 修：`main.js` 解构补 `clipboard`（一个词）
- 门禁：`_check_v3_office.js` 新增 **B8**（`officeCtx()` 每个裸标识符必须有来源）+ **B9**（clipboard 在 electron 解构里）+ **牙**（把 clipboard 摘掉必须红）
- 红态 91/3 → 修后 **94/0**，牙 `pristine=true mutated=false`
- 修后 diag 实证：`office 模块已挂载（3 通道：导入/转换/外部打开）`、
  `[office] 已导出 笔记/季度.md → 笔记/季度-导出.pptx（pptx，7005 字节，3 页）`

---

## 二、★ 走查逮到的第二个事实：ESC **关不掉**通用弹窗

主理人任务书里写「取消按钮 / ESC / 点遮罩三处，确认才是 true」。实测下来**只有两处**：

| 关闭路径 | 实际代码 | 是否生效 |
| --- | --- | --- |
| `#modal-cancel` click | `renderer.js:5733` `closeModal(null)` | ✅ 生效 |
| `#modal-mask` click（`e.target === mask`） | `renderer.js:5741-5743` `closeModal(null)` | ✅ 生效 |
| `#modal-input` keydown Escape | `renderer.js:5739` `closeModal(null)` | ⚠️ 只在 **input 可见**时挂得上；导出弹窗没有 input → 挂不上 |
| 文档级 ESC 收口 | `renderer.js:14305` → `closeThemePanel()` | ❌ 它判 `themePanelOpen()`（主题面板专用），对本弹窗是**空操作** |

RUN=4 实测读数：`ESC 之后：mask 仍可见=true / export 状态=pending` → **ESC 按下去，弹窗没关，也没导出**。

### 2.1 ★ 正规表述（以后一律这么写，别再写「ESC 能关」）

> 共享弹层（`#modal-mask`）的关闭路径只有**两条**：**点「取消」按钮** 或 **点遮罩**。

「ESC 能关」是假陈述，来源是 `docs/v2.16/v2.16 M2-a 派单稿（team-lead）.md` 第 59 行那句
「那条同时收 ctx-menu/toc/insert/**modal-mask**」—— 已在该处加实测更正批注，不再引用。
`index.html` 里「Esc 走既有统一收口」那句说的是**命令面板**，与共享弹层无关。

### 2.2 处理口径（为什么不断言「ESC 应关闭」）

把「当前行为」钉成通过标准，正是批 8c B9 踩过的坑（把一条错误建议当成了期望）。
所以 C5d 只断**安全性质** —— 「无论 ESC 关不关，都不许导出」；关没关作为读数如实打印。

**裁决（主理人 8d 复核）**：不补文档级 ESC 出口 —— 那是**全 App 所有确认框**（含危险操作确认）
的语义变更，需单独立项；且 pptx 弹窗现在有可见「取消」，ESC 只是冗余出口。
已记入 `docs/DEV-NOTES.md` 的「待办 / 已知语义缺口 → 统一弹层语义（未做）」，**不许留着口头说法**。

---

## 三、门禁证不了什么（所以才有这轮走查）

| 门禁断言（`_check_v3_pptx.js` G7~G10） | 证不了的事 |
| --- | --- |
| G7/G8 源码正则 `const go = await …Notice(…); if (!go) return false;` | 这段代码**真的跑到了**吗、弹窗**真的画出来**了吗、`go` 真的拿到 `null` 吗 —— 源码里有这个字符串，不等于用户点 X 的时候走的就是它 |
| G9 `if (!go) return false;` 恰好 2 处 | 「取消后目录里没有多出文件」这只在活体上能验（涉及 IPC → 主进程 → fs 三层） |
| G10 pptx 弹窗 `cancelText` 不是 null | 那个按钮**真的可见**吗（`rect > 0`、没有 `hidden`）、文案对不对 |
| — | 弹窗里那句「本次有 N 处X（**第Y页** …）」在真机 UI 上**是不是真的第 Y 页**（`where` 修复的端到端复核） |
| — | **整个 office 模块到底挂没挂上**（本轮最大的那个坑就在这里） |

---

## 四、fixture 设计（每一处都为一条断言服务）

| 预置物 | 为什么是它 |
| --- | --- |
| `笔记/季度.md`：`# 季度复盘` + 封面正文 + `## 目标达成`（含 1 张表）+ `## 问题与改进`（含 1 个代码块 / 1 张图 / 1 个 `####` / 2 处行内 marks） | 五类降级**各来一份**，dryRun 清单必然非空（C5a 才有东西可断）；且表格落在**第2页**、其余落在**第3页** —— 弹窗里能直接看到两个不同页码，等于在真机 UI 上顺手复核 `where` 修复 |
| `settings.json` 里**不写** `officeExportHintShown` | docx 那份的一次性告知弹窗才会出现，C6 才验得到「docx 取消也不导出」 |
| `scene: 'office'` / `mode: 'edit'` / `reducedMotion: true` | office 场景能力全开；走查不跟动画赛跑，弹层即时到位 |

---

## 五、C5 逐条实测读数（RUN=4，48/0）

### C5a 点导出 → 清单弹窗出现

| 验项 | 实测值 |
| --- | --- |
| **C5a2** `#modal-mask` 可见 | `classList` 里没有 `hidden`（**不用 `getComputedStyle`**：`hidden` 属性 / 父级 `display:none` / 零高度三种假显示，class + rect 一起看才咬得住） |
| **C5a4** 标题 | `"导出为 PowerPoint"` |
| **C5a5** 动态计数 | 5 条，**每条都带本次计数 + 页码**：`本次有 1 处表格（第2页 · md 表格拍平成文本网格）` / `本次有 1 处代码块（第3页 …）` / `本次有 1 处深层标题（第3页 …）` / `本次有 2 处行内格式（第3页 …）` / `本次有 1 处图片（第3页 …）` |
| **C5a7** 页码真实性 | 同一份清单里**同时**出现「第2页」与「第3页」→ `where` 修复在真机 UI 上成立 |
| **C5a8** pptx 专属静态条目 | 「版式与母版」在，没混进 docx 那份 |
| **C5a9** 取消按钮可见 | `{w:57, h:31, t:"取消", hidden:false}` |
| **C5a11** 只弹窗不写盘 | 目录里 `.pptx` 数 = `[]` |

### C5b 点「取消」→ 什么都不发生

| 验项 | 实测值 |
| --- | --- |
| **C5b2** `exportOffice` 返回值 | `"false"`（promise 真的 settle 成 false，没卡住） |
| **C5b3** 弹窗关闭 | mask 回到 `hidden` |
| **C5b4** 目录 | `[]` —— **零导出** |
| **C5b5** `季度-导出.pptx` | 不存在 |
| **C5b6** toast | `[]`，没有「已导出」 |

### C5c 点遮罩关闭 → 同样零导出

| 验项 | 实测值 |
| --- | --- |
| **C5c4** 返回值 | `"false"` |
| **C5c5** 目录 | `[]` |
| **C5c6** toast | 无「已导出」 |

### C5d ESC

| 验项 | 实测值 |
| --- | --- |
| 读数（**不当成期望**） | `mask 仍可见=true / export 状态=pending` → **ESC 不关闭通用弹窗**（原因见第二节） |
| **C5d3** 安全性质 | 目录 `[]` —— **ESC 之后也没有导出** |
| **C5d4** 返回值 | 不是 `"true"` |

### C5e 点「继续导出」→ 才真的生成

| 验项 | 实测值 |
| --- | --- |
| **C5e3** 确认按钮 | `{w:81, t:"继续导出"}`，可见 |
| **C5e5** 返回值 | `"true"` |
| **C5e6** 产物命名 | `["季度-导出.pptx"]`（原名-导出.pptx，只有这一个） |
| **C5e7** 字节数 | **7005 字节** |
| **C5e8** toast | `已导出 笔记/季度-导出.pptx（PPTX，3 页）` |

### C6 docx 分支（批 5 同款写法，本批一起修）

| 验项 | 实测值 |
| --- | --- |
| **C6a2** docx 一次性告知弹窗 | 出现（`officeExportHintShown` 缺席） |
| **C6a4** 点遮罩后返回值 | `"false"` |
| **C6a5** 目录文件数 | `2 → 2` **不变** |
| **C6a6** toast | 无「已导出」 |

### 收尾

| 验项 | 实测值 |
| --- | --- |
| **Z1** 原 md | 未被回写（首行仍是 `# 季度复盘`，`#### 深层标题一` 仍在）—— 导出是单向的 |
| **Z2** 目录 | `["季度-导出.pptx","季度.md"]` —— 恰好 2 个，没多出临时文件 |

---

## 六、diag 日志的硬证据（不只是探针自说）

```
office 模块已挂载（3 通道：导入/转换/外部打开）
[office] 已导出 笔记/季度.md → 笔记/季度-导出.pptx（pptx，7005 字节，3 页）
```

前半句是 `clipboard` 修复前**从来没有出现过**的（修复前每次都是「挂载失败」）。
两处一起证明：模块真的挂上了、导出真的走到了主进程、落盘真的发生了。

---

## 七、坑表（本轮新增，供后续批次复用）

| # | 坑 | 表现 | 判据 / 修法 |
| --- | --- | --- | --- |
| 1 | **mock 得太好，验不到真接线** | 门禁全绿，真机 `No handler registered` | 凡「主进程把一堆依赖打包成 ctx 传给模块」的挂载方式，必须有一条断言验**注入面每个标识符都有来源**（B8 范式） |
| 2 | **`catch` 里的 diag 会吞掉致命失败** | 模块整块没挂上，UI 只表现为「点了没反应」 | 走查必须翻 `%TEMP%/excerpt-reader-diag.log`，「挂载失败」是最贵的一行 |
| 3 | **`returnByValue` 已还原数组** | `String(array)` 得到 `"a,b"` → `JSON.parse` 抛 `Unexpected end of JSON input` | 页面侧自己 `JSON.stringify`，取值侧统一 `JSON.parse` |
| 4 | **`poll()` 的返回值是布尔不是取到的值** | 直接用它当读数 → 永远拿到 `"true"` | 取值一律再 `ev` 一次（kit 头注释早有这条，仍会踩） |
| 5 | **`cancelText: null` 的弹窗没有可见取消出口** | 用户想反悔只能猜 X/ESC | 有「继续 / 取消」语义的弹窗一律给可见 `cancelText`，别靠隐藏手势 |
| 6 | **通用弹层的 ESC 出口不是全局的** | 以为 ESC 能关，实际只对主题面板和 input 弹层生效 | 断言只钉「ESC 不许导出」这条安全性质，关没关如实读数 |
