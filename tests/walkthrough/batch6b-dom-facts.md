# 批 6b CDP 真机走查 · DOM 事实记录

- 分支：`v3.0/batch6b-relations-grammar`　探针：`_probe_b6b_walkthrough.js`　启动器：`_launch_b6b.sh`
- 运行配方：`RUN=2 PORT=9382 bash _launch_b6b.sh`（建 fixture + 起 app + 走查步 1-8）
- 隔离：`--user-data-dir=/d/tmp/b6b-walk-2`，库 fixture `/d/tmp/b6b-lib-2`，端口 9382
  （不撞既用：9333 批 5 / 9341·9351·9371 批 6a）
- 结果：**38 / 0**
- 可见性判据一律 `getBoundingClientRect()`（`display:none` 下 `getComputedStyle` 不返回 `'none'`，
  按 display 判会把隐藏面板判成可见）

## 这轮走查要证的三件事（门禁证不了的）

| # | 要证什么 | 为什么门禁证不了 | 本轮结论 |
|---|---|---|---|
| ① | 关系图**真渲染** | 门禁 F 段是 echarts SSR 喂 `setOption` 不抛错 + SVG 里有 `<path>`；它看不见「图被塞进 display:none」「canvas 尺寸为 0」「开关点了不重画」 | 8 条断言全绿（步 2 / 5 / 6） |
| ② | 双链补全**真弹出** | 门禁 B 段是纯函数：`wikiQueryAt`/`wikiSuggest`/`wikiApply` 的返回值对，不等于「浮层会出现在屏幕上」 | 6 条断言全绿（步 8） |
| ③ | 宽容提示**不擅自改文件** | 门禁 D 段是「数据形态上不存在 content 字段」；真机上仍可能是「点了关闭就顺手写回」 | md5 前后四次比对全等（步 7-4） |

## fixture 设计（三层边各至少一条 + 两条宽容路径 + 反向钉素材）

| 文件 | 内容要点 | 期望 |
|---|---|---|
| `设定/人物/沈砚舟.md` | `### 关系` 里 `- [[林清越]] 师门同袍`（labeled）、`- [[天枢阁]]`（strong）；`### 背景` 里 `他曾在[[青崖山]]练剑。`（weak，target 没有卡） | 1 节点 / 3 条边（三层齐全） |
| `设定/人物/林清越.md` | `### 关系` 里 `- [[沈砚舟]] 同门师弟`（labeled） | 1 节点 / 1 条边 |
| `设定/势力/天枢阁.md` | 正文提到「林清越」**没加** `[[]]`；`### 关系` 里 `- [[沈砚舟]]`（strong） | 1 节点 / 1 条边 + **1 条宽容提示** |
| `设定/人物/无名客.md` | 刻意**不写卡头**（`## 无名客` 直接正文） | 1 节点（类型归 custom）+ **1 条宽容提示** |
| `正文/第1章.md` | 含 `[[沈砚舟]]` | ★ **反向钉**：不许进图（nodes / links 都不许出现） |
| `大纲.md` | 含 `[[林清越]]` | ★ 同上 |

★ 反向钉必须用「正文里的双链」这种**真实会出现的写法**：用户在大纲里引用角色是常态，
   若把 `正文/` `大纲.md` 也拿去建边，图上会瞬间多出几十条虚线，而门禁 C5 只钉了通道层
   （`novel:relScan` 只返回 `设定/` 子树），**图这一层**得靠走查补一刀。

## 八步逐条结论

| 步 | 断言要点 | DOM / 磁盘事实 |
|---|---|---|
| 1 | 库 / 场景 / 索引 | `activeLibId=lib-b6b`、`effectiveLibSceneKey()=write`、`flatFiles` 6 篇 |
| 2 | `#rel-pane` 真可见 | rect `263×927`；`#tree` / `#list` / `#cardwall-pane` / `#outline-pane` 同时为 `0×0` |
| 3 | 图数据 4 节点 / 5 边 | 层计数 `{weak:1, strong:2, labeled:2}`；labeled 的 `label` = 师门同袍 / 同门师弟 |
| 4 | ★★ 反向钉 | `badNodes=[]`、`badSources=[]`，面板文本不含「第1章」 |
| 5 | 三层开关 | 默认 `{weak:false,strong:true,labeled:true}` → `getOption().series[0].links.length` 4；点「提及」→ 5 |
| 6 | echarts 实例 + 点节点定位 | `#rel-canvas canvas` 1 个；`relJumpTo` 后 `currentRel=设定/人物/沈砚舟.md`、`cursorLine=0`（= anchorLine-1） |
| 7 | ★★★ 只提议不改盘 | 体检列出 2 条建议；四张卡 md5 前后**全等** |
| 8 | ★★★ 双链补全真弹出 | `#wiki-pop` rect `260×59`、文本含「沈砚舟（人物）」；回车后 `cm.getValue()` 尾 = `他说[[沈砚舟]]`，浮层自动收起 |

## 如实记录（两处本轮踩到的，别当没发生）

### 1. RUN=1 步 3-3 假红：又一次「拿断言去押顺序」

第一版断言取 `links.filter(layer==='labeled')[0].label === '师门同袍'`。真机跑出来是 `同门师弟` ——
两条 labeled 边（沈砚舟→林清越 / 林清越→沈砚舟）谁在前取决于**卡文件的扫描顺序**，
而扫描顺序取决于目录列举顺序，本来就不是产品语义。

修法：改成集合判定 —— `labeled` 的两条都在、且每条都有非空 label。**实现一个字没改。**
这和批 6a 走查里 `['拜师','楔子'].sort()` 按码点排序那条是同一类错误：
**断言只该钉「有哪几条」，不该钉「按什么序排」。**

### 2. 渲染器口径：门禁 SSR 用 `renderer:'svg'`，真机用 `renderer:'canvas'`

- 门禁 F 段（无 DOM 环境）必须 `renderer:'svg' + ssr:true`，否则报
  `Cannot read properties of null (reading 'nodeName')` —— 那是 canvas 渲染器要 DOM，**不是 graph 不可用**。
- 真机（有 DOM）走 `echarts.init(box, null, {renderer:'canvas'})`，所以走查里查的是 `#rel-canvas canvas`，
  不是 `<svg>`。两处口径不同是**对的**，写在这里免得下一个人以为哪边写错了。

## 复跑方式

```bash
# 每次换新 RUN tag（脚本不删目录，撞了会 abort）
RUN=3 PORT=9383 bash _launch_b6b.sh
```

★ 不要和 `_lead_runall.sh` 串在同一条 bash 里跑：门禁与探针抢端口会零输出挂死（批 6a 已记）。
