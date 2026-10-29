# Glean → Tauri 迁移可行性探针（PoC）

> 分支：`tauri-poc`（从 `excerpt-reader` v3.5.1 切出，**未改动现有 Electron 出包**）。
> 目的：验证「Electron 改 Tauri 缩包」是否可行，并给出真实体积测算与全量迁移排期。

## 一、本探针证明了什么

| 验证项 | 结论 |
|---|---|
| 本机工具链 | ✅ Rust 1.99.1 已装；✅ WebView2 156.x 已在系统（Tauri v2 复用，不打包） |
| 前端可复用 | ✅ 真实 `renderer.js`(1.5MB) + `styles.css` 等可原样保留，靠 `window.api → invoke` 桥接 shim 接入 Tauri，**渲染层调用点几乎不用改** |
| IPC 映射 | ✅ 36 个 `ipcMain` handler 可一一对应为 Rust `#[command]`；preload 176 个 API 函数靠桥接层 `REAL` 表逐步落地，未移植的走安全兜底不崩 |
| 代表性能力 | ✅ 已实现 4 个真实 command：`settings_get/set`（fs+JSON）、`pick_directory`（dialog 插件）、`open_path/open_external`（shell 插件）、`excerpts_list`（DB，见下） |
| 真机构建/运行 | ⚠️ **本沙箱无法构建**：没有 MSVC `cl.exe`/`link.exe` 也没有 MinGW `gcc`（VS2022 只装了空壳，Windows SDK 在但无 C/C++ 编译器）。`tauri build`/`tauri dev` 需要链接 Windows 可执行文件，本机缺链接器，故**出包与 GUI 真机验证须在你的开发机（有 VS C++ 工具链）执行** |

## 二、工程结构（已落地，build-ready）

```
tauri-poc/
├─ package.json              # @tauri-apps/cli + api（独立，不污染主工程）
├─ copy-frontend.js          # 复制真实前端资源 + 注入 bridge.js（ESM）
├─ frontend/                 # 真实前端副本（renderer.js/styles.css/lib/fonts/node_modules/katex…）
│  └─ bridge.js              # ★ window.api → window.__TAURI__.core.invoke 桥接层
└─ src-tauri/
   ├─ Cargo.toml             # tauri v2 + plugin-dialog + plugin-shell + rusqlite(optional)
   ├─ tauri.conf.json        # withGlobalTauri:true / 窗口 / CSP / NSIS
   ├─ build.rs
   ├─ capabilities/default.json
   ├─ icons/                 # 从主工程 build/ 拷来的 icon.ico/png
   └─ src/
      ├─ main.rs / lib.rs    # 入口 + Builder 装配插件与命令
      └─ commands.rs         # 4 个 command + rusqlite 形态的 excerpts_list（feature 隔离）
```

## 三、DB 操作说明（迁移面最重的一项）

`node-sqlite3-wasm` 当前跑在**主进程**（`db/db.js`、`excerpt-store/index.js`、`tasks/index.js`）。
探针里 `excerpts_list` 用 `feature = "real-db"` 隔离：

- **默认（纯 Rust，本机可 `cargo check`）**：返回桩，证明「FS 支撑的结构化数据命令」模式。
- **`--features real-db`**：走 `rusqlite`（等价于 node-sqlite3-wasm 的 SQL 层），但 bundled 编译需要 **C 工具链**（MSVC/MinGW）。

生产形态二选一：① Rust `rusqlite` 经 command 暴露（推荐，类型安全）；② 把 DB 挪到前端用 WASM + OPFS（浏览器文件系统）。无论哪条，都是**全量迁移里工量最大的单点**。

## 四、真实体积测算（关键，别被"Tauri 只有 10MB"误导）

134MB 便携包拆解：

| 组成 | Electron 现状 | Tauri 后 |
|---|---|---|
| 运行时 | Glean.exe 181MB（Chromium+Node，压缩后占包大头）≈ **框架税** | ~10–15MB Rust 二进制（压缩 ~5MB） |
| WebView2 | 随 Electron 自带 | **系统已装，不打包** |
| 应用自身 | app.asar 106MB（字体18MB + lib 7MB + node依赖 + 前端 + 内容） | 同左，**与框架无关照留** |

**结论**：Tauri 砍掉的是 ~120MB 框架税；应用自身载荷（尤其字体 18MB、echarts/mermaid/codemirror/markmap 7MB、node 依赖）照旧。
直迁后安装包 ≈ **75–100MB**（约减半），**不是 10MB**。若要更低：子集化字体（18MB）、懒加载 mermaid/echarts、去掉主进程专属 node 依赖，可压到 ~50–60MB。

> 测算基准：本探针 `frontend/` 仅复制运行时必需子集 ≈ 29MB（字体18+lib6+katex3+前端代码）；真实 app.asar 106MB 含更多 node_modules 与内容，迁 Tauri 后约等量减少主进程专属部分。

## 五、全量迁移排期（建议）

| 阶段 | 内容 | 工量 | 备注 |
|---|---|---|---|
| P0 | PoC 探针（本分支） | 已完成 | 架构验证 + 体积测算 |
| P1 | 全量 IPC 移植：176 函数 / 36 handler → Rust command，逐步补全桥接 `REAL` 表 | 大 | 前端调用点不动 |
| P2 | DB 层：node-sqlite3-wasm → rusqlite / OPFS | **最大单项** | 需 C 工具链 |
| P3 | 子进程/外部服务：AI 的 MCP 子进程自检、git 同步 spawn、独立 `Glean.exe --glean-mcp` stdio 服务 | 中 | 需单独决策 MCP server 落地方式 |
| P4 | 原生能力补全：Notification/Menu/clipboard/safeStorage/nativeTheme/webContents(缩放/查找/打印/DevTools) | 中 | Tauri 各有对应 API/插件 |
| P5 | 构建链：Tauri+NSIS/便携、CSP 收敛（去 unsafe-inline）、单实例/协议/自动更新 | 中 | |
| P6 | **质量门禁重建**：现有 `_check_*`(静态)+`_probe_*`(Electron CDP 探针) 对 Tauri 失效，须重建为 Tauri 对应门禁 | **隐性大成本** | 否则按团队自身教训「门禁全绿+功能全废」会静默回归 |
| P7 | 双轨并行：保留 Electron 出包直到 Tauri 全量过新门禁，再切主出包 | — | 风险兜底 |

## 六、在你的开发机出包（一条命令）

```bash
cd tauri-poc
pnpm install                 # 装 @tauri-apps/cli + api
pnpm tauri build --no-bundle # 出独立 exe（最快看体积）；或
pnpm tauri build             # 出 NSIS 安装包
# 真实 SQLite 路径：在 src-tauri 下
cargo build --features real-db
```

## 七、风险清单

1. **体积收益有限**：约减半（134MB→75–100MB），非数量级下降——因为应用自身载荷占大头。
2. **C 工具链缺口**：本机无法构建/运行；需 VS2022「使用 C++ 的桌面开发」工作负载或 MinGW。
3. **门禁重建**是最大隐性成本，且直接关系你们的质量底线。
4. **MCP server / git 同步 / AI 子进程**需逐个决策落地方式。

---
下一步建议：确认排期后，从 P1（全量 IPC 移植）开工，并保持 Electron 双轨出包直到 P6 门禁重建完成。
