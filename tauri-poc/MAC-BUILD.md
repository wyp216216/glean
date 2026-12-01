# macOS 打包与验收（v3.51.0 起）

> 这份是给「帮忙在 mac 上打包的人」看的。Windows 侧的 NSIS 流程不受影响，仍走
> `pnpm build:installer`。
>
> **v3.51.0 修的是 Rust 代码与打包配置，所以必须重新拉代码、重新编，不能只换前端文件。**

## 一、这台 mac 需要什么

| 依赖 | 检查命令 | 说明 |
| --- | --- | --- |
| Xcode 命令行工具 | `xcode-select -p` | 没装就 `xcode-select --install`（编译 objc 桥接必需） |
| Rust | `rustc -V` | 没装：`curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs \| sh` |
| Node | `node -v` | 18 以上 |
| pnpm | `pnpm -v` | 没装：`npm i -g pnpm` |

Intel 与 Apple Silicon 都能编；要一个包两种机器都能跑，加 `--target universal-apple-darwin`
（需要先 `rustup target add aarch64-apple-darwin x86_64-apple-darwin`）。

## 二、打包（在仓库根目录执行）

```bash
# 1. 前端同步进 Tauri 工程（★ 最容易漏的一步：不跑这条，打出来的还是旧界面/旧逻辑）
node tauri-poc/copy-frontend.js

# 2. 装依赖（只需第一次 / 依赖变了才需要）
pnpm --dir tauri-poc install

# 3. 出包（targets 已是 "all"，会产出 .app + .dmg）
pnpm --dir tauri-poc build:mac
```

产物：

```
tauri-poc/src-tauri/target/release/bundle/macos/Glean.app
tauri-poc/src-tauri/target/release/bundle/dmg/Glean_3.51.0_aarch64.dmg
```

> 想直接跑起来看效果（不打包）：`pnpm --dir tauri-poc build`（`--no-bundle`，出裸可执行文件）。

## 三、拿到 .app 后第一次打开

未签名 / 未公证的包，从 dmg 或压缩包解开后会被 Gatekeeper 打上 quarantine 标记，
双击可能提示「已损坏」或「无法验证开发者」。这不是包坏了，去掉标记即可：

```bash
xattr -dr com.apple.quarantine /Applications/Glean.app
open /Applications/Glean.app
```

（如果是从 dmg 里直接拖进去的，先拖到「应用程序」再执行上面这条。）

## 四、验收：加库这条路必须走通

1. 打开应用 → 左上角库下拉 → 「＋ 新建库…」→ 填个名字 → 能建、能进。（这条不弹系统选择器，
   先确认基础链路是通的。）
2. 再点工具栏的「＋库」按钮 → 系统弹出选择文件夹 → 选一个放了几篇 `.md` 的目录 →
   左侧树里应立刻出现那些文件。
3. 若第 2 步失败：现在会弹一条 toast 写明原因（v3.51.0 改的），把 toast 原文抄下来。

### 如果库加进去了但树是空的

那是 macOS 的 TCC 保护，不是程序读不到路径。处理：

**系统设置 → 隐私与安全性 → 文件与文件夹 → Glean**，把「文稿 / 桌面 / 下载」勾上；
外接硬盘另外去 **「完全磁盘访问权限」** 里加一次 Glean。

v3.51.0 已经在 `src-tauri/Info.plist` 里写了五条用途说明（文稿 / 桌面 / 下载 / 外接卷 / 网络卷），
系统才会弹授权框。如果这个文件丢了或被覆盖，表现就退回「不弹框、读成空」。

## 五、这次到底改了什么（给排障用）

| 问题 | 原因 | 修法 |
| --- | --- | --- |
| 点「＋库」没反应 | 同步 Tauri 命令跑在主线程 + `blocking_pick_folder` → macOS 的 NSOpenPanel 需要主线程 runloop，主线程却卡在 `rx.recv()` | 六个会弹框的命令改 `async fn`，弹框统一走 `spawn_blocking` 收口（`dialog_pick_folder` / `dialog_pick_file` / `dialog_save_file`） |
| 选背景图 / 导出 / 选目录 / 工作台选目录 也会卡 | 同一个毛病，只是没人报到 | 一并改完 |
| mac 上打不出包 | `bundle.targets` 只写了 `["nsis"]` | 改 `"all"`，并补 `icons/icon.icns` |
| 库登记了但一篇都扫不到 | 缺 TCC 用法说明，系统不弹授权框 | 新增 `src-tauri/Info.plist` 五条说明 + `macOS.minimumSystemVersion: 10.15` |
| 失败时毫无提示 | 前端 `if (!res.ok) return;` 吞掉所有错误 | 分成「取消静默 / 有 error 照实说 / 抛异常照实说」三路 |

## 六、还没做的（先知道，别当 bug 报）

- **没有签名与公证**：所以每台新机器第一次都要 `xattr -dr`。要彻底解决需要 Apple 开发者账号
  （Developer ID + notarytool），属于发布流程，不在本轮。
- **双击 `.md` 用 Glean 打开**：macOS 走的是 Apple Event（`application:openFile:`），
  `single-instance` 插件只处理命令行 argv，所以 mac 上这条暂时不通（Windows 上正常）。
- **快捷键**：`Cmd` 系已支持（主流程走 `ctrlKey || metaKey`）；表格里的个别 `Ctrl+Alt` 组合
  在 mac 上要按 `Ctrl+Option`，不是 `Cmd`。
