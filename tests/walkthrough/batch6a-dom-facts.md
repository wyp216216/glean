# 批 6a CDP 真机走查 · DOM 事实记录

- 分支：`v3.0/batch6a-card-core`　探针：`_probe_b6a_walkthrough.js`　启动器：`_launch_b6a.sh`
- 运行配方：`RUN=2 bash _launch_b6a.sh 1`（建 fixture + 起 app + 走查步 1-6/8/9）
  → `RUN=2 bash _launch_b6a.sh 2`（同一 profile 真杀进程再起 + 验步 7 重启恢复）
- 隔离：`--user-data-dir=/d/tmp/b6a-walk-2`，库 fixture `/d/tmp/b6a-lib-2`，端口 9341
- 结果：**phase1 43 / 0**，**phase2 6 / 0**，合计 **49 条断言全绿**
- 可见性判据一律 `getBoundingClientRect()`（`display:none` 下 `getComputedStyle` 不返回 `'none'`，按 display 判会把隐藏面板判成可见）

## fixture 设计（四态各一）

| 文件 | 大纲里的状态 | 期望态 |
|---|---|---|
| `第1卷-少年游/001-楔子.md`（内容：`# 楔子\n\n用户自己写的楔子，不许动。`） | `## 楔子 → [[001-楔子]]` | **built** |
| （无文件） | `## 入山` | **planned** |
| （无文件） | `## 出山 → [[003-出山]]` | **missing ⚠** |
| `第1卷-少年游/009-外传.md` | 大纲里没提 | **unlisted** |

不建「设定」目录：让卡片墙走「设定册为空 → 回落全库文档」这条口径，步 6 的数量才可逐一对齐。

## 九步逐条结论

| 步 | 断言 | DOM / 磁盘事实 |
|---|---|---|
| 1 库 + 场景 | 步1-1~1-5 全过 | `activeLibId=lib-b6a`；`libraries[0].scene=write`；`effectiveLibSceneKey()=write`；rail 胶囊文本 `创作` |
| 2 大纲可见 | 步2-1~2-3 全过 | `#outline-pane` rect **263×927**；`view='outline'`；大纲行 4 行 |
| 3 其它隐形 | 步3 全过 | `#tree` / `#list` / `#todo-pane` / `#cardwall-pane` rect 均 **0×0** |
| 4 四态 | 步4-1~4-5 全过 | DOM 态清单 `["built","planned","missing","unlisted"]`；面板文本含 `⚠` |
| 5 落成 | 步5-1~5-10 全过 | 真建 `002-入山.md` / `003-出山.md`；`001-楔子.md` **逐字节未变**；写回后 `## 入山 → [[002-入山]]`，三个标记各一；toast `已落成 2 章，跳过 1 章（已存在，未覆盖）`；落成后 planned/missing 行 0 |
| 6 卡片墙 | 步6-1~6-4 全过 | `#cardwall-pane` rect **263×927**；`dom=6 / expect=6 / allMd=6`（设定册为空 → 回落全库口径）；标题 `001-楔子 / 002-入山 / 003-出山 / 009-外传 / 大纲 / 作品` |
| 7 重启恢复 | 步7-1~7-5 全过 | 磁盘 `sidebarView=cardwall`；重启后 `view=cardwall`（**未被打回 tree**）；cardwall rect 263×927，`#tree` 0×0 |
| 8 场景跟随 | 步8-1~8-3 全过 | `applyScene('office')` → `view=list`；`applyScene('write')` → `view=outline`，且面板 rect 仍 > 0 |
| 9 officeOn=false | 步9-1~9-7 全过 | `isOfficeEnabled=false`；命令面板四项 visible 全 `false`，面板实渲染 44 条里**零 office 条目**；`showCtxMenu` 真实构建出目录菜单 `新建文档新建文件夹重命名`（**不生成**，不是灰显；非 office 条目照常出现作对照） |

## 一次失败运行的如实记录（不是产品缺陷）

首次重跑时 `_launch_b6a.sh` 里的 `rm -rf` 被环境策略拒（删除 `/d/tmp/b6a-walk`、`/d/tmp/b6a-lib`），
导致第二轮直接复用了**第一轮已落成的库**：`002/003` 已存在 → 出山变 built、没有可落成的章 → 步 4-3 / 5-6~5-10 共 7 条红。
处置：脚本改为**每次用新 `RUN` tag 开全新目录**（`/d/tmp/b6a-{walk,lib}-<RUN>`），脚本内不再删除任何目录；换 `RUN=2` 重跑后 43/0。
教训：走查脚本必须自带「fixture 全新」判据（目录已存在就 abort 提示换 tag），否则第二次跑测的是上一轮的残留状态。

## 门禁证明不了的三件事（本次走查的价值点）

1. **「渲染进隐藏面板 = 白屏」**：`setView('outline')` 后 `#outline-pane` 真的 263×927，同时另四个面板真的 0×0 —— 静态门禁只能钉代码里有 `classList.toggle`，钉不住「渲染目标与面板可见性一致」。
2. **toast 报数**：门禁断言的是 `data.created/skipped` 字段，端到端才能发现「计划期就跳过的章没进 toast」（本轮因此补了 `ad49998`）。
3. **重启恢复**：白名单是代码事实，真正被打回 tree 还是留在 cardwall，只有真起第二次进程才知道。
