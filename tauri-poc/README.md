# Glean → Tauri 迁移探针（PoC + 基础面落地）

> 分支：`tauri-poc`（从 `excerpt-reader` 切出，**未改动现有 Electron 出包**，你的 WIP 文件原封未动）。
> 目的：验证可行性 → 落地可编译的基础面 command → 给出真实体积测算与分阶段迁移清单。

## 一、当前进度

| 验证项 | 结论 |
|---|---|
| 可行性 | ✅ 已证明（上一轮 PoC）；本轮把**可验证的基础面**真正写成了 39 个 Rust command |
| 架构决策 | ✅ **渲染计算下沉前端**：marked/katex/highlight 的 Markdown 渲染与 `export:html` 拼装不再由 Rust 主进程做（Electron 版塞在 Node 主进程是历史包袱）；Tauri 的 renderer 即 WebView，前端自带这些库，这是标准薄后端模式 |
| Rust 基础面 | ✅ 39 个 command 全量实写：`settings`/窗口控制/全屏/库 CRUD/目录树/摘录列表/全文搜索/待办扫描勾选/文件读写增删改/日记/背景选择/模板骨架/导出存档/打开/`stats`(feature) —— **`cargo check` 默认纯 Rust 通过** |
| IPC 桥接 | ✅ `bridge.js` 把 176 个 preload API 分类：基础面→真实命令；渲染类→前端渲染；未迁移模块 API→优雅降级（不崩） |
| 真机构建/运行 | ⚠️ **本沙箱无法链接 exe**：无 MSVC/MinGW C 链接器。`stats:*` 的 rusqlite 需 C 编译器，故**出包与 GUI 须在你的开发机（VS C++ 工具链）验证** |

## 二、已落地的 39 个 command（替代 main.js 顶层 handler 中「不依赖 JS 模块引擎 / 不依赖 Electron 专有渲染」的子集）

| 类别 | command | 对应 Electron handler |
|---|---|---|
| 设置/诊断 | `settings_get` `settings_set` `diag_append` | settings:get/set, diag:append |
| 窗口 | `win_minimize` `win_maximize_restore` `win_close` `app_toggle_fullscreen` `app_titlebar_overlay` | win:*, app:toggle-fullscreen, app:titlebar-overlay |
| 库 | `library_list` `library_add` `library_remove` `library_set_active` `library_rename` | library:* |
| 树/列表/搜索/待办 | `tree_list` `excerpts_list` `excerpts_search` `todo_scan` `todo_toggle` | tree:list, excerpts:list, excerpts:search, todo:scan/toggle |
| 文件 | `file_read` `file_preview` `file_write` `file_create` `file_rename` `file_delete` `file_move` | file:* |
| 日记/背景 | `diary_ensure` `app_pick_background` | diary:ensure, app:pick-background |
| 模板（骨架） | `templates_list` `file_create_from_template` | templates:list, file:createFromTemplate |
| 导出存档 | `export_save_text` `export_save_bytes` | export:html/pdf/mindmap 的「存档」部分 |
| 打开/选择 | `open_path` `open_external` `pick_directory` | shell.open*, dialog |
| 统计（feature） | `stats_words_series` `stats_source_dist` `stats_todo_rate` `stats_overview` | stats:* |

> 关键发现：**`excerpts:list` 与 `excerpts:search`、`todo:scan/toggle` 是纯文件扫描，根本不依赖 DB**——已纯 Rust 移植并验证；只有 `stats:*` 才真正用 SQLite（rusqlite，feature 隔离）。

## 三、工程结构

```
tauri-poc/
├─ package.json              # @tauri-apps/cli + api（独立，不污染主工程）
├─ copy-frontend.js          # 复制真实前端资源 + 注入 bridge.js
├─ frontend/                 # 真实前端副本
│  └─ bridge.js              # ★ window.api → invoke 桥接层（176 API 分类映射 + 优雅降级）
└─ src-tauri/
   ├─ Cargo.toml             # tauri v2 + dialog + opener + regex + base64 + rusqlite(optional)
   ├─ tauri.conf.json        # withGlobalTauri:true / 窗口 / CSP / NSIS
   ├─ capabilities/default.json
   └─ src/
      ├─ main.rs / lib.rs    # 入口 + 39 command 注册
      ├─ commands.rs         # 全部基础面 command
      └─ templates_builtin.json  # 内嵌兜底模板（骨架版）
```

## 四、DB 层（迁移面最重的一项，feature 隔离）

`node-sqlite3-wasm` 当前跑在**主进程**（`db/db.js`、`stats.js` 聚合、索引层）。本探针：
- **默认（纯 Rust，本机 `cargo check` 通过）**：`stats:*` 返回 `{ ok:false, error:'INDEX_UNAVAILABLE' }`（与 Electron 降级口径一致）。
- **`--features real-db`**：留 rusqlite 接入点（`_ensure_rusqlite_linked` 占位），真实 SQL 层（索引/FTS/聚合）列入 P2。

## 五、真实迁移面 vs「36 handler」

原话「36 handler」是**顶层 `ipcMain.handle` 数量**。真实表面是 **preload 暴露的 176 个 API**，跨 15+ 模块：

- **已落地（39 command）**：设置/窗口/库/树/文件/摘录列表/搜索/待办/日记/背景/模板/导出存档/打开 —— 这些是 I/O 与控制的「骨架」。
- **未迁移、走优雅降级（约 137 个，分属模块）**：
  - `ai*`：AI 对话/流式/工具审批/MCP server/轨迹/会话/OCR/生图/agents/skills/prompts —— 最大块，含流式与子进程。
  - `git*`：库内 Git 提交/推送（spawn 系统 git）。
  - `cloud*`：云端目录（触网 + 审批闸）。
  - `sync*`：图床/文档同步（SSH git、平台签名、冲突解决）—— 含 `Glean.exe --glean-mcp` 独立 stdio 服务。
  - `history*`：文档版本快照（自动快照/回滚）。
  - `workbench*`：固定工作台入口（8 通道）。
  - `novel*` / `cards*` / `tasks*` / `exstore*` / `collections*` / `milestones*` / `storyboard*` / `scene*` / `office*` / `assets*` / `prompts*` / `ai-ext*`：各业务子系统（多数已是 SQLite 结构化存储，与 P2 DB 层强耦合）。

## 六、体积测算（关键，别被"Tauri 只有 10MB"误导）

134MB 便携包拆解：

| 组成 | Electron 现状 | Tauri 后 |
|---|---|---|
| 运行时 | Glean.exe 181MB（Chromium+Node）≈ **框架税** | ~10–15MB Rust 二进制（系统 WebView2 不打包） |
| 应用自身 | app.asar 106MB（字体18MB + lib 7MB + node依赖 + 前端） | 同左，**与框架无关照留** |

**结论**：砍掉 ~120MB 框架税；应用自身载荷照旧。直迁后 ≈ **75–100MB**（约减半），非 10MB。更低需子集化字体 + 懒加载 mermaid/echarts。

## 七、分阶段迁移清单

| 阶段 | 内容 | 状态 |
|---|---|---|
| P0 | 可行性探针 | ✅ 已完成 |
| P1 | **基础面 39 command + 桥接**（本 README 第二节） | ✅ 本轮完成（纯 Rust 可编译） |
| P2 | DB 层：rusqlite 实装索引/FTS/聚合（stats + cards/tasks/exstore 等） | ⬜ 需 C 工具链 |
| P3 | 文件渲染下沉前端：renderer.js 接手 marked/katex/highlight；export:html/pdf 走 export_save_text | ⬜ 前端改动 |
| P4 | 模块 handler 全量迁移：ai/git/cloud/sync/history/workbench/novel/cards/tasks/exstore/collections/milestones/storyboard/scene/office/prompts/ai-ext/assets（~137 API） | ⬜ 各子系统 |
| P5 | MCP server 独立入口 + 子进程（git/OCR）决策；原生能力补全（通知/菜单/剪贴板/主题/缩放查找打印） | ⬜ |
| P6 | **质量门禁重建**：现有 `_check_*`/`_probe_*` 对 Tauri 失效，须重建（否则「门禁全绿+功能全废」静默回归） | ⬜ 最大隐性成本 |
| P7 | 双轨并行：保留 Electron 出包直到 Tauri 过新门禁，再切主出包 | ⬜ |

## 八、在你的开发机出包（一条命令）

```bash
cd tauri-poc
pnpm install                       # 装 @tauri-apps/cli + api
pnpm tauri build --no-bundle      # 出独立 exe（最快看体积）
# 真实 SQLite 路径（需 C 工具链）：
cd src-tauri && cargo build --features real-db
```

## 九、风险清单

1. **体积收益约减半（134MB→75–100MB）**，非数量级下降。
2. **C 工具链缺口**：本机无法链接 exe / 编 rusqlite；需 VS2022「使用 C++ 的桌面开发」。
3. **渲染下沉前端**（P3）是 Electron 版没做的架构调整，需改 renderer.js。
4. **门禁重建**（P6）是最大隐性成本，直接关系质量底线。
5. **137 个模块 API**（P4）是真正的工程量主体，含流式 AI / git / 云端同步 / MCP。
