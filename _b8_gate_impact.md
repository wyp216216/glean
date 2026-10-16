# B8 开工前门禁影响清单（v2.19 / B-批1.5）

分支：`v2.19/b8-scope`　基线：`fcc3318`（v2.18/m9-desktop-bubble）
范围：**只碰 `renderer.js`**（+ 必要时 `index.html`）。行号已漂移，一律按内容定位。

## 0. 工具优先核对（纪律 1）

已查项目工厂：本批为**既有 Electron 零打包器工程改造**，工厂 `electron` 模板/块面向**新建**，不适用。
回退到前端标准体系 + 本仓既有范式。已读 `frontend-standard-guide/references/09-零打包器与严格CSP边界.md`（四条边界红线 + 坑表）。

本批不新增三方库、不新增 IPC 通道（不碰 `main.js` / `preload.js` / `build.files`）→ 红线 1 / 4 不触发；
渲染层零 `fs` / 零 `require`（红线 3）——探针从主进程侧起 app，渲染层只做 DOM/状态读取，不碰 fs；
唯一涉 CSP 的是**不新增内联脚本/事件**（红线 2）——本次只改既有 `<script src="renderer.js">` 内容，天然满足。

## 1. 会撞的既有门禁（逐条评估）

### 1.1 `_check_v217_aiux.js` —— ★ 直接撞，必改（B8-b / B8-c 双撞）

| 行 | 断言 | 本批影响 | 处置 |
|---|---|---|---|
| 128 | `/function aiDirectWriteOn\(\) \{ return settings\.aiDirectWrite === true; \}/` | 不动 → 保持 | 无需改 |
| 129 | `/persist\(\{ aiDirectWrite: aiDirectCb\.checked === true \}\)/` | 不动 → 保持 | 无需改 |
| **132** | `/if \(!s\.readonly && aiDirectWriteOn\(\) && !aiDiffIsSame\(s\.text, text\)\)/` inside `runAiBody` | **★ 会被 B8-c 打破**（新增 `kind` 意图条件） | **改**：断言升级为「非只读 + **编辑意图** + 开关开 + 有差异」 |
| **184-185** | 有牙自证：同一串做 `R.replace(..., 'if (false) {')` | **★ 变异锚会失效**（原文串不再存在 → replace no-op → pristine===mutated） | **改**：变异锚换成新条件串 |
| 150 | 通用问答 system 拼接 | B8-a 会改这段 | **改**：见 1.4 |
| 188-189 | `AI_SYSTEM` 拼接牙 | 不动 | 无需改 |

### 1.2 `_check_v217_net.js` —— 检视，预计不撞

| 行 | 断言 | 评估 |
|---|---|---|
| 213-216, 218-219 | `aiNetCb` change 绑定 / `aiNetToolsOn` 定义 / `aiChatOpts` / system 分流 | **B8-b 只在 `init()` 内新增重同步行，不改上述任一处** → 断言照绿 |
| 284 | 牙：`aiNetToolsOn() ? AI_SYSTEM_NET : AI_SYSTEM` → `AI_SYSTEM` | 不动该处 → 照绿 |
| **★ 新风险** | `hasTeeth` 走 `String.replace`（只替首处）。B8-b 会在 `init()` 新增 `if (aiNetCb) aiNetCb.checked = aiNetToolsOn();`，其中含子串 `aiNetToolsOn()`。若该牙换成 `repAll` 全局替换会连带 init 那行……但本仓该处是 `R.replace`（首处优先，首处即 runAi 内），**不受影响** | 照绿 |

### 1.3 `_check_v218_review.js` `section F` —— ★ 需复核

```js
const runAiBody = RNC.slice(RNC.indexOf('async function runAi(kind, cmd) {'), RNC.indexOf('function aiField(label, inputEl, hint) {'));
F1 /aiDirectWriteOn\(\)/           → 保留（仍在条件里）          照绿
F2 /reviewEnter\s*\(/             → 保留                         照绿
F3 /aiWriteEditor\(text, 'replace', s\.selected\);/  → 保留      照绿
F4 /aiAppendDiff\s*\(/            → 保留（兜底分支仍在）          照绿
F5 /!s\.readonly/ && /aiDiffIsSame\(s\.text, text\)/ → 保留      照绿
```
**结论：不改**（B8-c 是「加一个合取条件」，不删任一项）。仅 B8-a 改守卫（在 `runAi` 前段，不影响 F 段锚）。

### 1.4 `_check_v216_m4a.js` —— 复核，预计不撞

该文件断言集中在顶栏 prev/next/now-title 迁出，**未出现 `runAi` / `AI_ACTIONS`**（已 grep 确认）。→ 不撞。

### 1.5 其余 `AI_ACTIONS` / 快捷钮相关

已 grep 全库：`AI_ACTIONS` / `AI_ACTION_LABEL` **未出现在任何 `_check_*.js` 里**。`#ai-quick` 只在 `_check_v215_chat.js:111/157` 作为 `sliceBetween` 的**边界锚**（取 new-chat 与 quick 之间片段）——本批**不动 `el('ai-quick')` 与 `el('ai-new-chat')` 两行** → 边界锚不漂。→ 不撞。

## 2. `AI_ACTIONS` 编辑类判定（B8-c 前置确认，需求要求「先读它」）

```js
const AI_ACTIONS = { continue, rewrite, summarize, translate };  // 4 项
const AI_ACTION_LABEL = { continue:'续写', rewrite:'改写', summarize:'总结', translate:'翻译' };
```
**四项全部是编辑动作**（续写/改写/总结/翻译 → 都产出替换全文的文档正文）。

`runAi(kind, cmd)` 的 `kind` 非空来源**恰三处**，逐一核对：
| 调用点 | kind 来源 | 是否编辑类 |
|---|---|---|
| `el('ai-quick')` 委托 → `runAi(b.dataset.act, '')` | `data-act` ∈ `index.html` 4 个钮 | ✅ 编辑 |
| `runCtxAi(act)` → `runAi(act, '')` | `selbar` translate / 右键菜单 act | ✅ 编辑（translate 等） |
| `aiSendBtn` → `runAi('', raw)` | **空** | ✗ 自由输入 → 强制审阅 |

**结论：`AI_ACTIONS` 无非编辑类混入，无需上报扩大范围。** 判据 `kind 非空` 与「编辑意图」在当前代码库**等价且闭合**。

## 3. 第三处同类「顶层读 settings 然后渲染 AI 开关」复核（B8-b 要求复核）

已穷举 `renderer.js` 全部 `.checked =` 赋值（grep）：
- `1007` `cb.checked = checked`（`chkControl` 工厂，参数注入，**非**读 settings）→ 无缺陷
- `8133` `aiDirectCb.checked = aiDirectWriteOn()` ← **B8-b 缺陷①**
- `8145` `aiNetCb.checked = aiNetToolsOn()` ← **B8-b 缺陷②**
- `8887 / 8937 / 8950 / 9058 / 9423 / 12084` 均为**弹层内动态渲染**（读当前内存数组/对象，非顶层读 settings）→ 无缺陷

**结论：同类缺陷恰两处，无第三处。** `syncAiEntry()` 不读任何开关（只读 `aiReady()`），无同类问题。

## 4. B8-a 待破点（静态三条候选）

- (a) 文档确实为空（B8-b 连锁）
- (b) CM ↔ `currentRaw` 双源错位（编辑态读 `editorEl.value`，阅读态读 `currentRaw`）
  - 已静态核查 `currentRel` 全部赋值点：`openFile`（走 `renderCurrent`）、`renameEntry`（仅改路径）、`performDelete`（置 null）、切库（置 null 后 `openFile`）、`switchLibrary`（同上）、`10084`（move 后 `openFile` 区）→ **均有同步**。但 `openFile` 在 `rel === currentRel` 时 early-return（`:4405`），此时**不重读 `currentRaw`** —— 若磁盘被外部改动则是陈旧源。须真机探针定谳。
- (c) 类型视图 + `mode==='edit'` + `aiScope()` 第 4 态不区分类型视图，CM 可能未装载

→ **先写真机探针 `_probe_v219_b8.js` 定谳，再动手。**

## 5. 计划提交切分（一个 commit 一件事）

| # | 改动单元 | 撞门禁 | 说明 |
|---|---|---|---|
| 1 | **A-5** `persist()` 合并去抖 | 无 | 基础设施，独立可回滚 |
| 2 | **B8-b** 两开关初始化重同步 | 无直接（新断言） | 顶层→init 回写 |
| 3 | **B8-c** 意图分流 | `_check_v217_aiux` 132/184-185/150 | 改既有断言 + 新牙 |
| 4 | **B8-a** 守卫降级为通用问答 | `_check_v217_aiux` 150 | 探针定谳后 |
| 5 | **§5.1** 切文档作用域气泡 | 新断言 | — |
| 6 | **§5.2** 会话跨文档确认 | 新断言 | — |
| 7 | **§5.1/5.2 可选** 只读 🔒 / 会话标签文档名 | 新断言 | 零风险则做 |

## 6. 新增门禁 `_check_v219_b8.js` 拟制断言（断言先行）

- B8-b：`init()` 内 `settings = await window.api.getSettings()` **之后**存在 `aiDirectCb.checked = aiDirectWriteOn()` 与 `aiNetCb.checked = aiNetToolsOn()`；且**顶层赋值仍在**（不删原路径）
- B8-c：`runAi` 直写条件含 `kind`；`kind` 空 → `reviewEnter`（不分开关）
- B8-a：守卫降级（`aiScope()` 空 + 非只读 → 通用问答口径），无 `toast('当前没有可处理的文本')` 硬拦
- A-5：`persist()` 不再单 `saveTimer`；pending patch 合并
- §5.1：`openFile` 尾出「已切换作用域」系统气泡
- §5.2：`openAiChatHistory` 继续会话前比对 `sess.doc !== currentRel` → `askConfirm`
- **每条否定断言配牙 + 变异（`repAll` 全局替换）+ 自证打印 `pristine=… mutated=…`**

## 7. 切片纪律（本批强制）

- 切片一律用 `/* X_BEGIN */ … /* X_END */` 标记区，**标记独立整行、说明移下一行**（标记行禁带说明文字）
- 扫描类断言先 `codeOnly`
- 反向钉禁裸值/裸词 → 锚具名常量 / 带引号字面量
- 新门禁**必自跑** `_check_audit_coanchor.js`
- 全量 `bash _lead_runall.sh` **后台跑**（前台 ~57s 被 SIGTERM）

---

## 附：第二轮（团队追加要求）补充记录

team-lead 核可清单后追加四条要求，本轮逐条落实：

### 附-① B8-c 判据「维护须知」写进代码注释（`880eff5`）
要求：把「kind 非空 ↔ 编辑意图」等价关系的论证原文写进注释，**并提醒后来者加第 5 个 action 时复核是否仍为编辑类**。
落地：`renderer.js` `runAi` 注释内新增「⚠ 维护须知」段（是编辑类 → 维持；非编辑类 → 改按 action 白名单判定），并附「kind 非空调用点恰三处」复核提示。
门禁：`_check_v219_b8.js` 补 **3 断言 + 1 牙**（45/0，`pristine=true mutated=false`）。
> ★ 坑：断言查的是 **`//` 行注释文本**，必须切自**原始源码 `R`**，不能切 `RNC`（`codeOnly` 会剥掉注释，断言恒失败）。

### 附-② B8-a 探针专项覆盖 `openFile` early-return（`2458334`）
要求：用 AI 直写 / 外部改盘把当前文档内容变掉 → 再点同一篇 → 看 `currentRaw` 是否陈旧、`cm.getValue()` 是否为空；四值快照；A→B→A 对照；判 a/b/c。
落地：新增 `_probe_v219_b8d.js`（12/0），专钉该路径。
**定谳：候选 (b) 不经 early-return 触发**——
- read 态：early-return 不重读盘，`currentRaw` 保持点前内存值 → **保护性语义**（防外部改盘覆盖用户未保存态）；
- edit 态：`aiScope()` 读 `editorEl.value`（live），`currentRaw` 待 `saveCurrent()` 才同步 → **设计语义**；
- 两态下再点同篇，作用域**均非空**。→ B8-a 真因仍是 `view=todo` 时 `aiScope()` 第 1 态恒空（前三发已定谳），修法维持**守卫降级**。
> ★ 坑：`aiWriteEditor` 经 `cm.setValue` 写入，**编辑态下不直接更新 `currentRaw`**（`currentRaw` 仅 `saveCurrent()` 同步）；探针若断言「直写后 `currentRaw` 变长」会误判。应看 `cm.getValue()`。

### 附-③ 断言先行三项复核（`_check_v217_aiux.js`）—— 已确认
- `:132` 断言已升级含 `editIntent`；**变异锚 `:185-186` 同步换新串**（谓词与锚都用 `editIntent`），实测牙 `pristine=true mutated=false`。
- `:150` 通用问答 system 拼接断言：**断言随实现搬家**（实现改为 `aiNetToolsOn()` 分流时断言同步），非实现迁就断言。
- `_check_v218_review.js` F1–F5 五条锚全保留 → 实跑 **110/0** 绿（审阅态未被破坏的反向证据）。

### 附-④ 提交纪律（每个 commit 带台账行 + 提交前跑门禁子集）
本轮两 commit（`880eff5` 文档 / `2458334` 探针）均在提交前跑过相关门禁（`_check_v219_b8.js` 45/0）。

---

## 附·第二轮补记：B8-a 定谳**推翻**

team-lead 复核指出 B8-a 根因结论自相矛盾（`todo` 态 `readonly=true` 本就不被旧守卫拦），要求基线真机复现。复核后**推翻原定谳**：

### 附·二-1 基线真机复现（fcc3318 worktree）
- 建 worktree：`git worktree add /d/tmp/b8base fcc3318` + junction `node_modules`。
- 三发探针（留存副本 `_probe_v219_b8e/f/g_*.js`）：
  - `_b8e`（12/0）：S1-S6（开A/进编辑/同文档early-return/开B/编辑态/跨模式）→ 旧守卫 `guardBlock` **全 false**。
  - `_b8f`（0 拦截）：`note/meeting/todo/diary × edit` → 全不拦。
  - `_b8g`：唯一 `guardBlock=true` = **编辑态 + 编辑器确空**（`cmLen=0, readonly=false`）→ 拦截**正确**（无内容可处理）。
- **结论：未能复现「切文档后发不出去内容」的用户症状。**

### 附·二-2 旧守卫真值表（经验证）
`!s.text.trim() && !(s.readonly && !s.text)`：
| 态 | readonly | text | 拦截 |
|---|---|---|---|
| 待办视图（空/有清单） | true | ''/非空 | **false** |
| 通用问答 | true | '' | false |
| 编辑态 CM 空 | false | '' | **true** |
| 文档有内容 | false | 非空 | false |

→ 旧守卫**本就放行只读空**（含 todo / 通用问答）；唯一拦编辑态真空（正确）。

### 附·二-3 定谳修正落地
- `renderer.js` `runAi` 注释（`7743-7755`）：改为如实写「**未能复现**用户症状；守卫降级 = **体验优化**（空文档可提问）非修 bug」，并标注旧「待办视图恒空」根因表述**作废/误判**（commit `526b800`）。
- `_check_v219_b8.js`：补 3 断言 + 1 牙（「未复现 + 体验优化 + 作废」；49/0）。
- 探针第二发 `_probe_v219_b8b.js`：**用户症状（guardBlock）与 aiScope 语义分离**（commit `6040323`，10/0）——todo 症状全 false、语义注明「只读且空是既定语义非 bug」；补 read→edit 双源一致性断言（`scopeLen===rawLen`）。

### 附·二-4 不变更项
B8-b / B8-c / A-5 persist 三处已认可修复**未动**。`aiScope()` 四态裁决顺序**未改**。零新增 IPC 通道。
