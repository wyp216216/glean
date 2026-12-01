# 批 7c 真机走查 DOM 事实记录（T-26 rail 扩池 8→11 / 报告骨架 / 工作族三面板）

- 分支：`v3.0/batch7b-workscene-a`（批 7c 沿用同分支，未新开）
- 启动器：`_launch_b7c.sh`（**PORT 9421**，profile `/d/tmp/b7c-walk-<RUN>`，库 `/d/tmp/b7c-lib-<RUN>`）
- 探针：`_probe_b7c_walkthrough.js`（9 步 / **83 条断言**；RUN=4 全绿）
- 收口补丁：主理人裁决「project 场景挂自身主工作台」落地后，步 2 补 3 条（2-7 / 2-8 / 2-9），
  覆盖缺口「走查只切 office / daily」中的 project 一侧；断言数 80 → 83，全量 86/0 不变
- 复跑：`RUN=4 PORT=9424 bash _launch_b7c.sh`（**RUN 换新号**：脚本撞目录就 abort，不删旧目录）
- 工具链：断言计数 / CDP 连接 / 库基线（md5·snapshot·diff）/ 均走 `tests/walkthrough/_probe-kit.js`

## 一、门禁证不了什么（所以才有这轮走查）

| 门禁断言（`_check_v3_rail11.js` / `_check_v3_report.js`） | 证不了的事 |
| --- | --- |
| A1 池子 11 项 + A2 顺序串（读源码数组） | 真机 **DOM 里到底渲染出几个**（场景过滤后 11 池 → office 9 个），以及标签上是不是真有 SVG 图标 |
| B 段 场景配置（railOrder / railHidden 的静态值） | 切场景后 rail **真的**少掉三个标签、切回来真的恢复 |
| C 段 applySideTab 11 路 + 边沿守卫（源码形状） | 三个面板的 `getBoundingClientRect()` 真宽高、是否互斥、body class 是否跟着换 |
| A 段纯函数沙箱（22 条：区间 / mtime 过滤 / plan_task） | 渲染层喂进去的是不是**同一份 flat**，以及真机里 `## 风险` 段的 checkbox 会不会混进来 |
| C 段「生成链路零写盘调用」（grep 函数体） | 点完「生成骨架」后**整库快照**有没有变（grep 只能证明源码里没写 `writeFile(`） |
| B 段 D-63 对账（沙箱入参对账） | 真机里骨架列出的 rel 能不能在**真库磁盘**上指到 |

## 二、fixture 设计（每个 fixture 都为一条断言服务）

| 文件 | 为什么是它 |
| --- | --- |
| `计划/迭代计划-Q4.md`（`## 任务` 2 条 + `## 风险` 1 条） | `## 任务` 段是 `scope=plan_task` 的正样本；`## 风险` 段（同级标题）是**负样本** —— 证明「任务段」是标题层级记账，不是「文件里有 checkbox 就算」 |
| `会议/2026-10-16-会议记录.md`（`## 待办` 1 条） | `scope=meeting_todo_section`：进「会议（工作台）」、**不进**任务视图与报告任务节；标题含「会议」同时喂给会议记录列表 |
| `正文/新稿.md`（正文里 1 条 checkbox） | `scope=body` 的负样本：两个视图都不该收；全程取 md5 基线 |
| `正文/中稿.md`（mtime = 20 天前）/ `正文/旧稿.md`（60 天前） | 「本周 / 本月」两档区间的**分辨力**：20 天前只进本月，60 天前两档都不进。没有这两份，区间断言只能证「今天改的进榜」= 恒真 |
| `settings.json`（库 `scene: 'office'`） | office 是**唯一**把 project / task / meetings 三标签全挂的工作场景（`SCENE_DEFS.office.railOrder`），一处验完三面板；且库显式声明场景后 rail 才按场景过滤（`sceneDeclared`） |

## 三、九步的实测事实

| 步 | 事实（实测值） |
| --- | --- |
| 1 | `RAIL_TABS.length=11`，顺序 `docs,recent,search,diary,note,meeting,todo,project,task,meetings,ai`；三新 title 分别含「项目工作台」「任务清单」「会议（工作台）」；**既有 `meeting` 的 title 逐字未变**（`会议周报（点击展开 / 收起侧栏）`）；`iconSvg('progress' / 'check-list' / 'calendar-stack')` 各自出真图形且互不相同、都不是 dot 兜底 |
| 2 | office 场景 DOM rail = **9** 个（`meeting,docs,todo,project,task,meetings,search,recent,ai`），9/9 都是内联 SVG；切「日常记录」→ **7** 个且不含三个新标签；切回 office 恢复 9 个；**切「项目管理」→ 8 个，排头就是 `project`**（`project,todo,task,docs,meeting,search,recent,ai`），且排头按钮 title 为「项目（项目工作台：计划层 + 报告骨架…）」 |
| 3 | `#project-pane` 263×448 可见、另两个 0×0；`body.side-tab-project` 在、`side-tab-task` 不在；面板不在 `.sidebar-head` 内；切 task / meetings 时面板互换而前一个归零；切回 docs 三个全 0；**来回切完 `currentType` 仍是「日记」，没被三档污染** |
| 4 | 区间下拉 `week|本周, month|本月`；面板头部两条 tip = `项目工作台` / `计划文件 1`；点「生成骨架」→ 编辑器首行 `# 项目报告（本周）`、`currentRel=''`、`dirty=true`、toast「…未保存；确认后按 Ctrl+S 另存」；清单含 `正文/新稿.md` 与 `计划/迭代计划-Q4.md`，**不含中稿/旧稿**；任务节 `- [ ] 把出包体积压到 120MB 以内` / `- [x] 门禁全量跑绿`，**不含**「这条不是任务」（风险段）/「正文里的随手勾」（body）/「把走查产物入库」（会议待办）；未完成在前；骨架留「## 三、结论与下一步 →（待填…）」；D-63 对账 `n=4 坏项=[]`（4 = 改动清单 3 个文件 + 附录重复列出的计划文件）；**整库快照 added/removed/changed 全空**、`报告/` 目录都还没建 |
| 5 | 切「本月」再生成 → 首行 `# 项目报告（本月）`；**中稿进榜、旧稿仍不进**；今天改的仍在；仍零写盘 |
| 6 | Ctrl+S → 弹「保存报告骨架」+ 预填 `项目报告-2026-10-19`；**点取消 → 零新增、草稿还在**；再 Ctrl+S 填「批7c-报告」点确定 → 落 `报告/批7c-报告.md`（423 字节，与草稿**逐字节相同**），`currentRel` 切到该文件、`reportDraft=null`；整库快照差异 = 恰好新增这一份；正文 md5 `8bf0cbfb → 8bf0cbfb` |
| 7 | 任务视图头部「计划任务 2 项（未完成 1）」；两行 `· 把出包体积压到 120MB 以内` / `✓ 门禁全量跑绿`，来源标「未完成 · 迭代 Q4 计划」；三类杂家 checkbox 一条没进；点第二行 → `currentRel=计划/迭代计划-Q4.md` |
| 8 | 会议（工作台）头部「行动项 1 项（未完成 1）· 会议记录 1 篇」；列表 `· 把走查产物入库` + `2026-10-16-会议记录`；计划任务不出现在这里 |
| 9 | 整轮快照差异 = 恰好 `报告/批7c-报告.md`；正文 md5 全程未变；`effectiveLibSceneKey()` 回到 `office`（临时场景没留下）；无「未命名.md」；结束仍在 `mode=edit` |

## 四、走查自己踩的三个坑（都记下来，别重犯）

1. **`reportTodoCache` 开局是空的 —— 三面板「只读不拉」，首进一直显示 0。**
   RUN=1 步 4-2 红：面板头部写「计划文件 0」，而库里明明有一份计划文件。
   根因不在报告骨架，在面板：`renderProjectPane / renderTaskPane / renderMeetingsPane`
   直接读 `reportTodoCache.items`，而这份缓存**只有 `genReportSkeleton` 里的
   `loadReportTodos(true)` 会填**。所以顺序很要命 —— 用户先点「任务」标签，
   看到的就是「计划任务 0 项 + 还没有计划任务」的空态，而他明明写了任务。
   **修法**：`ensureReportTodos(tabId, rerender)` —— 缓存超 15s TTL 就后台拉一次，
   拉完「还停在这一档」才重渲（防把用户已切走的面板盖回来），在途请求合并成一次 IPC。
   **并补门禁** `_check_v3_report.js` F1（+1 颗牙：项目面板漏调用即翻红）——
   这类「首屏空态」缺陷不补门禁，下次改渲染顺序又会长回来。

2. **CDP 探针里 `document.visibilityState = 'hidden'` → Chromium 直接暂停 rAF。**
   迁移 b6b 探针时踩到：步 8 双链浮层稳定红 5 条，而**HEAD 版同样红**（不是 kit 迁移引入）。
   定因三步：① 纯函数全对（`wikiQueryAt` 有 query、`wikiSuggest` 有候选）；② 手动
   `syncWikiNow()` 立刻出浮层；③ 页内实测 `rAF vs 2s 定时器 = timeout`、`visibilityState=hidden`。
   结论：`syncWiki` 是 **rAF 合并**的（事件里只排帧），窗口被判不可见时帧永不到 → 那条路径永不落地。
   **修法**：launcher 加 `--disable-backgrounding-occluded-windows --disable-renderer-backgrounding
   --disable-features=CalculateNativeWinOcclusion`（→ `visible`，一帧 16ms），
   探针里等帧一律用 kit 的 `P.frame()`（显式，超时即炸），**禁 sleep 等 rAF**。
   *教训*：探针里「等 UI」不能用时钟，要用**同一套调度语义**；否则红的是你自己写的等待方式。

3. **「断言时读一次、打印时再读一次」= 假红制造机。**
   步 6-7 第一版写 `ok(String(await ev('currentRel')) === OUT_REL, …, String(await ev('currentRel')))`：
   断言那次读到的是 `''`（`openFile` 是异步的），打印那次已经变成正确值 —— 屏幕上看着「值明明对，却红了」。
   **修法**：先 `poll` 到条件成立，再读一次同一变量断言 + 打印（一次取值，多处使用）。
   *同族*：步 4-2 取 `.outline-tip` 只取了第一条（「项目工作台」），而「计划文件 1」是第二条 ——
   **选择器要按语义取全再筛**，别默认「第一个就是我要的」。

## 五、这轮走查真正证明的四件事（门禁说不了的）

1. **「11 池 / 9 渲染」两件事都对**：`RAIL_TABS` 是 11，office 场景渲染 9 个，且顺序与
   `SCENE_DEFS.railOrder` 一致；切日常记录真的只剩 7 个。池子扩张没有把生活场景塞满死标签。
2. **三个工作族面板是「互斥的三档」而不是「叠加的三个 div」**：真机 rect 交替为 263×448 / 0×0，
   body class 跟着换，且**不碰 `currentType`** —— 这条是裁决 A/B 的落地证据（它们不是内容类型）。
3. **报告骨架的「事实」经得起对账**：改动清单按 mtime 区间过滤（20 天 / 60 天两档都验过），
   任务只收 `plan_task`（风险段 / 正文 / 会议待办三类负样本都在），列出的每个 rel 都能在
   索引与磁盘两侧指到；换区间只换过滤、不换数据源。
4. **「提示 + 生成」原则守住了**：点生成只进编辑器（`currentRel=''` + `dirty`），整库快照零变化；
   点取消零落盘；点确定才落一份，且内容与草稿逐字节相同。**用户不点头，磁盘不动。**

## 六、覆盖面与缺口（如实记）

- **office 挂三入口是我的判断**（裁决 B 授权我定并报知悉）：办公 = 工作总台，三个入口都挂最顺手；
  `project` 场景只挂 `task`、`conference` 只挂 `meetings`。主理人已在收口时认可，不动。
- **~~`project` 场景的 railOrder 没有 self-reference `project`~~ → 已关闭（收口补丁）。**
  主理人裁决：`railOrder` 改为 `['project','todo','task','docs','meeting','search','recent','ai']`，
  `project` 放第一位（「切到这个场景，第一眼该看到的就是它的主工作台」），其余相对顺序不动；
  同步从 `railHidden` 摘掉 `project`（`railHidden` 恒等于 池 − railOrder，门禁 B3 精确补集）。
  证据侧：门禁 `_check_v3_rail11.js` **B14**（+ 第 6 颗牙）、走查**步 2-7/2-8/2-9**（真机首标签 = project）。
- **走查只覆盖 office / daily / project 三个场景**（步 2）。`conference` 场景的
  「meeting 与 meetings 并存」仍只有门禁 `_check_v3_rail11.js` B 段兜着，**没有真机证据**。
  这是抽样与全覆盖的分工：走查证「真机链路通」，门禁证「整类成立」。
- **报告骨架只验了两个区间档（week / month）**；`REPORT_RANGES` 若以后加「本季」，
  门禁 A2/A3 会跟（区间天数纯函数可跑），但走查这条得补。

## 七、出包演练（第二个可发布断点）

| 环节 | 结果 |
| --- | --- |
| `_stage2191.py` | 逐 pattern 至少命中 1 个文件（含多级 pattern）；`templates/` 下 14 个 md 全在，其中 **`templates/plans/` 2 个 + `templates/deliveries/` 2 个**（本轮新增的两个数据目录） |
| `_pack2191.js` | 核验 A `pass=17 fail=0`；文件总数 1178（顶层文件 30 / 目录 18） |
| `_pkg2191.py` | 便携版 115 文件；`app.asar` md5 `9dcabcb6…`，与打包产物一致；rcedit rc=0，exe md5 `6c1ddbc5… → eb402ea4…` |
| `_execheck2191.js` | `pass=9 fail=0`（ProductName / FileDescription / 版本号 2.19.1 / 旧版本号已不在 / 图标 6 帧全命中） |
| `_zip2191.py` | 115 文件、139,177,815 字节；build 与 dist 两份 md5 同为 `a679e72a…` |
| `_extract_zip_asar2191.py` | **四方一致 True**（zip 解出 / 打包产物 / 便携版目录 / dist 副本 = `9dcabcb6…`），exe 三处一致 |
| `_check_pkg2191.js` | `pass=25 fail=0 **skip=0**` |
| `_check_asar270.js` | `163 通过 / 0 失败`（**SKIP 归零**） |
| asar 内新数据目录实测 | `templates/plans/项目计划.md`(544B) / `templates/deliveries/项目周报.md`(466B) 抽出后与源码**逐字节相同** —— 「`templates/**` 递归理论已覆盖」这件事**实测证明**了 |

★ 出包演练顺带逮到 1 处口径漂移：`_check_asar270.js` 里
`scope: inSection ? 'meeting_todo_section' : 'body'` 这条断言，在 7c 把 scope 改成三层后必红。
已按「迁移项 → 断言随实现搬家」改成三层口径（plan_task > meeting_todo_section > body）。
这正是产物链门禁该起的作用 —— 它是**独立于源码的那一侧**，源码改了口径它不会自动跟着变。

### 构建环境两处坑（本次踩到）

1. **宿主对「一次删 >50 个文件」有硬拦截**（`SAFE_DELETE_BULK_CONFIRM_REQUIRED`）：
   `_stage2191.py` / `_pkg2191.py` 的 `shutil.rmtree` 会被挡掉。处置：先把旧目录 `mv` 改名
   （`stage2191.bak7c` / `pkg2191.run1`），再跑脚本 —— 脚本按「不存在就不删」的路径继续，
   产物与干净构建等价（asar md5 与「打包产物」一致已证）。
2. **dist 副本刷新失败会静默留旧**：`_pkg2191.py` 的 `shutil.rmtree(DIST_PKG)` 被挡 →
   `copytree` 落到「已存在的旧目录」里 → dist 侧 asar md5 变 `991fcbbd…`，
   `_extract_zip_asar2191.py` 立刻报「四方一致 False」。**这条断言是有价值的**：
   若只看 build 侧 md5 会以为全对。处置同上（先 `mv` 走旧目录再重跑 pkg）。
