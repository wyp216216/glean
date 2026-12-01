# Tauri 2 平移可行性调研 — Glean·拾穗（excerpt-reader）v2.6.0

> 调研日期：2026-09-21　|　发起：若云老师「平移使用 TAURI 框架可行吗？」
> 调研分工：**前端域 = 前端小王**（渲染层平移面）｜**后端/系统集成域 = 后端老陈**（主进程能力映射）｜**汇编与裁决 = 主理人产品小鹿**
> 方式：成员实读项目代码 + 抽查 Tauri 2 官方文档/源码核实；**未改动任何代码**
> 结论状态：**可行性已判定；是否立项待若云老师拍板**

---

## 一、结论先行

**「渲染层能平移」成立；「整个项目平移」这个说法不成立——它是「前端平迁 + 后端换实现 + 交付验证链重建」三件事。**

| 问题 | 结论 |
|---|---|
| 界面（renderer.js 5,694 行 / styles.css 2,316 行）能不能搬？ | ✅ **能，且能力面几乎零损失**（WebView2 = Chromium 内核，View Transitions / color-mix / keyframes 全在支持范围；代码自带特性检测兜底），**约 13 人日（区间 10-19）** |
| 整个项目能不能「平移」？ | ❌ **不是平移**。主进程 4,256 行 Node 逻辑（main.js 1,327 + sync 2,578 + mcp-server 351）在 Tauri 侧**没有等价物**，要么 Node sidecar 化（代码几乎零改但带体积），要么 Rust 重写（语义回归风险高） |
| 真正的分水岭是什么？ | **云同步（sync/）+ MCP/CLI 能不能保住**。保不住 = Tauri 版是「纯本地精简版」，功能降级；要保住 = 必须接受一个 40~90MB 的 Node sidecar |
| 体积收益真的存在吗？ | **有前提**：若用户机器已有 WebView2（Win10 1803+/Win11 普遍有）→ 单个 exe 约 25-30MB，比现在 129MB / 115 文件降约 75%；**若要求「任何 Win x64 拷过去即用」→ 需内嵌固定运行时 +180MB，叠加 sidecar 后总包 250MB+，反而比现在大** |
| 工作量量级？ | 现实档 **≈84 人日（约 4 人月）**：前端 13 + 后端与同步 55 + 962 条断言移植 16（单列，最易低估） |
| 能不能在 Windows 上打 mac 包？ | ❌ **不能**。`.app`/`.dmg` 只能在 macOS 上创建（依赖 `hdiutil`/`codesign`/`notarytool`），交叉编译至今不通；Electron 同样如此。要出 mac 版须走 mac CI，并增 **3-5 人日 + $99/年**（见 §十一） |

**给若云老师的一句话**：前端那一半值得搬（收益真实、风险低、还白得一个热重载 dev server）；后端那一半要花的力气比界面大 2~3 倍，而最大的那个收益（体积）恰恰取决于用户的机器有没有 WebView2——**建议先花 3-4 人日做一次「只跑前端」的技术验证，拿到硬结论再决定要不要投后面的 70 人日（后端 55 + 验证 16）**。

---

## 二、两域结论对照

| 维度 | 前端小王（渲染层） | 后端老陈（主进程） | 主理人裁决 |
|---|---|---|---|
| 可行性 | 渲染层可行、低风险 | 无硬阻断，但性价比存疑 | **一致：前端可行，后端是重写级投入** |
| 同步引擎 | 判定「等于从零重写」，列为 R1 成败项 | 给出务实解：**Node sidecar**（实测依赖全纯 JS） | **采纳老陈方案**：sidecar 优先。理由是「sync/ 181 条断言基线可保」＞「Rust 重写的语义回归风险」；Rust 重写仅作为「决心脱离 JS 生态」的战略选项 |
| 体积 | 前端资产 19.7MB（字体 18.3MB 是大头）→ exe 25-30MB | 若保「任何机器即用」需 fixedRuntime +180MB | **统一口径（条件式）**：`25-30MB（依赖系统 WebView2）` / `250MB+（自包含 + sidecar）`——两者都对，取决于卖点取舍 |
| 凭据存储 | 建议 keyring 类方案，别踩 stronghold 弃用坑 | 推荐 **Rust 直连 DPAPI**（与现有 safeStorage 同源，旧密文可原地解密） | **采纳老陈 A 方案**（DPAPI），keyring 作为备选 |
| 渲染职责 | 提出**渲染权前移**（marked/hljs 搬回渲染层） | — | **采纳**：避免 Rust 重写 markdown 造成阅读/预览/导出 HTML/PDF **四链路视觉漂移** |
| 下一步建议 | 3-4 人日「只跑前端」spike | 同步子系统单独立项评估 | **合并采纳**（见 §七） |

---

## 三、能力映射总表（Electron → Tauri 2）

标注：✅ 直接映射 ｜ 🔧 需改代码/配置但机械 ｜ ⚠ 需自建或行为有差异 ｜ ❌ 无等价能力

| 能力 | 现状位置 | Tauri 2 替代 | 判定 |
|---|---|---|---|
| `ipcMain.handle` ×41（main 27 + sync 14） | main.js:438-1308 / sync/index.js:92-436 | `#[tauri::command]` + `invoke` | ✅ 可 1:1 映射（**但必须守 `ok` 契约**，见 R2） |
| `preload.js` contextBridge（44 方法） | preload.js:1-80 | shim 适配层包住 `@tauri-apps/api` | 🔧 80 行，renderer 近零改动（覆盖 44/47） |
| `window.api` 调用点 ×61 | renderer.js 全文 | 同上 | ✅ shim 可覆盖 |
| 事件推送 ×4（excerpts:changed / notice / open-rel / fullscreen） | main.js:1139 等 | `listen` 一对一；**fullscreen 需 `onResized`+`isFullscreen()` 推导** | ⚠ 3 个一对一，1 个需推导（须实测 OS 全屏能否被 resized 捕获） |
| `safeStorage`（DPAPI）×33 | vault.js:45/92 等 | Rust `windows-dpapi`（Scope::User）**直连同一 OS API** | ⚠ 需自建，**强度持平，旧密文可原地解密** |
| `dialog` ×5 | main.js:503/576/1019… | `tauri-plugin-dialog` | ✅ |
| `app.getPath` ×9 | main.js:23/222/231… | `@tauri-apps/api/path` | ✅ + 需一次性迁移 `Roaming\Glean` |
| `nativeTheme` ×2 | main.js:433 | `getCurrentWindow().theme()` / CSS 媒体查询 | ✅ |
| `BrowserWindow` + `titleBarOverlay` + `env(titlebar-area-*)` | main.js:1171-1188；styles.css:634 | ❌ **无等价** → `decorations:false` + 自绘 3 钮；`env()` 静默退化为 14px | ❌ 需改写；**Win11 Snap Layout 会丢**（需第三方插件补） |
| `-webkit-app-region: drag` ×7 | styles.css:630/1101/1119/2039/2296 | `data-tauri-drag-region` 属性（**不继承子元素**） | 🔧 必须改写 |
| **HTML5 拖放（目录树移动）** | renderer.js:1885-1932 | 必须 `dragDropEnabled:false`（Windows 上原生 OLE 会劫持） | ⚠ 一行配置，**不改就是功能坏** |
| **`printToPDF`（PDF 导出）** | main.js:1086-1092 | ❌ **无此 API** → 需 WebView2 PrintToPdf COM 通道（或插件） | ❌ 功能缺口，2-4 人日 |
| `shell.trashItem` | main.js:944/1306 | crate `trash` 自实现 | ⚠ 需自建（小） |
| `fs.watch({recursive})` | main.js:1153 | Rust `notify` crate | ⚠ 需自建（小） |
| `shell.openExternal` | 少量 | `tauri-plugin-opener` | ✅ |
| `before-input-event`（拦 F11） | main.js:1195-1201 | ❌ 无 → 移到渲染层 keydown 分发器 | ⚠ 不改则 F11 完全失效 |
| `child_process.spawn('git')`（SSH）×17 | gitcli.js:31/543-589 | `tauri-plugin-shell` 或 sidecar 内 spawn | ⚠ **env 被清空的坑**（见 §四·⑤） |
| `isomorphic-git` + http/node | git-engine.js:12-13 | sidecar 方案原样保留 | 🔴 **最大疑点**（§五） |
| `ELECTRON_RUN_AS_NODE`（CLI/MCP 复用 exe） | main.js:211/1259-1275 | ❌ 无等价 → sidecar | ❌ 必须 sidecar |
| `marked` + `highlight.js`（主进程渲染） | main.js:767/771,764-816 | **搬到渲染层**（lib/ 本地 `<script>`） | 🔧 2 人日，**四链路保真** |
| `localStorage`（悬浮球位置） | renderer.js:5131/5136 | 可用，但 origin 从 `file://` 变 `http://tauri.localhost` | ⚠ 老用户一次性丢失 |
| CSP meta | index.html:5 | 改在 `tauri.conf.json` 下发 | ⚠ **缺 `connect-src` 会拦死 IPC**（§四·②） |
| 单实例锁 | main.js:217 | `tauri-plugin-single-instance` | ✅ |
| 字体 / markmap 本地库 | fonts/ 18.3MB、lib/ 1.0MB | `frontendDist` 嵌入 + 同源相对路径 | ✅ 直接可用 |

---

## 四、五个关键发现（两份报告互相印证的硬事实）

**① 依赖链实测：sidecar 方案前提成立。** 全项目 `node_modules` 只有 1 个 `.node` 原生模块（`@img/sharp-win32-x64`），且是 **devDependency**（仅造图标用）；isomorphic-git 1.42.2 及其 11 个依赖**全部纯 JS**，`sync/*.js` **无一处 `require('electron')`**。→ 整块同步引擎 + MCP/CLI 可直接 `bun build --compile` 打成单 exe sidecar，**代码近乎零改**（老陈）。

**② CSP meta 缺 `connect-src` 会在 Tauri 下拦死全部 IPC。** `index.html:5` 现有 CSP 回落到 `default-src 'self'`，而 Tauri IPC 走 `ipc:` / `http://ipc.localhost`。这条在 Electron 下无害，换框架即致命（小王实锤）。**必须删 meta 改 config 下发**：
`connect-src 'self' ipc: http://ipc.localhost`。

**③ HTML5 拖放与 Tauri 原生拖放不可共存（Windows）。** `dragDropEnabled` 默认 `true` 时，原生 OLE drop target 会在 WebView2 之前吃掉事件——`dragstart` 照常触发、`dragover`/`drop` 永不到达、光标变 🚫，目录树拖拽移动**静默失效**（小王实锤，官方字段说明确认）。

**④ 静默劣化点清单（不报错，只「不工作/不好看」）——最容易被漏测：**
- `env(titlebar-area-*)` 退化成 14px → 窗口钮压内容；
- `-webkit-app-region` 在 WebView2 部分生效 → 拖拽区行为诡异（仅特定输入法/触摸暴露）；
- F11 失效（按钮仍可用，易误判通过）；
- Tauri capabilities 是 **default-deny**：27 个 handler + 各插件权限**漏写一项 = 功能不响应且不报错**；
- `tauri-plugin-shell` 的 `Command` **默认清空子进程环境变量**（源码 `env_clear()`）→ **SSH 同步会静默失效**（`SSH_AUTH_SOCK`/`PATH`/`GIT_SSH` 全丢）。

**⑤ 体积账必须条件式表述**（两位成员口径统一后的结论）：

| 形态 | 组成 | 预估体积 | 代价 |
|---|---|---|---|
| 依赖系统 WebView2 | exe（Rust 壳 5-8MB + 前端资产 19.7MB） | **≈25-30MB / 1 文件** | 机器需 Win10 1803+ 且有 WebView2；LTSC/Server/精简版可能缺 |
| 自包含（保「任何机器即用」） | + fixedRuntime | **+180MB** | 体积优势基本归零 |
| 保同步/MCP | + Node sidecar | **+40~90MB** | Tauri 体积红利被吃掉大半 |

---

## 五、同步引擎：三条路的取舍（本调研的核心决策点）

| 方案 | 工作量 | 风险 | 裁决 |
|---|---|---|---|
| A. 搬到渲染层（Tauri fs/http 插件适配 isomorphic-git） | 中 | ❌ **性能不可行**：git 单次操作上万次小文件读写，每次经 IPC 往返 → 秒级变分钟级 | **否决** |
| B. Rust 侧用 git2/gix 重写 | 15-25 人日 | 🔴 需对齐 **181 条 sync 断言** + 三层合并防线 + 双认证路由 + 401/过期语义 + diff3 冲突标记格式，**没有一条能靠「看起来一样」通过验收** | **仅作战略选项**（决心脱离 JS 生态时） |
| **C. 整块做成 Node sidecar（推荐）** | **13 人日**（外部窗口 8-20） | ✅ 代码近乎零改；`sync/*.js` 无 Electron 依赖；SSH 的 17 处 `spawnGit` 一字不改；**CLI/MCP 顺带一起解决**（shim 改为直调 sidecar exe） | **采纳**。桥接：`externalBin` + `shell:allow-execute` + stdio JSON-RPC；sidecar 命名须带 target triple（`glean-sync-x86_64-pc-windows-msvc.exe`） |

**凭据安全（老陈深挖）**：`safeStorage` 在 Windows 底层就是 DPAPI，Tauri 侧 **Rust 直连 DPAPI**（同 API）可完全等价，且旧 `sync-config.json` 密文**同机同用户可原地解密**，无需用户重贴 Token；`tauri-plugin-stronghold` 已被官方标记 **v3 弃用移除且非 OS keychain 方案**，不要选。

---

## 六、工作量汇总（两域合并）

| 工作包 | 乐观 | 现实 | 悲观 | 域 |
|---|---|---|---|---|
| IPC 适配层（shim，44 方法 + 4 事件） | 1 | 1.5 | 2 | 前端 |
| 窗口外壳重写（拖拽区 / 标题栏安全区 / 自绘 3 钮 / Snap Layout） | 1.5 | 2 | 3 | 前端 |
| 渲染权前移（marked + hljs 进渲染层，删 previewFile，搬 EXPORT_CSS） | 1.5 | 2 | 3 | 前端 |
| CSP 改造（删 meta + dev/prod 两套 + IPC 通路验证） | 0.5 | 0.5 | 1 | 前端 |
| 拖放配置 + 回归（4 类拖拽路径） | 0.5 | 0.5 | 0.5 | 前端 |
| 静态资产隔离 + `frontendDist` 打通 | 1 | 1 | 2 | 前端 |
| 差异点逐项回归（F11/全屏/剪贴板/localStorage/控制钮） | 1.5 | 2 | 3 | 前端 |
| 前端自测与提测门槛（主题×模式抽样、动效、折叠态、大载荷） | 2 | 3 | 4 | 前端 |
| **前端小计** | **10** | **13** | **19** | |
| 工程脚手架 + 窗口/主题/单实例/托盘 | 6 | 9 | 14 | 后端 |
| 27 条主进程 IPC → Rust command（fs/CRUD/search/trash/dialog/export） | 8 | 12 | 18 | 后端 |
| PDF 导出替代通道（无 printToPDF） | 2 | 4 | 8 | 后端 |
| **同步引擎 sidecar 化**（打包 + stdio 桥 + externalBin + 14 命令） | 8 | 13 | 20 | 后端 |
| 凭据层（Rust DPAPI + 1004/1005 语义 + 旧密文迁移） | 2 | 4 | 7 | 后端 |
| CLI/MCP sidecar 通道 + shim 重写 | 3 | 5 | 8 | 后端 |
| 分发（NSIS + WebView2 运行时策略 + 便携 zip + md5 链） | 5 | 8 | 12 | 后端 |
| **962 条断言移植 + 回归 + 修 bug 缓冲** | 8 | **16** | 28 | 验证 |
| **合计** | **≈52** | **≈84** | **≈134** | |

> 口径说明：老陈表内「前端基本不动」的 13 人日与小王实测的 13 人日**一致**；合并后现实档 **≈84 人日**（= 前端 13 + 后端与同步 55 + 断言移植 16，单列不并进「测试」一行）。**约 4 人月级投入**。上表「合计」行按明细加总校正（原稿 86/139 为四舍五入前的随手值）。
> **未含**：macOS 分发链（若需出 mac 版，+3-5 人日 + Apple 开发者年费 $99，见 §十一）。

---

## 七、建议的下一步（低风险、高信息量）

**方案：先做 3-4 人日「只跑前端」技术验证（spike），不碰后端。** 小王提议，主理人采纳并补验收口径：

1. 把 `index.html / styles.css / renderer.js / fonts/ / lib/` 原样塞进 `frontendDist` 干净目录（隔离 `node_modules`）；
2. 配置：`dragDropEnabled:false`、删 `index.html:5` 的 meta CSP、`#topbar` 加 `data-tauri-drag-region`、`app/` 内新增 shim（全部方法返回 mock 数据）；
3. **验收硬指标**：18 套主题全切 + 主题圆形扩散动效正常 + 脑图渲染成功 + 目录树拖拽移动生效 + F11 可用；
4. **同时做 2 个 spike 实测**（没有公开基准，必须自己量）：`pickBackground`（数 MB dataURL）与 `exportMindmap`（2x PNG base64）的大载荷 IPC 往返耗时与内存峰值；不行就走字节 IPC / `Channel` 分块。

**跑得起来 → 前端判断成立，再决定要不要投后端 60+ 人日；跑不起来 → 后面所有估算作废。** 成本极低、结论极硬。

**决策提醒（主理人）**：本项目是离线 Markdown 工具，129MB 并非致命量级——**不要为了体积而承担一次后端重写**。真正该问的是：「WebView2 依赖 + sidecar 体积，换来的 25MB 单文件，值不值 4 人月和一批功能回退风险？」

---

## 八、风险清单（合并去重，Top 6）

| ID | 风险 | 严重度 | 缓解 |
|---|---|---|---|
| R1 | **同步/MCP 在 Rust 侧无等价物**（成败项） | 🔴 | 走 sidecar（§五 C）；若放弃则明确「纯本地精简版」定位 |
| R2 | **capabilities 漏项静默失效 + `Err` 语义不兼容** | 🔴 | handler↔权限逐项对表 checklist；契约强制「命令返回带 `ok` 结构体，禁止用 `Err` 表达业务失败」（现有 45 处 `return{ok:false}` + 41 处 `res.ok` 判断依赖此约定） |
| R3 | **静默劣化四件套**（`env()` / drag / F11 / shell-env） | 🟠 | 写成提测清单显式条目，逐条截图取证 |
| R4 | WebView2 系统依赖 vs「解压即用」卖点冲突 | 🟠 | 拍板取舍：接受前提 or +180MB 固定运行时 |
| R5 | CSP 缺 `connect-src` 拦死 IPC / `frontendDist` 误含 node_modules | 🟠 | 删 meta 改 config；隔离干净 `app/` 目录 |
| R6 | markdown 渲染若留 Rust → 四链路视觉漂移 | 🟠 | 采纳「渲染权前移」，此风险归零 |

---

## 九、经验回写（两成员合并，供沉淀清单引用）

**新坑**：`tauri-plugin-shell` 默认清空子进程 env（SSH 同步静默失效）｜`stronghold` 已被官方标记 v3 弃用且非 OS keychain｜CSP 缺 `connect-src` 拦死 IPC｜`env(titlebar-area-*)` 静默退化｜`dragDropEnabled` 劫持 HTML5 DnD｜`frontendDist` 禁含 `node_modules`｜capabilities default-deny 静默失效｜Tauri 无 `printToPDF`/`before-input-event`/`fullscreen-changed`。
**新模式**：① **electron-to-tauri shim**（`call(cmd,keys)` 位置→命名收敛 + 4 类事件映射 + 三条 Rust 侧反向契约）；② **纯 JS 引擎 → Node sidecar 保留**（判据三步：`.node` 计数为 0 → 无 `require('electron')` → `bun --compile` + `externalBin`）；③ **渲染权前移**（主进程渲染整体搬回渲染层，Rust 只做字节级 IO）。
**规范缺项**：前端 21 份文档无「桌面端容器选型」章；`05` 缺桌面壳接入方案；项目工厂模板表无桌面端形态（`electron-shell` 仅覆盖 vue3）；团队缺《容器能力差异核对表》工件模板。

---

## 十、数据来源与未核实项

| 数据 | 来源 |
|---|---|
| 行数 / 依赖 / API 计数（41 IPC、33 safeStorage、61 调用点、17 spawnGit 等） | 两成员实读源码 + 行号标注；主理人交叉复核 `grep/wc -l` |
| `.node` 原生模块实测 = 1（devDependency sharp） | 老陈实测 `find node_modules -name "*.node"` |
| 字体实际 3 个文件 / 18.3MB（非任务书所述 4 个） | 小王实测文件字节数，**以实测为准** |
| Tauri 2 能力（插件矩阵、sidecar、stronghold 弃用、WebView2 引导模式、体积） | 官方文档/源码 + 成员 WebSearch 核实（三方博客数字互相矛盾，未采信） |
| ❌ **未核实项** | ① 大载荷 IPC 真实性能（无公开基准，**spike 必测**）；② OS 侧全屏变化能否被 `onResized` 捕获（**spike 必测**）；③ Win11 Snap Layout 第三方插件成熟度；④ 本项目在 Tauri 下的实际二进制体积（估算 25-30MB，未实测） |
| ⚠ 项目环境 | **本项目无 git 仓库**，Tauri 迁移缺失版本管理回滚底座——若决定迁移，**先 `git init` 是本报告的隐含前置条件** |

---

## 十一、补充问答：Tauri 能在 Windows 上打 mac 的包吗？

> 追加日期：2026-09-21（若云老师追问）｜来源：Tauri 官方 macOS Bundle 文档 + electron-builder 实测口径

**结论：不能，而且不是配置问题，是平台工具链的硬边界。** Tauri 官方文档原话——`.app` 和 `.dmg` 捆绑文件**只能在 macOS 上创建，交叉编译还不能工作**。

### 卡在哪一环

| 构建环节 | 依赖 | 能否在 Windows 完成 |
|---|---|---|
| 编译 Rust 二进制（`cargo build --target aarch64-apple-darwin`） | rustup target（需先 `rustup target add`） | ✅ 可交叉编译出 Mach-O 二进制 |
| 打成 `.app` / `.dmg` | `hdiutil`（磁盘映像）、`xcrun` | ❌ **macOS 专属，Windows 无对应物** |
| 代码签名 + 公证 | `codesign`、`notarytool` | ❌ 需 macOS + Apple 开发者账号 |

**为什么 osxcross / cargo-zigbuild 这类交叉编译变通也不行**：它们能编出二进制，但 Tauri 的 bundle 阶段仍要调 `hdiutil` 等 macOS 工具，产物停在「一个裸可执行文件」——**打不出可分发的 `.app`/`.dmg`，也签不了名**。所以「在 Windows 上产出一条 mac 能装的包」这条路不通。

### 与 Electron 现状对照（关键：这不是 Tauri 带来的额外损失）

electron-builder 在 Windows 上打 mac 包**同样不行**——缺 Apple SDK 与 Xcode 工具，会直接报 `dmg-license` 类错误，社区答案是「不能，需要 macOS 主机」。唯一细微差别是 Electron 生态有 wine 系镜像做实验性尝试，而 Tauri 是官方直接判否。

→ **两条框架都需要一台 mac 或 mac CI**。若云老师现在用 Electron 出不了 mac 包，换 Tauri 也出不了，这一点上二者持平。

### 可行路径

| 路径 | 成本 | 适用场景 |
|---|---|---|
| **GitHub Actions `macos-latest` runner** + `tauri-apps/tauri-action`（官方推荐） | public 仓库免费；private 仓库按 mac runner 倍率计费（约为 Linux runner 的 10 倍） | 标准解，发版自动化 |
| 租云 mac（MacinCloud / MacStadium 等） | 按小时计费 | 低频发版 |
| 自备 mac mini | 一次性硬件投入 | 长期维护、需本地调 mac 特有行为 |

### 容易被漏的一笔成本：Apple Developer Program $99/年

macOS 上**未签名、未公证**的 app，用户首次打开会看到「已损坏，无法打开」，需要右键→打开或手动 `xattr -d com.apple.quarantine` 绕过——不可接受。所以 Developer ID 签名 + `notarytool` 公证是分发前提。本项目 Windows 侧目前是免签名便携版，还没体会过这一层。

### 对本项目的影响

1. **若 Tauri 平移立项且要出 mac 版** → §六 工作量表**需增列「mac 分发链」一条**（CI 工作流 + 签名公证配置 + 首次启动引导 + 便携 `.app` zip），估 **3-5 人日**，另加 **$99/年**。**本报告此前的 ≈86 人日未包含此项。**
2. **好消息**：mac 侧可以复刻现有「便携免安装」形态——`.app` bundle 直接压 zip 分发即可，**不必打 dmg**，于是绕开 `hdiutil` 那一环（签名公证仍省不了）。
3. **若只做 Windows 版（现状）**：此约束不产生任何成本，可忽略。
